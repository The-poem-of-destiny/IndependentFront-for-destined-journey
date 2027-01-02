/**
 * database.ts — v4 数据库 CRUD & 迁移测试
 *
 * Uses fake-indexeddb (injected via tests/setup.ts).
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { withSaveWriteLock } from '../../../src/core/state/state-write-queue';
import {
  getDatabase,
  initializeDatabase,
  clearAllData,
  exportAllData,
  importAllData,
  // Memories
  getMemories,
  getMemoriesByIds,
  saveMemory,
  deleteMemory,
  deleteMemories,
  getRecentMemories,
  // Presets
  getPresets,
  savePresets,
  deletePresets,
  // PlotEvents
  getPlotEvents,
  getActivePlotEvents,
  savePlotEvent,
  savePlotEvents,
  deletePlotEvent,
  // Characters
  getCharacters,
  getCharacter,
  saveCharacter,
  saveCharacters,
  deleteCharacter,
  // Snapshots
  getSnapshots,
  getSnapshot,
  getLatestSnapshot,
  getLatestTurnSnapshotMeta,
  saveSnapshot,
  deleteSnapshotsAfter,
  trimSnapshots,
  // Saves
  getSaves,
  getSave,
  getSaveBySlot,
  saveSaveSlot,
  deleteSaveSlot,
  // API Endpoints
  getApiEndpoints,
  saveApiEndpoint,
  deleteApiEndpoint,
  saveApiRpmPolicies,
  // Settings
  getSettings,
  saveSettings,
  // Messages
  saveMessage,
  saveMessages,
  getMessages,
  deleteMessagesBySaveId,
  deleteMessagesAfterTurn,
  getDebugTurns,
  saveDebugTurn,
  // Create custom items (v35)
  getCreateCustomItems,
  saveCreateCustomItem,
  deleteCreateCustomItem,
  // Audio (v11)
  getAudioTracks,
  getAudioTrack,
  saveAudioTrack,
  deleteAudioTrack,
  getAudioBlob,
  getAudioPlaylists,
  getAudioPlaylist,
  saveAudioPlaylist,
  deleteAudioPlaylist,
  // Audio 本地文件夹句柄 (v12)
  getAudioHandle,
  saveAudioHandle,
  deleteAudioHandle,
  // Asset (v13)
  getAssets,
  getAsset,
  saveAsset,
  deleteAsset,
  deleteAssets,
  getAssetBlob,
  // 角色外貌会话副本 (v19 / D56)
  characterAppearanceKey,
  getCharacterAppearances,
  saveCharacterAppearance,
  purgeProtectedPackPlaintext,
  DB_VERSION,
} from '../../../src/core/persistence/database';
import type { CreateCustomItemRecord, FullBackup } from '../../../src/core/persistence/database';
import type {
  ChatMessage,
  ChatPreset,
  MemoryRecord,
  PlotEvent,
  PlotOutline,
  CharacterState,
  Snapshot,
  SaveSlot,
  ApiEndpoint,
  AudioTrack,
  AudioPlaylist,
  AudioHandleRecord,
  AssetMetaRecord,
  WorkshopProject,
  WorldBook,
  DebugTurnRecord,
} from '../../../src/core/types/types';
import { DEFAULT_SETTINGS } from '../../../src/core/types/types';
import Dexie from 'dexie';
import { createDefaultCharacterState } from '../../../src/core/types/types';
import {
  createDefaultSaveProfile,
  saveSaveProfile,
  savePlotOutline,
  reconcilePackState,
} from '../../../src/core/persistence/database';
import type { ContentPackRecord } from '../../../src/core/persistence/database';
import { createStateManager } from '../../../src/core/state/state-manager';

// ========== Helpers ==========

function makeMemory(overrides: Partial<MemoryRecord> = {}): MemoryRecord {
  return {
    id: `MEM${String(Math.floor(Math.random() * 1000000)).padStart(6, '0')}`,
    saveId: 'save_test',
    createdAt: Date.now(),
    realTimestamp: Date.now(),
    timeRange: { start: '001-01-01', end: '001-01-02' },
    content: '这是一条测试记忆，内容足够长以满足最低字数要求。'.repeat(4),
    hiddenLine: '暗线内容：测试暗线数据',
    keywords: ['测试', '记忆'],
    relatedCharacterIds: ['char_1'],
    importance: 5,
    ...overrides,
  };
}

function makeWorkshopProject(overrides: Partial<WorkshopProject> = {}): WorkshopProject {
  return {
    id: crypto.randomUUID(),
    rootProjectId: 'root_1',
    name: '测试工坊项目',
    description: '测试用二创项目',
    version: '1.0.0',
    authorName: '测试作者',
    tags: ['系统', '外挂'],
    downloadUrl: 'https://example.invalid/pkg.json',
    fileSize: 1024,
    installState: 'installed',
    installedVersion: '1.0.0',
    installedAt: Date.now(),
    fetchedAt: Date.now(),
    updatedAt: Date.now(),
    ...overrides,
  };
}

function makePlotEvent(overrides: Partial<PlotEvent> = {}): PlotEvent {
  return {
    id: crypto.randomUUID(),
    saveId: 'save_test',
    title: '测试事件',
    description: '测试描述',
    status: 'pending',
    childrenIds: [],
    parentId: undefined,
    order: 0,
    relatedCharacterIds: [],
    location: undefined,
    worldLineChanged: false,
    visibility: 'hidden',
    depth: 0,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    ...overrides,
  };
}

function makeCharacter(overrides: Partial<CharacterState> = {}): CharacterState {
  return createDefaultCharacterState({
    id: crypto.randomUUID(),
    ...overrides,
  });
}

function makeSnapshot(overrides: Partial<Snapshot> = {}): Snapshot {
  // M5 规范 §11.2: 快照 = characters + saveProfile 整份深拷贝
  return {
    id: crypto.randomUUID(),
    saveId: 'save_test',
    createdAt: Date.now(),
    reason: 'turn',
    turn: 1,
    characters: [],
    saveProfile: createDefaultSaveProfile('save_test'),
    ...overrides,
  };
}

function makeSaveSlot(overrides: Partial<SaveSlot> = {}): SaveSlot {
  return {
    id: crypto.randomUUID(),
    name: 'Test Save',
    slot: 0,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    activeSnapshotId: null,
    metadata: {
      characterName: 'TestChar',
      userName: 'Tester',
      gameStartTime: '001-01-01',
      totalTurns: 0,
    },
    ...overrides,
  };
}

function makeApiEndpoint(overrides: Partial<ApiEndpoint> = {}): ApiEndpoint {
  return {
    id: crypto.randomUUID(),
    name: 'Test API',
    provider: 'deepseek',
    baseUrl: 'https://api.deepseek.com/v1',
    apiKey: 'sk-test',
    defaultModel: 'deepseek-chat',
    models: ['deepseek-chat', 'deepseek-reasoner'],
    timeout: 60000,
    ...overrides,
  };
}

function makeAudioTrack(overrides: Partial<AudioTrack> = {}): AudioTrack {
  return {
    id: crypto.randomUUID(),
    name: '测试音轨',
    kind: 'music',
    source: 'blob',
    mimeType: 'audio/mpeg',
    size: 1234,
    tags: ['战斗'],
    createdAt: Date.now(),
    updatedAt: Date.now(),
    ...overrides,
  };
}

function makeAudioPlaylist(overrides: Partial<AudioPlaylist> = {}): AudioPlaylist {
  return {
    id: crypto.randomUUID(),
    name: '测试列表',
    trackIds: [],
    createdAt: Date.now(),
    updatedAt: Date.now(),
    ...overrides,
  };
}

/**
 * 目录句柄夹具：fake-indexeddb 走结构化克隆，普通对象即可往返。
 * 不要尝试构造真实 FileSystemDirectoryHandle —— node 环境下不存在该 API。
 */
function makeAudioHandle(overrides: Partial<AudioHandleRecord> = {}): AudioHandleRecord {
  return {
    id: 'library-root',
    handle: { kind: 'directory', name: '我的音乐' } as unknown as FileSystemDirectoryHandle,
    addedAt: Date.now(),
    ...overrides,
  };
}

function makeAsset(overrides: Partial<AssetMetaRecord> = {}): AssetMetaRecord {
  return {
    id: crypto.randomUUID(),
    name: '苏婉',
    type: '头像',
    ext: 'png',
    mime: 'image/png',
    bytes: 4096,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    ...overrides,
  };
}

// ========== Setup & Teardown ==========

beforeEach(async () => {
  // Reset the database singleton completely
  try {
    await clearAllData();
  } catch {
    /* db may not exist yet */
  }
  await initializeDatabase();
});

// ========== Initialize & Version ==========

describe('initializeDatabase', () => {
  it('应自动创建默认 preset；settings 表刻意**不**播种（Q-06）', async () => {
    const db = getDatabase();
    const presets = await db.presets.count();
    expect(presets).toBeGreaterThanOrEqual(1);
    // 播种出来的那行只会是一份没人读的影子配置 —— 设置的真源在 localStorage，
    // 引擎经 engine-settings 注入缝读它。
    expect(await db.settings.count()).toBe(0);
  });

  it('重复调用不应创建重复数据', async () => {
    await initializeDatabase();
    await initializeDatabase();
    const db = getDatabase();
    const presetCount = await db.presets.count();
    expect(presetCount).toBe(1);
    expect(await db.settings.count()).toBe(0);
  });

  // 🪦 「settings 应含 v4 默认字段」的 it.skip 已删（Q-06 裁定不再播种，断言随之失效）。
  //    「不播种」这件事由上面两条用例的 `expect(await db.settings.count()).toBe(0)` 正向守着，
  //    删掉不丢覆盖。
});

// ========== v4 Tables Exist ==========

describe('v4 新表存在性', () => {
  it('memories 表应存在', async () => {
    const count = await getDatabase().memories.count();
    expect(typeof count).toBe('number');
  });

  it('plotEvents 表应存在', async () => {
    const count = await getDatabase().plotEvents.count();
    expect(typeof count).toBe('number');
  });

  it('characters 表应存在', async () => {
    const count = await getDatabase().characters.count();
    expect(typeof count).toBe('number');
  });

  it('snapshots 表应存在', async () => {
    const count = await getDatabase().snapshots.count();
    expect(typeof count).toBe('number');
  });

  it('snapshotPayloads 表应存在 (v22)', async () => {
    const count = await getDatabase().snapshotPayloads.count();
    expect(typeof count).toBe('number');
  });

  it('saves 表应存在', async () => {
    const count = await getDatabase().saves.count();
    expect(typeof count).toBe('number');
  });

  it('apiEndpoints 表应存在', async () => {
    const count = await getDatabase().apiEndpoints.count();
    expect(typeof count).toBe('number');
  });

  it('apiRateLimitPolicies 表应存在 (v23)', async () => {
    const count = await getDatabase().apiRateLimitPolicies.count();
    expect(typeof count).toBe('number');
  });
});

// ========== Memories CRUD ==========

describe('Memories CRUD', () => {
  it('saveMemory 应保存并返回 id', async () => {
    const m = makeMemory();
    const id = await saveMemory(m);
    expect(id).toBe(m.id);

    const all = await getMemories('save_test');
    expect(all).toHaveLength(1);
    expect(all[0].content).toBe(m.content);
  });

  it('getMemories 应按 saveId 过滤', async () => {
    await saveMemory(makeMemory({ saveId: 'save_a', id: 'MEM000001' }));
    await saveMemory(makeMemory({ saveId: 'save_b', id: 'MEM000002' }));

    const a = await getMemories('save_a');
    const b = await getMemories('save_b');
    expect(a).toHaveLength(1);
    expect(b).toHaveLength(1);
    expect(a[0].saveId).toBe('save_a');
    expect(b[0].saveId).toBe('save_b');
  });

  it('getMemoriesByIds 应按 ID 批量获取', async () => {
    await saveMemory(makeMemory({ id: 'MEM000001' }));
    await saveMemory(makeMemory({ id: 'MEM000002' }));
    await saveMemory(makeMemory({ id: 'MEM000003' }));

    const result = await getMemoriesByIds(['MEM000001', 'MEM000003']);
    expect(result).toHaveLength(2);
  });

  it('deleteMemory 应删除记忆', async () => {
    const m = makeMemory({ id: 'MEM_TO_DELETE' });
    await saveMemory(m);
    await deleteMemory(m.id);
    const all = await getMemories('save_test');
    expect(all).toHaveLength(0);
  });

  it('deleteMemories 应批量删除，且只删点名的那些', async () => {
    await saveMemory(makeMemory({ id: 'MEM000001' }));
    await saveMemory(makeMemory({ id: 'MEM000002' }));
    await saveMemory(makeMemory({ id: 'MEM000003' }));

    await deleteMemories(['MEM000001', 'MEM000003']);

    const rest = await getMemories('save_test');
    expect(rest.map((m) => m.id)).toEqual(['MEM000002']);
  });

  it('deleteMemories 空数组应早退（不碰 IDB）且不报错', async () => {
    await saveMemory(makeMemory({ id: 'MEM_KEEP' }));
    const spy = vi.spyOn(getDatabase().memories, 'bulkDelete');

    await expect(deleteMemories([])).resolves.toBeUndefined();

    expect(spy).not.toHaveBeenCalled();
    expect((await getMemories('save_test')).map((m) => m.id)).toEqual(['MEM_KEEP']);
    spy.mockRestore();
  });

  it('getRecentMemories 应按时间倒序返回 limit 条', async () => {
    const base = Date.now();
    await saveMemory(makeMemory({ id: 'MEM000001', createdAt: base - 3000 }));
    await saveMemory(makeMemory({ id: 'MEM000002', createdAt: base - 2000 }));
    await saveMemory(makeMemory({ id: 'MEM000003', createdAt: base - 1000 }));

    const recent = await getRecentMemories('save_test', 2);
    expect(recent).toHaveLength(2);
    expect(recent[0].createdAt).toBeGreaterThan(recent[1].createdAt);
  });

  it('deleteSaveSlot 后迟到的 saveMemory 不应回写孤儿记忆', async () => {
    await saveSaveSlot(
      makeSaveSlot({
        id: 'save_tombstone',
        slot: 9,
        name: '待删存档',
      }),
    );
    await saveMemory(makeMemory({ saveId: 'save_tombstone', id: 'MEM_BEFORE' }));
    await deleteSaveSlot('save_tombstone');

    const lateId = await saveMemory(makeMemory({ saveId: 'save_tombstone', id: 'MEM_LATE' }));
    expect(lateId).toBe('');
    expect(await getMemories('save_tombstone')).toEqual([]);
  });

  it('purgeProtectedPackPlaintext 清空 mapBlobs 并剥离 saveProfiles 中的官方预设地图标记', async () => {
    const { installRuntimePack } = await import('../../../src/core/content/pack-runtime');
    const db = getDatabase();
    await db.mapBlobs.put({
      url: 'https://example.invalid/map.webp',
      blob: new Blob(['map-bytes']),
      updatedAt: Date.now(),
    });
    const profile = createDefaultSaveProfile('save_map_purge');
    profile.worldFlags = {
      mapMarkers: [
        { id: 'official_preset_1', name: '官方地标', position: { nx: 0.1, ny: 0.2 } },
        { id: 'marker-1700000000000-123456', name: '玩家笔记', position: { nx: 0.4, ny: 0.5 } },
      ],
    };
    await db.saveProfiles.put(profile);

    installRuntimePack(
      {
        packId: 'protected-purge-pack',
        packVersion: '1.0.0',
        mapMarkers: [{ id: 'official_preset_1', name: '官方地标', position: { nx: 0.1, ny: 0.2 } }],
      } as any,
      true,
    );
    await db.contentPacks.put({
      packId: 'protected-purge-pack',
      packVersion: '1.0.0',
      installedAt: Date.now(),
      source: 'legacy-locked',
      ownedBookIds: [],
      ownedPresetIds: [],
      ownedBeautifierRuleIds: [],
    });

    try {
      await purgeProtectedPackPlaintext();
      expect(await db.mapBlobs.count()).toBe(0);
      const cleaned = await db.saveProfiles.get('save_map_purge');
      expect(cleaned?.worldFlags.mapMarkers).toEqual([
        { id: 'marker-1700000000000-123456', name: '玩家笔记', position: { nx: 0.4, ny: 0.5 } },
      ]);
    } finally {
      installRuntimePack(undefined, false);
    }
  });
});

// ========== Presets 批量口 ==========

function makePreset(overrides: Partial<ChatPreset> = {}): ChatPreset {
  return {
    id: `preset_${Math.floor(Math.random() * 1000000)}`,
    name: '测试预设',
    settings: { temp_openai: 0.7, prompts: [{ identifier: 'main', content: '正文' }] },
    createdAt: 1000,
    updatedAt: 2000,
    ...overrides,
  };
}

/** 只看本用例造的预设，绕开 initializeDatabase 播种的那一行默认预设 */
async function getTestPresets(): Promise<ChatPreset[]> {
  return (await getPresets()).filter((p) => p.id.startsWith('preset_'));
}

