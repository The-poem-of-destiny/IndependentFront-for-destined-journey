import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { effectScope } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import { unzipSync } from 'fflate';
import { installRuntimePack } from '@engine/content/pack-runtime';
import { configureBffRuntime, resetBffRuntimeConfig } from '@engine/api/bff-base';
import { mediaForBackup } from '@engine/turn/floor-media';
import { clearAllData, initializeDatabase, saveSceneImage } from '@engine/persistence/database';
import { floorImageZip, stripPngTextMetadata } from '../../../src/ui/lib/floor-image-zip';
import {
  classifyImageHttpStatus,
  generateComfyImage,
  resetImageClient,
  setImageFetch,
  type ImageResponseLike,
} from '../../../src/ui/lib/image-client';
import {
  buildSceneImageSeams,
  type ImageRuntimeSettings,
} from '../../../src/ui/lib/scene-image-seams';
import { useSceneImageStore } from '../../../src/ui/stores/scene-image-store';
import { useSceneImageUrls } from '../../../src/ui/composables/useSceneImageUrls';
import { createAssetUrlCache } from '../../../src/ui/lib/asset-url';
import { useAudioStore } from '../../../src/ui/stores/audio-store';
import type { SceneImageRecord } from '@engine/types/types-image';

function buildPngWithTextChunk(textContent: string): Uint8Array {
  const sig = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const makeChunk = (type: string, data: Uint8Array): Uint8Array => {
    const out = new Uint8Array(12 + data.length);
    const view = new DataView(out.buffer);
    view.setUint32(0, data.length, false);
    for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
    out.set(data, 8);
    // CRC bytes left 0 for structural unit test
    return out;
  };
  const ihdr = makeChunk('IHDR', new Uint8Array(13));
  const text = makeChunk('tEXt', new TextEncoder().encode(`Comment\0${textContent}`));
  const itxt = makeChunk('iTXt', new TextEncoder().encode(`Description\0\0\0\0\0${textContent}`));
  const idat = makeChunk('IDAT', new Uint8Array([1, 2, 3, 4]));
  const iend = makeChunk('IEND', new Uint8Array(0));
  const total = sig.length + ihdr.length + text.length + itxt.length + idat.length + iend.length;
  const out = new Uint8Array(total);
  let pos = 0;
  for (const p of [sig, ihdr, text, itxt, idat, iend]) {
    out.set(p, pos);
    pos += p.length;
  }
  return out;
}

function makeSceneRecord(over: Partial<SceneImageRecord> = {}): SceneImageRecord {
  return {
    id: 'img-1',
    saveId: 'save-1',
    messageId: 'floor-1',
    anchorKind: 'marker',
    occurrence: 0,
    take: 0,
    turn: 1,
    status: 'done',
    source: 'manual',
    title: '月下庭院',
    description: 'desc',
    intent: 'intent',
    scenePrompt: 'moonlit garden',
    sceneNegative: 'blurry',
    characters: [],
    rating: 'general',
    positive: 'moonlit garden, OFFICIAL_PROTECTED_QUALITY_SUFFIX',
    negative: 'blurry, OFFICIAL_PROTECTED_BASE_NEGATIVE',
    model: 'nai-diffusion-4-5-full',
    params: {},
    mime: 'image/png',
    createdAt: 1000,
    ...over,
  };
}

beforeEach(async () => {
  try {
    await clearAllData();
  } catch {
    /* first run */
  }
  await initializeDatabase();
  setActivePinia(createPinia());
  installRuntimePack(undefined, false);
  resetBffRuntimeConfig();
  resetImageClient();
});

afterEach(() => {
  installRuntimePack(undefined, false);
  resetBffRuntimeConfig();
  resetImageClient();
  vi.restoreAllMocks();
});

