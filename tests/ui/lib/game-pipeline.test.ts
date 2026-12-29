import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  EndpointBindingError,
  extractStoryOptions,
  GamePipeline,
  withImagePromptSystem,
} from '../../../src/ui/lib/game-pipeline';
import type { AgentConfig, ApiEndpoint, WorldBook } from '@engine/types/types';
import { patchAgentSettings } from '../../../src/ui/stores/agent-settings';
import type { AgentResult } from '@engine/types/types';
import { createCombatState } from '@engine/combat/sandbox/state';
import { getEntriesForAgent } from '@engine/content/worldbook-loader';
import { collectCompleteStoryTurns } from '@engine/memory/memory-context';
import { storyTurnSource } from '@engine/memory/story-memory-source';

import { installRuntimePack } from '../../../src/core/content/pack-runtime';
const leaseGuard = vi.hoisted(() => vi.fn(async () => true));
vi.mock('../../../src/ui/stores/content-store', () => ({
  useContentStore: () => ({
    ensurePackLeaseActive: leaseGuard,
    leaseMessage: '授权不可用',
    loadProjectDefaults: async () => ({ version: 1, agents: {} }),
  }),
}));
beforeEach(() => {
  leaseGuard.mockResolvedValue(true);
});
vi.mock('@engine/plot/plot-engine', () => ({
  preCheckPlot: vi.fn(async () => ({
    triggeredEvents: [{ title: '触发的事件' }],
    background: 'bg',
  })),
  postCheckPlot: vi.fn(async () => ({
    eventsUpdated: [],
    newEvents: [],
    outlineUpdated: false,
    worldLineChanged: false,
    changeLevel: 'none',
  })),
  // 🧵 主线细化（2026-09-09）：post 结算/揭示的解析面
  parsePostCheckOutput: vi.fn(() => ({
    worldLineChanged: false,
    changeLevel: 'none',
    outlineChanges: { action: 'none', changes: '' },
    eventUpdates: [],
    newChildEvents: [],
    threadUpdates: [],
    revealedNames: [],
  })),
  eventToMemory: vi.fn(() => ({
    content: 'mem',
    keywords: [],
    importance: 8,
    relatedCharacterIds: [],
    saveId: 's',
    createdAt: 0,
    realTimestamp: 0,
    timeRange: { start: '', end: '' },
    hiddenLine: '',
  })),
}));

vi.mock('@engine/persistence/database', () => ({
  getCharacters: vi.fn(async () => []),
  getDatabase: () => ({
    characterChronicle: { where: () => ({ equals: () => ({ toArray: async () => [] }) }) },
  }),
  getLatestPlotOutline: vi.fn(async () => undefined),
  getPlotEvents: vi.fn(async () => []),
  savePlotOutline: vi.fn(async () => {}),
  savePlotEvents: vi.fn(async () => {}),
  saveMemory: vi.fn(async () => {}),
  getPresets: vi.fn(async () => []),
  getStoryTurnSummaries: vi.fn(async () => []),
  getStoryArchives: vi.fn(async () => []),
  getMessages: vi.fn(async () => []),
  commitStoryTurnMemory: vi.fn(async () => true),
  getStoryArchiveRetries: vi.fn(async () => []),
  queueStoryArchiveRetries: vi.fn(async () => true),
  commitStoryArchiveRetry: vi.fn(async () => true),
  recordStoryArchiveRetryFailure: vi.fn(async () => true),
  splitLegacyStoryArchiveRetries: vi.fn(async () => 0),
  pruneStoryContextOrphans: vi.fn(async () => 0),
  getSaveProfile: vi.fn(async () => undefined),
}));

// 工坊 P2 (D5): EJS 差量落库走 createStateManager(...).commitChatState —— 拦下来验载荷
const {
  commitSpy,
  advanceTurnSpy,
  toastSpy,
  createSnapshotSpy,
  commitDomainCommandSpy,
  runCombatSandboxMock,
  loadCombatProtocolMock,
  getCombatSandboxMock,
  saveCombatSandboxMock,
  deleteCombatSandboxMock,
  callImagePromptAgentMock,
  summarizeAndSaveMock,
} = vi.hoisted(() => ({
  commitSpy: vi.fn(async () => ({
    success: true,
    patchesApplied: 0,
    eventsGenerated: [],
    errors: [] as string[],
  })),
  advanceTurnSpy: vi.fn(async () => {}),
  createSnapshotSpy: vi.fn(
    async () => ({ id: 'snap-pre-combat', reason: 'pre-combat', turn: 0 }) as any,
  ),
  toastSpy: vi.fn(),
  commitDomainCommandSpy: vi.fn(async () => {}),
  runCombatSandboxMock: vi.fn(),
  loadCombatProtocolMock: vi.fn(async () => '协议正文'),
  getCombatSandboxMock: vi.fn(async () => undefined),
  saveCombatSandboxMock: vi.fn(async () => {}),
  deleteCombatSandboxMock: vi.fn(async () => {}),
  callImagePromptAgentMock: vi.fn(),
  summarizeAndSaveMock: vi.fn(),
}));

vi.mock('@engine/state/state-manager', () => ({
  createStateManager: vi.fn(() => ({
    initializeCharacterDefinitions: vi.fn(async () => {}),
    commitCharacterUpdates: vi.fn(async () => []),
    commitChatState: commitSpy,
    advanceTurn: advanceTurnSpy,
    createSnapshot: createSnapshotSpy,
    commitDomainCommand: commitDomainCommandSpy,
  })),
}));

// 🆕 Phase 2 / C2：game-pipeline 改走沙盒后端 —— 动态 import 的沙盒模块整体替换为可编排 fake。
vi.mock('@engine/combat/sandbox/runner', () => ({
  runCombatSandbox: runCombatSandboxMock,
  // 管线还会引用这两个（续战补指派 / 空 transcript 重建开场）；缺了会让模块导入报错
  assignPlayerTurn: vi.fn(),
  buildCombatRosterText: vi.fn(() => '参战名单'),
}));
vi.mock('@engine/combat/sandbox/protocol', () => ({
  loadCombatProtocolText: loadCombatProtocolMock,
}));
vi.mock('@engine/combat/sandbox/persistence', () => ({
  getCombatSandbox: getCombatSandboxMock,
  saveCombatSandbox: saveCombatSandboxMock,
  deleteCombatSandbox: deleteCombatSandboxMock,
}));

vi.mock('@engine/image/image-prompt-agent', () => ({
  callImagePromptAgent: callImagePromptAgentMock,
}));

// Story v2 落库前向量化：只替换发请求的那一步，其余（向量核 / 拼接规则）用真实实现
const computeEmbeddingWithMetaMock = vi.hoisted(() => vi.fn());
vi.mock('@engine/memory/memory-store', async (importOriginal) => {
  const orig = await importOriginal<typeof import('@engine/memory/memory-store')>();
  computeEmbeddingWithMetaMock.mockImplementation(orig.computeEmbeddingWithMeta);
  return { ...orig, computeEmbeddingWithMeta: computeEmbeddingWithMetaMock };
});

vi.mock('@engine/memory/memory-summarizer', () => ({
  summarizeAndSave: summarizeAndSaveMock,
}));

vi.mock('../../../src/ui/stores/ui-store', () => ({
  useUIStore: () => ({ toast: toastSpy }),
}));

// 🖼 情景插画：三档分流只关心「有没有把标记喂给 store.generate」，store 本身另有测试
const { sceneImageStore } = vi.hoisted(() => ({
  sceneImageStore: {
    activeSaveId: 'save-test' as string | null,
    generate: vi.fn(async (_input: unknown) => ({ ok: true, id: 'simg_1' }) as any),
  },
}));

vi.mock('../../../src/ui/stores/scene-image-store', () => ({
  useSceneImageStore: () => sceneImageStore,
}));

// 🆕 T4：invalidatePromptSessions 的唯一职责 = 把本 pipeline 的 saveId 交给引擎清理。
// mock 掉引擎模块，直接 spy 收到的入参（断言「只清对应 saveId」）。
const { invalidatePromptSessionSpy } = vi.hoisted(() => ({
  invalidatePromptSessionSpy: vi.fn(),
}));

vi.mock('@engine/prompts/prompt-session-assembler', () => ({
  invalidatePromptSession: invalidatePromptSessionSpy,
}));

// 世界书数据源：loadActiveWorldBooks 读 worldbook-store + 文件兜底。默认空库（与此前
// 「无 activePinia → catch 返回 []」等价），兜底原样返回 store 里的书（不发 fetch）。
const { worldBookStoreState } = vi.hoisted(() => ({
  worldBookStoreState: { books: [] as unknown[] },
}));

vi.mock('../../../src/ui/stores/worldbook-store', () => ({
  useWorldBookStore: () => ({
    init: async () => undefined,
    get books() {
      return worldBookStoreState.books;
    },
  }),
}));

vi.mock('@engine/content/builtin-worldbooks', () => ({
  loadWorldBooksWithFallback: vi.fn(async (books: unknown[]) => books),
}));

import { preCheckPlot, postCheckPlot } from '@engine/plot/plot-engine';

function makeGameStore(overrides: Record<string, any> = {}) {
  return {
    // 🔴 必须与 makePipeline 的 saveId 一致：COR-02 之后管线拿它判「本轮结果还属不属于
    // 当前打开的存档」，对不上就丢弃正文 —— 桩里漏了这一格，7 条既有用例会一起变红。
    activeSaveId: 'save-test',
    messages: [],
    characters: [],
    saveProfile: null,
    activePlotEvents: [],
    recentMemories: [],
    gameTime: null,
    activeSave: null,
    isGenerating: false,
    agentLog: [],
    // 真 store 的 addMessage 会把落库的那条消息交回来（情景插画要它的 id/turn，D2）
    addMessage: vi.fn((content: string, role: string) => ({
      id: 'msg_stub',
      role,
      content,
      timestamp: 0,
      turn: 1,
    })),
    addSystemMessage: vi.fn(),
    setStoryTurnStatus: vi.fn(async (_source, _status, _key, isCurrent, onCommitStart) => {
      if (!isCurrent()) return false;
      onCommitStart?.();
      return true;
    }),
    setPendingOptions: vi.fn(),
    clearAgentLog: vi.fn(),
    startAgentLogTurn: vi.fn(),
    finishAgentLogTurn: vi.fn(),
    flushAgentLogWrites: vi.fn(async () => {}),
    agentLogHistory: [],
    clearAllAgentStatus: vi.fn(),
    startAgentActivityRun: vi.fn(() => 'activity-test'),
    finishAgentActivityRun: vi.fn(),
    markAgentActivityStopping: vi.fn(),
    recordAgentToolActivity: vi.fn(),
    updateAgentStatus: vi.fn(),
    clearAgentStatus: vi.fn(),
    addAgentLogEntry: vi.fn(),
    refreshFromDb: vi.fn(async () => {}),
    // 🆕 C6 战斗接线：数据源 = CombatState；默认不续写（模拟玩家不点「继续」）
    enterCombat: vi.fn(),
    exitCombat: vi.fn(),
    setCombatReady: vi.fn(),
    setCombatState: vi.fn(),
    appendCombatFlow: vi.fn(),
    combatFlow: [],
    // 逐单位回合循环 + agent 式对话流（思考/工具/流式）用到的 store 方法
    clearCombatStream: vi.fn(),
    appendCombatStream: vi.fn(),
    finalizeCombatStream: vi.fn(),
    appendCombatTool: vi.fn(),
    beginCombatReasoning: vi.fn(),
    appendCombatReasoning: vi.fn(),
    finalizeCombatReasoning: vi.fn(),
    setCombatBusy: vi.fn(),
    awaitCombatSettlement: vi.fn(async () => null),
    requestCombatContinue: vi.fn(),
    clearCombatContinue: vi.fn(),
    markOpeningPromptConsumed: vi.fn(async () => true),
    releaseOpeningPromptClaim: vi.fn(async () => true),
    recordEjsVarsRejection: vi.fn(),
    ...overrides,
  } as any;
}

function makeSettingsStore(settingsOverrides: Record<string, any> = {}) {
  return {
    settings: {
      apiPool: [],
      // 图像生成三档开关。默认 `'manual'` 与 `getDefaults()` 一致 —— 桩里写 `'auto'`
      // 会让每条测试用例都悄悄走上花钱那条路
      imageGenMode: 'manual',
      imageMaxRating: 'general',
      // Q-18: per-Agent 设置合并成一张 `agents` 表（此前是 10 张并行 map，
      // 而且这份桩少列了 agentDirty / agentHistoryLayers / agentHistorySlice ——
      // 那正是「加一张 map 要改七处」的代价）
      agents: {},
      ...settingsOverrides,
    },
  } as any;
}

function makePipeline(
  gameOverrides: Record<string, any> = {},
  settingsOverrides: Record<string, any> = {},
) {
  return new GamePipeline({
    gameStore: makeGameStore(gameOverrides),
    settingsStore: makeSettingsStore(settingsOverrides),
    saveId: 'save-test',
  });
}

function makeResult(agentId: string, rawResponse: string): AgentResult {
  return { agentId, output: rawResponse, rawResponse, tokensUsed: 0, cacheHit: false, duration: 0 };
}

describe('loadPresets —— 条目开关覆写层', () => {
  const rowOf = (id: string, extra: Record<string, unknown> = {}) => ({
    id,
    name: id,
    settings: {
      prompts: [
        { identifier: 'a', content: 'A', enabled: true },
        { identifier: 'b', content: 'B', enabled: false },
      ],
    },
    createdAt: 1,
    updatedAt: 1,
    ...extra,
  });

  it('出厂行（带播种指纹）与内置直出预设套用覆写；原始行不被改；未知 identifier 忽略', async () => {
    const { getPresets } = await import('@engine/persistence/database');
    const factory = rowOf('factory-story', { factorySeedHash: 'seed-1' });
    const snapshot = JSON.parse(JSON.stringify(factory));
    vi.mocked(getPresets).mockResolvedValueOnce([factory] as never);
    const { createDirectPreset } = await import('@engine/prompts/direct-prompt');
    const builtin = createDirectPreset();
    const builtinEntry = (
      builtin.settings.prompts as Array<{ identifier: string; enabled?: boolean }>
    ).find((p) => p.enabled !== false && !p.identifier.startsWith('story_zone_'))!;
    const pipeline = makePipeline(
      {},
      {
        presetEntryToggles: {
          'factory-story': { a: false, b: true, ghost: true },
          [builtin.id]: { [builtinEntry.identifier]: false },
        },
      },
    );

    const { presets } = await (pipeline as any).loadPresets();

    const loaded = presets.find((p: { id: string }) => p.id === 'factory-story');
    expect(loaded.settings.prompts.map((p: any) => [p.identifier, p.enabled])).toEqual([
      ['a', false],
      ['b', true],
    ]);
    expect(loaded.factorySeedHash).toBe('seed-1');
    expect(factory).toEqual(snapshot);
    const loadedBuiltin = presets.find((p: { id: string }) => p.id === builtin.id);
    expect(
      loadedBuiltin.settings.prompts.find((p: any) => p.identifier === builtinEntry.identifier)
        .enabled,
    ).toBe(false);
  });

  it('玩家预设（无指纹、非内容所有）不吃覆写层', async () => {
    const { getPresets } = await import('@engine/persistence/database');
    vi.mocked(getPresets).mockResolvedValueOnce([rowOf('mine')] as never);
    const pipeline = makePipeline({}, { presetEntryToggles: { mine: { a: false } } });

    const { presets } = await (pipeline as any).loadPresets();

    const loaded = presets.find((p: { id: string }) => p.id === 'mine');
    expect(loaded.settings.prompts[0].enabled).toBe(true);
  });

  it('🔴 登记过的出厂行即使没有播种指纹也吃覆写层（管线目录登记出厂 id，R7 回归）', async () => {
    const { getPresets } = await import('@engine/persistence/database');
    const { registerFactoryPresetIds } = await import('../../../src/ui/lib/preset-catalog');
    vi.mocked(getPresets).mockResolvedValueOnce([rowOf('factory-plain')] as never);
    registerFactoryPresetIds(['factory-plain']);
    try {
      const pipeline = makePipeline({}, { presetEntryToggles: { 'factory-plain': { a: false } } });
      const { presets } = await (pipeline as any).loadPresets();
      const loaded = presets.find((p: { id: string }) => p.id === 'factory-plain');
      expect(loaded.settings.prompts[0].enabled).toBe(false);
    } finally {
      registerFactoryPresetIds([]);
    }
  });
});

describe('预设目录工厂（R7）', () => {
  it('管线目录与设置页共用的工厂同输入同输出（含出厂 id 与内置直出预设）', async () => {
    const { buildUiPresetCatalog, registerFactoryPresetIds } =
      await import('../../../src/ui/lib/preset-catalog');
    const rows = [
      { id: 'factory-x', name: 'x', settings: {}, createdAt: 1, updatedAt: 1 },
      { id: 'mine', name: 'mine', settings: {}, createdAt: 1, updatedAt: 1 },
    ];
    const defaults = { story: { presetId: 'factory-y' } };
    registerFactoryPresetIds(['factory-x']);
    try {
      const fromPipeline = (makePipeline() as any).presetCatalog(rows, defaults);
      expect(fromPipeline).toEqual(buildUiPresetCatalog(rows as never, defaults));
      const factory = fromPipeline.find((e: any) => e.preset.id === 'factory-x');
      expect(factory.readonly).toBe(true);
      expect(fromPipeline.some((e: any) => e.origin === 'builtin')).toBe(true);
    } finally {
      registerFactoryPresetIds([]);
    }
  });
});

describe('direct preset defaults', () => {
  it.each(['direct', 'direct_cached'])(
    'uses the %s project preset after settings initialization',
    (mode) => {
      const pipeline = makePipeline(
        {},
        {
          directInitialized: true,
          directCachedInitialized: true,
          apiPool: [
            { id: 'ep', model: 'test', baseUrl: 'http://localhost:1234/v1', apiType: 'chat' },
          ],
        },
      );
      (pipeline as any).generationMode = mode;
      const configs = (pipeline as any).buildAgentConfigs(
        {
          direct_main: { presetId: 'author-direct' },
          direct_cached: { presetId: 'author-cached' },
        },
        undefined,
        true,
        ['author-direct', 'author-cached'].map((id) => ({
          id,
          name: id,
          settings: {},
          createdAt: 0,
          updatedAt: 0,
        })),
      ) as AgentConfig[];
      expect(configs.find((config) => config.agentId === 'direct_main')?.presetId).toBe(
        mode === 'direct_cached' ? 'author-cached' : 'author-direct',
      );
    },
  );
});

describe('story 预设解析（经 preset-resolution）', () => {
  const storyPreset = (id: string) => ({ id, name: id, settings: {}, createdAt: 0, updatedAt: 0 });

  it.each([
    ['空选择', ''],
    ['失效选择', 'deleted-preset'],
  ])('%s → 落到内容默认，而不是带着查不到的 id 去组装', (_label, selection) => {
    const pipeline = makePipeline({}, { activePresetId: selection });
    const configs = (pipeline as any).buildAgentConfigs(
      { story: { presetId: 'pack-main' } },
      undefined,
      false,
      [storyPreset('pack-first'), storyPreset('pack-main')],
    ) as AgentConfig[];
    expect(configs.find((config) => config.agentId === 'story')?.presetId).toBe('pack-main');
  });

  it('有效选择 → 用玩家选的那条', () => {
    const pipeline = makePipeline({}, { activePresetId: 'mine' });
    const configs = (pipeline as any).buildAgentConfigs(
      { story: { presetId: 'pack-main' } },
      undefined,
      false,
      [storyPreset('pack-main'), storyPreset('mine')],
    ) as AgentConfig[];
    expect(configs.find((config) => config.agentId === 'story')?.presetId).toBe('mine');
  });
});

