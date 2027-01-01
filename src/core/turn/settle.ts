import { applyPatches } from './patch';
import { stripStoryBackgrounds } from '../story/story-backgrounds';
import { extractStoryBeats } from '../story/story-beats';

type Stat = Record<string, unknown>;
type FloorMetadataTag = 'character_updates' | 'event_trigger';

// 编年史 JSON 与补丁一样可以包含标签字样。遇到缺损的可选区块时，
// 在下一个协议边界恢复，不能吞掉随后独立的变量更新。
function chronicleBoundary(raw: string, start: number) {
  // 字符串必须在合法的 JSON 分隔符前结束。否则缺失的引号会借用下一段
  // 补丁中 "op" 的首引号，连同两段间明确的闭合标签一起跳过。
  const tokens =
    /"(?:\\[^\r\n]|[^"\\\r\n])*"(?=\s*(?:[:,}\]]|<\/character_updates\s*>))|<\/character_updates\s*>|<\/?(?:character_updates|event_trigger|updatevariable|jsonpatch|gametxt|recorder_after_format|options|action_options|summary)\b/gi;
  tokens.lastIndex = start;
  let token;
  while ((token = tokens.exec(raw))) {
    if (token[0][0] === '"') continue;
    return /^<\/character_updates/i.test(token[0]) ? tokens.lastIndex : token.index;
  }
  return raw.length;
}

// MVU 先识别一整块是否是操作数组，再对已识别命令逐条应用字段规则。
function isPatchEntry(value: unknown) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const row = value as Stat;
  return (
    typeof row.op === 'string' &&
    (typeof row.path === 'string' || (row.op === 'move' && typeof row.to === 'string'))
  );
}

// 补丁内的闭合标签、注释和旧命令都可能只是字符串，不参与外层扫描。
function patchBoundary(raw: string, start: number) {
  const tokens = /"(?:\\[\s\S]|[^"\\])*"|<\/JSONPatch\s*>/gi;
  tokens.lastIndex = start;
  let token;
  while ((token = tokens.exec(raw))) {
    if (token[0][0] !== '"') return { index: token.index, end: tokens.lastIndex };
  }
}

function readBlock(raw: string, start: number, index: number) {
  const boundary = patchBoundary(raw, start);
  if (!boundary) throw new Error('第 ' + index + ' 个 JSONPatch 块未闭合');
  let operations: unknown;
  try {
    // 原卡允许更新块内部再包一层 Markdown 围栏。字符串内的反引号仍是普通数据。
    const content = raw
      .slice(start, boundary.index)
      .trim()
      .replace(/^```(?:json5?|ya?ml)?\s*/i, '')
      .replace(/```$/, '');
    operations = JSON.parse(content);
  } catch {
    throw new Error('第 ' + index + ' 个 JSONPatch 块的 JSON 无效');
  }
  if (!Array.isArray(operations)) throw new Error('第 ' + index + ' 个 JSONPatch 块必须是数组');
  return { operations, end: boundary.end };
}

