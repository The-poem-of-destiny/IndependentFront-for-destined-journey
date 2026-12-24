import { describe, expect, it, vi } from 'vitest';
import { CommittedHistory } from '../../../src/core/turn/prompt/history-cache';

describe('缓存直出仅复用完全一致的已提交祖先', () => {
  it('分支、正文、行动和配置变化时截断，失败渲染不替换旧缓存', () => {
    const cache = new CommittedHistory();
    const render = vi.fn((raw: string) => raw.toUpperCase());
    const floor = (id: string, raw = id, input = '') => ({
      id,
      kind: 'story' as const,
      data: { raw, input },
    });
    const first = [floor('0'), floor('a')];
    expect(cache.project('本档', first, render)).toEqual({ hits: 0, contents: ['0', 'A'] });
    expect(cache.project('本档', [...first, floor('b')], render).hits).toBe(2);
    expect(render).toHaveBeenCalledTimes(3);
    expect(cache.project('本档', [floor('0'), floor('c'), floor('b')], render).hits).toBe(1);
    expect(cache.project('本档', [floor('0'), floor('c', '改动')], render).hits).toBe(1);
    expect(cache.project('本档', [floor('0'), floor('c', '改动', '输入')], render).hits).toBe(1);
    expect(cache.project('另一模型', first, render).hits).toBe(0);
    expect(() =>
      cache.project('新预设', first, () => {
        throw new Error('历史损坏');
      }),
    ).toThrow('历史损坏');
    expect(cache.project('另一模型', first, render).hits).toBe(2);
  });
});
