/**
 * create-store.ts — 捏人页 Store 纯逻辑测试
 *
 * 测试范围: Pinia store 所有 computed / action / watcher / 流水线
 * 不依赖 DOM, 在 Node 环境运行
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { nextTick } from 'vue';
import { setActivePinia, createPinia } from 'pinia';
import {
  useCreateStore,
  WIZARD_DRAFT_KEY,
  CUSTOM_LIBRARY_GROUP,
} from '../../../src/ui/stores/create-store';
import { useCreateCustomLibraryStore } from '../../../src/ui/stores/create-custom-library-store';
import { clearAllData } from '@engine/persistence/database';
import { useSettingsStore } from '../../../src/ui/stores/settings-store';
import { useUIStore } from '../../../src/ui/stores/ui-store';
import * as turnRoute from '../../../src/ui/lib/turn-route';
import { installRuntimePack } from '@engine/content/pack-runtime';
import * as packRuntime from '@engine/content/pack-runtime';
import type { WorldBook } from '@engine/types/types';
import type { ContentPack } from '@engine/types/types-content';
import { patchAgentSettings } from '../../../src/ui/stores/agent-settings';
import {
  DIFFICULTY_PRESETS,
  type CatalogItem,
  type BackgroundTemplate,
  type DestinyCore,
  type CascaderOption,
} from '@engine/content/start-catalog';
import { MAX_START_LEVEL } from '@engine/content/start-catalog-mechanics';
import { setContentRegistry } from '../../../src/ui/stores/content-store';

// ═══════════════════════════════════════════════════════════
// 目录 fixture（D24）
//
// 🔴 捏人目录已抽出 TS，住在 `data/content/catalog.json`（内容侧，可被内容包整份替换）。
//    本文件因此**一条真实内容都不引用** —— 断言「某把真实武器叫什么」等于把内容
//    焊进测试，换个内容包就红一片，而那时红的不是 bug。
//    下面这份占位目录是通用奇幻，只为把机制跑通：
//    武器/防具各两件（覆盖「同类多选」）、一件贵到地狱档买不起的、四类背景各一条。
// ═══════════════════════════════════════════════════════════

const FIXTURE_ERA = '占位纪元';
const FIXTURE_CORE_UID = 'fated:system_core/core';
const FIXTURE_CHARACTER_UID = 'fated:character/lina';
const FIXTURE_WORKSHOP_UIDS = [
  'workshop.p1:creative_workshop/first',
  'workshop.p1:creative_workshop/second',
  'workshop.p1:creative_workshop/third',
];
const FIXTURE_WORKSHOP_SYSTEM_UIDS = [
  'workshop.sys1:creative_workshop/first',
  'workshop.sys1:creative_workshop/second',
];

function mkEquip(id: string, type: string, cost: number): CatalogItem {
  return {
    id,
    name: `占位${id}`,
    category: 'equipment',
    type,
    rarity: 'common',
    tag: [],
    effect: {},
    description: '',
    cost,
  };
}

const FIXTURE_EQUIPMENT_POOL: CatalogItem[] = [
  mkEquip('剑', '武器', 30),
  mkEquip('斧', '武器', 40),
  mkEquip('甲', '防具', 20),
  mkEquip('盔', '防具', 25),
  mkEquip('神兵', '武器', 5000), // 地狱档（100 点）买不起 —— canSelect 闸门用
];

const FIXTURE_ITEM_POOL: CatalogItem[] = [
  {
    id: 'it_药水',
    name: '占位药水',
    category: 'item',
    type: '消耗品',
    rarity: 'common',
    tag: [],
    effect: {},
    description: '',
    cost: 10,
    quantity: 1,
  },
];

const FIXTURE_START_LOCATION = '占位大陆-占位王国-占位城';

const FIXTURE_DESTINY_CORES: DestinyCore[] = [
  { id: 'dc_placeholder', name: '占位核心', author: 'fixture', theme: 'fixture' },
];

const FIXTURE_BACKGROUNDS: BackgroundTemplate[] = [
  { id: 'bg_通用', name: '占位通用', description: '', fullText: '占位通用开局正文' },
  { id: 'bg_身份', name: '占位身份', description: '', fullText: '', requiredIdentity: '占位学徒' },
  { id: 'bg_种族', name: '占位种族', description: '', fullText: '', requiredRace: '占位羽族' },
  {
    id: 'bg_地区',
    name: '占位地区',
    description: '',
    fullText: '',
    requiredLocation: FIXTURE_START_LOCATION,
  },
];

const FIXTURE_START_LOCATIONS: CascaderOption[] = [
  {
    label: '占位大陆',
    value: 'placeholder-continent',
    children: [
      {
        label: '占位王国',
        value: 'placeholder-kingdom',
        children: [{ label: '占位城', value: FIXTURE_START_LOCATION }],
      },
    ],
  },
];

const FIXTURE_CATALOG = {
  version: 1,
  destinyCores: FIXTURE_DESTINY_CORES,
  equipmentPool: FIXTURE_EQUIPMENT_POOL,
  itemPool: FIXTURE_ITEM_POOL,
  skillPool: [],
  backgrounds: FIXTURE_BACKGROUNDS,
  raceCosts: { 人类: 0, 占位羽族: 30, 自定义: 80 },
  identityCosts: { 非贵族平民: 0, 占位学徒: 10, 自定义: 80 },
  startLocations: FIXTURE_START_LOCATIONS,
};

/** 把 fixture 灌进内容注册表（store 构造时同步读它） */
function seedFixtureRegistry() {
  setContentRegistry({
    catalog: FIXTURE_CATALOG,
    locations: undefined,
    bloodlines: undefined,
    namePools: undefined,
    markers: undefined,
    branding: { era: FIXTURE_ERA },
    imageDialects: undefined,
    randomEvents: undefined,
    remoteAssets: undefined,
    mapPack: undefined,
  });
}

// AgentClient mock — 大纲生成链测试用（可控响应队列）
const { chatMock, clientOptions } = vi.hoisted(() => ({
  chatMock: vi.fn(),
  clientOptions: vi.fn(),
}));
vi.mock('@engine/agents/agent-client', () => ({
  AgentClient: class {
    constructor(options: unknown) {
      clientOptions(options);
    }
    chat(...args: any[]) {
      return chatMock(...args);
    }
    async chatStream(_req: any, callbacks: any, _signal?: any) {
      // 流式路径同样走 chatMock 队列；同步补一次 onChunk 模拟最小流式，再收尾
      const result = await chatMock(_req);
      if (result.error) {
        callbacks.onError(result.error);
        return;
      }
      // 允许测试自定义流式时序（如「先思维链、后正文」），未提供则走最小默认时序
      if (typeof result.__stream === 'function') {
        await result.__stream(callbacks);
        return;
      }
      const raw = result.rawResponse || '';
      if (raw) callbacks.onChunk?.(raw, false);
      callbacks.onComplete({
        fullText: raw,
        toolCalls: [],
        reasoning: result.reasoning || '',
        tokensUsed: result.tokensUsed || 0,
        cacheHit: false,
        cacheHitTokens: 0,
        cacheMissTokens: 0,
        completionTokens: 0,
        duration: result.duration || 0,
      });
    }
  },
}));

// Mock localStorage for Node test environment (after vi.mock hoisting)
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

// Clear localStorage mock between ALL tests to prevent draft leakage
beforeEach(() => {
  store_.clear();
});

// ===== 辅助 =====

/** 内置命定核心候选（step 2 按解析后的条目判定，裸 uid 不算数） */
const FIXTURE_CORE_ENTRY = { uid: FIXTURE_CORE_UID, name: '占位核心条目', content: '' } as any;

function makeStore() {
  setActivePinia(createPinia());
  // 🔴 必须在 `useCreateStore()` **之前**灌：store 构造时同步读一次注册表
  //    （常态下 boot 已灌好，这里模拟的就是那个状态）。
  seedFixtureRegistry();
  const store = useCreateStore();
  store.generationMode = 'direct';
  store.systemCoreEntries = [FIXTURE_CORE_ENTRY];
  return store;
}

const TEST_ATTRIBUTES = ['力量', '敏捷', '体质', '智力', '精神'];

/** 补齐建档必填的难度、起始地点与命定核心（最终持久化边界会聚合校验它们） */
function fillRequiredChoices(store: ReturnType<typeof useCreateStore>) {
  if (!store.systemCoreEntries.some((e) => e.uid === FIXTURE_CORE_UID)) {
    store.systemCoreEntries = [...store.systemCoreEntries, FIXTURE_CORE_ENTRY];
  }
  store.selectDifficulty('normal');
  if (!store.startLocation) store.startLocation = FIXTURE_START_LOCATION;
  store.selectSystemCoreEntry(FIXTURE_CORE_UID);
}

function allocateBasePoints(store: ReturnType<typeof useCreateStore>, count = 25) {
  for (let i = 0; i < count; i++) {
    store.addBasePoint(TEST_ATTRIBUTES[i % TEST_ATTRIBUTES.length]);
  }
}

// ===== 难度系统 =====

describe('难度系统', () => {
  let store: ReturnType<typeof useCreateStore>;
  beforeEach(() => {
    store = makeStore();
  });

  it('初始不应选中任何难度', () => {
    expect(store.difficulty).toBeNull();
  });

  it('selectDifficulty 应正确设置 6 档难度点数', () => {
    for (const preset of DIFFICULTY_PRESETS) {
      store.selectDifficulty(preset.id);
      expect(store.difficulty?.id).toBe(preset.id);
      expect(store.reincarnationPoints).toBe(preset.points);
    }
  });

  it('创造模式应有 1000000 点', () => {
    store.selectDifficulty('creative');
    expect(store.reincarnationPoints).toBe(1000000);
  });

  it('地狱模式应有 100 点', () => {
    store.selectDifficulty('hell');
    expect(store.reincarnationPoints).toBe(100);
  });

  it('未匹配的 id 不应改变难度', () => {
    store.selectDifficulty('nonexistent');
    expect(store.difficulty).toBeNull();
    expect(store.reincarnationPoints).toBe(1000); // 默认值不变
  });
});

// ===== 内容加载门（D16/D24）=====

describe('内容加载门 —— 目录来自注册表而不是编译期常量', () => {
  /** 灌一份指定的注册表并新建 store（绕开 makeStore 的固定 fixture） */
  function storeWith(catalog: unknown, branding: unknown = { era: FIXTURE_ERA }) {
    setActivePinia(createPinia());
    setContentRegistry({
      catalog,
      locations: undefined,
      bloodlines: undefined,
      namePools: undefined,
      markers: undefined,
      branding,
      imageDialects: undefined,
      mapPack: undefined,
      randomEvents: undefined,
      remoteAssets: undefined,
    });
    return useCreateStore();
  }

  it('注册表有内容 → 构造即 ready，六个消费点全都读到它', () => {
    const store = storeWith(FIXTURE_CATALOG);
    expect(store.contentStatus).toBe('ready');
    expect(store.destinyCorePool).toEqual(FIXTURE_DESTINY_CORES);
    expect(store.filteredBackgrounds.length).toBeGreaterThan(0);
    expect(store.identityOptions).toContain('占位学徒');
    expect(store.flatLocationOptions.map((o) => o.value)).toContain(FIXTURE_START_LOCATION);
    expect(store.START_LOCATIONS).toEqual(FIXTURE_START_LOCATIONS);
    store.race = '占位羽族';
    expect(store.raceCost).toBe(30);
  });

  it('🔴 换一份目录 → 消费点跟着变（证明它读的是注册表，不是某个常量）', () => {
    const store = storeWith({
      ...FIXTURE_CATALOG,
      destinyCores: [{ id: 'dc_other', name: '另一枚', author: 'x', theme: 'y' }],
      raceCosts: { 占位羽族: 999 },
    });
    expect(store.destinyCorePool.map((c) => c.id)).toEqual(['dc_other']);
    store.race = '占位羽族';
    expect(store.raceCost).toBe(999);
  });

  it('注册表那一面缺席 / 坏掉 → 加载后 contentStatus=empty，各列表为空且不抛', async () => {
    for (const bad of [undefined, null, 'broken', 42]) {
      const store = storeWith(bad);
      // 构造时是 idle（还没人尝试加载），走完加载门才敢下「没有内容」的结论 ——
      // 一进页面就画空态会把「还在加载」误报成「这台机器上没内容」。
      expect(store.contentStatus).toBe('idle');
      await store.initContent();
      expect(store.contentStatus).toBe('empty');
      expect(store.destinyCorePool).toEqual([]);
      expect(store.filteredBackgrounds).toEqual([]);
      expect(store.flatLocationOptions).toEqual([]);
      // 查不到的种族/身份落兜底 80，而不是 NaN/undefined
      expect(store.raceCost).toBe(80);
      expect(() => store.buildOpeningPrompt()).not.toThrow();
    }
  });

  it('initContent 幂等且永不抛（fetch 在 Node 环境必失败，失败面保持原值）', async () => {
    const store = storeWith(FIXTURE_CATALOG);
    await expect(store.initContent()).resolves.toBeUndefined();
    await expect(store.initContent()).resolves.toBeUndefined();
    expect(store.contentStatus).toBe('ready');
    expect(store.destinyCorePool).toEqual(FIXTURE_DESTINY_CORES);
  });

  it('难度档位不随内容走（机制留引擎，目录为空也照样能选）', () => {
    const store = storeWith(undefined);
    store.selectDifficulty('hell');
    expect(store.reincarnationPoints).toBe(100);
  });
});

// ===== 等级 → 层级 =====

describe('等级 → 层级联动', () => {
  let store: ReturnType<typeof useCreateStore>;
  beforeEach(() => {
    store = makeStore();
  });

  it('Lv.1 → T1 普通', () => {
    store.level = 1;
    expect(store.tier).toBe(1);
    expect(store.tierName).toBe('普通');
  });

  it('Lv.5 → T2 中坚', () => {
    store.level = 5;
    expect(store.tier).toBe(2);
    expect(store.tierName).toBe('中坚');
  });

  it('Lv.10 → T3 精英', () => {
    store.level = 10;
    expect(store.tier).toBe(3);
    expect(store.tierName).toBe('精英');
  });

  it('Lv.25 → T7 神祗', () => {
    store.level = 25;
    expect(store.tier).toBe(7);
    expect(store.tierName).toBe('神祗');
  });

  it('tierBonus = tier - 1', () => {
    store.level = 1;
    expect(store.tierBonus).toBe(0);
    store.level = 5;
    expect(store.tierBonus).toBe(1);
    store.level = 25;
    expect(store.tierBonus).toBe(6);
  });
});

// ===== BP 分配 =====

describe('基础属性 BP 分配', () => {
  let store: ReturnType<typeof useCreateStore>;
  beforeEach(() => {
    store = makeStore();
  });

  it('初始所有 BP 应为 0', () => {
    expect(store.usedBP).toBe(0);
    expect(store.remainingBP).toBe(25);
  });

  it('addBasePoint 应增加指定属性', () => {
    store.addBasePoint('力量');
    expect(store.basePoints['力量']).toBe(1);
    expect(store.usedBP).toBe(1);
  });

  it('单属性上限 6', () => {
    for (let i = 0; i < 10; i++) store.addBasePoint('力量');
    expect(store.basePoints['力量']).toBe(6);
  });

  it('总 BP 上限 25', () => {
    // 5属性各加到6 = 30, 但总上限25
    for (const attr of ['力量', '敏捷', '体质', '智力', '精神']) {
      for (let i = 0; i < 6; i++) store.addBasePoint(attr);
    }
    expect(store.usedBP).toBeLessThanOrEqual(25);
  });

  it('removeBasePoint 应减少指定属性', () => {
    store.addBasePoint('力量');
    store.addBasePoint('力量');
    store.removeBasePoint('力量');
    expect(store.basePoints['力量']).toBe(1);
  });

  it('removeBasePoint 下限为 0', () => {
    store.removeBasePoint('力量');
    expect(store.basePoints['力量']).toBe(0);
  });

  it('remainingBP=0 时不能继续加', () => {
    store.level = 25; // 大 levelCost 不影响 BP
    for (let i = 0; i < 30; i++) store.addBasePoint('力量');
    expect(store.usedBP).toBeLessThanOrEqual(25);
  });

  // ── 快捷分配：setBasePoint / 平均 / 随机 / 重置 ──

  const ORDER = ['力量', '敏捷', '体质', '智力', '精神'];
  const bp = () => ORDER.map((a) => store.basePoints[a]);

  /** 固定序列 rng：循环吐出给定值 */
  function seqRng(values: number[]) {
    let i = 0;
    return () => values[i++ % values.length];
  }

  /** 可复现的线性同余 rng（只用于不变量检查） */
  function lcg(seed: number) {
    let x = seed >>> 0;
    return () => {
      x = (Math.imul(x, 1664525) + 1013904223) >>> 0;
      return x / 2 ** 32;
    };
  }

  it('setBasePoint：超过单项上限钳到 6', () => {
    expect(store.setBasePoint('力量', 9)).toBe(6);
    expect(store.basePoints['力量']).toBe(6);
  });

  it('setBasePoint：剩余 2、当前 1 时输入 6 → 3', () => {
    store.basePoints = { 力量: 1, 敏捷: 6, 体质: 6, 智力: 6, 精神: 4 };
    expect(store.remainingBP).toBe(2);
    expect(store.setBasePoint('力量', 6)).toBe(3);
    expect(store.basePoints['力量']).toBe(3);
    expect(store.remainingBP).toBe(0);
  });

  it('setBasePoint：取整、负数钳到 0、NaN 不改', () => {
    store.setBasePoint('敏捷', 3);
    expect(store.setBasePoint('敏捷', 4.6)).toBe(5);
    expect(store.setBasePoint('敏捷', -2)).toBe(0);
    store.setBasePoint('敏捷', 2);
    expect(store.setBasePoint('敏捷', NaN)).toBe(2);
    expect(store.basePoints['敏捷']).toBe(2);
  });

  it('平均分配：空表得 5/5/5/5/5', () => {
    store.distributeBasePointsEvenly();
    expect(bp()).toEqual([5, 5, 5, 5, 5]);
    expect(store.remainingBP).toBe(0);
  });

  it('平均分配：{力量6, 智力6} → 敏捷5 体质4 精神4（保留已有差值）', () => {
    store.basePoints = { 力量: 6, 敏捷: 0, 体质: 0, 智力: 6, 精神: 0 };
    store.distributeBasePointsEvenly();
    expect(bp()).toEqual([6, 5, 4, 6, 4]);
    expect(store.usedBP).toBe(25);
  });

  it('平均分配：{力量4} → 6/5/5/5/4（余数落在靠前属性）', () => {
    store.basePoints = { 力量: 4, 敏捷: 0, 体质: 0, 智力: 0, 精神: 0 };
    store.distributeBasePointsEvenly();
    expect(bp()).toEqual([6, 5, 5, 5, 4]);
  });

  it('平均分配：已分满时不变', () => {
    store.distributeBasePointsEvenly();
    const before = bp();
    store.distributeBasePointsEvenly();
    expect(bp()).toEqual(before);
  });

  it('随机分配：固定序列 rng 结果可复现，且先清零再重掷', () => {
    store.basePoints = { 力量: 6, 敏捷: 6, 体质: 0, 智力: 0, 精神: 0 };
    // rng 恒为 0 → 每次取未满项中最靠前的一项
    store.randomizeBasePoints(seqRng([0]));
    expect(bp()).toEqual([6, 6, 6, 6, 1]);
    // rng 恒接近 1 → 每次取未满项中最靠后的一项
    store.randomizeBasePoints(seqRng([0.999]));
    expect(bp()).toEqual([1, 6, 6, 6, 6]);
  });

  it('随机分配：多个种子下总和恒为 25 且每项 ≤ 6', () => {
    for (let seed = 1; seed <= 50; seed++) {
      store.randomizeBasePoints(lcg(seed));
      const vals = bp();
      expect(vals.reduce((a, b) => a + b, 0)).toBe(25);
      for (const v of vals) {
        expect(v).toBeGreaterThanOrEqual(0);
        expect(v).toBeLessThanOrEqual(6);
      }
    }
  });

  it('重置：全部归 0', () => {
    store.distributeBasePointsEvenly();
    store.resetBasePoints();
    expect(bp()).toEqual([0, 0, 0, 0, 0]);
    expect(store.remainingBP).toBe(25);
  });

  it('四个快捷动作都不动额外属性点', () => {
    store.level = 5;
    store.addAttributePoint('力量');
    store.addAttributePoint('精神');
    const ap = { ...store.attributePoints };
    expect(ap['力量']).toBe(1);
    store.setBasePoint('力量', 4);
    store.distributeBasePointsEvenly();
    store.randomizeBasePoints(lcg(7));
    store.resetBasePoints();
    expect(store.attributePoints).toEqual(ap);
  });
});

// ===== AP 分配 =====

describe('额外属性 AP 分配', () => {
  let store: ReturnType<typeof useCreateStore>;
  beforeEach(() => {
    store = makeStore();
  });

  it('Lv.1 时 maxAP=0', () => {
    store.level = 1;
    expect(store.maxAP).toBe(0);
  });

  it('Lv.5 时 maxAP=4', () => {
    store.level = 5;
    expect(store.maxAP).toBe(4);
  });

  it('addAttributePoint 应增加 AP', () => {
    store.level = 10; // maxAP=9
    store.addAttributePoint('智力');
    expect(store.attributePoints['智力']).toBe(1);
    expect(store.usedAP).toBe(1);
  });

  it('remainingAP=0 时不能继续加', () => {
    store.level = 2; // maxAP=1
    store.addAttributePoint('力量');
    store.addAttributePoint('力量');
    store.addAttributePoint('敏捷');
    expect(store.usedAP).toBe(1);
  });

  it('removeAttributePoint 下限为 0', () => {
    store.removeAttributePoint('力量');
    expect(store.attributePoints['力量']).toBe(0);
  });

  it('maxAP=0 时 addAttributePoint 无效', () => {
    store.level = 1;
    store.addAttributePoint('力量');
    expect(store.usedAP).toBe(0);
  });
});

// ===== level watcher → 重置 AP =====

