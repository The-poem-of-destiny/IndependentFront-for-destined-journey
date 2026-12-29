/**
 * ChatFlow 右键菜单测试 — user 消息「回退到这条输入 / 复制」
 *
 * 背景：右键菜单此前只在 assistant 消息（正文）上出现；正文没生成/报错时
 * 用户想撤回这一轮却点不到右键。本测试覆盖 user 消息的放行：
 *
 * - 最新一条 user 消息右键 → 菜单打开（回退到这条输入 + 复制，无配图项）
 * - 非最新 user 消息右键 → 不拦浏览器默认右键（菜单不开）
 * - 回退按钮 → 调 store.rollbackOneTurn()
 * - 复制按钮 → 调 navigator.clipboard.writeText(该条消息内容)
 */
/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { defineComponent, h, nextTick, reactive } from 'vue';
import { createPinia, getActivePinia, setActivePinia } from 'pinia';
import type { AgentActivityRun, ChatMessage } from '@engine/types/types';
import * as turnChat from '@ui/lib/turn-chat';
import * as beautifier from '@engine/story/beautifier';
import { provideFloorUI, type FloorUI } from '@ui/lib/floor-ui';
import TurnChoices from '../../../../src/ui/components/game/TurnChoices.vue';
import ChatFlow from '../../../../src/ui/components/game/ChatFlow.vue';
import BeautifiedNarrative from '../../../../src/ui/components/game/BeautifiedNarrative.vue';
import { useSettingsStore } from '../../../../src/ui/stores/settings-store';
import { useBeautifierStore } from '@ui/stores/beautifier-store';
import { syncFxGate, useFxEnabled } from '../../../../src/ui/lib/fx-gate';
import type { TimelineRestoreResult } from '../../../../src/ui/stores/game-store';

enableAutoUnmount(afterEach);

const game = vi.hoisted(() => ({
  isInCombat: false,
  isAgentCombat: false,
  isRewriting: false,
  generationMode: 'agent',
  characters: [] as Array<{ type: string; name: string; location: string; inventory: [] }>,
  pendingOptions: [] as string[],
  pendingInput: null as string | null,
  agentActivityRuns: [] as AgentActivityRun[],
  currentAgentActivityRun: null as AgentActivityRun | null,
  clearPendingInput: vi.fn(),
  rollbackOneTurn: vi.fn<(options?: { refillInput?: boolean }) => Promise<TimelineRestoreResult>>(
    async () => ({
      status: 'restored',
      continuation: 'same-save',
    }),
  ),
}));
const ui = vi.hoisted(() => ({ toast: vi.fn(), navigate: vi.fn() }));
// 确认弹窗（GAME-06）：默认点「确认」，个别用例改成取消
const confirmDialog = vi.hoisted(() => vi.fn(async (_options: Record<string, unknown>) => true));

vi.mock('../../../../src/ui/lib/confirm-dialog', () => ({ confirmDialog }));
vi.mock('../../../../src/ui/stores/game-store', () => ({ useGameStore: () => game }));
vi.mock('../../../../src/ui/stores/ui-store', () => ({ useUIStore: () => ui }));
const images = vi.hoisted(() => ({
  activeSaveId: 'save_1',
  queue: [],
  byMessage: (id: string) =>
    id === 'illustrated'
      ? ['marker', 'marker', 'message-end'].map((anchorKind, index) => ({
          id: '图' + index,
          title: '画面' + index,
          status: 'done',
          characters: [],
          anchorKind,
          occurrence: index % 2,
        }))
      : [],
  generate: vi.fn(async () => ({ ok: true as const, id: 'simg_new' })),
}));
vi.mock('../../../../src/ui/stores/scene-image-store', () => ({
  useSceneImageStore: () => ({
    ...images,
    takesAt: (id: string, kind: string, n: number) =>
      images.byMessage(id).filter((r) => r.anchorKind === kind && r.occurrence === n),
    displayedAt: (id: string, kind: string, n: number) =>
      images.byMessage(id).find((r) => r.anchorKind === kind && r.occurrence === n),
  }),
}));
vi.mock('../../../../src/ui/composables/useSceneImageUrls', () => ({
  useSceneImageUrls: () => ({ load: vi.fn(), urlFor: (id: string) => 'blob:' + id }),
}));
vi.mock('../../../../src/ui/stores/image-preset-store', () => ({
  useImagePresetStore: () => ({ loading: false, init: vi.fn(), find: vi.fn(() => undefined) }),
}));

/** 默认按 u1→第 1 回合、u2→第 2 回合编号（开场回合不能回退，GAME-15） */
function userMsg(
  id: string,
  content: string,
  turn = Number(id.replace(/\D/g, '')) || 1,
): ChatMessage {
  return { id, role: 'user', content, timestamp: 0, turn };
}

function assistantMsg(
  id: string,
  content: string,
  turn = Number(id.replace(/\D/g, '')) || 1,
): ChatMessage {
  return { id, role: 'assistant', content, timestamp: 0, turn };
}

describe('ChatFlow 右键菜单 — user 消息', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    vi.clearAllMocks();
    game.agentActivityRuns = [];
    game.rollbackOneTurn.mockResolvedValue({ status: 'restored', continuation: 'same-save' });
    // 配图档关掉 → user 消息菜单只剩回退/复制两项（配图是给正文的）
    useSettingsStore().settings.imageGenMode = 'off';
    Object.assign(navigator, { clipboard: { writeText: vi.fn(async () => {}) } });
  });

  it('最新一条 user 消息右键打开菜单：回退到这条输入 + 复制，无配图项', async () => {
    const wrapper = mount(ChatFlow, {
      global: { stubs: { teleport: true } },
      props: { messages: [userMsg('u1', '第一条'), userMsg('u2', '第二条')] },
    });

    const rows = wrapper.findAll('.bubble-row-player');
    expect(rows).toHaveLength(2);

    await rows[1].trigger('contextmenu');
    const menu = wrapper.find('.ctx-menu');
    expect(menu.exists()).toBe(true);

    const texts = menu.findAll('button').map((b) => b.text());
    expect(texts).toContain('回退到这条输入');
    expect(texts).toContain('复制');
    expect(texts.some((t) => t.includes('配图'))).toBe(false);
    expect(texts).toHaveLength(2);

    // GAME-22：不再挂原生悬停提示（会反复弹在正文上），菜单本身有 menu / menuitem 语义
    expect(rows[1].attributes('title')).toBeUndefined();
    expect(menu.attributes('role')).toBe('menu');
    expect(menu.findAll('button').every((b) => b.attributes('role') === 'menuitem')).toBe(true);
  });

  it('非最新 user 消息右键不拦默认菜单', async () => {
    const wrapper = mount(ChatFlow, {
      global: { stubs: { teleport: true } },
      props: { messages: [userMsg('u1', '第一条'), userMsg('u2', '第二条')] },
    });

    const rows = wrapper.findAll('.bubble-row-player');
    await rows[0].trigger('contextmenu');
    expect(wrapper.find('.ctx-menu').exists()).toBe(false);
  });

  it('user 消息上的「回退到这条输入」调 rollbackOneTurn', async () => {
    const wrapper = mount(ChatFlow, {
      global: { stubs: { teleport: true } },
      props: { messages: [userMsg('u1', '第一条'), userMsg('u2', '第二条')] },
    });

    const rows = wrapper.findAll('.bubble-row-player');
    await rows[1].trigger('contextmenu');
    const rollbackBtn = wrapper
      .findAll('.ctx-menu .ctx-item')
      .find((b) => b.text().includes('回退'));
    expect(rollbackBtn).toBeTruthy();

    await rollbackBtn!.trigger('click');
    await flushPromises();
    // GAME-06：先确认（危险样式），再回退
    expect(confirmDialog).toHaveBeenCalledTimes(1);
    expect(confirmDialog.mock.calls[0][0]).toMatchObject({ danger: true });
    expect(game.rollbackOneTurn).toHaveBeenCalledTimes(1);
    // 点完菜单关闭
    expect(wrapper.find('.ctx-menu').exists()).toBe(false);
  });

  it('确认框里点取消 → 不回退（GAME-06）', async () => {
    confirmDialog.mockResolvedValueOnce(false);
    const wrapper = mount(ChatFlow, {
      global: { stubs: { teleport: true } },
      props: { messages: [userMsg('u1', '第一条'), userMsg('u2', '第二条')] },
    });
    await wrapper.findAll('.bubble-row-player')[1].trigger('contextmenu');
    await wrapper
      .findAll('.ctx-menu .ctx-item')
      .find((b) => b.text().includes('回退'))!
      .trigger('click');
    await flushPromises();
    expect(confirmDialog).toHaveBeenCalledTimes(1);
    expect(game.rollbackOneTurn).not.toHaveBeenCalled();
  });

  it('开场回合的输入不提供回退（GAME-15）：右键不拦默认菜单', async () => {
    const wrapper = mount(ChatFlow, {
      global: { stubs: { teleport: true } },
      props: { messages: [userMsg('u1', '开场')] },
    });
    await wrapper.get('.bubble-row-player').trigger('contextmenu');
    expect(wrapper.find('.ctx-menu').exists()).toBe(false);
    // 没有回应的输入由「上一回合未完成」横幅接管：横幅里写明原因，而不是给一个点了才拒绝的按钮；
    // 输入下那行操作条并进横幅，不再单独出现
    const banner = wrapper.get('.turn-unfinished');
    expect(banner.text()).toContain('开场回合不能回退或重新生成');
    const labels = banner.findAll('button').map((b) => b.text());
    expect(labels).not.toContain('回退并重试');
    expect(labels).not.toContain('回退并修改输入');
    expect(wrapper.find('.turn-actions-player').exists()).toBe(false);
  });

  it('打开菜单后焦点移进第一项，方向键在项间移动', async () => {
    const wrapper = mount(ChatFlow, {
      attachTo: document.body,
      global: { stubs: { teleport: true } },
      props: { messages: [userMsg('u1', '第一条'), userMsg('u2', '第二条')] },
    });
    await wrapper.findAll('.bubble-row-player')[1].trigger('contextmenu');
    await flushPromises();
    const items = wrapper.findAll('.ctx-menu [role="menuitem"]');
    expect(document.activeElement).toBe(items[0].element);
    await wrapper.get('.ctx-menu').trigger('keydown', { key: 'ArrowDown' });
    expect(document.activeElement).toBe(items[1].element);
    await wrapper.get('.ctx-menu').trigger('keydown', { key: 'ArrowDown' });
    expect(document.activeElement).toBe(items[0].element);
  });

  it('回退的投影重载失败会提示并返回首页', async () => {
    game.rollbackOneTurn.mockResolvedValueOnce({
      status: 'projection-failed',
      error: '时间线已恢复，但界面重载失败，请重新进入存档',
    });
    const wrapper = mount(ChatFlow, {
      global: { stubs: { teleport: true } },
      props: { messages: [userMsg('u1', '第一条'), userMsg('u2', '第二条')] },
    });

    await wrapper.findAll('.bubble-row-player')[1].trigger('contextmenu');
    const rollbackBtn = wrapper
      .findAll('.ctx-menu .ctx-item')
      .find((button) => button.text().includes('回退'))!;
    await rollbackBtn.trigger('click');
    await flushPromises();

    expect(ui.toast).toHaveBeenCalledWith('时间线已恢复，但界面重载失败，请重新进入存档', 'error');
    expect(ui.navigate).toHaveBeenCalledWith('home');
  });

  it('回退在写入前被拒绝只提示原因，不离开游戏页', async () => {
    game.rollbackOneTurn.mockResolvedValueOnce({
      status: 'rejected',
      error: '生成进行中，无法回退',
    });
    const wrapper = mount(ChatFlow, {
      global: { stubs: { teleport: true } },
      props: { messages: [userMsg('u1', '第一条'), userMsg('u2', '第二条')] },
    });

    await wrapper.findAll('.bubble-row-player')[1].trigger('contextmenu');
    const rollbackBtn = wrapper
      .findAll('.ctx-menu .ctx-item')
      .find((button) => button.text().includes('回退'))!;
    await rollbackBtn.trigger('click');
    await flushPromises();

    expect(ui.toast).toHaveBeenCalledWith('生成进行中，无法回退', 'warning');
    expect(ui.navigate).not.toHaveBeenCalled();
  });

  it('回退期间切换存档会提示 warning，不返回首页', async () => {
    game.rollbackOneTurn.mockResolvedValueOnce({
      status: 'restored',
      continuation: 'save-switched',
      warning: '时间线已恢复；当前已切换到其他存档',
    });
    const wrapper = mount(ChatFlow, {
      global: { stubs: { teleport: true } },
      props: { messages: [userMsg('u1', '第一条'), userMsg('u2', '第二条')] },
    });

    await wrapper.findAll('.bubble-row-player')[1].trigger('contextmenu');
    await wrapper
      .findAll('.ctx-menu .ctx-item')
      .find((button) => button.text().includes('回退'))!
      .trigger('click');
    await flushPromises();

    expect(ui.toast).toHaveBeenCalledWith('时间线已恢复；当前已切换到其他存档', 'warning');
    expect(ui.navigate).not.toHaveBeenCalled();
  });

  it('复制 user 消息内容调 clipboard，内容是那一条的正文', async () => {
    const writeText = vi.fn(async () => {});
    Object.assign(navigator, { clipboard: { writeText } });

    const wrapper = mount(ChatFlow, {
      global: { stubs: { teleport: true } },
      props: { messages: [userMsg('u1', '第一条'), userMsg('u2', '我要复制的内容')] },
    });

    const rows = wrapper.findAll('.bubble-row-player');
    await rows[1].trigger('contextmenu');
    const copyBtn = wrapper.findAll('.ctx-menu .ctx-item').find((b) => b.text().includes('复制'));
    expect(copyBtn).toBeTruthy();

    await copyBtn!.trigger('click');
    await flushPromises();
    expect(writeText).toHaveBeenCalledWith('我要复制的内容');
  });
});

