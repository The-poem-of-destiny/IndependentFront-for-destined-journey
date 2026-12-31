import Dexie from 'dexie';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { checkBattle, floorBattle } from '@engine/turn/combat/checkpoint';
import { type BattleHost, runBattleStep } from '@engine/turn/combat/battle';
import { type FloorData, FloorStore } from '@engine/turn/floor-store';
import { exportFloorBackup, importFloorBackup } from '@engine/turn/floor-backup';
import { openReference, type ReplayRules } from '@engine/turn/replay';
import { TurnSession, type TurnClient } from '@engine/turn/session';
import { addCombatUnit } from '@engine/combat/sandbox/state';
import { setEngineSettingsProvider } from '@engine/runtime/engine-settings';
import * as queue from '@engine/state/state-write-queue';

const saveId = '演练';
const summary = '双方在石桥上收手';
const start = { kind: 'start' as const, setup: { allies: [], enemies: ['对手'] } };
const action = { kind: 'act' as const, text: '防守' };
const resume = { kind: 'resume' as const };
const confirm = { kind: 'confirm' as const };
const gauge = (hp: number) => ({ 当前: hp, 上限: { _基础: hp, 额外: 0 } });
const person = (dex: number) => ({
  在场: true,
  等级: 1,
  生命层级: '第一层级',
  属性: { 力量: 3, 敏捷: dex, 体质: 1, 智力: 2, 精神: 1 },
  生命值: gauge(525),
  体力值: gauge(100),
  法力值: gauge(50),
  状态效果: {},
});
const reply = (...operations: unknown[]) =>
  '收起武器。<UpdateVariable><JSONPatch>' +
  JSON.stringify(operations) +
  '</JSONPatch></UpdateVariable>';
const rules: ReplayRules = {
  contentId: '战斗测试',
  geo: {},
  initial: { 世界: {}, 主角: person(80), 关系列表: { 对手: person(1), 同伴: person(45) } },
  opening: reply(),
  plan: { version: '1' },
  normalize: structuredClone,
  apply: (stat, _previous, runtime) => {
    expect(runtime.battle).toBeUndefined();
    return { stat, runtime: {}, warnings: [] };
  },
  prompt: {
    user: '主角',
    character: '旁白',
    preset: '测试',
    context: 8192,
    sampling: { maxTokens: 500 },
    regex: [],
    projection: 1,
    lore: [
      {
        id: 1,
        order: 1,
        keys: [],
        secondary: [],
        all: false,
        constant: true,
        position: 4,
        depth: 1,
        sticky: 0,
        prevent: false,
        exclude: false,
        content:
          "<status_current_variables><% const cleanData=getMessageVar('stat_data'); %><%= YAML.stringify(cleanData, { blockQuote: 'literal' }) %></status_current_variables>",
      },
    ],
    blocks: [{ id: 'chatHistory', role: 'system', marker: true, depth: null, content: '' }],
  },
};
const metrics = { mainRequests: 1, backgroundRequests: 0 };
const opening: BattleHost = async ({ state }) => ({ state, output: '对峙', rolls: [] });
const finish: BattleHost = async ({ state }) => {
  state.units.主角.hp = 508;
  state.meta = { ...state.meta, phase: 'ended', summary, outcome: 'draw' };
  return { state, output: '停战', rolls: ['1d20 = 15'] };
};