// 模型的预填充可能已提供思考起始标签。只有正文前、紧邻正文或时间地点的
// 结束标签才是补全边界。保护示例和 JSON 字符串，不能用里面的标签截掉真实回复。
export function stripUnopenedThinking(raw: string): string {
  if (!/<\/(?:[a-z][\w-]{0,63}_thinking|thinking|think)>/i.test(raw)) return raw;
  const tokens =
    /<!--|`+|<(jsonpatch|example|code|pre|reasoning|analysis|analyze|[a-z][\w-]{0,63}_thinking|think|thinking|[a-z][\w-]{0,63}_body|tp|gametxt)\b[^>]*>|<\/(?:[a-z][\w-]{0,63}_thinking|thinking|think)>\s*(?=<(?:[a-z][\w-]{0,63}_body|tp)(?:\s[^>]*)?>|<gametxt\s*>)/gi;
  let token;
  while ((token = tokens.exec(raw))) {
    const tag = token[0];
    const name = token[1]?.toLowerCase();
    if (tag.startsWith('</')) return raw.slice(tokens.lastIndex);
    if (!name) {
      const close = tag === '<!--' ? '-->' : tag;
      const end = raw.indexOf(close, tokens.lastIndex);
      if (end < 0) return raw;
      tokens.lastIndex = end + close.length;
    } else if (name === 'jsonpatch') {
      const boundary = patchBoundary(raw, tokens.lastIndex);
      if (!boundary) return raw;
      tokens.lastIndex = boundary.end;
    } else if (/^(example|code|pre|reasoning|analysis|analyze)$/.test(name)) {
      const close = new RegExp('</' + name + '\\s*>', 'gi');
      close.lastIndex = tokens.lastIndex;
      if (!close.test(raw)) return raw;
      tokens.lastIndex = close.lastIndex;
    } else return raw;
  }
  return raw;
}

// 自检的标签提纲和真实嵌套可能有相同的流式前缀。仅在完整外框中，
// 唯一的同名结束标签紧接实际正文时，才允许按外层边界消解歧义。
function hasOuterBody(raw: string, start: number, hidden: string) {
  if (!hidden.endsWith('_thinking')) return false;
  const prefix = hidden.slice(0, -'_thinking'.length);
  if (
    !new RegExp('^\\s*<' + prefix + '_output\\s*>', 'i').test(raw) ||
    !new RegExp('</' + prefix + '_output\\s*>\\s*$', 'i').test(raw)
  )
    return false;
  const end = new RegExp('</' + hidden + '\\s*>\\s*(<' + prefix + '_body\\s*>)?', 'gi');
  end.lastIndex = start;
  const boundary = end.exec(raw);
  if (!boundary?.[1] || end.test(raw)) return false;
  const bodyEnd = new RegExp('</' + prefix + '_body\\s*>', 'gi');
  bodyEnd.lastIndex = start;
  const close = bodyEnd.exec(raw);
  const tail = raw.slice(boundary.index);
  const outputs = tail.match(new RegExp('</' + prefix + '_output\\s*>', 'gi'))?.length;
  if (close) return close.index > boundary.index && outputs === 1;
  // 有的回复把正文容器的结束标签写成外框结束标签。此时还须确认
  // gametxt 已收尾，且后置区独立闭合后才到达最外层结束标签。
  return (
    outputs === 2 &&
    new RegExp(
      '</gametxt\\s*>\\s*</' + prefix + '_output\\s*>\\s*<' + prefix + '_after_format\\s*>',
      'i',
    ).test(tail) &&
    new RegExp('</' + prefix + '_after_format\\s*>\\s*</' + prefix + '_output\\s*>\\s*$', 'i').test(
      tail,
    )
  );
}

function isThinkingOutline(raw: string, index: number) {
  const outline = /^<([a-z][\w-]{0,63})_thinking>[^<>\r\n]*<\1_body\s*>/i.exec(raw.slice(index));
  if (!outline) return false;
  const prefix = outline[1];
  // 嵌入的完整回复也以 output、thinking 开头。只有同一行还在列举后续区块，
  // 才能把这一对起始标签解释为格式提纲。
  if (new RegExp('<' + prefix + '_output\\s*>\\s*$', 'i').test(raw.slice(0, index))) {
    const next = new RegExp('^[^<>\\r\\n]*<(?:tp|gametxt|' + prefix + '_after_format)\\s*>', 'i');
    if (!next.test(raw.slice(index + outline[0].length))) return false;
  }
  return true;
}

// 自检会用行内代码、围栏和注释引用协议标签。只在本区内配对，不移动正文游标。
function thinkingExampleEnd(
  raw: string,
  start: number,
  tag: string,
  hidden: string,
  partial: boolean,
) {
  const close = tag === '<!--' ? '-->' : tag;
  const end = raw.indexOf(close, start);
  // 流式时不能确定示例已结束。完整旧档允许在笔记里单独提及反引号或注释符。
  if (end < 0) return partial ? undefined : { next: start };
  const sample = raw.slice(start, end);
  const boundary = new RegExp('</' + hidden + '\\b[^>]*>', 'i').exec(sample);
  const opening = new RegExp('<' + hidden + '\\b[^>]*>', 'i').exec(sample);
  if (opening && !boundary) {
    // 两个孤立反引号可能分别位于外层和内层笔记。不能跳过中间的真实开标签。
    const ends = new RegExp('</' + hidden + '\\s*>', 'gi');
    ends.lastIndex = end + close.length;
    if (
      !ends.test(raw) ||
      ends.test(raw) ||
      (sample.trim() !== opening[0] && !hasOuterBody(raw, start, hidden))
    )
      return { next: start, literal: end };
  }
  if (boundary) {
    if (tag === '`' && hasOuterBody(raw, start, hidden)) return { next: start };
    const tail = sample.slice(boundary.index + boundary[0].length);
    // 普通回复没有外框，正文内一对完整的行内代码也不能拆开挪给思考区。
    if (
      tag === '`' &&
      /^\s*<gametxt\s*>[^<]*$/i.test(tail) &&
      /^[^`<]*`[^<]*<\/gametxt\s*>/i.test(raw.slice(end + 1)) &&
      !new RegExp('</' + hidden + '\\s*>', 'i').test(raw.slice(end + 1))
    )
      return { next: start };
    // 另一端落在变量分析的笔记中，两处孤立的反引号不构成同一个示例。
    if (
      tag === '`' &&
      /<Analysis\b[^>]*>[^<]*$/i.test(tail) &&
      /^[^<]*<\/Analysis\s*>/i.test(raw.slice(end + 1))
    )
      return { next: start };
    // 两个独立自检之间可能有真实更新，不能把它们静默跳过。
    if (new RegExp('<' + hidden + '\\b', 'i').test(tail)) {
      if (partial) return;
      throw new Error('代码示例跨越独立的思考区域');
    }
  }
  return { next: end + close.length };
}

