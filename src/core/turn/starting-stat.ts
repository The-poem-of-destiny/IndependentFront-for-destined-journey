import { ATTR_EN_TO_CN, type CatalogItem } from '../content/start-catalog';
import type { StartLoadoutInput } from '../content/start-loadout';
import { createDefaultTime, formatGameTime } from '../time/time-system';
import type { CharacterState, InventoryItem, Skill } from '../types/types';
import { formatSkillCost } from '../variables/state-tree-codecs';
import { SKILL_TYPE_LABELS } from '../variables/state-tree-spec';
import { equipmentBonus } from './actions/inventory';
import { row, type Row } from './actions/shared';
import { checkFloorValues } from './floor-backup';
import { normalizeVariables } from './patch';
import type { ReplayRules } from './replay';

// 向导按名称合并数量、保留第一条。原始目录补回归一化时丢失的细分类型和完整消耗。
function byName(entries: CatalogItem[]) {
  const result = new Map<string, CatalogItem>();
  for (const entry of entries) {
    const name = entry.name.trim();
    if (!result.has(name)) result.set(name, entry);
  }
  return result;
}

const statLabels: Record<string, string> = {
  atk: '攻击',
  defense: '防御',
  penetration: '穿透',
  hit: '命中',
  dodge: '闪避',
  dr: '减伤',
};

function fields(entry: InventoryItem | Skill) {
  const tags = [...(entry.tags ?? [])];
  // 自定义装备另填的数值在原卡中与目录装备共用标签。
  if ('stats' in entry) {
    for (const [key, value] of Object.entries(entry.stats ?? {})) {
      const label = statLabels[key] ?? key;
      if (!tags.some((tag) => tag.split(/[:：]/)[0] === label)) {
        tags.push(label + ': ' + value + (key === 'dr' || key === 'penetration' ? '%' : ''));
      }
    }
  }
  return {
    品质: entry.rarity ?? '',
    标签: tags,
    效果: { ...entry.effects },
    描述: entry.description ?? '',
  };
}

function startingInventory(character: CharacterState, loadout?: StartLoadoutInput) {
  const items = byName(loadout ? [...loadout.equipments, ...loadout.items] : []);
  const skills = byName(loadout?.skills ?? []);
  const equipped = new Map<string, Row>();
  const bag = new Map<string, Row>();
  const bonuses = new Map<string, number>();
  for (const item of character.inventory) {
    const slot = item.equippedSlot;
    const catalogType = items.get(item.name)?.type?.trim();
    const value = {
      ...fields(item),
      类型: catalogType || slot || item.type || '',
    };
    // buildStartLoadout 已决定同槽穿戴顺序。同名合并计数包含身上的一件。
    if (slot) {
      equipped.set(item.name, { ...value, 位置: slot });
      for (const [title, text] of Object.entries(value.效果)) {
        const match = equipmentBonus(title, text);
        if (match) bonuses.set(match[1], (bonuses.get(match[1]) ?? 0) + Number(match[2]));
      }
    }
    const count = item.quantity - (slot ? 1 : 0);
    if (count > 0) bag.set(item.name, { ...value, 数量: count });
  }
  return {
    bonuses,
    装备: Object.fromEntries(equipped),
    背包: Object.fromEntries(bag),
    技能: Object.fromEntries(
      character.skills.map((skill) => [
        skill.name,
        {
          ...fields(skill),
          类型: SKILL_TYPE_LABELS[skill.type],
          消耗: skills.get(skill.name)?.consume?.trim() || formatSkillCost(skill),
        },
      ]),
    ),
  };
}

/** 只构造并校验初值。首回合以该值同时作为当前状态和前态，再运行一次原卡自动化。 */
export function buildStartingStat(
  rules: ReplayRules,
  character: CharacterState,
  destinyPoints: number,
  options: { era?: string; loadout?: StartLoadoutInput } = {},
): Row {
  const seed = structuredClone(rules.initial);
  const world = row(seed.世界);
  const { bonuses, ...inventory } = startingInventory(character, options.loadout);
  function resource(name: string, current: number, max: number, extra?: number) {
    // 向导预览只含基础上限。已有明确额外值时不再叠加装备。
    return {
      当前: current,
      上限: { _基础: max - (extra ?? 0), 额外: extra ?? bonuses.get(name) ?? 0 },
    };
  }
  const stat = {
    ...seed,
    世界: {
      ...world,
      时间:
        !options.era && world.时间
          ? world.时间
          : formatGameTime(createDefaultTime(options.era)).replace('-周', '-星期'),
      地点: character.location,
    },
    任务列表: {},
    关系列表: {},
    命运点数: destinyPoints,
    主角: {
      种族: character.race,
      职业: [...character.occupation],
      生命层级: '第' + '一二三四五六七'[character.tier - 1] + '层级/' + character.tierName,
      等级: character.level,
      累计经验值: character.totalExp,
      升级所需经验: character.expToNext,
      属性点: character.freeAttrPoints,
      属性: Object.fromEntries(
        Object.entries(character.attributes).map(([key, value]) => [ATTR_EN_TO_CN[key], value]),
      ),
      生命值: resource('生命值', character.hp, character.maxHp, character.maxHpBonus),
      法力值: resource('法力值', character.mp, character.maxMp, character.maxMpBonus),
      体力值: resource('体力值', character.sp, character.maxSp, character.maxSpBonus),
      金钱: character.money,
      状态效果: {},
      资产: {},
      ...inventory,
    },
  };
  checkFloorValues(stat);
  return normalizeVariables(stat, rules.normalize);
}
