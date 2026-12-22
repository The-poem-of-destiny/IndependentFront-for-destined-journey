import { z } from 'zod';
import { EQUIP_SLOTS } from '../../content/field-enums';
import { deepEqualVars } from '../../ejs/ejs-vars-diff';
import type { FloorData } from '../floor-store';
import type { ReplayRules } from '../replay';
import { applyPatches } from '../patch';
import { changesBetween, type TurnChange } from '../changes';
import { parseQuestDeliveryLedger } from '../delivery';
import { attackPlan } from './combat';
import { discardPlan, equipPlan, linkPlan, unequipPlan, usePlan } from './inventory';
import { integer, key, lookup, row, safeKey, type Plan, type Row } from './shared';
import { rentPlan, travelPlan } from './world';

// 各入口只传意图和所选数量，不允许携带结算结果、目标路径、脚本、骰值或整件物品。
const name = z.string().refine(safeKey);
const command = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('equip'), name, slot: z.enum(EQUIP_SLOTS) }),
  z.strictObject({ kind: z.literal('unequip'), name }),
  z.strictObject({ kind: z.literal('use'), name }),
  z.strictObject({ kind: z.literal('discard'), name, quantity: z.int().positive() }),
  z.strictObject({ kind: z.literal('rent'), name }),
  z.strictObject({ kind: z.literal('link'), name, parent: name.nullable() }),
  z.strictObject({ kind: z.literal('travel'), index: z.int().nonnegative(), from: name, to: name }),
  z.strictObject({ kind: z.literal('attack'), target: name, skill: name.nullable() }),
  z.strictObject({ kind: z.literal('presence'), name, present: z.boolean() }),
]);

export type LocalAction = z.infer<typeof command>;

function plan(stat: Row, geo: Row, action: LocalAction, seed: number): Plan {
  const hero = row(stat.主角);
  switch (action.kind) {
    case 'equip':
      return equipPlan(hero, action.name, action.slot);
    case 'unequip':
      return unequipPlan(hero, action.name);
    case 'use':
      return usePlan(hero, action.name);
    case 'discard':
      return discardPlan(hero, action.name, action.quantity);
    case 'rent':
      return rentPlan(stat, action.name);
    case 'link':
      return linkPlan(hero, action.name, action.parent);
    case 'travel':
      return travelPlan(stat, geo, action.index, action.from, action.to);
    case 'attack':
      return attackPlan(stat, action.target, action.skill, seed);
    case 'presence': {
      // 角色管理仅接管现有人物的在场标记，不授予第三方插件整树写权限。
      const actor = lookup(stat.关系列表, action.name);
      if (typeof actor.在场 !== 'boolean' || actor.在场 === action.present)
        throw new Error('人物在场状态无变化或无效');
      return {
        text: action.name + (action.present ? '入场' : '离场'),
        operations: [
          { op: 'replace', path: '/关系列表/' + key(action.name) + '/在场', value: action.present },
        ],
      };
    }
  }
}

const receipts = z.array(
  z.object({
    text: z.string(),
    paths: z.array(z.string()),
    attack: z.boolean().optional(),
    action: z.boolean().optional(),
    travel: z.boolean().optional(),
  }),
);
function pending(parent: FloorData) {
  if (parent.runtime.kind !== 'local') return [];
  const value = parent.runtime.localActions;
  if (value === undefined) return [];
  const result = receipts.safeParse(value);
  if (!result.success) throw new Error('本地操作记录损坏');
  return result.data;
}

/** 角色管理不消费角色行动。旅行只在战斗外可用，不代替逃跑检定。 */
export function blockedReason(parent: FloorData, kind: LocalAction['kind']): string {
  if (kind === 'presence') return '';
  const hero = row(parent.stat.主角);
  const hp = row(hero.生命值).当前;
  if (typeof hp !== 'number' || !Number.isFinite(hp) || hp <= 0)
    return '生命值为零或未知，无法主动行动，请先通过叙事处理。';
  const disabled = Object.entries(row(hero.状态效果)).some(([name, value]) =>
    /昏迷|禁锢|眩晕|昏厥|麻痹|冰冻|无法行动|无法移动|失去意识|束缚/.test(
      name + String(row(value).效果 ?? ''),
    ),
  );
  if (disabled) return '当前状态限制行动，请先通过叙事处理。';
  const actions = pending(parent);
  if (actions.some((receipt) => receipt.attack)) return '本轮已攻击，请先推进叙事。';
  if (
    kind === 'attack' &&
    (actions.some((a) => a.travel) || actions.filter((a) => a.action).length > 1)
  )
    return '本轮已旅行或执行多次动作，请先推进叙事。';
  return '';
}

/** 提示层仅引用当前父链上尚未叙述的结果，不追加聊天消息。 */
export function localActionSummary(parent: FloorData): string {
  const changes = pending(parent);
  if (!changes.length) return '';
  return (
    '以下本地操作已结算，仅叙述结果，本次更新禁止重复改动所列路径或其父子路径。' +
    JSON.stringify(changes).replace(/</g, '\\u003c').replace(/>/g, '\\u003e')
  );
}

// 操作和最终差异都使用已转义的 JSON 指针。只按完整路径段比较，物品名里的斜杠不是分隔符。
function overlaps(path: string, other: string) {
  return path === other || path.startsWith(other + '/') || other.startsWith(path + '/');
}

