import { describe, expect, it } from 'vitest';
import { applyPatches } from '../../../src/core/turn/patch';

const source = '/主角/背包/药';
const target = '/关系列表/同伴/背包/药';
const item = { 数量: 3, 品质: '普通', 标签: ['恢复'], _隐藏: false };
const move = { op: 'move', from: source, to: target };
const time = { op: 'replace', path: '/世界/时间', value: '中午' };
const debit = { op: 'delta', path: source + '/数量', value: -1 };
const gift = { op: 'insert', path: target, value: { 数量: 1, 品质: '普通', 标签: ['恢复'] } };
const initial = {
  世界: { 时间: '早晨' },
  事件: { 信号: [], 结束: false },
  主角: {
    等级: 1,
    生命层级: '初级',
    升级所需经验: 120,
    生命值: { 当前: 8, 上限: { _基础: 10, 额外: 0 } },
    背包: { 药: item },
    职业: ['甲', '乙'],
  },
  关系列表: { 同伴: { 在场: true, 好感度: 95, 背包: {} as Record<string, typeof item> } },
  任务列表: { '任务.A/~': { 进展: '未开始' } },
};

// 脱敏小样本，仅模拟本组测试涉及的逐步转换。
function normalize(stat: Record<string, unknown>) {
  const copy = structuredClone(stat) as typeof initial;
  const hero = copy.主角;
  Reflect.deleteProperty(hero, '身份');
  hero.生命值.当前 = Math.min(hero.生命值.当前, hero.生命值.上限._基础 + hero.生命值.上限.额外);
  const npc = copy.关系列表.同伴;
  npc.好感度 = Math.min(100, npc.好感度);
  for (const bag of [hero.背包, npc.背包]) {
    if (bag.药?.数量 <= 0) Reflect.deleteProperty(bag, '药');
    if (bag.药) bag.药._隐藏 ??= false;
  }
  return copy;
}
const apply = (operations: unknown[], state = initial) =>
  applyPatches(state, operations, normalize, false);

it('残缺父对象不能把遗漏的属性或嵌套装备交给 Schema 重置', () => {
  const state = {
    ...initial,
    主角: { ...initial.主角, 属性: { 力量: 5, 敏捷: 4 }, 装备: { 剑: { 威力: 3, 耐久: 7 } } },
  };
  const replace = (path: string, value: unknown) => apply([{ op: 'replace', path, value }], state);
  expect(() => replace('/主角/属性', { 力量: 6 })).toThrow('残缺对象');
  expect(() => replace('/主角/装备', { 剑: { 威力: 4 } })).toThrow('残缺对象');
  expect(replace('/主角/属性/力量', 6).stat.主角).toMatchObject({ 属性: { 力量: 6, 敏捷: 4 } });
  expect(replace('/主角/属性', { 力量: 6, 敏捷: 4 }).stat.主角).toMatchObject({
    属性: { 力量: 6, 敏捷: 4 },
  });
  expect(state.主角.属性).toEqual({ 力量: 5, 敏捷: 4 });
});

