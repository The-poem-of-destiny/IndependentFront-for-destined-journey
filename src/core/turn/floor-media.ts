import Dexie from 'dexie';
import { z } from 'zod';
import { APPEARANCE_SLOT_ORDER } from '../character/character-appearance';
import { isProtectedContentInstalled } from '../content/pack-runtime';
import { isStrictPackVerificationEnabled } from '../content/pack-policy-runtime';
import { deepEqualVars } from '../ejs/ejs-vars-diff';
import { characterAppearanceKey, getDatabase } from '../persistence/database';
import type {
  CharacterSessionAppearance,
  SceneImageRecord,
  SceneImageBlobRecord,
} from '../types/types-image';

/** 图鉴只迁移可重画的记录，角色只迁移本档差量。全局图像预设、连接和字节不属于单档 JSON。 */
export type FloorMedia = {
  sceneImages: SceneImageRecord[];
  characterAppearances: CharacterSessionAppearance[];
};

const key = z.string().min(1);
const text = z.string();
const index = z.int().nonnegative();
const flag = z.boolean().optional();
const warning = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('missing-preset'), name: text }),
  z.strictObject({ kind: z.literal('characters-truncated'), dropped: z.array(text) }),
]);
const image = z.strictObject({
  id: key,
  saveId: key,
  messageId: key,
  anchorKind: z.enum(['marker', 'message-end']),
  occurrence: index,
  take: index,
  turn: index,
  provider: z.enum(['novelai', 'comfyui']).optional(),
  dialectId: text.optional(),
  status: z.enum(['queued', 'generating', 'done', 'failed']),
  source: z.enum(['manual', 'auto']),
  title: text,
  description: text,
  favorite: flag,
  pinned: flag,
  intent: text,
  scenePrompt: text,
  sceneNegative: text,
  editedScenePrompt: text.optional(),
  characters: z.array(text),
  rating: z.enum(['general', 'sensitive', 'questionable', 'explicit']),
  positive: text,
  negative: text,
  model: text,
  seed: z.number().optional(),
  // 出图端只保存简化参数。工作流和请求头不属于配方。
  params: z.strictObject({
    width: z.number().optional(),
    height: z.number().optional(),
    steps: z.number().optional(),
    scale: z.number().optional(),
    sampler: text.optional(),
    noise_schedule: text.optional(),
    ucPreset: z.number().optional(),
    n_samples: z.number().optional(),
    params_version: z.number().optional(),
    workflow: z.enum(['builtin', 'custom']).optional(),
  }),
  mime: text.optional(),
  bytes: index.optional(),
  hash: text.optional(),
  blobDropped: flag,
  composeWarnings: z.array(warning).optional(),
  error: text.optional(),
  errorKind: z
    .enum([
      'prompt-agent',
      'auth',
      'payment',
      'rate-limit',
      'bad-request',
      'upstream',
      'network',
      'aborted',
      'bad-response',
      'workflow',
      'execution',
    ])
    .optional(),
  createdAt: index,
  startedAt: index.optional(),
});
const appearance = z.strictObject({
  key,
  saveId: key,
  name: key,
  updatedAt: index,
  patch: z.partialRecord(z.enum(APPEARANCE_SLOT_ORDER), text),
});
const schema = z.strictObject({
  sceneImages: z.array(image),
  characterAppearances: z.array(appearance),
});

export function checkFloorMedia(
  value: unknown,
  saveId: string,
  parents: ReadonlyMap<string, string | null>,
) {
  const result = schema.safeParse(value);
  if (!result.success) throw new Error('插画或外貌备份格式无效');
  const images = new Set<string>();
  const keys = new Set<string>();
  for (const item of result.data.sceneImages) {
    if (
      item.saveId !== saveId ||
      images.has(item.id) ||
      !parents.has(item.messageId) ||
      (item.status === 'done' && item.blobDropped !== true)
    )
      throw new Error('插画标识或所属楼层无效');
    images.add(item.id);
  }
  for (const item of result.data.characterAppearances) {
    if (
      item.saveId !== saveId ||
      keys.has(item.key) ||
      item.key !== characterAppearanceKey(saveId, item.name)
    )
      throw new Error('角色外貌标识或所属存档无效');
    keys.add(item.key);
  }
}

