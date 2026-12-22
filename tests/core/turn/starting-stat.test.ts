// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { getTierForLevel, tierNameForTier, xpToNextNumber } from '@engine/character/exp-table';
import { calcResources } from '@engine/character/tier-constants';
import type { CatalogItem } from '@engine/content/start-catalog';
import { buildStartLoadout, type StartLoadoutInput } from '@engine/content/start-loadout';
import { unequipPlan } from '@engine/turn/actions/inventory';
import { row } from '@engine/turn/actions/shared';
import type { ReplayRules } from '@engine/turn/replay';
import { buildStartingStat } from '@engine/turn/starting-stat';
import { createDefaultCharacterState } from '@engine/types/types';

const rules: ReplayRules = {
  initial: {
    世界: { 时间: '', 地点: '' },
    主角: { 背包: { 示例: {} } },
    关系列表: { 示例: {} },
    任务列表: { 示例: {} },
    扩展: { 值: 3 },
  },
  opening: '',
  contentId: 'test',
  plan: { version: 'test' },
  normalize: (stat) => ({ 主角: { ...row(stat.主角), 已校验: true } }),
  apply: () => {
    throw new Error('构造初值时不应提前结算');
  },
};

const coat: CatalogItem = {
  name: '甲/乙',
  id: 'a',
  category: 'equipment',
  type: '防具',
  cost: 1,
  rarity: 'rare',
  description: '测试装备',
  tag: ['防御: 12'],
  stats: { defense: 12, dr: 5 },
  effect: { 加成: '生命值上限+10' },
};
const loadout: StartLoadoutInput = {
  equipments: [coat, coat, { ...coat, name: '替换装' }],
  items: [
    { ...coat, category: 'item', name: '草叶', type: '植物', quantity: 4, effect: {}, tag: [] },
  ],
  skills: [
    {
      ...coat,
      category: 'skill',
      name: '甲技',
      type: '主动',
      consume: '10MP + 5SP',
      effect: {},
      tag: [],
    },
    { ...coat, category: 'skill', name: '乙技', type: '被动', effect: {}, tag: [] },
  ],
};
const options = { era: '测试纪元', loadout };

function player(level = 5) {
  const tier = getTierForLevel(level);
  const attributes = { str: 5, dex: 6, con: 7, int: 8, spi: 9 };
  return createDefaultCharacterState({
    type: 'player',
    name: '测试角色',
    race: '自定义族',
    occupation: ['测试职业'],
    location: '测试地',
    tier,
    tierName: tierNameForTier(tier),
    level,
    totalExp: xpToNextNumber(level - 1),
    expToNext: xpToNextNumber(level),
    attributes,
    money: 54,
    ...calcResources(tier, attributes),
    ...buildStartLoadout(loadout),
  });
}

describe('自建角色的原卡初值', () => {
  it('只从向导接入当前角色和开局资源，不沿用示例人物、任务或物品', () => {
    const character = player();
    const original = structuredClone([rules.initial, character, loadout]);
    const stat = buildStartingStat(rules, character, 17, options);
    expect(stat).toMatchObject({
      世界: { 时间: '测试纪元0488年-01月-01日-星期日-08:00', 地点: '测试地' },
      命运点数: 17,
      主角: {
        已校验: true,
        种族: '自定义族',
        职业: ['测试职业'],
        生命层级: '第二层级/中坚',
        等级: 5,
        累计经验值: 1200,
        升级所需经验: 2400,
        属性点: 0,
        金钱: 54,
        属性: { 力量: 5, 敏捷: 6, 体质: 7, 智力: 8, 精神: 9 },
      },
    });
    expect(stat.任务列表).toEqual({});
    expect(stat.关系列表).toEqual({});
    expect(row(stat.主角).背包).not.toHaveProperty('示例');
    expect(stat.扩展).toEqual({ 值: 3 });
    expect(stat.扩展).not.toBe(rules.initial.扩展);
    expect([rules.initial, character, loadout]).toEqual(original);
  });

  it('同槽仅穿第一件，同名余量入包，保留装备数值、道具类型和完整技能消耗', () => {
    const character = player();
    const hero = row(buildStartingStat(rules, character, 0, options).主角);
    expect(Object.keys(row(hero.装备))).toEqual(['甲/乙']);
    expect(hero).toMatchObject({
      生命值: { 当前: character.hp, 上限: { _基础: character.maxHp, 额外: 10 } },
      装备: {
        '甲/乙': { 位置: '身体', 类型: '防具', 品质: '稀有', 标签: ['防御: 12', '减伤: 5%'] },
      },
      背包: {
        '甲/乙': { 数量: 1 },
        替换装: { 类型: '防具', 数量: 1 },
        草叶: { 类型: '植物', 数量: 4 },
      },
      技能: { 甲技: { 类型: '主动', 消耗: '10MP + 5SP' }, 乙技: { 类型: '被动' } },
    });
    expect(unequipPlan(hero, '甲/乙').operations).toContainEqual({
      op: 'replace',
      path: '/主角/生命值/上限/额外',
      value: 0,
    });
  });

  it('进入原卡前拒绝不安全的用户自定义名称', () => {
    const character = player();
    character.inventory[0].name = '__proto__';
    expect(() => buildStartingStat(rules, character, 0)).toThrow('字段名非法');
  });

  it('无目录时沿用角色已记录的消耗、剩余资源和上限加成', () => {
    const character = player(9);
    character.hp -= 9;
    character.maxHpBonus = 10;
    character.maxHp += 10;
    character.skills[0].costText = '5MP + 7SP';
    const hero = row(buildStartingStat(rules, character, 0).主角);
    expect(hero).toMatchObject({
      等级: 9,
      累计经验值: 7440,
      升级所需经验: 11940,
      生命值: { 当前: character.hp, 上限: { _基础: character.maxHp - 10, 额外: 10 } },
      法力值: { 当前: character.mp, 上限: { _基础: character.maxMp, 额外: 0 } },
      体力值: { 当前: character.sp, 上限: { _基础: character.maxSp, 额外: 0 } },
      技能: { 甲技: { 消耗: '5MP + 7SP' } },
    });
  });
});
