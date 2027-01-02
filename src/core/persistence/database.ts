/**
 * IndexedDB Database Layer — v4 多 Agent 引擎
 *
 * Tables: lorebooks, presets, settings (v1-v3)
 *         memories, plot_events, characters, snapshots, saves, api_endpoints (v4 new)
 *         （v9 起 chats 表已删除，消息持久化走 messages 表）
 */

import Dexie, { Table } from 'dexie';
import type { LibraryAssetMeta, LibraryAssetBlob } from './background-library';
import { withSaveWriteLock } from '../state/state-write-queue';
import { collectCompleteStoryTurns } from '../memory/memory-context';
import {
  storyMemorySourcesMatch,
  storySegmentFingerprint,
  storyArchiveCoverageMatches,
} from '../memory/story-memory-source';
import {
  dedupeStoryArchiveRetries,
  splitStoryArchiveRetryRecord,
  storyArchiveRetryKey,
  type StoryArchiveRecordWithMeta,
  type StoryArchiveRetryRecordWithMeta,
} from '../memory/story-archive';
import { isStoryContextV2Save } from '../story/story-context-mode';
import type {
  Lorebook,
  ChatPreset,
  AppSettings,
  MemoryRecord,
  PlotEvent,
  CharacterState,
  Snapshot,
  SnapshotMeta,
  SnapshotPayload,
  SnapshotPreview,
  SaveSlot,
  ApiEndpoint,
  ApiRpmPolicy,
  PlotOutline,
  SaveProfile,
  ChatMessage,
  AudioTrack,
  AudioBlobRecord,
  AudioPlaylist,
  AudioHandleRecord,
  AssetMetaRecord,
  AssetBlobRecord,
  WorldBook,
  WorkshopProject,
  BeautifierRule,
  RegexStorageRecord,
  CreatePreset,
  DebugTurnRecord,
  StoryTurnSummaryRecord,
  StoryArchiveRecord,
  StoryArchiveRetryRecord,
  StoryMemorySource,
} from '../types/types';
import type {
  SceneImageRecord,
  SceneImageBlobRecord,
  CharacterSessionAppearance,
  SceneImageUsage,
  ImagePreset,
} from '../types/types-image';
import type { ContentPack } from '../types/types-content';
import type { PlaytestEventRecord, PlaytestReportRecord } from '../types/types-playtest';
import type { EncryptedPackEnvelope } from '../types/types-pack-auth';
import {
  getActivePackPayload,
  getPackRuntimeRevision,
  isProtectedPackPresetId,
  getRuntimePackPresets,
  isProtectedContentInstalled,
  overlayRows,
} from '../content/pack-runtime';
import { getContentRegistry as getInstalledContentRegistry } from '../content/content-registry-runtime';
import {
  isOfficialOrProtectedPresetRow,
  isOfficialOrProtectedWorldBookRow,
  isReservedOfficialBeautifierRuleId,
  isStrictPackVerificationEnabled,
  isWorkshopBeautifierRuleId,
  isWorkshopWorldBookRow,
  sanitizeCreatePresetData,
  sanitizeSaveFixedLore,
} from '../content/pack-policy-runtime';
import {
  sanitizeCharacterStateDefinition,
  sanitizeSaveCharacterDefinitions,
} from '../character/character-definitions';
import {
  invalidateAllDirectContexts,
  invalidateDirectContext,
} from '../prompts/direct-context-session';
import {
  hasUnredactedProtectedNotesPatch,
  stripProtectedPatchPlaintext,
  type PresetPatch,
} from '../turn/preset-config';
import { isProtectedTurnRuntime, scrubProtectedRuntime } from '../turn/protected-runtime';
import type { ImageApiConnection } from '../types/types-api';
import type { PluginFileRecord, PluginKvRecord, PluginRecord } from '../types/types-plugin';
import { hashWorldBook } from '../content/content-source';
import { applyExpFloor } from '../character/exp-table';
// type-only：Dexie 表行形状复用 assembler 的快照类型（运行时不构成依赖边）
import type { PersistedPromptSession } from '../prompts/prompt-session-assembler';
// type-only：战斗沙盒在办战斗行（v27）—— sandbox/types.ts 是纯类型册，运行时不成环
import type { CombatSandboxRecord } from '../combat/sandbox/types';
import type { EngineLogEntry } from '../runtime/engine-logger';
import type { CatalogItem } from '../content/start-catalog-mechanics';

/** 捏人预设记录 (DB 存储格式) */
export interface CreatePresetRecord {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  data: CreatePreset;
}

/**
 * 玩家自制开局条目（技能 / 物品 / 装备）全局库的行（v35）。
 *
 * **全局**：不随存档隔离、删存档不动它（与 imagePresets 同口径），进 FullBackup。
 * 逻辑键是「类别 + 名称」：同名再存会替换旧行（规划见 `content/start-custom-entries.ts`
 * 的 `planLibrarySave`）。`data` 读出后仍须经 `sanitizeCustomCatalogItem` 收窄。
 */
export interface CreateCustomItemRecord {
  id: string;
  category: CatalogItem['category'];
  name: string;
  createdAt: number;
  updatedAt: number;
  data: CatalogItem;
}

/**
 * contentPacks 表行形状（D18）。
 *
 * 🔴 **payload 是整包 ContentPack**：恢复默认 / 卸载 / 升级 diff 都不需要重新拿文件 ——
 *    所有「装包时发生过什么」都从这一份还原。`sectionHashes` 与 `notes` 直接复用
 *    ContentPack 的同名字段（构建器盖章 / 安装处置记录），为查询便利提升到一等字段。
 *
 * 🔴 **contentPacks 不进 FullBackup**（D18）：payload 进备份 = 每份日常备份都是可自由转发的
 *    完整内容包 + 体积翻倍。备份/恢复一致性由 `reconcilePackState()` 解决。
 */
export interface ContentPackRecord {
  /** 主键 = `payload.packId`（与 payload 同源，提升为索引便于直接查询） */
  packId: string;
  /** = `payload.packVersion`（semver，驱动升级判定 D40） */
  packVersion: string;
  /** 安装时间戳（epoch ms）；本次 put 的时间，非 payload.exportedAt */
  installedAt: number;
  /** Only explicitly imported local files retain a plaintext payload. */
  payload?: ContentPack;
  source?: 'local-file' | 'discord' | 'legacy-locked';
  encryptedEnvelope?: EncryptedPackEnvelope;
  boundUserId?: string;
  expiresAt?: number;
  /** ID-only ownership metadata permits scrubbing old backups even while locked; no content text. */
  ownedBookIds?: string[];
  ownedPresetIds?: string[];
  ownedBeautifierRuleIds?: string[];
  /** 只保留旧包的运行版本标识，跨库清理中断时仍可按所属内容重试。 */
  legacyContentIds?: string[];
  /** = `payload.sectionHashes`（D40 升级 diff 展示与快速比对用；逐书基线从 payload 现算） */
  sectionHashes?: Readonly<Record<string, string>>;
  /** 安装处置记录（WorkshopNote[]，由执行器在安装时产出） */
  notes?: unknown[];
}

const TURN_FLOORS_DB_NAME = 'pod-if-turn-floors';
const TURN_PREFERENCES_DB_NAME = 'pod-if-turn-preferences';
const USER_CUSTOM_MARKER_ID_RE = /^marker-\d+-[0-9a-f]+$/i;
const deletedSaveIds = new Set<string>();

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function shouldStripProtectedPersistence(): boolean {
  return isStrictPackVerificationEnabled() || isProtectedContentInstalled();
}

function collectOfficialMarkerIds(): Set<string> {
  const ids = new Set<string>();
  const activeMarkers = getActivePackPayload()?.mapMarkers;
  if (Array.isArray(activeMarkers)) {
    for (const m of activeMarkers) {
      if (isPlainRecord(m) && typeof m.id === 'string' && m.id) ids.add(m.id);
    }
  }
  const regMarkers = getInstalledContentRegistry().markers;
  if (Array.isArray(regMarkers)) {
    for (const m of regMarkers) {
      if (isPlainRecord(m) && typeof m.id === 'string' && m.id) ids.add(m.id);
    }
  }
  return ids;
}

function sanitizeSaveProfileRow(profile: SaveProfile): SaveProfile {
  if (!profile || !isPlainRecord(profile.worldFlags)) return profile;
  const rawMarkers = profile.worldFlags.mapMarkers;
  if (!Array.isArray(rawMarkers)) return profile;
  const officialIds = collectOfficialMarkerIds();
  const kept: unknown[] = [];
  let changed = false;
  for (const entry of rawMarkers) {
    if (
      !isPlainRecord(entry) ||
      typeof entry.id !== 'string' ||
      officialIds.has(entry.id) ||
      !USER_CUSTOM_MARKER_ID_RE.test(entry.id)
    ) {
      changed = true;
      continue;
    }
    kept.push(entry);
  }
  if (!changed) return profile;
  return {
    ...profile,
    worldFlags: {
      ...profile.worldFlags,
      mapMarkers: kept,
    },
  };
}

function sanitizeSaveRow(save: SaveSlot): SaveSlot {
  return sanitizeSaveCharacterDefinitions(sanitizeSaveFixedLore(save));
}

function sanitizeSnapshotPayloadRow(payload: SnapshotPayload): SnapshotPayload {
  if (!Array.isArray(payload.characters) || payload.characters.length === 0) return payload;
  let changed = false;
  const characters = payload.characters.map((c) => {
    const cleaned = sanitizeCharacterStateDefinition(c);
    if (cleaned !== c) changed = true;
    return cleaned;
  });
  return changed ? { ...payload, characters } : payload;
}

function sanitizeSceneImageRowForExport(row: SceneImageRecord): SceneImageRecord {
  if (!row.positive && !row.negative) return row;
  return { ...row, positive: '', negative: '' };
}

function sanitizeCreatePresetRecord(record: CreatePresetRecord): CreatePresetRecord {
  if (!record?.data) return record;
  return {
    ...record,
    data: sanitizeCreatePresetData(record.data),
  };
}

function openTurnFloorsDb(): Dexie {
  const db = new Dexie(TURN_FLOORS_DB_NAME);
  db.version(1).stores({ heads: 'saveId', floors: '[saveId+id], saveId' });
  db.version(2).stores({
    snapshots: '[saveId+id], saveId',
    requests: '[saveId+id], saveId',
    drafts: '',
  });
  db.version(3).stores({ journals: '[saveId+id], saveId' });
  return db;
}

function openTurnPreferencesDb(): Dexie {
  const db = new Dexie(TURN_PREFERENCES_DB_NAME);
  db.version(1).stores({
    preferences: '[scope+key],scope',
    profiles: '[scope+key],scope',
    imports: '[scope+id],scope',
  });
  return db;
}

async function listTurnFloorSaveIds(): Promise<Set<string>> {
  if (!(await Dexie.exists(TURN_FLOORS_DB_NAME))) return new Set();
  const floorDb = openTurnFloorsDb();
  try {
    const keys = (await floorDb.table('heads').toCollection().primaryKeys()) as string[];
    return new Set(keys);
  } finally {
    floorDb.close();
  }
}

function scrubStoredTurnRequest(req: unknown): { value: unknown; changed: boolean } {
  if (!isPlainRecord(req)) return { value: req, changed: false };
  const hasMessages = !Array.isArray(req.messages) || req.messages.length > 0;
  const hasTool = req.outputTool !== undefined;
  const hasStop = req.stop !== undefined;
  if (!hasMessages && !hasTool && !hasStop) return { value: req, changed: false };
  const next: Record<string, unknown> = { ...req, messages: [] };
  delete next.outputTool;
  delete next.stop;
  return { value: next, changed: true };
}

function scrubTurnRuntimePlaintext(
  runtime: unknown,
  force: boolean,
  personalIds: ReadonlySet<string>,
): { value: unknown; changed: boolean } {
  if (!isPlainRecord(runtime)) return { value: runtime, changed: false };
  const snap = runtime.presetSnapshot;
  const isProtected = force || isProtectedTurnRuntime(runtime);
  if (!isProtected) return { value: runtime, changed: false };

  let next = scrubProtectedRuntime(runtime);
  let changed = next !== runtime;
  const clone = () => {
    if (next === runtime) next = { ...runtime };
  };

  if (runtime.request !== undefined) {
    const req = scrubStoredTurnRequest(runtime.request);
    if (req.changed) {
      clone();
      next.request = req.value;
      changed = true;
    }
  }
  if (
    isPlainRecord(snap) &&
    snap.personalPreset !== true &&
    isPlainRecord(snap.patch) &&
    typeof snap.patch.id === 'string' &&
    personalIds.has(snap.patch.id)
  ) {
    clone();
    next.presetSnapshot = { ...snap, personalPreset: true };
    changed = true;
  } else if (
    isPlainRecord(snap) &&
    snap.personalPreset !== true &&
    hasUnredactedProtectedNotesPatch(snap.patch)
  ) {
    clone();
    next.presetSnapshot = {
      ...snap,
      patch: stripProtectedPatchPlaintext(snap.patch as PresetPatch),
    };
    changed = true;
  }
  return { value: next, changed };
}

async function scrubTurnPreferencesPlaintext(options: {
  scrubScopes?: readonly string[];
  clearAll?: boolean;
}): Promise<void> {
  if (!(await Dexie.exists(TURN_PREFERENCES_DB_NAME))) return;
  const prefDb = openTurnPreferencesDb();
  try {
    const preferences = prefDb.table<{ scope: string; key: string; patch: PresetPatch }>(
      'preferences',
    );
    const profiles = prefDb.table<{ scope: string; key: string; patch: PresetPatch }>('profiles');
    const imports = prefDb.table('imports');
    await prefDb.transaction('rw', [preferences, profiles, imports], async () => {
      if (options.clearAll) {
        await preferences.clear();
        await profiles.clear();
        await imports.clear();
        return;
      }
      for (const scope of new Set(options.scrubScopes ?? [])) {
        if (!scope) continue;
        const personalIds = new Set(
          (await imports.where('scope').equals(scope).toArray()).map((row) => row.id),
        );
        for (const table of [preferences, profiles] as const) {
          const rows = await table.where('scope').equals(scope).toArray();
          for (const row of rows) {
            if (!personalIds.has(row.patch?.id) && hasUnredactedProtectedNotesPatch(row.patch)) {
              await table.put({
                ...row,
                patch: stripProtectedPatchPlaintext(row.patch),
              });
            }
          }
        }
      }
    });
  } finally {
    prefDb.close();
  }
}

async function scrubTurnFloorsPlaintext(legacyScopes: readonly string[] = []): Promise<void> {
  if (!(await Dexie.exists(TURN_FLOORS_DB_NAME))) return;
  // 早期个人 ST 预设没有来源标记。local- 后缀为导入内容指纹，只认导入库中真实存在的记录。
  const personalIds = new Set<string>();
  if (await Dexie.exists(TURN_PREFERENCES_DB_NAME)) {
    const prefs = openTurnPreferencesDb();
    try {
      for (const [, id] of await prefs
        .table<unknown, [string, string]>('imports')
        .toCollection()
        .primaryKeys()) {
        if (typeof id === 'string' && id.startsWith('local-')) personalIds.add(id);
      }
    } finally {
      prefs.close();
    }
  }
  const floorDb = openTurnFloorsDb();
  try {
    const floors = floorDb.table('floors');
    const snapshots = floorDb.table('snapshots');
    const requests = floorDb.table('requests');
    const drafts = floorDb.table('drafts');
    await floorDb.transaction('rw', [floors, snapshots, requests, drafts], async () => {
      // 仅为旧包自有楼层补处理无保护标志的快照，不将全库草稿视为缓存。
      const floorRows = (await floors.toArray()) as Array<Record<string, unknown>>;
      const protectedSaves = new Set(
        floorRows
          .filter(
            (row) =>
              isPlainRecord(row.data) &&
              typeof row.data.contentId === 'string' &&
              legacyScopes.includes(row.data.contentId),
          )
          .map((row) => row.saveId),
      );
      const snapshotRows = (await snapshots.toArray()) as Array<{
        saveId: string;
        id: string;
        runtime?: unknown;
        requestId?: string;
      }>;
      // 旧版开场与动作楼没有单独的来源标签，由同档受保护楼确认归属。
      for (const row of snapshotRows) {
        if (isPlainRecord(row.runtime) && isProtectedTurnRuntime(row.runtime))
          protectedSaves.add(row.saveId);
      }
      for (const row of floorRows) {
        if (
          isPlainRecord(row.data) &&
          isPlainRecord(row.data.runtime) &&
          isProtectedTurnRuntime(row.data.runtime)
        )
          protectedSaves.add(row.saveId);
      }
      for (const row of snapshotRows) {
        const res = scrubTurnRuntimePlaintext(
          row.runtime,
          protectedSaves.has(row.saveId),
          personalIds,
        );
        if (res.changed) {
          await snapshots.put({ ...row, runtime: res.value });
        }
      }

      for (const row of floorRows) {
        if ('kind' in row || !isPlainRecord(row.data)) continue;
        const res = scrubTurnRuntimePlaintext(
          row.data.runtime,
          protectedSaves.has(row.saveId),
          personalIds,
        );
        if (res.changed) {
          await floors.put({ ...row, data: { ...row.data, runtime: res.value } });
        }
      }

      const requestRows = (await requests.toArray()) as Array<{
        saveId: string;
        id: string;
        request: unknown;
      }>;
      for (const row of requestRows) {
        if (!protectedSaves.has(row.saveId)) continue;
        const scrubbed = scrubStoredTurnRequest(row.request);
        if (scrubbed.changed) {
          await requests.put({ ...row, request: scrubbed.value });
        }
      }

      const draftKeys = await drafts.toCollection().primaryKeys();
      for (const key of draftKeys) {
        const draft = (await drafts.get(key)) as Record<string, unknown> | undefined;
        if (!isPlainRecord(draft)) continue;
        let draftChanged = false;
        let nextDraft: Record<string, unknown> = draft;
        if (draft.runtime !== undefined) {
          const res = scrubTurnRuntimePlaintext(
            draft.runtime,
            protectedSaves.has(key),
            personalIds,
          );
          if (res.changed) {
            nextDraft = { ...nextDraft, runtime: res.value };
            draftChanged = true;
          }
        }
        if (isPlainRecord(draft.data) && draft.data.runtime !== undefined) {
          const res = scrubTurnRuntimePlaintext(
            draft.data.runtime,
            protectedSaves.has(key),
            personalIds,
          );
          if (res.changed) {
            nextDraft = { ...nextDraft, data: { ...draft.data, runtime: res.value } };
            draftChanged = true;
          }
        }
        if (draftChanged) {
          await drafts.put(nextDraft, key);
        }
      }
    });
  } finally {
    floorDb.close();
  }
}

function legacyContentIds(row: ContentPackRecord): string[] {
  const ids = new Set([row.packId]);
  const sample = row.payload?.turnPresets?.runtime?.sample;
  if (sample) {
    try {
      const data = JSON.parse(sample);
      if (typeof data?.contentId === 'string' && data.contentId) ids.add(data.contentId);
      if (Array.isArray(data?.compatibleIds))
        for (const id of data.compatibleIds) if (typeof id === 'string' && id) ids.add(id);
    } catch {
      // 无法辨认的旧版运行资料仍锁包，不能据此清空其他内容的草稿。
    }
  }
  return [...ids];
}

let legacyPackMigration: Promise<void> | null = null;

/** User-approved cutover: unlabelled historical packs are locked, never assumed to be offline imports. */
export function migrateLegacyContentPacks(): Promise<void> {
  if (legacyPackMigration) return legacyPackMigration;
  const db = getDatabase();
  const lockedScopes: string[] = [];
  const lockedContentIds: string[] = [];
  legacyPackMigration = db
    .transaction(
      'rw',
      [
        db.contentPacks,
        db.worldBooks,
        db.presets,
        db.beautifierRules,
        db.promptSessions,
        db.debugTurns,
        db.combatSandboxes,
        db.engineLogs,
      ],
      async () => {
        const strictMode = isStrictPackVerificationEnabled();
        const records = await db.contentPacks.toArray();
        for (const row of records) {
          if (row.encryptedEnvelope || row.source === 'legacy-locked') continue;
          if (!strictMode && (row.source || !row.payload)) continue;
          const ownedBookIds = (row.payload?.worldBooks ?? []).map((book) => book.id);
          const embedded = Object.values(row.payload?.agentDefaults?.agents ?? {}).flatMap(
            (entry) => (entry.preset ? [entry.preset.id] : []),
          );
          const ownedPresetIds = [
            ...new Set([...(row.payload?.presets ?? []).map((preset) => preset.id), ...embedded]),
          ];
          const ownedBeautifierRuleIds = [
            ...new Set((row.payload?.beautifierRules?.rules ?? []).map((rule) => rule.id)),
          ];
          for (const id of ownedBookIds) {
            const book = await db.worldBooks.get(id);
            if (book && book.builtIn !== false && book.partition !== 'creative_workshop')
              await db.worldBooks.delete(id);
          }
          await db.presets.bulkDelete(ownedPresetIds);
          if (ownedBeautifierRuleIds.length > 0) {
            await db.beautifierRules.bulkDelete(ownedBeautifierRuleIds);
          }
          const contentIds = legacyContentIds(row);
          lockedContentIds.push(...contentIds);
          await db.contentPacks.put({
            legacyContentIds: contentIds,
            packId: row.packId,
            packVersion: row.packVersion,
            installedAt: row.installedAt,
            source: 'legacy-locked',
            ownedBookIds,
            ownedPresetIds,
            ownedBeautifierRuleIds,
          });
          lockedScopes.push(row.packId);
          await db.promptSessions.clear();
          await db.debugTurns.clear();
          await db.combatSandboxes.clear();
          await db.engineLogs.clear();
        }
      },
    )
    .then(async () => {
      if (lockedScopes.length > 0) {
        invalidateAllDirectContexts();
        await scrubTurnPreferencesPlaintext({ scrubScopes: [...lockedScopes, 'local-overlay'] });
        await scrubTurnFloorsPlaintext(lockedContentIds);
      }
    })
    .finally(() => {
      legacyPackMigration = null;
    });
  return legacyPackMigration;
}