describe('level 变化 → AP 重置', () => {
  let store: ReturnType<typeof useCreateStore>;
  beforeEach(() => {
    store = makeStore();
  });

  it('等级升高时 attributePoints 应归零', async () => {
    store.level = 10; // maxAP=9
    store.addAttributePoint('力量');
    store.addAttributePoint('敏捷');
    expect(store.usedAP).toBeGreaterThan(0);

    store.level = 15;
    await nextTick();
    expect(store.usedAP).toBe(0);
  });

  it('等级降低时 attributePoints 也应归零', async () => {
    store.level = 10;
    store.addAttributePoint('力量');
    store.level = 5;
    await nextTick();
    expect(store.usedAP).toBe(0);
  });
});

// ===== 最终属性 =====

describe('最终属性计算 finalAttributes', () => {
  let store: ReturnType<typeof useCreateStore>;
  beforeEach(() => {
    store = makeStore();
  });

  it('finalAttr = BP + tierBonus + AP', () => {
    store.level = 1; // tierBonus=0
    store.addBasePoint('力量');
    store.addBasePoint('力量');
    store.addBasePoint('力量');
    // BP=3, tierBonus=0, AP=0 → 3
    expect(store.finalAttributes['力量']).toBe(3);
  });

  it('T2 层级加成正确', () => {
    store.level = 5; // T2, tierBonus=1
    store.addBasePoint('体质');
    store.addBasePoint('体质');
    // BP=2, tierBonus=1, AP=0 → 3
    expect(store.finalAttributes['体质']).toBe(3);
  });

  it('BP + AP + tierBonus 完整', () => {
    store.level = 10; // T3, tierBonus=2, maxAP=9
    store.addBasePoint('力量');
    store.addBasePoint('力量');
    store.addBasePoint('力量');
    store.addAttributePoint('力量');
    store.addAttributePoint('力量');
    // BP=3, tierBonus=2, AP=2 → 7
    expect(store.finalAttributes['力量']).toBe(7);
  });
});

// ===== HP/MP/SP 预览 =====

describe('HP/MP/SP 资源预览', () => {
  let store: ReturnType<typeof useCreateStore>;
  beforeEach(() => {
    store = makeStore();
  });

  it('T1 Lv.1 体质=0 时公式兜底为5 → 最低 HP=525（世界书公式）', () => {
    store.level = 1;
    // 体质=0 (falsy), finalAttributes 用 || 0 兜底为 0；但默认属性全 5
    // 五维和 = 5+5+5+5+5 = 25；HP = 5×100×1 + 25 = 525
    expect(store.hpPreview).toBe(525);
  });

  it('HP = 体 × 100 × hpMul + 五维和（世界书公式）', () => {
    store.level = 1; // T1, hpMultiplier=1
    store.addBasePoint('体质');
    store.addBasePoint('体质');
    store.addBasePoint('体质');
    // 体质=3, 其他默认 5；五维和 = 3+5+5+5+5 = 23
    // HP = 3×100×1 + 23 = 323
    expect(store.hpPreview).toBe(323);
  });

  it('T3 HP 计算正确（世界书公式）', () => {
    store.level = 10; // T3, hpMultiplier=4, tierBonus=2
    store.addBasePoint('体质');
    store.addBasePoint('体质');
    store.addBasePoint('体质');
    store.addBasePoint('体质');
    store.addBasePoint('体质');
    // 体质=5, tierBonus=2 → 体质final=7；其他属性 = 0+tierBonus2=2
    // 五维和 = 7+2+2+2+2 = 15
    // HP = 7×100×4 + 15 = 2815
    expect(store.finalAttributes['体质']).toBe(7);
    expect(store.hpPreview).toBe(2815);
  });
});

// ===== 消耗公式 =====

describe('totalCost 消耗公式', () => {
  let store: ReturnType<typeof useCreateStore>;
  beforeEach(() => {
    store = makeStore();
    store.selectDifficulty('normal'); // 1000 点
    store.level = 1;
  });

  it('默认状态下 totalCost = 种族费 + 身份费', () => {
    // 人类=0, 非贵族平民=?
    // identityCost 从 目录的 identityCosts 查
    expect(store.totalCost).toBe(store.raceCost + store.identityCost);
  });

  it('levelCost = (level-1)*5', () => {
    store.level = 1;
    expect(store.levelCost).toBe(0);
    store.level = 5;
    expect(store.levelCost).toBe(20);
    store.level = 25;
    expect(store.levelCost).toBe(120);
  });

  it('usedAP 应计入 totalCost', () => {
    store.level = 5; // maxAP=4
    store.addAttributePoint('敏捷');
    store.addAttributePoint('敏捷');
    expect(store.usedAP).toBe(2);
    expect(store.totalCost).toBe(store.raceCost + store.identityCost + store.levelCost + 2);
  });

  it('moneyCost = ceil(money/100)', () => {
    store.money = 250;
    expect(store.moneyCost).toBe(3); // ceil(250/100)=3
  });

  it('destinyCost = ceil(destinyPoints/2)', () => {
    store.destinyPoints = 5;
    expect(store.destinyCost).toBe(3); // ceil(5/2)=3
  });

  it('remainingPoints = reincarnationPoints - totalCost', () => {
    store.level = 5; // levelCost=20
    expect(store.remainingPoints).toBe(1000 - store.totalCost);
  });
});

// ===== 装备选择 =====

describe('装备选择', () => {
  let store: ReturnType<typeof useCreateStore>;
  beforeEach(() => {
    store = makeStore();
    store.selectDifficulty('creative'); // 1000000 点, 够用
  });

  const sword = FIXTURE_EQUIPMENT_POOL.find((e) => e.type === '武器')!;

  it('添加武器应成功', () => {
    if (sword) {
      store.addEquipment(sword);
      expect(store.selectedEquipments).toHaveLength(1);
      expect(store.isSelected(sword)).toBe(true);
    }
  });

  it('同类型防具应允许多选', () => {
    const armors = FIXTURE_EQUIPMENT_POOL.filter((e) => e.type === '防具');
    if (armors.length >= 2) {
      store.addEquipment(armors[0]);
      store.addEquipment(armors[1]);
      expect(store.selectedEquipments).toHaveLength(2);
    }
  });

  it('武器不限制唯一', () => {
    // 武器的 addEquipment 逻辑允许多个
    // 检查现有代码: addEquipment 只对非武器做替换
    // 所以多把武器是允许的
    const weapons = FIXTURE_EQUIPMENT_POOL.filter((e) => e.type === '武器');
    if (weapons.length >= 2) {
      store.addEquipment(weapons[0]);
      store.addEquipment(weapons[1]);
      expect(store.selectedEquipments.length).toBeGreaterThanOrEqual(2);
    }
  });

  it('removeEquipment 应移除指定装备', () => {
    if (sword) {
      store.addEquipment(sword);
      store.removeEquipment(sword.id);
      expect(store.selectedEquipments).toHaveLength(0);
    }
  });
});

// ===== 道具选择 =====

describe('道具选择', () => {
  let store: ReturnType<typeof useCreateStore>;
  beforeEach(() => {
    store = makeStore();
    store.selectDifficulty('creative');
  });

  it('同 id 道具应叠加 quantity', () => {
    const item = FIXTURE_ITEM_POOL[0];
    if (item) {
      store.addItem(item);
      store.addItem(item);
      expect(store.selectedItems).toHaveLength(1);
      const q = store.selectedItems[0].quantity || 1;
      const origQ = item.quantity || 1;
      expect(q).toBe(origQ * 2);
    }
  });

  it('removeItem 应移除指定道具', () => {
    const item = FIXTURE_ITEM_POOL[0];
    if (item) {
      store.addItem(item);
      store.removeItem(item.id);
      expect(store.selectedItems).toHaveLength(0);
    }
  });
});

// ===== 技能选择 =====

describe('技能选择', () => {
  let store: ReturnType<typeof useCreateStore>;
  beforeEach(() => {
    store = makeStore();
    store.selectDifficulty('creative');
  });

  it('addSkill / removeSkill 正常', () => {
    // 使用 filteredPool 中的技能（CDN 可能未加载，此时池为空则跳过）
    const skills = store.filteredPool;
    if (skills.length === 0) return;
    const skill = skills[0];
    store.addSkill(skill);
    expect(store.selectedSkills.length).toBeGreaterThanOrEqual(1);
    store.removeSkill(skill.id);
    expect(store.selectedSkills.length).toBe(0);
  });

  it('canSelect 点数不足时返回 false', () => {
    store.selectDifficulty('hell'); // 100 点
    const item = FIXTURE_EQUIPMENT_POOL.find((e) => e.cost > 100);
    if (item) {
      expect(store.canSelect(item)).toBe(false);
    }
  });
});

// ===== 背景条件 =====

describe('背景条件检查', () => {
  let store: ReturnType<typeof useCreateStore>;
  beforeEach(() => {
    store = makeStore();
    store.name = '测试';
    store.race = '人类';
    store.identity = '非贵族平民';
    store.startLocation = FIXTURE_START_LOCATION;
  });

  // 🔴 这四条以前写成 `const bg = pool.find(...); if (bg) { … }` —— 池换成占位目录后
  //    那个 `if` 会让「fixture 里没有这类背景」静默变成绿灯。fixture 是确定的，
  //    所以一律 `!` 断言：找不到就当场红。
  it('无限制背景应始终通过', () => {
    const bg = FIXTURE_BACKGROUNDS.find(
      (b) =>
        !b.requiredRace && !b.requiredIdentity && !b.requiredLocation && !b.requiredDestinyCore,
    )!;
    const result = store.checkBackgroundConditions(bg);
    expect(result.valid).toBe(true);
    expect(result.missing).toHaveLength(0);
  });

  it('种族不匹配应返回 missing', () => {
    const bg = FIXTURE_BACKGROUNDS.find((b) => b.requiredRace && b.requiredRace !== '人类')!;
    const result = store.checkBackgroundConditions(bg);
    expect(result.valid).toBe(false);
    expect(result.missing.some((m) => m.includes('种族'))).toBe(true);
  });

  it('身份不匹配应返回 missing', () => {
    const bg = FIXTURE_BACKGROUNDS.find(
      (b) => b.requiredIdentity && b.requiredIdentity !== '非贵族平民',
    )!;
    const result = store.checkBackgroundConditions(bg);
    expect(result.valid).toBe(false);
  });

  it('地点前缀匹配应通过', () => {
    const bg = FIXTURE_BACKGROUNDS.find(
      (b) => b.requiredLocation && !b.requiredRace && !b.requiredIdentity,
    )!;
    // 设置地点包含 requiredLocation
    store.startLocation = (bg.requiredLocation || '') + '-某处';
    expect(store.checkBackgroundConditions(bg).valid).toBe(true);
  });
});

// ===== 背景分类 =====

describe('背景四分类过滤', () => {
  let store: ReturnType<typeof useCreateStore>;
  beforeEach(() => {
    store = makeStore();
  });

  it('通用分类应只含无限定背景', () => {
    store.activeBackgroundCategory = 'universal';
    expect(
      store.filteredBackgrounds.every(
        (bg) =>
          !bg.requiredRace &&
          !bg.requiredIdentity &&
          !bg.requiredLocation &&
          !bg.requiredDestinyCore,
      ),
    ).toBe(true);
  });

  it('身份限定分类应有 requiredIdentity', () => {
    store.activeBackgroundCategory = 'identity';
    expect(store.filteredBackgrounds.length).toBeGreaterThanOrEqual(0);
    expect(store.filteredBackgrounds.every((bg) => !!bg.requiredIdentity)).toBe(true);
  });

  it('种族限定分类应有 requiredRace', () => {
    store.activeBackgroundCategory = 'race';
    expect(store.filteredBackgrounds.every((bg) => !!bg.requiredRace)).toBe(true);
  });

  it('地区限定分类应有 requiredLocation 或 requiredDestinyCore', () => {
    store.activeBackgroundCategory = 'location';
    expect(
      store.filteredBackgrounds.every((bg) => !!bg.requiredLocation || !!bg.requiredDestinyCore),
    ).toBe(true);
  });
});

// ===== 步骤验证 =====

describe('stepValid 步骤验证', () => {
  let store: ReturnType<typeof useCreateStore>;

  beforeEach(() => {
    store = makeStore();
  });

  it('Step 0: 未选难度时无效', () => {
    expect(store.stepValid[0]).toBe(false);
    store.selectDifficulty('normal');
    expect(store.stepValid[0]).toBe(true);
  });

  it('Step 1: 角色名为空时无效', () => {
    store.selectDifficulty('normal');
    store.race = '人类';
    allocateBasePoints(store);
    expect(store.stepValid[1]).toBe(false);
    store.name = '艾琳';
    expect(store.stepValid[1]).toBe(true);
  });

  it('Step 1: 基础属性 0/25 与 24/25 时无效，25/25 时有效', () => {
    store.name = '艾琳';
    store.race = '人类';

    expect(store.usedBP).toBe(0);
    expect(store.stepValid[1]).toBe(false);

    allocateBasePoints(store, 24);
    expect(store.remainingBP).toBe(1);
    expect(store.stepValid[1]).toBe(false);

    allocateBasePoints(store, 1);
    expect(store.remainingBP).toBe(0);
    expect(store.stepValid[1]).toBe(true);
  });

  it('Step 1: 高于 1 级时必须分配全部额外属性点', () => {
    store.name = '艾琳';
    store.race = '人类';
    allocateBasePoints(store);
    store.level = 3;

    expect(store.remainingAP).toBe(2);
    expect(store.stepValid[1]).toBe(false);

    store.addAttributePoint('力量');
    expect(store.remainingAP).toBe(1);
    expect(store.stepValid[1]).toBe(false);

    store.addAttributePoint('敏捷');
    expect(store.remainingAP).toBe(0);
    expect(store.stepValid[1]).toBe(true);
  });

  it('Step 1: nextStep 在属性未分完时阻止前进，分完后放行', () => {
    store.currentStep = 1;
    store.name = '艾琳';
    store.race = '人类';
    allocateBasePoints(store, 24);

    store.nextStep();
    expect(store.currentStep).toBe(1);

    allocateBasePoints(store, 1);
    store.nextStep();
    expect(store.currentStep).toBe(10);
    store.nextStep();
    expect(store.currentStep).toBe(2);
    store.prevStep();
    expect(store.currentStep).toBe(10);
    store.prevStep();
    expect(store.currentStep).toBe(1);
  });

  it('Step 7: 晚加载未分配属性的旧预设应退回 Step 1，并由最终建档边界拒绝', async () => {
    store.name = '艾琳';
    store.race = '人类';
    allocateBasePoints(store);
    store.currentStep = 7;

    const current = store.getCurrentPresetData();
    store.applyPresetData({
      id: 'legacy-unallocated',
      name: '旧版未分配预设',
      createdAt: 1,
      updatedAt: 1,
      ...current,
      character: {
        ...current.character,
        level: 1,
        basePoints: {},
        attributePoints: {},
      },
    });

    expect(store.attributesFullyAllocated).toBe(false);
    expect(store.stepValid[7]).toBe(false);
    expect(store.currentStep).toBe(1);
    await expect(store.startJourney()).rejects.toThrow('基础属性点');
  });

  it('Step 2: 未选命定核心时无效', () => {
    expect(store.stepValid[2]).toBe(false);
    // 新的世界书驱动 API：selectedSystemCoreEntryUid 控制 step 2 验证
    store.selectSystemCoreEntry(FIXTURE_CORE_UID);
    expect(store.stepValid[2]).toBe(true);
  });

  it('Steps 3-6 始终有效；Step 7 聚合难度/基础信息/命定核心全部必填项', () => {
    expect(store.stepValid[3]).toBe(true);
    expect(store.stepValid[4]).toBe(true);
    expect(store.stepValid[5]).toBe(true);
    expect(store.stepValid[6]).toBe(true);
    expect(store.stepValid[7]).toBe(false);
    allocateBasePoints(store);
    expect(store.stepValid[7]).toBe(false);
    store.name = '艾琳';
    store.selectDifficulty('normal');
    expect(store.stepValid[7]).toBe(false);
    store.selectSystemCoreEntry(FIXTURE_CORE_UID);
    expect(store.stepValid[7]).toBe(true);
  });

  it('Step 1: 自定义种族/起始地点未填写名称时无效，并列出缺项', () => {
    store.name = '艾琳';
    allocateBasePoints(store);
    expect(store.stepValid[1]).toBe(true);
    store.race = '自定义';
    store.startLocation = '自定义';
    expect(store.stepValid[1]).toBe(false);
    expect(store.stepMissing[1]).toEqual(['种族', '起始地点']);
    store.customRace = '  ';
    store.customStartLocation = '雾港';
    expect(store.stepMissing[1]).toEqual(['种族']);
    store.customRace = '星裔';
    expect(store.stepValid[1]).toBe(true);
  });

  it('工坊命定核心同样满足 Step 2', () => {
    store.workshopOptions = [
      {
        projectId: 'sys1',
        name: '异界律令',
        description: '',
        authorName: '作者C',
        version: '1',
        tags: ['系统'],
        entryUids: [],
      },
    ];
    store.selectWorkshopCore('sys1');
    expect(store.stepValid[2]).toBe(true);
    expect(store.stepMissing[2]).toEqual([]);
  });
});

// ===== substituteUser =====

describe('substituteUser 模板替换', () => {
  let store: ReturnType<typeof useCreateStore>;
  beforeEach(() => {
    store = makeStore();
  });

  it('有角色名时 <user> 应替换为角色名', () => {
    store.name = '艾琳';
    expect(store.substituteUser('<user>走在路上')).toBe('艾琳走在路上');
  });

  it('角色名为空时 <user> 应替换为中性第三人称占位名', () => {
    store.name = '';
    expect(store.substituteUser('<user>醒了')).toBe('未命名者醒了');
  });

  it('多个 <user> 应全部替换', () => {
    store.name = '艾琳';
    expect(store.substituteUser('<user>看了看<user>的手')).toBe('艾琳看了看艾琳的手');
  });

  it('无 <user> 的文本应原样返回', () => {
    expect(store.substituteUser('天空很蓝')).toBe('天空很蓝');
  });
});

// ===== buildCharacterState =====

describe('buildCharacterState', () => {
  let store: ReturnType<typeof useCreateStore>;
  beforeEach(() => {
    store = makeStore();
    store.name = '测试';
    store.race = '人类';
    store.identity = '冒险者';
    store.level = 5;
  });

  it('应生成合法的 CharacterState', () => {
    const state = store.buildCharacterState('test-save-id');
    expect(state.name).toBe('测试');
    expect(state.race).toBe('人类');
    expect(state.level).toBe(5);
    expect(state.type).toBe('player');
    expect(state.id).toBeTruthy();
  });

  it('自由人设原样传给角色，开局背景独立保留', () => {
    store.persona = '  失眠的医师\n\n随身有一本旧日记。';
    store.selectBackground(FIXTURE_BACKGROUNDS[0]);
    const state = store.buildCharacterState('test-save-id');
    expect(state.background).toBe(store.persona);
    expect(state).not.toHaveProperty('personality');
    expect(state).not.toHaveProperty('appearance');
    expect(state.customFields).not.toHaveProperty('extra');
    expect(store.buildOpeningPrompt()).toContain(FIXTURE_BACKGROUNDS[0].name);
  });

  it('自定义种族应写入 customRace', () => {
    store.race = '自定义';
    store.customRace = '精灵混血';
    const state = store.buildCharacterState('test-save-id');
    expect(state.race).toBe('精灵混血');
  });

  it('📌 2026-11-20 反转：开局装备/道具/技能结构化落库，同槽首件穿上', () => {
    store.selectDifficulty('creative');
    const [sword, axe] = FIXTURE_EQUIPMENT_POOL.filter((e) => e.type === '武器');
    const potion = FIXTURE_ITEM_POOL[0];
    store.addEquipment(sword);
    store.addEquipment(axe);
    store.addItem(potion);
    const state = store.buildCharacterState('test-save-id');
    expect(state.inventory.map((i) => i.name)).toEqual([sword.name, axe.name, potion.name]);
    const [first, second, third] = state.inventory;
    expect(first.type).toBe('装备');
    expect(first.equippedSlot).toBeTruthy(); // 武器槽第一件穿上
    expect(second.equippedSlot).toBeNull(); // 同槽后来者躺背包
    expect(third.quantity).toBe(1);
    expect(state.skills).toEqual([]);
  });

  it('📌 2026-11-20 反转：技能落进 skills，开场提示词不再复述选中项名字', () => {
    store.selectDifficulty('creative');
    const sword = FIXTURE_EQUIPMENT_POOL.find((e) => e.type === '武器')!;
    const armor = FIXTURE_EQUIPMENT_POOL.find((e) => e.type === '防具')!;
    const potion = FIXTURE_ITEM_POOL[0];
    // 目录的 skillPool 为空数组（运行时从 baseInfo 加载），测试用手工条目
    const skill = {
      id: 'sk_test',
      name: '灼热射线',
      category: 'skill' as const,
      type: '主动',
      rarity: 'uncommon' as const,
      tag: [],
      effect: { 灼烧: '造成持续伤害' },
      consume: 'MP 10',
      description: '一道炽热凝练的能量射线',
      cost: 100,
    };
    store.addEquipment(sword);
    store.addEquipment(armor);
    store.addItem(potion);
    store.addSkill(skill);

    const state = store.buildCharacterState('test-save-id');
    expect(state.skills).toHaveLength(1);
    expect(state.skills[0]).toMatchObject({
      name: '灼热射线',
      type: 'active',
      level: 1,
      cost: { type: 'MP', amount: 10 },
    });
    expect(state.skills[0].protocolText).toContain('一道炽热凝练的能量射线');
    expect(state.inventory.filter((i) => i.equippedSlot).map((i) => i.name)).toEqual([
      sword.name,
      armor.name,
    ]);

    const prompt = store.buildOpeningPrompt();
    for (const n of [sword.name, armor.name, potion.name, skill.name]) {
      expect(prompt).not.toContain(n);
    }
  });
  it('HP/MP/SP 应正确写入', () => {
    const state = store.buildCharacterState('test-save-id');
    expect(state.hp).toBe(store.hpPreview);
    expect(state.maxHp).toBe(store.hpPreview);
  });
});

