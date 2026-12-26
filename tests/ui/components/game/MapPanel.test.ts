/**
 * MapPanel — 地图标记 provider 化（D23 / D25①）
 * @vitest-environment jsdom
 *
 * 这一组守两件事：
 *
 * 1. **内容不再编译进 bundle**。原来 `MapPanel.vue` 顶上有一条
 *    `import presetMarkersJson from '../../../../data/defaults/map-marker-presets.json'`，
 *    还有 `@engine/map/location-db` 的 `DEFAULT_LOCATIONS` 模块常量 —— 删数据文件会**直接
 *    break build**。这条耦合是源码层面的事实，所以用源码断言守；行为测试守不住它
 *    （注册表恰好也能供出同样的值，两条路都通时看不出静态 import 还在）。
 *
 * 2. **注册表未就绪不许崩**。六面在首轮加载完成前是 `undefined`，面板要么等、要么空态。
 */
// 🔴 必须在其它 import 之前：`ensureContentRegistryLoaded()` 会先 hydrate 已装内容包，
//    那一步要 Dexie。jsdom 里没有 indexedDB 时那个 await **不 reject、直接悬着**，
//    于是 onMounted 后半段（setMarkers / createViewer）永远不跑，测试看到的是
//    「0 标记 + 一直在加载」—— 一个看起来像组件 bug 的环境问题。
import 'fake-indexeddb/auto';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
// 源码文本走 Vite 的 `?raw`，**不用 node 的 fs/path** —— `src/` 那份 tsconfig 不带
// @types/node，写 `readFileSync` 测试能跑但 `npm run typecheck` 会红
// （`ejs-scrambled-corpus.test.ts` 里记着同一条）。
import mapPanelSource from '../../../../src/ui/components/game/MapPanel.vue?raw';
import { enableAutoUnmount, flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import type { MapMarker } from '@engine/types/types';
import type { MapPack, MapTile } from '@engine/types/types-map';
import {
  setContentRegistry,
  seedPlaceholderRegistry,
  ensureContentRegistryLoaded,
  resetContentRegistryLoadedForTests,
} from '../../../../src/ui/stores/content-store';
import {
  buildTileColorLookup,
  decodeProvinceIds,
  provinceColorForTileId,
  type RasterPixels,
} from '../../../../src/ui/lib/map-political';
import type { ProvinceRasterResult } from '../../../../src/ui/lib/map-provinces-raster';
import { loadProvinceRaster } from '../../../../src/ui/lib/map-provinces-raster';
import { persistMapMarkers, updateMapFlags } from '@engine/state/save-profile';
import {
  clearAllData,
  createDefaultSaveProfile,
  getSaveProfile,
  initializeDatabase,
  saveSaveProfile,
} from '@engine/persistence/database';
import { reactive } from 'vue';
import { findPath } from '@engine/map/map-path';
import { confirmDialog } from '../../../../src/ui/lib/confirm-dialog';
import { useUIStore } from '../../../../src/ui/stores/ui-store';
import { worldFloor } from './world-floor';

enableAutoUnmount(afterEach);

// OpenSeadragon 在 jsdom 里没有画布可用 —— 本组测的是数据供给，不是渲染引擎。
vi.mock('openseadragon', () => {
  const OpenSeadragon: any = vi.fn(() => ({
    addHandler: vi.fn(),
    removeHandler: vi.fn(),
    destroy: vi.fn(),
    isDestroyed: () => false,
    forceResize: vi.fn(),
    open: vi.fn(),
    world: { getItemAt: () => null },
    viewport: { applyConstraints: vi.fn(), panTo: vi.fn() },
    element: document.createElement('div'),
  }));
  OpenSeadragon.Point = class {
    constructor(
      public x: number,
      public y: number,
    ) {}
  };
  OpenSeadragon.ImageTileSource = class {};
  return { default: OpenSeadragon };
});

vi.mock('../../../../src/ui/stores/game-store', () => ({
  useGameStore: vi.fn(() => ({
    player: null,
    npcs: [],
    saveProfile: null,
    fillInput: vi.fn(),
    closeModal: vi.fn(),
    setPlayerLocation: vi.fn(async () => ({ ok: true })),
  })),
}));

// provinces.png 的解码是**唯一**碰 canvas 的一步（jsdom 没有 2D 上下文），所以在那条缝上 mock：
// 势力页签的其余部分（着色/描边/命中/信息卡/路线/出发）都吃这份合成栅格，全都是真代码。
vi.mock('../../../../src/ui/lib/map-provinces-raster', () => ({
  loadProvinceRaster: vi.fn(async () => rasterResult),
}));

// 标记写入口包成**透传** spy（真的写 fake-indexeddb，用例读库断言；同时可数调用次数）；
// getMapFlags / getMapMarkers 保持真实实现
vi.mock('@engine/state/save-profile', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@engine/state/save-profile')>();
  return {
    ...actual,
    persistMapMarkers: vi.fn(actual.persistMapMarkers),
    // 显示用落位**绝不落库**，所以这一个也得是 spy（断言它一次都没被叫过）
    updateMapFlags: vi.fn(async (profile: unknown) => profile),
  };
});

// 应用内确认框换成 spy：默认「确认」，需要测取消的用例单独改返回值
vi.mock('../../../../src/ui/lib/confirm-dialog', () => ({
  confirmDialog: vi.fn(async () => true),
}));

// findPath 是引擎纯函数：默认透传真实实现，需要看入参的用例把它换成 spy
vi.mock('@engine/map/map-path', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@engine/map/map-path')>();
  return { findPath: vi.fn(actual.findPath) };
});

const MARKERS: MapMarker[] = [
  { id: 'm-1', name: '测试营地', group: '据点', position: { nx: 0.25, ny: 0.4 } },
  { id: 'm-2', name: '测试港口', group: '据点', position: { nx: 0.6, ny: 0.7 } },
];

