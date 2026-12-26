// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { defineComponent, h, shallowRef, type Component } from 'vue';
import { createPinia } from 'pinia';
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import type { Floor } from '@engine/turn/floor-store';
import { floorCharacters } from '@ui/lib/floor-characters';
import { provideFloorUI, type FloorUI } from '@ui/lib/floor-ui';
import ItemsPanel from '@ui/components/game/ItemsPanel.vue';
import CharacterListPanel from '@ui/components/game/CharacterListPanel.vue';

enableAutoUnmount(afterEach);
afterEach(() => vi.restoreAllMocks());

vi.mock('@ui/stores/game-store', () => ({ useGameStore: () => ({}) }));
vi.mock('@ui/stores/ui-store', () => ({ useUIStore: () => ({ toast: vi.fn() }) }));
vi.mock('@ui/stores/asset-store', () => ({
  useAssetStore: () => ({
    assets: [{ name: '向导', type: '头像', variant: '雨天', id: 'asset' }],
    assetUrl: vi.fn(async () => null),
    releaseAssetUrl: vi.fn(),
  }),
}));
vi.mock('@ui/composables/usePluginContributions', async () =>
  (await import('../../../helpers/plugin-ui-fakes')).pluginContributionsModule(),
);
vi.mock('@ui/stores/plugin-runtime-store', async () =>
  (await import('../../../helpers/plugin-ui-fakes')).pluginRuntimeStoreModule(),
);

function setup(component: Component) {
  const ring = { 类型: '戒指', 品质: '稀有', 效果: { 强韧: '生命值上限+10' }, 描述: '旧指环' };
  const hero = {
    生命值: { 当前: 12, 上限: { _基础: 45, 额外: 0 } },
    背包: {
      指环: { ...ring, 数量: 2 },
      药水: { 类型: '消耗品', 数量: 3, 效果: { 治疗: '恢复10点生命值' } },
      隐藏物品: { _隐藏: true, 数量: 1 },
    },
    技能: { 火球: { 类型: '主动', 消耗: '10 法力值' } },
    装备: { 指环: { ...ring, 位置: '饰品' } },
  };
  const stat = {
    主角: hero,
    命运点数: 4,
    世界: { 地点: '渡口' },
    关系列表: {
      旅人: { 在场: false },
      向导: {
        ...structuredClone(hero),
        在场: true,
        心里话: '快到渡口了',
        好感度: 35,
        命定契约: true,
        登神长阶: { 是否开启: true, 权能: { 穿行: { 效果: '无视水面', 消耗: '5 体力' } } },
      },
      隐藏角色: { 在场: true, _隐藏: true },
    },
  };
  const opening: Floor = {
    saveId: 's',
    id: '0',
    parentId: null,
    data: {
      contentId: '测试',
      stat,
      text: '向导带我穿过渡口。',
      raw: '',
      input: '',
      runtime: { messageId: 0 },
      operations: [],
    },
  };
  const current = shallowRef(opening);
  const original = structuredClone(opening);
  const floor: FloorUI = {
    saveId: opening.saveId,
    rules: undefined,
    meta: {},
    notes: {},
    blocked: false,
    creation: {
      name: '旅者',
      persona: '旅者',
      profile: {
        玩家角色: { 身份: ['猎人'], 初始年龄: 22, 生日: { month: 3, day: 10 } },
      },
      openingPrompt: '出发',
      characters: [],
      disabledCharacters: [],
      extraEntries: [],
    },
    target: '向导',
    get active() {
      return current.value;
    },
    get stat() {
      return current.value.data.stat;
    },
    get floorId() {
      return current.value.id;
    },
    get view() {
      return {
        head: { headId: current.value.id, revision: 1 },
        floor: current.value,
        floors: [],
        history: [{ ...current.value, kind: 'story' as const }],
      };
    },
    edit: vi.fn(),
    gift: vi.fn(),
    fill: vi.fn(),
    open: vi.fn(),
    close: vi.fn(),
    readFloor: vi.fn(),
    checkout: vi.fn(),
    rollback: vi.fn(),
    locate: vi.fn(),
    annotate: vi.fn(),
  };
  const wrapper = mount(
    defineComponent({
      setup() {
        provideFloorUI(floor);
        return () => h(component);
      },
    }),
    { global: { plugins: [createPinia()], stubs: { teleport: true } } },
  );
  async function click(label: string, selector = 'button') {
    const button = wrapper.findAll(selector).find((b) => b.text().trim().startsWith(label));
    if (!button) throw new Error('找不到按钮 ' + label);
    await button.trigger('click');
    await flushPromises();
  }
  return { wrapper, floor, current, opening, click, original };
}

