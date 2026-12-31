import { z } from 'zod';
import { EQUIP_SLOTS } from '../../content/field-enums';
import { deepEqualVars } from '../../ejs/ejs-vars-diff';
import type { FloorData } from '../floor-store';
import { checkBattle, floorBattle, type BattleCheckpoint } from '../combat/checkpoint';
import { nextFloorRuntime, type ReplayRules } from '../replay';
import { applyPatches, normalizeVariables } from '../patch';
import { checkFloorValues } from '../floor-backup';
import { changesBetween } from '../changes';
import { attackPlan, LOCAL_COMBAT_ENABLED } from './combat';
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
  if (floorBattle(parent)) return '请先完成战斗和战后续写，或回到战前';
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
  if (!LOCAL_COMBAT_ENABLED) return kind === 'attack' ? '战斗由原卡处理' : '';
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
  const actions = pending(parent).map(({ text }) => text);
  if (!actions.length) return '';
  return (
    '以下本地操作已计入当前状态。' +
    JSON.stringify(actions).replace(/</g, '\\u003c').replace(/>/g, '\\u003e')
  );
}

// 只核实本次按钮操作的结果，后续叙事和原卡自动化仍可继续更新这些字段。
function verify(stat: Row, operations: Plan['operations']) {
  for (const change of operations) {
    let actual: unknown = stat;
    for (const part of change.path.slice(1).split('/')) {
      actual = row(actual)[part.replace(/~1/g, '/').replace(/~0/g, '~')];
    }
    // 穿戴或从装备退回背包时，原卡可能补入 _隐藏:false 默认值。
    if (
      change.op === 'insert' &&
      (change.path.startsWith('/主角/背包/') || change.path.startsWith('/主角/装备/')) &&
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
  const { text, operations } = plan(parent.stat, rules.geo ?? {}, parsed.data, integer(seed));
  const result = applyPatches(parent.stat, operations, rules.normalize);
  const current = rules.apply(
    structuredClone(result.stat),
    structuredClone(parent.stat),
    nextFloorRuntime(parent.runtime),
    seed,
    true,
  );
  const stat = { ...current.stat };
  delete stat.$internal;
  verify(stat, operations);
  const runtime: Row = {
    ...nextFloorRuntime(parent.runtime),
    ...current.runtime,
    ...(rules.protectedContent ? { protectedContent: true } : {}),
    messageId: parent.runtime.messageId,
    kind: 'local',
    localAction: parsed.data.kind,
    conversions: result.conversions ?? [],
    automation: changesBetween(result.stat, stat),
    changes: changesBetween(parent.stat, stat),
    seed,
    localActions: [
      ...pending(parent),
      {
        text,
        attack,
        action: !attack && parsed.data.kind !== 'presence',
        travel: parsed.data.kind === 'travel',
      },
    ],
    warnings: [...result.warnings, ...current.warnings],
  };
  clearReply(runtime);
  return {
    stat,
    runtime,
    text,
    operations,
    input: '',
    raw: '',
    contentId: parent.contentId,
  };
}

function clearReply(runtime: Row) {
  for (const field of [
    'request',
    'eventState',
    'selection',
    'metrics',
    'sources',
    'prepared',
    'giftExample',
    'gift',
    'correction',
    'originalRaw',
    'choices',
    'report',
    'refreshedReport',
  ])
    delete runtime[field];
}

export type EditDraft = { stat: Row; meta: Row };

/** 保留已有本地操作回执。战斗自身既不产生变量补丁，也不执行原卡自动化。 */
export function battleFloor(parent: FloorData, battle: BattleCheckpoint): FloorData {
  const runtime = {
    ...nextFloorRuntime(parent.runtime),
    kind: 'local',
    localAction: 'battle',
    localActions: pending(parent),
    battle,
    changes: [],
    automation: [],
    conversions: [],
    warnings: [],
    createdAt: Date.now(),
  };
  clearReply(runtime);
  checkBattle(runtime);
  return {
    contentId: parent.contentId,
    stat: parent.stat,
    runtime,
    operations: [],
    raw: '',
    input: '',
    text:
      battle.phase === 'active'
        ? '独立战斗 · 第 ' + battle.state.meta.round + ' 回合'
        : battle.phase === 'report'
          ? '独立战斗 · 待确认战报'
          : '独立战斗 · ' + battle.state.meta.round + ' 回合结束',
  };
}

/** 玩家编辑从事务读出的完整副本开始，复用原卡的格式转换和本地自动化。 */
export function applyFloorEdit(
  rules: ReplayRules,
  parent: FloorData,
  label: string,
  change: (draft: EditDraft) => void,
  seed: number,
): FloorData | undefined {
  if (rules.contentId !== parent.contentId) throw new Error('内容版本已变化');
  if (floorBattle(parent)) throw new Error('请先完成战斗和战后续写，或回到战前');
  const previous = row(parent.runtime.meta);
  const draft = structuredClone({ stat: parent.stat, meta: previous });
  change(draft);
  checkFloorValues(draft);
  // Vue 表单可赋入响应式字段，写入数据库前脱离视图，按 JSON 值固定候选。
  const { stat, meta } = JSON.parse(JSON.stringify(draft)) as EditDraft;
  const updated = !deepEqualVars(parent.stat, stat);
  if (!updated && deepEqualVars(previous, meta)) return;
  const normalized = updated ? normalizeVariables(stat, rules.normalize) : stat;
  const next = updated
    ? rules.apply(
        structuredClone(normalized),
        structuredClone(parent.stat),
        nextFloorRuntime(parent.runtime),
        seed,
        true,
      )
    : { stat: normalized, runtime: {}, warnings: [] };
  delete next.stat.$internal;
  const runtime: Row = {
    ...nextFloorRuntime(parent.runtime),
    ...next.runtime,
    ...(rules.protectedContent ? { protectedContent: true } : {}),
    kind: 'local',
    localAction: 'edit',
    meta,
    conversions: [],
    automation: changesBetween(normalized, next.stat),
    changes: changesBetween(parent.stat, next.stat),
    seed,
    localActions: pending(parent),
    warnings: next.warnings,
  };
  clearReply(runtime);
  return {
    stat: next.stat,
    runtime,
    text: label,
    operations: [],
    input: '',
    raw: '',
    contentId: parent.contentId,
  };
}
