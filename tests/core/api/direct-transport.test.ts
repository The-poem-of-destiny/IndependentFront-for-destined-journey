import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ApiEndpoint } from '../../../src/core/types/types';
import type { EmbeddingApiSource, RerankerApiSource } from '../../../src/core/types/types-api';
import {
  configureBffRuntime,
  getBffAuthHeader,
  isProxyFallbackEnabled,
  isTransportModeUiVisible,
  POEM_AUTH_HEADER,
  resetBffRuntimeConfig,
  resolveBffUrl,
  setBffAuthHeaderProvider,
} from '../../../src/core/api/bff-base';
import {
  clearTransportFallbackCache,
  formatControlledProxyError,
  formatDirectTransportHint,
  isLocalOrPrivateBaseUrl,
  resolveEffectiveTransportMode,
  SPA_HTML_RESPONSE_ERROR,
} from '../../../src/core/api/direct-transport';
import { fetchLlmModels, postLlmRequest } from '../../../src/core/api/transport';
import { requestEmbedding } from '../../../src/core/api/embedding';
import { requestRerank } from '../../../src/core/api/reranker';
import { fetchModels, testConnection } from '../../../src/core/api/api-tools';
import { parseApiSource } from '../../../src/core/api/source-config';
import { computeEmbeddingWithMeta } from '../../../src/core/memory/memory-store';
import { AgentOrchestrator } from '../../../src/core/agents/agent-orchestrator';

function llmEndpoint(overrides: Partial<ApiEndpoint> = {}): ApiEndpoint {
  return {
    id: 'llm-1',
    name: 'Test LLM',
    provider: 'llm',
    kind: 'llm',
    protocol: 'openai-chat',
    baseUrl: 'https://api.provider.test/v1/',
    apiKey: 'sk-test-key',
    defaultModel: 'gpt-test',
    models: [],
    timeout: 30_000,
    ...overrides,
  };
}

function embeddingSource(overrides: Partial<EmbeddingApiSource> = {}): EmbeddingApiSource {
  return {
    id: 'emb-1',
    name: 'Emb',
    kind: 'embedding',
    protocol: 'openai-embeddings',
    baseUrl: 'https://emb.provider.test/v1',
    apiKey: 'emb-key',
    defaultModel: 'text-embedding-3',
    models: ['text-embedding-3'],
    timeoutMs: 30_000,
    bodyOverrides: {},
    bodyOmitPaths: [],
    headerOverrides: {},
    ...overrides,
  };
}

function rerankerSource(overrides: Partial<RerankerApiSource> = {}): RerankerApiSource {
  return {
    id: 'rr-1',
    name: 'Rerank',
    kind: 'reranker',
    protocol: 'openai-rerank',
    baseUrl: 'https://rerank.provider.test/v1',
    apiKey: 'rr-key',
    defaultModel: 'rerank-1',
    models: ['rerank-1'],
    timeoutMs: 30_000,
    bodyOverrides: {},
    bodyOmitPaths: [],
    headerOverrides: {},
    ...overrides,
  };
}

afterEach(() => {
  vi.restoreAllMocks();
  resetBffRuntimeConfig();
  clearTransportFallbackCache();
});

