// @vitest-environment jsdom
import { mount, type VueWrapper } from '@vue/test-utils';
import Dexie from 'dexie';
import { installRuntimePack } from '@engine/content/pack-runtime';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { FloorStore } from '@engine/turn/floor-store';
import type { ReplayRules } from '@engine/turn/replay';
import type { TurnClient } from '@engine/turn/session';
import type { TurnTransport } from '@engine/turn/transport';
import { useTurnGame } from '@ui/lib/use-turn-game';
import { useUIStore } from '@ui/stores/ui-store';

const mocks = vi.hoisted(() => ({ dbName: '', client: vi.fn<() => TurnClient>() }));
vi.mock('@engine/turn/floor-store', async (importActual) => {
  const actual = await importActual<typeof import('@engine/turn/floor-store')>();
  return {
    FloorStore: class extends actual.FloorStore {
      constructor() {
        super(mocks.dbName);
      }
    },
  };
});
vi.mock('@ui/stores/content-store', () => ({
  useContentStore: () => ({ ensurePackLeaseActive: async () => true }),
}));
vi.mock('@ui/stores/settings-store', () => ({
  useSettingsStore: () => ({
    settings: { apiPool: [{ id: 'first', model: '甲' }] },
    initApiSecrets: async () => ({ status: 'ok' }),
  }),
}));
vi.mock('@ui/stores/api-source-store', () => ({
  useApiSourceStore: () => ({ initialize: async () => {} }),
}));
vi.mock('@ui/lib/turn-client', () => ({ createTurnClient: mocks.client }));
vi.mock('@ui/lib/floor-supplements', () => ({ floorSupplements: () => undefined }));
vi.mock('@ui/lib/playtest-client', () => ({ recordFloorTurnEnd: vi.fn() }));
vi.mock('@ui/lib/turn-rules', () => ({
  loadReferenceRules: async () =>
    ({
      contentId: 'test',
      plan: { version: 'test' },
      initial: {},
      opening: '开场',
      normalize: structuredClone,
      apply: (stat) => ({ stat, runtime: {}, warnings: [] }),
    }) satisfies ReplayRules,
}));
vi.mock('@engine/turn/prompt', () => ({
  assemblePrompt: async () => ({
    messages: [{ role: 'user', content: '剧情' }],
    trace: {
      preset: 'test',
      active: [],
      sources: [],
      estimatedTokens: 2,
      omittedMessages: 0,
      seed: 1,
      reads: [],
      writes: [],
      random: [],
    },
    state: { macros: {}, locals: {}, sticky: {} },
  }),
}));

// 让预设按实际可见记录划分范围，借此验证排队期间不能预先生成过期计划。
const moduleText = `
function presetMain({hook, input}) {
  if (hook === 'response') return {};
  if (hook === 'summaryResult') return {text: input.raw};
  if (hook === 'summaryHistory') return {hiddenIds: [], injections: []};
  const covered = input.records.flatMap(r => r.covers);
  const covers = input.rows.filter(r => r.kind === 'story' && !covered.includes(r.id)).map(r => r.id);
  if (!covers.length) return null;
  return { kind: 'normal', covers, hideCovered: true,
    messages: [{role: 'user', content: covers.join(',')}] };
}`;
const metrics = { mainRequests: 1, backgroundRequests: 0 };
const summary = vi.fn<TurnTransport>();
const saveId = '测试档';
let store: FloorStore;
let page: VueWrapper;
let turn: ReturnType<typeof useTurnGame>;
let release: () => void;