// ===== buildOpeningPrompt =====

describe('buildOpeningPrompt', () => {
  let store: ReturnType<typeof useCreateStore>;
  beforeEach(() => {
    store = makeStore();
    store.name = '测试';
    store.selectDifficulty('creative');
  });

  it('精简版式：只交代需要创作的开局，不复述金钱 / 装备 / 背包 / 技能', () => {
    store.money = 10012;
    store.addEquipment(FIXTURE_EQUIPMENT_POOL[0]);
    const prompt = store.buildOpeningPrompt();
    expect(prompt).toContain('【剧情生成上下文】');
    expect(prompt).toContain('姓名: 测试');
    expect(prompt).toContain('年龄: 18岁');
    expect(prompt).toContain('起始地点: ');
    expect(prompt).not.toContain('10012');
    expect(prompt).not.toContain('帝冕币');
    expect(prompt).not.toContain(FIXTURE_EQUIPMENT_POOL[0].name);
  });

  it('开场按两种直出选择状态区块，未选模式时按普通直出预览', () => {
    store.generationMode = 'direct';
    expect(store.buildOpeningPrompt()).toContain('<direct_state>');
    store.generationMode = 'direct_cached';
    expect(store.buildOpeningPrompt()).toContain('<direct_context>');
    store.generationMode = '';
    expect(store.buildOpeningPrompt()).toContain('<direct_state>');
    expect(store.generationMode).toBe('');
  });

  it('自定义身份 / 性别与 buildCharacterState 同口径解析', () => {
    store.identity = '自定义';
    store.customIdentity = '流浪诗人';
    store.gender = '自定义';
    store.customGender = '无性别';
    const prompt = store.buildOpeningPrompt();
    expect(prompt).toContain('身份: 流浪诗人');
    expect(prompt).toContain('性别: 无性别');
    store.customIdentity = '';
    expect(store.buildOpeningPrompt()).toContain('身份: 非贵族平民');
  });

  it('选中预设背景：标题取背景名，<user> 替换为主角名', () => {
    store.selectBackground({
      id: 'bg_x',
      name: '占位开局标题',
      description: '',
      fullText: '<user>在城门口醒来',
    });
    const prompt = store.buildOpeningPrompt();
    expect(prompt).toContain('占位开局标题');
    expect(prompt).toContain('描述: 测试在城门口醒来');
  });

  it('只有自定义开局文本时标题为「自定义开局」', () => {
    store.customBackgroundText = '  一场暴雨中的相遇  ';
    const prompt = store.buildOpeningPrompt();
    expect(prompt).toContain('自定义开局');
    expect(prompt).toContain('描述: 一场暴雨中的相遇');
  });

  it('没有任何开局时改为自由开局', () => {
    const prompt = store.buildOpeningPrompt();
    expect(prompt).toContain('未选择预设开局');
    expect(prompt).not.toContain('自定义开局');
  });

  it('选中命定核心时写出核心名，未选时不写这一行', () => {
    expect(store.buildOpeningPrompt()).not.toContain('命定核心:');
    store.systemCoreEntries = [{ ...FIXTURE_CORE_ENTRY, name: '占位印记' }];
    store.selectSystemCoreEntry(FIXTURE_CORE_UID);
    expect(store.buildOpeningPrompt()).toContain('命定核心: 占位印记');
  });
});

// ===== 开场提示词改写 =====

describe('开场提示词改写（openingPromptDraft）', () => {
  let store: ReturnType<typeof useCreateStore>;
  beforeEach(() => {
    store = makeStore();
    store.name = '测试';
  });

  it('未改写时跟随默认，输入变化默认随之变化', () => {
    expect(store.openingPromptDraft).toBeNull();
    expect(store.openingPromptText).toBe(store.buildOpeningPrompt());
    store.name = '新名字';
    expect(store.openingPromptText).toContain('姓名: 新名字');
    expect(store.openingPromptEdited).toBe(false);
    expect(store.openingPromptStale).toBe(false);
  });

  it('改写后文本取改写稿，标记为已改写但未过期', () => {
    store.setOpeningPromptText('自写的开场');
    expect(store.openingPromptText).toBe('自写的开场');
    expect(store.openingPromptEdited).toBe(true);
    expect(store.openingPromptStale).toBe(false);
    expect(store.openingPromptDraftBase).toBe(store.defaultOpeningPrompt);
  });

  it('改写后建档输入又变了 → 标记过期，但不覆盖改写稿', () => {
    store.setOpeningPromptText('自写的开场');
    store.name = '改名了';
    expect(store.openingPromptStale).toBe(true);
    expect(store.openingPromptText).toBe('自写的开场');
  });

  it('改写稿与默认一字不差时不算改写', () => {
    store.setOpeningPromptText(store.defaultOpeningPrompt);
    expect(store.openingPromptEdited).toBe(false);
    expect(store.openingPromptStale).toBe(false);
  });

  it('★ 改写稿改回与默认一字不差 → 回到跟随默认，之后随建档输入更新', () => {
    store.setOpeningPromptText('自写的开场');
    store.setOpeningPromptText(store.defaultOpeningPrompt);
    expect(store.openingPromptDraft).toBeNull();
    expect(store.openingPromptDraftBase).toBeNull();
    store.name = '后来改的名字';
    expect(store.openingPromptText).toContain('姓名: 后来改的名字');
    expect(store.openingPromptText).toBe(store.defaultOpeningPrompt);
  });

  it('恢复默认清掉改写稿与基准', () => {
    store.setOpeningPromptText('自写的开场');
    store.restoreDefaultOpeningPrompt();
    expect(store.openingPromptDraft).toBeNull();
    expect(store.openingPromptDraftBase).toBeNull();
    expect(store.openingPromptText).toBe(store.defaultOpeningPrompt);
  });

  it('★ 空白改写稿进缺项清单（最后一步），挡住建档', async () => {
    fillRequiredChoices(store);
    allocateBasePoints(store);
    expect(store.missingItems).toEqual([]);
    store.setOpeningPromptText('  \n ');
    expect(store.missingItems).toEqual([{ label: '开场提示词', step: 7 }]);
    expect(store.stepValid[7]).toBe(false);
    await expect(store.startJourney()).rejects.toThrow('开场提示词');
    expect(store.currentStep).toBe(7);
  });

  it('resetAll 与加载预设都回到跟随默认', () => {
    store.setOpeningPromptText('自写的开场');
    store.applyPresetData({
      ...store.getCurrentPresetData(),
      id: 'p',
      name: 'p',
      createdAt: 1,
      updatedAt: 1,
    });
    expect(store.openingPromptDraft).toBeNull();
    store.setOpeningPromptText('又写了一版');
    store.resetAll();
    expect(store.openingPromptDraft).toBeNull();
    expect(store.openingPromptDraftBase).toBeNull();
  });

  it('改写稿随草稿往返：刷新后原样恢复，过期判断依旧成立', () => {
    store.setOpeningPromptText('自写的开场');
    const base = store.openingPromptDraftBase;
    store.autoSaveDraft();
    const raw = JSON.parse(localStorage.getItem(WIZARD_DRAFT_KEY)!);
    expect(raw.openingPromptDraft).toBe('自写的开场');
    expect(raw.openingPromptDraftBase).toBe(base);

    const store2 = makeStore();
    expect(store2.openingPromptDraft).toBe('自写的开场');
    expect(store2.openingPromptDraftBase).toBe(base);
    expect(store2.openingPromptText).toBe('自写的开场');
    expect(store2.openingPromptStale).toBe(false);
  });

  it('旧草稿没有改写字段时读作跟随默认', () => {
    store.autoSaveDraft();
    const raw = JSON.parse(localStorage.getItem(WIZARD_DRAFT_KEY)!);
    delete raw.openingPromptDraft;
    delete raw.openingPromptDraftBase;
    localStorage.setItem(WIZARD_DRAFT_KEY, JSON.stringify(raw));
    const store2 = makeStore();
    expect(store2.openingPromptDraft).toBeNull();
    expect(store2.openingPromptDraftBase).toBeNull();
  });
});

// ===== 开局等级上限 =====

describe('开局等级上限（MAX_START_LEVEL）', () => {
  it('等级超过上限时进缺项清单（基础信息步骤），创造模式同样受限', () => {
    const store = makeStore();
    store.selectDifficulty('creative');
    store.level = MAX_START_LEVEL;
    expect(store.missingItems.some((i) => i.label.includes('初始等级'))).toBe(false);
    store.level = MAX_START_LEVEL + 1;
    expect(store.missingItems).toContainEqual({
      label: `初始等级超过上限 ${MAX_START_LEVEL} 级`,
      step: 1,
    });
  });

  it('★ 草稿恢复时等级截到上限，额外属性点清零，并记下原等级', () => {
    const store = makeStore();
    store.name = '艾琳';
    store.level = 5;
    store.attributePoints = { 力量: 2, 敏捷: 2, 体质: 0, 智力: 0, 精神: 0 };
    store.autoSaveDraft();
    const raw = JSON.parse(localStorage.getItem(WIZARD_DRAFT_KEY)!);
    raw.character.level = 15;
    localStorage.setItem(WIZARD_DRAFT_KEY, JSON.stringify(raw));

    const store2 = makeStore();
    expect(store2.level).toBe(MAX_START_LEVEL);
    expect(store2.usedAP).toBe(0);
    expect(store2.draftLevelClampedFrom).toBe(15);
  });

  it('草稿等级在上限内时原样恢复，不记截断', () => {
    const store = makeStore();
    store.name = '艾琳';
    store.level = 5;
    store.attributePoints = { 力量: 2, 敏捷: 2, 体质: 0, 智力: 0, 精神: 0 };
    store.autoSaveDraft();
    const store2 = makeStore();
    expect(store2.level).toBe(5);
    expect(store2.usedAP).toBe(4);
    expect(store2.draftLevelClampedFrom).toBeNull();
  });

  it('★ 预设等级超过上限：截到上限、额外属性点清零，返回原等级', () => {
    const store = makeStore();
    store.selectDifficulty('creative');
    const data = store.getCurrentPresetData();
    const result = store.applyPresetData({
      ...data,
      character: {
        ...data.character,
        level: 20,
        attributePoints: { 力量: 19, 敏捷: 0, 体质: 0, 智力: 0, 精神: 0 },
      },
      id: 'p',
      name: 'p',
      createdAt: 1,
      updatedAt: 1,
    });
    expect(result).toBe(20);
    expect(store.level).toBe(MAX_START_LEVEL);
    expect(store.usedAP).toBe(0);
  });

  it('★ 预设等级非法时按草稿口径净化：非数字 / 缺失 → 1，小数取整，低于 1 → 1', () => {
    const cases: Array<[unknown, number]> = [
      ['7', 1],
      [undefined, 1],
      [Number.NaN, 1],
      [3.4, 3],
      [4.6, 5],
      [0, 1],
      [-3, 1],
    ];
    for (const [raw, expected] of cases) {
      const store = makeStore();
      const data = store.getCurrentPresetData();
      const result = store.applyPresetData({
        ...data,
        character: { ...data.character, level: raw as number },
        id: 'p',
        name: 'p',
        createdAt: 1,
        updatedAt: 1,
      });
      expect(result).toBeNull();
      expect(store.level).toBe(expected);
      expect(store.missingItems.some((i) => i.label.includes('初始等级'))).toBe(false);
    }
  });

  it('预设小数等级取整后超过上限：截到上限、属性点清零、返回取整后的等级', () => {
    const store = makeStore();
    const data = store.getCurrentPresetData();
    const result = store.applyPresetData({
      ...data,
      character: {
        ...data.character,
        level: 10.6,
        attributePoints: { 力量: 9, 敏捷: 0, 体质: 0, 智力: 0, 精神: 0 },
      },
      id: 'p',
      name: 'p',
      createdAt: 1,
      updatedAt: 1,
    });
    expect(result).toBe(11);
    expect(store.level).toBe(MAX_START_LEVEL);
    expect(store.usedAP).toBe(0);
  });

  it('非整数或低于 1 的等级进缺项清单', () => {
    const store = makeStore();
    for (const bad of [2.5, 0, -1, Number.NaN]) {
      store.level = bad;
      expect(store.missingItems).toContainEqual({
        label: `初始等级必须是 1–${MAX_START_LEVEL} 的整数`,
        step: 1,
      });
    }
    store.level = 1;
    expect(store.missingItems.some((i) => i.label.includes('初始等级'))).toBe(false);
  });

  it('预设等级在上限内时返回 null，属性点原样保留', () => {
    const store = makeStore();
    store.level = 5;
    store.attributePoints = { 力量: 4, 敏捷: 0, 体质: 0, 智力: 0, 精神: 0 };
    const data = store.getCurrentPresetData();
    const store2 = makeStore();
    const result = store2.applyPresetData({
      ...data,
      id: 'p',
      name: 'p',
      createdAt: 1,
      updatedAt: 1,
    });
    expect(result).toBeNull();
    expect(store2.level).toBe(5);
    expect(store2.attributePoints['力量']).toBe(4);
  });
});

// ===== 预设系统 =====

describe('预设系统', () => {
  let store: ReturnType<typeof useCreateStore>;
  beforeEach(() => {
    store = makeStore();
    store.name = '预设测试';
    store.selectDifficulty('normal');
    store.level = 5;
  });

  it('旧预设已转换的人物勾选映射到原生角色，并可正常取消', async () => {
    store.characterDefinitions = [
      {
        id: 'guide',
        name: '向导',
        profile: {},
        assets: [],
        past: [],
        legacyEntry: { bookId: 'b', uid: 'fated:character/guide', token: 'fated:character/guide' },
      },
    ];
    store.applyPresetData({
      ...store.getCurrentPresetData(),
      id: 'p',
      name: '旧预设',
      createdAt: 1,
      updatedAt: 1,
      enabledCharacterEntryUids: ['fated:character/guide'],
      enabledCharacterDefinitionIds: undefined,
    });
    expect([...store.enabledCharacterDefinitionIds]).toEqual(['guide']);
    expect(store.enabledCharacterEntryUids.size).toBe(0);
    await store.toggleCharacterDefinition('guide');
    expect(store.getCurrentPresetData().enabledCharacterDefinitionIds).toEqual([]);
    expect(store.buildEnabledWorldBookEntries()).not.toContain('fated:character/guide');
    store.resetAll();
    expect(store.characterDefinitions).toEqual([]);
  });

  it('选中角色定义会把它链接的人设条目带进存档白名单', async () => {
    store.characterDefinitions = [
      {
        id: 'hassan',
        name: '哈桑',
        profile: {},
        assets: [],
        past: [],
        loreEntry: 'fated:character/hassan',
      },
    ];
    expect(store.buildEnabledWorldBookEntries()).not.toContain('fated:character/hassan');
    await store.toggleCharacterDefinition('hassan');
    expect(store.buildEnabledWorldBookEntries()).toContain('fated:character/hassan');
    store.resetAll();
  });

  it('getCurrentPresetData → applyPresetData 往返一致', () => {
    const data = store.getCurrentPresetData();
    expect(data.character.name).toBe('预设测试');

    // 创建新 store 并应用
    const store2 = makeStore();
    store2.applyPresetData({
      id: 'test',
      name: 'test-preset',
      createdAt: Date.now(),
      updatedAt: Date.now(),
      ...data,
    });
    expect(store2.name).toBe('预设测试');
    expect(store2.level).toBe(5);
    expect(store2.difficulty?.id).toBe('normal');
  });

  it('保存/加载预设往返剧情大纲本体（plotOutline + plotOutlineChapters）', () => {
    store.plotOutline = {
      id: 'o1',
      saveId: '',
      mode: 'main',
      title: '血色纹章',
      summary: '一句话摘要',
      content: '大纲正文',
      chapters: [{ title: '第一章', summary: '开端', status: 'pending' }],
      confirmed: false,
      version: 1,
      timeRange: { start: '488-01', end: '488-03' },
      createdAt: 1,
      updatedAt: 1,
    } as any;
    store.plotOutlineChapters = [
      { title: '第一章', summary: '开端', keyEvents: [{ title: '事件一', description: '描述一' }] },
    ] as any;

    const data = store.getCurrentPresetData();
    expect(data.plotOutline?.title).toBe('血色纹章');
    expect(data.plotOutlineChapters).toHaveLength(1);

    const store2 = makeStore();
    store2.applyPresetData({
      id: 'test',
      name: 'test-preset',
      createdAt: Date.now(),
      updatedAt: Date.now(),
      ...data,
    });
    expect(store2.plotOutline?.title).toBe('血色纹章');
    expect(store2.plotOutlineChapters[0].keyEvents).toHaveLength(1);
  });

  it('旧预设（无大纲字段）不清空当前大纲（A 口径）', () => {
    const data = store.getCurrentPresetData();
    // 模拟旧预设：两个新增字段都不存在
    delete (data as any).plotOutline;
    delete (data as any).plotOutlineChapters;

    const store2 = makeStore();
    const existing = { title: '已有大纲' } as any;
    store2.plotOutline = existing;
    store2.plotOutlineChapters = [{ title: '已有章', summary: '', keyEvents: [] }] as any;

    store2.applyPresetData({
      id: 'test',
      name: 'old-preset',
      createdAt: Date.now(),
      updatedAt: Date.now(),
      ...data,
    });
    expect(store2.plotOutline?.title).toBe('已有大纲');
    expect(store2.plotOutlineChapters).toHaveLength(1);
  });
});

// ===== 自定义物品编辑（updateXxx，捏人页内编辑入口） =====

describe('自定义物品编辑 updateXxx', () => {
  let store: ReturnType<typeof useCreateStore>;
  beforeEach(() => {
    store = makeStore();
  });

  it('updateEquipment 按 id 原地替换装备（含 stats）', () => {
    const eq = {
      id: 'custom_equipment_abc',
      name: '原剑',
      category: 'equipment' as const,
      type: '武器',
      rarity: 'common' as const,
      tag: [],
      effect: {},
      consume: '',
      description: 'd',
      cost: 30,
      stats: { atk: 10 },
    };
    store.addEquipment(eq);
    store.updateEquipment({ ...eq, name: '改名校', stats: { atk: 99 } });
    expect(store.selectedEquipments).toHaveLength(1);
    expect(store.selectedEquipments[0].name).toBe('改名校');
    expect(store.selectedEquipments[0].stats).toEqual({ atk: 99 });
  });

  it('updateItem 按 id 原地替换道具', () => {
    const it = {
      id: 'custom_item_abc',
      name: '原药',
      category: 'item' as const,
      type: '消耗品',
      rarity: 'common' as const,
      tag: [],
      effect: {},
      consume: '',
      description: 'd',
      cost: 30,
      quantity: 3,
    };
    store.addItem(it);
    store.updateItem({ ...it, name: '改名药', quantity: 5 });
    expect(store.selectedItems).toHaveLength(1);
    expect(store.selectedItems[0].name).toBe('改名药');
    expect(store.selectedItems[0].quantity).toBe(5);
  });

  it('updateSkill 按 id 原地替换技能', () => {
    const sk = {
      id: 'custom_skill_abc',
      name: '原技',
      category: 'skill' as const,
      type: '主动',
      rarity: 'common' as const,
      tag: [],
      effect: {},
      consume: '',
      description: 'd',
      cost: 30,
    };
    store.addSkill(sk);
    store.updateSkill({ ...sk, name: '改名技' });
    expect(store.selectedSkills).toHaveLength(1);
    expect(store.selectedSkills[0].name).toBe('改名技');
  });

  it('update 未匹配 id 时不新增不删除（幂等）', () => {
    const eq = {
      id: 'custom_equipment_abc',
      name: '剑',
      category: 'equipment' as const,
      type: '武器',
      rarity: 'common' as const,
      tag: [],
      effect: {},
      consume: '',
      description: 'd',
      cost: 30,
    };
    store.addEquipment(eq);
    store.updateEquipment({ ...eq, id: 'custom_equipment_nope', name: '不存在的' });
    expect(store.selectedEquipments).toHaveLength(1);
    expect(store.selectedEquipments[0].name).toBe('剑');
  });
});

// ===== resetAll =====

describe('resetAll', () => {
  let store: ReturnType<typeof useCreateStore>;
  beforeEach(() => {
    store = makeStore();
  });

  it('resetAll 应恢复所有状态到默认', () => {
    store.name = '测试';
    store.level = 10;
    store.selectDifficulty('easy');
    store.addBasePoint('力量');
    store.addBasePoint('力量');
    store.addBasePoint('力量');
    store.destinyPoints = 100;
    store.money = 5000;

    store.resetAll();

    expect(store.name).toBe('');
    expect(store.level).toBe(1);
    expect(store.difficulty).toBeNull();
    expect(store.usedBP).toBe(0);
    expect(store.destinyPoints).toBe(0);
    expect(store.money).toBe(0);
    expect(store.currentStep).toBe(0);
    expect(store.selectedEquipments).toHaveLength(0);
  });

  it('resetAll 应重置剧情设置为默认（重读设置页新档默认值）', () => {
    store.plotMode = 'main';
    store.plotGenrePreference = ['combat', 'romance'] as any;
    store.resetAll();
    expect(store.plotMode).toBe('off');
    // 设置页新档默认值 plotGenrePreference = ['combat', 'social']
    expect(store.plotGenrePreference).toEqual(['combat', 'social']);
  });
});

// ===== 步骤导航 =====

describe('步骤导航', () => {
  let store: ReturnType<typeof useCreateStore>;
  beforeEach(() => {
    store = makeStore();
    store.selectDifficulty('normal');
    store.name = '测试';
    store.race = '人类';
  });

  it('nextStep 应前进', () => {
    expect(store.currentStep).toBe(0);
    store.nextStep();
    expect(store.currentStep).toBe(1);
  });

  it('prevStep 应后退', () => {
    store.currentStep = 3;
    store.prevStep();
    expect(store.currentStep).toBe(2);
  });

  it('前进和返回都跳过剧情规划', () => {
    store.currentStep = 5;
    store.nextStep();
    expect(store.currentStep).toBe(7);
    store.prevStep();
    expect(store.currentStep).toBe(5);
  });

  it('currentStep=0 时 prevStep 不应后退', () => {
    store.prevStep();
    expect(store.currentStep).toBe(0);
  });

  it('步骤验证不通过时 nextStep 不应前进', () => {
    store.currentStep = 0;
    store.difficulty = null; // 难度未选
    expect(store.stepValid[0]).toBe(false);
    const before = store.currentStep;
    store.nextStep();
    expect(store.currentStep).toBe(before);
  });
});

