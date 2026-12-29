import { installRuntimePack } from '@engine/content/pack-runtime';
import type { ContentPack } from '@engine/types/types-content';
import Dexie from 'dexie';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as queue from '../../../src/core/state/state-write-queue';
import {
  exportFloorBackup,
  importFloorBackup,
  MAX_FLOOR_DEPTH,
} from '../../../src/core/turn/floor-backup';
import { FloorStore, type FloorData } from '../../../src/core/turn/floor-store';

function data(text: string): FloorData {
  return {
    text,
    input: '前行',
    contentId: '样本',
    raw: text + '<更新/>',
    stat: { 主角: { 背包: { 戒指: text === '接受' ? 0 : 1 } } },
    runtime: {
      request: { messages: [{ role: 'user', content: '前行' }], sampling: { temperature: 0.1 } },
      date: { 事件: text },
      prompts: ['本楼一次性提示'],
    },
    operations: [],
  };
}

describe('楼层树独立备份', () => {
  let source: FloorStore;
  let target: FloorStore;
  let name: string;
  let json: string;
  const active = { headId: '乙', revision: 3 };

  beforeEach(async () => {
    name = 'floor-backup-' + crypto.randomUUID();
    source = new FloorStore(name);
    target = new FloorStore(name + '-target');
    await source.start('原档', data('开场'));
    await source.commit('原档', { headId: '0', revision: 0 }, '0', '甲', data('准备'));
    await source.commit('原档', { headId: '甲', revision: 1 }, '甲', '丙', data('拒绝'));
    await source.commit('原档', { headId: '丙', revision: 2 }, '甲', '乙', data('接受'));
    await source.saveDraft('原档', {
      id: '丁',
      parent: '乙',
      expected: active,
      stage: 'cancel',
      input: '未提交',
      raw: '未完成',
    });
    await target.start('原档', data('隔离档'));
    json = await exportFloorBackup(source, '原档');
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    target.close();
    source.close();
    await Dexie.delete(name);
    await Dexie.delete(name + '-target');
  });

  it('开着授权包乙时，个人包甲的提示、预设、地图和本地变量在存储、导出、恢复与核验后保持完整', async () => {
    const personal = data('甲开场');
    personal.contentId = '甲';
    personal.runtime = {
      ...personal.runtime,
      template: { macros: { 玩家: '偏好' }, locals: { 线索: '我的线索' } },
      prompts: [{ id: '个人事件', content: '玩家提示' }],
      presetSnapshot: {
        patch: {
          id: '我导入的预设',
          entries: [{ id: '自建', change: { content: '玩家改写' } }],
          values: {},
        },
      },
    };
    const marker = { id: 'old-personal', name: '自建营地', position: { nx: 0.2, ny: 0.3 } };
    installRuntimePack({ packId: '乙', worldBooks: [] } as unknown as ContentPack, true);
    try {
      await source.start('个人档', personal);
      const original = (await source.read('个人档'))!;
      expect(original.floor.data.runtime).toEqual(personal.runtime);
      await source.annotate('个人档', original.head, (notes) => {
        notes.mapMarkers = [marker];
      });
      const plan = await source.prepareRemoval('个人档');
      const restored = await target.restore(plan.backup);
      const read = await target.read(restored);
      expect(read?.floor.data.runtime).toEqual(personal.runtime);
      expect(read?.notes?.mapMarkers).toEqual([marker]);
      const commit = await plan.verify(plan.backup);
      await commit(source);
      expect(await source.read('个人档')).toBeUndefined();
    } finally {
      installRuntimePack(undefined, false);
    }
  });

  it('旧授权档仅叙事楼标记受保护时，导出也清理开场和本地楼，不随当前包变化', async () => {
    const old = data('旧楼');
    old.runtime.request = { messages: [{ role: 'user', content: '前行不该发送' }] };
    old.runtime.template = {
      macros: { 提示: '旧宏' },
      locals: { 密文: '旧资料', char_info: { name: '玩家' } },
    };
    old.runtime.prompts = [{ id: '上轮', content: '旧提示' }];
    await source.start('旧档', old);
    const protectedStory = data('叙事');
    protectedStory.runtime = { presetSnapshot: { protected: true } };
    await source.commit('旧档', { headId: '0', revision: 0 }, '0', '故事', protectedStory);
    await source.commit('旧档', { headId: '故事', revision: 1 }, '故事', '本地', {
      ...old,
      runtime: { ...old.runtime, kind: 'local' },
    });
    const plan = await source.prepareRemoval('旧档');
    for (const word of ['旧宏', '旧资料', '旧提示', '前行不该发送'])
      expect(plan.backup).not.toContain(word);
    const restored = await target.restore(plan.backup);
    const read = (await target.read(restored))!;
    for (const floor of read.floors.filter((f) => f.data.text === '旧楼')) {
      expect(floor.data.runtime).toMatchObject({
        protectedContent: true,
        template: { macros: {}, locals: { char_info: { name: '玩家' } } },
        request: { messages: [] },
        prompts: [{ id: '上轮' }],
      });
    }
    const commit = await plan.verify(plan.backup);
    await commit(source);
    expect(await source.read('旧档')).toBeUndefined();
  });

  it('受保护档用脱敏的文件核验，用原始快照检查并发编辑', async () => {
    const saved = data('开场');
    saved.runtime = { presetSnapshot: { protected: true } };
    await source.start('保护档', saved);
    const annotate = async (name: string) => {
      const { head } = (await source.read('保护档'))!;
      await source.annotate('保护档', head, (notes) => {
        notes.mapMarkers = [{ id: 'official_capital', name, position: { nx: 0.2, ny: 0.3 } }];
      });
    };
    await annotate('原始官方标记');
    const stale = await source.prepareRemoval('保护档');
    expect(stale.backup).not.toContain('原始官方标记');
    const staleCommit = await stale.verify(stale.backup);
    await annotate('已修改的官方标记');
    await expect(staleCommit(source)).rejects.toThrow();
    const current = await source.prepareRemoval('保护档');
    const commit = await current.verify(current.backup);
    await commit(source);
    expect(await source.read('保护档')).toBeUndefined();
  });

  it('映射整棵树到隔离档，刷新后完整恢复消息、请求和父链，重复导入不重置新进度', async () => {
    expect(json).not.toContain('未完成');
    const id = await importFloorBackup(target, json);
    expect(id).not.toBe('原档');
    target.close();
    target = new FloorStore(name + '-target');
    const restored = (await target.read(id))!;
    expect(restored.floor.data).toEqual(data('接受'));
    expect(restored.head.headId).toBe(restored.floor.id);
    expect(restored.head.revision).toBe(active.revision);
    expect(restored.floors.map((row) => row.data.text)).toEqual(['开场', '准备', '拒绝', '接受']);
    expect(
      restored.floors.every((row) => row.saveId === id && !['甲', '乙', '丙'].includes(row.id)),
    ).toBe(true);
    expect((await target.branch(id))?.history.map((row) => row.data.text)).toEqual([
      '开场',
      '准备',
      '接受',
    ]);
    const sibling = restored.floors.find((row) => row.data.text === '拒绝')!;
    expect(sibling.parentId).toBe(restored.floor.parentId);
    await target.checkout(id, restored.head, sibling.id);
    const switched = (await target.branch(id))!;
    expect(switched.floor.data).toEqual(data('拒绝'));
    await target.checkout(id, switched.head, '0');
    const root = (await target.branch(id))!;
    expect(root.floor.data).toEqual(data('开场'));
    await target.commit(id, root.head, '0', '新', data('继续'));
    expect(await importFloorBackup(target, json)).toBe(id);
    expect((await target.read(id))?.floor.data.text).toBe('继续');
    expect(await target.readDraft(id)).toBeUndefined();
    expect((await target.read('原档'))?.floor.data.text).toBe('隔离档');
    expect((await source.read('原档'))?.head).toEqual(active);
    expect(await target.list()).toHaveLength(2);
  });

  it('草稿候选、提交和备份使用相同深度上限，回退后仍能恢复深层分支并核验删除', async () => {
    function nested(depth: number) {
      let value: unknown = '末端';
      for (let i = 0; i < depth; i++) value = { next: value };
      return value;
    }
    await source.discardDraft('原档', '丁');
    const deep = data('深层');
    deep.stat.info = nested(MAX_FLOOR_DEPTH - 2);
    const draft = {
      id: '深',
      parent: '乙',
      expected: active,
      stage: 'save',
      input: deep.input,
      raw: deep.raw,
      data: deep,
    };
    await source.saveDraft('原档', draft);
    expect((await source.readDraft('原档'))?.data).toEqual(deep);
    await source.commit('原档', active, '乙', '深', deep);
    await source.checkout('原档', { headId: '深', revision: 4 }, '乙');
    const head = { headId: '乙', revision: 5 };
    const notes = await source.annotate('原档', head, (value) => {
      value.info = nested(MAX_FLOOR_DEPTH - 1);
    });
    const plan = await source.prepareRemoval('原档');
    const restored = await target.read(await target.restore(plan.backup));
    expect(restored?.floor.data.text).toBe('接受');
    expect(restored?.floors.find((floor) => floor.data.text === '深层')?.data).toEqual(deep);
    expect(restored?.notes).toEqual(notes);
    const tooDeep = nested(MAX_FLOOR_DEPTH - 1);
    const invalid = { ...deep, stat: { info: tooDeep } };
    await expect(
      source.saveDraft('原档', { ...draft, id: '过深', expected: head, data: invalid }),
    ).rejects.toThrow('嵌套过深');
    await expect(source.commit('原档', head, '乙', '过深', invalid)).rejects.toThrow('嵌套过深');
    const file = JSON.parse(plan.backup);
    file.payload.floors[0].data.stat.info = tooDeep;
    await expect(target.restore(JSON.stringify(file))).rejects.toThrow('嵌套过深');
    const badHeader = JSON.parse(plan.backup);
    badHeader.payload.floors[0].extra = nested(MAX_FLOOR_DEPTH - 2);
    await expect(target.restore(JSON.stringify(badHeader))).rejects.toThrow('嵌套过深');
    const badNotes = JSON.parse(plan.backup);
    badNotes.payload.notes.info = nested(MAX_FLOOR_DEPTH);
    await expect(target.restore(JSON.stringify(badNotes))).rejects.toThrow('嵌套过深');
    const remove = await plan.verify(plan.backup);
    await remove(source);
    expect(await source.read('原档')).toBeUndefined();
  });

  it.each(['agent', 'direct_cached', null])('旧直出档不能通过其他分支改为 %s', async (mode) => {
    const file = JSON.parse(json);
    file.payload.floors[2].data.runtime.generationMode = mode;
    await expect(importFloorBackup(target, JSON.stringify(file))).rejects.toThrow('生成模式');
    expect(await target.list()).toHaveLength(1);
  });

  it('两个连接同时导入相同文件只生成一份新档', async () => {
    const other = new FloorStore(name + '-target');
    vi.spyOn(queue, 'withSaveWriteLock').mockImplementation(async (_saveId, run) => run());
    try {
      const [a, b] = await Promise.all([
        importFloorBackup(target, json),
        importFloorBackup(other, json),
      ]);
      expect(a).toBe(b);
      expect((await other.read(a))?.floors).toHaveLength(4);
      expect(await target.list()).toHaveLength(2);
    } finally {
      other.close();
    }
  });

  it('恢复写入中断没有残留数据，重新导入成功且不会覆盖同名现有档', async () => {
    const original = IDBObjectStore.prototype.add;
    vi.spyOn(IDBObjectStore.prototype, 'add').mockImplementation(function (
      this: IDBObjectStore,
      value,
      key,
    ) {
      if (this.name === 'heads') throw new DOMException('配额不足', 'QuotaExceededError');
      return original.call(this, value, key);
    });
    await expect(importFloorBackup(target, json)).rejects.toThrow('配额不足');
    expect(await target.list()).toHaveLength(1);
    vi.restoreAllMocks();
    const id = await importFloorBackup(target, json);
    expect((await target.read(id))?.floors).toHaveLength(4);
    await source.start(id, data('另一档'));
    await expect(importFloorBackup(source, json)).rejects.toThrow('不能覆盖');
    expect((await source.read(id))?.floor.data.text).toBe('另一档');
  });

  it('拒绝旧档、未来版本、损坏指针、跨档父楼、循环和快照篡改，任何分支都要检查', async () => {
    await expect(importFloorBackup(target, '{')).rejects.toThrow('JSON');
    await expect(importFloorBackup(target, '{"saveSlots":[]}')).rejects.toThrow('格式');
    const file = JSON.parse(json);
    const { floors, head } = file.payload;
    const invalid = [
      { ...file, formatVersion: 99 },
      ...[
        { head: { ...head, headId: '不存在' } },
        { head: { ...head, revision: -1 } },
        { floors: floors.slice(1) },
        { floors: [...floors, floors[0]], head: { ...head, revision: 4 } },
        ...[
          { parentId: '无' },
          { parentId: '丙' },
          { saveId: '隔壁' },
          { data: {} },
          { data: { ...data('拒绝'), contentId: '另一版本' } },
        ].map((change) => ({
          floors: floors.map((row: { id: string }) =>
            row.id === '丙' ? { ...row, ...change } : row,
          ),
        })),
      ].map((change) => ({ ...file, payload: { ...file.payload, ...change } })),
    ];
    for (const value of invalid) {
      await expect(importFloorBackup(target, JSON.stringify(value))).rejects.toThrow(
        /格式|损坏|缺少|循环|不一致/,
      );
    }
    await expect(importFloorBackup(target, json.replace('接受', '改变'))).rejects.toThrow(
      '校验失败',
    );
    expect(await target.list()).toHaveLength(1);
  });

  it('拒收嵌套凭据、认证头、带凭据的网址和原型字段，不把秘密带入新档或失败草稿', async () => {
    for (const item of [
      { apiKey: '测试' },
      { headers: { Authorization: '测试' } },
      { cookie: '测试' },
      { endpoint: 'https://user:pass@example.test' },
      { url: 'https://example.test/?api_key=secret' },
      { message: 'Bearer some-token' },
      JSON.parse('{"__proto__":{"polluted":true}}'),
    ]) {
      const file = JSON.parse(json);
      const snapshot = file.payload.floors[0].data;
      snapshot.runtime.request = item;
      await expect(importFloorBackup(target, JSON.stringify(file))).rejects.toThrow(/凭据|非法/);
      await expect(source.commit('原档', active, '乙', '新', snapshot)).rejects.toThrow(
        /凭据|非法/,
      );
      const draft = {
        id: '丁',
        expected: active,
        parent: '乙',
        input: '',
        raw: '',
        stage: '失败',
      };
      await expect(source.saveDraft('原档', { ...draft, runtime: item })).rejects.toThrow(
        /凭据|非法/,
      );
      await expect(source.saveDraft('原档', { ...draft, data: snapshot })).rejects.toThrow(
        /凭据|非法/,
      );
    }
    expect(await target.list()).toHaveLength(1);
    expect((await source.read('原档'))?.head).toEqual(active);
  });

  it('受保护楼层备份应剔除官方预设地图标记，仅保留玩家自建 marker-* 标记', async () => {
    const protectedData = {
      ...data('受保护楼'),
      runtime: {
        presetSnapshot: { protected: true, scope: 'official-pack', patch: {} },
      },
    };
    await source.start('受保护档', protectedData);
    const protectedHead = (await source.read('受保护档'))!.head;
    await source.annotate('受保护档', protectedHead, (notes) => {
      notes.mapMarkers = [
        { id: 'official_capital', name: '官方预设主城', position: { nx: 0.2, ny: 0.3 } },
        { id: 'marker-1700000000000-abcdef', name: '玩家营地', position: { nx: 0.5, ny: 0.6 } },
      ];
    });

    const exported = await exportFloorBackup(source, '受保护档');
    const parsed = JSON.parse(exported);
    expect(parsed.payload.notes.mapMarkers).toEqual([
      { id: 'marker-1700000000000-abcdef', name: '玩家营地', position: { nx: 0.5, ny: 0.6 } },
    ]);
  });
});
