import Dexie from 'dexie';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  clearAllData,
  deleteSaveSlot,
  exportAllData,
  getDatabase,
  importAllData,
  migrateLegacyContentPacks,
  purgeProtectedPackPlaintext,
  saveCharacter,
  saveSaveSlot,
  saveSceneImage,
  saveCharacterAppearance,
  getSceneImages,
  getSceneImageBlob,
  getCharacterAppearances,
} from '../../../src/core/persistence/database';
import { exportSessionSave, importSessionSave } from '../../../src/core/persistence/session-backup';
import { createJourney } from '../../../src/core/persistence/create-journey';
import {
  configurePackPolicy,
  isReservedOfficialBeautifierRuleId,
  validateWorkshopSubmissionPayload,
  validateCustomWorldBookImport,
} from '../../../src/core/content/pack-policy-runtime';
import { installRuntimePack } from '../../../src/core/content/pack-runtime';
import {
  installContentRegistry,
  type ContentRegistry,
} from '../../../src/core/content/content-registry-runtime';
import {
  legacyCharacterDefinitions,
  prepareTurnCharacterDefinitions,
  resolveCharacterLoreLinks,
} from '../../../src/core/character/character-definitions';
import {
  acceptDirectContext,
  invalidateAllDirectContexts,
  prepareDirectContext,
} from '../../../src/core/prompts/direct-context-session';
import { exportFloorBackup, importFloorBackup } from '../../../src/core/turn/floor-backup';
import { FloorStore, type FloorData } from '../../../src/core/turn/floor-store';
import {
  createDefaultCharacterState,
  type ChatMessage,
  type SaveSlot,
  type WorldBook,
} from '../../../src/core/types/types';
import type { SceneImageRecord } from '../../../src/core/types/types-image';
import type { PresetPatch } from '../../../src/core/turn/preset-config';

const TURN_FLOORS_DB = 'pod-if-turn-floors';
const TURN_PREFS_DB = 'pod-if-turn-preferences';
const EMPTY_REGISTRY: ContentRegistry = {
  catalog: undefined,
  locations: undefined,
  bloodlines: undefined,
  namePools: undefined,
  markers: undefined,
  branding: undefined,
  imageDialects: undefined,
  mapPack: undefined,
  randomEvents: undefined,
  remoteAssets: undefined,
};

function makeFloorData(overrides: Partial<FloorData> = {}): FloorData {
  return {
    text: '一段剧情正文',
    input: '向前走',
    contentId: 'pack-v1',
    raw: '一段剧情正文',
    stat: { 主角: { 姓名: '旅人' } },
    runtime: {
      request: { messages: [], sampling: { temperature: 0.7 } },
    },
    operations: [],
    ...overrides,
  };
}

function makeSave(id: string, extraMeta: Partial<SaveSlot['metadata']> = {}): SaveSlot {
  return {
    id,
    slot: 1,
    name: '测试存档',
    createdAt: 1000,
    updatedAt: 1000,
    activeSnapshotId: null,
    metadata: {
      characterName: '向导',
      userName: '旅人',
      gameStartTime: '复兴纪元',
      totalTurns: 1,
      storyContextV2: { schema: 1, markedAt: 1000 },
      ...extraMeta,
    },
  };
}

function makeSceneImage(id: string, saveId: string): SceneImageRecord {
  return {
    id,
    saveId,
    messageId: '0',
    anchorKind: 'message-end',
    occurrence: 0,
    take: 0,
    turn: 0,
    status: 'done',
    source: 'manual',
    title: '场景图',
    description: '说明',
    intent: '意图',
    scenePrompt: 'prompt',
    sceneNegative: '',
    characters: ['旅人'],
    rating: 'general',
    positive: 'pos',
    negative: 'neg',
    model: 'nai-v4',
    params: {},
    createdAt: 1000,
  };
}

beforeEach(async () => {
  configurePackPolicy({ strictPackVerification: false, officialPackSigningPublicKeyB64: '' });
  installRuntimePack(undefined, false);
  installContentRegistry({ ...EMPTY_REGISTRY });
  invalidateAllDirectContexts();
  await clearAllData();
  await Dexie.delete(TURN_FLOORS_DB);
  await Dexie.delete(TURN_PREFS_DB);
});

