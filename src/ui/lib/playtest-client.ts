/**
 * 实机测试数据收集的前端唯一 I/O 面（设计：docs/planning/2026-11-11-playtest-feedback-design.md）。
 *
 * 三件事：
 * 1. **同意状态**（localStorage `poem_playtest_consent_v1`）与中心服下发的开关 —— 均为 shallowRef，
 *    组件直接读（先例 discord-auth-client）。
 * 2. **采集**：`recordPlaytestEvent` / `submitPlaytestReport` 落本地 Dexie。未同意时自动指标是空操作，
 *    调用点不必判断开关；主动反馈不受同意限制（玩家亲手提交的就是要给我们看的）。
 * 3. **回传**：导出文件（零服务端依赖）+ 经 Discord 会话上传中心服（每回合结束 / 页面隐藏时批量补传）。
 *
 * 🔴 采集与上传**永不抛穿**：任何失败只 console.warn —— 指标丢一条好过让一回合报错。
 * 🔴 本模块不碰 Pinia：game-store 在回合收尾处直接调用它，挂 store 依赖会让 store 单测都得摆 Pinia。
 *    需要从 store 取的上下文（内容包版本 / 主题 / 协议 / 当前视图）由 main.ts 经
 *    `installPlaytestContext` 注入。
 */
import { shallowRef, watch } from 'vue';
import type { DebugTurnRecord } from '@engine/types/types';
import type {
  PlaytestBatch,
  PlaytestErrorSource,
  PlaytestEvent,
  PlaytestEventBody,
  PlaytestExcerpt,
  PlaytestExportFile,
  PlaytestPlayerAction,
  PlaytestReport,
  PlaytestReportCategory,
  PlaytestReportSeverity,
} from '@engine/types/types-playtest';
import {
  hashSaveKey,
  PLAYTEST_RECENT_EVENT_IDS,
  PLAYTEST_TEXT_LIMITS,
  projectTurnEnd,
  scrubStack,
  scrubText,
} from '@engine/playtest/playtest-projection';
import {
  addPlaytestEvent,
  addPlaytestReport,
  clearPlaytest,
  countPlaytest,
  dropPlaytest,
  listAllPlaytest,
  listPendingPlaytest,
  markPlaytestUploaded,
  recentPlaytestEventIds,
  trimPlaytest,
} from '@engine/persistence/playtest-records';
import { authenticatedPackRequest, discordSession, PackApiError } from './discord-auth-client';

export const PLAYTEST_CONSENT_KEY = 'poem_playtest_consent_v1';
/** 「本局评价」上次出现的本地日期（`Date#toDateString`），同一天最多出现一次 */
const RATING_DAY_KEY = 'poem_playtest_rating_day_v1';
const RATING_MIN_TURNS = 5;
const UPLOAD_EVENTS_PER_BATCH = 200;
const UPLOAD_REPORTS_PER_BATCH = 50;
const TRIM_EVERY_WRITES = 50;
const MAX_BACKOFF_MS = 30 * 60_000;

export interface PlaytestConsent {
  v: 1;
  participate: boolean;
  /** 允许开发者通过 Discord 联系我（默认否）；中心服以最近一批为准 */
  contactable: boolean;
  decidedAt: number;
}

export interface PlaytestServerConfig {
  enabled: boolean;
  cohort: string | null;
  endsAt: number | null;
}

export interface PlaytestContext {
  packVersion(): string | null;
  theme(): string;
  /** API 源 id → LLM 协议；源已删除返回 unknown */
  protocolOf(endpointId: string): string;
  view(): string;
}

export interface PlaytestCounts {
  events: number;
  reports: number;
  pendingEvents: number;
  pendingReports: number;
  excerpts: number;
}

function readConsent(): PlaytestConsent | null {
  try {
    const value = JSON.parse(localStorage.getItem(PLAYTEST_CONSENT_KEY) || 'null');
    if (
      value?.v === 1 &&
      typeof value.participate === 'boolean' &&
      typeof value.contactable === 'boolean'
    )
      return value as PlaytestConsent;
  } catch {
    /* 坏值当作未表态 */
  }
  return null;
}

export const playtestConsent = shallowRef<PlaytestConsent | null>(readConsent());
export const playtestServerConfig = shallowRef<PlaytestServerConfig | null>(null);
export const playtestCounts = shallowRef<PlaytestCounts | null>(null);
/** 最近一次上传的结果，设置页展示用 */
export const playtestUploadStatus = shallowRef<{ at: number; ok: boolean; message: string } | null>(
  null,
);

const sessionId = globalThis.crypto?.randomUUID?.() ?? `s-${Date.now()}`;
const appVersion =
  typeof __ENGINE_VERSION__ === 'string' && __ENGINE_VERSION__ ? __ENGINE_VERSION__ : 'dev';
