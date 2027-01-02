import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { strToU8, zipSync } from 'fflate';
import { hashMediaBytes } from '@engine/assets/media-hash';
import { getDatabase, clearAllData, exportAllData } from '@engine/persistence/database';
import {
  backgroundRevision,
  backgroundStatus,
  cleanupBackgrounds,
  importBackgroundZip,
  loadBackgroundBlob,
  migrateLegacyBackgrounds,
} from '@ui/lib/background-library';
import { background, pixel } from '../../helpers/novel-backgrounds';
import { readAssetZip } from '@ui/lib/asset-zip';

const webp = Uint8Array.from(atob(pixel), (s) => s.charCodeAt(0));
const old = [background('lake', '湖畔')];
const row = {
  id: 'lake',
  tag: '湖畔',
  group: '测试布景',
  portraitX: 50,
  daylight: false,
  sha256: '',
  bytes: webp.length,
  width: 1,
  height: 1,
};
const other = { ...row, sha256: '0'.repeat(64), id: 'sea', tag: '海面' };

function zip(files: Record<string, Uint8Array> = { '01-lake.webp': webp }) {
  return new Blob([zipSync(files, { level: 0 }).slice()]);
}

beforeEach(async () => {
  await clearAllData();
  row.sha256 = (await hashMediaBytes(webp))!;
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('独立背景素材库', () => {
  it('防止把网盘背景包误导入角色头像库', async () => {
    const file = zip({
      'manifest.json': strToU8(
        JSON.stringify({ formatVersion: 1, files: [{ path: 'backgrounds/lake.webp' }] }),
      ),
      'backgrounds/lake.webp': webp,
    });
    await expect(readAssetZip(file)).rejects.toThrow('背景素材');
    expect((await importBackgroundZip(file, [row])).added).toBe(1);
  });
  it('新包、无清单补丁按字节匹配，不采信 ZIP 清单，同图多景只占一份空间', async () => {
    const rows = [row, { ...row, id: 'same' }, other];
    const onProgress = vi.fn();
    const revision = backgroundRevision.value;
    const file = zip({
      'manifest.json': strToU8(JSON.stringify({ backgrounds: [other] })),
      'backgrounds/wrong-name.webp': webp,
      '01-lake.webp': webp,
      'backgrounds/sea.webp': new Uint8Array(webp.length),
    });
    expect(await importBackgroundZip(file, rows, { onProgress })).toEqual({
      added: 1,
      skipped: 1,
      rejected: 1,
    });
    expect(onProgress).toHaveBeenLastCalledWith(3, 3);
    expect(await importBackgroundZip(zip(), rows)).toEqual({ added: 0, skipped: 1, rejected: 0 });
    expect(backgroundRevision.value).toBe(revision + 1);
    expect(await backgroundStatus(rows, true)).toEqual({
      installed: 2,
      missingBytes: webp.length,
      usedBytes: webp.length,
      unused: 0,
      unusedFiles: [],
      available: [row.sha256],
    });
    expect((await loadBackgroundBlob(row.sha256))?.type).toBe('image/webp');
    expect(await loadBackgroundBlob(other.sha256)).toBeUndefined();
    const db = getDatabase();
    expect(await db.assetBlobs.count()).toBe(0);
    expect(await db.libraryAssetBlobs.count()).toBe(1);
    const backup = await exportAllData();
    expect(backup).not.toHaveProperty('libraryAssetMeta');
    expect(backup).not.toHaveProperty('libraryAssetBlobs');
  });

  it('拒绝与索引大小、画布不符及伪造的 WebP，无法校验时禁止写入', async () => {
    for (const overrides of [{ width: 2 }, { height: 2 }, { bytes: 40 }]) {
      expect(await importBackgroundZip(zip(), [{ ...row, ...overrides }])).toMatchObject({
        rejected: 1,
      });
    }
    const invalid = new Uint8Array(webp.length);
    const sha256 = (await hashMediaBytes(invalid))!;
    expect(
      await importBackgroundZip(zip({ 'fake.webp': invalid }), [{ ...row, sha256 }]),
    ).toMatchObject({ rejected: 1 });
    vi.stubGlobal('crypto', undefined);
    await expect(importBackgroundZip(zip(), [row])).rejects.toThrow('SHA-256');
    expect(await getDatabase().libraryAssetMeta.count()).toBe(0);
  });

  it('旧包迁移并发合并，重启跳过解码，缺图后补建，不动原包', async () => {
    const checkpoint = 'test:section';
    const decode = vi.spyOn(globalThis, 'atob');
    const first = migrateLegacyBackgrounds(old, checkpoint);
    expect(migrateLegacyBackgrounds(old, checkpoint)).toBe(first);
    expect(await first).toBe(1);
    expect(await migrateLegacyBackgrounds([...old], checkpoint)).toBe(0);
    expect(decode).toHaveBeenCalledTimes(1);
    await getDatabase().libraryAssetBlobs.delete(row.sha256);
    expect((await backgroundStatus([row])).installed).toBe(0);
    expect(await migrateLegacyBackgrounds([...old], checkpoint)).toBe(1);
    expect((await backgroundStatus([row])).installed).toBe(1);
    expect(old[0]?.webp).toBe(pixel);
    expect(
      await migrateLegacyBackgrounds([{ ...old[0]!, webp: 'invalid!', sha256: undefined }]),
    ).toBe(0);
    expect(await migrateLegacyBackgrounds([row])).toBe(0);
  });

  it('校验能发现等长损坏，标记在刷新后保留，再导入可修复', async () => {
    await importBackgroundZip(zip(), [row]);
    await getDatabase().libraryAssetBlobs.put({
      sha256: row.sha256,
      blob: new Blob([new Uint8Array(webp.length)]),
    });
    expect((await backgroundStatus([row], true)).available).toEqual([]);
    expect((await backgroundStatus([row])).installed).toBe(0);
    expect(await loadBackgroundBlob(row.sha256)).toBeUndefined();
    expect((await importBackgroundZip(zip(), [row])).added).toBe(1);
    expect((await backgroundStatus([row], true)).installed).toBe(1);
  });

  it('清理只能显式确认有效索引的未使用图，保留玩家素材', async () => {
    const db = getDatabase();
    await db.assetBlobs.put({ id: row.sha256, blob: new Blob([webp]) });
    await importBackgroundZip(zip(), [row]);
    expect((await backgroundStatus([other])).unused).toBe(1);
    expect(await cleanupBackgrounds([other])).toBe(1);
    const confirmed = (await backgroundStatus([other])).unusedFiles;
    await expect(cleanupBackgrounds([], { apply: true, confirmed })).rejects.toThrow('索引');
    await expect(cleanupBackgrounds(old, { apply: true, confirmed })).rejects.toThrow('旧版');
    expect(await cleanupBackgrounds([row], { apply: true, confirmed })).toBe(0);
    expect(await cleanupBackgrounds([other], { apply: true, confirmed: [] })).toBe(0);
    expect(
      await cleanupBackgrounds([other], {
        apply: true,
        confirmed: [{ sha256: row.sha256, importedAt: 0 }],
      }),
    ).toBe(0);
    expect(await db.libraryAssetBlobs.count()).toBe(1);
    expect(await cleanupBackgrounds([other], { apply: true, confirmed })).toBe(1);
    expect(await db.libraryAssetBlobs.count()).toBe(0);
    expect(await db.libraryAssetMeta.count()).toBe(0);
    expect(await db.assetBlobs.count()).toBe(1);
  });

  it('中途取消或空间不足均无半笔数据，可重试', async () => {
    const db = getDatabase();
    const controller = new AbortController();
    const task = importBackgroundZip(zip(), [row], {
      signal: controller.signal,
      onProgress: () => controller.abort(),
    });
    await expect(task).rejects.toThrow('取消');
    expect(await db.libraryAssetMeta.count()).toBe(0);
    vi.spyOn(db.libraryAssetBlobs, 'bulkPut').mockImplementationOnce(() => {
      throw new DOMException('quota', 'QuotaExceededError');
    });
    await expect(importBackgroundZip(zip(), [row])).rejects.toThrow('空间不足');
    expect(await db.libraryAssetMeta.count()).toBe(0);
    expect(await db.libraryAssetBlobs.count()).toBe(0);
    expect((await importBackgroundZip(zip(), [row])).added).toBe(1);
  });

  it('拒绝过多空文件，体积限制不能被空文件绕过', async () => {
    const entries = Array.from({ length: 2001 }, (_, i) => [i + '.webp', new Uint8Array()]);
    await expect(importBackgroundZip(zip(Object.fromEntries(entries)), [row])).rejects.toThrow(
      '条目',
    );
  });
});
