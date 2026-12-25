/**
 * vars-update-translator 专项测试（Q-19）
 *
 * 这些断言此前只能在 `agent-orchestrator.test.ts` 里做，而且每一条都得先搭
 * 一整条 pipeline + mock client + mock StateManager —— 只为验「AI 给
 * `path=equipment` 应该产一条 `add_item`」这种纯映射。
 *
 * 现在直接喂 parsed 对象、断言 patch 数组。原来那批 pipeline 测试保留不动
 * （它们现在的价值是端到端冒烟），本文件补的是翻译规则本身。
 */
import { describe, it, expect } from 'vitest';
import {
  buildDispatcherPatches,
  buildQuestPatches,
  buildVarsUpdatePatches,
  buildVarsUpdatePatchesWithIssues,
} from '../../../src/core/variables/vars-update-translator';

describe('buildDispatcherPatches', () => {
  it('replace / insert → set_variable / insert_variable，路径加 variables. 前缀', () => {
    const { patches } = buildDispatcherPatches({
      replace: [{ path: '天气', value: '小雨' }],
      insert: [{ path: '事件', value: 'x', index: 2 }],
    });
    expect(patches).toEqual([
      {
        op: 'set_variable',
        target: 'variables.天气',
        value: '小雨',
        metadata: { source: 'request_dispatcher', operation: 'replace' },
      },
      {
        op: 'insert_variable',
        target: 'variables.事件',
        value: 'x',
        metadata: { source: 'request_dispatcher', operation: 'insert', index: 2 },
      },
    ]);
  });

  it('🔴 世界新闻路径被拦截成 add_news，不写变量（#16 双轨退役）', () => {
    const { patches } = buildDispatcherPatches({
      replace: [{ path: '世界新闻', value: { title: '战报', content: '北境有变' } }],
    });
    expect(patches).toHaveLength(1);
    expect(patches[0].op).toBe('add_news');
    // 关键：一条 set_variable 都不许产出 —— 真源是 profile.news
    expect(patches.some((p) => p.op === 'set_variable')).toBe(false);
  });

  it('世界新闻的子路径同样拦截', () => {
    const { patches } = buildDispatcherPatches({
      replace: [{ path: '世界新闻.0', value: '快讯' }],
    });
    expect(patches[0].op).toBe('add_news');
  });

  it('delta_time 不产 patch，单独带出来（它走 applyTimeAdvance）', () => {
    expect(buildDispatcherPatches({ delta_time: 30 })).toEqual({ patches: [], deltaTime: 30 });
    // 0 与负数不推进
    expect(buildDispatcherPatches({ delta_time: 0 }).deltaTime).toBeUndefined();
    expect(buildDispatcherPatches({ delta_time: -5 }).deltaTime).toBeUndefined();
    expect(buildDispatcherPatches({ delta_time: 'x' }).deltaTime).toBeUndefined();
  });

  it('空对象 → 空补丁，不抛', () => {
    expect(buildDispatcherPatches({})).toEqual({ patches: [], deltaTime: undefined });
  });

  // ── 地块事实 op（地图 v1.2 / ADR-33 §2）──
  describe('tile_ops', () => {
    it('六个 op 逐条翻成 StatePatch：target 恒为 map，寻址在 value.tile', () => {
      const { patches } = buildDispatcherPatches({
        tile_ops: [
          { op: 'tile_status_add', tile: ' 银帆城 ', title: '洪水', durationDays: 30 },
          { op: 'tile_status_remove', tile: '银帆城', title: '洪水' },
          { op: 'tile_building_add', tile: '银帆城', name: '磨坊' },
          { op: 'tile_building_update', tile: '银帆城', name: '磨坊', playerOwned: true },
          { op: 'tile_dev_progress_add', tile: '银帆城', amount: 20 },
          { op: 'tile_history_note', tile: '银帆城', text: '此处立过誓' },
        ],
      });

      expect(patches.map((p) => p.op)).toEqual([
        'tile_status_add',
        'tile_status_remove',
        'tile_building_add',
        'tile_building_update',
        'tile_dev_progress_add',
        'tile_history_note',
      ]);
      expect(patches.every((p) => p.target === 'map')).toBe(true);
      // 地块名修边；`op` 不重复进 value
      expect(patches[0]).toEqual({
        op: 'tile_status_add',
        target: 'map',
        value: { tile: '银帆城', title: '洪水', durationDays: 30 },
        metadata: { source: 'request_dispatcher' },
      });
    });

    it('🔴 白名单外的 op 一律丢弃（这个分节的授权面只有六条）', () => {
      const { patches } = buildDispatcherPatches({
        tile_ops: [
          { op: 'remove_character', tile: '银帆城', name: '主角' },
          { op: 'tile_history_note', tile: '银帆城', text: '真的记一条' },
        ],
      });
      expect(patches).toHaveLength(1);
      expect(patches[0]?.op).toBe('tile_history_note');
    });

    it('坏条目只丢自己，不连坐同一轮里其他条目', () => {
      const { patches } = buildDispatcherPatches({
        tile_ops: [
          null,
          'not an object',
          { op: 'tile_status_add', title: '缺地块名' },
          { op: 'tile_status_add', tile: '银帆城' }, // 缺 title
          { op: 'tile_building_add', tile: '银帆城' }, // 缺 name
          { op: 'tile_dev_progress_add', tile: '银帆城', amount: 'x' }, // amount 不是数字
          { op: 'tile_dev_progress_add', tile: '银帆城', amount: 0 }, // 0 = 什么都没发生
          { op: 'tile_history_note', tile: '银帆城', text: '   ' }, // 空白文本
          { op: 'tile_history_note', tile: '银帆城', text: '幸存的一条' },
        ],
      });
      expect(patches).toHaveLength(1);
      expect(patches[0]?.value).toEqual({ tile: '银帆城', text: '幸存的一条' });
    });

    it('整份认不出（缺席 / 不是数组）→ 当没写', () => {
      expect(buildDispatcherPatches({}).patches).toEqual([]);
      expect(buildDispatcherPatches({ tile_ops: null }).patches).toEqual([]);
      expect(buildDispatcherPatches({ tile_ops: { op: 'tile_history_note' } }).patches).toEqual([]);
      expect(buildDispatcherPatches({ tile_ops: '洪水' }).patches).toEqual([]);
    });

    it('与变量补丁共存：两个分节各自翻译，互不干扰', () => {
      const { patches, deltaTime } = buildDispatcherPatches({
        delta_time: 60,
        replace: [{ path: '天气', value: '小雨' }],
        tile_ops: [{ op: 'tile_history_note', tile: '银帆城', text: '雨夜' }],
      });
      expect(deltaTime).toBe(60);
      expect(patches.map((p) => p.op)).toEqual(['set_variable', 'tile_history_note']);
    });
  });
});

