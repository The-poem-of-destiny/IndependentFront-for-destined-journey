import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { applyPatches } from '../../../src/core/turn/patch';
import { changesBetween } from '../../../src/core/turn/changes';
import { assertQuestDeliveries } from '../../../src/core/turn/delivery';

// 只模拟本组用到的原卡行为。真实规则的隔离执行见 turn-rules.test.ts。
const item = z.object({
  数量: z.number(),
  品质: z.string().default('普通'),
  _隐藏: z.boolean().default(false),
});
const bag = z
  .record(z.string(), item)
  .transform((items) =>
    Object.fromEntries(Object.entries(items).filter(([, value]) => value.数量 > 0)),
  );
const schema = z.object({
  主角: z.object({
    等级: z.number().default(1),
    金钱: z.number().default(0),
    生命值: z
      .number()
      .transform((v) => Math.min(10, v))
      .default(10),
    属性: z.object({ 力量: z.number(), 敏捷: z.number().default(1) }).optional(),
    职业: z.array(z.string()).optional(),
    背包: bag.default({}),
  }),
  关系列表: z
    .record(
      z.string(),
      z.object({
        在场: z.boolean().default(false),
        _隐藏: z.boolean().default(false),
        背包: bag.default({}),
      }),
    )
    .default({}),
  事件: z.object({ 信号: z.array(z.string()).optional() }).default({}),
});
const initial = schema.parse({
  主角: {
    等级: 1,
    金钱: 50,
    生命值: 8,
    属性: { 力量: 5, 敏捷: 4 },
    职业: ['甲', '乙'],
    背包: { 药: { 数量: 3, _隐藏: true } },
  },
  关系列表: { 同伴: { 在场: false, _隐藏: true, 背包: { 原料: { 数量: 6 } } } },
  事件: { 信号: ['原文'] },
});
const run = (...operations: unknown[]) => applyPatches(initial, operations, schema.parse);
const replace = (path: string, value: unknown) => ({ op: 'replace', path, value });
const insert = (path: string, value: unknown) => ({ op: 'insert', path, value });
const delta = (path: string, value: unknown) => ({ op: 'delta', path, value });
const remove = (path: string) => ({ op: 'remove', path });
const move = (from: string, to: string) => ({ op: 'move', from, to });
const source = '/主角/背包/药';
const target = '/关系列表/同伴/背包/原料';

