import { settle } from './settle';
import { changesBetween } from './changes';
import { normalizeVariables } from './patch';
import { assertQuestDeliveries, normalizeQuestDeliveries, type DeliveryIntent } from './delivery';
import type { GiftIntent } from './gift';
import type { CardPrompt } from './prompt/types';
import type { FloorData } from './floor-store';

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

// 开场与普通回合共用相同的变量更新规则。
function build(
  rules: ReplayRules,
  parent: FloorData | undefined,
  input: string,
  raw: string,
  seed: number,
  delivery?: DeliveryIntent,
  gift?: GiftIntent,
) {
  if (parent && parent.contentId !== rules.contentId)
    throw new Error('内容版本已变化，无法继续旧分支');
  if (delivery && gift) throw new Error('不能同时指定赠礼和交付目标');
  const base = parent?.stat ?? normalizeVariables(structuredClone(rules.initial), rules.normalize);
  const result = settle(base, raw, rules.normalize);
  if (!result.text) throw new Error('缺少正文，未提交本楼');
  const after = rules.apply(
    structuredClone(result.stat),
    structuredClone(base),
    structuredClone(parent?.runtime ?? {}),
    seed,
  );
  // MVU 只在更新期间使用顶层 $internal，其他扩展字段照常保留。
  const stat = { ...after.stat };
  delete stat.$internal;
  let questDeliveries: Record<string, unknown> | undefined;
  if (parent) {
    questDeliveries = assertQuestDeliveries(
      base,
      stat,
      result.inventory ?? [],
      delivery,
      parent.runtime.questDeliveries,
      {
        ...(gift ? { gift } : {}),
        input,
        text: result.text,
      },
    );
    normalizeQuestDeliveries(base, stat, (candidate) =>
      normalizeVariables(candidate, rules.normalize),
    );
  }
  const { questDeliveries: _staleQuestDeliveries, ...afterRuntime } = after.runtime;
  const data: FloorData = {
    stat,
    runtime: {
      ...afterRuntime,
      ...(parent?.runtime.meta ? { meta: structuredClone(parent.runtime.meta) } : {}),
      ...(parent?.runtime.generationMode ? { generationMode: parent.runtime.generationMode } : {}),
      ...(questDeliveries ? { questDeliveries } : {}),
      kind: parent ? 'story' : 'opening',
      choices: result.choices ?? [],
      conversions: result.conversions ?? [],
      automation: changesBetween(result.stat, stat),
      changes: changesBetween(base, stat),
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
  delivery?: DeliveryIntent,
  gift?: GiftIntent,
) {
  if (!input.trim()) throw new Error('缺少本轮玩家输入');
  return build(rules, parent, input, raw, seed, delivery, gift).data;
}
