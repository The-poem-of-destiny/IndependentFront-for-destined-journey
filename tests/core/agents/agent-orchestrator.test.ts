/**
 * agent-orchestrator.ts — DAG 编排引擎测试
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { AgentOrchestrator } from '../../../src/core/agents/agent-orchestrator';
import type {
  AgentContext,
  AgentConfig,
  ApiEndpoint,
  Pipeline,
} from '../../../src/core/types/types';
import { deleteMemory, saveMemory } from '../../../src/core/persistence/database';
import { storyTurnSource } from '../../../src/core/memory/story-memory-source';
import { collectCompleteStoryTurns } from '../../../src/core/memory/memory-context';
// T3: Delta 会话 module 的测试可观测入口（reset 保证每用例从干净 session 开始，
// 不污染现有用例；activePromptSessionCount 断言「不创建 session」类排除路径）
import {
  activePromptSessionCount,
  resetPromptSessionsForTest,
} from '../../../src/core/prompts/prompt-session-assembler';

// T3: 每个用例（含现有）从干净的 session 表开始 —— 与 T3 前「无 session 状态」语义一致
beforeEach(() => {
  resetPromptSessionsForTest();
});

// state-manager mock: 捕获 commitChatState 收到的 patches（Stage3 <json> 解析测试用）
const {
  commitChatStateMock,
  applyTimeAdvanceMock,
  syncMapJourneyMock,
  syncRandomEventsForTurnMock,
  journeySnapshot,
} = vi.hoisted(() => {
  const commitChatStateMock = vi.fn(async (patches: any[]) => ({
    success: true,
    patchesApplied: patches.length,
    eventsGenerated: [],
    errors: [] as string[],
  }));
  const applyTimeAdvanceMock = vi.fn(async () => [] as any[]);
  // 🗺 地图 v1：在途旗同步**被调用那一刻**的先后关系。用「调用时读计数」而不是
  // mock.invocationCallOrder，是因为各 describe 的 beforeEach 会重置实现，
  // 而这份快照读的是调用发生时的事实，重置不影响它。
  const journeySnapshot = { calls: 0, commitsBefore: -1, advancesBefore: -1 };
  const syncMapJourneyMock = vi.fn(async () => {
    journeySnapshot.calls += 1;
    journeySnapshot.commitsBefore = commitChatStateMock.mock.calls.length;
    journeySnapshot.advancesBefore = applyTimeAdvanceMock.mock.calls.length;
  });
  // 🎲 随机事件 v1 §4.3：每回合一次的候选池保洁（挂在 run() 末尾的胶水层）
  const syncRandomEventsForTurnMock = vi.fn(async () => {});
  return {
    commitChatStateMock,
    applyTimeAdvanceMock,
    syncMapJourneyMock,
    syncRandomEventsForTurnMock,
    journeySnapshot,
  };
});
vi.mock('../../../src/core/state/state-manager', async (importOriginal) => {
  const orig = await importOriginal<typeof import('../../../src/core/state/state-manager')>();
  return {
    ...orig,
    createStateManager: vi.fn(() => ({
      commitChatState: commitChatStateMock,
      applyTimeAdvance: applyTimeAdvanceMock,
      syncMapJourney: syncMapJourneyMock,
      syncRandomEventsForTurn: syncRandomEventsForTurnMock,
    })),
  };
});

// ========== Helpers ==========

function mockFetch(content: string, tokens = 50, cacheHit = false) {
  return vi.fn().mockResolvedValue({
    ok: true,
    status: 200,
    headers: new Headers(cacheHit ? { 'x-ds-cache-hit': 'true' } : {}),
    json: async () => ({
      choices: [{ message: { content } }],
      usage: { total_tokens: tokens },
      ...(cacheHit ? { cache_hit: true } : {}),
    }),
    text: async () => JSON.stringify({ choices: [{ message: { content } }] }),
  });
}

function makeEndpoint(overrides: Partial<ApiEndpoint> = {}): ApiEndpoint {
  return {
    id: 'ep_1',
    name: 'Default',
    provider: 'deepseek',
    baseUrl: 'https://api.test.com/v1',
    apiKey: 'sk-test',
    defaultModel: 'test-model',
    models: ['test-model'],
    timeout: 60000,
    ...overrides,
  };
}

function makeAgentConfig(overrides: Partial<AgentConfig> = {}): AgentConfig {
  return {
    agentId: 'story',
    enabled: true,
    apiEndpointId: 'ep_1',
    model: 'test-model',
    temperature: 0.7,
    maxTokens: 2048,
    topP: 1.0,
    frequencyPenalty: 0,
    presencePenalty: 0,
    retryOnFail: true,
    timeout: 30000,
    userId: 'fp|test|story',
    promptTemplate: { fixedSystem: '', fixedExamples: '' },
    ...overrides,
  };
}

function makeContext(overrides: Partial<AgentContext> = {}): AgentContext {
  return {
    userInput: '测试输入',
    history: [],
    worldBooks: [],
    characters: [],
    variables: {},
    plotEvents: [],
    memories: [],
    agentOutputs: new Map(),
    ...overrides,
  };
}

function makeSimplePipeline(agents: string[]): Pipeline {
  return {
    timeout: 30000,
    retryOnFail: false,
    stages: [{ agents, waitFor: [] }],
  };
}

const ALL_AGENT_CONFIGS: AgentConfig[] = [
  makeAgentConfig({ agentId: 'memory_recall' }),
  makeAgentConfig({ agentId: 'plot_check' }),
  makeAgentConfig({ agentId: 'story' }),
  makeAgentConfig({ agentId: 'request_dispatcher' }),
  makeAgentConfig({ agentId: 'vars_update' }),
  makeAgentConfig({ agentId: 'memory_summary' }),
  makeAgentConfig({ agentId: 'plot_correct' }),
];

// ========== Pipeline Validation ==========

describe('AgentOrchestrator — 管线验证', () => {
  it('有效管线应通过验证', async () => {
    globalThis.fetch = mockFetch('ok');
    const orch = new AgentOrchestrator({
      pipeline: makeSimplePipeline(['story']),
      context: makeContext(),
      agentConfigs: [makeAgentConfig({ agentId: 'story' })],
      endpoints: [makeEndpoint()],
      saveId: 'test',
    });

    const run = await orch.run();
    expect(run.status).toBe('completed');
  });

  it('未知 Agent 应失败', async () => {
    const orch = new AgentOrchestrator({
      pipeline: makeSimplePipeline(['nonexistent_agent']),
      context: makeContext(),
      agentConfigs: ALL_AGENT_CONFIGS,
      endpoints: [makeEndpoint()],
      saveId: 'test',
    });

    const run = await orch.run();
    expect(run.status).toBe('failed');
  });

  it('等待异步完成回调后才结束管线', async () => {
    globalThis.fetch = mockFetch('ok');
    let release!: () => void;
    const persisted = new Promise<void>((resolve) => {
      release = resolve;
    });
    const onAgentComplete = vi.fn(() => persisted);
    const orch = new AgentOrchestrator(
      {
        pipeline: makeSimplePipeline(['story']),
        context: makeContext(),
        agentConfigs: [makeAgentConfig({ agentId: 'story' })],
        endpoints: [makeEndpoint()],
        saveId: 'test',
      },
      { onAgentComplete },
    );

    let settled = false;
    const run = orch.run().then((result) => {
      settled = true;
      return result;
    });
    await vi.waitFor(() => expect(onAgentComplete).toHaveBeenCalledOnce());
    expect(settled).toBe(false);

    release();
    await expect(run).resolves.toMatchObject({ status: 'completed' });
  });

  it('fails a required agent when its completion handler rejects', async () => {
    globalThis.fetch = mockFetch('ok');
    const pipeline: Pipeline = {
      timeout: 30000,
      retryOnFail: true,
      requiredAgents: ['story'],
      stages: [
        { agents: ['memory_recall'], waitFor: [] },
        { agents: ['story'], waitFor: ['memory_recall'] },
        { agents: ['request_dispatcher'], waitFor: ['story'] },
      ],
    };
    const orch = new AgentOrchestrator(
      {
        pipeline,
        context: makeContext(),
        agentConfigs: [
          makeAgentConfig({ agentId: 'memory_recall' }),
          makeAgentConfig({ agentId: 'story' }),
          makeAgentConfig({ agentId: 'request_dispatcher' }),
        ],
        endpoints: [makeEndpoint()],
        saveId: 'test',
      },
      {
        onAgentComplete: (result) => {
          if (result.agentId === 'story') throw new Error('persistence failed');
        },
      },
    );

    const run = await orch.run();
    const results = orch.getResults();

    expect(run.status).toBe('failed');
    expect(results.get('story')?.error).toContain('persistence failed');
    expect(results.get('request_dispatcher')).toBeUndefined();
  });
});

describe('AgentOrchestrator — 流式回调桥接', () => {
  function makeStreamingOrchestrator() {
    return new AgentOrchestrator({
      pipeline: makeSimplePipeline(['story']),
      context: makeContext(),
      agentConfigs: [makeAgentConfig({ agentId: 'story' })],
      endpoints: [makeEndpoint()],
      saveId: 'test',
    });
  }

  it('向配置层转发 chunk、tool call 与完成事件', async () => {
    const onChunk = vi.fn();
    const onToolCall = vi.fn();
    const onComplete = vi.fn();
    const onError = vi.fn();
    const config = makeAgentConfig({
      agentId: 'story',
      streamCallbacks: { onChunk, onToolCall, onComplete, onError },
    });
    const streamResult = {
      fullText: '正文',
      toolCalls: [],
      reasoning: '',
      tokensUsed: 3,
      cacheHit: false,
      cacheHitTokens: 0,
      cacheMissTokens: 0,
      completionTokens: 2,
      duration: 10,
    };
    const client = {
      chatStream: vi.fn(
        async (
          _request: unknown,
          callbacks: import('../../../src/core/agents/agent-client').StreamCallbacks,
        ) => {
          callbacks.onChunk('正文', false);
          callbacks.onToolCall?.({ id: 'call', name: 'tool', arguments: '{}' });
          callbacks.onComplete(streamResult);
        },
      ),
    };

    const result = await (makeStreamingOrchestrator() as any).callAgentStreaming(
      client,
      { messages: [] },
      config,
    );

    expect(onChunk).toHaveBeenCalledWith('正文', false);
    expect(onToolCall).toHaveBeenCalledWith({ id: 'call', name: 'tool', arguments: '{}' });
    expect(onComplete).toHaveBeenCalledWith(streamResult);
    expect(onError).not.toHaveBeenCalled();
    expect(result).toMatchObject({ output: '正文', rawResponse: '正文', tokensUsed: 3 });
  });

  it('向配置层转发错误并结算为失败结果', async () => {
    const onError = vi.fn();
    const config = makeAgentConfig({
      agentId: 'story',
      streamCallbacks: {
        onChunk: vi.fn(),
        onComplete: vi.fn(),
        onError,
      },
    });
    const client = {
      chatStream: vi.fn(
        async (
          _request: unknown,
          callbacks: import('../../../src/core/agents/agent-client').StreamCallbacks,
        ) => {
          callbacks.onError('stream failed');
        },
      ),
    };

    const result = await (makeStreamingOrchestrator() as any).callAgentStreaming(
      client,
      { messages: [] },
      config,
    );

    expect(onError).toHaveBeenCalledWith('stream failed');
    expect(result).toMatchObject({ output: null, error: 'stream failed' });
  });
});

// ========== Basic Execution ==========

describe('AgentOrchestrator — 基本执行', () => {
  beforeEach(() => {
    globalThis.fetch = mockFetch('{"result": "ok"}');
  });

  it('单 Agent 单阶段应正常完成', async () => {
    const orch = new AgentOrchestrator({
      pipeline: makeSimplePipeline(['story']),
      context: makeContext(),
      agentConfigs: [makeAgentConfig({ agentId: 'story' })],
      endpoints: [makeEndpoint()],
      saveId: 'save_1',
    });

    const run = await orch.run();
    expect(run.status).toBe('completed');
    expect(run.completedStages).toHaveLength(1);

    const results = orch.getResults();
    expect(results.has('story')).toBe(true);
    expect(results.get('story')!.error).toBeUndefined();
  });

  it('多阶段串行应正确执行', async () => {
    globalThis.fetch = mockFetch('result');
    const pipeline: Pipeline = {
      timeout: 30000,
      retryOnFail: false,
      stages: [
        { agents: ['memory_recall'], waitFor: [] },
        { agents: ['story'], waitFor: ['memory_recall'] },
        { agents: ['memory_summary'], waitFor: ['story'] },
      ],
    };

    const orch = new AgentOrchestrator({
      pipeline,
      context: makeContext({ userInput: '测试' }),
      agentConfigs: [
        makeAgentConfig({ agentId: 'memory_recall' }),
        makeAgentConfig({ agentId: 'story' }),
        makeAgentConfig({ agentId: 'memory_summary' }),
      ],
      endpoints: [makeEndpoint()],
      saveId: 'save_1',
    });

    const run = await orch.run();
    expect(run.status).toBe('completed');
    expect(run.completedStages).toHaveLength(3);
  });

  it('Context 应在阶段间传递（单向流）', async () => {
    globalThis.fetch = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        headers: new Headers(),
        json: async () => ({
          choices: [{ message: { content: '来自memory的输出' } }],
          usage: { total_tokens: 10 },
        }),
        text: async () => '',
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        headers: new Headers(),
        json: async () => ({
          choices: [{ message: { content: '来自story的输出' } }],
          usage: { total_tokens: 20 },
        }),
        text: async () => '',
      });

    const pipeline: Pipeline = {
      timeout: 30000,
      retryOnFail: false,
      stages: [
        { agents: ['memory_recall'], waitFor: [] },
        { agents: ['story'], waitFor: ['memory_recall'] },
      ],
    };

    const context = makeContext({ userInput: '探索地下城' });
    const orch = new AgentOrchestrator({
      pipeline,
      context,
      agentConfigs: [
        makeAgentConfig({ agentId: 'memory_recall' }),
        makeAgentConfig({ agentId: 'story' }),
      ],
      endpoints: [makeEndpoint()],
      saveId: 'test',
    });

    await orch.run();

    // context.agentOutputs should contain memory_recall's output
    expect(context.agentOutputs!.has('memory_recall')).toBe(true);
    expect(context.agentOutputs!.get('memory_recall')).toBe('来自memory的输出');
    expect(context.agentOutputs!.get('story')).toBe('来自story的输出');
  });

  it('同阶段 Agent 应并行执行', async () => {
    globalThis.fetch = vi.fn().mockImplementation(() => {
      return Promise.resolve({
        ok: true,
        status: 200,
        headers: new Headers(),
        json: async () => ({
          choices: [{ message: { content: 'ok' } }],
          usage: { total_tokens: 10 },
        }),
        text: async () => '',
      });
    });

    const pipeline: Pipeline = {
      timeout: 30000,
      retryOnFail: false,
      stages: [{ agents: ['memory_recall', 'plot_check'], waitFor: [] }],
    };

    const orch = new AgentOrchestrator({
      pipeline,
      context: makeContext(),
      agentConfigs: [
        makeAgentConfig({ agentId: 'memory_recall' }),
        makeAgentConfig({ agentId: 'plot_check' }),
      ],
      endpoints: [makeEndpoint()],
      saveId: 'test',
    });

    const start = Date.now();
    await orch.run();
    const elapsed = Date.now() - start;

    // Parallel execution should finish in roughly one API call time
    // Both calls happen concurrently, so < 100ms is reasonable with mocked fetch
    expect(elapsed).toBeLessThan(500);
  });
});

// ========== Per-Agent 依赖判定（并行化改造 2026-08-16） ==========

describe('AgentOrchestrator — per-agent 依赖（agentWaitFor）', () => {
  // mock fetch：按 agent 返回不同内容，便于断言哪个 agent 跑了
  function mockFetchByAgent() {
    globalThis.fetch = vi.fn().mockImplementation((_url: string, init?: any) => {
      const body = JSON.parse(init?.body ?? '{}');
      const msgs = body.messages ?? [];
      const last = msgs[msgs.length - 1];
      const content = String(last?.content ?? '');
      let out = 'generic';
      if (content.includes('vars_update')) out = 'vars_output';
      if (content.includes('plot_post_check')) out = 'post_check_output';
      if (content.includes('memory_summary')) out = 'memory_summary_output';
      if (content.includes('request_dispatcher')) out = 'dispatcher_output';
      if (content.includes('story')) out = 'story_output';
      return Promise.resolve({
        ok: true,
        status: 200,
        headers: new Headers(),
        json: async () => ({
          choices: [{ message: { content: out } }],
          usage: { total_tokens: 10 },
        }),
        text: async () => '',
      });
    });
  }

  it('依赖失败的 agent 被跳过，但不连坐同 stage 其他 agent', async () => {
    // 用 onAgentComplete 注入 memory_recall 失败（publishAgentCompletion 抛错 →
    // result.error 被设置）—— 比 fetch 按调用次数区分更稳（并行无竞态）。
    // 于是：Stage 1 的 story（依赖 memory_recall + plot_pre_check）被跳过；
    // Stage 2 里 request_dispatcher（agentWaitFor 声明空依赖）照常执行，
    // memory_summary（依赖 story，从未产出）被跳过 —— 不连坐 dispatcher。
    globalThis.fetch = vi.fn().mockImplementation(() => {
      return Promise.resolve({
        ok: true,
        status: 200,
        headers: new Headers(),
        json: async () => ({
          choices: [{ message: { content: 'ok' } }],
          usage: { total_tokens: 10 },
        }),
        text: async () => '',
      });
    });

    const pipeline: Pipeline = {
      timeout: 30000,
      retryOnFail: false,
      stages: [
        { agents: ['memory_recall', 'plot_pre_check'], waitFor: [] },
        { agents: ['story'], waitFor: ['memory_recall', 'plot_pre_check'] },
        {
          agents: ['request_dispatcher', 'memory_summary'],
          waitFor: ['story'],
          agentWaitFor: {
            request_dispatcher: [],
            memory_summary: ['story'],
          },
        },
      ],
    };

    const context = makeContext();
    const orch = new AgentOrchestrator(
      {
        pipeline,
        context,
        agentConfigs: [
          makeAgentConfig({ agentId: 'memory_recall' }),
          makeAgentConfig({ agentId: 'plot_pre_check' }),
          makeAgentConfig({ agentId: 'story' }),
          makeAgentConfig({ agentId: 'request_dispatcher' }),
          makeAgentConfig({ agentId: 'memory_summary' }),
        ],
        endpoints: [makeEndpoint()],
        saveId: 'test',
      },
      {
        onAgentComplete: async (result) => {
          if (result.agentId === 'memory_recall') {
            throw new Error('simulated memory_recall failure');
          }
        },
      },
    );

    await orch.run();

    // request_dispatcher 跑了（无依赖），story 与 memory_summary 被跳过（依赖失败/未产出）
    expect(context.agentOutputs!.has('request_dispatcher')).toBe(true);
    expect(context.agentOutputs!.has('story')).toBe(false);
    expect(context.agentOutputs!.has('memory_summary')).toBe(false);
  });

  it('agentWaitFor 缺省回退 stage.waitFor（与原整 stage 语义一致）', async () => {
    mockFetchByAgent();
    const pipeline: Pipeline = {
      timeout: 30000,
      retryOnFail: false,
      stages: [
        { agents: ['story'], waitFor: [] },
        { agents: ['vars_update'], waitFor: ['story'] },
      ],
    };
    const context = makeContext();
    const orch = new AgentOrchestrator({
      pipeline,
      context,
      agentConfigs: [
        makeAgentConfig({ agentId: 'story' }),
        makeAgentConfig({ agentId: 'vars_update' }),
      ],
      endpoints: [makeEndpoint()],
      saveId: 'test',
    });
    await orch.run();
    expect(context.agentOutputs!.has('vars_update')).toBe(true);
  });

  it('agentWaitFor 声明非本 stage agent 应校验失败', async () => {
    globalThis.fetch = mockFetch('ok');
    const pipeline: Pipeline = {
      timeout: 30000,
      retryOnFail: false,
      stages: [
        {
          agents: ['story'],
          waitFor: [],
          agentWaitFor: { not_here: ['story'] },
        },
      ],
    };
    const orch = new AgentOrchestrator({
      pipeline,
      context: makeContext(),
      agentConfigs: [makeAgentConfig({ agentId: 'story' })],
      endpoints: [makeEndpoint()],
      saveId: 'test',
    });
    const run = await orch.run();
    expect(run.status).toBe('failed');
  });
});

// ========== DEFAULT_AGENT_PIPELINE 完整运行（并行化重排后） ==========

describe('AgentOrchestrator — DEFAULT_AGENT_PIPELINE（4 层并行管线）', () => {
  it('6 个 Agent 全部成功产出（memory_summary 与 dispatcher 同 Stage、post_check 与 vars_update 同 Stage）', async () => {
    globalThis.fetch = vi.fn().mockImplementation(() => {
      return Promise.resolve({
        ok: true,
        status: 200,
        headers: new Headers(),
        json: async () => ({
          choices: [{ message: { content: 'ok' } }],
          usage: { total_tokens: 10 },
        }),
        text: async () => '',
      });
    });

    const { DEFAULT_AGENT_PIPELINE } = await import('../../../src/core/types/types');
    const agentIds = [
      'memory_recall',
      'plot_pre_check',
      'story',
      'request_dispatcher',
      'vars_update',
      'memory_summary',
      'plot_post_check',
    ];
    const context = makeContext();
    const orch = new AgentOrchestrator({
      pipeline: DEFAULT_AGENT_PIPELINE,
      context,
      agentConfigs: agentIds.map((id) => makeAgentConfig({ agentId: id })),
      endpoints: [makeEndpoint()],
      saveId: 'test',
    });

    const run = await orch.run();
    expect(run.status).toBe('completed');
    // 关键：所有依赖按 agentWaitFor 独立满足，无连坐
    for (const id of agentIds) {
      expect(context.agentOutputs!.has(id)).toBe(true);
    }
    // 新 Stage 3 的 vars_update 不应被 memory_summary 缺席拖累（此处两者都成功，验证结构不炸）
    expect(run.completedStages).toHaveLength(4);
  });
});

// ========== Error Handling ==========

describe('AgentOrchestrator — 错误处理', () => {
  it('Agent 失败不应阻止同阶段其他 Agent', async () => {
    globalThis.fetch = vi
      .fn()
      .mockResolvedValueOnce({
        ok: false,
        status: 500,
        headers: new Headers(),
        json: async () => ({}),
        text: async () => 'Server Error',
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        headers: new Headers(),
        json: async () => ({
          choices: [{ message: { content: 'plot_check OK' } }],
          usage: { total_tokens: 10 },
        }),
        text: async () => '',
      });

    const pipeline: Pipeline = {
      timeout: 30000,
      retryOnFail: true,
      requiredAgents: ['story'],
      stages: [
        { agents: ['memory_recall', 'plot_check'], waitFor: [] },
        { agents: ['story'], waitFor: ['memory_recall', 'plot_check'] },
      ],
    };

    const orch = new AgentOrchestrator({
      pipeline,
      context: makeContext(),
      agentConfigs: [
        makeAgentConfig({ agentId: 'memory_recall' }),
        makeAgentConfig({ agentId: 'plot_check' }),
        makeAgentConfig({ agentId: 'story' }),
      ],
      endpoints: [makeEndpoint()],
      saveId: 'test',
    });

    const run = await orch.run();
    const results = orch.getResults();
    // memory_recall failed (HTTP 500 error)
    expect(results.get('memory_recall')!.error).toBeDefined();
    // plot_check succeeded — proves parallel execution with independent outcomes
    expect(results.get('plot_check')!.error).toBeUndefined();
    // story stage depends on memory_recall which failed
    // stageDependenciesMet returns false → story stage skipped → no result recorded
    expect(results.has('story')).toBe(false);
    expect(run.status).toBe('failed');
  });

  it('required Agent 返回 null 时整条管线应失败', async () => {
    globalThis.fetch = mockFetch('unused');
    const pipeline: Pipeline = {
      ...makeSimplePipeline(['story']),
      requiredAgents: ['story'],
    };
    const orch = new AgentOrchestrator({
      pipeline,
      context: makeContext({ plotSettings: { mode: 'off', tabooContent: '' } }),
      agentConfigs: [makeAgentConfig({ agentId: 'story', enabled: false })],
      endpoints: [makeEndpoint()],
      saveId: 'test',
    });

    const run = await orch.run();

    expect(orch.getResults().get('story')?.output).toBeNull();
    expect(run.status).toBe('failed');
  });

  it('required Agent 返回空白字符串时整条管线应失败', async () => {
    globalThis.fetch = mockFetch('   ');
    const pipeline: Pipeline = {
      ...makeSimplePipeline(['story']),
      requiredAgents: ['story'],
    };
    const orch = new AgentOrchestrator({
      pipeline,
      context: makeContext(),
      agentConfigs: [makeAgentConfig({ agentId: 'story', retryOnFail: false })],
      endpoints: [makeEndpoint()],
      saveId: 'test',
    });

    const run = await orch.run();

    expect(run.agentResults.get('story')?.output).toBe('   ');
    expect(run.status).toBe('failed');
  });

  it('required Agent 报错时整条管线应失败', async () => {
    globalThis.fetch = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        headers: new Headers(),
        json: async () => ({
          choices: [{ message: { content: 'memory ok' } }],
          usage: { total_tokens: 10 },
        }),
        text: async () => '',
      })
      .mockResolvedValueOnce({
        ok: false,
        status: 500,
        headers: new Headers(),
        json: async () => ({}),
        text: async () => 'story failed',
      });
    const pipeline: Pipeline = {
      timeout: 30000,
      retryOnFail: true,
      requiredAgents: ['story'],
      stages: [
        { agents: ['memory_recall'], waitFor: [] },
        { agents: ['story'], waitFor: ['memory_recall'] },
      ],
    };
    const orch = new AgentOrchestrator({
      pipeline,
      context: makeContext(),
      agentConfigs: [
        makeAgentConfig({ agentId: 'memory_recall', retryOnFail: false }),
        makeAgentConfig({ agentId: 'story', retryOnFail: false }),
      ],
      endpoints: [makeEndpoint()],
      saveId: 'test',
    });

    const run = await orch.run();

    expect(run.agentResults.get('story')?.error).toBeDefined();
    expect(run.status).toBe('failed');
  });

  it('required story 有效时，下游可选 Agent 失败仍应完成', async () => {
    globalThis.fetch = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        headers: new Headers(),
        json: async () => ({
          choices: [{ message: { content: '<maintext>有效正文</maintext>' } }],
          usage: { total_tokens: 10 },
        }),
        text: async () => '',
      })
      .mockResolvedValueOnce({
        ok: false,
        status: 500,
        headers: new Headers(),
        json: async () => ({}),
        text: async () => 'summary failed',
      });
    const pipeline: Pipeline = {
      timeout: 30000,
      retryOnFail: true,
      requiredAgents: ['story'],
      stages: [
        { agents: ['story'], waitFor: [] },
        { agents: ['memory_summary'], waitFor: ['story'] },
      ],
    };
    const orch = new AgentOrchestrator({
      pipeline,
      context: makeContext(),
      agentConfigs: [
        makeAgentConfig({ agentId: 'story', retryOnFail: false }),
        makeAgentConfig({ agentId: 'memory_summary', retryOnFail: false }),
      ],
      endpoints: [makeEndpoint()],
      saveId: 'test',
    });

    const run = await orch.run();

    expect(run.agentResults.get('story')?.error).toBeUndefined();
    expect(run.agentResults.get('memory_summary')?.error).toBeDefined();
    expect(run.status).toBe('completed');
  });
});

// ========== regenerateAgent ==========

describe('AgentOrchestrator — 手动重生成', () => {
  it('应重生成指定 Agent', async () => {
    globalThis.fetch = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        headers: new Headers(),
        json: async () => ({
          choices: [{ message: { content: 'first run' } }],
          usage: { total_tokens: 10 },
        }),
        text: async () => '',
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        headers: new Headers(),
        json: async () => ({
          choices: [{ message: { content: 'regenerated' } }],
          usage: { total_tokens: 15 },
        }),
        text: async () => '',
      });

    const orch = new AgentOrchestrator({
      pipeline: makeSimplePipeline(['story']),
      context: makeContext(),
      agentConfigs: [makeAgentConfig({ agentId: 'story' })],
      endpoints: [makeEndpoint()],
      saveId: 'test',
    });

    await orch.run();
    const firstResult = orch.getResults().get('story')!;
    expect(firstResult.output).toBe('first run');

    // Regenerate
    const regenResult = await orch.regenerateAgent('story');
    expect(regenResult.output).toBe('regenerated');
    expect(regenResult.error).toBeUndefined();
  });

  it('重生成未配置的 Agent 应返回错误', async () => {
    const orch = new AgentOrchestrator({
      pipeline: makeSimplePipeline(['story']),
      context: makeContext(),
      agentConfigs: [makeAgentConfig({ agentId: 'story' })],
      endpoints: [makeEndpoint()],
      saveId: 'test',
    });

    const result = await orch.regenerateAgent('nonexistent');
    expect(result.error).toContain('not configured');
  });
});

// ========== onlyAgents ==========

describe('AgentOrchestrator — onlyAgents 过滤', () => {
  it('只应执行指定的 Agent', async () => {
    globalThis.fetch = mockFetch('ok');
    const pipeline: Pipeline = {
      timeout: 30000,
      retryOnFail: false,
      stages: [
        { agents: ['memory_recall', 'plot_check'], waitFor: [] },
        { agents: ['story'], waitFor: ['memory_recall', 'plot_check'] },
      ],
    };

    const orch = new AgentOrchestrator({
      pipeline,
      context: makeContext(),
      agentConfigs: [
        makeAgentConfig({ agentId: 'memory_recall' }),
        makeAgentConfig({ agentId: 'plot_check' }),
        makeAgentConfig({ agentId: 'story' }),
      ],
      endpoints: [makeEndpoint()],
      saveId: 'test',
      onlyAgents: ['memory_recall'],
    });

    await orch.run();
    const results = orch.getResults();
    expect(results.has('memory_recall')).toBe(true);
    expect(results.get('memory_recall')!.output).toBe('ok');
    // plot_check and story should not have results (not run)
    expect(results.get('plot_check')?.output).toBeFalsy();
    expect(results.get('story')?.output).toBeFalsy();
  });
});

// ========== 禁用 Agent ==========

describe('AgentOrchestrator — 禁用 Agent', () => {
  it('禁用的 Agent 应被跳过', async () => {
    globalThis.fetch = mockFetch('ok');
    const orch = new AgentOrchestrator({
      pipeline: makeSimplePipeline(['story']),
      context: makeContext(),
      agentConfigs: [makeAgentConfig({ agentId: 'story', enabled: false })],
      endpoints: [makeEndpoint()],
      saveId: 'test',
    });

    await orch.run();
    const result = orch.getResults().get('story')!;
    expect(result.output).toBeNull();
    expect(result.error).toBeUndefined();
    expect(result.tokensUsed).toBe(0);
  });
});

// ========== 事件回调 ==========

describe('AgentOrchestrator — 事件回调', () => {
  it('应触发 onStageStart 和 onStageComplete', async () => {
    globalThis.fetch = mockFetch('ok');
    const stageStart = vi.fn();
    const stageComplete = vi.fn();
    const agentStart = vi.fn();
    const agentComplete = vi.fn();

    const orch = new AgentOrchestrator(
      {
        pipeline: makeSimplePipeline(['story']),
        context: makeContext(),
        agentConfigs: [makeAgentConfig({ agentId: 'story' })],
        endpoints: [makeEndpoint()],
        saveId: 'test',
      },
      {
        onStageStart: stageStart,
        onStageComplete: stageComplete,
        onAgentStart: agentStart,
        onAgentComplete: agentComplete,
      },
    );

    await orch.run();
    expect(stageStart).toHaveBeenCalledTimes(1);
    expect(agentStart).toHaveBeenCalledWith('story', expect.any(Object));
    expect(agentComplete).toHaveBeenCalledTimes(1);
    expect(stageComplete).toHaveBeenCalledTimes(1);
  });
});

// ========== Phase 6e: Marker Protocol 回调 ==========

describe('AgentOrchestrator — Phase 6e Marker 回调', () => {
  it('新 Agent ID (craft_gen, entity_gen, combat_summary) 应被 validatePipeline 接受', async () => {
    globalThis.fetch = mockFetch('ok');
    const orch = new AgentOrchestrator({
      pipeline: {
        timeout: 30000,
        retryOnFail: false,
        stages: [{ agents: ['craft_gen', 'entity_gen', 'combat_summary'], waitFor: [] }],
      },
      context: makeContext(),
      agentConfigs: [
        makeAgentConfig({ agentId: 'craft_gen' }),
        makeAgentConfig({ agentId: 'entity_gen' }),
        makeAgentConfig({ agentId: 'combat_summary' }),
      ],
      endpoints: [makeEndpoint()],
      saveId: 'test',
    });

    const run = await orch.run();
    // Should complete, not fail with "unknown agent"
    expect(run.status).toBe('completed');
  });

  it('onCraftRequest 应在 vars_update stage 后触发 (延迟执行)', async () => {
    const storyContent = '正文开头<craft_request industry="锻造">制作长剑</craft_request>正文结尾';
    globalThis.fetch = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        headers: new Headers(),
        json: async () => ({
          choices: [{ message: { content: storyContent } }],
          usage: { total_tokens: 100 },
        }),
        text: async () => '',
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        headers: new Headers(),
        json: async () => ({
          choices: [{ message: { content: '{}' } }],
          usage: { total_tokens: 20 },
        }),
        text: async () => '',
      });

    const onCraftRequest = vi.fn().mockResolvedValue('【制作成功：长剑已锻造完成】');

    const pipeline: Pipeline = {
      timeout: 30000,
      retryOnFail: false,
      stages: [
        { agents: ['story'], waitFor: [] },
        { agents: ['request_dispatcher'], waitFor: ['story'] },
      ],
    };

    const orch = new AgentOrchestrator(
      {
        pipeline,
        context: makeContext(),
        agentConfigs: [
          makeAgentConfig({ agentId: 'story' }),
          makeAgentConfig({ agentId: 'request_dispatcher' }),
        ],
        endpoints: [makeEndpoint()],
        saveId: 'test',
      },
      { onCraftRequest },
    );

    await orch.run();

    expect(onCraftRequest).toHaveBeenCalledTimes(1);
    const callArgs = onCraftRequest.mock.calls[0];
    expect(callArgs[0].type).toBe('craft_request');
    expect(callArgs[0].industry).toBe('锻造');
  });

  it('onCraftRequest 返回结果应注入 story output (延迟到 Stage 2)', async () => {
    const storyContent = '前言<craft_request>制作</craft_request>后语';
    globalThis.fetch = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        headers: new Headers(),
        json: async () => ({
          choices: [{ message: { content: storyContent } }],
          usage: { total_tokens: 50 },
        }),
        text: async () => '',
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        headers: new Headers(),
        json: async () => ({
          choices: [{ message: { content: '{}' } }],
          usage: { total_tokens: 20 },
        }),
        text: async () => '',
      });

    const craftResult = '【制作结果叙事】';
    const onCraftRequest = vi.fn().mockResolvedValue(craftResult);

    const pipeline: Pipeline = {
      timeout: 30000,
      retryOnFail: false,
      stages: [
        { agents: ['story'], waitFor: [] },
        { agents: ['request_dispatcher'], waitFor: ['story'] },
      ],
    };

    const context = makeContext();
    const orch = new AgentOrchestrator(
      {
        pipeline,
        context,
        agentConfigs: [
          makeAgentConfig({ agentId: 'story' }),
          makeAgentConfig({ agentId: 'request_dispatcher' }),
        ],
        endpoints: [makeEndpoint()],
        saveId: 'test',
      },
      { onCraftRequest },
    );

    await orch.run();

    // story output should have the marker replaced with craft result
    const modifiedOutput = context.agentOutputs!.get('story');
    expect(modifiedOutput).toBe('前言' + craftResult + '后语');
  });

  it('onCraftRequest 返回 null 应跳过注入 (延迟到 Stage 2)', async () => {
    const storyContent = '前言<craft_request>制作</craft_request>后语';
    globalThis.fetch = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        headers: new Headers(),
        json: async () => ({
          choices: [{ message: { content: storyContent } }],
          usage: { total_tokens: 50 },
        }),
        text: async () => '',
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        headers: new Headers(),
        json: async () => ({
          choices: [{ message: { content: '{}' } }],
          usage: { total_tokens: 20 },
        }),
        text: async () => '',
      });

    const onCraftRequest = vi.fn().mockResolvedValue(null);

    const pipeline: Pipeline = {
      timeout: 30000,
      retryOnFail: false,
      stages: [
        { agents: ['story'], waitFor: [] },
        { agents: ['request_dispatcher'], waitFor: ['story'] },
      ],
    };

    const context = makeContext();
    const orch = new AgentOrchestrator(
      {
        pipeline,
        context,
        agentConfigs: [
          makeAgentConfig({ agentId: 'story' }),
          makeAgentConfig({ agentId: 'request_dispatcher' }),
        ],
        endpoints: [makeEndpoint()],
        saveId: 'test',
      },
      { onCraftRequest },
    );

    await orch.run();

    // story output should remain unchanged
    expect(context.agentOutputs!.get('story')).toBe(storyContent);
  });

  it('onCombatTrigger 应在 request_dispatcher 输出 combat_trigger 时触发', async () => {
    // M5.1: combat_trigger 改由 request_dispatcher 输出（story 只叙事，停在开战前）
    const storyContent = '英雄与魔王对峙，剑拔弩张，战斗一触即发。';
    const dispatcherContent = '<combat_trigger combatType="死斗">英雄 vs 魔王</combat_trigger>';
    globalThis.fetch = vi
      .fn()
      // Stage 1: story（纯叙事）
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        headers: new Headers(),
        json: async () => ({
          choices: [{ message: { content: storyContent } }],
          usage: { total_tokens: 80 },
        }),
        text: async () => '',
      })
      // Stage 2: request_dispatcher（输出 combat_trigger）
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        headers: new Headers(),
        json: async () => ({
          choices: [{ message: { content: dispatcherContent } }],
          usage: { total_tokens: 30 },
        }),
        text: async () => '',
      });

    const onCombatTrigger = vi.fn().mockResolvedValue(null);

    const pipeline: Pipeline = {
      timeout: 30000,
      retryOnFail: false,
      stages: [
        { agents: ['story'], waitFor: [] },
        { agents: ['request_dispatcher'], waitFor: ['story'] },
      ],
    };

    const orch = new AgentOrchestrator(
      {
        pipeline,
        context: makeContext(),
        agentConfigs: [
          makeAgentConfig({ agentId: 'story' }),
          makeAgentConfig({ agentId: 'request_dispatcher' }),
        ],
        endpoints: [makeEndpoint()],
        saveId: 'test',
      },
      { onCombatTrigger },
    );

    await orch.run();

    // Combat should fire AFTER vars_update (Stage 2), not after story (Stage 1)
    expect(onCombatTrigger).toHaveBeenCalledTimes(1);
    expect(onCombatTrigger.mock.calls[0][0].type).toBe('combat_trigger');
    expect(onCombatTrigger.mock.calls[0][0].combatType).toBe('死斗');
  });

  it('无回调时不应报错 (向后兼容)', async () => {
    const storyContent =
      '正文<craft_request>制作</craft_request><combat_trigger>战斗</combat_trigger><char_detect>角色</char_detect>结束';
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      headers: new Headers(),
      json: async () => ({
        choices: [{ message: { content: storyContent } }],
        usage: { total_tokens: 60 },
      }),
      text: async () => '',
    });

    const pipeline: Pipeline = {
      timeout: 30000,
      retryOnFail: false,
      stages: [{ agents: ['story'], waitFor: [] }],
    };

    // No callbacks at all
    const orch = new AgentOrchestrator({
      pipeline,
      context: makeContext(),
      agentConfigs: [makeAgentConfig({ agentId: 'story' })],
      endpoints: [makeEndpoint()],
      saveId: 'test',
    });

    const run = await orch.run();
    expect(run.status).toBe('completed');
  });

  it('标记不应在非 story/vars_update stage 上触发回调', async () => {
    const content = '<craft_request>制作</craft_request>';
    globalThis.fetch = vi.fn().mockResolvedValueOnce({
      ok: true,
      status: 200,
      headers: new Headers(),
      json: async () => ({ choices: [{ message: { content } }], usage: { total_tokens: 20 } }),
      text: async () => '',
    });

    const onCraftRequest = vi.fn().mockResolvedValue(null);

    // memory_recall is NOT the story stage
    const pipeline: Pipeline = {
      timeout: 30000,
      retryOnFail: false,
      stages: [{ agents: ['memory_recall'], waitFor: [] }],
    };

    const orch = new AgentOrchestrator(
      {
        pipeline,
        context: makeContext(),
        agentConfigs: [makeAgentConfig({ agentId: 'memory_recall' })],
        endpoints: [makeEndpoint()],
        saveId: 'test',
      },
      { onCraftRequest },
    );

    await orch.run();

    // onCraftRequest should NOT be called because memory_recall is not the story stage
    // (even if the output contains craft markers, we only process after the story stage)
    expect(onCraftRequest).not.toHaveBeenCalled();
  });

  // M3: char_detect 死路径已删除 — 角色检测统一走 request_dispatcher 的 char_gen_request
  it('多个 craft_request 应依次处理 (延迟到 Stage 2)', async () => {
    const storyContent =
      '<craft_request>第一件</craft_request>和<craft_request>第二件</craft_request>';
    globalThis.fetch = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        headers: new Headers(),
        json: async () => ({
          choices: [{ message: { content: storyContent } }],
          usage: { total_tokens: 50 },
        }),
        text: async () => '',
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        headers: new Headers(),
        json: async () => ({
          choices: [{ message: { content: '{}' } }],
          usage: { total_tokens: 20 },
        }),
        text: async () => '',
      });

    const craftResults = ['【结果1】', '【结果2】'];
    let callCount = 0;
    const onCraftRequest = vi.fn().mockImplementation(() => {
      return Promise.resolve(craftResults[callCount++]);
    });

    const pipeline: Pipeline = {
      timeout: 30000,
      retryOnFail: false,
      stages: [
        { agents: ['story'], waitFor: [] },
        { agents: ['request_dispatcher'], waitFor: ['story'] },
      ],
    };

    const context = makeContext();
    const orch = new AgentOrchestrator(
      {
        pipeline,
        context,
        agentConfigs: [
          makeAgentConfig({ agentId: 'story' }),
          makeAgentConfig({ agentId: 'request_dispatcher' }),
        ],
        endpoints: [makeEndpoint()],
        saveId: 'test',
      },
      { onCraftRequest },
    );

    await orch.run();

    expect(onCraftRequest).toHaveBeenCalledTimes(2);
    // Both markers should be replaced
    const modifiedOutput = context.agentOutputs!.get('story');
    expect(modifiedOutput).toBe('【结果1】和【结果2】');
  });
});

// ========== 侧链旁路化（并行化改造 2026-08-16：方案①） ==========

describe('AgentOrchestrator — 侧链旁路化（barrier / combat 等待 / 末尾收尾）', () => {
  // dispatcher 与 vars_update 同 stage 并行，装配完成先后不定 → fetch 顺序不可依赖。
  // 统一响应：同一段内容两个 agent 都能消费（dispatcher 解析 delta_time/replace +
  // 扫描 char_gen_request；vars_update 解析 characters）。
  const UNIFIED_JSON = JSON.stringify({
    delta_time: 10,
    replace: [{ path: 'sys.测试', value: 'x' }],
    characters: {
      replace: [{ name: '主角', path: 'hp', value: 50 }],
      delta: [],
      add: [],
      remove: [],
    },
  });

  function makePipeline(): Pipeline {
    return {
      timeout: 30000,
      retryOnFail: false,
      stages: [
        { agents: ['story'], waitFor: [] },
        { agents: ['request_dispatcher', 'vars_update'], waitFor: ['story'] },
      ],
    };
  }

  it('🔴 回合级 barrier：vars_update 的提交发生在侧链完整完成之后', async () => {
    // story 单独响应（第 1 次调用必然属于它）；dispatcher/vars_update 用统一响应，
    // 与调用顺序无关。
    globalThis.fetch = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        headers: new Headers(),
        json: async () => ({
          choices: [{ message: { content: '正文' } }],
          usage: { total_tokens: 10 },
        }),
        text: async () => '',
      })
      .mockImplementation(() =>
        Promise.resolve({
          ok: true,
          status: 200,
          headers: new Headers(),
          json: async () => ({
            choices: [
              {
                message: {
                  content: `<json>${UNIFIED_JSON}</json><entity_gen_request type="character" characterName="新角色">铁匠</entity_gen_request>`,
                },
              },
            ],
            usage: { total_tokens: 10 },
          }),
          text: async () => '',
        }),
      );

    let resolveSideChain!: () => void;
    const onEntityGenRequest = vi.fn(() => {
      return new Promise<void>((resolve) => (resolveSideChain = resolve));
    });

    const orch = new AgentOrchestrator(
      {
        pipeline: makePipeline(),
        context: makeContext(),
        agentConfigs: [
          makeAgentConfig({ agentId: 'story' }),
          makeAgentConfig({ agentId: 'request_dispatcher' }),
          makeAgentConfig({ agentId: 'vars_update' }),
        ],
        endpoints: [makeEndpoint()],
        saveId: 'test',
      },
      { onEntityGenRequest },
    );

    commitChatStateMock.mockClear();
    const runPromise = orch.run();
    // 让微任务跑几拍：dispatcher 的 <json> 提交（第 1 次 commit）应已发生，
    // vars_update 的提交必须被 barrier 挡住（侧链未完成）
    await new Promise((r) => setTimeout(r, 20));
    expect(onEntityGenRequest).toHaveBeenCalledTimes(1);
    expect(commitChatStateMock.mock.calls.length).toBe(1);

    // 侧链完成 → barrier 放行 → vars_update 提交（第 2 次 commit）
    resolveSideChain();
    await runPromise;

    expect(commitChatStateMock.mock.calls.length).toBeGreaterThanOrEqual(2);
  });

  it('🔴 combat 分支显式等 char_gen：onCombatTrigger 调用时新角色已生成', async () => {
    globalThis.fetch = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        headers: new Headers(),
        json: async () => ({
          choices: [{ message: { content: '正文' } }],
          usage: { total_tokens: 10 },
        }),
        text: async () => '',
      })
      .mockImplementation(() =>
        Promise.resolve({
          ok: true,
          status: 200,
          headers: new Headers(),
          json: async () => ({
            choices: [
              {
                message: {
                  content: `<json>${UNIFIED_JSON}</json><entity_gen_request type="character" characterName="新角色">铁匠</entity_gen_request><combat_trigger combatType="死斗">Boss 战</combat_trigger>`,
                },
              },
            ],
            usage: { total_tokens: 10 },
          }),
          text: async () => '',
        }),
      );

    let combatSawSideChainDone = false;
    let sideChainDone = false;
    let resolveSideChain!: () => void;
    const onEntityGenRequest = vi.fn(() => {
      return new Promise<void>((resolve) => (resolveSideChain = resolve));
    });
    const onCombatTrigger = vi.fn(async () => {
      // combat 分支必须先等 entity_gen 角色生成（参战方新角色先生成）
      combatSawSideChainDone = sideChainDone;
      return null;
    });

    const orch = new AgentOrchestrator(
      {
        pipeline: makePipeline(),
        context: makeContext(),
        agentConfigs: [
          makeAgentConfig({ agentId: 'story' }),
          makeAgentConfig({ agentId: 'request_dispatcher' }),
          makeAgentConfig({ agentId: 'vars_update' }),
        ],
        endpoints: [makeEndpoint()],
        saveId: 'test',
      },
      { onEntityGenRequest, onCombatTrigger },
    );

    const runPromise = orch.run();
    await new Promise((r) => setTimeout(r, 10));
    sideChainDone = true;
    resolveSideChain();
    await runPromise;

    expect(onCombatTrigger).toHaveBeenCalledTimes(1);
    expect(combatSawSideChainDone).toBe(true);
  });

  it('🔴 run() 末尾兜底：管线无 vars_update（不进 barrier）时侧链仍被 await', async () => {
    // 只有 story + dispatcher 两个 stage：dispatcher 侧链启动后没有 vars_update
    // barrier，收尾必须由 run() 末尾的 await 完成。
    globalThis.fetch = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        headers: new Headers(),
        json: async () => ({
          choices: [{ message: { content: '正文' } }],
          usage: { total_tokens: 10 },
        }),
        text: async () => '',
      })
      .mockImplementation(() =>
        Promise.resolve({
          ok: true,
          status: 200,
          headers: new Headers(),
          json: async () => ({
            choices: [
              {
                message: {
                  content: `<json>${UNIFIED_JSON}</json><entity_gen_request type="character" characterName="新角色">铁匠</entity_gen_request>`,
                },
              },
            ],
            usage: { total_tokens: 10 },
          }),
          text: async () => '',
        }),
      );

    let resolveSideChain!: () => void;
    const onEntityGenRequest = vi.fn(() => {
      return new Promise<void>((resolve) => (resolveSideChain = resolve));
    });

    const orch = new AgentOrchestrator(
      {
        pipeline: {
          timeout: 30000,
          retryOnFail: false,
          stages: [
            { agents: ['story'], waitFor: [] },
            { agents: ['request_dispatcher'], waitFor: ['story'] },
          ],
        },
        context: makeContext(),
        agentConfigs: [
          makeAgentConfig({ agentId: 'story' }),
          makeAgentConfig({ agentId: 'request_dispatcher' }),
        ],
        endpoints: [makeEndpoint()],
        saveId: 'test',
      },
      { onEntityGenRequest },
    );

    const runPromise = orch.run();
    await new Promise((r) => setTimeout(r, 10));
    expect(onEntityGenRequest).toHaveBeenCalledTimes(1);
    // 侧链未完成 → run() 必须挂起（末尾 await）
    let runSettled = false;
    void runPromise.then(() => (runSettled = true));
    await new Promise((r) => setTimeout(r, 20));
    expect(runSettled).toBe(false);

    resolveSideChain();
    await runPromise;
    expect(runSettled).toBe(true);
  });
});

// ========== 随机事件 v1: <event_trigger> 回执 + 每回合保洁 ==========

describe('AgentOrchestrator — 随机事件（设计 §5.2 / §4.3）', () => {
  function storyRun(content: string, events: Record<string, unknown>) {
    globalThis.fetch = mockFetch(content);
    return new AgentOrchestrator(
      {
        pipeline: makeSimplePipeline(['story']),
        context: makeContext(),
        agentConfigs: [makeAgentConfig({ agentId: 'story' })],
        endpoints: [makeEndpoint()],
        saveId: 'test',
      },
      events,
    ).run();
  }

  beforeEach(() => {
    syncRandomEventsForTurnMock.mockClear();
  });

  it('story 正文里的 <event_trigger/> → onEventTrigger 拿到名字', async () => {
    const onEventTrigger = vi.fn();
    await storyRun('正文……<event_trigger name="神秘商人"/>', { onEventTrigger });

    expect(onEventTrigger).toHaveBeenCalledTimes(1);
    expect(onEventTrigger).toHaveBeenCalledWith('神秘商人');
  });

  it('🔴 一轮写了多条只认第一条（提示词教的是「至多触发一个」；先写的才是它演绎的那条）', async () => {
    const onEventTrigger = vi.fn();
    await storyRun('<event_trigger name="甲"/>中间<event_trigger name="乙"/>', { onEventTrigger });

    expect(onEventTrigger).toHaveBeenCalledTimes(1);
    expect(onEventTrigger).toHaveBeenCalledWith('甲');
  });

  it('没写名字的标记不算数（拿空串去结算只会留一条假的「不在候选池」警报）', async () => {
    const onEventTrigger = vi.fn();
    await storyRun('尾声<event_trigger/>', { onEventTrigger });

    expect(onEventTrigger).not.toHaveBeenCalled();
  });

  it('回调抛错不该让本轮叙事失败（事件系统只记一个事实，铁则 5）', async () => {
    const onEventTrigger = vi.fn(() => {
      throw new Error('结算炸了');
    });
    const run = await storyRun('<event_trigger name="神秘商人"/>', { onEventTrigger });

    expect(run.status).toBe('completed');
  });

  it('没接回调时不报错（向后兼容）', async () => {
    const run = await storyRun('<event_trigger name="神秘商人"/>', {});
    expect(run.status).toBe('completed');
  });

  it('§4.3 每回合保洁：一轮跑完调一次 syncRandomEventsForTurn（与有没有触发无关）', async () => {
    await storyRun('平平无奇的一轮正文', {});
    expect(syncRandomEventsForTurnMock).toHaveBeenCalledTimes(1);
  });

  /**
   * 🔴 结算与保洁写的是**同一条 SaveProfile 记录**（各自 `getProfile → 改 → updateProfile`）。
   *    回调不被 await 时，两者从各自的副本整条写回去，最后写的赢 —— 表现是「触发结算丢了」
   *    或者「本回合的时间/变量被回滚」，而且两边都不报错。
   *
   *    用一条**手动兑现**的 promise 把顺序变成可断言的：回调还没兑现时保洁必须一次都没跑。
   *    实现改回 `void` 的那一刻，这条会红在「保洁提前跑了」上。
   */
  it('🔴 结算回调被 await：它兑现之前不跑 syncRandomEventsForTurn（整条记录竞写，2026-08-16）', async () => {
    let release: (() => void) | undefined;
    const settled = new Promise<void>((resolve) => {
      release = resolve;
    });
    const order: string[] = [];

    const onEventTrigger = vi.fn(async () => {
      order.push('settle-start');
      await settled;
      order.push('settle-end');
    });
    syncRandomEventsForTurnMock.mockImplementationOnce(async () => {
      order.push('prune');
    });

    const run = storyRun('<event_trigger name="神秘商人"/>', { onEventTrigger });

    // 让编排器跑到卡在回调上（轮询而不是数固定的 tick 数：Agent 调用链里有多少个 await
    // 不是本用例该知道的事）。回调没兑现之前，保洁一次都不许跑
    for (let i = 0; i < 50 && order.length === 0; i++) {
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    expect(order).toEqual(['settle-start']);
    expect(syncRandomEventsForTurnMock).not.toHaveBeenCalled();

    release!();
    await run;

    expect(order).toEqual(['settle-start', 'settle-end', 'prune']);
  });

  it('🔴 保洁失败只 warn，不污染 onStateCommitError，也不改 run 状态', async () => {
    syncRandomEventsForTurnMock.mockRejectedValueOnce(new Error('保洁炸了'));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const onStateCommitError = vi.fn();

    const run = await storyRun('正文', { onStateCommitError });

    expect(run.status).toBe('completed');
    expect(onStateCommitError).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});

// ========== OrchestratorRun 结构 ==========

describe('AgentOrchestrator — OrchestratorRun', () => {
  it('返回的 run 应有完整字段', async () => {
    globalThis.fetch = mockFetch('output text', 100, true);
    const orch = new AgentOrchestrator({
      pipeline: makeSimplePipeline(['story']),
      context: makeContext({ userInput: '探索' }),
      agentConfigs: [makeAgentConfig({ agentId: 'story' })],
      endpoints: [makeEndpoint()],
      saveId: 'my_save',
    });

    const run = await orch.run();
    expect(run.id).toBeTruthy();
    expect(run.status).toBe('completed');
    expect(run.completedStages).toHaveLength(1);
    expect(run.currentStage).toBe('stage_0');
    expect(run.startedAt).toBeGreaterThan(0);
    expect(run.pipeline.stages).toHaveLength(1);
    // AgentResults should be in the run
    expect(run.agentResults.has('story')).toBe(true);
  });
});

// ========== Stage 3 vars_update <json> characters.add 解析 ==========

function varsJsonOutput(json: object): string {
  return `<json>\n${JSON.stringify(json)}\n</json>`;
}

/** 跑一个单 stage vars_update 管线，返回 commitChatState 收到的全部 patches */
async function runVarsUpdateWithJson(
  json: object,
  events: Record<string, any> = {},
): Promise<any[]> {
  globalThis.fetch = mockFetch(varsJsonOutput(json));
  const orch = new AgentOrchestrator(
    {
      pipeline: makeSimplePipeline(['vars_update']),
      context: makeContext(),
      agentConfigs: [makeAgentConfig({ agentId: 'vars_update' })],
      endpoints: [makeEndpoint()],
      saveId: 'save_1',
    },
    events,
  );
  await orch.run();
  return commitChatStateMock.mock.calls.flatMap((c) => c[0]);
}

describe('AgentOrchestrator — Stage3 characters.add 解析', () => {
  beforeEach(() => {
    commitChatStateMock.mockClear();
    commitChatStateMock.mockImplementation(async (patches: any[]) => ({
      success: true,
      patchesApplied: patches.length,
      eventsGenerated: [],
      errors: [],
    }));
  });

  it('path=inventory → add_item（M3: 无 id 生成，含 equippedSlot）', async () => {
    const patches = await runVarsUpdateWithJson({
      characters: {
        replace: [],
        delta: [],
        add: [
          {
            name: 'c1',
            path: 'inventory',
            value: { name: '金色钥匙挂坠', description: '表面有刻文', quantity: 1 },
          },
        ],
        remove: [],
      },
      items: {},
    });
    const p = patches.find((x) => x.op === 'add_item');
    expect(p).toBeDefined();
    expect(p.target).toBe('characters.c1');
    // M3: 不再生成 id（无 varsupd_inv_ 前缀）
    expect('id' in (p.value as Record<string, unknown>)).toBe(false);
    expect(p.value.name).toBe('金色钥匙挂坠');
    expect(p.value.description).toBe('表面有刻文');
    expect(p.value.quantity).toBe(1);
    expect(p.value.equippedSlot).toBeNull();
    // 防回归: 不能再出现携带 inventory 键的 update_character（会被 Object.assign 整体替换数组）
    expect(patches.some((x) => x.op === 'update_character' && x.value?.inventory)).toBe(false);
  });

  it('path=equipment 无 itemId → 单 add_item + equippedSlot（M3: 不再 add+equip 两步）', async () => {
    const patches = await runVarsUpdateWithJson({
      characters: {
        replace: [],
        delta: [],
        add: [
          {
            name: 'c1',
            path: 'equipment',
            value: { name: '法师长袍', type: '防具', slot: '身体' },
          },
        ],
        remove: [],
      },
      items: {},
    });
    const addP = patches.find((x) => x.op === 'add_item');
    expect(addP).toBeDefined();
    // M3: 不再生成 id
    expect('id' in (addP.value as Record<string, unknown>)).toBe(false);
    // M3: 单 add_item，type 强制为 '装备'，equippedSlot 直传
    expect(addP.value.name).toBe('法师长袍');
    expect(addP.value.type).toBe('装备');
    expect(addP.value.quantity).toBe(1);
    expect(addP.value.equippedSlot).toBe('身体');
    // M3: 不再产生 equip_item patch（单 add_item 一步到位）
    expect(patches.filter((x) => x.op === 'equip_item')).toHaveLength(0);
  });

  it('path=equipment 夹带 itemId → 忽略 itemId 按 name 落库（M4: itemId 过渡读已拆）', async () => {
    const patches = await runVarsUpdateWithJson({
      characters: {
        replace: [],
        delta: [],
        add: [
          {
            name: 'c1',
            path: 'equipment',
            value: { itemId: 'item_9', slot: '武器', name: '白橡木法杖' },
          },
        ],
        remove: [],
      },
      items: {},
    });
    // M3: 装备统一走 add_item（含 equippedSlot），不再走 equip_item
    expect(patches.filter((x) => x.op === 'add_item')).toHaveLength(1);
    expect(patches.filter((x) => x.op === 'equip_item')).toHaveLength(0);
    const addP = patches[0];
    expect('id' in (addP.value as Record<string, unknown>)).toBe(false);
    expect(addP.value.name).toBe('白橡木法杖');
    expect(addP.value.type).toBe('装备');
    expect(addP.value.equippedSlot).toBe('武器');
  });

  it('path=equipment slot 未知 → 只 add_item 不发 equip_item（物品留背包）', async () => {
    const patches = await runVarsUpdateWithJson({
      characters: {
        replace: [],
        delta: [],
        add: [{ name: 'c1', path: 'equipment', value: { name: '神秘披风' } }],
        remove: [],
      },
      items: {},
    });
    // M2: slot 未知不再发 '未知' 垃圾值（normalizeSlot 会拒 → throw），跳过 equip
    expect(patches.filter((x) => x.op === 'add_item')).toHaveLength(1);
    expect(patches.filter((x) => x.op === 'equip_item')).toHaveLength(0);
  });

  // M2 T14 评审修复: type='防具'（非 slot 名）→ normalizeSlot 拒，不发 equip_item // M3 重写
  it('path=equipment type=防具 非槽位 → 不发 equip_item（防具在背包,不 throw）', async () => {
    const patches = await runVarsUpdateWithJson({
      characters: {
        replace: [],
        delta: [],
        add: [{ name: 'c1', path: 'equipment', value: { name: '铁甲', type: '防具' } }],
        remove: [],
      },
      items: {},
    });
    expect(patches.filter((x) => x.op === 'add_item')).toHaveLength(1);
    expect(patches.filter((x) => x.op === 'equip_item')).toHaveLength(0);
  });

  it('path=skills / statusEffects 原有分支不受影响', async () => {
    const patches = await runVarsUpdateWithJson({
      characters: {
        replace: [],
        delta: [],
        add: [
          { name: 'c1', path: 'skills', value: { name: '火球术' } },
          { name: 'c1', path: 'statusEffects', value: { name: '灼烧' } },
        ],
        remove: [],
      },
      items: {},
    });
    expect(patches.some((x) => x.op === 'add_skill')).toBe(true);
    expect(patches.some((x) => x.op === 'add_status_effect')).toBe(true);
  });

  it('characters.remove path=skills → remove_skill {name}（M2: removeSkill 假字段已废）', async () => {
    const patches = await runVarsUpdateWithJson({
      characters: {
        replace: [],
        delta: [],
        add: [],
        remove: [{ name: 'c1', path: 'skills', target: '火球术' }],
      },
      items: {},
    });
    const p = patches.find((x) => x.op === 'remove_skill');
    expect(p).toBeDefined();
    expect(p.target).toBe('characters.c1');
    expect(p.value).toEqual({ name: '火球术' });
    // 防回归: 不能再出现 removeSkill 假字段的 update_character（白名单会 throw）
    expect(patches.some((x) => x.op === 'update_character' && x.value?.removeSkill)).toBe(false);
  });

  it('M4 名字寻址唯一化: 条目只有 id 无 name → 全部跳过不产 patch', async () => {
    const patches = await runVarsUpdateWithJson({
      characters: {
        replace: [{ id: 'uuid-1', path: 'hp', value: 10 }],
        delta: [{ id: 'uuid-1', path: 'hp', amount: -5 }],
        add: [{ id: 'uuid-1', path: 'skills', value: { name: '火球术' } }],
        remove: [{ id: 'uuid-1', path: 'skills', target: '火球术' }],
      },
      items: {},
    });
    expect(patches).toHaveLength(0);
  });

  it('items.modify → update_item {name, changes}（M2: itemUpdate 假字段已废，禁改键剥离）', async () => {
    const patches = await runVarsUpdateWithJson({
      characters: { replace: [], delta: [], add: [], remove: [] },
      items: {
        modify: [
          {
            owner: 'c1',
            target: '铁剑',
            changes: { description: '缺了口', name: '不许改名', quantity: 99 },
          },
        ],
      },
    });
    const p = patches.find((x) => x.op === 'update_item');
    expect(p).toBeDefined();
    expect(p.target).toBe('characters.c1');
    expect(p.value.name).toBe('铁剑');
    expect(p.value.changes).toEqual({ description: '缺了口' }); // name/quantity 禁改键已剥离
    expect(patches.some((x) => x.op === 'update_character' && x.value?.itemUpdate)).toBe(false);
  });

  it('items.equip / items.unequip → 按名对象形态', async () => {
    const patches = await runVarsUpdateWithJson({
      characters: { replace: [], delta: [], add: [], remove: [] },
      items: {
        equip: [{ owner: 'c1', target: '白橡木法杖', slot: '武器' }],
        unequip: [{ owner: 'c1', target: '旧皮甲' }],
      },
    });
    const eq = patches.find((x) => x.op === 'equip_item');
    const uneq = patches.find((x) => x.op === 'unequip_item');
    expect(eq.value).toEqual({ name: '白橡木法杖', slot: '武器' });
    expect(uneq.value).toEqual({ name: '旧皮甲' });
  });
});

// ========== Stage 3 vars_update <json> affections 解析 (M5 #15 #44) ==========

describe('AgentOrchestrator — Stage3 affections 解析', () => {
  beforeEach(() => {
    commitChatStateMock.mockClear();
    commitChatStateMock.mockImplementation(async (patches: any[]) => ({
      success: true,
      patchesApplied: patches.length,
      eventsGenerated: [],
      errors: [],
    }));
  });

  it('affections.set → set_affection patch（target=affections.角色名, value 直传）', async () => {
    const patches = await runVarsUpdateWithJson({
      affections: { set: [{ name: '雷娜', value: 50 }], delta: [] },
    });
    const p = patches.find((x) => x.op === 'set_affection');
    expect(p).toBeDefined();
    expect(p.target).toBe('affections.雷娜');
    expect(p.value).toBe(50);
    expect(p.metadata?.source).toBe('vars_update');
  });

  it('affections.delta → delta_affection patch（amount 直传）', async () => {
    const patches = await runVarsUpdateWithJson({
      affections: { set: [], delta: [{ name: '汉斯', amount: 5 }] },
    });
    const p = patches.find((x) => x.op === 'delta_affection');
    expect(p).toBeDefined();
    expect(p.target).toBe('affections.汉斯');
    expect(p.amount).toBe(5);
    expect(p.metadata?.source).toBe('vars_update');
  });

  it('affections 条目缺 name → 跳过不产 patch（M4 名字寻址纪律对齐）', async () => {
    const patches = await runVarsUpdateWithJson({
      affections: { set: [{ value: 30 }], delta: [{ amount: -10 }] },
    });
    expect(
      patches.filter((x) => x.op === 'set_affection' || x.op === 'delta_affection'),
    ).toHaveLength(0);
  });

  it('affections 与 characters/items 同批提交（同一 patches batch）', async () => {
    const patches = await runVarsUpdateWithJson({
      characters: {
        replace: [{ name: 'c1', path: 'hp', value: 42 }],
        delta: [],
        add: [],
        remove: [],
      },
      affections: { set: [{ name: '雷娜', value: 20 }], delta: [] },
    });
    expect(patches.some((x) => x.op === 'set_hp')).toBe(true);
    expect(patches.some((x) => x.op === 'set_affection')).toBe(true);
  });
});

// ========== Stage 2 request_dispatcher <json> 世界新闻 → add_news (M5 #16) ==========

/** 跑一个单 stage request_dispatcher 管线，返回 commitChatState 收到的全部 patches */
async function runDispatcherWithJson(
  json: object,
  events: Record<string, any> = {},
): Promise<any[]> {
  globalThis.fetch = mockFetch(varsJsonOutput(json));
  const orch = new AgentOrchestrator(
    {
      pipeline: makeSimplePipeline(['request_dispatcher']),
      context: makeContext(),
      agentConfigs: [makeAgentConfig({ agentId: 'request_dispatcher' })],
      endpoints: [makeEndpoint()],
      saveId: 'save_1',
    },
    events,
  );
  await orch.run();
  return commitChatStateMock.mock.calls.flatMap((c) => c[0]);
}

// ========== Stage 2 提交后胶水 → 在途旗（地图 v1 §5 接线表 / 裁定 §12-8）==========

describe('AgentOrchestrator — Stage2 在途旗同步（地图接线）', () => {
  beforeEach(() => {
    commitChatStateMock.mockClear();
    applyTimeAdvanceMock.mockClear();
    syncMapJourneyMock.mockClear();
    journeySnapshot.calls = 0;
    journeySnapshot.commitsBefore = -1;
    journeySnapshot.advancesBefore = -1;
  });

  it('🔴 dispatcher <json> 处理完就调用 syncMapJourney —— 有人供值，不只是逻辑对', async () => {
    await runDispatcherWithJson({
      delta_time: 30,
      replace: [{ path: 'sys.旅行目的地', value: '未知目的地' }],
    });
    expect(syncMapJourneyMock).toHaveBeenCalledTimes(1);
  });

  it('🔴 顺序是契约：目的地变量落库、时间推进**之后**才算旗', async () => {
    await runDispatcherWithJson({
      delta_time: 30,
      replace: [{ path: 'sys.旅行目的地', value: '未知目的地' }],
    });
    // 旗要基于「这一回合的目的地 + 这一回合的时刻」算：提前一步就是拿旧状态定到达时刻
    expect(journeySnapshot.commitsBefore).toBeGreaterThanOrEqual(1);
    expect(journeySnapshot.advancesBefore).toBe(1);
  });

  it('没有 delta_time 也照样同步（清旗/到达这类变化与时间推进无关）', async () => {
    await runDispatcherWithJson({ replace: [{ path: 'sys.旅行目的地', value: '' }] });
    expect(syncMapJourneyMock).toHaveBeenCalledTimes(1);
    expect(journeySnapshot.advancesBefore).toBe(0);
  });
});

describe('AgentOrchestrator — Stage2 世界新闻 → add_news', () => {
  beforeEach(() => {
    commitChatStateMock.mockClear();
    commitChatStateMock.mockImplementation(async (patches: any[]) => ({
      success: true,
      patchesApplied: patches.length,
      eventsGenerated: [],
      errors: [],
    }));
  });

  it('replace path=世界新闻(字符串值) → add_news patch，不再产 set_variable 世界新闻', async () => {
    const patches = await runDispatcherWithJson({
      delta_time: 30,
      replace: [
        { path: '天气', value: '小雨' },
        { path: '世界新闻', value: '帝国边境爆发兽潮，北境商路中断。' },
      ],
    });
    const news = patches.find((x) => x.op === 'add_news');
    expect(news).toBeDefined();
    expect(news.value.content).toBe('帝国边境爆发兽潮，北境商路中断。');
    expect(typeof news.value.title).toBe('string');
    expect(news.value.title.length).toBeGreaterThan(0);
    expect(news.metadata?.source).toBe('request_dispatcher');
    // 世界新闻不再走 set_variable 双轨（#16 退役）
    expect(
      patches.some((x) => x.op === 'set_variable' && String(x.target).includes('世界新闻')),
    ).toBe(false);
    // 其他全局变量（天气）不受影响
    const weather = patches.find((x) => x.op === 'set_variable');
    expect(weather).toBeDefined();
    expect(weather.target).toBe('variables.天气');
  });

  it('insert path=世界新闻(对象值) → add_news 直用 title/content/category，不产 insert_variable', async () => {
    const patches = await runDispatcherWithJson({
      delta_time: 10,
      insert: [
        {
          path: '世界新闻',
          value: { title: '兽潮警报', content: '北境商路因兽潮中断', category: '军事' },
        },
      ],
    });
    const news = patches.find((x) => x.op === 'add_news');
    expect(news).toBeDefined();
    expect(news.value).toEqual({
      title: '兽潮警报',
      content: '北境商路因兽潮中断',
      category: '军事',
    });
    expect(patches.some((x) => x.op === 'insert_variable')).toBe(false);
  });

  it('世界新闻值为数组 → 逐条产 add_news', async () => {
    const patches = await runDispatcherWithJson({
      delta_time: 5,
      replace: [
        {
          path: '世界新闻',
          value: ['帝都举行丰收祭。', { title: '王室公告', content: '王储将巡视北境' }],
        },
      ],
    });
    const newsPatches = patches.filter((x) => x.op === 'add_news');
    expect(newsPatches).toHaveLength(2);
    expect(newsPatches[0].value.content).toBe('帝都举行丰收祭。');
    expect(newsPatches[1].value).toEqual({ title: '王室公告', content: '王储将巡视北境' });
    expect(patches.some((x) => x.op === 'set_variable')).toBe(false);
  });

  it('世界新闻值为空串/null → 跳过不产 patch 也不落变量', async () => {
    const patches = await runDispatcherWithJson({
      delta_time: 5,
      replace: [{ path: '世界新闻', value: '' }],
      insert: [{ path: '世界新闻', value: null }],
    });
    expect(patches.filter((x) => x.op === 'add_news')).toHaveLength(0);
    expect(patches.some((x) => String(x.target ?? '').includes('世界新闻'))).toBe(false);
  });

  it('世界新闻 {date, event} 形状（真机实测 2026-07-17）→ event 作 content + date 拼前缀', async () => {
    const patches = await runDispatcherWithJson({
      delta_time: 5,
      insert: [
        {
          path: '世界新闻',
          value: {
            date: '复兴纪元001年01月02日',
            event: '一座古老召唤阵被激活，六人被召唤至此。幸存者苏醒于废弃古堡。',
          },
        },
      ],
    });
    const news = patches.find((x) => x.op === 'add_news');
    expect(news).toBeDefined();
    expect(news.value.content).toBe(
      '【复兴纪元001年01月02日】一座古老召唤阵被激活，六人被召唤至此。幸存者苏醒于废弃古堡。',
    );
    // 标题从剥掉日期前缀的首句截断
    expect(news.value.title).toBe('一座古老召唤阵被激活，六人被召唤至此');
  });
});

describe('AgentOrchestrator — 按 AI 指令提交任务与变量', () => {
  beforeEach(() => {
    commitChatStateMock.mockReset();
  });

  it('带旧交付标记的全局变量在调度阶段直接提交，不等待后续任务核验', async () => {
    const onStateCommitError = vi.fn();
    const patches = await runDispatcherWithJson(
      { replace: [{ path: '药商委托', value: '已完成', deliveryId: '旧委托' }] },
      { onStateCommitError },
    );
    expect(patches).toMatchObject([
      { op: 'set_variable', target: 'variables.药商委托', value: '已完成' },
    ]);
    expect(onStateCommitError).not.toHaveBeenCalled();
  });

  it('AI 指定结单并发奖时，无扣货指令也提交指定奖励和任务状态', async () => {
    const onStateCommitError = vi.fn();
    const patches = await runVarsUpdateWithJson(
      {
        characters: {
          delta: [{ name: '林远', path: 'money', amount: 350, deliveryId: '旧委托' }],
        },
        quests: {
          upsert: [{ name: '交付草药', status: '已完成', deliveryId: '旧委托' }],
        },
      },
      { onStateCommitError },
    );
    expect(patches).toMatchObject([
      { op: 'update_character', target: 'characters.林远', value: { money: 350 } },
      { op: 'update_quest', target: 'quests.交付草药', value: { status: '已完成' } },
    ]);
    expect(onStateCommitError).not.toHaveBeenCalled();
  });

  it('单条物品指令格式错误只上报该项，同批可解析的任务仍按 AI 输出提交', async () => {
    const onStateCommitError = vi.fn();
    const patches = await runVarsUpdateWithJson(
      {
        characters: {
          add: [{ name: '林远', path: 'inventory', value: { name: '草药', quantity: '若干' } }],
        },
        quests: { upsert: [{ name: '采集', status: '已完成' }] },
      },
      { onStateCommitError },
    );
    expect(patches).toMatchObject([{ op: 'update_quest', target: 'quests.采集' }]);
    expect(onStateCommitError).toHaveBeenCalledExactlyOnceWith('vars_update', [expect.any(String)]);
  });
});

// ========== onStateCommitError 上浮 ==========

describe('AgentOrchestrator — onStateCommitError 上浮', () => {
  beforeEach(() => {
    commitChatStateMock.mockClear();
  });

  it('commit errors 非空时应触发回调（source=vars_update）', async () => {
    commitChatStateMock.mockImplementation(async () => ({
      success: false,
      patchesApplied: 0,
      eventsGenerated: [],
      errors: ['角色不存在: x'],
    }));
    const onStateCommitError = vi.fn();
    await runVarsUpdateWithJson(
      {
        characters: {
          replace: [{ name: 'x', path: 'hp', value: 10 }],
          delta: [],
          add: [],
          remove: [],
        },
        items: {},
      },
      { onStateCommitError },
    );
    expect(onStateCommitError).toHaveBeenCalled();
    expect(onStateCommitError.mock.calls[0][0]).toBe('vars_update');
    expect(onStateCommitError.mock.calls[0][1]).toContain('角色不存在: x');
  });

  it('errors 为空时不触发回调', async () => {
    commitChatStateMock.mockImplementation(async (patches: any[]) => ({
      success: true,
      patchesApplied: patches.length,
      eventsGenerated: [],
      errors: [],
    }));
    const onStateCommitError = vi.fn();
    await runVarsUpdateWithJson(
      {
        characters: {
          replace: [{ name: 'x', path: 'hp', value: 10 }],
          delta: [],
          add: [],
          remove: [],
        },
        items: {},
      },
      { onStateCommitError },
    );
    expect(onStateCommitError).not.toHaveBeenCalled();
  });
});

// ========== 工坊 P2 (ADR-30 D5): onEjsVarsFlush 时序 ==========

describe('AgentOrchestrator — onEjsVarsFlush (工坊 P2 / D5)', () => {
  beforeEach(() => {
    commitChatStateMock.mockClear();
    commitChatStateMock.mockImplementation(async (patches: any[]) => ({
      success: true,
      patchesApplied: patches.length,
      eventsGenerated: [],
      errors: [],
    }));
  });

  it('每个 stage 跑完各调一次，参数是该 stage 的 agentId 列表', async () => {
    globalThis.fetch = mockFetch('正文');
    const seen: string[][] = [];
    const orch = new AgentOrchestrator(
      {
        pipeline: {
          timeout: 30000,
          retryOnFail: false,
          stages: [
            { agents: ['story'], waitFor: [] },
            { agents: ['memory_summary'], waitFor: [] },
          ],
        },
        context: makeContext(),
        agentConfigs: [
          makeAgentConfig({ agentId: 'story' }),
          makeAgentConfig({ agentId: 'memory_summary' }),
        ],
        endpoints: [makeEndpoint()],
        saveId: 'save_ejs',
      },
      { onEjsVarsFlush: (ids) => void seen.push([...ids]) },
    );
    await orch.run();
    expect(seen).toEqual([['story'], ['memory_summary']]);
  });

  it('🔒 顺序契约: story stage 的 flush 早于 vars_update 的 AI 补丁提交', async () => {
    globalThis.fetch = mockFetch(
      varsJsonOutput({
        characters: {
          replace: [{ name: 'c1', path: 'location', value: '熔火裂谷' }],
          delta: [],
          add: [],
          remove: [],
        },
        items: {},
      }),
    );
    const order: string[] = [];
    commitChatStateMock.mockImplementation(async (patches: any[]) => {
      order.push('commit');
      return { success: true, patchesApplied: patches.length, eventsGenerated: [], errors: [] };
    });

    const orch = new AgentOrchestrator(
      {
        pipeline: {
          timeout: 30000,
          retryOnFail: false,
          stages: [
            { agents: ['story'], waitFor: [] },
            { agents: ['vars_update'], waitFor: [] },
          ],
        },
        context: makeContext(),
        agentConfigs: [
          makeAgentConfig({ agentId: 'story' }),
          makeAgentConfig({ agentId: 'vars_update' }),
        ],
        endpoints: [makeEndpoint()],
        saveId: 'save_ejs2',
      },
      {
        onEjsVarsFlush: async (ids) => {
          if (ids.includes('story')) order.push('flush:story');
        },
      },
    );
    await orch.run();

    expect(order[0]).toBe('flush:story');
    expect(order).toContain('commit');
  });

  it('flush 抛错不让 stage 失败（簿记旁路不吞正文）', async () => {
    globalThis.fetch = mockFetch('正文');
    const orch = new AgentOrchestrator(
      {
        pipeline: makeSimplePipeline(['story']),
        context: makeContext(),
        agentConfigs: [makeAgentConfig({ agentId: 'story' })],
        endpoints: [makeEndpoint()],
        saveId: 'save_ejs3',
      },
      {
        onEjsVarsFlush: async () => {
          throw new Error('落库炸了');
        },
      },
    );
    const run = await orch.run();
    expect(run.status).toBe('completed');
  });
});

// ═══════════════════════════════════════════════════════════
// Q-14: 三类失败各有各的回执，不许混成一条
// ═══════════════════════════════════════════════════════════

describe('AgentOrchestrator — 失败回执分家（Q-14）', () => {
  let warns: string[];
  let errors: string[];

  beforeEach(() => {
    commitChatStateMock.mockClear();
    commitChatStateMock.mockImplementation(async (patches: any[]) => ({
      success: true,
      patchesApplied: patches.length,
      eventsGenerated: [],
      errors: [],
    }));
    warns = [];
    errors = [];
    vi.spyOn(console, 'warn').mockImplementation((...a: any[]) => void warns.push(a.join(' ')));
    vi.spyOn(console, 'error').mockImplementation((...a: any[]) => void errors.push(a.join(' ')));
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  /** 跑一个单 stage vars_update，正文由调用方给（可以是坏 JSON） */
  async function runVarsRaw(output: string, onStateCommitError?: any): Promise<void> {
    globalThis.fetch = mockFetch(output);
    const orch = new AgentOrchestrator(
      {
        pipeline: makeSimplePipeline(['vars_update']),
        context: makeContext(),
        agentConfigs: [makeAgentConfig({ agentId: 'vars_update' })],
        endpoints: [makeEndpoint()],
        saveId: 'save_q14',
      },
      onStateCommitError ? { onStateCommitError } : {},
    );
    await orch.run();
  }

  it('JSON 解析失败 → 说「解析失败」，不上浮给 UI', async () => {
    const seen: string[] = [];
    await runVarsRaw('<json>{ 这不是 JSON </json>', (src: string) => seen.push(src));

    expect(warns.some((w) => w.includes('vars_update <json> 解析失败'))).toBe(true);
    expect(seen).toEqual([]);
    expect(commitChatStateMock).not.toHaveBeenCalled();
  });

  it('JSON 合法但结构不对 → 说「结构不符」，与解析失败分开，也不上浮', async () => {
    const seen: string[] = [];
    // characters.replace 给成对象：JSON 本身合法，但对象不可迭代，for..of 当场抛。
    // （给字符串不行 —— 字符串是可迭代的，会被逐字符走一遍，只落进「缺 name 跳过」）
    await runVarsRaw('<json>{"characters":{"replace":{"理查德":88}}}</json>', (src: string) =>
      seen.push(src),
    );

    expect(warns.some((w) => w.includes('vars_update <json> 结构不符'))).toBe(true);
    expect(warns.some((w) => w.includes('解析失败'))).toBe(false);
    expect(seen).toEqual([]);
    expect(commitChatStateMock).not.toHaveBeenCalled();
  });

  it('落库抛异常 → 说「状态提交抛异常」并上浮 onStateCommitError（旧实现印成「解析失败」且不上浮）', async () => {
    commitChatStateMock.mockImplementation(async () => {
      throw new Error('Dexie 写失败');
    });
    const seen: Array<[string, string[]]> = [];
    await runVarsRaw(
      '<json>{"characters":{"replace":[{"name":"理查德","path":"hp","value":88}]}}</json>',
      (src: string, errs: string[]) => seen.push([src, errs]),
    );

    expect(errors.some((e) => e.includes('vars_update 状态提交抛异常'))).toBe(true);
    // 这条是关键：落库炸了不许被说成 AI 输出格式问题
    expect(warns.some((w) => w.includes('解析失败'))).toBe(false);
    expect(seen).toHaveLength(1);
    expect(seen[0][0]).toBe('vars_update');
    expect(seen[0][1][0]).toContain('Dexie 写失败');
  });

  it('quests 分支复用同一个 parsed —— 同一段 <json> 不再 parse 两遍', async () => {
    await runVarsRaw(
      '<json>{"characters":{"replace":[{"name":"理查德","path":"hp","value":88}]},' +
        '"quests":{"upsert":[{"name":"寻剑"}]}}</json>',
    );

    const sources = commitChatStateMock.mock.calls.map((c: any) => c[0][0]?.metadata?.source);
    expect(sources).toContain('vars_update');
    const ops = commitChatStateMock.mock.calls.flatMap((c: any) => c[0]).map((p: any) => p.op);
    expect(ops).toContain('set_hp');
    expect(ops).toContain('update_quest');
    // 两批各自提交，互不连累
    expect(commitChatStateMock.mock.calls.length).toBe(2);
  });
});

// ═══════════════════════════════════════════════════════════
// T3: LLM 组装层 Delta 会话接线（计划 §7）
// ═══════════════════════════════════════════════════════════

describe('AgentOrchestrator — Delta 会话接线（T3）', () => {
  /** requestMessages → 可比的 role/content 序列（忽略 wire id/timestamp） */
  function wireContent(
    messages: Array<{ role: string; content: string | null }> | undefined,
  ): Array<{ role: string; content: string | null }> {
    return (messages ?? []).map((m) => ({ role: m.role, content: m.content }));
  }

  /** 首轮完整 wire + 成功 assistant = 第二轮精确前缀（设计 §3-1 wire prefix 不变量） */
  function expectedSecondPrefix(
    first: Array<{ role: string; content: string | null }> | undefined,
    assistant: string,
  ): Array<{ role: string; content: string | null }> {
    return [...wireContent(first), { role: 'assistant', content: assistant }];
  }

  function systemContent(
    messages: Array<{ role: string; content: string | null }> | undefined,
  ): string {
    return messages?.find((m) => m.role === 'system')?.content ?? '';
  }

  function okFetch() {
    return vi.fn().mockImplementation(() => {
      return Promise.resolve({
        ok: true,
        status: 200,
        headers: new Headers(),
        json: async () => ({
          choices: [{ message: { content: 'ok' } }],
          usage: { total_tokens: 10 },
        }),
        text: async () => '',
      });
    });
  }

  /** SSE 流式 fetch mock（同 agent-client.test.ts 的 mockStreamingFetch） */
  function mockStreamingFetch(chunks: string[]) {
    const encoder = new TextEncoder();
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
        controller.close();
      },
    });
    return vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      headers: new Headers(),
      body,
      text: async () => '',
    });
  }

  function storyStreamConfig(overrides: Partial<AgentConfig> = {}) {
    return makeAgentConfig({
      agentId: 'story',
      retryOnFail: false,
      streamCallbacks: { onChunk: vi.fn(), onComplete: vi.fn(), onError: vi.fn() },
      ...overrides,
    });
  }

  it('focused: 两个并行 Agent 使用不同 session（各自 delta，互不串状态）', async () => {
    globalThis.fetch = okFetch();
    const orch = new AgentOrchestrator({
      pipeline: makeSimplePipeline(['memory_recall', 'plot_pre_check']),
      context: makeContext(),
      agentConfigs: [
        makeAgentConfig({ agentId: 'memory_recall' }),
        makeAgentConfig({ agentId: 'plot_pre_check' }),
      ],
      endpoints: [makeEndpoint()],
      saveId: 'save_delta_parallel',
    });

    await orch.run();
    expect(activePromptSessionCount()).toBe(2); // 每 Agent 一条独立 session
    const mr1 = orch.getResults().get('memory_recall')!;
    const pp1 = orch.getResults().get('plot_pre_check')!;
    expect(systemContent(mr1.requestMessages)).not.toBe('');
    expect(systemContent(mr1.requestMessages)).not.toBe(systemContent(pp1.requestMessages));

    // 第二轮：各自走 delta 追加（revision 2），未重基线；A 的 transcript 不带 B 的内容
    await orch.run();
    const mr2 = orch.getResults().get('memory_recall')!;
    const pp2 = orch.getResults().get('plot_pre_check')!;
    expect(mr2.promptSessionRevision).toBe(2);
    expect(pp2.promptSessionRevision).toBe(2);
    expect(mr2.promptRebased).toBe(false);
    expect(wireContent(mr2.requestMessages).slice(0, 1)).toEqual(
      wireContent(mr1.requestMessages).slice(0, 1),
    );
    expect(systemContent(mr2.requestMessages)).toBe(systemContent(mr1.requestMessages));
  });

  it('focused: story 流式完成后推进一次（成功 complete → 下一轮 delta）', async () => {
    const stream = [
      `data: ${JSON.stringify({ choices: [{ delta: { content: '第一轮正文' }, finish_reason: null }] })}\n\n`,
      `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }] })}\n\n`,
      'data: [DONE]\n\n',
    ].join('');
    globalThis.fetch = mockStreamingFetch([stream]);

    const orch = new AgentOrchestrator({
      pipeline: makeSimplePipeline(['story']),
      context: makeContext(),
      agentConfigs: [storyStreamConfig()],
      endpoints: [makeEndpoint()],
      saveId: 'save_delta_stream_ok',
    });

    await orch.run();
    const r1 = orch.getResults().get('story')!;
    expect(r1.output).toBe('第一轮正文');
    expect(r1.promptSessionRevision).toBe(1);
    expect(activePromptSessionCount()).toBe(1);

    // 第二轮：session 已 complete → delta 追加（前缀 = 第一轮 + assistant），非重基线
    await orch.run();
    const r2 = orch.getResults().get('story')!;
    expect(r2.promptSessionRevision).toBe(2);
    expect(r2.promptRebased).toBe(false);
    const prefix = expectedSecondPrefix(r1.requestMessages, '第一轮正文');
    expect(wireContent(r2.requestMessages).slice(0, prefix.length)).toEqual(prefix);
  });

  it('focused: story 流式错误后不推进（invalidate → 下一轮重建基线）', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 500,
      headers: new Headers(),
      json: async () => ({}),
      text: async () => 'Server Error',
    });

    const orch = new AgentOrchestrator({
      pipeline: makeSimplePipeline(['story']),
      context: makeContext(),
      agentConfigs: [storyStreamConfig()],
      endpoints: [makeEndpoint()],
      saveId: 'save_delta_stream_fail',
    });

    await orch.run();
    const r1 = orch.getResults().get('story')!;
    expect(r1.error).toBeDefined();
    expect(activePromptSessionCount()).toBe(0); // 流错误 → session 已失效

    // 下一轮从当前权威状态重建基线（不是继续失败前的 delta 链）
    const okStream = [
      `data: ${JSON.stringify({ choices: [{ delta: { content: '重建正文' }, finish_reason: null }] })}\n\n`,
      `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }] })}\n\n`,
      'data: [DONE]\n\n',
    ].join('');
    globalThis.fetch = mockStreamingFetch([okStream]);
    await orch.run();
    const r2 = orch.getResults().get('story')!;
    expect(r2.error).toBeUndefined();
    expect(r2.promptRebased).toBe(true);
    expect(r2.promptSessionRevision).toBe(1);
    expect(activePromptSessionCount()).toBe(1);
  });

  it('focused: memory_recall embedding 不创建 session（原路径）', async () => {
    await saveMemory({
      id: 'MEM-DEBUG-USAGE',
      saveId: 'save_delta_embed',
      createdAt: 1,
      realTimestamp: 1,
      timeRange: { start: '001-01-01', end: '001-01-01' },
      content: '用于验证 embedding usage 进入调试历史的记忆。',
      hiddenLine: '',
      keywords: ['usage'],
      relatedCharacterIds: [],
      importance: 5,
      embedding: [0.1, 0.2, 0.3],
    });
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      headers: new Headers(),
      json: async () => ({
        data: [{ object: 'embedding', index: 0, embedding: [0.1, 0.2, 0.3] }],
        model: 'text-embedding-3-small',
        usage: { prompt_tokens: 8, total_tokens: 8 },
      }),
      text: async () => '',
    });

    const orch = new AgentOrchestrator({
      pipeline: makeSimplePipeline(['memory_recall']),
      context: makeContext(),
      agentConfigs: [
        makeAgentConfig({ agentId: 'memory_recall', model: 'text-embedding-3-small' }),
      ],
      endpoints: [makeEndpoint()],
      saveId: 'save_delta_embed',
      memoryRetrieval: {
        mode: 'embedding',
        embeddingEndpoint: makeEndpoint(),
        candidateCount: 20,
        resultCount: 20,
      },
    });

    await orch.run();
    const r = orch.getResults().get('memory_recall')!;
    expect(r.error).toBeUndefined();
    expect(activePromptSessionCount()).toBe(0);
    expect(r.promptSessionRevision).toBeUndefined();
    expect(r.tokensUsed).toBe(8);
    expect(r.promptTokens).toBe(8);
    expect(r.providerRounds).toEqual([
      expect.objectContaining({ round: 1, tokensUsed: 8, promptTokens: 8 }),
    ]);
    await deleteMemory('MEM-DEBUG-USAGE');
  });

  it('focused: Embedding 绑定失效时非致命本地兜底，不换源也不阻断下游', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    fetchSpy.mockClear();
    const orch = new AgentOrchestrator({
      pipeline: makeSimplePipeline(['memory_recall']),
      context: makeContext(),
      agentConfigs: [makeAgentConfig({ agentId: 'memory_recall' })],
      endpoints: [makeEndpoint()],
      saveId: 'save_delta_missing_embedding',
      memoryRetrieval: {
        mode: 'embedding',
        embeddingEndpoint: undefined,
        candidateCount: 20,
        resultCount: 20,
      },
    });

    await orch.run();
    const result = orch.getResults().get('memory_recall')!;
    expect(result.error).toBeUndefined();
    expect(result.output).toMatchObject({
      memories: [],
      retrievalDiagnostic: { type: 'binding_invalid' },
    });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('focused: toolsEnabled 不创建 session（原路径）', async () => {
    globalThis.fetch = okFetch();
    const orch = new AgentOrchestrator({
      pipeline: makeSimplePipeline(['vars_update']),
      context: makeContext(),
      agentConfigs: [makeAgentConfig({ agentId: 'vars_update', toolsEnabled: true })],
      endpoints: [makeEndpoint()],
      saveId: 'save_delta_tools',
    });

    await orch.run();
    const r = orch.getResults().get('vars_update')!;
    expect(r.error).toBeUndefined();
    expect(activePromptSessionCount()).toBe(0);
    expect(r.promptSessionRevision).toBeUndefined();
  });

  it('focused: regenerate 不污染下一次正常回合（先 invalidate，再走无状态完整请求）', async () => {
    globalThis.fetch = okFetch();
    const orch = new AgentOrchestrator({
      pipeline: makeSimplePipeline(['story']),
      context: makeContext(),
      agentConfigs: [makeAgentConfig({ agentId: 'story' })],
      endpoints: [makeEndpoint()],
      saveId: 'save_delta_regen',
    });

    await orch.run();
    expect(activePromptSessionCount()).toBe(1);

    const regen = await orch.regenerateAgent('story');
    expect(regen.output).toBe('ok');
    // regenerate：无状态完整请求，不建 session、不写 session
    expect(activePromptSessionCount()).toBe(0);
    expect(regen.promptSessionRevision).toBeUndefined();

    // 下一次正常回合：旧 session 已失效 → 从当前状态重建基线（不污染）
    await orch.run();
    const r2 = orch.getResults().get('story')!;
    expect(r2.promptRebased).toBe(true);
    expect(r2.promptSessionRevision).toBe(1);
    expect(activePromptSessionCount()).toBe(1);
  });

  it('focused: requestMessages 与 mock provider 实际收到的 messages 相同（wire messages）', async () => {
    const sent: Array<Array<{ role: string; content: string | null }>> = [];
    globalThis.fetch = vi.fn().mockImplementation((_url: string, init?: any) => {
      const body = JSON.parse(init?.body ?? '{}');
      sent.push((body.messages ?? []).map((m: any) => ({ role: m.role, content: m.content })));
      return Promise.resolve({
        ok: true,
        status: 200,
        headers: new Headers(),
        json: async () => ({
          choices: [{ message: { content: 'ok' } }],
          usage: { total_tokens: 10 },
        }),
        text: async () => '',
      });
    });
    const orch = new AgentOrchestrator({
      pipeline: makeSimplePipeline(['story']),
      context: makeContext(),
      agentConfigs: [makeAgentConfig({ agentId: 'story' })],
      endpoints: [makeEndpoint()],
      saveId: 'save_delta_wire',
    });

    await orch.run();
    const r1 = orch.getResults().get('story')!;
    expect(wireContent(r1.requestMessages)).toEqual(sent[0]);

    // 第二轮：仍是 wire 一致，且以第一轮 + assistant 为精确前缀
    await orch.run();
    const r2 = orch.getResults().get('story')!;
    const r2Wire = wireContent(r2.requestMessages);
    expect(r2Wire).toEqual(sent[1]);
    // 第二轮 wire = 第一轮完整请求 + assistant + 本轮 delta user；前 3 项以第一轮 + assistant 为精确前缀
    const prefix = expectedSecondPrefix(r1.requestMessages, 'ok');
    expect(r2Wire.slice(0, prefix.length)).toEqual(prefix);
  });

  it('provider 自动重试复用同一 prepared messages，不重复 prepare（不重基线）', async () => {
    let callCount = 0;
    globalThis.fetch = vi.fn().mockImplementation(() => {
      callCount++;
      if (callCount === 1) {
        return Promise.resolve({
          ok: false,
          status: 503,
          headers: new Headers(),
          json: async () => ({}),
          text: async () => 'Service Unavailable',
        });
      }
      return Promise.resolve({
        ok: true,
        status: 200,
        headers: new Headers(),
        json: async () => ({
          choices: [{ message: { content: 'ok' } }],
          usage: { total_tokens: 10 },
        }),
        text: async () => '',
      });
    });

    const orch = new AgentOrchestrator({
      pipeline: makeSimplePipeline(['story']),
      context: makeContext(),
      agentConfigs: [makeAgentConfig({ agentId: 'story', retryOnFail: true })],
      endpoints: [makeEndpoint()],
      saveId: 'save_delta_retry',
    });

    await orch.run();
    const r1 = orch.getResults().get('story')!;
    expect(r1.error).toBeUndefined();
    expect(callCount).toBe(2); // 失败 1 次 + 重试 1 次（同一 prepared messages）
    expect(r1.promptSessionRevision).toBe(1);

    // 第二轮仍是 delta：retry 没有触发重基线 / 重复 prepare
    await orch.run();
    const r2 = orch.getResults().get('story')!;
    expect(r2.promptSessionRevision).toBe(2);
    expect(r2.promptRebased).toBe(false);
  });
});

