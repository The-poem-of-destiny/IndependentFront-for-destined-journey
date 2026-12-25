import type { ChatMessage } from '../types/types';
import {
  acceptDirectContext,
  discardDirectContext,
  type DirectCacheTicket,
} from '../prompts/direct-context-session';
import type { DirectCachePolicy } from '../types/types-api';
/**
 * Agent 编排引擎 — DAG 依赖调度 + 并行/串行混合执行
 *
 * 核心职责:
 * 1. 按 Pipeline.stages 顺序执行阶段
 * 2. 同阶段内多个 Agent 并行执行
 * 3. 上游 Agent 输出注入 context.agentOutputs（单向流动，不可回写）
 * 4. 失败重试 & 手动重生成
 * 5. 输出验证
 */

import type {
  Pipeline,
  PipelineStage,
  AgentContext,
  AgentResult,
  OrchestratorRun,
  AgentConfig,
  ApiEndpoint,
  CraftRequestMarker,
  CombatTriggerMarker,
  CombatSummaryResult,
  PlayAudioMarker,
  EntityGenRequestMarker,
  CharUpdateRequestMarker,
  ItemUpdateRequestMarker,
  CraftGenRequestMarker,
  EventTriggerMarker,
  ToolExecutionContext,
  StoryArchiveRecord,
  StoryContextV2Diagnostics,
  StoryRecallReport,
  NewsItem,
  DeliverySettlementOutcome,
  TurnDeliverySettlementReport,
} from '../types/types';
import type { SceneImageMarker } from '../types/types-image';
import { AgentClient, ensureUserMessage } from './agent-client';
import { DirectTurnError, generateDirectTurn } from './direct-main';
import { logEngine } from '../runtime/engine-logger';
import type { DirectTurnDraft } from './direct-output';
import type { DirectCombatRecord } from '../combat/direct-combat';
import type { ChatRequest } from './agent-client';
import { buildAgentMessagesAsync } from '../prompts/agent-templates';
import { getPreset, getPresetPrefill } from '../prompts/preset-loader';
import { scanMarkers, scanQuestUpdateRequests } from '../story/marker-protocol';
import {
  recallByEmbedding,
  recallMemories,
  recallMemoriesLocally,
  type EmbeddingEndpoint,
  type EmbeddingRequestTrace,
  type RecallDiagnostics,
} from '../memory/memory-store';
import {
  attachStoryRecallActualInput,
  buildStoryRecallCandidates,
  buildStoryRecallQuery,
  evaluateStoryRecallWindowBudget,
  expandStoryRecall,
  filterStoryRecallCandidatesForLlm,
  parseStoryRecallSelection,
  rankStoryRecallFallback,
  selectStoryRecallQueryFallback,
  type StoryRecallCandidate,
  type StoryRecallFilterDiagnostics,
  type StoryRecallRawMode,
  type StoryRecallSegment,
} from '../memory/story-recall';
import { filterNsfwMessages, nsfwEnabled } from '../content/nsfw-filter';
import { isProtectedContentInstalled } from '../content/pack-runtime';
import { estimateTokensFromChars } from '../utils/token-estimate';
import { applyRerank, requestRerank } from '../api/reranker';
import { coerceTransportMode } from '../api/source-config';
import type { RerankerApiSource } from '../types/types-api';
import { buildLlmRequest } from '../api/llm-adapter';
import { buildZoneContext } from '../prompts/context-visibility';
import { getToolsForAgent, executeToolCall } from './agent-tools';
import { resolveAllowedTools } from '../content/entity-lore-filter';
import { rescueStoryOutput } from '../story/story-rescue';
// Q-19：AI JSON → StatePatch 的纯映射（本文件此前把它和 stage 归类、抠块、落库、
// marker 回调编排一起塞在一个 560 行私有方法里）
import {
  buildDispatcherPatches,
  buildQuestPatches,
  buildVarsUpdatePatchesWithIssues,
} from '../variables/vars-update-translator';
// CTX-01：旧 Agent 路径交付原子结算（收齐调度/实体/变量/任务变更、预演并原子提交）
import {
  DeliverySettlementCollector,
  buildDeliverySettlementPlan,
  buildTurnDeliverySettlementReport,
  formatDeliveryConflictNotice,
  rehearseDeliveryBundle,
  type DeliveryBundlePlan,
} from '../state/delivery-settlement';
// daily_check（Phase 3）：周期/条件结算的 AI JSON → StatePatch 纯映射
import { buildDailyCheckPatches } from '../variables/daily-check-translator';
// T3: LLM 组装层 Delta 会话深模块（独占 (saveId, agentId) 会话状态；orchestrator 只跨小 interface）
import {
  completePromptSession,
  invalidatePromptSession,
  preparePromptSession,
  type PromptSessionHandle,
} from '../prompts/prompt-session-assembler';
import { buildStoryContextV2Messages } from '../prompts/story-context-v2';

/** v2 `memory_recall` 仅输出编号 JSON，配置了上下文窗口时的默认输出封顶（tokens） */
const STORY_RECALL_MAX_OUTPUT_TOKENS = 2048;

function createAbortError(signal?: AbortSignal): Error {
  if (signal?.reason instanceof Error) return signal.reason;
  const err = new Error(
    typeof signal?.reason === 'string' ? signal.reason : 'The operation was aborted.',
  );
  err.name = 'AbortError';
  return err;
}

function isAbortError(error: unknown, signal?: AbortSignal): boolean {
  if (signal?.aborted) return true;
  if (error instanceof DOMException && error.name === 'AbortError') return true;
  if (error instanceof Error && error.name === 'AbortError') return true;
  return false;
}

// ========== Types ==========

import type { AgentPreset, WorldBook } from '../types/types';

export interface OrchestratorOptions {
  pipeline: Pipeline;
  context: AgentContext;
  agentConfigs: AgentConfig[];
  endpoints: ApiEndpoint[];
  saveId: string;
  /** 本回合来源键（StoryTurn.key），供交付结算去重 `(saveId, sourceTurnKey, deliveryId)` 与冲突记录 */
  sourceTurnKey?: string;
  /** 回合取消/存档归属检查；等待异步任务后不得继续启动提交。 */
  isCurrent?: () => boolean;
  /** Phase 8: 预加载的世界书 */
  worldBooks?: WorldBook[];
  /** Phase 8: 预加载的预设列表 */
  presets?: AgentPreset[];
  /** 可选的外部 fetch，用于测试注入 */
  fetch?: typeof fetch;
  /** 手动指定要运行的 Agent（空 = 全部） */
  onlyAgents?: string[];
  memoryRetrieval?: {
    mode: 'llm' | 'embedding';
    embeddingEndpoint?: ApiEndpoint;
    rerankerEndpoint?: ApiEndpoint;
    candidateCount: number;
    resultCount: number;
  };
  /**
   * Story 上下文新模式（v2）。给了 = 本轮 Story 用分区组装器（`story-context-v2.ts`），
   * **不走** Delta 会话；缺席 = 旧模式，Story 照旧走 Delta / 无状态完整渲染。
   * 模式由管线在回合开始时按「存档标记 × 开关」确定一次，编排器只照做。
   */
  storyContext?: {
    windowTurns: number;
    /** 换窗批大小 K（正整数）；缺省 1 = 每回合滑动 */
    windowBatchTurns?: number;
    segments: readonly StoryRecallSegment[];
    archives: readonly StoryArchiveRecord[];
    /** 每次组装后回传诊断（各区用量、窗口、缺摘要回合），供调试面板 / 提示用 */
    onAssembled?: (diagnostics: StoryContextV2Diagnostics) => void;
    onLore?: (diagnostics: import('../types/types').StoryLoreSelectionDiagnostics) => void;
    /**
     * 新模式召回（`memory_recall` 在 v2 回合里的行为，计划 §9）。LLM / Embedding 仍由
     * `memoryRetrieval.mode` 决定；结果展开成正文作为 `memory_recall` 的输出（字符串）。
     * 🔴 召回失败**不报错**：输出空串、经 `onRecall` 回报，不连坐前置检查与 Story。
     */
    recall?: {
      rawMode: StoryRecallRawMode;
      onRecall?: (report: StoryRecallReport) => void;
    };
  };
}

export interface OrchestratorEvents {
  onStageStart?: (stageIndex: number, agents: string[]) => void;
  onAgentStart?: (agentId: string, config: AgentConfig) => void;
  onAgentComplete?: (result: AgentResult) => void | Promise<void>;
  onAgentError?: (agentId: string, error: string, result?: AgentResult) => void;
  onStageComplete?: (stageIndex: number) => void;
  /** StatePatch 提交后存在失败项时触发（source = 'request_dispatcher' | 'vars_update' 等） */
  onStateCommitError?: (source: string, errors: string[]) => void;

  /** CTX-01: 本回合交付原子结算完成（含失败/去重）时触发，供管线约束摘要/归档并呈现待核提示 */
  onDeliverySettlement?: (report: TurnDeliverySettlementReport) => void | Promise<void>;

  /**
   * 🆕 工坊 P2 (ADR-30 D5): 一个 stage 的 Agent 全部跑完、**在本 stage 的标记处理
   * 与任何后续 stage 之前** 触发，把该 stage 内持权 Agent 的 EJS `vars` 草稿差量
   * 落库。
   *
   * 为什么钉在这里: vars_update / request_dispatcher 的 AI 变量补丁在
   * `processStageMarkers()` 里提交；EJS 差量必须**先于**它们落，路径冲突时才能
   * 由 AI 覆盖 EJS（契约级顺序，见设计 §0 / D5）。
   *
   * **被 await**（差量必须先落完）但**永不让 stage 失败** —— 内部抛错只 warn。
   * 参数是本 stage 的 agentId 列表；实际有没有草稿由调用方按表内存在性过滤。
   */
  onEjsVarsFlush?: (agentIds: string[]) => void | Promise<void>;

  // ===== Phase 6e: Marker Protocol 回调 (旧格式，向后兼容) =====

  /**
   * 🛑 Craft Request: Stage 1 正文中检测到 <craft_request> 后触发。
   * 调用方应阻塞执行制作 (Code计算 + AI创意)，返回结果叙事注入 story output。
   * 返回 null 跳过此标记。
   */
  onCraftRequest?: (marker: CraftRequestMarker, storyOutput: string) => Promise<string | null>;

  /**
   * 🚩 Combat Trigger: Stage 1 正文中检测到 <combat_trigger> 后触发。
   * 调用方应打开独立战斗页面，返回战斗摘要+经验+patches。
   * 返回 null 跳过此标记。
   */
  onCombatTrigger?: (
    marker: CombatTriggerMarker,
    storyOutput: string,
  ) => Promise<CombatSummaryResult | null>;

  /**
   * 🎵 Play Audio: Stage 1 正文中检测到 <play_audio> 后触发，切换 BGM。
   *
   * **不 await、不阻塞管线** —— 配乐是旁路氛围，换不换歌都不该影响这一轮叙事
   * 的产出；抛错也只吞掉。多个标记时**只取最后一个**（AI 一轮里改主意了，
   * 以它最后的判断为准；连着切两首歌只会听见后一首的开头）。
   */
  onPlayAudio?: (marker: PlayAudioMarker, storyOutput: string) => void | Promise<void>;

  /**
   * 🖼 Scene Image: Stage 1 正文中检测到 `<scene_image>` 后触发（图像生成 §8）。
   *
   * 🔴 **这是 D15 的物理落点**：本回调**只在编排器刚产出这条消息时触发一次**。
   * 历史消息重新渲染走的是 `scene-image-store` 的查询，根本不经过这里 —— 于是
   * 「自动档绝不追溯开火」是**默认成立**的，不靠任何额外判断。
   * **日后千万别为了「补全历史插画」加一条扫描全部消息的路径**：把开关从手动拨到
   * 自动的那一刻，几百回合的存档会一起开火，代价是真金白银。
   *
   * 🔴 D48: 本回调跑在 story agent **完成之后**（`processStageMarkers` 在 stage 结束时
   * 才调），所以看到的永远是完整正文 —— 流式途中那份半截文本没有 messageId、也不
   * 经过这里，自动档不可能在没写完的标记上开火。
   *
   * 三档分流（auto / manual / off）在调用方，不在这里：编排器只负责「扫到了」。
   * **不 await、不阻塞管线**，抛错也吞掉 —— 出图是旁路，画不出来不该影响这一轮叙事。
   */
  onSceneImage?: (markers: SceneImageMarker[], storyOutput: string) => void | Promise<void>;

  /**
   * 🎲 Event Trigger: Stage 1 正文中检测到 `<event_trigger name>` 后触发（随机事件 v1 §5.2）。
   *
   * 结算（清池 / 起冷却 / 记档案 / 记足迹 / emit）全在
   * `StateManager.confirmRandomEventTrigger`；本回调只是把名字送过去。
   *
   * 🔴 **会被 await**（与出图 / 配乐两条旁路相反，2026-08-16 审查修复）：结算是一次
   *    **整条 SaveProfile 记录**的读-改-写，与 Stage 2 的提交、本轮末尾的
   *    `syncRandomEventsForTurn` 争同一条记录 —— 不串行化就是最后写的那个赢（丢结算，
   *    或者更糟：把本回合的 gameTime / variables 回滚），且两边都不报错。
   *    抛错仍然吞掉（只 warn）：事件系统只记「触发过」这一事实（铁则 5），
   *    记不上不该让这一回合的正文失败。
   * 🔴 **一回合至多一条**：AI 写了多个标记时只取**第一个**（提示词教的是「至多触发一个」，
   *    多写就是它没守住；取第一个而不是最后一个 —— 正文里先写的那条才是它真正演绎的那条）。
   * 🔴 名字在不在池里、系统关没关，都由结算侧判（warn-noop）。这里判一遍就是第二处口径。
   */
  onEventTrigger?: (name: string) => void | Promise<void>;

  // ===== Phase 10: request_dispatcher 调度器回调 =====

  /**
   * Stage 2: request_dispatcher 输出中的 `<entity_gen_request>` → entity_gen 调用。
   *
   * 🔴 2026-10-02 硬改名：原 `onCharGenRequest`（角色）与 `onItemGenRequest`
   * （技能/装备/道具）合并为单回调，`marker.attributes.entityType` 区分。
   * 调用方自行分流角色（逐个）与物品（批量）。
   */
  onEntityGenRequest?: (
    markers: EntityGenRequestMarker[],
    varsOutput: string,
    context: AgentContext,
  ) => Promise<void>;

  /** Stage 2: request_dispatcher 输出中的 <item_update_request> → 已合并到 Stage 3 vars_update，此回调仅作兼容 */
  onItemUpdateRequest?: (
    markers: ItemUpdateRequestMarker[],
    varsOutput: string,
    context: AgentContext,
  ) => Promise<void>;

  /** Stage 2: request_dispatcher 输出中的 <craft_gen_request> → craft_gen→item_gen 链 */
  onCraftGenRequest?: (
    markers: CraftGenRequestMarker[],
    varsOutput: string,
    context: AgentContext,
  ) => Promise<void>;

  /** Phase 8.5: Agentic Agent 发出工具调用时触发 */
  onToolCall?: (agentId: string, toolName: string, args: any, result: any) => void;
}

/** Embedding 源 → 召回核的端点入参（旧记忆召回与 v2 召回共用同一份映射）。 */
function toEmbeddingEndpoint(endpoint: ApiEndpoint): EmbeddingEndpoint {
  return {
    id: endpoint.id,
    baseUrl: endpoint.baseUrl,
    apiKey: endpoint.apiKey,
    defaultModel: endpoint.defaultModel,
    name: endpoint.name,
    bodyOverrides: endpoint.bodyOverrides,
    bodyOmitPaths: endpoint.bodyOmitPaths,
    revision: endpoint.revision,
  };
}

// ========== AgentOrchestrator ==========

