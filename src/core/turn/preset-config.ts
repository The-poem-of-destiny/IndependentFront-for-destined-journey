import { row } from './actions/shared';
import {
  list,
  modelEntries,
  orderFor,
  helperData,
  historyFilters,
  type PresetDraft,
  type PresetEntry,
  type PresetValues,
  validateDraft,
} from './presets';

type Fields = Pick<PresetEntry, 'enabled' | 'content' | 'role' | 'depth'>;
export type PresetPatch = {
  id: string;
  version: string;
  values: Partial<PresetValues>;
  entries: { id: string; group: string; change: Partial<Fields> }[];
  order?: string[];
};

function delta<T extends object>(before: T, after: T): Partial<T> {
  const result: Partial<T> = {};
  for (const key of Object.keys(before) as (keyof T)[]) {
    if (JSON.stringify(before[key]) !== JSON.stringify(after[key])) result[key] = after[key];
  }
  return result;
}

function fields({ enabled, content, role, depth }: PresetEntry): Fields {
  return { enabled, content, role, depth };
}

/** 用户设置只持久化差异。单选写入完整选择，避免内容包更新默认项后同时选中两项。 */
export function makePatch(base: PresetDraft, draft: PresetDraft, version: string): PresetPatch {
  if (base.id !== draft.id || base.entries.length !== draft.entries.length)
    throw new Error('预设版本已变化，请重新读取');
  const old = new Map(base.entries.map((x) => [x.id, x]));
  const patch: PresetPatch = {
    id: base.id,
    version,
    values: delta(base.values, draft.values),
    entries: [],
  };
  for (const e of draft.entries) {
    const original = old.get(e.id);
    if (!original) throw new Error('条目缺失或重复，请重新读取');
    old.delete(e.id);
    const change = delta(fields(original), fields(e));
    if (original.locked && Object.keys(change).length) throw new Error('不能更改受保护的结构条目');
    if (Object.keys(change).length) patch.entries.push({ id: e.id, group: original.group, change });
  }
  if (base.entries.some((e, i) => draft.entries[i].id !== e.id)) {
    const locked = (d: PresetDraft) => d.entries.filter((e) => e.locked).map((e) => e.id);
    if (JSON.stringify(locked(base)) !== JSON.stringify(locked(draft)))
      throw new Error('请保持结构条目的相对顺序');
    patch.order = draft.entries.map((e) => e.id);
  }
  validateDraft(draft);
  return patch;
}

export function applyPresetPatch(
  base: PresetDraft,
  patch: PresetPatch,
  version: string,
): PresetDraft {
  const d = structuredClone(base);
  if (patch.id !== base.id) throw new Error('不能跨预设套用旧版配置');
  const changed = version !== patch.version;
  if (changed) d.warnings.push('预设版本已更新，已按条目标识迁移可用设置，请检查选项。');
  Object.assign(d.values, patch.values);
  const entries = new Map(d.entries.map((e) => [e.id, e]));
  const single = new Set(d.groups.filter((g) => g.kind === 'single').map((g) => g.id));
  for (const { id, group, change } of patch.entries) {
    const entry = entries.get(id);
    if (!entry || entry.locked || entry.group !== group) {
      d.warnings.push('跳过版本不匹配的条目 ' + id);
      continue;
    }
    if (change.enabled && single.has(group))
      for (const e of d.entries) if (e.group === group) e.enabled = false;
    Object.assign(entry, change);
  }
  for (const g of d.groups)
    if (
      changed &&
      g.kind === 'single' &&
      !g.allowNone &&
      !d.entries.some((e) => e.group === g.id && e.enabled)
    ) {
      const original = base.entries.find((e) => e.group === g.id && e.enabled);
      if (original) entries.get(original.id)!.enabled = true;
    }
  if (patch.order) {
    if (
      patch.order.length === entries.size &&
      patch.order.every((id) => entries.has(id)) &&
      new Set(patch.order).size === entries.size
    ) {
      const ordered = patch.order.map((id) => entries.get(id)!);
      const locked = (list: PresetEntry[]) => list.filter((e) => e.locked).map((e) => e.id);
      if (JSON.stringify(locked(ordered)) === JSON.stringify(locked(d.entries)))
        d.entries = ordered;
      else d.warnings.push('结构条目的顺序已更新，沿用新版顺序。');
    } else d.warnings.push('条目列表已更新，沿用新版顺序。');
  }
  validateDraft(d);
  return d;
}

/** 导出以原文件为基础，未识别的扩展、未编排的条目和其他角色顺序原样保留。 */
export function exportEditedPreset(source: Record<string, unknown>, draft: PresetDraft) {
  const result = structuredClone(source);
  const prompts = new Map(list(result.prompts).map((p) => [p.identifier, p]));
  const order = orderFor(result);
  const slots = new Map(list(order.order).map((s) => [s.identifier, s]));
  const selected =
    draft.adapter === 'prime' && draft.values.model !== 'auto'
      ? modelEntries(draft, draft.values.model)
      : null;
  order.order = draft.entries.map((e) => {
    const p = prompts.get(e.id)!;
    if (!e.locked) {
      if (e.content !== p.content) p.content = e.content;
      if (e.role !== (p.role ?? 'system')) p.role = e.role;
      if (e.depth !== null) {
        p.injection_position = 1;
        p.injection_depth = e.depth;
      } else if (p.injection_position === 1) p.injection_position = 0;
    }
    const enabled = selected && e.group === 'models' ? selected.includes(e) : e.enabled;
    p.enabled = enabled;
    return { ...slots.get(e.id), enabled };
  });
  const v = draft.values;
  if (draft.adapter === 'prime') {
    const filters = historyFilters(result);
    for (const key of ['latestInputOnly', 'skipRecentSummary', 'compressOlder'] as const) {
      const rule = filters[key];
      if (rule && typeof v[key] === 'boolean') rule.disabled = !v[key];
    }
  }
  result.temperature = v.temperature;
  result.top_p = v.topP;
  result.openai_max_tokens = v.maxTokens;
  if (v.stream !== undefined) result.stream_openai = v.stream;
  if (v.presencePenalty !== undefined) result.presence_penalty = v.presencePenalty;
  if (v.frequencyPenalty !== undefined) result.frequency_penalty = v.frequencyPenalty;
  const extensions = row(result.extensions);
  result.extensions = extensions;
  extensions.pod_if = {
    ...row(extensions.pod_if),
    model: v.model,
    maxTokens: v.maxTokens,
    newGameMode: v.newGameMode,
    cachePolicy: v.cachePolicy,
  };
  const data = helperData(result);
  if (data.managed_values) {
    data.managed_values = {
      ...row(data.managed_values),
      body_language: v.bodyLanguage,
      thinking_language: v.thinkingLanguage,
      narration_person: v.person,
      length_mode: v.lengthMode,
      min_hanzi: String(v.min),
      max_hanzi: String(v.max),
      combat_rounds: String(v.rounds),
      dialogue_ratio: String(v.dialogueRatio),
      dialogue_round_trips: String(v.dialogueTurns),
      global_settings: v.globalSettings,
      user_additional_settings: v.userSettings,
      ...(v.bodyPool ? { body_pool: structuredClone(v.bodyPool) } : {}),
    };
  }
  return result;
}
