/**
 * resolveMapSources — 地图图源从内容供给（D23）
 * @vitest-environment jsdom
 *
 * （jsdom 是给 `openseadragon` 用的：它在**模块加载时**就摸 `window`，node 环境下
 * 光是 import 本文件的被测模块就会炸。被测函数自己是纯的。）
 *
 * 图源以前是两条写死在源码里的 `i.ibb.co` 热链（第三方图床）。现在从注册表的 `branding`
 * 面来，而那一面是 `unknown`：可能没加载、可能是内容包给的任意 JSON。所以这里的重点全在
 * **坏形状不许把整份图源丢掉，也不许放一个半截对象出去**。
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { ref } from 'vue';
import { resolveMapSources, useMapViewer } from '../../../src/ui/composables/useMapViewer';

const osdMockState = vi.hoisted(() => ({
  handlers: new Map<string, Set<(...args: any[]) => void>>(),
  open: vi.fn(),
  close: vi.fn(),
  destroy: vi.fn(),
}));

vi.mock('openseadragon', () => {
  class ImageTileSource {
    url: string;
    constructor(opts: { url: string }) {
      this.url = opts.url;
    }
  }
  const OpenSeadragon: any = vi.fn(() => {
    let destroyed = false;
    return {
      addHandler: (name: string, fn: (...args: any[]) => void) => {
        if (!osdMockState.handlers.has(name)) osdMockState.handlers.set(name, new Set());
        osdMockState.handlers.get(name)!.add(fn);
      },
      removeHandler: (name: string, fn: (...args: any[]) => void) => {
        osdMockState.handlers.get(name)?.delete(fn);
      },
      open: (...args: any[]) => osdMockState.open(...args),
      close: (...args: any[]) => osdMockState.close(...args),
      destroy: () => {
        destroyed = true;
        osdMockState.destroy();
      },
      isDestroyed: () => destroyed,
      forceResize: vi.fn(),
      viewport: { applyConstraints: vi.fn() },
    };
  });
  OpenSeadragon.ImageTileSource = ImageTileSource;
  return { default: OpenSeadragon };
});

vi.mock('@engine/persistence/database', () => ({
  getDatabase: () => ({
    mapBlobs: {
      get: vi.fn(async () => ({ blob: new Blob(['fake-webp']) })),
      put: vi.fn(async () => {}),
    },
  }),
}));

describe('resolveMapSources', () => {
  it('注册表未加载（undefined）→ 空列表', () => {
    expect(resolveMapSources(undefined)).toEqual([]);
  });

  it('没有 mapSources 字段 → 空列表（公开仓默认态）', () => {
    expect(resolveMapSources({ appName: '演示' })).toEqual([]);
  });

  it('mapSources 不是数组 → 空列表，不抛', () => {
    expect(resolveMapSources({ mapSources: 'https://example.invalid/map.webp' })).toEqual([]);
  });

  it('逐项校验：坏项跳过，好项保留（不是一颗老鼠屎坏一锅）', () => {
    const out = resolveMapSources({
      mapSources: [
        { key: 'small', name: '高清地图', url: '/data/content/map-small.webp' },
        null,
        { key: '', name: '没有 key', url: '/x.webp' },
        { key: 'no-url', name: '没有地址' },
        { key: 'large', name: '超清地图', url: '/data/content/map-large.webp' },
      ],
    });
    expect(out).toEqual([
      { key: 'small', name: '高清地图', url: '/data/content/map-small.webp' },
      { key: 'large', name: '超清地图', url: '/data/content/map-large.webp' },
    ]);
  });

  it('缺 name 时回落成 key —— 按钮上不许出现空白文字', () => {
    expect(resolveMapSources({ mapSources: [{ key: 'small', url: '/m.webp' }] })).toEqual([
      { key: 'small', name: 'small', url: '/m.webp' },
    ]);
  });
});

describe('useMapViewer 生命周期与资源清理', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    osdMockState.handlers.clear();
    osdMockState.open.mockReset();
    osdMockState.close.mockReset();
    osdMockState.destroy.mockReset();
  });

  it('重载同 key 释放旧 objectUrl；切到无图源时关闭 viewer 并回收全部 URL；destroy 清理挂起超时', async () => {
    vi.useFakeTimers();
    let urlSeq = 0;
    const createUrl = vi
      .spyOn(URL, 'createObjectURL')
      .mockImplementation(() => `blob:map-${++urlSeq}`);
    const revokeUrl = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    if (typeof globalThis.ResizeObserver === 'undefined') {
      (globalThis as any).ResizeObserver = class {
        observe() {}
        disconnect() {}
      };
    }

    const container = ref<HTMLDivElement | null>(document.createElement('div'));
    const sources = ref([{ key: 'small', name: '地图', url: '/map.webp' }]);
    const viewer = useMapViewer(container, sources);
    viewer.createViewer();

    await viewer.loadSource('small');
    expect(createUrl).toHaveBeenCalledTimes(1);
    expect(osdMockState.handlers.get('open')?.size).toBe(1);

    // 同 key 重载应先 revoke 上一个 blob URL 且移除上一次挂起的 open 监听
    await viewer.loadSource('small');
    expect(revokeUrl).toHaveBeenCalledWith('blob:map-1');
    expect(osdMockState.handlers.get('open')?.size).toBe(1);

    // 锁包后无可用图源：关闭 viewer、回收剩余 URL、置为 error 态
    sources.value = [];
    await viewer.loadSource('');
    expect(osdMockState.close).toHaveBeenCalledTimes(1);
    expect(revokeUrl).toHaveBeenCalledWith('blob:map-2');
    expect(viewer.status.value).toBe('error');

    // 重新打开后立即 destroy：挂起超时定时器被清理，推进 30s 后不触发超时 error
    sources.value = [{ key: 'small', name: '地图', url: '/map.webp' }];
    await viewer.loadSource('small');
    viewer.destroy();
    vi.advanceTimersByTime(35000);
    expect(viewer.errorMessage.value).toBe('');
  });
});
