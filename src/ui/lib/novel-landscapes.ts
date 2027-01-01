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

// 布景名是包内稳定 ID。模型只能从当前目录选择标签，不提供文件名、样式或地址。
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
  const scenes = new Map<string, Metadata | NovelBackground>();
  for (const row of isNovelBackgroundCatalog(source.rows) ? source.rows : []) {
    tags.set(row.tag, row.id);
    scenes.set(row.id, row);
  }
  return { ...source, tags, scenes };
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