export class AgentOrchestrator {
  private pipeline: Pipeline;
  private context: AgentContext;
  private agentConfigs: Map<string, AgentConfig>;
  private endpoints: Map<string, ApiEndpoint>;
  private saveId: string;
  private events: OrchestratorEvents;
  private onlyAgents?: Set<string>;
  private memoryRetrieval?: OrchestratorOptions['memoryRetrieval'];
  private storyContext?: OrchestratorOptions['storyContext'];

  private results: Map<string, AgentResult> = new Map();
  private completedStages: string[] = [];
  private currentStage: string | null = null;
  private status: 'idle' | 'running' | 'completed' | 'failed' = 'idle';
  private runId: string;
  private sourceTurnKey: string;
  private deliveryCollector: DeliverySettlementCollector | null = null;
  private deliveryOutcomes: DeliverySettlementOutcome[] = [];
  private deliverySettlementReport: TurnDeliverySettlementReport | null = null;
  private deliveryStageSettled = false;

  /** Phase 8: 预加载的世界书和预设 */
  private worldBooks: WorldBook[];
  private presets: AgentPreset[];

  /** @deprecated Phase 10: 旧格式 pendingCraftMarkers，新流程从 vars_update 输出直接扫描 */
  private pendingCraftMarkers: CraftRequestMarker[] = [];

  /**
   * 并行化改造（2026-08-16）：本回合 dispatcher 侧链（char_gen / item_gen /
   * craft_gen）的完整完成 promise（LLM + 落库）。
   *
   * 侧链在 Stage 2 启动后**不 await** —— LLM 调用无副作用，与 vars_update 的
   * LLM 并行；落库经 state-write-queue 串行（state-manager 收编，FIFO）。
   * 收尾点：vars_update 提交前的回合级 barrier（3b）、combat 分支（3c）、
   * run() 末尾与失败/abort 路径（3a/3d）。
   */
  private pendingSideChains: Promise<void>[] = [];

  /** char_gen 侧链 promise —— combat 分支必须等它（参战方新角色先生成，原串行语义）。 */
  private pendingCharGen: Promise<void> | null = null;

  /**
   * 🆕 T3: 每个 Agent 最近一次 prepare 返回的 session handle（key = agentId）。
   * 用途只有一处 —— `regenerateAgent` 先精确失效该 Agent 的 session（设计 §10 适用矩阵：
   * 手动重生成走无状态完整请求并使旧 session 失效），防止替代回复混入正式 transcript。
   * saveId 切换后 module 侧可能已清 session，此时 handle 失效（sessionId 不匹配）→ invalidate no-op。
   */
  private sessionHandles = new Map<string, PromptSessionHandle>();
  private isCurrent: () => boolean;

  private get cancelled(): boolean {
    return (
      !this.isCurrent() ||
      [...this.agentConfigs.values()].some((config) => config.abortSignal?.aborted)
    );
  }

  private assertCurrent(): void {
    if (this.cancelled) throw new DOMException('Turn cancelled', 'AbortError');
  }

  constructor(options: OrchestratorOptions, events: OrchestratorEvents = {}) {
    this.pipeline = options.pipeline;
    this.context = options.context;
    this.saveId = options.saveId;
    this.events = events;
    this.worldBooks = options.worldBooks ?? [];
    this.presets = options.presets ?? [];
    this.runId = crypto.randomUUID();
    this.sourceTurnKey = options.sourceTurnKey ?? options.context.sourceTurnKey ?? this.runId;
    this.memoryRetrieval = options.memoryRetrieval;
    this.storyContext = options.storyContext;
    this.isCurrent = options.isCurrent ?? (() => true);

    // Build lookup maps
    this.agentConfigs = new Map();
    for (const c of options.agentConfigs) {
      this.agentConfigs.set(c.agentId, c);
    }

    // Phase 10: plotSettings.mode === 'off' → 禁用三个剧情 Agent
    const plotMode = options.context.plotSettings?.mode;
    if (plotMode === 'off') {
      for (const plotAgentId of ['plot_pre_check', 'plot_post_check', 'plot_outline']) {
        const cfg = this.agentConfigs.get(plotAgentId);
        if (cfg) {
          cfg.enabled = false;
        }
      }
    }

    this.endpoints = new Map();
    for (const ep of options.endpoints) {
      this.endpoints.set(ep.id, ep);
    }

    if (options.onlyAgents?.length) {
      this.onlyAgents = new Set(options.onlyAgents);
    }

    // Initialize context.agentOutputs if not set
    if (!this.context.agentOutputs) {
      this.context.agentOutputs = new Map();
    }
  }

  // ========== Run ==========

  /** Direct generation shares memory implementations, never enters the Agent DAG. */
  private directCache?: DirectCacheTicket;

  /** 本回合已接纳：会话历史只追加本回合正文（取自 acceptedMessages）。 */
  async acceptDirectCache(acceptedMessages: ChatMessage[]): Promise<void> {
    if (!this.directCache) return;
    const ticket = this.directCache;
    this.directCache = undefined;
    await acceptDirectContext(ticket, { acceptedMessages });
  }

  /** 本次尝试未接纳（提交前失败或取消）：只丢弃它，保留上一份已接纳的缓存会话。 */
  discardDirectCache(): void {
    if (!this.directCache) return;
    discardDirectContext(this.directCache);
    this.directCache = undefined;
  }

  async runDirect(
    combat: DirectCombatRecord | null,
    cachePolicy?: DirectCachePolicy,
    /** 缓存直出的重建时机（用户设置）；只在给了 cachePolicy 时生效 */
    cacheRebuild?: { maxTurns?: number; growthLimit?: number },
    /** 状态树协议读侧的补充输入（存档新闻等），原样转给 generateDirectTurn；legacy 下忽略 */
    stateTree?: { news?: readonly NewsItem[] },
  ): Promise<DirectTurnDraft> {
    this.assertCurrent();
    this.context.zones ??= buildZoneContext(this.context);
    this.events.onStageStart?.(0, ['memory_recall']);
    const recall = await this.executeAgent('memory_recall');
    this.results.set('memory_recall', recall);
    if (!recall.error) this.context.agentOutputs.set('memory_recall', recall.output);
    await this.events.onAgentComplete?.(recall);
    this.assertCurrent();
    this.events.onStageComplete?.(0);
    if (recall.error) throw new Error(recall.error);
    const config = this.agentConfigs.get('direct_main');
    const endpoint = config && this.endpoints.get(config.apiEndpointId);
    if (!config || !endpoint) throw new Error('直出主生成端点未配置');
    const directConfig = { ...config, toolsEnabled: false, maxRetries: 0, retryOnFail: false };
    this.events.onStageStart?.(1, ['direct_main']);
    this.events.onAgentStart?.('direct_main', directConfig);
    try {
      const { draft, result, cache } = await generateDirectTurn(
        {
          config: directConfig,
          endpoint,
          context: this.context,
          configs: [...this.agentConfigs.values()].map((c) =>
            c.agentId === 'direct_main' ? directConfig : c,
          ),
          worldBooks: this.worldBooks,
          presets: this.presets,
          combat,
          cache: cachePolicy
            ? { saveId: this.saveId, policy: cachePolicy, rebuild: cacheRebuild }
            : undefined,
          storyContext: this.storyContext,
          ...(stateTree ? { stateTree } : {}),
        },
        new AgentClient({
          endpoint,
          agentId: 'direct_main',
          saveId: this.saveId,
          timeout: config.timeout || endpoint.timeout,
          maxRetries: 0,
          protectedContent: isProtectedContentInstalled(),
        }),
      );
      this.directCache = cache?.ticket;
      this.assertCurrent();
      this.results.set('direct_main', result);
      this.context.agentOutputs.set('story', draft.content);
      await this.events.onAgentComplete?.(result);
      this.events.onStageComplete?.(1);
      return draft;
    } catch (error) {
      // generateDirectTurn 已自行处置本次票据（拒绝/取消丢弃，传输失败整体失效）；
      // 这里只兜住「生成成功但随后被取消」那一张。
      this.discardDirectCache();
      // 模型已回复但失败时带上本次结果（原文与请求消息）进调试记录；下游仍拿到原始错误（取消判定靠它）。
      const failed = error instanceof DirectTurnError ? error : undefined;
      this.events.onAgentError?.(
        'direct_main',
        error instanceof Error ? error.message : String(error),
        failed?.result,
      );
      throw failed ? failed.original : error;
    }
  }

  /** Called only after direct state/message acceptance; summary retries stay unchanged. */
  async summarizeDirectTurn(context: AgentContext): Promise<void> {
    this.assertCurrent();
    this.context = { ...context, agentOutputs: this.context.agentOutputs };
    this.context.zones = buildZoneContext(this.context);
    this.events.onStageStart?.(2, ['memory_summary']);
    const result = await this.executeAgent('memory_summary');
    this.results.set('memory_summary', result);
    await this.events.onAgentComplete?.(result);
    this.events.onStageComplete?.(2);
    if (result.error) throw new Error(result.error);
  }

  /** 执行完整管线 */
  async run(): Promise<OrchestratorRun> {
    this.status = 'running';
    const startTime = Date.now();

    // 验证管线
    const errors = this.validatePipeline();
    if (errors.length > 0) {
      this.status = 'failed';
      logEngine('error', 'orchestrator.run', '管线校验失败', () => ({ errors }), {
        saveId: this.saveId,
      });
      return this.buildRun(startTime, errors);
    }

    // Phase 8: 组装 Zone — 一次组装，所有 Agent 调用共享
    if (!this.context.zones) {
      this.context.zones = buildZoneContext(this.context);
    }

    // 并行化改造：新一轮清空上一轮残留的侧链簿记（正常路径已清，这里是防御）
    this.pendingSideChains = [];
    this.pendingCharGen = null;
    // CTX-01：本轮交付结算收集器，挂载到 context 供 entity_gen 侧链按 deliveryId 暂存补丁
    this.deliveryCollector = new DeliverySettlementCollector(this.saveId, this.sourceTurnKey);
    this.deliveryOutcomes = [];
    this.deliverySettlementReport = null;
    this.deliveryStageSettled = false;
    this.context.sourceTurnKey = this.sourceTurnKey;
    this.context.deliverySettlementCollector = this.deliveryCollector;

    logEngine(
      'info',
      'orchestrator.run',
      `管线开始：${this.pipeline.stages.length} 个阶段`,
      () => ({
        stages: this.pipeline.stages.map((s) => ({ agents: s.agents, waitFor: s.waitFor })),
        onlyAgents: this.onlyAgents ? [...this.onlyAgents] : null,
        retryOnFail: this.pipeline.retryOnFail,
      }),
      { saveId: this.saveId },
    );

    // 逐阶段执行
    for (let i = 0; i < this.pipeline.stages.length; i++) {
      if (this.cancelled) break;
      const stage = this.pipeline.stages[i];
      this.currentStage = `stage_${i}`;

      // 检查依赖是否满足
      if (!this.stageDependenciesMet(stage)) {
        // 跳过此阶段（上游 Agent 全部失败）
        logEngine(
          'info',
          'orchestrator.stage',
          `阶段 ${i} 跳过：依赖未满足`,
          () => ({ stage: i, agents: stage.agents, waitFor: stage.waitFor, status: 'skipped' }),
          { saveId: this.saveId },
        );
        continue;
      }

      this.events.onStageStart?.(i, stage.agents);
      const stageStart = Date.now();
      logEngine(
        'info',
        'orchestrator.stage',
        `阶段 ${i} 开始：${stage.agents.join(', ')}`,
        () => ({ stage: i, agents: stage.agents, status: 'start' }),
        { saveId: this.saveId },
      );

      try {
        await this.executeStage(stage, i);
        this.assertCurrent();
        this.completedStages.push(`stage_${i}`);
        logEngine(
          'info',
          'orchestrator.stage',
          `阶段 ${i} 完成`,
          () => ({
            stage: i,
            agents: stage.agents,
            status: 'completed',
            durationMs: Date.now() - stageStart,
            results: stage.agents.map((agentId) => {
              const r = this.results.get(agentId);
              return r
                ? { agentId, error: r.error ?? null, duration: r.duration, tokens: r.tokensUsed }
                : { agentId, ran: false };
            }),
          }),
          { saveId: this.saveId },
        );

        // 工坊 P2 (D5): EJS vars 差量在本 stage 的标记处理（= AI 补丁提交）之前落库。
        // 永不让 stage 失败 —— 簿记旁路出问题不该吞掉本轮正文。
        try {
          await this.events.onEjsVarsFlush?.([...stage.agents]);
        } catch (err) {
          console.warn('[Orchestrator] EJS vars 差量提交失败（不阻塞管线）:', err);
        }

        this.assertCurrent();
        this.events.onStageComplete?.(i);

        // Phase 6e: 处理标记 (craft_request / combat_trigger / char_detect)
        await this.processStageMarkers(i);
      } catch (stageError) {
        logEngine(
          this.cancelled ? 'warn' : 'error',
          'orchestrator.stage',
          `阶段 ${i} 失败`,
          () => ({
            stage: i,
            agents: stage.agents,
            status: 'failed',
            cancelled: this.cancelled,
            durationMs: Date.now() - stageStart,
            error: stageError instanceof Error ? stageError.message : String(stageError),
          }),
          { saveId: this.saveId },
        );
        // 并行化改造（2026-08-16）：stage 失败/abort 路径也收尾侧链 —— 不悬空
        // 不产生未处理拒绝；abort 时侧链已响应 abort 信号，allSettled 等它们
        // resolve（毫秒级）。
        if (this.pendingSideChains.length > 0) {
          await Promise.allSettled(this.pendingSideChains);
          this.pendingSideChains = [];
        }
        // Stage failure — if retry is off, stop pipeline
        if (this.cancelled || !this.pipeline.retryOnFail) {
          if (!this.cancelled && !this.deliveryStageSettled && this.deliveryCollector) {
            await this.finalizeUnsettledDeliveriesOnMissingVarsUpdate();
          }
          this.status = 'failed';
          return this.buildRun(startTime);
        }
        // With retry on, continue to next stage (failed agents already recorded)
      }
    }

    // 🔴 并行化改造：await 本回合全部侧链完成（含落库）—— run() 返回后
    // game-pipeline 的 advanceTurn / refreshFromDb 必须看到完整状态（快照
    // 不缺新角色、回读不漏物品）。正常路径的 barrier（vars_update 分支）已经
    // 清空过一次，这里兜底（如 vars_update 未产出或未进入该分支）。
    if (this.pendingSideChains.length > 0) {
      await Promise.allSettled(this.pendingSideChains);
      this.pendingSideChains = [];
    }

    // CTX-01 兜底：若 Stage 2 已收齐交付声明/暂存回执，但 Stage 3 vars_update 未执行（如失败或被跳过），
    // 仍须生成冲突报告，避免沉默丢弃或误进摘要/归档。
    if (!this.cancelled && !this.deliveryStageSettled && this.deliveryCollector) {
      await this.finalizeUnsettledDeliveriesOnMissingVarsUpdate();
    }

    // 🎲 每回合胶水（随机事件 v1 §4.3）：本轮全部落库动作已经跑完，这时候的上下文
    // 才是下一回合注入块要依据的那份。自带 try/catch，永远不影响 run 的状态判定。
    if (!this.cancelled) await this.syncRandomEventsForTurn();

    this.status =
      !this.cancelled && this.completedStages.length > 0 && this.requiredAgentsSucceeded()
        ? 'completed'
        : 'failed';
    logEngine(
      this.status === 'completed' ? 'info' : 'warn',
      'orchestrator.run',
      `管线结束：${this.status}`,
      () => ({
        status: this.status,
        cancelled: this.cancelled,
        completedStages: this.completedStages,
        durationMs: Date.now() - startTime,
      }),
      { saveId: this.saveId },
    );
    return this.buildRun(startTime);
  }

