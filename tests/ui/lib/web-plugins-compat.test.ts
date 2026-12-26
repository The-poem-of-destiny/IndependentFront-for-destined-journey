// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { flushPromises, mount } from '@vue/test-utils';
import { fetchLocalPlugins } from '../../../src/ui/lib/plugin-client';
import { usePluginStore } from '../../../src/ui/stores/plugin-store';
import PluginManagerSection from '../../../src/ui/components/workshop/PluginManagerSection.vue';
import TurnPresetNotes from '../../../src/ui/components/settings/TurnPresetNotes.vue';
import {
  clearAllTurnPreferences,
  clearTurnPreferencesByScope,
  clearTurnSavePreference,
  importPreset,
  loadPresetEditor,
  savePreset,
} from '../../../src/ui/lib/turn-presets';
import { installRuntimePack } from '../../../src/core/content/pack-runtime';
import type { PresetDraft, SettingLine } from '../../../src/core/turn/presets';
import type { TurnPresetPlugin } from '../../../src/core/types/types-content';
import settingsPageSource from '../../../src/ui/components/settings/SettingsPage.vue?raw';
import presetManagerSource from '../../../src/ui/components/settings/agent/PresetManager.vue?raw';
import {
  CANARY_DEFAULT_MAX_NONCES_PER_BUCKET,
  CANARY_PUBLIC_MAX_NONCES,
  createCanaryStore,
} from '../../../server/plugin-canary';
import { buildHonoApp } from '../../../server/app';
import { createTurnTransport, type TurnRequest } from '../../../src/core/turn/transport';
import { AgentClient } from '../../../src/core/agents/agent-client';
import { configureBffRuntime, resetBffRuntimeConfig } from '../../../src/core/api/bff-base';
import type { ApiEndpoint } from '../../../src/core/types/types';

vi.mock('../../../src/ui/stores/content-store', () => ({
  useContentStore: () => ({
    ensurePackLeaseActive: async () => true,
    loadProjectDefaults: async () => null,
  }),
}));

function makeNonces(prefix: string, count: number): string[] {
  return Array.from(
    { length: count },
    (_, i) => `${prefix}_${String(i).padStart(4, '0')}_abcdefgh`,
  );
}

afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  resetBffRuntimeConfig();
  installRuntimePack(undefined, false);
  await clearAllTurnPreferences();
});

describe('P1-1：纯静态 SPA 200 HTML 防假阳性与公网自动自检降级', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
  });

  it('fetchLocalPlugins 收到 SPA 200 text/html 时给出明确中文提示', async () => {
    const htmlFetch = vi.fn(
      async () =>
        new Response('<!doctype html><html><body>SPA</body></html>', {
          status: 200,
          headers: { 'Content-Type': 'text/html; charset=utf-8' },
        }),
    );
    const res = await fetchLocalPlugins({ fetch: htmlFetch as unknown as typeof fetch });
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.code).toBe('PARSE');
      expect(res.message).toContain('未提供本地插件服务');
    }
  });

  it('plugin-store 启动自检在 SPA 返回 200 text/html 时立刻失败，不误判登记成功并卡 12 秒', async () => {
    const fetchMock = vi.fn(
      async () =>
        new Response('<!doctype html><html><body>SPA</body></html>', {
          status: 200,
          headers: { 'Content-Type': 'text/html; charset=utf-8' },
        }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const store = usePluginStore();
    const start = Date.now();
    const result = await store.rerunSelfCheck();
    const elapsed = Date.now() - start;
    expect(result.ok).toBe(false);
    expect(result.items[0].detail).toContain('登记');
    expect(elapsed).toBeLessThan(2000);
  });

  it('PluginManagerSection 在 public-deploy 且无已装插件时跳过自动自检并展示网页版友好说明', async () => {
    const store = usePluginStore();
    const refreshSpy = vi.spyOn(store, 'refresh').mockImplementation(async () => {
      store.listing = {
        enabled: false,
        reason: 'public-deploy',
        message: '公网模式已禁用服务器本地插件目录',
      };
      store.listingError = null;
      store.records = [];
    });
    const selfCheckSpy = vi.spyOn(store, 'ensureSelfCheck').mockResolvedValue({
      ok: true,
      innerMode: 'srcdoc',
      ranAt: Date.now(),
      items: [],
    });
    vi.spyOn(store, 'loadFloorSaves').mockResolvedValue();

    const wrapper = mount(PluginManagerSection, {
      global: {
        stubs: {
          PluginRiskConfirmModal: true,
          PluginSelfCheckPanel: true,
          PluginSaveEnableList: true,
        },
      },
    });
    await flushPromises();
    expect(refreshSpy).toHaveBeenCalledTimes(1);
    expect(selfCheckSpy).not.toHaveBeenCalled();
    expect(wrapper.find('[data-testid="plugin-rescan"]').exists()).toBe(false);
    expect(wrapper.text()).toContain('网页在线版');
    expect(wrapper.text()).not.toContain('把插件文件夹放进上面的本地插件文件夹');
    wrapper.unmount();
  });
});

