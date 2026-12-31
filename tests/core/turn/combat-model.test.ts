import { afterEach, describe, expect, it } from 'vitest';
import { createCombatToolBinding } from '../../../src/core/combat/sandbox/tools';
import { setEngineSettingsProvider } from '../../../src/core/runtime/engine-settings';
import { battlePrompt, runBattleStep } from '../../../src/core/turn/combat/battle';
import { checkBattle, type BattleCheckpoint } from '../../../src/core/turn/combat/checkpoint';
import {
  combatCharacters,
  combatReport,
  combatRoster,
  combatWarnings,
  createFloorCombat,
} from '../../../src/core/turn/combat/model';
import type { FloorData } from '../../../src/core/turn/floor-store';

const opponent = '甲/乙~队';
const setup = { allies: ['友人'], enemies: [opponent] };
function person() {
  return {
    在场: true,
    等级: 3,
    生命层级: '第一层级/普通',
    种族: '人类',
    生命值: { 当前: 120, 上限: { _基础: 100, 额外: 20 } },
    法力值: { 当前: 0, 上限: { _基础: 20, 额外: -20 } },
    体力值: { 当前: 50, 上限: { _基础: 50, 额外: 0 } },
    属性: { 力量: 4, 敏捷: 6, 体质: 5, 智力: 7, 精神: 8 },
    技能: {
      突刺: {
        类型: '主动',
        消耗: '10 SP',
        效果: { 连斩: '追加攻击' },
        描述: '出剑<nsfw>隐藏文本</nsfw>',
        标签: ['单体'],
      },
      隐藏技能: { _隐藏: true },
      限制技能: { nsfw: true },
    },
    装备: { 细剑: { 位置: '主手', 品质: '优良', 效果: { 命中: '命中+1' } } },
    背包: { 药剂: { 数量: 2, 类型: '消耗品' }, 未知: {}, 隐藏物: { _隐藏: true, 数量: 12 } },
    状态效果: {
      薄雾: { 类型: '减益', 效果: '视野降低', 层数: 1, 剩余时间: '离开场地', 来源: '环境' },
    },
  };
}

function data() {
  return {
    creation: {
      name: '旅人',
      persona: '',
      openingPrompt: '开场',
      characters: [],
      disabledCharacters: [],
      extraEntries: [],
    },
    stat: {
      主角: { 姓名: '{{user}}', ...person() },
      关系列表: {
        [opponent]: person(),
        友人: person(),
        旁观者: person(),
        远方: { ...person(), 在场: false },
        隐者: { ...person(), _隐藏: true },
      },
    },
    contentId: '测试',
    input: '',
    text: '',
    raw: '',
    operations: [],
    runtime: {},
  } satisfies FloorData;
}

function battle() {
  const floor = data();
  const state = createFloorCombat(floor, setup);
  const cast = combatCharacters({ ...floor, creation: undefined }, state);
  const tools = createCombatToolBinding(state, Object.values(cast), true);
  return { floor, state, cast, run: tools.execute };
}

