/**
 * delivery-settlement.test.ts — 旧 Agent 路径 CTX-01 端到端与原子结算测试
 *
 * 使用脱敏测试数据（林远 / 银叶草 / 采药委托 / 药铺交收回执）覆盖全部四步验收：
 * 1. 已有物品显式正整数增量 add → characters.add.inventory → add_item（同名累加）；modify 绝不改数量；禁跨阶段双入库；
 * 2. 同交付保序重放（第 12 回合首建 8 株 → 第 14 回合 8+4=12 → 第 15 回合 +8 后 -20=0），缺入库时拒绝且不自动补差额；
 * 3. 关联扣货/奖励/回执/任务，收齐后再预演并原子提交；缺入库/奖励写失败/回执生成失败时零部分写入，独立变更不受影响；
 * 4. 结算失败约束摘要/归档/补建并保留已展示叙事待核提示；重试/刷新/回溯重放按 (saveId, sourceTurnKey, deliveryId) 绝不重复发奖。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearAllData,
  getCharacters,
  getDatabase,
  initializeDatabase,
  saveCharacter,
  saveSaveSlot,
} from '../../../src/core/persistence/database';
import { createStateManager } from '../../../src/core/state/state-manager';
import { getProfile, updateProfile } from '../../../src/core/state/save-profile';
import { getVar } from '../../../src/core/variables/var-resolver';
import {
  DELIVERY_PENDING_HINT_MARKER,
  DeliverySettlementCollector,
  appendDeliveryPendingVerificationHint,
  buildDeliveryBackfillConstraintPrompt,
  buildDeliverySettlementPlan,
  constrainLegacyMemoryByDeliverySettlement,
  constrainSummaryByDeliverySettlement,
  getDeliveryConflictsForTurn,
  isDeliveryAlreadySettled,
  rehearseAndVerifyDeliveryBundle,
  rehearseDeliveryBundle,
} from '../../../src/core/state/delivery-settlement';
import { AgentOrchestrator } from '../../../src/core/agents/agent-orchestrator';
import {
  createDefaultCharacterState,
  createDefaultQuest,
  type AgentConfig,
  type ApiEndpoint,
  type Pipeline,
  type SaveSlot,
  type StatePatch,
  type TurnDeliverySettlementReport,
} from '../../../src/core/types/types';
import type { ParsedStoryTurnSummary } from '../../../src/core/memory/story-turn-summary';
import { buildEntityGenPatches } from '../../../src/core/agents/entity-gen-agent';

const SAVE_ID = 'ctx01-delivery-save';

function makeSaveSlot(saveId: string): SaveSlot {
  const now = Date.now();
  return {
    id: saveId,
    slot: 1,
    name: '测试存档',
    createdAt: now,
    updatedAt: now,
    activeSnapshotId: null,
    metadata: {
      characterName: '林远',
      userName: '测试玩家',
      gameStartTime: '第1年1月1日 08:00',
      totalTurns: 12,
    },
  };
}

function makePlayer(overrides: Partial<ReturnType<typeof createDefaultCharacterState>> = {}) {
  return createDefaultCharacterState({
    id: 'player-1',
    saveId: SAVE_ID,
    name: '林远',
    type: 'player',
    hp: 100,
    maxHp: 100,
    money: 0,
    location: '青石镇-药铺',
    inventory: [],
    ...overrides,
  });
}

function makeEndpoint(): ApiEndpoint {
  return {
    id: 'ep-1',
    name: 'Mock',
    provider: 'deepseek',
    baseUrl: 'https://api.mock.local/v1',
    apiKey: 'sk-mock',
    defaultModel: 'mock-model',
    models: ['mock-model'],
    timeout: 30000,
  };
}

function makeConfig(agentId: string): AgentConfig {
  return {
    agentId,
    enabled: true,
    apiEndpointId: 'ep-1',
    model: 'mock-model',
    temperature: 0.2,
    maxTokens: 1024,
    topP: 1,
    frequencyPenalty: 0,
    presencePenalty: 0,
    retryOnFail: false,
    timeout: 30000,
    userId: `fp|test|${agentId}`,
    promptTemplate: { fixedSystem: 'sys', fixedExamples: '' },
  };
}

const THREE_STAGE_PIPELINE: Pipeline = {
  timeout: 30000,
  retryOnFail: false,
  requiredAgents: ['story'],
  stages: [
    { agents: ['story'], waitFor: [] },
    { agents: ['request_dispatcher'], waitFor: ['story'] },
    { agents: ['vars_update'], waitFor: ['story', 'request_dispatcher'] },
  ],
};

function mockSequentialResponses(outputs: string[]) {
  let idx = 0;
  return vi.fn().mockImplementation(async () => {
    const content = outputs[Math.min(idx++, outputs.length - 1)];
    return {
      ok: true,
      status: 200,
      headers: new Headers(),
      json: async () => ({
        choices: [{ message: { content } }],
        usage: { total_tokens: 50 },
      }),
      text: async () => JSON.stringify({ choices: [{ message: { content } }] }),
    };
  });
}

async function seedTurnState(herbs: number, money = 0) {
  await initializeDatabase();
  await clearAllData();
  await saveSaveSlot(makeSaveSlot(SAVE_ID));
  await saveCharacter(
    makePlayer({
      money,
      inventory:
        herbs > 0
          ? [
              {
                name: '银叶草',
                quantity: herbs,
                type: '材料',
                rarity: '普通',
                description: '带根新鲜银叶草',
              },
            ]
          : [],
    }),
  );
  const sm = createStateManager(SAVE_ID);
  await sm.commitDomainCommand([
    {
      op: 'update_quest',
      target: 'quests.采药委托',
      value: {
        ...createDefaultQuest(),
        name: '采药委托',
        status: '进行中',
        objective: '向青石药铺交付 20 株银叶草',
        reward: '350 金币与交收回执',
      },
      metadata: { source: 'test' },
    },
  ]);
}

beforeEach(async () => {
  vi.restoreAllMocks();
  await seedTurnState(8, 0);
});

it.each([
  ['少扣', 1, 'delivery-herb-15', ''],
  ['库存不足对照', 21, 'delivery-herb-15', ''],
  ['错绑奖励', 21, 'other', ''],
  ['漏发奖励', 20, 'delivery-herb-15', 'delta'],
  ['漏结任务', 20, 'delivery-herb-15', 'upsert'],
] as const)('review-交付异常应整笔回滚 %s', async (_label, quantity, paymentId, omit) => {
  await seedTurnState(12);
  const receivedReports: TurnDeliverySettlementReport[] = [];
  globalThis.fetch = mockSequentialResponses([
    '林远再采 8 株银叶草，携满 20 株交予药铺，收款 350 金币并取得交收回执。',
    `<json>{"delta_time": 40, "replace": [{"path": "天气", "value": "微雨"}]}</json>
<item_update_request target="银叶草" operation="add" quantity="8" owner="林远" deliveryId="delivery-herb-15">补采 8 株</item_update_request>
<item_update_request target="银叶草" operation="consume" quantity="20" owner="林远" deliveryId="delivery-herb-15">交付 20 株</item_update_request>
<char_update_request target="林远" deliveryId="delivery-herb-15">收到报酬 350 金币</char_update_request>
<entity_gen_request type="item" source="story" owner="林远" deliveryId="delivery-herb-15">药铺交收回执</entity_gen_request>
<quest_update_request operation="upsert" name="采药委托" deliveryId="delivery-herb-15">已完成</quest_update_request>`,
    `<json>{
  "characters": {
    "replace": [{"name": "林远", "path": "hp", "value": 92}],
    "delta": ${omit === 'delta' ? '[]' : `[{"name": "林远", "path": "money", "amount": 350, "deliveryId": "${paymentId}", "order": 3}]`},
    "add": [{"name": "林远", "path": "inventory", "value": {"name": "银叶草", "quantity": 8}, "deliveryId": "delivery-herb-15", "order": 1}]
  },
  "items": {
    "consume": [{"owner": "林远", "target": "银叶草", "quantity": ${quantity}, "deliveryId": "delivery-herb-15", "order": 2}]
  },
  "quests": {
    "upsert": ${omit === 'upsert' ? '[]' : `[{"name": "采药委托", "status": "已完成", "progress": "已交清 20 株并领款 350 金币", "deliveryId": "delivery-herb-15", "order": 4}]`}
  }
}</json>`,
  ]);

  const turn15Orch = new AgentOrchestrator(
    {
      pipeline: THREE_STAGE_PIPELINE,
      context: {
        userInput: '补采并交付',
        history: [],
        worldBooks: [],
        characters: await getCharacters(SAVE_ID),
        variables: {},
        plotEvents: [],
        memories: [],
        agentOutputs: new Map(),
      },
      agentConfigs: [
        makeConfig('story'),
        makeConfig('request_dispatcher'),
        makeConfig('vars_update'),
      ],
      endpoints: [makeEndpoint()],
      saveId: SAVE_ID,
      sourceTurnKey: 'turn-15',
    },
    {
      onEntityGenRequest: async (markers, _varsOut, ctx) => {
        const collector = ctx.deliverySettlementCollector!;
        const { byDelivery } = collector.splitEntityGenMarkersForDelivery(markers);
        for (const [deliveryId] of byDelivery) {
          const staging = collector.createStagingStateManager(deliveryId);
          // 暂存回执补丁，验证此时尚未落库
          await staging.commitDomainCommand(
            buildEntityGenPatches(
              {
                skills: [],
                equipment: [],
                inventory: [
                  {
                    name: '药铺交收回执',
                    quantity: 1,
                    type: '任务物品',
                    rarity: '普通',
                    description: '载明验收 20 株银叶草并付清 350 金币',
                  },
                ],
                statuses: [],
              },
              '林远',
            ),
          );
          // 侧链运行结束但 Stage 3 尚未结算时，库里绝不可提前出现回执
          const midChars = await getCharacters(SAVE_ID);
          expect(midChars[0].inventory.some((i) => i.name === '药铺交收回执')).toBe(false);
        }
      },
      onDeliverySettlement: (report) => {
        receivedReports.push(report);
      },
    },
  );

  const turn15Run = await turn15Orch.run();

  const hero = (await getCharacters(SAVE_ID))[0];
  expect({
    money: hero.money,
    qty: hero.inventory.find((i) => i.name === '银叶草')?.quantity ?? 0,
    receipt: hero.inventory.some((i) => i.name === '药铺交收回执'),
    quest: (await getProfile(SAVE_ID)).quests['采药委托'].status,
  }).toEqual({ money: 0, qty: 12, receipt: false, quest: '进行中' });
  expect(turn15Run.deliverySettlement?.hasFailures).toBe(true);
});

const extraDeliveryCases = [
  '报酬覆盖为零',
  '报酬覆盖为双倍',
  '回执描述',
  '回执显式名称',
  '回执重复',
  '描述原名',
  '先覆盖再发奖',
  '回执显式超量',
];
const deliverySettlementCases = [
  '正常交付',
  '重复写任务',
  '错误回执',
  '少扣无标记',
  '重复发奖',
  '错额',
  ...extraDeliveryCases,
];
it.each(deliverySettlementCases)(
  'recheck-交付 %s（按交付声明核对持久化余额、物品及任务状态）',
  async (variant) => {
    await seedTurnState(12);
    const receivedReports: TurnDeliverySettlementReport[] = [];
    const responses = [
      '林远再采 8 株银叶草，携满 20 株交予药铺，收款 350 金币并取得交收回执。',
      `<json>{"delta_time": 40, "replace": [{"path": "天气", "value": "微雨"}]}</json>
<item_update_request target="银叶草" operation="add" quantity="8" owner="林远" deliveryId="delivery-herb-15">补采 8 株</item_update_request>
<item_update_request target="银叶草" operation="consume" quantity="20" owner="林远" deliveryId="delivery-herb-15">交付 20 株</item_update_request>
<char_update_request target="林远" deliveryId="delivery-herb-15">收到报酬 350 金币</char_update_request>
<entity_gen_request type="item" source="story" owner="林远" deliveryId="delivery-herb-15">药铺交收回执</entity_gen_request>
<quest_update_request operation="upsert" name="采药委托" deliveryId="delivery-herb-15">已完成</quest_update_request>`,
      `<json>{
  "characters": {
    "replace": [{"name": "林远", "path": "hp", "value": 92}],
    "delta": [{"name": "林远", "path": "money", "amount": 350, "deliveryId": "delivery-herb-15", "order": 3}],
    "add": [{"name": "林远", "path": "inventory", "value": {"name": "银叶草", "quantity": 8}, "deliveryId": "delivery-herb-15", "order": 1}]
  },
  "items": {
    "consume": [{"owner": "林远", "target": "银叶草", "quantity": 20, "deliveryId": "delivery-herb-15", "order": 2}]
  },
  "quests": {
    "upsert": [{"name": "采药委托", "status": "已完成", "progress": "已交清 20 株并领款 350 金币", "deliveryId": "delivery-herb-15", "order": 4}]
  }
}</json>`,
    ];
    const data = JSON.parse(responses[2].slice(6, -7));
    if (variant === '重复写任务')
      data.quests.upsert.push({
        ...data.quests.upsert[0],
        status: '进行中',
        progress: '等待交货',
        order: 5,
      });
    if (variant === '重复发奖')
      data.characters.delta.push({ ...data.characters.delta[0], order: 5 });
    if (variant === '报酬覆盖为零' || variant === '报酬覆盖为双倍' || variant === '先覆盖再发奖') {
      data.characters.replace.push({
        name: '林远',
        path: 'money',
        value: variant === '报酬覆盖为双倍' ? 700 : 0,
        deliveryId: 'delivery-herb-15',
        order: variant === '先覆盖再发奖' ? 1 : 6,
      });
    }
    if (['回执描述', '回执显式名称', '描述原名', '回执重复', '回执显式超量'].includes(variant)) {
      responses[1] = responses[1].replace(
        '>药铺交收回执</entity_gen_request>',
        '>药铺掌柜签发的交收回执（任务物品），凭此领取报酬。</entity_gen_request>',
      );
      if (!['回执描述', '描述原名'].includes(variant))
        responses[1] = responses[1].replace(
          '<entity_gen_request type="item"',
          '<entity_gen_request type="item" name="药铺交收回执" quantity="1"',
        );
    }
    if (variant === '错额') data.characters.delta[0].amount = 349;
    if (variant === '少扣无标记') {
      responses[1] = responses[1].split(' deliveryId="delivery-herb-15"').join('');
      data.items.consume[0].quantity = 1;
      responses[2] = JSON.stringify(data).split(',"deliveryId":"delivery-herb-15"').join('');
    } else responses[2] = JSON.stringify(data);
    responses[2] = '<json>' + responses[2] + '</json>';
    globalThis.fetch = mockSequentialResponses(responses);
    const turn15Orch = new AgentOrchestrator(
      {
        pipeline: THREE_STAGE_PIPELINE,
        context: {
          userInput: '补采并交付',
          history: [],
          worldBooks: [],
          characters: await getCharacters(SAVE_ID),
          variables: {},
          plotEvents: [],
          memories: [],
          agentOutputs: new Map(),
        },
        agentConfigs: [
          makeConfig('story'),
          makeConfig('request_dispatcher'),
          makeConfig('vars_update'),
        ],
        endpoints: [makeEndpoint()],
        saveId: SAVE_ID,
        sourceTurnKey: 'turn-15',
      },
      {
        onEntityGenRequest: async (markers, _varsOut, ctx) => {
          const collector = ctx.deliverySettlementCollector!;
          const { byDelivery } = collector.splitEntityGenMarkersForDelivery(markers);
          for (const [deliveryId] of byDelivery) {
            const staging = collector.createStagingStateManager(deliveryId);
            // 暂存回执补丁，验证此时尚未落库
            await staging.commitDomainCommand(
              buildEntityGenPatches(
                {
                  skills: [],
                  equipment: [],
                  inventory: [
                    {
                      name:
                        variant === '错误回执'
                          ? '破旧木碗'
                          : variant === '描述原名'
                            ? '药铺掌柜签发的交收回执'
                            : '药铺交收回执',
                      quantity: variant === '回执显式超量' ? 2 : 1,
                      type: '任务物品',
                      rarity: '普通',
                      description:
                        variant === '错误回执' ? '普通餐具' : '载明验收 20 株银叶草并付清 350 金币',
                    },
                    ...(variant === '回执重复'
                      ? [
                          {
                            name: '药铺交收回执',
                            quantity: 1,
                            type: '任务物品' as const,
                            rarity: '普通' as const,
                            description: '载明验收 20 株银叶草并付清 350 金币',
                          },
                        ]
                      : []),
                  ],
                  statuses: [],
                },
                '林远',
              ),
            );
            // 侧链运行结束但 Stage 3 尚未结算时，库里绝不可提前出现回执
            const midChars = await getCharacters(SAVE_ID);
            expect(midChars[0].inventory.some((i) => i.name === '药铺交收回执')).toBe(false);
          }
        },
        onDeliverySettlement: (report) => {
          receivedReports.push(report);
        },
      },
    );

    const turn15Run = await turn15Orch.run();

    const hero = (await getCharacters(SAVE_ID))[0];

    const state = {
      money: hero.money,
      inventory: hero.inventory.map((i) => [i.name, i.quantity]),
      task: (await getProfile(SAVE_ID)).quests['采药委托'].status,
      settlement: turn15Run.deliverySettlement?.outcomes.map((x) => x.status),
    };
    if (['正常交付', '回执描述', '回执显式名称', '描述原名', '先覆盖再发奖'].includes(variant))
      expect(state, JSON.stringify({ variant, ...state })).toMatchObject({
        money: 350,
        task: '已完成',
        inventory: [[variant === '描述原名' ? '药铺掌柜签发的交收回执' : '药铺交收回执', 1]],
      });
    else
      expect(state, JSON.stringify({ variant, ...state })).toMatchObject({
        money: 0,
        task: '进行中',
        inventory: [['银叶草', 12]],
      });
  },
);

it.each([false, true])(
  'round4-两笔交付各自核对本笔开始时的余额，第二笔覆写 %s',
  async (replace) => {
    await seedTurnState(20, 100);
    const a = 'order-a',
      b = 'order-b';
    const changes = {
      characters: {
        replace: replace
          ? [{ name: '林远', path: 'money', value: 100, deliveryId: b, order: 1 }]
          : [],
        delta: [
          { name: '林远', path: 'money', amount: 350, deliveryId: a, order: 3 },
          { name: '林远', path: 'money', amount: 50, deliveryId: b, order: 3 },
        ],
      },
      items: {
        consume: [a, b].map((deliveryId) => ({
          owner: '林远',
          target: '银叶草',
          quantity: 10,
          deliveryId,
          order: 2,
        })),
      },
    };
    globalThis.fetch = mockSequentialResponses([
      '林远分两笔各交付10株银叶草，分别收到350和50金币。',
      [
        '<json>{"delta_time":30}</json>',
        '<item_update_request target="银叶草" operation="consume" quantity="10" owner="林远" deliveryId="order-a">交付 10 株</item_update_request>',
        '<char_update_request target="林远" deliveryId="order-a">收到报酬 350 金币</char_update_request>',
        '<item_update_request target="银叶草" operation="consume" quantity="10" owner="林远" deliveryId="order-b">交付 10 株</item_update_request>',
        '<char_update_request target="林远" deliveryId="order-b">收到报酬 50 金币</char_update_request>',
      ].join('\n'),
      '<json>' + JSON.stringify(changes) + '</json>',
    ]);
    const orch = new AgentOrchestrator({
      pipeline: THREE_STAGE_PIPELINE,
      context: {
        userInput: '分两笔各交付10株银叶草',
        history: [],
        worldBooks: [],
        characters: await getCharacters(SAVE_ID),
        variables: {},
        plotEvents: [],
        memories: [],
        agentOutputs: new Map(),
      },
      agentConfigs: ['story', 'request_dispatcher', 'vars_update'].map(makeConfig),
      endpoints: [makeEndpoint()],
      saveId: SAVE_ID,
      sourceTurnKey: 'two-orders',
    });
    const run = await orch.run();
    const hero = (await getCharacters(SAVE_ID))[0];
    const actual = {
      money: hero.money,
      herbs: hero.inventory.find((i) => i.name === '银叶草')?.quantity ?? 0,
      orders: run.deliverySettlement?.outcomes.map((x) => [x.deliveryId, x.status]),
    };
    expect(actual, JSON.stringify(actual)).toEqual(
      replace
        ? {
            money: 450,
            herbs: 10,
            orders: [
              [a, 'committed'],
              [b, 'failed'],
            ],
          }
        : {
            money: 500,
            herbs: 0,
            orders: [
              [a, 'committed'],
              [b, 'committed'],
            ],
          },
    );
  },
);

it.each(['首笔少扣', '次笔少扣', '正常'])(
  'round5-反序补丁下两笔结算独立且保留额外收入 %s',
  async (variant) => {
    await seedTurnState(20, 100);
    const a = 'order-a',
      b = 'order-b';
    const changes = {
      characters: {
        delta: [
          { name: '林远', path: 'money', amount: 350, deliveryId: a, order: 3 },
          { name: '林远', path: 'money', amount: 50, deliveryId: b, order: 3 },
          { name: '林远', path: 'money', amount: 25 },
        ].reverse(),
      },
      items: {
        consume: [b, a].map((deliveryId) => ({
          owner: '林远',
          target: '银叶草',
          quantity: (deliveryId === a ? variant === '首笔少扣' : variant === '次笔少扣') ? 1 : 10,
          deliveryId,
          order: 2,
        })),
      },
    };
    globalThis.fetch = mockSequentialResponses([
      '林远分两笔各交付10株银叶草，分别收到350和50金币，另售废铜收入25金币。',
      [
        '<json>{"delta_time":30}</json>',
        '<item_update_request target="银叶草" operation="consume" quantity="10" owner="林远" deliveryId="order-a">交付 10 株</item_update_request>',
        '<char_update_request target="林远" deliveryId="order-a">收到报酬 350 金币</char_update_request>',
        '<item_update_request target="银叶草" operation="consume" quantity="10" owner="林远" deliveryId="order-b">交付 10 株</item_update_request>',
        '<char_update_request target="林远" deliveryId="order-b">收到报酬 50 金币</char_update_request>',
      ].join('\n'),
      '<json>' + JSON.stringify(changes) + '</json>',
    ]);
    const orch = new AgentOrchestrator({
      pipeline: THREE_STAGE_PIPELINE,
      context: {
        userInput: '分两笔各交付10株银叶草',
        history: [],
        worldBooks: [],
        characters: await getCharacters(SAVE_ID),
        variables: {},
        plotEvents: [],
        memories: [],
        agentOutputs: new Map(),
      },
      agentConfigs: ['story', 'request_dispatcher', 'vars_update'].map(makeConfig),
      endpoints: [makeEndpoint()],
      saveId: SAVE_ID,
      sourceTurnKey: 'two-orders',
    });
    const run = await orch.run();
    const hero = (await getCharacters(SAVE_ID))[0];
    const actual = {
      money: hero.money,
      herbs: hero.inventory.find((i) => i.name === '银叶草')?.quantity ?? 0,
      orders: run.deliverySettlement?.outcomes.map((x) => [x.deliveryId, x.status]),
    };
    const expected = {
      money: 125 + (variant === '首笔少扣' ? 0 : 350) + (variant === '次笔少扣' ? 0 : 50),
      herbs: variant === '正常' ? 0 : 10,
      orders: [
        [a, variant === '首笔少扣' ? 'failed' : 'committed'],
        [b, variant === '次笔少扣' ? 'failed' : 'committed'],
      ],
    };
    expect(actual, JSON.stringify(actual)).toEqual(expected);
  },
);

describe('CTX-01: 第 12 → 14 → 15 回合完整路径与防双入库', () => {
  it('第 12 回合首建 8 株 → 第 14 回合 add 4（modify 不改数）= 12 株 → 第 15 回合先 +8 后 -20 = 0 株 + 350 金币 + 回执 + 任务完成', async () => {
    // 1. 第 12 回合：从空背包经 entity_gen 首次入库 8 株
    await seedTurnState(0, 0);
    const sm = createStateManager(SAVE_ID);
    const turn12Patches = buildEntityGenPatches(
      {
        skills: [],
        equipment: [],
        inventory: [
          {
            name: '银叶草',
            quantity: 8,
            type: '材料',
            rarity: '普通',
            description: '首次采得 8 株银叶草',
          },
        ],
        statuses: [],
      },
      '林远',
    );
    await sm.commitDomainCommand(turn12Patches);
    expect((await getCharacters(SAVE_ID))[0].inventory).toMatchObject([
      { name: '银叶草', quantity: 8 },
    ]);

    // 2. 第 14 回合：续采 4 株（operation="add" → characters.add.inventory → add_item）+ modify 仅改描述
    globalThis.fetch = mockSequentialResponses([
      '林远又在石坎旁采得 4 株银叶草，并用粗布包妥。',
      `<json>{"delta_time": 30}</json>
<item_update_request target="银叶草" operation="add" quantity="4" owner="林远">石坎旁续采 4 株</item_update_request>
<item_update_request target="银叶草" operation="modify" owner="林远">改写保存描述</item_update_request>`,
      `<json>{
  "characters": {
    "add": [{"name": "林远", "path": "inventory", "value": {"name": "银叶草", "quantity": 4}}]
  },
  "items": {
    "modify": [{"owner": "林远", "target": "银叶草", "changes": {"description": "前后共十二株，粗布包扎完好"}}]
  }
}</json>`,
    ]);
    const turn14Orch = new AgentOrchestrator({
      pipeline: THREE_STAGE_PIPELINE,
      context: {
        userInput: '继续采药',
        history: [],
        worldBooks: [],
        characters: await getCharacters(SAVE_ID),
        variables: {},
        plotEvents: [],
        memories: [],
        agentOutputs: new Map(),
      },
      agentConfigs: [
        makeConfig('story'),
        makeConfig('request_dispatcher'),
        makeConfig('vars_update'),
      ],
      endpoints: [makeEndpoint()],
      saveId: SAVE_ID,
      sourceTurnKey: 'turn-14',
    });
    const turn14Run = await turn14Orch.run();
    expect(turn14Run.status).toBe('completed');
    const after14 = (await getCharacters(SAVE_ID))[0].inventory.find((i) => i.name === '银叶草');
    expect(after14?.quantity).toBe(12);
    expect(after14?.description).toContain('粗布包扎完好');

    // 3. 第 15 回合：同回合先 +8 再 -20，领 350 金币、暂存 entity_gen 回执、结单，且携带无关变更（天气/HP）
    const receivedReports: TurnDeliverySettlementReport[] = [];
    globalThis.fetch = mockSequentialResponses([
      '林远再采 8 株银叶草，携满 20 株交予药铺，收款 350 金币并取得交收回执。',
      `<json>{"delta_time": 40, "replace": [{"path": "天气", "value": "微雨"}]}</json>
<item_update_request target="银叶草" operation="add" quantity="8" owner="林远" deliveryId="delivery-herb-15">补采 8 株</item_update_request>
<item_update_request target="银叶草" operation="consume" quantity="20" owner="林远" deliveryId="delivery-herb-15">交付 20 株</item_update_request>
<char_update_request target="林远" deliveryId="delivery-herb-15">收到报酬 350 金币</char_update_request>
<entity_gen_request type="item" source="story" owner="林远" deliveryId="delivery-herb-15">药铺交收回执</entity_gen_request>
<quest_update_request operation="upsert" name="采药委托" deliveryId="delivery-herb-15">已完成</quest_update_request>`,
      `<json>{
  "characters": {
    "replace": [{"name": "林远", "path": "hp", "value": 92}],
    "delta": [{"name": "林远", "path": "money", "amount": 350, "deliveryId": "delivery-herb-15", "order": 3}],
    "add": [{"name": "林远", "path": "inventory", "value": {"name": "银叶草", "quantity": 8}, "deliveryId": "delivery-herb-15", "order": 1}]
  },
  "items": {
    "consume": [{"owner": "林远", "target": "银叶草", "quantity": 20, "deliveryId": "delivery-herb-15", "order": 2}]
  },
  "quests": {
    "upsert": [{"name": "采药委托", "status": "已完成", "progress": "已交清 20 株并领款 350 金币", "deliveryId": "delivery-herb-15", "order": 4}]
  }
}</json>`,
    ]);

    const turn15Orch = new AgentOrchestrator(
      {
        pipeline: THREE_STAGE_PIPELINE,
        context: {
          userInput: '补采并交付',
          history: [],
          worldBooks: [],
          characters: await getCharacters(SAVE_ID),
          variables: {},
          plotEvents: [],
          memories: [],
          agentOutputs: new Map(),
        },
        agentConfigs: [
          makeConfig('story'),
          makeConfig('request_dispatcher'),
          makeConfig('vars_update'),
        ],
        endpoints: [makeEndpoint()],
        saveId: SAVE_ID,
        sourceTurnKey: 'turn-15',
      },
      {
        onEntityGenRequest: async (markers, _varsOut, ctx) => {
          const collector = ctx.deliverySettlementCollector!;
          const { byDelivery } = collector.splitEntityGenMarkersForDelivery(markers);
          for (const [deliveryId] of byDelivery) {
            const staging = collector.createStagingStateManager(deliveryId);
            // 暂存回执补丁，验证此时尚未落库
            await staging.commitDomainCommand(
              buildEntityGenPatches(
                {
                  skills: [],
                  equipment: [],
                  inventory: [
                    {
                      name: '药铺交收回执',
                      quantity: 1,
                      type: '任务物品',
                      rarity: '普通',
                      description: '载明验收 20 株银叶草并付清 350 金币',
                    },
                  ],
                  statuses: [],
                },
                '林远',
              ),
            );
            // 侧链运行结束但 Stage 3 尚未结算时，库里绝不可提前出现回执
            const midChars = await getCharacters(SAVE_ID);
            expect(midChars[0].inventory.some((i) => i.name === '药铺交收回执')).toBe(false);
          }
        },
        onDeliverySettlement: (report) => {
          receivedReports.push(report);
        },
      },
    );

    const turn15Run = await turn15Orch.run();
    expect(turn15Run.status).toBe('completed');
    expect(receivedReports[0]?.hasFailures).toBe(false);
    expect(turn15Run.deliverySettlement?.outcomes).toHaveLength(1);
    expect(turn15Run.deliverySettlement?.outcomes[0].status).toBe('committed');

    const finalPlayer = (await getCharacters(SAVE_ID))[0];
    expect(finalPlayer.inventory.find((i) => i.name === '银叶草')).toBeUndefined();
    expect(finalPlayer.inventory.find((i) => i.name === '药铺交收回执')?.quantity).toBe(1);
    expect(finalPlayer.money).toBe(350);
    expect(finalPlayer.hp).toBe(92);

    const finalProfile = await getProfile(SAVE_ID);
    expect(finalProfile.quests['采药委托']?.status).toBe('已完成');
    expect(getVar(finalProfile.variables, '天气')).toBe('微雨');
    expect(isDeliveryAlreadySettled(finalProfile, SAVE_ID, 'turn-15', 'delivery-herb-15')).toBe(
      true,
    );
  });

  it('禁止跨阶段双重入库：已有物品仅保留 vars_update 累加，新物品仅保留 entity_gen', () => {
    const player = makePlayer({
      inventory: [{ name: '银叶草', quantity: 8, type: '材料' }],
    });
    const collector = new DeliverySettlementCollector(SAVE_ID, 'turn-dup');
    collector.stageEntityPatches('d1', [
      {
        op: 'add_item',
        target: 'characters.林远',
        value: { name: '银叶草', quantity: 4 },
        metadata: { source: 'entity_gen', deliveryId: 'd1' },
      },
      {
        op: 'add_item',
        target: 'characters.林远',
        value: { name: '新回执', quantity: 1 },
        metadata: { source: 'entity_gen', deliveryId: 'd1' },
      },
    ]);
    const plan = buildDeliverySettlementPlan({
      collector,
      varsPatches: [
        {
          op: 'add_item',
          target: 'characters.林远',
          value: { name: '银叶草', quantity: 4 },
          metadata: { source: 'vars_update', deliveryId: 'd1' },
        },
        {
          op: 'add_item',
          target: 'characters.林远',
          value: { name: '新回执', quantity: 1 },
          metadata: { source: 'vars_update', deliveryId: 'd1' },
        },
      ],
      currentCharacters: [player],
    });
    expect(plan.bundles).toHaveLength(1);
    const herbAdds = plan.bundles[0].patches.filter(
      (p) => p.op === 'add_item' && p.value?.name === '银叶草',
    );
    const receiptAdds = plan.bundles[0].patches.filter(
      (p) => p.op === 'add_item' && p.value?.name === '新回执',
    );
    expect(herbAdds).toHaveLength(1);
    expect(herbAdds[0].metadata?.source).toBe('vars_update');
    expect(receiptAdds).toHaveLength(1);
    expect(receiptAdds[0].metadata?.source).toBe('entity_gen');
    expect(plan.warnings).toHaveLength(2);
  });
});

describe('CTX-01: 冲突回滚、零部分写入与独立变更隔离', () => {
  it('缺少入库增量时报告库存不足冲突、不自动补差额、整笔交付零写入，独立变更仍正常落库', async () => {
    // 初始仅 8 株，第 15 回合漏掉 +8 直接扣 20
    const reports: TurnDeliverySettlementReport[] = [];
    globalThis.fetch = mockSequentialResponses([
      '林远交付 20 株银叶草并收到 350 金币与交收回执。',
      `<json>{"delta_time": 20, "replace": [{"path": "天气", "value": "多云"}]}</json>
<item_update_request target="银叶草" operation="consume" quantity="20" owner="林远" deliveryId="delivery-missing-add">交付 20 株</item_update_request>
<char_update_request target="林远" deliveryId="delivery-missing-add">收款 350 金币</char_update_request>
<entity_gen_request type="item" source="story" owner="林远" deliveryId="delivery-missing-add">药铺交收回执</entity_gen_request>
<quest_update_request operation="upsert" name="采药委托" deliveryId="delivery-missing-add">已完成</quest_update_request>`,
      `<json>{
  "characters": {
    "replace": [{"name": "林远", "path": "hp", "value": 88}],
    "delta": [{"name": "林远", "path": "money", "amount": 350, "deliveryId": "delivery-missing-add"}]
  },
  "items": {
    "consume": [{"owner": "林远", "target": "银叶草", "quantity": 20, "deliveryId": "delivery-missing-add"}]
  },
  "quests": {
    "upsert": [{"name": "采药委托", "status": "已完成", "deliveryId": "delivery-missing-add"}]
  }
}</json>`,
    ]);

    const orch = new AgentOrchestrator(
      {
        pipeline: THREE_STAGE_PIPELINE,
        context: {
          userInput: '交付草药',
          history: [],
          worldBooks: [],
          characters: await getCharacters(SAVE_ID),
          variables: {},
          plotEvents: [],
          memories: [],
          agentOutputs: new Map(),
        },
        agentConfigs: [
          makeConfig('story'),
          makeConfig('request_dispatcher'),
          makeConfig('vars_update'),
        ],
        endpoints: [makeEndpoint()],
        saveId: SAVE_ID,
        sourceTurnKey: 'turn-15-deficit',
      },
      {
        onEntityGenRequest: async (markers, _out, ctx) => {
          const collector = ctx.deliverySettlementCollector!;
          const { byDelivery } = collector.splitEntityGenMarkersForDelivery(markers);
          for (const [dId] of byDelivery) {
            await collector.createStagingStateManager(dId).commitDomainCommand([
              {
                op: 'add_item',
                target: 'characters.林远',
                value: { name: '药铺交收回执', quantity: 1, type: '任务物品' },
                metadata: { source: 'entity_gen' },
              },
            ]);
          }
        },
        onDeliverySettlement: (r) => {
          reports.push(r);
        },
      },
    );

    await orch.run();
    expect(reports[0]?.hasFailures).toBe(true);
    expect(reports[0]?.failedDeliveries[0].errors[0]).toContain('库存不足');
    expect(reports[0]?.conflictBanner).toContain(DELIVERY_PENDING_HINT_MARKER);

    // 整笔交付零部分写入
    const player = (await getCharacters(SAVE_ID))[0];
    expect(player.inventory.find((i) => i.name === '银叶草')?.quantity).toBe(8);
    expect(player.inventory.find((i) => i.name === '药铺交收回执')).toBeUndefined();
    expect(player.money).toBe(0);
    // 独立变更正常落库
    expect(player.hp).toBe(88);

    const profile = await getProfile(SAVE_ID);
    expect(profile.quests['采药委托']?.status).toBe('进行中');
    expect(getVar(profile.variables, '天气')).toBe('多云');
    expect(
      isDeliveryAlreadySettled(profile, SAVE_ID, 'turn-15-deficit', 'delivery-missing-add'),
    ).toBe(false);
    // 冲突已记入 profile，供后续摘要补建约束
    const conflicts = getDeliveryConflictsForTurn(profile, 'turn-15-deficit');
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0].questNames).toContain('采药委托');
  });

  it('回执生成失败时整笔交付回滚（即使库存足够 20 株也不扣货、不发钱、不结单），独立变更不受影响', async () => {
    await seedTurnState(20, 0);
    const reports: TurnDeliverySettlementReport[] = [];
    globalThis.fetch = mockSequentialResponses([
      '交付 20 株银叶草，收款 350 金币并领取回执。',
      `<json>{"delta_time": 15, "replace": [{"path": "天气", "value": "阴"}]}</json>
<item_update_request target="银叶草" operation="consume" quantity="20" owner="林远" deliveryId="delivery-receipt-fail">交付 20 株</item_update_request>
<char_update_request target="林远" deliveryId="delivery-receipt-fail">收款 350 金币</char_update_request>
<entity_gen_request type="item" source="story" owner="林远" deliveryId="delivery-receipt-fail">药铺交收回执</entity_gen_request>
<quest_update_request operation="upsert" name="采药委托" deliveryId="delivery-receipt-fail">已完成</quest_update_request>`,
      `<json>{
  "characters": {
    "replace": [{"name": "林远", "path": "hp", "value": 95}],
    "delta": [{"name": "林远", "path": "money", "amount": 350, "deliveryId": "delivery-receipt-fail"}]
  },
  "items": {
    "consume": [{"owner": "林远", "target": "银叶草", "quantity": 20, "deliveryId": "delivery-receipt-fail"}]
  },
  "quests": {
    "upsert": [{"name": "采药委托", "status": "已完成", "deliveryId": "delivery-receipt-fail"}]
  }
}</json>`,
    ]);

    const orch = new AgentOrchestrator(
      {
        pipeline: THREE_STAGE_PIPELINE,
        context: {
          userInput: '交付草药',
          history: [],
          worldBooks: [],
          characters: await getCharacters(SAVE_ID),
          variables: {},
          plotEvents: [],
          memories: [],
          agentOutputs: new Map(),
        },
        agentConfigs: [
          makeConfig('story'),
          makeConfig('request_dispatcher'),
          makeConfig('vars_update'),
        ],
        endpoints: [makeEndpoint()],
        saveId: SAVE_ID,
        sourceTurnKey: 'turn-15-receipt-fail',
      },
      {
        onEntityGenRequest: async () => {
          throw new Error('上游模型超时');
        },
        onDeliverySettlement: (r) => {
          reports.push(r);
        },
      },
    );

    await orch.run();
    expect(reports[0]?.hasFailures).toBe(true);
    expect(reports[0]?.failedDeliveries[0].errors.join('；')).toContain('回执');

    const player = (await getCharacters(SAVE_ID))[0];
    expect(player.inventory.find((i) => i.name === '银叶草')?.quantity).toBe(20);
    expect(player.money).toBe(0);
    expect(player.hp).toBe(95);
    const profile = await getProfile(SAVE_ID);
    expect(profile.quests['采药委托']?.status).toBe('进行中');
    expect(getVar(profile.variables, '天气')).toBe('阴');
  });

  it('未显式标注 deliveryId 时，同回合扣货 + 发奖 + 结单也会自动绑定为原子交付并在缺货时整体回滚', async () => {
    await seedTurnState(8, 0);
    const reports: TurnDeliverySettlementReport[] = [];
    globalThis.fetch = mockSequentialResponses([
      '交付 20 株银叶草并收款 350 金币。',
      `<json>{"delta_time": 10}</json>
<item_update_request target="银叶草" operation="consume" quantity="20" owner="林远">交付 20 株</item_update_request>
<char_update_request target="林远">收款 350 金币</char_update_request>
<quest_update_request operation="upsert" name="采药委托">已完成</quest_update_request>`,
      `<json>{
  "characters": {
    "replace": [{"name": "林远", "path": "hp", "value": 91}],
    "delta": [{"name": "林远", "path": "money", "amount": 350}]
  },
  "items": {
    "consume": [{"owner": "林远", "target": "银叶草", "quantity": 20}]
  },
  "quests": {
    "upsert": [{"name": "采药委托", "status": "已完成"}]
  }
}</json>`,
    ]);

    const orch = new AgentOrchestrator(
      {
        pipeline: THREE_STAGE_PIPELINE,
        context: {
          userInput: '交付',
          history: [],
          worldBooks: [],
          characters: await getCharacters(SAVE_ID),
          variables: {},
          plotEvents: [],
          memories: [],
          agentOutputs: new Map(),
        },
        agentConfigs: [
          makeConfig('story'),
          makeConfig('request_dispatcher'),
          makeConfig('vars_update'),
        ],
        endpoints: [makeEndpoint()],
        saveId: SAVE_ID,
        sourceTurnKey: 'turn-15-implicit',
      },
      {
        onDeliverySettlement: (r) => {
          reports.push(r);
        },
      },
    );

    await orch.run();
    expect(reports[0]?.hasFailures).toBe(true);
    const player = (await getCharacters(SAVE_ID))[0];
    expect(player.inventory.find((i) => i.name === '银叶草')?.quantity).toBe(8);
    expect(player.money).toBe(0);
    expect(player.hp).toBe(91);
    const profile = await getProfile(SAVE_ID);
    expect(profile.quests['采药委托']?.status).toBe('进行中');
  });

  it('奖励写入阶段发生落库异常时，整笔交付按事务语义全部回滚（无部分写入）', async () => {
    await seedTurnState(20, 0);
    const sm = createStateManager(SAVE_ID);
    const spy = vi
      .spyOn(getDatabase().characters, 'bulkPut')
      .mockRejectedValueOnce(new Error('disk write failed'));
    let outcome;
    try {
      outcome = await sm.commitDeliverySettlement({
        sourceTurnKey: 'turn-15-db-fail',
        deliveryId: 'delivery-db-fail',
        questNames: ['采药委托'],
        itemNames: ['银叶草'],
        receiptNames: ['药铺交收回执'],
        patches: [
          {
            op: 'remove_item',
            target: 'characters.林远',
            value: { name: '银叶草', quantity: 20 },
            metadata: { source: 'vars_update' },
          },
          {
            op: 'update_character',
            target: 'characters.林远',
            value: { money: 350 },
            metadata: { source: 'vars_update', delta: true },
          },
          {
            op: 'add_item',
            target: 'characters.林远',
            value: { name: '药铺交收回执', quantity: 1, type: '任务物品' },
            metadata: { source: 'entity_gen' },
          },
          {
            op: 'update_quest',
            target: 'quests.采药委托',
            value: { name: '采药委托', status: '已完成' },
            metadata: { source: 'vars_update' },
          },
        ],
      });
    } finally {
      spy.mockRestore();
    }

    expect(outcome.status).toBe('failed');
    expect(outcome.errors[0]).toContain('disk write failed');
    const player = (await getCharacters(SAVE_ID))[0];
    expect(player.inventory.find((i) => i.name === '银叶草')?.quantity).toBe(20);
    expect(player.inventory.find((i) => i.name === '药铺交收回执')).toBeUndefined();
    expect(player.money).toBe(0);
    const profile = await getProfile(SAVE_ID);
    expect(profile.quests['采药委托']?.status).toBe('进行中');
    expect(isDeliveryAlreadySettled(profile, SAVE_ID, 'turn-15-db-fail', 'delivery-db-fail')).toBe(
      false,
    );
  });

  it('调度器声明了必需扣货但 vars_update 漏掉扣货时拒绝整笔交付', () => {
    const player = makePlayer({
      inventory: [{ name: '银叶草', quantity: 20, type: '材料' }],
    });
    const collector = new DeliverySettlementCollector(SAVE_ID, 'turn-omit');
    collector.recordDispatcherDeclarations({
      itemUpdateMarkers: [
        {
          type: 'item_update_request',
          rawContent: '',
          position: 0,
          bodyText: '交付 20 株',
          attributes: {
            target: '银叶草',
            operation: 'consume',
            quantity: '20',
            owner: '林远',
            deliveryId: 'd-omit',
          },
        },
      ],
    });
    const plan = buildDeliverySettlementPlan({
      collector,
      varsPatches: [
        {
          op: 'update_character',
          target: 'characters.林远',
          value: { money: 350 },
          metadata: { source: 'vars_update', delta: true, deliveryId: 'd-omit' },
        },
      ],
      questPatches: [
        {
          op: 'update_quest',
          target: 'quests.采药委托',
          value: { name: '采药委托', status: '已完成' },
          metadata: { source: 'vars_update', deliveryId: 'd-omit' },
        },
      ],
      currentCharacters: [player],
    });
    expect(plan.bundles).toHaveLength(1);
    expect(plan.bundles[0].preflightErrors[0]).toContain('缺少必需的扣货操作');
  });

  it('rehearseDeliveryBundle 对非法非正整数数量直接拒绝', () => {
    const player = makePlayer({
      inventory: [{ name: '银叶草', quantity: 8, type: '材料' }],
    });
    const res = rehearseDeliveryBundle(
      [
        {
          op: 'add_item',
          target: 'characters.林远',
          value: { name: '银叶草', quantity: 0 },
          metadata: { source: 'vars_update' },
        },
      ],
      [player],
    );
    expect(res.ok).toBe(false);
    expect(res.errors[0]).toContain('正整数');
  });
});

describe('CTX-01: 重试、刷新与回溯重放去重（绝不重复发奖）', () => {
  it('重试、模拟刷新与快照回溯后重新执行都不重复结算', async () => {
    await seedTurnState(12, 0);
    const sm = createStateManager(SAVE_ID);
    const preSnapshot = await sm.createSnapshot('turn', 14);

    const deliveryRequest = {
      sourceTurnKey: 'turn-15',
      deliveryId: 'delivery-herb-15',
      questNames: ['采药委托'],
      itemNames: ['银叶草'],
      receiptNames: ['药铺交收回执'],
      patches: [
        {
          op: 'add_item' as const,
          target: 'characters.林远',
          value: { name: '银叶草', quantity: 8 },
          metadata: { source: 'vars_update' },
        },
        {
          op: 'remove_item' as const,
          target: 'characters.林远',
          value: { name: '银叶草', quantity: 20 },
          metadata: { source: 'vars_update' },
        },
        {
          op: 'update_character' as const,
          target: 'characters.林远',
          value: { money: 350 },
          metadata: { source: 'vars_update', delta: true },
        },
        {
          op: 'add_item' as const,
          target: 'characters.林远',
          value: { name: '药铺交收回执', quantity: 1, type: '任务物品' },
          metadata: { source: 'entity_gen' },
        },
        {
          op: 'update_quest' as const,
          target: 'quests.采药委托',
          value: { name: '采药委托', status: '已完成' },
          metadata: { source: 'vars_update' },
        },
      ],
    };

    // 1. 首次提交成功
    const first = await sm.commitDeliverySettlement(deliveryRequest);
    expect(first.status).toBe('committed');
    expect((await getCharacters(SAVE_ID))[0].money).toBe(350);

    // 2. 同实例重试 → duplicate，绝不重复发奖
    const retry = await sm.commitDeliverySettlement(deliveryRequest);
    expect(retry.status).toBe('duplicate');
    expect((await getCharacters(SAVE_ID))[0].money).toBe(350);
    expect(
      (await getCharacters(SAVE_ID))[0].inventory.find((i) => i.name === '药铺交收回执')?.quantity,
    ).toBe(1);

    // 3. 模拟页面刷新（全新 StateManager 读取 IndexedDB）→ 仍为 duplicate
    const afterRefreshSm = createStateManager(SAVE_ID);
    const refreshed = await afterRefreshSm.commitDeliverySettlement(deliveryRequest);
    expect(refreshed.status).toBe('duplicate');
    expect((await getCharacters(SAVE_ID))[0].money).toBe(350);

    // 4. 打第 15 回合后快照，再回溯到第 15 回合快照重放 → duplicate（已结算记录随快照保留）
    const postSnapshot = await afterRefreshSm.createSnapshot('turn', 15);
    await afterRefreshSm.restoreSnapshot(postSnapshot.id);
    const replayAfterPostRollback = await afterRefreshSm.commitDeliverySettlement(deliveryRequest);
    expect(replayAfterPostRollback.status).toBe('duplicate');
    expect((await getCharacters(SAVE_ID))[0].money).toBe(350);

    // 5. 回溯到第 14 回合（交付前）快照 → 库存/金钱/账本一并回退，重跑第 15 回合恰结算一次（350 而非 700）
    await afterRefreshSm.restoreSnapshot(preSnapshot.id);
    expect((await getCharacters(SAVE_ID))[0].money).toBe(0);
    expect(
      (await getCharacters(SAVE_ID))[0].inventory.find((i) => i.name === '银叶草')?.quantity,
    ).toBe(12);
    const replayAfterPreRollback = await afterRefreshSm.commitDeliverySettlement(deliveryRequest);
    expect(replayAfterPreRollback.status).toBe('committed');
    expect((await getCharacters(SAVE_ID))[0].money).toBe(350);
    expect(
      (await getCharacters(SAVE_ID))[0].inventory.find((i) => i.name === '银叶草'),
    ).toBeUndefined();
    expect(
      (await getCharacters(SAVE_ID))[0].inventory.find((i) => i.name === '药铺交收回执')?.quantity,
    ).toBe(1);
    // 再次重复调用仍去重
    expect((await afterRefreshSm.commitDeliverySettlement(deliveryRequest)).status).toBe(
      'duplicate',
    );
    expect((await getCharacters(SAVE_ID))[0].money).toBe(350);
  });
});

describe('CTX-01 第 4 步: 结算失败约束摘要、归档、补建与叙事待核提示', () => {
  const failedReport: TurnDeliverySettlementReport = {
    saveId: SAVE_ID,
    sourceTurnKey: 'turn-15',
    hasFailures: true,
    outcomes: [
      {
        deliveryId: 'delivery-herb-15',
        saveId: SAVE_ID,
        sourceTurnKey: 'turn-15',
        status: 'failed',
        questNames: ['采药委托'],
        itemNames: ['银叶草'],
        receiptNames: ['药铺交收回执'],
        errors: ['物品「银叶草」库存不足: 持有 8，需要 20'],
        conflictNotice: `${DELIVERY_PENDING_HINT_MARKER} 任务「采药委托」 / 物品「银叶草」未能完成原子结算（物品「银叶草」库存不足: 持有 8，需要 20）。相关扣货、奖励、回执与任务变更已整笔回滚，叙事中的交付结果尚待核实。`,
        patchesApplied: 0,
      },
    ],
    failedDeliveries: [
      {
        deliveryId: 'delivery-herb-15',
        saveId: SAVE_ID,
        sourceTurnKey: 'turn-15',
        status: 'failed',
        questNames: ['采药委托'],
        itemNames: ['银叶草'],
        receiptNames: ['药铺交收回执'],
        errors: ['物品「银叶草」库存不足: 持有 8，需要 20'],
        conflictNotice: `${DELIVERY_PENDING_HINT_MARKER} 任务「采药委托」 / 物品「银叶草」未能完成原子结算（物品「银叶草」库存不足: 持有 8，需要 20）。相关扣货、奖励、回执与任务变更已整笔回滚，叙事中的交付结果尚待核实。`,
        patchesApplied: 0,
      },
    ],
    conflictBanner: `${DELIVERY_PENDING_HINT_MARKER} 任务「采药委托」 / 物品「银叶草」未能完成原子结算（物品「银叶草」库存不足: 持有 8，需要 20）。相关扣货、奖励、回执与任务变更已整笔回滚，叙事中的交付结果尚待核实。`,
  };

  it('拦截对应 completed 归档、改写对应摘要段为待核，且保留无关事件归档与摘要', () => {
    const draft: ParsedStoryTurnSummary = {
      archives: [
        {
          eventName: '采药委托',
          outcome: 'completed',
          evidence: '掌柜收下二十株银叶草并付清三百五十金币',
          overview: '林远交付二十株银叶草完成采药委托并获三百五十金币。',
          detail: {
            cause: '接下采药委托',
            process: '采满二十株后送回药铺',
            ending: '验收通过并付清报酬',
            promises: '',
            impact: '',
          },
        },
        {
          eventName: '城门盘查',
          outcome: 'completed',
          evidence: '守卫核验路引后放行',
          overview: '林远出示路引顺利通过北门盘查。',
          detail: {
            cause: '进城需查验路引',
            process: '出示路引',
            ending: '放行入城',
            promises: '',
            impact: '',
          },
        },
      ],
      segments: [
        {
          eventName: '采药委托',
          content: '林远向药铺交付 20 株银叶草并领取 350 金币与交收回执，委托完成。',
        },
        {
          eventName: '城门盘查',
          content: '林远在北门出示路引通过盘查。',
        },
      ],
    };

    const constrained = constrainSummaryByDeliverySettlement(draft, failedReport);
    expect(constrained.blockedArchives).toEqual([
      { eventName: '采药委托', reason: 'delivery-settlement-failed' },
    ]);
    expect(constrained.summary.archives.map((a) => a.eventName)).toEqual(['城门盘查']);
    expect(constrained.constrainedSegmentCount).toBe(1);
    expect(constrained.summary.segments[0].content).toContain(DELIVERY_PENDING_HINT_MARKER);
    expect(constrained.summary.segments[0].content).toContain('不得视为已完成交付');
    expect(constrained.summary.segments[1].content).toBe('林远在北门出示路引通过盘查。');
  });

  it('已展示的叙事幂等保留待核提示；旧记忆与后续补建均受同一冲突记录约束', async () => {
    const story = '林远把二十株银叶草放在柜台上，接过了掌柜递来的钱袋与回执。';
    const hintedOnce = appendDeliveryPendingVerificationHint(story, failedReport);
    expect(hintedOnce).toContain(story);
    expect(hintedOnce).toContain(DELIVERY_PENDING_HINT_MARKER);
    expect(appendDeliveryPendingVerificationHint(hintedOnce, failedReport)).toBe(hintedOnce);

    const legacyConstrained = constrainLegacyMemoryByDeliverySettlement(
      '林远完成了采药委托并收到 350 金币。',
      failedReport,
    );
    expect(legacyConstrained).toContain(DELIVERY_PENDING_HINT_MARKER);

    // 模拟持久化的冲突记录在后续补建中被读取并生成约束提示
    const sm = createStateManager(SAVE_ID);
    await sm.commitDeliverySettlement({
      sourceTurnKey: 'turn-15',
      deliveryId: 'delivery-herb-15',
      questNames: ['采药委托'],
      itemNames: ['银叶草'],
      receiptNames: ['药铺交收回执'],
      patches: [
        {
          op: 'remove_item',
          target: 'characters.林远',
          value: { name: '银叶草', quantity: 20 },
          metadata: { source: 'vars_update' },
        },
      ],
    });
    const profile = await getProfile(SAVE_ID);
    const conflicts = getDeliveryConflictsForTurn(profile, 'turn-15');
    expect(conflicts).toHaveLength(1);
    const backfillPrompt = buildDeliveryBackfillConstraintPrompt(conflicts);
    expect(backfillPrompt).toContain('<本回合结算冲突约束>');
    expect(backfillPrompt).toContain('采药委托');

    const backfillConstrained = constrainSummaryByDeliverySettlement(
      {
        archives: [],
        segments: [
          {
            eventName: '采药委托',
            content: '补建摘要：林远已交付 20 株银叶草并收款 350 金币。',
          },
        ],
      },
      conflicts,
    );
    expect(backfillConstrained.summary.segments[0].content).toContain(DELIVERY_PENDING_HINT_MARKER);
  });
});

describe('CTX-01 验收回归: 义务精确核验、防错绑与独立收入保留', () => {
  it('consume 与 transfer 不可互代，transfer 严格核验接收方，且单条补丁不可重复抵扣多项义务', () => {
    const player = makePlayer({
      inventory: [{ name: '银叶草', quantity: 20, type: '材料' }],
    });
    const merchant = createDefaultCharacterState({
      id: 'npc-merchant',
      saveId: SAVE_ID,
      name: '药铺掌柜',
      type: 'npc',
      location: '青石镇-药铺',
      inventory: [],
    });
    const bystander = createDefaultCharacterState({
      id: 'npc-bystander',
      saveId: SAVE_ID,
      name: '路人甲',
      type: 'npc',
      location: '青石镇-药铺',
      inventory: [],
    });
    const chars = [player, merchant, bystander];

    // 1) 声明 consume，实际发 transfer → 不可替代
    const c1 = new DeliverySettlementCollector(SAVE_ID, 'turn-no-sub-1');
    c1.recordDispatcherDeclarations({
      itemUpdateMarkers: [
        {
          type: 'item_update_request',
          rawContent: '',
          position: 0,
          bodyText: '消耗 20 株',
          attributes: {
            target: '银叶草',
            operation: 'consume',
            quantity: '20',
            owner: '林远',
            deliveryId: 'd-sub-1',
          },
        },
      ],
    });
    const p1 = buildDeliverySettlementPlan({
      collector: c1,
      varsPatches: [
        {
          op: 'transfer_item',
          target: 'characters.林远',
          value: { name: '银叶草', to: '药铺掌柜', quantity: 20 },
          metadata: { source: 'vars_update', deliveryId: 'd-sub-1' },
        },
      ],
      currentCharacters: chars,
    });
    expect(p1.bundles[0].preflightErrors.join('；')).toContain('缺少必需的扣货操作');

    // 2) 声明 transfer 给药铺掌柜，实际发 consume → 不可替代
    const c2 = new DeliverySettlementCollector(SAVE_ID, 'turn-no-sub-2');
    c2.recordDispatcherDeclarations({
      itemUpdateMarkers: [
        {
          type: 'item_update_request',
          rawContent: '',
          position: 0,
          bodyText: '移交给药铺掌柜',
          attributes: {
            target: '银叶草',
            operation: 'transfer',
            quantity: '20',
            owner: '林远',
            to: '药铺掌柜',
            deliveryId: 'd-sub-2',
          },
        },
      ],
    });
    const p2 = buildDeliverySettlementPlan({
      collector: c2,
      varsPatches: [
        {
          op: 'remove_item',
          target: 'characters.林远',
          value: { name: '银叶草', quantity: 20 },
          metadata: { source: 'vars_update', deliveryId: 'd-sub-2' },
        },
      ],
      currentCharacters: chars,
    });
    expect(p2.bundles[0].preflightErrors.join('；')).toContain('缺少必需的扣货操作');

    // 3) 声明 transfer 给药铺掌柜，实际转给路人甲 → 接收方不匹配
    const p3 = buildDeliverySettlementPlan({
      collector: c2,
      varsPatches: [
        {
          op: 'transfer_item',
          target: 'characters.林远',
          value: { name: '银叶草', to: '路人甲', quantity: 20 },
          metadata: { source: 'vars_update', deliveryId: 'd-sub-2' },
        },
      ],
      currentCharacters: chars,
    });
    expect(p3.bundles[0].preflightErrors.join('；')).toContain('药铺掌柜');

    // 4) 同笔交付声明两条 consume×10，实际仅一条 remove_item×10 → 禁止重复抵扣
    const c4 = new DeliverySettlementCollector(SAVE_ID, 'turn-no-double');
    c4.recordDispatcherDeclarations({
      itemUpdateMarkers: [
        {
          type: 'item_update_request',
          rawContent: '',
          position: 0,
          bodyText: '第一批 10 株',
          attributes: {
            target: '银叶草',
            operation: 'consume',
            quantity: '10',
            owner: '林远',
            deliveryId: 'd-double',
          },
        },
        {
          type: 'item_update_request',
          rawContent: '',
          position: 10,
          bodyText: '第二批 10 株',
          attributes: {
            target: '银叶草',
            operation: 'consume',
            quantity: '10',
            owner: '林远',
            deliveryId: 'd-double',
          },
        },
      ],
    });
    const p4 = buildDeliverySettlementPlan({
      collector: c4,
      varsPatches: [
        {
          op: 'remove_item',
          target: 'characters.林远',
          value: { name: '银叶草', quantity: 10 },
          metadata: { source: 'vars_update', deliveryId: 'd-double' },
        },
      ],
      currentCharacters: chars,
    });
    expect(p4.bundles[0].preflightErrors.length).toBeGreaterThan(0);

    // 5) 正确 transfer 给药铺掌柜 ×20 → 预检通过
    const p5 = buildDeliverySettlementPlan({
      collector: c2,
      varsPatches: [
        {
          op: 'transfer_item',
          target: 'characters.林远',
          value: { name: '银叶草', to: '药铺掌柜', quantity: 20 },
          metadata: { source: 'vars_update', deliveryId: 'd-sub-2' },
        },
      ],
      currentCharacters: chars,
    });
    expect(p5.bundles[0].preflightErrors).toEqual([]);
  });

  it('独立非交付收入、天气与 HP 在交付回滚与成功两种路径下均正常落库，错绑未声明 ID 绝不提交', async () => {
    // 场景 A：库存充足（20 株），仅报酬错绑未声明 ID "other"，同回合携带独立非交付收入 +50 金币、HP 92、天气微雨
    await seedTurnState(12, 0);
    globalThis.fetch = mockSequentialResponses([
      '林远补采 8 株并交付 20 株银叶草，路上顺手卖掉一块废铜赚了 50 金币。',
      `<json>{"delta_time": 30, "replace": [{"path": "天气", "value": "微雨"}]}</json>
<item_update_request target="银叶草" operation="add" quantity="8" owner="林远" deliveryId="delivery-herb-15">补采 8 株</item_update_request>
<item_update_request target="银叶草" operation="consume" quantity="20" owner="林远" deliveryId="delivery-herb-15">交付 20 株</item_update_request>
<char_update_request target="林远" deliveryId="delivery-herb-15">收到报酬 350 金币</char_update_request>
<char_update_request target="林远">路上顺手卖掉废铜获得 50 金币</char_update_request>
<entity_gen_request type="item" source="story" owner="林远" deliveryId="delivery-herb-15">药铺交收回执</entity_gen_request>
<quest_update_request operation="upsert" name="采药委托" deliveryId="delivery-herb-15">已完成</quest_update_request>`,
      `<json>{
  "characters": {
    "replace": [{"name": "林远", "path": "hp", "value": 92}],
    "delta": [
      {"name": "林远", "path": "money", "amount": 350, "deliveryId": "other", "order": 3},
      {"name": "林远", "path": "money", "amount": 50}
    ],
    "add": [{"name": "林远", "path": "inventory", "value": {"name": "银叶草", "quantity": 8}, "deliveryId": "delivery-herb-15", "order": 1}]
  },
  "items": {
    "consume": [{"owner": "林远", "target": "银叶草", "quantity": 20, "deliveryId": "delivery-herb-15", "order": 2}]
  },
  "quests": {
    "upsert": [{"name": "采药委托", "status": "已完成", "deliveryId": "delivery-herb-15", "order": 4}]
  }
}</json>`,
    ]);

    const failOrch = new AgentOrchestrator(
      {
        pipeline: THREE_STAGE_PIPELINE,
        context: {
          userInput: '交付并顺路卖废铜',
          history: [],
          worldBooks: [],
          characters: await getCharacters(SAVE_ID),
          variables: {},
          plotEvents: [],
          memories: [],
          agentOutputs: new Map(),
        },
        agentConfigs: [
          makeConfig('story'),
          makeConfig('request_dispatcher'),
          makeConfig('vars_update'),
        ],
        endpoints: [makeEndpoint()],
        saveId: SAVE_ID,
        sourceTurnKey: 'turn-15-misbound-with-indep-income',
      },
      {
        onEntityGenRequest: async (markers, _out, ctx) => {
          const collector = ctx.deliverySettlementCollector!;
          const { byDelivery } = collector.splitEntityGenMarkersForDelivery(markers);
          for (const [dId] of byDelivery) {
            await collector.createStagingStateManager(dId).commitDomainCommand([
              {
                op: 'add_item',
                target: 'characters.林远',
                value: { name: '药铺交收回执', quantity: 1, type: '任务物品' },
                metadata: { source: 'entity_gen' },
              },
            ]);
          }
        },
      },
    );

    const failRun = await failOrch.run();
    expect(failRun.deliverySettlement?.hasFailures).toBe(true);
    const heroAfterFail = (await getCharacters(SAVE_ID))[0];
    // 交付与错绑的 350 均未落库，但独立非交付收入 50、HP 92、天气微雨照常保存
    expect(heroAfterFail.money).toBe(50);
    expect(heroAfterFail.hp).toBe(92);
    expect(heroAfterFail.inventory.find((i) => i.name === '银叶草')?.quantity).toBe(12);
    expect(heroAfterFail.inventory.some((i) => i.name === '药铺交收回执')).toBe(false);
    const profileAfterFail = await getProfile(SAVE_ID);
    expect(profileAfterFail.quests['采药委托'].status).toBe('进行中');
    expect(getVar(profileAfterFail.variables, '天气')).toBe('微雨');

    // 场景 B：合法交付 + 独立非交付收入 +50 金币同时成功 → 共入账 400 金币
    await seedTurnState(12, 0);
    globalThis.fetch = mockSequentialResponses([
      '林远补采 8 株并交付 20 株银叶草，收款 350 金币并取得交收回执，顺路卖废铜再得 50 金币。',
      `<json>{"delta_time": 30, "replace": [{"path": "天气", "value": "微雨"}]}</json>
<item_update_request target="银叶草" operation="add" quantity="8" owner="林远" deliveryId="delivery-herb-15">补采 8 株</item_update_request>
<item_update_request target="银叶草" operation="consume" quantity="20" owner="林远" deliveryId="delivery-herb-15">交付 20 株</item_update_request>
<char_update_request target="林远" deliveryId="delivery-herb-15">收到报酬 350 金币</char_update_request>
<char_update_request target="林远">路上顺手卖掉废铜获得 50 金币</char_update_request>
<entity_gen_request type="item" source="story" owner="林远" deliveryId="delivery-herb-15">药铺交收回执</entity_gen_request>
<quest_update_request operation="upsert" name="采药委托" deliveryId="delivery-herb-15">已完成</quest_update_request>`,
      `<json>{
  "characters": {
    "replace": [{"name": "林远", "path": "hp", "value": 92}],
    "delta": [
      {"name": "林远", "path": "money", "amount": 350, "deliveryId": "delivery-herb-15", "order": 3},
      {"name": "林远", "path": "money", "amount": 50}
    ],
    "add": [{"name": "林远", "path": "inventory", "value": {"name": "银叶草", "quantity": 8}, "deliveryId": "delivery-herb-15", "order": 1}]
  },
  "items": {
    "consume": [{"owner": "林远", "target": "银叶草", "quantity": 20, "deliveryId": "delivery-herb-15", "order": 2}]
  },
  "quests": {
    "upsert": [{"name": "采药委托", "status": "已完成", "deliveryId": "delivery-herb-15", "order": 4}]
  }
}</json>`,
    ]);

    const okOrch = new AgentOrchestrator(
      {
        pipeline: THREE_STAGE_PIPELINE,
        context: {
          userInput: '交付并顺路卖废铜',
          history: [],
          worldBooks: [],
          characters: await getCharacters(SAVE_ID),
          variables: {},
          plotEvents: [],
          memories: [],
          agentOutputs: new Map(),
        },
        agentConfigs: [
          makeConfig('story'),
          makeConfig('request_dispatcher'),
          makeConfig('vars_update'),
        ],
        endpoints: [makeEndpoint()],
        saveId: SAVE_ID,
        sourceTurnKey: 'turn-15-ok-with-indep-income',
      },
      {
        onEntityGenRequest: async (markers, _out, ctx) => {
          const collector = ctx.deliverySettlementCollector!;
          const { byDelivery } = collector.splitEntityGenMarkersForDelivery(markers);
          for (const [dId] of byDelivery) {
            await collector.createStagingStateManager(dId).commitDomainCommand([
              {
                op: 'add_item',
                target: 'characters.林远',
                value: { name: '药铺交收回执', quantity: 1, type: '任务物品' },
                metadata: { source: 'entity_gen' },
              },
            ]);
          }
        },
      },
    );

    const okRun = await okOrch.run();
    expect(okRun.deliverySettlement?.hasFailures).toBe(false);
    const heroAfterOk = (await getCharacters(SAVE_ID))[0];
    expect(heroAfterOk.money).toBe(400);
    expect(heroAfterOk.hp).toBe(92);
    expect(heroAfterOk.inventory.find((i) => i.name === '银叶草')).toBeUndefined();
    expect(heroAfterOk.inventory.some((i) => i.name === '药铺交收回执')).toBe(true);
    const profileAfterOk = await getProfile(SAVE_ID);
    expect(profileAfterOk.quests['采药委托'].status).toBe('已完成');
    expect(getVar(profileAfterOk.variables, '天气')).toBe('微雨');
  });

  it('报酬金额不符、任务状态不符、跨交付冲突 ID 与多回执缺一均在预检阻断', () => {
    const player = makePlayer({
      inventory: [
        { name: '银叶草', quantity: 20, type: '材料' },
        { name: '铁矿', quantity: 5, type: '材料' },
      ],
    });

    // 1) 报酬金额不符 + 任务目标状态不符 + 声明 2 个回执只生成 1 个
    const c1 = new DeliverySettlementCollector(SAVE_ID, 'turn-mismatch');
    c1.recordDispatcherDeclarations({
      itemUpdateMarkers: [
        {
          type: 'item_update_request',
          rawContent: '',
          position: 0,
          bodyText: '交付 20 株',
          attributes: {
            target: '银叶草',
            operation: 'consume',
            quantity: '20',
            owner: '林远',
            deliveryId: 'd-mis',
          },
        },
      ],
      charUpdateMarkers: [
        {
          type: 'char_update_request',
          rawContent: '',
          position: 10,
          bodyText: '收到报酬 350 金币',
          attributes: { target: '林远', deliveryId: 'd-mis' },
        },
      ],
      entityGenMarkers: [
        {
          type: 'entity_gen_request',
          rawContent: '',
          position: 20,
          bodyText: '药铺交收回执',
          attributes: { entityType: 'item', owner: '林远', source: 'story', deliveryId: 'd-mis' },
        },
        {
          type: 'entity_gen_request',
          rawContent: '',
          position: 30,
          bodyText: '药铺贵宾令牌',
          attributes: { entityType: 'item', owner: '林远', source: 'story', deliveryId: 'd-mis' },
        },
      ],
      questUpdateMarkers: [
        {
          type: 'quest_update_request',
          rawContent: '',
          position: 40,
          bodyText: '已完成',
          attributes: { operation: 'upsert', name: '采药委托', deliveryId: 'd-mis' },
        },
      ],
    });
    c1.stageEntityPatches('d-mis', [
      {
        op: 'add_item',
        target: 'characters.林远',
        value: { name: '药铺交收回执', quantity: 1, type: '任务物品' },
        metadata: { source: 'entity_gen' },
      },
    ]);
    const p1 = buildDeliverySettlementPlan({
      collector: c1,
      varsPatches: [
        {
          op: 'remove_item',
          target: 'characters.林远',
          value: { name: '银叶草', quantity: 20 },
          metadata: { source: 'vars_update', deliveryId: 'd-mis' },
        },
        {
          op: 'update_character',
          target: 'characters.林远',
          value: { money: 200 },
          metadata: { source: 'vars_update', delta: true, deliveryId: 'd-mis' },
        },
      ],
      questPatches: [
        {
          op: 'update_quest',
          target: 'quests.采药委托',
          value: { name: '采药委托', status: '进行中' },
          metadata: { source: 'vars_update', deliveryId: 'd-mis' },
        },
      ],
      currentCharacters: [player],
    });
    const joined = p1.bundles[0].preflightErrors.join('\n');
    expect(joined).toContain('报酬金额不符');
    expect(joined).toContain('回执');
    expect(joined).toContain('目标状态不符');

    // 2) 跨交付冲突：d1 的任务更新误标为 d2 → d1 与 d2 均阻断
    const c2 = new DeliverySettlementCollector(SAVE_ID, 'turn-cross');
    c2.recordDispatcherDeclarations({
      itemUpdateMarkers: [
        {
          type: 'item_update_request',
          rawContent: '',
          position: 0,
          bodyText: '交付 20 株',
          attributes: {
            target: '银叶草',
            operation: 'consume',
            quantity: '20',
            owner: '林远',
            deliveryId: 'd1',
          },
        },
        {
          type: 'item_update_request',
          rawContent: '',
          position: 10,
          bodyText: '交付 5 块',
          attributes: {
            target: '铁矿',
            operation: 'consume',
            quantity: '5',
            owner: '林远',
            deliveryId: 'd2',
          },
        },
      ],
      questUpdateMarkers: [
        {
          type: 'quest_update_request',
          rawContent: '',
          position: 20,
          bodyText: '已完成',
          attributes: { operation: 'upsert', name: '采药委托', deliveryId: 'd1' },
        },
        {
          type: 'quest_update_request',
          rawContent: '',
          position: 30,
          bodyText: '已完成',
          attributes: { operation: 'upsert', name: '铁匠委托', deliveryId: 'd2' },
        },
      ],
    });
    const p2 = buildDeliverySettlementPlan({
      collector: c2,
      varsPatches: [
        {
          op: 'remove_item',
          target: 'characters.林远',
          value: { name: '银叶草', quantity: 20 },
          metadata: { source: 'vars_update', deliveryId: 'd1' },
        },
        {
          op: 'remove_item',
          target: 'characters.林远',
          value: { name: '铁矿', quantity: 5 },
          metadata: { source: 'vars_update', deliveryId: 'd2' },
        },
      ],
      questPatches: [
        {
          op: 'update_quest',
          target: 'quests.采药委托',
          value: { name: '采药委托', status: '已完成' },
          metadata: { source: 'vars_update', deliveryId: 'd2' },
        },
        {
          op: 'update_quest',
          target: 'quests.铁匠委托',
          value: { name: '铁匠委托', status: '已完成' },
          metadata: { source: 'vars_update', deliveryId: 'd2' },
        },
      ],
      currentCharacters: [player],
    });
    const b1 = p2.bundles.find((b) => b.deliveryId === 'd1')!;
    const b2 = p2.bundles.find((b) => b.deliveryId === 'd2')!;
    expect(b1.preflightErrors.join('；')).toContain('缺少必需的任务更新');
    expect(b2.preflightErrors.join('；')).toContain('与调度声明冲突');
  });
});

describe('CTX-01 复验加测: 任务终态矛盾、回执身份绑定与终态防撤回', () => {
  it('回执先生成再被同回合补丁移除（带或不带 deliveryId）时整笔回滚，保留无关变更与独立收入', async () => {
    for (const tagRemove of [true, false]) {
      await seedTurnState(12, 0);
      const removeDeliveryAttr = tagRemove ? ', "deliveryId": "delivery-herb-15", "order": 6' : '';
      globalThis.fetch = mockSequentialResponses([
        '林远补采 8 株并交付 20 株银叶草，收款 350 金币并取得回执，顺路卖废铜得 50 金币。',
        `<json>{"delta_time": 25, "replace": [{"path": "天气", "value": "微雨"}]}</json>
<item_update_request target="银叶草" operation="add" quantity="8" owner="林远" deliveryId="delivery-herb-15">补采 8 株</item_update_request>
<item_update_request target="银叶草" operation="consume" quantity="20" owner="林远" deliveryId="delivery-herb-15">交付 20 株</item_update_request>
<char_update_request target="林远" deliveryId="delivery-herb-15">收到报酬 350 金币</char_update_request>
<char_update_request target="林远">顺路卖废铜获得 50 金币</char_update_request>
<entity_gen_request type="item" source="story" owner="林远" deliveryId="delivery-herb-15">药铺交收回执</entity_gen_request>
<quest_update_request operation="upsert" name="采药委托" deliveryId="delivery-herb-15">已完成</quest_update_request>`,
        `<json>{
  "characters": {
    "replace": [{"name": "林远", "path": "hp", "value": 92}],
    "delta": [
      {"name": "林远", "path": "money", "amount": 350, "deliveryId": "delivery-herb-15", "order": 3},
      {"name": "林远", "path": "money", "amount": 50}
    ],
    "add": [{"name": "林远", "path": "inventory", "value": {"name": "银叶草", "quantity": 8}, "deliveryId": "delivery-herb-15", "order": 1}]
  },
  "items": {
    "consume": [
      {"owner": "林远", "target": "银叶草", "quantity": 20, "deliveryId": "delivery-herb-15", "order": 2},
      {"owner": "林远", "target": "药铺交收回执", "quantity": 1${removeDeliveryAttr}}
    ]
  },
  "quests": {
    "upsert": [{"name": "采药委托", "status": "已完成", "deliveryId": "delivery-herb-15", "order": 4}]
  }
}</json>`,
      ]);

      const orch = new AgentOrchestrator(
        {
          pipeline: THREE_STAGE_PIPELINE,
          context: {
            userInput: '交付',
            history: [],
            worldBooks: [],
            characters: await getCharacters(SAVE_ID),
            variables: {},
            plotEvents: [],
            memories: [],
            agentOutputs: new Map(),
          },
          agentConfigs: [
            makeConfig('story'),
            makeConfig('request_dispatcher'),
            makeConfig('vars_update'),
          ],
          endpoints: [makeEndpoint()],
          saveId: SAVE_ID,
          sourceTurnKey: `turn-15-receipt-undo-${tagRemove ? 'tagged' : 'untagged'}`,
        },
        {
          onEntityGenRequest: async (markers, _out, ctx) => {
            const collector = ctx.deliverySettlementCollector!;
            const { byDelivery } = collector.splitEntityGenMarkersForDelivery(markers);
            for (const [dId] of byDelivery) {
              await collector.createStagingStateManager(dId).commitDomainCommand([
                {
                  op: 'add_item',
                  target: 'characters.林远',
                  value: { name: '药铺交收回执', quantity: 1, type: '任务物品' },
                  metadata: { source: 'entity_gen', kind: 'inventory', order: 5 },
                },
              ]);
            }
          },
        },
      );

      const run = await orch.run();
      expect(run.deliverySettlement?.hasFailures).toBe(true);
      expect(run.deliverySettlement?.outcomes[0].status).toBe('failed');
      const hero = (await getCharacters(SAVE_ID))[0];
      expect(hero.money).toBe(50);
      expect(hero.hp).toBe(92);
      expect(hero.inventory.map((i) => [i.name, i.quantity])).toEqual([['银叶草', 12]]);
      const profile = await getProfile(SAVE_ID);
      expect(profile.quests['采药委托'].status).toBe('进行中');
      expect(getVar(profile.variables, '天气')).toBe('微雨');
    }
  });

  it('回执 entityType 不匹配（要求 item 却生成 equipment 或 skill）时拒绝结算', () => {
    const player = makePlayer({
      inventory: [{ name: '银叶草', quantity: 20, type: '材料' }],
    });

    const runCase = (entityPatches: ReturnType<typeof buildEntityGenPatches>) => {
      const collector = new DeliverySettlementCollector(SAVE_ID, 'turn-wrong-type');
      collector.recordDispatcherDeclarations({
        itemUpdateMarkers: [
          {
            type: 'item_update_request',
            rawContent: '',
            position: 0,
            bodyText: '交付 20 株',
            attributes: {
              target: '银叶草',
              operation: 'consume',
              quantity: '20',
              owner: '林远',
              deliveryId: 'd-type',
            },
          },
        ],
        entityGenMarkers: [
          {
            type: 'entity_gen_request',
            rawContent: '',
            position: 10,
            bodyText: '药铺交收回执',
            attributes: {
              entityType: 'item',
              owner: '林远',
              source: 'story',
              deliveryId: 'd-type',
            },
          },
        ],
      });
      collector.stageEntityPatches('d-type', entityPatches);
      return buildDeliverySettlementPlan({
        collector,
        varsPatches: [
          {
            op: 'remove_item',
            target: 'characters.林远',
            value: { name: '银叶草', quantity: 20 },
            metadata: { source: 'vars_update', deliveryId: 'd-type' },
          },
        ],
        currentCharacters: [player],
      });
    };

    // 1) 同名但类型为 equipment
    const equipPlan = runCase(
      buildEntityGenPatches(
        {
          skills: [],
          equipment: [
            {
              name: '药铺交收回执',
              slot: '饰品',
              quality: '普通',
              description: '误标为装备',
              stats: {},
              durability: 10,
            },
          ],
          inventory: [],
          statuses: [],
        },
        '林远',
      ),
    );
    expect(equipPlan.bundles[0].preflightErrors.join('；')).toContain('回执');
    expect(equipPlan.bundles[0].preflightErrors.join('；')).toContain('type=item');

    // 2) 同名但类型为 skill
    const skillPlan = runCase(
      buildEntityGenPatches(
        {
          skills: [
            {
              name: '药铺交收回执',
              description: '误标为技能',
              type: 'passive',
              cooldown: 0,
              effects: {},
            },
          ],
          equipment: [],
          inventory: [],
          statuses: [],
        },
        '林远',
      ),
    );
    expect(skillPlan.bundles[0].preflightErrors.join('；')).toContain('回执');
    expect(skillPlan.bundles[0].preflightErrors.join('；')).toContain('type=item');
  });

  it('带引号与描述语的 entity_gen_request 正文和显式 name/quantity 属性正确匹配合法回执并拦截错物品/错数量/复用', () => {
    const player = makePlayer({
      inventory: [{ name: '银叶草', quantity: 20, type: '材料' }],
    });

    const evalEntity = (
      markers: Array<{
        bodyText: string;
        attrs?: Partial<{ name: string; target: string; quantity: string }>;
      }>,
      generated: Array<{ name: string; quantity: number }>,
    ) => {
      const collector = new DeliverySettlementCollector(SAVE_ID, 'turn-entity-parse');
      collector.recordDispatcherDeclarations({
        itemUpdateMarkers: [
          {
            type: 'item_update_request',
            rawContent: '',
            position: 0,
            bodyText: '交付 20 株',
            attributes: {
              target: '银叶草',
              operation: 'consume',
              quantity: '20',
              owner: '林远',
              deliveryId: 'd-ent',
            },
          },
        ],
        entityGenMarkers: markers.map((m, i) => ({
          type: 'entity_gen_request' as const,
          rawContent: '',
          position: 10 + i * 10,
          bodyText: m.bodyText,
          attributes: {
            entityType: 'item' as const,
            owner: '林远',
            source: 'story',
            deliveryId: 'd-ent',
            ...m.attrs,
          },
        })),
      });
      collector.stageEntityPatches(
        'd-ent',
        buildEntityGenPatches(
          {
            skills: [],
            equipment: [],
            inventory: generated.map((g) => ({
              name: g.name,
              quantity: g.quantity,
              type: '任务物品',
              rarity: '普通',
              description: '测试生成项',
            })),
            statuses: [],
          },
          '林远',
        ),
      );
      return buildDeliverySettlementPlan({
        collector,
        varsPatches: [
          {
            op: 'remove_item',
            target: 'characters.林远',
            value: { name: '银叶草', quantity: 20 },
            metadata: { source: 'vars_update', deliveryId: 'd-ent' },
          },
        ],
        currentCharacters: [player],
      }).bundles[0].preflightErrors;
    };

    // 引号 + 含“20 株银叶草”描述句：不把描述里的 20 当回执数量，合法回执通过，错物品被拦
    expect(
      evalEntity(
        [{ bodyText: '药铺开具的「药铺交收回执」：载明验收 20 株银叶草并付清 350 金币' }],
        [{ name: '药铺交收回执', quantity: 1 }],
      ),
    ).toEqual([]);
    expect(
      evalEntity(
        [{ bodyText: '药铺开具的「药铺交收回执」：载明验收 20 株银叶草并付清 350 金币' }],
        [{ name: '破旧木碗', quantity: 1 }],
      ).join('；'),
    ).toContain('药铺交收回执');

    // 前导标题 + 括号描述
    expect(
      evalEntity(
        [{ bodyText: '药铺交收回执（盖有青石药铺朱印，验收 20 株「银叶草」）' }],
        [{ name: '药铺交收回执', quantity: 1 }],
      ),
    ).toEqual([]);

    // 显式 name + quantity="2"：数量 2 通过，数量 1 拒绝
    expect(
      evalEntity(
        [{ bodyText: '交收凭证', attrs: { name: '药铺交收回执', quantity: '2' } }],
        [{ name: '药铺交收回执', quantity: 2 }],
      ),
    ).toEqual([]);
    expect(
      evalEntity(
        [{ bodyText: '交收凭证', attrs: { name: '药铺交收回执', quantity: '2' } }],
        [{ name: '药铺交收回执', quantity: 1 }],
      ).join('；'),
    ).toContain('数量=2');

    // 1 对 1 消费：两条同名回执义务不能由单条生成补丁重复满足
    expect(
      evalEntity(
        [{ bodyText: '药铺交收回执' }, { bodyText: '药铺交收回执' }],
        [{ name: '药铺交收回执', quantity: 1 }],
      ).length,
    ).toBeGreaterThan(0);
  });

  it('任务先 upsert 已完成再 remove（含未标 deliveryId 的同回合覆盖）时整笔回滚并保留无关变更', async () => {
    for (const mode of ['tagged-remove', 'untagged-remove', 'untagged-revert-status'] as const) {
      await seedTurnState(12, 0);
      const questsBlock =
        mode === 'tagged-remove'
          ? `"upsert": [{"name": "采药委托", "status": "已完成", "deliveryId": "delivery-herb-15", "order": 4}],
    "remove": [{"name": "采药委托", "deliveryId": "delivery-herb-15", "order": 5}]`
          : mode === 'untagged-remove'
            ? `"upsert": [{"name": "采药委托", "status": "已完成", "deliveryId": "delivery-herb-15", "order": 4}],
    "remove": [{"name": "采药委托"}]`
            : `"upsert": [
      {"name": "采药委托", "status": "已完成", "deliveryId": "delivery-herb-15", "order": 4},
      {"name": "采药委托", "status": "进行中", "progress": "重新等待交货"}
    ]`;

      globalThis.fetch = mockSequentialResponses([
        '林远补采 8 株并交付 20 株银叶草，收款 350 金币并取得交收回执。',
        `<json>{"delta_time": 40, "replace": [{"path": "天气", "value": "微雨"}]}</json>
<item_update_request target="银叶草" operation="add" quantity="8" owner="林远" deliveryId="delivery-herb-15">补采 8 株</item_update_request>
<item_update_request target="银叶草" operation="consume" quantity="20" owner="林远" deliveryId="delivery-herb-15">交付 20 株</item_update_request>
<char_update_request target="林远" deliveryId="delivery-herb-15">收到报酬 350 金币</char_update_request>
<entity_gen_request type="item" source="story" owner="林远" deliveryId="delivery-herb-15">药铺交收回执</entity_gen_request>
<quest_update_request operation="upsert" name="采药委托" deliveryId="delivery-herb-15">已完成</quest_update_request>`,
        `<json>{
  "characters": {
    "replace": [{"name": "林远", "path": "hp", "value": 92}],
    "delta": [{"name": "林远", "path": "money", "amount": 350, "deliveryId": "delivery-herb-15", "order": 3}],
    "add": [{"name": "林远", "path": "inventory", "value": {"name": "银叶草", "quantity": 8}, "deliveryId": "delivery-herb-15", "order": 1}]
  },
  "items": {
    "consume": [{"owner": "林远", "target": "银叶草", "quantity": 20, "deliveryId": "delivery-herb-15", "order": 2}]
  },
  "quests": {
    ${questsBlock}
  }
}</json>`,
      ]);

      const orch = new AgentOrchestrator(
        {
          pipeline: THREE_STAGE_PIPELINE,
          context: {
            userInput: '交付',
            history: [],
            worldBooks: [],
            characters: await getCharacters(SAVE_ID),
            variables: {},
            plotEvents: [],
            memories: [],
            agentOutputs: new Map(),
          },
          agentConfigs: [
            makeConfig('story'),
            makeConfig('request_dispatcher'),
            makeConfig('vars_update'),
          ],
          endpoints: [makeEndpoint()],
          saveId: SAVE_ID,
          sourceTurnKey: `turn-15-quest-${mode}`,
        },
        {
          onEntityGenRequest: async (markers, _out, ctx) => {
            const collector = ctx.deliverySettlementCollector!;
            const { byDelivery } = collector.splitEntityGenMarkersForDelivery(markers);
            for (const [dId] of byDelivery) {
              await collector.createStagingStateManager(dId).commitDomainCommand(
                buildEntityGenPatches(
                  {
                    skills: [],
                    equipment: [],
                    inventory: [
                      {
                        name: '药铺交收回执',
                        quantity: 1,
                        type: '任务物品',
                        rarity: '普通',
                        description: '载明验收 20 株银叶草并付清 350 金币',
                      },
                    ],
                    statuses: [],
                  },
                  '林远',
                ),
              );
            }
          },
        },
      );

      const run = await orch.run();
      expect(run.deliverySettlement?.hasFailures, mode).toBe(true);
      expect(run.deliverySettlement?.outcomes[0].status, mode).toBe('failed');
      const hero = (await getCharacters(SAVE_ID))[0];
      expect(hero.money, mode).toBe(0);
      expect(hero.hp, mode).toBe(92);
      expect(
        hero.inventory.map((i) => [i.name, i.quantity]),
        mode,
      ).toEqual([['银叶草', 12]]);
      const profile = await getProfile(SAVE_ID);
      expect(profile.quests['采药委托']?.status, mode).toBe('进行中');
      expect(getVar(profile.variables, '天气'), mode).toBe('微雨');
    }
  });

  it('省略 name 的 quest_update_request 遇到同回合未标记覆写或删除时一并收束并整笔回滚', async () => {
    for (const mode of ['untagged-revert-status', 'untagged-remove'] as const) {
      await seedTurnState(12, 0);
      const questsBlock =
        mode === 'untagged-remove'
          ? `"upsert": [{"name": "采药委托", "status": "已完成", "deliveryId": "delivery-herb-15", "order": 4}],
    "remove": [{"name": "采药委托"}]`
          : `"upsert": [
      {"name": "采药委托", "status": "已完成", "deliveryId": "delivery-herb-15", "order": 4},
      {"name": "采药委托", "status": "进行中", "progress": "未标记回写"}
    ]`;

      globalThis.fetch = mockSequentialResponses([
        '林远补采 8 株并交付 20 株银叶草，收款 350 金币并取得交收回执。',
        `<json>{"delta_time": 40, "replace": [{"path": "天气", "value": "微雨"}]}</json>
<item_update_request target="银叶草" operation="add" quantity="8" owner="林远" deliveryId="delivery-herb-15">补采 8 株</item_update_request>
<item_update_request target="银叶草" operation="consume" quantity="20" owner="林远" deliveryId="delivery-herb-15">交付 20 株</item_update_request>
<char_update_request target="林远" deliveryId="delivery-herb-15">收到报酬 350 金币</char_update_request>
<entity_gen_request type="item" source="story" owner="林远" deliveryId="delivery-herb-15">药铺交收回执</entity_gen_request>
<quest_update_request operation="upsert" deliveryId="delivery-herb-15">已完成</quest_update_request>`,
        `<json>{
  "characters": {
    "replace": [{"name": "林远", "path": "hp", "value": 92}],
    "delta": [{"name": "林远", "path": "money", "amount": 350, "deliveryId": "delivery-herb-15", "order": 3}],
    "add": [{"name": "林远", "path": "inventory", "value": {"name": "银叶草", "quantity": 8}, "deliveryId": "delivery-herb-15", "order": 1}]
  },
  "items": {
    "consume": [{"owner": "林远", "target": "银叶草", "quantity": 20, "deliveryId": "delivery-herb-15", "order": 2}]
  },
  "quests": {
    ${questsBlock}
  }
}</json>`,
      ]);

      const orch = new AgentOrchestrator(
        {
          pipeline: THREE_STAGE_PIPELINE,
          context: {
            userInput: '交付',
            history: [],
            worldBooks: [],
            characters: await getCharacters(SAVE_ID),
            variables: {},
            plotEvents: [],
            memories: [],
            agentOutputs: new Map(),
          },
          agentConfigs: [
            makeConfig('story'),
            makeConfig('request_dispatcher'),
            makeConfig('vars_update'),
          ],
          endpoints: [makeEndpoint()],
          saveId: SAVE_ID,
          sourceTurnKey: `turn-15-unnamed-quest-${mode}`,
        },
        {
          onEntityGenRequest: async (markers, _out, ctx) => {
            const collector = ctx.deliverySettlementCollector!;
            const { byDelivery } = collector.splitEntityGenMarkersForDelivery(markers);
            for (const [dId] of byDelivery) {
              await collector.createStagingStateManager(dId).commitDomainCommand(
                buildEntityGenPatches(
                  {
                    skills: [],
                    equipment: [],
                    inventory: [
                      {
                        name: '药铺交收回执',
                        quantity: 1,
                        type: '任务物品',
                        rarity: '普通',
                        description: '载明验收 20 株银叶草并付清 350 金币',
                      },
                    ],
                    statuses: [],
                  },
                  '林远',
                ),
              );
            }
          },
        },
      );

      const run = await orch.run();
      expect(run.deliverySettlement?.hasFailures, mode).toBe(true);
      expect(run.deliverySettlement?.outcomes[0].status, mode).toBe('failed');
      const hero = (await getCharacters(SAVE_ID))[0];
      expect(hero.money, mode).toBe(0);
      expect(hero.hp, mode).toBe(92);
      expect(
        hero.inventory.map((i) => [i.name, i.quantity]),
        mode,
      ).toEqual([['银叶草', 12]]);
      const profile = await getProfile(SAVE_ID);
      expect(profile.quests['采药委托']?.status, mode).toBe('进行中');
      expect(getVar(profile.variables, '天气'), mode).toBe('微雨');
    }
  });

  it('非零初始余额（100 金币）下：破坏性 replace（含未标 deliveryId）整笔回滚且保留独立 +50 收入，保底原余额先覆写后发奖正常提交', async () => {
    const cases = [
      {
        label: 'tagged-replace-0-wipes-initial-100',
        replaceEntry: {
          name: '林远',
          path: 'money',
          value: 0,
          deliveryId: 'delivery-herb-15',
          order: 1,
        },
        expectCommit: false,
        expectedMoney: 150, // 100 初始 + 50 独立收入，交付及 replace 0 整笔回滚
      },
      {
        label: 'untagged-replace-0-after-reward',
        replaceEntry: {
          name: '林远',
          path: 'money',
          value: 0,
        },
        expectCommit: false,
        expectedMoney: 150, // 未标 deliveryId 的 replace 0 被收束进交付组并整笔回滚，独立 +50 保留
      },
      {
        label: 'tagged-replace-100-preserves-initial-then-add-350',
        replaceEntry: {
          name: '林远',
          path: 'money',
          value: 100,
          deliveryId: 'delivery-herb-15',
          order: 1,
        },
        expectCommit: true,
        expectedMoney: 500, // 100 + 350 报酬 + 50 独立收入
      },
    ] as const;

    for (const tc of cases) {
      await seedTurnState(12, 100);
      globalThis.fetch = mockSequentialResponses([
        '林远补采 8 株并交付 20 株银叶草，收款 350 金币并取得交收回执，顺路卖废铜得 50 金币。',
        `<json>{"delta_time": 35, "replace": [{"path": "天气", "value": "微雨"}]}</json>
<item_update_request target="银叶草" operation="add" quantity="8" owner="林远" deliveryId="delivery-herb-15">补采 8 株</item_update_request>
<item_update_request target="银叶草" operation="consume" quantity="20" owner="林远" deliveryId="delivery-herb-15">交付 20 株</item_update_request>
<char_update_request target="林远" deliveryId="delivery-herb-15">收到报酬 350 金币</char_update_request>
<char_update_request target="林远">顺路卖废铜获得 50 金币</char_update_request>
<entity_gen_request type="item" name="药铺交收回执" quantity="1" source="story" owner="林远" deliveryId="delivery-herb-15">药铺掌柜签发的交收回执</entity_gen_request>
<quest_update_request operation="upsert" name="采药委托" deliveryId="delivery-herb-15">已完成</quest_update_request>`,
        `<json>${JSON.stringify({
          characters: {
            replace: [{ name: '林远', path: 'hp', value: 92 }, tc.replaceEntry],
            delta: [
              {
                name: '林远',
                path: 'money',
                amount: 350,
                deliveryId: 'delivery-herb-15',
                order: 3,
              },
              { name: '林远', path: 'money', amount: 50 },
            ],
            add: [
              {
                name: '林远',
                path: 'inventory',
                value: { name: '银叶草', quantity: 8 },
                deliveryId: 'delivery-herb-15',
                order: 1,
              },
            ],
          },
          items: {
            consume: [
              {
                owner: '林远',
                target: '银叶草',
                quantity: 20,
                deliveryId: 'delivery-herb-15',
                order: 2,
              },
            ],
          },
          quests: {
            upsert: [
              {
                name: '采药委托',
                status: '已完成',
                deliveryId: 'delivery-herb-15',
                order: 4,
              },
            ],
          },
        })}</json>`,
      ]);

      const orch = new AgentOrchestrator(
        {
          pipeline: THREE_STAGE_PIPELINE,
          context: {
            userInput: '补采交付并顺路卖废铜',
            history: [],
            worldBooks: [],
            characters: await getCharacters(SAVE_ID),
            variables: {},
            plotEvents: [],
            memories: [],
            agentOutputs: new Map(),
          },
          agentConfigs: [
            makeConfig('story'),
            makeConfig('request_dispatcher'),
            makeConfig('vars_update'),
          ],
          endpoints: [makeEndpoint()],
          saveId: SAVE_ID,
          sourceTurnKey: `turn-15-nonzero-money-${tc.label}`,
        },
        {
          onEntityGenRequest: async (markers, _out, ctx) => {
            const collector = ctx.deliverySettlementCollector!;
            const { byDelivery } = collector.splitEntityGenMarkersForDelivery(markers);
            for (const [dId] of byDelivery) {
              await collector.createStagingStateManager(dId).commitDomainCommand(
                buildEntityGenPatches(
                  {
                    skills: [],
                    equipment: [],
                    inventory: [
                      {
                        name: '药铺交收回执',
                        quantity: 1,
                        type: '任务物品',
                        rarity: '普通',
                        description: '载明验收 20 株银叶草并付清 350 金币',
                      },
                    ],
                    statuses: [],
                  },
                  '林远',
                ),
              );
            }
          },
        },
      );

      const run = await orch.run();
      expect(run.deliverySettlement?.hasFailures, tc.label).toBe(!tc.expectCommit);
      const hero = (await getCharacters(SAVE_ID))[0];
      expect(hero.money, tc.label).toBe(tc.expectedMoney);
      expect(hero.hp, tc.label).toBe(92);
      const profile = await getProfile(SAVE_ID);
      expect(getVar(profile.variables, '天气'), tc.label).toBe('微雨');
      if (tc.expectCommit) {
        expect(profile.quests['采药委托']?.status, tc.label).toBe('已完成');
        expect(
          hero.inventory.map((i) => [i.name, i.quantity]),
          tc.label,
        ).toEqual([['药铺交收回执', 1]]);
      } else {
        expect(profile.quests['采药委托']?.status, tc.label).toBe('进行中');
        expect(
          hero.inventory.map((i) => [i.name, i.quantity]),
          tc.label,
        ).toEqual([['银叶草', 12]]);
      }
    }
  });

  it('同笔交付夹带未声明多余生成实体、省略 quantity 超量生成与跨机构回执名均应被拒绝', () => {
    const player = makePlayer({
      inventory: [{ name: '银叶草', quantity: 20, type: '材料' }],
    });

    const runEntityCheck = (
      marker: {
        bodyText: string;
        attrs?: Partial<{ name: string; quantity: string }>;
      },
      generated: Array<{ name: string; quantity: number }>,
    ) => {
      const collector = new DeliverySettlementCollector(SAVE_ID, 'turn-entity-strict');
      collector.recordDispatcherDeclarations({
        itemUpdateMarkers: [
          {
            type: 'item_update_request',
            rawContent: '',
            position: 0,
            bodyText: '交付 20 株',
            attributes: {
              target: '银叶草',
              operation: 'consume',
              quantity: '20',
              owner: '林远',
              deliveryId: 'd-strict',
            },
          },
        ],
        entityGenMarkers: [
          {
            type: 'entity_gen_request',
            rawContent: '',
            position: 10,
            bodyText: marker.bodyText,
            attributes: {
              entityType: 'item',
              owner: '林远',
              source: 'story',
              deliveryId: 'd-strict',
              ...marker.attrs,
            },
          },
        ],
      });
      collector.stageEntityPatches(
        'd-strict',
        buildEntityGenPatches(
          {
            skills: [],
            equipment: [],
            inventory: generated.map((g) => ({
              name: g.name,
              quantity: g.quantity,
              type: '任务物品',
              rarity: '普通',
              description: '测试生成项',
            })),
            statuses: [],
          },
          '林远',
        ),
      );
      return buildDeliverySettlementPlan({
        collector,
        varsPatches: [
          {
            op: 'remove_item',
            target: 'characters.林远',
            value: { name: '银叶草', quantity: 20 },
            metadata: { source: 'vars_update', deliveryId: 'd-strict' },
          },
        ],
        currentCharacters: [player],
      }).bundles[0].preflightErrors;
    };

    // 1) 同批夹带无关多余生成实体 → 拒绝
    const extraEntityErrors = runEntityCheck(
      {
        bodyText: '药铺掌柜签发的交收回执（任务物品），凭此领取报酬。',
        attrs: { name: '药铺交收回执', quantity: '1' },
      },
      [
        { name: '药铺交收回执', quantity: 1 },
        { name: '破旧木碗', quantity: 1 },
      ],
    );
    expect(extraEntityErrors.join('；')).toContain('多余或未声明');

    // 2) 省略 quantity 属性时默认期望为 1，超量生成 2 个 → 拒绝
    const defaultQtyOverflow = runEntityCheck(
      { bodyText: '药铺掌柜签发的交收回执（任务物品），凭此领取报酬。' },
      [{ name: '药铺交收回执', quantity: 2 }],
    );
    expect(defaultQtyOverflow.length).toBeGreaterThan(0);

    // 3) 跨机构回执名「公会回执」不匹配「药铺掌柜签发的交收回执」 → 拒绝
    const crossOrgErrors = runEntityCheck(
      { bodyText: '药铺掌柜签发的交收回执（任务物品），凭此领取报酬。' },
      [{ name: '公会回执', quantity: 1 }],
    );
    expect(crossOrgErrors.length).toBeGreaterThan(0);

    // 4) 显式指定 name="药铺交收回执" 时要求精确相等，不接受完整描述原名或截断名
    const explicitMismatch = runEntityCheck(
      {
        bodyText: '药铺掌柜签发的交收回执（任务物品），凭此领取报酬。',
        attrs: { name: '药铺交收回执', quantity: '1' },
      },
      [{ name: '药铺掌柜签发的交收回执', quantity: 1 }],
    );
    expect(explicitMismatch.length).toBeGreaterThan(0);
  });
});

describe('CTX-01 Round-5: 多笔交付顺序工作态演进、锁内净额复核与部分失败重试', () => {
  it('order-a 成功且 order-b 失败后重试 two-orders：order-a 幂等 duplicate 不重复发奖，修正后的 order-b 补交至 500 金币 / 0 株', async () => {
    await seedTurnState(20, 100);
    const a = 'order-a';
    const b = 'order-b';
    const dispatcherXml = [
      '<json>{"delta_time":30}</json>',
      '<item_update_request target="银叶草" operation="consume" quantity="10" owner="林远" deliveryId="order-a">交付 10 株</item_update_request>',
      '<char_update_request target="林远" deliveryId="order-a">收到报酬 350 金币</char_update_request>',
      '<item_update_request target="银叶草" operation="consume" quantity="10" owner="林远" deliveryId="order-b">交付 10 株</item_update_request>',
      '<char_update_request target="林远" deliveryId="order-b">收到报酬 50 金币</char_update_request>',
    ].join('\n');

    const runAttempt = async (bReplacesOldBalance: boolean) => {
      const changes = {
        characters: {
          replace: bReplacesOldBalance
            ? [{ name: '林远', path: 'money', value: 100, deliveryId: b, order: 1 }]
            : [],
          delta: [
            { name: '林远', path: 'money', amount: 350, deliveryId: a, order: 3 },
            { name: '林远', path: 'money', amount: 50, deliveryId: b, order: 3 },
          ],
        },
        items: {
          consume: [a, b].map((deliveryId) => ({
            owner: '林远',
            target: '银叶草',
            quantity: 10,
            deliveryId,
            order: 2,
          })),
        },
      };
      globalThis.fetch = mockSequentialResponses([
        '林远分两笔各交付10株银叶草，分别收到350和50金币。',
        dispatcherXml,
        '<json>' + JSON.stringify(changes) + '</json>',
      ]);
      const orch = new AgentOrchestrator({
        pipeline: THREE_STAGE_PIPELINE,
        context: {
          userInput: '分两笔各交付10株银叶草',
          history: [],
          worldBooks: [],
          characters: await getCharacters(SAVE_ID),
          variables: {},
          plotEvents: [],
          memories: [],
          agentOutputs: new Map(),
        },
        agentConfigs: ['story', 'request_dispatcher', 'vars_update'].map(makeConfig),
        endpoints: [makeEndpoint()],
        saveId: SAVE_ID,
        sourceTurnKey: 'two-orders',
      });
      return orch.run();
    };

    // 首次执行：order-a 成功（450 金币，剩 10 株），order-b 因旧余额覆写失败
    const firstRun = await runAttempt(true);
    expect(firstRun.deliverySettlement?.outcomes.map((x) => [x.deliveryId, x.status])).toEqual([
      [a, 'committed'],
      [b, 'failed'],
    ]);
    let hero = (await getCharacters(SAVE_ID))[0];
    expect(hero.money).toBe(450);
    expect(hero.inventory.find((i) => i.name === '银叶草')?.quantity).toBe(10);
    expect(getDeliveryConflictsForTurn(await getProfile(SAVE_ID), 'two-orders')).toHaveLength(1);

    // 重试同一 sourceTurnKey（修正 order-b）：order-a 返回 duplicate 绝不重复发 350，order-b 成功提交 +50
    const retryRun = await runAttempt(false);
    expect(retryRun.deliverySettlement?.outcomes.map((x) => [x.deliveryId, x.status])).toEqual([
      [a, 'duplicate'],
      [b, 'committed'],
    ]);
    expect(retryRun.deliverySettlement?.hasFailures).toBe(false);
    hero = (await getCharacters(SAVE_ID))[0];
    expect(hero.money).toBe(500);
    expect(hero.inventory.find((i) => i.name === '银叶草')?.quantity ?? 0).toBe(0);
    expect(getDeliveryConflictsForTurn(await getProfile(SAVE_ID), 'two-orders')).toHaveLength(0);
  });

  it.each(['replace-100-then-add-50', 'delta-only-50'] as const)(
    'order-a 失败时不推进工作态，独立的合法 order-b（%s）仍按 100 金币成功提交',
    async (mode) => {
      await seedTurnState(20, 100);
      const a = 'order-a';
      const b = 'order-b';
      const changes = {
        characters: {
          replace:
            mode === 'replace-100-then-add-50'
              ? [{ name: '林远', path: 'money', value: 100, deliveryId: b, order: 1 }]
              : [],
          delta: [
            // order-a 报酬错额（声明 350，实际只发 300）→ order-a 必失败
            { name: '林远', path: 'money', amount: 300, deliveryId: a, order: 3 },
            { name: '林远', path: 'money', amount: 50, deliveryId: b, order: 3 },
          ],
        },
        items: {
          consume: [a, b].map((deliveryId) => ({
            owner: '林远',
            target: '银叶草',
            quantity: 10,
            deliveryId,
            order: 2,
          })),
        },
      };
      globalThis.fetch = mockSequentialResponses([
        '林远尝试分两笔交付银叶草。',
        [
          '<json>{"delta_time":20}</json>',
          '<item_update_request target="银叶草" operation="consume" quantity="10" owner="林远" deliveryId="order-a">交付 10 株</item_update_request>',
          '<char_update_request target="林远" deliveryId="order-a">收到报酬 350 金币</char_update_request>',
          '<item_update_request target="银叶草" operation="consume" quantity="10" owner="林远" deliveryId="order-b">交付 10 株</item_update_request>',
          '<char_update_request target="林远" deliveryId="order-b">收到报酬 50 金币</char_update_request>',
        ].join('\n'),
        '<json>' + JSON.stringify(changes) + '</json>',
      ]);
      const orch = new AgentOrchestrator({
        pipeline: THREE_STAGE_PIPELINE,
        context: {
          userInput: '分两笔交付',
          history: [],
          worldBooks: [],
          characters: await getCharacters(SAVE_ID),
          variables: {},
          plotEvents: [],
          memories: [],
          agentOutputs: new Map(),
        },
        agentConfigs: ['story', 'request_dispatcher', 'vars_update'].map(makeConfig),
        endpoints: [makeEndpoint()],
        saveId: SAVE_ID,
        sourceTurnKey: `order-a-fails-${mode}`,
      });
      const run = await orch.run();
      const hero = (await getCharacters(SAVE_ID))[0];
      expect(run.deliverySettlement?.outcomes.map((x) => [x.deliveryId, x.status])).toEqual([
        [a, 'failed'],
        [b, 'committed'],
      ]);
      expect(hero.money).toBe(150);
      expect(hero.inventory.find((i) => i.name === '银叶草')?.quantity).toBe(10);
    },
  );

  it('同回合两笔交付叠加独立非交付 delta 收入（+25）与未标记 replace 覆写保护', async () => {
    for (const untaggedReplace of [false, true]) {
      await seedTurnState(20, 100);
      const a = 'order-a';
      const b = 'order-b';
      const changes = {
        characters: {
          replace: untaggedReplace ? [{ name: '林远', path: 'money', value: 100, order: 1 }] : [],
          delta: [
            { name: '林远', path: 'money', amount: 350, deliveryId: a, order: 3 },
            { name: '林远', path: 'money', amount: 50, deliveryId: b, order: 3 },
            // 与交付无关的独立收入
            { name: '林远', path: 'money', amount: 25 },
          ],
        },
        items: {
          consume: [a, b].map((deliveryId) => ({
            owner: '林远',
            target: '银叶草',
            quantity: 10,
            deliveryId,
            order: 2,
          })),
        },
      };
      globalThis.fetch = mockSequentialResponses([
        '林远分两笔交付银叶草，并顺手卖柴得 25 金币。',
        [
          '<json>{"delta_time":20}</json>',
          '<item_update_request target="银叶草" operation="consume" quantity="10" owner="林远" deliveryId="order-a">交付 10 株</item_update_request>',
          '<char_update_request target="林远" deliveryId="order-a">收到报酬 350 金币</char_update_request>',
          '<item_update_request target="银叶草" operation="consume" quantity="10" owner="林远" deliveryId="order-b">交付 10 株</item_update_request>',
          '<char_update_request target="林远" deliveryId="order-b">收到报酬 50 金币</char_update_request>',
          '<char_update_request target="林远">顺手卖柴获得 25 金币</char_update_request>',
        ].join('\n'),
        '<json>' + JSON.stringify(changes) + '</json>',
      ]);
      const orch = new AgentOrchestrator({
        pipeline: THREE_STAGE_PIPELINE,
        context: {
          userInput: '交付并卖柴',
          history: [],
          worldBooks: [],
          characters: await getCharacters(SAVE_ID),
          variables: {},
          plotEvents: [],
          memories: [],
          agentOutputs: new Map(),
        },
        agentConfigs: ['story', 'request_dispatcher', 'vars_update'].map(makeConfig),
        endpoints: [makeEndpoint()],
        saveId: SAVE_ID,
        sourceTurnKey: `two-orders-indep-${String(untaggedReplace)}`,
      });
      const run = await orch.run();
      const hero = (await getCharacters(SAVE_ID))[0];
      if (untaggedReplace) {
        // 未标记 replace=100 归入最后一笔 order-b 拦截回滚，保留 order-a(+350) 与独立收入(+25) => 475
        expect(run.deliverySettlement?.outcomes.map((x) => [x.deliveryId, x.status])).toEqual([
          [a, 'committed'],
          [b, 'failed'],
        ]);
        expect(hero.money).toBe(475);
        expect(hero.inventory.find((i) => i.name === '银叶草')?.quantity).toBe(10);
      } else {
        // 两笔合法交付(+350, +50) + 独立收入(+25) => 525
        expect(run.deliverySettlement?.outcomes.map((x) => [x.deliveryId, x.status])).toEqual([
          [a, 'committed'],
          [b, 'committed'],
        ]);
        expect(hero.money).toBe(525);
        expect(hero.inventory.find((i) => i.name === '银叶草')?.quantity ?? 0).toBe(0);
      }
    }
  });

  it('计划构建后、锁内提交前余额发生变化时，commitDeliverySettlement 锁内净额复核拦截陈旧计划的 replace 并整笔回滚', async () => {
    await seedTurnState(20, 100);
    const staleChars = await getCharacters(SAVE_ID);

    // 1. 在余额为 100 时为 order-b 构建计划：replace=100 + delta=+50 在旧快照下能通过预检
    const collector = new DeliverySettlementCollector(SAVE_ID, 'stale-plan-turn');
    collector.recordDispatcherDeclarations({
      itemUpdateMarkers: [
        {
          type: 'item_update_request',
          rawContent: '',
          position: 0,
          bodyText: '交付 10 株',
          attributes: {
            target: '银叶草',
            operation: 'consume',
            quantity: '10',
            owner: '林远',
            deliveryId: 'order-b',
          },
        },
      ],
      charUpdateMarkers: [
        {
          type: 'char_update_request',
          rawContent: '',
          position: 10,
          bodyText: '收到报酬 50 金币',
          attributes: { target: '林远', deliveryId: 'order-b' },
        },
      ],
    });
    const stalePlan = buildDeliverySettlementPlan({
      collector,
      varsPatches: [
        {
          op: 'update_character',
          target: 'characters.林远',
          value: { money: 100 },
          metadata: { source: 'vars_update', deliveryId: 'order-b', order: 1 },
        },
        {
          op: 'remove_item',
          target: 'characters.林远',
          value: { name: '银叶草', quantity: 10 },
          metadata: { source: 'vars_update', deliveryId: 'order-b', order: 2 },
        },
        {
          op: 'update_character',
          target: 'characters.林远',
          value: { money: 50 },
          metadata: { source: 'vars_update', delta: true, deliveryId: 'order-b', order: 3 },
        },
      ],
      currentCharacters: staleChars,
    });
    expect(stalePlan.bundles).toHaveLength(1);
    const bundle = stalePlan.bundles[0];
    expect(bundle.preflightErrors).toEqual([]);
    expect(bundle.netContract).toBeDefined();

    // 2. 在 order-b 拿到写锁之前，库中余额已被先前事务推进至 450 金币（且仅剩 10 株）
    const sm = createStateManager(SAVE_ID);
    await sm.commitDomainCommand([
      {
        op: 'remove_item',
        target: 'characters.林远',
        value: { name: '银叶草', quantity: 10 },
        metadata: { source: 'test' },
      },
      {
        op: 'update_character',
        target: 'characters.林远',
        value: { money: 350 },
        metadata: { source: 'test', delta: true },
      },
    ]);
    expect((await getCharacters(SAVE_ID))[0].money).toBe(450);

    // 3. 直接调用 commitDeliverySettlement 提交陈旧计划：锁内按 live 余额 450 复核 netContract，必拦截并回滚 order-b
    const outcome = await sm.commitDeliverySettlement({
      sourceTurnKey: 'stale-plan-turn',
      deliveryId: bundle.deliveryId,
      patches: bundle.patches,
      questNames: bundle.questNames,
      itemNames: bundle.itemNames,
      receiptNames: bundle.receiptNames,
      preflightErrors: bundle.preflightErrors,
      netContract: bundle.netContract,
    });

    expect(outcome.status).toBe('failed');
    expect(outcome.errors.join('；')).toContain('报酬金额不符');
    expect(outcome.errors.join('；')).toContain('450');

    // 库内仍完整保留先前事务的 450 金币与剩余 10 株银叶草，未写入已结算账本且记入冲突
    const hero = (await getCharacters(SAVE_ID))[0];
    expect(hero.money).toBe(450);
    expect(hero.inventory.find((i) => i.name === '银叶草')?.quantity).toBe(10);
    const profile = await getProfile(SAVE_ID);
    expect(isDeliveryAlreadySettled(profile, SAVE_ID, 'stale-plan-turn', 'order-b')).toBe(false);
    expect(getDeliveryConflictsForTurn(profile, 'stale-plan-turn')).toHaveLength(1);
  });

  it('P1-15: rehearseDeliveryBundle 与 rehearseAndVerifyDeliveryBundle 支持同批 add_character 后操作并拦截已删角色', () => {
    const player = makePlayer({ money: 100 });
    const summoned = createDefaultCharacterState({
      id: 'npc-new-1',
      saveId: SAVE_ID,
      name: '新随从',
      type: 'npc',
      money: 0,
      inventory: [],
    });
    const addAndEquipPatches: StatePatch[] = [
      { op: 'add_character', target: 'characters.新随从', value: summoned },
      { op: 'add_item', target: 'characters.新随从', value: { name: '信物', quantity: 1 } },
      { op: 'update_character', target: 'characters.新随从', value: { money: 25 } },
    ];

    expect(rehearseDeliveryBundle(addAndEquipPatches, [player])).toEqual({ ok: true, errors: [] });

    const verified = rehearseAndVerifyDeliveryBundle({
      deliveryId: 'd-add-char',
      patches: addAndEquipPatches,
      beforeCharacters: [player],
      beforeProfile: { fp: 5, quests: {} },
    });
    expect(verified.ok).toBe(true);
    const afterNpc = verified.afterCharacters?.find((c) => c.name === '新随从');
    expect(afterNpc?.money).toBe(25);
    expect(afterNpc?.inventory.find((i) => i.name === '信物')?.quantity).toBe(1);

    // 移除角色后再对其操作 → 两者均拦截
    const removeThenTouch: StatePatch[] = [
      { op: 'add_character', target: 'characters.新随从', value: summoned },
      { op: 'remove_character', target: 'characters.新随从' },
      { op: 'add_item', target: 'characters.新随从', value: { name: '信物', quantity: 1 } },
    ];
    expect(rehearseDeliveryBundle(removeThenTouch, [player]).ok).toBe(false);
    expect(
      rehearseAndVerifyDeliveryBundle({
        deliveryId: 'd-remove-char',
        patches: removeThenTouch,
        beforeCharacters: [player],
        beforeProfile: { fp: 5, quests: {} },
      }).ok,
    ).toBe(false);
  });

  it('P2-26: set_variable profile.fp 在预演与 commitDeliverySettlement 真实提交一致直写 profile.fp', async () => {
    await seedTurnState(10, 0);
    const profileBefore = await getProfile(SAVE_ID);
    profileBefore.fp = 12;
    await updateProfile(profileBefore);

    const sm = createStateManager(SAVE_ID);
    const outcome = await sm.commitDeliverySettlement({
      sourceTurnKey: 'turn-fp-set',
      deliveryId: 'delivery-fp-set',
      patches: [{ op: 'set_variable', target: 'profile.fp', value: 20 }],
      netContract: {
        strict: true,
        moneyDeltas: [],
        fpDelta: { expectedDelta: 8 },
        itemDeltas: [],
        expectedEntities: [],
        questExpectations: [],
        allowedQuestNames: [],
        forbidQuestContradictions: true,
      },
    });

    expect(outcome.status).toBe('committed');
    const profileAfter = await getProfile(SAVE_ID);
    expect(profileAfter.fp).toBe(20);
    expect((profileAfter.variables as Record<string, any>)?.sys?.profile).toBeUndefined();

    // 非有限数字被拒且不污染 profile.fp
    const bad = await sm.commitDeliverySettlement({
      sourceTurnKey: 'turn-fp-set-bad',
      deliveryId: 'delivery-fp-set-bad',
      patches: [{ op: 'set_variable', target: 'profile.fp', value: Number.NaN }],
    });
    expect(bad.status).toBe('failed');
    expect((await getProfile(SAVE_ID)).fp).toBe(20);
  });
});