describe('ChatFlow 最新一回合的可见操作条（GAME-04）', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    vi.clearAllMocks();
    game.agentActivityRuns = [];
    game.isRewriting = false;
    game.isAgentCombat = false;
    game.rollbackOneTurn.mockResolvedValue({ status: 'restored', continuation: 'same-save' });
    confirmDialog.mockResolvedValue(true);
    useSettingsStore().settings.imageGenMode = 'manual';
    Object.assign(navigator, { clipboard: { writeText: vi.fn(async () => {}) } });
  });

  const twoTurns = () => [
    userMsg('u1', '第一轮'),
    assistantMsg('a1', '第一轮正文'),
    userMsg('u2', '推开那扇门'),
    assistantMsg('a2', '门后是一条长廊。'),
  ];

  function mountFlow(messages: ChatMessage[], props: Record<string, unknown> = {}) {
    return mount(ChatFlow, {
      global: { stubs: { teleport: true, BeautifiedNarrative: true } },
      props: { messages, ...props },
    });
  }

  const actionLabels = (wrapper: ReturnType<typeof mountFlow>) =>
    wrapper.findAll('.turn-actions button').map((b) => b.text());

  it('只挂在最新一条正文下面：重新生成 / 回退 / 配图 / 复制', () => {
    const wrapper = mountFlow(twoTurns());
    const rows = wrapper.findAll('.turn-actions');
    expect(rows).toHaveLength(1);
    expect(wrapper.findAll('.bubble-row-narrative')[1].find('.turn-actions').exists()).toBe(true);
    expect(actionLabels(wrapper)).toEqual(['重新生成', '回退', '配图', '复制']);
    expect(rows[0].findAll('button').every((b) => b.attributes('type') === 'button')).toBe(true);
  });

  it('配图档关掉时不出现「配图」（与右键菜单同一条件）', () => {
    useSettingsStore().settings.imageGenMode = 'off';
    expect(actionLabels(mountFlow(twoTurns()))).not.toContain('配图');
  });

  it('生成中整条收起', () => {
    expect(mountFlow(twoTurns(), { isGenerating: true }).find('.turn-actions').exists()).toBe(
      false,
    );
  });

  it('开场回合：不给回退 / 重新生成，写明原因', () => {
    const wrapper = mountFlow([userMsg('u1', '开场'), assistantMsg('a1', '故事开始了。')]);
    expect(actionLabels(wrapper)).toEqual(['配图', '复制']);
    expect(wrapper.get('.turn-actions').text()).toContain('开场回合不能回退或重新生成');
  });

  it('「重新生成」：确认 → 回退（不回填输入框）→ 用同一句输入走 send', async () => {
    const wrapper = mountFlow(twoTurns());
    const button = wrapper.findAll('.turn-actions button').find((b) => b.text() === '重新生成')!;
    await button.trigger('click');
    await flushPromises();

    expect(confirmDialog).toHaveBeenCalledTimes(1);
    const options = confirmDialog.mock.calls[0][0];
    expect(options.danger).toBe(true);
    expect(String(options.message)).toContain('重新调用模型');
    expect(game.rollbackOneTurn).toHaveBeenCalledWith({ refillInput: false });
    expect(wrapper.emitted('send')).toEqual([['推开那扇门']]);
  });

  it('「重新生成」取消确认 → 不回退也不发送', async () => {
    confirmDialog.mockResolvedValueOnce(false);
    const wrapper = mountFlow(twoTurns());
    await wrapper
      .findAll('.turn-actions button')
      .find((b) => b.text() === '重新生成')!
      .trigger('click');
    await flushPromises();
    expect(game.rollbackOneTurn).not.toHaveBeenCalled();
    expect(wrapper.emitted('send')).toBeUndefined();
  });

  it('「重新生成」回退被拒 → 只提示原因，不发送', async () => {
    game.rollbackOneTurn.mockResolvedValueOnce({ status: 'rejected', error: '找不到上一轮快照' });
    const wrapper = mountFlow(twoTurns());
    await wrapper
      .findAll('.turn-actions button')
      .find((b) => b.text() === '重新生成')!
      .trigger('click');
    await flushPromises();
    expect(ui.toast).toHaveBeenCalledWith('找不到上一轮快照', 'warning');
    expect(wrapper.emitted('send')).toBeUndefined();
  });

  it('「回退」：确认文案点明丢弃正文与手动改动，确认后回退并回填输入', async () => {
    const wrapper = mountFlow(twoTurns());
    await wrapper
      .findAll('.turn-actions button')
      .find((b) => b.text() === '回退')!
      .trigger('click');
    await flushPromises();
    const details = (confirmDialog.mock.calls[0][0].details as string[]).join('\n');
    expect(details).toContain('正文');
    expect(details).toContain('手动改动');
    expect(game.rollbackOneTurn).toHaveBeenCalledWith();
    expect(wrapper.emitted('send')).toBeUndefined();
  });

  it('最新输入没有正文（失败回合）→ 横幅第三条出路「回退并修改输入」，不再另起一行「回退到这条输入」', async () => {
    const wrapper = mountFlow([
      userMsg('u1', '第一轮'),
      assistantMsg('a1', '第一轮正文'),
      userMsg('u2', '失败的那句'),
    ]);
    expect(wrapper.find('.turn-actions-player').exists()).toBe(false);
    expect(wrapper.findAll('.turn-actions')).toHaveLength(0);
    const banner = wrapper.get('.turn-unfinished');
    await banner
      .findAll('button')
      .find((b) => b.text() === '回退并修改输入')!
      .trigger('click');
    await flushPromises();
    // 与原来那行同一条路：确认「回退到这条输入？」→ 回退并把输入填回（不自动重发）
    expect(confirmDialog).toHaveBeenCalledTimes(1);
    expect(confirmDialog.mock.calls[0][0]).toMatchObject({ title: '回退到这条输入？' });
    expect(game.rollbackOneTurn).toHaveBeenCalledWith();
    expect(wrapper.emitted('send')).toBeUndefined();
  });

  it('「复制」写剪贴板', async () => {
    const writeText = vi.fn(async () => {});
    Object.assign(navigator, { clipboard: { writeText } });
    const wrapper = mountFlow(twoTurns());
    await wrapper
      .findAll('.turn-actions button')
      .find((b) => b.text() === '复制')!
      .trigger('click');
    await flushPromises();
    expect(writeText).toHaveBeenCalledWith('门后是一条长廊。');
  });

  it('已有旧版改写记录的正文也不显示润色和还原入口', async () => {
    const messages = twoTurns();
    messages[3] = { ...messages[3], preRewriteContent: '原来的长廊。' };
    const wrapper = mountFlow(messages);
    await wrapper.findAll('.bubble-row-narrative')[1].trigger('contextmenu');
    expect(wrapper.get('.turn-actions').text()).not.toMatch(/润色|还原/);
    expect(wrapper.get('.ctx-menu').text()).not.toMatch(/润色|还原/);
  });
});

