import Dexie from 'dexie';
import { describe, expect, it, vi } from 'vitest';
import {
  applyLocalAction,
  localActionSummary,
  type LocalAction,
} from '../../../../src/core/turn/actions';
import { atlas } from '../../../../src/core/turn/actions/world';
import { FloorStore, type FloorData } from '../../../../src/core/turn/floor-store';
import { replay, type ReplayRules } from '../../../../src/core/turn/replay';

// 单独保留旧战斗结算器的回归覆盖，正式入口的禁用行为见 combat-disabled.test.ts。
vi.mock('@engine/turn/actions/combat', async (load) => ({
  ...(await load<typeof import('@engine/turn/actions/combat')>()),
  LOCAL_COMBAT_ENABLED: true,
}));

const geo = {
  places: [
    { id: 'a', name: '甲城' },
    { id: 'b', name: '乙城', parent: 'root' },
    { id: 'root', name: '大陆' },
  ],
  edges: [
    {
      from: 'a',
      to: 'b',
      segments: [
        { days: 1, transport: '步行' },
        { days: 2, transport: '马车' },
      ],
    },
  ],
};
const rules: ReplayRules = {
  initial: {},
  geo,
  opening: '',
  contentId: '测试',
  plan: { version: '1' },
  normalize: structuredClone,
  apply(stat, _previous, runtime, _seed, local) {
    expect(local).toBe(true);
    return { stat, runtime, warnings: [] };
  },
};
function sample() {
  const unit = {
    生命层级: '第一层级/普通',
    属性: { 力量: 5, 敏捷: 5, 体质: 5, 智力: 5, 精神: 5 },
    生命值: { 当前: 350, 上限: { _基础: 400, 额外: 0 } },
  };
  return {
    stat: {
      世界: { 时间: '测试纪元488年-2月-28日-星期一-09:00', 地点: '大陆-甲城（旧名）-城门' },
      主角: {
        ...unit,
        装备: {},
        金钱: 5,
        体力值: { 当前: 20 },
        技能: {
          试斩: {
            类型: '主动',
            消耗: '攻击: 10 SP',
            标签: ['力量', '单体', '伤害', '威力: 70'],
            效果: { 斩击: '造成物理伤害' },
          },
        },
        背包: {
          '甲/乙~': {
            数量: 2,
            类型: '戒指',
            效果: { 护佑: '生命值上限+30' },
            标签: ['标记'],
            描述: '描述',
            _隐藏: false,
          },
          恢复剂: { 数量: 1, 类型: '消耗品', 效果: { 恢复: '恢复100点生命值' } },
          秘密: { 数量: 1, 类型: '装备', _隐藏: true },
        },
        资产: {
          店铺: { 结算: '固定月租金: 10Z 银币|上次结算日: 0488-01-28', 标签: ['状态:租赁中'] },
          街区: { 标签: [] },
        },
      },
      关系列表: { 甲: { ...structuredClone(unit), 在场: true, 装备: {}, 技能: {}, 背包: {} } },
    },
    runtime: {
      messageId: 6,
      request: {},
      prepared: {},
      sources: [],
      metrics: {},
      originalRaw: '旧原文',
      choices: ['选项'],
      report: { quality: { level: 'short' }, choices: [{ text: '上楼建议' }] },
      changes: [],
      template: { 版本: 1 },
      prompts: [],
      date: { 记录: 1 },
    },
    contentId: '测试',
    operations: [],
    text: '上一楼',
    input: '输入',
    raw: '回复',
  };
}
const equip: LocalAction = { kind: 'equip', name: '甲/乙~', slot: '饰品' };
const travel: LocalAction = { kind: 'travel', from: 'a', to: 'b', index: 0 };
const rent: LocalAction = { kind: 'rent', name: '店铺' };
const attack: LocalAction = { kind: 'attack', target: '甲', skill: '试斩' };
const presence: LocalAction = { kind: 'presence', name: '甲', present: false };
const use: LocalAction = { kind: 'use', name: '恢复剂' };
const link: LocalAction = { kind: 'link', name: '店铺', parent: '街区' };
const act = (parent: FloorData, action: LocalAction) => applyLocalAction(rules, parent, action, 42);
function advance(parent: FloorData, operations: unknown[], overrides: Partial<ReplayRules> = {}) {
  return replay(
    {
      ...rules,
      apply: (stat, _prior, runtime) => ({ stat, runtime, warnings: [] }),
      ...overrides,
    },
    parent,
    '继续',
    '正文<UpdateVariable><JSONPatch>' +
      JSON.stringify(operations) +
      '</JSONPatch></UpdateVariable>',
    43,
  );
}