function parse(
  source: string,
  mode: 'story' | 'preview' | 'discussion' | 'display' = 'story',
  requireBody = false,
  capture?: { tag: FloorMetadataTag; blocks: string[] },
) {
  const partial = mode === 'preview' || mode === 'discussion';
  const raw = stripUnopenedThinking(source);
  const operations: unknown[] = [];
  const warnings: string[] = [];
  const tokens =
    /<!--|`+|<\/?(?:[a-z][\w-]{0,63}_thinking|think|thinking|reasoning|analysis|analyze|example|code|pre|updatevariable|jsonpatch|direct_updates|character_updates|event_trigger|gametxt)\b[^>]*>|_\.(?:set|add|insert|delete|remove|move)\s*\(/gi;
  const ignored: string[] = [];
  let cursor = 0;
  let text = '';
  let block = 0;
  let updateStart = -1;
  let literal = -1;
  let inStory = false;
  let token;
  while ((token = tokens.exec(raw))) {
    if (token.index === literal) continue;
    const tag = token[0].toLowerCase();
    const name = tag.match(/^<\/?([\w-]+)/)?.[1];
    const closing = tag.startsWith('</');
    const hidden = ignored[ignored.length - 1];
    if (
      name &&
      /^([a-z][\w-]{0,63}_thinking|think|thinking|reasoning|analysis|analyze|example|code|pre)$/.test(
        name,
      )
    ) {
      if (!closing) {
        // 自检会在同一行列举思考与正文标签，独立闭合的示例仍按嵌套处理。
        if (
          name === hidden &&
          isThinkingOutline(raw, token.index) &&
          hasOuterBody(raw, tokens.lastIndex, name)
        )
          continue;
        if (!ignored.length && updateStart < 0) text += raw.slice(cursor, token.index);
        ignored.push(name);
      } else if (ignored[ignored.length - 1] === name) {
        ignored.pop();
        if (!ignored.length && updateStart < 0) cursor = tokens.lastIndex;
      }
      continue;
    }
    if (hidden) {
      if (
        updateStart < 0 &&
        (tag === '<!--' || tag.startsWith('`')) &&
        /^(?:[a-z][\w-]{0,63}_thinking|think|thinking|reasoning)$/.test(hidden)
      ) {
        const end = thinkingExampleEnd(raw, tokens.lastIndex, tag, hidden, partial);
        if (end === undefined) break;
        tokens.lastIndex = end.next;
        literal = end.literal ?? -1;
      }
      continue;
    }
    if (tag === '<!--' || tag.startsWith('`')) {
      const close = tag === '<!--' ? '-->' : tag;
      const end = raw.indexOf(close, tokens.lastIndex);
      if (partial && end < 0) {
        text += raw.slice(cursor, token.index);
        cursor = raw.length;
        break;
      }
      if (end < 0) throw new Error('注释或代码示例未闭合');
      tokens.lastIndex = end + close.length;
      // 仅显示投影可保留无正文的命名钩子。思考、示例和补丁内部由各自分支跳过。
      if (
        mode === 'display' &&
        tag === '<!--' &&
        /^\s*[a-z_][\w:.-]{0,127}\s*$/i.test(raw.slice(token.index + 4, end))
      )
        continue;
      if (
        updateStart < 0 &&
        (tag === '<!--' ||
          /<\/?(?:gametxt|jsonpatch|updatevariable|options|action_options|summary|tp|character_updates|event_trigger)\b/i.test(
            raw.slice(token.index, end),
          ))
      ) {
        text += raw.slice(cursor, token.index);
        cursor = tokens.lastIndex;
      }
      continue;
    }
    if (name === 'gametxt') {
      inStory = !closing;
      continue;
    }
    if (name === 'character_updates' || name === 'event_trigger') {
      // 尾部 JSON 尚未收齐时，字符串内的标签可能看起来像下一段。预览到此结束。
      if (partial && !inStory) {
        text += raw.slice(cursor, token.index);
        cursor = raw.length;
        break;
      }
      if (name === 'character_updates' && !closing && !tag.endsWith('/>'))
        tokens.lastIndex = chronicleBoundary(raw, tokens.lastIndex);
      if (updateStart < 0) {
        text += raw.slice(cursor, token.index);
        cursor = tokens.lastIndex;
        if (!inStory && !closing && capture?.tag === name)
          capture.blocks.push(raw.slice(token.index, cursor));
      }
      continue;
    }
    if (partial) {
      text += raw.slice(cursor, token.index);
      cursor = raw.length;
      break;
    }
    if (name === 'updatevariable') {
      if (closing) {
        if (updateStart < 0) throw new Error('多余的 UpdateVariable 闭合标签');
        if (block === updateStart) throw new Error('UpdateVariable 缺少 JSONPatch 块');
        updateStart = -1;
        cursor = tokens.lastIndex;
      } else {
        if (updateStart >= 0) throw new Error('UpdateVariable 不允许嵌套');
        text += raw.slice(cursor, token.index);
        updateStart = block;
      }
    } else if (name === 'jsonpatch') {
      if (closing || updateStart < 0) throw new Error('JSONPatch 不在有效更新区域');
      const result = readBlock(raw, tokens.lastIndex, ++block);
      if (result.operations.every(isPatchEntry)) {
        for (const operation of result.operations) operations.push(operation);
      } else {
        warnings.push('第 ' + block + ' 个 JSONPatch 块的操作结构无效，已跳过该块');
      }
      tokens.lastIndex = result.end;
    } else {
      throw new Error('检测到混用的更新协议');
    }
  }
  // 旧楼层可能没有完整的更新块，仍可以查看其独立编年史。
  if (capture) return { operations, choices: [], history: '', text: '', warnings };
  if (partial) {
    if (!ignored.length) text += raw.slice(cursor);
    if (mode === 'discussion')
      return { operations, choices: [], history: '', text: text.trim(), warnings: [] };
    const start = /<gametxt\s*>/i.exec(text);
    const wrapper = requireBody && !start ? /<[a-z][\w-]{0,63}_body\b[^>]*>/i.exec(text) : null;
    // 叙事正文允许面板与排版标签。只截断协议边界，尚未闭合的单个标签留到下一帧。
    const body = start
      ? text.slice(start.index + start[0].length)
      : wrapper
        ? text
            .slice(wrapper.index + wrapper[0].length)
            .replace(/^\s*<tp\b[^>]*>[\s\S]*?(?:<\/tp\s*>|$)/i, '')
        : requireBody || /<(?:[a-z][\w-]{0,63}_output|[a-z][\w-]{0,63}_body)\b/i.test(text)
          ? ''
          : text;
    const end = start
      ? /<\/gametxt\s*>|<\/?[a-z][\w-]{0,63}_(?:body|after_format|output)\b/i
      : /<\/gametxt\s*>|<\/?[a-z][\w-]{0,63}_(?:body|after_format|output)\b|<(?:summary|options|action_options|StatusPlaceHolderImpl)\b/i;
    const preview = body
      .split(end, 1)[0]
      .replace(/<[^<>]*$/, '')
      .trimStart();
    return { operations, choices: [], history: '', text: preview, warnings: [] };
  }
  if (updateStart >= 0) throw new Error('UpdateVariable 未闭合');
  if (ignored.length) throw new Error(ignored[0] + ' 区域未闭合');
  if (!block) throw new Error('缺少 UpdateVariable 更新块');
  text += raw.slice(cursor);
  // 有些渠道同时返回普通文本和工具正文。只显示第一份却提交两份操作会重复扣费或发放奖励。
  // 在忽略示例、思考和补丁字符串之后再检查，不能在原文上按标签直接截取。
  if (
    (text.match(/<gametxt\s*>/gi)?.length ?? 0) > 1 ||
    (text.match(/<[a-z][\w-]{0,63}_output\s*>/gi)?.length ?? 0) > 1
  )
    throw new Error('收到多份正文，无法确认对应的状态更新，请检查草稿');
  const story = text.match(/<gametxt\s*>([\s\S]*?)<\/gametxt\s*>/i);
  if (!story && /<\/?(?:gametxt|[a-z][\w-]{0,63}_body|[a-z][\w-]{0,63}_output)\b/i.test(text))
    throw new Error('缺少完整的 gametxt 正文');
  const optionBlock = text.match(/<(options|action_options)\b[^>]*>([\s\S]*?)<\/\1\s*>/i);
  const choices =
    optionBlock?.[2]
      .split(/\r?\n/)
      .map((s) => s.trim().replace(/^(?:[-*]|[A-H1-9][.、)])\s*/i, ''))
      .filter(Boolean) ?? [];
  let plain = optionBlock ? text.replace(optionBlock[0], '') : text;
  // 选项是可选展示模块。坏标签不应使有效的故事和变量更新失败，也不注入后续历史。
  if (/<\/?(?:options|action_options)\b/i.test(plain) || (optionBlock && !choices.length)) {
    warnings.push('行动选项格式不完整，已忽略该模块，可继续自由输入');
    plain = plain
      .replace(
        /<(?:options|action_options)\b[^>]*>[\s\S]*?(?=<\/?(?:gametxt|[a-z][\w-]{0,63}_\w+|summary|StatusPlaceHolderImpl)\b|$)/gi,
        '',
      )
      .replace(/<\/(?:options|action_options)\s*>/gi, '');
    text = plain;
    choices.length = 0;
  }
  return {
    operations,
    choices,
    warnings,
    history: text,
    text: (
      story?.[1] ??
      (mode === 'display' ? plain : plain.replace(/<StatusPlaceHolderImpl\s*\/>/gi, ''))
    ).trim(),
  };
}

