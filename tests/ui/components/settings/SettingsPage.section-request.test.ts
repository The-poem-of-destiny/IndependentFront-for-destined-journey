/**
 * 设置页分区跳转请求 —— 已在设置页时同样立即生效（UIL-06）
 *
 * 修的 bug：`requestedSettingsSection` 只在设置页挂载时消费一次。人已经在设置页里，
 * 限流弹窗「去 API 设置」、内容横幅「管理 Discord 授权」这类入口点了没反应，
 * 请求却一直滞留，下一次从游戏菜单进设置页时把人劫持到那个旧分区。
 *
 * 各分区子组件全部替身（它们各自的启动逻辑与本题无关），ui-store 用真身。
 *
 * @vitest-environment jsdom
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { defineComponent, h, nextTick } from 'vue';
import { mount, flushPromises } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';

/** 分区替身；anchor 给定时在里面放一张带该锚点的卡，验证跳转后滚到它 */
function stub(name: string, anchor?: string) {
  const render = () =>
    h(
      'div',
      { class: `stub-${name}` },
      anchor ? [h('div', { class: 'stub-pack-card', 'data-settings-anchor': anchor })] : [],
    );
  return {
    default: defineComponent({
      name,
      props: name === 'TurnPresetPanel' ? ['saveId', 'currentModel', 'endpointId', 'turn'] : [],
      methods: name === 'TurnPresetPanel' ? { canClose: context.canClose } : {},
      render,
    }),
  };
}

const context = vi.hoisted(() => ({
  card: false,
  pack: false,
  legacy: false,
  canClose: vi.fn(async () => true),
}));
vi.mock('@ui/lib/turn-route', () => ({
  get turnCardEnabled() {
    return context.card;
  },
  TURN_LIST: '@list',
}));
vi.mock('@engine/content/pack-runtime', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@engine/content/pack-runtime')>()),
  getActivePackPayload: () => (context.pack ? { turnPresets: {} } : undefined),
}));
vi.mock('@ui/stores/game-store', () => ({
  useGameStore: () => ({
    clearActive: vi.fn(),
    saves: [],
    activeSave: context.legacy ? { metadata: { generationMode: 'agent' } } : undefined,
    generationMode: 'agent',
  }),
}));
vi.mock('@ui/stores/settings-store', () => ({
  useSettingsStore: () => ({
    settings: {
      apiPool: context.card
        ? [
            { id: 'default', model: '默认模型' },
            { id: 'old', model: '游戏模型' },
            { id: 'new', model: '创角模型' },
          ]
        : [],
      activeAgent: null,
    },
    projectAgentDefaults: null,
  }),
}));
vi.mock('@ui/stores/agent-settings', () => ({ getAgentSettings: () => ({ model: '' }) }));
vi.mock('@ui/stores/worldbook-store', () => ({
  useWorldBookStore: () => ({ init: async () => undefined }),
}));
vi.mock('@ui/components/shared/ContentStatusBanner.vue', () => stub('ContentStatusBanner'));
vi.mock('@ui/components/settings/agent/AgentSection.vue', () => stub('AgentSection'));
vi.mock('@ui/components/settings/agent/AgentUpdateCenter.vue', () => stub('AgentUpdateCenter'));
vi.mock('@ui/components/settings/ApiSection.vue', () => stub('ApiSection'));
vi.mock('@ui/components/settings/WorldBookSection.vue', () => stub('WorldBookSection'));
vi.mock('@ui/components/settings/PlotSection.vue', () => stub('PlotSection'));
vi.mock('@ui/components/settings/MemorySection.vue', () => stub('MemorySection'));
vi.mock('@ui/components/settings/ThemeSection.vue', () => stub('ThemeSection'));
vi.mock('@ui/components/settings/MessagesSection.vue', () => stub('MessagesSection'));
vi.mock('@ui/components/settings/BeautifierSection.vue', () => stub('BeautifierSection'));
vi.mock('@ui/components/settings/AudioSection.vue', () => stub('AudioSection'));
vi.mock('@ui/components/settings/AssetSection.vue', () => stub('AssetSection'));
vi.mock('@ui/components/settings/image/ImageSection.vue', () => stub('ImageSection'));
vi.mock('@ui/components/settings/DataSection.vue', () => stub('DataSection'));
vi.mock('@ui/components/settings/TurnPresetPanel.vue', () => stub('TurnPresetPanel'));
vi.mock('@ui/components/settings/ContentPackSection.vue', () =>
  stub('ContentPackSection', 'content-pack'),
);
vi.mock('@ui/components/settings/DeveloperSection.vue', () => stub('DeveloperSection'));

