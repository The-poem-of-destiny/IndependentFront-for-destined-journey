// @vitest-environment jsdom
import { webcrypto } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPinia, disposePinia, setActivePinia, type Pinia } from 'pinia';
import { flushPromises, mount } from '@vue/test-utils';
import { defineComponent, h, reactive } from 'vue';
import {
  DB_VERSION,
  exportAllData,
  getDatabase,
  importAllData,
  type FullBackup,
} from '../../../src/core/persistence/database';
import { exportSessionSave, importSessionSave } from '../../../src/core/persistence/session-backup';
import { createJourney } from '../../../src/core/persistence/create-journey';
import { buildStoryContextV2Messages } from '../../../src/core/prompts/story-context-v2';
import { buildAgentMessagesAsync } from '../../../src/core/prompts/agent-templates';
import {
  configureEngineLogger,
  flushEngineLog,
  installEngineLogSink,
  logEngine,
} from '../../../src/core/runtime/engine-logger';
import {
  clearEngineLogs,
  createDexieEngineLogSink,
} from '../../../src/core/persistence/engine-log-store';
import { getActivePackPayload, getRuntimePackBooks } from '../../../src/core/content/pack-runtime';
import { setActivePackRecord, useContentStore } from '../../../src/ui/stores/content-store';
import { useWorldBookStore } from '../../../src/ui/stores/worldbook-store';
import { loadPresets, usePresets } from '../../../src/ui/composables/usePresets';
import { clearDiscordSession, saveDiscordSession } from '../../../src/ui/lib/discord-auth-client';
import { resetPackPolicyForTests, setPackPolicyForTests } from '../../../src/ui/lib/pack-policy';
import { exportEngineLogs } from '../../../src/ui/lib/engine-log-export';
import AgentPresetBar from '../../../src/ui/components/settings/agent/AgentPresetBar.vue';
import PresetManager from '../../../src/ui/components/settings/agent/PresetManager.vue';
import AgentConfigPanel from '../../../src/ui/components/settings/agent/AgentConfigPanel.vue';
import WorldBookSection from '../../../src/ui/components/settings/WorldBookSection.vue';
import WorldBookEditor from '../../../src/ui/components/settings/WorldBookEditor.vue';
import { FloorStore } from '../../../src/core/turn/floor-store';
import DebugPanel from '../../../src/ui/components/game/DebugPanel.vue';
import { provideFloorUI, type FloorUI } from '../../../src/ui/lib/floor-ui';
import { useCreateStore } from '../../../src/ui/stores/create-store';
import {
  createTestPackSigningKeyPair,
  encryptPrivatePack,
  makeDiscordSession,
  makePrivatePack,
  PRIVATE_TEXT,
  renewPrivatePack,
  signTestPackEnvelope,
} from '../../helpers/pack-auth-fixture';
import type { CharacterState, SaveSlot, WorldBook } from '../../../src/core/types/types';

vi.mock('../../../src/ui/stores/beautifier-store', () => ({
  useBeautifierStore: () => ({ refreshPresetRules: async () => {} }),
}));

const mockSettingsState = reactive<Record<string, any>>({
  activePresetId: '',
  directPresetId: '',
  directCachedPresetId: '',
  presetEntryToggles: {},
  agents: {},
  agentDirty: {},
  agentPromptEdited: false,
  apiPool: [],
  allowEditBuiltInBooks: false,
  developerMode: false,
  activeWorldBookId: null,
  loreHistoryMessages: 10,
});

const mockProjectDefaults = reactive<{ version: number; agents: Record<string, any> }>({
  version: 1,
  agents: {},
});

vi.mock('../../../src/ui/stores/settings-store', () => ({
  useSettingsStore: () => ({
    settings: mockSettingsState,
    projectAgentDefaults: mockProjectDefaults,
    saveNow: vi.fn(),
    loadAgentProjectDefaults: vi.fn(async () => {
      const pack = getActivePackPayload();
      mockProjectDefaults.agents = (pack?.agentDefaults?.agents as Record<string, any>) ?? {};
    }),
    normalizePresetSelections: vi.fn(async () => {}),
    saveAgentProjectDefaults: vi.fn(async () => true),
  }),
}));