describe('按原卡逐条处理变量', () => {
  it('对象可以整体或部分替换，由规则补默认值、筛除多余字段并保留转换记录', () => {
    const result = run(
      replace('/主角/属性', { 力量: 6, 额外: 8 }),
      replace('/主角/属性/敏捷', 3),
      remove('/主角/金钱'),
      replace('/主角/等级', 7),
      replace('/主角/背包', {}),
    );
    expect(result.stat.主角).toMatchObject({ 属性: { 力量: 6, 敏捷: 3 }, 金钱: 0, 等级: 7 });
    expect(result.stat.主角).not.toHaveProperty('属性.额外');
    expect(result.stat.主角).toHaveProperty('背包', {});
    expect(result.conversions).toEqual([
      {
        operation: 1,
        changes: expect.arrayContaining([
          { path: '/主角/属性/敏捷', after: 1 },
          { path: '/主角/属性/额外', before: 8 },
        ]),
      },
      { operation: 3, changes: [{ path: '/主角/金钱', after: 0 }] },
    ]);
    expect(initial.主角.属性).toEqual({ 力量: 5, 敏捷: 4 });
    expect(initial.主角.金钱).toBe(50);
  });

  it('逐步读取上一条转换后的数值，保留原卡允许的负数、小数和数字字符串增量', () => {
    const result = run(
      delta('/主角/生命值', 5),
      delta('/主角/生命值', '-2'),
      delta('/主角/金钱', -55),
      replace(source + '/数量', 1.5),
    );
    expect(result.stat.主角).toMatchObject({ 生命值: 8, 金钱: -5, 背包: { 药: { 数量: 1.5 } } });
    expect(result.conversions).toEqual([
      { operation: 1, changes: [{ path: '/主角/生命值', before: 13, after: 10 }] },
    ]);
    expect(run(delta(source + '/数量', -4)).stat.主角).toHaveProperty('背包', {});
  });

  it('保留无关字段的转换明细，只为实际被转换的命令目标提示玩家', () => {
    const state = { ...initial, 主角: { ...initial.主角, 临时: true } };
    const result = applyPatches(
      state,
      [delta('/主角/金钱', 1), delta('/主角/生命值', 5)],
      schema.parse,
    );
    expect(result.conversions?.[0]).toEqual({
      operation: 1,
      changes: [{ path: '/主角/临时', before: true }],
    });
    expect(result.warnings).toEqual([expect.stringMatching(/操作 2 .*生命值.*转换/)]);
  });

  it('原卡未声明的顶层分区在命令间保留，按指针转义键，缺少的中间路径可以创建', () => {
    const path = '扩展/任务.A~1~0/进度';
    const result = run(
      replace(path, 1),
      delta('/' + path, 2),
      insert('/扩展/记录', null),
      replace('/扩展/键/01', '不转成数组'),
      replace('/扩展/另一个~名', false),
      replace('/扩展/多层/0/名称', '甲'),
      replace('/toString', '同名字段'),
    );
    expect(result.stat.扩展).toEqual({
      '任务.A/~': { 进度: 3 },
      记录: null,
      键: { '01': '不转成数组' },
      '另一个~名': false,
      多层: [{ 名称: '甲' }],
    });
    expect(changesBetween(initial, result.stat)).toContainEqual({
      path: '/toString',
      after: '同名字段',
    });
    expect(result.warnings).toEqual([]);
  });

  it('整根写入合并分区，移动到根时不会复活已删除的嵌套来源', () => {
    const data = { 其他: 1, 附加: { 旧值: 2, 新值: { 记录: 3 } } };
    const result = applyPatches(
      data,
      [replace('', { 自定义: 4 }), move('/附加/新值', ''), remove('/其他')],
      structuredClone,
    );
    expect(result.stat).toEqual({ 附加: { 旧值: 2 }, 记录: 3, 自定义: 4 });
    expect(data.附加.新值).toEqual({ 记录: 3 });
  });

  it('数组插入遵守 splice 语义，只有 insert 和 add 把末尾的短横线当作追加', () => {
    const path = '/主角/职业/';
    const result = run(
      insert(path + '1', '丙'),
      { op: 'add', path: path + '-', value: '丁' },
      insert(path + '-1', '戊'),
      insert(path + '90', '己'),
      remove(path + '1'),
      replace(path + '01', '无效'),
      replace(path + '-', '无效'),
      move(path + '0', path + '1'),
    );
    expect(result.stat.主角).toHaveProperty('职业', ['乙', '甲', '丁', '己']);
    expect(initial.主角.职业).toEqual(['甲', '乙']);
  });

  it('插入缺失容器时先试对象，原卡只接受数组时再按数组追加', () => {
    const result = run(
      remove('/事件/信号'),
      insert('/事件/信号/-', '第一条'),
      insert('/扩展/-', '键值'),
    );
    expect(result.stat.事件).toEqual({ 信号: ['第一条'] });
    expect(result.stat.扩展).toEqual({ '-': '键值' });
    expect(result.warnings).toEqual([]);
    expect(run(replace('/事件/信号', ['新信号'])).stat.事件).toEqual({ 信号: ['新信号'] });
  });

  it('只读检查适用于命令目标，插入只检查容器，整项对象可携带隐藏标记', () => {
    const result = run(
      replace(source + '/_隐藏', false),
      move(source + '/_隐藏', '/扩展/标记'),
      remove('/关系列表/同伴/_隐藏'),
      insert('/扩展/_内部/值', 1),
      insert(source + '/_隐藏', false),
      replace('/关系列表/同伴/在场', true),
      insert('/关系列表/新人物', { _隐藏: true, 背包: { 物品: { 数量: 1 } } }),
    );
    expect(result.warnings.filter((w) => w.includes('字段只读'))).toHaveLength(4);
    expect(result.stat.主角).toHaveProperty('背包.药._隐藏', false);
    expect(result.stat.关系列表).toMatchObject({
      同伴: { 在场: true, _隐藏: true },
      新人物: { _隐藏: true, 背包: { 物品: { 数量: 1 } } },
    });
    expect(result.stat).not.toHaveProperty('扩展');
    expect(run(remove('/关系列表/同伴')).stat.关系列表).toEqual({});
  });
});

