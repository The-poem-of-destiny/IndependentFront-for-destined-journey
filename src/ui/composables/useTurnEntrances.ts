import { computed, nextTick, shallowRef, watch, type Ref } from 'vue';
import type { ChatMessage } from '@engine/types/types';
import { useFxEnabled } from '../lib/fx-gate';
import { hasOpenDialog } from '../lib/modal-focus';
import { parseTurnCharacterCard, type TurnCharacterCard } from '../lib/turn-character-card';
import { splitTurnNarrative } from '../lib/turn-narrative';
import type { FreshMessages } from './useFreshMessages';
import { useMessageKeyedCache } from './useMessageKeyedCache';
import type { NovelReading } from './useNovelReading';

interface Options {
  enabled: () => boolean;
  generating: Ref<boolean>;
  novel: Ref<boolean>;
  book: NovelReading;
  messages: () => readonly ChatMessage[];
  fresh: FreshMessages;
  fast: () => boolean;
}

function reading() {
  return { seen: new Set<string>(), skipped: false };
}

export function entranceCards(content: string) {
  const cards = new Map<string, TurnCharacterCard>();
  if (!/<char_info\b/i.test(content)) return cards;
  for (const part of splitTurnNarrative(content)) {
    if (part.kind !== 'card' || !part.character) continue;
    const card = parseTurnCharacterCard(part.text);
    if (card && !cards.has(card.name)) cards.set(card.name, card);
  }
  return cards;
}

/** 草稿和它交接的正式楼共享一次初见。只记录当前阅读会话，不修改存档。 */
export function useTurnEntrances(options: Options) {
  const { generating, novel, book, fresh } = options;
  const fx = useFxEnabled();
  const stageId = shallowRef<string>();
  const handoffId = shallowRef<string>();
  let publishedId: string | undefined;
  let draft = reading();
  let published: ReturnType<typeof reading> | undefined;
  const previous = useMessageKeyedCache<{ content: string; cards: Map<string, TurnCharacterCard> }>(
    options.messages,
  );
  const queue = shallowRef<TurnCharacterCard[]>([]);
  const current = shallowRef<TurnCharacterCard>();
  let switching = false;

  function clear() {
    current.value = undefined;
    queue.value = [];
  }

  // 准备请求时尚未读到 beat 设置，也可能只是在总结。取消时保留原楼未读的卡。
  watch(generating, (busy) => {
    if (busy) {
      draft = reading();
      handoffId.value = undefined;
    } else if (draft !== published) clear();
  });

  // fresh 会保留更早的楼。只接收这次新到的故事楼，切档、检出和本地操作不能接管演出。
  watch(
    fresh.fresh,
    (next, prev) => {
      const list = options.messages();
      const last = list[list.length - 1];
      if (!next.size) {
        clear();
        publishedId = undefined;
        handoffId.value = undefined;
        published = undefined;
      } else if (last?.storyTurnStatus && next.has(last.id) && !prev.has(last.id)) {
        // 未分节的视觉小说可能在落盘之后还显示一拍草稿，两边继续使用同一份记录。
        published = options.enabled() ? draft : undefined;
        publishedId = last.id;
        handoffId.value = last.id;
        stageId.value = last.id;
      }
    },
    { flush: 'sync' },
  );

  watch(novel, () => {
    // 切回滚动阅读会一次重挂所有已解锁的节，只登记，不补播。
    switching = true;
    clear();
    void nextTick(() => {
      switching = false;
    });
  });
  watch(options.enabled, (enabled) => {
    if (!enabled) skip();
  });
  watch(fx, (enabled) => {
    if (!enabled) clear();
  });

  // 初见判定和人物栏复用同一份过滤过的角色快照。
  function cardsOf(msg: ChatMessage) {
    if (msg.role !== 'assistant' || !/<char_info\b/i.test(msg.content)) return;
    let cached = previous.get(msg.id);
    if (cached?.content !== msg.content) {
      const cards = entranceCards(msg.content);
      cached = { content: msg.content, cards };
      previous.set(msg.id, cached);
    }
    return cached.cards;
  }

  function earlierCard(name: string, id?: string) {
    for (const msg of options.messages()) {
      if (msg.id === id) break;
      if (cardsOf(msg)?.has(name)) return true;
    }
    return false;
  }

  function arrive(card: TurnCharacterCard, id: string | undefined, play: boolean) {
    if (!options.enabled()) return;
    if (id ? id !== publishedId : !generating.value) return;
    const record = id ? published : draft;
    if (!record || record.skipped || record.seen.has(card.name)) return;
    record.seen.add(card.name);
    const sourceId = record === published ? publishedId : undefined;
    if (!play || switching || options.fast() || !fx.value || earlierCard(card.name, sourceId))
      return;
    stageId.value = sourceId;
    queue.value = [...queue.value, card];
  }

  // 一节可能有好几页。即使草稿已把整节交接，仍须等玩家实际读到这一页。
  watch(
    () => book.page,
    (page) => {
      if (!page?.entrances || !book.source) return;
      for (const card of page.entrances)
        arrive(card, book.source.draft ? undefined : book.source.id, true);
    },
  );

  // 一整节只有角色时，等所有初见弹窗关闭后再由原推进器接到下一句。
  // 流式末节未收齐时留在原处，回看时卡与下一句已经合为一页。
  watch(
    () =>
      book.page?.entranceOnly &&
      book.atEdge &&
      book.canAdvance &&
      !current.value &&
      !queue.value.length &&
      !hasOpenDialog()
        ? book.page
        : undefined,
    (advance) => {
      if (advance && !switching) book.next();
    },
    { flush: 'post' },
  );

  // 生成期间可能正在看别的弹窗，等它退出再接管焦点。
  const ready = computed(() => !current.value && queue.value.length > 0 && !hasOpenDialog());
  watch(
    ready,
    (show) => {
      if (!show) return;
      current.value = queue.value[0];
      queue.value = queue.value.slice(1);
    },
    { flush: 'post' },
  );

  function skip() {
    const record = generating.value ? draft : published;
    if (record) record.skipped = true;
    clear();
  }

  function replay(card: TurnCharacterCard, id?: string) {
    if (!novel.value || !fx.value || current.value || hasOpenDialog()) return;
    stageId.value = id;
    current.value = card;
  }

  return { arrive, current, messageId: stageId, skip, cardsOf, replay, handoffId };
}
