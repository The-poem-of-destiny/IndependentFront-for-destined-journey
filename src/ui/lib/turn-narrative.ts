import { scanSceneImages } from '@engine/story/marker-protocol';
import { splitActionInfo } from './action-panel';

const labels = new Map([
  ['scene_info', '场景'],
  ['item_info', '物品'],
  ['task_info', '任务'],
  ['char_info', '人物'],
  ['skill_visual', '技能'],
]);
const hidden = new Set([
  'style',
  'script',
  'iframe',
  'object',
  'svg',
  'template',
  'head',
  'noscript',
  'updatevariable',
  'jsonpatch',
  'think',
  'thinking',
  'analysis',
  'reasoning',
  'analyze',
  'direct_updates',
]);
const hiddenTag = (name: string) =>
  hidden.has(name) || /^[a-z][\w-]{0,63}_(?:thinking|after_format)$/i.test(name);
const block =
  /^(?:p|br|hr|div|li|dt|dd|h[1-6]|section|header|footer|article|aside|tr|table|blockquote|figcaption|summary|details)$/;
const entities = new Map([
  ['amp', '&'],
  ['nbsp', ' '],
  ['lt', '<'],
  ['gt', '>'],
  ['quot', '"'],
  ['apos', "'"],
]);

export type TurnSegment =
  | { kind: 'story' | 'action'; text: string }
  | { kind: 'card'; title: string; text: string; character: boolean };

// 仅处理面板里的可见字面量，解码后不再识别为标签，更不交给浏览器解析。
function readable(text: string): string {
  return text
    .replace(/&(amp|nbsp|lt|gt|quot|apos|#\d{1,7}|#x[\da-f]{1,6});/gi, (token, code: string) => {
      const name = code.toLowerCase();
      if (!name.startsWith('#')) return entities.get(name) ?? token;
      const point = name.startsWith('#x') ? parseInt(name.slice(2), 16) : Number(name.slice(1));
      return point >= 32 && point <= 0x10ffff && !(point >= 0xd800 && point <= 0xdfff)
        ? String.fromCodePoint(point)
        : token;
    })
    .split('\n')
    .map((line) => line.trimEnd())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** 跳过引号内的 >，流式中未收齐的属性整体留到下一帧。 */
function tagEnd(text: string, from: number): number {
  let quote = '';
  for (let i = from; i < text.length; i++) {
    const c = text[i];
    if (quote) {
      if (c === quote) quote = '';
    } else if (c === '"' || c === "'") quote = c;
    else if (c === '>') return i;
  }
  return -1;
}

/** 先在整楼上去掉隐藏片段，再做分节和配图。否则跨段的思考块会在下节重新露出。 */
export function turnNarrativeMarkup(source: string, streaming = false): string {
  return project(source, streaming, true)[0]?.text ?? '';
}

/** 只读投影。无 DOM、外链或样式解释器，消息原文和历史输入不受影响。 */
export function splitTurnNarrative(source: string, streaming = false): TurnSegment[] {
  return project(source, streaming, false);
}

function project(
  source: string,
  streaming: boolean,
  markup: boolean,
  fixed?: [number, number][],
): TurnSegment[] {
  const result: TurnSegment[] = [];
  let open: { name: string; start: number } | undefined;
  let card = '';
  let buffer = '';
  const flush = () => {
    if (card) {
      const text = readable(buffer);
      if (text) {
        const character = card === 'char_info';
        const name = character && /^(?:姓名|名字|名称)\s*[:：]\s*([^\r\n]+)/m.exec(text)?.[1];
        const title = labels.get(card) + (name ? ' · ' + name : '');
        result.push({ kind: 'card', title, text, character });
      }
    } else {
      for (const part of splitActionInfo(buffer, { partial: streaming })) {
        const text = readable(part.kind === 'panel' ? part.raw : part.text);
        if (text) result.push({ kind: part.kind === 'panel' ? 'action' : 'story', text });
      }
    }
    buffer = '';
  };
  const tags = /<!--|<(\/?)(?:\s*(?=action_info\b))?([a-z][\w:-]*)\b/gi;
  let cursor = 0;
  let token;
  while ((token = tags.exec(source))) {
    buffer += source.slice(cursor, token.index);
    if (token[0] === '<!--') {
      const end = source.indexOf('-->', tags.lastIndex);
      cursor = tags.lastIndex = end === -1 ? source.length : end + 3;
      continue;
    }
    const name = token[2].toLowerCase();
    const close = !!token[1];
    const end = tagEnd(source, tags.lastIndex);
    if (end < 0) {
      cursor = streaming || hiddenTag(name) ? source.length : token.index;
      break;
    }
    cursor = tags.lastIndex = end + 1;
    const start = buffer.length;
    if (hiddenTag(name)) {
      if (!close && source[end - 1] !== '/') {
        // 名称只可能来自上面的固定白名单。未闭合时不展示内部内容。
        const stop = new RegExp('</\\s*' + name + '\\s*>', 'ig');
        stop.lastIndex = cursor;
        cursor = tags.lastIndex = stop.exec(source) ? stop.lastIndex : source.length;
      }
    } else if (markup && (name === 'beat' || name === 'scene_image')) {
      // 只由专用解析器读取登场人物和配图属性，不交给 DOM。
      buffer += source.slice(token.index, cursor);
    } else if (markup && labels.has(name)) {
      if (source[end - 1] !== '/') buffer += close ? '</' + name + '>' : '<' + name + '>';
    } else if (labels.has(name)) {
      if (!close || card === name) {
        flush();
        card = close || source[end - 1] === '/' ? '' : name;
      }
    } else if (name === 'action_info') {
      buffer += close ? '</action_info>' : '<action_info>';
    } else if (block.test(name)) {
      if (!buffer.endsWith('\n')) buffer += '\n';
    } else if (close && (name === 'th' || name === 'td' || name === 'span')) {
      buffer += ' ';
    }
    // 润色在投影后的字符串中定位。保留原面板和分节，不把它们当作故事正文改写。
    if (fixed && buffer.length > start) {
      if (name === 'beat') fixed.push([start, buffer.length]);
      else if (labels.has(name) || name === 'action_info') {
        if (!close && !open) open = { name, start };
        else if (close && open?.name === name) {
          fixed.push([open.start, buffer.length]);
          open = undefined;
        }
      }
    }
  }
  buffer += source.slice(cursor);
  if (open) fixed?.push([open.start, buffer.length]);
  if (streaming) buffer = buffer.replace(/<(?:!-{0,2}|\/?)$/, '');
  if (markup) return [{ kind: 'story', text: buffer }];
  flush();
  return result;
}

export function turnNarrativeText(text: string): string {
  return splitTurnNarrative(text)
    .map((part) => part.text)
    .join('\n');
}

/** 与正文显示共用隐藏块、插画及卡片解析规则。重组只替换文字，原来的换行和锚点留在原位。 */
export function rewriteParts(source: string) {
  const fixed: [number, number][] = [];
  const markup = project(source, false, true, fixed)[0]?.text ?? '';
  for (const marker of scanSceneImages(markup))
    fixed.push([marker.position, marker.position + marker.rawContent.length]);
  fixed.sort(([a], [b]) => a - b);
  const slots: { start: number; end: number; text: string }[] = [];
  let cursor = 0;
  for (const [start, end] of [...fixed, [markup.length, markup.length]]) {
    const prose = markup.slice(cursor, start);
    const text = readable(prose);
    if (text)
      slots.push({
        start: start - prose.trimStart().length,
        end: cursor + prose.trimEnd().length,
        text,
      });
    cursor = Math.max(cursor, end);
  }
  return { markup, slots };
}
