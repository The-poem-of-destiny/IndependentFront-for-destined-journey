/**
 * CreateStepDestinyCore — 命定核心步骤同屏承载「两条并列轴」
 *
 * 这一步曾只管命定核心单选，工坊项目多选挂在下一步（角色启用）。挪到同屏是因为
 * 工坊项目可能自带自己的命定核心，与内置那枚撞车 —— D12 明确**不做冲突拦截**
 * （tags 是上游自由文本，猜必误伤），改由用户对照两边自行判断，那就必须让两边
 * 出现在同一屏。所以本文件盯的是「同屏」与「两轴不可混淆」，不是像素。
 *
 * store mock 用 reactive: 裸对象会切断响应式链，"勾选后卡片变 checked" 那条
 * 断言会变得恒真/恒假，测不出东西。
 *
 * @vitest-environment jsdom
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { mount } from '@vue/test-utils';
import { reactive } from 'vue';
import CreateStepDestinyCore from '../../../../src/ui/components/create/CreateStepDestinyCore.vue';
import type { WorkshopEnableOption } from '../../../../src/ui/lib/workshop-enable';

let mockCreate: any;
vi.mock('../../../../src/ui/lib/turn-route', () => ({
  turnCardEnabled: true,
  turnSource: 'pinned',
}));

vi.mock('../../../../src/ui/stores/create-store', () => ({
  useCreateStore: () => mockCreate,
}));

function makeOption(over: Partial<WorkshopEnableOption> = {}): WorkshopEnableOption {
  return {
    projectId: 'p1',
    name: '维拉的旅途',
    description: '一个社区角色包',
    authorName: '作者A',
    version: '1.2.0',
    tags: ['角色', '命定核心'],
    entryUids: ['workshop.p1:creative_workshop/first', 'workshop.p1:creative_workshop/second'],
    ...over,
  };
}

beforeEach(() => {
  mockCreate = reactive({
    dlcGroups: [{ type: '角色' }, { type: '事件' }],
    enabledDlc: [{ type: '事件' }],
    systemCoreEntries: [
      { uid: 'fated:system_core/sword', name: '剑之魂', content: '一柄剑的低语。' },
      { uid: 'fated:system_core/book', name: '书之灵', content: '无尽书库的守门人。' },
    ],
    selectedSystemCoreEntryUid: null as string | null,
    get selectedSystemCoreEntry() {
      return (
        this.systemCoreEntries.find((e: any) => e.uid === this.selectedSystemCoreEntryUid) ?? null
      );
    },
    selectSystemCoreEntry(uid: string | null) {
      mockCreate.selectedSystemCoreEntryUid = uid;
      if (uid !== null) mockCreate.selectedWorkshopCoreProjectId = null;
    },

    workshopOptions: [makeOption()] as WorkshopEnableOption[],
    // 组件按「是不是标了『系统』」把项目分到两条轴上，与真 store 同一条判据
    get workshopSystemOptions() {
      return this.workshopOptions.filter((o: WorkshopEnableOption) => o.tags.includes('系统'));
    },
    get workshopExtraOptions() {
      return this.workshopOptions.filter((o: WorkshopEnableOption) => !o.tags.includes('系统'));
    },
    selectedWorkshopCoreProjectId: null as string | null,
    selectWorkshopCore(projectId: string | null) {
      mockCreate.selectedWorkshopCoreProjectId = projectId;
      if (projectId !== null) mockCreate.selectedSystemCoreEntryUid = null;
    },
    enabledWorkshopProjectIds: new Set<string>(),
    toggleWorkshopProject(projectId: string) {
      const next = new Set(mockCreate.enabledWorkshopProjectIds);
      if (next.has(projectId)) next.delete(projectId);
      else next.add(projectId);
      mockCreate.enabledWorkshopProjectIds = next;
    },

    coreCatalogStatus: 'loaded',
    get coreCandidateCount() {
      return this.systemCoreEntries.length + this.workshopSystemOptions.length;
    },
    get coreRequired() {
      return !(this.coreCatalogStatus === 'loaded' && this.coreCandidateCount === 0);
    },
    loadWorldBookEntries: vi.fn(),

    // CreateStepCharacters 需要的最小面
    characterEntries: [{ uid: 'fated:character/lina', name: '莉娜', content: '旅店老板。' }],
    enabledCharacterEntryUids: new Set<string>(),
    toggleCharacterEntry: vi.fn(),
  });
});

describe('CreateStepDestinyCore — 工坊项目与命定核心同屏', () => {
  it('按建档草稿汇总 DLC，两个入口各自打开对应弹窗', async () => {
    const wrapper = mount(CreateStepDestinyCore);
    expect(wrapper.get('.world-card').text()).toMatch(/角色 0.*事件 1.*扩展 0/);
    await wrapper.get('.world-card').trigger('click');
    await wrapper.get('.workshop-link').trigger('click');
    expect(wrapper.emitted('open-dlc')).toHaveLength(1);
    expect(wrapper.emitted('open-workshop')).toHaveLength(1);
  });

  it('只预览实际文本，折叠后保留第六项以外的已选核心和焦点入口', async () => {
    mockCreate.systemCoreEntries = Array.from({ length: 8 }, (_, i) => ({
      uid: 'item' + i,
      name: '命定系统-旅人' + i + '(作者)',
      content: '<% const hidden = 1 > 0; %>\n定义: 旧旅人',
    }));
    const wrapper = mount(CreateStepDestinyCore);
    expect(wrapper.findAll('.core-grid .core-row')).toHaveLength(6);
    expect(wrapper.text()).not.toContain('hidden');
    expect(wrapper.text()).toContain('旧旅人');
    await wrapper.get('.list-toggle').trigger('click');
    await wrapper.get('[data-core-key="b:item7"]').trigger('click');
    await wrapper.get('.list-toggle').trigger('click');
    expect(wrapper.findAll('.core-grid .core-row')).toHaveLength(7);
    expect(wrapper.get('[data-core-key="b:item7"]').attributes('tabindex')).toBe('0');
    expect(mockCreate.selectedSystemCoreEntry.name).toBe('命定系统-旅人7(作者)');
  });

  it('工坊项目区在命定核心步骤可见', () => {
    const wrapper = mount(CreateStepDestinyCore);
    expect(wrapper.findComponent({ name: 'WorkshopEnableList' }).exists()).toBe(true);
    expect(wrapper.find('.wk-card').exists()).toBe(true);
    expect(wrapper.text()).toContain('维拉的旅途');
  });

  it('工坊项目可勾选，勾完卡片进入 checked 态', async () => {
    const wrapper = mount(CreateStepDestinyCore);
    const box = wrapper.find('.wk-card input[type="checkbox"]');

    expect(wrapper.find('.wk-card').classes()).not.toContain('checked');
    await box.trigger('change');

    expect(mockCreate.enabledWorkshopProjectIds.has('p1')).toBe(true);
    expect(wrapper.find('.wk-card').classes()).toContain('checked');
  });

  it('★ 两条轴并列且不可混淆: 核心是 radio 单选，工坊是 checkbox 多选', () => {
    const wrapper = mount(CreateStepDestinyCore);

    // 两个分区标题各自带明确的单选/多选徽标
    const labels = wrapper.findAll('.axis-label').map((n) => n.text());
    expect(labels).toHaveLength(2);
    expect(labels[0]).toContain('命定核心');
    expect(labels[0]).toContain('单选');
    expect(labels[1]).toContain('工坊项目');
    expect(labels[1]).toContain('多选');

    // 命定核心行是 radio；工坊项目一个都不在核心候选列表里
    expect(wrapper.findAll('.core-list [role="radio"]')).toHaveLength(2);
    expect(wrapper.find('.core-list').text()).not.toContain('维拉的旅途');
    expect(wrapper.findAll('.core-list input[type="checkbox"]')).toHaveLength(0);
  });

  it('勾工坊项目不会占用命定核心那个单选槽', async () => {
    const wrapper = mount(CreateStepDestinyCore);
    await wrapper.find('.wk-card input[type="checkbox"]').trigger('change');
    expect(mockCreate.selectedSystemCoreEntryUid).toBeNull();
  });

  it('命定核心单选照旧可用（没被工坊区挤坏）', async () => {
    const wrapper = mount(CreateStepDestinyCore);
    await wrapper.findAll('.core-row-body')[1].trigger('click');
    expect(mockCreate.selectedSystemCoreEntryUid).toBe('fated:system_core/book');
    expect(wrapper.find('.selected-detail').text()).toContain('书之灵');
  });

  it('未安装工坊项目时给空态，不是一片空白', () => {
    mockCreate.workshopOptions = [];
    const wrapper = mount(CreateStepDestinyCore);
    expect(wrapper.find('.empty-tab').text()).toContain('工坊项目');
  });

  it('★ 标了「系统」的工坊项目进核心单选名单，不进下方多选区', () => {
    // 此前它混在多选区里：选中既过不了本步的必选闸门（按钮永远不亮，也没有提示），
    // 语义上也说不通 —— 两个命定核心同时生效，设定直接打架。
    mockCreate.workshopOptions = [
      makeOption(),
      makeOption({ projectId: 'sys1', name: '异界律令', tags: ['系统'] }),
    ];
    const wrapper = mount(CreateStepDestinyCore);

    // 它以 radio 身份出现在核心名单里
    expect(wrapper.find('.core-list').text()).toContain('异界律令');
    // 而多选区里没有它（否则同屏出现两次，勾哪个都过不了闸门）
    expect(wrapper.find('.workshop-enable-list').text()).not.toContain('异界律令');
    expect(wrapper.find('.workshop-enable-list').text()).toContain('维拉的旅途');
  });

  it('★ 选工坊核心会顶掉内置核心 —— 命定核心只有一枚', async () => {
    mockCreate.workshopOptions = [
      makeOption({ projectId: 'sys1', name: '异界律令', tags: ['系统'] }),
    ];
    const wrapper = mount(CreateStepDestinyCore);

    mockCreate.selectSystemCoreEntry('fated:system_core/sword');
    expect(mockCreate.selectedSystemCoreEntryUid).toBe('fated:system_core/sword');

    const row = wrapper.findAll('.core-row-workshop .core-row-body')[0];
    await row.trigger('click');
    expect(mockCreate.selectedWorkshopCoreProjectId).toBe('sys1');
    expect(mockCreate.selectedSystemCoreEntryUid).toBeNull();
  });
});

describe('CreateStepDestinyCore — 名单加载三态', () => {
  it('加载中显示加载提示', () => {
    mockCreate.coreCatalogStatus = 'loading';
    mockCreate.systemCoreEntries = [];
    const wrapper = mount(CreateStepDestinyCore);
    expect(wrapper.find('.core-loading').text()).toContain('正在加载');
  });

  it('加载失败显示错误与重试按钮，点击重新加载', async () => {
    mockCreate.coreCatalogStatus = 'failed';
    mockCreate.systemCoreEntries = [];
    const wrapper = mount(CreateStepDestinyCore);
    expect(wrapper.find('[role="alert"]').text()).toContain('加载失败');
    const retry = wrapper
      .findAllComponents({ name: 'AppButton' })
      .find((b) => b.text() === '重试')!;
    retry.vm.$emit('click');
    expect(mockCreate.loadWorldBookEntries).toHaveBeenCalledTimes(1);
    expect(wrapper.find('.axis-label').text()).toContain('必选');
  });

  it('加载成功但没有任何核心候选 → 空态说明可直接下一步，徽标改为可跳过', () => {
    mockCreate.systemCoreEntries = [];
    mockCreate.workshopOptions = [];
    const wrapper = mount(CreateStepDestinyCore);
    expect(wrapper.find('.core-empty').text()).toContain('当前内容包未提供命定核心');
    expect(wrapper.find('.axis-label').text()).toContain('可跳过');
    expect(wrapper.text()).not.toContain('正在加载');
  });

  it('有候选时不显示任何状态提示', () => {
    const wrapper = mount(CreateStepDestinyCore);
    expect(wrapper.find('.core-loading').exists()).toBe(false);
  });
});

describe('CreateStepDestinyCore — 键盘可达（C-19）', () => {
  it('名单是带 aria-label 的 radiogroup，aria-checked 反映选中', async () => {
    const wrapper = mount(CreateStepDestinyCore);
    const group = wrapper.find('.core-list');
    expect(group.attributes('role')).toBe('radiogroup');
    expect(group.attributes('aria-label')).toBe('命定核心');
    mockCreate.selectSystemCoreEntry('fated:system_core/book');
    await wrapper.vm.$nextTick();
    const radios = wrapper.findAll('[role="radio"]');
    expect(radios.map((r) => r.attributes('aria-checked'))).toEqual(['false', 'true']);
  });

  it('可聚焦的 radio 行本身响应回车与空格', async () => {
    const wrapper = mount(CreateStepDestinyCore);
    const radios = wrapper.findAll('[role="radio"]');
    await radios[1].trigger('keydown', { key: 'Enter' });
    expect(mockCreate.selectedSystemCoreEntryUid).toBe('fated:system_core/book');
    await radios[0].trigger('keydown', { key: ' ' });
    expect(mockCreate.selectedSystemCoreEntryUid).toBe('fated:system_core/sword');
  });

  it('roving tabindex：未选中时第一项可 Tab，选中后只有选中项可 Tab', async () => {
    const wrapper = mount(CreateStepDestinyCore);
    let radios = wrapper.findAll('[role="radio"]');
    expect(radios.map((r) => r.attributes('tabindex'))).toEqual(['0', '-1']);
    mockCreate.selectSystemCoreEntry('fated:system_core/book');
    await wrapper.vm.$nextTick();
    radios = wrapper.findAll('[role="radio"]');
    expect(radios.map((r) => r.attributes('tabindex'))).toEqual(['-1', '0']);
  });

  it('方向键在组内移动并选中，跨内置与工坊核心、首尾循环', async () => {
    mockCreate.workshopOptions = [
      makeOption({ projectId: 'sys1', name: '异界律令', tags: ['系统'] }),
    ];
    const wrapper = mount(CreateStepDestinyCore, { attachTo: document.body });
    const radios = () => wrapper.findAll('[role="radio"]');

    await radios()[0].trigger('keydown', { key: 'ArrowDown' });
    expect(mockCreate.selectedSystemCoreEntryUid).toBe('fated:system_core/book');
    await radios()[1].trigger('keydown', { key: 'ArrowDown' });
    expect(mockCreate.selectedWorkshopCoreProjectId).toBe('sys1');
    expect(mockCreate.selectedSystemCoreEntryUid).toBeNull();
    await radios()[2].trigger('keydown', { key: 'ArrowDown' });
    expect(mockCreate.selectedSystemCoreEntryUid).toBe('fated:system_core/sword');
    await radios()[0].trigger('keydown', { key: 'ArrowUp' });
    expect(mockCreate.selectedWorkshopCoreProjectId).toBe('sys1');
    await wrapper.vm.$nextTick();
    expect(document.activeElement).toBe(radios()[2].element);
    wrapper.unmount();
  });

  it('行内的展开按钮按回车不会触发选择', async () => {
    const wrapper = mount(CreateStepDestinyCore);
    await wrapper.find('.core-chevron').trigger('keydown', { key: 'Enter' });
    expect(mockCreate.selectedSystemCoreEntryUid).toBeNull();
  });
});