beforeEach(async () => {
  setActivePinia(createPinia());
  mocks.dbName = 'turn-summary-' + crypto.randomUUID();
  store = new FloorStore();
  await store.start(saveId, {
    text: '开场',
    raw: '开场',
    input: '',
    contentId: 'test',
    operations: [],
    stat: {},
    runtime: { kind: 'opening', endpointId: 'first' },
  });
  const blocked = new Promise<void>((resolve) => {
    release = resolve;
  });
  summary
    .mockReset()
    .mockResolvedValue({ raw: '后续总结', metrics })
    .mockImplementationOnce(async (_request, signal) => {
      signal.addEventListener('abort', release, { once: true });
      await blocked;
      return { raw: '首轮总结', metrics };
    });
  mocks.client.mockImplementation(() => ({
    provider: 'openai-chat',
    model: '甲',
    sampling: { endpointId: 'first' },
    transport: async (request, ...rest) =>
      request.messages[0].content === '剧情'
        ? { raw: '抵达驿站<UpdateVariable><JSONPatch>[]</JSONPatch></UpdateVariable>', metrics }
        : summary(request, ...rest),
    preset: {
      snapshot: {
        patch: { id: 'test', version: '1', values: {}, entries: [] },
        name: 'test',
        model: 'default',
        enabled: [],
        explicit: false,
      },
      prompt: {
        user: '我',
        character: '向导',
        preset: 'test',
        context: 4096,
        sampling: { maxTokens: 77 },
        blocks: [],
        lore: [],
        regex: [],
        projection: 0,
        plugin: {
          definition: { id: 'sample', version: '1', apiVersion: 1, modules: [moduleText] },
          options: {},
          background: true,
        },
      },
      ensureCurrent: vi.fn(),
    },
  }));
  useUIStore().navigate('turn', saveId);
  page = mount({
    setup() {
      turn = useTurnGame();
      return () => null;
    },
  });
  await vi.waitFor(() => expect(turn.active.value?.id, turn.error.value).toBe('0'));
});

afterEach(async () => {
  page.unmount();
  release();
  await vi.waitFor(() => expect(turn.summarizing.value).toBe(false));
  store.close();
  await Dexie.delete(mocks.dbName);
});

async function advance() {
  turn.input.value = '继续';
  await turn.generate('next');
  expect(turn.error.value).toBe('');
  expect(turn.draft.value).toBeUndefined();
  expect(turn.generatedFloorId.value).toBeTruthy();
  return turn.generatedFloorId.value;
}

async function startSummary() {
  const id = await advance();
  await vi.waitFor(() => expect(summary, turn.notice.value).toHaveBeenCalledTimes(1));
  return id;
}

async function finishSummary() {
  release();
  await vi.waitFor(() => expect(turn.summarizing.value).toBe(false));
}

async function addMemory(parentId: string) {
  await turn.edit('添加记忆', ({ meta }) => {
    meta.memories = [{ id: '记忆', text: '驿站' }];
  });
  expect(turn.active.value?.parentId).toBe(parentId);
}

it('添加记忆产生子楼后，在途总结仍归原剧情楼且当前面板及时刷新', async () => {
  const first = await startSummary();
  await addMemory(first);
  expect(turn.summarizing.value).toBe(true);
  expect(summary.mock.calls[0][1].aborted).toBe(false);
  await finishSummary();
  expect(summary).toHaveBeenCalledTimes(1);
  expect(turn.journal.value).toMatchObject([
    { floorId: first, covers: [first], status: 'done', text: '首轮总结' },
  ]);
  expect(await store.journal(saveId, [first])).toEqual(turn.journal.value);
});

it('连续推进合并为最新一轮，前一份完成后仅请求尚未覆盖的剧情', async () => {
  const first = await startSummary();
  const second = await advance();
  const third = await advance();
  expect(summary).toHaveBeenCalledTimes(1);
  expect(summary.mock.calls[0][1].aborted).toBe(false);
  await finishSummary();
  expect(summary.mock.calls.map(([req]) => req.messages[0].content)).toEqual([
    first,
    [second, third].join(','),
  ]);
  expect(turn.journal.value).toMatchObject([
    { floorId: first, status: 'done', covers: [first] },
    { floorId: third, status: 'done', covers: [second, third] },
  ]);
});

it('第二轮排队后再添加记忆，仍能领取第二轮总结且不重复请求首轮', async () => {
  const first = await startSummary();
  const second = await advance();
  await addMemory(second);
  expect(turn.summarizing.value).toBe(true);
  await finishSummary();
  expect(summary.mock.calls.map(([req]) => req.messages[0].content)).toEqual([first, second]);
  expect(turn.journal.value).toMatchObject([
    { floorId: first, status: 'done', covers: [first] },
    { status: 'done', covers: [second] },
  ]);
});

it('切至兄弟分支后原请求只在原楼落盘，不向当前分支发布结果', async () => {
  const first = await startSummary();
  await turn.checkout('0', true);
  await addMemory('0');
  expect(turn.summarizing.value).toBe(false);
  expect(summary.mock.calls[0][1].aborted).toBe(false);
  release();
  await vi.waitFor(async () => {
    expect(await store.journal(saveId, [first])).toMatchObject([
      { floorId: first, status: 'done', text: '首轮总结' },
    ]);
  });
  expect(turn.journal.value).toEqual([]);
  expect(turn.notice.value).toBe('');
  await turn.openJournal();
  expect(turn.journal.value).toEqual([]);
});

