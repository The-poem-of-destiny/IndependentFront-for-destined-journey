import type { FloorData } from '../floor-store';
import type { BeautifierRule } from '../../types/types';
import { workshopPromptRole } from '../../workshop/workshop-regex-map';
import { replaceWorkshopText } from '../../workshop/workshop-replacement';
import type { JournalProjection } from '../preset-journal';
import type { ReplayRules } from '../replay';
import type { OutputTool } from '../transport';
import type {
  CardPrompt,
  MessagePiece as Piece,
  PromptHistory,
  PromptTrace,
  TemplateState,
} from './types';
import {
  applyNsfwMode,
  filterNsfwMessages,
  filterNsfwText,
  nsfwEnabled,
} from '../../content/nsfw-filter';
import { isProtectedContentInstalled } from '../../content/pack-runtime';
import { estimateTokens } from '../../utils/token-estimate';
import { localActionSummary } from '../actions';
import { battlePrompt } from '../combat/battle';
import { row } from '../actions/shared';
import { historyText } from '../settle';
import { createMacros } from './macros';
import { renderTemplates } from './templates';
import { selectLore } from './world';
import { creationLore } from './creation-lore';
import {
  activeRole,
  creationContext,
  CUSTOM_START_GREETING,
  scopedCardPrompt,
  withoutWorkshopSnapshots,
} from '../creation';
import { assemblePluginMessages } from '../preset-plugin';
import type { CommittedHistory } from './history-cache';
import { renderFloorPluginPrompt } from '../../plugins/floor-plugin-prompt';
import { floorTime } from '../floor-context';
import { rulePrompts } from '../rule-prompts';

export type TurnSupplements = {
  /** 仅本轮已启用的原文和提示词正则。显示专用模板不流入提示词。 */
  workshopPromptRules?: readonly BeautifierRule[];
  /** 已授权帧的临时背景。与预设指令、历史和本轮玩家输入各自独立。 */
  workshopPrompts?: readonly { source: string; text: string; depth: number }[];
  /** 建档时选作核心的工坊项目仍在本档启用时，使用已装版本的名称。 */
  workshopCoreName?: string;
  /** 从启用工坊角色条目静态提取的视觉配置，合并入本轮模板 locals 供首次登场渲染。 */
  workshopProfiles?: Record<string, Record<string, unknown>>;
  creationOverrides?: import('./creation-lore').CreationOverrides;
  plugins?: import('../../types/types-plugin').PluginPromptInputs;
  /** 插件在楼层 meta 中写入的变量/地图事实/新闻/扩展字段摘要（纯文本，不执行模板）。 */
  pluginState?: string;
  memories?: string[];
  lore?: string[];
  excludedLore?: number[];
  events?: string[];
};
type Options = TurnSupplements & {
  journal?: JournalProjection;
  cache?: { scope: string; history: CommittedHistory };
  seed: number;
  context?: number;
  reserve?: number;
  // 只供原生 A 组对照；游戏始终使用 JSON。
  referenceYaml?: (value: unknown) => string;
};

function historyMessages(
  card: CardPrompt,
  history: PromptHistory[],
  input: string,
  trace: PromptTrace,
  cache?: Options['cache'],
) {
  const entries: Piece[] = [];
  const regex = card.regex.map((re) => {
    const parsed = /^\/(.*)\/([a-z]*)$/.exec(re);
    return parsed ? new RegExp(parsed[1], parsed[2]) : new RegExp(re, 'g');
  });
  const render = (raw: string) => {
    let content = historyText(raw).replace(/\r\n?/g, '\n');
    for (const re of regex) content = content.replace(re, '');
    if (/<\/?(?:updatevariable|jsonpatch)\b/i.test(content))
      throw new Error('历史消息含未处理的更新块');
    return content;
  };
  // 自建问候没有更新块，不走回复解析。旧档的空白创角楼仍跳过，也不将建档摘要发给模型。
  const root = history[0];
  if (root?.kind === 'opening' && root.data.creation && root.data.raw === CUSTOM_START_GREETING)
    entries.push({ role: 'assistant', content: CUSTOM_START_GREETING, ids: ['history.0'] });
  const chat = history.filter((row) => row.kind !== 'local' && !row.data.creation);
  const cached = cache?.history.project(cache.scope, chat, render);
  if (cached) trace.cachedHistory = cached.hits;
  for (const [index, item] of chat.entries()) {
    const { raw, input: text } = item.data;
    if (text) entries.push({ role: 'user', content: text, ids: ['history.' + entries.length] });
    const content = cached?.contents[index] ?? render(raw);
    entries.push({ role: 'assistant', content, ids: ['history.' + entries.length] });
  }
  entries.push({ role: 'user', content: input, ids: ['input'] });
  return entries;
}

