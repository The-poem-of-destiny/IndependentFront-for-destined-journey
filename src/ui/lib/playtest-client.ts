/**
 * 实机测试数据收集的前端唯一 I/O 面（设计：docs/planning/2026-11-11-playtest-feedback-design.md）。
 *
 * 三件事：
 * 1. **按账号与测试批次隔离的同意状态**（localStorage `poem_playtest_consent_v1`）与中心服下发开关 ——
 *    均为 shallowRef，组件直接读（先例 discord-auth-client）。
 * 2. **采集**：`recordPlaytestEvent` / `submitPlaytestReport` 落本地 Dexie，携带账号与批次归属元数据。
 *    收到中心服关闭配置、`PLAYTEST_DISABLED/ENDED` 或到达已知 `endsAt` 后立即停止新采集。
 * 3. **回传**：导出文件（零服务端依赖）+ 独立幂等联系授权接口（离线撤回持久化补传）+
 *    按 UTF-8 字节上限分批上传及 `400 INVALID_PLAYTEST_BATCH` 单条坏记录拆批隔离。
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
  PlaytestContactUpdatePayload,
  PlaytestErrorSource,
  PlaytestEvent,
  PlaytestEventBody,
  PlaytestExcerpt,
  PlaytestExportFile,
  PlaytestPlayerAction,
  PlaytestReport,
  PlaytestReportCategory,
  PlaytestReportSeverity,
  PlaytestSurvey,
  PlaytestSurveyResponse,
} from '@engine/types/types-playtest';
import {
  formatPlaytestAutoError,
  hashSaveKey,
  PLAYTEST_RECENT_EVENT_IDS,
  PLAYTEST_TEXT_LIMITS,
  projectFloorTurnEnd,
  projectTurnEnd,
  scrubText,
  type FloorTurnEndProjectionInput,
} from '@engine/playtest/playtest-projection';
import { normalizePlaytestSurvey } from '@engine/playtest/playtest-survey';
import {
  addPlaytestEvent,
  addPlaytestReport,
  clearPlaytest,
  countPlaytest,
  countQuarantinedPlaytest,
  listAllPlaytest,
  listPendingPlaytest,
  listPlaytestCohorts,
  markPlaytestUploaded,
  quarantinePlaytest,
  recentPlaytestEventIds,
  trimPlaytest,
  type PlaytestCohortSummary,
  type PlaytestRecordScope,
} from '@engine/persistence/playtest-records';
import {
  authenticatedPackRequest,
  discordSession,
  effectivePackNow,
  PackApiError,
} from './discord-auth-client';

interface PlaytestLastSession {
  saveId: string | null;
  turn?: number;
}

const lastPlayedSession = shallowRef<PlaytestLastSession | null>(null);

/** 记录本次会话最近游玩存档与回合号，供回到首页弹出评价/问卷时关联同存档最近事件（PT-08）。 */
export function rememberPlaytestLastSession(info: PlaytestLastSession): void {
  if (!info.saveId) return;
  lastPlayedSession.value = {
    saveId: info.saveId,
    ...(info.turn !== undefined ? { turn: info.turn } : {}),
  };
}

export function getPlaytestLastSession(): PlaytestLastSession | null {
  return lastPlayedSession.value;
}

export const PLAYTEST_CONSENT_KEY = 'poem_playtest_consent_v1';
/** 「本局评价」上次出现的本地日期（`Date#toDateString`），同一天最多出现一次 */
const RATING_DAY_KEY = 'poem_playtest_rating_day_v1';
const RATING_MIN_TURNS = 5;
const UPLOAD_EVENTS_PER_BATCH = 200;
const UPLOAD_REPORTS_PER_BATCH = 50;
/** BFF 与中心服请求体上限均为 256 KiB（262,144 B），预留包络裕量按 240 KiB UTF-8 字节封顶分批 */
export const PLAYTEST_MAX_BATCH_BYTES = 240 * 1024;
const TRIM_EVERY_WRITES = 50;
const INITIAL_UPLOAD_BACKOFF_MS = 30_000;
const INITIAL_CONFIG_BACKOFF_MS = 5_000;
const MAX_BACKOFF_MS = 30 * 60_000;

export interface PlaytestConsent {
  v: 1;
  participate: boolean;
  /** 允许开发者通过 Discord 联系我（默认否）；仅已登录账号可开启 */
  contactable: boolean;
  decidedAt: number;
}

export interface PlaytestServerConfig {
  enabled: boolean;
  /** 当前账号是否具备线上测试上传资格（CP-08）；旧服务端未返回时按 `enabled && eligible !== false` 推算 */
  canUpload?: boolean;
  cohort: string | null;
  endsAt: number | null;
  /** 中心服下发的当前问卷定义；为空或无题目时为 null（不显示问卷入口） */
  survey?: PlaytestSurvey | null;
}

interface PersistedServerState {
  enabled: boolean;
  canUpload: boolean;
  cohort: string | null;
  endsAt: number | null;
  confirmedClosed: boolean;
  /** 本期确认关停的水位线：早于或等于该时刻的积压不再跨期自动上传（PT-02） */
  closedWatermarkAt?: number;
}

export interface PlaytestContactConflict {
  staleDecidedAt: number;
  serverConsentAt?: number;
  detectedAt: number;
  message: string;
}

export type PlaytestDataTarget =
  { kind: 'current' } | { kind: 'all' } | { kind: 'cohort'; cohort: string | null };