/** Remove pack-owned plaintext resurrected by old full backups, including when no lease is available. */
export async function purgeProtectedPackPlaintext(): Promise<void> {
  const db = getDatabase();
  const legacyScopes: string[] = [];
  const legacyIds: string[] = [];
  const protectedScopes: string[] = [];
  let protectedPack = false;
  await db.transaction(
    'rw',
    [
      db.contentPacks,
      db.worldBooks,
      db.presets,
      db.beautifierRules,
      db.saves,
      db.saveProfiles,
      db.characters,
      db.snapshotPayloads,
      db.createPresets,
      db.mapBlobs,
      db.promptSessions,
      db.debugTurns,
      db.combatSandboxes,
    ],
    async () => {
      const records = await db.contentPacks.toArray();
      const strictMode = isStrictPackVerificationEnabled();
      for (const row of records) {
        if (!row.encryptedEnvelope && row.source !== 'legacy-locked') continue;
        protectedPack = true;
        if (row.source === 'legacy-locked') {
          legacyScopes.push(row.packId);
          legacyIds.push(...(row.legacyContentIds ?? [row.packId]));
        } else protectedScopes.push(row.packId);
        const runtime = getActivePackPayload(row.packId);
        for (const id of row.ownedBookIds ?? runtime?.worldBooks?.map((book) => book.id) ?? []) {
          const book = await db.worldBooks.get(id);
          if (book && book.builtIn !== false && book.partition !== 'creative_workshop')
            await db.worldBooks.delete(id);
        }
        await db.presets.bulkDelete(
          row.ownedPresetIds ?? runtime?.presets?.map((preset) => preset.id) ?? [],
        );
        const ruleIds =
          row.ownedBeautifierRuleIds ??
          runtime?.beautifierRules?.rules?.map((rule) => rule.id) ??
          [];
        if (ruleIds.length > 0) await db.beautifierRules.bulkDelete(ruleIds);
      }
      if (protectedPack || strictMode) {
        const allBooks = await db.worldBooks.toArray();
        const illegalBookIds = allBooks
          .filter((book) => isOfficialOrProtectedWorldBookRow(book))
          .map((book) => book.id);
        if (illegalBookIds.length > 0) await db.worldBooks.bulkDelete(illegalBookIds);

        const allRules = await db.beautifierRules.toArray();
        const reservedRuleIds = allRules
          .filter((rule) => rule.isBuiltin || isReservedOfficialBeautifierRuleId(rule.id))
          .map((rule) => rule.id);
        if (reservedRuleIds.length > 0) await db.beautifierRules.bulkDelete(reservedRuleIds);

        const allSaves = await db.saves.toArray();
        const dirtySaves: SaveSlot[] = [];
        for (const save of allSaves) {
          const cleaned = sanitizeSaveRow(save);
          if (cleaned !== save) dirtySaves.push(cleaned);
        }
        if (dirtySaves.length > 0) await db.saves.bulkPut(dirtySaves);

        const allCharacters = await db.characters.toArray();
        const dirtyCharacters: CharacterState[] = [];
        for (const character of allCharacters) {
          const cleaned = sanitizeCharacterStateDefinition(character);
          if (cleaned !== character) dirtyCharacters.push(cleaned);
        }
        if (dirtyCharacters.length > 0) await db.characters.bulkPut(dirtyCharacters);

        const allPayloads = await db.snapshotPayloads.toArray();
        const dirtyPayloads: SnapshotPayload[] = [];
        for (const payload of allPayloads) {
          const cleaned = sanitizeSnapshotPayloadRow(payload);
          if (cleaned !== payload) dirtyPayloads.push(cleaned);
        }
        if (dirtyPayloads.length > 0) await db.snapshotPayloads.bulkPut(dirtyPayloads);

        const allCreatePresets = await db.createPresets.toArray();
        const dirtyCreatePresets: CreatePresetRecord[] = [];
        for (const preset of allCreatePresets) {
          const cleaned = sanitizeCreatePresetRecord(preset);
          if (JSON.stringify(cleaned) !== JSON.stringify(preset)) {
            dirtyCreatePresets.push(cleaned);
          }
        }
        if (dirtyCreatePresets.length > 0) await db.createPresets.bulkPut(dirtyCreatePresets);

        const allSaveProfiles = await db.saveProfiles.toArray();
        const dirtySaveProfiles: SaveProfile[] = [];
        for (const profile of allSaveProfiles) {
          const cleaned = sanitizeSaveProfileRow(profile);
          if (cleaned !== profile) dirtySaveProfiles.push(cleaned);
        }
        if (dirtySaveProfiles.length > 0) await db.saveProfiles.bulkPut(dirtySaveProfiles);

        await db.mapBlobs.clear();
      }
      if (protectedPack) {
        await db.promptSessions.clear();
        await db.debugTurns.clear();
        await db.combatSandboxes.clear();
        // 用户主动启用的诊断日志按原保留策略处理，受保护导出另行脱敏。
      }
    },
  );
  if (protectedPack || isStrictPackVerificationEnabled()) {
    invalidateAllDirectContexts();
    await scrubTurnPreferencesPlaintext({
      scrubScopes: [...legacyScopes, ...protectedScopes],
    });
    await scrubTurnFloorsPlaintext(legacyIds);
  }
}

/** 地图字节缓存行（v21）：`url` 主键，同一图源天然去重 */
export interface MapBlobRecord {
  url: string;
  blob: Blob;
  updatedAt: number;
}

const DB_NAME = 'SillyTavernWebDB';
/**
 * 🔴 **必须等于下面最后一个 `this.version(n)`**。它出现在 `FullBackup.version` /
 * `SessionBackup.version` 上，导入侧**只拿它做一个方向的判断**：戳 > `DB_VERSION` 直接拒
 * （「备份比本机新」，2026-08-17 评审补，见 `assertBackupNotFromFuture`）；戳更老或缺席
 * 照旧原样导入（三态容忍，老备份必须永远导得进来）。
 *
 * 所以对不上时**仍然不会有任何报错** —— 只是每份导出的备份都盖了一个过期的戳，
 * 日后靠它排查「这份备份是哪一版导的」时会被误导，而落后的戳还会让前向闸门形同虚设。
 *
 * 曾经落后过两版：v17 那次记得改，v18（删地点预设行）与 v19（角色外貌会话副本表）都忘了，
 * 而 `database.test.ts` 里那条断言跟着写了 17，于是漂移被测试**固定**下来而不是拦下来。
 * 升版时这两处一起改。
 */
// v30 = 战斗沙盒 combatSandboxes（本分支），在 master 的 v29 之后顺延。
// v36 = 插件系统 plugins / pluginFiles / pluginKv（master PR #189）。
// v37 = 实机测试数据 playtestEvents / playtestReports（设备本地），在 master 的 v36 之后顺延。
// v38 = 独立背景库，元数据和图片均为设备本地数据，不进入存档或整库备份。
export const DB_VERSION = 38;

// ═══════════════════════════════════════════════════════════
// Schema 声明（Q-26）
// ═══════════════════════════════════════════════════════════
//
// 16 个 Dexie 版本此前各自**全量重述**整份表清单，约 390 行是同一张单子的拷贝。
// 加一张表要把上一版的 21 行原样抄一遍再加一行，抄错一个索引名不会有任何提示。
//
// v1–v12 **原样冻结**：它们已经出厂，任何改动都要在用户既有库上比对 schema 字符串，
// 差一个字节就触发真正的索引重建。v13 起改走下面的 delta 写法，一版一行。
//
// 🔴 `withSchema` 生成的字符串必须与手写版**逐字节相同** —— 键序沿用插入序
//    （JS 对象字符串键保序），delta 追加在尾部，正是原来手写的位置。
//    database.test.ts 的升版回归测试是这条的闸门。

/** 表名 → 索引声明。`null` = 删表（Dexie 的显式删表语义，见 v9 的 `chats: null`） */
type SchemaSpec = Record<string, string | null>;

/**
 * 基线 + 增量 → 新版 schema。
 *
 * 增量里写 `null` 表示删表 —— 与 Dexie 的 `表名: null` 语义一致，原样透传。
 * 不做任何排序/归一化：Dexie 比对的是字符串，重排键序会让既有库以为 schema 变了。
 */
function withSchema(base: SchemaSpec, delta: SchemaSpec): SchemaSpec {
  return { ...base, ...delta };
}

/** v12 全量基线（v1–v12 的终态；上面那批冻结版本仍各自手写） */
const SCHEMA_V12: SchemaSpec = {
  lorebooks: 'id, name, updatedAt',
  presets: 'id, name, updatedAt',
  settings: 'key',
  memories: 'id, saveId, createdAt, realTimestamp',
  plotEvents: 'id, saveId, parentId, status, updatedAt',
  characters: 'id, saveId, type',
  snapshots: 'id, saveId, createdAt',
  saves: 'id, slot, updatedAt',
  apiEndpoints: 'id, name',
  plotOutlines: 'id, saveId, updatedAt',
  saveProfiles: 'saveId, updatedAt',
  createPresets: 'id, name, updatedAt',
  messages: 'id, saveId, [saveId+turn]',
  audioTracks: 'id, name, kind, *tags, updatedAt',
  audioBlobs: 'id',
  audioPlaylists: 'id, name, updatedAt',
  audioHandles: 'id',
};

const SCHEMA_V13: SchemaSpec = withSchema(SCHEMA_V12, {
  assetMeta: 'id, name, type, [name+type], createdAt, updatedAt',
  assetBlobs: 'id',
});

const SCHEMA_V14: SchemaSpec = withSchema(SCHEMA_V13, {
  worldBooks: 'id, partition, updatedAt',
  workshopProjects: 'id, installedAt, updatedAt',
});

const SCHEMA_V15: SchemaSpec = withSchema(SCHEMA_V14, {
  beautifierRules: 'id, group, order',
});

const SCHEMA_V16: SchemaSpec = withSchema(SCHEMA_V15, { regexStorage: 'key' });

class AppDatabase extends Dexie {
  // v1-v3 tables (chats 已于 v9 删除)
  lorebooks!: Table<Lorebook>;
  presets!: Table<ChatPreset>;
  settings!: Table<AppSettings>;

  // v4 new tables
  memories!: Table<MemoryRecord>;
  plotEvents!: Table<PlotEvent>;
  characters!: Table<CharacterState>;
  characterChronicle!: Table<import('../types/types-character').CharacterChronicleEntry>;
  /**
   * 🔴 v22 起这张表**只存元数据**（`SnapshotMeta`）。整档载荷（characters / saveProfile /
   *    plotEvents / messages）搬去了 `snapshotPayloads`，因为列快照与淘汰旧快照这两个
   *    每回合都跑的动作，此前要在主线程上反序列化约 30 份**整份对话历史**才排得出序。
   */
  snapshots!: Table<SnapshotMeta>;
  saves!: Table<SaveSlot>;
  apiEndpoints!: Table<ApiEndpoint>;

  // v25: device-local image provider connections.
  imageApiConnections!: Table<ImageApiConnection>;

  // v23: API 凭据级 RPM 策略；主键是端点 + Key 的 SHA-256 指纹，不存第二份明文 Key。
  apiRateLimitPolicies!: Table<ApiRpmPolicy>;

  // v5 new table (Phase 4)
  plotOutlines!: Table<PlotOutline>;

  // v6 new table (Phase 4.6)
  saveProfiles!: Table<SaveProfile>;

  // v7 new table (Phase 7d)
  createPresets!: Table<CreatePresetRecord>;
  // v35 自制开局条目全局库（不随存档删除，进 FullBackup）
  createCustomItems!: Table<CreateCustomItemRecord>;

  // v8 new table (Phase 10h)
  messages!: Table<ChatMessage>;

  // v11 new tables (Audio System) — 元数据 / 字节 分表存储（设计 §3.2）
  audioTracks!: Table<AudioTrack>;
  audioBlobs!: Table<AudioBlobRecord>;
  audioPlaylists!: Table<AudioPlaylist>;

  // v12 new table (Audio 本地文件夹) — File System Access 目录句柄（结构化克隆存储）
  audioHandles!: Table<AudioHandleRecord>;

  // v13 new tables (Asset System) — 元数据 / 字节 分表存储（设计 §4.1）
  assetMeta!: Table<AssetMetaRecord>;
  assetBlobs!: Table<AssetBlobRecord>;
  libraryAssetMeta!: Table<LibraryAssetMeta, string>;
  libraryAssetBlobs!: Table<LibraryAssetBlob, string>;

  // v14 new tables (创意工坊 / 世界书迁出 localStorage) — 设计 D3
  //   worldBooks: 全部世界书（内置 / 导入 / 工坊）唯一一张表
  //   workshopProjects: 仅项目生命周期元数据（WorldBook 没有字段位的那些）
  worldBooks!: Table<WorldBook>;
  workshopProjects!: Table<WorkshopProject>;

  // v15 new table (美化规则迁出 localStorage) — Phase 0b
  //   仅**用户规则**。内置 22 条预设规则（~378 KB）是 loadPresetRules() 从
  //   data/defaults/beautifier-rules.json 现算出来的派生缓存，纯内存持有，不进任何表。
  beautifierRules!: Table<BeautifierRule>;

  // v16 new table — untrusted regex persistent KV. The table itself is the
  // single shared namespace; iframe callers never select an application table.
  regexStorage!: Table<RegexStorageRecord>;

  // v17 new tables (图像生成 v1 / 情景插画) — 设计 §7.1
  //   sceneImages:      元数据 = **配方**（prompt/seed/model/标题说明），随存档隔离
  //   sceneImageBlobs:  字节，与 assetBlobs 同形状（id 对应元数据 id）
  //   imagePresets:     角色 + 地点视觉预设，**全局**（不随存档删除，D40 / D2）
  sceneImages!: Table<SceneImageRecord>;
  sceneImageBlobs!: Table<SceneImageBlobRecord>;
  imagePresets!: Table<ImagePreset>;

  // v19 (D56): 角色外貌的**会话副本** —— 随存档隔离，删存档连带删。
  // 基线在 imagePresets.appearance（全局、干净、用户可编辑），这一份由出图 AI 自动写。
  characterAppearances!: Table<CharacterSessionAppearance>;

  // v20 (内容-引擎分离波 1 / D18): 内容包安装持久化。
  //   payload = 整包 ContentPack；恢复默认/卸载/升级 diff 都从这里还原，无需重拿文件。
  //   🔴 **不进 FullBackup**（payload 进备份 = 每份备份都是可转发的完整内容包）。
  contentPacks!: Table<ContentPackRecord>;

  // v21 (2026-08-07): 地图字节本地缓存（D23 补强）。
  //   地图图源（pack branding.mapSources 指向的 webp，~12MB）首次打开时下载进
  //   IndexedDB，之后永远读本地 —— 慢网络下 30 秒硬超时中断 + 每次刷新重下 12MB
  //   （真机：i.ibb.co 206 分块下载被 MAP_OPEN_TIMEOUT_MS 中途 abort）。
  //   🔴 **不进 FullBackup**（字节进备份 = 每份备份 +12MB，照 assetBlobs 先例）。
  //   卸载 pack 刻意**保留**（重装秒开；行数少体积可控，无「零残留」负担）。
  mapBlobs!: Table<MapBlobRecord>;

  // v22 (2026-08-17): 快照重载荷分表 —— 与 `snapshots` 的行 **id 相同**，一对一。
  //   拆表的理由是读放大：快照行整份内嵌对话历史，于是「列快照」「淘汰旧快照」
  //   这两个只需要 turn/createdAt 的动作，每次都要把 ~30 份整档历史反序列化到主线程。
  //   索引 `saveId` 供 deleteSaveSlot / 单存档导出按存档整批取删（照 characterAppearances 的先例）。
  snapshotPayloads!: Table<SnapshotPayload>;

  // v24: 每存档最近 10 回合的完整 Agent 调试历史；不进日常备份。
  debugTurns!: Table<DebugTurnRecord>;

  // v26 (2026-09-26，问题 2): Delta 会话持久化 —— 刷新后可续用上一轮 wire transcript。
  //   每 (saveId, agentId) 一行；rebuildable 的缓存，**不进 FullBackup / 单存档导出**；
  //   删存档级联删、快照回退/切档由 `invalidatePromptSession` 显式删。
  promptSessions!: Table<PersistedPromptSession>;

  // v27 (2026-10-04，Story 上下文 v2 / P4): 测试档的每回合短期摘要片段。
  //   只有带 `metadata.storyContextV2` 的存档会写；旧模式记忆仍在 `memories`，两边互不读取。
  //   随存档隔离：删存档级联删、进 FullBackup 与单存档导出（导入时来源消息 id 一并重映射）。
  storyTurnSummaries!: Table<StoryTurnSummaryRecord>;

  // v28 (2026-10-04，Story 上下文 v2 / P5): 测试档的阶段归档记录（事件详细记录 + 第 2 区概括）。
  //   与 storyTurnSummaries 同一套生命周期（随存档隔离、进两种备份、回退按来源消息清理）。
  storyArchives!: Table<StoryArchiveRecord>;
  storyArchiveRetries!: Table<StoryArchiveRetryRecord>;

  // v30 (2026-10-02，战斗重写 Phase 2): 协议驱动战斗沙盒的在办战斗。
  //   每存档至多一场（主键 saveId），存权威 CombatState + 会话 transcript，供刷新后续战。
  //   **rebuildable 的在办战斗缓存，不进 FullBackup / 单存档导出**；删存档级联删。
  combatSandboxes!: Table<CombatSandboxRecord>;
  /** v33：每存档一行的本地日历（模式 / 玩家条目 / 显示选择）。不进快照，进两种备份，删档级联删 */
  saveCalendars!: Table<import('../types/types-calendar').SaveCalendar>;
  /**
   * v34：引擎日志（`runtime/engine-logger.ts` 的落盘表，sink 在 `engine-log-store.ts`）。
   * 主键自增 `seq`（导出分页）；`[saveId+layer]` 供按存档/回合层淘汰与删档级联。
   * **不进 FullBackup / 单存档导出**；删档级联删。装着受保护内容包时照常落盘（主人裁定）：
   * 每次启动的 `purgeProtectedPackPlaintext` 与内容包安装事务都**不清**它，只有一次性的
   * `migrateLegacyContentPacks` 会清。
   */
  engineLogs!: Table<EngineLogEntry, number>;
  /**
   * v36 插件系统（设计 §3.5）：
   * - `plugins` / `pluginFiles`：安装记录与包文件字节，设备本地、**不进 FullBackup**（Q6）、卸载即删
   * - `pluginKv`：插件的全局数据，跨存档、**进 FullBackup**，每插件 1MB
   * 读写入口在 `persistence/plugin-storage.ts`。
   */
  plugins!: Table<PluginRecord>;
  pluginFiles!: Table<PluginFileRecord>;
  pluginKv!: Table<PluginKvRecord>;

  // v37 (实机测试): 自动指标与玩家反馈（设计 docs/planning/2026-11-11-playtest-feedback-design.md）。
  //   **设备本地数据**：不进 FullBackup / 单存档导出，删存档不级联（只挂 saveKey 摘要，不是外键）。
  //   读写口唯一在 `persistence/playtest-records.ts`；`uploadedAt = 0` 表示待上传。
  playtestEvents!: Table<PlaytestEventRecord>;
  playtestReports!: Table<PlaytestReportRecord>;