function emptyRegistry() {
  return {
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
}

// ═══════════════════════════════════════════════════════════
// 势力地图页签的夹具（地图系统 v1 / 设计 §9）
// ═══════════════════════════════════════════════════════════

function tile(partial: Partial<MapTile> & { id: number }): MapTile {
  return {
    name: `块${partial.id}`,
    terrain: '平地',
    water: null,
    impassable: false,
    countryId: null,
    midTierId: null,
    centroid: [0, 0],
    areaPx: 1,
    ...partial,
  };
}

/** 6×1 的合成包：甲一 | 甲二 | 雪脊（不可通行）| 乙一 | 内海 | 荒地 */
const MAP_PACK: MapPack = {
  version: '1',
  contentHash: 'test-hash',
  resolution: { w: 6, h: 1 },
  kmPerPx: 1,
  terrains: ['平地', '山地', '水面'],
  travelRules: {
    rates: { land: 10, nearSea: 20, farSea: 30 },
    embarkCost: 1,
    terrainFactor: {},
    modes: [],
  },
  countries: [
    { id: 'c-a', name: '甲国', color: [10, 20, 30], anchorTileId: 1 },
    { id: 'c-b', name: '乙国', color: [200, 100, 50], anchorTileId: 4 },
  ],
  midTiers: [{ id: 'm-1', name: '甲州', countryId: 'c-a', climateId: '', anchorTileId: 1 }],
  climates: {},
  tiles: [
    tile({ id: 1, name: '甲一', countryId: 'c-a', midTierId: 'm-1', centroid: [0, 0] }),
    tile({ id: 2, name: '甲二', countryId: 'c-a', centroid: [1, 0] }),
    tile({ id: 3, name: '雪脊', terrain: '山地', impassable: true, centroid: [2, 0] }),
    tile({ id: 4, name: '乙一', countryId: 'c-b', centroid: [3, 0] }),
    tile({ id: 5, name: '内海', terrain: '水面', water: 'sea', centroid: [4, 0] }),
    tile({ id: 6, name: '荒地', centroid: [5, 0] }),
  ],
  adjacency: [
    [1, 2, 10],
    [2, 3, 10],
    [3, 4, 10],
    // 绕过雪脊的那条边：少了它 1→4 只能穿不可通行块，findPath 恒为 null，
    // 于是「有路线时显示天数」那条断言测的是一张永远无路的图
    [2, 4, 5],
    [4, 5, 10],
    [5, 6, 10],
  ],
  straits: [],
  placeBindings: {},
};

/** 一行 6 像素，第 x 个像素就是第 (x+1) 块地 —— jsdom 里 rect 全 0，故点击 clientX=n 命中块 n+1 */
function syntheticRaster(): RasterPixels {
  const data = new Uint8ClampedArray(6 * 4);
  for (let x = 0; x < 6; x++) {
    const [r, g, b] = provinceColorForTileId(x + 1);
    data[x * 4] = r;
    data[x * 4 + 1] = g;
    data[x * 4 + 2] = b;
    data[x * 4 + 3] = 255;
  }
  return { width: 6, height: 1, data };
}

/** mock 掉的 `loadProvinceRaster` 每次返回它；用例可改成缺图/坏图 */
let rasterResult: ProvinceRasterResult = { ok: false, reason: 'missing' };

function readyRaster(): ProvinceRasterResult {
  return {
    ok: true,
    raster: decodeProvinceIds(syntheticRaster(), buildTileColorLookup(MAP_PACK.tiles)),
  };
}

/** 切到「势力地图」页签并等它把舞台建好 */
async function openPoliticalTab(wrapper: ReturnType<typeof mount>) {
  const tab = wrapper.findAll('.tab-item').find((b) => b.text().includes('势力地图'));
  expect(tab).toBeDefined();
  await tab!.trigger('click');
  await flushPromises();
  await wrapper.vm.$nextTick();
  await flushPromises();
  return wrapper;
}

async function mountPanel() {
  const MapPanel = (await import('../../../../src/ui/components/game/MapPanel.vue')).default;
  const wrapper = mount(MapPanel, { attachTo: document.body });
  // 🔴 `flushPromises()` 单独用**不够**：onMounted 卡在 `ensureContentRegistryLoaded()` 上，
  //    而它内部是真的 fetch。await 同一个（memo 化的）promise 才能确保 onMounted 后半段
  //    （setMarkers / createViewer / loadSource）已经跑完。
  await ensureContentRegistryLoaded();
  await flushPromises();
  await wrapper.vm.$nextTick();
  return wrapper;
}

describe('MapPanel — 内容从注册表来（D23）', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    // jsdom 没有 ResizeObserver。缺了它 createViewer **抛在 onMounted 里**，
    // 后面的 loadSource 一句都不跑 —— 症状是「地图永远在加载中」，看着像本组件的锅。
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    // 占位 JSON 在测试环境里取不到（也不该去取）：钉成立刻失败，注册表保持测试灌进去的值。
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('offline in tests');
      }),
    );
    seedPlaceholderRegistry();
    resetContentRegistryLoadedForTests();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    seedPlaceholderRegistry();
    resetContentRegistryLoadedForTests();
  });

  it('源码里不许再出现任何指向 data/ 的 import（删内容文件不得 break build）', () => {
    const src = mapPanelSource;
    // 🔴 只看 **import 语句**，不拿整份文本做否定断言 —— 解释这些坑的注释里必然写着
    //    `data/` 与 `DEFAULT_LOCATIONS` 这些词，整份扫会被自己的注释绊倒
    //    （`no-external-assets.test.ts` 里同一个坑已经栽过两次）。
    const imports = src.match(/^\s*import\s[^;]*;/gm) ?? [];
    expect(imports.filter((line) => /['"][^'"]*\/data\//.test(line))).toEqual([]);
    // location 数据同理：模块常量 DEFAULT_LOCATIONS 已换成注册表 locations 面
    expect(imports.filter((line) => line.includes('DEFAULT_LOCATIONS'))).toEqual([]);
    expect(imports.some((line) => line.includes('getContentRegistry'))).toBe(true);
  });

  it('注册表 markers 面供给预设标记', async () => {
    setContentRegistry({ ...emptyRegistry(), markers: MARKERS });
    const wrapper = await mountPanel();
    expect(wrapper.find('.toolbar-badge').text()).toBe('2 标记');
  });

  it('markers 面为空（内容未装/未就绪）时渲染空态而不是崩', async () => {
    const wrapper = await mountPanel();
    expect(wrapper.find('.toolbar-badge').text()).toBe('0 标记');
    expect(wrapper.find('.map-panel').exists()).toBe(true);
  });

  it('markers 面是坏形状（不是数组）时按空处理', async () => {
    setContentRegistry({ ...emptyRegistry(), markers: { nope: true } });
    const wrapper = await mountPanel();
    expect(wrapper.find('.toolbar-badge').text()).toBe('0 标记');
  });

  it('没有图源（branding 缺 mapSources）时不画切换组，并明说需要内容包', async () => {
    const wrapper = await mountPanel();
    expect(wrapper.find('.source-group').exists()).toBe(false);
    expect(wrapper.find('.map-overlay-error').text()).toContain('内容包');
  });

  it('branding.mapSources 供给图源时画出切换组', async () => {
    setContentRegistry({
      ...emptyRegistry(),
      branding: {
        mapSources: [
          { key: 'small', name: '高清地图', url: '/data/content/map-small.webp' },
          { key: 'large', name: '超清地图', url: '/data/content/map-large.webp' },
        ],
      },
    });
    const wrapper = await mountPanel();
    const buttons = wrapper.findAll('.source-group .btn');
    expect(buttons).toHaveLength(2);
    expect(buttons.map((b) => b.text())).toEqual(['高清地图', '超清地图']);
  });

  it('locations 面供给地点名（玩家位置条走注册表解析，不是模块常量）', async () => {
    const { useGameStore } = await import('../../../../src/ui/stores/game-store');
    (useGameStore as any).mockReturnValue({
      player: { location: 'test_harbor' },
      npcs: [],
      saveProfile: null,
    });
    setContentRegistry({
      ...emptyRegistry(),
      markers: MARKERS,
      locations: [{ id: 'test_harbor', name: '测试港口', type: 'city', tier: 3 }],
    });
    const wrapper = await mountPanel();
    const bar = wrapper.find('.player-location-bar');
    expect(bar.exists()).toBe(true);
    expect(bar.text()).toContain('测试港口');
    // 名字匹配上了预设标记 → 已定位
    expect(bar.text()).toContain('已定位');
  });
});

// ═══════════════════════════════════════════════════════════
// 势力地图页签（地图系统 v1 / 设计 §9）
// ═══════════════════════════════════════════════════════════

interface GameStub {
  player: unknown;
  npcs: unknown[];
  saveProfile: unknown;
  fillInput: ReturnType<typeof vi.fn>;
  closeModal: ReturnType<typeof vi.fn>;
  /** 手动落位的唯一写入口（地图组件只调它，不自己写任何状态） */
  setPlayerLocation: ReturnType<typeof vi.fn>;
}

function makeProfile(map: Record<string, unknown>, markers: MapMarker[] = []) {
  return { worldFlags: { map, mapMarkers: markers } };
}

async function useGameStub(stub: Partial<GameStub>): Promise<GameStub> {
  const { useGameStore } = await import('../../../../src/ui/stores/game-store');
  const full: GameStub = {
    player: null,
    npcs: [],
    saveProfile: null,
    fillInput: vi.fn(),
    closeModal: vi.fn(),
    setPlayerLocation: vi.fn(async () => ({ ok: true })),
    ...stub,
  };
  (useGameStore as unknown as { mockReturnValue: (v: GameStub) => void }).mockReturnValue(full);
  return full;
}

/** 按可见文字点一个按钮（作用域内），找不到就让用例红在这里而不是静默什么都没点 */
async function clickButton(wrapper: VueWrapper, scope: string, label: string): Promise<void> {
  const button = wrapper.findAll(`${scope} button`).find((b) => b.text().includes(label));
  expect(button, `按钮「${label}」不存在`).toBeDefined();
  await button!.trigger('click');
  await wrapper.vm.$nextTick();
}

/**
 * 等 freeze-and-settle 的防抖过去。
 *
 * 🔴 缩放**不再立刻**改标签/棋子/自动档分档 —— 那些「按分辨率算」的东西一律等停稳
 *    （组件里 `SETTLE_MS = 150`）才更新，这是为了让手势期间只剩一个纯 GPU 变换。
 *    这是**刻意的行为变更**：不等它就断言，测到的是手势中间态。
 */
async function settle(wrapper: VueWrapper): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 220));
  await wrapper.vm.$nextTick();
}

/**
 * 按**档位 id** 点着色档按钮。
 *
 * 🔴 刻意不按文字找：自动档激活时它的文字是「自动·势力」，而 `clickButton` 是包含匹配 ——
 *    找「势力」会先命中自动档那一个（它在 DOM 里更靠前），于是测试点了个完全不同的按钮
 *    却照样绿。`data-mode` 是组件为此专门带的。
 */
async function clickMode(wrapper: VueWrapper, mode: string): Promise<void> {
  const button = wrapper.find(`.pol-actions button[data-mode="${mode}"]`);
  expect(button.exists(), `着色档「${mode}」不存在`).toBe(true);
  await button.trigger('click');
  await wrapper.vm.$nextTick();
}

/** findPath 的最后一次入参（仓库 tsconfig 的 lib 没有 `Array.prototype.at`） */
function lastFindPathCall() {
  const calls = vi.mocked(findPath).mock.calls;
  return calls[calls.length - 1];
}