describe('Phase 3 双块物理隔离与全量绕过通道防火墙集成验证', () => {
  const officialKeys = createTestPackSigningKeyPair();
  let pinia: Pinia;

  beforeEach(async () => {
    vi.stubGlobal('crypto', webcrypto);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('', { status: 404 })),
    );
    setPackPolicyForTests({
      strictPackVerification: true,
      officialPackSigningPublicKeyB64: officialKeys.publicKeyB64,
    });
    clearDiscordSession();
    setActivePackRecord(null);
    for (const key of Object.keys(mockSettingsState)) {
      if (key === 'agents' || key === 'agentDirty' || key === 'presetEntryToggles') {
        mockSettingsState[key] = {};
      }
    }
    mockSettingsState.activePresetId = '';
    mockSettingsState.allowEditBuiltInBooks = false;
    mockSettingsState.developerMode = false;
    mockProjectDefaults.agents = {};

    pinia = createPinia();
    setActivePinia(pinia);
    const db = getDatabase();
    await Promise.all([
      db.contentPacks.clear(),
      db.worldBooks.clear(),
      db.presets.clear(),
      db.saves.clear(),
      db.characters.clear(),
      db.saveProfiles.clear(),
      db.messages.clear(),
      db.promptSessions.clear(),
      db.debugTurns.clear(),
      db.combatSandboxes.clear(),
      clearEngineLogs(),
    ]);
    saveDiscordSession(makeDiscordSession('123'));
  });

  afterEach(async () => {
    configureEngineLogger({ enabled: false, level: 'trace' });
    resetPackPolicyForTests();
    vi.restoreAllMocks();
    disposePinia(pinia);
    clearDiscordSession();
    setActivePackRecord(null);
    vi.unstubAllGlobals();
  });

  function makeRichPrivatePack() {
    const base = makePrivatePack();
    base.worldBooks![0]!.entries.push({
      uid: 'fated:system_core/opening_fixed',
      name: '开局冻结条目',
      content: `开局专属私密设定：${PRIVATE_TEXT}`,
      enabled: true,
      key: [],
      keysecondary: [],
      selectiveLogic: 0,
      order: 10,
      position: 0,
      extra: {
        lore: {
          audiences: ['story', 'direct_main'],
          section: 'fixed',
          evaluation: 'onCreate',
        },
      },
    });
    base.worldBooks![0]!.entries.push({
      uid: 'fated:system_core/ejs_entry',
      name: '动态EJS条目',
      content: `<% const secret = "${PRIVATE_TEXT}"; %><%= secret %>`,
      enabled: true,
      key: [],
      keysecondary: [],
      selectiveLogic: 0,
      order: 20,
      position: 0,
      extra: {
        lore: {
          audiences: ['story', 'entity_gen'],
        },
      },
    });
    base.agentDefaults = {
      version: 1,
      agents: {
        story: {
          presetId: 'fixture-preset',
          preset: base.presets![0],
        } as any,
        entity_gen: {
          systemPrompt: `官方受保护实体生成提示词：${PRIVATE_TEXT}`,
          template: `官方受保护模板：{{USER_INPUT}} ${PRIVATE_TEXT}`,
        } as any,
      },
    };
    return base;
  }

  async function installSignedProtectedPack(userId = '123') {
    const content = useContentStore();
    await content.hydratePackState();
    const download = encryptPrivatePack(makeRichPrivatePack(), userId);
    const signedEnvelope = signTestPackEnvelope(download.envelope, officialKeys.privateKey);
    const outcome = await content.installProtectedPack({
      envelope: signedEnvelope,
      keyLease: download.keyLease,
    });
    expect(outcome.ok).toBe(true);
    mockProjectDefaults.agents =
      (getActivePackPayload()?.agentDefaults?.agents as Record<string, any>) ?? {};
    await loadPresets();
    return { content, envelope: signedEnvelope, keyLease: download.keyLease };
  }

  it('严格模式下 installPack / upgradePack / importEncryptedPackFile 拒绝明文包，且篡改/伪签/换号均不请求续租亦不解密', async () => {
    const content = useContentStore();
    await content.hydratePackState();
    const decryptSpy = vi.spyOn(crypto.subtle, 'decrypt');
    const fetchSpy = vi.fn(async () => new Response('', { status: 500 }));
    vi.stubGlobal('fetch', fetchSpy);

    const plain = makePrivatePack();
    expect(await content.installPack(plain)).toMatchObject({
      ok: false,
      status: 'rejected_plaintext',
      errorCode: 'REJECTED_PLAINTEXT',
    });
    expect(await content.upgradePack(plain)).toMatchObject({
      ok: false,
      status: 'rejected_plaintext',
      errorCode: 'REJECTED_PLAINTEXT',
    });
    expect(await content.importEncryptedPackFile(plain)).toMatchObject({
      ok: false,
      status: 'rejected_plaintext',
      errorCode: 'REJECTED_PLAINTEXT',
    });

    const download = encryptPrivatePack(plain, '123');
    const signed = signTestPackEnvelope(download.envelope, officialKeys.privateKey);

    // 1. 密文篡改 -> CIPHERTEXT_HASH_MISMATCH
    const badBytes = Buffer.from(signed.ciphertextB64, 'base64');
    badBytes[2] = badBytes[2]! ^ 0x55;
    expect(
      await content.importEncryptedPackFile({
        ...signed,
        ciphertextB64: badBytes.toString('base64'),
      }),
    ).toMatchObject({
      ok: false,
      status: 'verification_failed',
      errorCode: 'CIPHERTEXT_HASH_MISMATCH',
    });

    // 2. 第三方私钥伪造签名 -> INVALID_SIGNATURE
    const attacker = createTestPackSigningKeyPair();
    const forged = signTestPackEnvelope(download.envelope, attacker.privateKey);
    expect(await content.importEncryptedPackFile(forged)).toMatchObject({
      ok: false,
      status: 'verification_failed',
      errorCode: 'INVALID_SIGNATURE',
    });

    // 3. 切换为其他 Discord 账号导入他人加密包 -> ACCOUNT_MISMATCH
    saveDiscordSession(makeDiscordSession('999000111'));
    expect(await content.importEncryptedPackFile(signed)).toMatchObject({
      ok: false,
      status: 'verification_failed',
      errorCode: 'ACCOUNT_MISMATCH',
    });

    // 以上全部在解密前和请求官方 /renew 前即被拦截
    expect(decryptSpy).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(await getDatabase().contentPacks.count()).toBe(0);
  });

  it('合法同账号导入官方签名加密包文件：自动向中心服换取最新租约，仅驻留内存 overlay，零明文落盘', async () => {
    const content = useContentStore();
    await content.hydratePackState();
    const download = encryptPrivatePack(makeRichPrivatePack(), '123');
    const signed = signTestPackEnvelope(download.envelope, officialKeys.privateKey);
    const renewed = await renewPrivatePack({
      envelope: signed,
      keyLease: download.keyLease,
    });

    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) =>
        String(url).endsWith('/renew')
          ? Response.json({
              ok: true,
              serverTime: Date.now(),
              renewal: renewed.envelope,
              keyLease: renewed.keyLease,
            })
          : new Response('', { status: 404 }),
      ),
    );

    const outcome = await content.importEncryptedPackFile(signed);
    expect(outcome).toMatchObject({
      ok: true,
      status: 'installed',
      packId: 'fixture',
      packVersion: '1.0.0',
    });
    expect(content.leaseState).toBe('ACTIVE_UNLOCKED');
    expect(getRuntimePackBooks()[0]?.entries[0]?.content).toBe(PRIVATE_TEXT);

    // IndexedDB 只存密文信封，绝无明文 payload、worldBooks 或 presets 落盘
    const storedPack = await getDatabase().contentPacks.get('fixture');
    expect(storedPack?.payload).toBeUndefined();
    expect(storedPack?.encryptedEnvelope?.bodySignatureB64).toBe(signed.bodySignatureB64);
    expect(await getDatabase().worldBooks.count()).toBe(0);
    expect(await getDatabase().presets.count()).toBe(0);
  });

  it('受保护官方预设禁止复制与导出（含写时复制拦截），但条目启用开关 presetEntryToggles 与玩家自建预设完全正常', async () => {
    await installSignedProtectedPack('123');
    const presetsApi = usePresets();

    // 底层 duplicateAsUser 直接拒绝受保护预设
    await expect(presetsApi.duplicateAsUser('fixture-preset')).rejects.toThrow(/禁止复制/);
    expect(await getDatabase().presets.count()).toBe(0);

    // AgentPresetBar 隐藏受保护预设的「复制为我的预设」与「导出」按钮
    const bar = mount(AgentPresetBar, { props: { agentId: 'story' } });
    await flushPromises();
    expect(bar.find('[data-testid="preset-duplicate"]').exists()).toBe(false);
    expect(bar.find('[data-testid="preset-export"]').exists()).toBe(false);
    expect(bar.find('[data-testid="protected-preset-hint"]').exists()).toBe(true);
    bar.unmount();

    // PresetManager 隐藏编辑/新增/复制按钮，但拨动条目开关照常写入 presetEntryToggles
    const mgr = mount(PresetManager, { props: { agentId: 'story' } });
    await flushPromises();
    expect(mgr.find('[data-testid="entry-edit"]').exists()).toBe(false);
    expect(mgr.find('[data-testid="entry-duplicate"]').exists()).toBe(false);
    await mgr.find('.subprompt-toggle').trigger('click');
    await flushPromises();
    expect(mockSettingsState.presetEntryToggles['fixture-preset']).toEqual({ system: false });
    expect(await getDatabase().presets.count()).toBe(0);
    mgr.unmount();

    // 玩家自己的自定义预设可自由写入、复制与使用
    await presetsApi.upsertPreset({
      id: 'player-custom-preset',
      name: '玩家自建预设',
      settings: {
        prompts: [{ identifier: 'p1', name: '自建条目', content: '玩家文风', enabled: true }],
      },
      createdAt: 1,
      updatedAt: 1,
    });
    const copiedCustom = await presetsApi.duplicateAsUser('player-custom-preset');
    expect(copiedCustom?.name).toContain('玩家自建预设');
    expect(await getDatabase().presets.count()).toBe(2);
  });

  it('世界书双区拆分：导入同名文件绝不覆盖内容包书，拒绝 builtIn:true/fated:，且只读态 WorldBookEditor 条目开关不可写入', async () => {
    await installSignedProtectedPack('123');
    const wb = useWorldBookStore();
    await wb.hydrate();

    // 底层 upsertCustomBook 硬拦截官方保留 ID、builtIn:true 与 fated: UID
    await expect(
      wb.upsertCustomBook({
        id: 'system_core',
        name: '试图覆盖官方核心书',
        partition: 'world_setting',
        builtIn: false,
        entries: [],
      }),
    ).rejects.toThrow(/保留 ID/);
    await expect(
      wb.upsertCustomBook({
        id: 'sneaky_book',
        name: '试图夹带内置标记',
        partition: 'world_setting',
        builtIn: true,
        entries: [],
      }),
    ).rejects.toThrow(/builtIn/);

    // WorldBookSection UI 双区展示 + 导入同名 system_core.json 自动重命名为自定义书，不覆盖内容包书
    const section = mount(WorldBookSection, {
      attachTo: document.body,
      global: { stubs: { WorldBookEditor: true } },
    });
    await flushPromises();
    expect(section.find('[data-testid="custom-worldbooks-section"]').exists()).toBe(true);
    expect(section.find('[data-testid="official-worldbooks-section"]').exists()).toBe(true);
    expect(section.get('[data-testid="official-worldbooks-section"]').text()).toContain('Fixture');

    const clickSpy = vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(() => {});
    const importBtn = section
      .get('[data-testid="custom-worldbooks-section"]')
      .findAll('button')
      .find((b) => b.text().includes('导入ST世界书'))!;
    await importBtn.trigger('click');
    const picker = clickSpy.mock.contexts[0] as HTMLInputElement;
    clickSpy.mockRestore();

    const stPayload = JSON.stringify({
      name: '玩家同名测试书',
      entries: { 0: { key: ['测试词'], content: '玩家自己的世界观补充' } },
    });
    const file = new File([stPayload], 'system_core.json', { type: 'application/json' });
    Object.defineProperty(picker, 'files', { value: [file] });
    (picker.onchange as (e: Event) => void)({ target: picker } as unknown as Event);
    await flushPromises();

    // 内容包中的 system_core 毫发无损，新导入的书以非冲突 ID 落在 IndexedDB 自定义块
    expect(wb.getBook('system_core')?.entries[0]?.content).toBe(PRIVATE_TEXT);
    const diskBooks = await getDatabase().worldBooks.toArray();
    expect(diskBooks).toHaveLength(1);
    expect(diskBooks[0]?.id).toBe('custom_system_core');
    expect(diskBooks[0]?.builtIn).toBe(false);
    section.unmount();

    // WorldBookEditor 只读态下条目开关必须禁用且不发出任何 update 事件
    const protectedBook = wb.getBook('system_core')!;
    const editor = mount(WorldBookEditor, {
      props: { book: protectedBook, readonly: true },
    });
    const toggleInput = editor.get('input[aria-label="启用 Core"]');
    expect((toggleInput.element as HTMLInputElement).disabled).toBe(true);
    await toggleInput.trigger('change');
    expect(editor.emitted('update')).toBeUndefined();
    editor.unmount();
  });

  it('严格模式下 importAllData / exportAllData 拦截 builtIn:true、fated: 与官方保留书/预设灌库后门，仅还原玩家自定义块', async () => {
    const maliciousBackup: FullBackup = {
      version: DB_VERSION,
      exportedAt: Date.now(),
      lorebooks: [],
      presets: [
        {
          id: 'placeholder-story-v1',
          name: '伪装占位预设',
          settings: { prompts: [{ content: PRIVATE_TEXT }] },
          createdAt: 1,
          updatedAt: 1,
        },
        {
          id: 'stolen-factory',
          name: '伪装出厂预设',
          factorySeedHash: 'seed-123',
          settings: { prompts: [{ content: PRIVATE_TEXT }] },
          createdAt: 1,
          updatedAt: 1,
        },
        {
          id: 'legit-user-preset',
          name: '合法玩家预设',
          settings: { prompts: [{ content: '玩家自写提示词' }] },
          createdAt: 1,
          updatedAt: 1,
        },
      ],
      worldBooks: [
        {
          id: 'pirated_builtin',
          name: '盗版内置书',
          partition: 'world_setting',
          builtIn: true,
          entries: [],
        },
        {
          id: 'pirated_fated_uid',
          name: '盗版官方UID书',
          partition: 'world_setting',
          builtIn: false,
          entries: [
            {
              uid: 'fated:world_setting/stolen',
              name: '偷来的设定',
              content: PRIVATE_TEXT,
              enabled: true,
              key: [],
              keysecondary: [],
              selectiveLogic: 0,
              order: 1,
              position: 0,
            },
          ],
        },
        {
          id: 'system_core',
          name: '撞官方ID盗版书',
          partition: 'system_core',
          builtIn: false,
          entries: [],
        },
        {
          id: 'legit_custom_book',
          name: '合法自建世界书',
          partition: 'world_setting',
          builtIn: false,
          entries: [
            {
              uid: 'user:world_setting/custom_1',
              name: '玩家条目',
              content: '玩家原创内容',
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
      memories: [],
      plotEvents: [],
      characters: [],
      snapshots: [],
      snapshotPayloads: [],
      saves: [],
      plotOutlines: [],
      saveProfiles: [],
      createPresets: [],
      messages: [],
      apiRateLimitPolicies: [],
      workshopProjects: [],
      beautifierRules: [],
      regexStorage: [],
      sceneImages: [],
      imagePresets: [],
      characterAppearances: [],
    };

    await importAllData(maliciousBackup);

    const savedBooks = await getDatabase().worldBooks.toArray();
    expect(savedBooks.map((b) => b.id)).toEqual(['legit_custom_book']);
    const savedPresets = await getDatabase().presets.toArray();
    expect(savedPresets.map((p) => p.id)).toEqual(['legit-user-preset']);

    const exported = await exportAllData();
    expect(JSON.stringify(exported)).not.toContain(PRIVATE_TEXT);
    expect(exported.worldBooks?.map((b) => b.id)).toEqual(['legit_custom_book']);
    expect(exported.presets.map((p) => p.id)).toEqual(['legit-user-preset']);
  });

  it('受保护包激活时：AgentConfigPanel 锁定非预设 Agent 提示词只读防固化、storyContextV2 fixedLore 不随存档外泄且授权下自动内存重建、3 处调试导出脱敏', async () => {
    await installSignedProtectedPack('123');

    // 1. AgentConfigPanel 非预设 Agent 只读锁定，隐藏 save-prompt，不把官方提示词写进 settings.agents
    const panel = mount(AgentConfigPanel, { props: { agentId: 'entity_gen' } });
    await flushPromises();
    expect(panel.find('[data-testid="protected-agent-prompt-hint"]').exists()).toBe(true);
    expect(panel.find('[data-testid="save-prompt"]').exists()).toBe(false);
    expect(mockSettingsState.agents.entity_gen).toBeUndefined();
    panel.unmount();

    // 2. storyContextV2 建档与单档/整库导出不落盘、不外泄受保护 fixedLore 明文，但授权态下按需在内存动态重建
    const player: CharacterState = {
      id: 'char-1',
      saveId: 'save-v2',
      name: '艾琳',
      type: 'player',
      level: 1,
      tier: 1,
      exp: 0,
      totalExp: 0,
      hp: 100,
      maxHp: 100,
      mp: 50,
      maxMp: 50,
      stamina: 100,
      maxStamina: 100,
      attributes: { str: 10, agi: 10, con: 10, int: 10, spi: 10, cha: 10 },
      unallocatedPoints: 0,
      location: '王都',
      skills: [],
      inventory: [],
      equipment: {},
      statuses: [],
      tags: [],
      relationships: {},
      customFields: { age: 18 },
    } as unknown as CharacterState;
    const saveSlot: SaveSlot = {
      id: 'save-v2',
      name: '测试存档V2',
      slot: 1,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      activeSnapshotId: null,
      metadata: {
        characterName: '艾琳',
        userName: '玩家',
        gameStartTime: '星历元年',
        totalTurns: 0,
        storyContextV2: { schema: 1, markedAt: Date.now() },
        generationMode: 'direct',
        enabledWorldBookEntries: ['fated:system_core/opening_fixed'],
      },
    };
    const customOpeningBook: WorldBook = {
      id: 'my_opening_book',
      name: '玩家开局书',
      partition: 'world_setting',
      builtIn: false,
      entries: [
        {
          uid: 'user:world_setting/player_fixed',
          name: '玩家开局设定',
          content: '玩家自定义开局背景',
          enabled: true,
          key: [],
          keysecondary: [],
          selectiveLogic: 0,
          order: 15,
          position: 0,
          extra: {
            lore: {
              audiences: ['story', 'direct_main'],
              section: 'fixed',
              evaluation: 'onCreate',
            },
          },
        },
      ],
    };
    saveSlot.metadata.enabledWorldBookEntries!.push('user:world_setting/player_fixed');

    await createJourney({
      character: player,
      save: saveSlot,
      era: '星历',
      experienceMode: 'normal',
      destinyPoints: 0,
      events: [],
      worldBooks: [...getRuntimePackBooks(), customOpeningBook],
    });

    const persistedSave = await getDatabase().saves.get('save-v2');
    expect(JSON.stringify(persistedSave)).not.toContain(PRIVATE_TEXT);
    expect(persistedSave?.metadata.fixedLore?.['user:world_setting/player_fixed']?.text).toBe(
      '玩家自定义开局背景',
    );

    const sessionExported = await exportSessionSave('save-v2');
    expect(JSON.stringify(sessionExported)).not.toContain(PRIVATE_TEXT);

    // 授权包仍在内存时，buildStoryContextV2Messages 自动从内存包重建 fated:system_core/opening_fixed，绝不抛 Missing opening lore snapshot
    const v2Result = await buildStoryContextV2Messages({
      agentId: 'direct_main',
      ctx: {
        userInput: '观察四周',
        history: [],
        worldBooks: [],
        characters: [player],
        variables: {},
        fixedLore: persistedSave?.metadata.fixedLore,
        plotEvents: [],
        memories: [],
        agentOutputs: new Map(),
      },
      configs: [{ agentId: 'direct_main', enabled: true } as any],
      worldBooks: [...getRuntimePackBooks(), customOpeningBook],
      presets: [],
      windowTurns: 6,
      segments: [],
      archives: [],
    });
    expect(JSON.stringify(v2Result.messages)).toContain(PRIVATE_TEXT);
    expect(JSON.stringify(v2Result.messages)).toContain('玩家自定义开局背景');

    // 未授权环境导入带遗留 fixedLore 的单档备份时，自动剥离 fated: 私密明文
    setActivePackRecord(null);
    const tamperedSessionBackup = structuredClone(sessionExported);
    tamperedSessionBackup.save.metadata.fixedLore = {
      'fated:system_core/opening_fixed': {
        text: PRIVATE_TEXT,
        sourceHash: 'h',
        definitionSources: {},
      },
      'user:world_setting/player_fixed': {
        text: '玩家自定义开局背景',
        sourceHash: 'h2',
        definitionSources: {},
      },
    };
    const importedSession = await importSessionSave(tamperedSessionBackup);
    const importedSaveRow = await getDatabase().saves.get(importedSession.saveId);
    expect(JSON.stringify(importedSaveRow)).not.toContain(PRIVATE_TEXT);
    expect(importedSaveRow?.metadata.fixedLore?.['user:world_setting/player_fixed']?.text).toBe(
      '玩家自定义开局背景',
    );

    // 重新挂载受保护包以验证 3 处调试导出脱敏
    await installSignedProtectedPack('123');

    // 3a. lore.ejs 及全部 9 类敏感提示词/请求体日志在写入与导出时均不泄露原始 EJS 源码与受保护正文
    // 注：必须使用真实占位符 {{SYS_PROMPT}} / {{LORE_BOOK}} 确保正文与系统提示真正展开后仍被脱敏。
    installEngineLogSink(createDexieEngineLogSink());
    configureEngineLogger({ enabled: true, level: 'trace' });
    await buildAgentMessagesAsync(
      'story',
      {
        userInput: '测试输入',
        history: [],
        worldBooks: [],
        characters: [player],
        variables: {},
        plotEvents: [],
        memories: [],
        agentOutputs: new Map(),
      },
      [
        {
          agentId: 'story',
          enabled: true,
          systemPrompt: `官方系统提示：${PRIVATE_TEXT}`,
          template: '{{SYS_PROMPT}}\n{{LORE_BOOK}}\n{{USER_INPUT}}',
        } as any,
      ],
      getRuntimePackBooks(),
      [],
    );
    // 覆盖其余 8 类敏感日志类别（含 info 级 llm.request）与历史未脱敏存量记录导出兜底
    const sensitiveSamples: Array<[string, Record<string, unknown>]> = [
      [
        'llm.request',
        { model: 'test', body: { messages: [{ role: 'system', content: PRIVATE_TEXT }] } },
      ],
      ['prompt.preset', { beforeMacros: PRIVATE_TEXT, afterMacros: PRIVATE_TEXT }],
      ['prompt.placeholder', { placeholders: [{ name: 'LORE_BOOK', value: PRIVATE_TEXT }] }],
      [
        'prompt.story_v2',
        { zones: [PRIVATE_TEXT], messages: [PRIVATE_TEXT], cacheFrame: PRIVATE_TEXT },
      ],
      ['prompt.direct_frame', { frame: PRIVATE_TEXT, messages: [PRIVATE_TEXT] }],
      ['session.direct_cache', { set: PRIVATE_TEXT, tail: PRIVATE_TEXT, messages: [PRIVATE_TEXT] }],
      ['session.baseline', { firstUserContent: PRIVATE_TEXT, transcript: PRIVATE_TEXT }],
      ['session.delta', { turnContext: PRIVATE_TEXT, userContent: PRIVATE_TEXT }],
    ];
    for (const [cat, payload] of sensitiveSamples) {
      logEngine('info', cat, `test ${cat}`, () => payload);
    }
    await flushEngineLog();

    // 写入侧校验：IndexedDB engineLogs 中绝无受保护明文落盘
    const persistedLogs = await getDatabase().engineLogs.toArray();
    expect(persistedLogs.length).toBeGreaterThanOrEqual(sensitiveSamples.length);
    expect(JSON.stringify(persistedLogs)).not.toContain(PRIVATE_TEXT);
    expect(JSON.stringify(persistedLogs)).not.toContain(`const secret = "${PRIVATE_TEXT}"`);

    // 导出侧兜底校验：即使库内存在一条历史未脱敏 llm.request 与损坏 JSON 的 prompt.messages，导出仍全量脱敏
    await getDatabase().engineLogs.add({
      ts: Date.now(),
      level: 'info',
      cat: 'llm.request',
      saveId: '',
      layer: 0,
      msg: 'legacy raw request',
      payload: JSON.stringify({
        model: 'legacy',
        body: { messages: [{ role: 'system', content: PRIVATE_TEXT }] },
      }),
      size: 64,
    });
    await getDatabase().engineLogs.add({
      ts: Date.now(),
      level: 'debug',
      cat: 'prompt.messages',
      saveId: '',
      layer: 0,
      msg: 'corrupt legacy payload',
      payload: `{broken ${PRIVATE_TEXT}`,
      size: 32,
    });

    const origDownload = HTMLAnchorElement.prototype.click;
    const exportedLogBlobs: Blob[] = [];
    const origCreateUrlForLog = URL.createObjectURL;
    const origRevokeUrlForLog = URL.revokeObjectURL;
    URL.createObjectURL = vi.fn((b: Blob) => {
      exportedLogBlobs.push(b);
      return 'blob:engine-log';
    }) as typeof URL.createObjectURL;
    URL.revokeObjectURL = vi.fn() as typeof URL.revokeObjectURL;
    HTMLAnchorElement.prototype.click = vi.fn();
    try {
      await exportEngineLogs({ level: 'trace' });
    } finally {
      HTMLAnchorElement.prototype.click = origDownload;
      URL.createObjectURL = origCreateUrlForLog;
      URL.revokeObjectURL = origRevokeUrlForLog;
    }
    const logText = await exportedLogBlobs[exportedLogBlobs.length - 1]!.text();
    expect(logText).toContain('[REDACTED_PROTECTED_EJS_SOURCE]');
    expect(logText).toContain('[REDACTED_PROTECTED_PROMPT]');
    expect(logText).not.toContain(`const secret = "${PRIVATE_TEXT}"`);
    expect(logText).not.toContain(PRIVATE_TEXT);

    // 3b. create-store.exportAIDebugDump 脱敏
    const createBlobs: Blob[] = [];
    const origCreateObjectURL = URL.createObjectURL;
    const origRevokeObjectURL = URL.revokeObjectURL;
    URL.createObjectURL = vi.fn((b: Blob) => {
      createBlobs.push(b);
      return 'blob:test';
    }) as typeof URL.createObjectURL;
    URL.revokeObjectURL = vi.fn() as typeof URL.revokeObjectURL;
    const anchorClickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => {});

    try {
      // 3b. 受保护内容包激活时，create-store.exportAIDebugDump 直接禁止导出
      const createStore = useCreateStore();
      (createStore as any).lastPlotGenerationMeta = {
        model: 'test-model',
        timestamp: Date.now(),
        messages: [
          { role: 'system', content: `大纲受保护系统提示词 ${PRIVATE_TEXT}` },
          { role: 'user', content: `大纲受保护世界书注入 ${PRIVATE_TEXT}` },
        ],
        rawResponse: '<outline></outline>',
        finishReason: 'stop',
      };
      expect(createStore.exportAIDebugDump()).toBe(false);
      expect(createBlobs).toHaveLength(0);

      // 3c. 楼层引擎 DebugPanel 导出仅包含白名单统计，不外泄受保护提示词/正文
      mockSettingsState.developerMode = true;
      const floorSaveId = `strict-floor-${Date.now()}`;
      const floorStore = new FloorStore();
      try {
        await floorStore.start(floorSaveId, {
          contentId: 'test-pack',
          input: `玩家输入 ${PRIVATE_TEXT}`,
          raw: `原始响应 ${PRIVATE_TEXT}`,
          text: `剧情正文 ${PRIVATE_TEXT}`,
          operations: [],
          stat: { 主角: { 姓名: PRIVATE_TEXT } },
          runtime: {
            kind: 'opening',
            request: {
              messages: [{ role: 'system', content: `完整系统提示词 ${PRIVATE_TEXT}` }],
            },
          },
        });
        const view = (await floorStore.branch(floorSaveId))!;
        const floorUi: FloorUI = {
          saveId: floorSaveId,
          rules: {
            initial: {},
            plan: { version: 'test' },
            opening: '',
            contentId: 'test-pack',
            normalize: (data) => data,
            apply: (data) => ({ stat: data, runtime: {}, warnings: [] }),
          },
          target: '',
          notes: {},
          blocked: false,
          edit: vi.fn(),
          readFloor: vi.fn(async () => view.floor),
          annotate: vi.fn(),
          open: vi.fn(),
          fill: vi.fn(),
          close: vi.fn(),
          gift: vi.fn(),
          ask: vi.fn(),
          checkout: vi.fn(),
          rollback: vi.fn(),
          locate: vi.fn(),
          act: vi.fn(),
          active: view.floor,
          creation: undefined,
          floorId: view.floor.id,
          stat: view.floor.data.stat,
          meta: {},
          view,
        };
        const debugWrapper = mount(
          defineComponent({
            setup() {
              provideFloorUI(floorUi);
              return () => h(DebugPanel);
            },
          }),
          { global: { plugins: [pinia] } },
        );
        await flushPromises();
        const exportBtn = debugWrapper
          .findAll('button')
          .find((b) => b.text().includes('导出 JSON'))!;
        await exportBtn.trigger('click');
        await vi.waitFor(() => expect(createBlobs.length).toBeGreaterThan(0));
        const debugJson = await createBlobs[createBlobs.length - 1]!.text();
        expect(debugJson).not.toContain(PRIVATE_TEXT);
        debugWrapper.unmount();
      } finally {
        floorStore.close();
      }
    } finally {
      anchorClickSpy.mockRestore();
      URL.createObjectURL = origCreateObjectURL;
      URL.revokeObjectURL = origRevokeObjectURL;
    }
  });
});