describe('侧链 Agent 调试调用身份', () => {
  it('同名调用有独立序号，战斗主持人与敌方也按 agentId 分开记录', async () => {
    const addAgentLogEntry = vi.fn();
    const pipeline = makePipeline({ addAgentLogEntry });
    const factory = (pipeline as any).getClientFactory('run-debug');
    const endpoint: ApiEndpoint = {
      id: 'ep',
      name: 'DeepSeek',
      provider: 'deepseek',
      baseUrl: 'https://api.example.test/v1',
      apiKey: 'key',
      defaultModel: 'model',
      models: ['model'],
      timeout: 1000,
    };
    const originalFetch = globalThis.fetch;
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      headers: new Headers(),
      json: async () => ({
        choices: [{ message: { content: 'ok' }, finish_reason: 'stop' }],
        usage: { total_tokens: 1 },
      }),
      text: async () => '',
    } as Response);

    try {
      await factory('entity_gen', endpoint, 'save-test').chat({
        messages: [{ role: 'user', content: 'first' }],
      });
      await factory('entity_gen', endpoint, 'save-test').chat({
        messages: [{ role: 'user', content: 'second' }],
      });
      await factory('combat', endpoint, 'save-test').chat({
        messages: [{ role: 'user', content: 'host' }],
      });
    } finally {
      globalThis.fetch = originalFetch;
    }

    expect(addAgentLogEntry).toHaveBeenCalledTimes(3);
    const ids = addAgentLogEntry.mock.calls.map(([entry]) => entry.invocationId);
    expect(ids).toEqual(['run-debug:entity_gen:1', 'run-debug:entity_gen:2', 'run-debug:combat:1']);
    expect(addAgentLogEntry.mock.calls.slice(2).map(([entry]) => entry.agentId)).toEqual([
      'combat',
    ]);
  });
});

describe('sendOpeningPrompt', () => {
  it('Stop keeps input locked until pending work drains and rejects an overlapping run', async () => {
    const game = makeGameStore();
    const pipeline = new GamePipeline({
      gameStore: game,
      settingsStore: makeSettingsStore(),
      saveId: 'save-test',
    });
    let release!: () => void;
    const pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    vi.spyOn(pipeline as any, 'buildContext').mockImplementation(() => {
      (pipeline as any).pendingPlotTasks.push(pending);
      throw new Error('early failure with pending work');
    });
    const running = pipeline.run('first');
    await vi.waitFor(() => expect((pipeline as any).buildContext).toHaveBeenCalledOnce());
    pipeline.abort();
    const locked = game.isGenerating;
    const overlapping = pipeline.run('second');
    release();
    await Promise.all([running, overlapping]);
    expect(locked).toBe(true);
    expect((pipeline as any).buildContext).toHaveBeenCalledTimes(1);
    expect(game.isGenerating).toBe(false);
  });
  it('two pipeline instances sharing one save generate the opening only once', async () => {
    let consumed = false;
    const gameStore = makeGameStore({
      openingPrompt: 'OPENING',
      markOpeningPromptConsumed: vi.fn(async () => {
        if (consumed) return false;
        consumed = true;
        return true;
      }),
    });
    const options = {
      gameStore,
      settingsStore: makeSettingsStore(),
      saveId: 'save-test',
    };
    const first = new GamePipeline(options);
    const second = new GamePipeline(options);
    const firstRun = vi.spyOn(first, 'run').mockResolvedValue(true);
    const secondRun = vi.spyOn(second, 'run').mockResolvedValue(true);

    await Promise.all([first.sendOpeningPrompt(), second.sendOpeningPrompt()]);

    expect(firstRun.mock.calls.length + secondRun.mock.calls.length).toBe(1);
    expect(gameStore.markOpeningPromptConsumed).toHaveBeenCalledTimes(1);
  });

  it('releases the claim when the run produced no narrative at all', async () => {
    // API 一次抽风不该把开场永久烧掉 —— 玩家会拿到一个只有自己那句话、没法重来的存档。
    const gameStore = makeGameStore({ openingPrompt: 'OPENING' });
    const pipeline = new GamePipeline({
      gameStore,
      settingsStore: makeSettingsStore(),
      saveId: 'save-test',
    });
    vi.spyOn(pipeline, 'run').mockImplementation(async () => {
      gameStore.messages.push({ id: 'u1', role: 'user', content: 'OPENING' });
      return false;
    });

    await pipeline.sendOpeningPrompt();

    expect(gameStore.releaseOpeningPromptClaim).toHaveBeenCalledTimes(1);
  });

  it('keeps the claim when narrative already landed, and never re-renders the same user line', async () => {
    // 已经有叙事时重跑会把那段再写一遍；用户消息也已落库，重试不能重复插入。
    const gameStore = makeGameStore({
      openingPrompt: 'OPENING',
      messages: [
        { id: 'u1', role: 'user', content: 'OPENING' },
        { id: 'a1', role: 'assistant', content: '晨光落在石阶上。' },
      ],
    });
    const pipeline = new GamePipeline({
      gameStore,
      settingsStore: makeSettingsStore(),
      saveId: 'save-test',
    });
    const run = vi.spyOn(pipeline, 'run').mockResolvedValue(false);

    await pipeline.sendOpeningPrompt();

    expect(run).toHaveBeenCalledWith('OPENING', undefined, false);
    expect(gameStore.releaseOpeningPromptClaim).not.toHaveBeenCalled();
  });

  it('开局清单已落库的新档仍把开场提示词作为首条用户消息发送', async () => {
    const gameStore = makeGameStore({
      openingPrompt: 'OPENING',
      activeSave: { id: 'save-test', metadata: { startLoadoutPersisted: true } },
    });
    const pipeline = new GamePipeline({
      gameStore,
      settingsStore: makeSettingsStore(),
      saveId: 'save-test',
    });
    const run = vi.spyOn(pipeline, 'run').mockResolvedValue(true);

    await pipeline.sendOpeningPrompt();

    expect(run).toHaveBeenCalledWith('OPENING', undefined, true);
  });
});

describe('loadActiveWorldBooks — 装入与权限（内容计划 §7.1）', () => {
  const entry = (uid: string, enabled = true) => ({
    uid,
    name: `条目${uid}`,
    content: `正文${uid}`,
    enabled,
    key: [],
    keysecondary: [],
    selectiveLogic: 0,
    order: 0,
    position: 0,
    extra: { lore: { audiences: ['story', 'entity_gen'] } },
  });

  beforeEach(() => {
    worldBookStoreState.books = [];
  });

  it.each(['fated:system_core/core', 'placeholder:system_core/default', 'user:system_core/custom'])(
    '存档选中的内置命定核心条目 → story 与 entity_gen 读得到，request_dispatcher 读不到（uid %s）',
    async (uid) => {
      worldBookStoreState.books = [
        {
          id: 'system_core',
          name: '命定核心',
          partition: 'system_core',
          builtIn: true,
          entries: [entry(uid, false)],
        },
      ];
      const pipeline = makePipeline({
        activeSave: { metadata: { enabledWorldBookEntries: [uid] } },
      });

      const books: WorldBook[] = await (pipeline as any).loadActiveWorldBooks();
      const uidsFor = (agentId: string) =>
        getEntriesForAgent(agentId, books)
          .filter((e) => e.enabled)
          .map((e) => e.uid);
      expect(uidsFor('story')).toEqual([uid]);
      expect(uidsFor('entity_gen')).toEqual([uid]);
      expect(uidsFor('request_dispatcher')).toEqual([]);
    },
  );

  it('旧模式（开关关闭）消费新版包：读取范围逐条目生效，不需要书级声明', async () => {
    worldBookStoreState.books = [
      {
        id: 'new_pack',
        name: '新版包书',
        partition: 'world_setting',
        entries: [
          { ...entry('fated:world_setting/story'), extra: { lore: { audiences: ['story'] } } },
          {
            ...entry('fated:world_setting/entity'),
            extra: { lore: { audiences: ['entity_gen'] } },
          },
        ],
      },
    ];
    const pipeline = makePipeline();
    const books: WorldBook[] = await (pipeline as any).loadActiveWorldBooks();
    const uidsFor = (agentId: string) =>
      getEntriesForAgent(agentId, books)
        .filter((e) => e.enabled)
        .map((e) => e.uid);
    expect(uidsFor('story')).toEqual(['fated:world_setting/story']);
    expect(uidsFor('entity_gen')).toEqual(['fated:world_setting/entity']);
    expect(uidsFor('lore_select')).toEqual([]);
  });

  it('loadWorldBookSets：过滤前、过滤后两份同一份存档白名单，开关只影响过滤后那份', async () => {
    worldBookStoreState.books = [
      {
        id: 'character',
        name: '人物',
        partition: 'character',
        builtIn: true,
        entries: [
          {
            ...entry('fated:character/picked'),
            extra: { lore: { audiences: ['story', 'entity_gen'], nsfw: true } },
          },
          entry('fated:character/unpicked'),
        ],
      },
    ];
    const pipeline = makePipeline({
      activeSave: { metadata: { enabledWorldBookEntries: ['fated:character/picked'] } },
    });
    const off = await (pipeline as any).loadWorldBookSets(false);
    const uids = (books: WorldBook[]) => books.flatMap((b) => b.entries.map((e) => e.uid));
    // 没选过的角色两份都不出现（旧档冻结不会带进它）
    expect(uids(off.sourceBooks)).toEqual(['fated:character/picked']);
    // 开关关闭：整条标记的露骨条目只从过滤后那份剔除
    expect(uids(off.books)).toEqual([]);
    // 开关为开：过滤后的书即全部，不另给过滤前那份
    const on = await (pipeline as any).loadWorldBookSets(true);
    expect(on.sourceBooks).toBeUndefined();
    expect(uids(on.books)).toEqual(['fated:character/picked']);
  });

  it('loadWorldBookSets 读失败：两份同为空，不退回到过滤后的书', async () => {
    const pipeline = makePipeline();
    Object.defineProperty(worldBookStoreState, 'books', {
      configurable: true,
      get() {
        throw new Error('读失败');
      },
    });
    try {
      const sets = await (pipeline as any).loadWorldBookSets(false);
      expect(sets).toEqual({ books: [], sourceBooks: [] });
    } finally {
      Object.defineProperty(worldBookStoreState, 'books', {
        configurable: true,
        writable: true,
        value: [],
      });
    }
  });

  it('buildAgentConfigs 不再带世界书清单', () => {
    const pipeline = makePipeline();
    const configs = (pipeline as any).buildAgentConfigs({});
    for (const config of configs) expect(config).not.toHaveProperty('worldBookIds');
  });
});

describe('buildAgentConfigs — combat 侧链装配', () => {
  it('agentConfigs 包含 combat，systemPrompt 来自设置覆写', () => {
    const pipeline = makePipeline();
    const settings = (pipeline as any).settings.settings;
    patchAgentSettings(settings, 'combat', {
      systemPrompt: '你是战斗决策 Agent（设置页覆写）',
    });

    const configs = (pipeline as any).buildAgentConfigs({});
    const combat = configs.find((config: any) => config.agentId === 'combat');

    expect(combat).toBeDefined();
    expect(combat.systemPrompt).toBe('你是战斗决策 Agent（设置页覆写）');
  });

  it('未覆写时 systemPrompt 回落默认层（agent-config.json 的 combat）', () => {
    const pipeline = makePipeline();
    const defaultPrompt = '你是战斗决策 Agent。';

    const configs = (pipeline as any).buildAgentConfigs({
      combat: { systemPrompt: defaultPrompt },
    });
    const combat = configs.find((config: any) => config.agentId === 'combat');

    expect(combat).toBeDefined();
    expect(combat.systemPrompt).toBe(defaultPrompt);
  });
});

describe('buildAgentConfigs / buildEndpoints —— Delta 会话两个配置面（T4）', () => {
  it.each([
    [undefined, 600_000],
    [45_000, 45_000],
  ])('正文沿用连接超时设置 %s，缺省时等待十分钟', (timeoutMs, expected) => {
    const pipeline = makePipeline({}, { apiPool: [{ id: 'ep1', model: 'm', timeoutMs }] });
    const configs = (pipeline as any).buildAgentConfigs({});
    expect(configs.find((config: AgentConfig) => config.agentId === 'story').timeout).toBe(
      expected,
    );
  });

  it('buildAgentConfigs 把覆写层 tailPrompt 灌进 AgentConfig', () => {
    const pipeline = makePipeline();
    const settings = (pipeline as any).settings.settings;
    patchAgentSettings(settings, 'story', { tailPrompt: '请用简体中文作答' });

    const configs = (pipeline as any).buildAgentConfigs({});
    const story = configs.find((config: any) => config.agentId === 'story');

    expect(story.tailPrompt).toBe('请用简体中文作答');
  });

  it('buildAgentConfigs 未配置 tailPrompt → undefined（不发该字段）', () => {
    const pipeline = makePipeline();
    const configs = (pipeline as any).buildAgentConfigs({});
    const story = configs.find((config: any) => config.agentId === 'story');

    expect(story.tailPrompt).toBeUndefined();
  });

  it('buildEndpoints 把 ApiEntry.contextWindowTokens 灌进 ApiEndpoint', () => {
    const pipeline = makePipeline(
      {},
      {
        apiPool: [{ id: 'ep1', name: 'ep', model: 'm', contextWindowTokens: 128000 }],
      },
    );

    const endpoints = (pipeline as any).buildEndpoints();
    expect(endpoints[0].contextWindowTokens).toBe(128000);
  });

  it('buildEndpoints 对非正整数 contextWindowTokens 归一化为 undefined', () => {
    const pipeline = makePipeline(
      {},
      {
        apiPool: [
          { id: 'ep1', name: 'ep', model: 'm', contextWindowTokens: 0 },
          { id: 'ep2', name: 'ep', model: 'm', contextWindowTokens: -5 },
          { id: 'ep3', name: 'ep', model: 'm', contextWindowTokens: 1.5 },
          { id: 'ep4', name: 'ep', model: 'm', contextWindowTokens: 'big' as any },
        ],
      },
    );

    const endpoints = (pipeline as any).buildEndpoints();
    expect(endpoints.map((e: any) => e.contextWindowTokens)).toEqual([
      undefined,
      undefined,
      undefined,
      undefined,
    ]);
  });

  it('🆕 invalidatePromptSessions 只清本 pipeline 的 saveId', () => {
    invalidatePromptSessionSpy.mockClear();
    const pipeline = new GamePipeline({
      gameStore: makeGameStore(),
      settingsStore: makeSettingsStore(),
      saveId: 'save-T4',
    });

    pipeline.invalidatePromptSessions();

    expect(invalidatePromptSessionSpy).toHaveBeenCalledTimes(1);
    expect(invalidatePromptSessionSpy).toHaveBeenCalledWith('save-T4');
  });
});

describe('extractStoryOptions', () => {
  it('提取 <options> 块并剥离正文', () => {
    const raw = `夜色渐深，酒馆内人声鼎沸。

<options>
1. 走向吧台，向老板打听消息
2. 找个角落坐下，观察周围的人
3. 直接上二楼寻找线索
4. 离开酒馆，前往港口
</options>`;
    const { content, options } = extractStoryOptions(raw);
    expect(options).toEqual([
      '走向吧台，向老板打听消息',
      '找个角落坐下，观察周围的人',
      '直接上二楼寻找线索',
      '离开酒馆，前往港口',
    ]);
    expect(content).toBe('夜色渐深，酒馆内人声鼎沸。');
    expect(content).not.toContain('<options>');
  });

  it('无 options 块时原样返回', () => {
    const raw = '平静的一天过去了。';
    const { content, options } = extractStoryOptions(raw);
    expect(content).toBe(raw);
    expect(options).toEqual([]);
  });

  it('兼容中文顿号/括号序号分隔', () => {
    const raw = `正文。
<options>
1、选项甲
2) 选项乙
3．选项丙
</options>`;
    const { options } = extractStoryOptions(raw);
    expect(options).toEqual(['选项甲', '选项乙', '选项丙']);
  });

  it('忽略非序号行（空行/说明文字）', () => {
    const raw = `正文。
<options>

以下是可选行动：
1. 有效选项
</options>`;
    const { options } = extractStoryOptions(raw);
    expect(options).toEqual(['有效选项']);
  });

  it('options 块在正文中间时正确剥离且不留多余空行', () => {
    const raw = `第一段。

<options>
1. 选项
</options>

第二段。`;
    const { content } = extractStoryOptions(raw);
    expect(content).toBe('第一段。\n\n第二段。');
  });

  it('剥离 <maintext> 包裹标签（2026-08-02 修：正文标签泄漏）', () => {
    const raw = `<maintext>妲丽安轻轻推开门，月光洒进屋内。

她望向窗边。</maintext>

<options>
1. 上前搭话
2. 保持沉默
</options>`;
    const { content } = extractStoryOptions(raw);
    expect(content).not.toContain('<maintext>');
    expect(content).not.toContain('</maintext>');
    expect(content).toContain('妲丽安轻轻推开门');
    expect(content).toContain('她望向窗边');
  });

  it('无 maintext 包裹时原样保留正文', () => {
    const raw = '平静的一天过去了。';
    const { content } = extractStoryOptions(raw);
    expect(content).toBe(raw);
  });

  it('🔴 回归: 未闭合 <maintext>（AI 只写开标签）也要剥离', () => {
    // 真机 2026-08-02: 模型输出只有 `<maintext>` 开头、无 `</maintext>` 闭合，
    // 旧正则要求闭合标签才匹配 → 标签原样漏进 message。
    const raw = `<maintext>寒冷先于意识抵达。

你睁开眼睛。

奥利雅思("这个世界到底是什么地方？")

<dalian name="妲丽安" mood="思考"> 阿斯塔利亚。 </dalian></maintext>`;
    const { content } = extractStoryOptions(raw);
    expect(content).not.toContain('<maintext>');
    expect(content).not.toContain('</maintext>');
    expect(content).toContain('寒冷先于意识抵达');
    expect(content).toContain('你睁开眼睛');
  });

  it('未闭合 maintext + 带 <options> 时正文剥干净、选项独立提取', () => {
    const raw = `<maintext>正文第一句。

有人来了。

\`\`\`

<options>
1. 上前查看
2. 保持距离
</options>`;
    const { content, options } = extractStoryOptions(raw);
    expect(content).not.toContain('<maintext>');
    expect(content).not.toContain('<options>');
    expect(options).toEqual(['上前查看', '保持距离']);
    expect(content).toContain('正文第一句');
  });
});