let context: PlaytestContext = {
  packVersion: () => null,
  theme: () => 'unknown',
  protocolOf: () => 'unknown',
  view: () => 'unknown',
};
const saveKeys = new Map<string, Promise<string | null>>();
let writesSinceTrim = 0;
let uploading: Promise<void> | null = null;
let backoffUntil = 0;
let backoffMs = 0;
/** 本次打开应用以来完成的回合数，「本局评价」据此判定 */
let sessionCompletedTurns = 0;

export function installPlaytestContext(next: PlaytestContext): void {
  context = next;
}

/** 自动采集是否开启：玩家明确选择参与 */
export function isPlaytestCollecting(): boolean {
  return playtestConsent.value?.participate === true;
}

/** 首页同意卡：中心服说测试开着、且本机还没表态 */
export function shouldAskPlaytestConsent(): boolean {
  return playtestServerConfig.value?.enabled === true && playtestConsent.value === null;
}

/** 反馈入口是否露出：参与中，或测试开着 —— 正式发行（两者都否）时不出现 */
export function isPlaytestFeedbackVisible(): boolean {
  return isPlaytestCollecting() || playtestServerConfig.value?.enabled === true;
}

export function setPlaytestConsent(participate: boolean, contactable: boolean): void {
  const previous = playtestConsent.value;
  const next: PlaytestConsent = {
    v: 1,
    participate,
    contactable: participate && contactable,
    decidedAt: Date.now(),
  };
  playtestConsent.value = next;
  try {
    localStorage.setItem(PLAYTEST_CONSENT_KEY, JSON.stringify(next));
  } catch {
    /* 本会话内存值仍生效 */
  }
  // 撤回联系授权要立即生效：发一次空批（中心服以最近一批为准）
  if (previous && previous.contactable !== next.contactable) void syncPlaytestConsent();
  if (participate) void recordSessionStart();
}

