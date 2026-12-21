import { TIER_CONFIGS } from '@engine/character/tier-constants';
import { normalizeItemType } from '@engine/content/field-enums';
import { parseGameTime } from '@engine/time/time-system';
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

export function turnScene({ stat }: FloorData, filter: Filter) {
  const text = textOf(filter);
  const world = row(stat.世界);
  const clock = text(world.时间);
  // 原卡允许单位数月、日、小时及「星期天」，沿用游戏已有的日期格式化和时段划分。
  const date = parseGameTime(
    clock
      .replace('星期天', '周日')
      .replace('星期', '周')
      .replace(/-(\d)(?=月|日|:)/g, '-0$1'),
  );
  const time =
    date &&
    date.month >= 1 &&
    date.month <= 12 &&
    date.day >= 1 &&
    date.day <= 31 &&
    date.hour < 24 &&
    date.minute < 60
      ? date
      : null;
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
  // 原卡新闻是按栏目组织的快照，没有旧档的已读标志或持久化操作。
  const news = entries(stat.新闻).flatMap(({ name, item }) =>
    strings(item, text).map(([title, content]) => ({
      id: JSON.stringify([name, title]),
      category: text(name),
      title,
      content,
      read: true,
    })),
  );
  return {
    clock,
    time,
    location: text(world.地点),
    weather: text(world.天气),
    people,
    quests,
    news,
  };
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
  const userName = text(user).trim();
  return {
    name: safeKey(userName) && !/^\{\{user\}\}$/i.test(userName) ? userName : '',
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
