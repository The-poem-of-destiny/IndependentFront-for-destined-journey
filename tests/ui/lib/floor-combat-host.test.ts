import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as combatState from '../../../src/core/combat/sandbox/state';
import { installRuntimePack } from '../../../src/core/content/pack-runtime';
import {
  configureEngineLogger,
  flushEngineLog,
  installEngineLogSink,
  resetEngineLoggerForTest,
} from '../../../src/core/runtime/engine-logger';
import type { ContentPack } from '../../../src/core/types/types-content';
import { createFloorCombat } from '../../../src/core/turn/combat/model';
import { runBattleStep } from '../../../src/core/turn/combat/battle';
import { createFloorCombatHost } from '../../../src/ui/lib/floor-combat-host';

const local = vi.hoisted(() => ({ books: vi.fn(), defaults: vi.fn() }));
vi.mock('../../../src/ui/lib/turn-route', () => ({ turnSource: 'pinned' }));
vi.mock('../../../src/core/content/builtin-worldbooks', () => ({
  loadPinnedCreationBooks: local.books,
}));
vi.mock('../../../src/ui/stores/settings-store', () => ({
  useSettingsStore: () => ({ projectAgentDefaults: local.defaults() }),
}));

function pack(protocol = '协议原文') {
  return {
    agentDefaults: { agents: { combat: { systemPrompt: '主持流程原文' } } },
    worldBooks: [
      {
        id: 'combat_extra',
        enabled: false,
        entries: [
          { uid: 'combat:1', name: '战斗协议', order: 1, content: protocol },
          { uid: 'combat:2', name: '其他条目', order: 2, content: '无关原文' },
        ],
      },
    ],
  } as unknown as ContentPack;
}

function input() {
  const resource = { 当前: 100, 上限: { _基础: 100, 额外: 0 } };
  const base = {
    生命值: resource,
    法力值: resource,
    体力值: resource,
    生命层级: '第一层级',
    等级: 1,
    属性: { 力量: 10, 敏捷: 10, 体质: 10, 智力: 10, 精神: 10 },
    在场: true,
  };
  const data = {
    stat: { 主角: { ...base, 姓名: '甲' }, 关系列表: { 乙: base, 丙: base } },
    runtime: {},
    text: '',
    raw: '',
    operations: [],
    input: '',
    contentId: 'card',
  };
  const state = createFloorCombat(data, { allies: [], enemies: ['乙'] });
  state.meta.activeUnit = '甲';
  return {
    data,
    state,
    opening: false,
    input: '举盾',
    role: 'user' as const,
    history: ['战前旧记录'],
  };
}

const endpoint = {
  id: 'chosen',
  apiType: 'chat',
  baseUrl: 'https://example.test/v1',
  model: 'host-model',
  apiKey: 'test-key',
};
function options() {
  return {
    saveId: 's',
    apiPool: [{ ...endpoint, id: 'other', model: 'other-model' }, endpoint],
    endpointId: 'chosen',
    signal: new AbortController().signal,
    ensureCurrent: vi.fn(async () => undefined),
  };
}

function tools(...calls: [string, unknown][]) {
  return toolReply('tool_calls', ...calls);
}
function toolReply(finish_reason: string | undefined, ...calls: [string, unknown][]) {
  const tool_calls = calls.map(([name, args], i) => ({
    id: 'tool-private-' + i,
    type: 'function',
    function: { name, arguments: JSON.stringify(args) },
  }));
  return Response.json({
    choices: [{ message: { content: null, tool_calls }, finish_reason }],
  });
}
function output(content = '交手完毕。', finish_reason = 'stop') {
  return Response.json({
    choices: [{ message: { content, reasoning_content: '内部推理' }, finish_reason }],
  });
}
const hit: [string, unknown] = [
  'combat_update_unit',
  { name: '甲', ops: [{ op: 'dec', field: 'hp', value: 17 }] },
];
const note: [string, unknown] = ['combat_set_meta', { patch: { notes: '交手' } }];
const temp = { name: '临时对手', side: 'enemy' };
const attributes = { str: 7, dex: 6, con: 5, int: 4, spi: 3 };
const spawn: [string, unknown] = ['combat_add_unit', { ...temp, hp: 90, maxHp: 100 }];
const reinforcement: [string, unknown] = [
  'combat_add_unit',
  { name: '援军', side: 'enemy', hp: 20, maxHp: 20 },
];
const fetcher = vi.fn<typeof fetch>();

