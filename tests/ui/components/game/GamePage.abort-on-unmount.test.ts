// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';
import { flushPromises } from '@vue/test-utils';
import { TurnSession } from '@engine/turn/session';
import * as prompt from '@engine/turn/prompt';
import { useSceneImageStore } from '@ui/stores/scene-image-store';
import { floorPage, opening } from './floor-page';

function delay() {
  let finish!: () => void;
  const promise = new Promise<void>((resolve) => {
    finish = resolve;
  });
  return { promise, finish };
}

describe('游戏页读取、取消和离开时的资源释放', () => {
  it('加载期间不能发送，内容包与存档就绪才展示输入区', async () => {
    const { display, load, rules } = await floorPage();
    const wait = delay();
    load.mockImplementationOnce(async () => {
      await wait.promise;
      return rules;
    });
    const page = display();
    await vi.waitFor(() => expect(load).toHaveBeenCalled());
    expect(page.find('.save-loading').exists()).toBe(true);
    expect(page.find('.input-field').exists()).toBe(false);
    wait.finish();
    await vi.waitFor(() => expect(page.find('.input-field').exists()).toBe(true));
  });

  it('加载时离开，迟到的内容包不能再自动发送开局或挂载插件', async () => {
    const { display, load, rules, ui, id, plugins } = await floorPage({ creation: opening });
    const enter = vi.spyOn(plugins, 'enterSave');
    const generate = vi.spyOn(TurnSession.prototype, 'generate');
    ui.turnOpeningId = id;
    const wait = delay();
    load.mockImplementationOnce(async () => {
      await wait.promise;
      return rules;
    });
    const page = display();
    await vi.waitFor(() => expect(load).toHaveBeenCalled());
    page.unmount();
    wait.finish();
    await flushPromises();
    expect(ui.turnOpeningId).toBeUndefined();
    expect(enter).not.toHaveBeenCalled();
    expect(generate).not.toHaveBeenCalled();
  });

  it('真实楼层准备完请求后卸载，对话连接会收到取消信号，返回的正文不能落盘', async () => {
    const { open, transport, store, id } = await floorPage();
    const page = await open();
    const wait = delay();
    // 不依赖私有内容包的模板，保留真实的会话、草稿检查和发送路径。
    vi.spyOn(prompt, 'assemblePrompt').mockImplementation(
      async (_rules, _base, _history, input, options) => ({
        messages: [{ role: 'user', content: input }],
        trace: {
          preset: '测试',
          active: [],
          sources: [],
          estimatedTokens: 12,
          omittedMessages: 0,
          seed: options.seed,
          reads: [],
          writes: [],
          random: [],
        },
        state: { macros: {}, locals: {}, sticky: {} },
      }),
    );
    const generate = vi.spyOn(TurnSession.prototype, 'generate');
    transport.mockImplementationOnce(async () => {
      await wait.promise;
      return { raw: '迟到的回复', metrics: {} };
    });
    await page.get('.input-field').setValue('到前台询问');
    await page.get('.send-btn').trigger('click');
    await vi.waitFor(() => expect(transport, page.text()).toHaveBeenCalledOnce());
    const signal = transport.mock.calls[0][1];
    expect(signal.aborted).toBe(false);
    page.unmount();
    expect(signal.aborted).toBe(true);
    wait.finish();
    await expect(generate.mock.results[0].value).resolves.toEqual({ status: 'cancelled' });
    expect((await store.branch(id))?.history).toHaveLength(1);
    expect(await store.readDraft(id)).toBeFalsy();
  });

  it('卸载会释放插件及配图作业，重进时不会重复发开局请求', async () => {
    const { open, ui, id, plugins, transport } = await floorPage({ creation: opening });
    ui.turnOpeningId = id;
    const images = useSceneImageStore();
    const abortAll = vi.spyOn(images, 'abortAll');
    const generate = vi
      .spyOn(TurnSession.prototype, 'generate')
      .mockResolvedValue({ status: 'cancelled' });
    const page = await open();
    await vi.waitFor(() => expect(generate).toHaveBeenCalledOnce());
    abortAll.mockClear();
    page.unmount();
    expect(abortAll).toHaveBeenCalled();
    expect(plugins.saveId).toBeNull();
    const next = await open();
    expect(next.get<HTMLTextAreaElement>('.input-field').element.value).toBe(opening.openingPrompt);
    expect(generate).toHaveBeenCalledOnce();
    expect(transport).not.toHaveBeenCalled();
  });
});