describe('独立战斗与战后原卡回合', () => {
  let name: string;
  let store: FloorStore;
  let session: TurnSession;
  let client: TurnClient;
  let data: FloorData;
  async function read() {
    const current = await store.branch(saveId);
    if (!current) throw new Error('测试档丢失');
    return current;
  }
  const args = async () => ({
    client,
    saveId,
    expected: (await read()).head,
    input: '继续',
    mode: 'next' as const,
    signal: new AbortController().signal,
  });
  const step = async (command: Parameters<TurnSession['battle']>[2], host?: BattleHost) => {
    await session.battle(saveId, (await read()).head, command, host);
    return read();
  };
  beforeEach(() => {
    name = '战斗测试-' + crypto.randomUUID();
    store = new FloorStore(name);
    session = new TurnSession(store, rules);
    data = openReference(rules).data;
    client = {
      provider: 'openai-chat',
      model: '测试',
      sampling: {},
      transport: async () => ({ raw: reply(), metrics }),
    };
  });
  afterEach(async () => {
    setEngineSettingsProvider(undefined);
    store.close();
    await Dexie.delete(name);
  });

  it.each(['direct', 'direct_cached'])(
    '%s 确认、断流、重试、重算和回退都只让剧情写一次变量',
    async (mode) => {
      data.runtime.generationMode = mode;
      await store.start(saveId, data);
      const before = await session.prepare(await args());
      expect(JSON.stringify(before.prompt.request.messages)).not.toContain('独立战斗');
      const active = await step(start, opening);
      expect(floorBattle(active.floor.data)?.state.meta.pendingPlayerUnit).toBe('主角');
      expect(active.floor.data.stat).toEqual(data.stat);
      await expect(session.prepare(await args())).rejects.toThrow('完成独立战斗');
      await expect(
        session.edit(saveId, active.head, '改钱', ({ stat }) => {
          stat.钱 = 1;
        }),
      ).rejects.toThrow('请先完成战斗');
      await expect(
        session.local(saveId, active.head, { kind: 'presence', name: '对手', present: false }),
      ).rejects.toThrow('请先完成战斗');
      const end = await step(action, finish);
      expect(end.head.headId).toBe(active.head.headId);
      expect(end.floor.data.stat).toEqual(data.stat);
      expect(end.floor.data.operations).toEqual([]);
      expect(floorBattle(end.floor.data)?.phase).toBe('report');
      await expect(session.battle(saveId, active.head, action, finish)).rejects.toThrow(
        '存档已变化',
      );
      const pending = await step(confirm);
      expect(pending.floor.data.stat).toEqual(data.stat);
      expect(pending.history).toHaveLength(2);
      expect(floorBattle(pending.floor.data)?.phase).toBe('pending');
      await expect(step(confirm)).rejects.toThrow('待确认');
      const backup = await exportFloorBackup(store, saveId);
      const restored = await store.branch(await importFloorBackup(store, backup));
      expect(floorBattle(restored?.floor.data)?.phase).toBe('pending');
      const request = await session.prepare(await args());
      const content = request.prompt.request.messages.map((m) => m.content).join('\n');
      expect(content.split(summary)).toHaveLength(2);
      expect(content).toContain('"生命值":508');
      expect(content).not.toContain('1d20');
      expect(content).not.toContain('已计入当前状态');
      expect(!!request.prompt.request.cache).toBe(mode === 'direct_cached');
      const delta = { op: 'delta', path: '/主角/生命值/当前', value: -17 };
      const transport = vi
        .fn<TurnClient['transport']>()
        .mockRejectedValueOnce(new Error('断流'))
        .mockResolvedValue({ raw: reply(delta), metrics });
      client.transport = transport;
      expect(await session.generate(await args())).toMatchObject({
        status: 'draft',
        persisted: true,
      });
      expect((await read()).head).toEqual(pending.head);
      expect((await read()).floor.data.stat).toEqual(data.stat);
      const retry = await store.readDraft(saveId);
      expect(await session.generate({ ...(await args()), retry })).toMatchObject({
        status: 'saved',
      });
      for (const [request] of transport.mock.calls)
        expect(JSON.stringify(request.messages).split(summary)).toHaveLength(2);
      const story = await read();
      expect(story.floor.data.stat).toMatchObject({ 主角: { 生命值: { 当前: 508 } } });
      expect(story.floor.data.runtime.battleWarnings).toBeUndefined();
      expect(floorBattle(story.floor.data)).toBeUndefined();
      expect(
        JSON.stringify((await session.prepare(await args())).prompt.request.messages),
      ).not.toContain(summary);
      const rebuilt = await session.prepare({ ...(await args()), mode: 'rebuild' });
      expect(JSON.stringify(rebuilt.prompt.request.messages).split(summary)).toHaveLength(2);
      await session.recalculate(saveId, story.head);
      expect((await read()).floor.data.stat).toEqual(story.floor.data.stat);
      await store.checkout(saveId, (await read()).head, pending.floor.id);
      await expect(step(start, opening)).rejects.toThrow('阶段');
      await store.checkout(saveId, (await read()).head, '0');
      expect((await read()).floor.data.stat).toEqual(data.stat);
      expect((await session.prepare(await args())).prompt.request.messages).toEqual(
        before.prompt.request.messages,
      );
    },
  );

  it('重开资料只留战前选人、临时对手和场景，确认战报再导入也能还原', async () => {
    await store.start(saveId, data);
    const setup = {
      allies: ['同伴'],
      enemies: ['对手'],
      temporaryEnemy: ' 伏兵 ',
      environment: ' 石桥 ',
      extra: '不保存的界面字段',
    };
    const active = await step({ kind: 'start', setup }, async ({ state, temporaryEnemy }) => {
      state.meta.environment = '桥面起火';
      setup.allies.length = 0;
      setup.enemies.length = 0;
      return {
        state: addCombatUnit(state, { name: temporaryEnemy, side: 'enemy', hp: 10, maxHp: 10 }),
        output: '开场',
        rolls: [],
      };
    });
    const expected = {
      allies: ['同伴'],
      enemies: ['对手'],
      temporaryEnemy: '伏兵',
      environment: '石桥',
    };
    expect(floorBattle(active.floor.data)?.setup).toEqual(expected);
    await step(action, finish);
    await step(confirm);
    const restored = await store.branch(
      await importFloorBackup(store, await exportFloorBackup(store, saveId)),
    );
    expect(floorBattle(restored?.floor.data)?.setup).toEqual(expected);
  });

  it('拒绝战前选择字段损坏的快照，缺少战前选择的旧战斗仍可继续', async () => {
    await store.start(saveId, data);
    const active = await step(start, opening);
    const checkpoint = floorBattle(active.floor.data)!;
    for (const invalid of [
      { allies: [null] },
      { enemies: '对手' },
      { temporaryEnemy: 1 },
      { environment: {} },
      { extra: '多余字段' },
    ]) {
      const battle = { ...checkpoint, setup: { ...start.setup, ...invalid } };
      expect(() => checkBattle({ ...active.floor.data.runtime, battle })).toThrow('战斗进度');
    }
    delete checkpoint.setup;
    expect(() => checkBattle(active.floor.data.runtime)).not.toThrow();
    const result = await runBattleStep(active.floor.data, action, finish);
    expect(result.phase).toBe('report');
    expect(result).not.toHaveProperty('setup');
  });

  it('读回战斗仍等待我方下令，拒绝名单、控制权或技能字段损坏的快照', async () => {
    await store.start(saveId, data);
    const active = await step(start, opening);
    const backup = await exportFloorBackup(store, saveId);
    const restored = await store.branch(await importFloorBackup(store, backup));
    expect(floorBattle(restored?.floor.data)?.state.meta.pendingPlayerUnit).toBe('主角');
    const runtime = active.floor.data.runtime;
    const { meta, units } = floorBattle(active.floor.data)!.state;
    delete meta.pendingPlayerUnit;
    expect(() => checkBattle(runtime)).toThrow('战斗进度');
    meta.pendingPlayerUnit = '主角';
    meta.actionOrder = ['主角', '主角'];
    expect(() => checkBattle(runtime)).toThrow('战斗进度');
    meta.actionOrder = ['主角', ' 对手'];
    expect(() => checkBattle(runtime)).toThrow('战斗进度');
    meta.actionOrder = ['主角', '对手'];
    expect(() => checkBattle(runtime)).not.toThrow();
    Object.assign(units.主角, { skills: [{ name: '招式', tags: [null] }] });
    expect(() => checkBattle(runtime)).toThrow('战斗进度');
  });

  it('漏写只提示，编辑回复后由玩家主动重算，允许战后治疗', async () => {
    await store.start(saveId, data);
    await step(start, opening);
    await step(action, finish);
    await step(confirm);
    await session.generate(await args());
    const story = await read();
    expect(story.floor.data.stat).toEqual(data.stat);
    expect(story.floor.data.runtime.battleWarnings).toEqual([
      expect.stringContaining('战报 508，剧情 525'),
    ]);
    const heal = reply({ op: 'replace', path: '/主角/生命值/当前', value: 518 });
    await session.editReply(saveId, story.head, heal);
    expect((await read()).floor.data.stat).toEqual(data.stat);
    await session.recalculate(saveId, (await read()).head);
    expect((await read()).floor.data.stat).toMatchObject({ 主角: { 生命值: { 当前: 518 } } });
  });

  it.each([start, action, resume, confirm])(
    '$kind 等待同档写锁时停止，不新增楼层或覆盖战斗进度',
    async (command) => {
      await store.start(saveId, data);
      if (command.kind !== 'start') await step(start, opening);
      if (command.kind === 'resume') await step(action, opening);
      if (command.kind === 'confirm') await step(action, finish);
      const before = await read();
      const controller = new AbortController();
      const host = command.kind === 'start' ? opening : finish;
      let pending!: Promise<void>;
      await queue.withSaveWriteLock(saveId, async () => {
        const queued = vi.spyOn(queue, 'withSaveWriteLock');
        try {
          pending = session.battle(saveId, before.head, command, host, {
            signal: controller.signal,
          });
          await vi.waitFor(() => expect(queued).toHaveBeenCalledWith(saveId, expect.any(Function)));
          controller.abort();
        } finally {
          queued.mockRestore();
        }
      });
      await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
      expect(await read()).toEqual(before);
    },
  );

  it('多人按先攻逐个行动，刷新不重掷，错误和取消不推进，新回合重置行动槽', async () => {
    await store.start(saveId, data);
    const ready = await step(
      { kind: 'start', setup: { ...start.setup, allies: ['同伴'] } },
      opening,
    );
    await expect(step(resume, opening)).rejects.toThrow('我方单位下令');
    const first = await step(action, async ({ state, role, input }) => {
      expect(role).toBe('user');
      expect(input).toContain('主角');
      state.units.主角.slots = { attack: 0, action: 0 };
      return { state, output: '防守', rolls: [] };
    });
    expect(floorBattle(first.floor.data)?.state.meta.pendingPlayerUnit).toBe('同伴');
    store.close();
    store = new FloorStore(name);
    session = new TurnSession(store, rules);
    const ally = await step(action, opening);
    expect(floorBattle(ally.floor.data)).toMatchObject({
      acted: ['主角', '同伴'],
      state: { meta: { activeUnit: '对手', round: 1 } },
    });
    await expect(
      step(resume, async ({ state }) => {
        state.units.主角.hp = 0;
        throw new Error('工具中断');
      }),
    ).rejects.toThrow('工具中断');
    await expect(
      session.battle(saveId, ally.head, resume, finish, {
        ensureCurrent: async () => {
          throw new Error('已锁定');
        },
      }),
    ).rejects.toThrow('已锁定');
    expect((await read()).floor).toEqual(ally.floor);
    const second = await step(resume, async ({ state, history, role }) => {
      expect(role).toBe('system');
      expect(history.join('')).toContain('防守');
      return { state, output: '退后', rolls: [] };
    });
    expect(floorBattle(second.floor.data)).toMatchObject({
      acted: [],
      state: {
        meta: { round: 2, pendingPlayerUnit: '主角' },
        units: { 主角: { slots: { attack: 1, action: 1 } } },
      },
    });
    expect(second.floor.id).toBe(ready.floor.id);
    expect(second.floors).toHaveLength(2);
  });

  it('临时敌人可先攻，倒地后要求完整战报，错误终局不会覆盖进度', async () => {
    await store.start(saveId, data);
    const command = {
      kind: 'start' as const,
      setup: { allies: [], enemies: [], temporaryEnemy: '临时对手' },
    };
    await expect(runBattleStep(data, command, opening)).rejects.toThrow('未创建对手');
    const enemy = await step(command, async ({ state, temporaryEnemy }) => ({
      state: addCombatUnit(state, {
        name: temporaryEnemy,
        side: 'enemy',
        attributes: { dex: 150 },
        hp: 10,
        maxHp: 10,
      }),
      output: '开场',
      rolls: [],
    }));
    expect(floorBattle(enemy.floor.data)?.state.meta.activeUnit).toBe('临时对手');
    const ally = await step(resume, opening);
    expect(floorBattle(ally.floor.data)?.state.meta.pendingPlayerUnit).toBe('主角');
    const down = await step(action, async ({ state }) => {
      state.units.临时对手.hp = 0;
      return { state, output: '倒下', rolls: [] };
    });
    expect(floorBattle(down.floor.data)?.state.meta.phase).toBe('settling');
    await expect(step(resume, opening)).rejects.toThrow('战报');
    expect((await read()).head).toEqual(down.head);
    const report = await step(resume, finish);
    expect(floorBattle(report.floor.data)?.phase).toBe('report');
  });

  it('收紧内容设置后不能再发送旧战况或战报，仍能回到战前', async () => {
    setEngineSettingsProvider(() => ({ nsfwContent: true }));
    await store.start(saveId, data);
    const active = await step(start, opening);
    setEngineSettingsProvider(() => ({ nsfwContent: false }));
    const host = vi.fn(finish);
    await expect(step(action, host)).rejects.toThrow('内容设置');
    expect(host).not.toHaveBeenCalled();
    expect((await read()).head).toEqual(active.head);
    setEngineSettingsProvider(() => ({ nsfwContent: true }));
    await step(action, host);
    await step(confirm);
    setEngineSettingsProvider(() => ({ nsfwContent: false }));
    await expect(session.prepare(await args())).rejects.toThrow('内容设置');
    await store.checkout(saveId, (await read()).head, '0');
    expect(floorBattle((await read()).floor.data)).toBeUndefined();
  });

  it('不沿用中途写入的胜负与战报，确认后的战斗楼不再允许修改', async () => {
    await store.start(saveId, data);
    const active = await step(start, async (args) => {
      Object.assign(args.state.meta, { outcome: 'ally_win', summary: '预测' });
      return opening(args);
    });
    expect(floorBattle(active.floor.data)?.state.meta.summary).toBeUndefined();
    await expect(
      step(action, async (args) => {
        args.state.meta.phase = 'ended';
        return opening(args);
      }),
    ).rejects.toThrow('完整胜负与战报');
    expect((await read()).head).toEqual(active.head);
    await step(action, finish);
    const pending = await step(confirm);
    await expect(store.replaceBattle(pending.head, active.floor)).rejects.toThrow('冻结');
    expect((await read()).head).toEqual(pending.head);
  });
});
