import { html, parseFragment, serialize, type DefaultTreeAdapterTypes } from 'parse5';
import { splitSceneImageSegments } from '@engine/image/image-segments';
import { compileBeautifierSegments } from '@engine/story/beautifier';
import { row } from '@engine/turn/actions/shared';
import type { BeautifierRule } from '@engine/types/types';
import { isWorkshopText } from '@engine/workshop/workshop-replacement';
import type { FloorUI } from './floor-ui';
import { floorStory } from './turn-chat';
import { floorRuleMarkers, splitTurnNarrative } from './turn-narrative';

export type WorkshopPageRecord = { messageId: number; source: string; html: string };

const MAX_RECORDS = 24;
const MAX_LENGTH = 256 * 1024;

/** 合帧仍共用一份预算，同一楼里的同一片段只交一次，优先保留新楼。 */
export function combinePageRecords(a: WorkshopPageRecord[], b: WorkshopPageRecord[]) {
  const seen = new Set<string>();
  let remaining = MAX_LENGTH;
  return [...a, ...b]
    .sort((x, y) => y.messageId - x.messageId)
    .filter((r) => {
      const key = r.messageId + '|' + r.source;
      const size = r.html.length + r.source.length;
      if (seen.has(key) || size > remaining || seen.size >= MAX_RECORDS) return false;
      seen.add(key);
      remaining -= size;
      return true;
    })
    .sort((x, y) => x.messageId - y.messageId);
}

// 旧页会把返回值直接放进已有文档。只复制被动元素和排版属性，不继承原卡片的脚本授权。
const elements = new Set(
  (
    'article section aside header footer main nav div span p br hr h1 h2 h3 h4 h5 h6 ' +
    'b i em strong small sub sup s u mark del ins code pre blockquote q cite ruby rt rp ' +
    'details summary input label figure figcaption ul ol li dl dt dd table caption thead ' +
    'tbody tfoot tr th td colgroup col time address a style'
  ).split(' '),
);

