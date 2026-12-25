// @vitest-environment jsdom
import Dexie from 'dexie';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { FloorStore } from '@engine/turn/floor-store';
import {
  installRandomEventPack,
  resetRandomEventRuntime,
} from '@engine/random-events/random-event-runtime';
import { DEFAULT_RANDOM_EVENT_CONFIG } from '@engine/types/types-random-events';
import type { CardPrompt } from '@engine/turn/prompt/types';
import type { PluginRecord } from '@engine/types/types-plugin';
import { floorSupplements } from '@ui/lib/floor-supplements';
import { floorPluginInputs } from '@ui/lib/plugin-floor-storage';
import {
  resetPluginRunSignalsForTest,
  setPluginPromptInputProvider,
} from '@ui/lib/plugin-run-signals';
import { useWorkshopStore } from '@ui/stores/workshop-store';
import { useSettingsStore } from '@ui/stores/settings-store';
import { useApiSourceStore } from '@ui/stores/api-source-store';

const card: CardPrompt = {
  user: '玩家',
  character: '向导',
  preset: '测试',
  context: 4096,
  sampling: {},
  blocks: [],
  lore: [],
  regex: [],
  projection: 1,
};
const id = '旅行';
const signal = new AbortController().signal;
let name: string, store: FloorStore;
let records: PluginRecord[];
const sent = { id: '告知', pluginId: 'shop', text: '今日有新货' };
const next = { id: '另一条', pluginId: 'shop', text: '下次发货' };

beforeEach(async () => {
  setActivePinia(createPinia());
  const settings = useSettingsStore().settings;
  settings.memoryRecallCount = 1;
  settings.randomEventsEnabled = false;
  records = [
    {
      id: 'shop',
      manifest: { name: '旅店', capabilities: { ai: ['note', 'context'] } },
    } as PluginRecord,
  ];
  const memory = {
    timeRange: { start: '', end: '' },
    relatedCharacterIds: [],
    importance: 1,
    realTimestamp: 1,
  };
  name = 'supplements-' + crypto.randomUUID();
  store = new FloorStore(name);
  await store.start(id, {
    text: '启程',
    input: '',
    raw: '',
    contentId: '卡',
    operations: [],
    stat: {},
    runtime: {
      kind: 'opening',
      meta: {
        memories: [
          {
            ...memory,
            id: '甲',
            content: '旧钥匙',
            keywords: ['湖畔'],
            createdAt: 1,
            embedding: [1, 0],
          },
          {
            ...memory,
            id: '乙',
            content: '丢失的信',
            keywords: ['驿站'],
            createdAt: 2,
            embedding: [0, 1],
          },
        ],
      },
    },
  });
  const parent = (await store.branch(id))!;
  await store.annotate(id, parent.head, (notes) => {
    notes.pluginData = { shop: { 0: { context: '门口有钟' }, other: { context: '其他分支' } } };
    notes.pluginNotes = [
      { ...sent, floorId: 'other', text: '另一分支的告知' },
      { ...sent, floorId: '0', pluginId: 'disabled', text: '已停用' },
      { ...sent, floorId: '0' },
    ];
  });
  setPluginPromptInputProvider((view) => {
    if (!view) throw new Error('缺少父楼');
    return floorPluginInputs({ view, floorId: view.floor.id, notes: view.notes ?? {} }, records);
  }, id);
});
afterEach(async () => {
  resetRandomEventRuntime();
  resetPluginRunSignalsForTest();
  vi.unstubAllGlobals();
  store.close();
  await Dexie.delete(name);
});

it('首访只提供当前候选，讨论、停用和停用时生成的楼层重抽都不补发', async () => {
  installRandomEventPack({
    config: DEFAULT_RANDOM_EVENT_CONFIG,
    defs: [
      {
        name: '初至渡口',
        trigger: { type: 'first_visit', scope: { anyOf: ['渡口'] } },
        brief: '初到{{place}}。',
        detail: '来自包的演绎说明',
        priority: 5,
      },
    ],
  });
  const settings = useSettingsStore().settings;
  settings.randomEventsEnabled = true;
  const parent = (await store.branch(id))!;
  parent.floor.data.stat.世界 = { 地点: '沿海-渡口', 时间: '纪元488年-1月-2日-星期一-8:00' };
  const build = floorSupplements(card);
  const active = await build(parent, '进城', signal, false);
  expect(active.events?.map((item) => JSON.parse(item))).toContainEqual({
    候选事件: [
      {
        name: '初至渡口',
        forced: true,
        priority: 5,
        brief: '初到渡口。',
        detail: '来自包的演绎说明',
      },
    ],
  });
  expect(active.eventState).toMatchObject({ day: 1, offered: ['初至渡口'] });
  expect(JSON.stringify(active.eventState)).not.toContain('来自包的演绎说明');
  expect(
    (await floorSupplements({ ...card, discussion: true })(parent, '讨论', signal, false)).events,
  ).toEqual([]);
  settings.randomEventsEnabled = false;
  expect((await build(parent, '进城', signal, { eventState: active.eventState })).events).toEqual(
    active.events,
  );
  parent.floor.data.runtime.meta = { randomEvents: active.eventState!.flags };
  const disabled = await build(parent, '进城', signal, false);
  expect(disabled.events).toEqual([]);
  expect(disabled.eventState).toMatchObject({ disabled: true, offered: [] });
  settings.randomEventsEnabled = true;
  expect((await build(parent, '进城', signal, { eventState: disabled.eventState })).events).toEqual(
    [],
  );
});