  constructor() {
    super(DB_NAME);

    this.version(1).stores({
      lorebooks: 'id, name, updatedAt',
      presets: 'id, name, updatedAt',
      settings: 'key',
      chats: 'id, name, updatedAt',
    });

    this.version(2).stores({
      lorebooks: 'id, name, updatedAt',
      presets: 'id, name, updatedAt',
      settings: 'key',
      chats: 'id, name, updatedAt',
    });

    this.version(3)
      .stores({
        lorebooks: 'id, name, updatedAt',
        presets: 'id, name, updatedAt',
        settings: 'key',
        chats: 'id, name, updatedAt',
      })
      .upgrade(async (tx) => {
        const settings = await tx.table('settings').toCollection().toArray();
        for (const s of settings) {
          if (s.uiMode === undefined) s.uiMode = 'game';
          if (s.customTags === undefined)
            s.customTags = ['maintext', 'option', 'sum', 'vars', 'thinking', 'think'];
          if (s.thinkingDisplay === undefined) s.thinkingDisplay = 'fold';
          if (s.formatPromptTemplate === undefined) s.formatPromptTemplate = '';
          if (s.api && s.api.secondary === undefined) {
            s.api.secondary = { enabled: false, baseUrl: '', apiKey: '', model: '' };
          }
          await tx.table('settings').put(s);
        }
      });

    // v4: 多 Agent 引擎 — 新增 6 表 + Settings 字段扩展
    this.version(4)
      .stores({
        lorebooks: 'id, name, updatedAt',
        presets: 'id, name, updatedAt',
        settings: 'key',
        chats: 'id, name, updatedAt',
        memories: 'id, saveId, createdAt, realTimestamp',
        plotEvents: 'id, saveId, parentId, status, updatedAt',
        characters: 'id, type',
        snapshots: 'id, saveId, index, timestamp',
        saves: 'id, slot, updatedAt',
        apiEndpoints: 'id, name',
      })
      .upgrade(async (tx) => {
        // 迁移现有 settings — 添加 v4 新字段
        const settings = await tx.table('settings').toCollection().toArray();
        for (const s of settings) {
          if (s.apiEndpoints === undefined) s.apiEndpoints = [];
          if (s.agentConfigs === undefined) s.agentConfigs = [];
          if (s.agentPipeline === undefined) {
            const { DEFAULT_AGENT_PIPELINE } = await import('../types/types');
            s.agentPipeline = DEFAULT_AGENT_PIPELINE;
          }
          if (s.cacheStrategy === undefined) s.cacheStrategy = 'userid_isolated';
          if (s.maxSnapshotsPerSave === undefined) s.maxSnapshotsPerSave = 30;
          if (s.maxMemoriesRecall === undefined) s.maxMemoriesRecall = 10;
          await tx.table('settings').put(s);
        }
      });

    // v5: Phase 4 — 剧情大纲表 + Settings 扩展字段
    this.version(5)
      .stores({
        lorebooks: 'id, name, updatedAt',
        presets: 'id, name, updatedAt',
        settings: 'key',
        chats: 'id, name, updatedAt',
        memories: 'id, saveId, createdAt, realTimestamp',
        plotEvents: 'id, saveId, parentId, status, updatedAt',
        characters: 'id, type',
        snapshots: 'id, saveId, index, timestamp',
        saves: 'id, slot, updatedAt',
        apiEndpoints: 'id, name',
        plotOutlines: 'id, saveId, updatedAt',
      })
      .upgrade(async (tx) => {
        // 迁移现有 settings — 添加 Phase 4 新字段
        const settings = await tx.table('settings').toCollection().toArray();
        for (const s of settings) {
          if (s.plotSettings === undefined) {
            const { DEFAULT_PLOT_SETTINGS } = await import('../types/types');
            s.plotSettings = DEFAULT_PLOT_SETTINGS;
          }
          if (s.embeddingEndpointId === undefined) s.embeddingEndpointId = null;
          if (s.embeddingModel === undefined) s.embeddingModel = 'Qwen/Qwen3-Embedding-8B';
          if (s.embeddingDimension === undefined) s.embeddingDimension = 4096;
          if (s.memoryCompressionThreshold === undefined) s.memoryCompressionThreshold = 100;
          // Fix: maxMemoriesRecall 默认改为 20
          if (s.maxMemoriesRecall === undefined || s.maxMemoriesRecall === 10)
            s.maxMemoriesRecall = 20;
          await tx.table('settings').put(s);
        }
      });

    // v6: Phase 4.6 — SaveProfile 存档档案
    this.version(6).stores({
      lorebooks: 'id, name, updatedAt',
      presets: 'id, name, updatedAt',
      settings: 'key',
      chats: 'id, name, updatedAt',
      memories: 'id, saveId, createdAt, realTimestamp',
      plotEvents: 'id, saveId, parentId, status, updatedAt',
      characters: 'id, type',
      snapshots: 'id, saveId, index, timestamp',
      saves: 'id, slot, updatedAt',
      apiEndpoints: 'id, name',
      plotOutlines: 'id, saveId, updatedAt',
      saveProfiles: 'saveId, updatedAt',
    });

    // v7: Phase 7d — 捏人预设表
    this.version(7).stores({
      lorebooks: 'id, name, updatedAt',
      presets: 'id, name, updatedAt',
      settings: 'key',
      chats: 'id, name, updatedAt',
      memories: 'id, saveId, createdAt, realTimestamp',
      plotEvents: 'id, saveId, parentId, status, updatedAt',
      characters: 'id, type',
      snapshots: 'id, saveId, index, timestamp',
      saves: 'id, slot, updatedAt',
      apiEndpoints: 'id, name',
      plotOutlines: 'id, saveId, updatedAt',
      saveProfiles: 'saveId, updatedAt',
      createPresets: 'id, name, updatedAt',
    });

    // v8: Phase 10h — 消息持久化表
    this.version(8).stores({
      lorebooks: 'id, name, updatedAt',
      presets: 'id, name, updatedAt',
      settings: 'key',
      chats: 'id, name, updatedAt',
      memories: 'id, saveId, createdAt, realTimestamp',
      plotEvents: 'id, saveId, parentId, status, updatedAt',
      characters: 'id, type',
      snapshots: 'id, saveId, index, timestamp',
      saves: 'id, slot, updatedAt',
      apiEndpoints: 'id, name',
      plotOutlines: 'id, saveId, updatedAt',
      saveProfiles: 'saveId, updatedAt',
      createPresets: 'id, name, updatedAt',
      messages: 'id, saveId, [saveId+turn]',
    });

    // v9: 数据字段规范 M1 — characters saveId 一等索引 (#43)；chats v3 遗留表删除 (#46)
    this.version(9)
      .stores({
        lorebooks: 'id, name, updatedAt',
        presets: 'id, name, updatedAt',
        settings: 'key',
        chats: null, // 删表
        memories: 'id, saveId, createdAt, realTimestamp',
        plotEvents: 'id, saveId, parentId, status, updatedAt',
        characters: 'id, saveId, type',
        snapshots: 'id, saveId, index, timestamp',
        saves: 'id, slot, updatedAt',
        apiEndpoints: 'id, name',
        plotOutlines: 'id, saveId, updatedAt',
        saveProfiles: 'saveId, updatedAt',
        createPresets: 'id, name, updatedAt',
        messages: 'id, saveId, [saveId+turn]',
      })
      .upgrade(async (tx) => {
        // 开发期迁移: 把 customFields.saveId 回填为一等字段（老数据仅开发自用）
        const chars = await tx.table('characters').toCollection().toArray();
        for (const c of chars) {
          if (!c.saveId) {
            c.saveId = c.customFields?.saveId ?? '';
            await tx.table('characters').put(c);
          }
        }
        // SaveProfile.variables 为 v9 新必填字段，存量记录回填空对象
        const profiles = await tx.table('saveProfiles').toCollection().toArray();
        for (const p of profiles) {
          if (p.variables === undefined) {
            p.variables = {};
            await tx.table('saveProfiles').put(p);
          }
        }
      });

    // v10: 数据字段规范 M5 — Snapshot 重定义（规范 §11.2）: 索引 index/timestamp → createdAt
    this.version(10)
      .stores({
        lorebooks: 'id, name, updatedAt',
        presets: 'id, name, updatedAt',
        settings: 'key',
        memories: 'id, saveId, createdAt, realTimestamp',
        plotEvents: 'id, saveId, parentId, status, updatedAt',
        characters: 'id, saveId, type',
        snapshots: 'id, saveId, createdAt',
        saves: 'id, slot, updatedAt',
        apiEndpoints: 'id, name',
        plotOutlines: 'id, saveId, updatedAt',
        saveProfiles: 'saveId, updatedAt',
        createPresets: 'id, name, updatedAt',
        messages: 'id, saveId, [saveId+turn]',
      })
      .upgrade(async (tx) => {
        // 旧快照开发数据直接清弃（结构不兼容: index/timestamp/寄生 variables → reason/turn/整份深拷贝）
        await tx.table('snapshots').clear();
      });

    // v11: 音频子系统 — 新增 3 表（纯增量，无 upgrade 回调）
    this.version(11).stores({
      lorebooks: 'id, name, updatedAt',
      presets: 'id, name, updatedAt',
      settings: 'key',
      memories: 'id, saveId, createdAt, realTimestamp',
      plotEvents: 'id, saveId, parentId, status, updatedAt',
      characters: 'id, saveId, type',
      snapshots: 'id, saveId, createdAt',
      saves: 'id, slot, updatedAt',
      apiEndpoints: 'id, name',
      plotOutlines: 'id, saveId, updatedAt',
      saveProfiles: 'saveId, updatedAt',
      createPresets: 'id, name, updatedAt',
      messages: 'id, saveId, [saveId+turn]',
      audioTracks: 'id, name, kind, *tags, updatedAt',
      audioBlobs: 'id',
      audioPlaylists: 'id, name, updatedAt',
    });

    // v12: 音频本地文件夹 — 新增 audioHandles 表（纯增量，无 upgrade 回调）
    // ⚠️ 这句曾写着「Dexie 要求每版重述完整 schema，漏写任一表即为删表」——
    //    **对 Dexie 4 不成立**（stores() 跨版累加，漏写的表从上一版继承；删表要显式
    //    写 `表名: null`，见 v9 的 `chats: null`）。留着它是反向指导，故更正（Q-26）。
    this.version(12).stores({
      lorebooks: 'id, name, updatedAt',
      presets: 'id, name, updatedAt',
      settings: 'key',
      memories: 'id, saveId, createdAt, realTimestamp',
      plotEvents: 'id, saveId, parentId, status, updatedAt',
      characters: 'id, saveId, type',
      snapshots: 'id, saveId, createdAt',
      saves: 'id, slot, updatedAt',
      apiEndpoints: 'id, name',
      plotOutlines: 'id, saveId, updatedAt',
      saveProfiles: 'saveId, updatedAt',
      createPresets: 'id, name, updatedAt',
      messages: 'id, saveId, [saveId+turn]',
      audioTracks: 'id, name, kind, *tags, updatedAt',
      audioBlobs: 'id',
      audioPlaylists: 'id, name, updatedAt',
      audioHandles: 'id',
    });

    // v13: 素材子系统 — 新增 assetMeta / assetBlobs 两表（纯增量，无 upgrade 回调，照 v11/v12 先例）
    //
    // 照本文件惯例重述全部 17 张旧表 —— 这是**约定**，不是 Dexie 的硬要求:
    // Dexie 4 的 Version.stores() 跨版本**累加** schema（dexie.js: `extend(storesSpec, ...)` 逐版合并），
    // 漏写的表会从上一版继承下来；真要删表必须显式写 `表名: null`（见上方 v9 的 `chats: null`）。
    // 仍然全量重述的理由: 每一版一眼可见完整形状，且与既有 v4–v12 写法一致。
    // （上方 v12 注释说"漏写即删表"—— 那句对 Dexie 4 不成立，见 database.test.ts 的升版回归测试。）
    //
    // 刻意不建的索引/表（设计 §4.1，各有理由）:
    //   · 独立 hash 索引 —— 去重按 (name, type) 定域，查询走 [name+type] 后在内存里比 hash，
    //     没有查询在背后的索引就是死重量。
    //   · assetHandles 表 —— v1 无 File System Access 层级（D5），等 v14 再做一次纯增量升版。
    //   · category 列 —— 由 type 经 categoryForType() 派生，落库即第二个真相来源（违反铁律4）。
    this.version(13).stores(
      withSchema(SCHEMA_V12, {
        assetMeta: 'id, name, type, [name+type], createdAt, updatedAt',
        assetBlobs: 'id',
      }),
    );

    // v14: 世界书迁出 localStorage + 创意工坊 — 新增 worldBooks / workshopProjects 两表
    //      （纯增量，无 upgrade 回调；迁移例程在 UI 层单独跑，见设计 D4）
    //
    // 照本文件惯例重述全部 19 张旧表（约定，非 Dexie 硬要求，见 v13 注释）。
    //
    // 🔴 刻意**不写** `lorebooks: null` / `settings: null`（设计 D3）:
    //    这两张是 v1–v3 遗留死表、生产零读写，但删表会永久抹掉长期用户可能仍存有的旧行。
    //    放着不花钱，导出也只是空数组。删除是独立的、需要明确决定的动作，不是本次迁移的附带损伤。
    //
    // 索引取舍:
    //   · worldBooks.partition —— 工坊过滤（按分区整体识别/开关/排除）是一等访问模式，保留。
    //   · workshopProjects 不建 rootProjectId / installState 索引 —— 项目量级是几十条，全表扫即可。
    this.version(14).stores(
      withSchema(SCHEMA_V13, {
        worldBooks: 'id, partition, updatedAt',
        workshopProjects: 'id, installedAt, updatedAt',
      }),
    );

    // v15: 美化规则迁出 localStorage（Phase 0b）— 新增 beautifierRules 一表
    //      （纯增量，无 upgrade 回调；迁移例程在 UI 层单独跑，复用 Phase 0 的六步）
    //
    // 🔴 必须**新开 v15 而不是就地改 v14**：v14 已在本分支存在，本地可能已有跑到 v14 的库，
    //    就地改 v14 不会触发 Dexie 升级，新表永远建不出来。
    //
    // 照本文件惯例重述全部 21 张旧表；同样刻意**不写**任何 `表名: null`（设计 D3）。
    //
    // 索引取舍：`group` 供设置页按分组折叠，`order` 供 processRules 排序取用；
    // 用户规则量级是几十条，不再多建索引。
    this.version(15).stores(withSchema(SCHEMA_V14, { beautifierRules: 'id, group, order' }));

    // v16: persistent storage for isolated beautifier regexes. Pure addition;
    // no upgrade callback and no existing table is removed.
    this.version(16).stores(SCHEMA_V16);

    // v17: 图像生成子系统（设计 §7.1）— 新增三表，纯增量，无 upgrade 回调。
    //
    // 索引取舍：
    //   · sceneImages 的 `[saveId+messageId]` 是**正文渲染的那条路径** —— 一条消息就几张，
    //     occurrence / take / pinned 在内存里挑，不再往复合索引里塞第三段。
    //   · `turn` 供图鉴按剧情顺序排序；`saveId` 供图鉴整取与 D23 去重扫描。
    //   · imagePresets 主键是 `${kind}:${name}`（D40）—— 幻想设定里人名与地名会撞车，
    //     合表之后不能再拿 name 当主键。`name` 另建索引，值保持**原样**供 `===` 匹配
    //     （铁律 1：不 trim / 不折叠大小写 / 不 NFKC）。
    this.version(17).stores(
      withSchema(SCHEMA_V16, {
        sceneImages: 'id, saveId, messageId, [saveId+messageId], turn',
        sceneImageBlobs: 'id',
        imagePresets: 'key, kind, name',
      }),
    );

    /**
     * v18 —— 地点视觉预设废除（D59）。
     *
     * 表结构一个字没变，只删数据：`kind === 'location'` 的行从此没有任何读者
     * （`composePrompt` 不再查表、设置页也没有那个页签了）。留着就是**看不见的
     * 垃圾**——用户删不掉、UI 不显示、下一个读这张表的人还得先搞懂它们是什么。
     *
     * 🔴 只删 location，character 一行不动：那是 D56 里「初始定义」的真源。
     */
    // 🔴 **不带 `.stores()`**：表结构没变，这一版只搬数据。带上就得把 v17 的全套表名
    //    再抄一遍（`withSchema(SCHEMA_V16, …)` 里没有 sceneImages），抄漏一张就是删表。
    this.version(18).upgrade(async (tx) => {
      await tx.table('imagePresets').where('kind').equals('location').delete();
    });

    // v19 (D56): 角色外貌会话副本。`saveId` 单独建索引 —— 「整档重置」与
    // `deleteSaveSlot` 都是按存档整批删，没有它就得全表扫。
    this.version(19).stores({ characterAppearances: 'key, saveId, name' });

    // v20 (内容-引擎分离波 1 / D18): contentPacks 表 —— 安装持久化的唯一真源。
    //
    // 🔴 payload 是整包 ContentPack：恢复默认 / 卸载 / 升级 diff 不需要重新拿文件。
    //    🔴 **不进 FullBackup**（D18）：payload 进备份 = 每份日常备份都是可自由转发的
    //       完整内容包 + 体积翻倍；备份/恢复一致性由 `reconcilePackState()` 解决。
    //
    // 索引取舍：只建 `packId` 主键。安装/卸载/升级/对账全部按 packId 直查，无第二索引需求。
    // 与 v19 同款用对象字面量（仅声明本版新增表，旧表跨版继承，Dexie 4 累加语义）。
    this.version(20).stores({ contentPacks: 'packId' });

    // v21 (2026-08-07): 地图字节本地缓存 —— url 主键，同一图源天然去重。
    this.version(21).stores({ mapBlobs: 'url' });

    /**
     * v22 (2026-08-17): 快照拆表 —— `snapshots` 只留元数据，重载荷搬进 `snapshotPayloads`。
     *
     * 为什么要拆：快照行整份内嵌 characters / saveProfile / plotEvents / **messages**，
     * 而每回合都会跑的两个动作（`getSnapshots` 列表、`trimSnapshots` 淘汰）只用得上
     * `turn` 与 `createdAt` —— 却要把约 30 份整档对话历史在主线程上反序列化一遍。
     *
     * 索引取舍：`id` 主键与元数据行同值（一对一，join 免查询）；`saveId` 供按存档级联
     * 删除与单存档导出整批取（与 characterAppearances 同口径）。
     *
     * upgrade：逐行搬。载荷四字段移出去、元数据行只留五个字段 + 顺手回填 `preview`
     * （否则存量快照在面板上会集体丢掉「主角 HP / 游戏内日期」那一行）。
     * 🔴 不走 `Collection.modify()`：要往**另一张表**写行，modify 的回调里做跨表写
     *    在 Dexie 里不是受支持的用法。
     * 🔴 **也不先 `toArray()` 一次性捞全表**（2026-08-17 评审修）：胖行内嵌整份对话历史，
     *    重度多存档库里那一下就是几百 MB 同时驻留内存 —— 而升版是**原子的、每次启动都重试**，
     *    一旦 OOM，应用就永久卡在打不开数据库的状态，用户侧无路可走。
     *    改成先取主键（字符串，轻）再逐行 get → 写载荷 → 覆盖成瘦元数据：
     *    同一个升版事务内完成，终态与批量版逐字节相同，而内存占用只有**一行**。
     */
    this.version(22)
      .stores({ snapshotPayloads: 'id, saveId' })
      .upgrade(async (tx) => {
        const snapshots = tx.table('snapshots');
        const payloadTable = tx.table('snapshotPayloads');
        const keys = await snapshots.toCollection().primaryKeys();
        for (const key of keys) {
          const row = (await snapshots.get(key)) as Snapshot | undefined;
          if (!row) continue;
          const { meta, payload } = splitSnapshot(row);
          // 顺序：先写载荷再瘦身元数据 —— 整个升版是一个事务，中途失败整体回滚，
          // 不会留下「元数据已剥、载荷没写」这种半条快照。
          if (payload) await payloadTable.put(payload);
          await snapshots.put(meta);
        }
      });

    this.version(23).stores({ apiRateLimitPolicies: 'credentialId, updatedAt' });
    this.version(24).stores({ debugTurns: 'id, saveId, [saveId+startedAt]' });
    this.version(25).stores({ imageApiConnections: 'id, provider, name' });

    /**
     * v26 (2026-09-26，问题 2): Delta 会话持久化表。
     *
     * 为什么加表而不是塞进别的表：它是 per-(saveId, agentId) 的 rebuildable 缓存，
     * 与任何既有实体不同生命期 —— 既不随快照/导出走，又要能独立按 saveId 级联删。
     *
     * 索引取舍：`key` 主键（= `${saveId}\u0000${agentId}`，与 assembler 的 sessionKey 同源）；
     * `saveId` 单独建索引供 deleteSaveSlot / invalidate(saveId) 整批删。
     */
    this.version(26).stores({ promptSessions: 'key, saveId' });

    /**
     * v27 (2026-10-04): Story 上下文 v2 的每回合短期摘要片段。
     * `saveId` 索引供按存档整取 / 级联删；来源回合的查找在内存里做（一档至多几千条）。
     * 普通存档永远不写这张表，所以升版不需要任何数据迁移。
     */
    this.version(27).stores({ storyTurnSummaries: 'id, saveId' });

    /**
     * v28 (2026-10-04): Story 上下文 v2 的阶段归档记录。第 2 区长期总览不另存 ——
     * 它就是当前分支上有效归档的有序列表（见 StoryArchiveRecord）。同样只有测试档会写。
     */
    this.version(28).stores({ storyArchives: 'id, saveId' });
    this.version(29).stores({ storyArchiveRetries: 'id, saveId' });

    /**
     * v30 (2026-10-02，战斗重写 Phase 2): 协议驱动战斗沙盒的在办战斗表。
     *
     * 每存档至多一场战斗 → 主键就是 `saveId`；`updatedAt` 索引供将来清理陈旧行。
     * **rebuildable 缓存**：不进 FullBackup / 单存档导出，删存档级联删。
     *
     * 编号说明：本表在原分支上是 v27，与 master 的 Story v2（v27/v28/v29）撞号，
     * 合并时顺延到 v30 —— 旧库 v26 直接升上来即可，v30 只做加表。
     */
    this.version(30).stores({ combatSandboxes: 'saveId, updatedAt' });
    this.version(31).stores({ characterChronicle: 'id, saveId, [saveId+characterId]' });
    // New immutable generation mode: existing future-version gates keep older apps from
    // importing direct_cached saves and silently running them as Agent. No data rewrite.
    this.version(32).stores({});
    // 日历 v1：每存档一行，主键 saveId。只加表，不改既有数据。
    this.version(33).stores({ saveCalendars: 'saveId' });
    // 引擎日志：只加表。saveId 为空串 = 应用级，layer 0 = 无回合（约定见 engine-logger.ts）
    this.version(34).stores({ engineLogs: '++seq, [saveId+layer]' });
    // 自制开局条目全局库：只加表。主键是条目 id（`custom_<category>_<uuid8>`）
    this.version(35).stores({ createCustomItems: 'id, category, updatedAt' });
    // 插件系统：只加三张表，不改既有数据。
    this.version(36).stores({
      plugins: 'id',
      pluginFiles: '[pluginId+path], pluginId',
      pluginKv: '[pluginId+key], pluginId',
    });

    /**
     * v37 (实机测试数据收集): 只加两张设备本地表，不动任何既有表。
     * 不进 FullBackup / 单存档导出、删存档不级联 —— 与 apiEndpoints 同属「这台设备的」数据。
     * 编号说明：原分支为 v36，与 master PR #189 的插件三张表撞号，合入时保留 v36 给插件、顺延至 v37。
     */
    this.version(37).stores({
      playtestEvents: 'id, at, kind, uploadedAt',
      playtestReports: 'id, at, uploadedAt',
    });
    // 旧包需在解锁之后迁移，数据库升级只建表。
    this.version(38).stores({ libraryAssetMeta: 'sha256', libraryAssetBlobs: 'sha256' });
  }
}

