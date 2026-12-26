import { getSceneImageBlob, getSceneImages } from '@engine/persistence/database';
import { isProtectedContentInstalled } from '@engine/content/pack-runtime';
import { isStrictPackVerificationEnabled } from '@engine/content/pack-policy-runtime';
import { checkFloorValues } from '@engine/turn/floor-backup';
import { hashMediaBytes } from './media-hash';
import { ASSET_ZIP_MAX_TOTAL_BYTES, writeAssetZip, type AssetZipWriteEntry } from './asset-zip';

const extensions = new Map([
  ['image/png', 'png'],
  ['image/jpeg', 'jpg'],
  ['image/webp', 'webp'],
  ['image/avif', 'avif'],
  ['image/gif', 'gif'],
]);

const PNG_SIGNATURE = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const STRIPPED_PNG_CHUNKS = new Set(['tEXt', 'iTXt', 'zTXt']);

/**
 * 纯字节级剥离 PNG 文本元数据块（`tEXt` / `iTXt` / `zTXt`），不重压缩、不损画质。
 * 用于防止 NovelAI / ComfyUI 嵌入 PNG 文本块的受保护方言提示词随下载外泄。
 * 非 PNG 或块结构异常时原样返回，避免破坏图像字节。
 */
export function stripPngTextMetadata(bytes: Uint8Array): Uint8Array {
  if (bytes.length < 8) return bytes;
  for (let i = 0; i < 8; i++) {
    if (bytes[i] !== PNG_SIGNATURE[i]) return bytes;
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const kept: Uint8Array[] = [bytes.subarray(0, 8)];
  let total = 8;
  let removed = false;
  let offset = 8;
  while (offset + 12 <= bytes.length) {
    const length = view.getUint32(offset, false);
    const chunkEnd = offset + 12 + length;
    if (chunkEnd > bytes.length) return bytes;
    const type = String.fromCharCode(
      bytes[offset + 4]!,
      bytes[offset + 5]!,
      bytes[offset + 6]!,
      bytes[offset + 7]!,
    );
    if (STRIPPED_PNG_CHUNKS.has(type)) {
      removed = true;
    } else {
      const slice = bytes.subarray(offset, chunkEnd);
      kept.push(slice);
      total += slice.length;
    }
    offset = chunkEnd;
    if (type === 'IEND') break;
  }
  if (!removed || offset !== bytes.length) return bytes;
  const out = new Uint8Array(total);
  let pos = 0;
  for (const part of kept) {
    out.set(part, pos);
    pos += part.length;
  }
  return out;
}

/** 单独打包本档保留的原图。清单只列重画和辨认图片所需字段，排除服务配置与受保护方言底座。 */
export async function floorImageZip(saveId: string) {
  const rows = (await getSceneImages(saveId)).filter(
    (item) => item.status === 'done' && !item.blobDropped,
  );
  if (!rows.length) throw new Error('本档没有可导出的图片文件。');
  rows.sort((a, b) => a.turn - b.turn || a.createdAt - b.createdAt);
  const redactDialect = isProtectedContentInstalled() || isStrictPackVerificationEnabled();
  const entries: AssetZipWriteEntry[] = [];
  const manifest = [];
  let total = 0;
  for (const [i, row] of rows.entries()) {
    const image = await getSceneImageBlob(row.id);
    if (!image || (row.bytes !== undefined && row.bytes !== image.size))
      throw new Error('图片文件缺失或大小已变化，请核对图鉴后重试。');
    total += image.size;
    if (total > ASSET_ZIP_MAX_TOTAL_BYTES)
      throw new Error('插画总大小超过 ZIP 打包上限，请在图鉴中逐张导出。');
    const ext = extensions.get(image.type || row.mime || '');
    if (!ext) throw new Error('图片格式无法确认，请在图鉴中逐张导出。');
    const rawBytes = new Uint8Array(await image.arrayBuffer());
    if (row.hash && (await hashMediaBytes(rawBytes)) !== row.hash)
      throw new Error('图片内容与记录不符，无法打包。');
    const bytes = ext === 'png' ? stripPngTextMetadata(rawBytes) : rawBytes;
    const title =
      Array.from(row.title.replace(/[^\p{L}\p{N}_-]/gu, '_'))
        .slice(0, 48)
        .join('') || '插画';
    const name = row.turn + '_' + title + '_' + (i + 1) + '.' + ext;
    entries.push({ name, bytes });
    manifest.push({
      file: name,
      turn: row.turn,
      messageId: row.messageId,
      title: row.title,
      description: row.description,
      ...(redactDialect
        ? { scenePrompt: row.editedScenePrompt ?? row.scenePrompt }
        : { positive: row.positive, negative: row.negative }),
      model: row.model,
      seed: row.seed,
    });
  }
  checkFloorValues(manifest);
  entries.push({
    name: 'manifest.json',
    bytes: new TextEncoder().encode(JSON.stringify(manifest, null, 2)),
  });
  return writeAssetZip(entries);
}