/** 原始更新通过指针语法校验后调用。同时检查 move 两端和可能覆盖结果的祖先节点。 */
export function assertNoDoubleSettlement(parent: FloorData, operations: unknown[]): void {
  const locked = pending(parent).flatMap((r) => r.paths);
  if (!locked.length) return;
  for (const operation of operations) {
    const op = row(operation);
    for (const path of [op.path, op.from, op.to]) {
      if (typeof path === 'string' && locked.some((p) => overlaps(path, p)))
        throw new Error('本地操作已结算，不能重复写入 ' + path);
    }
  }
}

/** 上限钳制、重新入场补满等间接写入只在最终快照中可见。
 * 后续本地动作只放行本次已逐项核实的显式操作，例如穿戴后再卸下。 */
export function assertSettledChanges(
  parent: FloorData,
  changes: TurnChange[],
  local?: Pick<Plan, 'operations' | 'protectedPaths'>,
): void {
  const locked = [...pending(parent).flatMap((r) => r.paths), ...(local?.protectedPaths ?? [])];
  if (!locked.length) return;
  for (const { path } of changes) {
    if (local?.operations.some((op) => path === op.path || path.startsWith(op.path + '/')))
      continue;
    const conflict = locked.find((p) => overlaps(path, p));
    if (conflict) {
      const hint = local ? '请先推进叙事。' : '请检查变量更新。';
      throw new Error('原卡规则会间接改动已结算的字段 ' + conflict + '，' + hint);
    }
  }
}

function verify(stat: Row, operations: Plan['operations']) {
  for (const change of operations) {
    let actual: unknown = stat;
    for (const part of change.path.slice(1).split('/')) {
      actual = row(actual)[part.replace(/~1/g, '/').replace(/~0/g, '~')];
    }
    // 从装备退回背包时，原卡会补入 _隐藏:false 默认值。
    if (
      change.op === 'insert' &&
      change.path.startsWith('/主角/背包/') &&
      row(actual)._隐藏 === false
    ) {
      const copy = { ...row(actual) };
      delete copy._隐藏;
      actual = copy;
    }
    if (!deepEqualVars(actual, change.op === 'remove' ? undefined : change.value))
      throw new Error('本地操作未完整接纳 ' + change.path);
  }
}

/** 只返回候选，楼层版本、持久化和重复提交由 FloorStore 的事务处理。 */
export function applyLocalAction(
  rules: ReplayRules,
  parent: FloorData,
  action: LocalAction,
  seed: number,
): FloorData {
  if (rules.contentId !== parent.contentId) throw new Error('内容版本已变化');
  const parsed = command.safeParse(action);
  if (!parsed.success) throw new Error('无效的本地操作参数');
  const attack = parsed.data.kind === 'attack';
  const blocked = blockedReason(parent, parsed.data.kind);
  if (blocked) throw new Error(blocked);
  const {
    text,
    operations,
    protectedPaths = [],
  } = plan(parent.stat, rules.geo ?? {}, parsed.data, integer(seed));
  const result = applyPatches(parent.stat, operations, rules.normalize, false);
  const current = rules.apply(
    structuredClone(result.stat),
    structuredClone(parent.stat),
    structuredClone(parent.runtime),
    seed,
    true,
  );
  verify(current.stat, operations);
  const changes = changesBetween(parent.stat, current.stat);
  // 丢弃时只允许选中物品的本次扣减。下一轮仍可正常使用其他物品和装备。
  assertSettledChanges(parent, changes, {
    operations,
    protectedPaths: parsed.data.kind === 'discard' ? ['/主角/背包', '/主角/装备'] : protectedPaths,
  });
  // 改变上限或入场还可能自动调整当前资源。只附带本次可见对象的资源路径，
  // 避免把其他人物的隐藏字段或内部事件写进下一轮提示。
  const owner = parsed.data.kind === 'presence' ? '/关系列表/' + key(parsed.data.name) : '/主角';
  const paths = new Set([...protectedPaths, ...operations.map((op) => op.path)]);
  for (const field of ['生命值', '法力值', '体力值']) {
    const resource = owner + '/' + field + '/当前';
    if (changes.some(({ path }) => path === resource)) paths.add(resource);
  }
  const preservedDeliveries = parseQuestDeliveryLedger(parent.runtime.questDeliveries);
  const { questDeliveries: _ignoredParentDeliveries, ...parentRuntime } = structuredClone(
    parent.runtime,
  );
  const { questDeliveries: _ignoredCurrentDeliveries, ...currentRuntime } = current.runtime;
  const runtime: Row = {
    ...parentRuntime,
    ...currentRuntime,
    ...(Object.keys(preservedDeliveries).length > 0
      ? { questDeliveries: preservedDeliveries }
      : {}),
    messageId: parent.runtime.messageId,
    kind: 'local',
    conversions: result.conversions ?? [],
    automation: changesBetween(result.stat, current.stat),
    changes,
    seed,
    localActions: [
      ...pending(parent),
      {
        text,
        paths: [...paths],
        attack,
        action: !attack && parsed.data.kind !== 'presence',
        travel: parsed.data.kind === 'travel',
      },
    ],
    warnings: [...result.warnings, ...current.warnings],
  };
  for (const field of [
    'request',
    'metrics',
    'sources',
    'prepared',
    'giftExample',
    'gift',
    'delivery',
    'correction',
    'originalRaw',
    'choices',
  ])
    delete runtime[field];
  return {
    stat: current.stat,
    runtime,
    text,
    operations,
    input: '',
    raw: '',
    contentId: parent.contentId,
  };
}