import SettingsPage from '@ui/components/settings/SettingsPage.vue';
import { useUIStore } from '@ui/stores/ui-store';

function activeLabel(wrapper: ReturnType<typeof mount>): string {
  return wrapper.get('.nav-active').text();
}

const scrolled: { el: Element; opts: unknown }[] = [];

beforeEach(() => {
  setActivePinia(createPinia());
  context.card = context.pack = context.legacy = false;
  context.canClose.mockReset();
  scrolled.length = 0;
  // jsdom 没有 scrollIntoView；录下被滚到的元素与参数
  Element.prototype.scrollIntoView = function (this: Element, opts?: unknown) {
    scrolled.push({ el: this, opts });
  } as Element['scrollIntoView'];
});

/** 等分区切换渲染完、逐帧找锚点的那次尝试落地 */
async function settle() {
  await flushPromises();
  await new Promise((resolve) => setTimeout(resolve, 50));
}

describe('SettingsPage 分区跳转请求', () => {
  it('挂载时消费请求：从外面打开指定分区', async () => {
    const ui = useUIStore();
    ui.openSettings('data');

    const wrapper = mount(SettingsPage, { global: { stubs: { Transition: false } } });
    await flushPromises();

    expect(activeLabel(wrapper)).toBe('数据与备份');
    expect(ui.requestedSettingsSection).toBeNull();
    await vi.waitFor(() => expect(wrapper.find('.stub-DataSection').exists()).toBe(true));
    wrapper.unmount();
  });

  it('点开发者模式时才挂载独立分区，返回 API 时卸载', async () => {
    const wrapper = mount(SettingsPage);
    expect(wrapper.find('.stub-DeveloperSection').exists()).toBe(false);
    const button = wrapper.findAll('.main-nav button').find((b) => b.text() === '开发者模式');
    await button!.trigger('click');
    await vi.waitFor(() => expect(wrapper.find('.stub-DeveloperSection').exists()).toBe(true));
    expect(wrapper.find('.stub-ApiSection').exists()).toBe(false);
    useUIStore().openSettings('api');
    await nextTick();
    expect(wrapper.find('.stub-DeveloperSection').exists()).toBe(false);
    expect(wrapper.find('.stub-ApiSection').exists()).toBe(true);
    wrapper.unmount();
  });

  it('已在设置页时发出的请求立即切换分区，且不滞留', async () => {
    const ui = useUIStore();
    ui.navigate('settings');
    const wrapper = mount(SettingsPage);
    await flushPromises();
    expect(activeLabel(wrapper)).toBe('API 配置');

    ui.openSettings('image');
    await nextTick();

    expect(activeLabel(wrapper)).toBe('图像生成');
    // 请求已被消费 —— 下一次进入设置页不会被它劫持到旧分区
    expect(ui.requestedSettingsSection).toBeNull();
  });

  it('楼层模式灰掉图像生成，旧快捷入口也无法打开配置', async () => {
    context.card = true;
    const ui = useUIStore();
    ui.openSettings('image');
    const wrapper = mount(SettingsPage);
    await flushPromises();
    const image = wrapper.findAll('.main-nav button').find((b) => b.text() === '图像生成')!;
    expect(image.attributes('disabled')).toBeDefined();
    expect(activeLabel(wrapper)).toBe('API 配置');
    ui.openSettings('image');
    await flushPromises();
    expect(wrapper.find('.stub-ImageSection').exists()).toBe(false);
    expect(ui.requestedSettingsSection).toBeNull();
  });

  it('请求 agent 分区时同样恢复上次选中的 Agent（走 selectSection）', async () => {
    const ui = useUIStore();
    ui.navigate('settings');
    const wrapper = mount(SettingsPage);
    await flushPromises();

    ui.openSettings('agent');
    await nextTick();

    expect(activeLabel(wrapper)).toBe('生成配置');
    expect(wrapper.find('.sub-nav').exists()).toBe(true);
  });

  it('原卡保留世界书、剧情与记忆，旧生成配置快捷入口转向预设助手', async () => {
    context.card = true;
    const ui = useUIStore();
    ui.openSettings('agent');
    const wrapper = mount(SettingsPage);
    await flushPromises();
    expect(activeLabel(wrapper)).toBe('预设助手');
    await vi.waitFor(() => expect(wrapper.find('.stub-TurnPresetPanel').exists()).toBe(true));
    expect(wrapper.find('.sub-nav').exists()).toBe(false);
    const labels = wrapper.findAll('.main-nav .nav-label').map((el) => el.text());
    expect(labels).toContain('内容包');
    expect(labels).not.toContain('生成配置');
    for (const name of ['世界书', '剧情系统', '记忆 & 缓存']) {
      expect(labels).toContain(name);
    }
    ui.openSettings('worldbook');
    await flushPromises();
    expect(activeLabel(wrapper)).toBe('世界书');
  });

  it('预设助手首次载入后，离开仍由当前编辑器决定', async () => {
    context.card = true;
    const ui = useUIStore();
    ui.openSettings('turn-preset');
    const wrapper = mount(SettingsPage);
    await vi.dynamicImportSettled();
    context.canClose.mockResolvedValueOnce(false);
    ui.openSettings('api');
    await flushPromises();
    expect(context.canClose).toHaveBeenCalledOnce();
    expect(activeLabel(wrapper)).toBe('预设助手');
    ui.openSettings('api');
    await flushPromises();
    expect(activeLabel(wrapper)).toBe('API 配置');
    wrapper.unmount();
  });

  it('没有本机原卡时仍能在首页管理内容包提供的原卡预设', async () => {
    context.pack = true;
    useUIStore().openSettings('turn-preset');
    const wrapper = mount(SettingsPage);
    await flushPromises();
    expect(activeLabel(wrapper)).toBe('预设助手');
    await vi.waitFor(() => expect(wrapper.find('.stub-TurnPresetPanel').exists()).toBe(true));
  });

  it('游戏另开创角后从 API 页面进入预设助手，只传创角连接，返回游戏仍保留原行动', async () => {
    context.card = context.legacy = true;
    const ui = useUIStore();
    ui.navigate('turn', '甲');
    ui.turnEndpointId = 'old';
    ui.turnComposer = {
      saveId: '甲',
      headId: '楼层',
      revision: 2,
      contentId: '包',
      generationMode: 'direct',
      pendingDraft: false,
      revise: true,
      input: '旧行动',
    };
    ui.navigate('create');
    ui.creationEndpointId = 'new';
    ui.openSettings('api');
    const wrapper = mount(SettingsPage);
    await wrapper
      .findAll('.main-nav button')
      .find((button) => button.text() === '预设助手')!
      .trigger('click');
    await flushPromises();
    expect(activeLabel(wrapper)).toBe('预设助手');
    const editor = await vi.waitFor(() => wrapper.getComponent({ name: 'TurnPresetPanel' }));
    expect(editor.props()).toMatchObject({
      saveId: undefined,
      turn: undefined,
      currentModel: '创角模型',
      endpointId: 'new',
    });
    expect(wrapper.find('.sub-nav').exists()).toBe(false);
    expect(wrapper.findAll('.main-nav .nav-label').map((el) => el.text())).not.toContain(
      '生成配置',
    );
    ui.creationEndpointId = 'missing';
    await nextTick();
    expect(editor.props('currentModel')).toBeUndefined();
    expect(editor.props('endpointId')).toBe('missing');
    wrapper.unmount();
    ui.back();
    expect(ui.currentView).toBe('create');
    ui.back();
    expect(ui.currentView).toBe('turn');
    expect(ui.turnSaveId).toBe('甲');
    expect(ui.turnComposer?.input).toBe('旧行动');
    ui.openSettings('turn-preset');
    const resumed = mount(SettingsPage);
    await vi.dynamicImportSettled();
    expect(resumed.getComponent({ name: 'TurnPresetPanel' }).props()).toMatchObject({
      saveId: '甲',
      currentModel: '游戏模型',
      endpointId: 'old',
      turn: {
        action: '旧行动',
        mode: 'rebuild',
        expected: { headId: '楼层', revision: 2 },
        endpointId: 'old',
      },
    });
    resumed.unmount();
  });

  it.each(['home', 'list'] as const)('从 %s 打开设置，不带入上次创角或游戏模型', async (origin) => {
    context.card = true;
    const ui = useUIStore();
    ui.creationEndpointId = 'new';
    if (origin === 'list') ui.navigate('turn', '@list');
    ui.turnEndpointId = 'old';
    ui.openSettings('turn-preset');
    const wrapper = mount(SettingsPage);
    await vi.dynamicImportSettled();
    expect(wrapper.getComponent({ name: 'TurnPresetPanel' }).props()).toMatchObject({
      saveId: undefined,
      turn: undefined,
      currentModel: '默认模型',
      endpointId: '',
    });
    wrapper.unmount();
  });

  it.each([false, true])('扩展管理只作为独立跳转入口出现（原卡模式 %s）', async (card) => {
    context.card = card;
    const ui = useUIStore();
    ui.openSettings();
    const wrapper = mount(SettingsPage);
    await flushPromises();
    const entries = wrapper.findAll('.main-nav .nav-item').filter((el) => el.text() === '扩展管理');
    expect(entries).toHaveLength(1);
    expect(entries[0]!.classes()).toContain('nav-external');
    await entries[0]!.trigger('click');
    await flushPromises();
    expect(ui.currentView).toBe('extensions');
    wrapper.unmount();
  });

  it('设置页左侧导航不再包含「关于」入口（UIL-01：关于已收归首页原位弹窗）', async () => {
    const wrapper = mount(SettingsPage);
    await flushPromises();

    const labels = wrapper.findAll('.main-nav .nav-label').map((el) => el.text());
    expect(labels).not.toContain('关于');
  });
});