let dbInstance: AppDatabase | null = null;

export function getDatabase(): AppDatabase {
  if (!dbInstance) {
    dbInstance = new AppDatabase();
  }
  return dbInstance;
}

export async function initializeDatabase(): Promise<void> {
  const db = getDatabase();

  const presetCount = await db.presets.count();
  if (presetCount === 0) {
    const { createDefaultPreset } = await import('../types/types');
    const defaultPreset = createDefaultPreset();
    await db.presets.add({
      ...defaultPreset,
      id: crypto.randomUUID(),
      createdAt: Date.now(),
      updatedAt: Date.now(),
    } as ChatPreset);
  }

  // 🪦 Q-06：不再播种 `settings` 行。这张表曾是引擎侧读设置的地方，而前端设置的
  //    真源在 localStorage —— 播种出来的那行只会是一份永远停在 DEFAULT_SETTINGS 的
  //    影子配置，让「设置页改了、引擎行为没变」这类问题看起来像是引擎的锅。
  //    引擎现在经 `engine-settings` 注入缝读真源。表本身按数据安全约定保留（删表要写
  //    `表名: null`，会永久抹掉老用户的行），只是停止读写。
}

export async function clearMapBlobs(): Promise<void> {
  await getDatabase().mapBlobs.clear();
}

export async function clearAllData(): Promise<void> {
  invalidateAllDirectContexts();
  deletedSaveIds.clear();
  const db = getDatabase();
  await db.delete();
  dbInstance = null;
  await scrubTurnPreferencesPlaintext({ clearAll: true });
  await scrubTurnFloorsPlaintext();
}

// ========== Full Backup (v4) ==========

export interface FullBackup {
  characterChronicle?: import('../types/types-character').CharacterChronicleEntry[];
  /** v33 起；旧备份缺席 = 保留本机仍有对应存档的日历行 */
  saveCalendars?: import('../types/types-calendar').SaveCalendar[];
  /**
   * v36 插件全局数据；旧备份缺席 = 保留本机的行。
   * 🔴 `plugins` / `pluginFiles` 刻意不在备份里（Q6）：包字节进备份 = 每份日常备份都夹带可执行的第三方代码。
   */
  pluginKv?: PluginKvRecord[];
  version: number;
  exportedAt: number;
  lorebooks: Lorebook[];
  presets: ChatPreset[];
  /** @deprecated 仅用于识别旧备份；新备份不导出设备本地设置与其中可能残留的凭据。 */
  settings?: AppSettings[];
  // v4
  memories: MemoryRecord[];
  plotEvents: PlotEvent[];
  characters: CharacterState[];
  /**
   * v22 拆表后这里是**元数据行**；整档载荷在下面的 `snapshotPayloads`。
   *
   * 🔴 导入侧对**两种形状都要认**：旧备份（v21 及以前）的 snapshots 行整份内嵌
   *    characters/saveProfile/plotEvents/messages，那时没有 `snapshotPayloads` 字段。
   *    归一化在 `normalizeSnapshotBackupRows`，判据是载荷字段在不在、不是版本号。
   */
  snapshots: SnapshotMeta[];
  /** v22 快照重载荷（旧备份缺此字段 → 由 snapshots 行就地拆出） */
  snapshotPayloads: SnapshotPayload[];
  saves: SaveSlot[];
  /** @deprecated API 端点与凭据是设备本地数据；新备份不导出，导入也不会改动。 */
  apiEndpoints?: ApiEndpoint[];
  /** v23 API 凭据级 RPM 策略；旧备份缺席时导入不碰现有策略。 */
  apiRateLimitPolicies: ApiRpmPolicy[];
  // v5 Phase 4
  plotOutlines: PlotOutline[];
  // v6 Phase 4.6
  saveProfiles: SaveProfile[];
  // v7 Phase 7d
  createPresets: CreatePresetRecord[];
  /** v35 自制开局条目全局库；旧备份缺席 = 导入时整表不动，[] = 清空 */
  createCustomItems?: CreateCustomItemRecord[];
  // v8 Phase 10h
  messages: ChatMessage[];
  // v14 创意工坊 / 世界书迁出 localStorage（设计 D5）—— 旧备份缺这两个字段，导入侧必须容忍
  worldBooks: WorldBook[];
  workshopProjects: WorkshopProject[];
  // v15 美化规则迁出 localStorage（Phase 0b）—— 同样是「旧备份缺字段」的三态语义。
  // 只含**用户规则**；内置预设规则是派生缓存，不进备份（导入方启动时自己从磁盘算）。
  beautifierRules: BeautifierRule[];
  // v16 隔离正则持久 KV。旧备份缺字段时，导入侧保留现有表。
  regexStorage: RegexStorageRecord[];
  // v17 图像生成（设计 §7.3）—— 同样是「旧备份缺字段」的三态语义。
  //
  // 🔴 `sceneImageBlobs` **刻意不在这里**：FullBackup 是一份 JSON，字节进 JSON 就得
  //    base64，与 audioBlobs / assetBlobs 同口径排除。进备份的只有元数据，而元数据
  //    是**配方**（prompt + seed + model + 标题说明）—— 恢复出来是一份读得通的图鉴
  //    目录，随时可一键重画。图片字节走「导出本存档插画」那条独立 zip 路径。
  sceneImages: SceneImageRecord[];
  imagePresets: ImagePreset[];
  // v19 角色外貌会话副本（D56）。**与 sceneImages 同为「每存档」数据，必须同进同出** ——
  // 少了它，导出再导入之后每个角色的本档变化（换了衣服 / 留了疤）会静默退回基线，
  // 而存档的其余部分完好，于是症状看起来像「AI 忘了她换过装」而不是「备份没收这张表」。
  // 纯文本 patch，体积与 imagePresets 同量级。
  characterAppearances: CharacterSessionAppearance[];
  // v27 Story 上下文 v2 每回合摘要（只有测试档有行）。旧备份缺字段 → 导入时整表不动。
  storyTurnSummaries?: StoryTurnSummaryRecord[];
  // v28 Story 上下文 v2 阶段归档（只有测试档有行）。同上：旧备份缺字段时导入后为空。
  storyArchives?: StoryArchiveRecord[];
  storyArchiveRetries?: StoryArchiveRetryRecord[];

  // 🔴 **contentPacks 不在这个列表里，也不会被加进来**（D18 / §5.7）：
  //    payload 进备份 = 每份日常备份都是可自由转发的完整内容包 + 体积翻倍。
  //    备份/恢复一致性由 `reconcilePackState()` 解决 —— 它挂在 `importAllData` 收尾，
  //    逐 pack 拥有项比对（payload 现算 hash vs 恢复行 hash），失配只报 needs_attention、
  //    不自动改任何一边。
}

export async function exportAllData(): Promise<FullBackup> {
  await migrateLegacyContentPacks();
  await purgeProtectedPackPlaintext();
  const db = getDatabase();
  const [
    characterChronicle,
    saveCalendars,
    lorebooks,
    presets,
    memories,
    plotEvents,
    characters,
    snapshots,
    snapshotPayloads,
    saves,
    apiRateLimitPolicies,
    plotOutlines,
    saveProfiles,
    createPresets,
    createCustomItems,
    messages,
    worldBooks,
    workshopProjects,
    beautifierRules,
    regexStorage,
    sceneImages,
    imagePresets,
    characterAppearances,
    storyTurnSummaries,
    storyArchives,
    storyArchiveRetries,
    pluginKv,
  ] = await Promise.all([
    db.characterChronicle.toArray(),
    db.saveCalendars.toArray(),
    db.lorebooks.toArray(),
    db.presets.toArray(),
    db.memories.toArray(),
    db.plotEvents.toArray(),
    db.characters.toArray(),
    db.snapshots.toArray(),
    db.snapshotPayloads.toArray(),
    db.saves.toArray(),
    db.apiRateLimitPolicies.toArray(),
    db.plotOutlines.toArray(),
    db.saveProfiles.toArray(),
    db.createPresets.toArray(),
    db.createCustomItems.toArray(),
    db.messages.toArray(),
    db.worldBooks.toArray(),
    db.workshopProjects.toArray(),
    db.beautifierRules.toArray(),
    db.regexStorage.toArray(),
    db.sceneImages.toArray(),
    db.imagePresets.toArray(),
    db.characterAppearances.toArray(),
    db.storyTurnSummaries.toArray(),
    db.storyArchives.toArray(),
    db.storyArchiveRetries.toArray(),
    db.pluginKv.toArray(),
  ]);
  const filterOfficialBlocks = shouldStripProtectedPersistence();
  const exportedPresets = filterOfficialBlocks
    ? presets.filter((preset) => !isOfficialOrProtectedPresetRow(preset))
    : presets;
  const exportedWorldBooks = filterOfficialBlocks
    ? worldBooks.filter(
        (book) => !isOfficialOrProtectedWorldBookRow(book) && !isWorkshopWorldBookRow(book),
      )
    : worldBooks;
  const exportedWorkshopProjects = filterOfficialBlocks ? [] : workshopProjects;
  const exportedBeautifierRules = beautifierRules.filter(
    (rule) =>
      !rule.isBuiltin &&
      !isReservedOfficialBeautifierRuleId(rule.id) &&
      !(filterOfficialBlocks && isWorkshopBeautifierRuleId(rule.id)),
  );
  const exportedSaves = filterOfficialBlocks ? saves.map(sanitizeSaveRow) : saves;
  const exportedCharacters = filterOfficialBlocks
    ? characters.map(sanitizeCharacterStateDefinition)
    : characters;
  const exportedSnapshotPayloads = filterOfficialBlocks
    ? snapshotPayloads.map(sanitizeSnapshotPayloadRow)
    : snapshotPayloads;
  const exportedSceneImages = filterOfficialBlocks
    ? sceneImages.map(sanitizeSceneImageRowForExport)
    : sceneImages;
  const exportedCreatePresets = filterOfficialBlocks
    ? createPresets.map(sanitizeCreatePresetRecord)
    : createPresets;
  const exportedSaveProfiles = filterOfficialBlocks
    ? saveProfiles.map(sanitizeSaveProfileRow)
    : saveProfiles;

  return {
    version: DB_VERSION,
    characterChronicle,
    saveCalendars,
    exportedAt: Date.now(),
    lorebooks,
    presets: exportedPresets,
    memories,
    plotEvents,
    characters: exportedCharacters,
    snapshots,
    snapshotPayloads: exportedSnapshotPayloads,
    saves: exportedSaves,
    apiRateLimitPolicies,
    plotOutlines,
    saveProfiles: exportedSaveProfiles,
    createPresets: exportedCreatePresets,
    createCustomItems,
    messages,
    worldBooks: exportedWorldBooks,
    workshopProjects: exportedWorkshopProjects,
    beautifierRules: exportedBeautifierRules,
    regexStorage,
    sceneImages: exportedSceneImages,
    imagePresets,
    characterAppearances,
    storyTurnSummaries,
    storyArchives,
    storyArchiveRetries,
    pluginKv,
  };
}

/**
 * 前向版本闸门 —— **备份比本机新就拒**（两个导入器共用，2026-08-17 评审补）。
 *
 * 🔴 症状全在**日后**，而且没有一句话提到版本：v22 的备份导进 v21 的旧版本，
 *    `snapshotPayloads` 那张表在旧库里压根不存在，于是快照全成了空壳（元数据在、载荷丢），
 *    用户当时看不出任何异常 —— 直到某天点「恢复快照」，收获一句 `DataError`。
 *    每加一张表就多一种这样的静默残档，所以判据只能落在版本号上。
 *
 * **只堵一个方向**：戳更老或缺席一律照旧导入（三态容忍是硬要求，用户手里的老备份
 * 必须永远导得进来）。`Number.isFinite` 那道校验由各调用方在此之前完成。
 */
export function assertBackupNotFromFuture(version: number): void {
  if (version > DB_VERSION) {
    throw new Error(
      `备份版本过新：这份备份来自数据库 v${version}，当前应用只支持到 v${DB_VERSION}。` +
        `请先更新应用到最新版本再导入 —— 现在导入会得到一批读不出来的残档。`,
    );
  }
}

/**
 * 🔒 P0-04: 校验备份完整性 —— 空 `{}` / 残缺备份此前会让各事务的 clear() 先执行、
 * bulkPut 因字段非数组全跳过，结果全库被清空。此处要求 version 存在且实体字段为数组。
 *
 * 2026-08-17 起还多一道**前向版本闸门**（`assertBackupNotFromFuture`）。
 */
function validateBackupOrThrow(backup: any): asserts backup is FullBackup {
  if (!backup || typeof backup !== 'object') {
    throw new Error('备份格式无效：非对象');
  }
  if (typeof backup.version !== 'number' || !Number.isFinite(backup.version)) {
    throw new Error('备份格式无效：缺少有效的 version 字段');
  }
  assertBackupNotFromFuture(backup.version);
  const arrayFields: Array<keyof FullBackup> = [
    'lorebooks',
    'presets',
    'settings',
    'memories',
    'plotEvents',
    'characters',
    'snapshots',
    // v22 新增 —— 同上，旧备份缺这个字段照常通过（快照载荷从 snapshots 行就地拆出）
    'snapshotPayloads',
    'saves',
    'apiEndpoints',
    'apiRateLimitPolicies',
    'plotOutlines',
    'saveProfiles',
    'createPresets',
    'createCustomItems',
    'messages',
    // v14 新增 —— 此循环只在字段**存在且非数组**时报错，旧备份缺这两个字段照常通过
    'worldBooks',
    'workshopProjects',
    'beautifierRules',
    'regexStorage',
    'sceneImages',
    'imagePresets',
    'characterAppearances',
    'characterChronicle',
    'saveCalendars',
    'storyTurnSummaries',
    'storyArchives',
    'storyArchiveRetries',
    'pluginKv',
  ];
  for (const f of arrayFields) {
    const v = backup[f];
    if (v !== undefined && !Array.isArray(v)) {
      throw new Error(`备份格式无效：字段 ${String(f)} 必须是数组`);
    }
  }
}

export async function importAllData(backup: FullBackup): Promise<ReconcileResult> {
  // 🔒 P0-04: 先验证 —— 不合法的备份（空对象/残缺结构）直接拒绝，不进入 clear 流程
  validateBackupOrThrow(backup);

  // Phase 3 双块隔离防火墙：严格模式下全库导入仅允许还原玩家自定义块数据，
  // 剔除任何夹带的 builtIn: true、官方保留书/预设/美化规则 ID、fated: 官方 UID 与未授权受保护明文，
  // 堵死借全库备份绕过 Discord 登录与加密包校验直接向 IndexedDB 灌入官方内容的通道。
  const stripProtected = shouldStripProtectedPersistence();
  const effectiveBackup: FullBackup = {
    ...backup,
    ...(Array.isArray(backup.beautifierRules)
      ? {
          beautifierRules: backup.beautifierRules
            .filter(
              (r) =>
                !r.isBuiltin &&
                !isReservedOfficialBeautifierRuleId(r.id) &&
                !(stripProtected && isWorkshopBeautifierRuleId(r.id)),
            )
            .map((r) => ({ ...r, isBuiltin: false })),
        }
      : {}),
    ...(stripProtected && Array.isArray(backup.presets)
      ? { presets: backup.presets.filter((p) => !isOfficialOrProtectedPresetRow(p)) }
      : {}),
    ...(stripProtected && Array.isArray(backup.worldBooks)
      ? {
          worldBooks: backup.worldBooks
            .filter((b) => !isOfficialOrProtectedWorldBookRow(b) && !isWorkshopWorldBookRow(b))
            .map((b) => ({ ...b, builtIn: false })),
        }
      : {}),
    ...(stripProtected ? { workshopProjects: undefined } : {}),
    ...(stripProtected && Array.isArray(backup.saves)
      ? { saves: backup.saves.map(sanitizeSaveRow) }
      : {}),
    ...(stripProtected && Array.isArray(backup.characters)
      ? { characters: backup.characters.map(sanitizeCharacterStateDefinition) }
      : {}),
    ...(stripProtected && Array.isArray(backup.snapshotPayloads)
      ? { snapshotPayloads: backup.snapshotPayloads.map(sanitizeSnapshotPayloadRow) }
      : {}),
    ...(stripProtected && Array.isArray(backup.createPresets)
      ? { createPresets: backup.createPresets.map(sanitizeCreatePresetRecord) }
      : {}),
    ...(stripProtected && Array.isArray(backup.saveProfiles)
      ? { saveProfiles: backup.saveProfiles.map(sanitizeSaveProfileRow) }
      : {}),
  };

  const db = getDatabase();
  const floorSaveIds = await listTurnFloorSaveIds();
  // 子事务共享外层 IndexedDB 事务。任意一张表失败都回滚到原始数据，
  // 无需把已脱敏的对外导出当作内部快照，也避免覆盖同时发生的写入。
  await db.transaction(
    'rw',
    [
      db.lorebooks,
      db.presets,
      db.memories,
      db.plotEvents,
      db.characters,
      db.snapshots,
      db.snapshotPayloads,
      db.saves,
      db.apiRateLimitPolicies,
      db.plotOutlines,
      db.saveProfiles,
      db.createPresets,
      db.createCustomItems,
      db.messages,
      db.worldBooks,
      db.workshopProjects,
      db.beautifierRules,
      db.regexStorage,
      db.sceneImages,
      db.imagePresets,
      db.characterChronicle,
      db.saveCalendars,
      db.pluginKv,
      db.characterAppearances,
      db.storyTurnSummaries,
      db.storyArchives,
      db.storyArchiveRetries,
      db.combatSandboxes,
      db.promptSessions,
      db.debugTurns,
    ],
    async () => {
      // 授权包备份不携带工坊。恢复自建内容时保留本机已安装项目的书和规则。
      if (stripProtected) {
        if (effectiveBackup.worldBooks)
          effectiveBackup.worldBooks.push(
            ...(await db.worldBooks.filter(isWorkshopWorldBookRow).toArray()),
          );
        if (effectiveBackup.beautifierRules)
          effectiveBackup.beautifierRules.push(
            ...(await db.beautifierRules
              .filter((rule) => isWorkshopBeautifierRuleId(rule.id))
              .toArray()),
          );
      }
      await doImportAllData(db, effectiveBackup, floorSaveIds);
      await clearSaveRuntimeCaches(db);
    },
  );
  invalidateAllDirectContexts();
  for (const save of effectiveBackup.saves ?? []) deletedSaveIds.delete(save.id);

  // 内容-引擎分离波 1 / D18 / §5.7：恢复完成后跑对账。
  // contentPacks 不进备份，所以恢复可能让 pack 拥有的 worldBooks/presets 行与 payload
  // 失配（旧备份清了表 / 手编备份删了字段）。对账只读 + 报告，不自动改任何一边；
  // 唯一的写动作是 `activePresetId` 悬空时从 payload 重导 story 预设（D18 明确分支）。
  // 🔴 reconcile 自身绝不再调 importAllData（会递归），也不读 backup（只看现状 vs payload）。
  await purgeProtectedPackPlaintext();
  return reconcilePackState();
}

/**
 * 整库恢复后清掉「不进 FullBackup、按 saveId 挂靠」的运行时缓存（2026-11-20）。
 *
 * 全量备份保留原存档 id，所以恢复一份**更旧**的备份后，这些表里同 saveId 的行描述的是
 * 「未来」的状态：`combatSandboxes` 会被 resumeCombatSandbox 续上一场旧状态里尚未发生
 * 的战斗并把结算写回旧存档；`promptSessions` 带着更晚的 delta transcript 续用；
 * `debugTurns` 的调试回合指向已不存在的消息。三者都是可重建缓存，清空即安全。
 *
 * 刻意**不清**的同类表：
 * - `engineLogs`：诊断日志，不参与任何状态续用；保留恢复前后的日志对排障更有用。
 * - `sceneImageBlobs`：图片字节，备份不带（§7.3），清了无法重建。
 * 其余按 saveId 隔离的表都进 FullBackup，已由 doImportAllData 整表替换。
 */
async function clearSaveRuntimeCaches(db: ReturnType<typeof getDatabase>): Promise<void> {
  await db.transaction('rw', db.combatSandboxes, db.promptSessions, db.debugTurns, async () => {
    await db.combatSandboxes.clear();
    await db.promptSessions.clear();
    await db.debugTurns.clear();
  });
}