/** 只改本次请求里的消息副本。缓存复用清洗后的原文，深度、启用情况和规则顺序每次重算。 */
function applyWorkshopPromptRules(
  past: Piece[],
  rules: TurnSupplements['workshopPromptRules'],
  user: string,
) {
  if (!rules?.length) return;
  const active = [];
  // 两项都不勾的规则先处理原文，双勾规则与仅发送规则随后按作者顺序处理一次。
  for (const rule of rules) {
    if (!rule.enabled) continue;
    const placement = workshopPromptRole(rule);
    if (!placement) continue;
    try {
      active.push({ rule, placement, pattern: new RegExp(rule.pattern, rule.flags) });
    } catch {
      // 旧备份可能包含安装后编辑坏的规则，单条失败不影响其他消息。
      continue;
    }
  }
  active.sort(
    (a, b) =>
      Number(b.rule.workshopStage === 'source') - Number(a.rule.workshopStage === 'source') ||
      a.rule.order - b.rule.order,
  );
  // 先按原序列计深度。整个面板被隐藏后不向服务商发送空消息，也不让更早的消息顶替它的深度。
  let depth = -1;
  for (let index = past.length - 1; index >= 0; index--) {
    const message = past[index];
    const id = message.ids[0];
    if (id !== 'input' && !id.startsWith('history.')) continue;
    depth++;
    let content = message.content;
    for (const { rule, pattern, placement } of active) {
      if (!content) break;
      if (placement !== 'both' && placement !== message.role) continue;
      if (depth < (rule.minDepth ?? 0) || depth > (rule.maxDepth ?? Infinity)) continue;
      pattern.lastIndex = 0;
      content = replaceWorkshopText(content, pattern, rule.replacement, user);
    }
    if (content === message.content) continue;
    if (content.trim()) message.content = content;
    else if (id === 'input') throw new Error('工坊提示词正则处理后，本轮玩家输入为空');
    else past.splice(index, 1);
  }
}

function workshopBackground(prompts: TurnSupplements['workshopPrompts']) {
  return (prompts ?? []).flatMap(({ source, text, depth }, index) => {
    const body = filterNsfwText(text);
    if (!body.trim()) return [];
    const data = { 来源: '工坊背景资料', 作品: filterNsfwText(source).slice(0, 128), 内容: body };
    const piece: Piece = {
      role: 'user',
      content: JSON.stringify(data).replace(/</g, '\\u003c'),
      ids: ['workshop.prompt.' + index],
    };
    return [{ depth, piece }];
  });
}

/** 在模板和预设插件处理完后插入独立数据，不让脚本指定角色、覆盖输入或改动固定前缀。 */
function insertWorkshopBackground(
  pieces: Piece[],
  background: ReturnType<typeof workshopBackground>,
) {
  if (!background.length) return;
  const input = pieces.findIndex((p) => p.ids.includes('input'));
  const positions = [input];
  for (let index = input - 1; index >= 0; index--) {
    if (pieces[index].ids.every((id) => id.startsWith('history.'))) positions.push(index);
  }
  // 本轮输入始终留在这些补充之后。没有更早的可见历史时停在最早的对话位置。
  const insertions = background.map(({ depth, piece }) => ({
    index: positions[Math.min(Math.max(depth - 1, 0), positions.length - 1)],
    piece,
  }));
  for (const { index, piece } of insertions.reverse().sort((a, b) => b.index - a.index))
    pieces.splice(index, 0, piece);
}

