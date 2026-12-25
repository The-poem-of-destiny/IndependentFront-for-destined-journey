import { row, safeKey, type Row } from './actions/shared';
import type { FloorData } from './floor-store';
import type { SystemEvent } from '../types/types';

/** 仅保存最终结算能证明的事实，不把操作、原始回复、隐藏字段或旧引擎的评级带入消息表。 */
export type FloorNotice = {
  type: Extract<
    SystemEvent['type'],
    | 'char_gen'
    | 'character_update'
    | 'item_gen'
    | 'item_update'
    | 'quest_update'
    | 'combat'
    | 'plugin_note'
  >;
  name: string;
  details: string[];
};

const characterFields = new Set([
  '在场',
  '好感度',
  '等级',
  '种族',
  '身份',
  '职业',
  '生命层级',
  '生命值',
  '法力值',
  '体力值',
  '状态效果',
  '技能',
  '属性',
  '属性点',
  '累计经验值',
  '升级所需经验',
  '金钱',
  '命定契约',
  '登神长阶',
]);
const itemFields = new Set(['数量', '品质', '类型', '位置', '描述', '效果', '标签']);
const questFields = new Set(['状态', '关注度', '进展', '详情', '目标', '奖励']);

function display(value: unknown): string {
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  if (typeof value === 'boolean') return value ? '是' : '否';
  if (typeof value === 'string' && value.length <= 160) return value.trim();
  if (Array.isArray(value) && value.every((v) => typeof v === 'string'))
    return display(value.join('、'));
  return '';
}

function describe(field: string, before: unknown, after: unknown) {
  const old = display(before);
  const next = display(after);
  if (old && next) return field + ' ' + old + ' → ' + next;
  if (next) return field + ' ' + next;
  if (after === undefined) return field + '已移除';
  return field + '已更新';
}

function brief(data: Row, fields: string[], fallback: string) {
  return (
    fields
      .flatMap((field) => (display(data[field]) ? [field + ' ' + display(data[field])] : []))
      .join(' · ') || fallback
  );
}

/** 一楼一次。重读直接使用精简快照，不重放累计的 localActions 或再次合并 automation。 */
export function floorNotices({ stat, runtime, text }: FloorData): FloorNotice[] {
  const groups = new Map<string, FloorNotice>();
  function add(type: FloorNotice['type'], name: string, detail: string) {
    const key = JSON.stringify([type, name]);
    const notice = groups.get(key) ?? { type, name, details: [] as string[] };
    if (!notice.details.includes(detail)) notice.details.push(detail);
    groups.set(key, notice);
  }
  const actions = Array.isArray(runtime.localActions) ? runtime.localActions : [];
  const last = row(actions[actions.length - 1]);
  const attack = runtime.kind === 'local' && last.attack === true && last.text === text;
  const items = new Map<string, { newItem: boolean; details: string[] }>();
  const updates = Array.isArray(runtime.changes) ? runtime.changes : [];
  for (const entry of updates) {
    const { path, before, after } = row(entry);
    if (typeof path !== 'string' || !path.startsWith('/') || row(before)._隐藏 || row(after)._隐藏)
      continue;
    const keys = path
      .slice(1)
      .split('/')
      .map((key) => key.replace(/~1/g, '/').replace(/~0/g, '~'));
    if (!keys.every(safeKey)) continue;
    const [root, id] = keys;
    if (row(stat[root])._隐藏) continue;
    if (root === '任务列表' && id) {
      if (row(row(stat[root])[id])._隐藏) continue;
      if (keys.length === 2) {
        const detail =
          after === undefined
            ? '已从任务列表移除'
            : brief(row(after), ['状态', '目标', '进展', '奖励'], '已加入任务列表');
        add('quest_update', id, detail);
      } else if (questFields.has(keys[2]))
        add('quest_update', id, describe(keys.slice(2).join(' · '), before, after));
      continue;
    }
    if (root !== '主角' && root !== '关系列表') continue;
    const hero = root === '主角';
    const name = hero ? '主角' : id;
    if (!name) continue;
    const person = hero ? row(stat.主角) : row(row(stat.关系列表)[name]);
    if (person._隐藏) continue;
    const [field, key, ...rest] = keys.slice(hero ? 1 : 2);
    const part = rest[0];
    const subPath = rest.join(' · ');
    if (!field && !hero) {
      if (after === undefined) add('character_update', name, '已从关系列表移除');
      else if (before === undefined && Object.keys(row(after)).length)
        add(
          'char_gen',
          name,
          brief(row(after), ['种族', '职业', '等级', '在场'], '已加入关系列表'),
        );
      continue;
    }
    if ((field === '背包' || field === '装备') && key) {
      const inventory = row(person[field]);
      if (inventory._隐藏 || row(inventory[key])._隐藏 || (part && !itemFields.has(part))) continue;
      // 同名物品的卸下、穿戴或转交会同时出现增减，合并后不误报新获得。
      const item = items.get(key) ?? { newItem: true, details: [] as string[] };
      const added = !part && before === undefined && after !== undefined;
      item.newItem &&= added;
      const detail = subPath
        ? describe(subPath, before, after)
        : added
          ? brief(row(after), ['数量', '位置', '品质', '类型'], '新增')
          : after === undefined
            ? '移除'
            : '已更新';
      item.details.push(name + ' · ' + field + ' · ' + detail);
      items.set(key, item);
      continue;
    }
    if (
      !characterFields.has(field) ||
      row(person[field])._隐藏 ||
      (key && row(row(person[field])[key])._隐藏)
    )
      continue;
    const label = [field, key, ...rest].filter(Boolean).join(' · ');
    if (attack && ['生命值', '体力值', '法力值'].includes(field))
      add('combat', '攻击结算', name + ' · ' + describe(label, before, after));
    else add('character_update', name, describe(label, before, after));
  }
  if (attack && ![...groups.values()].some((v) => v.type === 'combat'))
    add('combat', '攻击结算', '本次攻击未产生生命值、法力值或体力值变动');
  for (const [name, item] of items)
    for (const detail of item.details) add(item.newItem ? 'item_gen' : 'item_update', name, detail);
  return [...groups.values()];
}
