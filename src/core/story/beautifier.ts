/**
 * 输出美化器 — 正则替换管道 (Beautifier)
 *
 * Phase 7e: 对 AI 生成的叙事文本进行基于正则的后处理美化。
 * Phase 10i: 预设规则库 (beautifier-rules.json) + 世界书/角色绑定 auto-enable。
 *
 * 设计决策:
 * - 纯函数模块，无副作用，无外部依赖
 * - 规则替换保持原样，由 UI 的网络可用 opaque iframe 承担执行边界
 * - 编译失败静默跳过，不阻断管道
 */

import type { BeautifierRule, WorldBook } from '../types/types';
import { reportContentFetch } from '../content/content-source';
import { isReservedOfficialBeautifierRuleId } from '../content/pack-policy-runtime';
import { uidPartition } from '../content/worldbook-uid';
import { WORKSHOP_RULE_ID_PREFIX } from '../workshop/workshop-types';
import {
  isWorkshopText,
  wholeMatchEdge,
  workshopReplacement,
} from '../workshop/workshop-replacement';
import { staticWorkshopOwner, workshopRanges } from './workshop-nesting';

// ========== Helpers ==========

/**
 * 将字符串中的 HTML 特殊字符转义为实体。
 * 用于内置规则中防止 AI 输出内容被浏览器解析为 HTML。
 */
export function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

/**
 * 🔒 仅转义 & < >（不转义引号）— 用于 beautifier 处理原始模型文本 (P1-01)。
 *
 * 规则 pattern 可能依赖原文引号（如内置对话卡片规则匹配 `("对话")` 里的 `"`），
 * 若把引号也转义成 `&quot;` 会破坏匹配；而在纯文本上下文里引号不构成注入 ——
 * 原文的标签已被 `<` `>` 转义废掉，残留的引号只是字面字符。
 *
 * 与 escapeHtml 的区别：后者额外转义 `"` `'`，用于属性值等需要引号安全的场景。
 */
