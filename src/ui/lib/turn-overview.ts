import { TIER_CONFIGS } from '@engine/character/tier-constants';
import { normalizeItemType, RARITY_LEVELS } from '@engine/content/field-enums';
import { floorTime } from '@engine/turn/floor-context';
import { row, safeKey, visible } from '@engine/turn/actions/shared';
import type { FloorData } from '@engine/turn/floor-store';
import type { Quest } from '@engine/types/types';

// 仅投影当前楼的可见字段，既不构造旧档，也不把整行或运行时记录交给界面。
type Filter = (text: string) => string;
function textOf(filter: Filter) {
  return (value: unknown) => (typeof value === 'string' ? filter(value) : '');
}

function numeric(value: unknown) {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function entries(value: unknown) {
  const record = row(value);
  return record._隐藏 ? [] : visible(record);
}

function strings(value: unknown, text: Filter) {
  const record = row(value);
  if (record._隐藏) return [];
  return Object.entries(record).flatMap(([key, val]) => {
    if (!safeKey(key) || typeof val !== 'string') return [];
    const content = text(val).trim();
    return content ? [[text(key), content] as const] : [];
  });
}

function tierName(value: string) {
  return value.split('/').pop()?.trim() ?? '';
}

export function turnSetting({ stat }: FloorData, filter: Filter) {
  const text = textOf(filter);
  const world = row(stat.世界);
  const clock = text(world.时间);
  return { clock, time: floorTime(clock), location: text(world.地点), weather: text(world.天气) };
}

export function turnScene(data: FloorData, filter: Filter, readNews?: unknown) {
  const { stat, runtime } = data;
  const text = textOf(filter);
  const people = entries(stat.关系列表).flatMap(({ name, item }) => {
    if (item.在场 !== true) return [];
    const tier = tierName(text(item.生命层级));
    return [
      {
        id: name,
        name: text(name),
        tierName: tier,
        tier: TIER_CONFIGS.find((cfg) => cfg.name === tier)?.tier,
        level: numeric(item.等级),
        affection: numeric(item.好感度),
        thought: text(item.心里话),
      },
    ];
  });
  const quests: Record<string, Quest> = Object.fromEntries(
    entries(stat.任务列表).map(({ name, item }) => [
      text(name),
      {
        status: text(item.状态),
        priority: item.关注度 === '高' || item.关注度 === '低' ? item.关注度 : '中',
        progress: text(item.进展),
        detail: text(item.详情),
        objective: text(item.目标),
        reward: text(item.奖励),
      },
    ]),
  );
  // 同一栏目经常复用标题，正文变动时重新提示；已读记录单独保存在本存档的标记中。
  const news = [stat.新闻, row(runtime?.meta).pluginNews].flatMap((source, index) =>
    entries(source).flatMap(({ name, item }) =>
      strings(item, text).map(([title, content]) => {
        const id = JSON.stringify(index === 0 ? [name, title] : ['plugin', name, title]);
        return { id, category: text(name), title, content, read: row(readNews)[id] === content };
      }),
    ),
  );
  return {
    ...turnSetting(data, filter),
    people,
    quests,
    news,
  };
}

export interface SceneAsset {
  id: string;
  name: string;
  hidden: boolean;
  type: string;
  quality: string;
  location: string;
  settlement: string;
  space: string;
  description: string;
  tags: string[];
  contents: {
    id: string;
    name: string;
    quality: string;
    quantity?: number;
    space: string;
    description: string;
    tags: string[];
    effects: (readonly [string, string])[];
  }[];
}
export type AssetEditDraft = SceneAsset;

/** 原卡持有物页允许玩家找回主动隐藏的独立资产，内部资产仍按可见性过滤。 */
export function turnAssets({ stat }: Pick<FloorData, 'stat'>, filter: Filter): SceneAsset[] {
  const text = textOf(filter);
  const hero = row(stat.主角);
  const assets = row(hero.资产);
  if (hero._隐藏 || assets._隐藏) return [];
  const tags = (value: unknown) => (Array.isArray(value) ? value.map(text).filter(Boolean) : []);
  const rank = (quality: string) => RARITY_LEVELS.findIndex((q) => q === quality);
  return Object.entries(assets)
    .flatMap(([name, value]) => {
      if (!safeKey(name) || !value || typeof value !== 'object' || Array.isArray(value)) return [];
      const item = row(value);
      if (item._隐藏 && item._隐藏 !== true) return [];
      return [
        {
          id: name,
          name: text(name),
          hidden: item._隐藏 === true,
          type: text(item.类型),
          quality: text(item.品质),
          location: text(item.位置),
          settlement: text(item.结算),
          space: text(item.总空间),
          description: text(item.描述),
          tags: tags(item.标签),
          contents: entries(item.内部资产).map(({ name, item }) => ({
            id: name,
            name: text(name),
            quality: text(item.品质),
            quantity: numeric(item.数量),
            space: text(item.总占用空间),
            description: text(item.描述),
            tags: tags(item.标签),
            effects: strings(item.效果, text),
          })),
        },
      ];
    })
    .sort(
      (a, b) =>
        rank(b.quality) - rank(a.quality) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0),
    );
}

