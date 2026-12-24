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

export interface FloorTurnEndProjectionInput {
  turn: number;
  status: 'completed' | 'failed' | 'cancelled';
  durationMs: number;
  protocol?: string;
  model?: string;
  metrics?: Record<string, unknown>;
  error?: string;
  agentId?: string;
}

function clampInt(value: unknown, fallback: number, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.round(value)));
}

function extractFloorTokens(metrics: Record<string, unknown> | undefined): number {
  const usage =
    metrics && typeof metrics.usage === 'object' && metrics.usage !== null
      ? (metrics.usage as Record<string, unknown>)
      : undefined;
  if (!usage) return 0;
  if (typeof usage.totalTokens === 'number' && Number.isFinite(usage.totalTokens)) {
    return clampInt(usage.totalTokens, 0, 0, 1_000_000_000);
  }
  const input =
    typeof usage.inputTokens === 'number' && Number.isFinite(usage.inputTokens)
      ? Math.max(0, usage.inputTokens)
      : 0;
  const output =
    typeof usage.outputTokens === 'number' && Number.isFinite(usage.outputTokens)
      ? Math.max(0, usage.outputTokens)
      : 0;
  return clampInt(input + output, 0, 0, 1_000_000_000);
}

/**
 * 楼层引擎回合 → `turn_end` 事件体。
 * 与 {@link projectTurnEnd} 同样逐字段挑选元数据，绝不读取提示词、正文、原始回复或连接地址。
 */