describe('物品和人物沿用通用命令', () => {
  it.each([move(source, target), { op: 'move', from: source, path: target }])(
    '允许改名移动到隐藏、离场的角色，覆盖已有物品 %#',
    (command) => {
      const result = run(command);
      expect(result.stat.主角).toHaveProperty('背包', {});
      expect(result.stat.关系列表).toHaveProperty('同伴.背包.原料', initial.主角.背包.药);
      expect(initial.主角.背包.药.数量).toBe(3);
      expect(initial.关系列表.同伴.背包.原料.数量).toBe(6);
    },
  );

  it('同名物品可单边增减、合并消耗与转移、改变属性，不核对总量', () => {
    const give = insert('/关系列表/同伴/背包/药', { 数量: 1, 品质: '不同' });
    const result = run(delta(source + '/数量', -2), give, insert(target, { 数量: 20 }));
    expect(result.stat.关系列表).toMatchObject({
      同伴: { 背包: { 药: { 数量: 1, 品质: '不同' }, 原料: { 数量: 20 } } },
    });
    expect(result.stat.主角).toHaveProperty('背包.药.数量', 1);
    expect(run(give).stat.主角).toEqual(initial.主角);
    expect(run(remove(source)).stat.关系列表).toEqual(initial.关系列表);
  });
});

