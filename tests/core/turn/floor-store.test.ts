import Dexie from 'dexie';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as queue from '../../../src/core/state/state-write-queue';
import { FloorStore, type FloorData } from '../../../src/core/turn/floor-store';

function snapshot(text: string, count = 1): FloorData {
  return {
    stat: { 背包: { 银戒指: { 数量: count } } },
    runtime: { 消息: { 日期: text }, 待注入: [text], 冷却: count },
    input: '赠送银戒指',
    text,
    raw: text + '<更新>',
    operations: [{ op: 'replace', path: '/背包/银戒指/数量', value: count }],
    contentId: '测试内容包',
  };
}

const initial = { headId: '0', revision: 0 };
const opening = snapshot('开局');
const accepted = snapshot('收下', 0);
const declined = snapshot('拒绝');

describe('新档楼层存储', () => {
  let name: string;
  let store: FloorStore;
  let other: FloorStore;

  beforeEach(async () => {
    name = 'floor-store-' + crypto.randomUUID();
    store = new FloorStore(name);
    other = new FloorStore(name);
    await store.start('档', opening);
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    store.close();
    other.close();
    await Dexie.delete(name);
  });

  it('继续入口只读取存档编号和更新时间，切换分支更新排序，读档不会改排序', async () => {
    const time = vi.spyOn(Date, 'now').mockReturnValue(10);
    await store.start('第二档', opening);
    time.mockReturnValue(20);
    await store.commit('档', initial, '0', '甲', accepted);
    time.mockReturnValue(30);
    await store.commit('第二档', initial, '0', '乙', declined);
    await other.read('档');
    expect(await other.saveIndex()).toEqual([
      { id: '档', updatedAt: 20 },
      { id: '第二档', updatedAt: 30 },
    ]);
    time.mockReturnValue(40);
    await store.checkout('档', { headId: '甲', revision: 1 }, '0');
    expect((await other.saveIndex())[1]).toEqual({ id: '档', updatedAt: 40 });
    expect((await other.list())[1]?.saveId).toBe('档');
  });

  it('建档后完整恢复第 0 楼，重复建档不能覆盖进度', async () => {
    expect(await store.read('空')).toBeUndefined();
    const root = { id: '0', saveId: '档', parentId: null, data: opening };
    expect(await other.read('档')).toEqual({ head: initial, floor: root, floors: [root] });
    await store.commit('档', initial, '0', '甲', accepted);
    await other.start('档', opening);
    await expect(other.start('档', declined)).rejects.toThrow('已存在');
    expect((await store.read('档'))?.head).toEqual({ headId: '甲', revision: 1 });
  });

  it('脱敏统计仅沿当前父链，区分未知与零，不导出文本、存档或连接标识', async () => {
    await store.commit('档', initial, '0', '分支甲', accepted);
    const previous = { headId: '分支甲', revision: 1 };
    const data = snapshot('私有原文');
    data.runtime = {
      request: { messages: [{ content: '私人消息' }], model: '连接名字' },
      metrics: {
        mainRequests: 1,
        backgroundRequests: 0,
        usage: { inputTokens: 123, cacheReadTokens: 0 },
      },
      warnings: ['原始错误'],
      changes: [],
      sources: { omittedMessages: 2, active: [{ key: '关键词' }] },
    };
    await store.commit('档', previous, '0', '分支乙', data);
    await expect(store.diagnostics('档', previous)).rejects.toThrow('存档已变化');
    const head = { headId: '分支乙', revision: 2 };
    const report = await store.diagnostics('档', head);
    expect(report.floors).toHaveLength(2);
    expect(report.floors[0]).toMatchObject({ kind: 'opening', mainRequests: 0 });
    expect(report.floors[1]).toMatchObject({
      kind: 'story',
      mainRequests: 1,
      backgroundRequests: 0,
      inputTokens: 123,
      outputTokens: null,
      cacheReadTokens: 0,
      cacheWriteTokens: null,
      activations: 1,
      warnings: 1,
      omittedMessages: 2,
    });
    expect(report.floors[1].jsonBytes.request).toBeGreaterThan(0);
    expect(JSON.stringify(report)).not.toMatch(/[\u3400-\u9fff]/u);
    expect((await store.read('档'))?.head).toEqual(head);
  });

  it('重抽生成兄弟楼，回退后新建分支，重开数据库仍可恢复旧分支', async () => {
    await store.commit('档', initial, '0', '甲', accepted);
    await store.commit('档', { headId: '甲', revision: 1 }, '0', '乙', declined);
    const rerolled = await store.read('档');
    expect(rerolled?.floor).toMatchObject({ id: '乙', parentId: '0', data: declined });
    await store.checkout('档', { headId: '乙', revision: 2 }, '0');
    expect((await store.read('档'))?.floor.data).toEqual(opening);
    await store.commit('档', { headId: '0', revision: 3 }, '0', '丙', snapshot('暂缓'));
    store.close();
    store = new FloorStore(name);
    await store.checkout('档', { headId: '丙', revision: 4 }, '甲');
    const restored = await store.read('档');
    expect(restored?.head).toEqual({ headId: '甲', revision: 5 });
    expect(restored?.floor.data).toEqual(accepted);
    expect(restored?.floors).toHaveLength(4);
  });

  it('排队时冻结候选和预期指针，读回的副本也无法改写原楼', async () => {
    const data = snapshot('收下', 0);
    const expected = { ...initial };
    const pending = store.commit('档', expected, '0', '甲', data);
    expected.revision++;
    data.stat.背包 = {};
    await pending;
    const current = await store.read('档');
    expect(current?.floor.data).toEqual(accepted);
    current?.floor.data.operations.pop();
    expect((await other.read('档'))?.floor.data).toEqual(accepted);
  });

  it('已提交的重试不增加楼数或重新激活旧楼，同键不同候选或父楼报冲突', async () => {
    await store.commit('档', initial, '0', '甲', accepted);
    await other.checkout('档', { headId: '甲', revision: 1 }, '0');
    const before = await store.read('档');
    await store.commit('档', initial, '0', '甲', structuredClone(accepted));
    await expect(
      store.commit('档', initial, '0', '甲', { ...accepted, runtime: {} }),
    ).rejects.toThrow('冲突');
    await expect(store.commit('档', initial, '甲', '甲', accepted)).rejects.toThrow('冲突');
    expect(await other.read('档')).toEqual(before);
  });

  it('另一连接切出又切回后，过期提交和切换均被拒绝', async () => {
    await other.commit('档', initial, '0', '甲', accepted);
    await other.checkout('档', { headId: '甲', revision: 1 }, '0');
    await expect(store.commit('档', initial, '0', '乙', declined)).rejects.toThrow('已变化');
    await expect(store.checkout('档', initial, '甲')).rejects.toThrow('已变化');
    await expect(store.checkout('档', { headId: '甲', revision: 2 }, '甲')).rejects.toThrow(
      '已变化',
    );
    expect((await other.read('档'))?.head).toEqual({ headId: '0', revision: 2 });
  });

  it('两个标签页没有共享写锁，从同一版本并发提交时只接纳一个', async () => {
    // 每个标签页各有一条空队列，两笔事务同时进入 IndexedDB。
    vi.spyOn(queue, 'withSaveWriteLock').mockImplementation(async (_saveId, run) => run());
    const results = await Promise.allSettled([
      store.commit('档', initial, '0', '甲', accepted),
      other.commit('档', initial, '0', '乙', declined),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const current = await store.read('档');
    expect(current?.floors).toHaveLength(2);
    expect(current?.head.revision).toBe(1);
  });

  it('同一回合标识按档隔离，拒绝跨档父楼、跨档切换和内容版本变化', async () => {
    await store.start('另', opening);
    await store.commit('另', initial, '0', '甲', declined);
    await expect(store.commit('档', initial, '甲', '乙', accepted)).rejects.toThrow('父楼');
    await expect(store.checkout('档', initial, '甲')).rejects.toThrow('楼层');
    await expect(
      store.commit('档', initial, '0', '甲', { ...accepted, contentId: '新版' }),
    ).rejects.toThrow('版本');
    await store.commit('档', initial, '0', '甲', accepted);
    expect((await store.read('档'))?.floor.data).toEqual(accepted);
    expect((await store.read('另'))?.floor.data).toEqual(declined);
  });

  it('写指针失败时已插入的楼层一并回滚，同一候选可以重试', async () => {
    const before = await store.read('档');
    vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementationOnce(() => {
      throw new DOMException('存储空间不足', 'QuotaExceededError');
    });
    await expect(store.commit('档', initial, '0', '甲', accepted)).rejects.toThrow('存储空间不足');
    expect(await other.read('档')).toEqual(before);
    await store.commit('档', initial, '0', '甲', accepted);
    expect((await other.read('档'))?.head).toEqual({ headId: '甲', revision: 1 });
  });

  it('没有创角资料的旧档区分未设置和明确清空的工坊选择', async () => {
    expect((await store.list())[0].workshopEntries).toBeUndefined();
    const entry = { uid: 'workshop:p1', name: '测试项目', keys: [], order: 0 };
    await store.annotate('档', initial, (notes) => {
      notes.workshopEntries = [entry];
    });
    expect((await store.list())[0].workshopEntries).toEqual([entry]);
    await store.annotate('档', initial, (notes) => {
      notes.workshopEntries = [];
    });
    expect((await store.list())[0].workshopEntries).toEqual([]);
  });

  it('目录和指定父楼预览不改活动指针，当前对话只含本分支的原始消息', async () => {
    expect(await store.branch('空')).toBeUndefined();
    const local = { ...accepted, runtime: { kind: 'local' } };
    await store.commit('档', initial, '0', '甲', local);
    await store.commit('档', { headId: '甲', revision: 1 }, '甲', '乙', accepted);
    await store.commit('档', { headId: '乙', revision: 2 }, '甲', '丙', declined);
    const head = { headId: '丙', revision: 3 };
    const branch = await other.branch('档');
    expect(branch?.history.map((f) => [f.id, f.kind, f.data.raw])).toEqual([
      ['0', 'opening', opening.raw],
      ['甲', 'local', local.raw],
      ['丙', 'story', declined.raw],
    ]);
    expect(branch?.floors).toHaveLength(4);
    expect(branch?.floors.map((f) => f.id)).toEqual(['0', '甲', '乙', '丙']);
    expect(branch?.floors.find((f) => f.id === '乙')?.data).toEqual({
      text: accepted.text,
      input: accepted.input,
    });
    expect(await store.branch('档', '甲')).toMatchObject({
      head,
      floor: { id: '甲', data: local },
    });
    await expect(store.branch('档', '未知')).rejects.toThrow('指定的楼层');
    expect(await store.list()).toEqual([
      {
        saveId: '档',
        head,
        contentId: opening.contentId,
        text: declined.text,
        updatedAt: expect.any(Number),
      },
    ]);
  });

  it('读取 P1 原楼不改写，旧入口格式无法混入目录和提交', async () => {
    const oldName = name + '-legacy';
    const db = new Dexie(oldName);
    db.version(1).stores({ heads: 'saveId', floors: '[saveId+id], saveId' });
    const root = { id: '0', saveId: '原', parentId: null, data: opening };
    await db.table('heads').bulkAdd([
      { saveId: '原', formatVersion: 1, ...initial },
      { saveId: '旧', formatVersion: 0, ...initial },
    ]);
    await db.table('floors').add(root);
    db.close();
    const upgraded = new FloorStore(oldName);
    try {
      expect((await upgraded.list()).map((r) => r.saveId)).toEqual(['原']);
      expect((await upgraded.branch('原'))?.floor).toEqual(root);
      await upgraded.commit('原', initial, '0', '甲', declined);
      expect((await upgraded.read('原'))?.floors).toContainEqual(root);
      await expect(upgraded.branch('旧')).rejects.toThrow('格式');
      await expect(upgraded.start('旧', opening)).rejects.toThrow('格式');
    } finally {
      upgraded.close();
      await Dexie.delete(oldName);
    }
  });

  it('写指针失败保留完整草稿，按原请求重试后同事务清除并复用重抽请求', async () => {
    const data = snapshot('已结算');
    data.runtime.request = { messages: [{ role: 'user', content: '赠礼' }], model: '本地' };
    const draft = {
      id: '甲',
      expected: initial,
      parent: '0',
      stage: 'save',
      raw: data.raw,
      input: data.input,
      data,
    };
    await store.saveDraft('档', draft);
    vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementationOnce(() => {
      throw new DOMException('配额不足', 'QuotaExceededError');
    });
    await expect(store.commit('档', initial, '0', '甲', data)).rejects.toThrow('配额不足');
    store.close();
    store = new FloorStore(name);
    expect(await store.readDraft('档')).toEqual(draft);
    expect((await store.branch('档'))?.history).toHaveLength(1);
    const db = new Dexie(name);
    await db.open();
    try {
      expect(await db.table('requests').count()).toBe(0);
      await store.commit('档', initial, '0', '甲', data);
      expect(await other.readDraft('档')).toBeUndefined();
      await store.commit('档', { headId: '甲', revision: 1 }, '0', '乙', { ...data, text: '重抽' });
      expect(await db.table('requests').count()).toBe(1);
      expect((await other.branch('档'))?.floor.data.runtime.request).toEqual(data.runtime.request);
      await store.commit('档', initial, '0', '甲', data);
      expect((await other.branch('档'))?.floor.id).toBe('乙');
      await expect(store.saveDraft('档', draft)).rejects.toThrow('已提交');
    } finally {
      db.close();
    }
  });

  it('同一草稿标识可以更新错误信息，但不能被不同回复或候选覆盖', async () => {
    const draft = {
      id: '甲',
      expected: initial,
      parent: '0',
      stage: 'save',
      input: accepted.input,
      raw: accepted.raw,
      data: accepted,
    };
    await store.saveDraft('档', draft);
    const updated = { ...draft, error: '存储空间不足' };
    await other.saveDraft('档', updated, '甲');
    await expect(store.saveDraft('档', { ...draft, raw: '不同原文' }, '甲')).rejects.toThrow(
      '不能覆盖',
    );
    await expect(store.commit('档', initial, '0', '甲', declined, '甲')).rejects.toThrow(
      '候选不一致',
    );
    expect(await other.readDraft('档')).toEqual(updated);
    await store.commit('档', initial, '0', '甲', accepted, '甲');
    await other.commit('档', initial, '0', '甲', accepted, '甲');
    expect((await store.read('档'))?.head).toEqual({ headId: '甲', revision: 1 });
  });

  it('两个标签页同时更新一份草稿时只有一笔替换成功，旧标识不能再移除更新后的草稿', async () => {
    vi.spyOn(queue, 'withSaveWriteLock').mockImplementation(async (_saveId, run) => run());
    const draft = {
      id: '甲',
      expected: initial,
      parent: '0',
      stage: 'settle',
      input: '赠礼',
      raw: '待修正',
    };
    await store.saveDraft('档', draft);
    const results = await Promise.allSettled([
      store.saveDraft('档', { ...draft, id: '乙', raw: '第一版' }, '甲'),
      other.saveDraft('档', { ...draft, id: '丙', raw: '第二版' }, '甲'),
    ]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    const saved = (await store.readDraft('档'))!;
    expect(['乙', '丙']).toContain(saved.id);
    await other.discardDraft('档', '甲');
    await expect(store.commit('档', initial, '0', '丁', accepted, '甲')).rejects.toThrow(
      '草稿已被修正',
    );
    expect(await store.readDraft('档')).toEqual(saved);
    await other.discardDraft('档', saved.id);
    await expect(store.saveDraft('档', { ...draft, id: '戊' }, saved.id)).rejects.toThrow(
      '草稿已被修正',
    );
    expect(await store.readDraft('档')).toBeUndefined();
    expect((await other.read('档'))?.head).toEqual(initial);
  });

  it('过期草稿可查看但不可提交，旧标签不能丢弃或覆盖其他草稿', async () => {
    const draft = {
      id: '甲',
      expected: initial,
      parent: '0',
      input: '赠礼',
      raw: '部分输出',
      stage: 'cancel',
    };
    await store.saveDraft('档', draft);
    await other.commit('档', initial, '0', '乙', accepted);
    await other.checkout('档', { headId: '乙', revision: 1 }, '0');
    await expect(store.commit('档', initial, '0', '甲', declined)).rejects.toThrow('已变化');
    await expect(
      store.commit('档', { headId: '0', revision: 2 }, '0', '甲', declined),
    ).rejects.toThrow('已变化');
    await expect(other.saveDraft('档', { ...draft, id: '丙' })).rejects.toThrow('其他草稿');
    await expect(
      other.saveDraft('档', { ...draft, expected: { headId: '0', revision: 2 } }),
    ).rejects.toThrow('已变化');
    await other.discardDraft('档', '丙');
    expect(await other.readDraft('档')).toEqual(draft);
    await store.discardDraft('档', '甲');
    expect(await other.readDraft('档')).toBeUndefined();
  });

  it('预检不改变进度，校验后只删除目标档，备份能恢复所有分支及原始请求', async () => {
    const data = snapshot('赠礼');
    data.runtime.request = { messages: [{ role: 'user', content: '赠礼' }] };
    await store.commit('档', initial, '0', '甲', data);
    await store.commit('档', { headId: '甲', revision: 1 }, '0', '乙', declined);
    await store.start('另', opening);
    await store.commit('另', initial, '0', '甲', data);
    const draft = {
      id: '乙',
      expected: { headId: '甲', revision: 1 },
      parent: '甲',
      input: '赠礼',
      raw: '另一份草稿',
      stage: 'cancel',
    };
    await store.saveDraft('另', draft);
    const before = await store.read('档');
    const untouched = await store.read('另');
    const plan = await store.prepareRemoval('档');
    expect(plan).toMatchObject({ floors: 3, branches: 2 });
    await expect(plan.verify(plan.backup.slice(0, -1))).rejects.toThrow('不一致');
    const remove = await plan.verify(plan.backup);
    expect(await other.read('档')).toEqual(before);
    await remove(store);
    expect(await other.read('档')).toBeUndefined();
    expect(await other.read('另')).toEqual(untouched);
    expect(await other.readDraft('另')).toEqual(draft);
    const db = new Dexie(name);
    await db.open();
    try {
      for (const table of ['floors', 'snapshots', 'requests']) {
        expect(await db.table(table).where('saveId').equals('档').count()).toBe(0);
      }
    } finally {
      db.close();
    }
    const id = await store.restore(plan.backup);
    const restored = await other.read(id);
    expect(restored?.floor.data).toEqual(declined);
    expect(restored?.floors.map((row) => row.data)).toEqual([opening, data, declined]);
    expect(await other.restore(plan.backup)).toBe(id);
    expect(await store.list()).toHaveLength(2);
  });

  it('预检前已有草稿或确认前另一连接新增草稿时均保留原档', async () => {
    const plan = await store.prepareRemoval('档');
    const remove = await plan.verify(plan.backup);
    const draft = {
      id: '甲',
      expected: initial,
      parent: '0',
      input: '赠礼',
      raw: '尚未结算',
      stage: 'settle',
    };
    await other.saveDraft('档', draft);
    await expect(store.prepareRemoval('档')).rejects.toThrow('未处理的草稿');
    await expect(remove(store)).rejects.toThrow('未处理的草稿');
    expect(await other.readDraft('档')).toEqual(draft);
    expect((await other.read('档'))?.floor.data).toEqual(opening);
  });

  it('预检后指针切回原楼或同名档重建时不能误删新进度', async () => {
    const plan = await store.prepareRemoval('档');
    const remove = await plan.verify(plan.backup);
    await other.commit('档', initial, '0', '甲', accepted);
    await other.checkout('档', { headId: '甲', revision: 1 }, '0');
    await expect(remove(store)).rejects.toThrow('已变化');
    const latest = await other.prepareRemoval('档');
    const removeLatest = await latest.verify(latest.backup);
    await removeLatest(other);
    await other.start('档', declined);
    await expect(remove(store)).rejects.toThrow('与备份不一致');
    expect((await other.read('档'))?.floor.data).toEqual(declined);
  });

  it('最后删除指针失败时整笔事务回滚，快照和请求仍可读取', async () => {
    const data = snapshot('赠礼');
    data.runtime.request = { messages: [{ role: 'user', content: '赠礼' }] };
    await store.commit('档', initial, '0', '甲', data);
    const before = await store.read('档');
    const plan = await store.prepareRemoval('档');
    const remove = await plan.verify(plan.backup);
    const original = IDBObjectStore.prototype.delete;
    vi.spyOn(IDBObjectStore.prototype, 'delete').mockImplementation(function (
      this: IDBObjectStore,
      key,
    ) {
      if (this.name === 'heads') throw new DOMException('指针删除失败', 'AbortError');
      return original.call(this, key);
    });
    await expect(remove(store)).rejects.toThrow('指针删除失败');
    expect(await other.read('档')).toEqual(before);
  });

  it.each(['snapshots', 'requests'])(
    '目标楼的 %s 丢失时保留原指针，其他楼仍可读',
    async (table) => {
      const data = snapshot('重抽');
      data.runtime.request = { messages: [{ role: 'user', content: '前行' }] };
      await store.commit('档', initial, '0', '甲', data);
      await store.checkout('档', { headId: '甲', revision: 1 }, '0');
      const db = new Dexie(name);
      await db.open();
      try {
        const row = await db.table('snapshots').get(['档', '甲']);
        await db.table(table).delete(['档', table === 'snapshots' ? '甲' : row.requestId]);
        const head = { headId: '0', revision: 2 };
        await expect(store.checkout('档', head, '甲')).rejects.toThrow('存档缺少');
        expect(await other.branch('档')).toMatchObject({ head, floor: { data: opening } });
        await expect(other.read('档')).rejects.toThrow('存档缺少');
      } finally {
        db.close();
      }
    },
  );

  it('重抽的父楼缺失仍提示父链损坏，指定不存在的预览目标单独报错', async () => {
    await store.commit('档', initial, '0', '甲', accepted);
    const db = new Dexie(name);
    await db.open();
    try {
      await db.table('floors').delete(['档', '0']);
      await expect(other.turnBranch('档', 'parent')).rejects.toThrow('存档父链损坏');
      await expect(other.branch('档', '乙')).rejects.toThrow('本存档中没有指定的楼层');
    } finally {
      db.close();
    }
  });

  it('整档读取按存档批取快照和请求，重抽复用的请求在内存中仍可独立编辑', async () => {
    const data = snapshot('甲');
    data.runtime.request = { messages: [{ content: '共同请求' }] };
    data.runtime.report = { summary: '摘要', location: '位置', choices: ['选项'] };
    await store.commit('档', initial, '0', '甲', data);
    await store.commit('档', { headId: '甲', revision: 1 }, '0', '乙', { ...data, text: '乙' });
    await store.start('另', opening);
    await store.commit('另', initial, '0', '甲', { ...data, text: '另一份' });

    const get = vi.spyOn(IDBObjectStore.prototype, 'get');
    const getAll = vi.spyOn(IDBIndex.prototype, 'getAll');
    const { floors } = (await other.read('档'))!;
    expect(get).toHaveBeenCalledExactlyOnceWith('档');
    expect(getAll).toHaveBeenCalledTimes(4);
    for (const [options] of getAll.mock.calls) {
      const range =
        options && typeof options === 'object' && 'query' in options ? options.query : options;
      expect(range).toMatchObject({ lower: '档', upper: '档' });
    }
    expect(floors.map((row) => row.id)).toEqual(['0', '甲', '乙']);
    expect(floors[1].data).toEqual(data);
    const first = floors[1].data.runtime.request as { messages: { content: string }[] };
    first.messages[0].content = '改动';
    expect(floors[2].data.runtime.request).toEqual(data.runtime.request);
    expect((await store.floor('档', '甲'))?.data).toEqual(data);
  });

  it('百楼长档与连续重抽保留完整快照，分支互不串线', async () => {
    const report = process.env.POD_FLOOR_BENCH === '1';
    const bytes = (v: unknown) => Buffer.byteLength(JSON.stringify(v));
    const sizes = { stat: 0, request: 0, log: 0 };
    const startRss = process.memoryUsage.rss();
    let peak = startRss;
    let writeMs = 0;
    let head = initial;
    for (let i = 1; i <= 110; i++) {
      const parent = i > 100 ? '99' : head.headId;
      const data = snapshot('剧情'.repeat(250) + i, i);
      data.stat.人物 = Array.from({ length: 150 }, (_, n) => ({
        角色: '旅人' + n,
        关系: { 好感度: i, 经历: '重逢'.repeat(40) },
      }));
      data.runtime.request = {
        parent,
        messages: Array.from({ length: 32 }, (_, n) => ({
          role: 'user',
          content: '合成提示'.repeat(250) + n,
        })),
      };
      data.runtime.log = ['记录'.repeat(250), i];
      sizes.stat += bytes(data.stat);
      if (i <= 100) sizes.request += bytes(data.runtime.request);
      sizes.log += bytes(data.runtime.log);
      const begin = performance.now();
      await store.commit('档', head, parent, String(i), data);
      writeMs += performance.now() - begin;
      head = { headId: String(i), revision: i };
      peak = Math.max(peak, process.memoryUsage.rss());
      if (![10, 50, 100, 110].includes(i)) continue;
      const branchStart = performance.now();
      const branch = await other.branch('档');
      const branchMs = performance.now() - branchStart;
      expect(branch?.history.map((row) => row.id)).toEqual([
        ...Array.from({ length: Math.min(i, 100) }, (_, index) => String(index)),
        String(i),
      ]);
      expect(branch?.floor.data).toEqual(data);
      const started = performance.now();
      const all = await other.read('档');
      const readMs = performance.now() - started;
      expect(all?.floors).toHaveLength(i + 1);
      expect(all?.floor.data).toEqual(data);
      peak = Math.max(peak, process.memoryUsage.rss());
      if (report) {
        console.info({
          i,
          ...sizes,
          meanWriteMs: writeMs / i,
          branchMs,
          readMs,
          rssGrowth: peak - startRss,
        });
      }
    }
    const db = new Dexie(name);
    await db.open();
    try {
      expect(await db.table('requests').count()).toBe(100);
      expect(await db.table('snapshots').count()).toBe(111);
    } finally {
      db.close();
    }
  }, 20000);
});
