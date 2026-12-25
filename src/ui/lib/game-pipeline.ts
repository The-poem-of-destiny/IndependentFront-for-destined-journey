import { filterNsfwBooks, nsfwEnabled } from '@engine/content/nsfw-filter';
import { effectiveMaxRating } from '@engine/image/image-prompt';
import { invalidateDirectContext } from '@engine/prompts/direct-context-session';
import { hydrateMissingFixedLore } from '@engine/prompts/story-context-v2';
import { isDirectMode } from '@engine/story/generation-mode';
import type { StatePatch, StateUpdateRecord } from '@engine/types/types';
import { withSaveWriteLock } from '@engine/state/state-write-queue';
import { beginLogScope, logEngine } from '@engine/runtime/engine-logger';
import type { EngineLogScope } from '@engine/runtime/engine-logger';
/**
 * GamePipeline — 前端 ↔ AgentOrchestrator 桥接层
 *
 * Phase 10h: 连接 GamePage UI 和引擎 Agent 管线。
 * 封装: AgentConfig 组装 / AgentContext 构建 / 编排器创建 / 回调处理。
 *
 * Phase 7e: story agent 使用 chatStream() 逐块接收原文，
 * 通过 onStoryChunk 将累计的玩家可见投影实时推送到前端 UI。
 */
import { AgentOrchestrator } from '@engine/agents/agent-orchestrator';
import { resolveGenerationMode, type GenerationMode } from '@engine/story/generation-mode';
import { buildDirectPatches } from '@engine/agents/direct-output';
import { logStateWriteStats, summarizeStateWrites } from '@engine/agents/direct-write-stats';
import type { DirectTurnDraft } from '@engine/agents/direct-output';
import {
  buildDirectCombat,
  projectDirectCombatCharacters,
  readDirectCombat,
} from '@engine/combat/direct-combat';
import {
  PRESET_SELECTION_KEYS,
  resolveEffectivePreset,
  type PresetAgentDefaults,
  type PresetProfile,
} from '@engine/prompts/preset-resolution';
import { initializeDirectSettings, initializeCachedDirectSettings } from './direct-settings';
import { applyCatalogEntryToggles } from './preset-entries';
import { buildUiPresetCatalog } from './preset-catalog';
import { scanEventTriggers, scanPlayAudioMarkers } from '@engine/story/marker-protocol';
// Q-05：从模型输出抢救 JSON 的唯一入口（裸 / 围栏 / <json> / 前后夹带解说四种形态）
import { extractJsonPayload } from '@engine/utils/model-json';
import type { OrchestratorOptions, OrchestratorEvents } from '@engine/agents/agent-orchestrator';
import { DEFAULT_AGENT_PIPELINE, STORY_CONTEXT_V2_PIPELINE } from '@engine/types/types';
import type {
  AgentContext,
  AgentConfig,
  ApiEndpoint,
  AgentResult,
  AgentPreset,
  ChatPreset,
  CombatTriggerMarker,
  CombatSummaryResult,
  CombatType,
  RecentCombatInfo,
  WorldBook,
  CraftGenRequestMarker,
  EntityGenRequestMarker,
  PlayAudioMarker,
  MemoryRecord,
  StoryTurnSummaryRecord,
  StoryArchiveRecord,
  ChatMessage,
  SystemEvent,
  DebugAgentEntry,
  PlotEvent,
} from '@engine/types/types';
import type {
  ImageGenFailure,
  ImagePromptOutput,
  ImagePromptRequest,
  SceneImageMarker,
} from '@engine/types/types-image';
import { splitSceneImageSegments } from '@engine/image/image-segments';
import { stripMarkers } from '@engine/story/marker-protocol';
import { parseCharacterUpdates } from '@engine/character/character-updates';
import {
  characterLoreEntryUids,
  linkCharacterDefinitions,
  matchCharacterDefinition,
  prepareTurnCharacterDefinitions,
} from '@engine/character/character-definitions';
import type { CharacterNarrativeUpdate } from '@engine/types/types-character';
import { AgentClient } from '@engine/agents/agent-client';
import type { StreamCallbacks } from '@engine/agents/agent-client';
import { createStateManager } from '@engine/state/state-manager';
import {
  projectStoryOutput,
  projectStreamingStory,
  projectStreamingStoryStaged,
  type StagedStreamingStory,
} from '@engine/story/story-output';
import { loadWorldBooksWithFallback } from '@engine/content/builtin-worldbooks';
import {
  getActivePackPayload,
  isProtectedContentInstalled,
  subscribePackRuntime,
} from '@engine/content/pack-runtime';
import { useContentStore } from '../stores/content-store';
import { filterBooksByEnabledEntries } from '@engine/content/worldbook-loader';
import { buildStatData } from '@engine/character/stat-projection';
import { buildPassSeed } from '@engine/ejs/ejs-rng';
// 🗺 地图 v1: `{{MAP_CONTEXT}}` 的可变半边（`worldFlags.map`）+ 天气标签（与出图同口径）
import { getMapFactsFlags, getMapFlags } from '@engine/state/save-profile';
// 🎲 随机事件 v1 (§5.1 读侧)：`{{RANDOM_EVENTS}}` 的候选快照 —— 供值必须在 buildContext
import { getRandomEventFlags } from '@engine/state/save-profile';
// 🧩 插件（计划决定 12、13）：管线只经 plugin-run-signals 这条接缝与插件运行时交换信号，
//    **不 import 任何插件 store**；成功回合收口时清掉本回合已消费的待告知条目
import { clearPluginNotesForTurn } from '@engine/state/save-profile';
import {
  emitPluginTurnSignal,
  getPluginPromptInputs,
  whenPluginWritesSettled,
} from './plugin-run-signals';
import { buildRandomEventOffer } from '@engine/random-events/random-event-context';
import type { RandomEventOfferEntry } from '@engine/random-events/random-event-context';
// 地点键与条件上下文的**唯一**实现（与入池侧共用；此前这里有一份逐字拷贝）
import { buildRandomEventRollContext } from '@engine/random-events/random-event-snapshot';
import { getRandomEventPack } from '@engine/random-events/random-event-runtime';
import { getEngineSettings } from '@engine/runtime/engine-settings';
import { toEpochMinutes } from '@engine/time/time-system';
// 🧵 主线细化层（2026-09-09 接线）：闸门/快照/投影响应都在 game-pipeline 供值（buildContext 铁律）
import { getPlotThreadFlags, commitPlotThreadTurn } from '@engine/state/save-profile';
import {
  evaluatePlotThreadGate,
  parseThreadDeclarations,
  buildCharGenProjectionA,
  buildCharGenProjectionB,
  parsePlotCastPlan,
  projectPlotCastPlan,
  formatPlotCastPlanLines,
  findCastPlanEntry,
} from '@engine/plot/plot-threads';
import type {
  PlotThreadGateResult,
  PlotThreadTurnContext,
  PlotThreadDeclaration,
  PlotThreadUpdate,
  PlotCastPlanEntry,
} from '@engine/plot/plot-threads';
import { countAcceptableTriggers } from '@engine/plot/plot-engine';
// 🆕 Delta 会话（T4）：存档切换/销毁时清理该存档的 prompt session（string 入参 = 清整个 saveId）
import { invalidatePromptSession } from '@engine/prompts/prompt-session-assembler';
import { resolveSceneWeather } from './scene-image-seams';
import {
  storyTurnSource,
  storyMemorySourceMatches,
  storyMemorySourcesMatch,
  storyArchiveCoverageMatches,
  storyTurnGameTimeRange,
} from '@engine/memory/story-memory-source';
import type { StoryArchiveRetryRecord } from '@engine/types/types';
// 🆕 重铸（2026-08-24）：单条目重铸的引擎侧类型（RewriteTarget = 要重写的技能/装备/物品三选一）
// 🔴 2026-10-02：item_gen 已并入 entity_gen。
import type { RewriteTarget } from '@engine/agents/entity-gen-agent';

/** 一个游戏日的分钟数（口径同 `state-manager` 的 `MINUTES_PER_GAME_DAY`，那份未导出） */
const MINUTES_PER_GAME_DAY = 1440;

/** EJS `ui.log` 环形缓冲上限（能力面 §6.2） */
import { diffVars, measureDiffSize, EJS_DIFF_SIZE_LIMIT } from '@engine/ejs/ejs-vars-diff';
import type { EjsVarsDiff } from '@engine/ejs/ejs-vars-diff';
import type { useGameStore } from '../stores/game-store';
import type { useSettingsStore } from '../stores/settings-store';
import { useAudioStore } from '../stores/audio-store';
import { useWorldBookStore } from '../stores/worldbook-store';
import { useUIStore } from '../stores/ui-store';
import { createCombatState } from '@engine/combat/sandbox/state';
import {
  getCombatSandbox,
  saveCombatSandbox,
  deleteCombatSandbox,
} from '@engine/combat/sandbox/persistence';
import { loadCombatProtocolText } from '@engine/combat/sandbox/protocol';
import {
  buildCombatRosterFromMarker,
  parseCombatRoster,
  rosterNames,
} from '@engine/combat/sandbox/roster';
import {
  assignPlayerTurn,
  buildCombatRosterText,
  runCombatSandbox,
} from '@engine/combat/sandbox/runner';
import type { CombatSandboxClient } from '@engine/combat/sandbox/runner';
import {
  buildCombatSettlementPatches,
  computeCombatExpRewards,
  deriveCombatOutcome,
  normalizeCombatOutcome,
} from '@engine/combat/sandbox/settlement';
import type {
  CombatOutcome,
  CombatSandboxMessage,
  CombatSide,
  CombatState,
  CombatUnit,
} from '@engine/combat/sandbox/types';
import {
  assessStoryContextBudget,
  decideStoryContextAdmission,
  isStoryContextV2Save,
  normalizeStoryWindowTurns,
} from '@engine/story/story-context-mode';
import { collectLoreRoutingIssues } from '@engine/content/lore-routing';
import {
  STORY_TURN_SUMMARY_SYSTEM_PROMPT,
  STORY_TURN_SUMMARY_TEMPLATE,
  buildStoryTurnBackfillMessages,
  parseStoryTurnSummaryOutput,
  type ParsedStoryTurnSummary,
} from '@engine/memory/story-turn-summary';
import {
  collectCompleteStoryTurns,
  collectOpenStoryEvents,
  findStoryTurnsMissingSummary,
  type OpenStoryEvent,
  type StoryTurn,
} from '@engine/memory/memory-context';
import {
  buildStoryArchiveRecords,
  buildStoryArchiveRetryRecords,
  dedupeStoryArchiveRetries,
  measureSegmentRepetition,
  renderOpenEventsForSummary,
  type StoryArchiveRecordWithMeta,
  type StoryArchiveRetryRecordWithMeta,
} from '@engine/memory/story-archive';
import {
  buildStoryArchiveDetailMessages,
  collectArchiveSourceTurns,
  parseStoryArchiveDetail,
} from '@engine/memory/story-archive-detail';
import {
  STORY_RECALL_SYSTEM_PROMPT,
  STORY_RECALL_TEMPLATE,
  storyArchiveEmbeddingText,
  storySegmentEmbeddingText,
} from '@engine/memory/story-recall';
import type {
  StoryContextDebugRecord,
  StoryContextV2Diagnostics,
  StoryRecallReport,
  TurnDeliverySettlementReport,
} from '@engine/types/types';
import {
  appendDeliveryPendingVerificationHint,
  buildDeliveryBackfillConstraintPrompt,
  constrainLegacyMemoryByDeliverySettlement,
  constrainSummaryByDeliverySettlement,
  getDeliveryConflictsForTurn,
} from '@engine/state/delivery-settlement';
import { defaultHistoryLayers } from '@engine/prompts/agent-templates';
import {
  storyContextArchiveRejectedMessage,
  storyContextBackfillFailedMessage,
  storyContextMemorySaveFailedMessage,
  storyContextMissingSummaryMessage,
  storyContextOverBudgetMessage,
  storyContextRecallFailedMessage,
  storyContextRejectionMessage,
  storyContextSummaryFailedMessage,
  storyContextWindowInvalidMessage,
  storyContextWindowBatchInvalidMessage,
} from './story-context-admission';
import {
  createIdleArchiveRefinementState,
  type StoryArchiveRefinementState,
} from './story-archive-status';
import {
  getAgentSettings,
  hasExplicitAgentModel,
  resolveAgentLlmParams,
} from '../stores/agent-settings';
import type { EmbeddingRequestTrace } from '@engine/memory/memory-store';
// 🆕 F10（2026-09-04）：Agent API 池绑定的 fail-closed 解析（pool id → ApiEndpoint 唯一纯实现）
import { buildApiEndpoints, resolveAgentEndpoint } from './endpoint-resolver';
import { coerceTransportMode } from '@engine/api/source-config';
import { sanitizeFailureDetail } from './turn-failure';

export interface GamePipelineDeps {
  gameStore: ReturnType<typeof useGameStore>;
  settingsStore: ReturnType<typeof useSettingsStore>;
  saveId: string;
}

/**
 * 流式分节快照（交互式推进，2026-11-19）：与 chunk 同一份投影带出的断点、登场锚点，
 * 以及 `</maintext>` 是否已到（closed=true 表示正文不会再长，末节可以放出）。
 */
export type StreamingStoryStage = Omit<StagedStreamingStory, 'content'>;

/**
 * 流式回调 — chunk 是累计的可见正文快照；isComplete=true 表示清理临时预览。
 * stage 只在直出模式（direct_main / direct_cached）给出，非直出与清预览信号一律缺席。
 */
export type StoryChunkCallback = (
  chunk: string,
  isComplete: boolean,
  stage?: StreamingStoryStage,
) => void;

/**
 * 这个错误是不是「用户主动取消」（离开游戏页 / 按了停止生成）。
 *
 * 侧链自 2026-08-10 起也吃 `run()` 的 abort 信号，于是取消会以 `AbortError` 的形状
 * 冒到各条侧链的 catch 里。**取消不是失败** —— 按失败报会在 UI 上留一个红状态、
 * 在控制台留一条 `console.error`，而那正是用户自己要的结果。
 */
function isAbortError(err: unknown): boolean {
  return (err as { name?: string } | null | undefined)?.name === 'AbortError';
}

/**
 * 🔴 F10（2026-09-04）：Agent 显式绑定的 API 池解析失败时抛出 —— 主协调者的 fail-stop。
 *
 * 语义与 `resolveAgentEndpoint` 对齐：**只有「显式绑定但解析不到」才抛**。
 * 「从未设置 + 空池」（missing-pool）不抛 —— 那是首次配置还没走完，老路是
 * `apiEndpointId=''` 交给编排器按 `.not found` 淡失败，行为保持不变。
 *
 * 抛错目的是在 provider dispatch **之前**停掉整轮：story/dispatcher/vars_update 这些
 * 主 DAG agent 失效时绝不能用池里另一家 provider 顶替（改了模型行为、成本甚至隐私偏好）。
 */
export class EndpointBindingError extends Error {
  constructor(
    public readonly agentId: string,
    public readonly requestedPoolId: string,
  ) {
    super(
      `Agent「${agentId}」绑定的 API 池已失效（原 id: ${requestedPoolId}）。` +
        '本轮已停止发送请求（fail-closed，不会换用别的 provider）——请到设置 → 生成配置重新选择 API 池。',
    );
    this.name = 'EndpointBindingError';
  }
}

/**
 * 🔴 F10：侧链 Agent 名单。这些 agent 不在主 DAG 里（各自被 marker / 按钮唤起），
 * 端点失效不能拖垮整轮叙事 —— 装配置时跳过（不装配端点），真被调用时由
 * `getEndpointForAgent` 再判一次并按既有 optional 策略跳过。
 */
const SIDE_CHAIN_AGENT_IDS = new Set([
  'craft_gen',
  'entity_gen',
  'image_prompt',
  'prose_rewrite',
  'combat',
]);

/** 沙盒战斗会话袋（C2）—— 主持中的权威状态 + 续战 transcript + 运行时句柄 */
interface CombatSandboxSession {
  state: CombatState;
  transcript: CombatSandboxMessage[];
  protocolText: string;
  /** agent-config 的 combat.systemPrompt（主持流程骨架）；缺席用 runner 内置流程 */
  systemPrompt?: string;
  client: CombatSandboxClient;
  combatRunId: string | null;
  allyNames: Set<string>;
  enemyNames: Set<string>;
  preSnapshotId: string | null;
  /** 等待玩家输入时的 resolver（submitPlayerIntent 消费） */
  resolveIntent: ((text: string | null) => void) | null;
  aborted: boolean;
  lastOutput: string;
  /** 开局输入（仅 start 路径有；续战路径 undefined = 先等玩家） */
  openingInput?: string;
}

interface DebugEntryInput {
  invocationId: string;
  turnId: string;
  agentId: string;
  label: string;
  endpoint?: Partial<Pick<ApiEndpoint, 'id' | 'name' | 'baseUrl' | 'defaultModel'>>;
  endpointId?: string;
  endpointName?: string;
  baseUrl?: string;
  model?: string;
  messages?: Array<{
    role: string;
    content: string | null;
    reasoning_content?: string;
    prefix?: boolean;
  }>;
  result?: Partial<AgentResult>;
  startedAt: number;
  completedAt?: number;
  duration?: number;
}

/**
 * 一次 Agent / Embedding 调用结束时记一条引擎日志（debug）。**只记元数据**：
 * agentId、invocationId、耗时、tokens、错误 —— 完整请求与响应由引擎侧的 llm.* 埋点负责，
 * 这里重复记一份只会让日志翻倍。与 debugTurns（buildDebugEntry）互不影响。
 */
function logAgentResult(input: {
  agentId: string;
  invocationId: string;
  duration?: number;
  result?: Partial<AgentResult> | { error?: unknown };
}): void {
  logEngine(
    'debug',
    'agent',
    'agent.result',
    () => {
      const result = (input.result ?? {}) as Omit<Partial<AgentResult>, 'error'> & {
        error?: unknown;
      };
      const error = result.error;
      return {
        durationMs: input.duration ?? result.duration ?? null,
        tokensUsed: result.tokensUsed ?? null,
        promptTokens: result.promptTokens ?? null,
        completionTokens: result.completionTokens ?? null,
        cacheHit: result.cacheHit ?? null,
        error:
          error === undefined || error === null || error === ''
            ? null
            : error instanceof Error
              ? error.message
              : String(error),
      };
    },
    { agentId: input.agentId, invocationId: input.invocationId },
  );
}

/** Agent/Embedding 共用的结果→持久化调试记录投影，避免字段在多条调用路径间漂移。 */
function buildDebugEntry(input: DebugEntryInput): DebugAgentEntry {
  const { result } = input;
  return {
    invocationId: input.invocationId,
    turnId: input.turnId,
    agentId: input.agentId,
    label: input.label,
    endpointId: input.endpointId ?? input.endpoint?.id ?? '',
    endpointName: input.endpointName ?? input.endpoint?.name ?? '',
    baseUrl: input.baseUrl ?? input.endpoint?.baseUrl ?? '',
    model: input.model ?? input.endpoint?.defaultModel ?? '',
    messages: (input.messages ?? result?.requestMessages ?? []).map((message) => {
      const source = message as {
        role: string;
        content: string | null;
        reasoning_content?: unknown;
        prefix?: unknown;
      };
      const projected: DebugAgentEntry['messages'][number] = {
        role: source.role,
        content: source.content,
      };
      // 前缀续写（DeepSeek beta）：把注入的思维链种子与 prefix 标记带进调试记录，
      // 否则「到底往 prefix 里塞了什么」在调试面板里完全看不见。
      if (typeof source.reasoning_content === 'string') {
        projected.reasoning_content = source.reasoning_content;
      }
      if (source.prefix === true) projected.prefix = true;
      return projected;
    }),
    rawResponse: result?.rawResponse ?? '',
    reasoning: result?.reasoning,
    toolCalls: result?.toolCalls,
    providerRounds: result?.providerRounds,
    providerUsage: result?.providerUsage,
    promptSessionRevision: result?.promptSessionRevision,
    promptRebased: result?.promptRebased,
    promptRebaseReason: result?.promptRebaseReason,
    directCacheDiagnostics: result?.directCacheDiagnostics,
    finishReason: result?.finishReason,
    outputWarnings: result?.outputWarnings,
    stateWriteStats: result?.stateWriteStats,
    error: result?.error,
    tokensUsed: result?.tokensUsed ?? 0,
    cacheHit: result?.cacheHit ?? false,
    cacheHitTokens: result?.cacheHitTokens,
    cacheMissTokens: result?.cacheMissTokens,
    completionTokens: result?.completionTokens,
    promptTokens: result?.promptTokens,
    duration: result?.duration ?? input.duration ?? 0,
    startedAt: input.startedAt,
    completedAt: input.completedAt,
  };
}

/** 兼容旧调用名；正文、控制区块与 `<option(s)>` 统一由 story-output 投影。 */
export function extractStoryOptions(raw: string): { content: string; options: string[] } {
  return projectStoryOutput(raw);
}

// 🪦 `collectSelectedSystemCoreWorkshopBookIds` 已删（内容计划 §7.2）：它给 story / char_gen 额外挂
//    带 `system/core` 标签的工坊书；Agent 世界书清单退役后读取范围改由工坊书自己的条目级
//    `extra.lore.audiences` 声明，不再需要按项目标签补挂。

/** 各 Agent 的中文标签（供调试日志 / DebugPanel 显示） */
const AGENT_LABELS: Record<string, string> = {
  memory_recall: '记忆召回',
  story: '叙事生成',
  request_dispatcher: '请求调度',
  vars_update: '状态更新',
  memory_summary: '记忆摘要',
  plot_pre_check: '剧情预检',
  plot_post_check: '剧情复检',
  craft_gen: '制作生成',
  entity_gen: '实体生成',
  plot_outline: '剧情大纲',
  prose_rewrite: '正文润色',
};

/**
 * 把方言的 systemPrompt **合并**进 `image_prompt` 那条 config（图像 v2 / C3·C5）。
 *
 * 为什么是「合并」而不是「另造一条」: `buildAgentMessagesAsync` 只从 `configs` 里认
 * systemPrompt，而**同一条 config 还带着这个 agent 的全部 LLM 旋钮**（模型 / 温度 /
 * maxTokens / 世界书 —— `image-prompt-agent` 会把它们再查一遍）。新造一条顶掉原来的，
 * 用户在设置页调的模型与采样参数就全部静默回落成缺省 —— 不报错，只是这条侧链换了个
 * 模型在跑。所以这里克隆整条、只换那一格。
 *
 * @param override 空 / 只剩空白 / undefined → 原样返回（走 agent-config 或模板兜底，
 *   即图像 v1 行为）。🔴 **空白也要挡**：设置页今天不再写下只含空白的覆盖，但老档里
 *   可能躺着一份 —— 它会把这条侧链的整段 systemPrompt 换成一个空格，产出一串垃圾而
 *   没有任何一处报错。
 */
export function withImagePromptSystem(
  configs: readonly AgentConfig[],
  override: string | undefined,
): AgentConfig[] {
  if (!override || override.trim() === '') return [...configs];
  const index = configs.findIndex((c) => c.agentId === 'image_prompt');
  if (index >= 0) {
    return configs.map((c, i) => (i === index ? { ...c, systemPrompt: override } : c));
  }
  // 生产里到不了这里（`buildAgentConfigs` 的名单固定含 image_prompt）。真到了的话，
  // 宁可补一条只带提示词的：没有它，方言的整段吃法会静默失效，而那是没有任何症状的。
  console.warn('[GamePipeline] configs 里没有 image_prompt，合成一条只带 systemPrompt 的');
  return [...configs, { agentId: 'image_prompt', systemPrompt: override } as AgentConfig];
}

/** 状态更新记录的独立副本（库内行、回合副本、展示投影各持一份，互不别名） */
function cloneStateUpdates(record: StateUpdateRecord): StateUpdateRecord {
  return JSON.parse(JSON.stringify(record)) as StateUpdateRecord;
}

function hasStateUpdateValues(record: StateUpdateRecord): boolean {
  return record.ops.some((op) => 'before' in op || 'after' in op || 'entryBefore' in op);
}

/** 去掉每条的前值、后值与条目整对象前值（§12.2），其余字段（路径、动作、来源、写入值、状态、说明、折叠标记）原样保留 */
function stripStateUpdateValues(record: StateUpdateRecord): StateUpdateRecord {
  return {
    ...record,
    ops: record.ops.map(
      ({ before: _before, after: _after, entryBefore: _entryBefore, ...rest }) => rest,
    ),
  };
}

const saveWork = new Map<
  string,
  { owner: GamePipeline; depth: number; idle: Promise<void>; resolve: () => void }
>();

/** 每存档至多一个活跃后台归档细化调度者，避免重挂或切档后旧实例继续写回或污染状态。 */
const activeBackgroundRefiners = new Map<string, GamePipeline>();

/** A remounted page must read its save only after the previous pipeline drains. */
export async function waitForGameSaveIdle(saveId: string): Promise<void> {
  while (saveWork.has(saveId)) await saveWork.get(saveId)!.idle;
}

export class GamePipeline {
  private pendingCharacterUpdates: CharacterNarrativeUpdate[] = [];
  private acquireSaveWork(): (() => void) | null {
    let work = saveWork.get(this.saveId);
    if (work && work.owner !== this) return null;
    if (!work) {
      let resolve!: () => void;
      const idle = new Promise<void>((done) => {
        resolve = done;
      });
      work = { owner: this, depth: 0, idle, resolve };
      saveWork.set(this.saveId, work);
    }
    work.depth++;
    return () => {
      if (--work.depth === 0) {
        saveWork.delete(this.saveId);
        work.resolve();
      }
    };
  }
  private game: ReturnType<typeof useGameStore>;
  private settings: ReturnType<typeof useSettingsStore>;
  private saveId: string;
  private orch: AgentOrchestrator | null = null;
  private abortController: AbortController | null = null;
  /** 正式接纳的锁内写入已开始；此后不再假装能撤销整个回合。 */
  private finalTurnCommitStarted = false;
  private currentStoryTurnKey: string | undefined;
  private currentTurnMessages: ChatMessage[] = [];
  /** 当前 run 的所有权标识；abort 后直到 finally 收尾前都保持，防止旧 run 清掉新 run。 */
  private activeRunId: string | null = null;
  /**
   * 🧩 本回合的回合号 N（回合开始时 `totalTurns + 1`）。插件待告知条目入队时记的是「最后完成的
   * 回合」，所以本回合组装看到的都是 `turn < N` 的条目；成功收口后按 N 清掉恰好这一批。
   * 失败回合不清，条目留给下一次尝试。
   */
  private pluginNotesTurnNo: number | null = null;
  /** Reject overlapping runs until cancellation, background writes and refresh have drained. */
  private runSeq = 0;
  private disposed = false;
  /** 当前回合内按 Agent 递增，生成不会因同名 Agent 而覆盖的调试调用 ID。 */
  private debugInvocationCounts = new Map<string, number>();
  private mainInvocationIds = new Map<string, string>();
  /** 真机修(2026-07-17): run() 加载的配置/世界书/预设，供侧链 buildAgentMessages 使用（此前恒 undefined → systemPrompt 退化 stub + 世界书恒空） */
  private chainData: {
    agentConfigs: AgentConfig[];
    worldBooks: WorldBook[];
    presets: AgentPreset[];
    // 🆕 F10: 默认层也挂在这里 —— 侧链 getEndpointForAgent 与主 DAG buildAgentConfigs
    //    走**同一个** boundPoolId 解析（覆写 ?? 默认），否则两侧对同一个 agent 会给出
    //    不同的解析结果（一侧吃默认层 model、另一侧裸读覆写）。
    agentDefaults: Record<string, Record<string, unknown>>;
  } | null = null;
  /** 本轮用于落库冻结的角色定义（已按受保护规则脱敏，不直接复用含明文 lore 的 forModel）。 */
  private currentTurnFreezeDefinitions: import('@engine/types/types-character').CharacterDefinition[] =
    [];
  /** 步5: 本轮共享 context 引用 — pre_check 剧情导演区块注入 / post_check 年度大纲检测需要 */
  private currentContext: AgentContext | null = null;
  /** 步5: 剧情异步落库任务（preCheckPlot/postCheckPlot），run() 末尾统一 await 避免 refreshFromDb 读到中间态 */
  private pendingPlotTasks: Promise<void>[] = [];
  /**
   * 🎵 本轮待播的配乐标记。Stage 1 只暂存，等状态落库+回读之后才真正选曲 ——
   * 理由见 run() 末尾。一轮多个标记时后者覆盖前者（以 AI 最后的判断为准）。
   */
  private pendingAudioMarker: PlayAudioMarker | null = null;
  /**
   * 上次据以选曲的地点。用来判断"地点变没变" —— 没变就不重选，
   * 同一地点里来回走动不该反复触发。空串表示还没选过。
   */
  private lastAudioLocation = '';
  /**
   * 🖼 本轮 story 刚产出的那条消息（id / turn / 正文）。
   *
   * 情景插画按 `(saveId, messageId, occurrence)` 反查挂回正文（D2），所以自动档开火
   * 时必须知道图挂在哪条消息上。**每轮 run() 开头清空** —— 上一轮的消息不该被这一轮
   * 的标记挂上去。
   */
  private lastStoryMessage: { id: string; turn: number; content: string } | null = null;
  /**
   * 本轮固定的 Story 模式（计划 §2.4）：`run()` 开跑前按「存档标记 × 开关」判定一次，
   * 本轮及其后置任务全程只读这个值 —— 中途切开关不影响已经开跑的这一轮。
   */
  private runMode: 'legacy' | 'v2' = 'legacy';
  private generationMode: GenerationMode = 'agent';
  private directCommitted = false;
  /**
   * v2 本轮的每回合摘要**草稿**（memory_summary 产出后解析）。只有回合被正式接纳
   * （编排器 status=completed）后才落库；失败 / 取消的回合直接丢弃（计划 §10.2）。
   * `null` = 本轮摘要没产出或解析失败。
   */
  private v2SummaryDraft: ParsedStoryTurnSummary | null = null;
  /** v2 本轮开始时的未结事件（归档判断的对照表与覆盖范围来源） */
  private v2OpenEvents: OpenStoryEvent[] = [];
  /** CTX-01：本回合交付原子结算报告（每轮开始重置；失败时约束摘要/归档并保留正文待核提示）。 */
  private turnDeliverySettlement: TurnDeliverySettlementReport | null = null;
  /**
   * Story v2 后台归档细化调度状态（CTX-03）：
   * 独立于前台回合的 `abortController` / `runSeq`，仅在 `dispose()`、切档或回退时中止。
   */
  private bgArchiveAbortController: AbortController | null = null;
  private bgArchiveWorkerPromise: Promise<void> | null = null;
  private bgArchiveRescanRequested = false;
  private bgArchiveBackfillPending = false;
  private bgArchiveFailedRetryIds = new Set<string>();
  private bgArchiveInFlightRetryIds = new Set<string>();
  private foregroundIdleResolvers: Array<() => void> = [];
  /**
   * 工坊 P2 (D5) 体积护栏: 已经因超限被拒过的来源 Agent。
   *
   * **每存档每来源只 toast 一次** —— 一个失控的世界书状态机会轮轮超限，
   * 每轮弹一次只会把玩家逼到关掉通知。内存级即可（本实例随存档创建），
   * 不新增任何持久化字段；累计诊断在 `game.ejsVarsRejections`。
   */
  private ejsRejectToasted = new Set<string>();
  /**
   * T16（设计 2026-08-09 §3.5）：最近一次 combat_trigger marker 的存档副本。
   *
   * coordinator 句柄的 `restart` 回调（重开战斗）拿它重新走 handleCombatTrigger
   * —— store 层接触不到 pipeline，重触发必须由本实例完成（它持有 marker 与全部
   * 引擎依赖）。整场战斗生命周期内有效；下次 combat_trigger 覆盖。
   */
  private _lastCombatMarker: CombatTriggerMarker | null = null;
  /**
   * 最近一场**已结算**战斗（2026-08-13 真机 debug：dispatcher 战后轮重触发战斗）。
   *
   * 战斗终局落库时记录（startCombatSession），`buildContext` 供给 `ctx.recentCombat` →
   * `{{RECENT_COMBAT}}` 渲染。内存级（与 `_lastCombatMarker` 同口径，不持久化）：
   * 战斗后的紧接着的下一轮是误触发高发窗口，覆盖它就够；跨会话场景里已有角色表
   * 自带 hp=0/死亡状态可判。放弃的战斗不记录（没发生过）。
   */
  private _recentCombat: RecentCombatInfo | null = null;
  /**
   * 🆕 在办沙盒战斗会话（Phase 2 / C2）。非 null = 一场沙盒战斗主持中。
   * 存权威 `CombatState` + 会话 transcript + 工具绑定；玩家输入经 coordinator
   * `submitPlayerIntent` 唤起下一轮 exchange。终局/放弃/离页清空。
   */
  private _combatSandbox: CombatSandboxSession | null = null;
  /**
   * 🧵 主线细化层（2026-09-09）：本轮闸门结果（pre 开始前求值一次）与同轮临时工作集。
   * 工作集 = pre 接受的声明 + post 暂存结算/揭示；**成功回合收口**才由 commitPlotThreadTurn
   * 落库，失败/取消整体丢弃、不消费冷却（实施计划 §3.5）。
   */
  private plotThreadGate: PlotThreadGateResult | null = null;
  private plotThreadTurn: PlotThreadTurnContext | null = null;
  private plotThreadSettlement: { updates: PlotThreadUpdate[]; revealedNames: string[] } = {
    updates: [],
    revealedNames: [],
  };

