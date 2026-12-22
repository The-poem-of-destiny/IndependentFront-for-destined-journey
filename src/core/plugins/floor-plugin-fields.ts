import { z } from 'zod';
import { row, type Row } from '../turn/actions/shared';
import type { CharacterState } from '../types/types';

// 原卡仅收录部分语义字段。补充字段跟楼走，不能借导入的元数据覆盖主角身份、库存数量或私有定义。
const common = z
  .object({ adventurerRank: z.string(), currentAction: z.string(), quantity: z.number() })
  .partial();
const npc = common
  .extend({
    type: z.enum(['npc', 'monster', 'summon']),
    gender: z.string(),
    location: z.string(),
    money: z.number(),
    totalExp: z.number(),
    expToNext: z.number(),
    freeAttrPoints: z.number(),
    aliases: z.array(z.string()),
    goals: z.string(),
  })
  .partial();
const hero = common
  .extend({ outfit: z.string(), thoughts: z.string(), present: z.boolean() })
  .partial();
const sections = {
  inventory: z
    .object({
      stats: z.record(z.string(), z.number()),
      durability: z.number(),
      maxDurability: z.number(),
      data: z.record(z.string(), z.unknown()),
    })
    .partial(),
  skills: z
    .object({
      cost: z.object({ type: z.enum(['HP', 'MP', 'SP']), amount: z.number() }),
      cooldown: z.number(),
      maxCooldown: z.number(),
      level: z.number(),
      skillPower: z.number(),
      relevantAttribute: z.enum(['str', 'dex', 'con', 'int', 'spi']),
      damageType: z.enum(['物理', '能量', '精神', '真实']),
    })
    .partial(),
  statusEffects: z
    .object({
      maxStacks: z.number(),
      stackable: z.boolean(),
      effects: z.record(z.string(), z.number()),
      effectDescriptions: z.record(z.string(), z.string()),
      tags: z.array(z.string()),
    })
    .partial(),
};

function write(meta: Row, id: string, fields: Row) {
  const actors = row(meta.pluginFields);
  actors[id] = fields;
  meta.pluginFields = actors;
}

export function updatePluginActor(meta: Row, id: string, input: Row, delta = false) {
  const patch: Row = (id === 'player' ? hero : npc).parse(input);
  if (!Object.keys(patch).length) return;
  const current = row(row(meta.pluginFields)[id]);
  if (delta)
    for (const field of Object.keys(patch))
      patch[field] = Number(current[field] ?? 0) + Number(patch[field]);
  write(meta, id, { ...current, ...patch });
}
export function movePluginActor(meta: Row, id: string, to?: string) {
  const actors = row(meta.pluginFields);
  if (to && actors[id]) actors[to] = actors[id];
  delete actors[id];
}
export function updatePluginEntry(
  meta: Row,
  id: string,
  section: keyof typeof sections,
  name: string,
  change?: Row,
) {
  const actor = row(row(meta.pluginFields)[id]);
  const entries = row(actor[section]);
  if (change) {
    const patch = sections[section].parse(change);
    if (!Object.keys(patch).length) return;
    entries[name] = { ...row(entries[name]), ...patch };
    write(meta, id, { ...actor, [section]: entries });
  } else delete entries[name];
}

export function withPluginFields(meta: unknown, actor: CharacterState): CharacterState {
  const source = row(row(row(meta).pluginFields)[actor.id]);
  if (!Object.keys(source).length) return actor;
  const extras = (actor.type === 'player' ? hero : npc).safeParse(source).data;
  function extend<T extends { name: string }>(section: keyof typeof sections, items: T[]): T[] {
    const entries = row(source[section]);
    return items.map((item) => ({
      ...item,
      ...sections[section].safeParse(entries[item.name]).data,
    }));
  }
  return {
    ...actor,
    ...extras,
    inventory: extend('inventory', actor.inventory),
    skills: extend('skills', actor.skills),
    statusEffects: extend('statusEffects', actor.statusEffects),
  };
}