// ===== 剧情默认值从设置页读入 =====

describe('剧情默认值从设置页读入', () => {
  it('initPlotDefaultsFromSettings 应读入 settings-store 新档默认值', () => {
    setActivePinia(createPinia());
    const settings = useSettingsStore();
    settings.settings.plotMode = 'main';
    settings.settings.plotDurationYears = 12;
    settings.settings.plotDifficultyTier = 3;
    settings.settings.plotAllowNonWorldbookNpc = false;
    settings.settings.plotGenrePreference = ['mystery', 'politics'];
    settings.settings.plotCustomPreference = '多一些权谋';
    settings.settings.plotFocusRegion = '奥古斯提姆帝国';
    settings.settings.plotTabooContent = '不要虐待动物';
    settings.settings.plotChapterCount = 3;
    settings.settings.plotEventsPerChapter = 5;

    const store = useCreateStore();
    expect(store.plotMode).toBe('main');
    expect(store.plotDurationYears).toBe(12);
    expect(store.plotDifficultyTier).toBe(3);
    expect(store.plotAllowNonWorldbookNpc).toBe(false);
    expect(store.plotGenrePreference).toEqual(['mystery', 'politics']);
    expect(store.plotCustomPreference).toBe('多一些权谋');
    expect(store.plotFocusRegion).toBe('奥古斯提姆帝国');
    expect(store.plotTabooContent).toBe('不要虐待动物');
    expect(store.plotChapterCount).toBe(3);
    expect(store.plotEventsPerChapter).toBe(5);
  });

  it('adaptive 难度默认值应保持 adaptive', () => {
    setActivePinia(createPinia());
    const settings = useSettingsStore();
    settings.settings.plotDifficultyTier = 'adaptive';
    const store = useCreateStore();
    expect(store.plotDifficultyTier).toBe('adaptive');
  });
});

// ===== 大纲生成链（AgentClient mock） =====

function outlineJson(score = 8, title = '血色纹章') {
  return JSON.stringify({
    title,
    summary: '一句话摘要',
    content: '# 完整叙事大纲',
    chapters: [
      {
        title: '第一章 序幕',
        summary: '章节摘要',
        keyEvents: [
          { title: '初入王都', description: '主角抵达艾瑟嘉德', triggerHint: '进入王都' },
          { title: '命运初显', description: '命定核心苏醒', triggerHint: '首次战斗' },
        ],
      },
    ],
    selfCritique: { score, strengths: [], weaknesses: ['节奏偏慢'], suggestions: ['加快开篇'] },
  });
}

function okResult(raw: string, reasoning = '') {
  return {
    agentId: 'plot_outline',
    output: raw,
    rawResponse: raw,
    reasoning,
    tokensUsed: 100,
    cacheHit: false,
    duration: 10,
  };
}

function setupPlotStore() {
  setActivePinia(createPinia());
  const settings = useSettingsStore();
  settings.settings.apiPool = [
    {
      id: 'ep1',
      name: 'test',
      baseUrl: 'http://localhost',
      apiKey: 'k',
      maskedKey: '***',
      model: 'test-model',
      models: ['test-model'],
      apiType: 'chat',
    },
  ];
  patchAgentSettings(settings.settings, 'plot_outline', {
    model: 'ep1',
    systemPrompt: '你是剧情大纲生成 Agent',
  });
  // 前面测试遗留的旧 store 实例可能仍有草稿去抖计时器（400ms），会在异步 beforeEach
  // 等待期间把别的角色（如 5 级）写进草稿位；构造前同步清空，避免恢复出串档草稿
  store_.clear();
  const store = useCreateStore();
  store.generationMode = 'direct';
  store.systemCoreEntries = [FIXTURE_CORE_ENTRY];
  store.plotMode = 'main';
  store.name = '艾琳';
  store.selectDifficulty('normal');
  if (!store.startLocation) store.startLocation = FIXTURE_START_LOCATION;
  store.selectSystemCoreEntry(FIXTURE_CORE_UID);
  allocateBasePoints(store);
  return store;
}

describe('原卡楼层建档', () => {
  beforeEach(() => {
    vi.spyOn(turnRoute, 'turnCardEnabled', 'get').mockReturnValue(true);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: false })),
    );
    chatMock.mockReset();
  });

  afterEach(() => {
    installRuntimePack(undefined, false);
    vi.restoreAllMocks();
  });

  it.each(['direct', 'direct_cached'] as const)(
    '%s 的预览与建档使用原卡 1.9.26 直接注入开场',
    (mode) => {
      const store = makeStore();
      fillRequiredChoices(store);
      allocateBasePoints(store);
      store.generationMode = mode;
      store.name = '旅人';
      store.identity = '自定义';
      store.customIdentity = '向导';
      store.gender = '自定义';
      store.customGender = '女';
      store.age = 22;
      store.birthday = { month: 1, day: 31 };
      store.startLocation = '自定义';
      store.customStartLocation = '渡口';
      store.selectedEquipments = [FIXTURE_EQUIPMENT_POOL[0]];
      store.customBackgroundText = '旧草稿';
      store.selectBackground({
        ...FIXTURE_BACKGROUNDS[0],
        name: '渡船',
        fullText: '<user>登船。<sfw>起雾了。</sfw><nsfw>隐藏内容</nsfw>',
      });
      useSettingsStore().settings.nsfwContent = false;
      const expected = `【剧情生成上下文】
角色、属性、金钱、装备、背包、资产、技能、伙伴等结构化数据已写入 <status_current_variables>。
以下只提供需要创作的开局。

姓名: 旅人
身份: 向导
性别: 女
年龄: 22岁
起始地点: 渡口

【第一轮变量更新要求】
第一轮 AI 回复必须同步更新 <status_current_variables> 中的以下字段：
- 世界.时间
- 世界.地点
- 主角.装备.*.位置
- 资源（HP/MP/SP）额外上限: 上限.额外 记录装备/状态/临时增益

【初始开局剧情】
渡船
描述: 旅人登船。起雾了。

---
根据<status_current_variables>和以上内容，生成一个符合描述和情景的初始剧情！
（注意：生成初始剧情时，先检查上述内容是否完整，如不完整，必须参考相关设定进行完善。）`;
      expect(store.openingPromptText).toBe(expected);
      expect(store.buildTurnCreation('new').openingPrompt).toBe(expected);
    },
  );

  it('原卡自由开局省略剧情段，自定义开局保留标题和多行描述', () => {
    const store = makeStore();
    store.name = '旅人';
    store.identity = '自定义';
    store.customIdentity = '';
    const free = store.defaultOpeningPrompt;
    expect(free).toContain('身份: 未设置');
    expect(store.buildCharacterState('new').identity).toEqual(['未设置']);
    expect(free).toContain('记录装备/状态/临时增益\n\n---\n根据<status_current_variables>');
    store.customBackgroundText = '<user>靠岸。\n四下无人。';
    expect(store.defaultOpeningPrompt).toBe(
      free.replace(
        '\n\n---',
        '\n\n【初始开局剧情】\n【自定义开局】\n描述: 旅人靠岸。\n四下无人。\n\n---',
      ),
    );
  });

  it('与旧建档共用缺项、点数和空白开场校验，并跳转到首个问题', () => {
    const store = makeStore();
    store.currentStep = 8;
    expect(() => store.buildTurnCreation('new')).toThrow(/命定核心.*难度.*角色名/);
    expect(store.currentStep).toBe(2);
    fillRequiredChoices(store);
    allocateBasePoints(store);
    store.name = '旅人';
    store.destinyPoints = 9999;
    expect(() => store.buildTurnCreation('new')).toThrow(/超支/);
    expect(store.currentStep).toBe(9);
    store.destinyPoints = 1;
    store.setOpeningPromptText('   ');
    expect(() => store.buildTurnCreation('new')).toThrow(/开场/);
    expect(store.currentStep).toBe(8);
  });

  it('载入模板时丢弃已卸载的附加项目和空核心，保留纯美化项目', () => {
    const store = makeStore();
    const base = {
      projectId: 'none',
      name: '空核心',
      authorName: '',
      version: '1',
      description: '',
      tags: ['系统'],
      entryUids: [],
    };
    store.workshopOptions = [base, { ...base, projectId: 'beauty', tags: [], hasRules: true }];
    store.coreCatalogStatus = 'loaded';
    store.applyPresetData({
      ...store.getCurrentPresetData(),
      id: 'test',
      name: '旅人',
      createdAt: 1,
      updatedAt: 1,
      enabledWorkshopProjectIds: ['gone', 'beauty'],
      workshopCoreProjectId: 'none',
    });
    expect(store.selectedWorkshopCoreProjectId).toBeNull();
    expect(store.workshopSystemOptions).toEqual([]);
    expect([...store.enabledWorkshopProjectIds]).toEqual(['beauty']);
    expect(store.stepMissing[2]).toEqual(['命定核心']);
  });

  it('按十步顺序前进和返回，立绘可跳过，刷新保留属性页', () => {
    const store = makeStore();
    expect(store.currentStep).toBe(2);
    store.nextStep();
    expect(store.currentStep).toBe(2);
    fillRequiredChoices(store);
    store.name = '旅人';
    for (const step of [0, 1, 10, 9]) {
      store.nextStep();
      expect(store.currentStep).toBe(step);
    }
    expect(store.stepMissing[9]).toContain('基础属性点');
    store.nextStep();
    expect(store.currentStep).toBe(9);
    store.autoSaveDraft();
    const restored = makeStore();
    expect(restored.currentStep).toBe(9);
    allocateBasePoints(restored);
    for (const step of [3, 4, 5, 7, 8]) {
      restored.nextStep();
      expect(restored.currentStep).toBe(step);
    }
    for (const step of [7, 5, 4, 3, 9, 10, 1, 0, 2, 2]) {
      restored.prevStep();
      expect(restored.currentStep).toBe(step);
    }
    restored.resetAll();
    expect(restored.currentStep).toBe(2);
  });

  it('背景后跳过剧情规划，调整预设后才进入确认，重新开始会清空调整', () => {
    const store = makeStore();
    store.currentStep = 5;
    store.nextStep();
    expect(store.currentStep).toBe(7);
    store.creationPreset = {
      scope: '测试',
      patch: { id: '甲', version: '1', values: { temperature: 0.4 }, entries: [] },
    };
    store.nextStep();
    expect(store.currentStep).toBe(8);
    expect(store.stepValid[8]).toBe(false);
    store.autoSaveDraft();
    const restored = makeStore();
    expect(restored.creationPreset).toEqual(store.creationPreset);
    expect(restored.currentStep).toBe(8);
    restored.prevStep();
    expect(restored.currentStep).toBe(7);
    restored.prevStep();
    expect(restored.currentStep).toBe(5);
    restored.resetAll();
    expect(restored.creationPreset).toBeUndefined();
  });

  it('只采用包内目录，同名装备可独立选择，空技能池不混入外部仓库', async () => {
    const { getContentRegistry, ensureContentRegistryLoaded } =
      await import('../../../src/ui/stores/content-store');
    await ensureContentRegistryLoaded();
    const store = makeStore();
    const first = { ...mkEquip('剑', '武器', 10), tag: ['长剑'] };
    const another = { ...first, cost: 20 };
    setContentRegistry({
      ...getContentRegistry(),
      catalog: {
        ...FIXTURE_CATALOG,
        equipmentPool: [first, another],
      },
    });
    const fallback = vi.fn(async () => ({
      text: async () => JSON.stringify({ 主动: [{ name: '占位技' }] }),
    }));
    vi.stubGlobal('fetch', fallback);
    await store.initContent(true);
    expect(store.filteredPool.map((e) => e.cost)).toEqual([10, 20]);
    expect(new Set(store.filteredPool.map((e) => e.id)).size).toBe(2);
    expect(store.subCategories).toEqual(['长剑']);
    store.activeCategory = 'item';
    expect(store.filteredPool).toEqual(FIXTURE_ITEM_POOL);
    store.activeCategory = 'skill';
    expect(store.filteredPool).toEqual([]);
    expect(fallback).not.toHaveBeenCalled();
    setContentRegistry({
      ...getContentRegistry(),
      catalog: {
        ...FIXTURE_CATALOG,
        skillPool: [{ ...first, category: 'skill', name: '照明', group: '学派甲' }],
      },
    });
    await store.initContent(true);
    expect(store.filteredPool[0]?.name).toBe('照明');
    expect(store.subCategories).toEqual(['学派甲']);
  });

  it('开场资料只带采用后的素材键，立绘请求不进入剧情和角色模板', () => {
    const store = setupPlotStore();
    const before = store.buildTurnCreation('new');
    const key = '主角-' + crypto.randomUUID();
    store.portrait.key = key;
    store.portrait.openai.apiKey = 'private-portrait-key';
    store.portrait.prompts.first.prompt = '仅供立绘';
    expect(store.buildTurnCreation('new')).toEqual({
      ...before,
      character: { ...before.character, id: expect.any(String) },
      playerPortraitKey: key,
    });
    expect(JSON.stringify(store.getCurrentPresetData())).not.toContain(key);
    store.resetAll();
    expect(store.portrait.key).toBeUndefined();
    expect(store.portrait.openai.apiKey).toBe('');
  });

  it('快速重复提交只建一个楼层档，回调成功后再清草稿', async () => {
    const store = setupPlotStore();
    store.autoSaveDraft();
    const create = vi.fn(async () => {});
    const first = store.startJourney(create);
    const second = store.startJourney(create);
    expect(store.isCreating).toBe(true);
    expect(localStorage.getItem(WIZARD_DRAFT_KEY)).toBeTruthy();
    const id = await first;
    expect(await second).toBe(id);
    expect(id).toMatch(/^card-\d+-[\da-f-]{36}$/);
    expect(create).toHaveBeenCalledTimes(1);
    expect(create).toHaveBeenCalledWith(
      id,
      expect.objectContaining({
        character: expect.objectContaining({ saveId: id, name: store.name }),
      }),
    );
    expect(store.isCreating).toBe(false);
    expect(localStorage.getItem(WIZARD_DRAFT_KEY)).toBeNull();
  });

  it('缺少楼层入口或回调失败均保留草稿，不能回落旧库，可重新提交', async () => {
    const { getSaves } = await import('@engine/persistence/database');
    const saves = await getSaves();
    const store = setupPlotStore();
    store.setOpeningPromptText('上船');
    store.autoSaveDraft();
    const draft = localStorage.getItem(WIZARD_DRAFT_KEY);
    expect(draft).toContain('上船');
    await expect(store.startJourney()).rejects.toThrow('原卡建档入口不可用');
    expect(localStorage.getItem(WIZARD_DRAFT_KEY)).toBe(draft);
    const create = vi
      .fn()
      .mockRejectedValueOnce(new Error('写入失败'))
      .mockResolvedValueOnce(undefined);
    await expect(store.startJourney(create)).rejects.toThrow('写入失败');
    expect(store.isCreating).toBe(false);
    expect(localStorage.getItem(WIZARD_DRAFT_KEY)).toBe(draft);
    await expect(store.startJourney(create)).resolves.toMatch(/^card-/);
    expect(await getSaves()).toEqual(saves);
    expect(create.mock.calls[0][0]).not.toBe(create.mock.calls[1][0]);
    expect(localStorage.getItem(WIZARD_DRAFT_KEY)).toBeNull();
  });

  it('导出独立的角色、同槽装备、地点和改写开场快照，建档前不写旧库', async () => {
    const { getSaves } = await import('@engine/persistence/database');
    const saves = await getSaves();
    const store = makeStore();
    fillRequiredChoices(store);
    allocateBasePoints(store);
    store.generationMode = 'direct_cached';
    store.interactiveProgression = true;
    store.name = '  旅人  ';
    store.birthday = { month: 4, day: 12 };
    store.experienceMode = 'easy';
    store.destinyPoints = 10;
    store.startLocation = '自定义';
    store.customStartLocation = '测试码头';
    store.customBackgroundText = '<user>走向泊位';
    store.selectedEquipments = FIXTURE_EQUIPMENT_POOL.slice(0, 2);
    store.plotTabooContent = '测试禁忌';
    const preview = store.defaultOpeningPrompt;
    expect(preview).toContain('旅人走向泊位');
    expect(preview).toContain('测试码头');
    expect(preview).not.toMatch(/direct_(state|context|updates)/);
    expect(store.buildTurnCreation('new').openingPrompt).toBe(preview);
    store.setOpeningPromptText('  走向泊位。\n');
    const data = store.buildTurnCreation('new');
    expect(structuredClone(data)).toEqual(data);
    expect(data).toMatchObject({
      generationMode: 'direct_cached',
      interactiveProgression: true,
      experienceMode: 'easy',
      difficulty: { id: 'normal' },
      destinyPoints: 10,
      remainingPoints: store.remainingPoints,
      era: FIXTURE_ERA,
      openingPrompt: '  走向泊位。\n',
      plotSettings: { tabooContent: '测试禁忌' },
      character: {
        saveId: 'new',
        name: '旅人',
        location: '测试码头',
        customFields: { birthday: { month: 4, day: 12 } },
      },
    });
    expect(data.loadout.equipments).toEqual(FIXTURE_EQUIPMENT_POOL.slice(0, 2));
    expect(data.character.inventory).toHaveLength(2);
    store.resetAll();
    expect(store.interactiveProgression).toBeUndefined();
    expect(store.experienceMode).toBe('normal');
    expect(data.loadout.equipments).toHaveLength(2);
    expect(await getSaves()).toEqual(saves);
    expect(chatMock).not.toHaveBeenCalled();
  });

  it('包内角色和核心只导出引用，保留未启用映射，分区边界不混入角色', async () => {
    const { getContentRegistry, ensureContentRegistryLoaded } =
      await import('../../../src/ui/stores/content-store');
    await ensureContentRegistryLoaded();
    const native = {
      id: 'npc',
      name: '向导',
      profile: {},
      loreEntry: FIXTURE_CHARACTER_UID,
      assets: [],
      past: [],
    };
    const entry = {
      uid: FIXTURE_CHARACTER_UID,
      key: ['向导', '引路者'],
      order: 12,
      enabled: false,
      name: '候选甲',
      content: '包内角色正文',
    };
    const books = [
      {
        id: 'core',
        partition: 'system_core',
        entries: [{ ...entry, ...FIXTURE_CORE_ENTRY, content: '包内核心正文' }],
      },
      {
        id: 'character',
        partition: 'character',
        entries: [
          { ...entry, uid: 'start', key: [], content: '<人物>' },
          entry,
          { ...entry, uid: 'npc2', key: ['船长'], name: '船长', content: '未启用正文' },
          { ...entry, uid: 'end', key: [], content: '</人物>' },
        ],
      },
    ];
    const store = makeStore();
    const { useWorldBookStore } = await import('../../../src/ui/stores/worldbook-store');
    const { useWorkshopStore } = await import('../../../src/ui/stores/workshop-store');
    await useSettingsStore().loadAgentProjectDefaults();
    await useWorkshopStore().init();
    setContentRegistry({ ...getContentRegistry(), characters: [native] });
    installRuntimePack({ worldBooks: books, characters: [native] } as unknown as ContentPack, true);
    expect(useWorldBookStore().books).toHaveLength(2);
    vi.mocked(fetch).mockClear();
    await store.loadWorldBookEntries();
    expect(fetch).not.toHaveBeenCalledWith(expect.stringContaining('/data/worldbooks/'));
    expect(useWorldBookStore().books).toHaveLength(2);
    expect(store.coreCatalogStatus).toBe('loaded');
    expect(store.characterEntries.map((e) => e.uid)).toEqual(['npc2']);
    fillRequiredChoices(store);
    allocateBasePoints(store);
    store.name = '旅人';
    store.enabledCharacterDefinitionIds = new Set(['npc']);
    const data = store.buildTurnCreation('new');
    expect(data.core?.uid).toBe(FIXTURE_CORE_UID);
    expect(data.characters).toEqual([{ uid: entry.uid, name: '向导', order: 12, keys: entry.key }]);
    expect(data.disabledCharacters).toEqual([
      { uid: 'npc2', name: '船长', order: 12, keys: ['船长'] },
    ]);
    expect(JSON.stringify(data)).not.toContain('正文');
  });

  it('DLC 与原生角色、旧条目双向联动，草稿和模板只保存 UID，开场原文保持不变', async () => {
    const { getContentRegistry, ensureContentRegistryLoaded } =
      await import('../../../src/ui/stores/content-store');
    const { useWorkshopStore } = await import('../../../src/ui/stores/workshop-store');
    await ensureContentRegistryLoaded();
    const store = makeStore();
    await useSettingsStore().loadAgentProjectDefaults();
    await useWorkshopStore().init();
    const native = {
      id: 'npc',
      name: '向导',
      profile: {},
      past: [],
      assets: [],
      loreEntry: FIXTURE_CHARACTER_UID,
    };
    const character = {
      uid: FIXTURE_CHARACTER_UID,
      name: '[DLC][角色][引路人]引路人',
      enabled: true,
      content: '包内角色正文',
      key: ['引路人'],
      order: 3,
    };
    const actor = {
      ...character,
      uid: 'fated:character/helper',
      name: '[DLC][角色][引路人]助手',
      enabled: false,
    };
    const location = { ...character, uid: 'fated:dlc/harbor', name: '[DLC][角色][引路人]港口' };
    const event = { ...character, uid: 'fated:event/arrival', name: '[DLC][事件][入港]主线' };
    const books = [
      { id: 'character', builtIn: true, partition: 'character', entries: [character, actor] },
      { id: 'dlc', builtIn: true, partition: 'dlc', entries: [location] },
      { id: 'event', builtIn: true, partition: 'event', entries: [event] },
    ];
    setContentRegistry({ ...getContentRegistry(), characters: [native] });
    installRuntimePack({ worldBooks: books, characters: [native] } as unknown as ContentPack, true);
    await store.loadWorldBookEntries();
    expect(store.enabledDlc.map((item) => item.name)).toEqual(['入港']);
    fillRequiredChoices(store);
    allocateBasePoints(store);
    store.name = '旅人';
    const original = store.defaultOpeningPrompt;
    await store.toggleCharacterDefinition('npc');
    expect(store.enabledCharacterEntryUids.has(actor.uid)).toBe(true);
    expect(store.defaultOpeningPrompt).toBe(original);
    store.setOpeningPromptText('  手写开场。\n');
    const result = store.buildTurnCreation('new');
    expect(result.dlcEntryUids?.sort()).toEqual(
      [character.uid, actor.uid, location.uid, event.uid].sort(),
    );
    expect(result.characters.map((item) => item.uid)).toEqual([character.uid, actor.uid]);
    expect(result.disabledCharacters).toEqual([]);
    expect(result.openingPrompt).toBe('  手写开场。\n');
    expect(actor.enabled).toBe(false);
    const preset = store.getCurrentPresetData();
    await store.toggleCharacterEntry(actor.uid);
    expect(store.enabledCharacterDefinitionIds.size).toBe(0);
    store.applyDlc(new Set());
    store.autoSaveDraft();
    const raw = localStorage.getItem(WIZARD_DRAFT_KEY)!;
    expect(JSON.parse(raw).dlcEntryUids).toEqual([]);
    expect(raw).not.toContain('包内角色正文');
    store.applyPresetData({ id: 'preset', name: '模板', createdAt: 1, updatedAt: 1, ...preset });
    expect(store.enabledDlc).toHaveLength(2);
    localStorage.setItem(WIZARD_DRAFT_KEY, raw);
    expect(store.tryRestoreDraft()).toBe(true);
    await store.loadWorldBookEntries();
    expect(store.enabledDlc).toHaveLength(0);
    expect(store.enabledCharacterDefinitionIds.size).toBe(0);
    expect(store.openingPromptText).toBe('  手写开场。\n');
    // 旧模板只存人设条目 UID，未勾选的非角色 DLC 仍沿用当前选择。
    store.applyPresetData({
      ...preset,
      id: 'old',
      name: '旧模板',
      createdAt: 1,
      updatedAt: 1,
      dlcEntryUids: undefined,
      enabledCharacterDefinitionIds: undefined,
      enabledCharacterEntryUids: [character.uid],
    });
    expect(store.enabledDlc.map((group) => group.name)).toEqual(['引路人']);
    expect(store.enabledCharacterDefinitionIds.has('npc')).toBe(true);
    expect(store.enabledCharacterEntryUids.has(actor.uid)).toBe(true);
    store.dlcGroups = [];
    store.applyPresetData({ id: 'p', name: '其他内容源', createdAt: 1, updatedAt: 1, ...preset });
    expect(store.getCurrentPresetData().dlcEntryUids).toBeUndefined();
  });

  it('固定原卡只读替换同 id 的旧占位书，建档和大纲共享本机条目并保留自建书与工坊', async () => {
    vi.spyOn(turnRoute, 'turnSource', 'get').mockReturnValue('pinned');
    const { useWorkshopStore } = await import('../../../src/ui/stores/workshop-store');
    const { useWorldBookStore } = await import('../../../src/ui/stores/worldbook-store');
    const { getContentRegistry } = await import('../../../src/ui/stores/content-store');
    const templates = await import('@engine/prompts/agent-templates');
    const { getDatabase } = await import('@engine/persistence/database');
    const store = setupPlotStore();
    await useSettingsStore().loadAgentProjectDefaults();
    await useWorkshopStore().init();
    function book(id: string, partition: string, uid: string, builtIn: boolean): WorldBook {
      return {
        id,
        name: id,
        partition,
        builtIn,
        entries: [{ uid, name: uid, content: uid, key: [uid], order: 11, enabled: true }],
      } as WorldBook;
    }
    const old = [
      book('character', 'character', 'old:character/one', true),
      book('system_core', 'system_core', 'old:system_core/one', true),
      book('custom', 'character', 'user:character/one', false),
      book('workshop:p1', 'creative_workshop', FIXTURE_WORKSHOP_UIDS[0], false),
    ];
    const local = [
      book('character', 'character', 'local:character/one', true),
      book('system_core', 'system_core', 'local:system_core/one', true),
    ];
    const db = getDatabase();
    await db.worldBooks.bulkPut(old);
    await db.workshopProjects.put({
      id: 'p1',
      rootProjectId: 'p1',
      name: '工坊扩展',
      description: '',
      version: '1.0.0',
      authorName: '作者',
      tags: ['扩展'],
      downloadUrl: '',
      fileSize: 0,
      installState: 'installed',
      installedVersion: '1.0.0',
      installedAt: 1,
      fetchedAt: 1,
      droppedNotes: [],
      updatedAt: 1,
    });
    try {
      const wb = useWorldBookStore();
      await wb.hydrate();
      await useWorkshopStore().hydrate();
      setContentRegistry({
        ...getContentRegistry(),
        characters: [
          {
            id: 'guide',
            name: '向导',
            profile: {},
            loreEntry: 'local:character/one',
            assets: [],
            past: [],
          },
        ],
      });
      vi.stubGlobal(
        'fetch',
        vi.fn(async (url: string) => {
          const data = local.find((b) => url === `/data/worldbooks/${b.id}.json`);
          return { ok: !!data, json: async () => data };
        }),
      );
      await store.loadWorldBookEntries();
      expect(store.systemCoreEntries.map((e) => e.uid)).toEqual(['local:system_core/one']);
      expect(store.characterDefinitions.map((d) => d.id)).toEqual(['guide']);
      expect(store.characterEntries.map((e) => e.uid)).toEqual(['user:character/one']);
      store.selectSystemCoreEntry('local:system_core/one');
      store.enabledCharacterDefinitionIds = new Set(['guide']);
      store.toggleWorkshopProject('p1');
      const data = store.buildTurnCreation('new');
      expect(data.characters[0].keys).toEqual(['local:character/one']);
      expect(data.core?.content).toBe('local:system_core/one');
      const messages = vi.spyOn(templates, 'buildAgentMessagesAsync').mockResolvedValue([]);
      chatMock.mockResolvedValueOnce(okResult(outlineJson()));
      expect(await store.generatePlotOutline()).toBe(true);
      const books = messages.mock.calls[0][3]!;
      expect(books.map((b) => b.id).sort()).toEqual([
        'character',
        'custom',
        'system_core',
        'workshop:p1',
      ]);
      expect(books.flatMap((b) => b.entries).map((e) => e.uid)).toEqual(
        expect.arrayContaining([
          'local:character/one',
          'local:system_core/one',
          FIXTURE_WORKSHOP_UIDS[0],
        ]),
      );
      expect(wb.getBook('character')?.entries[0].uid).toBe('old:character/one');
      expect(await db.worldBooks.bulkGet(old.map((b) => b.id))).toEqual(old);
    } finally {
      await db.worldBooks.bulkDelete(old.map((b) => b.id));
      await db.workshopProjects.delete('p1');
    }
  });

  it('角色名中的替换特殊字符按字面量写入开场和大纲', () => {
    const store = setupPlotStore();
    store.name = '旅$&$$';
    store.customBackgroundText = '<user>遇见了<user>';
    expect(store.substituteUser(store.customBackgroundText)).toBe('旅$&$$遇见了旅$&$$');
    expect(store.defaultOpeningPrompt).toContain('旅$&$$遇见了旅$&$$');
  });

  it('受保护包不保留原始请求和输出，失败不回显正文，也不能导出旧缓存', async () => {
    const store = setupPlotStore();
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const download = vi.spyOn(URL, 'createObjectURL');
    vi.spyOn(packRuntime, 'isProtectedContentInstalled').mockReturnValue(true);
    store.lastPlotGenerationMeta = {
      messages: [],
      rawResponse: '之前的调试数据',
      model: 'test',
      timestamp: 1,
    };
    expect(store.exportAIDebugDump()).toBe(false);
    expect(download).not.toHaveBeenCalled();
    chatMock.mockResolvedValueOnce(okResult(outlineJson(), '敏感思考'));
    expect(await store.generatePlotOutline()).toBe(true);
    expect(clientOptions).toHaveBeenLastCalledWith(
      expect.objectContaining({
        protectedContent: true,
        maxRetries: 0,
      }),
    );
    expect(store.plotOutline?.title).toBeTruthy();
    expect(store.lastPlotGenerationMeta).toBeNull();
    chatMock.mockResolvedValueOnce(okResult('敏感格式错误', '敏感思考'));
    expect(await store.generatePlotOutline()).toBe(false);
    expect(store.plotGenerationError).not.toMatch(/敏感|调试|控制台/);
    expect(store.lastPlotGenerationMeta).toBeNull();
    chatMock.mockResolvedValueOnce({ error: '敏感上游错误' });
    expect(await store.generatePlotOutline()).toBe(false);
    expect(store.plotGenerationError).not.toContain('敏感');
    expect(JSON.stringify(log.mock.calls)).not.toContain('敏感');
    expect(store.exportAIDebugDump()).toBe(false);
  });

  it('授权检查期间已上锁，重复提交和取消后迟到的检查都不会发送请求', async () => {
    const store = setupPlotStore();
    const { useContentStore } = await import('../../../src/ui/stores/content-store');
    let finish!: (active: boolean) => void;
    const check = vi.spyOn(useContentStore(), 'ensurePackLeaseActive').mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const pending = store.generatePlotOutline();
    expect(store.isPlotGenerating).toBe(true);
    expect(await store.generatePlotOutline()).toBe(false);
    await vi.waitFor(() => expect(check).toHaveBeenCalledTimes(1));
    store.abortPlotGeneration();
    expect(store.isPlotGenerating).toBe(false);
    finish(true);
    expect(await pending).toBe(false);
    expect(chatMock).not.toHaveBeenCalled();
  });

  it('重置后旧请求的回调不能写入新角色或解锁新请求', async () => {
    const store = setupPlotStore();
    let finish!: (result: unknown) => void;
    chatMock.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const old = store.generatePlotOutline();
    await vi.waitFor(() => expect(chatMock).toHaveBeenCalledTimes(1));
    store.resetAll();
    store.name = '下一位';
    store.plotMode = 'main';
    let next!: (result: unknown) => void;
    chatMock.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          next = resolve;
        }),
    );
    const pending = store.generatePlotOutline();
    expect(await old).toBe(false);
    await vi.waitFor(() => expect(chatMock).toHaveBeenCalledTimes(2));
    finish(okResult(outlineJson(8, '旧角色')));
    await nextTick();
    expect(store.plotOutline).toBeNull();
    expect(store.plotStreamStats?.chars).toBe(0);
    expect(store.isPlotGenerating).toBe(true);
    next(okResult(outlineJson(8, '新角色')));
    expect(await pending).toBe(true);
    expect(store.plotOutline?.title).toBe('新角色');
  });

  it('使用建档选定连接生成和修改大纲，低评分也不自动再发，关闭剧情时去除大纲', async () => {
    const store = setupPlotStore();
    const settings = useSettingsStore().settings;
    settings.apiPool.push({
      ...settings.apiPool[0],
      id: 'chosen',
      model: 'chosen-model',
      defaultParameters: { frequencyPenalty: 1 },
    });
    patchAgentSettings(settings, 'plot_outline', { model: 'obsolete' });
    useUIStore().creationEndpointId = 'chosen';
    chatMock.mockResolvedValueOnce(okResult(outlineJson(3)));
    expect(await store.generatePlotOutline()).toBe(true);
    expect(chatMock).toHaveBeenCalledTimes(1);
    expect(chatMock.mock.calls[0][0].model).toBe('chosen-model');
    expect(clientOptions.mock.lastCall?.[0].endpoint.defaultParameters).toBeUndefined();
    chatMock.mockResolvedValueOnce(okResult(outlineJson(4, '修改版')));
    expect(await store.reviseOutline('更换场景')).toBe(true);
    expect(chatMock).toHaveBeenCalledTimes(2);
    expect(chatMock.mock.calls[1][0].model).toBe('chosen-model');
    const data = store.buildTurnCreation('new');
    expect(data.outline).toMatchObject({ saveId: 'new', confirmed: true, title: '修改版' });
    expect(data.outlineChapters[0].keyEvents).toHaveLength(2);
    store.plotMode = 'off';
    const off = store.buildTurnCreation('new');
    expect(off.outline).toBeUndefined();
    expect(off.outlineChapters).toEqual([]);
  });

  it('建档选定连接失效时不给其他连接发送大纲', async () => {
    const store = setupPlotStore();
    useUIStore().creationEndpointId = 'missing';
    expect(await store.generatePlotOutline()).toBe(false);
    expect(store.plotGenerationError).toContain('当前连接不可用');
    expect(chatMock).not.toHaveBeenCalled();
  });
});

