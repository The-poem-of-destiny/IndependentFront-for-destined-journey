/**
 * 实机测试数据收集的类型分册（设计：docs/planning/2026-11-11-playtest-feedback-design.md §3）。
 *
 * 线格式与中心服 `fate-content-pack-server/types.ts` 的 `Playtest*` 逐字段对齐；两仓不共享依赖，
 * 改字段时**两边一起改**（中心服白名单会丢弃未知字段、拒绝未知 kind）。
 * 照 types-map 的规矩**不 import types.ts**，边不成环。
 *
 * 🔴 这里没有、也不许加任何承载提示词 / 响应正文 / API Key / baseUrl 的字段 ——
 *    隐私分级 §2 的「禁」列是靠类型结构保证的，不是靠调用方自觉。
 */

type PlaytestTurnStatus = 'completed' | 'failed' | 'cancelled';
export type PlaytestErrorCode = 'timeout' | 'http_4xx' | 'http_5xx' | 'parse' | 'aborted' | 'other';
export type PlaytestPlayerAction =
  | 'rollback'
  | 'restore_snapshot'
  | 'regenerate'
  | 'prose_rewrite'
  | 'restart_combat'
  | 'cancel_generation';
export type PlaytestErrorSource = 'vue' | 'window' | 'promise';
export type PlaytestReportCategory =
  'bug' | 'narrative' | 'balance' | 'ui' | 'performance' | 'other';
export type PlaytestReportSeverity = 'blocker' | 'major' | 'minor';
export type PlaytestSurveyQuestionType = 'rating' | 'single' | 'multi' | 'text';
export type PlaytestSurveyEntry = 'home' | 'menu' | 'prompt';

export interface PlaytestSurveyOption {
  value: string;
  label: string;
}

export interface PlaytestSurveyQuestion {
  id: string;
  type: PlaytestSurveyQuestionType;
  title: string;
  description?: string;
  required?: boolean;
  options?: PlaytestSurveyOption[];
  min?: number;
  max?: number;
  multiline?: boolean;
  placeholder?: string;
  maxLength?: number;
}

export interface PlaytestSurvey {
  id: string;
  title: string;
  description?: string;
  entryLabel?: string;
  questions: PlaytestSurveyQuestion[];
}

export interface PlaytestSurveyAnswer {
  questionId: string;
  questionTitle: string;
  type: PlaytestSurveyQuestionType;
  value: number | string | string[];
  labels?: string[];
}

export interface PlaytestSurveyResponse {
  surveyId: string;
  surveyTitle: string;
  entry: PlaytestSurveyEntry;
  answers: PlaytestSurveyAnswer[];
}

interface PlaytestEventBase {
  id: string;
  at: number;
  /** 每次打开应用生成一次，只在内存里 */
  sessionId: string;
  /** saveId 的 SHA-256 前 12 位；无存档语境时为 null */
  saveKey: string | null;
  appVersion: string;
  packVersion: string | null;
}

export interface PlaytestAgentCall {
  agentId: string;
  /** LLM 协议（openai-chat / gemini / claude-messages）；源已删除时为 unknown */
  protocol: string;
  model: string;
  durationMs: number;
  tokensUsed: number;
  /** provider 往返轮次（agentic 工具循环每轮计一次）；不是重试次数 */
  rounds: number;
  ok: boolean;
  errorCode?: PlaytestErrorCode;
}

export type PlaytestEventBody =
  | { kind: 'session_start'; ua: string; viewport: [number, number]; theme: string }
  | {
      kind: 'turn_end';
      turn: number;
      status: PlaytestTurnStatus;
      durationMs: number;
      agents: PlaytestAgentCall[];
      storyContextV2: boolean;
    }
  | { kind: 'player_action'; action: PlaytestPlayerAction }
  | { kind: 'combat_end'; rounds: number; outcome: string; durationMs: number }
  | { kind: 'error'; source: PlaytestErrorSource; message: string; stack: string; view: string };

export type PlaytestEvent = PlaytestEventBase & PlaytestEventBody;

export interface PlaytestExcerpt {
  playerInput: string;
  narrative: string;
}

export interface PlaytestReport {
  id: string;
  at: number;
  sessionId: string;
  saveKey: string | null;
  appVersion: string;
  packVersion: string | null;
  category: PlaytestReportCategory;
  severity: PlaytestReportSeverity;
  text: string;
  rating?: 1 | 2 | 3 | 4 | 5;
  turn?: number;
  /** L2：玩家逐条勾选才有 */
  excerpt?: PlaytestExcerpt;
  /** 结构化实机测试问卷回答（可选） */
  survey?: PlaytestSurveyResponse;
  /** 提交时刻最近的事件 id，供分析时回放上下文 */
  recentEventIds: string[];
}

/**
 * 本地落库形状：
 * - `uploadedAt === 0` 表示待上传（Dexie 不索引 undefined，故用 0）
 * - `uploadedAt > 0` 表示已上传时间戳
 * - `uploadedAt === -1` 表示被中心服 `400 INVALID_PLAYTEST_BATCH` 判定无效并已隔离（不自动重试，保留本地可导出）
 * - `ownerKey` / `cohort` 为本机账号与批次归属隔离元数据，导出与上传前剥离
 */
export interface PlaytestLocalRecordMeta {
  uploadedAt: number;
  ownerKey?: string | null;
  cohort?: string | null;
  quarantineError?: string;
}

export type PlaytestEventRecord = PlaytestEvent & PlaytestLocalRecordMeta;
export type PlaytestReportRecord = PlaytestReport & PlaytestLocalRecordMeta;

export interface PlaytestBatch {
  schema: 1;
  contactable: boolean;
  contactConsentAt?: number;
  events: PlaytestEvent[];
  reports: PlaytestReport[];
}

export interface PlaytestContactUpdatePayload {
  schema: 1;
  contactable: boolean;
  decidedAt?: number;
}

/** 「导出反馈包」文件形状；与中心服导出脚本同为 schema 1，分析脚本两种都吃 */
export interface PlaytestExportFile {
  schema: 1;
  source: 'client';
  exportedAt: string;
  appVersion: string;
  events: PlaytestEvent[];
  reports: PlaytestReport[];
}
