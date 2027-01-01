import type { BeautifierRule } from '../types/types';
import {
  WORKSHOP_BOOK_ID_PREFIX,
  WORKSHOP_RULE_ID_PREFIX,
  workshopRuleId,
} from '../workshop/workshop-types';
import { isWorkshopText } from '../workshop/workshop-replacement';
import { workshopMarkup } from '../workshop/workshop-markup';
import type { BeautifierMatchSegment, BeautifierSegment } from './beautifier';

interface Child {
  start: number;
  end: number;
  segment: BeautifierMatchSegment;
}

/** 只有同一已安装作品的静态标记可以嵌套。脚本、事件和独立授权永远不合帧。 */
export function staticWorkshopOwner(rule: BeautifierRule, interactive?: ReadonlySet<string>) {
  if (!rule.id.startsWith(WORKSHOP_RULE_ID_PREFIX) || interactive?.has(rule.id)) return;
  const ids = rule.autoEnable?.worldBookIds;
  if (ids?.length !== 1 || !ids[0].startsWith(WORKSHOP_BOOK_ID_PREFIX)) return;
  if (!rule.id.startsWith(workshopRuleId(ids[0].slice(WORKSHOP_BOOK_ID_PREFIX.length), ''))) return;
  if (
    !rule.replacement.includes('<') ||
    (rule.workshopStage && isWorkshopText(rule.replacement)) ||
    /<\s*(?:script|iframe|object|embed)\b|\son[\w-]+\s*=/i.test(rule.replacement)
  )
    return;
  return ids[0];
}

/**
 * 外层规则仍在原始消息上匹配。只临时接回同作品静态片段的原文，记录所在区间。
 * 从不对先前生成的 HTML 运行正则，也不会接回模型卡片或另一作品的内容。
 */
export function workshopRanges(
  segments: BeautifierSegment[],
  rule: BeautifierRule,
  owners: ReadonlyMap<string, string>,
  replacement: () => string,
  escape: (text: string) => string,
) {
  const owner = owners.get(rule.id);
  if (!owner || !rule.pattern.includes('<') || !/\$(?:\d+|<[^>]+>)/.test(rule.replacement)) return;
  if (!segments.some((s) => s.kind === 'match' && owners.get(s.ruleId) === owner)) return;
  const folded: BeautifierSegment[] = [];
  const children = new Map<number, Child[]>();
  for (const segment of segments) {
    if (
      segment.kind === 'match' &&
      (segment.origin !== 'rule' || owners.get(segment.ruleId) !== owner || !segment.source)
    ) {
      folded.push(segment);
      continue;
    }
    let part = folded[folded.length - 1];
    if (part?.kind !== 'text') {
      part = { kind: 'text', text: '' };
      folded.push(part);
    }
    if (segment.kind === 'text') {
      part.text += segment.text;
    } else {
      const start = part.text.length;
      part.text += segment.source;
      const i = folded.length - 1;
      const list = children.get(i) ?? [];
      list.push({ start, end: part.text.length, segment });
      children.set(i, list);
    }
  }
  // 候选按正文顺序到达。跳过相交但不能安全嵌套的候选，不消耗非全局规则的首次匹配。
  let segment = -1;
  let first = 0;
  let plan: ReturnType<typeof nestedSlots> | undefined;
  function admit(found: {
    segmentIndex: number;
    localIndex: number;
    match: RegExpExecArray;
    nested?: string;
  }) {
    const list = children.get(found.segmentIndex);
    if (!list) return true;
    if (segment !== found.segmentIndex) {
      segment = found.segmentIndex;
      first = 0;
    }
    while (first < list.length && list[first].end <= found.localIndex) first++;
    const end = found.localIndex + found.match[0].length;
    let last = first;
    while (last < list.length && list[last].start < end) last++;
    if (last === first) return true;
    // 一条外框规则出现多次，只解析一次作者模板。
    plan ??= nestedSlots(replacement());
    found.nested = nestedWorkshopTemplate(
      plan,
      found.match,
      found.localIndex,
      list.slice(first, last),
      escape,
    );
    return found.nested !== undefined;
  }
  return { folded, children, admit };
}

type Bounds = [number, number];
type Indexed = RegExpExecArray & {
  indices?: (Bounds | undefined)[] & { groups?: Record<string, Bounds | undefined> };
};

function nestedSlots(template: string) {
  const slots: { key: string; index: number; length: number }[] = [];
  // 具名捕获中的尖括号不是 HTML 标签。等长占位，仍按原模板中的位置替换。
  workshopMarkup(
    template.replace(/\$<[^<>]+>/g, (mark) => '_'.repeat(mark.length)),
    {
      handler() {},
      text(_, from, to) {
        if (from < 0) return;
        const slot = /^(\s*)\$(\d{1,2}|<[^>]+>)\s*$/.exec(template.slice(from, to));
        if (slot)
          slots.push({ key: slot[2], index: from + slot[1].length, length: slot[2].length + 1 });
      },
    },
  );
  return { template, slots: slots.sort((a, b) => a.index - b.index) };
}

/** 仅允许完整包住子片段的捕获进入 HTML 正文槽，不能塞进属性、脚本或样式。 */
function nestedWorkshopTemplate(
  { template, slots }: ReturnType<typeof nestedSlots>,
  match: Indexed,
  localStart: number,
  children: Child[],
  escape: (text: string) => string,
) {
  const wrapper = /^<([a-z][\w:-]*)\b[^<>]*>[\s\S]+<\/\1\s*>$/i.exec(match[0]);
  if (!match.indices || !wrapper) return;
  const bodyStart = localStart + match[0].indexOf('>') + 1;
  const bodyEnd = localStart + match[0].lastIndexOf('<');
  if (children.some((c) => c.start < bodyStart || c.end > bodyEnd)) return;
  const offset = match.index - localStart;
  const used = new Set<Child>();
  const parts: string[] = [];
  let cursor = 0;
  for (const slot of slots) {
    const key = slot.key;
    const bounds = key.startsWith('<')
      ? match.indices.groups?.[key.slice(1, -1)]
      : match.indices[Number(key)];
    if (!bounds) continue;
    const start = bounds[0] - offset,
      end = bounds[1] - offset;
    const inside = children.filter((child) => child.start >= start && child.end <= end);
    if (!inside.length) continue;
    let at = start;
    let html = '';
    for (const child of inside) {
      html +=
        escape(match[0].slice(at - localStart, child.start - localStart)) +
        child.segment.replacement;
      at = child.end;
      used.add(child);
    }
    html += escape(match[0].slice(at - localStart, end - localStart));
    // 子模板已经完成替换，美元符号不能再次消费父模板的捕获。
    parts.push(
      template.slice(cursor, slot.index),
      html.replace(/\$/g, () => '$$'),
    );
    cursor = slot.index + slot.length;
  }
  if (used.size !== children.length) return;
  parts.push(template.slice(cursor));
  return parts.join('');
}