describe('generatePlotOutline 大纲生成', () => {
  beforeEach(async () => {
    const { getDatabase } = await import('@engine/persistence/database');
    await getDatabase().apiEndpoints.clear();
    chatMock.mockReset();
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false })) as any);
  });

  it('score >= 6 时一次调用即产出大纲', async () => {
    chatMock.mockResolvedValueOnce(okResult(outlineJson(8)));
    const store = setupPlotStore();
    const ok = await store.generatePlotOutline();
    expect(ok).toBe(true);
    expect(chatMock).toHaveBeenCalledTimes(1);
    expect(store.plotOutline?.title).toBe('血色纹章');
    expect(store.plotOutline?.summary).toBe('一句话摘要');
    expect(store.plotOutline?.chapters).toHaveLength(1);
    expect(store.plotOutlineChapters[0].keyEvents).toHaveLength(2);
    expect(store.isPlotGenerating).toBe(false);
    expect(store.plotGenerationError).toBeNull();
  });

  it('①② 大纲上下文包含开场背景与初始装备/技能/物品', async () => {
    chatMock.mockResolvedValueOnce(okResult(outlineJson(8)));
    const store = setupPlotStore();
    store.selectBackground({ name: '预设', fullText: '艾琳在雨夜被逐出家门。' } as any);
    store.selectedEquipments = [{ name: '旧铁剑', type: '武器', rarity: '普通' } as any];
    store.selectedSkills = [{ name: '疾风斩', type: '主动', rarity: '普通' } as any];
    store.selectedItems = [{ name: '干粮', type: '消耗品', quantity: 2 } as any];

    const ok = await store.generatePlotOutline();
    expect(ok).toBe(true);

    const messages = chatMock.mock.calls[0][0].messages as Array<{ role: string; content: string }>;
    const sys = messages.find((m) => m.role === 'system')?.content ?? '';
    expect(sys).toContain('艾琳在雨夜被逐出家门');
    expect(sys).toContain('旧铁剑');
    expect(sys).toContain('疾风斩');
    expect(sys).toContain('干粮');
  });

  it('score < 6 时应带 weaknesses/suggestions 自动重试一次（总共 2 次调用）', async () => {
    chatMock
      .mockResolvedValueOnce(okResult(outlineJson(4, '初版大纲')))
      .mockResolvedValueOnce(okResult(outlineJson(8, '改良大纲')));
    const store = setupPlotStore();
    const ok = await store.generatePlotOutline();
    expect(ok).toBe(true);
    expect(chatMock).toHaveBeenCalledTimes(2);
    // 第二次调用的 user 消息应包含上一版与改进点
    const secondCall = chatMock.mock.calls[1][0];
    const userMsg = secondCall.messages[secondCall.messages.length - 1].content as string;
    expect(userMsg).toContain('节奏偏慢');
    expect(userMsg).toContain('加快开篇');
    expect(store.plotOutline?.title).toBe('改良大纲');
  });

  it('两次均低分时用最后一版（不再第三次调用）', async () => {
    chatMock
      .mockResolvedValueOnce(okResult(outlineJson(3, '初版')))
      .mockResolvedValueOnce(okResult(outlineJson(5, '第二版')));
    const store = setupPlotStore();
    const ok = await store.generatePlotOutline();
    expect(ok).toBe(true);
    expect(chatMock).toHaveBeenCalledTimes(2);
    expect(store.plotOutline?.title).toBe('第二版');
  });

  it('AI 报错时应设置错误状态且不 crash', async () => {
    chatMock.mockResolvedValueOnce({
      agentId: 'plot_outline',
      output: null,
      rawResponse: '',
      tokensUsed: 0,
      cacheHit: false,
      duration: 0,
      error: 'HTTP 500',
    });
    const store = setupPlotStore();
    const ok = await store.generatePlotOutline();
    expect(ok).toBe(false);
    expect(store.plotOutline).toBeNull();
    expect(store.plotGenerationError).toContain('HTTP 500');
    expect(store.isPlotGenerating).toBe(false);
  });

  it('用户取消（Request aborted）→ 提示已取消而非报错', async () => {
    chatMock.mockResolvedValueOnce({ error: 'Request aborted', rawResponse: '' });
    const store = setupPlotStore();
    const ok = await store.generatePlotOutline();
    expect(ok).toBe(false);
    expect(store.plotGenerationError).toContain('已取消');
    expect(store.plotGenerationError).not.toContain('Request aborted');
    expect(store.isPlotGenerating).toBe(false);
    expect(store.plotStreamStats).toBeNull();
  });

  it('成功后流式统计清空（plotStreamStats 回 null）', async () => {
    chatMock.mockResolvedValueOnce(okResult(outlineJson(8)));
    const store = setupPlotStore();
    const ok = await store.generatePlotOutline();
    expect(ok).toBe(true);
    expect(store.plotStreamStats).toBeNull();
  });

  it('推理模型：仅思维链先到达也应进入 thinking 态并累计字数，正文到达后转 streaming', async () => {
    const store = setupPlotStore();
    const snapshots: Array<{ phase: string; chars: number; reasoningChars: number }> = [];
    const reasoning = '思'.repeat(600);
    const raw = outlineJson(8);
    chatMock.mockResolvedValueOnce({
      __stream: async (cb: any) => {
        cb.onReasoning?.(reasoning);
        const st = store.plotStreamStats!;
        snapshots.push({ phase: st.phase, chars: st.chars, reasoningChars: st.reasoningChars });
        cb.onChunk?.(raw, false);
        const st2 = store.plotStreamStats!;
        snapshots.push({ phase: st2.phase, chars: st2.chars, reasoningChars: st2.reasoningChars });
        cb.onComplete({
          fullText: raw,
          toolCalls: [],
          reasoning,
          tokensUsed: 0,
          cacheHit: false,
          cacheHitTokens: 0,
          cacheMissTokens: 0,
          completionTokens: 0,
          duration: 0,
        });
      },
    });
    const ok = await store.generatePlotOutline();
    expect(ok).toBe(true);
    expect(snapshots[0]).toEqual({ phase: 'thinking', chars: 0, reasoningChars: 600 });
    expect(snapshots[1].phase).toBe('streaming');
    expect(snapshots[1].chars).toBe(raw.length);
    expect(snapshots[1].reasoningChars).toBe(600);
  });

  it('预计总字数含上一轮思维链（与实时统计同口径，不再只算正文）', async () => {
    const store = setupPlotStore();
    const raw = outlineJson(8);
    const reasoning = '思'.repeat(700);
    chatMock.mockResolvedValueOnce(okResult(raw, reasoning));
    expect(await store.generatePlotOutline()).toBe(true);

    let estimatedTotalAtStart = 0;
    chatMock.mockResolvedValueOnce({
      __stream: async (cb: any) => {
        estimatedTotalAtStart = store.plotStreamStats!.estimatedTotal;
        cb.onComplete({
          fullText: raw,
          toolCalls: [],
          reasoning: '',
          tokensUsed: 0,
          cacheHit: false,
          cacheHitTokens: 0,
          cacheMissTokens: 0,
          completionTokens: 0,
          duration: 0,
        });
      },
    });
    expect(await store.generatePlotOutline()).toBe(true);
    expect(estimatedTotalAtStart).toBe(raw.length + reasoning.length);
  });

  it('输出解析失败时应设置错误状态', async () => {
    chatMock.mockResolvedValueOnce(okResult('这不是 JSON'));
    const store = setupPlotStore();
    const ok = await store.generatePlotOutline();
    expect(ok).toBe(false);
    expect(store.plotGenerationError).toContain('解析失败');
  });

  it('🆕 finish_reason=length 截断 → 报截断错误而非笼统解析失败', async () => {
    // 半截 XML（无 </outline> 闭合）+ 模型报截断
    chatMock.mockResolvedValueOnce({
      agentId: 'plot_outline',
      output: null,
      rawResponse: '<outline><title>半截大纲<title>...',
      tokensUsed: 300,
      completionTokens: 16384,
      cacheHit: false,
      duration: 0,
      finishReason: 'length',
    });
    const store = setupPlotStore();
    const ok = await store.generatePlotOutline();
    expect(ok).toBe(false);
    expect(store.plotGenerationError).toContain('截断');
    // 失败轮也要留档（导出 AI 调试数据按钮可用）
    expect(store.lastPlotGenerationMeta?.rawResponse).toContain('半截大纲');
  });

  it('🆕 无闭合标签但 finish_reason 非 length → 也判截断（输出未完整）', async () => {
    chatMock.mockResolvedValueOnce({
      agentId: 'plot_outline',
      output: null,
      rawResponse: '<outline><title>只有开头',
      tokensUsed: 100,
      cacheHit: false,
      duration: 0,
      finishReason: 'stop',
    });
    const store = setupPlotStore();
    const ok = await store.generatePlotOutline();
    expect(ok).toBe(false);
    expect(store.plotGenerationError).toContain('截断');
  });

  it('未配置 API 端点时应报错不调用', async () => {
    setActivePinia(createPinia());
    const store = useCreateStore();
    store.plotMode = 'main';
    const ok = await store.generatePlotOutline();
    expect(ok).toBe(false);
    expect(chatMock).not.toHaveBeenCalled();
    expect(store.plotGenerationError).toContain('未配置');
  });

  it('雷点应注入 system prompt（通过模板 PLOT_EVENTS 占位符）', async () => {
    chatMock.mockResolvedValueOnce(okResult(outlineJson(8)));
    const store = setupPlotStore();
    store.plotTabooContent = '禁止出现背叛剧情';
    await store.generatePlotOutline();
    const call = chatMock.mock.calls[0][0];
    // 模板系统将系统提示词 + 解析后的占位符放入 messages[0]（system role）
    const sysMsg = call.messages[0].content as string;
    expect(sysMsg).toContain('禁止出现背叛剧情');
    expect(sysMsg).toContain('雷点');
  });
});

