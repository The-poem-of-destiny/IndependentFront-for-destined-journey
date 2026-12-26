import { scheduleApiRequest } from './api-rpm-limiter';
import type { JsonObject, RerankerApiSource } from '../types/types-api';
import { applyBodyParameters } from './body-parameters';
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
import { asObject } from './adapter-utils';
import { logEngine, registerLogSecret } from '../runtime/engine-logger';
import { redactSecrets } from '../utils/redact-secrets';

export interface RerankScore {
  index: number;
  relevanceScore: number;
}

export function buildRerankerBody(
  source: RerankerApiSource,
  query: string,
  documents: string[],
  topN?: number,
): JsonObject {
  const base: JsonObject = { model: source.defaultModel, query, documents };
  if (topN !== undefined) base.top_n = topN;
  return applyBodyParameters({
    protocol: source.protocol,
    baseBody: base,
    bodyOverrides: source.bodyOverrides,
    bodyOmitPaths: source.bodyOmitPaths,
  }).body;
}

export function parseRerankerResponse(value: unknown, documentCount: number): RerankScore[] {
  const raw = asObject(value, 'Reranker response');
  if (!Array.isArray(raw.results)) throw new Error('Reranker response has no results array');
  if (documentCount > 0 && raw.results.length === 0) {
    throw new Error('Reranker returned an empty result set');
  }
  const seen = new Set<number>();
  return raw.results.map((entry, position) => {
    const row = asObject(entry, `results[${position}]`);
    const index = row.index;
    const score = row.relevance_score;
    if (!Number.isInteger(index) || (index as number) < 0 || (index as number) >= documentCount) {
      throw new Error(`Reranker returned invalid index at results[${position}]`);
    }
    if (seen.has(index as number)) throw new Error(`Reranker returned duplicate index ${index}`);
    if (typeof score !== 'number' || !Number.isFinite(score)) {
      throw new Error(`Reranker returned invalid score at results[${position}]`);
    }
    seen.add(index as number);
    return { index: index as number, relevanceScore: score };
  });
}

export function applyRerank<T>(
  candidates: readonly T[],
  scores: readonly RerankScore[],
  limit: number,
): T[] {
  const picked = new Set<number>();
  const output: T[] = [];
  for (const score of scores) {
    if (output.length >= limit) break;
    picked.add(score.index);
    output.push(candidates[score.index]);
  }
  for (let index = 0; index < candidates.length && output.length < limit; index++) {
    if (!picked.has(index)) output.push(candidates[index]);
  }
  return output;
}

export async function requestRerank(
  source: RerankerApiSource,
  query: string,
  documents: string[],
  topN?: number,
  signal?: AbortSignal,
): Promise<RerankScore[]> {
  const body = buildRerankerBody(source, query, documents, topN);
  const baseUrl = source.baseUrl.replace(/\/+$/u, '');
  const customHeaders = buildCustomHeadersValue(source.headerOverrides);
  registerLogSecret(source.apiKey);
  for (const value of Object.values(source.headerOverrides ?? {})) registerLogSecret(value);
  const startTime = Date.now();
  logEngine('info', 'retrieval.rerank.request', `Rerank 请求：${source.name}`, () => ({
    baseUrl,
    model: body.model ?? source.defaultModel,
    documentCount: documents.length,
    topN,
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
          channel: 'rerank',
          transportMode: source.transportMode,
          signal,
          direct: () =>
            fetch(`${baseUrl}/rerank`, {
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
            fetch(resolveBffUrl('/api/rerank'), {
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
    logEngine('error', 'retrieval.rerank.error', `Rerank HTTP ${response.status}`, () => ({
      status: response.status,
      durationMs: Date.now() - startTime,
      body: safeBody,
    }));
    throw new Error(proxyHint ?? `Reranker API ${response.status}: ${safeBody.slice(0, 200)}`);
  }
  if (isHtmlResponse(response)) {
    throw new Error(SPA_HTML_RESPONSE_ERROR);
  }
  const scores = parseRerankerResponse(await response.json(), documents.length);
  logEngine('info', 'retrieval.rerank.response', `Rerank 完成：${source.name}`, () => ({
    durationMs: Date.now() - startTime,
    scores,
  }));
  return scores;
}
