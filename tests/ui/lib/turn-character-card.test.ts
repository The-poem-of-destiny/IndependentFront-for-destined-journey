import { describe, expect, it } from 'vitest';
import { parseTurnCharacterCard, cardCharacter } from '@ui/lib/turn-character-card';

const panel = `姓名: 霜月
生命层级: 第四层级
等级: 16
种族: 龙裔
身份: 游侠, 『北风』
职业: [剑士, 斥候]
性格: |
  沉稳。
  不喜争辩。
喜爱: 清茶
外貌特质: 银发
衣物装饰: 青衣
背景故事: |
  几年前离开了山谷。
登场台词: 雨停了。
属性:
  力量: 5 + 3 + 4 = 12
  敏捷: 14
  体质: 5 + 3 + 2 ＝ 10
  智力: 8
  精神: 11
资源:
  HP: 10055
  MP: 14250
  SP: 19500
技能:
  - 名称: 镜步
    品质: 史诗
    类型: 主动
    消耗: 180 SP
    标签: [敏捷][单体][身法]
    效果: |
      [踏霜]: 侧移。
      镜影：留下残影，持续一回合。
    描述: 如影随形。
  - 名称: 晨露
    类型: 被动技能
    效果: 恢复体力
装备:
  - 名称: 玄铁剑
    品质: 稀有
    类型: 武器
    标签: [攻击: 23][冰霜]
    位置: 主手
    效果:
      霜锋: 命中后凝霜。
道具:
  - 名称: 草药
    数量: 2
    类型: 消耗品
登神长阶:
  要素:
    - 名称: 冰霜
      效果: |
        冻结水汽
  神位: 冬神
  神国:
    名称: 雪原
    描述: 长年飘雪。`;

describe('原卡 char_info 的只读投影', () => {
  it('读取原卡分层、档案、属性等式结果和资源', () => {
    const card = parseTurnCharacterCard(panel);
    expect(card).toMatchObject({
      name: '霜月',
      race: '龙裔',
      identity: ['游侠', '『北风』'],
      occupation: ['剑士', '斥候'],
      tier: 4,
      tierName: '史诗',
      level: 16,
      hp: 10055,
      mp: 14250,
      sp: 19500,
      attributes: { str: 12, dex: 14, con: 10, int: 8, spi: 11 },
      personality: '沉稳。\n不喜争辩。',
      likes: '清茶',
      appearance: '银发',
      outfit: '青衣',
      background: '几年前离开了山谷。',
      entranceQuote: '雨停了。',
    });
  });

  it('连续方括号标签不破坏 YAML，显式保留技能消耗、效果、装备与登神词条', () => {
    const card = parseTurnCharacterCard(panel)!;
    expect(card.skills).toMatchObject([
      {
        name: '镜步',
        rarity: '史诗',
        type: 'active',
        costText: '180 SP',
        tags: ['敏捷', '单体', '身法'],
        effects: { 踏霜: '侧移。', 镜影: '留下残影，持续一回合。' },
        description: '如影随形。',
      },
      { name: '晨露', type: 'passive', effects: { 描述: '恢复体力' } },
    ]);
    expect(card.inventory).toMatchObject([
      { name: '草药', quantity: 2, type: '消耗品' },
      {
        name: '玄铁剑',
        rarity: '稀有',
        tags: ['攻击: 23', '冰霜'],
        equippedSlot: '主手',
        effects: { 霜锋: '命中后凝霜。' },
      },
    ]);
    expect(card.ascension).toMatchObject({
      enabled: true,
      elements: [{ name: '冰霜', effects: ['冻结水汽'] }],
      deityPosition: '冬神',
      divineKingdom: { name: '雪原', description: '长年飘雪。' },
    });
  });

  it.each(['攻击: 500MP与SP', '动作: 150MP', '攻击/动作: 30 MP', '[攻击: 15MP]'])(
    '原卡消耗「%s」按整行文字读取，技能清单前的括注不影响登场',
    (cost) => {
      const source = [
        '姓名: 霜月',
        '技能: (保留原有技能，新增要素)',
        '  - 名称: 镜步',
        '    消耗: ' + cost,
        '    效果: |',
        '      消耗: 动作: 10 MP',
      ].join('\n');
      expect(parseTurnCharacterCard(source)?.skills).toMatchObject([
        { name: '镜步', costText: cost, effects: { 消耗: '动作: 10 MP' } },
      ]);
    },
  );

  it('中文冒号、名称别名、层级全称、顶层法则和映射式技能也能显示', () => {
    const card = parseTurnCharacterCard(`名字： 甲
生命层级：第六层级/神话
技能:
  回旋:
    消耗: 20 MP
    标签: [风, 远程]
法则:
  - 名称: 风
    主动·回风: |
      逆转风向。
    描述: 风的方向。`)!;
    expect(card).toMatchObject({
      name: '甲',
      tier: 6,
      tierName: '神话',
      skills: [{ name: '回旋', costText: '20 MP', tags: ['风', '远程'] }],
    });
    expect(card.ascension.law[0]).toMatchObject({
      name: '风',
      effectDescriptions: { '主动·回风': '逆转风向。' },
      description: '风的方向。',
    });
  });

  it('未知数值与零分开，历史登场卡不借用同名角色后续的技能或数值', () => {
    const sparse = parseTurnCharacterCard(
      '名称：霜月\n资源:\n  HP: 0\n  MP: 未知\n属性:\n  力量: 3 + 1\n  精神: 0',
    )!;
    expect(sparse.hp).toBe(0);
    expect(sparse.mp).toBeUndefined();
    expect(sparse.attributes.str).toBeUndefined();
    expect(sparse.attributes.spi).toBe(0);
    expect(sparse.level).toBeUndefined();
    const base = cardCharacter(parseTurnCharacterCard(panel)!);
    expect(cardCharacter(sparse)).toMatchObject({
      name: '霜月',
      hp: 0,
      mp: 0,
      attributes: { str: 0, spi: 0 },
      skills: [],
    });
    expect(base.hp).toBe(10055);
  });
  it.each([
    '',
    '技能:\n  - 名称: 隐藏',
    '姓名: constructor',
    '姓名: <甲>',
    '姓名: 甲\n姓名: 乙',
    '姓名: !x 甲',
    '姓名: 甲\n属性: &a {力量: 10}\n资源: *a',
    '姓名: 甲\n技能: [',
    '姓名: 甲\n性格: ' + '文'.repeat(65536),
  ])('拒绝无效、不可信或超长面板 %#', (source) => {
    expect(parseTurnCharacterCard(source)).toBeNull();
  });
  it('忽略隐藏和危险键，不向效果或背包投影', () => {
    const card = parseTurnCharacterCard(
      '姓名: 乙\n技能:\n  - 名称: constructor\n  - 名称: 甲\n    效果: |\n      __proto__: 禁止\n      正常: 生效\n道具:\n  - 名称: 丁\n    _隐藏: true',
    )!;
    expect(card.skills).toHaveLength(1);
    expect(card.skills[0].effects).toEqual({ 正常: '生效' });
    expect(card.inventory).toEqual([]);
  });
});
