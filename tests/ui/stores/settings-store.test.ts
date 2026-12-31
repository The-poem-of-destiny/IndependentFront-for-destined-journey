/**
 * settings-store 冒烟测试
 */
import 'fake-indexeddb/auto';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { nextTick } from 'vue';
import { setActivePinia, createPinia } from 'pinia';
import {
  serializeSettingsForLocalStorage,
  useSettingsStore,
} from '../../../src/ui/stores/settings-store';
import { configureBffRuntime, resetBffRuntimeConfig } from '@engine/api/bff-base';
import { getApiEndpoints, getApiRpmPolicies, getDatabase } from '@engine/persistence/database';
import {
  credentialIdFor,
  replaceApiRpmPolicies,
  scheduleApiRequest,
  subscribeApiRpmWaits,
} from '@engine/api/api-rpm-limiter';

// Mock localStorage for Node test environment
const store_ = new Map<string, string>();
vi.stubGlobal('localStorage', {
  getItem: (k: string) => store_.get(k) ?? null,
  setItem: (k: string, v: string) => {
    store_.set(k, v);
  },
  removeItem: (k: string) => {
    store_.delete(k);
  },
  clear: () => {
    store_.clear();
  },
  get length() {
    return store_.size;
  },
  key: (i: number) => [...store_.keys()][i] ?? null,
});

