import { describe, it, expect, vi, afterEach } from 'vitest';
import { newPortraitDraft } from '@ui/lib/portrait-draft';
import { assistPortrait, decodePortrait, generateNaiPortrait } from '@ui/lib/portrait-generation';
import { generateNaiImage } from '@ui/lib/image-client';
import { useSettingsStore } from '@ui/stores/settings-store';
import { createPinia, setActivePinia } from 'pinia';
import { createTurnTransport } from '@engine/turn/transport';

vi.mock('@ui/lib/image-client', () => ({ generateNaiImage: vi.fn() }));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('开档主角立绘', () => {
  it('NovelAI 初始标签为空，各档和自定义提示词独立，OpenAI 预设不带示例角色', () => {
    const draft = newPortraitDraft();
    expect(Object.values(draft.prompts).map((p) => p.prompt)).toEqual(['', '', '']);
    draft.prompts.first.prompt = '自填';
    expect(draft.prompts.custom.prompt).toBe('');
    expect(newPortraitDraft().prompts.first.prompt).toBe('');
    expect(draft.openaiLayouts.first.prompt).toContain('单人对话立绘');
    expect(draft.openaiLayouts.second.prompt).toContain('全身立绘');
    expect(JSON.stringify(draft.openaiLayouts)).not.toContain('测绘师');
    draft.openaiLayouts.first.prompt = '本次构图';
    expect(newPortraitDraft().openaiLayouts.first.prompt).not.toBe('本次构图');
  });

  it('NovelAI 复用现有的单张出图协议，竖构图与负面词独立于场景插画', async () => {
    setActivePinia(createPinia());
    const settings = useSettingsStore().settings;
    const signal = new AbortController().signal;
    vi.mocked(generateNaiImage).mockResolvedValue({
      ok: true,
      images: [new Uint8Array([8, 9])],
      contentType: 'application/zip',
    });
    const result = await generateNaiPortrait(
      settings,
      { name: '插画', apiKey: 'token' },
      '主角',
      '文字',
      signal,
    );
    expect(generateNaiImage).toHaveBeenCalledWith(
      expect.objectContaining({
        token: 'token',
        signal,
        body: expect.objectContaining({
          input: '主角',
          parameters: expect.objectContaining({
            width: 832,
            height: 1216,
            negative_prompt: '文字',
            n_samples: 1,
          }),
        }),
      }),
    );
    expect(result.type).toBe('image/png');
    expect(result.size).toBe(2);
    await expect(
      generateNaiPortrait(settings, { name: '', apiKey: '' }, '主角', '', signal),
    ).rejects.toThrow('NovelAI');
    expect(generateNaiImage).toHaveBeenCalledOnce();
  });

  it('主连接只拟词，不发送图片或触发出图', async () => {
    const transport = vi.fn().mockResolvedValue({ raw: ' blue hair ' });
    const result = await assistPortrait(
      { model: 'main', provider: 'openai-chat', sampling: {}, transport },
      '人类',
      '蓝发',
      'novelai',
      new AbortController().signal,
    );
    expect(result).toBe('blue hair');
    expect(transport.mock.calls[0][0]).toMatchObject({
      model: 'main',
      stream: false,
      messages: [
        { role: 'system', content: expect.stringContaining('NovelAI') },
        { role: 'user', content: '人类\n蓝发' },
      ],
    });
    expect(generateNaiImage).not.toHaveBeenCalled();
  });

  it('兼容网关的 gemini-helium 可在超过 1200 个 token 后返回拟词，截断时不重发', async () => {
    const model = 'gemini-helium';
    const transport = createTurnTransport({
      id: 'main',
      name: '测试',
      provider: 'custom',
      protocol: 'openai-chat',
      defaultModel: model,
      models: [],
      baseUrl: 'https://example.test/v1',
      apiKey: 'test-key',
      timeout: 60000,
    });
    const client = { model, provider: 'openai-chat', sampling: { endpointId: 'main' }, transport };
    const reply = (reason: string) =>
      Response.json({
        choices: [{ message: { role: 'assistant', content: '蓝发旅人' }, finish_reason: reason }],
        usage: { prompt_tokens: 630, completion_tokens: 1550, total_tokens: 2180 },
      });
    const send = vi
      .fn()
      .mockResolvedValueOnce(reply('stop'))
      .mockResolvedValueOnce(reply('max_tokens'));
    vi.stubGlobal('fetch', send);
    const run = () =>
      assistPortrait(client, '旅人', '蓝发', 'character', new AbortController().signal);
    await expect(run()).resolves.toBe('蓝发旅人');
    expect(JSON.parse(send.mock.calls[0][1].body)).toMatchObject({
      model,
      stream: false,
      max_tokens: 8192,
    });
    await expect(run()).rejects.toThrow('主 API 拟词达到输出上限');
    expect(send).toHaveBeenCalledTimes(2);
    expect(generateNaiImage).not.toHaveBeenCalled();
  });

  it('小窗口为输入预留空间，资料超窗时在请求前提示', async () => {
    const transport = vi.fn().mockResolvedValue({ raw: '白发' });
    const client = {
      model: 'main',
      provider: 'openai-chat',
      sampling: {},
      context: 4096,
      transport,
    };
    const run = (profile: string) =>
      assistPortrait(client, profile, '白发', 'novelai', new AbortController().signal);
    await run('主角');
    const request = transport.mock.calls[0][0];
    expect(request.contextLimit).toBe(4096);
    expect(request.sampling.maxTokens).toBeLessThan(4096);
    expect(request.sampling.maxTokens).toBeGreaterThan(1200);
    await expect(run('角色资料'.repeat(2000))).rejects.toThrow('上下文');
    expect(transport).toHaveBeenCalledOnce();
  });

  it('参考图与返回图校验真实格式及可解码性', async () => {
    const close = vi.fn();
    const decode = vi.fn().mockRejectedValueOnce(new Error()).mockResolvedValue({ close });
    vi.stubGlobal('createImageBitmap', decode);
    await expect(decodePortrait(new Blob(['<svg/>'], { type: 'image/png' }))).rejects.toThrow(
      'PNG',
    );
    const jpeg = new Blob([new Uint8Array([255, 216, 255])]);
    await expect(decodePortrait(jpeg)).rejects.toThrow('解码');
    expect((await decodePortrait(jpeg)).type).toBe('image/jpeg');
    expect(close).toHaveBeenCalledOnce();
  });
});
