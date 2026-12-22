import { performAttackCheck, runDamagePipeline } from '../../combat/combat-damage';
import { createEjsRng } from '../../ejs/ejs-rng';
import { normalizeSlot } from '../../content/field-enums';
import { integer, key, lookup, row, type Edit, type Plan, type Row } from './shared';
import { equipmentBonus } from './inventory';

/** 暂停独立战斗。新攻击交给原卡叙事和变量更新，历史结果仍可回看。 */
export const LOCAL_COMBAT_ENABLED: boolean = false;

function tier(actor: Row) {
  const level = /^第([一二三四五六七])层级(?:\/|$)/.exec(String(actor.生命层级));
  if (!level) throw new Error('无法核对参战者生命层级');
  return '一二三四五六七'.indexOf(level[1]) + 1;
}

function tagNumber(labels: unknown, name: string) {
  if (!Array.isArray(labels)) return;
  const matches = labels.filter((x) => typeof x === 'string' && x.split(/[:：]/)[0] === name);
  if (!matches.length) return;
  if (matches.length > 1 || !/^.+[:：]\s*\d+$/.test(matches[0]))
    throw new Error('无法核对' + name + '标签');
  return integer(Number(matches[0].split(/[:：]/)[1]));
}

function tagsOf(item: Row): string[] {
  if (item.标签 === undefined) return [];
  if (!Array.isArray(item.标签) || !item.标签.every((x) => typeof x === 'string'))
    throw new Error('标签格式不完整');
  return item.标签;
}

function fields(value: unknown): Row {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('战斗数据缺失');
  return row(value);
}

// 原卡 105420、388333：命中和闪避分别取最高项，属性检定加总，伤害百分比乘算。
// 只接受完整、无条件的词条。条件句中的数字不能当作常驻效果。
function modifiers(actor: Row, active?: Row) {
  let hit: number | undefined;
  let dodge: number | undefined;
  let penetration: number | undefined;
  let reduction = 0;
  let multiplier = 1;
  let weapon = 0;
  let armor = 0;
  const checks = new Map<string, number>();
  const ascension = row(actor.登神长阶);
  if (
    ['要素', '权能', '法则'].some((k) => Object.keys(row(ascension[k])).length) ||
    ascension.神位 ||
    row(ascension.神国).名称
  )
    throw new Error('登神能力需要单独判定');

  function modifier(text: string) {
    const value = text.replace(/\s+/g, '').replace(/。$/, '');
    const check = /^(命中|闪避|力量检定|敏捷检定|体质检定|智力检定|精神检定)[:：]?([+-]?\d+)$/.exec(
      value,
    );
    if (check) {
      const n = integer(Number(check[2]));
      if (check[1] === '命中') hit = Math.max(hit ?? n, n);
      else if (check[1] === '闪避') dodge = Math.max(dodge ?? n, n);
      else {
        const attr = check[1].slice(0, 2);
        checks.set(attr, integer((checks.get(attr) ?? 0) + n));
      }
      return true;
    }
    const percent =
      /^(防御穿透|护甲穿透|穿透|物理伤害减免|物理减伤|伤害减免|减伤|物理伤害增幅|伤害增幅)[:：]?\+?(\d+(?:\.\d+)?)%$/.exec(
        value,
      );
    if (!percent) return false;
    const rate = Number(percent[2]) / 100;
    if (rate > 1) throw new Error('百分比超出支持范围');
    if (percent[1].endsWith('穿透')) {
      if (penetration !== undefined) throw new Error('多重穿透需要单独判定');
      penetration = rate;
    } else if (percent[1].endsWith('增幅')) multiplier *= 1 + rate;
    else reduction += (1 - reduction) * rate;
    return true;
  }

  function effects(item: Row, source: '装备' | '被动' | '主动') {
    const values = Object.entries(fields(item.效果));
    let physical = 0;
    let applied = 0;
    for (const [title, text] of values) {
      if (typeof text !== 'string' || !text.trim()) throw new Error('效果内容缺失');
      if (/条件|每次|首次|触发|持续|附加|濒死|低于|高于|时$|后$/.test(title))
        throw new Error('条件效果需要单独判定');
      if (source === '主动' && /^(?:造成)?物理伤害[。]?$/.test(text)) {
        physical++;
        continue;
      }
      if (source === '装备' && equipmentBonus(title, text)) continue;
      if (!modifier(text) && !modifier(title + ':' + text))
        throw new Error('存在未支持的' + source + '效果');
      applied++;
    }
    for (const label of tagsOf(item)) {
      if (modifier(label)) {
        applied++;
        continue;
      }
      if (source === '主动' && /^(力量|敏捷|体质|智力|精神|单体|伤害|威力[:：]\s*\d+)$/.test(label))
        continue;
      if (source === '装备' && /^(?:(攻击|防御)[:：]\s*\d+|徽记[:：].+)$/.test(label)) continue;
      if (
        source === '主动' ||
        /[0-9%％+-]|命中|闪避|穿透|减免|减伤|增幅|免疫|反击|连击|多段|护盾|检定|格挡|无敌|附加|上限/.test(
          label,
        )
      )
        throw new Error('存在未支持的' + source + '标签');
    }
    if (source === '主动' && physical !== 1) throw new Error('仅支持单段物理伤害');
    if (source === '被动' && !applied) throw new Error('被动技能缺少明确修正值');
  }
  const occupied = new Set<string>();
  for (const raw of Object.values(fields(actor.装备))) {
    const item = fields(raw);
    const slot = normalizeSlot(String(item.位置));
    if (!slot || occupied.has(slot)) throw new Error('装备位置不明确或冲突');
    occupied.add(slot);
    const attack = tagNumber(tagsOf(item), '攻击');
    const defense = tagNumber(tagsOf(item), '防御');
    if (slot === '武器') {
      if (!attack) throw new Error('武器缺少有效的攻击数值');
      weapon = attack;
    } else if (attack !== undefined) throw new Error('副武器或额外攻击需要单独判定');
    if (slot === '身体') {
      if (!defense) throw new Error('防具缺少有效的防御数值');
      armor = defense;
    } else if (slot === '副手' && (/盾/.test(String(item.类型)) || defense !== undefined))
      throw new Error('盾牌格挡需要单独判定');
    effects(item, '装备');
  }
  for (const raw of Object.values(fields(actor.技能))) {
    const entry = fields(raw);
    if (entry.类型 === '被动') effects(entry, '被动');
    else if (entry.类型 !== '主动') throw new Error('技能类型不明确');
  }
  if (active) effects(active, '主动');
  return {
    weapon,
    armor,
    hit: hit ?? 0,
    dodge: dodge ?? 0,
    penetration: penetration ?? 0,
    dr: reduction,
    multiplier: multiplier - 1,
    attribute: (name: string) => integer(integer(row(actor.属性)[name]) + (checks.get(name) ?? 0)),
  };
}

