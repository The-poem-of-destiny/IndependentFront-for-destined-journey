import { afterEach, describe, expect, it } from 'vitest';
import { zipSync } from 'fflate';
import {
  configureBffRuntime,
  POEM_AUTH_HEADER,
  resetBffRuntimeConfig,
  setBffAuthHeaderProvider,
} from '../../../src/core/api/bff-base';
import { clearTransportFallbackCache } from '../../../src/core/api/direct-transport';
import {
  generateComfyImage,
  generateNaiImage,
  setImageFetch,
  type ImageFetchInit,
  type ImageResponseLike,
} from '../../../src/ui/lib/image-client';
import type { NaiRequestBody } from '../../../src/core/image/providers/novelai';

const SAMPLE_PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
const SAMPLE_ZIP = zipSync({ 'image_0.png': SAMPLE_PNG });
const SAMPLE_BODY = {
  model: 'nai-diffusion-4-5-full',
  action: 'generate',
  input: 'hero',
} as unknown as NaiRequestBody;

function makeResponse(opts: {
  ok?: boolean;
  status?: number;
  contentType?: string;
  bodyBytes?: Uint8Array;
  bodyJson?: unknown;
}): ImageResponseLike {
  const headers = new Headers(opts.contentType ? { 'content-type': opts.contentType } : {});
  const text = opts.bodyJson !== undefined ? JSON.stringify(opts.bodyJson) : '';
  return {
    ok: opts.ok ?? true,
    status: opts.status ?? 200,
    headers,
    arrayBuffer: async () => {
      const bytes = opts.bodyBytes ?? new Uint8Array();
      return bytes.buffer.slice(
        bytes.byteOffset,
        bytes.byteOffset + bytes.byteLength,
      ) as ArrayBuffer;
    },
    text: async () => text,
  };
}

afterEach(() => {
  setImageFetch(undefined);
  resetBffRuntimeConfig();
  clearTransportFallbackCache();
});

describe('image-client 双通道与默认隐藏转发门控', () => {
  it('公网默认关闭转发态：NAI 直连失败直接返回无转发提示，绝不请求 /api/image/generate', async () => {
    configureBffRuntime({
      baseUrl: 'https://api.play.test',
      isWebDeploy: true,
      defaultTransportMode: 'direct',
      proxyFallbackEnabled: false,
      showTransportModeUi: false,
    });
    const calls: Array<{ url: string; init?: ImageFetchInit }> = [];
    setImageFetch(async (url, init) => {
      calls.push({ url, init });
      throw new TypeError('Failed to fetch');
    });

    const result = await generateNaiImage({ token: 'nai-secret', body: SAMPLE_BODY });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.kind).toBe('network');
      expect(result.message).toContain('未开放服务端转发');
    }
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe('https://image.novelai.net/ai/generate-image');
  });

  it('公网默认关闭转发态：ComfyUI 全链直连本机，不触达 /api/image/comfy/*', async () => {
    configureBffRuntime({
      baseUrl: 'https://api.play.test',
      isWebDeploy: true,
      defaultTransportMode: 'direct',
      proxyFallbackEnabled: false,
      showTransportModeUi: false,
    });
    const calls: string[] = [];
    setImageFetch(async (url) => {
      calls.push(url);
      if (url === 'http://127.0.0.1:8188/prompt') {
        return makeResponse({ bodyJson: { prompt_id: 'pid-1' } });
      }
      if (url === 'http://127.0.0.1:8188/history/pid-1') {
        return makeResponse({
          bodyJson: {
            'pid-1': {
              status: { status_str: 'success', completed: true },
              outputs: {
                '9': { images: [{ filename: 'out.png', subfolder: '', type: 'output' }] },
              },
            },
          },
        });
      }
      if (url.startsWith('http://127.0.0.1:8188/view?')) {
        return makeResponse({ contentType: 'image/png', bodyBytes: SAMPLE_PNG });
      }
      throw new Error(`unexpected url: ${url}`);
    });

    const result = await generateComfyImage({
      baseUrl: 'http://127.0.0.1:8188',
      values: {
        positive: 'castle',
        negative: '',
        width: 512,
        height: 512,
        steps: 20,
        scale: 5,
        seed: 42,
        characters: [],
      },
      pollIntervalMs: 0,
    });
    expect(result.ok).toBe(true);
    expect(calls).toEqual([
      'http://127.0.0.1:8188/prompt',
      'http://127.0.0.1:8188/history/pid-1',
      'http://127.0.0.1:8188/view?filename=out.png&subfolder=&type=output',
    ]);
  });

  it('公网显式开启兜底转发态：NAI 官方域自动走跨子域代理并携带 X-Poem-Auth', async () => {
    configureBffRuntime({
      baseUrl: 'https://api.play.test',
      isWebDeploy: true,
      defaultTransportMode: 'auto',
      proxyFallbackEnabled: true,
      showTransportModeUi: true,
    });
    setBffAuthHeaderProvider(() => 'dps1.user.token');

    const calls: Array<{ url: string; init?: ImageFetchInit }> = [];
    setImageFetch(async (url, init) => {
      calls.push({ url, init });
      return makeResponse({ contentType: 'application/x-zip-compressed', bodyBytes: SAMPLE_ZIP });
    });

    const result = await generateNaiImage({ token: 'nai-secret', body: SAMPLE_BODY });
    expect(result.ok).toBe(true);
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe('https://api.play.test/api/image/generate');
    expect(calls[0].init?.headers).toMatchObject({
      [POEM_AUTH_HEADER]: 'Bearer dps1.user.token',
      Authorization: 'Bearer nai-secret',
      'X-Target-Base-URL': 'https://image.novelai.net',
    });
  });
});