describe('bff-base runtime config & hidden UI gate', () => {
  it('默认隐藏前端传输方式控件，跨子域解析正确拼接基址并剥除尾斜杠', () => {
    expect(isTransportModeUiVisible()).toBe(false);
    expect(resolveBffUrl('/api/llm/openai-chat/generate')).toBe('/api/llm/openai-chat/generate');

    configureBffRuntime({ baseUrl: 'https://api.play.test///' });
    expect(resolveBffUrl('/api/status')).toBe('https://api.play.test/api/status');
    expect(resolveBffUrl('api/status')).toBe('https://api.play.test/api/status');
  });

  it('仅当 proxyFallbackEnabled 与 showTransportModeUi 同时为真时才允许前端展示转发控件', () => {
    configureBffRuntime({ proxyFallbackEnabled: false, showTransportModeUi: true });
    expect(isTransportModeUiVisible()).toBe(false);

    configureBffRuntime({ proxyFallbackEnabled: true, showTransportModeUi: true });
    expect(isTransportModeUiVisible()).toBe(true);
  });

  it('setBffAuthHeaderProvider 自动补齐 Bearer 前缀且允许空值', () => {
    setBffAuthHeaderProvider(() => 'dps1.abc.def');
    expect(getBffAuthHeader()).toBe('Bearer dps1.abc.def');

    setBffAuthHeaderProvider(() => 'Bearer dps1.xyz.123');
    expect(getBffAuthHeader()).toBe('Bearer dps1.xyz.123');

    setBffAuthHeaderProvider(() => '');
    expect(getBffAuthHeader()).toBeUndefined();
  });

  it('parseApiSource 支持可选 transportMode 并拒绝未知枚举', () => {
    const base = {
      id: 's1',
      name: 'Source',
      kind: 'llm',
      protocol: 'openai-chat',
      baseUrl: 'https://api.example.com/v1',
      apiKey: 'k',
      defaultModel: 'm',
      models: ['m'],
      timeoutMs: 30_000,
      bodyOverrides: {},
      bodyOmitPaths: [],
    };
    expect(parseApiSource({ ...base, transportMode: 'direct' }).transportMode).toBe('direct');
    expect(parseApiSource({ ...base, transportMode: 'auto' }).transportMode).toBe('auto');
    expect(parseApiSource({ ...base, transportMode: 'proxy' }).transportMode).toBe('proxy');
    expect(parseApiSource({ ...base }).transportMode).toBeUndefined();
    expect(() => parseApiSource({ ...base, transportMode: 'tunnel' })).toThrow(
      'Unsupported transportMode',
    );
  });
});