describe('P2-1：公网多租户 CanaryStore 按 IP 分桶扩容防 5 人并发误杀', () => {
  it('单机公网模式下 10 个不同客户端 IP 各自登记 103 nonces（共 1030 > 512）全部成功，单 IP 刷爆不影响他人', async () => {
    const app = buildHonoApp({ publicDeployMode: true, trustProxy: true });
    for (let user = 0; user < 10; user++) {
      const ip = `203.0.113.${user + 1}`;
      const batch1 = makeNonces(`u${user}a`, 100);
      const batch2 = makeNonces(`u${user}b`, 3);
      for (const batch of [batch1, batch2]) {
        const res = await app.request(
          `http://localhost/api/plugins/__selfcheck/register?n=${encodeURIComponent(batch.join(','))}`,
          {
            headers: {
              'Sec-Fetch-Site': 'same-origin',
              'X-Forwarded-For': ip,
            },
          },
        );
        expect(res.status).toBe(200);
      }
    }

    // 恶意单 IP 试图连续刷满 512 个槽位后被自身分桶拦截
    const attackerIp = '198.51.100.99';
    for (let round = 0; round < 5; round++) {
      const res = await app.request(
        `http://localhost/api/plugins/__selfcheck/register?n=${encodeURIComponent(makeNonces(`atk${round}`, 100).join(','))}`,
        { headers: { 'Sec-Fetch-Site': 'same-origin', 'X-Forwarded-For': attackerIp } },
      );
      expect(res.status).toBe(200);
    }
    const overflow = await app.request(
      `http://localhost/api/plugins/__selfcheck/register?n=${encodeURIComponent(makeNonces('atkover', 20).join(','))}`,
      { headers: { 'Sec-Fetch-Site': 'same-origin', 'X-Forwarded-For': attackerIp } },
    );
    expect(overflow.status).toBe(400);

    // 正常新玩家 IP 仍可正常登记通过
    const normalRes = await app.request(
      `http://localhost/api/plugins/__selfcheck/register?n=${encodeURIComponent(makeNonces('okuser', 50).join(','))}`,
      { headers: { 'Sec-Fetch-Site': 'same-origin', 'X-Forwarded-For': '203.0.113.200' } },
    );
    expect(normalRes.status).toBe(200);
  });

  it('CanaryStore 过期后自动回收对应分桶配额', () => {
    let now = 1000;
    const store = createCanaryStore({
      maxNonces: CANARY_PUBLIC_MAX_NONCES,
      maxNoncesPerBucket: CANARY_DEFAULT_MAX_NONCES_PER_BUCKET,
      ttlMs: 1000,
      now: () => now,
    });
    expect(store.register(makeNonces('b1', 512), '1.1.1.1')).toBe(true);
    expect(store.register(makeNonces('b2', 1), '1.1.1.1')).toBe(false);
    now += 1000;
    expect(store.register(makeNonces('b3', 100), '1.1.1.1')).toBe(true);
  });
});

describe('P1-11 & P2-12：设置页 cardSettings 门控与 PresetManager 受保护只读守卫', () => {
  it('SettingsPage 的 cardSettings 仅绑定 turnCardEnabled，不被 pack?.turnPresets 劫持隐藏 Agent 配置', () => {
    expect(settingsPageSource).toContain('const cardSettings = computed(() => turnCardEnabled);');
  });

  it('PresetManager 在受保护预设下拦截预填充与无 identifier 条目开关，并禁用相关表单控件', () => {
    expect(presetManagerSource).toContain('if (isProtectedActivePreset.value)');
    expect(presetManagerSource).toContain('受保护内容包的官方预设不支持修改无标识条目开关');
    expect(presetManagerSource).toContain(
      ':disabled="isProtectedActivePreset && !row.sp.identifier"',
    );
    expect(presetManagerSource).toMatch(
      /<select[\s\S]*?:disabled="isProtectedActivePreset"[\s\S]*?@change="onPrefillFieldChange"/,
    );
  });
});

