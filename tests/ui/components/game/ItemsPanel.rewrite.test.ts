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

describe('ItemsPanel — 重铸', () => {
  it('按持有者和原卡完整数据发送一次重铸，保留旧楼、同名装备、数量和未改字段，品质重排后列表与详情仍选中背包目标', async () => {
    const wrapper = mountPanel();
    const potion = wrapper.findAll('.item-row').find((row) => row.text().includes('生命药水'))!;
    await potion.trigger('click');
    expect(wrapper.get('.d-desc').text()).toBe('回血药水');
    await wrapper.get('.rewrite-btn').trigger('click');
    expect(wrapper.find('.rewrite-body').exists()).toBe(true);
    await wrapper.get('.rewrite-desc').setValue('  生命药水效果不对，应该回 50 HP  ');
    fixture.ask.mockResolvedValueOnce(
      JSON.stringify({ 描述: '强效药水', 品质: '史诗', 效果: { 恢复: '生命值+50' } }),
    );
    await wrapper.get('.rewrite-confirm').trigger('click');
    await flushPromises();
    expect(fixture.ask).toHaveBeenCalledOnce();
    expect(fixture.request()).toEqual({
      持有者: '理查德',
      等级: 8,
      职业: ['术士'],
      生命层级: '英雄',
      名称: '生命药水',
      分区: '背包',
      当前条目: fixture.source.主角.背包.生命药水,
      重铸要求: '生命药水效果不对，应该回 50 HP',
    });
    expect(fixture.edit).toHaveBeenCalledOnce();
    expect(fixture.current.value.parentId).toBe('0');
    expect(fixture.data().主角.背包.生命药水).toMatchObject({
      数量: 3,
      类型: '消耗品',
      效果: { 恢复: '生命值+50' },
    });
    expect(fixture.source.主角.背包.生命药水.描述).toBe('回血药水');
    expect(wrapper.findAll('.item-row')[0].classes()).toContain('selected');
    expect(wrapper.get('.item-row.selected').text()).toContain('生命药水');
    expect(wrapper.get('.d-name').text()).toBe('生命药水');
    expect(wrapper.get('.d-desc').text()).toBe('强效药水');
    expect(wrapper.get('.fx-desc').text()).toBe('生命值+50');
    expect(wrapper.find('.rewrite-body').exists()).toBe(false);
    expect(mockUi.toast).toHaveBeenCalledWith(expect.stringContaining('生命药水'), 'success');
  });
  it('重铸修改了类型时退出失效筛选，列表与详情继续选中同一件物品', async () => {
    const wrapper = mountPanel();
    await wrapper
      .findAll('.filter-bar button')
      .find((b) => b.text() === '消耗品')!
      .trigger('click');
    expect(wrapper.findAll('.item-row')).toHaveLength(1);
    fixture.ask.mockResolvedValueOnce(JSON.stringify({ 类型: '材料' }));
    await wrapper.get('.rewrite-btn').trigger('click');
    await wrapper.get('.rewrite-confirm').trigger('click');
    await flushPromises();
    expect(wrapper.get('.filter-bar .active').text()).toBe('全部');
    expect(wrapper.get('.item-row.selected').text()).toContain('生命药水');
    expect(wrapper.get('.item-row.selected .i-tag').text()).toBe('材料');
    expect(wrapper.get('.d-name').text()).toBe('生命药水');
    expect(mockUi.toast).toHaveBeenCalledWith(expect.stringContaining('生命药水'), 'success');
  });
  it('装备读取实际位置、效果和标签，不误改同名背包物品', async () => {
    const wrapper = mountPanel();
    await wrapper.findAll('.cat-tabs button')[1].trigger('click');
    await wrapper.get('.rewrite-btn').trigger('click');
    await wrapper.get('.rewrite-confirm').trigger('click');
    await flushPromises();
    expect(fixture.request()).toMatchObject({
      分区: '装备',
      名称: '精铁长剑',
      当前条目: fixture.source.主角.装备.精铁长剑,
      重铸要求: '',
    });
    expect(fixture.data().主角.装备.精铁长剑).toEqual({
      ...fixture.source.主角.装备.精铁长剑,
      描述: '重铸后的描述',
    });
    expect(fixture.data().主角.背包.精铁长剑.描述).toBe('备用剑');
    expect(wrapper.get('.d-desc').text()).toBe('重铸后的描述');
  });
  it.each(['火球术', '血祭'] as const)(
    '技能 %s 按原文传递数值或自由文本消耗、效果和类型，允许修改消耗',
    async (name) => {
      const wrapper = mountPanel();
      await wrapper.findAll('.cat-tabs button')[2].trigger('click');
      await wrapper
        .findAll('.item-row')
        .find((r) => r.text().includes(name))!
        .trigger('click');
      await wrapper.get('.rewrite-btn').trigger('click');
      fixture.ask.mockResolvedValueOnce(JSON.stringify({ 消耗: '两枚魂石' }));
      await wrapper.get('.rewrite-confirm').trigger('click');
      await flushPromises();
      expect(fixture.request()).toMatchObject({
        分区: '技能',
        名称: name,
        当前条目: fixture.source.主角.技能[name],
      });
      expect(fixture.data().主角.技能[name]).toEqual({
        ...fixture.source.主角.技能[name],
        消耗: '两枚魂石',
      });
      expect(wrapper.get('.detail').text()).toContain('两枚魂石');
    },
  );
  it('回复格式错误时保留旧数据、说明与重试入口', async () => {
    const wrapper = mountPanel();
    fixture.ask.mockResolvedValueOnce('不合规回复');
    await wrapper.get('.rewrite-btn').trigger('click');
    await wrapper.get('.rewrite-desc').setValue('需要增加攻击力');
    await wrapper.get('.rewrite-confirm').trigger('click');
    await flushPromises();
    expect(mockUi.toast).toHaveBeenCalledWith(expect.stringContaining('不是有效的 JSON'), 'error');
    expect(fixture.edit).not.toHaveBeenCalled();
    expect(fixture.current.value).toBe(fixture.opening);
    expect(wrapper.get('textarea').element.value).toEqual('需要增加攻击力');
    await wrapper.get('.rewrite-confirm').trigger('click');
    await flushPromises();
    expect(fixture.edit).toHaveBeenCalledOnce();
  });
  it.each(['切换条目', '取消重铸', '关闭面板'])('%s 会中止请求，忽略迟到回复', async (action) => {
    const wrapper = mountPanel();
    let resolve!: (text: string) => void;
    fixture.ask.mockImplementationOnce(
      () =>
        new Promise((done) => {
          resolve = done;
        }),
    );
    await wrapper.get('.rewrite-btn').trigger('click');
    await wrapper.get('.rewrite-confirm').trigger('click');
    expect(wrapper.get('.rewrite-confirm').attributes('disabled')).toBeDefined();
    if (action === '关闭面板') wrapper.unmount();
    else {
      if (action === '切换条目') await wrapper.findAll('.item-row')[1].trigger('click');
      else await wrapper.get('.rewrite-btn').trigger('click');
      expect(wrapper.find('.rewrite-body').exists()).toBe(false);
    }
    expect(fixture.ask.mock.calls[0][2]?.aborted).toBe(true);
    resolve(JSON.stringify({ 描述: '迟到的回复' }));
    await flushPromises();
    expect(fixture.edit).not.toHaveBeenCalled();
    expect(mockUi.toast).not.toHaveBeenCalled();
  });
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