describe('Presets 批量落库/删除（savePresets / deletePresets）', () => {
  it('savePresets 应批量落库', async () => {
    const presets = [
      makePreset({ id: 'preset_a' }),
      makePreset({ id: 'preset_b' }),
      makePreset({ id: 'preset_c' }),
    ];
    await savePresets(presets);

    const stored = await getTestPresets();
    expect(stored.map((p) => p.id).sort()).toEqual(['preset_a', 'preset_b', 'preset_c']);
  });

  it('savePresets 空数组应早退（不碰 IDB）且不报错', async () => {
    const spy = vi.spyOn(getDatabase().presets, 'bulkPut');

    await expect(savePresets([])).resolves.toBeUndefined();

    expect(spy).not.toHaveBeenCalled();
    expect(await getTestPresets()).toHaveLength(0);
    spy.mockRestore();
  });

  it('savePresets 落库结果与输入深等，且不是同一个对象引用（Q-16 detach 纪律）', async () => {
    const input = makePreset({ id: 'preset_detach', name: '深等预设' });
    await savePresets([input]);

    const stored = (await getTestPresets())[0];
    expect(stored).toEqual(input);
    expect(stored).not.toBe(input);
    expect(stored.settings).not.toBe(input.settings);
  });

  it('savePresets 收下 Proxy 包裹的预设（Vue reactive 形态）而不 DataCloneError', async () => {
    // 🔴 装包链路上 preset 会经过 Vue 响应式（DataSection.vue 的 packPending 是 ref，
    //    存对象即深代理）—— savePreset 的 JSON 往返就是为这条真机 bug 加的（2026-08-07）。
    //    这条用例把 savePresets 也钉进同一条纪律：直接 bulkPut 一个 Proxy 会 DataCloneError。
    const raw = makePreset({ id: 'preset_proxy' });
    const proxied = new Proxy(raw, {}) as ChatPreset;

    await expect(savePresets([proxied])).resolves.toBeUndefined();
    expect((await getTestPresets()).map((p) => p.id)).toEqual(['preset_proxy']);
  });

  it('deletePresets 应批量删除，且只删点名的那些', async () => {
    await savePresets([
      makePreset({ id: 'preset_x' }),
      makePreset({ id: 'preset_y' }),
      makePreset({ id: 'preset_z' }),
    ]);

    await deletePresets(['preset_x', 'preset_z']);

    expect((await getTestPresets()).map((p) => p.id)).toEqual(['preset_y']);
  });

  it('deletePresets 空数组应早退（不碰 IDB）且不报错', async () => {
    await savePresets([makePreset({ id: 'preset_keep' })]);
    const spy = vi.spyOn(getDatabase().presets, 'bulkDelete');

    await expect(deletePresets([])).resolves.toBeUndefined();

    expect(spy).not.toHaveBeenCalled();
    expect((await getTestPresets()).map((p) => p.id)).toEqual(['preset_keep']);
    spy.mockRestore();
  });
});

// ========== PlotEvents CRUD ==========

describe('PlotEvents CRUD', () => {
  it('savePlotEvent 应保存事件', async () => {
    const e = makePlotEvent();
    const id = await savePlotEvent(e);
    expect(id).toBe(e.id);

    const all = await getPlotEvents('save_test');
    expect(all).toHaveLength(1);
  });

  it('savePlotEvents 应批量保存', async () => {
    const events = [
      makePlotEvent({ id: 'e1' }),
      makePlotEvent({ id: 'e2' }),
      makePlotEvent({ id: 'e3' }),
    ];
    await savePlotEvents(events);
    const all = await getPlotEvents('save_test');
    expect(all).toHaveLength(3);
  });

  it('getActivePlotEvents 只返回 active 状态', async () => {
    await savePlotEvent(makePlotEvent({ id: 'e1', status: 'active' }));
    await savePlotEvent(makePlotEvent({ id: 'e2', status: 'pending' }));
    await savePlotEvent(makePlotEvent({ id: 'e3', status: 'completed' }));

    const active = await getActivePlotEvents('save_test');
    expect(active).toHaveLength(1);
    expect(active[0].id).toBe('e1');
  });

  it('savePlotEvent 应自动更新 updatedAt', async () => {
    const e = makePlotEvent();
    const oldUpdatedAt = e.updatedAt;
    await new Promise((r) => setTimeout(r, 10));
    await savePlotEvent(e);
    const all = await getPlotEvents('save_test');
    expect(all[0].updatedAt).toBeGreaterThan(oldUpdatedAt);
  });

  it('deletePlotEvent 应删除事件', async () => {
    const e = makePlotEvent({ id: 'to_delete' });
    await savePlotEvent(e);
    await deletePlotEvent('to_delete');
    const all = await getPlotEvents('save_test');
    expect(all).toHaveLength(0);
  });

  it('应正确存储 childrenIds 扁平引用', async () => {
    const parent = makePlotEvent({ id: 'parent', childrenIds: ['child1', 'child2'] });
    await savePlotEvent(parent);
    const all = await getPlotEvents('save_test');
    expect(all[0].childrenIds).toEqual(['child1', 'child2']);
  });
});

// ========== Characters CRUD ==========

describe('Characters CRUD', () => {
  it('saveCharacter 应保存角色', async () => {
    const c = makeCharacter();
    const id = await saveCharacter(c);
    expect(id).toBe(c.id);
  });

  it('getCharacter 应按 id 获取', async () => {
    const c = makeCharacter({ id: 'char_001', name: 'Alice' });
    await saveCharacter(c);
    const found = await getCharacter('char_001');
    expect(found).toBeDefined();
    expect(found!.name).toBe('Alice');
  });

  it('saveCharacters 应批量保存', async () => {
    const chars = [makeCharacter({ id: 'c1' }), makeCharacter({ id: 'c2' })];
    await saveCharacters(chars);
    expect(await getCharacter('c1')).toBeDefined();
    expect(await getCharacter('c2')).toBeDefined();
  });

  it('deleteCharacter 应删除角色', async () => {
    const c = makeCharacter({ id: 'to_delete' });
    await saveCharacter(c);
    await deleteCharacter('to_delete');
    expect(await getCharacter('to_delete')).toBeUndefined();
  });
});

// ========== Snapshots CRUD ==========

describe('Snapshots CRUD', () => {
  it('saveSnapshot 应保存快照', async () => {
    const s = makeSnapshot();
    const id = await saveSnapshot(s);
    expect(id).toBe(s.id);
  });

  it('getSnapshots 应按 createdAt 升序排序', async () => {
    await saveSnapshot(makeSnapshot({ id: 's1', createdAt: 2000 }));
    await saveSnapshot(makeSnapshot({ id: 's0', createdAt: 1000 }));
    await saveSnapshot(makeSnapshot({ id: 's2', createdAt: 3000 }));

    const all = await getSnapshots('save_test');
    expect(all.map((s) => s.id)).toEqual(['s0', 's1', 's2']);
  });

  it('getLatestSnapshot 应返回 createdAt 最大的快照', async () => {
    await saveSnapshot(makeSnapshot({ id: 's0', createdAt: 1000 }));
    await saveSnapshot(makeSnapshot({ id: 's5', createdAt: 5000 }));

    const latest = await getLatestSnapshot('save_test');
    expect(latest).toBeDefined();
    expect(latest!.id).toBe('s5');
  });

  it('getLatestSnapshot 无快照时返回 undefined', async () => {
    const latest = await getLatestSnapshot('save_empty');
    expect(latest).toBeUndefined();
  });

  it('🆕 getLatestTurnSnapshotMeta 只认 reason=turn 的最近一张（忽略 pre-combat）', async () => {
    await saveSnapshot(makeSnapshot({ id: 't1', reason: 'turn', turn: 1, createdAt: 1000 }));
    await saveSnapshot(makeSnapshot({ id: 't2', reason: 'turn', turn: 2, createdAt: 2000 }));
    await saveSnapshot(makeSnapshot({ id: 'pc', reason: 'pre-combat', turn: 3, createdAt: 3000 }));

    const latest = await getLatestTurnSnapshotMeta('save_test');
    expect(latest?.id).toBe('t2');
  });

  it('🆕 getLatestTurnSnapshotMeta 无 turn 快照时返回 undefined', async () => {
    await saveSnapshot(makeSnapshot({ id: 'pc', reason: 'pre-combat', createdAt: 1000 }));
    expect(await getLatestTurnSnapshotMeta('save_turn_empty')).toBeUndefined();
  });

  it('trimSnapshots 应按 createdAt 删除超出上限的旧快照（保留最新 N 个）', async () => {
    for (let i = 0; i < 10; i++) {
      await saveSnapshot(makeSnapshot({ id: `s${i}`, createdAt: 1000 + i }));
    }

    await trimSnapshots('save_test', 5);
    const remaining = await getSnapshots('save_test');
    expect(remaining).toHaveLength(5);
    // 应保留 createdAt 最新的 5 个 (s5-s9)
    expect(remaining.map((s) => s.id).sort()).toEqual(['s5', 's6', 's7', 's8', 's9']);
  });

  it('trimSnapshots 数量不超上限时不过删除', async () => {
    for (let i = 0; i < 3; i++) {
      await saveSnapshot(makeSnapshot({ id: `s${i}`, createdAt: 1000 + i }));
    }
    await trimSnapshots('save_test', 10);
    expect(await getSnapshots('save_test')).toHaveLength(3);
  });

  it('🆕 trimSnapshots(tiered) 阶梯淘汰：最近5全留 + 旧层稀疏化（40回合→11档）', async () => {
    // turn 1..40 各打一张 turn 快照
    for (let t = 1; t <= 40; t++) {
      await saveSnapshot(makeSnapshot({ id: `turn-${t}`, turn: t, createdAt: 1000 + t }));
    }
    await trimSnapshots('save_test', 30, 'tiered');
    const remaining = (await getSnapshots('save_test')).map((s) => s.turn).sort((a, b) => a - b);
    // tier0(36-40 全留) + tier1 每4(32,28,24,20,16) + tier2 每8(8)
    expect(remaining).toEqual([8, 16, 20, 24, 28, 32, 36, 37, 38, 39, 40]);
  });

  it('deleteSnapshotsAfter 删除 createdAt > cutoff 的快照（恢复点之后的分支清理）', async () => {
    // 恢复点 = 快照 s1（createdAt=2000），之后有 s2/s3
    await saveSnapshot(makeSnapshot({ id: 's0', createdAt: 1000 }));
    await saveSnapshot(makeSnapshot({ id: 's1', createdAt: 2000 }));
    await saveSnapshot(makeSnapshot({ id: 's2', createdAt: 3000 }));
    await saveSnapshot(makeSnapshot({ id: 's3', createdAt: 4000 }));

    // 恢复到 s1 → 清理 createdAt > 2000 的快照
    await deleteSnapshotsAfter('save_test', 2000);

    const remaining = (await getSnapshots('save_test')).map((s) => s.id).sort();
    expect(remaining).toEqual(['s0', 's1']);
  });

  it('deleteSnapshotsAfter 不影响其他存档', async () => {
    await saveSnapshot(makeSnapshot({ id: 'mine-old', saveId: 'save_test', createdAt: 1000 }));
    await saveSnapshot(makeSnapshot({ id: 'mine-new', saveId: 'save_test', createdAt: 3000 }));
    await saveSnapshot(makeSnapshot({ id: 'other-new', saveId: 'save_other', createdAt: 3000 }));

    await deleteSnapshotsAfter('save_test', 1500);

    const mine = (await getSnapshots('save_test')).map((s) => s.id).sort();
    expect(mine).toEqual(['mine-old']);
    const other = (await getSnapshots('save_other')).map((s) => s.id).sort();
    expect(other).toEqual(['other-new']);
  });

  it('🆕 trimSnapshots(tiered) 铁律：最近5个 turn 档永不淘汰（即使上限<5）', async () => {
    for (let t = 1; t <= 10; t++) {
      await saveSnapshot(makeSnapshot({ id: `turn-${t}`, turn: t, createdAt: 1000 + t }));
    }
    // maxCount=3，但最近5(turn 6-10)必须全保留
    await trimSnapshots('save_test', 3, 'tiered');
    const remaining = (await getSnapshots('save_test')).map((s) => s.turn).sort((a, b) => a - b);
    expect(remaining).toEqual([6, 7, 8, 9, 10]);
  });

  it('🆕 trimSnapshots(tiered) 非 turn 档(manual/pre-combat)受保护永不淘汰', async () => {
    await saveSnapshot(makeSnapshot({ id: 'manual-1', turn: 5, reason: 'manual', createdAt: 500 }));
    await saveSnapshot(
      makeSnapshot({ id: 'combat-1', turn: 7, reason: 'pre-combat', createdAt: 700 }),
    );
    for (let t = 1; t <= 40; t++) {
      await saveSnapshot(makeSnapshot({ id: `turn-${t}`, turn: t, createdAt: 1000 + t }));
    }
    await trimSnapshots('save_test', 30, 'tiered');
    const remaining = await getSnapshots('save_test');
    expect(remaining.find((s) => s.id === 'manual-1')).toBeDefined();
    expect(remaining.find((s) => s.id === 'combat-1')).toBeDefined();
  });

  it('🆕 trimSnapshots(dense) 向后兼容：保留最新 N 个（FIFO）', async () => {
    for (let t = 1; t <= 10; t++) {
      await saveSnapshot(makeSnapshot({ id: `turn-${t}`, turn: t, createdAt: 1000 + t }));
    }
    await trimSnapshots('save_test', 5, 'dense');
    const remaining = (await getSnapshots('save_test')).map((s) => s.turn).sort((a, b) => a - b);
    expect(remaining).toEqual([6, 7, 8, 9, 10]);
  });

  it('快照 characters/saveProfile 整份落库可读回（M5 §11.2）', async () => {
    const hero = createDefaultCharacterState({
      id: 'h1',
      name: '主角',
      saveId: 'save_test',
      hp: 77,
    });
    const profile = createDefaultSaveProfile('save_test');
    profile.fp = 9;
    profile.variables = { sys: { 进度: '第二章' } };
    await saveSnapshot(makeSnapshot({ id: 'snap_full', characters: [hero], saveProfile: profile }));

    const loaded = await getSnapshot('snap_full');
    expect(loaded).toBeDefined();
    expect(loaded!.characters[0].hp).toBe(77);
    expect(loaded!.saveProfile.fp).toBe(9);
    expect(loaded!.saveProfile.variables).toEqual({ sys: { 进度: '第二章' } });
  });
});

// ========== Snapshots 元数据 / 载荷分表 (v22) ==========

/**
 * 载荷表的**读**入口全部挂上间谍。
 *
 * 拆表的全部收益就在「列表与淘汰不去碰整档历史」这一句上，而它没有任何自然症状 ——
 * 哪天有人在 trim 里顺手 join 一下载荷，测试照样全绿、只是每回合又慢回去了。
 * 所以这条得用间谍钉住，而不是靠注释。删除类方法（bulkDelete/delete）刻意不挂：
 * 淘汰**本来就要**删载荷行。
 */
function spyPayloadReads() {
  const t = getDatabase().snapshotPayloads;
  return [
    vi.spyOn(t, 'get'),
    vi.spyOn(t, 'bulkGet'),
    vi.spyOn(t, 'toArray'),
    vi.spyOn(t, 'toCollection'),
    vi.spyOn(t, 'where'),
    vi.spyOn(t, 'each'),
  ];
}

function expectNoPayloadReads(spies: ReturnType<typeof spyPayloadReads>): void {
  for (const s of spies) {
    expect(s, `载荷表读方法被调用了：${s.getMockName()}`).not.toHaveBeenCalled();
    s.mockRestore();
  }
}

describe('Snapshots 分表 (v22)', () => {
  it('saveSnapshot 拆成两行：元数据剥干净，载荷单独一行且 id 同值', async () => {
    const hero = createDefaultCharacterState({
      id: 'h1',
      name: '主角',
      saveId: 'save_test',
      type: 'player',
      hp: 42,
      maxHp: 90,
    });
    await saveSnapshot(makeSnapshot({ id: 'split_1', characters: [hero], messages: [] }));

    const db = getDatabase();
    const meta = (await db.snapshots.get('split_1')) as unknown as Record<string, unknown>;
    expect(meta).toBeDefined();
    expect(meta.characters).toBeUndefined();
    expect(meta.saveProfile).toBeUndefined();
    expect(meta.messages).toBeUndefined();
    expect(meta.plotEvents).toBeUndefined();

    const payload = await db.snapshotPayloads.get('split_1');
    expect(payload).toBeDefined();
    expect(payload!.saveId).toBe('save_test');
    expect(payload!.characters[0].hp).toBe(42);
  });

  it('落库顺带记下展示缩略（列表不必为了两行字去读整档载荷）', async () => {
    const hero = createDefaultCharacterState({
      id: 'h1',
      name: '莱恩',
      saveId: 'save_test',
      type: 'player',
      hp: 42,
      maxHp: 90,
    });
    await saveSnapshot(makeSnapshot({ id: 'prev_1', characters: [hero] }));

    const listed = await getSnapshots('save_test');
    expect(listed[0].preview?.playerName).toBe('莱恩');
    expect(listed[0].preview?.hp).toBe(42);
    expect(listed[0].preview?.maxHp).toBe(90);
    expect(listed[0].preview?.gameTime).toBeDefined();
  });

  it('🔴 getSnapshots 列表**一次都不读**载荷表', async () => {
    for (let i = 0; i < 5; i++) {
      await saveSnapshot(makeSnapshot({ id: `list_${i}`, createdAt: 1000 + i }));
    }
    const spies = spyPayloadReads();
    const listed = await getSnapshots('save_test');
    expect(listed).toHaveLength(5);
    expectNoPayloadReads(spies);
  });

  it('🔴 trimSnapshots 选行**一次都不读**载荷表（拆表要治的就是这里）', async () => {
    for (let t = 1; t <= 12; t++) {
      await saveSnapshot(makeSnapshot({ id: `trim_${t}`, turn: t, createdAt: 1000 + t }));
    }
    const spies = spyPayloadReads();
    await trimSnapshots('save_test', 5, 'tiered');
    expectNoPayloadReads(spies);
  });

  it('淘汰/删除必须连载荷行一起走（否则留下一堆看不见的孤儿）', async () => {
    const db = getDatabase();
    for (let i = 0; i < 8; i++) {
      await saveSnapshot(makeSnapshot({ id: `orph_${i}`, createdAt: 1000 + i }));
    }
    expect(await db.snapshotPayloads.count()).toBe(8);

    await trimSnapshots('save_test', 5, 'dense');
    const remainingIds = (await getSnapshots('save_test')).map((s) => s.id).sort();
    const payloadIds = (await db.snapshotPayloads.toArray()).map((p) => p.id).sort();
    expect(payloadIds).toEqual(remainingIds);

    await deleteSnapshotsAfter('save_test', 1006);
    const afterIds = (await getSnapshots('save_test')).map((s) => s.id).sort();
    expect((await db.snapshotPayloads.toArray()).map((p) => p.id).sort()).toEqual(afterIds);
  });

  it('🔴 载荷行缺失（半条快照）→ getSnapshot 明确抛错，绝不返回空壳', async () => {
    await saveSnapshot(makeSnapshot({ id: 'half_1' }));
    await getDatabase().snapshotPayloads.delete('half_1');

    await expect(getSnapshot('half_1')).rejects.toThrow('快照数据缺失');
    // 不存在的 id 仍是 undefined，不是抛错
    expect(await getSnapshot('从来没有过的id')).toBeUndefined();
  });

  it('deleteSaveSlot 级联删载荷行', async () => {
    const db = getDatabase();
    await saveSaveSlot(makeSaveSlot({ id: 'save_cascade', slot: 4 }));
    await saveSnapshot(makeSnapshot({ id: 'casc_1', saveId: 'save_cascade' }));
    await saveSnapshot(makeSnapshot({ id: 'keep_1', saveId: 'save_other' }));

    await deleteSaveSlot('save_cascade');

    expect(await db.snapshotPayloads.where('saveId').equals('save_cascade').count()).toBe(0);
    expect(await db.snapshotPayloads.get('keep_1')).toBeDefined();
  });
});