// ═══════════════════════════════════════════════════════════
// 正文 AI 预填充（DeepSeek beta 前缀续写，story 预设 settings.prefill）
// ═══════════════════════════════════════════════════════════

describe('AgentOrchestrator — 正文预填充（settings.prefill）', () => {
  function okFetch() {
    return vi.fn().mockImplementation(() =>
      Promise.resolve({
        ok: true,
        status: 200,
        headers: new Headers(),
        json: async () => ({
          choices: [{ message: { content: 'ok' } }],
          usage: { total_tokens: 10 },
        }),
        text: async () => '',
      }),
    );
  }

  type Wire = {
    role: string;
    content: string | null;
    prefix?: unknown;
    reasoning_content?: unknown;
  };

  /**
   * 🆕 预填充素材 = 预设末尾那条「启用且 role=assistant」的条目；`settings.prefill.enabled`
   * 控制是否启用，`field` 决定进 content 还是 reasoning_content。
   */
  function makePrefillPreset(content: string, opts: { enabled?: boolean; field?: string } = {}) {
    const { enabled = true, field } = opts;
    return {
      id: 'pf',
      name: 'PF',
      fixedSystem: 'SYSTEM',
      fixedExamples: '',
      settings: {
        prompts: [
          {
            name: 'main',
            content: 'SYS {{NARRATIVE}}',
            role: 'system',
            enabled: true,
            injection_order: 0,
          },
          { name: 'prefill', content, role: 'assistant', enabled: true, injection_order: 10 },
        ],
        prefill: { enabled, ...(field ? { field } : {}) },
      },
    } as unknown as import('../../../src/core/types/types').AgentPreset;
  }

  function buildOrch(
    preset: import('../../../src/core/types/types').AgentPreset,
    endpoint = makeEndpoint(),
  ) {
    return new AgentOrchestrator({
      pipeline: makeSimplePipeline(['story']),
      context: makeContext(),
      agentConfigs: [makeAgentConfig({ agentId: 'story', presetId: 'pf' })],
      endpoints: [endpoint],
      presets: [preset],
      saveId: `save_prefill_${Math.random().toString(36).slice(2)}`,
    });
  }

  it('默认 field=content：末尾追加 assistant 前缀（content=条目文字），且不进 system', async () => {
    globalThis.fetch = okFetch();
    const orch = buildOrch(makePrefillPreset('元指令模式开始：'));

    await orch.run();
    const wire = (orch.getResults().get('story')!.requestMessages ?? []) as Wire[];

    const last = wire[wire.length - 1]!;
    expect(last.role).toBe('assistant');
    expect(last.content).toBe('元指令模式开始：');
    expect(last.prefix).toBe(true);
    expect(last.reasoning_content).toBeUndefined();
    // 前缀之前必须是 user（不能落在 system 之后 / 中间）
    expect(wire[wire.length - 2]?.role).toBe('user');
    // 预填充素材**不并进 system**（否则同一段文字出现两次）
    const sys = wire.find((m) => m.role === 'system')!;
    expect(sys.content ?? '').not.toContain('元指令模式开始：');
  });

  it('field=reasoning_content：content 留空、条目文字进 reasoning_content', async () => {
    globalThis.fetch = okFetch();
    const orch = buildOrch(makePrefillPreset('思考过程：', { field: 'reasoning_content' }));

    await orch.run();
    const wire = (orch.getResults().get('story')!.requestMessages ?? []) as Wire[];
    const last = wire[wire.length - 1]!;
    expect(last.role).toBe('assistant');
    expect(last.content).toBe('');
    expect(last.prefix).toBe(true);
    expect(last.reasoning_content).toBe('思考过程：');
  });

  it('未开启 / 条目内容空白：不追加前缀', async () => {
    globalThis.fetch = okFetch();
    const offOrch = buildOrch(makePrefillPreset('思考过程：', { enabled: false }));
    await offOrch.run();
    const offWire = (offOrch.getResults().get('story')!.requestMessages ?? []) as Wire[];
    expect(offWire.every((m) => m.role !== 'assistant')).toBe(true);

    globalThis.fetch = okFetch();
    const blankOrch = buildOrch(makePrefillPreset('   \n '));
    await blankOrch.run();
    const blankWire = (blankOrch.getResults().get('story')!.requestMessages ?? []) as Wire[];
    expect(blankWire.every((m) => m.role !== 'assistant')).toBe(true);
  });

  it('非 openai-chat 协议端点：不追加前缀', async () => {
    globalThis.fetch = okFetch();
    const orch = buildOrch(
      makePrefillPreset('元指令模式开始：'),
      makeEndpoint({ protocol: 'gemini' }),
    );

    await orch.run();
    const wire = (orch.getResults().get('story')!.requestMessages ?? []) as Wire[];
    expect(wire.every((m) => m.role !== 'assistant')).toBe(true);
  });

  it('第二轮 delta：前缀随本轮 user 一起追加，每轮都以 assistant 前缀收尾', async () => {
    globalThis.fetch = okFetch();
    const orch = buildOrch(makePrefillPreset('元指令模式开始：'));

    await orch.run();
    const first = (orch.getResults().get('story')!.requestMessages ?? []) as Wire[];
    await orch.run();
    const second = (orch.getResults().get('story')!.requestMessages ?? []) as Wire[];

    expect(second.length).toBeGreaterThan(first.length);
    for (const wire of [first, second]) {
      expect(wire[wire.length - 1]).toMatchObject({
        role: 'assistant',
        content: '元指令模式开始：',
        prefix: true,
      });
    }
  });
});