/** 在导入事务内分组替换备份覆盖的表。 */
async function doImportAllData(
  db: ReturnType<typeof getDatabase>,
  backup: FullBackup,
  floorSaveIds: ReadonlySet<string> = new Set(),
): Promise<void> {
  // `settings` 是生产死表，但历史行可能仍含 API Key。SEC-01 起它与 apiEndpoints 一样
  // 视为设备本地敏感数据：普通备份不导出，导入旧包时也不读取或覆盖。
  await db.transaction('rw', db.lorebooks, async () => {
    await db.lorebooks.clear();
    if (Array.isArray(backup.lorebooks)) await db.lorebooks.bulkPut(backup.lorebooks);
  });

  // 🔴 内容-引擎分离波 1 / D22：presets 拆出 lorebooks/settings 事务，改三态护栏。
  //   此前与死表同段无条件 clear —— 手编/裁剪过的备份（删了 presets 字段）导入会
  //   静默清空 Dexie 预设表。改三态语义（与 v14/v15 同款）：
  //   · undefined（字段缺席，手编备份）→ 整张表原样不动，连 clear 都不执行
  //   · []（字段存在但为空）          → 合法的「确实没有预设」，照常 clear
  //   · 有数据                         → 清空后整表覆盖
  //   注：「旧备份抹掉 pack 预设」的真正救济是 D18 reconcilePackState（T5），不是这条护栏。
  await db.transaction('rw', db.presets, async () => {
    if (backup.presets !== undefined) {
      await db.presets.clear();
      if (Array.isArray(backup.presets)) await db.presets.bulkPut(backup.presets);
    }
  });

  await db.transaction('rw', db.memories, db.plotEvents, db.characters, async () => {
    await db.memories.clear();
    await db.plotEvents.clear();
    await db.characters.clear();
    if (Array.isArray(backup.memories)) await db.memories.bulkPut(backup.memories);
    if (Array.isArray(backup.plotEvents)) await db.plotEvents.bulkPut(backup.plotEvents);
    if (Array.isArray(backup.characters)) {
      // v9: 旧备份（pre-v9）角色只有 customFields.saveId，回填一等字段，否则索引查询查不到
      const normalizedChars = backup.characters.map((c: any) => ({
        ...c,
        saveId: c.saveId ?? c.customFields?.saveId ?? '',
      }));
      await db.characters.bulkPut(normalizedChars);
    }
  });

  await db.transaction('rw', db.snapshots, db.snapshotPayloads, db.saves, async () => {
    await db.snapshots.clear();
    await db.snapshotPayloads.clear();
    await db.saves.clear();
    if (Array.isArray(backup.snapshots)) {
      // v22 拆表：新备份两个字段各就各位，旧备份只有内嵌的 snapshots —— 归一化吃下两种
      const { metas, payloads } = normalizeSnapshotBackupRows(
        backup.snapshots,
        Array.isArray(backup.snapshotPayloads) ? backup.snapshotPayloads : [],
      );
      if (metas.length > 0) await db.snapshots.bulkPut(metas);
      if (payloads.length > 0) await db.snapshotPayloads.bulkPut(payloads);
    }
    if (Array.isArray(backup.saves)) {
      await db.saves.bulkPut(backup.saves);
    }
  });

  // v23：旧备份对 RPM 策略无话可说，字段缺席时整表保留。
  await db.transaction('rw', db.apiRateLimitPolicies, async () => {
    if (backup.apiRateLimitPolicies !== undefined) {
      await db.apiRateLimitPolicies.clear();
      if (Array.isArray(backup.apiRateLimitPolicies)) {
        await db.apiRateLimitPolicies.bulkPut(backup.apiRateLimitPolicies);
      }
    }
  });

  await db.transaction('rw', db.plotOutlines, db.saveProfiles, async () => {
    await db.plotOutlines.clear();
    await db.saveProfiles.clear();
    if (Array.isArray(backup.plotOutlines)) await db.plotOutlines.bulkPut(backup.plotOutlines);
    if (Array.isArray(backup.saveProfiles)) {
      // v9: SaveProfile.variables 现为必填字段，旧备份缺失时回填空对象
      const normalizedProfiles = backup.saveProfiles.map((p: any) => ({
        ...p,
        variables: p.variables ?? {},
      }));
      await db.saveProfiles.bulkPut(normalizedProfiles);
    }
  });

  // v7 transaction
  await db.transaction('rw', db.createPresets, async () => {
    await db.createPresets.clear();
    if (Array.isArray(backup.createPresets)) await db.createPresets.bulkPut(backup.createPresets);
  });

  // v35 自制开局条目全局库 —— 三态语义：缺席（旧备份）整表不动 / [] 清空 / 有数据整表覆盖
  await db.transaction('rw', db.createCustomItems, async () => {
    if (backup.createCustomItems !== undefined) {
      await db.createCustomItems.clear();
      if (Array.isArray(backup.createCustomItems)) {
        await db.createCustomItems.bulkPut(backup.createCustomItems);
      }
    }
  });

  await db.transaction('rw', db.messages, async () => {
    await db.messages.clear();
    if (Array.isArray(backup.messages)) await db.messages.bulkPut(backup.messages);
  });

  // v14 transaction — 🔴 与上面各段**语义不同**，不要照抄成「先 clear 再守卫」:
  //
  // 世界书迁进 Dexie 之后，worldBooks 里装着用户导入的书、自建的书、以及对内置书的全部编辑。
  // pre-v14 的备份根本没有 `worldBooks` 字段（那时书还在 localStorage，压根不在备份里）——
  // 它对这张表**无话可说**，就不该有权删它。无条件 clear 会让「恢复一份旧备份」这个动作
  // 静默抹掉用户全部世界书（内置书下次启动能 fetch 回来，用户自己的书和编辑永久丢失）。
  //
  // 因此按字段**存在与否**分流，两者必须区分，不可用 `?? []` 把 undefined 抹平成 []:
  //   · undefined（字段缺席，pre-v14 备份）→ 整张表原样不动，连 clear 都不执行
  //   · []（字段存在但为空，v14+ 备份）    → 合法的「用户确实没有世界书」，照常 clear
  await db.transaction('rw', db.worldBooks, db.workshopProjects, async () => {
    if (backup.worldBooks !== undefined) {
      await db.worldBooks.clear();
      if (Array.isArray(backup.worldBooks)) await db.worldBooks.bulkPut(backup.worldBooks);
    }
    if (backup.workshopProjects !== undefined) {
      await db.workshopProjects.clear();
      if (Array.isArray(backup.workshopProjects))
        await db.workshopProjects.bulkPut(backup.workshopProjects);
    }
  });

  // v15 transaction — 与上面 v14 段**同一套三态语义**（Phase 0b）:
  //   · undefined（字段缺席，pre-v15 备份）→ 整张表原样不动，连 clear 都不执行
  //   · []（字段存在但为空）               → 合法的「用户确实没有自定义规则」，照常 clear
  //   · 有数据                             → 清空后整表覆盖
  // 守卫必须在 clear() **之前**，不可写成「先 clear 再 if」。
  await db.transaction('rw', db.beautifierRules, async () => {
    if (backup.beautifierRules !== undefined) {
      await db.beautifierRules.clear();
      if (Array.isArray(backup.beautifierRules))
        await db.beautifierRules.bulkPut(backup.beautifierRules);
    }
  });

  // v16 transaction — same three-state semantics as v14/v15:
  //   · undefined (pre-v16 backup) -> preserve the current table
  //   · []                         -> clear the table
  //   · rows                       -> replace the table
  await db.transaction('rw', db.regexStorage, async () => {
    if (backup.regexStorage !== undefined) {
      await db.regexStorage.clear();
      if (Array.isArray(backup.regexStorage)) {
        await db.regexStorage.bulkPut(backup.regexStorage);
      }
    }
  });

  // v17 transaction — 与 v14/v15/v16 同一套三态语义（设计 §7.3）:
  //   · undefined（pre-v17 备份）→ 整张表原样不动，连 clear 都不执行
  //   · []                       → 合法的「确实没有插画 / 没有预设」，照常 clear
  //   · 有数据                   → 清空后整表覆盖
  //
  // 🔴 `sceneImageBlobs` **不在这个事务里，也不该被 clear**：备份里根本没有字节
  //    （§7.3 明确排除），照 v14 那条理由 —— 一份对某张表**无话可说**的备份，
  //    就不该有权删它。恢复旧备份后本地已有的图片字节必须原样活着。
  await db.transaction('rw', db.sceneImages, db.imagePresets, async () => {
    if (backup.sceneImages !== undefined) {
      if (floorSaveIds.size === 0) {
        await db.sceneImages.clear();
        if (Array.isArray(backup.sceneImages)) await db.sceneImages.bulkPut(backup.sceneImages);
      } else {
        // 豁免 pod-if-turn-floors 现存原卡存档的插画记录，避免整库恢复误删原卡媒体索引并泄漏孤儿 Blob。
        const existing = await db.sceneImages.toArray();
        const nonFloorIds = existing
          .filter((row) => !floorSaveIds.has(row.saveId))
          .map((row) => row.id);
        if (nonFloorIds.length > 0) await db.sceneImages.bulkDelete(nonFloorIds);
        if (Array.isArray(backup.sceneImages)) {
          const nonFloorRows = backup.sceneImages.filter((row) => !floorSaveIds.has(row.saveId));
          if (nonFloorRows.length > 0) await db.sceneImages.bulkPut(nonFloorRows);
        }
      }
    }
    if (backup.imagePresets !== undefined) {
      await db.imagePresets.clear();
      if (Array.isArray(backup.imagePresets)) await db.imagePresets.bulkPut(backup.imagePresets);
    }
  });

  // v19 角色外貌会话副本（D56）—— 同一套三态语义。
  //
  // 🔴 它与 `sceneImages` 一样是**每存档**数据，所以必须与存档一起往返：漏掉它的症状
  //    不是报错，而是导入后每个角色的本档变化静默退回基线（看起来像 AI 失忆）。
  await db.transaction('rw', db.characterChronicle, async () => {
    await db.characterChronicle.clear();
    if (backup.characterChronicle?.length)
      await db.characterChronicle.bulkPut(backup.characterChronicle);
  });
  // v33 日历：字段缺席（旧备份）保留本机的行，给了就整表替换。
  await db.transaction('rw', db.saveCalendars, db.saves, async () => {
    if (backup.saveCalendars !== undefined) {
      await db.saveCalendars.clear();
      if (Array.isArray(backup.saveCalendars)) await db.saveCalendars.bulkPut(backup.saveCalendars);
    }
    // 存档表已被整表替换：不属于任何现存存档的日历行是孤儿（旧备份不带日历时尤其会留下），清掉。
    const saveIds = new Set((await db.saves.toCollection().primaryKeys()) as string[]);
    const orphans = ((await db.saveCalendars.toCollection().primaryKeys()) as string[]).filter(
      (id) => !saveIds.has(id),
    );
    if (orphans.length > 0) await db.saveCalendars.bulkDelete(orphans);
  });
  // v36 插件全局数据：字段缺席（旧备份）保留本机的行，给了就整表替换。插件安装记录与包文件不受导入影响。
  await db.transaction('rw', db.pluginKv, async () => {
    if (backup.pluginKv !== undefined) {
      await db.pluginKv.clear();
      if (Array.isArray(backup.pluginKv)) await db.pluginKv.bulkPut(backup.pluginKv);
    }
  });
  await db.transaction('rw', db.characterAppearances, async () => {
    if (backup.characterAppearances !== undefined) {
      if (floorSaveIds.size === 0) {
        await db.characterAppearances.clear();
        if (Array.isArray(backup.characterAppearances)) {
          await db.characterAppearances.bulkPut(backup.characterAppearances);
        }
      } else {
        const existing = await db.characterAppearances.toArray();
        const nonFloorKeys = existing
          .filter((row) => !floorSaveIds.has(row.saveId))
          .map((row) => row.key);
        if (nonFloorKeys.length > 0) await db.characterAppearances.bulkDelete(nonFloorKeys);
        if (Array.isArray(backup.characterAppearances)) {
          const nonFloorRows = backup.characterAppearances.filter(
            (row) => !floorSaveIds.has(row.saveId),
          );
          if (nonFloorRows.length > 0) await db.characterAppearances.bulkPut(nonFloorRows);
        }
      }
    }
  });

  // v27 Story v2 每回合摘要：与 memories 同口径 —— saves 表总是整体替换，所以这张
  // 每存档表也总是先清空（旧备份缺字段时留着它只会剩下指向已删存档的孤儿行）。
  await db.transaction(
    'rw',
    db.storyTurnSummaries,
    db.storyArchives,
    db.storyArchiveRetries,
    async () => {
      await db.storyTurnSummaries.clear();
      await db.storyArchives.clear();
      await db.storyArchiveRetries.clear();
      if (Array.isArray(backup.storyTurnSummaries)) {
        await db.storyTurnSummaries.bulkPut(backup.storyTurnSummaries);
      }
      if (Array.isArray(backup.storyArchives)) {
        await db.storyArchives.bulkPut(backup.storyArchives);
      }
      if (Array.isArray(backup.storyArchiveRetries)) {
        await db.storyArchiveRetries.bulkPut(backup.storyArchiveRetries);
      }
    },
  );
}

// ═══════════════════════════════════════════════════════════
// 内容包恢复对账（D18 / §5.7）
// ═══════════════════════════════════════════════════════════

/**
 * 一条 pack 拥有项的失配记录（reconcilePackState 产出）。
 *
 * `kind` 区分两类失配，UI 据此给不同的措辞与二选动作（D18）：
 * - `'missing'`：恢复后该拥有项不见了（旧备份清了表 / 手编备份删了字段）。
 *   用户二选：从本地 payload 重放 / 卸载回占位。
 * - `'replaced'`：拥有项还在但内容与 payload 不符（用户编辑过 / 被别处覆盖）。
 *   同样二选，但措辞要承认「这是你改过的，覆盖会丢你的编辑」。
 */
export interface ReconcileMismatch {
  packId: string;
  /** 'worldBooks' | 'presets' —— 对账范围（D18 限定这两节） */
  section: 'worldBooks' | 'presets';
  /** 该项的逻辑键（世界书 id / 预设 id） */
  key: string;
  /** 该项的人类可读名（UI 展示用） */
  name: string;
  kind: 'missing' | 'replaced';
}

/**
 * 恢复后对账结果（reconcilePackState 产出）。
 *
 * 🔴 `mismatches` 为空 → 一切正常，调用方无需提示。
 *    有任意一项 → 调用方（content-store / DataSection）应把 `contentStatus` 置为
 *    `'needs_attention'` 并展示项列表 + 二选动作（D18：**不自动做任何一边**）。
 */
export interface ReconcileResult {
  /** 全部 pack 合计的失配项（跨 pack 跨 section）；空数组 = 无失配 */
  mismatches: ReconcileMismatch[];
  // 📌 2026-11-25（R7）：原 `reimportedPresetId` 字段已删 —— 生产零消费方。重导动作本身保留（见下）；
  //    选择键悬空由 usePresets 的选择解析回落默认，不需要调用方据此同步。
}

/**
 * 恢复后内容包状态对账（D18 / §5.7）。
 *
 * 🔴 **对账范围限定 `{worldBooks, presets}`**（D18）：其余分节的真源就是 contentPacks.payload
 *    本身，恢复动不到它们（FullBackup 不收 contentPacks），无从失配。
 *
 * 🔴 **逐 pack 拥有项比对**（D18 hash 分工）：对每本 pack 拥有的世界书，从 payload 现算
 *    `hashWorldBook` 作为基线，与恢复行 hash 比对；预设走 id 存在性（预设无逐条 hash 基线，
 *    D18 只要求「id 在不在」）。用户自建书 / 工坊书不在任何 pack 的拥有域内，不参与比对。
 *
 * 🔴 **只读 + 报告，不自动改任何一边**（D18「不自动做任何一边」）：失配只产出
 *    `ReconcileMismatch`，调用方决定本地 payload 重放还是卸载回占位。
 *
 * 🔴 唯一的写动作：`activePresetId` 悬空 → 从 payload 重导 story 预设（D18 明确分支）。
 *
 * @returns 对账结果；`mismatches` 为空即一切正常
 */
export async function reconcilePackState(): Promise<ReconcileResult> {
  const db = getDatabase();
  const packs = await db.contentPacks.toArray();

  // 无 pack 安装 → 无从对账（也无需重导预设）
  if (packs.length === 0) {
    return { mismatches: [] };
  }

  const mismatches: ReconcileMismatch[] = [];

  // ── 1. worldBooks 逐 pack 逐书比对（hash 从 payload 现算） ──
  const allBooks = await db.worldBooks.toArray();
  const booksById = new Map<string, WorldBook>();
  for (const b of allBooks) booksById.set(b.id, b);

  for (const pack of packs) {
    if (pack.encryptedEnvelope || pack.source === 'legacy-locked') continue;
    const packBooks = pack.payload?.worldBooks;
    if (!packBooks || packBooks.length === 0) continue;
    for (const packBook of packBooks) {
      const current = booksById.get(packBook.id);
      const packHash = hashWorldBook(packBook);
      if (!current) {
        mismatches.push({
          packId: pack.packId,
          section: 'worldBooks',
          key: packBook.id,
          name: packBook.name,
          kind: 'missing',
        });
      } else if (hashWorldBook(current) !== packHash) {
        mismatches.push({
          packId: pack.packId,
          section: 'worldBooks',
          key: packBook.id,
          name: packBook.name,
          kind: 'replaced',
        });
      }
    }
  }

  // ── 2. presets 逐 pack 逐条 id 存在性比对（D18：预设只判 id 在不在） ──
  const allPresets = await db.presets.toArray();
  const presetIds = new Set(allPresets.map((p) => p.id));

  for (const pack of packs) {
    if (pack.encryptedEnvelope || pack.source === 'legacy-locked') continue;
    const packPresets = pack.payload?.presets;
    if (!packPresets || packPresets.length === 0) continue;
    for (const packPreset of packPresets) {
      if (!presetIds.has(packPreset.id)) {
        mismatches.push({
          packId: pack.packId,
          section: 'presets',
          key: packPreset.id,
          name: packPreset.name,
          kind: 'missing',
        });
      }
      // 预设无逐条 hash 基线（D18），'replaced' 不适用 —— 用户编辑预设是合法的，
      // 不会被对账标记（pack 升级时的 diff 由 D40 sectionHashes 另走路径）。
    }
  }

  // ── 3. activePresetId 悬空 → 从 payload 重导 story 预设（D18 明确分支） ──
  // activePresetId 的真源在 settings-store (localStorage)，本函数读不到它；
  // 这里只保证「DB 层 presets 表里有至少一条 pack 预设可供指向」。
  if (allPresets.length === 0) {
    // presets 表被旧备份清空 → 从第一个含 presets 的 pack 重导第一条预设。
    // 🔴 只重导一条（story 预设通常一条；多 pack 各自预设的完整重放走 needs_attention
    //    二选路径，不在这里自动全量重放——那等于「恢复时静默把所有 pack 预设塞回去」，
    //    违反 D18「不自动做任何一边」）。
    for (const pack of packs) {
      if (pack.encryptedEnvelope || pack.source === 'legacy-locked') continue;
      const packPresets = pack.payload?.presets;
      if (packPresets && packPresets.length > 0) {
        const seed = packPresets[0];
        await db.presets.put({ ...seed });
        break;
      }
    }
  }

  return { mismatches };
}

// ========== v1-v3 CRUD (unchanged) ==========

export async function getLorebooks(): Promise<Lorebook[]> {
  return getDatabase().lorebooks.toArray();
}

export async function saveLorebook(lorebook: Lorebook): Promise<string> {
  await getDatabase().lorebooks.put(lorebook);
  return lorebook.id;
}

export async function deleteLorebook(id: string): Promise<void> {
  await getDatabase().lorebooks.delete(id);
}

export async function getPresets(): Promise<ChatPreset[]> {
  return overlayRows(await getDatabase().presets.toArray(), getRuntimePackPresets());
}

export async function savePreset(preset: ChatPreset): Promise<string> {
  if (isProtectedPackPresetId(preset.id)) throw new Error('受保护预设只能在当前会话内编辑');
  // 🔴 落库前切断 Vue Proxy（Q-16 / db-write.ts 同款纪律）：装包链路上 preset 可能
  //    经过 Vue 响应式（ref 深代理），IDB 结构化克隆拒绝 Proxy → DataCloneError。
  //    （2026-08-07 真机：导入内容包报「#<Object> could not be cloned」——
  //     packPending.value = raw 被 ref 自动 reactive 化，确认重入后 savePreset(Proxy) 炸）
  await getDatabase().presets.put(JSON.parse(JSON.stringify(preset)) as ChatPreset);
  return preset.id;
}

/**
 * 批量落库预设（内容包安装等一次几十条的场景）。
 * 逐条 `savePreset` 是 N 次 IDB 往返，bulkPut 一次；detach 纪律与 savePreset 完全一致。
 */
export async function savePresets(presets: ChatPreset[]): Promise<void> {
  presets = presets.filter((row) => !isProtectedPackPresetId(row.id));
  if (presets.length === 0) return;
  await getDatabase().presets.bulkPut(
    presets.map((p) => JSON.parse(JSON.stringify(p)) as ChatPreset),
  );
}

export async function deletePreset(id: string): Promise<void> {
  await getDatabase().presets.delete(id);
}

/** 批量删除预设（语义等价于逐条 deletePreset，少 N-1 次 IDB 往返） */
export async function deletePresets(ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  await getDatabase().presets.bulkDelete(ids);
}

export async function getSettings(): Promise<AppSettings | undefined> {
  const all = await getDatabase().settings.toArray();
  return all[0];
}

export async function saveSettings(settings: AppSettings): Promise<void> {
  await getDatabase().settings.put({ ...settings, key: 'settings' });
}

// v9: chats 表已删除 (M1 #46)，getChats/saveChat/deleteChat/setVariables 一并移除。
// 消息持久化走 messages 表（saveMessage/getMessages），状态写入走 StateManager.commitChatState()。

// ========== v4 新表 CRUD ==========

// --- Memories ---

export async function getMemories(saveId: string): Promise<MemoryRecord[]> {
  return getDatabase().memories.where('saveId').equals(saveId).toArray();
}