// 只接管原卡的单次常规打击。复杂技能、状态与意图交回叙事，不能截取其中一部分当作完整结算。
export function attackPlan(stat: Row, target: string, skill: string | null, seed: number): Plan {
  try {
    return strike(stat, target, skill, seed);
  } catch (error) {
    throw new Error(
      (error instanceof Error ? error.message : '无法核对战斗数据') +
        '。未结算攻击，请在行动输入框描述战斗，由叙事处理。',
    );
  }
}

function strike(stat: Row, target: string, skill: string | null, seed: number): Plan {
  const hero = row(stat.主角);
  const enemy = lookup(stat.关系列表, target);
  const hp = integer(row(enemy.生命值).当前);
  if (enemy.在场 !== true || hp <= 0 || integer(row(hero.生命值).当前) <= 0)
    throw new Error('参战者不在场或已倒下');
  if ([hero, enemy].some((x) => Object.keys(row(x.状态效果)).length))
    throw new Error('存在状态效果');
  const attackerTier = tier(hero);
  const defenderTier = tier(enemy);
  const operations: Edit[] = [];
  let power = 20;
  let attr = '力量';
  let costText = '';
  const entry = skill ? lookup(hero.技能, skill) : undefined;
  if (entry) {
    const cost = /^攻击[:：]\s*(\d+)\s*(MP|SP)$/.exec(String(entry.消耗));
    const tags = tagsOf(entry);
    const attributes = tags.filter((x) => ['力量', '敏捷', '体质', '智力', '精神'].includes(x));
    const strength = tagNumber(tags, '威力');
    if (
      entry.类型 !== '主动' ||
      !cost ||
      !strength ||
      attributes.length !== 1 ||
      !tags.includes('单体') ||
      !tags.includes('伤害')
    )
      throw new Error('仅支持单体单段物理攻击技');
    power = strength;
    attr = attributes[0];
    const resource = cost[2] === 'MP' ? '法力值' : '体力值';
    const left = integer(row(hero[resource]).当前) - integer(+cost[1]);
    if (left < 0) throw new Error(resource + '不足');
    operations.push({ op: 'replace', path: '/主角/' + resource + '/当前', value: left });
    costText = '，消耗 ' + cost[1] + cost[2];
  }
  const attacker = modifiers(hero, entry);
  const defender = modifiers(enemy);
  const rng = createEjsRng('attack#' + seed);
  const check = performAttackCheck({
    attackerTier,
    defenderTier,
    hitBonus: attacker.hit,
    defenderDodge: defender.dodge,
    dodgeNegated: attackerTier > defenderTier + 1,
    rolls: attackerTier === defenderTier ? [rng.int(1, 20)] : [rng.int(1, 20), rng.int(1, 20)],
  });
  const result = runDamagePipeline({
    attackerTier,
    relevantAttribute: attacker.attribute(attr),
    skillPower: power,
    weaponAtk: attacker.weapon,
    defenderDefense: defender.armor,
    defenderAttributes: {
      str: defender.attribute('力量'),
      dex: defender.attribute('敏捷'),
      con: defender.attribute('体质'),
      int: defender.attribute('智力'),
      spi: defender.attribute('精神'),
    },
    damageType: '物理',
    ratingCoefficient: check.rating.coefficient,
    intentionCoefficient: 1,
    multiHitCount: 1,
    penetrationRate: attacker.penetration,
    drRate: defender.dr,
    modifiers: { damageMultiplier: attacker.multiplier },
    isClusterTarget: false,
    currentHp: hp,
  });
  const damage = Math.min(hp, Math.max(0, integer(result.finalDamage)));
  const path = '/关系列表/' + key(target) + '/生命值/当前';
  if (damage > 0) operations.push({ op: 'replace', path, value: hp - damage });
  return {
    text:
      '对' +
      target +
      '发动' +
      (skill ?? '普通攻击') +
      '，掷骰 ' +
      check.diceRolls.join('/') +
      '，命中 ' +
      check.hitBonus +
      '，闪避 ' +
      check.effectiveDodge +
      '，检定 ' +
      check.checkValue +
      '（' +
      check.rating.level +
      '），生命值 ' +
      hp +
      ' → ' +
      (hp - damage) +
      costText,
    operations,
  };
}