describe('MapPanel — 势力地图页签（地图 v1 / §9）', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('offline in tests');
      }),
    );
    // jsdom 没有 2D 上下文；钉成 null 是为了让「拿不到上下文就不画」那条守卫真的被走过
    // （否则 jsdom 会往 virtual console 喷 not-implemented，还掩盖掉守卫有没有生效）
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    seedPlaceholderRegistry();
    resetContentRegistryLoadedForTests();
    rasterResult = readyRaster();
    vi.mocked(loadProvinceRaster).mockClear();
    vi.mocked(findPath).mockClear();
    vi.mocked(persistMapMarkers).mockClear();
    vi.mocked(updateMapFlags).mockClear();
    vi.mocked(confirmDialog).mockClear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    seedPlaceholderRegistry();
    resetContentRegistryLoadedForTests();
  });

  it('两个页签，默认停在标记地图（既有内容一字未动）', async () => {
    await useGameStub({});
    setContentRegistry({ ...emptyRegistry(), markers: MARKERS });
    const wrapper = await mountPanel();
    const labels = wrapper.findAll('.tab-item').map((b) => b.text());
    expect(labels).toEqual(['标记地图', '势力地图']);
    expect(wrapper.find('.map-toolbar').exists()).toBe(true);
    expect(wrapper.find('.toolbar-badge').text()).toBe('2 标记');
    expect(wrapper.find('.pol-panel').exists()).toBe(false);
  });

  it('楼层地图按真实位置定位，标记随档保存，势力出发和旅行都只写入行动，不能直接修改位置', async () => {
    const game = await useGameStub({});
    const floor = worldFloor(
      {
        stat: {
          世界: { 地点: '甲一', 时间: '测试纪元488年-1月-31日-星期三-09:00' },
          主角: { 生命值: { 当前: 30 } },
        },
        runtime: {},
        text: '',
        raw: '',
        input: '',
        operations: [],
        contentId: 'test',
      },
      {
        places: [
          { id: 'a', name: '甲一' },
          { id: 'b', name: '乙一' },
        ],
        edges: [{ from: 'a', to: 'b', segments: [{ days: 1, transport: '步行' }] }],
      },
    );
    setContentRegistry({ ...emptyRegistry(), mapPack: MAP_PACK, markers: MARKERS });
    const wrapper = await mountPanel();
    expect(wrapper.findAll('.tab-item').map((entry) => entry.text())).toEqual([
      '标记地图',
      '势力地图',
      '旅行路线',
    ]);
    await clickButton(wrapper, '.toolbar-actions', '标记工作台');
    await wrapper.get('.marker-item').trigger('click');
    const input = wrapper.get('.workbench-editor .form-input');
    await input.setValue('营地新名');
    await input.trigger('change');
    wrapper.unmount();
    await flushPromises();
    expect(floor.notes.mapMarkers).toMatchObject([{ name: '营地新名' }, { name: MARKERS[1].name }]);
    expect(persistMapMarkers).not.toHaveBeenCalled();
    expect(floor.floorId).toBe('0');
    const reopened = await mountPanel();
    await clickButton(reopened, '.toolbar-actions', '标记工作台');
    expect(reopened.get('.marker-item').text()).toContain('营地新名');
    await openPoliticalTab(reopened);
    expect(reopened.get('.pol-chip').text()).toContain('甲一');
    await reopened.get('.pol-stage').trigger('click', { clientX: 3, clientY: 0 });
    await clickButton(reopened, '.pol-card', '查看路线');
    await clickButton(reopened, '.pol-card', '出发');
    expect(floor.fill).toHaveBeenCalledWith(expect.stringContaining('前往乙一'));
    expect(floor.close).toHaveBeenCalledOnce();
    expect(game.fillInput).not.toHaveBeenCalled();
    expect(reopened.find('.pol-btn-set-location').exists()).toBe(false);
    expect(floor.stat.世界).toMatchObject({ 地点: '甲一' });
    expect(game.setPlayerLocation).not.toHaveBeenCalled();
    await reopened.findAll('.tab-item')[2].trigger('click');
    await reopened.get('.travel-tab select').setValue('b');
    expect(reopened.get('.travel-tab').text()).toContain('仅浏览');
    expect(
      reopened
        .get('.travel-tab')
        .findAll('button')
        .some((button) => button.text().startsWith('出发')),
    ).toBe(false);
    await reopened.get('.travel-tab select').setValue('');
    await clickButton(reopened, '.travel-tab', '出发 · 写入行动');
    await flushPromises();
    expect(floor.fill).toHaveBeenLastCalledWith('我出发前往「乙一」，交通方式为步行。');
    expect(floor.stat.世界).toMatchObject({
      地点: '甲一',
      时间: '测试纪元488年-1月-31日-星期三-09:00',
    });
    expect(floor.floorId).toBe('0');
  });

  it('势力页签首次打开才解码像素（懒构建），且标记页签的 OSD 容器不被拆掉', async () => {
    await useGameStub({});
    setContentRegistry({ ...emptyRegistry(), mapPack: MAP_PACK });
    const wrapper = await mountPanel();
    expect(loadProvinceRaster).not.toHaveBeenCalled();

    await openPoliticalTab(wrapper);
    expect(loadProvinceRaster).toHaveBeenCalledTimes(1);
    expect(wrapper.find('.pol-stage').exists()).toBe(true);
    // v-show 而不是 v-if：OSD 的挂载容器必须还在，否则切回来地图是白的
    expect(wrapper.find('.map-viewer').exists()).toBe(true);
  });

  it('没装地图内容包 → 友好空态，且一个字节都不去取', async () => {
    await useGameStub({});
    setContentRegistry({ ...emptyRegistry() });
    const wrapper = await mountPanel();
    await openPoliticalTab(wrapper);
    expect(wrapper.find('.pol-empty').text()).toContain('地图数据未安装');
    expect(loadProvinceRaster).not.toHaveBeenCalled();
  });

  it('缺 provinces.png（公开仓占位包的常态）→ 空态说明缺图，标记页签照常可用', async () => {
    await useGameStub({});
    rasterResult = { ok: false, reason: 'missing', detail: 'HTTP 404' };
    setContentRegistry({ ...emptyRegistry(), mapPack: MAP_PACK, markers: MARKERS });
    const wrapper = await mountPanel();
    await openPoliticalTab(wrapper);
    expect(wrapper.find('.pol-empty').text()).toContain('provinces.png');
    expect(wrapper.find('.pol-world').exists()).toBe(false);
    // 标记页签没被牵连
    expect(wrapper.find('.toolbar-badge').text()).toBe('2 标记');
  });

  it('图解不开 → 报错态而不是白屏', async () => {
    await useGameStub({});
    rasterResult = { ok: false, reason: 'decode', detail: 'bad png' };
    setContentRegistry({ ...emptyRegistry(), mapPack: MAP_PACK });
    const wrapper = await mountPanel();
    await openPoliticalTab(wrapper);
    expect(wrapper.find('.pol-empty-error').text()).toContain('bad png');
    expect(wrapper.find('.map-panel').exists()).toBe(true);
  });

  it('点地块 → 信息卡给出名字/国家/中层/地形/通行性', async () => {
    await useGameStub({ saveProfile: makeProfile({ lastTileId: 1 }) });
    setContentRegistry({ ...emptyRegistry(), mapPack: MAP_PACK });
    const wrapper = await mountPanel();
    await openPoliticalTab(wrapper);

    // 一行 6 像素、jsdom 的 rect 全 0 → clientX=3 命中第 4 块（乙一）
    await wrapper.find('.pol-stage').trigger('click', { clientX: 3, clientY: 0 });
    const card = wrapper.find('.pol-card');
    expect(card.exists()).toBe(true);
    expect(card.find('.pol-card-title').text()).toBe('乙一');
    expect(card.text()).toContain('乙国');
    expect(card.text()).toContain('平地');
    expect(card.text()).toContain('可通行');

    // 不可通行块与水域块各自照标
    await wrapper.find('.pol-stage').trigger('click', { clientX: 2, clientY: 0 });
    expect(wrapper.find('.pol-card').text()).toContain('不可通行');
    await wrapper.find('.pol-stage').trigger('click', { clientX: 4, clientY: 0 });
    expect(wrapper.find('.pol-card').text()).toContain('海域');
  });

  it('点空白（未绘制像素）→ 收起信息卡', async () => {
    await useGameStub({ saveProfile: makeProfile({ lastTileId: 1 }) });
    setContentRegistry({ ...emptyRegistry(), mapPack: MAP_PACK });
    const wrapper = await mountPanel();
    await openPoliticalTab(wrapper);
    await wrapper.find('.pol-stage').trigger('click', { clientX: 3, clientY: 0 });
    expect(wrapper.find('.pol-card').exists()).toBe(true);
    await wrapper.find('.pol-stage').trigger('click', { clientX: 99, clientY: 0 });
    expect(wrapper.find('.pol-card').exists()).toBe(false);
  });

  it('「查看路线」从玩家位置跑 findPath；途经/回避进入入参并实时重算', async () => {
    await useGameStub({ saveProfile: makeProfile({ lastTileId: 1 }) });
    setContentRegistry({ ...emptyRegistry(), mapPack: MAP_PACK });
    const wrapper = await mountPanel();
    await openPoliticalTab(wrapper);

    await wrapper.find('.pol-stage').trigger('click', { clientX: 3, clientY: 0 });
    await clickButton(wrapper, '.pol-card', '查看路线');
    const firstCall = lastFindPathCall();
    expect(firstCall?.[1]).toBe(1);
    expect(firstCall?.[2]).toBe(4);
    expect(firstCall?.[3]).toEqual({ via: [], avoid: [] });
    expect(wrapper.find('.pol-route-days').exists()).toBe(true);

    // 把甲二设为途经点，再选回乙一 → 同一条 computed 带着 via 重算
    await wrapper.find('.pol-stage').trigger('click', { clientX: 1, clientY: 0 });
    await clickButton(wrapper, '.pol-card', '设为途经点');
    await wrapper.find('.pol-stage').trigger('click', { clientX: 3, clientY: 0 });
    const withVia = lastFindPathCall();
    expect(withVia?.[3]).toEqual({ via: [2], avoid: [] });
    expect(wrapper.find('.pol-card').text()).toContain('取道：甲二');

    // 「避开此地」与「设为途经点」互斥（同一块地既取道又避开是永远无解的查询）
    await wrapper.find('.pol-stage').trigger('click', { clientX: 1, clientY: 0 });
    await clickButton(wrapper, '.pol-card', '避开此地');
    await wrapper.find('.pol-stage').trigger('click', { clientX: 3, clientY: 0 });
    const withAvoid = lastFindPathCall();
    expect(withAvoid?.[3]).toEqual({ via: [], avoid: [2] });
  });

  it('「出发」把指令填进输入框、关掉 Modal —— 不自动发送（§8.2）', async () => {
    const game = await useGameStub({ saveProfile: makeProfile({ lastTileId: 1 }) });
    // 天数固定，断言才能钉逐字的措辞
    vi.mocked(findPath).mockReturnValue({
      tilePath: [1, 2, 3, 4],
      days: 7,
      timeDays: 6.4,
      crossings: ['甲州'],
    });
    setContentRegistry({ ...emptyRegistry(), mapPack: MAP_PACK });
    const wrapper = await mountPanel();
    await openPoliticalTab(wrapper);

    await wrapper.find('.pol-stage').trigger('click', { clientX: 1, clientY: 0 });
    await clickButton(wrapper, '.pol-card', '设为途经点');
    await wrapper.find('.pol-stage').trigger('click', { clientX: 3, clientY: 0 });
    await clickButton(wrapper, '.pol-card', '查看路线');
    await clickButton(wrapper, '.pol-card', '出发');

    expect(game.fillInput).toHaveBeenCalledTimes(1);
    expect(game.fillInput).toHaveBeenCalledWith('【地图】玩家决定启程前往乙一，取道甲二，约 7 天');
    expect(game.closeModal).toHaveBeenCalledTimes(1);
  });

  it('出行方式参考行：全部方式并排展示、不可点选，出发指令不带方式（基线天数）', async () => {
    const game = await useGameStub({ saveProfile: makeProfile({ lastTileId: 1 }) });
    vi.mocked(findPath).mockReturnValue({
      tilePath: [1, 2, 3, 4],
      days: 7,
      timeDays: 6.4,
      crossings: [],
    });
    setContentRegistry({
      ...emptyRegistry(),
      mapPack: {
        ...MAP_PACK,
        travelRules: {
          ...MAP_PACK.travelRules,
          modes: [
            { id: 'carriage', label: '马车', factor: 1 },
            { id: 'airship', label: '空艇', factor: 0.25 },
          ],
        },
      },
    });
    const wrapper = await mountPanel();
    await openPoliticalTab(wrapper);

    await wrapper.find('.pol-stage').trigger('click', { clientX: 3, clientY: 0 });
    await clickButton(wrapper, '.pol-card', '查看路线');

    const items = wrapper.findAll('.pol-mode-item');
    // ceil(6.4×1) = 7 / ceil(6.4×0.25) = 2 —— 倍率乘在取整前的 timeDays 上
    expect(items.map((c) => c.text().replace(/\s+/g, ' '))).toEqual(['马车 7 天', '空艇 2 天']);
    // 纯参考：不是按钮（点了也不该改变任何东西），大字与指令都走基线
    expect(wrapper.find('button.pol-mode-item').exists()).toBe(false);
    expect(wrapper.find('.pol-route-days').text()).toBe('约 7 天');

    await clickButton(wrapper, '.pol-card', '出发');
    expect(game.fillInput).toHaveBeenCalledWith('【地图】玩家决定启程前往乙一，约 7 天');
  });

  it('旧包（零方式）不渲染方式行 —— 措辞与天数与从前逐字一致', async () => {
    await useGameStub({ saveProfile: makeProfile({ lastTileId: 1 }) });
    vi.mocked(findPath).mockReturnValue({
      tilePath: [1, 2, 3, 4],
      days: 7,
      timeDays: 6.4,
      crossings: [],
    });
    setContentRegistry({ ...emptyRegistry(), mapPack: MAP_PACK });
    const wrapper = await mountPanel();
    await openPoliticalTab(wrapper);

    await wrapper.find('.pol-stage').trigger('click', { clientX: 3, clientY: 0 });
    await clickButton(wrapper, '.pol-card', '查看路线');

    expect(wrapper.find('.pol-route-modes').exists()).toBe(false);
    expect(wrapper.find('.pol-route-days').text()).toBe('约 7 天');
  });

  it('在途旗 → 页签头显示目的地与按当前位置重估的剩余天数', async () => {
    await useGameStub({
      saveProfile: makeProfile({
        lastTileId: 1,
        journey: { toTileId: 4, arriveAtMinute: 999 },
      }),
    });
    vi.mocked(findPath).mockReturnValue({
      tilePath: [1, 2, 3, 4],
      days: 5,
      timeDays: 4.2,
      crossings: [],
    });
    setContentRegistry({ ...emptyRegistry(), mapPack: MAP_PACK });
    const wrapper = await mountPanel();
    await openPoliticalTab(wrapper);
    const header = wrapper.find('.pol-chip-journey');
    expect(header.exists()).toBe(true);
    expect(header.text()).toContain('前往乙一');
    expect(header.text()).toContain('约还需 5 天');
  });

  it('位置路径也解不开时 → 「位置未定位」，且路线区如实说不能规划（不瞎指）', async () => {
    // 没有 lastTileId、也没有任何位置路径 —— 这才是真正的「未定位」
    await useGameStub({ saveProfile: makeProfile({}), player: null });
    setContentRegistry({ ...emptyRegistry(), mapPack: MAP_PACK });
    const wrapper = await mountPanel();
    await openPoliticalTab(wrapper);
    expect(wrapper.find('.pol-chip-muted').text()).toContain('位置未定位');
    await wrapper.find('.pol-stage').trigger('click', { clientX: 3, clientY: 0 });
    expect(wrapper.find('.pol-card').text()).toContain('玩家位置未在地图上定位');
  });

  it('新档（lastTileId 还没写过）用位置路径做只读落位 → 照样高亮、照样能预览路线', async () => {
    // 🔴 2026-08-12 真机走查：建档直接写 CharacterState.location，落位钩子挂在
    //    set_location op 上，所以新档的 lastTileId 是空的 —— 而位置路径完全解得开。
    //    此前这里显示「位置未定位」且路线规划整个锁死。
    await useGameStub({
      saveProfile: makeProfile({}),
      player: { location: '大陆某区域-甲国-甲州-甲一' },
    });
    setContentRegistry({ ...emptyRegistry(), mapPack: MAP_PACK });
    const wrapper = await mountPanel();
    await openPoliticalTab(wrapper);

    expect(wrapper.find('.pol-chip-muted').exists()).toBe(false);
    expect(wrapper.find('.pol-chip').text()).toContain('甲一');

    await wrapper.find('.pol-stage').trigger('click', { clientX: 3, clientY: 0 });
    await clickButton(wrapper, '.pol-card', '查看路线');
    expect(lastFindPathCall()?.[1]).toBe(1); // 起点 = 解析出来的那一块
    expect(wrapper.find('.pol-route-days').exists()).toBe(true);
  });

  it('显示用落位**一个字节都不写**（权威落位仍归 state-manager）', async () => {
    await useGameStub({
      saveProfile: makeProfile({}),
      player: { location: '大陆某区域-甲国-甲州-甲一' },
    });
    setContentRegistry({ ...emptyRegistry(), mapPack: MAP_PACK });
    const wrapper = await mountPanel();
    await openPoliticalTab(wrapper);
    await wrapper.find('.pol-stage').trigger('click', { clientX: 3, clientY: 0 });
    await clickButton(wrapper, '.pol-card', '查看路线');
    await flushPromises();

    expect(updateMapFlags).not.toHaveBeenCalled();
    expect(persistMapMarkers).not.toHaveBeenCalled();
  });

  it('已落位的 lastTileId 压过位置路径（权威值永远优先）', async () => {
    await useGameStub({
      saveProfile: makeProfile({ lastTileId: 2 }),
      player: { location: '甲一' },
    });
    setContentRegistry({ ...emptyRegistry(), mapPack: MAP_PACK });
    const wrapper = await mountPanel();
    await openPoliticalTab(wrapper);
    expect(wrapper.find('.pol-chip').text()).toContain('甲二');
  });

  it('页签来回切不重建（缓存按 contentHash 命中；8.7M 像素解码不该每切一次重来）', async () => {
    await useGameStub({});
    setContentRegistry({ ...emptyRegistry(), mapPack: MAP_PACK });
    const wrapper = await mountPanel();
    await openPoliticalTab(wrapper);
    expect(loadProvinceRaster).toHaveBeenCalledTimes(1);

    const markerTab = wrapper.findAll('.tab-item')[0];
    await markerTab.trigger('click');
    await flushPromises();
    await openPoliticalTab(wrapper);
    expect(loadProvinceRaster).toHaveBeenCalledTimes(1);
  });

  it('中途换了地图包（contentHash 变）→ 再切回来重建，不拿旧像素配新数据', async () => {
    await useGameStub({});
    setContentRegistry({ ...emptyRegistry(), mapPack: MAP_PACK });
    const wrapper = await mountPanel();
    await openPoliticalTab(wrapper);
    expect(loadProvinceRaster).toHaveBeenCalledTimes(1);

    await wrapper.findAll('.tab-item')[0].trigger('click');
    await flushPromises();
    // 换一份包：同样 6 块地，但 hash 与名字都不同
    setContentRegistry({
      ...emptyRegistry(),
      mapPack: {
        ...MAP_PACK,
        contentHash: 'test-hash-2',
        tiles: MAP_PACK.tiles.map((t) => ({ ...t, name: `${t.name}·新` })),
      },
    });
    await openPoliticalTab(wrapper);
    expect(loadProvinceRaster).toHaveBeenCalledTimes(2);

    await wrapper.find('.pol-stage').trigger('click', { clientX: 3, clientY: 0 });
    expect(wrapper.find('.pol-card-title').text()).toBe('乙一·新');
  });

  it('取图 URL 挂着 contentHash —— 换包后重建必然绕开 HTTP 缓存（2026-08-13）', async () => {
    // 「失效键是 contentHash」那条红线堵的是内存层；地址恒定时浏览器缓存可以在换包后
    // 把旧像素回给新一轮重建 —— 新 pack 的标签配旧图画，偶发一次且硬刷新自愈。
    // hash 进查询串让「包变 → 地址变 → 必然回源」，包没变时照旧命中缓存。
    await useGameStub({});
    setContentRegistry({ ...emptyRegistry(), mapPack: MAP_PACK });
    const wrapper = await mountPanel();
    await openPoliticalTab(wrapper);
    expect(vi.mocked(loadProvinceRaster).mock.calls[0]?.[0]).toContain('?v=test-hash');

    await wrapper.findAll('.tab-item')[0].trigger('click');
    await flushPromises();
    setContentRegistry({
      ...emptyRegistry(),
      mapPack: { ...MAP_PACK, contentHash: 'test-hash-2' },
    });
    await openPoliticalTab(wrapper);
    expect(vi.mocked(loadProvinceRaster).mock.calls[1]?.[0]).toContain('?v=test-hash-2');
  });

  it('势力页签的源码里也不许出现指向 data/ 的 import', async () => {
    const src = (await import('../../../../src/ui/components/game/MapPoliticalTab.vue?raw'))
      .default;
    const imports = src.match(/^\s*import\s[^;]*;/gm) ?? [];
    expect(imports.filter((line) => /['"][^'"]*\/data\//.test(line))).toEqual([]);
  });

  it('中层/地块档标出地块名，势力档不标；缩得太小时一个也不标', async () => {
    await useGameStub({});
    setContentRegistry({ ...emptyRegistry(), mapPack: MAP_PACK });
    // 🔴 jsdom 里 rect 恒为 0 → 视图退化成 s=min=1，`zoomStageView` 夹不动，
    //    「放大到阈值以上」这件事根本发生不了。给舞台一个真实尺寸才测得了阈值那一档。
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      top: 0,
      right: 600,
      bottom: 400,
      width: 600,
      height: 400,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    } as DOMRect);
    const wrapper = await mountPanel();
    await openPoliticalTab(wrapper);

    const labelTexts = () => wrapper.findAll('.pol-label').map((n) => n.text());
    const NAMES = ['甲一', '甲二', '雪脊', '乙一', '内海', '荒地'];

    // 默认停在自动档，适应视图下它的实档是势力 —— 按钮把实档带出来
    expect(wrapper.find('.pol-mode-active').text()).toBe('自动·势力');
    expect(labelTexts()).toEqual([]);

    // 换到地块档但还停在适应视图：低于阈值仍然一个都不画
    await clickMode(wrapper, 'tile');
    expect(wrapper.find('.pol-mode-active').text()).toBe('地块');
    expect(labelTexts()).toEqual([]);

    await clickButton(wrapper, '.pol-actions', '放大');
    await clickButton(wrapper, '.pol-actions', '放大');
    await settle(wrapper);
    // 🔴 标签现在投影到**屏幕空间**并按视口裁剪 —— 深缩放下视口外的不进 DOM，
    //    所以这里断言的是「看得见的都是地块名、且确实有」，不是固定的六个
    expect(labelTexts().length).toBeGreaterThan(0);
    expect(labelTexts().every((n) => NAMES.includes(n))).toBe(true);

    // 🔴 中层档标的是**中层名**，一个域一个 —— 不是它辖下每块地一个。
    //    夹具里只有 m-1「甲州」，且只有 1 号地块属于它。
    await clickMode(wrapper, 'midTier');
    expect(labelTexts().every((n) => n === '甲州')).toBe(true);

    // 切回势力档 → 标签整组撤掉
    await clickMode(wrapper, 'country');
    expect(labelTexts()).toEqual([]);
  });

  it('自动档：粒度跟着缩放走（势力 → 中层 → 地块），按钮实时显示实档', async () => {
    await useGameStub({});
    setContentRegistry({ ...emptyRegistry(), mapPack: MAP_PACK });
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      top: 0,
      right: 600,
      bottom: 400,
      width: 600,
      height: 400,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    } as DOMRect);
    const wrapper = await mountPanel();
    await openPoliticalTab(wrapper);

    const active = () => wrapper.find('.pol-mode-active').text();
    const labelTexts = () => wrapper.findAll('.pol-label').map((n) => n.text());
    const zoom = async (times: number) => {
      for (let i = 0; i < times; i++) await clickButton(wrapper, '.pol-actions', '放大');
    };

    const TILE_NAMES = ['甲一', '甲二', '雪脊', '乙一', '内海', '荒地'];

    // 适应视图（ratio ≈ 1.11）→ 势力，一个标签都没有
    expect(active()).toBe('自动·势力');
    expect(labelTexts()).toEqual([]);

    // 两格放大（ratio ≈ 2.03）→ 越过 T_MID：中层色 + 中层名
    // 🔴 必须等停稳：分档现在读 `settledView`，手势中刻意不跟着变
    await zoom(2);
    await settle(wrapper);
    expect(active()).toBe('自动·中层');
    expect(labelTexts().every((n) => n === '甲州')).toBe(true);

    // 再三格（ratio ≈ 4.98）→ 越过 T_TILE：地块色 + 地块名
    await zoom(3);
    await settle(wrapper);
    expect(active()).toBe('自动·地块');
    expect(labelTexts().length).toBeGreaterThan(0);
    expect(labelTexts().every((n) => TILE_NAMES.includes(n))).toBe(true);

    // 缩回去 —— 没有迟滞，原路退回（同一个缩放显示同样的东西）
    await clickButton(wrapper, '.pol-actions', '适应');
    await settle(wrapper);
    expect(active()).toBe('自动·势力');
    expect(labelTexts()).toEqual([]);
  });

  it('缩放中标签**逐帧**重定位、且只写 transform —— 字号不参与，所以大小不会跳', async () => {
    await useGameStub({});
    setContentRegistry({ ...emptyRegistry(), mapPack: MAP_PACK });
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      top: 0,
      right: 600,
      bottom: 400,
      width: 600,
      height: 400,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    } as DOMRect);
    const wrapper = await mountPanel();
    await openPoliticalTab(wrapper);

    await clickMode(wrapper, 'tile');
    await clickButton(wrapper, '.pol-actions', '放大');
    await clickButton(wrapper, '.pol-actions', '放大');
    await settle(wrapper);

    const styles = () => wrapper.findAll('.pol-label').map((n) => n.attributes('style') ?? '');
    const before = styles();
    expect(before.length).toBeGreaterThan(0);
    // 🔴 每个标签的内联样式**只有** transform：写宽高/字号会触发布局与字形重刻，
    //    而那正是上一版每帧掉几十毫秒的来源
    expect(before.every((s) => /^transform:\s*translate\(/.test(s.trim()))).toBe(true);
    expect(before.some((s) => /font-size|width|height|left|top/.test(s))).toBe(false);

    // 🔴 容器上**不许**有补偿 scale —— 那条路会让用户看见字变大变小再跳回去
    const screen = wrapper.find('.pol-screen');
    expect(screen.attributes('style') ?? '').not.toContain('scale');

    // 不给 settle 机会：位置必须**立刻**跟着实时视图变（不是等 150ms）
    await clickButton(wrapper, '.pol-actions', '放大');
    expect(styles()).not.toEqual(before);
    // 而「哪一批标签」仍归停稳后的档管：手势中不会把 310 换成 49
    expect(wrapper.findAll('.pol-label').every((n) => n.text() !== '甲州')).toBe(true);
  });

  it('标签与棋子住在**不缩放的屏幕层**里，字号是朴素 px（深缩放不糊的构造保证）', async () => {
    // 🔴 源码断言：Chromium 对巨大合成层的栅格化倍率有上限，住在被 scale() 的世界层里
    //    的文字必然在深缩放下变糊，而这**不是字号能修的**。所以钉两件事：
    //    ① 标签/棋子不在 `.pol-world` 里；② 它们的尺寸里没有任何反缩放变量。
    const src = (await import('../../../../src/ui/components/game/MapPoliticalTab.vue?raw'))
      .default;
    const style = src.slice(src.indexOf('<style'));
    const labelRule = style.slice(style.indexOf('.pol-label {'), style.indexOf('.pol-labels-mid'));
    expect(labelRule).toContain('font-size: 12px');
    expect(labelRule).not.toContain('--pol-label-k');
    // 边界线也不许再用 non-scaling-stroke（每格滚轮整张 SVG 重栅格化，实测最坏帧 204ms）
    const vecRules = style.slice(style.indexOf('.pol-vec path'), style.indexOf('.pol-label {'));
    expect(vecRules).not.toContain('vector-effect: non-scaling-stroke');
  });

  it('手动档是显式覆盖：选定后缩放再怎么变都不跟着改', async () => {
    await useGameStub({});
    setContentRegistry({ ...emptyRegistry(), mapPack: MAP_PACK });
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      top: 0,
      right: 600,
      bottom: 400,
      width: 600,
      height: 400,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    } as DOMRect);
    const wrapper = await mountPanel();
    await openPoliticalTab(wrapper);

    await clickMode(wrapper, 'country');
    for (let i = 0; i < 5; i++) await clickButton(wrapper, '.pol-actions', '放大');
    // 深缩放下自动档早该进地块了，但显式选了势力就不许动
    expect(wrapper.find('.pol-mode-active').text()).toBe('势力');
    expect(wrapper.findAll('.pol-label')).toHaveLength(0);
  });

  it('玩家棋子画在所在地块的形心；未定位时根本不画', async () => {
    await useGameStub({ saveProfile: makeProfile({ lastTileId: 4 }) });
    setContentRegistry({ ...emptyRegistry(), mapPack: MAP_PACK });
    const wrapper = await mountPanel();
    await openPoliticalTab(wrapper);

    const pin = wrapper.find('.pol-pin');
    expect(pin.exists()).toBe(true);
    // 4 号地块（乙一）形心 [3,0]，resolution 与栅格同为 6×1 → 世界坐标就是 3,0；
    // 定位只走 transform（逐帧改位置不该触发布局），后半段把针尖挪到落点
    expect(pin.attributes('style')).toContain('translate(3px, 0px)');
    expect(pin.attributes('style')).toContain('translate(-50%, -100%)');
    // 没有素材 → 名字首字兜底
    expect(wrapper.find('.pol-pin-face').exists()).toBe(false);

    // 🔴 玩家那一块**不再**参与像素高亮（棋子取代了它）—— 源码里不该再有玩家色
    const src = (await import('../../../../src/ui/components/game/MapPoliticalTab.vue?raw'))
      .default;
    expect(src).not.toContain('PLAYER_RGBA');
  });

  it('位置解不开时不画棋子（宁可不画，也别把它戳在 0,0）', async () => {
    await useGameStub({ saveProfile: makeProfile({}), player: null });
    setContentRegistry({ ...emptyRegistry(), mapPack: MAP_PACK });
    const wrapper = await mountPanel();
    await openPoliticalTab(wrapper);
    expect(wrapper.find('.pol-pin').exists()).toBe(false);
  });

  it('「设为当前位置」：提交一次 setPlayerLocation；站在原地/天堑时禁用', async () => {
    const setPlayerLocation = vi.fn(async () => ({ ok: true }));
    await useGameStub({ saveProfile: makeProfile({ lastTileId: 1 }), setPlayerLocation });
    setContentRegistry({ ...emptyRegistry(), mapPack: MAP_PACK });
    const wrapper = await mountPanel();
    await openPoliticalTab(wrapper);

    const button = () =>
      wrapper.findAll('.pol-card button').find((b) => b.text().includes('设为当前位置'));

    // 选中玩家脚下那一块（1 号）→ 禁用（已经在那儿了）
    await wrapper.find('.pol-stage').trigger('click', { clientX: 0, clientY: 0 });
    expect(button()?.attributes('disabled')).toBeDefined();

    // 天堑（3 号，雪脊）→ 禁用 + 说明为什么（findPath 把它剔出邻接图）
    await wrapper.find('.pol-stage').trigger('click', { clientX: 2, clientY: 0 });
    expect(button()?.attributes('disabled')).toBeDefined();
    expect(wrapper.find('.pol-card').text()).toContain('不可通行');

    // 普通地块（4 号，乙一）→ 可用，确认后走 store 的唯一写入口，传的是**地块名**
    await wrapper.find('.pol-stage').trigger('click', { clientX: 3, clientY: 0 });
    expect(button()?.attributes('disabled')).toBeUndefined();
    await clickButton(wrapper, '.pol-card', '设为当前位置');
    await flushPromises();
    expect(setPlayerLocation).toHaveBeenCalledTimes(1);
    expect(setPlayerLocation).toHaveBeenCalledWith('乙一');
  });

  it('「设为当前位置」先弹确认（写出旧 → 新），确认后提示成功；取消则一个字节不写（MAP-02）', async () => {
    const setPlayerLocation = vi.fn(async () => ({ ok: true }));
    await useGameStub({ saveProfile: makeProfile({ lastTileId: 1 }), setPlayerLocation });
    setContentRegistry({ ...emptyRegistry(), mapPack: MAP_PACK });
    const wrapper = await mountPanel();
    await openPoliticalTab(wrapper);
    const ui = useUIStore();

    // 取消 → 不写、不提示
    vi.mocked(confirmDialog).mockResolvedValueOnce(false);
    await wrapper.find('.pol-stage').trigger('click', { clientX: 3, clientY: 0 });
    await clickButton(wrapper, '.pol-card', '设为当前位置');
    await flushPromises();
    expect(confirmDialog).toHaveBeenCalledTimes(1);
    const options = vi.mocked(confirmDialog).mock.calls[0][0];
    expect(options.message).toBe('当前位置：甲一 → 乙一');
    expect(options.details?.join('\n')).toContain('下一回合');
    expect(setPlayerLocation).not.toHaveBeenCalled();
    expect(ui.toasts).toHaveLength(0);

    // 确认 → 写一次 + 成功提示
    vi.mocked(confirmDialog).mockResolvedValueOnce(true);
    await clickButton(wrapper, '.pol-card', '设为当前位置');
    await flushPromises();
    expect(setPlayerLocation).toHaveBeenCalledTimes(1);
    expect(ui.toasts.map((t) => t.message)).toEqual(['当前位置已改为「乙一」']);
  });

  it('「设为当前位置」与路线按钮分开：不在路线按钮那一行，且是次要样式（MAP-02）', async () => {
    await useGameStub({ saveProfile: makeProfile({ lastTileId: 1 }) });
    setContentRegistry({ ...emptyRegistry(), mapPack: MAP_PACK });
    const wrapper = await mountPanel();
    await openPoliticalTab(wrapper);
    await wrapper.find('.pol-stage').trigger('click', { clientX: 3, clientY: 0 });

    const routeRow = wrapper.find('.pol-card-actions').text();
    expect(routeRow).toContain('查看路线');
    expect(routeRow).not.toContain('设为当前位置');
    const setButton = wrapper.find('.pol-card-manage button');
    expect(setButton.text()).toContain('设为当前位置');
    expect(setButton.classes()).not.toContain('pol-btn-primary');
  });

  it('路线折线按顺序连点，途经点画在线上（只标真的经过的）', async () => {
    await useGameStub({ saveProfile: makeProfile({ lastTileId: 1 }) });
    vi.mocked(findPath).mockReturnValue({
      tilePath: [1, 2, 4],
      days: 3,
      timeDays: 2.6,
      crossings: [],
    });
    setContentRegistry({ ...emptyRegistry(), mapPack: MAP_PACK });
    const wrapper = await mountPanel();
    await openPoliticalTab(wrapper);

    // 把甲二（2 号）设为途经点，再选乙一（4 号）看路线
    await wrapper.find('.pol-stage').trigger('click', { clientX: 1, clientY: 0 });
    await clickButton(wrapper, '.pol-card', '设为途经点');
    await wrapper.find('.pol-stage').trigger('click', { clientX: 3, clientY: 0 });
    await clickButton(wrapper, '.pol-card', '查看路线');

    // 形心 [0,0] → [1,0] → [3,0]，顺序就是 tilePath 的顺序
    expect(wrapper.find('.pol-route-line').attributes('points')).toBe('0,0 1,0 3,0');
    const dots = wrapper.findAll('.pol-route-dot');
    expect(dots).toHaveLength(1);
    expect(dots[0].attributes('cx')).toBe('1');
  });

  it('换档不影响命中检测与信息卡（标签不吃指针事件）', async () => {
    await useGameStub({ saveProfile: makeProfile({ lastTileId: 1 }) });
    setContentRegistry({ ...emptyRegistry(), mapPack: MAP_PACK });
    const wrapper = await mountPanel();
    await openPoliticalTab(wrapper);

    await clickMode(wrapper, 'tile');
    await wrapper.find('.pol-stage').trigger('click', { clientX: 3, clientY: 0 });
    expect(wrapper.find('.pol-card-title').text()).toBe('乙一');
    await clickMode(wrapper, 'midTier');
    expect(wrapper.find('.pol-card-title').text()).toBe('乙一');
  });

  it('底图不许再是独立的 <img> 层（浏览器会丢掉被拉伸图片层的光栅块）', async () => {
    // 🔴 源码断言：`.pol-world` 被 scale 放大到约 24 倍，深缩放时那张被拉伸的 <img>
    //    超出图块/纹理预算，部分区域**永远排不上光栅** —— 真机上看到的是阶梯状空白。
    //    行为测试守不住它（jsdom 里没有光栅化这回事），所以钉在源码上。
    const src = (await import('../../../../src/ui/components/game/MapPoliticalTab.vue?raw'))
      .default;
    expect(src).not.toContain('pol-base');
    // 模板段里一个 <img 都不该剩（注释里写 `<img>` 会被这条绊倒，所以只扫模板）
    const template = src.slice(src.indexOf('<template>'), src.indexOf('</template>'));
    expect(template).not.toContain('<img');
  });

  it('底图解码落地后合成进着色画布：先底图后着色，同一张纹理', async () => {
    const draws: string[] = [];
    const bitmap = { close: vi.fn() } as unknown as ImageBitmap;
    // 一份共用的假 2D 上下文：离屏底片与两张可见画布都从它拿
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }),
      putImageData: () => {},
      clearRect: () => {},
      drawImage: (source: unknown) => draws.push(source === bitmap ? 'base' : 'tint'),
    } as unknown as CanvasRenderingContext2D);
    vi.stubGlobal(
      'createImageBitmap',
      vi.fn(async () => bitmap),
    );
    // 只对底图地址应答 —— 其余照 beforeEach 的口径失败（放行全部会把注册表 hydrate
    // 也带进来，那条链会拿这个假响应去 .json()，喷一屏与本用例无关的告警）
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (url !== '/map-small.webp') throw new Error('offline in tests');
        return { ok: true, blob: async () => new Blob(['x']) };
      }),
    );

    await useGameStub({});
    setContentRegistry({
      ...emptyRegistry(),
      mapPack: MAP_PACK,
      branding: { mapSources: [{ key: 'small', name: '高清地图', url: '/map-small.webp' }] },
    });
    const wrapper = await mountPanel();
    await openPoliticalTab(wrapper);
    await flushPromises();
    await wrapper.vm.$nextTick();

    // 最后一次重画的顺序：底图垫底、政治色盖上去（反了就把底图整片盖掉）
    expect(draws.slice(-2)).toEqual(['base', 'tint']);
    // 底图缺席时那一趟只画着色 —— 也就是内容包没带底图时的既有表现
    expect(draws.filter((d) => d === 'tint').length).toBeGreaterThan(1);

    wrapper.unmount();
    expect(bitmap.close).toHaveBeenCalledTimes(1);
  });

  // ═══ 地名搜索（审计 MAP-03） ═══

  it('搜索：输入地名出下拉（势力/中层/地块），↓ + Enter 选中 = 打开信息卡并取景', async () => {
    await useGameStub({});
    setContentRegistry({ ...emptyRegistry(), mapPack: MAP_PACK });
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      top: 0,
      right: 600,
      bottom: 400,
      width: 600,
      height: 400,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    } as DOMRect);
    // 减动效：取景直接落位，不用等动画帧
    document.documentElement.setAttribute('data-reduced-motion', 'true');
    try {
      const wrapper = await mountPanel();
      await openPoliticalTab(wrapper);
      const worldBefore = wrapper.find('.pol-world').attributes('style');

      const input = wrapper.find('.pol-search-input');
      await input.setValue('甲');
      const items = () => wrapper.findAll('.pol-search-item');
      expect(items().map((li) => li.find('.pol-search-name').text())).toEqual([
        '甲国',
        '甲州',
        '甲一',
        '甲二',
      ]);
      // 首项默认高亮
      expect(items()[0].attributes('aria-selected')).toBe('true');

      // ↓↓↓ → 甲二；Enter 选中
      for (let i = 0; i < 3; i++) await input.trigger('keydown', { key: 'ArrowDown' });
      expect(items()[3].attributes('aria-selected')).toBe('true');
      await input.trigger('keydown', { key: 'Enter' });
      await wrapper.vm.$nextTick();

      expect(wrapper.find('.pol-card-title').text()).toBe('甲二');
      // 下拉收起、搜索框清空
      expect(wrapper.find('.pol-search-list').exists()).toBe(false);
      expect((input.element as HTMLInputElement).value).toBe('');
      // 取景：世界层的 transform 变了（框到了甲二）
      expect(wrapper.find('.pol-world').attributes('style')).not.toBe(worldBefore);
    } finally {
      document.documentElement.removeAttribute('data-reduced-motion');
    }
  });

  it('搜索：选中中层 → 信息卡是它的锚地块；没有匹配时明说', async () => {
    await useGameStub({});
    setContentRegistry({ ...emptyRegistry(), mapPack: MAP_PACK });
    const wrapper = await mountPanel();
    await openPoliticalTab(wrapper);

    const input = wrapper.find('.pol-search-input');
    await input.setValue('州');
    const item = wrapper.find('.pol-search-item');
    expect(item.text()).toContain('甲州');
    await item.trigger('mousedown');
    expect(wrapper.find('.pol-card-title').text()).toBe('甲一');

    await input.setValue('不存在的地方');
    expect(wrapper.find('.pol-search-empty').text()).toContain('没有找到');
  });

  it('搜索框里按 Esc 只清空搜索、不关地图；空搜索框的 Esc 照旧放行', async () => {
    await useGameStub({});
    setContentRegistry({ ...emptyRegistry(), mapPack: MAP_PACK });
    const wrapper = await mountPanel();
    await openPoliticalTab(wrapper);

    const input = wrapper.find('.pol-search-input');
    (input.element as HTMLInputElement).focus();
    await input.setValue('甲');
    expect(wrapper.find('.pol-search-list').exists()).toBe(true);

    // 弹窗外壳在 document capture 上吃 Esc；这里用一个同位置的监听器代表它
    const shell = vi.fn();
    document.addEventListener('keydown', shell, true);
    try {
      input.element.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await wrapper.vm.$nextTick();
      expect(shell).not.toHaveBeenCalled();
      expect((input.element as HTMLInputElement).value).toBe('');
      expect(wrapper.find('.pol-search-list').exists()).toBe(false);

      input.element.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      expect(shell).toHaveBeenCalledTimes(1);
    } finally {
      document.removeEventListener('keydown', shell, true);
    }
  });
});