afterEach(async () => {
  configurePackPolicy({ strictPackVerification: false, officialPackSigningPublicKeyB64: '' });
  installRuntimePack(undefined, false);
  installContentRegistry({ ...EMPTY_REGISTRY });
  invalidateAllDirectContexts();
  await clearAllData();
  await Dexie.delete(TURN_FLOORS_DB);
  await Dexie.delete(TURN_PREFS_DB);
});

describe('P0-1 / P2-5: floor-backup 受保护补丁净化、校验与插件列表保留', () => {
  it('导出旧受保护楼层时自动剥离未脱敏 SettingLine[]，导入含未脱敏补丁的受保护备份直接拒绝', async () => {
    const store = new FloorStore(TURN_FLOORS_DB);
    try {
      const legacyLeakedPatch: PresetPatch = {
        id: 'official-preset',
        version: 'v1',
        values: {
          temperature: 0.85,
          writingRules: [
            { id: 'official-rule-1', enabled: true, text: '绝密官方文风设定明文' },
            { id: 'user-rule-1', enabled: true, text: '玩家新增规则' },
          ],
        },
        entries: [
          { id: 'e1', group: 'daily', change: { enabled: false, content: '泄露的条目正文' } },
        ],
      };
      await store.start(
        'card-1',
        makeFloorData({
          runtime: {
            request: { messages: [] },
            presetSnapshot: {
              protected: true,
              name: '官方预设',
              model: 'generic',
              enabled: [],
              explicit: false,
              patch: legacyLeakedPatch,
            },
          },
        }),
      );
      await store.annotate('card-1', { headId: '0', revision: 0 }, (notes) => {
        notes.enabledPluginIds = ['plugin.shop', 'plugin.shop', 'plugin.map'];
      });

      const exported = await exportFloorBackup(store, 'card-1');
      expect(exported).not.toContain('绝密官方文风设定明文');
      expect(exported).not.toContain('泄露的条目正文');
      const parsedExport = JSON.parse(exported);
      expect(
        parsedExport.payload.floors[0].data.runtime.presetSnapshot.patch.values.temperature,
      ).toBe(0.85);
      expect(
        parsedExport.payload.floors[0].data.runtime.presetSnapshot.patch.values.writingRules,
      ).toBeUndefined();
      expect(
        parsedExport.payload.floors[0].data.runtime.presetSnapshot.patch.entries[0].change,
      ).toEqual({
        enabled: false,
      });

      // 导入恢复后保留去重后的 enabledPluginIds（供「待重确认/缺插件」引导，不自动授权限）
      const restoredId = await importFloorBackup(store, exported);
      const restored = await store.read(restoredId);
      expect(restored?.notes?.enabledPluginIds).toEqual(['plugin.shop', 'plugin.map']);

      // 篡改或未净化的受保护备份含 SettingLine[] 时必须被 validate 拒绝
      const tampered = JSON.parse(exported);
      tampered.payload.floors[0].data.runtime.presetSnapshot.patch.values.writingRules = [
        { id: 'official-rule-1', enabled: true, text: '官方默认明文' },
      ];
      await expect(importFloorBackup(store, JSON.stringify(tampered))).rejects.toThrow(
        /未脱敏官方设定/,
      );
    } finally {
      store.close();
    }
  });

  it('恢复楼层备份时同步校验并重映射 notes.pluginNotesArchive 的 floorId 与 consumedBy', async () => {
    const store = new FloorStore(TURN_FLOORS_DB);
    try {
      await store.start('card-archive', makeFloorData());
      await store.commit(
        'card-archive',
        { headId: '0', revision: 0 },
        '0',
        'floor-a',
        makeFloorData({ text: '第一楼' }),
      );
      await store.commit(
        'card-archive',
        { headId: 'floor-a', revision: 1 },
        'floor-a',
        'floor-b',
        makeFloorData({ text: '第二楼' }),
      );
      await store.annotate('card-archive', { headId: 'floor-b', revision: 2 }, (notes) => {
        notes.pluginNotesArchive = [
          {
            id: 'note-1',
            pluginId: 'plugin.shop',
            floorId: 'floor-a',
            text: '一次性提示',
            consumedBy: ['floor-b'],
          },
        ];
      });

      const exported = await exportFloorBackup(store, 'card-archive');
      const restoredId = await importFloorBackup(store, exported);
      const restored = (await store.read(restoredId))!;
      const floorA = restored.floors.find((f) => f.data.text === '第一楼')!;
      const floorB = restored.floors.find((f) => f.data.text === '第二楼')!;
      expect(floorA.id).not.toBe('floor-a');
      expect(floorB.id).not.toBe('floor-b');
      expect(restored.notes?.pluginNotesArchive).toEqual([
        {
          id: 'note-1',
          pluginId: 'plugin.shop',
          floorId: floorA.id,
          text: '一次性提示',
          consumedBy: [floorB.id],
        },
      ]);

      // consumedBy 指向不存在的楼层时（即便摘要校验通过）也必须被 parseFloorBackup 拒绝
      await store.annotate('card-archive', { headId: 'floor-b', revision: 2 }, (notes) => {
        notes.pluginNotesArchive = [
          {
            id: 'note-bad',
            pluginId: 'plugin.shop',
            floorId: 'floor-a',
            text: '无效消费引用',
            consumedBy: ['ghost-floor'],
          },
        ];
      });
      const badExport = await exportFloorBackup(store, 'card-archive');
      await expect(importFloorBackup(store, badExport)).rejects.toThrow(
        '插件告知归档消费楼层引用无效',
      );
    } finally {
      store.close();
    }
  });
});