describe('SettingsPage 内容包分区（S-01）', () => {
  it('「内容包」是独立分区，排在左栏第二位（紧跟 API 配置）', async () => {
    const wrapper = mount(SettingsPage);
    await flushPromises();
    const labels = wrapper.findAll('.nav-item').map((el) => el.text());
    expect(labels.slice(0, 2)).toEqual(['API 配置', '内容包']);
  });

  it('openSettings(content-pack) 切到内容包分区，渲染内容包组件', async () => {
    const ui = useUIStore();
    ui.openSettings('content-pack');
    const wrapper = mount(SettingsPage, { global: { stubs: { Transition: false } } });
    await flushPromises();
    expect(activeLabel(wrapper)).toBe('内容包');
    expect(wrapper.find('.stub-ContentPackSection').exists()).toBe(true);
    expect(wrapper.find('.stub-DataSection').exists()).toBe(false);
  });

  it('点左栏「内容包」同样走 selectSection 切换', async () => {
    const wrapper = mount(SettingsPage, { global: { stubs: { Transition: false } } });
    await flushPromises();
    await wrapper
      .findAll('.nav-item')
      .find((el) => el.text() === '内容包')!
      .trigger('click');
    await flushPromises();
    expect(activeLabel(wrapper)).toBe('内容包');
  });
});