describe('ChatFlow 回合活动重试', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    game.agentActivityRuns = [];
  });

  it('同一输入多次失败时只允许重试最后一次运行', async () => {
    game.agentActivityRuns = ['attempt-1', 'attempt-2'].map((id, index) => ({
      id,
      sourceMessageId: 'u1',
      status: 'failed' as const,
      startedAt: index,
      completedAt: index + 1,
      message: '世界的回应在此中断，可以再次尝试。',
      standalone: false,
      steps: [],
    }));

    const wrapper = mount(ChatFlow, {
      global: {
        stubs: {
          teleport: true,
          TurnActivityLedger: {
            props: ['run', 'canRetry'],
            emits: ['retry'],
            template:
              '<button v-if="canRetry" class="retry-probe" @click="$emit(\'retry\')">{{ run.id }}</button>',
          },
        },
      },
      props: { messages: [userMsg('u1', '再试一次')], isGenerating: false },
    });

    const retry = wrapper.findAll('.retry-probe');
    expect(retry).toHaveLength(1);
    expect(retry[0].text()).toBe('attempt-2');
    await retry[0].trigger('click');
    expect(wrapper.emitted('retry-turn')).toEqual([['u1']]);
  });

  it('润色侧链失败不给「重试」，也不挡住真正失败回合的重试（GAME-17）', () => {
    const failedTurn = {
      id: 'turn-attempt',
      sourceMessageId: 'u1',
      status: 'failed' as const,
      startedAt: 0,
      completedAt: 1,
      standalone: false,
      steps: [],
    };
    const failedRewrite = {
      id: 'rewrite-attempt',
      sourceMessageId: 'u1',
      status: 'failed' as const,
      startedAt: 2,
      completedAt: 3,
      standalone: true,
      steps: [
        {
          id: 'p',
          agentId: 'prose_rewrite',
          label: '润色这一段正文',
          status: 'failed' as const,
          startedAt: 2,
          tools: [],
        },
      ],
    };
    game.agentActivityRuns = [failedTurn, failedRewrite];
    const wrapper = mount(ChatFlow, {
      global: {
        stubs: {
          teleport: true,
          TurnActivityLedger: {
            props: ['run', 'canRetry'],
            template: '<button v-if="canRetry" class="retry-probe">{{ run.id }}</button>',
          },
        },
      },
      props: { messages: [userMsg('u1', '再试一次')], isGenerating: false },
    });
    expect(wrapper.findAll('.retry-probe').map((b) => b.text())).toEqual(['turn-attempt']);
  });
});

// 🆕 思考中指示（2026-08-12）：生成态、正文未出时显示当前 Agent 活动
describe('ChatFlow 未完成回合与已废弃的尝试（GAME-09 / GAME-10）', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    vi.clearAllMocks();
    game.agentActivityRuns = [];
    game.isRewriting = false;
    game.isAgentCombat = false;
    game.rollbackOneTurn.mockResolvedValue({ status: 'restored', continuation: 'same-save' });
    confirmDialog.mockResolvedValue(true);
    useSettingsStore().settings.imageGenMode = 'manual';
  });

  const withStatus = (m: ChatMessage, storyTurnStatus: ChatMessage['storyTurnStatus']) => ({
    ...m,
    storyTurnStatus,
  });

  function mountFlow(messages: ChatMessage[]) {
    return mount(ChatFlow, {
      global: { stubs: { teleport: true, BeautifiedNarrative: true } },
      props: { messages },
    });
  }

  it('重载后最新输入记着 failed、内存里没有回合记录 → 「上一回合未完成」横幅，原因未保留', async () => {
    const wrapper = mountFlow([
      withStatus(userMsg('u1', '第一轮'), 'accepted'),
      withStatus(assistantMsg('a1', '第一轮正文'), 'accepted'),
      withStatus(userMsg('u2', '推开门'), 'failed'),
    ]);
    const banner = wrapper.get('.turn-unfinished');
    expect(banner.text()).toContain('上一回合没有完成');
    expect(banner.text()).toContain('原因未保留');

    // 「再次尝试」走原来的重试缝
    await banner
      .findAll('button')
      .find((b) => b.text() === '再次尝试')!
      .trigger('click');
    expect(wrapper.emitted('retry-turn')).toEqual([['u2']]);

    // 「回退并重试」：确认 → 回退（不回填）→ 用同一句输入发送
    await banner
      .findAll('button')
      .find((b) => b.text() === '回退并重试')!
      .trigger('click');
    await flushPromises();
    expect(confirmDialog.mock.calls[0][0]).toMatchObject({ title: '回退并重试？', danger: true });
    expect(game.rollbackOneTurn).toHaveBeenCalledWith({ refillInput: false });
    expect(wrapper.emitted('send')).toEqual([['推开门']]);
  });

  it('内存里还有这条输入的回合记录时不重复显示横幅', () => {
    game.agentActivityRuns = [
      {
        id: 'r1',
        sourceMessageId: 'u2',
        status: 'failed',
        startedAt: 0,
        completedAt: 1,
        message: '中断',
        standalone: false,
        steps: [],
      },
    ];
    const wrapper = mount(ChatFlow, {
      global: {
        stubs: {
          teleport: true,
          BeautifiedNarrative: true,
          TurnActivityLedger: { template: '<div class="ledger-probe" />' },
        },
      },
      props: {
        messages: [
          withStatus(userMsg('u1', '第一轮'), 'accepted'),
          withStatus(userMsg('u2', '推开门'), 'failed'),
        ],
      },
    });
    expect(wrapper.find('.ledger-probe').exists()).toBe(true);
    expect(wrapper.find('.turn-unfinished').exists()).toBe(false);
  });

  it('pending 且没有回合在跑 = 生成途中被中断；生成中不显示', async () => {
    const messages = [
      withStatus(userMsg('u1', '第一轮'), 'accepted'),
      withStatus(userMsg('u2', '推开门'), 'pending'),
    ];
    const wrapper = mountFlow(messages);
    expect(wrapper.get('.turn-unfinished').text()).toContain('被中断');
    await wrapper.setProps({ isGenerating: true });
    expect(wrapper.find('.turn-unfinished').exists()).toBe(false);
  });

  it('已废弃的尝试折成一行（默认收起），不算「最新正文」、不挂操作条、右键不开菜单', async () => {
    const wrapper = mountFlow([
      withStatus(userMsg('u1', '第一轮'), 'accepted'),
      withStatus(assistantMsg('a1', '第一轮正文'), 'accepted'),
      withStatus(userMsg('u2', '推开门'), 'accepted'),
      withStatus(assistantMsg('a2', '第一次尝试'), 'failed'),
      withStatus(assistantMsg('a3', '第二次尝试'), 'failed'),
      withStatus(assistantMsg('a4', '采纳的正文', 2), 'accepted'),
    ]);
    const toggle = wrapper.get('.discarded-toggle');
    expect(toggle.text()).toContain('已废弃的尝试（2）');
    expect(toggle.attributes('aria-expanded')).toBe('false');
    expect(wrapper.find('.discarded-body').exists()).toBe(false);
    // 正文行只剩两条真正的正文；操作条挂在采纳的那条下面
    const narratives = wrapper.findAll('.bubble-row-narrative');
    expect(narratives.map((n) => n.attributes('data-message-id'))).toEqual(['a1', 'a4']);
    expect(narratives[1].find('.turn-actions').exists()).toBe(true);
    expect(wrapper.findAll('.turn-actions')).toHaveLength(1);

    await toggle.trigger('click');
    expect(toggle.attributes('aria-expanded')).toBe('true');
    expect(wrapper.findAll('.discarded-body .discarded-narrative')).toHaveLength(2);

    await wrapper.get('.bubble-row-discarded').trigger('contextmenu');
    expect(wrapper.find('.ctx-menu').exists()).toBe(false);
  });

  it('回合失败后只剩废弃尝试：出路集中在那条输入下的横幅里（含「回退并修改输入」），不重复渲染操作条', () => {
    const wrapper = mountFlow([
      withStatus(userMsg('u1', '第一轮'), 'accepted'),
      withStatus(assistantMsg('a1', '第一轮正文'), 'accepted'),
      withStatus(userMsg('u2', '推开门'), 'failed'),
      withStatus(assistantMsg('a2', '写到一半'), 'failed'),
    ]);
    const banner = wrapper.get('.turn-unfinished');
    expect(banner.findAll('button').map((b) => b.text())).toEqual([
      '再次尝试',
      '回退并重试',
      '回退并修改输入',
    ]);
    expect(wrapper.find('.turn-actions-player').exists()).toBe(false);
    // 正文操作条也不挂在废弃尝试上
    expect(wrapper.findAll('.turn-actions')).toHaveLength(0);
  });
});

