// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { flushPromises, enableAutoUnmount } from '@vue/test-utils';
import { rewriteFixture } from './floor-rewrite-fixture';
import CharacterListPanel from '@ui/components/game/CharacterListPanel.vue';

const mockUi = { toast: vi.fn() };
vi.mock('@ui/stores/game-store', () => ({ useGameStore: () => ({}) }));
vi.mock('@ui/stores/ui-store', () => ({ useUIStore: () => mockUi }));
vi.mock('@ui/stores/asset-store', () => ({
  useAssetStore: () => ({
    assets: [],
    assetUrl: vi.fn(async () => null),
    releaseAssetUrl: vi.fn(),
  }),
}));
beforeEach(() => {
  vi.clearAllMocks();
});
enableAutoUnmount(afterEach);
async function open(tab: string) {
  const fixture = rewriteFixture();
  const wrapper = fixture.panel(CharacterListPanel);
  await wrapper
    .findAll('.npc-card')
    .find((c) => c.text().includes('苏婉'))!
    .trigger('click');
  await wrapper
    .findAll('.tab-row button')
    .find((b) => b.text().startsWith(tab))!
    .trigger('click');
  await flushPromises();
  return { ...fixture, wrapper };
}
describe('角色详情的原卡条目', () => {
  it('背包只展示未装备物品，装备不会混入列表', async () => {
    const { wrapper } = await open('背包');
    expect(wrapper.findAll('.equip-card')).toHaveLength(1);
    expect(wrapper.get('.equip-card').text()).toContain('草药');
    expect(wrapper.get('.equip-card').text()).not.toContain('精铁剑');
  });
  it('技能与主角共用详情，展示品质和效果', async () => {
    const { wrapper } = await open('技能');
    expect(wrapper.get('.d-quality').text()).toBe('史诗');
    expect(wrapper.get('.fx-name').text()).toBe('灼烧');
    expect(wrapper.get('.fx-desc').text()).toBe('每回合造成伤害');
  });
  it.each([
    ['装备', '精铁剑', '装备'],
    ['技能', '斩击', '技能'],
    ['背包', '草药', '背包物品'],
  ])('在%s里重铸%s只填入选中角色的行动，保留楼层与其他角色', async (tab, name, group) => {
    const { wrapper, source, edit, fill, current } = await open(tab);
    const previous = wrapper.get('.d-desc').text();
    await wrapper.get('.rewrite-btn').trigger('click');
    await wrapper.get('.rewrite-desc').setValue('  保留效果，说明改为新版。  ');
    expect(wrapper.get('.rewrite-confirm').text()).toContain('写入行动');
    await wrapper.get('.rewrite-confirm').trigger('click');
    expect(fill).toHaveBeenCalledExactlyOnceWith(
      '我想重铸角色「苏婉」的' + group + '「' + name + '」。保留效果，说明改为新版。',
    );
    expect(edit).not.toHaveBeenCalled();
    expect(current.value.data.stat).toEqual(source);
    expect(wrapper.get('.npc-card.selected').text()).toContain('苏婉');
    expect(wrapper.get('.d-desc').text()).toBe(previous);
    expect(wrapper.find('.rewrite-body').exists()).toBe(false);
    expect(wrapper.find('.d-remove-btn').exists()).toBe(false);
    expect(mockUi.toast).not.toHaveBeenCalled();
  });

  it.each(['切换人物', '切换分区', '收起重铸'])(
    '%s 清空未确认的重铸要求，不填入行动',
    async (action) => {
      const { wrapper, fill, edit } = await open('技能');
      await wrapper.get('.rewrite-btn').trigger('click');
      await wrapper.get('.rewrite-desc').setValue('试着改变斩击');
      if (action === '切换人物')
        await wrapper
          .findAll('.npc-card')
          .find((c) => c.text().includes('向导'))!
          .trigger('click');
      else if (action === '切换分区')
        await wrapper
          .findAll('.tab-row button')
          .find((b) => b.text().startsWith('背包'))!
          .trigger('click');
      else await wrapper.get('.rewrite-btn').trigger('click');
      expect(wrapper.find('.rewrite-body').exists()).toBe(false);
      expect(fill).not.toHaveBeenCalled();
      expect(edit).not.toHaveBeenCalled();
    },
  );
});
