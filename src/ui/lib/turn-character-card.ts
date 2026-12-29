import { parseDocument } from 'yaml';
import { TIER_CONFIGS } from '@engine/character/tier-constants';
import { row, safeKey, visible, type Row } from '@engine/turn/actions/shared';
import type { CharacterState } from '@engine/types/types';
import { floorLoadout } from './floor-characters';

/** 独立于楼层状态的只读面板。原卡允许省略值，不能把缺项当作零。 */
export interface TurnCharacterCard extends ReturnType<typeof floorLoadout> {
  name: string;
  race: string;
  identity: string[];
  occupation: string[];
  tier?: number;
  tierName: string;
  level?: number;
  attributes: Partial<CharacterState['attributes']>;
  hp?: number;
  mp?: number;
  sp?: number;
  money?: number;
  personality: string;
  appearance: string;
  outfit: string;
  background: string;
  likes: string;
  entranceQuote: string;
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function list(value: unknown): string[] {
  if (Array.isArray(value)) return value.map(text).filter(Boolean);
  return text(value)
    .split(/[,;|，；、]/)
    .map(text)
    .filter(Boolean);
}

function numeric(value: unknown) {
  const raw = text(value);
  if (!/^\d+$/.test(raw)) return undefined;
  const n = Number(raw);
  return Number.isSafeInteger(n) ? n : undefined;
}

function total(value: unknown) {
  // 原卡提供的是「基础 + 层级 + 分配 = 总值」，只读结果，不执行算式。
  const raw = text(value);
  return numeric(raw.slice(Math.max(raw.lastIndexOf('='), raw.lastIndexOf('＝')) + 1));
}

function tierOf(value: unknown) {
  const label = text(value);
  const match = /^第([一二三四五六七1-7])层级/.exec(label);
  const number = match && (Number(match[1]) || '一二三四五六七'.indexOf(match[1]) + 1);
  return TIER_CONFIGS.find((t) => t.tier === number || t.name === label);
}

/** 兼容原卡的中文冒号、连续标签和技能写法。不改写 | 内文。 */
function prepare(source: string) {
  let blockIndent = -1;
  return source.replace(/^([ \t]*)(.*)$/gm, (line: string, indent: string, rest: string) => {
    if (!rest || (indent.length > blockIndent && blockIndent >= 0)) return line;
    blockIndent = -1;
    const field = /^(-\s+)?([\p{Script=Han}A-Z·]{1,40})[ \t]*[:：][ \t]*(.*)$/u.exec(rest);
    if (!field) return line;
    const [, dash, key, value] = field;
    if (/^[|>][-+]?$/.test(value)) blockIndent = indent.length + (dash?.length ?? 0);
    // 「消耗: 攻击: 150SP」的第二个冒号属于说明文字，带方括号时也不是 YAML 映射。
    if (key === '消耗' && /^\[?(?:攻击(?:\/动作)?|动作)\s*[:：]/.test(value)) {
      return indent + (dash ?? '') + key + ': ' + JSON.stringify(value);
    }
    // 模型偶尔在清单标题后保留括注，下面的条目仍按列表读取。
    if (!dash && /^(技能|装备|道具)$/.test(key) && /^[（(].*[)）]$/.test(value)) {
      return indent + key + ':';
    }
    const tags = key === '标签' && /^\[[^\]]*\](?:\s*\[[^\]]*\])*$/.test(value);
    return (
      indent +
      (dash ?? '') +
      key +
      ': ' +
      (tags && (value.includes(':') || /\]\s*\[/.test(value))
        ? JSON.stringify(value.slice(1, -1).split(/\]\s*\[/))
        : value)
    );
  });
}

function effectMap(value: unknown) {
  if (!Array.isArray(value) && typeof value !== 'string') return row(value);
  const pairs: [string, string][] = [];
  const plain: string[] = [];
  for (const line of Array.isArray(value) ? value.map(text) : value.split('\n')) {
    const i = line.search(/[:：]/);
    if (i > 0) {
      const name = line
        .slice(0, i)
        .trim()
        .replace(/^\[(.*)\]$/, '$1');
      if (safeKey(name)) pairs.push([name, line.slice(i + 1).trim()]);
    } else if (line.trim()) plain.push(line.trim());
  }
  if (plain.length) pairs.push(['描述', plain.join('\n')]);
  return Object.fromEntries(pairs);
}

