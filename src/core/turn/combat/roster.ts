import { TIER_CONFIGS } from '../../character/tier-constants';
import { createCombatState } from '../../combat/sandbox/state';
import type { CombatState, CombatUnit, CombatantInput } from '../../combat/sandbox/types';
import { applyNsfwMode, filterNsfwText, nsfwEnabled } from '../../content/nsfw-filter';
import type { CharacterState, StatusEffect } from '../../types/types';
import { parseDuration } from '../../variables/state-tree-codecs';
import { row, safeKey, visible, type Row } from '../actions/shared';
import type { FloorData } from '../floor-store';
import { floorLoadout } from '../loadout';

export interface CombatRosterEntry {
  name: string;
  player: boolean;
  level?: number;
  hp?: number;
  maxHp?: number;
  disabled?: string;
}

export interface CombatSetup {
  allies: string[];
  enemies: string[];
  environment?: string;
  temporaryEnemy?: string;
}

function text(value: unknown) {
  return typeof value === 'string' ? filterNsfwText(value) : '';
}

function allowed(person: Row, explicit = nsfwEnabled()) {
  return !person._隐藏 && (person.nsfw !== true || explicit);
}

function entries(value: unknown, explicit = nsfwEnabled()) {
  return allowed(row(value), explicit)
    ? visible(value).filter(({ item }) => allowed(item, explicit))
    : [];
}

function usableName(name: string) {
  return safeKey(name) && !(name in Object.prototype) && !/^\{\{user\}\}$/i.test(name);
}

function playerName(data: FloorData) {
  return (
    [row(data.stat.主角).姓名, data.creation?.name]
      .map((value) => text(value).trim())
      .find(usableName) ?? '主角'
  );
}

function number(value: unknown) {
  return typeof value === 'number' && Number.isSafeInteger(value) ? value : undefined;
}

function resource(value: unknown) {
  const gauge = row(value);
  const limit = row(gauge.上限);
  const base = number(limit._基础);
  const extra = number(limit.额外);
  return {
    current: number(gauge.当前),
    max: base === undefined || extra === undefined ? undefined : number(Math.max(0, base + extra)),
  };
}

function panel(person: Row) {
  const value = (n: unknown) => {
    const actual = number(n);
    if (actual === undefined || actual < 0) throw new Error('角色面板数值不完整');
    return actual;
  };
  const read = (key: string) => {
    const { current, max } = resource(person[key]);
    if (current === undefined || max === undefined || current < 0 || current > max)
      throw new Error(key + '或上限无效');
    return [current, max] as const;
  };
  const [hp, maxHp] = read('生命值');
  if (hp === 0) throw new Error('生命值为零');
  const [mp, maxMp] = read('法力值');
  const [sp, maxSp] = read('体力值');
  const source = text(person.生命层级);
  const tierName = source.split('/').pop()?.trim() ?? '';
  const rank = /^第([一二三四五六七])层级(?:\/|$)/.exec(source)?.[1];
  const tier = rank
    ? '一二三四五六七'.indexOf(rank) + 1
    : TIER_CONFIGS.find((t) => t.name === tierName)?.tier;
  if (!tier) throw new Error('无法核对生命层级');
  const stats = row(person.属性);
  const level = value(person.等级);
  if (!level) throw new Error('等级无效');
  return {
    level,
    tier,
    tierName,
    hp,
    maxHp,
    mp,
    maxMp,
    sp,
    maxSp,
    attributes: {
      str: value(stats.力量),
      dex: value(stats.敏捷),
      con: value(stats.体质),
      int: value(stats.智力),
      spi: value(stats.精神),
    },
  };
}

/** 选人界面不生成战斗快照。姓名沿用关系表原键，主角和同名角色都不能被错认。 */
export function combatRoster(data: FloorData): CombatRosterEntry[] {
  const hero = playerName(data);
  const people = entries(data.stat.关系列表).filter(({ item }) => item.在场 === true);
  const collision = people.some(({ name }) => name.trim() === hero);
  return [{ name: hero, item: row(data.stat.主角) }, ...people].map(({ name, item }, index) => {
    const result: CombatRosterEntry = { name, player: index === 0 };
    if (!allowed(item)) return { ...result, disabled: '角色不可见' };
    if (!usableName(name) || name !== name.trim()) return { ...result, disabled: '角色名称无效' };
    if (collision && name === hero) return { ...result, disabled: '与主角同名' };
    const hp = resource(item.生命值);
    result.hp = hp.current;
    result.maxHp = hp.max;
    result.level = number(item.等级);
    try {
      panel(item);
    } catch (error) {
      result.disabled = error instanceof Error ? error.message : '无法读取角色面板';
    }
    return result;
  });
}

export function startingPerson(data: FloorData, unit: Pick<CombatUnit, 'name' | 'player'>) {
  const people = row(data.stat.关系列表);
  const person = row(unit.player ? data.stat.主角 : people[unit.name]);
  if (
    !allowed(person) ||
    (!unit.player &&
      (!allowed(people) ||
        !usableName(unit.name) ||
        !Object.prototype.hasOwnProperty.call(people, unit.name) ||
        person.在场 !== true))
  )
    throw new Error('原卡参战角色已不可用');
  return person;
}

