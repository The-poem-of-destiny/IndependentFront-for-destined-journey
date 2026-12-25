/**
 * BeautifierSection.test.ts — 设置页输出美化分区回归测试
 *
 * 🔴 2026-08-08 真机复现的坑：设置页 onMounted **自己** `loadPresetRules()`（占位 5 条）
 *    然后整份覆盖 `beautifier.presetRules` —— 而 beautifier-store 里 pack 规则优先
 *    （22 条）。进一次设置页 → 22 条被打回 5 条、退出来所有美化都没了。
 *    修复：设置页不再自己算规则，纯只读 store 投影，规则源由 store 决定。
 *
 * 断言：
 * 1. onMounted 后 presetRules = pack 规则（22 条），不回落占位
 * 2. `loadPresetRules`（占位文件）**不被调用** —— 覆盖过就全没了
 * 3. store.presetRules 与设置页展示同源（同数组引用）
 *
 * @vitest-environment jsdom
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { mount, flushPromises } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { reactive, nextTick } from 'vue';
import type { BeautifierRule } from '@engine/types/types';

// ── 引擎层 mock：getPackRules 给 22 条 pack 规则；loadPresetRules 用哨兵（不该被调）──

const packRules = vi.hoisted(() => {
  const rules: BeautifierRule[] = [];
  for (let i = 1; i <= 22; i++) {
    rules.push({
      id: `pack-rule-${i}`,
      name: `规则${i}`,
      scope: 'maintext',
      pattern: `«${i}»`,
      flags: 'gm',
      replacement: `<span>${i}</span>`,
      enabled: i <= 2,
      order: i,
      isBuiltin: true,
      group: '测试组',
    });
  }
  return rules;
});

vi.mock('@engine/story/beautifier', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@engine/story/beautifier')>();
  return {
    ...actual,
    // 占位文件加载 —— 修复后设置页不该再碰它
    loadPresetRules: vi.fn(async () => [
      {
        id: 'placeholder-1',
        name: '占位规则',
        scope: 'maintext',
        pattern: 'x',
        flags: 'g',
        replacement: 'y',
        enabled: true,
        order: 0,
        isBuiltin: true,
      },
    ]),
  };
});

// content-source：注册 22 条 pack provider（生产里由 hydratePackState 挂）
vi.mock('@engine/content/content-source', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@engine/content/content-source')>();
  return {
    ...actual,
    getPackRules: vi.fn(() => packRules),
  };
});

// database：迁移标志位置位 → runLegacyMigration 早退；hydrate 只需 toArray
vi.mock('@engine/persistence/database', () => ({
  getDatabase: () => ({
    beautifierRules: {
      toArray: async () => [],
      bulkPut: async () => {},
      bulkGet: async () => [],
      clear: async () => {},
    },
    transaction: async (_mode: string, _table: unknown, fn: () => Promise<void>) => {
      await fn();
    },
  }),
}));

// game-store：只给 activeSave + characters
const mockGame = reactive({
  activeSave: null,
  characters: [],
});
vi.mock('../../../../src/ui/stores/game-store', () => ({ useGameStore: () => mockGame }));

// settings-store：给需要的最小表面
const mockSettings = reactive<Record<string, unknown>>({
  beautifierEnabled: true,
  beautifierBuiltinDisabled: [],
  beautifierRulesMigratedAt: true,
});
const saveNow = vi.fn();
vi.mock('../../../../src/ui/stores/settings-store', () => ({
  useSettingsStore: () => ({ settings: mockSettings, saveNow }),
}));

import BeautifierSection from '../../../../src/ui/components/settings/BeautifierSection.vue';
import { useBeautifierStore } from '../../../../src/ui/stores/beautifier-store';
import { loadPresetRules } from '@engine/story/beautifier';
import { useUIStore } from '@ui/stores/ui-store';
import { TURN_LIST } from '@ui/lib/turn-route';

const readCreation = vi.hoisted(() => vi.fn());
vi.mock('@engine/turn/floor-store', () => ({
  FloorStore: class {
    creation = readCreation;
    close() {}
  },
}));

describe('BeautifierSection 预设规则加载', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    (loadPresetRules as ReturnType<typeof vi.fn>).mockClear();
  });

  it('onMounted 后展示 pack 规则（22 条），不回落占位文件', async () => {
    const wrapper = mount(BeautifierSection, { attachTo: document.body });
    await flushPromises();
    await nextTick();

    const store = useBeautifierStore();
    expect(store.presetRules).toHaveLength(22);
    expect(store.presetRules[0]!.id).toBe('pack-rule-1');

    // 🔴 占位文件加载必须没被调用过 —— 调用过一次就说明覆盖路径复活了
    expect(loadPresetRules).not.toHaveBeenCalled();

    wrapper.unmount();
  });

  it('楼层存档按创建时选中的核心显示自动管理，切档不沿用上一档的锁定状态', async () => {
    const uid = 'fated:system_core/sample';
    const ui = useUIStore();
    const preset = packRules[2]!;
    preset.autoEnable = { worldBookEntryUids: [uid] };
    readCreation.mockImplementation(async (id: string) => ({
      core: { uid: id === 'first' ? uid : 'fated:system_core/other' },
      characters: [],
      extraEntries: [],
    }));
    try {
      for (const id of ['first', 'second']) {
        ui.navigate('turn', id);
        ui.openSettings('beautifier');
        const wrapper = mount(BeautifierSection);
        await flushPromises();
        await vi.waitFor(() => expect(wrapper.find('.loading-placeholder').exists()).toBe(false));
        expect(readCreation).toHaveBeenCalledWith(id);
        expect(wrapper.findAll('.rule-locked .rule-name').map((el) => el.text())).toEqual(
          id === 'first' ? [preset.name] : [],
        );
        expect(useBeautifierStore().presetRules[2]?.locked).toBe(false);
        wrapper.unmount();
      }
    } finally {
      delete preset.autoEnable;
    }
  });

  it('P1-3: 存档库（TURN_LIST）与创角向导进入输出美化时不会误查伪 ID 或上一局原卡档', async () => {
    const ui = useUIStore();
    readCreation.mockClear();

    ui.navigate('turn', TURN_LIST);
    ui.openSettings('beautifier');
    const fromList = mount(BeautifierSection);
    await flushPromises();
    expect(readCreation).not.toHaveBeenCalled();
    fromList.unmount();

    ui.navigate('turn', 'first');
    ui.navigate('create');
    ui.openSettings('beautifier');
    const fromCreate = mount(BeautifierSection);
    await flushPromises();
    expect(readCreation).not.toHaveBeenCalled();
    fromCreate.unmount();
  });

  it('设置页展示与 store 同源，展开后所有预设只展示一次', async () => {
    const wrapper = mount(BeautifierSection, { attachTo: document.body });
    await flushPromises();
    await nextTick();

    const store = useBeautifierStore();
    expect(store.presetRules).toHaveLength(22);

    // 展开「可用规则库」让全部规则行渲染出来，再数 rule-name
    const libraryHeader = wrapper.find('.library-header');
    if (libraryHeader.exists()) {
      await libraryHeader.trigger('click');
      await nextTick();
    }
    const rendered = wrapper.findAll('.rule-name');
    expect(rendered.length).toBe(22);
    wrapper.unmount();
  });
});
