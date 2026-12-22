// @vitest-environment jsdom
import Dexie from 'dexie';
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { enableAutoUnmount, flushPromises } from '@vue/test-utils';
import { nextTick } from 'vue';
import { FloorStore, type Floor } from '@engine/turn/floor-store';
import { useSettingsStore } from '@ui/stores/settings-store';
import { setupDebug, snapshot } from './floor-debug';

// 用同一份隔离的数据库核对抽屉与引擎的实际导出，生产存档不参与测试。
const isolated = vi.hoisted(() => ({ name: '' }));
vi.mock('@engine/turn/floor-store', async (load) => {
  const engine = await load<typeof import('@engine/turn/floor-store')>();
  return {
    ...engine,
    FloorStore: class extends engine.FloorStore {
      constructor() {
        super(isolated.name);
      }
    },
  };
});
enableAutoUnmount(afterEach);
beforeEach(() => {
  setActivePinia(createPinia());
  isolated.name = 'test-debug-' + crypto.randomUUID();
});
afterEach(async () => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  await Dexie.delete(isolated.name);
});

function story(id: string) {
  return snapshot(id, {
    request: {
      provider: '测试渠道',
      model: '测试模型' + id,
      messages: [
        { role: 'system', content: '私有系统指令' },
        { role: 'user', content: '玩家输入' },
      ],
      outputTool: { name: '生成正文' },
      wire: { groups: [{ indices: [0, 1], role: 'user' }], sampling: { maxTokens: 3100 } },
    },
    metrics: {
      mainRequests: 1,
      backgroundRequests: 0,
      toolCalls: 1,
      usage: { inputTokens: 87, cacheReadTokens: 0, outputTokens: 23 },
      requests: [{ finishReason: 'stop' }],
    },
    sources: {
      budget: { context: 9000, output: 3100, omittedTokens: 33 },
      omittedHistory: ['history.2'],
      sources: [{ ids: ['system'], estimatedTokens: 7 }, { ids: ['input'] }],
    },
    warnings: ['需要核对路径'],
    changes: [{ path: '/主角/金钱', before: 2, after: 1 }],
  });
}

it('按需读取历史，选消息与来源，活动楼的变化能跳至对应变量，预览旧楼不改分支', async () => {
  const { mountPanel, readFloor, floor } = setupDebug([snapshot(), story('1'), story('2')]);
  const wrapper = mountPanel();
  expect(readFloor).not.toHaveBeenCalled();
  expect(wrapper.text()).toContain('测试模型2');
  await wrapper.get('.jump').trigger('click');
  expect(floor.open).toHaveBeenCalledWith('variables', '/主角/金钱');
  await wrapper.get('.debug-turn-select').setValue('1');
  await flushPromises();
  expect(readFloor).toHaveBeenCalledWith('1');
  expect(floor.floorId).toBe('2');
  expect(wrapper.find('.jump').exists()).toBe(false);
  expect(wrapper.text()).toContain('测试模型1');
  expect(wrapper.text()).toContain('87 / 23');
  expect(wrapper.text()).toContain('0 / —');
  const reveal = (name: string) =>
    wrapper
      .findAll('button')
      .find((b) => b.text().includes(name))!
      .trigger('click');
  await reveal('模型输入');
  expect(wrapper.get('.inspector pre').text()).toBe('私有系统指令');
  await wrapper.get('.inspector select').setValue('1');
  expect(wrapper.get('.inspector pre').text()).toBe('玩家输入');
  expect(wrapper.text()).toContain('来源 · input');
  for (const [label, value] of [
    ['工具调用约定', '生成正文'],
    ['渠道消息分组', 'indices'],
    ['实际采样', '3100'],
    ['上下文与裁剪', 'omittedTokens'],
    ['因预算裁剪', 'history.2'],
    ['结算警告', '需要核对路径'],
    ['请求用量明细', 'stop'],
  ]) {
    await reveal(label);
    expect(wrapper.get('.inspector pre').text()).toContain(value);
  }
  useSettingsStore().settings.developerMode = false;
  await nextTick();
  expect(wrapper.find('.debug-panel').exists()).toBe(false);
});

it('历史读取乱序不能覆盖新选择，失败不残留前一楼请求', async () => {
  const { mountPanel, readFloor } = setupDebug([snapshot(), story('1'), story('2')]);
  let resolve!: (floor: Floor) => void;
  readFloor.mockImplementationOnce(
    () =>
      new Promise<Floor>((done) => {
        resolve = done;
      }),
  );
  const wrapper = mountPanel();
  const select = wrapper.get('.debug-turn-select');
  await select.setValue('1');
  await select.setValue('2');
  resolve(story('1'));
  await flushPromises();
  expect(wrapper.text()).toContain('测试模型2');
  readFloor.mockRejectedValueOnce(new Error('未读到楼层'));
  await select.setValue('0');
  await flushPromises();
  expect(wrapper.get('[role="alert"]').text()).toContain('未能读取');
  expect(wrapper.text()).not.toContain('测试模型');
});

it('预览、复制和下载均走当前分支的真实脱敏统计，不含 API 信息、剧情或提示词', async () => {
  const opening = snapshot();
  const turn = story('1');
  const db = new FloorStore();
  try {
    await db.start(opening.saveId, opening.data);
    await db.commit(turn.saveId, { headId: '0', revision: 0 }, '0', '1', turn.data);
  } finally {
    db.close();
  }
  const { mountPanel } = setupDebug([opening, turn]);
  const writeText = vi.fn(async (_text: string) => {});
  vi.stubGlobal('navigator', { clipboard: { writeText } });
  const createObjectURL = vi.fn((_blob: Blob) => 'blob:test');
  const revokeObjectURL = vi.fn();
  vi.stubGlobal(
    'URL',
    class extends URL {
      static override createObjectURL = createObjectURL;
      static override revokeObjectURL = revokeObjectURL;
    },
  );
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  const wrapper = mountPanel();
  const [preview, download, copy] = wrapper.findAll('.debug-actions button');
  await preview.trigger('click');
  await vi.waitFor(() => expect(wrapper.find('.debug-report').exists()).toBe(true));
  const json = wrapper.get('.debug-report').text();
  expect(JSON.parse(json)).toMatchObject({
    format: 'pod-if-turn-diagnostics',
    floors: [{ kind: 'opening' }, { kind: 'story', inputTokens: 87, outputTokens: 23 }],
  });
  expect(json).not.toMatch(/正文|系统指令|玩家输入|测试模型|测试渠道|主角|金钱|调试专用/);
  await copy.trigger('click');
  await vi.waitFor(() => expect(writeText).toHaveBeenCalledWith(json));
  await download.trigger('click');
  await vi.waitFor(() => expect(click).toHaveBeenCalledOnce());
  expect(createObjectURL.mock.calls[0][0].size).toBe(new TextEncoder().encode(json).byteLength);
  expect(revokeObjectURL).toHaveBeenCalledWith('blob:test');
});