// 只接受正文外独立存在的空标记，忽略摘要、选项和时间地点里的举例。
function displayEdges(text: string) {
  const outer = text
    .replace(/<(tp|summary|options|action_options)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '')
    .replace(/<\/?[a-z][\w-]{0,63}_(?:output|body|after_format)\s*>/gi, '');
  const marker = /<!--\s*[a-z_][\w:.-]{0,127}\s*-->|<StatusPlaceHolderImpl\s*\/>/gi;
  if (outer.replace(marker, '').trim()) return '';
  return outer.match(marker)?.join('') ?? '';
}

/** 只为已接纳楼层找回原文实有的标记。解析失败或与楼层正文不一致时沿用已保存文字。 */
export function floorDisplayMarkers(raw: string, expected: string) {
  try {
    const { history, text } = parse(raw, 'display');
    const wrapper = /(<gametxt\s*>)[\s\S]*?(<\/gametxt\s*>)/i.exec(history);
    const body = text.replace(/<!--\s*[a-z_][\w:.-]{0,127}\s*-->/gi, '');
    const plain = wrapper ? body : body.replace(/<StatusPlaceHolderImpl\s*\/>/gi, '');
    if (!expected || plain.trim() !== expected) return;
    if (!wrapper) return { text };
    return {
      text:
        displayEdges(history.slice(0, wrapper.index)) +
        text +
        displayEdges(history.slice(wrapper.index + wrapper[0].length)),
      envelope: { open: wrapper[1], close: wrapper[2] },
    };
  } catch {
    return;
  }
}