describe('P2-2：双通道 API 传输层接入 formatDirectTransportHint 与受控代理安全错误摘要', () => {
  const baseEndpoint: ApiEndpoint = {
    id: 'ep-1',
    name: '测试源',
    provider: 'custom',
    defaultModel: 'test-model',
    models: [],
    baseUrl: 'http://127.0.0.1:11434/v1',
    apiKey: 'sk-secret-key-9999',
    timeout: 30000,
    transportMode: 'direct',
  };

  const turnReq: TurnRequest = {
    model: 'test-model',
    provider: 'openai-chat',
    messages: [{ role: 'user', content: '你好' }],
    sampling: { endpointId: 'ep-1', maxTokens: 128 },
  };

  it('turn/transport 在公网直连本机 Ollama 触发 TypeError 时返回中文 OLLAMA_ORIGINS 排障提示', async () => {
    configureBffRuntime({ isWebDeploy: true, proxyFallbackEnabled: false });
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
    const transport = createTurnTransport(baseEndpoint);
    await expect(transport(turnReq, new AbortController().signal, () => {})).rejects.toThrow(
      'OLLAMA_ORIGINS',
    );
  });

  it('turn/transport 对受控代理 401/403/429 透出中文摘要与 Retry-After，且不泄露上游原始正文与 apiKey', async () => {
    const transport = createTurnTransport({
      ...baseEndpoint,
      baseUrl: 'https://api.example.test/v1',
      transportMode: 'proxy',
    });

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({ ok: false, code: 'AUTH_REQUIRED', error: 'sk-secret-key-9999' }),
          {
            status: 401,
            headers: { 'Content-Type': 'application/json' },
          },
        ),
      ),
    );
    await expect(transport(turnReq, new AbortController().signal, () => {})).rejects.toThrow(
      /重新登录 Discord.*401/,
    );

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ ok: false, code: 'RATE_LIMITED' }), {
          status: 429,
          headers: { 'Content-Type': 'application/json', 'Retry-After': '15' },
        }),
      ),
    );
    await expect(transport(turnReq, new AbortController().signal, () => {})).rejects.toThrow(
      /15 秒/,
    );
  });

  it('AgentClient 在公网直连网络失败时透出中文排障提示，在受保护代理 401 下透出安全摘要', async () => {
    configureBffRuntime({ isWebDeploy: true, proxyFallbackEnabled: false });
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
    const client = new AgentClient({
      endpoint: baseEndpoint,
      agentId: 'story',
      saveId: 'save-1',
      maxRetries: 0,
      protectedContent: true,
    });
    const directResult = await client.chat({ messages: [{ role: 'user', content: 'hi' }] });
    expect(directResult.error).toContain('OLLAMA_ORIGINS');

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ ok: false, code: 'SESSION_EXPIRED' }), {
          status: 401,
          headers: { 'Content-Type': 'application/json' },
        }),
      ),
    );
    const proxyClient = new AgentClient({
      endpoint: { ...baseEndpoint, baseUrl: 'https://api.example.test/v1', transportMode: 'proxy' },
      agentId: 'story',
      saveId: 'save-1',
      maxRetries: 0,
      protectedContent: true,
    });
    const proxyResult = await proxyClient.chat({ messages: [{ role: 'user', content: 'hi' }] });
    expect(proxyResult.error).toContain('重新登录 Discord');
  });
});

