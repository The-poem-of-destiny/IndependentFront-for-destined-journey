import type { TurnPresetItem } from '../types/types-content';
import type { DirectCachePolicy } from '../types/types-api';
import { row } from './actions/shared';
import { isBodyPool, type BodyPool } from './body-pool';

export type SettingLine = { id: string; enabled: boolean; text: string };
export type TurnGenerationMode = 'direct' | 'direct_cached';
export type PresetValues = {
  newGameMode?: TurnGenerationMode;
  cachePolicy?: DirectCachePolicy;
  stream?: boolean;
  bodyPool?: BodyPool;
  latestInputOnly?: boolean;
  skipRecentSummary?: boolean;
  compressOlder?: boolean;
  model: string;
  bodyLanguage: string;
  thinkingLanguage: string;
  person: string;
  lengthMode: string;
  min: number;
  max: number;
  rounds: number;
  dialogueRatio: number;
  dialogueTurns: number;
  globalSettings: SettingLine[];
  userSettings: SettingLine[];
  maxTokens: number;
  temperature: number;
  topP: number;
  presencePenalty?: number;
  frequencyPenalty?: number;
};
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
export type PresetGroup = {
  id: string;
  label: string;
  page: string;
  kind: 'single' | 'toggles' | 'builtin';
  allowNone: boolean;
};
export type PresetDraft = {
  defaultBodyPool?: BodyPool;
  origin?: string;
  protected?: boolean;
  id: string;
  name: string;
  adapter: 'prime' | 'st';
  pages: { id: string; label: string }[];
  groups: PresetGroup[];
  entries: PresetEntry[];
  values: PresetValues;
  warnings: string[];
};

const pages = [
  { id: 'daily', label: '日常调整' },
  { id: 'custom-settings', label: '自定义设定' },
  { id: 'style', label: '文风与表达' },
  { id: 'tools', label: '模型与工具' },
];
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
function lines(source: unknown): SettingLine[] {
  if (!Array.isArray(source)) return [];
  return source.map((v, i) => ({
    id: str(row(v).id, 'line-' + i),
    text: typeof v === 'string' ? v : str(row(v).text),
    enabled: row(v).enabled !== false,
  }));
}
export function helperData(preset: Record<string, unknown>) {
  const scripts = list(row(row(preset.extensions).tavern_helper).scripts);
  return row(scripts.find((s) => row(s.data).managed_values)?.data);
}
/** 仅识别已适配的历史处理声明，正则的正文一律不执行。 */
export function historyFilters(preset: Record<string, unknown>) {
  const filters = list(row(preset.extensions).regex_scripts).filter((r) => r.promptOnly === true);
  const matching = (target: number, label: string) =>
    filters.filter(
      (r) =>
        Array.isArray(r.placement) &&
        r.placement.includes(target) &&
        String(r.scriptName).includes(label),
    );
  return {
    latestInputOnly: matching(1, '仅保留最新').find((r) => r.minDepth === 1),
    skipRecentSummary: matching(2, '近层不发送').find((r) => r.maxDepth === 10),
    compressOlder: matching(2, '远层仅发送').find((r) => r.minDepth === 11),
  };
}
export function orderFor(preset: Record<string, unknown>) {
  const orders = list(preset.prompt_order);
  return orders.find((o) => o.character_id === 100001) ?? orders[0];
}
export function resolvedModel(value: string, model: string) {
  if (value !== 'auto') return value;
  if (/gemini/i.test(model)) return 'Gemini';
  if (/claude|anthropic/i.test(model)) return 'Claude';
  if (/deepseek/i.test(model)) return 'DeepSeek';
  if (/glm|zhipu/i.test(model)) return 'GLM';
  return 'generic';
}
function values(p: Record<string, unknown>): PresetValues {
  const m = row(helperData(p).managed_values);
  const custom = row(row(p.extensions).pod_if);
  return {
    newGameMode: custom.newGameMode === 'direct_cached' ? 'direct_cached' : 'direct',
    cachePolicy:
      custom.cachePolicy === 'anthropic' || custom.cachePolicy === 'openai'
        ? custom.cachePolicy
        : 'prefix',
    stream: p.stream_openai !== false,
    model: str(custom.model, 'auto'),
    bodyLanguage: str(m.body_language, '简体中文'),
    thinkingLanguage: str(m.thinking_language, '简体中文'),
    person: str(m.narration_person, 'third'),
    lengthMode: str(m.length_mode, 'minimum'),
    min: num(m.min_hanzi, 1500),
    max: num(m.max_hanzi, 2500),
    rounds: num(m.combat_rounds, 1),
    dialogueRatio: num(m.dialogue_ratio, 40),
    dialogueTurns: num(m.dialogue_round_trips, 3),
    globalSettings: lines(m.global_settings),
    userSettings: lines(m.user_additional_settings),
    maxTokens: num(custom.maxTokens, Math.min(num(p.openai_max_tokens, 8192), 8192)),
    temperature: num(p.temperature, 1),
    topP: num(p.top_p, 1),
    presencePenalty: num(p.presence_penalty, 0),
    frequencyPenalty: num(p.frequency_penalty, 0),
  };
}

