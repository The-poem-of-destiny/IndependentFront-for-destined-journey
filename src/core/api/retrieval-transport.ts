import { scheduleApiRequest } from './api-rpm-limiter';
import type { EmbeddingApiSource, JsonObject, RerankerApiSource } from '../types/types-api';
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
import { logEngine, registerLogSecret } from '../runtime/engine-logger';
import { redactSecrets } from '../utils/redact-secrets';

/** 两种检索请求共用传输与失败处理，各自的适配器负责构造请求体、校验和汇总响应。 */
export async function postRetrieval(
  source: EmbeddingApiSource | RerankerApiSource,
  body: JsonObject,
  counts: { inputCount: number } | { documentCount: number; topN?: number },
  signal?: AbortSignal,
): Promise<{ value: unknown; startTime: number }> {
  const embedding = source.kind === 'embedding';
  const channel = embedding ? 'embeddings' : 'rerank';
  const label = embedding ? 'Embedding' : 'Rerank';
  const category = embedding ? 'retrieval.embedding' : 'retrieval.rerank';
  const baseUrl = source.baseUrl.replace(/\/+$/u, '');
  const customHeaders = buildCustomHeadersValue(source.headerOverrides);
  registerLogSecret(source.apiKey);
  for (const value of Object.values(source.headerOverrides ?? {})) registerLogSecret(value);
  const startTime = Date.now();
  logEngine('info', `${category}.request`, `${label} 请求：${source.name}`, () => ({
    baseUrl,
    model: body.model ?? source.defaultModel,
    ...counts,
    body,
  }));
  const payload = JSON.stringify(body);
  let response: Response;
  try {
    response = await scheduleApiRequest(
      { baseUrl, apiKey: source.apiKey, label: source.name },
      signal,
      () =>
        executeWithTransportFallback({
          baseUrl,
          channel,
          transportMode: source.transportMode,
          signal,
          direct: () =>
            fetch(`${baseUrl}/${channel}`, {
              method: 'POST',
              headers: {
                ...collectSafeCustomHeaders(source.headerOverrides),
                'Content-Type': 'application/json',
                Accept: 'application/json',
                Authorization: `Bearer ${source.apiKey}`,
              },
              body: payload,
              signal,
            }),
          proxy: () =>
            fetch(resolveBffUrl(`/api/${channel}`), {
              method: 'POST',
              headers: attachBffAuthHeader({
                'Content-Type': 'application/json',
                'X-Target-Base-URL': baseUrl,
                Authorization: `Bearer ${source.apiKey}`,
                ...(customHeaders ? { 'X-Custom-Headers': customHeaders } : {}),
              }),
              body: payload,
              signal,
            }),
        }),
    );
  } catch (error) {
    const directHint = formatDirectTransportHint(baseUrl, error);
    if (directHint) throw new Error(directHint);
    throw error;
  }
  if (!response.ok) {
    const errorText = await response.text().catch(() => '');
    const proxyHint = parseControlledProxyErrorText(response.status, errorText, response.headers);
    const safeBody = redactSecrets(proxyHint || errorText);
    logEngine('error', `${category}.error`, `${label} HTTP ${response.status}`, () => ({
      status: response.status,
      durationMs: Date.now() - startTime,
      body: safeBody,
    }));
    throw new Error(
      proxyHint ??
        `${embedding ? 'Embedding' : 'Reranker'} API ${response.status}: ${safeBody.slice(0, 200)}`,
    );
  }
  if (isHtmlResponse(response)) {
    throw new Error(SPA_HTML_RESPONSE_ERROR);
  }
  return { value: await response.json(), startTime };
}