  /**
   * 取 EJS `ui.log` 调试日志快照（能力面 §3.11）。
   *
   * 环形缓冲**住在 game-store**（`ejsUiLog`）而不是本实例：之前它是这里的私有字段，
   * `getEjsDebugLog()` 全仓零调用点 —— 收集了、没人读。挪去 store 之后 DebugPanel
   * 直接读，也随导出 JSON 一起被带走。
   *
   * 刻意**不落真 console**：真机语料 5 个条目在用 `console.log` 调试，
   * 每回合每 Agent 都刷一遍，会把真正的报错淹掉。
   */
  getEjsDebugLog(): string[] {
    return [...(this.game.ejsUiLog ?? [])];
  }

  private stopPackRuntime: () => void;
  private async admitPackLease(): Promise<boolean> {
    const content = useContentStore();
    if (await content.ensurePackLeaseActive()) return true;
    this.notify(content.leaseMessage, 'warning');
    return false;
  }
  constructor(deps: GamePipelineDeps) {
    this.game = deps.gameStore;
    this.settings = deps.settingsStore;
    this.saveId = deps.saveId;
    const prevRefiner = activeBackgroundRefiners.get(this.saveId);
    if (prevRefiner && prevRefiner !== this) {
      prevRefiner.stopBackgroundArchiveRefinement();
    }
    let payload = getActivePackPayload();
    this.stopPackRuntime = subscribePackRuntime(() => {
      this.chainData = null;
      this.invalidatePromptSessions();
      const next = getActivePackPayload();
      if (next !== payload) {
        payload = next;
        this.abortController?.abort();
        this.stopBackgroundArchiveRefinement();
        this._combatSandbox = null;
        this.game.exitCombat();
      }
    });
  }

  // 🪦 Q-06：`syncSnapshotSettings` 已删。它把 settings-store 的两个字段每轮抄进
  //    Dexie `settings` 表，因为 createSnapshot 读的是那张表。桥只搬两个字段、
  //    且 `catch { console.warn }` 静默失败 —— 断了用户完全无感。
  //    现在引擎经 `engine-settings` 注入缝直接读 settings-store（真源只剩一处），
  //    provider 在 main.ts 启动时注册。

  /**
   * Story 上下文模式准入（计划 §2.4 / §11.3）：每一轮在**任何**消息落库与 LLM 请求之前判定。
   *
   * 模式在回合开始时由「存档标记 × 开关」确定，本轮及其后置任务都按这一次的结论走；
   * 回合中途切换开关不影响已经开跑的这一轮。
   *
   * 🔴 新模式的回合编排（P3–P5）未接入前，测试档一律阻断而**不**回落旧管线（T40）。
   */
  private admitStoryContextMode(): 'legacy' | 'v2' | null {
    const admission = decideStoryContextAdmission(
      this.game.activeSave,
      this.settings.settings.storyContextV2Enabled === true,
    );
    if (admission.ok) return admission.mode;
    this.notify(storyContextRejectionMessage(admission.reason), 'warning');
    return null;
  }

  /** toast 失败不改变任何结论（单测里常常没有可用的 UI store） */
  private async acceptDirectTurn(
    draft: DirectTurnDraft,
    context: AgentContext,
    controller: AbortController,
  ): Promise<void> {
    if (!this.isRunCurrent(controller)) throw new DOMException('Turn cancelled', 'AbortError');
    // 剧情关闭时的 plot 已在解析期清空（草稿 plotEnabled），这里不再复查
    const message = this.emitMessage(draft.content, 'assistant', {
      storyTurnStatus: 'pending',
      storyTurnKey: this.currentStoryTurnKey,
      ...(context.gameTime ? { storyGameTime: { ...context.gameTime } } : {}),
      // 分节断点随消息整体落库（Dexie 存整条 ChatMessage，无需迁移）；无标记时投影不带 stage
      ...(draft.stage ? { stage: draft.stage } : {}),
    });
    if (!message) throw new DOMException('Turn cancelled', 'AbortError');
    this.currentStoryTurnKey ??= message.id;
    this.currentTurnMessages.push({ ...message });
    this.lastStoryMessage = { id: message.id, turn: message.turn ?? 0, content: message.content };
    const { getCharacters, getSaveProfile } = await import('@engine/persistence/database');
    const built = buildDirectPatches(draft, {
      characters: await getCharacters(this.saveId),
      definitions: context.characterDefinitions ?? [],
      sourceTurnKey: this.currentStoryTurnKey,
      // 状态树协议的草稿要对着完整内核状态翻译；legacy 草稿不读档案，也就不多读这一次库
      ...(draft.treePatch ? { profile: await getSaveProfile(this.saveId) } : {}),
    });
    if (built.dropped.length > 0 || built.normalized.length > 0)
      this.recordDirectBuildNotes(built.dropped, built.normalized);
    this.recordDirectWriteStats(draft, built);
    // 本楼更新记录随正文消息一起接纳（§12.2）：先落到 pending 行上，提交时整行改成 accepted
    if (built.stateUpdates) await this.attachStateUpdates(message.id, built.stateUpdates);
    // 结构化战斗关闭时不建战斗记录、不追加结算补丁，combat 传 undefined 让休眠记录原样保留
    //（传 null 会清掉存档里的 worldFlags.directCombat）。开关按生成时口径（草稿携带），不重读
    const combat: Omit<ReturnType<typeof buildDirectCombat>, 'record'> & {
      record: ReturnType<typeof buildDirectCombat>['record'] | undefined;
    } = draft.structuredCombat
      ? buildDirectCombat(
          draft.updates.combat,
          readDirectCombat(this.game.saveProfile),
          built.characters,
          built.patches,
          this.currentStoryTurnKey,
        )
      : { record: undefined, patches: [] };
    const manager = createStateManager(this.saveId, {
      onMaintenanceWarning: (warning) => this.notify(warning, 'warning'),
    });
    const outcome = await manager.commitDirectTurn({
      patches: [...built.patches, ...combat.patches],
      messages: this.currentTurnMessages,
      turnKey: this.currentStoryTurnKey,
      combat: combat.record,
      eventTrigger: scanEventTriggers(draft.raw)[0]?.name,
      isCurrent: () => this.isRunCurrent(controller),
      onCommitStart: () => {
        this.finalTurnCommitStarted = true;
      },
    });
    this.directCommitted = true;
    for (const m of this.currentTurnMessages) {
      m.storyTurnStatus = 'accepted';
      const shown = this.game.messages.find((row) => row.id === m.id);
      if (shown) shown.storyTurnStatus = 'accepted';
    }
    this.game.setPendingOptions(draft.options);
    if (outcome === 'already-accepted') {
      if (this.generationMode === 'direct_cached') invalidateDirectContext(this.saveId);
      return;
    }
    // 本次调用真正提交了核心状态才提示（already-accepted 时本草稿的补丁没有应用）：
    // 只提示一次，缺区块优先；否则合计解析与建补丁两处的丢弃数
    const droppedCount = (draft.dropped?.length ?? 0) + built.dropped.length;
    if (draft.updatesMissing)
      this.notify('本楼只保存了正文：模型没有输出状态更新，可回退后重新生成', 'warning');
    else if (droppedCount > 0)
      this.notify(
        `本楼已接纳；${droppedCount} 项状态更新格式有误已忽略（调试面板可查看）`,
        'warning',
      );
    await this.orch?.acceptDirectCache(this.currentTurnMessages);
    // 🔴 核心提交成功 = 本楼已接纳。之后的回合收尾（时间推进 / 角色经历 / 回合计数与快照）
    // 必须跑完，**不再**看取消信号或「是否仍是当前存档」：delta_time 是时间推进的唯一来源，
    // 角色更新、totalTurns 与回合快照也没有任何后续重放路径，半途放弃就永久丢失
    // （回退一楼会跳两楼）。这些写入全部按 this.saveId 寻址、经 per-save 写锁串行，
    // 切走存档也不会写错档。取消只在核心提交之前、或收尾完成之后生效。
    const auxiliary = async (label: string, task: () => Promise<unknown>) => {
      try {
        await task();
      } catch (error) {
        this.notify(
          `本楼已接纳，${label}未完成：${error instanceof Error ? error.message : String(error)}`,
          'warning',
        );
      }
    };
    // 只有最新一楼保留前值与后值（§12.2）：赶在回合快照之前清掉更早楼层的，快照载荷带整份消息
    await this.stripEarlierStateUpdateValues(Boolean(built.stateUpdates));
    // legacy 下 deltaTime 就是 time.delta_time；tree 下取 /世界/时间 的汇总
    await auxiliary('时间推进', () => manager.applyTimeAdvance(built.deltaTime));
    await auxiliary('旅程更新', () => manager.syncMapJourney());
    const plotResult = (agentId: string, data: Record<string, unknown>): AgentResult => ({
      agentId,
      output: data,
      rawResponse: JSON.stringify(data),
      tokensUsed: 0,
      cacheHit: false,
      duration: 0,
    });
    if (draft.updates.plot.pre) {
      this.handlePlotPreCheck(plotResult('plot_pre_check', draft.updates.plot.pre));
      await Promise.all(this.pendingPlotTasks);
      this.pendingPlotTasks = [];
    }
    if (draft.updates.plot.post)
      await auxiliary('剧情保存', () =>
        this.persistPlotPostCheck(plotResult('plot_post_check', draft.updates.plot.post!)),
      );
    await auxiliary('角色经历保存', async () => {
      const { getSaveProfile, getMessages } = await import('@engine/persistence/database');
      const endTime = (await getSaveProfile(this.saveId))?.gameTime;
      for (const m of this.currentTurnMessages)
        if (m.role === 'assistant' && endTime) m.storyGameTime = { ...endTime };
      // store 自己仍会拒绝写非活跃存档：存档已切走时只放弃结束时间回写，经历照常提交
      if (
        !(await this.game.setStoryTurnStatus(
          this.currentTurnMessages,
          'accepted',
          this.currentStoryTurnKey!,
          () => true,
        )) &&
        this.ownsActiveSave
      )
        throw new Error('来源消息已改变');
      // 来源回合按库内消息解析（不读 store 投影），切档后仍指向本存档
      const turn = collectCompleteStoryTurns(await getMessages(this.saveId)).find(
        (row) => row.key === this.currentStoryTurnKey,
      );
      if (!turn) throw new Error('找不到已接纳的来源回合');
      // 用建补丁后过滤过的版本：指向不存在人物的条目已在 buildDirectPatches 里丢弃并计入提示
      const warnings = await manager.commitCharacterUpdates(
        built.characterUpdates,
        storyTurnSource(turn),
      );
      for (const warning of warnings) this.notify(warning, 'warning');
      await manager.initializeCharacterDefinitions(this.currentTurnFreezeDefinitions);
    });
    await auxiliary('剧情收尾', () => this.commitPlotThreadTurnIfAny());
    await auxiliary('随机事件收尾', () => manager.syncRandomEventsForTurn());
    await auxiliary('回合快照', () => manager.advanceTurn());
    // 🧩 本楼已接纳：清掉本回合消费过的插件待告知条目并同步修订本回合快照（锁外调用，失败不致命）
    await this.clearConsumedPluginNotes();
    // 收尾已完成；此后的记忆摘要是可选的尽力而为，取消/切档在这里才生效
    if (!this.isRunCurrent(controller)) return;
    await this.game.refreshFromDb(this.saveId);
    this.pendingAudioMarker = scanPlayAudioMarkers(draft.raw).slice(-1)[0] ?? null;
    const fresh = this.buildContext(context.userInput, this.currentStoryTurnKey);
    fresh.agentOutputs = context.agentOutputs;
    fresh.characterDefinitions = context.characterDefinitions;
    this.currentContext = fresh;
    await auxiliary('记忆摘要', () => this.orch!.summarizeDirectTurn(fresh));
    if (this.runMode === 'v2') {
      await auxiliary('摘要保存', () => this.commitStoryTurnSummary());
      await this.scheduleBackgroundMemoryFollowup();
    }
  }

  /**
   * 建补丁时的连锁丢弃与纠正：分别记 warn `direct.output_dropped` / `direct.output_normalized`，
   * 并追加到本回合 direct_main 调试记录的 outputWarnings（解析期的丢弃已由 generateDirectTurn
   * 写进结果）。纠正项带「已纠正：」前缀，与丢弃项区分；legacy 建补丁恒无纠正。
   */
  private recordDirectBuildNotes(dropped: string[], normalized: string[]): void {
    if (dropped.length > 0)
      logEngine(
        'warn',
        'direct.output_dropped',
        `直出状态更新有 ${dropped.length} 项无法应用，已忽略`,
        () => ({ notes: dropped }),
        { agentId: 'direct_main' },
      );
    if (normalized.length > 0)
      logEngine(
        'warn',
        'direct.output_normalized',
        `直出状态更新有 ${normalized.length} 处已自动纠正`,
        () => ({ notes: normalized }),
        { agentId: 'direct_main' },
      );
    const warnings = [...dropped, ...normalized.map((note) => `已纠正：${note}`)];
    const entry = this.findDirectDebugEntry();
    if (!entry) return;
    this.game.addAgentLogEntry({
      ...entry,
      outputWarnings: [...(entry.outputWarnings ?? []), ...warnings],
    });
  }

  /** 本回合 direct_main 的调试记录（没有活动回合或记录时为 undefined） */
  private findDirectDebugEntry(): DebugAgentEntry | undefined {
    const turnId = this.activeRunId;
    if (!turnId) return undefined;
    const invocationId = this.mainInvocationIds.get(`${turnId}\u0000direct_main`);
    return this.game.agentLogHistory
      ?.find((turn) => turn.id === turnId)
      ?.entries.find((e: DebugAgentEntry) => e.invocationId === invocationId);
  }

  /**
   * 状态写入统计（§7.1）在建补丁之后才完整：把解析期的初步值补上建补丁期的丢弃与逐条记录，
   * 写回本回合 direct_main 的结果与调试记录，并记本楼唯一一条 `state.write_stats`。
   * 整楼拒收的楼不走这里（generateDirectTurn 已记）。协议取草稿携带的生成时口径，不重读开关。
   */
  private recordDirectWriteStats(
    draft: DirectTurnDraft,
    built: ReturnType<typeof buildDirectPatches>,
  ): void {
    const result = this.orch?.getResults().get('direct_main');
    const stats = summarizeStateWrites(draft.stateProtocol, draft, built);
    if (result) result.stateWriteStats = stats;
    const entry = this.findDirectDebugEntry();
    logStateWriteStats(stats, entry?.model ?? '');
    if (entry) this.game.addAgentLogEntry({ ...entry, stateWriteStats: stats });
  }

  /**
   * 把本楼状态更新记录写到本楼 assistant 正文消息上（状态树协议，§12.2）。
   * 库内那一行按读-改-写在存档写锁里只补这一个字段，再同步内存里的回合副本与展示投影；
   * 核心提交随后按库内行整行改成 accepted，记录随行。
   */
  private async attachStateUpdates(messageId: string, record: StateUpdateRecord): Promise<void> {
    const { getDatabase } = await import('@engine/persistence/database');
    await withSaveWriteLock(this.saveId, async () => {
      const table = getDatabase().messages;
      const row = await table.get(messageId);
      if (row && row.saveId === this.saveId)
        await table.put({ ...row, stateUpdates: cloneStateUpdates(record) });
    });
    const copy = this.currentTurnMessages.find((m) => m.id === messageId);
    if (copy) copy.stateUpdates = cloneStateUpdates(record);
    const shown = this.game.messages.find((row) => row.id === messageId);
    if (shown) shown.stateUpdates = cloneStateUpdates(record);
  }

  /**
   * 接纳新一楼时清掉更早楼层记录里的前值与后值（§12.2：只有最新一楼保留，
   * 快照载荷带整份消息，留着会被每张快照复制一遍）。只动带 before/after 的行，
   * 本楼没有更新记录（legacy）且内存里的消息也没有任何带前后值的记录时整个跳过，
   * 不进写锁读全档消息（legacy 存档每楼都会走到这里）。失败不影响本楼接纳，记 warn 即可，下一楼会再清。
   */
  private async stripEarlierStateUpdateValues(thisTurnHasRecord: boolean): Promise<void> {
    const current = new Set(this.currentTurnMessages.map((m) => m.id));
    if (
      !thisTurnHasRecord &&
      !this.game.messages.some(
        (row) => !current.has(row.id) && row.stateUpdates && hasStateUpdateValues(row.stateUpdates),
      )
    )
      return;
    try {
      const { getMessages, saveMessages } = await import('@engine/persistence/database');
      const changed = await withSaveWriteLock(this.saveId, async () => {
        const next = (await getMessages(this.saveId))
          .filter(
            (row) =>
              !current.has(row.id) && row.stateUpdates && hasStateUpdateValues(row.stateUpdates),
          )
          .map((row) => ({ ...row, stateUpdates: stripStateUpdateValues(row.stateUpdates!) }));
        if (next.length > 0) await saveMessages(next);
        return next;
      });
      for (const row of changed) {
        const shown = this.game.messages.find((m) => m.id === row.id);
        if (shown) shown.stateUpdates = cloneStateUpdates(row.stateUpdates);
      }
    } catch (error) {
      logEngine(
        'warn',
        'direct.state_updates_strip_failed',
        '清理上一楼状态更新记录的前后值失败',
        () => ({ error: error instanceof Error ? error.message : String(error) }),
        { agentId: 'direct_main' },
      );
    }
  }

  /** toast 失败不改变任何结论（单测里常常没有可用的 UI store） */
  private notify(message: string, level: 'warning' | 'error'): void {
    try {
      useUIStore().toast(message, level, 6000);
    } catch {
      /* ignore */
    }
  }

  /** 发送开场 Prompt（首次加载存档时调用），作为首条用户消息注入管线 */
  async sendOpeningPrompt(onStoryChunk?: StoryChunkCallback): Promise<void> {
    if (!this.ownsActiveSave) return;
    if (!(await this.admitPackLease())) return;
    // 🔴 必须早于 markOpeningPromptConsumed：被拒的一轮不许烧掉开场认领
    if (!this.admitStoryContextMode()) return;
    const release = this.acquireSaveWork();
    if (!release) return;
    try {
      await this.executeOpeningPrompt(onStoryChunk);
    } finally {
      release();
    }
  }

  private async executeOpeningPrompt(onStoryChunk?: StoryChunkCallback): Promise<void> {
    const prompt = this.game.openingPrompt;
    if (!prompt) return;
    // Claim before starting the long pipeline. A page remount can create a second
    // GamePipeline while the first one is still running.
    const claimed = await this.game.markOpeningPromptConsumed();
    if (!claimed) return;
    if (!this.ownsActiveSave) {
      await this.game.releaseOpeningPromptClaim(this.saveId);
      return;
    }

    // run() 会先落库用户消息，所以重试前得知道这条已经在了 —— 否则归还认领等于放行重复。
    const promptAlreadyRendered = this.game.messages.some(
      (msg) => msg.role === 'user' && msg.content === prompt,
    );
    // 开场 prompt 作为真正的用户消息渲染 + 注入历史，让下游 Agent 能读到装备/技能/背景/命定核心等
    const ok = await this.run(prompt, onStoryChunk, /* isUserMessage */ !promptAlreadyRendered);
    if (ok) return;

    // The store verifies persisted narrative against the original save before releasing.
    if (!this.ownsActiveSave || !this.game.messages.some((msg) => msg.role === 'assistant')) {
      await this.game.releaseOpeningPromptClaim(this.saveId);
    }
  }

  /** 核心: 将用户输入送入 Agent 管线。返回 true 表示管线成功完成。 */
  async run(
    userInput: string,
    onStoryChunk?: StoryChunkCallback,
    isUserMessage = true,
    sourceMessageId?: string,
  ): Promise<boolean> {
    const mode = this.admitStoryContextMode();
    if (!mode) return false;
    const release = this.acquireSaveWork();
    if (!release) return false;
    try {
      // 本轮模式在此固定（同一实例一次只跑一轮：executeRun 对 abortController 有重入守卫）
      if (!this.abortController) {
        this.runMode = mode;
        this.generationMode = resolveGenerationMode(this.game.activeSave);
      }
      return await this.executeRun(userInput, onStoryChunk, isUserMessage, sourceMessageId);
    } finally {
      release();
    }
  }

  private async executeRun(
    userInput: string,
    onStoryChunk?: StoryChunkCallback,
    isUserMessage = true,
    sourceMessageId?: string,
  ): Promise<boolean> {
    if (this.abortController || !this.ownsActiveSave) return false;
    console.log(
      '[GamePipeline] run() called — userInput length:',
      userInput.length,
      'isUserMessage:',
      isUserMessage,
    );
    console.log('[GamePipeline] userInput preview:', userInput.slice(0, 300));
    const mySeq = ++this.runSeq;
    const controller = new AbortController();
    this.abortController = controller;
    this.finalTurnCommitStarted = false;
    this.directCommitted = false;
    this.currentStoryTurnKey = undefined;
    this.currentTurnMessages = [];
    this.turnDeliverySettlement = null;
    this.game.isGenerating = true;
    // 🧩 回合开始：isGenerating 已为真，此后插件写入一律 BUSY（设计 §6.1）。
    //    本回合必以 turn.end / turn.failed 之一收尾（见 finally 末尾）。
    this.pluginNotesTurnNo = (this.game.activeSave?.metadata?.totalTurns ?? 0) + 1;
    emitPluginTurnSignal({ type: 'turn.start', saveId: this.saveId });
    let activityRunId: string | null = null;
    let activityOutcome: 'completed' | 'failed' | 'cancelled' = 'failed';
    let activityMessage: string | undefined;
    /** 回合级抛出的错误（GAME-05）：交给 store 归类成玩家看得懂的原因 */
    let activityError: unknown;
    /** 引擎日志的回合作用域：与 activityRunId 同生同灭，finally 里随 finishAgentLogTurn 结束 */
    let logScope: EngineLogScope | null = null;

    try {
      // 🧩 发送侧等待（设计 §6.1）：回合开始前已发起的插件提交（落库 + 快照修补）必须先落地，
      //    再读状态组上下文 —— 否则本回合会拿着插件写入之前的陈旧状态。永不 reject。
      await whenPluginWritesSettled();
      if (!(await this.admitPackLease()) || !this.isRunCurrent(controller)) return false;
      // 1. 先快照既有历史；当前输入只走 userInput，避免同时出现在 NARRATIVE 与 USER_INPUT。
      const existingSourceMessageId = isUserMessage
        ? undefined
        : (sourceMessageId ??
          [...this.game.messages].reverse().find((message) => message.role === 'user')?.id);
      const context = this.buildContext(userInput, existingSourceMessageId);

      // 重试只保留原输入作来源，旧失败正文不与新尝试或相邻回合合并。
      if (existingSourceMessageId) {
        const sourceIndex = this.game.messages.findIndex((m) => m.id === existingSourceMessageId);
        if (sourceIndex < 0) return false;
        const user = this.game.messages[sourceIndex];
        if (isDirectMode(this.generationMode) && user.storyTurnStatus === 'accepted') {
          this.notify('这楼已经接纳，请先回退到生成前再重新生成。', 'warning');
          return false;
        }
        const oldAttempt: ChatMessage[] = [];
        for (let i = sourceIndex + 1; i < this.game.messages.length; i++) {
          const message = this.game.messages[i];
          if (message.role === 'user') break;
          if (message.role === 'assistant' && !message.diagnostic) oldAttempt.push(message);
        }
        if (oldAttempt.length > 0)
          await this.game.setStoryTurnStatus(oldAttempt, 'failed', user.id, () =>
            this.isRunCurrent(controller),
          );
        if (
          !(await this.game.setStoryTurnStatus([user], 'pending', user.id, () =>
            this.isRunCurrent(controller),
          ))
        )
          return false;
        this.currentStoryTurnKey = user.id;
        this.currentTurnMessages.push({ ...user });
      }
      // 新消息先 pending，只有正式接纳才能进入窗口/补建。
      const userMessage = isUserMessage
        ? this.emitMessage(userInput, 'user', {
            storyTurnStatus: 'pending',
            ...(context.gameTime ? { storyGameTime: { ...context.gameTime } } : {}),
          })
        : undefined;
      const boundSourceMessageId = userMessage?.id ?? existingSourceMessageId;
      this.currentStoryTurnKey = boundSourceMessageId;
      context.sourceTurnKey = boundSourceMessageId;
      if (userMessage) this.currentTurnMessages.push({ ...userMessage });
      activityRunId = this.game.startAgentActivityRun(boundSourceMessageId);
      this.activeRunId = activityRunId;
      const logTurn = (this.game.activeSave?.metadata?.totalTurns ?? 0) + 1;
      this.game.startAgentLogTurn({
        id: activityRunId,
        saveId: this.saveId,
        turn: logTurn,
        sourceMessageId: boundSourceMessageId,
      });
      // 层 = 一条玩家输入：重新生成同一条输入（同一个来源消息 id）归入当前层，不开新层
      logScope = beginLogScope({
        saveId: this.saveId,
        turnId: activityRunId,
        turn: logTurn,
        ...(boundSourceMessageId ? { layerKey: boundSourceMessageId } : {}),
      });
      this.game.setPendingOptions([]); // 新一轮开始，清掉上一轮的行动选项

      // 2. 构建 endpoints & context
      const endpoints = this.buildEndpoints();
      this.currentContext = context;
      this.pendingPlotTasks = [];
      this.pendingAudioMarker = null;
      this.lastStoryMessage = null;
      this.pendingCharacterUpdates = [];
      await this.loadPlotData(context);
      // 🧵 主线细化层：pre 开始前先求本轮闸门（on 时供值；失败静默 over）
      this.preparePlotThreadGate(context);

      // 2.5 加载预设和世界书（自 fetch agent-config.json，不依赖 store 异步初始化）
      const { presets, agentDefaults } = await this.loadPresets();
      // 定义是给引擎的目录，链接的世界书条目才是给模型的人设：解析链接，条目没加载上时回落定义自带 lore。
      // 露骨内容开关：给模型的那份按开关投影（剔整条标记角色、因露骨被剔的链接不回落 lore）；
      // 冻结 / 挂定义吃与开关无关的版本（旧档现转、链接解析都用开关过滤之前的书）—— 永不写回存档。
      // 过滤前 / 过滤后两份出自同一次读取、同一份存档白名单（loadWorldBookSets）：读失败时两份同为空，
      // 空定义不冻结，本轮不冻结、下轮再试 —— 不会拿开关过滤后的书去冻结
      const metadata = this.game.activeSave?.metadata;
      const nsfwOn = nsfwEnabled();
      const { books: worldBooks, sourceBooks } = await this.loadWorldBookSets(nsfwOn);
      const definitions = prepareTurnCharacterDefinitions({
        frozen: metadata?.characterDefinitions,
        books: worldBooks,
        sourceBooks,
        nsfwEnabled: nsfwOn,
      });
      context.characterDefinitions = definitions.forModel;
      this.currentTurnFreezeDefinitions = definitions.toFreeze;
      await createStateManager(this.saveId).initializeCharacterDefinitions(
        definitions.toFreeze,
        () => this.isRunCurrent(controller),
      );
      const { getCharacters, getDatabase } = await import('@engine/persistence/database');
      context.characters = await getCharacters(this.saveId);
      // 在共享 AgentContext 上统一按开局元数据补建缺失的受保护 fixedLore，
      // 让 story / direct_main / entity_gen 及 EJS lore.get 共享同一份补建结果（含本地单书环境）。
      const playerCharacter = context.characters.find((c) => c.type === 'player');
      context.fixedLore = hydrateMissingFixedLore(context.fixedLore, worldBooks, {
        characterName: playerCharacter?.name ?? metadata?.characterName,
        userName: metadata?.userName ?? playerCharacter?.name,
        agentId: isDirectMode(this.generationMode) ? 'direct_main' : 'story',
      });
      if (isDirectMode(this.generationMode))
        context.characters = projectDirectCombatCharacters(
          context.characters,
          readDirectCombat(this.game.saveProfile),
        );
      const sourceTurns = collectCompleteStoryTurns(context.history);
      context.characterChronicle = (
        await getDatabase().characterChronicle.where('saveId').equals(this.saveId).toArray()
      ).filter(
        (entry) =>
          entry.source.kind === 'definition' ||
          sourceTurns.some(
            (turn) => entry.source.kind === 'turn' && storyMemorySourceMatches(entry.source, turn),
          ),
      );

      // 2.6 构建 Agent 配置（用已加载的 agentDefaults 替代 projectAgentDefaults）
      const agentConfigs = this.buildAgentConfigs(
        agentDefaults,
        onStoryChunk,
        isDirectMode(this.generationMode),
        presets,
      );

      // 真机修(2026-07-17): 侧链 (char/item/craft) 调用 buildAgentMessages 时需要
      // configs/worldBooks/presets 才能拿到完整 systemPrompt + 世界书上下文，
      // 把这三个值挂实例传给事件回调（回调通过闭包捕获 run() 局部变量）。
      this.chainData = { agentConfigs, worldBooks, presets, agentDefaults };

      // 2.7 Story 上下文新模式（v2）：分区组装输入 + memory_summary 换用每回合摘要契约
      this.v2SummaryDraft = null;
      this.v2OpenEvents = [];
      let storyContext: OrchestratorOptions['storyContext'];
      if (this.runMode === 'v2') {
        const prepared = await this.prepareStoryContextV2(agentDefaults, context);
        if (!prepared) return false;
        storyContext = prepared;
        const summaryIndex = agentConfigs.findIndex((c) => c.agentId === 'memory_summary');
        if (summaryIndex >= 0) {
          // 🔴 只换提示词与模板，端点 / 模型 / 采样参数照用户设置（克隆整条，见 withImagePromptSystem）。
          //    旧模式的 memory_summary 契约一个字不动 —— 新格式绝不交给旧处理器（计划 §11.2）。
          agentConfigs[summaryIndex] = {
            ...agentConfigs[summaryIndex],
            systemPrompt: STORY_TURN_SUMMARY_SYSTEM_PROMPT,
            template: STORY_TURN_SUMMARY_TEMPLATE,
            promptTemplate: { fixedSystem: STORY_TURN_SUMMARY_SYSTEM_PROMPT, fixedExamples: '' },
          };
        }
        // 召回同理：LLM 模式读编号候选清单（Embedding 模式不用提示词，换了也无害）
        const recallIndex = agentConfigs.findIndex((c) => c.agentId === 'memory_recall');
        if (recallIndex >= 0) {
          agentConfigs[recallIndex] = {
            ...agentConfigs[recallIndex],
            systemPrompt: STORY_RECALL_SYSTEM_PROMPT,
            template: STORY_RECALL_TEMPLATE,
            promptTemplate: { fixedSystem: STORY_RECALL_SYSTEM_PROMPT, fixedExamples: '' },
          };
        }
      }

      // 3. 创建编排器
      const options: OrchestratorOptions = {
        pipeline: this.runMode === 'v2' ? STORY_CONTEXT_V2_PIPELINE : DEFAULT_AGENT_PIPELINE,
        ...(storyContext ? { storyContext } : {}),
        context,
        agentConfigs,
        endpoints,
        saveId: this.saveId,
        ...(this.currentStoryTurnKey ? { sourceTurnKey: this.currentStoryTurnKey } : {}),
        isCurrent: () => this.isRunCurrent(controller),
        presets,
        worldBooks,
        memoryRetrieval: {
          mode: this.settings.settings.memoryRecallMode ?? 'llm',
          embeddingEndpoint: this.buildRetrievalEndpoint('embedding'),
          rerankerEndpoint: this.buildRetrievalEndpoint('reranker'),
          candidateCount: Math.max(
            this.settings.settings.memoryRecallCount ?? 20,
            this.settings.settings.memoryCandidateCount ?? 60,
          ),
          resultCount: this.settings.settings.memoryRecallCount ?? 20,
        },
      };
      const events = this.buildEventHandlers(activityRunId);
      this.orch = new AgentOrchestrator(options, events);

      if (isDirectMode(this.generationMode)) {
        const cached = this.generationMode === 'direct_cached';
        const draft = await this.orch.runDirect(
          readDirectCombat(this.game.saveProfile),
          cached ? (this.settings.settings.directCacheProvider ?? 'prefix') : undefined,
          cached
            ? {
                maxTurns: this.settings.settings.directCacheRebuildTurns,
                growthLimit: this.settings.settings.directCacheGrowthLimit,
              }
            : undefined,
          // 状态树协议的新闻投影来自存档档案（AgentContext 不带新闻）；legacy 下引擎忽略
          { news: this.game.saveProfile?.news ?? [] },
        );
        await this.acceptDirectTurn(draft, context, controller);
        activityOutcome = 'completed';
        return true;
      }

      // 4. 运行管线
      const orchResult = await this.orch.run();

      // 🔒 P0-03: 仅在管线成功完成时推进回合 + 打快照。
      // 此前无论 agent 是否失败/中止都 advanceTurn，会消耗玩家输入却不产生有效回复，
      // 还把半成品状态存进快照。status='failed'（管线校验失败、必需阶段失败、或 abort
      // 让 story fetch 抛 AbortError）时跳过 —— 玩家输入已入消息流但回合不推进，可安全重发。
      // refreshFromDb 仍会把已部分落库的 patch 回读，不丢已生成的正文。
      if (orchResult.status !== 'completed' || !this.isRunCurrent(controller)) {
        console.warn(
          '[GamePipeline] 管线未完成 (status=' + orchResult.status + ')，跳过回合推进/快照',
        );
        // GAME-16：两条出路（保留已写内容重试 / 回退并重试）的说明由失败卡片给出，
        //    这里只陈述发生了什么；失败原因由 store 从失败步骤归类（GAME-05）
        if (controller.signal.aborted) {
          activityOutcome = 'cancelled';
          activityMessage = '本回合已停下，已写入的状态不会自动撤销。';
        } else {
          activityOutcome = 'failed';
          activityMessage = '世界的回应在此中断，已写入的状态不会自动撤销。';
        }
        return false;
      }

      // 4.5 步5: 等待剧情落库任务（preCheckPlot/postCheckPlot/年度大纲）完成
      if (this.pendingPlotTasks.length > 0) {
        await Promise.all(this.pendingPlotTasks);
        this.pendingPlotTasks = [];
      }

      if (!this.isRunCurrent(controller)) throw new DOMException('Turn cancelled', 'AbortError');
      // The narrator can introduce a character even if the dispatcher missed its generation marker.
      const currentCharacters = await getCharacters(this.saveId);
      const missingCharacters = this.pendingCharacterUpdates.filter(
        (update) =>
          !currentCharacters.some(
            (c) => c.name === update.name || c.aliases?.includes(update.name),
          ),
      );
      if (missingCharacters.length)
        await this.handleCharacterGen(
          missingCharacters.map((update) => ({
            type: 'entity_gen_request' as const,
            rawContent: '',
            position: 0,
            bodyText: '沿用主叙事给出的初始人物资料。',
            attributes: {
              entityType: 'character' as const,
              characterName: update.name,
              characterType: 'npc',
            },
          })),
          context,
          activityRunId,
        );
      if (!this.isRunCurrent(controller)) throw new DOMException('Turn cancelled', 'AbortError');
      const { getSaveProfile } = await import('@engine/persistence/database');
      const endTime = (await getSaveProfile(this.saveId))?.gameTime;
      if (endTime)
        for (const message of this.currentTurnMessages) {
          if (message.role === 'assistant') message.storyGameTime = { ...endTime };
        }
      if (
        !this.lastStoryMessage ||
        !this.currentStoryTurnKey ||
        !(await this.game.setStoryTurnStatus(
          this.currentTurnMessages,
          'accepted',
          this.currentStoryTurnKey,
          () => this.isRunCurrent(controller),
          () => {
            this.finalTurnCommitStarted = true;
          },
        ))
      )
        throw new DOMException('Turn no longer current', 'AbortError');

      const acceptedTurn = collectCompleteStoryTurns(this.game.messages).find(
        (turn) => turn.key === this.currentStoryTurnKey,
      );
      if (acceptedTurn && this.pendingCharacterUpdates.length) {
        const warnings = await createStateManager(this.saveId).commitCharacterUpdates(
          this.pendingCharacterUpdates,
          storyTurnSource(acceptedTurn),
          () => this.isRunCurrent(controller),
        );
        for (const warning of warnings) this.notify(warning, 'warning');
      }
      await createStateManager(this.saveId).initializeCharacterDefinitions(
        this.currentTurnFreezeDefinitions,
        () => this.isRunCurrent(controller),
      );

      // 4.6 🧵 主线细化层收口：成功回合在 advanceTurn **之前**提交（幂等；
      //     失败只警示不阻塞本轮 —— 退出通道是既有诊断日志，不追加自动 LLM 重试）。
      try {
        await this.commitPlotThreadTurnIfAny();
      } catch (err) {
        console.warn('[GamePipeline] 主线细化收口失败（本回合细化未保存）:', err);
      }

      // 5. 回合推进（M5 每轮一拍）: totalTurns +1 + 打 reason='turn' 快照。
      //    放在 finally 的 refreshFromDb 之前，Pinia 能立即读到新 totalTurns/activeSnapshotId。
      try {
        await createStateManager(this.saveId).advanceTurn(() => this.isRunCurrent(controller));
      } catch (err) {
        console.error('[GamePipeline] advanceTurn 失败（已提交副作用不会自动撤销）:', err);
        throw err;
      }
      // 🧩 回合已推进：清掉本回合消费过的插件待告知条目并同步修订当前回合快照，防止回退快照后复活重注
      await this.clearConsumedPluginNotes();

      // CTX-03：前台只等待已接纳回合的必要记忆写入（摘要 + 简要归档 + 待细化重试记录）；
      // 原文详情细化与旧任务重试移出前台路径，写入完成后立即解锁输入。
      if (this.runMode === 'v2') {
        await this.commitStoryTurnSummary();
        await this.scheduleBackgroundMemoryFollowup();
      }

      activityOutcome = 'completed';
      return true;
    } catch (err) {
      // Abort 错误不视为真正的失败
      if ((err as Error)?.name === 'AbortError') {
        console.log('[GamePipeline] 管线已中止');
        activityOutcome = 'cancelled';
        activityMessage = '本回合已停下，已写入的状态不会自动撤销。';
        return false;
      }
      // 🔴 F10：显式端点绑定失效 = fail-stop。此时**任何 provider 都尚未收到请求**，
      // 本轮直接放弃（用户输入已入消息流、回合不推进，可修设置后重发）。
      if (err instanceof EndpointBindingError) {
        console.error('[GamePipeline] 端点绑定失效，本轮停发（fail-closed）:', err.message);
        activityOutcome = 'failed';
        activityMessage = '世界的回应在此中断，已写入的状态不会自动撤销。';
        activityError = err;
        try {
          useUIStore().toast(err.message, 'error', 6000);
        } catch {
          /* toast 失败不影响本轮失败判定 */
        }
        return false;
      }
      console.error('[GamePipeline] 管线运行失败:', err);
      // 2026-11-20：toast 只给脱敏 + 截断后的摘要（原先直接拼 err.message，可能带出上游原文 / 密钥片段）；
      // 完整分类与恢复入口仍在回合恢复面板。
      if (isDirectMode(this.generationMode))
        this.notify(`直出未完成：${sanitizeFailureDetail(err) ?? '未知错误'}`, 'error');
      activityOutcome = 'failed';
      activityMessage = '世界的回应在此中断，已写入的状态不会自动撤销。';
      activityError = err;
      return false;
    } finally {
      try {
        if (this.generationMode === 'direct_cached' && !this.directCommitted) {
          // 核心提交已开始却未确认接纳：状态可能已落库而缓存缺这一楼，只能整体失效。
          // 提交前失败（输出被拒、校验不过、取消）不改存档，失败楼也不进历史，
          // 上一份已接纳会话仍与历史一致 —— 只丢弃本次尝试，重试与下一楼继续复用前缀。
          if (this.finalTurnCommitStarted) invalidateDirectContext(this.saveId);
          else this.orch?.discardDirectCache();
        }
        if (
          !this.directCommitted &&
          activityOutcome !== 'completed' &&
          this.currentStoryTurnKey &&
          this.currentTurnMessages.length > 0
        ) {
          await this.game
            .setStoryTurnStatus(
              this.currentTurnMessages,
              'failed',
              this.currentStoryTurnKey,
              () => this.ownsActiveSave,
            )
            .catch((err) => console.warn('[GamePipeline] 失败尝试标记未保存:', err));
        }
        // 🔴 并行化改造（2026-08-16）：后台任务（memory_summary embedding 落库 /
        // 剧情落库）不响应 abort，会在管线早退后悬空继续跑。回读之前统一收尾
        // （allSettled：postCheckPlot 等任务自带 try/catch，不拒绝也要兜底），
        // 否则 refreshFromDb 会读到任务写到一半的中间态。
        // completed 路径的 await 在 4.5 处已跑过（advanceTurn 之前），这里幂等。
        if (this.pendingPlotTasks.length > 0) {
          await Promise.allSettled(this.pendingPlotTasks);
          this.pendingPlotTasks = [];
        }
        // 🆕 管线中 StateManager / 侧链 (char_gen/item_gen/craft_gen) 直接写 Dexie，
        // 这里统一回读，让 Pinia 内存态（characters/metadata/saveProfile）与 DB 对齐，
        // DebugPanel 导出和右侧状态栏才能拿到最新数据。abort/报错时部分 patch 可能已提交，同样需要回读。
        // 🔴 COR-02：存档已切走时**不回读** —— refreshFromDb 读的是 store 里那个（新的）
        // activeSaveId，孤儿回合替新存档跑一次回读没有意义，还会跟新存档自己的加载打架。
        if (this.ownsActiveSave) await this.game.refreshFromDb(this.saveId);
        // 🎵 配乐放在**回读之后**才触发。
        //
        // story 在 Stage 1 就写下了标记，但那时 player.location / character.present
        // 还是上一轮的值 —— 它们要等 Stage 2 的 request_dispatcher / vars_update 落库、
        // 再经这里的 refreshFromDb 才更新。而**转场恰恰是唯一真正该换歌的时刻**：
        // 在 Stage 1 播，正文已经进了熔火裂谷，BGM 还在放上一座城的曲子。
        if (this.ownsActiveSave) this.flushPendingAudio();
        if (activityRunId) {
          this.game.finishAgentActivityRun(
            activityRunId,
            activityOutcome,
            activityMessage,
            activityError,
          );
          this.game.finishAgentLogTurn(activityRunId, activityOutcome);
          logScope?.end(activityOutcome);
          const debugPrefix = `${activityRunId}\u0000`;
          for (const key of this.debugInvocationCounts.keys()) {
            if (key.startsWith(debugPrefix)) this.debugInvocationCounts.delete(key);
          }
          for (const key of this.mainInvocationIds.keys()) {
            if (key.startsWith(debugPrefix)) this.mainInvocationIds.delete(key);
          }
        }
        if (this.activeRunId === activityRunId) {
          this.activeRunId = null;
        }
        // 🔴 只有「我还是当前那一轮」才收拾这两样 —— 否则会解锁新一轮的输入框，
        // 并且把新一轮的控制器抹成 null（「停止生成」从此静默失效）。见 runSeq 的注释。
        if (this.runSeq === mySeq) {
          if (this.ownsActiveSave) this.game.isGenerating = false;
          this.abortController = null;
          this.finalTurnCommitStarted = false;
          this.notifyForegroundIdle();
        }
      } finally {
        // 🧩 收尾信号放在最后：isGenerating 已复位，插件收到 turn.end 后的写入不会被判 BUSY。
        //    包在 finally 里，收尾本身抛错也保证恰好一条 end / failed。
        this.pluginNotesTurnNo = null;
        emitPluginTurnSignal({
          type: activityOutcome === 'completed' ? 'turn.end' : 'turn.failed',
          saveId: this.saveId,
        });
      }
    }
  }