describe('公网网页默认态（兜底转发关闭、前端隐藏）', () => {
  function enablePublicDefaultWebMode() {
    configureBffRuntime({
      baseUrl: 'https://api.play.test',
      isWebDeploy: true,
      defaultTransportMode: 'direct',
      proxyFallbackEnabled: false,
      showTransportModeUi: false,
    });
  }

  it('强制全部接口仅走浏览器直连，即使源配置显式写了 proxy 也不打 /api/*', async () => {
    enablePublicDefaultWebMode();
    expect(isProxyFallbackEnabled()).toBe(false);
    expect(isTransportModeUiVisible()).toBe(false);
    expect(resolveEffectiveTransportMode('proxy', 'https://api.provider.test/v1')).toBe('direct');

    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response(JSON.stringify({ ok: true })));

    // OpenAI 直连 + 安全自定义头直接合入
    await postLlmRequest({
      endpoint: llmEndpoint({
        transportMode: 'proxy',
        headerOverrides: { 'x-tenant': 'poem' },
      }),
      body: { model: 'gpt-test', messages: [] },
      stream: false,
      signal: new AbortController().signal,
    });
    const [openaiUrl, openaiInit] = fetchMock.mock.calls[0];
    expect(openaiUrl).toBe('https://api.provider.test/v1/chat/completions');
    expect(openaiInit?.headers).toMatchObject({
      Authorization: 'Bearer sk-test-key',
      'x-tenant': 'poem',
    });
    expect(openaiInit?.headers).not.toHaveProperty('X-Custom-Headers');
    expect(openaiInit?.headers).not.toHaveProperty('X-Target-Base-URL');

    // Anthropic 直连必须携带 anthropic-dangerous-direct-browser-access: true
    await postLlmRequest({
      endpoint: llmEndpoint({
        protocol: 'anthropic-messages',
        baseUrl: 'https://api.anthropic.test/v1',
        anthropicVersion: '2023-06-01',
        anthropicBeta: ['prompt-caching-2024-07-31'],
      }),
      body: { model: 'claude', messages: [] },
      stream: true,
      signal: new AbortController().signal,
    });
    const [claudeUrl, claudeInit] = fetchMock.mock.calls[1];
    expect(claudeUrl).toBe('https://api.anthropic.test/v1/messages');
    expect(claudeInit?.headers).toMatchObject({
      'x-api-key': 'sk-test-key',
      'anthropic-version': '2023-06-01',
      'anthropic-beta': 'prompt-caching-2024-07-31',
      'anthropic-dangerous-direct-browser-access': 'true',
      Accept: 'text/event-stream',
    });

    // Gemini 直连正确拼入覆写模型名与流式操作
    await postLlmRequest({
      endpoint: llmEndpoint({
        protocol: 'gemini',
        baseUrl: 'https://generativelanguage.test/v1beta',
      }),
      body: {},
      stream: true,
      model: 'models/gemini-2.5-pro',
      signal: new AbortController().signal,
    });
    const [geminiUrl, geminiInit] = fetchMock.mock.calls[2];
    expect(geminiUrl).toBe(
      'https://generativelanguage.test/v1beta/models/gemini-2.5-pro:streamGenerateContent?alt=sse',
    );
    expect(geminiInit?.headers).toMatchObject({ 'x-goog-api-key': 'sk-test-key' });
  });

  it('直连遇网络/CORS TypeError 时绝不静默回退去打已关闭的 /api/* 代理', async () => {
    enablePublicDefaultWebMode();
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockRejectedValue(new TypeError('Failed to fetch'));

    await expect(
      postLlmRequest({
        endpoint: llmEndpoint({ transportMode: 'auto' }),
        body: {},
        stream: false,
        signal: new AbortController().signal,
      }),
    ).rejects.toThrow(TypeError);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe('https://api.provider.test/v1/chat/completions');
  });

  it('模型列表、Embedding、Reranker、通用测活全部在默认公网态走浏览器直连', async () => {
    enablePublicDefaultWebMode();
    const fetchMock = vi.spyOn(globalThis, 'fetch');

    fetchMock
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ data: [{ id: 'c1' }], has_more: true, last_id: 'c1' })),
      )
      .mockResolvedValueOnce(new Response(JSON.stringify({ data: [{ id: 'c2' }] })));
    await expect(
      fetchLlmModels(
        llmEndpoint({ protocol: 'anthropic-messages', baseUrl: 'https://api.anthropic.test/v1' }),
      ),
    ).resolves.toEqual(['c1', 'c2']);
    expect(fetchMock.mock.calls[0][0]).toBe('https://api.anthropic.test/v1/models');
    expect(fetchMock.mock.calls[1][0]).toBe('https://api.anthropic.test/v1/models?after_id=c1');

    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ data: [{ embedding: [0.1, 0.2] }] })),
    );
    await requestEmbedding(embeddingSource(), 'hello');
    expect(fetchMock.mock.calls[2][0]).toBe('https://emb.provider.test/v1/embeddings');

    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ results: [{ index: 0, relevance_score: 0.9 }] })),
    );
    await requestRerank(rerankerSource(), 'q', ['doc1']);
    expect(fetchMock.mock.calls[3][0]).toBe('https://rerank.provider.test/v1/rerank');

    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ data: [{ id: 'm1' }] })));
    const listed = await fetchModels({ baseUrl: 'https://api.provider.test/v1', apiKey: 'k' });
    expect(listed.models).toEqual(['m1']);
    expect(fetchMock.mock.calls[4][0]).toBe('https://api.provider.test/v1/models');

    fetchMock.mockResolvedValueOnce(new Response('{}', { status: 200 }));
    const tested = await testConnection({ baseUrl: 'https://api.provider.test/v1', apiKey: 'k' });
    expect(tested.ok).toBe(true);
    expect(fetchMock.mock.calls[5][0]).toBe('https://api.provider.test/v1/chat/completions');
  });

  it('formatDirectTransportHint 为本机/HTTP/NovelAI/公网无 CORS 提供准确提示，且不引导开启隐藏代理', () => {
    enablePublicDefaultWebMode();
    const err = new TypeError('Failed to fetch');

    expect(formatDirectTransportHint('http://127.0.0.1:11434/v1', err)).toContain('OLLAMA_ORIGINS');
    expect(formatDirectTransportHint('http://192.168.1.5:8080/v1', err)).toContain('HTTPS');
    const naiHint = formatDirectTransportHint('https://image.novelai.net', err) ?? '';
    expect(naiHint).toContain('未开放服务端转发');
    expect(naiHint).not.toContain('切换为');
    const publicHint = formatDirectTransportHint('https://no-cors.example/v1', err) ?? '';
    expect(publicHint).toContain('CORS');
    expect(publicHint).not.toContain('切换传输方式');
  });
});

