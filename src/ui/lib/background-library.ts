import { shallowRef } from 'vue';
import { webpDimensions } from '@engine/content/novel-backgrounds';
import {
  deleteLibraryAssets,
  libraryBlob,
  libraryInventory,
  markLibraryAssetInvalid,
  putLibraryAssets,
  type LibraryAssetMeta,
} from '@engine/persistence/background-library';
import type { NovelBackground } from '@engine/types/types-content';
import { readAssetZip } from './asset-zip';
import { hashMediaBlob, hashMediaBytes, isMediaHashAvailable } from './media-hash';

type Rows = readonly NovelBackground[];
type Indexed = Extract<NovelBackground, { sha256: string }>;
type Item = { meta: LibraryAssetMeta; blob: Blob };
type ImportOptions = {
  signal?: AbortSignal;
  onProgress?: (done: number, total: number) => void;
};
const MAX_ARCHIVE = 512 * 1024 * 1024;
const MAX_IMAGE = 2 * 1024 * 1024;
const hashError = '无法校验背景图的 SHA-256，请在 HTTPS 或本机环境中重试。';
export const backgroundRevision = shallowRef(0);
export const loadBackgroundBlob = libraryBlob;

// 一次只准备一个压缩包。也使同页的导入、迁移、完整性校验和清理互不穿插。
let pending = Promise.resolve();
function serial<T>(task: () => Promise<T>): Promise<T> {
  const result = pending.then(task);
  pending = result.then(
    () => undefined,
    () => undefined,
  );
  return result;
}

function indexed(rows: Rows) {
  const map = new Map<string, Indexed>();
  for (const row of rows) {
    if (!row.sha256) throw new Error('旧版内容包已内嵌背景，请先更新内容包。');
    map.set(row.sha256, row);
  }
  return map;
}

function matches(a: LibraryAssetMeta, b: Pick<Indexed, 'bytes' | 'width' | 'height'>) {
  return a.bytes === b.bytes && a.width === b.width && a.height === b.height;
}

function checkCancelled(signal?: AbortSignal) {
  if (signal?.aborted) throw new Error('导入已取消');
}

/** 缺失或已损坏的同名 Blob 要能原位修复。校验能力不可用时绝不降级为信任文件名。 */
async function validStored(meta: LibraryAssetMeta) {
  const blob = await libraryBlob(meta.sha256);
  if (!blob) return false;
  const hash = await hashMediaBlob(blob);
  if (!hash) throw new Error(hashError);
  return hash === meta.sha256;
}

function quotaExceeded(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  if ('name' in error && error.name === 'QuotaExceededError') return true;
  return 'failures' in error && Array.isArray(error.failures) && error.failures.some(quotaExceeded);
}

async function save(items: Item[], signal?: AbortSignal, migrated?: LibraryAssetMeta['migrated']) {
  checkCancelled(signal);
  if (!items.length && !migrated) return;
  try {
    await putLibraryAssets(items, signal, migrated);
  } catch (error) {
    if (quotaExceeded(error))
      throw new Error('本地存储空间不足，本次导入已撤销。请释放空间或分批导入。');
    throw error;
  }
  if (items.length) backgroundRevision.value++;
}

function item(sha256: string, bytes: Uint8Array, size: { width: number; height: number }): Item {
  return {
    meta: {
      sha256,
      bytes: bytes.length,
      width: size.width,
      height: size.height,
      importedAt: Date.now(),
    },
    blob: new Blob([bytes.slice()], { type: 'image/webp' }),
  };
}

/** 官方包、增量包和无清单的 WebP ZIP 共用此入口。仅信任已安装内容包的索引。 */
export function importBackgroundZip(file: Blob, rows: Rows, options: ImportOptions = {}) {
  return serial(async () => {
    const expected = indexed(rows);
    if (!expected.size) throw new Error('请先安装带背景索引的内容包。');
    if (file.size > MAX_ARCHIVE) throw new Error('单个背景压缩包不能超过 512 MiB，请分批导入。');
    if (!isMediaHashAvailable()) throw new Error(hashError);
    const zip = await readAssetZip(file, {
      backgroundLibrary: true,
      signal: options.signal,
      onProgress: options.onProgress,
      maxEntries: 2000,
      maxEntryBytes: MAX_IMAGE,
      maxAudioEntryBytes: MAX_IMAGE,
      maxTotalBytes: MAX_ARCHIVE,
    });
    if (zip.warnings.includes('hash-unavailable')) throw new Error(hashError);
    const { meta } = await libraryInventory();
    const additions: Item[] = [];
    const accepted = new Set<string>();
    let rejected = 0;
    for (const { hash, bytes } of zip.entries) {
      checkCancelled(options.signal);
      const row = hash && expected.get(hash);
      const dimensions = webpDimensions(bytes);
      if (
        !row ||
        !dimensions ||
        row.bytes !== bytes.length ||
        dimensions.width !== row.width ||
        dimensions.height !== row.height
      ) {
        rejected++;
        continue;
      }
      if (accepted.has(row.sha256)) continue;
      accepted.add(row.sha256);
      const previous = meta.get(row.sha256);
      if (previous && matches(previous, row) && (await validStored(previous))) continue;
      additions.push(item(row.sha256, bytes, dimensions));
    }
    if (!zip.entries.length) throw new Error('压缩包中没有可导入的背景图。');
    await save(additions, options.signal);
    return {
      added: additions.length,
      skipped: zip.entries.length - additions.length - rejected,
      rejected,
    };
  });
}

