import { describe, expect, it } from 'vitest';
import { workshopInventory } from '@ui/lib/workshop-card-inventory';

const show = (text: string) => text.replace('隐文', '');
const wood = { 类型: '材料', 品质: '普通', 数量: 2, 描述: '可见' };
const cloak = { 类型: '装备', 品质: '优良', 标签: [], 效果: { 耐久: '生命值上限 +12' } };
const initial = () => ({
  姓名: '旅人',
  生命值: { 上限: { 额外: 22 } },
  背包: { 木片: { ...wood }, 斗篷: { ...cloak, 数量: 2 } },
  装备: { 斗篷: { ...cloak, 位置: '身体' } },
});
const propose = (change: Record<string, unknown>) =>
  workshopInventory(initial(), initial(), { ...initial(), ...change }, show);

describe('工坊卡片的物品提案', () => {
  it('只对原始背包减少指定数量，不覆盖隐藏的描述与其他字段', () => {
    const raw = initial();
    raw.背包.木片.描述 += '隐文';
    const hero = initial();
    const proposal = { ...hero, 背包: { ...hero.背包, 木片: { ...wood, 数量: 1 } } };
    const plan = workshopInventory(raw, hero, proposal, show);
    expect(plan.details).toEqual(['消耗「木片」× 1（2 → 1）']);
    expect(plan.canExchange).toBe(true);
    const stat = { 主角: raw };
    plan.apply(stat);
    expect(stat.主角.背包.木片).toEqual({ ...wood, 数量: 1, 描述: '可见隐文' });
    expect(raw.背包.木片.数量).toBe(2);
    expect(() => plan.apply(stat)).toThrow('已变化');
  });
  it('卸下并消耗时复用原词条校验，同名背包堆叠只按另行指定的数量减少', () => {
    const stat = { 主角: initial() };
    const plan = propose({ 装备: {}, 背包: { 斗篷: { ...cloak, 数量: 1 } } });
    expect(plan.details).toEqual([
      '卸下并消耗「斗篷」× 1',
      '生命值额外上限（22 → 10）',
      '消耗「木片」× 2（2 → 0）',
      '消耗「斗篷」× 1（2 → 1）',
    ]);
    expect(plan.canExchange).toBe(true);
    plan.apply(stat);
    expect(stat.主角).toEqual({
      ...initial(),
      生命值: { 上限: { 额外: 10 } },
      背包: { 斗篷: { ...cloak, 数量: 1 } },
      装备: {},
    });
  });
  it('同名物品字段冲突、复杂上限词条、已隐藏物品及穿戴中的物品均交给原有操作校验', () => {
    for (const item of [
      { ...wood, 位置: '脚部' },
      { ...wood, _隐藏: true },
    ]) {
      const raw = { 背包: { 木片: item } };
      expect(() => workshopInventory(raw, raw, { 背包: {} }, show)).toThrow();
    }
    const conflict = { ...initial(), 背包: { 斗篷: { ...cloak, 数量: 2, 描述: '另一件物品' } } };
    expect(() => workshopInventory(conflict, conflict, { ...conflict, 装备: {} }, show)).toThrow(
      '同名',
    );
    const unknown = {
      背包: {},
      装备: { 斗篷: { ...cloak, 位置: '身体', 效果: { 夜晚: '夜间生命值上限增加' } } },
    };
    expect(() => workshopInventory(unknown, unknown, { ...unknown, 装备: {} }, show)).toThrow(
      '上限',
    );
  });
  it.each([
    { 姓名: '另一个旅人' },
    { 背包: { 木片: { ...wood, 数量: 1, 描述: '被换掉' } } },
    { 背包: { 木片: { ...wood, 数量: 3 } } },
    { 背包: { 木片: { ...wood, 数量: -1 } } },
    { 背包: { 木片: { ...wood, 数量: 1.5 } } },
    { 背包: { 木片: { ...wood, 数量: '1' } } },
    { 背包: { 木片: null } },
    { 背包: [] },
    { 装备: { 斗篷: { ...cloak, 位置: '武器' } } },
    { 装备: { 斗篷: { ...cloak, 位置: '身体' }, 新武器: { ...cloak, 位置: '武器' } } },
    { 背包: { 新物品: { ...wood, 数量: 0 } } },
    { 背包: { 新物品: { ...wood, 位置: '武器' } } },
    { 背包: { 新物品: { ...wood, _隐藏: true } } },
    { 背包: { 隐文物品: wood } },
    { 背包: { '改\u202e名': wood } },
    { 背包: { _私有: wood } },
  ])('不接受超出物品操作范围的提案 %j', (change) => {
    expect(() => propose(change)).toThrow();
  });
  it('新增物品不计作兑换依据，缺省数量按一件入账', () => {
    const stat = { 主角: initial() };
    const plan = propose({
      背包: {
        凭证: {
          类型: '任务物品',
          品质: '唯一',
          标签: ['通行'],
          效果: { 出示: '通行' },
          描述: '通行凭证',
        },
      },
    });
    expect(plan.canExchange).toBe(false);
    expect(plan.details).toContain('新增「凭证」× 1（唯一 · 任务物品）');
    plan.apply(stat);
    expect(stat.主角.背包).toMatchObject({ 凭证: { 数量: 1, 效果: { 出示: '通行' } } });
  });
});
