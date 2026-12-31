import { QUALITY_RANK, type CharacterState, type QualityLevel } from '../types/types';
import { row, safeKey, visible, type Row } from './actions/shared';

function text(value: unknown) {
  return typeof value === 'string' ? value : '';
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
      ...entries(person.背包).map(({ name, item }) => {
        const rawQty =
          item.数量 === undefined || item.数量 === null || item.数量 === '' ? 1 : Number(item.数量);
        return {
          ...detail(name, item),
          type: text(item.类型),
          quantity: Number.isFinite(rawQty) ? rawQty : 1,
        };
      }),
      ...entries(person.装备).map(({ name, item }) => ({
        ...detail(name, item),
        type: text(item.类型),
        quantity: 1,
        equippedSlot: text(item.位置) || '未指定',
      })),
    ],
  };
}
