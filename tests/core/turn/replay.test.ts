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