/** 只消费本轮独立区块，跳过正文、思考、代码示例、其他元数据和补丁字符串。 */
export function floorResponseMetadata(raw: string, tag: FloorMetadataTag): string {
  if (!raw.toLowerCase().includes('<' + tag)) return '';
  const blocks: string[] = [];
  try {
    parse(raw, 'story', false, { tag, blocks });
  } catch {
    // 无法确认旧回复的边界时，不从原文猜测角色经历或事件回执。
    return '';
  }
  return blocks.join('\n');
}

/** 流式预览与存档历史共用回复分区，不把思考里的示例当正文或当前变量。 */
export function storyPreview(raw: string, requireBody = false): string {
  return parse(raw, 'preview', requireBody).text;
}

/** 讨论不执行更新协议。只保留首个更新块之前、示例和思考区之外的回答。 */
export function discussionText(raw: string): string {
  return parse(raw, 'discussion').text;
}

/** 编辑只读取展示字段和校验协议边界，不应用指令或触发原卡自动化。 */
export function editedReply(raw: string) {
  const { text, choices } = parse(raw);
  if (!hasStoryBody(text)) throw new Error('缺少正文');
  return { text, choices };
}

export function historyText(raw: string): string {
  return stripStoryBackgrounds(parse(raw).history);
}

export function hasStoryBody(text: string) {
  return !!extractStoryBeats(stripStoryBackgrounds(text)).content.trim();
}

/** 整楼格式通过后按顺序应用命令，保留原始操作和原卡的转换记录。 */
export function settle(stat: Stat, raw: string, normalize: (v: Stat) => Stat) {
  const { operations, text, choices, warnings } = parse(raw);
  const patched = applyPatches(stat, operations, normalize);
  return {
    ...patched,
    warnings: [...warnings, ...patched.warnings],
    operations,
    text,
    ...(choices.length ? { choices } : {}),
  };
}