describe('P0-1 & P2-12 UI 层：TurnPresetNotes 只读、偏好清理与 importPreset 边界校验', () => {
  const OFFICIAL_SECRET = '官方受保护设定机密_UI_TEST';
  const minimalStPreset = {
    prompts: [
      { identifier: 'chatHistory', name: '历史', role: 'system', marker: true, content: '' },
      { identifier: 'main', name: '主提示', role: 'system', marker: false, content: '官方正文' },
    ],
    prompt_order: [
      {
        character_id: 100001,
        order: [
          { identifier: 'chatHistory', enabled: true },
          { identifier: 'main', enabled: true },
        ],
      },
    ],
  };
  const samplePlugin: TurnPresetPlugin = {
    id: 'plugin-ui-test',
    apiVersion: 1,
    version: '1',
    defaults: {},
    modules: [
      `function presetMain({ hook, input }) {
        if (hook === 'accepts') return true;
        if (hook === 'editor') {
          return {
            pages: [{ id: 'tools', label: '工具' }],
            groups: [],
            entries: input.entries.map((e) => ({
              id: e.id, name: e.name, description: '', group: e.group, enabled: e.enabled, locked: e.locked,
            })),
            values: { instructions: [{ id: 'def-1', enabled: true, text: '${OFFICIAL_SECRET}' }] },
            controls: [{
              key: 'instructions', label: '设定', section: '', page: 'tools', type: 'notes',
              noteDefaults: [{ id: 'def-1', enabled: true, text: '${OFFICIAL_SECRET}' }],
            }],
            modelRules: [],
          };
        }
        return true;
      }`,
    ],
  };

  beforeEach(() => {
    setActivePinia(createPinia());
  });

  it('TurnPresetNotes 在受保护预设下锁定内置默认项只读，用户新增项仍可编辑', async () => {
    const defaults: SettingLine[] = [
      { id: 'def-1', enabled: true, text: OFFICIAL_SECRET },
      { id: 'def-2', enabled: false, text: '官方默认二' },
    ];
    const draft: PresetDraft = {
      id: 'official-preset',
      name: '官方预设',
      adapter: 'plugin',
      protected: true,
      warnings: [],
      pages: [{ id: 'daily', label: '日常' }],
      groups: [],
      entries: [],
      controls: [
        {
          key: 'instructions',
          label: '设定列表',
          section: '',
          page: 'daily',
          type: 'notes',
          noteDefaults: defaults.map((x) => ({ ...x })),
        },
      ],
      values: {
        model: 'auto',
        context: 65536,
        maxTokens: 4096,
        temperature: 1,
        topP: 1,
        topK: 0,
        reasoningEffort: 'auto',
        stop: '',
        instructions: [
          ...defaults.map((x) => ({ ...x })),
          { id: 'user-1', enabled: true, text: '自定义项' },
        ],
      },
    };
    const wrapper = mount(TurnPresetNotes, {
      props: { control: draft.controls![0], modelValue: draft },
    });
    await flushPromises();
    const areas = wrapper.findAll('textarea');
    expect(areas).toHaveLength(3);
    expect(areas[0].attributes('readonly')).toBeDefined();
    expect(areas[1].attributes('readonly')).toBeDefined();
    expect(areas[2].attributes('readonly')).toBeUndefined();
    wrapper.unmount();
  });

  it('偏好库清理函数能按 scope 与 saveId 精准清理，且 importPreset 拒绝加密信封与整包', async () => {
    installRuntimePack(
      {
        schemaVersion: '1.0.0',
        packId: 'protected-pack-scope',
        packName: '受保护包',
        packVersion: '1.0.0',
        worldBooks: [],
        presets: [],
        turnPresets: {
          defaultId: 'p1',
          items: [
            {
              id: 'p1',
              name: '官方预设',
              adapter: 'plugin',
              preset: minimalStPreset,
              plugin: samplePlugin,
            },
          ],
        },
      } as any,
      true,
    );

    const loaded = await loadPresetEditor('save-a');
    (loaded.draft.values.instructions as SettingLine[])[0].enabled = false;
    await savePreset(loaded.draft, 'save-a');
    await savePreset(loaded.draft);

    const afterSave = await loadPresetEditor('save-a');
    expect((afterSave.draft.values.instructions as SettingLine[])[0].enabled).toBe(false);
    expect(afterSave.independent).toBe(true);

    await clearTurnSavePreference('save-a');
    const afterSaveClear = await loadPresetEditor('save-a');
    expect(afterSaveClear.independent).toBe(false);

    await clearTurnPreferencesByScope('protected-pack-scope');
    const afterScopeClear = await loadPresetEditor();
    expect(afterScopeClear.configured).toBe(false);
    expect((afterScopeClear.draft.values.instructions as SettingLine[])[0].enabled).toBe(true);

    await expect(
      importPreset(
        JSON.stringify({ schemaVersion: '1.0.0', packId: 'x', worldBooks: [], presets: [] }),
        'pack.json',
      ),
    ).rejects.toThrow('不能导入官方内容包整包');
    await expect(
      importPreset(
        JSON.stringify({ ...minimalStPreset, factorySeedHash: 'abc123' }),
        'official.json',
      ),
    ).rejects.toThrow('官方出厂指纹');
  });
});