describe('buildVarsUpdatePatches', () => {
  it('characters.replace 的 hp/mp/sp 路径 → set_* op', () => {
    const patches = buildVarsUpdatePatches({
      characters: {
        replace: [
          { name: '理查德', path: 'hp', value: 88 },
          { name: '理查德', path: 'mp', value: 12 },
        ],
      },
    });
    expect(patches.map((p) => p.op)).toEqual(['set_hp', 'set_mp']);
    expect(patches[0].target).toBe('characters.理查德');
  });

  it('🔴 缺 name 的条目跳过（铁律1：逻辑键=名字）', () => {
    const patches = buildVarsUpdatePatches({
      characters: { replace: [{ path: 'hp', value: 88 }] },
    });
    expect(patches).toEqual([]);
  });

  it('affections.set / delta → set_affection / delta_affection', () => {
    const patches = buildVarsUpdatePatches({
      affections: { set: [{ name: '莉娜', value: 40 }], delta: [{ name: '莉娜', amount: -5 }] },
    });
    expect(patches.map((p) => p.op)).toEqual(['set_affection', 'delta_affection']);
    expect(patches[1]).toMatchObject({ target: 'affections.莉娜', amount: -5 });
  });

  it('affections 缺 name 同样跳过', () => {
    expect(buildVarsUpdatePatches({ affections: { set: [{ value: 40 }] } })).toEqual([]);
  });

  it('fp.delta → delta_variable profile.fp（正向获得 / 负向消耗）', () => {
    const gained = buildVarsUpdatePatches({ fp: { delta: 100 } });
    expect(gained.map((p) => p.op)).toEqual(['delta_variable']);
    expect(gained[0]).toMatchObject({ target: 'profile.fp', amount: 100 });

    const spent = buildVarsUpdatePatches({ fp: { delta: -250 } });
    expect(spent[0]).toMatchObject({ target: 'profile.fp', amount: -250 });
  });

  it('fp.delta 为 0 / 缺失 / 非数值 → 不产 patch', () => {
    expect(buildVarsUpdatePatches({ fp: { delta: 0 } })).toEqual([]);
    expect(buildVarsUpdatePatches({ fp: {} })).toEqual([]);
    expect(buildVarsUpdatePatches({ fp: { delta: '很多' } })).toEqual([]);
    expect(buildVarsUpdatePatches({ fp: { delta: Infinity } })).toEqual([]);
  });

  it('空对象 → 空数组，不抛', () => {
    expect(buildVarsUpdatePatches({})).toEqual([]);
  });
});

