import { cropImageBlob } from './image-crop';
import { sniffPluginIconFormat } from './plugin-icon';
import { downloadRemoteAsset, isSyncableRemoteUrl } from './remote-asset-sync';

const MAX_IMAGES = 48;
const MAX_ACTIVE = 4;
const CACHE_BYTES = 16 * 1024 * 1024;
const PAGE_MAX_EDGE = 2048;
// 原图按 RGBA8 展开至多 512 MiB。缩图提示不能保证浏览器跳过完整解码。
const PAGE_MAX_PIXELS = 128 * 1024 * 1024;

/** 只收公网域名的固定图片路径。排除端口、凭据、宏、捕获组、查询串和片段。 */
function allowed(source: string): boolean {
  if (
    source.length > 2048 ||
    !/^https:\/\/[\da-z.-]+(?::443)?\/[\p{L}\p{N}._~/-]+\.(?:png|jpe?g|webp|gif|avif)$/iu.test(
      source,
    ) ||
    !isSyncableRemoteUrl(source)
  )
    return false;
  const { hostname, origin } = new URL(source);
  return (
    origin !== globalThis.location?.origin &&
    /\.[a-z][a-z\d-]*$/i.test(hostname) &&
    !/\.(?:local|lan|internal|home\.arpa)$/i.test(hostname)
  );
}

/**
 * 只扫描已安装的原始替换模板，绝不能传入拼接过模型输出的 HTML。
 * 不求值、不插入 DOM。脚本只认完整字符串值，不跟随变量和字符串拼接。
 */
