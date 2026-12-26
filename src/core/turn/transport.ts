import { scheduleApiRequest } from '../api/api-rpm-limiter';
import {
  formatControlledProxyError,
  formatDirectTransportHint,
  isHtmlResponse,
  SPA_HTML_RESPONSE_ERROR,
} from '../api/direct-transport';
import { buildLlmRequest, createLlmStreamAccumulator, parseLlmResponse } from '../api/llm-adapter';
import { directCacheUsage } from '../api/prompt-caching';
import { postLlmRequest } from '../api/transport';
import { hashMediaBytes } from '../assets/media-hash';
import { filterNsfwMessages, nsfwEnabled } from '../content/nsfw-filter';
import { providerMessages, type ProviderGroup } from './provider-messages';
import { deepEqualVars } from '../ejs/ejs-vars-diff';
import { estimateTokens } from '../utils/token-estimate';
import type { ApiEndpoint } from '../types/types';
import { OutputDocument, OutputToolError, outputDefinition, type OutputTool } from './output-tool';
import type {
  DirectCachePolicy,
  JsonObject,
  LlmDefaultParameters,
  LlmProtocol,
  NormalizedLlmUsage,
} from '../types/types-api';

export type { OutputTool } from './output-tool';
export type TurnMessage = { role: 'system' | 'user' | 'assistant'; content: string };
export type TurnRequest = {
  messages: TurnMessage[];
  model: string;
  provider: string;
  sampling: Record<string, unknown>;
  stream?: boolean;
  cache?: { policy: DirectCachePolicy; key: string; prefixMessages: number };
  stop?: string[];
  outputTool?: OutputTool;
  contextLimit?: number;
  /** 仅在按旧请求重放时恢复连接级请求体。 */
  legacySource?: boolean;
  wire?: WirePlan;
};
type WirePlan = {
  version: number;
  groups: ProviderGroup[];
  sampling: TurnSampling;
  fingerprint: string;
  estimatedTokens: number;
};
export type TurnTransport = ((
  request: TurnRequest,
  signal: AbortSignal,
  onDelta: (delta: string) => void,
  ensureCurrent?: () => void | Promise<void>,
) => Promise<{ raw: string; metrics: Record<string, unknown> }>) & {
  budget?: (params: Record<string, unknown>) => number;
  plan?: (request: TurnRequest) => Promise<WirePlan>;
};

/** 仅提取受控 BFF 代理的白名单错误码与 Retry-After，绝不透出上游原始错误正文或凭据。 */
async function formatSafeHttpFailure(response: Response): Promise<string> {
  const status = response.status;
  const retryRaw = response.headers.get('retry-after')?.trim();
  const retrySec =
    retryRaw && /^\d+$/.test(retryRaw) ? Math.max(1, Number.parseInt(retryRaw, 10)) : null;

  let code: string | undefined;
  const contentType = response.headers.get('content-type')?.toLowerCase() ?? '';
  if (
    (status === 401 ||
      status === 403 ||
      status === 413 ||
      status === 429 ||
      status === 502 ||
      status === 503) &&
    contentType.includes('application/json')
  ) {
    try {
      const parsed = (await response.json()) as { code?: unknown };
      if (typeof parsed?.code === 'string' && /^[A-Z0-9_]{1,64}$/.test(parsed.code)) {
        code = parsed.code;
      }
    } catch {
      // 非合法 JSON，退回仅按状态码提示
    }
  } else {
    void response.body?.cancel().catch(() => undefined);
  }

  const proxyError = formatControlledProxyError(status, code, retrySec);
  if (proxyError) return proxyError;
  if (status === 429 && retrySec !== null) {
    return `请求过于频繁，请稍后重试（HTTP 429，建议等待 ${retrySec} 秒）`;
  }
  return `模型请求失败（HTTP ${status}）`;
}

// 只透出本模块定义的报错。网络异常、上游错误体和解析器异常都可能回显凭据。
export class TransportError extends Error {
  metrics?: Record<string, unknown>;
}

function cancelled() {
  return new DOMException('已取消生成', 'AbortError');
}

const samplingKeys = {
  temperature: 'temperature',
  topP: 'top_p',
  topK: 'top_k',
  frequencyPenalty: 'frequency_penalty',
  presencePenalty: 'presence_penalty',
  maxTokens: 'max_tokens',
} as const;

type TurnSampling = LlmDefaultParameters & { topK?: number; reasoningEffort?: string };

