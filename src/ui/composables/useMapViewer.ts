/**
 * useMapViewer — OpenSeadragon 生命周期管理 composable
 *
 * 对标原版 use-map-viewer.ts，适配 Vue 3 Composition API。
 * 负责 OSD Viewer 的创建、图片加载、销毁。
 * 砍掉了 SW Cache（原版用 Service Worker 缓存 webp，我们直接 fetch）。
 */

import { ref, shallowRef, onBeforeUnmount, type Ref } from 'vue';
import OpenSeadragon from 'openseadragon';

export type MapViewerStatus = 'loading' | 'ready' | 'error';

export interface MapSourceConfig {
  /** 源标识（历史上是 'small' / 'large'，现由内容供给，任意字符串） */
  key: string;
  name: string;
  url: string;
}

/**
 * OSD 控件雪碧图前缀（D23 外链三清之三）。
 *
 * 🔴 原值指向 openseadragon.github.io 上的官方贴图目录 —— 一条**没人会发现
 * 失败**的外链：图挂了只是按钮变空白方块，控件仍然可点。离线 / CDN 故障 / 大陆网络下
 * 每个玩家都在裸奔。现在整套图随 `public/osd/` 自托管（从已装的 `openseadragon` 包里
 * 原样复制，不下载外部文件），行为与今日一致。
 *
 * 用字面量而不是 `import.meta.env.BASE_URL`：仓库未配置 vite `base`，且这条常量要能在
 * 纯 `tsc` 与 node 侧测试里读，不引入 vite/client 类型依赖。
 */
const OSD_PREFIX_URL = '/osd/';

/**
 * 从注册表 `branding` 面解析地图图源（D23）。
 *
 * 🔴 **公开仓默认空**：原来这里硬编码着两条 `i.ibb.co` 热链（第三方图床，既是外部资源
 * 也是世界内容），已删。图源改由内容包的 `branding.mapSources` 供给；没有内容包时返回
 * 空数组，MapPanel 渲染空态而不是去连一个不存在的地址。
 *
 * 形状容错：`branding` 是注册表的 `unknown` 面，可能是 undefined / 任意 JSON。
 * 逐项校验三个字符串字段，坏项跳过而不是整份丢弃。
 */
export function resolveMapSources(branding: unknown): MapSourceConfig[] {
  if (!branding || typeof branding !== 'object') return [];
  const raw = (branding as { mapSources?: unknown }).mapSources;
  if (!Array.isArray(raw)) return [];
  const out: MapSourceConfig[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const { key, name, url } = item as Record<string, unknown>;
    if (typeof key !== 'string' || !key) continue;
    if (typeof url !== 'string' || !url) continue;
    out.push({ key, name: typeof name === 'string' && name ? name : key, url });
  }
  return out;
}

const MAP_OPEN_TIMEOUT_MS = 30000;

/**
 * 下载地图字节（v21 地图字节本地化）。
 *
 * 🔴 **刻意不设超时**：12MB 图源在慢网络下 30 秒下不完是真实场景（2026-08-07 真机），
 * 中断只由调用方 signal 控制（用户切换图源 / 组件卸载）。进度经 ReadableStream
 * 逐块上报，UI 显示「下载中 xx%」而不是死等。
 */
