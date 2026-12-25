import { z } from 'zod';
import { equipmentBonus } from '@engine/turn/actions/inventory';
import { lookup, row, type Row } from '@engine/turn/actions/shared';
import type { FloorUI } from './floor-ui';

type Group = '装备' | '背包' | '技能';

// 数量、隐藏标记、装备位置及名称都属于所属条目的标识和持有状态，不由重铸回复覆盖。
const fields = z
  .strictObject({
    类型: z.string(),
    品质: z.string(),
    描述: z.string(),
    标签: z.array(z.string()),
    效果: z.record(z.string(), z.string()),
  })
  .partial();
const skill = fields.extend({ 消耗: z.string().optional() });

function adjustBonuses(owner: Row, effects: Row, sign: number) {
  for (const [title, value] of Object.entries(effects)) {
    if (typeof value !== 'string') continue;
    const match = equipmentBonus(title, value);
    if (!match) continue;
    const max = row(row(owner[match[1]]).上限);
    if (typeof max.额外 === 'number') max.额外 += sign * Number(match[2]);
  }
}

/** 从当前楼的原卡条目取完整数据，单次请求只重写选中的一项。 */
export async function rewriteFloorEntry(
  floor: FloorUI,
  character: string | null,
  group: Group,
  name: string,
  instruction: string,
  signal: AbortSignal,
) {
  const owner = (stat: Row) =>
    character === null ? row(stat.主角) : lookup(stat.关系列表, character);
  const original = owner(floor.stat);
  const heroName =
    typeof original.姓名 === 'string' && original.姓名.trim() ? original.姓名.trim() : undefined;
  const target = lookup(original[group], name);
  const { saveId, floorId } = floor;
  const response = await floor.ask(
    '根据持有者和当前条目重铸这一项。只返回修改字段组成的 JSON 对象，不要包裹条目名。' +
      '允许字段为类型、品质、描述（字符串）、标签（字符串数组）、效果（词条名到完整描述的字符串映射）' +
      (group === '技能' ? '、消耗（字符串）' : '') +
      '。不得改变名称、位置、数量及持有者。保留未要求改变的内容。',
    JSON.stringify({
      持有者: character ?? heroName ?? floor.creation?.name ?? '主角',
      等级: original.等级,
      生命层级: original.生命层级,
      职业: original.职业,
      分区: group,
      名称: name,
      当前条目: target,
      重铸要求: instruction.trim(),
    }),
    signal,
  );
  if (signal.aborted || floor.saveId !== saveId || floor.floorId !== floorId)
    throw new Error('已离开原楼层，未应用重铸结果');
  const body = response.trim().replace(/^```(?:json)?\s*([\s\S]*?)\s*```$/i, '$1');
  let value: unknown;
  try {
    value = JSON.parse(body);
  } catch {
    throw new Error('重铸回复不是有效的 JSON，原条目已保留');
  }
  const result = (group === '技能' ? skill : fields).safeParse(value);
  if (!result.success || !Object.keys(result.data).length)
    throw new Error('重铸回复的字段或格式不正确，原条目已保留');
  await floor.edit(`重铸「${name}」`, ({ stat }) => {
    const person = owner(stat);
    const entry = lookup(person[group], name);
    if (group === '装备' && result.data.效果) {
      adjustBonuses(person, row(entry.效果), -1);
      adjustBonuses(person, result.data.效果, 1);
    }
    Object.assign(entry, result.data);
  });
}

export async function removeFloorEntry(floor: FloorUI, group: '技能' | '关系列表', name: string) {
  await floor.edit(`删除${group === '技能' ? '技能' : '角色'}「${name}」`, ({ stat }) => {
    const entries = row(group === '技能' ? row(stat.主角).技能 : stat.关系列表);
    lookup(entries, name);
    delete entries[name];
  });
}
