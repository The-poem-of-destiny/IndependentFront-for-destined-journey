import { describe, expect, it } from 'vitest';
import { assertGiftOutcome, giftInput } from '../../../src/core/turn/gift';

const gift = { item: '药/草~包', recipient: '同伴', quantity: 2 };
const potion = (数量: number) => ({
  数量,
  品质: '普通',
  效果: { 恢复: '体力' },
  _隐藏: false,
});
const inventory = (n: number): Record<string, ReturnType<typeof potion>> =>
  n ? { [gift.item]: potion(n) } : {};
function snapshot(held = 3, owned = 0, other = 1) {
  return {
    主角: { 背包: inventory(held), 装备: {} },
    关系列表: {
      同伴: { 在场: true, _隐藏: false, 好感度: 10, 背包: inventory(owned), 装备: {} },
      旅人: { 在场: false, 背包: inventory(other) },
    },
  };
}

describe('玩家在背包中明确指定赠礼', () => {
  it('生成行动不提前转移物品，拒绝或接受都允许独立的剧情变化', () => {
    const before = snapshot();
    const input = giftInput(before, gift);
    expect(input).toContain(gift.item);
    expect(input).toContain(gift.recipient);
    expect(input).toContain('2');
    const declined = snapshot();
    declined.关系列表.同伴.好感度 = 9;
    assertGiftOutcome(before, declined, gift);
    const accepted = snapshot(1, 2);
    accepted.关系列表.同伴.在场 = false;
    assertGiftOutcome(before, accepted, gift);
    expect(before).toEqual(snapshot());
  });

  it('支持整件交付和同名同属性堆叠，允许同时获得无关物品', () => {
    const after = snapshot(0, 3);
    Object.assign(after.主角.背包, { 书: { 数量: 1 } });
    assertGiftOutcome(snapshot(2, 1), after, gift);
  });

  it.each([0, -1, 1.5, 4, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1])(
    '发送前拒绝非法或超出持有量的数量 %s',
    (quantity) => {
      expect(() => giftInput(snapshot(), { ...gift, quantity })).toThrow();
    },
  );

  it('拒绝缺失、隐藏、缺席和同名冲突的对象', () => {
    const state = snapshot(3, 1);
    expect(() => giftInput(state, { ...gift, item: '不存在' })).toThrow();
    expect(() => giftInput(state, { ...gift, recipient: '旅人' })).toThrow('在场');
    const person = state.关系列表.同伴;
    person._隐藏 = true;
    expect(() => giftInput(state, gift)).toThrow();
    person._隐藏 = false;
    person.背包[gift.item].品质 = '稀有';
    expect(() => giftInput(state, gift)).toThrow('属性');
    person.背包[gift.item] = potion(1);
    person.装备 = { [gift.item]: {} };
    expect(() => giftInput(state, gift)).toThrow('装备');
    person.装备 = {};
    state.主角.背包[gift.item]._隐藏 = true;
    expect(() => giftInput(state, gift)).toThrow();
  });

  it.each([
    [1, 0],
    [3, 2],
    [2, 1],
    [0, 3],
    [1, 1],
  ])('单边变动、数量弄错或重复扣除均拒绝（剩余 %s，收到 %s）', (held, owned) => {
    expect(() => assertGiftOutcome(snapshot(), snapshot(held, owned), gift)).toThrow('赠礼未结清');
  });

  it('数量守恒也要核对剩余物品与收到物品的完整属性', () => {
    const accepted = snapshot(1, 2);
    accepted.关系列表.同伴.背包[gift.item].效果.恢复 = '法力';
    expect(() => assertGiftOutcome(snapshot(), accepted, gift)).toThrow('属性');
    const refused = snapshot();
    refused.主角.背包[gift.item].品质 = '损坏';
    expect(() => assertGiftOutcome(snapshot(), refused, gift)).toThrow('属性');
  });

  it('不可通过第三方、同名装备或无效数量制造额外物品', () => {
    expect(() => assertGiftOutcome(snapshot(), snapshot(1, 2, 2), gift)).toThrow('其他人物');
    const after = snapshot(1, 2);
    after.关系列表.同伴.装备 = { [gift.item]: {} };
    expect(() => assertGiftOutcome(snapshot(), after, gift)).toThrow('同名装备');
    after.关系列表.同伴.装备 = {};
    Object.assign(after.主角.背包, { [gift.item]: { 品质: '普通' } });
    expect(() => assertGiftOutcome(snapshot(), after, gift)).toThrow('数量无效');
  });
});
