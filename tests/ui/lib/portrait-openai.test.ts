import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as rpm from '@engine/api/api-rpm-limiter';
import { generateOpenAIPortrait } from '@ui/lib/portrait-openai';

const png =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Zl1sAAAAASUVORK5CYII=';
const request = {
  baseUrl: 'https://api.openai.com/v1/',
  apiKey: 'sk-test-only',
  model: 'gpt-image-1',
  prompt: '角色立绘',
  signal: new AbortController().signal,
};
const send = vi.fn<typeof fetch>();

describe('开档立绘 OpenAI Images 直连', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', send);
    send.mockImplementation(async () => Response.json({ data: [{ b64_json: png }] }));
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    send.mockReset();
  });

  it('按连接排队，发送竖幅 JSON 并解出原始图片字节', async () => {
    const schedule = vi.spyOn(rpm, 'scheduleApiRequest');
    const image = await generateOpenAIPortrait(request);
    expect(schedule).toHaveBeenCalledWith(
      expect.objectContaining({ baseUrl: 'https://api.openai.com/v1', apiKey: request.apiKey }),
      request.signal,
      expect.any(Function),
    );
    expect(image.type).toBe('image/png');
    expect(Buffer.from(await image.arrayBuffer()).toString('base64')).toBe(png);
    const [url, init] = send.mock.calls[0]!;
    expect(url).toBe('https://api.openai.com/v1/images/generations');
    expect(init).toMatchObject({
      method: 'POST',
      credentials: 'omit',
      redirect: 'error',
      referrerPolicy: 'no-referrer',
    });
    const headers = new Headers(init?.headers);
    expect(headers.get('Authorization')).toBe(`Bearer ${request.apiKey}`);
    expect(headers.get('Content-Type')).toBe('application/json');
    expect(JSON.parse(String(init?.body))).toEqual({
      model: request.model,
      prompt: request.prompt,
      size: '1024x1536',
    });
  });

  it('仅官方 GPT Image 2.5 立绘预设请求透明 PNG，测试质量不写入玩家请求', async () => {
    const model = 'gpt-image-2.5-flare';
    for (const options of [
      { ...request, model, transparent: true },
      { ...request, model },
      { ...request, model, transparent: true, baseUrl: 'https://gateway.example/v1' },
      { ...request, model: 'gpt-image-2', transparent: true },
    ])
      await generateOpenAIPortrait(options);
    const [preset, ...others] = send.mock.calls.map(([, init]) => JSON.parse(String(init?.body)));
    expect(preset).toMatchObject({
      background: 'transparent',
      output_format: 'png',
      size: '1024x1536',
    });
    expect(preset).not.toHaveProperty('quality');
    for (const item of others) expect(item).not.toHaveProperty('background');
  });

  it('修图只向指定网关提交单张原图与修改要求，不传本地文件名', async () => {
    const image = new File([Buffer.from(png, 'base64')], 'private.png');
    await generateOpenAIPortrait({
      ...request,
      baseUrl: 'http://127.0.0.1:8080/openai/v1',
      image,
      prompt: '换外套',
    });
    const [url, init] = send.mock.calls[0]!;
    expect(url).toBe('http://127.0.0.1:8080/openai/v1/images/edits');
    expect(new Headers(init?.headers).has('Content-Type')).toBe(false);
    const form = init?.body as FormData;
    expect(form.get('prompt')).toBe('换外套');
    expect(form.get('model')).toBe(request.model);
    const upload = form.get('image') as File;
    expect(upload.name).toBe('portrait.png');
    expect(upload.type).toBe('image/png');
    expect(await upload.arrayBuffer()).toEqual(await image.arrayBuffer());
  });

  it.each([
    { baseUrl: 'https://name:pass@example.test/v1' },
    { baseUrl: 'https://example.test/v1?token=private' },
    { baseUrl: 'http://example.test/v1' },
    { baseUrl: 'file:///api' },
    { apiKey: ' ' },
    { prompt: '' },
    { model: '' },
    { image: new Blob(['<svg/>'], { type: 'image/png' }) },
  ])('无效输入在发送前拦截（%#）', async (bad) => {
    await expect(generateOpenAIPortrait({ ...request, ...bad })).rejects.toThrow();
    expect(send).not.toHaveBeenCalled();
  });

  it.each([
    'not-json',
    JSON.stringify({ data: [{ url: 'https://example.test/private' }] }),
    JSON.stringify({ data: [{ b64_json: '!!' }] }),
    JSON.stringify({ data: [{ b64_json: btoa('<html>') }] }),
  ])('无效响应不渲染、不追踪返回地址（%#）', async (body) => {
    send.mockResolvedValueOnce(new Response(body));
    await expect(generateOpenAIPortrait(request)).rejects.toThrow('b64_json');
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('请求失败只显示本地提示，不回显上游正文或网络异常，也不重发', async () => {
    send
      .mockResolvedValueOnce(new Response(request.apiKey, { status: 401 }))
      .mockRejectedValueOnce(new Error(request.apiKey));
    await expect(generateOpenAIPortrait(request)).rejects.toThrow('HTTP 401');
    expect(send).toHaveBeenCalledTimes(1);
    await expect(generateOpenAIPortrait(request)).rejects.toThrow('CORS');
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('已取消的请求不发；等待上游时取消会中断实际请求', async () => {
    const controller = new AbortController();
    send.mockImplementationOnce(async (_url, init) => {
      controller.abort();
      init?.signal?.throwIfAborted();
      throw new Error('没有取消');
    });
    const options = { ...request, signal: controller.signal };
    await expect(generateOpenAIPortrait(options)).rejects.toMatchObject({ name: 'AbortError' });
    expect(send.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
    await expect(generateOpenAIPortrait(options)).rejects.toMatchObject({ name: 'AbortError' });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('超时后主动中止，不自动重试', async () => {
    vi.useFakeTimers();
    send.mockImplementationOnce(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
        }),
    );
    const result = expect(generateOpenAIPortrait(request)).rejects.toThrow('超时');
    await vi.advanceTimersByTimeAsync(240_000);
    await result;
    expect(send).toHaveBeenCalledTimes(1);
  });
});