/**
 * 全库记忆主键（**跨存档**），只取键不取行 —— 记忆正文与 embedding 向量都不必读出来。
 *
 * 存在的唯一理由是 MEM 编号分配：`memories` 的 `id` 是全局主键，编号必须按全库分配，
 * 否则两个存档会各自铸出同一个 `MEM000001` 并互相静默覆盖
 * （见 `memory-summarizer.allocateMemoryIds`）。
 */
export async function getAllMemoryIds(): Promise<string[]> {
  const keys = await getDatabase().memories.toCollection().primaryKeys();
  return keys.map((k) => String(k));
}

export async function getMemoriesByIds(ids: string[]): Promise<MemoryRecord[]> {
  return getDatabase()
    .memories.bulkGet(ids)
    .then((arr) => arr.filter(Boolean) as MemoryRecord[]);
}

export async function saveMemory(
  memory: MemoryRecord,
  options?: { requireSaveExists?: boolean },
): Promise<string> {
  const db = getDatabase();
  return db.transaction('rw', [db.saves, db.memories], async () => {
    if (options?.requireSaveExists || deletedSaveIds.has(memory.saveId)) {
      const exists = await db.saves.get(memory.saveId);
      if (!exists) return '';
      deletedSaveIds.delete(memory.saveId);
    }
    await db.memories.put(memory);
    return memory.id;
  });
}

export async function deleteMemory(id: string): Promise<void> {
  await getDatabase().memories.delete(id);
}

/** 批量删除记忆（语义等价于逐条 deleteMemory；记忆压缩一次可涉及几十条） */
export async function deleteMemories(ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  await getDatabase().memories.bulkDelete(ids);
}

/** 删除 realTimestamp 严格大于给定值的记忆（快照恢复时清理"未来"记忆用；记忆 append-only，按时间清理安全） */
export async function deleteMemoriesAfter(saveId: string, realTimestamp: number): Promise<number> {
  const db = getDatabase();
  const ids = await db.memories
    .where('saveId')
    .equals(saveId)
    .and((m) => m.realTimestamp > realTimestamp)
    .primaryKeys();
  if (ids.length > 0) await db.memories.bulkDelete(ids);
  return ids.length;
}

export async function getRecentMemories(saveId: string, limit: number): Promise<MemoryRecord[]> {
  return getDatabase()
    .memories.where('saveId')
    .equals(saveId)
    .reverse()
    .sortBy('createdAt')
    .then((arr) => arr.slice(0, limit));
}

// --- Story 上下文 v2：每回合短期摘要片段 (v27) ---

export async function getStoryTurnSummaries(saveId: string): Promise<StoryTurnSummaryRecord[]> {
  return getDatabase().storyTurnSummaries.where('saveId').equals(saveId).toArray();
}

export async function getStoryArchives(saveId: string): Promise<StoryArchiveRecord[]> {
  return getDatabase().storyArchives.where('saveId').equals(saveId).toArray();
}

/** Checked after queue acquisition and just before transaction commit. */
export interface StoryMemoryCommitOptions {
  isCurrent?: () => boolean;
  retries?: readonly StoryArchiveRetryRecord[];
}

class StoryMemoryCommitCancelled extends Error {}

function checkStoryMemoryCurrent(options: Pick<StoryMemoryCommitOptions, 'isCurrent'>): void {
  if (options.isCurrent && !options.isCurrent()) throw new StoryMemoryCommitCancelled();
}

async function readStoryMemoryBranch(saveId: string, sources: readonly StoryMemorySource[]) {
  const db = getDatabase();
  const save = await db.saves.get(saveId);
  if (!save || !isStoryContextV2Save(save)) return null;
  const turns = collectCompleteStoryTurns(await getMessages(saveId));
  return storyMemorySourcesMatch(sources, turns) ? turns : null;
}

/** Replacement never guesses a semantic mapping to different new fragments. */
async function invalidateStoryCoverage(saveId: string, removed: readonly string[]): Promise<void> {
  if (!removed.length) return;
  const ids = new Set(removed);
  const db = getDatabase();
  for (const table of [db.storyArchives, db.storyArchiveRetries] as const) {
    await (table as Table<StoryArchiveRecord | StoryArchiveRetryRecord>)
      .where('saveId')
      .equals(saveId)
      .filter((row) => row.coveredSegmentIds.some((id) => ids.has(id)))
      .modify({ invalidatedReason: 'summary-replaced' });
  }
}

function sanitizeSummaryEmbedding(summary: StoryTurnSummaryRecord): StoryTurnSummaryRecord {
  const next = { ...summary };
  if (!(Array.isArray(next.embedding) && next.embedding.length > 0 && next.embeddingMeta)) {
    delete next.embedding;
    delete next.embeddingMeta;
  }
  return next;
}

function sanitizeArchiveEmbedding(archive: StoryArchiveRecordWithMeta): StoryArchiveRecordWithMeta {
  const next: StoryArchiveRecordWithMeta = { ...archive, detail: { ...archive.detail } };
  if (Array.isArray(next.embedding) && next.embedding.length > 0 && next.embeddingMeta) {
    delete next.embeddingError;
  } else {
    // 原子替换：详情更新但没有匹配的新向量时，清除旧向量，避免保留陈旧向量。
    delete next.embedding;
    delete next.embeddingMeta;
    if (typeof next.embeddingError !== 'string' || next.embeddingError.trim() === '') {
      delete next.embeddingError;
    }
  }
  return next;
}

/** False means cancelled/stale; previous rows stay intact. No LLM calls inside lock. */
export async function commitStoryTurnMemory(
  saveId: string,
  sourceTurnKey: string,
  summaries: readonly StoryTurnSummaryRecord[],
  archives: readonly StoryArchiveRecordWithMeta[],
  options: StoryMemoryCommitOptions = {},
): Promise<boolean> {
  const retries = dedupeStoryArchiveRetries(options.retries ?? []);
  const records = [...summaries, ...archives, ...retries];
  if (records.some((r) => r.saveId !== saveId || r.sourceTurnKey !== sourceTurnKey)) {
    throw new Error('commitStoryTurnMemory: 记录的 saveId / sourceTurnKey 与参数不一致');
  }
  return withSaveWriteLock(saveId, async () => {
    const db = getDatabase();
    try {
      return await db.transaction(
        'rw',
        [db.saves, db.messages, db.storyTurnSummaries, db.storyArchives, db.storyArchiveRetries],
        async () => {
          checkStoryMemoryCurrent(options);
          if (!records.length) return false;
          const turns = await readStoryMemoryBranch(saveId, records);
          if (!turns) return false;
          const existing = await getStoryTurnSummaries(saveId);
          const final = [
            ...existing.filter((s) => s.sourceTurnKey !== sourceTurnKey),
            ...summaries,
          ];
          if (
            [...archives, ...retries].some(
              (a) =>
                !storyMemorySourcesMatch(a.coveredSources, turns) ||
                !storyArchiveCoverageMatches(a, final),
            )
          )
            return false;
          const removed = existing
            .filter(
              (s) =>
                s.sourceTurnKey === sourceTurnKey &&
                !summaries.some(
                  (next) =>
                    next.id === s.id &&
                    storySegmentFingerprint(next) === storySegmentFingerprint(s),
                ),
            )
            .map((s) => s.id);
          checkStoryMemoryCurrent(options);
          await invalidateStoryCoverage(saveId, removed);
          await db.storyTurnSummaries.bulkDelete(
            existing.filter((s) => s.sourceTurnKey === sourceTurnKey).map((s) => s.id),
          );
          for (const table of [db.storyArchives, db.storyArchiveRetries] as const) {
            await (table as Table<StoryArchiveRecord | StoryArchiveRetryRecord>)
              .where('saveId')
              .equals(saveId)
              .filter((r) => r.sourceTurnKey === sourceTurnKey && !r.invalidatedReason)
              .delete();
          }
          if (summaries.length) {
            await db.storyTurnSummaries.bulkPut(summaries.map(sanitizeSummaryEmbedding));
          }
          if (archives.length) {
            await db.storyArchives.bulkPut(archives.map(sanitizeArchiveEmbedding));
          }
          if (retries.length) await db.storyArchiveRetries.bulkPut([...retries]);
          checkStoryMemoryCurrent(options);
          return true;
        },
      );
    } catch (error) {
      if (error instanceof StoryMemoryCommitCancelled) return false;
      throw error;
    }
  });
}

export async function getStoryArchiveRetries(
  saveId: string,
): Promise<StoryArchiveRetryRecordWithMeta[]> {
  return getDatabase().storyArchiveRetries.where('saveId').equals(saveId).toArray();
}

/** Save failed original drafts separately if their atomic archive write failed. */
export async function queueStoryArchiveRetries(
  saveId: string,
  retries: readonly StoryArchiveRetryRecord[],
  options: Pick<StoryMemoryCommitOptions, 'isCurrent'> = {},
): Promise<boolean> {
  const unique = dedupeStoryArchiveRetries(retries);
  if (
    unique.some(
      (r) =>
        r.saveId !== saveId ||
        r.archives.some((a) => a.saveId !== saveId || a.sourceTurnKey !== r.sourceTurnKey),
    )
  ) {
    throw new Error('queueStoryArchiveRetries: 来源存档不一致');
  }
  return withSaveWriteLock(saveId, async () => {
    const db = getDatabase();
    try {
      return await db.transaction(
        'rw',
        [db.saves, db.messages, db.storyTurnSummaries, db.storyArchiveRetries],
        async () => {
          checkStoryMemoryCurrent(options);
          const turns = await readStoryMemoryBranch(saveId, unique);
          if (!turns) return false;
          const existing = await getStoryTurnSummaries(saveId);
          for (const retry of unique) {
            const draft = retry.summaries ?? [];
            if (
              draft.some((s) => s.saveId !== saveId || s.sourceTurnKey !== retry.sourceTurnKey) ||
              !storyMemorySourcesMatch(
                [...draft, ...retry.archives, ...retry.coveredSources],
                turns,
              ) ||
              !storyArchiveCoverageMatches(retry, [...existing, ...draft])
            )
              return false;
          }
          const activeExisting = (
            await db.storyArchiveRetries.where('saveId').equals(saveId).toArray()
          ).filter((row) => !row.invalidatedReason);
          const existingKeys = new Set(activeExisting.map((row) => storyArchiveRetryKey(row)));
          const toInsert = unique.filter((retry) => !existingKeys.has(storyArchiveRetryKey(retry)));
          if (toInsert.length) await db.storyArchiveRetries.bulkPut(toInsert);
          checkStoryMemoryCurrent(options);
          return true;
        },
      );
    } catch (error) {
      if (error instanceof StoryMemoryCommitCancelled) return false;
      throw error;
    }
  });
}

/** Complete an original-turn retry without replacing newer turns or their decisions. */
export async function commitStoryArchiveRetry(
  saveId: string,
  retryId: string,
  archives: readonly StoryArchiveRecordWithMeta[],
  options: Pick<StoryMemoryCommitOptions, 'isCurrent'> = {},
): Promise<boolean> {
  return withSaveWriteLock(saveId, async () => {
    const db = getDatabase();
    try {
      return await db.transaction(
        'rw',
        [db.saves, db.messages, db.storyTurnSummaries, db.storyArchives, db.storyArchiveRetries],
        async () => {
          checkStoryMemoryCurrent(options);
          const retry = await db.storyArchiveRetries.get(retryId);
          if (!retry || retry.saveId !== saveId || retry.invalidatedReason) return false;
          if (archives.some((a) => a.saveId !== saveId || a.sourceTurnKey !== retry.sourceTurnKey))
            throw new Error('commitStoryArchiveRetry: 来源不一致');
          const turns = await readStoryMemoryBranch(saveId, [retry, ...archives]);
          if (!turns || !storyMemorySourcesMatch(retry.coveredSources, turns)) return false;
          const existing = await getStoryTurnSummaries(saveId);
          const current = existing.filter((s) => s.sourceTurnKey === retry.sourceTurnKey);
          const draft = retry.summaries ?? [];
          // Existing replacements must not be overwritten by an old retry.
          if (
            current.length &&
            draft.length &&
            (current.length !== draft.length ||
              current.some(
                (s) =>
                  !draft.some(
                    (d) =>
                      d.id === s.id && storySegmentFingerprint(d) === storySegmentFingerprint(s),
                  ),
              ))
          )
            return false;
          const missing = draft.filter((d) => !existing.some((s) => s.id === d.id));
          const final = [...existing, ...missing];
          if (
            !storyMemorySourcesMatch(draft, turns) ||
            !storyArchiveCoverageMatches(retry, final) ||
            archives.some(
              (a) =>
                !storyMemorySourcesMatch(a.coveredSources, turns) ||
                !storyArchiveCoverageMatches(a, final),
            ) ||
            archives.length !== retry.archives.length ||
            archives.some(
              (a) =>
                !retry.archives.some(
                  (d) =>
                    d.id === a.id &&
                    d.eventName === a.eventName &&
                    d.outcome === a.outcome &&
                    d.evidence === a.evidence &&
                    JSON.stringify(d.coveredSegmentIds) === JSON.stringify(a.coveredSegmentIds) &&
                    JSON.stringify(d.coveredSegmentFingerprints ?? {}) ===
                      JSON.stringify(a.coveredSegmentFingerprints ?? {}),
                ),
            )
          )
            return false;
          for (const a of archives) {
            const currentArchive = await db.storyArchives.get(a.id);
            if (
              currentArchive &&
              (currentArchive.saveId !== saveId ||
                currentArchive.invalidatedReason ||
                currentArchive.sourceTurnKey !== a.sourceTurnKey ||
                currentArchive.sourceFingerprint !== a.sourceFingerprint)
            ) {
              return false;
            }
          }
          checkStoryMemoryCurrent(options);
          if (missing.length) {
            await db.storyTurnSummaries.bulkPut(missing.map(sanitizeSummaryEmbedding));
          }
          if (archives.length) {
            await db.storyArchives.bulkPut(archives.map(sanitizeArchiveEmbedding));
          }
          await db.storyArchiveRetries.delete(retryId);
          checkStoryMemoryCurrent(options);
          return true;
        },
      );
    } catch (error) {
      if (error instanceof StoryMemoryCommitCancelled) return false;
      throw error;
    }
  });
}

/** 记录单条归档重试任务的失败原因与次数，供刷新后恢复展示失败/重试状态。 */
export async function recordStoryArchiveRetryFailure(
  saveId: string,
  retryId: string,
  errorReason: string,
  attemptedAt = Date.now(),
): Promise<boolean> {
  return withSaveWriteLock(saveId, async () => {
    const db = getDatabase();
    return db.transaction('rw', [db.storyArchiveRetries], async () => {
      const retry = (await db.storyArchiveRetries.get(retryId)) as
        StoryArchiveRetryRecordWithMeta | undefined;
      if (!retry || retry.saveId !== saveId || retry.invalidatedReason) return false;
      const next: StoryArchiveRetryRecordWithMeta = {
        ...retry,
        lastError: errorReason,
        attemptCount: (retry.attemptCount ?? 0) + 1,
        lastAttemptAt: attemptedAt,
      };
      await db.storyArchiveRetries.put(next);
      return true;
    });
  });
}

/** 将同一行打包多条归档的旧重试记录拆分为逐条任务，避免单条失败拖累兄弟归档重复生成。 */
export async function splitLegacyStoryArchiveRetries(saveId: string): Promise<number> {
  return withSaveWriteLock(saveId, async () => {
    const db = getDatabase();
    return db.transaction('rw', [db.storyArchiveRetries], async () => {
      const rows = (await db.storyArchiveRetries
        .where('saveId')
        .equals(saveId)
        .toArray()) as StoryArchiveRetryRecordWithMeta[];
      const activeKeys = new Set(
        rows
          .filter((row) => !row.invalidatedReason && row.archives.length === 1)
          .map((row) => storyArchiveRetryKey(row)),
      );
      let splitCount = 0;
      for (const row of rows) {
        if (row.invalidatedReason || row.archives.length <= 1) continue;
        const pieces = splitStoryArchiveRetryRecord(row, () => crypto.randomUUID()).filter(
          (piece) => !activeKeys.has(storyArchiveRetryKey(piece)),
        );
        for (const piece of pieces) activeKeys.add(storyArchiveRetryKey(piece));
        await db.storyArchiveRetries.delete(row.id);
        if (pieces.length > 0) await db.storyArchiveRetries.bulkPut(pieces);
        splitCount++;
      }
      return splitCount;
    });
  });
}

/** 持存档写锁清理已经与当前分支不符的孤儿摘要/归档/重试记录。 */
export async function pruneStoryContextOrphans(saveId: string): Promise<number> {
  return withSaveWriteLock(saveId, async () => {
    const db = getDatabase();
    return db.transaction(
      'rw',
      [db.messages, db.storyTurnSummaries, db.storyArchives, db.storyArchiveRetries],
      async () => pruneOrphanStoryContextRecords(saveId),
    );
  });
}

/** Caller holds save lock/transaction including messages and all three Story tables. */
export async function pruneOrphanStoryContextRecords(saveId: string): Promise<number> {
  const db = getDatabase();
  const turns = collectCompleteStoryTurns(await getMessages(saveId));
  const summaries = await getStoryTurnSummaries(saveId);
  const orphanIds = summaries.filter((r) => !storyMemorySourcesMatch([r], turns)).map((r) => r.id);
  await db.storyTurnSummaries.bulkDelete(orphanIds);
  const valid = summaries.filter((r) => !orphanIds.includes(r.id));
  let removed = orphanIds.length;
  for (const table of [db.storyArchives, db.storyArchiveRetries] as const) {
    const rows = await table.where('saveId').equals(saveId).toArray();
    for (const row of rows) {
      if (
        !storyMemorySourcesMatch([row], turns) ||
        !storyMemorySourcesMatch(row.coveredSources, turns)
      ) {
        await table.delete(row.id);
        removed++;
      } else if (!row.invalidatedReason) {
        const draft =
          'summaries' in row
            ? (row.summaries ?? []).filter(
                (s) =>
                  storyMemorySourcesMatch([s], turns) &&
                  !valid.some((v) => v.sourceTurnKey === s.sourceTurnKey && v.id !== s.id),
              )
            : [];
        if (!storyArchiveCoverageMatches(row, [...valid, ...draft])) {
          await table.update(row.id, { invalidatedReason: 'coverage-missing' });
        }
      }
    }
  }
  return removed;
}

// --- Plot Events ---

export async function getPlotEvents(saveId: string): Promise<PlotEvent[]> {
  return getDatabase().plotEvents.where('saveId').equals(saveId).toArray();
}

export async function getActivePlotEvents(saveId: string): Promise<PlotEvent[]> {
  return getDatabase()
    .plotEvents.where('saveId')
    .equals(saveId)
    .and((e) => e.status === 'active')
    .toArray();
}

export async function savePlotEvent(event: PlotEvent): Promise<string> {
  event.updatedAt = Date.now();
  await getDatabase().plotEvents.put(event);
  return event.id;
}

export async function savePlotEvents(events: PlotEvent[]): Promise<void> {
  const now = Date.now();
  for (const e of events) e.updatedAt = now;
  await getDatabase().plotEvents.bulkPut(events);
}

export async function deletePlotEvent(id: string): Promise<void> {
  await getDatabase().plotEvents.delete(id);
}

// --- Characters ---

export async function getCharacters(saveId?: string): Promise<CharacterState[]> {
  if (saveId) {
    // v9: saveId 一等索引查询（规范 §1.2；替代 customFields 全表扫描）
    return getDatabase().characters.where('saveId').equals(saveId).toArray();
  }
  return getDatabase().characters.toArray();
}

export async function getCharacter(id: string): Promise<CharacterState | undefined> {
  return getDatabase().characters.get(id);
}

export async function getCharactersByType(
  type: CharacterState['type'],
  saveId?: string,
): Promise<CharacterState[]> {
  if (saveId) {
    return getDatabase()
      .characters.where('saveId')
      .equals(saveId)
      .and((c) => c.type === type)
      .toArray();
  }
  return getDatabase().characters.where('type').equals(type).toArray();
}

export async function saveCharacter(character: CharacterState): Promise<string> {
  const row = shouldStripProtectedPersistence()
    ? sanitizeCharacterStateDefinition(character)
    : character;
  await getDatabase().characters.put(row);
  return row.id;
}

export async function saveCharacters(characters: CharacterState[]): Promise<void> {
  const rows = shouldStripProtectedPersistence()
    ? characters.map(sanitizeCharacterStateDefinition)
    : characters;
  await getDatabase().characters.bulkPut(rows);
}

/**
 * 存档角色经验保底归一化（旧档兼容 v1，2026-08-24，方案 A）。
 *
 * 只处理**主角**（player）：就地 `applyExpFloor`（totalExp 抬到「升到当前等级门槛」、
 * expToNext 重算为当前级累计门槛），有变化的批量落库并返回全部角色（供前端同步内存）。
 *
 * 🔴 幂等：已符合新语义的主角原地不变、零落库 —— 正常存档不受影响；
 *    `totalExp` 只增不减，绝不削减任何数据。
 */
export async function normalizePlayerProgression(
  characters: CharacterState[],
): Promise<CharacterState[]> {
  const changed: CharacterState[] = [];
  for (const c of characters) {
    if (c.type === 'player' && applyExpFloor(c).changed) {
      changed.push(c);
    }
  }
  if (changed.length > 0) {
    await saveCharacters(changed);
  }
  return characters;
}

export async function deleteCharacter(id: string): Promise<void> {
  await getDatabase().characters.delete(id);
}

// --- Snapshots (v22 起元数据 / 载荷分表) ---

