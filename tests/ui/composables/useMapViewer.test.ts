// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { ref } from 'vue';
import { useMapViewer } from '../../../src/ui/composables/useMapViewer';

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
