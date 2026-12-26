import { row } from './actions/shared';
import {
  list,
  modelEntries,
  orderFor,
  resolvedModel,
  type PresetDraft,
  type PresetEntry,
  type PresetValues,
  type SettingLine,
  validateDraft,
} from './presets';

type Fields = Pick<PresetEntry, 'enabled' | 'content' | 'role' | 'depth'>;
type NotesPatchDefaultDelta = {
  enabled?: boolean;
  deleted?: boolean;
  text?: string;
};
export type NotesPatchDelta = {
  $notesDelta: 1;
  defaults: Record<string, NotesPatchDefaultDelta>;
  added: SettingLine[];
  order?: string[];
};
export type PresetPatch = {
  id: string;
  version: string;
  values: Partial<PresetValues>;
  entries: { id: string; group: string; change: Partial<Fields> }[];
  order?: string[];
};

const FORBIDDEN_RECORD_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isSettingLine(value: unknown): value is SettingLine {
  return (
    isPlainRecord(value) &&
    typeof value.id === 'string' &&
    value.id.length > 0 &&
    typeof value.enabled === 'boolean' &&
    typeof value.text === 'string'
  );
}

function isSettingLineArray(value: unknown): value is SettingLine[] {
  return Array.isArray(value) && value.length > 0 && value.every(isSettingLine);
}

export function isNotesPatchDelta(value: unknown): value is NotesPatchDelta {
  if (!isPlainRecord(value) || value.$notesDelta !== 1) return false;
  if (!isPlainRecord(value.defaults) || !Array.isArray(value.added)) return false;
  if (
    value.order !== undefined &&
    (!Array.isArray(value.order) || !value.order.every((id) => typeof id === 'string'))
  ) {
    return false;
  }
  for (const [id, entry] of Object.entries(value.defaults)) {
    if (FORBIDDEN_RECORD_KEYS.has(id) || !isPlainRecord(entry)) return false;
    if (entry.enabled !== undefined && typeof entry.enabled !== 'boolean') return false;
    if (entry.deleted !== undefined && typeof entry.deleted !== 'boolean') return false;
    if (entry.text !== undefined && typeof entry.text !== 'string') return false;
  }
  return value.added.every((item) => isSettingLine(item) && !FORBIDDEN_RECORD_KEYS.has(item.id));
}

function makeNotesDelta(
  before: SettingLine[],
  after: SettingLine[],
  isProtected: boolean,
): NotesPatchDelta | undefined {
  if (JSON.stringify(before) === JSON.stringify(after)) return undefined;
  const beforeMap = new Map(before.map((item) => [item.id, item]));
  const afterMap = new Map(after.map((item) => [item.id, item]));
  const defaults: Record<string, NotesPatchDefaultDelta> = {};
  for (const orig of before) {
    const next = afterMap.get(orig.id);
    if (!next) {
      defaults[orig.id] = { deleted: true };
      continue;
    }
    if (isProtected && next.text !== orig.text) {
      throw new Error('受保护预设的内置设定不可修改原文');
    }
    const change: NotesPatchDefaultDelta = {};
    if (next.enabled !== orig.enabled) change.enabled = next.enabled;
    if (!isProtected && next.text !== orig.text) change.text = next.text;
    if (Object.keys(change).length > 0) defaults[orig.id] = change;
  }
  const added = after
    .filter((item) => !beforeMap.has(item.id))
    .map(({ id, enabled, text }) => ({ id, enabled, text }));
  const naturalOrder = [
    ...before.filter((item) => afterMap.has(item.id)).map((item) => item.id),
    ...added.map((item) => item.id),
  ];
  const actualOrder = after.map((item) => item.id);
  const orderChanged =
    actualOrder.length !== naturalOrder.length ||
    actualOrder.some((id, idx) => id !== naturalOrder[idx]);
  return {
    $notesDelta: 1,
    defaults,
    added,
    ...(orderChanged ? { order: actualOrder } : {}),
  };
}