describe('buildContext — plotSettings (步5)', () => {
  it('captures the current worldbook history setting for each turn', () => {
    const pipeline = makePipeline({}, { loreHistoryMessages: 12 });
    const first = (pipeline as any).buildContext('first');
    expect(first.loreHistoryMessages).toBe(12);
    (pipeline as any).settings.settings.loreHistoryMessages = 0;
    expect((pipeline as any).buildContext('next').loreHistoryMessages).toBe(0);
    expect(first.loreHistoryMessages).toBe(12);
  });

  it('当前输入只进入 userInput，不混入既有历史', () => {
    const pipeline = makePipeline({
      messages: [
        { id: 'u1', role: 'user', content: '上一轮输入', timestamp: 1 },
        { id: 'a1', role: 'assistant', content: '上一轮正文', timestamp: 2 },
      ],
    });

    const ctx = (pipeline as any).buildContext('当前输入');

    expect(ctx.userInput).toBe('当前输入');
    expect(ctx.history.map((message: { content: string }) => message.content)).toEqual([
      '上一轮输入',
      '上一轮正文',
    ]);
  });

  it('重试时从历史排除触发消息，只通过 userInput 注入一次', () => {
    const pipeline = makePipeline({
      messages: [
        { id: 'u1', role: 'user', content: '上一轮输入', timestamp: 1 },
        { id: 'a1', role: 'assistant', content: '上一轮正文', timestamp: 2 },
        { id: 'u2', role: 'user', content: '需要重试的输入', timestamp: 3 },
      ],
    });

    const ctx = (pipeline as any).buildContext('需要重试的输入', 'u2');

    expect(ctx.userInput).toBe('需要重试的输入');
    expect(ctx.history.map((message: { id: string }) => message.id)).toEqual(['u1', 'a1']);
    expect(
      ctx.history.filter((message: { content: string }) => message.content === '需要重试的输入'),
    ).toHaveLength(0);
  });

  it('读取 activeSave.metadata.plotSettings', () => {
    const plotSettings = {
      mode: 'main',
      tabooContent: 'NTR',
      main: {
        durationYears: 3,
        allowNonWorldbookNpc: true,
        genrePreference: ['combat'],
        customPreference: '',
      },
    };
    const pipeline = makePipeline({
      activeSave: { id: 'save-test', metadata: { plotSettings } },
    });
    const ctx = (pipeline as any).buildContext('输入');
    expect(ctx.plotSettings).toEqual(plotSettings);
  });

  it('老存档无 plotSettings 字段 → off 兜底', () => {
    const pipeline = makePipeline({
      activeSave: { id: 'save-test', metadata: { characterName: '主角' } },
    });
    const ctx = (pipeline as any).buildContext('输入');
    expect(ctx.plotSettings).toEqual({ mode: 'off', tabooContent: '' });
  });

  it('无 activeSave → off 兜底', () => {
    const pipeline = makePipeline({ activeSave: null });
    const ctx = (pipeline as any).buildContext('输入');
    expect(ctx.plotSettings.mode).toBe('off');
  });
});

describe('buildContext — openingPrompt 与开局清单落库标记', () => {
  it('新档（startLoadoutPersisted）不再供 openingPrompt', () => {
    const pipeline = makePipeline({
      openingPrompt: 'OPENING',
      activeSave: { id: 'save-test', metadata: { startLoadoutPersisted: true } },
    });
    const ctx = (pipeline as any).buildContext('输入');
    expect(ctx.openingPrompt).toBeUndefined();
  });

  it('旧档缺标记时照旧供 openingPrompt', () => {
    const pipeline = makePipeline({
      openingPrompt: 'OPENING',
      activeSave: { id: 'save-test', metadata: { characterName: '主角' } },
    });
    const ctx = (pipeline as any).buildContext('输入');
    expect(ctx.openingPrompt).toBe('OPENING');
  });

  const ACCEPTED_TURN = [
    { id: 'u1', role: 'user', content: 'OPENING', storyTurnStatus: 'accepted' },
    { id: 'a1', role: 'assistant', content: '开局正文', storyTurnStatus: 'accepted' },
  ];

  function legacyPipeline(
    mode: 'agent' | 'direct' | 'direct_cached',
    consumed: boolean,
    messages: unknown[] = ACCEPTED_TURN,
  ) {
    const pipeline = makePipeline({
      openingPrompt: 'OPENING',
      messages,
      activeSave: {
        id: 'save-test',
        metadata: { characterName: '主角', openingPromptConsumed: consumed },
      },
    });
    (pipeline as any).generationMode = mode;
    return pipeline;
  }

  it.each(['direct', 'direct_cached'] as const)(
    '旧档 %s 模式开局提示词已认领且已有被接纳正文后不再供值',
    (mode) => {
      const ctx = (legacyPipeline(mode, true) as any).buildContext('第三轮输入');
      expect(ctx.openingPrompt).toBeUndefined();
    },
  );

  it.each(['direct', 'direct_cached'] as const)(
    '旧档 %s 模式已认领但开局回合从未被接纳（首轮中断）时仍供原文',
    (mode) => {
      const ctx = (
        legacyPipeline(mode, true, [
          { id: 'u1', role: 'user', content: 'OPENING', storyTurnStatus: 'failed' },
          { id: 'a1', role: 'assistant', content: '半截正文', storyTurnStatus: 'failed' },
        ]) as any
      ).buildContext('新输入');
      expect(ctx.openingPrompt).toBe('OPENING');
    },
  );

  it('旧档直出模式首轮（已认领、尚无历史）仍供值，由 direct-main 因与 userInput 等值省略', () => {
    const ctx = (legacyPipeline('direct', true, []) as any).buildContext('OPENING');
    expect(ctx.openingPrompt).toBe('OPENING');
  });

  it('旧档直出模式尚未认领时照旧供值', () => {
    const ctx = (legacyPipeline('direct', false) as any).buildContext('输入');
    expect(ctx.openingPrompt).toBe('OPENING');
  });

  it('Agent 模式即使已认领也照旧供值（{{SKILL_STATE}} 仍要读）', () => {
    const ctx = (legacyPipeline('agent', true) as any).buildContext('输入');
    expect(ctx.openingPrompt).toBe('OPENING');
  });
});

describe('buildAgentConfigs — story 流式投影', () => {
  it('回调接收累计的玩家可见正文，不暴露结构标签', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const pipeline = makePipeline();
    (pipeline as any).settings.settings.apiPool = [
      {
        id: 'ep',
        name: 'test',
        provider: 'openai',
        baseUrl: 'https://example.test/v1',
        apiKey: 'test',
        defaultModel: 'model',
      },
    ];
    const chunks: Array<[string, boolean]> = [];
    const configs = (pipeline as any).buildAgentConfigs({}, (text: string, complete: boolean) =>
      chunks.push([text, complete]),
    );
    const stream = configs.find(
      (config: { agentId: string }) => config.agentId === 'story',
    ).streamCallbacks;

    stream.onChunk('<main', false);
    stream.onChunk('text>夜色渐深', false);
    stream.onChunk('</maintext><options>\n1. 前进', false);
    stream.onChunk('<maintext>夜色渐深</maintext><options>\n1. 前进', true);
    stream.onError('断流');

    expect(chunks).toEqual([
      ['', false],
      ['夜色渐深', false],
      ['夜色渐深', false],
      ['', true],
      ['', true],
    ]);
    warn.mockRestore();
  });
});

describe('buildAgentConfigs — 直出流式分节', () => {
  function directStream(mode: 'direct' | 'direct_cached') {
    const pipeline = makePipeline(
      {},
      {
        directInitialized: true,
        directCachedInitialized: true,
        apiPool: [
          {
            id: 'ep',
            name: 'test',
            provider: 'openai',
            baseUrl: 'https://example.test/v1',
            apiKey: 'test',
            defaultModel: 'model',
          },
        ],
      },
    );
    (pipeline as any).generationMode = mode;
    const chunks: unknown[][] = [];
    const configs = (pipeline as any).buildAgentConfigs(
      {},
      (...args: unknown[]) => chunks.push(args),
      true,
    ) as AgentConfig[];
    const stream = configs.find((config) => config.agentId === 'direct_main')!.streamCallbacks!;
    return { stream, chunks };
  }

  it.each(['direct', 'direct_cached'] as const)(
    '%s：direct_main 额外传出断点 / 登场 / 闭合，正文与非分节投影一致',
    (mode) => {
      const { stream, chunks } = directStream(mode);
      stream.onChunk('<maintext>甲。\n<beat enter="乙"/>\n乙到', false);
      stream.onChunk('。</maintext>', false);
      stream.onChunk('', true);
      // 断点指向下一节首字（前两字符为 \n\n）
      const at = '甲。\n\n'.length;
      expect(chunks).toEqual([
        ['甲。\n\n乙到', false, { breaks: [at], enters: [{ name: '乙', at }], closed: false }],
        ['甲。\n\n乙到。', false, { breaks: [at], enters: [{ name: '乙', at }], closed: true }],
        ['', true],
      ]);
    },
  );

  it('重试清预览后分节从头累计，不与失败那次拼接', () => {
    const { stream, chunks } = directStream('direct');
    stream.onChunk('<maintext>旧的\n<beat/>\n半截', false);
    stream.onChunk('', true);
    stream.onChunk('<maintext>新的', false);
    expect(chunks[chunks.length - 1]).toEqual([
      '新的',
      false,
      { breaks: [], enters: [], closed: false },
    ]);
  });
});

describe('handleAgentResult — story 正文投影', () => {
  it('持久化正文与选项，但不持久化控制区块和音频标记', async () => {
    const addMessage = vi.fn((content: string) => ({ id: 'm1', turn: 1, content }));
    const setPendingOptions = vi.fn();
    const pipeline = makePipeline({ addMessage, setPendingOptions });
    const raw = `<thinking>隐藏分析</thinking>
<maintext>夜色渐深。<play_audio mood="安静"/></maintext>
<options>
1. 前进
2. 等待
</options>`;

    await (pipeline as any).handleAgentResult(makeResult('story', raw));

    expect(setPendingOptions).toHaveBeenCalledWith(['前进', '等待']);
    expect(addMessage).toHaveBeenCalledWith(
      '夜色渐深。',
      'assistant',
      expect.objectContaining({ storyTurnStatus: 'pending' }),
    );
  });

  it('rejects a nonblank envelope with no player-visible narrative', async () => {
    const addMessage = vi.fn((content: string) => ({ id: 'm1', turn: 1, content }));
    const pipeline = makePipeline({ addMessage });

    await expect(
      (pipeline as any).handleAgentResult(
        makeResult('story', '<maintext>   </maintext><options>1. 等待</options>'),
      ),
    ).rejects.toThrow('no player-visible narrative');
    expect(addMessage).not.toHaveBeenCalled();
  });
});

// ══════════════════════════════════════════════════════════════════════════
// COR-02（2026-08-09 审查）：孤儿回合不许写进后来打开的那个存档
// ══════════════════════════════════════════════════════════════════════════
describe('COR-02：存档归属闸', () => {
  // 失败场景：存档 A 生成中（story 在飞，约 20 秒）→ 玩家点「← 首页」→ 打开存档 B。
  // GamePage 无 KeepAlive，卸载即销毁；但在飞的 run() 仍会走到 handleAgentResult →
  // game.addMessage(...)，而 game-store 是从 **store** 取存档号的
  // （`saveId: activeSaveId.value`）—— 为 A 生成的正文于是落进 B 并永久留在 B 的历史里。

  it('🔴 store 已切到别的存档 → 本轮正文被丢弃，不写进那个存档', async () => {
    const addMessage = vi.fn((content: string) => ({ id: 'm1', turn: 1, content }));
    const pipeline = makePipeline({ addMessage, activeSaveId: 'another-save' });

    await (pipeline as any).handleAgentResult(
      makeResult('story', '<maintext>为存档 A 生成的正文</maintext>'),
    );

    expect(addMessage).not.toHaveBeenCalled();
  });

  it('🔴 被丢弃时不留下 lastStoryMessage —— 插画锚点不能指向一条不存在的消息', async () => {
    const pipeline = makePipeline({
      addMessage: vi.fn((content: string) => ({ id: 'm1', turn: 1, content })),
      activeSaveId: 'another-save',
    });

    await (pipeline as any).handleAgentResult(makeResult('story', '<maintext>正文</maintext>'));

    expect((pipeline as any).lastStoryMessage).toBeNull();
  });

  it('存档没变时照常写入（闸门不误伤正常回合）', async () => {
    const addMessage = vi.fn((content: string) => ({ id: 'm1', turn: 1, content }));
    const pipeline = makePipeline({ addMessage }); // activeSaveId 默认 = 'save-test'

    await (pipeline as any).handleAgentResult(makeResult('story', '<maintext>正文</maintext>'));

    expect(addMessage).toHaveBeenCalledWith(
      '正文',
      'assistant',
      expect.objectContaining({ storyTurnStatus: 'pending' }),
    );
    expect((pipeline as any).lastStoryMessage).toMatchObject({ id: 'm1' });
  });

  it('存档已切走时不替新存档跑 refreshFromDb', async () => {
    const refreshFromDb = vi.fn(async () => {});
    const pipeline = makePipeline({ refreshFromDb, activeSaveId: 'another-save' });

    // run() 的 finally 一定会执行；这里让管线在早期就失败，只验回读没被触发
    await pipeline.run('输入');

    expect(refreshFromDb).not.toHaveBeenCalled();
  });

  // 🔴 以下四条是 2026-08-10 审查轮补的 —— 初版闸门只收编了 `addMessage`，
  // 而「本轮结果的投影」不止正文一条。

  it('🔴 系统消息（entity_gen 卡片）同样过闸 —— 它与正文落到同一个 persistMessage', () => {
    const addSystemMessage = vi.fn();
    const pipeline = makePipeline({ addSystemMessage, activeSaveId: 'another-save' });

    (pipeline as any).emitSystemMessage({
      type: 'entity_gen',
      characterName: '琴师',
      narrative: '一位琴师加入了队伍',
    });

    expect(addSystemMessage).not.toHaveBeenCalled();
  });

  it('存档没变时系统消息照常写入', () => {
    const addSystemMessage = vi.fn();
    const pipeline = makePipeline({ addSystemMessage });

    (pipeline as any).emitSystemMessage({
      type: 'entity_gen',
      characterName: '琴师',
      narrative: '一位琴师加入了队伍',
    });

    expect(addSystemMessage).toHaveBeenCalledTimes(1);
  });

  it('🔴 正文被丢弃时行动选项也不铺进新存档的输入区', async () => {
    const setPendingOptions = vi.fn();
    const pipeline = makePipeline({ setPendingOptions, activeSaveId: 'another-save' });

    await (pipeline as any).handleAgentResult(
      makeResult('story', '<maintext>正文</maintext><options>1. 前进</options>'),
    );

    expect(setPendingOptions).not.toHaveBeenCalled();
  });

  it('🔴 存档已切走时不归还开场认领 —— 那会把别的存档的开场重放一遍', async () => {
    const releaseOpeningPromptClaim = vi.fn(async () => true);
    const pipeline = makePipeline({
      openingPrompt: 'OPENING',
      markOpeningPromptConsumed: vi.fn(async () => true),
      releaseOpeningPromptClaim,
      activeSaveId: 'another-save',
    });

    await pipeline.sendOpeningPrompt();

    expect(releaseOpeningPromptClaim).not.toHaveBeenCalled();
  });
});

describe('buildContext — EJS 两轴注入 (工坊 P2 / ADR-30)', () => {
  const player = {
    id: 'c1',
    type: 'player',
    name: '主角',
    hp: 80,
    maxHp: 100,
    mp: 10,
    maxMp: 20,
    sp: 5,
    maxSp: 10,
    level: 3,
    tierName: '普通',
    totalExp: 120,
    expToNext: 300,
    freeAttrPoints: 2,
    attributes: { str: 10, dex: 9, con: 8, int: 7, spi: 6 },
  } as any;

  it('注入 statData（读 saveProfile 的 gameTime/fp）', () => {
    const pipeline = makePipeline({
      characters: [player],
      saveProfile: {
        fp: 7,
        gameTime: { year: 1, month: 5, day: 24, hour: 15, minute: 30 },
        variables: { sys: {} },
      },
    });
    const ctx = (pipeline as any).buildContext('输入');
    expect(ctx.statData.主角.生命值).toBe(80);
    expect(ctx.statData.主角.属性.力量).toBe(10);
    expect(ctx.statData.命运点数).toBe(7);
    expect(ctx.statData.世界.时间).toBeTruthy();
  });

  it('statData 是孤儿深拷贝 —— 改它不脏 store 里的角色', () => {
    const pipeline = makePipeline({ characters: [player], saveProfile: null });
    const ctx = (pipeline as any).buildContext('输入');
    ctx.statData.主角.生命值 = 1;
    expect(player.hp).toBe(80);
  });

  it('注入空的 ejsVarsDrafts 容器（供持权 Agent 的 pass 登记草稿）', () => {
    const pipeline = makePipeline({ characters: [], saveProfile: null });
    const ctx = (pipeline as any).buildContext('输入');
    expect(ctx.ejsVarsDrafts).toBeInstanceOf(Map);
    expect(ctx.ejsVarsDrafts.size).toBe(0);
  });

  // ── 天气供值漂移（地图 v1 §5 接线表第一处）──────────────────────────
  //
  // `stat-projection` 从 T3 起就会写 `stats.世界.天气`，但**这个调用点从来没传过 weather**
  // —— 世界书里每一处 `stats.世界.天气` 都读不到那个键，而条目自己的 `|| '未知'`
  // 把它掩盖得干干净净（与 `blurByDefault` 同形状：逻辑对、没人供值）。
  // 这三条钉的是「有人供值」+「与 ctx.weather 同一条链」。

  it('🔴 statData.世界.天气 ← variables.sys.天气（此前这个键根本不存在）', () => {
    const pipeline = makePipeline({
      characters: [player],
      saveProfile: { variables: { sys: { 天气: '小雪' } } },
    });
    const ctx = (pipeline as any).buildContext('输入');
    expect(ctx.statData.世界.天气).toBe('小雪');
    // 同一条链的两个消费方不许漂：面板上写着「小雪」、提示词里却是别的天气
    expect(ctx.weather).toBe('小雪');
  });

  it('旧存档兜底：worldFlags.天气 / worldFlags.weather 也认（读法与出图同口径）', () => {
    const zh = (pipeline: any) => pipeline.buildContext('输入').statData.世界.天气;
    expect(
      zh(makePipeline({ characters: [player], saveProfile: { worldFlags: { 天气: '大雨' } } })),
    ).toBe('大雨');
    expect(
      zh(makePipeline({ characters: [player], saveProfile: { worldFlags: { weather: '沙暴' } } })),
    ).toBe('沙暴');
  });

  it('没有天气 → 整个键不出现（缺席不是空串，条目的守卫分支据此降级）', () => {
    const pipeline = makePipeline({
      characters: [player],
      saveProfile: { variables: { sys: {} } },
    });
    const ctx = (pipeline as any).buildContext('输入');
    expect(ctx.statData.世界?.天气).toBeUndefined();
    expect(ctx.weather).toBeUndefined();
  });
});

describe('handleAgentResult — plot_pre_check (步5)', () => {
  beforeEach(() => {
    vi.mocked(preCheckPlot).mockClear();
  });

  it('解析 <json> 输出 → 剧情导演区块注入 context.agentOutputs + preCheckPlot 落库', async () => {
    const pipeline = makePipeline();
    const ctx = (pipeline as any).buildContext('输入');
    (pipeline as any).currentContext = ctx;
    (pipeline as any).pendingPlotTasks = [];

    const raw = `思考过程...\n<json>{"triggeredEvents": [{"title": "血色婚礼", "reason": "抵达城堡"}], "relevantBackground": "公爵早已布下天罗地网", "directive": "节奏收紧，铺垫背叛"}</json>`;
    await (pipeline as any).handleAgentResult(makeResult('plot_pre_check', raw));
    await Promise.all((pipeline as any).pendingPlotTasks);

    const director = ctx.agentOutputs.get('plot_pre_check');
    expect(director).toContain('剧情导演');
    expect(director).toContain('公爵早已布下天罗地网');
    expect(director).toContain('节奏收紧，铺垫背叛');

    expect(preCheckPlot).toHaveBeenCalledTimes(1);
    const [saveId, jsonStr] = vi.mocked(preCheckPlot).mock.calls[0];
    expect(saveId).toBe('save-test');
    expect(jsonStr).toContain('血色婚礼');
  });

  it('解析失败 → console.warn 不中断管线', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const pipeline = makePipeline();
    (pipeline as any).currentContext = (pipeline as any).buildContext('输入');
    (pipeline as any).pendingPlotTasks = [];

    await expect(
      (pipeline as any).handleAgentResult(makeResult('plot_pre_check', '不是 JSON 的输出')),
    ).resolves.not.toThrow();
    await Promise.all((pipeline as any).pendingPlotTasks);
    warn.mockRestore();
  });
});

