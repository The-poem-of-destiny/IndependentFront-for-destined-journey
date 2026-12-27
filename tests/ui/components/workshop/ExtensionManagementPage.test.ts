/**
 * @vitest-environment jsdom
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import ExtensionManagementPage from '../../../../src/ui/components/workshop/ExtensionManagementPage.vue';

const global = {
  stubs: {
    CommunityExtensionSettings: { template: '<div data-testid="community-settings" />' },
    InstalledExtensionList: { template: '<div data-testid="installed-list" />' },
    PluginManagerSection: { template: '<div data-testid="plugin-manager" />' },
  },
};

const h = vi.hoisted(() => ({
  ui: {
    navigate: vi.fn(),
    back: vi.fn(),
  },
  workshop: {
    ready: true,
    initError: '',
    projects: [{ id: 'p1' }, { id: 'p2' }] as Array<{ id: string }>,
    init: vi.fn(async () => {}),
  },
}));

vi.mock('../../../../src/ui/stores/ui-store', () => ({ useUIStore: () => h.ui }));
vi.mock('../../../../src/ui/stores/workshop-store', () => ({ useWorkshopStore: () => h.workshop }));

beforeEach(() => {
  vi.clearAllMocks();
  h.workshop.ready = true;
  h.workshop.initError = '';
  h.workshop.init.mockImplementation(async () => {});
  h.workshop.projects = [{ id: 'p1' }, { id: 'p2' }];
});

describe('ExtensionManagementPage', () => {
  it('原版扩展占位卡已换成插件管理一节', () => {
    const wrapper = mount(ExtensionManagementPage, { global });

    expect(wrapper.get('h2').text()).toBe('扩展管理');
    expect(wrapper.text()).toContain('插件管理');
    expect(wrapper.find('[data-testid="plugin-manager"]').exists()).toBe(true);
    expect(wrapper.find('.extension-card-placeholder').exists()).toBe(false);
  });

  it.each([0, 2])('已安装 %i 项时可以从扩展管理进入创意工坊', async (count) => {
    h.workshop.projects = h.workshop.projects.slice(0, count);
    const wrapper = mount(ExtensionManagementPage, { global });
    const card = wrapper.get('[data-testid="workshop-entry"]');
    expect(wrapper.text()).toContain('世界与核心');
    expect(card.text()).toContain('社区源');
    expect(card.text()).toContain(`已安装 ${count} 项`);
    expect(card.text()).not.toContain('暂未开放');
    const enter = card.get('button');
    expect(enter.text()).toContain('进入创意工坊');
    await enter.trigger('click');
    expect(h.ui.navigate).toHaveBeenCalledWith('workshop');
  });

  it('返回动作交给多层页面历史', async () => {
    const wrapper = mount(ExtensionManagementPage, { global });
    await wrapper.get('header button').trigger('click');
    expect(h.ui.back).toHaveBeenCalledWith('home');
  });

  it('把社区扩展启用设置放在扩展管理页', () => {
    const wrapper = mount(ExtensionManagementPage, { global });
    expect(wrapper.find('[data-testid="community-settings"]').exists()).toBe(true);
  });

  it('装过社区扩展时显示已安装列表（W-01）', () => {
    const wrapper = mount(ExtensionManagementPage, { global });
    expect(wrapper.find('[data-testid="installed-list"]').exists()).toBe(true);
  });

  it('没有安装任何社区扩展时不显示已安装列表', () => {
    h.workshop.projects = [];
    const wrapper = mount(ExtensionManagementPage, { global });
    expect(wrapper.find('[data-testid="installed-list"]').exists()).toBe(false);
  });

  it('读取尚未完成时不显示已安装列表', () => {
    h.workshop.ready = false;
    const wrapper = mount(ExtensionManagementPage, { global });
    expect(wrapper.text()).toContain('正在读取已安装项目');
    expect(wrapper.find('[data-testid="installed-list"]').exists()).toBe(false);
  });

  it('workshop.init() 失败时显示错误态并可重试，而不是一直停在读取中', async () => {
    h.workshop.ready = false;
    h.workshop.initError = '数据库不可用';
    h.workshop.init.mockImplementation(async () => {
      throw new Error('数据库不可用');
    });
    const wrapper = mount(ExtensionManagementPage, { global });
    await flushPromises();

    expect(wrapper.text()).not.toContain('正在读取已安装项目');
    expect(wrapper.text()).toContain('已安装项目读取失败');
    const alert = wrapper.get('[data-testid="workshop-init-error"]');
    expect(alert.text()).toContain('数据库不可用');

    const retry = alert.findAll('button').find((b) => b.text().includes('重试'));
    expect(retry).toBeTruthy();
    await retry!.trigger('click');
    await flushPromises();
    expect(h.workshop.init).toHaveBeenCalledTimes(2);
  });
});