  /** 手动重生成指定 Agent（不影响下游 Agent，保持流程单向性） */
  async regenerateAgent(agentId: string): Promise<AgentResult> {
    const config = this.agentConfigs.get(agentId);
    if (!config) {
      return {
        agentId,
        output: null,
        rawResponse: '',
        tokensUsed: 0,
        cacheHit: false,
        duration: 0,
        error: `Agent "${agentId}" not configured`,
      };
    }

    // 🆕 T3: 手动重生成 → 先使该 Agent 的旧 session 失效，再走现有**完整无状态**请求
    //（skipSession），**不写入** session（设计 §10 适用矩阵 / §8.1「手动重新生成」）。
    // 若不失效，下一轮正常回合 prepare 会复用旧 transcript 把「替代回复」混进正式轮次；
    // 失效后下一轮 prepare 发现 session 已删 → 从当前权威状态重基线（不污染正常回合）。
    const handle = this.sessionHandles.get(agentId);
    if (handle) {
      invalidatePromptSession(handle);
      this.sessionHandles.delete(agentId);
    }

    this.events.onAgentStart?.(agentId, config);
    const result = await this.callAgent(config, { skipSession: true });
    this.results.set(agentId, result);

    if (result.error) {
      this.events.onAgentError?.(agentId, result.error, result);
    } else {
      await this.publishAgentCompletion(result);
    }

    return result;
  }

  // ========== Internal: Stage Execution ==========

  private async executeStage(stage: PipelineStage, _stageIndex: number): Promise<void> {
    const agentsToRun = this.onlyAgents
      ? stage.agents.filter((a) => this.onlyAgents!.has(a))
      : stage.agents;

    // 并行化改造：per-agent 依赖过滤 —— 依赖失败（或从未产出）的 agent 不跑，
    // 但**不连坐**同 stage 其他依赖满足的 agent（旧实现整 stage 一起跳过）。
    const runnable = agentsToRun.filter((agentId) => {
      // daily_check（Phase 3）：战斗会话活跃时暂停 —— 战斗中的周期由战斗回合处理，
      // 脱战日常才结算（照随机事件注入 §13-2 先例）。跳过后其 stage 无产出，
      // processStageMarkers 的 daily_check 分支读到空输出自然 no-op。
      if (agentId === 'daily_check' && this.context.combatActive) return false;
      return this.depsOk(stage, agentId);
    });

    if (runnable.length === 0) return;

    // 并行执行同阶段所有 Agent
    const promises = runnable.map((agentId) => this.executeAgent(agentId));
    const results = await Promise.allSettled(promises);

    // 收集结果
    let hasSuccess = false;
    for (let i = 0; i < runnable.length; i++) {
      const agentId = runnable[i];
      const settled = results[i];

      if (settled.status === 'fulfilled') {
        const result = settled.value;
        this.results.set(agentId, result);
        if (!result.error) {
          hasSuccess = (await this.publishAgentCompletion(result)) || hasSuccess;
        } else {
          this.events.onAgentError?.(agentId, result.error, result);
        }
      } else {
        const result: AgentResult = {
          agentId,
          output: null,
          rawResponse: '',
          tokensUsed: 0,
          cacheHit: false,
          duration: 0,
          error: settled.reason?.message ?? String(settled.reason),
        };
        this.results.set(agentId, result);
        this.events.onAgentError?.(agentId, result.error!, result);
      }
    }

    // If all agents in stage failed, throw to signal stage failure
    if (!hasSuccess && runnable.length > 0) {
      throw new Error(`Stage failed: all ${runnable.length} agent(s) failed`);
    }
  }

  private async executeAgent(agentId: string): Promise<AgentResult> {
    const config = this.agentConfigs.get(agentId);
    if (!config) {
      return {
        agentId,
        output: null,
        rawResponse: '',
        tokensUsed: 0,
        cacheHit: false,
        duration: 0,
        error: `Agent "${agentId}" not found in agentConfigs`,
      };
    }

    if (!config.enabled) {
      // Disabled agents are skipped silently
      return {
        agentId,
        output: null,
        rawResponse: '',
        tokensUsed: 0,
        cacheHit: false,
        duration: 0,
      };
    }

    this.events.onAgentStart?.(agentId, config);
    return this.callAgent(config);
  }

  private async callAgent(
    config: AgentConfig,
    options?: { skipSession?: boolean },
  ): Promise<AgentResult> {
    logEngine(
      'debug',
      'orchestrator.agent',
      `调用 ${config.agentId}`,
      () => {
        const endpoint = this.endpoints.get(config.apiEndpointId);
        // 只记白名单字段：配置里可能挂着回调/信号，端点只记身份不记密钥
        return {
          agentId: config.agentId,
          apiEndpointId: config.apiEndpointId,
          endpoint: endpoint
            ? {
                name: endpoint.name,
                protocol: endpoint.protocol,
                baseUrl: endpoint.baseUrl,
                defaultModel: endpoint.defaultModel,
              }
            : null,
          model: config.model,
          temperature: config.temperature,
          maxTokens: config.maxTokens,
          topP: config.topP,
          frequencyPenalty: config.frequencyPenalty,
          presencePenalty: config.presencePenalty,
          toolsEnabled: config.toolsEnabled,
          presetId: config.presetId,
          historyLayers: config.historyLayers,
          maxRetries: config.maxRetries,
          streaming: !!config.streamCallbacks,
          skipSession: options?.skipSession === true,
          memoryRetrievalMode:
            config.agentId === 'memory_recall' ? this.memoryRetrieval?.mode : undefined,
          storyContextV2: !!this.storyContext,
        };
      },
      { saveId: this.saveId, agentId: config.agentId },
    );
    // Story 上下文新模式（v2）：召回读每回合摘要与阶段归档，结果展开成正文（计划 §9）
    if (config.agentId === 'memory_recall' && this.storyContext) {
      return this.callStoryRecall(config);
    }
    if (config.agentId === 'memory_recall' && this.memoryRetrieval?.mode === 'embedding') {
      const endpoint = this.memoryRetrieval.embeddingEndpoint;
      if (!endpoint) {
        return this.callMemoryRecallLocalFallback(config, 'binding_invalid');
      }
      return this.callMemoryRecallEmbedding(endpoint, config);
    }

    const endpoint = this.endpoints.get(config.apiEndpointId);
    if (!endpoint) {
      return {
        agentId: config.agentId,
        output: null,
        rawResponse: '',
        tokensUsed: 0,
        cacheHit: false,
        duration: 0,
        error: `Endpoint "${config.apiEndpointId}" not found`,
      };
    }

    // 🆕 Phase 8.5 Agentic 路径
    if (config.toolsEnabled) {
      return this.callAgenticAgent(config, endpoint);
    }

    // 构建 messages (Phase 8: 四部分拼接)
    const configsArr = Array.from(this.agentConfigs.values());

    // 🆕 T3: Delta 会话 —— 非 embedding、非 tools 的主 DAG 普通路径先 prepare。
    //    handle===null → 不在 v1 范围（如无有效模板）→ 走现有无状态完整渲染；
    //    options.skipSession（regenerate）→ 跳过 prepare，直接走现有无状态完整请求。
    //    provider 内部自动重试复用同一份 prepared messages，不重复 prepare（设计 §5.3）。
    let messages: ChatRequest['messages'] | null = null;
    let handle: PromptSessionHandle | null = null;
    let promptSessionRevision: number | undefined;
    let promptRebased: boolean | undefined;
    let promptRebaseReason: string | undefined;

    // Story 上下文新模式（v2）：分区组装器每轮从当前状态完整组装，**不**进 Delta 会话
    // （计划 §10.3）。regenerate 同样走这里 —— 新模式没有可续用的旧 transcript。
    if (config.agentId === 'story' && this.storyContext) {
      try {
        const reservedOutput =
          buildLlmRequest({
            protocol:
              endpoint.protocol === 'gemini' || endpoint.protocol === 'anthropic-messages'
                ? endpoint.protocol
                : 'openai-chat',
            model: config.model || endpoint.defaultModel,
            messages: [],
            maxTokens: config.maxTokens,
            stream: false,
            userId: 'budget',
            bodyOverrides: endpoint.bodyOverrides,
            bodyOmitPaths: endpoint.bodyOmitPaths,
          }).outputBudget ?? 0;
        const assembled = await buildStoryContextV2Messages({
          outputReservedTokens: reservedOutput,
          budgetChars: endpoint.contextWindowTokens
            ? Math.max(0, endpoint.contextWindowTokens - reservedOutput) * 1.5
            : undefined,
          ctx: this.context,
          configs: configsArr,
          worldBooks: this.worldBooks,
          presets: this.presets,
          windowTurns: this.storyContext.windowTurns,
          windowBatchTurns: this.storyContext.windowBatchTurns,
          segments: this.storyContext.segments,
          archives: this.storyContext.archives,
          onLore: this.storyContext.onLore,
          selectLore: async (selectionMessages) => {
            const selector = this.agentConfigs.get('lore_select');
            const selectorEndpoint = selector && this.endpoints.get(selector.apiEndpointId);
            if (!selector || !selectorEndpoint) throw new Error('lore_select endpoint unavailable');
            if (config.abortSignal?.aborted) throw new Error('cancelled');
            this.events.onAgentStart?.('lore_select', selector);
            const selectionClient = new AgentClient({
              endpoint: selectorEndpoint,
              agentId: 'lore_select',
              saveId: this.saveId,
              timeout: selector.timeout || selectorEndpoint.timeout,
              maxRetries: selector.maxRetries ?? 0,
              protectedContent: isProtectedContentInstalled(),
            });
            const wireMessages = selectionMessages.map((m) =>
              m.role === 'system'
                ? { ...m, content: [m.content, selector.systemPrompt].filter(Boolean).join('\n\n') }
                : {
                    ...m,
                    content: selector.template?.includes('{{LORE_CATALOG}}')
                      ? selector.template.split('{{LORE_CATALOG}}').join(m.content)
                      : [selector.template, m.content].filter(Boolean).join('\n\n'),
                  },
            );
            const selectionResult = await selectionClient.chat(
              {
                messages: wireMessages,
                model: selector.model || selectorEndpoint.defaultModel,
                temperature: selector.temperature,
                maxTokens: selector.maxTokens,
                topP: selector.topP,
                frequencyPenalty: selector.frequencyPenalty,
                presencePenalty: selector.presencePenalty,
              },
              config.abortSignal,
            );
            selectionResult.agentId = 'lore_select';
            selectionResult.requestMessages = wireMessages;
            await this.events.onAgentComplete?.(selectionResult);
            if (config.abortSignal?.aborted) throw new Error('cancelled');
            if (selectionResult.error) throw new Error(selectionResult.error);
            return selectionResult.rawResponse;
          },
        });
        messages = assembled.messages;
        const outputReserve =
          buildLlmRequest({
            protocol:
              endpoint.protocol === 'gemini' || endpoint.protocol === 'anthropic-messages'
                ? endpoint.protocol
                : 'openai-chat',
            model: config.model || endpoint.defaultModel,
            messages,
            maxTokens: config.maxTokens,
            stream: false,
            userId: 'budget',
            bodyOverrides: endpoint.bodyOverrides,
            bodyOmitPaths: endpoint.bodyOmitPaths,
          }).outputBudget ?? 0;
        assembled.diagnostics.outputReservedTokens = outputReserve;
        if (assembled.diagnostics.budgetCategories) {
          assembled.diagnostics.budgetCategories.outputReserve = {
            chars: 0,
            estimatedTokens: outputReserve,
          };
        }
        try {
          this.storyContext.onAssembled?.(assembled.diagnostics);
        } catch (err) {
          console.warn('[Orchestrator] Story v2 诊断回调失败（不影响本轮）:', err);
        }
        if (
          endpoint.contextWindowTokens &&
          Math.ceil(assembled.diagnostics.totalChars / 1.5) + outputReserve >
            endpoint.contextWindowTokens
        ) {
          throw new Error(
            `上下文超限（含输出预留 ${outputReserve} tokens），分区字符数: ${JSON.stringify(assembled.diagnostics.zoneChars)}`,
          );
        }
      } catch (err) {
        // 组装失败（如 N 非法）按新模式自身的失败处理：本轮 Story 报错，不回落旧组装（T40）
        return {
          agentId: config.agentId,
          output: null,
          rawResponse: '',
          tokensUsed: 0,
          cacheHit: false,
          duration: 0,
          error: `Story 上下文新模式组装失败: ${err instanceof Error ? err.message : String(err)}`,
        };
      }
    }

    // 新模式下每回合总结也不进 Delta：它每轮读的是当前的未结事件与本回合正文，
    // 是一次独立判断，续用上几轮的 transcript 只会让旧回合的正文混进归档判断。
    const v2StatelessSummary = config.agentId === 'memory_summary' && !!this.storyContext;

    if (!messages && !options?.skipSession && !v2StatelessSummary) {
      const prepared = await preparePromptSession({
        saveId: this.saveId,
        agentId: config.agentId,
        ctx: this.context,
        configs: configsArr,
        worldBooks: this.worldBooks,
        presets: this.presets,
        endpointId: config.apiEndpointId,
        model: config.model || endpoint.defaultModel,
        endpointSignature: JSON.stringify({
          protocol: endpoint.protocol ?? 'openai-chat',
          baseUrl: endpoint.baseUrl.trim().replace(/\/+$/u, ''),
          defaultModel: endpoint.defaultModel,
          bodyOverrides: endpoint.bodyOverrides ?? {},
          bodyOmitPaths: endpoint.bodyOmitPaths ?? [],
          revision: endpoint.revision ?? 0,
        }),
        outputBudget: buildLlmRequest({
          protocol:
            endpoint.protocol === 'gemini' || endpoint.protocol === 'anthropic-messages'
              ? endpoint.protocol
              : 'openai-chat',
          model: config.model || endpoint.defaultModel,
          messages: [{ role: 'user', content: 'budget' }],
          maxTokens: config.maxTokens,
          stream: false,
          userId: 'budget',
          bodyOverrides: endpoint.bodyOverrides,
          bodyOmitPaths: endpoint.bodyOmitPaths,
        }).outputBudget,
        // 🆕 T4 接线（设计 §9 / 2026-08-22）：endpoint.contextWindowTokens（可选主动
        //    重基线依据，§8.3）+ config.tailPrompt（该 Agent 单一末尾指令，§6.2）。
        //    两者缺省时 assembler 侧自然回落：不判断 / 不产 tail 标签。
        contextWindowTokens: endpoint.contextWindowTokens,
        tailPrompt: config.tailPrompt,
      });
      if (prepared.handle) {
        messages = prepared.messages;
        handle = prepared.handle;
        this.sessionHandles.set(config.agentId, prepared.handle);
        promptSessionRevision = prepared.handle.revision;
        promptRebased = prepared.rebased;
        promptRebaseReason = prepared.rebaseReason;
      }
    }

    if (!messages) {
      // 无状态路径（不在 v1 范围 / regenerate skipSession）—— 现有完整渲染
      messages = await buildAgentMessagesAsync(
        config.agentId,
        this.context,
        configsArr,
        this.worldBooks,
        this.presets,
        undefined, // localParams: main pipeline agents don't need chain params
      );
      if (!messages) {
        return {
          agentId: config.agentId,
          output: null,
          rawResponse: '',
          tokensUsed: 0,
          cacheHit: false,
          duration: 0,
          error: `No template found for agent "${config.agentId}"`,
        };
      }
    }

    // 🆕 正文 AI 预填充（DeepSeek beta 前缀续写）：story 预设 `settings.prefill` 开启时，
    //    在 wire 消息末尾追加一条 `content: ''` 的 assistant 前缀，种子放进 `reasoning_content`，
    //    模型从该前缀接着续写（DeepSeek `/beta` 的 `prefix: true`）。
    //
    // 🔴 只对 **story** 生效（`config.presetId` 是它的预设真源）；本函数天然无 tools
    //    （agentic 走 `callAgenticAgent`），满足「不得注入 tool call」。
    // 🔴 只走 openai-chat 协议 —— `prefix` / `reasoning_content` 只在那条编解码里透传，
    //    误配到 gemini/anthropic 源时会变成一条含义不明的空 assistant 消息。
    // 🔴 只做**提醒**、不做端点校验 —— endpoint 是否真的是 DeepSeek `/beta` 由玩家在 API
    //    源里配，引擎在这里拦会把「配置没配好」变成「游戏不能玩」。UI 侧有提醒文案。
    // 🔴 追加前先 `ensureUserMessage` 补齐 user：无状态路径（regenerate）可能只有 system，
    //    否则 `buildRequestBody` 会在前缀**之后**补 user，把 assistant 前缀顶到中间。
    //    补完后 `buildRequestBody` 里的 `ensureUserMessage` 命中 hasUser，幂等返回。
    if (
      config.agentId === 'story' &&
      config.presetId &&
      (endpoint.protocol ?? 'openai-chat') === 'openai-chat'
    ) {
      const preset = getPreset(config.presetId, this.presets);
      const prefill = getPresetPrefill(preset);
      if (prefill) {
        // 内容 = 预设末尾那条 assistant 条目；`field` 决定进 content 还是 reasoning_content。
        const prefillMessage =
          prefill.field === 'reasoning_content'
            ? {
                role: 'assistant' as const,
                content: '',
                prefix: true as const,
                reasoning_content: prefill.content,
              }
            : { role: 'assistant' as const, content: prefill.content, prefix: true as const };
        messages = [...ensureUserMessage(messages), prefillMessage];
      }
    }

    const client = new AgentClient({
      endpoint,
      agentId: config.agentId,
      saveId: this.saveId,
      timeout: config.timeout || endpoint.timeout,
      // 🆕 2026-08-16: 重试次数可配置（AgentConfig.maxRetries，设置页 Agent 分区旋钮）。
      // 缺省回退旧布尔语义（retryOnFail=true → 1 次）。外部取消永不重试（AgentClient 内短路）。
      maxRetries: config.maxRetries ?? (config.retryOnFail ? 1 : 0),
      protectedContent: isProtectedContentInstalled(),
    });

    const request: ChatRequest = {
      messages,
      model: config.model || endpoint.defaultModel,
      temperature: config.temperature,
      maxTokens: config.maxTokens,
      topP: config.topP,
      frequencyPenalty: config.frequencyPenalty,
      presencePenalty: config.presencePenalty,
    };

    let result: AgentResult;

    // 🆕 流式路径: 如果配置了 streamCallbacks，使用 chatStream() 逐块输出
    if (config.streamCallbacks) {
      result = await this.callAgentStreaming(client, request, config, handle);
    } else {
      result = await client.chat(request, config.abortSignal);
      // 🆕 T3: 非流式成功 → complete；最终 error/abort → invalidate（设计 §4 / §8.1）。
      if (handle) {
        if (result.error) {
          invalidatePromptSession(handle);
          this.sessionHandles.delete(config.agentId);
        } else {
          completePromptSession(handle, {
            rawResponse: result.rawResponse,
            promptTokens: result.promptTokens,
            cacheHitTokens: result.cacheHitTokens,
            cacheMissTokens: result.cacheMissTokens,
            completionTokens: result.completionTokens,
            nativeAssistant: (
              result as AgentResult & {
                _nativeAssistant?: import('../types/types-api').NativeLlmContent;
              }
            )._nativeAssistant,
          });
        }
      }
    }

    // 🆕 注入请求消息供 debug 面板使用 —— 记录**实际 wire messages**（session 路径 =
    //    prepare 返回的那份，而非规范化前的内部数组；无状态路径 = 现有完整渲染结果）。
    result.requestMessages = messages;

    // 🆕 T3 诊断（设计 §11.2）：promptSessionRevision / promptRebased+reason；
    //    promptTokens 已由 agent-client 解析进 result（若有）。
    if (promptSessionRevision !== undefined) result.promptSessionRevision = promptSessionRevision;
    if (promptRebased !== undefined) result.promptRebased = promptRebased;
    if (promptRebaseReason !== undefined) result.promptRebaseReason = promptRebaseReason;

    // 🆕 Story 正文救援：修正"正文吞进思维链"(raw 空) 与"思维链泄漏进正文"(raw 含前导思维链) 两类 AI 缺陷
    if (config.agentId === 'story') {
      rescueStoryOutput(result);
    }

    return result;
  }