describe('MVU 补丁', () => {
  it.each([
    { op: 'remove', path: '/主角/金钱' },
    { op: 'move', from: '/主角/金钱', to: '/事件/意外入账' },
  ])('拒绝 Schema 给 $op 的来源字段重新补默认值，其他操作也不提交', (command) => {
    const base = { ...initial, 主角: { ...initial.主角, 金钱: 50 } };
    const fill = (candidate: Record<string, unknown>) => {
      const copy = structuredClone(candidate) as typeof base;
      copy.主角.金钱 ??= 0;
      return copy;
    };
    expect(() => applyPatches(base, [time, command], fill, false)).toThrow(/操作 2 .*金钱.*恢复/);
    expect(base.主角.金钱).toBe(50);
    expect(base.世界.时间).toBe('早晨');
    expect(base.事件).not.toHaveProperty('意外入账');
  });

  it('数组删除和同数组移动允许索引移位，跨数组插入被去重不能丢来源', () => {
    const base = { ...initial, 事件: { ...initial.事件, 记录: ['甲'] } };
    const unique = (candidate: Record<string, unknown>) => {
      const copy = structuredClone(candidate) as typeof base;
      copy.主角.职业 = [...new Set(copy.主角.职业)];
      return copy;
    };
    const first = '/主角/职业/0';
    const run = (op: unknown) => applyPatches(base, [op], unique, false).stat;
    expect(run({ op: 'remove', path: first })).toMatchObject({ 主角: { 职业: ['乙'] } });
    expect(run({ op: 'move', from: first, to: '/主角/职业/-' })).toMatchObject({
      主角: { 职业: ['乙', '甲'] },
    });
    expect(() => run({ op: 'move', from: '/事件/记录/0', to: first })).toThrow('筛除');
    expect(base.事件.记录).toEqual(['甲']);
  });

  it('保留同值写入，不能用未变的字段或默认值掩盖新增字段被全部筛除', () => {
    const path = '/任务列表/任务.A~1~0';
    const filter = (candidate: Record<string, unknown>) => {
      const copy = structuredClone(candidate) as typeof initial;
      for (const task of Object.values(copy.任务列表)) {
        Reflect.deleteProperty(task, '未知');
        task.进展 ??= '';
      }
      return copy;
    };
    const run = (value: unknown) =>
      applyPatches(initial, [{ op: 'replace', path, value }], filter, false);
    expect(run({ 进展: '未开始' }).stat).toEqual(initial);
    expect(() => run({ 进展: '未开始', 未知: 1 })).toThrow('筛除');
    expect(run({ 进展: '继续', 未知: 1 }).warnings).toHaveLength(1);
    expect(() =>
      applyPatches(
        initial,
        [{ op: 'insert', path: '/任务列表/新任务', value: { 未知: 1 } }],
        filter,
        false,
      ),
    ).toThrow('筛除');
  });

  it('索引插入、末尾追加、对象指针转义和含点键', () => {
    expect(
      apply([
        { op: 'insert', path: '/主角/职业/1', value: '丙' },
        { op: 'add', path: '/主角/职业/-', value: '丁' },
        { op: 'replace', path: '/任务列表/任务.A~1~0/进展', value: '完成' },
      ]).stat,
    ).toMatchObject({
      主角: { 职业: ['甲', '丙', '乙', '丁'] },
      任务列表: { '任务.A/~': { 进展: '完成' } },
    });
  });

  it('逐步读取 Schema 已钳制的值，允许库存归零清理并给出记录', () => {
    const hp = '/主角/生命值/当前';
    const result = apply([
      { op: 'delta', path: hp, value: 10 },
      { op: 'delta', path: hp, value: -1 },
      { op: 'delta', path: '/关系列表/同伴/好感度', value: 10 },
      { ...debit, value: -3 },
    ]);
    expect(result.stat).toMatchObject({
      主角: { 生命值: { 当前: 9 } },
      关系列表: { 同伴: { 好感度: 100 } },
    });
    expect(result.stat).not.toHaveProperty('主角.背包.药');
    expect(result.warnings).toHaveLength(3);
  });

  it('只接受宿主指定的开场权限并标记身份被筛除', () => {
    const operations = [
      { op: 'insert', path: '/主角/身份/-', value: '旅人' },
      { op: 'replace', path: '/主角/等级', value: 2 },
      { op: 'replace', path: '/主角/生命值', value: { 当前: 14, 上限: { _基础: 14, 额外: 0 } } },
    ];
    const result = applyPatches(initial, operations, normalize, true);
    expect(result.stat).toMatchObject({ 主角: { 等级: 2, 生命值: { 当前: 14 } } });
    expect(result.stat).not.toHaveProperty('主角.身份');
    expect(result.warnings.join('')).toMatch(/身份.*移除/);
    expect(() => apply(operations)).toThrow();
  });

  it('已初始化信号只允许追加，事件结束仍可写', () => {
    const operations = [
      { op: 'insert', path: '/事件/信号/-', value: '结束' },
      { op: 'replace', path: '/事件/结束', value: true },
    ];
    expect(apply(operations).stat.事件).toEqual({ 信号: ['结束'], 结束: true });
  });

  it.each([
    { op: 'delta', path: '/世界/时间', value: 1 },
    { op: 'delta', path: '/主角/生命值', value: 1 },
    { op: 'delta', path: '/主角/生命值/当前', value: '1' },
    { op: 'delta', path: '/主角/生命值/当前', value: Infinity },
    { op: 'replace', path: '/主角/等级', value: 2, source: 'opening' },
    { op: 'replace', path: '/主角/生命层级', value: '高级' },
    { op: 'insert', path: '/主角/_等级', value: 2 },
    { op: 'replace', path: '/主角/生命值/上限', value: { 额外: 20 } },
    { op: 'remove', path: '/主角/生命值' },
    { op: 'replace', path: '/事件/信号', value: [] },
    { op: 'insert', path: '/任务列表/任务', value: { 资料: { _隐藏: true } } },
    { op: 'insert', path: '/任务列表/任务', value: JSON.parse('{"__proto__":{}}') },
    { op: 'insert', path: '/主角/constructor', value: {} },
    { op: 'replace', path: '/世界/时间', value: null },
    { op: 'insert', path: '/主角/职业/3', value: '丙' },
    { op: 'remove', path: '/主角/职业/01' },
    { op: 'insert', path: '/任务列表/坏~2', value: 1 },
    { op: 'move', from: '/任务列表/任务.A~1~0', to: '/任务列表/任务.A~1~0/详情' },
    { op: 'move', from: '/主角/等级', to: '/任务列表/变量' },
    { op: 'insert', path: '/date/脚本', value: '无' },
    { op: 'replace', path: '', value: {} },
  ])('拒绝越权、错误类型及非法指针 $op $path', (row) => {
    expect(() => apply([row])).toThrow();
  });
});