  /**
   * 🧩 成功回合收口：清掉 `turn < N` 的插件待告知条目（N = 本回合回合号）—— 正是本回合组装时
   * 注入的那一批。`clearPluginNotesForTurn` 自己进存档写锁，所以必须在任何
   * `withSaveWriteLock` 之外调用。失败只记日志：最坏是下一回合再告知一次，不该打断已接纳的回合。
   */
  private async clearConsumedPluginNotes(): Promise<void> {
    const turnNo = this.pluginNotesTurnNo;
    if (turnNo === null) return;
    try {
      await clearPluginNotesForTurn(this.saveId, turnNo);
      // 同步修订刚落盘的本回合快照，确保回退至本回合时已消费的 pluginNotes 不会复活重复注入。
      await createStateManager(this.saveId).amendCurrentTurnSnapshot();
    } catch (err) {
      console.warn('[GamePipeline] 插件待告知条目清理失败（下一回合可能重复告知）:', err);
    }
  }

  /**
   * 🎵 本轮配乐的唯一出口。两条来源，**AI 标记优先**:
   *
   * 1. story 写了 `<play_audio>` —— 它知道这一刻的戏剧意图（要打起来了 / 气氛转冷），
   *    比"地点变了"这个纯事实更准；
   * 2. 否则看地点有没有变 —— 这是场景配乐的主路径，绝大多数换歌都由它触发。
   *
   * 地点**没变就不动音乐**：同一个地点里来回走动、翻面板不该反复重选曲子。
   * （即便重选出同一首，store 那层的"同曲不重播"也会挡住，这里只是不做无用功。）
   *
   * 不 await —— 配乐是旁路氛围，出问题不该影响这一轮。管线被 abort / 报错时同样
   * 会走到这里：正文可能已经产出，该换的歌照换。
   */
  private flushPendingAudio(): void {
    const marker = this.pendingAudioMarker;
    this.pendingAudioMarker = null;

    // 用户关掉了场景配乐 → 两条来源都不生效，音乐完全交回给用户
    if (this.settings.settings.audioSceneAutoPlay === false) {
      this.lastAudioLocation = this.game.player?.location ?? '';
      return;
    }

    if (marker) {
      this.lastAudioLocation = this.game.player?.location ?? '';
      void this.handlePlayAudio(marker).catch((err) => {
        console.warn('[GamePipeline] 场景配乐失败（不阻塞本轮）:', err);
      });
      return;
    }

    const location = this.game.player?.location ?? '';
    if (!location || location === this.lastAudioLocation) return;
    this.lastAudioLocation = location;
    void this.playForLocation(location).catch((err) => {
      console.warn('[GamePipeline] 场景配乐失败（不阻塞本轮）:', err);
    });
  }

  /**
   * 按当前地点选曲。在场角色一并带上 —— 有专属主题曲的角色在场时，
   * 打分器会在"地点已经泛到势力一级"时让人物主题接管（见说明书第八节的权重表）。
   */
  private async playForLocation(location: string): Promise<void> {
    const audio = useAudioStore();
    await audio.playByScene({
      location,
      characters: this.presentCharacterNames(),
    });
  }

  /** 在场 NPC 的名字（player 不算） */
  private presentCharacterNames(): string[] {
    return this.game.characters
      .filter((c) => c.type !== 'player' && c.present === true)
      .map((c) => c.name);
  }

  /**
   * 🎵 进场配乐。装好存档、进入游戏页时调一次 —— 「进入某个地点就该响起它的曲子」
   * 对读档回来的第一眼同样成立，不该非要等玩家先说一句话。
   *
   * 同时把 lastAudioLocation 定下来，于是紧接着的第一轮不会为同一个地点再选一次。
   * 曲库装载（init）由调用方负责，这里只管选曲。
   */
  async primeSceneAudio(): Promise<void> {
    if (this.settings.settings.audioSceneAutoPlay === false) return;
    const location = this.game.player?.location ?? '';
    if (!location || location === this.lastAudioLocation) return;
    this.lastAudioLocation = location;
    try {
      await this.playForLocation(location);
    } catch (err) {
      console.warn('[GamePipeline] 进场配乐失败（不阻塞）:', err);
    }
  }

  dispose(): void {
    this.disposed = true;
    this.stopPackRuntime();
    this.chainData = null;
    this.stopBackgroundArchiveRefinement();
    this.notifyForegroundIdle();
    this.abort();
    this.invalidatePromptSessions();
  }

  /** 中止当前管线运行 */
  abort(): boolean {
    if (this.finalTurnCommitStarted && !this.disposed) {
      this.notify('本回合已开始保存，正在完成提交；已写入的状态不会自动撤销。', 'warning');
      return false;
    }
    if (this.activeRunId) this.game.markAgentActivityStopping(this.activeRunId);
    this.abortController?.abort();
    return true;
  }

  private isRunCurrent(controller = this.abortController): boolean {
    return this.ownsActiveSave && !controller?.signal.aborted;
  }

  /**
   * 🆕 T4（设计 §8.1 / §9）：存档切换/销毁时清掉本 pipeline 所属存档的全部 prompt
   * session。`invalidatePromptSession` 传 string（saveId）入参 = 清该存档全部
   * agent 的 session，其他存档 session 不受影响。本 pipeline 是 per-save 实例
   * （构造时带 saveId），所以这里只需要清自己的 saveId。
   *
   * 接线点：GamePage 的 onUnmounted（离开游戏页 = 存档切换/销毁的既有清理点，
   * 与 abort / sceneImages.abortAll 并列）。切档/删档都发生在离开游戏页之后，
   * 而 session 是模块级内存态 —— 不清的话旧存档的 transcript/签名会在内存里
   * 一直驻留。
   */
  invalidatePromptSessions(): void {
    invalidatePromptSession(this.saveId);
  }

  /**
   * 🆕 自动存档（2026-10-05）：把当前活表状态覆写进「本轮那张 turn 快照」。
   *
   * 由 `useAutosave` 定时触发（活表变动后静默数秒）。引擎侧 `amendCurrentTurnSnapshot`
   * 会自锁并与提交串行。失败只记日志 —— 它是锦上添花的持久化，不该打断任何操作。
   */
  async autosaveCurrentTurn(): Promise<void> {
    try {
      await createStateManager(this.saveId).amendCurrentTurnSnapshot();
    } catch (err) {
      console.warn('[GamePipeline] 自动存档失败（不影响游玩）:', err);
    }
  }

  private updateAgentActivityStatus(agentId: string, runActivityId?: string): void {
    if (runActivityId === undefined) {
      this.game.updateAgentStatus(agentId);
      return;
    }
    this.game.updateAgentStatus(agentId, runActivityId);
  }

  private clearAgentActivityStatus(agentId: string, error?: string, runActivityId?: string): void {
    if (runActivityId !== undefined) {
      this.game.clearAgentStatus(agentId, error, runActivityId);
    } else if (error !== undefined) {
      this.game.clearAgentStatus(agentId, error);
    } else {
      this.game.clearAgentStatus(agentId);
    }
  }

  /**
   * 本管线是否仍属于当前打开的存档（COR-02）。
   *
   * abort 不是瞬时的 —— 在飞的 fetch 要等 AbortError 冒出来，已经开始的 await 链
   * 还会往下走几步。这道检查是漏网写入的第二道闸：`game-store` 的
   * `addMessage` / `persistMessage` 从 **store** 取 `activeSaveId`，所以一旦玩家在
   * 生成中途切到别的存档，孤儿回合的正文会以那个存档的 saveId 落库。
   */
  private get ownsActiveSave(): boolean {
    return !this.disposed && this.game.activeSaveId === this.saveId;
  }

  /**
   * 正文写入的唯一出口 —— 存档已切走就丢弃（COR-02）。
   * 返回 null 表示「这条没写进去」，调用方需要 message.id 时必须处理。
   */
  private emitMessage(
    content: string,
    role: 'user' | 'assistant',
    markers: Pick<
      ChatMessage,
      'storyTurnStatus' | 'storyTurnKey' | 'diagnostic' | 'storyGameTime' | 'stage'
    > = role === 'assistant' ? { diagnostic: true } : {},
  ): ChatMessage | null {
    if (!this.ownsActiveSave) {
      console.warn('[GamePipeline] 存档已切换，丢弃孤儿消息', {
        pipelineSaveId: this.saveId,
        activeSaveId: this.game.activeSaveId,
        role,
      });
      return null;
    }
    // 空 markers 就按两参调用：与 HEAD 侧既有的调用形状一致（addMessage 的第三参默认 `{}`，
    // 行为等价），从而让"正文消息不带任何标记"这件事在调用面上一眼可辨。
    return Object.keys(markers).length > 0
      ? this.game.addMessage(content, role, markers)
      : this.game.addMessage(content, role);
  }

  /**
   * 系统消息（char_gen 卡片等）的唯一出口 —— 同一道存档归属闸（COR-02）。
   *
   * 🔴 单开一个方法而不是只在调用点写 `if`：`game-store.addSystemMessage` 与
   * `addMessage` 落到**同一个** `persistMessage`（`saveId: activeSaveId.value`），
   * 所以它是与正文完全等价的一条落库路径。初版只收编了 `addMessage`，
   * 这一条就是绕过闸门的那个洞（2026-08-10 审查逮到）。
   */
  private emitSystemMessage(event: SystemEvent): void {
    if (!this.ownsActiveSave) {
      console.warn('[GamePipeline] 存档已切换，丢弃孤儿系统消息', {
        pipelineSaveId: this.saveId,
        activeSaveId: this.game.activeSaveId,
        type: event.type,
      });
      return;
    }
    this.game.addSystemMessage(event);
  }

  // ===== 私有方法 =====

  /**
   * 预设目录（存储行 + 默认层内嵌 + 内置直出预设）：与设置页（usePresets）共用
   * `lib/preset-catalog.ts` 的同一个工厂，内容所有 id 含出厂预设（2026-11-25 R7）。
   */
  private presetCatalog(presets: readonly AgentPreset[], agentDefaults: PresetAgentDefaults) {
    return buildUiPresetCatalog(presets as unknown as ChatPreset[], agentDefaults);
  }

  private buildAgentConfigs(
    agentDefaults: Record<string, Record<string, unknown>>,
    onStoryChunk?: StoryChunkCallback,
    direct = false,
    presets: readonly AgentPreset[] = [],
  ): AgentConfig[] {
    const s = this.settings.settings;
    const catalog = this.presetCatalog(presets, agentDefaults);
    const effectivePresetId = (profile: PresetProfile): string | undefined =>
      resolveEffectivePreset({
        profile,
        selection: s[PRESET_SELECTION_KEYS[profile]],
        agentDefaults,
        catalog,
      }).presetId || undefined;

    // 需要参与管线的所有 Agent（不包括 plot_pre_check/plot_post_check — 剧情模式 off 时会自动禁用）
    if (direct) initializeDirectSettings(s, agentDefaults);
    if (this.generationMode === 'direct_cached') initializeCachedDirectSettings(s, agentDefaults);
    const agentIds = direct
      ? ['memory_recall', 'direct_main', 'memory_summary']
      : [
          ...(this.runMode === 'v2' ? ['lore_select'] : []),
          'memory_recall',
          'story',
          'request_dispatcher',
          'daily_check', // Phase 3: 日常检定（周期/条件结算），主 DAG 新 stage
          'vars_update',
          'memory_summary',
          'plot_pre_check',
          'plot_post_check', // Phase 10g: quest 委托管线需要
          'craft_gen', // 侧链: 制作生成，需完整 systemPrompt (真机 fix 2026-07-18)
          'entity_gen', // 侧链: 实体生成（角色/技能/装备/道具/状态/登神），需完整 systemPrompt + {{ENTITY_REQUEST}}
          // 侧链: 情景插画的中文 → danbooru 转换（图像生成 D28）。不进主 DAG、也不进设置页
          // Agent 子导航（D53）—— 但它的 systemPrompt/世界书/采样参数照旧从这里装配。
          'image_prompt',
          // 侧链: 正文润色（手动触发，DeepSeek beta 前缀续写）。不进主 DAG —— 由玩家在
          // 最新一条正文上右键触发；systemPrompt 由内容包下发，模型默认走 DeepSeek beta。
          'prose_rewrite',
          // 侧链: 战斗主持（单一沙盒 DM）。systemPrompt/模型/温度/世界书照旧从这里装配，
          // 设置页 Agent 子导航可编辑。
          'combat',
        ];

    // 复用 buildEndpoints() 的映射结果（ApiEntry.model → ApiEndpoint.defaultModel）
    const apiPool = this.buildEndpoints();

    // 🔴 F10（2026-09-04）：pool id → 端点的解析统一切到 `resolveAgentEndpoint`。
    //   Agent 设置层的 `model` 键（存 API 池 id，历史命名不改）经
    //   `getAgentSettings(覆写 ?? 默认层)` 得到「有效绑定」。语义拆分为：
    //     · 未设置（空串）          → 走默认端点（池首项）—— 首次配置体验不回归；
    //     · 显式绑定 + 池里有       → 精确命中；
    //     · 显式绑定 + 池里没有     → **fail-closed**：
    //         主 DAG agent（story/dispatcher/vars_update 等）= 抛 EndpointBindingError，
    //         run() 在 dispatch 之前停轮（绝不拿 apiPool[0] 顶替用户显式选过的 provider）；
    //         侧链 agent（craft/char/item/image_prompt/combat）= warn + 不装配端点，
    //         真被调用时由 getEndpointForAgent 再判并按 optional 策略跳过。
    //   · 空池 + 未设置             → 与旧行为一致：endpoint undefined →
    //       apiEndpointId='' → 编排器按 `Endpoint "" not found` 淡失败（不抛新错）。
    //   D44 修正 1 保留：传默认层（agentDefaults）——model 也是 12 键之一，删 boot 播种后
    //   用户没覆写时唯一来源就是默认层。agentDefaults 在本方法参数里、闭包可直接用。
    const getEndpoint = (agentId: string): ApiEndpoint | undefined => {
      const profileId =
        agentId === 'direct_main' && this.generationMode === 'direct_cached'
          ? 'direct_cached'
          : agentId;
      const poolId = getAgentSettings(s, profileId, agentDefaults).model;
      const resolution = resolveAgentEndpoint({ boundPoolId: poolId, apiPool });
      if (resolution.status === 'resolved') return resolution.endpoint;
      if (SIDE_CHAIN_AGENT_IDS.has(agentId) || agentId === 'lore_select') {
        console.warn(
          resolution.status === 'stale-binding'
            ? `[GamePipeline] 侧链 Agent "${agentId}" 显式绑定的 API 池已不存在（原 id: ${resolution.requestedId}），本轮不装配端点（fail-closed，不会换 provider）`
            : `[GamePipeline] 侧链 Agent "${agentId}" 解析不到端点（API 池为空），本轮不装配端点`,
        );
        return undefined;
      }
      // 主 DAG：显式绑定失效 = 停轮（run() 捕获 EndpointBindingError → 放弃本轮，不发请求）
      if (resolution.status === 'stale-binding') {
        throw new EndpointBindingError(agentId, resolution.requestedId);
      }
      // missing-pool（空池 + 未设置）：老路淡失败，交给编排器报 not found
      return undefined;
    };

    return agentIds.map((agentId) => {
      const isStory = agentId === 'story' || agentId === 'direct_main';
      const signal = this.abortController?.signal;
      const endpoint = getEndpoint(agentId);
      const model = endpoint?.defaultModel || '';
      if (!model) {
        console.error(
          `[GamePipeline] agent "${agentId}" — 未配置模型！请在设置页为该 Agent 选择 API 池并确保池中有默认模型`,
        );
      }
      console.log('[GamePipeline] agent:', agentId, 'endpoint:', endpoint?.id, 'model:', model);

      // 🆕 为 story agent 构建流式回调（如果提供了 onStoryChunk）
      let streamCallbacks: StreamCallbacks | undefined;
      if (isStory && onStoryChunk) {
        let streamedRaw = '';
        streamCallbacks = {
          onChunk: (text: string, isComplete: boolean) => {
            if (isComplete) {
              // 🔴 2026-08-16（Agent 重试）：`text === ''` 是 AgentClient 重试循环
              // 的清预览信号 —— 失败重试前会调 onChunk('', true)。必须重置
              // streamedRaw，否则重试生成的新正文与第一段失败前的半截拼接显示。
              if (text === '') streamedRaw = '';
              onStoryChunk('', true);
              return;
            }
            streamedRaw += text;
            // 直出主笔额外带出分节信息；content 与 projectStreamingStory 逐字节一致
            if (agentId === 'direct_main') {
              const { content, ...stage } = projectStreamingStoryStaged(streamedRaw);
              onStoryChunk(content, false, stage);
              return;
            }
            onStoryChunk(projectStreamingStory(streamedRaw), false);
          },
          onComplete: () => {
            // 流式完成 — 最终结果由 handleAgentResult 处理
          },
          onError: (error: string) => {
            console.warn('[GamePipeline] story 流式错误:', error);
            onStoryChunk('', true);
          },
        };
      }

      // defaults 层 = loadPresets 自 fetch agent-config.json 解析出的完整默认层
      // （D44 修正 1：覆盖 AgentSettingsEntry 12 键 + presetId/ejsVarsCommit）。
      const defaults = agentDefaults[agentId] ?? {};
      // 🔴 D44 修正 1/3：经 getAgentSettings 统一 resolve（覆写 ?? 默认），不再分别
      //    `defaults.X || agentCfg.X`（那是默认优先、覆写被无视）与 `agentCfg.X`（裸取覆写）。
      //    agentCfg 现在已合默认层，下面 systemPrompt/template/数值全部读它。
      const settingsId =
        agentId === 'direct_main' && this.generationMode === 'direct_cached'
          ? 'direct_cached'
          : agentId;
      const agentCfg = getAgentSettings(s, settingsId, agentDefaults);
      // 预设 id 一律经 preset-resolution 解析（选择键 → 内容默认 → 内置/首个内容预设）：
      // 空的或已失效的选择永远落到默认，不会拿着一个查不到的 id 去组装。
      const presetId: string | undefined =
        agentId === 'direct_main'
          ? effectivePresetId(this.generationMode === 'direct_cached' ? 'direct_cached' : 'direct')
          : agentId === 'story'
            ? effectivePresetId('story')
            : (defaults.presetId as string | undefined) || undefined;
      // 世界书读取范围不在 Agent 配置里（内容计划 §7.2）：条目路由元数据决定谁能读，
      // 见 loadActiveWorldBooks 与 @engine/content/lore-routing。

      // systemPrompt/template 统一读 agentCfg（已合覆写 ?? 默认）。空串 → undefined
      // （AgentConfig 里 undefined = 不发该字段，与原 `defaults.X || undefined` 行为一致）。
      const resolvedSystemPrompt: string | undefined = agentCfg.systemPrompt || undefined;
      const resolvedTemplate: string | undefined = agentCfg.template || undefined;
      // 🆕 T4（设计 §9 / 2026-08-22）：单一 tailPrompt 从 agentCfg 读（getAgentSettings
      //    已把空白归一化为 undefined = 不注入）。AgentConfig 缺省时 assembler 侧不产
      //    tail 标签，也不改变 baseline signature 的其余项。
      const resolvedTailPrompt: string | undefined = agentCfg.tailPrompt || undefined;

      // 🆕 源级默认采样参数（「参数跟随模型」）：Agent 覆写 > 池默认 > 内容包默认层 > 硬兜底。
      //    endpoint 可能 undefined（空池），此时退化成原有解析。
      const llmParams = resolveAgentLlmParams(
        s,
        settingsId,
        agentDefaults,
        endpoint?.defaultParameters,
      );

      return {
        agentId,
        enabled: true,
        apiEndpointId: endpoint?.id ?? '',
        model,
        // D44 修正 3 + 源级默认：数值经 resolveAgentLlmParams（覆写 ?? 池默认 ?? 默认层 ?? 兜底）。
        temperature: llmParams.temperature,
        maxTokens: llmParams.maxTokens,
        topP: llmParams.topP,
        frequencyPenalty: llmParams.freqPen,
        presencePenalty: llmParams.presPen,
        retryOnFail: true,
        // 🆕 2026-08-16: 失败自动重试次数（AgentClient 循环上限；外部取消永不重试）。
        // 解析值经 覆写 ?? 默认层 ?? AGENT_SETTINGS_DEFAULTS(3)。
        maxRetries: agentId === 'direct_main' ? 0 : agentCfg.maxRetries,
        ...(agentId === 'direct_main'
          ? { historyLayers: agentCfg.historyLayers, historySlice: agentCfg.historySlice }
          : {}),
        timeout: 120000,
        userId: `fp|${this.saveId}|${agentId}`,
        promptTemplate: {
          fixedSystem: agentCfg.systemPrompt,
          fixedExamples: '',
        },
        presetId,
        // 🔴 D44 修正 3：precedence 统一为 覆写 ?? 默认（经 getAgentSettings）。
        //    此前这里是 `defaults.systemPrompt || agentCfg.systemPrompt`（默认优先、
        //    覆写被无视）—— 用户在设置页改的提示词进不了运行时。现在 agentCfg 已合
        //    两层，直接读它即可。
        systemPrompt: resolvedSystemPrompt,
        template: resolvedTemplate,
        // 🆕 T4（设计 §9 / 2026-08-22）：单一末尾指令。空白已在 agentCfg 归一化。
        tailPrompt: resolvedTailPrompt,
        // 工坊 P2 (ADR-30 D5): 只有持权 Agent 的装配 pass 产出 EJS vars 提交候选。
        // 代码级兜底：agent-config.json 没加载上（fetch 失败/离线）或该 agent 未声明本字段时，
        // story 默认持权 —— 与设计「默认仅 story 持权」一致。否则一次网络抖动就让整条
        // EJS→vars 提交链静默哑火（EJS 照跑、写照丢，无任何征兆）。显式 false 仍然生效。
        ejsVarsCommit:
          agentId === 'direct_main'
            ? false
            : ((defaults.ejsVarsCommit as boolean | undefined) ?? isStory),
        toolsEnabled: ['craft_gen', 'entity_gen'].includes(agentId),
        maxToolCallRounds: 10,
        // 🆕 流式 + abort 信号
        streamCallbacks,
        abortSignal: signal,
      } as AgentConfig;
    });
  }

