import { settle } from './settle';
import { changesBetween } from './changes';
import { assertNoDoubleSettlement, assertSettledChanges } from './actions';
import type { CardPrompt } from './prompt/types';
import type { FloorData } from './floor-store';

type State = Record<string, unknown>;

export interface ReplayRules {
  initial: State;
  geo?: State;
  prompt?: CardPrompt;
  opening: string;
  contentId: string;
  compatibleIds?: string[];
  presetFromPack?: boolean;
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

// 开场与普通回合共用结算流程。调用方只能通过固定样本取得受信开场权限。
function build(
  rules: ReplayRules,
  parent: FloorData | undefined,
  input: string,
  raw: string,
  seed: number,
) {
  if (parent && parent.contentId !== rules.contentId)
    throw new Error('内容版本已变化，无法继续旧分支');
  const base = parent?.stat ?? rules.normalize(structuredClone(rules.initial));
  const result = settle(structuredClone(base), raw, rules.normalize, { opening: !parent });
  if (parent) assertNoDoubleSettlement(parent, result.operations);
  if (!result.text) throw new Error('缺少正文，未提交本楼');
  const after = rules.apply(
    structuredClone(result.stat),
    structuredClone(base),
    structuredClone(parent?.runtime ?? {}),
    seed,
  );
  const changes = changesBetween(base, after.stat);
  if (parent) assertSettledChanges(parent, changes);
  const data: FloorData = {
    stat: after.stat,
    runtime: {
      ...after.runtime,
      ...(parent?.runtime.generationMode ? { generationMode: parent.runtime.generationMode } : {}),
      kind: parent ? 'story' : 'opening',
      choices: result.choices ?? [],
      conversions: result.conversions ?? [],
      automation: changesBetween(result.stat, after.stat),
      changes,
      warnings: [...result.warnings, ...after.warnings],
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
