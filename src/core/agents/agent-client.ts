/**
 * Agent API Client — OpenAI 兼容 /chat/completions 客户端
 *
 * 特性:
 * - 每 Agent 独立 userId (DeepSeek 缓存隔离)
 * - 自动重试 (指数退避)
 * - 超时控制
 * - 缓存命中检测
 * - 支持 AbortSignal 外部取消
 * - 🆕 Phase 8.5: chatWithTools() 多轮工具调用
 */

import { filterNsfwMessages, nsfwEnabled } from '../content/nsfw-filter';
import type { AgentProviderRound, ApiEndpoint, AgentResult, ToolDefinition } from '../types/types';
import { scheduleApiRequest } from '../api/api-rpm-limiter';
import {
  DEFAULT_LLM_TIMEOUT_MS,
  type LlmMessage,
  type JsonObject,
  type NativeLlmContent,
} from '../types/types-api';
import {
  buildLlmRequest,
  createLlmStreamAccumulator,
  parseLlmResponse,
  type BuiltLlmRequest,
} from '../api/llm-adapter';
import { buildLlmTransportHeaders, postLlmRequest } from '../api/transport';
import {
  formatControlledProxyError,
  formatDirectTransportHint,
  isHtmlResponse,
  parseControlledProxyErrorText,
  SPA_HTML_RESPONSE_ERROR,
} from '../api/direct-transport';
import { directCacheUsage } from '../api/prompt-caching';
import { isEngineLogEnabled, logEngine, registerLogSecret } from '../runtime/engine-logger';
import type { EngineLogContext } from '../runtime/engine-logger';
import { redactSecrets } from '../utils/redact-secrets';

/** 内部扩展 — 包含原始 tool_calls 数据 */
type InternalAgentResult = AgentResult & {
  _toolCalls?: any[];
  _nativeAssistant?: NativeLlmContent;
};

/**
 * 全 system 消息时补的那条 user 消息的内容 —— **不许改成空串**，理由见 `ensureUserMessage`。
 * 导出仅供单测断言「它非空」；Delta 会话（T2）首轮 user 也以它为「继续」触发开头。
 */
export const USER_PLACEHOLDER_CONTENT = '继续';

/**
 * 确保 messages 至少包含一条**非空** user 消息（幂等纯函数）。
 *
 * `buildAgentMessages` 对**每一个** Agent 都只产出一条 system 消息
 * （agent-templates.ts 末尾 `return [{ role: 'system', content: resolved }]`，
 * 玩家输入与历史全拼进那一条里），所以这个补丁不是边缘路径 —— 它落在每一次请求上。
 *
 * 修复(2026-07-30): 部分 API（如 ollama.com）当 messages 只有 system 消息时
 * 返回 finish_reason="load" 和空内容（模型不加载），导致所有 agent 空回。
 * 当 messages 全是 system 时追加一条 user 消息以触发正常生成。
 *
 * 🔴 修复(2026-08-13): 追加的这条**必须有内容**，`content: ''` 会打死 Gemini 系网关。
 * OpenAI→Gemini 的转换层把 system 收进 `system_instruction`、其余收进 `contents`，
 * 空文本那条在转换中被丢掉 → `contents` 空 → `HTTP 400: contents field is required`。
 * 真机症状（gcli.ggchan.dev + gemini-3-flash-preview）：第 0 轮 memory_recall 400，
 * 而 story stage 的 `waitFor` 含 memory_recall、`stageDependenciesMet` 要求依赖全部无
 * error，于是**整轮正文被跳过、界面一片空白**。
 * 占位内容取「继续」而非标点：中文语料下最中性、且是常量（不随轮次变化），
 * 不破坏 DeepSeek KVCache 的静态前缀命中。
 *
 * 幂等：已含 user 消息的列表原样返回（不重复追加）；空列表原样返回。
 * 2026-08-22（T2）从 private 方法提为模块级导出，`prompt-session-assembler` 与 T3 也复用。
 */
export function ensureUserMessage(messages: ChatRequest['messages']): ChatRequest['messages'] {
  if (messages.length === 0) return messages;
  const hasUser = messages.some((m) => m.role === 'user');
  if (hasUser) return messages;
  return [...messages, { role: 'user', content: USER_PLACEHOLDER_CONTENT }];
}

// ========== Types ==========

export interface ChatRequest {
  cachePolicy?: import('../types/types-api').DirectCachePolicy;
  cacheKey?: string;
  /** 缓存直出：消息数组开头属于静态前缀的条数，供 Claude 断点定位。 */
  cacheStaticSystemCount?: number;
  /** 缓存直出：消息数组前多少条会留存进会话；其后为不留存的本轮尾部，断点落在留存末尾。 */
  cacheRetainedMessageCount?: number;
  model?: string;
  messages: LlmMessage[];
  temperature?: number;
  maxTokens?: number;
  topP?: number;
  frequencyPenalty?: number;
  presencePenalty?: number;
  stop?: string[];
  /** 🆕 Agentic: 可用工具列表 */
  tools?: ToolDefinition[];
  /** 🆕 Agentic: 工具调用策略 */
  tool_choice?: 'auto' | 'none' | 'required' | { type: 'function'; function: { name: string } };
  /** 🆕 DeepSeek 思考模式 */
  reasoning?: boolean;
  /**
   * 🆕 本次调用附加的请求体字段（浅层并入源级 `bodyOverrides`，后者被本字段覆盖）。
   *
   * 用于「正文润色」侧链强制 `thinking.enabled` + `reasoning_effort`：这些是
   * DeepSeek beta 前缀续写的行为开关，不该要求每个用户手改 API 源。
   * 受保护根字段（model/messages/stream/tools…）仍由 `body-parameters` 拒绝。
   */
  extraBody?: JsonObject;
}

export interface AgentClientOptions {
  endpoint: ApiEndpoint;
  agentId: string;
  saveId: string;
  timeout?: number;
  maxRetries?: number;
  /** 受保护的提示可能被上游错误正文回显。常规报错不携带这段正文。 */
  protectedContent?: boolean;
  /** 临时工具会话可禁用本实例的日志，避免协议、工具参数和响应进入调试导出。 */
  omitLogs?: boolean;
  /** 每次实际发送之前，在 RPM 排队之后核对权限及适配后的请求预算。 */
  beforeSend?: (request: BuiltLlmRequest) => Promise<void>;
}

export interface ChatWithToolsOptions {
  /** 最大工具调用轮数，默认 5 */
  maxRounds?: number;
  signal?: AbortSignal;
  /** 每轮成功响应后、执行任何工具前校验结束标记。抛错即终止整次交互，不回喂模型。 */
  validateRound?: (finishReason: string | undefined, hasToolCalls: boolean) => void;
  /**
   * 🆕 流式增量文本回调（战斗等「边想边说」场景用）。
   *
   * 传了它 → 每一轮工具循环改用 `chatStream` 发送并**实时转发正文增量**（只转发 delta，
   * 不转发收尾快照）；没传 → 走原来的非流式 `chat`。工具调用轮通常不产出可见正文，
   * 最后一轮（无 tool_calls）的正文会逐字流出来。
   */
  onTextDelta?: (delta: string) => void;
  /**
   * 🆕 思维链增量回调（`reasoning_content` delta）—— 仅在传了 `onTextDelta`（走流式）时有效。
   * 工具循环的每一轮都会转发该轮的思维链增量，供「思考」折叠块实时显示。
   */
  onReasoning?: (delta: string) => void;
  /**
   * 🆕 每轮工具循环开始前的边界回调（1-based 轮号）。
   *
   * 思维链与工具调用应当**交替**呈现：第 N 轮的思维链 → 第 N 轮的工具调用 → 第 N+1 轮……
   * 上层用它在每轮开头切一段新的「思考」块（结束上一段）。
   */
  onRoundStart?: (round: number) => void;
}