// char_info 以「- 名称: …」列举，MVU 则按名称索引，统一后复用楼层的查看器投影。
function keyed(value: unknown, divine = false) {
  const entries = Array.isArray(value)
    ? value.map(row).map((item) => ({ name: text(item.名称 ?? item.名稱), item }))
    : visible(value);
  return Object.fromEntries(
    entries.flatMap(({ name, item }) => {
      if (!safeKey(name) || item._隐藏) return [];
      if (divine) {
        const detail = Object.entries(item)
          .filter(([key]) => key !== '名称' && key !== '名稱' && safeKey(key))
          .map(([key, value]) => [key, text(value)]);
        return [[name, Object.fromEntries(detail)]];
      }
      return [
        [
          name,
          {
            描述: text(item.描述),
            品质: text(item.品质),
            消耗: text(item.消耗),
            位置: text(item.位置),
            类型: text(item.类型).startsWith('被动') ? '被动' : (item.类型 ?? item.分类),
            数量: numeric(item.数量 ?? item.持有数量) ?? 1,
            标签: list(item.标签),
            效果: effectMap(item.效果),
          },
        ],
      ];
    }),
  );
}

function project(data: Row, name: string): TurnCharacterCard {
  const tier = tierOf(data.生命层级);
  const a = row(data.属性);
  const r = row(data.资源);
  const asc = row(data.登神长阶);
  const tracks = {
    要素: keyed(asc.要素 ?? data.要素, true),
    权能: keyed(asc.权能 ?? data.权能, true),
    法则: keyed(asc.法则 ?? data.法则, true),
    神位: asc.神位 ?? data.神位,
    神国: asc.神国 ?? data.神国,
  };
  return {
    name,
    race: text(data.种族),
    identity: list(data.身份),
    occupation: list(data.职业),
    tier: tier?.tier,
    tierName: tier?.name ?? text(data.生命层级),
    level: numeric(text(data.等级).replace(/^Lv\.?\s*/i, '')),
    attributes: {
      str: total(a.力量),
      dex: total(a.敏捷),
      con: total(a.体质),
      int: total(a.智力),
      spi: total(a.精神),
    },
    hp: numeric(r.HP ?? data.HP),
    mp: numeric(r.MP ?? data.MP),
    sp: numeric(r.SP ?? data.SP),
    money: numeric(data.金钱),
    appearance: text(data.外貌特质 ?? data.外貌),
    outfit: text(data.衣物装饰 ?? data.着装),
    personality: text(data.性格),
    likes: Array.isArray(data.喜爱) ? list(data.喜爱).join('、') : text(data.喜爱),
    background: text(data.背景故事),
    entranceQuote: text(data.登场台词),
    ...floorLoadout({
      技能: keyed(data.技能),
      装备: keyed(data.装备),
      背包: {
        ...keyed(data.背包),
        ...keyed(data.道具),
        ...keyed(data.物品),
        ...keyed(data.特殊物品),
      },
      登神长阶: {
        ...tracks,
        是否开启: !!(
          tracks.神位 ||
          tracks.神国 ||
          [tracks.要素, tracks.权能, tracks.法则].some((track) => Object.keys(track).length)
        ),
      },
    }),
  };
}

/** 只收闭合面板的内部文字。限制单块开销，禁止引用扩张、对象键和自定义标签。 */
export function parseTurnCharacterCard(source: string): TurnCharacterCard | null {
  if (!source || source.length > 65536) return null;
  try {
    const doc = parseDocument(prepare(source), {
      schema: 'failsafe',
      stringKeys: true,
      prettyErrors: false,
      resolveKnownTags: false,
    });
    if (doc.errors.length || doc.warnings.length) return null;
    const data = row(doc.toJS({ maxAliasCount: 0 }));
    const name = text(data.姓名 ?? data.名字 ?? data.名称);
    return safeKey(name) && !data._隐藏 ? project(data, name) : null;
  } catch {
    return null;
  }
}

/** 查看器需要完整的 CharacterState；仅在显示边界补齐容器。面板展示数值以 card 为准。 */
export function cardCharacter(card: TurnCharacterCard): CharacterState {
  return {
    saveId: '',
    id: 'npc:' + card.name,
    type: 'npc',
    name: card.name,
    race: card.race,
    identity: card.identity,
    occupation: card.occupation,
    tierName: card.tierName,
    tier: card.tier ?? 0,
    level: card.level ?? 0,
    totalExp: 0,
    expToNext: 0,
    freeAttrPoints: 0,
    attributes: {
      str: card.attributes.str ?? 0,
      dex: card.attributes.dex ?? 0,
      con: card.attributes.con ?? 0,
      int: card.attributes.int ?? 0,
      spi: card.attributes.spi ?? 0,
    },
    hp: card.hp ?? 0,
    maxHp: card.hp ?? 0,
    mp: card.mp ?? 0,
    maxMp: card.mp ?? 0,
    sp: card.sp ?? 0,
    maxSp: card.sp ?? 0,
    money: card.money ?? 0,
    skills: card.skills,
    inventory: card.inventory,
    ascension: card.ascension,
    statusEffects: [],
    location: '',
    present: false,
    adventurerRank: '',
    currentAction: '',
    appearance: card.appearance,
    outfit: card.outfit,
    personality: card.personality,
    background: card.background,
    customFields: { likes: card.likes },
  };
}