describe('P0-1 / P0-2 / P3-2: purgeProtectedPackPlaintext 与 migrateLegacyContentPacks 跨三库清理', () => {
  it('严格模式下 purgeProtectedPackPlaintext 保留 engineLogs、剥离受保护偏好与楼层明文，并保持楼层可读', async () => {
    const db = getDatabase();
    await db.engineLogs.add({
      saveId: 's1',
      layer: 1,
      ts: 1,
      level: 'info',
      cat: 'llm.request',
      msg: 'secret prompt',
    } as never);
    await db.contentPacks.put({
      packId: 'official-pack',
      packVersion: '1.0.0',
      installedAt: 1,
      source: 'discord',
      encryptedEnvelope: { packId: 'official-pack' } as never,
      ownedBookIds: ['character'],
      ownedPresetIds: ['preset-official'],
      ownedBeautifierRuleIds: ['official-rule-1'],
    });
    await db.beautifierRules.bulkPut([
      { id: 'official-rule-1', name: '官方规则', isBuiltin: false } as never,
      { id: 'user-rule-1', name: '玩家规则', isBuiltin: false } as never,
    ]);

    // 写入受保护偏好中的旧格式明文 SettingLine[]
    const prefDb = new Dexie(TURN_PREFS_DB);
    prefDb.version(1).stores({
      preferences: '[scope+key],scope',
      profiles: '[scope+key],scope',
      imports: '[scope+id],scope',
    });
    const personal = {
      scope: 'official-pack',
      key: 'player',
      patch: {
        id: 'personal',
        version: 'a',
        values: {},
        entries: [{ id: 'user-line', group: 'user', change: { content: '个人编辑' } }],
      },
    };
    await prefDb.table('imports').put({ scope: personal.scope, id: 'personal', name: '个人预设' });
    await prefDb.table('preferences').put(personal);
    await prefDb.table('profiles').put(personal);
    await prefDb.table('preferences').put({
      scope: 'official-pack',
      key: 'default',
      patch: {
        id: 'p1',
        version: 'v1',
        values: {
          temperature: 0.9,
          notesKey: [{ id: 'n1', enabled: true, text: '绝密偏好明文' }],
        },
        entries: [],
      },
    });
    prefDb.close();

    // 写入受保护楼层请求明文与草稿明文
    const store = new FloorStore(TURN_FLOORS_DB);
    try {
      await store.start(
        'card-prot',
        makeFloorData({
          runtime: {
            request: {
              messages: [{ role: 'system', content: '绝密楼层系统提示' }],
              stop: ['STOP'],
            },
            template: { macros: { promptMacro: '绝密宏' } },
            presetSnapshot: {
              protected: true,
              name: '官方',
              model: 'generic',
              enabled: [],
              explicit: false,
              patch: {
                id: 'p1',
                version: 'v1',
                values: { notesKey: [{ id: 'n1', enabled: true, text: '绝密补丁明文' }] },
                entries: [],
              },
            },
          },
        }),
      );
      await store.saveDraft('card-prot', {
        id: 'draft-1',
        parent: '0',
        expected: { headId: '0', revision: 0 },
        input: '试探',
        raw: '草稿正文',
        stage: 'generate',
        runtime: {
          request: { messages: [{ role: 'system', content: '绝密草稿系统提示' }] },
          presetSnapshot: {
            protected: true,
            patch: { id: 'p1', version: 'v1', values: {}, entries: [] },
          },
        },
      });
    } finally {
      store.close();
    }

    configurePackPolicy({ strictPackVerification: true });
    await purgeProtectedPackPlaintext();

    // 用户主动开启的日志应保留，导出时再脱敏。
    expect(await db.engineLogs.count()).toBe(1);
    // ownedBeautifierRuleIds 被清，用户规则保留
    expect((await db.beautifierRules.toArray()).map((r) => r.id)).toEqual(['user-rule-1']);

    // pod-if-turn-preferences 中旧 SettingLine[] 明文已剥离，合法非明文参数保留
    const prefCheck = new Dexie(TURN_PREFS_DB);
    prefCheck.version(1).stores({
      preferences: '[scope+key],scope',
      profiles: '[scope+key],scope',
      imports: '[scope+id],scope',
    });
    const prefRow = await prefCheck.table('preferences').get(['official-pack', 'default']);
    for (const table of ['profiles', 'preferences']) {
      expect(await prefCheck.table(table).get([personal.scope, personal.key])).toEqual(personal);
    }
    prefCheck.close();
    expect(JSON.stringify(prefRow)).not.toContain('绝密偏好明文');
    expect(prefRow.patch.values.temperature).toBe(0.9);

    // pod-if-turn-floors 中请求/宏/草稿明文已清除，且存档仍可正常读取（不报「缺少原始请求」）
    const floorCheck = new FloorStore(TURN_FLOORS_DB);
    try {
      const read = await floorCheck.read('card-prot');
      expect(read).toBeDefined();
      expect(JSON.stringify(read)).not.toContain('绝密楼层系统提示');
      expect(JSON.stringify(read)).not.toContain('绝密宏');
      expect(JSON.stringify(read)).not.toContain('绝密补丁明文');
      const draft = await floorCheck.readDraft('card-prot');
      expect(JSON.stringify(draft)).not.toContain('绝密草稿系统提示');
    } finally {
      floorCheck.close();
    }
  });

  it('migrateLegacyContentPacks 锁包时补清历史无标签 pod-if-turn-floors requests/drafts 且保留存档可读', async () => {
    const db = getDatabase();
    await db.contentPacks.put({
      packId: 'legacy-pack',
      packVersion: '1.0.0',
      installedAt: 1,
      payload: {
        packId: 'legacy-pack',
        turnPresets: { runtime: { sample: JSON.stringify({ contentId: 'version-hash' }) } },
        packVersion: '1.0.0',
        worldBooks: [],
        presets: [],
        beautifierRules: { rules: [{ id: 'legacy-official-rule', name: '官方', isBuiltin: true }] },
      } as never,
    });

    const store = new FloorStore(TURN_FLOORS_DB);
    try {
      await store.start(
        'card-legacy',
        makeFloorData({
          contentId: 'version-hash',
          runtime: {
            request: { messages: [{ role: 'system', content: '历史无标签受保护提示词' }] },
          },
        }),
      );
      await store.start('other', makeFloorData({ contentId: 'other' }));
      await store.saveDraft('other', {
        id: 'draftB',
        parent: '0',
        expected: { headId: '0', revision: 0 },
        input: '编辑',
        raw: '未保存的回复',
        stage: 'generate',
        runtime: { request: { messages: [{ role: 'system', content: '自建提示' }] } },
      });
      await store.saveDraft('card-legacy', {
        id: 'd-legacy',
        parent: '0',
        expected: { headId: '0', revision: 0 },
        input: '历史输入',
        raw: '历史草稿',
        stage: 'generate',
      });
    } finally {
      store.close();
    }

    await migrateLegacyContentPacks();

    const row = await db.contentPacks.get('legacy-pack');
    expect(row?.source).toBe('legacy-locked');
    expect(row?.ownedBeautifierRuleIds).toEqual(['legacy-official-rule']);

    const checkStore = new FloorStore(TURN_FLOORS_DB);
    try {
      const read = await checkStore.read('card-legacy');
      expect(read).toBeDefined();
      expect(JSON.stringify(read)).not.toContain('历史无标签受保护提示词');
      expect(await checkStore.readDraft('other')).toMatchObject({
        id: 'draftB',
        raw: '未保存的回复',
        runtime: { request: { messages: [{ content: '自建提示' }] } },
      });
      expect(await checkStore.readDraft('card-legacy')).toMatchObject({
        raw: '历史草稿',
        input: '历史输入',
      });
    } finally {
      checkStore.close();
    }
  });
});

