import type { CombatState, CombatUnit } from '@engine/combat/sandbox/types';
import { blockedReason } from '@engine/turn/actions';
import { row, visible, type Row } from '@engine/turn/actions/shared';
import type { Floor } from '@engine/turn/floor-store';
import { turnHero, turnHoldings } from '@ui/lib/turn-overview';
import { floorProse, floorStory } from '@ui/lib/turn-chat';
import type { CombatFlowEntry } from '@ui/stores/game-store';

/** 只给战斗组件的读模型。未知数值在视图显示为破折号，原卡没有的坐标、阵营和行动轴不展示。 */
export function combatValue(n: number) {
  return Number.isFinite(n) ? String(n) : '—';
}

export function floorCombat(active: Floor, player: string, filter: (s: string) => string) {
  const { data } = active;
  const text = (value: unknown) => (typeof value === 'string' ? filter(value) : '');
  const hero = row(data.stat.主角);
  const nearby = row(data.stat.关系列表);
  const entries = nearby._隐藏 ? [] : visible(nearby).filter(({ item }) => item.在场 === true);
  const actor = text(hero.姓名) || text(player) || '主角';
  const local =
    data.runtime.kind === 'local' && Array.isArray(data.runtime.localActions)
      ? data.runtime.localActions.map(row)
      : [];
  let reason = '';
  try {
    reason = blockedReason(data, 'attack');
  } catch {
    reason = '当前行动记录无法读取，请重新载入存档。';
  }

  function unit(name: string, raw: Row, side: CombatUnit['side']): CombatUnit {
    const source = { ...data, stat: { 主角: raw } };
    const body = turnHero(source, filter);
    const level = /^第([一二三四五六七])层级/.exec(body.tierName);
    const tags = (list: unknown) => (Array.isArray(list) ? list.map(text).filter(Boolean) : []);
    const skills = turnHoldings(source, 'skills', filter).map((skill) => ({
      name: skill.name,
      type: skill.tag,
      cost: skill.meta.find((field) => field.label === '消耗')?.value,
      tags: tags(row(row(raw.技能)[skill.name]).标签),
      description: skill.description || Object.values(skill.effects).join('；'),
    }));
    return {
      name,
      side,
      race: body.race,
      level: body.level ?? NaN,
      tier: level ? '一二三四五六七'.indexOf(level[1]) + 1 : NaN,
      attributes: {
        str: body.attributes.str ?? NaN,
        dex: body.attributes.dex ?? NaN,
        con: body.attributes.con ?? NaN,
        int: body.attributes.int ?? NaN,
        spi: body.attributes.spi ?? NaN,
      },
      hp: body.hp ?? NaN,
      maxHp: body.maxHp ?? NaN,
      mp: body.mp ?? NaN,
      maxMp: body.maxMp ?? NaN,
      sp: body.sp ?? NaN,
      maxSp: body.maxSp ?? NaN,
      alive: body.hp === undefined || body.hp > 0,
      canAct: body.hp !== undefined && body.hp > 0,
      statusEffects: body.statusEffects.map((status) => ({
        ...status,
        category:
          status.category === '增益' || status.category === '减益' ? status.category : '特殊',
      })),
      skills,
      equipment: turnHoldings(source, 'equipment', filter).map((item) => ({
        name: item.name,
        slot: item.tag,
        description: item.description || Object.values(item.effects).join('；'),
      })),
      origin: 'save',
      morale: 'steady',
      pos: 0,
      facing: 'right',
      slots: { attack: reason ? 0 : 1, action: 0 },
    };
  }
  const units = Object.fromEntries(
    entries.map(({ name, item }) => ['npc:' + name, unit(name, item, 'enemy')]),
  );
  const state: CombatState = {
    units: { ...units, [actor]: unit(actor, hero, 'ally') },
    meta: {
      round: Number(data.runtime.messageId) || 1,
      combatType: '标准',
      environment: text(row(data.stat.世界).地点),
      coordinateRange: 0,
      actionOrder: [],
      regions: [],
      phase: 'active',
      pendingPlayerUnit: actor,
    },
  };
  const flow: CombatFlowEntry[] = local.map((entry, index) => ({
    id: active.id + '-' + index,
    role: 'system',
    round: state.meta.round,
    text: text(entry.text),
  }));
  if (!flow.length) {
    const story = floorProse(floorStory(text(data.text)).content);
    if (story)
      flow.push({ id: active.id, role: 'assistant', text: story, round: state.meta.round });
  }
  // localActions 是整轮的待叙事记录，撤回只针对当前楼确实执行的攻击。
  const previous =
    data.runtime.kind === 'local' && data.runtime.localAction === 'attack' ? active.parentId : null;
  return { state, flow, reason, previous };
}
