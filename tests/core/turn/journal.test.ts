import Dexie from 'dexie';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { exportFloorBackup, parseFloorBackup } from '../../../src/core/turn/floor-backup';
import { exportTurnArchive, previewTurnArchive } from '../../../src/core/turn/archive';
import { FloorStore, type FloorData, type JournalEntry } from '../../../src/core/turn/floor-store';

const data = (text: string): FloorData => ({
  contentId: '卡',
  stat: {},
  runtime: { kind: 'story' },
  input: '走',
  text,
  raw: text,
  operations: [],
});
const root = { headId: '0', revision: 0 };
const first = { headId: '甲', revision: 1 };
const second = { headId: '乙', revision: 2 };
const third = { headId: '丙', revision: 3 };
const pair = ['0', '甲', '乙'];
const discussion = (overrides: Partial<JournalEntry> = {}): JournalEntry => ({
  id: crypto.randomUUID(),
  saveId: '档',
  floorId: '甲',
  kind: 'discussion',
  createdAt: 10,
  text: '回答',
  input: '疑问',
  pluginId: 'test',
  ...overrides,
});
const summary = () =>
  discussion({
    kind: 'normal',
    floorId: '乙',
    createdAt: 20,
    text: '总结',
    covers: ['甲', '乙'],
    hideCovered: true,
    status: 'done',
    metrics: {
      mainRequests: 1,
      backgroundRequests: 0,
      firstTokenMs: 32,
      durationMs: 45,
      finishReason: 'stop',
      requests: [{ modelVersion: 'demo', responseId: '1', usage: { inputTokens: 16 } }],
      sampling: { topK: 6, reasoningEffort: 'low' },
      toolFallback: false,
      toolCalls: 1,
      usage: { inputTokens: 16, cacheHit: true, cacheReadTokens: 0, outputTokens: undefined },
    },
  });