describe('reviseOutline 重 roll 与 outlineHistory', () => {
  beforeEach(() => {
    chatMock.mockReset();
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false })) as any);
  });

  it('无大纲时 reviseOutline 应拒绝', async () => {
    const store = setupPlotStore();
    const ok = await store.reviseOutline('改一下');
    expect(ok).toBe(false);
    expect(chatMock).not.toHaveBeenCalled();
  });

  it('reviseOutline 应带上一版 JSON + 修改要求，成功后旧版入栈', async () => {
    chatMock
      .mockResolvedValueOnce(okResult(outlineJson(8, '初版')))
      .mockResolvedValueOnce(okResult(outlineJson(8, '修改版')));
    const store = setupPlotStore();
    await store.generatePlotOutline();
    const ok = await store.reviseOutline('结局不要大团圆');
    expect(ok).toBe(true);
    const call = chatMock.mock.calls[1][0];
    const userMsg = call.messages[call.messages.length - 1].content as string;
    expect(userMsg).toContain('初版');
    expect(userMsg).toContain('结局不要大团圆');
    expect(userMsg).toContain('上一版大纲');
    expect(store.plotOutline?.title).toBe('修改版');
    expect(store.outlineHistory).toHaveLength(1);
    expect(store.outlineHistory[0].title).toBe('初版');
  });

  it('rollbackOutline 应恢复最近一版', async () => {
    chatMock
      .mockResolvedValueOnce(okResult(outlineJson(8, '初版')))
      .mockResolvedValueOnce(okResult(outlineJson(8, '修改版')));
    const store = setupPlotStore();
    await store.generatePlotOutline();
    await store.reviseOutline('改');
    const ok = store.rollbackOutline();
    expect(ok).toBe(true);
    expect(store.plotOutline?.title).toBe('初版');
    expect(store.outlineHistory).toHaveLength(0);
  });

  it('空历史时 rollbackOutline 返回 false', () => {
    const store = setupPlotStore();
    expect(store.rollbackOutline()).toBe(false);
  });

  it('普通重新生成也应把旧版推入历史', async () => {
    chatMock
      .mockResolvedValueOnce(okResult(outlineJson(8, 'v1')))
      .mockResolvedValueOnce(okResult(outlineJson(8, 'v2')));
    const store = setupPlotStore();
    await store.generatePlotOutline();
    await store.generatePlotOutline();
    expect(store.plotOutline?.title).toBe('v2');
    expect(store.outlineHistory).toHaveLength(1);
    expect(store.outlineHistory[0].title).toBe('v1');
  });

  it('历史最多保留 5 版（超出丢最旧）', async () => {
    for (let i = 1; i <= 7; i++) {
      chatMock.mockResolvedValueOnce(okResult(outlineJson(8, `v${i}`)));
    }
    const store = setupPlotStore();
    for (let i = 1; i <= 7; i++) {
      await store.generatePlotOutline();
    }
    expect(store.plotOutline?.title).toBe('v7');
    expect(store.outlineHistory).toHaveLength(5);
    expect(store.outlineHistory[0].title).toBe('v2');
    expect(store.outlineHistory[4].title).toBe('v6');
  });
});

// ===== startJourney 落库（plotSettings metadata + 大纲 + 事件树） =====

describe('startJourney 剧情落库', () => {
  it('concurrent submissions create one complete journey', async () => {
    const store = setupPlotStore();
    const [first, second] = await Promise.all([store.startJourney(), store.startJourney()]);
    const { getSaves, getCharacters } = await import('@engine/persistence/database');
    expect(first).toBe(second);
    expect(await getSaves()).toHaveLength(1);
    expect(await getCharacters(first)).toHaveLength(1);
  });

  it('a profile write failure rolls back the whole journey and permits retry', async () => {
    const store = setupPlotStore();
    const { getDatabase, getSaves } = await import('@engine/persistence/database');
    const db = getDatabase();
    const failure = vi
      .spyOn(db.saveProfiles, 'put')
      .mockRejectedValueOnce(new Error('disk failure'));
    try {
      await expect(store.startJourney()).rejects.toThrow('disk failure');
      expect(await getSaves()).toHaveLength(0);
      expect(await db.characters.count()).toBe(0);
      await expect(store.startJourney()).resolves.toEqual(expect.any(String));
      expect(await getSaves()).toHaveLength(1);
    } finally {
      failure.mockRestore();
    }
  });

  beforeEach(async () => {
    chatMock.mockReset();
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false })) as any);
    const { clearAllData, initializeDatabase } = await import('@engine/persistence/database');
    try {
      await clearAllData();
    } catch {
      /* db may not exist */
    }
    await initializeDatabase();
  });

  it('plotSettings（含雷点）应写入 SaveSlot.metadata', async () => {
    const store = setupPlotStore();
    store.plotTabooContent = '禁止团灭';
    const saveId = await store.startJourney();
    const { getSave } = await import('@engine/persistence/database');
    const save = await getSave(saveId);
    const ps = (save?.metadata as any)?.plotSettings;
    expect(ps).toBeDefined();
    expect(ps.mode).toBe('main');
    expect(ps.tabooContent).toBe('禁止团灭');
    expect(ps.main?.durationYears).toBe(store.plotDurationYears);
  });

  it('main 模式且有大纲: 落库 confirmed 大纲 + hidden 事件树', async () => {
    chatMock.mockResolvedValueOnce(okResult(outlineJson(8)));
    const store = setupPlotStore();
    await store.generatePlotOutline();
    const saveId = await store.startJourney();

    const { getLatestPlotOutline, getPlotEvents } = await import('@engine/persistence/database');
    const outline = await getLatestPlotOutline(saveId);
    expect(outline).toBeDefined();
    expect(outline!.confirmed).toBe(true);
    expect(outline!.saveId).toBe(saveId);
    expect(outline!.title).toBe('血色纹章');

    const events = await getPlotEvents(saveId);
    // 1 章节(depth 0) + 2 keyEvents(depth 1)
    expect(events).toHaveLength(3);
    expect(events.every((e) => e.visibility === 'hidden')).toBe(true);
    const chapter = events.find((e) => e.depth === 0)!;
    expect(chapter.title).toBe('第一章 序幕');
    expect(chapter.childrenIds).toHaveLength(2);
    const keyEvents = events.filter((e) => e.depth === 1);
    expect(keyEvents.every((e) => e.parentId === chapter.id)).toBe(true);
  });

  it('历史版本不落库（只存最终确认版）', async () => {
    chatMock
      .mockResolvedValueOnce(okResult(outlineJson(8, 'v1')))
      .mockResolvedValueOnce(okResult(outlineJson(8, 'v2')));
    const store = setupPlotStore();
    await store.generatePlotOutline();
    await store.generatePlotOutline();
    const saveId = await store.startJourney();
    const { getPlotOutlines } = await import('@engine/persistence/database');
    const all = await getPlotOutlines(saveId);
    expect(all).toHaveLength(1);
    expect(all[0].title).toBe('v2');
  });

  it('off 模式无大纲: 不落库大纲与事件', async () => {
    setActivePinia(createPinia());
    const store = useCreateStore();
    store.generationMode = 'direct';
    store.name = '测试';
    allocateBasePoints(store);
    fillRequiredChoices(store);
    const saveId = await store.startJourney();
    const { getLatestPlotOutline, getPlotEvents } = await import('@engine/persistence/database');
    expect(await getLatestPlotOutline(saveId)).toBeUndefined();
    expect(await getPlotEvents(saveId)).toHaveLength(0);
  });

  it('开局兑换的命运点应写入存档级 SaveProfile.fp（修 FP 丢失 bug）', async () => {
    setActivePinia(createPinia());
    const store = useCreateStore();
    store.generationMode = 'direct';
    store.name = '测试';
    store.experienceMode = 'easy';
    store.destinyPoints = 100;
    allocateBasePoints(store);
    fillRequiredChoices(store);
    const saveId = await store.startJourney();
    const { getSaveProfile } = await import('@engine/persistence/database');
    const profile = await getSaveProfile(saveId);
    expect(profile).toBeDefined();
    expect(profile!.experienceMode).toBe('easy');
    expect(profile!.fp).toBe(100);
    expect(profile!.fpHistory).toHaveLength(1);
    expect(profile!.fpHistory[0].amount).toBe(100);
    expect(profile!.fpHistory[0].reason).toContain('开局');
  });

  it('📌 2026-11-20：开局装备落库并打 startLoadoutPersisted 标记，开场提示词取改写稿原文', async () => {
    setActivePinia(createPinia());
    const store = useCreateStore();
    store.generationMode = 'direct';
    store.name = '测试';
    allocateBasePoints(store);
    fillRequiredChoices(store);
    const sword = FIXTURE_EQUIPMENT_POOL[0];
    store.addEquipment(sword);
    store.setOpeningPromptText('  玩家自写的开场\n');
    const saveId = await store.startJourney();
    const { getSave, getCharacters } = await import('@engine/persistence/database');
    const save = await getSave(saveId);
    expect(save?.metadata.startLoadoutPersisted).toBe(true);
    expect(save?.metadata.openingPrompt).toBe('  玩家自写的开场\n');
    expect(save?.metadata.openingPromptConsumed).toBe(false);
    const [player] = await getCharacters(saveId);
    expect(player.inventory).toHaveLength(1);
    expect(player.inventory[0]).toMatchObject({ name: sword.name, type: '装备', quantity: 1 });
    expect(player.inventory[0].equippedSlot).toBeTruthy();
  });

  it('未改写开场提示词时落库默认精简提示词', async () => {
    setActivePinia(createPinia());
    const store = useCreateStore();
    store.generationMode = 'direct_cached';
    store.name = '测试';
    allocateBasePoints(store);
    fillRequiredChoices(store);
    const expected = store.buildOpeningPrompt();
    const saveId = await store.startJourney();
    const { getSave } = await import('@engine/persistence/database');
    expect((await getSave(saveId))?.metadata.openingPrompt).toBe(expected);
  });

  it('未兑换命运点时仍应创建 SaveProfile 并保存所选经验档位', async () => {
    setActivePinia(createPinia());
    const store = useCreateStore();
    store.generationMode = 'direct';
    store.name = '测试';
    store.experienceMode = 'easy';
    // destinyPoints 默认 0
    allocateBasePoints(store);
    fillRequiredChoices(store);
    const saveId = await store.startJourney();
    const { getSaveProfile } = await import('@engine/persistence/database');
    const profile = await getSaveProfile(saveId);
    expect(profile).toBeDefined();
    expect(profile!.experienceMode).toBe('easy');
    expect(profile!.fp).toBe(0);
    expect(profile!.fpHistory).toHaveLength(0);
  });
});

// ===== localStorage 草稿（C-12：整份向导草稿持久化） =====

describe('localStorage 整份草稿 save/restore/clear', () => {
  const LEGACY_KEY = 'plotOutlineDraft_v1';

  const OUTLINE = {
    id: 'test-id',
    saveId: '',
    mode: 'main' as const,
    title: '血色纹章',
    summary: '一句话摘要',
    content: '完整叙事大纲',
    chapters: [{ title: '第一章 序幕', summary: '章节摘要', status: 'pending' as const }],
    selfCritique: '评分: 8',
    confirmed: false,
    version: 1,
    timeRange: { start: '占位纪元001年01月01日', end: '占位纪元005年12月30日' },
    createdAt: 1,
    updatedAt: 1,
  };
  const CHAPTERS = [
    {
      title: '第一章 序幕',
      summary: '章节摘要',
      keyEvents: [{ title: '初入王都', description: '主角抵达王都', triggerHint: '进入王都' }],
    },
  ];

  function readDraft(): any {
    const raw = localStorage.getItem(WIZARD_DRAFT_KEY);
    return raw ? JSON.parse(raw) : null;
  }

  /** 构造一份已填写的草稿并立即落盘，返回落盘内容 */
  function seedFilledDraft() {
    const store = makeStore();
    store.selectDifficulty('normal');
    store.name = '艾琳';
    store.race = '占位羽族';
    store.level = 3;
    store.basePoints = { 力量: 6, 敏捷: 6, 体质: 6, 智力: 4, 精神: 3 };
    store.attributePoints = { 力量: 1, 敏捷: 1, 体质: 0, 智力: 0, 精神: 0 };
    store.money = 300;
    store.addEquipment(FIXTURE_EQUIPMENT_POOL[0]);
    store.selectBackground(FIXTURE_BACKGROUNDS[0]);
    store.plotMode = 'main';
    store.currentStep = 4;
    store.autoSaveDraft();
    return { store, draft: readDraft() };
  }

  afterEach(() => {
    vi.useRealTimers();
  });

  it('停在立绘步骤时刷新可继续，不会误跳到确认提交', () => {
    const store = makeStore();
    store.name = '旅人';
    store.currentStep = 10;
    store.autoSaveDraft();
    const restored = makeStore();
    expect(restored.currentStep).toBe(10);
    restored.nextStep();
    expect(restored.currentStep).toBe(2);
  });

  it('停在剧情规划的旧草稿回到背景步骤，保留已填资料', () => {
    const { store } = seedFilledDraft();
    store.currentStep = 6;
    store.autoSaveDraft();
    const restored = makeStore();
    expect(restored.currentStep).toBe(5);
    expect(restored.name).toBe('艾琳');
    expect(restored.plotMode).toBe('main');
  });

  it('★ 全部填写项与当前步骤落盘，刷新（新 store）后原样恢复', () => {
    const { draft } = seedFilledDraft();
    expect(draft.version).toBe(1);
    expect(typeof draft.draftId).toBe('string');

    const store2 = makeStore();
    expect(store2.name).toBe('艾琳');
    expect(store2.difficulty?.id).toBe('normal');
    expect(store2.race).toBe('占位羽族');
    expect(store2.level).toBe(3);
    expect(store2.attributePoints['力量']).toBe(1); // level 的 watch 没把它清掉
    expect(store2.usedBP).toBe(25);
    expect(store2.money).toBe(300);
    expect(store2.selectedEquipments.map((e) => e.id)).toEqual([FIXTURE_EQUIPMENT_POOL[0].id]);
    expect(store2.selectedBackground?.id).toBe(FIXTURE_BACKGROUNDS[0].id);
    expect(store2.plotMode).toBe('main');
    expect(store2.currentStep).toBe(4);
    expect(store2.draftId).toBe(draft.draftId);
  });

  it.each([
    ['agent', ''],
    ['direct', 'direct'],
    ['direct_cached', 'direct_cached'],
  ])('恢复 %s 向导只校验模式，保留角色、开场、大纲和步骤', (mode, expected) => {
    const { draft } = seedFilledDraft();
    draft.generationMode = mode;
    draft.openingPromptDraft = '保留开场';
    draft.outline = {
      draftId: draft.draftId,
      outline: OUTLINE,
      chapters: CHAPTERS,
      outlineHistory: [],
      chaptersHistory: [],
    };
    localStorage.setItem(WIZARD_DRAFT_KEY, JSON.stringify(draft));
    setActivePinia(createPinia());
    const restored = useCreateStore();
    expect(restored.generationMode).toBe(expected);
    expect(restored.name).toBe('艾琳');
    expect(restored.draftId).toBe(draft.draftId);
    expect(restored.openingPromptText).toBe('保留开场');
    expect(restored.plotOutline?.title).toBe(OUTLINE.title);
    expect(restored.currentStep).toBe(4);
  });

  it('改动经去抖后才落盘，连续输入只写最后一次', async () => {
    vi.useFakeTimers();
    const store = makeStore();
    store.name = '甲';
    await nextTick();
    expect(readDraft()).toBeNull();
    store.name = '乙';
    await nextTick();
    vi.advanceTimersByTime(399);
    expect(readDraft()).toBeNull();
    vi.advanceTimersByTime(1);
    expect(readDraft().character.name).toBe('乙');
  });

  it('仅填写人设也能保存草稿，刷新后保留原始换行', () => {
    const store = makeStore();
    store.persona = '  边境的旅人\n\n怕水。';
    store.autoSaveDraft();
    expect(readDraft().character.persona).toBe(store.persona);
    expect(makeStore().persona).toBe(store.persona);
  });

  it('新档及恢复草稿只复制本机保存的自定义提示词，临时修改和两套预设互不影响', () => {
    const store = makeStore();
    const settings = useSettingsStore();
    const saved = { prompt: '手绘\n蓝发', negative: '多余文字' };
    settings.settings.portraitCustomPrompt = { ...saved };
    expect(settings.saveNow()).toBe(true);
    store.resetAll();
    expect(store.portrait.slot).toBe('legacy-custom');
    expect(store.portrait.prompts[store.portrait.slot]).toMatchObject(saved);
    store.portrait.prompts[store.portrait.slot].prompt = '临时修改';
    store.portrait.prompts.first.prompt = '临时预设';
    store.name = '主角';
    store.autoSaveDraft();
    expect(JSON.stringify(readDraft())).not.toMatch(/手绘|多余文字|临时修改|临时预设/);
    const restored = makeStore();
    expect(restored.portrait.slot).toBe('legacy-custom');
    expect(restored.portrait.prompts[restored.portrait.slot]).toMatchObject(saved);
    expect(restored.portrait.prompts.first.prompt).toBe('');
    expect(restored.portrait.prompts.second.prompt).toBe('');
    useSettingsStore().settings.portraitCustomPrompt = undefined;
    restored.resetAll();
    expect(restored.portrait.slot).toBe('first');
    expect(restored.portrait.prompts.custom.prompt).toBe('');
  });

  it('同名角色按模板引用独立提示词，完整载入和仅主角均优先于默认，删除后回退', () => {
    const store = makeStore();
    const settings = useSettingsStore();
    settings.settings.portraitPromptLibrary = {
      defaultId: 'a',
      items: [
        { id: 'a', name: '甲', prompt: '水彩画', negative: '' },
        { id: 'b', name: '乙', prompt: '素描画', negative: '文字' },
      ],
    };
    store.resetAll();
    store.name = '同名主角';
    const presetA = {
      ...store.getCurrentPresetData(),
      id: 'p1',
      name: '模板甲',
      createdAt: 1,
      updatedAt: 1,
    };
    store.portrait.slot = 'b';
    store.portrait.prompts.b.prompt = '临时画法';
    const presetB = {
      ...store.getCurrentPresetData(),
      id: 'p2',
      name: '模板乙',
      createdAt: 1,
      updatedAt: 1,
    };
    expect(presetB.portraitPromptId).toBe('b');
    expect(JSON.stringify(presetB)).not.toMatch(/素描画|临时画法/);
    settings.settings.portraitPromptLibrary.items[1].name = '乙改名';
    store.applyPresetData(presetB);
    expect(store.portrait.slot).toBe('b');
    expect(store.portrait.prompts.b).toMatchObject({ label: '乙改名', prompt: '素描画' });
    store.applyPresetData(presetA);
    expect(store.portrait.slot).toBe('a');
    store.applyPresetData(presetB, 'persona');
    expect(store.portrait.slot).toBe('b');
    store.autoSaveDraft();
    expect(readDraft().portraitPromptId).toBe('b');
    expect(JSON.stringify(readDraft())).not.toContain('素描画');
    settings.settings.portraitPromptLibrary.items.pop();
    store.applyPresetData(presetB);
    expect(store.portrait.slot).toBe('a');
  });

  it('只恢复主角立绘的独立素材键，绝不写入密钥、提示词或临时图片', () => {
    const store = makeStore();
    const key = '主角-' + crypto.randomUUID();
    store.portrait.key = key;
    store.portrait.token = 'private-novelai';
    store.portrait.openai.apiKey = 'private-generation';
    store.portrait.editor.apiKey = 'private-editor';
    store.portrait.prompts.custom.prompt = 'private-prompt';
    store.portrait.candidate = new Blob(['test']);
    store.autoSaveDraft();
    const draft = readDraft();
    expect(JSON.stringify(draft)).not.toMatch(/private-|candidate/);
    expect(makeStore().portrait.key).toBe(key);
    draft.playerPortraitKey = '同名路人';
    localStorage.setItem(WIZARD_DRAFT_KEY, JSON.stringify(draft));
    expect(makeStore().portrait.key).toBeUndefined();
  });

  it('没有任何填写内容时不留空草稿', () => {
    const store = makeStore();
    store.generationMode = '';
    store.autoSaveDraft();
    expect(readDraft()).toBeNull();
  });

  it('大纲与草稿同存同取：恢复时大纲随所属草稿回来', () => {
    const store = makeStore();
    store.name = '艾琳';
    store.plotMode = 'main';
    store.plotOutline = OUTLINE as any;
    store.plotOutlineChapters = CHAPTERS as any;
    store.autoSaveDraft();
    expect(readDraft().outline.draftId).toBe(store.draftId);

    const store2 = makeStore();
    expect(store2.plotOutline?.title).toBe('血色纹章');
    expect(store2.plotOutlineChapters).toHaveLength(1);
  });

  it('★ 大纲所属草稿 id 对不上 → 丢弃大纲，其余照常恢复', () => {
    const { draft } = seedFilledDraft();
    draft.outline = {
      draftId: 'someone-else',
      outline: OUTLINE,
      chapters: CHAPTERS,
      outlineHistory: [],
      chaptersHistory: [],
    };
    localStorage.setItem(WIZARD_DRAFT_KEY, JSON.stringify(draft));
    const store = makeStore();
    expect(store.name).toBe('艾琳');
    expect(store.plotOutline).toBeNull();
  });

  it('★ 旧版「只存大纲」的键在构造时被丢弃，不会挂到新角色上', () => {
    localStorage.setItem(
      LEGACY_KEY,
      JSON.stringify({ outline: OUTLINE, chapters: CHAPTERS, savedAt: Date.now() }),
    );
    const store = makeStore();
    expect(store.plotOutline).toBeNull();
    expect(localStorage.getItem(LEGACY_KEY)).toBeNull();
  });

  it('损坏 JSON → 丢弃并从干净状态开始', () => {
    localStorage.setItem(WIZARD_DRAFT_KEY, 'not valid json{{{');
    const store = makeStore();
    expect(store.name).toBe('');
    expect(store.currentStep).toBe(0);
    expect(localStorage.getItem(WIZARD_DRAFT_KEY)).toBeNull();
  });

  it('版本不符 → 丢弃并从干净状态开始', () => {
    const { draft } = seedFilledDraft();
    localStorage.setItem(WIZARD_DRAFT_KEY, JSON.stringify({ ...draft, version: 999 }));
    const store = makeStore();
    expect(store.name).toBe('');
    expect(localStorage.getItem(WIZARD_DRAFT_KEY)).toBeNull();
  });

  it('字段类型不对时落回默认值，不抛', () => {
    const { draft } = seedFilledDraft();
    draft.character.level = 'abc';
    draft.character.basePoints = { 力量: 999 };
    draft.equipments = [{ nope: true }, FIXTURE_EQUIPMENT_POOL[1]];
    draft.difficultyId = '不存在的难度';
    draft.currentStep = 42;
    localStorage.setItem(WIZARD_DRAFT_KEY, JSON.stringify(draft));
    const store = makeStore();
    expect(store.level).toBe(1);
    expect(store.basePoints['力量']).toBe(6); // 夹到单项上限
    expect(store.selectedEquipments.map((e) => e.id)).toEqual([FIXTURE_EQUIPMENT_POOL[1].id]);
    expect(store.difficulty).toBeNull();
    expect(store.currentStep).toBe(7);
  });

  it('目录里已不存在的背景被丢弃', () => {
    const { draft } = seedFilledDraft();
    draft.background = { id: 'bg_已删除', name: '旧背景', description: '', fullText: '旧' };
    localStorage.setItem(WIZARD_DRAFT_KEY, JSON.stringify(draft));
    const store = makeStore();
    expect(store.selectedBackground).toBeNull();
  });

  it('目录物品加载后，草稿里已不存在的目录物品被丢弃（自定义物品保留）', async () => {
    const { draft } = seedFilledDraft();
    const mk = (id: string) => ({ ...FIXTURE_EQUIPMENT_POOL[0], id });
    draft.equipments = [mk('e_剑类_铁剑'), mk('e_剑类_旧剑'), mk('custom_equipment_ab12')];
    localStorage.setItem(WIZARD_DRAFT_KEY, JSON.stringify(draft));
    // 先把目录置空验证「目录未到时不误判丢弃」
    setContentRegistry({
      catalog: { ...FIXTURE_CATALOG, equipmentPool: [], itemPool: [], skillPool: [] },
      locations: undefined,
      bloodlines: undefined,
      namePools: undefined,
      markers: undefined,
      branding: { era: FIXTURE_ERA },
      imageDialects: undefined,
      randomEvents: undefined,
      remoteAssets: undefined,
      mapPack: undefined,
    });
    setActivePinia(createPinia());
    const store = useCreateStore();
    expect(store.selectedEquipments).toHaveLength(3); // 目录未到时不判
    setContentRegistry({
      catalog: {
        ...FIXTURE_CATALOG,
        equipmentPool: [{ ...FIXTURE_EQUIPMENT_POOL[0], id: 'e_剑类_铁剑', name: '铁剑' }],
      },
      locations: undefined,
      bloodlines: undefined,
      namePools: undefined,
      markers: undefined,
      branding: { era: FIXTURE_ERA },
      imageDialects: undefined,
      randomEvents: undefined,
      remoteAssets: undefined,
      mapPack: undefined,
    });
    await store.initContent(true);
    expect(store.selectedEquipments.map((e) => e.id)).toEqual([
      'e_剑类_铁剑',
      'custom_equipment_ab12',
    ]);
  });

  it('clearDraft 清除草稿键', () => {
    const { store } = seedFilledDraft();
    store.clearDraft();
    expect(readDraft()).toBeNull();
  });

  it('resetAll 清除草稿并换一个新的草稿 id', () => {
    const { store, draft } = seedFilledDraft();
    store.resetAll();
    expect(readDraft()).toBeNull();
    expect(store.draftId).not.toBe(draft.draftId);
  });

  it('清除大纲只清大纲，角色草稿保留', () => {
    const { store } = seedFilledDraft();
    store.plotOutline = OUTLINE as any;
    store.plotOutlineChapters = CHAPTERS as any;
    store.clearOutline();
    store.autoSaveDraft();
    expect(readDraft().character.name).toBe('艾琳');
    expect(readDraft().outline).toBeNull();
  });

  it('autoSaveDraft 只保留最近 5 版大纲历史', () => {
    const store = makeStore();
    store.name = '艾琳';
    store.plotOutline = OUTLINE as any;
    store.plotOutlineChapters = CHAPTERS as any;
    store.outlineHistory = [1, 2, 3, 4, 5, 6].map((n) => ({
      ...OUTLINE,
      title: `旧版${n}`,
    })) as any;
    store.autoSaveDraft();
    const saved = readDraft().outline.outlineHistory;
    expect(saved).toHaveLength(5);
    expect(saved[0].title).toBe('旧版2');
  });
});