describe('ChatFlow 思考中指示', () => {
  it('isGenerating 且无 streamingText → 显示思考中（含当前 Agent 活动文案）', async () => {
    game.currentAgentActivityRun = {
      id: 'activity-1',
      sourceMessageId: 'u1',
      status: 'running' as const,
      startedAt: 0,
      standalone: false,
      steps: [
        {
          id: 's1',
          agentId: 'story',
          label: '书写此刻',
          status: 'running' as const,
          startedAt: 0,
          tools: [
            { id: 't1', label: '掷出命运之骰', status: 'completed' as const, completedAt: 0 },
          ],
        },
      ],
    };
    const wrapper = mount(ChatFlow, {
      global: {
        stubs: { teleport: true, TurnActivityLedger: true },
      },
      props: { messages: [userMsg('u1', '继续')], isGenerating: true, streamingText: '' },
    });

    const indicator = wrapper.find('.thinking-indicator');
    expect(indicator.exists()).toBe(true);
    expect(indicator.text()).toContain('书写此刻');
    expect(indicator.text()).toContain('掷出命运之骰');
  });

  it('生成中但已有流式正文 → 不显示思考中（正文已在输出）', async () => {
    game.currentAgentActivityRun = null;
    const wrapper = mount(ChatFlow, {
      global: { stubs: { teleport: true, TurnActivityLedger: true } },
      props: {
        messages: [userMsg('u1', '继续')],
        isGenerating: true,
        streamingText: '风从旷野那头灌过来…',
      },
    });
    expect(wrapper.find('.thinking-indicator').exists()).toBe(false);
  });

  it('非生成态 → 不显示思考中', async () => {
    game.currentAgentActivityRun = null;
    const wrapper = mount(ChatFlow, {
      global: { stubs: { teleport: true, TurnActivityLedger: true } },
      props: { messages: [userMsg('u1', '继续')], isGenerating: false },
    });
    expect(wrapper.find('.thinking-indicator').exists()).toBe(false);
  });
});

