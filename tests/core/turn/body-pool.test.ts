import { describe, expect, it } from 'vitest';
import { drawBodyPool, isBodyPool } from '../../../src/core/turn/body-pool';

const pool = {
  female_build: { 甲: 1, 乙: 3 },
  female_bust: { 丙: 2 },
  male_build: { 甲: 0, 乙: 1, 丙: 3 },
};
describe('助手体型权重', () => {
  it('每个位置独立抽取，边界和权重零不会错选', () => {
    expect(isBodyPool(pool)).toBe(true);
    const samples = [0, 0.25, 0.999];
    expect(drawBodyPool(pool, false, () => samples.shift()!)).toBe('[乙, 丙, 丙]');
    expect(drawBodyPool(pool, true, () => 0)).toBe('[甲·丙, 甲·丙, 甲·丙]');
  });
  it('导入无效权重时拒绝整个分组', () => {
    for (const male_build of [
      {},
      { 甲: 0 },
      { 甲: -1 },
      { 甲: 1.5 },
      { 甲: 11 },
      { 甲: '1' },
      { '<宏>': 1 },
      { constructor: 3 },
    ]) {
      expect(isBodyPool({ ...pool, male_build })).toBe(false);
    }
  });
});