describe('SettingsPage 卡片锚点', () => {
  it('挂载时带锚点 → 切到内容包分区并把内容包卡滚进视野', async () => {
    const ui = useUIStore();
    ui.openSettings('content-pack', 'content-pack');

    const wrapper = mount(SettingsPage, { attachTo: document.body });
    await settle();

    expect(activeLabel(wrapper)).toBe('内容包');
    expect(scrolled.map((s) => s.el.className)).toEqual(['stub-pack-card']);
    expect(ui.requestedSettingsAnchor).toBeNull();
    wrapper.unmount();
  });

  it('已在设置页时带锚点的请求同样滚到目标卡；减动效时不平滑滚动', async () => {
    document.documentElement.setAttribute('data-reduced-motion', 'true');
    try {
      const ui = useUIStore();
      ui.navigate('settings');
      const wrapper = mount(SettingsPage, { attachTo: document.body });
      await settle();
      expect(scrolled).toHaveLength(0);

      ui.openSettings('content-pack', 'content-pack');
      await settle();

      expect(activeLabel(wrapper)).toBe('内容包');
      expect(scrolled).toHaveLength(1);
      expect(scrolled[0]?.opts).toMatchObject({ behavior: 'auto' });
      expect(ui.requestedSettingsAnchor).toBeNull();
      wrapper.unmount();
    } finally {
      document.documentElement.removeAttribute('data-reduced-motion');
    }
  });
});
