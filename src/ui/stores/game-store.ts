import { isDirectMode, resolveGenerationMode } from '@engine/story/generation-mode';
import { projectDirectCombatCharacters, readDirectCombat } from '@engine/combat/direct-combat';
import { defineStore } from 'pinia';
import { ref, computed, onScopeDispose } from 'vue';
import {
  getActivePackPayload,
  getPackRuntimeRevision,
  isProtectedContentInstalled,
  subscribePackRuntime,
} from '@engine/content/pack-runtime';
import type {
  SaveSlot,
  CharacterState,
  ChatMessage,
  MemoryRecord,
  PlotEvent,
  PlotOutline,
  CombatSummaryResult,
  SaveProfile,
  AgentActivityRun,
  AgentActivityStep,
  DebugAgentEntry,
  DebugTurnRecord,
  StatePatch,
} from '@engine/types/types';
export type { DebugAgentEntry, DebugTurnRecord } from '@engine/types/types';
import type { CombatOutcome, CombatState } from '@engine/combat/sandbox/types';
import { cloneCombatState } from '@engine/combat/sandbox/state';
import {
  getSave,
  getSaves,
  getCharacters,
  getMemories,
  getPlotEvents,
  getSaveProfile,
  getLatestPlotOutline,
  getSnapshots,
  getDebugTurns,
  saveDebugTurn,
  saveMessage,
  getMessages,
  saveSaveSlot,
  getDatabase,
  normalizePlayerProgression,
} from '@engine/persistence/database';
import { withSaveWriteLock } from '@engine/state/state-write-queue';
import type { PlayerPersonaUpdateResult } from '@engine/state/state-manager';
import { getExperienceMode } from '@engine/state/save-profile';
import { invalidatePromptSession } from '@engine/prompts/prompt-session-assembler';
import { logEngine } from '@engine/runtime/engine-logger';
import type { AllocatableAttr } from '@engine/character/attribute-allocation';
import { detach } from './db-write';
import { agentActivityLabel, presentToolActivity } from '../lib/agent-activity';
import {
  createIdleArchiveRefinementState,
  type StoryArchiveRefinementState,
} from '../lib/story-archive-status';
import { buildTurnFailure, sanitizeFailureDetail } from '../lib/turn-failure';
import { recordCombatEnd, recordPlayerAction, recordTurnEnd } from '../lib/playtest-client';

// 首页导航也会创建这个 store。仅旧档命令需要状态写入器，存档身份在异步加载前固定。
async function loadStateManager(saveId: string) {
  const { createStateManager } = await import('@engine/state/state-manager');
  return createStateManager(saveId);
}

export type TimelineRestoreResult =
  | { status: 'rejected'; error: string }
  | {
      status: 'restored';
      continuation: 'same-save' | 'save-switched';
      warning?: string;
    }
  | { status: 'projection-failed'; error: string };

/** 正文润色实现注入缝 —— GamePipeline 装配好 endpoint/chainData 后由 GamePage 挂进来 */
export type RewriteProseImpl = (
  bodyText: string,
) => Promise<{ ok: boolean; text?: string; reason?: string; warning?: string }>;

let rewriteProseImpl: RewriteProseImpl | null = null;

/** 由 GamePage 在创建 GamePipeline 后调用，把引擎实现挂进 store。 */
export function setRewriteProseImpl(impl: RewriteProseImpl): void {
  rewriteProseImpl = impl;
}

/**
 * 🆕 自动存档实现注入缝（2026-10-05）—— GamePipeline 装配好后由 GamePage 挂进来。
 *
 * 语义：把当前活表状态覆写进「本轮那张 turn 快照」（引擎 `amendCurrentTurnSnapshot`）。
 */
export type AutosaveImpl = () => Promise<void>;

let autosaveImpl: AutosaveImpl | null = null;

/** 由 GamePage 在创建 GamePipeline 后调用。 */
export function setAutosaveImpl(impl: AutosaveImpl): void {
  autosaveImpl = impl;
}

/** 后台归档细化手动重试注入缝 —— 由 GamePage 挂 GamePipeline.retryBackgroundArchiveRefinements */
export type RetryStoryArchivesImpl = () => Promise<void>;

let retryStoryArchivesImpl: RetryStoryArchivesImpl | null = null;

export function setRetryStoryArchivesImpl(impl: RetryStoryArchivesImpl | null): void {
  retryStoryArchivesImpl = impl;
}

/**
 * 战斗中栏消息流条目（CombatMessageFlow 渲染）。
 *
 * C6：数据源改为沙盒 `CombatState` 的逐 exchange 输出 —— pipeline 每个 exchange 后把
 * AI 本轮正文追加进来，组件按 `round` 插入回合分隔并解析出等宽面板。
 */
export interface CombatFlowEntry {
  id: string;
  round: number;
  text: string;
  /**
   * 对话角色：
   * - `assistant` 主持人的叙事/面板；`user` 玩家下令；
   * - `system` Code 自动注入的回合指令（如「现在轮到 X，自行结算」）；
   * - `tool` 一次工具调用（一行：工具名 + 参数）；
   * - `reasoning` 思维链折叠块（`text` 为思维链，`durationMs` 为耗时）。
   */
  role: 'user' | 'assistant' | 'system' | 'tool' | 'reasoning';
  /** `role==='tool'` 时：工具名与参数摘要 */
  tool?: { name: string; args: string };
  /** `role==='reasoning'` 时：思考耗时（毫秒） */
  durationMs?: number;
}

/** 结算态载荷（驱动结算面板；`summaryText` 为终局 AI 叙事） */
export interface CombatSettlementPayload {
  outcome: CombatOutcome;
  totalExp: number;
  totalFp: number;
  loot: CombatSummaryResult['loot'];
  rounds: number;
  summaryText: string;
}