describe('handleAgentResult — plot_post_check (步5)', () => {
  beforeEach(() => {
    vi.mocked(postCheckPlot).mockClear();
  });

  it('解析 <json> 输出 → postCheckPlot 落库', async () => {
    const pipeline = makePipeline();
    const ctx = (pipeline as any).buildContext('输入');
    (pipeline as any).currentContext = ctx;
    (pipeline as any).pendingPlotTasks = [];

    const raw = `<json>{"worldLineChanged": false, "changeLevel": "none", "eventUpdates": [{"title": "血色婚礼", "action": "complete"}], "newChildEvents": [], "outlineChanges": {"action": "none", "changes": ""}}</json>`;
    await (pipeline as any).handleAgentResult(makeResult('plot_post_check', raw));

    expect(postCheckPlot).toHaveBeenCalledTimes(1);
    const [saveId, jsonStr] = vi.mocked(postCheckPlot).mock.calls[0];
    expect(saveId).toBe('save-test');
    expect(jsonStr).toContain('血色婚礼');
  });

  it('postCheckPlot 抛错 → console.warn 不中断管线', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.mocked(postCheckPlot).mockRejectedValueOnce(new Error('DB 写入失败'));
    const pipeline = makePipeline();
    (pipeline as any).currentContext = (pipeline as any).buildContext('输入');
    (pipeline as any).pendingPlotTasks = [];

    await expect(
      (pipeline as any).handleAgentResult(
        makeResult('plot_post_check', '<json>{"worldLineChanged": false}</json>'),
      ),
    ).resolves.not.toThrow();
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it('mode=off 时 post_check 后不触发年度大纲生成', async () => {
    const { getLatestPlotOutline } = await import('@engine/persistence/database');
    vi.mocked(getLatestPlotOutline).mockClear();
    const pipeline = makePipeline();
    const ctx = (pipeline as any).buildContext('输入'); // 默认 off
    (pipeline as any).currentContext = ctx;
    (pipeline as any).pendingPlotTasks = [];

    await (pipeline as any).handleAgentResult(
      makeResult('plot_post_check', '<json>{"worldLineChanged": false}</json>'),
    );
    expect(getLatestPlotOutline).not.toHaveBeenCalled();
  });
});

describe('大纲纯捏人页生成（ensurePlotOutline 已退役）', () => {
  it('buildContext 不含游戏内大纲生成逻辑', () => {
    const pipeline = makePipeline({
      activeSave: {
        id: 'save-test',
        metadata: { plotSettings: { mode: 'side', tabooContent: '' } },
      },
    });
    const ctx = (pipeline as any).buildContext('输入');
    // 后续 buildAgentMessages 不再触发 plot_outline 游戏内调用
    expect(ctx).toBeDefined();
  });
});

// ═══════════════════════════════════════════════════════════
// 🎵 场景配乐：地点变化触发 + AI 标记优先 + 开关
// ═══════════════════════════════════════════════════════════

const audioCalls: any[] = [];
const audioStopCalls = { n: 0 };

vi.mock('../../../src/ui/stores/audio-store', () => ({
  useAudioStore: () => ({
    playByScene: vi.fn(async (q: any) => {
      audioCalls.push(q);
      return null;
    }),
    stop: vi.fn(() => {
      audioStopCalls.n += 1;
    }),
    init: vi.fn(async () => {}),
  }),
}));

describe('GamePipeline — 场景配乐触发', () => {
  function player(location: string) {
    return { id: 'p', name: '主角', type: 'player', location, present: true };
  }

  function pipelineAt(location: string, chars: any[] = [], sceneAutoPlay = true) {
    const p = makePipeline({
      characters: [player(location), ...chars],
      player: player(location),
    });
    (p as any).settings.settings.audioSceneAutoPlay = sceneAutoPlay;
    return p;
  }

  beforeEach(() => {
    audioCalls.length = 0;
    audioStopCalls.n = 0;
  });

  it('地点变了 → 自动按地点选曲（这是场景配乐的主路径）', async () => {
    const p = pipelineAt('大陆中东部-奥古斯提姆帝国-艾瑟嘉德');
    (p as any).flushPendingAudio();
    await Promise.resolve();
    expect(audioCalls).toHaveLength(1);
    expect(audioCalls[0].location).toBe('大陆中东部-奥古斯提姆帝国-艾瑟嘉德');
  });

  it('地点没变 → 不重选（同一地点里走动/翻面板不该反复触发）', async () => {
    const p = pipelineAt('龙脊山脉-熔火裂谷');
    (p as any).flushPendingAudio();
    await Promise.resolve();
    (p as any).flushPendingAudio();
    await Promise.resolve();
    expect(audioCalls).toHaveLength(1);
  });

  it('在场角色一并带上 —— 有专属主题的角色在场时打分器才可能让人物主题接管', async () => {
    const p = pipelineAt('龙脊山脉', [
      { id: 'n1', name: '傲雪', type: 'npc', present: true },
      { id: 'n2', name: '不在场的人', type: 'npc', present: false },
    ]);
    (p as any).flushPendingAudio();
    await Promise.resolve();
    expect(audioCalls[0].characters).toEqual(['傲雪']);
  });

  it('AI 标记优先于地点变化 —— 它知道戏剧意图，比"地点变了"这个事实更准', async () => {
    const p = pipelineAt('龙脊山脉');
    (p as any).pendingAudioMarker = {
      type: 'play_audio',
      rawContent: '',
      position: 0,
      situation: '战斗',
      mood: '紧张',
    };
    (p as any).flushPendingAudio();
    await Promise.resolve();
    expect(audioCalls).toHaveLength(1);
    expect(audioCalls[0].situations).toContain('战斗');
    expect(audioCalls[0].moods).toContain('紧张');
  });

  it('标记消费后清空，同一个标记不会在下一轮再播一次', async () => {
    const p = pipelineAt('龙脊山脉');
    (p as any).pendingAudioMarker = {
      type: 'play_audio',
      rawContent: '',
      position: 0,
      situation: '战斗',
    };
    (p as any).flushPendingAudio();
    await Promise.resolve();
    expect((p as any).pendingAudioMarker).toBeNull();
    (p as any).flushPendingAudio(); // 地点也没变
    await Promise.resolve();
    expect(audioCalls).toHaveLength(1);
  });

  it('关掉开关 → 两条来源都不生效', async () => {
    const p = pipelineAt('龙脊山脉', [], /* sceneAutoPlay */ false);
    (p as any).pendingAudioMarker = {
      type: 'play_audio',
      rawContent: '',
      position: 0,
      situation: '战斗',
    };
    (p as any).flushPendingAudio();
    await Promise.resolve();
    expect(audioCalls).toHaveLength(0);
  });

  it('关掉开关期间照样记住地点 —— 重新打开时不会为"早就待着的地点"补播一次', async () => {
    const p = pipelineAt('龙脊山脉', [], false);
    (p as any).flushPendingAudio();
    await Promise.resolve();
    (p as any).settings.settings.audioSceneAutoPlay = true;
    (p as any).flushPendingAudio();
    await Promise.resolve();
    expect(audioCalls).toHaveLength(0);
  });

  it('primeSceneAudio: 进场就起一次，并让紧接着的第一轮不再重选', async () => {
    const p = pipelineAt('索伦蒂斯王国-潮汐王座');
    await (p as any).primeSceneAudio();
    expect(audioCalls).toHaveLength(1);
    (p as any).flushPendingAudio();
    await Promise.resolve();
    expect(audioCalls).toHaveLength(1);
  });

  it('地点为空时什么都不做', async () => {
    const p = pipelineAt('');
    (p as any).flushPendingAudio();
    await Promise.resolve();
    await (p as any).primeSceneAudio();
    expect(audioCalls).toHaveLength(0);
  });

  it('action="stop" 停止播放而不是选曲', async () => {
    const p = pipelineAt('龙脊山脉');
    (p as any).pendingAudioMarker = {
      type: 'play_audio',
      rawContent: '',
      position: 0,
      action: 'stop',
    };
    (p as any).flushPendingAudio();
    await Promise.resolve();
    expect(audioStopCalls.n).toBe(1);
    expect(audioCalls).toHaveLength(0);
  });
});

// ============================================================================
// 工坊 P2 (ADR-30 D5) — EJS vars 差量提交 + 体积护栏
// ============================================================================

describe('flushEjsVarsDiffs — EJS vars 差量提交 (工坊 P2 / D5)', () => {
  type Draft = { base: Record<string, any>; draft: Record<string, any> };

  /** 造一个已备好 currentContext + 草稿表的管线 */
  function primed(drafts: Record<string, Draft>, gameOverrides: Record<string, any> = {}) {
    const pipeline = makePipeline(gameOverrides);
    const ctx = (pipeline as any).buildContext('输入');
    for (const [agentId, entry] of Object.entries(drafts)) {
      ctx.ejsVarsDrafts.set(agentId, entry);
    }
    (pipeline as any).currentContext = ctx;
    return pipeline;
  }

  /** 最近一次 commitChatState 的 ejsVarsDiffs 载荷 */
  function lastDiffs() {
    const call = commitSpy.mock.calls[commitSpy.mock.calls.length - 1] as any[];
    return call[1].ejsVarsDiffs;
  }

  beforeEach(() => {
    commitSpy.mockClear();
    toastSpy.mockClear();
  });

  it('有写入 → 差量随 commitChatState 落库（patches 为空，只带 ejsVarsDiffs）', async () => {
    const pipeline = primed({
      story: { base: { 计数器: 1 }, draft: { 计数器: 2, 新键: '值' } },
    });
    await (pipeline as any).flushEjsVarsDiffs(['story']);

    expect(commitSpy).toHaveBeenCalledTimes(1);
    const [patches, options] = commitSpy.mock.calls[0] as any[];
    expect(patches).toEqual([]);
    expect(options.ejsVarsDiffs).toHaveLength(1);
    // 路径带 sys. 前缀（diffVars 契约）
    expect(options.ejsVarsDiffs[0].replace).toEqual(
      expect.arrayContaining([
        { path: 'sys.计数器', value: 2 },
        { path: 'sys.新键', value: '值' },
      ]),
    );
  });

  it('删除也进差量（base 有 draft 无 → remove）', async () => {
    const pipeline = primed({ story: { base: { 旧键: 1 }, draft: {} } });
    await (pipeline as any).flushEjsVarsDiffs(['story']);
    expect(lastDiffs()[0].remove).toEqual([{ path: 'sys.旧键' }]);
  });

  it('空 diff 不传 —— 没写过就根本不调 commitChatState', async () => {
    const pipeline = primed({ story: { base: { a: 1 }, draft: { a: 1 } } });
    await (pipeline as any).flushEjsVarsDiffs(['story']);
    expect(commitSpy).not.toHaveBeenCalled();
  });

  it('没有草稿表 / 本 stage 无持权 Agent → 静默跳过', async () => {
    const bare = makePipeline();
    await (bare as any).flushEjsVarsDiffs(['story']);
    expect(commitSpy).not.toHaveBeenCalled();

    const pipeline = primed({ story: { base: {}, draft: { a: 1 } } });
    await (pipeline as any).flushEjsVarsDiffs(['vars_update']);
    expect(commitSpy).not.toHaveBeenCalled();
  });

  it('同阶段多个持权 Agent 按 agentId 字典序 —— 后者同路径覆盖前者', async () => {
    const pipeline = primed({
      story: { base: {}, draft: { 标记: '来自 story' } },
      alpha: { base: {}, draft: { 标记: '来自 alpha' } },
    });
    // 传入顺序刻意反着写，验证排序不看调用方顺序
    await (pipeline as any).flushEjsVarsDiffs(['story', 'alpha']);

    const diffs = lastDiffs();
    expect(diffs).toHaveLength(2);
    expect(diffs[0].replace[0].value).toBe('来自 alpha'); // a < s
    expect(diffs[1].replace[0].value).toBe('来自 story');
  });

  it('消费即摘表 —— 同一份草稿不会被后续 stage 重复提交', async () => {
    const pipeline = primed({ story: { base: {}, draft: { a: 1 } } });
    await (pipeline as any).flushEjsVarsDiffs(['story']);
    await (pipeline as any).flushEjsVarsDiffs(['story']);
    expect(commitSpy).toHaveBeenCalledTimes(1);
    expect((pipeline as any).currentContext.ejsVarsDrafts.size).toBe(0);
  });

  it('落库抛错不外溢（簿记旁路不该吞掉本轮正文）', async () => {
    commitSpy.mockRejectedValueOnce(new Error('DB 炸了') as never);
    const pipeline = primed({ story: { base: {}, draft: { a: 1 } } });
    await expect((pipeline as any).flushEjsVarsDiffs(['story'])).resolves.toBeUndefined();
  });

  // ===== 体积护栏 =====

  it('超上限 → 整份拒绝：不落库 + toast + 诊断计数', async () => {
    const record = vi.fn();
    const huge = 'x'.repeat(300 * 1024); // > EJS_DIFF_SIZE_LIMIT (256 KB)
    const pipeline = primed(
      { story: { base: {}, draft: { 巨块: huge } } },
      { recordEjsVarsRejection: record },
    );
    await (pipeline as any).flushEjsVarsDiffs(['story']);

    expect(commitSpy).not.toHaveBeenCalled(); // 不截断、不部分提交
    expect(record).toHaveBeenCalledTimes(1);
    expect(record.mock.calls[0][0]).toBe('story');
    expect(record.mock.calls[0][2]).toBeGreaterThan(256 * 1024);
    expect(toastSpy).toHaveBeenCalledTimes(1);
    expect(String(toastSpy.mock.calls[0][0])).toContain('叙事生成'); // 文案点名来源
  });

  it('同来源第二次超限：诊断计数照记，toast 不再弹（每存档每来源一次）', async () => {
    const record = vi.fn();
    const huge = 'x'.repeat(300 * 1024);
    const pipeline = primed(
      { story: { base: {}, draft: { 巨块: huge } } },
      { recordEjsVarsRejection: record },
    );
    await (pipeline as any).flushEjsVarsDiffs(['story']);
    // 第二轮：同一来源再超一次
    (pipeline as any).currentContext.ejsVarsDrafts.set('story', {
      base: {},
      draft: { 巨块: huge },
    });
    await (pipeline as any).flushEjsVarsDiffs(['story']);

    expect(record).toHaveBeenCalledTimes(2);
    expect(toastSpy).toHaveBeenCalledTimes(1);
    expect(commitSpy).not.toHaveBeenCalled();
  });

  it('一份超限不牵连同批的另一份（逐份判定）', async () => {
    const huge = 'x'.repeat(300 * 1024);
    const pipeline = primed({
      alpha: { base: {}, draft: { 巨块: huge } },
      story: { base: {}, draft: { 小键: 1 } },
    });
    await (pipeline as any).flushEjsVarsDiffs(['alpha', 'story']);

    expect(commitSpy).toHaveBeenCalledTimes(1);
    const diffs = lastDiffs();
    expect(diffs).toHaveLength(1);
    expect(diffs[0].replace).toEqual([{ path: 'sys.小键', value: 1 }]);
  });
});

// ═══════════════════════════════════════════════════════════
// 🖼 方言 systemPrompt 注入（图像 v2 / C3·C5）
// ═══════════════════════════════════════════════════════════

describe('withImagePromptSystem', () => {
  function cfg(over: Partial<AgentConfig> = {}): AgentConfig {
    return {
      agentId: 'image_prompt',
      enabled: true,
      apiEndpointId: 'ep_1',
      model: 'gpt-x',
      temperature: 0.3,
      maxTokens: 4096,
      topP: 0.9,
      frequencyPenalty: 0.1,
      presencePenalty: 0.2,
      retryOnFail: true,
      timeout: 120000,
      userId: 'fp|save|image_prompt',
      promptTemplate: { fixedSystem: '', fixedExamples: '' },
      systemPrompt: '老的那份',
      ...over,
    };
  }

  it('🔴 只换 systemPrompt，模型与采样旋钮**一格不动**', () => {
    const configs = [cfg({ agentId: 'story', systemPrompt: 'story 的' }), cfg()];
    const out = withImagePromptSystem(configs, '方言写的');

    const image = out.find((c) => c.agentId === 'image_prompt');
    expect(image?.systemPrompt).toBe('方言写的');
    // 新造一条顶掉原来的，用户在设置页调的模型与采样参数就全部静默回落成缺省
    expect(image?.model).toBe('gpt-x');
    expect(image?.temperature).toBe(0.3);
    expect(image?.maxTokens).toBe(4096);
    expect(image?.topP).toBe(0.9);
    expect(image?.frequencyPenalty).toBe(0.1);
    expect(image?.presencePenalty).toBe(0.2);
    // 别人的 config 一个字节不动
    expect(out.find((c) => c.agentId === 'story')?.systemPrompt).toBe('story 的');
    // 原数组不被就地改写（调用方还拿着 chainData 那一份）
    expect(configs[1].systemPrompt).toBe('老的那份');
  });

  it('不传覆盖 = 原样返回（走 agent-config / 模板兜底，即图像 v1 行为）', () => {
    const configs = [cfg()];
    expect(withImagePromptSystem(configs, undefined)[0].systemPrompt).toBe('老的那份');
    expect(withImagePromptSystem(configs, '')[0].systemPrompt).toBe('老的那份');
  });

  it('🔴 只剩空白的覆盖照样当没有 —— 否则整段提示词变成一个空格，且不报错', () => {
    // 设置页今天不再写下这种值（判空前先 trim），但老档里可能躺着一份
    const configs = [cfg()];
    expect(withImagePromptSystem(configs, ' ')[0].systemPrompt).toBe('老的那份');
    expect(withImagePromptSystem(configs, '\n\t ')[0].systemPrompt).toBe('老的那份');
  });

  it('configs 里没有 image_prompt 时补一条（宁可多一条，也不让方言静默失效）', () => {
    const out = withImagePromptSystem([cfg({ agentId: 'story' })], '方言写的');
    expect(out).toHaveLength(2);
    expect(out[1]).toMatchObject({ agentId: 'image_prompt', systemPrompt: '方言写的' });
  });
});

describe('runImagePromptAgent — activity ledger', () => {
  beforeEach(() => {
    callImagePromptAgentMock.mockReset();
  });

  it('registers and settles a standalone image_prompt step around the Agent call', async () => {
    const gameStore = makeGameStore();
    const pipeline = new GamePipeline({
      gameStore,
      settingsStore: makeSettingsStore({
        apiPool: [{ id: 'ep-image', name: 'image', model: 'image-model' }],
      }),
      saveId: 'save-test',
    });
    (pipeline as any).ensureChainData = vi.fn(async () => ({
      agentConfigs: [],
      worldBooks: [],
      presets: [],
    }));
    callImagePromptAgentMock.mockResolvedValue({
      ok: true,
      value: {
        scenePrompt: 'moonlit tavern',
        sceneNegative: '',
        desc: '月下旅店',
      },
    });

    await pipeline.runImagePromptAgent({
      intent: '月下的旅店',
      characters: [],
      narrative: '旅店安静地立在月色里。',
      rating: 'general',
    });

    expect(gameStore.startAgentActivityRun).toHaveBeenCalledWith(undefined, true);
    expect(gameStore.updateAgentStatus).toHaveBeenCalledWith('image_prompt', 'activity-test');
    expect(callImagePromptAgentMock).toHaveBeenCalledOnce();
    expect(gameStore.clearAgentStatus).toHaveBeenCalledWith(
      'image_prompt',
      undefined,
      'activity-test',
    );
  });

  it("keeps an older turn's callbacks bound to their original activity run", () => {
    const gameStore = makeGameStore();
    const pipeline = new GamePipeline({
      gameStore,
      settingsStore: makeSettingsStore(),
      saveId: 'save-test',
    });
    const events = (pipeline as any).buildEventHandlers('activity-old');

    // abort() unlocks input immediately, so a newer turn can own the instance before
    // the older callbacks finish. Those late callbacks must not land in the new ledger.
    (pipeline as any).activeRunId = 'activity-new';
    events.onAgentStart('story', { apiEndpointId: 'ep-story', model: 'story-model' });
    events.onToolCall('story', 'lookup_lore', { name: '旧城' }, { found: true });
    events.onAgentError('story', '已取消');

    expect(gameStore.updateAgentStatus).toHaveBeenCalledWith('story', 'activity-old');
    expect(gameStore.recordAgentToolActivity).toHaveBeenCalledWith(
      'story',
      'lookup_lore',
      { name: '旧城' },
      { found: true },
      'activity-old',
    );
    expect(gameStore.clearAgentStatus).toHaveBeenCalledWith('story', '已取消', 'activity-old');
  });

  it('preserves the completed provider payload when completion handling later fails', () => {
    const gameStore = makeGameStore();
    const pipeline = new GamePipeline({
      gameStore,
      settingsStore: makeSettingsStore(),
      saveId: 'save-test',
    });
    const events = (pipeline as any).buildEventHandlers('activity-failed');
    const result = {
      ...makeResult('story', 'billable response'),
      requestMessages: [{ role: 'user', content: 'billable request' }],
      tokensUsed: 73,
      duration: 42,
      error: 'completion handler failed',
    };

    events.onAgentStart('story', { apiEndpointId: 'ep-story', model: 'story-model' });
    events.onAgentError('story', result.error, result);

    expect(gameStore.addAgentLogEntry).toHaveBeenLastCalledWith(
      expect.objectContaining({
        messages: result.requestMessages,
        rawResponse: 'billable response',
        tokensUsed: 73,
        duration: 42,
        error: 'completion handler failed',
      }),
    );
  });

  it('调试条目带上会话诊断字段（重基线原因与缓存直出记账）', () => {
    const gameStore = makeGameStore();
    const pipeline = new GamePipeline({
      gameStore,
      settingsStore: makeSettingsStore(),
      saveId: 'save-test',
    });
    const events = (pipeline as any).buildEventHandlers('activity-direct-cache');
    const directCacheDiagnostics = {
      rebased: true,
      requestChars: 900,
      baselineChars: 900,
      growthLimit: 1.4,
      tailChars: 40,
      sections: [{ key: 'state/主角', action: 'set' as const, chars: 120 }],
    };
    const result = {
      ...makeResult('direct_main', 'cached response'),
      promptSessionRevision: 1,
      promptRebased: true,
      promptRebaseReason: 'transcript_growth',
      directCacheDiagnostics,
    };

    events.onAgentStart('direct_main', { apiEndpointId: 'ep-direct', model: 'direct-model' });
    events.onAgentError('direct_main', 'completion handler failed', result);

    expect(gameStore.addAgentLogEntry).toHaveBeenLastCalledWith(
      expect.objectContaining({
        promptRebaseReason: 'transcript_growth',
        directCacheDiagnostics,
      }),
    );
  });

  it('调试条目带上结束原因', () => {
    const gameStore = makeGameStore();
    const pipeline = new GamePipeline({
      gameStore,
      settingsStore: makeSettingsStore(),
      saveId: 'save-test',
    });
    const events = (pipeline as any).buildEventHandlers('activity-finish-reason');
    const result = { ...makeResult('direct_main', ''), finishReason: 'length' };

    events.onAgentStart('direct_main', { apiEndpointId: 'ep-direct', model: 'direct-model' });
    events.onAgentError('direct_main', '模型返回了空正文：结束原因：length', result);

    expect(gameStore.addAgentLogEntry).toHaveBeenLastCalledWith(
      expect.objectContaining({ finishReason: 'length' }),
    );
  });

  it('records memory-summary embedding usage as its own billable invocation', async () => {
    const gameStore = makeGameStore();
    const settingsStore = makeSettingsStore({
      embeddingSourceId: 'ep-embedding',
      embeddingModel: 'embed-model',
      apiPool: [
        {
          id: 'ep-embedding',
          name: 'Embedding API',
          kind: 'embedding',
          apiType: 'embedding',
          baseUrl: 'https://api.example.test/v1',
          apiKey: 'secret',
          model: 'fallback-model',
        },
      ],
    });
    summarizeAndSaveMock.mockImplementationOnce(async (options: any) => {
      options.onEmbeddingRequest({
        input: 'summary embedding input',
        model: 'embed-model',
        baseUrl: 'https://api.example.test/v1',
        startedAt: 100,
        completedAt: 125,
        promptTokens: 11,
        totalTokens: 11,
        dimensions: 1536,
      });
      return null;
    });
    const pipeline = new GamePipeline({ gameStore, settingsStore, saveId: 'save-test' });

    await (pipeline as any).persistMemorySummary(
      makeResult('memory_summary', '{"content":"summary"}'),
      'activity-embedding',
    );

    expect(gameStore.addAgentLogEntry).toHaveBeenCalledWith(
      expect.objectContaining({
        turnId: 'activity-embedding',
        agentId: 'memory_embedding',
        model: 'embed-model',
        messages: [{ role: 'user', content: 'summary embedding input' }],
        tokensUsed: 11,
        promptTokens: 11,
      }),
    );
  });
});

// ═══════════════════════════════════════════════════════════
// 🖼 情景插画：三档分流（图像生成 §8 / D15 / D21 / D32 / D48）
// ═══════════════════════════════════════════════════════════

describe('handleSceneImages — 三档分流', () => {
  /** 让管线以为「story 刚产出了这条消息」，即 D15 那个唯一的开火时机 */
  async function primeStory(pipeline: any, narrative: string, mode = 'auto'): Promise<void> {
    pipeline.settings.settings.imageGenMode = mode;
    await pipeline.handleAgentResult(makeResult('story', `<maintext>${narrative}</maintext>`));
  }

  const oneMarker =
    '夜色渐深。<scene_image title="炉火" characters="苏婉">她望着壁炉</scene_image>';

  beforeEach(() => {
    sceneImageStore.activeSaveId = 'save-test';
    sceneImageStore.generate.mockClear();
    sceneImageStore.generate.mockImplementation(async () => ({ ok: true, id: 'simg_1' }));
  });

  it('auto：逐个标记进 store.generate，带上 messageId/turn/occurrence 与剥净的正文', async () => {
    const pipeline: any = makePipeline();
    await primeStory(pipeline, oneMarker);

    await pipeline.handleSceneImages([{ type: 'scene_image' }]);

    expect(sceneImageStore.generate).toHaveBeenCalledTimes(1);
    const input = sceneImageStore.generate.mock.calls[0][0] as any;
    expect(input).toMatchObject({
      saveId: 'save-test',
      messageId: 'msg_stub',
      turn: 1,
      anchorKind: 'marker',
      occurrence: 0,
      source: 'auto',
      title: '炉火',
      characters: ['苏婉'],
      intent: '她望着壁炉',
    });
    // 侧链拿到的是**剥掉全部标记**的正文
    expect(input.narrative).toBe('夜色渐深。');
  });

  it('auto：occurrence 与渲染分段同源 —— 空正文的标记照剥但不占号', async () => {
    const pipeline: any = makePipeline();
    await primeStory(
      pipeline,
      `A<scene_image title="空"></scene_image>B<scene_image title="甲">画面甲</scene_image>` +
        `C<scene_image title="乙">画面乙</scene_image>`,
    );

    await pipeline.handleSceneImages([{ type: 'scene_image' }]);

    const calls = sceneImageStore.generate.mock.calls.map((c: any[]) => c[0]);
    expect(calls.map((c) => c.occurrence)).toEqual([0, 1]);
    expect(calls.map((c) => c.title)).toEqual(['甲', '乙']);
  });

  it('manual / off：一次都不建记录（点了才花钱 / 这个子系统不存在）', async () => {
    for (const mode of ['manual', 'off']) {
      sceneImageStore.generate.mockClear();
      const pipeline: any = makePipeline();
      await primeStory(pipeline, oneMarker, mode);
      await pipeline.handleSceneImages([{ type: 'scene_image' }]);
      expect(sceneImageStore.generate).not.toHaveBeenCalled();
    }
  });

  it('🔴 D15：没有「刚产出的那条消息」就绝不开火（历史消息不会走到这里）', async () => {
    const pipeline: any = makePipeline();
    pipeline.settings.settings.imageGenMode = 'auto';

    await pipeline.handleSceneImages([{ type: 'scene_image' }]);

    expect(sceneImageStore.generate).not.toHaveBeenCalled();
  });

  it('🔴 D15：每轮 run() 开头清空上一轮的消息，标记不会挂到隔壁回合去', async () => {
    const pipeline: any = makePipeline();
    await primeStory(pipeline, oneMarker);
    expect(pipeline.lastStoryMessage).not.toBeNull();

    // run() 的重置在 try 内很靠前；这里直接验字段本身的语义
    pipeline.lastStoryMessage = null;
    await pipeline.handleSceneImages([{ type: 'scene_image' }]);
    expect(sceneImageStore.generate).not.toHaveBeenCalled();
  });

  it('🔴 D21：限额拒绝时什么都不做，同一条消息里剩下的标记照样各自判定', async () => {
    sceneImageStore.generate.mockImplementation(async () => ({
      ok: false,
      reason: 'rolling-window',
      message: '已达本小时上限',
    }));
    const pipeline: any = makePipeline();
    await primeStory(
      pipeline,
      `<scene_image title="甲">画面甲</scene_image><scene_image title="乙">画面乙</scene_image>`,
    );

    await expect(pipeline.handleSceneImages([{ type: 'scene_image' }])).resolves.toBeUndefined();
    // 被拒不等于放弃后面那个：每个标记各自过闸门（拒了只是落到「无记录」那一格）
    expect(sceneImageStore.generate).toHaveBeenCalledTimes(2);
  });

  it('一个标记入队抛错不牵连同一条消息里的其它标记', async () => {
    sceneImageStore.generate
      .mockImplementationOnce(async () => {
        throw new Error('boom');
      })
      .mockImplementationOnce(async () => ({ ok: true, id: 'simg_2' }));
    const pipeline: any = makePipeline();
    await primeStory(
      pipeline,
      `<scene_image title="甲">画面甲</scene_image><scene_image title="乙">画面乙</scene_image>`,
    );

    await pipeline.handleSceneImages([{ type: 'scene_image' }]);
    expect(sceneImageStore.generate).toHaveBeenCalledTimes(2);
  });

  it('插画库还没载入本存档时不开火（切存档途中不该在别处花钱）', async () => {
    sceneImageStore.activeSaveId = 'another-save';
    const pipeline: any = makePipeline();
    await primeStory(pipeline, oneMarker);

    await pipeline.handleSceneImages([{ type: 'scene_image' }]);
    expect(sceneImageStore.generate).not.toHaveBeenCalled();
  });

  it('标记没写 rating 时取设置里的上限档（D38 的另一半）', async () => {
    const pipeline: any = makePipeline({}, { imageMaxRating: 'sensitive' });
    await primeStory(pipeline, oneMarker);

    await pipeline.handleSceneImages([{ type: 'scene_image' }]);
    expect((sceneImageStore.generate.mock.calls[0][0] as any).rating).toBe('sensitive');
  });
});

// ===== T16：沙盒战斗会话（Phase 2 / C2）时序 + pre-combat 快照 =====
// 沙盒路径：handleCombatTrigger 只弹就绪面板；点「开始」→ startCombatSession 建 CombatState
// → 单一 DM Agent 主持（runCombatSandbox）→ 终局写回 + 摘要确认。coordinator 句柄必须在
// 首轮 exchange **之前**挂好（否则玩家提交无处可去）。
describe('T16 沙盒战斗会话时序 + pre-combat 快照', () => {
  /** 最小 player 角色桩（createCombatState 消费的字段） */
  function playerCharStub() {
    return {
      id: 'hero',
      name: '理查德',
      type: 'player',
      tier: 1,
      level: 1,
      attributes: { str: 5, dex: 5, con: 5, int: 5, spi: 5 },
      hp: 100,
      maxHp: 100,
      mp: 50,
      maxMp: 50,
      sp: 50,
      maxSp: 50,
      inventory: [],
      skills: [],
      statusEffects: [],
    };
  }

  function stubClient() {
    return { chatWithTools: vi.fn() };
  }

  /** runCombatSandbox 桩：一次 exchange 直接终局（ally_win） */
  function endImmediatelyMock(output = '战斗结束。') {
    runCombatSandboxMock.mockImplementation(async (opts: Record<string, any>) => {
      const state = opts.state;
      state.meta.phase = 'ended';
      state.meta.outcome = 'ally_win';
      return {
        state,
        output,
        ended: true,
        awaitingPlayer: false,
        outcome: 'ally_win',
        patches: [],
        transcript: [...opts.transcript],
      };
    });
  }

  beforeEach(() => {
    runCombatSandboxMock.mockReset();
    loadCombatProtocolMock.mockReset().mockResolvedValue('协议正文');
    getCombatSandboxMock.mockReset().mockResolvedValue(undefined);
    saveCombatSandboxMock.mockReset().mockResolvedValue(undefined);
    deleteCombatSandboxMock.mockReset().mockResolvedValue(undefined);
    commitDomainCommandSpy.mockReset().mockResolvedValue(undefined);
    createSnapshotSpy.mockClear();
  });

  it('F2：检出 → 只弹就绪面板（不主持）→ 点开始 → 沙盒开战（句柄先挂、pre-combat 快照已打）', async () => {
    const holder: { handle: any } = { handle: null };
    const gameStore = makeGameStore({
      characters: [playerCharStub()],
      enterCombat: vi.fn(),
      exitCombat: vi.fn(),
      setCombatReady: vi.fn(),
      updateAgentStatus: vi.fn(),
      clearAgentStatus: vi.fn(),
      setCombatCoordinator: vi.fn((h: unknown) => (holder.handle = h)),
      addMessage: vi.fn(),
      activeSave: { id: 's', metadata: { totalTurns: 3 } },
    });
    const pipeline = makePipeline(gameStore, {
      apiPool: [{ id: 'ep1', name: 'ep', model: 'm' }],
    });
    const clientStub = stubClient();
    const combatClientFactory = vi.fn(() => clientStub);
    const getClientFactorySpy = vi
      .spyOn(pipeline as any, 'getClientFactory')
      .mockReturnValue(combatClientFactory);

    let captured: Record<string, any> | null = null;
    runCombatSandboxMock.mockImplementation(async (opts: Record<string, any>) => {
      captured = opts;
      expect(holder.handle).not.toBeNull();
      expect(gameStore.startAgentLogTurn).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'activity-test', saveId: 'save-test', turn: 3 }),
      );
      const state = opts.state;
      state.meta.phase = 'ended';
      state.meta.outcome = 'ally_win';
      return {
        state,
        output: 'ok',
        ended: true,
        awaitingPlayer: false,
        outcome: 'ally_win',
        patches: [],
        transcript: [...opts.transcript],
      };
    });

    // ① combat_trigger 检出 → 只弹就绪面板：combat_ready 投进 store、**不主持对战**
    const readyResult = await (pipeline as any).handleCombatTrigger(
      { combatType: '标准', allies: '理查德', enemies: '骷髅' } as never,
      '',
    );
    expect(readyResult).toBeNull();
    expect(runCombatSandboxMock).not.toHaveBeenCalled();
    expect(gameStore.setCombatReady).toHaveBeenCalledWith(
      expect.objectContaining({
        combatType: '标准',
        allies: ['理查德'],
        enemies: ['骷髅'],
      }),
    );
    // 就绪期占位句柄：只有 start
    expect(typeof holder.handle?.start).toBe('function');
    expect(holder.handle?.submit).toBeUndefined();

    // ② 点「开始战斗」→ startCombatSession 真开战
    await holder.handle!.start!();

    expect(captured).not.toBeNull();
    expect(captured!.client).toBe(clientStub);
    expect(gameStore.setCombatCoordinator).toHaveBeenCalledTimes(2); // 占位 + 完整
    expect(createSnapshotSpy).toHaveBeenCalledWith('pre-combat', 3);
    expect(holder.handle?.preSnapshotId).toBe('snap-pre-combat');
    expect(getClientFactorySpy).toHaveBeenCalledWith('activity-test');
    expect(gameStore.finishAgentLogTurn).toHaveBeenCalledWith('activity-test', 'completed');
    expect(gameStore.finishAgentActivityRun).toHaveBeenCalledWith(
      'activity-test',
      'completed',
      undefined,
    );
    expect(gameStore.exitCombat).toHaveBeenCalled();
  });

  it('战斗主持失败时关闭独立 Debug Turn 并保留失败原因', async () => {
    const holder: { handle: any } = { handle: null };
    const gameStore = makeGameStore({
      characters: [playerCharStub()],
      messages: [{ id: 'player-msg', role: 'user', content: '开始战斗' }],
      enterCombat: vi.fn(),
      exitCombat: vi.fn(),
      setCombatReady: vi.fn(),
      setCombatCoordinator: vi.fn((h: unknown) => (holder.handle = h)),
      activeSave: { id: 's', metadata: { totalTurns: 4 } },
    });
    const pipeline = makePipeline(gameStore, {
      apiPool: [{ id: 'ep1', name: 'ep', model: 'm' }],
    });
    vi.spyOn(pipeline as any, 'getClientFactory').mockReturnValue(vi.fn(() => stubClient()));
    runCombatSandboxMock.mockRejectedValue(new Error('provider failed'));

    await (pipeline as any).handleCombatTrigger(
      { combatType: '标准', allies: '理查德', enemies: '骷髅' } as never,
      '',
    );
    await holder.handle!.start!();

    expect(gameStore.startAgentActivityRun).toHaveBeenCalledWith('player-msg', true);
    expect(gameStore.startAgentLogTurn).toHaveBeenCalledWith({
      id: 'activity-test',
      saveId: 'save-test',
      turn: 4,
      sourceMessageId: 'player-msg',
    });
    expect(gameStore.finishAgentLogTurn).toHaveBeenCalledWith('activity-test', 'failed');
    expect(gameStore.finishAgentActivityRun).toHaveBeenCalledWith(
      'activity-test',
      'failed',
      'provider failed',
    );
  });

  it('玩家放弃战斗时以 cancelled 关闭独立 Debug Turn', async () => {
    const holder: { handle: any } = { handle: null };
    const gameStore = makeGameStore({
      characters: [playerCharStub()],
      enterCombat: vi.fn(),
      exitCombat: vi.fn(),
      setCombatReady: vi.fn(),
      setCombatCoordinator: vi.fn((h: unknown) => (holder.handle = h)),
      activeSave: { id: 's', metadata: { totalTurns: 5 } },
    });
    const pipeline = makePipeline(gameStore, {
      apiPool: [{ id: 'ep1', name: 'ep', model: 'm' }],
    });
    vi.spyOn(pipeline as any, 'getClientFactory').mockReturnValue(vi.fn(() => stubClient()));
    // 首轮停在等玩家（未终局）→ 玩家放弃
    runCombatSandboxMock.mockImplementation(async (opts: Record<string, any>) => ({
      state: opts.state,
      output: '轮到你行动。',
      ended: false,
      awaitingPlayer: true,
      patches: [],
      transcript: [...opts.transcript, { role: 'assistant', content: '轮到你行动。' }],
    }));

    await (pipeline as any).handleCombatTrigger(
      { combatType: '标准', allies: '理查德', enemies: '骷髅' } as never,
      '',
    );
    const startPromise = holder.handle!.start!();
    await vi.waitFor(() => expect(typeof holder.handle?.abandon).toBe('function'));
    holder.handle!.abandon!();
    await startPromise;

    expect(gameStore.finishAgentLogTurn).toHaveBeenCalledWith('activity-test', 'cancelled');
    expect(gameStore.finishAgentActivityRun).toHaveBeenCalledWith(
      'activity-test',
      'cancelled',
      '战斗已放弃。',
    );
  });

  it('🔴 2026-08-13 真机 debug：战斗终局落库后回读 store（refreshFromDb）—— 满血假象修复', async () => {
    const holder: { handle: any } = { handle: null };
    const gameStore = makeGameStore({
      characters: [playerCharStub()],
      enterCombat: vi.fn(),
      exitCombat: vi.fn(),
      setCombatReady: vi.fn(),
      updateAgentStatus: vi.fn(),
      clearAgentStatus: vi.fn(),
      setCombatCoordinator: vi.fn((h: unknown) => (holder.handle = h)),
      awaitCombatSettlement: vi.fn(async (p: { summaryText: string }) => p.summaryText),
      activeSave: { id: 's', metadata: { totalTurns: 1 } },
    });
    const pipeline = new GamePipeline({
      gameStore,
      settingsStore: makeSettingsStore({ apiPool: [{ id: 'ep1', name: 'ep', model: 'm' }] }),
      saveId: 'save-test',
    });
    vi.spyOn(pipeline as any, 'getClientFactory').mockReturnValue(vi.fn(() => stubClient()));
    endImmediatelyMock();

    await (pipeline as any).handleCombatTrigger(
      { combatType: '标准', allies: '理查德', enemies: '骷髅' } as never,
      '',
    );
    (gameStore.refreshFromDb as ReturnType<typeof vi.fn>).mockClear();
    await holder.handle!.start!();

    expect(gameStore.refreshFromDb).toHaveBeenCalledTimes(1);

    // COR-02：存档已切走时不回读
    (gameStore.refreshFromDb as ReturnType<typeof vi.fn>).mockClear();
    await (pipeline as any).handleCombatTrigger(
      { combatType: '标准', allies: '理查德', enemies: '骷髅' } as never,
      '',
    );
    gameStore.activeSaveId = 'another-save';
    await holder.handle!.start!();
    expect(gameStore.refreshFromDb).not.toHaveBeenCalled();
  });

  it.each([
    ['切档', { activeSaveId: 'other-save' }],
    ['重新载入原档', { sessionEpoch: 2 }],
    ['开始另一场战斗', { combatCoordinator: {} }],
    ['替换结算面板', { combatSettlement: {} }],
  ])('结算等待期间%s，旧回调不会关闭新面板或注入消息', async (_, replacement) => {
    const holder: { start?: () => Promise<unknown> } = {};
    const gameStore = makeGameStore({
      characters: [playerCharStub()],
      sessionEpoch: 1,
      setCombatCoordinator: vi.fn((handle) => {
        if (handle.start) holder.start = handle.start;
        gameStore.combatCoordinator = handle;
      }),
      awaitCombatSettlement: vi.fn(async () => {
        Object.assign(gameStore, replacement);
        return '过期的选择';
      }),
    });
    const pipeline = new GamePipeline({
      gameStore,
      settingsStore: makeSettingsStore({ apiPool: [{ id: 'ep1', name: 'ep', model: 'm' }] }),
      saveId: 'save-test',
    });
    vi.spyOn(pipeline as any, 'getClientFactory').mockReturnValue(vi.fn(() => stubClient()));
    runCombatSandboxMock.mockImplementation(async (opts: Record<string, any>) => {
      opts.state.meta.outcome = 'ally_win';
      return {
        state: opts.state,
        output: '旧战斗',
        ended: true,
        awaitingPlayer: false,
        outcome: 'ally_win',
        patches: [],
        transcript: [...opts.transcript],
      };
    });
    await (pipeline as any).handleCombatTrigger(
      { combatType: '标准', allies: '理查德', enemies: '骷髅' },
      '',
    );
    await holder.start!();
    expect(gameStore.awaitCombatSettlement).toHaveBeenCalledOnce();
    expect(gameStore.exitCombat).not.toHaveBeenCalled();
    expect(gameStore.addMessage).not.toHaveBeenCalled();
    expect(gameStore.requestCombatContinue).not.toHaveBeenCalled();
  });

  it('🔴 需求 D（2026-08-13）：终局先弹结算确认 → 玩家编辑后的文本注入正文；放弃不弹确认', async () => {
    const holder: { handle: any } = { handle: null };
    const gameStore = makeGameStore({
      characters: [playerCharStub()],
      enterCombat: vi.fn(),
      exitCombat: vi.fn(),
      setCombatReady: vi.fn(),
      updateAgentStatus: vi.fn(),
      clearAgentStatus: vi.fn(),
      setCombatCoordinator: vi.fn((h: unknown) => (holder.handle = h)),
      addMessage: vi.fn((content: string, role: string) => ({
        id: 'msg_stub',
        role,
        content,
        timestamp: 0,
        turn: 1,
      })),
      awaitCombatSettlement: vi.fn(async () => '玩家改过的战斗总结'),
      activeSave: { id: 's', metadata: { totalTurns: 7 } },
    });
    const pipeline = new GamePipeline({
      gameStore,
      settingsStore: makeSettingsStore({ apiPool: [{ id: 'ep1', name: 'ep', model: 'm' }] }),
      saveId: 'save-test',
    });
    vi.spyOn(pipeline as any, 'getClientFactory').mockReturnValue(vi.fn(() => stubClient()));

    // ① 正常终局：带一个被击败敌方 → EXP 账务；确认框收到摘要，注入的是**编辑后**的文本
    runCombatSandboxMock.mockImplementation(async (opts: Record<string, any>) => {
      const state = opts.state;
      state.units['骷髅'] = {
        name: '骷髅',
        origin: 'temp',
        side: 'enemy',
        tier: 1,
        level: 2,
        race: '亡灵',
        attributes: { str: 0, dex: 0, con: 0, int: 0, spi: 0 },
        hp: 0,
        maxHp: 10,
        mp: 0,
        maxMp: 0,
        sp: 0,
        maxSp: 0,
        statusEffects: [],
        pos: 2,
        facing: 'left',
        slots: { attack: 1, action: 1 },
        alive: false,
        canAct: false,
        morale: 'steady',
      };
      state.meta.phase = 'ended';
      state.meta.outcome = 'ally_win';
      return {
        state,
        output: 'AI 原始摘要',
        ended: true,
        awaitingPlayer: false,
        outcome: 'ally_win',
        patches: [],
        transcript: [...opts.transcript],
      };
    });

    await (pipeline as any).handleCombatTrigger(
      { combatType: '标准', allies: '理查德', enemies: '骷髅' } as never,
      '',
    );
    await holder.handle!.start!();
    expect(gameStore.awaitCombatSettlement).toHaveBeenCalledWith(
      expect.objectContaining({ outcome: 'ally_win', summaryText: 'AI 原始摘要' }),
    );
    // C6：摘要原样注入；玩家的「接下来做什么」输入交给 GamePage 续写下一回合
    expect(gameStore.addMessage).toHaveBeenCalledWith('【战斗摘要】AI 原始摘要', 'assistant');
    expect(gameStore.requestCombatContinue).toHaveBeenCalledWith('玩家改过的战斗总结');
    // 🔴 时序：exitCombat **先于** requestCombatContinue（exitCombat 会清 combatContinue，
    //    顺序反了请求就被清掉、玩家点了「继续」却没有下一回合）
    expect(gameStore.exitCombat.mock.invocationCallOrder[0]).toBeLessThan(
      gameStore.requestCombatContinue.mock.invocationCallOrder[0],
    );
    expect((pipeline as any).buildContext('输入').recentCombat).toEqual({
      allies: ['理查德'],
      enemies: ['骷髅'],
      outcome: 'ally_win',
      endedAtTurn: 7,
    });
    expect(gameStore.exitCombat).toHaveBeenCalled();
    // EXP 账务：level 2 × tier1 系数 10 = 20 → 单一存活者（理查德）得 20
    expect(commitDomainCommandSpy).toHaveBeenCalledWith(
      expect.arrayContaining([
        expect.objectContaining({
          op: 'update_character',
          target: 'characters.理查德',
          value: { totalExp: 20 },
        }),
        expect.objectContaining({ op: 'set_hp', target: 'characters.理查德' }),
      ]),
    );

    // ② 放弃的战斗：不弹确认、不注入、不覆盖已结算记录
    (gameStore.awaitCombatSettlement as ReturnType<typeof vi.fn>).mockClear();
    (gameStore.addMessage as ReturnType<typeof vi.fn>).mockClear();
    (gameStore.exitCombat as ReturnType<typeof vi.fn>).mockClear();
    runCombatSandboxMock.mockImplementation(async (opts: Record<string, any>) => ({
      state: opts.state,
      output: '轮到你行动。',
      ended: false,
      awaitingPlayer: true,
      patches: [],
      transcript: [...opts.transcript],
    }));
    await (pipeline as any).handleCombatTrigger(
      { combatType: '标准', allies: '理查德', enemies: '骷髅' } as never,
      '',
    );
    const startPromise = holder.handle!.start!();
    await vi.waitFor(() => expect(typeof holder.handle?.abandon).toBe('function'));
    holder.handle!.abandon!();
    await startPromise;
    expect(gameStore.awaitCombatSettlement).not.toHaveBeenCalled();
    expect(gameStore.addMessage).not.toHaveBeenCalled();
    expect((pipeline as any)._recentCombat.outcome).toBe('ally_win');
  });

  it('无活跃存档回合数时 pre-combat 快照 turn 兜底 0（不阻塞开战）', async () => {
    const holder: { handle: any } = { handle: null };
    const gameStore = makeGameStore({
      characters: [playerCharStub()],
      enterCombat: vi.fn(),
      exitCombat: vi.fn(),
      setCombatReady: vi.fn(),
      updateAgentStatus: vi.fn(),
      clearAgentStatus: vi.fn(),
      setCombatCoordinator: vi.fn((h: unknown) => (holder.handle = h)),
      addMessage: vi.fn(),
      activeSave: null,
    });
    const pipeline = makePipeline(gameStore, {
      apiPool: [{ id: 'ep1', name: 'ep', model: 'm' }],
    });
    vi.spyOn(pipeline as any, 'getClientFactory').mockReturnValue(vi.fn(() => stubClient()));
    endImmediatelyMock();

    await (pipeline as any).handleCombatTrigger(
      { combatType: '标准', allies: '理查德', enemies: '骷髅' } as never,
      '',
    );
    await holder.handle!.start!();

    expect(createSnapshotSpy).toHaveBeenCalledWith('pre-combat', 0);
  });

  it('FP 按上下文给：meta.fpReward 透传为 profile.fp；缺席不发 FP patch', async () => {
    const holder: { handle: any } = { handle: null };
    const gameStore = makeGameStore({
      characters: [playerCharStub()],
      enterCombat: vi.fn(),
      exitCombat: vi.fn(),
      setCombatReady: vi.fn(),
      updateAgentStatus: vi.fn(),
      clearAgentStatus: vi.fn(),
      setCombatCoordinator: vi.fn((h: unknown) => (holder.handle = h)),
      addMessage: vi.fn(),
      awaitCombatSettlement: vi.fn(async (p: { summaryText: string }) => p.summaryText),
      activeSave: { id: 's', metadata: { totalTurns: 2 } },
    });
    const pipeline = makePipeline(gameStore, { apiPool: [{ id: 'ep1', name: 'ep', model: 'm' }] });
    vi.spyOn(pipeline as any, 'getClientFactory').mockReturnValue(vi.fn(() => stubClient()));

    // ① 协议/上下文给出 FP 规则 → 终局 AI 写入 meta.fpReward → 结算发 profile.fp delta
    runCombatSandboxMock.mockImplementation(async (opts: Record<string, any>) => {
      const state = opts.state;
      state.meta.phase = 'ended';
      state.meta.outcome = 'ally_win';
      state.meta.fpReward = 7;
      return {
        state,
        output: 'ok',
        ended: true,
        awaitingPlayer: false,
        outcome: 'ally_win',
        patches: [],
        transcript: [...opts.transcript],
      };
    });
    await (pipeline as any).handleCombatTrigger(
      { combatType: '标准', allies: '理查德', enemies: '骷髅' } as never,
      '',
    );
    await holder.handle!.start!();
    expect(commitDomainCommandSpy).toHaveBeenCalledWith(
      expect.arrayContaining([
        expect.objectContaining({ op: 'delta_variable', target: 'profile.fp', amount: 7 }),
      ]),
    );
    expect(gameStore.awaitCombatSettlement).toHaveBeenCalledWith(
      expect.objectContaining({ totalFp: 7 }),
    );

    // ② 上文没有任何 FP 规则（AI 不写 fpReward）→ 不产 FP patch（保持现状）
    endImmediatelyMock();
    commitDomainCommandSpy.mockClear();
    await (pipeline as any).handleCombatTrigger(
      { combatType: '标准', allies: '理查德', enemies: '骷髅' } as never,
      '',
    );
    await holder.handle!.start!();
    const domainCalls = commitDomainCommandSpy.mock.calls as unknown as Array<
      [{ target?: string }[]]
    >;
    expect(domainCalls[0][0].some((p) => p.target === 'profile.fp')).toBe(false);
  });

  it('刷新续战：读回持久化的 preSnapshotId 并重建句柄（restartCombat 不再走 rejected）', async () => {
    const holder: { handle: any } = { handle: null };
    const gameStore = makeGameStore({
      characters: [playerCharStub()],
      enterCombat: vi.fn(),
      exitCombat: vi.fn(),
      setCombatReady: vi.fn(),
      updateAgentStatus: vi.fn(),
      clearAgentStatus: vi.fn(),
      setCombatCoordinator: vi.fn((h: unknown) => (holder.handle = h)),
      addMessage: vi.fn(),
      activeSave: { id: 's', metadata: { totalTurns: 6 } },
    });
    const pipeline = makePipeline(gameStore, { apiPool: [{ id: 'ep1', name: 'ep', model: 'm' }] });
    vi.spyOn(pipeline as any, 'getClientFactory').mockReturnValue(vi.fn(() => stubClient()));

    const storedState = createCombatState({
      combatants: [
        { character: playerCharStub() as never, side: 'ally' },
        { name: '骷髅', side: 'enemy', tier: 1, level: 1 },
      ],
      meta: { combatType: '标准', environment: '旷野' },
    });
    getCombatSandboxMock.mockResolvedValue({
      saveId: 'save-test',
      updatedAt: 1,
      state: storedState,
      transcript: [{ role: 'system', content: '主持开始' }],
      preSnapshotId: 'snap-before-combat',
    } as never);

    expect(await pipeline.resumeCombatSandbox()).toBe(true);

    // 句柄按持久化的 preSnapshotId 重建 —— game-store.restartCombat 的两个 reject 判据都不成立
    expect(holder.handle?.preSnapshotId).toBe('snap-before-combat');
    expect(typeof holder.handle?.restart).toBe('function');
    // 续战不得新打 pre-combat 快照（否则「重开」会退回战斗中途）
    expect(createSnapshotSpy).not.toHaveBeenCalled();

    // restart 回调在刷新后可用：从权威状态反推 marker，重触发就绪面板
    await holder.handle.restart();
    expect(gameStore.setCombatReady).toHaveBeenCalledWith(
      expect.objectContaining({ allies: ['理查德'], enemies: ['骷髅'] }),
    );
  });
});

