import { z } from 'zod';
import { deepEqualVars } from '../ejs/ejs-vars-diff';
import { lookup, row, safeKey, type Row } from './actions/shared';
import type { FloorData } from './floor-store';

const name = z.string().refine(safeKey);
const intent = z.strictObject({ item: name, recipient: name, quantity: z.int().positive() });
export type GiftIntent = z.infer<typeof intent>;
type Stat = FloorData['stat'];

function entry(collection: unknown, key: string) {
  const items = row(collection);
  return Object.prototype.hasOwnProperty.call(items, key) ? items[key] : undefined;
}

// 只有整项缺席才表示没有这件物品。缺失、负数或非整数数量不能按零结算。
function stack(owner: Row, item: string, original: Row): number {
  const bag = owner.背包;
  if (!bag || typeof bag !== 'object' || Array.isArray(bag))
    throw new Error('无法核对赠礼背包，请检查角色数据');
  const value = entry(bag, item);
  if (value === undefined) return 0;
  const current = row(value);
  const count = current.数量;
  if (typeof count !== 'number' || !Number.isSafeInteger(count) || count <= 0)
    throw new Error('赠礼物品数量无效');
  if (!deepEqualVars({ ...current, 数量: 0 }, { ...original, 数量: 0 }))
    throw new Error('同名物品属性不一致，无法合并赠礼');
  return count;
}

function prepare(stat: Stat, gift: GiftIntent) {
  if (!intent.safeParse(gift).success) throw new Error('请选择物品、在场人物和正整数数量');
  const hero = row(stat.主角);
  const original = lookup(hero.背包, gift.item);
  const recipient = lookup(stat.关系列表, gift.recipient);
  if (recipient.在场 !== true) throw new Error('只能向在场人物赠礼');
  const held = stack(hero, gift.item, original);
  if (held < gift.quantity) throw new Error('赠礼数量超过背包库存');
  if (entry(recipient.装备, gift.item) !== undefined)
    throw new Error('对方有同名装备，不能确定赠礼归属');
  const owned = stack(recipient, gift.item, original);
  if (!Number.isSafeInteger(owned + gift.quantity)) throw new Error('赠礼后物品数量超出范围');
  return { original, held, owned };
}

/** 只产生玩家行动，接收与拒绝由叙事决定，当前背包保持原样。 */
export function giftInput(stat: Stat, gift: GiftIntent): string {
  prepare(stat, gift);
  return `我将「${gift.item}」× ${gift.quantity} 递给${gift.recipient}，看看对方是否愿意收下。`;
}

/** 在 Schema 和自动化之后核对最终归属。只对玩家明确指定的这件赠礼进行双边检查。 */
export function assertGiftOutcome(before: Stat, after: Stat, gift: GiftIntent): void {
  const { original, held, owned } = prepare(before, gift);
  const hero = row(after.主角);
  const recipient = lookup(after.关系列表, gift.recipient);
  const spent = held - stack(hero, gift.item, original);
  const received = stack(recipient, gift.item, original) - owned;
  if (spent !== received || (spent !== 0 && spent !== gift.quantity))
    throw new Error(
      `赠礼未结清。「${gift.item}」在主角背包中变化 ${-spent}，在${gift.recipient}背包中变化 ${received}。收下时应转移 ${gift.quantity} 件，拒绝时双方数量都不变。`,
    );

  // 同名装备与第三方背包不能用来绕过赠礼结算。其他物品和剧情变化仍按原卡规则处理。
  const unchanged = (a: Row, b: Row, group: '装备' | '背包') =>
    deepEqualVars(entry(a[group], gift.item), entry(b[group], gift.item));
  if (!unchanged(row(before.主角), hero, '装备')) throw new Error('赠礼不能同时改变同名装备');
  const from = row(before.关系列表);
  const to = row(after.关系列表);
  for (const actor of new Set([...Object.keys(from), ...Object.keys(to)])) {
    const a = row(entry(from, actor));
    const b = row(entry(to, actor));
    if (!unchanged(a, b, '装备') || (actor !== gift.recipient && !unchanged(a, b, '背包')))
      throw new Error('赠礼不能同时改变同名装备或其他人物持有的同名物品');
  }
}