describe('settings-store', () => {
  let store: ReturnType<typeof useSettingsStore>;
  beforeEach(async () => {
    await getDatabase().apiEndpoints.clear();
    await getDatabase().apiRateLimitPolicies.clear();
    // 🔴 清 localStorage 必须**紧贴 store 构造**，中间不许有 await。
    //
    //    此前它在 `await` 之前，于是留出了一个让出事件循环的窗口 —— 上一轮 store
    //    构造期那个 `setTimeout(0)` 启动任务会在窗口里落地。它经
    //    `loadAgentProjectDefaults → content-store → beautifier-store.refreshPresetRules`
    //    调 `useSettingsStore().saveNow()`，而那个 `useSettingsStore()` 解析的是
    //    **当时活跃的 pinia**（还是上一轮的），于是把上一轮那份**脱敏**快照写回了
    //    刚清空的 localStorage。下一个 store 构造时读到它，`apiPool[0]` 成了上一轮的
    //    `apiKey: ''` 条目，`saveApiEntry` 于是把新条目 push 到 index 1 ——
    //    「API 密钥写入 Dexie…」那条用例便以 `apiPool[0].apiKey === ''` 偶发失败。
    //    只在全量 + CPU 高负载下复现（启动任务被拖慢到刚好落在这个窗口里）。
    store_.clear();
    setActivePinia(createPinia());
    store = useSettingsStore();
  });

  afterEach(async () => {
    replaceApiRpmPolicies([]);
    // 销毁本轮 store：取消它构造期那个 `setTimeout(0)` 启动任务，少一个游荡的写入者。
    // （只能覆盖 beforeEach 建的这一个 —— 用例内部自建的 store 各自负责，
    //   所以上面 beforeEach 的「清空紧贴构造」才是真正的兜底。）
    store?.$dispose();
    await getDatabase().apiEndpoints.clear();
    await getDatabase().apiRateLimitPolicies.clear();
  });

  it('应创建 store 实例', () => {
    expect(store).toBeDefined();
  });

  it('S-00：保存为项目默认时所有 agent 的 model（本机 API 池 id）一律写空串，键保留', async () => {
    const originalFetch = globalThis.fetch;
    const fetchMock = vi.fn(
      async (_url: string, _init?: RequestInit) => new Response('{}', { status: 200 }),
    );
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    try {
      const ok = await store.saveAgentProjectDefaults({
        version: 1,
        agents: {
          story: { model: 'author-machine-uuid', systemPrompt: '' } as never,
          prose_rewrite: { model: 'another-uuid', systemPrompt: 'x' } as never,
        },
      });
      expect(ok).toBe(true);
      const init = fetchMock.mock.calls[0]?.[1];
      const body = JSON.parse(String(init?.body));
      expect(body.agents.story.model).toBe('');
      expect(body.agents.prose_rewrite.model).toBe('');
      expect(body.agents.prose_rewrite.systemPrompt).toBe('x');
      expect(store.projectAgentDefaults.agents.story.model).toBe('');
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('saveAgentProjectDefaults 使用跨子域 BFF 地址并拒绝 200 text/html SPA 兜底响应', async () => {
    const originalFetch = globalThis.fetch;
    const fetchMock = vi.fn(
      async (_url: string, _init?: RequestInit) =>
        new Response('<!doctype html><html><body>SPA</body></html>', {
          status: 200,
          headers: { 'Content-Type': 'text/html' },
        }),
    );
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    configureBffRuntime({ baseUrl: 'https://bff.example.test' });
    try {
      const ok = await store.saveAgentProjectDefaults({
        version: 1,
        agents: { story: { model: 'x', systemPrompt: 'changed' } as never },
      });
      expect(ok).toBe(false);
      expect(fetchMock.mock.calls[0]?.[0]).toBe(
        'https://bff.example.test/api/defaults/agent-config',
      );
      expect(store.projectAgentDefaults.agents.story?.systemPrompt).not.toBe('changed');
    } finally {
      resetBffRuntimeConfig();
      globalThis.fetch = originalFetch;
    }
  });

  it('settings 应为响应式对象', () => {
    expect(store.settings).toBeDefined();
    expect(Array.isArray(store.settings.apiPool)).toBe(true);
    expect(store.settings.plotMode).toBe('off');
    expect(store.settings.memoryRecallCount).toBe(20);
    expect(store.settings.developerMode).toBe(false);
  });

  it('开发者模式默认关闭，并随设置袋持久化', async () => {
    expect(store.settings.developerMode).toBe(false);

    store.settings.developerMode = true;
    await nextTick();

    const saved = JSON.parse(localStorage.getItem('fated-poem-settings')!);
    expect(saved.developerMode).toBe(true);

    store.resetAll();
    expect(store.settings.developerMode).toBe(false);
  });

  it('直出结构化战斗默认关闭，恢复默认后仍为关', () => {
    expect(store.settings.directStructuredCombat).toBe(false);
    store.settings.directStructuredCombat = true;
    store.resetAll();
    expect(store.settings.directStructuredCombat).toBe(false);
  });

  it('实验性变量协议默认旧协议，随设置袋持久化，旧设置缺键取默认，恢复默认后回到旧协议', async () => {
    expect(store.settings.stateProtocol).toBe('legacy');

    store.settings.stateProtocol = 'tree';
    await nextTick();
    const saved = JSON.parse(localStorage.getItem('fated-poem-settings')!);
    expect(saved.stateProtocol).toBe('tree');

    store.$dispose();
    setActivePinia(createPinia());
    store = useSettingsStore();
    expect(store.settings.stateProtocol).toBe('tree');

    store.$dispose();
    store_.clear();
    store_.set('fated-poem-settings', JSON.stringify({ developerMode: true }));
    setActivePinia(createPinia());
    store = useSettingsStore();
    expect(store.settings.stateProtocol).toBe('legacy');

    store.settings.stateProtocol = 'tree';
    store.resetAll();
    expect(store.settings.stateProtocol).toBe('legacy');
  });

  it('移除旧版全局正文演出开关，保留演出控制条的收起偏好', async () => {
    store.$dispose();
    store_.clear();
    store_.set(
      'fated-poem-settings',
      JSON.stringify({ stagedNarrative: false, stagedControlsCollapsed: true }),
    );
    setActivePinia(createPinia());
    store = useSettingsStore();
    expect(store.settings).not.toHaveProperty('stagedNarrative');
    expect(store.settings.stagedControlsCollapsed).toBe(true);
    store.settings.stagedControlsCollapsed = false;
    await nextTick();
    const saved = JSON.parse(localStorage.getItem('fated-poem-settings')!);
    expect(saved).not.toHaveProperty('stagedNarrative');
    expect(saved.stagedControlsCollapsed).toBe(false);
  });

  it('阅读模式默认原版，视觉小说随设置持久化，重置后回到原版', async () => {
    expect(store.settings.readingMode).toBe('scroll');
    store.settings.readingMode = 'novel';
    await nextTick();

    store.$dispose();
    setActivePinia(createPinia());
    store = useSettingsStore();
    expect(store.settings.readingMode).toBe('novel');
    store.resetAll();
    expect(store.settings.readingMode).toBe('scroll');
  });

  it.each([undefined, null, 'unknown'])('旧设置或无效阅读模式 %s 回落到原版', (readingMode) => {
    store.$dispose();
    store_.set('fated-poem-settings', JSON.stringify({ readingMode, systemEventsVisible: false }));
    setActivePinia(createPinia());
    store = useSettingsStore();
    expect(store.settings.readingMode).toBe('scroll');
    expect(store.settings.systemEventsVisible).toBe(false);
  });

  it('行动面板样式默认对决条，修改后落 localStorage，恢复默认回到对决条', async () => {
    expect(store.settings.actionPanelStyle).toBe('duel');

    store.settings.actionPanelStyle = 'floating';
    await nextTick();
    const saved = JSON.parse(localStorage.getItem('fated-poem-settings')!);
    expect(saved.actionPanelStyle).toBe('floating');

    store.resetAll();
    expect(store.settings.actionPanelStyle).toBe('duel');
  });

  it('旧设置缺 actionPanelStyle 时取对决条，已存的样式保持', () => {
    store.$dispose();
    store_.clear();
    store_.set('fated-poem-settings', JSON.stringify({ developerMode: true }));
    setActivePinia(createPinia());
    store = useSettingsStore();
    expect(store.settings.actionPanelStyle).toBe('duel');

    store.$dispose();
    store_.clear();
    store_.set('fated-poem-settings', JSON.stringify({ actionPanelStyle: 'card' }));
    setActivePinia(createPinia());
    store = useSettingsStore();
    expect(store.settings.actionPanelStyle).toBe('card');
  });

  it('完整运行日志默认关闭、粒度默认 trace，且独立于开发者模式', async () => {
    expect(store.settings.engineLogEnabled).toBe(false);
    expect(store.settings.engineLogLevel).toBe('trace');

    store.settings.developerMode = true;
    await nextTick();
    expect(store.settings.engineLogEnabled).toBe(false);

    store.settings.engineLogEnabled = true;
    store.settings.engineLogLevel = 'info';
    await nextTick();
    const saved = JSON.parse(localStorage.getItem('fated-poem-settings')!);
    expect(saved.engineLogEnabled).toBe(true);
    expect(saved.engineLogLevel).toBe('info');

    store.resetAll();
    expect(store.settings.engineLogEnabled).toBe(false);
    expect(store.settings.engineLogLevel).toBe('trace');
  });

  it('插件「跟随文件夹自动重载」默认关闭', () => {
    expect(store.settings.pluginDevAutoReload).toBe(false);
  });

  it('修改 settings 应自动写 localStorage', async () => {
    await store.initApiSecrets();
    store.settings.apiPool = [
      {
        id: '1',
        name: 'test',
        baseUrl: 'http://a',
        apiKey: 'k',
        maskedKey: '***',
        model: 'm',
        models: ['m'],
        apiType: 'chat',
      },
    ];
    await nextTick();
    const raw = localStorage.getItem('fated-poem-settings');
    expect(raw).toBeTruthy();
    const parsed = JSON.parse(raw!);
    expect(parsed.apiPool).toBeUndefined();
    expect(raw).not.toContain('"k"');
  });

  it('API 密钥写入 Dexie，运行时可读但 localStorage 只留脱敏元数据', async () => {
    await store.initApiSecrets();
    await store.saveApiEntry({
      id: 'secure-1',
      name: 'secure',
      baseUrl: 'https://api.example.test',
      apiKey: 'sk-runtime-secret',
      maskedKey: 'sk-***cret',
      model: 'model-1',
      models: ['model-1'],
      apiType: 'chat',
    });

    expect(store.settings.apiPool[0].apiKey).toBe('sk-runtime-secret');
    expect((await getApiEndpoints())[0].apiKey).toBe('sk-runtime-secret');
    const raw = localStorage.getItem('fated-poem-settings')!;
    expect(raw).not.toContain('sk-runtime-secret');
    expect(JSON.parse(raw).apiPool).toBeUndefined();
  });

  it('🆕 T4：contextWindowTokens 跟着端点条目一起持久化（localStorage + Dexie）', async () => {
    await store.initApiSecrets();
    await store.saveApiEntry({
      id: 'ctx-1',
      name: 'ctx',
      baseUrl: 'https://api.example.test',
      apiKey: 'sk-ctx',
      maskedKey: 'sk-***-ctx',
      model: 'model-1',
      models: ['model-1'],
      apiType: 'chat',
      contextWindowTokens: 128000,
    });

    expect(store.settings.apiPool[0].contextWindowTokens).toBe(128000);
    const raw = JSON.parse(localStorage.getItem('fated-poem-settings')!);
    expect(raw.apiPool).toBeUndefined();
    const rows = await getApiEndpoints();
    expect(rows[0].contextWindowTokens).toBe(128000);
  });

  it('RPM 限制按端点与密钥指纹持久化，编辑凭据时迁移到新组合', async () => {
    await store.initApiSecrets();
    const endpoint = {
      id: 'rpm-1',
      name: 'RPM endpoint',
      baseUrl: 'https://rpm.example.test/v1/',
      apiKey: 'sk-rpm-old',
      maskedKey: 'sk-***-old',
      model: 'model-1',
      models: ['model-1'],
      apiType: 'chat' as const,
    };
    await store.saveApiEntry(endpoint);
    const oldCredentialId = await credentialIdFor(endpoint);
    await store.saveRpmPolicies([
      { credentialId: oldCredentialId, rpmLimit: 12, updatedAt: Date.now() },
    ]);

    await store.saveApiEntry({
      ...endpoint,
      baseUrl: 'https://rpm.example.test/v2',
      apiKey: 'sk-rpm-new',
      maskedKey: 'sk-***-new',
    });

    const newCredentialId = await credentialIdFor({
      baseUrl: 'https://rpm.example.test/v2',
      apiKey: 'sk-rpm-new',
    });
    expect(await getApiRpmPolicies()).toEqual([
      expect.objectContaining({ credentialId: newCredentialId, rpmLimit: 12 }),
    ]);
    expect(store.apiRpmPolicies).toEqual([
      expect.objectContaining({ credentialId: newCredentialId, rpmLimit: 12 }),
    ]);
  });

  it('重载整库 API 数据时同步激活恢复的 RPM 策略', async () => {
    await store.initApiSecrets();
    const endpoint = {
      id: 'restored-rpm',
      name: 'Restored endpoint',
      baseUrl: 'https://restored.example.test/v1',
      apiKey: 'sk-restored',
      maskedKey: 'sk-***ored',
      model: 'model-1',
      models: ['model-1'],
      apiType: 'chat' as const,
    };
    await store.saveApiEntry(endpoint);
    const credentialId = await credentialIdFor(endpoint);
    await store.saveRpmPolicies([{ credentialId, rpmLimit: 3, updatedAt: 1 }]);
    await getDatabase().apiRateLimitPolicies.put({ credentialId, rpmLimit: 1, updatedAt: 2 });

    await store.reloadApiEntries();

    expect(store.apiRpmPolicies).toEqual([{ credentialId, rpmLimit: 1, updatedAt: 2 }]);

    const credential = {
      baseUrl: endpoint.baseUrl,
      apiKey: endpoint.apiKey,
      label: endpoint.name,
    };
    const dispatch = vi.fn(async () => 'ok');
    await scheduleApiRequest(credential, undefined, dispatch);
    const waitVisible = new Promise<void>((resolve) => {
      const unsubscribe = subscribeApiRpmWaits((snapshot) => {
        if (snapshot.waits.length === 0) return;
        unsubscribe();
        resolve();
      });
    });
    const queued = scheduleApiRequest(credential, undefined, dispatch);
    await waitVisible;
    expect(dispatch).toHaveBeenCalledTimes(1);

    replaceApiRpmPolicies([]);
    await expect(queued).resolves.toBe('ok');
  });

  it('只擦除已迁移的 apiPool 密钥，不删除未知嵌套数据', () => {
    const serialized = serializeSettingsForLocalStorage({
      apiPool: [{ id: 'managed', apiKey: 'sk-managed' }],
      extensionData: { apiKey: 'not-an-api-pool-secret' },
    });

    expect(JSON.parse(serialized)).toEqual({
      apiPool: [{ id: 'managed', apiKey: '' }],
      extensionData: { apiKey: 'not-an-api-pool-secret' },
    });
  });

  it('不再持久化已退役的战斗双角色试运行开关', () => {
    const serialized = serializeSettingsForLocalStorage({
      combatAgentSplitEnabled: false,
      developerMode: true,
    });

    expect(JSON.parse(serialized)).toEqual({ developerMode: true });
  });

  it('旧 localStorage 密钥校验落库后才擦除，并在运行时恢复', async () => {
    store_.set(
      'fated-poem-settings',
      JSON.stringify({
        plotMode: 'main',
        apiPool: [
          {
            id: 'legacy-1',
            name: 'legacy',
            baseUrl: 'https://legacy.example.test',
            apiKey: 'sk-legacy-secret',
            maskedKey: 'sk-***cret',
            model: 'legacy-model',
            models: ['legacy-model'],
            apiType: 'chat',
          },
        ],
      }),
    );
    setActivePinia(createPinia());
    const legacyStore = useSettingsStore();

    const outcome = await legacyStore.initApiSecrets();

    expect(outcome.status).toBe('migrated');
    expect(legacyStore.settings.apiPool[0].apiKey).toBe('sk-legacy-secret');
    expect((await getApiEndpoints())[0].apiKey).toBe('sk-legacy-secret');
    expect(localStorage.getItem('fated-poem-settings')).not.toContain('sk-legacy-secret');
  });

  it('再次创建 store 应从 localStorage 恢复', () => {
    store.settings.plotMode = 'main';
    const store2 = useSettingsStore();
    expect(store2.settings.plotMode).toBe('main');
  });

  it('resetAll 应恢复默认值', () => {
    store.settings.plotMode = 'main';
    store.resetAll();
    expect(store.settings.plotMode).toBe('off');
  });

  it('getStorageUsage 应返回用量信息', async () => {
    const info = await store.getStorageUsage();
    if (info) {
      expect(info.used).toBeGreaterThanOrEqual(0);
      expect(info.quota).toBeGreaterThan(0);
    }
  });

  it('settings 中所有默认字段应存在', () => {
    const keys = Object.keys(store.settings);
    expect(keys).toContain('apiPool');
    // Q-18: 12 张 per-Agent map 已合并成一张 `agents` 表
    expect(keys).toContain('agents');
    expect(keys).not.toContain('agentModels');
    // D22（内容-引擎分离波 1）：presets 镜像已删，真源在 Dexie（usePresets composable）；
    // settings 只留 activePresetId。与 worldBooks 同口径 —— 不留默认值避免消费端误以为是真相。
    expect(keys).not.toContain('presets');
    expect(keys).toContain('activePresetId');
    expect(keys).toContain('plotMode');
    expect(keys).toContain('plotDurationYears');
    expect(keys).toContain('plotDifficultyTier');
    expect(keys).toContain('plotAllowNonWorldbookNpc');
    expect(keys).toContain('plotGenrePreference');
    expect(keys).toContain('plotCustomPreference');
    expect(keys).toContain('plotFocusRegion');
    expect(keys).toContain('plotTabooContent');
    expect(keys).toContain('plotChapterCount');
    expect(keys).toContain('plotEventsPerChapter');
    expect(keys).toContain('memoryRecallCount');
    expect(keys).toContain('memoryCacheStrategy');
    expect(keys).toContain('developerMode');
  });

  // ═══ 图像设置：构造完成的那一拍就必须是合法袋子 ═══
  //
  // image-settings-migration.ts 的文件头写着「必须在 ref() 之前，否则设置页那一拍会
  // 炸在 undefined 上」—— 那是一条**关于 store 怎么接线**的断言，而此前只有纯函数级
  // 用例：把 settings-store 里那两行删掉，纯函数测试一条都不会红。

  /** 用一份指定的 localStorage 内容重新构造一个 store（迁移只在构造期跑一次） */
  function bootWith(payload: Record<string, unknown>) {
    store_.clear();
    store_.set('fated-poem-settings', JSON.stringify(payload));
    setActivePinia(createPinia());
    return useSettingsStore();
  }

  it('v1 平铺档案：useSettingsStore() 返回时已是袋子形状，旧平铺键一个不剩', () => {
    const s = bootWith({
      imageEndpointId: 'ep_nai',
      imageModel: 'nai-diffusion-3',
      imageSampler: 'k_dpmpp_2m',
      imageMaxPerMessage: 5,
      imageMaxPerHour: 7,
      imageQualitySuffix: 'mine',
    });

    expect(s.settings.imageNovelai).toEqual({
      endpointId: 'ep_nai',
      model: 'nai-diffusion-3',
      sampler: 'k_dpmpp_2m',
      noiseSchedule: 'karras',
      ucPreset: 0,
      tier: 'unset',
      maxPerMessage: 5,
      maxPerHour: 7,
    });
    expect(s.settings.imageDialectOverrides).toEqual({
      'danbooru-anime': { qualitySuffix: 'mine' },
    });
    for (const key of ['imageEndpointId', 'imageModel', 'imageSampler', 'imageQualitySuffix']) {
      expect(key in s.settings).toBe(false);
    }
  });

  it('🔴 已迁过的档案里袋子被写坏 → 构造时就修好（此前只有带旧键时才修）', () => {
    // 症状不在这里：下游 checkQuota 读 `s.imageNovelai.maxPerMessage`，
    // 袋子是 null / 数字时直接 TypeError 炸在 admitAndEnqueue 里。
    const s = bootWith({ imageNovelai: null, imageComfy: 5, imageDialectOverrides: 'nope' });

    expect(s.settings.imageNovelai.maxPerMessage).toBe(2);
    expect(s.settings.imageComfy.baseUrl).toBe('http://127.0.0.1:8188');
    expect(s.settings.imageDialectOverrides).toEqual({});
  });

  it('🔴 袋内缺字段用 getDefaults() 补齐 —— 浅合并只盖一层，缺的格不会自己出现', () => {
    const s = bootWith({ imageNovelai: { endpointId: 'ep', maxPerMessage: 4 } });

    // 模块兜底那份 model 是空串；这里必须是生产默认值 → 证明 store 确实把 defaults 传了进去
    expect(s.settings.imageNovelai.model).toBe('nai-diffusion-4-5-full');
    expect(s.settings.imageNovelai.tier).toBe('unset');
    expect(s.settings.imageNovelai.maxPerHour).toBe(20);
    // 用户存过的两格原样保留
    expect(s.settings.imageNovelai.endpointId).toBe('ep');
    expect(s.settings.imageNovelai.maxPerMessage).toBe(4);
  });

  it('预设条目开关覆写层默认空表；存过的照常恢复，写坏的值在构造时收敛', () => {
    expect(store.settings.presetEntryToggles).toEqual({});

    const kept = bootWith({ presetEntryToggles: { p1: { a: false, b: true } } });
    expect(kept.settings.presetEntryToggles).toEqual({ p1: { a: false, b: true } });
    kept.$dispose();

    const broken = bootWith({
      presetEntryToggles: { p1: { a: 'no', b: false }, p2: null, p3: { x: 1 }, p4: [] },
    });
    expect(broken.settings.presetEntryToggles).toEqual({ p1: { b: false } });
    broken.$dispose();

    const garbage = bootWith({ presetEntryToggles: [1, 2] });
    expect(garbage.settings.presetEntryToggles).toEqual({});
    garbage.$dispose();
  });

  it('剧情系统新档默认值形状对齐 create-store', () => {
    expect(store.settings.plotMode).toBe('off');
    expect(store.settings.plotDurationYears).toBe(5);
    expect(store.settings.plotDifficultyTier).toBe('adaptive');
    expect(store.settings.plotAllowNonWorldbookNpc).toBe(true);
    expect(store.settings.plotGenrePreference).toEqual(['combat', 'social']);
    expect(store.settings.plotCustomPreference).toBe('');
    expect(store.settings.plotFocusRegion).toBe('');
    expect(store.settings.plotTabooContent).toBe('');
    expect(store.settings.plotChapterCount).toBe(0);
    expect(store.settings.plotEventsPerChapter).toBe(0);
  });

  // ═══════════════════════════════════════════════════════════
  // 构造期启动任务（`setTimeout(0)`）的两条回归
  //
  // 同一个根因的两个症状：那个任务此前**绕开 `saveNow()` 直接写 localStorage**，
  // 而且**无主** —— 不随 store 销毁而取消。
  // 两条都用宏任务推进强制交错，不依赖机器负载。
  // ═══════════════════════════════════════════════════════════
  const drainMacrotasks = async (n: number) => {
    for (let i = 0; i < n; i++) await new Promise((r) => setTimeout(r, 0));
  };

  it('启动任务不得在密钥迁移验证通过之前覆写 localStorage（老档唯一副本保护）', async () => {
    // 老档：密钥的**唯一副本**还在 localStorage；另有一个 presets 键触发镜像迁移。
    store_.set(
      'fated-poem-settings',
      JSON.stringify({
        presets: [],
        apiPool: [
          {
            id: 'legacy-1',
            name: 'legacy',
            baseUrl: 'https://legacy.example.test',
            apiKey: 'sk-only-copy',
            maskedKey: 'sk-***copy',
            model: 'legacy-model',
            models: ['legacy-model'],
            apiType: 'chat',
          },
        ],
      }),
    );
    setActivePinia(createPinia());
    const legacyStore = useSettingsStore();

    // 刻意**不**调 initApiSecrets —— 模拟启动任务先于迁移落地那一拍
    await drainMacrotasks(6);

    // 🔴 迁移尚未验证，localStorage 仍是唯一副本，一个字节都不许动。
    //    此前这里会被写成 `apiKey: ""`：Dexie 若写不进（无痕 / 配额 / IndexedDB 不可用），
    //    用户的密钥就永久没了。
    expect(localStorage.getItem('fated-poem-settings')).toContain('sk-only-copy');

    // 迁移跑完之后才允许脱敏落盘，且运行时仍读得到
    const outcome = await legacyStore.initApiSecrets();
    expect(outcome.status).toBe('migrated');
    expect(legacyStore.settings.apiPool[0].apiKey).toBe('sk-only-copy');
    expect(localStorage.getItem('fated-poem-settings')).not.toContain('sk-only-copy');
    legacyStore.$dispose();
  });

  it('出厂预设来源 = 内嵌 story ∪ provider presets.json（逐 id 播种，对齐装包态）', async () => {
    // 抽干启动链遗留任务，避免它们的 loadAgentProjectDefaults 与本次 spy 抢跑
    await drainMacrotasks(6);
    const db = getDatabase();
    await db.presets.clear();

    const { useContentStore } = await import('../../../src/ui/stores/content-store');
    const cs = useContentStore();
    const presetOf = (id: string, name: string) => ({
      id,
      name,
      settings: {},
      createdAt: 1,
      updatedAt: 1,
    });
    vi.spyOn(cs, 'loadProjectDefaults').mockResolvedValue({
      version: 1,
      agents: {
        story: { presetId: 'story-preset', preset: presetOf('story-preset', '故事预设') },
      },
    } as never);
    vi.spyOn(cs, 'resolveProjectPresets').mockResolvedValue([
      presetOf('extra-preset', '额外默认'),
      // 与内嵌 story 同 id 的一条：📌 2026-11-17 起 provider 版优先（与装包写入的同源），
      //    此前是内嵌版优先 —— 两份不一致时播种与装包互相覆盖、升级报虚假冲突
      presetOf('story-preset', '重复'),
    ] as never);

    await store.loadAgentProjectDefaults();

    const rows = await db.presets.toArray();
    expect(rows.map((p) => p.id).sort()).toEqual(['extra-preset', 'story-preset']);
    expect(rows.find((p) => p.id === 'story-preset')?.name).toBe('重复');
    // 选择键不再被「补成默认」：空串即跟随默认，生效预设由读取侧解析
    expect(store.settings.activePresetId).toBe('');
    const { effectivePresetFrom, usePresets } =
      await import('../../../src/ui/composables/usePresets');
    expect(
      effectivePresetFrom(store.settings, 'story', rows, store.projectAgentDefaults.agents)
        .presetId,
    ).toBe('story-preset');
    // 📌 2026-11-14：出厂文件播种进 Dexie 的预设归内容所有（只读），不算「我的预设」
    const origin = (id: string) => usePresets().catalog.value.find((e) => e.preset.id === id);
    expect(origin('extra-preset')).toMatchObject({ origin: 'content', readonly: true });
    expect(origin('story-preset')).toMatchObject({ origin: 'content', readonly: true });
  });

  it('预设选择归一：等于默认的清空，暂时缺席的 id 保留', async () => {
    await drainMacrotasks(6);
    await getDatabase().presets.clear();
    const { useContentStore } = await import('../../../src/ui/stores/content-store');
    const cs = useContentStore();
    vi.spyOn(cs, 'loadProjectDefaults').mockResolvedValue({
      version: 1,
      agents: {
        story: {
          presetId: 'story-preset',
          preset: { id: 'story-preset', name: '故事', settings: {}, createdAt: 1, updatedAt: 1 },
        },
      },
    } as never);
    vi.spyOn(cs, 'resolveProjectPresets').mockResolvedValue([] as never);

    store.settings.activePresetId = 'story-preset';
    store.settings.directPresetId = 'locked-pack-direct';
    await store.loadAgentProjectDefaults();
    expect(store.settings.activePresetId).toBe('');
    expect(store.settings.directPresetId).toBe('locked-pack-direct');
  });

  describe('出厂预设按播种指纹同步（2026-11-17）', () => {
    type Row = {
      id: string;
      name: string;
      settings: Record<string, unknown>;
      createdAt: number;
      updatedAt: number;
      scope?: 'story' | 'direct';
      factorySeedHash?: string;
    };
    const factoryOf = (id: string, name: string, content: string, ts = 1): Row => ({
      id,
      name,
      settings: { prompts: [{ identifier: 'main', content }] },
      createdAt: ts,
      updatedAt: ts,
    });

    /** 准备一组出厂预设：story-preset 内嵌在默认层，extra-preset 来自 presets.json */
    async function arrange(story: Row, extra: Row) {
      const { useContentStore } = await import('../../../src/ui/stores/content-store');
      const cs = useContentStore();
      const defaults = vi.spyOn(cs, 'loadProjectDefaults').mockResolvedValue({
        version: 1,
        agents: { story: { presetId: story.id, preset: story } },
      } as never);
      vi.spyOn(cs, 'resolveProjectPresets').mockResolvedValue([extra] as never);
      return defaults;
    }

    async function stampOf(row: Row) {
      const { stampFactoryPreset } = await import('@engine/prompts/factory-preset-sync');
      return stampFactoryPreset(row as never) as unknown as Row;
    }

    async function originOf(id: string) {
      const { usePresets } = await import('../../../src/ui/composables/usePresets');
      return usePresets().catalog.value.find((e) => e.preset.id === id);
    }

    it('a：空库播种后每行带指纹，目录里算内容包', async () => {
      await drainMacrotasks(6);
      const db = getDatabase();
      await db.presets.clear();
      await arrange(
        factoryOf('story-preset', '故事', '甲'),
        factoryOf('extra-preset', '额外', '乙'),
      );

      await store.loadAgentProjectDefaults();

      const { factoryPresetFingerprint } = await import('@engine/prompts/factory-preset-sync');
      const rows = await db.presets.toArray();
      expect(rows).toHaveLength(2);
      for (const row of rows) expect(row.factorySeedHash).toBe(factoryPresetFingerprint(row));
      expect(await originOf('story-preset')).toMatchObject({ origin: 'content', readonly: true });
      expect(await originOf('extra-preset')).toMatchObject({ origin: 'content', readonly: true });
    });

    it('b：有指纹未改、出厂 prompts 变了 → 覆盖，行数不变', async () => {
      await drainMacrotasks(6);
      const db = getDatabase();
      await db.presets.clear();
      await db.presets.bulkPut([
        (await stampOf(factoryOf('story-preset', '故事', '旧'))) as never,
        (await stampOf(factoryOf('extra-preset', '额外', '乙'))) as never,
      ]);
      await arrange(
        factoryOf('story-preset', '故事', '新'),
        factoryOf('extra-preset', '额外', '乙'),
      );

      await store.loadAgentProjectDefaults();

      const rows = await db.presets.toArray();
      expect(rows).toHaveLength(2);
      expect(rows.find((r) => r.id === 'story-preset')!.settings).toEqual({
        prompts: [{ identifier: 'main', content: '新' }],
      });
    });

    it('c：无指纹但内容相同（只有时间戳不同）→ 只补指纹，不留副本、不动时间戳', async () => {
      await drainMacrotasks(6);
      const db = getDatabase();
      await db.presets.clear();
      await db.presets.bulkPut([
        factoryOf('story-preset', '故事', '甲', 77) as never,
        factoryOf('extra-preset', '额外', '乙', 88) as never,
      ]);
      await arrange(
        factoryOf('story-preset', '故事', '甲'),
        factoryOf('extra-preset', '额外', '乙'),
      );

      await store.loadAgentProjectDefaults();

      const rows = await db.presets.toArray();
      expect(rows).toHaveLength(2);
      const story = rows.find((r) => r.id === 'story-preset')!;
      expect(story.factorySeedHash).toBeTruthy();
      expect(story.updatedAt).toBe(77);
      expect(rows.find((r) => r.id === 'extra-preset')!.updatedAt).toBe(88);
    });

    it('d：无指纹且内容不同 → 多一条玩家副本，出厂行换成新内容，选择键不变，再加载不再多副本', async () => {
      await drainMacrotasks(6);
      const db = getDatabase();
      await db.presets.clear();
      await db.presets.bulkPut([
        factoryOf('story-preset', '故事', '甲') as never,
        factoryOf('extra-preset', '额外', '玩家就地改过') as never,
      ]);
      await arrange(
        factoryOf('story-preset', '故事', '甲'),
        factoryOf('extra-preset', '额外', '新出厂'),
      );
      store.settings.activePresetId = 'extra-preset';
      store.settings.directPresetId = 'extra-preset';
      store.settings.directCachedPresetId = 'extra-preset';

      await store.loadAgentProjectDefaults();

      const rows = await db.presets.toArray();
      expect(rows).toHaveLength(3);
      const backup = rows.find((r) => r.name === '额外（更新前备份）')!;
      expect(backup).toBeDefined();
      expect(backup.factorySeedHash).toBeUndefined();
      expect(backup.settings).toEqual({
        prompts: [{ identifier: 'main', content: '玩家就地改过' }],
      });
      expect(rows.find((r) => r.id === 'extra-preset')!.settings).toEqual({
        prompts: [{ identifier: 'main', content: '新出厂' }],
      });
      expect(await originOf(backup.id)).toMatchObject({ origin: 'user', readonly: false });
      expect(store.settings.activePresetId).toBe('extra-preset');
      expect(store.settings.directPresetId).toBe('extra-preset');
      expect(store.settings.directCachedPresetId).toBe('extra-preset');
      const { useUIStore } = await import('../../../src/ui/stores/ui-store');
      const toast = useUIStore().toasts.find((t) => t.message.includes('额外（更新前备份）'));
      expect(toast).toMatchObject({ type: 'warning', duration: 0 });

      await store.loadAgentProjectDefaults();
      expect(await db.presets.count()).toBe(3);
    });

    it('e：有指纹但内容被就地改过 → 同样先另存副本再覆盖', async () => {
      await drainMacrotasks(6);
      const db = getDatabase();
      await db.presets.clear();
      const stamped = await stampOf(factoryOf('extra-preset', '额外', '乙'));
      await db.presets.bulkPut([
        (await stampOf(factoryOf('story-preset', '故事', '甲'))) as never,
        { ...stamped, settings: { prompts: [{ identifier: 'main', content: '改过' }] } } as never,
      ]);
      await arrange(
        factoryOf('story-preset', '故事', '甲'),
        factoryOf('extra-preset', '额外', '新'),
      );
      store.settings.activePresetId = 'extra-preset';

      await store.loadAgentProjectDefaults();

      const rows = await db.presets.toArray();
      expect(rows).toHaveLength(3);
      const backup = rows.find((r) => r.name === '额外（更新前备份）')!;
      expect(backup.settings).toEqual({ prompts: [{ identifier: 'main', content: '改过' }] });
      expect(backup.factorySeedHash).toBeUndefined();
      expect(rows.find((r) => r.id === 'extra-preset')!.settings).toEqual({
        prompts: [{ identifier: 'main', content: '新' }],
      });
      expect(store.settings.activePresetId).toBe('extra-preset');
    });

    it('f：只有 name 变了 → 覆盖，无副本', async () => {
      await drainMacrotasks(6);
      const db = getDatabase();
      await db.presets.clear();
      await db.presets.bulkPut([
        (await stampOf(factoryOf('story-preset', '故事', '甲'))) as never,
        (await stampOf(factoryOf('extra-preset', '额外', '乙'))) as never,
      ]);
      await arrange(
        factoryOf('story-preset', '故事', '甲'),
        factoryOf('extra-preset', '新名字', '乙'),
      );

      await store.loadAgentProjectDefaults();

      const rows = await db.presets.toArray();
      expect(rows).toHaveLength(2);
      expect(rows.find((r) => r.id === 'extra-preset')!.name).toBe('新名字');
    });

    it('g：读库之后运行时修订号变了 → 这一轮不写，下一轮重读后再写', async () => {
      await drainMacrotasks(6);
      const db = getDatabase();
      await db.presets.clear();
      const defaults = await arrange(
        factoryOf('story-preset', '故事', '甲'),
        factoryOf('extra-preset', '额外', '乙'),
      );
      const { setRuntimePackBooks } = await import('@engine/content/pack-runtime');
      const events: string[] = [];
      const table = db.presets;
      const originalToArray = table.toArray.bind(table);
      const originalBulkPut = table.bulkPut.bind(table);
      let reads = 0;
      const readSpy = vi.spyOn(table, 'toArray').mockImplementation((async () => {
        const rows = await originalToArray();
        events.push('read');
        // 第一次读库之后把修订号 +1：模拟读库那一拍里装包 / 叠加层更新
        if (++reads === 1) setRuntimePackBooks([]);
        return rows;
      }) as never);
      const writeSpy = vi.spyOn(table, 'bulkPut').mockImplementation(((rows: never) => {
        events.push('write');
        return originalBulkPut(rows);
      }) as never);
      try {
        await store.loadAgentProjectDefaults();
      } finally {
        readSpy.mockRestore();
        writeSpy.mockRestore();
      }

      expect(events.slice(0, 3)).toEqual(['read', 'read', 'write']);
      expect(defaults.mock.calls.length).toBeGreaterThanOrEqual(2);
      expect(await db.presets.count()).toBe(2);
    });
  });

  describe('🔴 默认层加载不许以「丢掉结果」收尾（2026-11-14）', () => {
    const storyDefaults = () =>
      ({
        version: 1,
        agents: {
          story: {
            presetId: 'story-preset',
            preset: { id: 'story-preset', name: '故事', settings: {}, createdAt: 1, updatedAt: 1 },
          },
        },
      }) as never;

    async function spyContent() {
      const { useContentStore } = await import('../../../src/ui/stores/content-store');
      const cs = useContentStore();
      vi.spyOn(cs, 'resolveProjectPresets').mockResolvedValue([] as never);
      return cs;
    }

    it('加载期间运行时修订号变了（hydrate / 世界书叠加层都会 +1）：再来一轮，默认层照收、出厂预设照播', async () => {
      await drainMacrotasks(6);
      const db = getDatabase();
      await db.presets.clear();
      const cs = await spyContent();
      const { setRuntimePackBooks } = await import('@engine/content/pack-runtime');
      let calls = 0;
      vi.spyOn(cs, 'loadProjectDefaults').mockImplementation(async () => {
        calls++;
        // 模拟 loadProjectDefaults 自己的 hydrate 把修订号 +1（只在第一轮）
        if (calls === 1) setRuntimePackBooks([]);
        return storyDefaults();
      });

      await store.loadAgentProjectDefaults();

      expect(Object.keys(store.projectAgentDefaults.agents)).toEqual(['story']);
      expect(calls).toBeGreaterThanOrEqual(2);
      expect(await db.presets.get('story-preset')).toBeDefined();
    });

    it('修订号每轮都在变：有上限地重来，最后一轮的结果照收', async () => {
      await drainMacrotasks(6);
      const db = getDatabase();
      await db.presets.clear();
      const cs = await spyContent();
      const { setRuntimePackBooks } = await import('@engine/content/pack-runtime');
      const spy = vi.spyOn(cs, 'loadProjectDefaults').mockImplementation(async () => {
        setRuntimePackBooks([]);
        return storyDefaults();
      });

      await store.loadAgentProjectDefaults();

      expect(spy.mock.calls.length).toBeLessThanOrEqual(5);
      expect(Object.keys(store.projectAgentDefaults.agents)).toEqual(['story']);
      expect(await db.presets.get('story-preset')).toBeDefined();
    });

    it('store 销毁后：在途那一轮收尾即止，不再重来、不再播种；之后的调用不再发起加载', async () => {
      await drainMacrotasks(6);
      const db = getDatabase();
      await db.presets.clear();
      const cs = await spyContent();
      const { setRuntimePackBooks } = await import('@engine/content/pack-runtime');
      let release!: () => void;
      const gate = new Promise<void>((r) => (release = r));
      const spy = vi.spyOn(cs, 'loadProjectDefaults').mockImplementation(async () => {
        // 每轮都把修订号 +1：没有销毁检查时会一路重来到上限
        setRuntimePackBooks([]);
        await gate;
        return storyDefaults();
      });

      const pending = store.loadAgentProjectDefaults();
      await vi.waitFor(() => expect(spy).toHaveBeenCalledTimes(1));
      store.$dispose();
      // 销毁后的调用只返回在途那一轮，不排下一轮
      const tail = store.loadAgentProjectDefaults();
      release();
      await pending;
      await tail;

      expect(spy).toHaveBeenCalledTimes(1);
      expect(store.projectAgentDefaults.agents).toEqual({});
      expect(await db.presets.get('story-preset')).toBeUndefined();

      await store.loadAgentProjectDefaults();
      expect(spy).toHaveBeenCalledTimes(1);
    });

    it('运行时载荷换了：默认层先清空，随后自动重载', async () => {
      await drainMacrotasks(6);
      const cs = await spyContent();
      const spy = vi.spyOn(cs, 'loadProjectDefaults').mockResolvedValue(storyDefaults());
      await store.loadAgentProjectDefaults();
      expect(Object.keys(store.projectAgentDefaults.agents)).toEqual(['story']);
      const before = spy.mock.calls.length;

      const { installRuntimePack } = await import('@engine/content/pack-runtime');
      installRuntimePack({ packId: 'fixture-swap' } as never, false);
      // 清空是同步的 —— 绝不拿对着旧载荷解析出来的默认层继续用
      expect(store.projectAgentDefaults.agents).toEqual({});
      await vi.waitFor(() =>
        expect(Object.keys(store.projectAgentDefaults.agents)).toEqual(['story']),
      );
      expect(spy.mock.calls.length).toBeGreaterThan(before);

      installRuntimePack(undefined, false);
      await vi.waitFor(() =>
        expect(Object.keys(store.projectAgentDefaults.agents)).toEqual(['story']),
      );
    });
  });

  it('旧版落盘的内置直出预设：原样的删掉，改过的另存为玩家预设并改指选择', async () => {
    await drainMacrotasks(6);
    const db = getDatabase();
    await db.presets.clear();
    const { createDirectPreset, createCachedDirectPreset } =
      await import('../../../src/core/prompts/direct-prompt');
    await db.presets.put({ ...createDirectPreset(), updatedAt: 123 });
    const edited = {
      ...createCachedDirectPreset(),
      fixedSystem: '玩家改过的风格',
      updatedAt: 9,
      factorySeedHash: 'stale',
    };
    await db.presets.put(edited);
    store.settings.directCachedPresetId = edited.id;
    // 原样的旧落盘行被删时，指向它的选择键清回「跟随默认」（只在这次迁移里清）
    store.settings.directPresetId = createDirectPreset().id;

    await store.normalizePresetSelections();
    expect(store.settings.directPresetId).toBeUndefined();

    const rows = await db.presets.toArray();
    expect(rows.some((p) => p.id === createDirectPreset().id)).toBe(false);
    expect(rows.some((p) => p.id === edited.id)).toBe(false);
    const copy = rows.find((p) => p.name === `${edited.name}（我的修改）`);
    expect(copy).toMatchObject({ scope: 'direct', fixedSystem: '玩家改过的风格' });
    // 副本是玩家预设，不带播种指纹（2026-11-17）
    expect('factorySeedHash' in copy!).toBe(false);
    expect(store.settings.directCachedPresetId).toBe(copy!.id);
    // 幂等：再跑一次不再产生副本
    await store.normalizePresetSelections();
    expect(
      (await db.presets.toArray()).filter((p) => p.name.endsWith('（我的修改）')),
    ).toHaveLength(1);
  });

  it('已销毁的 store 不得再把自己的快照写回 localStorage', async () => {
    // 先把**其它**用例遗留的启动任务抽干 —— 它们经 beautifier-store 的
    // `useSettingsStore()` 会写到「当时活跃」的那个 store 上，与本条要测的东西无关。
    await drainMacrotasks(6);

    setActivePinia(createPinia());
    const ghost = useSettingsStore();
    ghost.settings.apiPool = [
      {
        id: 'ghost-1',
        name: 'ghost',
        baseUrl: 'http://ghost',
        apiKey: 'k',
        maskedKey: '***',
        model: 'm',
        models: ['m'],
        apiType: 'chat',
      },
    ] as never;

    // 下一个用例的 afterEach/beforeEach 形状：销毁 → 清空 → 让出事件循环。
    // 🔴 2026-08-16（真实根因）：**必须在让出事件循环之前把活跃 pinia 换掉**。
    //    幽灵 store 的构造期启动链（loadAgentProjectDefaults → content-store →
    //    beautifier-store.refreshPresetRules → useSettingsStore()）在 $dispose 后
    //    仍会跑完它的 await 段；那一刻 `useSettingsStore()` 解析的是「当时活跃的
    //    pinia」。若活跃 pinia 还是幽灵的（未换），Pinia 会在**同一个 pinia** 上
    //    重建同名 store，而重建的 store 经序列化把幽灵 apiPool 写回 localStorage
    //    —— 这就是注释里「只在全量 + CPU 高负载下复现」的机制：负载把幽灵链的
    //    落点拖进了这个窗口。换掉 pinia 后，幽灵链重建的 store 读到的是已清空
    //    的 localStorage，写入的只能是默认快照，幽灵条目无处藏身。
    ghost.$dispose();
    store_.clear();
    setActivePinia(createPinia());
    await drainMacrotasks(6);

    // 🔴 幽灵 store 的启动任务此刻不得复活那份快照。
    //    复活的后果不是「多一条脏数据」，而是下一个 store 会把它当成自己的 apiPool 读进来
    //    —— 那条脱敏条目占住 index 0，新存的密钥被 push 到 index 1。
    //
    //    🔴 断言对象从「localStorage 必须为 null」改为「**污染不得进入新 store**」：
    //    $dispose 后 Pinia 的 useStore 会在活跃 pinia 上**重建** store，重建 store 的
    //    启动任务写一份「默认快照」是合法行为（闸门 settingsPersistenceEnabled 只拦
    //    密钥迁移期的写入）—— 在负载变化下把「localStorage 有值」一律判成幽灵复活，
    //    正是注释里那句「只在全量 + CPU 高负载下复现」的脆弱来源。
    //    幽灵污染与默认快照的差别是决定性的：前者带 ghost-1 进 apiPool，后者为空。
    setActivePinia(createPinia());
    const fresh = useSettingsStore();
    expect(fresh.settings.apiPool).toHaveLength(0);
    fresh.$dispose();
  });
});
