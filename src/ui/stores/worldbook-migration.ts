/**
 * 世界书 localStorage → Dexie 一次性迁移（Phase 0 / 设计 D4）
 *
 * 🔴 本模块动的是**用户每一条世界书编辑的唯一副本**，且该副本今天不在任何备份里
 *    （`exportAllData()` 从不读 localStorage）。搞砸即不可恢复。
 *
 * **六步流程本身在 `legacy-dexie-migration.ts`**（Q-08：本文件与 beautifier-migration
 * 曾各存一份逐字相同的实现，且回读校验强度已经开始漂移）。本文件只留三样世界书特有的东西：
 *   - `toRow`：深拷贝 + 盖 `updatedAt` 戳
 *   - `verifyRow`：逐本比条目数
 *   - 键名 / 出参形状（`bookCount` / `entryCount`）
 *
 * 启动顺序：迁移 → 之后才跑内置书合并（针对 Dexie）。见 worldbook-store 的 `init()`。
 */
import { getDatabase } from '@engine/persistence/database';
import {
  hasOfficialWorldBookUid,
  isReservedOfficialBookId,
  isStrictPackVerificationEnabled,
  isWorkshopEntryUid,
  isWorkshopWorldBookRow,
} from '@engine/content/pack-policy-runtime';
import { isProtectedContentInstalled } from '@engine/content/pack-runtime';
import { createUserWorldBookUid, isWorldBookUid } from '@engine/content/worldbook-uid';
import type { WorldBook } from '@engine/types/types';
import { runLegacyMigration, type IdRename } from './legacy-dexie-migration';

/** `AppDatabase` 类本身未导出，用返回类型取到它 */
type AppDatabase = ReturnType<typeof getDatabase>;

/** 迁移完成标志位在 settings 里的键名 */
export const MIGRATED_FLAG_KEY = 'worldBooksMigratedAt';

/** 世界书在 settings 里的旧键名（迁移后会被删除） */
export const LEGACY_BOOKS_KEY = 'worldBooks';

export interface WorldBookMigrationDeps {
  /** 设置对象本体（settings-store 的 `settings.value`）—— 既是迁移源，也承载标志位 */
  settings: Record<string, unknown>;
  /** 把 settings 同步落 localStorage（settings-store 的 `saveNow`） */
  persistSettings: () => void;
  /** 注入缝：默认取应用单例 */
  db?: AppDatabase;
}

/** id 碰撞化解记录 —— 语义与结构见 `legacy-dexie-migration` 的 `IdRename` */
export type WorldBookIdRename = IdRename;

export type WorldBookMigrationOutcome =
  /** 标志位已置位，什么都没做（幂等路径） */
  | { status: 'already-migrated' }
  /** 迁移成功：localStorage 副本已删、标志位已置 */
  | {
      status: 'migrated';
      bookCount: number;
      entryCount: number;
      /** id 碰撞化解记录；无碰撞时为空数组 */
      renames: WorldBookIdRename[];
    }
  /** 失败：localStorage 完好、标志位未置，下次启动重试 */
  | { status: 'failed'; stage: 'read' | 'write' | 'verify'; message: string };

function normalizeLegacyEntryUids(book: WorldBook): WorldBook {
  if (!Array.isArray(book.entries) || book.entries.length === 0) return book;
  const partition =
    typeof book.partition === 'string' && book.partition.trim()
      ? book.partition.trim()
      : 'world_setting';
  const used = new Set<string>();
  const entries = book.entries.map((entry, idx) => {
    const rawUid = typeof entry.uid === 'string' ? entry.uid.trim() : '';
    let nextUid = rawUid;
    if (
      !rawUid ||
      (!rawUid.startsWith('user:') && !isWorkshopEntryUid(rawUid) && !isWorldBookUid(rawUid))
    ) {
      nextUid = createUserWorldBookUid(partition, entry.name || `entry_${idx + 1}`);
    } else if (
      !rawUid.startsWith('user:') &&
      !isWorkshopEntryUid(rawUid) &&
      (isStrictPackVerificationEnabled() || isProtectedContentInstalled())
    ) {
      nextUid = createUserWorldBookUid(partition, entry.name || `entry_${idx + 1}`);
    }
    while (used.has(nextUid)) {
      nextUid = createUserWorldBookUid(partition, `${entry.name || 'entry'}_${used.size + 1}`);
    }
    used.add(nextUid);
    return nextUid === entry.uid ? entry : { ...entry, uid: nextUid };
  });
  return { ...book, entries };
}