describe('原面板的楼层操作', () => {
  it('投影开局人设与原卡关系，切换分支后档案和经历跟随当前楼', async () => {
    const { wrapper, floor, current, opening, click } = setup(CharacterListPanel);
    const { player, characters } = floorCharacters(opening, floor.creation);
    expect(player).toMatchObject({
      name: '旅者',
      identity: ['猎人'],
      ageAnchor: { startAge: 22, month: 3, day: 10 },
    });
    expect(characters.map(({ name }) => name)).toEqual(['旅者', '旅人', '向导']);
    await flushPromises();
    expect(wrapper.get('.viewer-head').text()).toContain('向导');
    expect(wrapper.get('.detail').text()).toContain('契约');
    expect(wrapper.get('.aff-value').text()).toContain('35');
    expect(wrapper.get('.thoughts').text()).toBe('快到渡口了');
    await click('穿行', '.asc-entry-head');
    expect(wrapper.get('.asc-entry-body').text()).toContain('无视水面');
    await click('相册');
    expect(wrapper.get('.album-tile').text()).toContain('雨天');
    await wrapper.get('.album-tile').trigger('click');
    expect(wrapper.get('.album-tile').attributes('aria-pressed')).toBe('true');
    await click('编年史');
    expect(wrapper.get('.entry-summary').text()).toContain('向导带我穿过渡口');
    current.value = { ...opening, id: '2', data: { ...opening.data, text: '旅人独自离开。' } };
    await flushPromises();
    expect(wrapper.get('.chronicle').text()).toContain('尚无经历记录');
    current.value = opening;
    await flushPromises();
    expect(wrapper.get('.entry-summary').text()).toContain('向导带我穿过渡口');
  });

  it('使用、丢弃和施展技能只写入行动，赠礼保留收件人与数量，楼层不变', async () => {
    const { wrapper, floor, current, original, click } = setup(ItemsPanel);
    expect(wrapper.text()).not.toContain('隐藏物品');
    await click('消耗品', '.filter-bar button');
    expect(wrapper.findAll('.item-row')).toHaveLength(1);
    await click('使用 · 写入行动');
    expect(floor.fill).toHaveBeenCalledExactlyOnceWith('我使用「药水」。');
    await click('赠礼');
    expect(wrapper.text()).not.toContain('隐藏角色');
    await wrapper.get('select').setValue('向导');
    await click('写入行动');
    expect(floor.gift).toHaveBeenCalledExactlyOnceWith({
      item: '药水',
      recipient: '向导',
      quantity: 1,
    });
    await click('丢弃');
    await wrapper.get('input').setValue('4');
    expect(wrapper.get('[role="alert"]').text()).toContain('1 到 3');
    await wrapper.get('input').setValue('2');
    await click('丢弃 · 写入行动');
    expect(floor.fill).toHaveBeenNthCalledWith(2, '我丢弃「药水」× 2。');
    await click('技能', '.cat-tabs button');
    await click('施展技能');
    expect(floor.fill).toHaveBeenNthCalledWith(3, '我施展「火球」。');
    expect(wrapper.text()).not.toContain('删除技能');
    expect(floor.edit).not.toHaveBeenCalled();
    expect(current.value).toEqual(original);
  });

  it('穿戴、卸下及重铸同名装备只填入行动，不改变背包、装备和加成', async () => {
    const { click, wrapper, floor, current, original } = setup(ItemsPanel);
    await click('穿戴 · 饰品');
    expect(floor.fill).toHaveBeenCalledExactlyOnceWith('我将「指环」装备到饰品位。');
    await click('装备', '.cat-tabs button');
    await click('卸下');
    expect(floor.fill).toHaveBeenNthCalledWith(2, '我卸下「指环」。');
    await click('重铸');
    await wrapper.get('textarea').setValue('增加强韧');
    await click('重铸 · 写入行动');
    expect(floor.fill).toHaveBeenNthCalledWith(3, '我想重铸主角「旅者」的装备「指环」。增加强韧');
    expect(floor.edit).not.toHaveBeenCalled();
    expect(current.value).toEqual(original);
  });

  it('角色面板不提供删除，重铸要求留空也能明确持有者和分区', async () => {
    const { click, floor, wrapper, current, original } = setup(CharacterListPanel);
    await wrapper.get('.head-close').trigger('click');
    await click('背包', '.tab-row button');
    await click('重铸');
    await click('重铸 · 写入行动');
    expect(floor.fill).toHaveBeenCalledExactlyOnceWith('我想重铸角色「向导」的背包物品「指环」。');
    expect(wrapper.find('.d-remove-btn').exists()).toBe(false);
    expect(floor.edit).not.toHaveBeenCalled();
    expect(current.value).toEqual(original);
  });

  it('重铸主角物品时优先使用 stat.主角.姓名，再回退 creation.name', async () => {
    const { floor, click } = setup(ItemsPanel);
    (floor.stat.主角 as Record<string, unknown>).姓名 = '新主角名';
    await click('重铸');
    await click('重铸 · 写入行动');
    expect(floor.fill).toHaveBeenCalledExactlyOnceWith(
      '我想重铸主角「新主角名」的背包物品「指环」。',
    );
    expect(floor.edit).not.toHaveBeenCalled();
  });
});