describe('按命令隔离错误', () => {
  it('失败的移动不丢来源，校验失败、无效增量和未知命令不影响有效写入', () => {
    const result = run(
      delta('/主角/金钱', 1),
      move(source, '/主角/生命值'),
      replace('/主角/背包', '非法'),
      delta('/主角/职业', 1),
      delta('/主角/金钱', { toString: 1 }),
      { op: '未知', path: '/' },
      move('/不存在', target),
      delta('/主角/金钱', 2),
    );
    expect(result.stat).toEqual({ ...initial, 主角: { ...initial.主角, 金钱: 53 } });
    expect(result.warnings).toHaveLength(6);
    expect(result.warnings[0]).toMatch(/操作 2 .*药.*生命值.*原卡字段校验.*跳过/);
    expect(result.conversions).toBeUndefined();
  });

  it('字符串移动按原版再次解码，类型不匹配时撤销移动，不覆盖已有元素', () => {
    const result = run(
      replace('/主角/职业', ['123', '甲', '乙']),
      move('/主角/职业/0', '/主角/职业/1'),
      replace('/扩展/原文', '{"数值":5}'),
      move('/扩展/原文', '/扩展/目标'),
    );
    expect(result.stat.主角).toHaveProperty('职业', ['123', '甲', '乙']);
    expect(result.stat.扩展).toEqual({ 目标: { 数值: 5 } });
    expect(result.warnings).toEqual([expect.stringMatching(/操作 2 .*字段校验/)]);
    expect(() =>
      run(replace('/扩展/原文', '{"__proto__":{}}'), move('/扩展/原文', '/扩展/目标')),
    ).toThrow('非法');
  });

  it('移动到来源的子路径时，单独记录删除后补回的默认对象', () => {
    const result = run(move('/主角/背包', '/主角/背包/原料'));
    expect(result.stat.主角).toHaveProperty('背包', initial.主角.背包);
    expect(result.conversions).toBeUndefined();
    const nested = applyPatches({ 记录: { 甲: 1 } }, [move('/记录', '/记录/旧数据')], (v) => ({
      记录: v.记录 ?? {},
    }));
    expect(nested.stat).toEqual({ 记录: { 旧数据: { 甲: 1 } } });
    expect(nested.conversions).toEqual([{ operation: 1, changes: [{ path: '/记录', after: {} }] }]);
  });

  it('默认值、数组长度和删除下标服从原卡的赋值与删除语义', () => {
    const result = run(
      { op: 'replace', path: '/主角/金钱' },
      replace('/主角/职业', ['甲', '乙', '丙', '丁']),
      remove('/主角/职业/01'),
      replace('/主角/职业/length', 2),
    );
    expect(result.stat.主角).toMatchObject({ 金钱: 0, 职业: ['甲', '丙'] });
  });

  it('全部无效时仍可返回未变的独立副本，原命令和外部引用不被修改', () => {
    const result = run(
      null,
      {},
      move('/不存在', target),
      replace('/主角', null),
      delta('/主角/金钱', '无效'),
    );
    expect(result.stat).toEqual(initial);
    expect(result.stat).not.toBe(initial);
    expect(result.warnings).toHaveLength(5);
    const command = insert('/扩展/记录', { 名称: '原值' });
    const edited = run(command, replace('/扩展/记录/名称', '新值'));
    expect(edited.stat.扩展).toEqual({ 记录: { 名称: '新值' } });
    expect(command.value).toEqual({ 名称: '原值' });
  });

  it('不会吞掉内容包切换、超时或脚本错误，也不会将这些错误视为尝试数组的理由', () => {
    let calls = 0;
    const broken = () => {
      calls++;
      throw new Error('当前内容包已切换或锁定');
    };
    expect(() => applyPatches(initial, [insert('/新容器/0', '内容')], broken)).toThrow('锁定');
    expect(calls).toBe(1);
  });

  it.each([
    replace('/扩展/__proto__/值', 1),
    insert('/扩展/constructor', 1),
    move('/prototype/值', target),
    insert('/扩展', JSON.parse('{"深层":{"__proto__":{}}}')),
    replace('/扩展', Infinity),
    replace('/嵌套'.repeat(129), true),
    replace('/主角/职业/4294967294', '超大数组'),
  ])('宿主不能安全保存的值或路径不会生效 %#', (command) => {
    expect(() => run(command)).toThrow(/非法|非有限|过深|过大/);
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
    );
    expect(viaMove.stat).not.toHaveProperty('主角.背包.草药');
    expect(viaMove.stat).toHaveProperty('关系列表.药商.背包.草药.数量', 20);
    expect(viaMove.inventory).toEqual(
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

  it('支持零库存采集后整堆转交、留存余量、分步采集与药商已有同名堆叠合并', () => {
    const fromZero = applyPatches(
      makeState(0),
      [
        { op: 'insert', path: heroHerb, value: { 数量: 20, 品质: '普通', 标签: ['材料'] } },
        { op: 'move', from: heroHerb, to: merchantHerb },
      ],
      normalizeHerb,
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
    );
    expect(keepSurplus.stat).toHaveProperty('主角.背包.草药.数量', 2);
    expect(keepSurplus.stat).toHaveProperty('关系列表.药商.背包.草药.数量', 25);
  });

  it('同回合接力转交（主角 → 同伴 → 药商）准确记录各持有方轨迹', () => {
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
    );
    expect(relay.stat).toHaveProperty('主角.背包.草药.数量', 7);
    expect(relay.stat).not.toHaveProperty('关系列表.同伴.背包.草药');
    expect(relay.stat).toHaveProperty('关系列表.药商.背包.草药.数量', 5);
    expect(relay.inventory).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ owner: '主角', item: '草药', before: 12, after: 7, debited: 5 }),
        expect.objectContaining({ owner: '药商', item: '草药', before: 0, after: 5, credited: 5 }),
      ]),
    );
  });

  it('在交付结算校验中拒绝少扣多给、先采后少扣、先扣不足以及扣后回补与属性篡改', () => {
    // 12 直接扣 12 却给药商 20 并结单（实际仅扣减 12 < 20）
    const shortBefore = makeState(12);
    const shortPatched = applyPatches(
      shortBefore,
      [
        { op: 'delta', path: heroHerb + '/数量', value: -12 },
        { op: 'insert', path: merchantHerb, value: { 数量: 20, 品质: '普通', 标签: ['材料'] } },
        ...questDone,
      ],
      normalizeHerb,
    );
    expect(() =>
      assertQuestDeliveries(shortBefore, shortPatched.stat, shortPatched.inventory),
    ).toThrow('交付未结清');

    // 先 +8，却只扣 12、给药商 20 并结单
    const acquireShortBefore = makeState(12);
    const acquireShortPatched = applyPatches(
      acquireShortBefore,
      [
        { op: 'delta', path: heroHerb + '/数量', value: 8 },
        { op: 'delta', path: heroHerb + '/数量', value: -12 },
        { op: 'insert', path: merchantHerb, value: { 数量: 20, 品质: '普通', 标签: ['材料'] } },
        ...questDone,
      ],
      normalizeHerb,
    );
    expect(() =>
      assertQuestDeliveries(
        acquireShortBefore,
        acquireShortPatched.stat,
        acquireShortPatched.inventory,
      ),
    ).toThrow('交付未结清');

    // 中间态不足：12 先扣 20（被原卡清零，仅实际扣 12）再补 8 并结单
    const underBefore = makeState(12);
    const underPatched = applyPatches(
      underBefore,
      [
        { op: 'delta', path: heroHerb + '/数量', value: -20 },
        { op: 'insert', path: heroHerb, value: { 数量: 8, 品质: '普通', 标签: ['材料'] } },
        { op: 'insert', path: merchantHerb, value: { 数量: 20, 品质: '普通', 标签: ['材料'] } },
        ...questDone,
      ],
      normalizeHerb,
    );
    expect(() =>
      assertQuestDeliveries(underBefore, underPatched.stat, underPatched.inventory),
    ).toThrow(/回补|交付未结清/);

    // 扣后回补：20 -> -20 -> 药商 +20 -> 主角 +20 并结单
    const replenishBefore = makeState(20);
    const replenishPatched = applyPatches(
      replenishBefore,
      [
        { op: 'delta', path: heroHerb + '/数量', value: -20 },
        { op: 'insert', path: merchantHerb, value: { 数量: 20, 品质: '普通', 标签: ['材料'] } },
        { op: 'insert', path: heroHerb, value: { 数量: 20, 品质: '普通', 标签: ['材料'] } },
        ...questDone,
      ],
      normalizeHerb,
    );
    expect(replenishPatched.inventory).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ owner: '主角', item: '草药', creditAfterDebit: true }),
      ]),
    );
    expect(() =>
      assertQuestDeliveries(replenishBefore, replenishPatched.stat, replenishPatched.inventory),
    ).toThrow('回补');

    // 初始 12 品质普通，入药商背包改成稀有并结单
    const tamperBefore = makeState(12);
    const tamperPatched = applyPatches(
      tamperBefore,
      [
        { op: 'delta', path: heroHerb + '/数量', value: 8 },
        { op: 'delta', path: heroHerb + '/数量', value: -20 },
        { op: 'insert', path: merchantHerb, value: { 数量: 20, 品质: '稀有', 标签: ['材料'] } },
        ...questDone,
      ],
      normalizeHerb,
    );
    expect(() =>
      assertQuestDeliveries(tamperBefore, tamperPatched.stat, tamperPatched.inventory),
    ).toThrow('属性不一致');

    // 零库存入包普通、删空后入药商稀有并结单（即使初始与最终主角均无该条目也要拦截）
    const zeroTamperBefore = makeState(0);
    const zeroTamperPatched = applyPatches(
      zeroTamperBefore,
      [
        { op: 'insert', path: heroHerb, value: { 数量: 20, 品质: '普通', 标签: ['材料'] } },
        { op: 'remove', path: heroHerb },
        { op: 'insert', path: merchantHerb, value: { 数量: 20, 品质: '稀有', 标签: ['材料'] } },
        ...questDone,
      ],
      normalizeHerb,
    );
    expect(() =>
      assertQuestDeliveries(zeroTamperBefore, zeroTamperPatched.stat, zeroTamperPatched.inventory),
    ).toThrow('属性不一致');
  });
});
