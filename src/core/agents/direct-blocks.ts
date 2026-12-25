/**
 * 直出输出的区块定位与计数（审查 A1，2026-11-25）。
 *
 * 旧做法扫全文数开标签：正文前的思考块、或无包裹的前置说明只要「提到」`<maintext>` /
 * `<direct_updates>` 这些标签名，开标签数就不再是 1，整楼拒收。这里改成：
 *
 * 1. 先剔除完整的 `<think>` / `<thinking>` 块，思考内容不参与计数；
 * 2. 按「闭标签向前配最近的开标签」数完整块 —— 被后一个同名开标签越过、始终没配上闭标签的
 *    开标签是孤立提及，不计；
 * 3. 排在本族最后一个闭标签之后、没配上的开标签算截断（有开无闭），照旧拒收。
 *
 * 正文投影与 JSON 都取这里配出来的那一块（`text` 已剔除思考块与孤立提及的开标签）。
 *
 * 外壳缺失时救回（2026-11-28，分支 fix/direct-envelope-fallback）：信封不成立时，
 * 只在下列条件全部满足时把正文补回信封里，其余一律照旧拒收。全部在剔除思考块后的文本上计算。
 *
 * - G1：信封族（maintext / gametxt）开标签数为 0。只要有任何开标签就不救，上面的截断 /
 *   孤立提及规则原样生效（A1 规则没有放宽）；
 * - G2：完成证据 —— direct_updates 恰好 1 个开标签，且已配成唯一完整块、无截断；
 * - 起点：最后一个完整思考块之后；没有思考块时为文首。最后一个思考块之前（开头的代码围栏行
 *   除外）还有非空白文字时不救 —— 否则正文中段夹一个思考块会静默丢掉前半段；
 * - 终点：R-A 恰好 1 个信封闭标签、格式完整（`>` 紧跟标签名，中间至多有空白），且在起点之后、
 *   第一个结构块之前 → 终点为该闭标签起点（`close-only`）；R-B 零个信封闭标签 → 终点为
 *   options / character_updates / direct_updates 三族已配对完整块里最靠前的开标签（`bare`）。
 *   闭标签 ≥2、闭标签缺 `>`、或闭标签在结构块之后，不救；
 * - 正文候选以代码围栏行（如 ```xml）开头时去掉这一行；
 * - G3：正文候选里不得残留 `<think` / `</think`（含 thinking）标签，也不得出现
 *   `story/story-output.ts` 的 `CONTROL_TAGS` 里任一控制标签的开标签或闭标签（下游投影会按它
 *   截断正文，救回后只剩残句）；
 * - G4：正文候选 trim 后非空。
 *
 * 救回后 `text` = `<tag>` + 正文候选 + `</tag>` + 终点之后的原文（R-A 跳过那个闭标签；tag 取
 * 闭标签名，R-B 用 maintext）。action_info / item_info / beat / event_trigger / HTML 注释 /
 * `<user>` 都不是结构块，不会成为终点。
 */

import { CONTROL_TAGS, STORY_ENVELOPE_TAGS } from '../story/story-output';