// ══════════════════════════════════════════════════════════════════════════════
// T2：沙盒开战 —— 参战范围（名单内 only）+ 开场输入（marker 组装）+ 主持流程来源
// ══════════════════════════════════════════════════════════════════════════════
describe('T2 沙盒开战参战范围 + 开场输入', () => {
  function playerCharStub() {
    return {
      id: 'hero',
      name: '理查德',
      type: 'player',
      tier: 1,
      level: 1,
      attributes: { str: 5, dex: 5, con: 5, int: 5, spi: 5 },
      hp: 100,
      maxHp: 100,
      mp: 50,
      maxMp: 50,
      sp: 50,
      maxSp: 50,
      inventory: [],
      skills: [],
      statusEffects: [],
    };
  }

  function stubClient() {
    return { chatWithTools: vi.fn() };
  }

  function captureMock() {
    let captured: Record<string, any> | null = null;
    runCombatSandboxMock.mockImplementation(async (opts: Record<string, any>) => {
      captured = opts;
      const state = opts.state;
      state.meta.phase = 'ended';
      state.meta.outcome = 'ally_win';
      return {
        state,
        output: 'ok',
        ended: true,
        awaitingPlayer: false,
        outcome: 'ally_win',
        patches: [],
        transcript: [...opts.transcript],
      };
    });
    return () => captured;
  }

  function combatGameStore(holder?: { handle: any }) {
    return makeGameStore({
      characters: [playerCharStub()],
      enterCombat: vi.fn(),
      exitCombat: vi.fn(),
      setCombatReady: vi.fn(),
      updateAgentStatus: vi.fn(),
      clearAgentStatus: vi.fn(),
      setCombatCoordinator: holder ? vi.fn((h: unknown) => (holder.handle = h)) : vi.fn(),
      addMessage: vi.fn(),
      awaitCombatSettlement: vi.fn(async (p: { summaryText: string }) => p.summaryText),
    });
  }

  beforeEach(() => {
    runCombatSandboxMock.mockReset();
    loadCombatProtocolMock.mockReset().mockResolvedValue('协议正文');
    getCombatSandboxMock.mockReset().mockResolvedValue(undefined);
    saveCombatSandboxMock.mockReset().mockResolvedValue(undefined);
    deleteCombatSandboxMock.mockReset().mockResolvedValue(undefined);
    commitDomainCommandSpy.mockReset().mockResolvedValue(undefined);
    createSnapshotSpy.mockClear();
  });

  it('组装开场输入（战斗类型/环境/正文）+ 主持流程取 chainData 的 combat.systemPrompt', async () => {
    const holder: { handle: any } = { handle: null };
    const gameStore = combatGameStore(holder);
    const pipeline = makePipeline(gameStore, {
      apiPool: [{ id: 'ep1', name: 'ep', model: 'm' }],
    });
    (pipeline as any).chainData = {
      agentConfigs: [{ agentId: 'combat', systemPrompt: 'FLOW_SKELETON' }],
      presets: [],
      worldBooks: [],
      agentDefaults: {},
    };
    vi.spyOn(pipeline as any, 'getClientFactory').mockReturnValue(vi.fn(() => stubClient()));
    const captured = captureMock();

    await (pipeline as any).handleCombatTrigger(
      {
        combatType: '死斗',
        environment: '竞技场',
        bodyText: '决一死战',
        allies: '理查德',
        enemies: '冠军',
      } as never,
      '理查德推开了竞技场的大门，冠军早已等候。',
    );
    expect(runCombatSandboxMock).not.toHaveBeenCalled();
    await holder.handle!.start!();

    const opts = captured();
    expect(opts).not.toBeNull();
    expect(opts!.playerInput).toContain('战斗类型: 死斗');
    expect(opts!.playerInput).toContain('环境: 竞技场');
    expect(opts!.playerInput).toContain('决一死战');
    expect(opts!.playerInput).toContain('理查德推开了竞技场的大门，冠军早已等候。');
    expect(opts!.systemPrompt).toBe('FLOW_SKELETON');
    expect(opts!.protocolText).toBe('协议正文');
  });

  it('marker 缺 environment/bodyText → 开场输入只留战斗类型与参战方；chainData 缺省 → 不传主持流程', async () => {
    const holder: { handle: any } = { handle: null };
    const gameStore = combatGameStore(holder);
    const pipeline = makePipeline(gameStore, {
      apiPool: [{ id: 'ep1', name: 'ep', model: 'm' }],
    });
    vi.spyOn(pipeline as any, 'getClientFactory').mockReturnValue(vi.fn(() => stubClient()));
    const captured = captureMock();

    await (pipeline as any).handleCombatTrigger(
      { combatType: '标准', allies: '理查德', enemies: '骷髅' } as never,
      '',
    );
    await holder.handle!.start!();

    const opts = captured();
    expect(opts!.playerInput).toBe('战斗类型: 标准\n参战方: 我方: 理查德；敌方: 骷髅');
    expect(opts!.systemPrompt).toBeUndefined();
  });

  it('无 allies/enemies 名单声明 → 开场输入不含参战方行（不臆造名单）', async () => {
    const holder: { handle: any } = { handle: null };
    const gameStore = combatGameStore(holder);
    const pipeline = makePipeline(gameStore, {
      apiPool: [{ id: 'ep1', name: 'ep', model: 'm' }],
    });
    vi.spyOn(pipeline as any, 'getClientFactory').mockReturnValue(vi.fn(() => stubClient()));
    const captured = captureMock();

    await (pipeline as any).handleCombatTrigger({ combatType: '标准' } as never, '');
    await holder.handle!.start!();

    expect(captured()!.playerInput).toBe('战斗类型: 标准');
  });

  // 🔴 2026-08-10 真机 debug：combat_trigger 声明名单后，名单外角色曾被当敌方拉进战斗面板。
  it('F3：名单声明时只拉名单内角色 + player 本体：名单外旁观 NPC 不进战斗', async () => {
    const holder: { handle: any } = { handle: null };
    const gameStore = combatGameStore(holder);
    gameStore.characters = [
      playerCharStub(),
      { ...playerCharStub(), id: 'npc_dalian', name: '妲丽安', type: 'npc', hp: 30, maxHp: 30 },
      {
        ...playerCharStub(),
        id: 'monster_sludge',
        name: '沼泥潜兽',
        type: 'monster',
        hp: 20,
        maxHp: 20,
      },
      {
        ...playerCharStub(),
        id: 'npc_oswald',
        name: '奥斯瓦尔德·狼牙',
        type: 'npc',
        hp: 5,
        maxHp: 5,
      },
    ];
    const pipeline = makePipeline(gameStore, {
      apiPool: [{ id: 'ep1', name: 'ep', model: 'm' }],
    });
    vi.spyOn(pipeline as any, 'getClientFactory').mockReturnValue(vi.fn(() => stubClient()));
    const captured = captureMock();

    await (pipeline as any).handleCombatTrigger(
      { combatType: '标准', allies: '妲丽安', enemies: '沼泥潜兽' } as never,
      '',
    );
    expect(gameStore.setCombatReady).toHaveBeenCalledWith(
      expect.objectContaining({
        allies: ['妲丽安'],
        enemies: ['沼泥潜兽'],
      }),
    );
    await holder.handle!.start!();

    const names = Object.keys(captured()!.state.units).sort();
    // 只有名单内双方 + player；奥斯瓦尔德（名单外旁观者）绝不参战
    expect(names).toEqual(['妲丽安', '沼泥潜兽', '理查德'].sort());
    expect(names).toHaveLength(3);
  });

  it('F3：名单缺省时保持旧行为：所有存活角色全拉（player=ally，其余=enemy）', async () => {
    const holder: { handle: any } = { handle: null };
    const gameStore = combatGameStore(holder);
    gameStore.characters = [
      playerCharStub(),
      { ...playerCharStub(), id: 'npc_a', name: '路人甲', type: 'npc', hp: 10, maxHp: 10 },
      { ...playerCharStub(), id: 'npc_b', name: '路人乙', type: 'npc', hp: 10, maxHp: 10 },
      { ...playerCharStub(), id: 'npc_dead', name: '已倒下者', type: 'npc', hp: 0, maxHp: 10 },
    ];
    const pipeline = makePipeline(gameStore, {
      apiPool: [{ id: 'ep1', name: 'ep', model: 'm' }],
    });
    vi.spyOn(pipeline as any, 'getClientFactory').mockReturnValue(vi.fn(() => stubClient()));
    const captured = captureMock();

    await (pipeline as any).handleCombatTrigger({ combatType: '标准' } as never, '');
    // 无名单 → combat_ready 不带 allies/enemies（缺省缺席）
    expect(gameStore.setCombatReady).toHaveBeenCalledWith(
      expect.not.objectContaining({ allies: expect.anything() }) as never,
    );
    await holder.handle!.start!();

    const names = Object.keys(captured()!.state.units).sort();
    // 期望数组按 .sort() 的 UTF-16 码点序（乙 U+4E59 在 甲 U+7532 前），与 received 同口径
    expect(names).toEqual(['理查德', '路人乙', '路人甲'].sort());
  });
});

