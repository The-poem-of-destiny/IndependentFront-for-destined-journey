import type {
  NovelBackground,
  NovelBackgroundMeta as BackgroundMeta,
} from '../types/types-content';

const MAX_IMAGE_BYTES = 2 * 1024 * 1024;
const MAX_SECTION_BASE64 = 72 * 1024 * 1024;
const label = /^\p{Script=Han}{2,12}$/u;
// 目录只存一种路径写法，避免不同分隔符或多余空格让两张图占用同一个地点。
const locationPath = /^[\p{L}\p{N}·()（）【】]+(?:-[\p{L}\p{N}·()（）【】]+)*$/u;

/** 开发目录和发行包采用同一套标识、标签与取景约束。 */
function isNovelBackgroundMeta(value: unknown): value is BackgroundMeta {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const row = value as Partial<BackgroundMeta>;
  return (
    typeof row.id === 'string' &&
    row.id.length <= 64 &&
    row.id !== 'neutral' &&
    /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(row.id) &&
    (row.code === undefined ||
      (typeof row.code === 'string' && /^[0-9]{3}$/.test(row.code) && row.code !== '000')) &&
    typeof row.tag === 'string' &&
    label.test(row.tag) &&
    typeof row.group === 'string' &&
    label.test(row.group) &&
    typeof row.portraitX === 'number' &&
    Number.isInteger(row.portraitX) &&
    row.portraitX >= 0 &&
    row.portraitX <= 100 &&
    typeof row.daylight === 'boolean'
  );
}

export function isNovelBackgroundCatalog(value: unknown): value is BackgroundMeta[] {
  if (!Array.isArray(value) || value.length > 999) return false;
  const ids = new Set<string>();
  const tags = new Set<string>();
  const codes = new Set<string>();
  const paths = new Set<string>();
  for (const row of value) {
    if (!isNovelBackgroundMeta(row) || ids.has(row.id) || tags.has(row.tag)) return false;
    if (row.code !== undefined) {
      if (codes.has(row.code)) return false;
      codes.add(row.code);
    }
    if (row.locationPaths !== undefined) {
      if (!Array.isArray(row.locationPaths) || row.locationPaths.length > 64) return false;
      for (const path of row.locationPaths) {
        if (
          typeof path !== 'string' ||
          path.length > 256 ||
          !locationPath.test(path) ||
          paths.has(path)
        )
          return false;
        paths.add(path);
      }
    }
    ids.add(row.id);
    tags.add(row.tag);
  }
  return codes.size === 0 || codes.size === value.length;
}

/** 仅解码文件头，检查容器、首块和声明长度。完整图像由阅读器在实际显示时解码。 */
function isWebp(data: string): boolean {
  const padding = data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0;
  const size = (data.length / 4) * 3 - padding;
  if (
    data.length % 4 !== 0 ||
    size < 26 ||
    size > MAX_IMAGE_BYTES ||
    size % 2 !== 0 ||
    !/^[A-Za-z0-9+/]+={0,2}$/.test(data)
  )
    return false;

  const header = atob(data.slice(0, 40));
  const uint32 = (i: number) => {
    const n =
      header.charCodeAt(i) |
      (header.charCodeAt(i + 1) << 8) |
      (header.charCodeAt(i + 2) << 16) |
      (header.charCodeAt(i + 3) << 24);
    return n >>> 0;
  };
  if (header.slice(0, 4) !== 'RIFF' || uint32(4) + 8 !== size || header.slice(8, 12) !== 'WEBP')
    return false;
  const chunk = uint32(16);
  if (20 + chunk + (chunk % 2) > size) return false;
  switch (header.slice(12, 16)) {
    case 'VP8 ':
      return chunk >= 10 && header.slice(23, 26) === '\x9d\x01\x2a';
    case 'VP8L':
      return chunk >= 5 && header.charCodeAt(20) === 0x2f;
    case 'VP8X':
      return chunk === 10 && size > 30;
    default:
      return false;
  }
}

function validDimensions(width: number, height: number) {
  return (
    Number.isInteger(width) &&
    Number.isInteger(height) &&
    width > 0 &&
    height > 0 &&
    width <= 8192 &&
    height <= 8192 &&
    width * height <= 16777216
  );
}

/** ZIP 导入和旧包迁移共用，按 WebP 的三种首块读取画布，避免导入时解码全图库。 */
export function webpDimensions(bytes: Uint8Array): { width: number; height: number } | undefined {
  if (bytes.length < 26 || bytes.length > MAX_IMAGE_BYTES || bytes.length % 2) return;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = (offset: number) => String.fromCharCode(...bytes.subarray(offset, offset + 4));
  if (tag(0) !== 'RIFF' || tag(8) !== 'WEBP' || view.getUint32(4, true) + 8 !== bytes.length)
    return;
  const size = view.getUint32(16, true);
  if (size + 20 + (size % 2) > bytes.length) return;
  let width: number, height: number;
  switch (tag(12)) {
    case 'VP8 ':
      if (size < 10 || bytes[23] !== 157 || bytes[24] !== 1 || bytes[25] !== 42) return;
      width = view.getUint16(26, true) & 0x3fff;
      height = view.getUint16(28, true) & 0x3fff;
      break;
    case 'VP8L': {
      if (size < 5 || bytes[20] !== 47) return;
      const bits = view.getUint32(21, true);
      width = (bits & 0x3fff) + 1;
      height = ((bits >>> 14) & 0x3fff) + 1;
      break;
    }
    case 'VP8X':
      if (size !== 10 || bytes.length <= 30) return;
      width = (view.getUint32(24, true) & 0xffffff) + 1;
      height = (view.getUint32(27, true) & 0xffffff) + 1;
      break;
    default:
      return;
  }
  if (validDimensions(width, height)) return { width, height };
}

export function isNovelBackgroundSection(
  value: unknown,
  format?: unknown,
): value is NovelBackground[] {
  if (!isNovelBackgroundCatalog(value) || (format !== undefined && format !== 2)) return false;
  if (format === 2) {
    return value.every((meta) => {
      const row = meta as NovelBackground;
      return (
        !('webp' in row) &&
        typeof row.sha256 === 'string' &&
        /^[a-f0-9]{64}$/.test(row.sha256) &&
        Number.isInteger(row.bytes) &&
        row.bytes >= 26 &&
        row.bytes <= MAX_IMAGE_BYTES &&
        row.bytes % 2 === 0 &&
        validDimensions(row.width, row.height)
      );
    });
  }
  let total = 0;
  for (const row of value) {
    if ('sha256' in row || !('webp' in row) || typeof row.webp !== 'string') return false;
    total += row.webp.length;
    if (total > MAX_SECTION_BASE64 || !isWebp(row.webp)) return false;
  }
  return true;
}