const THINKING_BLOCK = /<(think|thinking)\b[^>]*>[\s\S]*?<\/\1\s*>/gi;
/** 救回时正文候选里不许残留的思考标签（含 thinking） */
const THINKING_TAG = /<\/?think/i;
/** 救回时正文候选里不许出现的控制标签（开或闭），名单取 story-output 的 CONTROL_TAGS */
const CONTROL_TAG = new RegExp(String.raw`<\/?(?:${CONTROL_TAGS.join('|')})\b`, 'i');
/** 开头的代码围栏行（整份输出包在 ```xml … ``` 里时） */
const LEADING_FENCE_LINE = /^\s*```[^\n]*(?:\n|$)/;
/** 格式完整的闭标签：`>` 紧跟标签名，中间至多有空白 */
const COMPLETE_CLOSE = /^<\/[a-z_]+\s*>$/i;
/** 救回终点认的结构块族（只认已配对的完整块） */
const STRUCTURE_FAMILIES = [['options'], ['character_updates'], ['direct_updates']] as const;

interface TagEvent {
  tag: string;
  kind: 'open' | 'close';
  /** 标签起点 */
  start: number;
  /** 标签终点（开标签缺 `>` 时到串尾） */
  end: number;
  /** 闭标签是否格式完整（`>` 紧跟标签名，中间至多有空白）；开标签恒为 true */
  complete: boolean;
}

interface PairedBlock {
  tag: string;
  open: TagEvent;
  close: TagEvent;
}

interface FamilyScan {
  blocks: PairedBlock[];
  /** 孤立提及：没配上闭标签、但后面还有本族闭标签的开标签 */
  isolated: TagEvent[];
  /** 截断：排在本族最后一个闭标签之后、没配上闭标签的开标签 */
  truncated: TagEvent[];
  /** 本族开标签总数（含孤立与截断） */
  opens: number;
  /** 本族全部闭标签（按出现顺序） */
  closes: TagEvent[];
}

interface DirectBlockLayout {
  /** 剔除思考块与孤立开标签后的文本，正文投影从这里取 */
  text: string;
  /** direct_updates 开标签总数（剔除思考块后）；0 = 模型没写更新块 */
  updatesOpens: number;
  /** 唯一完整的 direct_updates 块内文；块数不为 1 或有截断时为 null */
  updatesInner: string | null;
  /** 正文信封（maintext / gametxt）恰好成立：至少一种有完整块、每种至多一块、无截断 */
  envelopeOk: boolean;
  /**
   * 外壳缺失时救回的方式（2026-11-28）：`close-only` = 只有闭标签、按闭标签之前的内容接纳；
   * `bare` = 完全没有外壳、按首个结构区块之前的内容接纳。缺席 = 没有救回。
   */
  envelopeRescue?: 'close-only' | 'bare';
}

function tagEvents(text: string, tags: readonly string[]): TagEvent[] {
  const pattern = new RegExp(String.raw`<(\/?)(${tags.join('|')})\b`, 'gi');
  const events: TagEvent[] = [];
  for (const match of text.matchAll(pattern)) {
    const start = match.index;
    const kind = match[1] ? 'close' : 'open';
    const gt = text.indexOf('>', start);
    // 开标签缺 `>`（流到一半被截断）照样算开标签，只是没有内文起点
    const end = gt < 0 ? text.length : gt + 1;
    const complete = kind === 'open' || COMPLETE_CLOSE.test(text.slice(start, end));
    events.push({ tag: match[2].toLowerCase(), kind, start, end, complete });
  }
  return events;
}

/** 一族标签（同族可嵌套 / 并列）按「闭标签向前配最近的同名开标签」配对 */
function scanFamily(text: string, tags: readonly string[]): FamilyScan {
  const events = tagEvents(text, tags);
  const pending = new Map<string, TagEvent[]>();
  const blocks: PairedBlock[] = [];
  let lastClose = -1;
  let opens = 0;
  for (const event of events) {
    const stack = pending.get(event.tag) ?? [];
    pending.set(event.tag, stack);
    if (event.kind === 'open') {
      opens += 1;
      stack.push(event);
      continue;
    }
    // 闭标签缺 `>`（如截断的 `</maintext`）不构成合法闭标签：不参与配对（保留开标签在 truncated 中），
    // 同时仍留在 `closes` 里供救回规则识别并拒收。
    if (!event.complete) continue;
    lastClose = Math.max(lastClose, event.start);
    const open = stack.pop();
    if (open) blocks.push({ tag: event.tag, open, close: event });
    // 配上最近的开标签后，更早的同名未配开标签都被越过了 —— 它们只是提及
    stack.length = 0;
  }
  const leftovers = events.filter(
    (event) => event.kind === 'open' && !blocks.some((block) => block.open === event),
  );
  return {
    blocks,
    isolated: leftovers.filter((event) => event.start < lastClose),
    truncated: leftovers.filter((event) => event.start > lastClose),
    opens,
    closes: events.filter((event) => event.kind === 'close'),
  };
}

function removeSpans(text: string, spans: TagEvent[]): string {
  let out = text;
  for (const span of [...spans].sort((a, b) => b.start - a.start))
    out = out.slice(0, span.start) + out.slice(span.end);
  return out;
}

/** 剔除完整思考块；同时给出最后一个思考块在剔除后文本里的位置（没有思考块时为 0） */
function stripThinking(raw: string): { stripped: string; bodyStart: number } {
  let removed = 0;
  let bodyStart = 0;
  const stripped = raw.replace(THINKING_BLOCK, (match: string, _tag: string, offset: number) => {
    bodyStart = offset - removed;
    removed += match.length;
    return '';
  });
  return { stripped, bodyStart };
}

interface EnvelopeRescue {
  text: string;
  kind: 'close-only' | 'bare';
}

/** 外壳缺失时救回（G1–G4、R-A / R-B，见文件头）；不满足任一条件返回 null */
function rescueEnvelope(
  stripped: string,
  bodyStart: number,
  envelope: FamilyScan,
  updates: FamilyScan,
): EnvelopeRescue | null {
  // G1：只要有任何信封开标签就不救
  if (envelope.opens !== 0) return null;
  // G2：完成证据 —— 唯一完整的 direct_updates 块
  if (!(updates.opens === 1 && updates.blocks.length === 1 && updates.truncated.length === 0))
    return null;
  // 最后一个思考块之前还有正文（开头的代码围栏行除外）：救回会丢掉前半段，不救
  if (stripped.slice(0, bodyStart).replace(LEADING_FENCE_LINE, '').trim().length > 0) return null;
  const structureStart = Math.min(
    ...STRUCTURE_FAMILIES.flatMap((tags) =>
      scanFamily(stripped, tags).blocks.map((paired) => paired.open.start),
    ),
  );
  let end: number;
  let resume: number;
  let tag: string;
  let kind: EnvelopeRescue['kind'];
  if (envelope.closes.length === 1) {
    // R-A：唯一的闭标签须在起点之后、第一个结构块之前
    const close = envelope.closes[0];
    if (close.start < bodyStart || close.start > structureStart) return null;
    // 闭标签缺 `>` 时 end 会落到后面别的标签上，吞掉它
    if (!close.complete) return null;
    end = close.start;
    resume = close.end;
    tag = close.tag;
    kind = 'close-only';
  } else if (envelope.closes.length === 0) {
    // R-B：终点为最靠前的已配对结构块
    end = structureStart;
    resume = structureStart;
    tag = 'maintext';
    kind = 'bare';
  } else return null;
  if (end < bodyStart) return null;
  // 整份输出包在代码围栏里时，围栏首行不进正文
  const body = stripped.slice(bodyStart, end).replace(LEADING_FENCE_LINE, '');
  // G3：不许残留思考标签与控制标签；G4：不许为空
  if (THINKING_TAG.test(body) || CONTROL_TAG.test(body) || body.trim().length === 0) return null;
  return { text: `<${tag}>${body}</${tag}>${stripped.slice(resume)}`, kind };
}

/** 定位直出回复里的正文信封与 direct_updates 块（只做定位与计数，不做 JSON 解析） */
export function locateDirectBlocks(raw: string): DirectBlockLayout {
  const { stripped, bodyStart } = stripThinking(raw);

  const updates = scanFamily(stripped, ['direct_updates']);
  const updatesOk = updates.blocks.length === 1 && updates.truncated.length === 0;
  const block = updatesOk ? updates.blocks[0] : undefined;

  const envelope = scanFamily(stripped, STORY_ENVELOPE_TAGS);
  const counts = STORY_ENVELOPE_TAGS.map(
    (tag) => envelope.blocks.filter((paired) => paired.tag === tag).length,
  );
  const envelopeOk =
    envelope.truncated.length === 0 &&
    counts.some((count) => count === 1) &&
    counts.every((count) => count <= 1);

  const layout: DirectBlockLayout = {
    // 孤立提及的正文开标签剔掉，投影的「取最后一个开标签」才会落在真实那一块上
    text: removeSpans(stripped, envelope.isolated),
    updatesOpens: updates.opens,
    updatesInner: block ? stripped.slice(block.open.end, block.close.start) : null,
    envelopeOk,
  };
  if (envelopeOk) return layout;
  const rescue = rescueEnvelope(stripped, bodyStart, envelope, updates);
  if (!rescue) return layout;
  return { ...layout, text: rescue.text, envelopeOk: true, envelopeRescue: rescue.kind };
}