export const useGameStore = defineStore('game', () => {
  // === 存档 ===
  const saves = ref<SaveSlot[]>([]);
  const activeSaveId = ref<string | null>(null);
  let loadGeneration = 0;
  /**
   * 时间线恢复计数：每次快照恢复 / 回退 / 重开战斗把当前存档的投影整体换掉时 +1。
   * 插件运行时据此向已打开的插件面重推视图（插件系统设计 §6.3）。
   */
  const timelineRestoreSeq = ref(0);

  function invalidatePendingLoads() {
    loadGeneration++;
  }
  // 同一个 id 也可能已离开又重开。旧请求不能覆盖新会话的输入、生成状态或投影。
  function isCurrentSave(saveId: string, generation: number) {
    return activeSaveId.value === saveId && generation === loadGeneration;
  }

  const activeSave = computed(
    () => saves.value.find((s: SaveSlot) => s.id === activeSaveId.value) || null,
  );

  // === 角色 ===
  const characters = ref<CharacterState[]>([]);
  const generationMode = computed(() => resolveGenerationMode(activeSave.value));
  const directCombat = computed(() =>
    isDirectMode(generationMode.value) ? readDirectCombat(saveProfile.value) : null,
  );
  const displayCharacters = computed(() =>
    projectDirectCombatCharacters(characters.value, directCombat.value),
  );
  const player = computed(
    () => displayCharacters.value.find((c: CharacterState) => c.type === 'player') || null,
  );
  const npcs = computed(() =>
    displayCharacters.value.filter((c: CharacterState) => c.type === 'npc'),
  );

  // === 对话 ===
  const messages = ref<ChatMessage[]>([]);
  const isGenerating = ref(false);
  /**
   * 🆕 正文润色进行中（审查 GAME-07，2026-11-14）。润色是不经 run() 的付费侧链，
   * 不置 isGenerating；这一位挡住重复润色、润色期间发送新回合与回退。
   */
  const isRewriting = ref(false);

  const recentMemories = ref<MemoryRecord[]>([]);
  const activePlotEvents = ref<PlotEvent[]>([]);
  const plotOutline = ref<PlotOutline | null>(null);

  // === 战斗 & 制作 ===
  /**
   * 🆕 C6：战斗数据源 = 沙盒权威 `CombatState`（唯一真源）。
   *
   * game-pipeline 每个 exchange 后把最新状态推进来（响应式），前端全部从它渲染 ——
   * 不再吃 v3 `CombatView`/`CombatEvent` 投影。
   */
  const combatState = ref<CombatState | null>(null);

  // 🆕 F2（2026-08-10）：就绪态 —— combat_trigger 检出后、玩家点「开始战斗」前的
  //   面板数据（marker 快照）。非 null = 就绪面板显示中（覆盖层锁 UI，战斗还没开）。
  //   isInCombat 认它；startCombat() 清它并调 coordinator.start() 真开打。
  const combatReady = ref<{
    combatType?: string;
    environment?: string;
    allies?: string[];
    enemies?: string[];
    bodyText?: string;
    brief?: string;
  } | null>(null);

  // 🆕 结算态（C6）：战斗终局落库后、玩家裁决（继续/重开）前的结算面板。
  //   非 null = 结算面板显示中；isInCombat 认它 —— 面板需要继续开着。
  const combatSettlement = ref<CombatSettlementPayload | null>(null);
  /** awaitCombatSettlement 挂起的 resolver（continue/discard/exitCombat 消费） */
  let settlementResolve: ((text: string | null) => void) | null = null;

  /** 中栏对话流（逐 exchange 追加 AI 本轮正文 + 玩家提交的意图） */
  const combatFlow = ref<CombatFlowEntry[]>([]);

  /** 流式预览：当前 exchange 正在逐字输出的正文（未定稿）；定稿后清空并入 combatFlow */
  const combatStream = ref('');

  /** 当前 exchange 的思维链条目 id（交换开头占位 → 流式填字 → 定稿补耗时；空则移除） */
  let combatReasoningId: string | null = null;
  let combatReasoningStartedAt = 0;

  /**
   * 主持人是否正在跑一次 exchange（「忙碌」）—— 类似 agent 的「响应中」。
   *
   * 🔴 输入框（行动规划区）的判据 = `combatState && !combatBusy`：主持人忙 → 转圈/流式正文；
   *    主持人空闲 → 轮到玩家。不再用 `meta.pendingPlayerUnit` 当判据（数据态，会因续战/时序
   *    与「管线此刻在不在等输入」脱节，表现为「DM 说轮到你了、UI 却写敌方行动中」）。
   */
  const combatBusy = ref(false);

  /** 结算「继续」喂给 GamePage 的下一回合玩家输入（消费后清空） */
  const combatContinue = ref<string | null>(null);

  const isAgentCombat = computed(
    () =>
      combatReady.value !== null || combatSettlement.value !== null || combatState.value !== null,
  );

  const isInCombat = computed(
    () =>
      isAgentCombat.value ||
      Boolean(directCombat.value && directCombat.value.state.meta.phase !== 'ended'),
  );

  /** 等待玩家输入的单位名（`meta.pendingPlayerUnit` 指向存活单位才有值） */
  const combatPendingUnit = computed<string | null>(() => {
    const state = combatState.value;
    if (!state) return null;
    const name = state.meta.pendingPlayerUnit;
    if (!name) return null;
    return state.units[name]?.alive ? name : null;
  });

  /** 🆕 v3 遗留句柄 → C6：Coordinator 句柄（submitPlayerIntent / abandon / 重开）
   *  +preSnapshotId（pre-combat 快照，重开战斗 restoreSnapshot 用）与
   *  +restart（重开战斗回调 —— pipeline 持有 combat marker，重触发归它）。
   *  +start（就绪期占位句柄只带它 —— 玩家点「开始战斗」→ store.startCombat 调它）。 */
  const combatCoordinator = ref<{
    /** 🎭 主持人/DM 模式：提交玩家意图文本 → 主持人解析 → 工具声明 */
    submitPlayerIntent?: (text: string) => Promise<void>;
    abandon?: () => void;
    preSnapshotId?: string | null;
    restart?: () => Promise<void>;
    start?: () => Promise<void>;
  } | null>(null);

  /** 战斗开始：清空面板状态（数据随后由 setCombatState 填入，清空就绪/结算态） */
  /** 实机测试 `combat_end` 的耗时起点；只在本会话内有意义，不落库 */
  let combatStartedAt = 0;
  function enterCombat() {
    combatStartedAt = Date.now();
    combatState.value = null;
    combatFlow.value = [];
    combatStream.value = '';
    combatReasoningId = null;
    combatReasoningStartedAt = 0;
    combatBusy.value = false;
    combatContinue.value = null;
    combatReady.value = null;
    combatSettlement.value = null;
  }

  /** 管线开跑一次 exchange 时置 true、挂起 `waitForCombatIntent()` 时置 false */
  function setCombatBusy(value: boolean) {
    combatBusy.value = value;
  }

  /** 就绪态置位/清除（pipeline 检出 combat_trigger 后调用） */
  function setCombatReady(
    payload: {
      combatType?: string;
      environment?: string;
      allies?: string[];
      enemies?: string[];
      bodyText?: string;
      brief?: string;
    } | null,
  ) {
    combatReady.value = payload
      ? {
          combatType: payload.combatType,
          environment: payload.environment,
          allies: payload.allies ? [...payload.allies] : undefined,
          enemies: payload.enemies ? [...payload.enemies] : undefined,
          bodyText: payload.bodyText,
          brief: payload.brief,
        }
      : null;
  }

  /**
   * 推进会战权威状态（pipeline 每个 exchange 后调用；`CombatState` 即唯一数据源）。
   *
   * 🔴 必须**深拷贝**再赋：管线里的 `session.state` 是同**一个对象就地改**，若把同一引用
   *    重新赋给 ref，Vue 的 `ref` 不会触发更新（`hasChanged` 判同一引用）→ 坐标轴 / 单位卡
   *    / 血条全不刷新，只有整页刷新后才对。深拷贝让引用必变，响应式才生效。
   */
  function setCombatState(state: CombatState | null) {
    combatState.value = state ? cloneCombatState(state) : null;
  }

  /** 追加一条对话到中栏流（默认 assistant） */
  function appendCombatFlow(
    text: string,
    round: number,
    role: CombatFlowEntry['role'] = 'assistant',
  ) {
    const trimmed = text.trim();
    if (!trimmed) return;
    combatFlow.value.push({
      id: `combat-flow-${crypto.randomUUID()}`,
      round: Number.isFinite(round) ? round : 0,
      text: trimmed,
      role,
    });
  }

  /** 一次工具调用 → 一行 flow（工具名 + 参数摘要） */
  function appendCombatTool(name: string, args: Record<string, unknown>) {
    let summary: string;
    try {
      summary = JSON.stringify(args);
    } catch {
      summary = String(args);
    }
    if (summary.length > 300) summary = summary.slice(0, 300) + '…';
    combatFlow.value.push({
      id: `combat-flow-${crypto.randomUUID()}`,
      round: combatState.value?.meta.round ?? 0,
      text: name,
      role: 'tool',
      tool: { name, args: summary },
    });
  }

  /**
   * 思维链占位：在**每条 exchange 开头**先插入一条空的 `reasoning` 条目，
   * 让「思考 → 工具调用 → 正文」按真实顺序排列（否则思维链会被追加到最后，看起来
   * 像"工具调用藏在思维链里"）。没有思维链时定稿会把它移除。
   */
  function beginCombatReasoning(round: number) {
    // 先收尾上一段（把耗时补上、空块移除），再开新的一段 —— 思维链按「工具循环的轮」切块
    finalizeCombatReasoning();
    const id = `combat-flow-${crypto.randomUUID()}`;
    combatFlow.value.push({
      id,
      round: Number.isFinite(round) ? round : 0,
      text: '',
      role: 'reasoning',
      durationMs: 0,
    });
    combatReasoningId = id;
    combatReasoningStartedAt = Date.now();
  }

  /** 思维链增量（流式填进占位条目） */
  function appendCombatReasoning(delta: string) {
    if (!delta || !combatReasoningId) return;
    const entry = combatFlow.value.find((e) => e.id === combatReasoningId);
    if (entry) entry.text += delta;
  }

  /** 思维链定稿：补耗时；空则移除占位条目 */
  function finalizeCombatReasoning() {
    const id = combatReasoningId;
    combatReasoningId = null;
    const durationMs = combatReasoningStartedAt ? Date.now() - combatReasoningStartedAt : 0;
    combatReasoningStartedAt = 0;
    if (!id) return;
    const idx = combatFlow.value.findIndex((e) => e.id === id);
    if (idx < 0) return;
    const entry = combatFlow.value[idx];
    const text = entry.text.trim();
    if (!text) {
      combatFlow.value.splice(idx, 1);
      return;
    }
    entry.text = text;
    entry.durationMs = durationMs;
  }

  /** 追加流式增量（战斗「边想边说」——预览区逐字显示，未定稿） */
  function appendCombatStream(delta: string) {
    if (delta) combatStream.value += delta;
  }
  function clearCombatStream() {
    combatStream.value = '';
  }
  /** 一轮正文定稿：清流式预览 + 落成一条 flow 记录（避免与流式预览重复） */
  function finalizeCombatStream(text: string, round: number) {
    combatStream.value = '';
    appendCombatFlow(text, round);
  }

  /** 结算「继续」——把玩家输入交给 GamePage 续写下一回合正文（消费后清空） */
  function requestCombatContinue(text: string) {
    combatContinue.value = text;
  }
  function clearCombatContinue() {
    combatContinue.value = null;
  }

  /** v3：controller 挂 Coordinator 句柄（game-pipeline 在 coordinator 启动时挂） */
  function setCombatCoordinator(handle: unknown) {
    combatCoordinator.value = handle as never;
  }

  /** 🎭 主持人/DM 模式：玩家提交**意图文本**（拼装格式化文本 / 自由对话）→ 主持人会话
   *  解析 → 工具声明。UI 不再直接产 Command 喂内核，玩家输入一律过主持人理解意图。 */
  async function submitCombatIntent(text: string): Promise<void> {
    const trimmed = text.trim();
    if (!trimmed) return;
    // 先把玩家输入作为一条 user 消息落进对话流（agent 式：正文里看得到自己说了什么），
    // 再交给主持人会话解析。避免「提交了却像没传过去」。
    appendCombatFlow(trimmed, combatState.value?.meta.round ?? 0, 'user');
    combatStream.value = '';
    combatBusy.value = true;
    const coordinator = combatCoordinator.value;
    if (!coordinator?.submitPlayerIntent) {
      console.warn('[game-store] 提交战斗意图时无主持人句柄（管线未就绪？），该输入未送达');
      combatBusy.value = false;
      return;
    }
    await coordinator.submitPlayerIntent(trimmed);
  }

  /** 放弃战斗：丢弃 session → 面板关闭（不走结算落库）。跳过战斗也走它。 */
  function abandonCombat() {
    combatState.value = null;
    combatFlow.value = [];
    combatStream.value = '';
    combatReasoningId = null;
    combatReasoningStartedAt = 0;
    combatBusy.value = false;
    combatContinue.value = null;
    combatReady.value = null;
    if (settlementResolve) resolveSettlement(null);
    else combatSettlement.value = null;
    const c = combatCoordinator.value;
    if (c?.abandon) c.abandon();
  }

  /** 跳过战斗：abandonCombat 的包装（不获得经验，面板关闭）。确认弹窗文案由组件负责。 */
  function skipCombat() {
    abandonCombat();
  }

  /** 🆕 F2：玩家点「开始战斗」——立即清就绪态（面板从「就绪」切到「开打中」），
   *  再调 coordinator.start()（pipeline 的 startCombatSession 真开打：enterCombat →
   *  participants → pre-combat 快照 → runCombat，会重新 setCombatCoordinator
   *  成完整句柄）。start 抛错也不回填就绪态（开打失败走 exitCombat 收面板）。 */
  async function startCombat(): Promise<void> {
    const c = combatCoordinator.value;
    combatReady.value = null;
    if (c?.start) {
      await c.start();
    }
  }

  /** v3：重开战斗（设计 2026-08-09 §3.5）——abandonCombat() → restoreSnapshot(pre-combat
   *  快照) → 重新触发 combat_trigger。
   *
   *  流程：① 放弃当前战斗（面板关闭、不落库）② 恢复开战前快照（角色/对话/状态/变量
   *  整表覆写回开战前，HP 等天然一致）③ 调 coordinator 句柄的 restart 回调重触发 ——
   *  pipeline 持有 combat marker（本 store 接触不到 pipeline），经它重新走
   *  prepareCombat 重建战斗。确认弹窗文案由组件负责。 */
  async function restartCombat(): Promise<TimelineRestoreResult> {
    if (!activeSaveId.value) return { status: 'rejected', error: '无活跃存档' };
    const coordinator = combatCoordinator.value;
    const preSnapshotId = coordinator?.preSnapshotId ?? null;
    const restartFn = coordinator?.restart;
    if (!preSnapshotId) {
      return { status: 'rejected', error: '没有 pre-combat 快照，无法重开' };
    }
    if (!restartFn) return { status: 'rejected', error: '战斗重开流程未就绪' };

    abandonCombat(); // ① 丢弃 session → 面板关闭 → 不落库
    // 战斗属于当前 GamePipeline.run，正常情况下 isGenerating 仍为 true；abandon 已明确
    // 终止这一条战斗分支，所以在进入只接受静止状态的公共恢复 module 前解除该占用。
    isGenerating.value = false;

    // ② 恢复开战前时间线；失败分类、投影与效果接线统一由公共 module 负责。
    const result = await restoreTimeline(preSnapshotId, 'restart-combat');
    if (result.status !== 'restored' || result.continuation === 'save-switched') return result;

    // ③ 重触发 combat_trigger（pipeline 持 marker；异常不阻断恢复本身）
    recordPlayerAction('restart_combat', activeSaveId.value);
    try {
      await restartFn();
    } catch (err) {
      console.warn('[GameStore] 重开战斗重触发失败:', err);
      return {
        status: 'restored',
        continuation: 'same-save',
        warning: '已回到战斗前，但战斗未能重新开始',
      };
    }
    return result;
  }

  /** 消费挂起的结算 resolver（continue / discard / abandon / exit 共用） */
  function resolveSettlement(text: string | null) {
    const r = settlementResolve;
    settlementResolve = null;
    combatSettlement.value = null;
    r?.(text);
  }

  /** 🆕 C6 结算态：pipeline 战斗终局调用 —— 投结算面板并挂起等玩家裁决。
   *  返回 Promise：resolve(「接下来做什么」输入文本) = 落定结算并续写下一回合正文；
   *  resolve(null) = 重开 / 放弃（数值已落库不可逆，只是不续写）。
   *  面板期间 isInCombat 保持 true（combatSettlement 进了 isInCombat 判据）。 */
  function awaitCombatSettlement(payload: CombatSettlementPayload): Promise<string | null> {
    combatSettlement.value = { ...payload, loot: [...payload.loot] };
    recordCombatEnd(
      {
        rounds: payload.rounds,
        outcome: String(payload.outcome),
        durationMs: combatStartedAt ? Date.now() - combatStartedAt : 0,
      },
      activeSaveId.value,
    );
    return new Promise((resolve) => {
      settlementResolve = resolve;
    });
  }

  /** 玩家点「继续」—— 落定结算并携该输入续写下一回合正文 */
  function continueCombatSettlement(text: string) {
    combatState.value = null;
    resolveSettlement(text);
  }

  /** 放弃结算（重开战斗前 / 其它不需要续写的收尾）—— resolve(null) */
  function discardCombatSettlement() {
    combatState.value = null;
    resolveSettlement(null);
  }

  /** 战斗结束：清空面板（combatState=null → isInCombat=false） */
  function exitCombat() {
    combatState.value = null;
    combatFlow.value = [];
    combatStream.value = '';
    combatReasoningId = null;
    combatReasoningStartedAt = 0;
    combatBusy.value = false;
    combatContinue.value = null;
    combatCoordinator.value = null;
    combatReady.value = null;
    // 结算挂起时被 exitCombat（离开页面 / 停止生成 / 战斗失败路径）——
    // 必须 resolve(null)，否则 pipeline 的 await 永久悬挂。
    if (settlementResolve) resolveSettlement(null);
    else combatSettlement.value = null;
  }

  // === 元数据 ===
  const saveProfile = ref<SaveProfile | null>(null);
  const fp = computed(() => saveProfile.value?.fp || 0);
  const gameTime = computed(() => saveProfile.value?.gameTime ?? null);
  /** 🆕 经验档位（简单/普通模式，2026-08-24）：读 SaveProfile.experienceMode，旧档缺字段兜底 normal */
  const experienceMode = computed(() =>
    getExperienceMode(saveProfile.value ?? ({} as SaveProfile)),
  );

  // === 新闻（存档级，守护非可选字段的运行时缺失与坏数据） ===
  const news = computed(() =>
    (saveProfile.value?.news ?? []).filter((n: any) => n && n.id != null),
  );

  // === 心里话 ===
  // 唯一真源: CharacterState.thoughts 正式字段（规范 §7，M6 T1 切读收口）
  function getThoughts(char?: CharacterState): string {
    return char?.thoughts ?? '';
  }

  // === 玩家可见的回合活动 ===
  const agentActivityRuns = ref<AgentActivityRun[]>([]);
  let activitySequence = 0;

  // === Story v2 后台归档细化状态（非阻塞，独立于 isGenerating） ===
  const archiveRefinement = ref<StoryArchiveRefinementState>(createIdleArchiveRefinementState());
  /** 后台归档详情每成功写回一条即递增，驱动 StoryMemoryV2Panel 等读者实时刷新。 */
  const archiveRefinementRevision = ref(0);

  function setArchiveRefinementState(next: StoryArchiveRefinementState) {
    if (next.saveId && activeSaveId.value && next.saveId !== activeSaveId.value) return;
    archiveRefinement.value = { ...next };
  }

  function clearArchiveRefinementState(saveId?: string) {
    if (saveId && archiveRefinement.value.saveId && archiveRefinement.value.saveId !== saveId) {
      return;
    }
    archiveRefinement.value = createIdleArchiveRefinementState(activeSaveId.value);
  }

  function dismissArchiveEmbeddingWarning() {
    if (!archiveRefinement.value.embeddingError) return;
    const next = { ...archiveRefinement.value };
    delete next.embeddingError;
    archiveRefinement.value = next;
  }

  function markArchiveRefinementCommitted(saveId: string) {
    if (activeSaveId.value && saveId !== activeSaveId.value) return;
    archiveRefinementRevision.value++;
  }

  async function retryStoryArchiveRefinements(): Promise<void> {
    if (!retryStoryArchivesImpl) return;
    await retryStoryArchivesImpl();
  }

  const currentAgentActivityRun = computed(
    () =>
      [...agentActivityRuns.value]
        .reverse()
        .find((run) => run.status === 'running' || run.status === 'stopping') ?? null,
  );

  function activityRun(runId?: string): AgentActivityRun | undefined {
    if (runId) return agentActivityRuns.value.find((run) => run.id === runId);
    return currentAgentActivityRun.value ?? undefined;
  }

  function startAgentActivityRun(sourceMessageId?: string, standalone = false): string {
    const id = `activity-${Date.now()}-${++activitySequence}`;
    agentActivityRuns.value.push({
      id,
      sourceMessageId:
        sourceMessageId ??
        [...messages.value].reverse().find((msg) => msg.role === 'user')?.id ??
        null,
      status: 'running',
      startedAt: Date.now(),
      standalone,
      steps: [],
    });
    return id;
  }

  function ensureActivityRun(runId?: string): AgentActivityRun {
    const existing = activityRun(runId);
    if (existing) return existing;
    const createdId = startAgentActivityRun(undefined, true);
    return activityRun(createdId)!;
  }

  function updateAgentStatus(agentId: string, runId?: string): string | undefined {
    const run = ensureActivityRun(runId);
    if (run.status === 'stopping') return undefined;
    const existing = [...run.steps]
      .reverse()
      .find((step) => step.agentId === agentId && step.status === 'running');
    if (existing) return existing.id;

    const occurrence = run.steps.filter((step) => step.agentId === agentId).length + 1;
    const step: AgentActivityStep = {
      id: `${run.id}:${agentId}:${occurrence}`,
      agentId,
      label: agentActivityLabel(agentId),
      status: 'running',
      startedAt: Date.now(),
      tools: [],
    };
    run.steps.push(step);
    return step.id;
  }

  function clearAgentStatus(agentId: string, error?: string, runId?: string) {
    const run = activityRun(runId);
    if (!run) return;
    const step = [...run.steps]
      .reverse()
      .find((entry) => entry.agentId === agentId && entry.status === 'running');
    if (!step) return;
    step.status = error ? 'failed' : 'completed';
    step.completedAt = Date.now();
    // GAME-05：失败原因跟着步骤留下（脱敏截断），回合收尾时据此归类给玩家看
    const detail = error ? sanitizeFailureDetail(error) : undefined;
    if (detail) step.error = detail;

    if (run.standalone && !run.steps.some((entry) => entry.status === 'running')) {
      finishAgentActivityRun(run.id, error ? 'failed' : 'completed');
    }
  }

  function recordAgentToolActivity(
    agentId: string,
    toolName: string,
    args: unknown,
    result: unknown,
    runId?: string,
  ) {
    const run = ensureActivityRun(runId);
    let step = [...run.steps]
      .reverse()
      .find((entry) => entry.agentId === agentId && entry.status === 'running');
    if (!step) {
      updateAgentStatus(agentId, run.id);
      step = [...run.steps]
        .reverse()
        .find((entry) => entry.agentId === agentId && entry.status === 'running');
    }
    if (!step) return;
    const sequence = step.tools.length + 1;
    step.tools.push(
      presentToolActivity(toolName, args, result, `${step.id}:tool:${sequence}`, Date.now()),
    );
  }

  function markAgentActivityStopping(runId: string) {
    const run = activityRun(runId);
    if (run?.status === 'running') run.status = 'stopping';
  }

  /**
   * @param error 回合级抛出的错误（GAME-05）。失败时据此或据第一个带原因的失败步骤
   *              归类出 `run.failure`；两者都没有时归为「未知」。
   */
  function finishAgentActivityRun(
    runId: string,
    status: 'completed' | 'failed' | 'cancelled',
    message?: string,
    error?: unknown,
  ) {
    const run = activityRun(runId);
    if (!run || ['completed', 'failed', 'cancelled'].includes(run.status)) return;
    const completedAt = Date.now();
    if (status === 'failed') {
      const failedStep = run.steps.find((step) => step.status === 'failed' && step.error);
      // 回合级抛错时，出错的多半是此刻还在跑的那一步
      const runningStep = [...run.steps].reverse().find((step) => step.status === 'running');
      run.failure =
        error !== undefined
          ? buildTurnFailure(error, (failedStep ?? runningStep)?.label)
          : failedStep
            ? buildTurnFailure(failedStep.error, failedStep.label)
            : { category: 'unknown' };
    }
    run.status = status;
    run.completedAt = completedAt;
    run.message = message;
    for (const step of run.steps) {
      if (step.status !== 'running') continue;
      step.status = status === 'completed' ? 'completed' : status;
      step.completedAt = completedAt;
    }
  }

  function clearAllAgentStatus() {
    agentActivityRuns.value = [];
  }

  // === UI 布局状态 (Phase 7e) ===
  const sidebarCollapsed = ref(false);
  const activeModal = ref<string | null>(null);
  // 📌 2026-09-13：`fullscreenStatus` / `toggleFullscreen` 已删除 —— 它们唯一的 UI 消费者
  // 是顶栏那颗全屏按钮（后来搬进游戏菜单，再后来连菜单项一起退役）。全应用零读点，
  // 留着就是「点一下什么都不会变」的死状态。要恢复全屏布局请重新设计（真正的
  // Fullscreen API 与这个纯布局布尔值不是一回事）。

  // 选项填充 — ChatFlow 点击选项 → InputBar 填入
  const pendingInput = ref('');

  function fillInput(text: string) {
    pendingInput.value = text;
  }
  function clearPendingInput() {
    pendingInput.value = '';
  }

  /** 是否已消费开场 Prompt（未消费 → 需要自动发送）
   *  注意：仅以 openingPromptConsumed 元数据为准，messages 长度不作为消费判定。
   *  因为创角流程可能会预先插入一条消息，但开场 prompt 仍应自动发送。 */
  const hasOpeningPromptConsumed = computed(() => {
    return activeSave.value?.metadata?.openingPromptConsumed === true;
  });

  /** 获取开场 Prompt 文本 */
  const openingPrompt = computed(() => {
    return activeSave.value?.metadata?.openingPrompt ?? null;
  });

  /** 最近 10 回合的 Agent 调试历史；当前回合永远是最后一条。 */
  const agentLogHistory = ref<DebugTurnRecord[]>([]);
  let debugPackPayload = getActivePackPayload();
  onScopeDispose(
    subscribePackRuntime(() => {
      const next = getActivePackPayload();
      if (next !== debugPackPayload) {
        debugPackPayload = next;
        agentLogHistory.value = [];
        ejsUiLog.value = [];
      }
    }),
  );
  const agentLog = computed(
    () => agentLogHistory.value[agentLogHistory.value.length - 1]?.entries ?? [],
  );
  let debugLogWriteQueue: Promise<void> = Promise.resolve();

  function queueDebugTurnWrite(turn: DebugTurnRecord): void {
    if (isProtectedContentInstalled()) return;
    const revision = getPackRuntimeRevision();
    let snapshot: DebugTurnRecord;
    try {
      // Pinia 把嵌套对象包成 Proxy，structuredClone 会直接抛 DataCloneError。
      // 调试导出本来就是 JSON 契约，按同一口径取不可变快照最稳妥。
      snapshot = JSON.parse(JSON.stringify(turn)) as DebugTurnRecord;
    } catch (error) {
      console.error('[game-store] 调试历史序列化失败:', error);
      return;
    }
    debugLogWriteQueue = debugLogWriteQueue
      .then(() => {
        if (revision === getPackRuntimeRevision() && !isProtectedContentInstalled())
          return saveDebugTurn(snapshot);
      })
      .catch((error) => console.error('[game-store] 调试历史持久化失败:', error));
  }

  async function flushAgentLogWrites(): Promise<void> {
    await debugLogWriteQueue;
  }

  function startAgentLogTurn(input: {
    id: string;
    saveId: string;
    turn: number;
    sourceMessageId?: string;
    startedAt?: number;
  }): void {
    if (!activeSaveId.value || activeSaveId.value !== input.saveId) return;
    const record: DebugTurnRecord = {
      id: input.id,
      saveId: input.saveId,
      turn: input.turn,
      sourceMessageId: input.sourceMessageId,
      status: 'running',
      startedAt: input.startedAt ?? Date.now(),
      entries: [],
    };
    agentLogHistory.value.push(record);
    if (agentLogHistory.value.length > 10) agentLogHistory.value.splice(0, 1);
    queueDebugTurnWrite(record);
  }

  /** 追加或补全一次 Agent 调用；只按 invocationId 更新，不再覆盖同名 Agent 的其他调用。 */
  function addAgentLogEntry(entry: DebugAgentEntry) {
    const turn = agentLogHistory.value.find((candidate) => candidate.id === entry.turnId);
    if (!turn) return;
    const existing = turn.entries.findIndex(
      (e: DebugAgentEntry) => e.invocationId === entry.invocationId,
    );
    if (existing >= 0) {
      turn.entries[existing] = entry;
    } else {
      turn.entries.push(entry);
    }
    queueDebugTurnWrite(turn);
  }

  /**
   * Story 上下文新模式（v2）的单回合诊断（分区 / 召回 / 资料选择 / 摘要补建）——
   * 按块合并进该回合的调试记录，随 debugTurns 一起落库与导出。找不到回合时静默忽略
   * （与 addAgentLogEntry 同口径：脱离回合的诊断没有可挂的地方）。
   */
  function recordStoryContextDebug(
    turnId: string,
    patch: Partial<NonNullable<DebugTurnRecord['storyContext']>>,
  ): void {
    const turn = agentLogHistory.value.find((candidate) => candidate.id === turnId);
    if (!turn) return;
    turn.storyContext = { ...(turn.storyContext ?? {}), ...patch };
    queueDebugTurnWrite(turn);
  }

  function finishAgentLogTurn(id: string, status: DebugTurnRecord['status']): void {
    const turn = agentLogHistory.value.find((candidate) => candidate.id === id);
    if (!turn || turn.status !== 'running') return;
    turn.status = status;
    turn.completedAt = Date.now();
    queueDebugTurnWrite(turn);
    // 实机测试指标：只投影元数据（不受 isProtectedContentInstalled 影响 —— 投影碰不到正文）
    void recordTurnEnd(turn);
  }

  /** 兼容手动清空当前回合；不会删除此前回合。 */
  function clearAgentLog() {
    const turn = agentLogHistory.value[agentLogHistory.value.length - 1];
    if (!turn) return;
    turn.entries = [];
    queueDebugTurnWrite(turn);
  }

  /**
   * 工坊 P2 (ADR-30 D5) — EJS 变量差量被体积护栏**整份拒绝**的诊断行。
   *
   * 存在的理由: 拒绝是静默的簿记失灵，只 toast 一次事后就查不到了；杜绝
   * 「状态机不动了，只能从剧情怪异反推」的最坏调试体验。**内存级、随会话丢弃**
   * （不落库、不进备份），随 DebugPanel 的 JSON 导出一起被带走。
   * 与 agentLog 不同，**不随每轮清空** —— 它是整局的累计计数。
   */
  const ejsVarsRejections = ref<
    Array<{ agentId: string; label: string; count: number; lastAt: number; lastSize: number }>
  >([]);

  /** 记一次 EJS 差量拒绝（同来源累加计数、刷新时间戳与体积） */
  function recordEjsVarsRejection(agentId: string, label: string, size: number) {
    const hit = ejsVarsRejections.value.find((r) => r.agentId === agentId);
    if (hit) {
      hit.count += 1;
      hit.lastAt = Date.now();
      hit.lastSize = size;
      return;
    }
    ejsVarsRejections.value.push({ agentId, label, count: 1, lastAt: Date.now(), lastSize: size });
  }

  /**
   * 世界书条目 EJS 求值失败、已回退原文注入的诊断行（工坊 P2 / 能力面 D8）。
   *
   * 存在的理由与 `ejsVarsRejections` 同源：**回退是静默的** —— 条目照常进提示词，
   * 只是没被求值，玩家看到的现象往往是「那段状态面板变成了一堆源码」或者干脆没反应，
   * 而 `console.warn` 没人会去翻。内存级、随会话丢弃、**整局累计不随轮清空**，
   * 随 DebugPanel 的 JSON 导出一起被带走。
   */
  const ejsFallbacks = ref<
    Array<{
      agentId: string;
      uid: string;
      bookName?: string;
      error: string;
      count: number;
      lastAt: number;
    }>
  >([]);

  /** 记一次 EJS 条目回退（同 agent+uid 累加计数） */
  function recordEjsFallback(
    agentId: string,
    entries: Array<{ uid: string; bookName?: string; error: string }>,
  ) {
    for (const e of entries) {
      const hit = ejsFallbacks.value.find((r) => r.agentId === agentId && r.uid === e.uid);
      if (hit) {
        hit.count += 1;
        hit.lastAt = Date.now();
        hit.error = e.error; // 留最近一次的错因（同条目换个错更值得看）
        continue;
      }
      ejsFallbacks.value.push({
        agentId,
        uid: e.uid,
        bookName: e.bookName,
        error: e.error,
        count: 1,
        lastAt: Date.now(),
      });
    }
  }

  /**
   * EJS `ui.log` 的环形缓冲（能力面 §3.11）—— **内容作者自己打的调试输出**。
   *
   * 之前它只活在 `GamePipeline` 的私有字段里，`getEjsDebugLog()` 全仓零调用点：
   * 收集了、没人读。store 这一份是唯一的家，DebugPanel 直接读。
   */
  const ejsUiLog = ref<string[]>([]);
  /** 会话级天花板（在能力面 §3.11 的每 pass 限频之外再加一道） */
  const EJS_UI_LOG_MAX = 512;

  /** 记一行 EJS `ui.log` 输出（超出上限丢最旧的） */
  function recordEjsUiLog(line: string) {
    ejsUiLog.value.push(line);
    if (ejsUiLog.value.length > EJS_UI_LOG_MAX) ejsUiLog.value.shift();
  }

  /**
   * 改写当前存档的 `metadata` 若干键并落库 —— **三个 UI 辅助字段写入口共用这一份**（Q-16）。
   *
   * ADR-21 的受控例外（P1-09）：`metadata` 里这几个是**纯 UI 辅助字段**，允许 UI 层
   * 直写，但必须走统一写入函数 + try/catch，不裸 `db.put`。AI 产生的存档变更仍必须走
   * `vars_update` 语义 op，不在此例外内。此前三个公开函数各写一份同形骨架，
   * 其中两个有并发保护、一个没有 —— 下一个 UI 辅助字段抄到哪份全看运气。
   *
   * 写完同步回内存 `saves`，否则 `activeSave` 仍是旧值，面板会显示成没改动。
   *
   * 🔴 `optimistic` **每个调用点显式给值，刻意没有默认值**：给一条本来没有重入风险的
   * 路径加上乐观写是行为变更而非等价重构（面板会短暂显示一个尚未落库的值）。
   * - `true`：在第一个 await **之前**写内存，用于要挡住「共享 Store 的第二条管线」
   *   重复启动的原子认领；失败时按 `updatedAt` 守卫回滚（期间被别人改过就不回滚，
   *   免得把新值也一起抹掉）。
   * - `false`：落库成功后才写内存，失败什么也不动。
   */
  async function patchSaveMetadataFor(
    saveId: string,
    patch: Record<string, unknown>,
    opts: { optimistic: boolean; failMessage: string },
  ): Promise<boolean> {
    const current = saves.value.find((save: SaveSlot) => save.id === saveId);
    if (!current) return false;

    const idx = saves.value.findIndex((save: SaveSlot) => save.id === current.id);
    if (opts.optimistic && idx < 0) return false;

    const previous = idx >= 0 ? saves.value[idx] : undefined;
    const clean = detach(current);
    clean.metadata = { ...(clean.metadata ?? {}), ...patch };
    clean.updatedAt = Date.now();

    if (opts.optimistic) saves.value[idx] = clean;
    try {
      await saveSaveSlot(clean);
      if (!opts.optimistic && idx >= 0) saves.value[idx] = clean;
      return true;
    } catch (err) {
      if (opts.optimistic && previous && saves.value[idx]?.updatedAt === clean.updatedAt) {
        saves.value[idx] = previous;
      }
      console.error(`[game-store] ${opts.failMessage}:`, err);
      return false;
    }
  }

  async function patchSaveMetadata(
    patch: Record<string, unknown>,
    opts: { optimistic: boolean; failMessage: string },
  ): Promise<boolean> {
    if (!activeSaveId.value) return false;
    return patchSaveMetadataFor(activeSaveId.value, patch, opts);
  }

  /** 改写本存档的世界书条目启用轴（`metadata.enabledWorldBookEntries`） */
  async function setEnabledWorldBookEntries(entries: string[]): Promise<boolean> {
    // 非乐观：这条路径没有重入风险，乐观写只会让面板短暂显示一个尚未落库的启用轴
    return patchSaveMetadata(
      { enabledWorldBookEntries: [...entries] },
      { optimistic: false, failMessage: '写入世界书启用轴失败' },
    );
  }

  /** 从扩展管理页改写指定存档的工坊启用轴，不要求该存档已进入游戏。 */
  async function setSaveEnabledWorldBookEntries(
    saveId: string,
    entries: string[],
  ): Promise<boolean> {
    return patchSaveMetadataFor(
      saveId,
      { enabledWorldBookEntries: [...entries] },
      { optimistic: false, failMessage: '写入指定存档的世界书启用轴失败' },
    );
  }

  /**
   * 改写指定存档的插件启用轴（`metadata.enabledPluginIds`，插件系统设计 §3.5）。
   * 启用非空时顺手置 `pluginHardened = true`（决策 8：一旦启用过插件，本存档的美化帧
   * 从此走加固模式）；🔴 永不清除 —— 停用全部插件后也保持加固。
   * 必须经 `patchSaveMetadataFor`：它整行写回内存里的存档，绕开会被下一次整行写覆盖。
   */
  async function setSaveEnabledPlugins(saveId: string, ids: string[]): Promise<boolean> {
    const patch: Record<string, unknown> = { enabledPluginIds: [...ids] };
    if (ids.length > 0) patch.pluginHardened = true;
    return patchSaveMetadataFor(saveId, patch, {
      optimistic: false,
      failMessage: '写入指定存档的插件启用轴失败',
    });
  }

  /**
   * 补齐粘滞加固（决策 8）：存档的 `enabledPluginIds` 非空、却没有 `pluginHardened` 时置真。
   * 导入或手改的存档可能只列了插件 id 而缺这一位 —— 进入存档与玩家（重新）确认启用时都要调。
   * 启用轴为空或已加固时不写库，直接返回 true；只有写库失败（或找不到存档）才返回 false。
   */
  async function ensureSaveHardened(saveId: string): Promise<boolean> {
    const save = saves.value.find((s: SaveSlot) => s.id === saveId);
    if (!save) return false;
    const ids = save.metadata?.enabledPluginIds ?? [];
    if (ids.length === 0 || save.metadata?.pluginHardened === true) return true;
    return patchSaveMetadataFor(
      saveId,
      { pluginHardened: true },
      { optimistic: false, failMessage: '写入指定存档的插件加固标记失败' },
    );
  }

  /** 在生成开始前原子认领开场 Prompt。 */
  async function markOpeningPromptConsumed(): Promise<boolean> {
    const current = activeSave.value;
    if (!current || current.metadata?.openingPromptConsumed) return false;
    // 乐观：内存要在第一个 await 之前就位，否则共享 Store 的第二条管线会重复启动
    return patchSaveMetadata(
      { openingPromptConsumed: true },
      { optimistic: true, failMessage: '标记开场 Prompt 失败' },
    );
  }

  /**
   * 归还开场 Prompt 认领。
   *
   * 只在「这一轮什么正文都没产出」时用：认领发生在长管线之前，API 一次抽风就会把
   * 开场永久烧掉 —— 玩家拿到一个只有自己那句话、没有任何叙事、也没法重来的存档。
   * 归还之后重挂载会重跑开场；调用方负责保证不会重复插同一条用户消息。
   */
  async function releaseOpeningPromptClaim(saveId = activeSaveId.value): Promise<boolean> {
    if (!saveId) return false;
    const generation = loadGeneration;
    try {
      const restored = await withSaveWriteLock(saveId, async () => {
        const db = getDatabase();
        return db.transaction('rw', db.saves, db.messages, async () => {
          const save = await db.saves.get(saveId);
          if (!save?.metadata?.openingPromptConsumed) return null;
          const narrative = await db.messages
            .where('saveId')
            .equals(saveId)
            .filter((msg) => msg.role === 'assistant')
            .first();
          if (narrative) return null;
          save.metadata.openingPromptConsumed = false;
          save.updatedAt = Date.now();
          await db.saves.put(save);
          return save;
        });
      });
      if (!restored) return false;
      if (isCurrentSave(saveId, generation)) {
        const index = saves.value.findIndex((save) => save.id === saveId);
        if (index >= 0) saves.value[index] = restored;
      }
      return true;
    } catch (err) {
      console.error('[GameStore] 归还开场 Prompt 认领失败:', err);
      return false;
    }
  }

  // === 选项管理 ===
  /** vars_update 解析出的行动选项 */
  const pendingOptions = ref<string[]>([]);

  /** 设置行动选项（供 GamePipeline 回调使用） */
  function setPendingOptions(options: string[]) {
    pendingOptions.value = options;
  }

  // === 背包聚焦 — 持有物点击 → 打开背包并选中该物品 ===
  const pendingItemFocus = ref<{
    category: 'inventory' | 'equipment' | 'skills';
    itemName: string;
  } | null>(null);

  function focusItem(category: 'inventory' | 'equipment' | 'skills', itemName: string) {
    pendingItemFocus.value = { category, itemName };
    activeModal.value = 'items';
  }
  function clearItemFocus() {
    pendingItemFocus.value = null;
  }

  function toggleSidebar() {
    sidebarCollapsed.value = !sidebarCollapsed.value;
  }
  function showModal(id: string) {
    activeModal.value = id;
  }
  function closeModal() {
    activeModal.value = null;
  }

  /** 预览/测试注入：供 Ctrl+Shift+T 直接灌入 characters 与 saveProfile，不绕 IndexedDB。
   *  采用合并语义而非替换，避免覆盖从 IndexedDB 加载的真实存档数据。 */
  function hydratePreview(payload: { characters?: any[]; saveProfile?: any }) {
    if (payload.characters) {
      const existingMap = new Map(characters.value.map((c) => [c.id, c]));
      for (const c of payload.characters) {
        const existing = existingMap.get(c.id);
        if (existing) {
          // 已有角色 → 合并覆盖字段（mock 只带 id/name/race/tier/location/customFields，不会破坏属性/装备/背包）
          Object.assign(existing, c);
        } else if (c.type === 'player') {
          // Mock 玩家：只更新真实玩家的 location，不添加假玩家
          const realPlayer = characters.value.find((rp) => rp.type === 'player');
          if (realPlayer) {
            if (c.location) realPlayer.location = c.location;
            if (c.customFields) {
              realPlayer.customFields = { ...realPlayer.customFields, ...c.customFields };
            }
          }
        } else {
          // 新 NPC → 追加
          characters.value.push(c as CharacterState);
        }
      }
    }
    if (payload.saveProfile) {
      // 浅合并：保留真实 fp/quests 等字段，只覆盖 mock 提供的 gameTime/news/worldFlags
      saveProfile.value = { ...saveProfile.value, ...payload.saveProfile } as SaveProfile;
    }
  }

  // === 消息管理 ===
  let turnCounter = 0;

  /** 持久化单条消息到 IndexedDB */
  async function persistMessage(msg: ChatMessage) {
    const saveId = msg.saveId;
    if (!saveId) {
      // 规范 §10: 消息 saveId 必填；无活跃存档时拒绝写入，避免产生永不召回的孤儿消息 (#13)
      console.error(
        '[game-store] persistMessage 拒绝: activeSaveId 为空，消息未持久化:',
        msg.content.slice(0, 50),
      );
      return;
    }
    try {
      // 🔴 切断 Vue Proxy（Q-16）：消息带 storyGameTime / stage / stateUpdates / systemEvent
      //    等嵌套字段时，store 里那份是深代理，只展开一层会让 Dexie 抛 DataCloneError
      const snapshot = detach({ ...msg, saveId });
      await withSaveWriteLock(saveId, async () => {
        if (!(await getSave(saveId))) return;
        await saveMessage(snapshot);
      });
    } catch (err) {
      console.error('[game-store] 消息持久化失败:', err);
    }
  }

  /** 从 IndexedDB 恢复消息到内存（始终覆写，无消息时清空） */
  async function restoreMessages(saveId = activeSaveId.value) {
    if (!saveId || saveId !== activeSaveId.value) return;
    const generation = loadGeneration;
    try {
      const restored = await getMessages(saveId);
      if (!isCurrentSave(saveId, generation)) return;
      messages.value = restored;
    } catch (err) {
      console.error('[game-store] 恢复消息失败:', err);
      if (isCurrentSave(saveId, generation)) messages.value = [];
    }
  }

  /**
   * 追加一条消息，**并把它交回调用方**。
   *
   * 返回值不是装饰：情景插画按 `(saveId, messageId, occurrence)` 反查挂回正文（图像
   * 生成 D2），所以刚产出这条 assistant 消息的那一方必须拿得到它的 `id` 与 `turn`。
   * 从 `messages` 末尾去捞是个会随时被别的写入者破坏的假设。
   */
  function addMessage(
    content: string,
    role: 'user' | 'assistant',
    markers: Pick<
      ChatMessage,
      'storyTurnStatus' | 'storyTurnKey' | 'diagnostic' | 'storyGameTime' | 'stage'
    > = {},
  ): ChatMessage {
    const msg: ChatMessage = {
      id: crypto.randomUUID(),
      role,
      content,
      timestamp: Date.now(),
      saveId: activeSaveId.value ?? undefined,
      turn: role === 'user' ? ++turnCounter : turnCounter,
      ...markers,
    };
    if (msg.storyTurnStatus && (role === 'user' || !msg.storyTurnKey)) msg.storyTurnKey = msg.id;
    messages.value.push(msg);
    // 异步持久化（不阻塞 UI）。`void` 是显式的「发射后不管」——
    // persistMessage 自己 try/catch 到底，不会拒绝。
    void persistMessage(msg);
    return msg;
  }

  /** 来源完整匹配后更新正式状态；排队期间取消/替换/切档不能迟到接纳或复活消息。 */
  async function setStoryTurnStatus(
    source: readonly ChatMessage[],
    status: NonNullable<ChatMessage['storyTurnStatus']>,
    turnKey: string,
    isCurrent: () => boolean,
    onCommitStart?: () => void,
  ): Promise<boolean> {
    const saveId = source[0]?.saveId;
    if (!saveId || source.length === 0) return false;
    const snapshot: ChatMessage[] = JSON.parse(JSON.stringify(source));
    return withSaveWriteLock(saveId, async () => {
      const db = getDatabase();
      return db.transaction('rw', db.saves, db.messages, async () => {
        if (!isCurrent() || activeSaveId.value !== saveId || !(await db.saves.get(saveId)))
          return false;
        const rows = await db.messages.bulkGet(snapshot.map((m) => m.id));
        if (
          rows.some(
            (row, i) =>
              !row ||
              row.saveId !== saveId ||
              row.role !== snapshot[i].role ||
              row.content !== snapshot[i].content,
          )
        )
          return false;
        if (!isCurrent()) return false;
        // 这是实际正式接纳提交边界，不是网络完成或排队开始。
        onCommitStart?.();
        await db.messages.bulkPut(
          rows.map((row, i) => ({
            ...row!,
            storyTurnStatus: status,
            storyTurnKey: turnKey,
            ...(snapshot[i].storyGameTime ? { storyGameTime: snapshot[i].storyGameTime } : {}),
          })),
        );
        if (activeSaveId.value === saveId) {
          for (const original of snapshot) {
            const message = messages.value.find((m) => m.id === original.id);
            if (message && message.content === original.content) {
              message.storyTurnStatus = status;
              message.storyTurnKey = turnKey;
              if (original.storyGameTime) message.storyGameTime = { ...original.storyGameTime };
            }
          }
        }
        return true;
      });
    });
  }

  function addSystemMessage(systemEvent: import('@engine/types/types').SystemEvent): void {
    const msg: ChatMessage = {
      id: crypto.randomUUID(),
      role: 'system',
      content: systemEvent.narrative,
      timestamp: Date.now(),
      saveId: activeSaveId.value ?? undefined,
      turn: turnCounter,
      systemEvent,
    };
    messages.value.push(msg);
    void persistMessage(msg);
  }

  // === 动作 ===
  async function loadSaves() {
    saves.value = await getSaves();
  }

  /**
   * 存档改名的命名写入口。
   *
   * 🔴 不拿 `saves` 里那份整档写回：那是 Pinia 深代理（嵌套 `metadata` 会让 Dexie 抛
   *    DataCloneError），而且是陈旧整档 —— 管线此后推进的 totalTurns 等会被抹回旧值。
   *    所以在写锁内重读一份新鲜行、只改名字（同 persistFocusQuest 的「锁内重读窄写」）。
   * 存档不存在时抛错，由调用方提示。
   */
  async function renameSave(saveId: string, name: string): Promise<void> {
    await withSaveWriteLock(saveId, async () => {
      const fresh = await getSave(saveId);
      if (!fresh) throw new Error('找不到这个存档');
      await saveSaveSlot({ ...fresh, name });
    });
  }

  async function loadSave(saveId: string): Promise<boolean> {
    clearActive();
    const generation = loadGeneration;
    let projection: Awaited<ReturnType<typeof readTimelineProjection>>;
    let debugTurns: Awaited<ReturnType<typeof getDebugTurns>>;
    try {
      projection = await readTimelineProjection(saveId);
      if (generation !== loadGeneration) return false;
      debugTurns = await getDebugTurns(saveId);
      if (generation !== loadGeneration) return false;
    } catch (err) {
      logEngine('info', 'save', 'save.load.failed', () => ({ error: String(err) }), { saveId });
      throw err;
    }

    applyTimelineProjection(saveId, projection);
    agentLogHistory.value = isProtectedContentInstalled() ? [] : debugTurns;
    logEngine(
      'info',
      'save',
      'save.load',
      () => ({ turn: projection.turn, messages: projection.messages.length }),
      { saveId },
    );
    return true;
  }

  // 切档与快照恢复都整表替换；调试记录只在切档时重载。轻量回读另走 refreshFromDb。
  function applyTimelineProjection(
    saveId: string,
    projection: Awaited<ReturnType<typeof readTimelineProjection>>,
  ) {
    activeSaveId.value = saveId;
    saves.value = [projection.save];
    characters.value = projection.characters;
    recentMemories.value = projection.memories;
    activePlotEvents.value = projection.plotEvents;
    plotOutline.value = projection.outline;
    saveProfile.value = projection.profile;
    messages.value = projection.messages;
    turnCounter = projection.turn;
  }

  async function readTimelineProjection(saveId: string) {
    const [save, chars, mems, events, profile, outline, restoredMessages] = await Promise.all([
      getSave(saveId),
      getCharacters(saveId),
      getMemories(saveId),
      getPlotEvents(saveId),
      getSaveProfile(saveId),
      getLatestPlotOutline(saveId),
      getMessages(saveId),
    ]);
    if (!save) throw new Error(`Save ${saveId} not found after timeline restore`);

    const restoredCharacters = (await normalizePlayerProgression(chars as CharacterState[])) ?? [];
    const lastMessage = restoredMessages
      .filter((message) => message.role === 'user' || message.role === 'assistant')
      .pop();

    return {
      save,
      characters: restoredCharacters,
      memories: (mems as MemoryRecord[]) ?? [],
      plotEvents: (events as PlotEvent[]) ?? [],
      profile: (profile as SaveProfile) ?? null,
      outline: (outline as PlotOutline) ?? null,
      messages: restoredMessages,
      turn: lastMessage?.turn ?? 0,
    };
  }

  /** 🆕 轻量回读：管线跑完后 StateManager / 侧链直接写了 Dexie，
   *  把 DB 里更新后的 save.metadata / characters / saveProfile 同步回内存。
   *  不动 messages / agentLog / combat 等 UI 态（与 loadSave 的全量重载区分开）。 */
  async function refreshFromDb(saveId = activeSaveId.value) {
    if (!saveId || saveId !== activeSaveId.value) return;
    const generation = loadGeneration;
    try {
      const [save, dbChars, profile, outline, dbPlotEvents] = await Promise.all([
        getSave(saveId),
        getCharacters(saveId), // M6: saveId 索引查询（M1 建索引；侧链 NPC 由 applyAddCharacter 注入 saveId）
        getSaveProfile(saveId),
        getLatestPlotOutline(saveId),
        getPlotEvents(saveId),
      ]);

      if (!isCurrentSave(saveId, generation)) return;
      await normalizePlayerProgression(dbChars as CharacterState[]);
      if (!isCurrentSave(saveId, generation)) return;

      // 1. save.metadata（totalTurns / openingPromptConsumed 等）
      if (save) {
        const idx = saves.value.findIndex((s: SaveSlot) => s.id === save.id);
        if (idx >= 0) saves.value[idx] = save;
        else saves.value.push(save);
      }

      // 2. characters：合并语义 —— DB 版本覆盖同 id 内存版本（拿到最新背包/装备/资源），
      //    DB 里属于本存档但内存没有的角色追加（查询已按 saveId 索引预过滤）；内存独有的（预览注入等）保留。
      //    先做旧档经验保底归一化（就地改 + 有变化落库），这样合并进内存的也是归一化后的数。
      const dbById = new Map((dbChars as CharacterState[]).map((c) => [c.id, c]));
      characters.value = characters.value.map((c) => dbById.get(c.id) ?? c);
      const memIds = new Set(characters.value.map((c) => c.id));
      for (const c of dbChars as CharacterState[]) {
        if (!memIds.has(c.id)) {
          characters.value.push(c);
        }
      }

      // 3. saveProfile（gameTime / fp / quests / news）
      if (profile) saveProfile.value = profile as SaveProfile;

      // 4. 剧情大纲 + 事件回读（post_check 落库后 PlotPanel 需要最新态）
      if (outline) plotOutline.value = outline as PlotOutline;
      if (dbPlotEvents) activePlotEvents.value = dbPlotEvents as PlotEvent[];
    } catch (err) {
      console.error('[game-store] refreshFromDb 失败:', err);
    }
  }

  /**
   * 会话运行时清空的世代号：`clearSessionRuntime` 每跑一次加一（切存档、离开存档上下文、
   * 时间线恢复都算）。只放内存的会话态（如变量修改器撤销栈，见 state-edit-store）据此同步清空。
   */
  const sessionEpoch = ref(0);

  function clearSessionRuntime() {
    clearAllAgentStatus();
    archiveRefinement.value = createIdleArchiveRefinementState(null);
    isGenerating.value = false;
    characters.value = [];
    messages.value = [];
    recentMemories.value = [];
    activePlotEvents.value = [];
    plotOutline.value = null;
    saveProfile.value = null;
    pendingInput.value = '';
    pendingOptions.value = [];
    pendingItemFocus.value = null;
    activeModal.value = null;
    ejsVarsRejections.value = [];
    ejsFallbacks.value = [];
    ejsUiLog.value = [];
    exitCombat();
    sessionEpoch.value++;
    turnCounter = 0;
  }

  function clearActive() {
    invalidatePendingLoads();
    clearSessionRuntime();
    agentLogHistory.value = [];
    activeSaveId.value = null;
  }

  /** 时间线恢复的三个入口（回退 / 恢复快照 / 重开战斗）；只用于引擎日志 */
  type TimelineRestoreKind = 'rollback' | 'snapshot' | 'restart-combat';

  async function restoreTimeline(
    snapshotId: string,
    kind: TimelineRestoreKind,
  ): Promise<TimelineRestoreResult> {
    const saveId = activeSaveId.value;
    const result = await restoreTimelineUnlogged(snapshotId);
    logEngine(
      'info',
      'save',
      'timeline.restore',
      () => ({
        kind,
        snapshotId,
        status: result.status,
        ...('continuation' in result ? { continuation: result.continuation } : {}),
        ...('error' in result ? { error: result.error } : {}),
      }),
      saveId ? { saveId } : undefined,
    );
    return result;
  }

  async function restoreTimelineUnlogged(snapshotId: string): Promise<TimelineRestoreResult> {
    const saveId = activeSaveId.value;
    if (!saveId) return { status: 'rejected', error: '无活跃存档' };
    if (isGenerating.value) return { status: 'rejected', error: '生成进行中，无法恢复' };
    if (isAgentCombat.value) return { status: 'rejected', error: '战斗进行中，无法恢复' };

    const generation = loadGeneration;
    const switched = (): TimelineRestoreResult => ({
      status: 'restored',
      continuation: 'save-switched',
      warning:
        activeSaveId.value === saveId
          ? '时间线已恢复，存档已重新打开，请重新读取最新进度'
          : '时间线已恢复；当前已切换到其他存档',
    });
    isGenerating.value = true;
    let authorityRestored = false;
    try {
      const manager = await loadStateManager(saveId);
      if (!isCurrentSave(saveId, generation))
        return { status: 'rejected', error: '存档已切换，请重新选择快照' };
      const result = await manager.restoreSnapshot(snapshotId);
      if (!result.success) {
        return { status: 'rejected', error: result.errors.join('; ') || '恢复快照失败' };
      }
      authorityRestored = true;

      invalidatePromptSession(saveId);

      if (!isCurrentSave(saveId, generation)) return switched();
      const projection = await readTimelineProjection(saveId);
      if (!isCurrentSave(saveId, generation)) return switched();

      clearSessionRuntime();
      applyTimelineProjection(saveId, projection);
      timelineRestoreSeq.value += 1;

      return { status: 'restored', continuation: 'same-save' };
    } catch (err) {
      if (!authorityRestored) {
        console.error('[game-store] 时间线恢复失败:', err);
        return {
          status: 'rejected',
          error: err instanceof Error ? err.message : '恢复快照失败',
        };
      }

      if (!isCurrentSave(saveId, generation)) return switched();
      console.error('[game-store] 时间线恢复后的投影重载失败:', err);
      clearActive();
      return {
        status: 'projection-failed',
        error: '时间线已恢复，但界面重载失败，请重新进入存档',
      };
    } finally {
      if (isCurrentSave(saveId, generation)) isGenerating.value = false;
    }
  }

  /**
   * 花掉 1 点自由属性点（玩家在状态总览里点「+」）。
   *
   * 本层只做「谁」的解析与回读：校验（有没有点 / 到没到层级上限）与落库全在引擎的
   * `allocateAttributePoint` 里（ADR-11 数值规则归 Code、ADR-21 写入走 StateManager）。
   * 成功后走 `refreshFromDb()` —— 引擎直写 Dexie，不回读的话面板上的属性与剩余点数
   * 都还是旧值，玩家会以为点了没反应。
   *
   * 失败原因原样交回调用方（组件转 toast），本层不自己弹提示。
   */
  async function allocateAttrPoint(
    attr: AllocatableAttr,
  ): Promise<{ ok: boolean; error?: string }> {
    const saveId = activeSaveId.value;
    if (!saveId) return { ok: false, error: '无活跃存档' };
    const playerName = player.value?.name;
    if (playerName === undefined) return { ok: false, error: '找不到主角' };
    const generation = loadGeneration;

    try {
      const { allocateAttributePoint } = await import('@engine/character/attribute-allocation');
      const result = await allocateAttributePoint(saveId, playerName, attr);
      if (result.ok && isCurrentSave(saveId, generation)) await refreshFromDb(saveId);
      return result;
    } catch (err) {
      console.error('[game-store] 分配自由属性点失败:', err);
      return { ok: false, error: '属性点分配失败' };
    }
  }

  /**
   * 玩家主动修订当前存档的叙事人设。
   *
   * 引擎负责锁内重读与窄字段落库；本层只做运行态守卫，并在成功后接入引擎返回的
   * 权威角色。这里不失效 prompt session —— 下一次组装会用现有投影产生最小 Delta。
   */
  async function updatePlayerPersona(persona: string): Promise<PlayerPersonaUpdateResult> {
    const saveId = activeSaveId.value;
    if (!saveId) return { ok: false, error: '无活跃存档' };
    const generation = loadGeneration;
    const blockedReason = () => {
      if (!isCurrentSave(saveId, generation)) return '存档已切换，请重新编辑人设';
      if (!player.value) return '找不到主角';
      if (isGenerating.value) return '当前回合生成中，暂时无法编辑人设';
      if (isInCombat.value) return '战斗结束后才能编辑人设';
    };

    try {
      const blocked = blockedReason();
      if (blocked) return { ok: false, error: blocked };
      const manager = await loadStateManager(saveId);
      const changed = blockedReason();
      if (changed) return { ok: false, error: changed };
      const result = await manager.updatePlayerPersona(persona);
      if (!result.ok || !isCurrentSave(saveId, generation)) return result;

      const index = characters.value.findIndex((char) => char.id === result.character.id);
      if (index >= 0) characters.value.splice(index, 1, result.character);
      if (result.changed) {
        const latest = await getSaves();
        if (isCurrentSave(saveId, generation)) saves.value = latest;
      }
      return result;
    } catch (error) {
      console.error('[game-store] 玩家人设保存失败:', error);
      return { ok: false, error: '人设保存失败，请重试' };
    }
  }

  // === 快照回退 (快照面板 + 右键回退重发) ===

  /** 右键「回退」：撤回当前回合 → 恢复上一轮快照 + 把这轮玩家输入回填输入框。
   *  回退后原样发送 = 重新生成；编辑后发送 = 编辑重发。
   *  不可回退（最早回合/生成中/润色中/战斗中/无存档/无快照）时返回 rejected。
   *  `refillInput: false`：「重新生成」用 —— 调用方拿着原输入直接走发送缝，不回填输入框
   *  （回填了再发送，那句话会在新回合跑完后还留在输入框里）。 */
  async function rollbackOneTurn(
    options: { refillInput?: boolean } = {},
  ): Promise<TimelineRestoreResult> {
    const saveId = activeSaveId.value;
    const generation = loadGeneration;
    if (!saveId) return { status: 'rejected', error: '无活跃存档' };
    if (isGenerating.value) return { status: 'rejected', error: '生成进行中，无法回退' };
    if (isRewriting.value) return { status: 'rejected', error: '正在润色正文，稍后再回退' };
    if (isAgentCombat.value) return { status: 'rejected', error: '战斗进行中，无法回退' };

    // 当前回合 = 最新一条 user 消息（删除前先捕获其输入）
    const userMsgs = messages.value.filter((m) => m.role === 'user');
    const currentUserMsg = userMsgs[userMsgs.length - 1];
    if (!currentUserMsg) return { status: 'rejected', error: '已是最早回合，无可回退' };
    const currentTurn = currentUserMsg.turn ?? 0;
    const capturedInput = currentUserMsg.content;

    // 找上一轮快照（turn <= currentTurn-1 中最新者；快照 turn = 已完成回合数）
    const prevTargetTurn = currentTurn - 1;
    if (prevTargetTurn < 1) return { status: 'rejected', error: '已是最早回合，无可回退' };
    const snapshots = await getSnapshots(saveId);
    if (!isCurrentSave(saveId, generation))
      return { status: 'rejected', error: '存档已切换，无法回退' };
    const prevSnapshot = snapshots
      .filter((s) => s.turn <= prevTargetTurn)
      .sort((a, b) => b.turn - a.turn)[0];
    if (!prevSnapshot) return { status: 'rejected', error: '找不到上一轮快照' };

    const result = await restoreTimeline(prevSnapshot.id, 'rollback');
    if (result.status === 'restored') recordPlayerAction('rollback', saveId);
    if (
      result.status === 'restored' &&
      result.continuation === 'same-save' &&
      isCurrentSave(saveId, generation) &&
      options.refillInput !== false
    ) {
      fillInput(capturedInput);
    }
    return result;
  }

  /** 快照面板「恢复」：恢复到指定历史快照（不回填输入，从该点继续游戏）。 */
  async function restoreToSnapshot(snapshotId: string): Promise<TimelineRestoreResult> {
    const saveId = activeSaveId.value;
    const result = await restoreTimeline(snapshotId, 'snapshot');
    if (result.status === 'restored') recordPlayerAction('restore_snapshot', saveId);
    return result;
  }

  /** 旧档手动操作只提交一条补丁。切档后写入仍归原档，迟到的回读不能替换新档角色。 */
  async function commitManualPatch(patch: StatePatch): Promise<{ ok: boolean; error?: string }> {
    const saveId = activeSaveId.value;
    if (!saveId) return { ok: false, error: '无活跃存档' };
    const generation = loadGeneration;
    const manager = await loadStateManager(saveId).catch(() => null);
    if (!manager) return { ok: false, error: '存档模块加载失败，请重试' };
    const result = await manager.commitChatState([patch]);
    if (!result.success) return { ok: false, error: result.errors.join('; ') };
    if (!isCurrentSave(saveId, generation)) return { ok: true };
    if (patch.op === 'remove_character') {
      // refreshFromDb 合并角色，删除需要整表替换。
      const rows = await getCharacters(saveId);
      if (isCurrentSave(saveId, generation)) characters.value = rows as CharacterState[];
    } else {
      await refreshFromDb(saveId);
    }
    return { ok: true };
  }

  /**
   * 丢弃/删除一件物品（含装备）。经 commitChatState 走 remove_item op，
   * 数量扣到 0 自动移除条目。改名/装备进背包等关联由引擎处理。
   */
  async function removeItem(
    itemName: string,
    quantity = 1,
  ): Promise<{ ok: boolean; error?: string }> {
    return commitManualPatch({
      op: 'remove_item',
      target: `characters.${player.value?.name ?? ''}`,
      value: { name: itemName, quantity },
    });
  }

  /** 删除一个技能（按名）。 */
  async function removeSkill(skillName: string): Promise<{ ok: boolean; error?: string }> {
    return commitManualPatch({
      op: 'remove_skill',
      target: `characters.${player.value?.name ?? ''}`,
      value: { name: skillName },
    });
  }

  /**
   * 就地覆盖一条消息的正文并落库（正文润色的写回口）。
   *
   * 🔴 只改 `content`，id/role/turn/timestamp 一律不动 —— 它是同一条消息的改写，
   *    不是新消息。原文可由既有快照/时间线回退找回（每回合自动打快照）。
   */
  async function replaceMessageContent(messageId: string, content: string): Promise<void> {
    const index = messages.value.findIndex((m) => m.id === messageId);
    if (index < 0) return;
    const next: ChatMessage = { ...messages.value[index], content };
    messages.value.splice(index, 1, next);
    await persistMessage(next);
  }

  /**
   * 正文润色（手动）：把一条 assistant 消息的正文交给「正文润色」侧链改写，成功后就地覆盖。
   *
   * 🔴 实现走注入缝（GamePipeline.rewriteProseText），store 不直接碰引擎装配。
   */
  async function rewriteProse(
    messageId: string,
  ): Promise<{ ok: boolean; reason?: string; warning?: string }> {
    if (!activeSaveId.value) return { ok: false, reason: '无活跃存档' };
    if (!rewriteProseImpl) return { ok: false, reason: '游戏管线未就绪' };
    // 🔴 GAME-07：一次只润色一段（重复点击 = 重复付费），回合生成中也不润色
    if (isRewriting.value) return { ok: false, reason: '正在润色，请等这一次完成' };
    if (isGenerating.value) return { ok: false, reason: '回合生成中，稍后再润色' };
    const msg = messages.value.find((m) => m.id === messageId);
    if (!msg || msg.role !== 'assistant') return { ok: false, reason: '只能润色正文消息' };
    if (!msg.content.trim()) return { ok: false, reason: '这条消息没有可改写的正文' };
    const saveId = activeSaveId.value;
    isRewriting.value = true;
    try {
      const result = await rewriteProseImpl(msg.content);
      if (!result.ok || !result.text) return { ok: false, reason: result.reason ?? '润色失败' };
      // 润色期间切了存档：结果属于旧存档，丢掉（不往新存档的同 id 消息上写）
      if (activeSaveId.value !== saveId) return { ok: false, reason: '存档已切换，润色结果已丢弃' };
      const current = messages.value.find((m) => m.id === messageId);
      if (!current) return { ok: false, reason: '这条消息已不在当前时间线上' };
      // 🔴 原文留在消息上可还原；多次润色只保留**第一次**润色前的原文
      await writeMessage(messageId, {
        content: result.text,
        preRewriteContent: current.preRewriteContent ?? current.content,
      });
      recordPlayerAction('prose_rewrite', activeSaveId.value);
      return { ok: true, ...(result.warning ? { warning: result.warning } : {}) };
    } finally {
      isRewriting.value = false;
    }
  }

  /**
   * 「还原润色前」（GAME-07）：把正文换回润色前的原文并删掉备份字段。
   * 没有备份（从没润色过 / 已还原）时什么都不做并返回 false。
   */
  async function restorePreRewrite(messageId: string): Promise<boolean> {
    if (isRewriting.value || isGenerating.value) return false;
    const msg = messages.value.find((m) => m.id === messageId);
    if (!msg || msg.preRewriteContent === undefined) return false;
    await writeMessage(messageId, { content: msg.preRewriteContent, preRewriteContent: undefined });
    return true;
  }

  /** 就地改一条消息的若干字段并落库；值为 undefined 的字段从消息上删掉（不留 undefined 键） */
  async function writeMessage(
    messageId: string,
    changes: Partial<Pick<ChatMessage, 'content' | 'preRewriteContent'>>,
  ): Promise<void> {
    const index = messages.value.findIndex((m) => m.id === messageId);
    if (index < 0) return;
    const next: ChatMessage = { ...messages.value[index] };
    for (const [key, value] of Object.entries(changes) as [
      keyof typeof changes,
      string | undefined,
    ][]) {
      if (value === undefined) delete next[key];
      else next[key] = value;
    }
    messages.value.splice(index, 1, next);
    await persistMessage(next);
  }

  /**
   * 🆕 自动存档（2026-10-05）：把当前活表状态覆写进「本轮那张 turn 快照」。
   *
   * 🔴 实现走注入缝（GamePage 挂 `GamePipeline.autosaveCurrentTurn`）；生成中 / 战斗中
   *    不写（活表正被管线改，等静默了再写）。失败只记日志，不影响游玩。
   * 🔴 由 `useAutosave` 的定时器调用 —— 它监听活表改动，所以「任何手动操作」都无需
   *    逐个 hook 就会在静默数秒后被吸进本轮快照。
   */
  async function runAutosave(): Promise<void> {
    if (!activeSaveId.value) return;
    if (isGenerating.value || isAgentCombat.value) return;
    if (!autosaveImpl) return;
    try {
      await autosaveImpl();
    } catch (err) {
      console.warn('[game-store] 自动存档失败（不影响游玩）:', err);
    }
  }

  /**
   * 手动落位：把玩家的位置路径改成某个地块名（势力地图「设为当前位置」唯一写入口）。
   *
   * 🔴 **只提交一条 `set_location`，绝不自己写 `worldFlags.map`**：地块是位置路径的
   *    **投影**（ADR-31 / 裁定 §12-1），而那次投影由 `applySetLocation` 里的
   *    `syncMapLocation` 钩子在**位置路径落库之后**做（含 packStamp 自愈与「只跟玩家」
   *    那两条）。在这里顺手补一份 `lastTileId` 是很诱人的 —— 那等于开第二条写路径，
   *    写的还是一个没有 patch 背书的派生态：换包自愈、快照回退都会与它打架，且不报错。
   * 🔴 值是**地块名**不是 id：AI 与存档里的位置一律按名字说话（§8.3），
   *    落位再经 `placeBindings` 解回地块 —— 这也是一次地图点击**诚实的粒度**。
   */
  async function setPlayerLocation(tileName: string): Promise<{ ok: boolean; error?: string }> {
    if (!activeSaveId.value) return { ok: false, error: '无活跃存档' };
    const name = typeof tileName === 'string' ? tileName.trim() : '';
    if (name.length === 0) return { ok: false, error: '地块名为空' };
    const playerName = player.value?.name ?? '';
    if (playerName.length === 0) return { ok: false, error: '没有玩家角色' };

    return commitManualPatch({
      op: 'set_location',
      target: `characters.${playerName}`,
      value: name,
    });
  }

  /**
   * 删除一个角色（按名）。用于清理龙套/NPC。
   * 🔴 只删角色行本身，不清理记忆/剧情关联（用户意图是删龙套，非清除叙事痕迹）。
   * 🔴 成功后**整表替换**内存角色：refreshFromDb 是合并语义，删掉的角色不会从内存消失。
   */
  async function removeCharacter(characterName: string): Promise<{ ok: boolean; error?: string }> {
    if (!activeSaveId.value) return { ok: false, error: '无活跃存档' };
    if (player.value?.name === characterName) return { ok: false, error: '不能删除玩家角色' };
    return commitManualPatch({ op: 'remove_character', target: `characters.${characterName}` });
  }

  /**
   * 调试面板「下回合触发」：把一条随机事件按 forced 塞进候选池（开发者模式专用）。
   *
   * 校验与落库全在引擎的 `devForceArmRandomEvent`（ADR-21 唯一写入口）；本层只解析「谁」
   * 并回读 —— 不回读的话调试面板上那条「在池」标记要等下一次时间推进才亮，
   * 而这个按钮的全部价值就是**立刻**看到它进池了。
   */
  async function devArmRandomEvent(name: string): Promise<{ ok: boolean; error?: string }> {
    const saveId = activeSaveId.value;
    if (!saveId) return { ok: false, error: '无活跃存档' };
    const generation = loadGeneration;
    try {
      const sm = await loadStateManager(saveId);
      const result = await sm.devForceArmRandomEvent(name);
      if (result.ok && isCurrentSave(saveId, generation)) await refreshFromDb(saveId);
      return result;
    } catch (err) {
      console.error('[game-store] 随机事件调试入池失败:', err);
      return { ok: false, error: '调试入池失败' };
    }
  }

  return {
    saves,
    activeSaveId,
    activeSave,
    characters,
    player,
    npcs,
    messages,
    isGenerating,
    recentMemories,
    activePlotEvents,
    plotOutline,
    isInCombat,
    isAgentCombat,
    generationMode,
    directCombat,
    displayCharacters,
    combatState,
    combatReady,
    combatSettlement,
    combatFlow,
    combatStream,
    combatBusy,
    combatContinue,
    combatPendingUnit,
    combatCoordinator,
    enterCombat,
    setCombatReady,
    setCombatState,
    appendCombatFlow,
    appendCombatStream,
    clearCombatStream,
    finalizeCombatStream,
    appendCombatTool,
    beginCombatReasoning,
    appendCombatReasoning,
    finalizeCombatReasoning,
    setCombatBusy,
    requestCombatContinue,
    clearCombatContinue,
    setCombatCoordinator,
    submitCombatIntent,
    abandonCombat,
    skipCombat,
    startCombat,
    restartCombat,
    awaitCombatSettlement,
    continueCombatSettlement,
    discardCombatSettlement,
    exitCombat,
    saveProfile,
    fp,
    gameTime,
    experienceMode,
    news,
    getThoughts,
    sidebarCollapsed,
    activeModal,
    toggleSidebar,
    showModal,
    closeModal,
    hydratePreview,
    addMessage,
    setStoryTurnStatus,
    addSystemMessage,
    loadSaves,
    renameSave,
    loadSave,
    invalidatePendingLoads,
    refreshFromDb,
    clearActive,
    pendingInput,
    fillInput,
    clearPendingInput,
    hasOpeningPromptConsumed,
    openingPrompt,
    markOpeningPromptConsumed,
    releaseOpeningPromptClaim,
    setEnabledWorldBookEntries,
    setSaveEnabledWorldBookEntries,
    setSaveEnabledPlugins,
    ensureSaveHardened,
    timelineRestoreSeq,
    pendingOptions,
    setPendingOptions,
    pendingItemFocus,
    focusItem,
    clearItemFocus,
    agentActivityRuns,
    currentAgentActivityRun,
    archiveRefinement,
    archiveRefinementRevision,
    setArchiveRefinementState,
    clearArchiveRefinementState,
    dismissArchiveEmbeddingWarning,
    markArchiveRefinementCommitted,
    retryStoryArchiveRefinements,
    startAgentActivityRun,
    finishAgentActivityRun,
    markAgentActivityStopping,
    recordAgentToolActivity,
    updateAgentStatus,
    clearAgentStatus,
    clearAllAgentStatus,
    agentLog,
    agentLogHistory,
    startAgentLogTurn,
    addAgentLogEntry,
    recordStoryContextDebug,
    finishAgentLogTurn,
    flushAgentLogWrites,
    clearAgentLog,
    ejsVarsRejections,
    recordEjsVarsRejection,
    ejsFallbacks,
    recordEjsFallback,
    ejsUiLog,
    recordEjsUiLog,
    persistMessage,
    restoreMessages,
    allocateAttrPoint,
    updatePlayerPersona,
    sessionEpoch,
    rollbackOneTurn,
    restoreToSnapshot,
    removeItem,
    removeSkill,
    removeCharacter,
    setPlayerLocation,
    replaceMessageContent,
    rewriteProse,
    isRewriting,
    restorePreRewrite,
    runAutosave,
    devArmRandomEvent,
  };
});
