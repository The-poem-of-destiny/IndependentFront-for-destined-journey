import { onScopeDispose, shallowRef, watch, type Ref } from 'vue';
import { createAssetUrlCache } from '../lib/asset-url';
import { backgroundRevision, loadBackgroundBlob } from '../lib/background-library';
import {
  indexedLandscape,
  landscapeFallbacks,
  landscapeForScene,
  landscapeRevision,
  resolveBackgroundTag,
} from '../lib/novel-landscapes';

type Frame = { scene: string; url: string; portraitX: number; daylight: boolean; hash?: string };

/** 只让当前舞台持有 URL。旧图解码交接期间保持引用，预读只取下一页已有的显式标记。 */
export function useLandscapeImage(
  scene: Readonly<Ref<string>>,
  location: () => string,
  nextTag: () => string | undefined,
) {
  const frame = shallowRef<Frame>();
  const newCache = () => createAssetUrlCache({ loadBlob: loadBackgroundBlob, capacity: 3 });
  let stage = newCache();
  let outgoing: string | undefined;
  function settled() {
    if (outgoing) stage.release(outgoing);
    outgoing = undefined;
  }
  function clear() {
    stage.revokeAll();
    outgoing = undefined;
    frame.value = undefined;
  }
  onScopeDispose(clear);
  watch(
    [landscapeRevision, backgroundRevision],
    () => {
      clear();
      // 上一批在途请求即使同哈希也已失效，不能合并到新舞台的请求。
      stage = newCache();
    },
    { flush: 'sync' },
  );
  watch(
    [scene, landscapeRevision, backgroundRevision, location],
    async ([id], _, onCleanup) => {
      const cache = stage;
      const first = indexedLandscape(id);
      if (!first) {
        if (frame.value?.scene === id && !frame.value.hash) return;
        const image = landscapeForScene(id);
        settled();
        if (frame.value?.hash) cache.release(frame.value.hash);
        frame.value = image ? { scene: id, ...image } : undefined;
        return;
      }
      if (frame.value?.scene === id && frame.value.hash === first.sha256) return;
      let stale = false;
      onCleanup(() => {
        stale = true;
      });
      for (const candidate of [id, ...landscapeFallbacks(id, location())]) {
        const row = indexedLandscape(candidate);
        if (!row?.sha256) continue;
        const hash = row.sha256;
        const url = await cache.get(hash).catch(() => null);
        if (stale) {
          if (url) cache.release(hash);
          return;
        }
        if (!url) continue;
        if (candidate === frame.value?.scene && frame.value.url === url) {
          cache.release(hash);
          return;
        }
        settled();
        outgoing = frame.value?.hash;
        if (outgoing === hash) settled();
        frame.value = {
          scene: candidate,
          hash,
          url,
          daylight: row.daylight,
          portraitX: row.portraitX,
        };
        return;
      }
      settled();
      if (frame.value?.hash) cache.release(frame.value.hash);
      frame.value = undefined;
    },
    { immediate: true },
  );
  watch(
    [nextTag, landscapeRevision, backgroundRevision],
    async ([tag], _, onCleanup) => {
      const cache = stage;
      const target = tag && resolveBackgroundTag(tag);
      const hash = target && indexedLandscape(target.scenery)?.sha256;
      if (!hash) return;
      let stale = false;
      let held = false;
      onCleanup(() => {
        stale = true;
        if (held) cache.release(hash);
      });
      if (await cache.get(hash).catch(() => null)) {
        if (stale) cache.release(hash);
        else held = true;
      }
    },
    { immediate: true, flush: 'post' },
  );
  return { frame, settled };
}
