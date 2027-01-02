// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { shallowMount, flushPromises } from '@vue/test-utils';
import { defineComponent, h, reactive } from 'vue';
import CreatePage from '../../../../src/ui/components/create/CreatePage.vue';
import * as turnRoute from '@ui/lib/turn-route';
import { loadNewGamePreset } from '@ui/lib/turn-presets';
import { installRuntimePack } from '@engine/content/pack-runtime';

let create: any;
let settings: any;
const navigate = vi.fn();
const back = vi.fn();
const openSettings = vi.fn();
const toast = vi.fn();
const ui = reactive({
  navigate,
  back,
  openSettings,
  toast,
  creationEndpointId: '',
  turnOpeningId: undefined as string | undefined,
});
vi.mock('../../../../src/ui/stores/create-store', () => ({ useCreateStore: () => create }));
vi.mock('../../../../src/ui/stores/settings-store', () => ({ useSettingsStore: () => settings }));
vi.mock('../../../../src/ui/stores/content-store', () => ({
  useContentStore: () => ({ contentStatus: 'pack', ensurePackLeaseActive: async () => true }),
}));
vi.mock('@ui/stores/api-source-store', () => ({
  useApiSourceStore: () => ({ initialize: async () => {} }),
}));
vi.mock('@ui/lib/turn-rules', () => ({
  loadReferenceRules: async () => ({ presetFromPack: true, plan: { version: '测试' } }),
}));
vi.mock('@ui/lib/turn-presets', () => ({ loadNewGamePreset: vi.fn() }));
const confirmDialog = vi.fn(async (_opts: { danger?: boolean }) => true);
vi.mock('../../../../src/ui/lib/confirm-dialog', () => ({
  confirmDialog: (opts: { danger?: boolean }) => confirmDialog(opts),
}));
vi.mock('../../../../src/ui/stores/ui-store', () => ({
  useUIStore: () => ui,
}));

// Vue Test Utils 的布尔异步组件 stub 仍会调用 __asyncLoader() 来登记真实组件。
// <script setup> 按 Step0–Step7 和 StepPortrait 的绑定名使用具体组件替身
// 才能在浅挂载入口截断动态 import，避免测试环境销毁后继续加载步骤依赖。
// 替身渲染真实元素：out-in <Transition> 只有在旧节点是元素时才会走 leave 钩子（滚动复位用例依赖）
const AsyncStepStub = defineComponent({
  name: 'AsyncStepStub',
  render: () => h('div', { class: 'step-stub' }),
});