// ══════════════════════════════════════════════════════════════════════════
// F10（2026-09-04）：显式 API 绑定失效必须 fail-closed，绝不把请求换到别的 provider
// ══════════════════════════════════════════════════════════════════════════
describe('F10 端点绑定 fail-closed（buildAgentConfigs）', () => {
  it('🔴 主 DAG（story）显式绑定的池已删除 → 抛 EndpointBindingError（fail-stop）', () => {
    const pipeline = makePipeline({}, { apiPool: [{ id: 'B', name: 'B', model: 'm-b' }] });
    patchAgentSettings((pipeline as any).settings.settings, 'story', { model: 'A' });

    expect(() => (pipeline as any).buildAgentConfigs({})).toThrow(EndpointBindingError);
  });

  it('🔴 错误携带 agentId 与失效 id（用户可见的修整指引）', () => {
    const pipeline = makePipeline({}, { apiPool: [{ id: 'B', name: 'B', model: 'm-b' }] });
    patchAgentSettings((pipeline as any).settings.settings, 'story', { model: 'DELETED' });

    try {
      (pipeline as any).buildAgentConfigs({});
      expect.unreachable('应当抛错');
    } catch (err) {
      expect(err).toBeInstanceOf(EndpointBindingError);
      expect((err as EndpointBindingError).agentId).toBe('story');
      expect((err as EndpointBindingError).requestedPoolId).toBe('DELETED');
    }
  });

  it('🔴 侧链（entity_gen）显式绑定失效 → 不抛（本轮不拖垮主 DAG），但端点不装配', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const pipeline = makePipeline({}, { apiPool: [{ id: 'B', name: 'B', model: 'm-b' }] });
    patchAgentSettings((pipeline as any).settings.settings, 'entity_gen', { model: 'A' });

    const configs = (pipeline as any).buildAgentConfigs({});
    const story = configs.find((c: { agentId: string }) => c.agentId === 'story');
    const itemGen = configs.find((c: { agentId: string }) => c.agentId === 'entity_gen');

    // 主 DAG 照常（走默认 B），侧链端点悬空（apiEndpointId='' → 调用点再判跳过）
    expect(story.apiEndpointId).toBe('B');
    expect(itemGen.apiEndpointId).toBe('');
    // 跳过是可见的：console.warn 带 agent 名与失效 id
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('entity_gen'));
    expect(warn.mock.calls.join('\n')).toContain('fail-closed');
    warn.mockRestore();
  });

  it('未设置 + 空池 → 不抛（首次配置淡失败走老路，apiEndpointId 为空）', () => {
    const pipeline = makePipeline(); // 默认 apiPool: []
    const configs = (pipeline as any).buildAgentConfigs({});
    const story = configs.find((c: { agentId: string }) => c.agentId === 'story');
    expect(story).toBeDefined();
    expect(story.apiEndpointId).toBe('');
  });

  it('未设置 + 非空池 → 默认端点（池首项）—— 首次配置体验不回归', () => {
    const pipeline = makePipeline(
      {},
      {
        apiPool: [
          { id: 'B', name: 'B', model: 'm-b' },
          { id: 'C', name: 'C', model: 'm-c' },
        ],
      },
    );
    const configs = (pipeline as any).buildAgentConfigs({});
    const story = configs.find((c: { agentId: string }) => c.agentId === 'story');
    expect(story.apiEndpointId).toBe('B');
    expect(story.model).toBe('m-b');
  });

  it('重排池不改变既有显式绑定（绑定语义与池顺序无关）', () => {
    const pipeline = makePipeline(
      {},
      {
        apiPool: [
          { id: 'C', name: 'C', model: 'm-c' },
          { id: 'B', name: 'B', model: 'm-b' },
        ],
      },
    );
    patchAgentSettings((pipeline as any).settings.settings, 'story', { model: 'B' });
    const configs = (pipeline as any).buildAgentConfigs({});
    const story = configs.find((c: { agentId: string }) => c.agentId === 'story');
    expect(story.apiEndpointId).toBe('B');
    expect(story.model).toBe('m-b');
  });
});

