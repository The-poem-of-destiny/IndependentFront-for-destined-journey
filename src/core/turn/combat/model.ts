import type { CombatState, CombatStatusEffect, CombatUnit } from '../../combat/sandbox/types';
import { filterNsfwText, nsfwEnabled } from '../../content/nsfw-filter';
import { deepEqualVars } from '../../ejs/ejs-vars-diff';
import { row, type Row } from '../actions/shared';
import type { FloorData } from '../floor-store';
import { floorBattle } from './checkpoint';
import { startingEffects, startingPerson } from './roster';

export {
  combatCharacters,
  combatRoster,
  createFloorCombat,
  type CombatRosterEntry,
  type CombatSetup,
} from './roster';

const outcomes = { ally_win: '我方胜利', enemy_win: '敌方胜利', draw: '平局', fled: '撤离' };
const resources = { 生命值: 'hp', 法力值: 'mp', 体力值: 'sp' } as const;

function description(value: unknown) {
  return typeof value === 'string' ? filterNsfwText(value) : undefined;
}

function effectData(effect: CombatStatusEffect) {
  const duration = description(effect.durationText);
  const time = effect.remainingTime;
  const numbers = Object.entries(effect.effects ?? {})
    .filter(([, v]) => Number.isFinite(v))
    .map(([name, value]) => name + '：' + value)
    .join('、');
  return {
    类型: effect.category,
    效果: [description(effect.description), numbers].filter(Boolean).join('，') || undefined,
    层数: effect.stacks,
    剩余时间:
      duration ||
      (time === null
        ? '永久'
        : typeof time === 'number'
          ? time + (effect.timeUnit ?? '回合')
          : undefined),
    来源: description(effect.source),
  };
}

function initialVisibility(data: FloorData) {
  const battle = floorBattle(data);
  return nsfwEnabled() && (battle?.initialExplicit ?? battle?.explicit ?? true);
}

function statusChanges(person: Row, unit: CombatUnit, explicit: boolean) {
  const before = new Map(
    startingEffects(person, explicit).map((effect) => [effect.name, effectData(effect)]),
  );
  const changes: { 名称: string; 终值: ReturnType<typeof effectData> | null }[] = [];
  for (const status of unit.statusEffects) {
    const prior = before.get(status.name);
    before.delete(status.name);
    // 沙盒的临时覆盖既不落入原卡，也不代表原有同名状态被解除。
    if (status.tempSource) continue;
    const final = effectData(status);
    if (!deepEqualVars(prior, final)) changes.push({ 名称: status.name, 终值: final });
  }
  for (const name of before.keys()) changes.push({ 名称: name, 终值: null });
  return changes;
}

/** 纯战果数据。只列实有的终值，不生成开销、击杀归属、战利品或任何原卡操作。 */
export function combatReport(data: FloorData, state: CombatState): string {
  const { meta } = state;
  if (meta.phase !== 'ended' || !meta.outcome || !meta.summary?.trim())
    throw new Error('缺少战斗终局或战报');
  const explicit = initialVisibility(data);
  const units = Object.values(state.units).map((unit) => {
    const basics = {
      姓名: unit.name,
      阵营: unit.side === 'ally' ? '我方' : '敌方',
      等级: unit.level,
      层级: unit.tier,
      存活标记: unit.alive,
      生命值: unit.hp,
      法力值: unit.mp,
      体力值: unit.sp,
      ...(unit.cluster && { 集群: { 总数: unit.cluster.total, 剩余: unit.cluster.alive } }),
    };
    if (unit.origin === 'temp' || unit.cluster) return { ...basics, 归属: '仅战场' };
    const initial = startingPerson(data, unit);
    const changes = statusChanges(initial, unit, explicit);
    return {
      ...basics,
      归属: unit.player ? '主角' : '关系列表',
      ...(changes.length && {
        持续状态变化: changes.map(({ 名称, 终值 }) =>
          终值 ? { 名称, 终值 } : { 名称, 解除: true },
        ),
      }),
    };
  });
  return JSON.stringify({
    战报: description(meta.summary),
    结果: outcomes[meta.outcome],
    回合: meta.round,
    战斗类型: meta.combatType,
    参战者: units,
  })
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/\{\{/g, '\\u007b\\u007b');
}

/** 仅作读后提示。剧情可以包含治疗等后续事件，绝不据此补写或阻止原卡更新。 */
export function combatWarnings(data: FloorData, state: CombatState, stat: Row): string[] {
  const warnings: string[] = [];
  const explicit = initialVisibility(data);
  for (const unit of Object.values(state.units)) {
    if (unit.origin !== 'save' || unit.cluster) continue;
    const initial = startingPerson(data, unit);
    const actual = unit.player ? row(stat.主角) : row(row(stat.关系列表)[unit.name]);
    for (const [key, field] of Object.entries(resources)) {
      const expected = unit[field];
      const after = row(actual[key]).当前;
      if (expected !== after)
        warnings.push(
          `${unit.name}的${key}与战报不同（战报 ${expected}，剧情 ${typeof after === 'number' ? after : '未知'}）`,
        );
    }
    const effects = new Map(
      startingEffects(actual, explicit).map((effect) => [effect.name, effectData(effect)]),
    );
    for (const { 名称, 终值 } of statusChanges(initial, unit, explicit)) {
      const result = effects.get(名称);
      if (
        终值
          ? !result ||
            Object.entries(终值).some(([k, v]) => v !== undefined && row(result)[k] !== v)
          : !!result
      )
        warnings.push(`${unit.name}的状态「${名称}」与战报不同`);
    }
  }
  return warnings;
}