// 同一份已解锁旧包可从启动、升级两处触发。只在迁移期间共享任务，失败后允许重试。
const migrations = new WeakMap<Rows, Promise<number>>();
export function migrateLegacyBackgrounds(rows: Rows, checkpoint?: string) {
  const running = migrations.get(rows);
  if (running) return running;
  const task = serial(async () => {
    if (!rows.some((row) => row.webp)) return 0;
    const { meta, hashes } = await libraryInventory();
    if (checkpoint) {
      for (const { migrated } of meta.values()) {
        if (
          migrated?.checkpoint === checkpoint &&
          migrated.hashes.every(
            (hash) => hashes.has(hash) && meta.has(hash) && !meta.get(hash)?.invalid,
          )
        )
          return 0;
      }
    }
    const additions = new Map<string, Item>();
    const section = new Set<string>();
    for (const row of rows) {
      if (!row.webp) continue;
      let raw: string;
      try {
        raw = atob(row.webp);
      } catch {
        continue;
      }
      const bytes = new Uint8Array(raw.length);
      for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
      const dimensions = webpDimensions(bytes);
      if (!dimensions) continue;
      const hash = await hashMediaBytes(bytes);
      if (!hash) throw new Error(hashError);
      section.add(hash);
      const previous = meta.get(hash);
      if (
        previous &&
        !previous.invalid &&
        hashes.has(hash) &&
        matches(previous, { ...dimensions, bytes: bytes.length })
      )
        continue;
      additions.set(hash, item(hash, bytes, dimensions));
    }
    const migrated = checkpoint && section.size ? { checkpoint, hashes: [...section] } : undefined;
    await save([...additions.values()], undefined, migrated);
    return additions.size;
  }).finally(() => migrations.delete(rows));
  migrations.set(rows, task);
  return task;
}

export function backgroundStatus(rows: Rows, verify = false) {
  return serial(async () => {
    const expected = indexed(rows);
    const { meta, hashes } = await libraryInventory();
    const available = new Set<string>();
    const unusedFiles: { sha256: string; importedAt: number }[] = [];
    let usedBytes = 0,
      missingBytes = 0,
      invalidated = false;
    for (const entry of meta.values()) {
      if (hashes.has(entry.sha256)) usedBytes += entry.bytes;
      if (!expected.has(entry.sha256))
        unusedFiles.push({ sha256: entry.sha256, importedAt: entry.importedAt });
    }
    for (const [hash, row] of expected) {
      const entry = meta.get(hash);
      if (entry && !entry.invalid && hashes.has(hash) && matches(entry, row)) {
        if (!verify || (await validStored(entry))) {
          available.add(hash);
          continue;
        }
        await markLibraryAssetInvalid(entry);
        invalidated = true;
      }
      missingBytes += row.bytes;
    }
    if (invalidated) backgroundRevision.value++;
    // 同一张图可服务多个场景。覆盖率按场景计，空间和缺失字节只算一次。
    const installed = rows.filter((row) => row.sha256 && available.has(row.sha256)).length;
    return {
      installed,
      missingBytes,
      usedBytes,
      unused: unusedFiles.length,
      unusedFiles,
      available: [...available],
    };
  });
}

/** 只能在有明确索引时清理。预览和确认均只针对独立库，不触及玩家自定义素材。 */
export function cleanupBackgrounds(
  rows: Rows,
  options?: { apply: true; confirmed: { sha256: string; importedAt: number }[] },
) {
  return serial(async () => {
    const expected = indexed(rows);
    if (!expected.size) throw new Error('当前没有可用于清理的背景索引。');
    if (!options?.apply) {
      const { meta } = await libraryInventory();
      return [...meta.keys()].filter((hash) => !expected.has(hash)).length;
    }
    const removed = await deleteLibraryAssets(
      options.confirmed.filter((file) => !expected.has(file.sha256)),
    );
    if (removed) backgroundRevision.value++;
    return removed;
  });
}