describe('F10 端点绑定 fail-closed（getEndpointForAgent 侧链热路径）', () => {
  it('🔴 显式绑定失效 → undefined + console.error（绝不换用池里别的 provider）', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const pipeline = makePipeline({}, { apiPool: [{ id: 'B', name: 'B', model: 'm-b' }] });
    patchAgentSettings((pipeline as any).settings.settings, 'combat', { model: 'A' });

    const endpoint = (pipeline as any).getEndpointForAgent('combat');
    expect(endpoint).toBeUndefined();
    expect(error.mock.calls[0][0]).toContain('combat');
    expect(error.mock.calls[0][0]).toContain('fail-closed');
    expect(error.mock.calls[0][0]).toContain('A');
    error.mockRestore();
    vi.restoreAllMocks();
  });

  it('未设置 + 非空池 → 默认端点（侧链老路也不回归）', () => {
    const pipeline = makePipeline({}, { apiPool: [{ id: 'B', name: 'B', model: 'm-b' }] });
    const endpoint = (pipeline as any).getEndpointForAgent('entity_gen');
    expect(endpoint?.id).toBe('B');
  });

  it('🔴 默认层悬空绑定（内容包硬编码坏 id）→ 回落默认端点，不静默掐链', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const pipeline = makePipeline({}, { apiPool: [{ id: 'B', name: 'B', model: 'm-b' }] });
    // 内容包 agentDefaults 塞了设备本地 pool id；用户覆写层没有 entity_gen
    (pipeline as any).chainData = { agentDefaults: { entity_gen: { model: '42f7ea15-stale' } } };

    const endpoint = (pipeline as any).getEndpointForAgent('entity_gen');
    expect(endpoint?.id).toBe('B');
    expect(error).not.toHaveBeenCalled();
    // 📌 S-00（2026-11-14）：悬空的默认层 id 已在读取咽喉 getAgentSettings 处按「未设置」处理，
    //    直接解析到默认端点 —— 不再走 stale-binding 再回落那条 warn 分支。
    void warn;
    vi.restoreAllMocks();
  });

  it('S-00：主 DAG 的 story 只在默认层带悬空 id → 不停轮，走池首项', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const pipeline = makePipeline({}, { apiPool: [{ id: 'B', name: 'B', model: 'm-b' }] });
    const configs = (pipeline as any).buildAgentConfigs({
      story: { model: 'author-machine-uuid' },
    });
    const story = configs.find((config: any) => config.agentId === 'story');
    expect(story.apiEndpointId).toBe('B');
    vi.restoreAllMocks();
  });

  it('F10：主 DAG 的 story 用户覆写层绑了已删除的池 → 仍抛 EndpointBindingError', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const pipeline = makePipeline({}, { apiPool: [{ id: 'B', name: 'B', model: 'm-b' }] });
    patchAgentSettings((pipeline as any).settings.settings, 'story', { model: 'deleted-A' });
    expect(() => (pipeline as any).buildAgentConfigs({})).toThrow(EndpointBindingError);
    vi.restoreAllMocks();
  });

  it('🔴 默认层悬空，但用户覆写层也显式绑了同一个坏 id → 仍 fail-closed', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const pipeline = makePipeline({}, { apiPool: [{ id: 'B', name: 'B', model: 'm-b' }] });
    (pipeline as any).chainData = { agentDefaults: { entity_gen: { model: '42f7ea15-stale' } } };
    patchAgentSettings((pipeline as any).settings.settings, 'entity_gen', {
      model: '42f7ea15-stale',
    });

    const endpoint = (pipeline as any).getEndpointForAgent('entity_gen');
    expect(endpoint).toBeUndefined();
    expect(error.mock.calls[0][0]).toContain('entity_gen');
    vi.restoreAllMocks();
  });
});

describe('F10 🔴 集成：选中 A 删掉 A，provider B 一个字节都收不到', () => {
  it('run() 在 dispatch 之前停轮：story 绑定失效 → fetch 零调用 + 可见报错', async () => {
    // 池里只剩 B；story 显式绑定的 A 已被删除 —— 旧实现会静默把请求发给 B
    const settings = makeSettingsStore({
      apiPool: [
        {
          id: 'B',
          name: 'B',
          provider: 'provider-b',
          baseUrl: 'https://b.example.test/v1',
          apiKey: 'k',
          model: 'm-b',
        },
      ],
    });
    patchAgentSettings(settings.settings, 'story', { model: 'A' });

    const originalFetch = globalThis.fetch;
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      headers: new Headers(),
      json: async () => ({}),
      text: async () => '',
    } as Response);

    const pipeline = new GamePipeline({
      gameStore: makeGameStore(),
      settingsStore: settings,
      saveId: 'save-test',
    });

    const ok = await pipeline.run('向 B 发起一次不该发生的请求');

    expect(ok).toBe(false);
    expect(globalThis.fetch).not.toHaveBeenCalled();
    // 用户可见：toastSpy（ui-store mock）与 activityMessage 都带着修整指引
    expect(toastSpy).toHaveBeenCalledWith(expect.stringContaining('story'), 'error', 6000);

    globalThis.fetch = originalFetch;
  });
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

describe('independent review ownership repros', () => {
  it('disposed memory task cannot publish into another save', async () => {
    const gate = deferred<any>();
    summarizeAndSaveMock.mockReturnValueOnce(gate.promise);
    const game = makeGameStore();
    const pipeline = new GamePipeline({
      gameStore: game,
      settingsStore: makeSettingsStore(),
      saveId: 'save-test',
    });
    const task = (pipeline as any).persistMemorySummary(makeResult('memory_summary', 'summary'));
    await vi.waitFor(() => expect(summarizeAndSaveMock).toHaveBeenCalled());
    pipeline.dispose();
    game.activeSaveId = 'save-b';
    game.recentMemories = [];
    gate.resolve({ id: 'memory-a', saveId: 'save-test', importance: 5, keywords: [] });
    await task;
    expect(game.recentMemories).toEqual([]);
  });

  it('leaving during the opening claim does not permanently consume an empty opening', async () => {
    const gate = deferred<boolean>();
    const game = makeGameStore({
      openingPrompt: 'Opening',
      markOpeningPromptConsumed: vi.fn(() => gate.promise),
    });
    const pipeline = new GamePipeline({
      gameStore: game,
      settingsStore: makeSettingsStore(),
      saveId: 'save-test',
    });
    const task = pipeline.sendOpeningPrompt();
    await vi.waitFor(() => expect(game.markOpeningPromptConsumed).toHaveBeenCalled());
    pipeline.dispose();
    gate.resolve(true);
    await task;
    expect(game.addMessage).not.toHaveBeenCalled();
    expect(game.releaseOpeningPromptClaim).toHaveBeenCalled();
  });
});
it('Stop then same-save remount cannot start a run before old cleanup drains', async () => {
  const game = makeGameStore();
  const settings = makeSettingsStore();
  const first = new GamePipeline({ gameStore: game, settingsStore: settings, saveId: 'save-test' });
  const gate = deferred<void>();
  vi.spyOn(first as any, 'buildContext').mockImplementation(() => {
    (first as any).pendingPlotTasks.push(gate.promise);
    throw new Error('controlled failure while a background task is pending');
  });
  const running = first.run('first');
  first.abort();
  first.dispose();
  game.isGenerating = false; // GamePage.onBeforeUnmount and loadSave.clearActive both do this.
  const second = new GamePipeline({
    gameStore: game,
    settingsStore: settings,
    saveId: 'save-test',
  });
  const buildSecond = vi.spyOn(second as any, 'buildContext').mockImplementation(() => {
    throw new Error('new run entered while previous cleanup remained pending');
  });
  const next = second.run('second');
  const admittedBeforeCleanup = buildSecond.mock.calls.length;
  gate.resolve();
  await Promise.all([running, next]);
  expect(admittedBeforeCleanup).toBe(0);
});

// ═══════════════════════════════════════════════════════════
// Story 上下文新模式（v2）：模式准入与每回合摘要落库（计划 §10.2 / §11.3）
// ═══════════════════════════════════════════════════════════

