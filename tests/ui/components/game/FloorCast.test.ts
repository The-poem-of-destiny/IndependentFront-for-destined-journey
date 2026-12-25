// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { defineComponent, h, shallowRef, type Component } from 'vue';
import { createPinia } from 'pinia';
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { applyFloorEdit, applyLocalAction } from '@engine/turn/actions';
import type { ReplayRules } from '@engine/turn/replay';
import type { Floor, FloorData } from '@engine/turn/floor-store';
import { floorCharacters } from '@ui/lib/floor-characters';
import { provideFloorUI, type FloorUI } from '@ui/lib/floor-ui';
import { rewriteFloorEntry } from '@ui/lib/floor-loadout';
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
    装备: {},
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
        装备: { 指环: { ...ring, 位置: '饰品' } },
        登神长阶: { 是否开启: true, 权能: { 穿行: { 效果: '无视水面', 消耗: '5 体力' } } },
      },
      隐藏角色: { 在场: true, _隐藏: true },
    },
  };
  const rules: ReplayRules = {
    initial: stat,
    plan: { version: '测试' },
    opening: '',
    contentId: '测试',
    normalize: (data) => data,
    apply: (data) => ({ stat: data, runtime: {}, warnings: [] }),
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
  function accept(data?: FloorData) {
    if (data)
      current.value = {
        ...opening,
        id: String(+current.value.id + 1),
        parentId: current.value.id,
        data,
      };
  }
  const ask = vi.fn(async () =>
    JSON.stringify({ 描述: '新指环', 效果: { 强韧: '生命值上限+20' } }),
  );
  const floor: FloorUI = {
    saveId: opening.saveId,
    rules,
    meta: {},
    notes: {},
    blocked: false,
    creation: {
      name: '旅者',
      persona: JSON.stringify({
        玩家角色: { 身份: ['猎人'], 初始年龄: 22, 生日: { month: 3, day: 10 } },
      }),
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
    edit: async (label, change) =>
      accept(applyFloorEdit(rules, current.value.data, label, change, 0)),
    act: async (action) => accept(applyLocalAction(rules, current.value.data, action, 0)),
    ask,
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
  return { wrapper, floor, current, opening, click, ask, data: () => floor.stat as typeof stat };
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

  it('筛选、使用、赠礼、部分丢弃和删除技能只操作选中分区，回退恢复原值', async () => {
    const { wrapper, floor, current, opening, click, data } = setup(ItemsPanel);
    expect(wrapper.text()).not.toContain('隐藏物品');
    await click('消耗品', '.filter-bar button');
    expect(wrapper.findAll('.item-row')).toHaveLength(1);
    await click('使用一件');
    expect(data().主角.生命值.当前).toBe(22);
    expect(data().主角.背包.药水.数量).toBe(2);
    await click('赠礼');
    expect(wrapper.text()).not.toContain('隐藏角色');
    await wrapper.get('select').setValue('向导');
    await click('写入行动');
    expect(floor.gift).toHaveBeenCalledWith({ item: '药水', recipient: '向导', quantity: 1 });
    expect(data().主角.背包.药水.数量).toBe(2);
    await click('丢弃');
    await wrapper.get('input').setValue('3');
    expect(wrapper.get('[role="alert"]').text()).toContain('1 到 2');
    await wrapper.get('input').setValue('1');
    await click('确认丢弃');
    expect(data().主角.背包.药水.数量).toBe(1);
    await click('技能', '.cat-tabs button');
    await click('施展技能');
    expect(floor.fill).toHaveBeenCalledWith('我施展「火球」。');
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    await click('删除技能');
    expect(data().主角.技能).toEqual({});
    current.value = opening;
    await flushPromises();
    expect(wrapper.get('.item-row').text()).toContain('火球');
    expect(data().主角.背包.药水.数量).toBe(3);
  });

  it('穿戴和卸下同名物品按份数分开，重铸只改当前装备并重算固定加成', async () => {
    const { click, wrapper, data, ask } = setup(ItemsPanel);
    await click('穿戴 · 饰品');
    expect(data().主角.背包.指环.数量).toBe(1);
    expect(data().主角.生命值.上限.额外).toBe(10);
    await click('装备', '.cat-tabs button');
    await click('卸下');
    expect(data().主角.背包.指环.数量).toBe(2);
    expect(data().主角.生命值.上限.额外).toBe(0);
    await click('背包', '.cat-tabs button');
    await click('穿戴 · 饰品');
    await click('装备', '.cat-tabs button');
    await click('重铸');
    await wrapper.get('textarea').setValue('增加强韧');
    await click('确认重铸');
    expect(ask).toHaveBeenCalledTimes(1);
    expect(data().主角.装备).toMatchObject({ 指环: { 描述: '新指环', 位置: '饰品' } });
    expect(data().主角.生命值.上限.额外).toBe(20);
    expect(data().主角.背包.指环.描述).toBe('旧指环');
  });

  it('角色面板重铸与删除只影响被选中的角色', async () => {
    const { click, data, wrapper } = setup(CharacterListPanel);
    await wrapper.get('.head-close').trigger('click');
    await click('背包', '.tab-row button');
    await click('重铸');
    await click('确认重铸');
    expect(data().关系列表.向导.背包.指环.描述).toBe('新指环');
    expect(data().关系列表.向导.装备.指环.描述).toBe('旧指环');
    expect(data().主角.背包.指环.描述).toBe('旧指环');
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    await click('删除');
    expect(Object.keys(data().关系列表)).toEqual(['旅人', '隐藏角色']);
  });

  it('迟到的重铸回复和跨分区字段都不会写回', async () => {
    const { floor, ask, current, opening, data } = setup(ItemsPanel);
    const rewrite = () =>
      rewriteFloorEntry(floor, null, '背包', '指环', '', new AbortController().signal);
    ask.mockResolvedValueOnce('{"数量":999}');
    await expect(rewrite()).rejects.toThrow('字段');
    const pending = rewrite();
    current.value = { ...opening, id: 'other' };
    await expect(pending).rejects.toThrow('已离开原楼层');
    expect(data().主角.背包.指环).toMatchObject({ 数量: 2, 描述: '旧指环' });
  });

  it('重铸主角物品时优先使用 stat.主角.姓名，再回退 creation.name', async () => {
    const { floor, ask, data } = setup(ItemsPanel);
    (data().主角 as Record<string, unknown>).姓名 = '新主角名';
    ask.mockResolvedValueOnce('{"描述":"改名后重铸"}');
    await rewriteFloorEntry(floor, null, '背包', '指环', '改一下', new AbortController().signal);
    const payload = JSON.parse(String((ask.mock.calls[0] as unknown[])[1]));
    expect(payload.持有者).toBe('新主角名');
  });
});