function passiveStyle(css: string) {
  // 只保留随模板提供的内嵌位图。带转义、外部资源或未知指令的样式整体舍弃。
  const plain = css
    .replace(/\/\*[\w\s:;.,-]*\*\//g, '')
    .replace(/url\(\s*(["']?)data:image\/(?:png|jpe?g|gif|webp);base64,[a-z0-9+/]+=*\1\s*\)/gi, '');
  return !/[\\<]|\/\*|@(?!media\b|keyframes\b|container\b)|(?:url|src|image|image-set|cross-fade|paint|expression)\s*\(/i.test(
    plain,
  );
}

function passiveHtml(markup: string) {
  const fragment = parseFragment(markup);
  let readable = false;
  function clean(parent: DefaultTreeAdapterTypes.ParentNode, depth: number) {
    parent.childNodes = parent.childNodes.filter((node) => {
      if ('value' in node) {
        if (node.value.trim()) readable = true;
        return true;
      }
      if (
        depth > 48 ||
        !('tagName' in node) ||
        node.namespaceURI !== html.NS.HTML ||
        !elements.has(node.tagName)
      )
        return false;
      if (node.tagName === 'style') {
        node.attrs = [];
        return node.childNodes.every((child) => 'value' in child && passiveStyle(child.value));
      }
      if (
        node.tagName === 'input' &&
        !node.attrs.some(({ name, value }) => name === 'type' && /^(checkbox|radio)$/i.test(value))
      )
        return false;
      node.attrs = node.attrs.filter(
        ({ name, value, namespace }) =>
          !namespace &&
          (name === 'style'
            ? passiveStyle(value)
            : /^(?:class|id|title|lang|dir|role|for|type|open|checked|colspan|rowspan|(?:data|aria)-[\w-]+)$/.test(
                name,
              )),
      );
      clean(node, depth + 1);
      return true;
    });
  }
  clean(fragment, 0);
  return readable ? serialize(fragment).trim() : '';
}

/** 和正文显示一样，先去掉跨段隐藏内容，再按插画、原生面板切分。这里没有原回复外壳。 */
function* storyParts(text: string, rules: BeautifierRule[], depth: number) {
  const { content } = floorStory(text);
  const tags = content.includes('<') ? floorRuleMarkers(rules, depth) : undefined;
  const segments = splitSceneImageSegments(content);
  for (const segment of segments) {
    if (segment.kind !== 'text') continue;
    const body =
      segments.length > 1 ? segment.text.replace(/^[\r\n]+|[\r\n]+$/g, '') : segment.text;
    for (const part of splitTurnNarrative(
      body,
      false,
      tags?.size && body.includes('<') ? tags : undefined,
    ))
      if (part.kind === 'story') yield part.text;
  }
}

/** 由调用方传入获授权的同一作品规则。记录独立于帧的脚本清单，只能查到本分支可见的命中。 */
export function workshopPageRecords(
  floor: FloorUI,
  rules: readonly BeautifierRule[],
  messageId: string,
  filter: (s: string) => string,
): WorkshopPageRecord[] {
  const history = floor.view?.history;
  if (!history?.length || !messageId) return [];
  const anchor = history.findIndex((entry) => entry.id === messageId);
  if (anchor < 0) return [];
  const active = rules.filter(
    (r) =>
      r.enabled &&
      r.workshopTarget !== 'user' &&
      r.workshopTarget !== 'prompt' &&
      (r.scope === 'maintext' || r.scope === 'global'),
  );
  if (!active.length) return [];
  const rewrites = row(floor.notes.rewrites);
  const templates = new Map(active.map((rule) => [rule.id, rule]));
  const escapeCaptures = new Set(templates.keys());
  // 首次匹配只定位，不为成百上千次命中构造大段 HTML。原文替换仍按显示顺序参与匹配。
  const probes = active.map((rule) =>
    rule.workshopStage && isWorkshopText(rule.replacement)
      ? rule
      : { ...rule, replacement: '<span></span>' },
  );
  const records: WorkshopPageRecord[] = [];
  let scan = 256 * 1024;
  let remaining = MAX_LENGTH;
  let attempts = 64;
  let depth = 0;
  for (let index = history.length - 1; index >= Math.max(0, anchor - 63); index--) {
    if (active.every((rule) => rule.maxDepth != null && depth > rule.maxDepth)) break;
    const { id, kind, data } = history[index];
    const options = { depth, protectTags: true, escapeCaptures };
    // 与 turnChatMessages 的深度一致。只判断输入是否出现，从不把输入拿去匹配。
    if (kind !== 'local') depth++;
    if (data.input && filter(data.input)) depth++;
    if (index > anchor || kind !== 'story') continue;
    const edit = rewrites[id];
    const text = typeof edit === 'string' && edit.trim() ? edit : data.text;
    if (!text || text.length > 64 * 1024 || text.length > scan) continue;
    scan -= text.length;
    const current: WorkshopPageRecord[] = [];
    for (const body of storyParts(filter(text), active, options.depth)) {
      for (const match of compileBeautifierSegments(body, 'maintext', probes, options)) {
        if (match.kind !== 'match' || match.origin !== 'rule' || !match.source.trim()) continue;
        const source = match.source;
        const rule = templates.get(match.ruleId);
        if (!rule || source.length > 16384 || !body.includes(source)) continue;
        if (--attempts < 0) return [...current, ...records];
        // 只用单次命中重放，阻断旁观捕获及替换串引用左右正文。绝不把整个楼层交给页面。
        const [part] = compileBeautifierSegments(source, 'maintext', [rule], options);
        if (
          part?.kind !== 'match' ||
          part.source !== source ||
          part.replacement.length + source.length > remaining
        )
          continue;
        const html = passiveHtml(part.replacement);
        if (!html || html.length + source.length > remaining) continue;
        remaining -= html.length + source.length;
        current.push({ messageId: index, source, html });
        if (records.length + current.length >= MAX_RECORDS) return [...current, ...records];
      }
    }
    records.unshift(...current);
  }
  return records;
}
