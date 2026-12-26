// @vitest-environment jsdom
import { webcrypto } from 'node:crypto';
import Dexie from 'dexie';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, disposePinia, setActivePinia, type Pinia } from 'pinia';
import { ref } from 'vue';
import ConfirmDialogHost from '../../../src/ui/components/shared/ConfirmDialogHost.vue';
import TurnArchivePanel from '../../../src/ui/components/settings/TurnArchivePanel.vue';
import DataSection from '../../../src/ui/components/settings/DataSection.vue';
import HomePage from '../../../src/ui/components/home/HomePage.vue';
import PlaytestRatingBar from '../../../src/ui/components/home/PlaytestRatingBar.vue';
import { rememberPlaytestLastSession } from '../../../src/ui/lib/use-turn-controls';
import TurnComposer from '../../../src/ui/components/game/TurnComposer.vue';
import TurnDialogs from '../../../src/ui/components/game/TurnDialogs.vue';
import { annotatePluginSave } from '../../../src/ui/lib/floor-plugin-saves';
import { SAVE_TAB_LOCKED_MESSAGE } from '../../../src/ui/lib/save-tab-lock';
import { WEB_PREVIEW_CLOSED_MESSAGE } from '../../../src/ui/lib/web-preview-lock';
import { __resetConfirmDialogForTests, activeConfirm } from '../../../src/ui/lib/confirm-dialog';
import {
  useContentStore,
  setActivePackRecord,
  seedPlaceholderRegistry,
} from '../../../src/ui/stores/content-store';
import { useUIStore } from '../../../src/ui/stores/ui-store';
import { useGameStore } from '../../../src/ui/stores/game-store';
import { clearAllData, getDatabase } from '../../../src/core/persistence/database';
import { clearDiscordSession, saveDiscordSession } from '../../../src/ui/lib/discord-auth-client';
import {
  encryptPrivatePack,
  makeDiscordSession,
  makePrivatePack,
} from '../../helpers/pack-auth-fixture';
import {
  playtestServerConfig,
  recordFloorTurnEnd,
  setPlaytestConsent,
} from '../../../src/ui/lib/playtest-client';
import { clearAllTurnPreferences } from '../../../src/ui/lib/turn-presets';

vi.mock('../../../src/ui/stores/beautifier-store', () => ({
  useBeautifierStore: () => ({ refreshPresetRules: async () => {} }),
}));
vi.mock('../../../src/ui/stores/settings-store', () => ({
  useSettingsStore: () => ({
    settings: { activePresetId: '', apiPool: [], onboardingDismissed: true },
    projectAgentDefaults: { version: 1, agents: {} },
    getStorageUsage: async () => null,
    resetAll: () => {},
    reloadApiEntries: async () => {},
    saveNow: () => {},
    loadAgentProjectDefaults: async () => {},
    normalizePresetSelections: async () => {},
  }),
}));

const TURN_PREFS_DB = 'pod-if-turn-preferences';

let pinia: Pinia;

beforeEach(async () => {
  vi.stubGlobal('crypto', webcrypto);
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response('{}', { status: 404 })),
  );
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    configurable: true,
    value: vi.fn().mockReturnValue({
      matches: true,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }),
  });
  __resetConfirmDialogForTests();
  localStorage.clear();
  playtestServerConfig.value = {
    enabled: true,
    canUpload: true,
    cohort: 'test-cohort',
    endsAt: null,
  };
  clearDiscordSession();
  setActivePackRecord(null);
  seedPlaceholderRegistry();
  pinia = createPinia();
  setActivePinia(pinia);
  await clearAllData();
  await clearAllTurnPreferences({ includeImports: true });
});

afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  __resetConfirmDialogForTests();
  localStorage.clear();
  playtestServerConfig.value = { enabled: false, canUpload: false, cohort: null, endsAt: null };
  disposePinia(pinia);
  clearDiscordSession();
  setActivePackRecord(null);
  await clearAllData();
  await clearAllTurnPreferences({ includeImports: true });
});