/**
 * 从载荷里抄出列表要显示的那几个字段。
 *
 * 🔴 抄不出来就返回 `undefined`（而不是一个字段全空的对象）：面板按「有没有 preview」
 *    决定要不要渲染那一行，空壳会渲染出「 · HP undefined/undefined」。
 */
function buildSnapshotPreview(payload: {
  characters?: CharacterState[];
  saveProfile?: SaveProfile;
}): SnapshotPreview | undefined {
  const player = Array.isArray(payload.characters)
    ? payload.characters.find((c) => c?.type === 'player')
    : undefined;
  const gameTime = payload.saveProfile?.gameTime;
  if (!player && !gameTime) return undefined;
  const preview: SnapshotPreview = {};
  if (player) {
    preview.playerName = player.name;
    preview.hp = player.hp;
    preview.maxHp = player.maxHp;
  }
  if (gameTime) preview.gameTime = gameTime;
  return preview;
}

/**
 * 整份快照 → 元数据行 + 载荷行。**全仓唯一一处拆法**（落库 / v22 迁移 / 两种备份导入共用）。
 *
 * 入参也接受**已经是元数据**的行（新格式备份里的 `snapshots`）—— 那时 `payload` 为 `null`，
 * 载荷由备份自己的 `snapshotPayloads` 数组供给。判据是载荷字段在不在，不看版本号：
 * 版本号只是个戳，而这里要回答的是「这一行里到底有没有整档数据」。
 */
function splitSnapshot(row: Snapshot | SnapshotMeta): {
  meta: SnapshotMeta;
  payload: SnapshotPayload | null;
} {
  const fat = row as Snapshot;
  const meta: SnapshotMeta = {
    id: row.id,
    saveId: row.saveId,
    createdAt: row.createdAt,
    reason: row.reason,
    turn: row.turn,
  };
  const hasPayload =
    'characters' in fat || 'saveProfile' in fat || 'plotEvents' in fat || 'messages' in fat;
  if (!hasPayload) {
    // 已经是元数据行：preview 原样带走（新格式备份里它就在元数据行上）
    if (row.preview !== undefined) meta.preview = row.preview;
    return { meta, payload: null };
  }

  const payload: SnapshotPayload = {
    id: row.id,
    saveId: row.saveId,
    characters: fat.characters,
    saveProfile: fat.saveProfile,
  };
  if (fat.plotEvents !== undefined) payload.plotEvents = fat.plotEvents;
  if (fat.messages !== undefined) payload.messages = fat.messages;
  if (fat.characterChronicle !== undefined) payload.characterChronicle = fat.characterChronicle;

  // preview 优先用行上已有的（导入侧要保真），缺席才从载荷现算（v22 迁移的回填路径）
  const preview = row.preview ?? buildSnapshotPreview(payload);
  if (preview !== undefined) meta.preview = preview;
  return { meta, payload };
}

/** 元数据行 + 载荷行 → 整份快照（恢复与导出用；**唯一**一处合体法） */
function joinSnapshot(meta: SnapshotMeta, payload: SnapshotPayload): Snapshot {
  const snapshot: Snapshot = {
    ...meta,
    characters: payload.characters,
    saveProfile: payload.saveProfile,
  };
  if (payload.plotEvents !== undefined) snapshot.plotEvents = payload.plotEvents;
  if (payload.messages !== undefined) snapshot.messages = payload.messages;
  if (payload.characterChronicle !== undefined)
    snapshot.characterChronicle = payload.characterChronicle;
  return snapshot;
}

/**
 * 备份里的快照两表归一化 —— **新旧两种格式都吃**：
 * - 新格式：`snapshots` 已是元数据行，载荷在 `snapshotPayloads` 里
 * - 旧格式：`snapshots` 整份内嵌，`snapshotPayloads` 缺席 → 就地拆开
 *
 * 🔴 向后兼容是硬要求：用户手里那些旧备份文件必须永远导得进来。
 */
export function normalizeSnapshotBackupRows(
  rows: Array<Snapshot | SnapshotMeta>,
  payloadRows: SnapshotPayload[],
): { metas: SnapshotMeta[]; payloads: SnapshotPayload[] } {
  const metas: SnapshotMeta[] = [];
  const payloads: SnapshotPayload[] = [];
  const splitIds = new Set<string>();
  for (const row of rows) {
    const { meta, payload } = splitSnapshot(row);
    metas.push(meta);
    if (payload) {
      payloads.push(payload);
      splitIds.add(payload.id);
    }
  }
  // 同 id 两边都有时以内嵌的那份为准（旧格式里内嵌的才是真数据）
  for (const p of payloadRows) {
    if (!splitIds.has(p.id)) payloads.push(p);
  }
  return { metas, payloads };
}

/**
 * 列出某存档的全部快照 —— **只读元数据表**（M5: 按 createdAt 升序）。
 *
 * 🔴 这里**绝不能**去 join 载荷：面板一打开就要列 30 条，而载荷是整档对话历史。
 *    要整份快照走 `getSnapshot(id)`（一次一条，恢复才需要）。
 */
export async function getSnapshots(saveId: string): Promise<SnapshotMeta[]> {
  return getDatabase().snapshots.where('saveId').equals(saveId).sortBy('createdAt');
}

/**
 * 按 id 取**整份**快照（元数据 + 载荷合体）。恢复是唯一的调用点。
 *
 * 🔴 元数据在、载荷行不在 = 半条快照（迁移中断 / 手编备份删了 payload 数组）。
 *    此时**必须抛**：默默返回一份没有 characters 的快照，恢复会把存档洗成空的。
 */
export async function getSnapshot(id: string): Promise<Snapshot | undefined> {
  const db = getDatabase();
  const meta = await db.snapshots.get(id);
  if (!meta) return undefined;
  const payload = await db.snapshotPayloads.get(id);
  if (!payload) {
    throw new Error(`快照数据缺失：找不到载荷行（id=${id}）—— 该快照已损坏，无法恢复`);
  }
  return joinSnapshot(meta, payload);
}

/** 最新一张快照的**元数据**（同 getSnapshots：不碰载荷表） */
export async function getLatestSnapshot(saveId: string): Promise<SnapshotMeta | undefined> {
  const snapshots = await getDatabase()
    .snapshots.where('saveId')
    .equals(saveId)
    .reverse()
    .sortBy('createdAt');
  return snapshots[0];
}

/**
 * 最新一张 `reason === 'turn'` 的快照**元数据**（自动存档 amend 的目标）。
 *
 * 🔴 只认 `turn`：`pre-combat` 快照是战斗重开的锚点，覆写它会把重开点弄坏；`manual` 目前
 *    无生产调用点。判据按 `createdAt` 取最新，与 `getLatestSnapshot` 同口径，不碰载荷表。
 */
export async function getLatestTurnSnapshotMeta(saveId: string): Promise<SnapshotMeta | undefined> {
  const snapshots = await getDatabase().snapshots.where('saveId').equals(saveId).toArray();
  const turns = snapshots
    .filter((s) => s.reason === 'turn')
    .sort((a, b) => a.createdAt - b.createdAt);
  return turns[turns.length - 1];
}

/**
 * 落库一份整快照 —— 拆成两行，**同一个事务**里写。
 *
 * 半份快照（有元数据没载荷）在恢复时是硬失败，所以这一对必须原子。
 */
export async function saveSnapshot(snapshot: Snapshot): Promise<string> {
  const db = getDatabase();
  const { meta, payload } = splitSnapshot(snapshot);
  const persistedPayload =
    payload && shouldStripProtectedPersistence() ? sanitizeSnapshotPayloadRow(payload) : payload;
  await db.transaction('rw', db.snapshots, db.snapshotPayloads, async () => {
    await db.snapshots.put(meta);
    if (persistedPayload) await db.snapshotPayloads.put(persistedPayload);
  });
  return snapshot.id;
}

/** 删一张快照 —— 两张表一起删（留下孤儿载荷 = 看不见的垃圾） */
export async function deleteSnapshot(id: string): Promise<void> {
  const db = getDatabase();
  await db.transaction('rw', db.snapshots, db.snapshotPayloads, async () => {
    await db.snapshots.delete(id);
    await db.snapshotPayloads.delete(id);
  });
}

/**
 * 删除某存档中 `createdAt > cutoff` 的全部快照。
 *
 * 🆕 2026-08-08 快照回退 bug 根治：`restoreSnapshot` 恢复点之后的旧快照
 * （"被抛弃的未来分支"，如同轮重发产生的第二张）此前从不清理，恢复后继续
 * append 新快照会导致同一 turn 出现多条、回退时 `filter(turn<=target)` 取错。
 * 用 createdAt 判定：恢复点之后创建的快照，全是该时间线之后的产物。
 */
export async function deleteSnapshotsAfter(saveId: string, cutoff: number): Promise<void> {
  const db = getDatabase();
  // 选行只读元数据表；删除两表同步（v22 拆表后载荷行必须跟着走）
  const doomed = await db.snapshots
    .where('saveId')
    .equals(saveId)
    .filter((s) => s.createdAt > cutoff)
    .toArray();
  if (doomed.length === 0) return;
  const ids = doomed.map((s) => s.id);
  await db.transaction('rw', db.snapshots, db.snapshotPayloads, async () => {
    await db.snapshots.bulkDelete(ids);
    await db.snapshotPayloads.bulkDelete(ids);
  });
}

/** 删除超出上限的旧快照
 *  - mode='dense'(默认): 按 createdAt 保留最新 maxCount 个（FIFO，向后兼容）
 *  - mode='tiered': 阶梯淘汰——最近5轮全留，再往前每4轮留1，更早每8/10轮留1；
 *    非 turn 档(manual/pre-combat)受保护永不淘汰；最近5个 turn 档铁律保护。
 *
 *  🔴 **整个选择过程只读元数据表**（拆表要治的就是这里）：淘汰每回合都跑，而它要的
 *     只有 reason / turn / createdAt 三个字段 —— 拆表前每回合都要为此反序列化约 30 份
 *     整档对话历史。载荷表在本函数里**只被删、不被读**，有测试盯着这条。
 */
export async function trimSnapshots(
  saveId: string,
  maxCount: number,
  mode: 'tiered' | 'dense' = 'dense',
): Promise<void> {
  const all = await getDatabase()
    .snapshots.where('saveId')
    .equals(saveId)
    .reverse()
    .sortBy('createdAt'); // 最新在前

  if (all.length <= maxCount) return;

  // 非 turn 档(manual/pre-combat)受保护，永不淘汰
  const protectedIds = new Set(all.filter((s) => s.reason !== 'turn').map((s) => s.id));
  const turnSnaps = all.filter((s) => s.reason === 'turn'); // 继承 all 顺序（最新在前）

  let keepTurnIds: Set<string>;
  if (mode === 'tiered') {
    keepTurnIds = selectTieredTurnSnapshots(turnSnaps);
  } else {
    const turnKeep = Math.max(0, maxCount - protectedIds.size);
    keepTurnIds = new Set(turnSnaps.slice(0, turnKeep).map((s) => s.id));
  }

  // 最近 5 个 turn 档铁律保护（回退依赖"上一轮档"必须存在）
  const recentTurnIds = new Set(turnSnaps.slice(0, 5).map((s) => s.id));
  const kept = new Set<string>([...protectedIds, ...keepTurnIds, ...recentTurnIds]);

  // 绝对上限兜底：总数仍超 maxCount → 从最旧可淘汰 turn 档砍起（跳过最近5与非turn）
  if (kept.size > maxCount) {
    const droppable = turnSnaps.filter((s) => kept.has(s.id) && !recentTurnIds.has(s.id)); // 最新在前
    for (let i = droppable.length - 1; i >= 0 && kept.size > maxCount; i--) {
      kept.delete(droppable[i].id);
    }
  }

  const toDelete = all.filter((s) => !kept.has(s.id));
  if (toDelete.length > 0) {
    const ids = toDelete.map((s) => s.id);
    const db = getDatabase();
    await db.transaction('rw', db.snapshots, db.snapshotPayloads, async () => {
      await db.snapshots.bulkDelete(ids);
      await db.snapshotPayloads.bulkDelete(ids);
    });
  }
}

/** 阶梯选择要保留的 turn 快照（turnSnaps 最新在前；按"年龄"=最新turn-snap.turn 决定保留间隔） */
export function selectTieredTurnSnapshots(turnSnaps: SnapshotMeta[]): Set<string> {
  const keep = new Set<string>();
  if (turnSnaps.length === 0) return keep;
  const sorted = [...turnSnaps].sort((a, b) => b.turn - a.turn); // turn 降序兜底
  const newestTurn = sorted[0].turn;
  let lastKeptTurn = Number.POSITIVE_INFINITY;
  for (const s of sorted) {
    const age = newestTurn - s.turn;
    // 最近5轮每轮留 / 接下来每4轮 / 更早每8轮 / 最远每10轮
    const gap = age <= 4 ? 1 : age <= 24 ? 4 : age <= 64 ? 8 : 10;
    if (lastKeptTurn - s.turn >= gap) {
      keep.add(s.id);
      lastKeptTurn = s.turn;
    }
  }
  return keep;
}

// --- Saves ---

export async function getSaves(): Promise<SaveSlot[]> {
  const saves = await getDatabase().saves.orderBy('slot').toArray();
  // 按更新时间倒序：越新的存档越靠前
  return saves.sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
}

export async function getSave(id: string): Promise<SaveSlot | undefined> {
  return getDatabase().saves.get(id);
}

export async function getSaveBySlot(slot: number): Promise<SaveSlot | undefined> {
  return getDatabase().saves.where('slot').equals(slot).first();
}

export async function saveSaveSlot(saveSlot: SaveSlot): Promise<string> {
  saveSlot.updatedAt = Date.now();
  const row = shouldStripProtectedPersistence() ? sanitizeSaveRow(saveSlot) : saveSlot;
  deletedSaveIds.delete(row.id);
  await getDatabase().saves.put(row);
  return row.id;
}

export async function deleteSaveSlot(id: string): Promise<void> {
  invalidateDirectContext(id);
  deletedSaveIds.add(id);
  const db = getDatabase();
  // 级联删除关联数据 — M6 Task 4: Dexie 事务包裹（M1 终审 Minor 遗留），
  // 任一步失败整体回滚，杜绝半删存档（如部分表已删但 saves/characters 残留）。
  await db.transaction(
    'rw',
    [
      db.snapshots,
      db.snapshotPayloads,
      db.memories,
      db.plotEvents,
      db.plotOutlines,
      db.messages,
      db.characters,
      db.saveProfiles,
      db.saves,
      db.sceneImages,
      db.sceneImageBlobs,
      db.characterAppearances,
      db.characterChronicle,
      db.saveCalendars,
      db.debugTurns,
      db.promptSessions,
      db.storyTurnSummaries,
      db.storyArchives,
      db.storyArchiveRetries,
      db.combatSandboxes,
      db.engineLogs,
    ],
    async () => {
      // v22 拆表：元数据与载荷各有 saveId 索引，两张表各删各的（载荷表不必先查 id）
      await db.snapshots.where('saveId').equals(id).delete();
      await db.snapshotPayloads.where('saveId').equals(id).delete();
      await db.memories.where('saveId').equals(id).delete();
      await db.plotEvents.where('saveId').equals(id).delete();
      await db.plotOutlines.where('saveId').equals(id).delete();
      await db.messages.where('saveId').equals(id).delete();
      await db.characters.where('saveId').equals(id).delete();
      await db.saveProfiles.where('saveId').equals(id).delete();
      // v17 插画（设计 §7.2）：元数据按 saveId 删，字节按查出来的 id 批删 ——
      // 字节表没有 saveId 索引（它与 assetBlobs 同形状，只有主键），所以必须先查 id。
      //
      // 🔴 `imagePresets` **不删** —— 它是全局的（D40 / D2），与素材库同口径：
      //    删一个存档不该带走用户为全部角色写过的外观预设。
      const imageIds = await db.sceneImages.where('saveId').equals(id).primaryKeys();
      if (imageIds.length > 0) await db.sceneImageBlobs.bulkDelete(imageIds);
      await db.sceneImages.where('saveId').equals(id).delete();
      // v19 (D56): 会话外貌随存档走 —— 与 imagePresets（全局基线）刻意相反
      await db.characterAppearances.where('saveId').equals(id).delete();
      await db.characterChronicle.where('saveId').equals(id).delete();
      await db.saveCalendars.delete(id);
      await db.debugTurns.where('saveId').equals(id).delete();
      // v26：Delta 会话是 rebuildable 缓存，但存档都没了没有理由留着
      await db.promptSessions.where('saveId').equals(id).delete();
      // v27–v29：Story v2 每回合摘要 / 阶段归档 / 归档重试随存档走
      await db.storyTurnSummaries.where('saveId').equals(id).delete();
      await db.storyArchives.where('saveId').equals(id).delete();
      await db.storyArchiveRetries.where('saveId').equals(id).delete();
      // v30：在办战斗同 promptSessions —— rebuildable，随存档一起走
      await db.combatSandboxes.where('saveId').equals(id).delete();
      // v34：引擎日志随存档走（含该存档的无回合条目）
      await db.engineLogs
        .where('[saveId+layer]')
        .between([id, Dexie.minKey], [id, Dexie.maxKey], true, true)
        .delete();
      await db.saves.delete(id);
    },
  );
}

// --- 角色外貌会话副本 (v19, D56) ---

/** 主键 —— **唯一**一处拼法。名字原样，不归一化（铁律 1） */
export function characterAppearanceKey(saveId: string, name: string): string {
  return `${saveId}:${name}`;
}

export async function getCharacterAppearances(
  saveId: string,
): Promise<CharacterSessionAppearance[]> {
  return getDatabase().characterAppearances.where('saveId').equals(saveId).toArray();
}

export async function saveCharacterAppearance(row: CharacterSessionAppearance): Promise<void> {
  await getDatabase().characterAppearances.put(row);
}

/** 单个角色重置 —— 删掉会话覆盖，出图即刻回到基线 */
export async function deleteCharacterAppearance(key: string): Promise<void> {
  await getDatabase().characterAppearances.delete(key);
}

/** 整档重置（D56 的第二个重置口）—— 这一周目所有角色回到基线 */
export async function clearCharacterAppearances(saveId: string): Promise<void> {
  await getDatabase().characterAppearances.where('saveId').equals(saveId).delete();
}

// --- API Endpoints ---

export async function getApiEndpoints(): Promise<ApiEndpoint[]> {
  return getDatabase().apiEndpoints.toArray();
}

export async function getApiEndpoint(id: string): Promise<ApiEndpoint | undefined> {
  return getDatabase().apiEndpoints.get(id);
}

export async function saveApiEndpoint(endpoint: ApiEndpoint): Promise<string> {
  await getDatabase().apiEndpoints.put(endpoint);
  return endpoint.id;
}

export async function deleteApiEndpoint(id: string): Promise<void> {
  await getDatabase().apiEndpoints.delete(id);
}

// --- Image API connections (v25) ---

export async function getImageApiConnections(): Promise<ImageApiConnection[]> {
  return getDatabase().imageApiConnections.toArray();
}

export async function saveImageApiConnection(connection: ImageApiConnection): Promise<string> {
  await getDatabase().imageApiConnections.put(connection);
  return connection.id;
}

export async function deleteImageApiConnection(id: string): Promise<void> {
  await getDatabase().imageApiConnections.delete(id);
}

// --- API RPM Policies (v23) ---

export async function getApiRpmPolicies(): Promise<ApiRpmPolicy[]> {
  return getDatabase().apiRateLimitPolicies.toArray();
}

export async function saveApiRpmPolicies(policies: readonly ApiRpmPolicy[]): Promise<void> {
  const db = getDatabase();
  await db.transaction('rw', db.apiRateLimitPolicies, async () => {
    await db.apiRateLimitPolicies.clear();
    if (policies.length > 0) await db.apiRateLimitPolicies.bulkPut([...policies]);
  });
}

export async function saveApiRpmPolicy(policy: ApiRpmPolicy): Promise<void> {
  await getDatabase().apiRateLimitPolicies.put(policy);
}

export async function deleteApiRpmPolicy(credentialId: string): Promise<void> {
  await getDatabase().apiRateLimitPolicies.delete(credentialId);
}

// --- Plot Outlines (Phase 4) ---

export async function getPlotOutlines(saveId: string): Promise<PlotOutline[]> {
  // P1-08: 同毫秒保存会让 updatedAt 并列、Dexie sortBy 顺序不稳定 —— 改复合排序（升序）。
  const outlines = await getDatabase().plotOutlines.where('saveId').equals(saveId).toArray();
  outlines.sort(
    (a, b) =>
      (a.updatedAt ?? 0) - (b.updatedAt ?? 0) ||
      (a.version ?? 0) - (b.version ?? 0) ||
      (a.createdAt ?? 0) - (b.createdAt ?? 0),
  );
  return outlines;
}

export async function getPlotOutline(id: string): Promise<PlotOutline | undefined> {
  return getDatabase().plotOutlines.get(id);
}

export async function getLatestPlotOutline(saveId: string): Promise<PlotOutline | undefined> {
  // P1-08: 同毫秒连续保存会让 updatedAt 并列，Dexie .reverse().sortBy() 此时顺序不稳定
  // （全量测试曾因此返回旧大纲）。改为 toArray + 复合排序：updatedAt 降序为主，
  // 并列时 version 降序（世界线变动递增），再并列则 createdAt 降序（后创建的大纲更新）。
  const outlines = await getDatabase().plotOutlines.where('saveId').equals(saveId).toArray();
  if (outlines.length === 0) return undefined;
  outlines.sort(
    (a, b) =>
      (b.updatedAt ?? 0) - (a.updatedAt ?? 0) ||
      (b.version ?? 0) - (a.version ?? 0) ||
      (b.createdAt ?? 0) - (a.createdAt ?? 0),
  );
  return outlines[0];
}