describe('剧情分支的独立讨论和总结记录', () => {
  let name: string, db: FloorStore, other: FloorStore;
  beforeEach(async () => {
    name = 'journal-test-' + crypto.randomUUID();
    db = new FloorStore(name);
    other = new FloorStore(name);
    await db.start('档', data('开局'));
    await db.commit('档', root, '0', '甲', data('第一'));
    await db.commit('档', first, '甲', '乙', data('第二'));
  });
  afterEach(async () => {
    db.close();
    other.close();
    await Dexie.delete(name);
  });

  it('按页显隐仅修改选中项目，指针、用量和其余条目维持不变', async () => {
    const note = discussion(),
      short = summary(),
      otherNote = discussion({ createdAt: 30 });
    for (const item of [note, short, otherNote]) await db.putJournal(item, second);
    await db.setJournalVisibility([note, short], true, second);
    const hidden = [note, short].map((e) => ({ ...e, hidden: true }));
    expect(await other.journal('档', pair)).toEqual([...hidden, otherNote]);
    await other.setJournalVisibility(hidden, false, second);
    expect(await db.journal('档', pair)).toEqual([
      { ...note, hidden: false },
      { ...short, hidden: false },
      otherNote,
    ]);
    expect((await db.branch('档'))?.head).toEqual(second);
  });

  it('同页中任一条已变化、异分支、未完成或版本过期都不写其余条目', async () => {
    const note = discussion(),
      short = summary(),
      pending = discussion({ status: 'pending', createdAt: 30 });
    for (const item of [note, short, pending]) await db.putJournal(item, second);
    await other.editSummary(short, '更新后', second);
    await expect(db.setJournalVisibility([note, short], true, second)).rejects.toThrow(
      '本页未修改',
    );
    await expect(db.setJournalVisibility([note, pending], true, second)).rejects.toThrow('已完成');
    await expect(db.setJournalVisibility([note, note], true, second)).rejects.toThrow('不同记录');
    await other.commit('档', second, '甲', '丙', data('另一条线'));
    await expect(db.setJournalVisibility([note], true, second)).rejects.toThrow('存档已变化');
    await expect(db.setJournalVisibility([note, short], true, third)).rejects.toThrow('本分支');
    expect(await db.journal('档', pair)).toEqual([note, { ...short, text: '更新后' }, pending]);
  });

  it('编辑只替换当前完成的总结文本，保留用量，拒绝空白、并发冲突和隐藏记录', async () => {
    const item = summary();
    await db.putJournal(item, second);
    await expect(db.editSummary(discussion(), '修改', second)).rejects.toThrow('已完成总结');
    await expect(db.editSummary({ ...item, status: 'pending' }, '修改', second)).rejects.toThrow(
      '已完成总结',
    );
    await expect(db.editSummary(item, '  ', second)).rejects.toThrow('不能为空');
    await other.editSummary(item, '  新的内容  ', second);
    await expect(db.editSummary(item, '覆盖', second)).rejects.toThrow('已变化');
    const updated = { ...item, text: '新的内容' };
    expect(await db.journal('档', pair)).toEqual([updated]);
    await db.setJournalVisibility([updated], true, second);
    await expect(db.editSummary({ ...updated, hidden: true }, '修改', second)).rejects.toThrow(
      '已完成总结',
    );
  });

  it('普通总结在其他分支仍被隐藏大总结引用时不能改写，解除引用后可改', async () => {
    const item = { ...summary(), floorId: '甲', covers: ['甲'] };
    const large: JournalEntry = {
      ...summary(),
      createdAt: 30,
      kind: 'large',
      sourceIds: [item.id],
    };
    await db.putJournal(item, second);
    await db.putJournal(large, second);
    await db.editSummary(large, '整合版', second);
    await db.setJournalVisibility([{ ...large, text: '整合版' }], true, second);
    await db.commit('档', second, '甲', '丙', data('另一条线'));
    await expect(other.editSummary(item, '改写', third)).rejects.toThrow('大总结引用');
    await expect(other.putJournal({ ...item, text: '改写' }, third)).rejects.toThrow('大总结引用');
    expect(await db.journal('档', ['0', '甲', '丙'])).toEqual([item]);
    await db.checkout('档', third, '乙');
    const head = (await db.branch('档'))!.head;
    await db.removeJournal('档', large.id, head);
    await db.editSummary(item, '解除引用后改写', head);
    expect(await db.journal('档', pair)).toEqual([{ ...item, text: '解除引用后改写' }]);
  });

  it('从旧楼层库增加日志表，不重写楼层、原请求或未完成草稿', async () => {
    const oldName = name + '-v2';
    const old = new Dexie(oldName);
    old.version(2).stores({
      heads: 'saveId',
      floors: '[saveId+id], saveId',
      snapshots: '[saveId+id], saveId',
      requests: '[saveId+id], saveId',
      drafts: '',
    });
    const key = { id: '0', saveId: '档' };
    const draft = {
      id: '尚未保存',
      stage: 'generate',
      parent: '0',
      expected: root,
      input: '原输入',
      raw: '片段',
    };
    const original = { messages: [{ role: 'user', content: '旧消息' }] };
    await old.table('heads').add({ saveId: '档', formatVersion: 1, ...root });
    await old.table('floors').add({
      ...key,
      parentId: null,
      kind: 'opening',
      data: { contentId: '卡', text: '旧档', input: '', raw: '旧档' },
    });
    await old
      .table('snapshots')
      .add({ ...key, requestId: 'r', runtime: {}, stat: {}, operations: [] });
    await old.table('requests').add({ saveId: '档', id: 'r', request: original });
    await old.table('drafts').add(draft, '档');
    old.close();
    const upgraded = new FloorStore(oldName);
    try {
      const note = discussion({ floorId: '0' });
      expect(await upgraded.journal('档', ['0'])).toEqual([]);
      await upgraded.putJournal(note, root, null);
      expect((await upgraded.branch('档'))?.floor.data.runtime.request).toEqual(original);
      expect(await upgraded.readDraft('档')).toEqual(draft);
      expect(await upgraded.journal('档', ['0'])).toEqual([note]);
    } finally {
      upgraded.close();
      await Dexie.delete(oldName);
    }
  });

  it('仅附着或覆盖楼全部可见时返回，按创建时间排序，切分支与重开不会遗失', async () => {
    const note = discussion(),
      short = summary();
    const prior = await db.branch('档');
    await db.putJournal(short, second);
    await other.putJournal(note, second);
    expect(await db.branch('档')).toEqual(prior);
    expect(await db.journal('档', [])).toEqual([]);
    expect(await db.journal('档', ['乙'])).toEqual([]);
    expect(await db.journal('档', pair)).toEqual([note, short]);
    await db.commit('档', second, '甲', '丙', data('重写'));
    const side = discussion({ floorId: '丙', createdAt: 30, text: '另一条' });
    await db.putJournal(side, third, null);
    db.close();
    db = new FloorStore(name);
    expect(await db.journal('档', ['0', '甲', '丙'])).toEqual([note, side]);
    expect(await db.journal('档', pair)).toEqual([note, short]);
    await expect(db.removeJournal('档', short.id, third)).rejects.toThrow('本分支');
    await expect(db.putJournal({ ...short, text: '越权' }, third)).rejects.toThrow('本分支');
    await expect(db.putJournal({ ...side, covers: ['乙'] }, third)).rejects.toThrow('本分支');
    await expect(db.putJournal(discussion({ covers: ['丙'] }), third)).rejects.toThrow('本分支');
    await expect(db.removeJournal('档', note.id, second)).rejects.toThrow('存档已变化');
    expect(await other.journal('档', pair)).toEqual([note, short]);
  });

  it('并发完成与删除均以原记录校验，已删除的任务不能由旧响应复活', async () => {
    const pending = discussion({ status: 'pending', text: '' });
    const done = { ...pending, status: 'done' as const, text: '消息' };
    await db.putJournal(pending, second, null);
    await expect(other.putJournal(pending, second, null)).rejects.toThrow('已变化');
    const updates = await Promise.allSettled([
      db.putJournal(done, second, pending),
      other.putJournal({ ...done, text: '竞争' }, second, pending),
    ]);
    expect(updates.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const [current] = await db.journal('档', pair);
    await expect(db.removeJournal('档', pending.id, second, pending)).rejects.toThrow('已变化');
    await db.removeJournal('档', pending.id, second, current);
    await expect(other.putJournal(done, second, pending)).rejects.toThrow('已变化');
    expect(await db.journal('档', pair)).toEqual([]);
    await db.putJournal(pending, second, null);
    await other.checkout('档', second, '甲');
    await expect(db.putJournal(done, second, pending)).rejects.toThrow('存档已变化');
    expect(await db.journal('档', pair)).toEqual([pending]);
  });

  it('按档隔离同名记录，拒绝重绑来源及越过父链引用普通总结', async () => {
    const short = summary();
    await db.putJournal(short, second);
    await db.start('另', data('另一开局'));
    const isolated = discussion({ saveId: '另', floorId: '0', id: short.id });
    await db.putJournal(isolated, root);
    await expect(db.putJournal({ ...short, kind: 'discussion' }, second)).rejects.toThrow('来源');
    const large = discussion({
      kind: 'large',
      floorId: '乙',
      sourceIds: [short.id],
      covers: ['甲', '乙'],
      text: '大总结',
    });
    await expect(db.putJournal({ ...large, pluginId: 'else' }, second)).rejects.toThrow('总结来源');
    await expect(db.putJournal({ ...large, covers: ['乙'] }, second)).rejects.toThrow('总结来源');
    await db.putJournal(large, second, null);
    await db.removeJournal('档', short.id, second, short);
    expect(await db.journal('档', pair)).toEqual([large]);
    expect(await db.journal('另', ['0'])).toEqual([isolated]);
    expect((await parseFloorBackup(await exportFloorBackup(db, '档'))).journal).toHaveLength(1);
  });

  it('不接受额外脚本、模板、连接数据、嵌套凭据或损坏状态', async () => {
    for (const change of [
      { script: 'do()' },
      { text: '<script>do()</script>' },
      { input: 'Bearer private-token' },
      { metrics: { requests: [{ apiKey: 'hidden' }] } },
      { metrics: { messages: ['不持久化提示'] } },
      { metrics: { requests: [{ endpoint: { url: 'https://example.test' } }] } },
      { metrics: { usage: { prompt: '不持久化提示' } } },
      { metrics: { usage: { outputTokens: NaN } } },
      { id: '非数据标识' },
      { floorId: '缺失' },
      { text: '' },
      { covers: ['甲', '甲'] },
      { createdAt: -1 },
      { status: '异常' },
      { pluginId: '' },
    ])
      await expect(
        db.putJournal({ ...discussion(), ...change } as JournalEntry, second),
      ).rejects.toThrow();
    expect(await db.journal('档', pair)).toEqual([]);
  });

  it('包含日志时单档和整批备份重映射楼层引用，恢复进度不被重复导入覆盖', async () => {
    const legacy = await exportFloorBackup(db, '档');
    expect(JSON.parse(legacy).formatVersion).toBe(1);
    expect((await parseFloorBackup(legacy)).journal).toEqual([]);
    const short = summary();
    const large = discussion({
      kind: 'large',
      floorId: '乙',
      createdAt: 30,
      covers: ['甲', '乙'],
      sourceIds: [short.id],
      text: '大总结',
    });
    await db.putJournal(short, second);
    await db.putJournal(large, second);
    await db.commit('档', second, '甲', '丙', data('重写'));
    const side = discussion({ floorId: '丙', hidden: true, createdAt: 40 });
    await db.putJournal(side, third);
    const backup = await exportFloorBackup(db, '档');
    expect(JSON.parse(backup).formatVersion).toBe(2);
    const archive = await previewTurnArchive((await exportTurnArchive(db)).parts.join(''));
    expect(archive.errors).toEqual([]);
    expect((await archive.apply(other)).count).toBe(1);
    const id = await db.restore(backup);
    const branch = (await db.branch(id))!;
    const active = branch.history.map((row) => row.id);
    expect(await db.journal(id, active)).toEqual([
      { ...side, saveId: id, floorId: branch.head.headId },
    ]);
    const sibling = branch.floors.find((row) => row.data.text === '第二')!;
    const restored = await db.journal(id, [...active.slice(0, 2), sibling.id]);
    expect(restored).toEqual(
      [short, large].map((row) => ({
        ...row,
        saveId: id,
        floorId: sibling.id,
        covers: [active[1], sibling.id],
      })),
    );
    await db.removeJournal(id, side.id, branch.head);
    expect(await other.restore(backup)).toBe(id);
    expect(await other.journal(id, active)).toEqual([]);
    expect(await db.journal('档', ['0', '甲', '丙'])).toEqual([side]);
    const file = JSON.parse(backup);
    file.payload.journal[0].covers = ['丙'];
    await expect(db.restore(JSON.stringify(file))).rejects.toThrow('本分支');
  });

  it('备份和确认删除之间新增记录会阻止删除，成功时只清理所选档的记录', async () => {
    const plan = await db.prepareRemoval('档');
    const remove = await plan.verify(plan.backup);
    const short = summary();
    await other.putJournal(short, second);
    await expect(remove(db)).rejects.toThrow('讨论或总结与备份不一致');
    expect(await db.journal('档', pair)).toEqual([short]);
    const verified = await db.prepareRemoval('档');
    await (
      await verified.verify(verified.backup)
    )(db);
    expect(await db.journal('档', pair)).toEqual([]);
    expect(await other.read('档')).toBeUndefined();
    await db.start('档', data('新开局'));
    expect(await db.journal('档', pair)).toEqual([]);
  });
});
