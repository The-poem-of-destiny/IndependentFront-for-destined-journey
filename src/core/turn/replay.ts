import { hasStoryBody, settle } from './settle';
import { changesBetween } from './changes';
import { normalizeVariables } from './patch';
import type { CardPrompt } from './prompt/types';
import type { FloorData } from './floor-store';
import { floorBattle } from './combat/checkpoint';
import { combatWarnings } from './combat/model';

type State = Record<string, unknown>;

export interface ReplayRules {
  initial: State;
  geo?: State;
  prompt?: CardPrompt;
  /** 仅来自当前内容源的内置世界书，不能用存档或工坊源码替代。 */
  creationEntries?: readonly import('../types/types').WorldBookEntry[];
  opening: string;
  contentId: string;
  compatibleIds?: string[];
  presetFromPack?: boolean;
  /** 当前规则来自授权包，开场和本地操作也需标记来源。 */
  protectedContent?: boolean;
  plan: { version: string };
  normalize: (state: State) => State;
  apply: (
    state: State,
    previous: State,
    runtime: State,
    seed: number,
    local?: boolean,
  ) => { stat: State; runtime: State; warnings: string[] };
}

/** 战斗检查点与旧档交付记录只留在父楼，不传给原卡规则或新楼。 */
export function nextFloorRuntime(runtime: State = {}): State {
  const {
    delivery: _delivery,
    questDeliveries: _ledger,
    battle,
    battleWarnings: _warnings,
    ...rest
  } = runtime;
  if (battle && rest.localAction === 'battle') delete rest.localAction;
  return structuredClone(rest);
}

// 开场与普通回合共用相同的变量更新规则。结单、奖励和扣货由回复决定。
function build(
  rules: ReplayRules,
  parent: FloorData | undefined,
  input: string,
  raw: string,
  seed: number,
) {
  if (parent && parent.contentId !== rules.contentId)
    throw new Error('内容版本已变化，无法继续旧分支');
  const battle = floorBattle(parent);
  if (battle && battle.phase !== 'pending') throw new Error('请先完成独立战斗并确认战报');
  const base = parent?.stat ?? normalizeVariables(structuredClone(rules.initial), rules.normalize);
  const result = settle(base, raw, rules.normalize);
  if (!hasStoryBody(result.text)) throw new Error('缺少正文，未提交本楼');
  const after = rules.apply(
    structuredClone(result.stat),
    structuredClone(base),
    nextFloorRuntime(parent?.runtime),
    seed,
  );
  // MVU 只在更新期间使用顶层 $internal，其他扩展字段照常保留。
  const stat = { ...after.stat };
  delete stat.$internal;
  // 仅提示与战斗终值不一致的项目。合法的战后治疗、升级等照常交由原卡处理。
  const differences = battle && parent ? combatWarnings(parent, battle.state, stat) : [];
  const data: FloorData = {
    stat,
    runtime: {
      ...after.runtime,
      ...(rules.protectedContent || parent?.runtime.protectedContent
        ? { protectedContent: true }
        : {}),
      ...(parent?.runtime.meta ? { meta: structuredClone(parent.runtime.meta) } : {}),
      ...(parent?.runtime.generationMode ? { generationMode: parent.runtime.generationMode } : {}),
      kind: parent ? 'story' : 'opening',
      choices: result.choices ?? [],
      conversions: result.conversions ?? [],
      automation: changesBetween(result.stat, stat),
      changes: changesBetween(base, stat),
      warnings: [...result.warnings, ...after.warnings, ...differences],
      ...(differences.length ? { battleWarnings: differences } : {}),
    },
    text: result.text,
    input,
    raw,
    operations: result.operations,
    contentId: rules.contentId,
  };
  return { base, patched: result.stat, data };
}

export function openReference(rules: ReplayRules) {
  return build(rules, undefined, '', rules.opening, 0);
}

export function replay(
  rules: ReplayRules,
  parent: FloorData,
  input: string,
  raw: string,
  seed: number,
) {
  if (!input.trim()) throw new Error('缺少本轮玩家输入');
  return build(rules, parent, input, raw, seed).data;
}
