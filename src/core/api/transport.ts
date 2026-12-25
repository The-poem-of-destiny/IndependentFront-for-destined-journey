import type { ApiEndpoint } from '../types/types';
import type { JsonObject, LlmProtocol } from '../types/types-api';
import { resolveBffUrl } from './bff-base';
import {
  attachBffAuthHeader,
  executeWithTransportFallback,
  formatDirectTransportHint,
  isHtmlResponse,
  parseControlledProxyErrorText,
  SPA_HTML_RESPONSE_ERROR,
} from './direct-transport';
import { buildCustomHeadersValue, collectSafeCustomHeaders } from './header-overrides';

export interface LlmTransportRequest {
  endpoint: ApiEndpoint;
  body: JsonObject;
  stream: boolean;
  signal: AbortSignal;
  /**
   * 本次请求实际选定的模型（Agent 覆写 > 源默认）。缺省回退 `endpoint.defaultModel`。
   * 🔴 Gemini 的模型名不在请求体里，BFF 只从 `X-Model-ID` 头拼上游 URL ——
   *    不传它，Agent 级的模型覆写在 Gemini 下会静默落回源默认模型。
   */
  model?: string;
}

function protocolFor(endpoint: ApiEndpoint): LlmProtocol {
  const protocol = endpoint.protocol ?? 'openai-chat';
  if (protocol !== 'openai-chat' && protocol !== 'gemini' && protocol !== 'anthropic-messages') {
    throw new Error(`Endpoint ${endpoint.name || endpoint.id} is not an LLM source`);
  }
  if (endpoint.kind !== undefined && endpoint.kind !== 'llm') {
    throw new Error(
      `Endpoint ${endpoint.name || endpoint.id} has kind ${endpoint.kind}, expected llm`,
    );
  }
  return protocol;
}

function normalizeBaseUrl(raw: string): string {
  return raw.trim().replace(/\/+$/u, '');
}

function resolveGeminiModel(endpoint: ApiEndpoint, model?: string): string {
  return (model?.trim() || endpoint.defaultModel).trim().replace(/^models\//u, '');
}

/** 构造浏览器直连上游的原生协议请求头（不附带 BFF 控制头，自定义头直接安全合并）。 */
function buildDirectLlmHeaders(endpoint: ApiEndpoint, stream: boolean): Record<string, string> {
  const protocol = protocolFor(endpoint);
  const headers: Record<string, string> = {
    ...collectSafeCustomHeaders(endpoint.headerOverrides),
    'Content-Type': 'application/json',
    Accept: stream ? 'text/event-stream' : 'application/json',
  };
  if (protocol === 'openai-chat') headers.Authorization = `Bearer ${endpoint.apiKey}`;
  if (protocol === 'gemini') headers['x-goog-api-key'] = endpoint.apiKey;
  if (protocol === 'anthropic-messages') {
    headers['x-api-key'] = endpoint.apiKey;
    headers['anthropic-version'] = endpoint.anthropicVersion || '2023-06-01';
    headers['anthropic-dangerous-direct-browser-access'] = 'true';
    if (endpoint.anthropicBeta?.length) {
      headers['anthropic-beta'] = endpoint.anthropicBeta.join(',');
    }
  }
  return headers;
}

export function buildLlmTransportHeaders(
  endpoint: ApiEndpoint,
  stream: boolean,
  model?: string,
): Record<string, string> {
  const protocol = protocolFor(endpoint);
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: stream ? 'text/event-stream' : 'application/json',
    'X-Target-Base-URL': normalizeBaseUrl(endpoint.baseUrl),
    // 请求实际选定的模型优先；Gemini 上游 URL 的模型段只取这个头（见 server/routes/llm.ts）
    'X-Model-ID': model?.trim() || endpoint.defaultModel,
    'X-LLM-Stream': String(stream),
  };
  if (protocol === 'openai-chat') headers.Authorization = `Bearer ${endpoint.apiKey}`;
  if (protocol === 'gemini') headers['x-goog-api-key'] = endpoint.apiKey;
  if (protocol === 'anthropic-messages') {
    headers['x-api-key'] = endpoint.apiKey;
    headers['anthropic-version'] = endpoint.anthropicVersion || '2023-06-01';
    if (endpoint.anthropicBeta?.length) {
      headers['anthropic-beta'] = endpoint.anthropicBeta.join(',');
    }
  }
  // 源级自定义请求头（「参数跟随模型」的头那一半）：打成单个载荷头交给 BFF，
  // BFF 解析后再并入上游请求（受保护头名两边各拒一次）。
  const customHeaders = buildCustomHeadersValue(endpoint.headerOverrides);
  if (customHeaders) headers['X-Custom-Headers'] = customHeaders;
  return headers;
}