// ===== 世界书启用轴（P1-5: 命定核心单选 / 角色多选 / 工坊项目多选，三轴互不干扰） =====

describe('buildEnabledWorldBookEntries 三条启用轴', () => {
  let store: ReturnType<typeof useCreateStore>;

  /** 直接铺 workshopOptions —— 不碰 Dexie，测的是展开语义本身 */
  function seedWorkshop() {
    store.workshopOptions = [
      {
        projectId: 'p1',
        name: '维拉',
        description: '一个角色包',
        authorName: '作者A',
        version: '1.2.0',
        tags: ['角色'],
        entryUids: [...FIXTURE_WORKSHOP_UIDS],
      },
      {
        projectId: 'p2',
        name: '空项目',
        description: '只带正则',
        authorName: '作者B',
        version: '0.1',
        tags: [],
        entryUids: [],
      },
    ];
  }

  beforeEach(() => {
    store = makeStore();
    seedWorkshop();
  });

  /** 一个标了「系统」的工坊项目 —— 它是命定核心候选，不是附加内容 */
  function seedWorkshopSystem() {
    store.workshopOptions = [
      ...store.workshopOptions,
      {
        projectId: 'sys1',
        name: '异界律令',
        description: '一个工坊命定核心',
        authorName: '作者C',
        version: '2.0',
        tags: ['系统'],
        entryUids: [...FIXTURE_WORKSHOP_SYSTEM_UIDS],
      },
    ];
  }

  it('★ 工坊「系统」项目进核心单选名单，不进附加多选名单', () => {
    seedWorkshopSystem();
    expect(store.workshopSystemOptions.map((o) => o.projectId)).toEqual(['sys1']);
    // 否则它会在同一屏出现两次，且勾哪个都过不了必选闸门
    expect(store.workshopExtraOptions.map((o) => o.projectId)).toEqual(['p1', 'p2']);
  });

  it('★ 选工坊命定核心即可通过本步 —— 这正是此前卡死用户的地方', () => {
    seedWorkshopSystem();
    expect(store.stepValid[2]).toBe(false);
    store.selectWorkshopCore('sys1');
    expect(store.stepValid[2]).toBe(true);
  });

  it('★ 内置核心与工坊核心互斥 —— 命定核心只有一枚', () => {
    seedWorkshopSystem();
    store.selectSystemCoreEntry(FIXTURE_CORE_UID);
    store.selectWorkshopCore('sys1');
    expect(store.selectedSystemCoreEntryUid).toBeNull();

    store.selectSystemCoreEntry(FIXTURE_CORE_UID);
    expect(store.selectedWorkshopCoreProjectId).toBeNull();
    expect(store.stepValid[2]).toBe(true);
  });

  it('工坊核心直接展开为完整 UID，与附加项目同一套存储', () => {
    seedWorkshopSystem();
    store.selectWorkshopCore('sys1');
    const ids = store.buildEnabledWorldBookEntries();
    expect(ids).toEqual(FIXTURE_WORKSHOP_SYSTEM_UIDS);
    // 没选内置核心时不该冒出 fated:system_core/ 条目。
    expect(ids.some((i) => i.startsWith('fated:system_core/'))).toBe(false);
  });

  it('工坊核心与附加项目可以并存，互不覆盖', () => {
    seedWorkshopSystem();
    store.selectWorkshopCore('sys1');
    store.toggleWorkshopProject('p1');
    const ids = store.buildEnabledWorldBookEntries();
    for (const uid of [...FIXTURE_WORKSHOP_SYSTEM_UIDS, ...FIXTURE_WORKSHOP_UIDS]) {
      expect(ids).toContain(uid);
    }
  });

  it('取消工坊核心后闸门重新关上', () => {
    seedWorkshopSystem();
    store.selectWorkshopCore('sys1');
    store.selectWorkshopCore(null);
    expect(store.stepValid[2]).toBe(false);
    expect(store.buildEnabledWorldBookEntries()).toEqual([]);
  });

  it('勾一个项目 → 输出该项目全部条目的完整 UID', () => {
    store.toggleWorkshopProject('p1');
    expect(store.buildEnabledWorldBookEntries()).toEqual(FIXTURE_WORKSHOP_UIDS);
  });

  it('取消 → 该项目的串全部移除', () => {
    store.toggleWorkshopProject('p1');
    store.toggleWorkshopProject('p1');
    expect(store.buildEnabledWorldBookEntries()).toEqual([]);
  });

  it('★ 与 system_core / character 两轴互不干扰', async () => {
    store.selectSystemCoreEntry(FIXTURE_CORE_UID);
    await store.toggleCharacterEntry(FIXTURE_CHARACTER_UID);
    store.toggleWorkshopProject('p1');
    const ids = store.buildEnabledWorldBookEntries();
    expect(ids).toContain(FIXTURE_CORE_UID);
    expect(ids).toContain(FIXTURE_CHARACTER_UID);
    expect(ids.filter((i) => i.startsWith('workshop.p1:creative_workshop/'))).toHaveLength(3);

    // 取消工坊后另两轴原样还在
    store.toggleWorkshopProject('p1');
    expect(store.buildEnabledWorldBookEntries()).toEqual([FIXTURE_CORE_UID, FIXTURE_CHARACTER_UID]);
  });

  it('未安装的项目不在列表里，也就勾不上（勾不存在的 id 不产出任何串）', () => {
    store.toggleWorkshopProject('不存在的项目');
    expect(store.buildEnabledWorldBookEntries()).toEqual([]);
  });

  it('已装但无条目的项目：勾选不炸，只是产不出串', () => {
    expect(() => store.toggleWorkshopProject('p2')).not.toThrow();
    expect(store.buildEnabledWorldBookEntries()).toEqual([]);
  });

  it('工坊轴是独立的一条 —— 不占用命定核心那个单选槽', () => {
    store.toggleWorkshopProject('p1');
    expect(store.selectedSystemCoreEntryUid).toBeNull();
  });

  it('resetAll 清空工坊勾选与选项', () => {
    store.toggleWorkshopProject('p1');
    store.resetAll();
    expect(store.enabledWorkshopProjectIds.size).toBe(0);
    expect(store.workshopOptions).toEqual([]);
  });
});

describe('save generation mode', () => {
  it.each(['direct', 'direct_cached'] as const)(
    'requires an explicit %s choice before creation and resets for the next save',
    async (mode) => {
      const store = makeStore();
      store.generationMode = '';
      store.name = '艾琳';
      fillRequiredChoices(store);
      allocateBasePoints(store);
      expect(store.stepValid[1]).toBe(false);
      await expect(store.startJourney()).rejects.toThrow('生成模式');
      store.generationMode = mode;
      const id = await store.startJourney();
      const { getSave } = await import('@engine/persistence/database');
      expect((await getSave(id))?.metadata.generationMode).toBe(mode);
      store.generationMode = 'agent';
      expect((await getSave(id))?.metadata.generationMode).toBe(mode);
      store.resetAll();
      expect(store.generationMode).toBe('');
    },
  );
});

// ===== UIL-11：最终持久化边界聚合必填校验 =====

describe('startJourney 必填项聚合校验（UIL-11）', () => {
  beforeEach(async () => {
    chatMock.mockReset();
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false })) as any);
    const { clearAllData, initializeDatabase } = await import('@engine/persistence/database');
    try {
      await clearAllData();
    } catch {
      /* db may not exist */
    }
    await initializeDatabase();
  });

  async function expectRejected(
    store: ReturnType<typeof useCreateStore>,
    message: string,
    step: number,
  ) {
    store.currentStep = 7;
    await expect(store.startJourney()).rejects.toThrow(message);
    expect(store.currentStep).toBe(step);
    const { getSaves } = await import('@engine/persistence/database');
    expect(await getSaves()).toHaveLength(0);
  }

  it('即使绕过准入页直接给 store 赋值也不能新建 Agent 档', async () => {
    const store = setupPlotStore();
    store.generationMode = 'agent';
    expect(store.stepValid[1]).toBe(false);
    await expectRejected(store, '生成模式', 1);
    expect(store.name).toBe('艾琳');
  });

  it('空姓名（仅空白）被拒绝并跳回基础信息', async () => {
    const store = setupPlotStore();
    store.name = '   ';
    await expectRejected(store, '角色名', 1);
  });

  it('未选命定核心被拒绝并跳回命定核心步骤', async () => {
    const store = setupPlotStore();
    store.selectSystemCoreEntry(null);
    await expectRejected(store, '命定核心', 2);
  });

  it('未选难度被拒绝并跳回难度步骤，消息列出全部缺项', async () => {
    const store = setupPlotStore();
    store.difficulty = null;
    store.name = '';
    await expectRejected(store, '创建前请先补全：难度、角色名', 0);
  });

  it('自定义起始地点为空被拒绝', async () => {
    const store = setupPlotStore();
    store.startLocation = '自定义';
    store.customStartLocation = '';
    await expectRejected(store, '起始地点', 1);
  });

  it('自定义起始地点落库为玩家输入的地点名', async () => {
    const store = setupPlotStore();
    store.startLocation = '自定义';
    store.customStartLocation = ' 雾港 ';
    expect(store.startLocationLabel).toBe('雾港');
    const saveId = await store.startJourney();
    const { getCharacters } = await import('@engine/persistence/database');
    const [player] = await getCharacters(saveId);
    expect(player.location).toBe('雾港');
  });
});

// ===== UIL-12：预设往返工坊核心/扩展，加载时清掉旧选择 =====

describe('预设与命定核心来源（UIL-12）', () => {
  it('预设往返保留工坊命定核心与工坊扩展勾选，但不携带生成模式', () => {
    const store = makeStore();
    store.generationMode = 'direct';
    store.selectWorkshopCore('sys1');
    store.toggleWorkshopProject('p1');
    const data = store.getCurrentPresetData();
    expect(data.workshopCoreProjectId).toBe('sys1');
    expect(data.enabledWorkshopProjectIds).toEqual(['p1']);
    // 生成模式是建档时在准备页显式选择的，不随角色预设保存
    expect('generationMode' in data).toBe(false);

    const store2 = makeStore();
    store2.generationMode = 'direct_cached';
    store2.applyPresetData({ id: 'p', name: 'p', createdAt: 1, updatedAt: 1, ...data });
    expect(store2.selectedWorkshopCoreProjectId).toBe('sys1');
    expect(store2.selectedSystemCoreEntryUid).toBeNull();
    expect([...store2.enabledWorkshopProjectIds]).toEqual(['p1']);
    expect(store2.generationMode).toBe('direct_cached');
  });

  it('加载核心为空的预设会清掉加载前的核心与工坊勾选', () => {
    const store = makeStore();
    const empty = store.getCurrentPresetData();
    store.selectSystemCoreEntry(FIXTURE_CORE_UID);
    store.toggleWorkshopProject('p1');
    store.applyPresetData({ id: 'p', name: 'p', createdAt: 1, updatedAt: 1, ...empty });
    expect(store.selectedSystemCoreEntryUid).toBeNull();
    expect(store.selectedWorkshopCoreProjectId).toBeNull();
    expect(store.enabledWorkshopProjectIds.size).toBe(0);

    store.selectWorkshopCore('sys1');
    store.applyPresetData({ id: 'p', name: 'p', createdAt: 1, updatedAt: 1, ...empty });
    expect(store.selectedWorkshopCoreProjectId).toBeNull();
  });

  it('旧预设缺少新字段仍可加载，且不改动已选生成模式', () => {
    const store = makeStore();
    const data = store.getCurrentPresetData() as any;
    delete data.workshopCoreProjectId;
    delete data.enabledWorkshopProjectIds;
    data.systemCoreEntryUid = FIXTURE_CORE_UID;
    const store2 = makeStore();
    store2.generationMode = 'direct_cached';
    store2.toggleWorkshopProject('p1');
    store2.selectWorkshopCore('sys1');
    store2.applyPresetData({ id: 'old', name: 'old', createdAt: 1, updatedAt: 1, ...data });
    // 旧预设没有工坊扩展字段 → 保留当前勾选；核心以预设为准（旧工坊核心被替换）
    expect([...store2.enabledWorkshopProjectIds]).toEqual(['p1']);
    expect(store2.selectedWorkshopCoreProjectId).toBeNull();
    expect(store2.selectedSystemCoreEntryUid).toBe(FIXTURE_CORE_UID);
    expect(store2.generationMode).toBe('direct_cached');
  });

  it('两种核心字段都缺的旧预设读作未选核心，清掉加载前的选择', () => {
    const store = makeStore();
    const data = store.getCurrentPresetData() as any;
    delete data.systemCoreEntryUid;
    delete data.workshopCoreProjectId;
    store.selectSystemCoreEntry(FIXTURE_CORE_UID);
    store.applyPresetData({ id: 'old', name: 'old', createdAt: 1, updatedAt: 1, ...data });
    expect(store.selectedSystemCoreEntryUid).toBeNull();
    expect(store.stepValid[2]).toBe(false);
  });

  it('剧情章节/事件数为 0（AI 自行判断）的预设加载后覆盖草稿里的旧数', () => {
    const store = makeStore();
    store.plotMode = 'main';
    store.plotChapterCount = 0;
    store.plotEventsPerChapter = 0;
    const data = store.getCurrentPresetData();
    expect(data.plotSettings?.main?.chapterCount).toBeUndefined();

    const store2 = makeStore();
    store2.plotChapterCount = 5;
    store2.plotEventsPerChapter = 4;
    store2.applyPresetData({ id: 'p', name: 'p', createdAt: 1, updatedAt: 1, ...data });
    expect(store2.plotChapterCount).toBe(0);
    expect(store2.plotEventsPerChapter).toBe(0);

    store.plotMode = 'side';
    const side = store.getCurrentPresetData();
    store2.plotChapterCount = 3;
    store2.applyPresetData({ id: 's', name: 's', createdAt: 1, updatedAt: 1, ...side });
    expect(store2.plotChapterCount).toBe(0);
  });

  it('生成模式未选时最终提交给出完整缺项清单', async () => {
    const store = makeStore();
    store.generationMode = '';
    store.currentStep = 7;
    await expect(store.startJourney()).rejects.toThrow('创建前请先补全：难度、生成模式、角色名');
    expect(store.currentStep).toBe(0);
  });

  it('destinyCoreName 取当前内置核心名，旧字段只作兜底；背景限定据此解锁', () => {
    const store = makeStore();
    expect(store.destinyCoreName).toBe('');
    store.systemCoreEntries = [{ uid: FIXTURE_CORE_UID, name: '星辰之约', content: '' } as any];
    store.selectSystemCoreEntry(FIXTURE_CORE_UID);
    expect(store.destinyCoreName).toBe('星辰之约');
    const bg = { id: 'b', name: 'b', description: '', fullText: '', requiredDestinyCore: '星辰' };
    expect(store.checkBackgroundConditions(bg as any).valid).toBe(true);
    store.selectSystemCoreEntry(null);
    store.selectDestinyCore('dc_placeholder');
    expect(store.destinyCoreName).toBe('占位核心');
  });
});

// ===== UIL-14：剧情关闭时不发起大纲请求 =====

describe('generatePlotOutline 剧情关闭（UIL-14）', () => {
  it('plotMode 为 off 时直接返回 false 且不发请求', async () => {
    chatMock.mockReset();
    const store = setupPlotStore();
    store.plotMode = 'off';
    expect(await store.generatePlotOutline()).toBe(false);
    expect(chatMock).not.toHaveBeenCalled();
    expect(store.isPlotGenerating).toBe(false);
  });
});

// ===== 命定核心名单加载态与失效 id（复审修复） =====

