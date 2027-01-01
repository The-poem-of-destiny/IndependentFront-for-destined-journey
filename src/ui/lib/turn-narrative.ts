import { plainDialogue } from '@engine/story/beautifier';
import { backgroundTagEnd } from '@engine/story/story-backgrounds';
import type { BeautifierRule } from '@engine/types/types';
import { WORKSHOP_RULE_ID_PREFIX } from '@engine/workshop/workshop-types';
import { html } from 'parse5';
import { splitActionInfo } from './action-panel';

const labels = new Map([
  ['scene_info', '场景'],
  ['item_info', '物品'],
  ['task_info', '任务'],
  ['char_info', '人物'],
  ['skill_visual', '技能'],
]);
const hiddenHtml = new Set([
  'style',
  'script',
  'iframe',
  'object',
  'svg',
  'template',
  'head',
  'noscript',
]);
const hidden = new Set([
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
  hiddenHtml.has(name) ||
  hidden.has(name) ||
  /^[a-z][\w-]{0,63}_(?:thinking|after_format)$/i.test(name);
const voidElement = /^(?:area|base|br|col|embed|hr|img|input|link|meta|param|source|track|wbr)$/;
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

// 这里只读标签名的有限字面语法，不编译、执行或猜测任意正则。限定展开数量和嵌套层数，
// 遇到属性、回引或正文的表达式时只取已经完整读出的前缀。
function literalTagNames(pattern: string, from: number): string[] {
  const token = /[\w:-]+|\((?:\?:|\?<\w+>)?/y;
  let i = from;
  function sequence(depth: number): string[] {
    let names = [''];
    while (i < pattern.length) {
      token.lastIndex = i;
      const part = token.exec(pattern)?.[0];
      if (!part) break;
      i = token.lastIndex;
      if (part[0] !== '(') {
        names = names.map((name) => name + part);
        continue;
      }
      if (depth >= 8) break;
      const choices = sequence(depth + 1);
      while (pattern[i] === '|' && choices.length < 64) {
        i++;
        choices.push(...sequence(depth + 1));
      }
      if (pattern[i] !== ')') break;
      i++;
      if (pattern[i] === '?') {
        choices.push('');
        i++;
      }
      if (names.length * choices.length > 64) break;
      names = names.flatMap((name) => choices.map((suffix) => name + suffix));
    }
    return names;
  }
  return sequence(0).filter((name) => /^[a-z]/.test(name));
}

// parse5 的枚举覆盖 HTML 解析器会特殊处理的标签。其余原生元素和楼层协议同样不能
// 因为被自定义标签包住就自动变成数据字段。
const reservedTags = new Set<string>([
  ...Object.values(html.TAG_NAMES).map((tag) => tag.toLowerCase()),
  ...'abbr audio bdi bdo canvas cite data datalist del dfn ins kbd legend map mark meter output picture progress q samp slot time video'.split(
    ' ',
  ),
  'beat',
  'scene_image',
  'gametxt',
  'statusplaceholderimpl',
]);
class FloorMarkers extends Set<string> {
  readonly containers = new Set<string>();
}

/** 只收集当前楼层规则点名的标记。完整属性、回引及最终命中由分段编译器判断。 */
export function floorRuleMarkers(rules: readonly BeautifierRule[], depth = 0): Set<string> {
  const markers = new FloorMarkers();
  for (const rule of rules) {
    if (
      !rule.enabled ||
      (rule.scope !== 'maintext' && rule.scope !== 'global') ||
      (rule.minDepth != null && depth < rule.minDepth) ||
      (rule.maxDepth != null && depth > rule.maxDepth)
    )
      continue;
    const pattern = rule.pattern.toLowerCase();
    const workshop = rule.id.startsWith(WORKSHOP_RULE_ID_PREFIX);
    for (const match of pattern.matchAll(/<(\\?\/)?(?=[a-z(])/g)) {
      if (pattern.endsWith('(?', match.index)) continue;
      for (const name of literalTagNames(pattern, match.index + match[0].length)) {
        markers.add(match[1] ? '/' + name : name);
        if (workshop && !match[1] && !reservedTags.has(name)) markers.containers.add(name);
      }
    }
    for (const [, hook] of pattern.matchAll(
      /<!--\s*(?:\\s[*+?]?)?([a-z_][\w:.-]{0,127})(?:\\s[*+?]?)?\s*-->/g,
    ))
      markers.add('!' + hook);
  }
  return markers;
}

/** 先在整楼上去掉隐藏片段，再做分节和配图。否则跨段的思考块会在下节重新露出。 */
export function turnNarrativeMarkup(source: string, streaming = false): string {
  // 分节时尚未选择美化规则。除配对标签外，仅为定稿保留无属性的自闭合标记和具名钩子。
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
  // 有的模板只匹配外壳，由脚本读取内部结构。先记下未点名的子标签，只有外壳在
  // 同一段里完整闭合后才插回；未闭合的标签不能让后续正文、原生卡片也保留数据。
  const containers =
    !markup && !streaming && keepTags instanceof FloorMarkers ? keepTags.containers : undefined;
  const data: { at: number; token: string }[] = [];
  let container: { name: string; level: number; start: number } | undefined;
  const discardIncompleteData = () => {
    if (container) {
      data.length = container.start;
      container = undefined;
    }
  };
  const flush = (closed = false) => {
    discardIncompleteData();
    if (data.length) {
      const parts: string[] = [];
      let at = 0;
      for (const entry of data) {
        parts.push(buffer.slice(at, entry.at), entry.token);
        at = entry.at;
      }
      buffer = parts.join('') + buffer.slice(at);
      data.length = 0;
    }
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
      if (!streaming && !card && end !== -1 && (markup || keepTags)) {
        const comment = source.slice(token.index, end + 3);
        const hook = /^<!--\s*([a-z_][\w:.-]{0,127})\s*-->$/i.exec(comment);
        if (hook && (markup || keepTags?.has('!' + hook[1].toLowerCase()))) buffer += comment;
      }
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
    const attributes = source.slice(tags.lastIndex, end);
    cursor = tags.lastIndex = end + 1;
    if (hiddenTag(name)) {
      // 旧版文档拼接规则可引用实际出现的孤立 HTML 闭标签。成对块连同内容由下面的分支整体吞掉。
      if (
        close &&
        !streaming &&
        !card &&
        hiddenHtml.has(name) &&
        (markup || keepTags?.has('/' + name)) &&
        !attributes.trim()
      ) {
        buffer += source.slice(token.index, cursor);
      }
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
      discardIncompleteData();
      buffer += close ? '</action_info>' : '<action_info>';
    } else if (
      !card &&
      (keepTags?.has(name) ||
        (close && keepTags?.has('/' + name)) ||
        (markup &&
          !streaming &&
          !close &&
          !voidElement.test(name) &&
          /^\s*\/$/.test(attributes))) &&
      !attributes.includes('<')
    ) {
      buffer += source.slice(token.index, cursor);
      if (containers?.has(name) && source[end - 1] !== '/') {
        if (!container && !close) container = { name, level: 1, start: data.length };
        else if (container?.name === name) {
          container.level += close ? -1 : 1;
          if (!container.level) container = undefined;
        }
      }
    } else if (
      container &&
      !reservedTags.has(name) &&
      /^[a-z][\w-]{0,63}$/.test(name) &&
      !attributes.includes('<')
    ) {
      data.push({ at: buffer.length, token: source.slice(token.index, cursor) });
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