function applyNotesDelta(
  before: SettingLine[],
  patchValue: NotesPatchDelta,
  isProtected: boolean,
): SettingLine[] {
  const resultMap = new Map<string, SettingLine>();
  const defaultOrder: string[] = [];
  for (const orig of before) {
    const mod = Object.prototype.hasOwnProperty.call(patchValue.defaults, orig.id)
      ? patchValue.defaults[orig.id]
      : undefined;
    if (mod?.deleted === true) continue;
    const item: SettingLine = {
      id: orig.id,
      enabled: mod?.enabled !== undefined ? mod.enabled : orig.enabled,
      text: !isProtected && mod?.text !== undefined ? mod.text : orig.text,
    };
    resultMap.set(item.id, item);
    defaultOrder.push(item.id);
  }
  const addedOrder: string[] = [];
  for (const extra of patchValue.added) {
    if (resultMap.has(extra.id)) continue;
    resultMap.set(extra.id, { id: extra.id, enabled: extra.enabled, text: extra.text });
    addedOrder.push(extra.id);
  }
  const orderedIds = patchValue.order ?? [...defaultOrder, ...addedOrder];
  const out: SettingLine[] = [];
  const seen = new Set<string>();
  for (const id of orderedIds) {
    if (seen.has(id)) continue;
    const item = resultMap.get(id);
    if (!item) continue;
    seen.add(id);
    out.push(item);
  }
  for (const id of [...defaultOrder, ...addedOrder]) {
    if (seen.has(id)) continue;
    const item = resultMap.get(id);
    if (!item) continue;
    seen.add(id);
    out.push(item);
  }
  return out;
}

/**
 * 检查受保护预设的补丁是否仍携带未脱敏的官方明文：
 * 1. `values` 中包含旧格式整组 `SettingLine[]` 数组（或 `NotesPatchDelta.defaults` 含内置 `text` 改写）；
 * 2. `entries` 中包含 `change.content` 正文改写。
 * 供 `floor-backup.ts` 与 `session.ts` 复用。
 */
export function hasUnredactedProtectedNotesPatch(patch: unknown): boolean {
  if (!isPlainRecord(patch)) return false;
  if (isPlainRecord(patch.values)) {
    for (const value of Object.values(patch.values)) {
      if (isSettingLineArray(value)) return true;
      if (isNotesPatchDelta(value)) {
        for (const mod of Object.values(value.defaults)) {
          if (typeof mod.text === 'string') return true;
        }
      }
    }
  }
  if (Array.isArray(patch.entries)) {
    for (const item of patch.entries) {
      if (isPlainRecord(item) && isPlainRecord(item.change) && item.change.content !== undefined) {
        return true;
      }
    }
  }
  return false;
}

/**
 * 净化受保护预设的补丁：移除旧格式 `SettingLine[]` 整组明文数组、`defaults[].text` 与 `entries[].change.content`，
 * 仅保留结构化开关/删除增量与用户新增项。供 `session.ts:forStorage()` 与 `floor-backup.ts` 复用。
 */