function directGenerateUrl(
  protocol: LlmProtocol,
  endpoint: ApiEndpoint,
  stream: boolean,
  model?: string,
): string {
  const base = normalizeBaseUrl(endpoint.baseUrl);
  if (protocol === 'openai-chat') return `${base}/chat/completions`;
  if (protocol === 'anthropic-messages') return `${base}/messages`;
  const geminiModel = resolveGeminiModel(endpoint, model);
  const op = stream ? 'streamGenerateContent?alt=sse' : 'generateContent';
  return `${base}/models/${encodeURIComponent(geminiModel)}:${op}`;
}

function directModelsUrl(protocol: LlmProtocol, endpoint: ApiEndpoint, pageToken: string): string {
  const base = normalizeBaseUrl(endpoint.baseUrl);
  if (!pageToken) return `${base}/models`;
  const key =
    protocol === 'gemini' ? 'pageToken' : protocol === 'anthropic-messages' ? 'after_id' : 'after';
  return `${base}/models?${key}=${encodeURIComponent(pageToken)}`;
}

export async function postLlmRequest(request: LlmTransportRequest): Promise<Response> {
  const protocol = protocolFor(request.endpoint);
  const body = JSON.stringify(request.body);
  return executeWithTransportFallback({
    baseUrl: request.endpoint.baseUrl,
    channel: `llm:${protocol}`,
    transportMode: request.endpoint.transportMode,
    signal: request.signal,
    direct: () =>
      fetch(directGenerateUrl(protocol, request.endpoint, request.stream, request.model), {
        method: 'POST',
        headers: buildDirectLlmHeaders(request.endpoint, request.stream),
        body,
        signal: request.signal,
      }),
    proxy: () =>
      fetch(resolveBffUrl(`/api/llm/${protocol}/generate`), {
        method: 'POST',
        headers: attachBffAuthHeader(
          buildLlmTransportHeaders(request.endpoint, request.stream, request.model),
        ),
        body,
        signal: request.signal,
      }),
  });
}

export async function fetchLlmModels(
  endpoint: ApiEndpoint,
  signal?: AbortSignal,
): Promise<string[]> {
  const protocol = protocolFor(endpoint);
  const models: string[] = [];
  let pageToken = '';

  // Bound pagination so a malformed provider cannot keep the settings UI in an infinite loop.
  for (let page = 0; page < 20; page++) {
    const query = pageToken ? `?pageToken=${encodeURIComponent(pageToken)}` : '';
    let response: Response;
    try {
      response = await executeWithTransportFallback({
        baseUrl: endpoint.baseUrl,
        channel: `llm:${protocol}`,
        transportMode: endpoint.transportMode,
        signal,
        direct: () =>
          fetch(directModelsUrl(protocol, endpoint, pageToken), {
            headers: buildDirectLlmHeaders(endpoint, false),
            signal,
          }),
        proxy: () =>
          fetch(resolveBffUrl(`/api/llm/${protocol}/models${query}`), {
            headers: attachBffAuthHeader(buildLlmTransportHeaders(endpoint, false)),
            signal,
          }),
      });
    } catch (error) {
      const directHint = formatDirectTransportHint(endpoint.baseUrl, error);
      if (directHint) throw new Error(directHint);
      throw error;
    }
    if (!response.ok) {
      const bodyText =
        typeof response.text === 'function' ? await response.text().catch(() => '') : '';
      const proxyHint = parseControlledProxyErrorText(response.status, bodyText, response.headers);
      throw new Error(proxyHint ?? `Model list HTTP ${response.status}`);
    }
    if (isHtmlResponse(response)) {
      throw new Error(SPA_HTML_RESPONSE_ERROR);
    }
    const raw = (await response.json()) as Record<string, unknown>;
    const data = Array.isArray(raw.data) ? raw.data : Array.isArray(raw.models) ? raw.models : [];
    models.push(
      ...data
        .map((item) => {
          if (typeof item === 'string') return item;
          if (!item || typeof item !== 'object') return '';
          const row = item as Record<string, unknown>;
          const id = row.id ?? row.name;
          return typeof id === 'string' ? id.replace(/^models\//u, '') : '';
        })
        .filter(Boolean),
    );

    const nextPageToken = raw.nextPageToken;
    if (typeof nextPageToken === 'string' && nextPageToken) {
      pageToken = nextPageToken;
      continue;
    }
    const hasMore = raw.has_more === true;
    const lastId = raw.last_id;
    if (hasMore && typeof lastId === 'string' && lastId) {
      pageToken = lastId;
      continue;
    }
    break;
  }

  return [...new Set(models)];
}
