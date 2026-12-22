// @vitest-environment jsdom
import { beforeEach, afterEach, expect, it } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { enableAutoUnmount, flushPromises } from '@vue/test-utils';
import { setupDebug, snapshot } from './floor-debug';

enableAutoUnmount(afterEach);
beforeEach(() => {
  setActivePinia(createPinia());
});

it('按所选记录显示实际的模板读写、激活、随机次数；无记录时不虚报求值成功', async () => {
  const { mountPanel } = setupDebug([
    snapshot(),
    snapshot('1', {
      sources: {
        active: [{ id: 7, reason: 'keyword' }],
        reads: ['主角.等级'],
        writes: ['缓存变量'],
        random: [0.3, 0.7],
      },
    }),
  ]);
  const wrapper = mountPanel();
  expect(wrapper.text()).toContain('QuickJS 隔离求值 · 激活 1 · 读取 1 · 写入 1 · 随机 2');
  for (const [name, detail] of [
    ['世界书激活', 'keyword'],
    ['模板读取', '主角.等级'],
    ['模板写入', '缓存变量'],
    ['随机记录', '0.7'],
  ]) {
    await wrapper
      .findAll('button')
      .find((b) => b.text().includes(name))!
      .trigger('click');
    expect(wrapper.get('.inspector pre').text()).toContain(detail);
  }
  await wrapper.get('.debug-turn-select').setValue('0');
  await flushPromises();
  expect(wrapper.text()).toContain('本楼未记录模板求值');
  expect(wrapper.text()).not.toContain('QuickJS');
});

it('已记录 0 次和未记录分开显示，不读取旧引擎的 EJS 全局状态', () => {
  const { mountPanel } = setupDebug([snapshot('0', { sources: { reads: [], writes: [] } })]);
  expect(mountPanel().text()).toContain('激活 — · 读取 0 · 写入 0 · 随机 —');
});

it('受保护预设即使从外部导入也不展开请求正文、工具约定、宏变量或预设内容', async () => {
  const { mountPanel } = setupDebug([
    snapshot('0', {
      request: {
        model: '测试模型',
        messages: [{ role: 'system', content: '私有正文' }],
        outputTool: { name: '私有工具' },
        sampling: { temperature: 0.8, apiKey: '敏感凭据' },
      },
      presetSnapshot: { protected: true, entries: ['私有内容'] },
      template: { macros: { name: '私有宏' } },
    }),
  ]);
  const wrapper = mountPanel();
  expect(wrapper.text()).toContain('受保护预设');
  expect(wrapper.text()).not.toMatch(/工具调用约定|预设版本、开关与偏好/);
  for (const button of wrapper.findAll('.section button')) {
    await button.trigger('click');
    expect(wrapper.text()).not.toMatch(/私有|敏感凭据/);
  }
});
