import { normalizeSlot, type EquipSlot } from '../../content/field-enums';
import { deepEqualVars } from '../../ejs/ejs-vars-diff';
import { integer, key, lookup, row, type Edit, type Plan, type Row } from './shared';

export function itemSlot(item: Row): EquipSlot | null {
  const type = String(item.类型 ?? '');
  const direct = normalizeSlot(type);
  if (direct) return direct;
  if (/(?:剑|斧|刀|枪|弓|杖|匕首|锤|弩|矛)$/.test(type)) return '武器';
  if (/盾$/.test(type)) return '副手';
  if (/(?:甲|袍|外套)$/.test(type)) return '身体';
  if (/(?:戒指|项链|耳环|护符|手镯|胸针)$/.test(type)) return '饰品';
  return null;
}

function debit(item: Row, name: string, quantity = 1): Edit {
  const count = integer(item.数量);
  const path = '/主角/背包/' + key(name);
  if (integer(quantity) < 1) throw new Error('物品数量必须为正整数');
  if (count < quantity) throw new Error('库存不足');
  return count === quantity
    ? { op: 'remove', path }
    : { op: 'replace', path: path + '/数量', value: count - quantity };
}

/** 装备和背包可能各有一件同名物品。只从背包扣除，不修改穿戴状态或属性。 */
export function discardPlan(hero: Row, name: string, quantity: number): Plan {
  const item = lookup(hero.背包, name);
  if (item.位置 !== undefined) throw new Error('请先卸下已穿戴的物品');
  return {
    text: `丢弃「${name}」× ${quantity}`,
    operations: [debit(item, name, quantity)],
    protectedPaths: ['/主角/背包/' + key(name)],
  };
}

const conditionalTitle = /条件|每次|首次|触发|持续|濒死|低于|高于|时$|后$|期间$|结束$|若|仅限/;

// 穿脱时已处理的固定上限词条，战斗中无需再叠加。
export function equipmentBonus(title: string, text: string) {
  if (conditionalTitle.test(title.trim())) return null;
  const pattern = /^(生命值|体力值|法力值)上限\s*[:：]?\s*([+-]\d+)$/;
  return pattern.exec(text) ?? pattern.exec(title + text);
}

// 只支持明确的固定上限修正。复杂效果保持原文，不能由界面传入数值或解释为脚本。
function bonuses(hero: Row, item: Row, sign: 1 | -1): Edit[] {
  const totals = new Map<string, number>();
  if (!item.效果 || typeof item.效果 !== 'object' || Array.isArray(item.效果))
    throw new Error('装备效果数据不完整，请通过叙事操作');
  if (Array.isArray(item.标签) && item.标签.some((tag) => /上限/.test(String(tag))))
    throw new Error('标签中的上限修正需要叙事判定');
  for (const [title, effect] of Object.entries(row(item.效果))) {
    if (typeof effect !== 'string' || !effect.trim())
      throw new Error('装备词条不完整，请通过叙事操作');
    const text = effect;
    const match = equipmentBonus(title, text);
    if (!match) {
      if (/上限|最大(?:生命|体力|法力|HP|MP|SP)/i.test(title + text))
        throw new Error('该装备的上限效果需要叙事判定');
      continue;
    }
    totals.set(match[1], (totals.get(match[1]) ?? 0) + integer(+match[2]));
  }
  return Array.from(totals, ([resource, change]) => {
    const max = row(row(hero[resource]).上限);
    const value = integer(integer(max.额外) + sign * change);
    return { op: 'replace', path: '/主角/' + resource + '/上限/额外', value };
  });
}

export function equipPlan(hero: Row, name: string, slot: EquipSlot): Plan {
  const item = lookup(hero.背包, name);
  const suggested = itemSlot(item);
  if ((suggested && suggested !== slot) || (!suggested && item.类型 !== '装备'))
    throw new Error('物品类型与位置不符');
  if (
    Object.prototype.hasOwnProperty.call(row(hero.装备), name) ||
    Object.values(row(hero.装备)).some((v) => normalizeSlot(String(row(v).位置)) === slot)
  )
    throw new Error('已有同名装备或该位置已占用，请先卸下');
  const value = { ...item, 位置: slot };
  Reflect.deleteProperty(value, '数量');
  Reflect.deleteProperty(value, '_隐藏');
  return {
    text: '穿戴' + name + '（' + slot + '）',
    operations: [
      debit(item, name),
      { op: 'insert', path: '/主角/装备/' + key(name), value },
      ...bonuses(hero, item, 1),
    ],
    protectedPaths: ['/主角/背包/' + key(name)],
  };
}