function classify(name: string, d: Record<string, unknown>, marker: boolean, prime: boolean) {
  const group = str(d.block) || str(d.group);
  if (group === 'model-adapter') return 'models';
  if (
    marker ||
    d.protected ||
    d.control === 'readonly' ||
    group === 'variable-mode' ||
    group === 'hidden'
  )
    return 'structure';
  if (group) return group;
  if (!prime) return 'unclassified';
  if (/全局设定/.test(name)) return 'preference';
  if (/用户附加设定/.test(name)) return 'user-additional';
  if (/事件链/.test(name)) return 'event-chain';
  if (/对话量|语言与字数/.test(name)) return 'reply';
  if (/叙事人称/.test(name)) return 'person';
  if (/回复摘要|行动选项/.test(name)) return 'after-body';
  if (/时间地点/.test(name)) return 'helpers';
  if (name.startsWith('✨')) return 'beautify';
  if (d.section === 'style') return 'style-extra';
  if (d.section === 'other') return 'structure';
  return 'narrative-extra';
}

/** 模型头、规划条目和尾部必须一起选择。发送与导出共用这一选择器。 */
export function modelEntries(d: PresetDraft, variant: string) {
  const family = variant === 'generic' ? 'Gemini' : variant;
  const models = d.entries.filter(
    (e) =>
      e.group === 'models' &&
      e.name.toLowerCase().includes(family.toLowerCase()) &&
      /(头部|思维链|尾部|非预填充)$/.test(e.name),
  );
  if (
    d.adapter === 'prime' &&
    (models.length !== 3 ||
      ![/头部$/, /思维链$/, /(尾部|非预填充)$/].every((re) => models.some((e) => re.test(e.name))))
  )
    throw new Error('预设缺少完整的 ' + family + ' 模型组合');
  return models;
}

/** 组合与内容偏好只影响本次实际启用项，保留用户在条目上的原始选择。 */
export function presetEntryActive(
  entry: PresetEntry,
  models: ReadonlySet<string>,
  explicit: boolean,
) {
  if (entry.nsfw && !explicit) return false;
  return entry.group === 'models' ? models.has(entry.id) : entry.enabled;
}