describe('原卡的隐藏控制字段', () => {
  const records = {
    技能: { 斩击: { _隐藏: false, 描述: '可见' }, 暗步: { _隐藏: true, 描述: '隐藏' } },
    资产: { 商铺: { _隐藏: false, 标签: ['公开'] }, 仓库: { _隐藏: true, 标签: ['私有'] } },
  };
  const state = {
    ...initial,
    主角: { ...initial.主角, ...records },
    关系列表: {
      同伴: { ...initial.关系列表.同伴, ...records },
      访客: { ...initial.关系列表.同伴, ...records, _隐藏: true },
    },
  };

  it.each(['/主角', '/关系列表/同伴'])('允许删除 %s 的可见技能和资产', (owner) => {
    const result = apply(
      [
        { op: 'remove', path: owner + '/技能/斩击' },
        { op: 'remove', path: owner + '/资产/商铺' },
      ],
      state,
    );
    const key = owner.slice(1).replace('/', '.');
    expect(result.stat).toHaveProperty(key + '.技能', { 暗步: records.技能.暗步 });
    expect(result.stat).toHaveProperty(key + '.资产', { 仓库: records.资产.仓库 });
  });

  it('可见的整项资产可以转给伙伴，不能借转移把控制字段写到其他分区', () => {
    const transfer = { op: 'move', from: '/主角/资产/商铺', to: '/关系列表/同伴/资产/店面' };
    const result = apply([transfer], state);
    expect(result.stat).not.toHaveProperty('主角.资产.商铺');
    expect(result.stat).toHaveProperty('关系列表.同伴.资产.店面', records.资产.商铺);
    expect(() => apply([{ ...transfer, to: '/事件/店面' }], state)).toThrow('同类条目');
  });

  it.each([
    { op: 'replace', path: '/主角/技能/暗步/描述', value: '改名' },
    { op: 'move', from: '/关系列表/同伴/技能/暗步', to: '/主角/技能/夜行' },
    { op: 'insert', path: '/关系列表/同伴/资产/仓库/标签/-', value: '公开' },
    { op: 'remove', path: '/主角/资产/仓库' },
    { op: 'delta', path: '/关系列表/访客/好感度', value: 1 },
    { op: 'remove', path: '/关系列表/访客/技能/斩击' },
    { op: 'move', from: source, to: '/关系列表/访客/背包/药' },
    { op: 'move', from: '/主角/资产/商铺/标签/0', to: '/主角/资产/仓库/标签/-' },
  ])('不允许改动隐藏实体或其下属字段 $op $path', (op) => {
    const before = structuredClone(state);
    expect(() => apply([time, op], state)).toThrow(/操作 2 .*隐藏/);
    expect(state).toEqual(before);
  });

  it('不放宽控制键写入、父节点替换或其他只读字段的检查', () => {
    expect(() =>
      apply([{ op: 'replace', path: '/主角/技能/斩击/_隐藏', value: true }], state),
    ).toThrow('只读');
    expect(() => apply([{ op: 'replace', path: '/关系列表/同伴/资产', value: {} }], state)).toThrow(
      '只读',
    );
    const protectedSkill = structuredClone(state);
    Object.assign(protectedSkill.主角.技能.斩击, { 效果: { _内部: '保留' } });
    expect(() => apply([{ op: 'remove', path: '/主角/技能/斩击' }], protectedSkill)).toThrow(
      '只读',
    );
  });
});