describe('独立战斗只投影原卡当前楼的参战资料', () => {
  it('先取当前姓名，再取建档姓名，续战离开第零楼仍识别原主角', () => {
    const { floor, state, cast } = battle();
    expect(combatRoster(floor).map((entry) => entry.name)).toEqual([
      '旅人',
      opponent,
      '友人',
      '旁观者',
    ]);
    expect(state.units.旅人).toMatchObject({
      player: true,
      origin: 'save',
      side: 'ally',
      hp: 120,
      maxHp: 120,
      mp: 0,
      maxMp: 0,
      attributes: { dex: 6 },
    });
    expect(state.units[opponent]).toMatchObject({ side: 'enemy', name: opponent });
    expect(state.units.友人.side).toBe('ally');
    expect(Object.keys(cast)).toEqual(['旅人', '友人', opponent]);
    expect(cast.旅人.type).toBe('player');
    floor.stat.主角.姓名 = '行者';
    expect(combatRoster(floor)[0].name).toBe('行者');
  });

  it('保留技能、装备效果与条件时长，工具只能查看参战角色可见背包', async () => {
    const { state, run } = battle();
    const hero = state.units.旅人;
    expect(hero.skills).toMatchObject([
      { name: '突刺', description: '出剑', cost: '10 SP', protocolText: '连斩：追加攻击' },
    ]);
    expect(hero.equipment).toMatchObject([
      { name: '细剑', slot: '主手', protocolText: '命中：命中+1' },
    ]);
    expect(hero.statusEffects[0]).toMatchObject({
      name: '薄雾',
      durationText: '离开场地',
      remainingTime: null,
      source: '环境',
    });
    const result = await run('get_inventory', { name: '旅人' });
    expect(result.inventory).toMatchObject([
      { name: '药剂', quantity: 2 },
      { name: '细剑', equippedSlot: '主手' },
    ]);
    await expect(run('get_inventory', { name: '旁观者' })).rejects.toThrow(/未参战/);
    expect(JSON.stringify(hero)).not.toMatch(/隐藏|限制技能/);
  });

  it('忽略离场对象，拒绝隐藏、同名、跨阵营和不完整面板', () => {
    const floor = data();
    for (const name of ['远方', '隐者', 'constructor']) {
      expect(() => createFloorCombat(floor, { allies: [], enemies: [name] })).toThrow();
    }
    expect(() => createFloorCombat(floor, { ...setup, allies: [opponent] })).toThrow(/重复/);
    floor.stat.主角.姓名 = '友人';
    expect(() => createFloorCombat(floor, setup)).toThrow(/同名/);
    floor.stat.主角.姓名 = '旅人';
    Reflect.deleteProperty(floor.stat.主角.生命值, '当前');
    expect(combatRoster(floor)[0].hp).toBeUndefined();
    expect(() => createFloorCombat(floor, setup)).toThrow(/生命值/);
    floor.stat.主角.生命值.当前 = 0;
    expect(combatRoster(floor)[0].hp).toBe(0);
    expect(() => createFloorCombat(floor, setup)).toThrow(/生命值为零/);
    floor.stat.主角.生命值.当前 = 120;
    floor.stat.主角.法力值.上限.额外 = Infinity;
    expect(() => createFloorCombat(floor, setup)).toThrow(/法力值/);
  });

  it('临时对手开场创建，不从同名旁观角色读取属性或物品', async () => {
    const floor = data();
    const choice = { allies: [], enemies: [], temporaryEnemy: '临时对手' };
    expect(() => createFloorCombat(floor, { ...choice, temporaryEnemy: '旁观者' })).toThrow(/重名/);
    const state = createFloorCombat(floor, choice);
    expect(Object.keys(state.units)).toEqual(['旅人']);
    const { execute } = createCombatToolBinding(state, undefined, true);
    await execute('combat_add_unit', {
      name: '临时对手',
      side: 'enemy',
      level: 2,
      hp: 50,
      maxHp: 50,
    });
    expect(state.units.临时对手).toMatchObject({ origin: 'temp', facing: 'left', pos: 2 });
    expect(state.meta.coordinateRange).toBeGreaterThan(state.units.临时对手.pos);
    expect(await execute('get_character', { name: '临时对手' })).toMatchObject({
      hp: 50,
      level: 2,
    });
    await expect(execute('get_inventory', { name: '临时对手' })).rejects.toThrow();
    await execute('combat_remove_unit', { name: '临时对手' });
    expect(state.units.临时对手).toBeUndefined();
  });
});