export function startingEffects(person: Row, explicit = nsfwEnabled()): StatusEffect[] {
  const project = (value: unknown) =>
    typeof value === 'string' ? applyNsfwMode(value, explicit) : '';
  return entries(person.状态效果, explicit).map(({ name, item }) => {
    const duration = parseDuration(item.剩余时间);
    const parsed = duration.ok ? duration.value : undefined;
    return {
      name,
      description: project(item.效果),
      source: project(item.来源),
      category: item.类型 === '增益' || item.类型 === '减益' ? item.类型 : '特殊',
      stacks: number(item.层数) ?? 1,
      remainingTime: parsed?.kind === 'timed' ? parsed.remainingTime : null,
      timeUnit: parsed?.kind === 'timed' ? parsed.timeUnit : '回合',
      ...(parsed?.kind === 'text' && { durationText: project(parsed.durationText) }),
      effects: {},
    };
  });
}

function character(data: FloorData, entry: Pick<CombatUnit, 'name' | 'player'>): CharacterState {
  const person = startingPerson(data, entry);
  const { name, player } = entry;
  const section = (value: unknown, bag = false) =>
    Object.fromEntries(
      entries(value)
        .filter(({ item }) => !bag || (number(item.数量) ?? 0) > 0)
        .map(({ name, item }) => [name, item]),
    );
  const loadout = floorLoadout({
    技能: section(person.技能),
    装备: section(person.装备),
    背包: section(person.背包, true),
    登神长阶: person.登神长阶,
  });
  for (const item of [...loadout.skills, ...loadout.inventory]) {
    item.description = text(item.description);
    item.tags = item.tags?.map(text).filter(Boolean);
    if ('costText' in item) item.costText = text(item.costText);
    if ('quantity' in item) {
      if (item.equippedSlot) item.equippedSlot = text(item.equippedSlot) || '未指定';
      item.type = text(item.type);
    }
    item.effects = Object.fromEntries(
      Object.entries(item.effects ?? {}).map(([k, v]) => [k, text(v)]),
    );
    item.protocolText = Object.entries(item.effects)
      .map(([k, v]) => k + '：' + v)
      .join('\n');
  }
  // 只给旧工具提供原卡可见的参战资料，不带存档连接或人物私有档案。
  return {
    id: player ? 'player' : 'npc:' + name,
    saveId: '',
    type: player ? 'player' : 'npc',
    name,
    race: text(person.种族),
    identity: [],
    occupation: [],
    ...panel(person),
    totalExp: number(person.累计经验值) ?? 0,
    expToNext: number(person.升级所需经验) ?? 0,
    freeAttrPoints: number(person.属性点) ?? 0,
    ...loadout,
    statusEffects: startingEffects(person),
    money: number(person.金钱) ?? 0,
    location: text(person.地点),
    present: true,
    adventurerRank: text(person.冒险者等级),
    currentAction: text(person.当前行动),
    customFields: {},
  };
}

export function createFloorCombat(data: FloorData, setup: CombatSetup): CombatState {
  const roster = combatRoster(data);
  const hero = roster[0].name;
  const enemy = setup.temporaryEnemy?.trim();
  if (
    enemy &&
    (!usableName(enemy) ||
      enemy.length > 60 ||
      enemy === hero ||
      Object.prototype.hasOwnProperty.call(row(data.stat.关系列表), enemy))
  )
    throw new Error('临时对手名称无效或重名');
  if (!setup.enemies.length && !enemy) throw new Error('请选择或填写一名对手');
  const environment = text(setup.environment).trim();
  if (environment.length > 500) throw new Error('战场描述请控制在 500 字以内');
  const allies = [hero, ...setup.allies.filter((name) => name !== hero)];
  const names = [...allies, ...setup.enemies];
  if (new Set(names).size !== names.length) throw new Error('参战角色不能重复');
  const combatants = names.map((name, i): CombatantInput => {
    const entry = roster.find((e) => e.name === name);
    if (!entry) throw new Error('只可选择在场的可见角色');
    if (entry.disabled) throw new Error(entry.name + '，' + entry.disabled);
    const ally = i < allies.length;
    return {
      character: character(data, { name, ...(entry.player && { player: true }) }),
      side: ally ? 'ally' : 'enemy',
      pos: i + 1,
      facing: ally ? 'right' : 'left',
    };
  });
  // 临时对手由主持人开场建模，不造一个全零面板。
  const state = createCombatState({
    combatants,
    meta: { environment, coordinateRange: names.length + (enemy ? 2 : 1) },
    fillResources: false,
  });
  state.units[hero].player = true;
  return state;
}

/** 仅在需要只读查询时投影参战名单，临时单位和旁观者没有背包访问权。 */
export function combatCharacters(
  data: FloorData,
  state: CombatState,
): Record<string, CharacterState> {
  return Object.fromEntries(
    Object.values(state.units)
      .filter((unit) => unit.origin === 'save')
      .map((unit) => [unit.name, character(data, unit)]),
  );
}
