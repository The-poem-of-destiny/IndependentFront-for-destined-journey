import { computed, proxyRefs, ref, shallowRef, watch } from 'vue';
import type { BeautifierRule } from '@engine/types/types';
import { novelLines, novelPages, type NovelSource } from '../lib/novel-pages';
import { readBackground } from '../lib/novel-route';

interface Options {
  source: () => NovelSource | null;
  rules: () => BeautifierRule[] | undefined;
  showImage: (occurrence: number) => boolean;
  advance: () => boolean;
  skip: () => void;
}

/**
 * 阅读位置只是已经可见的文字里的页码。唯一能解锁下一节的是 ChatFlow 的推进器。
 * 由 ChatFlow 持有，收起阅读器时不播放、不编译隐藏内容，回来还能接着读。
 */
export function useNovelReading(options: Options) {
  const size = shallowRef({ columns: 44, rows: 3 });
  const position = shallowRef({ line: 0, offset: 0 });
  const source = computed(options.source);
  // 流式输入每个字都会更新等待状态，已揭晓的整节不必跟着重新匹配正则和排版。
  const visible = computed<NovelSource | null>((prev) => {
    const input = source.value;
    if (!input?.draft || !input.view || !prev?.draft || !prev.view) return input;
    const { visibleEnd, revealedCount, sections } = input.view;
    if (
      input.id !== prev.id ||
      input.saveId !== prev.saveId ||
      visibleEnd !== prev.view.visibleEnd ||
      revealedCount !== prev.view.revealedCount ||
      !input.content.startsWith(prev.content.slice(0, visibleEnd))
    )
      return input;
    for (let i = 1; i < revealedCount; i++) {
      if (sections[i].start !== prev.view.sections[i].start) return input;
    }
    const cues = (item: NovelSource) => item.backgrounds?.filter(({ at }) => at < visibleEnd);
    if (JSON.stringify(cues(input)) !== JSON.stringify(cues(prev))) return input;
    return prev;
  });
  const lines = computed(() => {
    const input = visible.value;
    return input ? novelLines(input, options.rules(), options.showImage) : [];
  });
  const pages = computed(() => novelPages(lines.value, size.value.columns, size.value.rows));
  const count = computed(() => pages.value.length);
  const index = computed(() => {
    const { line, offset } = position.value;
    for (let i = pages.value.length - 1; i >= 0; i--) {
      const page = pages.value[i];
      if (page.line < line || (page.line === line && page.offset <= offset)) return i;
    }
    return 0;
  });
  const page = computed(() => pages.value[index.value]);
  // 按原文行记录本楼已读范围，回翻和重新分页都不收回已见人物。
  const through = ref(0);
  const readLines = computed(() =>
    lines.value.slice(0, Math.max(through.value, page.value?.line ?? 0) + 1),
  );
  const atEdge = computed(() => index.value + 1 >= count.value);
  const canAdvance = computed(() => !atEdge.value || !!source.value?.view?.canAdvance);
  const waiting = computed(() => atEdge.value && !!source.value?.view?.waiting);

  function go(i: number) {
    const target = pages.value[i];
    if (target) position.value = { line: target.line, offset: target.offset };
  }

  let last: NovelSource | undefined;
  const followEnd = ref(false);
  let beforeDraft: { id: string; position: typeof position.value; through: number } | undefined;
  watch(
    source,
    (next) => {
      if (!next) return;
      const prev = last;
      last = next;
      const sameSave = prev && prev.saveId === next.saveId;
      if (!sameSave) beforeDraft = undefined;
      if (sameSave && !prev.draft && next.draft) {
        beforeDraft = { id: prev.id, position: position.value, through: through.value };
      }
      if (sameSave && prev.draft && !next.draft && beforeDraft?.id === next.id) {
        // 取消、失败都留在原楼。旧楼也可能曾有流式内容，不能误认作本轮定稿。
        position.value = beforeDraft.position;
        through.value = beforeDraft.through;
        beforeDraft = undefined;
        followEnd.value = false;
        return;
      }
      const handedOff = sameSave && prev.draft && !next.draft && next.handoff;
      if (!next.draft) beforeDraft = undefined;
      const changed = !sameSave || (prev.id !== next.id && !handedOff);
      const sections = next.view?.revealedCount ?? 0;
      if (changed) {
        followEnd.value = false;
        through.value = 0;
      }
      if (followEnd.value && !changed) {
        go(count.value - 1);
      } else if (changed || (sections && sections > (prev?.view?.revealedCount ?? 0))) {
        // 切回时，如果原版已继续推进，定位到刚放出的那一节，避免从头重播。
        const first = sections > 1 ? pages.value.findIndex((p) => p.section === sections - 1) : 0;
        go(first < 0 ? count.value - 1 : first);
      } else if (handedOff && prev.streaming && position.value.line > 0) {
        // 流式预览用纯文本，定稿规则可能把多段合成一张卡。定位到第一处发生变化的
        // 已读段落，避免按旧段号越过新出现的美化卡。
        const preview = novelLines(prev, undefined, () => false);
        const lastPreview = Math.min(position.value.line, preview.length - 1);
        for (let i = 0; i <= lastPreview; i++) {
          const line = lines.value[i];
          if (
            !line ||
            line.rich?.kind !== preview[i].rich?.kind ||
            line.text !== preview[i].text ||
            line.speaker !== preview[i].speaker
          ) {
            position.value = { line: i, offset: 0 };
            through.value = i;
            break;
          }
        }
      } else if (prev && !handedOff && !next.draft && prev.content !== next.content) {
        through.value = 0;
        go(0);
      }
      if (!next.draft) followEnd.value = false;
    },
    { immediate: true },
  );
  watch(
    page,
    (current) => {
      if (current) through.value = Math.max(through.value, current.line);
    },
    { flush: 'post' },
  );

  function next() {
    if (!atEdge.value) {
      go(index.value + 1);
      return true;
    }
    return options.advance();
  }

  function previous() {
    followEnd.value = false;
    go(index.value - 1);
  }

  function skip() {
    followEnd.value = true;
    options.skip();
    go(count.value - 1);
  }

  function resize(columns: number, rows: number) {
    if (size.value.columns !== columns || size.value.rows !== rows) size.value = { columns, rows };
  }

  return proxyRefs({
    source,
    page,
    readLines,
    index,
    count,
    canAdvance,
    waiting,
    atEdge,
    nextBackgroundTag: computed(() => pages.value[index.value + 1]?.background?.tag),
    background: (origin: string, hero: string, preferSnapshot: boolean) =>
      readBackground(pages.value, index.value, origin, hero, preferSnapshot),
    previous,
    next,
    skip,
    resize,
  });
}

export type NovelReading = ReturnType<typeof useNovelReading>;