beforeEach(() => {
  vi.stubGlobal('fetch', fetcher);
  installRuntimePack(pack(), true);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
  installRuntimePack(undefined, false);
  resetEngineLoggerForTest();
});

describe('楼层独立战斗主持', () => {
  it('按选中的连接和协议运行真实工具循环，只返回战况副本、文字和骰值，不写调试日志', async () => {
    const write = vi.fn();
    installEngineLogSink({ write, getLayerHead: async () => ({ layer: 0 }) });
    configureEngineLogger({ enabled: true, level: 'trace' });
    fetcher
      .mockResolvedValueOnce(
        tools(
          hit,
          ['roll_d20', { reason: '闪避' }],
          ['combat_set_meta', { patch: { phase: 'ended', outcome: 'draw' } }],
          ['combat_write_summary', { summary: '双方收手。' }],
        ),
      )
      .mockResolvedValueOnce(output());
    const args = options();
    const host = await createFloorCombatHost(args);
    const step = input();
    const result = await host(step);
    expect(step.state.units.甲.hp).toBe(100);
    expect(step.data.stat.主角.生命值.当前).toBe(100);
    expect(result.state.units.甲.hp).toBe(83);
    expect(result.state.meta.summary).toBe('双方收手。');
    expect(result.rolls[0]).toContain('闪避 d20');
    expect(result.output).toBe('交手完毕。');
    expect(JSON.stringify(result)).not.toMatch(
      /工具原文|协议原文|主持流程原文|内部推理|tool-private|test-key|transcript|patches/u,
    );
    const [first, last] = fetcher.mock.calls.map(([, init]) => JSON.parse(String(init?.body)));
    expect(first).toMatchObject({ model: 'host-model', stream: false, tool_choice: 'auto' });
    expect(first.messages[0].content).toContain('协议原文');
    expect(first.messages[0].content).toContain('主持流程原文');
    expect(JSON.stringify(first)).not.toMatch(/无关原文|丙|other-model/u);
    expect(first.messages[1]).toMatchObject({
      role: 'user',
      content: expect.stringContaining('战前旧记录'),
    });
    expect(JSON.stringify(last)).toContain('tool-private-0');
    expect(args.ensureCurrent).toHaveBeenCalledTimes(4);
    await flushEngineLog();
    expect(write).not.toHaveBeenCalled();
  });

  it('本机原卡读取同一份创角资料，由主持创建指定的临时对手，程序随后确定先攻', async () => {
    installRuntimePack(undefined, false);
    local.books.mockResolvedValue(pack('本机协议').worldBooks);
    local.defaults.mockReturnValue(pack().agentDefaults);
    fetcher.mockResolvedValueOnce(tools(spawn, note)).mockResolvedValueOnce(output('双方入场。'));
    const host = await createFloorCombatHost(options());
    const evidence = await runBattleStep(
      input().data,
      {
        kind: 'start',
        setup: { allies: [], enemies: [], temporaryEnemy: '临时对手' },
      },
      host,
    );
    expect(evidence.state.meta.actionOrder.sort()).toEqual(['临时对手', '甲'].sort());
    expect(evidence.state.units.临时对手).toMatchObject({
      origin: 'temp',
      alive: true,
      hp: 90,
      maxHp: 100,
    });
    const body = String(fetcher.mock.calls[0][1]?.body);
    expect(body).toContain('本机协议');
    expect(body).not.toContain('行动顺序（Code 已定序');
    expect(body).toContain('临时对手');
    const sent = JSON.parse(String(fetcher.mock.calls[1][1]?.body));
    expect(sent.messages.map((m: { role: string }) => m.role)).toEqual([
      'system',
      'system',
      'user',
      'assistant',
      'tool',
      'tool',
    ]);
    expect(JSON.stringify(evidence)).not.toContain('本机协议');
  });

  it('只报临时对手名字和阵营不能通过开场，初始生命值为零或已死亡也不能接纳', async () => {
    const host = await createFloorCombatHost(options());
    const step = { ...input(), opening: true, temporaryEnemy: temp.name };
    const defeat = (field: string, value: number | boolean): [string, unknown] => [
      'combat_update_unit',
      { name: temp.name, ops: [{ op: 'set', field, value }] },
    ];
    fetcher
      .mockResolvedValueOnce(tools(['combat_add_unit', temp], note))
      .mockResolvedValueOnce(output())
      .mockResolvedValueOnce(tools(spawn, defeat('hp', 0)))
      .mockResolvedValueOnce(output())
      .mockResolvedValueOnce(tools(spawn, defeat('alive', false)))
      .mockResolvedValueOnce(output());
    for (let i = 0; i < 3; i++) await expect(host(step)).rejects.toThrow(/临时对手.*重试开场/u);
    expect(step.state.units.临时对手).toBeUndefined();
  });

  it.each([
    { attributes: { dex: 4 } },
    { tier: 1, level: 2, attributes: { str: 7, dex: 6, con: 5, int: 4 } },
    { level: 2, attributes },
    { tier: 1, attributes },
    { maxHp: 90 },
    { hp: 90, attributes: { dex: 4 } },
    { hp: 0, maxHp: 90 },
    { hp: 90, maxHp: 0, attributes: { dex: 4 } },
  ])('临时对手缺少有效建模依据时拒绝旧沙盒补值 %j', async (fields) => {
    fetcher
      .mockResolvedValueOnce(tools(['combat_add_unit', { ...temp, ...fields }], note))
      .mockResolvedValueOnce(output());
    const host = await createFloorCombatHost(options());
    await expect(host({ ...input(), opening: true, temporaryEnemy: temp.name })).rejects.toThrow(
      '临时对手生成有效属性或生命值',
    );
  });

  it('主持人可在同一次开场中补全临时对手，成功后按完整五维推导资源', async () => {
    fetcher
      .mockResolvedValueOnce(tools(['combat_add_unit', { ...temp, attributes: { dex: 4 } }]))
      .mockResolvedValueOnce(tools(['combat_add_unit', { ...temp, level: 2, tier: 1, attributes }]))
      .mockResolvedValueOnce(output('双方入场。'));
    const host = await createFloorCombatHost(options());
    const result = await host({ ...input(), opening: true, temporaryEnemy: temp.name });
    expect(result.state.units.临时对手.hp).toBeGreaterThan(0);
    expect(result.state.units.临时对手.hp).toEqual(result.state.units.临时对手.maxHp);
    expect(fetcher).toHaveBeenCalledTimes(3);
    const retry = JSON.parse(String(fetcher.mock.calls[1][1]?.body));
    expect(JSON.parse(retry.messages.at(-1).content).error).toMatch(/层级.*等级.*五维.*hp.*maxHp/u);
  });

  it.each(['gemini', 'anthropic-messages'])(
    '保留 %s 多轮工具签名，不把签名存进战报',
    async (protocol) => {
      const call = { name: 'combat_set_meta', id: 'k' };
      const inputArgs = { patch: { notes: '准备就绪' } };
      const first =
        protocol === 'gemini'
          ? {
              candidates: [
                {
                  content: {
                    role: 'model',
                    parts: [
                      {
                        functionCall: { ...call, args: inputArgs },
                        thoughtSignature: 'signature-test',
                      },
                    ],
                  },
                  finishReason: 'STOP',
                },
              ],
            }
          : {
              content: [
                { type: 'thinking', thinking: '思考', signature: 'signature-test' },
                { type: 'tool_use', ...call, input: inputArgs },
              ],
              stop_reason: 'tool_use',
            };
      const last =
        protocol === 'gemini'
          ? {
              candidates: [
                { content: { role: 'model', parts: [{ text: '就绪' }] }, finishReason: 'STOP' },
              ],
            }
          : { content: [{ type: 'text', text: '就绪' }], stop_reason: 'end_turn' };
      fetcher
        .mockResolvedValueOnce(Response.json(first))
        .mockResolvedValueOnce(Response.json(last));
      const host = await createFloorCombatHost({
        ...options(),
        apiPool: [{ ...endpoint, protocol }],
      });
      const res = await host(input());
      expect(res.output).toBe('就绪');
      const sent = JSON.parse(String(fetcher.mock.calls[0][1]?.body));
      if (protocol === 'gemini')
        expect(sent.toolConfig.functionCallingConfig).toEqual({ mode: 'AUTO' });
      else expect(sent.tool_choice).toEqual({ type: 'auto' });
      expect(String(fetcher.mock.calls[1][1]?.body)).toContain('signature-test');
      expect(JSON.stringify(res)).not.toContain('signature-test');
    },
  );

  it.each([
    ['openai-chat', 'length'],
    ['openai-chat', 'content_filter'],
    ['openai-chat', undefined],
    ['gemini', 'MAX_TOKENS'],
    ['anthropic-messages', 'max_tokens'],
  ])('%s 工具回复结束标记为 %s 时，完整的扣血调用也不执行、不续发', async (protocol, reason) => {
    const write = vi.spyOn(combatState, 'applyOps');
    const [name, args] = hit;
    const first =
      protocol === 'gemini'
        ? Response.json({
            candidates: [
              {
                content: { role: 'model', parts: [{ functionCall: { name, args } }] },
                finishReason: reason,
              },
            ],
          })
        : protocol === 'anthropic-messages'
          ? Response.json({
              content: [{ type: 'tool_use', id: 'k', name, input: args }],
              stop_reason: reason,
            })
          : toolReply(reason, hit);
    fetcher.mockResolvedValueOnce(first).mockResolvedValueOnce(output());
    const host = await createFloorCombatHost({
      ...options(),
      apiPool: [{ ...endpoint, protocol }],
    });
    const step = input();
    await expect(host(step)).rejects.toThrow('未正常结束');
    expect(write).not.toHaveBeenCalled();
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(step.state.units.甲.hp).toBe(100);
  });

  it('第二轮工具回复截断时丢弃首轮伤害，重试从原状态开始', async () => {
    const write = vi.spyOn(combatState, 'applyOps');
    fetcher.mockResolvedValueOnce(tools(hit)).mockResolvedValueOnce(toolReply('length', hit));
    const host = await createFloorCombatHost(options());
    const step = input();
    await expect(host(step)).rejects.toThrow('未正常结束');
    expect(write).toHaveBeenCalledTimes(1);
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(step.state.units.甲.hp).toBe(100);
    fetcher.mockResolvedValueOnce(tools(hit)).mockResolvedValueOnce(output());
    expect((await host(step)).state.units.甲.hp).toBe(83);
  });

  it('受保护的包锁定或没有协议时不回退到本机来源，失效连接也不改走首项', async () => {
    installRuntimePack(undefined, true);
    await expect(createFloorCombatHost(options())).rejects.toThrow('解锁');
    installRuntimePack(pack(''), true);
    await expect(createFloorCombatHost(options())).rejects.toThrow('缺少独立战斗协议');
    await expect(createFloorCombatHost({ ...options(), endpointId: 'removed' })).rejects.toThrow(
      '失效',
    );
    expect(local.books).not.toHaveBeenCalled();
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('每次发送前按实际适配后的上下文和输出预算拒绝越界请求', async () => {
    const host = await createFloorCombatHost({
      ...options(),
      apiPool: [{ ...endpoint, contextWindowTokens: 24000, bodyOverrides: { max_tokens: 24000 } }],
    });
    await expect(host(input())).rejects.toThrow('上下文');
    expect(fetcher).not.toHaveBeenCalled();
  });

  it.each(['锁定', '取消', '授权过期'])('工具返回时%s，丢弃候选且不继续发送', async (kind) => {
    const ctrl = new AbortController();
    const args = options();
    fetcher.mockImplementationOnce(async () => {
      if (kind === '锁定') installRuntimePack(undefined, true);
      else if (kind === '取消') ctrl.abort();
      else args.ensureCurrent.mockRejectedValue(new Error('请重新授权'));
      return tools(hit);
    });
    const host = await createFloorCombatHost({ ...args, signal: ctrl.signal });
    const step = input();
    await expect(host(step)).rejects.toThrow();
    expect(step.state.units.甲.hp).toBe(100);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('工具写入后出现上游错误，不写输入、不复发、不泄露响应正文，重试仍从原状态开始', async () => {
    fetcher
      .mockResolvedValueOnce(tools(hit))
      .mockResolvedValueOnce(new Response('敏感回显', { status: 503 }));
    const host = await createFloorCombatHost(options());
    const step = input();
    await expect(host(step)).rejects.toThrow(
      /^战斗请求失败（HTTP 503），请检查连接和模型的工具调用能力$/u,
    );
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(step.state.units.甲.hp).toBe(100);
    fetcher.mockResolvedValueOnce(tools(hit)).mockResolvedValueOnce(output());
    const result = await host(step);
    expect(result.state.units.甲.hp).toBe(83);
    expect(String(fetcher.mock.calls[2][1]?.body)).not.toContain('tool-private');
  });

  it('同一人的其他字段成功不抵消失败，批量更新失败必须补齐所有字段', async () => {
    const hp = { op: 'set', field: 'hp', value: '缺值' };
    const pos = { op: 'set', field: 'pos', value: 5 };
    const update = (...ops: unknown[]): [string, unknown] => [
      'combat_update_unit',
      { name: '甲', ops },
    ];
    fetcher
      .mockResolvedValueOnce(tools(update(hp)))
      .mockResolvedValueOnce(tools(update(pos)))
      .mockResolvedValueOnce(output())
      .mockResolvedValueOnce(tools(update(pos, hp)))
      .mockResolvedValueOnce(tools(hit))
      .mockResolvedValueOnce(output())
      .mockResolvedValueOnce(tools(update(pos, hp)))
      .mockResolvedValueOnce(tools(hit, update(pos)))
      .mockResolvedValueOnce(output());
    const host = await createFloorCombatHost(options());
    const step = input();
    await expect(host(step)).rejects.toThrow('未能写入完整战况');
    await expect(host(step)).rejects.toThrow('未能写入完整战况');
    const corrected = await host(step);
    expect(corrected.state.units.甲).toMatchObject({ hp: 83, pos: 5 });
    expect(step.state.units.甲.hp).toBe(100);
  });

  it('状态以名称区分，元信息逐项纠正，其他成功的写入不能掩盖失败', async () => {
    const status = (name: string, stacks: number): [string, unknown] => [
      'combat_add_status',
      { name: '甲', status: { name, stacks } },
    ];
    const invalidRange: [string, unknown] = ['combat_set_meta', { patch: { coordinateRange: -1 } }];
    fetcher
      .mockResolvedValueOnce(tools(status('灼伤', 0), status('眩晕', 1)))
      .mockResolvedValueOnce(output())
      .mockResolvedValueOnce(tools(invalidRange, note))
      .mockResolvedValueOnce(output())
      .mockResolvedValueOnce(tools(status('灼伤', 0), invalidRange))
      .mockResolvedValueOnce(
        tools(status('灼伤', 1), ['combat_set_meta', { patch: { coordinateRange: 10 } }]),
      )
      .mockResolvedValueOnce(output());
    const host = await createFloorCombatHost(options());
    const step = input();
    await expect(host(step)).rejects.toThrow('未能写入完整战况');
    await expect(host(step)).rejects.toThrow('未能写入完整战况');
    const corrected = await host(step);
    expect(corrected.state.units.甲.statusEffects).toContainEqual(
      expect.objectContaining({ name: '灼伤', stacks: 1 }),
    );
    expect(corrected.state.meta.coordinateRange).toBe(10);
  });

  it.each([undefined, temp.name])(
    '开场仅允许已选名单及指定临时对手 %s，不接纳额外援军',
    async (temporaryEnemy) => {
      fetcher
        .mockResolvedValueOnce(tools(temporaryEnemy ? spawn : note, reinforcement))
        .mockResolvedValueOnce(output());
      const host = await createFloorCombatHost(options());
      await expect(
        runBattleStep(
          input().data,
          { kind: 'start', setup: { allies: [], enemies: ['乙'], temporaryEnemy } },
          host,
        ),
      ).rejects.toThrow('开场名单');
    },
  );

  it('开场后仍可按行动增援，新单位加入本轮末尾', async () => {
    fetcher
      .mockResolvedValueOnce(tools(spawn, note))
      .mockResolvedValueOnce(output())
      .mockResolvedValueOnce(tools(reinforcement))
      .mockResolvedValueOnce(output());
    const host = await createFloorCombatHost(options());
    const { data } = input();
    const battle = await runBattleStep(
      data,
      { kind: 'start', setup: { allies: ['丙'], enemies: ['乙'], temporaryEnemy: temp.name } },
      host,
    );
    const order = battle.state.meta.actionOrder;
    expect([...order].sort()).toEqual(['甲', '丙', '乙', temp.name].sort());
    const next = await runBattleStep(
      { ...data, runtime: { kind: 'local', localAction: 'battle', battle } },
      battle.state.meta.pendingPlayerUnit ? { kind: 'act', text: '防守' } : { kind: 'resume' },
      host,
    );
    expect(next.state.meta.actionOrder).toEqual([...order, '援军']);
  });

  it('开场只接纳已有单位的位置和朝向，不能提前判胜、倒下或附加状态', async () => {
    const set = (field: string, value: unknown) => ({ op: 'set', field, value });
    const update = (...ops: unknown[]): [string, unknown] => [
      'combat_update_unit',
      { name: '乙', ops },
    ];
    fetcher
      .mockResolvedValueOnce(
        tools(
          ['combat_set_meta', { patch: { phase: 'ended', outcome: 'ally_win' } }],
          ['combat_write_summary', { summary: '胜利' }],
        ),
      )
      .mockResolvedValueOnce(output())
      .mockResolvedValueOnce(tools(update(set('alive', false))))
      .mockResolvedValueOnce(output())
      .mockResolvedValueOnce(tools(['combat_add_status', { name: '乙', status: { name: '眩晕' } }]))
      .mockResolvedValueOnce(output())
      .mockResolvedValueOnce(tools(update(set('pos', 3), set('facing', 'right'))))
      .mockResolvedValueOnce(output());
    const host = await createFloorCombatHost(options());
    const step = { ...input(), opening: true };
    for (let i = 0; i < 3; i++) await expect(host(step)).rejects.toThrow('开场提前结算');
    const result = await host(step);
    expect(result.state.meta.phase).toBe('active');
    expect(result.state.units.乙).toMatchObject({
      pos: 3,
      facing: 'right',
      alive: true,
      statusEffects: [],
    });
    expect(step.state.units.乙.facing).toBe('left');
  });

  it('拒绝纯文字裁决、开场即扣血、未修复的工具失败和截断回复', async () => {
    fetcher
      .mockResolvedValueOnce(output())
      .mockResolvedValueOnce(tools(hit))
      .mockResolvedValueOnce(output())
      .mockResolvedValueOnce(tools(['combat_remove_unit', { name: '甲' }], note))
      .mockResolvedValueOnce(output())
      .mockResolvedValueOnce(tools(hit))
      .mockResolvedValueOnce(output('不完整', 'length'));
    const host = await createFloorCombatHost(options());
    const step = input();
    await expect(host(step)).rejects.toThrow('没有使用战斗工具');
    await expect(host({ ...step, opening: true })).rejects.toThrow('开场提前结算');
    await expect(host(step)).rejects.toThrow('未能写入完整战况');
    await expect(host(step)).rejects.toThrow('未正常结束');
    expect(step.state.units.甲.hp).toBe(100);
  });
});
