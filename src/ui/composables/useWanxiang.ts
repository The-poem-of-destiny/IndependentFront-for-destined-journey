import { computed, shallowRef, watch, type ComputedRef } from 'vue';
import { getMapIndex } from '@engine/map/map-runtime';
import { useThemeStore } from '../stores/theme-store';
import { useSettingsStore } from '../stores/settings-store';
import { contentRegistryRevision, getContentRegistry } from '../stores/content-store';
import { floorWeather, wanxiangScene } from '../lib/wanxiang';
import type { FloorUI } from '../lib/floor-ui';
import { loadWanxiangCenters } from '../lib/wanxiang-centers';
import { useNsfwText } from './useNsfwText';
import type { turnScene } from '../lib/turn-overview';
import { isSyncableRemoteUrl } from '../lib/remote-asset-sync';
import { resolveMapSources } from '../lib/map-sources';

// 与地图面板共享图源及本地字节。自动取图只接受内容包给出的合法外部图源，
// 不发地点、档案或凭据，也不因缺图打断回合。
async function loadAtlas(source: string, remote: boolean, signal: AbortSignal) {
  const { getDatabase } = await import('@engine/persistence/database');
  const cache = getDatabase().mapBlobs;
  const cached = (await cache.get(source).catch(() => undefined))?.blob;
  let blob = cached;
  if (signal.aborted) return;
  if (!blob) {
    if (!remote || !isSyncableRemoteUrl(source)) return;
    const url = new URL(source);
    if (url.username || url.password || url.origin === location.origin) return;
    const response = await fetch(source, {
      signal,
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      redirect: 'error',
    });
    if (!response.ok) return;
    blob = await response.blob();
  }
  if (signal.aborted) return;
  const image = await createImageBitmap(blob, { resizeWidth: 3900 });
  if (!cached && !signal.aborted) {
    void cache.put({ url: source, blob, updatedAt: Date.now() }).catch(() => undefined);
  }
  return image;
}

export function useWanxiang(
  scene: ComputedRef<ReturnType<typeof turnScene> | undefined>,
  floor: FloorUI,
) {
  const filter = useNsfwText();
  const theme = useThemeStore();
  const settings = useSettingsStore();
  const atlas = shallowRef<ImageBitmap>();
  const centers = shallowRef<Awaited<ReturnType<typeof loadWanxiangCenters>>>();
  const active = computed(() => theme.current === 'wanxiang' && !!scene.value);
  const world = computed(() => {
    if (!active.value) return;
    // 引擎索引按包记忆化，切包和锁包由注册表修订号通知。
    void contentRegistryRevision.value;
    return {
      index: getMapIndex(),
      source: resolveMapSources(getContentRegistry().branding)[0]?.url,
    };
  });
  const wanxiang = computed(() => {
    if (!world.value || !scene.value) return;
    const weather =
      scene.value.weather.trim() ||
      filter(floorWeather(floor.view?.history ?? [], floor.active?.data.runtime ?? {}));
    const state = wanxiangScene({ ...scene.value, weather }, world.value.index);
    const pin = state.tileId == null ? undefined : centers.value?.get(state.tileId);
    return { ...state, center: pin ?? state.center, pinned: !!pin };
  });

  watch(
    [world, () => settings.settings.remoteAssetsEnabled],
    async ([current, remote], _, onCleanup) => {
      atlas.value = undefined;
      centers.value = undefined;
      if (
        !current?.source ||
        !current.index.tileById.size ||
        typeof createImageBitmap !== 'function'
      )
        return;
      const controller = new AbortController();
      onCleanup(() => {
        controller.abort();
        atlas.value?.close();
        atlas.value = undefined;
        centers.value = undefined;
      });
      try {
        const image = await loadAtlas(current.source, remote !== false, controller.signal);
        if (controller.signal.aborted) image?.close();
        else if (image) {
          atlas.value = image;
          const points = await loadWanxiangCenters(current.index, controller.signal);
          if (!controller.signal.aborted) centers.value = points;
        }
      } catch {
        // 旧浏览器、离线和未安装底图均使用主题自带的罗盘。
      }
    },
    { immediate: true },
  );
  return { wanxiang, atlas };
}