describe('PNG 元数据剥离与受保护方言脱敏（#59 #6）', () => {
  it('stripPngTextMetadata 仅移除 tEXt/iTXt/zTXt 块并保持其余 PNG 块完整', () => {
    const raw = buildPngWithTextChunk('SECRET_DIALECT_PROMPT');
    const rawText = new TextDecoder().decode(raw);
    expect(rawText).toContain('SECRET_DIALECT_PROMPT');

    const cleaned = stripPngTextMetadata(raw);
    const cleanedText = new TextDecoder().decode(cleaned);
    expect(cleanedText).not.toContain('SECRET_DIALECT_PROMPT');
    expect(cleanedText).toContain('IHDR');
    expect(cleanedText).toContain('IDAT');
    expect(cleanedText).toContain('IEND');
    expect(cleaned.length).toBeLessThan(raw.length);
  });

  it('floorImageZip 在受保护内容包态剥离 manifest positive/negative 与 PNG 文本块', async () => {
    installRuntimePack({ packId: 'p', packVersion: '1', name: 'P' } as any, true);
    const rawPng = buildPngWithTextChunk('OFFICIAL_DIALECT_SECRET');
    const blob = new Blob([rawPng.slice().buffer as ArrayBuffer], { type: 'image/png' });
    await saveSceneImage(makeSceneRecord({ bytes: blob.size }), blob);

    const zipBlob = await floorImageZip('save-1');
    const files = unzipSync(new Uint8Array(await zipBlob.arrayBuffer()));
    const manifest = JSON.parse(new TextDecoder().decode(files['manifest.json']!)) as Array<
      Record<string, unknown>
    >;
    expect(manifest).toHaveLength(1);
    expect(manifest[0]!.positive).toBeUndefined();
    expect(manifest[0]!.negative).toBeUndefined();
    expect(manifest[0]!.scenePrompt).toBe('moonlit garden');

    const imgEntryName = Object.keys(files).find((k) => k.endsWith('.png'))!;
    expect(new TextDecoder().decode(files[imgEntryName]!)).not.toContain('OFFICIAL_DIALECT_SECRET');
  });

  it('mediaForBackup 在受保护内容包态剥离 sceneImages.positive 与 negative', () => {
    installRuntimePack({ packId: 'p', packVersion: '1', name: 'P' } as any, true);
    const backed = mediaForBackup({
      sceneImages: [makeSceneRecord()],
      characterAppearances: [],
    });
    expect(backed?.sceneImages[0]?.positive).toBe('');
    expect(backed?.sceneImages[0]?.negative).toBe('');
    expect(backed?.sceneImages[0]?.scenePrompt).toBe('moonlit garden');
    expect(backed?.sceneImages[0]?.blobDropped).toBe(true);
  });
});

describe('image-client 受控代理错误码与 SPA 200 HTML 防护（W2-P1-3）', () => {
  it('识别受控代理 401/403/429 错误码并附带 Retry-After', () => {
    const auth = classifyImageHttpStatus(
      401,
      undefined,
      JSON.stringify({ code: 'SESSION_EXPIRED', message: 'expired' }),
    );
    expect(auth.kind).toBe('auth');
    expect(auth.message).toContain('会话已过期');
    expect(auth.message).not.toContain('NovelAI 令牌');

    const rate = classifyImageHttpStatus(
      429,
      undefined,
      JSON.stringify({ code: 'RATE_LIMITED' }),
      '45',
    );
    expect(rate.kind).toBe('rate-limit');
    expect(rate.message).toContain('45 秒');

    const disabled = classifyImageHttpStatus(
      403,
      undefined,
      JSON.stringify({ code: 'PROXY_DISABLED' }),
    );
    expect(disabled.kind).toBe('bad-request');
    expect(disabled.message).toContain('未开启服务端转发');
  });

  it('ComfyUI /view 返回 200 text/html（SPA 回退）时明确拒绝，不伪装成 PNG', async () => {
    const html = new TextEncoder().encode('<!doctype html><html><body>SPA</body></html>');
    const jsonRes = (body: unknown): ImageResponseLike => ({
      ok: true,
      status: 200,
      headers: { get: () => 'application/json' },
      arrayBuffer: async () => new ArrayBuffer(0),
      text: async () => JSON.stringify(body),
    });
    setImageFetch(async (url) => {
      if (url.includes('/prompt')) return jsonRes({ prompt_id: 'p1' });
      if (url.includes('/history')) {
        return jsonRes({
          p1: {
            status: { status_str: 'success', completed: true, messages: [] },
            outputs: { '9': { images: [{ filename: 'a.png', subfolder: '', type: 'output' }] } },
          },
        });
      }
      return {
        ok: true,
        status: 200,
        headers: {
          get: (k) => (k.toLowerCase() === 'content-type' ? 'text/html; charset=utf-8' : null),
        },
        arrayBuffer: async () => html.slice().buffer as ArrayBuffer,
        text: async () => 'html',
      };
    });

    const res = await generateComfyImage({
      values: {
        positive: 'a',
        negative: '',
        width: 512,
        height: 512,
        steps: 10,
        scale: 5,
        seed: 1,
        characters: [],
      },
      pollIntervalMs: 1,
    });
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.kind).toBe('bad-response');
      expect(res.message).toContain('网页或非图像');
    }
  });

  it('scene-image-seams 拒绝将 200 text/html 伪装为 image/png', async () => {
    const html = new TextEncoder().encode('<html>error</html>');
    const settings: ImageRuntimeSettings = {
      apiPool: [],
      imageExtraNegative: '',
      imageMaxRating: 'general',
      nsfwContent: false,
      imageWidth: 832,
      imageHeight: 1216,
      imageSteps: 23,
      imageScale: 5,
      imageProvider: 'comfyui',
      imageDialectId: 'danbooru-anime',
      imageDialectOverrides: {},
      imageNovelai: {
        endpointId: null,
        model: 'nai-diffusion-4-5-full',
        sampler: 'k_euler_ancestral',
        noiseSchedule: 'karras',
        ucPreset: 0,
        tier: 'unset',
        maxPerMessage: 2,
        maxPerHour: 12,
      },
      imageComfy: {
        baseUrl: 'http://127.0.0.1:8188',
        workflowJson: '',
        timeoutMs: 600_000,
        pollIntervalMs: 1_500,
      },
    };
    const seams = buildSceneImageSeams({
      settings: () => settings,
      presets: () => [],
      world: () => ({ gameTime: undefined, weather: undefined }),
      runPromptAgent: async () => ({
        scenePrompt: 'forest',
        sceneNegative: '',
        desc: '',
        appearances: [],
      }),
      sendComfy: async () => ({ ok: true, images: [html], contentType: 'text/html' }),
    });

    const sent = await seams.send!(
      {
        record: makeSceneRecord({ provider: 'comfyui' }),
        scenePrompt: 'forest',
        sceneNegative: '',
      },
      new AbortController().signal,
    );
    expect(sent.ok).toBe(false);
    if (!sent.ok) expect(sent.kind).toBe('bad-response');
  });
});

