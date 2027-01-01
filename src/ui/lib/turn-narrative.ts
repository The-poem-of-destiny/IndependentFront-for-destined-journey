import { plainDialogue } from '@engine/story/beautifier';
import { backgroundTagEnd } from '@engine/story/story-backgrounds';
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
  'character_updates',
  'event_trigger',
  'think',
  'charthink',
  'charsheet',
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
  // 分节时尚未选择美化规则。只保留有闭合标记的候选标签，避免把图片等单标签带进正文。
  const paired = new Set<string>();
  for (const match of source.matchAll(/<\/([a-z][\w:-]*)\s*>/gi))
    paired.add(match[1].toLowerCase());
  return project(source, streaming, true, paired)[0]?.text ?? '';
}

/** 只读投影。无 DOM、外链或样式解释器，消息原文和历史输入不受影响。 */
export function splitTurnNarrative(
  source: string,
  streaming = false,
  ruleTags?: ReadonlySet<string>,
): TurnSegment[] {
  return project(source, streaming, false, ruleTags);
}

function project(
  source: string,
  streaming: boolean,
  markup: boolean,
  keepTags?: ReadonlySet<string>,
): TurnSegment[] {
  const result: TurnSegment[] = [];
  let card = '';
  let buffer = '';
  const flush = (closed = false) => {
    if (card) {
      const text = readable(buffer);
      if (text) {
        const character = closed && card === 'char_info';
        const name = character && /^(?:姓名|名字|名称)\s*[:：]\s*([^\r\n]+)/m.exec(text)?.[1];
        const title = labels.get(card) + (name ? ' · ' + name : '');
        result.push({ kind: 'card', title, text, character });
      }
    } else {
      for (const part of splitActionInfo(buffer, { partial: streaming })) {
        // 规则匹配前保留实体原文。未命中片段在去标签后只解码一次。
        const text =
          part.kind === 'panel' ? readable(part.raw) : keepTags ? part.text : readable(part.text);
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
    if (name === 'bg') {
      // 只在分节前转交单行提示。复制、普通显示和自定义正则都拿不到这些属性。
      cursor = tags.lastIndex = backgroundTagEnd(source, tags.lastIndex);
      if (markup) buffer += source.slice(token.index, cursor);
      continue;
    }
    const end = tagEnd(source, tags.lastIndex);
    if (end < 0) {
      cursor = streaming || hiddenTag(name) ? source.length : token.index;
      break;
    }
    cursor = tags.lastIndex = end + 1;
    if (hiddenTag(name)) {
      if (!close && source[end - 1] !== '/' && name !== 'event_trigger') {
        // 名称只可能来自上面的固定白名单。未闭合时不展示内部内容。
        const stop = new RegExp('</\\s*' + name + '\\s*>', 'ig');
        stop.lastIndex = cursor;
        cursor = tags.lastIndex = stop.exec(source) ? stop.lastIndex : source.length;
      }
    } else if (markup && (name === 'beat' || name === 'scene_image')) {
      // 只由专用解析器读取分节和配图属性，不交给 DOM。
      buffer += source.slice(token.index, cursor);
    } else if (markup && labels.has(name)) {
      if (source[end - 1] !== '/') buffer += close ? '</' + name + '>' : '<' + name + '>';
    } else if (labels.has(name)) {
      if (!close || card === name) {
        flush(close);
        card = close || source[end - 1] === '/' ? '' : name;
      }
    } else if (name === 'action_info') {
      buffer += close ? '</action_info>' : '<action_info>';
    } else if (!card && keepTags?.has(name) && !source.slice(token.index + 1, end).includes('<')) {
      buffer += source.slice(token.index, cursor);
    } else if (block.test(name)) {
      if (!buffer.endsWith('\n')) buffer += '\n';
    } else if (close && (name === 'th' || name === 'td' || name === 'span')) {
      buffer += ' ';
    }
  }
  buffer += source.slice(cursor);
  if (streaming) buffer = buffer.replace(/<(?:!-{0,2}|\/?)$/, '');
  if (markup) return [{ kind: 'story', text: buffer }];
  // 流式阶段不把半份 YAML 当作可交互的角色卡。
  if (!(streaming && card === 'char_info')) flush();
  return result;
}

export function turnNarrativeText(text: string): string {
  return splitTurnNarrative(text)
    .map((part) => (part.kind === 'story' ? plainDialogue(part.text) : part.text))
    .join('\n');
}
