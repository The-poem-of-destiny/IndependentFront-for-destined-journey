/**
 * @vitest-environment jsdom
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import CommunityExtensionSettings from '../../../../src/ui/components/workshop/CommunityExtensionSettings.vue';

const h = vi.hoisted(() => ({
  plugins: {
    activeFloorId: null as string | null,
    floorSaves: [] as any[],
    loadFloorSaves: vi.fn(async () => {}),
    setWorkshopEntries: vi.fn(async () => true),
  },
  workshop: {
    projects: [] as any[],
    init: vi.fn(async () => {}),
  },
  worldbooks: {
    books: [] as any[],
    init: vi.fn(async () => {}),
  },
}));

vi.mock('../../../../src/ui/stores/plugin-store', () => ({ usePluginStore: () => h.plugins }));
vi.mock('../../../../src/ui/stores/workshop-store', () => ({ useWorkshopStore: () => h.workshop }));
vi.mock('../../../../src/ui/stores/worldbook-store', () => ({
  useWorldBookStore: () => h.worldbooks,
}));

beforeEach(() => {
  vi.clearAllMocks();
  h.plugins.activeFloorId = null;
  h.plugins.floorSaves = [
    {
      saveId: 'save-1',
      name: '旅途一',
      workshopEntries: [],
    },
  ];
  h.workshop.projects = [
    {
      id: 'p1',
      name: '社区扩展一',
      description: '测试扩展',
      authorName: '作者',
      installedVersion: '1.0.0',
      tags: ['扩展'],
    },
  ];
  h.worldbooks.books = [
    {
      id: 'workshop:p1',
      partition: 'creative_workshop',
      entries: [
        {
          uid: 'workshop.p1:creative_workshop/first',
          content: '外部资料',
          name: '第一条',
          key: ['测试'],
        },
        { uid: 'workshop.p1:creative_workshop/second' },
      ],
    },
  ];
});

describe('CommunityExtensionSettings', () => {
  it('默认选择最近存档并显示已安装社区扩展', async () => {
    const wrapper = mount(CommunityExtensionSettings);
    await flushPromises();

    expect(wrapper.get('select').element.value).toBe('save-1');
    expect(wrapper.text()).toContain('社区扩展一');
    expect(wrapper.text()).toContain('启用状态按存档分别保存');
  });

  it('勾选项目时只为指定存档保存该项目的文本条目', async () => {
    const wrapper = mount(CommunityExtensionSettings);
    await flushPromises();

    await wrapper.get('input[type="checkbox"]').setValue(true);
    await flushPromises();

    expect(h.plugins.setWorkshopEntries).toHaveBeenCalledWith('save-1', [
      {
        uid: 'workshop.p1:creative_workshop/first',
        name: '第一条',
        keys: ['测试'],
        order: 0,
        content: '外部资料',
      },
      { uid: 'workshop.p1:creative_workshop/second', name: '', keys: [], order: 0, content: '' },
    ]);
  });

  it('没有存档时显示空态而不是不可解释的禁用列表', async () => {
    h.plugins.floorSaves = [];
    const wrapper = mount(CommunityExtensionSettings);
    await flushPromises();
    expect(wrapper.text()).toContain('尚无可配置的存档');
    expect(wrapper.find('select').exists()).toBe(false);
  });

  it('没装社区扩展时的空态不把人引向锁定的创意工坊（W-02）', async () => {
    h.workshop.projects = [];
    const wrapper = mount(CommunityExtensionSettings);
    await flushPromises();
    expect(wrapper.text()).toContain('尚未安装社区扩展');
    expect(wrapper.text()).toContain('创意工坊暂未开放');
    expect(wrapper.text()).not.toContain('可进入创意工坊');
  });

  it('启用说明如实描述勾选与不勾选的效果，不再提已删除的 Agent 世界书可见性（W-02）', async () => {
    const wrapper = mount(CommunityExtensionSettings);
    await flushPromises();
    const note = wrapper.get('.wk-note').text();
    expect(note).toContain('勾选：该扩展的世界书条目和美化规则在本存档生效');
    expect(note).toContain('未勾选的扩展就完全不参与');
    expect(note).not.toContain('可见性');
    expect(note).not.toContain('Agent');
  });
});