export function stripProtectedPatchPlaintext(patch: PresetPatch): PresetPatch {
  const nextValues: Partial<PresetValues> = {};
  for (const [key, value] of Object.entries(patch.values)) {
    if (isSettingLineArray(value)) continue;
    if (isNotesPatchDelta(value)) {
      const cleanDefaults: Record<string, NotesPatchDefaultDelta> = {};
      for (const [id, mod] of Object.entries(value.defaults)) {
        const cleanMod: NotesPatchDefaultDelta = {};
        if (mod.enabled !== undefined) cleanMod.enabled = mod.enabled;
        if (mod.deleted !== undefined) cleanMod.deleted = mod.deleted;
        if (Object.keys(cleanMod).length > 0) cleanDefaults[id] = cleanMod;
      }
      nextValues[key] = {
        $notesDelta: 1,
        defaults: cleanDefaults,
        added: value.added.map(({ id, enabled, text }) => ({ id, enabled, text })),
        ...(value.order ? { order: [...value.order] } : {}),
      };
      continue;
    }
    nextValues[key] = structuredClone(value);
  }
  const nextEntries = patch.entries.flatMap((item) => {
    const cleanChange = { ...item.change };
    delete cleanChange.content;
    return Object.keys(cleanChange).length > 0
      ? [{ id: item.id, group: item.group, change: cleanChange }]
      : [];
  });
  return {
    id: patch.id,
    version: patch.version,
    values: nextValues,
    entries: nextEntries,
    ...(patch.order ? { order: [...patch.order] } : {}),
  };
}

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
  const isProtected = base.protected === true || draft.protected === true;
  const notesControls = new Set(
    (base.controls ?? []).filter((c) => c.type === 'notes').map((c) => c.key),
  );
  const old = new Map(base.entries.map((x) => [x.id, x]));
  const rawValues = delta(base.values, draft.values);
  const values: Partial<PresetValues> = {};
  for (const [key, value] of Object.entries(rawValues)) {
    if (notesControls.has(key)) {
      const beforeList = Array.isArray(base.values[key]) ? (base.values[key] as SettingLine[]) : [];
      const afterList = Array.isArray(value) ? (value as SettingLine[]) : [];
      const notesDelta = makeNotesDelta(beforeList, afterList, isProtected);
      if (notesDelta) values[key] = notesDelta;
    } else {
      values[key] = value;
    }
  }
  const patch: PresetPatch = {
    id: base.id,
    version,
    values,
    entries: [],
  };
  for (const e of draft.entries) {
    const original = old.get(e.id);
    if (!original) throw new Error('条目缺失或重复，请重新读取');
    old.delete(e.id);
    const change = delta(fields(original), fields(e));
    if (original.locked && Object.keys(change).length) throw new Error('不能更改受保护的结构条目');
    if (isProtected && change.content !== undefined)
      throw new Error('不能更改受保护预设的条目正文');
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
  const isProtected = base.protected === true;
  if (patch.id !== base.id) throw new Error('不能跨预设套用旧版配置');
  const changed = version !== patch.version;
  if (changed) d.warnings.push('预设版本已更新，已按条目标识迁移可用设置，请检查选项。');
  for (const [key, value] of Object.entries(patch.values)) {
    const control = d.controls?.find((c) => c.key === key);
    const aliases = control?.aliases;
    if (control?.type === 'notes' && isNotesPatchDelta(value)) {
      const beforeList = Array.isArray(d.values[key]) ? (d.values[key] as SettingLine[]) : [];
      d.values[key] = applyNotesDelta(beforeList, value, isProtected);
    } else if (
      aliases &&
      typeof value === 'string' &&
      Object.prototype.hasOwnProperty.call(aliases, value)
    ) {
      const mapped = aliases[value];
      if (!control?.options?.some((o) => o.value === mapped)) throw new Error('预设迁移目标无效');
      d.values[key] = mapped;
      d.warnings.push(
        control.label + ' 已迁移为 ' + control.options.find((o) => o.value === mapped)!.label,
      );
    } else if (Object.prototype.hasOwnProperty.call(d.values, key)) d.values[key] = value;
    else if (!changed) throw new Error('设置字段无效 · ' + key);
  }
  const entries = new Map(d.entries.map((e) => [e.id, e]));
  const single = new Set(d.groups.filter((g) => g.kind === 'single').map((g) => g.id));
  for (const { id, group, change } of patch.entries) {
    const entry = entries.get(id);
    if (!entry || entry.locked || entry.group !== group) {
      d.warnings.push('跳过版本不匹配的条目 ' + id);
      continue;
    }
    // 存档和导入的差异没有编译期类型保证，禁止修改宿主确定的标识、内容分级和结构。
    if (
      !change ||
      typeof change !== 'object' ||
      Array.isArray(change) ||
      Object.keys(change).some((key) => !Object.prototype.hasOwnProperty.call(fields(entry), key))
    )
      throw new Error('预设条目含不可编辑字段');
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
  // 导出时没有连接名。自动模式沿用源预设已启用的模型组合，再应用选中的尾部。
  const active = new Set(
    draft.entries.filter((e) => e.enabled && e.group === 'models').map((e) => e.id),
  );
  const family =
    draft.values.model === 'auto' &&
    draft.modelRules?.find(
      (rule) =>
        rule.entries.length > 0 &&
        rule.entries.every((id) => active.has(id)) &&
        (!rule.choice || Object.values(rule.choice.ids).some((id) => active.has(id))),
    );
  const selected = draft.modelRules?.length
    ? modelEntries(draft, family ? family.id : resolvedModel(draft, ''))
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
  result.openai_max_context = v.context;
  result.top_k = v.topK;
  result.reasoning_effort = v.reasoningEffort;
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
    stop: v.stop,
  };
  return result;
}