/** 仅保留可发送、可持久化的预设参数。 */
function samplingOf(values: Record<string, unknown>, wire = false): TurnSampling {
  const sampling: TurnSampling = {};
  for (const key of Object.keys(samplingKeys) as (keyof typeof samplingKeys)[]) {
    const value = values[wire ? samplingKeys[key] : key];
    if (typeof value === 'number' && Number.isFinite(value)) sampling[key] = value;
  }
  const effort = values[wire ? 'reasoning_effort' : 'reasoningEffort'];
  if (typeof effort === 'string' && /^(minimal|low|medium|high)$/u.test(effort))
    sampling.reasoningEffort = effort;
  return sampling;
}

function actualSampling(body: JsonObject, protocol: LlmProtocol, outputBudget?: number) {
  const params =
    protocol === 'gemini'
      ? samplingOf(body.generationConfig as JsonObject)
      : samplingOf(body, true);
  if (outputBudget !== undefined) params.maxTokens = outputBudget;
  if (protocol === 'gemini') {
    const config = body.generationConfig as JsonObject;
    const level = (config.thinkingConfig as JsonObject | undefined)?.thinkingLevel;
    if (typeof level === 'string' && /^(MINIMAL|LOW|MEDIUM|HIGH)$/u.test(level))
      params.reasoningEffort = level.toLowerCase();
  }
  if (protocol === 'anthropic-messages') {
    const effort = (body.output_config as JsonObject | undefined)?.effort;
    if (typeof effort === 'string' && /^(minimal|low|medium|high)$/u.test(effort))
      params.reasoningEffort = effort;
  }
  return params;
}

type Round = {
  model?: string;
  modelVersion?: string;
  responseId?: string;
  finishReason?: string;
  usage?: NormalizedLlmUsage;
  toolCalls?: number;
  durationMs?: number;
};

/** 渠道标识仅供玩家对照。只保留短标识符，不采集原始帧或错误体。 */
function recordIdentity(value: JsonObject, round: Round, key: string) {
  const safe = (id: unknown) =>
    typeof id === 'string' &&
    /^[\w.:/+=-]{1,192}$/u.test(id) &&
    !/^(sk|rk|pk)-/iu.test(id) &&
    !id.includes('://') &&
    id !== key &&
    !(key.length >= 8 && id.includes(key))
      ? id
      : undefined;
  round.responseId ??= safe(value.responseId ?? value.id);
  round.modelVersion ??= safe(value.modelVersion);
  round.model ??= safe(value.model);
}

// SSE 终止标记可能先于 HTTP 流关闭。正常连接交还浏览器自然完成，异常保活有界回收。
function releaseResponse(reader: ReadableStreamDefaultReader<Uint8Array>, complete: boolean) {
  if (!complete) {
    void reader.cancel().catch(() => undefined);
    reader.releaseLock();
    return;
  }
  const timeout = setTimeout(() => {
    void reader.cancel().catch(() => undefined);
  }, 250);
  const release = () => {
    clearTimeout(timeout);
    reader.releaseLock();
  };
  void reader.closed.then(release, release);
}

async function receiveJson(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  protocol: LlmProtocol,
  signal: AbortSignal,
  keepIncomplete: (text: string) => void,
  inspect: (value: JsonObject) => void,
  output?: OutputDocument,
) {
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let body = '';
  for (;;) {
    const chunk = await reader.read();
    if (signal.aborted) throw cancelled();
    body += decoder.decode(chunk.value, { stream: !chunk.done });
    if (chunk.done) break;
  }
  const payload = JSON.parse(body);
  const frames = Array.isArray(payload) ? payload : [payload];
  // 原生接口可把流式分片收拢成 JSON 数组，末尾的用量帧通常没有正文。
  if (Array.isArray(payload) && protocol === 'gemini') {
    const accumulator = createLlmStreamAccumulator(protocol);
    for (const value of frames) {
      if (signal.aborted) throw cancelled();
      inspect(value);
      output?.accept(value, protocol);
      for (const event of accumulator.accept(value))
        if (event.error || (event.toolCall && !output))
          throw new TransportError('模型未正常返回正文');
    }
    const result = accumulator.snapshot();
    if (!output && result.fullText && result.finishReason === 'MAX_TOKENS')
      keepIncomplete(result.fullText);
    return result;
  }
  let fullText = '';
  let finishReason: string | undefined;
  let usage: NormalizedLlmUsage = {};
  for (const value of frames) {
    if (signal.aborted) throw cancelled();
    if (value?.error) throw new TransportError('模型返回错误，生成已中断');
    const result = parseLlmResponse(protocol, value);
    inspect(result.raw);
    if (result.toolCalls.length && !output) throw new TransportError('模型未正常返回正文');
    output?.accept(result.raw, protocol);
    fullText += result.text;
    finishReason = result.finishReason ?? finishReason;
    usage = {
      ...usage,
      ...Object.fromEntries(Object.entries(result.usage).filter(([, v]) => v !== undefined)),
    };
  }
  // 达到长度上限的正文仍可从失败草稿复制。绝不把上游错误体、工具数据或推理字段写入草稿。
  if (!output && fullText && ['length', 'MAX_TOKENS', 'max_tokens'].includes(finishReason ?? ''))
    keepIncomplete(fullText);
  return { fullText, finishReason, usage };
}