export function projectFloorTurnEnd(
  input: FloorTurnEndProjectionInput,
): Extract<PlaytestEventBody, { kind: 'turn_end' }> {
  const metrics = input.metrics;
  const durationMs = clampInt(input.durationMs, 0, 0, 86_400_000);
  const agentDurationMs = clampInt(metrics?.durationMs, durationMs, 0, 86_400_000);
  const rawRequests = Array.isArray(metrics?.requests) ? metrics.requests.length : undefined;
  const rounds = clampInt(metrics?.mainRequests ?? rawRequests, 1, 1, 1000);
  const rawAgentId = typeof input.agentId === 'string' ? scrubText(input.agentId, 64).trim() : '';
  const rawProtocol =
    typeof input.protocol === 'string' ? scrubText(input.protocol, 32).trim() : '';
  const metricModel =
    typeof metrics?.model === 'string' ? scrubText(metrics.model, 128).trim() : '';
  const fallbackModel = typeof input.model === 'string' ? scrubText(input.model, 128).trim() : '';
  const ok = input.status === 'completed';

  const call: PlaytestAgentCall = {
    agentId: rawAgentId || 'direct_main',
    protocol: rawProtocol || 'unknown',
    model: metricModel || fallbackModel || 'unknown',
    durationMs: agentDurationMs,
    tokensUsed: extractFloorTokens(metrics),
    rounds,
    ok,
  };
  if (!ok) {
    call.errorCode =
      input.status === 'cancelled' ? 'aborted' : classifyAgentError(input.error ?? '');
  }

  return {
    kind: 'turn_end',
    turn: clampInt(input.turn, 0, 0, 1_000_000),
    status: input.status,
    durationMs,
    agents: [call],
    storyContextV2: false,
  };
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
  /\b(?:sk|rk)-[\w-]{8,}/g,
  /\bAIza[\w-]{20,}/g,
  /\bBearer\s+[\w.~+/-]+=*/gi,
  /\bBasic\s+[A-Za-z0-9+/=]{8,}/gi,
  /\bdps1\.[\w-]+\.[\w-]+/g,
  /(?:[?&]|\b)(?:api[-_]?key|x-api-key|x-goog-api-key|access[-_]?token|refresh[-_]?token|client[-_]?secret|id[-_]?token|auth(?:orization)?|token|key|secret|password|passwd|sig(?:nature)?)\s*[:=]\s*[^\s&'")#<>]+/gi,
];

/**
 * 自由文本脱敏：剥密钥形态子串，URL 去除协议/主机/查询参数与片段（只保留纯路径及可选源码行号），再截断。
 * 本机源码路径（/src/ui/...）对排查有用，路径部分保留。
 */
export function scrubText(text: string, max: number): string {
  // 1) 去除 URL scheme + 主机授权段，仅保留 pathname
  let value = text.replace(
    /\b[a-z][a-z0-9+.-]*:\/\/[^\s/'")?#<>]+([^\s'")?#<>]*)/gi,
    (_match, pathname: string) => pathname || '',
  );
  // 2) 去除路径上的查询参数（兼容 Vite 开发态 `/src/a.ts?t=123:10:2` 尾部行号）
  value = value.replace(
    /(\/[A-Za-z0-9._~:/@-]*)\?[^\s'")#<>]*?(:\d+(?::\d+)?)?(?=[)\s'"#<>]|$)/g,
    (_match, pathPart: string, loc?: string) => `${pathPart}${loc ?? ''}`,
  );
  // 3) 去除路径上的 hash 片段
  value = value.replace(
    /(\/[A-Za-z0-9._~:/@-]*)#[^\s'")<>]*?(:\d+(?::\d+)?)?(?=[)\s'"<>]|$)/g,
    (_match, pathPart: string, loc?: string) => `${pathPart}${loc ?? ''}`,
  );
  // 4) 替换密钥与敏感参数形态
  value = SECRET_PATTERNS.reduce((acc, pattern) => acc.replace(pattern, '[redacted]'), value);
  return value.slice(0, max);
}

/** 栈只留前 N 帧并脱敏 */
export function scrubStack(stack: string | undefined): string {
  if (!stack) return '';
  const lines = stack.split('\n').slice(0, PLAYTEST_TEXT_LIMITS.stackFrames + 1);
  return scrubText(lines.join('\n'), PLAYTEST_TEXT_LIMITS.errorStack);
}

const SAFE_SOURCE_PATH =
  /(?:^|[\s(])((?:\/(?:src|server|assets|dist|dist-ui|tests|scripts)|@fs\/[^\s)'"?#:]+)[^\s)'"?#:]*?)(?:\?[^\s)'"#]*?)?(?:#[^\s)'"]*?)?(:\d+(?::\d+)?)(?=[)\s]|$)/;
const SAFE_ERROR_NAME = /^[A-Za-z][A-Za-z0-9_$.-]{0,63}$/;
const SAFE_FIXED_CODE = /^[A-Z0-9_:-]{2,64}$/;
const SAFE_FN_SYMBOL = /^[A-Za-z_$][\w$.<>[\]-]{0,79}$/;

function extractAllowedStackFrames(stack: string | undefined): {
  frames: string[];
  topLocation: string | null;
} {
  if (!stack) return { frames: [], topLocation: null };
  const frames: string[] = [];
  let topLocation: string | null = null;
  for (const rawLine of stack.split('\n')) {
    const trimmed = rawLine.trim();
    // 跳过首行 `Error: <任意消息>`，只解析标准堆栈帧，防止异常消息里的业务正文或敏感查询串从 stack 漏出
    if (!trimmed.startsWith('at ') && !trimmed.includes('@')) continue;
    // 先剥掉协议和主机，便于统一提取源码相对路径
    const hostStripped = trimmed.replace(/\b[a-z][a-z0-9+.-]*:\/\/[^\s/'")?#<>]+/gi, '');
    const locMatch = SAFE_SOURCE_PATH.exec(hostStripped);
    if (!locMatch) continue;
    const rawPath = locMatch[1]!.startsWith('@fs/') ? '/@fs' : locMatch[1]!;
    const location = `${rawPath}${locMatch[2]!}`;
    if (!topLocation) topLocation = location;

    let fnName = '';
    if (trimmed.startsWith('at ')) {
      const head =
        trimmed
          .slice(3)
          .replace(/^async\s+/, '')
          .split(/\s+\(/)[0]
          ?.trim() ?? '';
      if (SAFE_FN_SYMBOL.test(head)) fnName = head;
    } else {
      const head = trimmed.split('@')[0]?.trim() ?? '';
      if (SAFE_FN_SYMBOL.test(head)) fnName = head;
    }
    frames.push(fnName ? `    at ${fnName} (${location})` : `    at ${location}`);
    if (frames.length >= PLAYTEST_TEXT_LIMITS.stackFrames) break;
  }
  return { frames, topLocation };
}

/**
 * 自动报错结构化脱敏（PT-03）：
 * 只输出「错误类名 + 归一化错误分类 + 固定错误码/HTTP状态码 + 允许保留的源码位置」，
 * 不拼接原始 `error.message` 自由文本，也不保留 `stack` 首行消息或任何 URL 查询参数/片段，
 * 从结构上杜绝凭据查询值与业务正文随全局错误钩子外泄。
 */
export function formatPlaytestAutoError(error: unknown): { message: string; stack: string } {
  const errObj =
    error && typeof error === 'object' ? (error as Record<string, unknown>) : undefined;
  const rawName = typeof errObj?.name === 'string' ? errObj.name.trim() : '';
  const safeName = SAFE_ERROR_NAME.test(rawName)
    ? rawName
    : error instanceof Error
      ? 'Error'
      : 'NonErrorThrow';
  const rawMessage =
    typeof errObj?.message === 'string'
      ? errObj.message
      : error instanceof Error
        ? error.message
        : String(error ?? '');
  const category = classifyAgentError(rawMessage);

  const rawCode =
    typeof errObj?.code === 'string'
      ? errObj.code.trim()
      : typeof errObj?.code === 'number' && Number.isSafeInteger(errObj.code)
        ? String(errObj.code)
        : '';
  const safeCode = SAFE_FIXED_CODE.test(rawCode) ? rawCode : null;
  const rawStatus =
    typeof errObj?.status === 'number' &&
    Number.isSafeInteger(errObj.status) &&
    errObj.status >= 100 &&
    errObj.status <= 599
      ? errObj.status
      : null;

  const rawStack = typeof errObj?.stack === 'string' ? errObj.stack : undefined;
  const { frames, topLocation } = extractAllowedStackFrames(rawStack);

  const parts = [`${safeName} [${category}]`];
  if (safeCode) parts.push(`code=${safeCode}`);
  if (rawStatus !== null) parts.push(`status=${rawStatus}`);
  if (topLocation) parts.push(`@ ${topLocation}`);

  const message = parts.join(' ').slice(0, PLAYTEST_TEXT_LIMITS.errorMessage);
  const stack = frames.join('\n').slice(0, PLAYTEST_TEXT_LIMITS.errorStack);
  return { message, stack };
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