  /**
   * 🆕 流式 Agent 调用 — 使用 chatStream() 逐块回调，
   * 最终组装完整输出为 AgentResult 返回给管线。
   */
  private async callAgentStreaming(
    client: AgentClient,
    request: ChatRequest,
    config: AgentConfig,
    handle: PromptSessionHandle | null = null,
  ): Promise<AgentResult> {
    const startTime = Date.now();
    const callbacks = config.streamCallbacks!;

    return new Promise((resolve) => {
      // 🔴 这个 promise 只由下面的 onComplete / onError 兑现。`chatStream` 自己把每一条
      // 抛出都收进 `settleError` → `callbacks.onError`，所以正常路径上它不会拒绝 ——
      // 但 `onError` 回调**自己**抛出时（或 finally 里出事），拒绝就会漏出来：
      // 那时既没人 resolve 外层 promise（整条管线永久挂起），又多一个未处理拒绝。
      // 这条 catch 是那种情况下唯一的出口。
      void client
        .chatStream(
          request,
          {
            onChunk: (text, isComplete) => {
              callbacks.onChunk(text, isComplete);
            },
            onToolCall: (toolCall) => {
              callbacks.onToolCall?.(toolCall);
            },
            onComplete: (streamResult) => {
              try {
                callbacks.onComplete(streamResult);
              } finally {
                // 🆕 T3: 流式只在形成成功结果后 complete（设计 §4 / §8.1「成功后才推进」）。
                //    provider 内部自动重试成功也走这里 —— 复用同一 prepared messages，不重复 prepare。
                if (handle) {
                  completePromptSession(handle, {
                    rawResponse: streamResult.fullText,
                    // 流式 StreamCallbacks 不携带 prompt_tokens（agent-client 现状）→ undefined 不猜
                    promptTokens: undefined,
                    cacheHitTokens: streamResult.cacheHitTokens,
                    cacheMissTokens: streamResult.cacheMissTokens,
                    completionTokens: streamResult.completionTokens,
                    nativeAssistant: streamResult.nativeAssistant,
                  });
                }
                resolve({
                  agentId: config.agentId,
                  output: streamResult.fullText,
                  rawResponse: streamResult.fullText,
                  reasoning: streamResult.reasoning,
                  tokensUsed: streamResult.tokensUsed,
                  cacheHit: streamResult.cacheHit,
                  cacheHitTokens: streamResult.cacheHitTokens,
                  cacheMissTokens: streamResult.cacheMissTokens,
                  completionTokens: streamResult.completionTokens,
                  duration: streamResult.duration,
                });
              }
            },
            onError: (error) => {
              try {
                callbacks.onError(error);
              } finally {
                // 🆕 T3: 流式最终错误/取消 → invalidate（设计 §4 / §8.1「失败、取消、流中断」）。
                if (handle) {
                  invalidatePromptSession(handle);
                  this.sessionHandles.delete(config.agentId);
                }
                resolve({
                  agentId: config.agentId,
                  output: null,
                  rawResponse: '',
                  tokensUsed: 0,
                  cacheHit: false,
                  duration: Date.now() - startTime,
                  error,
                });
              }
            },
          },
          config.abortSignal,
        )
        .catch((error: unknown) => {
          // 🆕 T3: promise reject（onError 回调自身抛 / finally 里出事）→ invalidate。
          if (handle) {
            invalidatePromptSession(handle);
            this.sessionHandles.delete(config.agentId);
          }
          resolve({
            agentId: config.agentId,
            output: null,
            rawResponse: '',
            tokensUsed: 0,
            cacheHit: false,
            duration: Date.now() - startTime,
            error: error instanceof Error ? error.message : String(error),
          });
        });
    });
  }

  /**
   * 🆕 Phase 8.5: Agentic Agent 执行路径。
   * 使用 chatWithTools() 支持多轮 function calling 循环。
   */
  private async callAgenticAgent(config: AgentConfig, endpoint: ApiEndpoint): Promise<AgentResult> {
    const startTime = Date.now();
    const { tools, allowedToolNames } = resolveAllowedTools(
      getToolsForAgent(config.agentId),
      config.allowedToolIds,
    );
    if (tools.length === 0) {
      // 没有可用工具（含 allowedToolIds: [] 显式禁用全部工具）的 Agent 走普通路径
      return this.callAgent({ ...config, toolsEnabled: false });
    }

    // 构建 messages
    const configsArr = Array.from(this.agentConfigs.values());
    const messages = await buildAgentMessagesAsync(
      config.agentId,
      this.context,
      configsArr,
      this.worldBooks,
      this.presets,
      undefined, // localParams: main pipeline agents don't need chain params
    );
    if (!messages) {
      return {
        agentId: config.agentId,
        output: null,
        rawResponse: '',
        tokensUsed: 0,
        cacheHit: false,
        duration: 0,
        error: `No template found for agent "${config.agentId}"`,
      };
    }

    const client = new AgentClient({
      endpoint,
      agentId: config.agentId,
      saveId: this.saveId,
      timeout: config.timeout || endpoint.timeout,
      // 🆕 2026-08-16: 重试次数可配置（AgentConfig.maxRetries，设置页 Agent 分区旋钮）。
      // 缺省回退旧布尔语义（retryOnFail=true → 1 次）。外部取消永不重试（AgentClient 内短路）。
      maxRetries: config.maxRetries ?? (config.retryOnFail ? 1 : 0),
      protectedContent: isProtectedContentInstalled(),
    });

    const toolContext: ToolExecutionContext = {
      characters: this.context.characters ?? [],
      variables: this.context.variables ?? {},
      saveId: this.saveId,
    };

    const request: ChatRequest = {
      messages,
      model: config.model || endpoint.defaultModel,
      temperature: config.temperature,
      maxTokens: config.maxTokens,
      topP: config.topP,
      frequencyPenalty: config.frequencyPenalty,
      presencePenalty: config.presencePenalty,
      tools,
      tool_choice: 'auto',
    };

    const result = await client.chatWithTools(
      request,
      async (name, args) => {
        if (!allowedToolNames.has(name)) {
          const error = new Error(
            `工具 ${name} 不在 ${config.agentId} 当前允许白名单内，禁止调用。`,
          );
          this.events.onToolCall?.(config.agentId, name, args, { error: error.message });
          throw error;
        }
        try {
          const toolResult = await executeToolCall(name, args, toolContext);
          this.events.onToolCall?.(config.agentId, name, args, toolResult);
          return toolResult;
        } catch (error) {
          this.events.onToolCall?.(config.agentId, name, args, {
            error: error instanceof Error ? error.message : String(error),
          });
          throw error;
        }
      },
      { maxRounds: config.maxToolCallRounds ?? 5, signal: config.abortSignal },
    );

    result.duration = Date.now() - startTime;
    result.requestMessages = messages;
    return result;
  }

  // ========== Internal: Embedding 记忆召回路径 ==========

