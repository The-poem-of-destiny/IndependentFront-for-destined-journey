import { expect, it, vi } from 'vitest';
import { findLast, findLastIndex } from '@engine/utils/find-last';

it('从末尾遇到首个匹配就停止，不复制或倒置整个历史', () => {
  const rows = Object.freeze(Array.from({ length: 1000 }, (_, id) => ({ id })));
  const match = vi.fn((row: { id: number }) => row.id % 2 === 0);
  expect(findLast(rows, match)).toBe(rows[998]);
  expect(match).toHaveBeenCalledTimes(2);
  expect(findLastIndex(rows, (row) => row.id === 0)).toBe(0);
});

it('空列表和没有匹配项时，索引和元素分别返回 -1 和 undefined', () => {
  expect(findLastIndex([], () => true)).toBe(-1);
  expect(findLast([1, 2], () => false)).toBeUndefined();
});
