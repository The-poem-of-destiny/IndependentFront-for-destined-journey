import { toRaw } from 'vue';
import { deepEqualVars } from '@engine/ejs/ejs-vars-diff';
import { applyFloorEdit } from '@engine/turn/actions';
import { row, safeKey, type Row } from '@engine/turn/actions/shared';
import { changesBetween } from '@engine/turn/changes';
import type { FloorUI } from './floor-ui';

type Filter = (text: string) => string;

function object(value: unknown): value is Row {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

// 额外约束只施加到拟编辑的分区。其他分区即使含有未展示的文字也不重建、不覆盖。
function visible(value: unknown, filter: Filter) {
  if (typeof value === 'string' && (filter(value) !== value || /[\p{Cf}\u2028\u2029]/u.test(value)))
    throw new Error('不能编辑含隐藏文字的主角字段');
  if (!value || typeof value !== 'object') return;
  for (const [name, child] of Object.entries(value)) {
    if (
      !safeKey(name) ||
      name.startsWith('$') ||
      name.trim() !== name ||
      filter(name) !== name ||
      /[\p{Cc}\p{Cf}\u2028\u2029]/u.test(name)
    )
      throw new Error('主角字段含有私有或无法完整显示的名称');
    visible(child, filter);
  }
}

/** 只接收一个已存在的对象分区。纯物品交易留给原有的物品校验与授权。 */
export function workshopSection(floor: FloorUI, before: unknown, after: unknown, filter: Filter) {
  if (!object(before) || !object(after)) throw new Error('不能替换整份主角');
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
  const changed = [...keys].filter((key) => !deepEqualVars(before[key], after[key]));
  if (changed.every((name) => name === '背包' || name === '装备')) return;
  const [name] = changed;
  const old = before[name];
  const next = after[name];
  if (changed.length !== 1 || !object(old) || !object(next))
    throw new Error('一次只能编辑主角的一个已有对象字段');
  const raw = row(floor.stat.主角);
  if (raw._隐藏 || !deepEqualVars(raw[name], old)) throw new Error('不能编辑含隐藏文字的主角字段');
  const previous = { 主角: { [name]: old } };
  const proposed = { 主角: { [name]: next } };
  visible(previous, filter);
  visible(proposed, filter);
  const changes = changesBetween(previous, proposed);
  if (changes.length > 24) throw new Error('主角改动超过 24 处，请分次修改');
  const format = (value: unknown) => (value === undefined ? '（无）' : JSON.stringify(value));
  const details = changes.map(
    ({ path, before, after }) => path + '  ' + format(before) + ' → ' + format(after),
  );
  if (details.join('\n').length > 4096) throw new Error('主角改动过多，无法完整确认，请分次修改');

  const rules = floor.rules;
  const base = toRaw(floor.active?.data);
  if (
    !base ||
    !rules ||
    (base.contentId !== rules.contentId && !rules.compatibleIds?.includes(base.contentId))
  )
    throw new Error('未载入匹配的原卡规则，不能保存主角修改');
  const original = JSON.stringify(raw);
  function apply(stat: Row) {
    if (floor.rules !== rules || JSON.stringify(stat.主角) !== original)
      throw new Error('原卡或主角已变化，请重新操作');
    row(stat.主角)[name] = structuredClone(next);
  }
  // 同手动变量编辑一样按同一种子试算。原卡可能过滤字段、重算资源或自动变动物品，
  // 只有最终状态与逐项展示的提议完全一致才允许提交。
  const seed = crypto.getRandomValues(new Uint32Array(1))[0];
  const trial = applyFloorEdit(
    { ...rules, contentId: base.contentId },
    base,
    '工坊主角编辑',
    ({ stat }) => apply(stat),
    seed,
  );
  const expected = { ...base.stat, 主角: { ...raw, [name]: next } };
  if (!trial || !deepEqualVars(trial.stat, expected))
    throw new Error('原卡会改写本次提议或变动其他字段，未保存');
  return { apply, seed, details };
}
