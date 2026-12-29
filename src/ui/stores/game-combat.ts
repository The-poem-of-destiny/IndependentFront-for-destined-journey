import { computed, onScopeDispose, ref, type Ref } from 'vue';
import type { CombatSummaryResult } from '@engine/types/types';
import type { CombatOutcome, CombatState } from '@engine/combat/sandbox/types';
import { cloneCombatState } from '@engine/combat/sandbox/state';
import { recordCombatEnd } from '../lib/playtest-client';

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

/** 沙盒战斗的就绪、战斗和结算面板。只读取当前存档标识，不拥有数据库或时间线。 */
export function useGameCombat(activeSaveId: Readonly<Ref<string | null>>) {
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

  // 缓存响应式占位条目，工具行可在流式增量之间插入，无需每次从头检索。
  let reasoning: { entry: CombatFlowEntry; startedAt: number } | undefined;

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
    start?: () => Promise<unknown>;
  } | null>(null);

  /** 实机测试 combat_end 的耗时起点；只在本会话内有意义。 */
  let combatStartedAt = 0;

  // 进入、放弃、退出都会清空面板。先前的结算若仍在等待，统一以不续写结束。
  function clearPanel() {
    combatState.value = null;
    combatFlow.value = [];
    combatStream.value = '';
    reasoning = undefined;
    combatBusy.value = false;
    combatContinue.value = null;
    combatReady.value = null;
    resolveSettlement(null);
  }

  function enterCombat() {
    clearPanel();
    combatStartedAt = Date.now();
  }

  /** 管线开跑一次 exchange 时置 true、挂起 `waitForCombatIntent()` 时置 false */
  function setCombatBusy(value: boolean) {
    combatBusy.value = value;
  }

  /** 就绪态置位/清除（pipeline 检出 combat_trigger 后调用） */
  function setCombatReady(payload: typeof combatReady.value) {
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
    reasoning = { entry: combatFlow.value[combatFlow.value.length - 1], startedAt: Date.now() };
  }

  function appendCombatReasoning(delta: string) {
    if (delta && reasoning) reasoning.entry.text += delta;
  }

  /** 思维链定稿：补耗时；空则移除占位条目。 */
  function finalizeCombatReasoning() {
    if (!reasoning) return;
    const { entry, startedAt } = reasoning;
    reasoning = undefined;
    const text = entry.text.trim();
    if (!text) {
      const index = combatFlow.value.indexOf(entry);
      if (index >= 0) combatFlow.value.splice(index, 1);
      return;
    }
    entry.text = text;
    entry.durationMs = Date.now() - startedAt;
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
  function setCombatCoordinator(handle: typeof combatCoordinator.value) {
    combatCoordinator.value = handle;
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
    clearPanel();
    combatCoordinator.value?.abandon?.();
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
    if (settlementResolve) resolveSettlement(null);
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
    clearPanel();
    combatCoordinator.value = null;
  }
  onScopeDispose(exitCombat);

  return {
    isAgentCombat,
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
    awaitCombatSettlement,
    continueCombatSettlement,
    discardCombatSettlement,
    exitCombat,
  };
}