describe('P0-3: fixedLore 判据统一与受保护 characterDefinitions.lore 剥离及动态关联', () => {
  it('非严格构建 + 已装受保护包时，createJourney / exportAllData / exportSessionSave 均剥离官方 fixedLore 与 characterDefinitions.lore', async () => {
    const officialBook: WorldBook = {
      id: 'character',
      name: '角色',
      partition: 'character',
      builtIn: true,
      updatedAt: 1,
      entries: [
        {
          uid: 'fated:character/guide',
          name: '向导',
          keys: ['向导'],
          enabled: true,
          content:
            '绝密官方角色档案。<%# char-info-ejs-builder:start %><% const profile = {"characterName":"向导","avatarUrl":"https://example.com/g.png"}; %><%# char-info-ejs-builder:end %>',
          extra: { lore: { audiences: ['story'] } },
        } as never,
        {
          uid: 'fated:character/opening',
          name: '官方开局设定',
          keys: [],
          enabled: true,
          constant: true,
          content: '绝密官方开局固定设定',
          extra: {
            lore: { evaluation: 'onCreate', section: 'fixed', audiences: ['story', 'direct_main'] },
          },
        } as never,
      ],
    };
    const userBook: WorldBook = {
      id: 'user-book',
      name: '玩家书',
      partition: 'character',
      builtIn: false,
      updatedAt: 1,
      entries: [
        {
          uid: 'user:character/ally',
          name: '旅伴',
          keys: ['旅伴'],
          enabled: true,
          content:
            '玩家自建角色档案。<%# char-info-ejs-builder:start %><% const profile = {"characterName":"旅伴","avatarUrl":"https://example.com/a.png"}; %><%# char-info-ejs-builder:end %>',
          extra: { lore: { audiences: ['story'] } },
        } as never,
        {
          uid: 'user:character/opening',
          name: '玩家开局设定',
          keys: [],
          enabled: true,
          constant: true,
          content: '玩家自定义开局固定设定',
          extra: {
            lore: { evaluation: 'onCreate', section: 'fixed', audiences: ['story', 'direct_main'] },
          },
        } as never,
      ],
    };
    installRuntimePack(
      {
        packId: 'prot-pack',
        packVersion: '1.0.0',
        worldBooks: [officialBook],
        characters: [
          {
            id: 'native-hero',
            name: '原生英雄',
            profile: {},
            assets: [],
            past: [],
            lore: '绝密原生角色原文',
          },
        ],
      } as never,
      true,
      { bookIds: ['character'], presetIds: [] },
    );
    installContentRegistry({
      ...EMPTY_REGISTRY,
      characters: [
        {
          id: 'native-hero',
          name: '原生英雄',
          profile: {},
          assets: [],
          past: [],
          lore: '绝密原生角色原文',
        },
      ],
    });

    const defs = legacyCharacterDefinitions([officialBook, userBook]);
    expect(defs.find((d) => d.name === '向导')?.lore).toContain('绝密官方角色档案');

    const saveId = await createJourney({
      character: createDefaultCharacterState({
        id: 'c1',
        saveId: 'save-p03',
        name: '向导',
        level: 1,
      }),
      save: makeSave('save-p03', {
        characterDefinitions: defs,
        enabledWorldBookEntries: [
          'fated:character/guide',
          'fated:character/opening',
          'user:character/ally',
          'user:character/opening',
        ],
      }),
      era: '复兴纪元',
      experienceMode: 'normal',
      destinyPoints: 0,
      events: [],
      worldBooks: [officialBook, userBook],
    });

    const db = getDatabase();
    const persistedSave = (await db.saves.get(saveId))!;
    const persistedChar = (await db.characters.get('c1'))!;
    expect(JSON.stringify(persistedSave)).not.toContain('绝密官方角色档案');
    expect(JSON.stringify(persistedSave)).not.toContain('绝密官方开局固定设定');
    expect(persistedSave.metadata.fixedLore?.['user:character/opening']?.text).toContain(
      '玩家自定义开局固定设定',
    );
    expect(JSON.stringify(persistedChar)).not.toContain('绝密官方角色档案');
    // 玩家自定义角色 lore 保留，官方角色保留 loreEntry 引用
    const officialDef = persistedSave.metadata.characterDefinitions?.find((d) => d.name === '向导');
    const userDef = persistedSave.metadata.characterDefinitions?.find((d) => d.name === '旅伴');
    expect(officialDef?.lore).toBeUndefined();
    expect(officialDef?.loreEntry).toBe('fated:character/guide');
    expect(userDef?.lore).toContain('玩家自建角色档案');

    // 运行期通过内存内容包世界书动态关联 loreEntry；原生角色则从内存 registry 动态回填 lore
    const resolved = resolveCharacterLoreLinks(
      [officialDef!, { id: 'native-hero', name: '原生英雄', profile: {}, assets: [], past: [] }],
      [officialBook],
    );
    expect(resolved[0].loreEntry).toBe('fated:character/guide');
    expect(resolved[1].lore).toBe('绝密原生角色原文');

    // prepareTurnCharacterDefinitions 在受保护态下 toFreeze 也不带官方 lore
    const prepared = prepareTurnCharacterDefinitions({
      frozen: undefined,
      books: [officialBook, userBook],
      nsfwEnabled: true,
    });
    expect(prepared.toFreeze.find((d) => d.name === '向导')?.lore).toBeUndefined();
    expect(prepared.toFreeze.find((d) => d.name === '旅伴')?.lore).toContain('玩家自建角色档案');

    // 导出全库备份与单存档备份均不含官方明文
    const full = await exportAllData();
    expect(JSON.stringify(full)).not.toContain('绝密官方角色档案');
    const session = await exportSessionSave(saveId);
    expect(JSON.stringify(session)).not.toContain('绝密官方角色档案');
    const imported = await importSessionSave(session);
    expect(JSON.stringify(await db.saves.get(imported.saveId))).not.toContain('绝密官方角色档案');
  });
});

