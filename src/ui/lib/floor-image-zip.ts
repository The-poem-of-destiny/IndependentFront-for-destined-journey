import { getSceneImageBlob, getSceneImages } from '@engine/persistence/database';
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

/** 单独打包本档保留的原图。清单只列重画和辨认图片所需字段，排除服务配置。 */
export async function floorImageZip(saveId: string) {
  const rows = (await getSceneImages(saveId)).filter(
    (item) => item.status === 'done' && !item.blobDropped,
  );
  if (!rows.length) throw new Error('本档没有可导出的图片文件。');
  rows.sort((a, b) => a.turn - b.turn || a.createdAt - b.createdAt);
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
    const bytes = new Uint8Array(await image.arrayBuffer());
    if (row.hash && (await hashMediaBytes(bytes)) !== row.hash)
      throw new Error('图片内容与记录不符，无法打包。');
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
      positive: row.positive,
      negative: row.negative,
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
