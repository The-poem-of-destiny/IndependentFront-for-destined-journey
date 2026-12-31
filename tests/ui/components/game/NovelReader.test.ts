/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { nextTick } from 'vue';
import { getBuiltinRules } from '@engine/story/beautifier';
import type { BeautifierRule } from '@engine/types/types';
import type { TurnChatBinding } from '@ui/lib/turn-chat';
import { useSettingsStore } from '@ui/stores/settings-store';
import { useBeautifierStore } from '@ui/stores/beautifier-store';
import ChatFlow from '@ui/components/game/ChatFlow.vue';
import InputBar from '@ui/components/game/InputBar.vue';
import BeautifierFrame from '@ui/components/game/BeautifierFrame.vue';

enableAutoUnmount(afterEach);
beforeEach(() => {
  setActivePinia(createPinia());
});
afterEach(() => {
  setActivePinia(undefined);
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function floor(id: string, text: string, parentId: string | null = null) {
  return {
    id,
    parentId,
    saveId: 'book',
    kind: 'story' as const,
    data: { text, input: '', contentId: 'test', raw: '原始内容不能上屏' },
  };
}
function fixture(text: string, progression = true, rules: BeautifierRule[] = getBuiltinRules()) {
  const pinia = createPinia();
  const s = useSettingsStore(pinia).settings;
  s.readingMode = 'novel';
  s.beautifierEnabled = true;
  s.imageGenMode = 'off';
  s.nsfwContent = false;
  useBeautifierStore(pinia).presetRules = rules;
  const turn: TurnChatBinding = {
    history: [floor('first', text)],
    input: '尚未发送',
    blocked: false,
    canSend: true,
    canCancel: false,
    hint: '下一步',
    revising: false,
    interactiveProgression: progression,
  };
  const wrapper = mount(ChatFlow, {
    attachTo: document.body,
    global: { plugins: [pinia] },
    props: { turn },
    slots: { 'after-messages': '<button>向旅人问路</button>' },
  });
  const body = () => wrapper.get('.novel-lines').text();
  const forward = () => wrapper.get('.novel-next').trigger('click');
  const advance = () => wrapper.get('.novel-reader').trigger('click');
  const toggle = async () => {
    s.readingMode = s.readingMode === 'scroll' ? 'novel' : 'scroll';
    await nextTick();
  };
  const begin = () => wrapper.setProps({ isGenerating: true, turn: { ...turn, canCancel: true } });
  const publish = (content: string, during = false) =>
    wrapper.setProps({
      isGenerating: during,
      ...(!during ? { streamingText: '' } : {}),
      turn: {
        ...turn,
        canCancel: during,
        history: [...turn.history, floor('second', content, 'first')],
      },
    });
  return { wrapper, s, turn, body, forward, advance, toggle, begin, publish };
}
function key(key: string, target: EventTarget = window, opts: KeyboardEventInit = {}) {
  const event = new KeyboardEvent('keydown', { key, cancelable: true, bubbles: true, ...opts });
  target.dispatchEvent(event);
  return event.defaultPrevented;
}
const pair: BeautifierRule = {
  id: 'paired',
  name: '合并整段',
  scope: 'maintext',
  enabled: true,
  order: 1,
  isBuiltin: false,
  pattern: '<row>(.*?)</row>\\s*<row>(.*?)</row>',
  flags: 'g',
  replacement: '<strong>$1 / $2</strong>',
};

describe('视觉小说共用 ChatFlow 会话', () => {
  it('历史楼按对白和旁白点击，切换不重建输入栏，不回到首段或改楼层', async () => {
    const { wrapper, body, advance, toggle, turn } = fixture(
      '[旅人]{轻声}("这边。")\n\n风吹过窗子。<think>秘密</think>',
    );
    const bar = wrapper.getComponent(InputBar).element;
    expect(wrapper.get('.novel-byline strong').text()).toBe('旅人');
    expect(wrapper.get('.novel-mood').text()).toBe('轻声');
    expect(body()).toBe('这边。');
    expect(wrapper.find('img').exists()).toBe(false);
    await advance();
    expect(body()).toBe('风吹过窗子。');
    expect(wrapper.get('.novel-byline strong').text()).toBe('旁白');
    await toggle();
    expect(wrapper.get('.chat-messages').text()).toContain('这边。');
    expect(wrapper.get('.chat-messages').text()).toContain('风吹过窗子。');
    expect(wrapper.find('.novel-reader').exists()).toBe(false);
    expect(wrapper.getComponent(InputBar).element).toBe(bar);
    expect(wrapper.get<HTMLTextAreaElement>('textarea').element.value).toBe('尚未发送');
    await toggle();
    expect(body()).toBe('风吹过窗子。');
    expect(wrapper.getComponent(InputBar).element).toBe(bar);
    expect(wrapper.text()).not.toMatch(/秘密|原始内容/);
    expect(turn.interactiveProgression).toBe(true);
    expect(wrapper.emitted('send')).toBeUndefined();
  });

  it('返回原版后上方卡片陆续变高，保留同一段的位置，玩家滚动后立即让路', async ({
    onTestFinished,
  }) => {
    const { wrapper, toggle } = fixture('开头。\n\n正在看这里。\n\n还有下文。');
    const el = wrapper.get<HTMLElement>('.chat-messages').element;
    Object.defineProperties(el, { scrollHeight: { value: 3200 }, clientHeight: { value: 480 } });
    el.style.paddingTop = '24px';
    let above = 680;
    const bounds = vi
      .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
      .mockImplementation(function (this: HTMLElement) {
        if (this === el) return new DOMRect(0, 0, 600, 480);
        if (this.hasAttribute('data-floor')) return new DOMRect(0, -el.scrollTop, 600, 3000);
        // 上一段底部还在顶栏留白内，不能把它当作读者正在看的段落。
        if (this.tagName === 'P' && this.textContent === '开头。')
          return new DOMRect(0, -el.scrollTop, 600, 714);
        if (this.tagName === 'P' && this.textContent === '正在看这里。')
          return new DOMRect(0, above - el.scrollTop, 600, 240);
        return new DOMRect(0, -el.scrollTop, 600, 20);
      });
    let reflow: (() => void) | undefined;
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(private update: () => void) {}
        observe(target: HTMLElement) {
          if (target.hasAttribute('data-floor')) reflow = this.update;
        }
        disconnect() {
          if (reflow === this.update) reflow = undefined;
        }
      },
    );
    onTestFinished(() => {
      bounds.mockRestore();
      vi.unstubAllGlobals();
    });
    await toggle();
    await nextTick();
    el.scrollTop = 712;
    await wrapper.get('.chat-messages').trigger('scroll');
    await toggle();
    above = 400;
    await toggle();
    await nextTick();
    expect(wrapper.get('[data-floor]').classes()).toContain('bubble-row-settled');
    expect(el.scrollTop).toBe(432);
    above = 850;
    expect(reflow).toBeDefined();
    reflow?.();
    expect(el.scrollTop).toBe(882);
    el.scrollTop = 120;
    await wrapper.get('.chat-messages').trigger('scroll');
    expect(reflow).toBeUndefined();
    expect(el.scrollTop).toBe(120);
  });

  it('多段正则在对话栏只生成一个加固帧，原版与小说互斥，翻页不重跑替换', async () => {
    const { wrapper, advance, body, toggle } = fixture(
      '门口。\n\n<row>甲</row>\n\n<row>乙</row>\n\n屋内。',
      false,
      [pair],
    );
    expect(wrapper.find('iframe').exists()).toBe(false);
    await advance();
    await flushPromises();
    expect(wrapper.findAll('iframe')).toHaveLength(1);
    const frame = wrapper.get('.novel-lines').getComponent(BeautifierFrame);
    expect(frame.props()).toMatchObject({
      markup: '<strong>甲 / 乙</strong>',
      scripts: 'block',
      hardened: true,
      forwardContextMenu: false,
    });
    expect(frame.get('iframe').attributes('sandbox')).toBe('allow-scripts');
    await toggle();
    await flushPromises();
    expect(wrapper.findAll('iframe')).toHaveLength(1);
    expect(wrapper.get('.chat-messages').getComponent(BeautifierFrame).props('markup')).toBe(
      '<strong>甲 / 乙</strong>',
    );
    await toggle();
    await advance();
    expect(body()).toBe('屋内。');
    expect(wrapper.find('iframe').exists()).toBe(false);
  });

  it('开启推进也不会把跨节正则拆开，点击美化内容不推进到下一节', async () => {
    const { wrapper, begin, publish, body, advance, toggle } = fixture('旧楼。', true, [pair]);
    await begin();
    await publish('第一节。<beat/><row>甲</row><beat/><row>乙</row><beat/>末节。');
    expect(body()).toBe('第一节。');
    expect(wrapper.find('iframe').exists()).toBe(false);
    await advance();
    await flushPromises();
    const card = wrapper.get('.novel-lines').getComponent(BeautifierFrame);
    expect(card.props('markup')).toBe('<strong>甲 / 乙</strong>');
    await wrapper.get('.novel-rich').trigger('click');
    expect(wrapper.text()).not.toContain('末节。');
    await toggle();
    expect(wrapper.get('.staged-narrative').attributes('data-stage-revealed')).toBe('2');
    expect(wrapper.getComponent(BeautifierFrame).props('markup')).toBe('<strong>甲 / 乙</strong>');
    await toggle();
    await advance();
    expect(body()).toBe('末节。');
  });

  it('小说和原版交替推进只揭晓一节，回看不会写回进度，放完才显示选项', async () => {
    const { wrapper, body, forward, toggle, begin, publish } = fixture('开场。');
    await begin();
    await publish('第一节。<beat/>第二节。<beat/>第三节。<beat/>第四节。');
    expect(body()).toBe('第一节。');
    expect(wrapper.find('[title="可选行动"]').exists()).toBe(false);
    await forward();
    expect(body()).toBe('第二节。');
    await wrapper.get('[aria-label="上一段"]').trigger('click');
    expect(body()).toBe('第一节。');
    await toggle();
    expect(wrapper.get('.staged-narrative').attributes('data-stage-revealed')).toBe('2');
    expect(wrapper.text()).not.toMatch(/第三节|第四节/);
    await wrapper.get('.chat-messages').trigger('click');
    await toggle();
    expect(body()).toBe('第三节。');
    expect(wrapper.text()).not.toContain('第四节');
    await forward();
    expect(body()).toBe('第四节。');
    expect(wrapper.find('[title="可选行动"]').exists()).toBe(true);
    await forward();
    await nextTick();
    expect(wrapper.get('.options-popup').text()).toContain('向旅人问路');
    expect(wrapper.emitted('send')).toBeUndefined();
  });

  it('流式草稿在正式 history 先更新、忙碌状态后清的两拍中都不提前露出下一节', async () => {
    const { wrapper, body, advance, begin, publish, turn, toggle } = fixture('旧楼。');
    await begin();
    const text = '一'.repeat(132) + '已读第二页。<beat/>尚未读到。';
    await wrapper.setProps({ streamingText: text });
    expect(body()).not.toContain('尚未读到');
    await advance();
    expect(body()).toBe('已读第二页。');
    await publish(text, true);
    expect(body()).toBe('已读第二页。');
    await toggle();
    expect(wrapper.text()).not.toContain('尚未读到');
    expect(wrapper.find('.streaming-content').exists()).toBe(false);
    await toggle();
    await wrapper.setProps({
      isGenerating: false,
      streamingText: '',
      turn: { ...turn, history: [...turn.history, floor('second', text, 'first')] },
    });
    expect(body()).toBe('已读第二页。');
    await advance();
    expect(body()).toBe('尚未读到。');
  });

  it('正文改写、换支和流式重试均不串读，取消则返回之前的正式页', async () => {
    const { wrapper, turn, body, advance, begin } = fixture('旧楼甲。\n\n旧楼乙。');
    await advance();
    expect(body()).toBe('旧楼乙。');
    await begin();
    await wrapper.setProps({ streamingText: '初稿。<beat/>等待。' });
    expect(body()).toBe('初稿。');
    await wrapper.setProps({ streamingText: '重试。<beat/>等待。' });
    expect(body()).toBe('重试。');
    await wrapper.setProps({ turn, isGenerating: false, streamingText: '' });
    expect(body()).toBe('旧楼乙。');
    await wrapper.setProps({ turn: { ...turn, rewrites: { first: '修订。<nsfw>过滤我</nsfw>' } } });
    expect(body()).toBe('修订。');
    await wrapper.setProps({
      turn: { ...turn, history: [floor('sibling', '另一支。\n\n另一个结尾。')] },
    });
    expect(body()).toBe('另一支。');
  });

  it('未启用互动时定稿将多个预览段合成美化卡，不能按旧段号跳过它', async () => {
    const { wrapper, begin, publish, advance, body } = fixture('旧楼。', false, [
      { ...pair, pattern: '(初稿甲)\\s*(初稿乙)' },
    ]);
    const text = '初稿甲\n\n初稿乙\n\n最后一段。';
    await begin();
    await wrapper.setProps({ streamingText: text });
    await advance();
    expect(body()).toBe('初稿乙');
    await publish(text);
    expect(wrapper.getComponent(BeautifierFrame).props('markup')).toBe(
      '<strong>初稿甲 / 初稿乙</strong>',
    );
    await advance();
    expect(body()).toBe('最后一段。');
  });

  it('流式定稿保留相同的任务卡，当前正文不倒回卡片', async () => {
    const { wrapper, begin, publish, advance, body } = fixture('旧楼。', false);
    const text = '<task_info>已显示任务卡</task_info>\n\n读到这里。\n\n后文。';
    await begin();
    await wrapper.setProps({ streamingText: text });
    expect(wrapper.get('.novel-lines').text()).toContain('已显示任务卡');
    await advance();
    expect(body()).toBe('读到这里。');
    await publish(text);
    expect(body()).toBe('读到这里。');
  });

  it('未显示的流式尾段和未完成标签不进入对话栏，按 End 仍只看完整节', async () => {
    const { wrapper, begin, publish, body } = fixture('序章。');
    await begin();
    const text = '先读。<beat/>中段。<beat/>尚未写完';
    await wrapper.setProps({ streamingText: text });
    expect(body()).toBe('先读。');
    expect(key('End')).toBe(true);
    await nextTick();
    expect(body()).toBe('中段。');
    expect(wrapper.text()).not.toContain('尚未写完');
    await publish(text);
    expect(body()).toBe('尚未写完');
  });

  it('键盘与按钮各推进一次，隐藏、输入、自动暂停和长按回车不会误发行动', async () => {
    vi.useFakeTimers();
    const { wrapper, body, advance, toggle } = fixture('甲。\n\n乙。\n\n丙。');
    expect(key('Enter', window, { isComposing: true })).toBe(false);
    expect(key('h')).toBe(true);
    await nextTick();
    expect(wrapper.find('[aria-label="显示界面"]').exists()).toBe(true);
    await advance();
    expect(body()).toBe('甲。');
    await wrapper.get('[aria-label="自动"]').trigger('click');
    await vi.advanceTimersByTimeAsync(2800);
    expect(body()).toBe('乙。');
    await toggle();
    await vi.advanceTimersByTimeAsync(5000);
    await toggle();
    expect(body()).toBe('乙。');
    expect(key(' ')).toBe(true);
    await nextTick();
    expect(body()).toBe('丙。');
    await wrapper.get('.novel-write').trigger('click');
    const input = wrapper.get('textarea');
    expect(key(' ', input.element)).toBe(false);
    await input.trigger('keydown', { key: 'Enter', repeat: true });
    expect(wrapper.emitted('send')).toBeUndefined();
    await input.trigger('keydown', { key: 'Enter' });
    expect(wrapper.emitted('send')).toEqual([['尚未发送']]);
  });

  it('自动读完当前可见内容后仍能手动暂停，后续流入的新节不会被跳过', async () => {
    vi.useFakeTimers();
    const { wrapper, begin, body } = fixture('旧楼。');
    await begin();
    const text = '甲。<beat/>乙。<beat/>丙。';
    await wrapper.setProps({ streamingText: text });
    await wrapper.get('[aria-label="自动"]').trigger('click');
    await vi.advanceTimersByTimeAsync(3000);
    expect(body()).toBe('乙。');
    await wrapper.get('[aria-label="暂停"]').trigger('click');
    await wrapper.setProps({ streamingText: text + '<beat/>丁。' });
    await vi.advanceTimersByTimeAsync(5000);
    expect(body()).toBe('乙。');
    expect(wrapper.get('[aria-label="自动"]').attributes('aria-pressed')).toBe('false');
  });

  it('读到美化段时自动暂停，跳至末段也不触发发送', async () => {
    vi.useFakeTimers();
    const { wrapper, body } = fixture('停下。\n\n<row>前</row>\n\n<row>后</row>\n\n继续。', false, [
      pair,
    ]);
    await wrapper.get('[aria-label="自动"]').trigger('click');
    await vi.advanceTimersByTimeAsync(8000);
    expect(wrapper.findComponent(BeautifierFrame).exists()).toBe(true);
    expect(wrapper.get('[aria-label="自动"]').attributes('aria-pressed')).toBe('false');
    await wrapper.get('[aria-label="跳至末段"]').trigger('click');
    expect(body()).toBe('继续。');
    expect(wrapper.emitted('send')).toBeUndefined();
  });
});