describe('P1-7: 美化规则整库导入导出隔离与锁包态 ownedBeautifierRuleIds 识别', () => {
  it('exportAllData 与 importAllData 过滤官方保留美化规则并强置 isBuiltin: false', async () => {
    installRuntimePack(undefined, true, {
      bookIds: [],
      presetIds: [],
      beautifierRuleIds: ['pack-locked-rule'],
    });
    expect(isReservedOfficialBeautifierRuleId('pack-locked-rule')).toBe(true);

    const db = getDatabase();
    await db.beautifierRules.bulkPut([
      { id: 'builtin-dialogue-card', name: '劫持对话卡', isBuiltin: false } as never,
      { id: 'pack-locked-rule', name: '锁包官方规则', isBuiltin: false } as never,
      { id: 'user-safe-rule', name: '用户美化', isBuiltin: false } as never,
    ]);

    const exported = await exportAllData();
    expect(exported.beautifierRules.map((r) => r.id)).toEqual(['user-safe-rule']);

    await importAllData({
      ...exported,
      beautifierRules: [
        { id: 'builtin-dialogue-card', name: '劫持', isBuiltin: false } as never,
        { id: 'pack-locked-rule', name: '劫持锁包', isBuiltin: false } as never,
        { id: 'fake-builtin', name: '伪造内置', isBuiltin: true } as never,
        { id: 'user-imported', name: '玩家规则', isBuiltin: false } as never,
      ],
    });

    const rows = await db.beautifierRules.toArray();
    expect(rows.map((r) => ({ id: r.id, isBuiltin: r.isBuiltin }))).toEqual([
      { id: 'user-imported', isBuiltin: false },
    ]);
  });
});