describe('P0-1 / P1-7: content-store 卸载受保护包清理偏好库 & 安装持久化 ownedBeautifierRuleIds', () => {
  it('installProtectedPack 写入 ownedBeautifierRuleIds，uninstallProtectedPack 同步清理该 scope 偏好', async () => {
    saveDiscordSession(makeDiscordSession());
    const pack = {
      ...makePrivatePack(),
      beautifierRules: {
        version: 1,
        rules: [
          {
            id: 'protected-beaut-1',
            name: '官方美化',
            group: 'story',
            order: 1,
            enabled: true,
            isBuiltin: true,
            regex: 'foo',
            replacement: 'bar',
          } as never,
        ],
      },
    };
    const download = encryptPrivatePack(pack);
    const store = useContentStore();
    await store.hydratePackState();
    const res = await store.installProtectedPack(download);
    expect(res.ok).toBe(true);

    const row = await getDatabase().contentPacks.get(pack.packId);
    expect(row?.ownedBeautifierRuleIds).toEqual(['protected-beaut-1']);

    const prefDb = new Dexie(TURN_PREFS_DB);
    prefDb.version(1).stores({
      preferences: '[scope+key],scope',
      profiles: '[scope+key],scope',
      imports: '[scope+id],scope',
    });
    await prefDb.table('preferences').bulkPut([
      {
        scope: pack.packId,
        key: 'default',
        patch: { id: 'p', version: '1', values: {}, entries: [] },
      },
      {
        scope: 'other-pack',
        key: 'default',
        patch: { id: 'p', version: '1', values: {}, entries: [] },
      },
    ]);
    prefDb.close();

    const uninstallRes = await store.uninstallPack();
    expect(uninstallRes.ok).toBe(true);

    const checkDb = new Dexie(TURN_PREFS_DB);
    checkDb.version(1).stores({
      preferences: '[scope+key],scope',
      profiles: '[scope+key],scope',
      imports: '[scope+id],scope',
    });
    expect(await checkDb.table('preferences').get([pack.packId, 'default'])).toBeUndefined();
    expect(await checkDb.table('preferences').get(['other-pack', 'default'])).toBeDefined();
    checkDb.close();
  });
});

describe('P2-3: VITE_WEB_PREVIEW_LOCK=true 补齐 TurnArchivePanel / HomePage 门控', () => {
  it('TurnArchivePanel 在预览锁开启时拦截查阅与预检导入并弹出「还没开门哦」', async () => {
    vi.stubEnv('VITE_WEB_PREVIEW_LOCK', 'true');
    const host = mount(ConfirmDialogHost, { global: { plugins: [pinia] } });
    const wrapper = mount(TurnArchivePanel, {
      global: { plugins: [pinia] },
    });
    const browseBtn = wrapper.findAll('button').find((b) => b.text().includes('查阅原卡存档'));
    const inspectBtn = wrapper
      .findAll('button')
      .find((b) => b.text().includes('预检单档或批量备份'));
    expect(browseBtn).toBeTruthy();
    expect(inspectBtn).toBeTruthy();

    const currentConfirmMessage = () =>
      (activeConfirm.value as { options: { message: string } } | null)?.options.message;

    await browseBtn!.trigger('click');
    expect(currentConfirmMessage()).toBe(WEB_PREVIEW_CLOSED_MESSAGE);

    activeConfirm.value = null;
    await inspectBtn!.trigger('click');
    expect(currentConfirmMessage()).toBe(WEB_PREVIEW_CLOSED_MESSAGE);
    wrapper.unmount();
    host.unmount();
  });

  it('HomePage 在预览锁开启时点击「存档管理」弹出「还没开门哦」且不导航', async () => {
    vi.stubEnv('VITE_WEB_PREVIEW_LOCK', 'true');
    const host = mount(ConfirmDialogHost, { global: { plugins: [pinia] } });
    const ui = useUIStore();
    const navSpy = vi.spyOn(ui, 'navigate');
    const openSaveSpy = vi.spyOn(ui, 'openSaveManager');
    vi.spyOn(useGameStore(), 'loadSaves').mockResolvedValue();

    const home = mount(HomePage, {
      global: {
        plugins: [pinia],
        stubs: {
          AstralDriftBackdrop: true,
          PlaytestConsentCard: true,
          PlaytestRatingBar: true,
        },
      },
    });
    await flushPromises();
    await home.find('.btn-load').trigger('click');
    expect(navSpy).not.toHaveBeenCalled();
    expect(openSaveSpy).not.toHaveBeenCalled();
    expect(activeConfirm.value?.options.message).toBe(WEB_PREVIEW_CLOSED_MESSAGE);
    home.unmount();
    host.unmount();
  });
});