describe('buildQuestPatches', () => {
  it('upsert → update_quest；缺 name 跳过', () => {
    const patches = buildQuestPatches({
      upsert: [{ name: '寻剑', status: '进行中' }, { status: '进行中' }],
    });
    expect(patches).toHaveLength(1);
    expect(patches[0]).toMatchObject({
      op: 'update_quest',
      target: 'quests.寻剑',
      value: { name: '寻剑', status: '进行中' },
    });
  });

  it('remove → remove_quest，value 形态统一为 {name} 对象（#40）', () => {
    const patches = buildQuestPatches({ remove: [{ name: '寻剑' }] });
    expect(patches[0]).toMatchObject({ op: 'remove_quest', value: { name: '寻剑' } });
  });

  it('空对象 → 空数组', () => {
    expect(buildQuestPatches({})).toEqual([]);
  });

  it('透传 deliveryId 与 order 到 metadata，且不污染任务正文属性', () => {
    const patches = buildQuestPatches({
      upsert: [{ name: '采药委托', status: '已完成', deliveryId: 'deliv-1', order: 4 }],
    });
    expect(patches).toHaveLength(1);
    expect(patches[0].value).toEqual({ name: '采药委托', status: '已完成' });
    expect(patches[0].metadata).toMatchObject({ deliveryId: 'deliv-1', order: 4 });
  });
});

describe('CTX-01: 已有物品正整数增量映射与防双入库校验', () => {
  it('characters.add.inventory 唯一映射为 add_item 并保留 deliveryId/order', () => {
    const { patches, issues } = buildVarsUpdatePatchesWithIssues({
      characters: {
        add: [
          {
            name: '林远',
            path: 'inventory',
            value: { name: '银叶草', quantity: 4 },
            deliveryId: 'deliv-1',
            order: 1,
          },
        ],
      },
    });
    expect(issues).toEqual([]);
    expect(patches).toHaveLength(1);
    expect(patches[0]).toMatchObject({
      op: 'add_item',
      target: 'characters.林远',
      value: { name: '银叶草', quantity: 4 },
      metadata: {
        source: 'vars_update',
        path: 'inventory',
        add: true,
        deliveryId: 'deliv-1',
        order: 1,
      },
    });
  });

  it('characters.add.inventory 非法数量（0 / 负数 / 小数 / 非数字）拒绝且记入 issues', () => {
    const { patches, issues } = buildVarsUpdatePatchesWithIssues({
      characters: {
        add: [
          { name: '林远', path: 'inventory', value: { name: '银叶草', quantity: 0 } },
          { name: '林远', path: 'inventory', value: { name: '银叶草', quantity: -3 } },
          { name: '林远', path: 'inventory', value: { name: '银叶草', quantity: 1.5 } },
          { name: '林远', path: 'inventory', value: { name: '银叶草', quantity: '四' } },
        ],
      },
    });
    expect(patches).toEqual([]);
    expect(issues).toHaveLength(4);
    expect(issues.every((i) => i.code === 'invalid_quantity')).toBe(true);
  });

  it('禁止 items.add（记入 forbidden_items_add，绝不产 add_item）', () => {
    const { patches, issues } = buildVarsUpdatePatchesWithIssues({
      items: {
        add: [{ owner: '林远', target: '银叶草', quantity: 4, deliveryId: 'deliv-1' }],
      },
    });
    expect(patches).toEqual([]);
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({
      code: 'forbidden_items_add',
      deliveryId: 'deliv-1',
      itemName: '银叶草',
    });
  });

  it('items.modify 剥离 quantity 并记告警，且绝不从 description 推测增量', () => {
    const { patches, issues } = buildVarsUpdatePatchesWithIssues({
      items: {
        modify: [
          {
            owner: '林远',
            target: '银叶草',
            changes: { description: '前后共采集 12 株，粗布包裹完好', quantity: 12 },
          },
        ],
      },
    });
    expect(patches).toHaveLength(1);
    expect(patches[0]).toMatchObject({
      op: 'update_item',
      target: 'characters.林远',
      value: {
        name: '银叶草',
        changes: { description: '前后共采集 12 株，粗布包裹完好' },
      },
    });
    expect(patches.some((p) => p.op === 'add_item')).toBe(false);
    expect(issues).toHaveLength(1);
    expect(issues[0].code).toBe('forbidden_modify_quantity');
  });

  it('buildDispatcherPatches 透传 deliveryId，供 Stage 2 暂存交付相关变量补丁', () => {
    const { patches } = buildDispatcherPatches({
      replace: [
        { path: '天气', value: '小雨' },
        { path: '交付标记', value: 'done', deliveryId: 'deliv-1' },
      ],
    });
    expect(patches[0].metadata?.deliveryId).toBeUndefined();
    expect(patches[1].metadata?.deliveryId).toBe('deliv-1');
  });
});

