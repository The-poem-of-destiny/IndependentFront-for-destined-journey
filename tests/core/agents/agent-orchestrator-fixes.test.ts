/**
 * agent-orchestrator-fixes.test.ts — P1-11 / P2-23 / P2-33 / P2-36 回归测试
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AgentOrchestrator } from '../../../src/core/agents/agent-orchestrator';
import type {
  AgentConfig,
  AgentContext,
  ApiEndpoint,
  Pipeline,
  TurnDeliverySettlementReport,
} from '../../../src/core/types/types';
import { createDefaultCharacterState } from '../../../src/core/types/types';
import { installRuntimePack } from '../../../src/core/content/pack-runtime';
import {
  STORY_RECALL_SYSTEM_PROMPT,
  STORY_RECALL_TEMPLATE,
} from '../../../src/core/memory/story-recall';
import { collectCompleteStoryTurns } from '../../../src/core/memory/memory-context';
import { storyTurnSource } from '../../../src/core/memory/story-memory-source';
import { resetPromptSessionsForTest } from '../../../src/core/prompts/prompt-session-assembler';

const { commitChatStateMock } = vi.hoisted(() => ({
  commitChatStateMock: vi.fn(async (patches: unknown[]) => ({
    success: true,
    patchesApplied: patches.length,
    eventsGenerated: [],
    errors: [] as string[],
  })),
}));

vi.mock('../../../src/core/state/state-manager', async (importOriginal) => {
  const orig = await importOriginal<typeof import('../../../src/core/state/state-manager')>();
  return {
    ...orig,
    createStateManager: vi.fn(() => ({
      commitChatState: commitChatStateMock,
      applyTimeAdvance: vi.fn(async () => []),
      syncMapJourney: vi.fn(async () => {}),
      syncRandomEventsForTurn: vi.fn(async () => {}),
    })),
  };
});

const originalFetch = globalThis.fetch;

beforeEach(() => {
  resetPromptSessionsForTest();
  commitChatStateMock.mockClear();
  installRuntimePack(undefined, false);
});

afterEach(() => {
  globalThis.fetch = originalFetch;
  installRuntimePack(undefined, false);
});

function makeEndpoint(overrides: Partial<ApiEndpoint> = {}): ApiEndpoint {
  return {
    id: 'ep_1',
    name: 'Default',
    provider: 'openai',
    baseUrl: 'https://api.test.com/v1',
    apiKey: 'sk-test',
    defaultModel: 'test-model',
    models: ['test-model'],
    timeout: 30000,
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
    maxTokens: 1024,
    topP: 1,
    frequencyPenalty: 0,
    presencePenalty: 0,
    retryOnFail: false,
    maxRetries: 0,
    timeout: 30000,
    userId: 'u-test',
    promptTemplate: { fixedSystem: '', fixedExamples: '' },
    systemPrompt: '系统提示',
    ...overrides,
  };
}

function makeContext(overrides: Partial<AgentContext> = {}): AgentContext {
  return {
    characters: [
      createDefaultCharacterState({
        name: '理查德',
        type: 'player',
        location: '铁匠铺',
        inventory: [{ name: '铁锭', type: '材料', description: '矿石', quantity: 5 }],
      }),
    ],
    worldBooks: [],
    plotEvents: [],
    memories: [],
    variables: {},
    history: [],
    agentOutputs: new Map(),
    userInput: '继续',
    ...overrides,
  };
}

function makePipeline(stages: Pipeline['stages'], retryOnFail = false): Pipeline {
  return {
    stages,
    timeout: 30000,
    retryOnFail,
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('P1-11: AgentOrchestrator 全部 AgentClient 透传 protectedContent', () => {
  it('安装受保护内容包后，主链 / 工具链 / direct_main / memory_recall / lore_select 非 2xx 上游回显均不外泄原文', async () => {
    const leakedSecret = 'TOP_SECRET_OFFICIAL_PROMPT_BODY';
    globalThis.fetch = vi.fn().mockImplementation(
      async () =>
        new Response(`upstream echoed: ${leakedSecret}`, {
          status: 400,
          headers: { 'Content-Type': 'text/plain' },
        }),
    ) as unknown as typeof fetch;

    // 对照基线：未安装受保护内容包时，错误包含上游响应体
    const unprotectedOrch = new AgentOrchestrator({
      pipeline: makePipeline([{ agents: ['story'], waitFor: [] }]),
      context: makeContext(),
      agentConfigs: [makeAgentConfig({ agentId: 'story' })],
      endpoints: [makeEndpoint()],
      saveId: 'save-p11-unprotected',
    });
    await unprotectedOrch.run();
    expect(unprotectedOrch.getResults().get('story')?.error ?? '').toContain(leakedSecret);

    // 安装受保护内容包后，全部 5 处 AgentClient 均透传 protectedContent: true，不读取/外泄上游错误体
    installRuntimePack({ formatVersion: 1, packId: 'official-pack', packVersion: '1.0.0' }, true);

    // 1. 主 DAG（executeAgent 无工具路径）
    const mainOrch = new AgentOrchestrator({
      pipeline: makePipeline([{ agents: ['story'], waitFor: [] }]),
      context: makeContext(),
      agentConfigs: [makeAgentConfig({ agentId: 'story' })],
      endpoints: [makeEndpoint()],
      saveId: 'save-p11',
    });
    await mainOrch.run();
    const storyErr = mainOrch.getResults().get('story')?.error ?? '';
    expect(storyErr).toContain('HTTP 400');
    expect(storyErr).not.toContain(leakedSecret);

    // 2. 工具链路径（executeAgentWithTools）
    const toolOrch = new AgentOrchestrator({
      pipeline: makePipeline([{ agents: ['story'], waitFor: [] }]),
      context: makeContext(),
      agentConfigs: [
        makeAgentConfig({
          agentId: 'story',
          toolsEnabled: true,
          allowedToolIds: ['roll_dice'],
        }),
      ],
      endpoints: [makeEndpoint()],
      saveId: 'save-p11-tools',
    });
    await toolOrch.run();
    const toolErr = toolOrch.getResults().get('story')?.error ?? '';
    expect(toolErr).toContain('HTTP 400');
    expect(toolErr).not.toContain(leakedSecret);

    // 3. direct_main 路径
    const directOrch = new AgentOrchestrator({
      pipeline: makePipeline([]),
      context: makeContext(),
      agentConfigs: [
        makeAgentConfig({ agentId: 'memory_recall', enabled: false }),
        makeAgentConfig({ agentId: 'direct_main' }),
      ],
      endpoints: [makeEndpoint()],
      saveId: 'save-p11-direct',
    });
    let directErr = '';
    try {
      await directOrch.runDirect(null);
    } catch (err) {
      directErr = err instanceof Error ? err.message : String(err);
    }
    expect(directErr).toContain('HTTP 400');
    expect(directErr).not.toContain(leakedSecret);

    // 4. v2 memory_recall LLM 路径
    const history = [
      { id: 'u1', role: 'user' as const, content: '借匕首', timestamp: 1 },
      { id: 'a1', role: 'assistant' as const, content: '三天后归还匕首。', timestamp: 2 },
      { id: 'u2', role: 'user' as const, content: '赶路', timestamp: 3 },
      { id: 'a2', role: 'assistant' as const, content: '你走进森林。', timestamp: 4 },
    ];
    const turns = collectCompleteStoryTurns(history);
    const onRecall = vi.fn();
    const recallOrch = new AgentOrchestrator({
      pipeline: makePipeline([{ agents: ['memory_recall'], waitFor: [] }]),
      context: makeContext({ history, userInput: '别的无关话题' }),
      agentConfigs: [
        makeAgentConfig({
          agentId: 'memory_recall',
          systemPrompt: STORY_RECALL_SYSTEM_PROMPT,
          template: STORY_RECALL_TEMPLATE,
        }),
      ],
      endpoints: [makeEndpoint()],
      saveId: 'save-p11-recall',
      memoryRetrieval: { mode: 'llm', candidateCount: 10, resultCount: 5 },
      storyContext: {
        windowTurns: 1,
        segments: [
          {
            id: 'seg-1',
            ...storyTurnSource(turns[0]),
            order: 0,
            content: '答应三天后归还匕首',
          },
        ],
        archives: [],
        recall: { rawMode: 'turn', onRecall },
      },
    });
    await recallOrch.run();
    expect(onRecall).toHaveBeenCalledWith(
      expect.objectContaining({
        status: 'failed',
        error: expect.stringContaining('HTTP 400'),
      }),
    );
    expect(String(onRecall.mock.calls[0][0].error)).not.toContain(leakedSecret);

    // 5. v2 lore_select 路径
    const loreCompleted: Array<{ agentId: string; error?: string }> = [];
    const loreSelectOrch = new AgentOrchestrator(
      {
        pipeline: makePipeline([{ agents: ['story'], waitFor: [] }]),
        context: makeContext({ history }),
        agentConfigs: [
          makeAgentConfig({ agentId: 'story' }),
          makeAgentConfig({ agentId: 'lore_select', template: '{{LORE_CATALOG}}' }),
        ],
        endpoints: [makeEndpoint()],
        worldBooks: [
          {
            id: 'wb-lore-sel',
            name: '世界设定',
            partition: 'world_setting',
            builtIn: true,
            entries: [
              {
                uid: 'fated:world_setting/city_a',
                name: '城邦甲',
                content: '城邦甲详情',
                enabled: true,
                key: [],
                keysecondary: [],
                selectiveLogic: 0,
                order: 1,
                position: 0,
                extra: {
                  lore: {
                    audiences: ['story', 'lore_select'],
                    section: 'turn',
                    summary: '城邦甲摘要',
                  },
                },
              },
            ],
          },
        ],
        saveId: 'save-p11-lore-select',
        storyContext: {
          windowTurns: 1,
          segments: [],
          archives: [],
        },
      },
      {
        onAgentComplete: (r) => {
          loreCompleted.push({ agentId: r.agentId, error: r.error });
        },
      },
    );
    await loreSelectOrch.run();
    const loreSelResult = loreCompleted.find((r) => r.agentId === 'lore_select');
    expect(loreSelResult?.error).toContain('HTTP 400');
    expect(loreSelResult?.error).not.toContain(leakedSecret);
  });
});

describe('P2-23: rerankRecalled 透出 AbortError、空 document 跳过重排映射与 v2 Embedding 中止不报 ok', () => {
  it('rerankRecalled 跳过空 document 且按 docIndices 精确映射回原始候选；全空时不发请求', async () => {
    const fetchMock = vi.fn().mockImplementation(async (url: string, init?: RequestInit) => {
      if (String(url).includes('/rerank')) {
        const body = JSON.parse(String(init?.body ?? '{}'));
        expect(body.documents).toEqual(['第一条正文', '第三条正文']);
        // 把 documents[1]（对应原数组下标 2）排第一
        return jsonResponse({
          results: [
            { index: 1, relevance_score: 0.99 },
            { index: 0, relevance_score: 0.5 },
          ],
        });
      }
      return jsonResponse({ data: [{ embedding: [1, 0] }] });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const orch = new AgentOrchestrator({
      pipeline: makePipeline([]),
      context: makeContext(),
      agentConfigs: [],
      endpoints: [makeEndpoint()],
      saveId: 'save-rerank',
      memoryRetrieval: {
        mode: 'embedding',
        rerankerEndpoint: makeEndpoint({
          id: 'ep_rerank',
          kind: 'reranker',
          protocol: 'openai-rerank',
          baseUrl: 'https://rerank.test.com/v1',
          defaultModel: 'bge-reranker',
        }),
        candidateCount: 10,
        resultCount: 3,
      },
    });

    const items = [
      { id: 'a', text: '第一条正文' },
      { id: 'b', text: '' },
      { id: 'c', text: '第三条正文' },
    ];
    const res = await (orch as any).rerankRecalled(
      items,
      (x: { text: string }) => x.text,
      '查询',
      3,
    );
    expect(res.rerankFallback).toBeUndefined();
    expect(res.selected.map((x: { id: string }) => x.id)).toEqual(['c', 'a', 'b']);

    // 全部为空文档时不发 rerank 请求
    fetchMock.mockClear();
    const emptyRes = await (orch as any).rerankRecalled(
      [
        { id: 'e1', text: '' },
        { id: 'e2', text: '' },
      ],
      (x: { text: string }) => x.text,
      '查询',
      2,
    );
    expect(fetchMock).not.toHaveBeenCalled();
    expect(emptyRes.selected.map((x: { id: string }) => x.id)).toEqual(['e1', 'e2']);
  });

  it('rerankRecalled 遇 AbortError / signal.aborted 重新抛出，且 v2 Embedding 中止上报 failed 而非 ok', async () => {
    const controller = new AbortController();
    globalThis.fetch = vi.fn().mockImplementation(async (url: string) => {
      if (String(url).includes('/embeddings')) {
        return jsonResponse({ data: [{ embedding: [1, 0] }] });
      }
      controller.abort();
      const err = new Error('aborted');
      err.name = 'AbortError';
      throw err;
    }) as unknown as typeof fetch;

    const history = [
      { id: 'u1', role: 'user' as const, content: '借匕首', timestamp: 1 },
      { id: 'a1', role: 'assistant' as const, content: '三天后归还匕首。', timestamp: 2 },
      { id: 'u2', role: 'user' as const, content: '赶路', timestamp: 3 },
      { id: 'a2', role: 'assistant' as const, content: '森林。', timestamp: 4 },
    ];
    const turns = collectCompleteStoryTurns(history);
    const onRecall = vi.fn();
    const orch = new AgentOrchestrator({
      pipeline: makePipeline([{ agents: ['memory_recall'], waitFor: [] }]),
      context: makeContext({ history }),
      agentConfigs: [
        makeAgentConfig({
          agentId: 'memory_recall',
          abortSignal: controller.signal,
        }),
      ],
      endpoints: [makeEndpoint()],
      saveId: 'save-abort',
      memoryRetrieval: {
        mode: 'embedding',
        embeddingEndpoint: makeEndpoint({
          id: 'ep_emb',
          kind: 'embedding',
          protocol: 'openai-embeddings',
          baseUrl: 'https://emb.test.com/v1',
          defaultModel: 'text-embedding-3-small',
        }),
        rerankerEndpoint: makeEndpoint({
          id: 'ep_rerank',
          kind: 'reranker',
          protocol: 'openai-rerank',
          baseUrl: 'https://rerank.test.com/v1',
          defaultModel: 'bge-reranker',
        }),
        candidateCount: 10,
        resultCount: 5,
      },
      storyContext: {
        windowTurns: 1,
        segments: [
          {
            id: 'seg-1',
            ...storyTurnSource(turns[0]),
            order: 0,
            content: '答应三天后归还匕首',
            embedding: [1, 0],
            embeddingMeta: {
              spaceId: 'test-space',
              model: 'text-embedding-3-small',
              dimensions: 2,
              preprocessingVersion: 'v1',
              contentRevision: 'rev-1',
            },
          },
        ],
        archives: [],
        recall: { rawMode: 'turn', onRecall },
      },
    });

    await orch.run();
    expect(onRecall).toHaveBeenCalledWith(
      expect.objectContaining({
        status: 'failed',
      }),
    );
    expect(onRecall.mock.calls[0][0].status).not.toBe('ok');
  });
});

describe('P2-33: 独立 vars_update 翻译错误不因存在交付组而丢失 + retryOnFail: false 收口未结交付', () => {
  it('存在交付 bundle 时，未被归入 bundle.preflightErrors 的独立翻译错误照常上浮 onStateCommitError', async () => {
    const pipeline = makePipeline([
      { agents: ['request_dispatcher'], waitFor: [] },
      { agents: ['vars_update'], waitFor: ['request_dispatcher'] },
    ]);

    const dispatcherOutput =
      '<item_update_request delivery="d1" owner="理查德" operation="consume" target="铁锭" quantity="2">交付两块铁锭</item_update_request>';
    const varsUpdateOutput =
      '<json>' +
      JSON.stringify({
        items: {
          consume: [{ owner: '理查德', target: '铁锭', quantity: 2, delivery: 'd1' }],
          // 独立的非法翻译项（无 deliveryId，与交付组无关）
          add: [{ owner: '理查德', target: '神秘宝石', quantity: 1 }],
        },
      }) +
      '</json>';

    let idx = 0;
    const replies = [dispatcherOutput, varsUpdateOutput];
    globalThis.fetch = vi.fn().mockImplementation(async () =>
      jsonResponse({
        choices: [{ message: { content: replies[idx++] ?? '' } }],
        usage: { total_tokens: 20 },
      }),
    ) as unknown as typeof fetch;

    const commitErrors: Array<{ source: string; errors: string[] }> = [];
    const orch = new AgentOrchestrator(
      {
        pipeline,
        context: makeContext(),
        agentConfigs: [
          makeAgentConfig({ agentId: 'request_dispatcher' }),
          makeAgentConfig({ agentId: 'vars_update' }),
        ],
        endpoints: [makeEndpoint()],
        saveId: 'save-p233-a',
      },
      {
        onStateCommitError: (source, errors) => commitErrors.push({ source, errors }),
      },
    );

    const run = await orch.run();
    expect(run.status).toBe('completed');
    const varsErr = commitErrors.find((e) => e.source === 'vars_update');
    expect(varsErr).toBeDefined();
    expect(varsErr!.errors.some((m) => m.includes('items.add'))).toBe(true);
  });

  it('retryOnFail: false 下 Stage 3（vars_update）失败早退前，收口未结交付并派发冲突报告', async () => {
    const pipeline = makePipeline([
      { agents: ['request_dispatcher'], waitFor: [] },
      { agents: ['vars_update'], waitFor: ['request_dispatcher'] },
    ]);

    const dispatcherOutput =
      '<item_update_request delivery="d-unsettled" owner="理查德" operation="consume" target="铁锭" quantity="2">交付两块铁锭</item_update_request>';
    let call = 0;
    globalThis.fetch = vi.fn().mockImplementation(async () => {
      call += 1;
      if (call === 1) {
        return jsonResponse({
          choices: [{ message: { content: dispatcherOutput } }],
          usage: { total_tokens: 20 },
        });
      }
      return new Response('server error', { status: 500 });
    }) as unknown as typeof fetch;

    const reports: TurnDeliverySettlementReport[] = [];
    const orch = new AgentOrchestrator(
      {
        pipeline,
        context: makeContext(),
        agentConfigs: [
          makeAgentConfig({ agentId: 'request_dispatcher' }),
          makeAgentConfig({ agentId: 'vars_update' }),
        ],
        endpoints: [makeEndpoint()],
        saveId: 'save-p233-b',
      },
      {
        onDeliverySettlement: (report) => {
          reports.push(report);
        },
      },
    );

    const run = await orch.run();
    expect(run.status).toBe('failed');
    expect(reports).toHaveLength(1);
    expect(reports[0].outcomes).toHaveLength(1);
    expect(reports[0].outcomes[0].deliveryId).toBe('d-unsettled');
    expect(reports[0].outcomes[0].status).toBe('failed');
    expect(reports[0].outcomes[0].errors.join(' ')).toContain('vars_update');
  });
});

describe('P2-36: ≤64K 窗口模型在默认 maxTokens=65536 下不再永久跳过 LLM 召回', () => {
  it.each([32768, 65536])(
    'contextWindowTokens=%i 且 memory_recall.maxTokens=65536 时封顶输出上限并正常发起 LLM 召回',
    async (windowTokens) => {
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
      const turns = collectCompleteStoryTurns(history);
      let call = 0;
      const replies = ['<json>{"memories":[{"id":"S1"}]}</json>', '正文'];
      const fetchMock = vi.fn().mockImplementation(async () =>
        jsonResponse({
          choices: [{ message: { content: replies[call++] ?? '正文' } }],
          usage: { total_tokens: 20 },
        }),
      );
      globalThis.fetch = fetchMock as unknown as typeof fetch;

      const onRecall = vi.fn();
      const orch = new AgentOrchestrator({
        pipeline: makePipeline([
          { agents: ['memory_recall'], waitFor: [] },
          { agents: ['story'], waitFor: ['memory_recall'] },
        ]),
        context: makeContext({ history, userInput: '匕首什么时候还？' }),
        agentConfigs: [
          makeAgentConfig({
            agentId: 'memory_recall',
            maxTokens: 65536,
            systemPrompt: STORY_RECALL_SYSTEM_PROMPT,
            template: STORY_RECALL_TEMPLATE,
          }),
          makeAgentConfig({ agentId: 'story', maxTokens: 1024 }),
        ],
        endpoints: [makeEndpoint({ contextWindowTokens: windowTokens })],
        saveId: `save-p236-${windowTokens}`,
        memoryRetrieval: { mode: 'llm', candidateCount: 20, resultCount: 5 },
        storyContext: {
          windowTurns: 1,
          segments: [
            {
              id: 'seg-1',
              ...storyTurnSource(turns[0]),
              order: 0,
              content: '答应三天后归还匕首',
            },
          ],
          archives: [],
          recall: { rawMode: 'turn', onRecall },
        },
      });

      const run = await orch.run();
      expect(run.status).toBe('completed');
      const recallCalls = fetchMock.mock.calls.filter((c) =>
        JSON.parse(String(c[1]?.body ?? '{}')).messages?.[0]?.content?.includes('记忆召回系统'),
      );
      expect(recallCalls).toHaveLength(1);
      const recallReq = JSON.parse(String(recallCalls[0][1]?.body ?? '{}'));
      expect(recallReq.max_tokens).toBeLessThanOrEqual(2048);
      const estimate = Math.ceil(
        recallReq.messages.reduce(
          (sum: number, m: { content: string }) => sum + m.content.length,
          0,
        ) / 1.5,
      );
      expect(estimate + recallReq.max_tokens).toBeLessThanOrEqual(windowTokens);
      expect(orch.getResults().get('memory_recall')?.output).toContain('三天后归还匕首');
      expect(onRecall).toHaveBeenCalledWith(expect.objectContaining({ status: 'ok' }));
    },
  );
});
