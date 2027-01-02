// @vitest-environment jsdom
import { createPinia, setActivePinia } from 'pinia';
import { flushPromises, mount } from '@vue/test-utils';
import { nextTick, reactive } from 'vue';
import { describe, it, expect, vi } from 'vitest';
import CreateJourneyFrame from '@ui/components/create/CreateJourneyFrame.vue';
import { THEME_LIST, useThemeStore } from '@ui/stores/theme-store';

const portrait = reactive({ key: '' });
vi.mock('@ui/stores/asset-store', () => ({
  useAssetStore: () => ({
    assets: [{ id: 'row', name: '本档旅人', type: '立绘', ext: 'png', mime: 'image/png' }],
    assetUrl: async () => 'blob:portrait',
    releaseAssetUrl: vi.fn(),
  }),
}));
vi.mock('@ui/stores/create-store', () => ({
  useCreateStore: () => ({
    portrait,
    name: '旅人',
    identity: '自定义',
    customIdentity: '船长',
    race: '人类',
    level: 3,
    destinyCoreName: '北辰',
    difficulty: { label: '普通' },
    remainingPoints: 68,
    selectedEquipments: [{}],
    selectedSkills: [],
    selectedItems: [{}],
    enabledWorkshopProjectIds: new Set(['a']),
    selectedWorkshopCore: { name: '北辰' },
    enabledDlc: [{ name: '群岛' }],
  }),
}));

describe('新档页眉和角色概览', () => {
  it('采用立绘后替换徽章并可返回立绘页，清除后恢复徽章', async () => {
    setActivePinia(createPinia());
    const wrapper = mount(CreateJourneyFrame, {
      props: { disabled: false, presetName: '本档预设' },
    });
    expect(wrapper.find('.insignia').exists()).toBe(true);
    portrait.key = '本档旅人';
    await flushPromises();
    expect(wrapper.find('.insignia').exists()).toBe(false);
    expect(wrapper.get('.portrait img').attributes('src')).toBe('blob:portrait');
    await wrapper.get('.portrait').trigger('click');
    expect(wrapper.emitted('jump')).toEqual([[10]]);
    portrait.key = '';
    await flushPromises();
    expect(wrapper.find('.insignia').exists()).toBe(true);
    wrapper.unmount();
  });
  it('读取全局主题，展示本档计数，各入口只通知向导', async () => {
    setActivePinia(createPinia());
    const themes = useThemeStore();
    const wrapper = mount(CreateJourneyFrame, {
      props: { disabled: false, presetName: '本档预设' },
    });
    expect(THEME_LIST).toHaveLength(11);
    for (const theme of THEME_LIST) {
      themes.current = theme.id;
      await nextTick();
      expect(wrapper.get('[aria-label="外观设置"]').text()).toBe(theme.nameZh);
    }
    expect(wrapper.get('.traveller').text()).toContain('人类 · 船长 · Lv.3');
    expect(wrapper.get('.balance b').text()).toBe('68');
    expect(wrapper.findAll('nav small').map((el) => el.text())).toEqual(['1', '2']);
    for (const button of wrapper.findAll('nav button')) await button.trigger('click');
    for (const event of ['dlc', 'workshop', 'preset'])
      expect(wrapper.emitted(event)).toHaveLength(1);
    for (const row of wrapper.findAll('.status-row')) await row.trigger('click');
    expect(wrapper.emitted('jump')).toEqual([[2], [0], [1], [4]]);
    await wrapper.setProps({ disabled: true });
    expect(wrapper.findAll('button').every((b) => b.element.disabled)).toBe(true);
    wrapper.unmount();
  });
});