describe('P1-8: importAllData 豁免 pod-if-turn-floors 现存原卡存档媒体', () => {
  it('导入旧档整库备份时保留原卡楼层存档的 sceneImages / sceneImageBlobs / characterAppearances', async () => {
    const floorStore = new FloorStore(TURN_FLOORS_DB);
    try {
      await floorStore.start('card-live-1', makeFloorData());
    } finally {
      floorStore.close();
    }

    const floorBlob = new Blob(['floor-img-bytes'], { type: 'image/png' });
    await saveSceneImage(makeSceneImage('img-floor', 'card-live-1'), floorBlob);
    await saveCharacterAppearance({
      key: 'card-live-1:旅人',
      saveId: 'card-live-1',
      name: '旅人',
      updatedAt: 1000,
      patch: { outfit: '斗篷' },
    });

    // 非楼层旧档的媒体应照常被整库导入替换
    await saveSceneImage(makeSceneImage('img-legacy', 'legacy-save-1'), new Blob(['old']));
    await saveCharacterAppearance({
      key: 'legacy-save-1:旧主角',
      saveId: 'legacy-save-1',
      name: '旧主角',
      updatedAt: 1000,
      patch: { outfit: '旧衣' },
    });

    const emptyBackup = await exportAllData();
    await importAllData({
      ...emptyBackup,
      sceneImages: [],
      characterAppearances: [],
    });

    // 原卡存档的插画记录、字节与角色外貌完好无损
    expect((await getSceneImages('card-live-1')).map((r) => r.id)).toEqual(['img-floor']);
    expect(await getSceneImageBlob('img-floor')).toBeDefined();
    expect((await getCharacterAppearances('card-live-1')).map((r) => r.key)).toEqual([
      'card-live-1:旅人',
    ]);
    // 旧档媒体已被正常清空
    expect(await getSceneImages('legacy-save-1')).toEqual([]);
    expect(await getCharacterAppearances('legacy-save-1')).toEqual([]);
  });
});

