import { z } from 'zod';
import type { TurnPresetItem, TurnPresetPlugin } from '../types/types-content';
import type { DirectCachePolicy } from '../types/types-api';
import { row } from './actions/shared';
import { runPresetPlugin } from './preset-plugin';

export type SettingLine = { id: string; enabled: boolean; text: string };
export type TurnGenerationMode = 'direct' | 'direct_cached';
export type PresetValues = {
  [key: string]: unknown;
  newGameMode?: TurnGenerationMode;
  cachePolicy?: DirectCachePolicy;
  stream?: boolean;
  model: string;
  context: number;
  maxTokens: number;
  temperature: number;
  topP: number;
  topK: number;
  reasoningEffort: string;
  stop: string;
  presencePenalty?: number;
  frequencyPenalty?: number;
};

const key = z
  .string()
  .min(1)
  .max(180)
  .refine((s) => !['__proto__', 'constructor', 'prototype'].includes(s));
const pair = z.object({ key, label: z.string() });
const weights = z.record(key, z.record(key, z.number().int().nonnegative()));
const notes = z.array(z.object({ id: key, text: z.string(), enabled: z.boolean() }));
const control = z.object({
  key,
  label: z.string(),
  section: z.string(),
  page: key,
  type: z.enum(['text', 'number', 'toggle', 'select', 'notes', 'weights']),
  group: key.optional(),
  help: z.string().optional(),
  min: z.number().optional(),
  max: z.number().optional(),
  options: z.array(z.object({ value: z.string(), label: z.string() })).optional(),
  shortcuts: z
    .array(z.object({ value: z.union([z.string(), z.number().int()]), label: z.string() }))
    .max(12)
    .optional(),
  randomHex: z
    .object({
      bytes: z.number().int().min(1).max(32),
      label: z.string(),
      when: z.object({ key, equals: z.string() }).optional(),
    })
    .optional(),
  noteDefaults: notes.optional(),
  noteBackup: z
    .object({
      format: key,
      version: z.number().int().positive(),
      field: key,
      legacyPath: z.array(key).min(1).max(12).optional(),
    })
    .optional(),
  aliases: z.record(key, z.string()).optional(),
  // 只有主动选择时才允许联动，写入目标限于流式显示开关。
  onSelect: z
    .object({
      when: z.object({ key, equals: z.string() }),
      model: key.optional(),
      target: z.literal('stream'),
      value: z.boolean(),
      notice: z.string().min(1).max(300),
    })
    .optional(),
  weights: z.array(pair).optional(),
  defaults: weights.optional(),
  hideWhen: z.object({ key, equals: z.union([z.string(), z.boolean()]) }).optional(),
  requiresGroup: key.optional(),
  requiresEntry: key.optional(),
  warning: z.object({ entry: key, text: z.string() }).optional(),
});
const modelRule = z.object({
  id: key,
  contains: z.array(z.string()),
  entries: z.array(key),
  choice: z.object({ key, ids: z.record(key, key) }).optional(),
});
const grouping = z.object({
  id: key,
  label: z.string(),
  page: key,
  kind: z.enum(['single', 'toggles', 'builtin']),
  allowNone: z.boolean(),
});
const metadata = z.object({
  pages: z
    .array(z.object({ id: key, label: z.string() }))
    .min(1)
    .max(20),
  groups: z.array(grouping),
  entries: z.array(
    z.object({
      id: key,
      name: z.string(),
      description: z.string(),
      group: key,
      enabled: z.boolean(),
      locked: z.boolean(),
      nsfw: z.boolean().optional(),
    }),
  ),
  values: z.record(key, z.unknown()),
  controls: z.array(control).max(256),
  modelRules: z.array(modelRule).max(128),
});
export type PresetControl = z.infer<typeof control>;
type ModelRule = z.infer<typeof modelRule>;
export type PresetEntry = {
  id: string;
  name: string;
  description: string;
  group: string;
  enabled: boolean;
  locked: boolean;
  role: 'user' | 'system' | 'assistant';
  depth: number | null;
  content: string;
  marker: boolean;
  nsfw?: boolean;
};
export type PresetDraft = {
  origin?: string;
  protected?: boolean;
  id: string;
  name: string;
  adapter: TurnPresetItem['adapter'];
  pages: { id: string; label: string }[];
  groups: z.infer<typeof grouping>[];
  entries: PresetEntry[];
  controls?: PresetControl[];
  modelRules?: ModelRule[];
  values: PresetValues;
  warnings: string[];
};

export function list(value: unknown) {
  return Array.isArray(value) ? value.map(row) : [];
}
const str = (s: unknown, fallback = '') => (typeof s === 'string' ? s : fallback);
function num(value: unknown, fallback: number) {
  return (typeof value === 'number' || (typeof value === 'string' && value.trim())) &&
    Number.isFinite(Number(value))
    ? Number(value)
    : fallback;
}
export function orderFor(preset: Record<string, unknown>) {
  const orders = list(preset.prompt_order);
  return orders.find((o) => o.character_id === 100001) ?? orders[0];
}

