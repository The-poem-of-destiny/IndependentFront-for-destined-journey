import { ATTR_EN_TO_CN } from '../content/start-catalog';
import type { EquipSlot } from '../content/field-enums';
import { TIER_CONFIGS } from '../character/tier-constants';
import { applyPatches } from '../turn/patch';
import type { EditDraft } from '../turn/actions';
import { equipPlan, unequipPlan } from '../turn/actions/inventory';
import { integer, lookup, row, safeKey, visible, type Row } from '../turn/actions/shared';
import { activeRole, type CreatedRole } from '../turn/creation';
import { floorMemories, floorPlot } from '../turn/floor-context';
import type { StatePatch } from '../types/types';
import { setVar, deltaVar, delVar, insertVar, moveVar } from '../variables/var-resolver';
import { applyFloorTile } from './floor-plugin-map';
import { movePluginActor, updatePluginActor, updatePluginEntry } from './floor-plugin-fields';

const resources: Record<string, string> = { hp: '生命值', mp: '法力值', sp: '体力值' };
const fields: Record<string, string> = {
  race: '种族',
  identity: '身份',
  occupation: '职业',
  tierName: '生命层级',
  level: '等级',
  totalExp: '累计经验值',
  expToNext: '升级所需经验',
  freeAttrPoints: '属性点',
  money: '金钱',
  present: '在场',
  adventurerRank: '冒险者等级',
  currentAction: '当前行动',
  quantity: '数量',
  appearance: '外貌',
  background: '背景故事',
  personality: '性格',
  gender: '性别',
  outfit: '着装',
  thoughts: '心里话',
  location: '地点',
  aliases: '别名',
  goals: '目标',
};
const itemFields = {
  description: '描述',
  type: '类型',
  rarity: '品质',
  tags: '标签',
  effects: '效果',
};

function key(value: unknown) {
  if (typeof value !== 'string' || !safeKey(value)) throw new Error('名称不可用');
  return value;
}
function section(source: Row, name: string): Row {
  const value = row(source[name]);
  if (value._隐藏) throw new Error('不可访问');
  source[name] = value;
  return value;
}
function assign(target: Row, source: Row, mapping: Record<string, string>, delta = false) {
  for (const [input, output] of Object.entries(mapping)) {
    const value = source[input];
    if (value === undefined) continue;
    target[output] = delta ? Number(target[output] ?? 0) + Number(value) : value;
  }
}
function characterChanges(target: Row, source: Row, delta = false) {
  assign(target, source, fields, delta);
  if (source.attributes)
    assign(section(target, '属性'), row(source.attributes), ATTR_EN_TO_CN, delta);
  if (typeof source.tier === 'number') {
    const base = delta
      ? (TIER_CONFIGS.find((entry) => entry.name === String(target.生命层级).split('/').pop())
          ?.tier ?? 1)
      : 0;
    const tier = TIER_CONFIGS.find((entry) => entry.tier === base + Number(source.tier));
    if (tier) target.生命层级 = '第' + '一二三四五六七'[tier.tier - 1] + '层级/' + tier.name;
  }
  for (const [field, label] of Object.entries(resources)) {
    const maxKey = 'max' + field[0].toUpperCase() + field[1];
    if (source[field] === undefined && source[maxKey] === undefined) continue;
    const value = section(target, label);
    assign(value, source, { [field]: '当前' }, delta);
    if (typeof source[maxKey] === 'number') {
      const cap = section(value, '上限');
      cap.额外 = Number(source[maxKey]) + (delta ? Number(cap.额外 ?? 0) : -Number(cap._基础 ?? 0));
    }
  }
}

function grant(bag: Row, name: string, data: Row, count: number) {
  const current = name in bag ? lookup(bag, name) : undefined;
  bag[name] = { ...data, ...current, 数量: integer((current ? integer(current.数量) : 0) + count) };
}

