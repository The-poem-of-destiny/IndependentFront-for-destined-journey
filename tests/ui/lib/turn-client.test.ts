import { reactive } from 'vue';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTurnClient } from '../../../src/ui/lib/turn-client';

const local = {
  id: 'local',
  apiType: 'chat',
  model: 'local-model:4b',
  revision: 3,
  baseUrl: 'http://127.0.0.1:11434/v1',
  apiKey: '',
  defaultParameters: { temperature: 0, maxTokens: 256, unknown: 'secret' },
  headerOverrides: { 'X-Session': 'secret' },
  bodyOverrides: { top_p: 0.9, extra: 'secret' },
  bodyOmitPaths: ['/frequency_penalty'],
};
const remote = { ...local, id: 'remote', apiKey: 'secret', baseUrl: 'https://example.test/v1' };
const messages = [{ role: 'user' as const, content: '测试' }];
afterEach(() => vi.unstubAllGlobals());

describe('新档模型连接', () => {
  it('响应式设置跳过检索源，直接使用 Ollama 兼容端点，记录实际采样且不记录凭据', async () => {
    const pool = reactive([{ kind: 'embedding' }, local, remote]);
    const { transport, ...config } = createTurnClient(pool);
    expect(config).toEqual({
      provider: 'openai-chat',
      model: 'local-model:4b',
      sampling: { endpointId: 'local', endpointRevision: 3, maxTokens: 256, temperature: 0 },
    });
    const fetch = vi
      .fn()
      .mockResolvedValue(
        new Response(
          'data: {"choices":[{"delta":{"content":"正文"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n',
        ),
      );
    vi.stubGlobal('fetch', fetch);
    const result = await transport({ ...config, messages }, new AbortController().signal, vi.fn());
    const [url, init] = fetch.mock.calls[0];
    expect(url).toBe('/api/llm/openai-chat/generate');
    expect(init.headers['X-Target-Base-URL']).toBe(local.baseUrl);
    expect(JSON.parse(init.body)).toMatchObject({ temperature: 0, max_tokens: 256, top_p: 0.9 });
    expect(result.metrics.sampling).toMatchObject({ maxTokens: 256, temperature: 0, topP: 0.9 });
    expect(result.metrics.sampling).not.toHaveProperty('frequencyPenalty');
    expect(JSON.stringify([config, result, createTurnClient(pool, 'remote')])).not.toMatch(
      /secret|https?:|Authorization/iu,
    );
    expect(fetch).toHaveBeenCalledOnce();
  });

  it('无可用对话模型、显式绑定丢失或配置缺失时拒绝回退', () => {
    expect(() => createTurnClient([{ apiType: 'embedding' }])).toThrow(/添加对话/u);
    expect(() => createTurnClient([local], 'missing')).toThrow(/失效/u);
    expect(() => createTurnClient([{ ...local, model: '' }, remote])).toThrow(/补全/u);
    expect(() =>
      createTurnClient([{ ...local, model: 'https://example.test?token=secret' }]),
    ).toThrow(/凭据/u);
  });

  it('同模型换连接或修改源配置后重抽，发送前即拦截', async () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    const { model, provider, sampling } = createTurnClient([local, remote], 'remote');
    const request = { model, provider, sampling, messages };
    for (const endpoint of [local, { ...remote, revision: 4 }, { ...remote, model: 'changed' }]) {
      const { transport } = createTurnClient([endpoint]);
      await expect(transport(request, new AbortController().signal, vi.fn())).rejects.toThrow(
        /重新组装/u,
      );
    }
    expect(fetch).not.toHaveBeenCalled();
  });
});