describe('P2-30: 畸形分节与畸形条目守卫（单节/单条跳过，不抛 TypeError 连坐整批）', () => {
  it('buildDispatcherPatches 遇非数组分节或非对象/缺 path 条目跳过，同批合法条目照常产出', () => {
    const { patches } = buildDispatcherPatches({
      replace: 'not-array' as any,
      insert: [null, 123, { value: '缺path' }, { path: '事件', value: '有效' }],
    });
    expect(patches).toEqual([
      {
        op: 'insert_variable',
        target: 'variables.事件',
        value: '有效',
        metadata: { source: 'request_dispatcher', operation: 'insert', index: undefined },
      },
    ]);
  });

  it('buildVarsUpdatePatchesWithIssues 遇非数组/非对象/缺必填字段条目不抛错且不产 characters.undefined', () => {
    const { patches, issues } = buildVarsUpdatePatchesWithIssues({
      characters: {
        replace: [null, 'bad', { name: '林远' }, { name: '林远', path: 'hp', value: 66 }],
        delta: 'not-array' as any,
        add: [null, { name: '林远', path: 'inventory', value: 'not-obj' }],
        remove: [null, { name: '林远', path: 'skills' }],
      },
      items: {
        add: [null, { target: '银叶草' }],
        consume: [null, { target: '药水' }, { owner: '林远' }, { owner: '林远', target: '药水' }],
        equip: [
          { target: '长剑', slot: '武器' },
          { owner: '林远', target: '长剑', slot: '武器' },
        ],
        unequip: 'bad' as any,
        transfer: [
          { from: '林远', target: '药水' },
          { from: '林远', to: '艾拉', target: '药水' },
        ],
        modify: [
          { target: '长剑', changes: { description: '缺owner' } },
          { owner: '林远', target: '长剑', changes: 'not-object' as any },
        ],
      },
      affections: {
        set: 'bad' as any,
        delta: [null, { amount: 5 }, { name: '艾拉', amount: 5 }],
      },
    });

    expect(patches.some((p) => p.target.includes('undefined'))).toBe(false);
    expect(patches.map((p) => [p.op, p.target])).toEqual([
      ['set_hp', 'characters.林远'],
      ['add_item', 'characters.林远'],
      ['remove_item', 'characters.林远'],
      ['equip_item', 'characters.林远'],
      ['transfer_item', 'characters.林远'],
      ['update_item', 'characters.林远'],
      ['delta_affection', 'affections.艾拉'],
    ]);
    expect(issues.map((i) => i.code)).toEqual(['forbidden_items_add']);
  });

  it('buildQuestPatches 遇非对象/非数组/缺 name 条目安全跳过', () => {
    expect(buildQuestPatches('bad' as any)).toEqual([]);
    const patches = buildQuestPatches({
      upsert: [null, 'x', { status: '进行中' }, { name: '有效任务', status: '进行中' }],
      remove: [null, {}, { name: '旧任务' }],
    });
    expect(patches.map((p) => [p.op, p.target])).toEqual([
      ['update_quest', 'quests.有效任务'],
      ['remove_quest', 'quests.旧任务'],
    ]);
  });
});