describe('背包丢弃', () => {
  const discard = { kind: 'discard', name: '甲/乙~', quantity: 1 } as const;
  it('部分丢弃只减数量，整堆移除保留同名已穿戴装备，后续叙事可再获得该物品', () => {
    const base = sample();
    const partial = act(base, discard);
    expect(partial.stat).toMatchObject({
      主角: { 背包: { '甲/乙~': { ...base.stat.主角.背包['甲/乙~'], 数量: 1 } } },
    });
    expect(localActionSummary(partial)).toContain('丢弃「甲/乙~」× 1');
    const worn = act(base, equip);
    const full = act(worn, discard);
    expect(full.stat).not.toHaveProperty('主角.背包.甲/乙~');
    expect(full.stat).toMatchObject({ 主角: { 装备: { '甲/乙~': { 位置: '饰品' } } } });
    expect(() => act(full, discard)).toThrow('不可操作');
    const path = '/主角/背包/甲~1乙~0';
    const more = advance(partial, [{ op: 'delta', path: path + '/数量', value: 1 }]);
    expect(more.stat).toMatchObject({ 主角: { 背包: { '甲/乙~': { 数量: 2 } } } });
    const found = advance(full, [{ op: 'insert', path, value: { 数量: 1 } }]);
    expect(found.stat).toMatchObject({ 主角: { 背包: { '甲/乙~': { 数量: 1 } } } });
    expect(base).toEqual(sample());
  });
  it('无效数量、超扣、隐藏物品、已穿戴条目与损坏库存不生成候选', () => {
    const base = sample();
    for (const quantity of [-1, 0, 0.5, 3, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
      expect(() => act(base, { ...discard, quantity })).toThrow();
    }
    expect(() => act(base, { ...discard, name: '秘密' })).toThrow('不可操作');
    expect(base).toEqual(sample());
    for (const 数量 of [undefined, '2', -1, 0, 1.5]) {
      Object.assign(base.stat.主角.背包['甲/乙~'], { 数量 });
      expect(() => act(base, discard)).toThrow();
    }
    Object.assign(base.stat.主角.背包['甲/乙~'], { 数量: 1, 位置: '饰品' });
    expect(() => act(base, discard)).toThrow('卸下');
  });
  it('原卡规则仍可更新其他物品，但按钮声明的扣减必须实际完成', () => {
    const base = sample();
    const extra = (stat: Record<string, unknown>) => {
      const hero = stat.主角 as typeof base.stat.主角;
      Reflect.deleteProperty(hero.背包, '恢复剂');
      return stat;
    };
    const result = applyLocalAction({ ...rules, normalize: extra }, base, discard, 42);
    expect(result.stat).not.toHaveProperty('主角.背包.恢复剂');
    expect(result.stat).toMatchObject({ 主角: { 背包: { '甲/乙~': { 数量: 1 } } } });
    const cancelled: ReplayRules = {
      ...rules,
      apply: (_stat, prior, runtime) => ({ stat: prior, runtime, warnings: [] }),
    };
    expect(() => applyLocalAction(cancelled, base, discard, 42)).toThrow('未完整接纳');
    expect(base).toEqual(sample());
  });
});

describe('本地行动的候选与读取', () => {
  it('本地攻击后下一楼可继续消耗体力，重抽从同一个父楼独立结算', () => {
    const local = act(sample(), attack);
    const summary = localActionSummary(local);
    expect(summary).toContain(local.text);
    expect(summary).not.toMatch(/禁止|路径|paths|\/主角/);
    const consume = { op: 'delta', path: '/主角/体力值/当前', value: -4 };
    const story = advance(local, [consume]);
    expect(story.stat).toMatchObject({ 主角: { 体力值: { 当前: 6 } } });
    expect(localActionSummary(story)).toBe('');
    const sibling = advance(local, [{ ...consume, value: -7 }]);
    expect(sibling.stat).toMatchObject({ 主角: { 体力值: { 当前: 3 } } });
    expect(local.stat).toMatchObject({ 主角: { 体力值: { 当前: 10 } } });
  });
  it('穿戴和收租后可修改装备的子字段，也可替换结算字段所在的父对象', () => {
    const local = act(act(sample(), equip), rent);
    const next = advance(local, [
      { op: 'replace', path: '/主角/装备/甲~1乙~0/描述', value: '刻上名字' },
      { op: 'replace', path: '/主角/资产/店铺', value: { 结算: '合约到期', 标签: ['待租'] } },
    ]);
    expect(next.stat).toMatchObject({
      主角: { 装备: { '甲/乙~': { 描述: '刻上名字' } }, 资产: { 店铺: { 结算: '合约到期' } } },
    });
    expect(local.stat).toMatchObject({
      主角: { 装备: { '甲/乙~': { 描述: '描述' } }, 资产: { 店铺: { 标签: ['状态:租赁中'] } } },
    });
  });
  it('恢复后可直接受伤，或由原卡根据新上限调整当前生命值', () => {
    const used = act(sample(), use);
    const wounded = advance(used, [{ op: 'delta', path: '/主角/生命值/当前', value: -20 }]);
    expect(wounded.stat).toMatchObject({ 主角: { 生命值: { 当前: 380 } } });
    const reduced = advance(used, [{ op: 'delta', path: '/主角/生命值/上限/额外', value: -50 }], {
      normalize(stat) {
        const copy = structuredClone(stat) as ReturnType<typeof sample>['stat'];
        const hp = copy.主角.生命值;
        hp.当前 = Math.min(hp.当前, hp.上限._基础 + hp.上限.额外);
        return copy;
      },
    });
    expect(reduced.stat).toMatchObject({ 主角: { 生命值: { 当前: 350, 上限: { 额外: -50 } } } });
    expect(used.stat).toMatchObject({ 主角: { 生命值: { 当前: 400, 上限: { 额外: 0 } } } });
  });

  it('自动化可以补回本地已消耗物品，变更只出现在新楼', () => {
    const used = act(sample(), use);
    const after = advance(used, [], {
      apply(stat, _previous, runtime) {
        const hero = stat.主角 as ReturnType<typeof sample>['stat']['主角'];
        hero.背包.恢复剂 = sample().stat.主角.背包.恢复剂;
        return { stat, runtime, warnings: [] };
      },
    });
    expect(after.stat).toHaveProperty('主角.背包.恢复剂.数量', 1);
    expect(after.runtime.automation).toContainEqual(
      expect.objectContaining({ path: '/主角/背包/恢复剂' }),
    );
    expect(used.stat).not.toHaveProperty('主角.背包.恢复剂');
  });

  it('传送的零天与未知天数分开处理，传送不改写原时间', () => {
    const base = sample();
    const result = applyLocalAction(
      {
        ...rules,
        geo: {
          ...geo,
          edges: [{ from: 'a', to: 'b', segments: [{ days: 0, transport: '传送' }] }],
        },
      },
      base,
      travel,
      42,
    );
    expect(result.stat.世界).toEqual({ ...base.stat.世界, 地点: '大陆-乙城' });
    const later = advance(result, [{ op: 'replace', path: '/世界/时间', value: '当日傍晚' }]);
    expect(later.stat.世界).toMatchObject({ 时间: '当日傍晚', 地点: '大陆-乙城' });
  });
  it('原图的南北同名地点按完整方位匹配，不能当成开场附注剥掉', () => {
    const map = {
      places: [
        { id: 's', name: '地标（南）' },
        { id: 'n', name: '地标（北）' },
      ],
    };
    expect(atlas({ 世界: { 地点: '大陆-地标(南)' } }, map).current).toBe('s');
    expect(atlas({ 世界: { 地点: '大陆-地标' } }, map).current).toBe('');
  });
  it('转移一件、保留原键与效果，卸下后同类堆叠且不消费聊天序号', () => {
    const base = sample();
    const worn = act(base, equip);
    expect(worn.stat).toMatchObject({
      主角: {
        背包: { '甲/乙~': { 数量: 1 } },
        装备: { '甲/乙~': { 位置: '饰品', 标签: ['标记'] } },
        生命值: { 上限: { 额外: 30 } },
      },
    });
    expect(worn.runtime).toMatchObject({ messageId: 6, kind: 'local', date: { 记录: 1 } });
    expect(worn.runtime).toMatchObject({ template: { 版本: 1 }, prompts: [] });
    for (const field of [
      'request',
      'metrics',
      'sources',
      'prepared',
      'originalRaw',
      'choices',
      'report',
    ])
      expect(worn.runtime).not.toHaveProperty(field);
    expect(worn.runtime.changes).toContainEqual({
      path: '/主角/背包/甲~1乙~0/数量',
      before: 2,
      after: 1,
    });
    expect(() => act(worn, equip)).toThrow('已占用');
    const restored = act(worn, { kind: 'unequip', name: '甲/乙~' });
    expect(restored.stat).toEqual(base.stat);
    expect(localActionSummary(restored)).toContain('卸下');
    expect(localActionSummary(restored)).toContain('穿戴');
    expect(base).toEqual(sample());
    const moved = advance(restored, [
      { op: 'move', from: '/主角/背包/甲~1乙~0', to: '/关系列表/甲/背包/甲~1乙~0' },
    ]);
    expect(moved.stat).not.toHaveProperty('主角.背包.甲/乙~');
    expect(moved.stat).toHaveProperty('关系列表.甲.背包.甲/乙~.数量', 2);
  });
  it('未完全接纳、偷换类型、伪造数值、隐藏条目和同名异物均拒绝', () => {
    const base = sample();
    expect(() => act(base, { ...equip, slot: '武器' } as LocalAction)).toThrow('位置');
    expect(() => act(base, { ...equip, name: '秘密' } as LocalAction)).toThrow('不可操作');
    expect(() => act(base, { ...attack, damage: 999 } as LocalAction)).toThrow('无效');
    expect(() => act(base, { ...travel, days: 0 } as LocalAction)).toThrow('无效');
    expect(() =>
      applyLocalAction(
        {
          ...rules,
          apply(stat) {
            return { stat: { ...stat, 主角: {} }, runtime: {}, warnings: [] };
          },
        },
        base,
        use,
        1,
      ),
    ).toThrow('未完整接纳');
    const worn = act(base, equip);
    Object.assign(worn.stat.主角 as object, { 背包: { '甲/乙~': { 数量: 1, 描述: '不一致' } } });
    expect(() => act(worn, { kind: 'unequip', name: '甲/乙~' })).toThrow('不一致');
    expect(base).toEqual(sample());
  });
  it('消耗品只扣一次，截断过量恢复且拒绝重复使用', () => {
    const after = act(sample(), use);
    expect(after.stat).toMatchObject({ 主角: { 生命值: { 当前: 400 } } });
    expect(after.stat).not.toHaveProperty('主角.背包.恢复剂');
    expect(() => act(after, use)).toThrow();
  });
  it.each(['濒死时', '战斗结束后', '生命低于一半'])('条件 %s 不允许直接耗用恢复剂', (title) => {
    const base = sample();
    Object.assign(base.stat.主角.背包.恢复剂, { 效果: { [title]: '恢复100点生命值' } });
    const before = structuredClone(base);
    expect(() => act(base, use)).toThrow('无条件');
    expect(base).toEqual(before);
  });
  it('固定租金只收一期，不按预计值结算，资产不得循环归属', () => {
    const base = sample();
    const after = act(base, rent);
    expect(after.stat).toMatchObject({
      主角: { 金钱: 15, 资产: { 店铺: { 结算: '固定月租金: 10Z 银币|上次结算日: 0488-02-28' } } },
    });
    expect(() => act(after, rent)).toThrow('尚未到期');
    base.stat.主角.资产.店铺.结算 = '预计月收益: 100Z|上次结算日: 0488-01-01';
    expect(() => act(base, rent)).toThrow('固定租金');
    const linked = act(base, link);
    expect(linked.stat).toMatchObject({
      主角: { 资产: { 店铺: { 标签: ['状态:租赁中', '上级资产:街区'] } } },
    });
    expect(() => act(linked, { kind: 'link', name: '街区', parent: '店铺' })).toThrow('循环');
  });
  it('按实际路线合计天数，星期跨闰日延续，反向重算且拒绝过期、未知或者模糊路线', () => {
    const base = sample();
    const arrived = act(base, travel);
    expect(arrived.stat.世界).toEqual({
      时间: '测试纪元488年-3月-2日-星期四-09:00',
      地点: '大陆-乙城',
    });
    expect(() => act(arrived, travel)).toThrow('路线');
    expect(atlas(arrived.stat, geo).routes[0].transport).toBe('马车 → 步行');
    expect(() =>
      applyLocalAction(
        { ...rules, geo: { ...geo, edges: [{ from: 'a', to: 'b', segments: [{ days: null }] }] } },
        base,
        travel,
        42,
      ),
    ).toThrow('天数');
    expect(
      atlas(base.stat, { ...geo, places: [...geo.places, { id: 'c', name: '甲城' }] }).current,
    ).toBe('');
  });
  it('相同种子重放同一攻击，资源不足或离场后拒绝执行', () => {
    const base = sample();
    const result = act(base, attack);
    expect(result).toEqual(act(base, attack));
    expect(() => act(result, attack)).toThrow('本轮已攻击');
    expect(result.stat).toMatchObject({ 主角: { 体力值: { 当前: 10 } } });
    expect(result.text).toContain('掷骰');
    expect(result.stat).not.toMatchObject({ 关系列表: { 甲: { 生命值: { 当前: 350 } } } });
    expect(() => act(act(base, presence), attack)).toThrow('不在场');
    base.stat.主角.体力值.当前 = 9;
    expect(() => act(base, attack)).toThrow('不足');
  });
  it('攻击后不能补喝药或借旅行逃跑，角色管理也不能刷新回合', () => {
    const hit = act(sample(), attack);
    expect(() => act(hit, use)).toThrow('本轮已攻击');
    expect(() => act(act(hit, presence), travel)).toThrow('本轮已攻击');
    expect(() => act(act(sample(), travel), attack)).toThrow('已旅行');
    expect(() => act(act(act(sample(), use), equip), attack)).toThrow('多次动作');
  });

  it('攻击后重新入场和普通入场都按原卡规则补满生命值', () => {
    const enter = (floor: FloorData) =>
      applyLocalAction(
        {
          ...rules,
          apply(stat, _previous, runtime) {
            const actor = (stat as ReturnType<typeof sample>['stat']).关系列表.甲;
            if (actor.在场) actor.生命值.当前 = actor.生命值.上限._基础;
            return { stat, runtime, warnings: [] };
          },
        },
        floor,
        { kind: 'presence', name: '甲', present: true },
        43,
      );
    const left = act(act(sample(), attack), presence);
    const before = structuredClone(left);
    expect(enter(left).stat).toMatchObject({
      关系列表: { 甲: { 在场: true, 生命值: { 当前: 400 } } },
    });
    expect(left).toEqual(before);
    const ordinary = enter(act(sample(), presence));
    expect(ordinary.stat).toMatchObject({
      关系列表: { 甲: { 在场: true, 生命值: { 当前: 400 } } },
    });
  });
  it('零生命无法喝药复活，禁锢或昏迷时不可主动行动', () => {
    const base = sample();
    base.stat.主角.生命值.当前 = 0;
    expect(() => act(base, use)).toThrow('生命值');
    expect(() => act(base, presence)).not.toThrow();
    base.stat.主角.生命值.当前 = 100;
    Object.assign(base.stat.主角, { 状态效果: { 封印: { 效果: '受到禁锢' } } });
    expect(() => act(base, travel)).toThrow('限制行动');
    Object.assign(base.stat.主角, { 状态效果: { 昏迷: {} } });
    expect(() => act(base, equip)).toThrow('限制行动');
  });
  it('技能、装备与被动的命中闪避分别取最高值，物理减免参与扣血', () => {
    const base = sample();
    base.stat.主角.装备 = {
      剑: { 位置: '主手', 标签: ['攻击: 10', '命中+2'], 效果: { 穿透: '+10%' } },
    };
    Object.assign(base.stat.主角.技能, { 精准: { 类型: '被动', 效果: { 瞄准: '命中+4' } } });
    Object.assign(base.stat.主角.技能.试斩.效果, { 命中: '+5' });
    base.stat.关系列表.甲.装备 = {
      轻甲: { 位置: '身体', 标签: ['防御: 12'], 效果: { 轻巧: '闪避+3' } },
    };
    base.stat.关系列表.甲.技能 = { 回避: { 类型: '被动', 效果: { 闪避: '+1', 伤害减免: '100%' } } };
    const hit = act(base, attack);
    expect(hit.text).toContain('命中 5，闪避 3');
    expect(hit.stat).toMatchObject({ 关系列表: { 甲: { 生命值: { 当前: 350 } } } });
  });
  it('未标攻击或防御值、条件免死不可按零处理，拒绝时不扣血扣费', () => {
    const base = sample();
    base.stat.主角.装备 = { 剑: { 位置: '主手', 效果: {} } };
    expect(() => act(base, attack)).toThrow('武器缺少');
    base.stat.主角.装备 = {};
    base.stat.关系列表.甲.装备 = { 轻甲: { 位置: '身体', 效果: {} } };
    expect(() => act(base, attack)).toThrow('防具缺少');
    base.stat.关系列表.甲.装备 = {};
    base.stat.关系列表.甲.技能 = {
      守护: { 类型: '被动', 效果: { 濒死保护: '受到致命伤害时免疫伤害' } },
    };
    expect(() => act(base, attack)).toThrow('叙事');
    expect(base.stat.主角.体力值.当前).toBe(20);
    expect(base.stat.关系列表.甲.生命值.当前).toBe(350);
  });
  it.each([equip, use, rent, link, travel, attack, presence])(
    '$kind 的重复提交、重载、回退均不二次结算',
    async (action) => {
      const base = sample();
      const data = act(base, action);
      const name = 'turn-actions-' + crypto.randomUUID();
      let db = new FloorStore(name);
      try {
        await db.start('测试', base);
        const head = { headId: '0', revision: 0 };
        await db.commit('测试', head, '0', '本地', data);
        await db.commit('测试', head, '0', '本地', data);
        db.close();
        db = new FloorStore(name);
        const view = await db.read('测试');
        expect(view?.floor.data).toEqual(data);
        expect(view?.floors).toHaveLength(2);
        await db.checkout('测试', view!.head, '0');
        expect((await db.read('测试'))?.floor.data).toEqual(base);
      } finally {
        db.close();
        await Dexie.delete(name);
      }
    },
  );
});
