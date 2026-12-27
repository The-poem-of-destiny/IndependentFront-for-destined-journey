/**
 * @vitest-environment jsdom
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import CommunityExtensionSettings from '../../../../src/ui/components/workshop/CommunityExtensionSettings.vue';
import { TURN_LIST } from '../../../../src/ui/lib/turn-route';

const h = vi.hoisted(() => ({
  ui: {
    turnSaveId: null as string | null,
    currentView: 'extensions' as string,
    viewHistory: undefined as string[] | undefined,
  },
  beautifier: { userRules: [] as any[] },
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

vi.mock('../../../../src/ui/stores/ui-store', () => ({ useUIStore: () => h.ui }));
vi.mock('../../../../src/ui/stores/beautifier-store', () => ({
  useBeautifierStore: () => h.beautifier,
}));
vi.mock('../../../../src/ui/stores/plugin-store', () => ({ usePluginStore: () => h.plugins }));
vi.mock('../../../../src/ui/stores/workshop-store', () => ({ useWorkshopStore: () => h.workshop }));
vi.mock('../../../../src/ui/stores/worldbook-store', () => ({
  useWorldBookStore: () => h.worldbooks,
}));

beforeEach(() => {
  vi.clearAllMocks();
  h.plugins.activeFloorId = null;
  h.ui.turnSaveId = null;
  h.ui.currentView = 'extensions';
  h.ui.viewHistory = undefined;
  h.beautifier.userRules = [];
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

  it('游戏中进入优先配置当前档，首页进入默认选最近的档', async () => {
    h.plugins.floorSaves.push({ saveId: 'save-2', name: '旅途二', workshopEntries: [] });
    const home = mount(CommunityExtensionSettings);
    await flushPromises();
    expect(home.get('select').element.value).toBe('save-2');
    home.unmount();
    h.ui.turnSaveId = 'save-1';
    const game = mount(CommunityExtensionSettings);
    await flushPromises();
    expect(game.get('select').element.value).toBe('save-1');
  });

  it('读取失败时不展示过期的存档选择，重试成功后再允许勾选', async () => {
    h.plugins.loadFloorSaves.mockRejectedValueOnce(new Error('读取失败'));
    const wrapper = mount(CommunityExtensionSettings);
    await flushPromises();
    expect(wrapper.get('[role="alert"]').text()).toContain('读取存档失败');
    expect(wrapper.find('select').exists()).toBe(false);
    expect(wrapper.find('input').exists()).toBe(false);
    await wrapper.get('button').trigger('click');
    await flushPromises();
    expect(wrapper.get('select').element.value).toBe('save-1');
    expect(wrapper.find('[role="alert"]').exists()).toBe(false);
  });

  it('已启用的纯美化项目可独立关闭', async () => {
    h.worldbooks.books = [];
    h.beautifier.userRules = [{ id: 'workshop-rule:p1:r' }];
    h.plugins.floorSaves[0].workshopEntries = [{ uid: 'workshop:p1' }];
    const wrapper = mount(CommunityExtensionSettings);
    await flushPromises();
    expect(wrapper.text()).toContain('仅美化规则');
    await wrapper.get('input[type="checkbox"]').setValue(false);
    expect(h.plugins.setWorkshopEntries).toHaveBeenCalledWith('save-1', []);
  });

  it('勾选项目时只为指定存档保存项目引用，不复制世界书正文', async () => {
    const wrapper = mount(CommunityExtensionSettings);
    await flushPromises();

    await wrapper.get('input[type="checkbox"]').setValue(true);
    await flushPromises();

    expect(h.plugins.setWorkshopEntries).toHaveBeenCalledWith('save-1', [
      {
        uid: 'workshop:p1',
        name: '社区扩展一',
        keys: [],
        order: 0,
      },
    ]);
  });

  it('没有存档时显示空态而不是不可解释的禁用列表', async () => {
    h.plugins.floorSaves = [];
    const wrapper = mount(CommunityExtensionSettings);
    await flushPromises();
    expect(wrapper.text()).toContain('尚无可配置的存档');
    expect(wrapper.find('select').exists()).toBe(false);
  });

  it('没装社区扩展时指引进入工坊', async () => {
    h.workshop.projects = [];
    const wrapper = mount(CommunityExtensionSettings);
    await flushPromises();
    expect(wrapper.text()).toContain('尚未安装社区扩展');
    expect(wrapper.text()).toContain('可进入创意工坊');
  });

  it('启用说明如实描述勾选与不勾选的效果，不再提已删除的 Agent 世界书可见性（W-02）', async () => {
    const wrapper = mount(CommunityExtensionSettings);
    await flushPromises();
    const note = wrapper.get('.wk-note').text();
    expect(note).toContain('按条目开关和关键词');
    expect(note).toContain('仅含美化规则的项目也能启用');
    expect(note).toContain('不加载远程图片');
    expect(note).toContain('未勾选的扩展不参与');
    expect(note).toContain('不运行项目脚本');
    expect(note).not.toContain('可见性');
    expect(note).not.toContain('Agent');
  });

  it('P1-9: 展示本机未安装的已启用扩展提示，切换其他扩展时保留未安装引用（含工坊命定核心）', async () => {
    const missingCore = { uid: 'workshop:missing-core', name: '未装命定核心', keys: [], order: 0 };
    h.plugins.floorSaves[0].workshopEntries = [missingCore];
    const wrapper = mount(CommunityExtensionSettings);
    await flushPromises();

    const notice = wrapper.get('[data-test="missing-workshop-notice"]').text();
    expect(notice).toContain('未装命定核心');
    expect(notice).toContain('missing-core');

    await wrapper.get('input[type="checkbox"]').setValue(true);
    await flushPromises();

    expect(h.plugins.setWorkshopEntries).toHaveBeenCalledWith('save-1', [
      missingCore,
      {
        uid: 'workshop:p1',
        name: '社区扩展一',
        keys: [],
        order: 0,
      },
    ]);
  });

  it('P1-3: turnSaveId 为 TURN_LIST 或来自创角页时忽略伪/旧档 ID 并正确回退', async () => {
    h.plugins.floorSaves.push({ saveId: 'save-2', name: '旅途二', workshopEntries: [] });
    h.plugins.activeFloorId = 'save-1';
    h.ui.turnSaveId = TURN_LIST;

    const fromList = mount(CommunityExtensionSettings);
    await flushPromises();
    expect(fromList.get('select').element.value).toBe('save-1');
    fromList.unmount();

    h.plugins.activeFloorId = null;
    h.ui.turnSaveId = 'save-1';
    h.ui.viewHistory = ['turn', 'create'];
    h.ui.currentView = 'extensions';
    const fromCreate = mount(CommunityExtensionSettings);
    await flushPromises();
    // 来自创角向导，忽略暂存的上一局 save-1，回退到最近存档 save-2
    expect(fromCreate.get('select').element.value).toBe('save-2');
    fromCreate.unmount();
  });
});