describe('ChatFlow 特效层（新消息浮现 / 流式交接 / 名字下划线 / 回合印记）', () => {
  function setFx(on: boolean) {
    if (on) document.documentElement.setAttribute('data-fx', 'on');
    else document.documentElement.removeAttribute('data-fx');
    useFxEnabled();
  }

  beforeEach(() => {
    setActivePinia(createPinia());
    vi.clearAllMocks();
    game.agentActivityRuns = [];
    game.characters = [];
    useSettingsStore().settings.imageGenMode = 'off';
  });

  afterEach(() => setFx(false));

  function narrativeRow(wrapper: ReturnType<typeof mount>, id: string) {
    return wrapper.find(`.bubble-row-narrative[data-message-id="${id}"]`);
  }

  it('闸门关：没有印记、没有浮现类、没有 settled 类', async () => {
    setFx(false);
    const messages = reactive<ChatMessage[]>([
      userMsg('u1', '走'),
      assistantMsg('a1', '洛恩走了。'),
    ]);
    const wrapper = mount(ChatFlow, { global: { stubs: { teleport: true } }, props: { messages } });
    messages.push(assistantMsg('a2', '新的一段。'));
    await flushPromises();
    expect(wrapper.find('.turn-seal').exists()).toBe(false);
    expect(wrapper.find('.fx-ink-para').exists()).toBe(false);
    expect(wrapper.find('.bubble-row-settled').exists()).toBe(false);
  });

  it('闸门开 + 载入的历史：零额外 span，只有静止的行末印记（pending / 已废弃不盖）', () => {
    setFx(true);
    const failed: ChatMessage = { ...assistantMsg('a0', '作废的尝试'), storyTurnStatus: 'failed' };
    const pending: ChatMessage = { ...assistantMsg('a2', '生成中'), storyTurnStatus: 'pending' };
    const wrapper = mount(ChatFlow, {
      global: { stubs: { teleport: true } },
      props: {
        messages: [userMsg('u1', '走'), failed, assistantMsg('a1', '洛恩走了。'), pending],
      },
    });
    expect(wrapper.findAll('.fx-ink-chunk')).toHaveLength(0);
    expect(wrapper.findAll('.fx-first-name')).toHaveLength(0);
    expect(wrapper.find('.fx-ink-para').exists()).toBe(false);
    expect(narrativeRow(wrapper, 'a1').find('p .turn-seal').exists()).toBe(true);
    expect(narrativeRow(wrapper, 'a1').find('.turn-seal').classes()).not.toContain('is-pressed');
    expect(narrativeRow(wrapper, 'a2').find('.turn-seal').exists()).toBe(false);
    expect(wrapper.findAll('.turn-seal')).toHaveLength(1);
  });

  it('流式 → 提交：草稿逐词洇开；正式消息静默换上（不浮现、不重播入场），生成结束时盖印', async () => {
    setFx(true);
    const messages = reactive<ChatMessage[]>([userMsg('u1', '走')]);
    const wrapper = mount(ChatFlow, {
      global: { stubs: { teleport: true } },
      props: { messages, isGenerating: true, streamingText: '' },
    });
    await wrapper.setProps({ streamingText: '洛恩 推开 门' });
    expect(wrapper.find('.streaming-content .fx-ink-chunk').exists()).toBe(true);

    // 草稿先被清空，正式消息随后以 pending push 进同一个数组，接纳后原地翻成 accepted
    await wrapper.setProps({ streamingText: '' });
    messages.push({ ...assistantMsg('a1', '洛恩推开门。'), storyTurnStatus: 'pending' });
    await flushPromises();
    const row = narrativeRow(wrapper, 'a1');
    expect(row.classes()).toContain('bubble-row-settled');
    expect(row.find('.fx-ink-para').exists()).toBe(false);
    expect(row.findAll('.fx-ink-chunk')).toHaveLength(0);
    expect(row.find('.turn-seal').exists()).toBe(false);

    messages[1].storyTurnStatus = 'accepted';
    await flushPromises();
    expect(narrativeRow(wrapper, 'a1').find('p .turn-seal').exists()).toBe(true);
    expect(narrativeRow(wrapper, 'a1').find('.turn-seal').classes()).not.toContain('is-pressed');

    await wrapper.setProps({ isGenerating: false });
    expect(narrativeRow(wrapper, 'a1').find('.turn-seal').classes()).toContain('is-pressed');
  });

  it('真实流程（非流式）：pending → accepted → 生成结束，印记出现并且只盖一次', async () => {
    vi.useFakeTimers();
    try {
      setFx(true);
      const messages = reactive<ChatMessage[]>([userMsg('u1', '走')]);
      const wrapper = mount(ChatFlow, {
        global: { stubs: { teleport: true } },
        props: { messages, isGenerating: true, streamingText: '' },
      });
      messages.push({ ...assistantMsg('a1', '洛恩推开门。'), storyTurnStatus: 'pending' });
      await flushPromises();
      expect(narrativeRow(wrapper, 'a1').find('.turn-seal').exists()).toBe(false);
      messages[1].storyTurnStatus = 'accepted';
      await flushPromises();

      await wrapper.setProps({ isGenerating: false });
      const seal = () => narrativeRow(wrapper, 'a1').find('.turn-seal');
      expect(seal().exists()).toBe(true);
      expect(seal().classes()).toContain('is-pressed');
      vi.advanceTimersByTime(2000);
      await flushPromises();
      expect(seal().classes()).not.toContain('is-pressed');

      // 同一回合不会因为别的 prop 变化再盖一次
      await wrapper.setProps({ streamingText: '' });
      expect(seal().classes()).not.toContain('is-pressed');
    } finally {
      vi.useRealTimers();
    }
  });

  it('失败 / 中止的生成不把上一回合的印再盖一遍', async () => {
    vi.useFakeTimers();
    try {
      setFx(true);
      const messages = reactive<ChatMessage[]>([userMsg('u1', '走')]);
      const wrapper = mount(ChatFlow, {
        global: { stubs: { teleport: true } },
        props: { messages, isGenerating: true, streamingText: '' },
      });
      messages.push({ ...assistantMsg('a1', '洛恩推开门。'), storyTurnStatus: 'pending' });
      await flushPromises();
      messages[1].storyTurnStatus = 'accepted';
      await wrapper.setProps({ isGenerating: false });
      const seal = () => narrativeRow(wrapper, 'a1').find('.turn-seal');
      expect(seal().classes()).toContain('is-pressed');
      vi.advanceTimersByTime(2000);
      await flushPromises();
      expect(seal().classes()).not.toContain('is-pressed');

      // 第二回合：失败（正文以 pending 推入后被标 failed）
      messages.push(userMsg('u2', '再走'));
      await wrapper.setProps({ isGenerating: true });
      messages.push({ ...assistantMsg('a2', '半截正文'), storyTurnStatus: 'pending' });
      await flushPromises();
      messages[3].storyTurnStatus = 'failed';
      await wrapper.setProps({ isGenerating: false });
      expect(seal().classes()).not.toContain('is-pressed');
      expect(wrapper.findAll('.turn-seal.is-pressed')).toHaveLength(0);

      // 第三回合：直接被中止，没有任何正文
      messages.push(userMsg('u3', '又走'));
      await wrapper.setProps({ isGenerating: true });
      await wrapper.setProps({ isGenerating: false });
      expect(wrapper.findAll('.turn-seal.is-pressed')).toHaveLength(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('通知行不盖印：状态写入失败通知（diagnostic）与战斗摘要', async () => {
    setFx(true);
    const messages = reactive<ChatMessage[]>([userMsg('u1', '走')]);
    const wrapper = mount(ChatFlow, {
      global: { stubs: { teleport: true } },
      props: { messages, isGenerating: true, streamingText: '' },
    });
    messages.push(
      { ...assistantMsg('a1', '洛恩推开门。'), storyTurnStatus: 'accepted' },
      { ...assistantMsg('n1', '[系统] story 部分状态未能写入: x'), diagnostic: true },
      assistantMsg('n2', '【战斗摘要】洛恩击退了狼群。'),
    );
    await flushPromises();
    await wrapper.setProps({ isGenerating: false });
    expect(narrativeRow(wrapper, 'n1').find('.turn-seal').exists()).toBe(false);
    expect(narrativeRow(wrapper, 'n2').find('.turn-seal').exists()).toBe(false);
    // 印盖在本回合的故事正文上，而不是盖在最后推进来的通知行上
    expect(narrativeRow(wrapper, 'a1').find('.turn-seal').classes()).toContain('is-pressed');
    expect(wrapper.findAll('.turn-seal')).toHaveLength(1);
  });

  /**
   * 回归：印记曾是条件插槽 `<template v-if #end>`，带动态插槽标记的子组件在父组件每次渲染时
   * 都被强制重渲染 —— 流式时 ChatFlow 每帧渲染一次，于是每条历史正文每帧重渲染一遍（闸门关也一样）。
   */
  it.each([false, true])('流式逐帧时历史正文零重渲染（闸门 %s，印记无变化）', async (fx) => {
    setFx(fx);
    const messages: ChatMessage[] = [];
    for (let i = 1; i <= 10; i++) {
      messages.push(userMsg(`u${i}`, '走'));
      messages.push({
        ...assistantMsg(`a${i}`, '第一段。\n\n第二段。'),
        storyTurnStatus: 'accepted',
      });
    }
    const wrapper = mount(ChatFlow, {
      global: { stubs: { teleport: true } },
      props: { messages, isGenerating: true, streamingText: '' },
    });
    await flushPromises();
    const history = wrapper.findAllComponents(BeautifiedNarrative);
    expect(history).toHaveLength(10);
    if (fx) expect(wrapper.findAll('.turn-seal')).toHaveLength(10);
    let renders = 0;
    for (const narrative of history) {
      const instance = (narrative.vm as unknown as { $: { render: (...a: unknown[]) => unknown } })
        .$;
      const original = instance.render;
      instance.render = function (this: unknown, ...args: unknown[]) {
        renders++;
        return original.apply(this, args);
      };
    }
    for (let frame = 1; frame <= 5; frame++) {
      await wrapper.setProps({ streamingText: '草稿 '.repeat(frame) });
      await flushPromises();
    }
    expect(wrapper.find('.streaming-content').exists()).toBe(true);
    expect(renders).toBe(0);
  });

  it('流式提交之后推进来的非故事行照常播放入场（不挂 settled、整段浮现）', async () => {
    setFx(true);
    const messages = reactive<ChatMessage[]>([userMsg('u1', '走')]);
    const wrapper = mount(ChatFlow, {
      global: { stubs: { teleport: true } },
      props: { messages, isGenerating: true, streamingText: '' },
    });
    await wrapper.setProps({ streamingText: '洛恩 推开 门' });
    await wrapper.setProps({ streamingText: '' });
    messages.push({ ...assistantMsg('a1', '洛恩推开门。'), storyTurnStatus: 'pending' });
    await flushPromises();
    messages.push({ ...assistantMsg('n1', '[系统] story 部分状态未能写入: x'), diagnostic: true });
    await flushPromises();
    expect(narrativeRow(wrapper, 'a1').classes()).toContain('bubble-row-settled');
    const notice = narrativeRow(wrapper, 'n1');
    expect(notice.classes()).not.toContain('bubble-row-settled');
    expect(notice.find('p.fx-ink-para').exists()).toBe(true);

    // 生成之外推进来的（战斗摘要）同样照常入场
    await wrapper.setProps({ isGenerating: false });
    messages.push(assistantMsg('n2', '【战斗摘要】洛恩击退了狼群。'));
    await flushPromises();
    const summary = narrativeRow(wrapper, 'n2');
    expect(summary.classes()).not.toContain('bubble-row-settled');
    expect(summary.find('p.fx-ink-para').exists()).toBe(true);
  });

  it('整条一次到达的新消息：段落整块浮现一次，保留入场动画', async () => {
    setFx(true);
    const messages = reactive<ChatMessage[]>([userMsg('u1', '走')]);
    const wrapper = mount(ChatFlow, { global: { stubs: { teleport: true } }, props: { messages } });
    messages.push(assistantMsg('a1', '第一段。\n\n第二段。'));
    await flushPromises();
    const row = narrativeRow(wrapper, 'a1');
    expect(row.classes()).not.toContain('bubble-row-settled');
    expect(row.findAll('p.fx-ink-para')).toHaveLength(2);
    expect(row.findAll('.fx-ink-chunk')).toHaveLength(0);
  });

  it('名字初次登场只标新消息，且跳过早先出现过的名字', async () => {
    setFx(true);
    game.characters = [
      { type: 'npc', name: '艾琳娜', location: '', inventory: [] },
      { type: 'npc', name: '洛恩', location: '', inventory: [] },
    ];
    const messages = reactive<ChatMessage[]>([
      userMsg('u1', '走'),
      assistantMsg('a1', '洛恩醒来。'),
    ]);
    const wrapper = mount(ChatFlow, { global: { stubs: { teleport: true } }, props: { messages } });
    expect(wrapper.findAll('.fx-first-name')).toHaveLength(0);

    messages.push(userMsg('u2', '找人'), assistantMsg('a2', '洛恩遇见了艾琳娜。'));
    await flushPromises();
    const marks = narrativeRow(wrapper, 'a2').findAll('.fx-first-name');
    expect(marks.map((m) => m.text())).toEqual(['艾琳娜']);
    expect(narrativeRow(wrapper, 'a1').findAll('.fx-first-name')).toHaveLength(0);
  });
});

describe('ChatFlow 原卡会话', () => {
  function session(): turnChat.TurnChatBinding {
    return {
      history: [
        {
          id: '0',
          parentId: null,
          saveId: 'card-test',
          kind: 'opening',
          data: { text: '推门进屋。', input: '', contentId: 'card', raw: '私有开场' },
        },
        {
          id: 'next',
          parentId: '0',
          saveId: 'card-test',
          kind: 'local',
          data: {
            text: '看见一本书。<think>不要展示</think><char_info>姓名：来客</char_info><nsfw>隐藏内容</nsfw>',
            input: '拾起 <img src=x> <nsfw>隐藏输入</nsfw>',
            raw: '私有回复',
            contentId: 'card',
          },
          presentation: {
            location: '窗边<nsfw>隐藏地点</nsfw>',
            summary: '拿到了书。<UpdateVariable>变量原文</UpdateVariable>',
          },
        },
      ],
      input: '继续阅读',
      blocked: false,
      canSend: true,
      canCancel: false,
      hint: '输入行动',
      revising: false,
    };
  }

  beforeEach(() => {
    setActivePinia(createPinia());
    vi.clearAllMocks();
    game.generationMode = 'direct';
    game.pendingOptions = ['旧档行动'];
    game.pendingInput = '旧档待填内容';
    game.isRewriting = true;
    useSettingsStore().settings.nsfwContent = false;
    useSettingsStore().settings.imageGenMode = 'off';
  });

  afterEach(() => {
    game.pendingOptions = [];
    game.pendingInput = null;
    game.isRewriting = false;
    game.generationMode = 'agent';
  });

  it('输入和流式增量不重绘历史，通知筛选、润色和动态操作栏仍即时更新', async ({
    onTestFinished,
  }) => {
    const label = vi.spyOn(turnChat, 'noticeLabel');
    onTestFinished(() => {
      label.mockRestore();
    });
    const turn = session();
    turn.history = Array.from({ length: 8 }, (_, i) => ({
      ...turn.history[1],
      id: String(i),
      data: { ...turn.history[1].data, text: '正文' + i, input: '输入' + i },
      presentation: { notices: [{ type: 'item_gen' as const, name: '甲', details: ['乙'] }] },
    }));
    const state = reactive({ input: '', draft: '', action: '甲', visible: true });
    const wrapper = mount(
      defineComponent(() => () => {
        // 模拟游戏页动态插槽。父级每次渲染都创建新的操作栏函数。
        const action = state.action;
        return h(
          ChatFlow,
          {
            turn: { ...turn, input: state.input },
            isGenerating: true,
            streamingText: state.draft,
            systemEventsVisible: state.visible,
          },
          action ? { 'turn-actions': () => h('button', { id: 'action' }, action) } : {},
        );
      }),
      { global: { plugins: [getActivePinia()!] } },
    );
    expect(wrapper.findAll('.floor-notice')).toHaveLength(8);
    expect(label).toHaveBeenCalled();
    label.mockClear();
    for (let i = 1; i <= 4; i++) {
      state.input += '甲';
      state.draft += '乙';
      await nextTick();
    }
    expect(wrapper.get('.streaming-content').text()).toBe('乙乙乙乙');
    expect(label.mock.calls).toHaveLength(0);
    state.action = '丙';
    await nextTick();
    expect(wrapper.get('#action').text()).toBe('丙');
    state.action = '';
    state.visible = false;
    await nextTick();
    expect(wrapper.find('#action').exists()).toBe(false);
    expect(wrapper.find('.floor-notice').exists()).toBe(false);
    turn.rewrites = { 7: '更新后的正文' };
    state.visible = true;
    await nextTick();
    expect(wrapper.get('[data-floor="7"]').text()).toContain('更新后的正文');
    expect(wrapper.findAll('.floor-notice')).toHaveLength(8);
  });

  it('同一聊天区只合并一次楼层美化规则，配置变化后重新合并', async ({ onTestFinished }) => {
    const resolve = vi.spyOn(beautifier, 'resolveAutoEnable');
    onTestFinished(() => {
      resolve.mockRestore();
    });
    useSettingsStore().settings.beautifierEnabled = true;
    const turn = session();
    turn.history[0].data.text = '<row>甲</row>';
    const wrapper = mount(ChatFlow, {
      props: { turn },
      global: { plugins: [getActivePinia()!] },
    });
    expect(wrapper.findAll('.bubble-row-narrative')).toHaveLength(2);
    expect(resolve).toHaveBeenCalledTimes(1);
    const store = useBeautifierStore();
    store.presetRules = [
      {
        id: 'row',
        name: '测试卡',
        scope: 'maintext',
        enabled: true,
        order: 1,
        isBuiltin: true,
        pattern: '<row>(.*?)</row>',
        flags: 'g',
        replacement: '<b>$1</b>',
      },
    ];
    await nextTick();
    expect(resolve).toHaveBeenCalledTimes(2);
    expect(wrapper.get('[data-floor="0"] iframe').attributes('title')).toContain('测试卡');
    store.presetRules[0].replacement = '<script>"$1"</script>';
    await nextTick();
    expect(resolve).toHaveBeenCalledTimes(3);
    expect(wrapper.find('[data-floor="0"] iframe').exists()).toBe(false);
    expect(wrapper.get('[data-floor="0"]').text()).toContain('甲');
  });

  it('原卡在窗口尺寸变化时跟随末尾，向上阅读时保持原位，卸载后停止观察', async ({
    onTestFinished,
  }) => {
    let resize!: () => void;
    const disconnect = vi.fn();
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(callback: () => void) {
          resize = callback;
        }
        observe() {}
        disconnect = disconnect;
      },
    );
    onTestFinished(() => {
      vi.unstubAllGlobals();
    });
    const wrapper = mount(ChatFlow, { props: { turn: session() } });
    await flushPromises();
    const box = wrapper.get('.chat-messages');
    const el = box.element;
    Object.defineProperties(el, { scrollHeight: { value: 1100 }, clientHeight: { value: 370 } });
    resize();
    await flushPromises();
    expect(el.scrollTop).toBe(1100);
    el.scrollTop = 220;
    await box.trigger('scroll');
    resize();
    await flushPromises();
    expect(el.scrollTop).toBe(220);
    expect(wrapper.find('.latest-dock').exists()).toBe(true);
    wrapper.unmount();
    expect(disconnect).toHaveBeenCalled();
  });

  it('共用原版气泡、消息工具和行动浮层，只投影活动分支的可见字段', async () => {
    const turn = session();
    const lines = turnChat.turnChatMessages(turn.history, (s) => s ?? '');
    expect(lines.map((m) => m.role)).toEqual(['assistant', 'user', 'assistant']);
    expect(JSON.stringify(lines)).not.toContain('私有');
    const wrapper = mount(ChatFlow, {
      global: { stubs: { teleport: true } },
      props: { turn, messages: [assistantMsg('next', '旧档正文')] },
      slots: {
        'after-messages': '<button>原卡选项</button>',
        'before-input': '<span>场外讨论</span>',
        'turn-actions': '<button class="turn-action">重新生成</button>',
      },
    });
    expect(wrapper.get('[data-floor="0"]').text()).toContain('序章');
    expect(wrapper.get('.bubble-player').text()).toContain('拾起 <img src=x>');
    expect(wrapper.find('img').exists()).toBe(false);
    const row = wrapper.get('[data-floor="1"]');
    expect(row.text()).toContain('第 1 楼 · 本地行动');
    expect(row.text()).toContain('窗边');
    expect(row.get('.narrative-body.beautified-narrative').text()).toContain('看见一本书');
    expect(row.get('.turn-character-entrance').text()).toContain('来客');
    expect(row.get('.floor-summary').text()).toContain('拿到了书');
    expect(wrapper.text()).not.toMatch(/私有|旧档|隐藏|变量原文|不要展示|润色/);
    expect(wrapper.get('.chat-flow').text()).toContain('场外讨论');
    expect(wrapper.findAll('.turn-actions')).toHaveLength(1);
    expect(row.get('.turn-actions').text()).toContain('重新生成');
    expect(row.get('.turn-actions').text()).toContain('复制');
    await flushPromises();
    await row.trigger('contextmenu');
    expect(wrapper.get('.ctx-menu').text()).toContain('复制');
    expect(wrapper.get('.ctx-menu').text()).not.toMatch(/配图|润色|编辑回复/);
    await wrapper.get('[title="可选行动"]').trigger('click');
    expect(wrapper.get('.options-popup').text()).toContain('原卡选项');
    expect(game.clearPendingInput).not.toHaveBeenCalled();
    useSettingsStore().settings.nsfwContent = true;
    await flushPromises();
    expect(wrapper.text()).toContain('隐藏内容');
    expect(wrapper.text()).toContain('隐藏地点');
  });

  it('楼层通知按分类独立开关，保留时间、展开详情和底部状态更新入口', async () => {
    const turn = session();
    turn.history[1].presentation = {
      createdAt: 123456,
      clock: '纪元1年-1月-2日',
      changeCount: 4,
      notices: [
        { type: 'item_gen', name: '书', details: ['主角 · 背包 · 数量 1'] },
        {
          type: 'quest_update',
          name: '访客',
          details: ['进展 找到了书<nsfw>隐秘</nsfw><think>私有</think>'],
        },
      ],
    };
    const wrapper = mount(ChatFlow, {
      props: { turn, systemEventsVisible: true, systemEventFilters: { item_gen: false } },
    });
    expect(wrapper.find('[data-event="item_gen"]').exists()).toBe(false);
    const quest = wrapper.get('[data-event="quest_update"]');
    expect(quest.get('summary').text()).toContain('任务进度 · 访客');
    expect(quest.get('time').text()).toMatch(/\d\d:\d\d/);
    expect((quest.element as HTMLDetailsElement).open).toBe(false);
    await quest.get('summary').trigger('click');
    expect((quest.element as HTMLDetailsElement).open).toBe(true);
    expect(quest.text()).toContain('纪元1年-1月-2日');
    expect(quest.text()).toContain('找到了书');
    expect(quest.text()).not.toMatch(/隐秘|私有/);
    expect(wrapper.get('button.floor-changes').text()).toContain('本楼状态更新 · 4 项');
    await wrapper.setProps({ systemEventFilters: { item_gen: true, quest_update: false } });
    expect(wrapper.findAll('.floor-notice')).toHaveLength(1);
    expect(wrapper.get('summary.floor-notice-heading').text()).toContain('新物品获得 · 书');
    await wrapper.setProps({ systemEventsVisible: false });
    expect(wrapper.find('.floor-notice').exists()).toBe(false);
    expect(wrapper.find('button.floor-changes').exists()).toBe(false);
    expect(wrapper.text()).toContain('看见一本书');
  });

  it('受控行动回填不丢草稿，禁用发送和停止按钮分别由会话控制', async () => {
    const turn = session();
    const wrapper = mount(ChatFlow, { props: { turn }, attachTo: document.body });
    wrapper.vm.focusInput();
    await flushPromises();
    const field = wrapper.get<HTMLTextAreaElement>('textarea[aria-label="玩家行动"]');
    expect(document.activeElement).toBe(field.element);
    expect(field.element.value).toBe('继续阅读');
    await field.setValue('坐到窗边');
    expect(wrapper.emitted('update:input')).toEqual([['坐到窗边']]);
    const edited = { ...turn, input: '坐到窗边', revising: true };
    await wrapper.setProps({ turn: { ...edited, canSend: false } });
    expect(field.element.disabled).toBe(false);
    expect(wrapper.get<HTMLButtonElement>('[aria-label="生成新分支"]').element.disabled).toBe(true);
    await field.trigger('keydown', { key: 'Enter' });
    expect(wrapper.emitted('send')).toBeUndefined();
    await wrapper.setProps({ turn: edited });
    await field.trigger('keydown', { key: 'Enter', isComposing: true });
    await field.trigger('keydown', { key: 'Enter', shiftKey: true });
    await field.trigger('keydown', { key: 'Enter', ctrlKey: true });
    expect(wrapper.emitted('send')).toEqual([['坐到窗边']]);
    expect(wrapper.emitted('update:input')).toHaveLength(1);
    expect(field.element.value).toBe('坐到窗边');
    await wrapper.setProps({ turn: { ...edited, blocked: true }, isGenerating: true });
    expect(field.element.disabled).toBe(true);
    expect(wrapper.find('.stop-btn').exists()).toBe(false);
    await wrapper.setProps({ turn: { ...edited, blocked: true, canCancel: true } });
    await wrapper.get('[aria-label="取消生成"]').trigger('click');
    expect(wrapper.emitted('stop')).toHaveLength(1);
    await wrapper.setProps({ turn: { ...turn, input: '' }, isGenerating: false });
    expect(field.element.value).toBe('');
  });

  it('演出关闭时流式预览沿用原卡过滤，活动和隐藏信息不会进正文', async () => {
    const turn = { ...session(), status: '正在书写', blocked: true, canCancel: true };
    const wrapper = mount(ChatFlow, { props: { turn, isGenerating: true } });
    expect(wrapper.get('.thinking-text').text()).toBe('正在书写');
    await wrapper.setProps({ streamingText: '屋外下雨。<nsfw>隐藏文字</nsfw><think>未完成' });
    expect(wrapper.get('.streaming-content').text()).toBe('屋外下雨。');
    expect(wrapper.find('.staged-narrative').exists()).toBe(false);
    await wrapper.setProps({ streamingText: '屋外下雨。<UpdateVariable><JSONPatch>隐藏变量' });
    expect(wrapper.get('.streaming-content').text()).toBe('屋外下雨。');
  });

  it('关闭互动式推进时直接显示全文，忽略旧版全局开启设置', async () => {
    Object.assign(useSettingsStore().settings, { stagedNarrative: true });
    const turn = { ...session(), interactiveProgression: false, canCancel: true };
    const wrapper = mount(ChatFlow, { props: { turn, isGenerating: true } });
    await wrapper.setProps({ streamingText: '第一段。\n\n第二段。' });
    expect(wrapper.get('.streaming-content').text()).toContain('第二段。');
    expect(wrapper.find('.staged-narrative').exists()).toBe(false);
    wrapper.unmount();
  });

  it.each([
    { enabled: true, matches: true },
    { enabled: false, matches: true },
    { enabled: true, matches: false },
  ])('相邻标签只在共同命中一条规则时合为一节：%o', async ({ enabled, matches }) => {
    useSettingsStore().settings.beautifierEnabled = enabled;
    useBeautifierStore().presetRules = [
      {
        id: 'paired',
        name: '双栏',
        isBuiltin: true,
        scope: 'maintext',
        enabled: true,
        order: 1,
        pattern: '<row>(.*?)</row>\\s*<row>(.*?)</row>',
        flags: 'g',
        replacement: '<b>$1 / $2</b>',
      },
    ];
    const turn = { ...session(), interactiveProgression: true, canCancel: true };
    const wrapper = mount(ChatFlow, { props: { turn } });
    await wrapper.setProps({ isGenerating: true });
    const text = '<row>左</row>\n\n' + (matches ? '<row>右</row>' : '<other>右</other>');
    const story = {
      ...turn.history[1],
      id: 'pair',
      parentId: 'next',
      kind: 'story' as const,
      data: { ...turn.history[1].data, text },
    };
    await wrapper.setProps({
      turn: { ...turn, history: [...turn.history, story] },
      isGenerating: false,
    });
    const stage = wrapper.get('.staged-narrative');
    if (enabled && matches) {
      expect(stage.get('iframe').attributes('title')).toContain('双栏');
      expect(wrapper.find('.stage-bar').exists()).toBe(false);
    } else {
      expect(stage.text()).toBe('左');
      await wrapper.get('.chat-messages').trigger('click');
      expect(stage.text()).toContain('右');
    }
  });

  it.for([false, true])(
    '普通模式在角色面板收齐时登场一次，全文可读（流式 %s）',
    async (stream, { onTestFinished }) => {
      syncFxGate(true);
      onTestFinished(() => {
        syncFxGate(false);
      });
      useSettingsStore().settings.beautifierEnabled = false;
      const turn = { ...session(), interactiveProgression: false, canCancel: true };
      const wrapper = mount(ChatFlow, { props: { turn } });
      expect(wrapper.get('[data-floor="1"] .turn-character-entrance').classes()).not.toContain(
        'is-drawing',
      );
      await wrapper.setProps({ isGenerating: true });
      const before =
        '门开了。<!-- charSheet: 计算 --><char_info>\n姓名: 来者\n等级: 16\n技能:\n  - 名称: 镜步\n    消耗: 动作: 150MP\n';
      const text = before + '</char_info>她收起伞。';
      if (stream) {
        await wrapper.setProps({ streamingText: before });
        expect(wrapper.get('.streaming-content').text()).toBe('门开了。');
        await wrapper.setProps({ streamingText: text });
        expect(
          wrapper.get('.streaming-content .turn-character-entrance.is-drawing .ill-name').text(),
        ).toBe('来者');
      }
      const story = {
        ...turn.history[1],
        id: 'arrival',
        kind: 'story' as const,
        data: { ...turn.history[1].data, text },
      };
      await wrapper.setProps({
        turn: { ...turn, history: [...turn.history, story] },
        streamingText: '',
        isGenerating: false,
      });
      const row = wrapper.get('[data-floor="2"]');
      expect(row.findAll('.turn-character-entrance')).toHaveLength(1);
      expect(row.get('.turn-character-entrance').classes().includes('is-drawing')).toBe(!stream);
      expect(row.text()).toMatch(/门开了。.*来者.*她收起伞。/);
      expect(row.text()).not.toMatch(/计算|消耗|char_info/);
      expect(wrapper.find('.staged-narrative, .stage-bar').exists()).toBe(false);
      await row.get('[data-show="skills"]').trigger('click');
      await flushPromises();
      expect(document.body.querySelector('.viewer-scroll')?.textContent).toContain('镜步');
      wrapper.unmount();
    },
  );

  it('角色卡只跟随 char_info，打开技能不推进，草稿交接后保留已读位置和资料', async () => {
    const turn = {
      ...session(),
      interactiveProgression: true,
      draftProfiles: { 来者: { entranceQuote: '霜落无声。', raceColor: '#A9DBC3' } },
    };
    const wrapper = mount(ChatFlow, { props: { turn } });
    await wrapper.setProps({ isGenerating: true });
    const before =
      '门开了。<beat enter="多余名字"/><!--charThink: 隐藏--><char_info>\n姓名: 来者\n等级: 16\n\n技能:\n  - 名称: 碎雪七势\n    类型: 主动\n    消耗: 20 SP\n';
    await wrapper.setProps({ streamingText: before });
    expect(wrapper.get('.staged-narrative').text()).not.toMatch(/来者|技能|隐藏/);
    const text = before + '</char_info>一枚银币滚来。<beat/>灯光暗了。';
    await wrapper.setProps({ streamingText: text });
    await wrapper.get('.chat-messages').trigger('click');
    const stage = wrapper.get('.staged-narrative');
    expect(stage.findAll('.stage-entrance')).toHaveLength(1);
    expect(stage.text()).toContain('霜落无声。');
    expect(stage.text()).not.toMatch(/多余名字|灯光暗了|碎雪七势/);
    await stage.get('[data-show="skills"]').trigger('click');
    await flushPromises();
    expect(document.body.querySelector('.viewer-scroll')?.textContent).toContain('碎雪七势');
    const story = {
      ...turn.history[1],
      id: 'story',
      kind: 'story' as const,
      data: { ...turn.history[1].data, text },
      presentation: { visualProfiles: turn.draftProfiles },
    };
    await wrapper.setProps({
      turn: { ...turn, history: [...turn.history, story] },
      isGenerating: false,
      streamingText: '',
    });
    expect(document.body.querySelector('.viewer-scroll')?.textContent).toContain('碎雪七势');
    expect(wrapper.get('[data-floor="2"]').text()).not.toContain('灯光暗了');
    document.body.querySelector<HTMLButtonElement>('.viewer .head-close')?.click();
    await flushPromises();
    expect(wrapper.get('[data-floor="2"] .stage-entrance').classes()).not.toContain('is-drawing');
    await wrapper.get('.chat-messages').trigger('click');
    expect(wrapper.get('[data-floor="2"]').text()).toContain('灯光暗了');
  });

  it('空格推进流式正文，交接后保留进度，回车读完才显示新楼操作', async () => {
    const turn = { ...session(), interactiveProgression: true, canCancel: true };
    const wrapper = mount(ChatFlow, {
      props: { turn },
      slots: { 'turn-actions': '<button id="action">操作</button>' },
      global: { plugins: [getActivePinia()!] },
    });
    const text = '甲<beat/>乙<beat/>丙';
    await wrapper.setProps({ isGenerating: true });
    await wrapper.setProps({ streamingText: text });
    window.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', cancelable: true }));
    await nextTick();
    expect(wrapper.findAll('.stage-section').map((s) => s.text())).toEqual(['甲', '乙']);
    const story = {
      ...turn.history[1],
      id: 'new',
      parentId: 'next',
      kind: 'story' as const,
      data: { ...turn.history[1].data, text },
    };
    await wrapper.setProps({
      turn: { ...turn, history: [...turn.history, story], canCancel: false },
      isGenerating: false,
      streamingText: '',
    });
    expect(wrapper.findAll('.stage-section').map((s) => s.text())).toEqual(['甲', '乙']);
    expect(wrapper.find('#action').exists()).toBe(false);
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', cancelable: true }));
    await nextTick();
    expect(wrapper.findAll('.stage-section').map((s) => s.text())).toEqual(['甲', '乙', '丙']);
    expect(wrapper.get('[data-floor="2"] #action').text()).toBe('操作');
  });

  it('演出交接只播放刚生成的楼，读完再给行动、摘要与更新，换支不重播', async () => {
    Object.assign(useSettingsStore().settings, { stagedNarrative: false });
    const turn = { ...session(), interactiveProgression: true };
    const wrapper = mount(ChatFlow, {
      props: { turn, systemEventsVisible: true },
      slots: { 'after-messages': '<button>选项</button>' },
    });
    expect(wrapper.find('.staged-narrative').exists()).toBe(false);
    await wrapper.setProps({ isGenerating: true });
    const text = '门口传来响声。<think>内部\n\n<beat/>秘密</think><beat/>有人来访。';
    await wrapper.setProps({ streamingText: text });
    expect(wrapper.get('.staged-narrative').text()).toContain('门口传来响声。');
    expect(wrapper.text()).not.toMatch(/内部|秘密|有人来访/);
    const story = {
      ...turn.history[1],
      id: 'new',
      parentId: 'next',
      kind: 'story' as const,
      data: { ...turn.history[1].data, text },
      presentation: { summary: '新摘要', createdAt: 123456, changeCount: 3 },
    };
    await wrapper.setProps({
      turn: { ...turn, history: [...turn.history, story] },
      isGenerating: false,
      streamingText: '',
    });
    const row = wrapper.get('[data-floor="2"]');
    expect(row.get('.staged-narrative').text()).toContain('门口传来响声。');
    expect(row.text()).not.toMatch(/新摘要|有人来访|本楼状态更新/);
    expect(wrapper.find('[title="可选行动"]').exists()).toBe(false);
    await wrapper.get('.chat-messages').trigger('click');
    expect(row.text()).toContain('有人来访。');
    expect(row.text()).toContain('本楼状态更新 · 3 项');
    expect(row.text()).toContain('新摘要');
    expect(row.get('.bubble-time').text()).toMatch(/\d\d:\d\d/);
    expect(wrapper.find('[title="可选行动"]').exists()).toBe(true);
    await wrapper.setProps({
      turn: { ...turn, history: [...turn.history, { ...story, id: 'other' }] },
    });
    expect(wrapper.find('.staged-narrative').exists()).toBe(false);
    expect(wrapper.text()).toContain('有人来访。');
  });

  it('右键复制、编辑回复、查看更新和回退使用当前分支，行动点选沿用原卡设置', async () => {
    const turn = reactive(session());
    const head = turn.history[1];
    head.kind = 'story';
    head.presentation = { changeCount: 2 };
    const edit = vi.fn();
    const open = vi.fn();
    const fill = vi.fn();
    const floor = {
      saveId: 'card-test',
      floorId: 'next',
      open,
      fill,
      rollback: vi.fn(),
    };
    const pick = vi.fn();
    const copy = vi.fn();
    Object.assign(navigator, { clipboard: { writeText: copy } });
    const wrapper = mount(
      defineComponent({
        setup() {
          provideFloorUI(floor as unknown as FloorUI);
          return () =>
            h(
              ChatFlow,
              { turn, systemEventsVisible: true, onEditReply: edit },
              {
                'after-messages': () =>
                  h(TurnChoices, {
                    items: ['拿起书'],
                    disabled: false,
                    canRequest: true,
                    onPick: pick,
                  }),
              },
            );
        },
      }),
      { global: { stubs: { teleport: true } } },
    );
    const row = wrapper.get('[data-floor="1"]');
    await row.get('.system-notif').trigger('click');
    expect(open).toHaveBeenCalledWith('records', 'next');
    await wrapper.get('[title="可选行动"]').trigger('click');
    await wrapper.get('.options-popup section button').trigger('click');
    expect(pick).toHaveBeenCalledWith('拿起书', 'fill');
    expect(wrapper.find('.options-popup').exists()).toBe(false);
    await row.trigger('contextmenu');
    await wrapper.get('.ctx-menu .fa-copy').trigger('click');
    expect(copy).toHaveBeenCalledWith('看见一本书。\n姓名：来客');
    await row.trigger('contextmenu');
    expect(wrapper.get('.ctx-menu').text()).toContain('编辑回复');
    expect(wrapper.get('.ctx-menu').text()).not.toMatch(/润色|还原/);
    expect(row.text()).not.toContain('编辑回复');
    await wrapper.get('.ctx-menu .fa-pen').trigger('click');
    expect(edit).toHaveBeenCalledOnce();
    expect(wrapper.find('.ctx-menu').exists()).toBe(false);
    await wrapper.get('[data-floor="0"]').trigger('contextmenu');
    expect(wrapper.get('.ctx-menu').text()).not.toContain('编辑回复');
    await wrapper.get('.bubble-row-player').trigger('contextmenu');
    expect(wrapper.get('.ctx-menu').text()).not.toContain('编辑回复');
    await wrapper.get('.ctx-menu .fa-rotate-left').trigger('click');
    await flushPromises();
    expect(floor.rollback).toHaveBeenCalledOnce();
    expect(fill).not.toHaveBeenCalled();
    expect(game.rollbackOneTurn).not.toHaveBeenCalled();
  });

  it('读取旧版润色时保留原图、行动卡、角色和分节，不触发收费操作', () => {
    useSettingsStore().settings.imageGenMode = 'auto';
    const show = (rewritten: boolean) => {
      const turn = reactive(session());
      const head = turn.history[1];
      head.id = 'illustrated';
      head.saveId = 'save_1';
      head.kind = 'story';
      head.data.text = [
        '出发。',
        '<scene_image title="山路">图意甲</scene_image>',
        '<beat enter="小陆"/>',
        '停步。',
        '<action_info>\n|行动者|小陆|\n|行动|查看路标|\n</action_info>',
        '<char_info>姓名：小陆</char_info>',
        '<scene_image title="小村">图意乙</scene_image>',
        '回家。',
      ].join('');
      if (rewritten)
        turn.rewrites = {
          illustrated: head.data.text.replace('停步。', '驻足。').replace('回家。', '暮色中归来。'),
        };
      const wrapper = mount(
        {
          setup() {
            provideFloorUI({
              saveId: head.saveId,
              floorId: head.id,
            } as unknown as FloorUI);
            return () => h(ChatFlow, { turn });
          },
        },
        { global: { plugins: [getActivePinia()!] } },
      );
      const row = wrapper.get('[data-floor="1"]');
      const body = row.get('.narrative-body');
      expect(body.findAll('img.si-img').map((img) => img.attributes('src'))).toEqual([
        'blob:图0',
        'blob:图1',
        'blob:图2',
      ]);
      expect(body.get('.action-panel-card').text()).toContain('查看路标');
      expect(body.get('.turn-character-entrance').text()).toContain('小陆');
      expect(body.text()).not.toMatch(/图意|【第|scene_image/);
      expect(body.text()).toContain(rewritten ? '暮色中归来。' : '回家。');
      expect(body.html()).toMatch(
        /出发。[^]*blob:图0[^]*(驻足|停步)。[^]*查看路标[^]*小陆[^]*blob:图1[^]*(归来|回家)。[^]*blob:图2/,
      );
      const line = turnChat.turnChatMessages(turn.history, (s) => s ?? '', turn.rewrites).pop()!;
      expect(line.stage?.enters).toEqual([]);
      expect(line.stage?.breaks).toEqual([line.content.indexOf(rewritten ? '驻足' : '停步')]);
      expect(row.text()).not.toMatch(/润色|还原/);
      wrapper.unmount();
    };
    show(false);
    show(true);
    expect(images.generate).not.toHaveBeenCalled();
  });

  it('按当前分支定位、输入时不抢滚动、同深度换支后重新定位，保留到最新入口', async ({
    onTestFinished,
  }) => {
    const turn = session();
    const wrapper = mount(ChatFlow, { props: { turn } });
    await flushPromises();
    const el = wrapper.get('.chat-messages').element;
    Object.defineProperties(el, { scrollHeight: { value: 900 }, clientHeight: { value: 350 } });
    const bounds = vi
      .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
      .mockImplementation(function (this: HTMLElement) {
        if (this.hasAttribute('data-floor-input')) return new DOMRect(0, 360 - el.scrollTop, 0, 0);
        if (this.hasAttribute('data-floor')) return new DOMRect(0, 20 - el.scrollTop, 0, 0);
        return new DOMRect();
      });
    onTestFinished(() => {
      bounds.mockRestore();
    });
    wrapper.vm.scrollToFloor(0);
    await flushPromises();
    expect(el.scrollTop).toBe(20);
    await wrapper.setProps({ turn: { ...turn, input: '另一个想法' } });
    expect(el.scrollTop).toBe(20);
    await wrapper.setProps({ turn: { ...turn, history: [...turn.history] } });
    expect(el.scrollTop).toBe(20);
    const sibling = { ...turn.history[1], id: 'sibling' };
    await wrapper.setProps({ turn: { ...turn, history: [turn.history[0], sibling] } });
    await flushPromises();
    expect(el.scrollTop).toBe(360);
    await wrapper.get('.latest-dock button').trigger('click');
    await flushPromises();
    expect(el.scrollTop).toBe(900);
    expect(wrapper.find('.latest-dock').exists()).toBe(false);
  });
});
