import { createQuickJsBackend } from '../../ejs/ejs-quickjs-backend';
import { nsfwEnabled } from '../../content/nsfw-filter';
import type { LoreLookup } from '../../ejs/ejs-capabilities';
import type { TemplateState, PromptTrace } from './types';

export interface TemplateEvalContext {
  lore?: LoreLookup;
  pluginVars?: Record<string, unknown>;
  turn?: number;
  weather?: string;
}

const backend = createQuickJsBackend({ budget: { entryTimeoutMs: 400 } });

// 这一段与模板一起在同一个受限 QuickJS pass 内运行。消息变量只读，不将宏变量混入 stat_data。
// 地理数据只在本次组装可见，不跟随每楼的模板写入持久化。
const adapter = String.raw`<%
// 原卡对 _.get 取出的对象原地筛选。经过宿主 JSON 桥会复制对象，丢失这次筛选。
_.get = (root, path, fallback) => {
  let current = root;
  for (const key of String(path).split('.')) {
    if (current == null || !Object.hasOwn(current, key)) return fallback;
    current = current[key];
  }
  return current === undefined ? fallback : current;
};
// QuickJS 不含 ICU，宿主在进沙箱前按原模板的中文排序预计算地名次序。
const compare = String.prototype.localeCompare;
String.prototype.localeCompare = function (other, locale) {
  const ranks = stats.ranks;
  if (locale === 'zh-Hans-CN' && Object.hasOwn(ranks, this) && Object.hasOwn(ranks, other))
    return ranks[this] - ranks[other];
  return compare.call(this, other);
};
globalThis.getMessageVar = (path, options) => {
  vars.reads.push('message.' + path);
  const found = _.get(stats.message, path, undefined);
  if (found !== undefined) return found;
  const pluginPath = String(path).replace(/^stat_data(?:\.|$)/, '');
  const fromPlugin = pluginPath ? _.get(stats.pluginVars, pluginPath, undefined) : undefined;
  return fromPlugin !== undefined ? fromPlugin : options?.defaults;
};
// 酒馆助手使用对象路径。这里仅开放本卡所用的点分键和 JSON 字符串下标。
const localPath = key => {
  const parts = [];
  const pattern = /(?:^|\.)([^.[\]]+)|\[("(?:\\.|[^"\\])*")\]/gy;
  let cursor = 0;
  while (cursor < key.length) {
    const m = pattern.exec(key);
    if (!m) throw Error('无法解析会话路径');
    const segment = m[1] ?? JSON.parse(m[2]);
    if (!segment || ['__proto__','constructor','prototype'].includes(segment)) throw Error('非法会话路径');
    parts.push(segment);
    cursor = pattern.lastIndex;
  }
  if (!parts.length) throw Error('缺少会话路径');
  return parts;
};
globalThis.getLocalVar = (key, options) => {
  vars.reads.push('local.' + key);
  if (key === 'runtime_geo_compact_data') return stats.geo;
  let current = vars.locals;
  for (const part of localPath(key)) {
    if (current == null || !Object.hasOwn(current, part)) return options?.defaults;
    current = current[part];
  }
  return current;
};
globalThis.setLocalVar = (key, value) => {
  const path = localPath(key);
  const leaf = path.pop();
  let parent = vars.locals;
  for (const part of path) {
    if (!Object.hasOwn(parent, part)) parent[part] = {};
    parent = parent[part];
    if (!parent || typeof parent !== 'object' || Array.isArray(parent)) throw Error('错误的会话对象');
  }
  vars.writes.push('local.' + key);
  parent[leaf] = value;
};
globalThis.getvar = (key) => {
  vars.reads.push('chat.' + key);
  if (Object.hasOwn(vars.macros, key)) return vars.macros[key];
  const fromPlugin = _.get(stats.pluginVars, String(key), undefined);
  return fromPlugin !== undefined ? fromPlugin : undefined;
};
Object.defineProperty(globalThis, 'variables', {
  get: () => ({ stat_data: JSON.parse(JSON.stringify(stats.message.stat_data)) }),
  configurable: true,
});
if (globalThis.TavernHelper) {
  globalThis.TavernHelper.getVariables = () => ({
    stat_data: JSON.parse(JSON.stringify(stats.message.stat_data)),
  });
}
_.omitBy = (map, func) => _.pickBy(map, (v, k) => !func(v, k));
_.forEach = _.forOwn;
const chain = _.chain;
_.chain = (value) => {
  const item = chain(value);
  item.filter = (fn) => _.chain(value.filter(fn));
  item.flatMap = (fn) => _.chain(value.flatMap(typeof fn === 'function' ? fn : x => x[fn]));
  return item;
};
Math.random = () => {
  vars.seed = (Math.imul(1664525, vars.seed) + 1013904223) >>> 0;
  vars.random.push(vars.seed);
  return vars.seed / 4294967296;
};
%>`;

export async function renderTemplates(
  entries: { uid: string; content: string }[],
  stat: Record<string, unknown>,
  geo: Record<string, unknown>,
  state: TemplateState,
  trace: PromptTrace,
  extra?: TemplateEvalContext,
) {
  const vars = {
    macros: state.macros,
    locals: state.locals,
    seed: trace.seed,
    reads: [] as string[],
    writes: [] as string[],
    random: [] as number[],
  };
  const names = (Array.isArray(geo.places) ? geo.places : [])
    .map((p) => String(p.name))
    .sort(new Intl.Collator('zh-Hans-CN').compare);
  const ranks = Object.fromEntries(names.map((name, index) => [name, index]));
  const capabilities = extra
    ? {
        ...(extra.lore ? { lore: extra.lore } : {}),
        ...(extra.turn !== undefined ? { turn: extra.turn } : {}),
        ...(extra.weather !== undefined ? { weather: extra.weather } : {}),
      }
    : undefined;
  const outcomes = await backend.runPass([{ uid: 'adapter', content: adapter }, ...entries], {
    stats: {
      message: { stat_data: stat },
      geo,
      ranks,
      explicit: nsfwEnabled(),
      pluginVars: extra?.pluginVars ?? {},
    },
    historyText: '',
    vars,
    seed: String(trace.seed),
    ...(capabilities && Object.keys(capabilities).length ? { capabilities } : {}),
  });
  const error = outcomes.find((r) => !r.ok);
  if (error) throw new Error('模板 ' + error.uid + ' 无法渲染 · ' + error.error);
  state.locals = vars.locals;
  trace.reads.push(...vars.reads);
  trace.writes.push(...vars.writes);
  trace.random.push(...vars.random);
  return new Map(outcomes.map((r) => [r.uid, r.text]));
}