describe('独立战斗的工具与终局', () => {
  afterEach(() => setEngineSettingsProvider(undefined));

  it('同名刷新和新增状态同时保留描述与数值，核对时能发现遗漏的修正', async () => {
    const { floor, state, run } = battle();
    const original = structuredClone(floor);
    const mist = state.units.旅人.statusEffects[0];
    for (const status of [
      { ...mist, effects: { 防御: -3, 闪避: 0 } },
      { name: '振奋', description: '士气高涨', effects: { 攻击: 2 } },
    ])
      await run('combat_add_status', { name: '旅人', status });
    Object.assign(state.meta, { phase: 'ended', outcome: 'draw', summary: '停手' });
    const facts = JSON.parse(combatReport(floor, state));
    expect(facts.参战者[0].持续状态变化).toMatchObject([
      { 名称: '薄雾', 终值: { 效果: '视野降低，防御：-3、闪避：0' } },
      { 名称: '振奋', 终值: { 效果: '士气高涨，攻击：2' } },
    ]);
    const accepted = structuredClone(floor.stat);
    Object.assign(accepted.主角.状态效果, { 振奋: { 效果: '士气高涨，攻击：2' } });
    expect(combatWarnings(floor, state, accepted)).toEqual([expect.stringContaining('薄雾')]);
    accepted.主角.状态效果.薄雾.效果 = '视野降低，防御：-3、闪避：0';
    expect(combatWarnings(floor, state, accepted)).toEqual([]);
    expect(floor).toEqual(original);
  });

  it.each(['行动前', '确认后'])('在%s放宽分级，战报仍以开场可见状态为准', async (when) => {
    let enabled = false;
    setEngineSettingsProvider(() => ({ nsfwContent: enabled }));
    const floor = data();
    floor.stat.主角.属性.敏捷 = 100;
    const effects = floor.stat.主角.状态效果;
    effects.薄雾.效果 = '视野降低<nsfw>，命中减二</nsfw>';
    Object.assign(effects, { 分级状态: { ...effects.薄雾, nsfw: true } });
    const saved = (battle: BattleCheckpoint) => {
      const runtime = { kind: 'local', localAction: 'battle', battle: structuredClone(battle) };
      checkBattle(runtime);
      return { ...floor, runtime };
    };
    const start = await runBattleStep(floor, { kind: 'start', setup }, async ({ state }) => ({
      state,
      output: '交战',
      rolls: [],
    }));
    expect(start.state.units.旅人.statusEffects.map((s) => s.name)).toEqual(['薄雾']);
    if (when === '行动前') enabled = true;
    const report = await runBattleStep(
      saved(start),
      { kind: 'act', text: '收手' },
      async ({ state }) => {
        Object.assign(state.meta, { phase: 'ended', outcome: 'draw', summary: '双方停手' });
        return { state, output: '停手', rolls: [] };
      },
    );
    const pending = await runBattleStep(saved(report), { kind: 'confirm' });
    enabled = true;
    const parent = saved(pending);
    expect(battlePrompt(parent)).not.toMatch(/"持续状态变化"|分级状态|命中减二/);
    expect(combatWarnings(parent, pending.state, parent.stat)).toEqual([]);
    pending.state.units.旅人.statusEffects[0].stacks = 2;
    expect(combatWarnings(parent, pending.state, parent.stat)).toEqual([
      expect.stringContaining('薄雾'),
    ]);
    const actual = structuredClone(parent.stat);
    actual.主角.状态效果.薄雾.层数 = 2;
    expect(combatWarnings(parent, pending.state, actual)).toEqual([]);
  });

  it('限制危险名称、角色替换和删除，保留原角色当前值及调度归属', async () => {
    const { state, run } = battle();
    for (const name of ['__proto__', 'prototype', 'constructor', 'toString', '旅人']) {
      await expect(run('combat_add_unit', { name, side: 'enemy' })).rejects.toThrow();
      await expect(run('combat_remove_unit', { name })).rejects.toThrow();
    }
    await run('combat_set_meta', {
      patch: {
        round: 99,
        actionOrder: [],
        activeUnit: '友人',
        notes: '就绪',
        fpReward: 10,
        secret: '测试',
      },
    });
    expect(state.meta).toMatchObject({
      round: 1,
      actionOrder: ['旅人', '友人', opponent],
      activeUnit: '友人',
      notes: '就绪',
    });
    expect(state.meta.fpReward).toBeUndefined();
    expect(state.meta).not.toHaveProperty('secret');
    expect(state.units.旅人).toMatchObject({ origin: 'save', player: true, hp: 120 });
  });
  it('同一操作组出错整组撤销，合法伤害和治疗只在组末限制上下限', async () => {
    const { state, run } = battle();
    const update = (ops: unknown[]) => run('combat_update_unit', { name: '旅人', ops });
    const hit = { op: 'dec', field: 'hp', value: 127 };
    for (const [field, value] of [
      ['错字', 6],
      ['cluster.total', 3],
      ['extras.__proto__', 4],
      ['alive', 'false'],
      ['hp', NaN],
    ]) {
      await expect(update([hit, { op: 'set', field, value }])).rejects.toThrow();
      expect(state.units.旅人.hp).toBe(120);
    }
    await update([hit, { op: 'inc', field: 'hp', value: 10 }]);
    expect(state.units.旅人.hp).toBe(3);
    await update([hit]);
    expect(state.units.旅人.hp).toBe(0);
  });
  it('拒绝不合理骰式和非数值修正，保留正常工具语义', async () => {
    const { run } = battle();
    await expect(run('roll_dice', { formula: '10000000d6' })).rejects.toThrow();
    await expect(run('roll_d20', { modifier: '10' })).rejects.toThrow();
    await expect(run('roll_d100', { reason: {} })).rejects.toThrow();
    expect(await run('roll_dice', { formula: '2d6', modifier: 1 })).toMatchObject({
      formula: '2d6',
      modifier: 1,
    });
  });
  it('战报仅携带绝对终值、已确认战果与持续状态变化，核对不修改存档', async () => {
    const { floor, state, run } = battle();
    const original = structuredClone(floor);
    const name = '旅人';
    expect(() => combatReport(floor, state)).toThrow(/终局/);
    await run('combat_update_unit', { name, ops: [{ op: 'dec', field: 'hp', value: 17 }] });
    await run('combat_update_unit', {
      name: opponent,
      ops: [{ op: 'dec', field: 'sp', value: 13 }],
    });
    await expect(
      run('combat_add_status', { name, status: { name: '薄雾', tempSource: '临时' } }),
    ).rejects.toThrow(/持续状态/);
    await run('combat_remove_status', { name, statusName: '薄雾' });
    await run('combat_add_status', {
      name,
      status: {
        name: '负伤',
        stacks: 2,
        durationText: '直至包扎',
        source: '刀伤',
        effects: { 防御: -2 },
      },
    });
    await run('combat_add_status', { name, status: { name: '临时专注', tempSource: '临时' } });
    await run('combat_add_unit', { name: '援军', side: 'ally', hp: 20, maxHp: 20 });
    await run('combat_set_meta', { patch: { phase: 'ended', outcome: 'draw', notes: '内部备注' } });
    const summary = '双方停手，旅人消耗一瓶药剂。<test>{{user}}';
    await run('combat_write_summary', { summary });
    const report = combatReport({ ...floor, creation: undefined }, state);
    expect(report).not.toMatch(/<|\{\{|临时专注|内部备注|背包|追加攻击|奖励|经验|命运点|操作/);
    const facts = JSON.parse(report);
    expect(facts).toMatchObject({ 战报: summary, 结果: '平局' });
    expect(facts.参战者[0]).toMatchObject({
      姓名: name,
      归属: '主角',
      生命值: 103,
      法力值: 0,
      体力值: 50,
      持续状态变化: [
        { 名称: '负伤', 终值: { 层数: 2, 剩余时间: '直至包扎', 来源: '刀伤', 效果: '防御：-2' } },
        { 名称: '薄雾', 解除: true },
      ],
    });
    expect(facts.参战者[2]).toMatchObject({ 姓名: opponent, 归属: '关系列表', 体力值: 37 });
    expect(facts.参战者[3]).toMatchObject({ 姓名: '援军', 归属: '仅战场', 生命值: 20 });
    expect(combatWarnings(floor, state, floor.stat)).toHaveLength(4);
    const accepted = structuredClone(floor.stat);
    accepted.主角.生命值.当前 = 103;
    accepted.关系列表[opponent].体力值.当前 = 37;
    Object.assign(accepted.主角, {
      状态效果: { 负伤: { 层数: 2, 剩余时间: '直至包扎', 来源: '刀伤', 效果: '防御：-2' } },
    });
    expect(combatWarnings(floor, state, accepted)).toEqual([]);
    accepted.主角.体力值.当前 = 32;
    expect(combatWarnings(floor, state, accepted)).toEqual([expect.stringContaining('体力值')]);
    expect(accepted.主角.体力值.当前).toBe(32);
    expect(floor).toEqual(original);
  });
});
