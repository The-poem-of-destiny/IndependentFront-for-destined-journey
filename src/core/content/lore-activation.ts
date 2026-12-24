import type {
  AgentContext,
  ChatMessage,
  LoreActivation,
  LoreAnnualWindow,
  LoreReadContext,
} from '../types/types';
import { resolveLocationHierarchy, splitLocationSegments } from '../map/map-index';
import { getMapIndex } from '../map/map-runtime';
import { toEpochMinutes } from '../time/time-system';

export const DEFAULT_LORE_HISTORY_MESSAGES = 2;

const MAX_RECENT_USER_CUE_CHARS = 280;
const MAX_RECENT_ASSISTANT_CUE_CHARS = 240;
const MAX_RECALL_LINE_CHARS = 140;
const DEFAULT_MAX_RECALL_SUMMARY_CHARS = 600;

export function getLoreRecentMessages(ctx: Pick<AgentContext, 'history' | 'loreHistoryMessages'>) {
  const count = ctx.loreHistoryMessages ?? DEFAULT_LORE_HISTORY_MESSAGES;
  return count === 0
    ? []
    : ctx.history.filter((m) => m.role === 'user' || m.role === 'assistant').slice(-count);
}

function stripNoisyMarkup(text: string): string {
  return text
    .replace(/<(thinking|think|scene_image|style|script)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<\/?[a-zA-Z][^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function trimMiddle(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  const half = Math.max(1, Math.floor((maxChars - 2) / 2));
  return `${text.slice(0, half)}……${text.slice(-half)}`;
}

function trimEnd(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  return `${text.slice(0, Math.max(1, maxChars - 2))}……`;
}

/**
 * 为 `lore_select` 提炼近期对话线索：保留玩家动作条件，将长篇助手正文压缩为首尾场景/对话线索。
 * 保持消息数组长度不变，不改变 `loreRecentText` 的完整关键词激活语义。
 */
export function summarizeRecentMessagesForLoreSelect(
  messages: readonly Pick<ChatMessage, 'role' | 'content'>[],
): string[] {
  return messages.map((message) => {
    const cleaned = stripNoisyMarkup(message.content);
    if (message.role === 'user') return trimEnd(cleaned, MAX_RECENT_USER_CUE_CHARS);
    return trimMiddle(cleaned, MAX_RECENT_ASSISTANT_CUE_CHARS);
  });
}

/**
 * 为 `lore_select` 压缩记忆召回块：优先保留事件名、概括与来源定位（人物/地点/主题/时间），
 * 剥离冗长的起因/经过/结局/约定/影响及原文节选，避免把上万字正文重复送入资料选择器。
 */
export function summarizeRecallForLoreSelect(
  recall: string,
  maxChars = DEFAULT_MAX_RECALL_SUMMARY_CHARS,
): string {
  const normalized = recall.replace(/\r\n/g, '\n').trim();
  if (!normalized) return '';
  const lines = normalized.split('\n');
  const kept: string[] = [];
  let inRawExcerpt = false;
  let sawStructured = false;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    if (
      line.startsWith('以下是与本轮相关的过往记忆') ||
      line.startsWith('（详细记录依据摘要整理') ||
      line.startsWith('（原文缺失')
    ) {
      sawStructured = true;
      continue;
    }
    if (/^〔[^〕]+〕原文/.test(line)) {
      sawStructured = true;
      inRawExcerpt = true;
      continue;
    }
    if (line.startsWith('【事件档案】') || line.startsWith('【回合摘要】')) {
      sawStructured = true;
      inRawExcerpt = false;
      kept.push(trimEnd(line, MAX_RECALL_LINE_CHARS));
      continue;
    }
    if (
      /^〔[^〕]+〕来源定位：/.test(line) ||
      /^(?:人物|地点|主题|游戏时间)：/.test(line) ||
      line.startsWith('概括：')
    ) {
      sawStructured = true;
      inRawExcerpt = false;
      kept.push(trimEnd(line, MAX_RECALL_LINE_CHARS));
      continue;
    }
    if (/^(?:起因|经过|结局|约定|影响)：/.test(line)) {
      sawStructured = true;
      inRawExcerpt = false;
      continue;
    }
    if (inRawExcerpt) continue;
  }

  if (sawStructured) {
    const result: string[] = [];
    let used = 0;
    for (const item of kept) {
      const sep = result.length ? 1 : 0;
      if (used + sep + item.length > maxChars) {
        const remaining = maxChars - used - sep;
        if (remaining >= 16) result.push(trimEnd(item, remaining));
        break;
      }
      result.push(item);
      used += sep + item.length;
    }
    return result.join('\n');
  }

  return trimEnd(stripNoisyMarkup(normalized), maxChars);
}

export function locationPathMatches(
  path: readonly string[],
  locations: readonly string[] = [],
): boolean {
  return locations.some((name) => name !== '' && path.some((segment) => segment.includes(name)));
}

/** Same bounded input for Story v2, legacy rendering, EJS reads and Delta signatures. */
export function loreRecentText(
  ctx: Pick<AgentContext, 'history' | 'userInput' | 'loreHistoryMessages'>,
): string {
  return [ctx.userInput, ...getLoreRecentMessages(ctx).map((m) => m.content)].join('\n');
}
export function createLoreReadContext(ctx: AgentContext): LoreReadContext {
  const location = ctx.characters.find((c) => c.type === 'player')?.location ?? '';
  return {
    location: resolveLocationHierarchy(getMapIndex(), location).reverse().join('-'),
    recentText: loreRecentText(ctx),
    gameTime: ctx.gameTime,
  };
}

function inAnnualWindow(window: LoreAnnualWindow, time: LoreReadContext['gameTime']): boolean {
  if (!time) return false;
  const now = toEpochMinutes(time);
  // Anchor to the celebration year, not the expanded window's year.
  return [time.year - 1, time.year, time.year + 1].some((year) => {
    const start = toEpochMinutes({ ...time, year, ...window.start, hour: 0, minute: 0 });
    const crossesYear =
      window.end.month * 30 + window.end.day < window.start.month * 30 + window.start.day;
    const end = toEpochMinutes({
      ...time,
      year: year + Number(crossesYear),
      ...window.end,
      hour: 0,
      minute: 0,
    });
    return now >= start - window.beforeDays * 1440 && now < end + (window.afterDays + 1) * 1440;
  });
}

/** Only explicit v2 contexts opt in; legacy relevance and read semantics stay unchanged. */
export function passesLoreReadWhen(
  activation: LoreActivation | undefined,
  ctx?: LoreReadContext,
): boolean {
  if (!ctx || !activation?.readWhen) return true;
  const path = splitLocationSegments(ctx.location);
  return activation.readWhen.any.some(
    (branch) =>
      (branch.locations === undefined || locationPathMatches(path, branch.locations)) &&
      (branch.keywords === undefined ||
        branch.keywords.some((word) => word !== '' && ctx.recentText.includes(word))) &&
      (branch.annualWindow === undefined || inAnnualWindow(branch.annualWindow, ctx.gameTime)),
  );
}