// ═══════════════════════════════════════════════════════════
// 标记落库（修 schedulePersist 空壳 → persistMapMarkers 真库落库）
// ═══════════════════════════════════════════════════════════

describe('MapPanel — 标记落库（persistMapMarkers，真库）', () => {
  /**
   * 🔴 这一组刻意用**真库 + reactive profile**：旧实现把整份 Vue 响应式 profile 交给
   *    `updateProfile`，IndexedDB 抛 `DataCloneError` 被 catch 吞掉 —— 内存改了、库里没有，
   *    当场看着像存上了。spy 化的写入口测不出这件事，只有读回库才看得见。
   */
  const SAVE_ID = 'map-panel-save';

  beforeEach(async () => {
    setActivePinia(createPinia());
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('offline in tests');
      }),
    );
    seedPlaceholderRegistry();
    resetContentRegistryLoadedForTests();
    vi.mocked(persistMapMarkers).mockClear();
    try {
      await clearAllData();
    } catch {
      /* 库可能还不存在 */
    }
    await initializeDatabase();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    seedPlaceholderRegistry();
    resetContentRegistryLoadedForTests();
  });

  /** 往真库里种一份档案，再读回来包成 reactive —— 与游戏页 store 手里那份同形 */
  async function seedReactiveProfile(markers?: MapMarker[]) {
    const seeded = createDefaultSaveProfile(SAVE_ID);
    if (markers !== undefined) {
      seeded.worldFlags = { ...seeded.worldFlags, mapMarkers: markers };
    }
    await saveSaveProfile(seeded);
    return reactive((await getSaveProfile(SAVE_ID))!);
  }

  async function readMarkers(): Promise<unknown> {
    return (await getSaveProfile(SAVE_ID))?.worldFlags.mapMarkers;
  }

  /** 打开工作台并选中第一个标记（进编辑页） */
  async function openEditor(wrapper: VueWrapper): Promise<void> {
    await clickButton(wrapper, '.toolbar-actions', '标记工作台');
    await wrapper.find('.marker-item').trigger('click');
    await wrapper.vm.$nextTick();
  }

  /** 改第一个标记的名字并走完防抖（之后切回真计时器，让 fake-indexeddb 的宏任务能跑） */
  async function renameFirst(wrapper: VueWrapper, name: string): Promise<void> {
    vi.useFakeTimers();
    const input = wrapper.find('.workbench-editor .form-input');
    await input.setValue(name);
    await input.trigger('change');
    expect(persistMapMarkers).not.toHaveBeenCalled(); // 防抖窗口内不写
    vi.advanceTimersByTime(1000);
    vi.useRealTimers();
  }

  it('改名字 → 防抖后整格落库，读回库里是新名字', async () => {
    const profile = await seedReactiveProfile([{ ...MARKERS[0] }, { ...MARKERS[1] }]);
    await useGameStub({ saveProfile: profile });
    setContentRegistry({ ...emptyRegistry(), markers: MARKERS });
    const wrapper = await mountPanel();
    await openEditor(wrapper);

    await renameFirst(wrapper, '新营地');

    await vi.waitFor(async () => {
      // 编辑草稿会补上默认 color / icon / description，按子集比
      expect(await readMarkers()).toMatchObject([{ ...MARKERS[0], name: '新营地' }, MARKERS[1]]);
    });
    expect(persistMapMarkers).toHaveBeenCalledTimes(1);
    // 成功后同步回内存，下一次挂载取的就是这份
    expect(profile.worldFlags.mapMarkers).toEqual(await readMarkers());
  });

  it('删除标记 → 读回库里只剩另一条', async () => {
    const profile = await seedReactiveProfile([{ ...MARKERS[0] }, { ...MARKERS[1] }]);
    await useGameStub({ saveProfile: profile });
    setContentRegistry({ ...emptyRegistry(), markers: MARKERS });
    const wrapper = await mountPanel();
    await openEditor(wrapper);

    vi.useFakeTimers();
    await wrapper.find('.workbench-editor .btn-danger').trigger('click');
    vi.advanceTimersByTime(1000);
    vi.useRealTimers();

    await vi.waitFor(async () => {
      expect(await readMarkers()).toEqual([MARKERS[1]]);
    });
    expect(persistMapMarkers).toHaveBeenCalledTimes(1);
  });

  it('存档无标记时第一次编辑 → 把当前整份（含预设）种进库', async () => {
    const profile = await seedReactiveProfile(undefined);
    await useGameStub({ saveProfile: profile });
    setContentRegistry({ ...emptyRegistry(), markers: MARKERS });
    const wrapper = await mountPanel();
    await openEditor(wrapper);

    await renameFirst(wrapper, '新营地');

    await vi.waitFor(async () => {
      // 编辑草稿会补上默认 color / icon / description，按子集比
      expect(await readMarkers()).toMatchObject([{ ...MARKERS[0], name: '新营地' }, MARKERS[1]]);
    });
  });

  it('存档无标记时改名 → 内容注册表与 MARKERS 常量一格不变（不污染其他存档）', async () => {
    // 🔴 setMarkers 若不拷贝入参，标记数组就是注册表那一份本体，改名会直接改进内容注册表
    const pristine = JSON.parse(JSON.stringify(MARKERS)) as MapMarker[];
    const profile = await seedReactiveProfile(undefined);
    await useGameStub({ saveProfile: profile });
    setContentRegistry({ ...emptyRegistry(), markers: MARKERS });
    const wrapper = await mountPanel();
    await openEditor(wrapper);

    await renameFirst(wrapper, '被改掉的营地');
    await vi.waitFor(async () => {
      expect(persistMapMarkers).toHaveBeenCalledTimes(1);
    });

    const { getContentRegistry } = await import('../../../../src/ui/stores/content-store');
    expect(getContentRegistry().markers).toEqual(pristine);
    expect(MARKERS).toEqual(pristine);
  });

  it('挂载时灌入的预设不算改动 —— 绝不悄悄复制进存档', async () => {
    // 🔴 若挂载本身就落库，内容包此后更新地图标记，这个存档永远看不到（取值口径是
    //    「存档里有就用存档的」）。这条用例守的就是那道静默的单向门。
    const profile = await seedReactiveProfile(undefined);
    await useGameStub({ saveProfile: profile });
    setContentRegistry({ ...emptyRegistry(), markers: MARKERS });
    await mountPanel();

    // 真计时器走过防抖窗口：挂载那一拍若误触发落库，这里一定已经写完了
    await new Promise((resolve) => setTimeout(resolve, 1200));
    await flushPromises();

    expect(persistMapMarkers).not.toHaveBeenCalled();
    expect(await readMarkers()).toBeUndefined();
  });

  it('普通模式下显式空数组（已删光全部标记）重开不再复活预设', async () => {
    const profile = await seedReactiveProfile([]);
    await useGameStub({ saveProfile: profile });
    setContentRegistry({ ...emptyRegistry(), markers: MARKERS });
    const wrapper = await mountPanel();
    await clickButton(wrapper, '.toolbar-actions', '标记工作台');
    expect(wrapper.findAll('.marker-item')).toHaveLength(0);
  });

  it('空名称标记不会误匹配角色位置', async () => {
    const emptyNameMarker: MapMarker = {
      id: 'marker-1700000000000-aaaaaa',
      name: '   ',
      position: { nx: 0.1, ny: 0.1 },
    };
    const profile = await seedReactiveProfile([emptyNameMarker]);
    await useGameStub({
      saveProfile: profile,
      player: { location: '王都' } as any,
    });
    setContentRegistry({ ...emptyRegistry(), markers: [emptyNameMarker] });
    const wrapper = await mountPanel();
    expect(wrapper.find('.loc-matched').exists()).toBe(false);
  });

  it('受保护内容包模式下不将官方预设标记写入存档，锁包重灌注册表后立即清退官方预设', async () => {
    const { installRuntimePack } = await import('../../../../src/core/content/pack-runtime');
    // 先跑完首轮占位加载（幂等），再挂载受保护运行时包，避免 hydrate 覆盖内存态
    await ensureContentRegistryLoaded();
    installRuntimePack(
      {
        packId: 'protected-map-pack',
        packVersion: '1.0.0',
        mapMarkers: MARKERS,
      } as any,
      true,
    );
    try {
      const customMarker: MapMarker = {
        id: 'marker-1700000000000-abcdef',
        name: '玩家自建营地',
        position: { nx: 0.5, ny: 0.5 },
      };
      const profile = await seedReactiveProfile([customMarker]);
      await useGameStub({ saveProfile: profile });
      setContentRegistry({ ...emptyRegistry(), markers: MARKERS });
      const wrapper = await mountPanel();
      await clickButton(wrapper, '.toolbar-actions', '标记工作台');
      expect(wrapper.findAll('.marker-item').map((el) => el.text())).toEqual(
        expect.arrayContaining([
          expect.stringContaining(MARKERS[0].name),
          expect.stringContaining('玩家自建营地'),
        ]),
      );

      const official = wrapper
        .findAll('.marker-item')
        .find((el) => el.text().includes(MARKERS[0].name))!;
      await official.trigger('click');
      expect(wrapper.find('.workbench-editor').exists()).toBe(false);
      expect(wrapper.findAll('.wb-tab').map((tab) => tab.text())).not.toContain('编辑');

      // 编辑玩家自建标记并落库：绝不能把 MARKERS 里的官方预设写进 saveProfile
      const customItem = wrapper
        .findAll('.marker-item')
        .find((el) => el.text().includes('玩家自建营地'))!;
      await customItem.trigger('click');
      await wrapper.vm.$nextTick();
      vi.useFakeTimers();
      const input = wrapper.find('.workbench-editor .form-input');
      await input.setValue('玩家改名营地');
      await input.trigger('change');
      vi.advanceTimersByTime(1000);
      vi.useRealTimers();

      await vi.waitFor(async () => {
        const saved = (await readMarkers()) as MapMarker[];
        expect(saved).toHaveLength(1);
        expect(saved[0].id).toBe(customMarker.id);
        expect(saved[0].name).toBe('玩家改名营地');
      });

      // 模拟锁包清空注册表：面板实时响应并清退官方预设，仅保留玩家自建标记
      setContentRegistry(emptyRegistry());
      await flushPromises();
      await wrapper.vm.$nextTick();
      await wrapper.find('.wb-tab').trigger('click');
      await wrapper.vm.$nextTick();
      const remainingTexts = wrapper.findAll('.marker-item').map((el) => el.text());
      expect(remainingTexts).toHaveLength(1);
      expect(remainingTexts[0]).toContain('玩家改名营地');
    } finally {
      installRuntimePack(undefined, false);
    }
  });

  it('没有存档时不落库也不抛', async () => {
    await useGameStub({ saveProfile: null });
    setContentRegistry({ ...emptyRegistry(), markers: MARKERS });
    const wrapper = await mountPanel();
    await openEditor(wrapper);

    await renameFirst(wrapper, '无档改名');
    await new Promise((resolve) => setTimeout(resolve, 50));
    await flushPromises();

    expect(persistMapMarkers).not.toHaveBeenCalled();
    expect(await getSaveProfile(SAVE_ID)).toBeUndefined();
  });
});
