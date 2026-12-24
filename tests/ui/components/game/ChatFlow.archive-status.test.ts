/**
 * ChatFlow.archive-status.test.ts — CTX-03 前台「正在保存记忆」与后台「后台完善归档 X/Y」
 * 及失败/重试状态的非阻塞 UI 展示验证。
 *
 * @vitest-environment jsdom
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { reactive } from 'vue';
import { mount } from '@vue/test-utils';
import {
  createIdleArchiveRefinementState,
  isForegroundSavingMemory,
  presentArchiveRefinementState,
} from '../../../../src/ui/lib/story-archive-status';
import { agentActivityLabel } from '../../../../src/ui/lib/agent-activity';

const retrySpy = vi.fn(async () => {});
const dismissSpy = vi.fn();

const mockGame = reactive<any>({
  activeSaveId: 's1',
  activeSave: { id: 's1', metadata: { storyContextV2: { schema: 1, markedAt: 1 } } },
  messages: [],
  characters: [],
  displayCharacters: [],
  isGenerating: false,
  isRewriting: false,
  isAgentCombat: false,
  pendingOptions: [],
  pendingInput: '',
  clearPendingInput: vi.fn(),
  agentActivityRuns: [],
  currentAgentActivityRun: null,
  archiveRefinement: createIdleArchiveRefinementState('s1'),
  retryStoryArchiveRefinements: retrySpy,
  dismissArchiveEmbeddingWarning: dismissSpy,
});

vi.mock('../../../../src/ui/stores/game-store', () => ({ useGameStore: () => mockGame }));
vi.mock('../../../../src/ui/stores/settings-store', () => ({
  useSettingsStore: () => ({
    settings: {
      stagedNarrative: false,
      stagedControlsCollapsed: false,
      systemEventsVisible: true,
      systemEventFilters: {},
      fontSize: 15,
      messageDisplayMode: 'compact',
    },
  }),
}));
vi.mock('../../../../src/ui/stores/ui-store', () => ({
  useUIStore: () => ({ toast: vi.fn() }),
}));
vi.mock('../../../../src/ui/stores/scene-image-store', () => ({
  useSceneImageStore: () => ({
    forMessage: () => [],
    images: [],
  }),
}));
vi.mock('../../../../src/ui/composables/useManualSceneImage', () => ({
  useManualSceneImage: () => ({
    quotaPending: { value: null },
    imageBusy: { value: false },
    requestImage: vi.fn(),
    confirmQuota: vi.fn(),
    dismissQuota: vi.fn(),
  }),
}));
vi.mock('../../../../src/ui/composables/useBeautify', () => ({
  useBeautify: () => ({ process: (s: string) => s }),
}));

import ChatFlow from '../../../../src/ui/components/game/ChatFlow.vue';

beforeEach(() => {
  retrySpy.mockClear();
  dismissSpy.mockClear();
  mockGame.isGenerating = false;
  mockGame.currentAgentActivityRun = null;
  mockGame.archiveRefinement = createIdleArchiveRefinementState('s1');
});

describe('CTX-03 UI 状态区分：前台保存记忆 vs 后台非阻塞归档完善', () => {
  it('纯函数投影：前台 memory_save 映射「正在保存记忆」，后台分别输出进度/暂停/失败重试/向量告警', () => {
    expect(agentActivityLabel('memory_save')).toBe('正在保存记忆');
    expect(
      isForegroundSavingMemory({
        id: 'r1',
        sourceMessageId: 'u1',
        status: 'running',
        startedAt: 1,
        standalone: false,
        steps: [
          {
            id: 'r1:memory_save:1',
            agentId: 'memory_save',
            label: '正在保存记忆',
            status: 'running',
            startedAt: 2,
            tools: [],
          },
        ],
      }),
    ).toBe(true);

    expect(
      presentArchiveRefinementState({
        saveId: 's1',
        status: 'running',
        completed: 0,
        total: 2,
        current: 1,
        activeEventName: '铸剑',
        failedCount: 0,
      }),
    ).toMatchObject({
      visible: true,
      tone: 'progress',
      text: '后台完善归档 1/2',
      detail: '铸剑',
      canRetry: false,
    });

    expect(
      presentArchiveRefinementState({
        saveId: 's1',
        status: 'failed',
        completed: 1,
        total: 2,
        current: 2,
        failedCount: 1,
        lastError: 'timeout',
      }),
    ).toMatchObject({
      visible: true,
      tone: 'warning',
      text: '后台完善归档失败（1 项待重试）',
      detail: 'timeout',
      canRetry: true,
    });
  });

  it('ChatFlow：保存记忆时输入框显示「正在保存记忆…」，完成后立即解锁且单独显示「后台完善归档 1/2」与失败重试按钮', async () => {
    mockGame.isGenerating = true;
    mockGame.currentAgentActivityRun = {
      id: 'r1',
      sourceMessageId: 'u1',
      status: 'running',
      startedAt: 1,
      standalone: false,
      steps: [
        {
          id: 'r1:memory_save:1',
          agentId: 'memory_save',
          label: '正在保存记忆',
          status: 'running',
          startedAt: 2,
          tools: [],
        },
      ],
    };
    const wrapper = mount(ChatFlow, {
      props: { messages: [], isGenerating: true },
      global: { stubs: { teleport: true, TurnActivityLedger: true } },
    });

    // 前台正在保存记忆：输入框禁用并显示「正在保存记忆…」
    const textarea = wrapper.get('textarea.input-field');
    expect((textarea.element as HTMLTextAreaElement).disabled).toBe(true);
    expect(textarea.attributes('placeholder')).toContain('正在保存记忆');
    expect(wrapper.find('[data-testid="archive-refinement-status"]').exists()).toBe(false);

    // 保存完成后立即解锁输入，同时后台完善归档 1/2 独立显示且不禁用输入
    mockGame.isGenerating = false;
    mockGame.currentAgentActivityRun = null;
    mockGame.archiveRefinement = {
      saveId: 's1',
      status: 'running',
      completed: 0,
      total: 2,
      current: 1,
      activeEventName: '铸剑',
      failedCount: 0,
    };
    await wrapper.setProps({ isGenerating: false });

    expect((wrapper.get('textarea.input-field').element as HTMLTextAreaElement).disabled).toBe(
      false,
    );
    const bgBar = wrapper.get('[data-testid="archive-refinement-status"]');
    expect(bgBar.text()).toContain('后台完善归档 1/2');
    expect(bgBar.text()).toContain('铸剑');

    // 后台部分失败：显示失败状态与可点击的「重试」按钮，且输入框仍保持可用
    mockGame.archiveRefinement = {
      saveId: 's1',
      status: 'failed',
      completed: 1,
      total: 2,
      current: 2,
      failedCount: 1,
      lastError: 'HTTP 503',
    };
    await wrapper.vm.$nextTick();

    expect((wrapper.get('textarea.input-field').element as HTMLTextAreaElement).disabled).toBe(
      false,
    );
    expect(wrapper.get('[data-testid="archive-refinement-status"]').text()).toContain(
      '后台完善归档失败（1 项待重试）',
    );
    await wrapper.get('[data-testid="archive-refinement-retry"]').trigger('click');
    expect(retrySpy).toHaveBeenCalledTimes(1);
  });
});
