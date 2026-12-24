import { ref, watch } from 'vue';
import type { TurnVisualProfile } from '@engine/turn/visual-profile';
import { useSettingsStore } from '../stores/settings-store';
import { downloadRemoteAsset, isSyncableRemoteUrl, remoteAssetSlotKey } from './remote-asset-sync';

function allowed(source: string) {
  if (!isSyncableRemoteUrl(source)) return false;
  const url = new URL(source);
  return !url.username && !url.password && url.origin !== globalThis.location?.origin;
}

// 同一角色可同时出现在多楼、流式草稿与查看器里。只在最后一个使用者离开时撤销。
const limit = 4;
let active = 0;
const queue: (() => void)[] = [];
const shared = new Map<string, ReturnType<typeof createPortrait>>();

function createPortrait(source: string) {
  const controller = new AbortController();
  let objectUrl: string | undefined;
  async function load() {
    if (active < limit) active++;
    else await new Promise<void>((resume) => queue.push(resume));
    try {
      if (controller.signal.aborted) return;
      const result = await downloadRemoteAsset(source, {
        signal: controller.signal,
        fetchImpl: (input, init) =>
          fetch(input, {
            ...init,
            credentials: 'omit',
            referrerPolicy: 'no-referrer',
            redirect: 'error',
          }),
      });
      if (controller.signal.aborted || !result.ok) return;
      const { bytes, mime } = result.payload;
      objectUrl = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: mime }));
      return { url: objectUrl, isVideo: mime.startsWith('video/') };
    } finally {
      const next = queue.shift();
      if (next) next();
      else active--;
    }
  }
  return {
    users: 0,
    result: load(),
    release() {
      if (--this.users) return;
      shared.delete(source);
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    },
  };
}

/**
 * 本地素材缺席时才按模板图集顺序尝试。只给展示组件临时 blob，不写入个人素材库，
 * 不把原卡链接绑定到 DOM。以候选地址的值监听，逐字输出重新投影时不重启请求。
 */
export function useTurnPortrait(
  profile: () => TurnVisualProfile | undefined,
  name: () => string,
  fallbackNeeded: () => boolean,
) {
  const url = ref<string | null>(null);
  const isVideo = ref(false);
  const sourceList = () => {
    const urls = profile()?.portraitUrls;
    if (!urls?.length || !fallbackNeeded()) return '';
    const settings = useSettingsStore().settings;
    if (
      settings.remoteAssetsEnabled === false ||
      settings.remoteAssetTombstones?.includes(remoteAssetSlotKey(name(), '立绘'))
    )
      return '';
    return urls.filter(allowed).join('\n');
  };
  // 下载成功不等于浏览器能解码。当前帧报错时，从下一张继续，组件卸载也释放等待。
  let resume: (() => void) | undefined;
  function retry() {
    const next = resume;
    resume = undefined;
    url.value = null;
    next?.();
  }
  watch(
    sourceList,
    async (list, _, onCleanup) => {
      url.value = null;
      isVideo.value = false;
      if (!list) return;
      let disposed = false;
      let current: ReturnType<typeof createPortrait> | undefined;
      onCleanup(() => {
        disposed = true;
        retry();
        current?.release();
      });
      for (const source of list.split('\n')) {
        current = shared.get(source) ?? createPortrait(source);
        shared.set(source, current);
        current.users++;
        const media = await current.result;
        if (disposed) return;
        if (media) {
          isVideo.value = media.isVideo;
          url.value = media.url;
          await new Promise<void>((resolve) => {
            resume = resolve;
          });
          if (disposed) return;
        }
        current.release();
        current = undefined;
      }
    },
    { immediate: true },
  );
  return { url, isVideo, retry };
}
