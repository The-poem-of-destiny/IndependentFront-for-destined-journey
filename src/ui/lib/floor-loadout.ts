type Group = '装备' | '背包' | '技能';

/** 只生成玩家可编辑的行动，下一回合由模型决定重铸结果。 */
export function rewriteAction(owner: string, group: Group, name: string, instruction: string) {
  const kind = group === '背包' ? '背包物品' : group;
  return '我想重铸' + owner + '的' + kind + '「' + name + '」。' + instruction.trim();
}
