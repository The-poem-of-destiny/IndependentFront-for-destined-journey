import {
  availableCharacterDefinitions,
  characterLoreEntryUid,
} from '@engine/character/character-definitions';
import { TIER_CONFIGS } from '@engine/character/tier-constants';
import { parseAgeHint } from '@engine/character/character-age';
import { row, safeKey, visible, type Row } from '@engine/turn/actions/shared';
import { activeRole, type CreatedRole } from '@engine/turn/creation';
import { withPluginFields } from '@engine/plugins/floor-plugin-fields';
import type { Floor } from '@engine/turn/floor-store';
import { QUALITY_RANK, type CharacterState, type QualityLevel } from '@engine/types/types';
import type { CharacterDefinition } from '@engine/types/types-character';
import { turnHero } from './turn-overview';

function text(value: unknown) {
  return typeof value === 'string' ? value : '';
}

/** 创建向导写入结构化人设，也允许用户改为纯文本。 */
export function getPersona(source?: string): Row {
  try {
    return source ? row(JSON.parse(source)) : {};
  } catch {
    return {};
  }
}

function list(value: unknown) {
  return Array.isArray(value) ? value.map(text).filter(Boolean) : [];
}

function entries(value: unknown) {
  return row(value)._隐藏 ? [] : visible(value);
}

function effects(value: unknown) {
  return Object.fromEntries(
    Object.entries(row(value)).flatMap(([key, value]) =>
      safeKey(key) && typeof value === 'string' ? [[key, value]] : [],
    ),
  );
}

function detail(name: string, item: Row) {
  const quality = text(item.品质);
  return {
    name,
    description: text(item.描述),
    rarity: Object.prototype.hasOwnProperty.call(QUALITY_RANK, quality)
      ? (quality as QualityLevel)
      : undefined,
    effects: effects(item.效果),
    tags: list(item.标签),
  };
}

function ascension(value: unknown): CharacterState['ascension'] {
  const data = row(value);
  const track = (value: unknown) =>
    entries(value).map(({ name, item }) => {
      // 原卡三种登神条目都是「词条名 → 描述」，没有独立的效果数组。
      const { 描述, 消耗, ...rest } = item;
      const effectDescriptions = effects(rest);
      return {
        name,
        description: text(描述),
        costDescription: text(消耗),
        effects: Object.values(effectDescriptions),
        effectDescriptions,
      };
    });
  return {
    enabled: data.是否开启 === true,
    elements: track(data.要素),
    authority: track(data.权能),
    law: track(data.法则),
    deityPosition: text(data.神位),
    divineKingdom: { name: text(row(data.神国).名称), description: text(row(data.神国).描述) },
  };
}

/** 楼层和原卡人物面板共用同一份装备、背包、技能与登神资料展示规则。 */
export function floorLoadout(
  person: Row,
): Pick<CharacterState, 'ascension' | 'skills' | 'inventory'> {
  return {
    ascension: ascension(person.登神长阶),
    skills: entries(person.技能).map(({ name, item }) => ({
      ...detail(name, item),
      type: item.类型 === '被动' ? 'passive' : 'active',
      costText: text(item.消耗),
    })),
    inventory: [
      ...entries(person.背包).map(({ name, item }) => ({
        ...detail(name, item),
        type: text(item.类型),
        quantity: Number(item.数量),
      })),
      ...entries(person.装备).map(({ name, item }) => ({
        ...detail(name, item),
        type: text(item.类型),
        quantity: 1,
        equippedSlot: text(item.位置) || '未指定',
      })),
    ],
  };
}

/** 只读展示投影。姓名和物品名保留原卡键，写入时按所属分区直接操作楼层副本。 */
export function floorCharacters(active: Floor, creation = active.data.creation) {
  const { stat } = active.data;
  const location = text(row(stat.世界).地点);
  const definitions = selectedDefinitions(creation);
  const persona = row(getPersona(activeRole(creation, active.data.runtime.meta)?.persona).玩家角色);
  function project(name: string, person: Row, player: boolean): CharacterState {
    const base = turnHero({ ...active.data, stat: { 主角: person } }, text);
    const tierName = base.tierName.split('/').pop()?.trim() ?? '';
    const definition = player ? undefined : definitions.get(name);
    const profile = definition?.profile;
    const original = player ? persona : {};
    const age = parseAgeHint(
      player ? { age: original.初始年龄, birthday: original.生日 } : definition,
      true,
    );
    const present = player || person.在场 === true;
    return withPluginFields(active.data.runtime.meta, {
      saveId: active.saveId,
      id: player ? 'player' : 'npc:' + name,
      type: player ? 'player' : 'npc',
      name,
      definition,
      ...profile,
      race: base.race || profile?.race || '',
      identity: list(person.身份 ?? original.身份 ?? profile?.identity),
      gender: text(original.性别) || profile?.gender,
      ageAnchor:
        age.age === undefined
          ? undefined
          : {
              startAge: age.age,
              month: age.birthday?.month ?? 1,
              day: age.birthday?.day ?? 1,
            },
      occupation: base.occupation,
      tierName,
      tier: TIER_CONFIGS.find((tier) => tier.name === tierName)?.tier ?? 0,
      level: base.level ?? 1,
      totalExp: base.totalExp ?? 0,
      expToNext: base.expMax ?? 0,
      attributes: {
        str: base.attributes.str ?? 0,
        dex: base.attributes.dex ?? 0,
        con: base.attributes.con ?? 0,
        int: base.attributes.int ?? 0,
        spi: base.attributes.spi ?? 0,
      },
      freeAttrPoints: base.freeAttrPoints ?? 0,
      hp: base.hp ?? 0,
      maxHp: base.maxHp ?? 0,
      mp: base.mp ?? 0,
      maxMp: base.maxMp ?? 0,
      sp: base.sp ?? 0,
      maxSp: base.maxSp ?? 0,
      ...floorLoadout(person),
      statusEffects: base.statusEffects.map((effect) => ({
        ...effect,
        category:
          effect.category === '增益' || effect.category === '减益' ? effect.category : '特殊',
        stacks: effect.stacks ?? 1,
        remainingTime: null,
        timeUnit: '回合',
        effects: {},
      })),
      money: base.money ?? 0,
      location: text(person.地点) || (present ? location : ''),
      present,
      adventurerRank: text(person.冒险者等级),
      currentAction: text(person.当前行动),
      appearance: text(person.外貌 ?? original.外貌) || profile?.appearance,
      outfit: text(person.着装) || profile?.outfit,
      background: text(person.背景故事 ?? original.背景) || profile?.background,
      personality: text(person.性格 ?? original.性格) || profile?.personality,
      thoughts: text(person.心里话),
      customFields: { ...age, likes: text(person.喜爱), tags: list(person.标签) },
    });
  }
  const hero = row(stat.主角);
  const player = project(creation?.name || text(hero.姓名) || '主角', hero, true);
  const npcs = entries(stat.关系列表).map(({ name, item }) => project(name, item, false));
  return { player, characters: [player, ...npcs] };
}

function selectedDefinitions(creation?: CreatedRole) {
  const selected = new Map<string, CharacterDefinition>();
  if (!creation?.characters.length) return selected;
  const ids = new Set(creation.characters.map(({ uid }) => uid));
  for (const definition of availableCharacterDefinitions([], true)) {
    if (ids.has(characterLoreEntryUid(definition) ?? definition.id))
      selected.set(definition.name, definition);
  }
  return selected;
}
