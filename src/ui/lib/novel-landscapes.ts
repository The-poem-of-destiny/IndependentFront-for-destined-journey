import { shallowRef } from 'vue';
import { isNovelBackgroundCatalog } from '@engine/content/novel-backgrounds';
import {
  getActivePackPayload,
  isProtectedContentInstalled,
  subscribePackRuntime,
} from '@engine/content/pack-runtime';
import type { NovelBackground } from '@engine/types/types-content';
import academy from '../assets/novel/academy.webp';
import waterside from '../assets/novel/waterside.webp';

// 布景名是包内稳定 ID。模型只能从当前目录选择编号或旧标签，不提供文件名、样式或地址。
export type NovelScenery = string;
type Metadata = Omit<NovelBackground, 'webp'>;

let local: Metadata[] | undefined;
let pending: Promise<void> | undefined;
function localAllowed() {
  return !getActivePackPayload() && !isProtectedContentInstalled();
}

function current() {
  const pack = getActivePackPayload();
  const locked = !pack && isProtectedContentInstalled();
  const rows = pack ? pack.novelBackgrounds : locked ? undefined : local;
  return { rows, locked, embedded: !!pack };
}

function index(source: ReturnType<typeof current>) {
  const tags = new Map<string, string>();
  const codes = new Map<string, string>();
  const locations = new Map<string, string>();
  const scenes = new Map<string, Metadata | NovelBackground>();
  for (const row of isNovelBackgroundCatalog(source.rows) ? source.rows : []) {
    tags.set(row.tag, row.id);
    if (row.code) codes.set(row.code, row.tag);
    for (const path of row.locationPaths ?? []) locations.set(path, row.id);
    scenes.set(row.id, row);
  }
  return { ...source, tags, codes, locations, scenes };
}

const library = shallowRef(index(current()));
export const landscapeRevision = shallowRef(0);
function refresh() {
  const source = current();
  const previous = library.value;
  // 编辑世界书也会通知。只有实际切换素材或锁定才清空舞台。
  if (
    source.rows === previous.rows &&
    source.locked === previous.locked &&
    source.embedded === previous.embedded
  )
    return;
  library.value = index(source);
  landscapeRevision.value++;
}
const unsubscribe = subscribePackRuntime(refresh);
if (import.meta.hot) import.meta.hot.dispose(unsubscribe);

/** 原卡开发入口只取索引，图片到读到该页时才请求。已装包（含旧包和锁定状态）独占内容源。 */
export async function loadLocalLandscapes() {
  if (!import.meta.env.DEV || local || !localAllowed()) return;
  if (!pending) {
    pending = (async () => {
      try {
        const response = await fetch('/data/content/novel-backgrounds.json', { cache: 'no-store' });
        if (!response.ok || !response.headers.get('content-type')?.includes('application/json'))
          return;
        const catalog: unknown = await response.json();
        if (!localAllowed() || !isNovelBackgroundCatalog(catalog)) return;
        local = catalog;
        refresh();
      } catch {
        // 没有挂载本机素材也可以阅读。
      }
    })().finally(() => {
      pending = undefined;
    });
  }
  return pending;
}

export function sceneryForTag(tag: string) {
  return library.value.tags.get(tag);
}

/** 只在标记入口解读编号。普通地名和地图路径中的数字不参与查表。 */
export function resolveBackgroundTag(value: string) {
  const tag = library.value.codes.get(value) ?? value;
  const scenery = sceneryForTag(tag);
  if (scenery) return { tag, scenery };
}

/** 地图传入的分段由细到粗。只去掉末级，绝不把中间的区名或后半截当成独立路径。 */
export function sceneryForPath(parts: readonly string[]) {
  const { locations } = library.value;
  if (!locations.size) return;
  const path = [...parts].reverse().join('-');
  for (let end = path.length; end > 0; end = path.lastIndexOf('-', end - 1)) {
    const scenery = locations.get(path.slice(0, end));
    if (scenery) return { scenery, exact: end === path.length };
  }
}

/** 不读取图片字节。旧目录没有地点索引，仍保留原有的地点识别能力。 */
export function hasScenery(scene: NovelScenery) {
  const { locations, scenes } = library.value;
  return !locations.size || scenes.has(scene);
}

export function regionForTag(tag: string) {
  const id = sceneryForTag(tag);
  if (id && hasLocationPaths(id)) return id;
}

/** 有路径的专属地标不能再凭一段同名地名，挂到别的城市下面。 */
export function hasLocationPaths(scene: NovelScenery) {
  return !!library.value.scenes.get(scene)?.locationPaths?.length;
}

export function landscapeForScene(scene: NovelScenery) {
  const source = library.value;
  if (source.locked || scene === 'neutral') return;
  const row = source.scenes.get(scene);
  if (row) {
    let url: string;
    if (source.embedded) {
      if (!('webp' in row) || typeof row.webp !== 'string') return;
      url = 'data:image/webp;base64,' + row.webp;
    } else url = '/data/content/novel-backgrounds/' + row.id + '.webp';
    return { portraitX: row.portraitX, daylight: row.daylight, url };
  }
  // 旧版只有随阅读器提供的学院与水岸。新包缺图时不借其他版本的图。
  if (source.rows) return;
  if (scene === 'clocktower-west') return { url: academy, portraitX: 50, daylight: true };
  if (['waterside', 'river-levee', 'freight-pier', 'canal-sluice', 'twin-arch'].includes(scene))
    return { url: waterside, portraitX: 51, daylight: true };
}