export function mediaForBackup(media: FloorMedia): FloorMedia | undefined {
  if (!media.sceneImages.length && !media.characterAppearances.length) return;
  const redactDialect = isProtectedContentInstalled() || isStrictPackVerificationEnabled();
  return {
    sceneImages: media.sceneImages.map((record) => ({
      ...record,
      ...(record.status === 'done' ? { blobDropped: true } : {}),
      ...(redactDialect ? { positive: '', negative: '' } : {}),
    })),
    characterAppearances: media.characterAppearances,
  };
}

export function restoredMedia(
  media: FloorMedia,
  saveId: string,
  ids: ReadonlyMap<string, string>,
): FloorMedia {
  return {
    sceneImages: media.sceneImages.map((item) => ({
      ...item,
      id: crypto.randomUUID(),
      saveId,
      messageId: ids.get(item.messageId)!,
      ...(['queued', 'generating'].includes(item.status)
        ? {
            status: 'failed' as const,
            errorKind: 'aborted' as const,
            error: '原会话已结束，请手动重试。',
          }
        : {}),
    })),
    characterAppearances: media.characterAppearances.map((item) => ({
      ...item,
      saveId,
      key: characterAppearanceKey(saveId, item.name),
    })),
  };
}

async function readRows(saveId: string): Promise<FloorMedia> {
  const db = getDatabase();
  return {
    sceneImages: await db.sceneImages.where('saveId').equals(saveId).toArray(),
    characterAppearances: await db.characterAppearances.where('saveId').equals(saveId).toArray(),
  };
}

export function readFloorMedia(saveId: string) {
  const db = getDatabase();
  return db.transaction('r', db.sceneImages, db.characterAppearances, async () => readRows(saveId));
}

type MediaChange = { remove: FloorMedia } | { restore: FloorMedia };

/**
 * 两个 IndexedDB 数据库没有共享事务。楼层写锁和事务仍有效时才提交媒体变更。
 * 媒体失败直接中止楼层事务。若随后楼层提交失败，按原标识补偿，只撤回本次变更。
 */
export async function withFloorMedia(
  saveId: string,
  change: MediaChange,
  write: (apply: () => Promise<void>) => Promise<void>,
) {
  const db = getDatabase();
  const remove = 'remove' in change;
  const rows = remove ? change.remove : change.restore;
  const ids = rows.sceneImages.map((image) => image.id);
  const keys = rows.characterAppearances.map((item) => item.key);
  let blobs: SceneImageBlobRecord[] = [];
  let applied = false;
  const mutate = (deleting: boolean, undo: boolean) =>
    db.transaction(
      'rw!',
      [db.sceneImages, db.sceneImageBlobs, db.characterAppearances],
      async () => {
        const current = await readRows(saveId);
        if (deleting) {
          if (!undo && !deepEqualVars(current, rows))
            throw new Error('插画或外貌与备份不一致，请重新预检存档。');
          if (undo) {
            const byId = new Map(current.sceneImages.map((item) => [item.id, item]));
            const byKey = new Map(current.characterAppearances.map((item) => [item.key, item]));
            if (
              rows.sceneImages.some((item) => !deepEqualVars(item, byId.get(item.id))) ||
              rows.characterAppearances.some((item) => !deepEqualVars(item, byKey.get(item.key)))
            )
              throw new Error('导入后媒体已变化，不能自动回退。');
          }
          if (ids.length) {
            if (!undo)
              blobs = (await db.sceneImageBlobs.bulkGet(ids)).filter(
                (b): b is SceneImageBlobRecord => !!b,
              );
            await db.sceneImageBlobs.bulkDelete(ids);
            await db.sceneImages.bulkDelete(ids);
          }
          if (keys.length) await db.characterAppearances.bulkDelete(keys);
        } else {
          if (!undo && (current.sceneImages.length || current.characterAppearances.length))
            throw new Error('恢复目标已有插画或外貌，不能覆盖。');
          if (ids.length) await db.sceneImages.bulkAdd(rows.sceneImages);
          if (keys.length) await db.characterAppearances.bulkAdd(rows.characterAppearances);
          if (blobs.length) await db.sceneImageBlobs.bulkAdd(blobs);
        }
      },
    );
  try {
    await write(async () => {
      await Dexie.waitFor(
        Dexie.ignoreTransaction(async () => {
          await mutate(remove, false);
          applied = true;
        }),
        Infinity,
      );
    });
  } catch (error) {
    if (applied) {
      try {
        await mutate(!remove, true);
      } catch {
        throw new Error('楼层写入失败，媒体回退未完成，请保留备份并核对本档插画与角色外貌。');
      }
    }
    throw error;
  }
}