  /**
   * 使用 Embedding API 做向量相似度召回（不经 LLM）
   * 仅由显式 memoryRetrieval.mode === 'embedding' 进入；模型名不参与运行时猜测。
   */
  private async callMemoryRecallEmbedding(
    endpoint: ApiEndpoint,
    config: AgentConfig,
  ): Promise<AgentResult> {
    const startTime = Date.now();
    const candidateCount = Math.min(
      100,
      Math.max(this.memoryRetrieval?.resultCount ?? 20, this.memoryRetrieval?.candidateCount ?? 20),
    );
    const topK = this.memoryRetrieval?.resultCount ?? 20;
    const query = this.context.userInput || '';
    let embeddingTrace: EmbeddingRequestTrace | undefined;
    let recallDiagnostics: RecallDiagnostics | undefined;

    try {
      if (config.abortSignal?.aborted) {
        throw createAbortError(config.abortSignal);
      }
      const recalled = await recallMemories(
        this.saveId,
        query,
        candidateCount,
        toEmbeddingEndpoint(endpoint),
        config.abortSignal,
        (trace) => {
          embeddingTrace = trace;
        },
        (diagnostics) => {
          recallDiagnostics = diagnostics;
        },
      );
      if (config.abortSignal?.aborted) {
        throw createAbortError(config.abortSignal);
      }

      const { selected, rerankFallback } = await this.rerankRecalled(
        recalled,
        (item) => item.memory.content,
        query,
        topK,
        config.abortSignal,
      );

      // 格式化为与 LLM 路径兼容的输出结构
      const memories = selected.map((r) => ({
        id: r.memory.id,
        relevance: Math.round(r.score * 100) / 100,
        reason:
          r.score > 0 ? `Embedding 余弦相似度: ${r.score.toFixed(3)}` : '无向量，按重要度排序',
      }));

      const output = {
        memories,
        ...(recallDiagnostics?.queryError
          ? {
              retrievalDiagnostic: {
                type: 'upstream_failed',
                message: recallDiagnostics.queryError,
              },
            }
          : {}),
        ...(rerankFallback ? { rerankFallback } : {}),
      };
      const duration = Date.now() - startTime;

      return {
        agentId: config.agentId,
        output,
        rawResponse: JSON.stringify(output),
        tokensUsed: embeddingTrace?.totalTokens ?? 0,
        cacheHit: false,
        cacheMissTokens: embeddingTrace?.promptTokens,
        promptTokens: embeddingTrace?.promptTokens,
        completionTokens: 0,
        requestMessages: [{ role: 'user', content: query }],
        providerRounds: embeddingTrace
          ? [
              {
                round: 1,
                tokensUsed: embeddingTrace.totalTokens ?? 0,
                cacheHit: false,
                cacheMissTokens: embeddingTrace.promptTokens,
                promptTokens: embeddingTrace.promptTokens,
                completionTokens: 0,
                duration: embeddingTrace.completedAt - embeddingTrace.startedAt,
                error: embeddingTrace.error,
              },
            ]
          : undefined,
        duration,
      };
    } catch (err) {
      return {
        agentId: config.agentId,
        output: null,
        rawResponse: '',
        tokensUsed: 0,
        cacheHit: false,
        duration: Date.now() - startTime,
        error: `Embedding 召回失败: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
  }

  /**
   * 可选重排（旧记忆召回与 v2 召回共用）。未配置重排源 / 没有候选 → 原顺序取前 topK；
   * 重排失败 → 同样回落原顺序，并把原因交回调用方记诊断。
   */
  private async rerankRecalled<T>(
    recalled: T[],
    documentOf: (item: T) => string,
    query: string,
    topK: number,
    signal?: AbortSignal,
  ): Promise<{ selected: T[]; rerankFallback?: string }> {
    if (signal?.aborted) {
      throw createAbortError(signal);
    }
    const selected = recalled.slice(0, topK);
    const reranker = this.memoryRetrieval?.rerankerEndpoint;
    if (!reranker || recalled.length === 0) return { selected };
    try {
      const documents: string[] = [];
      const docIndices: number[] = [];
      let remainingCharacters = 100_000;
      for (let i = 0; i < recalled.length; i++) {
        if (remainingCharacters <= 0) break;
        const document = documentOf(recalled[i]).slice(0, remainingCharacters);
        if (!document) continue;
        documents.push(document);
        docIndices.push(i);
        remainingCharacters -= document.length;
      }
      if (documents.length === 0) return { selected };
      const scores = await requestRerank(
        {
          id: reranker.id,
          name: reranker.name,
          kind: 'reranker',
          protocol: 'openai-rerank',
          baseUrl: reranker.baseUrl,
          apiKey: reranker.apiKey,
          defaultModel: reranker.defaultModel,
          models: reranker.models,
          timeoutMs: reranker.timeoutMs ?? reranker.timeout,
          bodyOverrides: reranker.bodyOverrides ?? {},
          bodyOmitPaths: reranker.bodyOmitPaths ?? [],
          headerOverrides: reranker.headerOverrides ?? {},
          transportMode: coerceTransportMode(reranker.transportMode),
          revision: reranker.revision,
        } satisfies RerankerApiSource,
        query,
        documents,
        topK,
        signal,
      );
      if (signal?.aborted) {
        throw createAbortError(signal);
      }
      const mappedScores = scores.map((score) => ({
        ...score,
        index: docIndices[score.index],
      }));
      return { selected: applyRerank(recalled, mappedScores, topK) };
    } catch (error) {
      if (isAbortError(error, signal)) throw error;
      return { selected, rerankFallback: error instanceof Error ? error.message : String(error) };
    }
  }

  // ========== Internal: Story 上下文 v2 召回 ==========

  /**
   * 新模式召回（计划 §9）：先定位（LLM 按编号挑 / Embedding 按向量排），再把选中的记忆
   * 展开成摘要、事件详细记录与来源原文，作为 `memory_recall` 的输出交给前置检查与 Story。
   *
   * 🔴 不进 Delta 会话：候选清单每轮按当前分支重建，续用旧 transcript 会混进失效的编号。
   * 🔴 LLM 失败后按查询有限补取；仍无相关候选时返回空串，诊断经 `onRecall` 回报。
   */
  private async callStoryRecall(config: AgentConfig): Promise<AgentResult> {
    const startTime = Date.now();
    const story = this.storyContext!;
    const mode = this.memoryRetrieval?.mode ?? 'llm';
    const topK = Math.max(1, this.memoryRetrieval?.resultCount ?? 20);
    const history = this.context.history ?? [];
    const candidates = buildStoryRecallCandidates({
      messages: history,
      windowTurns: story.windowTurns,
      windowBatchTurns: story.windowBatchTurns,
      segments: story.segments,
      archives: story.archives,
    });
    const notices: string[] = [];
    const report = (r: Pick<StoryRecallReport, 'status' | 'error' | 'expansion' | 'filter'>) => {
      try {
        story.recall?.onRecall?.({ mode, candidateCount: candidates.length, notices, ...r });
      } catch (err) {
        console.warn('[Orchestrator] Story v2 召回回报失败（不影响本轮）:', err);
      }
    };
    const emptyResult = (extra: Partial<AgentResult> = {}): AgentResult => ({
      tokensUsed: 0,
      rawResponse: '',
      ...extra,
      agentId: config.agentId,
      output: '',
      cacheHit: extra.cacheHit ?? false,
      duration: Date.now() - startTime,
    });

    if (config.abortSignal?.aborted) {
      const error = createAbortError(config.abortSignal).message;
      report({ status: 'failed', error });
      return emptyResult();
    }

    if (candidates.length === 0) {
      report({ status: 'empty' });
      return emptyResult();
    }

    const query = buildStoryRecallQuery({
      userInput: this.context.userInput ?? '',
      messages: history,
      segments: story.segments,
    });
    let picked: StoryRecallCandidate[];
    let result: Partial<AgentResult>;
    let filter: StoryRecallFilterDiagnostics | undefined;
    try {
      const outcome =
        mode === 'embedding'
          ? await this.pickStoryRecallByEmbedding(candidates, query, topK, config, notices)
          : await this.pickStoryRecallByLlm(candidates, query, topK, config, notices);
      filter = 'filter' in outcome ? outcome.filter : undefined;
      if ('error' in outcome) {
        if (config.abortSignal?.aborted || mode !== 'llm') {
          report({ status: 'failed', error: outcome.error, ...(filter ? { filter } : {}) });
          return emptyResult(outcome.result);
        }
        picked = selectStoryRecallQueryFallback(candidates, query, topK);
        if (!picked.length) {
          report({ status: 'failed', error: outcome.error, ...(filter ? { filter } : {}) });
          return emptyResult(outcome.result);
        }
        notices.push(`${outcome.error}；已按当前问题相关性补取 ${picked.length} 条记忆（最多3条）`);
        result = outcome.result ?? {};
      } else {
        if (config.abortSignal?.aborted) {
          const error = createAbortError(config.abortSignal).message;
          report({ status: 'failed', error, ...(filter ? { filter } : {}) });
          return emptyResult(outcome.result);
        }
        picked = outcome.picked;
        result = outcome.result;
      }
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err);
      report({ status: 'failed', error, ...(filter ? { filter } : {}) });
      return emptyResult();
    }

    const expansion = expandStoryRecall({
      selected: picked,
      messages: history,
      windowTurns: story.windowTurns,
      windowBatchTurns: story.windowBatchTurns,
      segments: story.segments,
      rawMode: story.recall?.rawMode ?? 'turn',
      probe: query,
    });
    report({ status: 'ok', expansion: expansion.diagnostics, ...(filter ? { filter } : {}) });
    return {
      tokensUsed: 0,
      rawResponse: '',
      ...result,
      agentId: config.agentId,
      output: expansion.text,
      cacheHit: result.cacheHit ?? false,
      duration: Date.now() - startTime,
    };
  }

  /** v2 召回 · LLM：覆盖后的 memory_recall 提示词读编号清单，返回编号（代码校验）。 */
  private async pickStoryRecallByLlm(
    candidates: StoryRecallCandidate[],
    query: string,
    topK: number,
    config: AgentConfig,
    notices: string[],
  ): Promise<
    | {
        picked: StoryRecallCandidate[];
        result: Partial<AgentResult>;
        filter?: StoryRecallFilterDiagnostics;
      }
    | { error: string; result?: Partial<AgentResult>; filter?: StoryRecallFilterDiagnostics }
  > {
    const endpoint = this.endpoints.get(config.apiEndpointId);
    if (!endpoint) return { error: `Endpoint "${config.apiEndpointId}" not found` };
    const present = this.context.characters.filter((c) => c.present);
    const windowTokens =
      typeof endpoint.contextWindowTokens === 'number' && endpoint.contextWindowTokens > 0
        ? Math.floor(endpoint.contextWindowTokens)
        : undefined;
    const protocol =
      endpoint.protocol === 'gemini' || endpoint.protocol === 'anthropic-messages'
        ? endpoint.protocol
        : 'openai-chat';
    const requestedMaxTokens = config.maxTokens ?? endpoint.defaultParameters?.maxTokens;
    // memory_recall 仅输出编号 JSON；配置了上下文窗口时对输出上限做合理封顶并同步收紧外发 maxTokens，
    // 防止全局默认 maxTokens=65536 使 ≤64K 窗口模型永久跳过 LLM 召回，同时守住
    // 「估算输入 + 实际发往模型的 maxTokens <= windowTokens」的窗口闸门契约。
    const effectiveMaxTokens =
      windowTokens !== undefined && typeof requestedMaxTokens === 'number'
        ? requestedMaxTokens >= windowTokens
          ? Math.min(
              requestedMaxTokens,
              windowTokens >= 2048
                ? Math.min(STORY_RECALL_MAX_OUTPUT_TOKENS, Math.floor(windowTokens * 0.25))
                : Math.max(1, Math.floor(windowTokens * 0.25)),
            )
          : Math.min(requestedMaxTokens, STORY_RECALL_MAX_OUTPUT_TOKENS)
        : requestedMaxTokens;
    // 按实际发出请求的输出上限预留，避免本地预留小于请求体 max_tokens 导致超窗
    const actualOutputTokens =
      buildLlmRequest({
        protocol,
        model: config.model || endpoint.defaultModel,
        messages: [],
        maxTokens: effectiveMaxTokens,
        stream: false,
        userId: 'budget',
        bodyOverrides: endpoint.bodyOverrides,
        bodyOmitPaths: endpoint.bodyOmitPaths,
      }).outputBudget ?? 0;
    const outputReserveTokens = windowTokens !== undefined ? actualOutputTokens : undefined;
    const baseFilter = {
      candidates,
      query,
      userInput: this.context.userInput ?? '',
      characters: present.map((c) => c.name),
      locations: present.map((c) => c.location).filter(Boolean),
    };
    const buildRecallMessages = async (renderedCandidates: string) => {
      this.context.storyRecallCandidates = renderedCandidates;
      return buildAgentMessagesAsync(
        config.agentId,
        this.context,
        Array.from(this.agentConfigs.values()),
        this.worldBooks,
        this.presets,
        undefined,
      );
    };
    const measureWireMessages = (rawMessages: ReadonlyArray<{ role: string; content: string }>) => {
      // 对齐 AgentClient.buildRequestBody 的出口消息变换，避免漏计 ensureUserMessage 追加的触发消息
      const wireMessages = ensureUserMessage(
        filterNsfwMessages(rawMessages, nsfwEnabled()) as ChatRequest['messages'],
      ).map((m) => ({ content: m.content ?? '' }));
      return {
        wireMessages,
        budget: evaluateStoryRecallWindowBudget({
          messages: wireMessages,
          outputReserveTokens: actualOutputTokens,
          contextWindowTokens: windowTokens,
        }),
      };
    };

    let filtered = filterStoryRecallCandidatesForLlm({
      ...baseFilter,
      budget: {
        ...(windowTokens !== undefined ? { contextWindowTokens: windowTokens } : {}),
        ...(outputReserveTokens !== undefined ? { outputReserveTokens } : {}),
      },
    });
    let messages = await buildRecallMessages(filtered.rendered);
    if (!messages) {
      return {
        error: `No template found for agent "${config.agentId}"`,
        filter: filtered.diagnostics,
      };
    }
    let measured = measureWireMessages(messages);
    let filterDiag = attachStoryRecallActualInput(filtered.diagnostics, measured.wireMessages);
    if (windowTokens !== undefined && measured.budget.exceedsWindow) {
      const overheadChars = Math.max(
        0,
        measured.budget.inputChars - filtered.diagnostics.afterChars,
      );
      const maxCandidateChars = Math.max(0, (measured.budget.maxInputChars ?? 0) - overheadChars);
      filtered = filterStoryRecallCandidatesForLlm({
        ...baseFilter,
        budget: {
          contextWindowTokens: windowTokens,
          outputReserveTokens: actualOutputTokens,
          promptOverheadTokens: estimateTokensFromChars(overheadChars),
          maxChars: maxCandidateChars,
        },
      });
      messages = (await buildRecallMessages(filtered.rendered)) ?? messages;
      measured = measureWireMessages(messages);
      filterDiag = attachStoryRecallActualInput(filtered.diagnostics, measured.wireMessages);
    }
    if (windowTokens !== undefined && measured.budget.exceedsWindow) {
      return {
        error: `召回请求超出上下文窗口（估算输入 ${measured.budget.inputEstimatedTokens} + 输出上限 ${actualOutputTokens} > 窗口 ${windowTokens} tokens），已跳过模型调用`,
        filter: filterDiag,
      };
    }
    if (filtered.candidates.length === 0) {
      return {
        error:
          windowTokens !== undefined
            ? `召回窗口剩余预算不足以容纳候选记忆（估算输入 ${measured.budget.inputEstimatedTokens} + 输出上限 ${actualOutputTokens}，窗口 ${windowTokens} tokens），已跳过模型调用`
            : '召回候选预算不足以容纳候选记忆，已跳过模型调用',
        filter: filterDiag,
      };
    }

    const client = new AgentClient({
      endpoint,
      agentId: config.agentId,
      saveId: this.saveId,
      timeout: config.timeout || endpoint.timeout,
      maxRetries: config.maxRetries ?? (config.retryOnFail ? 1 : 0),
      protectedContent: isProtectedContentInstalled(),
    });
    const retryPromptMessage = {
      role: 'user' as const,
      content:
        '上次没有返回有效的召回编号。只返回 <json>{"memories":[{"id":"候选编号"}]}</json>；无需召回时返回 <json>{"memories":[]}</json>。',
    };
    const attempts: AgentResult[] = [];
    let failure = '';
    let lastResult: Partial<AgentResult> | undefined;
    let requestMessages = messages;
    for (let attempt = 0; attempt < 2; attempt++) {
      // 发送前整包核算闸门：确保首次与格式重试均满足 估算输入 + 实际输出上限 <= 窗口
      if (windowTokens !== undefined) {
        const preSend = measureWireMessages(requestMessages);
        if (preSend.budget.exceedsWindow) {
          return {
            error: `召回请求超出上下文窗口（估算输入 ${preSend.budget.inputEstimatedTokens} + 输出上限 ${actualOutputTokens} > 窗口 ${windowTokens} tokens），已跳过模型调用`,
            ...(lastResult ? { result: lastResult } : {}),
            filter: attachStoryRecallActualInput(filtered.diagnostics, preSend.wireMessages),
          };
        }
      }
      const response = await client.chat(
        {
          messages: requestMessages,
          model: config.model || endpoint.defaultModel,
          temperature: config.temperature,
          maxTokens: effectiveMaxTokens,
          topP: config.topP,
          frequencyPenalty: config.frequencyPenalty,
          presencePenalty: config.presencePenalty,
        },
        config.abortSignal,
      );
      response.requestMessages = requestMessages;
      const selection = response.error
        ? null
        : parseStoryRecallSelection(response.rawResponse || '', filtered.candidates, topK);
      failure =
        response.error ??
        (selection ? '' : response.rawResponse.trim() ? '召回输出无法解析' : '召回返回空响应');
      attempts.push({ ...response, error: failure || undefined });
      // Both provider responses count, including the response that failed format validation.
      const sum = (
        field: 'cacheHitTokens' | 'cacheMissTokens' | 'completionTokens' | 'promptTokens',
      ) =>
        attempts.some((r) => r[field] !== undefined)
          ? attempts.reduce((n, r) => n + (r[field] ?? 0), 0)
          : undefined;
      const { error: _error, ...rest } = response;
      const result: Partial<AgentResult> = {
        ...rest,
        tokensUsed: attempts.reduce((n, r) => n + r.tokensUsed, 0),
        cacheHit: attempts.some((r) => r.cacheHit),
        reasoning:
          attempts
            .map((r) => r.reasoning)
            .filter(Boolean)
            .join('\n\n') || undefined,
        cacheHitTokens: sum('cacheHitTokens'),
        cacheMissTokens: sum('cacheMissTokens'),
        promptTokens: sum('promptTokens'),
        completionTokens: sum('completionTokens'),
        providerRounds: attempts.map((r, i) => ({
          round: i + 1,
          tokensUsed: r.tokensUsed,
          cacheHit: r.cacheHit,
          cacheHitTokens: r.cacheHitTokens,
          cacheMissTokens: r.cacheMissTokens,
          promptTokens: r.promptTokens,
          completionTokens: r.completionTokens,
          duration: r.duration,
          error: r.error,
          finishReason: r.finishReason,
        })),
      };
      lastResult = result;
      if (selection) {
        if (selection.unknownRefs.length > 0)
          notices.push(`忽略了清单外的编号：${selection.unknownRefs.join('、')}`);
        const byRef = new Map(filtered.candidates.map((c) => [c.ref, c]));
        return {
          picked: selection.refs.flatMap((ref) => {
            const candidate = byRef.get(ref);
            return candidate ? [candidate] : [];
          }),
          result,
          filter: filterDiag,
        };
      }
      // Network failures already use AgentClient's configured retries; cancellation never retries.
      if (response.error || config.abortSignal?.aborted || attempt === 1)
        return { error: failure, result, filter: filterDiag };

      // 准备格式重试：发送前整包核算，必要时收紧候选；仍超窗则跳过重试并走本地回退
      let nextMessages = [...messages, retryPromptMessage];
      if (windowTokens !== undefined) {
        let retryMeasured = measureWireMessages(nextMessages);
        if (retryMeasured.budget.exceedsWindow) {
          const retryOverheadChars = Math.max(
            0,
            retryMeasured.budget.inputChars - filtered.diagnostics.afterChars,
          );
          const maxRetryCandidateChars = Math.max(
            0,
            (retryMeasured.budget.maxInputChars ?? 0) - retryOverheadChars,
          );
          const retryFiltered = filterStoryRecallCandidatesForLlm({
            ...baseFilter,
            budget: {
              contextWindowTokens: windowTokens,
              outputReserveTokens: actualOutputTokens,
              promptOverheadTokens: estimateTokensFromChars(retryOverheadChars),
              maxChars: maxRetryCandidateChars,
            },
          });
          if (retryFiltered.candidates.length > 0) {
            const retryBaseMessages = await buildRecallMessages(retryFiltered.rendered);
            if (retryBaseMessages) {
              const shrunkNextMessages = [...retryBaseMessages, retryPromptMessage];
              const shrunkMeasured = measureWireMessages(shrunkNextMessages);
              if (!shrunkMeasured.budget.exceedsWindow) {
                filtered = retryFiltered;
                messages = retryBaseMessages;
                nextMessages = shrunkNextMessages;
                retryMeasured = shrunkMeasured;
                filterDiag = attachStoryRecallActualInput(
                  retryFiltered.diagnostics,
                  shrunkMeasured.wireMessages,
                );
              }
            }
          }
        }
        if (retryMeasured.budget.exceedsWindow) {
          return {
            error: `${failure}；格式重试请求超出上下文窗口（估算输入 ${retryMeasured.budget.inputEstimatedTokens} + 输出上限 ${actualOutputTokens} > 窗口 ${windowTokens} tokens），已跳过重试`,
            result,
            filter: filterDiag,
          };
        }
      }
      notices.push(`${failure}，进行一次格式重试`);
      requestMessages = nextMessages;
    }
    return { error: failure, filter: filterDiag };
  }

  /** v2 召回 · Embedding：复用旧召回的向量核与重排；没有向量的候选按时间先后兜底。 */
  private async pickStoryRecallByEmbedding(
    candidates: StoryRecallCandidate[],
    query: string,
    topK: number,
    config: AgentConfig,
    notices: string[],
  ): Promise<{ picked: StoryRecallCandidate[]; result: Partial<AgentResult> }> {
    const requestMessages: AgentResult['requestMessages'] = [{ role: 'user', content: query }];
    if (config.abortSignal?.aborted) {
      throw createAbortError(config.abortSignal);
    }
    const endpoint = this.memoryRetrieval?.embeddingEndpoint;
    if (!endpoint) {
      notices.push('Embedding 召回绑定源无效，已按时间先后兜底');
      return {
        picked: rankStoryRecallFallback(candidates).slice(0, topK),
        result: { requestMessages },
      };
    }
    const candidateCount = Math.min(
      100,
      Math.max(topK, this.memoryRetrieval?.candidateCount ?? 20),
    );
    let trace: EmbeddingRequestTrace | undefined;
    let diagnostics: RecallDiagnostics | undefined;
    const recalled = await recallByEmbedding(
      candidates.map((c) => ({ item: c, embedding: c.embedding, embeddingMeta: c.embeddingMeta })),
      query,
      candidateCount,
      toEmbeddingEndpoint(endpoint),
      rankStoryRecallFallback,
      config.abortSignal,
      (t) => {
        trace = t;
      },
      (d) => {
        diagnostics = d;
      },
    );
    if (config.abortSignal?.aborted) {
      throw createAbortError(config.abortSignal);
    }
    if (diagnostics?.queryError) {
      notices.push(`查询向量生成失败，已按时间先后兜底：${diagnostics.queryError}`);
    } else if (diagnostics) {
      const unusable = diagnostics.missing + diagnostics.incompatible + diagnostics.invalid;
      if (unusable > 0) notices.push(`${unusable} 条候选没有可比向量，按时间先后补位`);
    }
    const { selected, rerankFallback } = await this.rerankRecalled(
      recalled,
      (r) => r.item.text,
      query,
      topK,
      config.abortSignal,
    );
    if (config.abortSignal?.aborted) {
      throw createAbortError(config.abortSignal);
    }
    if (rerankFallback) notices.push(`重排失败，沿用向量排序：${rerankFallback}`);
    const output = {
      memories: selected.map((r) => ({
        id: r.item.ref,
        relevance: Math.round(r.score * 100) / 100,
        source: r.source,
      })),
    };
    return {
      picked: selected.map((r) => r.item),
      result: {
        rawResponse: JSON.stringify(output),
        requestMessages,
        tokensUsed: trace?.totalTokens ?? 0,
        cacheMissTokens: trace?.promptTokens,
        promptTokens: trace?.promptTokens,
        completionTokens: 0,
        providerRounds: trace
          ? [
              {
                round: 1,
                tokensUsed: trace.totalTokens ?? 0,
                cacheHit: false,
                cacheMissTokens: trace.promptTokens,
                promptTokens: trace.promptTokens,
                completionTokens: 0,
                duration: trace.completedAt - trace.startedAt,
                error: trace.error,
              },
            ]
          : undefined,
      },
    };
  }

  private async callMemoryRecallLocalFallback(
    config: AgentConfig,
    type: 'binding_invalid' | 'disabled',
  ): Promise<AgentResult> {
    const startTime = Date.now();
    const topK = this.memoryRetrieval?.resultCount ?? 20;
    const recalled = await recallMemoriesLocally(this.saveId, topK);
    const output = {
      memories: recalled.map((item) => ({
        id: item.memory.id,
        relevance: 0,
        reason: '未使用远端向量，按重要度与时间排序',
      })),
      retrievalDiagnostic: {
        type,
        message:
          type === 'binding_invalid'
            ? 'Embedding 召回绑定源无效，已使用本地兜底'
            : 'Embedding 召回未启用',
      },
    };
    return {
      agentId: config.agentId,
      output,
      rawResponse: JSON.stringify(output),
      tokensUsed: 0,
      cacheHit: false,
      completionTokens: 0,
      requestMessages: [{ role: 'user', content: this.context.userInput || '' }],
      duration: Date.now() - startTime,
    };
  }

  // ========== Internal: Validation ==========

  /** 验证管线 DAG 合法性 */
  private validatePipeline(): string[] {
    const errors: string[] = [];
    const knownAgents = new Set(this.agentConfigs.keys());

    // 注册内置 Agent（即使未配置，含 Phase 6e 新增 + Phase 10 重命名）
    for (const id of [
      'memory_recall',
      'plot_pre_check',
      'story',
      'request_dispatcher',
      'daily_check',
      'vars_update',
      'memory_summary',
      'plot_post_check',
      'plot_outline',
      'plot_check',
      'plot_correct',
      'craft_gen',
      'entity_gen',
      'combat_summary',
    ]) {
      knownAgents.add(id);
    }

    const producedSoFar = new Set<string>();

    for (let i = 0; i < this.pipeline.stages.length; i++) {
      const stage = this.pipeline.stages[i];

      // 检查 Agent 是否已知
      for (const agentId of stage.agents) {
        if (!knownAgents.has(agentId)) {
          errors.push(`Stage ${i}: unknown agent "${agentId}"`);
        }
      }

      // 检查依赖是否可满足
      for (const dep of stage.waitFor) {
        if (!knownAgents.has(dep)) {
          errors.push(`Stage ${i}: depends on unknown agent "${dep}"`);
        } else if (!producedSoFar.has(dep)) {
          errors.push(`Stage ${i}: depends on "${dep}" which is not produced before stage ${i}`);
        }
      }

      // 并行化改造：per-agent 依赖覆盖的合法性校验
      for (const [agentId, deps] of Object.entries(stage.agentWaitFor ?? {})) {
        if (!stage.agents.includes(agentId)) {
          errors.push(`Stage ${i}: agentWaitFor 声明了非本 stage 的 agent "${agentId}"`);
        }
        for (const dep of deps) {
          if (!knownAgents.has(dep)) {
            errors.push(`Stage ${i}: agent "${agentId}" depends on unknown agent "${dep}"`);
          } else if (!producedSoFar.has(dep)) {
            errors.push(
              `Stage ${i}: agent "${agentId}" depends on "${dep}" which is not produced before stage ${i}`,
            );
          }
        }
      }

      // 将本阶段 Agent 加入已产出集合
      for (const agentId of stage.agents) {
        producedSoFar.add(agentId);
      }
    }

    return errors;
  }

  /**
   * per-agent 依赖判定（并行化改造 2026-08-16）：某 agent 的依赖满足与否只看
   * 它自己声明的 deps（`agentWaitFor[agentId]` 优先，缺省回退 stage.waitFor）。
   * 一个 agent 的依赖失败只跳过它自己 —— 这是「memory_summary 失败不连坐
   * vars_update」的结构保证（管线重排后两者同 stage，旧整 stage 判定会把
   * 整回合状态静默丢掉）。
   */
  private depsOk(stage: PipelineStage, agentId: string): boolean {
    const deps = stage.agentWaitFor?.[agentId] ?? stage.waitFor;
    if (!deps || deps.length === 0) return true;
    for (const dep of deps) {
      const result = this.results.get(dep);
      // Dependency met if result exists and has no error (or was skipped via disabled)
      if (!result || result.error) {
        return false;
      }
    }
    return true;
  }

  /** 检查阶段是否还有可运行的 Agent（至少一个依赖满足）；全部不满足才跳过整 stage */
  private stageDependenciesMet(stage: PipelineStage): boolean {
    if (!stage.waitFor || stage.waitFor.length === 0) return true;
    return stage.agents.some((agentId) => this.depsOk(stage, agentId));
  }

  /** 必需 Agent 必须存在、无错误，且产出非 null/undefined/空白字符串。 */
  private requiredAgentsSucceeded(): boolean {
    for (const agentId of this.pipeline.requiredAgents ?? []) {
      const result = this.results.get(agentId);
      if (!result || result.error || result.output == null) return false;
      if (typeof result.output === 'string' && result.output.trim() === '') return false;
    }
    return true;
  }

  /** 完成处理属于阶段提交的一部分；失败时不得让下游消费未提交的结果。 */
  private async publishAgentCompletion(result: AgentResult): Promise<boolean> {
    try {
      this.assertCurrent();
      // v2 JSON 保留 raw；占位符只在读取时投影，不覆盖解析来源。
      this.context.agentOutputs!.set(
        result.agentId,
        this.storyContext && result.agentId === 'memory_summary'
          ? result.rawResponse
          : result.output,
      );
      await this.events.onAgentComplete?.(result);
      this.assertCurrent();
      return true;
    } catch (error) {
      const message = `Agent completion handler failed: ${
        error instanceof Error ? error.message : String(error)
      }`;
      result.error = message;
      this.context.agentOutputs!.delete(result.agentId);
      this.events.onAgentError?.(result.agentId, message, result);
      return false;
    }
  }

  // ========== Internal: Marker Processing (Phase 6e) ==========

  /**
   * 在 Stage 完成后处理 XML 标记。
   * - Stage 1 (story) 后: 暂存 craft_request 和 combat_trigger
   * - Stage 2 (vars_update) 后: 先 char_detect → 再 craft → 最后 combat
   *
   * Phase 8.5: craft_request 由阻塞型改为延迟型（对齐 combat_trigger）。
   * 延迟理由: 制作可能依赖 char_gen 生成的 NPC（如铁匠），且统一在 Stage 2 执行可并行 batched。
   */
  private async processStageMarkers(stageIndex: number): Promise<void> {
    this.assertCurrent();
    // Phase 10: Chain agents that need localParams (craft_gen, char_gen, item_gen)
    // receive them via the chain orchestrators (craft-gen-chain.ts, char-gen-agent.ts).
    // The orchestrator callbacks pass localParams directly to buildAgentMessages().
    // Stage 1 (story): 暂存旧格式 markers + 向后兼容
    if (this.isStoryStage(stageIndex)) {
      const storyOutput = this.getAgentOutputText('story');
      if (!storyOutput) return;

      const scanResult = scanMarkers(storyOutput);
      logEngine(
        'debug',
        'orchestrator.markers',
        `story 标记 ${scanResult.markers.length} 个`,
        () => ({ stage: stageIndex, source: 'story', markers: scanResult.markers }),
        { saveId: this.saveId, agentId: 'story' },
      );

      // 旧格式 craft_request（仍从 story 扫描，向后兼容）
      const craftMarkers = scanResult.markers.filter(
        (m): m is CraftRequestMarker => m.type === 'craft_request',
      );
      if (craftMarkers.length > 0) {
        this.pendingCraftMarkers.push(...craftMarkers);
      }

      // M5.1: combat_trigger 改由 request_dispatcher 输出（Stage 2 扫描），story 不再输出战斗标记

      // 🎵 play_audio: 就地触发，不暂存也不 await —— 配乐是旁路，不进管线时序
      const audioMarkers = scanResult.markers.filter(
        (m): m is PlayAudioMarker => m.type === 'play_audio',
      );
      const lastAudio = audioMarkers[audioMarkers.length - 1];
      if (lastAudio && this.events.onPlayAudio) {
        try {
          void Promise.resolve(this.events.onPlayAudio(lastAudio, storyOutput)).catch(() => {});
        } catch {
          // 换歌失败不该让这一轮叙事失败
        }
      }

      // 🖼 scene_image: 就地触发，不 await —— 出图是旁路，5–60 秒的等待不进管线时序。
      // 🔴 **只在这里触发一次**，历史消息永不重扫（D15，见 onSceneImage 的文档）。
      const sceneMarkers = scanResult.markers.filter(
        (m): m is SceneImageMarker => m.type === 'scene_image',
      );
      if (sceneMarkers.length > 0 && this.events.onSceneImage) {
        try {
          void Promise.resolve(this.events.onSceneImage(sceneMarkers, storyOutput)).catch(() => {});
        } catch {
          // 画不出插画不该让这一轮叙事失败
        }
      }

      // 🎲 event_trigger: 就地触发并**等它落完库**。**只取第一条**（提示词教的是
      // 「至多触发一个」），且名字为空的不算数 —— 拿空串去结算只会在日志里留一条
      // 「不在候选池」的假警报。
      //
      // 🔴 **必须 await**（2026-08-16 审查修复）：结算走的是
      //    `getProfile → 改 → updateProfile`，写的是**整条 SaveProfile 记录**；而 Stage 2 的提交
      //    与本轮末尾的 `syncRandomEventsForTurn` 也各自从自己那份副本整条写回去。不等它，
      //    三处就在竞争同一条记录，最后写的那个赢 —— 表现是「触发结算丢了」或者更糟
      //    「本回合的 gameTime / variables 被回滚」，而且完全不报错。
      //    等待成本是一次 Dexie 写（毫秒级），与出图/配乐那两条真正耗时的旁路不同。
      const eventMarkers = scanResult.markers.filter(
        (m): m is EventTriggerMarker => m.type === 'event_trigger',
      );
      const firstEvent = eventMarkers.find((m) => (m.name ?? '').length > 0);
      if (firstEvent && this.events.onEventTrigger) {
        try {
          await this.events.onEventTrigger(firstEvent.name as string);
        } catch (err) {
          // 事件记不上账不该让这一轮叙事失败（warn-only 语义不变，只是不再丢时序）
          console.warn('[Orchestrator] 随机事件触发结算失败（不阻塞本轮）:', err);
        }
      }
    }

    // Stage 2 (request_dispatcher): 扫描调度器输出 + 处理所有 request
    if (this.isDispatcherStage(stageIndex)) {
      const varsOutput = this.getAgentOutputText('request_dispatcher');
      if (!varsOutput) return;

      // Step A: 从 varsOutput 提取 <json> 块内容（正则直接提取，不依赖 scanMarkers）
      const jsonMatch = varsOutput.match(/<json>([\s\S]*?)<\/json>/);
      const jsonText = jsonMatch ? jsonMatch[1].trim() : '';

      // Step B: scanMarkers 提取所有 request 标签
      const scanResult = scanMarkers(varsOutput);
      logEngine(
        'debug',
        'orchestrator.markers',
        `request_dispatcher 标记 ${scanResult.markers.length} 个`,
        () => ({
          stage: stageIndex,
          source: 'request_dispatcher',
          hasJsonBlock: !!jsonMatch,
          markers: scanResult.markers,
        }),
        { saveId: this.saveId, agentId: 'request_dispatcher' },
      );
      const markers = scanResult.markers;
      const questUpdateMarkers = scanQuestUpdateRequests(varsOutput);
      const entityGenMarkers = markers.filter(
        (m): m is EntityGenRequestMarker => m.type === 'entity_gen_request',
      );
      const charUpdateMarkers = markers.filter(
        (m): m is CharUpdateRequestMarker => m.type === 'char_update_request',
      );
      const itemUpdateMarkers = markers.filter(
        (m): m is ItemUpdateRequestMarker => m.type === 'item_update_request',
      );
      const craftGenMarkers = markers.filter(
        (m): m is CraftGenRequestMarker => m.type === 'craft_gen_request',
      );

      // Step C: 解析 <json> 块中的全局变量 → StatePatch（先执行；带 deliveryId 的暂存到 Stage 3 原子结算）
      const dispatcherJson = jsonText ? this.parseStageJson(jsonText, 'request_dispatcher') : null;
      let deltaTime: number | undefined;
      let translatedDispatcher: import('../types/types').StatePatch[] = [];
      if (dispatcherJson) {
        const parsed = dispatcherJson;
        // Q-19: 纯翻译搬进 vars-update-translator；这里只剩「抠块 → 翻译 → 落库」。
        // delta_time 不产 patch（它走 applyTimeAdvance），由翻译层一并带出来。
        translatedDispatcher = this.buildPatches('request_dispatcher', () => {
          const out = buildDispatcherPatches(parsed);
          deltaTime = out.deltaTime;
          return out.patches;
        });
      }

      const collector =
        this.deliveryCollector ??
        (this.deliveryCollector = new DeliverySettlementCollector(this.saveId, this.sourceTurnKey));
      this.context.deliverySettlementCollector = collector;
      const { independentDispatcherPatches } = collector.recordDispatcherDeclarations({
        dispatcherPatches: translatedDispatcher,
        itemUpdateMarkers,
        charUpdateMarkers,
        entityGenMarkers,
        questUpdateMarkers,
      });

      if (collector.standaloneValidationErrors.length > 0) {
        this.events.onStateCommitError?.(
          'request_dispatcher:item_update',
          collector.standaloneValidationErrors,
        );
      }

      if (dispatcherJson) {
        await this.commitPatches(independentDispatcherPatches, 'request_dispatcher');

        if (deltaTime !== undefined) {
          await this.advanceTime(deltaTime, 'request_dispatcher');
          // daily_check（Phase 3）：把本轮推进的分钟写进 ctx，供 {{DELTA_TIME}} 在
          // 紧随其后的 daily_check stage 读取（时间推进在 buildContext 之后，故不能在那里供值）。
          this.context.deltaTimeMinutes = deltaTime;
        }

        // 🗺 提交后胶水（地图 v1 §8.2 / 裁定 §12-8）：dispatcher 刚把 `sys.旅行目的地` 落库、
        // 时间也刚推进过，在途旗要基于**这两者之后**的状态算 —— 顺序不能提前。
        // 它自己就是 no-op 安全的（没装地图包 / 目的地为空 / 落位失败一律不写），所以不加条件。
        await this.syncMapJourney('request_dispatcher');
      }

      // Step C: 新格式 request 标签 → 并行回调
      // 🔴 2026-10-02 硬改名：char_gen_request + item_gen_request 合并为 entity_gen_request。
      const promises: Promise<void>[] = [];
      let entityGenPromise: Promise<void> | null = null;

      if (entityGenMarkers.length > 0 && this.events.onEntityGenRequest) {
        const linkedDeliveryIds = [
          ...new Set(
            entityGenMarkers
              .map((m) => collector.resolveEntityGenDeliveryId(m))
              .filter((id): id is string => !!id),
          ),
        ];
        entityGenPromise = Promise.resolve(
          this.events.onEntityGenRequest(entityGenMarkers, varsOutput, this.context),
        )
          .then(() => {
            for (const dId of linkedDeliveryIds) collector.markEntityGenCompleted(dId);
          })
          .catch((err) => {
            const msg = err instanceof Error ? err.message : String(err);
            for (const dId of linkedDeliveryIds) {
              collector.recordStageFailure(dId, 'entity_gen', `回执/奖励实体生成失败：${msg}`);
            }
            throw err;
          });
        promises.push(entityGenPromise);
      }
      if (itemUpdateMarkers.length > 0 && this.events.onItemUpdateRequest) {
        promises.push(this.events.onItemUpdateRequest(itemUpdateMarkers, varsOutput, this.context));
      }
      if (craftGenMarkers.length > 0 && this.events.onCraftGenRequest) {
        promises.push(this.events.onCraftGenRequest(craftGenMarkers, varsOutput, this.context));
      }

      // 🔴 并行化改造（2026-08-16）：侧链**不 await** —— LLM 调用（无副作用）
      // 与 vars_update / plot_post_check 的 LLM 并行；落库经 state-write-queue
      // 串行（state-manager 收编）。收尾点：vars_update barrier（下方）、
      // combat 分支（只等角色生成）、run() 末尾与失败/abort 路径。
      if (promises.length > 0) {
        this.pendingSideChains.push(...promises);
        // combat 分支必须等「角色生成」那条侧链（参战方新角色先生成，原串行语义）。
        // 单回调里角色与物品同批 —— 只要这批含角色 marker 就记下整条 promise（等它即等角色）。
        if (
          entityGenPromise &&
          entityGenMarkers.some((m) => m.attributes.entityType === 'character')
        ) {
          this.pendingCharGen = entityGenPromise;
        }
      }

      // Step D: 旧格式 craft/combat（向后兼容）
      const dispatcherStoryOutput = this.getAgentOutputText('story') ?? '';
      if (this.pendingCraftMarkers.length > 0 && this.events.onCraftRequest) {
        let modifiedOutput = dispatcherStoryOutput;
        for (const marker of this.pendingCraftMarkers) {
          const craftResult = await this.events.onCraftRequest(marker, modifiedOutput);
          if (craftResult) {
            modifiedOutput =
              modifiedOutput.slice(0, marker.position) +
              craftResult +
              modifiedOutput.slice(marker.position + marker.rawContent.length);
            const lengthDiff = craftResult.length - marker.rawContent.length;
            if (lengthDiff !== 0) {
              for (const m of this.pendingCraftMarkers) {
                if (m.position > marker.position) {
                  m.position += lengthDiff;
                }
              }
            }
          }
        }
        this.context.agentOutputs!.set('story', modifiedOutput);
        this.pendingCraftMarkers = [];
      }

      // M5.1: combat_trigger 现从 dispatcher 输出扫描（与其他 request 标签同源）
      const combatMarkers = markers.filter(
        (m): m is CombatTriggerMarker => m.type === 'combat_trigger',
      );
      if (combatMarkers.length > 0 && this.events.onCombatTrigger) {
        // 🔴 并行化改造：显式等 char_gen 侧链 —— 原串行语义靠上方的
        // `Promise.all` 保证「参战方新角色先生成再开战」，现在只等这一条
        // （item/craft 与战斗无因果，不等）。侧链已在飞，等的是收尾。
        if (this.pendingCharGen) {
          await Promise.allSettled([this.pendingCharGen]);
        }
        for (const marker of combatMarkers) {
          await this.events.onCombatTrigger(marker, dispatcherStoryOutput);
        }
      }
    }

    // Stage 2.5 (daily_check): 周期/条件结算 → StatePatch。
    // 时间推进已在上一 stage（dispatcher）完成，本 stage 只把 AI 的结算结果落库。
    if (this.isDailyCheckStage(stageIndex)) {
      const output = this.getAgentOutputText('daily_check');
      if (!output) return;

      const jsonMatch = output.match(/<json>([\s\S]*?)<\/json>/);
      const parsed = jsonMatch ? this.parseStageJson(jsonMatch[1], 'daily_check') : null;
      if (parsed) {
        const patches = this.buildPatches('daily_check', () => buildDailyCheckPatches(parsed));
        await this.commitPatches(patches, 'daily_check');
      }
    }

    // Stage 3 (vars_update): 解析执行器输出 → StatePatch
    if (this.isVarsUpdateStage(stageIndex)) {
      const varsOutput = this.getAgentOutputText('vars_update');
      if (!varsOutput) return;

      // 🔴 回合级 barrier（并行化改造 2026-08-16）：vars_update 的 <json> 可能
      // 按名引用本回合 char_gen 新建的 NPC（如给它 set_location / 好感度）——
      // 侧链落库必须先完成，否则 resolveCharacter 抛「角色不存在」，patch 失败
      // 上浮系统消息。侧链 LLM 已与 vars_update 的 LLM 并行重叠，这里等的是
      // 收尾（侧链若仍在飞则等完整完成，这是语义保真的不二之选）。
      if (this.pendingSideChains.length > 0) {
        await Promise.allSettled(this.pendingSideChains);
        this.pendingSideChains = [];
      }

      // Step A: 提取 <json> 块 → 解析 char ops + item ops → StatePatch（暂不提前落库）
      // Q-14: 只 parse 一次，下面的 quests 分支复用同一个 parsed —— 旧实现把同一段
      // 文本 parse 两遍，两次的失败还分别落进两个不同的 catch，报出两条不同的话。
      const jsonMatch = varsOutput.match(/<json>([\s\S]*?)<\/json>/);
      const varsJson = jsonMatch ? this.parseStageJson(jsonMatch[1], 'vars_update') : null;
      let varsPatches: import('../types/types').StatePatch[] = [];
      let translationIssues: import('../variables/vars-update-translator').VarsUpdateTranslationIssue[] =
        [];
      if (varsJson) {
        const parsed = varsJson;
        varsPatches = this.buildPatches('vars_update', () => {
          const out = buildVarsUpdatePatchesWithIssues(parsed);
          translationIssues = out.issues;
          return out.patches;
        });
      }

      // Step B: 提取 <status_effects> 块 → 解析效果定义
      const seMatch = varsOutput.match(/<status_effects>([\s\S]*?)<\/status_effects>/);
      let statusEffectPatches: import('../types/types').StatePatch[] = [];
      if (seMatch) {
        const { parseStatusEffectsXML } = await import('./entity-gen-parse');
        statusEffectPatches = this.buildPatches('vars_update:status_effects', () =>
          parseStatusEffectsXML(seMatch[1].trim()).map((e) => ({
            op: 'add_status_effect' as const,
            target: `characters.${e.owner}`,
            value: e,
            metadata: { source: 'vars_update:status_effects' },
          })),
        );
      }

      // Step C: 提取 <json> 中 quests 块 → StatePatch (Phase 10g)
      let questPatches: import('../types/types').StatePatch[] = [];
      if (varsJson?.quests) {
        const quests = varsJson.quests;
        questPatches = this.buildPatches('vars_update:quests', () => buildQuestPatches(quests));
      }

      // CTX-01 第 3 步：收齐 dispatcher/entity_gen/vars_update/quests 后拆分交付事务与独立变更
      const collector =
        this.deliveryCollector ??
        (this.deliveryCollector = new DeliverySettlementCollector(this.saveId, this.sourceTurnKey));
      const currentCharacters = await this.loadCurrentCharactersForSettlement();
      const currentProfile = await this.loadCurrentProfileForSettlement();
      const plan = buildDeliverySettlementPlan({
        collector,
        varsPatches,
        statusEffectPatches,
        questPatches,
        translationIssues,
        currentCharacters,
        currentProfile,
      });
      this.deliveryStageSettled = true;

      for (const warning of plan.warnings) {
        console.warn('[Orchestrator] 交付结算告警:', warning);
      }

      // 保留未被归入任何交付 bundle.preflightErrors 的独立 vars_update 翻译校验错误
      const absorbedErrorCounts = new Map<string, number>();
      for (const bundle of plan.bundles) {
        for (const err of bundle.preflightErrors) {
          absorbedErrorCounts.set(err, (absorbedErrorCounts.get(err) ?? 0) + 1);
        }
      }
      const standaloneTranslationErrors: string[] = [];
      for (const issue of translationIssues) {
        const remaining = absorbedErrorCounts.get(issue.message) ?? 0;
        if (remaining > 0) {
          absorbedErrorCounts.set(issue.message, remaining - 1);
          continue;
        }
        standaloneTranslationErrors.push(issue.message);
      }
      if (standaloneTranslationErrors.length > 0) {
        this.events.onStateCommitError?.('vars_update', standaloneTranslationErrors);
      }

      // 1) 交付事务组：先 PatchRehearsal 预演，再在写锁内复核并按 commitDomainCommand 原子提交
      if (plan.bundles.length > 0) {
        await this.commitDeliveryBundles(plan.bundles, currentCharacters);
      }

      // 2) 独立变更：严格保留现有提交方式（按来源分批走 commitChatState）
      if (plan.bundles.length === 0) {
        await this.commitPatches(varsPatches, 'vars_update');
        await this.commitPatches(
          statusEffectPatches.map((p) => ({
            ...p,
            metadata: { ...(p.metadata ?? {}), source: 'vars_update' },
          })),
          'vars_update:status_effects',
        );
        await this.commitPatches(questPatches, 'vars_update:quests');
      } else {
        const statusSet = new Set(statusEffectPatches);
        const questSet = new Set(questPatches);
        const indepVars: import('../types/types').StatePatch[] = [];
        const indepStatus: import('../types/types').StatePatch[] = [];
        const indepQuests: import('../types/types').StatePatch[] = [];
        for (const p of plan.independentPatches) {
          if (statusSet.has(p)) {
            indepStatus.push({ ...p, metadata: { ...(p.metadata ?? {}), source: 'vars_update' } });
          } else if (questSet.has(p)) {
            indepQuests.push(p);
          } else {
            indepVars.push(p);
          }
        }
        await this.commitPatches(indepVars, 'vars_update');
        await this.commitPatches(indepStatus, 'vars_update:status_effects');
        await this.commitPatches(indepQuests, 'vars_update:quests');
      }
    }
  }

  // ========== 失败回执（Q-14） ==========
  //
  // 从 AI 文本走到状态落库要过三道，**每道各有各的回执，不许混成一条**：
  //   ① JSON 解析失败       → parseStageJson   ：AI 没输出合法 JSON
  //   ② patch 装配失败      → buildPatches     ：JSON 合法但结构不是约定的形状
  //   ③ 落库抛异常          → commitPatches    ：Dexie 写失败 / 校验器 throw
  //
  // 旧实现三处 try 都从 `JSON.parse` 一路包到 `await sm.commitChatState()`，catch 还是
  // 无参的，于是 ③ 会印成「<json> 解析失败」并把异常整个丢掉，专为把落库失败上浮给 UI
  // 才存在的 `onStateCommitError` 也不触发。真机 debug loop 看见这条会去改 prompt，
  // 而实际该查的是 StateManager —— 掉状态且界面无提示，是最贵的一类误导。

  /** 读取用于交付预演的当前角色快照：优先数据库权威状态，无数据时回落 context.characters */
  private async loadCurrentCharactersForSettlement(): Promise<
    import('../types/types').CharacterState[]
  > {
    try {
      const { getCharacters } = await import('../persistence/database');
      const dbChars = await getCharacters(this.saveId);
      if (dbChars.length > 0) return dbChars;
    } catch {
      // 单测未初始化 Dexie 时回落内存上下文快照
    }
    return this.context.characters ?? [];
  }

  /** 读取用于交付预演的当前存档 profile（用于读取实时 FP 与已结算去重账本） */
  private async loadCurrentProfileForSettlement(): Promise<
    import('../types/types').SaveProfile | null
  > {
    try {
      const { getProfile } = await import('../state/save-profile');
      return await getProfile(this.saveId);
    } catch {
      // 单测未初始化 Dexie 时返回 null
      return null;
    }
  }

  /**
   * CTX-01 第 3/4 步：执行全部交付事务组（先 PatchRehearsal 预演，再进写锁复核并原子提交），
   * 生成并派发 `TurnDeliverySettlementReport`。
   */
  private async commitDeliveryBundles(
    bundles: readonly DeliveryBundlePlan[],
    currentCharacters: readonly import('../types/types').CharacterState[],
  ): Promise<void> {
    this.assertCurrent();
    const { createStateManager } = await import('../state/state-manager');
    this.assertCurrent();
    const sm = createStateManager(this.saveId);

    let latestCharacters: readonly import('../types/types').CharacterState[] = currentCharacters;
    for (const bundle of bundles) {
      const preflightErrors = [...bundle.preflightErrors];
      if (preflightErrors.length === 0) {
        // 锁外预演角色补丁（快速检出库存不足等冲突）
        const rehearsal = rehearseDeliveryBundle(bundle.patches, latestCharacters);
        if (!rehearsal.ok) {
          preflightErrors.push(...rehearsal.errors);
        }
      }

      let outcome: DeliverySettlementOutcome;
      if (typeof sm.commitDeliverySettlement === 'function') {
        outcome = await sm.commitDeliverySettlement({
          sourceTurnKey: this.sourceTurnKey,
          deliveryId: bundle.deliveryId,
          patches: bundle.patches,
          questNames: bundle.questNames,
          itemNames: bundle.itemNames,
          receiptNames: bundle.receiptNames,
          preflightErrors,
          netContract: bundle.netContract,
          isCurrent: () => !this.cancelled,
        });
      } else {
        // 仅兜底未 mock commitDeliverySettlement 的旧单测桩
        const errors = preflightErrors.length > 0 ? preflightErrors : [];
        if (errors.length > 0) {
          outcome = {
            deliveryId: bundle.deliveryId,
            saveId: this.saveId,
            sourceTurnKey: this.sourceTurnKey,
            status: 'failed',
            questNames: bundle.questNames,
            itemNames: bundle.itemNames,
            receiptNames: bundle.receiptNames,
            errors,
            conflictNotice: formatDeliveryConflictNotice({
              deliveryId: bundle.deliveryId,
              questNames: bundle.questNames,
              itemNames: bundle.itemNames,
              errors,
            }),
            patchesApplied: 0,
          };
        } else {
          const r = await sm.commitChatState(bundle.patches, { isCurrent: () => !this.cancelled });
          outcome =
            r.errors.length > 0
              ? {
                  deliveryId: bundle.deliveryId,
                  saveId: this.saveId,
                  sourceTurnKey: this.sourceTurnKey,
                  status: 'failed',
                  questNames: bundle.questNames,
                  itemNames: bundle.itemNames,
                  receiptNames: bundle.receiptNames,
                  errors: r.errors,
                  conflictNotice: formatDeliveryConflictNotice({
                    deliveryId: bundle.deliveryId,
                    questNames: bundle.questNames,
                    itemNames: bundle.itemNames,
                    errors: r.errors,
                  }),
                  patchesApplied: 0,
                }
              : {
                  deliveryId: bundle.deliveryId,
                  saveId: this.saveId,
                  sourceTurnKey: this.sourceTurnKey,
                  status: 'committed',
                  questNames: bundle.questNames,
                  itemNames: bundle.itemNames,
                  receiptNames: bundle.receiptNames,
                  errors: [],
                  patchesApplied: r.patchesApplied,
                };
        }
      }

      if (outcome.status === 'committed') {
        latestCharacters = await this.loadCurrentCharactersForSettlement();
      }
      this.deliveryOutcomes.push(outcome);
      if (outcome.status === 'failed') {
        this.events.onStateCommitError?.('delivery_settlement', outcome.errors);
      }
    }

    this.deliverySettlementReport = buildTurnDeliverySettlementReport(
      this.saveId,
      this.sourceTurnKey,
      this.deliveryOutcomes,
    );
    await this.events.onDeliverySettlement?.(this.deliverySettlementReport);
  }

  /**
   * 兜底：若 Stage 2 已有交付声明或暂存补丁，但 vars_update 未能执行，明确产出失败报告而不静默丢弃。
   */
  private async finalizeUnsettledDeliveriesOnMissingVarsUpdate(): Promise<void> {
    this.deliveryStageSettled = true;
    const collector = this.deliveryCollector;
    if (!collector) return;
    const pendingIds = new Set<string>([
      ...collector.heldDispatcherPatches.keys(),
      ...collector.stagedEntityPatches.keys(),
      ...collector.stageFailures.keys(),
      ...collector.declaredEntityGens.map((d) => d.deliveryId),
      ...collector.declaredQuestUpdates.map((d) => d.deliveryId),
      ...collector.declaredItemUpdates.map((d) => d.deliveryId).filter((id): id is string => !!id),
    ]);
    if (pendingIds.size === 0) return;

    const bundles: DeliveryBundlePlan[] = [...pendingIds].map((deliveryId) => ({
      deliveryId,
      patches: [],
      questNames: collector.declaredQuestUpdates
        .filter((q) => q.deliveryId === deliveryId && q.marker.attributes.name)
        .map((q) => q.marker.attributes.name as string),
      itemNames: collector.declaredItemUpdates
        .filter((d) => d.deliveryId === deliveryId && d.marker.attributes.target.trim())
        .map((d) => d.marker.attributes.target.trim()),
      receiptNames: [],
      preflightErrors: [
        ...(collector.stageFailures.get(deliveryId) ?? []),
        '状态更新阶段（vars_update）未完成，交付未结算',
      ],
    }));
    const currentCharacters = await this.loadCurrentCharactersForSettlement();
    await this.commitDeliveryBundles(bundles, currentCharacters);
  }

  /** ① 解析 stage 输出里的 `<json>` 块；失败返回 null 并带上异常对象 */
  private parseStageJson(jsonText: string, source: string): Record<string, any> | null {
    try {
      return JSON.parse(jsonText.trim());
    } catch (err) {
      console.warn(`[Orchestrator] ${source} <json> 解析失败，跳过该批状态更新:`, err);
      return null;
    }
  }

  /**
   * ② 跑 patch 装配，把「JSON 合法但结构不对」圈在这里（如 `replace` 给成字符串，
   * for..of 直接抛）。返回空数组即「这批没得可提交」，不影响同 stage 的其它批次。
   */
  private buildPatches(
    source: string,
    build: () => import('../types/types').StatePatch[],
  ): import('../types/types').StatePatch[] {
    try {
      return build();
    } catch (err) {
      console.warn(`[Orchestrator] ${source} <json> 结构不符，跳过该批状态更新:`, err);
      return [];
    }
  }

  /**
   * ③ 提交 patch。`commitChatState` 的契约是返回带 `errors[]` 的结果而非抛错，
   * 所以这里 catch 到的是更窄的一类（Dexie 写失败、校验器 throw）——正是旧实现吞掉的那类。
   *
   * 这不新增写入路径（仍是 ADR-21 的 `commitChatState` 唯一入口），只新增一条失败上报路径。
   */
  private async commitPatches(
    patches: import('../types/types').StatePatch[],
    source: string,
  ): Promise<void> {
    if (patches.length === 0) return;
    this.assertCurrent();
    try {
      const { createStateManager } = await import('../state/state-manager');
      this.assertCurrent();
      const sm = createStateManager(this.saveId);
      const r = await sm.commitChatState(patches, { isCurrent: () => !this.cancelled });
      logEngine(
        'info',
        'orchestrator.commit',
        `${source} 提交补丁 ${patches.length} 条`,
        () => ({ source, patches, result: r }),
        { saveId: this.saveId },
      );
      this.reportCommitResult(r, patches.length, source);
    } catch (err) {
      if (this.cancelled) throw err;
      console.error(`[Orchestrator] ${source} 状态提交抛异常:`, err);
      logEngine(
        'error',
        'orchestrator.commit',
        `${source} 状态提交抛异常`,
        () => ({ source, patches, error: err }),
        { saveId: this.saveId },
      );
      this.events.onStateCommitError?.(source, [String(err)]);
    }
  }

  /**
   * 🗺 在途旗同步（地图 v1 §5 接线表的「提交后胶水」）。
   *
   * 判定与写入全在 `StateManager.syncMapJourney` 里（ADR-21：状态变更只从那里出去）；
   * 本方法只是**触发点** —— 这一条缝之所以在 dispatcher 分支而不在 vars_update 分支，
   * 是因为 `sys.旅行目的地` 是 dispatcher 写的。代价（已知、可接受）：同一回合里玩家的
   * `set_location` 由**后一个** stage（vars_update）落库，所以本次计划路线的起点是
   * 移动**前**的地块。这不影响正确性 —— 在途旗每回合重算，`plannedPath` 本就是 advisory，
   * 下一回合起点自然对上（裁定 §12-7 附加：叙事偏离时按新位置重估）。
   */
  private async syncMapJourney(source: string): Promise<void> {
    try {
      const { createStateManager } = await import('../state/state-manager');
      await createStateManager(this.saveId).syncMapJourney();
    } catch (err) {
      // 地图是派生投影：旗没设上不影响任何已落库的状态，也不该污染 onStateCommitError
      console.warn(`[Orchestrator] ${source} 在途旗同步失败:`, err);
    }
  }

  /**
   * 🎲 随机事件候选池的每回合保洁（随机事件 v1 §4.3）。
   *
   * 形状逐字照 `syncMapJourney`：判定与写入全在 `StateManager.syncRandomEventsForTurn` 里
   * （ADR-21），本方法只是**触发点**；自带 try/catch + warn，**绝不碰 `onStateCommitError`**
   * —— 池子是旁路簿记，保洁失败不影响任何已落库的状态，报成「状态未能写入」只会让玩家
   * 去查一件没发生的事。
   *
   * 为什么挂在整轮末尾而不是某个 stage 之后：要保洁的是**上下文变了**导致的失效
   * （AI 在本轮改了变量 / 任务状态 / 好感度，于是某条候选的 `available` 不再满足），
   * 而那些改动散在 dispatcher 与 vars_update 两个 stage 里。跑在最后一次落库之后，
   * 下一回合的注入块才不会展示一条已经失效的候选。它是幂等的（同一轮跑两次无副作用），
   * 系统关闭 / 没装事件包时整段 no-op。
   */
  private async syncRandomEventsForTurn(): Promise<void> {
    try {
      const { createStateManager } = await import('../state/state-manager');
      await createStateManager(this.saveId).syncRandomEventsForTurn();
    } catch (err) {
      console.warn('[Orchestrator] 随机事件候选池保洁失败（不影响本轮任何已落库状态）:', err);
    }
  }

  /** 时间推进 —— 独立成一条回执：旧实现与解析共用 catch，推进抛错会被印成「解析失败」 */
  private async advanceTime(deltaMinutes: number, source: string): Promise<void> {
    this.assertCurrent();
    try {
      const { createStateManager } = await import('../state/state-manager');
      this.assertCurrent();
      await createStateManager(this.saveId).applyTimeAdvance(deltaMinutes, () => !this.cancelled);
    } catch (err) {
      if (this.cancelled) throw err;
      console.error(`[Orchestrator] ${source} 时间推进失败:`, err);
      this.events.onStateCommitError?.(`${source}:delta_time`, [String(err)]);
    }
  }

  /** 检查 commitChatState 结果，失败项 console.error + 上浮回调 */
  private reportCommitResult(
    result: import('../types/types').StateCommitResult,
    patchCount: number,
    source: string,
  ): void {
    if (result.errors.length > 0) {
      console.error(
        `[Orchestrator] ${source} 状态提交失败 ${result.errors.length}/${patchCount} 条:`,
        result.errors,
      );
      this.events.onStateCommitError?.(source, result.errors);
    } else if (result.patchesApplied < patchCount) {
      // applyPatch 验证失败走 return 不 throw、不进 errors[]，用数量差兜底
      console.warn(
        `[Orchestrator] ${source} 部分 patch 验证失败未生效: ${result.patchesApplied}/${patchCount}`,
      );
    }
  }

  /** 判断当前 stage 是否包含 story agent */
  private isStoryStage(stageIndex: number): boolean {
    const stage = this.pipeline.stages[stageIndex];
    return stage?.agents.includes('story') ?? false;
  }

  /** 判断当前 stage 是否包含 request_dispatcher agent */
  private isDispatcherStage(stageIndex: number): boolean {
    const stage = this.pipeline.stages[stageIndex];
    return stage?.agents.includes('request_dispatcher') ?? false;
  }

  /** 判断当前 stage 是否包含 vars_update agent（执行器） */
  private isVarsUpdateStage(stageIndex: number): boolean {
    const stage = this.pipeline.stages[stageIndex];
    return stage?.agents.includes('vars_update') ?? false;
  }

  /** 判断当前 stage 是否包含 daily_check agent（日常检定，Phase 3） */
  private isDailyCheckStage(stageIndex: number): boolean {
    const stage = this.pipeline.stages[stageIndex];
    return stage?.agents.includes('daily_check') ?? false;
  }

  /** 从 context.agentOutputs 获取指定 Agent 的文本输出 */
  private getAgentOutputText(agentId: string): string | null {
    const output = this.context.agentOutputs?.get(agentId);
    return typeof output === 'string' ? output : null;
  }

  // ========== Internal: Build Run ==========

  // 🔴 **收进来了却没进返回值** —— `_errors` 是 `run()` 那边 `validatePipeline()` 的真实结果
  //    （见上方 `return this.buildRun(startTime, errors)`），但 `OrchestratorRun` 类型里
  //    根本没有 `errors` 这一项，于是管线校验失败只剩一个 `status: 'failed'`，**失败原因整条丢掉**。
  //    与 `craft-dc.ts` 的 `_materialSave` 是同一种形状：值算出来了、调用方也传进来了，落地时蒸发。
  //    2026-08-05 收紧 lint 时由 `no-unused-vars` 逮到（此前它是 warning，CI 放行）。
  //    没有就地补进返回值，是因为那要改 `OrchestratorRun` 类型与所有下游消费方，
  //    属于功能改动而不是 lint 清理 —— 留给单独一次提交，别顺手塞进来。
  private buildRun(startTime: number, _errors: string[] = []): OrchestratorRun {
    return {
      id: this.runId,
      pipeline: this.pipeline,
      context: this.context,
      startedAt: startTime,
      completedStages: this.completedStages,
      currentStage: this.currentStage,
      agentResults: new Map(this.results),
      status: this.status,
      ...(this.deliverySettlementReport
        ? { deliverySettlement: this.deliverySettlementReport }
        : {}),
    };
  }

  // ========== Getters ==========

  /** 获取本回合交付结算报告（无交付事务时为 null） */
  getDeliverySettlementReport(): TurnDeliverySettlementReport | null {
    return this.deliverySettlementReport;
  }

  /** 获取当前所有 Agent 结果 */
  getResults(): ReadonlyMap<string, AgentResult> {
    return this.results;
  }

  /** 获取当前运行状态 */
  getStatus(): 'idle' | 'running' | 'completed' | 'failed' {
    return this.status;
  }
}

// ========== 世界新闻翻译 (M5 #16) ==========

// ========== 管线预设 ==========

/** 默认的 7 Agent 管线（从 types 中重新导出） */
export { DEFAULT_AGENT_PIPELINE } from '../types/types';
