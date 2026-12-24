import Dexie from 'dexie';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { floorDiagnostics } from '../../../src/core/turn/diagnostics';
import { exportFloorBackup } from '../../../src/core/turn/floor-backup';
import { FloorStore, type FloorData, type JournalEntry } from '../../../src/core/turn/floor-store';

const initial = { headId: '0', revision: 0 };
const first = { headId: '甲', revision: 1 };
const next = { headId: '乙', revision: 2 };
const quality = { visible: 0, minimum: 1000, threshold: 65, level: 'suspected' };
const location = '示例地点';
const summary = '显示的摘要';
function data(extra: Record<string, unknown> = {}): FloorData {
  return {
    input: '私有输入',
    raw: '私有回话',
    text: '私有正文',
    contentId: '私有包名',
    operations: [],
    stat: {},
    runtime: {
      report: { location, summary, answer: '不投影', quality: { ...quality, other: '私有字段' } },
      request: { messages: [{ role: 'user', content: '私有原文' }] },
      metrics: { toolCalls: 2, model: 'private-model', responseId: 'private-response' },
      ...extra,
    },
  };
}
let name: string, store: FloorStore;
beforeEach(async () => {
  name = 'test-diagnostics-' + crypto.randomUUID();
  store = new FloorStore(name);
  await store.start('档', data({ report: undefined }));
  await store.commit('档', initial, '0', '甲', data());
});
afterEach(async () => {
  store.close();
  await Dexie.delete(name);
});

it('历史行只投影剧情报告的两个展示字段，快照和备份不重复，恢复后还原报告', async () => {
  const branch = (await store.branch('档'))!;
  expect(branch.history[1].presentation).toEqual({ location, summary });
  expect(branch.history[1].data).not.toHaveProperty('presentation');
  expect(branch.floors[1]).not.toHaveProperty('presentation');
  expect(branch.floor.data).toEqual(data());
  const raw = new Dexie(name);
  try {
    await raw.open();
    const snapshot = await raw.table('snapshots').get(['档', '甲']);
    expect(snapshot.runtime.report).toEqual({
      answer: '不投影',
      quality: { ...quality, other: '私有字段' },
    });
  } finally {
    raw.close();
  }
  const backup = await exportFloorBackup(store, '档');
  expect(backup).not.toContain('presentation');
  for (const value of [location, summary]) expect(backup.split(value)).toHaveLength(2);
  const restored = await store.restore(backup);
  const copy = (await store.branch(restored))!;
  expect(copy.history[1].presentation).toEqual({ location, summary });
  expect(copy.floor.data).toEqual(data());
});

it('开局、本地和手工修正楼不带展示及质量字段，错误分级不会进入诊断', async () => {
  await store.start('新档', data());
  await store.commit('新档', initial, '0', '甲', data({ kind: 'local' }));
  await store.commit('新档', first, '甲', '乙', data({ correction: true }));
  for (const entry of (await store.branch('新档'))!.history)
    expect(entry.presentation).toBeUndefined();
  for (const entry of (await store.diagnostics('新档', next)).floors)
    expect(entry.quality).toBeNull();
  for (const change of [
    { visible: -1 },
    { minimum: 0 },
    { threshold: 101 },
    { threshold: 0 },
    { level: '自定义标识' },
  ]) {
    const floor = {
      id: '甲',
      saveId: '档',
      parentId: '0',
      data: data({ report: { quality: { ...quality, ...change } } }),
    };
    expect(floorDiagnostics(floor).quality).toBeNull();
  }
});

it('分支诊断仅输出白名单数值及分级，计入隐藏和失败记录消耗，缺失数据保留未知', async () => {
  function entry(kind: JournalEntry['kind'], extra: Partial<JournalEntry> = {}): JournalEntry {
    return {
      id: crypto.randomUUID(),
      saveId: '档',
      floorId: '乙',
      createdAt: 1,
      kind,
      text: '记录正文',
      pluginId: 'private-plugin',
      metrics: {
        mainRequests: 0,
        backgroundRequests: 2,
        toolCalls: 1,
        model: 'private-model',
        responseId: 'private-id',
        usage: { inputTokens: 100, outputTokens: 22, totalTokens: 122, cacheReadTokens: 0 },
      },
      ...extra,
    };
  }
  const sibling = entry('large', { floorId: '甲' });
  await store.putJournal(sibling, first);
  await store.commit('档', first, '0', '乙', data());
  const records = [
    entry('discussion', { hidden: true, input: '私有问题' }),
    entry('discussion', { status: 'failed', error: '私有错误' }),
    entry('normal'),
    entry('normal', { status: 'pending', text: '', metrics: undefined }),
  ];
  for (const item of records) await store.putJournal(item, next);
  const diagnostics = await store.diagnostics('档', next);
  expect(diagnostics.floors[1]).toMatchObject({ quality, toolCalls: 2 });
  expect(diagnostics.journal.discussion).toMatchObject({
    entries: 2,
    hidden: 1,
    failed: 1,
    pending: 0,
    mainRequests: 0,
    backgroundRequests: 4,
    toolCalls: 2,
    inputTokens: 200,
    outputTokens: 44,
    totalTokens: 244,
    cacheReadTokens: 0,
    cacheWriteTokens: null,
  });
  expect(diagnostics.journal.normal).toMatchObject({
    entries: 2,
    pending: 1,
    inputTokens: null,
    backgroundRequests: null,
  });
  expect(diagnostics.journal.large).toMatchObject({
    entries: 0,
    backgroundRequests: 0,
    inputTokens: 0,
  });
  const json = JSON.stringify(diagnostics);
  expect(json).not.toMatch(/[\u3400-\u9fff]|private/u);
  for (const item of [...records, sibling]) expect(json).not.toContain(item.id);
});