interface StoredPlaytestEnvelope {
  v: 2;
  scopes: Record<string, PlaytestConsent>;
  serverStates: Record<string, PersistedServerState>;
  /** 按账号持久化的待补传撤回联系授权时间戳（`accountKey -> decidedAt`）（PT-06） */
  pendingRevocations: Record<string, number>;
  /** 按账号持久化的撤回联系授权冲突提示，防止无限重试旧决定（PT-01） */
  revocationConflicts: Record<string, PlaytestContactConflict>;
  /** 按账号+批次记录已提交过的问卷 ID，仅用于界面显示「已填」标记 */
  submittedSurveys?: Record<string, string[]>;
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

const utf8Encoder = new TextEncoder();

function utf8ByteLength(value: unknown): number {
  return utf8Encoder.encode(JSON.stringify(value)).byteLength;
}

function playtestNow(): number {
  const realNow = Date.now();
  try {
    const packNow = typeof effectivePackNow === 'function' ? effectivePackNow() : realNow;
    return Number.isFinite(packNow) && packNow > 0 ? Math.max(realNow, packNow) : realNow;
  } catch {
    return realNow;
  }
}

function currentAccountKey(): string | null {
  const userId = discordSession.value?.user?.id;
  if (!userId) return null;
  const serverUrl = (discordSession.value as { serverUrl?: string } | null)?.serverUrl;
  return serverUrl ? `${serverUrl}|${userId}` : `user:${userId}`;
}

function accountStoragePrefix(accountKey: string | null): string {
  return accountKey ?? 'local';
}

function consentScopeKey(accountKey: string | null, cohort: string | null): string {
  return `${accountStoragePrefix(accountKey)}::${cohort ?? ''}`;
}

function isValidConsent(value: unknown): value is PlaytestConsent {
  if (!value || typeof value !== 'object') return false;
  const c = value as Record<string, unknown>;
  return (
    c.v === 1 &&
    typeof c.participate === 'boolean' &&
    typeof c.contactable === 'boolean' &&
    typeof c.decidedAt === 'number' &&
    Number.isFinite(c.decidedAt)
  );
}

function readEnvelope(): StoredPlaytestEnvelope {
  const empty = (): StoredPlaytestEnvelope => ({
    v: 2,
    scopes: {},
    serverStates: {},
    pendingRevocations: {},
    revocationConflicts: {},
    submittedSurveys: {},
  });
  try {
    const raw = JSON.parse(localStorage.getItem(PLAYTEST_CONSENT_KEY) || 'null');
    if (!raw || typeof raw !== 'object') return empty();
    if (raw.v === 2) {
      const scopes: Record<string, PlaytestConsent> = {};
      if (raw.scopes && typeof raw.scopes === 'object') {
        for (const [k, val] of Object.entries(raw.scopes as Record<string, unknown>)) {
          if (isValidConsent(val)) scopes[k] = val;
        }
      }
      const serverStates: Record<string, PersistedServerState> = {};
      if (raw.serverStates && typeof raw.serverStates === 'object') {
        for (const [k, val] of Object.entries(raw.serverStates as Record<string, unknown>)) {
          if (val && typeof val === 'object') {
            const s = val as Record<string, unknown>;
            serverStates[k] = {
              enabled: s.enabled === true,
              canUpload: s.canUpload !== false && s.enabled === true,
              cohort: typeof s.cohort === 'string' ? s.cohort : null,
              endsAt: typeof s.endsAt === 'number' && Number.isFinite(s.endsAt) ? s.endsAt : null,
              confirmedClosed: s.confirmedClosed === true,
              ...(typeof s.closedWatermarkAt === 'number' && Number.isFinite(s.closedWatermarkAt)
                ? { closedWatermarkAt: s.closedWatermarkAt }
                : {}),
            };
          }
        }
      }
      const pendingRevocations: Record<string, number> = {};
      if (raw.pendingRevocations && typeof raw.pendingRevocations === 'object') {
        for (const [k, val] of Object.entries(raw.pendingRevocations as Record<string, unknown>)) {
          if (typeof val === 'number' && Number.isFinite(val)) pendingRevocations[k] = val;
        }
      }
      const revocationConflicts: Record<string, PlaytestContactConflict> = {};
      if (raw.revocationConflicts && typeof raw.revocationConflicts === 'object') {
        for (const [k, val] of Object.entries(raw.revocationConflicts as Record<string, unknown>)) {
          if (val && typeof val === 'object') {
            const c = val as Record<string, unknown>;
            if (
              typeof c.staleDecidedAt === 'number' &&
              Number.isFinite(c.staleDecidedAt) &&
              typeof c.detectedAt === 'number' &&
              Number.isFinite(c.detectedAt) &&
              typeof c.message === 'string' &&
              c.message.length > 0
            ) {
              revocationConflicts[k] = {
                staleDecidedAt: c.staleDecidedAt,
                ...(typeof c.serverConsentAt === 'number' && Number.isFinite(c.serverConsentAt)
                  ? { serverConsentAt: c.serverConsentAt }
                  : {}),
                detectedAt: c.detectedAt,
                message: c.message,
              };
            }
          }
        }
      }
      const submittedSurveys: Record<string, string[]> = {};
      if (raw.submittedSurveys && typeof raw.submittedSurveys === 'object') {
        for (const [k, val] of Object.entries(raw.submittedSurveys as Record<string, unknown>)) {
          if (Array.isArray(val)) {
            const ids = val.filter((id): id is string => typeof id === 'string' && id.length > 0);
            if (ids.length > 0) submittedSurveys[k] = [...new Set(ids)];
          }
        }
      }
      return {
        v: 2,
        scopes,
        serverStates,
        pendingRevocations,
        revocationConflicts,
        submittedSurveys,
      };
    }
    // 旧 v1 未绑定账号归属：只降级保留给未登录本机作用域且强制关闭 contactable，绝不挂到任何登录账号名下（PT-01）
    if (isValidConsent(raw)) {
      return {
        v: 2,
        scopes: {
          [consentScopeKey(null, null)]: {
            ...raw,
            contactable: false,
          },
        },
        serverStates: {},
        pendingRevocations: {},
        revocationConflicts: {},
      };
    }
  } catch {
    /* 坏值当作未表态 */
  }
  return empty();
}

function writeEnvelope(envelope: StoredPlaytestEnvelope): void {
  try {
    localStorage.setItem(PLAYTEST_CONSENT_KEY, JSON.stringify(envelope));
  } catch {
    /* localStorage 不可用时内存态仍保护当前会话 */
  }
}

let memoryEnvelope: StoredPlaytestEnvelope = readEnvelope();

function getEnvelope(): StoredPlaytestEnvelope {
  const fromDisk = readEnvelope();
  // 若 localStorage 可读写则以最新盘面为准；若写入受限则回退内存态
  try {
    if (localStorage.getItem(PLAYTEST_CONSENT_KEY) !== null) {
      memoryEnvelope = fromDisk;
    }
  } catch {
    /* ignore */
  }
  return memoryEnvelope;
}

function saveEnvelope(next: StoredPlaytestEnvelope): void {
  memoryEnvelope = next;
  writeEnvelope(next);
}

function persistedStateForAccount(accountKey: string | null): PersistedServerState | null {
  return getEnvelope().serverStates[accountStoragePrefix(accountKey)] ?? null;
}

function activeCohortFor(
  accountKey: string | null,
  cfg: PlaytestServerConfig | null,
): string | null {
  if (cfg) return cfg.cohort;
  return persistedStateForAccount(accountKey)?.cohort ?? null;
}

function readScopedConsent(
  accountKey: string | null,
  cfg: PlaytestServerConfig | null,
): PlaytestConsent | null {
  const env = getEnvelope();
  const cohort = activeCohortFor(accountKey, cfg);
  return env.scopes[consentScopeKey(accountKey, cohort)] ?? null;
}

function readScopedSubmittedSurveys(
  accountKey: string | null,
  cfg: PlaytestServerConfig | null,
): string[] {
  const env = getEnvelope();
  const cohort = activeCohortFor(accountKey, cfg);
  return [...(env.submittedSurveys?.[consentScopeKey(accountKey, cohort)] ?? [])];
}

function readAccountConflict(accountKey: string | null): PlaytestContactConflict | null {
  if (!accountKey) return null;
  return getEnvelope().revocationConflicts[accountKey] ?? null;
}

function createSessionId(): string {
  return (
    globalThis.crypto?.randomUUID?.() ?? `s-${Date.now()}-${Math.random().toString(16).slice(2)}`
  );
}

export const playtestServerConfig = shallowRef<PlaytestServerConfig | null>(null);
export const playtestConsent = shallowRef<PlaytestConsent | null>(
  readScopedConsent(currentAccountKey(), null),
);
export const playtestSubmittedSurveys = shallowRef<string[]>(
  readScopedSubmittedSurveys(currentAccountKey(), null),
);
export const playtestCounts = shallowRef<PlaytestCounts | null>(null);
/** 当前账号在非当前批次留存的本机历史批次摘要（PT-05） */
export const playtestHistoryCohorts = shallowRef<PlaytestCohortSummary[]>([]);
/** 撤回联系授权因服务端存在更新决定而未生效时的冲突提示（PT-01） */
export const playtestContactConflict = shallowRef<PlaytestContactConflict | null>(
  readAccountConflict(currentAccountKey()),
);
/** 最近一次上传的结果，设置页展示用 */
export const playtestUploadStatus = shallowRef<{ at: number; ok: boolean; message: string } | null>(
  null,
);

let sessionId = createSessionId();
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
let configLoadedAccountKey: string | null = null;
let configFailedAccountKey: string | null = null;
interface InFlightConfigFetch {
  epoch: number;
  accountKey: string;
  promise: Promise<boolean>;
}
let configFetching: InFlightConfigFetch | null = null;
let configBackoffMs = 0;
let configBackoffUntil = 0;
let configRetryTimer: ReturnType<typeof setTimeout> | null = null;
let accountEpoch = 0;
/** 按作用域记录本会话是否已记过 `session_start` */
const recordedSessionStarts = new Set<string>();
/** 本次打开应用以来完成的回合数，「本局评价」据此判定 */
let sessionCompletedTurns = 0;

export function installPlaytestContext(next: PlaytestContext): void {
  context = next;
}

function isAccountEligibleInSession(): boolean {
  const access = (discordSession.value as { access?: { eligible?: boolean } } | null)?.access;
  return access?.eligible !== false;
}

/** 当前账号是否可向中心服上传（CP-08） */
export function canUploadPlaytest(): boolean {
  const cfg = playtestServerConfig.value;
  if (!discordSession.value || !cfg || cfg.enabled !== true) return false;
  if (cfg.endsAt !== null && playtestNow() >= cfg.endsAt) return false;
  if (typeof cfg.canUpload === 'boolean') return cfg.canUpload;
  return isAccountEligibleInSession();
}

/**
 * 中心服测试期是否已确认关停或到期（PT-02）：
 * - 暂时离线（`playtestServerConfig === null` 且未曾确认关停、未过已知 `endsAt`）→ 返回 `false`（允许离线采集积压）
 * - 收到 `enabled: false`、`403 PLAYTEST_DISABLED/ENDED` 或当前时间 ≥ 已知 `endsAt` → 返回 `true`（立即停止新采集）
 */
export function isPlaytestClosed(): boolean {
  const cfg = playtestServerConfig.value;
  const persisted = persistedStateForAccount(currentAccountKey());
  const now = playtestNow();
  if (cfg) {
    if (!cfg.enabled) return true;
    if (cfg.endsAt !== null && now >= cfg.endsAt) return true;
    return false;
  }
  if (persisted) {
    if (persisted.confirmedClosed) return true;
    if (persisted.endsAt !== null && now >= persisted.endsAt) return true;
  }
  return false;
}

function recordCloseState(cfg: PlaytestServerConfig): void {
  const accountKey = currentAccountKey();
  const key = accountStoragePrefix(accountKey);
  const env = getEnvelope();
  const prev = env.serverStates[key];
  const now = playtestNow();
  const closed = !cfg.enabled || (cfg.endsAt !== null && now >= cfg.endsAt);
  const canUpload =
    !closed && (typeof cfg.canUpload === 'boolean' ? cfg.canUpload : isAccountEligibleInSession());

  let closedWatermarkAt = prev?.closedWatermarkAt;
  if (closed && !prev?.confirmedClosed) {
    // 首次确认关停时打下水位线，避免下一期重新开启后把上一期积压发出去（PT-02）
    closedWatermarkAt = Math.max(Date.now(), now, prev?.closedWatermarkAt ?? 0);
  }

  env.serverStates[key] = {
    enabled: !closed && cfg.enabled,
    canUpload,
    cohort: cfg.cohort,
    endsAt: cfg.endsAt,
    confirmedClosed: closed,
    ...(closedWatermarkAt !== undefined ? { closedWatermarkAt } : {}),
  };
  saveEnvelope(env);
  playtestConsent.value = readScopedConsent(accountKey, cfg);
  playtestSubmittedSurveys.value = readScopedSubmittedSurveys(accountKey, cfg);
}

function currentViewScope(): PlaytestRecordScope {
  const accountKey = currentAccountKey();
  const cohort = activeCohortFor(accountKey, playtestServerConfig.value);
  return accountKey ? { ownerKey: accountKey, cohort } : { ownerKey: null };
}

function currentPendingScope(): PlaytestRecordScope {
  const accountKey = currentAccountKey();
  const cohort = activeCohortFor(accountKey, playtestServerConfig.value);
  const watermark = persistedStateForAccount(accountKey)?.closedWatermarkAt;
  return {
    ownerKey: accountKey,
    cohort,
    ...(watermark !== undefined ? { afterAt: watermark } : {}),
  };
}

let lastObservedAccountKey: string | null = currentAccountKey();

// 同步响应账号切换与配置更新：立即隔离同意状态、取消旧账号上传队列并刷新计数（PT-01 / PT-02）
watch(
  () =>
    [
      currentAccountKey(),
      (discordSession.value as { access?: { eligible?: boolean } } | null)?.access?.eligible,
    ] as const,
  ([nextAccountKey, nextEligible], [prevAccountKey, prevEligible]) => {
    if (nextAccountKey !== prevAccountKey) {
      accountEpoch += 1;
      lastObservedAccountKey = nextAccountKey;
      // 换号或登录态切换时重建测试会话 ID，避免跨账号复用与误合并（PT-04）
      sessionId = createSessionId();
      recordedSessionStarts.clear();
      sessionCompletedTurns = 0;
      configLoadedAccountKey = null;
      configFailedAccountKey = null;
      configFetching = null;
      configBackoffMs = 0;
      configBackoffUntil = 0;
      if (configRetryTimer) {
        clearTimeout(configRetryTimer);
        configRetryTimer = null;
      }
      backoffMs = 0;
      backoffUntil = 0;
      playtestServerConfig.value = null;
      playtestUploadStatus.value = null;
      playtestHistoryCohorts.value = [];
      playtestContactConflict.value = readAccountConflict(nextAccountKey);
      playtestConsent.value = readScopedConsent(nextAccountKey, null);
      playtestSubmittedSurveys.value = readScopedSubmittedSurveys(nextAccountKey, null);
      void refreshPlaytestCounts();
      if (nextAccountKey && watchersInstalled) {
        void syncPendingContactRevocation(nextAccountKey);
        void refreshPlaytestServerConfig().then(() => uploadPlaytestNow());
      }
      return;
    }
    if (nextEligible !== prevEligible && nextAccountKey && watchersInstalled) {
      configLoadedAccountKey = null;
      void refreshPlaytestServerConfig();
    }
  },
  { flush: 'sync' },
);

watch(
  playtestServerConfig,
  (cfg) => {
    if (cfg) {
      recordCloseState(cfg);
    } else {
      playtestConsent.value = readScopedConsent(currentAccountKey(), null);
      playtestSubmittedSurveys.value = readScopedSubmittedSurveys(currentAccountKey(), null);
    }
    void refreshPlaytestCounts();
  },
  { flush: 'sync' },
);

/** 自动采集是否开启：玩家明确选择参与，且测试未被确认关停或过期（PT-02） */
export function isPlaytestCollecting(): boolean {
  return playtestConsent.value?.participate === true && !isPlaytestClosed();
}

/** 首页同意卡：中心服测试开启、当前账号可线上上传（CP-08）、且当前账号与批次尚未表态 */
export function shouldAskPlaytestConsent(): boolean {
  const cfg = playtestServerConfig.value;
  if (!cfg || !cfg.enabled || isPlaytestClosed()) return false;
  const canUpload =
    typeof cfg.canUpload === 'boolean' ? cfg.canUpload : isAccountEligibleInSession();
  if (!canUpload) return false;
  return playtestConsent.value === null;
}

/** 反馈入口是否露出：采集进行中，或测试开启且未过期 —— 关停或正式发行时不出现（PT-02） */
export function isPlaytestFeedbackVisible(): boolean {
  if (isPlaytestClosed()) return false;
  return isPlaytestCollecting() || playtestServerConfig.value?.enabled === true;
}

/** 当前生效的中心服问卷定义；测试关停或问卷表单为空时返回 null */
export function activePlaytestSurvey(): PlaytestSurvey | null {
  const cfg = playtestServerConfig.value;
  if (!cfg || !cfg.enabled || isPlaytestClosed()) return null;
  return normalizePlaytestSurvey(cfg.survey ?? null);
}

/** 问卷入口是否显示：仅当存在非空问卷表单时为 true */
export function isPlaytestSurveyVisible(): boolean {
  return activePlaytestSurvey() !== null;
}

/** 当前账号与批次是否已提交过指定问卷（仅用于界面轻提示，不阻断重新填写） */
export function hasSubmittedPlaytestSurvey(surveyId?: string): boolean {
  const targetId = surveyId ?? activePlaytestSurvey()?.id;
  if (!targetId) return false;
  return playtestSubmittedSurveys.value.includes(targetId);
}

function markPlaytestSurveySubmitted(surveyId: string): void {
  const accountKey = currentAccountKey();
  const cohort = activeCohortFor(accountKey, playtestServerConfig.value);
  const scope = consentScopeKey(accountKey, cohort);
  const env = getEnvelope();
  const map = env.submittedSurveys ?? {};
  const existing = new Set(map[scope] ?? []);
  existing.add(surveyId);
  map[scope] = [...existing];
  env.submittedSurveys = map;
  saveEnvelope(env);
  playtestSubmittedSurveys.value = [...existing];
}

export function setPlaytestConsent(participate: boolean, contactable: boolean): void {
  const accountKey = currentAccountKey();
  const cohort = activeCohortFor(accountKey, playtestServerConfig.value);
  const scope = consentScopeKey(accountKey, cohort);
  const env = getEnvelope();
  const previous = env.scopes[scope] ?? playtestConsent.value;
  const conflict = accountKey ? env.revocationConflicts[accountKey] : undefined;
  const effectiveContactable = Boolean(accountKey) && participate && contactable;
  const decidedAt = Math.max(
    Date.now(),
    playtestNow(),
    (previous?.decidedAt ?? 0) + 1,
    (conflict?.serverConsentAt ?? 0) + 1,
  );
  const next: PlaytestConsent = {
    v: 1,
    participate,
    contactable: effectiveContactable,
    decidedAt,
  };
  env.scopes[scope] = next;

  if (accountKey) {
    if (!effectiveContactable && (previous?.contactable === true || conflict !== undefined)) {
      // 持久化待同步的撤回联系授权，断网/刷新/重登后仍会补传直到中心服确认（PT-06 / PT-01）
      delete env.revocationConflicts[accountKey];
      env.pendingRevocations[accountKey] = decidedAt;
      saveEnvelope(env);
      playtestContactConflict.value = null;
      playtestConsent.value = next;
      void syncPendingContactRevocation(accountKey);
    } else {
      if (effectiveContactable) {
        delete env.pendingRevocations[accountKey];
        delete env.revocationConflicts[accountKey];
      }
      saveEnvelope(env);
      if (effectiveContactable) playtestContactConflict.value = null;
      playtestConsent.value = next;
      if ((previous?.contactable ?? false) !== effectiveContactable) {
        void syncActiveContactOptIn(accountKey, effectiveContactable, decidedAt);
      }
    }
  } else {
    saveEnvelope(env);
    playtestConsent.value = next;
  }

  if (participate && !isPlaytestClosed()) void recordSessionStart();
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

export function currentPlaytestScopeKey(): string {
  const accountKey = currentAccountKey();
  return consentScopeKey(accountKey, activeCohortFor(accountKey, playtestServerConfig.value));
}

function currentWriteScope(): Pick<PlaytestRecordScope, 'ownerKey' | 'cohort'> {
  const accountKey = currentAccountKey();
  return {
    ownerKey: accountKey,
    cohort: activeCohortFor(accountKey, playtestServerConfig.value),
  };
}

async function afterWrite(): Promise<void> {
  writesSinceTrim += 1;
  if (writesSinceTrim >= TRIM_EVERY_WRITES) {
    writesSinceTrim = 0;
    await trimPlaytest();
  }
  await refreshPlaytestCounts();
}

/** 记一条自动指标；未同意或测试已关停时是空操作 */
export async function recordPlaytestEvent(
  body: PlaytestEventBody,
  saveId?: string | null,
): Promise<void> {
  if (!isPlaytestCollecting()) return;
  try {
    const scope = currentWriteScope();
    const epoch = accountEpoch;
    const packVersion = context.packVersion();
    const saveKey = await saveKeyOf(saveId);
    if (
      epoch !== accountEpoch ||
      scope.cohort !== currentWriteScope().cohort ||
      !isPlaytestCollecting()
    )
      return;
    const event = {
      id: newId(),
      at: Date.now(),
      sessionId,
      saveKey,
      appVersion,
      packVersion,
      ...body,
    } as PlaytestEvent;
    await addPlaytestEvent(event, scope);
    await afterWrite();
  } catch (error) {
    console.warn('[playtest] 记录指标失败:', error);
  }
}

export async function recordSessionStart(): Promise<void> {
  if (!isPlaytestCollecting()) return;
  const scope = consentScopeKey(
    currentAccountKey(),
    activeCohortFor(currentAccountKey(), playtestServerConfig.value),
  );
  if (recordedSessionStarts.has(scope)) return;
  recordedSessionStarts.add(scope);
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

/** 楼层引擎回合收尾（use-turn-game.generate）调用：仅记录耗时、模型、token 与状态元数据 */
export async function recordFloorTurnEnd(
  input: FloorTurnEndProjectionInput,
  saveId?: string | null,
): Promise<void> {
  if (input.status === 'completed') sessionCompletedTurns += 1;
  if (!isPlaytestCollecting()) return;
  await recordPlaytestEvent(projectFloorTurnEnd(input), saveId);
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
  const { message, stack } = formatPlaytestAutoError(error);
  const dedupeKey = `${currentAccountKey() ?? 'local'}|${message}`;
  const seen = errorCounts.get(dedupeKey) ?? 0;
  if (seen >= 3) return;
  errorCounts.set(dedupeKey, seen + 1);
  void recordPlaytestEvent({
    kind: 'error',
    source,
    message,
    stack,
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
  survey?: PlaytestSurveyResponse;
  saveId?: string | null;
}

/** 玩家主动提交的反馈：不受自动采集开关限制；excerpt 只在玩家勾选时由调用方传入 */
export async function submitPlaytestReport(input: PlaytestReportInput): Promise<boolean> {
  try {
    const scope = currentWriteScope();
    const submittedSessionId = sessionId;
    const packVersion = context.packVersion();
    const saveKey = await saveKeyOf(input.saveId);
    const recentEventIds = await recentPlaytestEventIds(PLAYTEST_RECENT_EVENT_IDS, {
      ownerKey: scope.ownerKey,
      cohort: scope.cohort,
      saveKey,
    });
    const report: PlaytestReport = {
      id: newId(),
      at: Date.now(),
      sessionId: submittedSessionId,
      saveKey,
      appVersion,
      packVersion,
      category: input.category,
      severity: input.severity,
      text: scrubText(input.text.trim(), PLAYTEST_TEXT_LIMITS.reportText),
      recentEventIds,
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
      ...(input.survey
        ? {
            survey: {
              surveyId: input.survey.surveyId,
              surveyTitle: scrubText(input.survey.surveyTitle, 120),
              entry: input.survey.entry,
              answers: input.survey.answers.map((ans) => ({
                questionId: ans.questionId,
                questionTitle: scrubText(ans.questionTitle, 200),
                type: ans.type,
                value: typeof ans.value === 'string' ? scrubText(ans.value, 2000) : ans.value,
                ...(ans.labels ? { labels: ans.labels.map((l) => scrubText(l, 120)) } : {}),
              })),
            },
          }
        : {}),
    };
    await addPlaytestReport(report, scope);
    if (input.survey) markPlaytestSurveySubmitted(input.survey.surveyId);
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

function resolveManageScope(target: PlaytestDataTarget): PlaytestRecordScope {
  const accountKey = currentAccountKey();
  if (target.kind === 'current') return currentViewScope();
  if (target.kind === 'all') return { ownerKey: accountKey };
  return { ownerKey: accountKey, cohort: target.cohort };
}

export async function refreshPlaytestCounts(): Promise<void> {
  const epochAtStart = accountEpoch;
  const accountKey = currentAccountKey();
  const currentCohort = activeCohortFor(accountKey, playtestServerConfig.value);
  try {
    const [counts, cohorts] = await Promise.all([
      countPlaytest(currentViewScope(), currentPendingScope()),
      accountKey ? listPlaytestCohorts(accountKey) : Promise.resolve([]),
    ]);
    if (accountEpoch !== epochAtStart || currentAccountKey() !== accountKey) return;
    playtestCounts.value = counts;
    playtestHistoryCohorts.value = accountKey
      ? cohorts.filter((item) => item.cohort !== currentCohort)
      : [];
  } catch {
    /* 计数只是展示 */
  }
}

/** 「导出反馈包」：只导出当前账号（或未登录本机）归属的数据，支持按历史批次导出，纯 JSON，玩家可以打开看 */
export async function exportPlaytestFile(
  target: PlaytestDataTarget = { kind: 'current' },
): Promise<PlaytestCounts> {
  const { events, reports } = await listAllPlaytest(resolveManageScope(target));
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
  const cohortSuffix =
    target.kind === 'cohort'
      ? `-${(target.cohort ?? 'legacy').replace(/[^A-Za-z0-9._-]+/g, '_')}`
      : target.kind === 'all'
        ? '-all'
        : '';
  a.download = `fated-poem-playtest${cohortSuffix}-${sessionId.slice(0, 8)}-${Date.now()}.json`;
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

export async function clearPlaytestData(
  target: PlaytestDataTarget = { kind: 'current' },
): Promise<void> {
  await clearPlaytest(resolveManageScope(target));
  await refreshPlaytestCounts();
}

function scheduleConfigRetry(expectedEpoch: number, expectedAccountKey: string): void {
  if (configRetryTimer) return;
  configBackoffMs = Math.min(
    MAX_BACKOFF_MS,
    configBackoffMs ? configBackoffMs * 2 : INITIAL_CONFIG_BACKOFF_MS,
  );
  configBackoffUntil = Date.now() + configBackoffMs;
  configRetryTimer = setTimeout(() => {
    configRetryTimer = null;
    if (accountEpoch !== expectedEpoch || currentAccountKey() !== expectedAccountKey) return;
    void refreshPlaytestServerConfig().then((ok) => {
      if (ok) void uploadPlaytestNow();
    });
  }, configBackoffMs);
  (configRetryTimer as unknown as { unref?: () => void }).unref?.();
}

/** 向中心服取开关；按账号与切换版本复用请求，首次离线失败后带上限退避重试，并在恢复联网时自动补取（PT-03 / PT-07） */
export async function refreshPlaytestServerConfig(): Promise<boolean> {
  const accountKey = currentAccountKey();
  if (!accountKey || !discordSession.value) return false;
  const epochAtStart = accountEpoch;
  if (
    configFetching &&
    configFetching.epoch === epochAtStart &&
    configFetching.accountKey === accountKey
  ) {
    return configFetching.promise;
  }
  const entry: InFlightConfigFetch = {
    epoch: epochAtStart,
    accountKey,
    promise: Promise.resolve(false),
  };
  const promise = (async () => {
    try {
      const result = await authenticatedPackRequest('playtest/config');
      if (accountEpoch !== epochAtStart || currentAccountKey() !== accountKey) return false;
      const enabled = result.enabled === true;
      const canUpload =
        typeof result.canUpload === 'boolean'
          ? result.canUpload
          : enabled && isAccountEligibleInSession();
      configLoadedAccountKey = accountKey;
      configFailedAccountKey = null;
      configBackoffMs = 0;
      configBackoffUntil = 0;
      if (configRetryTimer) {
        clearTimeout(configRetryTimer);
        configRetryTimer = null;
      }
      playtestServerConfig.value = {
        enabled,
        canUpload,
        cohort: typeof result.cohort === 'string' ? result.cohort : null,
        endsAt: typeof result.endsAt === 'number' ? result.endsAt : null,
        survey: enabled ? normalizePlaytestSurvey(result.survey) : null,
      };
      return true;
    } catch (error) {
      console.warn('[playtest] 读取测试开关失败:', error);
      const status = error instanceof PackApiError ? error.status : 0;
      if (status !== 401 && accountEpoch === epochAtStart && currentAccountKey() === accountKey) {
        configFailedAccountKey = accountKey;
        scheduleConfigRetry(epochAtStart, accountKey);
      }
      return false;
    } finally {
      if (configFetching === entry) {
        configFetching = null;
      }
    }
  })();
  entry.promise = promise;
  configFetching = entry;
  return promise;
}

async function postBatch(batch: PlaytestBatch): Promise<void> {
  await authenticatedPackRequest('playtest/batch', batch);
}

async function postContactUpdate(
  payload: PlaytestContactUpdatePayload,
): Promise<Record<string, unknown>> {
  return authenticatedPackRequest('playtest/contact', payload);
}

/**
 * 同步持久化的待撤回联系授权（PT-01 / PT-06 / CP-04）：
 * - 独立于测试开关、截止时间与上传配额；
 * - 仅在服务端明确返回 `contactable: false` 时确认已撤回并清除待办；
 * - 若服务端返回 `contactable: true`（存在更新的授权决定），记录冲突并同步本机状态，停止无限重试旧请求。
 */
export async function syncPendingContactRevocation(
  targetAccountKey: string | null = currentAccountKey(),
): Promise<boolean> {
  if (!targetAccountKey || currentAccountKey() !== targetAccountKey || !discordSession.value) {
    return false;
  }
  const env = getEnvelope();
  const decidedAt = env.pendingRevocations[targetAccountKey];
  if (decidedAt === undefined) return true;
  const epochAtStart = accountEpoch;
  try {
    const result = await postContactUpdate({ schema: 1, contactable: false, decidedAt });
    if (result.contactable === false) {
      const latestEnv = getEnvelope();
      if (latestEnv.pendingRevocations[targetAccountKey] === decidedAt) {
        delete latestEnv.pendingRevocations[targetAccountKey];
      }
      delete latestEnv.revocationConflicts[targetAccountKey];
      saveEnvelope(latestEnv);
      if (accountEpoch === epochAtStart && currentAccountKey() === targetAccountKey) {
        playtestContactConflict.value = null;
      }
      return true;
    }
    if (result.contactable === true) {
      const serverConsentAt =
        typeof result.consentAt === 'number' && Number.isFinite(result.consentAt)
          ? result.consentAt
          : undefined;
      const serverTime =
        typeof result.serverTime === 'number' && Number.isFinite(result.serverTime)
          ? result.serverTime
          : undefined;
      const conflict: PlaytestContactConflict = {
        staleDecidedAt: decidedAt,
        ...(serverConsentAt !== undefined ? { serverConsentAt } : {}),
        detectedAt: Date.now(),
        message:
          '检测到另一设备提交了更新的联系授权决定，本次撤回未生效，服务端仍保留联系方式；如仍需撤回，请重新关闭或点击「重新撤回联系授权」。',
      };
      const latestEnv = getEnvelope();
      if (latestEnv.pendingRevocations[targetAccountKey] === decidedAt) {
        delete latestEnv.pendingRevocations[targetAccountKey];
        latestEnv.revocationConflicts[targetAccountKey] = conflict;
        const cohort = activeCohortFor(targetAccountKey, playtestServerConfig.value);
        const scope = consentScopeKey(targetAccountKey, cohort);
        const existingConsent = latestEnv.scopes[scope];
        if (existingConsent && existingConsent.decidedAt === decidedAt) {
          latestEnv.scopes[scope] = {
            ...existingConsent,
            contactable: true,
            decidedAt: Math.max(existingConsent.decidedAt, serverConsentAt ?? 0, serverTime ?? 0),
          };
        }
        saveEnvelope(latestEnv);
        if (accountEpoch === epochAtStart && currentAccountKey() === targetAccountKey) {
          playtestContactConflict.value = conflict;
          playtestConsent.value = readScopedConsent(targetAccountKey, playtestServerConfig.value);
        }
      }
      console.warn('[playtest] 撤回联系授权冲突：服务端存在更新的授权决定，已停止重试旧请求');
      return false;
    }
    console.warn('[playtest] 撤回联系授权响应缺少明确状态，已保留待重试标记');
    return false;
  } catch (error) {
    console.warn('[playtest] 同步撤回联系授权失败（已保留待重试标记）:', error);
    return false;
  }
}

/** 遇到联系授权冲突后，使用严格更新的时间戳重新发起撤回（PT-01） */
export async function retryPlaytestContactRevocation(): Promise<boolean> {
  const accountKey = currentAccountKey();
  if (!accountKey || !discordSession.value) return false;
  const cohort = activeCohortFor(accountKey, playtestServerConfig.value);
  const scope = consentScopeKey(accountKey, cohort);
  const env = getEnvelope();
  const previous = env.scopes[scope] ?? playtestConsent.value;
  const conflict = env.revocationConflicts[accountKey];
  const decidedAt = Math.max(
    Date.now(),
    playtestNow(),
    (previous?.decidedAt ?? 0) + 1,
    (conflict?.serverConsentAt ?? 0) + 1,
  );
  if (previous) {
    env.scopes[scope] = {
      ...previous,
      contactable: false,
      decidedAt,
    };
  }
  delete env.revocationConflicts[accountKey];
  env.pendingRevocations[accountKey] = decidedAt;
  saveEnvelope(env);
  playtestContactConflict.value = null;
  playtestConsent.value = readScopedConsent(accountKey, playtestServerConfig.value);
  return syncPendingContactRevocation(accountKey);
}

async function syncActiveContactOptIn(
  targetAccountKey: string,
  contactable: boolean,
  decidedAt: number,
): Promise<void> {
  if (currentAccountKey() !== targetAccountKey || !discordSession.value || !canUploadPlaytest()) {
    return;
  }
  try {
    await postContactUpdate({ schema: 1, contactable, decidedAt });
  } catch (error) {
    console.warn('[playtest] 同步联系授权失败:', error);
  }
}

/** 按完整 JSON 的 UTF-8 字节数与条数双重上限切出一批待上传记录（PT-05） */
export function packPlaytestBatchWithinBytes(
  events: PlaytestEvent[],
  reports: PlaytestReport[],
  contactable: boolean,
  contactConsentAt: number | undefined,
  maxBytes = PLAYTEST_MAX_BATCH_BYTES,
): PlaytestBatch {
  const makeEnvelope = (ev: PlaytestEvent[], rp: PlaytestReport[]): PlaytestBatch => ({
    schema: 1,
    contactable,
    ...(contactConsentAt !== undefined ? { contactConsentAt } : {}),
    events: ev,
    reports: rp,
  });

  const packedEvents: PlaytestEvent[] = [];
  const packedReports: PlaytestReport[] = [];
  let runningBytes = utf8ByteLength(makeEnvelope([], []));

  for (const ev of events) {
    if (packedEvents.length >= UPLOAD_EVENTS_PER_BATCH) break;
    const itemBytes = utf8ByteLength(ev) + 1;
    if (packedEvents.length + packedReports.length > 0 && runningBytes + itemBytes > maxBytes) {
      break;
    }
    packedEvents.push(ev);
    runningBytes += itemBytes;
  }

  for (const rp of reports) {
    if (packedReports.length >= UPLOAD_REPORTS_PER_BATCH) break;
    const itemBytes = utf8ByteLength(rp) + 1;
    if (packedEvents.length + packedReports.length > 0 && runningBytes + itemBytes > maxBytes) {
      break;
    }
    packedReports.push(rp);
    runningBytes += itemBytes;
  }

  let candidate = makeEnvelope(packedEvents, packedReports);
  while (packedEvents.length + packedReports.length > 1 && utf8ByteLength(candidate) > maxBytes) {
    if (packedReports.length > 0) packedReports.pop();
    else packedEvents.pop();
    candidate = makeEnvelope(packedEvents, packedReports);
  }
  return candidate;
}

function parseFailingItemIndex(
  message: string,
): { kind: 'events' | 'reports'; index: number } | null {
  const match = /^(events|reports)\[(\d+)\](?:\.|:|\s|$)/.exec(message.trim());
  if (!match) return null;
  const index = Number(match[2]);
  if (!Number.isSafeInteger(index) || index < 0) return null;
  return { kind: match[1] as 'events' | 'reports', index };
}

function splitItemsInHalf(
  events: PlaytestEvent[],
  reports: PlaytestReport[],
): [
  { events: PlaytestEvent[]; reports: PlaytestReport[] },
  { events: PlaytestEvent[]; reports: PlaytestReport[] },
] {
  if (events.length > 0 && reports.length > 0) {
    return [
      { events, reports: [] },
      { events: [], reports },
    ];
  }
  if (events.length > 1) {
    const mid = Math.floor(events.length / 2);
    return [
      { events: events.slice(0, mid), reports: [] },
      { events: events.slice(mid), reports: [] },
    ];
  }
  const mid = Math.floor(reports.length / 2);
  return [
    { events: [], reports: reports.slice(0, mid) },
    { events: [], reports: reports.slice(mid) },
  ];
}

async function deliverBatchWithIsolation(
  batch: PlaytestBatch,
  expectedEpoch: number,
  expectedAccountKey: string,
): Promise<{ uploaded: number; quarantined: number; abortedByAccountSwitch: boolean }> {
  if (accountEpoch !== expectedEpoch || currentAccountKey() !== expectedAccountKey) {
    return { uploaded: 0, quarantined: 0, abortedByAccountSwitch: true };
  }
  const { events, reports, contactable, contactConsentAt } = batch;
  const total = events.length + reports.length;
  if (total === 0) return { uploaded: 0, quarantined: 0, abortedByAccountSwitch: false };

  const eventIds = events.map((e) => e.id);
  const reportIds = reports.map((r) => r.id);

  try {
    await postBatch(batch);
    await markPlaytestUploaded(eventIds, reportIds, Date.now());
    return {
      uploaded: total,
      quarantined: 0,
      abortedByAccountSwitch:
        accountEpoch !== expectedEpoch || currentAccountKey() !== expectedAccountKey,
    };
  } catch (error) {
    // 1) 请求体超限（含反代返回的非 JSON 413）：二分拆小重试，单条超限则隔离保留（PT-05）
    if (error instanceof PackApiError && error.status === 413) {
      if (total === 1) {
        await quarantinePlaytest(eventIds, reportIds, error.message || 'REQUEST_TOO_LARGE');
        return { uploaded: 0, quarantined: 1, abortedByAccountSwitch: false };
      }
      const [left, right] = splitItemsInHalf(events, reports);
      const r1 = await deliverBatchWithIsolation(
        {
          schema: 1,
          contactable,
          ...(contactConsentAt !== undefined ? { contactConsentAt } : {}),
          ...left,
        },
        expectedEpoch,
        expectedAccountKey,
      );
      if (r1.abortedByAccountSwitch) return r1;
      const r2 = await deliverBatchWithIsolation(
        {
          schema: 1,
          contactable,
          ...(contactConsentAt !== undefined ? { contactConsentAt } : {}),
          ...right,
        },
        expectedEpoch,
        expectedAccountKey,
      );
      return {
        uploaded: r1.uploaded + r2.uploaded,
        quarantined: r1.quarantined + r2.quarantined,
        abortedByAccountSwitch: r2.abortedByAccountSwitch,
      };
    }

    // 2) 仅对明确的 `400 INVALID_PLAYTEST_BATCH` 数据校验失败拆批定位并隔离坏记录，绝不删正常反馈（PT-04）
    if (
      error instanceof PackApiError &&
      error.status === 400 &&
      error.code === 'INVALID_PLAYTEST_BATCH'
    ) {
      if (total === 1) {
        await quarantinePlaytest(eventIds, reportIds, error.message);
        return { uploaded: 0, quarantined: 1, abortedByAccountSwitch: false };
      }

      const pinpointed = parseFailingItemIndex(error.message);
      if (pinpointed?.kind === 'events' && pinpointed.index < events.length) {
        const bad = events[pinpointed.index]!;
        await quarantinePlaytest([bad.id], [], error.message);
        const remainingEvents = events.filter((_, idx) => idx !== pinpointed.index);
        const rest = await deliverBatchWithIsolation(
          {
            schema: 1,
            contactable,
            ...(contactConsentAt !== undefined ? { contactConsentAt } : {}),
            events: remainingEvents,
            reports,
          },
          expectedEpoch,
          expectedAccountKey,
        );
        return {
          uploaded: rest.uploaded,
          quarantined: 1 + rest.quarantined,
          abortedByAccountSwitch: rest.abortedByAccountSwitch,
        };
      }
      if (pinpointed?.kind === 'reports' && pinpointed.index < reports.length) {
        const bad = reports[pinpointed.index]!;
        await quarantinePlaytest([], [bad.id], error.message);
        const remainingReports = reports.filter((_, idx) => idx !== pinpointed.index);
        const rest = await deliverBatchWithIsolation(
          {
            schema: 1,
            contactable,
            ...(contactConsentAt !== undefined ? { contactConsentAt } : {}),
            events,
            reports: remainingReports,
          },
          expectedEpoch,
          expectedAccountKey,
        );
        return {
          uploaded: rest.uploaded,
          quarantined: 1 + rest.quarantined,
          abortedByAccountSwitch: rest.abortedByAccountSwitch,
        };
      }

      // 服务端未给出精确下标时，二分拆批定位坏记录，保证合法反馈恰好送达一次
      const [left, right] = splitItemsInHalf(events, reports);
      const r1 = await deliverBatchWithIsolation(
        {
          schema: 1,
          contactable,
          ...(contactConsentAt !== undefined ? { contactConsentAt } : {}),
          ...left,
        },
        expectedEpoch,
        expectedAccountKey,
      );
      if (r1.abortedByAccountSwitch) return r1;
      const r2 = await deliverBatchWithIsolation(
        {
          schema: 1,
          contactable,
          ...(contactConsentAt !== undefined ? { contactConsentAt } : {}),
          ...right,
        },
        expectedEpoch,
        expectedAccountKey,
      );
      return {
        uploaded: r1.uploaded + r2.uploaded,
        quarantined: r1.quarantined + r2.quarantined,
        abortedByAccountSwitch: r2.abortedByAccountSwitch,
      };
    }

    // 其他 400（非 INVALID_PLAYTEST_BATCH）及其他 HTTP/网络错误：保留待上传数据并向外报告原因
    throw error;
  }
}

/**
 * 把当前账号与批次下待上传的数据分批发出：
 * - 先同步该账号挂起的撤回联系授权（不受测试关停限制）
 * - 若启动时离线尚未拿到配置且退避已到期，先自动补取配置（PT-07）
 * - `400 INVALID_PLAYTEST_BATCH`：拆批隔离无效记录，合法反馈照常送达且本地保留可导出（PT-04）
 * - 其他 `400`：保留数据并提示原因
 * - `401/403`：未登录 / 无资格 / 测试关停 → 停下并在关停时冻结新采集
 * - `429` / 网络错误：按 `Retry-After` 与指数退避重试
 */
export function uploadPlaytestNow(): Promise<void> {
  if (uploading) return uploading;
  let run: Promise<void> | null = null;
  run = (async () => {
    const epochAtStart = accountEpoch;
    const ownerKey = currentAccountKey();
    try {
      if (!ownerKey || !discordSession.value) return;

      // 即使测试已关停也要优先补传离线期间挂起的撤回联系授权（PT-06 / CP-04）
      await syncPendingContactRevocation(ownerKey);
      if (accountEpoch !== epochAtStart || currentAccountKey() !== ownerKey) return;

      // 启动时离线导致取配置失败，恢复联网后无需刷新页面即可补取配置（PT-07）
      if (
        playtestServerConfig.value === null &&
        configFailedAccountKey === ownerKey &&
        configLoadedAccountKey !== ownerKey &&
        Date.now() >= configBackoffUntil &&
        !isPlaytestClosed()
      ) {
        await refreshPlaytestServerConfig();
      }
      if (accountEpoch !== epochAtStart || currentAccountKey() !== ownerKey) return;

      if (!canUploadPlaytest() || isPlaytestClosed()) return;
      if (Date.now() < backoffUntil) return;

      let quarantinedInRun = 0;
      for (;;) {
        if (accountEpoch !== epochAtStart || currentAccountKey() !== ownerKey) return;
        const pendingScope = currentPendingScope();
        const pending = await listPendingPlaytest(
          UPLOAD_EVENTS_PER_BATCH,
          UPLOAD_REPORTS_PER_BATCH,
          pendingScope,
        );
        if (pending.events.length === 0 && pending.reports.length === 0) break;

        const consent = playtestConsent.value;
        const batch = packPlaytestBatchWithinBytes(
          pending.events,
          pending.reports,
          consent?.contactable === true,
          consent?.decidedAt,
          PLAYTEST_MAX_BATCH_BYTES,
        );
        const outcome = await deliverBatchWithIsolation(batch, epochAtStart, ownerKey);
        quarantinedInRun += outcome.quarantined;
        if (outcome.abortedByAccountSwitch) return;
        backoffMs = 0;
      }

      if (accountEpoch !== epochAtStart || currentAccountKey() !== ownerKey) return;
      const quarantinedCounts = await countQuarantinedPlaytest(currentPendingScope());
      const totalQuarantined = Math.max(
        quarantinedInRun,
        quarantinedCounts.events + quarantinedCounts.reports,
      );
      if (totalQuarantined > 0) {
        playtestUploadStatus.value = {
          at: Date.now(),
          ok: false,
          message: `有 ${totalQuarantined} 条记录格式未通过校验已隔离，其余已上传（本地数据仍可导出）`,
        };
      } else {
        playtestUploadStatus.value = { at: Date.now(), ok: true, message: '已全部上传' };
      }
    } catch (error) {
      if (accountEpoch !== epochAtStart || currentAccountKey() !== ownerKey) return;
      const status = error instanceof PackApiError ? error.status : 0;
      const code = error instanceof PackApiError ? error.code : '';
      if (status === 401 || status === 403) {
        if (error instanceof PackApiError && /PLAYTEST_(DISABLED|ENDED)/.test(code)) {
          playtestServerConfig.value = {
            ...(playtestServerConfig.value ?? { cohort: null, endsAt: null }),
            enabled: false,
            canUpload: false,
          };
        } else if (status === 403 && playtestServerConfig.value) {
          playtestServerConfig.value = {
            ...playtestServerConfig.value,
            canUpload: false,
          };
        }
      } else if (status !== 400) {
        backoffMs = Math.min(MAX_BACKOFF_MS, backoffMs ? backoffMs * 2 : INITIAL_UPLOAD_BACKOFF_MS);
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
      if (uploading === run) uploading = null;
      // 上传途中若发生了换号（含 A→B→A），等旧请求收尾后为新状态触发一次独立检查
      if (
        currentAccountKey() &&
        (currentAccountKey() !== ownerKey || accountEpoch !== epochAtStart)
      ) {
        void uploadPlaytestNow();
      }
    }
  })();
  uploading = run;
  return run;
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

let watchersInstalled = false;
let cleanupListeners: (() => void) | null = null;

/**
 * 启动：取开关、同步挂起的撤回授权、记会话开始、补传积压、监听恢复联网与页面隐藏（全局错误钩子由 main.ts 装）。
 * 全部 void + catch，任何一步都不许拦住启动。
 */
export async function initPlaytest(): Promise<void> {
  if (!watchersInstalled) {
    watchersInstalled = true;
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') void uploadPlaytestNow();
    };
    const onOnline = () => {
      configBackoffMs = 0;
      configBackoffUntil = 0;
      if (configRetryTimer) {
        clearTimeout(configRetryTimer);
        configRetryTimer = null;
      }
      backoffMs = 0;
      backoffUntil = 0;
      void syncPendingContactRevocation();
      void refreshPlaytestServerConfig().then(() => uploadPlaytestNow());
    };
    globalThis.document?.addEventListener('visibilitychange', onVisibilityChange);
    globalThis.window?.addEventListener('online', onOnline);
    cleanupListeners = () => {
      globalThis.document?.removeEventListener('visibilitychange', onVisibilityChange);
      globalThis.window?.removeEventListener('online', onOnline);
      watchersInstalled = false;
    };
  }
  // 抑制未使用警告并保留调试钩子
  void lastObservedAccountKey;
  void cleanupListeners;

  await syncPendingContactRevocation();
  await refreshPlaytestServerConfig();
  await recordSessionStart();
  await refreshPlaytestCounts();
  void uploadPlaytestNow();
}