describe('公网显式开启兜底转发态（auto 回退 + X-Poem-Auth）', () => {
  function enablePublicProxyOptInMode() {
    configureBffRuntime({
      baseUrl: 'https://api.play.test',
      isWebDeploy: true,
      defaultTransportMode: 'auto',
      proxyFallbackEnabled: true,
      showTransportModeUi: true,
    });
    setBffAuthHeaderProvider(() => 'dps1.valid.sig');
  }

  it('本机回环与私网地址在 auto 模式下仍强制直连，不经云端代理', () => {
    enablePublicProxyOptInMode();
    expect(isLocalOrPrivateBaseUrl('http://127.0.0.1:11434/v1')).toBe(true);
    expect(isLocalOrPrivateBaseUrl('http://localhost:8188')).toBe(true);
    expect(isLocalOrPrivateBaseUrl('http://192.168.1.20:8000/v1')).toBe(true);
    expect(resolveEffectiveTransportMode('auto', 'http://127.0.0.1:11434/v1')).toBe('direct');
    expect(resolveEffectiveTransportMode('auto', 'https://image.novelai.net')).toBe('proxy');
  });

  it('auto 遇网络/CORS TypeError 自动回退跨子域代理并携带 X-Poem-Auth，后续直接命中缓存', async () => {
    enablePublicProxyOptInMode();
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce(new Response(JSON.stringify({ id: 'ok-1' })))
      .mockResolvedValueOnce(new Response(JSON.stringify({ id: 'ok-2' })));

    await postLlmRequest({
      endpoint: llmEndpoint(),
      body: { model: 'gpt-test', messages: [] },
      stream: false,
      signal: new AbortController().signal,
    });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[0][0]).toBe('https://api.provider.test/v1/chat/completions');
    expect(fetchMock.mock.calls[1][0]).toBe('https://api.play.test/api/llm/openai-chat/generate');
    expect(fetchMock.mock.calls[1][1]?.headers).toMatchObject({
      [POEM_AUTH_HEADER]: 'Bearer dps1.valid.sig',
      Authorization: 'Bearer sk-test-key',
      'X-Target-Base-URL': 'https://api.provider.test/v1',
    });

    // 第二轮同 origin 直接命中代理回退缓存，不再白打直连
    await postLlmRequest({
      endpoint: llmEndpoint(),
      body: { model: 'gpt-test', messages: [] },
      stream: false,
      signal: new AbortController().signal,
    });
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(fetchMock.mock.calls[2][0]).toBe('https://api.play.test/api/llm/openai-chat/generate');
  });

  it('业务 HTTP 错误（401）与主动取消（AbortError）绝不触发代理回退', async () => {
    enablePublicProxyOptInMode();
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response('unauthorized', { status: 401 }));

    const res = await postLlmRequest({
      endpoint: llmEndpoint(),
      body: {},
      stream: false,
      signal: new AbortController().signal,
    });
    expect(res.status).toBe(401);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const ac = new AbortController();
    ac.abort();
    fetchMock.mockRejectedValueOnce(new DOMException('aborted', 'AbortError'));
    await expect(
      postLlmRequest({
        endpoint: llmEndpoint(),
        body: {},
        stream: false,
        signal: ac.signal,
      }),
    ).rejects.toThrow();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('实际游戏端点转换（对话 / 向量 / 重排）严格保留玩家选择的 transportMode（WEB-01）', async () => {
    enablePublicProxyOptInMode();
    const fetchMock = vi.spyOn(globalThis, 'fetch');

    // 1) 对话端点：经 parseApiSource 校验转换后保留 direct / proxy
    const directSource = parseApiSource({
      id: 'pool-direct',
      name: 'Direct Only',
      kind: 'llm',
      protocol: 'openai-chat',
      baseUrl: 'https://direct-llm.test/v1',
      apiKey: 'sk-direct-secret',
      defaultModel: 'gpt-direct',
      models: ['gpt-direct'],
      transportMode: 'direct',
    })!;
    const proxySource = parseApiSource({
      id: 'pool-proxy',
      name: 'Proxy Only',
      kind: 'llm',
      protocol: 'openai-chat',
      baseUrl: 'https://proxy-llm.test/v1',
      apiKey: 'sk-proxy-secret',
      defaultModel: 'gpt-proxy',
      models: ['gpt-proxy'],
      transportMode: 'proxy',
    })!;
    const directLlm = llmEndpoint({
      id: directSource.id,
      baseUrl: directSource.baseUrl,
      apiKey: directSource.apiKey,
      defaultModel: directSource.defaultModel,
      transportMode: directSource.transportMode,
    });
    const proxyLlm = llmEndpoint({
      id: proxySource.id,
      baseUrl: proxySource.baseUrl,
      apiKey: proxySource.apiKey,
      defaultModel: proxySource.defaultModel,
      transportMode: proxySource.transportMode,
    });
    expect(directLlm.transportMode).toBe('direct');
    expect(proxyLlm.transportMode).toBe('proxy');

    // 仅直连失败时绝不回退 /api/llm/*
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await expect(
      postLlmRequest({
        endpoint: directLlm,
        body: { model: 'gpt-direct', messages: [] },
        stream: false,
        signal: new AbortController().signal,
      }),
    ).rejects.toThrow(TypeError);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe('https://direct-llm.test/v1/chat/completions');

    // 仅转发时绝不打上游直连，直接走 /api/llm/*
    fetchMock.mockClear();
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ id: 'via-proxy' })));
    await postLlmRequest({
      endpoint: proxyLlm,
      body: { model: 'gpt-proxy', messages: [] },
      stream: false,
      signal: new AbortController().signal,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe('https://api.play.test/api/llm/openai-chat/generate');

    // 2) 记忆向量端点：computeEmbeddingWithMeta 保留 direct / proxy
    fetchMock.mockClear();
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await expect(
      computeEmbeddingWithMeta('记忆文本', {
        id: 'emb-direct',
        name: 'Emb Direct',
        baseUrl: 'https://direct-emb.test/v1',
        apiKey: 'emb-secret',
        defaultModel: 'text-embedding-3-small',
        transportMode: 'direct',
      }),
    ).rejects.toThrow(/浏览器直连被拒绝/);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe('https://direct-emb.test/v1/embeddings');

    fetchMock.mockClear();
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({ model: 'text-embedding-3-small', data: [{ embedding: [0.6, 0.8] }] }),
      ),
    );
    await computeEmbeddingWithMeta('记忆文本', {
      id: 'emb-proxy',
      name: 'Emb Proxy',
      baseUrl: 'https://proxy-emb.test/v1',
      apiKey: 'emb-secret',
      defaultModel: 'text-embedding-3-small',
      transportMode: 'proxy',
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe('https://api.play.test/api/embeddings');

    // 3) 重排端点：AgentOrchestrator.rerankRecalled 保留 direct / proxy
    const makeOrch = (mode: 'direct' | 'proxy') =>
      new AgentOrchestrator({
        saveId: 'save-1',
        pipeline: { stages: [], timeout: 1000, retryOnFail: false },
        context: {} as never,
        agentConfigs: [],
        endpoints: [],
        memoryRetrieval: {
          mode: 'embedding',
          candidateCount: 10,
          resultCount: 5,
          rerankerEndpoint: {
            id: `rr-${mode}`,
            name: 'Reranker',
            provider: 'reranker',
            kind: 'reranker',
            protocol: 'openai-rerank',
            baseUrl: `https://${mode}-rr.test/v1`,
            apiKey: 'rr-secret',
            defaultModel: 'bge-reranker',
            models: ['bge-reranker'],
            timeout: 30_000,
            transportMode: mode,
          },
        },
      });
    const docs = [
      { id: '1', text: 'doc 1' },
      { id: '2', text: 'doc 2' },
    ];

    fetchMock.mockClear();
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    const directRerankOut = await (
      makeOrch('direct') as unknown as {
        rerankRecalled: (
          items: typeof docs,
          docOf: (x: (typeof docs)[0]) => string,
          q: string,
          topK: number,
        ) => Promise<{ rerankFallback?: string }>;
      }
    ).rerankRecalled(docs, (d) => d.text, 'query', 1);
    expect(directRerankOut.rerankFallback).toBeDefined();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe('https://direct-rr.test/v1/rerank');

    fetchMock.mockClear();
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ results: [{ index: 1, relevance_score: 0.99 }] })),
    );
    const proxyRerankOut = await (
      makeOrch('proxy') as unknown as {
        rerankRecalled: (
          items: typeof docs,
          docOf: (x: (typeof docs)[0]) => string,
          q: string,
          topK: number,
        ) => Promise<{ selected: typeof docs; rerankFallback?: string }>;
      }
    ).rerankRecalled(docs, (d) => d.text, 'query', 1);
    expect(proxyRerankOut.rerankFallback).toBeUndefined();
    expect(proxyRerankOut.selected[0]?.id).toBe('2');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe('https://api.play.test/api/rerank');
  });

  it('受控代理标准错误码、SPA HTML 兜底拦截与上游错误体凭据脱敏', async () => {
    expect(formatControlledProxyError(401, 'INVALID_TOKEN')).toContain('HTTP 401');
    expect(formatControlledProxyError(403, 'USER_BLOCKED')).toContain('HTTP 403');
    expect(formatControlledProxyError(403, 'MISSING_REQUIRED_ROLE')).toContain('HTTP 403');
    expect(formatControlledProxyError(403, 'NOT_IN_GUILD')).toContain('HTTP 403');
    expect(formatControlledProxyError(403, 'ACCESS_DENIED')).toContain('HTTP 403');
    expect(formatControlledProxyError(413, 'REQUEST_TOO_LARGE')).toContain('HTTP 413');
    expect(formatControlledProxyError(429, 'CONCURRENCY_LIMITED', 12)).toContain('12 秒');
    expect(formatControlledProxyError(503, 'AUTH_UPSTREAM_UNAVAILABLE')).toContain('HTTP 503');
    expect(formatControlledProxyError(502, 'AUTH_INVALID_RESPONSE')).toContain('HTTP 502');

    const htmlRes = () =>
      new Response('<!doctype html><html><body>SPA</body></html>', {
        status: 200,
        headers: { 'Content-Type': 'text/html; charset=utf-8' },
      });
    const fetchMock = vi.spyOn(globalThis, 'fetch');

    // testConnection 遇到 200 text/html 绝不误报成功
    fetchMock.mockResolvedValueOnce(htmlRes());
    const conn = await testConnection({
      baseUrl: 'https://api.provider.test/v1',
      apiKey: 'sk-123',
    });
    expect(conn.ok).toBe(false);
    expect(conn.error).toBe(SPA_HTML_RESPONSE_ERROR);

    // testConnection 非 2xx 错误体必须脱敏
    fetchMock.mockResolvedValueOnce(
      new Response('invalid key sk-leaked-secret-abcdef123456', { status: 401 }),
    );
    const failedConn = await testConnection({
      baseUrl: 'https://api.provider.test/v1',
      apiKey: 'sk-leaked-secret-abcdef123456',
    });
    expect(failedConn.ok).toBe(false);
    expect(failedConn.errorBody).not.toContain('sk-leaked-secret-abcdef123456');

    // fetchModels / fetchLlmModels / requestEmbedding / requestRerank 均拒绝 200 text/html
    fetchMock.mockResolvedValueOnce(htmlRes()).mockResolvedValueOnce(htmlRes());
    const models = await fetchModels({ baseUrl: 'https://api.provider.test/v1', apiKey: 'k' });
    expect(models.source).toBe('fallback');
    expect(models.error).toBe(SPA_HTML_RESPONSE_ERROR);

    fetchMock.mockResolvedValueOnce(htmlRes());
    await expect(fetchLlmModels(llmEndpoint())).rejects.toThrow(SPA_HTML_RESPONSE_ERROR);

    fetchMock.mockResolvedValueOnce(htmlRes());
    await expect(requestEmbedding(embeddingSource(), 'hi')).rejects.toThrow(
      SPA_HTML_RESPONSE_ERROR,
    );

    fetchMock.mockResolvedValueOnce(htmlRes());
    await expect(requestRerank(rerankerSource(), 'q', ['doc'])).rejects.toThrow(
      SPA_HTML_RESPONSE_ERROR,
    );

    // Embedding / Reranker 错误体脱敏
    fetchMock.mockResolvedValueOnce(
      new Response('bad key Bearer sk-emb-leak-secret-987654', { status: 401 }),
    );
    await expect(requestEmbedding(embeddingSource(), 'hi')).rejects.not.toThrow(
      /sk-emb-leak-secret-987654/,
    );
  });
});
