import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTurnTransport, type TurnRequest } from '../../../src/core/turn/transport';
import type { ApiEndpoint } from '../../../src/core/types/types';

const endpoint: ApiEndpoint = {
  id: 'a',
  name: '测试',
  provider: 'custom',
  defaultModel: 'test',
  models: [],
  baseUrl: 'https://example.test/v1',
  apiKey: 'private-token',
  timeout: 60000,
};
const request: TurnRequest = {
  model: 'test',
  provider: 'openai-chat',
  messages: [{ role: 'user', content: '测试输入' }],
  sampling: { endpointId: 'a', topP: 0.6, maxTokens: 128, secret: 'private-token' },
};
const send = createTurnTransport(endpoint);
const frame = (data: unknown) => 'data: ' + JSON.stringify(data) + '\r\n\r\n';
const text = (content: string, reason?: string) =>
  frame({ choices: [{ delta: { content }, finish_reason: reason }] });
const end = 'data: [DONE]\n\n';
const signal = () => new AbortController().signal;
function fakeResponse(body: BodyInit, status = 200) {
  const fetch = vi.fn().mockResolvedValue(new Response(body, { status }));
  vi.stubGlobal('fetch', fetch);
  return fetch;
}
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('单次主生成', () => {
  it('Gemini 相同消息切换流式与整段会改变摘要，旧流式请求仍能重抽', async () => {
    const transport = createTurnTransport({ ...endpoint, protocol: 'gemini' });
    const req = { ...request, provider: 'gemini' };
    const old = await transport.plan!(req);
    expect(await transport.plan!({ ...req, stream: true })).toEqual(old);
    expect((await transport.plan!({ ...req, stream: false })).fingerprint).not.toBe(
      old.fingerprint,
    );
  });
  it('整段 JSON 回复与流式共用完成条件，不把思考或渠道参数写入日志', async () => {
    const fetch = fakeResponse(
      JSON.stringify({
        choices: [
          {
            message: { role: 'assistant', content: '答复', reasoning_content: '思考' },
            finish_reason: 'stop',
          },
        ],
        usage: {
          prompt_tokens: 20,
          completion_tokens: 2,
          prompt_tokens_details: { cached_tokens: 7 },
        },
      }),
    );
    const emit = vi.fn();
    const result = await send(
      {
        ...request,
        stream: false,
        cache: { policy: 'openai', key: 'turn-v1-demo', prefixMessages: 0 },
      },
      signal(),
      emit,
    );
    const body = JSON.parse(fetch.mock.calls[0][1].body);
    expect(body).toMatchObject({ stream: false, prompt_cache_key: 'turn-v1-demo' });
    expect(body.messages[0]).not.toHaveProperty('prompt_cache_breakpoint');
    expect(result).toMatchObject({
      raw: '答复',
      metrics: {
        mainRequests: 1,
        backgroundRequests: 0,
        usage: { cacheReadTokens: 7, cacheMissTokens: 13 },
      },
    });
    expect(JSON.stringify(result)).not.toContain('思考');
    expect(emit).not.toHaveBeenCalled();
    expect(fetch).toHaveBeenCalledOnce();
  });
  it('Claude 的首块折叠进动态世界书后不标记缓存断点', async () => {
    const fetch = fakeResponse(
      JSON.stringify({
        type: 'message',
        role: 'assistant',
        content: [{ type: 'text', text: '答复' }],
        stop_reason: 'end_turn',
        usage: { input_tokens: 12, output_tokens: 2 },
      }),
    );
    const transport = createTurnTransport({ ...endpoint, protocol: 'anthropic-messages' });
    await transport(
      {
        ...request,
        provider: 'anthropic-messages',
        stream: false,
        messages: [
          { role: 'system', content: '预设头部' },
          { role: 'system', content: '本轮世界书' },
          ...request.messages,
        ],
        cache: { policy: 'anthropic', key: 'test', prefixMessages: 1 },
      },
      signal(),
      vi.fn(),
    );
    const body = JSON.parse(fetch.mock.calls[0][1].body);
    expect(body.system).toBe('预设头部\n\n本轮世界书');
    expect(JSON.stringify(body)).not.toContain('cache_control');
  });
  it('整段回复截断时不自动重发，显式策略不匹配时不发送', async () => {
    const fetch = fakeResponse(
      JSON.stringify({
        choices: [{ message: { role: 'assistant', content: '未完成' }, finish_reason: 'length' }],
      }),
    );
    await expect(
      send(
        {
          ...request,
          stream: false,
          cache: { policy: 'anthropic', key: 'demo', prefixMessages: 0 },
        },
        signal(),
        vi.fn(),
      ),
    ).rejects.toThrow('缓存策略与连接协议不匹配');
    expect(fetch).not.toHaveBeenCalled();
    const keepIncomplete = vi.fn();
    await expect(send({ ...request, stream: false }, signal(), keepIncomplete)).rejects.toThrow(
      '截断',
    );
    expect(keepIncomplete).toHaveBeenCalledWith('未完成');
    expect(fetch).toHaveBeenCalledOnce();
  });
  it('按字节拆开中文，过滤思考增量，结束帧之后仍读取用量', async () => {
    const bytes = new TextEncoder().encode(
      ': ping\n\n' +
        frame({ choices: [{ delta: { reasoning_content: '不显示' } }] }) +
        text('甲') +
        text('乙', 'stop') +
        frame({
          usage: {
            prompt_tokens: 20,
            completion_tokens: 2,
            prompt_tokens_details: { cached_tokens: 10 },
          },
        }) +
        end,
    );
    const fetch = fakeResponse(
      new ReadableStream({
        start(controller) {
          for (const byte of bytes) controller.enqueue(Uint8Array.of(byte));
          controller.close();
        },
      }),
    );
    const onDelta = vi.fn();
    const result = await send(request, signal(), onDelta);
    expect(onDelta.mock.calls).toEqual([['甲'], ['乙']]);
    expect(result).toMatchObject({
      raw: '甲乙',
      metrics: {
        mainRequests: 1,
        backgroundRequests: 0,
        firstTokenMs: expect.any(Number),
        durationMs: expect.any(Number),
        usage: { inputTokens: 20, outputTokens: 2, cacheReadTokens: 10 },
        finishReason: 'stop',
        sampling: { topP: 0.6, maxTokens: 128 },
      },
    });
    expect(JSON.stringify(result)).not.toMatch(/private-token|不显示|example\.test/u);
    expect(fetch).toHaveBeenCalledTimes(1);
    const [url, init] = fetch.mock.calls[0];
    expect(url).toBe('/api/llm/openai-chat/generate');
    expect(JSON.parse(init.body)).toMatchObject({
      stream: true,
      top_p: 0.6,
      max_tokens: 128,
      messages: request.messages,
    });
    expect(init.body).not.toContain('private-token');
  });

  it.each([
    ['仅有空白', text('  ', 'stop') + end, /空正文/u],
    ['断流', text('半句'), /断流/u],
    ['截断', text('半句', 'length') + end, /截断/u],
    ['过滤', text('半句', 'content_filter') + end, /未正常结束/u],
    ['损坏', text('甲') + 'data: private-token\n\n' + text('乙', 'stop') + end, /响应流损坏/u],
    ['上游错误', text('甲') + frame({ error: { message: 'private-token' } }) + end, /返回错误/u],
  ] as const)('%s 时不重试、不提交部分结果', async (_, body, expected) => {
    const fetch = fakeResponse(body);
    const attempt = send(request, signal(), vi.fn());
    await expect(attempt).rejects.toThrow(expected);
    await expect(attempt).rejects.not.toThrow(/private-token/u);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('限速错误只返回状态码，不透传响应体', async () => {
    const fetch = fakeResponse('private-token', 429);
    await expect(send(request, signal(), vi.fn())).rejects.toThrow('模型请求失败（HTTP 429）');
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('发送前取消不会联网，流中取消会丢弃同块后续增量', async () => {
    const fetch = fakeResponse(text('甲') + text('乙', 'stop') + end);
    const before = new AbortController();
    before.abort();
    await expect(send(request, before.signal, vi.fn())).rejects.toMatchObject({
      name: 'AbortError',
    });
    expect(fetch).not.toHaveBeenCalled();
    const during = new AbortController();
    const preview = vi.fn(() => during.abort());
    await expect(send(request, during.signal, preview)).rejects.toMatchObject({
      name: 'AbortError',
    });
    expect(preview.mock.calls).toHaveLength(1);
    expect(fetch.mock.calls[0][1].signal.aborted).toBe(true);
  });

  it('结束帧后立即返回，给 HTTP 正常收尾的机会，持续保活的流会回收', async () => {
    vi.useFakeTimers();
    for (const close of [true, false]) {
      const cancel = vi.fn();
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new TextEncoder().encode(text('正文', 'stop') + end));
          if (close) setTimeout(() => controller.close(), 15);
        },
        cancel,
      });
      const fetch = fakeResponse(body);
      expect((await send(request, signal(), vi.fn())).raw).toBe('正文');
      expect(cancel).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(501);
      expect(cancel).toHaveBeenCalledTimes(close ? 0 : 1);
      expect(fetch).toHaveBeenCalledOnce();
      expect(body.locked).toBe(false);
      expect(vi.getTimerCount()).toBe(0);
    }
  });

  it('流中停滞会取消挂起的读取并报超时', async () => {
    vi.useFakeTimers();
    const cancel = vi.fn();
    const fetch = fakeResponse(
      new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode(text('甲')));
        },
        cancel,
      }),
    );
    const preview = vi.fn();
    const attempt = expect(send(request, signal(), preview)).rejects.toThrow(/超时/u);
    await vi.advanceTimersByTimeAsync(endpoint.timeout);
    await attempt;
    expect(preview).toHaveBeenCalledWith('甲');
    expect(cancel).toHaveBeenCalledOnce();
    expect(fetch).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('首字前超时不会重发', async () => {
    vi.useFakeTimers();
    const fetch = vi.fn(
      (_url: string, init: RequestInit) =>
        new Promise((_resolve, reject) => {
          init.signal?.addEventListener('abort', () => reject(new Error('private-token')));
        }),
    );
    vi.stubGlobal('fetch', fetch);
    const attempt = expect(send(request, signal(), vi.fn())).rejects.toThrow(/超时/u);
    await vi.advanceTimersByTimeAsync(endpoint.timeout);
    await attempt;
    expect(fetch).toHaveBeenCalledOnce();
  });

  it('出口安全网过滤 <nsfw> 标签，识别完整受控代理错误码并拒绝 200 HTML SPA 兜底', async () => {
    const fetch = fakeResponse(
      JSON.stringify({
        choices: [{ message: { role: 'assistant', content: '干净正文' }, finish_reason: 'stop' }],
      }),
    );
    await send(
      {
        ...request,
        stream: false,
        messages: [{ role: 'user', content: '前缀<nsfw>露骨密文</nsfw><sfw>正常内容</sfw>' }],
      },
      signal(),
      vi.fn(),
    );
    const sentBody = JSON.parse(fetch.mock.calls[0][1].body);
    expect(sentBody.messages[0].content).toBe('前缀正常内容');
    expect(sentBody.messages[0].content).not.toContain('露骨密文');

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ ok: false, code: 'CONCURRENCY_LIMITED' }), {
          status: 429,
          headers: { 'Content-Type': 'application/json', 'Retry-After': '9' },
        }),
      ),
    );
    await expect(send({ ...request, stream: false }, signal(), vi.fn())).rejects.toThrow(
      '公网代理并发已满，请约 9 秒后重试（HTTP 429）',
    );

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ ok: false, code: 'NOT_IN_GUILD' }), {
          status: 403,
          headers: { 'Content-Type': 'application/json' },
        }),
      ),
    );
    await expect(send({ ...request, stream: false }, signal(), vi.fn())).rejects.toThrow(
      'Discord 社区资格',
    );

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response('<!doctype html><html><body>SPA</body></html>', {
          status: 200,
          headers: { 'Content-Type': 'text/html' },
        }),
      ),
    );
    await expect(send({ ...request, stream: false }, signal(), vi.fn())).rejects.toThrow(
      /HTML 页面/u,
    );
  });

  it('Claude 连接下回传实际发送的 topK 与 reasoningEffort', async () => {
    const fetch = fakeResponse(
      JSON.stringify({
        type: 'message',
        role: 'assistant',
        content: [{ type: 'text', text: '答复' }],
        stop_reason: 'end_turn',
        usage: { input_tokens: 10, output_tokens: 2 },
      }),
    );
    const transport = createTurnTransport({ ...endpoint, protocol: 'anthropic-messages' });
    const res = await transport(
      {
        ...request,
        provider: 'anthropic-messages',
        stream: false,
        sampling: { endpointId: 'a', maxTokens: 128, topK: 32, reasoningEffort: 'high' },
      },
      signal(),
      vi.fn(),
    );
    const body = JSON.parse(fetch.mock.calls[0][1].body);
    expect(body.top_k).toBe(32);
    expect(body.output_config).toEqual({ effort: 'high' });
    expect(res.metrics.sampling).toMatchObject({ topK: 32, reasoningEffort: 'high' });
  });
});
