import type { NovelBackground } from '../types/types-content';

type BackgroundMeta = Omit<NovelBackground, 'webp'>;
const MAX_IMAGE_BYTES = 2 * 1024 * 1024;
const MAX_SECTION_BASE64 = 72 * 1024 * 1024;
const label = /^\p{Script=Han}{2,12}$/u;

/** 开发目录和发行包采用同一套标识、标签与取景约束。 */
function isNovelBackgroundMeta(value: unknown): value is BackgroundMeta {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const row = value as Partial<BackgroundMeta>;
  return (
    typeof row.id === 'string' &&
    row.id.length <= 64 &&
    row.id !== 'neutral' &&
    /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(row.id) &&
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
  if (!Array.isArray(value) || value.length > 256) return false;
  const ids = new Set<string>();
  const tags = new Set<string>();
  for (const row of value) {
    if (!isNovelBackgroundMeta(row) || ids.has(row.id) || tags.has(row.tag)) return false;
    ids.add(row.id);
    tags.add(row.tag);
  }
  return true;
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

export function isNovelBackgroundSection(value: unknown): value is NovelBackground[] {
  if (!isNovelBackgroundCatalog(value)) return false;
  let total = 0;
  for (const row of value) {
    if (!('webp' in row) || typeof row.webp !== 'string') return false;
    total += row.webp.length;
    if (total > MAX_SECTION_BASE64 || !isWebp(row.webp)) return false;
  }
  return true;
}