describe('库存与赠礼', () => {
  it.each([move, { op: 'move', from: source, path: target }, { ...move, path: target }])(
    '整项转移保留原属性',
    (row) => {
      const result = apply([row]);
      expect(result.stat).not.toHaveProperty('主角.背包.药');
      expect(result.stat).toHaveProperty('关系列表.同伴.背包.药', item);
      expect(initial.主角.背包.药.数量).toBe(3);
    },
  );

  it('部分转移支持新增和同属性合并', () => {
    const first = apply([debit, gift]).stat as typeof initial;
    expect(first.主角.背包.药.数量).toBe(2);
    expect(first.关系列表.同伴.背包.药).toEqual({ ...item, 数量: 1 });
    const second = apply([debit, { op: 'delta', path: target + '/数量', value: 1 }], first)
      .stat as typeof initial;
    expect(second.主角.背包.药.数量).toBe(1);
    expect(second.关系列表.同伴.背包.药.数量).toBe(2);
  });

  it('目标已占用时拒收整堆，属性不同也不能合并', () => {
    const state = structuredClone(initial);
    state.关系列表.同伴.背包.药 = { ...item, 品质: '优质' };
    expect(() => apply([move], state)).toThrow(/已存在/);
    expect(() => apply([debit, { op: 'delta', path: target + '/数量', value: 1 }], state)).toThrow(
      /属性/,
    );
    expect(state.关系列表.同伴.背包.药.品质).toBe('优质');
  });

  it.each(
    [
      [{ ...move, path: '/世界/时间' }],
      [{ ...move, from: '/主角/背包/缺失' }],
      [{ ...move, to: '/关系列表/缺失/背包/药' }],
      [{ ...move, to: '/关系列表/同伴/背包/其他' }],
      [{ ...debit, value: -4 }],
      [debit, debit, gift],
      [debit, { ...gift, value: { 数量: 1 } }],
      [{ op: 'remove', path: source + '/数量' }],
      [{ op: 'replace', path: '/主角/背包', value: {} }],
      [move, { op: 'remove', path: target }],
      [move, { ...gift, path: source }],
      [move, { op: 'delta', path: target + '/数量', value: 1 }],
      [debit, move],
    ].map((ops) => ({ ops })),
  )('不完整转移、重复结算或超扣拒收整楼 $ops', ({ ops }) => {
    const snapshot = structuredClone(initial);
    expect(() => apply([time, ...ops])).toThrow();
    expect(initial).toEqual(snapshot);
  });
});

