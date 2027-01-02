import { shallowRef } from 'vue';
import type { ContentPack } from '@engine/types/types-content';

// 背景是公开的可选资源。迁移失败不锁住内容包，保留错误以便在素材页提示补装。
export const backgroundMigrationError = shallowRef('');
const jobs = new WeakMap<ContentPack, Promise<void>>();
export function migrateActiveBackgrounds(pack?: ContentPack) {
  const rows = pack?.novelBackgrounds;
  if (!pack || !rows?.[0]?.webp) return;
  const previous = jobs.get(pack);
  if (previous) return previous;
  const digest = pack.sectionHashes?.novelBackgrounds;
  const job = import('./background-library')
    .then(({ migrateLegacyBackgrounds }) =>
      migrateLegacyBackgrounds(rows, digest ? pack.packId + ':' + digest : undefined),
    )
    .then(() => {
      backgroundMigrationError.value = '';
    })
    .catch((err: unknown) => {
      jobs.delete(pack);
      backgroundMigrationError.value = err instanceof Error ? err.message : '背景迁移未完成';
    });
  jobs.set(pack, job);
  return job;
}