function project(source: string) {
  const output = "YAML.stringify(cleanData, { blockQuote: 'literal' })";
  if (source.split(output).length !== 2) throw new Error('原卡变量展示模板已变化');
  return source.replace(output, 'JSON.stringify(cleanData)');
}

function visibleStatus(content: string, options: Options) {
  const start = /<status_current_variables>\s*(?=\{)/.exec(content);
  const stop = content.lastIndexOf('</status_current_variables>');
  if (!start || stop <= start.index) throw new Error('缺少原卡 JSON 状态块');
  // JSON 值可能含有字面量的闭合标签，不能把第一个同名标签当结尾。
  const begin = start.index + start[0].length;
  const json = content.slice(begin, stop).trimEnd();
  const parsed = JSON.parse(json);
  if (!parsed.主角 || !parsed.世界 || Object.prototype.hasOwnProperty.call(parsed, '事件'))
    throw new Error('状态可见字段与原卡不一致');
  const yaml = options.referenceYaml;
  return yaml
    ? content.slice(0, begin) + yaml(parsed) + content.slice(begin + json.length)
    : content;
}

function merge(parts: Piece[], trim: boolean): Piece {
  const content = parts
    .map((p) => p.content)
    .filter(Boolean)
    .join('\n');
  return {
    ids: parts.flatMap((p) => p.ids),
    role: 'system',
    content: trim ? content.trim() : content,
  };
}

export async function assemblePrompt(
  rules: ReplayRules,
  parent: FloorData,
  history: PromptHistory[],
  input: string,
  options: Options,
) {
  if (!rules.prompt || !rules.geo || parent.contentId !== rules.contentId)
    throw new Error('缺少匹配的卡片、地理或预设');
  const creation = withoutWorkshopSnapshots(
    activeRole(history[0]?.data.creation, parent.runtime.meta),
    options.workshopCoreName,
  );
  const card = scopedCardPrompt(rules.prompt, creation);
  if (!input.trim()) throw new Error('缺少本轮玩家输入');
  const trace: PromptTrace = {
    preset: card.preset,
    seed: options.seed,
    active: [],
    sources: [],
    estimatedTokens: 0,
    omittedMessages: 0,
    reads: [],
    writes: [],
    random: [],
  };
  const state = structuredClone(
    parent.runtime.template ?? { macros: {}, locals: {}, sticky: {} },
  ) as TemplateState;
  const expand = createMacros(card, state.macros, trace);
  const hidden = new Set(options.journal?.hiddenIds ?? []);
  const past = historyMessages(
    card,
    history.filter((h) => !h.id || !hidden.has(h.id)),
    input,
    trace,
    options.cache,
  );
  for (const record of options.journal?.discussions ?? []) {
    past.splice(
      past.length - 1,
      0,
      { role: 'user', content: record.input, ids: ['discussion.' + record.id + '.question'] },
      { role: 'assistant', content: record.text, ids: ['discussion.' + record.id + '.answer'] },
    );
  }
  const injections = rulePrompts(rules, parent);
  const ignored = new Set(options.excludedLore);
  const creationText = new Map<number, string>();
  const lore = creation
    ? creationLore(
        card.lore,
        creation,
        rules.creationEntries ?? [],
        parent.stat,
        options.creationOverrides,
        creationText,
      )
    : card.lore;
  const world = row(parent.stat.世界);
  const { selected, sticky } = selectLore(
    lore.filter((entry) => !ignored.has(entry.id) && (!entry.nsfw || nsfwEnabled())),
    past.map((m) => m.content),
    state.sticky,
    (id, content) => expand(id, filterNsfwText(content)),
    injections.filter((p) => p.should_scan).map((p) => p.content),
    {
      location: String(world.地点 ?? ''),
      recentText: past
        .slice(-2)
        .map((m) => m.content)
        .join('\n'),
      gameTime: floorTime(String(world.时间 ?? '')) ?? undefined,
    },
  );
  state.sticky = sticky;
  trace.sticky = sticky;
  trace.active = selected.map((p) => p.activation);
  if (!selected.some((s) => s.entry.id === card.projection)) throw new Error('变量展示条目未激活');

  // 酒馆对同一位置的条目逐条前插。预设绝对深度与世界书深度各占一条消息。
  const groups = new Map<string, Piece[]>();
  const depths = new Map<number, Piece[]>();
  function inject(depth: number, piece: Piece) {
    if (!piece.content.trim()) return;
    const list = depths.get(depth) ?? [];
    list.push(piece);
    depths.set(depth, list);
  }
  for (const { entry, content } of [...selected].sort((a, b) => b.entry.order - a.entry.order)) {
    if (creationText.has(entry.id)) continue;
    const slot =
      entry.position === 4
        ? String(entry.depth)
        : entry.position === 0
          ? 'worldInfoBefore'
          : 'worldInfoAfter';
    const list = groups.get(slot) ?? [];
    list.unshift({
      role: 'system',
      content: entry.id === card.projection ? project(content) : content,
      ids: ['lore.' + entry.id],
    });
    groups.set(slot, list);
  }
  const fieldVariables: Record<string, Record<string, string>> = {};
  const before: Piece[] = [];
  const after: Piece[] = [];
  let slot = before;
  // 受保护内容包下，个人导入 ST 预设使用独立宏表，不可读写官方 lore.* 写入的 state.macros。
  const presetExpand =
    card.dataOnly && !card.plugin && isProtectedContentInstalled()
      ? createMacros(card, {}, trace)
      : expand;
  for (const b of card.blocks) {
    if (b.marker) {
      if (b.id === 'chatHistory') slot = after;
      else if (groups.has(b.id)) slot.push(merge(groups.get(b.id)!, false));
      else if (
        ![
          'worldInfoBefore',
          'worldInfoAfter',
          'personaDescription',
          'charDescription',
          'charPersonality',
          'scenario',
          'dialogueExamples',
        ].includes(b.id)
      )
        throw new Error('未知的预设插入位置 ' + b.id);
      continue;
    }
    const id = 'preset.' + b.id;
    const content = presetExpand(id, b.content);
    if (card.dataOnly && content.includes('<%')) {
      if (!card.plugin) throw new Error('导入预设的模板脚本不可执行');
      fieldVariables[id] = { ...state.macros };
    }
    if (!content.trim()) continue;
    const piece = { role: b.role, content, ids: [id] };
    if (b.depth !== null) inject(b.depth, { ...piece, content: content.trim() });
    else slot.push(piece);
  }
  for (const [name, items] of groups) {
    if (!/^\d+$/.test(name)) continue;
    inject(Number(name), merge(items, true));
  }
  for (const p of injections) {
    if (p.position === 'none') continue;
    if (p.position !== 'in_chat' || p.role !== 'system')
      throw new Error('未支持的规则注入位置 ' + p.id);
    inject(p.depth, {
      role: 'system',
      content: p.content.replace(/{{user}}/g, () => card.user),
      ids: ['rule.' + p.id],
    });
  }
  const actions = localActionSummary(parent);
  if (actions) inject(0, { role: 'system', content: actions, ids: ['local'] });

  const allPieces = () => [
    ...before,
    ...[...depths.keys()].sort((a, b) => b - a).flatMap((d) => depths.get(d)!),
    ...after,
  ];
  const templates = allPieces().filter(
    (p) =>
      p.content.includes('<%') &&
      !p.ids[0].startsWith('rule.') &&
      p.ids[0] !== 'local' &&
      (!card.dataOnly || p.ids[0].startsWith('lore.')),
  );
  const activeLoreEntries = ignored.size ? lore.filter((entry) => !ignored.has(entry.id)) : lore;
  const loreLookup = {
    get: (entryName: string) => {
      const target = String(entryName ?? '');
      if (!target) return null;
      const byId = activeLoreEntries.find((entry) => String(entry.id) === target);
      if (byId) return byId.content;
      const byKey = activeLoreEntries.find((entry) => entry.keys.includes(target));
      if (byKey) return byKey.content;
      const matchedCatalog = (rules.creationEntries ?? []).find(
        (entry) => entry.name === target || entry.uid === target,
      );
      if (matchedCatalog) {
        const hit = activeLoreEntries.find(
          (entry) =>
            entry.order === matchedCatalog.order &&
            entry.keys.length === matchedCatalog.key.length &&
            entry.keys.every((k, i) => k === matchedCatalog.key[i]),
        );
        if (hit) return hit.content;
      }
      return null;
    },
    list: () => activeLoreEntries.map((entry) => entry.keys[0] ?? String(entry.id)),
  };
  const pluginMeta = row(parent.runtime.meta);
  const pluginVars = row(pluginMeta.pluginVariables);
  const rendered = await renderTemplates(
    templates.map((p) => ({ uid: p.ids.join('/'), content: p.content })),
    parent.stat,
    rules.geo,
    state,
    trace,
    {
      lore: loreLookup,
      pluginVars,
      turn: past.length,
      weather:
        typeof row(parent.stat.世界).天气 === 'string' ? String(row(parent.stat.世界).天气) : '',
    },
  );
  if (options.workshopProfiles && Object.keys(options.workshopProfiles).length) {
    const locals = row(state.locals);
    const charInfo = row(locals.char_info);
    const profiles = { ...row(charInfo.profiles) };
    for (const [name, profile] of Object.entries(options.workshopProfiles)) {
      if (!Object.prototype.hasOwnProperty.call(profiles, name)) profiles[name] = profile;
    }
    state.locals = { ...locals, char_info: { ...charInfo, profiles } };
  }
  for (const p of templates) {
    const key = p.ids.join('/');
    const text = rendered.get(key);
    if (text === undefined) throw new Error('未能完成模板 ' + key);
    p.content = p.ids.includes('lore.' + card.projection) ? visibleStatus(text, options) : text;
  }
  // 不改变世界书命中，也不把用户安装的替换串送入宏和模板执行。
  applyWorkshopPromptRules(past, options.workshopPromptRules, card.user);
  const explicit = nsfwEnabled();
  if (!explicit) {
    for (const p of allPieces()) p.content = applyNsfwMode(p.content, false);
    for (const p of past) p.content = applyNsfwMode(p.content, false);
  }
  // 先执行固定模板，再合并同深度的扩展，确保剧情衍生的提示只作为数据。
  for (const [depth, pieces] of depths) {
    if (!pieces.some((p) => p.ids[0].startsWith('rule.'))) continue;
    const preset = pieces.filter((p) => p.ids[0].startsWith('preset.'));
    const local = pieces.filter((p) => p.ids[0] === 'local');
    const extensions = pieces.filter((p) => !preset.includes(p) && !local.includes(p));
    const key = (p: Piece) =>
      p.ids[0].startsWith('lore.') ? 'customDepthWI_' + depth + '_0' : p.ids[0].slice(5);
    extensions.sort((a, b) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0));
    depths.set(depth, [
      ...preset,
      merge(
        extensions.map((p) => ({ ...p, content: p.content.trim() })),
        true,
      ),
      ...local,
    ]);
  }
  if (creation)
    inject(1, {
      role: 'system',
      content: creationContext(
        creation,
        past.slice(-2).map((m) => m.content),
        rules.creationEntries,
      ),
      ids: ['creation'],
    });
  // 已确认的分层记忆只作为纯文本插入，不能触发模板、世界书或宏。
  const pluginText = options.plugins ? renderFloorPluginPrompt(options.plugins) : '';
  const battle = card.discussion ? '' : battlePrompt(parent);
  if (battle) inject(0, { role: 'system', content: battle, ids: ['battle'] });
  const pluginBlocks = [pluginText, options.pluginState ?? ''].filter(Boolean);
  const overrides = selected.flatMap(({ entry }) => creationText.get(entry.id) ?? []);
  for (const [id, entries] of [
    ['memories', options.memories],
    ['worldbook', [...overrides, ...(options.lore ?? [])]],
    ['events', options.events],
    ['plugins', pluginBlocks],
  ] as const) {
    if (entries?.length) inject(1, { role: 'system', content: entries.join('\n'), ids: [id] });
  }
  for (const item of options.journal?.injections ?? [])
    inject(item.depth, { role: 'system', content: item.content, ids: ['summary.' + item.id] });
  const cost = (p: Piece) => estimateTokens(p.content) + 4;
  const context = options.context ?? card.context;
  const output = options.reserve ?? Number(card.sampling.maxTokens);
  const background = workshopBackground(options.workshopPrompts);
  const backgroundCost = background.reduce((sum, item) => sum + cost(item.piece), 0);
  const limit = context - output - backgroundCost;
  if (backgroundCost && limit <= 0) throw new Error('工坊背景资料超过可用上下文预算');
  let originalTokens = 0;
  if (!card.plugin) {
    const fixedTokens = allPieces().reduce((n, p) => n + cost(p), 0);
    let total = fixedTokens + past.reduce((n, p) => n + cost(p), 0);
    originalTokens = total;
    // 常规预设先裁最早的历史，保留本次输入和它前面的回复。
    while (total > limit && past.length > 2) {
      const removed = past.shift()!;
      total -= cost(removed);
      (trace.omittedHistory ??= []).push(...removed.ids);
      trace.omittedMessages++;
    }
    if (total > limit || !Number.isFinite(limit))
      throw new Error('上下文不足，正文前估计需要 ' + total + ' tokens，可用 ' + limit);
  }
  let pieces = [...before];
  const ordered = [...depths.keys()].sort((a, b) => b - a);
  for (let i = 0; i <= past.length; i++) {
    for (const depth of ordered) {
      if (Math.max(0, past.length - depth) === i) pieces.push(...depths.get(depth)!);
    }
    if (past[i]) pieces.push(past[i]);
  }
  pieces.push(...after);
  // 插件在世界书模板执行完毕后接收纯文本，插件输出永不重新作为模板执行。
  let outputTool: OutputTool | undefined;
  if (card.plugin) {
    ({ pieces, originalTokens, outputTool } = await assemblePluginMessages(
      card.plugin,
      pieces,
      trace,
      card.user,
      limit,
      state.macros,
      fieldVariables,
      // 预览和受保护请求的重放可以没有本地历史缓存，编排模式始终取自父楼。
      parent.runtime.generationMode === 'direct_cached' && !card.discussion,
    ));
  }
  if (pieces.filter((p) => p.ids.includes('input')).length !== 1)
    throw new Error('本轮输入位置不唯一');
  if (battle && pieces.filter((p) => p.ids.includes('battle')).length !== 1)
    throw new Error('战报未能完整加入请求，请检查预设或上下文长度');
  insertWorkshopBackground(pieces, background);
  trace.sources = pieces.map((p) => ({ ids: p.ids, estimatedTokens: cost(p) }));
  const total = trace.sources.reduce((n, p) => n + p.estimatedTokens, 0);
  if (!Number.isFinite(limit) || total > context - output)
    throw new Error('组装后的消息超过上下文预算');
  trace.estimatedTokens = total;
  trace.budget = {
    context,
    output,
    omittedTokens: Math.max(0, originalTokens + backgroundCost - total),
  };
  trace.reads = [...new Set(trace.reads)];
  trace.writes = [...new Set(trace.writes)];
  const messages = filterNsfwMessages(
    pieces.map(({ role, content }) => ({ role, content })),
    explicit,
  );
  return { messages, trace, state, ...(outputTool ? { outputTool } : {}) };
}