export async function savePlotOutline(outline: PlotOutline): Promise<string> {
  outline.updatedAt = Date.now();
  await getDatabase().plotOutlines.put(outline);
  return outline.id;
}

export async function deletePlotOutline(id: string): Promise<void> {
  await getDatabase().plotOutlines.delete(id);
}

// --- Save Profiles (Phase 4.6) ---

export async function getSaveProfile(saveId: string): Promise<SaveProfile | undefined> {
  return getDatabase().saveProfiles.get(saveId);
}

export async function saveSaveProfile(profile: SaveProfile): Promise<void> {
  profile.updatedAt = Date.now();
  const row = shouldStripProtectedPersistence() ? sanitizeSaveProfileRow(profile) : profile;
  await getDatabase().saveProfiles.put(row);
}

export async function deleteSaveProfile(saveId: string): Promise<void> {
  await getDatabase().saveProfiles.delete(saveId);
}

import { createDefaultTime } from '../time/time-system';

/**
 * 造一份空白存档档案。
 *
 * 🔴 `era` 是**盖章参数**（D9）：新存档创建时由调用方从内容侧（branding 面）取一次，
 * 写进 `gameTime.era` 后就只属于这个存档 —— 此后一律读存档、**永不活读内容包**，
 * 否则卸载/更换内容包会追溯改名每一个既有存档的历法。
 * 缺省不传 = 引擎中性空串（见 `createDefaultTime`），不是任何具体纪元名。
 */
export function createDefaultSaveProfile(saveId: string, era?: string): SaveProfile {
  return {
    saveId,
    experienceMode: 'normal',
    fp: 0,
    fpHistory: [],
    contracts: [],
    achievements: [],
    news: [],
    quests: {},
    focusQuest: '',
    affections: {},
    gameTime: createDefaultTime(era),
    variables: {},
    worldFlags: {},
    updatedAt: Date.now(),
  };
}

// ═══════════════════════════════════════════════════════════
// Phase 7d — 捏人预设 CRUD
// ═══════════════════════════════════════════════════════════

export async function getCreatePresets(): Promise<CreatePresetRecord[]> {
  return getDatabase().createPresets.orderBy('updatedAt').reverse().toArray();
}

export async function getCreatePreset(id: string): Promise<CreatePresetRecord | undefined> {
  return getDatabase().createPresets.get(id);
}

export async function saveCreatePreset(preset: CreatePresetRecord): Promise<string> {
  const row = shouldStripProtectedPersistence() ? sanitizeCreatePresetRecord(preset) : preset;
  return getDatabase().createPresets.put(row);
}

export async function deleteCreatePreset(id: string): Promise<void> {
  await getDatabase().createPresets.delete(id);
}

// ========== Create Custom Items (v35) ==========
// 自制开局条目全局库：不随存档隔离、删存档不动它。

/** 全部自制条目，最近更新在前 */
export async function getCreateCustomItems(): Promise<CreateCustomItemRecord[]> {
  return getDatabase().createCustomItems.orderBy('updatedAt').reverse().toArray();
}

/**
 * 写入一条自制条目，并在**同一事务**里删掉被它替换的旧行（同类别同名，见 `planLibrarySave`）。
 * `replaceIds` 里若混进 `record.id` 本身会被忽略，不会把刚写的行删掉。
 */
export async function saveCreateCustomItem(
  record: CreateCustomItemRecord,
  replaceIds: readonly string[] = [],
): Promise<string> {
  const db = getDatabase();
  const stale = replaceIds.filter((id) => id !== record.id);
  await db.transaction('rw', db.createCustomItems, async () => {
    if (stale.length > 0) await db.createCustomItems.bulkDelete(stale);
    await db.createCustomItems.put(record);
  });
  return record.id;
}

export async function deleteCreateCustomItem(id: string): Promise<void> {
  await getDatabase().createCustomItems.delete(id);
}

// ═══════════════════════════════════════════════════════════
// Phase 10h — 消息持久化 CRUD
// ═══════════════════════════════════════════════════════════

/** 保存单条消息 */
export async function saveMessage(message: ChatMessage): Promise<string> {
  await getDatabase().messages.put(message);
  return message.id;
}

/** 批量保存消息 */
export async function saveMessages(messages: ChatMessage[]): Promise<void> {
  await getDatabase().messages.bulkPut(messages);
}

/** 按存档 ID 获取全部消息，按时间戳升序排列 */
export async function getMessages(saveId: string): Promise<ChatMessage[]> {
  return getDatabase().messages.where('saveId').equals(saveId).sortBy('timestamp');
}

/** 按存档 ID 删除所有消息 */
export async function deleteMessagesBySaveId(saveId: string): Promise<void> {
  await getDatabase().messages.where('saveId').equals(saveId).delete();
}

/**
 * 删除指定存档中 turn 大于给定值的消息 — 快照恢复的对话回滚 (M5 §11.2, #49 复合索引启用)
 *
 * 使用 [saveId+turn] 复合索引做范围删除：下界 [saveId, turn] 开区间（保留 turn 及之前的消息），
 * 上界 [saveId, Dexie.maxKey] 封住本存档（防越界扫到其他 saveId）。
 * 注: turn 为 undefined 的遗留消息不在复合索引内，不受本删除影响。
 */
export async function deleteMessagesAfterTurn(saveId: string, turn: number): Promise<void> {
  await getDatabase()
    .messages.where('[saveId+turn]')
    .between([saveId, turn], [saveId, Dexie.maxKey], false, true)
    .delete();
}

// ═══════════════════════════════════════════════════════════
// Debug turn history (v24)
// ═══════════════════════════════════════════════════════════

export const DEBUG_TURN_HISTORY_LIMIT = 10;

/** 读取最近 10 回合，按时间升序返回。 */
export async function getDebugTurns(saveId: string): Promise<DebugTurnRecord[]> {
  const rows = await getDatabase()
    .debugTurns.where('[saveId+startedAt]')
    .between([saveId, Dexie.minKey], [saveId, Dexie.maxKey], true, true)
    .toArray();
  return rows.slice(-DEBUG_TURN_HISTORY_LIMIT);
}

/** 保存一回合的最新快照，并在同一事务内淘汰该存档最旧的超额记录。 */
export async function saveDebugTurn(record: DebugTurnRecord): Promise<void> {
  if (isProtectedContentInstalled()) return;
  const runtimeRevision = getPackRuntimeRevision();
  await withSaveWriteLock(record.saveId, async () => {
    if (isProtectedContentInstalled() || runtimeRevision !== getPackRuntimeRevision()) return;
    const db = getDatabase();
    await db.transaction('rw', db.debugTurns, async () => {
      await db.debugTurns.put(record);
      const keys = await db.debugTurns
        .where('[saveId+startedAt]')
        .between([record.saveId, Dexie.minKey], [record.saveId, Dexie.maxKey], true, true)
        .primaryKeys();
      const overflow = keys.length - DEBUG_TURN_HISTORY_LIMIT;
      if (overflow > 0) await db.debugTurns.bulkDelete(keys.slice(0, overflow));
    });
  });
}

// ========== Audio (v11) ==========
// 音频库全局共享，不随存档隔离（设计 §3.3）；音频表不进 FullBackup（设计 §12）。

/** 获取全部音轨元数据（不含音频字节 — 字节在 audioBlobs 表，仅播放时读取） */
export async function getAudioTracks(): Promise<AudioTrack[]> {
  const tracks = await getDatabase().audioTracks.toArray();
  return tracks;
}

export async function getAudioTrack(id: string): Promise<AudioTrack | undefined> {
  const track = await getDatabase().audioTracks.get(id);
  return track;
}

/**
 * 保存音轨；传入 blob 时同时写入音频字节。
 *
 * 偏离本文件"单行 CRUD"惯例改用显式事务：元数据与字节分表存储，
 * 两写必须原子 —— 半成功会留下有元数据却无字节（播放即哑）或孤儿 blob 的记录。
 */
export async function saveAudioTrack(track: AudioTrack, blob?: Blob): Promise<string> {
  const db = getDatabase();
  track.updatedAt = Date.now();
  // 🔴 落库前切断 Vue Proxy（Q-16 / savePreset 同款纪律）：audio-store 传进来的是 Pinia 行
  //    只展开一层的 `{ ...t }`，嵌套 `tags` 仍是 Proxy（空数组也算）→ DataCloneError，
  //    改名 / 改类型 / 标缺失 / 重扫静默不落库。字节（blob）走另一张表，不参与 JSON 往返。
  const row = JSON.parse(JSON.stringify(track)) as AudioTrack;
  if (blob) {
    await db.transaction('rw', db.audioTracks, db.audioBlobs, async () => {
      await db.audioTracks.put(row);
      await db.audioBlobs.put({ id: row.id, blob });
    });
  } else {
    await db.audioTracks.put(row);
  }
  return row.id;
}

/**
 * 删除音轨：元数据 + 孤儿字节一并清理，并从所有播放列表的 trackIds 中剔除该 id
 * （设计 §2 "dangling ids pruned on track delete"）。三表同事务。
 */
export async function deleteAudioTrack(id: string): Promise<void> {
  const db = getDatabase();
  await db.transaction('rw', db.audioTracks, db.audioBlobs, db.audioPlaylists, async () => {
    await db.audioTracks.delete(id);
    await db.audioBlobs.delete(id);
    const lists = await db.audioPlaylists.toArray();
    const pruned = lists
      .filter((l) => l.trackIds.includes(id))
      .map((l) => ({ ...l, trackIds: l.trackIds.filter((t) => t !== id), updatedAt: Date.now() }));
    if (pruned.length > 0) await db.audioPlaylists.bulkPut(pruned);
  });
}

/** 读取音频字节 — 仅播放时调用 */
export async function getAudioBlob(id: string): Promise<Blob | undefined> {
  const record = await getDatabase().audioBlobs.get(id);
  return record?.blob;
}

export async function getAudioPlaylists(): Promise<AudioPlaylist[]> {
  const lists = await getDatabase().audioPlaylists.toArray();
  return lists;
}

export async function getAudioPlaylist(id: string): Promise<AudioPlaylist | undefined> {
  const list = await getDatabase().audioPlaylists.get(id);
  return list;
}

export async function saveAudioPlaylist(list: AudioPlaylist): Promise<string> {
  list.updatedAt = Date.now();
  // 🔴 同 saveAudioTrack：嵌套 `trackIds` 可能仍是 Vue Proxy，落库前切断
  const row = JSON.parse(JSON.stringify(list)) as AudioPlaylist;
  await getDatabase().audioPlaylists.put(row);
  return row.id;
}

/** 删除播放列表 — 不级联删除音轨（列表只是音轨的有序引用） */
export async function deleteAudioPlaylist(id: string): Promise<void> {
  await getDatabase().audioPlaylists.delete(id);
}

// ========== Audio 本地文件夹句柄 (v12) ==========
// 目录句柄只对本机有意义，因此同样不进 FullBackup（附录见 addendum "Storage"）。

/** 读取已持久化的目录句柄（当前仅 'library-root' 一行） */
export async function getAudioHandle(id: string): Promise<AudioHandleRecord | undefined> {
  const record = await getDatabase().audioHandles.get(id);
  return record;
}

/** 保存目录句柄；未带 addedAt 时补当前时间戳 */
export async function saveAudioHandle(record: AudioHandleRecord): Promise<string> {
  if (!record.addedAt) record.addedAt = Date.now();
  await getDatabase().audioHandles.put(record);
  return record.id;
}

/** 取消关联音乐文件夹 — 只删句柄，音轨目录保留（missing 由重扫标记） */
export async function deleteAudioHandle(id: string): Promise<void> {
  await getDatabase().audioHandles.delete(id);
}

// ========== Asset (v13) ==========
// 素材库全局共享，不随存档隔离；素材表不进 FullBackup（设计 §4.5）。
// FullBackup 是一份 JSON，字节进 JSON 就得 base64 —— 严格劣于 Blob（§4.2）。
// **zip 导出即素材的迁移路径**，且比多一个备份字段更好用。
// 「清除全部数据」走 db.delete() 整库销毁，新表自动覆盖，无需额外拆卸代码。

/** 获取全部素材元数据（不含字节 — 字节在 assetBlobs 表，仅用到图像时读取） */
export async function getAssets(): Promise<AssetMetaRecord[]> {
  const assets = await getDatabase().assetMeta.toArray();
  return assets;
}

export async function getAsset(id: string): Promise<AssetMetaRecord | undefined> {
  const asset = await getDatabase().assetMeta.get(id);
  return asset;
}

/**
 * 保存素材；传入 blob 时同时写入字节。
 *
 * 与 saveAudioTrack 同理，偏离本文件"单行 CRUD"惯例改用显式事务：元数据与字节分表存储，
 * 两写必须原子 —— 半成功会留下有元数据却无字节（渲染即空图）或孤儿 blob 的记录。
 */
export async function saveAsset(meta: AssetMetaRecord, blob?: Blob): Promise<string> {
  const db = getDatabase();
  meta.updatedAt = Date.now();
  if (blob) {
    await db.transaction('rw', db.assetMeta, db.assetBlobs, async () => {
      await db.assetMeta.put(meta);
      await db.assetBlobs.put({ id: meta.id, blob });
    });
  } else {
    await db.assetMeta.put(meta);
  }
  return meta.id;
}

/** 删除素材：元数据 + 孤儿字节一并清理，两表同事务 */
export async function deleteAsset(id: string): Promise<void> {
  const db = getDatabase();
  await db.transaction('rw', db.assetMeta, db.assetBlobs, async () => {
    await db.assetMeta.delete(id);
    await db.assetBlobs.delete(id);
  });
}

/** 批量删除素材 —— 单事务，要么全删要么全不删（批量删一半是用户最难自查的状态） */
export async function deleteAssets(ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  const db = getDatabase();
  await db.transaction('rw', db.assetMeta, db.assetBlobs, async () => {
    await db.assetMeta.bulkDelete(ids);
    await db.assetBlobs.bulkDelete(ids);
  });
}

/** 读取素材字节 — 仅需要渲染/导出时调用 */
export async function getAssetBlob(id: string): Promise<Blob | undefined> {
  const record = await getDatabase().assetBlobs.get(id);
  return record?.blob;
}

// ========== Scene Images (v17) ==========
// 图像生成 v1 / 情景插画，设计 §7。
//
// 元数据随存档隔离（deleteSaveSlot 连带删），字节分表（与 assetBlobs 同形状）。
// 元数据进 FullBackup、字节不进（§7.3）。这一层只做单行 CRUD 与索引查询 ——
// take 编号 / occurrence 计数 / 队列 / 清理这些**决策**全在
// `src/ui/stores/scene-image-store.ts`，本层不判断任何事。

/** 一个存档的全部插画记录（图鉴整取；排序归调用方） */
export async function getSceneImages(saveId: string): Promise<SceneImageRecord[]> {
  return getDatabase().sceneImages.where('saveId').equals(saveId).toArray();
}

/** 一条消息上的插画记录 —— 正文渲染那条路径，走 `[saveId+messageId]` 复合索引 */
export async function getSceneImagesByMessage(
  saveId: string,
  messageId: string,
): Promise<SceneImageRecord[]> {
  return getDatabase()
    .sceneImages.where('[saveId+messageId]')
    .equals([saveId, messageId])
    .toArray();
}

export async function getSceneImage(id: string): Promise<SceneImageRecord | undefined> {
  return getDatabase().sceneImages.get(id);
}

/**
 * 保存一条插画记录；传入 blob 时同时写入字节。
 *
 * 照 `saveAsset` 的先例用显式事务：元数据与字节分表，两写必须原子 ——
 * 半成功会留下「status 是 done 却没有字节」的记录，渲染即破图。
 */
export async function saveSceneImage(record: SceneImageRecord, blob?: Blob): Promise<string> {
  const db = getDatabase();
  if (blob) {
    await db.transaction('rw', db.sceneImages, db.sceneImageBlobs, async () => {
      await db.sceneImages.put(record);
      await db.sceneImageBlobs.put({ id: record.id, blob });
    });
  } else {
    await db.sceneImages.put(record);
  }
  return record.id;
}

/** 删除一条插画：元数据 + 字节一并清理，两表同事务 */
export async function deleteSceneImage(id: string): Promise<void> {
  const db = getDatabase();
  await db.transaction('rw', db.sceneImages, db.sceneImageBlobs, async () => {
    await db.sceneImages.delete(id);
    await db.sceneImageBlobs.delete(id);
  });
}

/** 读取插画字节 — 仅渲染/导出时调用 */
export async function getSceneImageBlob(id: string): Promise<Blob | undefined> {
  const record = await getDatabase().sceneImageBlobs.get(id);
  return record?.blob;
}

/**
 * 「清理」：删字节、**留记录**（D47 / §7.5）。
 *
 * 🔴 `sceneImages` 的行数一条都不变 —— 只删 `sceneImageBlobs` 的行并给记录打上
 * `blobDropped`。理由是 §7.3 那条：元数据是**配方**（prompt + seed + model 齐全，
 * 同参数可复现），于是清理之后图鉴目录还是完整的、随时能重画 —— 这正是用户说
 * 「清理」时想要的那件事。把记录一起删掉的那种操作叫**删除**，是另一个按钮。
 *
 * `status` 也不动：这张图**画出来过**，那是历史事实，不因为腾空间而改写。
 */
export async function dropSceneImageBlobs(ids: readonly string[]): Promise<number> {
  if (ids.length === 0) return 0;
  const db = getDatabase();
  let dropped = 0;
  await db.transaction('rw', db.sceneImages, db.sceneImageBlobs, async () => {
    await db.sceneImageBlobs.bulkDelete([...ids]);
    const rows = await db.sceneImages.bulkGet([...ids]);
    const next: SceneImageRecord[] = [];
    for (const row of rows) {
      if (!row) continue;
      next.push({ ...row, blobDropped: true });
      dropped += 1;
    }
    if (next.length > 0) await db.sceneImages.bulkPut(next);
  });
  return dropped;
}

/**
 * 一条记录此刻是否**占着字节**。
 *
 * `getSceneImageUsage` 与 `listCleanableSceneImageIds` 共用这一个判据，两者才不会
 * 各算各的 —— 「显示 12 张可清理、点下去只清了 8 张」是这类界面最容易长出来的裂缝。
 *
 * `status === 'done'` 是必要条件：只有走完 `saveSceneImage(record, blob)` 那条路的
 * 记录才有字节。给 `failed`/`queued` 打 `blobDropped` 会让图鉴对着一条从没画出来的
 * 记录说「字节已清理」。
 */
function hasStoredSceneImageBytes(row: SceneImageRecord): boolean {
  return row.status === 'done' && row.blobDropped !== true;
}

/**
 * 本存档的插画用量（只读，§7.5）。
 *
 * 一张图都没有时返回全 0 —— 调用方照常渲染「0 张 / 0 B」，**不要**把这一行藏起来：
 * 这行字同时在回答「我这存档到底有没有在攒图」。
 */
export async function getSceneImageUsage(saveId: string): Promise<SceneImageUsage> {
  const usage: SceneImageUsage = {
    records: 0,
    storedCount: 0,
    storedBytes: 0,
    favoriteCount: 0,
    favoriteBytes: 0,
  };
  // 走 saveId 索引逐行累加，不 toArray —— 统计不需要把整份记录数组留在内存里
  await getDatabase()
    .sceneImages.where('saveId')
    .equals(saveId)
    .each((row) => {
      usage.records += 1;
      if (!hasStoredSceneImageBytes(row)) return;
      const bytes = typeof row.bytes === 'number' && Number.isFinite(row.bytes) ? row.bytes : 0;
      usage.storedCount += 1;
      usage.storedBytes += bytes;
      if (row.favorite === true) {
        usage.favoriteCount += 1;
        usage.favoriteBytes += bytes;
      }
    });
  return usage;
}

/**
 * 本存档中「清理」会动到的那些记录 id —— 喂给 `dropSceneImageBlobs`。
 *
 * 默认排除 `favorite`（D6 的豁免位 / §7.5）；`includeFavorite` 留给将来那个措辞更重的
 * 入口，v1 的设置页不传它。
 *
 * 只读；真正删字节的是 `dropSceneImageBlobs`，本函数一个字节都不动。
 */
export async function listCleanableSceneImageIds(
  saveId: string,
  opts: { includeFavorite?: boolean } = {},
): Promise<string[]> {
  const ids: string[] = [];
  await getDatabase()
    .sceneImages.where('saveId')
    .equals(saveId)
    .each((row) => {
      if (!hasStoredSceneImageBytes(row)) return;
      if (row.favorite === true && opts.includeFavorite !== true) return;
      ids.push(row.id);
    });
  return ids;
}

// ========== Image Presets (v17) ==========
// 角色 + 地点视觉预设同一张表（D40），**全局**：不随存档隔离、删存档不动它。
// 主键 = `${kind}:${name}`；`name` 保留原始字符串供 `===` 匹配（铁律 1）。

export async function getImagePresets(): Promise<ImagePreset[]> {
  return getDatabase().imagePresets.toArray();
}

export async function getImagePreset(key: string): Promise<ImagePreset | undefined> {
  return getDatabase().imagePresets.get(key);
}

export async function saveImagePreset(preset: ImagePreset): Promise<string> {
  await getDatabase().imagePresets.put(preset);
  return preset.key;
}

export async function deleteImagePreset(key: string): Promise<void> {
  await getDatabase().imagePresets.delete(key);
}