// ========== Streaming Types ==========

const POST_FINISH_GRACE_MS = 1000;

/**
 * 流式请求首字节等待期的超时倍率（Q-17：原为 `this.timeout * 3` 的裸字面量）。
 * 流式含模型加载 + 大上下文处理，云端 API（ollama.com 等）首字节延迟可能 >120s。
 */
const STREAM_TIMEOUT_MULTIPLIER = 3;

/** 流式响应回调集合 */
export interface StreamCallbacks {
  /** 增量文本块（delta），isComplete 在最后一块为 true */
  onChunk: (text: string, isComplete: boolean) => void;
  /** 思维链增量（delta.reasoning_content）——实时字数统计用；可选，不传则只在 onComplete 拿最终值 */
  onReasoning?: (text: string) => void;
  /** 工具调用增量（name + 当前已累积的 arguments JSON 字符串） */
  onToolCall?: (toolCall: { id: string; name: string; arguments: string }) => void;
  /** 流式完成，携带最终累积状态 */
  onComplete: (result: {
    fullText: string;
    toolCalls: Array<{ id: string; name: string; arguments: Record<string, any> }>;
    reasoning: string;
    tokensUsed: number;
    cacheHit: boolean;
    cacheHitTokens: number;
    cacheMissTokens: number;
    completionTokens: number;
    duration: number;
    /** provider 给出的结束原因（stop / length / max_tokens …）；没给则缺席 */
    finishReason?: string;
    /** 仅供会话组装层续传 provider 原生签名，不进入普通结果或调试导出。 */
    nativeAssistant?: NativeLlmContent;
    usage?: import('../types/types-api').NormalizedLlmUsage;
  }) => void;
  /** 流式传输中的错误 */
  onError: (error: string) => void;
}

// ========== 引擎日志 ==========

/** 进程内单调递增的调用序号：把同一次发送的 request / response / error 三条日志串起来 */
let llmCallSeq = 0;

function nextLlmCallId(): string {
  llmCallSeq += 1;
  return `llm-${Date.now().toString(36)}-${llmCallSeq}`;
}

function describeLogError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

// ========== 重试策略（2026-11-20 收紧） ==========

/** 指数退避基数：第 n 次重试（0 起）基础等待 = 基数 × 2^n，再加至多 50% 随机抖动。 */
const RETRY_BASE_DELAY_MS = 1000;
/** 429 无 Retry-After 时的退避基数（比普通错误大一倍，别把限流中的供应商打得更狠）。 */
const RATE_LIMIT_BASE_DELAY_MS = 2000;
/** Retry-After 的等待上限：上游要求等更久时也只等这么久，再失败就交给上层报错。 */
const MAX_RETRY_AFTER_MS = 60_000;
/**
 * 流式已收到正文/思维链/工具调用增量后（= 已开始计费）才失败的，整次调用至多再重试这么多次，
 * 不按 maxRetries。理由：每次重试都会让供应商从头重新生成并重新计费整段输出。
 */
const MAX_MID_STREAM_RETRIES = 1;

/**
 * 上游 HTTP 非 2xx 的结构化错误。
 *
 * 🔴 `message` 保持旧文案 `HTTP <status>: <响应体前 200 字>` 一字不改 ——
 * `src/ui/lib/turn-failure.ts` 等处按 `HTTP (\d{3})` 正则对文案分类，
 * 改了文案那边会静默落入「未知错误」。重试判定读结构化的 `status`，不再解析文案。
 */
export class LlmHttpError extends Error {
  readonly status: number;
  /** 解析后的 Retry-After（毫秒）；上游没给或无法解析时为 undefined。 */
  readonly retryAfterMs?: number;

  constructor(status: number, bodySnippet: string, retryAfterMs?: number) {
    super(`HTTP ${status}: ${bodySnippet}`);
    this.name = 'LlmHttpError';
    this.status = status;
    this.retryAfterMs = retryAfterMs;
  }
}

/**
 * 解析 Retry-After：先认 `retry-after-ms`（OpenAI 系会给），再认标准 `Retry-After`
 * （秒数或 HTTP-date）。无法解析返回 undefined；过去的时间点按 0 处理。
 */
function parseRetryAfterMs(headers: Headers | undefined, now = Date.now()): number | undefined {
  if (!headers || typeof headers.get !== 'function') return undefined;
  const msRaw = headers.get('retry-after-ms');
  if (msRaw !== null && msRaw.trim() !== '') {
    const ms = Number(msRaw);
    if (Number.isFinite(ms) && ms >= 0) return ms;
  }
  const raw = headers.get('retry-after');
  if (raw === null || raw.trim() === '') return undefined;
  const seconds = Number(raw);
  if (Number.isFinite(seconds)) return seconds >= 0 ? seconds * 1000 : undefined;
  const at = Date.parse(raw);
  if (Number.isNaN(at)) return undefined;
  return Math.max(0, at - now);
}

/** 失败的可重试性要素（chat 与 chatStream 共用一套判定）。 */
interface FailureInfo {
  /** 上游 HTTP 状态码；网络错误 / 超时 / 流中断等没有状态码 */
  status?: number;
  retryAfterMs?: number;
  /** 流式：本次尝试是否已收到过输出增量（计费已开始） */
  receivedOutput?: boolean;
}

type RetryDecision = { retry: false } | { retry: true; delayMs: number };

/**
 * 重试判定（2026-11-20 起，取代「任何失败都重试 maxRetries 次」）：
 *   1. 已用满 maxRetries → 不重试。
 *   2. 4xx 除 408 / 429 外一律不重试（401/403 鉴权、402 余额、400 上下文超长、404 模型名错……
 *      重发 N 遍结果不变，只是把同一个错误多报 N 遍、多耗 N 份 RPM 名额）。
 *   3. 429：重试；有 Retry-After 就照它等（封顶 60 秒），没有就用更大基数的指数退避 + 抖动。
 *   4. 5xx / 408 / 网络错误 / 超时（含首字节超时）：按原指数退避 + 抖动重试。
 *   5. 流式已收到输出增量后才失败（含流式输出空闲超时）：整次调用至多再重试
 *      `MAX_MID_STREAM_RETRIES` 次 —— 每次重试都是一整段重新生成、重新计费。
 */
function decideRetry(
  info: FailureInfo,
  attempt: number,
  maxRetries: number,
  midStreamRetriesUsed: number,
): RetryDecision {
  if (attempt >= maxRetries) return { retry: false };
  const status = info.status;
  if (status !== undefined && status >= 400 && status < 500 && status !== 408 && status !== 429) {
    return { retry: false };
  }
  if (info.receivedOutput && midStreamRetriesUsed >= MAX_MID_STREAM_RETRIES) {
    return { retry: false };
  }
  if (status === 429) {
    if (info.retryAfterMs !== undefined) {
      return { retry: true, delayMs: Math.min(info.retryAfterMs, MAX_RETRY_AFTER_MS) };
    }
    return { retry: true, delayMs: jitteredBackoff(RATE_LIMIT_BASE_DELAY_MS, attempt) };
  }
  return { retry: true, delayMs: jitteredBackoff(RETRY_BASE_DELAY_MS, attempt) };
}

