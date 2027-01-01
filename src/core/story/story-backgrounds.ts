import { panelBlockRanges } from './story-beats';

/** 只随可见正文流转。at 与分节一样按去标记后正文的 UTF-16 偏移计。 */
export interface StoryBackground {
  at: number;
  tag?: string;
  location?: string;
  type?: string;
  tags: string[];
}

// 单行协议。流式半截和坏标记止于本行或下一个标签，不借下一段的 > 闭合。
const marker = /<\/?bg(?=[\s/>]|$)/gi;

/** 地图路径可以用 > 分隔，只有引号外的 > 才结束标记。 */
export function backgroundTagEnd(text: string, from: number) {
  let quote = '';
  for (let i = from; i < text.length; i++) {
    const ch = text[i];
    if (ch === '<' || ch === '\r' || ch === '\n') return i;
    if (quote) {
      if (ch === quote) quote = '';
    } else if (ch === '"' || ch === "'" || ch === '“') quote = ch === '“' ? '”' : ch;
    else if (ch === '>') return i + 1;
  }
  return text.length;
}

function attributes(token: string) {
  if (!/^<bg\s/i.test(token) || !token.endsWith('/>') || token.length > 512) return;
  const values = new Map<string, string>();
  const attr = /\s+([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|“([^”]*)”)/g;
  for (const match of token.matchAll(attr)) {
    const value = (match[2] ?? match[3] ?? match[4]).trim();
    if (value) values.set(match[1].toLowerCase(), value);
  }
  const tag = values.get('tag');
  const location = values.get('location');
  const type = values.get('type');
  const tags = (values.get('tags') ?? '')
    .split(/[,，、|]/)
    .map((v) => v.trim())
    .filter(Boolean);
  if (tag || location || type || tags.length) return { tag, location, type, tags };
}

function clean(text: string, backgrounds?: StoryBackground[]) {
  const ranges = backgrounds && /<bg\s/i.test(text) ? panelBlockRanges(text) : [];
  let cursor = 0;
  let content = '';
  for (const match of text.matchAll(marker)) {
    const before = text.slice(cursor, match.index);
    const end = backgroundTagEnd(text, match.index + match[0].length);
    cursor = end;
    const indent = /(?:^|\n)([^\S\r\n]*)$/.exec(before)?.[1];
    const lineStart =
      indent !== undefined && (before.length > indent.length || !content || content.endsWith('\n'));
    if (lineStart) {
      const after = /^[^\S\r\n]*\r?\n/.exec(text.slice(cursor));
      if (after) cursor += after[0].length;
      content += before.slice(0, before.length - indent.length);
    } else {
      content += before;
    }
    if (!backgrounds || !lineStart || ranges.some(([a, b]) => a < match.index && match.index < b))
      continue;
    const hint = attributes(text.slice(match.index, end));
    if (hint) backgrounds.push({ at: content.length, ...hint });
  }
  return content + text.slice(cursor);
}

/** 生成历史、检索和复制都不把背景描述当剧情。原始回复仍可编辑和回放。 */
export function stripStoryBackgrounds(text: string) {
  return clean(text);
}

/** 分节已决定哪些内容一起揭晓。移除提示行后校正偏移，绝不凭背景多造一节。 */
export function extractStoryBackgrounds(text: string, starts: number[]) {
  const backgrounds: StoryBackground[] = [];
  if (!/<\/?bg(?=[\s/>]|$)/i.test(text)) return { content: text, breaks: starts, backgrounds };
  let content = '';
  const breaks: number[] = [];
  for (const [i, start] of [0, ...starts].entries()) {
    const hints: StoryBackground[] = [];
    // extractStoryBeats 在相邻两节之间严格插入两个换行。
    const end = starts[i] === undefined ? undefined : starts[i] - 2;
    const body = clean(text.slice(start, end), hints).trimEnd();
    if (!body) continue;
    if (content) {
      content += '\n\n';
      breaks.push(content.length);
    }
    for (const hint of hints) {
      // 空白之后才是下一屏。连续标记只取最后一份，尾部空标记等待正文到来。
      while (hint.at < body.length && /\s/.test(body[hint.at])) hint.at++;
      if (hint.at >= body.length) continue;
      hint.at += content.length;
      if (backgrounds[backgrounds.length - 1]?.at === hint.at) backgrounds.pop();
      backgrounds.push(hint);
    }
    content += body;
  }
  return { content, breaks, backgrounds };
}