describe('P1-12: direct-context-session 长度校验与跨恢复内存失效', () => {
  const msg = (id: string, role: 'user' | 'assistant', content: string): ChatMessage => ({
    id,
    saveId: 'save-dc',
    role,
    content,
    turn: 1,
    timestamp: 1000,
  });

  const frame = (history: ChatMessage[]) => ({
    prefix: [{ role: 'system' as const, content: 'sys' }],
    history: history.map((m) => ({ role: m.role, content: m.content })),
    sections: { world: 'v1' },
  });

  it('恢复较新备份（currentSource.length > previous.source.length）触发 history_changed 重建，不丢中间回合', async () => {
    const h1 = [msg('m1', 'user', '第一轮'), msg('m2', 'assistant', '第一轮回复')];
    const t1 = await prepareDirectContext({
      saveId: 'save-dc',
      signature: 'sig',
      frame: frame(h1),
      playerInput: '第二轮',
      turnContext: {},
      history: h1,
      outputBudget: 500,
    });
    await acceptDirectContext(t1, {
      acceptedMessages: [msg('m3', 'user', '第二轮'), msg('m4', 'assistant', '第二轮回复')],
    });

    // 模拟同标签页恢复了包含 3 轮的较新备份（前缀 m1..m4 完全一致，但多了 m5..m6）
    const newerHistory = [
      ...h1,
      msg('m3', 'user', '第二轮'),
      msg('m4', 'assistant', '第二轮回复'),
      msg('m5', 'user', '第三轮'),
      msg('m6', 'assistant', '第三轮回复'),
    ];
    const t2 = await prepareDirectContext({
      saveId: 'save-dc',
      signature: 'sig',
      frame: frame(newerHistory),
      playerInput: '第四轮',
      turnContext: {},
      history: newerHistory,
      outputBudget: 500,
    });
    expect(t2.rebaseReason).toBe('history_changed');
    expect(t2.messages.some((m) => (m.content ?? '').includes('第三轮回复'))).toBe(true);
  });

  it('importAllData / deleteSaveSlot / clearAllData 同步失效内存中的 direct-context-session', async () => {
    await saveSaveSlot(makeSave('save-dc'));
    await saveCharacter(
      createDefaultCharacterState({ id: 'c-dc', saveId: 'save-dc', name: '旅人' }),
    );
    const h1 = [msg('m1', 'user', '第一轮'), msg('m2', 'assistant', '第一轮回复')];
    const t1 = await prepareDirectContext({
      saveId: 'save-dc',
      signature: 'sig',
      frame: frame(h1),
      playerInput: '第二轮',
      turnContext: {},
      history: h1,
      outputBudget: 500,
    });
    await acceptDirectContext(t1, {
      acceptedMessages: [msg('m3', 'user', '第二轮'), msg('m4', 'assistant', '第二轮回复')],
    });

    // deleteSaveSlot 失效内存缓存
    await deleteSaveSlot('save-dc');
    const afterDelete = await prepareDirectContext({
      saveId: 'save-dc',
      signature: 'sig',
      frame: frame([...h1, msg('m3', 'user', '第二轮'), msg('m4', 'assistant', '第二轮回复')]),
      playerInput: '续写',
      turnContext: {},
      history: [...h1, msg('m3', 'user', '第二轮'), msg('m4', 'assistant', '第二轮回复')],
      outputBudget: 500,
    });
    expect(afterDelete.rebaseReason).toBe('missing_session');

    // importAllData 同样失效内存缓存
    await acceptDirectContext(afterDelete, {
      acceptedMessages: [msg('m5', 'user', '续写'), msg('m6', 'assistant', '续写回复')],
    });
    const backup = await exportAllData();
    await importAllData(backup);
    const afterImport = await prepareDirectContext({
      saveId: 'save-dc',
      signature: 'sig',
      frame: frame([
        ...h1,
        msg('m3', 'user', '第二轮'),
        msg('m4', 'assistant', '第二轮回复'),
        msg('m5', 'user', '续写'),
        msg('m6', 'assistant', '续写回复'),
      ]),
      playerInput: '再续',
      turnContext: {},
      history: [
        ...h1,
        msg('m3', 'user', '第二轮'),
        msg('m4', 'assistant', '第二轮回复'),
        msg('m5', 'user', '续写'),
        msg('m6', 'assistant', '续写回复'),
      ],
      outputBudget: 500,
    });
    expect(afterImport.rebaseReason).toBe('missing_session');
  });
});