describe('P2-4: PlaytestRatingBar 透传 saveId 与 turn 并正确关联同存档 recentEventIds', () => {
  it('完成 5 回合后弹出局后评价条，提交报告时关联该存档的 turn_end 事件且携带 turn', async () => {
    setPlaytestConsent(true, false);
    for (let i = 1; i <= 5; i++) {
      await recordFloorTurnEnd(
        {
          turn: i,
          status: 'completed',
          durationMs: 1200,
          model: 'test-model',
        },
        'card-recent-42',
      );
    }
    const events = await getDatabase().playtestEvents.toArray();
    expect(events.length).toBeGreaterThanOrEqual(5);

    rememberPlaytestLastSession({ saveId: 'card-recent-42', turn: 5 });
    const wrapper = mount(PlaytestRatingBar, {
      global: { plugins: [pinia] },
    });
    await flushPromises();
    const stars = wrapper.findAll('.rating-star');
    expect(stars.length).toBe(5);
    await stars[4].trigger('click');
    await wrapper.find('form').trigger('submit');
    await flushPromises();

    const reports = await getDatabase().playtestReports.toArray();
    const turnEvent = events.find((e) => e.kind === 'turn_end')!;
    expect(reports).toHaveLength(1);
    expect(reports[0].rating).toBe(5);
    expect(reports[0].turn).toBe(5);
    expect(reports[0].saveKey).toBe(turnEvent.saveKey);
    expect(reports[0].recentEventIds.length).toBeGreaterThanOrEqual(5);
    wrapper.unmount();
  });
});