export function escapeHtmlBasic(str: string): string {
  return str.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

// ========== Built-in Rules (Legacy) ==========

/** 内置对话卡片规则的 id（native 渲染按此识别对话卡片匹配段）。 */
export const DIALOGUE_CARD_RULE_ID = 'builtin-dialogue-card';

/**
 * 对话卡片规则的正则源码：`[名字]{情绪/动作}("台词")`。
 *
 * 捕获组：1 = 名字，2 = 情绪/动作（可空），3 = 台词。
 * 兼容全角方括号/花括号/圆括号、中英文各式引号与「」『』、名字两侧的 Markdown 粗体星号，
 * 以及名字与括号之间的空格。台词可含引号和换行，遇空行或下一行的对白起始符即停止，
 * 避免上一人漏写闭合符时吞掉下一人的台词。边界检查不产生捕获组。
 * 名字不可跨行，名字后接冒号或换行再接台词都不算对话卡片。
 *
 * 🔴 私有内容仓 `fated_poem_independent_assets` 的预设美化规则（`builtin-dialogue-card`）
 *    使用同一个 pattern，两处**手工同步**：改这里必须同步改那边，反之亦然。
 */
const dialogueStart = String.raw`(?<!!)\*{0,2}[\[［](?![0-9０-９\s]+[\]］])\*{0,2}([^\[\]［］*\r\n]{1,40})\*{0,2}[\]］]\*{0,2}[ \t]*(?:[{｛]([^{}｛｝\r\n]{0,60})[}｝])?[ \t]*[(（][ \t]*["“”„「『＂]`;
const dialogueBody = String.raw`((?:(?!\r?\n[ \t\u3000]*(?:\r?\n|\*{0,2}[\[［][^\[\]［］\r\n]{1,44}[\]］]\*{0,2}[ \t]*(?:[{｛][^{}｛｝\r\n]{0,60}[}｝])?[ \t]*[(（][ \t]*["“”„「『＂]))[\s\S])*?)`;
const dialogueEnd = String.raw`["”“」』＂][ \t]*[)）]`;
export const DIALOGUE_CARD_PATTERN = dialogueStart + dialogueBody + dialogueEnd;

/** 对话卡片规则的正则 flags（与内容仓同步）。 */
export const DIALOGUE_CARD_FLAGS = 'gm';

const completeDialogue = new RegExp(DIALOGUE_CARD_PATTERN, DIALOGUE_CARD_FLAGS);
// 不用 m，只有当前流的末尾允许暂缺闭合符，不能把每个换行当作结尾。
const liveDialogue = new RegExp(
  dialogueStart + dialogueBody + String.raw`(?:(${dialogueEnd})|["”“」』＂]?[ \t]*$)`,
  'g',
);

/** 仅用于显示与复制。分节、编辑和模型历史始终使用原文。 */
export function plainDialogue(text: string, streaming = false): string {
  return text.replace(
    streaming ? liveDialogue : completeDialogue,
    (_: string, name: string, mood: string | undefined, body: string, ending?: string | number) => {
      const action = mood?.trim();
      const closed = !streaming || Boolean(ending);
      return (
        name.trim() + (action ? '（' + action + '）' : '') + '：「' + body + (closed ? '」' : '')
      );
    },
  );
}

/**
 * 返回内置美化规则列表。
 *
 * @deprecated Phase 10i: 内置规则已迁移到 data/defaults/beautifier-rules.json。
 *   请使用 loadPresetRules() + mergeRules() 获取完整规则列表。
 *   此函数保留仅用于向后兼容，未来版本将移除。
 */
export function getBuiltinRules(): BeautifierRule[] {
  return [
    {
      id: DIALOGUE_CARD_RULE_ID,
      name: '对话卡片',
      scope: 'maintext',
      pattern: DIALOGUE_CARD_PATTERN,
      flags: DIALOGUE_CARD_FLAGS,
      replacement:
        '<div class="dialogue-card">' +
        '<div class="dialogue-header">' +
        '<span class="dialogue-avatar">$1</span>' +
        '<span class="dialogue-name">$1</span>' +
        '</div>' +
        '<div class="dialogue-body">"$3"</div>' +
        '</div>',
      enabled: true,
      order: 0,
      isBuiltin: true,
    },
    {
      id: 'builtin-kill-proliferation',
      name: '杀增殖',
      scope: 'global',
      pattern: '极其|由于',
      flags: 'gi',
      replacement: '',
      enabled: false,
      order: 1,
      isBuiltin: true,
    },
  ];
}

// ========== Preset Rules ==========

/**
 * 从 beautifier-rules.json 加载预设规则库。
 *
 * @returns 预设规则列表（含内置 + 远程导入的规则）
 */
/**
 * 规则字段归一化（占位文件与 pack 规则共用）。
 *
 * 🔴 pack 规则（content-store 装包后走 provider 内存层）直接来自构建器 JSON，
 *    与占位文件同形状：`defaultEnabled` 而非 `enabled`、`flags` 可缺省。若不经
 *    本函数直接进 `presetRules`，`enabled` 为 undefined → 渲染侧全判不激活，
 *    `builtin-dialogue-card` 这类「出厂默认开」的规则装包后也失效（2026-08-07 真机）。
 */
export function normalizeRuleRuntime(r: any): BeautifierRule {
  return {
    id: r.id,
    name: r.name,
    scope: r.scope ?? 'maintext',
    pattern: r.pattern,
    flags: r.flags ?? 'g',
    replacement: r.replacement,
    enabled: r.defaultEnabled ?? false,
    order: r.order ?? 99,
    isBuiltin: r.isBuiltin ?? true,
    minDepth: Number.isFinite(r.minDepth) ? r.minDepth : undefined,
    maxDepth: Number.isFinite(r.maxDepth) ? r.maxDepth : undefined,
    autoEnable: r.autoEnable,
    group: r.group,
    locked: false,
  } satisfies BeautifierRule;
}

/**
 * 预设规则加载（占位文件）。
 *
 * 🔴 模块级 memo（2026-08-07）：boot / 装包 / 卸载 / 设置页兜底都会调它，派生缓存
 *    每次重算时 fetch 一次就够——重复 fetch 会污染「六面只 fetch 一轮」的装载计数
 *    语义（content-store registry 测试），也让每次装包多一次无谓网络往返。
 */
let presetRulesCache: BeautifierRule[] | null = null;
export async function loadPresetRules(): Promise<BeautifierRule[]> {
  if (presetRulesCache) return presetRulesCache;
  try {
    const resp = await fetch('/data/defaults/beautifier-rules.json');
    if (!resp.ok) {
      // 内容-引擎分离（波 1 T2 / §5.5 census）：上报内容态，不阻塞启动。
      reportContentFetch({ source: 'beautifier.loadPresetRules', status: resp.status, ok: false });
      console.warn('[Beautifier] 预设规则加载失败，回退到 getBuiltinRules():', resp.status);
      return getBuiltinRules();
    }
    const data = await resp.json();
    const raw: any[] = data?.rules ?? [];
    const rules = raw.map((r: any) => normalizeRuleRuntime(r));
    reportContentFetch({ source: 'beautifier.loadPresetRules', status: resp.status, ok: true });
    presetRulesCache = rules;
    return rules;
  } catch (err) {
    reportContentFetch({
      source: 'beautifier.loadPresetRules',
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    });
    console.warn('[Beautifier] 预设规则加载异常，回退到 getBuiltinRules():', err);
    return getBuiltinRules();
  }
}

/** 重置预设规则缓存（测试隔离用；生产不调） */
export function resetPresetRulesCache(): void {
  presetRulesCache = null;
}

// ========== Auto-Enable Resolution ==========

/**
 * 从存档的 enabledWorldBookEntries（全局 UID）提取 autoEnable 信号。
 *
 * 这是 autoEnable 的正确信号源 —— 命定核心/启用角色是**存档级**选择
 * （存于 save.metadata.enabledWorldBookEntries），不等于 worldBooks 条目的 enabled
 * （后者是「是否注入 prompt」的开关，核心书里几乎全 enabled，用它会让所有绑核心的规则恒亮）。
 *
 * @param enabledEntries 存档启用的全局 UID 列表
 */
export function collectActiveSignalsFromEntries(
  enabledEntries: string[],
  books?: readonly Pick<WorldBook, 'id' | 'builtIn' | 'partition' | 'entries'>[],
): {
  activeWorldBookIds: Set<string>;
  activeEntryUids: Set<string>;
} {
  const activeWorldBookIds = new Set<string>();
  const activeEntryUids = new Set<string>();
  for (const uid of enabledEntries) {
    if (typeof uid !== 'string' || !uid) continue;
    if (uid.startsWith('workshop:')) {
      activeWorldBookIds.add(uid);
      continue;
    }
    const partition = uidPartition(uid);
    if (!partition) continue;
    activeEntryUids.add(uid);
    activeWorldBookIds.add(partition);
  }
  if (books?.length) {
    for (const book of books) {
      if (!book?.id) continue;
      if (book.entries.some((entry) => activeEntryUids.has(entry.uid))) {
        activeWorldBookIds.add(book.id);
      } else if (
        book.builtIn !== true &&
        book.partition !== 'creative_workshop' &&
        book.entries.some((entry) => entry.enabled)
      ) {
        activeWorldBookIds.add(book.id);
      }
    }
  }
  return { activeWorldBookIds, activeEntryUids };
}

/**
 * 根据活跃世界书和角色，自动启用匹配的预设规则。
 *
 * 匹配逻辑:
 * - worldBookIds: 任一条目 ID 在活跃世界书集合中 → 匹配
 * - worldBookEntryUids: 任一条目 UID 已启用 → 匹配
 * - characterNames: 任一名字在活跃角色集合中 → 匹配
 * - 以上条件为 OR：任意一个维度匹配即启用
 *
 * 纯函数，不修改原数组。
 *
 * @param rules            预设规则列表
 * @param activeWorldBookIds 活跃世界书的 ID 集合
 * @param activeWorldBookEntryUids 活跃世界书条目的 UID 集合
 * @param activeCharacterNames 活跃角色名集合
 * @returns 处理后的规则列表（locked 字段已置位）
 */
export function resolveAutoEnable(
  rules: BeautifierRule[],
  activeWorldBookIds: Set<string>,
  activeWorldBookEntryUids: Set<string>,
  activeCharacterNames: Set<string>,
): BeautifierRule[] {
  return rules.map((rule) => {
    const ae = rule.autoEnable;
    if (!ae) return rule;

    let matched = false;

    // 检查 worldBookIds
    if (ae.worldBookIds?.length) {
      for (const id of ae.worldBookIds) {
        if (activeWorldBookIds.has(id)) {
          matched = true;
          break;
        }
      }
    }

    // 检查 worldBookEntryUids
    if (!matched && ae.worldBookEntryUids?.length) {
      for (const uid of ae.worldBookEntryUids) {
        if (activeWorldBookEntryUids.has(uid)) {
          matched = true;
          break;
        }
      }
    }

    // 检查 characterNames
    if (!matched && ae.characterNames?.length) {
      for (const name of ae.characterNames) {
        if (activeCharacterNames.has(name)) {
          matched = true;
          break;
        }
      }
    }

    if (matched) {
      return { ...rule, enabled: true, locked: true };
    }
    return rule;
  });
}

// ========== Rule Merging ==========

/**
 * 合并预设规则、用户规则和禁用列表，返回最终的规则列表。
 *
 * 合并逻辑:
 * 1. 预设规则默认状态 → 应用 auto-enable 覆盖
 * 2. `builtinDisabled` 是历史字段名，现表示「相对内置默认值翻转」的规则 ID；
 *    因而既能关掉默认开启规则，也能开启默认关闭规则（locked 除外）
 * 3. 用户自定义规则追加（同名 ID 用户优先）
 *
 * @param presetRules      loadPresetRules() 返回的预设规则
 * @param userRules        用户自定义规则
 * @param builtinDisabled  用户手动禁用的规则 ID 列表
 * @param activeWorldBookIds 活跃世界书 ID 集合
 * @param activeWorldBookEntryUids 活跃世界书条目 UID 集合
 * @param activeCharacterNames 活跃角色名集合
 * @returns 合并后的规则列表
 */
export function mergeRules(
  presetRules: BeautifierRule[],
  userRules: BeautifierRule[],
  builtinDisabled: string[],
  activeWorldBookIds: Set<string>,
  activeWorldBookEntryUids: Set<string>,
  activeCharacterNames: Set<string>,
): BeautifierRule[] {
  // Step 1: 解析 auto-enable
  const resolved = resolveAutoEnable(
    presetRules,
    activeWorldBookIds,
    activeWorldBookEntryUids,
    activeCharacterNames,
  );

  // Step 2: 应用用户手动覆盖。字段名沿用历史契约，但语义是默认状态 XOR，
  // 否则 21 条 defaultEnabled=false 的预设永远无法从设置页开启。
  const overrideSet = new Set(builtinDisabled);
  const merged = resolved.map((r) => {
    if (r.locked) return r;
    if (overrideSet.has(r.id)) return { ...r, enabled: !r.enabled };
    return r;
  });

  // Step 3: 合并用户规则 —— 文档契约「同名 ID 用户优先」（F15）。
  // 旧实现 `userRules.filter(r => !presetIds.has(r.id))` 把同 ID 用户规则**整个丢弃**、
  // 预设原样保留，与注释宣称的方向正好相反。
  //
  // 这里改为「原位替换」：
  // - 用户规则 ID 命中**非 locked** 预设 → 在该槽位整条替换（保持预设原有顺序与槽位）
  // - 用户规则 ID 命中 **locked** 预设（auto-enable 激活的系统受保护规则）→ 不可替换，
  //   保持既有抑制语义（不替换不追加，避免产出重复 ID）
  // - 未命中任何预设的独有用户规则 → 按用户原始顺序追加到末尾
  // - 用户规则自身重复 ID：后到覆盖（确定性，不产生重复 ID）
  const effective = merged.map((preset) => ({ ...preset }));
  const userByLast = new Map<string, BeautifierRule>();
  for (const r of userRules) {
    if (isReservedOfficialBeautifierRuleId(r.id)) continue;
    userByLast.set(r.id, { ...r, isBuiltin: false });
  }

  const presetIdSet = new Set(effective.map((r) => r.id));
  const overriddenIds = new Set<string>();
  for (const preset of effective) {
    if (preset.locked || isReservedOfficialBeautifierRuleId(preset.id)) continue;
    const override = userByLast.get(preset.id);
    if (override) {
      Object.assign(preset, override);
      overriddenIds.add(preset.id);
    }
  }
  for (const id of overriddenIds) userByLast.delete(id);
  // locked / 官方保留预设命中：用户规则不可替换也不追加（受保护，避免重复 ID）
  for (const id of presetIdSet) userByLast.delete(id);
  // 未命中（且非重复占位）的独有用户规则按用户顺序追加
  for (const r of userRules) {
    if (userByLast.has(r.id)) {
      effective.push(userByLast.get(r.id)!);
      userByLast.delete(r.id);
    }
  }

  return effective;
}

// ========== Processing Pipeline ==========

export interface BeautifierTextSegment {
  kind: 'text';
  /** Raw unmatched source. Escaping is deferred to serialization. */
  text: string;
  /** 外壳仍可能二次匹配。不能把已经展开的称呼交给未获读取授权的脚本。 */
  containsWorkshopName?: true;
}

export interface BeautifierMatchSegment {
  kind: 'match';
  ruleId: string;
  ruleName: string;
  /**
   * Who authored the markup in `replacement`.
   *
   * - `rule` —— 用户装过的规则（内置预设 / 用户自建 / 工坊）。信任级别 = 用户自己选的。
   * - `model` —— 本轮模型输出里合成出来的卡片（`<item_info>` / `<task_info>`）。
   *
   * 两者的隔离契约**不同**：模型正文会被世界书 / 角色卡 / 工坊文案里的注入牵着走，
   * 所以渲染面必须给 `model` 片段关掉脚本执行与共享正则存储（见
   * `BeautifiedNarrative.vue` 与 `beautifier-frame.ts` 的 `scripts` 策略）。
   */
  origin: 'rule' | 'model';
  /** Zero-based occurrence within this rule, in source order. */
  occurrence: number;
  /** Raw full match and capture groups for structured renderers. */
  source: string;
  /** 同次匹配可生成多张卡。每张保留原文，只在最后一张之后推进分节和换景位置。 */
  sharesSourceWithNext?: true;
  captures: string[];
  /** 具名捕获只作为隔离帧的字符串数据，绝不拼接进可执行代码。 */
  groups?: Record<string, string | undefined>;
  /** Rule replacement after capture expansion; rule-authored markup is retained verbatim. */
  replacement: string;
}

export type BeautifierSegment = BeautifierTextSegment | BeautifierMatchSegment;

export function consumedBeautifierSource(segment: BeautifierSegment): string {
  if (segment.kind === 'text') return segment.text;
  return segment.sharesSourceWithNext ? '' : segment.source;
}

interface BeautifierLayout {
  /** 当前投影位置 → 原文断点，按位置升序。分节按字符计数，换景忽略空白。 */
  breaks: Map<number, number>;
  start: number;
  units: (text: string) => number;
}

/** 每轮纯文本替换只顺序走一遍断点。不拆开替换词，后续规则仍在替换后的正文上匹配。 */
function textBreaks(layout: BeautifierLayout) {
  const { units } = layout;
  const pending = layout.breaks.entries();
  const next = new Map<number, number>();
  let point = pending.next();
  let position = layout.start;
  let shift = 0;
  function keepThrough(end: number) {
    while (!point.done && point.value[0] <= end) {
      next.set(point.value[0] + shift, point.value[1]);
      point = pending.next();
    }
  }
  return {
    keep(text: string) {
      position += units(text);
    },
    replace(source: string, replacement: string) {
      keepThrough(position);
      const size = units(source);
      position += size;
      if (source === replacement) return;
      while (!point.done && point.value[0] < position) point = pending.next();
      shift += units(replacement) - size;
    },
    finish() {
      keepThrough(Infinity);
      layout.breaks = next;
    },
  };
}

export interface BeautifierCompileOptions {
  /** 姓名在使用时才查询，交互卡片的读取范围由当前授权决定。 */
  workshopUser?: (ruleId: string) => string;
  /** 用户输入中的物品、任务标记只是文字，不能抢占输入规则的匹配范围。 */
  userInput?: boolean;
  /** Zero-based conversational depth from the newest user/assistant message. */
  depth?: number;
  /** 楼层正文中的标签交给整块规则，禁止普通词语命中在标签属性中间截断。 */
  protectTags?: boolean;
  /** 可交互模板只把捕获内容当作数据。模板自身、普通静态规则与原始记录均不改写。 */
  escapeCaptures?: ReadonlySet<string>;
}

const CARD_PATTERN = /<\s*(item_info|task_info)\s*>([\s\S]*?)<\s*\/\s*\1\s*>/gi;

/**
 * 单条规则在一条正文上、**仅越界重试分支**允许扫过的字符数上限。
 *
 * 只卡这一个分支是刻意的：正常命中的 `exec` 一找到就返回，成本与正文长度不成正比，
 * 拿总量卡它会误伤「长正文 + 多命中」的正经规则。见 `findEligibleMatches`。
 */
const MAX_OVERLAP_SCAN_CHARS_PER_RULE = 5_000_000;

function appendText(segments: BeautifierSegment[], text: string): void {
  if (!text) return;
  const previous = segments[segments.length - 1];
  if (previous?.kind === 'text') previous.text += text;
  else segments.push({ kind: 'text', text });
}

function nextOccurrence(occurrences: Map<string, number>, ruleId: string): number {
  const occurrence = occurrences.get(ruleId) ?? 0;
  occurrences.set(ruleId, occurrence + 1);
  return occurrence;
}

/** Native JavaScript replacement-string expansion (`$$`, `$&`, `$1..$99`, named groups, etc.). */
function expandReplacement(
  template: string,
  match: RegExpExecArray,
  input: string,
  matchIndex: number,
  escaped: boolean,
): string {
  const value = (text: string) => (escaped ? escapeHtml(text) : text);
  const captures = match.slice(1).map((capture) => value(String(capture ?? '')));
  return template.replace(/\$([$&'`]|\d{1,2}|<[^>]*>)/g, (token, marker: string) => {
    if (marker === '$') return '$';
    if (marker === '&') return value(match[0]);
    if (marker === '`') return value(input.slice(0, matchIndex));
    if (marker === "'") return value(input.slice(matchIndex + match[0].length));
    if (marker.startsWith('<')) {
      if (!match.groups) return token;
      return value(String(match.groups[marker.slice(1, -1)] ?? ''));
    }

    const index = Number(marker);
    if (index > 0 && index <= captures.length) return captures[index - 1];
    if (marker.length === 2) {
      const first = Number(marker[0]);
      if (first > 0 && first <= captures.length) return `${captures[first - 1]}${marker[1]}`;
    }
    return token;
  });
}

function advanceStringIndex(text: string, index: number, unicode: boolean): number {
  if (!unicode || index + 1 >= text.length) return index + 1;
  const first = text.charCodeAt(index);
  if (first < 0xd800 || first > 0xdbff) return index + 1;
  const second = text.charCodeAt(index + 1);
  return second >= 0xdc00 && second <= 0xdfff ? index + 2 : index + 1;
}

function findMatches(text: string, expression: RegExp): RegExpExecArray[] {
  const matcher = new RegExp(expression.source, expression.flags);
  if (!matcher.global) {
    const match = matcher.exec(text);
    return match ? [match] : [];
  }

  const matches: RegExpExecArray[] = [];
  const unicode = matcher.flags.includes('u') || matcher.flags.includes('v');
  let match: RegExpExecArray | null;
  while ((match = matcher.exec(text)) !== null) {
    matches.push(match);
    if (match[0] === '') {
      matcher.lastIndex = advanceStringIndex(text, matcher.lastIndex, unicode);
    }
  }
  return matches;
}

interface TextRange {
  segmentIndex: number;
  start: number;
  end: number;
}

interface EligibleMatch {
  segmentIndex: number;
  localIndex: number;
  match: RegExpExecArray;
  keepDelimiter?: boolean;
  nested?: string;
}

function projectSegments(segments: BeautifierSegment[]): {
  text: string;
  ranges: TextRange[];
} {
  let text = '';
  const ranges: TextRange[] = [];
  segments.forEach((segment, segmentIndex) => {
    if (segment.kind === 'match') {
      text += `\x00BEAUTIFY_${segmentIndex}\x00`;
      return;
    }
    const start = text.length;
    text += segment.text;
    ranges.push({ segmentIndex, start, end: text.length });
  });
  return { text, ranges };
}

function findEligibleMatches(
  projection: string,
  ranges: TextRange[],
  expression: RegExp,
  protectTags: boolean,
  staticTemplate?: string,
  admit?: (found: EligibleMatch) => boolean,
): EligibleMatch[] {
  const eligible: EligibleMatch[] = [];
  const collect = (range: TextRange, match: RegExpExecArray, keepDelimiter: boolean) => {
    const found = {
      keepDelimiter,
      segmentIndex: range.segmentIndex,
      localIndex: match.index - range.start,
      match,
    };
    if (admit && !admit(found)) return false;
    eligible.push(found);
    return !expression.global;
  };
  // 按当前投影计算，前序规则留下的占位符可能已经改变了偏移。
  let interior: Uint8Array | undefined;
  if (protectTags && projection.includes('<')) {
    const tags =
      /<!--\s*[a-z_][\w:.-]{0,127}\s*-->|<\/?[a-z][\w:-]*\b(?:[^<>"']|"[^"<]*"|'[^'<]*')*>/gi;
    for (const token of projection.matchAll(tags)) {
      interior ??= new Uint8Array(projection.length);
      interior.fill(1, token.index + 1, token.index + token[0].length);
    }
  }
  // 行规则可用 (>) 或换行作为前缀。仅在它原样交还标签末尾时允许从这里起匹配。
  const prefix = staticTemplate?.match(/^\$(\d{1,2})/);
  const keepsEnd = (m: RegExpExecArray) =>
    !!(
      interior?.[m.index] &&
      !interior[m.index + 1] &&
      m[0].length > 1 &&
      m[0][0] === '>' &&
      (staticTemplate?.startsWith('>') || (prefix && m[Number(prefix[1])] === '>'))
    );
  if (expression.sticky) {
    const found = findMatches(projection, expression);
    for (const match of found) {
      const end = match.index + match[0].length;
      const range = ranges.find(
        ({ start, end: rangeEnd }) => match.index >= start && end <= rangeEnd,
      );
      const keepDelimiter = keepsEnd(match);
      if (!range || (interior?.[match.index] && !keepDelimiter) || interior?.[end]) continue;
      if (collect(range, match, keepDelimiter)) break;
    }
    return eligible;
  }

  const flags = expression.global ? expression.flags : `${expression.flags}g`;
  const matcher = new RegExp(expression.source, flags);
  const unicode = matcher.flags.includes('u') || matcher.flags.includes('v');
  let overlapScan = 0;

  for (const range of ranges) {
    let searchIndex = range.start;
    while (searchIndex <= range.end) {
      matcher.lastIndex = searchIndex;
      const match = matcher.exec(projection);
      if (!match || match.index > range.end) break;
      const matchEnd = match.index + match[0].length;
      const keepDelimiter = keepsEnd(match);
      if (
        matchEnd <= range.end &&
        (!interior?.[match.index] || keepDelimiter) &&
        !interior?.[matchEnd]
      ) {
        if (collect(range, match, keepDelimiter)) return eligible;
        searchIndex =
          match[0] === ''
            ? advanceStringIndex(projection, matcher.lastIndex, unicode)
            : matcher.lastIndex;
        continue;
      }

      // 越界重试是**二次方**的：匹配从范围内起头、却越过范围尾（撞上前一条规则留下的
      // 占位符），只能退一个字符重来，而贪婪模式每次都会一路扫到正文末尾。给这个分支
      // 记账并封顶，让病态 pattern 退化成「少匹配几处」而不是卡死渲染线程。正常命中
      // 不经过这里，所以「长正文 + 多命中」的正经规则不受影响。
      overlapScan += projection.length - match.index;
      if (overlapScan > MAX_OVERLAP_SCAN_CHARS_PER_RULE) return eligible;
      searchIndex = advanceStringIndex(projection, match.index, unicode);
    }
  }

  return eligible;
}

function extractCardSegments(text: string, occurrences: Map<string, number>): BeautifierSegment[] {
  const segments: BeautifierSegment[] = [];
  let cursor = 0;
  CARD_PATTERN.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = CARD_PATTERN.exec(text)) !== null) {
    appendText(segments, text.slice(cursor, match.index));
    const tag = match[1].toLowerCase();
    const inner = match[2];
    const ruleId = `builtin:${tag}`;
    segments.push({
      kind: 'match',
      ruleId,
      ruleName: tag,
      // 卡片正文是**本轮模型输出**，不是用户装过的规则；渲染面据此收紧隔离契约。
      origin: 'model',
      occurrence: nextOccurrence(occurrences, ruleId),
      source: match[0],
      captures: [inner],
      replacement: `<div class="st-card st-${tag}">${inner}</div>`,
    });
    cursor = match.index + match[0].length;
  }
  appendText(segments, text.slice(cursor));
  if (segments.length === 0) segments.push({ kind: 'text', text: '' });
  return segments;
}

/**
 * 工坊模板若在首尾原样保留同一个自闭合标记，表示在该位置追加或前置一张卡。
 * 作者规则仍按字面模式和标志分组。运行时独立挂件按标记跟随实际命中的组，
 * 没有主卡命中时再单独匹配。每张卡独立展开、计数、授权，不重扫生成的 HTML。
 */
function workshopSlotOutputs(rules: BeautifierRule[]) {
  const slots = new Map<string, BeautifierRule[]>();
  const widgets = new Map<string, BeautifierRule[]>();
  for (const rule of rules) {
    if (
      rule.workshopStage === 'source' ||
      !rule.id.startsWith(WORKSHOP_RULE_ID_PREFIX) ||
      !/^<[a-z][\w:-]{0,127}\s*\/>$/i.test(rule.pattern)
    )
      continue;
    const standalone = rule.workshopSlot === 'append';
    const groups = standalone ? widgets : slots;
    const key = standalone ? rule.pattern : rule.pattern + rule.flags;
    const group = groups.get(key);
    if (group) group.push(rule);
    else groups.set(key, [rule]);
  }
  const outputs = new Map<BeautifierRule, BeautifierRule[]>();
  for (const group of widgets.values()) {
    for (const rule of group) outputs.set(rule, rule === group[0] ? group : []);
  }
  for (const group of slots.values()) {
    const extra = widgets.get(group[0].pattern);
    if (group.length < 2 && !extra) continue;
    const before: BeautifierRule[] = [];
    const after: BeautifierRule[] = [];
    let base: BeautifierRule | undefined;
    for (const rule of group) {
      const text = rule.replacement.trim();
      const prefix = text.startsWith(rule.pattern) ? rule.pattern : wholeMatchEdge(text, 'start');
      const suffix = text.endsWith(rule.pattern) ? rule.pattern : wholeMatchEdge(text, 'end');
      if (prefix && !suffix) {
        after.push({ ...rule, replacement: text.slice(prefix.length).trimStart() });
      } else if (suffix && !prefix) {
        before.push({ ...rule, replacement: text.slice(0, -suffix.length).trimEnd() });
      } else {
        base ??= rule;
        continue;
      }
      outputs.set(rule, []);
    }
    if (extra) after.push(...extra);
    if (before.length || after.length)
      outputs.set(base ?? group[0], [...before, ...(base ? [base] : []), ...after]);
  }
  return outputs;
}

function plainWorkshopRule(rule: BeautifierRule) {
  return (
    rule.id.startsWith(WORKSHOP_RULE_ID_PREFIX) &&
    rule.workshopStage &&
    isWorkshopText(rule.replacement)
  );
}

function applyRule(
  segments: BeautifierSegment[],
  outputs: BeautifierRule[],
  expression: RegExp,
  occurrences: Map<string, number>,
  options: BeautifierCompileOptions,
  owners: ReadonlyMap<string, string>,
  literal: Set<BeautifierMatchSegment>,
  layout?: BeautifierLayout,
): BeautifierSegment[] {
  const rule = outputs[0];
  const staticRule = outputs.length === 1 && owners.has(rule.id);
  let nesting = staticRule
    ? workshopRanges(
        segments,
        rule,
        owners,
        () =>
          workshopReplacement(
            rule.replacement,
            escapeHtml(options.workshopUser?.(rule.id) || '玩家'),
          ),
        escapeHtml,
      )
    : undefined;
  // 旧引擎不支持正则索引时，只关闭合帧，不影响原本能独立匹配的规则。
  if (nesting && !expression.flags.includes('d')) {
    try {
      expression = new RegExp(expression.source, expression.flags + 'd');
    } catch {
      nesting = undefined;
    }
  }
  const input = nesting?.folded ?? segments;
  const { text: projection, ranges } = projectSegments(input);
  const eligible = findEligibleMatches(
    projection,
    ranges,
    expression,
    !!options.protectTags,
    staticRule ? rule.replacement : undefined,
    nesting?.admit,
  );
  if (eligible.length === 0) return segments;

  const bySegment = new Map<number, EligibleMatch[]>();
  for (const found of eligible) {
    const group = bySegment.get(found.segmentIndex);
    if (group) group.push(found);
    else bySegment.set(found.segmentIndex, [found]);
  }

  const tracking =
    layout?.breaks.size && outputs.some(plainWorkshopRule) ? textBreaks(layout) : undefined;
  const next: BeautifierSegment[] = [];
  input.forEach((segment, segmentIndex) => {
    if (segment.kind === 'match') {
      tracking?.keep(
        literal.has(segment) ? segment.replacement : consumedBeautifierSource(segment),
      );
      next.push(segment);
      return;
    }
    const children = nesting?.children.get(segmentIndex) ?? [];
    let index = 0;
    let cursor = 0;
    const appendUntil = (end: number) => {
      tracking?.keep(segment.text.slice(cursor, end));
      while (index < children.length && children[index].end <= end) {
        const child = children[index++];
        if (child.start < cursor) continue;
        appendText(next, segment.text.slice(cursor, child.start));
        next.push(child.segment);
        cursor = child.end;
      }
      appendText(next, segment.text.slice(cursor, end));
    };
    for (const { localIndex, match, keepDelimiter, nested } of bySegment.get(segmentIndex) ?? []) {
      appendUntil(localIndex + (keepDelimiter ? 1 : 0));
      const captures = match.slice(1).map((capture) => String(capture ?? ''));
      let previousCard: BeautifierMatchSegment | undefined;
      let written = '';
      for (const rule of outputs) {
        // 主卡的 g、i 不扩大挂件的范围。每个挂件只在首个完全相同的标记上出现。
        if (
          rule.workshopSlot === 'append' &&
          (match[0] !== rule.pattern || occurrences.has(rule.id))
        )
          continue;
        const community = rule.id.startsWith(WORKSHOP_RULE_ID_PREFIX);
        // 双通道词语与原文处理直接替换文本，后续规则仍能匹配。富模板继续走隔离帧。
        const plain = plainWorkshopRule(rule);
        const usesName = community && /(?<!\$)<user>|\{\{user\}\}/i.test(rule.replacement);
        const user = usesName ? options.workshopUser?.(rule.id) || '玩家' : '玩家';
        const template = community
          ? workshopReplacement(rule.replacement, plain ? user : escapeHtml(user))
          : rule.replacement;
        const replacement = expandReplacement(
          nested ?? template,
          match,
          segment.text,
          localIndex,
          !plain && !!options.escapeCaptures?.has(rule.id),
        );
        if (tracking && plain) written += replacement;
        if (plain && !usesName) {
          appendText(next, replacement);
          continue;
        }
        const part: BeautifierMatchSegment = {
          kind: 'match',
          ruleId: rule.id,
          ruleName: rule.name,
          origin: 'rule',
          occurrence: nextOccurrence(occurrences, rule.id),
          source: keepDelimiter ? match[0].slice(1) : match[0],
          captures,
          ...(match.groups ? { groups: match.groups } : {}),
          replacement: keepDelimiter ? replacement.slice(1) : replacement,
        };
        // 带称呼的纯文本也先保留为不透明片段，以免后续脚本通过捕获读到玩家名。
        if (plain) literal.add(part);
        else {
          if (previousCard) previousCard.sharesSourceWithNext = true;
          previousCard = part;
        }
        next.push(part);
      }
      if (tracking) tracking.replace(match[0], previousCard ? written + match[0] : written);
      cursor = localIndex + match[0].length;
    }
    appendUntil(segment.text.length);
  });

  tracking?.finish();
  return next;
}

/**
 * Compile raw narrative into unmatched text and one structured segment per matched rule occurrence.
 * 规则通常只消费未命中的文本。同作品静态外框可包住完整的内层匹配，不重扫生成的 HTML。
 */
export function compileBeautifierSegments(
  text: string,
  scope: string,
  rules: BeautifierRule[],
  options: BeautifierCompileOptions = {},
): BeautifierSegment[] {
  return compileBeautifierLayout(text, scope, rules, options).segments;
}

/** 需要分节或换景时同时返回投影后的断点，不改动调用方的原始断点。 */
export function compileBeautifierLayout(
  text: string,
  scope: string,
  rules: BeautifierRule[],
  options: BeautifierCompileOptions,
  sourceLayout?: BeautifierLayout,
) {
  const layout = sourceLayout && { ...sourceLayout };
  const occurrences = new Map<string, number>();
  let segments: BeautifierSegment[] = options.userInput
    ? [{ kind: 'text', text }]
    : extractCardSegments(text, occurrences);
  const depth = options.depth ?? 0;
  const active = rules
    .filter(
      (rule) =>
        rule.enabled &&
        (rule.scope === 'global' || rule.scope === scope) &&
        (rule.minDepth === undefined || depth >= rule.minDepth) &&
        (rule.maxDepth === undefined || depth <= rule.maxDepth),
    )
    .sort(
      (left, right) =>
        Number(right.workshopStage === 'source') - Number(left.workshopStage === 'source') ||
        Number(left.workshopSlot === 'append') - Number(right.workshopSlot === 'append') ||
        left.order - right.order,
    );

  const slots = workshopSlotOutputs(active);
  const owners = new Map<string, string>();
  const literal = new Set<BeautifierMatchSegment>();
  for (const r of active) {
    const owner = staticWorkshopOwner(r, options.escapeCaptures);
    if (owner && !slots.has(r)) owners.set(r.id, owner);
  }
  for (const rule of active) {
    const outputs = slots.get(rule) ?? [rule];
    if (!outputs.length || (rule.workshopSlot === 'append' && occurrences.has(rule.id))) continue;
    try {
      segments = applyRule(
        segments,
        outputs,
        new RegExp(rule.pattern, rule.flags),
        occurrences,
        options,
        owners,
        literal,
        layout,
      );
    } catch {
      // Invalid rules are inert and do not block the remaining pipeline.
    }
  }

  if (!literal.size) return { segments, breaks: layout?.breaks };
  const visible: BeautifierSegment[] = [];
  for (const part of segments) {
    if (part.kind === 'text') appendText(visible, part.text);
    else if (literal.has(part)) {
      appendText(visible, part.replacement);
      const last = visible[visible.length - 1];
      if (part.replacement && last?.kind === 'text') last.containsWorkshopName = true;
    } else visible.push(part);
  }
  return { segments: visible, breaks: layout?.breaks };
}

/** Serialize compiled segments to the legacy HTML string consumed by existing callers. */
export function serializeBeautifierSegments(segments: readonly BeautifierSegment[]): string {
  return segments
    .map((segment) =>
      segment.kind === 'text' ? escapeHtmlBasic(segment.text) : segment.replacement,
    )
    .join('');
}

/**
 * 对文本应用指定 scope 的活跃规则。
 *
 * 处理流程:
 * 1. 筛选 scope 匹配（或 global）且 enabled 的规则
 * 2. 按 order 升序排序
 * 3. 依次编译正则，把每次匹配保留为独立结构化片段
 *    - 替换字符串按原生 JavaScript 语义展开（`$1..$99`、`$&`、`$$` 等）
 *    - 捕获内容不清洗；富文本片段由 UI 放入隔离 iframe
 * 4. 编译失败静默跳过
 *
 * 🔴 **返回值不是可直接 `v-html` 的安全 HTML。** 未命中正文会转义，但匹配片段的
 * `replacement`（含未转义的捕获内容）原样拼进来 —— 隔离边界在渲染面
 * （`BeautifiedNarrative` 的 per-match iframe），不在这个字符串里。
 * 渲染路径请用 `compileBeautifierSegments()`；本函数只服务测试与非 DOM 消费者。
 *
 * @param text  原始文本
 * @param scope 当前处理的作用域（maintext / options / summary / thinking）
 * @param rules 全量规则列表（含内置 + 用户）
 * @returns 处理后的文本
 */
export function processRules(
  text: string,
  scope: string,
  rules: BeautifierRule[],
  options: BeautifierCompileOptions = {},
): string {
  return serializeBeautifierSegments(compileBeautifierSegments(text, scope, rules, options));
}