function resource(value: unknown) {
  const data = row(value);
  const max = row(data.上限);
  const base = numeric(max._基础);
  const bonus = numeric(max.额外);
  return {
    current: numeric(data.当前),
    max: base !== undefined && bonus !== undefined ? Math.max(0, base + bonus) : undefined,
  };
}

export function turnHero({ stat }: FloorData, filter: Filter, user?: string) {
  const text = textOf(filter);
  const hero = row(stat.主角);
  const hp = resource(hero.生命值);
  const mp = resource(hero.法力值);
  const sp = resource(hero.体力值);
  const stats = row(hero.属性);
  const pickName = (candidate: unknown) => {
    const raw = text(candidate);
    const trimmed = raw.trim();
    return trimmed && safeKey(trimmed) && !/^\{\{user\}\}$/i.test(trimmed) ? raw : '';
  };
  return {
    name: pickName(user) || pickName(hero.姓名),
    race: text(hero.种族),
    occupation: Array.isArray(hero.职业) ? hero.职业.map(text).filter(Boolean) : [],
    tierName: text(hero.生命层级),
    level: numeric(hero.等级),
    totalExp: numeric(hero.累计经验值),
    expMax: hero.升级所需经验 === 'MAX' ? null : numeric(hero.升级所需经验),
    money: numeric(hero.金钱),
    fp: numeric(stat.命运点数),
    freeAttrPoints: numeric(hero.属性点),
    attributes: {
      str: numeric(stats.力量),
      dex: numeric(stats.敏捷),
      con: numeric(stats.体质),
      int: numeric(stats.智力),
      spi: numeric(stats.精神),
    },
    hp: hp.current,
    maxHp: hp.max,
    mp: mp.current,
    maxMp: mp.max,
    sp: sp.current,
    maxSp: sp.max,
    statusEffects: entries(hero.状态效果).map(({ name, item }) => ({
      name: text(name),
      category: text(item.类型),
      description: text(item.效果),
      stacks: numeric(item.层数),
      durationText: text(item.剩余时间),
      source: text(item.来源),
    })),
  };
}

export function turnHoldings(
  { stat }: FloorData,
  tab: 'equipment' | 'bag' | 'consumable' | 'skills',
  filter: Filter,
) {
  const text = textOf(filter);
  const section = tab === 'equipment' ? '装备' : tab === 'skills' ? '技能' : '背包';
  return entries(row(stat.主角)[section]).flatMap(({ name, item }) => {
    const type = text(item.类型);
    if (section === '背包' && (normalizeItemType(type) === '消耗品') !== (tab === 'consumable'))
      return [];
    const quantity = section === '背包' ? numeric(item.数量) : undefined;
    const meta = ['品质', '类型', '消耗'].flatMap((label) => {
      const value = text(item[label]);
      return value ? [{ label, value }] : [];
    });
    return [
      {
        name: text(name),
        tag: section === '装备' ? text(item.位置) : type,
        trail: quantity == null ? undefined : '×' + quantity,
        description: text(item.描述),
        meta,
        effects: Object.fromEntries(strings(item.效果, text)),
      },
    ];
  });
}
