import _ from 'lodash';
import { afterUpdate, labPreset, normalize, sample } from 'virtual:turn-reference';
import { parsePreset } from '../../src/core/turn/presets.ts';
import { makePatch } from '../../src/core/turn/preset-config.ts';
import { compilePreset } from '../../src/core/turn/preset-adapter.ts';

// 每次结算都重新实例化规则的私有可变状态，读写限定到消息副本。
function apply(stat, previous, previousRuntime, seed, local = false) {
  const current = { stat_data: structuredClone(stat) };
  const prior = { stat_data: structuredClone(previous) };
  if (previousRuntime.date) {
    prior.date = structuredClone(previousRuntime.date);
    current.date = structuredClone(prior.date);
    // 一次性提示在下一楼的候选副本中消费。原楼保持可重抽。
    if (!local && (current.date.levelUpCharacter || current.date.levelUpNpcs)) {
      current.date.levelUpCharacter = null;
      current.date.levelUpNpcs = null;
    }
  }
  const messageId = (previousRuntime.messageId ?? -2) + (local ? 0 : 2);
  const prompts = new Map();
  if (local) for (const prompt of previousRuntime.prompts ?? []) prompts.set(prompt.id, prompt);
  const warnings = [];
  let state = seed;
  const rules = afterUpdate({
    getLastMessageId: () => messageId,
    getVariables: () => current,
    insertVariables: (v) => _.defaultsDeep(current, v),
    insertOrAssignVariables: (v) => {
      if (preview) return;
      _.mergeWith(current, v, (_old, next) =>
        Array.isArray(next) ? structuredClone(next) : undefined,
      );
    },
    deleteVariable: (path) => _.unset(current, path),
    uninjectPrompts: (ids) => ids.forEach((id) => prompts.delete(id)),
    injectPrompts: (entries) => entries.forEach((p) => prompts.set(p.id, p)),
    toastr: { warning: (s) => warnings.push(String(s)) },
    random: () => {
      state = (Math.imul(1664525, state) + 1013904223) >>> 0;
      return state / 4294967296;
    },
  });
  let preview = false;
  // 本地动作没有推进消息。3.4.6 即使没有新增经验，也会消费上次跨层级后尚未结算的
  // NPC 经验并重新抽取属性。仅在本次候选副本关闭该循环，仍保留入场与资源上限规则。
  if (local) {
    current.date ??= {};
    current.date.npcLevelUpWithPlayer = false;
  }
  rules.update(current, prior);
  if (local) current.date.npcLevelUpWithPlayer = prior.date?.npcLevelUpWithPlayer ?? true;
  // 原生 MVU 先执行 Zod 再执行自动化。再次取 parse 结果会丢掉后者补回的身份数组。
  normalize(current.stat_data);
  preview = true;
  rules.inject();
  return {
    stat: current.stat_data,
    runtime: { messageId, date: current.date, prompts: [...prompts.values()], seed },
    warnings,
  };
}
export const referenceRules = { ...sample, apply, normalize };
if (labPreset) {
  const draft = parsePreset(labPreset);
  const patch = makePatch(draft, draft, sample.plan.hashes.preset);
  referenceRules.prompt = compilePreset(
    sample.prompt,
    labPreset,
    draft,
    patch,
    sample.plan.model,
  ).prompt;
}
