import { describe, expect, it } from 'vitest';
import { giftInput } from '../../../src/core/turn/gift';

describe('赠礼行动', () => {
  const gift = { item: '药/水~', recipient: '旅人', quantity: 2.5 };

  it('仅按所选内容生成可编辑的文字，不查询库存和人物状态', () => {
    expect(giftInput(gift)).toBe('我将「药/水~」× 2.5 递给旅人，看看对方是否愿意收下。');
  });

  it.each([0, -1, NaN, Infinity])('不为无效数量 %s 填写行动', (quantity) => {
    expect(giftInput({ ...gift, quantity })).toBeUndefined();
  });

  it.each(['', '  ', '换\n行', '<指令>', '__proto__'])('不为无效名称 %j 填写行动', (name) => {
    expect(giftInput({ ...gift, item: name })).toBeUndefined();
    expect(giftInput({ ...gift, recipient: name })).toBeUndefined();
  });
});
