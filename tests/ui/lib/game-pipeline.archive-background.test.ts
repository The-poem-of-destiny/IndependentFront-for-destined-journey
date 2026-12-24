/**
 * game-pipeline.archive-background.test.ts — CTX-03 端到端验收测试 + CTX-01 管线结算门控验收：
 * 1. 人为延迟 2 次归档详情请求，证明下一回合可在简要归档落库后立即开始；分别测量输入解锁耗时与全部细化完成耗时；
 * 2. 后台串行执行、前台回合优先让路、UI 状态「正在保存记忆」与「后台完善归档 X/Y」分离；
 * 3. 旧回合临时运行令牌结束 / 下一回合中止不否决仍有效的持久化后台任务；
 * 4. 刷新恢复、切档隔离、同回合改写、回退过期写回拒收、同批部分失败不重做已完成兄弟归档、去重防重复；
 * 5. 后台向量化失败清除旧向量并记录失败原因；前台落库失败明确报错；
 * 6. CTX-01 交付结算失败在 game-pipeline.ts 中阻断虚假成功归档/摘要、补建与正文待核提示，并隔离交付实体暂存。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { GamePipeline } from '../../../src/ui/lib/game-pipeline';
import { setRetryStoryArchivesImpl, useGameStore } from '../../../src/ui/stores/game-store';
import { presentArchiveRefinementState } from '../../../src/ui/lib/story-archive-status';
import { AgentClient } from '@engine/agents/agent-client';
import {
  clearAllData,
  createDefaultSaveProfile,
  getDatabase,
  getMessages,
  getStoryArchiveRetries,
  getStoryArchives,
  getStoryTurnSummaries,
  saveMessages,
  saveSaveProfile,
  saveSaveSlot,
} from '@engine/persistence/database';
import { resetPromptSessionsForTest } from '@engine/prompts/prompt-session-assembler';
import { setEngineSettingsProvider } from '@engine/runtime/engine-settings';
import { buildStoryRecallCandidates, expandStoryRecall } from '@engine/memory/story-recall';
import {
  DELIVERY_PENDING_HINT_MARKER,
  DeliverySettlementCollector,
  recordDeliveryConflictInPlace,
} from '@engine/state/delivery-settlement';
import type { StoryArchiveRecordWithMeta } from '@engine/memory/story-archive';
import type { ChatMessage, SaveSlot, TurnDeliverySettlementReport } from '@engine/types/types';

const { advance, toast, computeEmbeddingWithMetaMock } = vi.hoisted(() => ({
  advance: vi.fn(async () => {}),
  toast: vi.fn(),
  computeEmbeddingWithMetaMock: vi.fn(),
}));

vi.mock('@engine/state/state-manager', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@engine/state/state-manager')>();
  return {
    ...actual,
    createStateManager: (id: string) => {
      const manager = actual.createStateManager(id);
      manager.advanceTurn = advance;
      manager.syncRandomEventsForTurn = async () => {};
      manager.commitChatState = async () => ({
        success: true,
        patchesApplied: 0,
        eventsGenerated: [],
        errors: [],
      });
      return manager;
    },
  };
});

vi.mock('../../../src/ui/stores/ui-store', () => ({ useUIStore: () => ({ toast }) }));

vi.mock('@engine/memory/memory-store', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@engine/memory/memory-store')>();
  return {
    ...actual,
    computeEmbeddingWithMeta: computeEmbeddingWithMetaMock,
  };
});

function deferred<T = void>() {
  let resolve!: (value: T) => void;
  let reject!: (err: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const llmEndpoint = {
  id: 'ep-llm',
  name: 'TestLLM',
  baseUrl: 'https://invalid.example/v1',
  protocol: 'openai-chat' as const,
  kind: 'llm' as const,
  apiKey: 'test',
  defaultModel: 'test-model',
  timeout: 5000,
};

const activePipelines: GamePipeline[] = [];

function makeSaveSlot(id: string): SaveSlot {
  return {
    id,
    name: id,
    slot: 1,
    createdAt: 1,
    updatedAt: 1,
    activeSnapshotId: null,
    metadata: {
      characterName: '旅人',
      userName: '玩家',
      gameStartTime: '',
      totalTurns: 0,
      storyContextV2: { schema: 1, markedAt: 1 },
      plotSettings: { mode: 'off', tabooContent: '' },
    } as SaveSlot['metadata'],
  };
}

function makePipeline(
  game: ReturnType<typeof useGameStore>,
  saveId: string,
  extraSettings: Record<string, unknown> = {},
): GamePipeline {
  const pipeline = new GamePipeline({
    gameStore: game,
    settingsStore: {
      settings: {
        storyContextV2Enabled: true,
        agents: { story: { historyLayers: 1 } },
        apiPool: [],
        audioSceneAutoPlay: false,
        ...extraSettings,
      },
    } as any,
    saveId,
  });
  activePipelines.push(pipeline);
  const p = pipeline as any;
  p.buildEndpoints = () => [llmEndpoint];
  p.loadPlotData = async () => {};
  p.loadPresets = async () => ({ presets: [], agentDefaults: {}, legacyBookAudiences: {} });
  p.loadActiveWorldBooks = async () => [];
  p.loadWorldBookSets = async () => ({ books: [], sourceBooks: undefined });
  p.getEndpointForAgent = () => llmEndpoint;
  p.buildRetrievalEndpoint = () => undefined;
  p.buildAgentConfigs = () =>
    [
      'memory_recall',
      'plot_pre_check',
      'story',
      'request_dispatcher',
      'memory_summary',
      'vars_update',
      'plot_post_check',
    ].map((agentId) => ({
      agentId,
      enabled: ['story', 'request_dispatcher', 'memory_summary', 'vars_update'].includes(agentId),
      apiEndpointId: llmEndpoint.id,
      model: 'test-model',
      maxTokens: 1000,
      maxRetries: 0,
      abortSignal: p.abortController?.signal,
      promptTemplate: { fixedSystem: '', fixedExamples: '' },
    }));
  return pipeline;
}

async function setupSave(saveId: string, messages: ChatMessage[] = []) {
  const save = makeSaveSlot(saveId);
  await saveSaveSlot(save);
  if (messages.length > 0) await saveMessages(messages);
  const game = useGameStore();
  game.saves = [save];
  game.activeSaveId = saveId;
  game.messages = [...messages];
  return { save, game, pipeline: makePipeline(game, saveId) };
}

function agentResult(agentId: string, rawResponse: string) {
  return { agentId, output: rawResponse, rawResponse, tokensUsed: 0, cacheHit: false, duration: 0 };
}

beforeEach(async () => {
  setActivePinia(createPinia());
  vi.clearAllMocks();
  resetPromptSessionsForTest();
  await clearAllData();
});

afterEach(async () => {
  while (activePipelines.length > 0) {
    activePipelines.pop()!.dispose();
  }
  vi.restoreAllMocks();
  setEngineSettingsProvider(undefined);
});

describe('CTX-03: 简要归档前台先落库，详情细化异步后台运行', () => {
  it('人为延迟 2 次详情请求：下一回合在简要提交后立即开始，分别测量解锁耗时与细化总耗时，前台优先且串行执行', async () => {
    const saveId = 'save-delay';
    const { game, pipeline } = await setupSave(saveId);

    let turnNo = 0;
    let inFlightDetails = 0;
    let maxConcurrentDetails = 0;
    const detailCalls: string[] = [];
    const seenBgTexts: string[] = [];
    const detailDelayMs = 120;
    const firstDetailGate = deferred<void>();
    let secondTurnDoneBeforeAnyDetailFinished = false;
    let finishedDetailCount = 0;

    const origSetBg = game.setArchiveRefinementState.bind(game);
    vi.spyOn(game, 'setArchiveRefinementState').mockImplementation((next) => {
      origSetBg(next);
      const presented = presentArchiveRefinementState(next);
      if (presented.visible) seenBgTexts.push(presented.text);
    });

    vi.spyOn(AgentClient.prototype, 'chat').mockImplementation(async function (
      this: any,
      req: any,
      signal?: AbortSignal,
    ) {
      if (signal?.aborted) throw new DOMException('aborted', 'AbortError');
      if (this.agentId === 'story') {
        turnNo++;
        const text =
          turnNo === 1
            ? '铁匠收下材料，铸剑委托顺利完成；药铺掌柜也验收了草药，采药委托圆满结清。'
            : '你离开集市，沿着石板路走向城门。';
        return agentResult('story', `<maintext>${text}</maintext>`);
      }
      if (this.agentId === 'memory_summary') {
        const userText = String(req?.messages?.[1]?.content ?? '');
        // 后台详情细化请求（包含 <事件原文>）
        if (userText.includes('<事件原文>')) {
          inFlightDetails++;
          maxConcurrentDetails = Math.max(maxConcurrentDetails, inFlightDetails);
          const eventTag = userText.includes('<事件>铸剑') ? '铸剑' : '采药';
          detailCalls.push(eventTag);
          if (eventTag === '铸剑') {
            await firstDetailGate.promise;
          }
          await new Promise<void>((resolve, reject) => {
            const timer = setTimeout(resolve, detailDelayMs);
            signal?.addEventListener(
              'abort',
              () => {
                clearTimeout(timer);
                reject(new DOMException('aborted', 'AbortError'));
              },
              { once: true },
            );
          });
          finishedDetailCount++;
          inFlightDetails--;
          return agentResult(
            'memory_summary',
            JSON.stringify({
              cause: `${eventTag}原文起因`,
              process: `${eventTag}关键转折`,
              ending: `${eventTag}原文结局`,
              promises: `${eventTag}原话约定`,
              impact: `${eventTag}持续影响`,
            }),
          );
        }
        if (turnNo === 1) {
          return agentResult(
            'memory_summary',
            JSON.stringify({
              archives: [
                {
                  event: '铸剑',
                  outcome: 'completed',
                  evidence: '铸剑委托顺利完成',
                  overview: '铁匠完成铸剑',
                  detail: { cause: '简要起因甲' },
                },
                {
                  event: '采药',
                  outcome: 'completed',
                  evidence: '采药委托圆满结清',
                  overview: '药铺验收草药',
                  detail: { cause: '简要起因乙' },
                },
              ],
              segments: [
                { event: '铸剑', content: '向铁匠交付材料并完成铸剑。' },
                { event: '采药', content: '向药铺交付草药并结清委托。' },
              ],
            }),
          );
        }
        return agentResult(
          'memory_summary',
          JSON.stringify({ segments: [{ content: '离开集市前往城门。' }] }),
        );
      }
      return agentResult(this.agentId, '{}');
    });

    const t0 = performance.now();
    expect(await pipeline.run('交货并结清两笔委托')).toBe(true);
    const inputUnlockLatencyMs = performance.now() - t0;

    // 1. 输入立即解锁，且前台活动账本记录了「正在保存记忆」步骤
    expect(game.isGenerating).toBe(false);
    expect(game.agentActivityRuns[0]?.steps.some((s) => s.label === '正在保存记忆')).toBe(true);
    expect(finishedDetailCount).toBe(0);

    // 2. 简要归档与 2 条拆分的待细化任务已原子落库，且尚未阻塞等待详情请求完成
    const briefArchives = await getStoryArchives(saveId);
    expect(briefArchives).toHaveLength(2);
    expect(briefArchives.every((a) => a.detailSource === 'summary')).toBe(true);
    const initialRetries = await getStoryArchiveRetries(saveId);
    expect(initialRetries).toHaveLength(2);
    expect(initialRetries.every((r) => r.archives.length === 1)).toBe(true);

    // 3. 在 2 次详情请求都未完成前，下一回合即可启动并完整结束；召回可读简要归档与有效原文
    expect(await pipeline.run('走向城门')).toBe(true);
    secondTurnDoneBeforeAnyDetailFinished = finishedDetailCount === 0;
    const secondTurnFinishedAt = performance.now();
    expect(game.isGenerating).toBe(false);

    // 第 2 回合完成时第 1 回合已出窗口（N=1），验证简要归档和有效原文可读
    const pendingCandidates = buildStoryRecallCandidates({
      messages: await getMessages(saveId),
      windowTurns: 1,
      segments: await getStoryTurnSummaries(saveId),
      archives: briefArchives,
    });
    expect(pendingCandidates.filter((c) => c.kind === 'archive')).toHaveLength(2);
    const expanded = expandStoryRecall({
      selected: [pendingCandidates[0]],
      messages: await getMessages(saveId),
      windowTurns: 1,
      segments: await getStoryTurnSummaries(saveId),
      rawMode: 'turn',
      probe: '铸剑',
    });
    expect(expanded.text).toContain('简要起因甲');
    expect(expanded.text).toContain('铸剑委托顺利完成');

    // 4. 放行后台细化并等待全部完成，核对双计时分离、串行与 UI 文案
    firstDetailGate.resolve();
    await pipeline.waitForBackgroundArchiveRefinement();
    const totalDetailCompletionMs = performance.now() - t0;

    expect(secondTurnDoneBeforeAnyDetailFinished).toBe(true);
    expect(detailCalls).toEqual(['铸剑', '采药']);
    expect(maxConcurrentDetails).toBe(1);
    expect(totalDetailCompletionMs - inputUnlockLatencyMs).toBeGreaterThanOrEqual(
      detailDelayMs * 2 - 20,
    );
    expect(secondTurnFinishedAt - t0).toBeLessThan(totalDetailCompletionMs);
    expect(seenBgTexts.some((t) => t.startsWith('后台完善归档 1/2'))).toBe(true);
    expect(seenBgTexts.some((t) => t.startsWith('后台完善归档 2/2'))).toBe(true);

    const refinedArchives = await getStoryArchives(saveId);
    expect(refinedArchives.every((a) => a.detailSource === 'source-text')).toBe(true);
    expect(refinedArchives.find((a) => a.eventName === '铸剑')?.detail.promises).toBe(
      '铸剑原话约定',
    );
    expect(await getStoryArchiveRetries(saveId)).toEqual([]);
    expect(game.archiveRefinement.status).toBe('idle');
  });

  it('旧回合临时运行令牌失效或下一回合中止，不会否决仍然有效的持久化后台任务', async () => {
    const saveId = 'save-token';
    const { game, pipeline } = await setupSave(saveId);
    const detailGate = deferred<void>();
    const detailStarted = deferred<void>();
    let storyCount = 0;

    vi.spyOn(AgentClient.prototype, 'chat').mockImplementation(async function (
      this: any,
      req: any,
      signal?: AbortSignal,
    ) {
      if (signal?.aborted) throw new DOMException('aborted', 'AbortError');
      if (this.agentId === 'story') {
        storyCount++;
        if (storyCount === 2) {
          // 第 2 回合主动中止
          pipeline.abort();
          throw new DOMException('aborted', 'AbortError');
        }
        return agentResult('story', '<maintext>信使交回封印信件，送信委托顺利结束。</maintext>');
      }
      if (this.agentId === 'memory_summary') {
        const userText = String(req?.messages?.[1]?.content ?? '');
        if (userText.includes('<事件原文>')) {
          detailStarted.resolve();
          await detailGate.promise;
          return agentResult(
            'memory_summary',
            JSON.stringify({ cause: '托付送信', ending: '信件已送达' }),
          );
        }
        return agentResult(
          'memory_summary',
          JSON.stringify({
            archives: [
              {
                event: '送信',
                outcome: 'completed',
                evidence: '送信委托顺利结束',
                overview: '送达封印信件',
                detail: { cause: '简要起因' },
              },
            ],
            segments: [{ event: '送信', content: '送达封印信件。' }],
          }),
        );
      }
      return agentResult(this.agentId, '{}');
    });

    expect(await pipeline.run('交付信件')).toBe(true);
    await detailStarted.promise;

    // 第 2 回合启动并中止（销毁了新的回合控制器，旧回合临时令牌也早已结束）
    expect(await pipeline.run('继续探索')).toBe(false);
    expect(game.isGenerating).toBe(false);

    // 放行第 1 回合的后台详情，应仍能通过持久化任务 + 当前分支复核并成功写回
    detailGate.resolve();
    await pipeline.waitForBackgroundArchiveRefinement();

    const archives = await getStoryArchives(saveId);
    expect(archives).toHaveLength(1);
    expect(archives[0].detailSource).toBe('source-text');
    expect(archives[0].detail.ending).toBe('信件已送达');
    expect(await getStoryArchiveRetries(saveId)).toEqual([]);
  });

  it('刷新恢复 + 切档隔离 + 去重防重复调用', async () => {
    const saveA = 'save-a';
    const saveB = 'save-b';
    const { game, pipeline: pipelineA } = await setupSave(saveA);
    await saveSaveSlot(makeSaveSlot(saveB));

    const firstCallStarted = deferred<void>();
    const firstCallGate = deferred<void>();
    let detailCalls = 0;

    vi.spyOn(AgentClient.prototype, 'chat').mockImplementation(async function (
      this: any,
      req: any,
      signal?: AbortSignal,
    ) {
      if (signal?.aborted) throw new DOMException('aborted', 'AbortError');
      if (this.agentId === 'story') {
        return agentResult('story', '<maintext>矿洞勘探完成，矿脉图已经绘毕。</maintext>');
      }
      if (this.agentId === 'memory_summary') {
        const userText = String(req?.messages?.[1]?.content ?? '');
        if (userText.includes('<事件原文>')) {
          detailCalls++;
          if (detailCalls === 1) {
            firstCallStarted.resolve();
            await new Promise<void>((resolve, reject) => {
              signal?.addEventListener(
                'abort',
                () => reject(new DOMException('aborted', 'AbortError')),
                { once: true },
              );
              void firstCallGate.promise.then(resolve);
            });
          }
          return agentResult(
            'memory_summary',
            JSON.stringify({ cause: '受托勘探', ending: '绘毕矿脉图' }),
          );
        }
        return agentResult(
          'memory_summary',
          JSON.stringify({
            archives: [
              {
                event: '勘探矿洞',
                outcome: 'completed',
                evidence: '矿脉图已经绘毕',
                overview: '绘毕矿脉图',
                detail: { cause: '简要版' },
              },
            ],
            segments: [{ event: '勘探矿洞', content: '绘毕矿脉图。' }],
          }),
        );
      }
      return agentResult(this.agentId, '{}');
    });

    expect(await pipelineA.run('勘探矿洞')).toBe(true);
    await firstCallStarted.promise;

    // 切到存档 B（模拟 unmount 旧页并加载新档）：A 的后台任务中止但 DB 任务保留，不污染 B
    pipelineA.dispose();
    game.activeSaveId = saveB;
    game.saves = [makeSaveSlot(saveA), makeSaveSlot(saveB)];
    game.messages = [];
    const pipelineB = makePipeline(game, saveB);
    await pipelineB.recoverPendingArchiveRefinements();
    await pipelineB.waitForBackgroundArchiveRefinement();
    expect(await getStoryArchives(saveB)).toEqual([]);
    expect(game.archiveRefinement.status).toBe('idle');

    // A 的未完成任务仍完整保留且未被错误标记失败
    const retriesA = await getStoryArchiveRetries(saveA);
    expect(retriesA).toHaveLength(1);
    expect(retriesA[0].lastError).toBeUndefined();
    expect((await getStoryArchives(saveA))[0].detailSource).toBe('summary');

    // 切回存档 A（模拟刷新后重载），并发多次调用恢复/调度仅触发 1 次详情请求（去重）
    pipelineB.dispose();
    game.activeSaveId = saveA;
    game.messages = await getMessages(saveA);
    const pipelineAReloaded = makePipeline(game, saveA);
    await Promise.all([
      pipelineAReloaded.recoverPendingArchiveRefinements(),
      pipelineAReloaded.recoverPendingArchiveRefinements(),
      Promise.resolve(pipelineAReloaded.scheduleBackgroundArchiveRefinement()),
    ]);
    await pipelineAReloaded.waitForBackgroundArchiveRefinement();

    expect(detailCalls).toBe(2); // 仅第 1 次被切档中止 + 重载后 1 次成功，绝不重复
    expect((await getStoryArchives(saveA))[0].detailSource).toBe('source-text');
    expect(await getStoryArchiveRetries(saveA)).toEqual([]);
  });

  it('同回合改写与回退后：在飞后台详情输出被锁内复核丢弃，不覆盖或复活过期归档', async () => {
    const saveId = 'save-rewrite';
    const { pipeline } = await setupSave(saveId);
    const detailStarted = deferred<void>();
    const detailGate = deferred<void>();

    vi.spyOn(AgentClient.prototype, 'chat').mockImplementation(async function (
      this: any,
      req: any,
      signal?: AbortSignal,
    ) {
      if (signal?.aborted) throw new DOMException('aborted', 'AbortError');
      if (this.agentId === 'story') {
        return agentResult('story', '<maintext>护送商队安全入城，护送任务完成。</maintext>');
      }
      if (this.agentId === 'memory_summary') {
        const userText = String(req?.messages?.[1]?.content ?? '');
        if (userText.includes('<事件原文>')) {
          detailStarted.resolve();
          await detailGate.promise;
          return agentResult(
            'memory_summary',
            JSON.stringify({ cause: '受雇护送', ending: '安全入城' }),
          );
        }
        return agentResult(
          'memory_summary',
          JSON.stringify({
            archives: [
              {
                event: '护送商队',
                outcome: 'completed',
                evidence: '护送任务完成',
                overview: '商队安全入城',
                detail: { cause: '简要版' },
              },
            ],
            segments: [{ event: '护送商队', content: '护送商队入城。' }],
          }),
        );
      }
      return agentResult(this.agentId, '{}');
    });

    expect(await pipeline.run('护送商队')).toBe(true);
    await detailStarted.promise;

    // 在飞期间同回合正文被改写
    const assistantMsg = (await getMessages(saveId)).find((m) => m.role === 'assistant')!;
    await getDatabase().messages.update(assistantMsg.id, { content: '途中遇袭，商队折返。' });

    detailGate.resolve();
    await pipeline.waitForBackgroundArchiveRefinement();

    // 过期输出被丢弃且孤儿记录已清理
    expect(await getStoryArchives(saveId)).toEqual([]);
    expect(await getStoryArchiveRetries(saveId)).toEqual([]);
  });

  it('同批部分失败：已完成兄弟归档绝不重做，失败项保留错误态并在手动重试后单独补齐', async () => {
    const saveId = 'save-partial';
    const { game, pipeline } = await setupSave(saveId);
    const callsByEvent: Record<string, number> = { 任务甲: 0, 任务乙: 0 };
    let failSecondOnce = true;

    vi.spyOn(AgentClient.prototype, 'chat').mockImplementation(async function (
      this: any,
      req: any,
      signal?: AbortSignal,
    ) {
      if (signal?.aborted) throw new DOMException('aborted', 'AbortError');
      if (this.agentId === 'story') {
        return agentResult('story', '<maintext>任务甲验收通过，任务乙也已结单。</maintext>');
      }
      if (this.agentId === 'memory_summary') {
        const userText = String(req?.messages?.[1]?.content ?? '');
        if (userText.includes('<事件原文>')) {
          const name = userText.includes('<事件>任务甲') ? '任务甲' : '任务乙';
          callsByEvent[name]++;
          if (name === '任务乙' && failSecondOnce) {
            failSecondOnce = false;
            return agentResult('memory_summary', '');
          }
          return agentResult(
            'memory_summary',
            JSON.stringify({ cause: `${name}起因`, ending: `${name}原文结局` }),
          );
        }
        return agentResult(
          'memory_summary',
          JSON.stringify({
            archives: [
              {
                event: '任务甲',
                outcome: 'completed',
                evidence: '任务甲验收通过',
                overview: '任务甲完成',
                detail: { cause: '简要甲' },
              },
              {
                event: '任务乙',
                outcome: 'completed',
                evidence: '任务乙也已结单',
                overview: '任务乙完成',
                detail: { cause: '简要乙' },
              },
            ],
            segments: [
              { event: '任务甲', content: '任务甲完成。' },
              { event: '任务乙', content: '任务乙完成。' },
            ],
          }),
        );
      }
      return agentResult(this.agentId, '{}');
    });

    expect(await pipeline.run('结清两项任务')).toBe(true);
    await pipeline.waitForBackgroundArchiveRefinement();

    // 任务甲已完成并删重试；任务乙保留简要版 + 失败重试状态
    expect(callsByEvent).toEqual({ 任务甲: 1, 任务乙: 1 });
    const midArchives = await getStoryArchives(saveId);
    expect(midArchives.find((a) => a.eventName === '任务甲')?.detailSource).toBe('source-text');
    expect(midArchives.find((a) => a.eventName === '任务乙')?.detailSource).toBe('summary');
    const midRetries = await getStoryArchiveRetries(saveId);
    expect(midRetries).toHaveLength(1);
    expect(midRetries[0].archives[0].eventName).toBe('任务乙');
    expect(midRetries[0].attemptCount).toBe(1);
    expect(midRetries[0].lastError).toBeTruthy();

    const failedUi = presentArchiveRefinementState(game.archiveRefinement);
    expect(failedUi.visible).toBe(true);
    expect(failedUi.canRetry).toBe(true);
    expect(failedUi.text).toContain('1 项待重试');

    // 手动重试：经 store 注入缝触发，只重做任务乙，任务甲调用次数保持 1
    setRetryStoryArchivesImpl(() => pipeline.retryBackgroundArchiveRefinements());
    try {
      await game.retryStoryArchiveRefinements();
    } finally {
      setRetryStoryArchivesImpl(null);
    }
    await pipeline.waitForBackgroundArchiveRefinement();

    expect(callsByEvent).toEqual({ 任务甲: 1, 任务乙: 2 });
    const finalArchives = await getStoryArchives(saveId);
    expect(finalArchives.every((a) => a.detailSource === 'source-text')).toBe(true);
    expect(await getStoryArchiveRetries(saveId)).toEqual([]);
    expect(game.archiveRefinement.status).toBe('idle');
  });

  it('后台向量生成失败时原子更新详情、清除旧简要向量并记录失败原因', async () => {
    const saveId = 'save-embed-fail';
    const save = makeSaveSlot(saveId);
    await saveSaveSlot(save);
    const game = useGameStore();
    game.saves = [save];
    game.activeSaveId = saveId;
    game.messages = [];
    const pipeline = makePipeline(game, saveId);
    (pipeline as any).buildEmbeddingEndpoint = () => ({
      id: 'emb-1',
      name: 'Emb',
      baseUrl: 'https://emb.invalid/v1',
      apiKey: 'k',
      defaultModel: 'emb-m',
      kind: 'embedding',
      protocol: 'openai-embedding',
    });

    const meta = {
      spaceId: 'emb:v1',
      model: 'emb-m',
      dimensions: 2,
      preprocessingVersion: 'fmt-v1',
      contentRevision: 'brief',
    };
    // 前台摘要 + 简要归档向量成功；后台细化重算向量失败
    computeEmbeddingWithMetaMock
      .mockResolvedValueOnce({ embedding: [0.1, 0.2], meta }) // summary
      .mockResolvedValueOnce({ embedding: [0.5, 0.6], meta }) // brief archive
      .mockRejectedValueOnce(new Error('embedding service unavailable')); // background refined archive

    vi.spyOn(AgentClient.prototype, 'chat').mockImplementation(async function (
      this: any,
      req: any,
    ) {
      if (this.agentId === 'story') {
        return agentResult('story', '<maintext>古籍抄录工作全部完工。</maintext>');
      }
      if (this.agentId === 'memory_summary') {
        const userText = String(req?.messages?.[1]?.content ?? '');
        if (userText.includes('<事件原文>')) {
          return agentResult(
            'memory_summary',
            JSON.stringify({ cause: '学者托付', ending: '抄录完工' }),
          );
        }
        return agentResult(
          'memory_summary',
          JSON.stringify({
            archives: [
              {
                event: '抄录古籍',
                outcome: 'completed',
                evidence: '古籍抄录工作全部完工',
                overview: '完成古籍抄录',
                detail: { cause: '简要版' },
              },
            ],
            segments: [{ event: '抄录古籍', content: '完成古籍抄录。' }],
          }),
        );
      }
      return agentResult(this.agentId, '{}');
    });

    expect(await pipeline.run('交回古籍')).toBe(true);
    await pipeline.waitForBackgroundArchiveRefinement();

    const stored = (await getStoryArchives(saveId))[0] as StoryArchiveRecordWithMeta;
    expect(stored.detailSource).toBe('source-text');
    expect(stored.detail.ending).toBe('抄录完工');
    // 旧简要向量 [0.5, 0.6] 必须已清除，并记录失败原因
    expect(stored.embedding).toBeUndefined();
    expect(stored.embeddingMeta).toBeUndefined();
    expect(stored.embeddingError).toContain('embedding service unavailable');
    expect(game.archiveRefinement.embeddingError).toContain('embedding service unavailable');
  });

  it('前台 commitStoryTurnMemory 持久化失败时明确提示错误并保存待重试草稿', async () => {
    const saveId = 'save-persist-fail';
    const { game, pipeline } = await setupSave(saveId);
    toast.mockClear();

    vi.spyOn(AgentClient.prototype, 'chat').mockImplementation(async function (this: any) {
      if (this.agentId === 'story') {
        return agentResult('story', '<maintext>灯塔检修任务完成。</maintext>');
      }
      if (this.agentId === 'memory_summary') {
        return agentResult(
          'memory_summary',
          JSON.stringify({
            archives: [
              {
                event: '检修灯塔',
                outcome: 'completed',
                evidence: '灯塔检修任务完成',
                overview: '修好灯塔',
                detail: { cause: '简要版' },
              },
            ],
            segments: [{ event: '检修灯塔', content: '修好灯塔。' }],
          }),
        );
      }
      return agentResult(this.agentId, '{}');
    });

    vi.spyOn(getDatabase().storyArchives, 'bulkPut').mockRejectedValueOnce(
      new Error('disk quota exceeded'),
    );

    expect(await pipeline.run('修好灯塔')).toBe(true);
    expect(toast).toHaveBeenCalledWith(expect.stringContaining('记忆保存失败'), 'error', 6000);
    expect(
      game.agentActivityRuns[0]?.steps.some(
        (s) => s.label === '正在保存记忆' && s.status === 'failed',
      ),
    ).toBe(true);
    const retries = await getStoryArchiveRetries(saveId);
    expect(retries).toHaveLength(1);
    expect(retries[0].summaries).toHaveLength(1);
  });
});

describe('CTX-01 交付结算门控接入 game-pipeline.ts', () => {
  it('结算失败时追加正文待核提示、拦截虚假成功归档与摘要，并在补建阶段继续约束', async () => {
    const saveId = 'save-delivery-gate';
    const messages: ChatMessage[] = [
      { id: 'u1', role: 'user', content: '交付草药并领赏', timestamp: 1, saveId, turn: 1 },
      {
        id: 'a1',
        role: 'assistant',
        content: '掌柜收下二十株草药，付给你报酬，委托顺利完成。',
        timestamp: 2,
        saveId,
        turn: 1,
      },
    ];
    const { game, pipeline } = await setupSave(saveId, messages);
    const p = pipeline as any;
    p.runMode = 'v2';
    p.lastStoryMessage = { id: 'a1', turn: 1, content: messages[1].content };
    p.currentTurnMessages = messages.map((m) => ({ ...m }));

    const failedOutcome = {
      saveId,
      sourceTurnKey: 'u1',
      deliveryId: 'deliv-1',
      status: 'failed' as const,
      patchesApplied: 0,
      errors: ['库存不足'],
      questNames: ['采集草药'],
      itemNames: ['草药'],
      receiptNames: ['交货回执'],
      conflictNotice: '【交付结算冲突·待核】 任务「采集草药」未能完成原子结算（库存不足）。',
    };
    const conflictReport: TurnDeliverySettlementReport = {
      saveId,
      sourceTurnKey: 'u1',
      hasFailures: true,
      conflictBanner:
        '【交付结算冲突·待核】 任务「采集草药」未能完成原子结算（库存不足）。相关扣货、奖励、回执与任务变更已整笔回滚。',
      outcomes: [failedOutcome],
      failedDeliveries: [failedOutcome],
    };

    const events = p.buildEventHandlers('run-1');
    await events.onDeliverySettlement(conflictReport);

    // 1. 已展示叙事保留待核提示（幂等）且发出 warning 通知
    expect(game.messages[1].content).toContain(DELIVERY_PENDING_HINT_MARKER);
    expect(toast).toHaveBeenCalledWith(
      expect.stringContaining(DELIVERY_PENDING_HINT_MARKER),
      'warning',
      6000,
    );
    await saveMessages(game.messages.map((m) => ({ ...m, saveId })));

    // 2. 摘要与归档落库：拦截「采集草药」completed 归档，改写涉及段为待核，无关事件照常保留
    p.v2SummaryDraft = {
      archives: [
        {
          eventName: '采集草药',
          outcome: 'completed',
          evidence: '委托顺利完成',
          overview: '已交付草药并领赏',
          detail: { cause: '', process: '', ending: '完成', promises: '', impact: '' },
        },
      ],
      segments: [
        { eventName: '采集草药', content: '交付二十株草药并收款，任务完成。' },
        { eventName: '集市见闻', content: '在广场听到商队南下的消息。' },
      ],
    };
    await p.commitStoryTurnSummary();

    expect(await getStoryArchives(saveId)).toEqual([]);
    const savedSummaries = await getStoryTurnSummaries(saveId);
    expect(savedSummaries).toHaveLength(2);
    expect(savedSummaries.find((s) => s.eventName === '采集草药')?.content).toContain(
      DELIVERY_PENDING_HINT_MARKER,
    );
    expect(savedSummaries.find((s) => s.eventName === '集市见闻')?.content).toBe(
      '在广场听到商队南下的消息。',
    );

    // 3. 后续补建同样读取持久化冲突并注入约束、过滤虚假完成段
    await getDatabase().storyTurnSummaries.clear();
    const profile = createDefaultSaveProfile(saveId);
    recordDeliveryConflictInPlace(profile, {
      deliveryId: 'deliv-1',
      sourceTurnKey: 'u1',
      questNames: ['采集草药'],
      itemNames: ['草药'],
      receiptNames: ['交货回执'],
      errors: ['库存不足'],
      conflictNotice: '【交付结算冲突·待核】 任务「采集草药」未能完成原子结算（库存不足）。',
      recordedAt: 2,
    });
    await saveSaveProfile(profile);
    const backfillChat = vi.fn(async (_req: any) =>
      agentResult(
        'memory_summary',
        JSON.stringify({
          segments: [{ event: '采集草药', content: '交付草药并领赏，任务完成。' }],
        }),
      ),
    );
    p.getClientFactory = () => () => ({ chat: backfillChat });
    await p.backfillMissingStorySummaries();

    const sentBackfillPrompt = String(
      backfillChat.mock.calls[0]?.[0]?.messages?.[1]?.content ?? '',
    );
    expect(sentBackfillPrompt).toContain('<本回合结算冲突约束>');
    const backfilled = await getStoryTurnSummaries(saveId);
    expect(backfilled[0]?.content).toContain(DELIVERY_PENDING_HINT_MARKER);
  });

  it('handleBatchEntityGen 将关联交付的回执请求路由至暂存适配器，不提前写入真实状态库', async () => {
    const saveId = 'save-entity-staging';
    const { pipeline } = await setupSave(saveId);
    const p = pipeline as any;
    const collector = new DeliverySettlementCollector(saveId, 'u1');
    const receiptMarker = {
      type: 'entity_gen_request' as const,
      rawContent: '',
      position: 0,
      bodyText: '生成交货回执',
      attributes: {
        entityType: 'item' as const,
        deliveryId: 'deliv-receipt',
        owner: '旅人',
        source: 'receipt',
      },
    };
    collector.recordDispatcherDeclarations({ entityGenMarkers: [receiptMarker] });

    const realCommitSpy = vi.fn(async () => {});
    p.getStateManager = () => ({ commitDomainCommand: realCommitSpy });
    const stagingSpy = vi.spyOn(collector, 'createStagingStateManager');
    vi.spyOn(AgentClient.prototype, 'chat').mockResolvedValueOnce(
      agentResult(
        'entity_gen',
        '<entity_result><inventory><item name="交货回执" quantity="1" type="其他" rarity="普通">药铺盖章凭据</item></inventory></entity_result>',
      ),
    );

    const ctx: any = {
      userInput: '交付',
      history: [],
      characters: [{ id: 'p1', saveId, name: '旅人', type: 'player', inventory: [] }],
      agentOutputs: new Map([['story', '收到交货回执。']]),
      deliverySettlementCollector: collector,
    };
    await p.handleBatchEntityGen([receiptMarker], ctx);

    expect(stagingSpy).toHaveBeenCalledWith('deliv-receipt');
    expect(realCommitSpy).not.toHaveBeenCalled();
    expect(collector.stagedEntityPatches.get('deliv-receipt')?.length ?? 0).toBeGreaterThan(0);
  });
});