describe('同回合先采集后转交（CTX-01a）', () => {
  const herb = (数量: number, 品质 = '普通') => ({
    数量,
    品质,
    标签: ['材料'],
    _隐藏: false,
  });
  const heroHerb = '/主角/背包/草药';
  const merchantHerb = '/关系列表/药商/背包/草药';
  const questDone = [
    { op: 'delta', path: '/主角/金钱', value: 350 },
    { op: 'replace', path: '/任务列表/采药委托/状态', value: '已完成' },
  ];

  function makeState(heroCount: number, merchantCount = 0) {
    return {
      世界: { 时间: '早晨' },
      主角: {
        金钱: 0,
        背包:
          heroCount > 0
            ? { 草药: herb(heroCount) }
            : ({} as Record<string, ReturnType<typeof herb>>),
      },
      关系列表: {
        药商: {
          在场: true,
          背包:
            merchantCount > 0
              ? { 草药: herb(merchantCount) }
              : ({} as Record<string, ReturnType<typeof herb>>),
        },
        同伴: {
          在场: true,
          背包: {} as Record<string, ReturnType<typeof herb>>,
        },
      },
      任务列表: { 采药委托: { 状态: '进行中', 目标: '向药商交付「草药」×20', 奖励: '350Z' } },
    };
  }

  function normalizeHerb(stat: Record<string, unknown>) {
    const copy = structuredClone(stat) as ReturnType<typeof makeState>;
    for (const bag of [copy.主角.背包, copy.关系列表.药商.背包, copy.关系列表.同伴.背包]) {
      if (bag.草药?.数量 !== undefined && bag.草药.数量 <= 0) {
        Reflect.deleteProperty(bag, '草药');
      }
      if (bag.草药) bag.草药._隐藏 ??= false;
    }
    return copy;
  }

  it('初始 12 株先加 8 株再以 delta 扣 20 并入药商背包 20，核算采集增量与转交守恒', () => {
    const state = makeState(12);
    const result = applyPatches(
      state,
      [
        { op: 'delta', path: heroHerb + '/数量', value: 8 },
        { op: 'delta', path: heroHerb + '/数量', value: -20 },
        { op: 'insert', path: merchantHerb, value: { 数量: 20, 品质: '普通', 标签: ['材料'] } },
        ...questDone,
      ],
      normalizeHerb,
      false,
    );
    expect(result.stat).not.toHaveProperty('主角.背包.草药');
    expect(result.stat).toHaveProperty('关系列表.药商.背包.草药.数量', 20);
    expect(result.stat).toHaveProperty('主角.金钱', 350);
    expect(result.inventory).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          owner: '主角',
          item: '草药',
          before: 12,
          after: 0,
          acquired: 8,
          debited: 20,
        }),
        expect.objectContaining({
          owner: '药商',
          item: '草药',
          before: 0,
          after: 20,
          debited: 0,
          credited: 20,
        }),
      ]),
    );
  });

  it('初始 12 株先加 8 株再通过 remove 或 move 整堆转交药商均可通过', () => {
    const viaRemove = applyPatches(
      makeState(12),
      [
        { op: 'delta', path: heroHerb + '/数量', value: 8 },
        { op: 'remove', path: heroHerb },
        { op: 'insert', path: merchantHerb, value: { 数量: 20, 品质: '普通', 标签: ['材料'] } },
      ],
      normalizeHerb,
      false,
    );
    expect(viaRemove.stat).not.toHaveProperty('主角.背包.草药');
    expect(viaRemove.stat).toHaveProperty('关系列表.药商.背包.草药.数量', 20);

    const viaMove = applyPatches(
      makeState(12),
      [
        { op: 'delta', path: heroHerb + '/数量', value: 8 },
        { op: 'move', from: heroHerb, to: merchantHerb },
      ],
      normalizeHerb,
      false,
    );
    expect(viaMove.stat).not.toHaveProperty('主角.背包.草药');
    expect(viaMove.stat).toHaveProperty('关系列表.药商.背包.草药.数量', 20);
  });

  it('支持零库存采集后整堆转交、留存余量、分步采集与药商已有同名堆叠合并', () => {
    const fromZero = applyPatches(
      makeState(0),
      [
        { op: 'insert', path: heroHerb, value: { 数量: 20, 品质: '普通', 标签: ['材料'] } },
        { op: 'move', from: heroHerb, to: merchantHerb },
      ],
      normalizeHerb,
      false,
    );
    expect(fromZero.stat).toHaveProperty('关系列表.药商.背包.草药.数量', 20);

    const keepSurplus = applyPatches(
      makeState(8, 5),
      [
        { op: 'delta', path: heroHerb + '/数量', value: 4 },
        { op: 'delta', path: heroHerb + '/数量', value: 10 },
        { op: 'delta', path: heroHerb + '/数量', value: -20 },
        { op: 'delta', path: merchantHerb + '/数量', value: 20 },
      ],
      normalizeHerb,
      false,
    );
    expect(keepSurplus.stat).toHaveProperty('主角.背包.草药.数量', 2);
    expect(keepSurplus.stat).toHaveProperty('关系列表.药商.背包.草药.数量', 25);
  });

  it('同回合接力转交（主角 → 同伴 → 药商）仍保持全局守恒', () => {
    const relay = applyPatches(
      makeState(12),
      [
        { op: 'delta', path: heroHerb + '/数量', value: -5 },
        {
          op: 'insert',
          path: '/关系列表/同伴/背包/草药',
          value: { 数量: 5, 品质: '普通', 标签: ['材料'] },
        },
        { op: 'remove', path: '/关系列表/同伴/背包/草药' },
        { op: 'insert', path: merchantHerb, value: { 数量: 5, 品质: '普通', 标签: ['材料'] } },
      ],
      normalizeHerb,
      false,
    );
    expect(relay.stat).toHaveProperty('主角.背包.草药.数量', 7);
    expect(relay.stat).not.toHaveProperty('关系列表.同伴.背包.草药');
    expect(relay.stat).toHaveProperty('关系列表.药商.背包.草药.数量', 5);
  });

  it('继续拒绝无前置采集的少扣多给、先采后少扣、重复扣除与先扣成负值', () => {
    // 12 直接扣 12 却给药商 20（无 +8 来源）
    expect(() =>
      applyPatches(
        makeState(12),
        [
          { op: 'delta', path: heroHerb + '/数量', value: -12 },
          { op: 'insert', path: merchantHerb, value: { 数量: 20, 品质: '普通', 标签: ['材料'] } },
        ],
        normalizeHerb,
        false,
      ),
    ).toThrow('数量或属性不一致');

    // 先 +8，却只扣 12、给药商 20
    expect(() =>
      applyPatches(
        makeState(12),
        [
          { op: 'delta', path: heroHerb + '/数量', value: 8 },
          { op: 'delta', path: heroHerb + '/数量', value: -12 },
          { op: 'insert', path: merchantHerb, value: { 数量: 20, 品质: '普通', 标签: ['材料'] } },
        ],
        normalizeHerb,
        false,
      ),
    ).toThrow('数量或属性不一致');

    // 重复扣除：15 + 8 - 20 - 2 却只给药商 20
    expect(() =>
      applyPatches(
        makeState(15),
        [
          { op: 'delta', path: heroHerb + '/数量', value: 8 },
          { op: 'delta', path: heroHerb + '/数量', value: -20 },
          { op: 'delta', path: heroHerb + '/数量', value: -2 },
          { op: 'insert', path: merchantHerb, value: { 数量: 20, 品质: '普通', 标签: ['材料'] } },
        ],
        normalizeHerb,
        false,
      ),
    ).toThrow('数量或属性不一致');

    // 中间态为负：12 先扣 20 再补 8
    expect(() =>
      applyPatches(
        makeState(12),
        [
          { op: 'delta', path: heroHerb + '/数量', value: -20 },
          { op: 'delta', path: heroHerb + '/数量', value: 8 },
          { op: 'insert', path: merchantHerb, value: { 数量: 20, 品质: '普通', 标签: ['材料'] } },
        ],
        normalizeHerb,
        false,
      ),
    ).toThrow('库存不足');
  });

  it('拒绝扣减后回补刷物以及先采后交中的属性篡改', () => {
    // 扣后回补：12 -> -10 -> 药商 +10 -> 主角 +10
    expect(() =>
      applyPatches(
        makeState(12),
        [
          { op: 'delta', path: heroHerb + '/数量', value: -10 },
          { op: 'insert', path: merchantHerb, value: { 数量: 10, 品质: '普通', 标签: ['材料'] } },
          { op: 'delta', path: heroHerb + '/数量', value: 10 },
        ],
        normalizeHerb,
        false,
      ),
    ).toThrow('数量或属性不一致');

    // 初始 12 品质普通，入药商背包改成稀有
    expect(() =>
      applyPatches(
        makeState(12),
        [
          { op: 'delta', path: heroHerb + '/数量', value: 8 },
          { op: 'delta', path: heroHerb + '/数量', value: -20 },
          { op: 'insert', path: merchantHerb, value: { 数量: 20, 品质: '稀有', 标签: ['材料'] } },
        ],
        normalizeHerb,
        false,
      ),
    ).toThrow('数量或属性不一致');

    // 零库存入包普通、删空后入药商稀有（即使初始与最终主角均无该条目也要拦截）
    expect(() =>
      applyPatches(
        makeState(0),
        [
          { op: 'insert', path: heroHerb, value: { 数量: 20, 品质: '普通', 标签: ['材料'] } },
          { op: 'remove', path: heroHerb },
          { op: 'insert', path: merchantHerb, value: { 数量: 20, 品质: '稀有', 标签: ['材料'] } },
        ],
        normalizeHerb,
        false,
      ),
    ).toThrow('数量或属性不一致');

    // move 后仍不允许继续写入来源或目标
    expect(() =>
      applyPatches(
        makeState(12),
        [
          { op: 'delta', path: heroHerb + '/数量', value: 8 },
          { op: 'move', from: heroHerb, to: merchantHerb },
          { op: 'delta', path: merchantHerb + '/数量', value: 1 },
        ],
        normalizeHerb,
        false,
      ),
    ).toThrow('整项转移');
  });
});