async function receive(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  protocol: LlmProtocol,
  signal: AbortSignal,
  onDelta: (text: string) => void,
  resetTimeout: () => void,
  inspect: (value: JsonObject) => void,
  output?: OutputDocument,
) {
  const accumulator = createLlmStreamAccumulator(protocol);
  let initialUsage: ReturnType<typeof accumulator.snapshot>['usage'] = {};
  const decoder = new TextDecoder('utf-8', { fatal: true });
  // 跨块最多只重扫三字节边界。长参数被网络逐字节拆分也只合并一次完整帧。
  const fragments: string[] = [];
  let boundary = '';
  let done = false;
  while (!done) {
    const chunk = await reader.read();
    if (signal.aborted) throw cancelled();
    const frames = (boundary + decoder.decode(chunk.value, { stream: !chunk.done })).split(
      /\r?\n\r?\n/u,
    );
    if (!chunk.done) {
      const tail = frames.pop()!;
      boundary = tail.slice(-3);
      if (frames.length) {
        frames[0] = fragments.join('') + frames[0];
        fragments.length = 0;
      }
      if (tail.length > 3) fragments.push(tail.slice(0, -3));
    } else {
      frames[0] = fragments.join('') + frames[0];
    }
    for (const frame of frames) {
      const data = frame
        .split(/\r?\n/u)
        .filter((line) => line.startsWith('data:'))
        .map((line) => line.slice(5).trimStart())
        .join('\n')
        .trim();
      if (!data) continue;
      if (data === '[DONE]' && protocol === 'openai-chat') {
        done = true;
        break;
      }
      // 心跳不延长正文等待时间。单帧损坏也不能跳过后继续提交。
      resetTimeout();
      const payload = JSON.parse(data);
      for (const value of Array.isArray(payload) ? payload : [payload]) {
        if (value?.error) throw new TransportError('模型返回错误，生成已中断');
        inspect(value);
        output?.accept(value, protocol);
        for (const event of accumulator.accept(value)) {
          if (event.error || (event.toolCall && !output))
            throw new TransportError('模型未正常返回正文');
          if (!output && event.textDelta) onDelta(event.textDelta);
          if (signal.aborted) throw cancelled();
          if (event.done) done = true;
        }
        if (protocol === 'anthropic-messages' && value?.type === 'message_start')
          initialUsage = accumulator.snapshot().usage;
        if (done) break;
      }
      if (done) break;
    }
    if (chunk.done) break;
  }
  const { fullText, finishReason, usage: finalUsage } = accumulator.snapshot();
  const usage = {
    ...initialUsage,
    ...Object.fromEntries(Object.entries(finalUsage).filter(([, v]) => v !== undefined)),
  };
  if (
    (usage.totalTokens === undefined || protocol === 'anthropic-messages') &&
    usage.inputTokens !== undefined &&
    usage.outputTokens !== undefined
  )
    usage.totalTokens = usage.inputTokens + usage.outputTokens;
  if (!accumulator.terminal && !done) throw new TransportError('模型回复断流，未收到结束标记');
  return { fullText, finishReason, usage };
}