/**
 * 执行迁移。**永不抛** —— 失败以 outcome 形式返回，调用方（store init）静默继续。
 */
export async function migrateWorldBooksToDexie(
  deps: WorldBookMigrationDeps,
): Promise<WorldBookMigrationOutcome> {
  const now = Date.now();
  let db: AppDatabase;
  try {
    db = deps.db ?? getDatabase();
  } catch (err) {
    return { status: 'failed', stage: 'read', message: String(err) };
  }

  // 在进入骨架前先保护已装工坊书并在严格/受保护态过滤官方保留书，避免历史 localStorage 覆盖或复活官方正文。
  let filteredSettings = deps.settings;
  let syncBack = false;
  if (!deps.settings[MIGRATED_FLAG_KEY] && Array.isArray(deps.settings[LEGACY_BOOKS_KEY])) {
    const stripProtected = isStrictPackVerificationEnabled() || isProtectedContentInstalled();
    let existingWorkshopIds = new Set<string>();
    try {
      const existingRows = await db.worldBooks.toArray();
      existingWorkshopIds = new Set(
        existingRows.filter((b) => isWorkshopWorldBookRow(b)).map((b) => b.id),
      );
    } catch {
      /* 读取现有表失败时交由后续骨架报错并保持原数据 */
    }
    const rawBooks = deps.settings[LEGACY_BOOKS_KEY] as WorldBook[];
    const keptBooks = rawBooks.filter((book) => {
      if (!book || typeof book !== 'object') return false;
      if (existingWorkshopIds.has(book.id)) return false;
      if (!stripProtected) return true;
      if (isWorkshopWorldBookRow(book)) return false;
      if (
        book.builtIn === true ||
        isReservedOfficialBookId(book.id) ||
        hasOfficialWorldBookUid(book)
      ) {
        return false;
      }
      return true;
    });
    if (keptBooks.length !== rawBooks.length) {
      filteredSettings = { ...deps.settings, [LEGACY_BOOKS_KEY]: keptBooks };
      syncBack = true;
    }
  }

  const out = await runLegacyMigration<WorldBook>({
    flagKey: MIGRATED_FLAG_KEY,
    legacyKey: LEGACY_BOOKS_KEY,
    table: db.worldBooks,
    db,
    settings: filteredSettings,
    persistSettings: () => {
      if (syncBack) {
        delete deps.settings[LEGACY_BOOKS_KEY];
        deps.settings[MIGRATED_FLAG_KEY] = filteredSettings[MIGRATED_FLAG_KEY];
      }
      deps.persistSettings();
    },
    unit: '本书',
    nameOf: (book) => book.name,
    // 深拷贝 + 盖 updatedAt 戳 + 规范化遗留条目 UID 到 user: 命名空间
    toRow: (book) => {
      const cloned = JSON.parse(JSON.stringify(book)) as WorldBook;
      const stripProtected = isStrictPackVerificationEnabled() || isProtectedContentInstalled();
      const normalized = isWorkshopWorldBookRow(cloned) ? cloned : normalizeLegacyEntryUids(cloned);
      return {
        ...normalized,
        ...(stripProtected ? { builtIn: false } : {}),
        updatedAt: typeof cloned.updatedAt === 'number' ? cloned.updatedAt : now,
      };
    },
    // 世界书的校验强度：逐本比条目数（**别降级**，不留 localStorage 回滚副本就靠它兜着）
    verifyRow: (expected, actual) => {
      const expectedEntries = expected.entries?.length ?? 0;
      const actualEntries = actual.entries?.length ?? 0;
      return actualEntries === expectedEntries
        ? null
        : `《${expected.name}》条目数不符: 期望 ${expectedEntries}，实际 ${actualEntries}`;
    },
  });

  if (out.status === 'already-migrated') return { status: 'already-migrated' };
  if (out.status === 'failed') {
    return { status: 'failed', stage: out.stage, message: out.message };
  }
  const entryCount = out.rows.reduce((sum, b) => sum + (b.entries?.length ?? 0), 0);
  return {
    status: 'migrated',
    bookCount: out.rows.length,
    entryCount,
    renames: out.renames,
  };
}