export function workshopImageUrls(template: string): string[] {
  const urls = new Set<string>();
  const token =
    /<\/?script\b[^<>]*>|<img\s[^<>]*>|\burl\(\s*(["']?)(https:\/\/[^\s"'()<>]+)\1\s*\)|[=:,[(]\s*(["'\x60])(https:\/\/[^\s"'\x60<>]+)\3(?=\s*[,;})\]<])/gi;
  let inScript = false;
  for (const match of template.matchAll(token)) {
    const [part, , css, , literal] = match;
    if (/^<\/?script/i.test(part)) {
      inScript = !part.startsWith('</');
      continue;
    }
    const img = /^<img/i.test(part)
      ? /\ssrc\s*=\s*(?:(["'])([^"']+)\1|([^\s>]+?)(?=\s|\/?>))/i.exec(part)
      : null;
    const url = css ?? img?.[2] ?? img?.[3] ?? (inScript ? literal : undefined);
    if (url && allowed(url)) urls.add(url);
    if (urls.size >= MAX_IMAGES) break;
  }
  return [...urls];
}

/** AVIF 的主品牌或兼容品牌须出现在首个 ftyp 盒内，跳过第 12 字节处的版本号。 */
function isAvif(bytes: Uint8Array): boolean {
  if (bytes.byteLength < 16) return false;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const end = view.getUint32(0);
  if (end < 16 || end > bytes.byteLength || end % 4 || view.getUint32(4) !== 0x66747970)
    return false;
  for (let offset = 8; offset < end; offset += 4) {
    if (offset === 12) continue;
    const brand = view.getUint32(offset);
    if (brand === 0x61766966 || brand === 0x61766973) return true; // avif / avis
  }
  return false;
}

/** PNG/WebP 在解码前检查原始像素。null 拒绝超限，undefined 沿用默认解码，画布仍限制输出尺寸。 */
function pageResizeHint(bytes: Uint8Array, format: string): ImageBitmapOptions | null | undefined {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let width: number;
  let height: number;
  if (format === 'png' && bytes.length >= 24) {
    width = view.getUint32(16);
    height = view.getUint32(20);
  } else if (format === 'webp' && bytes.length >= 30) {
    const chunk = String.fromCharCode(...bytes.subarray(12, 16));
    if (chunk === 'VP8X') {
      const read24 = (start: number) =>
        view.getUint16(start, true) + view.getUint8(start + 2) * 65536;
      width = read24(24) + 1;
      height = read24(27) + 1;
    } else if (chunk === 'VP8 ') {
      width = view.getUint16(26, true) & 0x3fff;
      height = view.getUint16(28, true) & 0x3fff;
    } else if (chunk === 'VP8L') {
      const packed = view.getUint32(21, true);
      width = (packed & 0x3fff) + 1;
      height = ((packed >>> 14) & 0x3fff) + 1;
    } else return;
  } else return;
  if (width * height > PAGE_MAX_PIXELS) return null;
  if (!width || !height || Math.max(width, height) <= PAGE_MAX_EDGE) return;
  return width >= height ? { resizeWidth: PAGE_MAX_EDGE } : { resizeHeight: PAGE_MAX_EDGE };
}

interface Picture {
  src: Blob;
  resize?: ImageBitmapOptions;
}

async function download(
  url: string,
  signal: AbortSignal,
  page: boolean,
): Promise<Picture | undefined> {
  const result = await downloadRemoteAsset(url, {
    signal,
    maxBytes: (page ? 12 : 8) * 1024 * 1024,
    fetchImpl: (input, init) => {
      // 通用下载器会尝试图片代理，授权仅覆盖模板中列出的原地址。
      if (input !== url) throw new Error('工坊卡片只允许直连');
      return fetch(input, {
        ...init,
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        redirect: 'error',
      });
    },
  });
  if (signal.aborted || !result.ok) return;
  const { bytes } = result.payload;
  const format = sniffPluginIconFormat(bytes) ?? (isAvif(bytes) ? 'avif' : null);
  if (!format) return;
  const resize = page ? pageResizeHint(bytes, format) : undefined;
  if (resize === null) return;
  return { src: new Blob([new Uint8Array(bytes)], { type: 'image/' + format }), resize };
}

function decode({ src, resize }: Picture, page: boolean) {
  const edge = Number.MAX_SAFE_INTEGER;
  return cropImageBlob(
    src,
    { x: 0, y: 0, w: edge, h: edge },
    {
      maxEdge: page ? PAGE_MAX_EDGE : 512,
      decode: resize ? (blob) => createImageBitmap(blob, resize) : undefined,
      mime: 'image/webp',
      quality: 0.9,
    },
  );
}

interface Job {
  url: string;
  page: boolean;
  deferred: boolean;
  picture?: Picture;
  controller?: AbortController;
  consumers: Set<(blob?: Blob) => void>;
}

/** 单次进入存档期间共用。只传重编码的图片，临时 URL 由使用图片的隔离帧管理。 */
export function createWorkshopImageCache() {
  const images = new Map<string, Blob>();
  const jobs = new Map<string, Job>();
  let bytes = 0;
  let waitingBytes = 0;
  let active = 0;
  let pageActive = false;
  let disposed = false;

  function take(job: Job) {
    const picture = job.picture;
    if (picture) {
      waitingBytes -= picture.src.size;
      job.picture = undefined;
    }
    return picture;
  }

  async function run(job: Job, signal: AbortSignal) {
    const picture = take(job) ?? (await download(job.url, signal, job.page));
    if (!picture || signal.aborted) return;
    // 下载始终由宿主按原清单发起。页面只能要求解码已有的图，不得改变联网地址或追加请求。
    // 等待使用的压缩图在整个存档内最多额外保留 16 MiB，超出预算时沿用原来的串行处理。
    if (job.deferred && waitingBytes + picture.src.size <= CACHE_BYTES) {
      job.picture = picture;
      waitingBytes += picture.src.size;
      return;
    }
    return decode(picture, job.page);
  }

  function startNext() {
    for (const [key, job] of jobs) {
      if (active >= MAX_ACTIVE) break;
      if (job.controller || (job.page && pageActive) || (job.deferred && job.picture)) continue;
      if (job.page) pageActive = true;
      active++;
      job.controller = new AbortController();
      void run(job, job.controller.signal)
        .catch(() => undefined)
        .then((blob) => {
          active--;
          // 浏览器不能中止已开始的位图解码，撤权也要等任务结束再放行下一张大图。
          if (job.page) pageActive = false;
          // 取消后可能已为同一张图排了新任务。
          if (jobs.get(key) === job) {
            if (job.picture) {
              job.controller = undefined;
              startNext();
              return;
            }
            jobs.delete(key);
            if (blob) {
              images.set(key, blob);
              bytes += blob.size;
              for (const [oldest, image] of images) {
                if (bytes <= CACHE_BYTES && images.size <= MAX_IMAGES * 2) break;
                bytes -= image.size;
                images.delete(oldest);
              }
            }
            for (const done of job.consumers) done(blob);
          }
          startNext();
        });
    }
  }

  /** 页面档只供已获授权的固定外部页面使用。传入 on-demand 时，解码等待页面实际使用图片。 */
  async function load(
    url: string,
    signal: AbortSignal,
    mode: boolean | 'on-demand' = false,
  ): Promise<Blob | undefined> {
    if (disposed || signal.aborted || !allowed(url)) return;
    const page = !!mode;
    const key = page ? 'page:' + url : url;
    const hit = images.get(key);
    if (hit) {
      images.delete(key);
      images.set(key, hit);
      return hit;
    }
    const job: Job = jobs.get(key) ?? {
      url,
      page,
      deferred: mode === 'on-demand',
      consumers: new Set(),
    };
    if (mode !== 'on-demand') job.deferred = false;
    jobs.set(key, job);
    return new Promise((resolve) => {
      const done = (blob?: Blob) => {
        signal.removeEventListener('abort', cancel);
        resolve(blob);
      };
      const cancel = () => {
        done();
        job.consumers.delete(done);
        if (!job.consumers.size) {
          jobs.delete(key);
          take(job);
          job.controller?.abort();
        }
      };
      job.consumers.add(done);
      signal.addEventListener('abort', cancel, { once: true });
      startNext();
    });
  }

  function decodePage(url: string) {
    const job = jobs.get('page:' + url);
    if (!job?.deferred) return;
    job.deferred = false;
    startNext();
  }

  function dispose() {
    disposed = true;
    for (const job of jobs.values()) {
      job.controller?.abort();
      for (const done of job.consumers) done();
    }
    jobs.clear();
    images.clear();
    bytes = 0;
    waitingBytes = 0;
  }

  return { load, decodePage, dispose };
}
