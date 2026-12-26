/**
 * API helpers for OpenAI-compatible endpoints.
 * Used by SettingsModal for connectivity testing and model discovery.
 */

import { scheduleApiRequest } from './api-rpm-limiter';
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
import { redactSecrets } from '../utils/redact-secrets';
import type { ApiTransportMode } from '../types/types-api';

export interface ApiCallTarget {
  baseUrl: string;
  apiKey: string;
  model?: string;
  label?: string;
  /** 源级自定义请求头（模型列表 / 连接测试也要带上，否则非标准网关拉不到列表）。 */
  headerOverrides?: Record<string, string>;
  /** 可选传输模式覆写（公网默认纯直连且前端隐藏，仅开启兜底开关时生效）。 */
  transportMode?: ApiTransportMode;
}

const COMMON_MODELS_BY_HOST: { match: string; models: string[] }[] = [
  { match: 'deepseek', models: ['deepseek-chat', 'deepseek-reasoner'] },
  { match: 'moonshot', models: ['moonshot-v1-8k', 'moonshot-v1-32k', 'moonshot-v1-128k'] },
  { match: 'kimi', models: ['moonshot-v1-8k', 'moonshot-v1-32k', 'moonshot-v1-128k'] },
  { match: 'dashscope', models: ['qwen-turbo', 'qwen-plus', 'qwen-max'] },
  { match: 'qwen', models: ['qwen-turbo', 'qwen-plus', 'qwen-max'] },
  { match: 'tongyi', models: ['qwen-turbo', 'qwen-plus', 'qwen-max'] },
  { match: 'openai', models: ['gpt-3.5-turbo', 'gpt-4', 'gpt-4-turbo', 'gpt-4o', 'gpt-4o-mini'] },
  {
    match: 'anthropic',
    models: ['claude-3-5-sonnet-latest', 'claude-3-opus-latest', 'claude-3-5-haiku-latest'],
  },
  { match: 'gemini', models: ['gemini-1.5-flash', 'gemini-1.5-pro', 'gemini-2.0-flash'] },
];

const FALLBACK_MODELS = ['gpt-3.5-turbo', 'gpt-4', 'deepseek-chat', 'qwen-turbo'];

export function getFallbackModels(baseUrl: string): string[] {
  const url = baseUrl.toLowerCase();
  for (const { match, models } of COMMON_MODELS_BY_HOST) {
    if (url.includes(match)) return models;
  }
  return FALLBACK_MODELS;
}

function normalizeBaseUrl(url: string): string {
  return url.trim().replace(/\/$/, '');
}

async function tryFetchModels(
  target: ApiCallTarget,
  baseUrl: string,
  headers: Record<string, string>,
): Promise<string[]> {
  const customHeaders = buildCustomHeadersValue(target.headerOverrides);
  let res: Response;
  try {
    res = await scheduleApiRequest(
      { baseUrl, apiKey: target.apiKey, label: target.label || baseUrl },
      undefined,
      () =>
        executeWithTransportFallback({
          baseUrl,
          channel: 'models',
          transportMode: target.transportMode,
          direct: () =>
            fetch(`${baseUrl}/models`, {
              headers: {
                ...collectSafeCustomHeaders(target.headerOverrides),
                Accept: 'application/json',
                ...headers,
              },
            }),
          proxy: () =>
            fetch(resolveBffUrl('/api/models'), {
              headers: attachBffAuthHeader({
                Accept: 'application/json',
                'X-Target-Base-URL': baseUrl,
                ...(customHeaders ? { 'X-Custom-Headers': customHeaders } : {}),
                ...headers,
              }),
            }),
        }),
    );
  } catch (error) {
    const directHint = formatDirectTransportHint(baseUrl, error);
    if (directHint) throw new Error(directHint);
    throw error;
  }
  if (!res.ok) {
    const bodyText = typeof res.text === 'function' ? await res.text().catch(() => '') : '';
    const proxyHint = parseControlledProxyErrorText(res.status, bodyText, res.headers);
    throw new Error(proxyHint ?? `HTTP ${res.status}`);
  }
  if (isHtmlResponse(res)) {
    throw new Error(SPA_HTML_RESPONSE_ERROR);
  }
  const data = await res.json();
  // 兼容三种返回形态：顶层数组 / {data:[]} / {models:[]}；元素可为字符串或 {id}
  const raw = Array.isArray(data)
    ? data
    : Array.isArray(data?.data)
      ? data.data
      : Array.isArray(data?.models)
        ? data.models
        : [];
  return raw
    .map((m: any) => (typeof m === 'string' ? m : m?.id))
    .filter((x: any): x is string => !!x)
    .sort();
}

