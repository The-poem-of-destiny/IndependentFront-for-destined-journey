import { getDatabase } from './database';

/** 独立素材库只记本机文件，不持有内容包的地名、场景编号或取景数据。 */
export interface LibraryAssetMeta {
  sha256: string;
  bytes: number;
  width: number;
  height: number;
  importedAt: number;
  invalid?: boolean;
  /** 旧包首张图携带整节迁移回执，卸载任一图后可按主键发现缺失。 */
  migrated?: { checkpoint: string; hashes: string[] };
}

export interface LibraryAssetBlob {
  sha256: string;
  blob: Blob;
}

/** 列目录只读元数据和主键。即使某个 Blob 缺失，也能让补装器发现。 */
export async function libraryInventory() {
  const db = getDatabase();
  return db.transaction('r', db.libraryAssetMeta, db.libraryAssetBlobs, async () => {
    const meta = await db.libraryAssetMeta.toArray();
    const hashes = await db.libraryAssetBlobs.toCollection().primaryKeys();
    return { meta: new Map(meta.map((row) => [row.sha256, row])), hashes: new Set(hashes) };
  });
}

export async function libraryBlob(hash: string) {
  const db = getDatabase();
  return db.transaction('r', db.libraryAssetMeta, db.libraryAssetBlobs, async () => {
    const meta = await db.libraryAssetMeta.get(hash);
    if (!meta || meta.invalid) return;
    const blob = (await db.libraryAssetBlobs.get(hash))?.blob;
    return blob?.size === meta.bytes ? blob : undefined;
  });
}

/** 校验时可能有另一个标签页正在修复，不给新一批写入打上旧标记。 */
export async function markLibraryAssetInvalid(meta: LibraryAssetMeta) {
  const db = getDatabase();
  await db.transaction('rw', db.libraryAssetMeta, async () => {
    const current = await db.libraryAssetMeta.get(meta.sha256);
    if (current?.importedAt === meta.importedAt)
      await db.libraryAssetMeta.update(meta.sha256, { invalid: true });
  });
}

/** 校验和计算摘要在事务外完成。配额不足或取消时整批回滚，保留已安装的图库。 */
export async function putLibraryAssets(
  items: { meta: LibraryAssetMeta; blob: Blob }[],
  signal?: AbortSignal,
  migrated?: LibraryAssetMeta['migrated'],
) {
  const db = getDatabase();
  await db.transaction('rw', db.libraryAssetMeta, db.libraryAssetBlobs, async () => {
    const check = () => {
      if (signal?.aborted) throw new Error('导入已取消');
    };
    check();
    await db.libraryAssetMeta.bulkPut(items.map(({ meta }) => meta));
    check();
    await db.libraryAssetBlobs.bulkPut(
      items.map(({ meta, blob }) => ({ sha256: meta.sha256, blob })),
    );
    if (migrated) await db.libraryAssetMeta.update(migrated.hashes[0]!, { migrated });
    check();
  });
}

export async function deleteLibraryAssets(
  confirmed: Pick<LibraryAssetMeta, 'sha256' | 'importedAt'>[],
) {
  const db = getDatabase();
  return db.transaction('rw', db.libraryAssetMeta, db.libraryAssetBlobs, async () => {
    const current = await db.libraryAssetMeta.bulkGet(confirmed.map((file) => file.sha256));
    const hashes = confirmed
      .filter((file, index) => current[index]?.importedAt === file.importedAt)
      .map((file) => file.sha256);
    await db.libraryAssetMeta.bulkDelete(hashes);
    await db.libraryAssetBlobs.bulkDelete(hashes);
    return hashes.length;
  });
}
