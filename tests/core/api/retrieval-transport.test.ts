import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  configureBffRuntime,
  resetBffRuntimeConfig,
  setBffAuthHeaderProvider,
} from '../../../src/core/api/bff-base';
import { clearTransportFallbackCache } from '../../../src/core/api/direct-transport';
import { requestEmbedding } from '../../../src/core/api/embedding';
import { requestRerank } from '../../../src/core/api/reranker';
import * as limiter from '../../../src/core/api/api-rpm-limiter';

const source = {
  id: 'demo',
  name: '检索源',
  baseUrl: 'https://provider.example/v1///',
  apiKey: 'sample',
  defaultModel: 'demo',
  models: ['demo'],
  timeoutMs: 1000,
  bodyOverrides: {},
  bodyOmitPaths: [],
  transportMode: 'auto' as const,
  headerOverrides: { 'X-Region': 'local' },
};

const embedding = { ...source, kind: 'embedding', protocol: 'openai-embeddings' } as const;
const reranker = { ...source, kind: 'reranker', protocol: 'openai-rerank' } as const;

afterEach(() => {
  vi.restoreAllMocks();
  resetBffRuntimeConfig();
  clearTransportFallbackCache();
});

describe('向量与重排的请求边界', () => {
  it('直连失败后使用原请求体和独立代理鉴权，回退记录按渠道隔离', async () => {
    configureBffRuntime({ baseUrl: 'https://gateway.example', proxyFallbackEnabled: true });
    setBffAuthHeaderProvider(() => 'session');
    const schedule = vi.spyOn(limiter, 'scheduleApiRequest');
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockRejectedValue(new Error('意外请求'))
      .mockRejectedValueOnce(new TypeError('网络错误'))
      .mockResolvedValueOnce(Response.json({ data: [{ embedding: [0, 1] }] }))
      .mockResolvedValueOnce(Response.json({ results: [{ index: 0, relevance_score: 1 }] }));
    const signal = new AbortController().signal;
    await requestEmbedding(embedding, ['输入'], signal);
    await requestRerank(reranker, '检索', ['候选'], 1, signal);

    expect(schedule).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      'https://provider.example/v1/embeddings',
      'https://gateway.example/api/embeddings',
      'https://provider.example/v1/rerank',
    ]);
    const [direct, proxy, rerank] = fetchMock.mock.calls.map(([, init]) => init!);
    expect(direct.body).toBe(proxy.body);
    for (const call of [direct, rerank]) {
      expect(call.signal).toBe(signal);
      expect(call.headers).toMatchObject({ 'X-Region': 'local', Authorization: 'Bearer sample' });
      expect(call.headers).not.toHaveProperty('X-Poem-Auth');
    }
    expect(proxy.signal).toBe(signal);
    expect(proxy.headers).toMatchObject({
      'X-Target-Base-URL': 'https://provider.example/v1',
      'X-Poem-Auth': 'Bearer session',
      Authorization: 'Bearer sample',
      'X-Custom-Headers': encodeURIComponent(JSON.stringify(source.headerOverrides)),
    });
  });

  it('重排 HTTP 错误保留原标签并脱敏，向量请求取消后不会转代理重试', async () => {
    const controller = new AbortController();
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockRejectedValue(new Error('意外请求'))
      .mockResolvedValueOnce(new Response('Bearer sample', { status: 429 }))
      .mockImplementationOnce(async () => {
        controller.abort();
        throw controller.signal.reason;
      });
    await expect(requestRerank(reranker, '检索', ['候选'])).rejects.toThrow(
      'Reranker API 429: Bearer [已隐藏]',
    );
    await expect(requestEmbedding(embedding, '输入', controller.signal)).rejects.toMatchObject({
      name: 'AbortError',
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
