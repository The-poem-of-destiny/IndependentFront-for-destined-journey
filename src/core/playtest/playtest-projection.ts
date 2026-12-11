/**
 * 实机测试数据的纯函数层：调试回合 → `turn_end` 投影、错误归类、文本脱敏、环形上限判定。
 * 无 I/O、无时钟、无随机（id / 时间由调用方传入），引擎单测直接跑。
 *
 * 🔴 投影**逐字段挑选**，绝不 spread `DebugAgentEntry` / `DebugTurnRecord` ——
 *    后者带着 messages / rawResponse / reasoning / baseUrl，展开一次就把受保护内容带出去了。
 *    哨兵测试（tests/core/playtest/）钉着这条。
 */
import type { DebugTurnRecord } from '../types/types';
import type {
  PlaytestAgentCall,
  PlaytestErrorCode,
  PlaytestEventBody,
} from '../types/types-playtest';

export const PLAYTEST_MAX_EVENTS = 5000;
export const PLAYTEST_MAX_REPORTS = 200;
export const PLAYTEST_RECENT_EVENT_IDS = 20;
export const PLAYTEST_TEXT_LIMITS = {
  errorMessage: 300,
  errorStack: 2000,
  stackFrames: 8,
  reportText: 4000,
  excerpt: 2000,
} as const;

/** 把一条 Agent 错误串归入有限的几类；原文不出本机 */
export function classifyAgentError(error: string): PlaytestErrorCode {
  const text = error.toLowerCase();
  if (/abort|取消|cancel/.test(text)) return 'aborted';
  if (/timeout|timed out|超时/.test(text)) return 'timeout';
  const status =
    /\b(?:http|status)\D{0,3}([45]\d\d)\b/.exec(text)?.[1] ?? /\b([45]\d\d)\b/.exec(text)?.[1];
  if (status) return status.startsWith('4') ? 'http_4xx' : 'http_5xx';
  if (/json|parse|解析|xml|格式/.test(text)) return 'parse';
  return 'other';
}

/**
 * 调试回合 → `turn_end` 事件体。`protocolOf` 由调用方按 endpointId 查 API 源（源可能已删，返回 unknown）。
 * 仍在 running 的回合不该被投影，调用方只在 finish 时调用。
 */
export function projectTurnEnd(
  turn: DebugTurnRecord,
  protocolOf: (endpointId: string) => string,
): Extract<PlaytestEventBody, { kind: 'turn_end' }> {
  const agents: PlaytestAgentCall[] = turn.entries.map((entry) => {
    const call: PlaytestAgentCall = {
      agentId: entry.agentId,
      protocol: protocolOf(entry.endpointId),
      model: entry.model || 'unknown',
      durationMs: Math.max(0, Math.round(entry.duration)),
      tokensUsed: Math.max(0, Math.round(entry.tokensUsed)),
      rounds: Math.max(1, entry.providerRounds?.length ?? 1),
      ok: !entry.error,
    };
    if (entry.error) call.errorCode = classifyAgentError(entry.error);
    return call;
  });
  return {
    kind: 'turn_end',
    turn: turn.turn,
    status: turn.status === 'running' ? 'failed' : turn.status,
    durationMs: Math.max(0, (turn.completedAt ?? turn.startedAt) - turn.startedAt),
    agents,
    storyContextV2: turn.storyContext !== undefined,
  };
}

const SECRET_PATTERNS: RegExp[] = [
  /\bsk-[\w-]{8,}/g,
  /\bBearer\s+[\w.~+/-]+=*/gi,
  /\bdps1\.[\w-]+\.[\w-]+/g,
  /\b(?:api[-_]?key|x-api-key|x-goog-api-key)\s*[:=]\s*\S+/gi,
];

/**
 * 自由文本脱敏：剥密钥形态子串，URL 只留路径（自建 / 内网地址本身就是隐私），再截断。
 * 本机源码路径（/src/ui/...）对排查有用，路径部分保留。
 */
export function scrubText(text: string, max: number): string {
  let value = SECRET_PATTERNS.reduce((acc, pattern) => acc.replace(pattern, '[redacted]'), text);
  value = value.replace(/\b[a-z][a-z0-9+.-]*:\/\/[^\s/'")]+/gi, '');
  return value.slice(0, max);
}

/** 栈只留前 N 帧并脱敏 */
export function scrubStack(stack: string | undefined): string {
  if (!stack) return '';
  const lines = stack.split('\n').slice(0, PLAYTEST_TEXT_LIMITS.stackFrames + 1);
  return scrubText(lines.join('\n'), PLAYTEST_TEXT_LIMITS.errorStack);
}

/** saveId → 12 位十六进制摘要（SHA-256 前缀）；只用于把同档事件串起来 */
export async function hashSaveKey(saveId: string): Promise<string | null> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) return null;
  const digest = await subtle.digest('SHA-256', new TextEncoder().encode(`playtest:${saveId}`));
  return Array.from(new Uint8Array(digest).slice(0, 6), (b) =>
    b.toString(16).padStart(2, '0'),
  ).join('');
}