it('总结已落库但刷新尚未返回时添加记忆，面板会读取新父链上的完成记录', async () => {
  const first = await startSummary();
  await turn.refreshJournal();
  expect(turn.journal.value[0].status).toBe('pending');
  let resume!: () => void;
  const paused = new Promise<void>((resolve) => {
    resume = resolve;
  });
  const read = store.journal.bind(store);
  const spy = vi.spyOn(FloorStore.prototype, 'journal').mockImplementationOnce(async (...args) => {
    const records = await read(...args);
    await paused;
    return records;
  });
  try {
    release();
    await vi.waitFor(() => expect(spy).toHaveBeenCalled());
    await turn.edit('添加记忆', ({ meta }) => {
      meta.memories = [{ id: '记忆', text: '等候' }];
    });
    expect(turn.active.value?.parentId).toBe(first);
  } finally {
    resume();
    spy.mockRestore();
  }
  await finishSummary();
  expect(turn.journal.value).toMatchObject([{ floorId: first, status: 'done' }]);
  expect(turn.notice.value).toContain('总结已更新');
});

it('新剧情已关闭后台总结时清除旧排队计划，并让已发送的请求完成', async () => {
  const first = await startSummary();
  await advance();
  const client = mocks.client();
  client.preset!.prompt.plugin!.background = false;
  mocks.client.mockReturnValueOnce(client);
  await advance();
  await finishSummary();
  expect(summary).toHaveBeenCalledTimes(1);
  expect(turn.journal.value).toMatchObject([{ floorId: first, status: 'done' }]);
});

it('规划期间切档不再为原档发请求，当前档下一轮仍可总结', async () => {
  await store.start('新档', turn.active.value!.data);
  const client = mocks.client();
  let resume!: () => void;
  const paused = new Promise<void>((resolve) => {
    resume = resolve;
  });
  const preparing = vi.fn(() => paused);
  client.preset!.ensureCurrent = async () => {
    if (turn.active.value?.id !== '0') await preparing();
  };
  mocks.client.mockReturnValueOnce(client);
  const first = await advance();
  try {
    await vi.waitFor(() => expect(preparing).toHaveBeenCalled());
    await turn.resume('新档');
    expect(turn.active.value?.saveId).toBe('新档');
    expect(turn.summarizing.value).toBe(false);
  } finally {
    resume();
  }
  const second = await startSummary();
  await finishSummary();
  expect(summary).toHaveBeenCalledTimes(1);
  expect(await store.journal(saveId, [first])).toEqual([]);
  expect(turn.journal.value).toMatchObject([{ saveId: '新档', floorId: second, status: 'done' }]);
});

it('内容包锁定时取消在途总结且丢弃排队计划，不把旧结果发布到面板', async () => {
  const first = await startSummary();
  await advance();
  try {
    installRuntimePack(undefined, true);
    expect(summary.mock.calls[0][1].aborted).toBe(true);
    await finishSummary();
    expect(summary).toHaveBeenCalledTimes(1);
    expect(turn.journal.value).toEqual([]);
    expect(turn.notice.value).toBe('');
    expect(await store.journal(saveId, [first])).toMatchObject([
      { status: 'failed', error: '总结已取消' },
    ]);
  } finally {
    installRuntimePack(undefined, false);
  }
});

it('主动取消留下失败记录，继续剧情不会自动重发，显式重试仅替换原记录', async () => {
  const first = await startSummary();
  turn.cancelSummary();
  await finishSummary();
  expect(turn.journal.value).toMatchObject([
    { floorId: first, status: 'failed', error: '总结已取消' },
  ]);
  expect(turn.notice.value).toContain('总结');
  expect(turn.notice.value).toContain('场外讨论');
  const failed = turn.journal.value[0];
  await advance();
  await finishSummary();
  expect(summary).toHaveBeenCalledTimes(1);
  expect(turn.notice.value).toContain('总结');
  expect(turn.notice.value).toContain('场外讨论');
  await turn.summarize(undefined, failed);
  expect(turn.error.value).toBe('');
  expect(summary).toHaveBeenCalledTimes(2);
  expect(turn.journal.value).toMatchObject([
    { id: failed.id, floorId: first, status: 'done', covers: [first] },
  ]);
});
