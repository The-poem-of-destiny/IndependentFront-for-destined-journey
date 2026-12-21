import { scheduleApiRequest } from '../api/api-rpm-limiter';
import { buildLlmRequest, createLlmStreamAccumulator, parseLlmResponse } from '../api/llm-adapter';
import { directCacheUsage } from '../api/prompt-caching';
import { postLlmRequest } from '../api/transport';
import { hashMediaBytes } from '../assets/media-hash';
import { providerMessages, type ProviderGroup } from './provider-messages';
import { deepEqualVars } from '../ejs/ejs-vars-diff';
import { estimateTokens } from '../utils/token-estimate';
import type { ApiEndpoint } from '../types/types';
import type {
  DirectCachePolicy,
  JsonObject,
  LlmDefaultParameters,
  LlmProtocol,
  NormalizedLlmUsage,
} from '../types/types-api';

export type TurnMessage = { role: 'system' | 'user' | 'assistant'; content: string };
export type TurnRequest = {
  messages: TurnMessage[];
  model: string;
  provider: string;
  sampling: Record<string, unknown>;
  stream?: boolean;
  cache?: { policy: DirectCachePolicy; key: string; prefixMessages: number };
  stop?: string[];
  wire?: WirePlan;
};
type WirePlan = {
  version: number;
  groups: ProviderGroup[];
  sampling: LlmDefaultParameters;
  fingerprint: string;
  estimatedTokens: number;
};
export type TurnTransport = ((
  request: TurnRequest,
  signal: AbortSignal,
  onDelta: (delta: string) => void,
) => Promise<{ raw: string; metrics: Record<string, unknown> }>) & {
  budget?: (params: Record<string, unknown>) => number;
  plan?: (request: TurnRequest) => Promise<WirePlan>;
};

// 只透出本模块定义的报错。网络异常、上游错误体和解析器异常都可能回显凭据。
class TransportError extends Error {}

function cancelled() {
  return new DOMException('已取消生成', 'AbortError');
}

const samplingKeys = {
  temperature: 'temperature',
  topP: 'top_p',
  frequencyPenalty: 'frequency_penalty',
  presencePenalty: 'presence_penalty',
  maxTokens: 'max_tokens',
} as const;

/** 保存和发送都只取数值白名单。实际采样在应用源级覆盖、删减之后读取。 */
function samplingOf(values: Record<string, unknown>, wire = false): LlmDefaultParameters {
  const sampling: LlmDefaultParameters = {};
  for (const key of Object.keys(samplingKeys) as (keyof LlmDefaultParameters)[]) {
    const value = values[wire ? samplingKeys[key] : key];
    if (typeof value === 'number' && Number.isFinite(value)) sampling[key] = value;
  }
  return sampling;
}

function actualSampling(body: JsonObject, protocol: LlmProtocol, outputBudget?: number) {
  const params =
    protocol === 'gemini'
      ? samplingOf(body.generationConfig as JsonObject)
      : samplingOf(body, true);
  if (outputBudget !== undefined) params.maxTokens = outputBudget;
  return params;
}

function completed(fullText: string, finishReason: string | undefined, usage: NormalizedLlmUsage) {
  if (!finishReason || !['stop', 'STOP', 'end_turn', 'stop_sequence'].includes(finishReason))
    throw new TransportError('模型回复被截断或未正常结束');
  if (!fullText.trim()) throw new TransportError('模型返回空正文');
  return { fullText, finishReason, usage };
}

async function receiveJson(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  protocol: LlmProtocol,
  signal: AbortSignal,
  keepIncomplete: (text: string) => void,
) {
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let body = '';
  for (;;) {
    const chunk = await reader.read();
    if (signal.aborted) throw cancelled();
    body += decoder.decode(chunk.value, { stream: !chunk.done });
    if (chunk.done) break;
  }
  const value = JSON.parse(body);
  if (value?.error) throw new TransportError('模型返回错误，生成已中断');
  const result = parseLlmResponse(protocol, value);
  if (result.toolCalls.length) throw new TransportError('模型未正常返回正文');
  // 达到长度上限的正文仍可从失败草稿复制。绝不把上游错误体、工具数据或推理字段写入草稿。
  if (result.text && ['length', 'MAX_TOKENS', 'max_tokens'].includes(result.finishReason ?? ''))
    keepIncomplete(result.text);
  return completed(result.text, result.finishReason, result.usage);
}