describe('命定核心名单加载态与失效选择', () => {
  beforeEach(async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false })) as any);
    const { clearAllData, initializeDatabase } = await import('@engine/persistence/database');
    try {
      await clearAllData();
    } catch {
      /* db may not exist */
    }
    await initializeDatabase();
  });

  function presetWith(store: ReturnType<typeof useCreateStore>, over: Record<string, unknown>) {
    return {
      id: 'p',
      name: 'p',
      createdAt: 1,
      updatedAt: 1,
      ...store.getCurrentPresetData(),
      ...over,
    };
  }

  it('只有 id 没有对应条目时不算选了核心', () => {
    const store = makeStore();
    store.systemCoreEntries = [];
    store.selectSystemCoreEntry('fated:system_core/gone');
    expect(store.stepValid[2]).toBe(false);
    store.selectWorkshopCore('uninstalled');
    expect(store.stepValid[2]).toBe(false);
  });

  it('名单已加载时，预设里解析不到的核心 id 立即清空；能解析的保留', () => {
    const store = makeStore();
    store.coreCatalogStatus = 'loaded';
    store.applyPresetData(presetWith(store, { systemCoreEntryUid: 'fated:system_core/gone' }));
    expect(store.selectedSystemCoreEntryUid).toBeNull();
    store.applyPresetData(
      presetWith(store, { systemCoreEntryUid: null, workshopCoreProjectId: 'gone' }),
    );
    expect(store.selectedWorkshopCoreProjectId).toBeNull();
    store.applyPresetData(presetWith(store, { systemCoreEntryUid: FIXTURE_CORE_UID }));
    expect(store.selectedSystemCoreEntryUid).toBe(FIXTURE_CORE_UID);
  });

  it('名单未加载时先保留预设 id，加载完成后再按实际名单裁决', async () => {
    const store = makeStore();
    store.systemCoreEntries = [];
    store.applyPresetData(presetWith(store, { systemCoreEntryUid: 'fated:system_core/gone' }));
    expect(store.selectedSystemCoreEntryUid).toBe('fated:system_core/gone');
    await store.loadWorldBookEntries();
    expect(store.coreCatalogStatus).toBe('loaded');
    expect(store.selectedSystemCoreEntryUid).toBeNull();
  });

  it('加载成功但内容未提供任何核心 → 豁免命定核心必选', async () => {
    const store = makeStore();
    store.systemCoreEntries = [];
    await store.loadWorldBookEntries();
    expect(store.coreCatalogStatus).toBe('loaded');
    expect(store.coreCandidateCount).toBe(0);
    expect(store.coreRequired).toBe(false);
    expect(store.stepValid[2]).toBe(true);
  });

  it('加载失败 → 状态为 failed，命定核心仍必选，可重试', async () => {
    const store = makeStore();
    const { useWorldBookStore } = await import('../../../src/ui/stores/worldbook-store');
    const wb = useWorldBookStore();
    const spy = vi.spyOn(wb, 'init').mockRejectedValueOnce(new Error('idb down'));
    await store.loadWorldBookEntries();
    expect(store.coreCatalogStatus).toBe('failed');
    expect(store.coreRequired).toBe(true);
    expect(store.stepValid[2]).toBe(false);
    spy.mockRestore();
    await store.loadWorldBookEntries();
    expect(store.coreCatalogStatus).toBe('loaded');
  });

  it('resetAll 把名单状态回到 idle，并清空生成模式与步骤', () => {
    const store = makeStore();
    store.coreCatalogStatus = 'loaded';
    store.currentStep = 7;
    store.resetAll();
    expect(store.coreCatalogStatus).toBe('idle');
    expect(store.currentStep).toBe(0);
    expect(store.generationMode).toBe('');
  });

  it('destinyCoreAuthor 取工坊核心作者', () => {
    const store = makeStore();
    store.workshopOptions = [
      {
        projectId: 'sys1',
        name: '异界律令',
        description: '',
        authorName: '作者C',
        version: '1',
        tags: ['系统'],
        entryUids: [],
      },
    ];
    store.selectWorkshopCore('sys1');
    expect(store.destinyCoreName).toBe('异界律令');
    expect(store.destinyCoreAuthor).toBe('作者C');
    store.selectSystemCoreEntry(FIXTURE_CORE_UID);
    expect(store.destinyCoreAuthor).toBe('');
  });

  it('剧情关闭时草稿里的旧大纲不随存档落库', async () => {
    const store = setupPlotStore();
    store.plotMode = 'off';
    store.plotOutline = { id: 'o', title: '旧大纲', chapters: [] } as any;
    const saveId = await store.startJourney();
    const { getLatestPlotOutline } = await import('@engine/persistence/database');
    expect(await getLatestPlotOutline(saveId)).toBeUndefined();
  });
});

// ===== C-05：点数不足的目录物品不可选 =====

describe('选择闸门（C-05）', () => {
  it('点数不足时 selectBlockReason 写出差额，selectCatalogItem 拒绝添加', () => {
    const store = makeStore();
    store.selectDifficulty('hell'); // 100 点
    const expensive = FIXTURE_EQUIPMENT_POOL.find((e) => e.cost === 5000)!;
    expect(store.canSelect(expensive)).toBe(false);
    expect(store.selectBlockReason(expensive)).toBe('点数不足，还差 4900 点');
    expect(store.selectCatalogItem(expensive)).toBe(false);
    expect(store.selectedEquipments).toHaveLength(0);
  });

  it('买得起时 selectCatalogItem 按类目添加；已选中不重复添加', () => {
    const store = makeStore();
    store.selectDifficulty('normal');
    const sword = FIXTURE_EQUIPMENT_POOL[0];
    expect(store.selectBlockReason(sword)).toBeNull();
    expect(store.selectCatalogItem(sword)).toBe(true);
    expect(store.selectCatalogItem(sword)).toBe(false);
    expect(store.selectedEquipments).toHaveLength(1);
    // 已选中的物品可以保留（不因余额变化被判为不可选）
    expect(store.canSelect(sword)).toBe(true);
  });

  it('道具按数量计价，与 itemCost 同口径', () => {
    const store = makeStore();
    store.selectDifficulty('hell'); // 100 点
    const bundle = { ...FIXTURE_ITEM_POOL[0], id: 'it_捆', cost: 30, quantity: 4 };
    expect(store.selectBlockReason(bundle)).toBe('点数不足，还差 20 点');
  });
});

// ===== C-06：转生点数超支挡住建档 =====

describe('转生点数超支闸门（C-06）', () => {
  function makeValidStore() {
    const store = makeStore();
    fillRequiredChoices(store);
    store.name = '艾琳';
    allocateBasePoints(store);
    return store;
  }

  it('未超支时聚合清单为空，最后一步放行', () => {
    const store = makeValidStore();
    expect(store.overspentPoints).toBe(0);
    expect(store.missingItems).toEqual([]);
    expect(store.stepValid[7]).toBe(true);
  });

  it('★ 超支时聚合清单写出「转生点数超支 N 点」，最后一步被挡，单步不被挡', () => {
    const store = makeValidStore();
    store.destinyPoints = 2100; // 1050 点 > 普通档 1000 点
    expect(store.remainingPoints).toBe(-50);
    expect(store.overspentPoints).toBe(50);
    expect(store.missingItems).toEqual([{ label: '转生点数超支 50 点', step: 1 }]);
    expect(store.stepValid[7]).toBe(false);
    // 步进器仍允许暂时超支：基础信息这一步本身不因预算被挡
    expect(store.stepValid[1]).toBe(true);
    expect(store.firstIncompleteStep).toBe(1);
  });

  it('★ 花完点后换成更低难度也会被拦下', () => {
    const store = makeValidStore();
    store.addEquipment(FIXTURE_EQUIPMENT_POOL[0]); // 30
    store.selectDifficulty('hell'); // 100 点
    store.level = 25; // 120 点
    expect(store.overspentPoints).toBe(50);
    expect(store.stepValid[7]).toBe(false);
  });

  it('★ 超支时 startJourney 拒绝建档并跳回基础信息步骤', async () => {
    const store = makeValidStore();
    store.money = 200000; // 金钱步进器本身上限 99999，这里直接写值模拟任意来源的超支
    store.currentStep = 7;
    await expect(store.startJourney()).rejects.toThrow('转生点数超支');
    expect(store.currentStep).toBe(1);
  });

  it('创造模式 100 万点不受影响', () => {
    const store = makeValidStore();
    store.selectDifficulty('creative');
    store.money = 99999;
    store.destinyPoints = 9999;
    store.addEquipment(FIXTURE_EQUIPMENT_POOL.find((e) => e.cost === 5000)!);
    expect(store.overspentPoints).toBe(0);
    expect(store.stepValid[7]).toBe(true);
  });
});

// ===== C-13：加载预设时被替换的大纲进历史 =====

describe('加载预设与大纲历史（C-13）', () => {
  const mkOutline = (title: string) =>
    ({
      id: title,
      saveId: '',
      mode: 'main',
      title,
      summary: '',
      content: '',
      chapters: [],
      confirmed: false,
      version: 1,
      timeRange: { start: '', end: '' },
      createdAt: 1,
      updatedAt: 1,
    }) as any;
  const chapters = [{ title: '第一章', summary: '', keyEvents: [] }] as any;

  it('★ 预设带大纲时，当前大纲压进历史而不是清空历史，回退上一版可找回', () => {
    const store = makeStore();
    store.plotOutline = mkOutline('更早的大纲');
    store.plotOutlineChapters = chapters;
    store.outlineHistory = [mkOutline('更早的历史')];
    store.plotOutline = mkOutline('当前大纲');

    const current = store.getCurrentPresetData();
    store.applyPresetData({
      id: 'p',
      name: '预设',
      createdAt: 1,
      updatedAt: 1,
      ...current,
      plotOutline: mkOutline('预设大纲'),
      plotOutlineChapters: chapters,
    });

    expect(store.plotOutline?.title).toBe('预设大纲');
    expect(store.outlineHistory.map((o) => o.title)).toEqual(['更早的历史', '当前大纲']);
    expect(store.rollbackOutline()).toBe(true);
    expect(store.plotOutline?.title).toBe('当前大纲');
  });

  it('hasDraftContent：空草稿为 false，填了名字或有大纲即为 true', () => {
    const store = makeStore();
    expect(store.hasDraftContent).toBe(false);
    store.name = '艾琳';
    expect(store.hasDraftContent).toBe(true);
    store.name = '';
    store.plotOutline = mkOutline('大纲');
    expect(store.hasDraftContent).toBe(true);
  });
});

// ===== 主角生日 / 人设预设 / 自制条目库 / resetAll 清文字设定（2026-11-20） =====

function asPreset(data: ReturnType<ReturnType<typeof useCreateStore>['getCurrentPresetData']>) {
  return { id: 'p', name: '预设', createdAt: 1, updatedAt: 1, ...data };
}

describe('主角生日 birthday', () => {
  it('原卡草稿和预设保留 31 日与闰日，生日只写入角色资料', ({ onTestFinished }) => {
    const route = vi.spyOn(turnRoute, 'turnCardEnabled', 'get').mockReturnValue(true);
    onTestFinished(() => route.mockRestore());
    const store = makeStore();
    store.name = '旅人';
    store.birthday = { month: 1, day: 31 };
    store.autoSaveDraft();
    const loaded = makeStore();
    expect(loaded.birthday).toEqual({ month: 1, day: 31 });
    expect(loaded.buildOpeningPrompt()).not.toContain('生日');
    expect(loaded.buildCharacterState('s').customFields.birthday).toEqual({ month: 1, day: 31 });
    const preset = store.getCurrentPresetData();
    preset.character.birthday = { month: 2, day: 29 };
    loaded.applyPresetData(asPreset(preset), 'persona');
    expect(loaded.birthday).toEqual({ month: 2, day: 29 });
    expect(loaded.buildOpeningPrompt()).not.toContain('生日');
    expect(loaded.buildCharacterState('s').customFields.birthday).toEqual({ month: 2, day: 29 });
    preset.character.birthday = { month: 2, day: 30 };
    loaded.applyPresetData(asPreset(preset));
    expect(loaded.birthday).toBeNull();
    expect(loaded.buildOpeningPrompt()).not.toContain('生日');
    expect(loaded.buildCharacterState('s').customFields).not.toHaveProperty('birthday');
  });
  it('默认为 null', () => {
    const store = makeStore();
    expect(store.birthday).toBeNull();
  });

  it('随草稿往返；旧草稿缺字段读作 null；31 日并到 30 日', () => {
    const store = makeStore();
    store.name = '艾琳';
    store.birthday = { month: 3, day: 15 };
    store.autoSaveDraft();
    const store2 = makeStore();
    expect(store2.birthday).toEqual({ month: 3, day: 15 });

    const raw = JSON.parse(localStorage.getItem(WIZARD_DRAFT_KEY)!);
    delete raw.character.birthday;
    localStorage.setItem(WIZARD_DRAFT_KEY, JSON.stringify(raw));
    expect(makeStore().birthday).toBeNull();

    raw.character.birthday = { month: 5, day: 31 };
    localStorage.setItem(WIZARD_DRAFT_KEY, JSON.stringify(raw));
    expect(makeStore().birthday).toEqual({ month: 5, day: 30 });

    raw.character.birthday = { month: 13, day: 1 };
    localStorage.setItem(WIZARD_DRAFT_KEY, JSON.stringify(raw));
    expect(makeStore().birthday).toBeNull();
  });

  it('随预设往返；旧预设缺字段读作 null；31 日并到 30 日', () => {
    const store = makeStore();
    store.birthday = { month: 7, day: 8 };
    const data = store.getCurrentPresetData();
    expect(data.character.birthday).toEqual({ month: 7, day: 8 });

    const store2 = makeStore();
    store2.applyPresetData(asPreset(data));
    expect(store2.birthday).toEqual({ month: 7, day: 8 });

    const old = store.getCurrentPresetData();
    delete (old.character as any).birthday;
    store2.applyPresetData(asPreset(old));
    expect(store2.birthday).toBeNull();

    const odd = store.getCurrentPresetData();
    odd.character.birthday = { month: 2, day: 31 };
    store2.applyPresetData(asPreset(odd));
    expect(store2.birthday).toEqual({ month: 2, day: 30 });
  });

  it('建档角色只在填了生日时带 customFields.birthday', () => {
    const store = makeStore();
    store.name = '测试';
    expect(store.buildCharacterState('s').customFields).not.toHaveProperty('birthday');
    store.birthday = { month: 4, day: 2 };
    const state = store.buildCharacterState('s');
    expect(state.customFields?.birthday).toEqual({ month: 4, day: 2 });
    expect(state.customFields?.age).toBe(store.age);
  });

  it('开场提示词只在填了生日时写生日行', () => {
    const store = makeStore();
    store.name = '测试';
    expect(store.buildOpeningPrompt()).not.toContain('生日');
    store.birthday = { month: 4, day: 2 };
    expect(store.buildOpeningPrompt()).toContain('生日: 4月2日');
  });
});

describe('applyPresetData 人设范围（persona）', () => {
  it('只套用人设与开局清单，难度 / 金钱 / 命运点 / 起始地 / 背景 / 核心 / 剧情不动', () => {
    const source = makeStore();
    source.selectDifficulty('creative');
    source.name = '预设人';
    source.gender = '女';
    source.age = 30;
    source.birthday = { month: 9, day: 9 };
    source.race = '占位羽族';
    source.identity = '自定义';
    source.customIdentity = '游方学者';
    source.level = 4;
    source.basePoints = { 力量: 5, 敏捷: 5, 体质: 5, 智力: 5, 精神: 5 };
    source.attributePoints = { 力量: 1, 敏捷: 0, 体质: 0, 智力: 0, 精神: 0 };
    source.money = 999;
    source.destinyPoints = 77;
    source.startLocation = FIXTURE_START_LOCATION;
    source.persona = '出身边境，沉静而瘦高。\n怕水。';
    source.addEquipment(FIXTURE_EQUIPMENT_POOL[0]);
    source.addItem(FIXTURE_ITEM_POOL[0]);
    source.selectBackground(FIXTURE_BACKGROUNDS[0]);
    source.plotMode = 'main';
    source.enabledWorkshopProjectIds = new Set(['proj_source']);
    source.enabledCharacterEntryUids = new Set(['uid_source']);
    source.enabledCharacterDefinitionIds = new Set(['def_source']);
    const data = asPreset(source.getCurrentPresetData());

    const store = makeStore();
    fillRequiredChoices(store);
    store.money = 10;
    store.destinyPoints = 3;
    store.selectBackground(FIXTURE_BACKGROUNDS[1]);
    store.plotMode = 'side';
    const outline = { title: '现有大纲' } as any;
    store.plotOutline = outline;
    const locationBefore = store.startLocation;
    store.enabledWorkshopProjectIds = new Set(['proj_keep']);
    store.enabledCharacterEntryUids = new Set(['uid_keep']);
    store.enabledCharacterDefinitionIds = new Set(['def_keep']);
    store.setOpeningPromptText('玩家改写的开场');

    store.applyPresetData(data, 'persona');

    expect(store.name).toBe('预设人');
    expect(store.gender).toBe('女');
    expect(store.age).toBe(30);
    expect(store.birthday).toEqual({ month: 9, day: 9 });
    expect(store.race).toBe('占位羽族');
    expect(store.identity).toBe('自定义');
    expect(store.customIdentity).toBe('游方学者');
    expect(store.level).toBe(4);
    expect(store.attributePoints['力量']).toBe(1);
    expect(store.usedBP).toBe(25);
    expect(store.persona).toBe(source.persona);
    expect(store.selectedEquipments.map((e) => e.id)).toEqual([FIXTURE_EQUIPMENT_POOL[0].id]);
    expect(store.selectedItems.map((i) => i.id)).toEqual([FIXTURE_ITEM_POOL[0].id]);

    expect(store.difficulty?.id).toBe('normal');
    expect(store.money).toBe(10);
    expect(store.destinyPoints).toBe(3);
    expect(store.startLocation).toBe(locationBefore);
    expect(store.selectedBackground?.id).toBe(FIXTURE_BACKGROUNDS[1].id);
    expect(store.selectedSystemCoreEntryUid).toBe(FIXTURE_CORE_UID);
    expect(store.plotMode).toBe('side');
    expect(store.plotOutline?.title).toBe('现有大纲');
    // 开局提示词改写与扩展 / 角色勾选同属「这次开局」，人设范围不碰
    expect(store.openingPromptEdited).toBe(true);
    expect(store.openingPromptText).toBe('玩家改写的开场');
    expect([...store.enabledWorkshopProjectIds]).toEqual(['proj_keep']);
    expect([...store.enabledCharacterEntryUids]).toEqual(['uid_keep']);
    expect([...store.enabledCharacterDefinitionIds]).toEqual(['def_keep']);
  });

  it('缺省 scope 仍是整份套用', () => {
    const source = makeStore();
    source.selectDifficulty('creative');
    source.money = 999;
    const store = makeStore();
    store.selectDifficulty('normal');
    store.applyPresetData(asPreset(source.getCurrentPresetData()));
    expect(store.difficulty?.id).toBe('creative');
    expect(store.money).toBe(999);
  });

  it('人设范围同样截断超限等级并返回原等级', () => {
    const source = makeStore();
    const data = asPreset(source.getCurrentPresetData());
    data.character.level = MAX_START_LEVEL + 5;
    const store = makeStore();
    expect(store.applyPresetData(data, 'persona')).toBe(MAX_START_LEVEL + 5);
    expect(store.level).toBe(MAX_START_LEVEL);
  });

  it('P3-1: 名单已加载后应用预设会裁剪失效的角色 UID / 定义 ID，并容忍非数组与损坏自制条目', async () => {
    const store = makeStore();
    await store.loadWorldBookEntries();
    const base = store.getCurrentPresetData();
    const malformed = {
      id: 'p-bad',
      name: '损坏预设',
      createdAt: 1,
      updatedAt: 1,
      ...base,
      equipments: 'not-an-array' as any,
      items: [
        { id: 'custom_item_bad', name: '', category: 'item', cost: -5 } as any,
        {
          id: 'custom_item_ok',
          name: '自制回血药',
          category: 'item',
          type: '消耗品',
          rarity: 'common',
          tag: [],
          effect: { 回复: '10' },
          description: '回血',
          cost: 10,
          quantity: 1,
        },
      ],
      skills: null as any,
      enabledCharacterEntryUids: ['placeholder:character/gone'],
      enabledCharacterDefinitionIds: ['nonexistent-char-def'],
    };

    expect(() => store.applyPresetData(malformed)).not.toThrow();
    expect(store.enabledCharacterEntryUids.size).toBe(0);
    expect(store.enabledCharacterDefinitionIds.size).toBe(0);
    expect(store.selectedItems.map((i) => i.id)).toEqual(['custom_item_ok']);
  });
});

describe('自制条目库并入选择步骤', () => {
  afterEach(async () => {
    await clearAllData();
  });

  const customSword: CatalogItem = {
    id: 'custom_equipment_abcd1234',
    name: '自制短剑',
    category: 'equipment',
    type: '武器',
    rarity: 'rare',
    tag: [],
    effect: {},
    description: '自己打的',
    cost: 15,
  };

  it('当前大分类有库条目时出现在「我的自定义」组且排在最前；删除后消失', async () => {
    const store = makeStore();
    const library = useCreateCustomLibraryStore();
    await library.init();
    store.activeCategory = 'equipment';
    expect(store.subCategories).not.toContain(CUSTOM_LIBRARY_GROUP);

    const saved = await library.save(customSword);
    expect(saved.ok).toBe(true);
    expect(store.subCategories[0]).toBe(CUSTOM_LIBRARY_GROUP);
    expect(store.filteredPool.map((i) => i.id)).toContain(customSword.id);
    store.typeFilter = CUSTOM_LIBRARY_GROUP;
    expect(store.filteredPool.map((i) => i.id)).toEqual([customSword.id]);

    store.typeFilter = 'all';
    store.activeCategory = 'item';
    expect(store.subCategories).not.toContain(CUSTOM_LIBRARY_GROUP);
    expect(store.filteredPool.map((i) => i.id)).not.toContain(customSword.id);

    store.activeCategory = 'equipment';
    store.selectDifficulty('creative');
    const card = store.filteredPool.find((i) => i.id === customSword.id)!;
    expect(store.selectCatalogItem(card)).toBe(true);
    expect(store.selectedEquipments.map((e) => e.id)).toContain(customSword.id);

    expect((await library.remove(customSword.id)).ok).toBe(true);
    expect(store.subCategories).not.toContain(CUSTOM_LIBRARY_GROUP);
    expect(store.filteredPool.map((i) => i.id)).not.toContain(customSword.id);
  });
});

describe('resetAll 清空主角文字设定与生日', () => {
  it('人设和生日回到空，且不进新草稿', () => {
    const store = makeStore();
    store.persona = '旧人设';
    store.birthday = { month: 1, day: 2 };
    store.resetAll();
    expect(store.persona).toBe('');
    expect(store.birthday).toBeNull();

    store.name = '新主角';
    store.autoSaveDraft();
    const store2 = makeStore();
    expect(store2.name).toBe('新主角');
    expect(store2.persona).toBe('');
  });
});