  private buildEndpoints(): ApiEndpoint[] {
    return buildApiEndpoints(this.settings.settings.apiPool ?? []);
  }

  /**
   * `{{RANDOM_EVENTS}}` 的数据面（随机事件 §5.1 步 2）——**只过滤不写库**。
   *
   * 池空 / 没有存档档案 → `undefined`（区块整段不出，零 token）。
   * 抛错 → 同样 `undefined` + 一条 warn：候选算不出来只是这一回合不注入，
   * 绝不能让提示装配整个失败（承铁则 4「算不出来保持原值」）。
   */
  private buildRandomEventOffer(): RandomEventOfferEntry[] | undefined {
    const profile = this.game.saveProfile;
    if (!profile) return undefined;
    try {
      const flags = getRandomEventFlags(profile);
      // 便宜的早退：池空是绝大多数回合的常态，不必为它建一份上下文快照
      if (!flags.pending || flags.pending.length === 0) return undefined;
      const pack = getRandomEventPack();
      const currentDay = Math.floor(toEpochMinutes(profile.gameTime) / MINUTES_PER_GAME_DAY);
      // 上下文快照与入池侧**共用同一份实现**（`random-event-snapshot`）：两侧不同口径的
      // 表现是「入池了但注入面当场把它滤掉」，而两边都不报错
      const player = this.game.characters.find((c) => c.type === 'player');
      return buildRandomEventOffer(
        pack.defs,
        pack.config,
        flags,
        buildRandomEventRollContext(profile, player),
        currentDay,
      );
    } catch (err) {
      console.warn('[GamePipeline] 随机事件候选快照构建失败（本回合不注入）:', err);
      return undefined;
    }
  }