/** 仅接收 translatePluginCommands 已声明、逐字段校验过的语义命令。拒绝把自定义变量路径解释成楼层路径。 */
export function applyFloorPluginPatch(
  draft: EditDraft,
  patch: StatePatch,
  saveId: string,
  creation: CreatedRole | undefined,
  day: number,
) {
  const { stat, meta } = draft;
  const { op, value, amount, target, metadata } = patch;
  const data = row(value);
  const name = target.slice(target.indexOf('.') + 1);
  const isPlayer = (id: string) =>
    id === (creation?.name ?? row(stat.主角).姓名) || id === '主角' || id === '玩家';
  const actorId = (id: string) => (isPlayer(id) ? 'player' : 'npc:' + id);
  const actor = actorId(name);
  const person = (id: string) =>
    isPlayer(id) ? section(stat, '主角') : lookup(section(stat, '关系列表'), key(id));
  if (target === 'profile.fp' && op === 'delta_variable') {
    const next = Number(stat.命运点数 ?? 0) + Number(amount);
    if (next < 0) throw new Error('命运点不足');
    stat.命运点数 = next;
    return;
  }
  const vars = row(meta.pluginVariables);
  switch (op) {
    case 'set_variable':
      meta.pluginVariables = setVar(vars, name, value);
      return;
    case 'delta_variable':
      meta.pluginVariables = deltaVar(vars, name, Number(amount));
      return;
    case 'remove_variable':
      meta.pluginVariables = delVar(vars, name);
      return;
    case 'move_variable':
      meta.pluginVariables = moveVar(vars, name, String(metadata?.toPath));
      return;
    case 'insert_variable':
      meta.pluginVariables = insertVar(vars, name, value, metadata?.index);
      return;
    case 'add_character': {
      const people = section(stat, '关系列表');
      if (isPlayer(name) || key(name) in people) throw new Error('角色已存在');
      const next: Row = {};
      characterChanges(next, data);
      updatePluginActor(meta, actor, data);
      people[name] = next;
      return;
    }
    case 'remove_character':
    case 'rename_character': {
      const people = section(stat, '关系列表');
      const entity = lookup(people, key(name));
      if (op === 'rename_character') {
        const next = key(value);
        if (isPlayer(next) || next in people) throw new Error('角色已存在');
        people[next] = entity;
        movePluginActor(meta, actor, actorId(next));
      } else movePluginActor(meta, actor);
      delete people[name];
      return;
    }
    case 'update_character': {
      characterChanges(person(name), data, metadata?.delta === true);
      updatePluginActor(meta, actor, data, metadata?.delta === true);
      if (
        isPlayer(name) &&
        creation &&
        ['identity', 'appearance', 'background', 'personality', 'gender'].some((k) => k in data)
      ) {
        const profile = activeRole(creation, meta)?.profile;
        const player = { ...profile?.玩家角色 };
        assign(player, data, {
          identity: '身份',
          appearance: '外貌',
          personality: '性格',
          gender: '性别',
        });
        meta.profile = { ...profile, 玩家角色: player };
        if (typeof data.background === 'string') meta.persona = data.background;
      }
      return;
    }
    case 'set_hp':
    case 'delta_hp':
    case 'set_mp':
    case 'delta_mp':
    case 'set_sp':
    case 'delta_sp': {
      const resource = section(person(name), resources[op.slice(-2)]);
      resource.当前 = op.startsWith('delta') ? Number(resource.当前) + Number(amount) : value;
      return;
    }
    case 'set_location':
      if (isPlayer(name)) section(stat, '世界').地点 = value;
      else {
        person(name);
        updatePluginActor(meta, actor, { location: value });
      }
      return;
    case 'set_affection':
    case 'delta_affection': {
      const entity = lookup(section(stat, '关系列表'), key(name));
      entity.好感度 = op === 'set_affection' ? value : Number(entity.好感度 ?? 0) + Number(amount);
      return;
    }
    case 'update_quest':
    case 'remove_quest': {
      const quests = section(stat, '任务列表');
      const id = key(data.name);
      if (op === 'remove_quest') {
        lookup(quests, id);
        delete quests[id];
        if (meta.focusQuest === id) meta.focusQuest = '';
      } else
        assign(section(quests, id), data, {
          status: '状态',
          priority: '关注度',
          progress: '进展',
          detail: '详情',
          objective: '目标',
          reward: '奖励',
        });
      return;
    }
    case 'add_news':
      // 原卡的新闻分类与标题为固定表，任意新增栏目会在校验时被移除。
      section(section(meta, 'pluginNews'), key(data.category || '新闻'))[key(data.title)] =
        data.content;
      return;
    case 'add_memory': {
      const now = Date.now();
      const time = String(row(stat.世界).时间 ?? '');
      meta.memories = [
        ...floorMemories(meta, saveId),
        {
          id: crypto.randomUUID(),
          saveId,
          createdAt: now,
          realTimestamp: now,
          hiddenLine: '',
          relatedCharacterIds: [],
          timeRange: { start: time, end: time },
          content: data.content,
          keywords: data.keywords,
          importance: data.importance,
        },
      ];
      return;
    }
    case 'update_plot_event': {
      // 原卡事件由「事件」变量驱动，不把它们复制进大纲或伪报更新成功。
      const native = floorPlot({}, saveId, undefined, stat).events;
      const { events } = floorPlot(meta, saveId, creation);
      const event = events.find((entry) => entry.id === data.eventId);
      if (native.some((entry) => entry.id === data.eventId || entry.title === event?.title))
        throw new Error('原卡事件不能通过大纲命令修改');
      if (!event) throw new Error('事件不存在');
      Object.assign(event, row(data.changes), { updatedAt: Date.now() });
      meta.plotEvents = events;
      return;
    }
    case 'add_status_effect':
    case 'update_status_effect':
    case 'remove_status_effect': {
      const effects = section(person(name), '状态效果');
      const id = key(data.name);
      const next = op === 'add_status_effect' ? section(effects, id) : lookup(effects, id);
      if (op === 'remove_status_effect') {
        delete effects[id];
        updatePluginEntry(meta, actor, 'statusEffects', id);
        return;
      }
      updatePluginEntry(meta, actor, 'statusEffects', id, data);
      assign(next, data, { description: '效果', category: '类型', stacks: '层数', source: '来源' });
      if (data.remainingTime !== undefined)
        next.剩余时间 =
          data.remainingTime === null
            ? '永久'
            : String(data.remainingTime) +
              (data.timeUnit ?? String(next.剩余时间).match(/分钟|小时/)?.[0] ?? '回合');
      return;
    }
    case 'add_skill':
    case 'update_skill':
    case 'remove_skill': {
      const skills = section(person(name), '技能');
      const id = key(data.name);
      const next = op === 'add_skill' ? section(skills, id) : lookup(skills, id);
      if (op === 'remove_skill') {
        delete skills[id];
        updatePluginEntry(meta, actor, 'skills', id);
        return;
      }
      const changes = op === 'update_skill' ? row(data.changes) : data;
      updatePluginEntry(meta, actor, 'skills', id, changes);
      assign(next, changes, itemFields);
      if (changes.type) next.类型 = changes.type === 'active' ? '主动' : '被动';
      if (changes.cost) {
        const cost = row(changes.cost);
        next.消耗 = resources[String(cost.type).toLowerCase()] + ' ' + String(cost.amount);
      }
      return;
    }
    case 'add_item':
    case 'update_item':
    case 'remove_item':
    case 'transfer_item': {
      const bag = section(person(name), '背包');
      const id = key(data.name);
      if (op === 'add_item') {
        const next = {};
        assign(next, data, itemFields);
        grant(bag, id, next, integer(data.quantity));
        updatePluginEntry(meta, actor, 'inventory', id, data);
        return;
      }
      const item = lookup(bag, id);
      if (op === 'update_item') {
        assign(item, row(data.changes), itemFields);
        updatePluginEntry(meta, actor, 'inventory', id, row(data.changes));
        return;
      }
      const count = integer(data.quantity);
      const left = integer(item.数量) - count;
      if (left < 0) throw new Error('库存不足');
      if (op === 'transfer_item') {
        const recipient = key(data.to);
        const to = section(person(recipient), '背包');
        if (to === bag) throw new Error('转交目标无效');
        grant(to, id, item, count);
        updatePluginEntry(
          meta,
          actorId(recipient),
          'inventory',
          id,
          row(row(row(row(meta.pluginFields)[actor]).inventory)[id]),
        );
      }
      if (left === 0) {
        delete bag[id];
        updatePluginEntry(meta, actor, 'inventory', id);
      } else item.数量 = left;
      return;
    }
    case 'equip_item':
    case 'unequip_item': {
      const actor = person(name);
      const id =
        data.name ?? visible(actor.装备).find((entry) => entry.item.位置 === data.slot)?.name;
      const plan =
        op === 'equip_item'
          ? equipPlan(actor, key(id), data.slot as EquipSlot)
          : unequipPlan(actor, key(id));
      const result = applyPatches({ 主角: actor }, plan.operations, (state) => state);
      if (result.warnings.length) throw new Error('装备操作未完成');
      Object.assign(actor, row(result.stat.主角));
      return;
    }
    default:
      if (op.startsWith('tile_')) {
        applyFloorTile(meta, patch, day);
        return;
      }
      throw new Error('未支持的插件命令');
  }
}