export function parsePreset(item: TurnPresetItem): PresetDraft {
  const { preset: p, adapter, id, name } = item;
  const prime = adapter === 'prime';
  const author = row(row(p.extensions).destined_author);
  const defs = list(p.prompts);
  const order = list(orderFor(p)?.order);
  if (!defs.length || !order.length)
    throw new Error('需要含 prompts 和 prompt_order 的 SillyTavern 对话预设');
  const byId = new Map(defs.map((x) => [x.identifier, x]));
  if (byId.size !== defs.length || new Set(order.map((x) => x.identifier)).size !== order.length)
    throw new Error('预设存在重复标识');
  const entries: PresetEntry[] = order.map((o) => {
    const key = str(o.identifier);
    const x = byId.get(key);
    if (
      !key ||
      !x ||
      typeof o.enabled !== 'boolean' ||
      ['__proto__', 'constructor', 'prototype'].includes(key)
    )
      throw new Error('预设顺序包含缺失或无效的条目 ' + key);
    const extra = row(x.extra);
    const d = prime ? row(extra.destined_ui ?? extra) : {};
    const marker = x.marker === true;
    // Prime 把正文协议的唯一开标签放在语言条目里，闭标签则在只读正文协议中。
    // 语言、字数和战斗轮次仍由助手调节，不能整条关闭或拖离原位置。
    const startsBody =
      prime && /^\s*<VOID_body_protocols\s+target="recorder_body">/.test(str(x.content));
    const group = startsBody ? 'structure' : classify(str(x.name), d, marker, prime);
    const role = x.role ?? 'system';
    if (role !== 'user' && role !== 'system' && role !== 'assistant')
      throw new Error('预设角色不支持 ' + key);
    const content = str(x.content);
    if (!marker && x.content != null && typeof x.content !== 'string')
      throw new Error('提示内容应为文本');
    return {
      id: key,
      name: str(d.label) || str(x.name) || key,
      description: str(d.description),
      group,
      role,
      marker,
      ...(x.nsfw === true || group.startsWith('nsfw-') || /NSFW板块/.test(str(x.name))
        ? { nsfw: true }
        : {}),
      locked: group === 'structure' || group === 'models',
      content,
      depth: x.injection_position === 1 ? num(x.injection_depth, 4) : null,
      enabled:
        startsBody ||
        (prime && d.group === 'variable-mode'
          ? str(x.name).includes('主接口变量')
          : group === 'structure' && d.block === 'hidden'
            ? false
            : o.enabled),
    };
  });
  const declared = list(author.pages);
  const uiPages = pages.map((page) => ({
    ...page,
    label: str(declared.find((p) => p.id === page.id)?.label, page.label),
  }));
  const groups: PresetGroup[] = [];
  const rawGroups = list(author.blocks).sort((a, b) => num(a.order, 0) - num(b.order, 0));
  for (const b of rawGroups) {
    const groupId = str(b.id);
    if (!entries.some((e) => e.group === groupId) || groups.some((g) => g.id === groupId)) continue;
    groups.push({
      id: groupId,
      label: str(b.label, groupId),
      page: pages.some((p) => p.id === b.page) ? str(b.page) : 'tools',
      kind: b.kind === 'single' || b.kind === 'builtin' ? b.kind : 'toggles',
      allowNone: b.allowNone === true,
    });
  }
  for (const e of entries)
    if (!groups.some((g) => g.id === e.group))
      groups.push({
        id: e.group,
        label:
          e.group === 'structure' ? '结构与协议' : e.group === 'models' ? '模型组合' : '提示条目',
        page: e.group === 'structure' ? 'tools' : 'daily',
        kind: 'toggles',
        allowNone: true,
      });
  const importedPool = row(helperData(p).managed_values).body_pool;
  const filters = prime
    ? Object.fromEntries(
        Object.entries(historyFilters(p)).flatMap(([key, rule]) =>
          rule ? [[key, !rule.disabled]] : [],
        ),
      )
    : {};
  const bodyPool =
    prime &&
    entries.some(
      (e) => e.content.includes('<|女性体型池|>') && e.content.includes('<|男性体型池|>'),
    )
      ? isBodyPool(importedPool)
        ? importedPool
        : item.bodyPool
      : undefined;
  const draft = {
    id,
    name,
    adapter,
    pages: uiPages,
    groups,
    entries,
    values: {
      ...values(p),
      ...filters,
      ...(bodyPool ? { bodyPool: structuredClone(bodyPool) } : {}),
    },
    ...(bodyPool ? { defaultBodyPool: structuredClone(item.bodyPool ?? bodyPool) } : {}),
    warnings: [] as string[],
  };
  validateDraft(draft);
  return draft;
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
    [v.latestInputOnly, v.skipRecentSummary, v.compressOlder].some(
      (x) => x !== undefined && typeof x !== 'boolean',
    )
  )
    throw new Error('历史过滤设置无效');
  if (v.bodyPool !== undefined && !isBodyPool(v.bodyPool))
    throw new Error('每组体型权重需为 0 到 10 的整数，且至少保留一个非零项。');
  for (const [n, lo, hi] of [
    [v.min, 1, 100000],
    [v.max, 1, 100000],
    [v.rounds, 1, 100],
    [v.dialogueRatio, 0, 100],
    [v.dialogueTurns, 0, 100],
    [v.maxTokens, 1, 2000000],
  ])
    if (!Number.isInteger(n) || n < lo || n > hi)
      throw new Error('请检查字数、对话量、战斗回合和输出上限');
  if (
    !Number.isFinite(v.temperature) ||
    v.temperature < 0 ||
    v.temperature > 2 ||
    !Number.isFinite(v.topP) ||
    v.topP < 0 ||
    v.topP > 1
  )
    throw new Error('温度范围为 0–2，Top P 范围为 0–1');
  if (
    !['first', 'second', 'third'].includes(v.person) ||
    !['minimum', 'maximum', 'range'].includes(v.lengthMode) ||
    !['auto', 'generic', 'GLM', 'Claude', 'DeepSeek', 'Gemini'].includes(v.model) ||
    [v.bodyLanguage, v.thinkingLanguage].some(
      (lang) => !lang.trim() || lang.trim().length > 80 || /[<>{}]|\p{Cc}/u.test(lang.trim()),
    )
  )
    throw new Error('语言、人称、字数模式或模型组合无效');
  if (
    [...v.globalSettings, ...v.userSettings].some(
      (s) => s.enabled && /\{\{\s*\/setvar\s*\}\}/i.test(s.text),
    ) ||
    v.globalSettings.some((s) => s.enabled && /<\/VOID_likes\s*>/i.test(s.text))
  )
    throw new Error('自定义设定中不能包含会截断设定的结束标记');
  if (v.lengthMode === 'range' && v.min > v.max) throw new Error('字数下限超过上限');
  for (const g of d.groups.filter((g) => g.kind === 'single')) {
    const count = d.entries.filter((e) => e.group === g.id && e.enabled).length;
    if (count > 1 || (!count && !g.allowNone)) throw new Error('请检查单选设置「' + g.label + '」');
  }
  for (const e of d.entries) {
    if (e.depth !== null && (!Number.isInteger(e.depth) || e.depth < 0 || e.depth > 10000))
      throw new Error('注入深度无效 ' + e.name);
    if (!['user', 'assistant', 'system'].includes(e.role)) throw new Error('消息角色无效');
  }
  if (!d.entries.some((e) => e.enabled && e.marker && e.id === 'chatHistory'))
    throw new Error('预设缺少启用的聊天历史标记');
  if (
    d.adapter === 'prime' &&
    !d.entries.some(
      (e) => e.enabled && e.group === 'structure' && e.content.includes('RECORDER_VARIABLE_UPDATE'),
    )
  )
    throw new Error('原卡模式要求使用主接口变量更新');
}