it('主请求和预览均按当前档的工坊核心投影名称，停用或卸载后不再提供', async () => {
  const parent = (await store.branch(id))!;
  const core = { uid: 'workshop:p1', name: '旧核心', order: 0, keys: [] };
  parent.history[0].data.creation = {
    name: '旅人',
    persona: '',
    profile: { 玩家角色: { 姓名: '旅人' }, 命定核心: core.name },
    characters: [],
    disabledCharacters: [],
    extraEntries: [],
    openingPrompt: '出发',
    core,
  };
  const workshop = useWorkshopStore();
  vi.spyOn(workshop, 'init').mockResolvedValue(undefined);
  workshop.projects = [{ id: 'p1', name: '新版核心' } as (typeof workshop.projects)[number]];
  for (const preview of [false, true]) {
    const build = floorSupplements(card, preview);
    expect((await build(parent, '出发', signal, false)).workshopCoreName).toBe('新版核心');
    const disabled = { ...parent, notes: { ...parent.notes, workshopEntries: [] } };
    expect((await build(disabled, '出发', signal, false)).workshopCoreName).toBeUndefined();
  }
  workshop.projects = [];
  expect(
    (await floorSupplements(card)(parent, '出发', signal, false)).workshopCoreName,
  ).toBeUndefined();
});

it('关键词排序和插件权限使用当前父楼，预览不消耗告知，重抽不抢用新告知或重新请求向量', async () => {
  const parent = (await store.branch(id))!;
  const build = floorSupplements(card);
  const extra = await build(parent, '去湖畔看看', signal, false);
  expect(extra.memories?.join('')).toContain('旧钥匙');
  expect(extra.memories?.join('')).not.toContain('丢失的信');
  expect(extra.plugins).toEqual({
    notes: [{ pluginName: '旅店', text: sent.text }],
    contexts: [{ pluginName: '旅店', text: '门口有钟' }],
  });
  expect(extra.selection).toEqual({ memoryIds: ['甲'], pluginNotes: [sent] });
  const settings = useSettingsStore().settings;
  settings.memoryRecallMode = 'embedding';
  settings.embeddingSourceId = 'vector';
  const sources = useApiSourceStore();
  sources.sources.push({
    id: 'vector',
    kind: 'embedding',
  } as (typeof sources.embeddingSources)[number]);
  const request = vi.fn().mockRejectedValue(new Error('不应请求远程服务'));
  vi.stubGlobal('fetch', request);
  const preview = await floorSupplements(card, true)(parent, '去驿站', signal, false);
  expect(preview.selection).toBeUndefined();
  expect(preview.memories?.join('')).toContain('丢失的信');
  expect(preview.plugins).toEqual(extra.plugins);
  expect((await store.branch(id))?.notes).toEqual(parent.notes);
  await store.annotate(id, parent.head, (notes) => {
    notes.pluginNotes = [{ ...next, floorId: '0' }];
  });
  const fresh = (await store.branch(id))!;
  const replay = await build(fresh, '去驿站', signal, { selection: extra.selection });
  expect(replay.plugins).toEqual(extra.plugins);
  expect(replay.memories).toEqual(extra.memories);
  expect(request).not.toHaveBeenCalled();
  records = [];
  const disabled = await build(fresh, '去驿站', signal, { selection: extra.selection });
  expect(disabled.plugins).toEqual({ notes: [], contexts: [] });
  expect(disabled.selection?.pluginNotes).toEqual([]);
  expect((await store.branch(id))?.notes?.pluginNotes).toEqual([{ ...next, floorId: '0' }]);
});

it('讨论和被取消的回合不发送插件告知也不更改队列', async () => {
  const parent = (await store.branch(id))!;
  const discussion = await floorSupplements({ ...card, discussion: true })(
    parent,
    '湖畔',
    signal,
    false,
  );
  expect(discussion.plugins).toEqual({ notes: [], contexts: [] });
  expect(discussion.selection).toBeUndefined();
  await expect(
    floorSupplements(card)(parent, '湖畔', AbortSignal.abort(), false),
  ).rejects.toMatchObject({ name: 'AbortError' });
  expect((await store.branch(id))?.notes).toEqual(parent.notes);
});
