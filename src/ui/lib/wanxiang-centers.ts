import type { MapIndex } from '@engine/map/map-index';
import { provincesRasterUrl } from '../stores/content-store';
import {
  buildTileColorLookup,
  tileAtRasterPoint,
  type MapPoint,
  type ProvinceRaster,
} from './map-political';
import { loadProvinceRaster } from './map-provinces-raster';

type Centers = ReadonlyMap<number, MapPoint>;

// 切换主题、读档时复用同一份地图的落点，不保留位图、栅格或失败结果。
const cache = new WeakMap<MapIndex['pack'], { hash: string; centers: Centers }>();

/** 形心落在邻区或空洞时，在本块内找离它最近、有两圈留白的像素。窄岛依次退到一圈、零圈。 */
function interiorPoint(
  raster: ProvinceRaster,
  id: number,
  cx: number,
  cy: number,
): MapPoint | undefined {
  const box = raster.bounds.get(id);
  if (!box) return;
  const { w, h, idBuf } = raster;
  // 按行求以当前像素为右下角、完全在地块内的最大正方形。只需保留上一行，边长到 5 即够。
  const row = new Uint8Array(box.maxX - box.minX + 2);
  let bestRadius = -1;
  let bestDistance = Infinity;
  let bestX = 0;
  let bestY = 0;
  for (let y = box.minY; y <= box.maxY; y++) {
    let diagonal = 0;
    for (let x = box.minX; x <= box.maxX; x++) {
      const i = x - box.minX + 1;
      const above = row[i];
      row[i] = idBuf[y * w + x] === id ? 1 + Math.min(4, diagonal, above, row[i - 1]) : 0;
      diagonal = above;
      if (!row[i]) continue;
      const radius = Math.floor((row[i] - 1) / 2);
      if (radius < bestRadius) continue;
      const px = x - radius + 0.5;
      const py = y - radius + 0.5;
      const distance = (px - cx) ** 2 + (py - cy) ** 2;
      if (radius === bestRadius && distance >= bestDistance) continue;
      bestRadius = radius;
      bestDistance = distance;
      bestX = px;
      bestY = py;
    }
  }
  return bestRadius < 0 ? undefined : { x: bestX / w, y: bestY / h };
}

export async function loadWanxiangCenters(index: MapIndex, signal: AbortSignal): Promise<Centers> {
  const { pack } = index;
  const { contentHash: hash, resolution, tiles } = pack;
  if (signal.aborted || !tiles.length) return new Map();
  const cached = cache.get(pack);
  if (cached?.hash === hash) return cached.centers;

  const result = await loadProvinceRaster(
    provincesRasterUrl(hash),
    buildTileColorLookup(tiles),
    signal,
  );
  if (!result.ok || signal.aborted || pack.contentHash !== hash) return new Map();

  const { raster } = result;
  const { w, h } = raster;
  const centers = new Map<number, MapPoint>();
  for (const id of raster.bounds.keys()) {
    const tile = index.tileById.get(id);
    if (!tile) continue;
    // 先归一化，再按实际栅格尺寸取包含该点的像素，兼容图和数据分辨率不同的包。
    const x = tile.centroid[0] / (resolution.w > 0 ? resolution.w : w);
    const y = tile.centroid[1] / (resolution.h > 0 ? resolution.h : h);
    const inside = tileAtRasterPoint(raster, Math.floor(x * w), Math.floor(y * h)) === id;
    const point = inside ? { x, y } : interiorPoint(raster, id, x * w, y * h);
    if (point) centers.set(id, point);
  }
  if (centers.size) cache.set(pack, { hash, centers });
  return centers;
}