function newId(): string {
  return (
    globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(16).slice(2)}`
  );
}

function saveKeyOf(saveId: string | null | undefined): Promise<string | null> {
  if (!saveId) return Promise.resolve(null);
  let key = saveKeys.get(saveId);
  if (!key) {
    key = hashSaveKey(saveId).catch(() => null);
    saveKeys.set(saveId, key);
  }
  return key;
}

async function afterWrite(): Promise<void> {
  writesSinceTrim += 1;
  if (writesSinceTrim >= TRIM_EVERY_WRITES) {
    writesSinceTrim = 0;
    await trimPlaytest();
  }
  await refreshPlaytestCounts();
}

/** 记一条自动指标；未同意时是空操作 */
export async function recordPlaytestEvent(
  body: PlaytestEventBody,
  saveId?: string | null,
): Promise<void> {
  if (!isPlaytestCollecting()) return;
  try {
    const event = {
      id: newId(),
      at: Date.now(),
      sessionId,
      saveKey: await saveKeyOf(saveId),
      appVersion,
      packVersion: context.packVersion(),
      ...body,
    } as PlaytestEvent;
    await addPlaytestEvent(event);
    await afterWrite();
  } catch (error) {
    console.warn('[playtest] 记录指标失败:', error);
  }
}

let sessionStartRecorded = false;
export async function recordSessionStart(): Promise<void> {
  if (sessionStartRecorded || !isPlaytestCollecting()) return;
  sessionStartRecorded = true;
  await recordPlaytestEvent({
    kind: 'session_start',
    ua: scrubText(globalThis.navigator?.userAgent ?? '', 300),
    viewport: [
      Math.max(0, Math.round(globalThis.innerWidth ?? 0)),
      Math.max(0, Math.round(globalThis.innerHeight ?? 0)),
    ],
    theme: context.theme(),
  });
}

/** 回合收尾（game-store.finishAgentLogTurn）调用：只投影元数据，正文结构上碰不到 */
export async function recordTurnEnd(turn: DebugTurnRecord): Promise<void> {
  if (turn.status === 'completed') sessionCompletedTurns += 1;
  if (!isPlaytestCollecting()) return;
  await recordPlaytestEvent(projectTurnEnd(turn, context.protocolOf), turn.saveId);
  scheduleUpload();
}

export function recordPlayerAction(action: PlaytestPlayerAction, saveId?: string | null): void {
  void recordPlaytestEvent({ kind: 'player_action', action }, saveId);
}

export function recordCombatEnd(
  input: { rounds: number; outcome: string; durationMs: number },
  saveId?: string | null,
): void {
  void recordPlaytestEvent(
    {
      kind: 'combat_end',
      rounds: Math.max(0, Math.round(input.rounds)),
      outcome: scrubText(input.outcome || 'unknown', 64) || 'unknown',
      durationMs: Math.max(0, Math.round(input.durationMs)),
    },
    saveId,
  );
}

/** 同一错误刷屏时只记前几次，免得一个循环报错填满环形缓冲 */
const errorCounts = new Map<string, number>();
export function recordPlaytestError(source: PlaytestErrorSource, error: unknown): void {
  if (!isPlaytestCollecting()) return;
  const raw = error instanceof Error ? error : new Error(String(error));
  const message = scrubText(`${raw.name}: ${raw.message}`, PLAYTEST_TEXT_LIMITS.errorMessage);
  const seen = errorCounts.get(message) ?? 0;
  if (seen >= 3) return;
  errorCounts.set(message, seen + 1);
  void recordPlaytestEvent({
    kind: 'error',
    source,
    message,
    stack: scrubStack(raw.stack),
    view: scrubText(context.view(), 32) || 'unknown',
  });
}

export interface PlaytestReportInput {
  category: PlaytestReportCategory;
  severity: PlaytestReportSeverity;
  text: string;
  rating?: PlaytestReport['rating'];
  turn?: number;
  excerpt?: PlaytestExcerpt;
  saveId?: string | null;
}

/** 玩家主动提交的反馈：不受同意开关限制；excerpt 只在玩家勾选时由调用方传入 */
export async function submitPlaytestReport(input: PlaytestReportInput): Promise<boolean> {
  try {
    const report: PlaytestReport = {
      id: newId(),
      at: Date.now(),
      sessionId,
      saveKey: await saveKeyOf(input.saveId),
      appVersion,
      packVersion: context.packVersion(),
      category: input.category,
      severity: input.severity,
      text: scrubText(input.text.trim(), PLAYTEST_TEXT_LIMITS.reportText),
      recentEventIds: await recentPlaytestEventIds(PLAYTEST_RECENT_EVENT_IDS),
      ...(input.rating ? { rating: input.rating } : {}),
      ...(input.turn !== undefined ? { turn: input.turn } : {}),
      ...(input.excerpt
        ? {
            excerpt: {
              playerInput: scrubText(input.excerpt.playerInput, PLAYTEST_TEXT_LIMITS.excerpt),
              narrative: scrubText(input.excerpt.narrative, PLAYTEST_TEXT_LIMITS.excerpt),
            },
          }
        : {}),
    };
    await addPlaytestReport(report);
    await afterWrite();
    scheduleUpload();
    return true;
  } catch (error) {
    console.warn('[playtest] 保存反馈失败:', error);
    return false;
  }
}

/**
 * 首页「本局评价」（设计 §5 第 4 条）：本次会话已完成 ≥ 5 回合、反馈入口露出、同意卡不在、今天还没出现过。
 * 返回 true 即算作今天已出现 —— 玩家无视它离开首页，回来也不会再出现。
 * localStorage 不可用时宁可不出现，免得每次回首页都打扰。
 */
export function claimPlaytestRatingPrompt(): boolean {
  if (sessionCompletedTurns < RATING_MIN_TURNS) return false;
  if (!isPlaytestFeedbackVisible() || shouldAskPlaytestConsent()) return false;
  const today = new Date().toDateString();
  try {
    if (localStorage.getItem(RATING_DAY_KEY) === today) return false;
    localStorage.setItem(RATING_DAY_KEY, today);
    return true;
  } catch {
    return false;
  }
}

export async function refreshPlaytestCounts(): Promise<void> {
  try {
    playtestCounts.value = await countPlaytest();
  } catch {
    /* 计数只是展示 */
  }
}

/** 「导出反馈包」：纯 JSON，玩家可以打开看；返回导出的条数，供界面说明 */
export async function exportPlaytestFile(): Promise<PlaytestCounts> {
  const { events, reports } = await listAllPlaytest();
  const file: PlaytestExportFile = {
    schema: 1,
    source: 'client',
    exportedAt: new Date().toISOString(),
    appVersion,
    events,
    reports,
  };
  const blob = new Blob([JSON.stringify(file, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `fated-poem-playtest-${sessionId.slice(0, 8)}-${Date.now()}.json`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
  return {
    events: events.length,
    reports: reports.length,
    pendingEvents: 0,
    pendingReports: 0,
    excerpts: reports.filter((r) => r.excerpt).length,
  };
}

export async function clearPlaytestData(): Promise<void> {
  await clearPlaytest();
  await refreshPlaytestCounts();
}

/** 向中心服取开关；未登录 Discord / 网络失败时保持 null（入口不露出） */
export async function refreshPlaytestServerConfig(): Promise<void> {
  if (!discordSession.value) return;
  try {
    const result = await authenticatedPackRequest('playtest/config');
    playtestServerConfig.value = {
      enabled: result.enabled === true,
      cohort: typeof result.cohort === 'string' ? result.cohort : null,
      endsAt: typeof result.endsAt === 'number' ? result.endsAt : null,
    };
  } catch (error) {
    console.warn('[playtest] 读取测试开关失败:', error);
  }
}

async function postBatch(batch: PlaytestBatch): Promise<void> {
  await authenticatedPackRequest('playtest/batch', batch);
}

/** 只同步联系授权：空批，中心服据此写入或删除联系人映射 */
async function syncPlaytestConsent(): Promise<void> {
  if (!discordSession.value || playtestServerConfig.value?.enabled !== true) return;
  try {
    await postBatch({
      schema: 1,
      contactable: playtestConsent.value?.contactable === true,
      events: [],
      reports: [],
    });
  } catch (error) {
    console.warn('[playtest] 同步联系授权失败:', error);
  }
}

/**
 * 把待上传的数据分批发出，直到发完或遇到错误。
 * - 400：中心服判为坏数据 → 丢弃该批（重试只会无限重复同一个错）
 * - 401/403：未登录 / 无资格 / 测试关闭 → 停下，只在本地积压
 * - 429 / 网络错误：退避后再试
 */
export function uploadPlaytestNow(): Promise<void> {
  if (uploading) return uploading;
  uploading = (async () => {
    try {
      if (!discordSession.value || playtestServerConfig.value?.enabled !== true) return;
      if (Date.now() < backoffUntil) return;
      for (;;) {
        const pending = await listPendingPlaytest(
          UPLOAD_EVENTS_PER_BATCH,
          UPLOAD_REPORTS_PER_BATCH,
        );
        if (pending.events.length === 0 && pending.reports.length === 0) break;
        const eventIds = pending.events.map((e) => e.id);
        const reportIds = pending.reports.map((r) => r.id);
        try {
          await postBatch({
            schema: 1,
            contactable: playtestConsent.value?.contactable === true,
            ...pending,
          });
        } catch (error) {
          if (error instanceof PackApiError && error.status === 400) {
            await dropPlaytest(eventIds, reportIds);
            playtestUploadStatus.value = {
              at: Date.now(),
              ok: false,
              message: '一批数据格式不被接受，已丢弃',
            };
            continue;
          }
          throw error;
        }
        await markPlaytestUploaded(eventIds, reportIds, Date.now());
        backoffMs = 0;
      }
      playtestUploadStatus.value = { at: Date.now(), ok: true, message: '已全部上传' };
    } catch (error) {
      const status = error instanceof PackApiError ? error.status : 0;
      if (status === 401 || status === 403) {
        if (error instanceof PackApiError && /PLAYTEST_(DISABLED|ENDED)/.test(error.code))
          playtestServerConfig.value = {
            ...(playtestServerConfig.value ?? { cohort: null, endsAt: null }),
            enabled: false,
          };
      } else {
        backoffMs = Math.min(MAX_BACKOFF_MS, backoffMs ? backoffMs * 2 : 30_000);
        const hinted = error instanceof PackApiError ? error.retryAfterMs : 0;
        backoffUntil = Date.now() + Math.max(backoffMs, hinted);
      }
      playtestUploadStatus.value = {
        at: Date.now(),
        ok: false,
        message: error instanceof Error ? error.message : '上传失败',
      };
    } finally {
      await refreshPlaytestCounts();
      uploading = null;
    }
  })();
  return uploading;
}

let uploadTimer: ReturnType<typeof setTimeout> | null = null;
/** 合并短时间内的多次触发（回合结束 + 提交反馈），2 秒后上传一次 */
export function scheduleUpload(): void {
  if (uploadTimer) return;
  uploadTimer = setTimeout(() => {
    uploadTimer = null;
    void uploadPlaytestNow();
  }, 2000);
}

/**
 * 启动：取开关、记会话开始、补传积压、页面隐藏时补传（全局错误钩子由 main.ts 装）。
 * 全部 void + catch，任何一步都不许拦住启动。
 */
export async function initPlaytest(): Promise<void> {
  await refreshPlaytestServerConfig();
  await recordSessionStart();
  await refreshPlaytestCounts();
  void uploadPlaytestNow();
  // 启动后才登录 / 换号：重新取开关（同意卡与反馈入口随之出现或隐藏）
  watch(
    () => discordSession.value?.user.id,
    () => void refreshPlaytestServerConfig().then(() => uploadPlaytestNow()),
  );
  globalThis.document?.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') void uploadPlaytestNow();
  });
}