/** 直接复用模型适配器、同源代理和 RPM 限额。一次调度只发送一次，不进入 Agent 重试链。 */
export function createTurnTransport(endpoint: ApiEndpoint): TurnTransport {
  const protocol = endpoint.protocol ?? 'openai-chat';
  if (protocol !== 'openai-chat' && protocol !== 'gemini' && protocol !== 'anthropic-messages')
    throw new TransportError('该连接不支持对话生成');

  const build = (request: TurnRequest) => {
    const safeMessages = filterNsfwMessages(request.messages, nsfwEnabled());
    const { messages, groups } = providerMessages(
      safeMessages,
      protocol,
      request.legacySource ? '' : request.model,
    );
    const cache = request.cache;
    if (cache && !['prefix', 'anthropic', 'openai'].includes(cache.policy))
      throw new TransportError('缓存策略无效，请重新组装');
    if (
      (cache?.policy === 'anthropic' && protocol !== 'anthropic-messages') ||
      (cache?.policy === 'openai' && protocol !== 'openai-chat')
    )
      throw new TransportError(
        '缓存策略与连接协议不匹配，请在预设助手中改用通用前缀或选择匹配的连接',
      );
    // 协议层可能折叠相邻消息，不能在混入本轮输入或动态规则的块上标记静态断点。
    const retained = cache
      ? groups.filter((g) => g.indices.every((i) => i < cache.prefixMessages)).length
      : 0;
    const tool = request.outputTool && outputDefinition(request.outputTool, protocol);
    try {
      const { body, outputBudget } = buildLlmRequest({
        protocol,
        model: request.model,
        messages,
        stream: request.stream !== false,
        ...(cache
          ? {
              cachePolicy: cache.policy,
              cacheKey: cache.key,
              cacheStaticSystemCount: retained,
              cacheRetainedMessageCount: retained,
            }
          : {}),
        userId: 'turn',
        stop: request.stop,
        ...(tool ? { tools: [tool], toolChoice: 'auto' } : {}),
        ...samplingOf(request.sampling),
        ...(request.legacySource === true
          ? { bodyOverrides: endpoint.bodyOverrides, bodyOmitPaths: endpoint.bodyOmitPaths }
          : {}),
      });
      if (outputBudget === undefined)
        throw new TransportError('实际请求缺少输出上限，请检查连接的覆盖和省略设置');
      const sampling = actualSampling(body, protocol, outputBudget);
      // 旧请求摘要已覆盖整个发送体，旧采样快照却只显示五个参数。
      // 连接曾用覆盖字段提供这两项时，保留旧投影以免同一请求误报参数变更。
      if (request.legacySource) {
        delete sampling.topK;
        delete sampling.reasoningEffort;
      }
      const estimatedTokens =
        messages.reduce((n, m) => n + estimateTokens(m.content) + 4, 0) +
        (tool ? estimateTokens(JSON.stringify(body.tools)) : 0);
      return {
        body,
        groups,
        sampling,
        outputBudget,
        estimatedTokens,
        stream: request.stream !== false,
        outputTool: request.outputTool,
        contextLimit: request.contextLimit,
      };
    } catch (err) {
      if (err instanceof TransportError) throw err;
      throw new TransportError('无法生成此连接的请求，请检查模型和请求体配置');
    }
  };
  const plan = async ({
    body,
    groups,
    sampling,
    estimatedTokens,
    stream,
    outputTool,
    contextLimit,
  }: ReturnType<typeof build>): Promise<WirePlan> => {
    // 不保存 URL、请求头、密钥或自定义参数。用摘要检测新旧连接是否仍产生同一请求。
    // Gemini 的流式开关在传输层，正文相同。保留旧版流式请求的摘要格式。
    const fingerprint = await hashMediaBytes(
      new TextEncoder().encode(
        JSON.stringify(
          outputTool
            ? [endpoint.baseUrl, body, stream, outputTool, contextLimit]
            : stream
              ? [endpoint.baseUrl, body]
              : [endpoint.baseUrl, body, false],
        ),
      ),
    );
    if (!fingerprint) throw new TransportError('无法核对请求，请通过本机安全连接打开');
    return { version: 1, groups, sampling, fingerprint, estimatedTokens };
  };
  const transport: TurnTransport = async (request, signal, onDelta, ensureCurrent) => {
    if (signal.aborted) throw cancelled();
    if (
      request.provider !== protocol ||
      request.model !== endpoint.defaultModel.trim() ||
      request.sampling.endpointId !== endpoint.id ||
      request.sampling.endpointRevision !== endpoint.revision
    ) {
      throw new TransportError('模型连接或参数已变化，请重新组装请求');
    }
    const { baseUrl, apiKey } = endpoint;
    const start = performance.now();
    let firstTokenMs: number | undefined;
    const requests: Round[] = [];
    const emit = (text: string) => {
      if (signal.aborted) throw cancelled();
      firstTokenMs ??= Math.round(performance.now() - start);
      onDelta(text);
    };
    let output: OutputDocument | undefined;
    const metrics = () => {
      const last = requests[requests.length - 1];
      return {
        mainRequests: requests.length,
        backgroundRequests: 0,
        firstTokenMs,
        durationMs: Math.round(performance.now() - start),
        finishReason:
          last?.finishReason === 'tool_calls' && last.toolCalls ? 'stop' : last?.finishReason,
        usage: last?.usage ?? {},
        requests,
        ...(last?.responseId ? { responseId: last.responseId } : {}),
        ...(last?.modelVersion ? { modelVersion: last.modelVersion } : {}),
        ...(last?.model ? { model: last.model } : {}),
        ...(output
          ? { toolCalls: output.calls, toolFallback: requests.some((r) => r.toolCalls === 0) }
          : {}),
      };
    };
    try {
      const built = build(request);
      if (request.outputTool) output = new OutputDocument(request.outputTool, emit);
      if (request.wire && !deepEqualVars(request.wire, await plan(built)))
        throw new TransportError('连接或实际请求已变化，请重新组装');
      if (
        request.contextLimit !== undefined &&
        (!Number.isSafeInteger(request.contextLimit) ||
          built.outputBudget + built.estimatedTokens > request.contextLimit)
      )
        throw new TransportError('实际请求超过上下文上限，已停止生成');
      const { body, sampling } = built;
      const round: Round = {};
      const inspect = (value: JsonObject) => recordIdentity(value, round, apiKey);
      const result = await scheduleApiRequest(
        { baseUrl, apiKey, label: '主生成' },
        signal,
        async () => {
          if (signal.aborted) throw cancelled();
          if (ensureCurrent) {
            try {
              await ensureCurrent();
            } catch {
              throw new TransportError('预设或内容包已变化，请重新组装');
            }
          }
          if (signal.aborted) throw cancelled();
          const sent = performance.now();
          requests.push(round);
          const controller = new AbortController();
          let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
          let complete = false;
          const cancel = () => {
            controller.abort();
            void reader?.cancel().catch(() => undefined);
          };
          signal.addEventListener('abort', cancel, { once: true });
          const timeout = endpoint.timeoutMs ?? endpoint.timeout;
          let timer: ReturnType<typeof setTimeout>;
          const resetTimeout = () => {
            clearTimeout(timer);
            timer = setTimeout(cancel, timeout);
          };
          resetTimeout();
          try {
            const response = await postLlmRequest({
              endpoint,
              body,
              model: request.model,
              stream: request.stream !== false,
              signal: controller.signal,
            });
            if (!response.ok) {
              throw new TransportError(await formatSafeHttpFailure(response));
            }
            if (isHtmlResponse(response)) {
              void response.body?.cancel().catch(() => undefined);
              throw new TransportError(SPA_HTML_RESPONSE_ERROR);
            }
            if (!response.body) throw new TransportError('模型返回空正文');
            reader = response.body.getReader();
            const result =
              request.stream === false ||
              response.headers.get('content-type')?.includes('application/json')
                ? await receiveJson(reader, protocol, controller.signal, emit, inspect, output)
                : await receive(
                    reader,
                    protocol,
                    controller.signal,
                    emit,
                    resetTimeout,
                    inspect,
                    output,
                  );
            if (controller.signal.aborted) throw cancelled();
            complete = true;
            round.usage = request.cache ? directCacheUsage(protocol, result.usage) : result.usage;
            if (
              result.finishReason &&
              /^[a-z_]{1,64}$/iu.test(result.finishReason) &&
              result.finishReason !== apiKey
            )
              round.finishReason = result.finishReason;
            return result;
          } catch (error) {
            if (controller.signal.aborted) throw new TransportError('模型回复超时');
            throw error;
          } finally {
            round.durationMs = Math.round(performance.now() - sent);
            if (output) round.toolCalls = output.calls;
            clearTimeout(timer!);
            signal.removeEventListener('abort', cancel);
            if (reader) releaseResponse(reader, complete);
          }
        },
      );
      const reason = result.finishReason;
      const normal = reason && ['stop', 'STOP', 'end_turn', 'stop_sequence'].includes(reason);
      if (!normal && !(reason === 'tool_calls' && round.toolCalls))
        throw new TransportError('模型回复被截断或未正常结束');
      output?.finish();
      if (!(output ? output.text : result.fullText).trim())
        throw new TransportError('模型返回空正文');
      if (signal.aborted) throw cancelled();
      return { raw: output?.text ?? result.fullText, metrics: { ...metrics(), sampling } };
    } catch (error) {
      if (signal.aborted) throw cancelled();
      const directHint =
        error instanceof TransportError || error instanceof OutputToolError
          ? null
          : formatDirectTransportHint(endpoint.baseUrl, error);
      const failure =
        error instanceof TransportError
          ? error
          : new TransportError(
              error instanceof OutputToolError
                ? error.message
                : (directHint ?? '模型请求失败或响应流损坏，请检查连接和请求参数'),
            );
      failure.metrics = metrics();
      throw failure;
    }
  };
  transport.budget = (sampling) =>
    build({
      messages: [{ role: 'user', content: '预检' }],
      model: endpoint.defaultModel.trim(),
      provider: protocol,
      sampling,
    }).outputBudget;
  transport.plan = (request) => plan(build(request));
  return transport;
}
