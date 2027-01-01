import { z } from 'zod';
import { ITEM_TYPES, RARITY_LEVELS } from '@engine/content/field-enums';
import { deepEqualVars } from '@engine/ejs/ejs-vars-diff';
import { discardPlan, unequipPlan } from '@engine/turn/actions/inventory';
import { integer, row, type Row } from '@engine/turn/actions/shared';
import { applyPatches } from '@engine/turn/patch';
import { workshopPreviewValue } from './workshop-card-preview';
import { workshopKeyVisible } from './workshop-card-projection';

// 新物品只能进入背包。省略数量的单件物品按一件处理，不接收位置、隐藏标记或其他私有字段。
const newItem = z.strictObject({
  类型: z.enum(ITEM_TYPES),
  品质: z.enum(RARITY_LEVELS),
  数量: z.int().positive().default(1),
  标签: z.array(z.string()).optional(),
  效果: z.record(z.string(), z.string()).optional(),
  描述: z.string().optional(),
});

function fields(value: unknown): Row {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('物品数据格式错误');
  return value as Row;
}

function checkName(name: string, filter: (s: string) => string) {
  if (!workshopKeyVisible(name, filter)) throw new Error('物品名称无法完整显示，已取消修改');
}

function consume(hero: Row, name: string, quantity: number) {
  const bag = fields(hero.背包);
  const [edit] = discardPlan(hero, name, quantity).operations;
  if (edit.op === 'remove') delete bag[name];
  else fields(bag[name]).数量 = edit.value;
}

/** 只从帧的差异提取物品操作。在游戏原始副本上重做扣物，不把过滤后的主角整份写回。 */
export function workshopInventory(
  raw: unknown,
  before: unknown,
  after: unknown,
  filter: (s: string) => string,
) {
  const { 背包: oldBag, 装备: oldGear, ...previous } = fields(before);
  const { 背包: bag, 装备: gear, ...proposed } = fields(after);
  if (!deepEqualVars(previous, proposed)) throw new Error('工坊不能直接修改主角字段');
  const original = JSON.stringify(fields(raw));
  let hero: Row = JSON.parse(original);
  const details: string[] = [];
  let added = false;
  if (!deepEqualVars(oldGear, gear)) {
    const worn = fields(oldGear);
    const next = fields(gear);
    for (const [name, value] of Object.entries(next)) {
      if (!Object.prototype.hasOwnProperty.call(worn, name) || !deepEqualVars(worn[name], value))
        throw new Error('工坊不能穿戴或修改装备');
    }
    for (const name of Object.keys(worn)) {
      if (Object.prototype.hasOwnProperty.call(next, name)) continue;
      checkName(name, filter);
      // 必须按原规则卸下，验证词条、同名堆叠和上限变化，再只扣刚卸下的一件。
      const { operations } = unequipPlan(hero, name);
      const result = applyPatches({ 主角: hero }, operations, (stat) => stat);
      if (result.warnings.length) throw new Error('无法安全处理装备，请先手动卸下');
      const changed = fields(result.stat.主角);
      consume(changed, name, 1);
      details.push('卸下并消耗「' + name + '」× 1');
      for (const field of ['生命值', '法力值', '体力值']) {
        const from = row(row(hero[field]).上限).额外;
        const to = row(row(changed[field]).上限).额外;
        if (from !== to) details.push(field + '额外上限（' + from + ' → ' + to + '）');
      }
      hero = changed;
    }
  }
  if (!deepEqualVars(oldBag, bag)) {
    const prev = fields(oldBag);
    const next = fields(bag);
    const actual = fields(hero.背包);
    for (const name of new Set([...Object.keys(prev), ...Object.keys(next)])) {
      if (deepEqualVars(prev[name], next[name])) continue;
      checkName(name, filter);
      if (!Object.prototype.hasOwnProperty.call(prev, name)) {
        const item = newItem.safeParse(next[name]);
        if (!item.success || Object.prototype.hasOwnProperty.call(actual, name))
          throw new Error('新增背包物品格式错误');
        added = true;
        actual[name] = item.data;
        const { 数量, 品质, 类型, ...extra } = item.data;
        details.push(`新增「${name}」× ${数量}（${品质} · ${类型}）`);
        if (Object.keys(extra.效果 ?? {}).some((key) => !workshopKeyVisible(key, filter)))
          throw new Error('新增物品效果名称无法完整显示');
        for (const [field, value] of Object.entries(extra)) {
          const { text, masked } = workshopPreviewValue(value, filter);
          if (masked) throw new Error('新增物品含有隐藏文字，无法完整确认');
          details.push(`「${name}」${field}  ${text}`);
        }
        continue;
      }
      const { 数量, ...item } = fields(prev[name]);
      const count = integer(数量);
      let remaining = 0;
      if (Object.prototype.hasOwnProperty.call(next, name)) {
        const { 数量: amount, ...rest } = fields(next[name]);
        remaining = integer(amount);
        if (remaining < 0 || remaining >= count || !deepEqualVars(item, rest))
          throw new Error('已有背包物品只能扣减数量');
      }
      consume(hero, name, count - remaining);
      details.push(`消耗「${name}」× ${count - remaining}（${count} → ${remaining}）`);
    }
  }
  if (!details.length) throw new Error('没有可确认的物品变更');
  return {
    details,
    canExchange: !added,
    apply(stat: Row) {
      if (JSON.stringify(stat.主角) !== original) throw new Error('物品已变化，请重新操作');
      stat.主角 = hero;
    },
  };
}
