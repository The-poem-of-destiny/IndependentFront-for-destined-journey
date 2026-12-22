import Dexie from 'dexie';
import { describe, expect, it } from 'vitest';
import { FloorStore, type FloorData } from '@engine/turn/floor-store';
import { floorNotices } from '@engine/turn/floor-notices';
import { changesBetween } from '@engine/turn/changes';

function data(): FloorData {
  return {
    stat: {},
    runtime: {},
    text: '序章',
    input: '',
    raw: '',
    operations: [],
    contentId: 'demo',
  };
}

describe('按楼记录的系统消息', () => {
  it('同一笔穿戴归并物品变动，不把移动、隐藏物品和角色私密信息误报为获得', () => {
    const old = {
      主角: { 背包: { 银戒: { 数量: 1 }, 私藏: { 数量: 1, _隐藏: true } }, 装备: {}, 金钱: 0 },
      任务列表: {},
      关系列表: {},
    };
    const stat = {
      主角: {
        背包: { '钥匙/3~4': { 数量: 1, 描述: '物品完整文本' } },
        装备: { 银戒: { 位置: '手指' } },
        金钱: 5,
      },
      任务列表: { 寻人: { 状态: '进行中', 目标: '找到来客' } },
      关系列表: { 来客: { 种族: '人类', 心里话: '秘密' }, 隐士: { _隐藏: true } },
    };
    const changes = changesBetween(old, stat);
    const notices = floorNotices({ ...data(), stat, runtime: { changes, automation: changes } });
    expect(notices.map((n) => n.type).sort()).toEqual([
      'char_gen',
      'character_update',
      'item_gen',
      'item_update',
      'quest_update',
    ]);
    expect(notices.find((n) => n.type === 'item_update')).toMatchObject({
      name: '银戒',
      details: ['主角 · 背包 · 移除', '主角 · 装备 · 位置 手指'],
    });
    expect(notices.find((n) => n.type === 'item_gen')?.name).toBe('钥匙/3~4');
    expect(JSON.stringify(notices)).not.toMatch(/隐士|私藏|秘密|物品完整文本/);
    expect(notices.find((n) => n.type === 'character_update')?.details).toEqual(['金钱 0 → 5']);
  });
  it('本地攻击只在记录结果的当楼展示，回看和重进不重复，下一楼仍保留选项', async () => {
    const db = 'notice-' + crypto.randomUUID();
    const store = new FloorStore(db);
    const reader = new FloorStore(db);
    try {
      const opening = data();
      await store.start('档', opening);
      const last = { text: '攻击，生命值 10 → 8', attack: true };
      const changes = [{ path: '/关系列表/守卫/生命值/当前', before: 10, after: 8 }];
      const local = {
        ...data(),
        text: last.text,
        stat: { 关系列表: { 守卫: { 生命值: { 当前: 8 } } } },
        runtime: { kind: 'local', createdAt: 500, localActions: [last], changes },
      };
      await store.commit('档', { headId: '0', revision: 0 }, '0', '一', local);
      await store.commit('档', { headId: '一', revision: 1 }, '一', '二', {
        ...local,
        text: '编辑人设',
        runtime: { ...local.runtime, changes: [] },
        operations: [],
      });
      await store.commit('档', { headId: '二', revision: 2 }, '二', '三', {
        ...data(),
        text: '继续',
        runtime: {
          kind: 'story',
          createdAt: 600,
          choices: ['回城'],
          changes: [{ path: '/任务列表/巡视/进展', before: '出发', after: '已抵达' }],
        },
      });
      const view = await reader.branch('档');
      expect(view?.history.flatMap((m) => m.presentation?.notices ?? [])).toEqual([
        { type: 'combat', name: '攻击结算', details: ['守卫 · 生命值 · 当前 10 → 8'] },
        { type: 'quest_update', name: '巡视', details: ['进展 出发 → 已抵达'] },
      ]);
      expect(view?.history[3].presentation).toMatchObject({
        createdAt: 600,
        changeCount: 1,
        choices: ['回城'],
      });
      expect((await store.branch('档'))?.history).toEqual(view?.history);
      expect(
        (await store.branch('档', '一'))?.history.flatMap((m) => m.presentation?.notices ?? []),
      ).toHaveLength(1);
    } finally {
      reader.close();
      store.close();
      await Dexie.delete(db);
    }
  });
});
