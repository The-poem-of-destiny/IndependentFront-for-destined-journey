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
import { clearWorkshopPrompts, registerWorkshopPrompt } from '@ui/lib/workshop-prompts';
import { floorPluginInputs } from '@ui/lib/plugin-floor-storage';
import {
  resetPluginRunSignalsForTest,
  setPluginPromptInputProvider,
} from '@ui/lib/plugin-run-signals';
import { useWorkshopStore } from '@ui/stores/workshop-store';
import { useCreateStore } from '@ui/stores/create-store';
import { useWorldBookStore } from '@ui/stores/worldbook-store';
import { useBeautifierStore } from '@ui/stores/beautifier-store';
import { useBeautify } from '@ui/composables/useBeautify';
import { createStartingFloor } from '@ui/lib/turn-creation';
import { workshopBookId, workshopRuleId } from '@engine/workshop/workshop-types';
import { useSettingsStore } from '@ui/stores/settings-store';
import { useContentStore } from '@ui/stores/content-store';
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
  // 隔离设置启动时异步读取的默认配置，确保下方对 fetch 的断言只观测本轮请求。
  vi.spyOn(useContentStore(), 'loadProjectDefaults').mockResolvedValue(null);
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

it('从建档到重读楼层，工坊核心、附加世界书与纯规则项目均按本档引用启用', async () => {
  const projects = ['core', 'extra', 'unused', 'style'];
  const workshop = useWorkshopStore();
  vi.spyOn(workshop, 'init').mockResolvedValue(undefined);
  workshop.ready = true;
  workshop.projects = projects.map(
    (id) =>
      ({
        id,
        name: id,
        tags: id === 'core' ? ['系统'] : ['扩展'],
      }) as (typeof workshop.projects)[number],
  );
  const books = useWorldBookStore().books;
  for (const id of projects.slice(0, 3)) {
    books.push({
      id: workshopBookId(id),
      name: id,
      partition: 'creative_workshop',
      entries: [
        {
          uid: `workshop.${id}:creative_workshop/one`,
          name: id,
          content: `正文-${id}`,
          enabled: true,
          key: [],
          keysecondary: [],
          order: 1,
          selectiveLogic: 0,
          position: 0,
        },
      ],
    });
  }
  useBeautifierStore().userRules = projects.map((id) => ({
    id: workshopRuleId(id, 'one'),
    name: id,
    scope: 'maintext',
    pattern: 'x',
    flags: 'g',
    replacement: 'y',
    enabled: true,
    order: 1,
    isBuiltin: false,
    autoEnable: { worldBookIds: [workshopBookId(id)] },
  }));
  const draft = useCreateStore();
  draft.name = '旅人';
  draft.startLocation = '渡口';
  draft.generationMode = 'direct';
  draft.selectDifficulty('normal');
  for (let i = 0; i < 25; i++) draft.addBasePoint(['力量', '敏捷', '体质', '智力', '精神'][i % 5]);
  draft.coreCatalogStatus = 'loaded';
  draft.refreshWorkshopOptions();
  draft.selectWorkshopCore('core');
  draft.toggleWorkshopProject('extra');
  draft.toggleWorkshopProject('style');
  const root = createStartingFloor(
    {
      initial: { 世界: {}, 主角: {} },
      opening: '',
      contentId: '卡',
      plan: { version: '1' },
      normalize: (state) => state,
      apply: (stat) => ({ stat, runtime: {}, warnings: [] }),
    },
    draft.buildTurnCreation('工坊档'),
  );
  expect(JSON.stringify(root.creation)).not.toContain('正文-');
  await store.start('工坊档', root);
  const read = async () => {
    const branch = (await store.branch('工坊档'))!;
    const data = await floorSupplements(card)(branch, '出发', signal, false);
    const rules = useBeautify({
      creation: branch.history[0].data.creation,
      notes: branch.notes ?? {},
    }).getBeautifierRules();
    return {
      core: data.workshopCoreName,
      lore: data.lore?.join(''),
      enabled: rules.filter((r) => r.enabled).map((r) => r.name),
    };
  };
  const active = await read();
  expect(active.core).toBe('core');
  expect(active.lore).toContain('正文-core');
  expect(active.lore).toContain('正文-extra');
  expect(active.lore).not.toContain('正文-unused');
  expect(active.enabled).toEqual(['core', 'extra', 'style']);
  const branch = (await store.branch('工坊档'))!;
  await store.annotate('工坊档', branch.head, (notes) => {
    notes.workshopEntries = [];
    notes.workshopEntriesVersion = 2;
  });
  expect(await read()).toEqual({ core: undefined, lore: '', enabled: [] });
});