describe('P2-6 & P3-2: 动作埋点收敛、跨标签页锁预检与预设助手偏好一键重置', () => {
  it('TurnComposer 失败草稿点击重新生成记录 regenerate 动作', async () => {
    setPlaytestConsent(true, false);
    const generate = vi.fn();
    const session = {
      active: ref({ saveId: 'card-retry-1', data: { runtime: {} } }),
      ready: ref(true),
      busy: ref(false),
      error: ref(''),
      notice: ref(''),
      refresh: vi.fn(),
      endpoints: ref([{ id: 'ep1' }]),
      endpointMissing: ref(false),
      blocked: ref(true),
      canLeave: ref(true),
      rules: ref({}),
      settings: vi.fn(),
      draft: ref({ id: 'd1', input: '行动', raw: '残缺', stage: 'generate', error: '网络断开' }),
      stale: ref(false),
      recover: vi.fn(),
      partialDraft: ref(false),
      editableDraft: ref(false),
      editor: ref(false),
      generate,
      confirming: ref(false),
      revise: ref(false),
      gift: ref(undefined),
      input: ref(''),
      openTool: vi.fn(),
      unsaved: ref(false),
      openLibrary: vi.fn(),
      library: ref(false),
    };
    const wrapper = mount(TurnComposer, {
      props: { session: session as never },
      global: { plugins: [pinia] },
    });
    const retryBtn = wrapper.findAll('button').find((b) => b.text().trim() === '重新生成');
    expect(retryBtn).toBeTruthy();
    await retryBtn!.trigger('click');
    expect(generate).toHaveBeenCalledWith('next', true);
    await vi.waitFor(async () => {
      const events = await getDatabase().playtestEvents.toArray();
      expect(events.some((e) => e.kind === 'player_action' && e.action === 'regenerate')).toBe(
        true,
      );
    });
    wrapper.unmount();
  });

  it('TurnDialogs 保存编辑回复成功后记录 prose_rewrite 动作', async () => {
    setPlaytestConsent(true, false);
    const editReply = vi.fn(async () => {});
    const savedEdit = ref<string | undefined>('修改后的回复正文');
    const session = {
      rules: ref({}),
      question: ref(''),
      answer: ref(''),
      journal: ref([]),
      summaryEnabled: ref(false),
      summarizing: ref(false),
      saveJournalEntry: vi.fn(),
      editSummary: vi.fn(),
      setJournalVisibility: vi.fn(),
      summarize: vi.fn(),
      cancelSummary: vi.fn(),
      discuss: vi.fn(),
      view: ref(undefined),
      active: ref({ saveId: 'card-edit-1', id: 'f1', data: { raw: '原始回复正文' } }),
      draft: ref(undefined),
      correction: ref(''),
      stale: ref(false),
      blocked: ref(false),
      busy: ref(false),
      status: ref(''),
      canCancel: ref(false),
      error: ref(''),
      notice: ref(''),
      input: ref(''),
      editReply,
      generationMode: ref('direct'),
      selection: ref(''),
      endpoints: ref([]),
      library: ref(false),
      act: vi.fn(),
      recover: vi.fn(),
      discard: vi.fn(),
      exportDiagnostics: vi.fn(),
      cancel: vi.fn(),
      ready: ref(true),
      panel: ref(undefined),
      revise: ref(false),
      editor: ref(false),
      confirming: ref(false),
      savedEdit,
      partialDraft: ref(false),
      editableDraft: ref(false),
      currentModel: ref(''),
      locateJournal: vi.fn(),
      switchFloor: vi.fn(),
    };
    const wrapper = mount(TurnDialogs, {
      props: { session: session as never },
      global: {
        plugins: [pinia],
        stubs: { teleport: true },
      },
    });
    const saveBtn = wrapper.findAll('button').find((b) => b.text().trim() === '保存回复');
    expect(saveBtn).toBeTruthy();
    await saveBtn!.trigger('click');
    await flushPromises();

    expect(editReply).toHaveBeenCalledWith('修改后的回复正文');
    await vi.waitFor(async () => {
      const events = await getDatabase().playtestEvents.toArray();
      expect(events.some((e) => e.kind === 'player_action' && e.action === 'prose_rewrite')).toBe(
        true,
      );
    });
    wrapper.unmount();
  });

  it('annotatePluginSave 在其他标签页持锁时拒绝写入', async () => {
    const origLocks = navigator.locks;
    Object.defineProperty(navigator, 'locks', {
      configurable: true,
      value: {
        query: async () => ({ held: [{ name: 'poem-save:locked-save-1' }] }),
      },
    });
    try {
      await expect(annotatePluginSave('locked-save-1', () => {})).rejects.toThrow(
        SAVE_TAB_LOCKED_MESSAGE,
      );
    } finally {
      Object.defineProperty(navigator, 'locks', { configurable: true, value: origLocks });
    }
  });

  it('DataSection 提供「重置预设助手偏好」入口并清空 pod-if-turn-preferences（保留导入预设）', async () => {
    const prefDb = new Dexie(TURN_PREFS_DB);
    prefDb.version(1).stores({
      preferences: '[scope+key],scope',
      profiles: '[scope+key],scope',
      imports: '[scope+id],scope',
    });
    await prefDb.table('preferences').put({
      scope: 'pack-a',
      key: 'default',
      patch: { id: 'p', version: '1', values: {}, entries: [] },
    });
    await prefDb.table('imports').put({
      scope: 'pack-a',
      id: 'local-1',
      adapter: 'st',
      name: '个人预设',
      preset: {},
    });
    prefDb.close();

    const wrapper = mount(DataSection, {
      global: {
        plugins: [pinia],
        stubs: { teleport: true, PlaytestDataPanel: true, TurnArchivePanel: true },
      },
    });
    await flushPromises();

    const openBtn = wrapper.findAll('button').find((b) => b.text().trim() === '重置预设助手偏好');
    expect(openBtn).toBeTruthy();
    await openBtn!.trigger('click');
    await flushPromises();

    const confirmBtn = wrapper.findAll('button').find((b) => b.text().trim() === '确认重置');
    expect(confirmBtn).toBeTruthy();
    await confirmBtn!.trigger('click');
    await flushPromises();

    const checkDb = new Dexie(TURN_PREFS_DB);
    checkDb.version(1).stores({
      preferences: '[scope+key],scope',
      profiles: '[scope+key],scope',
      imports: '[scope+id],scope',
    });
    expect(await checkDb.table('preferences').count()).toBe(0);
    expect(await checkDb.table('imports').count()).toBe(1);
    checkDb.close();
    wrapper.unmount();
  });
});