// ========== Story 上下文新模式（v2）==========

describe('AgentOrchestrator — Story 上下文新模式（v2）', () => {
  it('selector uses its independent endpoint/model, exposes only catalogues and records actual wire messages', async () => {
    const fetchMock = mockFetch('{"keep":[],"extra":[]}');
    globalThis.fetch = fetchMock;
    const onAgentComplete = vi.fn();
    const onLore = vi.fn();
    const orch = new AgentOrchestrator(
      {
        pipeline: makeSimplePipeline(['story']),
        context: makeContext(),
        agentConfigs: [
          makeAgentConfig({ agentId: 'story' }),
          makeAgentConfig({
            agentId: 'lore_select',
            apiEndpointId: 'selector_ep',
            model: 'selector-model',
            systemPrompt: 'custom selector instruction',
            template: 'catalog={{LORE_CATALOG}}',
          }),
        ],
        endpoints: [
          makeEndpoint(),
          makeEndpoint({ id: 'selector_ep', defaultModel: 'selector-model' }),
        ],
        saveId: 'selector-save',
        worldBooks: [
          {
            id: 'sample',
            name: 'sample',
            partition: 'world_setting',
            entries: [
              {
                uid: 'fated:world_setting/candidate',
                name: 'candidate',
                content: 'secret lore body',
                enabled: true,
                order: 1,
                position: 0,
                key: [],
                keysecondary: [],
                selectiveLogic: 0,
                extra: {
                  lore: { audiences: ['story', 'lore_select'], section: 'turn' },
                },
              },
            ],
          },
        ],
        storyContext: { windowTurns: 1, segments: [], archives: [], onLore },
      },
      { onAgentComplete },
    );
    expect((await orch.run()).status).toBe('completed');
    const recorded = onAgentComplete.mock.calls
      .map((call) => call[0])
      .find((result) => result.agentId === 'lore_select');
    expect(recorded.requestMessages[0].content).toContain('custom selector instruction');
    expect(recorded.requestMessages[1].content).toContain('catalog=');
    expect(JSON.stringify(recorded.requestMessages)).not.toContain('secret lore body');
    expect(onLore).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'ok', selectedKeys: [] }),
    );
    expect(
      orch
        .getResults()
        .get('story')
        ?.requestMessages?.map((m) => m.content)
        .join('\n'),
    ).not.toContain('secret lore body');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(activePromptSessionCount()).toBe(0);
  });

  it('context overflow including effective output reserve stops the Story network request', async () => {
    globalThis.fetch = mockFetch('must not send');
    const onAssembled = vi.fn();
    const orch = new AgentOrchestrator({
      pipeline: makeSimplePipeline(['story']),
      context: makeContext(),
      agentConfigs: [makeAgentConfig({ agentId: 'story', maxTokens: 100 })],
      endpoints: [makeEndpoint({ contextWindowTokens: 100, bodyOverrides: { max_tokens: 1000 } })],
      saveId: 'overflow',
      storyContext: { windowTurns: 1, segments: [], archives: [], onAssembled },
    });
    expect((await orch.run()).status).toBe('failed');
    expect(orch.getResults().get('story')?.error).toContain('上下文超限');
    expect(onAssembled).toHaveBeenCalledWith(
      expect.objectContaining({
        outputReservedTokens: 1000,
        budgetCategories: expect.objectContaining({
          outputReserve: { chars: 0, estimatedTokens: 1000 },
        }),
      }),
    );
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });
  it('给了 storyContext 时 Story 走分区组装器、不建 Delta 会话，诊断经回调回传', async () => {
    globalThis.fetch = mockFetch('新模式正文');
    const onAssembled = vi.fn();
    const orch = new AgentOrchestrator({
      pipeline: makeSimplePipeline(['story']),
      context: makeContext({
        userInput: '推门进去',
        history: [
          { id: 'u1', role: 'user', content: '走进酒馆', timestamp: 1 },
          { id: 'a1', role: 'assistant', content: '酒馆里人声鼎沸。', timestamp: 2 },
        ],
      }),
      agentConfigs: [makeAgentConfig({ agentId: 'story' })],
      endpoints: [makeEndpoint()],
      saveId: 'save_v2',
      storyContext: {
        windowTurns: 4,
        segments: [],
        archives: [],
        onAssembled,
      },
    });

    const run = await orch.run();
    expect(run.status).toBe('completed');
    const story = orch.getResults().get('story')!;
    expect(story.error).toBeUndefined();
    expect(activePromptSessionCount()).toBe(0);

    const roles = (story.requestMessages ?? []).map((m) => m.role);
    // 前导 system → 窗口内 user/assistant → 末尾 user（本轮输入）
    expect(roles.slice(-3)).toEqual(['user', 'assistant', 'user']);
    expect(roles.lastIndexOf('system')).toBeLessThan(roles.indexOf('user'));
    const sent = story.requestMessages!;
    expect(sent[sent.length - 1].content).toContain('推门进去');
    expect(onAssembled).toHaveBeenCalledWith(expect.objectContaining({ windowTurnKeys: ['u1'] }));
  });

  describe('新模式召回（memory_recall 在 v2 回合）', () => {
    const history = [
      { id: 'u1', role: 'user' as const, content: '借匕首', timestamp: 1 },
      {
        id: 'a1',
        role: 'assistant' as const,
        content: '铁匠把匕首借给你，说好三天后归还。',
        timestamp: 2,
      },
      { id: 'u2', role: 'user' as const, content: '赶路', timestamp: 3 },
      { id: 'a2', role: 'assistant' as const, content: '你走进森林。', timestamp: 4 },
    ];
    const segment = {
      id: 'seg1',
      saveId: 'save_v2',
      ...storyTurnSource(collectCompleteStoryTurns(history)[0]),
      order: 0,
      content: '答应三天后归还匕首',
      eventName: '借匕首',
      createdAt: 1,
    };
    const recallPipeline: Pipeline = {
      timeout: 30000,
      retryOnFail: false,
      requiredAgents: ['story'],
      stages: [
        { agents: ['memory_recall'], waitFor: [] },
        { agents: ['story'], waitFor: ['memory_recall'] },
      ],
    };
    function chatResponse(content: string) {
      const cached = content ? 1 : 0;
      return {
        ok: true,
        status: 200,
        headers: new Headers(),
        json: async () => ({
          choices: [{ message: { content } }],
          usage: {
            total_tokens: 5,
            prompt_tokens: 3,
            completion_tokens: 2,
            prompt_tokens_details: { cached_tokens: cached },
            prompt_cache_miss_tokens: 3 - cached,
          },
        }),
        text: async () => JSON.stringify({ choices: [{ message: { content } }] }),
      };
    }
    async function runRecall(opts: {
      responses: Array<string | Error>;
      segments?: (typeof segment)[];
      history?: typeof history;
      mode?: 'llm' | 'embedding';
      userInput?: string;
      signal?: AbortSignal;
      window?: number;
      recallMaxTokens?: number;
      storyMaxTokens?: number;
      endpointOverrides?: Partial<ApiEndpoint>;
    }) {
      const fetchMock = vi.fn();
      for (const r of opts.responses) {
        if (r instanceof Error) fetchMock.mockRejectedValueOnce(r);
        else fetchMock.mockResolvedValueOnce(chatResponse(r));
      }
      globalThis.fetch = fetchMock;
      const onRecall = vi.fn();
      const { STORY_RECALL_SYSTEM_PROMPT, STORY_RECALL_TEMPLATE } =
        await import('../../../src/core/memory/story-recall');
      const orch = new AgentOrchestrator({
        pipeline: recallPipeline,
        context: makeContext({
          userInput: opts.userInput ?? '继续',
          history: opts.history ?? history,
        }),
        agentConfigs: [
          makeAgentConfig({
            agentId: 'memory_recall',
            ...(opts.recallMaxTokens !== undefined
              ? { maxTokens: opts.recallMaxTokens }
              : opts.window
                ? { maxTokens: 1024 }
                : {}),
            systemPrompt: STORY_RECALL_SYSTEM_PROMPT,
            template: STORY_RECALL_TEMPLATE,
            abortSignal: opts.signal,
            maxRetries: 0,
          }),
          makeAgentConfig({
            agentId: 'story',
            ...(opts.storyMaxTokens !== undefined ? { maxTokens: opts.storyMaxTokens } : {}),
          }),
        ],
        endpoints: [
          makeEndpoint({
            ...(opts.window ? { contextWindowTokens: opts.window } : {}),
            ...(opts.endpointOverrides ?? {}),
          }),
        ],
        saveId: 'save_v2',
        memoryRetrieval: { mode: opts.mode ?? 'llm', candidateCount: 20, resultCount: 5 },
        storyContext: {
          windowTurns: 1,
          segments: opts.segments ?? [segment],
          archives: [],
          recall: { rawMode: 'turn', onRecall },
        },
      });
      const run = await orch.run();
      return { run, orch, onRecall, fetchMock };
    }

    it.each([800, 2000])('review-召回请求输入与实际输出上限不能超过窗口 %i', async (repeat) => {
      const { fetchMock } = await runRecall({
        window: 2048,
        responses: ['<json>{"memories":[]}</json>', '正文'],
        userInput: '继续'.repeat(repeat),
      });
      for (const call of fetchMock.mock.calls) {
        const req = JSON.parse(call[1].body);
        if (!req.messages[0]?.content?.includes('记忆召回系统')) continue;
        const estimate = Math.ceil(
          req.messages.reduce((sum: number, m: { content: string }) => sum + m.content.length, 0) /
            1.5,
        );
        expect(estimate + req.max_tokens).toBeLessThanOrEqual(2048);
      }
    });

    it('固定提示词加实际输出上限超窗时跳过召回 LLM、记录明确诊断并走本地回退完成 Story', async () => {
      const { run, orch, onRecall, fetchMock } = await runRecall({
        window: 2048,
        recallMaxTokens: 1024,
        storyMaxTokens: 256,
        responses: ['正文'],
        userInput: `核对借匕首的归还期限。${'补充说明'.repeat(420)}`,
      });
      expect(run.status).toBe('completed');
      const recallCalls = fetchMock.mock.calls.filter((call) =>
        JSON.parse(call[1].body).messages[0]?.content?.includes('记忆召回系统'),
      );
      expect(recallCalls).toHaveLength(0);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(orch.getResults().get('memory_recall')!.output).toContain('三天后归还匕首');
      expect(
        orch
          .getResults()
          .get('story')!
          .requestMessages!.map((m) => m.content)
          .join('\n'),
      ).toContain('三天后归还匕首');
      expect(onRecall).toHaveBeenCalledWith(
        expect.objectContaining({
          status: 'ok',
          notices: expect.arrayContaining([
            expect.stringMatching(/超出上下文窗口.*已跳过模型调用.*补取 1 条/),
          ]),
          filter: expect.objectContaining({
            actualInputEstimatedTokens: expect.any(Number),
          }),
        }),
      );
    });

    it('按实际外发 bodyOverrides.max_tokens 预留，避免配置值小于实际输出上限导致超窗', async () => {
      const { onRecall, fetchMock } = await runRecall({
        window: 2048,
        recallMaxTokens: 256,
        storyMaxTokens: 128,
        endpointOverrides: { bodyOverrides: { max_tokens: 1800 } },
        responses: ['正文'],
        userInput: '借匕首什么时候归还',
      });
      const recallCalls = fetchMock.mock.calls.filter((call) =>
        JSON.parse(call[1].body).messages[0]?.content?.includes('记忆召回系统'),
      );
      expect(recallCalls).toHaveLength(0);
      expect(onRecall).toHaveBeenCalledWith(
        expect.objectContaining({
          notices: expect.arrayContaining([expect.stringContaining('输出上限 1800 > 窗口 2048')]),
        }),
      );
    });

    it('格式重试整包超窗且无法继续收紧时跳过重试，不发超窗请求并回退本地补取', async () => {
      // 先测得首轮实际输入估算，构造「首轮刚好入窗、追加格式重试提示后超窗」的精确边界窗口
      const probe = await runRecall({
        responses: ['<json>{"memories":[]}</json>', '正文'],
        userInput: '匕首的归还期限是什么？',
      });
      const probeRecallReq = JSON.parse(probe.fetchMock.mock.calls[0][1].body);
      const baseEstimate = Math.ceil(
        probeRecallReq.messages.reduce(
          (sum: number, m: { content: string }) => sum + m.content.length,
          0,
        ) / 1.5,
      );
      const tightWindow = baseEstimate + 512 + 10;

      const { run, orch, onRecall, fetchMock } = await runRecall({
        window: tightWindow,
        recallMaxTokens: 512,
        storyMaxTokens: 128,
        responses: ['这不是JSON', '正文'],
        userInput: '匕首的归还期限是什么？',
      });
      expect(run.status).toBe('completed');
      const recallCalls = fetchMock.mock.calls.filter((call) =>
        JSON.parse(call[1].body).messages[0]?.content?.includes('记忆召回系统'),
      );
      // 仅发送首次请求，跳过会超窗的格式重试
      expect(recallCalls).toHaveLength(1);
      for (const call of recallCalls) {
        const req = JSON.parse(call[1].body);
        const estimate = Math.ceil(
          req.messages.reduce((sum: number, m: { content: string }) => sum + m.content.length, 0) /
            1.5,
        );
        expect(estimate + req.max_tokens).toBeLessThanOrEqual(tightWindow);
      }
      expect(orch.getResults().get('memory_recall')!.output).toContain('三天后归还匕首');
      const report = onRecall.mock.calls[0][0];
      expect(report.status).toBe('ok');
      expect(report.notices).toEqual(
        expect.arrayContaining([
          expect.stringMatching(/格式重试请求超出上下文窗口.*已跳过重试.*补取 1 条/),
        ]),
      );
      expect(report.notices.some((n: string) => n.includes('进行一次格式重试'))).toBe(false);
    });

    it('格式重试超窗但收紧候选后可入窗时，按收紧后的整包重试并满足窗口约束', async () => {
      const manyHistory = [
        { id: 'u1', role: 'user' as const, content: '借匕首', timestamp: 1 },
        {
          id: 'a1',
          role: 'assistant' as const,
          content: '铁匠把匕首借给你，说好三天后归还。',
          timestamp: 2,
        },
        ...Array.from({ length: 12 }, (_, i) => [
          {
            id: `u${i + 2}`,
            role: 'user' as const,
            content: `巡街第${i + 1}次`,
            timestamp: i * 2 + 3,
          },
          {
            id: `a${i + 2}`,
            role: 'assistant' as const,
            content: `你在集市走了第${i + 1}圈，沿路记录了许多琐碎见闻与路人闲谈。`,
            timestamp: i * 2 + 4,
          },
        ]).flat(),
        { id: 'u99', role: 'user' as const, content: '赶路', timestamp: 99 },
        { id: 'a99', role: 'assistant' as const, content: '你走进森林。', timestamp: 100 },
      ];
      const turns = collectCompleteStoryTurns(manyHistory);
      const manySegments = turns.slice(0, -1).map((t, idx) => ({
        id: `seg-${idx + 1}`,
        saveId: 'save_v2',
        ...storyTurnSource(t),
        order: 0,
        content:
          idx === 0
            ? '答应三天后归还匕首'
            : `第${idx + 1}次集市闲逛记录：在南区摊位间来回巡视、记录天气与行商往来琐事若干字。`,
        eventName: idx === 0 ? '借匕首' : `巡街${idx}`,
        createdAt: idx + 1,
      }));

      // 先在不限窗情况下测量含多条候选的完整长度，选一个首轮刚好贴窗、重试需收紧候选的窗口
      const probe = await runRecall({
        history: manyHistory,
        segments: manySegments,
        responses: ['<json>{"memories":[]}</json>', '正文'],
        userInput: '匕首的归还期限是什么？',
      });
      const probeReq = JSON.parse(probe.fetchMock.mock.calls[0][1].body);
      const fullEstimate = Math.ceil(
        probeReq.messages.reduce(
          (sum: number, m: { content: string }) => sum + m.content.length,
          0,
        ) / 1.5,
      );
      // 令首轮恰好贴近预算上限（迫使重排筛选），重试追加提示后必须再次收紧候选才能入窗
      const tightWindow = fullEstimate + 512 - 120;

      const { run, orch, onRecall, fetchMock } = await runRecall({
        history: manyHistory,
        segments: manySegments,
        window: tightWindow,
        recallMaxTokens: 512,
        storyMaxTokens: 128,
        responses: ['格式坏了', '<json>{"memories":[{"id":"S1","reason":"期限"}]}</json>', '正文'],
        userInput: '匕首的归还期限是什么？',
      });
      expect(run.status).toBe('completed');
      const recallCalls = fetchMock.mock.calls.filter((call) =>
        JSON.parse(call[1].body).messages[0]?.content?.includes('记忆召回系统'),
      );
      expect(recallCalls).toHaveLength(2);
      const firstRecallReq = JSON.parse(recallCalls[0][1].body);
      const retryRecallReq = JSON.parse(recallCalls[1][1].body);
      const countCandidateRefs = (req: { messages: Array<{ content: string }> }) =>
        (req.messages[0].content.match(/\[S\d+\]/g) ?? []).length;
      expect(countCandidateRefs(retryRecallReq)).toBeLessThan(countCandidateRefs(firstRecallReq));
      for (const call of recallCalls) {
        const req = JSON.parse(call[1].body);
        const estimate = Math.ceil(
          req.messages.reduce((sum: number, m: { content: string }) => sum + m.content.length, 0) /
            1.5,
        );
        expect(estimate + req.max_tokens).toBeLessThanOrEqual(tightWindow);
      }
      expect(orch.getResults().get('memory_recall')!.output).toContain('三天后归还匕首');
      expect(onRecall).toHaveBeenCalledWith(
        expect.objectContaining({
          status: 'ok',
          notices: expect.arrayContaining([expect.stringContaining('进行一次格式重试')]),
        }),
      );
    });

    it('LLM 模式：按编号挑候选，展开成摘要 + 原文，进前置资料与 Story 第 5 区', async () => {
      const { run, orch, onRecall, fetchMock } = await runRecall({
        responses: ['<json>{"memories":[{"id":"S1","reason":"归还期限"}]}</json>', '正文'],
      });
      expect(run.status).toBe('completed');
      expect(fetchMock).toHaveBeenCalledTimes(2);
      const recall = orch.getResults().get('memory_recall')!;
      expect(recall.error).toBeUndefined();
      const recallPrompt = (recall.requestMessages ?? []).map((m) => m.content).join('\n');
      expect(recallPrompt).toContain('[S1] 第1回合【借匕首】答应三天后归还匕首');
      expect(recall.output).toContain(
        '〔第1回合〕原文：\n玩家：借匕首\n正文：铁匠把匕首借给你，说好三天后归还。',
      );

      const story = orch.getResults().get('story')!;
      const lastUser = story.requestMessages![story.requestMessages!.length - 1].content;
      expect(lastUser).toContain('<相关回忆>');
      expect(lastUser).toContain('说好三天后归还');
      expect(onRecall).toHaveBeenCalledWith(
        expect.objectContaining({
          mode: 'llm',
          status: 'ok',
          candidateCount: 1,
          expansion: expect.objectContaining({ selectedRefs: ['S1'], rawTurnKeys: ['u1'] }),
        }),
      );
      expect(activePromptSessionCount()).toBe(0);
    });

    it('格式重试仍失败且无查询匹配 → Story 照常生成，保留失败诊断', async () => {
      const { run, orch, onRecall, fetchMock } = await runRecall({
        responses: ['我觉得都不相关', '仍然不是JSON', '正文'],
      });
      expect(run.status).toBe('completed');
      expect(fetchMock).toHaveBeenCalledTimes(3);
      const recall = orch.getResults().get('memory_recall')!;
      expect(recall.error).toBeUndefined();
      expect(recall.output).toBe('');
      expect(onRecall).toHaveBeenCalledWith(
        expect.objectContaining({ status: 'failed', error: '召回输出无法解析' }),
      );
      const story = orch.getResults().get('story')!;
      expect(story.requestMessages!.map((m) => m.content).join('\n')).not.toContain('<相关回忆>');
    });

    it('空响应重试成功，累计两次请求用量并保留首次空响应诊断', async () => {
      const { run, orch, onRecall, fetchMock } = await runRecall({
        responses: ['', '{"memories":[{"id":"S1"}]}', '正文'],
      });
      expect(run.status).toBe('completed');
      expect(fetchMock).toHaveBeenCalledTimes(3);
      const recall = orch.getResults().get('memory_recall')!;
      expect(recall.output).toContain('三天后归还匕首');
      expect(recall.tokensUsed).toBe(10);
      expect(recall.promptTokens).toBe(6);
      expect(recall.completionTokens).toBe(4);
      expect(recall.cacheHitTokens).toBe(1);
      expect(recall.cacheMissTokens).toBe(5);
      expect(recall.cacheHit).toBe(true);
      expect(recall.providerRounds).toHaveLength(2);
      expect(recall.providerRounds![0].error).toBe('召回返回空响应');
      expect(recall.requestMessages![recall.requestMessages!.length - 1].content).toContain(
        '上次没有返回有效的召回编号',
      );
      expect(onRecall).toHaveBeenCalledWith(
        expect.objectContaining({ status: 'ok', notices: [expect.stringContaining('空响应')] }),
      );
    });

    it('两次格式失败后仅补取与当前问题匹配的记忆，失败原因保留在降级诊断', async () => {
      const { run, orch, onRecall, fetchMock } = await runRecall({
        responses: ['', 'invalid', '正文'],
        userInput: '匕首的归还期限是什么？',
      });
      expect(run.status).toBe('completed');
      expect(fetchMock).toHaveBeenCalledTimes(3);
      expect(orch.getResults().get('memory_recall')!.output).toContain('三天后归还匕首');
      expect(
        orch
          .getResults()
          .get('story')!
          .requestMessages!.map((m) => m.content)
          .join('\n'),
      ).toContain('三天后归还匕首');
      expect(onRecall).toHaveBeenCalledWith(
        expect.objectContaining({
          status: 'ok',
          notices: expect.arrayContaining([expect.stringContaining('按当前问题相关性补取 1 条')]),
        }),
      );
    });

    it('合法空数组不重试、不触发补取', async () => {
      const { run, orch, onRecall, fetchMock } = await runRecall({
        responses: ['{"memories":[]}', '正文'],
        userInput: '匕首期限',
      });
      expect(run.status).toBe('completed');
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(orch.getResults().get('memory_recall')!.output).toBe('');
      expect(onRecall).toHaveBeenCalledWith(expect.objectContaining({ status: 'ok', notices: [] }));
    });

    it('网络失败沿用客户端重试设置，并通过查询补取保留明确的合同问题', async () => {
      const { run, orch, onRecall, fetchMock } = await runRecall({
        responses: [new Error('network unavailable'), '正文'],
        userInput: '核对归还匕首的期限',
      });
      expect(run.status).toBe('completed');
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(orch.getResults().get('memory_recall')!.output).toContain('三天后归还匕首');
      expect(onRecall).toHaveBeenCalledWith(
        expect.objectContaining({
          notices: expect.arrayContaining([expect.stringContaining('network unavailable')]),
        }),
      );
    });

    it('没有候选 → 不发召回请求', async () => {
      const { run, onRecall, fetchMock } = await runRecall({ responses: ['正文'], segments: [] });
      expect(run.status).toBe('completed');
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(onRecall).toHaveBeenCalledWith(
        expect.objectContaining({ status: 'empty', candidateCount: 0 }),
      );
    });

    it('Embedding 模式未绑定源 → 按时间先后兜底并记降级说明，不调 LLM', async () => {
      const { run, orch, onRecall, fetchMock } = await runRecall({
        responses: ['正文'],
        mode: 'embedding',
      });
      expect(run.status).toBe('completed');
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(orch.getResults().get('memory_recall')!.output).toContain('【回合摘要】第1回合');
      expect(onRecall).toHaveBeenCalledWith(
        expect.objectContaining({
          mode: 'embedding',
          status: 'ok',
          notices: ['Embedding 召回绑定源无效，已按时间先后兜底'],
        }),
      );
    });
  });

  it('v2 管线：召回先跑，剧情前置检查显式等召回，Story 等两者', async () => {
    const { STORY_CONTEXT_V2_PIPELINE } = await import('../../../src/core/types/types');
    expect(STORY_CONTEXT_V2_PIPELINE.stages.slice(0, 3)).toEqual([
      { agents: ['memory_recall'], waitFor: [] },
      { agents: ['plot_pre_check'], waitFor: ['memory_recall'] },
      { agents: ['story'], waitFor: ['memory_recall', 'plot_pre_check'] },
    ]);
  });

  it('组装失败（N 非法）时 Story 报错，不回落旧组装', async () => {
    globalThis.fetch = mockFetch('不该被请求');
    const orch = new AgentOrchestrator({
      pipeline: makeSimplePipeline(['story']),
      context: makeContext(),
      agentConfigs: [makeAgentConfig({ agentId: 'story' })],
      endpoints: [makeEndpoint()],
      saveId: 'save_v2',
      storyContext: { windowTurns: 0, segments: [], archives: [] },
    });

    const run = await orch.run();
    expect(run.status).toBe('failed');
    expect(orch.getResults().get('story')!.error).toContain('Story 上下文新模式组装失败');
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });
});