describe('scene-image-store 公网无代理 NovelAI 前置拦截（W2-P2-2）与 useSceneImageUrls 重试（W2-P2-7）', () => {
  it('公网关闭受控代理且选择 novelai 时，在跑 LLM 侧链之前直接失败', async () => {
    configureBffRuntime({ isWebDeploy: true, proxyFallbackEnabled: false });
    const runPromptAgent = vi.fn();
    const send = vi.fn();
    const store = useSceneImageStore();
    await store.load('save-web');
    store.setSeams({
      runtimeInfo: () => ({ provider: 'novelai', dialectId: 'danbooru-anime' }),
      runPromptAgent,
      send,
    });

    const res = await store.generate({
      saveId: 'save-web',
      messageId: 'm1',
      turn: 1,
      anchorKind: 'marker',
      occurrence: 0,
      source: 'manual',
      intent: '月下森林',
      title: '森林',
      characters: [],
      rating: 'general',
    });
    expect(res.ok).toBe(true);
    await store.whenIdle();

    expect(runPromptAgent).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
    expect(store.records[0]?.status).toBe('failed');
    expect(store.records[0]?.error).toContain('服务端转发');
  });

  it('useSceneImageUrls 在首次 blobOf 为 undefined 后允许后续重试装载', async () => {
    let blob: Blob | undefined = undefined;
    const source = { blobOf: vi.fn(async (_id: string) => blob) };
    const cache = createAssetUrlCache({
      loadBlob: (id) => source.blobOf(id),
      createObjectURL: () => 'blob:ready',
      revokeObjectURL: () => {},
    });
    const scope = effectScope();
    const urls = scope.run(() => useSceneImageUrls({ source, cache }))!;

    urls.load('img-x');
    await new Promise((r) => setTimeout(r, 10));
    expect(urls.urlFor('img-x')).toBeNull();

    blob = new Blob(['ok'], { type: 'image/png' });
    urls.load('img-x');
    await new Promise((r) => setTimeout(r, 10));
    expect(urls.urlFor('img-x')).toBe('blob:ready');
    scope.stop();
  });

  it('audio-store 在 /audio/manifest.json 返回 200 text/html 时优雅回退不抛错', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response('<!doctype html><html></html>', {
        status: 200,
        headers: { 'content-type': 'text/html; charset=utf-8' },
      }),
    );
    const audio = useAudioStore();
    await audio.init();
    expect(audio.builtinTracks).toEqual([]);
  });
});