export function resolvedModel(d: PresetDraft, model: string) {
  if (d.values.model !== 'auto') return d.values.model;
  const name = model.toLowerCase();
  return (
    d.modelRules?.find((r) => r.contains.some((part) => name.includes(part.toLowerCase())))?.id ??
    'generic'
  );
}

/** 模型组合由插件提供清单。编辑、导出和实际组装使用同一个选择器。 */
export function modelEntries(d: PresetDraft, variant: string) {
  if (!d.modelRules?.length) return [];
  const rule = d.modelRules.find((r) => r.id === variant);
  if (!rule) throw new Error('预设缺少模型组合 ' + variant);
  const ids = [...rule.entries];
  if (rule.choice) {
    const choice = String(d.values[rule.choice.key]);
    const id = Object.prototype.hasOwnProperty.call(rule.choice.ids, choice)
      ? rule.choice.ids[choice]
      : undefined;
    if (!id) throw new Error('请选择可用的模型尾部');
    ids.push(id);
  }
  const entries = d.entries.filter((e) => e.group === 'models' && ids.includes(e.id));
  if (!ids.length || ids.length !== entries.length)
    throw new Error('预设缺少完整的模型组合 ' + variant);
  return entries;
}

export function presetEntryActive(
  entry: PresetEntry,
  models: ReadonlySet<string>,
  explicit: boolean,
) {
  if (entry.nsfw && !explicit) return false;
  return entry.group === 'models' ? models.has(entry.id) : entry.enabled;
}

/** ST 只作为数据读取。插件可补充分组、控件和选择规则，不能替换原始条目与标识。 */
export async function parsePreset(item: TurnPresetItem): Promise<PresetDraft> {
  const { preset: p, adapter, id, name } = item;
  const defs = list(p.prompts);
  const order = list(orderFor(p)?.order);
  if (!defs.length || !order.length)
    throw new Error('需要含 prompts 和 prompt_order 的 SillyTavern 对话预设');
  const byId = new Map(defs.map((x) => [x.identifier, x]));
  if (byId.size !== defs.length || new Set(order.map((x) => x.identifier)).size !== order.length)
    throw new Error('预设存在重复标识');
  const entries: PresetEntry[] = order.map((o) => {
    const id = str(o.identifier);
    const x = byId.get(id);
    if (!key.safeParse(id).success || !x || typeof o.enabled !== 'boolean')
      throw new Error('预设顺序包含缺失或无效的条目 ' + id);
    const role = x.role ?? 'system';
    if (role !== 'user' && role !== 'system' && role !== 'assistant')
      throw new Error('预设角色不支持 ' + id);
    const marker = x.marker === true;
    if (!marker && x.content != null && typeof x.content !== 'string')
      throw new Error('提示内容应为文本');
    return {
      id,
      name: str(x.name) || id,
      description: '',
      group: marker ? 'structure' : 'unclassified',
      role,
      marker,
      ...(x.nsfw === true ? { nsfw: true } : {}),
      locked: marker,
      content: str(x.content),
      depth: x.injection_position === 1 ? num(x.injection_depth, 4) : null,
      enabled: o.enabled,
    };
  });
  const custom = row(row(p.extensions).pod_if);
  const draft: PresetDraft = {
    id,
    name,
    adapter,
    pages: [
      { id: 'daily', label: '提示条目' },
      { id: 'tools', label: '生成设置' },
    ],
    groups: [
      { id: 'unclassified', label: '提示条目', page: 'daily', kind: 'toggles', allowNone: true },
    ],
    entries,
    values: {
      newGameMode: custom.newGameMode === 'direct_cached' ? 'direct_cached' : 'direct',
      cachePolicy:
        custom.cachePolicy === 'anthropic' || custom.cachePolicy === 'openai'
          ? custom.cachePolicy
          : 'prefix',
      stream: p.stream_openai !== false,
      model: str(custom.model, 'auto'),
      context: num(p.openai_max_context, 131072),
      maxTokens: num(custom.maxTokens, num(p.openai_max_tokens, 8192)),
      temperature: num(p.temperature, 1),
      topP: num(p.top_p, 1),
      topK: num(p.top_k, 0),
      reasoningEffort: str(p.reasoning_effort, 'auto'),
      stop: str(custom.stop),
      presencePenalty: num(p.presence_penalty, 0),
      frequencyPenalty: num(p.frequency_penalty, 0),
    },
    warnings: [],
  };
  if (adapter === 'plugin') {
    if (!item.plugin) throw new Error('内容包未提供此预设所需的插件');
    const result = metadata.safeParse(
      await runPresetPlugin(item.plugin, 'editor', { preset: p, entries }),
    );
    if (!result.success || result.data.entries.length !== entries.length)
      throw new Error('插件提供的预设编辑结构无效');
    const { entries: extra, pages, groups, controls, modelRules, values } = result.data;
    if (
      !pages.some((page) => page.id === 'tools') ||
      new Set(controls.map((c) => c.key)).size !== controls.length
    )
      throw new Error('插件缺少生成设置页或控件重复');
    draft.entries = entries.map((e, i) => {
      const info = extra[i];
      if (info.id !== e.id) throw new Error('插件与提示条目顺序不匹配');
      return { ...e, ...info, locked: e.marker || info.locked, ...(e.nsfw ? { nsfw: true } : {}) };
    });
    Object.assign(draft, { pages, groups, controls, modelRules });
    for (const c of controls) {
      if (Object.prototype.hasOwnProperty.call(draft.values, c.key) && c.key !== 'model')
        throw new Error('插件控件与生成参数重名');
      if (!Object.prototype.hasOwnProperty.call(values, c.key))
        throw new Error('插件控件缺少默认值 · ' + c.label);
      draft.values[c.key] = values[c.key];
    }
  }
  validateDraft(draft);
  return draft;
}

