/**
 * @vitest-environment jsdom
 *
 * round2-protection-compat.test.ts — 第二轮安全与兼容性修复回归测试
 *
 * 覆盖：
 * - 创意工坊下载内容纳入保护（世界书 / 美化规则 / 备份导出 / 锁包隐藏 / 登出与卸载清理）
 * - 便携版（protected && !strict）引擎日志脱敏与世界书只读对齐
 * - 创角草稿与预设受保护字段脱敏、锁包清理、NSFW 过滤与自定义条目分类锁定
 * - 历史迁移（worldbook-migration / beautifier-migration）严格态隔离与工坊保护
 * - 工坊社交账号绑定与 Discord 换号/登出清理
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { mount, flushPromises } from '@vue/test-utils';
import 'fake-indexeddb/auto';
import {
  clearAllData,
  exportAllData,
  getDatabase,
  importAllData,
  initializeDatabase,
  purgeProtectedPackPlaintext,
  saveCreatePreset,
} from '../../../src/core/persistence/database';
import { exportSessionSave } from '../../../src/core/persistence/session-backup';
import {
  configurePackPolicy,
  isProtectedFixedLoreKey,
  isWorkshopBeautifierRuleId,
  shouldRedactProtectedDebugExports,
  validateCustomWorldBookImport,
  validateWorkshopSubmissionRegex,
} from '../../../src/core/content/pack-policy-runtime';
import {
  installRuntimePack,
  isProtectedContentInstalled,
} from '../../../src/core/content/pack-runtime';
import { sanitizeCharacterStateDefinition } from '../../../src/core/character/character-definitions';
import type { ContentPack } from '../../../src/core/types/types-content';
import type {
  BeautifierRule,
  CharacterState,
  SaveSlot,
  WorldBook,
} from '../../../src/core/types/types';
import { useWorldBookStore } from '../../../src/ui/stores/worldbook-store';
import { useBeautifierStore } from '../../../src/ui/stores/beautifier-store';
import { useWorkshopStore } from '../../../src/ui/stores/workshop-store';
import { useCreateStore, WIZARD_DRAFT_KEY } from '../../../src/ui/stores/create-store';
import { useSettingsStore } from '../../../src/ui/stores/settings-store';
import { setContentRegistry, useContentStore } from '../../../src/ui/stores/content-store';
import { migrateWorldBooksToDexie } from '../../../src/ui/stores/worldbook-migration';
import {
  BUILTIN_OVERRIDES_KEY,
  BUILTIN_OVERRIDES_MIGRATED_FLAG_KEY,
  migrateBeautifierRulesToDexie,
} from '../../../src/ui/stores/beautifier-migration';
import {
  useWorkshopSocialStore,
  WORKSHOP_AUTH_STORAGE_KEY,
} from '../../../src/ui/stores/workshop-social-store';
import { setWorkshopConfig } from '../../../src/ui/lib/workshop-client';
import { discordAuthRevision, discordSession } from '../../../src/ui/lib/discord-auth-client';
import BackgroundList from '../../../src/ui/components/create/BackgroundList.vue';
import SelectableCard from '../../../src/ui/components/create/SelectableCard.vue';
import CustomItemForm from '../../../src/ui/components/create/CustomItemForm.vue';

function makePack(): ContentPack {
  return {
    formatVersion: 1,
    packId: 'official-test-pack',
    packVersion: '1.0.0',
    worldBooks: [
      {
        id: 'world_setting',
        name: '官方世界书',
        partition: 'world_setting',
        builtIn: true,
        entries: [
          {
            uid: 'fated:world_setting/secret',
            name: '机密设定',
            content: '机密正文',
            enabled: true,
            key: [],
            keysecondary: [],
            selectiveLogic: 0,
            order: 1,
            position: 0,
          },
        ],
      },
    ],
    beautifierRules: {
      version: 1,
      rules: [
        {
          id: 'pack-rule-1',
          name: '官方美化规则',
          scope: 'maintext',
          pattern: 'a',
          flags: 'g',
          replacement: 'b',
          enabled: true,
          order: 1,
          isBuiltin: true,
        },
      ],
    },
  };
}

function makeWorkshopBook(projectId = 'mod1'): WorldBook {
  return {
    id: `workshop:${projectId}`,
    name: '工坊扩展书',
    partition: 'creative_workshop',
    builtIn: false,
    entries: [
      {
        uid: `workshop.${projectId}:creative_workshop/e1`,
        name: '工坊条目',
        content: '工坊受保护正文',
        enabled: true,
        key: ['工坊'],
        keysecondary: [],
        selectiveLogic: 0,
        order: 10,
        position: 0,
      },
    ],
  };
}

function makeWorkshopRule(projectId = 'mod1'): BeautifierRule {
  return {
    id: `workshop-rule:${projectId}:r1`,
    name: '工坊美化',
    scope: 'maintext',
    pattern: '<tag>',
    flags: 'g',
    replacement: '<div>',
    enabled: true,
    order: 1,
    isBuiltin: false,
  };
}

function makeJwt(sub: string, expOffsetSec = 3600): string {
  const encode = (obj: object) =>
    Buffer.from(JSON.stringify(obj))
      .toString('base64')
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '');
  const exp = Math.floor(Date.now() / 1000) + expOffsetSec;
  return `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode({ sub, username: 'u', exp })}.sig`;
}

beforeEach(async () => {
  setActivePinia(createPinia());
  configurePackPolicy({ strictPackVerification: false, officialPackSigningPublicKeyB64: '' });
  installRuntimePack(undefined, false);
  discordSession.value = null;
  discordAuthRevision.value = 0;
  localStorage.clear();
  await clearAllData();
  await initializeDatabase();
});

afterEach(async () => {
  configurePackPolicy({ strictPackVerification: false, officialPackSigningPublicKeyB64: '' });
  installRuntimePack(undefined, false);
  discordSession.value = null;
  localStorage.clear();
  vi.restoreAllMocks();
});

describe('便携版策略与工坊校验收口', () => {
  it('便携版（protected && !strict）同样启用引擎调试日志脱敏', () => {
    expect(shouldRedactProtectedDebugExports()).toBe(false);
    installRuntimePack(makePack(), true);
    expect(shouldRedactProtectedDebugExports()).toBe(true);
  });

  it('validateCustomWorldBookImport 与 validateWorkshopSubmissionRegex 拦截工坊保留标识', () => {
    expect(validateCustomWorldBookImport({ id: 'workshop:mod1', entries: [] }).ok).toBe(false);
    expect(
      validateCustomWorldBookImport({ id: 'my-book', partition: 'creative_workshop', entries: [] })
        .ok,
    ).toBe(false);
    expect(
      validateCustomWorldBookImport({
        id: 'my-book',
        entries: [{ uid: 'workshop.mod1:creative_workshop/e1', content: 'x' }],
      }).ok,
    ).toBe(false);
    expect(
      validateCustomWorldBookImport({
        id: 'my-book',
        entries: [{ uid: 'user:world_setting/a', sourceUid: 'workshop.mod1:creative_workshop/e1' }],
      }).ok,
    ).toBe(false);
    expect(isWorkshopBeautifierRuleId('workshop-rule:mod1:r1')).toBe(true);
    expect(
      validateWorkshopSubmissionRegex([{ id: 'workshop-rule:mod1:r1', findRegex: 'x' }]).ok,
    ).toBe(false);
  });
});

describe('锁包隐藏工坊内容、卸载/登出清理与备份隔离', () => {
  it('锁包期间隐藏工坊世界书、美化规则与项目列表，解锁恢复；purgeAllInstalledProjects 彻底清空', async () => {
    const db = getDatabase();
    await db.worldBooks.put(makeWorkshopBook('mod1'));
    await db.beautifierRules.put(makeWorkshopRule('mod1'));
    await db.workshopProjects.put({
      id: 'mod1',
      rootProjectId: 'mod1',
      name: '工坊项目',
      description: '',
      version: '1.0.0',
      authorName: 'A',
      tags: [],
      downloadUrl: 'https://example.com/mod1.zip',
      fileSize: 1024,
      installState: 'installed',
      installedVersion: '1.0.0',
      installedAt: 1,
      fetchedAt: 1,
      droppedNotes: [],
      updatedAt: 1,
    });

    installRuntimePack(makePack(), true);
    const wb = useWorldBookStore();
    const beaut = useBeautifierStore();
    const ws = useWorkshopStore();
    await wb.hydrate();
    await beaut.hydrate();
    await ws.hydrate();

    // 解锁态可见
    expect(wb.books.some((b) => b.id === 'workshop:mod1')).toBe(true);
    expect(beaut.userRules.some((r) => r.id === 'workshop-rule:mod1:r1')).toBe(true);
    expect(ws.projects.some((p) => p.id === 'mod1')).toBe(true);

    // 自定义写入通道拒绝工坊标识
    await expect(wb.upsertCustomBook(makeWorkshopBook('mod2'))).rejects.toThrow();

    // 锁包态隐藏
    installRuntimePack(undefined, true);
    expect(wb.books.some((b) => b.id === 'workshop:mod1')).toBe(false);
    expect(beaut.userRules.some((r) => r.id === 'workshop-rule:mod1:r1')).toBe(false);
    expect(ws.projects).toEqual([]);

    // 彻底清理
    await ws.purgeAllInstalledProjects();
    expect(await db.workshopProjects.count()).toBe(0);
    expect(await db.worldBooks.get('workshop:mod1')).toBeUndefined();
    expect(await db.beautifierRules.get('workshop-rule:mod1:r1')).toBeUndefined();
  });

  it('受保护态全量/单存档备份剥离工坊项目、工坊书、工坊规则、workshop.* fixedLore/definition.lore 及 sceneImages 提示词', async () => {
    const db = getDatabase();
    await db.worldBooks.put(makeWorkshopBook('mod1'));
    await db.beautifierRules.put(makeWorkshopRule('mod1'));
    await db.workshopProjects.put({
      id: 'mod1',
      rootProjectId: 'mod1',
      name: '工坊项目',
      description: '',
      version: '1.0.0',
      authorName: 'A',
      tags: [],
      downloadUrl: 'https://example.com/mod1.zip',
      fileSize: 1024,
      installState: 'installed',
      installedVersion: '1.0.0',
      installedAt: 1,
      fetchedAt: 1,
      droppedNotes: [],
      updatedAt: 1,
    });
    const save: SaveSlot = {
      id: 'save-1',
      slot: 1,
      name: '测试档',
      createdAt: 1,
      updatedAt: 1,
      activeSnapshotId: null,
      metadata: {
        characterName: '测试角色',
        userName: '玩家',
        gameStartTime: '0488-01-01',
        totalTurns: 0,
        fixedLore: {
          'workshop.mod1:creative_workshop/e1': {
            text: '工坊机密',
            sourceHash: 'h',
            definitionSources: {},
          },
          'user:world_setting/mine': {
            text: '自建条目',
            sourceHash: 'h2',
            definitionSources: {},
          },
        },
        characterDefinitions: [
          {
            id: 'legacy:workshop:mod1:workshop.mod1:creative_workshop/c1',
            name: '工坊角色',
            profile: {},
            lore: '工坊角色机密设定',
            loreEntry: 'workshop.mod1:creative_workshop/c1',
            assets: [],
            past: [],
          },
        ],
      },
    };
    const char: CharacterState = {
      id: 'c1',
      saveId: 'save-1',
      type: 'npc',
      name: '工坊角色',
      level: 1,
      definition: {
        id: 'legacy:workshop:mod1:workshop.mod1:creative_workshop/c1',
        name: '工坊角色',
        profile: {},
        lore: '工坊角色机密设定',
        loreEntry: 'workshop.mod1:creative_workshop/c1',
        assets: [],
        past: [],
      },
    } as unknown as CharacterState;
    await db.saves.put(save);
    await db.characters.put(char);
    await db.sceneImages.put({
      id: 'img-1',
      saveId: 'save-1',
      title: '测试插画',
      status: 'done',
      positive: 'secret dialect quality suffix',
      negative: 'secret dialect negative',
      createdAt: 1,
      updatedAt: 1,
    } as any);

    installRuntimePack(makePack(), true);
    expect(isProtectedFixedLoreKey('workshop.mod1:creative_workshop/e1')).toBe(true);
    expect(sanitizeCharacterStateDefinition(char).definition?.lore).toBeUndefined();

    const full = await exportAllData();
    expect(full.workshopProjects).toEqual([]);
    expect(full.worldBooks.some((b) => b.id === 'workshop:mod1')).toBe(false);
    expect(full.beautifierRules.some((r) => r.id === 'workshop-rule:mod1:r1')).toBe(false);
    expect(full.saves[0].metadata.fixedLore).toEqual({
      'user:world_setting/mine': { text: '自建条目', sourceHash: 'h2', definitionSources: {} },
    });
    expect(full.saves[0].metadata.characterDefinitions?.[0].lore).toBeUndefined();
    expect(full.characters[0].definition?.lore).toBeUndefined();
    expect(full.sceneImages[0].positive).toBe('');
    expect(full.sceneImages[0].negative).toBe('');

    const session = await exportSessionSave('save-1');
    expect(session.sceneImages[0].positive).toBe('');
    expect(session.sceneImages[0].negative).toBe('');

    // importAllData 在受保护态下不灌入备份中夹带的工坊内容
    await importAllData({
      ...full,
      worldBooks: [makeWorkshopBook('rogue')],
      beautifierRules: [makeWorkshopRule('rogue')],
      workshopProjects: [
        {
          id: 'rogue',
          rootProjectId: 'rogue',
          name: '偷渡工坊',
          description: '',
          version: '1',
          authorName: 'x',
          tags: [],
          downloadUrl: 'https://example.com/rogue.zip',
          fileSize: 512,
          installState: 'installed',
          installedVersion: '1',
          installedAt: 1,
          fetchedAt: 1,
          droppedNotes: [],
          updatedAt: 1,
        },
      ],
    });
    expect(await db.worldBooks.get('workshop:rogue')).toBeUndefined();
    expect(await db.beautifierRules.get('workshop-rule:rogue:r1')).toBeUndefined();
    expect(await db.workshopProjects.toCollection().primaryKeys()).toEqual(['mod1']);
    expect(await db.worldBooks.get('workshop:mod1')).toBeDefined();
    expect(await db.beautifierRules.get('workshop-rule:mod1:r1')).toBeDefined();
  });

  it('W2-P1-17: 受保护包未解锁时 refreshPresetRules 不提前置位 beautifierBuiltinOverridesMigratedAt', async () => {
    installRuntimePack(undefined, true);
    const settings = useSettingsStore();
    settings.settings[BUILTIN_OVERRIDES_KEY] = ['pack-rule-1'];
    delete (settings.settings as Record<string, unknown>)[BUILTIN_OVERRIDES_MIGRATED_FLAG_KEY];

    const beaut = useBeautifierStore();
    await beaut.refreshPresetRules(new Set(), new Set(), new Set(), [
      {
        id: 'placeholder-rule',
        name: '占位',
        scope: 'maintext',
        pattern: 'x',
        flags: 'g',
        replacement: 'y',
        enabled: false,
        order: 1,
        isBuiltin: true,
      },
    ]);
    expect(
      (settings.settings as Record<string, unknown>)[BUILTIN_OVERRIDES_MIGRATED_FLAG_KEY],
    ).toBeUndefined();
  });
});

describe('创角受保护草稿/预设脱敏、锁包清理与 UI 组件', () => {
  it('切到受保护包后，未再编辑的缓存快照也按最新策略落盘', async () => {
    await useContentStore().hydratePackState();
    const store = useCreateStore();
    store.addEquipment({
      id: 'eq_public',
      name: '测试装备',
      category: 'equipment',
      type: '武器',
      rarity: 'common',
      tag: [],
      effect: {},
      description: '目录中的说明',
      cost: 1,
    });
    const description = () =>
      JSON.parse(localStorage.getItem(WIZARD_DRAFT_KEY)!).equipments[0].description;
    store.autoSaveDraft();
    expect(description()).toBe('目录中的说明');
    installRuntimePack(makePack(), true);
    store.autoSaveDraft();
    expect(description()).toBe('');
    expect(store.getCurrentPresetData().equipments[0].description).toBe('');
    store.$dispose();
  });

  it('W2-P0-2 & W2-P1-5: 受保护态草稿与预设剥离非自制目录/背景原文与基准快照，锁包瞬间清空内存目录', async () => {
    // 先完成空库水合，避免单独运行时 initContent 的首次水合覆盖下方注入的保护状态。
    await useContentStore().hydratePackState();
    setContentRegistry({
      catalog: {
        difficulties: [{ id: 'normal', label: '普通', points: 1000 }],
        raceCosts: { 人类: 0 },
        identityCosts: { 平民: 0 },
        startLocations: [{ label: '雾港', value: '雾港' }],
        backgrounds: [
          {
            id: 'bg_official',
            name: '官方背景',
            description: '官方简介<nsfw>露骨段</nsfw>',
            fullText: '绝密官方开局提示词全文',
          },
        ],
        equipmentPool: [
          {
            id: 'eq_official',
            name: '官方圣剑',
            category: 'equipment',
            type: '武器',
            rarity: 'epic',
            tag: ['长剑'],
            effect: { 斩击: '机密数值说明' },
            description: '官方装备详细描述',
            cost: 100,
          },
        ],
        itemPool: [],
        skillPool: [],
      },
      locations: undefined,
      bloodlines: undefined,
      namePools: undefined,
      markers: undefined,
      branding: { era: '测试纪元' },
      imageDialects: undefined,
      randomEvents: undefined,
      remoteAssets: undefined,
      mapPack: undefined,
    });
    installRuntimePack(makePack(), true);

    const store = useCreateStore();
    await store.initContent(true);
    expect(isProtectedContentInstalled()).toBe(true);
    expect(store.startLocation).toBe('雾港');
    expect(store.startLocation).not.toContain('奥古斯提姆');

    store.selectCatalogItem(store.filteredPool[0]);
    store.addEquipment({
      id: 'custom_equipment_12345678',
      name: '自制短刀',
      category: 'equipment',
      type: '武器',
      rarity: 'common',
      tag: ['自制'],
      effect: { 锋利: '+1' },
      description: '玩家自写描述',
      cost: 20,
    });
    store.selectBackground(store.filteredBackgrounds[0]);
    store.setOpeningPromptText('玩家自定义改写开场');
    store.autoSaveDraft();

    const rawDraft = JSON.parse(localStorage.getItem(WIZARD_DRAFT_KEY)!);
    expect(rawDraft.equipments[0].id).toBe('eq_official');
    expect(rawDraft.equipments[0].description).toBe('');
    expect(rawDraft.equipments[0].effect).toEqual({});
    expect(rawDraft.equipments[1].description).toBe('玩家自写描述');
    expect(rawDraft.background.id).toBe('bg_official');
    expect(rawDraft.background.fullText).toBe('');
    expect(rawDraft.background.description).toBe('');
    expect(rawDraft.openingPromptDraftBase).toBeNull();

    // 预设落库同样清洗
    const presetData = store.getCurrentPresetData();
    expect(presetData.equipments[0].description).toBe('');
    expect(presetData.background?.fullText).toBe('');
    await saveCreatePreset({
      id: 'p1',
      name: '测试预设',
      createdAt: 1,
      updatedAt: 1,
      data: JSON.parse(
        JSON.stringify({ id: 'p1', name: '测试预设', createdAt: 1, updatedAt: 1, ...presetData }),
      ),
    });
    const storedPreset = await getDatabase().createPresets.get('p1');
    expect(storedPreset?.data.background?.fullText).toBe('');

    // 锁包瞬间清空内存目录并关闭弹窗
    store.showPresetModal = true;
    installRuntimePack(undefined, true);
    expect(store.showPresetModal).toBe(false);
    expect(store.filteredBackgrounds).toEqual([]);
    expect(store.filteredPool).toEqual([]);
    expect(store.selectedBackground?.fullText).toBe('');
  });

  it('W2-P2-13 & W2-P2-15: BackgroundList/SelectableCard 剥离 NSFW 标签，CustomItemForm 编辑态锁定分类', async () => {
    const settings = useSettingsStore();
    settings.settings.nsfwContent = false;

    const bgWrapper = mount(BackgroundList, {
      props: {
        backgrounds: [
          {
            id: 'b1',
            name: '标题<nsfw>秘密</nsfw><sfw>公开</sfw>',
            description: '前文<nsfw>禁区</nsfw><sfw>安全</sfw>',
            fullText: '',
          },
        ],
        modelValue: null,
        characterRace: '人类',
        characterIdentity: '平民',
        characterLocation: '雾港',
        destinyCoreName: '',
      },
    });
    expect(bgWrapper.text()).toContain('标题公开');
    expect(bgWrapper.text()).toContain('前文安全');
    expect(bgWrapper.text()).not.toContain('秘密');
    expect(bgWrapper.text()).not.toContain('禁区');
    bgWrapper.unmount();

    const cardWrapper = mount(SelectableCard, {
      props: {
        item: {
          id: 'i1',
          name: '道具<nsfw>隐藏</nsfw>',
          category: 'item',
          type: '消耗品',
          rarity: 'common',
          tag: ['标签<nsfw>X</nsfw>'],
          effect: { 效果: '正常<nsfw>禁</nsfw>' },
          description: '说明<sfw>可见</sfw><nsfw>不可见</nsfw>',
          cost: 10,
        },
        selected: false,
      },
    });
    expect(cardWrapper.text()).toContain('说明可见');
    expect(cardWrapper.text()).not.toContain('隐藏');
    expect(cardWrapper.text()).not.toContain('不可见');
    cardWrapper.unmount();

    const formWrapper = mount(CustomItemForm, {
      props: {
        visible: true,
        editItem: {
          id: 'custom_equipment_1',
          name: '铁剑',
          category: 'equipment',
          type: '武器',
          rarity: 'common',
          tag: [],
          effect: {},
          description: 'd',
          cost: 10,
        },
      },
      global: { stubs: { teleport: true } },
    });
    await flushPromises();
    const itemBtn = formWrapper.findAll('button').find((b) => b.text().trim() === '道具');
    expect(itemBtn?.attributes('disabled')).toBeDefined();
    formWrapper.unmount();
  });
});

describe('历史迁移隔离（W2-P0-5）与工坊社交账号绑定（W2-P1-4）', () => {
  it('严格模式下世界书与美化迁移过滤官方保留项、保护已装工坊项并规范化 user: UID', async () => {
    configurePackPolicy({ strictPackVerification: true });
    const db = getDatabase();
    await db.worldBooks.put(makeWorkshopBook('mod1'));
    await db.beautifierRules.put(makeWorkshopRule('mod1'));

    const settings: Record<string, unknown> = {
      worldBooks: [
        {
          id: 'world_setting',
          name: '旧内置书',
          partition: 'world_setting',
          builtIn: true,
          entries: [],
        },
        makeWorkshopBook('mod1'),
        {
          id: 'my_legacy_book',
          name: '玩家旧书',
          partition: 'world_setting',
          builtIn: false,
          entries: [
            {
              uid: 'legacy_plain_1',
              name: '自定义设定',
              content: '玩家自写',
              enabled: true,
              key: [],
              keysecondary: [],
              selectiveLogic: 0,
              order: 1,
              position: 0,
            },
          ],
        },
      ],
      beautifierRules: [
        {
          id: 'builtin-dialogue-card',
          name: '旧官方规则',
          scope: 'maintext',
          pattern: 'a',
          flags: 'g',
          replacement: 'b',
          enabled: true,
          order: 1,
          isBuiltin: true,
        },
        makeWorkshopRule('mod1'),
        {
          id: 'my-custom-rule',
          name: '玩家规则',
          scope: 'maintext',
          pattern: 'x',
          flags: 'g',
          replacement: 'y',
          enabled: true,
          order: 2,
          isBuiltin: false,
        },
      ],
    };

    const wbOut = await migrateWorldBooksToDexie({ settings, persistSettings: () => {} });
    expect(wbOut.status).toBe('migrated');
    expect(await db.worldBooks.get('world_setting')).toBeUndefined();
    const migratedBook = await db.worldBooks.get('my_legacy_book');
    expect(migratedBook?.entries[0].uid.startsWith('user:')).toBe(true);
    expect(await db.worldBooks.get('workshop:mod1')).toBeDefined();

    const beautOut = await migrateBeautifierRulesToDexie({ settings, persistSettings: () => {} });
    expect(beautOut.status).toBe('migrated');
    expect(await db.beautifierRules.get('builtin-dialogue-card')).toBeUndefined();
    expect(await db.beautifierRules.get('my-custom-rule')).toBeDefined();
    expect(await db.beautifierRules.get('workshop-rule:mod1:r1')).toBeDefined();

    // 严格模式 purgeProtectedPackPlaintext 同步清理非法 db.worldBooks 官方行
    await db.worldBooks.put({
      id: 'system_core',
      name: '偷渡官方书',
      partition: 'system_core',
      builtIn: true,
      entries: [],
    });
    await purgeProtectedPackPlaintext();
    expect(await db.worldBooks.get('system_core')).toBeUndefined();
  });

  it('W2-P1-4: workshop-social-store 绑定 discordUserId，在 Discord 换号或登出时清空 workshop-auth 与内存态', () => {
    setWorkshopConfig({ apiBase: 'https://workshop.example.com' });
    discordSession.value = {
      token: 'dps1.a',
      expiresAt: Date.now() + 60_000,
      verifiedAt: Date.now(),
      user: { id: 'discord-u1', username: 'alice' },
      access: { eligible: true },
    } as any;
    discordAuthRevision.value = 1;

    const jwt = makeJwt('discord-u1');
    localStorage.setItem(
      WORKSHOP_AUTH_STORAGE_KEY,
      JSON.stringify({
        apiBase: 'https://workshop.example.com',
        token: jwt,
        discordUserId: 'discord-u1',
      }),
    );

    const social = useWorkshopSocialStore();
    social.init();
    expect(social.isLoggedIn).toBe(true);

    // 切换 Discord 账号 → 立即清空 workshop-auth 与内存 token
    discordSession.value = {
      token: 'dps1.b',
      expiresAt: Date.now() + 60_000,
      verifiedAt: Date.now(),
      user: { id: 'discord-u2', username: 'bob' },
      access: { eligible: true },
    } as any;
    discordAuthRevision.value = 2;

    expect(social.isLoggedIn).toBe(false);
    expect(localStorage.getItem(WORKSHOP_AUTH_STORAGE_KEY)).toBeNull();
  });
});