describe('授权包清理与导入的边界', () => {
  it('整库导入末段写入失败时，脱敏导出排除的工坊内容也能完整保留', async () => {
    const db = getDatabase();
    configurePackPolicy({ strictPackVerification: true });
    await db.workshopProjects.put({ id: 'X', name: '原始项目' } as never);
    await db.worldBooks.put({
      id: 'workshop:X',
      partition: 'creative_workshop',
      entries: [],
    } as never);
    await db.beautifierRules.put({ id: 'workshop-rule:X:r1' } as never);
    const rows = () =>
      Promise.all([
        db.workshopProjects.toArray(),
        db.worldBooks.toArray(),
        db.beautifierRules.toArray(),
      ]);
    const original = await rows();
    const backup = await exportAllData();
    expect(backup.workshopProjects).toEqual([]);
    await expect(importAllData({ ...backup, pluginKv: [{} as never] })).rejects.toThrow();
    expect(await rows()).toEqual(original);
  });
  it('旧版创角背景缺失标识时可继续启动清理', async () => {
    configurePackPolicy({ strictPackVerification: true });
    const db = getDatabase();
    await db.createPresets.put({
      id: 'legacy',
      name: '保留',
      data: { background: { description: '历史正文' } },
    } as never);
    await purgeProtectedPackPlaintext();
    expect(await db.createPresets.get('legacy')).toMatchObject({
      name: '保留',
      data: { background: { description: '' } },
    });
  });
  it('原工坊书、改名后的条目和裸条目数组均不能再投稿', () => {
    const book = {
      id: 'workshop:X',
      partition: 'creative_workshop',
      entries: [{ uid: 'workshop.x:creative_workshop/one' }],
    };
    expect(validateCustomWorldBookImport(book).ok).toBe(false);
    for (const value of [book, { entries: book.entries }, book.entries])
      expect(validateWorkshopSubmissionPayload(value).ok).toBe(false);
  });
});