async function receive(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  protocol: LlmProtocol,
  signal: AbortSignal,
  onDelta: (text: string) => void,
  resetTimeout: () => void,
) {
  const accumulator = createLlmStreamAccumulator(protocol);
  let initialUsage: ReturnType<typeof accumulator.snapshot>['usage'] = {};
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let buffer = '';
  let done = false;
  while (!done) {
    const chunk = await reader.read();
    if (signal.aborted) throw cancelled();
    buffer += decoder.decode(chunk.value, { stream: !chunk.done });
    const frames = buffer.split(/\r?\n\r?\n/u);
    buffer = chunk.done ? '' : frames.pop()!;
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
      const value = JSON.parse(data);
      if (value?.error) throw new TransportError('模型返回错误，生成已中断');
      for (const event of accumulator.accept(value)) {
        if (event.error || event.toolCall) throw new TransportError('模型未正常返回正文');
        if (event.textDelta) onDelta(event.textDelta);
        if (signal.aborted) throw cancelled();
        if (event.done) done = true;
      }
      if (protocol === 'anthropic-messages' && value?.type === 'message_start')
        initialUsage = accumulator.snapshot().usage;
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
  return completed(fullText, finishReason, usage);
}

/** 直接复用模型适配器、同源代理和 RPM 限额。一次调度只发送一次，不进入 Agent 重试链。 */
export function createTurnTransport(endpoint: ApiEndpoint): TurnTransport {
  const protocol = endpoint.protocol ?? 'openai-chat';
  if (protocol !== 'openai-chat' && protocol !== 'gemini' && protocol !== 'anthropic-messages')
    throw new TransportError('该连接不支持对话生成');

  const build = (request: TurnRequest) => {
    const { messages, groups } = providerMessages(request.messages, protocol);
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
        ...samplingOf(request.sampling),
        bodyOverrides: endpoint.bodyOverrides,
        bodyOmitPaths: endpoint.bodyOmitPaths,
      });
      if (outputBudget === undefined)
        throw new TransportError('实际请求缺少输出上限，请检查连接的覆盖和省略设置');
      const sampling = actualSampling(body, protocol, outputBudget);
      const estimatedTokens = messages.reduce((n, m) => n + estimateTokens(m.content) + 4, 0);
      return {
        body,
        groups,
        sampling,
        outputBudget,
        estimatedTokens,
        stream: request.stream !== false,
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
  }: ReturnType<typeof build>): Promise<WirePlan> => {
    // 不保存 URL、请求头、密钥或自定义参数。用摘要检测新旧连接是否仍产生同一请求。
    // Gemini 的流式开关在传输层，正文相同。保留旧版流式请求的摘要格式。
    const fingerprint = await hashMediaBytes(
      new TextEncoder().encode(
        JSON.stringify(stream ? [endpoint.baseUrl, body] : [endpoint.baseUrl, body, false]),
      ),
    );
    if (!fingerprint) throw new TransportError('无法核对请求，请通过本机安全连接打开');
    return { version: 1, groups, sampling, fingerprint, estimatedTokens };
  };
  const transport: TurnTransport = async (request, signal, onDelta) => {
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
    try {
      const built = build(request);
      if (request.wire && !deepEqualVars(request.wire, await plan(built)))
        throw new TransportError('连接或实际请求已变化，请重新组装');
      const { body, sampling } = built;
      return await scheduleApiRequest({ baseUrl, apiKey, label: '主生成' }, signal, async () => {
        if (signal.aborted) throw cancelled();
        const start = performance.now();
        let firstTokenMs: number | undefined;
        const controller = new AbortController();
        let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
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
            void response.body?.cancel().catch(() => undefined);
            throw new TransportError(`模型请求失败（HTTP ${response.status}）`);
          }
          if (!response.body) throw new TransportError('模型返回空正文');
          reader = response.body.getReader();
          const result =
            request.stream === false
              ? await receiveJson(reader, protocol, controller.signal, onDelta)
              : await receive(
                  reader,
                  protocol,
                  controller.signal,
                  (text) => {
                    firstTokenMs ??= Math.round(performance.now() - start);
                    onDelta(text);
                  },
                  resetTimeout,
                );
          if (controller.signal.aborted) throw cancelled();
          return {
            raw: result.fullText,
            metrics: {
              mainRequests: 1,
              backgroundRequests: 0,
              firstTokenMs,
              durationMs: Math.round(performance.now() - start),
              finishReason: result.finishReason,
              usage: request.cache ? directCacheUsage(protocol, result.usage) : result.usage,
              sampling,
            },
          };
        } catch (error) {
          if (controller.signal.aborted) throw new TransportError('模型回复超时');
          throw error;
        } finally {
          clearTimeout(timer!);
          signal.removeEventListener('abort', cancel);
          void reader?.cancel().catch(() => undefined);
          reader?.releaseLock();
        }
      });
    } catch (error) {
      if (signal.aborted) throw cancelled();
      if (error instanceof TransportError) throw error;
      throw new TransportError('模型请求失败或响应流损坏，请检查连接和请求参数');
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
