import { describe, it, expect, vi } from 'vitest';
import { openReference, replay, type ReplayRules } from '../../../src/core/turn/replay';

const reply = (contents: string) =>
  '正文<UpdateVariable><JSONPatch>' + contents + '</JSONPatch></UpdateVariable>';
function sample(): ReplayRules {
  return {
    contentId: 'v1',
    plan: { version: '1' },
    initial: { 主角: { 金钱: 0 } },
    opening: reply('[{"op":"replace","path":"/主角/金钱","value":10}]'),
    normalize: structuredClone,
    apply(stat, _previous, runtime, seed) {
      runtime.seed = seed;
      return { stat, runtime, warnings: [] };
    },
  };
}
describe('离线回放', () => {
  it('更新完成后只清除顶层的 MVU 临时字段，不影响嵌套同名字段或自动化返回值', () => {
    const rules = sample();
    rules.apply = (stat, _previous, runtime) => ({
      stat: Object.freeze({ ...stat, $internal: { 本楼: true }, 扩展: { $internal: '保留' } }),
      runtime,
      warnings: [],
    });
    const { data } = openReference(rules);
    const next = replay(rules, data, '继续', reply('[]'), 42);
    for (const floor of [data, next]) {
      expect(floor.stat).not.toHaveProperty('$internal');
      expect(floor.stat.扩展).toEqual({ $internal: '保留' });
      expect(floor.runtime.changes).not.toContainEqual(
        expect.objectContaining({ path: '/$internal' }),
      );
    }
  });
  it('建档和后续回放都保留原卡未声明的顶层分区，已声明的分区仍按规则转换', () => {
    const rules = sample();
    rules.initial = { 主角: { 金钱: 0, 临时值: true }, 城镇: { 声望: 1 } };
    rules.normalize = (stat) => ({ 主角: { 金钱: (stat.主角 as { 金钱: number }).金钱 } });
    const { base, data } = openReference(rules);
    expect(base).toEqual({ 主角: { 金钱: 0 }, 城镇: { 声望: 1 } });
    expect(data.stat).toEqual({ 主角: { 金钱: 10 }, 城镇: { 声望: 1 } });
    const next = replay(
      rules,
      data,
      '帮助居民',
      reply('[{"op":"delta","path":"/城镇/声望","value":2}]'),
      1,
    );
    expect(next.stat.城镇).toEqual({ 声望: 3 });
    expect(data.stat.城镇).toEqual({ 声望: 1 });
    expect(rules.initial).toEqual({ 主角: { 金钱: 0, 临时值: true }, 城镇: { 声望: 1 } });
  });
  it('父楼与同级结果独立，失败候选不执行自动化', () => {
    const rules = sample();
    const { data, base } = openReference(rules);
    expect(base).toEqual(rules.initial);
    const run = vi.spyOn(rules, 'apply');
    const sibling = replay(
      rules,
      data,
      '消费',
      reply('[{"op":"delta","path":"/主角/金钱","value":-3}]'),
      42,
    );
    expect(sibling.stat.主角).toEqual({ 金钱: 7 });
    expect(sibling.runtime.seed).toBe(42);
    expect(data.runtime.seed).toBe(0);
    expect(data.stat.主角).toEqual({ 金钱: 10 });
    expect(() => replay(rules, data, '消费', reply('['), 42)).toThrow();
    expect(() => replay(rules, data, '消费', reply('[]').slice(2), 42)).toThrow('正文');
    expect(() => replay({ ...rules, contentId: 'v2' }, data, '消费', reply('[]'), 42)).toThrow(
      '版本',
    );
    expect(run).toHaveBeenCalledTimes(1);
  });
  it('自动化异常时不修改父楼的游戏和消息变量', () => {
    const rules = sample(),
      { data } = openReference(rules);
    const before = structuredClone(data);
    rules.apply = (stat, previous, runtime) => {
      stat.主角 = {};
      previous.主角 = {};
      runtime.seed = 17;
      throw new Error('自动化失败');
    };
    expect(() => replay(rules, data, '继续', reply('[]'), 42)).toThrow('自动化失败');
    expect(data).toEqual(before);
  });
});