// ========== SaveSlots CRUD ==========

describe('SaveSlots CRUD', () => {
  it('saveSaveSlot 应保存存档', async () => {
    const s = makeSaveSlot();
    const id = await saveSaveSlot(s);
    expect(id).toBe(s.id);
  });

  it('getSaves 应按更新时间倒序排列（越新越靠前）', async () => {
    // saveSaveSlot 内部会设置 updatedAt = Date.now()
    await saveSaveSlot(makeSaveSlot({ id: 'save_1', slot: 1 }));
    await new Promise((r) => setTimeout(r, 2)); // 确保不同毫秒
    await saveSaveSlot(makeSaveSlot({ id: 'save_0', slot: 0 }));
    await new Promise((r) => setTimeout(r, 2));
    await saveSaveSlot(makeSaveSlot({ id: 'save_2', slot: 2 }));

    const all = await getSaves();
    // 倒序：最后创建的 save_2(slot=2) → save_0(slot=0) → save_1(slot=1)
    expect(all.map((s) => s.slot)).toEqual([2, 0, 1]);
  });

  it('getSaveBySlot 应按槽号查找', async () => {
    await saveSaveSlot(makeSaveSlot({ id: 'save_5', slot: 5 }));
    const found = await getSaveBySlot(5);
    expect(found).toBeDefined();
    expect(found!.slot).toBe(5);
  });

  it('getSave 应按 id 查找', async () => {
    await saveSaveSlot(makeSaveSlot({ id: 'my_save' }));
    expect(await getSave('my_save')).toBeDefined();
    expect(await getSave('nonexistent')).toBeUndefined();
  });

  it('saveSaveSlot 应自动更新 updatedAt', async () => {
    const s = makeSaveSlot();
    const oldTime = s.updatedAt;
    await new Promise((r) => setTimeout(r, 10));
    await saveSaveSlot(s);
    const saved = await getSave(s.id);
    expect(saved!.updatedAt).toBeGreaterThan(oldTime);
  });

  it('deleteSaveSlot 应级联删除关联数据', async () => {
    const saveId = 'save_to_delete';
    // Create save + related data
    await saveSaveSlot(makeSaveSlot({ id: saveId, slot: 3 }));
    await saveMemory(makeMemory({ id: 'mem_x', saveId }));
    await savePlotEvent(makePlotEvent({ id: 'plot_x', saveId }));
    await saveSnapshot(makeSnapshot({ id: 'snap_x', saveId }));

    await deleteSaveSlot(saveId);

    expect(await getSave(saveId)).toBeUndefined();
    expect(await getMemories(saveId)).toHaveLength(0);
    expect(await getPlotEvents(saveId)).toHaveLength(0);
    expect(await getSnapshots(saveId)).toHaveLength(0);
  });

  it('deleteSaveSlot 级联删除该存档的 characters（修 #9 删档残留）', async () => {
    await saveSaveSlot(makeSaveSlot({ id: 'save_del' }));
    await saveCharacter(
      createDefaultCharacterState({ id: 'cd1', name: '将删', saveId: 'save_del' }),
    );
    await saveCharacter(
      createDefaultCharacterState({ id: 'cd2', name: '留下', saveId: 'save_other' }),
    );
    await deleteSaveSlot('save_del');
    const all = await getCharacters();
    expect(all.map((c) => c.id)).not.toContain('cd1');
    expect(all.map((c) => c.id)).toContain('cd2');
  });
});

// ========== deleteSaveSlot 事务化 (M6 Task 4, M1 终审 Minor 遗留) ==========