async function downloadMapBlob(
  config: MapSourceConfig,
  signal: AbortSignal,
  onProgress?: (p: number) => void,
): Promise<Blob> {
  const response = await fetch(config.url, { mode: 'cors', signal });
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}: ${response.statusText}`);
  }
  const total = Number(response.headers.get('content-length')) || 0;
  if (response.body && total > 0) {
    const reader = response.body.getReader();
    const chunks: BlobPart[] = [];
    let received = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      received += value.length;
      onProgress?.(Math.round((received / total) * 100));
    }
    return new Blob(chunks, { type: response.headers.get('content-type') ?? undefined });
  }
  return response.blob();
}

/**
 * @param containerRef OSD 挂载容器
 * @param sourcesRef   可用图源列表（D23：由 MapPanel 从注册表 branding 面解析后传入）
 */
export function useMapViewer(
  containerRef: Ref<HTMLDivElement | null>,
  sourcesRef?: Ref<MapSourceConfig[]>,
) {
  const status = ref<MapViewerStatus>('loading');
  const errorMessage = ref('');
  const viewerRef = shallowRef<OpenSeadragon.Viewer | null>(null);
  const currentSourceKey = ref<string>('');

  const objectUrlCache = new Map<string, string>();
  let abortController: AbortController | null = null;
  let openSequence = 0;
  let activeTimeoutId: ReturnType<typeof setTimeout> | null = null;
  let activeOnOpen: (() => void) | null = null;

  function clearPendingOpen() {
    if (activeTimeoutId !== null) {
      clearTimeout(activeTimeoutId);
      activeTimeoutId = null;
    }
    if (activeOnOpen && viewerRef.value && !viewerRef.value.isDestroyed()) {
      viewerRef.value.removeHandler('open', activeOnOpen);
    }
    activeOnOpen = null;
  }

  function revokeAllObjectUrls() {
    objectUrlCache.forEach((url) => URL.revokeObjectURL(url));
    objectUrlCache.clear();
  }

  function availableSources(): MapSourceConfig[] {
    return sourcesRef?.value ?? [];
  }

  // ========== 创建 Viewer ==========
  function createViewer() {
    if (!containerRef.value || viewerRef.value) return;

    const viewer = OpenSeadragon({
      element: containerRef.value,
      prefixUrl: OSD_PREFIX_URL,
      showNavigator: true,
      showNavigationControl: true,
      showFullPageControl: false,
      visibilityRatio: 1,
      constrainDuringPan: true,
      preserveImageSizeOnResize: true,
      crossOriginPolicy: 'Anonymous',
      gestureSettingsMouse: {
        clickToZoom: false,
        dblClickToZoom: true,
        dragToPan: true,
        scrollToZoom: true,
      },
      gestureSettingsTouch: {
        pinchToZoom: true,
        dragToPan: true,
      },
    });

    viewerRef.value = viewer;

    viewer.addHandler('open-failed', (event: any) => {
      clearPendingOpen();
      const message = event?.message || '地图资源打开失败';
      errorMessage.value = message;
      status.value = 'error';
    });

    // ResizeObserver 自动适应容器
    const resizeObserver = new ResizeObserver(() => {
      const v = viewerRef.value;
      if (!v || v.isDestroyed()) return;
      requestAnimationFrame(() => {
        v.forceResize();
        v.viewport.applyConstraints(true);
      });
    });
    resizeObserver.observe(containerRef.value);

    // 清理时注销
    const origDestroy = viewer.destroy.bind(viewer);
    viewer.destroy = () => {
      resizeObserver.disconnect();
      origDestroy();
    };
  }

  // ========== 加载地图源 ==========
  /**
   * @param onProgress 下载进度回调（0-100，仅在首次下载地图字节时触发；本地缓存命中不触发）
   */
  async function loadSource(key: string, onProgress?: (p: number) => void) {
    const viewer = viewerRef.value;
    if (!viewer) return;

    // 取消上一次加载、定时器和挂起的 open 监听
    abortController?.abort();
    clearPendingOpen();
    const currentSequence = ++openSequence;

    const config = availableSources().find((s) => s.key === key);
    // 🔴 没有这个源 = 没有图可加载。**必须落进 error 态**，不能悄悄 return ——
    //    否则内容包缺 branding.mapSources 时地图永远停在「地图加载中…」的转圈上，
    //    看着像卡死而不是「这里没有内容」；同时立即清空已渲染图面与旧 Blob URL。
    if (!config) {
      abortController = null;
      currentSourceKey.value = '';
      if (!viewer.isDestroyed()) {
        viewer.close?.();
      }
      revokeAllObjectUrls();
      errorMessage.value = '没有可用的地图图源（需要内容包提供）';
      status.value = 'error';
      return;
    }

    currentSourceKey.value = key;
    status.value = 'loading';
    errorMessage.value = '';
    onProgress?.(0);

    const controller = new AbortController();
    abortController = controller;

    const isLatest = () => openSequence === currentSequence;

    try {
      // ① 地图字节本地化（v21 / mapBlobs）：先查 IndexedDB 缓存，命中则不再走网络。
      //    12MB 图源（i.ibb.co）每次打开都重新下载 + 30 秒硬超时中断，是慢网络下
      //    地图「加载失败」的根因（2026-08-07 真机：206 分块下载被 abort）。
      const { getDatabase } = await import('@engine/persistence/database');
      let blob = (await getDatabase().mapBlobs.get(config.url))?.blob;
      if (!blob) {
        blob = await downloadMapBlob(config, controller.signal, onProgress);
        if (controller.signal.aborted || !isLatest()) return;
        await getDatabase().mapBlobs.put({ url: config.url, blob, updatedAt: Date.now() });
      }
      if (controller.signal.aborted || !isLatest()) return;
      onProgress?.(100);

      const objectUrl = URL.createObjectURL(blob);
      const prevObjectUrl = objectUrlCache.get(key);
      if (prevObjectUrl) URL.revokeObjectURL(prevObjectUrl);
      objectUrlCache.set(key, objectUrl);

      // ② 打开阶段超时（本地 blob 读取很快；下载阶段刻意不设超时 —— 慢网慢慢下，
      //    进度已上报，用户看到「下载中 xx%」而不是死等 30 秒被砍）
      activeTimeoutId = setTimeout(() => {
        activeTimeoutId = null;
        if (activeOnOpen && !viewer.isDestroyed()) {
          viewer.removeHandler('open', activeOnOpen);
        }
        activeOnOpen = null;
        controller.abort();
        if (isLatest()) {
          errorMessage.value = '地图打开超时，请稍后重试';
          status.value = 'error';
        }
      }, MAP_OPEN_TIMEOUT_MS);

      // 等待 open 事件
      const onOpen = () => {
        clearPendingOpen();
        if (!isLatest()) return;
        status.value = 'ready';
        viewer.forceResize();
        viewer.viewport.applyConstraints(true);
      };
      activeOnOpen = onOpen;
      viewer.addHandler('open', onOpen);

      viewer.open({
        tileSource: new OpenSeadragon.ImageTileSource({ url: objectUrl }),
      });
    } catch (err: any) {
      clearPendingOpen();
      if (controller.signal.aborted || !isLatest()) return;
      errorMessage.value = err?.message || '地图加载失败';
      status.value = 'error';
    }
  }

  // ========== 销毁 ==========
  function destroy() {
    openSequence++;
    abortController?.abort();
    abortController = null;
    clearPendingOpen();
    if (viewerRef.value && !viewerRef.value.isDestroyed()) {
      viewerRef.value.destroy();
    }
    viewerRef.value = null;
    revokeAllObjectUrls();
  }

  // ========== 焦点到指定归一化坐标 ==========
  function panTo(nx: number, ny: number) {
    const viewer = viewerRef.value;
    if (!viewer) return;
    const image = viewer.world.getItemAt(0);
    if (!image) return;
    const size = image.getContentSize();
    if (!size.x || !size.y) return;
    const imagePoint = new OpenSeadragon.Point(nx * size.x, ny * size.y);
    const viewportPoint = viewer.viewport.imageToViewportCoordinates(imagePoint);
    viewer.viewport.panTo(viewportPoint, true);
    viewer.viewport.applyConstraints(true);
  }

  // ========== 客户端坐标 → 归一化坐标 ==========
  function clientPointToNormalized(
    clientX: number,
    clientY: number,
  ): { nx: number; ny: number } | null {
    const viewer = viewerRef.value;
    if (!viewer) return null;
    const image = viewer.world.getItemAt(0);
    if (!image) return null;
    const size = image.getContentSize();
    if (!size.x || !size.y) return null;
    const rect = viewer.element.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    const point = new OpenSeadragon.Point(clientX - rect.left, clientY - rect.top);
    const imagePoint = viewer.viewport.viewerElementToImageCoordinates(point);
    return {
      nx: Math.max(0, Math.min(1, imagePoint.x / size.x)),
      ny: Math.max(0, Math.min(1, imagePoint.y / size.y)),
    };
  }

  onBeforeUnmount(() => {
    destroy();
  });

  return {
    status,
    errorMessage,
    viewerRef,
    currentSourceKey,
    createViewer,
    loadSource,
    panTo,
    clientPointToNormalized,
    destroy,
  };
}
