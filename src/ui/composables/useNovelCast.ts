import { computed, type Ref } from 'vue';
import type { CharacterState, ChatMessage } from '@engine/types/types';
import type { TurnCharacterCard } from '../lib/turn-character-card';
import type { NovelLine, NovelPage, NovelSource } from '../lib/novel-pages';

export type NovelMember = TurnCharacterCard | CharacterState;

function resolveName(members: Map<string, NovelMember>, name: string) {
  if (!name) return;
  const exact = members.get(name);
  if (exact) return exact;
  // 简称或别名只能对应一人。两位同名人物不能互相借用立绘或档案。
  let match: NovelMember | undefined;
  for (const member of members.values()) {
    if (
      member.name.split(/[·・]/, 1)[0] !== name &&
      !('aliases' in member && member.aliases?.includes(name))
    )
      continue;
    if (match) return;
    match = member;
  }
  return match;
}

interface Options {
  book: {
    source: Pick<NovelSource, 'id' | 'draft'> | null;
    page: Pick<NovelPage, 'portrait'> | undefined;
    readLines: readonly Pick<NovelLine, 'speaker' | 'entrances'>[];
  };
  roster: Readonly<Ref<readonly CharacterState[]>>;
  messages: () => readonly ChatMessage[];
  cardsOf: (msg: ChatMessage) => ReadonlyMap<string, TurnCharacterCard> | undefined;
  parent: () => string | undefined;
  handoffId: Readonly<Ref<string | undefined>>;
}

export function useNovelCast({ book, roster, messages, cardsOf, parent, handoffId }: Options) {
  const sourceId = computed(() => book.source?.id);
  const draft = computed(() => book.source?.draft);
  // 只在换楼或历史变化时索引一次，流式预览和逐页推进不反复扫描整档。
  const history = computed(() => {
    const snapshots = new Map<string, TurnCharacterCard>();
    const origins = new Map<string, string>();
    const pending = new Set<string>();
    if (sourceId.value) {
      // 未分节时正式楼可能已经入库，草稿还在屏幕上。未读同楼角色不能借名册提前出现。
      const boundary = draft.value ? handoffId.value : sourceId.value;
      const stop = !boundary ? parent() : undefined;
      for (const msg of messages()) {
        if (msg.id === boundary) {
          for (const name of cardsOf(msg)?.keys() ?? []) pending.add(name);
          break;
        }
        for (const [name, card] of cardsOf(msg) ?? []) {
          if (snapshots.has(name)) continue;
          snapshots.set(name, card);
          origins.set(name, msg.id);
        }
        if (msg.id === stop) break;
      }
    }
    return { snapshots, origins, pending };
  });

  const playerNames = computed(() => {
    const player = roster.value.find((person) => person.type === 'player');
    return new Set(player ? [player.name, ...(player.aliases ?? [])] : []);
  });
  const cast = computed(() => {
    const { snapshots, origins, pending } = history.value;
    const known = new Map<string, NovelMember>(snapshots);
    const profiles = new Map(snapshots);
    const sources = new Map(origins);
    const here = new Set<string>();
    const cards: NovelMember[] = [];
    const absent: NovelMember[] = [];
    const registered = new Map(roster.value.map((person) => [person.name, person]));
    // 入库可能早于读到初见。未读新人两组都不能出现，已入册的旧人按存档在场字段分组。
    for (const person of roster.value) {
      if (person.type !== 'npc' || (pending.has(person.name) && !snapshots.has(person.name)))
        continue;
      known.set(person.name, person);
      if (person.present) here.add(person.name);
    }
    for (const line of book.readLines) {
      for (const card of line.entrances ?? []) {
        const person = registered.get(card.name);
        if (person?.type === 'player') continue;
        known.set(card.name, card);
        profiles.set(card.name, card);
        sources.delete(card.name);
        if (!person || person.present) here.add(card.name);
      }
      if (!line.speaker || playerNames.value.has(line.speaker)) continue;
      const speaker = resolveName(known, line.speaker);
      if (speaker && !registered.has(speaker.name)) here.add(speaker.name);
    }
    for (const member of known.values()) (here.has(member.name) ? cards : absent).push(member);
    return { cards, absent, known, profiles, origins: sources };
  });
  const active = computed(() => {
    const name = book.page?.portrait;
    return name && !playerNames.value.has(name) ? resolveName(cast.value.known, name) : undefined;
  });
  return { cast, active };
}
