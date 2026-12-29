import 'fake-indexeddb/auto';
import * as prompt from '@engine/turn/prompt';
import { mount, type VueWrapper } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, expect, vi } from 'vitest';
import { FloorStore, type FloorData } from '@engine/turn/floor-store';
import type { ReplayRules } from '@engine/turn/replay';
import type { TurnTransport } from '@engine/turn/transport';
import * as turnRules from '@ui/lib/turn-rules';
import * as turnClient from '@ui/lib/turn-client';
import { useSettingsStore } from '@ui/stores/settings-store';
import { useContentStore } from '@ui/stores/content-store';
import { useGameStore } from '@ui/stores/game-store';
import { useUIStore } from '@ui/stores/ui-store';
import { useApiSourceStore } from '@ui/stores/api-source-store';
import { usePluginRuntimeStore } from '@ui/stores/plugin-runtime-store';
import GamePage from '@ui/components/game/GamePage.vue';

vi.mock('openseadragon', () => ({
  default: Object.assign(
    vi.fn(() => ({
      addHandler: vi.fn(),
      removeHandler: vi.fn(),
      destroy: vi.fn(),
      isDestroyed: () => false,
      forceResize: vi.fn(),
      open: vi.fn(),
      world: { getItemAt: () => null },
      viewport: { applyConstraints: vi.fn(), panTo: vi.fn() },
      element: document.createElement('div'),
    })),
    { Point: class {}, ImageTileSource: class {} },
  ),
}));

const pages = new Set<VueWrapper>();
const stores = new Set<FloorStore>();
afterEach(() => {
  for (const page of pages) page.unmount();
  for (const db of stores) db.close();
  pages.clear();
  stores.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
});

/** 使用游戏页实际打开的楼层库。只替换内容包和网络边界，每例独占一个存档。 */
export async function floorPage(seed: Partial<FloorData> = {}) {
  const pinia = createPinia();
  setActivePinia(pinia);
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  const ui = useUIStore();
  const game = useGameStore();
  const plugins = usePluginRuntimeStore();
  const settings = useSettingsStore();
  const rules: ReplayRules = {
    initial: {},
    opening: '抵达驿站',
    contentId: 'test-card',
    plan: { version: '1' },
    apply: (stat, _prev, runtime) => ({ stat, runtime, warnings: [] }),
    normalize: structuredClone,
    prompt: {
      user: '小林',
      character: '店主',
      preset: '测试',
      context: 32000,
      sampling: { maxTokens: 2000 },
      blocks: [],
      lore: [],
      regex: [],
      projection: 0,
    },
  };
  const load = vi.spyOn(turnRules, 'loadReferenceRules').mockResolvedValue(rules);
  const lease = vi.spyOn(useContentStore(), 'ensurePackLeaseActive').mockResolvedValue(true);
  vi.spyOn(settings, 'initApiSecrets').mockResolvedValue({
    status: 'already-migrated',
    entries: [],
  });
  vi.spyOn(useApiSourceStore(), 'initialize').mockResolvedValue();
  settings.settings.audioSceneAutoPlay = false;
  settings.settings.apiPool = [
    {
      id: 'first',
      model: 'gemini-helium',
      models: ['gemini-helium'],
      apiType: 'chat',
      name: '本地',
      baseUrl: 'https://unit.invalid',
      apiKey: '',
      maskedKey: '',
    },
  ];
  const transport = vi.fn<TurnTransport>().mockResolvedValue({ raw: '回应', metrics: {} });
  vi.spyOn(turnClient, 'createTurnClient').mockImplementation(() => ({
    endpointId: 'first',
    model: 'gemini-helium',
    provider: 'openai-chat',
    sampling: {},
    transport,
  }));

  const store = new FloorStore();
  stores.add(store);
  const id = 'card-' + crypto.randomUUID();
  await store.start(id, {
    text: '抵达驿站',
    raw: '抵达驿站',
    input: '',
    contentId: rules.contentId,
    operations: [],
    stat: { 主角: { 生命值: { 当前: 12, 上限: 16 } }, 世界: { 地点: '村落-驿站' } },
    runtime: { kind: 'opening', endpointId: 'first' },
    ...seed,
  });
  ui.navigate('turn', id);
  function display() {
    const page = mount(GamePage, {
      attachTo: document.body,
      global: { plugins: [pinia], stubs: { FxGameLayer: true } },
    });
    pages.add(page);
    return page;
  }
  async function open() {
    const page = display();
    await vi.waitFor(() => expect(page.find('.game-body').exists()).toBe(true));
    return page;
  }
  return {
    pinia,
    id,
    ui,
    game,
    plugins,
    settings: settings.settings,
    store,
    load,
    rules,
    lease,
    transport,
    display,
    open,
  };
}

export const opening = {
  name: '小林',
  persona: '学者',
  openingPrompt: '向店主问路',
  characters: [],
  disabledCharacters: [],
  extraEntries: [],
};

export function mockFloorPrompt() {
  // 不依赖私有内容包的模板，保留真实的会话、草稿检查和发送路径。
  vi.spyOn(prompt, 'assemblePrompt').mockImplementation(
    async (_rules, _base, _history, input, options) => ({
      messages: [{ role: 'user', content: input }],
      trace: {
        preset: '测试',
        active: [],
        sources: [],
        estimatedTokens: 12,
        omittedMessages: 0,
        seed: options.seed,
        reads: [],
        writes: [],
        random: [],
      },
      state: { macros: {}, locals: {}, sticky: {} },
    }),
  );
}