function validControl(c: PresetControl, value: unknown) {
  switch (c.type) {
    case 'text':
      return typeof value === 'string';
    case 'number':
      return (
        typeof value === 'number' &&
        Number.isSafeInteger(value) &&
        value >= (c.min ?? -Infinity) &&
        value <= (c.max ?? Infinity)
      );
    case 'toggle':
      return typeof value === 'boolean';
    case 'select':
      return c.options?.some((o) => o.value === value);
    case 'notes':
      return notes.safeParse(value).success;
    case 'weights': {
      const parsed = weights.safeParse(value);
      if (!parsed.success || !c.weights?.length) return false;
      return c.weights.every((g) => {
        const group = Object.values(parsed.data[g.key] ?? {});
        return (
          group.some((n) => n > 0) && group.every((n) => n >= (c.min ?? 0) && n <= (c.max ?? 100))
        );
      });
    }
  }
}
export function validateDraft(d: PresetDraft) {
  const v = d.values;
  if (
    (v.stream !== undefined && typeof v.stream !== 'boolean') ||
    (v.newGameMode !== undefined && !['direct', 'direct_cached'].includes(v.newGameMode)) ||
    (v.cachePolicy !== undefined && !['prefix', 'anthropic', 'openai'].includes(v.cachePolicy))
  )
    throw new Error('请检查生成模式、流式输出和缓存策略');
  if (
    [v.presencePenalty, v.frequencyPenalty].some(
      (x) => x !== undefined && (!Number.isFinite(x) || x < -2 || x > 2),
    )
  )
    throw new Error('存在惩罚和频率惩罚的范围为 -2 到 2');
  if (
    !Number.isSafeInteger(v.context) ||
    v.context < 1 ||
    !Number.isInteger(v.maxTokens) ||
    v.maxTokens < 1 ||
    v.maxTokens > 2000000 ||
    v.maxTokens >= v.context
  )
    throw new Error('输出上限须为正整数，且小于预设上下文预算');
  if (
    !Number.isFinite(v.temperature) ||
    v.temperature < 0 ||
    v.temperature > 2 ||
    !Number.isFinite(v.topP) ||
    v.topP < 0 ||
    v.topP > 1 ||
    !Number.isInteger(v.topK) ||
    v.topK < 0
  )
    throw new Error('请检查温度、Top P 和 Top K 的范围');
  if (
    !['auto', 'minimal', 'low', 'medium', 'high'].includes(v.reasoningEffort) ||
    typeof v.stop !== 'string' ||
    v.stop.length > 2048 ||
    v.stop.split(/\r?\n/).filter(Boolean).length > 16
  )
    throw new Error('请检查思考等级和停止序列');
  for (const c of d.controls ?? [])
    if (!validControl(c, v[c.key])) throw new Error('请检查「' + c.label + '」的设置');
  for (const g of d.groups.filter((g) => g.kind === 'single')) {
    const count = d.entries.filter((e) => e.group === g.id && e.enabled).length;
    if (count > 1 || (!count && !g.allowNone)) throw new Error('请检查单选设置「' + g.label + '」');
  }
  for (const e of d.entries) {
    if (typeof e.content !== 'string' || typeof e.enabled !== 'boolean')
      throw new Error('预设条目字段无效 ' + e.name);
    if (e.depth !== null && (!Number.isInteger(e.depth) || e.depth < 0 || e.depth > 10000))
      throw new Error('注入深度无效 ' + e.name);
    if (!['user', 'assistant', 'system'].includes(e.role)) throw new Error('消息角色无效');
  }
  if (!d.entries.some((e) => e.enabled && e.marker && e.id === 'chatHistory'))
    throw new Error('预设缺少启用的聊天历史标记');
}

export async function validatePluginDraft(
  plugin: TurnPresetPlugin | undefined,
  draft: PresetDraft,
) {
  if (plugin && (await runPresetPlugin(plugin, 'validate', { draft })) !== true)
    throw new Error('插件未通过预设校验');
}