function mountCreatePage(renderStubDefaultSlot = false, withShortcut = false) {
  return shallowMount(CreatePage, {
    global: {
      renderStubDefaultSlot,
      stubs: {
        ...(withShortcut
          ? {
              AppModal: {
                name: 'AppModal',
                template: '<section><slot/><slot name="footer"/></section>',
              },
              TurnPresetPanel: {
                name: 'TurnPresetPanel',
                emits: ['staged'],
                methods: { canClose: () => true, stage: () => true },
                template: '<button @click="$emit(\'staged\')">恢复跟随默认</button>',
              },
            }
          : {}),
        // 准入页经真实的 CreateReadiness 驱动（其内部的 AppButton / AppCard 仍是浅挂载桩）
        CreateReadiness: false,
        Step0: AsyncStepStub,
        Step1: AsyncStepStub,
        Step2: AsyncStepStub,
        Step3: AsyncStepStub,
        Step4: AsyncStepStub,
        Step5: AsyncStepStub,
        Step6: AsyncStepStub,
        Step7: AsyncStepStub,
        StepPortrait: AsyncStepStub,
      },
    },
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  ui.creationEndpointId = '';
  ui.turnOpeningId = undefined;
  create = reactive({
    currentStep: 0,
    reincarnationPoints: 1000,
    totalCost: 0,
    generationMode: 'direct',
    contentStatus: 'ready',
    stepValid: Array(8).fill(true),
    stepMissing: { 0: [], 1: [], 2: [] },
    missingItems: [],
    dlcGroups: [],
    enabledDlc: [],
    enabledWorkshopProjectIds: new Set(),
    initContent: vi.fn(),
    loadWorldBookEntries: vi.fn(),
    nextStep: vi.fn(),
    startJourney: vi.fn(),
    resetAll: vi.fn(),
    prevStep: vi.fn(),
    plotMode: 'off',
    isCreating: false,
    showPresetModal: false,
  });
  settings = reactive({
    settings: { apiPool: [], agents: {} },
    projectAgentDefaults: { agents: {} },
    initApiSecrets: vi.fn(async () => ({ status: 'ready' })),
    loadAgentProjectDefaults: vi.fn(),
  });
});

describe('原卡创建向导', () => {
  beforeEach(() => {
    vi.spyOn(turnRoute, 'turnCardEnabled', 'get').mockReturnValue(true);
    vi.mocked(loadNewGamePreset).mockResolvedValue({
      name: '测试预设',
      mode: 'direct_cached',
      warnings: [],
    });
    create.generationMode = '';
    create.currentStep = 0;
    create.startJourney.mockResolvedValue('card-test');
    create.abortPlotGeneration = vi.fn();
    return () => {
      vi.restoreAllMocks();
      installRuntimePack(undefined, false);
    };
  });
  it('快捷调整中恢复默认，取消保留原调整，显式保存才替换本档草稿', async () => {
    const preset = { scope: '本地', patch: { id: '乙' } };
    create.creationPreset = preset;
    create.currentStep = 2;
    const wrapper = mountCreatePage(true, true);
    await flushPromises();
    for (const action of ['取消', '保存到本档草稿']) {
      wrapper.getComponent({ name: 'CreateJourneyFrame' }).vm.$emit('preset');
      await flushPromises();
      await wrapper.getComponent({ name: 'TurnPresetPanel' }).trigger('click');
      expect(create.creationPreset).toEqual(preset);
      wrapper
        .findAllComponents({ name: 'AppButton' })
        .find((b) => b.text() === action)!
        .vm.$emit('click');
      await flushPromises();
      expect(create.creationPreset).toEqual(action === '取消' ? preset : undefined);
      expect(create.currentStep).toBe(2);
    }
    wrapper.unmount();
  });
  it('未采用的候选图不会在提交时静默丢失，取消提交可返回查看', async () => {
    create.currentStep = 8;
    create.portrait = { candidate: new Blob(['候选']), editing: true };
    const wrapper = mountCreatePage();
    await flushPromises();
    confirmDialog.mockResolvedValueOnce(false);
    wrapper.getComponent({ name: 'CreateFooter' }).vm.$emit('next');
    await flushPromises();
    expect(create.startJourney).not.toHaveBeenCalled();
    expect(create.currentStep).toBe(10);
    expect(create.portrait.editing).toBe(false);
    wrapper.unmount();
  });
  it('角色资料后进入立绘页，处理中禁止跳步，完成后可以直接继续分配属性', async () => {
    create.currentStep = 1;
    create.portrait = { busy: false };
    const wrapper = mountCreatePage();
    await flushPromises();
    const steps = wrapper.getComponent({ name: 'CreateSteps' });
    const footer = wrapper.getComponent({ name: 'CreateFooter' });
    expect(footer.props('nextLabel')).toContain('主角立绘');
    steps.vm.$emit('select', 10);
    await flushPromises();
    expect(wrapper.get('.folio-heading h1').text()).toBe('主角立绘');
    expect(wrapper.find('.step-stub').exists()).toBe(true);
    expect(footer.props('nextLabel')).toContain('属性分配');
    create.portrait.busy = true;
    await flushPromises();
    expect(steps.props('disabled')).toBe(true);
    expect(footer.props('canNext')).toBe(false);
    steps.vm.$emit('select', 8);
    footer.vm.$emit('next');
    footer.vm.$emit('prev');
    expect(create.currentStep).toBe(10);
    expect(create.nextStep).not.toHaveBeenCalled();
    expect(create.prevStep).not.toHaveBeenCalled();
    create.portrait.busy = false;
    await flushPromises();
    footer.vm.$emit('next');
    expect(create.nextStep).toHaveBeenCalledOnce();
    steps.vm.$emit('select', 8);
    await flushPromises();
    expect(wrapper.get('.folio-heading span').text()).toBe('10');
    wrapper.unmount();
  });
  it('支持 beat 的预设在开局条件提供本档开关，默认关闭，重新检查保留选择', async () => {
    vi.mocked(loadNewGamePreset).mockResolvedValue({
      name: '测试预设',
      mode: 'direct',
      warnings: [],
      interactiveProgression: false,
    });
    const wrapper = mountCreatePage(true);
    await flushPromises();
    const toggle = wrapper.get<HTMLInputElement>('.progression-choice input');
    expect(toggle.element.checked).toBe(false);
    await toggle.setValue(true);
    expect(create.interactiveProgression).toBe(true);
    expect(wrapper.get('.progression-choice').text()).toContain('自动开启正文分节和演出');
    expect(wrapper.text()).not.toContain('设置 → 消息显示');
    wrapper.getComponent({ name: 'CreateReadiness' }).vm.$emit('recheck');
    await flushPromises();
    expect(wrapper.get<HTMLInputElement>('.progression-choice input').element.checked).toBe(true);
    wrapper
      .findAllComponents({ name: 'AppButton' })
      .find((button) => button.text() === '调整本档预设')!
      .vm.$emit('click');
    await flushPromises();
    const shortcut = wrapper.getComponent({ name: 'TurnPresetPanel' });
    expect(shortcut.props('creation')).toMatchObject({
      mode: 'direct',
      interactiveProgression: true,
    });
    expect(shortcut.props('saveId')).toBeUndefined();
    await flushPromises();
    expect(wrapper.get<HTMLInputElement>('.progression-choice input').element.checked).toBe(true);
    wrapper.unmount();
  });

  it.each([true, false])(
    '新档使用预设的生成模式，按连接状态决定是否自动开场（已连接 %s）',
    async (connected) => {
      if (connected)
        settings.settings.apiPool = [
          {
            id: 'chat',
            baseUrl: 'http://localhost:1234/v1',
            model: 'gemini-helium',
            apiType: 'chat',
          },
        ];
      const wrapper = mountCreatePage(true);
      await flushPromises();
      const readiness = wrapper.getComponent({ name: 'CreateReadiness' });
      expect(settings.loadAgentProjectDefaults).not.toHaveBeenCalled();
      expect(readiness.props('blocked')).toBe(false);
      expect(readiness.props('generationMode')).toBe('direct_cached');
      expect(wrapper.find('.progression-choice').exists()).toBe(false);
      expect(readiness.props('embedded')).toBe(true);
      wrapper.getComponent({ name: 'CreateSteps' }).vm.$emit('select', 8);
      await flushPromises();
      expect(wrapper.get('.opening-note').text()).toContain(
        connected ? 'gemini-helium' : '先保存角色',
      );
      wrapper.getComponent({ name: 'CreateFooter' }).vm.$emit('next');
      await flushPromises();
      expect(create.startJourney).toHaveBeenCalledWith(expect.any(Function));
      expect(navigate).toHaveBeenCalledWith('turn', 'card-test');
      expect(ui.turnOpeningId).toBe(connected ? 'card-test' : undefined);
      expect(create.resetAll).toHaveBeenCalledOnce();
      wrapper.unmount();
    },
  );
  it('从本机目录切到锁定的内容包时，即使两边都没有解锁数据也要重新检查', async () => {
    const wrapper = mountCreatePage(true);
    await flushPromises();
    create.currentStep = 8;
    await flushPromises();
    expect(wrapper.findComponent({ name: 'CreateFooter' }).exists()).toBe(true);
    installRuntimePack(undefined, true);
    await flushPromises();
    expect(wrapper.getComponent({ name: 'CreateReadiness' }).props('blocked')).toBe(true);
    expect(create.startJourney).not.toHaveBeenCalled();
    wrapper.unmount();
  });
  it('默认配置损坏时可以就地修复，编辑助手不接收旧档标识', async () => {
    ui.creationEndpointId = 'chosen';
    settings.settings.apiPool = [
      { id: 'default', model: '默认模型', baseUrl: 'https://default.invalid' },
      { id: 'chosen', model: '创角模型', baseUrl: 'https://chosen.invalid' },
    ];
    vi.mocked(loadNewGamePreset).mockRejectedValueOnce(new Error('默认偏好损坏'));
    const wrapper = mountCreatePage(true);
    await flushPromises();
    expect(wrapper.text()).toContain('默认偏好损坏');
    expect(wrapper.getComponent({ name: 'CreateReadiness' }).props('blocked')).toBe(true);
    wrapper
      .findAllComponents({ name: 'AppButton' })
      .find((b) => b.text() === '检查预设')!
      .vm.$emit('click');
    await flushPromises();
    const editor = wrapper.getComponent({ name: 'TurnPresetPanel' });
    expect(editor.props('saveId')).toBeUndefined();
    expect(editor.props('turn')).toBeUndefined();
    expect(editor.props('endpointId')).toBe('chosen');
    expect(editor.props('currentModel')).toBe('创角模型');
    editor.vm.$emit('saved');
    await flushPromises();
    expect(wrapper.getComponent({ name: 'CreateReadiness' }).props('blocked')).toBe(false);
    expect(wrapper.text()).toContain('测试预设');
    wrapper.unmount();
  });
  it('读取调整失败可重试，恢复跟随默认时仍保留准备页的互动式推进选择', async () => {
    const preset = { scope: '测试包', patch: { id: '甲' } };
    create.creationPreset = preset;
    create.interactiveProgression = true;
    const defaults = {
      name: '默认甲',
      mode: 'direct' as const,
      warnings: [],
      interactiveProgression: false,
    };
    vi.mocked(loadNewGamePreset)
      .mockResolvedValueOnce(defaults)
      .mockRejectedValueOnce(new Error('读取中断'))
      .mockResolvedValueOnce(defaults)
      .mockResolvedValueOnce({ ...defaults, name: '独立乙' });
    const wrapper = mountCreatePage(true);
    await flushPromises();
    const readiness = wrapper.getComponent({ name: 'CreateReadiness' });
    expect(readiness.props('blocked')).toBe(true);
    expect(create.creationPreset).toEqual(preset);
    readiness.vm.$emit('recheck');
    await flushPromises();
    expect(wrapper.text()).toContain('独立乙');
    create.currentStep = 7;
    await flushPromises();
    const panel = wrapper.getComponent({ name: 'TurnPresetPanel' });
    expect(panel.props('creation')).toMatchObject({ preset, interactiveProgression: true });
    panel.vm.$emit('staged');
    await flushPromises();
    expect(create.creationPreset).toBeUndefined();
    expect(create.interactiveProgression).toBe(true);
    wrapper.unmount();
  });
  it('大纲在生成中时阻止建档与跨步，离开向导时取消', async () => {
    const wrapper = mountCreatePage(true);
    await flushPromises();
    create.currentStep = 8;
    create.isPlotGenerating = true;
    await flushPromises();
    const footer = wrapper.getComponent({ name: 'CreateFooter' });
    expect(footer.props('canNext')).toBe(false);
    footer.vm.$emit('next');
    wrapper.getComponent({ name: 'CreateSteps' }).vm.$emit('select', 1);
    expect(create.currentStep).toBe(8);
    expect(create.startJourney).not.toHaveBeenCalled();
    wrapper.unmount();
    expect(create.abortPlotGeneration).toHaveBeenCalledOnce();
  });
});

describe('first journey readiness', () => {
  it('configured users can continue, and a creation failure stays visible for retry', async () => {
    settings.settings.apiPool = [
      { id: 'chat', baseUrl: 'http://localhost:1234/v1', model: 'local', apiType: 'chat' },
    ];
    create.generationMode = '';
    create.currentStep = 7;
    create.startJourney
      .mockRejectedValueOnce(new Error('disk failure'))
      .mockResolvedValueOnce('new-save');
    const wrapper = mountCreatePage(true);
    await flushPromises();
    const start = wrapper
      .findAllComponents({ name: 'AppButton' })
      .find((button) => button.text() === '开始创建角色')!;
    expect(start.props('disabled')).toBe(true);
    wrapper.findComponent({ name: 'CreateReadiness' }).vm.$emit('update:generationMode', 'direct');
    await flushPromises();
    expect(start.props('disabled')).toBe(false);
    start.vm.$emit('click');
    await flushPromises();
    wrapper.findComponent({ name: 'CreateFooter' }).vm.$emit('next');
    await flushPromises();
    expect(wrapper.find('[role="alert"]').text()).toContain('你的填写仍在');
    expect(navigate).not.toHaveBeenCalled();
    wrapper.findComponent({ name: 'CreateFooter' }).vm.$emit('next');
    await flushPromises();
    expect(navigate).toHaveBeenCalledWith('game', 'new-save');
    // 建档成功才重置草稿；失败那一次没有重置（填写要保留给重试）
    expect(create.resetAll).toHaveBeenCalledTimes(1);
    wrapper.unmount();
  });
  it('missing API is explained before any character step can advance', async () => {
    const wrapper = mountCreatePage(true);
    await flushPromises();
    expect(wrapper.text()).toContain('配置 API');
    wrapper
      .findAllComponents({ name: 'AppButton' })
      .find((button) => button.text() === '配置 API')!
      .vm.$emit('click');
    expect(openSettings).toHaveBeenCalledWith('api');
    expect(wrapper.findComponent({ name: 'CreateFooter' }).exists()).toBe(false);
    expect(create.nextStep).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('允许按步骤跳转，禁用的剧情规划不能通过步骤事件进入', async () => {
    settings.settings.apiPool = [
      { id: 'chat', baseUrl: 'http://localhost:1234/v1', model: 'local', apiType: 'chat' },
    ];
    const wrapper = mountCreatePage(true);
    await flushPromises();
    wrapper
      .findAllComponents({ name: 'AppButton' })
      .find((button) => button.text() === '开始创建角色')!
      .vm.$emit('click');
    await flushPromises();

    wrapper.findComponent({ name: 'CreateSteps' }).vm.$emit('select', 5);
    expect(create.currentStep).toBe(5);
    wrapper.findComponent({ name: 'CreateSteps' }).vm.$emit('select', 6);
    expect(create.currentStep).toBe(5);
    wrapper.findComponent({ name: 'CreateSteps' }).vm.$emit('select', 10);
    expect(create.currentStep).toBe(10);
    await flushPromises();
    expect(wrapper.find('.step-stub').exists()).toBe(true);
    wrapper.unmount();
  });

  async function enterSteps() {
    settings.settings.apiPool = [
      { id: 'chat', baseUrl: 'http://localhost:1234/v1', model: 'local', apiType: 'chat' },
    ];
    const wrapper = mountCreatePage(true);
    await flushPromises();
    wrapper
      .findAllComponents({ name: 'AppButton' })
      .find((button) => button.text() === '开始创建角色')!
      .vm.$emit('click');
    await flushPromises();
    return wrapper;
  }

  it('返回按钮原路返回（游戏内开新档取消后回到游戏页），不硬编码首页', async () => {
    const wrapper = mountCreatePage();
    await flushPromises();
    const btn = wrapper.find('.back-btn');
    expect(btn.text()).toContain('返回');
    await btn.trigger('click');
    expect(back).toHaveBeenCalledWith('home');
    expect(navigate).not.toHaveBeenCalled();
    // 未建档就离开：草稿保留，不重置
    expect(create.resetAll).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('下一步被禁用时向页脚传入当前步骤的缺项提示', async () => {
    create.currentStep = 1;
    create.stepValid = [true, false, true, true, true, true, true, true];
    create.stepMissing = { 0: [], 1: ['角色名', '基础属性点'], 2: [] };
    const wrapper = await enterSteps();
    const footer = wrapper.findComponent({ name: 'CreateFooter' });
    expect(footer.props('canNext')).toBe(false);
    expect(footer.props('blocked')).toEqual({
      prefix: '还需完成：',
      currentStep: 1,
      items: [
        { label: '角色名', step: 1 },
        { label: '基础属性点', step: 1 },
      ],
    });
    create.currentStep = 7;
    create.missingItems = [
      { label: '难度', step: 0 },
      { label: '命定核心', step: 2 },
      { label: '转生点数超支 50 点', step: 1 },
    ];
    await flushPromises();
    // 最后一步直接用 store 的聚合清单（含转生点数超支，C-06）
    expect(footer.props('blocked').items).toEqual([
      { label: '难度', step: 0 },
      { label: '命定核心', step: 2 },
      { label: '转生点数超支 50 点', step: 1 },
    ]);
    // 点缺项跳到所属步骤
    footer.vm.$emit('jump', 2);
    expect(create.currentStep).toBe(2);
    wrapper.unmount();
  });

  it('最终提交因必填缺失被拒时显示缺项原文', async () => {
    create.currentStep = 7;
    create.startJourney.mockRejectedValueOnce(new Error('创建前请先补全：角色名'));
    const wrapper = await enterSteps();
    wrapper.findComponent({ name: 'CreateFooter' }).vm.$emit('next');
    await flushPromises();
    expect(wrapper.find('.creation-error').text()).toContain('创建前请先补全：角色名');
    expect(navigate).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('★ 「重新开始」经确认后清空草稿并重新加载命定核心名单（H-04）', async () => {
    const wrapper = await enterSteps();
    const footer = wrapper.findComponent({ name: 'CreateFooter' });

    confirmDialog.mockResolvedValueOnce(false);
    footer.vm.$emit('restart');
    await flushPromises();
    expect(confirmDialog).toHaveBeenCalledTimes(1);
    expect(create.resetAll).not.toHaveBeenCalled();

    confirmDialog.mockResolvedValueOnce(true);
    footer.vm.$emit('restart');
    await flushPromises();
    expect(confirmDialog.mock.calls[1][0]).toMatchObject({ danger: true });
    expect(create.resetAll).toHaveBeenCalledTimes(1);
    expect(create.loadWorldBookEntries).toHaveBeenCalledTimes(2); // 进页一次 + 重新开始一次
    wrapper.unmount();
  });

  describe('切步骤时滚动复位', () => {
    function mountWithRealTransition() {
      return shallowMount(CreatePage, {
        global: {
          renderStubDefaultSlot: true,
          stubs: {
            CreateReadiness: false,
            Transition: false,
            Step0: AsyncStepStub,
            Step1: AsyncStepStub,
            Step2: AsyncStepStub,
            Step3: AsyncStepStub,
            Step4: AsyncStepStub,
            Step5: AsyncStepStub,
            Step6: AsyncStepStub,
            Step7: AsyncStepStub,
          },
        },
      });
    }
    async function accept(wrapper: ReturnType<typeof mountWithRealTransition>) {
      wrapper
        .findAllComponents({ name: 'AppButton' })
        .find((button) => button.text() === '开始创建角色')!
        .vm.$emit('click');
      await flushPromises();
    }

    beforeEach(() => {
      settings.settings.apiPool = [
        { id: 'chat', baseUrl: 'http://localhost:1234/v1', model: 'local', apiType: 'chat' },
      ];
    });

    it('点步骤条换步后，内容区滚回顶部', async () => {
      const wrapper = mountWithRealTransition();
      await flushPromises();
      await accept(wrapper);
      const main = wrapper.find('main.create-content').element as HTMLElement;
      main.scrollTop = 127;
      wrapper.findComponent({ name: 'CreateSteps' }).vm.$emit('select', 1);
      await vi.waitFor(() => expect(main.scrollTop).toBe(0));
      expect(create.currentStep).toBe(1);
      wrapper.unmount();
    });

    it('准入页滚动后点开始创建，第 1 步从顶部开始', async () => {
      const wrapper = mountWithRealTransition();
      await flushPromises();
      const main = wrapper.find('main.create-content').element as HTMLElement;
      main.scrollTop = 127;
      await accept(wrapper);
      expect(main.scrollTop).toBe(0);
      wrapper.unmount();
    });
  });
});

describe('草稿等级截断提示', () => {
  it('★ 恢复的草稿等级被截到 Lv.10 时弹一次警告 toast 并清掉标记', async () => {
    create.draftLevelClampedFrom = 20;
    mountCreatePage();
    await flushPromises();
    expect(toast).toHaveBeenCalledTimes(1);
    const [message, type] = toast.mock.calls[0];
    expect(type).toBe('warning');
    expect(message).toContain('Lv.20');
    expect(message).toContain('Lv.10');
    expect(message).toContain('属性点');
    expect(create.draftLevelClampedFrom).toBeNull();
  });

  it('草稿未截断时不弹提示', async () => {
    create.draftLevelClampedFrom = null;
    mountCreatePage();
    await flushPromises();
    expect(toast).not.toHaveBeenCalled();
  });
});

describe('建档草稿的生成模式', () => {
  it('旧草稿中的 Agent 模式清空，等待玩家重选', async () => {
    create.generationMode = 'agent';
    mountCreatePage();
    await flushPromises();
    expect(create.generationMode).toBe('');
  });

  it.each(['direct', 'direct_cached'])('直出草稿 %s 原样保留', async (mode) => {
    create.generationMode = mode;
    mountCreatePage();
    await flushPromises();
    expect(create.generationMode).toBe(mode);
  });
});
