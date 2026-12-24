// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { flushPromises, enableAutoUnmount } from '@vue/test-utils';
import { rewriteFixture } from './floor-rewrite-fixture';
import ItemsPanel from '@ui/components/game/ItemsPanel.vue';
import {
  pluginEntriesFake,
  pluginEntry,
  pluginRuntimeFake,
  pluginSurface,
  resetPluginUiFakes,
} from '../../../helpers/plugin-ui-fakes';

const mockUi = { toast: vi.fn() };
vi.mock('@ui/stores/game-store', () => ({ useGameStore: () => ({}) }));
vi.mock('@ui/stores/ui-store', () => ({ useUIStore: () => mockUi }));
vi.mock('../../../../src/ui/stores/plugin-runtime-store', async () =>
  (await import('../../../helpers/plugin-ui-fakes')).pluginRuntimeStoreModule(),
);
vi.mock('../../../../src/ui/composables/usePluginContributions', async () =>
  (await import('../../../helpers/plugin-ui-fakes')).pluginContributionsModule(),
);

let fixture: ReturnType<typeof rewriteFixture>;
beforeEach(() => {
  vi.clearAllMocks();
  resetPluginUiFakes();
  fixture = rewriteFixture();
});
enableAutoUnmount(afterEach);
function mountPanel() {
  return fixture.panel(ItemsPanel);
}

describe('ItemsPanel — 重铸行动', () => {
  it.each([
    ['背包', '生命药水', '背包物品'],
    ['背包', '精铁长剑', '背包物品'],
    ['装备', '精铁长剑', '装备'],
    ['技能', '火球术', '技能'],
    ['技能', '血祭', '技能'],
  ])('%s里的%s只填入主角、分区、名称和要求，不写回楼层', async (tab, name, group) => {
    const wrapper = mountPanel();
    await wrapper
      .findAll('.cat-tabs button')
      .find((b) => b.text().startsWith(tab))!
      .trigger('click');
    await wrapper
      .findAll('.item-row')
      .find((r) => r.text().includes(name))!
      .trigger('click');
    await wrapper.get('.rewrite-btn').trigger('click');
    await wrapper.get('.rewrite-desc').setValue('  保留原有特性  ');
    expect(wrapper.get('.rewrite-confirm').text()).toContain('写入行动');
    await wrapper.get('.rewrite-confirm').trigger('click');
    expect(fixture.fill).toHaveBeenCalledExactlyOnceWith(
      '我想重铸主角「理查德」的' + group + '「' + name + '」。保留原有特性',
    );
    expect(fixture.edit).not.toHaveBeenCalled();
    expect(fixture.current.value.data.stat).toEqual(fixture.source);
    expect(wrapper.find('.rewrite-body').exists()).toBe(false);
    expect(wrapper.find('.remove-btn').exists()).toBe(false);
    expect(mockUi.toast).not.toHaveBeenCalled();
  });

  it.each(['切换条目', '切换楼层', '收起重铸', '关闭面板'])(
    '%s 会清空未确认的重铸要求',
    async (action) => {
      const wrapper = mountPanel();
      await wrapper.get('.rewrite-btn').trigger('click');
      await wrapper.get('.rewrite-desc').setValue('短剑改成长剑');
      if (action === '关闭面板') wrapper.unmount();
      else {
        if (action === '切换条目') await wrapper.findAll('.item-row')[1].trigger('click');
        else if (action === '切换楼层') fixture.current.value = { ...fixture.opening, id: '2' };
        else await wrapper.get('.rewrite-btn').trigger('click');
        await flushPromises();
        expect(wrapper.find('.rewrite-body').exists()).toBe(false);
        await wrapper.get('.rewrite-btn').trigger('click');
        expect(wrapper.get('textarea').element.value).toBe('');
      }
      expect(fixture.fill).not.toHaveBeenCalled();
      expect(fixture.edit).not.toHaveBeenCalled();
    },
  );
});

/**
 * 插件插槽 `panel.items.footer`（插件系统设计 §5.7）：每个贡献先是一颗入口按钮；
 * panel 形态打开后内联成 PluginSurface，随面板卸载一起关掉；window / overlay 形态交给游戏页图层。
 */
describe('ItemsPanel — 插件插槽 panel.items.footer', () => {
  it('没有贡献时不渲染插槽', () => {
    const wrapper = mountPanel();
    expect(wrapper.find('.plugin-footer').exists()).toBe(false);
  });

  it('只收 panel.items.footer 贡献：入口按钮文本插值，点了 openSurface', async () => {
    pluginEntriesFake.value = [
      pluginEntry({ slot: 'panel.items.footer', contributionId: 'appraise', label: '<i>鉴定</i>' }),
      pluginEntry({ slot: 'game.toolbar', contributionId: 'shop' }),
    ];
    const wrapper = mountPanel();
    const buttons = wrapper.findAll('[data-plugin-slot]');
    expect(buttons.map((b) => b.attributes('data-plugin-slot'))).toEqual(['shop/appraise']);
    expect(buttons[0].find('.plugin-footer-label').text()).toBe('<i>鉴定</i>');
    expect(buttons[0].find('.plugin-footer-label i').exists()).toBe(false);
    await buttons[0].trigger('click');
    expect(pluginRuntimeFake.openSurface).toHaveBeenCalledWith('shop', 'appraise');
  });

  it('入口按钮的图标只用宿主重编码的 PNG', () => {
    const png = 'data:image/png;base64,iVBORw0KGgo=';
    pluginEntriesFake.value = [pluginEntry({ slot: 'panel.items.footer', icon: png })];
    const wrapper = mountPanel();
    expect(wrapper.get('[data-plugin-slot="shop/main"] img').attributes('src')).toBe(png);
  });

  it('panel 形态已打开 → 内联 PluginSurface 并挂帧，卸载面板时关掉它', async () => {
    pluginEntriesFake.value = [
      pluginEntry({ slot: 'panel.items.footer', contributionId: 'appraise', surface: 'panel' }),
    ];
    pluginRuntimeFake.openSurfaces = [
      pluginSurface({ surfaceId: 's-panel', contributionId: 'appraise', mode: 'panel' }),
    ];
    const wrapper = mountPanel();
    await flushPromises();
    expect(wrapper.find('[data-plugin-slot]').exists()).toBe(false);
    const surface = wrapper.get('.plugin-footer .plugin-surface');
    expect(surface.classes()).toContain('ps-panel');
    expect(pluginRuntimeFake.mountFrameFor).toHaveBeenCalledWith('s-panel');

    wrapper.unmount();
    expect(pluginRuntimeFake.closeSurface).toHaveBeenCalledWith('s-panel');
  });

  it('window 形态开着时插槽仍显示入口按钮（窗口归游戏页图层），卸载面板不关它', () => {
    pluginEntriesFake.value = [
      pluginEntry({ slot: 'panel.items.footer', contributionId: 'appraise', surface: 'window' }),
    ];
    pluginRuntimeFake.openSurfaces = [
      pluginSurface({ surfaceId: 's-win', contributionId: 'appraise', mode: 'window' }),
    ];
    const wrapper = mountPanel();
    expect(wrapper.find('[data-plugin-slot="shop/appraise"]').exists()).toBe(true);
    expect(wrapper.find('.plugin-footer .plugin-surface').exists()).toBe(false);
    wrapper.unmount();
    expect(pluginRuntimeFake.closeSurface).not.toHaveBeenCalled();
  });
});
