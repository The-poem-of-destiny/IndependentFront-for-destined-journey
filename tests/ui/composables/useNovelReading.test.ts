import { effectScope, nextTick, shallowRef } from 'vue';
import { describe, expect, it, vi } from 'vitest';
import { useNovelReading } from '@ui/composables/useNovelReading';
import type { NovelSource } from '@ui/lib/novel-pages';
import { createStagePlayback, deriveStagePlayback } from '@ui/lib/stage-playback';
import { floorStory } from '@ui/lib/turn-chat';

function frame(text: string, draft = false): NovelSource {
  const story = floorStory(text);
  return {
    id: draft ? 'draft:1' : 'floor',
    saveId: 'save',
    content: story.content,
    depth: 0,
    view: draft ? deriveStagePlayback(createStagePlayback({ ...story, closed: false })) : null,
    draft,
    streaming: false,
    handoff: false,
  };
}

describe('视觉小说页内进度', () => {
  it('未读区域流入新文字更新等待状态，不反复编译当前美化', async () => {
    const scope = effectScope();
    try {
      const input = shallowRef(frame('首段。<beat/>次段', true));
      const rules = vi.fn(() => []);
      const book = scope.run(() =>
        useNovelReading({
          source: () => input.value,
          rules,
          showImage: () => false,
          advance: () => false,
          skip: () => {},
        }),
      )!;
      expect(book.page.text).toBe('首段。');
      expect(book.waiting).toBe(true);
      for (const part of ['。', '。<beat/>末', '。<beat/>末段。']) {
        input.value = frame('首段。<beat/>次段' + part, true);
        await nextTick();
        expect(book.page.text).toBe('首段。');
      }
      expect(rules).toHaveBeenCalledOnce();
      expect(book.waiting).toBe(false);
      expect(book.canAdvance).toBe(true);
      input.value = frame('改写。<beat/>次段。', true);
      await nextTick();
      expect(book.page.text).toBe('改写。');
      expect(rules).toHaveBeenCalledTimes(2);
    } finally {
      scope.stop();
    }
  });

  it('重排和暂时返回原版按原文偏移续读，不触发推进或跳段', async () => {
    const scope = effectScope();
    try {
      const original = frame('甲乙丙丁戊己庚辛壬癸子丑寅卯辰巳午未申酉戌亥');
      const input = shallowRef<NovelSource | null>(original);
      const advance = vi.fn(() => false);
      const skip = vi.fn();
      const book = scope.run(() =>
        useNovelReading({
          source: () => input.value,
          rules: () => undefined,
          showImage: () => false,
          advance,
          skip,
        }),
      )!;
      book.resize(8, 1);
      book.next();
      book.next();
      expect(book.page.text).toBe('午未申酉戌亥');
      book.resize(12, 1);
      expect(book.page.text).toBe('寅卯辰巳午未申酉戌亥');
      input.value = null;
      await nextTick();
      input.value = original;
      await nextTick();
      book.resize(8, 1);
      expect(book.page.text).toBe('午未申酉戌亥');
      expect(advance).not.toHaveBeenCalled();
      expect(skip).not.toHaveBeenCalled();
    } finally {
      scope.stop();
    }
  });
});