describe('CTX-04: callAgenticAgent 统一遵守 allowedToolIds 白名单语义', () => {
  it('undefined 允许默认全部工具、[] 禁用全部工具、显式白名单同时约束注册与执行', async () => {
    const captureBodies = (responses: Array<Record<string, unknown>>) => {
      const bodies: Array<Record<string, unknown>> = [];
      let idx = 0;
      const fetchMock = vi.fn().mockImplementation(async (_url: string, init?: RequestInit) => {
        bodies.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>);
        const payload = responses[Math.min(idx++, responses.length - 1)];
        return {
          ok: true,
          status: 200,
          headers: new Headers(),
          json: async () => payload,
          text: async () => JSON.stringify(payload),
        };
      });
      return { bodies, fetchMock };
    };

    const runVarsUpdate = async (
      allowedToolIds: string[] | undefined,
      responses: Array<Record<string, unknown>>,
    ) => {
      const { bodies, fetchMock } = captureBodies(responses);
      const toolEvents: Array<{ name: string; result: unknown }> = [];
      globalThis.fetch = fetchMock;
      const orch = new AgentOrchestrator(
        {
          pipeline: makeSimplePipeline(['vars_update']),
          context: makeContext({
            characters: [
              {
                id: 'c1',
                saveId: 'test',
                name: '林远',
                type: 'player',
                hp: 100,
                maxHp: 100,
                mp: 50,
                maxMp: 50,
                sp: 50,
                maxSp: 50,
                money: 0,
                location: '青石镇',
                inventory: [{ name: '银叶草', quantity: 5 }],
                skills: [],
                statusEffects: [],
              } as any,
            ],
          }),
          agentConfigs: [
            makeAgentConfig({
              agentId: 'vars_update',
              toolsEnabled: true,
              allowedToolIds,
            }),
          ],
          endpoints: [makeEndpoint()],
          saveId: 'test',
        },
        {
          onToolCall: (_agentId, name, _args, result) => {
            toolEvents.push({ name, result });
          },
        },
      );
      const run = await orch.run();
      return { run, bodies, toolEvents, result: orch.getResults().get('vars_update') };
    };

    // 1) allowedToolIds === undefined → 允许 vars_update 默认白名单全部工具
    const defaultCase = await runVarsUpdate(undefined, [
      { choices: [{ message: { content: '<json>{}</json>' } }], usage: { total_tokens: 10 } },
    ]);
    expect(defaultCase.run.status).toBe('completed');
    const defaultToolNames = (
      (defaultCase.bodies[0].tools as Array<{ function: { name: string } }>) ?? []
    ).map((t) => t.function.name);
    expect(defaultToolNames).toEqual(['get_character', 'get_inventory']);

    // 2) allowedToolIds === [] → 显式禁用全部工具，走普通无工具路径
    const emptyCase = await runVarsUpdate(
      [],
      [{ choices: [{ message: { content: '<json>{}</json>' } }], usage: { total_tokens: 10 } }],
    );
    expect(emptyCase.run.status).toBe('completed');
    expect(emptyCase.bodies[0].tools).toBeUndefined();

    // 3) allowedToolIds === ['get_inventory'] → 注册仅含 get_inventory，且执行期拦截越权调用 get_character
    const restrictedCase = await runVarsUpdate(
      ['get_inventory'],
      [
        {
          choices: [
            {
              message: {
                content: '',
                tool_calls: [
                  {
                    id: 'tc-disallowed',
                    type: 'function',
                    function: { name: 'get_character', arguments: '{"characterId":"林远"}' },
                  },
                  {
                    id: 'tc-allowed',
                    type: 'function',
                    function: { name: 'get_inventory', arguments: '{"characterId":"林远"}' },
                  },
                ],
              },
            },
          ],
          usage: { total_tokens: 20 },
        },
        { choices: [{ message: { content: '<json>{}</json>' } }], usage: { total_tokens: 15 } },
      ],
    );
    expect(restrictedCase.run.status).toBe('completed');
    const restrictedToolNames = (
      (restrictedCase.bodies[0].tools as Array<{ function: { name: string } }>) ?? []
    ).map((t) => t.function.name);
    expect(restrictedToolNames).toEqual(['get_inventory']);

    const blockedEvent = restrictedCase.toolEvents.find((e) => e.name === 'get_character');
    expect((blockedEvent?.result as { error?: string } | undefined)?.error).toContain('允许白名单');
    const allowedEvent = restrictedCase.toolEvents.find((e) => e.name === 'get_inventory');
    expect(allowedEvent?.result).toMatchObject({
      characterName: '林远',
      itemCount: 1,
    });
  });
});