describe('deleteSaveSlot 事务化 (M6 Task 4)', () => {
  const TARGET = 'save_tx_target';
  const OTHER = 'save_tx_other';

  function makeOutlineFor(saveId: string): PlotOutline {
    return {
      id: `outline_${saveId}`,
      saveId,
      mode: 'main',
      title: '测试大纲',
      summary: '摘要',
      content: '测试大纲内容',
      chapters: [],
      confirmed: true,
      version: 1,
      timeRange: { start: '001-01-01', end: '001-02-01' },
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
  }

  function makeMessageFor(saveId: string): ChatMessage {
    return {
      id: `msg_${saveId}`,
      role: 'assistant',
      content: '一段测试正文',
      timestamp: Date.now(),
      saveId,
      turn: 1,
    };
  }

  /** 给一个存档在全部 9 张关联表各播 1 条数据（v22 起快照占两张：元数据 + 载荷） */
  async function seedSave(saveId: string, slot: number): Promise<void> {
    await saveSaveSlot(makeSaveSlot({ id: saveId, slot }));
    await saveMemory(makeMemory({ id: `mem_${saveId}`, saveId }));
    await savePlotEvent(makePlotEvent({ id: `plot_${saveId}`, saveId }));
    await savePlotOutline(makeOutlineFor(saveId));
    await saveSnapshot(makeSnapshot({ id: `snap_${saveId}`, saveId }));
    await saveMessage(makeMessageFor(saveId));
    await saveCharacter(
      createDefaultCharacterState({ id: `char_${saveId}`, name: `角色_${saveId}`, saveId }),
    );
    await saveSaveProfile(createDefaultSaveProfile(saveId));
  }

  /** 该存档在 9 张表中的记录数（表名 → 条数） */
  async function countAll(saveId: string): Promise<Record<string, number>> {
    const db = getDatabase();
    return {
      saves: (await db.saves.get(saveId)) ? 1 : 0,
      memories: await db.memories.where('saveId').equals(saveId).count(),
      plotEvents: await db.plotEvents.where('saveId').equals(saveId).count(),
      plotOutlines: await db.plotOutlines.where('saveId').equals(saveId).count(),
      snapshots: await db.snapshots.where('saveId').equals(saveId).count(),
      snapshotPayloads: await db.snapshotPayloads.where('saveId').equals(saveId).count(),
      messages: await db.messages.where('saveId').equals(saveId).count(),
      characters: await db.characters.where('saveId').equals(saveId).count(),
      saveProfiles: (await db.saveProfiles.get(saveId)) ? 1 : 0,
    };
  }

  it('9 表全清 + 其他存档数据不受影响', async () => {
    await seedSave(TARGET, 7);
    await seedSave(OTHER, 8);

    await deleteSaveSlot(TARGET);

    const targetCounts = await countAll(TARGET);
    for (const [table, count] of Object.entries(targetCounts)) {
      expect(count, `目标存档 ${table} 表应清空`).toBe(0);
    }
    const otherCounts = await countAll(OTHER);
    for (const [table, count] of Object.entries(otherCounts)) {
      expect(count, `其他存档 ${table} 表不应被误删`).toBe(1);
    }
  });

  it('事务原子性：末步 saves 删除失败 → 前置 7 表删除整体回滚（不留半删存档）', async () => {
    await seedSave(TARGET, 9);
    const db = getDatabase();

    // own property 遮蔽原型方法，让最后一步 saves.delete 抛错
    (db.saves as any).delete = () => {
      throw new Error('模拟 saves 表删除失败');
    };
    try {
      await expect(deleteSaveSlot(TARGET)).rejects.toThrow();
    } finally {
      delete (db.saves as any).delete;
    }

    // Dexie 事务回滚：8 张表数据全部保留
    const counts = await countAll(TARGET);
    for (const [table, count] of Object.entries(counts)) {
      expect(count, `${table} 表应随事务回滚保留`).toBe(1);
    }
  });
});

// ========== API Endpoints CRUD ==========

describe('API Endpoints CRUD', () => {
  it('saveApiEndpoint 应保存端点', async () => {
    const ep = makeApiEndpoint();
    const id = await saveApiEndpoint(ep);
    expect(id).toBe(ep.id);
  });

  it('getApiEndpoints 应返回所有端点', async () => {
    await saveApiEndpoint(makeApiEndpoint({ id: 'ep1', name: 'DeepSeek主号' }));
    await saveApiEndpoint(makeApiEndpoint({ id: 'ep2', name: 'Kimi备用' }));

    const all = await getApiEndpoints();
    expect(all).toHaveLength(2);
  });

  it('deleteApiEndpoint 应删除端点', async () => {
    await saveApiEndpoint(makeApiEndpoint({ id: 'ep_del' }));
    await deleteApiEndpoint('ep_del');
    expect(await getApiEndpoints()).toHaveLength(0);
  });
});

// ========== Full Backup ==========

describe('exportAllData / importAllData', () => {
  it('exportAllData 应包含可迁移数据，并排除设备本地设置、API 端点与明文密钥', async () => {
    await saveMemory(makeMemory({ id: 'exp_mem' }));
    await savePlotEvent(makePlotEvent({ id: 'exp_plot' }));
    await saveApiEndpoint(makeApiEndpoint({ id: 'exp_api', apiKey: 'sk-endpoint-export-secret' }));
    await saveSettings({
      ...DEFAULT_SETTINGS,
      api: {
        ...DEFAULT_SETTINGS.api,
        apiKey: 'sk-legacy-primary-export-secret',
        secondary: {
          enabled: true,
          baseUrl: 'https://legacy-secondary.example.test',
          apiKey: 'sk-legacy-secondary-export-secret',
          model: 'legacy-secondary-model',
        },
      },
      apiEndpoints: [
        makeApiEndpoint({
          id: 'legacy-settings-api',
          apiKey: 'sk-legacy-nested-export-secret',
        }),
      ],
    });
    await saveApiRpmPolicies([{ credentialId: 'credential_a', rpmLimit: 12, updatedAt: 1 }]);

    const backup = await exportAllData();
    // 🔴 跟随 DB_VERSION，而 DB_VERSION 必须等于最后一个 `this.version(n)` ——
    // 这条断言曾经写着 17 而 schema 已经到 19（v18 删地点预设行 / v19 角色外貌会话副本），
    // 于是它把漂移**固定**下来而不是拦下来。升版时 database.ts 与这里一起改。
    // v20：内容-引擎分离波 1 / D18 —— contentPacks 表（安装持久化，不进 FullBackup）。
    // v21：地图字节本地缓存 mapBlobs（2026-08-07，D23 补强；字节同不进备份）。
    // v22：快照拆表（snapshots 只留元数据 + snapshotPayloads 存整档载荷，两者都进备份）。
    // v23：API 凭据级 RPM 策略表。
    // v24：debugTurns（v24 后新增）；v25：imageApiConnections；v26：promptSessions（均不进 FullBackup）。
    // v27：storyTurnSummaries（Story 上下文 v2 每回合摘要，随存档进 FullBackup）。
    // v28：storyArchives（Story 上下文 v2 阶段归档，同样随存档进 FullBackup）。
    // v29：storyArchiveRetries（归档/摘要草稿重试，同样随存档进 FullBackup）。
    // v30：combatSandboxes（战斗沙盒在办战斗；rebuildable 缓存，**不进** FullBackup）。
    // v34：engineLogs（引擎日志；**不进** FullBackup）。
    // v35：createCustomItems（自制开局条目全局库；进 FullBackup）。
    // v36：plugins / pluginFiles（**不进** FullBackup）+ pluginKv（进 FullBackup）。
    // v37：playtestEvents / playtestReports（实机测试设备本地数据；**不进** FullBackup）。
    // v38：背景素材元数据和字节由素材 ZIP 恢复。
    expect(backup.version).toBe(38);
    expect(Array.isArray(backup.createCustomItems)).toBe(true);
    expect('engineLogs' in backup).toBe(false);
    expect(Array.isArray(backup.pluginKv)).toBe(true);
    expect('plugins' in backup).toBe(false);
    expect('pluginFiles' in backup).toBe(false);
    expect('playtestEvents' in backup).toBe(false);
    expect('playtestReports' in backup).toBe(false);
    expect(Array.isArray(backup.storyTurnSummaries)).toBe(true);
    expect(Array.isArray(backup.storyArchives)).toBe(true);
    expect(Array.isArray(backup.storyArchiveRetries)).toBe(true);
    // 🔴 战斗沙盒是 rebuildable 缓存：它必须在备份里**缺席**，与上面三张 story 表相反。
    expect('combatSandboxes' in backup).toBe(false);
    expect(Array.isArray(backup.lorebooks)).toBe(true);
    expect(Array.isArray(backup.presets)).toBe(true);
    // SEC-01：settings 死表与 apiEndpoints 都可能含明文 Key，只留在本机，不进普通备份。
    expect('settings' in backup).toBe(false);
    expect(Array.isArray(backup.memories)).toBe(true);
    expect(Array.isArray(backup.plotEvents)).toBe(true);
    expect(Array.isArray(backup.characters)).toBe(true);
    expect(Array.isArray(backup.snapshots)).toBe(true);
    // v22 —— 元数据与载荷同进同出（少了载荷，恢复出来的快照全是坏的）
    expect(Array.isArray(backup.snapshotPayloads)).toBe(true);
    expect(Array.isArray(backup.saves)).toBe(true);
    expect('apiEndpoints' in backup).toBe(false);
    expect(backup.apiRateLimitPolicies).toEqual([
      { credentialId: 'credential_a', rpmLimit: 12, updatedAt: 1 },
    ]);
    expect(Array.isArray(backup.createPresets)).toBe(true);
    expect(Array.isArray(backup.messages)).toBe(true);
    expect(Array.isArray(backup.worldBooks)).toBe(true);
    expect(Array.isArray(backup.workshopProjects)).toBe(true);
    expect(Array.isArray(backup.regexStorage)).toBe(true);
    // v17 —— 元数据进备份，字节（sceneImageBlobs）刻意不进（设计 §7.3）
    expect(Array.isArray(backup.sceneImages)).toBe(true);
    expect(Array.isArray(backup.imagePresets)).toBe(true);
    expect('sceneImageBlobs' in backup).toBe(false);
    // v19 —— 角色外貌会话副本与 sceneImages 同为「每存档」数据，必须同进同出
    expect(Array.isArray(backup.characterAppearances)).toBe(true);
    // v20 —— contentPacks 刻意不进 FullBackup（D18 / §5.7）：payload 进备份 = 每份日常备份
    // 都成了可自由转发的完整内容包 + 体积翻倍。备份/恢复一致性由 reconcilePackState() 解决。
    expect('contentPacks' in backup).toBe(false);

    const serialized = JSON.stringify(backup);
    for (const secret of [
      'sk-endpoint-export-secret',
      'sk-legacy-primary-export-secret',
      'sk-legacy-secondary-export-secret',
      'sk-legacy-nested-export-secret',
    ]) {
      expect(serialized).not.toContain(secret);
    }
  });

  /**
   * 🔴 会话外貌漏出备份时**不会有任何报错** —— 存档的其余部分完好，只是每个角色的
   * 本档变化静默退回基线，症状看起来像「AI 忘了她换过装」。所以这条走完整往返。
   */
  it('exportAllData/importAllData 应往返角色外貌会话副本（v19/D56）', async () => {
    const db = getDatabase();
    await saveCharacterAppearance({
      key: characterAppearanceKey('save_test', '艾莉丝'),
      saveId: 'save_test',
      name: '艾莉丝',
      patch: { outfit: 'dark travel cloak', condition: 'soaked' },
      updatedAt: 1_700_000_000_000,
    });

    const backup = await exportAllData();
    expect(backup.characterAppearances).toHaveLength(1);

    // 清空这张表，模拟「换一台设备后导入」
    await db.characterAppearances.clear();
    expect(await getCharacterAppearances('save_test')).toHaveLength(0);

    await importAllData(backup);

    const restored = await getCharacterAppearances('save_test');
    expect(restored).toHaveLength(1);
    expect(restored[0].name).toBe('艾莉丝');
    expect(restored[0].patch).toEqual({ outfit: 'dark travel cloak', condition: 'soaked' });
  });

  /** 三态语义：pre-v19 的旧备份对这张表**无话可说**，就不该有权删它 */
  it('导入缺 characterAppearances 字段的旧备份应保留现有会话外貌', async () => {
    await saveCharacterAppearance({
      key: characterAppearanceKey('save_test', '苏婉'),
      saveId: 'save_test',
      name: '苏婉',
      patch: { hairStyle: 'short hair' },
      updatedAt: 1_700_000_000_000,
    });

    const backup = await exportAllData();
    delete (backup as Partial<FullBackup>).characterAppearances;

    await importAllData(backup as FullBackup);

    const kept = await getCharacterAppearances('save_test');
    expect(kept).toHaveLength(1);
    expect(kept[0].patch).toEqual({ hairStyle: 'short hair' });
  });

  it('importAllData 应还原可迁移数据', async () => {
    await saveMemory(makeMemory({ id: 'seed_mem' }));

    const backup = await exportAllData();

    // Clear and re-import
    await clearAllData();
    await initializeDatabase();
    await importAllData(backup);

    const mems = await getMemories('save_test');
    expect(mems).toHaveLength(1);
    expect(mems[0].id).toBe('seed_mem');
  });

  async function seedDeviceLocalApiState() {
    await saveSettings({
      ...DEFAULT_SETTINGS,
      api: {
        ...DEFAULT_SETTINGS.api,
        apiKey: 'sk-local-settings-primary',
        secondary: {
          enabled: true,
          baseUrl: 'https://local-secondary.example.test',
          apiKey: 'sk-local-settings-secondary',
          model: 'local-secondary-model',
        },
      },
      apiEndpoints: [
        makeApiEndpoint({ id: 'local-settings-endpoint', apiKey: 'sk-local-settings-nested' }),
      ],
    });
    await saveApiEndpoint(
      makeApiEndpoint({ id: 'local-endpoint-primary', apiKey: 'sk-local-endpoint-primary' }),
    );
    await saveApiEndpoint(
      makeApiEndpoint({ id: 'local-endpoint-backup', apiKey: 'sk-local-endpoint-backup' }),
    );

    return {
      settings: await getSettings(),
      endpoints: (await getApiEndpoints()).sort((a, b) => a.id.localeCompare(b.id)),
    };
  }

  it('导入含明文凭据的旧备份应忽略旧 settings/apiEndpoints，保留本机凭据', async () => {
    const before = await seedDeviceLocalApiState();
    const legacyBackup = await exportAllData();
    legacyBackup.settings = [
      {
        ...DEFAULT_SETTINGS,
        api: {
          ...DEFAULT_SETTINGS.api,
          apiKey: 'sk-imported-settings-primary',
          secondary: {
            enabled: true,
            baseUrl: 'https://imported-secondary.example.test',
            apiKey: 'sk-imported-settings-secondary',
            model: 'imported-secondary-model',
          },
        },
        apiEndpoints: [
          makeApiEndpoint({
            id: 'imported-settings-endpoint',
            apiKey: 'sk-imported-settings-nested',
          }),
        ],
      },
    ];
    legacyBackup.apiEndpoints = [
      makeApiEndpoint({ id: 'imported-endpoint', apiKey: 'sk-imported-endpoint' }),
    ];

    await importAllData(legacyBackup);

    expect(await getSettings()).toEqual(before.settings);
    expect((await getApiEndpoints()).sort((a, b) => a.id.localeCompare(b.id))).toEqual(
      before.endpoints,
    );
  });

  it('导入 settings/apiEndpoints 为空数组的旧备份也不得清空本机凭据', async () => {
    const before = await seedDeviceLocalApiState();
    const legacyBackup = await exportAllData();
    legacyBackup.settings = [];
    legacyBackup.apiEndpoints = [];

    await importAllData(legacyBackup);

    expect(await getSettings()).toEqual(before.settings);
    expect((await getApiEndpoints()).sort((a, b) => a.id.localeCompare(b.id))).toEqual(
      before.endpoints,
    );
  });

  /**
   * 🔴 向后兼容是硬要求：用户手里那些 v21 及以前导出的备份文件必须永远导得进来。
   *    那时快照行整份内嵌 characters/saveProfile/plotEvents/messages，且没有
   *    `snapshotPayloads` 字段 —— 导入侧必须就地拆开，而不是把胖行原样塞进元数据表
   *    （那样列表与淘汰会重新开始读整档历史，且拆表白做）。
   */
  it('v22 向后兼容：旧备份（快照整份内嵌、无 snapshotPayloads 字段）导入时就地拆表', async () => {
    const hero = createDefaultCharacterState({
      id: 'legacy_hero',
      name: '旧档主角',
      saveId: 'save_legacy_snap',
      type: 'player',
      hp: 33,
      maxHp: 70,
    });
    const backup = await exportAllData();
    // 造 v21 形状：整份内嵌塞回 snapshots，删掉 v22 才有的字段
    (backup as unknown as Record<string, unknown>).snapshots = [
      {
        id: 'legacy_snap',
        saveId: 'save_legacy_snap',
        createdAt: 1_700_000_000_000,
        reason: 'turn',
        turn: 4,
        characters: [hero],
        saveProfile: createDefaultSaveProfile('save_legacy_snap'),
        plotEvents: [],
        messages: [
          {
            id: 'legacy_msg',
            saveId: 'save_legacy_snap',
            turn: 4,
            role: 'assistant',
            content: '旧备份里的正文',
            timestamp: 1_700_000_000_000,
          },
        ],
      },
    ];
    delete (backup as unknown as Record<string, unknown>).snapshotPayloads;
    backup.version = 21;

    await importAllData(backup as FullBackup);

    const db = getDatabase();
    const metas = await getSnapshots('save_legacy_snap');
    expect(metas).toHaveLength(1);
    const rawMeta = metas[0] as unknown as Record<string, unknown>;
    expect(rawMeta.characters).toBeUndefined();
    expect(rawMeta.messages).toBeUndefined();
    // 缩略从载荷回填 —— 旧备份没有 preview 字段，面板那一行不该因为导入就消失
    expect(metas[0].preview?.playerName).toBe('旧档主角');
    expect(metas[0].preview?.hp).toBe(33);

    const payload = await db.snapshotPayloads.get('legacy_snap');
    expect(payload).toBeDefined();
    expect(payload!.saveId).toBe('save_legacy_snap');
    expect(payload!.messages).toHaveLength(1);

    // 合体读回来 = 旧备份里那份快照原样
    const joined = await getSnapshot('legacy_snap');
    expect(joined!.turn).toBe(4);
    expect(joined!.characters[0].hp).toBe(33);
    expect(joined!.messages![0].content).toBe('旧备份里的正文');
  });

  it('v22 新格式备份往返：元数据与载荷同进同出', async () => {
    const hero = createDefaultCharacterState({
      id: 'rt_hero',
      name: '往返主角',
      saveId: 'save_test',
      type: 'player',
      hp: 12,
      maxHp: 60,
    });
    await saveSnapshot(makeSnapshot({ id: 'rt_snap', characters: [hero] }));

    const backup = await exportAllData();
    expect(backup.snapshots).toHaveLength(1);
    expect(backup.snapshotPayloads).toHaveLength(1);

    await clearAllData();
    await initializeDatabase();
    await importAllData(backup);

    const joined = await getSnapshot('rt_snap');
    expect(joined).toBeDefined();
    expect(joined!.characters[0].hp).toBe(12);
    expect((await getSnapshots('save_test'))[0].preview?.playerName).toBe('往返主角');
  });

  it('importAllData 应清掉同 saveId 的运行时缓存（战斗沙盒 / delta 会话 / 调试回合），保留引擎日志', async () => {
    // 全量备份保留原存档 id：恢复一份更旧的备份后，这些「未来」的缓存行不许续用到旧状态上
    await saveSaveSlot(makeSaveSlot({ id: 'save_rt' }));
    const backup = await exportAllData();

    const db = getDatabase();
    await db.combatSandboxes.put({ saveId: 'save_rt', updatedAt: 1 } as never);
    await db.promptSessions.put({ key: 'save_rt::main', saveId: 'save_rt' } as never);
    await db.debugTurns.put({ id: 'dt_rt', saveId: 'save_rt', startedAt: 1 } as never);
    await db.engineLogs.add({ saveId: 'save_rt', layer: 1 } as never);

    await importAllData(backup);

    expect(await getSave('save_rt')).toBeDefined();
    expect(await db.combatSandboxes.get('save_rt')).toBeUndefined();
    expect(await db.promptSessions.where('saveId').equals('save_rt').count()).toBe(0);
    expect(await db.debugTurns.where('saveId').equals('save_rt').count()).toBe(0);
    expect(await db.engineLogs.count()).toBe(1);
  });

  it('importAllData 无效格式应抛错', async () => {
    await expect(importAllData(null as any)).rejects.toThrow('备份格式无效');
    await expect(importAllData('string' as any)).rejects.toThrow('备份格式无效');
  });

  it('importAllData 导入 pre-v9 备份应回填角色一等 saveId（getCharacters 可查到）', async () => {
    const backup = await exportAllData();
    // 构造 pre-v9 形状角色：无一等 saveId，只有 customFields.saveId
    const legacyChar: any = createDefaultCharacterState({ id: 'legacy_1', name: '旧备份角色' });
    delete legacyChar.saveId;
    legacyChar.customFields = { saveId: 'save_legacy' };
    backup.characters = [legacyChar];
    // pre-v9 SaveProfile：无 variables 字段
    const legacyProfile: any = {
      saveId: 'save_legacy',
      fp: 0,
      fpHistory: [],
      contracts: [],
      achievements: [],
      news: [],
      quests: {},
      focusQuest: '',
      affections: {},
      gameTime: { era: '复兴纪元', year: 1, month: 1, day: 1, weekday: 1, hour: 8, minute: 0 },
      worldFlags: {},
      updatedAt: Date.now(),
    };
    backup.saveProfiles = [legacyProfile];

    await importAllData(backup);

    const chars = await getCharacters('save_legacy');
    expect(chars).toHaveLength(1);
    expect(chars[0].id).toBe('legacy_1');
    expect(chars[0].saveId).toBe('save_legacy');

    const db = getDatabase();
    const profile = await db.saveProfiles.get('save_legacy');
    expect(profile).toBeDefined();
    expect(profile!.variables).toEqual({});
  });

  /**
   * 前向版本闸门（2026-08-17 评审补）—— **只堵一个方向**。
   *
   * 拒的那一侧：v22 的备份导进 v21 的旧应用，`snapshotPayloads` 那张表在旧库里不存在，
   * 快照全成空壳，而用户当天看不出任何异常 —— 直到点「恢复」才收获一句 DataError。
   * 放的那一侧：戳更老一律照旧导入（老备份必须永远导得进来，与三态容忍同一条纪律）。
   */
  describe('importAllData × 前向版本闸门', () => {
    it('备份版本 > DB_VERSION：拒绝，且措辞说得清该做什么', async () => {
      const backup = await exportAllData();
      backup.version = DB_VERSION + 1;

      await expect(importAllData(backup)).rejects.toThrow('备份版本过新');
      await expect(importAllData(backup)).rejects.toThrow(`v${DB_VERSION + 1}`);
      await expect(importAllData(backup)).rejects.toThrow('请先更新应用');
    });

    it('备份版本 = DB_VERSION：照常导入', async () => {
      await saveSaveSlot(makeSaveSlot({ id: 'ver_eq', name: '同版存档' }));
      const backup = await exportAllData();
      expect(backup.version).toBe(DB_VERSION);

      await clearAllData();
      await initializeDatabase();
      await importAllData(backup);

      expect(await getSave('ver_eq')).toBeDefined();
    });

    it('备份版本远早于 DB_VERSION：照常导入（老备份的路一格没堵）', async () => {
      await saveSaveSlot(makeSaveSlot({ id: 'ver_old', name: '老备份存档' }));
      const backup = await exportAllData();
      backup.version = 8; // pre-v9 那一代

      await clearAllData();
      await initializeDatabase();
      await importAllData(backup);

      expect(await getSave('ver_old')).toBeDefined();
    });

    it('version 缺席仍走既有的「缺少有效的 version」那条（闸门没改这条路）', async () => {
      const backup = await exportAllData();
      delete (backup as Partial<FullBackup>).version;

      await expect(importAllData(backup)).rejects.toThrow('缺少有效的 version 字段');
    });
  });

  /**
   * v14 三态语义（**缺席 ≠ 空数组**）—— 世界书迁进 Dexie 后这两张表装着不可再生的用户数据:
   *   · 字段缺席（pre-v14 备份）→ 表原样不动，连 clear 都不执行
   *   · 字段为空数组           → 合法的「用户确实没有」，照常清空
   *   · 字段有数据             → 正常覆盖
   * 若把守卫写在 clear() 之后（或用 `?? []` 抹平 undefined），第一条会退化成「清空整张表」，
   * 「恢复一份旧备份」就会静默抹掉用户全部世界书。以下六条把三态逐一钉死。
   */
  describe('importAllData × v14 新表三态语义', () => {
    /** 预置：worldBooks 两行 + workshopProjects 两行 */
    async function seedV14Tables() {
      const db = getDatabase();
      await db.worldBooks.bulkPut([
        { id: 'wb_user', name: '用户自建书', partition: 'extra_setting', entries: [] },
        {
          id: 'workshop:proj_seed',
          name: '工坊书',
          partition: 'creative_workshop',
          entries: [],
        },
      ]);
      await db.workshopProjects.bulkPut([
        makeWorkshopProject({ id: 'proj_seed', name: '种子项目' }),
        makeWorkshopProject({ id: 'proj_seed2', name: '种子项目2' }),
      ]);
    }

    it('缺 worldBooks 字段（pre-v14 备份）：整张表逐行原样保留', async () => {
      await seedV14Tables();
      const legacyBackup: any = await exportAllData();
      delete legacyBackup.worldBooks;
      legacyBackup.version = 13;
      expect('worldBooks' in legacyBackup).toBe(false);

      await expect(importAllData(legacyBackup)).resolves.toBeDefined();

      const db = getDatabase();
      expect(await db.worldBooks.count()).toBe(2);
      expect((await db.worldBooks.get('wb_user'))!.name).toBe('用户自建书');
      expect((await db.worldBooks.get('workshop:proj_seed'))!.partition).toBe('creative_workshop');
    });

    it('worldBooks: [] （字段存在但为空）：表被清空', async () => {
      await seedV14Tables();
      const backup = await exportAllData();
      backup.worldBooks = [];

      await importAllData(backup);

      expect(await getDatabase().worldBooks.count()).toBe(0);
    });

    it('worldBooks 含数据：正常覆盖', async () => {
      await seedV14Tables();
      const backup = await exportAllData();
      backup.worldBooks = [
        { id: 'wb_from_backup', name: '备份里的书', partition: 'dlc', entries: [] },
      ];

      await importAllData(backup);

      const db = getDatabase();
      expect(await db.worldBooks.count()).toBe(1);
      expect((await db.worldBooks.get('wb_from_backup'))!.name).toBe('备份里的书');
      expect(await db.worldBooks.get('wb_user')).toBeUndefined();
    });

    it('缺 workshopProjects 字段（pre-v14 备份）：整张表逐行原样保留', async () => {
      await seedV14Tables();
      const legacyBackup: any = await exportAllData();
      delete legacyBackup.workshopProjects;
      legacyBackup.version = 13;
      expect('workshopProjects' in legacyBackup).toBe(false);

      await expect(importAllData(legacyBackup)).resolves.toBeDefined();

      const db = getDatabase();
      expect(await db.workshopProjects.count()).toBe(2);
      expect((await db.workshopProjects.get('proj_seed'))!.name).toBe('种子项目');
      expect((await db.workshopProjects.get('proj_seed2'))!.name).toBe('种子项目2');
    });

    it('workshopProjects: [] （字段存在但为空）：表被清空', async () => {
      await seedV14Tables();
      const backup = await exportAllData();
      backup.workshopProjects = [];

      await importAllData(backup);

      expect(await getDatabase().workshopProjects.count()).toBe(0);
    });

    it('workshopProjects 含数据：正常覆盖', async () => {
      await seedV14Tables();
      const backup = await exportAllData();
      backup.workshopProjects = [makeWorkshopProject({ id: 'proj_from_backup', name: '备份项目' })];

      await importAllData(backup);

      const db = getDatabase();
      expect(await db.workshopProjects.count()).toBe(1);
      expect((await db.workshopProjects.get('proj_from_backup'))!.name).toBe('备份项目');
      expect(await db.workshopProjects.get('proj_seed')).toBeUndefined();
    });

    it('两个字段同时缺席（真实 pre-v14 备份形状）：两张表都原样保留，其它表照常导入', async () => {
      await seedV14Tables();
      await saveApiEndpoint(makeApiEndpoint({ id: 'api_before' }));
      const legacyBackup: any = await exportAllData();
      delete legacyBackup.worldBooks;
      delete legacyBackup.workshopProjects;
      legacyBackup.version = 13;

      await expect(importAllData(legacyBackup)).resolves.toBeDefined();

      const db = getDatabase();
      expect(await db.worldBooks.count()).toBe(2);
      expect(await db.workshopProjects.count()).toBe(2);
      // 其它表仍按整库替换语义正常导入
      expect((await getApiEndpoints()).map((e) => e.id)).toContain('api_before');
      expect(await db.presets.count()).toBeGreaterThan(0);
    });
  });

  describe('importAllData × v15 beautifierRules 三态语义', () => {
    /** 预置：两条用户美化规则 */
    async function seedV15Table() {
      await getDatabase().beautifierRules.bulkPut([
        {
          id: 'rule_user_a',
          name: '用户规则A',
          scope: 'maintext',
          pattern: 'aaa',
          flags: 'gm',
          replacement: '<b>aaa</b>',
          enabled: true,
          order: 1,
          isBuiltin: false,
        },
        {
          id: 'rule_user_b',
          name: '用户规则B',
          scope: 'global',
          pattern: 'bbb',
          flags: 'g',
          replacement: '<i>bbb</i>',
          enabled: false,
          order: 2,
          isBuiltin: false,
        },
      ]);
    }

    it('缺 beautifierRules 字段（pre-v15 备份）：整张表逐行原样保留', async () => {
      await seedV15Table();
      const legacyBackup: any = await exportAllData();
      delete legacyBackup.beautifierRules;
      legacyBackup.version = 14;
      expect('beautifierRules' in legacyBackup).toBe(false);

      await expect(importAllData(legacyBackup)).resolves.toBeDefined();

      const db = getDatabase();
      expect(await db.beautifierRules.count()).toBe(2);
      expect((await db.beautifierRules.get('rule_user_a'))!.replacement).toBe('<b>aaa</b>');
      expect((await db.beautifierRules.get('rule_user_b'))!.enabled).toBe(false);
    });

    it('beautifierRules: [] （字段存在但为空）：表被清空', async () => {
      await seedV15Table();
      const backup = await exportAllData();
      backup.beautifierRules = [];

      await importAllData(backup);

      expect(await getDatabase().beautifierRules.count()).toBe(0);
    });

    it('beautifierRules 含数据：正常覆盖', async () => {
      await seedV15Table();
      const backup = await exportAllData();
      backup.beautifierRules = [
        {
          id: 'rule_from_backup',
          name: '备份里的规则',
          scope: 'maintext',
          pattern: 'zzz',
          flags: 'g',
          replacement: '<u>zzz</u>',
          enabled: true,
          order: 5,
          isBuiltin: false,
        },
      ];

      await importAllData(backup);

      const db = getDatabase();
      expect(await db.beautifierRules.count()).toBe(1);
      expect((await db.beautifierRules.get('rule_from_backup'))!.name).toBe('备份里的规则');
      expect(await db.beautifierRules.get('rule_user_a')).toBeUndefined();
    });

    it('exportAllData / importAllData 往返保留 beautifierRules', async () => {
      await seedV15Table();
      const backup = await exportAllData();
      expect(backup.beautifierRules).toHaveLength(2);

      await getDatabase().beautifierRules.clear();
      await importAllData(backup);

      const rows = await getDatabase().beautifierRules.toArray();
      expect(rows.map((r) => r.id).sort()).toEqual(['rule_user_a', 'rule_user_b']);
    });
  });

  // 内容-引擎分离波 1 / D22：presets 三态护栏 —— 此前 presets 与 lorebooks/settings
  // 死表同段无条件 clear，手编/裁剪备份（删 presets 字段）导入会静默清空 Dexie 预设表。
  describe('importAllData × D22 presets 三态语义', () => {
    /** 预置：两条用户预设（先清掉 initializeDatabase 默认播种的那条） */
    async function seedPresets() {
      await getDatabase().presets.clear();
      await getDatabase().presets.bulkPut([
        {
          id: 'preset_user_a',
          name: '用户预设A',
          settings: { prompts: [{ name: 'A', content: 'aaa', role: 'system' }] },
          createdAt: 1000,
          updatedAt: 1000,
        },
        {
          id: 'preset_user_b',
          name: '用户预设B',
          settings: { prompts: [{ name: 'B', content: 'bbb', role: 'system' }] },
          createdAt: 2000,
          updatedAt: 2000,
        },
      ]);
    }

    it('缺 presets 字段（手编/裁剪备份）：整张表逐行原样保留', async () => {
      await seedPresets();
      const legacyBackup: any = await exportAllData();
      delete legacyBackup.presets;
      legacyBackup.version = 14;
      expect('presets' in legacyBackup).toBe(false);

      await expect(importAllData(legacyBackup)).resolves.toBeDefined();

      const db = getDatabase();
      expect(await db.presets.count()).toBe(2);
      expect((await db.presets.get('preset_user_a'))!.name).toBe('用户预设A');
      expect((await db.presets.get('preset_user_b'))!.name).toBe('用户预设B');
    });

    it('presets: [] （字段存在但为空）：表被清空', async () => {
      await seedPresets();
      const backup = await exportAllData();
      backup.presets = [];

      await importAllData(backup);

      expect(await getDatabase().presets.count()).toBe(0);
    });

    it('presets 含数据：正常覆盖（旧的 seed 行被替换）', async () => {
      await seedPresets();
      const backup = await exportAllData();
      backup.presets = [
        {
          id: 'preset_from_backup',
          name: '备份里的预设',
          settings: { prompts: [{ name: 'X', content: 'xxx', role: 'system' }] },
          createdAt: 5000,
          updatedAt: 5000,
        },
      ];

      await importAllData(backup);

      const db = getDatabase();
      expect(await db.presets.count()).toBe(1);
      expect((await db.presets.get('preset_from_backup'))!.name).toBe('备份里的预设');
      expect(await db.presets.get('preset_user_a')).toBeUndefined();
    });

    it('exportAllData / importAllData 往返保留 presets', async () => {
      await seedPresets();
      const backup = await exportAllData();
      expect(backup.presets).toHaveLength(2);

      await getDatabase().presets.clear();
      await importAllData(backup);

      const rows = await getDatabase().presets.toArray();
      expect(rows.map((r) => r.id).sort()).toEqual(['preset_user_a', 'preset_user_b']);
    });
  });

  describe('importAllData × v16 regexStorage 三态语义', () => {
    async function seedV16Table() {
      await getDatabase().regexStorage.bulkPut([
        { key: 'theme', value: 'dark', updatedAt: 1 },
        { key: 'viewer-state', value: '{"tab":"inventory"}', updatedAt: 2 },
      ]);
    }

    it('缺 regexStorage 字段（pre-v16 备份）：整张表逐行原样保留', async () => {
      await seedV16Table();
      const legacyBackup: any = await exportAllData();
      delete legacyBackup.regexStorage;
      legacyBackup.version = 15;

      await expect(importAllData(legacyBackup)).resolves.toBeDefined();

      const rows = await getDatabase().regexStorage.toArray();
      expect(rows).toHaveLength(2);
      expect((await getDatabase().regexStorage.get('theme'))?.value).toBe('dark');
    });

    it('regexStorage: []（字段存在但为空）：表被清空', async () => {
      await seedV16Table();
      const backup = await exportAllData();
      backup.regexStorage = [];

      await importAllData(backup);

      expect(await getDatabase().regexStorage.count()).toBe(0);
    });

    it('regexStorage 含数据：正常覆盖', async () => {
      await seedV16Table();
      const backup = await exportAllData();
      backup.regexStorage = [{ key: 'fresh', value: 'restored', updatedAt: 3 }];

      await importAllData(backup);

      const db = getDatabase();
      expect(await db.regexStorage.count()).toBe(1);
      expect((await db.regexStorage.get('fresh'))?.value).toBe('restored');
      expect(await db.regexStorage.get('theme')).toBeUndefined();
    });

    it('exportAllData / importAllData 往返保留 regexStorage', async () => {
      await seedV16Table();
      const backup = await exportAllData();
      await getDatabase().regexStorage.clear();

      await importAllData(backup);

      const rows = await getDatabase().regexStorage.toArray();
      expect(rows.map((row) => [row.key, row.value])).toEqual([
        ['theme', 'dark'],
        ['viewer-state', '{"tab":"inventory"}'],
      ]);
    });
  });

  it('exportAllData / importAllData 往返应保留 worldBooks 与 workshopProjects', async () => {
    const db = getDatabase();
    await db.worldBooks.put({
      id: 'workshop:proj_1',
      name: '工坊书',
      partition: 'creative_workshop',
      builtIn: false,
      entries: [
        {
          uid: 'workshop.proj_1:creative_workshop/entry',
          name: '工坊条目',
          content: '正文',
          enabled: true,
          key: [],
          keysecondary: [],
          selectiveLogic: 0,
          order: 100,
          position: 0,
          extra: {
            workshop: {
              projectId: 'proj_1',
              projectName: '测试项目',
              sourceUid: 42,
              sourceComment: '上游注释',
              sourceHash: 'deadbeef',
            },
          },
        },
      ],
    });
    await db.workshopProjects.put(makeWorkshopProject({ id: 'proj_1' }));

    const backup = await exportAllData();
    await clearAllData();
    await initializeDatabase();
    await importAllData(backup);

    const db2 = getDatabase();
    const book = await db2.worldBooks.get('workshop:proj_1');
    expect(book).toBeDefined();
    expect(book!.partition).toBe('creative_workshop');
    expect(book!.entries[0].extra?.workshop?.sourceHash).toBe('deadbeef');
    const proj = await db2.workshopProjects.get('proj_1');
    expect(proj).toBeDefined();
    expect(book!.entries[0].uid).toBe('workshop.proj_1:creative_workshop/entry');
    expect(proj).not.toHaveProperty('uidRange');
  });
});

// ========== v20 contentPacks 表 + 恢复对账（D18 / §5.7） ==========

describe('contentPacks 表 (v20 / D18)', () => {
  it('contentPacks 表存在且主键为 packId', async () => {
    const db = getDatabase();
    // 表存在（Dexie 暴露 .contentPacks Table）
    expect(db.contentPacks).toBeDefined();
    // 主键索引 = packId（schema 写的是 'packId'）
    const schema = db.contentPacks.schema;
    expect(schema?.primKey.keyPath).toBe('packId');
  });

  it('FullBackup 往返不碰 contentPacks（payload 不进备份）', async () => {
    const db = getDatabase();
    const rec: ContentPackRecord = {
      packId: 'pack_test_rt',
      packVersion: '1.0.0',
      installedAt: 1_700_000_000_000,
      source: 'local-file' as const,
      payload: {
        formatVersion: 1,
        packId: 'pack_test_rt',
        packVersion: '1.0.0',
      } as any,
    };
    await db.contentPacks.put(rec);

    const backup = await exportAllData();
    // 备份里没有 contentPacks 字段（D18）
    expect('contentPacks' in backup).toBe(false);

    // 清表后恢复，contentPacks **不应被恢复**（备份从未收它）
    await db.contentPacks.clear();
    expect(await db.contentPacks.count()).toBe(0);
    await importAllData(backup);
    expect(await db.contentPacks.count()).toBe(0);
  });
});

// ========== v21 mapBlobs 地图字节缓存（2026-08-07，D23 补强） ==========

describe('mapBlobs 表 (v21)', () => {
  it('表存在且主键为 url（同一图源天然去重）', () => {
    const db = getDatabase();
    expect(db.mapBlobs).toBeDefined();
    expect(db.mapBlobs.schema?.primKey.keyPath).toBe('url');
  });

  it('FullBackup 往返不碰 mapBlobs（字节进备份 = 每份备份 +12MB，照 assetBlobs 先例）', async () => {
    const db = getDatabase();
    await db.mapBlobs.put({
      url: 'https://example.com/map.webp',
      blob: new Blob(['x']),
      updatedAt: 1,
    });

    const backup = await exportAllData();
    expect('mapBlobs' in backup).toBe(false);

    await db.mapBlobs.clear();
    expect(await db.mapBlobs.count()).toBe(0);
    await importAllData(backup);
    // 备份从未收它 → 恢复后仍为空（地图缓存不走备份迁移）
    expect(await db.mapBlobs.count()).toBe(0);
  });
});

describe('reconcilePackState (D18 / §5.7)', () => {
  /** 造一本最小世界书（满足 hashWorldBook 所需字段） */
  function makeBook(id: string, content: string): WorldBook {
    return {
      id,
      name: id,
      partition: 'world_setting',
      entries: [
        {
          uid: `fated:world_setting/${id}`,
          name: '条目',
          content,
          enabled: true,
          key: [],
          keysecondary: [],
          selectiveLogic: 0,
          order: 100,
          position: 0,
        },
      ],
    };
  }

  /** 造一个最小 pack 行（payload 含一本世界书） */
  function makePackRecord(packBookId: string, content: string): ContentPackRecord {
    return {
      packId: 'pack_recon',
      packVersion: '1.0.0',
      installedAt: 1_700_000_000_000,
      source: 'local-file' as const,
      payload: {
        formatVersion: 1,
        packId: 'pack_recon',
        packVersion: '1.0.0',
        worldBooks: [makeBook(packBookId, content)],
      } as any,
    };
  }

  it('无 pack 安装时返回空结果', async () => {
    const result = await reconcilePackState();
    expect(result.mismatches).toEqual([]);
    expect(Object.keys(result)).toEqual(['mismatches']);
  });

  it('pack 拥有项齐全且 hash 一致 → 无失配', async () => {
    const db = getDatabase();
    const book = makeBook('wb_pack_ok', '原始正文');
    await db.contentPacks.put(makePackRecord('wb_pack_ok', '原始正文'));
    await db.worldBooks.put(book);

    const result = await reconcilePackState();
    expect(result.mismatches).toEqual([]);
    expect(Object.keys(result)).toEqual(['mismatches']);
  });

  it('pack 拥有项缺失 → needs_attention (missing)', async () => {
    const db = getDatabase();
    // pack 声明拥有 wb_pack_miss，但 worldBooks 表里没有它
    await db.contentPacks.put(makePackRecord('wb_pack_miss', '原始正文'));
    // 不 put 对应的世界书行

    const result = await reconcilePackState();
    expect(result.mismatches).toHaveLength(1);
    expect(result.mismatches[0]).toMatchObject({
      packId: 'pack_recon',
      section: 'worldBooks',
      key: 'wb_pack_miss',
      kind: 'missing',
    });
  });

  it('pack 拥有项被替换（用户编辑过）→ needs_attention (replaced)', async () => {
    const db = getDatabase();
    await db.contentPacks.put(makePackRecord('wb_pack_edit', '原始正文'));
    // 同 id 但正文不同 → hash 不符
    await db.worldBooks.put(makeBook('wb_pack_edit', '用户改过的正文'));

    const result = await reconcilePackState();
    expect(result.mismatches).toHaveLength(1);
    expect(result.mismatches[0]).toMatchObject({
      packId: 'pack_recon',
      section: 'worldBooks',
      key: 'wb_pack_edit',
      kind: 'replaced',
    });
  });

  it('用户自建书 / 工坊书不在比对域内（不报失配）', async () => {
    const db = getDatabase();
    await db.contentPacks.put(makePackRecord('wb_pack_user', '原始正文'));
    await db.worldBooks.put(makeBook('wb_pack_user', '原始正文'));
    // 用户自建书 —— pack 不声明拥有它，reconcile 不该碰它
    await db.worldBooks.put(makeBook('wb_user_only', '用户自己的书'));

    const result = await reconcilePackState();
    expect(result.mismatches).toEqual([]);
  });

  it('presets 表为空 + pack 含 presets → 重导第一条预设', async () => {
    const db = getDatabase();
    // pack 声明拥有一条预设，但 presets 表是空的（旧备份清了表）
    await db.contentPacks.clear();
    await db.presets.clear();
    const packWithPreset: ContentPackRecord = {
      packId: 'pack_preset',
      packVersion: '1.0.0',
      installedAt: 1_700_000_000_000,
      source: 'local-file' as const,
      payload: {
        formatVersion: 1,
        packId: 'pack_preset',
        packVersion: '1.0.0',
        presets: [
          {
            id: 'preset_pack_story',
            name: '故事预设',
            settings: {},
            createdAt: 1,
            updatedAt: 1,
          },
        ],
      } as any,
    };
    await db.contentPacks.put(packWithPreset);

    const result = await reconcilePackState();
    // 结果只报失配（R7 删掉了零消费方的 reimportedPresetId）；重导动作照旧：presets 表里有了那条
    expect(Object.keys(result)).toEqual(['mismatches']);
    expect(await db.presets.get('preset_pack_story')).toBeDefined();
  });

  it('importAllData 收尾挂 reconcile（返回对账结果）', async () => {
    const db = getDatabase();
    // 准备：装一个 pack，其拥有项在恢复后会缺失
    await db.contentPacks.put(makePackRecord('wb_pack_import', '原始正文'));
    // 不放对应世界书行 → 恢复后应报 missing

    const backup = await exportAllData();
    // importAllData 现在返回 ReconcileResult
    const result = await importAllData(backup);
    expect(result.mismatches.length).toBeGreaterThanOrEqual(1);
    expect(result.mismatches.some((m) => m.key === 'wb_pack_import')).toBe(true);
  });
});

// ========== Settings Persistence ==========

describe('Settings Persistence', () => {
  // Q-06：settings 表不再被播种，所以先写一行再读。
  // 这张表在生产里已无读写；SEC-01 起普通 FullBackup 也刻意排除并忽略它，
  // 防止历史行中的 API Key 进入可分享 JSON。这几条只保住表本身的读写 API 还能用。
  it('saveSettings + getSettings 应正常读写', async () => {
    await saveSettings({ ...DEFAULT_SETTINGS, key: 'settings' });
    const s = await getSettings();
    expect(s).toBeDefined();
    s!.theme = 'light';
    s!.cacheStrategy = 'aggressive';
    await saveSettings(s!);

    const reloaded = await getSettings();
    expect(reloaded!.theme).toBe('light');
    expect(reloaded!.cacheStrategy).toBe('aggressive');
  });

  it('保存 settings 自动带 key', async () => {
    await saveSettings({ ...DEFAULT_SETTINGS, key: 'settings' });
    const s = await getSettings();
    await saveSettings(s!);
    const all = await getDatabase().settings.toArray();
    expect(all).toHaveLength(1);
    expect(all[0].key).toBe('settings');
  });
});

// ========== Messages CRUD (Phase 10h) ==========

describe('Messages CRUD (Phase 10h)', () => {
  const SAVE_ID = 'msg-test-save';

  function makeMsg(overrides: Partial<ChatMessage> = {}): ChatMessage {
    return {
      id: crypto.randomUUID(),
      role: 'assistant',
      content: '测试消息',
      timestamp: Date.now(),
      saveId: SAVE_ID,
      ...overrides,
    };
  }

  beforeEach(async () => {
    await deleteMessagesBySaveId(SAVE_ID);
  });

  it('saveMessage: 写入单条消息并可读取', async () => {
    const msg = makeMsg({ content: 'AI 回复正文' });
    await saveMessage(msg);

    const msgs = await getMessages(SAVE_ID);
    expect(msgs).toHaveLength(1);
    expect(msgs[0].content).toBe('AI 回复正文');
    expect(msgs[0].role).toBe('assistant');
  });

  it('saveMessages: 批量写入多条消息', async () => {
    const msgs = [
      makeMsg({ role: 'user', content: '你好' }),
      makeMsg({ role: 'assistant', content: '你好啊冒险者' }),
    ];
    await saveMessages(msgs);

    const loaded = await getMessages(SAVE_ID);
    expect(loaded).toHaveLength(2);
  });

  it('getMessages: 按 saveId 隔离，不同存档消息不混淆', async () => {
    await saveMessage(makeMsg({ content: '存档A的消息' }));
    await saveMessage(
      makeMsg({
        id: crypto.randomUUID(),
        content: '存档B的消息',
        saveId: 'other-save',
        role: 'assistant',
      }),
    );

    const loaded = await getMessages(SAVE_ID);
    expect(loaded).toHaveLength(1);
    expect(loaded[0].content).toBe('存档A的消息');

    const other = await getMessages('other-save');
    expect(other).toHaveLength(1);
    expect(other[0].content).toBe('存档B的消息');
  });

  it('deleteMessagesBySaveId: 清空指定存档全部消息', async () => {
    await saveMessage(makeMsg());
    await saveMessage(makeMsg({ id: crypto.randomUUID() }));
    expect((await getMessages(SAVE_ID)).length).toBe(2);

    await deleteMessagesBySaveId(SAVE_ID);
    expect((await getMessages(SAVE_ID)).length).toBe(0);
  });

  it('getMessages: 返回结果按时间戳升序排列', async () => {
    const base = Date.now();
    await saveMessage(
      makeMsg({ id: crypto.randomUUID(), timestamp: base + 100, content: '第二条' }),
    );
    await saveMessage(makeMsg({ id: crypto.randomUUID(), timestamp: base, content: '第一条' }));
    await saveMessage(
      makeMsg({ id: crypto.randomUUID(), timestamp: base + 200, content: '第三条' }),
    );

    const msgs = await getMessages(SAVE_ID);
    expect(msgs).toHaveLength(3);
    expect(msgs[0].content).toBe('第一条');
    expect(msgs[1].content).toBe('第二条');
    expect(msgs[2].content).toBe('第三条');
  });
});

describe('Debug turn history (v24)', () => {
  const makeTurn = (saveId: string, turn: number): DebugTurnRecord => ({
    id: `${saveId}:debug:${turn}`,
    saveId,
    turn,
    status: 'completed',
    startedAt: 1_800_000_000_000 + turn,
    completedAt: 1_800_000_000_100 + turn,
    entries: [
      {
        invocationId: `${saveId}:story:${turn}`,
        turnId: `${saveId}:debug:${turn}`,
        agentId: 'story',
        label: '正文',
        endpointId: 'ep',
        endpointName: 'DeepSeek',
        baseUrl: 'https://api.example.test',
        model: 'model',
        messages: [{ role: 'system', content: `prompt-${turn}` }],
        rawResponse: `response-${turn}`,
        tokensUsed: turn,
        cacheHit: false,
        duration: 10,
        startedAt: 1_800_000_000_000 + turn,
        completedAt: 1_800_000_000_010 + turn,
      },
    ],
  });

  it('持久化完整调用内容，并只保留每存档最近 10 回合', async () => {
    for (let turn = 1; turn <= 12; turn++) await saveDebugTurn(makeTurn('save-debug', turn));
    await saveDebugTurn(makeTurn('other-save', 1));

    const rows = await getDebugTurns('save-debug');
    expect(rows.map((row) => row.turn)).toEqual([3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    expect(rows[9].entries[0]).toEqual(
      expect.objectContaining({
        invocationId: 'save-debug:story:12',
        messages: [{ role: 'system', content: 'prompt-12' }],
        rawResponse: 'response-12',
      }),
    );
    expect(await getDebugTurns('other-save')).toHaveLength(1);

    await deleteSaveSlot('save-debug');
    expect(await getDebugTurns('save-debug')).toHaveLength(0);
    expect(await getDebugTurns('other-save')).toHaveLength(1);
  });

  it('与同存档的其他写入共用 withSaveWriteLock 队列', async () => {
    let release!: () => void;
    const held = withSaveWriteLock(
      'save-locked-debug',
      () => new Promise<void>((resolve) => (release = resolve)),
    );
    const pending = saveDebugTurn(makeTurn('save-locked-debug', 1));

    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(await getDebugTurns('save-locked-debug')).toHaveLength(0);

    release();
    await held;
    await pending;
    expect(await getDebugTurns('save-locked-debug')).toHaveLength(1);
  });
});

// ========== v9: characters saveId 一等索引 (M1 #43) ==========

describe('v9: characters saveId 一等索引', () => {
  it('getCharacters(saveId) 按一等字段过滤（不再读 customFields）', async () => {
    const a = createDefaultCharacterState({ id: 'ca', name: '甲', saveId: 'save_A' });
    const b = createDefaultCharacterState({ id: 'cb', name: '乙', saveId: 'save_B' });
    await saveCharacters([a, b]);
    const got = await getCharacters('save_A');
    expect(got.map((c) => c.id)).toEqual(['ca']);
  });

  it('customFields.saveId 不再参与过滤', async () => {
    const c = createDefaultCharacterState({
      id: 'cc',
      name: '丙',
      saveId: '',
      customFields: { saveId: 'save_A' },
    });
    await saveCharacter(c);
    const got = await getCharacters('save_A');
    expect(got.find((x) => x.id === 'cc')).toBeUndefined();
  });
});

// ========== deleteMessagesAfterTurn (M5 #49 复合索引启用) ==========

describe('deleteMessagesAfterTurn — [saveId+turn] 复合索引 (M5 #49)', () => {
  const SID = 'save_turncut';
  function mk(id: string, turn: number, saveId = SID): ChatMessage {
    return { id, role: 'assistant', content: id, timestamp: turn, saveId, turn };
  }

  it('删除 turn 大于给定值的消息，边界 turn 本身保留', async () => {
    await saveMessages([mk('t1', 1), mk('t2a', 2), mk('t2b', 2), mk('t3', 3), mk('t4', 4)]);
    await deleteMessagesAfterTurn(SID, 2);
    const rest = await getMessages(SID);
    expect(rest.map((m) => m.id).sort()).toEqual(['t1', 't2a', 't2b']);
  });

  it('不同存档的消息不受影响', async () => {
    await saveMessages([mk('a3', 3), mk('other3', 3, 'save_other')]);
    await deleteMessagesAfterTurn(SID, 0);
    expect(await getMessages(SID)).toHaveLength(0);
    const other = await getMessages('save_other');
    expect(other.map((m) => m.id)).toEqual(['other3']);
  });
});

// ========== restoreSnapshot 集成 (M5 Task 3: 覆写 + 对话回滚) ==========

describe('restoreSnapshot 集成 — 真实 DB (M5 §11.2)', () => {
  it('restoreSnapshot: 状态覆写 + 对话回滚到快照 turn', async () => {
    const saveId = 'save_restore';
    await saveSaveSlot(makeSaveSlot({ id: saveId }));

    // 角色 hp=80 + profile fp=5 + 变量第一章
    const hero = createDefaultCharacterState({
      id: 'hero-1',
      name: '主角',
      type: 'player',
      saveId,
      hp: 80,
      maxHp: 100,
    });
    await saveCharacter(hero);
    const { getProfile, updateProfile } = await import('../../../src/core/state/save-profile');
    const p1 = await getProfile(saveId);
    p1.fp = 5;
    p1.variables = { sys: { 进度: '第一章' } };
    await updateProfile(p1);

    // 造 3 轮对话消息(turn 1/2/3)，前两轮在快照前
    const mkMsg = (id: string, turn: number, content: string): ChatMessage => ({
      id,
      role: 'user',
      content,
      timestamp: turn,
      saveId,
      turn,
    });
    await saveMessage(mkMsg('m1', 1, '第一轮'));
    await saveMessage(mkMsg('m2', 2, '第二轮'));

    // turn2 时打快照(角色 hp=80, fp=5)
    const sm = createStateManager(saveId);
    const snap = await sm.createSnapshot('turn', 2);

    // → turn3 后: 角色 hp=30、fp=9、变量第三章、新增消息、新增 NPC
    hero.hp = 30;
    await saveCharacter(hero);
    await saveCharacter(
      createDefaultCharacterState({ id: 'npc-late', name: '路人', type: 'npc', saveId }),
    );
    const p2 = await getProfile(saveId);
    p2.fp = 9;
    p2.variables = { sys: { 进度: '第三章' } };
    await updateProfile(p2);
    await saveMessage(mkMsg('m3', 3, '第三轮'));

    // → restoreSnapshot
    const result = await sm.restoreSnapshot(snap.id);
    expect(result.success).toBe(true);
    expect(result.errors).toEqual([]);

    // 断言: hp 回 80 + 整体覆写（快照后加入的 NPC 消失）
    const chars = await getCharacters(saveId);
    expect(chars).toHaveLength(1);
    expect(chars[0].id).toBe('hero-1');
    expect(chars[0].hp).toBe(80);

    // fp 回 5、variables 随 profile 回滚
    const restored = await getProfile(saveId);
    expect(restored.fp).toBe(5);
    expect(restored.variables).toEqual({ sys: { 进度: '第一章' } });

    // turn3 消息已删、turn1/2 消息还在
    const msgs = await getMessages(saveId);
    expect(msgs.map((m) => m.id).sort()).toEqual(['m1', 'm2']);

    // activeSnapshotId 指向该快照
    const slot = await getSave(saveId);
    expect(slot?.activeSnapshotId).toBe(snap.id);
  });

  it('跨存档快照恢复被拒: snapshot.saveId ≠ 当前 saveId → errors[]', async () => {
    await saveSaveSlot(makeSaveSlot({ id: 'save_a', slot: 0 }));
    await saveSaveSlot(makeSaveSlot({ id: 'save_b', slot: 1 }));
    const snapA = await createStateManager('save_a').createSnapshot('manual', 1);

    const result = await createStateManager('save_b').restoreSnapshot(snapA.id);
    expect(result.success).toBe(false);
    expect(result.errors[0]).toContain('不属于当前存档');
  });

  /**
   * 🔴 `createSnapshot` 自 2026-08-17 起**不再** structuredClone（每回合省一次整档历史
   *    深拷贝）。「快照与后续状态变化互不影响」这个契约没变，只是改由 IDB 的读写语义
   *    保证：读出来是新反序列化的对象，写进去 Dexie 自己再克隆一次。
   *    所以这条必须跑在**真库**上 —— 内存 mock 按引用存表，证明不了这件事。
   */
  it('快照落库后与后续状态变化互不影响（拿掉 structuredClone 之后仍成立）', async () => {
    const saveId = 'save_isolation';
    await saveSaveSlot(makeSaveSlot({ id: saveId, slot: 6 }));
    const hero = createDefaultCharacterState({
      id: 'iso_hero',
      name: '主角',
      type: 'player',
      saveId,
      hp: 80,
      maxHp: 100,
      inventory: [{ name: '铁剑', quantity: 1 }] as CharacterState['inventory'],
    });
    await saveCharacter(hero);
    const { getProfile, updateProfile } = await import('../../../src/core/state/save-profile');
    const p1 = await getProfile(saveId);
    p1.variables = { sys: { gold: 42 } };
    await updateProfile(p1);
    await saveMessage({
      id: 'iso_m1',
      role: 'user',
      content: '第一轮',
      timestamp: 1,
      saveId,
      turn: 1,
    });

    const snap = await createStateManager(saveId).createSnapshot('turn', 1);

    // 世界继续往前走：角色、嵌套背包、变量、消息全变
    hero.hp = 1;
    hero.inventory[0].name = '木棍';
    await saveCharacter(hero);
    const p2 = await getProfile(saveId);
    p2.variables = { sys: { gold: 0 } };
    await updateProfile(p2);
    await saveMessage({
      id: 'iso_m2',
      role: 'user',
      content: '第二轮',
      timestamp: 2,
      saveId,
      turn: 2,
    });

    // 库里那份快照仍停在打它的那一刻
    const persisted = await getSnapshot(snap.id);
    expect(persisted!.characters[0].hp).toBe(80);
    expect(persisted!.characters[0].inventory[0].name).toBe('铁剑');
    expect(persisted!.saveProfile.variables).toEqual({ sys: { gold: 42 } });
    expect(persisted!.messages!.map((m) => m.id)).toEqual(['iso_m1']);
  });
});

// ========== Audio (v11) ==========

describe('Audio CRUD (v11)', () => {
  it('音轨保存/读取应往返一致', async () => {
    const track = makeAudioTrack({ name: '序曲', tags: ['开场', '和平'] });
    const id = await saveAudioTrack(track);
    expect(id).toBe(track.id);

    const loaded = await getAudioTrack(track.id);
    expect(loaded).toBeDefined();
    expect(loaded!.name).toBe('序曲');
    expect(loaded!.kind).toBe('music');
    expect(loaded!.tags).toEqual(['开场', '和平']);
  });

  it('saveAudioTrack 应自行打上 updatedAt', async () => {
    const before = Date.now();
    const track = makeAudioTrack({ updatedAt: 0 });
    await saveAudioTrack(track);
    const loaded = await getAudioTrack(track.id);
    expect(loaded!.updatedAt).toBeGreaterThanOrEqual(before);
  });

  it('saveAudioPlaylist 应自行打上 updatedAt', async () => {
    const before = Date.now();
    const list = makeAudioPlaylist({ updatedAt: 0 });
    await saveAudioPlaylist(list);
    const loaded = await getAudioPlaylist(list.id);
    expect(loaded!.updatedAt).toBeGreaterThanOrEqual(before);
  });

  it('blob 应与元数据分表存储，可单独读取', async () => {
    const track = makeAudioTrack();
    const blob = new Blob(['fake-audio-bytes']);
    await saveAudioTrack(track, blob);

    const loadedBlob = await getAudioBlob(track.id);
    expect(loadedBlob).toBeDefined();
    expect(await loadedBlob!.text()).toBe('fake-audio-bytes');
  });

  it('未传 blob 时不应写入 audioBlobs', async () => {
    const track = makeAudioTrack();
    await saveAudioTrack(track);
    expect(await getAudioBlob(track.id)).toBeUndefined();
  });

  it('getAudioTracks() 返回的元数据行不应携带音频字节', async () => {
    const track = makeAudioTrack();
    await saveAudioTrack(track, new Blob(['bytes']));

    const tracks = await getAudioTracks();
    expect(tracks).toHaveLength(1);
    expect((tracks[0] as any).blob).toBeUndefined();
    expect(Object.keys(tracks[0])).not.toContain('blob');
  });

  it('删除音轨应同时清除元数据与字节', async () => {
    const track = makeAudioTrack();
    await saveAudioTrack(track, new Blob(['bytes']));

    await deleteAudioTrack(track.id);
    expect(await getAudioTrack(track.id)).toBeUndefined();
    expect(await getAudioBlob(track.id)).toBeUndefined();
  });

  it('删除音轨应从所有播放列表中剔除该 id', async () => {
    const t1 = makeAudioTrack({ name: 'A' });
    const t2 = makeAudioTrack({ name: 'B' });
    await saveAudioTrack(t1);
    await saveAudioTrack(t2);

    const l1 = makeAudioPlaylist({ trackIds: [t1.id, t2.id] });
    const l2 = makeAudioPlaylist({ trackIds: [t2.id] });
    await saveAudioPlaylist(l1);
    await saveAudioPlaylist(l2);

    await deleteAudioTrack(t2.id);

    expect((await getAudioPlaylist(l1.id))!.trackIds).toEqual([t1.id]);
    expect((await getAudioPlaylist(l2.id))!.trackIds).toEqual([]);
  });

  it('删除播放列表不应级联删除其中的音轨', async () => {
    const track = makeAudioTrack();
    await saveAudioTrack(track, new Blob(['bytes']));
    const list = makeAudioPlaylist({ trackIds: [track.id] });
    await saveAudioPlaylist(list);

    await deleteAudioPlaylist(list.id);

    expect(await getAudioPlaylist(list.id)).toBeUndefined();
    expect(await getAudioTrack(track.id)).toBeDefined();
    expect(await getAudioBlob(track.id)).toBeDefined();
  });

  it('播放列表 CRUD 应往返一致', async () => {
    const list = makeAudioPlaylist({ name: '战斗歌单', trackIds: ['t1', 't2'] });
    await saveAudioPlaylist(list);

    let all = await getAudioPlaylists();
    expect(all).toHaveLength(1);
    expect(all[0].name).toBe('战斗歌单');
    expect(all[0].trackIds).toEqual(['t1', 't2']);

    list.name = '和平歌单';
    list.trackIds = ['t3'];
    await saveAudioPlaylist(list);
    const updated = await getAudioPlaylist(list.id);
    expect(updated!.name).toBe('和平歌单');
    expect(updated!.trackIds).toEqual(['t3']);

    await deleteAudioPlaylist(list.id);
    all = await getAudioPlaylists();
    expect(all).toHaveLength(0);
  });

  // 🔴 UI 层传进来的是 Pinia 行只展开一层 `{ ...t }`：嵌套数组仍是 Proxy，
  //    structured clone 抛 DataCloneError → 改名/改类型静默不落库。引擎写入口自己切断。
  //    这里用裸 Proxy 模拟（core 不依赖 vue；任何 Proxy 都不可克隆）。
  it('saveAudioTrack 接受嵌套 Proxy 入参并落库（无 blob / 带 blob 两路）', async () => {
    const plain = makeAudioTrack({ name: '代理曲', tags: ['夜晚', '酒馆'] });
    const proxied = { ...plain, tags: new Proxy([...plain.tags], {}) };
    await saveAudioTrack(proxied);
    const loaded = await getAudioTrack(plain.id);
    expect(loaded!.name).toBe('代理曲');
    expect(loaded!.tags).toEqual(['夜晚', '酒馆']);
    // 入参仍被盖上 updatedAt（调用方沿用这份对象时看得到新戳）
    expect(proxied.updatedAt).toBe(loaded!.updatedAt);

    const withBlob = makeAudioTrack({ name: '带字节', tags: [] });
    await saveAudioTrack({ ...withBlob, tags: new Proxy([], {}) }, new Blob(['b']));
    expect((await getAudioTrack(withBlob.id))!.tags).toEqual([]);
    expect(await (await getAudioBlob(withBlob.id))!.text()).toBe('b');
  });

  it('saveAudioPlaylist 接受嵌套 Proxy 入参并落库', async () => {
    const plain = makeAudioPlaylist({ name: '代理歌单', trackIds: ['t1', 't2'] });
    const proxied = { ...plain, trackIds: new Proxy([...plain.trackIds], {}) };
    await saveAudioPlaylist(proxied);
    const loaded = await getAudioPlaylist(plain.id);
    expect(loaded!.name).toBe('代理歌单');
    expect(loaded!.trackIds).toEqual(['t1', 't2']);
    expect(proxied.updatedAt).toBe(loaded!.updatedAt);
  });

  // ---------- 本地文件夹 (v12) ----------

  it('source=file 的音轨应无 blob 往返（文件夹路径不存字节）', async () => {
    const track = makeAudioTrack({
      name: '外部曲目',
      source: 'file',
      relativePath: 'bgm/序曲.mp3',
      missing: false,
      mimeType: undefined,
      size: undefined,
    });
    await saveAudioTrack(track);

    const loaded = await getAudioTrack(track.id);
    expect(loaded).toBeDefined();
    expect(loaded!.source).toBe('file');
    expect(loaded!.relativePath).toBe('bgm/序曲.mp3');
    expect(loaded!.missing).toBe(false);
    // 文件夹路径不存字节
    expect(await getAudioBlob(track.id)).toBeUndefined();
  });

  it('missing=true 的音轨行应保留（曲目丢失不删行，保住 tags/歌单槽位）', async () => {
    const track = makeAudioTrack({ source: 'file', relativePath: 'gone.mp3', missing: true });
    await saveAudioTrack(track);
    const loaded = await getAudioTrack(track.id);
    expect(loaded!.missing).toBe(true);
    expect(loaded!.tags).toEqual(['战斗']);
  });

  it('目录句柄保存/读取应往返一致', async () => {
    const record = makeAudioHandle();
    const id = await saveAudioHandle(record);
    expect(id).toBe('library-root');

    const loaded = await getAudioHandle('library-root');
    expect(loaded).toBeDefined();
    expect(loaded!.addedAt).toBe(record.addedAt);
    expect((loaded!.handle as any).name).toBe('我的音乐');
  });

  it('saveAudioHandle 未带 addedAt 时应补时间戳', async () => {
    const before = Date.now();
    const record = makeAudioHandle({ addedAt: 0 });
    await saveAudioHandle(record);
    const loaded = await getAudioHandle('library-root');
    expect(loaded!.addedAt).toBeGreaterThanOrEqual(before);
  });

  it('删除目录句柄后应读不到', async () => {
    await saveAudioHandle(makeAudioHandle());
    await deleteAudioHandle('library-root');
    expect(await getAudioHandle('library-root')).toBeUndefined();
  });

  it('不存在的目录句柄应返回 undefined', async () => {
    expect(await getAudioHandle('library-root')).toBeUndefined();
    expect(await getAudioHandle('不存在的id')).toBeUndefined();
  });
});

// ========== Asset (v13) ==========

/**
 * v12 完整 schema —— 迁移回归测试用（见本文件末尾"v13 升版不得丢数据"）。
 * 这份副本是**刻意的**: 它冻结了升版前的真实形状，改动 database.ts 的 v13 块不会连带改到它，
 * 所以"漏写某表 = 静默删表"这个 Dexie 陷阱才会被测出来而不是一起改坏。
 */
const V12_STORES = {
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
} as const;

describe('Asset CRUD (v13)', () => {
  it('assetMeta / assetBlobs 表应存在', async () => {
    expect(typeof (await getDatabase().assetMeta.count())).toBe('number');
    expect(typeof (await getDatabase().assetBlobs.count())).toBe('number');
  });

  it('保存/读取素材元数据应往返一致', async () => {
    const asset = makeAsset({
      name: '苏婉',
      type: '立绘',
      variant: '微笑',
      ext: 'webp',
      mime: 'image/webp',
    });
    const id = await saveAsset(asset);
    expect(id).toBe(asset.id);

    const loaded = await getAsset(asset.id);
    expect(loaded).toBeDefined();
    expect(loaded!.name).toBe('苏婉');
    expect(loaded!.type).toBe('立绘');
    expect(loaded!.variant).toBe('微笑');
    expect(loaded!.ext).toBe('webp');
    expect(loaded!.mime).toBe('image/webp');
    expect(loaded!.bytes).toBe(4096);
  });

  it('saveAsset 应自行打上 updatedAt', async () => {
    const before = Date.now();
    const asset = makeAsset({ updatedAt: 0 });
    await saveAsset(asset);
    const loaded = await getAsset(asset.id);
    expect(loaded!.updatedAt).toBeGreaterThanOrEqual(before);
  });

  it('可选字段（hash/credit/license）应原样往返', async () => {
    const asset = makeAsset({ hash: 'a'.repeat(64), credit: 'Aoo', license: 'CC-BY-4.0' });
    await saveAsset(asset);
    const loaded = await getAsset(asset.id);
    expect(loaded!.hash).toBe('a'.repeat(64));
    expect(loaded!.credit).toBe('Aoo');
    expect(loaded!.license).toBe('CC-BY-4.0');
  });

  it('传入 blob 时应同时写入 assetBlobs', async () => {
    const asset = makeAsset();
    const blob = new Blob(['fake-png-bytes']);
    await saveAsset(asset, blob);

    const loadedBlob = await getAssetBlob(asset.id);
    expect(loadedBlob).toBeDefined();
    expect(await loadedBlob!.text()).toBe('fake-png-bytes');
  });

  it('未传 blob 时不应写入 assetBlobs（元数据可先落库）', async () => {
    const asset = makeAsset();
    await saveAsset(asset);
    expect(await getAsset(asset.id)).toBeDefined();
    expect(await getAssetBlob(asset.id)).toBeUndefined();
  });

  it('getAssets 应只返回元数据、不触碰 assetBlobs（列全库不反序列化字节）', async () => {
    await saveAsset(makeAsset({ name: '苏婉' }), new Blob(['bytes-1']));
    await saveAsset(
      makeAsset({ name: '林秋', type: '立绘bg', ext: 'mp4', mime: 'video/mp4' }),
      new Blob(['bytes-2']),
    );

    const all = await getAssets();
    expect(all).toHaveLength(2);
    // 元数据行本身不含 blob 字段
    for (const row of all) {
      expect((row as unknown as Record<string, unknown>).blob).toBeUndefined();
    }
    // 字节确实在，只是要单独取
    expect(all.map((a) => a.name).sort()).toEqual(['林秋', '苏婉']);
    for (const row of all) {
      expect(await getAssetBlob(row.id)).toBeDefined();
    }
  });

  it('不存在的 id 应返回 undefined', async () => {
    expect(await getAsset('不存在的id')).toBeUndefined();
    expect(await getAssetBlob('不存在的id')).toBeUndefined();
  });

  it('删除素材应连带清掉字节（不留孤儿 blob）', async () => {
    const asset = makeAsset();
    await saveAsset(asset, new Blob(['bytes']));

    await deleteAsset(asset.id);

    expect(await getAsset(asset.id)).toBeUndefined();
    expect(await getAssetBlob(asset.id)).toBeUndefined();
    expect(await getDatabase().assetBlobs.count()).toBe(0);
  });

  it('批量删除应清掉指定行的元数据与字节，其余保留', async () => {
    const a = makeAsset({ name: 'A' });
    const b = makeAsset({ name: 'B' });
    const c = makeAsset({ name: 'C' });
    await saveAsset(a, new Blob(['a']));
    await saveAsset(b, new Blob(['b']));
    await saveAsset(c, new Blob(['c']));

    await deleteAssets([a.id, b.id]);

    expect(await getAsset(a.id)).toBeUndefined();
    expect(await getAsset(b.id)).toBeUndefined();
    expect(await getAssetBlob(a.id)).toBeUndefined();
    expect(await getAssetBlob(b.id)).toBeUndefined();
    expect(await getAsset(c.id)).toBeDefined();
    expect(await getAssetBlob(c.id)).toBeDefined();
    expect(await getAssets()).toHaveLength(1);
  });

  it('批量删除空数组应为无操作', async () => {
    await saveAsset(makeAsset(), new Blob(['bytes']));
    await deleteAssets([]);
    expect(await getAssets()).toHaveLength(1);
    expect(await getDatabase().assetBlobs.count()).toBe(1);
  });

  it('[name+type] 复合索引应可查询（去重按 (name, type) 定域，§4.4）', async () => {
    await saveAsset(makeAsset({ name: '苏婉', type: '头像', hash: 'h1' }));
    await saveAsset(makeAsset({ name: '苏婉', type: '头像', variant: '微笑', hash: 'h2' }));
    await saveAsset(makeAsset({ name: '苏婉', type: '立绘', hash: 'h3' }));
    await saveAsset(makeAsset({ name: '林秋', type: '头像', hash: 'h4' }));

    const scoped = await getDatabase()
      .assetMeta.where('[name+type]')
      .equals(['苏婉', '头像'])
      .toArray();
    expect(scoped).toHaveLength(2);
    expect(scoped.map((a) => a.hash).sort()).toEqual(['h1', 'h2']);

    // 同名不同类型不落入同一定域 —— 去重不该跨类型
    const other = await getDatabase()
      .assetMeta.where('[name+type]')
      .equals(['苏婉', '立绘'])
      .toArray();
    expect(other).toHaveLength(1);
    expect(other[0].hash).toBe('h3');

    // name 单列索引仍可用（按名分组浏览）
    const byName = await getDatabase().assetMeta.where('name').equals('苏婉').toArray();
    expect(byName).toHaveLength(3);
  });

  it('type 与 createdAt 单列索引应可查询', async () => {
    await saveAsset(makeAsset({ type: '头像', createdAt: 1000 }));
    await saveAsset(makeAsset({ type: '立绘', createdAt: 2000 }));
    await saveAsset(makeAsset({ type: '立绘', createdAt: 3000 }));

    expect(await getDatabase().assetMeta.where('type').equals('立绘').count()).toBe(2);
    const recent = await getDatabase().assetMeta.where('createdAt').above(1500).toArray();
    expect(recent).toHaveLength(2);
  });

  it('素材不应进入 FullBackup（D13 —— zip 导出才是迁移路径）', async () => {
    await saveAsset(makeAsset(), new Blob(['bytes']));
    const backup = await exportAllData();
    const asRecord = backup as unknown as Record<string, unknown>;
    expect(asRecord.assetMeta).toBeUndefined();
    expect(asRecord.assetBlobs).toBeUndefined();
  });

  it('clearAllData 应销毁素材表（整库 db.delete()，无需额外拆卸代码）', async () => {
    await saveAsset(makeAsset(), new Blob(['bytes']));
    expect(await getAssets()).toHaveLength(1);

    await clearAllData();
    await initializeDatabase();

    expect(await getAssets()).toHaveLength(0);
    expect(await getDatabase().assetBlobs.count()).toBe(0);
  });

  /**
   * 回归守卫: 以 v12 schema 真实写一遍数据，再以 v13 打开，逐表验数据还在 + 表册齐全。
   *
   * ⚠️ 关于"漏写即删表"这个说法（database.ts 的 v12 注释这么写）: **对 Dexie 4 不成立。**
   * `Version.stores()` 跨版本累加 schema，缺席的表从上一版继承；删表必须显式 `表名: null`
   * （v9 的 `chats: null` 就是唯一的删表写法）。已实测: 把 audioPlaylists 从 v13 块里删掉，
   * 数据照样在。所以本测试的真实守卫价值不在"漏写"，而在:
   *   · 升版路径本身不吃数据（比如误加 upgrade 回调 clear 了某表）
   *   · 表册不缺员（比如误写 `表名: null`，或新表根本没声明）—— 见下方 EXPECTED_V13_TABLES 断言
   */
  it('升版不得丢数据 —— 以 v12 写入后再以当前版打开应逐表保留', async () => {
    const dbName = getDatabase().name;
    // 从零起：先销毁 beforeEach 建好的当前版库
    await clearAllData();

    // ---- 以 v12 schema 打开并逐表写入一行 ----
    const legacy = new Dexie(dbName);
    legacy.version(12).stores({ ...V12_STORES });
    await legacy.open();
    expect(legacy.verno).toBe(12);

    const rows: Record<string, unknown> = {
      lorebooks: { id: 'lb1', name: '测试世界书', updatedAt: 1 },
      presets: { id: 'p1', name: '测试预设', updatedAt: 1 },
      settings: { key: 'settings', legacyMarker: true },
      memories: makeMemory({ id: 'MEM000001' }),
      plotEvents: makePlotEvent({ id: 'pe1' }),
      characters: makeCharacter({ id: 'ch1', saveId: 'save_test' }),
      snapshots: makeSnapshot({ id: 'sn1' }),
      saves: makeSaveSlot({ id: 'sv1' }),
      apiEndpoints: makeApiEndpoint({ id: 'api1' }),
      plotOutlines: { id: 'po1', saveId: 'save_test', updatedAt: 1 },
      saveProfiles: createDefaultSaveProfile('save_test'),
      createPresets: { id: 'cp1', name: '捏人预设', createdAt: 1, updatedAt: 1, data: {} },
      messages: {
        id: 'msg1',
        saveId: 'save_test',
        turn: 1,
        role: 'user',
        content: '你好',
        timestamp: 1,
      },
      audioTracks: makeAudioTrack({ id: 'tr1' }),
      audioBlobs: { id: 'tr1', blob: new Blob(['legacy-audio']) },
      audioPlaylists: makeAudioPlaylist({ id: 'pl1', trackIds: ['tr1'] }),
      audioHandles: makeAudioHandle(),
    };
    for (const [table, row] of Object.entries(rows)) {
      await legacy.table(table).put(row as never);
    }
    // 前置断言：v12 库里确实每表一行（否则下面的"数据还在"是空断言）
    for (const table of Object.keys(V12_STORES)) {
      expect(await legacy.table(table).count(), `v12 ${table} 应有 1 行`).toBe(1);
    }
    legacy.close();

    // ---- 以当前版 (AppDatabase) 打开：触发升版 ----
    await initializeDatabase();
    const db = getDatabase();
    // v20=D18 contentPacks; v21=地图字节; v22=快照拆表; v23=API RPM; v24=调试历史
    // v25=独立出图连接; v26=Delta 会话持久化; v27=Story v2 每回合摘要; v28=Story v2 阶段归档;
    // v29=归档重试; v30=战斗沙盒在办战斗（原分支的 v27，撞号后顺延）
    // v31=角色编年史; v32=直出缓存模式闸; v33=日历; v34=引擎日志; v35=自制开局条目库; v36=插件; v37=实机测试数据
    expect(db.verno).toBe(DB_VERSION);

    // 表册齐全: v12 的 17 张 + 素材两张 + 工坊两张 + 美化规则一张 + 正则 KV 一张
    //           + 图像生成三张 + 角色外貌会话副本一张（v19/D56）
    //           + contentPacks 一张（v20/D18）+ mapBlobs 一张（v21）
    //           + snapshotPayloads 一张（v22）+ apiRateLimitPolicies 一张（v23），一个不少
    //（误写 `表名: null` 或漏声明会在这里炸 —— 尤其 lorebooks/settings 两张死表按 D3 必须保留）
    const EXPECTED_TABLES = [
      ...Object.keys(V12_STORES),
      'assetMeta',
      'assetBlobs',
      'worldBooks',
      'workshopProjects',
      'beautifierRules',
      'regexStorage',
      'sceneImages',
      'sceneImageBlobs',
      'imagePresets',
      'characterAppearances',
      'contentPacks',
      'mapBlobs',
      'snapshotPayloads',
      'apiRateLimitPolicies',
      'debugTurns',
      'imageApiConnections',
      'promptSessions',
      'storyTurnSummaries',
      'storyArchives',
      'storyArchiveRetries',
      'combatSandboxes',
      'characterChronicle',
      'saveCalendars',
      'engineLogs',
      'createCustomItems',
      'plugins',
      'pluginFiles',
      'pluginKv',
      'playtestEvents',
      'playtestReports',
      'libraryAssetMeta',
      'libraryAssetBlobs',
    ].sort();
    expect(db.tables.map((t) => t.name).sort()).toEqual(EXPECTED_TABLES);

    // 每一张旧表的数据都必须还在（漏写任一表会让这里归零）
    for (const table of Object.keys(V12_STORES)) {
      expect(await db.table(table).count(), `升版后 ${table} 数据丢失`).toBe(1);
    }
    // 抽查内容而非仅行数
    expect((await db.lorebooks.get('lb1'))!.name).toBe('测试世界书');
    expect(await getAudioBlob('tr1')).toBeDefined();
    expect(await (await getAudioBlob('tr1'))!.text()).toBe('legacy-audio');
    expect((await db.audioPlaylists.get('pl1'))!.trackIds).toEqual(['tr1']);
    // 新表就位且为空
    expect(await getAssets()).toHaveLength(0);
    expect(await db.assetBlobs.count()).toBe(0);
    expect(await db.worldBooks.count()).toBe(0);
    expect(await db.workshopProjects.count()).toBe(0);
    expect(await db.beautifierRules.count()).toBe(0);
    expect(await db.regexStorage.count()).toBe(0);
    expect(await db.sceneImages.count()).toBe(0);
    expect(await db.sceneImageBlobs.count()).toBe(0);
    expect(await db.imagePresets.count()).toBe(0);
    // v22 例外：snapshotPayloads 不是空的 —— 上面那行 v12 胖快照被升版拆了出来
    expect(await db.snapshotPayloads.count()).toBe(1);
    expect(await db.apiRateLimitPolicies.count()).toBe(0);
    // v26：Delta 会话持久化表随升版就位且为空
    expect(await db.promptSessions.count()).toBe(0);
    // v27：战斗沙盒在办战斗表随升版就位且为空
    expect(await db.combatSandboxes.count()).toBe(0);
    expect(
      ((await db.snapshots.get('sn1')) as unknown as Record<string, unknown>).characters,
    ).toBeUndefined();

    // 升版后新表可正常写入
    const asset = makeAsset();
    await saveAsset(asset, new Blob(['post-upgrade']));
    expect(await (await getAssetBlob(asset.id))!.text()).toBe('post-upgrade');
    await db.regexStorage.put({ key: 'post-upgrade', value: 'ok', updatedAt: 1 });
    expect((await db.regexStorage.get('post-upgrade'))?.value).toBe('ok');
  });
});

// ========== v22 快照拆表迁移 ==========

/**
 * v21 完整 schema —— 迁移回归测试用（同 V12_STORES：这份副本是**刻意的**冻结快照，
 * 改 database.ts 的 v22 块不会连带改到它）。
 */
const V21_STORES = {
  ...V12_STORES,
  assetMeta: 'id, name, type, [name+type], createdAt, updatedAt',
  assetBlobs: 'id',
  worldBooks: 'id, partition, updatedAt',
  workshopProjects: 'id, installedAt, updatedAt',
  beautifierRules: 'id, group, order',
  regexStorage: 'key',
  sceneImages: 'id, saveId, messageId, [saveId+messageId], turn',
  sceneImageBlobs: 'id',
  imagePresets: 'key, kind, name',
  characterAppearances: 'key, saveId, name',
  contentPacks: 'packId',
  mapBlobs: 'url',
} as const;

describe('v22 升版 —— 快照拆表', () => {
  it('v21 的胖快照行升到 v22 后：元数据剥干净 / 载荷分出去 / 恢复能 join 回来', async () => {
    const dbName = getDatabase().name;
    await clearAllData();

    // ---- 以 v21 schema 打开，写两条**整份内嵌**的快照 ----
    const legacy = new Dexie(dbName);
    legacy.version(21).stores({ ...V21_STORES });
    await legacy.open();
    expect(legacy.verno).toBe(21);

    const hero = createDefaultCharacterState({
      id: 'mig_hero',
      name: '迁移主角',
      saveId: 'save_mig',
      type: 'player',
      hp: 55,
      maxHp: 88,
    });
    const profile = createDefaultSaveProfile('save_mig');
    const fatRow = (id: string, turn: number) => ({
      id,
      saveId: 'save_mig',
      createdAt: 1_700_000_000_000 + turn,
      reason: 'turn',
      turn,
      characters: [hero],
      saveProfile: profile,
      plotEvents: [],
      messages: [
        {
          id: `mig_msg_${turn}`,
          saveId: 'save_mig',
          turn,
          role: 'assistant',
          content: `第 ${turn} 回合的正文`,
          timestamp: 1_700_000_000_000 + turn,
        },
      ],
    });
    await legacy.table('snapshots').bulkPut([fatRow('mig_1', 1), fatRow('mig_2', 2)] as never[]);
    expect(await legacy.table('snapshots').count()).toBe(2);
    legacy.close();

    // ---- 以当前版打开：触发 v22 升版 ----
    await initializeDatabase();
    const db = getDatabase();
    expect(db.verno).toBe(DB_VERSION);

    // 元数据行：五个字段 + preview，载荷四字段一个不留
    const metas = await getSnapshots('save_mig');
    expect(metas).toHaveLength(2);
    for (const m of metas) {
      const raw = m as unknown as Record<string, unknown>;
      expect(raw.characters).toBeUndefined();
      expect(raw.saveProfile).toBeUndefined();
      expect(raw.plotEvents).toBeUndefined();
      expect(raw.messages).toBeUndefined();
    }
    expect(metas.map((m) => m.turn)).toEqual([1, 2]);
    // 缩略从载荷回填 —— 不回填的话，存量快照在面板上会集体丢掉那一行
    expect(metas[0].preview?.playerName).toBe('迁移主角');
    expect(metas[0].preview?.hp).toBe(55);
    expect(metas[0].preview?.maxHp).toBe(88);
    expect(metas[0].preview?.gameTime).toBeDefined();

    // 载荷行：与元数据行同 id，整档数据一字不少
    expect(await db.snapshotPayloads.count()).toBe(2);
    const payload = await db.snapshotPayloads.get('mig_2');
    expect(payload).toBeDefined();
    expect(payload!.saveId).toBe('save_mig');
    expect(payload!.characters[0].hp).toBe(55);
    expect(payload!.messages).toHaveLength(1);

    // 合体读回来 = 升版前那份快照
    const joined = await getSnapshot('mig_2');
    expect(joined!.turn).toBe(2);
    expect(joined!.characters[0].name).toBe('迁移主角');
    expect(joined!.messages![0].content).toBe('第 2 回合的正文');
    expect(joined!.plotEvents).toEqual([]);
  });

  /**
   * 多存档胖库的迁移 —— 钉的是 upgrade **逐行搬**这件事本身（2026-08-17 评审修）。
   *
   * 此前那一版先 `toArray()` 把整张表捞进内存，而胖行内嵌整份对话历史：重度多存档库里
   * 那一下就是几百 MB 同时驻留。升版是原子的、每次启动都重试，OOM 之后应用**永久**
   * 打不开数据库 —— 属于「本地没人复现得出来、真机一次就废掉一个用户」的那类。
   *
   * 这条用例证不了内存占用（jsdom 里量不出），它证的是**换成流式之后终态一字不差**：
   * 3 个存档 × 3 张快照，元数据剥干净 / 载荷各归各档 / preview 逐档回填 / join 得回原样。
   */
  it('3 存档 × 3 胖快照：逐行流式迁移后终态与批量版一致，且不串档', async () => {
    const dbName = getDatabase().name;
    await clearAllData();

    const legacy = new Dexie(dbName);
    legacy.version(21).stores({ ...V21_STORES });
    await legacy.open();

    const saveIds = ['save_a', 'save_b', 'save_c'];
    const rows: unknown[] = [];
    for (const [i, saveId] of saveIds.entries()) {
      const hero = createDefaultCharacterState({
        id: `${saveId}_hero`,
        name: `主角${i + 1}`,
        saveId,
        type: 'player',
        hp: 10 + i,
        maxHp: 100 + i,
      });
      for (let turn = 1; turn <= 3; turn++) {
        rows.push({
          id: `${saveId}_snap_${turn}`,
          saveId,
          createdAt: 1_800_000_000_000 + i * 100 + turn,
          reason: 'turn',
          turn,
          characters: [hero],
          saveProfile: createDefaultSaveProfile(saveId),
          plotEvents: [],
          messages: [
            {
              id: `${saveId}_msg_${turn}`,
              saveId,
              turn,
              role: 'assistant',
              content: `${saveId} 第 ${turn} 回合的正文`,
              timestamp: 1_800_000_000_000 + turn,
            },
          ],
        });
      }
    }
    await legacy.table('snapshots').bulkPut(rows as never[]);
    expect(await legacy.table('snapshots').count()).toBe(9);
    legacy.close();

    await initializeDatabase();
    const db = getDatabase();
    expect(db.verno).toBe(DB_VERSION);
    expect(await db.snapshots.count()).toBe(9);
    expect(await db.snapshotPayloads.count()).toBe(9);

    for (const [i, saveId] of saveIds.entries()) {
      const metas = await getSnapshots(saveId);
      expect(metas.map((m) => m.turn)).toEqual([1, 2, 3]);
      for (const m of metas) {
        const raw = m as unknown as Record<string, unknown>;
        expect(raw.characters).toBeUndefined();
        expect(raw.saveProfile).toBeUndefined();
        expect(raw.plotEvents).toBeUndefined();
        expect(raw.messages).toBeUndefined();
        // preview 逐档回填 —— 串档的话这里会读到别人家的主角
        expect(m.preview?.playerName).toBe(`主角${i + 1}`);
        expect(m.preview?.hp).toBe(10 + i);
        expect(m.preview?.maxHp).toBe(100 + i);
      }

      const joined = await getSnapshot(`${saveId}_snap_2`);
      expect(joined!.saveId).toBe(saveId);
      expect(joined!.characters[0].name).toBe(`主角${i + 1}`);
      expect(joined!.messages![0].content).toBe(`${saveId} 第 2 回合的正文`);
    }

    // 载荷行的 saveId 索引可用（单存档导出与级联删除都靠它）
    expect(await db.snapshotPayloads.where('saveId').equals('save_b').count()).toBe(3);
  });

  it('v21 库里一条快照都没有时，升版不产生任何载荷行（空库不炸）', async () => {
    const dbName = getDatabase().name;
    await clearAllData();

    const legacy = new Dexie(dbName);
    legacy.version(21).stores({ ...V21_STORES });
    await legacy.open();
    legacy.close();

    await initializeDatabase();
    const db = getDatabase();
    expect(db.verno).toBe(DB_VERSION);
    expect(await db.snapshots.count()).toBe(0);
    expect(await db.snapshotPayloads.count()).toBe(0);
  });
});

// ========== v35 自制开局条目全局库 ==========

function makeCustomItemRecord(
  overrides: Partial<CreateCustomItemRecord> = {},
): CreateCustomItemRecord {
  const id = overrides.id ?? 'custom_skill_aaaa1111';
  const name = overrides.name ?? '星火术';
  const category = overrides.category ?? 'skill';
  return {
    id,
    category,
    name,
    createdAt: 1,
    updatedAt: 1,
    data: {
      id,
      name,
      category,
      type: '主动',
      rarity: 'rare',
      tag: ['火焰'],
      effect: { 伤害: '小幅' },
      description: '指尖迸出一点星火。',
      cost: 10,
    },
    ...overrides,
  };
}

describe('createCustomItems 表 (v35)', () => {
  it('保存 / 读取 / 删除往返，读取按 updatedAt 倒序', async () => {
    await saveCreateCustomItem(makeCustomItemRecord({ id: 'custom_skill_a', updatedAt: 1 }));
    await saveCreateCustomItem(
      makeCustomItemRecord({ id: 'custom_item_b', category: 'item', name: '药剂', updatedAt: 5 }),
    );

    expect((await getCreateCustomItems()).map((r) => r.id)).toEqual([
      'custom_item_b',
      'custom_skill_a',
    ]);

    await deleteCreateCustomItem('custom_skill_a');
    expect((await getCreateCustomItems()).map((r) => r.id)).toEqual(['custom_item_b']);
  });

  it('saveCreateCustomItem 在同一事务里删掉被替换的旧行，且不会删掉刚写的行', async () => {
    await saveCreateCustomItem(makeCustomItemRecord({ id: 'custom_skill_old' }));
    await saveCreateCustomItem(makeCustomItemRecord({ id: 'custom_skill_keep', name: '别的' }));

    await saveCreateCustomItem(makeCustomItemRecord({ id: 'custom_skill_new', updatedAt: 9 }), [
      'custom_skill_old',
      'custom_skill_new',
    ]);

    const ids = (await getCreateCustomItems()).map((r) => r.id).sort();
    expect(ids).toEqual(['custom_skill_keep', 'custom_skill_new']);
  });

  it('删存档不动自制条目库（全局表）', async () => {
    await saveCreateCustomItem(makeCustomItemRecord());
    await saveSaveSlot(makeSaveSlot({ id: 'save_custom', slot: 7 }));
    await deleteSaveSlot('save_custom');
    expect(await getDatabase().createCustomItems.count()).toBe(1);
  });

  describe('importAllData × v35 createCustomItems 三态语义', () => {
    it('exportAllData / importAllData 往返保留自制条目', async () => {
      const record = makeCustomItemRecord();
      await saveCreateCustomItem(record);
      const backup = await exportAllData();
      expect(backup.createCustomItems).toEqual([record]);
      await getDatabase().createCustomItems.clear();

      await importAllData(backup);

      expect(await getCreateCustomItems()).toEqual([record]);
    });

    it('缺 createCustomItems 字段（pre-v35 备份）：整张表原样保留', async () => {
      await saveCreateCustomItem(makeCustomItemRecord());
      const legacyBackup: Partial<FullBackup> = await exportAllData();
      delete legacyBackup.createCustomItems;
      legacyBackup.version = 34;

      await importAllData(legacyBackup as FullBackup);

      expect(await getDatabase().createCustomItems.count()).toBe(1);
    });

    it('createCustomItems: []：表被清空', async () => {
      await saveCreateCustomItem(makeCustomItemRecord());
      const backup = await exportAllData();
      backup.createCustomItems = [];

      await importAllData(backup);

      expect(await getDatabase().createCustomItems.count()).toBe(0);
    });

    it('createCustomItems 不是数组：备份被拒，表不动', async () => {
      await saveCreateCustomItem(makeCustomItemRecord());
      const backup: any = await exportAllData();
      backup.createCustomItems = { bad: true };

      await expect(importAllData(backup)).rejects.toThrow(/createCustomItems/);
      expect(await getDatabase().createCustomItems.count()).toBe(1);
    });
  });

  it('v34 → v35 升版：旧表数据保留，新表就位且可写', async () => {
    const dbName = getDatabase().name;
    await clearAllData();

    const legacy = new Dexie(dbName);
    legacy.version(34).stores({
      ...V21_STORES,
      snapshotPayloads: 'id, saveId',
      apiRateLimitPolicies: 'credentialId, updatedAt',
      debugTurns: 'id, saveId, [saveId+startedAt]',
      imageApiConnections: 'id, provider, name',
      promptSessions: 'key, saveId',
      storyTurnSummaries: 'id, saveId',
      storyArchives: 'id, saveId',
      storyArchiveRetries: 'id, saveId',
      combatSandboxes: 'saveId, updatedAt',
      characterChronicle: 'id, saveId, [saveId+characterId]',
      saveCalendars: 'saveId',
      engineLogs: '++seq, [saveId+layer]',
    });
    await legacy.open();
    await legacy
      .table('createPresets')
      .put({ id: 'cp_v34', name: '旧捏人预设', createdAt: 1, updatedAt: 1, data: {} });
    await legacy.table('lorebooks').put({ id: 'lb_v34', name: '旧世界书', updatedAt: 1 });
    legacy.close();

    await initializeDatabase();
    const db = getDatabase();
    expect(db.verno).toBe(DB_VERSION);
    expect((await db.createPresets.get('cp_v34'))?.name).toBe('旧捏人预设');
    expect((await db.lorebooks.get('lb_v34'))?.name).toBe('旧世界书');
    expect(await db.createCustomItems.count()).toBe(0);

    await saveCreateCustomItem(makeCustomItemRecord());
    expect(await db.createCustomItems.where('category').equals('skill').count()).toBe(1);
  });

  it('v36 → v37 升版：保留 v36 插件三张表数据，新增 playtest 两张表就位且可写', async () => {
    const db = getDatabase();
    const postV36 = new Set([
      'playtestEvents',
      'playtestReports',
      'libraryAssetMeta',
      'libraryAssetBlobs',
    ]);
    const v36Stores: Record<string, string> = {};
    for (const table of db.tables) {
      if (postV36.has(table.name)) continue;
      const { primKey, indexes } = table.schema;
      v36Stores[table.name] = [primKey.src, ...indexes.map((i) => i.src)].join(', ');
    }
    const dbName = db.name;
    await clearAllData();

    const legacy = new Dexie(dbName);
    legacy.version(36).stores(v36Stores);
    await legacy.open();
    await legacy.table('plugins').put({ id: 'shop', name: '商店插件' });
    await legacy.table('pluginFiles').put({
      pluginId: 'shop',
      path: 'index.html',
      mime: 'text/html',
      bytes: new Uint8Array([65]),
    });
    await legacy.table('pluginKv').put({ pluginId: 'shop', key: 'gold', value: 42 });
    legacy.close();

    await initializeDatabase();
    const upgraded = getDatabase();
    expect(upgraded.verno).toBe(DB_VERSION);
    expect((await upgraded.plugins.get('shop'))?.id).toBe('shop');
    expect(await upgraded.pluginFiles.where('pluginId').equals('shop').count()).toBe(1);
    expect((await upgraded.pluginKv.get(['shop', 'gold']))?.value).toBe(42);
    expect(await upgraded.playtestEvents.count()).toBe(0);
    expect(await upgraded.playtestReports.count()).toBe(0);

    await upgraded.playtestEvents.put({
      id: 'pt_e1',
      at: 1,
      uploadedAt: 0,
      sessionId: 's1',
      saveKey: null,
      appVersion: '1.0.1',
      packVersion: null,
      kind: 'player_action',
      action: 'rollback',
    });
    expect(await upgraded.playtestEvents.count()).toBe(1);
  });
});
