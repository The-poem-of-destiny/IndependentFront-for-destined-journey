import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildMapIndex } from '@engine/map/map-index';
import { coerceMapPack } from '@engine/map/map-pack';
import { decodeProvinceIds } from '../../../src/ui/lib/map-political';
import { loadProvinceRaster } from '../../../src/ui/lib/map-provinces-raster';
import { loadWanxiangCenters } from '../../../src/ui/lib/wanxiang-centers';
import { provincesRasterUrl } from '../../../src/ui/stores/content-store';

vi.mock('../../../src/ui/lib/map-provinces-raster', () => ({ loadProvinceRaster: vi.fn() }));

function makeIndex(w: number, h: number, ...centroids: [number, number][]) {
  return buildMapIndex(
    coerceMapPack({
      contentHash: '测试/甲',
      resolution: { w, h },
      tiles: centroids.map((centroid, i) => ({
        id: i + 1,
        name: '地块' + (i + 1),
        color: [i + 1, 8, 9],
        centroid,
      })),
    }),
  );
}

// 只替换取图，颜色查找、解码和包围盒计算均使用正式实现。
function raster(...rows: string[]) {
  const data = [...rows.join('')].flatMap((n) =>
    n === '.' ? [0, 0, 0, 255] : [Number(n), 8, 9, 255],
  );
  vi.mocked(loadProvinceRaster).mockImplementation(async (_url, lookup) => ({
    ok: true,
    raster: decodeProvinceIds({ width: rows[0].length, height: rows.length, data }, lookup),
  }));
}

afterEach(() => {
  vi.resetAllMocks();
});

describe('「动态」主题地图定位', () => {
  it('保留在地块内的原形心，按栅格尺寸复核，只收录图上存在的地块', async () => {
    const index = makeIndex(6, 4, [1.8, 1], [3, 3], [5, 3]);
    raster('12.', '.29');
    const { signal } = new AbortController();
    const centers = await loadWanxiangCenters(index, signal);
    expect(loadProvinceRaster).toHaveBeenCalledWith(
      provincesRasterUrl(index.pack.contentHash),
      expect.anything(),
      signal,
    );
    expect(centers).toEqual(
      new Map([
        [1, { x: 0.3, y: 0.25 }],
        [2, { x: 0.5, y: 0.75 }],
      ]),
    );
  });

  it('形心落在两岛之间时，选择留有两圈内边距且距离更近的一侧', async () => {
    const index = makeIndex(11, 5, [5.8, 2.5]);
    raster(...Array(5).fill('11111.11111'));
    const centers = await loadWanxiangCenters(index, new AbortController().signal);
    expect(centers.get(1)).toEqual({ x: 8.5 / 11, y: 0.5 });
  });

  it('有孔地块、窄块和单像素小岛都能取到内部点', async () => {
    const index = makeIndex(8, 5, [2.5, 2.5], [8, 5], [0, 0]);
    raster('11111...', '11111222', '11.11222', '11111222', '11111..3');
    const centers = await loadWanxiangCenters(index, new AbortController().signal);
    expect(centers.get(1)).toEqual({ x: 2.5 / 8, y: 1.5 / 5 });
    expect(centers.get(2)).toEqual({ x: 6.5 / 8, y: 2.5 / 5 });
    expect(centers.get(3)).toEqual({ x: 7.5 / 8, y: 4.5 / 5 });
  });

  it('同包同版本只取一次图，换包或变更版本不复用旧落点', async () => {
    const index = makeIndex(2, 1, [0.5, 0.5]);
    const { signal } = new AbortController();
    raster('1.');
    const centers = await loadWanxiangCenters(index, signal);
    expect(await loadWanxiangCenters(buildMapIndex(index.pack), signal)).toBe(centers);
    expect(loadProvinceRaster).toHaveBeenCalledTimes(1);
    raster('.1');
    expect((await loadWanxiangCenters(makeIndex(2, 1, [0.5, 0.5]), signal)).get(1)?.x).toBe(0.75);
    index.pack.contentHash = '测试/乙';
    expect((await loadWanxiangCenters(index, signal)).get(1)?.x).toBe(0.75);
    expect(loadProvinceRaster).toHaveBeenCalledTimes(3);
  });

  it('空包或已取消时不取图，缺图或途中取消时不缓存空结果', async () => {
    const index = makeIndex(1, 1, [0.5, 0.5]);
    const { signal } = new AbortController();
    const cancelled = new AbortController();
    cancelled.abort();
    expect((await loadWanxiangCenters(makeIndex(0, 0), signal)).size).toBe(0);
    expect((await loadWanxiangCenters(index, cancelled.signal)).size).toBe(0);
    expect(loadProvinceRaster).not.toHaveBeenCalled();
    vi.mocked(loadProvinceRaster).mockResolvedValueOnce({ ok: false, reason: 'missing' });
    expect((await loadWanxiangCenters(index, signal)).size).toBe(0);
    raster('1');
    const running = new AbortController();
    const pending = loadWanxiangCenters(index, running.signal);
    running.abort();
    expect((await pending).size).toBe(0);
    expect((await loadWanxiangCenters(index, signal)).size).toBe(1);
    expect(loadProvinceRaster).toHaveBeenCalledTimes(3);
  });
});