function jitteredBackoff(baseMs: number, attempt: number): number {
  const base = baseMs * Math.pow(2, attempt);
  return Math.min(MAX_RETRY_AFTER_MS, Math.round(base + Math.random() * base * 0.5));
}

/** 从 chat() 捕获的异常里取结构化失败要素。非 HTTP 错误（网络 / 超时）不带状态码。 */
function failureInfoOf(error: unknown): FailureInfo {
  if (error instanceof LlmHttpError) {
    return { status: error.status, retryAfterMs: error.retryAfterMs };
  }
  return {};
}

/**
 * 可被 signal 打断的等待。返回 true = 等满；false = 等待期间被取消（立即返回，不等定时器）。
 */
function sleepAbortable(ms: number, signal?: AbortSignal): Promise<boolean> {
  if (signal?.aborted) return Promise.resolve(false);
  return new Promise((resolve) => {
    const onAbort = () => {
      clearTimeout(timer);
      resolve(false);
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve(true);
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/** 流式单次尝试的结果。error 态带上重试判定需要的要素。 */
type StreamOutcome =
  | { kind: 'ok' }
  | { kind: 'aborted' }
  | {
      kind: 'error';
      error: string;
      status?: number;
      retryAfterMs?: number;
      receivedOutput: boolean;
    };

// ========== AgentClient ==========

export class AgentClient {
  private endpoint: ApiEndpoint;
  private agentId: string;
  private saveId: string;
  private timeout: number;
  private maxRetries: number;
  private readonly protectedContent: boolean;
  private readonly log?: typeof logEngine;
  private readonly beforeSend?: AgentClientOptions['beforeSend'];

  constructor(options: AgentClientOptions) {
    // One business call (including retries and tool rounds) owns one immutable
    // connection snapshot. Store edits take effect on the next client/call.
    this.endpoint = structuredClone(options.endpoint);
    this.agentId = options.agentId;
    this.saveId = options.saveId;
    this.timeout =
      options.timeout ?? this.endpoint.timeoutMs ?? this.endpoint.timeout ?? DEFAULT_LLM_TIMEOUT_MS;
    this.maxRetries = options.maxRetries ?? 1;
    this.protectedContent = !!options.protectedContent;
    this.log = options.omitLogs ? undefined : logEngine;
    this.beforeSend = options.beforeSend;
    // 引擎日志精确脱敏：密钥与自定义请求头的值一律登记（日志器只做精确替换，不做启发式）
    registerLogSecret(this.endpoint.apiKey);
    for (const value of Object.values(this.endpoint.headerOverrides ?? {})) {
      registerLogSecret(value);
    }
  }

  /** 日志上下文：带 agentId / callId；saveId 为空串时交给日志器落到活跃作用域 */
  private logContext(callId?: string): EngineLogContext {
    const ctx: EngineLogContext = { agentId: this.agentId };
    if (this.saveId) ctx.saveId = this.saveId;
    if (callId) ctx.callId = callId;
    return ctx;
  }

  /** 标准化 baseUrl：去掉尾斜杠，避免拼接时出现双斜杠 */
  private get baseUrl(): string {
    return this.endpoint.baseUrl.trim().replace(/\/$/, '');
  }

  /**
   * 每 Agent 独立 userId — DeepSeek KVCache 缓存隔离的关键。
   *
   * 🔴 2026-08-02 修: **不再含 saveId**，只按 agent 区分。
   * 此前 `fp|saveId|agentId` 让每个存档都有不同 userId → DeepSeek KVCache 跨存档
   * 完全 miss（文档: user_id 参与缓存隔离），开新档每次全价重算（~0.5 元/次）。
   * 改成 `fp|agentId` 后同一 agent 的缓存跨存档复用（systemPrompt 静态前缀命中）。
   */
  get userId(): string {
    return `fp|${this.agentId}`;
  }

  /**
   * 确保 messages 至少包含一条**非空** user 消息。
   *
   * `buildAgentMessages` 对**每一个** Agent 都只产出一条 system 消息
   * （agent-templates.ts 末尾 `return [{ role: 'system', content: resolved }]`，
   * 玩家输入与历史全拼进那一条里），所以这个补丁不是边缘路径 —— 它落在每一次请求上。
   *
   * 修复(2026-07-30): 部分 API（如 ollama.com）当 messages 只有 system 消息时
   * 返回 finish_reason="load" 和空内容（模型不加载），导致所有 agent 空回。
   * 当 messages 全是 system 时追加一条 user 消息以触发正常生成。
   *
   * 🔴 修复(2026-08-13): 追加的这条**必须有内容**，`content: ''` 会打死 Gemini 系网关。
   * OpenAI→Gemini 的转换层把 system 收进 `system_instruction`、其余收进 `contents`，
   * 空文本那条在转换中被丢掉 → `contents` 空 → `HTTP 400: contents field is required`。
   * 真机症状（gcli.ggchan.dev + gemini-3-flash-preview）：第 0 轮 memory_recall 400，
   * 而 story stage 的 `waitFor` 含 memory_recall、`stageDependenciesMet` 要求依赖全部无
   * error，于是**整轮正文被跳过、界面一片空白**。
   * 占位内容取「继续」而非标点：中文语料下最中性、且是常量（不随轮次变化），
   * 不破坏 DeepSeek KVCache 的静态前缀命中。
   */
  /**
   * 发送 chat completion 请求（非 agentic 路径）
   * @returns AgentResult — 即使失败也返回带 error 字段的结果（不抛异常）
   */
  async chat(request: ChatRequest, signal?: AbortSignal): Promise<InternalAgentResult> {
    const startTime = Date.now();
    let lastError: Error | undefined;

    for (let attempt = 0; attempt <= this.maxRetries; attempt++) {
      try {
        const result = await this.callOnce(request, signal);
        result.duration = Date.now() - startTime;
        return result;
      } catch (e) {
        lastError = e as Error;
        // 🔴 2026-08-16：外部取消后**不再重试** —— signal 已 aborted 时每次重试都
        // 立刻失败，旧实现还会白等 1s/2s 的指数退避（重试次数可配置后更明显）。
        // 用户取消 = 立即停。超时（callOnce 内部 controller）不受影响，仍可重试。
        if (signal?.aborted) break;
        // 2026-11-20：按错误类型决定重不重试（见 decideRetry），不再一律重试
        const decision = decideRetry(failureInfoOf(e), attempt, this.maxRetries, 0);
        if (!decision.retry) break;
        const failedAttempt = attempt;
        const { delayMs } = decision;
        this.log?.(
          'warn',
          'llm.retry',
          `${this.agentId} 第 ${failedAttempt + 1} 次失败，准备重试`,
          () => ({
            mode: 'chat',
            attempt: failedAttempt + 1,
            maxRetries: this.maxRetries,
            delayMs,
            reason: describeLogError(e),
          }),
          this.logContext(),
        );
        // 退避等待可被取消：用户取消后立即停，不白等
        if (!(await sleepAbortable(delayMs, signal))) break;
      }
    }

    return {
      agentId: this.agentId,
      output: null,
      rawResponse: '',
      tokensUsed: 0,
      cacheHit: false,
      cacheHitTokens: 0,
      cacheMissTokens: 0,
      completionTokens: 0,
      duration: Date.now() - startTime,
      error: lastError?.message ?? 'Unknown error',
    };
  }

  /**
   * 🆕 Agentic 路径: 发送带工具的消息，支持多轮工具调用。
   *
   * 流程:
   *   1. 发送初始 messages + tools + tool_choice
   *   2. 如果 AI 返回 tool_calls → 执行工具 → 追加 tool result 消息 → 回到步骤 1
   *   3. 如果 AI 返回 content（无 tool_calls）→ 最终输出
   *   4. 超过 maxRounds → 强制结束
   *
   * @param request 包含 tools 的 ChatRequest
   * @param toolExecutor 工具执行回调 (name, args) => result
   * @param options maxRounds / signal
   */
  async chatWithTools(
    request: ChatRequest,
    toolExecutor: (name: string, args: Record<string, any>) => Promise<any>,
    options: ChatWithToolsOptions = {},
  ): Promise<AgentResult> {
    const maxRounds = options.maxRounds ?? 5;
    const startTime = Date.now();
    const toolCallHistory: Array<{ name: string; arguments: any; result: any }> = [];

    // 复制消息列表（后续轮次会追加 assistant + tool 消息）
    const conversation = [...request.messages];
    const initialConversationLength = conversation.length;
    let totalTokens = 0;
    let totalCacheHitTokens = 0;
    let totalCacheMissTokens = 0;
    let totalCompletionTokens = 0;
    const allReasoning: string[] = []; // 跨轮次收集 reasoning
    const providerRounds: AgentProviderRound[] = [];

    for (let round = 0; round < maxRounds; round++) {
      // 每轮开头报边界：上层据此结束上一段思维链、开一段新的（思考/工具交替）
      options.onRoundStart?.(round + 1);
      const roundRequest: ChatRequest = {
        ...request,
        messages: conversation,
        tools: request.tools,
        tool_choice: request.tool_choice,
      };

      const innerResult = options.onTextDelta
        ? await this.chatRoundStreaming(
            roundRequest,
            options.onTextDelta,
            options.signal,
            options.onReasoning,
          )
        : await this.chat(roundRequest, options.signal);
      totalTokens += innerResult.tokensUsed;
      totalCacheHitTokens += innerResult.cacheHitTokens ?? 0;
      totalCacheMissTokens += innerResult.cacheMissTokens ?? 0;
      totalCompletionTokens += innerResult.completionTokens ?? 0;
      providerRounds.push({
        round: round + 1,
        tokensUsed: innerResult.tokensUsed,
        cacheHit: innerResult.cacheHit,
        cacheHitTokens: innerResult.cacheHitTokens,
        cacheMissTokens: innerResult.cacheMissTokens,
        completionTokens: innerResult.completionTokens,
        promptTokens: innerResult.promptTokens,
        finishReason: innerResult.finishReason,
        duration: innerResult.duration,
        error: innerResult.error,
      });

      // 收集每轮的 reasoning（不会被子调用覆盖）
      if (innerResult.reasoning) {
        allReasoning.push(`[Round ${round + 1}] ${innerResult.reasoning}`);
      }

      if (innerResult.error) {
        return {
          ...innerResult,
          reasoning: allReasoning.join('\n'),
          toolCalls: toolCallHistory,
          tokensUsed: totalTokens,
          cacheHitTokens: totalCacheHitTokens,
          cacheMissTokens: totalCacheMissTokens,
          completionTokens: totalCompletionTokens,
          duration: Date.now() - startTime,
          providerRounds,
        };
      }

      // 检查是否有 tool_calls（从 raw API 响应中获取）
      const toolCalls = innerResult._toolCalls;
      options.validateRound?.(innerResult.finishReason, !!toolCalls?.length);
      if (toolCalls && toolCalls.length > 0) {
        // 添加 assistant 消息（含 tool_calls）
        conversation.push({
          role: 'assistant',
          content: innerResult.rawResponse || null,
          tool_calls: toolCalls,
          native: innerResult._nativeAssistant,
        });

        // 逐个执行工具调用
        const roundLog: Array<{ id: string; name: string; arguments: unknown; result: unknown }> =
          [];
        for (const tc of toolCalls) {
          const funcName = tc.function?.name ?? tc.name ?? '';
          const funcArgsStr = tc.function?.arguments ?? '{}';

          let args: Record<string, any>;
          try {
            args = JSON.parse(funcArgsStr);
          } catch {
            args = {};
          }

          let toolResult: any;
          let toolError: string | undefined;
          try {
            toolResult = await toolExecutor(funcName, args);
          } catch (e) {
            toolError = e instanceof Error ? e.message : String(e);
            toolResult = null;
          }

          toolCallHistory.push({
            name: funcName,
            arguments: args,
            result: toolError ? { error: toolError } : toolResult,
          });
          roundLog.push({
            id: tc.id ?? '',
            name: funcName,
            arguments: funcArgsStr,
            result: toolError ? { error: toolError } : toolResult,
          });

          // 追加 tool 结果消息
          conversation.push({
            role: 'tool',
            tool_call_id: tc.id ?? '',
            name: funcName,
            content: JSON.stringify(toolError ? { error: toolError } : toolResult),
          });
        }

        const loggedRound = round + 1;
        this.log?.(
          'info',
          'llm.tool_round',
          `${this.agentId} 工具轮 ${loggedRound}：${roundLog.map((c) => c.name).join(', ')}`,
          () => ({ round: loggedRound, maxRounds, calls: roundLog }),
          this.logContext(),
        );

        // 继续下一轮 — AI 会看到工具结果并决定下一步
        continue;
      }

      // 没有 tool_calls — 这是最终响应
      conversation.push({
        role: 'assistant',
        content: innerResult.rawResponse || null,
        native: innerResult._nativeAssistant,
      });
      return {
        agentId: this.agentId,
        output: innerResult.output,
        rawResponse: innerResult.rawResponse,
        reasoning: allReasoning.join('\n'),
        tokensUsed: totalTokens,
        cacheHit: innerResult.cacheHit,
        cacheHitTokens: totalCacheHitTokens,
        cacheMissTokens: totalCacheMissTokens,
        completionTokens: totalCompletionTokens,
        duration: Date.now() - startTime,
        toolCalls: toolCallHistory,
        continuationMessages: conversation.slice(initialConversationLength),
        providerRounds,
      };
    }

    // 超出最大轮数
    this.log?.(
      'warn',
      'llm.tool_round',
      `${this.agentId} 超出工具调用轮数上限 ${maxRounds}`,
      () => ({ maxRounds, exceeded: true }),
      this.logContext(),
    );
    return {
      agentId: this.agentId,
      output: null,
      rawResponse: '',
      reasoning: allReasoning.join('\n'),
      tokensUsed: totalTokens,
      cacheHit: false,
      cacheHitTokens: totalCacheHitTokens,
      cacheMissTokens: totalCacheMissTokens,
      completionTokens: totalCompletionTokens,
      duration: Date.now() - startTime,
      error: `Exceeded max tool-calling rounds (${maxRounds})`,
      toolCalls: toolCallHistory,
      providerRounds,
    };
  }

  /**
   * 工具循环里的「单轮流式」——用 `chatStream` 发一轮并把正文增量实时回调出去，
   * 完成后归一成与 `chat()` 同形状的 `AgentResult`（含 `_toolCalls` / `_nativeAssistant`），
   * 供上层工具循环无差别消费。只转发 `isComplete === false` 的增量；收尾那记
   * `onChunk(full, true)` 是整段快照，转发会重复。
   */
  private chatRoundStreaming(
    request: ChatRequest,
    onTextDelta: (delta: string) => void,
    signal?: AbortSignal,
    onReasoning?: (delta: string) => void,
  ): Promise<InternalAgentResult> {
    return new Promise<InternalAgentResult>((resolve, reject) => {
      void this.chatStream(
        request,
        {
          onChunk: (text, isComplete) => {
            if (!isComplete && text) onTextDelta(text);
          },
          onReasoning: onReasoning ? (text) => onReasoning(text) : undefined,
          onComplete: (r) => {
            resolve({
              agentId: this.agentId,
              output: r.fullText,
              rawResponse: r.fullText,
              reasoning: r.reasoning,
              tokensUsed: r.tokensUsed,
              cacheHit: r.cacheHit,
              cacheHitTokens: r.cacheHitTokens,
              cacheMissTokens: r.cacheMissTokens,
              completionTokens: r.completionTokens,
              finishReason: r.finishReason,
              duration: r.duration,
              _nativeAssistant: r.nativeAssistant,
              _toolCalls: r.toolCalls.map((t) => ({
                id: t.id,
                type: 'function',
                function: { name: t.name, arguments: JSON.stringify(t.arguments) },
              })),
            } as InternalAgentResult);
          },
          onError: (e) => reject(new Error(e)),
        },
        signal,
      );
    });
  }

  /**
   * 流式 chat completion 请求。
   *
   * 发送 `stream: true`，通过 ReadableStream 解析 SSE 块，
   * 逐块回调 onChunk / onToolCall，最终回调 onComplete。
   *
   * 🔴 2026-08-16：**带重试循环**（此前零重试，story 走的就是这条 —— 一次 500
   * 或首字节超时直接整轮失败）。单次会话在 `streamOnce` 里，规则：
   *   · 成功 → onComplete 一次
   *   · 外部 abort（用户取消）→ onError('Request aborted') 立即返回，**不重试**
   *   · 可重试错误（HTTP 5xx / 首字节超时 / 流中断）且 attempt < maxRetries →
   *     先 `onChunk('', true)` 清玩家可见预览（与正常收尾同一条「清理临时预览」语义），
   *     指数退避后重试
   *   · 超限 → onError 最终失败
   *
   * 📌 2026-11-20 收紧（判定全在 `decideRetry`）：4xx（408/429 除外）不重试；429 照
   * Retry-After 等（封顶 60 秒）；**已收到输出增量后才失败的（含流式输出空闲超时），
   * 整次调用至多再重试 1 次** —— 每次重试都是整段重新生成、重新计费。退避等待可被取消。
   *
   * @param request ChatRequest（messages/temperature/tools 等）
   * @param callbacks StreamCallbacks（onChunk / onToolCall / onComplete / onError）
   * @param signal 可选的 AbortSignal 用于外部取消
   */
  async chatStream(
    request: ChatRequest,
    callbacks: StreamCallbacks,
    signal?: AbortSignal,
  ): Promise<void> {
    let midStreamRetriesUsed = 0;
    for (let attempt = 0; ; attempt++) {
      const outcome = await this.streamOnce(request, callbacks, signal);

      if (outcome.kind === 'ok') return;
      // 🔴 abort 短路：外部 signal 已 aborted 时立即停，**不重试**。
      // 不能只认 `outcome.kind === 'aborted'` —— 真实 fetch 会 reject AbortError
      // 走那条，但网关在取消瞬间仍可能返回 4xx/5xx（此时 outcome 是 'error'），
      // 取消的语义是「用户不想等了」，与错误来源无关。
      if (signal?.aborted || outcome.kind === 'aborted') {
        callbacks.onError('Request aborted');
        return;
      }
      const decision = decideRetry(outcome, attempt, this.maxRetries, midStreamRetriesUsed);
      if (!decision.retry) {
        callbacks.onError(outcome.error);
        return;
      }
      if (outcome.receivedOutput) midStreamRetriesUsed++;
      const failedAttempt = attempt;
      const reason = outcome.error;
      const { delayMs } = decision;
      const midStream = outcome.receivedOutput;
      this.log?.(
        'warn',
        'llm.retry',
        `${this.agentId} 流式第 ${failedAttempt + 1} 次失败，准备重试`,
        () => ({
          mode: 'stream',
          attempt: failedAttempt + 1,
          maxRetries: this.maxRetries,
          delayMs,
          midStream,
          reason,
        }),
        this.logContext(),
      );

      // 🔴 重试前清玩家可见预览：onChunk('', true) 与正常收尾的「清理临时预览」
      // 同一条语义（game-pipeline 的 streamCallbacks 收到后重置 streamedRaw）。
      // 不清理的话，重试生成的新正文会与第一段失败前的半截拼接显示。
      callbacks.onChunk('', true);
      if (!(await sleepAbortable(delayMs, signal))) {
        callbacks.onError('Request aborted');
        return;
      }
    }
  }

  /**
   * 单次流式会话（chatStream 的每 attempt）。成功/取消/错误三态返回，
   * 不直接调 onComplete/onError —— 收尾与重试决策交给外层循环。
   */
  private async streamOnce(
    request: ChatRequest,
    callbacks: StreamCallbacks,
    signal?: AbortSignal,
  ): Promise<StreamOutcome> {
    return scheduleApiRequest(
      {
        baseUrl: this.baseUrl,
        apiKey: this.endpoint.apiKey,
        label: this.endpoint.name || this.baseUrl,
      },
      signal,
      () => this.streamOnceGranted(request, callbacks, signal),
    );
  }

  /** 已获得 RPM 名额后的单次流式发送；网络 timeout 从这里才开始。 */
  private async streamOnceGranted(
    request: ChatRequest,
    callbacks: StreamCallbacks,
    signal?: AbortSignal,
  ): Promise<StreamOutcome> {
    const startTime = Date.now();
    const callId = nextLlmCallId();
    // 原始 SSE 文本只在 trace 开着时才累积（关着时零开销）
    const rawSse: string[] | null = this.log && isEngineLogEnabled('trace') ? [] : null;
    let settled = false;
    let outcome: StreamOutcome = {
      kind: 'error',
      error: 'Stream ended unexpectedly',
      receivedOutput: false,
    };
    // 本次尝试是否已收到输出增量（正文 / 思维链 / 工具调用）—— 计费已开始的判据
    let receivedOutput = false;
    // HTTP 层失败时由 postCompletions 抛出的结构化要素
    let httpStatus: number | undefined;
    let httpRetryAfterMs: number | undefined;
    let postFinishTimer: ReturnType<typeof setTimeout> | undefined;

    const clearPostFinishTimer = () => {
      if (postFinishTimer === undefined) return;
      clearTimeout(postFinishTimer);
      postFinishTimer = undefined;
    };

    const fail = (kind: 'error' | 'aborted', message: string) => {
      if (settled) return;
      settled = true;
      clearPostFinishTimer();
      outcome =
        kind === 'aborted'
          ? { kind: 'aborted' }
          : {
              kind: 'error',
              error: message,
              status: httpStatus,
              retryAfterMs: httpRetryAfterMs,
              receivedOutput,
            };
    };

    const controller = new AbortController();
    let abortedByTimeout = false;
    // 流式超时：首字节等待期用 this.timeout * 3（流式请求含模型加载 + 大上下文处理，
    // ollama.com 等云端 API 首字节延迟可能 >120s）。收到首个 chunk 后清除超时
    // （数据在流动说明请求活着，不应因总时长超限而中断长文本生成）
    const streamTimeout = this.timeout * STREAM_TIMEOUT_MULTIPLIER;
    const timeoutId = setTimeout(() => {
      abortedByTimeout = true;
      controller.abort();
    }, streamTimeout);

    let idleTimer: ReturnType<typeof setTimeout> | undefined;
    let idleTimedOut = false;
    const idleTimeoutMessage = `流式输出空闲超时（${Math.round(this.timeout / 1000)}秒内未收到新数据），连接可能已停滞`;

    const onExternalAbort = () => controller.abort();
    if (signal?.aborted) {
      controller.abort();
    } else {
      signal?.addEventListener('abort', onExternalAbort, { once: true });
    }

    try {
      const built = this.buildRequestBody(request, true);
      const res = await this.postCompletions(
        built,
        this.resolveRequestModel(request),
        controller.signal,
        true,
        callId,
      );

      // Parse SSE stream
      const reader = res.body?.getReader();
      if (!reader) {
        throw new Error('Response body is not readable (no ReadableStream)');
      }

      const decoder = new TextDecoder();
      let buffer = '';
      const protocol = this.endpoint.protocol ?? 'openai-chat';
      if (
        protocol !== 'openai-chat' &&
        protocol !== 'gemini' &&
        protocol !== 'anthropic-messages'
      ) {
        throw new Error(`Endpoint ${this.endpoint.name || this.endpoint.id} is not an LLM source`);
      }
      const accumulator = createLlmStreamAccumulator(protocol);

      const complete = () => {
        if (settled) return;
        const snapshot = accumulator.snapshot();
        let toolCalls: Array<{ id: string; name: string; arguments: Record<string, any> }>;
        try {
          toolCalls = snapshot.toolCalls.map((call) => {
            let argumentsObject: Record<string, any> = {};
            argumentsObject = JSON.parse(call.arguments || '{}');
            return { id: call.id, name: call.name, arguments: argumentsObject };
          });
        } catch {
          fail('error', 'Incomplete tool arguments in streaming response');
          return;
        }

        settled = true;
        clearPostFinishTimer();
        outcome = { kind: 'ok' };
        this.log?.(
          'info',
          'llm.response',
          `${this.agentId} 流式响应完成`,
          () => ({
            stream: true,
            protocol,
            durationMs: Date.now() - startTime,
            fullText: snapshot.fullText,
            reasoning: snapshot.reasoning,
            toolCalls: snapshot.toolCalls,
            finishReason: snapshot.finishReason,
            usage: snapshot.usage,
          }),
          this.logContext(callId),
        );
        if (rawSse) {
          this.log?.(
            'trace',
            'llm.response',
            `${this.agentId} 原始 SSE 文本`,
            () => ({ stream: true, raw: rawSse.join('') }),
            this.logContext(callId),
          );
        }
        const inputTokens = snapshot.usage.inputTokens ?? 0;
        const outputTokens = snapshot.usage.outputTokens ?? 0;
        const cacheHitTokens = snapshot.usage.cacheReadTokens ?? 0;
        const cacheMissTokens =
          snapshot.usage.cacheMissTokens ?? Math.max(0, inputTokens - cacheHitTokens);

        try {
          callbacks.onChunk(snapshot.fullText, true);
        } finally {
          callbacks.onComplete({
            fullText: snapshot.fullText,
            toolCalls,
            reasoning: snapshot.reasoning,
            tokensUsed: snapshot.usage.totalTokens ?? inputTokens + outputTokens,
            cacheHit: snapshot.usage.cacheHit === true || cacheHitTokens > 0,
            cacheHitTokens,
            cacheMissTokens,
            completionTokens: outputTokens,
            duration: Date.now() - startTime,
            finishReason: snapshot.finishReason,
            nativeAssistant: snapshot.nativeAssistant,
            ...(request.cachePolicy ? { usage: directCacheUsage(protocol, snapshot.usage) } : {}),
          });
        }
      };

      const armPostFinishTimer = () => {
        clearPostFinishTimer();
        postFinishTimer = setTimeout(() => {
          if (settled) return;
          void reader.cancel().catch(() => undefined);
          controller.abort();
          complete();
        }, POST_FINISH_GRACE_MS);
      };

      const processData = (dataStr: string) => {
        if (dataStr === '[DONE]') {
          complete();
          return;
        }

        let chunk: unknown;
        try {
          chunk = JSON.parse(dataStr);
        } catch {
          // Skip unparseable chunks gracefully
          return;
        }
        for (const event of accumulator.accept(chunk)) {
          if (event.error) {
            fail('error', event.error);
            return;
          }
          if (event.textDelta || event.reasoningDelta || event.toolCall) receivedOutput = true;
          if (event.textDelta) callbacks.onChunk(event.textDelta, false);
          if (event.reasoningDelta) callbacks.onReasoning?.(event.reasoningDelta);
          if (event.toolCall) callbacks.onToolCall?.(event.toolCall);
          if (event.done) {
            complete();
            return;
          }
        }
        if (accumulator.terminal) {
          armPostFinishTimer();
        }
      };

      const processEvent = (event: string) => {
        if (!event.trim() || settled) return;

        const dataLines: string[] = [];
        for (const line of event.split(/\r?\n/)) {
          if (!line.startsWith('data:')) continue;
          dataLines.push(line.slice(5).trimStart());
        }
        if (dataLines.length > 0) {
          processData(dataLines.join('\n'));
        }
      };

      const processCompleteEvents = () => {
        const events = buffer.split(/\r?\n\r?\n/);
        buffer = events.pop() ?? '';
        for (const event of events) {
          processEvent(event);
          if (settled) break;
        }
      };

      // 🔴 2026-11-20：流式输出空闲超时。旧实现收到首块后直接清掉超时且不再设新的，
      // 连接停止发送却不关闭时会**永远挂住**。现在每收到一块数据就重置一个空闲定时器
      // （时长 = 单次请求超时 this.timeout）；到期则取消读取并按「流中途失败」处理
      // （已有输出 → 至多再重试 1 次，见 decideRetry）。
      const armIdleTimer = () => {
        if (idleTimer !== undefined) clearTimeout(idleTimer);
        idleTimer = setTimeout(() => {
          idleTimedOut = true;
          controller.abort();
          // reader.cancel 让挂起的 read() 立即返回，不依赖底层流响应 abort
          void reader.cancel().catch(() => undefined);
        }, this.timeout);
      };

      try {
        let firstChunkReceived = false;
        while (!settled) {
          // Check for external abort between reads
          if (signal?.aborted) {
            throw new DOMException('Aborted by external signal', 'AbortError');
          }

          const { done, value } = await reader.read();
          if (idleTimedOut) break;
          if (done) break;

          // 收到首个数据块后清除首字节超时，改由空闲定时器接管（每块重置）
          if (!firstChunkReceived) {
            firstChunkReceived = true;
            clearTimeout(timeoutId);
          }
          armIdleTimer();

          const text = decoder.decode(value, { stream: true });
          rawSse?.push(text);
          buffer += text;
          processCompleteEvents();
        }

        if (idleTimedOut && !settled) {
          fail('error', idleTimeoutMessage);
        }

        if (!settled) {
          const tail = decoder.decode();
          rawSse?.push(tail);
          buffer += tail;
          processCompleteEvents();
          if (buffer.trim()) {
            processEvent(buffer);
            buffer = '';
          }
        }

        if (!settled) {
          if (accumulator.terminal) {
            complete();
          } else {
            fail('error', 'Stream ended unexpectedly before completion');
          }
        }
      } finally {
        reader.releaseLock();
      }
    } catch (e) {
      if (e instanceof LlmHttpError) {
        httpStatus = e.status;
        httpRetryAfterMs = e.retryAfterMs;
      }
      if (idleTimedOut) {
        fail('error', idleTimeoutMessage);
      } else if (e instanceof DOMException && e.name === 'AbortError') {
        if (abortedByTimeout) {
          fail(
            'error',
            `请求超时（${Math.round(streamTimeout / 1000)}秒内未收到响应），请重试或减少上下文注入`,
          );
        } else {
          fail('aborted', 'Request aborted');
        }
      } else {
        fail('error', e instanceof Error ? e.message : String(e));
      }
    } finally {
      clearTimeout(timeoutId);
      if (idleTimer !== undefined) clearTimeout(idleTimer);
      clearPostFinishTimer();
      signal?.removeEventListener('abort', onExternalAbort);
    }

    // outcome 在闭包里被改写，TS 的控制流收窄看不见 —— 这里显式放宽回三态联合
    const finalOutcome = outcome as StreamOutcome;
    if (finalOutcome.kind !== 'ok') {
      const failed = finalOutcome;
      this.log?.(
        failed.kind === 'aborted' ? 'warn' : 'error',
        'llm.error',
        failed.kind === 'aborted'
          ? `${this.agentId} 流式请求已取消`
          : `${this.agentId} 流式请求失败`,
        () => ({
          stream: true,
          durationMs: Date.now() - startTime,
          kind: failed.kind,
          error: failed.kind === 'error' ? redactSecrets(failed.error) : 'Request aborted',
          ...(rawSse ? { raw: rawSse.join('') } : {}),
        }),
        this.logContext(callId),
      );
    }

    return outcome;
  }

  /**
   * 组装 chat completion 请求体 —— **流式与非流式共用这一份**（Q-17）。
   *
   * 此前 `chatStream` 与 `callOnce` 各写一份逐字相同的装配：每调一个采样参数、
   * 每加一个厂商兼容字段（Cline 解包、ollama thinking 这类已经踩过两次）都要记得改两处，
   * 漏一处就是「流式能跑、非流式空回」这种最难查的症状。
   *
   * `stream` 是**真形参**而不是事后 merge：`stream_options` 只能在 `stream: true` 时出现，
   * 部分网关会拒绝非流式请求携带它。
   */
  private buildRequestBody(request: ChatRequest, stream: boolean): BuiltLlmRequest {
    const protocol = this.endpoint.protocol ?? 'openai-chat';
    if (protocol !== 'openai-chat' && protocol !== 'gemini' && protocol !== 'anthropic-messages') {
      throw new Error(`Endpoint ${this.endpoint.name || this.endpoint.id} is not an LLM source`);
    }
    // 源级默认采样参数（「参数跟随模型」）：请求未显式给值时兜底。
    //
    // 🔴 优先级 = 请求值 > 源默认 > 提供方默认。主 DAG（orchestrator）传的是
    //    buildAgentConfigs 解析出的「Agent 覆写 ?? 源默认 ?? 内容包默认」，
    //    故请求值已在源头吸收源默认；而**侧链 / 战斗**这些直接 `chatWithTools({ messages })`
    //    的调用点什么都不传 —— 兜底在这里让它们也能吃到源默认，不必逐个改调用点。
    const poolDefaults = this.endpoint.defaultParameters ?? {};
    return buildLlmRequest({
      protocol,
      model: this.resolveRequestModel(request),
      cachePolicy: request.cachePolicy,
      cacheKey: request.cacheKey,
      cacheStaticSystemCount: request.cacheStaticSystemCount,
      cacheRetainedMessageCount: request.cacheRetainedMessageCount,
      // 露骨内容开关的出口安全网：所有 /api/llm/* 流量都经过这里。源头（世界书渲染 / 预设 /
      // 冻结文本）已按开关过滤，这一步兜住漏网的路径，并保证模型永远看不到 <nsfw>/<sfw> 标记。
      messages: ensureUserMessage(filterNsfwMessages(request.messages, nsfwEnabled())),
      temperature: request.temperature ?? poolDefaults.temperature,
      maxTokens: request.maxTokens ?? poolDefaults.maxTokens,
      topP: request.topP ?? poolDefaults.topP,
      frequencyPenalty: request.frequencyPenalty ?? poolDefaults.frequencyPenalty,
      presencePenalty: request.presencePenalty ?? poolDefaults.presencePenalty,
      stop: request.stop,
      tools: request.tools,
      toolChoice: request.tool_choice,
      stream,
      userId: this.userId,
      bodyOverrides: { ...(this.endpoint.bodyOverrides ?? {}), ...(request.extraBody ?? {}) },
      bodyOmitPaths: this.endpoint.bodyOmitPaths ?? [],
    });
  }

  /**
   * 本次请求实际选定的模型：请求值（Agent 覆写）> 源默认。请求体与传输头共用这一个判据。
   *
   * 🔴 不能从请求体反推：Gemini 请求体里没有 `model`，模型名只走 `X-Model-ID` 头
   *    （BFF 用它拼上游 URL）。以前头里写死 `endpoint.defaultModel`，
   *    Agent 级模型覆写在 Gemini 下静默失效。
   */
  private resolveRequestModel(request: ChatRequest): string {
    return request.model?.trim() || this.endpoint.defaultModel;
  }

  /**
   * 发请求 + `!res.ok` 抛错 —— 流式与非流式共用（Q-17）。
   *
   * 只负责「发出去、确认 HTTP 层没炸」；响应体怎么读（SSE vs json）留给调用方。
   */
  private async postCompletions(
    request: BuiltLlmRequest,
    model: string,
    signal: AbortSignal,
    stream: boolean,
    callId: string,
  ): Promise<Response> {
    if (this.beforeSend) {
      await this.beforeSend(request);
      signal.throwIfAborted();
    }
    const { body } = request;
    // 🔴 记的就是下面交给 postLlmRequest 的同一个 body 对象（transport 对它 JSON.stringify 后发出）；
    //    日志器在此刻同步序列化，之后的任何改动都不会混进这条记录。请求头只记名字不记值。
    this.log?.(
      'info',
      'llm.request',
      `${this.agentId} → ${this.endpoint.protocol ?? 'openai-chat'} ${model}`,
      () => ({
        protocol: this.endpoint.protocol ?? 'openai-chat',
        baseUrl: this.baseUrl,
        endpointName: this.endpoint.name,
        model,
        agentId: this.agentId,
        stream,
        headerNames: Object.keys(buildLlmTransportHeaders(this.endpoint, stream, model)),
        body,
      }),
      this.logContext(callId),
    );
    let res: Response;
    try {
      res = await postLlmRequest({
        endpoint: this.endpoint,
        body,
        stream,
        signal,
        model,
      });
    } catch (e) {
      const directHint = formatDirectTransportHint(this.baseUrl, e);
      if (directHint) throw new Error(directHint);
      throw e;
    }

    if (!res.ok) {
      const retryAfterMs = parseRetryAfterMs(res.headers);
      const retrySec = retryAfterMs ? Math.max(1, Math.ceil(retryAfterMs / 1000)) : null;
      let safeProxyHint = '';
      let errorText = '';
      if (this.protectedContent) {
        const contentType = res.headers.get('content-type')?.toLowerCase() ?? '';
        if (
          (res.status === 401 ||
            res.status === 403 ||
            res.status === 413 ||
            res.status === 429 ||
            res.status === 502 ||
            res.status === 503) &&
          contentType.includes('application/json')
        ) {
          try {
            const parsed = (await res.json()) as { code?: unknown };
            const code = typeof parsed?.code === 'string' ? parsed.code : undefined;
            safeProxyHint = formatControlledProxyError(res.status, code, retrySec) ?? '';
          } catch {
            // 非合法 JSON，保持空摘要
          }
        }
      } else {
        const rawErrorText = await res.text().catch(() => '');
        const contentType = res.headers.get('content-type')?.toLowerCase() ?? '';
        if (contentType.includes('application/json')) {
          safeProxyHint =
            parseControlledProxyErrorText(res.status, rawErrorText, res.headers) ?? '';
        }
        errorText = redactSecrets(rawErrorText);
      }
      const displayError = safeProxyHint || errorText;
      if (this.log) {
        console.error(
          '[AgentClient] API error — status:',
          res.status,
          'body:',
          displayError.slice(0, 500),
        );
        console.error('[AgentClient] Request model:', model);
      }
      this.log?.(
        'error',
        'llm.error',
        `${this.agentId} 上游 HTTP ${res.status}`,
        () => ({
          stream,
          status: res.status,
          model,
          body: redactSecrets(displayError),
        }),
        this.logContext(callId),
      );
      // 结构化状态码 + Retry-After 供重试判定；所有外露错误均已脱敏
      throw new LlmHttpError(res.status, displayError.slice(0, 200), retryAfterMs);
    }
    if (isHtmlResponse(res)) {
      void res.body?.cancel().catch(() => undefined);
      throw new Error(SPA_HTML_RESPONSE_ERROR);
    }
    return res;
  }

  private async callOnce(request: ChatRequest, signal?: AbortSignal): Promise<InternalAgentResult> {
    return scheduleApiRequest(
      {
        baseUrl: this.baseUrl,
        apiKey: this.endpoint.apiKey,
        label: this.endpoint.name || this.baseUrl,
      },
      signal,
      () => this.callOnceGranted(request, signal),
    );
  }

  /** 已获得 RPM 名额后的非流式发送；等待配额不占用网络 timeout。 */
  private async callOnceGranted(
    request: ChatRequest,
    signal?: AbortSignal,
  ): Promise<InternalAgentResult> {
    const startTime = Date.now();
    const callId = nextLlmCallId();
    const controller = new AbortController();
    let abortedByTimeout = false;
    const timeoutId = setTimeout(() => {
      abortedByTimeout = true;
      controller.abort();
    }, this.timeout);

    const onExternalAbort = () => controller.abort();
    if (signal?.aborted) {
      controller.abort();
    } else {
      signal?.addEventListener('abort', onExternalAbort, { once: true });
    }

    try {
      const built = this.buildRequestBody(request, false);
      const res = await this.postCompletions(
        built,
        this.resolveRequestModel(request),
        controller.signal,
        false,
        callId,
      );

      const raw = await res.json();
      this.log?.(
        'info',
        'llm.response',
        `${this.agentId} 响应完成（HTTP ${res.status}）`,
        () => ({
          stream: false,
          protocol: this.endpoint.protocol ?? 'openai-chat',
          status: res.status,
          durationMs: Date.now() - startTime,
          raw,
        }),
        this.logContext(callId),
      );
      const protocol = this.endpoint.protocol ?? 'openai-chat';
      if (
        protocol !== 'openai-chat' &&
        protocol !== 'gemini' &&
        protocol !== 'anthropic-messages'
      ) {
        throw new Error(`Endpoint ${this.endpoint.name || this.endpoint.id} is not an LLM source`);
      }
      const normalized = parseLlmResponse(protocol, raw);
      if (request.cachePolicy) normalized.usage = directCacheUsage(protocol, normalized.usage);
      const rawResponse = normalized.text;
      const reasoningContent = normalized.reasoning;
      const finishReason = normalized.finishReason;
      const promptTokens = normalized.usage.inputTokens;
      const completionTokens = normalized.usage.outputTokens ?? 0;
      const tokensUsed =
        normalized.usage.totalTokens ??
        (normalized.usage.inputTokens ?? 0) + (normalized.usage.outputTokens ?? 0);
      const cacheHitTokens = normalized.usage.cacheReadTokens ?? 0;
      const cacheMissTokens =
        normalized.usage.cacheMissTokens ?? Math.max(0, (promptTokens ?? 0) - cacheHitTokens);
      const cacheHit =
        normalized.usage.cacheHit === true ||
        cacheHitTokens > 0 ||
        res.headers.get('x-ds-cache-hit') === 'true';
      const toolCalls = normalized.toolCalls.map((call) => ({
        id: call.id,
        type: 'function',
        function: { name: call.name, arguments: call.arguments },
      }));

      return {
        agentId: this.agentId,
        output: rawResponse,
        rawResponse,
        reasoning: reasoningContent || undefined,
        tokensUsed,
        cacheHit,
        cacheHitTokens,
        cacheMissTokens,
        completionTokens,
        promptTokens,
        finishReason,
        duration: 0,
        _toolCalls: toolCalls,
        _nativeAssistant: normalized.nativeAssistant,
        ...(request.cachePolicy ? { providerUsage: normalized.usage } : {}),
      };
    } catch (e) {
      this.log?.(
        signal?.aborted ? 'warn' : 'error',
        'llm.error',
        `${this.agentId} 请求失败`,
        () => ({
          stream: false,
          durationMs: Date.now() - startTime,
          aborted: signal?.aborted === true,
          timeout: abortedByTimeout,
          error: redactSecrets(describeLogError(e)),
        }),
        this.logContext(callId),
      );
      // 真机修(2026-07-21): 非流式路径原先只有 try/finally 无 catch，浏览器原生
      // "The user aborted a request." 直接冒泡 → 用户看不懂。翻译成友好信息（区分超时/外部取消）。
      if (e instanceof DOMException && e.name === 'AbortError') {
        if (abortedByTimeout) {
          throw new Error(
            `请求超时（${Math.round(this.timeout / 1000)}秒内未收到完整响应），请重试或减少上下文注入`,
          );
        }
        throw new Error('请求已取消');
      }
      throw e;
    } finally {
      clearTimeout(timeoutId);
      signal?.removeEventListener('abort', onExternalAbort);
    }
  }
}

// ========== UserId 工具函数 ==========

/**
 * 构建 userId —— 只按 agent 区分，不区分存档。
 *
 * 🔴 2026-08-02 修: 去掉 saveId。此前 `fp|saveId|agentId` 导致 DeepSeek KVCache
 * 跨存档全 miss（user_id 参与缓存隔离），开新档每次全价重算。现在同一 agent
 * 的缓存跨存档复用。
 */
export function buildUserId(saveId: string, agentId: string): string {
  // saveId 参数保留以兼容调用方；实际返回只含 agentId
  void saveId;
  return `fp|${agentId}`;
}

/** 从 userId 解析 agentId（saveId 已废弃 —— 2026-08-02 起 userId 不再区分存档） */
export function parseUserId(userId: string): { saveId: string; agentId: string } | null {
  const parts = userId.split('|');
  if (parts[0] !== 'fp') return null;
  if (parts.length === 3) {
    // 兼容旧格式 fp|saveId|agentId（老数据回溯）
    return { saveId: parts[1], agentId: parts[2] };
  }
  if (parts.length === 2) {
    // 新格式 fp|agentId
    return { saveId: '', agentId: parts[1] };
  }
  return null;
}