  private buildContext(userInput: string, excludeMessageId?: string): AgentContext {
    // 构建历史消息（只取 user/assistant，不含 system）
    // 重试必须排除整个来源回合，而非只拿掉 user 留下失败 assistant。
    const retryStart = excludeMessageId
      ? this.game.messages.findIndex((m) => m.id === excludeMessageId)
      : -1;
    let retryEnd = retryStart + 1;
    if (retryStart >= 0) {
      while (retryEnd < this.game.messages.length && this.game.messages[retryEnd].role !== 'user')
        retryEnd++;
    }
    const history = this.game.messages
      .filter(
        (m, i) =>
          (m.role === 'user' || m.role === 'assistant') &&
          !m.diagnostic &&
          (!m.storyTurnStatus || m.storyTurnStatus === 'accepted') &&
          !(retryStart >= 0 && i >= retryStart && i < retryEnd),
      )
      .map((m) => ({ ...m }));

    // 步5: 读存档级剧情配置（捏人页 startJourney 落 metadata.plotSettings）；老存档无字段 → off 兜底
    const meta = this.game.activeSave?.metadata as Record<string, any> | undefined;
    const plotSettings = meta?.plotSettings ?? { mode: 'off', tabooContent: '' };
    // 🧩 插件提示词输入（决定 13）：只经接缝取，provider 缺席或出错时为空列表。
    //    是否注入由引擎按 Agent 把关（仅 story / direct_main），这里一律供值。
    const pluginInputs = getPluginPromptInputs();

    return {
      userInput,
      history,
      loreHistoryMessages: this.settings.settings.loreHistoryMessages,
      worldBooks: [],
      characters: isDirectMode(this.generationMode)
        ? this.game.displayCharacters
        : this.game.characters,
      variables: this.game.saveProfile?.variables ?? {}, // M5 §12: 变量唯一真源 SaveProfile.variables（M6 收官接线）
      fixedLore: this.game.activeSave?.metadata.fixedLore,
      plotEvents: this.game.activePlotEvents,
      memories: this.game.recentMemories,
      quests: this.game.saveProfile?.quests,
      agentOutputs: new Map(),
      plotSettings,
      pluginNotes: pluginInputs.notes,
      pluginContext: pluginInputs.contexts,
      gameTime: this.game.gameTime ?? undefined,
      // 🗺 地图 v1 §8.1: `{{MAP_CONTEXT}}` 的两格可变输入。**必须在这里供值** ——
      //    占位符自己去读 Pinia 就把引擎的依赖方向反过来了（map-runtime 那条缝同理）。
      //    漏供的症状不是报错，是那个块静默消失（blurByDefault 的教训），
      //    故 placeholder-registry.map-context.test.ts 有一条源码断言盯着这两行。
      mapFlags: this.game.saveProfile ? getMapFlags(this.game.saveProfile) : undefined,
      // 🗺 地图 v1.2 §5: 地块事实态（状态/发展度/建筑/编年史）。与上一行是**两袋**，
      //    自愈语义相反（事实永不随 packStamp 清空）—— 同一条铁律：供值必须在这里，
      //    漏供的症状是 `{{MAP_CONTEXT}}` 的动态四行与 `$map.statuses` 静默永远为空。
      mapFacts: this.game.saveProfile ? getMapFactsFlags(this.game.saveProfile) : undefined,
      weather: resolveSceneWeather(this.game.saveProfile),
      // 🔴 2026-08-13 真机 debug：最近已结算战斗（{{RECENT_COMBAT}} 的数据源）。
      //    与上面两行同一条铁律：供值必须在 buildContext —— 漏供的症状同样是
      //    区块静默消失（dispatcher 又开始战后重触发，谁也看不见为什么）。
      recentCombat: this._recentCombat ?? undefined,
      // 🎲 随机事件 v1 §5.1: `{{RANDOM_EVENTS}}` 的三格输入，**同一条铁律 —— 供值必须在这里**。
      //    ① 候选快照（纯函数产出，只过滤不写库）
      //    ② 总开关（裁定 §13-4；关掉 = 注入空串）
      //    ③ 战斗会话活跃位（裁定 §13-2；战斗期间全面静默，战后下一回合恢复）——
      //      取 `isInCombat`（就绪/结算确认/内核视图三判据同源），**不是** `recentCombat`：
      //      后者是战后回执，拿它当活跃位会让静默恰好落在该恢复注入的那几轮。
      //    漏供任一格的症状都不是报错，是那个块静默消失或永远静默（blurByDefault 的教训），
      //    故 placeholder-registry.random-events.test.ts 有一条源码断言盯着这三行。
      randomEventOffer: this.buildRandomEventOffer(),
      randomEventsEnabled: getEngineSettings().randomEventsEnabled,
      combatActive: this.game.isInCombat,
      // 🔴 2026-08-02 修: 初始技能走 item_gen 链路 —— request_dispatcher 的 {{SKILL_STATE}}
      //    需要读到捏人页选的初始技能声明（存在 openingPrompt 里），否则主角 skills 落库为空的
      //    开局永远发不出 `<item_gen_request itemType="skill">`，技能没有 modifiers/automata。
      //    新档（metadata.startLoadoutPersisted）开局清单已在建档时结构化落库：不再供值，
      //    {{SKILL_STATE}} 不重解析。开场提示词本身仍由 sendOpeningPrompt 作首条用户消息
      //    （userInput）发送，不受影响。
      //    直出模式（direct / direct_cached）在开局提示词已被认领（openingPromptConsumed）
      //    **且**上面过滤后的 history 里已有被接纳的 assistant 正文时也不再供值：旧档缺
      //    startLoadoutPersisted，以前每轮都把整段开局提示词塞进 direct_state.openingPrompt，
      //    其中「首轮叙事请以开局剧情为舞台…」到第 N 轮仍在说「这是首轮」。
      //    只看认领标记不够：sendOpeningPrompt 先乐观认领再发，首轮生成中关页 / 刷新会留下
      //    「已认领但开局回合从未被接纳」的档 —— 开局那条 user 消息是 pending/failed、被 history
      //    过滤掉，若此时不供值，玩家直接输入新内容时模型就完全看不到开局设定。
      //    首轮不受影响：此时 history 尚无被接纳正文，照旧供值，direct-main 因与 userInput 等值而省略。
      //    Agent 模式行为不变：{{SKILL_STATE}} 仍要读它（直出不跑 request_dispatcher）。
      openingPrompt:
        this.game.activeSave?.metadata?.startLoadoutPersisted ||
        (isDirectMode(this.generationMode) &&
          this.game.activeSave?.metadata?.openingPromptConsumed === true &&
          history.some((m) => m.role === 'assistant' && !!m.content?.trim()))
          ? undefined
          : (this.game.openingPrompt ?? undefined),
      // 工坊 P2 (ADR-30 D4/D9): stats 只读投影每回合构建一次，同回合多 Agent 装配复用
      //（各 pass 在 buildAgentMessages 内再克隆一份，杜绝跨 pass 写泄漏）
      statData: buildStatData({
        characters: isDirectMode(this.generationMode)
          ? this.game.displayCharacters
          : this.game.characters,
        gameTime: this.game.saveProfile?.gameTime,
        fp: this.game.saveProfile?.fp,
        turn: history.length,
        // 🔴 漂移修复（地图 v1 §5 接线表）：`stat-projection` 一直会写 `stats.世界.天气`，
        //    只是**从来没人供值** —— 于是世界书里每一处 `stats.世界.天气` 都读不到那个键，
        //    而条目自己的 `|| '未知'` 兜底把这件事掩盖得干干净净。与上面 `weather:` 同一次读法
        //    （同一条链、同一个函数），状态面板 / stats / world.天气 / $map.weatherNow 因此不会互相漂
        weather: resolveSceneWeather(this.game.saveProfile),
      }),
      // 能力面 T2 (§7): EJS 随机种子 = (存档, 回合号)。快照回退重放同一回合 → 同一份世界书正文。
      // 回合号取历史长度：它随回合单调增长，且快照回退时会连同历史一起回到旧值 —— 正是我们要的。
      ejsSeed: buildPassSeed(this.game.activeSaveId ?? undefined, history.length),
      // 能力面 T5 (§3.4/§3.6/§3.11): char.affection / quest.focus / ui.* 的数据与出口
      affections: this.game.saveProfile?.affections,
      focusQuest: this.game.saveProfile?.focusQuest,
      ejsNotify: (message, level) => {
        // 🔴 **强制来源前缀**：项目名可能伪装成「系统提示」（§12 待拷问 6）。
        //    玩家必须一眼看出这句话是世界书内容说的，不是引擎说的。
        try {
          useUIStore().toast(
            `内容说：${message}`,
            level === 'error' ? 'error' : level === 'warning' ? 'warning' : 'info',
            5000,
          );
        } catch (err) {
          console.warn('[GamePipeline] EJS ui.notify 失败:', err);
        }
      },
      ejsLog: (args) => {
        // 进 store 的环形缓冲，**不落真 console**（世界书刷屏会淹掉真正的报错）
        try {
          this.game.recordEjsUiLog?.(
            args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' '),
          );
        } catch {
          // 诊断出口不能反过来打断提示装配
        }
      },
      // 条目 EJS 失败已回退原文注入 —— 静默失效，必须能在 DebugPanel 与导出 JSON 里看到
      ejsFallback: ({ agentId, entries }) => {
        try {
          this.game.recordEjsFallback?.(agentId, entries);
        } catch (err) {
          console.warn('[GamePipeline] 记录 EJS 回退诊断失败:', err);
        }
      },
      // 工坊 P2 (ADR-30 D5): 持权 Agent 的 vars 草稿运输容器；提交由回合结算消费（T6）
      ejsVarsDrafts: new Map(),
    };
  }

  /** 步5: mode≠off 时从 DB 加载大纲 + 全量剧情事件（Pinia 的 activePlotEvents 可能滞后）挂到 context */
  private async loadPlotData(context: AgentContext): Promise<void> {
    if (context.plotSettings?.mode === 'off') return;
    try {
      const { getLatestPlotOutline, getPlotEvents } = await import('@engine/persistence/database');
      const [outline, events] = await Promise.all([
        getLatestPlotOutline(this.saveId),
        getPlotEvents(this.saveId),
      ]);
      if (outline) context.plotOutline = outline;
      if (events?.length) context.plotEvents = events;
    } catch (err) {
      console.warn('[GamePipeline] 剧情数据加载失败（不阻塞本轮）:', err);
    }
  }

  /** 加载 story 预设：DB 优先（用户可修改）→ agent-config.json 内嵌 preset fallback 补齐缺失。
   *  同时返回各 agent 的**完整默认层**（D44 修正 1：12 键 + presetId/ejsVarsCommit/preset），
   *  自给自足 fetch agent-config.json，不依赖 store 的 projectAgentDefaults 异步加载时序。
   *
   *  🔴 D44 修正 1：返回的 agentDefaults 同时充当 `getAgentSettings` 的 defaultsLayer 参数
   *     ——删 boot 播种后，世界书/model/数值的唯一默认来源就是这里。*/
  private async loadPresets(): Promise<{
    presets: AgentPreset[];
    agentDefaults: Record<string, Record<string, unknown>>;
  }> {
    let storedRows: ChatPreset[] = [];
    const agentDefaults: Record<string, Record<string, unknown>> = {};
    // 原始默认层（含内嵌 preset），只用来装配预设目录
    let rawAgents: Record<string, any> = {};

    // 1. DB 优先：用户可能通过设置页修改过预设
    try {
      const { getPresets } = await import('@engine/persistence/database');
      storedRows = (await getPresets()) ?? [];
    } catch {
      // IndexedDB 不可用时静默跳过
    }

    // 2. 经 ContentProvider 收口加载 agent-config.json（波 1 T2 / D16）。
    //    provider 内部 await contentReadyPromise（T7 pack 叠加层的灌注点）+ 上报 contentStatus。
    //    provider 失败时返回空骨架（agents={}）并 console.warn（保留原「必须留痕」语义）。
    try {
      const { useContentStore } = await import('../stores/content-store');
      const config = (await useContentStore().loadProjectDefaults()) as {
        agents?: Record<string, any>;
      };
      const agents = config.agents || {};
      rawAgents = agents;
      if (Object.keys(agents).length === 0) {
        // provider 返回空骨架 = 占位 fetch 失败或文件缺失。原行为是 console.warn。
        console.warn(
          '[GamePipeline] agent-config.json 加载为空，Agent 默认配置回落（EJS vars 提交权走代码兜底）',
        );
      }
      for (const [agentId, entry] of Object.entries(agents)) {
        const e = entry as any;
        // 内嵌预设（story 等依赖 ST 预设的 Agent）由下面的预设目录统一收进来：
        // DB 版（设置页编辑过的）同 id 优先于 agent-config.json 内嵌版 —— 设计行为。
        // 提取各 agent 完整默认层（D44 修正 1）—— 收齐 AgentSettingsEntry 12 键 +
        // presetId/ejsVarsCommit（preset 进预设目录，不进默认层）。
        // getAgentSettings 经此合「覆写 ?? 默认」，删 boot 播种后世界书/model/数值
        // 的唯一默认来源就是这里。原样保留 agent-config.json 给的字段（包括 undefined
        // 语义相关的 historyLayers/historySlice —— 不塌成默认）。
        agentDefaults[agentId] = {
          model: e.model,
          systemPrompt: typeof e.systemPrompt === 'string' ? e.systemPrompt : undefined,
          template: typeof e.template === 'string' ? e.template : undefined,
          temperature: typeof e.temperature === 'number' ? e.temperature : undefined,
          topP: typeof e.topP === 'number' ? e.topP : undefined,
          freqPen: typeof e.freqPen === 'number' ? e.freqPen : undefined,
          presPen: typeof e.presPen === 'number' ? e.presPen : undefined,
          maxTokens: typeof e.maxTokens === 'number' ? e.maxTokens : undefined,
          maxRetries: typeof e.maxRetries === 'number' ? e.maxRetries : undefined,
          historyLayers: typeof e.historyLayers === 'number' ? e.historyLayers : undefined,
          historySlice: typeof e.historySlice === 'number' ? e.historySlice : undefined,
          presetId: e.presetId || undefined,
          // 工坊 P2 (ADR-30 D5): EJS vars 提交权（出厂仅 story 置 true）。
          // 字段缺席时保留 undefined（不塌成 false）——由 buildAgentConfigs 走代码级兜底。
          ejsVarsCommit: typeof e.ejsVarsCommit === 'boolean' ? e.ejsVarsCommit : undefined,
        };
      }
    } catch (err) {
      // 不再静默：这份配置是 systemPrompt / template / ejsVarsCommit 的唯一来源，
      // 加载失败会让各 Agent 回落到 localStorage 版本、并让 EJS vars 提交权走代码级兜底
      // （见 buildAgentConfigs 的 `defaults.ejsVarsCommit ?? isStory`）。必须留痕。
      console.warn(
        '[GamePipeline] agent-config.json 加载失败，Agent 默认配置回落（EJS vars 提交权走代码兜底）:',
        err,
      );
    }

    // 存储行 > 默认层内嵌预设 > 内置直出预设（同 id 只留优先者），与设置页同一套装配。
    // 🔴 末尾套玩家的条目开关覆写（只读预设）—— 覆写层只在这里与 usePresets().catalog 两处套用
    const presets = applyCatalogEntryToggles(
      this.presetCatalog(storedRows as unknown as AgentPreset[], rawAgents),
      this.settings.settings.presetEntryToggles,
    ).map((entry) => entry.preset as unknown as AgentPreset);
    return { presets, agentDefaults };
  }

  /**
   * 加载启用世界书：统一数据源（store 优先 + 文件兜底），与 plot_outline 共用。
   *
   * 读取范围由条目路由元数据决定（内容计划 §3.2）；没有声明读取范围的条目不注入，
   * 并记一条可定位的诊断。
   */
  private async loadActiveWorldBooks(): Promise<WorldBook[]> {
    return (await this.loadWorldBookSets(nsfwEnabled())).books;
  }

  /**
   * 一次读取，给出同一份存档白名单下的两份世界书（白名单规则只此一处）：
   * - `books`：再按露骨内容开关投影，所有 Agent / 侧链 / 直出 / 图像链吃这份；
   * - `sourceBooks`：开关过滤之前的版本，供冻结 / 挂角色定义（开关为开时与 `books` 条目相同，给 undefined）。
   * 读失败两份同为空（catch 兼顾单测里没有 activePinia 的场景 —— 与迁移前的空数组行为一致）。
   */
  private async loadWorldBookSets(
    nsfwOn: boolean,
  ): Promise<{ books: WorldBook[]; sourceBooks: WorldBook[] | undefined }> {
    try {
      // 统一数据源：worldbook-store 优先（Dexie，含用户在 WorldBookEditor 的 enabled 修改
      // + 自建书 + 工坊书）+ 文件兜底。init() 幂等，保证「消费必在迁移之后」。
      const wb = useWorldBookStore();
      await wb.init();
      const all = await loadWorldBooksWithFallback(wb.books as WorldBook[]);
      const unrouted = collectLoreRoutingIssues(all).filter((i) => i.kind === 'no-audiences');
      if (unrouted.length > 0) {
        console.warn(
          `[GamePipeline] ${unrouted.length} 个世界书条目没有读取范围，不会注入任何 Agent:`,
          unrouted.slice(0, 20).map((i) => `${i.bookName}/${i.entryName}`),
        );
      }
      // 选中的角色定义把各自链接的人设条目带进白名单 —— 包括新链接之前建的旧档
      // （冻结定义缺 loreEntry 时按 legacyEntry / 注册表同 id 定义补链）
      const metadata = this.game.activeSave?.metadata;
      const enabledEntries = [
        ...(metadata?.enabledWorldBookEntries ?? []),
        ...characterLoreEntryUids(linkCharacterDefinitions(metadata?.characterDefinitions ?? [])),
      ];
      // 露骨内容开关：剔除整条标记条目 + 过滤路由元数据文本（正文在 EJS 渲染后再剥）。
      return {
        books: filterBooksByEnabledEntries(filterNsfwBooks(all, nsfwOn), enabledEntries),
        sourceBooks: nsfwOn ? undefined : filterBooksByEnabledEntries(all, enabledEntries),
      };
    } catch {
      return { books: [], sourceBooks: [] };
    }
  }

  /**
   * 按 agentId 解析侧链 endpoint —— 尊重设置页为各 Agent 选的 API 池。
   * 🔴 F10（2026-09-04）：解析语义已与主 DAG 统一到 `resolveAgentEndpoint`。
   *    · 未设置              → 默认端点（池首项）；
   *    · 显式绑定 + 池里有   → 精确命中；
   *    · 显式绑定失效        → console.error（带 agent 名 + 失效 id，肉眼可见）
   *        + 返回 undefined → 调用方的 `if (!endpoint)` 守卫按既有 optional 策略跳过，
   *        **绝不换用池里别的 provider**；
   *    · 空池 + 未设置       → undefined（老路淡失败）。
   *   与 buildAgentConfigs 同一 boundPoolId 口径：也过默认层（chainData.agentDefaults），
   *   否则两侧对同一个 agent 可能解析出不同的池。（createAgentClients 已在 2026-07-30
   *   退役；此前它拿 getDefaultEndpoint() 池首项无视用户选择的历史错误不再可能复现。）
   */
  private getEndpointForAgent(agentId: string): ApiEndpoint | undefined {
    const s = this.settings.settings;
    const apiPool = this.buildEndpoints();
    const poolId = getAgentSettings(s, agentId, this.chainData?.agentDefaults ?? {}).model;
    const resolution = resolveAgentEndpoint({ boundPoolId: poolId, apiPool });
    if (resolution.status === 'resolved') return resolution.endpoint;
    if (resolution.status === 'stale-binding') {
      // 🔴 悬空 id 按来源分（2026-09 真机）：用户覆写层 = 用户显式选择 → fail-closed；
      //    默认层（内容包 `agentDefaults`）= 内容包塞的设备本地 pool id → 不是用户的选择，
      //    更不该因为一个坏字段把整条链静默掐掉（真机：item_gen 默认层绑了个坏 id，
      //    dispatcher 发的 8 条 `<item_gen_request>` 一条都没落库）。回落默认端点 + 可见 warn。
      if (!hasExplicitAgentModel(s, agentId)) {
        console.warn(
          `[GamePipeline] 侧链 Agent "${agentId}" 的内容包默认 API 池已不存在（id: ${resolution.requestedId}）` +
            ' —— 不是用户显式选择，回落默认端点（内容包应把 agentDefaults.model 留空）',
        );
        const fallback = resolveAgentEndpoint({ boundPoolId: undefined, apiPool });
        return fallback.status === 'resolved' ? fallback.endpoint : undefined;
      }
      // 用户显式选择的池没了 → 跳过即可，但跳过必须是**可见**的，不是静默换 provider
      console.error(
        `[GamePipeline] 侧链 Agent "${agentId}" 显式绑定的 API 池已不存在（原 id: ${resolution.requestedId}）。` +
          '按 fail-closed 策略跳过该侧链（绝不换用别的 provider），请到设置 → 生成配置重新选择 API 池',
      );
      return undefined;
    }
    console.warn(`[GamePipeline] 侧链 Agent "${agentId}" 解析不到端点（API 池为空），跳过`);
    return undefined;
  }

  private nextDebugInvocation(agentId: string, runId = this.activeRunId ?? 'detached') {
    const key = `${runId}\u0000${agentId}`;
    const ordinal = (this.debugInvocationCounts.get(key) ?? 0) + 1;
    this.debugInvocationCounts.set(key, ordinal);
    return { invocationId: `${runId}:${agentId}:${ordinal}`, ordinal };
  }

  /** 创建 AgentClient 工厂 —— 供 craft_gen / char_gen / item_gen 链使用。
   *  🆕 包裹一层 LogClient：拦截 chat / chatWithTools，自动写 agentLog，
   *  让侧链 Agent 在 DebugPanel 可见（否则绕过 orchestrator 时无日志）。 */
  private getClientFactory(runActivityId = this.activeRunId ?? undefined) {
    const saveId = this.saveId;
    const game = this.game;
    const debugTurnId = runActivityId ?? this.activeRunId ?? 'detached';
    // 🔴 侧链的取消信号（2026-08-10）。此前侧链**完全不响应 abort**：下面的包装层把
    // `signal` 当入参转发，而 char_gen / item_gen / craft_gen / 战斗的调用方一个都没传，
    // 于是 `abort()` 只掐得动 story（`callAgent` 显式传了 signal）。后果有两层：
    //   ① 离开游戏页之后侧链照跑（item_gen 单次可达 300s），钱照花、结果照落库；
    //   ② 「停止生成」把 isGenerating 清成 false → 输入框解锁 → 玩家可以开下一回合，
    //      而上一回合的侧链仍在飞，两轮对**同一个存档**交错写入。
    // ② 才是真正的理由：这不是偏好问题，是并发写入危害。
    //
    // 在**工厂创建时**取信号而不是每次调用时取：工厂是每次侧链调用现造的
    // （5 个调用点，全在 run() 之内），所以这一份天然绑定「创建它的那一轮」。
    // 每次调用现取的话，上一轮的侧链发起新请求时会读到**新一轮**的控制器，
    // 于是老 abort 掐不动它 —— 正好丢掉这条修复想要的那个效果。
    const turnSignal = this.abortController?.signal;
    return (agentId: string, endpoint: ApiEndpoint, _saveId: string) => {
      // 🔴 2026-08-02: item_gen 批量生成后单次调用耗时暴涨（9 个请求一次生成 ≈ 240s+），
      // API 池默认 timeout 60s 会掐断。item_gen 独立链（不走 orchestrator 的 config.timeout）
      // 在 client 构造时单独放大超时，避免"思考完没来得及输出"就超时。
      // 🆕 2026-08-16: 重试次数从 chainData 的 AgentConfig 解析（设置页旋钮），
      // 缺省 1 次。⚠️ item_gen 超时 300s × 3 次重试最坏约 15 分钟 —— 超时罕见，
      // 且 per-agent 旋钮可调（侧链默认随 agent-config 的 3）。
      const chainCfg = this.chainData?.agentConfigs.find((c) => c.agentId === agentId);
      const real = new AgentClient({
        endpoint,
        agentId,
        saveId,
        timeout: agentId === 'item_gen' ? 300000 : undefined, // 300s；其余 agent 沿用 endpoint.timeout
        maxRetries: chainCfg?.maxRetries ?? 1,
        protectedContent: isProtectedContentInstalled(),
      });
      const label = AGENT_LABELS[agentId] ?? agentId;
      const record = (
        invocation: { invocationId: string; ordinal: number },
        startedAt: number,
        messages: Array<{ role: string; content: string | null }>,
        result: Partial<AgentResult> | undefined,
        duration: number,
      ) => {
        logAgentResult({
          agentId,
          invocationId: invocation.invocationId,
          duration,
          result,
        });
        game.addAgentLogEntry(
          buildDebugEntry({
            invocationId: invocation.invocationId,
            turnId: debugTurnId,
            agentId,
            label: invocation.ordinal > 1 ? `${label} #${invocation.ordinal}` : label,
            endpoint,
            messages,
            result,
            duration,
            startedAt,
            completedAt: Date.now(),
          }),
        );
      };

      const startTs = () => Date.now();

      // 从 chat 方法入参提取 messages：chat(messages, signal) 入参是数组本身，
      // chatWithTools(request, ...) 入参是 { messages, ... } 对象 —— 两者形状不同，需兼容。
      const extractMessages = (arg: any): Array<{ role: string; content: string | null }> =>
        Array.isArray(arg) ? arg : (arg?.messages ?? []);

      // 包裹对象：与 AgentClient 同形状，拦截关键方法
      return {
        get agentId() {
          return agentId;
        },
        get endpoint() {
          return endpoint;
        },
        chat: async (request: any, signal?: any) => {
          const t0 = startTs();
          const invocation = this.nextDebugInvocation(agentId, runActivityId);
          let result: any;
          try {
            // 调用方给了就用它的，没给才回落本轮信号（见 turnSignal 那段注释）
            result = await real.chat(request, signal ?? turnSignal);
          } catch (err: any) {
            record(
              invocation,
              t0,
              extractMessages(request),
              { error: String(err?.message ?? err) },
              Date.now() - t0,
            );
            throw err;
          }
          record(invocation, t0, extractMessages(request), result, Date.now() - t0);
          return result;
        },
        chatWithTools: async (request: any, toolExecutor: any, options?: any) => {
          const t0 = startTs();
          const invocation = this.nextDebugInvocation(agentId, runActivityId);
          let result: any;
          try {
            result = await real.chatWithTools(
              request,
              async (name: string, args: Record<string, any>) => {
                try {
                  const toolResult = await toolExecutor(name, args);
                  game.recordAgentToolActivity(agentId, name, args, toolResult, runActivityId);
                  return toolResult;
                } catch (error) {
                  game.recordAgentToolActivity(
                    agentId,
                    name,
                    args,
                    { error: error instanceof Error ? error.message : String(error) },
                    runActivityId,
                  );
                  throw error;
                }
              },
              {
                ...options,
                signal: options?.signal ?? turnSignal,
              },
            );
          } catch (err: any) {
            record(
              invocation,
              t0,
              extractMessages(request),
              { error: String(err?.message ?? err) },
              Date.now() - t0,
            );
            throw err;
          }
          record(invocation, t0, extractMessages(request), result, Date.now() - t0);
          return result;
        },
        // chatStream 不常用（侧链不走流式），直接透传（信号回落同上）
        chatStream: (request: any, callbacks: any, signal?: any) =>
          real.chatStream(request, callbacks, signal ?? turnSignal),
      } as any;
    };
  }

  // ===== 工坊 P2 (ADR-30 D5): EJS `vars` 差量提交 =====

  /**
   * 把一个 stage 内持权 Agent 的 EJS `vars` 草稿差量落库。
   *
   * **由 Orchestrator 在「本 stage 的 Agent 全跑完、标记处理之前」await 调用**——
   * vars_update / request_dispatcher 的 AI 变量补丁正是在标记处理里提交的，
   * 所以这个位置就是契约里那句「EJS 差量先落、AI 补丁后落」的物理落点：
   * 同路径冲突时 AI 覆盖 EJS（设计 §0 / D5）。
   *
   * 顺序口径: **管线阶段序**（本方法每 stage 调一次，天然按阶段推进）
   * + **同阶段 agentId 字典序**（下面的 `.sort()`）。与 D5 白纸黑字一致。
   *
   * 整条路径不抛错 —— EJS 是簿记旁路，出问题不该吞掉本轮正文。
   */
  private async flushEjsVarsDiffs(agentIds: string[]): Promise<void> {
    const drafts = this.currentContext?.ejsVarsDrafts;
    if (!drafts || drafts.size === 0) return;

    // 同阶段字典序 —— 多个持权 Agent 时后者同路径覆盖前者，顺序必须确定
    const ordered = [...agentIds].filter((id) => drafts.has(id)).sort();
    if (ordered.length === 0) return;

    const diffs: EjsVarsDiff[] = [];
    for (const agentId of ordered) {
      const entry = drafts.get(agentId);
      // 消费即摘表: 同一份草稿不会在后续 stage 被重复提交
      drafts.delete(agentId);
      if (!entry) continue;

      let diff: EjsVarsDiff;
      try {
        diff = diffVars(entry.base ?? {}, entry.draft ?? {});
      } catch (err) {
        console.warn(`[GamePipeline] EJS 变量差量计算失败（来源 ${agentId}），跳过:`, err);
        continue;
      }
      // 空 diff 不传 —— 绝大多数回合世界书只读不写，不该白跑一次写事务
      if (diff.replace.length === 0 && diff.remove.length === 0) continue;

      const size = measureDiffSize(diff);
      if (size > EJS_DIFF_SIZE_LIMIT) {
        // 整份拒绝: 不截断、不部分提交（截断状态机的半棵写入比冻结它更糟）
        this.rejectEjsVarsDiff(agentId, size);
        continue;
      }
      diffs.push(diff);
    }

    if (diffs.length === 0) return;

    try {
      const result = await createStateManager(this.saveId).commitChatState([], {
        ejsVarsDiffs: diffs,
        isCurrent: () => this.isRunCurrent(),
      });
      if (result.errors.length > 0) {
        console.warn('[GamePipeline] EJS 变量差量落库报错:', result.errors);
      }
    } catch (err) {
      console.warn('[GamePipeline] EJS 变量差量落库失败（不阻塞本轮）:', err);
    }
  }

  /** 体积护栏拒绝: console.warn + 累计诊断行 + 每存档每来源一次 toast */
  private rejectEjsVarsDiff(agentId: string, size: number): void {
    const label = AGENT_LABELS[agentId] ?? agentId;
    console.warn(
      `[GamePipeline] EJS 变量差量超限，整份拒绝 —— 来源 ${agentId} · ${size} 字节 > 上限 ${EJS_DIFF_SIZE_LIMIT}`,
    );

    // 诊断行（DebugPanel 可查、随导出 JSON 带走）—— 拒绝不能只活在一次 toast 里
    try {
      this.game.recordEjsVarsRejection?.(agentId, label, size);
    } catch (err) {
      console.warn('[GamePipeline] 记录 EJS 拒绝诊断失败:', err);
    }

    if (this.ejsRejectToasted.has(agentId)) return;
    this.ejsRejectToasted.add(agentId);
    try {
      useUIStore().toast(
        `「${label}」的世界书变量写入超出 ${Math.round(EJS_DIFF_SIZE_LIMIT / 1024)} KB 上限，本轮整份丢弃（详情见调试面板）`,
        'warning',
        6000,
      );
    } catch (err) {
      console.warn('[GamePipeline] EJS 拒绝提示失败:', err);
    }
  }

  /** 获取（或懒创建）StateManager 实例 */
  private getStateManager() {
    const sm = createStateManager(this.saveId);
    return sm
      ? {
          commitDomainCommand: (patches: StatePatch[]) => sm.commitDomainCommand(patches),
          commitChatState: async (patches: any[]) => {
            const result = await sm.commitAiPatches(patches, {
              isCurrent: () => this.isRunCurrent(),
            });
            if (result.errors.length > 0) {
              console.error(
                `[GamePipeline] 状态提交失败 ${result.errors.length}/${patches.length} 条:`,
                result.errors,
              );
              this.emitMessage(
                `[系统] 部分状态未能写入 (${result.errors.length} 条): ${result.errors.join('；')}`,
                'assistant',
              );
            } else if (result.patchesApplied < patches.length) {
              console.warn(
                `[GamePipeline] 部分 patch 验证失败未生效: ${result.patchesApplied}/${patches.length}`,
              );
            }
          },
        }
      : undefined;
  }

  /**
   * 🎵 <play_audio> → 场景选曲。
   *
   * **地点与在场角色不从标记读，从游戏状态读** —— 它们已经是状态里的事实
   * （`player.location` / `character.present`），让 AI 再写一遍只会多一处漂移源。
   * 标记只提供 AI 独有的判断：此刻是什么情绪、什么情境。
   *
   * 整条路径不抛错：配乐是旁路氛围，音频出问题不该影响这一轮叙事。
   */
  private async handlePlayAudio(marker: PlayAudioMarker): Promise<void> {
    const audio = useAudioStore();

    if ((marker.action ?? '').trim().toLowerCase() === 'stop') {
      audio.stop();
      return;
    }

    // 逗号 / 顿号 / 空白分隔的自由词
    const words = (raw?: string): string[] =>
      (raw ?? '')
        .split(/[,，、;；\s]+/)
        .map((w) => w.trim())
        .filter(Boolean);

    // 正文里的自由词不知道属于哪一维，情绪与情境都试一遍（与"无类型标签"同理）
    const body = words(marker.bodyText);
    const situations = [...words(marker.situation), ...body];
    const moods = [...words(marker.mood), ...body];

    const characters = marker.character ? words(marker.character) : this.presentCharacterNames();

    const variant = marker.variant?.trim().toUpperCase();

    await audio.playByScene({
      location: this.game.player?.location || undefined,
      characters,
      moods,
      situations,
      variant: variant === 'A' || variant === 'B' ? variant : undefined,
    });
  }

  /**
   * 🖼 `<scene_image>` → 三档分流（设计 §8）。
   *
   * ```
   * 【auto】   逐个标记过 checkQuota → ok 就 generate；拒了什么都不做
   * 【manual】 什么都不做。渲染层在「无记录」那一格画按钮，点了才花钱（D14）
   * 【off】    什么都不做。标记照扫（否则会漏成一行尖括号），但不建记录、不发请求
   * ```
   *
   * 🔴 **D15：自动档绝不追溯开火。** 本方法只被 `onSceneImage` 唤起，而那个回调只在
   * 编排器**刚产出这条消息**时触发一次；历史消息重新渲染走的是 `scene-image-store`
   * 的查询，根本不经过这里。**日后千万别为了「补全历史插画」加一条扫描全部消息的
   * 路径** —— 那会把这条安全性一次性拆掉，表现为「把开关从手动拨到自动，追溯烧掉
   * 几十张图的钱」。补画的入口在正文里，一张一张点。
   *
   * 🔴 **D21：限额拒绝绝不丢弃标记。** 拿到 `ok:false` 就什么都不做 —— 那一格落到
   * 「无记录」，按 §10.2 的真值表渲染成手动按钮。玩家看到的是一个按钮和一句「已达
   * 本小时上限」，而不是一张凭空消失的图。
   *
   * 🔴 **D32：限额在侧链之前。** 排序由 `scene-image-store.generate()` 保证（缝的调用
   * 顺序写在那儿），本方法只负责把每个标记喂给它。
   *
   * 🔴 **D25：永不自动重试。** 失败的记录留在那儿等玩家点重试，这里不看结果。
   */
  private async handleSceneImages(markers: SceneImageMarker[]): Promise<void> {
    // 【manual】/【off】都是「什么都不做」，差别只在渲染层画不画那个按钮
    if (this.settings.settings.imageGenMode !== 'auto') return;

    const message = this.lastStoryMessage;
    if (!message || markers.length === 0) return;

    const { useSceneImageStore } = await import('../stores/scene-image-store');
    const store = useSceneImageStore();
    // 缝没接上 / 这个存档的记录还没载入 → 不开火。宁可少画一张，也不在一个不在
    // 屏幕上的存档上花钱（切存档途中尤其容易撞上）。
    if (store.activeSaveId !== this.saveId) {
      console.warn('[GamePipeline] 情景插画：插画库尚未载入本存档，本轮不自动生成');
      return;
    }

    // 🔴 分段编号必须与渲染层同源: `splitSceneImageSegments` 只给**正文有内容**的标记
    // 发号（空 body 的标记照剥但不占号）。自己数一遍 markers 会在有空标记时错位，
    // 图就挂到隔壁那一格去了。
    const segments = splitSceneImageSegments(message.content);
    // 侧链要的是**剥掉全部标记**的正文（判断氛围/光线/时间）
    const narrative = stripMarkers(message.content).trim();
    const location = this.game.player?.location || undefined;
    // 露骨内容开关关闭时上限收紧到 sensitive
    const maxRating = effectiveMaxRating(
      this.settings.settings.imageMaxRating,
      this.settings.settings.nsfwContent,
    );

    for (const segment of segments) {
      if (segment.kind !== 'image') continue;
      const marker = segment.marker;
      try {
        const result = await store.generate({
          saveId: this.saveId,
          messageId: message.id,
          turn: message.turn,
          anchorKind: 'marker',
          occurrence: segment.occurrence,
          source: 'auto',
          intent: marker.bodyText,
          title: marker.title,
          characters: marker.characters,
          // 标记没写 rating 时取设置里那一档；写了也会在 composePrompt 里被钳到上限（D38）
          rating: marker.rating ?? maxRating,
          narrative,
          ...(location ? { location } : {}),
        });
        if (!result.ok) {
          // D21: 什么都不做 —— 这一格会渲染成手动按钮，玩家想要就自己点
          console.log(
            `[GamePipeline] 情景插画被限额拦下（${result.reason}），降级成手动按钮: ${result.message}`,
          );
        }
      } catch (err) {
        // 一个标记出问题不该让同一条消息里剩下的标记跟着没了
        console.warn('[GamePipeline] 情景插画入队失败（跳过这一个）:', err);
      }
    }
  }

  private buildEventHandlers(runActivityId?: string): OrchestratorEvents {
    const debugTurnId = runActivityId ?? this.activeRunId ?? 'detached';
    return {
      // 🎵 配乐：只暂存，**不在 Stage 1 就播** —— 见 run() 末尾的说明
      onPlayAudio: (marker) => {
        this.pendingAudioMarker = marker;
      },

      // 🖼 情景插画：三档分流。不 await —— 出图 5–60 秒，不该进管线时序
      onSceneImage: (markers) => {
        void this.handleSceneImages(markers).catch((err) => {
          console.warn('[GamePipeline] 情景插画分流失败（不阻塞本轮）:', err);
        });
      },

      // 🎲 随机事件回执（§5.2）：结算五步全在 StateManager 里（**唯一写入口**，ADR-21），
      //    这里只把名字送过去。系统关闭 / 名字不在候选池两条 warn-noop 也在结算侧，
      //    在这里再判一遍就是第二处口径。
      //
      // 🔴 **把 promise 交回去**（2026-08-16 审查修复）：结算是一次整条 SaveProfile 记录的
      //    读-改-写，编排器要 await 它才能与 Stage 2 的提交、回合末的保洁串起来 ——
      //    此前的 `void ... .catch()` 让三处从各自的副本整条写回去，最后写的赢。
      //    失败仍然只 warn（结算侧自己也全程 try/catch），叙事这一轮照常完成。
      onEventTrigger: (name) =>
        createStateManager(this.saveId)
          .confirmRandomEventTrigger(name)
          .catch((err) => {
            console.warn('[GamePipeline] 随机事件触发结算失败（不阻塞本轮）:', err);
          }),

      // 工坊 P2 (D5): stage 跑完 → EJS 差量落库 → 才轮到本 stage 的 AI 补丁
      onEjsVarsFlush: (agentIds) => this.flushEjsVarsDiffs(agentIds),

      // CTX-01：本回合交付原子结算完成后记录报告；若有冲突则提示并在已展示叙事末尾幂等挂待核提示
      onDeliverySettlement: async (report) => {
        this.turnDeliverySettlement = report;
        if (!report.hasFailures) return;
        if (report.conflictBanner) {
          this.notify(report.conflictBanner, 'warning');
        }
        const storyId = this.lastStoryMessage?.id;
        if (!storyId) return;
        const annotated = appendDeliveryPendingVerificationHint(
          this.lastStoryMessage!.content,
          report,
        );
        if (annotated === this.lastStoryMessage!.content) return;
        this.lastStoryMessage = { ...this.lastStoryMessage!, content: annotated };
        const turnCopy = this.currentTurnMessages.find((m) => m.id === storyId);
        if (turnCopy) turnCopy.content = annotated;
        const shown = this.game.messages.find((m) => m.id === storyId);
        if (shown) {
          shown.content = annotated;
          await this.game.persistMessage?.({ ...shown, saveId: shown.saveId ?? this.saveId });
        }
      },

      // === Stage 回调 ===
      onAgentStart: (agentId, config) => {
        console.log(`[GamePipeline] Agent 开始: ${agentId}`);
        this.game.updateAgentStatus(agentId, runActivityId);
        const invocation = this.nextDebugInvocation(agentId, runActivityId);
        this.mainInvocationIds.set(`${debugTurnId}\u0000${agentId}`, invocation.invocationId);
        const endpoint = this.buildEndpoints().find((item) => item.id === config.apiEndpointId);
        logEngine('debug', 'agent', 'agent.start', undefined, {
          agentId,
          invocationId: invocation.invocationId,
        });
        // 初始化日志空条目 (等 complete 时补全 messages + result)
        this.game.addAgentLogEntry(
          buildDebugEntry({
            invocationId: invocation.invocationId,
            turnId: debugTurnId,
            agentId,
            label:
              invocation.ordinal > 1
                ? `${AGENT_LABELS[agentId] ?? agentId} #${invocation.ordinal}`
                : (AGENT_LABELS[agentId] ?? agentId),
            endpoint,
            endpointId: config.apiEndpointId,
            model: config.model || endpoint?.defaultModel || '',
            startedAt: Date.now(),
          }),
        );
      },
      onAgentComplete: async (result) => {
        this.game.clearAgentStatus(result.agentId, result.error, runActivityId);
        // 补全本轮已启动日志的剩余字段（保留 onAgentStart 写入的占位条目）
        const invocationId = this.mainInvocationIds.get(`${debugTurnId}\u0000${result.agentId}`);
        const prev = this.game.agentLog.find(
          (e: DebugAgentEntry) => e.invocationId === invocationId,
        );
        logAgentResult({
          agentId: result.agentId,
          invocationId: invocationId ?? `${runActivityId}:${result.agentId}:unknown`,
          duration: result.duration,
          result,
        });
        this.game.addAgentLogEntry(
          buildDebugEntry({
            invocationId: invocationId ?? `${runActivityId}:${result.agentId}:unknown`,
            turnId: debugTurnId,
            agentId: result.agentId,
            label: prev?.label ?? AGENT_LABELS[result.agentId] ?? result.agentId,
            endpointId: prev?.endpointId,
            endpointName: prev?.endpointName,
            baseUrl: prev?.baseUrl,
            model: prev?.model ?? '',
            messages: result.requestMessages ?? prev?.messages,
            result,
            startedAt: prev?.startedAt ?? Date.now() - result.duration,
            completedAt: Date.now(),
          }),
        );
        await this.handleAgentResult(result, debugTurnId);
      },
      onAgentError: (agentId, error, result) => {
        console.error(`[GamePipeline] Agent 错误: ${agentId}`, error);
        this.game.clearAgentStatus(agentId, error, runActivityId);
        // 补充错误日志
        const invocationId = this.mainInvocationIds.get(`${debugTurnId}\u0000${agentId}`);
        const prev = this.game.agentLog.find(
          (e: DebugAgentEntry) => e.invocationId === invocationId,
        );
        logAgentResult({
          agentId,
          invocationId: invocationId ?? `${runActivityId}:${agentId}:unknown`,
          duration: result?.duration,
          result: result ? { ...result, error } : { error },
        });
        this.game.addAgentLogEntry(
          buildDebugEntry({
            invocationId: invocationId ?? `${runActivityId}:${agentId}:unknown`,
            turnId: debugTurnId,
            agentId,
            label: prev?.label ?? AGENT_LABELS[agentId] ?? agentId,
            endpointId: prev?.endpointId,
            endpointName: prev?.endpointName,
            baseUrl: prev?.baseUrl,
            model: prev?.model ?? '',
            messages: result?.requestMessages ?? prev?.messages,
            result: result ? { ...result, error } : { error },
            startedAt: prev?.startedAt ?? Date.now(),
            completedAt: Date.now(),
          }),
        );
      },

      onToolCall: (agentId, toolName, args, result) => {
        this.game.recordAgentToolActivity(agentId, toolName, args, result, runActivityId);
      },

      onStateCommitError: (source, errors) => {
        console.error(`[GamePipeline] ${source} 状态提交失败:`, errors);
        this.emitMessage(`[系统] ${source} 部分状态未能写入: ${errors.join('；')}`, 'assistant');
      },

      // === Marker 回调 ===
      onCombatTrigger: async (marker, storyOutput) => {
        return await this.handleCombatTrigger(marker, storyOutput);
      },
      onCraftGenRequest: async (markers, _varsOutput, ctx) => {
        await this.handleCraftGen(markers, ctx, runActivityId);
      },
      onEntityGenRequest: async (markers, _varsOutput, ctx) => {
        await this.handleEntityGen(markers, ctx, runActivityId);
      },
    };
  }

  /** 处理单个 Agent 完成 */
  private async handleAgentResult(result: AgentResult, debugTurnId?: string) {
    switch (result.agentId) {
      case 'story': {
        const characterUpdates = parseCharacterUpdates(result.rawResponse || '');
        this.pendingCharacterUpdates = characterUpdates.updates;
        for (const warning of characterUpdates.warnings) this.notify(warning, 'warning');
        // 无原生角色定义的存档（自定义预设/旧内容包）缺该区块是常态，不该每轮打扰
        if (
          !characterUpdates.present &&
          (this.currentContext?.characterDefinitions?.length ?? 0) > 0
        )
          this.notify('本轮未提供角色更新区块，编年史未更新。', 'warning');
        // rawResponse 直接就是 AI 返回的字符串正文（流式模式下也是完整文本）
        const { content, options } = extractStoryOptions(result.rawResponse || '');
        if (!content) throw new Error('story produced no player-visible narrative');
        // 🖼 记下这条消息 —— 情景插画按 (saveId, messageId, occurrence) 反查挂回正文（D2）。
        // 从 messages 末尾去捞是个会被别的写入者破坏的假设，所以让 addMessage 交回来。
        if (!this.isRunCurrent()) break;
        const message = this.emitMessage(content, 'assistant', {
          storyTurnStatus: 'pending',
          storyTurnKey: this.currentStoryTurnKey,
          ...(this.currentContext?.gameTime
            ? { storyGameTime: { ...this.currentContext.gameTime } }
            : {}),
        });
        // null = 存档已切走，这条正文没写进去（COR-02）。此时**不能**记
        // lastStoryMessage —— 它是情景插画反查锚点，指向一条不存在的消息只会
        // 让后续开火挂到空处。
        // 🔴 `setPendingOptions` 也必须留在闸门**之后**：孤儿回合的行动选项照样会铺进
        // 新存档的输入区（2026-08-10 审查逮到，初版把它写在了闸门之前）。
        if (!message) break;
        this.currentStoryTurnKey ??= message.id;
        message.storyTurnKey = this.currentStoryTurnKey;
        this.currentTurnMessages.push({ ...message });
        this.game.setPendingOptions(options);
        this.lastStoryMessage = {
          id: message.id,
          turn: message.turn ?? 0,
          content: message.content,
        };
        break;
      }
      case 'memory_summary': {
        // Story v2：输出是每回合摘要契约，只解析成草稿，等回合被正式接纳后再落库；
        // **绝不**交给旧的 summarizeAndSave（那会给测试档写进旧格式 MemoryRecord）。
        if (this.runMode === 'v2') {
          this.v2SummaryDraft = parseStoryTurnSummaryOutput(result.rawResponse || '');
          break;
        }
        // 🔴 并行化改造（方案③，2026-08-16）：embedding 落库挪进 pendingPlotTasks
        // 后台队列（run() 末尾统一 await）—— plot_post_check 消费的是
        // `context.agentOutputs` 里的**文本输出**，不依赖 embedding 结果；
        // `recentMemories` 更新延迟到 run() 末尾，下一轮 buildContext 在 run()
        // 之后执行，读得到。onAgentComplete 因此不再被一次慢 embedding 调用阻塞
        // stage 完成 —— 新 Stage 2 里与 request_dispatcher 同组，不让它拖累调度。
        // persistMemorySummary 内部自带 try/catch 不会拒绝，这里再包一层防悬空。
        const task = (async () => {
          try {
            await this.persistMemorySummary(result, debugTurnId);
          } catch (err) {
            console.error('[GamePipeline] memory_summary 后台落库失败:', err);
          }
        })();
        this.pendingPlotTasks.push(task);
        break;
      }
      case 'plot_pre_check': {
        this.handlePlotPreCheck(result);
        break;
      }
      case 'plot_post_check': {
        const task = this.persistPlotPostCheck(result);
        this.pendingPlotTasks.push(task);
        await task;
        break;
      }
    }
  }

  /**
   * 步5: 从 rawResponse 抠 JSON。
   *
   * Q-05：改走 `extractJsonPayload` —— 除了原来认的 `<json>` 标签，还认裸 JSON、
   * markdown 围栏、以及前后夹带解说文字的贪婪切片。抠不到时退回原文（旧行为）。
   */
  private static extractJsonBlock(raw: string): string {
    return extractJsonPayload(raw) ?? raw;
  }

  /**
   * 🧵 主线细化层 —— pre 开始前（loadPlotData 之后）求本轮闸门。
   *
   * 判据全部来自生产纯函数（plot-threads.evaluatePlotThreadGate），调试面板直接消费
   * `context.plotThreadGate` 的同一次求值结果（照 random-event-debug 的「不装第二份判据」口径）。
   * 供值必须在这里 —— resolver 自己去读 Dexie 会把引擎依赖方向反过来（同 mapFlags 铁律）。
   */
  private preparePlotThreadGate(context: AgentContext): void {
    this.plotThreadGate = null;
    this.plotThreadTurn = null;
    this.plotThreadSettlement = { updates: [], revealedNames: [] };
    try {
      const profile = this.game.saveProfile;
      if (!profile) return;
      const events: PlotEvent[] = context.plotEvents ?? [];
      const outline = context.plotOutline ?? null;
      const flags = getPlotThreadFlags(profile);
      const gate = evaluatePlotThreadGate({
        saveId: this.saveId,
        turnNo: (this.game.activeSave?.metadata?.totalTurns ?? 0) + 1,
        currentTime: profile.gameTime,
        combatActive: this.game.isInCombat,
        mode: context.plotSettings?.mode ?? 'off',
        outlineTitle: outline?.title,
        chapterTitles: (outline?.chapters ?? []).map((c) => c.title),
        chapterEventTitles: events
          .map((e) => e.chapterTitle)
          .filter((t): t is string => typeof t === 'string' && t.trim() !== ''),
        pendingEvents: events,
        activeEventCount: events.filter((e) => e.status === 'active').length,
        flags,
      });
      this.plotThreadGate = gate;
      context.plotThreadGate = gate;
      context.plotThreadFlags = flags;
    } catch (err) {
      console.warn('[GamePipeline] 主线细化闸门求值失败（本轮不推进细化）:', err);
    }
  }

  /**
   * 🧵 接受 pre 声明 → 导演段（可演绎行动 + 场景融合要求）。
   *
   * 规则（实施计划 §3.1/§3.3）：
   * - 闸门未放行 → 不入工作集、不产块（AI 越权声明不保存）。
   * - 同轮大纲触发优先：`triggeredEvents` 里有**实际可接受**（pending + 精确标题）时，
   *   丢弃本轮细化推进声明（不能按无效标题误关闸）。
   * - 声明归一化只此一处（parseThreadDeclarations）；坏条目在解析层已独立丢弃。
   * - 导演块放 gist/动机（本轮呈现内容）与行为化要求；**不放**节点账务、未揭示终局、
   *   连线意向、全量事件线 JSON 标题。
   * - 同轮声明是临时工作集（post 可见），不是持久真源。
   */
  private acceptPlotThreadDeclarations(parsed: Record<string, unknown>): string | undefined {
    const gate = this.plotThreadGate;
    const context = this.currentContext;
    if (!gate?.allowed || !context) return undefined;

    const declarations = parseThreadDeclarations(parsed['threadDeclarations']);
    if (declarations.length === 0) return undefined;

    const triggerTitles = (
      Array.isArray(parsed['triggeredEvents']) ? parsed['triggeredEvents'] : []
    )
      .map((e) =>
        e && typeof e === 'object' ? (e as Record<string, unknown>)['title'] : undefined,
      )
      .filter((t): t is string => typeof t === 'string' && t.trim() !== '');

    if (countAcceptableTriggers(context.plotEvents ?? [], triggerTitles) > 0) {
      console.log('[GamePipeline] 同轮大纲触发优先，丢弃本轮主线细化声明（闸门不算被消耗）');
      return undefined;
    }

    this.plotThreadTurn = {
      turnNo: (this.game.activeSave?.metadata?.totalTurns ?? 0) + 1,
      acceptedDeclarations: declarations,
      acceptedUpdates: [],
      revealedNames: [],
      gate,
    };
    context.plotThreadTurnContext = this.plotThreadTurn;
    return GamePipeline.formatPlotThreadDirectorBlock(declarations);
  }

  /**
   * 成功回合收口：本轮有声明/结算/揭示任一 → `commitPlotThreadTurn`（锁内窄写，幂等）。
   * 失败只走既有诊断日志；不追加自动 LLM 重试（实施计划 §3.5）。
   */
  private async commitPlotThreadTurnIfAny(): Promise<void> {
    const turn = this.plotThreadTurn;
    const settlement = this.plotThreadSettlement;
    const hasDeclarations = !!turn && turn.acceptedDeclarations.length > 0;
    const hasSettlement = settlement.updates.length > 0 || settlement.revealedNames.length > 0;
    if (!hasDeclarations && !hasSettlement) return;
    const profile = this.game.saveProfile;
    if (!profile) return;
    const turnNo = (this.game.activeSave?.metadata?.totalTurns ?? 0) + 1;
    const result = await commitPlotThreadTurn(this.saveId, {
      turnNo,
      declarations: turn?.acceptedDeclarations ?? [],
      updates: settlement.updates,
      revealedNames: settlement.revealedNames,
      seededAtEpochMinutes: toEpochMinutes(profile.gameTime),
    });
    if (result.committed) {
      console.log(
        `[GamePipeline] 主线细化收口成功: 节点=${result.nodeCount} 结算=${result.settledCount} 揭示=${result.revealedCount}`,
      );
    }
  }

  /** 导演段：通过闸门的可演绎行动 + 场景融合要求（§3.3：不含账务/连线/终局/窗口标题） */
  private static formatPlotThreadDirectorBlock(declarations: PlotThreadDeclaration[]): string {
    const lines = declarations.map((d) => {
      const actors = d.involvedNpcs.length > 0 ? `（人物：${d.involvedNpcs.join('、')}）` : '';
      return `- ${d.name} —— ${d.gist}${actors}\n  动机与行为：${d.motive}`;
    });
    return (
      `**主线明线（世界在主线方向上自然运转的一角）:**\n${lines.join('\n')}\n\n` +
      `**要求:** 上述明线须演成这一段正文里看得见的具体事件——谁做了什么、局面因此变成什么样——` +
      `且要玩家察觉得到、回应得了；这出戏的身份与因果尽可隐去，既不点破它与主线的关联，也不预告` +
      `后续，唯独「发生了什么」不许含糊，尤忌以沉默观察、隐秘行事、转身离开这类既无信息又无后果的` +
      `段落顶替篇幅；明线片段至多占去一到两个自然段，其余篇幅仍归还给玩家当前的行动与场景。`
    );
  }

  /**
   * 🧵 侧链角色实体化投影（实施计划 §3.4 时点分流；Code 背书，不依赖 AI 自觉）。
   *
   * marker 的 characterName 命中某节点 `involvedNpcs` 时：
   * - **场景 A**（角色尚未在角色库/正文出现）：节点全量（含 motive 行为化改写）——
   *   玩家未见该角色另一面，无剧透风险；
   * - **场景 B**（角色已存在）：正文证据 + 表层投影（name/gist/involvedNpcs/thread），
   *   motive 与连线意向必须藏；拿不准走 B。
   * - 未命中：不加戏（返回 undefined）。
   * 注入的是**请求描述**（进 char_gen prompt 的 CHAR_DETECT 槽），motive 本体一律
   * **不进角色档案**。
   */
  private buildCharGenPlotInjection(marker: EntityGenRequestMarker): string | undefined {
    const name = marker.attributes?.characterName;
    if (!name) return undefined;
    const parts: string[] = [];

    // 🎭 同轮角色计划（castPlan，2026-09-12）优先：pre 明确计划了该角色 → Code 直注
    //    行为/命名约束（不赌 dispatcher 转述质量）。secret 一律不读、不外发。
    const cast = findCastPlanEntry(this.currentContext?.plotCastPlan, name);
    if (cast) {
      const lines = [
        `本轮角色计划（内部要求；行为须自然体现，身份/谜底不得披露）：`,
        `定位：${cast.role || '（未定）'}`,
      ];
      if (cast.behavior) lines.push(`行为要求：${cast.behavior}`);
      if (cast.surface) lines.push(`可展示的设定线索：${cast.surface}`);
      if (cast.nameConstraint) {
        lines.push(
          cast.nameConstraint.mode === 'full'
            ? `🔴 命名约束：<name> 必须为「${cast.nameConstraint.value}」（名字是剧情线索，不得改名或另起）`
            : `🔴 命名约束：<name> 必须含「${cast.nameConstraint.value}」（作为「·」分隔的一段；名字是剧情线索）`,
        );
      }
      parts.push(lines.join('\n'));
    }

    // 🧵 历史节点投影（§3.4 时点分流）：角色已在角色库 → 场景 B（表层投影）；
    //    否则场景 A（全量行为化）。拿不准走 B —— B 只赔信息量，A 可能剧透。
    //    投影内容全部来自 plot-threads 的纯函数（§11.4 裁定 1-4：motive 不进档案、连线不外泄）。
    const flags = this.currentContext?.plotThreadFlags;
    if (flags) {
      const existing = this.game.characters.some((c) => c.name === name);
      if (existing) {
        const surface = buildCharGenProjectionB(flags, name);
        if (surface) {
          parts.push(
            [
              `该角色与主线明线相关（仅作背景，其本人可对此一无所知，不应主动知情）：`,
              `涉及事件：${surface.gist}（隶属「${surface.thread}」）。`,
            ].join('\n'),
          );
        }
      } else {
        const full = buildCharGenProjectionA(flags, name);
        if (full) {
          parts.push(
            [
              `该角色承担主线角色（内部信息；行为可体现、身份不得披露）：`,
              `事件轮廓：${full.gist}（隶属「${full.thread}」）。`,
              `行为约束：请将下列动机转译成其言谈举止的隐性倾向，不点破因果——${full.motive}`,
            ].join('\n'),
          );
        }
      }
    }

    return parts.length > 0 ? parts.join('\n\n') : undefined;
  }

  /**
   * 🎭 本轮角色计划 → story 导演块（2026-09-12；安全面，**secret 不外泄**）。
   * 与 `formatPlotThreadDirectorBlock` 并列：那个是「历史主线明线」，这个是「本轮选角」。
   */
  private formatPlotCastPlanDirectorBlock(entries: PlotCastPlanEntry[]): string {
    if (entries.length === 0) return '';
    const lines = formatPlotCastPlanLines(projectPlotCastPlan(entries));
    if (!lines) return '';
    return (
      `**本轮角色规划（若引入下列角色，请沿用其称呼/名字，并自然体现其行为要求）:**\n${lines}\n\n` +
      `**要求:** 这些是叙事层面的选角与行为约束，不含谜底；只在行文中自然出现，` +
      `不点破其与主线的关联，也不预告后续。角色照常可以说话、互动、提出诉求。`
    );
  }

  /**
   * 步5: pre_check 完成 →
   * 1. 同步解析 directive/relevantBackground 并注入剧情导演区块到 context.agentOutputs
   *    （story 在 Stage 1 经 {{AGENT.PLOT_PRE_CHECK}} 占位符读取，必须在 story 启动前同步写入）
   * 2. 🧵 主线细化层：闸门通过且同轮无实际可接受大纲触发时，接受声明进临时工作集，
   *    并追加「主线明线」导演段（可演绎行动 + 场景融合要求；不放节点账务/连线/窗口标题）。
   * 3. 异步 preCheckPlot() 落库事件激活（pending→active + visibility→revealed）
   */
  private handlePlotPreCheck(result: AgentResult) {
    const raw = result.rawResponse || '';
    if (!raw) return;
    const jsonStr = GamePipeline.extractJsonBlock(raw);

    try {
      const parsed = JSON.parse(jsonStr);
      const background: string = parsed.relevantBackground || '';
      const directive: string = parsed.directive || parsed.outlineRelevance || '';
      const blocks: string[] = [];
      if (background) blocks.push(`**剧情背景（须自然编织进正文）:**\n${background}`);
      if (directive) blocks.push(`**本轮推进（须演成具体事件）:**\n${directive}`);

      // 🧵 主线细化：只接受「通过闸门 + 无实际可接受大纲触发」的声明
      const directorBlock = this.acceptPlotThreadDeclarations(parsed as Record<string, unknown>);
      if (directorBlock) blocks.push(directorBlock);

      // 🎭 本轮角色计划（castPlan，2026-09-12）：同轮 ephemeral —— 供 story 导演块 +
      //    dispatcher {{PLOT_CAST_PLAN}} + char_gen 按 ref 直注。secret 永不下发。
      const castPlan = parsePlotCastPlan((parsed as Record<string, unknown>).castPlan);
      if (this.currentContext) this.currentContext.plotCastPlan = castPlan;
      const castBlock = this.formatPlotCastPlanDirectorBlock(castPlan);
      if (castBlock) blocks.push(castBlock);

      if (blocks.length > 0) {
        this.currentContext?.agentOutputs.set(
          'plot_pre_check',
          `<剧情导演>\n${blocks.join('\n\n')}\n</剧情导演>`,
        );
      }
    } catch (err) {
      console.warn('[GamePipeline] plot_pre_check 解析失败（不阻塞本轮）:', err);
    }

    const task = (async () => {
      try {
        const { preCheckPlot } = await import('@engine/plot/plot-engine');
        const { triggeredEvents } = await preCheckPlot(
          this.saveId,
          jsonStr,
          this.currentContext?.variables ?? {},
        );
        if (triggeredEvents.length > 0) {
          console.log(
            `[GamePipeline] plot_pre_check 激活事件: ${triggeredEvents.map((e) => e.title).join('、')}`,
          );
        }
      } catch (err) {
        console.warn('[GamePipeline] preCheckPlot 落库失败（不阻塞本轮）:', err);
      }
    })();
    this.pendingPlotTasks.push(task);
  }

  /** 步5: post_check 完成 → postCheckPlot() 落库（事件状态/新子事件/大纲版本）→ 完成/失败事件转记忆 → 年度大纲检测 */
  private async persistPlotPostCheck(result: AgentResult): Promise<void> {
    const raw = result.rawResponse || '';
    if (!raw) return;
    try {
      const { postCheckPlot, parsePostCheckOutput, eventToMemory } =
        await import('@engine/plot/plot-engine');
      const jsonStr = GamePipeline.extractJsonBlock(raw);
      const outcome = await postCheckPlot(this.saveId, jsonStr);

      // 🧵 主线细化：post 暂存结算/揭示（闸门只约束新建/推进；有正文证据的结算任何轮都可发生）。
      // 成功回合收口见 commitPlotThreadTurnIfAny —— 不读后台旧 pre 落库寻找节点。
      const parsedPost = parsePostCheckOutput(jsonStr);
      if (parsedPost) {
        if (parsedPost.threadUpdates.length > 0 || parsedPost.revealedNames.length > 0) {
          this.plotThreadSettlement.updates.push(...parsedPost.threadUpdates);
          this.plotThreadSettlement.revealedNames.push(...parsedPost.revealedNames);
        }
      }

      // 完成/失败事件 → 高重要度记忆
      const terminal = outcome.eventsUpdated.filter(
        (e) => e.status === 'completed' || e.status === 'failed',
      );
      // Story v2 测试档不写旧格式记忆：事件结束后的归档由新模式的阶段归档负责（P5）
      if (terminal.length > 0 && this.runMode !== 'v2') {
        const { saveMemory } = await import('@engine/persistence/database');
        const { generateMemoryId } = await import('@engine/memory/memory-summarizer');
        // 🔴 并行化改造：「分配 id + 落库」必须与 memory_summary 的落库互斥（同全局
        // 锁段）—— 两条链现在可能并行（方案③把 memory_summary 旁路成后台），
        // 各自扫全库分配会撞号，后写覆盖先写（state-write-queue 全局锁）。
        const { withGlobalWriteLock } = await import('@engine/state/state-write-queue');
        const gt = this.currentContext?.gameTime;
        const timeStr = gt ? `${gt.era}${gt.year}年${gt.month}月${gt.day}日` : '未知';
        for (const event of terminal) {
          await withGlobalWriteLock(async () => {
            const mem = eventToMemory(event, this.saveId, { start: timeStr, end: timeStr });
            // Q-03：与 memory_summary 共用同一 id 发号器（MEM6位流水号），不再用 base36 时间戳
            await saveMemory({
              ...mem,
              id: await generateMemoryId(),
            } as MemoryRecord);
          });
        }
        console.log(
          `[GamePipeline] plot_post_check 事件转记忆: ${terminal.map((e) => e.title).join('、')}`,
        );
      }
      if (outcome.worldLineChanged) {
        console.log(
          `[GamePipeline] 世界线变动: level=${outcome.changeLevel} outlineUpdated=${outcome.outlineUpdated}`,
        );
      }
    } catch (err) {
      if (isDirectMode(this.generationMode)) throw err;
      console.warn('[GamePipeline] plot_post_check 落库失败（不阻塞本轮）:', err);
    }
  }

  /**
   * Story v2：准备本轮分区组装的输入（正文窗口 N + 已有的每回合摘要）。
   *
   * N 暂时复用 Story 的「历史注入层数」（计划 Q09 待定；一个可见设置、一个真源），
   * 未设置时取引擎对 story 的默认层数。非正整数（含 0）→ 明确报错并放弃本轮，
   * 不静默换成别的值（D05）。换窗批大小 K 同一判据，非法时同样报错放弃本轮。
   */
  private async prepareStoryContextV2(
    agentDefaults: Record<string, Record<string, unknown>>,
    context?: AgentContext,
  ): Promise<NonNullable<OrchestratorOptions['storyContext']> | null> {
    const configured = getAgentSettings(
      this.settings.settings,
      this.generationMode === 'direct_cached'
        ? 'direct_cached'
        : this.generationMode === 'direct'
          ? 'direct_main'
          : 'story',
      agentDefaults,
    ).historyLayers;
    const windowTurns = normalizeStoryWindowTurns(configured ?? defaultHistoryLayers('story'));
    if (windowTurns === null) {
      this.notify(storyContextWindowInvalidMessage(configured), 'error');
      return null;
    }
    const configuredBatch = this.settings.settings.storyWindowBatchTurns;
    const windowBatchTurns = normalizeStoryWindowTurns(configuredBatch ?? 1);
    if (windowBatchTurns === null) {
      this.notify(storyContextWindowBatchInvalidMessage(configuredBatch), 'error');
      return null;
    }

    let segments: StoryTurnSummaryRecord[] = [];
    let archives: StoryArchiveRecord[] = [];
    try {
      const { getStoryTurnSummaries, getStoryArchives } =
        await import('@engine/persistence/database');
      [segments, archives] = await Promise.all([
        getStoryTurnSummaries(this.saveId),
        getStoryArchives(this.saveId),
      ]);
    } catch (err) {
      // 读不到记忆不让本轮失败：窗口外回合全部按「缺摘要」以原文顶上，并有明确提示
      console.warn('[GamePipeline] Story v2 记忆读取失败（本轮以原文代替）:', err);
    }

    // 本轮开始时的未结事件：总结 Agent 先据此做归档判断（Q13），提交时代码按它绑定覆盖范围
    this.v2OpenEvents = collectOpenStoryEvents(context?.history ?? [], segments, archives);
    if (context) context.storyOpenEvents = renderOpenEventsForSummary(this.v2OpenEvents);

    return {
      windowTurns,
      windowBatchTurns,
      segments,
      archives,
      onLore: (lore) => this.recordStoryContextDebug({ lore }),
      onAssembled: (diagnostics: StoryContextV2Diagnostics) => {
        // 实际发出的消息已随 requestMessages 进调试面板；分区用量进「Story 分区」诊断
        const budget = assessStoryContextBudget(
          diagnostics,
          this.getEndpointForAgent('story')?.contextWindowTokens,
        );
        this.recordStoryContextDebug({ assembly: { ...diagnostics, ...budget } });
        console.info('[GamePipeline] Story v2 组装:', diagnostics);
        if (diagnostics.missingSummaryTurnKeys.length > 0) {
          this.notify(
            storyContextMissingSummaryMessage(diagnostics.missingSummaryTurnKeys.length),
            'warning',
          );
        }
        if (budget.overBudget) {
          this.notify(storyContextOverBudgetMessage(diagnostics, budget), 'warning');
        }
      },
      recall: {
        rawMode: this.settings.settings.storyRecallRawMode ?? 'turn',
        onRecall: (report: StoryRecallReport) => {
          // 召回块本身随 memory_recall / story 的 requestMessages 进调试面板；这里补一行诊断
          this.recordStoryContextDebug({ recall: report });
          console.info('[GamePipeline] Story v2 召回:', report);
          if (report.notices.length > 0) {
            console.warn('[GamePipeline] Story v2 召回降级:', report.notices.join('；'));
          }
          if (report.status === 'failed') {
            console.warn('[GamePipeline] Story v2 召回失败（本回合无召回）:', report.error);
            this.notify(storyContextRecallFailedMessage(), 'warning');
          }
        },
      },
    };
  }

  /** Story v2 诊断进本回合调试记录（调试面板「Story 分区」）；无活动回合时丢弃 */
  private recordStoryContextDebug(patch: Partial<StoryContextDebugRecord>): void {
    const turnId = this.activeRunId;
    if (!turnId) return;
    try {
      this.game.recordStoryContextDebug(turnId, patch);
    } catch (err) {
      console.warn('[GamePipeline] Story v2 诊断记录失败（不影响本轮）:', err);
    }
  }

  /**
   * Story v2：回合被正式接纳后，把本轮总结草稿（归档判断 + 摘要）落库（计划 §8.2 / §10.2）。
   *
   * 来源回合按当前消息集合重新分组定位（与第 4 区同一个 `collectCompleteStoryTurns`），
   * 绑定该回合的全部消息 id；同一回合再写一次是整体替换，不叠加。
   * 归档判断经 `buildStoryArchiveRecords` 把关（事件名、正文逐字依据、覆盖范围），
   * 与摘要在同一个事务里生效；被拦下的判断不生效，事件保持未归档并提示。
   * 摘要没产出 / 解析失败 → 两样都不写，明确提示：之后的回合会以原文代替这一回合。
   */
  private async commitStoryTurnSummary(): Promise<void> {
    const storyMessageId = this.lastStoryMessage?.id;
    if (!storyMessageId || !this.ownsActiveSave) return;
    const turn = collectCompleteStoryTurns(this.game.messages).find((t) =>
      t.storyMessages.some((m) => m.id === storyMessageId),
    );
    if (!turn) return;
    const rawDraft = this.v2SummaryDraft;
    if (!rawDraft) {
      this.notify(storyContextSummaryFailedMessage(), 'warning');
      return;
    }
    // CTX-01：若本回合交付结算失败，拦截对应成功归档并把涉及交付的摘要段标为待核冲突
    const constrained = constrainSummaryByDeliverySettlement(rawDraft, this.turnDeliverySettlement);
    if (constrained.blockedArchives.length > 0) {
      console.warn(
        '[GamePipeline] 交付结算失败，已拦截成功归档:',
        constrained.blockedArchives.map((item) => item.eventName),
      );
      if (constrained.conflictNotice) this.notify(constrained.conflictNotice, 'warning');
    }
    const draft = constrained.summary;
    // 延续事件复读率只进调试面板（对比精简前后），不影响落库
    const repetition = measureSegmentRepetition(draft.segments, this.v2OpenEvents);
    if (repetition.length > 0) this.recordStoryContextDebug({ repetition });
    const createdAt = Date.now();
    const source = storyTurnSource(turn);
    const records: StoryTurnSummaryRecord[] = draft.segments.map((segment, order) => ({
      id: crypto.randomUUID(),
      saveId: this.saveId,
      ...source,
      gameTimeRange: storyTurnGameTimeRange(turn),
      ...(segment.characters ? { characters: segment.characters } : {}),
      ...(segment.locations ? { locations: segment.locations } : {}),
      ...(segment.topics ? { topics: segment.topics } : {}),
      order,
      content: segment.content,
      ...(segment.eventName ? { eventName: segment.eventName } : {}),
      createdAt,
    }));
    const { records: archives, rejected } = buildStoryArchiveRecords({
      saveId: this.saveId,
      turn,
      decisions: draft.archives,
      openEvents: this.v2OpenEvents,
      turnSegments: records,
      now: createdAt,
      makeId: () => crypto.randomUUID(),
    });
    if (rejected.length > 0) {
      console.warn('[GamePipeline] Story v2 归档判断被拦下:', rejected);
      this.notify(storyContextArchiveRejectedMessage(rejected.map((r) => r.eventName)), 'warning');
    }
    // CTX-03：前台不再等待事件原文详情重写；简要归档先落库，详情细化按归档拆条进入后台。
    // 召回用向量：按当前摘要/简要归档计算（未配置 Embedding 源时零开销；后台细化成功后原子替换归档向量）。
    await this.embedStoryMemoryRecords(records, archives);
    // 完整来源 ID + 正文指纹复核，不把只剩 user 的回合或同 ID 修订误当作原来源。
    const isCurrent = () => {
      const turns = collectCompleteStoryTurns(this.game.messages);
      return (
        this.isRunCurrent() &&
        turns.some((current) => storyMemorySourceMatches(source, current)) &&
        archives.every((archive) => storyMemorySourcesMatch(archive.coveredSources, turns))
      );
    };
    if (!isCurrent()) return;
    const rawOutput = String(this.currentContext?.agentOutputs.get('memory_summary') ?? '');
    const pendingDetails = archives.filter((archive) => archive.detailSource !== 'source-text');
    // 按归档拆成逐条待细化任务，避免同批一条失败导致已完成的兄弟归档重复生成详情
    const detailRetries = buildStoryArchiveRetryRecords({
      saveId: this.saveId,
      rawOutput,
      archives: pendingDetails,
      now: createdAt,
      makeId: () => crypto.randomUUID(),
    });
    const activityRunId = this.activeRunId ?? undefined;
    if (activityRunId) this.updateAgentActivityStatus('memory_save', activityRunId);
    let saveError: string | undefined;
    try {
      const { commitStoryTurnMemory } = await import('@engine/persistence/database');
      const committed = await commitStoryTurnMemory(this.saveId, turn.key, records, archives, {
        isCurrent,
        retries: detailRetries,
      });
      if (!committed) {
        if (isCurrent()) {
          saveError = '来源状态已变化或校验未通过';
          this.notify(storyContextMemorySaveFailedMessage(saveError), 'error');
        }
        return;
      }
      if (archives.length > 0) {
        console.info(
          '[GamePipeline] Story v2 简要归档已落库（详情转入后台完善）:',
          archives.map((a) => `${a.eventName}(${a.outcome})`).join('、'),
        );
      }
      if (detailRetries.length > 0) {
        this.scheduleBackgroundArchiveRefinement({ resetFailed: true });
      }
    } catch (err) {
      console.error('[GamePipeline] Story v2 摘要 / 归档落库失败:', err);
      saveError = sanitizeFailureDetail(err) ?? '存储写入失败';
      // 原子提交失败时，按归档拆分并附带原摘要草稿，不依赖下一轮正文重述结局证据。
      if (archives.length > 0 && isCurrent()) {
        try {
          const { queueStoryArchiveRetries } = await import('@engine/persistence/database');
          const fallbackRetries = buildStoryArchiveRetryRecords({
            saveId: this.saveId,
            rawOutput,
            archives,
            summaries: records,
            now: createdAt,
            makeId: () => crypto.randomUUID(),
          });
          await queueStoryArchiveRetries(this.saveId, fallbackRetries, { isCurrent });
        } catch (retryError) {
          console.error('[GamePipeline] 原回合归档重试草稿保存失败:', retryError);
          this.notify('归档及其重试草稿未能保存，请保留本回合并检查存储后再试。', 'warning');
        }
      }
      this.notify(storyContextMemorySaveFailedMessage(saveError), 'error');
    } finally {
      if (activityRunId) this.clearAgentActivityStatus('memory_save', saveError, activityRunId);
    }
  }

  /**
   * Story v2：针对性补建缺摘要的较早回合（计划 Q10 / P4）。
   *
   * 本回合落库之后再查一次缺口（本回合自己的摘要没生成也算在内）：按时间先后，
   * 每回合至多补 `STORY_BACKFILL_PER_TURN` 个，复用记忆总结 Agent 的端点与模型。
   * 只写摘要不做归档判断（`buildStoryTurnBackfillMessages` 的说明）；旧覆盖关系由持久化层保留失效诊断。
   * 补不上 → 明确提示，那个回合继续以原文顶上，下一回合再试。只补测试档，不碰旧档历史。
   */
  private async backfillMissingStorySummaries(signal?: AbortSignal): Promise<void> {
    const isAlive = () =>
      signal ? !this.disposed && this.ownsActiveSave && !signal.aborted : this.isRunCurrent();
    if (!isAlive()) return;
    const endpoint = this.getEndpointForAgent('memory_summary');
    if (!endpoint) return;
    let segments: StoryTurnSummaryRecord[];
    let archives: StoryArchiveRecord[];
    let retries: StoryArchiveRetryRecord[];
    let saveProfile: Awaited<
      ReturnType<typeof import('@engine/persistence/database').getSaveProfile>
    >;
    try {
      const { getStoryTurnSummaries, getStoryArchives, getStoryArchiveRetries, getSaveProfile } =
        await import('@engine/persistence/database');
      [segments, archives, retries, saveProfile] = await Promise.all([
        getStoryTurnSummaries(this.saveId),
        getStoryArchives(this.saveId),
        getStoryArchiveRetries(this.saveId),
        typeof getSaveProfile === 'function'
          ? getSaveProfile(this.saveId)
          : Promise.resolve(undefined),
      ]);
    } catch (err) {
      console.warn('[GamePipeline] Story v2 补建前读取记忆失败（跳过补建）:', err);
      return;
    }
    const pendingSourceKeys = new Set(
      retries
        .filter((retry) => !retry.invalidatedReason && retry.summaries?.length)
        .map((retry) => retry.sourceTurnKey),
    );
    const missing = findStoryTurnsMissingSummary(this.game.messages, segments)
      .filter((turn) => !pendingSourceKeys.has(turn.key))
      .slice(0, GamePipeline.STORY_BACKFILL_PER_TURN);
    if (missing.length === 0) return;

    const cfg = this.chainData?.agentConfigs.find((c) => c.agentId === 'memory_summary');
    const client = this.getClientFactory(signal ? undefined : (this.activeRunId ?? undefined))(
      'memory_summary',
      endpoint,
      this.saveId,
    );
    const openEvents = renderOpenEventsForSummary(
      collectOpenStoryEvents(this.game.messages, segments, archives),
    );
    const done: string[] = [];
    const failed: string[] = [];
    for (const turn of missing) {
      if (!isAlive()) return;
      if (signal && this.isForegroundTurnActive()) {
        await this.waitForForegroundTurnIdle(signal);
        if (!isAlive()) return;
      }
      const source = storyTurnSource(turn);
      const isCurrent = () =>
        isAlive() &&
        collectCompleteStoryTurns(this.game.messages).some((current) =>
          storyMemorySourceMatches(source, current),
        );
      try {
        const turnConflicts = getDeliveryConflictsForTurn(
          saveProfile ?? this.game.saveProfile,
          turn.key,
        );
        const backfillMessages = buildStoryTurnBackfillMessages({
          userInput: turn.userMessage?.content ?? '',
          storyText: turn.storyMessages.map((m) => m.content).join('\n\n'),
          openEvents,
        });
        if (turnConflicts.length > 0 && backfillMessages.length > 0) {
          const constraintPrompt = buildDeliveryBackfillConstraintPrompt(turnConflicts);
          const lastIdx = backfillMessages.length - 1;
          backfillMessages[lastIdx] = {
            ...backfillMessages[lastIdx],
            content: `${backfillMessages[lastIdx].content}\n\n${constraintPrompt}`,
          };
        }
        const result = await client.chat(
          {
            messages: backfillMessages,
            model: cfg?.model || endpoint.defaultModel,
            temperature: cfg?.temperature,
            maxTokens: cfg?.maxTokens,
          },
          signal ?? this.abortController?.signal,
        );
        const rawParsed = result?.error
          ? null
          : parseStoryTurnSummaryOutput(result?.rawResponse ?? '');
        const parsed =
          rawParsed && turnConflicts.length > 0
            ? constrainSummaryByDeliverySettlement(rawParsed, turnConflicts).summary
            : rawParsed;
        if (!parsed) {
          failed.push(turn.key);
          continue;
        }
        const createdAt = Date.now();
        const records: StoryTurnSummaryRecord[] = parsed.segments.map((segment, order) => ({
          id: crypto.randomUUID(),
          saveId: this.saveId,
          ...source,
          gameTimeRange: storyTurnGameTimeRange(turn),
          ...(segment.characters ? { characters: segment.characters } : {}),
          ...(segment.locations ? { locations: segment.locations } : {}),
          ...(segment.topics ? { topics: segment.topics } : {}),
          order,
          content: segment.content,
          ...(segment.eventName ? { eventName: segment.eventName } : {}),
          createdAt,
        }));
        await this.embedStoryMemoryRecords(records, []);
        // 迟到守卫：等待期间切档 / 回退掉了这个回合，就不再写回
        if (!isCurrent()) continue;
        const { commitStoryTurnMemory } = await import('@engine/persistence/database');
        // 按回合整体替换摘要，不猜测新片段与旧归档之间的覆盖映射
        const committed = await commitStoryTurnMemory(
          this.saveId,
          turn.key,
          records,
          [], // 新片段 id 不猜测旧归档覆盖映射；持久化层保留失效归档诊断。
          { isCurrent },
        );
        if (committed) done.push(turn.key);
      } catch (err) {
        if (isAbortError(err) || signal?.aborted) return;
        console.warn('[GamePipeline] Story v2 摘要补建失败:', err);
        failed.push(turn.key);
      }
    }
    this.recordStoryContextDebug({ backfill: { turnKeys: done, failedTurnKeys: failed } });
    if (done.length > 0) console.info('[GamePipeline] Story v2 已补建摘要的回合:', done);
    if (failed.length > 0) this.notify(storyContextBackfillFailedMessage(failed.length), 'warning');
  }

  private isStoryV2ActiveForSave(): boolean {
    if (this.runMode === 'v2') return true;
    return (
      isStoryContextV2Save(this.game.activeSave) &&
      this.settings.settings.storyContextV2Enabled === true
    );
  }

  private isForegroundTurnActive(): boolean {
    return this.abortController !== null || this.game.isGenerating;
  }

  private notifyForegroundIdle(): void {
    if (this.foregroundIdleResolvers.length === 0) return;
    const resolvers = this.foregroundIdleResolvers.splice(0);
    for (const resolve of resolvers) resolve();
  }

  private waitForForegroundTurnIdle(signal: AbortSignal): Promise<void> {
    if (!this.isForegroundTurnActive() || signal.aborted || this.disposed) {
      return Promise.resolve();
    }
    return new Promise<void>((resolve) => {
      const onDone = () => {
        signal.removeEventListener('abort', onAbort);
        resolve();
      };
      const onAbort = () => {
        const idx = this.foregroundIdleResolvers.indexOf(onDone);
        if (idx >= 0) this.foregroundIdleResolvers.splice(idx, 1);
        resolve();
      };
      signal.addEventListener('abort', onAbort, { once: true });
      this.foregroundIdleResolvers.push(onDone);
    });
  }

  private publishArchiveRefinementState(state: StoryArchiveRefinementState): void {
    if (this.disposed || !this.ownsActiveSave) return;
    if (
      activeBackgroundRefiners.get(this.saveId) &&
      activeBackgroundRefiners.get(this.saveId) !== this
    ) {
      return;
    }
    const cur = this.game.archiveRefinement;
    if (
      cur &&
      cur.status === 'idle' &&
      state.status === 'idle' &&
      !cur.embeddingError &&
      !state.embeddingError
    ) {
      return;
    }
    if (
      cur &&
      cur.status === state.status &&
      cur.completed === state.completed &&
      cur.total === state.total &&
      cur.current === state.current &&
      cur.failedCount === state.failedCount &&
      cur.activeEventName === state.activeEventName &&
      cur.lastError === state.lastError &&
      cur.embeddingError === state.embeddingError &&
      (cur.saveId ?? null) === (state.saveId ?? null)
    ) {
      return;
    }
    this.game.setArchiveRefinementState?.(state);
  }

  private stopBackgroundArchiveRefinement(): void {
    this.bgArchiveRescanRequested = false;
    this.bgArchiveBackfillPending = false;
    this.bgArchiveAbortController?.abort();
    this.bgArchiveAbortController = null;
    if (activeBackgroundRefiners.get(this.saveId) === this) {
      activeBackgroundRefiners.delete(this.saveId);
    }
    if (
      this.game.archiveRefinement?.status !== 'idle' ||
      this.game.archiveRefinement?.embeddingError
    ) {
      this.game.clearArchiveRefinementState?.(this.saveId);
    }
  }

  /**
   * 仅当持久化库里确实存在未完成归档细化任务或缺失摘要回合时才调度后台工作，
   * 避免无待办回合在结束后空转异步任务或触发无关状态写入。
   */
  private async scheduleBackgroundMemoryFollowup(): Promise<void> {
    if (this.disposed || !this.ownsActiveSave || !this.isStoryV2ActiveForSave()) return;
    try {
      const { getStoryArchiveRetries, getStoryTurnSummaries } =
        await import('@engine/persistence/database');
      const [retries, segments] = await Promise.all([
        getStoryArchiveRetries(this.saveId),
        getStoryTurnSummaries(this.saveId),
      ]);
      const hasPendingRetries = retries.some((retry) => !retry.invalidatedReason);
      const pendingSourceKeys = new Set(
        retries
          .filter((retry) => !retry.invalidatedReason && retry.summaries?.length)
          .map((retry) => retry.sourceTurnKey),
      );
      const hasMissingSummaries =
        findStoryTurnsMissingSummary(this.game.messages, segments).filter(
          (turn) => !pendingSourceKeys.has(turn.key),
        ).length > 0;
      if (hasPendingRetries || hasMissingSummaries) {
        this.scheduleBackgroundArchiveRefinement({
          resetFailed: true,
          includeBackfill: hasMissingSummaries,
        });
      }
    } catch {
      /* ignore */
    }
  }

  /**
   * 后台归档细化入口（CTX-03）：
   * - 同一实例串行执行并去重（绝不并发发多条详情请求）；
   * - 前台回合进行中时自动让路，待前台解锁输入后再启动下一条；
   * - 永不阻塞调用方返回，也不依赖旧回合的临时运行令牌。
   */
  scheduleBackgroundArchiveRefinement(
    options: { resetFailed?: boolean; includeBackfill?: boolean } = {},
  ): void {
    if (this.disposed || !this.ownsActiveSave || !this.isStoryV2ActiveForSave()) return;
    const prevOwner = activeBackgroundRefiners.get(this.saveId);
    if (prevOwner && prevOwner !== this) {
      prevOwner.stopBackgroundArchiveRefinement();
    }
    activeBackgroundRefiners.set(this.saveId, this);
    if (options.resetFailed) this.bgArchiveFailedRetryIds.clear();
    if (options.includeBackfill) this.bgArchiveBackfillPending = true;
    if (this.bgArchiveWorkerPromise) {
      this.bgArchiveRescanRequested = true;
      return;
    }
    const controller = new AbortController();
    this.bgArchiveAbortController = controller;
    const worker = this.runBackgroundArchiveWorker(controller.signal).finally(() => {
      if (this.bgArchiveWorkerPromise === worker) this.bgArchiveWorkerPromise = null;
      if (this.bgArchiveAbortController === controller) this.bgArchiveAbortController = null;
      if (
        this.bgArchiveRescanRequested &&
        !this.disposed &&
        this.ownsActiveSave &&
        activeBackgroundRefiners.get(this.saveId) === this
      ) {
        this.bgArchiveRescanRequested = false;
        this.scheduleBackgroundArchiveRefinement();
      } else if (
        !this.bgArchiveWorkerPromise &&
        activeBackgroundRefiners.get(this.saveId) === this
      ) {
        activeBackgroundRefiners.delete(this.saveId);
      }
    });
    this.bgArchiveWorkerPromise = worker;
  }

  /** 重载 / 进档 / 切回存档时恢复未完成的后台归档细化任务。 */
  async recoverPendingArchiveRefinements(): Promise<void> {
    if (this.disposed || !this.ownsActiveSave || !this.isStoryV2ActiveForSave()) return;
    this.scheduleBackgroundArchiveRefinement({ resetFailed: true });
  }

  /** 玩家在 UI 点击「重试」：清空本轮失败跳过标记并重新串行处理未完成归档。 */
  async retryBackgroundArchiveRefinements(): Promise<void> {
    if (this.disposed || !this.ownsActiveSave || !this.isStoryV2ActiveForSave()) return;
    this.scheduleBackgroundArchiveRefinement({ resetFailed: true });
  }

  /** 回退或快照恢复后：中止旧分支的在飞细化任务，并按当前分支重新同步剩余待细化任务。 */
  handleTimelineRestore(): void {
    this.stopBackgroundArchiveRefinement();
    this.bgArchiveFailedRetryIds.clear();
    if (!this.disposed && this.ownsActiveSave && this.isStoryV2ActiveForSave()) {
      this.scheduleBackgroundArchiveRefinement({ resetFailed: true });
    }
  }

  /** 等待当前已调度的后台归档细化队列排空（供测试与诊断验证）。 */
  async waitForBackgroundArchiveRefinement(): Promise<void> {
    while (this.bgArchiveWorkerPromise) {
      await this.bgArchiveWorkerPromise;
    }
  }

  private async runBackgroundArchiveWorker(signal: AbortSignal): Promise<void> {
    const shouldRunBackfill = this.bgArchiveBackfillPending;
    this.bgArchiveBackfillPending = false;
    // 先让出当前同步/微任务切片，确保前台解锁输入与渲染优先。
    await Promise.resolve();
    if (signal.aborted || this.disposed || !this.ownsActiveSave) return;
    if (this.isForegroundTurnActive()) {
      await this.waitForForegroundTurnIdle(signal);
      if (signal.aborted || this.disposed || !this.ownsActiveSave) return;
    }

    let lastEmbeddingError: string | undefined;
    try {
      const db = await import('@engine/persistence/database');
      if (typeof db.splitLegacyStoryArchiveRetries === 'function') {
        await db.splitLegacyStoryArchiveRetries(this.saveId);
      }
      if (signal.aborted || this.disposed || !this.ownsActiveSave) return;

      const [rawRetries, dbMessages, dbSegments, dbArchives] = await Promise.all([
        db.getStoryArchiveRetries(this.saveId),
        typeof db.getMessages === 'function' ? db.getMessages(this.saveId) : Promise.resolve([]),
        db.getStoryTurnSummaries(this.saveId),
        db.getStoryArchives(this.saveId),
      ]);
      if (signal.aborted || this.disposed || !this.ownsActiveSave) return;

      const activeRetries = dedupeStoryArchiveRetries(
        (rawRetries as StoryArchiveRetryRecordWithMeta[]).filter(
          (retry) => !retry.invalidatedReason,
        ),
      );
      if (activeRetries.length === 0) {
        const preservedEmbedError =
          this.game.archiveRefinement?.saveId === this.saveId
            ? this.game.archiveRefinement.embeddingError
            : undefined;
        this.publishArchiveRefinementState({
          ...createIdleArchiveRefinementState(this.saveId),
          ...(preservedEmbedError ? { embeddingError: preservedEmbedError } : {}),
        });
        if (shouldRunBackfill) {
          await this.backfillMissingStorySummaries(signal);
        }
        return;
      }

      const branchTurns = collectCompleteStoryTurns(dbMessages);
      const dbArchiveById = new Map(dbArchives.map((archive) => [archive.id, archive]));
      const queue: StoryArchiveRetryRecordWithMeta[] = [];
      const failedSkipped: StoryArchiveRetryRecordWithMeta[] = [];
      let hasStale = false;

      for (const retry of activeRetries) {
        const validOnBranch =
          storyMemorySourcesMatch([retry, ...retry.coveredSources], branchTurns) &&
          storyArchiveCoverageMatches(retry, [...dbSegments, ...(retry.summaries ?? [])]);
        if (!validOnBranch) {
          hasStale = true;
          continue;
        }
        const alreadyRefined =
          retry.archives.length > 0 &&
          retry.archives.every((draftArchive) => {
            const stored = dbArchiveById.get(draftArchive.id);
            return (
              !!stored &&
              !stored.invalidatedReason &&
              stored.detailSource === 'source-text' &&
              stored.sourceFingerprint === draftArchive.sourceFingerprint
            );
          });
        if (alreadyRefined) {
          const existingArchives = retry.archives.map((a) => dbArchiveById.get(a.id)!);
          await db
            .commitStoryArchiveRetry(this.saveId, retry.id, existingArchives, {
              isCurrent: () => !this.disposed && !signal.aborted && this.ownsActiveSave,
            })
            .catch(() => false);
          continue;
        }
        if (this.bgArchiveFailedRetryIds.has(retry.id)) {
          failedSkipped.push(retry);
          continue;
        }
        queue.push(retry);
      }

      if (hasStale && typeof db.pruneStoryContextOrphans === 'function') {
        await db.pruneStoryContextOrphans(this.saveId).catch(() => 0);
      }

      if (queue.length === 0) {
        if (failedSkipped.length > 0) {
          this.publishArchiveRefinementState({
            saveId: this.saveId,
            status: 'failed',
            completed: 0,
            total: failedSkipped.length,
            current: failedSkipped.length,
            failedCount: failedSkipped.length,
            ...(failedSkipped[0]?.lastError ? { lastError: failedSkipped[0].lastError } : {}),
          });
        } else {
          const preservedEmbedError =
            this.game.archiveRefinement?.saveId === this.saveId
              ? this.game.archiveRefinement.embeddingError
              : undefined;
          this.publishArchiveRefinementState({
            ...createIdleArchiveRefinementState(this.saveId),
            ...(preservedEmbedError ? { embeddingError: preservedEmbedError } : {}),
          });
        }
        if (shouldRunBackfill && !signal.aborted && !this.disposed && this.ownsActiveSave) {
          await this.backfillMissingStorySummaries(signal);
        }
        return;
      }

      queue.sort(
        (a, b) =>
          a.createdAt - b.createdAt ||
          (a.archives[0]?.sequence ?? 0) - (b.archives[0]?.sequence ?? 0) ||
          a.id.localeCompare(b.id),
      );

      const total = queue.length;
      let completed = 0;
      let lastError: string | undefined = failedSkipped[0]?.lastError;

      for (const retry of queue) {
        if (signal.aborted || this.disposed || !this.ownsActiveSave) return;
        // 前台请求优先：新回合开始时让出调度，待其解锁输入再继续下一条归档
        if (this.isForegroundTurnActive()) {
          this.publishArchiveRefinementState({
            saveId: this.saveId,
            status: 'paused',
            completed,
            total,
            current: Math.min(completed + 1, total),
            activeEventName: retry.archives[0]?.eventName,
            failedCount: this.bgArchiveFailedRetryIds.size,
            ...(lastError ? { lastError } : {}),
            ...(lastEmbeddingError ? { embeddingError: lastEmbeddingError } : {}),
          });
          await this.waitForForegroundTurnIdle(signal);
          if (signal.aborted || this.disposed || !this.ownsActiveSave) return;
        }
        if (this.bgArchiveInFlightRetryIds.has(retry.id)) continue;
        this.bgArchiveInFlightRetryIds.add(retry.id);

        try {
          this.publishArchiveRefinementState({
            saveId: this.saveId,
            status: 'running',
            completed,
            total,
            current: Math.min(completed + 1, total),
            activeEventName: retry.archives[0]?.eventName,
            failedCount: this.bgArchiveFailedRetryIds.size,
            ...(lastError ? { lastError } : {}),
            ...(lastEmbeddingError ? { embeddingError: lastEmbeddingError } : {}),
          });

          const [freshMessages, freshSegments] = await Promise.all([
            typeof db.getMessages === 'function'
              ? db.getMessages(this.saveId)
              : Promise.resolve([]),
            db.getStoryTurnSummaries(this.saveId),
          ]);
          if (signal.aborted || this.disposed || !this.ownsActiveSave) return;

          const freshTurns = collectCompleteStoryTurns(freshMessages);
          const stillValid =
            storyMemorySourcesMatch([retry, ...retry.coveredSources], freshTurns) &&
            storyArchiveCoverageMatches(retry, [...freshSegments, ...(retry.summaries ?? [])]);
          if (!stillValid) {
            if (typeof db.pruneStoryContextOrphans === 'function') {
              await db.pruneStoryContextOrphans(this.saveId).catch(() => 0);
            }
            completed++;
            continue;
          }

          const archives: StoryArchiveRecordWithMeta[] = JSON.parse(JSON.stringify(retry.archives));
          const detailOutcome = await this.refineArchiveDetailsFromSource(
            archives,
            retry.summaries ?? [],
            freshSegments,
            freshTurns,
            signal,
          );
          if (signal.aborted || this.disposed || !this.ownsActiveSave) return;

          if (!detailOutcome.ok) {
            lastError = detailOutcome.error;
            this.bgArchiveFailedRetryIds.add(retry.id);
            if (typeof db.recordStoryArchiveRetryFailure === 'function') {
              await db
                .recordStoryArchiveRetryFailure(this.saveId, retry.id, detailOutcome.error)
                .catch(() => false);
            }
            continue;
          }

          const embedErrors = await this.reembedRefinedArchives(archives, signal);
          if (signal.aborted || this.disposed || !this.ownsActiveSave) return;
          if (embedErrors.length > 0) lastEmbeddingError = embedErrors[0];

          // 写回前由数据库写锁重新核验 saveId、当前分支、来源消息与覆盖摘要指纹；
          // 不拿旧回合的临时运行令牌否决仍然有效的持久化任务。
          const committed = await db.commitStoryArchiveRetry(this.saveId, retry.id, archives, {
            isCurrent: () => !this.disposed && !signal.aborted && this.ownsActiveSave,
          });
          if (committed) {
            completed++;
            this.bgArchiveFailedRetryIds.delete(retry.id);
            this.game.markArchiveRefinementCommitted?.(this.saveId);
            console.info(
              '[GamePipeline] 后台归档详情已完善:',
              archives.map((a) => a.eventName).join('、'),
            );
          } else {
            // 写回期间分支已回退或同回合改写：丢弃过期输出并清理孤儿记录
            if (typeof db.pruneStoryContextOrphans === 'function') {
              await db.pruneStoryContextOrphans(this.saveId).catch(() => 0);
            }
            completed++;
          }
        } catch (err) {
          if (isAbortError(err) || signal.aborted || this.disposed) return;
          const reason = sanitizeFailureDetail(err) ?? '后台归档完善失败';
          lastError = reason;
          this.bgArchiveFailedRetryIds.add(retry.id);
          if (typeof db.recordStoryArchiveRetryFailure === 'function') {
            await db
              .recordStoryArchiveRetryFailure(this.saveId, retry.id, reason)
              .catch(() => false);
          }
          console.warn('[GamePipeline] 后台归档细化单条失败，保留草稿待重试:', err);
        } finally {
          this.bgArchiveInFlightRetryIds.delete(retry.id);
        }
      }

      if (signal.aborted || this.disposed || !this.ownsActiveSave) return;

      const remaining = (
        (await db.getStoryArchiveRetries(this.saveId)) as StoryArchiveRetryRecordWithMeta[]
      ).filter((retry) => !retry.invalidatedReason);
      const newlyQueued = remaining.filter((retry) => !this.bgArchiveFailedRetryIds.has(retry.id));
      if (newlyQueued.length > 0) {
        this.bgArchiveRescanRequested = true;
        return;
      }

      if (remaining.length > 0) {
        this.publishArchiveRefinementState({
          saveId: this.saveId,
          status: 'failed',
          completed,
          total,
          current: total,
          failedCount: remaining.length,
          ...(lastError || remaining[0]?.lastError
            ? { lastError: lastError ?? remaining[0]?.lastError }
            : {}),
          ...(lastEmbeddingError ? { embeddingError: lastEmbeddingError } : {}),
        });
      } else {
        this.publishArchiveRefinementState({
          ...createIdleArchiveRefinementState(this.saveId),
          ...(lastEmbeddingError ? { embeddingError: lastEmbeddingError } : {}),
        });
      }
      if (shouldRunBackfill && !signal.aborted && !this.disposed && this.ownsActiveSave) {
        await this.backfillMissingStorySummaries(signal);
      }
    } catch (err) {
      if (isAbortError(err) || signal.aborted || this.disposed) return;
      const reason = sanitizeFailureDetail(err) ?? '后台归档调度失败';
      console.warn('[GamePipeline] 后台归档细化调度失败:', err);
      this.publishArchiveRefinementState({
        saveId: this.saveId,
        status: 'failed',
        completed: 0,
        total: 1,
        current: 1,
        failedCount: 1,
        lastError: reason,
        ...(lastEmbeddingError ? { embeddingError: lastEmbeddingError } : {}),
      });
    }
  }

  /** 每回合结束后至多补建的缺摘要回合数（控制额外调用；剩下的留给之后的回合） */
  private static readonly STORY_BACKFILL_PER_TURN = 2;

  /**
   * Story v2：在后台按事件原文重写归档的详细记录（计划 D29 / §8.2 第 3 步）。
   * 仅使用传入的后台 signal 与当前数据库分支 turns，绝不绑定旧回合的临时控制器。
   */
  private async refineArchiveDetailsFromSource(
    archives: StoryArchiveRecordWithMeta[],
    turnSegments: readonly StoryTurnSummaryRecord[],
    previousSegments: readonly StoryTurnSummaryRecord[],
    turns: readonly StoryTurn[],
    signal: AbortSignal,
  ): Promise<{ ok: true } | { ok: false; error: string }> {
    const endpoint = this.getEndpointForAgent('memory_summary');
    if (!endpoint) {
      return { ok: false, error: '未配置记忆摘要模型端点' };
    }
    const cfg = this.chainData?.agentConfigs.find((c) => c.agentId === 'memory_summary');
    const resolvedLlm = cfg
      ? {
          model: cfg.model || endpoint.defaultModel,
          temperature: cfg.temperature,
          maxTokens: cfg.maxTokens,
        }
      : (() => {
          const llm = resolveAgentLlmParams(
            this.settings.settings,
            'memory_summary',
            this.chainData?.agentDefaults ?? {},
            endpoint.defaultParameters,
          );
          return {
            model: endpoint.defaultModel,
            temperature: llm.temperature,
            maxTokens: llm.maxTokens,
          };
        })();
    const client = this.getClientFactory(undefined)('memory_summary', endpoint, this.saveId);
    const segments = [...previousSegments, ...turnSegments];
    for (const archive of archives) {
      if (signal.aborted || this.disposed) return { ok: false, error: '已中止' };
      const sourceTurns = collectArchiveSourceTurns(turns, archive, segments);
      if (sourceTurns.length === 0) {
        return { ok: false, error: `归档「${archive.eventName}」缺少有效来源原文` };
      }
      try {
        const result = await client.chat(
          {
            messages: buildStoryArchiveDetailMessages({
              archive,
              turns: sourceTurns,
            }),
            model: resolvedLlm.model || endpoint.defaultModel,
            temperature: resolvedLlm.temperature,
            maxTokens: resolvedLlm.maxTokens,
          },
          signal,
        );
        if (signal.aborted || this.disposed) return { ok: false, error: '已中止' };
        const detail = result?.error ? null : parseStoryArchiveDetail(result?.rawResponse ?? '');
        if (detail) {
          archive.detail = detail;
          archive.detailSource = 'source-text';
        } else {
          const reason = sanitizeFailureDetail(result?.error) ?? '归档详情输出无法解析';
          console.warn(
            `[GamePipeline] 归档「${archive.eventName}」详细记录原文生成失败，保留简要版本:`,
            result?.error ?? '输出无法解析',
          );
          return { ok: false, error: reason };
        }
      } catch (err) {
        if (isAbortError(err) || signal.aborted || this.disposed) throw err;
        const reason = sanitizeFailureDetail(err) ?? '归档详情请求失败';
        console.warn(`[GamePipeline] 归档「${archive.eventName}」详细记录原文生成失败:`, err);
        return { ok: false, error: reason };
      }
    }
    return { ok: true };
  }

  /**
   * 后台细化后重新计算归档向量：
   * - 成功：与详情原子成对写回；
   * - 失败：显式清除旧向量（embedding / embeddingMeta）并记录失败原因（embeddingError）；
   * - 未配置 Embedding 源：清除可能残留的陈旧向量。
   */
  private async reembedRefinedArchives(
    archives: StoryArchiveRecordWithMeta[],
    signal: AbortSignal,
  ): Promise<string[]> {
    const endpoint = this.buildEmbeddingEndpoint();
    if (!endpoint) {
      for (const archive of archives) {
        delete archive.embedding;
        delete archive.embeddingMeta;
        delete archive.embeddingError;
      }
      return [];
    }
    const { computeEmbeddingWithMeta } = await import('@engine/memory/memory-store');
    const errors: string[] = [];
    for (const archive of archives) {
      if (signal.aborted || this.disposed) break;
      try {
        const { embedding, meta } = await computeEmbeddingWithMeta(
          storyArchiveEmbeddingText(archive),
          endpoint,
          undefined,
          signal,
          (trace: EmbeddingRequestTrace) => this.recordEmbeddingRequest(trace, endpoint),
        );
        archive.embedding = embedding;
        archive.embeddingMeta = meta;
        delete archive.embeddingError;
      } catch (err) {
        if (isAbortError(err) || signal.aborted || this.disposed) throw err;
        const reason = sanitizeFailureDetail(err) ?? '归档向量生成失败';
        delete archive.embedding;
        delete archive.embeddingMeta;
        archive.embeddingError = reason;
        errors.push(reason);
        logEngine(
          'warn',
          'memory.archive_embedding_failed',
          `归档「${archive.eventName}」向量生成失败，已清除旧向量`,
          () => ({ archiveId: archive.id, eventName: archive.eventName, reason }),
          { agentId: 'memory_embedding' },
        );
        console.warn(
          `[GamePipeline] Story v2 归档「${archive.eventName}」向量化失败，已清除旧向量:`,
          err,
        );
      }
    }
    return errors;
  }

  /**
   * Story v2：给本回合的摘要片段与归档计算召回用向量（计划 §9.1 沿用既有 Embedding 机制）。
   *
   * 与旧记忆同一口径：配置了 Embedding 源就算，没配置就不算；单条失败只让那一条不带向量
   * （向量与元数据原子成对，`computeEmbeddingWithMeta` 已做入径校验），不阻塞落库。
   * 不对已有记录补算（计划：不自动全库重嵌入）。就地改写传入的记录。
   *
   * @returns 是否真的发出过请求（调用方据此决定要不要做迟到守卫）
   */
  private async embedStoryMemoryRecords(
    segments: StoryTurnSummaryRecord[],
    archives: StoryArchiveRecord[],
  ): Promise<boolean> {
    const endpoint = this.buildEmbeddingEndpoint();
    if (!endpoint || segments.length + archives.length === 0) return false;
    const { computeEmbeddingWithMeta } = await import('@engine/memory/memory-store');
    const jobs: Array<{ text: string; target: StoryTurnSummaryRecord | StoryArchiveRecord }> = [
      ...segments.map((s) => ({ text: storySegmentEmbeddingText(s), target: s })),
      ...archives.map((a) => ({ text: storyArchiveEmbeddingText(a), target: a })),
    ];
    for (const job of jobs) {
      try {
        const { embedding, meta } = await computeEmbeddingWithMeta(
          job.text,
          endpoint,
          undefined,
          this.abortController?.signal,
          (trace: EmbeddingRequestTrace) => this.recordEmbeddingRequest(trace, endpoint),
        );
        job.target.embedding = embedding;
        job.target.embeddingMeta = meta;
      } catch (err) {
        delete job.target.embedding;
        delete job.target.embeddingMeta;
        console.warn('[GamePipeline] Story v2 记忆向量化失败（不带向量落库）:', err);
      }
    }
    return true;
  }

  /** 解析 memory_summary 输出并持久化到 IndexedDB
   *  Q-03：收回引擎 —— 解析/校验/id 生成/embedding 全走 memory-summarizer.summarizeAndSave，
   *  本方法只负责喂入 Agent 输出与 embedding 端点。门槛统一 MEMORY_MIN_CHARS（100 字）。 */
  private async persistMemorySummary(result: AgentResult, debugTurnId?: string) {
    try {
      const summarizer = await import('@engine/memory/memory-summarizer');
      const { summarizeAndSave } = summarizer;
      let raw = result.rawResponse || '';
      // CTX-01：旧模式记忆摘要在交付结算失败时注入待核冲突约束，防止记成已交付事实
      if (this.turnDeliverySettlement?.hasFailures) {
        const parsed = summarizer.parseMemorySummaryOutput(raw);
        if (parsed) {
          raw = JSON.stringify({
            ...parsed,
            content: constrainLegacyMemoryByDeliverySettlement(
              parsed.content,
              this.turnDeliverySettlement,
            ),
          });
        } else {
          raw = constrainLegacyMemoryByDeliverySettlement(raw, this.turnDeliverySettlement);
        }
      }

      // 从设置构建 embedding 端点（embeddingEndpointId 指向 API 池，model 覆盖默认）
      const embeddingEndpoint = this.buildEmbeddingEndpoint();

      const memory = await summarizeAndSave({
        saveId: this.saveId,
        agentRawOutput: raw,
        embeddingEndpoint,
        onEmbeddingRequest: embeddingEndpoint
          ? (trace: EmbeddingRequestTrace) =>
              this.recordEmbeddingRequest(trace, embeddingEndpoint, debugTurnId)
          : undefined,
      });

      // 更新本地 recentMemories 供下一轮召回
      if (memory && this.ownsActiveSave) {
        this.game.recentMemories = [...(this.game.recentMemories || []), memory];
        console.log(
          `[GamePipeline] memory_summary 落库成功: ${memory.id} importance=${memory.importance} keywords=${memory.keywords.join(',')}`,
        );
      }
    } catch (e) {
      console.error('[GamePipeline] memory_summary 解析/存储失败:', e);
    }
  }

  private recordEmbeddingRequest(
    trace: EmbeddingRequestTrace,
    endpoint: Pick<ApiEndpoint, 'id' | 'name' | 'baseUrl' | 'defaultModel'>,
    debugTurnId?: string,
  ): void {
    const turnId = debugTurnId ?? this.activeRunId;
    if (!turnId) return;
    const invocation = this.nextDebugInvocation('memory_embedding', turnId);
    const duration = trace.completedAt - trace.startedAt;
    logAgentResult({
      agentId: 'memory_embedding',
      invocationId: invocation.invocationId,
      duration,
      result: {
        tokensUsed: trace.totalTokens ?? 0,
        promptTokens: trace.promptTokens,
        completionTokens: 0,
        error: trace.error,
      },
    });
    this.game.addAgentLogEntry(
      buildDebugEntry({
        invocationId: invocation.invocationId,
        turnId,
        agentId: 'memory_embedding',
        label: invocation.ordinal > 1 ? `记忆向量化 #${invocation.ordinal}` : '记忆向量化',
        endpoint,
        model: trace.model,
        messages: [{ role: 'user', content: trace.input }],
        result: {
          rawResponse: trace.responseSummary ?? '',
          error: trace.error,
          tokensUsed: trace.totalTokens ?? 0,
          cacheHit: false,
          cacheMissTokens: trace.promptTokens,
          promptTokens: trace.promptTokens,
          completionTokens: 0,
          duration,
          providerRounds: [
            {
              round: 1,
              tokensUsed: trace.totalTokens ?? 0,
              cacheHit: false,
              cacheMissTokens: trace.promptTokens,
              promptTokens: trace.promptTokens,
              completionTokens: 0,
              duration,
              error: trace.error,
            },
          ],
        },
        startedAt: trace.startedAt,
        completedAt: trace.completedAt,
      }),
    );
  }

  /** 从设置构建 embedding 端点（Q-03 embedding 接线）。
   *  embeddingEndpointId → API 池对应 endpoint；embeddingModel 覆盖 defaultModel。
   *  未配置 embedding endpoint → 返回 undefined（summarizeAndSave 不计算向量，退化为重要度排序）。 */
  private buildEmbeddingEndpoint():
    | Pick<
        ApiEndpoint,
        | 'id'
        | 'name'
        | 'baseUrl'
        | 'apiKey'
        | 'defaultModel'
        | 'bodyOverrides'
        | 'bodyOmitPaths'
        | 'headerOverrides'
        | 'transportMode'
        | 'revision'
      >
    | undefined {
    return this.buildRetrievalEndpoint('embedding');
  }

  private buildRetrievalEndpoint(kind: 'embedding' | 'reranker'): ApiEndpoint | undefined {
    const s = this.settings.settings;
    const endpointId =
      kind === 'embedding' ? s.embeddingSourceId || s.embeddingEndpointId : s.rerankerSourceId;
    if (!endpointId) return undefined;
    const entry = (s.apiPool ?? []).find(
      (candidate) => candidate.id === endpointId && (candidate.kind ?? candidate.apiType) === kind,
    );
    if (!entry) return undefined;
    return {
      id: entry.id,
      name: entry.name,
      provider: kind,
      kind,
      protocol: kind === 'embedding' ? 'openai-embeddings' : 'openai-rerank',
      baseUrl: entry.baseUrl,
      apiKey: entry.apiKey,
      defaultModel: kind === 'embedding' && s.embeddingModel ? s.embeddingModel : entry.model,
      models: entry.models ?? [],
      timeout: entry.timeoutMs ?? 60_000,
      timeoutMs: entry.timeoutMs ?? 60_000,
      bodyOverrides: entry.bodyOverrides ?? {},
      bodyOmitPaths: entry.bodyOmitPaths ?? [],
      headerOverrides: entry.headerOverrides ?? {},
      transportMode: coerceTransportMode(entry.transportMode),
      revision: entry.revision,
    };
  }

  /**
   * 🆕 combat_trigger 检出 → **只弹就绪面板**（F2，2026-08-10）。
   *  就绪内容 = marker 快照（参战方/战斗类型/环境/起因），经 `setCombatReady`
   *  投进 store（combatReady 置位 → isInCombat=true → CombatPanel 显示就绪分支）。
   *  玩家点「开始战斗」→ store.startCombat → 占位句柄的 start → startCombatSession 真开打。
   *  返回 null（orchestrator 不消费返回值；就绪期不 enterCombat / 不主持对战）。 */
  private async handleCombatTrigger(
    marker: CombatTriggerMarker,
    storyOutput: string,
  ): Promise<CombatSummaryResult | null> {
    const endpoint = this.getEndpointForAgent('combat');
    if (!endpoint) {
      console.warn('[GamePipeline] combat 跳过: 未配置 API endpoint');
      return null;
    }
    // 存档 marker（startCombatSession / 重开战斗 restart 回调复用）
    this._lastCombatMarker = marker;

    // marker 快照 → combat_ready（名字名单拆成数组；空名单字段缺席）
    const splitNames = (s: string | undefined): string[] | undefined => {
      if (!s) return undefined;
      const names = s
        .split(/[,，]/)
        .map((x) => x.trim())
        .filter(Boolean);
      return names.length > 0 ? names : undefined;
    };
    this.game.setCombatReady({
      combatType: marker.combatType,
      environment: marker.environment,
      allies: splitNames(marker.allies),
      enemies: splitNames(marker.enemies),
      bodyText: marker.bodyText,
      brief:
        [marker.combatType ?? '', marker.environment ?? '', marker.bodyText ?? '']
          .filter(Boolean)
          .join('｜') || undefined,
    });
    // 就绪期占位句柄：只有 start（store.startCombat 点「开始」才触发真开打）。
    // startCombatSession 里会 setCombatCoordinator 替换成完整句柄（submit/abandon/restart）。
    this.game.setCombatCoordinator({
      start: async () => {
        await this.startCombatSession(storyOutput);
      },
    });
    return null;
  }

  /**
   * 🆕 沙盒战斗（Phase 2 / C2）：就绪面板点「开始」后的真开打。
   *
   * 建 CombatState（参战角色 → origin:'save' 单位）→ 注入战斗协议正文 → 单一 DM Agent
   * 依协议主持（工具维护唯一权威状态），我方单位轮次停下等玩家；终局写回 + 摘要回注。
   * 刷新续战见 resumeCombatSandbox。
   */
  private async startCombatSession(storyOutput: string): Promise<CombatSummaryResult | null> {
    const marker = this._lastCombatMarker;
    if (!marker) {
      console.warn('[GamePipeline] startCombatSession 跳过: 无已存档 combat marker');
      this.game.exitCombat();
      return null;
    }
    const endpoint = this.getEndpointForAgent('combat');
    if (!endpoint) {
      console.warn('[GamePipeline] combat 跳过: 未配置 API endpoint');
      this.game.exitCombat();
      return null;
    }
    if (!this.game.characters.some((c) => c.type === 'player')) {
      this.game.exitCombat();
      return null;
    }

    let combatRunId: string | null = null;
    let combatRunOutcome: 'completed' | 'failed' | 'cancelled' = 'failed';
    let combatRunMessage: string | undefined;
    let combatLogScope: EngineLogScope | null = null;
    try {
      this.game.enterCombat();

      const roster = buildCombatRosterFromMarker(marker, this.game.characters);
      if (!roster) {
        this.game.exitCombat();
        return null;
      }

      const state = createCombatState({
        combatants: roster.combatants,
        meta: {
          combatType: (marker.combatType ?? '标准') as CombatType,
          environment: marker.environment ?? '',
        },
      });
      // 🔴 行动顺序由 Code 在开战时掷好并**独占**（DM 不再掷先攻/写 actionOrder）：
      //    此前 DM 掷出的顺序与 Code 的默认顺序打架，弱模型会卡在两者之间空转。
      GamePipeline.rollCombatOrder(state);
      const protocolText = await loadCombatProtocolText().catch(() => '');

      const sourceMessageId = [...this.game.messages]
        .reverse()
        .find((message) => message.role === 'user')?.id;
      combatRunId = this.game.startAgentActivityRun(sourceMessageId, true);
      this.game.startAgentLogTurn({
        id: combatRunId,
        saveId: this.saveId,
        turn: this.game.activeSave?.metadata?.totalTurns ?? 0,
        sourceMessageId,
      });
      // 独立 run：不传 layerKey，归入当前层（触发战斗的那条输入所在的层）
      combatLogScope = beginLogScope({
        saveId: this.saveId,
        turnId: combatRunId,
        turn: this.game.activeSave?.metadata?.totalTurns ?? 0,
      });
      this.game.updateAgentStatus('combat', combatRunId);

      const client = this.getClientFactory(combatRunId)(
        'combat',
        endpoint,
        this.saveId,
      ) as CombatSandboxClient;

      await this.beginCombatSandboxSession({
        marker,
        state,
        transcript: [],
        protocolText,
        client,
        combatRunId,
        openingInput: GamePipeline.buildCombatOpeningInput(marker, storyOutput, roster.rosterText),
      });

      const summary = await this.driveCombatSandbox();
      if (summary) {
        combatRunOutcome = 'completed';
        return summary;
      }
      combatRunOutcome = 'cancelled';
      combatRunMessage = '战斗已放弃。';
      return null;
    } catch (err) {
      if (isAbortError(err)) {
        combatRunOutcome = 'cancelled';
        combatRunMessage = '战斗已取消。';
        this.game.exitCombat();
        console.log('[GamePipeline] combat 已取消（离开游戏页 / 停止生成）');
        return null;
      }
      combatRunOutcome = 'failed';
      combatRunMessage = err instanceof Error ? err.message : String(err);
      this.game.exitCombat();
      console.error('[GamePipeline] combat 失败:', err);
      return null;
    } finally {
      this._combatSandbox = null;
      if (combatRunId) {
        this.game.finishAgentActivityRun(combatRunId, combatRunOutcome, combatRunMessage);
        this.game.finishAgentLogTurn(combatRunId, combatRunOutcome);
        combatLogScope?.end(combatRunOutcome);
        const debugPrefix = combatRunId + String.fromCharCode(0);
        for (const key of this.debugInvocationCounts.keys()) {
          if (key.startsWith(debugPrefix)) this.debugInvocationCounts.delete(key);
        }
        for (const key of this.mainInvocationIds.keys()) {
          if (key.startsWith(debugPrefix)) this.mainInvocationIds.delete(key);
        }
      }
    }
  }

  /**
   * 🆕 刷新续战（C4）：读回本存档未终局的沙盒战斗并恢复面板。
   * 返回是否恢复了战斗；true 时调用方应跳过开场 Prompt。
   */
  async resumeCombatSandbox(): Promise<boolean> {
    if (this._combatSandbox) return false;
    const stored = await getCombatSandbox(this.saveId).catch((err) => {
      console.warn('[combat-resume] 读取在办战斗失败:', err);
      return undefined;
    });
    if (!stored) {
      console.info('[combat-resume] 无在办战斗行，跳过续战');
      return false;
    }
    if (stored.state.meta.phase === 'ended') {
      console.info('[combat-resume] 战斗已终局，跳过续战');
      return false;
    }
    const playerC = this.game.characters.find((c) => c.type === 'player');
    if (!playerC) {
      console.warn('[combat-resume] 存档无玩家角色，跳过续战');
      return false;
    }
    const endpoint = this.getEndpointForAgent('combat');
    if (!endpoint) {
      console.warn('[combat-resume] 无 combat 端点，跳过续战');
      return false;
    }

    this.game.enterCombat();
    const combatRunId = this.game.startAgentActivityRun(undefined, true);
    this.game.startAgentLogTurn({
      id: combatRunId,
      saveId: this.saveId,
      turn: this.game.activeSave?.metadata?.totalTurns ?? 0,
    });
    const combatLogScope = beginLogScope({
      saveId: this.saveId,
      turnId: combatRunId,
      turn: this.game.activeSave?.metadata?.totalTurns ?? 0,
    });
    this.game.updateAgentStatus('combat', combatRunId);

    const client = this.getClientFactory(combatRunId)(
      'combat',
      endpoint,
      this.saveId,
    ) as CombatSandboxClient;

    // 刷新后内存 marker 已丢：从读回的权威状态重建，供 restart 回调重新走 handleCombatTrigger
    const marker = this._lastCombatMarker ?? GamePipeline.markerFromCombatState(stored.state);
    this._lastCombatMarker = marker;

    // 🔴 空 transcript = 刷新正好落在「已写入战行、开场 exchange 还没跑完」的空窗里。
    //    此时不能当作无战斗（那会丢掉整场战斗）：用权威状态重建开场输入，重跑一次开场。
    const openingInput =
      stored.transcript.length === 0
        ? GamePipeline.buildCombatOpeningInput(marker, '', buildCombatRosterText(stored.state))
        : undefined;

    try {
      await this.beginCombatSandboxSession({
        marker,
        state: stored.state,
        transcript: stored.transcript,
        protocolText: await loadCombatProtocolText().catch(() => ''),
        client,
        combatRunId,
        openingInput,
        resume: true,
        preSnapshotId: stored.preSnapshotId ?? null,
      });
    } catch (err) {
      combatLogScope.end('failed');
      throw err;
    }

    // 中栏历史：`combatFlow` 是内存态、随刷新丢失。从 transcript 重建 user / assistant 正文，
    // 免得续战后中间一片「战斗即将开始…」空着（回合号用当前值近似即可）。
    if (this.game.combatFlow.length === 0) {
      for (const m of stored.transcript) {
        if ((m.role !== 'user' && m.role !== 'assistant') || typeof m.content !== 'string') {
          continue;
        }
        if (!m.content.trim()) continue;
        this.game.appendCombatFlow(
          m.content,
          stored.state.meta.round,
          m.role === 'user' ? 'user' : 'assistant',
        );
      }
    }

    void this.driveCombatSandbox()
      .then(
        (summary) => {
          this.game.finishAgentActivityRun(
            combatRunId,
            summary ? 'completed' : 'cancelled',
            summary ? undefined : '战斗已放弃。',
          );
          this.game.finishAgentLogTurn(combatRunId, summary ? 'completed' : 'cancelled');
          combatLogScope.end(summary ? 'completed' : 'cancelled');
        },
        (err) => {
          const message = err instanceof Error ? err.message : String(err);
          this.game.finishAgentActivityRun(combatRunId, 'failed', message);
          this.game.finishAgentLogTurn(combatRunId, 'failed');
          combatLogScope.end('failed');
          console.error('[GamePipeline] combat 续战失败:', err);
        },
      )
      .finally(() => {
        this._combatSandbox = null;
      });
    console.info(
      `[combat-resume] 已恢复战斗（round ${stored.state.meta.round}，transcript ${stored.transcript.length} 条，${openingInput ? '重跑开场' : '续战'}）`,
    );
    return true;
  }

  /** 开一段沙盒会话：建会话袋 + 投影开局事件 + 持久化 + 挂 coordinator 句柄 */
  private async beginCombatSandboxSession(input: {
    marker: CombatTriggerMarker | null;
    state: CombatState;
    transcript: CombatSandboxMessage[];
    protocolText: string;
    client: CombatSandboxClient;
    combatRunId: string | null;
    openingInput?: string;
    resume?: boolean;
    /** 刷新续战：开战前快照 id 由持久化行读回，不再新打（否则重开会退回战斗中途） */
    preSnapshotId?: string | null;
  }): Promise<void> {
    const allyNames = rosterNames(parseCombatRoster(input.marker?.allies));
    const enemyNames = rosterNames(parseCombatRoster(input.marker?.enemies));

    let preSnapshotId: string | null = input.preSnapshotId ?? null;
    if (preSnapshotId === null && !input.resume) {
      try {
        const turn = this.game.activeSave?.metadata?.totalTurns ?? 0;
        const snap = await createStateManager(this.saveId).createSnapshot('pre-combat', turn);
        preSnapshotId = snap.id;
      } catch (err) {
        console.warn('[GamePipeline] pre-combat 快照失败（重开战斗不可用，不阻塞开战）:', err);
      }
    }

    this._combatSandbox = {
      state: input.state,
      transcript: input.transcript,
      protocolText: input.protocolText,
      systemPrompt: this.getCombatSystemPrompt(),
      client: input.client,
      combatRunId: input.combatRunId,
      allyNames,
      enemyNames,
      preSnapshotId,
      resolveIntent: null,
      aborted: false,
      lastOutput: '',
      openingInput: input.openingInput,
    };

    // 🔴 刷新续战：内存里的「轮到谁」指派已随页面丢失，而重读回的 state 未必带 pendingPlayerUnit
    //    —— 结果是管线其实在 `waitForCombatIntent()` 等玩家，前端却因 `awaiting=false` 显示成
    //    「思考中…」占位、行动规划区不出现。这里补一次指派，让输入入口正常出现。
    if (input.resume) assignPlayerTurn(input.state);

    // C6：数据源 = 权威 CombatState —— 直接推进 store 供响应式渲染，不再投影事件。
    // 先置「忙碌」，避免续战/开战瞬间输入框闪一下（真正的等待由 waitForCombatIntent 置空闲）。
    this.game.setCombatState(input.state);
    this.game.setCombatBusy(true);

    this.game.setCombatCoordinator({
      submitPlayerIntent: async (text: string) => {
        const session = this._combatSandbox;
        if (session?.resolveIntent) {
          const resolve = session.resolveIntent;
          session.resolveIntent = null;
          resolve(text);
        }
      },
      abandon: () => this.abortCombatSandbox(),
      preSnapshotId,
      restart: async () => {
        if (this._lastCombatMarker) await this.handleCombatTrigger(this._lastCombatMarker, '');
      },
    });

    await saveCombatSandbox({
      saveId: this.saveId,
      updatedAt: Date.now(),
      state: input.state,
      transcript: input.transcript,
      preSnapshotId,
    }).catch((err) => console.warn('[GamePipeline] 战斗沙盒持久化失败（不阻塞开战）:', err));
  }

  /**
   * 跑沙盒会话：开场 → **逐单位循环**（一条 exchange 只结算一个单位）。
   *
   * 🔴 回合边界由 Code 数，不再交给 AI 自己判断停/继续：
   *    - 当前行动单位是**我方** → 停下，把该单位交给输入框；玩家提交后只跑这一条；
   *    - 是**敌方/中立** → Code 发一条 system 指令「现在轮到 X，自行结算」；
   *    - AI 用 `combat_set_meta.activeUnit` 推进下一个该行动的单位（缺省则 Code 按
   *      `actionOrder` 顺延回退）；一轮全部结算完 → `round++`、重置槽位。
   */
  private async driveCombatSandbox(): Promise<CombatSummaryResult | null> {
    if (!(await this.admitPackLease())) return null;
    const session = this._combatSandbox;
    if (!session) return null;

    // 开场（仅整场一次）：openingInput 非空则由 Code 直接开跑。
    let playerInput: string | undefined = session.openingInput;
    let inputRole: 'user' | 'system' = 'user';
    // 本回合已结算的单位（Code 回退用；AI 写 activeUnit 可覆盖/重排）
    const resolvedThisRound = new Set<string>();
    // 安全上限：极端情况（无存活我方 / AI 死循环）下防止自动轮转跑飞
    let guard = 0;

    for (;;) {
      guard += 1;
      if (guard > 80) {
        console.warn('[GamePipeline] 战斗逐单位循环超过上限，按放弃处理');
        await deleteCombatSandbox(this.saveId).catch(() => undefined);
        return null;
      }
      if (session.aborted) {
        await deleteCombatSandbox(this.saveId).catch(() => undefined);
        return null;
      }
      // 没有待发输入 → 决定「当前行动单位」
      if (playerInput === undefined) {
        const actor = GamePipeline.pickCombatActor(session.state, resolvedThisRound);
        if (!actor) {
          // 本回合所有单位都结算过 → 进入下一回合
          GamePipeline.advanceCombatRound(session.state);
          resolvedThisRound.clear();
          this.game.setCombatState(session.state);
          await this.persistCombatSandbox(session);
          continue;
        }
        // 清掉上一条 AI 的推进值，避免残留
        session.state.meta.activeUnit = undefined;
        resolvedThisRound.add(actor.name);

        if (actor.side === 'ally') {
          // 我方（含玩家）→ 停下等玩家；UI 锁定到该单位
          session.state.meta.pendingPlayerUnit = actor.name;
          this.game.setCombatState(session.state);
          this.game.setCombatBusy(false);
          const input = await this.waitForCombatIntent();
          if (session.aborted || input === null) {
            await deleteCombatSandbox(this.saveId).catch(() => undefined);
            return null;
          }
          playerInput = `我方「${actor.name}」本回合的行动：${input}`;
          inputRole = 'user';
        } else {
          // 敌方 / 中立 → Code 发 system 指令，DM 自行结算
          playerInput = `现在轮到「${actor.name}」行动。请只结算它的本回合[攻击]/[动作]与相关状态，写回状态后结束本条输出，不要替其它单位行动。`;
          inputRole = 'system';
          this.game.appendCombatFlow(playerInput, session.state.meta.round, 'system');
        }
      }

      // 跑一条 exchange（只结算当前这一个单位）
      this.game.clearCombatStream();
      this.game.setCombatBusy(true);
      const result = await runCombatSandbox({
        state: session.state,
        client: session.client,
        protocolText: session.protocolText,
        systemPrompt: session.systemPrompt,
        transcript: session.transcript,
        playerInput,
        playerInputRole: inputRole,
        saveCharacters: this.game.characters,
        signal: this.abortController?.signal,
        // 战斗「边想边说」：正文逐字流到中栏；思维链与工具调用各成一条流记录
        onTextDelta: (delta) => this.game.appendCombatStream(delta),
        onReasoningDelta: (delta) => this.game.appendCombatReasoning(delta),
        // 每轮工具循环开头切一段新「思考」块 → 呈现为「思考 / 工具 / 思考 / 工具」交替
        onRoundStart: () => this.game.beginCombatReasoning(session.state.meta.round),
        onToolCall: (name, args) => this.game.appendCombatTool(name, args),
      });
      session.state = result.state;
      session.transcript = result.transcript;
      session.lastOutput = result.output;
      if (result.error) {
        this.game.clearCombatStream();
        throw new Error(result.error);
      }

      this.game.setCombatState(session.state);
      this.game.finalizeCombatStream(result.output, session.state.meta.round);
      this.game.finalizeCombatReasoning();

      await this.persistCombatSandbox(session);

      if (result.ended) return await this.finalizeCombatSandbox(session);

      playerInput = undefined;
    }
  }

  /** 本回合当前该谁行动：AI 写的 activeUnit 优先，否则按 actionOrder 顺延（跳过已死/已结算/无槽位） */
  private static pickCombatActor(state: CombatState, resolved: Set<string>): CombatUnit | null {
    const override = state.meta.activeUnit;
    if (override && state.units[override]?.alive) return state.units[override];
    for (const name of state.meta.actionOrder ?? []) {
      const u = state.units[name];
      if (!u || !u.alive || resolved.has(name)) continue;
      const slots = u.slots ?? { attack: 0, action: 0 };
      if (slots.attack > 0 || slots.action > 0) return u;
    }
    return null;
  }

  /**
   * 开战时由 Code 掷定行动顺序（`敏捷 + d20`，降序）并写进 `meta.actionOrder`。
   * 🔴 目的：让行动顺序只有一个权威来源，避免 DM 自己掷一套、与 Code 的默认顺序打架。
   */
  private static rollCombatOrder(state: CombatState): void {
    const scored = Object.values(state.units).map((u) => ({
      name: u.name,
      total: Math.floor(u.attributes.dex) + (1 + Math.floor(Math.random() * 20)),
    }));
    scored.sort((a, b) => b.total - a.total);
    state.meta.actionOrder = scored.map((s) => s.name);
  }

  /** 一轮走完：`round++`、全体槽位重置、清 activeUnit */
  private static advanceCombatRound(state: CombatState): void {
    state.meta.round = (state.meta.round ?? 0) + 1;
    for (const u of Object.values(state.units)) {
      u.slots = { attack: 1, action: 1 };
    }
    state.meta.activeUnit = undefined;
  }

  /** 持久化当前战斗沙盒（失败不阻塞） */
  private async persistCombatSandbox(session: CombatSandboxSession): Promise<void> {
    await saveCombatSandbox({
      saveId: this.saveId,
      updatedAt: Date.now(),
      state: session.state,
      transcript: session.transcript,
      preSnapshotId: session.preSnapshotId,
    }).catch((err) => console.warn('[GamePipeline] 战斗沙盒持久化失败:', err));
  }

  /** 终局：写回补丁一次提交（ADR-21）+ 终局事件 + 摘要确认 */
  private async finalizeCombatSandbox(session: CombatSandboxSession): Promise<CombatSummaryResult> {
    const state = session.state;
    // 🔴 胜负结果归一化：`combat_set_meta.outcome` 常被写成自由文本（「胜利（我方全歼敌军）」
    //    甚至英文明 `victory`），而 `computeCombatExpRewards` / 结算面板都只认枚举。
    //    先按语义关键词把自由文本认成枚举；实在认不出的才按场上存活推导，并写回状态供下游读取。
    const rawOutcome = state.meta.outcome;
    const outcome: CombatOutcome = normalizeCombatOutcome(rawOutcome) ?? deriveCombatOutcome(state);
    state.meta.outcome = outcome;
    if (
      outcome === 'ally_win' &&
      Object.values(state.units).some((u) => u.side === 'enemy' && u.alive && u.hp > 0)
    ) {
      console.warn(
        '[GamePipeline] 战斗判胜但状态里仍有存活敌方 —— DM 疑似漏写击杀（只叙述未 combat_update_unit）；经验按全歼兜底',
      );
    }
    // FP 按上下文给：仅当 AI 在终局写入 meta.fpReward 才结算（缺席/0 = 不给 FP，不产 patch）
    const fpDelta =
      typeof state.meta.fpReward === 'number' && Number.isFinite(state.meta.fpReward)
        ? Math.round(state.meta.fpReward)
        : 0;
    const rewards = computeCombatExpRewards(state, this.game.experienceMode);
    const patches = buildCombatSettlementPatches(state, this.game.characters, {
      expByUnit: rewards.expByUnit,
      fpDelta,
    });

    const sm = this.getStateManager();
    if (sm && patches.length > 0) {
      try {
        await sm.commitDomainCommand(patches);
      } catch (err) {
        console.error('[GamePipeline] 战斗结算落库失败:', err);
      }
    }

    // C6 结算态：投结算面板并挂起等玩家裁决（继续 = 携输入续写下一回合 / 重开 = null）
    const reviewPromise = this.ownsActiveSave
      ? this.game.awaitCombatSettlement({
          outcome,
          totalExp: rewards.totalExp,
          totalFp: fpDelta,
          loot: [],
          rounds: state.meta.round,
          summaryText: session.lastOutput,
        })
      : Promise.resolve(null);

    if (this.ownsActiveSave) await this.game.refreshFromDb(this.saveId);

    const stateUnits = Object.values(state.units);
    this._recentCombat = {
      allies:
        session.allyNames.size > 0
          ? [...session.allyNames]
          : stateUnits.filter((u) => u.side === 'ally').map((u) => u.name),
      enemies:
        session.enemyNames.size > 0
          ? [...session.enemyNames]
          : stateUnits.filter((u) => u.side === 'enemy').map((u) => u.name),
      outcome,
      endedAtTurn: this.game.activeSave?.metadata?.totalTurns ?? 0,
    };

    await deleteCombatSandbox(this.saveId).catch(() => undefined);

    // 玩家裁决：non-null = 「接下来做什么」输入 → 先注入战斗摘要，再把该输入交给
    // GamePage 续写下一回合正文（store.combatContinue → watch → pipeline.run）。
    const nextAction = await reviewPromise;
    // 🔴 DM 在终局用 `combat_write_summary` 显式写下一段**自然语言**战报（存 `meta.summary`）；
    //    优先用它回注给主叙事 AI，缺席才退回它最后那条输出。不做数据化改写。
    const summaryText = (state.meta.summary ?? '').trim() || session.lastOutput.trim();
    if (this.ownsActiveSave && summaryText) {
      // 🔴 显式传空 markers：C6 的战斗摘要是**正文的一部分**（玩家读完再决定接下来做什么），
      //    不是调试消息。emitMessage 的默认值给 assistant 加 `diagnostic: true`（master 侧的
      //    旧语义），这里必须覆盖，否则摘要会被当作诊断内容落库。
      this.emitMessage('【战斗摘要】' + summaryText, 'assistant', {});
    }
    // 🔴 exitCombat 会清 combatContinue —— 必须**先收面板再请求续写**，否则请求刚挂上就被清掉，
    //    GamePage 的 watcher 来不及消费（症状：点了「继续」却没有下一回合）。
    this.game.exitCombat();
    if (this.ownsActiveSave && nextAction && nextAction.trim()) {
      this.game.requestCombatContinue(nextAction.trim());
    }

    return {
      narrativeSummary: summaryText,
      patches,
      totalExp: rewards.totalExp,
      totalFp: fpDelta,
      loot: [],
      rounds: state.meta.round,
      outcome,
    };
  }

  private abortCombatSandbox(): void {
    const session = this._combatSandbox;
    if (!session) return;
    session.aborted = true;
    const resolve = session.resolveIntent;
    if (resolve) {
      session.resolveIntent = null;
      resolve(null);
    }
  }

  private waitForCombatIntent(): Promise<string | null> {
    // 挂起等玩家 = 主持人空闲（`combatBusy=false`）→ UI 显示输入框。
    // 🔴 输入框的出现与否只认这个「忙碌」信号，不认 `meta.pendingPlayerUnit`（数据态，
    //    续战/时序都可能对不上，表现为「DM 说轮到你了、UI 却写敌方行动中」）。
    this.game.setCombatBusy(false);
    return new Promise((resolve) => {
      const session = this._combatSandbox;
      if (!session || session.aborted) {
        resolve(null);
        return;
      }
      session.resolveIntent = resolve;
    });
  }

  private getCombatSystemPrompt(): string | undefined {
    return this.chainData?.agentConfigs.find((c) => c.agentId === 'combat')?.systemPrompt;
  }

  /** 从权威 CombatState 反推 combat_trigger marker（刷新续战后丢失内存 marker 的兜底） */
  private static markerFromCombatState(state: CombatState): CombatTriggerMarker {
    const units = Object.values(state.units);
    // 🔴 集群单位要带 `×N` 还原，否则重开战斗（restoreTimeline → handleCombatTrigger →
    //    buildCombatRosterFromMarker 按 marker 重建）会把 N 只塌成 1 只。
    const label = (u: CombatState['units'][string]): string =>
      u.cluster && u.cluster.total > 1 ? `${u.name}×${u.cluster.total}` : u.name;
    const names = (side: CombatSide): string =>
      units
        .filter((u) => u.side === side)
        .map(label)
        .join('，');
    return {
      type: 'combat_trigger',
      rawContent: '',
      position: 0,
      combatType: state.meta.combatType,
      environment: state.meta.environment,
      allies: names('ally') || undefined,
      enemies: names('enemy') || undefined,
    };
  }

  private static buildCombatOpeningInput(
    marker: CombatTriggerMarker,
    storyOutput: string,
    rosterText: string,
  ): string {
    const lines = [
      '战斗类型: ' + (marker.combatType ?? '标准'),
      marker.environment ? '环境: ' + marker.environment : '',
      rosterText ? '参战方: ' + rosterText : '',
      marker.bodyText ?? '',
      storyOutput.trim(),
    ].filter((line) => line.trim().length > 0);
    return lines.length > 0 ? lines.join(String.fromCharCode(10)) : '战斗开始。';
  }

  /** 处理制作生成链 */
  private async handleCraftGen(
    markers: CraftGenRequestMarker[],
    ctx: AgentContext,
    runActivityId?: string,
  ) {
    const endpoint = this.getEndpointForAgent('craft_gen');
    if (!endpoint) {
      console.warn('[GamePipeline] craft_gen 跳过: 未配置 API endpoint');
      return;
    }

    const { runCraftGenChain } = await import('@engine/crafting/craft-gen-chain');
    const clientFactory = this.getClientFactory(runActivityId);
    const stateManager = this.getStateManager();

    // 真机修(2026-07-17): try/catch 进循环 — 单制作链失败不阻断后续
    for (const marker of markers) {
      try {
        this.updateAgentActivityStatus('craft_gen', runActivityId);
        const request = {
          saveId: this.saveId,
          marker,
          storyOutput: ctx.agentOutputs?.get('story') ?? '',
          context: ctx,
          endpoint,
          configs: this.chainData?.agentConfigs,
          worldBooks: this.chainData?.worldBooks,
          presets: this.chainData?.presets,
        } as any;
        const result = await runCraftGenChain(request, {
          clientFactory,
          stateManager,
        });
        this.clearAgentActivityStatus('craft_gen', undefined, runActivityId);
        if (result.narrative) {
          this.emitMessage(result.narrative, 'assistant');
        }
      } catch (err) {
        if (isAbortError(err)) {
          this.clearAgentActivityStatus('craft_gen', undefined, runActivityId);
          console.log('[GamePipeline] craft_gen 链已取消（离开游戏页 / 停止生成）');
          break;
        }
        this.clearAgentActivityStatus('craft_gen', String(err), runActivityId);
        console.error('[GamePipeline] craft_gen 链失败，继续处理剩余请求:', err);
      }
    }
  }

  /**
   * 处理 entity_gen 侧链 —— 按 `entityType` 分流：
   * - `character`：每个 marker 单独一次调用（各自带主线投影；产全后落 add_character）
   * - 其余（skill/equipment/item/status/ascension）：打包批量调用（一次产多条）
   */
  private async handleEntityGen(
    markers: EntityGenRequestMarker[],
    ctx: AgentContext,
    runActivityId?: string,
  ) {
    if (markers.length === 0) return;
    const characterMarkers = markers.filter((m) => m.attributes.entityType === 'character');
    const otherMarkers = markers.filter((m) => m.attributes.entityType !== 'character');
    if (characterMarkers.length > 0) {
      await this.handleCharacterGen(characterMarkers, ctx, runActivityId);
    }
    if (otherMarkers.length > 0) {
      await this.handleBatchEntityGen(otherMarkers, ctx, runActivityId);
    }
  }

  /** 角色生成（逐个 marker，落 add_character + 系统卡片） */
  private async handleCharacterGen(
    markers: EntityGenRequestMarker[],
    ctx: AgentContext,
    runActivityId?: string,
  ) {
    const endpoint = this.getEndpointForAgent('entity_gen');
    if (!endpoint) {
      console.warn('[GamePipeline] entity_gen 跳过: 未配置 API endpoint');
      return;
    }

    const { runEntityGenChain } = await import('@engine/agents/entity-gen-agent');
    const clientFactory = this.getClientFactory(runActivityId);
    const stateManager = this.getStateManager();

    // 真机修(2026-07-17): try/catch 进循环 — 单 NPC 链失败(如输出截断)不再连锁抛弃后续请求
    for (const marker of markers) {
      try {
        this.updateAgentActivityStatus('entity_gen', runActivityId);
        const result = await runEntityGenChain(
          {
            saveId: this.saveId,
            marker,
            context: ctx,
            endpoint,
            narrativeCharacter: this.pendingCharacterUpdates.find(
              (update) => update.name === marker.attributes.characterName,
            ),
            characterDefinition: matchCharacterDefinition(
              ctx.characterDefinitions ?? [],
              marker.attributes.characterName ?? '',
            ),
            introducedBy: this.currentStoryTurnKey,
            // 真机修: 完整 systemPrompt/世界书/预设注入（此前 undefined → stub 裸奔）
            configs: this.chainData?.agentConfigs,
            worldBooks: this.chainData?.worldBooks,
            presets: this.chainData?.presets,
            // 🧵 时点分流投影（命中 involvedNpcs 才注入；未命中不加戏）
            plotThreadInjection: this.buildCharGenPlotInjection(marker),
          },
          { clientFactory, stateManager },
        );
        this.clearAgentActivityStatus('entity_gen', undefined, runActivityId);
        if (result.character && !this.ownsActiveSave) {
          // 🔴 COR-02：存档已切走 —— 这个 NPC 属于上一个存档，既不进内存角色表也不进聊天流。
          // 侧链**不响应 abort**，所以离开游戏页之后它照样会跑完并走到这里 —— 闸门是唯一拦得住的东西。
          console.warn('[GamePipeline] 存档已切换，丢弃孤儿 entity_gen 结果', {
            pipelineSaveId: this.saveId,
            activeSaveId: this.game.activeSaveId,
            characterName: result.character.name,
          });
        } else if (result.character) {
          this.game.characters.push(result.character);
          this.emitSystemMessage({
            type: 'char_gen',
            characterName: result.character.name,
            race: result.character.race,
            tier: result.character.tier,
            narrative: result.narrativeSummary,
            details: result.character as any,
          });
        }
      } catch (err) {
        if (isAbortError(err)) {
          this.clearAgentActivityStatus('entity_gen', undefined, runActivityId);
          console.log('[GamePipeline] entity_gen 角色链已取消（离开游戏页 / 停止生成）');
          break;
        }
        this.clearAgentActivityStatus('entity_gen', String(err), runActivityId);
        console.error(
          `[GamePipeline] entity_gen 角色链失败 (${marker.attributes?.characterName ?? '未知角色'})，继续处理剩余请求:`,
          err,
        );
      }
    }
  }

  /**
   * 🔴 2026-08-02 批量生成的单批上限（原 item_gen，现 entity_gen）。
   * 一次打包过多请求会让单次调用耗时暴涨（9 个请求 ≈ 240s+），且 AI 思考过重容易撞超时。
   */
  private static readonly ENTITY_GEN_BATCH_SIZE = 5;

  /** 物品/技能/状态/登神批量生成（request_dispatcher 的 <entity_gen_request type≠character>） */
  private async handleBatchEntityGen(
    markers: EntityGenRequestMarker[],
    ctx: AgentContext,
    runActivityId?: string,
  ) {
    if (markers.length === 0) return;
    const endpoint = this.getEndpointForAgent('entity_gen');
    if (!endpoint) {
      console.warn('[GamePipeline] entity_gen 跳过: 未配置 API endpoint');
      return;
    }

    const { runEntityGenChain } = await import('@engine/agents/entity-gen-agent');
    const clientFactory = this.getClientFactory(runActivityId);
    const stateManager = this.getStateManager();
    const storyOutput = ctx.agentOutputs?.get('story') ?? '';

    const size = GamePipeline.ENTITY_GEN_BATCH_SIZE;
    const playerName = ctx.characters?.find((c) => c.type === 'player')?.name ?? '';
    const runBatches = async (
      list: EntityGenRequestMarker[],
      targetStateManager: Parameters<typeof runEntityGenChain>[1]['stateManager'],
      deliveryId?: string,
    ) => {
      // 按归属者分组后再切片，避免不同 owner 混入同一批导致全部实体错落到 markers[0] 名下
      const byOwner = new Map<string, EntityGenRequestMarker[]>();
      for (const marker of list) {
        const ownerKey = marker.attributes.owner ?? playerName;
        const bucket = byOwner.get(ownerKey) ?? [];
        bucket.push(marker);
        byOwner.set(ownerKey, bucket);
      }
      let stagedPatches = 0;
      let aborted = false;
      for (const ownerGroup of byOwner.values()) {
        if (aborted) break;
        for (let start = 0; start < ownerGroup.length; start += size) {
          const batch = ownerGroup.slice(start, start + size);
          this.updateAgentActivityStatus('entity_gen', runActivityId);
          try {
            const result = await runEntityGenChain(
              {
                saveId: this.saveId,
                markers: batch,
                storyOutput,
                context: ctx,
                endpoint,
                // 真机修: 完整 systemPrompt/世界书注入
                configs: this.chainData?.agentConfigs,
                worldBooks: this.chainData?.worldBooks,
                presets: this.chainData?.presets,
              },
              { clientFactory, stateManager: targetStateManager },
            );
            stagedPatches += result?.patches?.length ?? 0;
            this.clearAgentActivityStatus('entity_gen', undefined, runActivityId);
          } catch (err) {
            if (isAbortError(err)) {
              this.clearAgentActivityStatus('entity_gen', undefined, runActivityId);
              console.log('[GamePipeline] entity_gen 批量链已取消（离开游戏页 / 停止生成）');
              aborted = true;
              break;
            }
            this.clearAgentActivityStatus('entity_gen', String(err), runActivityId);
            if (deliveryId && ctx.deliverySettlementCollector) {
              ctx.deliverySettlementCollector.recordStageFailure(
                deliveryId,
                'entity_gen',
                err instanceof Error ? err.message : String(err),
              );
            }
            console.error('[GamePipeline] entity_gen 批量链失败（本批不落库，下回合重试）:', err);
          }
        }
      }
      if (!aborted && deliveryId && ctx.deliverySettlementCollector) {
        if (stagedPatches === 0) {
          ctx.deliverySettlementCollector.recordStageFailure(
            deliveryId,
            'entity_gen',
            '交付关联实体生成结果为空',
          );
        } else {
          ctx.deliverySettlementCollector.markEntityGenCompleted(deliveryId);
        }
      }
    };

    const collector = ctx.deliverySettlementCollector;
    if (collector) {
      const { independent, byDelivery } = collector.splitEntityGenMarkersForDelivery(markers);
      if (independent.length > 0) {
        await runBatches(independent, stateManager);
      }
      for (const [deliveryId, deliveryMarkers] of byDelivery) {
        await runBatches(
          deliveryMarkers,
          collector.createStagingStateManager(deliveryId) as Parameters<
            typeof runEntityGenChain
          >[1]['stateManager'],
          deliveryId,
        );
      }
      return;
    }

    // 把 markers 打包成一次调用（模板契约「N 个 <request> = N 个输出条目」），
    // 调用次数 N → ceil(N/5)。容错：每批失败不阻断主流程，失败批不落库，下回合重试。
    await runBatches(markers, stateManager);
  }

  /**
   * `image_prompt` 侧链（图像生成 G 阶段 / D28）—— 中文那句话 → danbooru 串。
   *
   * 这就是 `scene-image-store` 的 `runPromptAgent` 缝要的那个实现，形状与它逐字对齐
   * （`ImagePromptOutput | ImageGenFailure`），于是接线只剩一行 `runPromptAgent: (r, s) =>
   * pipeline.runImagePromptAgent(r, s)`。
   *
   * 🔴 **限额 `checkQuota` 必须在本方法之前**（D32）。两处花钱（LLM token + Anlas），
   * 闸门要在最前面 —— 否则自动档会为被限流器拦下的插画白烧一次侧链调用。这条排序
   * 由 store 的 `generate()` 保证，本方法只管调用本身。
   *
   * 🔴 **不抛错**：一切失败降级成 `errorKind: 'prompt-agent'`，上游一次都不会发。
   *
   * 🔴 `systemPromptOverride` 是**当前方言**那段话（图像 v2 / C3·C5）。方言拥有整个装配
   *    契约，「教模型怎么说话」是其中一格 —— 而方言解析只在 `scene-image-seams` 一处
   *    发生（本方法不认识方言，也不该认识）。传进来就**合并**进 image_prompt 那条 config，
   *    不传就照旧走 agent-config / 模板兜底。
   */
  async runImagePromptAgent(
    request: ImagePromptRequest,
    signal?: AbortSignal,
    systemPromptOverride?: string,
  ): Promise<ImagePromptOutput | ImageGenFailure> {
    const fail = (detail: string): ImageGenFailure => ({
      ok: false,
      kind: 'prompt-agent',
      message: '提示词生成失败了，点重试；或自己写一份',
      detail,
      retryable: true,
    });

    const endpoint = this.getEndpointForAgent('image_prompt');
    if (!endpoint) return fail('未配置 API endpoint');

    const activityRunId = this.activeRunId ?? this.game.startAgentActivityRun(undefined, true);
    this.game.updateAgentStatus('image_prompt', activityRunId);
    let activityError: string | undefined;

    try {
      // 手动档可能在任何时候点（甚至本会话还没跑过一轮），chainData 不能假定已就绪
      const chain = await this.ensureChainData();
      const { callImagePromptAgent } = await import('@engine/image/image-prompt-agent');
      const result = await callImagePromptAgent(
        {
          saveId: this.saveId,
          request,
          context: this.currentContext ?? this.buildContext(''),
          endpoint,
          configs: withImagePromptSystem(chain.agentConfigs, systemPromptOverride),
          worldBooks: chain.worldBooks,
          presets: chain.presets,
          ...(signal ? { signal } : {}),
        },
        { clientFactory: this.getClientFactory(activityRunId) },
      );
      if (!result.ok) activityError = result.detail;
      return result.ok ? result.value : result;
    } catch (err) {
      activityError = err instanceof Error ? err.message : String(err);
      console.error('[GamePipeline] image_prompt 侧链失败:', err);
      return fail(activityError);
    } finally {
      this.game.clearAgentStatus('image_prompt', activityError, activityRunId);
    }
  }

  /**
   * 侧链要用的 configs/worldBooks/presets —— run() 里那三行的**惰性版本**。
   *
   * 存在的理由只有一个：手动点「生成插画」不经过 run()，而 `chainData` 是 run()
   * 才填的。缺它时 systemPrompt 会退化成一行 stub（char_gen 2026-07-17 的真机教训）。
   */
  private async ensureChainData(): Promise<{
    agentConfigs: AgentConfig[];
    worldBooks: WorldBook[];
    presets: AgentPreset[];
    agentDefaults: Record<string, Record<string, unknown>>;
  }> {
    if (!(await this.admitPackLease())) throw new Error('内容包授权不可用');
    if (this.chainData) return this.chainData;
    const { presets, agentDefaults } = await this.loadPresets();
    const worldBooks = await this.loadActiveWorldBooks();
    const agentConfigs = this.buildAgentConfigs(agentDefaults, undefined, false, presets);
    this.chainData = { agentConfigs, worldBooks, presets, agentDefaults };
    return this.chainData;
  }

  /**
   * 单条目重铸（2026-08-24）：玩家主动把某角色的一条技能/装备/物品交给 item_gen 重写。
   *
   * 🔴 手动触发不经过 run()，照 image_prompt 手动档先例（runImagePromptAgent）：
   *    ensureChainData() 惰性装配 configs/worldBooks/presets + 独立活动账本。
   *    存档安全：引擎侧 remove 旧 + add 新同一次 commitChatState（原子），零 id 变更；
   *    玩家随时可用既有快照回退（每回合自动打快照）。
   */
  async rewriteLoadoutItem(
    characterId: string,
    target: RewriteTarget,
    userDescription = '',
  ): Promise<{ ok: boolean; reason?: string }> {
    const endpoint = this.getEndpointForAgent('entity_gen');
    if (!endpoint) return { ok: false, reason: '未配置 entity_gen 的 API endpoint' };

    const activityRunId = this.activeRunId ?? this.game.startAgentActivityRun(undefined, true);
    this.game.updateAgentStatus('entity_gen', activityRunId);
    let activityError: string | undefined;

    try {
      const chain = await this.ensureChainData();
      const { rewriteLoadoutItem: runRewrite } = await import('@engine/agents/entity-gen-agent');
      const result = await runRewrite(
        {
          saveId: this.saveId,
          characterId,
          target,
          userDescription,
          context: this.currentContext ?? this.buildContext(''),
          endpoint,
          configs: chain.agentConfigs,
          worldBooks: chain.worldBooks,
          presets: chain.presets,
        },
        {
          clientFactory: this.getClientFactory(activityRunId),
          stateManager: this.getStateManager(),
        },
      );
      if (!result.ok) activityError = result.reason;
      return { ok: result.ok, reason: result.reason };
    } catch (err) {
      activityError = err instanceof Error ? err.message : String(err);
      console.error('[GamePipeline] entity_gen 重铸失败:', err);
      return { ok: false, reason: activityError };
    } finally {
      this.game.clearAgentStatus('entity_gen', activityError, activityRunId);
    }
  }

  /**
   * 正文润色（手动触发，DeepSeek beta 前缀续写）。
   *
   * 玩家在最新一条正文上右键「润色正文」→ store 把这条正文交进来 → 侧链返回改写结果
   * → store 就地覆盖并落库。
   *
   * 🔴 手动触发不经过 run()，照 image_prompt / 重铸的手动档先例：`ensureChainData()`
   *    惰性装配 configs（含 agent-config 的 systemPrompt）+ 独立活动账本。
   * 🔴 端点识别在侧链里做（`checkProseRewriteEndpoint`）：**非 openai-chat 协议硬拦不发**，
   *    `baseUrl` 不带 `/beta` 只回 warning（反代可挂任意子路径，不当作能力判据）。
   * 🔴 该 Agent 依赖 **DeepSeek beta 端点**（`baseUrl` 带 `/beta`）与前缀续写能力；
   *    调用时强制 `thinking.enabled` + `reasoning_effort=max`（见侧链的 EXTRA_BODY）。
   */
  async rewriteProseText(
    bodyText: string,
    signal?: AbortSignal,
  ): Promise<{ ok: boolean; text?: string; reason?: string; warning?: string }> {
    const trimmed = bodyText.trim();
    if (!trimmed) return { ok: false, reason: '没有可改写的正文' };

    const endpoint = this.getEndpointForAgent('prose_rewrite');
    if (!endpoint) return { ok: false, reason: '未配置「正文润色」的 API 池（需 DeepSeek beta）' };

    // 🔴 手动触发不经过 run()：开一个独立活动 run，并**为它建一条调试回合**。
    //    缺这条回合时，getClientFactory 记录下来的条目会因「找不到同 id 的回合」
    //    被 `addAgentLogEntry` 丢弃（game-store.ts），症状就是「点了润色但调试里没有」。
    const standalone = !this.activeRunId;
    const activityRunId = this.activeRunId ?? this.game.startAgentActivityRun(undefined, true);
    let logScope: EngineLogScope | null = null;
    if (standalone) {
      this.game.startAgentLogTurn({
        id: activityRunId,
        saveId: this.saveId,
        turn: (this.game.activeSave?.metadata?.totalTurns ?? 0) + 1,
        startedAt: Date.now(),
      });
      // 独立 run：不传 layerKey，归入当前层（被润色的那一楼）
      logScope = beginLogScope({
        saveId: this.saveId,
        turnId: activityRunId,
        turn: (this.game.activeSave?.metadata?.totalTurns ?? 0) + 1,
      });
    }
    this.game.updateAgentStatus('prose_rewrite', activityRunId);
    let activityError: string | undefined;

    try {
      const chain = await this.ensureChainData();
      const { callProseRewriteAgent } = await import('@engine/story/prose-rewrite-agent');
      const config = chain.agentConfigs.find((c) => c.agentId === 'prose_rewrite');
      const result = await callProseRewriteAgent(
        {
          saveId: this.saveId,
          bodyText: trimmed,
          endpoint,
          config,
          ...(signal ? { signal } : {}),
        },
        { clientFactory: this.getClientFactory(activityRunId) },
      );
      if (!result.ok) {
        activityError = result.error;
        return { ok: false, reason: result.error };
      }
      return {
        ok: true,
        text: result.text,
        ...(result.warning ? { warning: result.warning } : {}),
      };
    } catch (err) {
      activityError = err instanceof Error ? err.message : String(err);
      console.error('[GamePipeline] prose_rewrite 侧链失败:', err);
      return { ok: false, reason: activityError };
    } finally {
      this.game.clearAgentStatus('prose_rewrite', activityError, activityRunId);
      if (standalone) {
        this.game.finishAgentLogTurn(activityRunId, activityError ? 'failed' : 'completed');
        logScope?.end(activityError ? 'failed' : 'completed');
      }
    }
  }
}