export function unequipPlan(hero: Row, name: string): Plan {
  const item = lookup(hero.装备, name);
  const restored: Row = { ...item, 数量: 1 };
  delete restored.位置;
  const path = '/主角/背包/' + key(name);
  let credit: Edit = { op: 'insert', path, value: restored };
  if (Object.prototype.hasOwnProperty.call(row(hero.背包), name)) {
    const stack = lookup(hero.背包, name);
    const copy = { ...stack, 数量: 1 };
    Reflect.deleteProperty(copy, '_隐藏');
    if (!deepEqualVars(copy, restored)) throw new Error('同名背包物品属性不一致');
    const count = integer(stack.数量);
    if (count < 1) throw new Error('背包同名物品数量无效');
    credit = { op: 'replace', path: path + '/数量', value: integer(count + 1) };
  }
  return {
    text: '卸下' + name + '，放回背包',
    operations: [
      { op: 'remove', path: '/主角/装备/' + key(name) },
      credit,
      ...bonuses(hero, item, -1),
    ],
    protectedPaths: [path],
  };
}

export function usePlan(hero: Row, name: string): Plan {
  const item = lookup(hero.背包, name);
  const effects = Object.entries(row(item.效果));
  const [title, text] = effects[0] ?? [];
  if (typeof text !== 'string' || conditionalTitle.test(title.trim()))
    throw new Error('仅支持无条件的固定恢复效果，请通过叙事使用此物品');
  const match = /^(?:恢复|回复)\s*(\d+)\s*点?(生命值|法力值|体力值)[。]?$/u.exec(text);
  if (item.类型 !== '消耗品' || effects.length !== 1 || !match || +match[1] <= 0)
    throw new Error('仅支持单项固定恢复的消耗品');
  const resource = match[2];
  const pool = row(hero[resource]);
  const max = row(pool.上限);
  const current = integer(pool.当前);
  const next = Math.min(
    integer(integer(max._基础) + integer(max.额外)),
    integer(current + integer(+match[1])),
  );
  if (next <= current) throw new Error(resource + '已满');
  return {
    text: '使用' + name + '，' + resource + '恢复 ' + (next - current),
    operations: [
      debit(item, name),
      { op: 'replace', path: '/主角/' + resource + '/当前', value: next },
    ],
    protectedPaths: ['/主角/背包/' + key(name)],
  };
}

/** 保留需要单独结算的资产，只更新原卡定义的上级标签。禁止孤儿链与循环归属。 */
export function linkPlan(hero: Row, name: string, parent: string | null): Plan {
  const asset = lookup(hero.资产, name);
  const labels = (item: Row): string[] => {
    if (!Array.isArray(item.标签) || !item.标签.every((v) => typeof v === 'string'))
      throw new Error('资产标签无效');
    return item.标签;
  };
  const owner = (item: Row) => {
    const links = labels(item).filter((x) => /^上级资产[:：]/.test(x));
    if (links.length > 1) throw new Error('资产存在多个上级');
    return links[0]?.slice(5).trim() || null;
  };
  if (owner(asset) === parent) throw new Error('资产归属未变化');
  if (/并入.+统一结算/.test(String(asset.结算))) throw new Error('请先处理合并结算协议');
  const seen = new Set([name]);
  let next = parent;
  while (next) {
    if (seen.has(next)) throw new Error('不能循环设置上级资产');
    seen.add(next);
    next = owner(lookup(hero.资产, next));
  }
  const tags = labels(asset).filter((x) => !/^上级资产[:：]/.test(x));
  if (parent) tags.push('上级资产:' + parent);
  return {
    text: name + (parent ? '归入' + parent + '管理' : '改为独立管理'),
    operations: [{ op: 'replace', path: '/主角/资产/' + key(name) + '/标签', value: tags }],
  };
}