/**
 * Fetch model list from an OpenAI-compatible /models endpoint.
 * Tries Bearer auth first, then api-key header (Azure style).
 * Returns { models, source } where source is 'remote' or 'fallback'.
 */
export async function fetchModels(
  target: ApiCallTarget,
): Promise<{ models: string[]; source: 'remote' | 'fallback'; error?: string }> {
  const baseUrl = normalizeBaseUrl(target.baseUrl);
  if (!baseUrl) {
    return { models: [], source: 'fallback', error: '请填写 API 基础 URL' };
  }
  const key = target.apiKey?.trim();
  let lastError: unknown;
  try {
    const models = await tryFetchModels(
      target,
      baseUrl,
      key ? { Authorization: `Bearer ${key}` } : {},
    );
    if (models.length > 0) return { models, source: 'remote' };
  } catch (e) {
    lastError = e;
  }
  try {
    const models = await tryFetchModels(target, baseUrl, key ? { 'api-key': key } : {});
    if (models.length > 0) return { models, source: 'remote' };
  } catch (e) {
    // 保留 Bearer 首次错误，不被兜底覆盖：api-key 是 Azure 风格兜底，非 Azure 端点
    // 普遍对它回 401——若覆盖，Bearer 明明 404（如 Cline 无 /models）也会误报成
    // "401 Key 无效"，把用户往换 key 的死路上带。
    if (lastError === undefined) lastError = e;
  }
  return {
    models: getFallbackModels(baseUrl),
    source: 'fallback',
    error: redactSecrets((lastError as Error)?.message || 'unknown'),
  };
}

/**
 * POST a tiny chat-completion request to verify connectivity.
 * Returns { ok, status, errorBody } so the caller can show a meaningful message.
 */
export async function testConnection(
  target: ApiCallTarget,
): Promise<{ ok: boolean; status?: number; errorBody?: string; error?: string }> {
  const baseUrl = normalizeBaseUrl(target.baseUrl);
  const key = target.apiKey?.trim();
  const model = target.model?.trim() || 'gpt-3.5-turbo';
  if (!baseUrl || !key) {
    return { ok: false, error: '请填写 URL 和 Key' };
  }
  try {
    const customHeaders = buildCustomHeadersValue(target.headerOverrides);
    const payload = JSON.stringify({
      model,
      messages: [{ role: 'user', content: 'ping' }],
      max_tokens: 5,
    });
    const res = await scheduleApiRequest(
      { baseUrl, apiKey: key, label: target.label || baseUrl },
      undefined,
      () =>
        executeWithTransportFallback({
          baseUrl,
          channel: 'chat-test',
          transportMode: target.transportMode,
          direct: () =>
            fetch(`${baseUrl}/chat/completions`, {
              method: 'POST',
              headers: {
                ...collectSafeCustomHeaders(target.headerOverrides),
                'Content-Type': 'application/json',
                Accept: 'application/json',
                Authorization: `Bearer ${key}`,
              },
              body: payload,
            }),
          proxy: () =>
            fetch(resolveBffUrl('/api/chat/test'), {
              method: 'POST',
              headers: attachBffAuthHeader({
                'Content-Type': 'application/json',
                Accept: 'application/json',
                'X-Target-Base-URL': baseUrl,
                Authorization: `Bearer ${key}`,
                ...(customHeaders ? { 'X-Custom-Headers': customHeaders } : {}),
              }),
              body: payload,
            }),
        }),
    );
    if (!res.ok) {
      const text = typeof res.text === 'function' ? await res.text().catch(() => '') : '';
      const proxyHint = parseControlledProxyErrorText(res.status, text, res.headers);
      return {
        ok: false,
        status: res.status,
        ...(proxyHint ? { error: proxyHint } : { errorBody: redactSecrets(text).slice(0, 200) }),
      };
    }
    if (isHtmlResponse(res)) {
      return { ok: false, status: res.status, error: SPA_HTML_RESPONSE_ERROR };
    }
    if (typeof res.json === 'function') {
      try {
        const parsed = await res.json();
        if (!parsed || typeof parsed !== 'object') {
          return { ok: false, status: res.status, error: '接口返回了非预期 JSON 结构' };
        }
      } catch {
        return { ok: false, status: res.status, error: '接口返回了无法解析的非 JSON 响应' };
      }
    }
    return { ok: true, status: res.status };
  } catch (e) {
    const directHint = formatDirectTransportHint(baseUrl, e);
    return {
      ok: false,
      error: directHint ?? redactSecrets((e as Error)?.message ?? String(e)),
    };
  }
}