describe('Story 上下文新模式（v2）', () => {
  const v2Save = {
    id: 'save-test',
    metadata: { totalTurns: 1, storyContextV2: { schema: 1, markedAt: 1 } },
  };

  function v2Messages() {
    return [
      { id: 'u1', role: 'user', content: '推门', timestamp: 1, turn: 1 },
      { id: 'sys1', role: 'system', content: '卡片', timestamp: 2, turn: 1 },
      { id: 'a1', role: 'assistant', content: '门开了。', timestamp: 3, turn: 1 },
    ];
  }

  it('测试档 + 开关关闭：run() 在任何写入之前拒绝并提示', async () => {
    toastSpy.mockClear();
    const gameStore = makeGameStore({ activeSave: v2Save });
    const pipeline = new GamePipeline({
      gameStore,
      settingsStore: makeSettingsStore({ storyContextV2Enabled: false }),
      saveId: 'save-test',
    });
    expect(await pipeline.run('继续')).toBe(false);
    expect(gameStore.addMessage).not.toHaveBeenCalled();
    expect(toastSpy).toHaveBeenCalledWith(expect.stringContaining('测试存档'), 'warning', 6000);
  });

  it('memory_summary 输出只解析成草稿，不交给旧 summarizeAndSave；接纳后按回合消息 id 落库', async () => {
    summarizeAndSaveMock.mockClear();
    const db = await import('@engine/persistence/database');
    vi.mocked(db.commitStoryTurnMemory).mockClear();
    const gameStore = makeGameStore({ activeSave: v2Save, messages: v2Messages() });
    const pipeline = new GamePipeline({
      gameStore,
      settingsStore: makeSettingsStore({ storyContextV2Enabled: true }),
      saveId: 'save-test',
    }) as any;
    pipeline.runMode = 'v2';
    pipeline.lastStoryMessage = { id: 'a1', turn: 1, content: '门开了。' };

    await pipeline.handleAgentResult(
      makeResult(
        'memory_summary',
        '<json>{"segments":[{"event":"进城","content":"推门进了酒馆。"}]}</json>',
      ),
    );
    expect(summarizeAndSaveMock).not.toHaveBeenCalled();

    await pipeline.commitStoryTurnSummary();
    expect(db.commitStoryTurnMemory).toHaveBeenCalledWith(
      'save-test',
      'u1',
      [
        expect.objectContaining({
          saveId: 'save-test',
          sourceTurnKey: 'u1',
          sourceMessageIds: ['u1', 'a1'],
          order: 0,
          content: '推门进了酒馆。',
          eventName: '进城',
          sourceFingerprint: expect.stringMatching(/^story-source-v1:/),
        }),
      ],
      [],
      expect.objectContaining({ isCurrent: expect.any(Function) }),
    );
  });

  it('归档判断：本轮开始的未结事件 + 正文逐字依据 → 归档覆盖该事件全部片段（Q13 / T46 / T57）', async () => {
    const db = await import('@engine/persistence/database');
    vi.mocked(db.commitStoryTurnMemory).mockClear();
    const earlier = {
      id: 'seg-old',
      sourceTurnKey: 'u0',
      sourceMessageIds: ['u0', 'a0'],
      order: 0,
      content: '接下送信委托',
      eventName: '送信',
      saveId: 'save-test',
      createdAt: 1,
    };
    vi.mocked(db.getStoryTurnSummaries).mockResolvedValueOnce([earlier] as any);
    const history = [
      { id: 'u0', role: 'user', content: '接委托', timestamp: 0, turn: 0 },
      { id: 'a0', role: 'assistant', content: '你接下了送信的委托。', timestamp: 0, turn: 0 },
    ];
    const gameStore = makeGameStore({
      activeSave: v2Save,
      messages: [
        ...history,
        { id: 'u1', role: 'user', content: '交信', timestamp: 1, turn: 1 },
        {
          id: 'a1',
          role: 'assistant',
          content: '老人接过信，连声道谢。委托就此完成。',
          timestamp: 2,
          turn: 1,
        },
      ],
    });
    const pipeline = new GamePipeline({
      gameStore,
      settingsStore: makeSettingsStore({ storyContextV2Enabled: true }),
      saveId: 'save-test',
    }) as any;
    pipeline.runMode = 'v2';
    Object.assign(earlier, storyTurnSource(collectCompleteStoryTurns(history as any)[0]));
    const context: any = { history };
    await pipeline.prepareStoryContextV2({}, context);
    expect(context.storyOpenEvents).toContain('【送信】');
    expect(context.storyOpenEvents).toContain('接下送信委托');

    pipeline.lastStoryMessage = { id: 'a1', turn: 1, content: '' };
    await pipeline.handleAgentResult(
      makeResult(
        'memory_summary',
        JSON.stringify({
          archives: [
            {
              event: '送信',
              outcome: 'completed',
              evidence: '委托就此完成。',
              overview: '把信送到了老人手里',
              detail: { promises: '' },
            },
            { event: '虚构事件', outcome: 'failed', evidence: '不存在', overview: 'x' },
          ],
          segments: [{ event: '送信', content: '把信交给老人。' }],
        }),
      ),
    );
    await pipeline.commitStoryTurnSummary();

    const [, turnKey, summaries, archives] = vi.mocked(db.commitStoryTurnMemory).mock
      .calls[0] as any[];
    expect(turnKey).toBe('u1');
    expect(archives).toHaveLength(1);
    expect(archives[0]).toMatchObject({
      eventName: '送信',
      outcome: 'completed',
      sourceTurnKey: 'u1',
      sourceMessageIds: ['u1', 'a1'],
    });
    expect(archives[0].coveredSegmentIds).toEqual(['seg-old', summaries[0].id]);
    // 没有正文依据的判断被拦下并提示
    expect(toastSpy).toHaveBeenCalledWith(expect.stringContaining('虚构事件'), 'warning', 6000);
  });

  it('简要归档前台先落库并写入待细化任务，详情重写转入后台；失败时保留简要版本并记录重试状态（CTX-03 / D29）', async () => {
    const db = await import('@engine/persistence/database');
    const messages = [
      { id: 'u0', role: 'user', content: '接委托', timestamp: 0, turn: 0 },
      {
        id: 'a0',
        role: 'assistant',
        content: '老人托你送信，报酬三十银币。',
        timestamp: 0,
        turn: 0,
      },
      { id: 'u1', role: 'user', content: '交信', timestamp: 1, turn: 1 },
      {
        id: 'a1',
        role: 'assistant',
        content: '收信人收下了信。委托就此完成。',
        timestamp: 2,
        turn: 1,
      },
    ];
    const archiveDecision = {
      archives: [
        {
          event: '送信',
          outcome: 'completed',
          evidence: '委托就此完成',
          overview: '把信送到了',
          detail: { cause: '摘要版起因' },
        },
      ],
      segments: [{ event: '送信', content: '交了信。' }],
    };
    const earlier = {
      id: 'seg-old',
      sourceTurnKey: 'u0',
      sourceMessageIds: ['u0', 'a0'],
      order: 0,
      content: '接下送信委托',
      eventName: '送信',
      saveId: 'save-test',
      createdAt: 1,
    };

    Object.assign(earlier, storyTurnSource(collectCompleteStoryTurns(messages as any)[0]));
    async function runWith(chatImpl: (req: any) => Promise<any>) {
      vi.mocked(db.commitStoryTurnMemory).mockClear();
      vi.mocked(db.commitStoryArchiveRetry).mockClear();
      vi.mocked(db.recordStoryArchiveRetryFailure).mockClear();
      let storedSummaries: any[] = [earlier];
      let storedArchives: any[] = [];
      let storedRetries: any[] = [];
      vi.mocked(db.getMessages).mockResolvedValue(messages as any);
      vi.mocked(db.getStoryTurnSummaries).mockImplementation(async () => storedSummaries);
      vi.mocked(db.getStoryArchives).mockImplementation(async () => storedArchives);
      vi.mocked(db.getStoryArchiveRetries).mockImplementation(async () => storedRetries);
      vi.mocked(db.commitStoryTurnMemory).mockImplementationOnce(
        async (_saveId, _turnKey, summaries, archives, options) => {
          storedSummaries = [earlier, ...summaries];
          storedArchives = [...archives];
          storedRetries = [...(options?.retries ?? [])];
          return true;
        },
      );
      vi.mocked(db.commitStoryArchiveRetry).mockImplementationOnce(
        async (_saveId, retryId, nextArchives) => {
          storedArchives = [...nextArchives];
          storedRetries = storedRetries.filter((r) => r.id !== retryId);
          return true;
        },
      );

      const pipeline = new GamePipeline({
        gameStore: makeGameStore({ activeSave: v2Save, messages }),
        settingsStore: makeSettingsStore({ storyContextV2Enabled: true }),
        saveId: 'save-test',
      }) as any;
      pipeline.runMode = 'v2';
      await pipeline.prepareStoryContextV2({}, { history: messages.slice(0, 2) });
      pipeline.getEndpointForAgent = () => ({ id: 'ep', defaultModel: 'm' });
      const chat = vi.fn(chatImpl);
      pipeline.getClientFactory = () => () => ({ chat });
      pipeline.lastStoryMessage = { id: 'a1', turn: 1, content: '' };
      await pipeline.handleAgentResult(
        makeResult('memory_summary', JSON.stringify(archiveDecision)),
      );
      await pipeline.commitStoryTurnSummary();
      const foregroundArchives = (vi.mocked(db.commitStoryTurnMemory).mock.calls[0] as any[])[3];
      const foregroundOptions = (vi.mocked(db.commitStoryTurnMemory).mock.calls[0] as any[])[4];
      // 前台只落简要版 + 逐条待细化任务，不阻塞等待原文重写
      expect(foregroundArchives[0].detailSource).toBe('summary');
      expect(foregroundOptions.retries).toHaveLength(1);
      expect(chat).not.toHaveBeenCalled();

      await pipeline.waitForBackgroundArchiveRefinement();
      pipeline.dispose();
      return { chat, archive: storedArchives[0], retries: storedRetries };
    }

    const ok = await runWith(async () => ({
      rawResponse: '{"cause":"老人托付","promises":"报酬三十银币"}',
    }));
    const sent = ok.chat.mock.calls[0][0].messages[1].content as string;
    expect(sent).toContain('老人托你送信，报酬三十银币。');
    expect(sent).toContain('收信人收下了信。委托就此完成。');
    expect(ok.archive.detailSource).toBe('source-text');
    expect(ok.archive.detail.promises).toBe('报酬三十银币');
    expect(ok.retries).toEqual([]);

    const failed = await runWith(async () => ({ rawResponse: '', error: 'timeout' }));
    expect(failed.archive.detailSource).toBe('summary');
    expect(failed.archive.detail.cause).toBe('摘要版起因');
    expect(failed.retries).toHaveLength(1);
  });

  it('结局依据不在本回合正文里：不归档，事件保持未结', async () => {
    const db = await import('@engine/persistence/database');
    vi.mocked(db.commitStoryTurnMemory).mockClear();
    const pipeline = new GamePipeline({
      gameStore: makeGameStore({ activeSave: v2Save, messages: v2Messages() }),
      settingsStore: makeSettingsStore({ storyContextV2Enabled: true }),
      saveId: 'save-test',
    }) as any;
    pipeline.runMode = 'v2';
    pipeline.lastStoryMessage = { id: 'a1', turn: 1, content: '门开了。' };
    await pipeline.handleAgentResult(
      makeResult(
        'memory_summary',
        JSON.stringify({
          archives: [
            { event: '进城', outcome: 'completed', evidence: '城门在身后关上', overview: '进了城' },
          ],
          segments: [{ event: '进城', content: '推门。' }],
        }),
      ),
    );
    await pipeline.commitStoryTurnSummary();
    const call = vi.mocked(db.commitStoryTurnMemory).mock.calls[0] as any[];
    expect(call[2]).toHaveLength(1);
    expect(call[3]).toEqual([]);
  });

  it('摘要没解析出来：不写空记录，明确提示', async () => {
    toastSpy.mockClear();
    const db = await import('@engine/persistence/database');
    vi.mocked(db.commitStoryTurnMemory).mockClear();
    const pipeline = new GamePipeline({
      gameStore: makeGameStore({ activeSave: v2Save, messages: v2Messages() }),
      settingsStore: makeSettingsStore({ storyContextV2Enabled: true }),
      saveId: 'save-test',
    }) as any;
    pipeline.runMode = 'v2';
    pipeline.lastStoryMessage = { id: 'a1', turn: 1, content: '门开了。' };

    await pipeline.handleAgentResult(makeResult('memory_summary', '格式不对'));
    await pipeline.commitStoryTurnSummary();
    expect(db.commitStoryTurnMemory).not.toHaveBeenCalled();
    expect(toastSpy).toHaveBeenCalledWith(expect.stringContaining('摘要'), 'warning', 6000);
  });

  it('正文窗口 N 非法（历史层数 0）时明确报错，不组装', async () => {
    toastSpy.mockClear();
    const pipeline = new GamePipeline({
      gameStore: makeGameStore({ activeSave: v2Save }),
      settingsStore: makeSettingsStore({
        storyContextV2Enabled: true,
        agents: { story: { historyLayers: 0 } },
      }),
      saveId: 'save-test',
    }) as any;
    expect(await pipeline.prepareStoryContextV2({})).toBeNull();
    expect(toastSpy).toHaveBeenCalledWith(expect.stringContaining('正整数'), 'error', 6000);
  });

  it('召回设置：原文粒度取开发者设置；召回失败提示一次、不阻断', async () => {
    toastSpy.mockClear();
    const pipeline = new GamePipeline({
      gameStore: makeGameStore({ activeSave: v2Save }),
      settingsStore: makeSettingsStore({
        storyContextV2Enabled: true,
        storyRecallRawMode: 'snippet',
      }),
      saveId: 'save-test',
    }) as any;
    const prepared = await pipeline.prepareStoryContextV2({}, { history: [] });
    expect(prepared.recall.rawMode).toBe('snippet');

    prepared.recall.onRecall({ mode: 'llm', status: 'ok', notices: [], candidateCount: 2 });
    expect(toastSpy).not.toHaveBeenCalled();
    prepared.recall.onRecall({
      mode: 'llm',
      status: 'failed',
      error: '召回输出无法解析',
      notices: [],
      candidateCount: 2,
    });
    expect(toastSpy).toHaveBeenCalledWith(expect.stringContaining('记忆召回'), 'warning', 6000);
  });

  it('配置了 Embedding 源：摘要片段落库前带上向量；单条失败只让那一条不带向量', async () => {
    const db = await import('@engine/persistence/database');
    vi.mocked(db.commitStoryTurnMemory).mockClear();
    computeEmbeddingWithMetaMock.mockReset();
    const meta = {
      spaceId: 'emb:test',
      model: 'emb-model',
      dimensions: 2,
      preprocessingVersion: 'fmt-v1',
      contentRevision: 'r',
    };
    computeEmbeddingWithMetaMock
      .mockResolvedValueOnce({ embedding: [0.6, 0.8], meta })
      .mockRejectedValueOnce(new Error('embedding down'));
    const pipeline = new GamePipeline({
      gameStore: makeGameStore({ activeSave: v2Save, messages: v2Messages() }),
      settingsStore: makeSettingsStore({
        storyContextV2Enabled: true,
        embeddingSourceId: 'emb-1',
        apiPool: [
          {
            id: 'emb-1',
            name: 'Emb',
            kind: 'embedding',
            baseUrl: 'https://emb.test/v1',
            apiKey: 'k',
            model: 'emb-model',
          },
        ],
      }),
      saveId: 'save-test',
    }) as any;
    pipeline.runMode = 'v2';
    pipeline.lastStoryMessage = { id: 'a1', turn: 1, content: '门开了。' };
    await pipeline.handleAgentResult(
      makeResult(
        'memory_summary',
        '<json>{"segments":[{"event":"进城","content":"推门进了酒馆。"},{"event":"","content":"闲聊。"}]}</json>',
      ),
    );
    await pipeline.commitStoryTurnSummary();

    expect(computeEmbeddingWithMetaMock).toHaveBeenCalledTimes(2);
    expect(computeEmbeddingWithMetaMock.mock.calls[0][0]).toBe(
      '[进城] 推门进了酒馆。\n时间：未知 — 未知',
    );
    const summaries = (vi.mocked(db.commitStoryTurnMemory).mock.calls[0] as any[])[2];
    expect(summaries[0]).toMatchObject({ embedding: [0.6, 0.8], embeddingMeta: meta });
    expect(summaries[1].embedding).toBeUndefined();
    expect(summaries[1].embeddingMeta).toBeUndefined();
  });

  it('摘要补建：只补缺摘要的回合（按时间先后、至多两个），保留该回合已有归档，失败提示', async () => {
    toastSpy.mockClear();
    const db = await import('@engine/persistence/database');
    vi.mocked(db.commitStoryTurnMemory).mockClear();
    const messages = [
      { id: 'u1', role: 'user', content: '找铁匠', timestamp: 1, turn: 1 },
      { id: 'a1', role: 'assistant', content: '铁匠答应三天交剑。', timestamp: 2, turn: 1 },
      { id: 'u2', role: 'user', content: '去酒馆', timestamp: 3, turn: 2 },
      { id: 'a2', role: 'assistant', content: '酒馆很吵。', timestamp: 4, turn: 2 },
      { id: 'u3', role: 'user', content: '出城', timestamp: 5, turn: 3 },
      { id: 'a3', role: 'assistant', content: '城外下雨。', timestamp: 6, turn: 3 },
      { id: 'u4', role: 'user', content: '赶路', timestamp: 7, turn: 4 },
      { id: 'a4', role: 'assistant', content: '天黑了。', timestamp: 8, turn: 4 },
    ];
    const seg4 = {
      id: 's4',
      saveId: 'save-test',
      sourceTurnKey: 'u4',
      sourceMessageIds: ['u4', 'a4'],
      order: 0,
      content: '赶路',
      createdAt: 1,
    };
    const archiveOnU2 = {
      id: 'ar',
      saveId: 'save-test',
      eventName: '旧事',
      outcome: 'completed',
      sourceTurnKey: 'u2',
      sourceMessageIds: ['u2', 'a2'],
      coveredSegmentIds: [],
    };
    vi.mocked(db.getStoryTurnSummaries).mockResolvedValueOnce([seg4] as any);
    vi.mocked(db.getStoryArchives).mockResolvedValueOnce([archiveOnU2] as any);
    const pipeline = new GamePipeline({
      gameStore: makeGameStore({ activeSave: v2Save, messages }),
      settingsStore: makeSettingsStore({ storyContextV2Enabled: true }),
      saveId: 'save-test',
    }) as any;
    pipeline.runMode = 'v2';
    pipeline.getEndpointForAgent = () => ({ id: 'ep', defaultModel: 'm' });
    const chat = vi
      .fn()
      .mockResolvedValueOnce({
        rawResponse:
          '<json>{"archives":[{"event":"x"}],"segments":[{"event":"订剑","content":"铁匠答应三天交剑"}]}</json>',
      })
      .mockResolvedValueOnce({ rawResponse: '', error: 'timeout' });
    pipeline.getClientFactory = () => () => ({ chat });

    await pipeline.backfillMissingStorySummaries();

    expect(chat).toHaveBeenCalledTimes(2); // u1、u2（u3 留给之后的回合）
    expect(chat.mock.calls[0][0].messages[1].content).toContain('铁匠答应三天交剑。');
    expect(db.commitStoryTurnMemory).toHaveBeenCalledTimes(1);
    const [, turnKey, records, archives] = vi.mocked(db.commitStoryTurnMemory).mock
      .calls[0] as any[];
    expect(turnKey).toBe('u1');
    expect(records).toEqual([
      expect.objectContaining({ sourceMessageIds: ['u1', 'a1'], eventName: '订剑' }),
    ]);
    expect(archives).toEqual([]);
    expect(toastSpy).toHaveBeenCalledWith(expect.stringContaining('没能补上'), 'warning', 6000);
  });

  it('分区诊断进本回合调试记录；超出端点上下文窗口时提示各区用量', async () => {
    toastSpy.mockClear();
    const gameStore = makeGameStore({ activeSave: v2Save });
    gameStore.recordStoryContextDebug = vi.fn();
    const pipeline = new GamePipeline({
      gameStore,
      settingsStore: makeSettingsStore({ storyContextV2Enabled: true }),
      saveId: 'save-test',
    }) as any;
    pipeline.activeRunId = 'turn-1';
    pipeline.getEndpointForAgent = () => ({ id: 'ep', contextWindowTokens: 100 });
    const prepared = await pipeline.prepareStoryContextV2({}, { history: [] });
    prepared.onAssembled({
      windowTurns: 6,
      archiveIds: [],
      windowTurnKeys: [],
      summarySegmentIds: [],
      missingSummaryTurnKeys: [],
      zoneChars: { 1: 100, 2: 0, 3: 0, 4: 200, 5: 30 },
      totalChars: 300,
    });
    expect(gameStore.recordStoryContextDebug).toHaveBeenCalledWith('turn-1', {
      assembly: expect.objectContaining({
        estimatedTokens: 200,
        contextWindowTokens: 100,
        overBudget: true,
      }),
    });
    expect(toastSpy).toHaveBeenCalledWith(expect.stringContaining('第4区 200 字'), 'warning', 6000);
  });

  it('没配置 Embedding 源：不发向量请求，记录不带向量', async () => {
    const db = await import('@engine/persistence/database');
    vi.mocked(db.commitStoryTurnMemory).mockClear();
    computeEmbeddingWithMetaMock.mockClear();
    const pipeline = new GamePipeline({
      gameStore: makeGameStore({ activeSave: v2Save, messages: v2Messages() }),
      settingsStore: makeSettingsStore({ storyContextV2Enabled: true }),
      saveId: 'save-test',
    }) as any;
    pipeline.runMode = 'v2';
    pipeline.lastStoryMessage = { id: 'a1', turn: 1, content: '门开了。' };
    await pipeline.handleAgentResult(
      makeResult('memory_summary', '<json>{"segments":[{"event":"","content":"推门。"}]}</json>'),
    );
    await pipeline.commitStoryTurnSummary();
    expect(computeEmbeddingWithMetaMock).not.toHaveBeenCalled();
    const summaries = (vi.mocked(db.commitStoryTurnMemory).mock.calls[0] as any[])[2];
    expect(summaries[0].embedding).toBeUndefined();
  });
});

describe('Discord pack run admission', () => {
  it('does not consume the opening claim or persist a user message when locked', async () => {
    leaseGuard.mockResolvedValue(false);
    const game = makeGameStore({ openingPrompt: 'OPENING' });
    const pipeline = new GamePipeline({
      gameStore: game,
      settingsStore: makeSettingsStore(),
      saveId: 'save-test',
    });
    await pipeline.sendOpeningPrompt();
    expect(game.markOpeningPromptConsumed).not.toHaveBeenCalled();
    expect(await pipeline.run('blocked')).toBe(false);
    expect(game.addMessage).not.toHaveBeenCalled();
    pipeline.dispose();
  });
  it('aborts pending work and clears prompt/side-chain caches synchronously on locking', () => {
    installRuntimePack({ formatVersion: 1, packId: 'fixture', packVersion: '1.0.0' }, true);
    const game = makeGameStore();
    const pipeline = new GamePipeline({
      gameStore: game,
      settingsStore: makeSettingsStore(),
      saveId: 'save-test',
    }) as any;
    const controller = new AbortController();
    pipeline.abortController = controller;
    pipeline.chainData = { worldBooks: [{ entries: [{ content: 'private' }] }] };
    installRuntimePack(undefined, true);
    expect(controller.signal.aborted).toBe(true);
    expect(pipeline.chainData).toBeNull();
    expect(game.exitCombat).toHaveBeenCalled();
    pipeline.dispose();
    installRuntimePack(undefined, false);
  });
});