it('仅选择已启用项目下的提示词规则，预览、重抽和主请求使用同一组规则', async () => {
  const parent = (await store.branch(id))!;
  const workshop = useWorkshopStore();
  vi.spyOn(workshop, 'init').mockResolvedValue(undefined);
  workshop.projects = ['甲', '乙'].map((id) => ({ id }) as (typeof workshop.projects)[number]);
  const rule = {
    id: workshopRuleId('甲', '过滤'),
    name: '过滤',
    scope: 'maintext' as const,
    pattern: 'x',
    flags: '',
    replacement: '',
    enabled: true,
    order: 1,
    isBuiltin: false,
    workshopTarget: 'prompt' as const,
    autoEnable: { worldBookIds: [workshopBookId('甲')] },
  };
  const storeRules = useBeautifierStore();
  const dual = {
    ...rule,
    id: workshopRuleId('甲', '双勾'),
    workshopTarget: 'both' as const,
    workshopStage: 'both' as const,
  };
  const source = {
    ...rule,
    id: workshopRuleId('甲', '原文'),
    workshopTarget: 'user' as const,
    workshopStage: 'source' as const,
  };
  storeRules.userRules = [
    rule,
    dual,
    source,
    { ...rule, id: workshopRuleId('甲', '用户'), workshopTarget: 'user' },
    { ...rule, id: workshopRuleId('甲', '禁用'), enabled: false },
    { ...source, id: workshopRuleId('甲', '编辑后含脚本'), replacement: '<script>run()</script>' },
    {
      ...rule,
      id: workshopRuleId('乙', '未选择'),
      autoEnable: { worldBookIds: [workshopBookId('乙')] },
    },
    { ...rule, id: workshopRuleId('乙', '不匹配') },
  ];
  const selected = {
    ...parent,
    notes: {
      ...parent.notes,
      workshopEntries: [{ uid: workshopBookId('甲'), name: '甲', order: 0, keys: [] }],
      workshopEntriesVersion: 2,
    },
  };
  const display = useBeautify({ creation: parent.history[0].data.creation, notes: selected.notes });
  const activeRules = (side: 'user' | 'assistant') =>
    display
      .getBeautifierRules(side)
      .filter((x) => x.enabled)
      .map((x) => x.id);
  expect(activeRules('assistant')).toEqual([dual.id]);
  expect(activeRules('user')).toEqual([
    dual.id,
    source.id,
    workshopRuleId('甲', '用户'),
    workshopRuleId('甲', '编辑后含脚本'),
  ]);
  for (const preview of [false, true]) {
    const build = floorSupplements(card, preview);
    expect((await build(selected, '出发', signal, false)).workshopPromptRules).toEqual([
      rule,
      dual,
      source,
    ]);
    expect((await build(selected, '出发', signal, {})).workshopPromptRules).toEqual([
      rule,
      dual,
      source,
    ]);
    expect((await build(parent, '出发', signal, false)).workshopPromptRules).toBeUndefined();
  }
  workshop.projects = [];
  expect(
    (await floorSupplements(card)(selected, '出发', signal, false)).workshopPromptRules,
  ).toBeUndefined();
});

it('授权帧补充仅交给同档、同楼、同项目的剧情和预览，重抽与讨论不附加新内容', async () => {
  const parent = (await store.branch(id))!;
  const workshop = useWorkshopStore();
  vi.spyOn(workshop, 'init').mockResolvedValue(undefined);
  workshop.projects = [{ id: '书', name: '夜行' } as (typeof workshop.projects)[number]];
  const owner = Symbol('当前窗口');
  let authorized = true;
  registerWorkshopPrompt({
    owner,
    projectId: '书',
    messageId: parent.floor.id,
    saveId: id,
    key: '时段',
    authorized: () => authorized,
    text: '夜雾',
    depth: 2,
  });
  const selected = {
    ...parent,
    notes: {
      ...parent.notes,
      workshopEntries: [{ uid: workshopBookId('书'), name: '夜行', order: 0, keys: [] }],
      workshopEntriesVersion: 2,
    },
  };
  try {
    for (const preview of [false, true]) {
      const build = floorSupplements(card, preview);
      const active = await build(selected, '等候', signal, false);
      expect(active.workshopPrompts).toEqual([{ source: '夜行', text: '夜雾', depth: 2 }]);
      expect(JSON.stringify(active.selection) ?? '').not.toContain('夜雾');
      expect((await build(selected, '等候', signal, {})).workshopPrompts).toBeUndefined();
      expect((await build(parent, '等候', signal, false)).workshopPrompts).toBeUndefined();
    }
    expect(
      (await floorSupplements({ ...card, discussion: true })(selected, '讨论', signal, false))
        .workshopPrompts,
    ).toBeUndefined();
    const sent = await floorSupplements(card)(selected, '等候', signal, false);
    clearWorkshopPrompts(owner);
    expect(sent.workshopAuthorized?.()).toBe(true);
    authorized = false;
    expect(sent.workshopAuthorized?.()).toBe(false);
  } finally {
    clearWorkshopPrompts(owner);
  }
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
