/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { reactive, defineComponent, h, nextTick } from 'vue';
import { mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { installRuntimePack } from '@engine/content/pack-runtime';
import { provideFloorUI, type FloorUI } from '../../../src/ui/lib/floor-ui';

const mockSettings = reactive<Record<string, any>>({
  imageDialectId: 'danbooru-anime',
  imageDialectOverrides: {},
  imageNovelai: { endpointId: null, model: 'nai-diffusion-4-5-full', tier: 'unset' },
  imageComfy: {
    baseUrl: 'http://127.0.0.1:8188',
    workflowJson: '',
    timeoutMs: 600000,
    pollIntervalMs: 1500,
  },
  imageProvider: 'novelai',
  imageMode: 'manual',
  imageWidth: 832,
  imageHeight: 1216,
  imageSteps: 23,
  imageScale: 5,
  imageMaxRating: 'general',
  nsfwContent: false,
  fxEnabled: true,
});

vi.mock('../../../src/ui/stores/settings-store', () => ({
  useSettingsStore: () => ({ settings: mockSettings }),
}));

let dialectFace: unknown;
vi.mock('../../../src/ui/stores/content-store', () => ({
  getContentRegistry: () => ({ imageDialects: dialectFace }),
  ensureContentRegistryLoaded: async () => {},
}));

const imageConnections = reactive<any[]>([]);
const saveImageConnection = vi.fn(async (input: any) => input);
vi.mock('../../../src/ui/stores/api-source-store', () => ({
  useApiSourceStore: () => ({
    imageConnections,
    initialize: async () => {},
    saveImageConnection,
    removeImageConnection: async () => {},
  }),
}));

import ImagePromptCard from '../../../src/ui/components/settings/image/ImagePromptCard.vue';
import ImageConnectionCard from '../../../src/ui/components/settings/image/ImageConnectionCard.vue';
import { useFxGameState } from '../../../src/ui/composables/useFxGameState';
import { useUIStore } from '../../../src/ui/stores/ui-store';

beforeEach(() => {
  setActivePinia(createPinia());
  installRuntimePack(undefined, false);
  dialectFace = {
    dialects: [
      { id: 'danbooru-anime', label: '动漫标签', systemPrompt: 'PROTECTED_DIALECT_PROMPT' },
    ],
  };
  imageConnections.length = 0;
  saveImageConnection.mockClear();
  mockSettings.fxEnabled = true;
});

afterEach(() => {
  installRuntimePack(undefined, false);
  document.documentElement.removeAttribute('data-fx-daypart');
  document.documentElement.removeAttribute('data-fx-weather');
  document.documentElement.removeAttribute('data-fx-combat');
});

describe('UI 组件防泄密与跨模块兼容回归（W2-P1-11 / W2-P2-3 / W2-P2-5）', () => {
  it('ImagePromptCard 订阅 packRuntime，锁包后立即清空内存缓存的受保护方言 placeholder', async () => {
    const w = mount(ImagePromptCard, { global: { stubs: { AgentConfigPanel: true } } });
    expect(w.find('.dialect-prompt-input').attributes('placeholder')).toBe(
      'PROTECTED_DIALECT_PROMPT',
    );

    // 模拟锁包清空注册表并广播 packRuntime
    dialectFace = undefined;
    installRuntimePack(undefined, true);
    await nextTick();

    expect(w.find('.dialect-prompt-input').attributes('placeholder')).not.toBe(
      'PROTECTED_DIALECT_PROMPT',
    );
    w.unmount();
  });

  it('ImageConnectionCard 编辑态不向 DOM 输入框回填明文 Token，留空保存沿用原密钥', async () => {
    imageConnections.push({
      id: 'conn-1',
      name: 'My NAI',
      provider: 'novelai',
      baseUrl: 'https://image.novelai.net',
      apiKey: 'pst-secret-token-9999',
      timeoutMs: 120000,
    });
    const w = mount(ImageConnectionCard);
    const editBtn = w.findAll('button').find((b) => b.text().trim() === '编辑')!;
    await editBtn.trigger('click');

    const pwInput = w.find('input[type="password"]');
    expect((pwInput.element as HTMLInputElement).value).toBe('');
    expect(pwInput.attributes('placeholder')).toContain('pst-…9999');

    const saveBtn = w.findAll('button').find((b) => b.text().trim() === '保存修改')!;
    await saveBtn.trigger('click');
    expect(saveImageConnection).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'conn-1', apiKey: 'pst-secret-token-9999' }),
    );
    w.unmount();
  });

  it('useFxGameState 感知原卡楼层 FloorUI 的时间、天气与战斗状态', async () => {
    const ui = useUIStore();
    ui.activeSaveId = null;
    const floorState = reactive({
      active: {
        id: 'f1',
        parentId: null,
        saveId: 'turn-1',
        data: {
          contentId: 'c1',
          input: '',
          raw: '',
          text: '',
          operations: [],
          runtime: {},
          stat: {
            世界: { 时间: '圣历1年-01月-01日-周一-22:30', 天气: '暴雨', 战斗中: true },
          },
        },
      },
      view: {
        head: { headId: 'f1', revision: 1 },
        history: [{ id: 'f1', kind: 'turn', data: {} as any }],
        notes: {},
      },
    });
    const fakeFloor = {
      get saveId() {
        return 'turn-1';
      },
      get floorId() {
        return 'f1';
      },
      get active() {
        return floorState.active as any;
      },
      get view() {
        return floorState.view as any;
      },
      get rules() {
        return undefined;
      },
      get creation() {
        return undefined;
      },
      get stat() {
        return floorState.active.data.stat as any;
      },
      get meta() {
        return {};
      },
      get notes() {
        return {};
      },
      get blocked() {
        return false;
      },
      get target() {
        return '';
      },
    } as unknown as FloorUI;

    let exposed!: ReturnType<typeof useFxGameState>;
    const Host = defineComponent({
      setup() {
        provideFloorUI(fakeFloor);
        return () =>
          h({
            setup() {
              exposed = useFxGameState();
              return () => h('div');
            },
          });
      },
    });
    const w = mount(Host);
    await nextTick();

    expect(exposed.daypart.value).toBe('night');
    expect(exposed.weather.value).toBe('rain');
    expect(exposed.inCombat.value).toBe(true);
    expect(exposed.settledTurn.value).toBe(1);
    w.unmount();
  });
});
