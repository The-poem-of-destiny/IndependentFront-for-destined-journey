import type { BeautifierRule } from '@engine/types/types';
import { hasWorkshopValue, wholeMatchEdge } from '@engine/workshop/workshop-replacement';
import type { WorkshopCard } from './workshop-cards';
import { workshopMarkup } from './workshop-markup';
import { workshopTemplate } from './workshop-template';
import { statusPageMarker } from './workshop-pages';
import { combinePageRecords } from './workshop-page-records';

type Rule = Pick<
  BeautifierRule,
  'id' | 'pattern' | 'flags' | 'replacement' | 'scope' | 'order' | 'minDepth' | 'maxDepth'
> & { target?: BeautifierRule['workshopTarget'] };
export interface WorkshopLayer {
  rule: Rule;
  card: WorkshopCard;
  linked: boolean;
  independent?: boolean;
}

function covers(first: Rule, next: Rule) {
  return (
    first.target === next.target &&
    (next.scope === 'global' || next.scope === first.scope) &&
    (next.minDepth ?? 0) <= (first.minDepth ?? 0) &&
    (next.maxDepth ?? Infinity) >= (first.maxDepth ?? Infinity)
  );
}

const comment = /^<!--[\w:-]+-->$/;

function insertSlot(template: string, rule: Rule) {
  if (!comment.test(rule.pattern) || hasWorkshopValue(rule.replacement)) return;
  const replacement = workshopTemplate(rule.replacement).replacement;
  let count = 0;
  const insensitive = rule.flags.includes('i');
  const expected = insensitive ? rule.pattern.toLowerCase() : rule.pattern;
  let combined = '',
    at = 0;
  for (const slot of workshopMarkup(template).comments) {
    if ((insensitive ? slot.text.toLowerCase() : slot.text) !== expected) continue;
    combined += template.slice(at, slot.start) + replacement;
    at = slot.end;
    if (++count >= 8 || !rule.flags.includes('g')) break;
  }
  return count ? combined + template.slice(at) : undefined;
}

function scriptPrefix(template: string) {
  const prefix = template.startsWith('$1') ? '$1' : wholeMatchEdge(template, 'start');
  return prefix && /^\s*<script\b/i.test(template.slice(prefix.length)) ? prefix : '';
}

/** 只支持保留整段原脚本并追加固定脚本的尾部扩展。不能对模型展开值再运行正则或生成代码。 */
function appendScript(template: string, raw: string, rule: Rule) {
  const prefix = scriptPrefix(rule.replacement);
  if (
    raw.length > 524288 ||
    rule.pattern.length > 2048 ||
    !rule.pattern.includes('script') ||
    !prefix ||
    hasWorkshopValue(raw)
  )
    return;
  const extension = workshopTemplate(rule.replacement);
  if (!extension.scripts.length) return;
  const suffix = extension.replacement.slice(prefix.length);
  if (hasWorkshopValue(suffix.replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, ''))) return;
  let match: RegExpExecArray | null;
  try {
    match = new RegExp(rule.pattern, rule.flags).exec(raw);
  } catch {
    return;
  }
  if (
    !match ||
    !/<\/script\s*>$/i.test(match[0]) ||
    (rule.replacement.startsWith('$1') && match[1] !== match[0]) ||
    !/^\s*(?:<\/body\s*>|$)/i.test(raw.slice(match.index + match[0].length))
  )
    return;
  const end = template.toLowerCase().lastIndexOf('</script>');
  if (end < 0) return;
  return {
    replacement: template.slice(0, end + 9) + suffix + template.slice(end + 9),
    extensionMatch: {
      source: match[0],
      captures: match.slice(1).map((v) => v ?? ''),
      groups: match.groups,
    },
  };
}

function union<T>(first?: readonly T[], second?: readonly T[]) {
  return [...new Set([...(first ?? []), ...(second ?? [])])];
}

function combine(first: WorkshopCard, next: WorkshopCard): WorkshopCard {
  const same = first.projectId === next.projectId;
  const a = first.records,
    b = next.records;
  return {
    ...first,
    hashes: union(first.hashes, next.hashes),
    handlers: union(first.handlers, next.handlers),
    libraries: union(first.libraries, next.libraries),
    resources: union(first.resources, next.resources),
    records: a && b ? (id) => combinePageRecords(a(id), b(id)) : same ? (a ?? b) : undefined,
    configure: undefined,
    draft: first.draft ?? next.draft,
    images:
      same && (first.images || next.images)
        ? (send) => {
            const one = first.images?.(send);
            const two = next.images?.(send);
            if (one && two)
              return {
                decode(url) {
                  one.decode(url);
                  two.decode(url);
                },
                stop() {
                  one.stop();
                  two.stop();
                },
              };
            return one || two;
          }
        : undefined,
    imageUrls: same ? union(first.imageUrls, next.imageUrls) : undefined,
    // 不同项目共享画面时只取两者都允许的公开状态。不暴露任何项目的私有数据、写入或提示词能力。
    stat: same ? (first.stat ?? next.stat) : first.stat && next.stat ? first.stat : undefined,
    variables: same ? (first.variables ?? next.variables) : undefined,
    commit: same ? (first.commit ?? next.commit) : undefined,
    requestWrite: same ? (first.requestWrite ?? next.requestWrite) : undefined,
    prompt: same ? (first.prompt ?? next.prompt) : undefined,
  };
}

/** 在已启用且已授权的固定模板间串联。父规则仍然按原深度匹配，关闭任何一方即恢复原卡。 */
export function composeWorkshopCards(layers: WorkshopLayer[]) {
  const cards = new Map(layers.map(({ rule, card }) => [rule.id, card]));
  const extensions = layers.filter(
    ({ rule, card }) =>
      (card.hashes.length || card.handlers?.length) &&
      (card.page?.kind === 'extension' ||
        comment.test(rule.pattern) ||
        scriptPrefix(rule.replacement)),
  );
  if (!extensions.length) return cards;
  for (const { rule, card, linked } of layers) {
    if (!/<!--|<\/script\s*>/i.test(rule.replacement)) continue;
    let result = card;
    // 同作品在前，跨作品在后。合成一旦收窄权限，不能再经本作品的后续插槽恢复私有能力。
    const ordered = extensions
      .slice()
      .sort(
        (a, b) =>
          Number(a.card.projectId !== card.projectId) -
            Number(b.card.projectId !== card.projectId) || a.rule.order - b.rule.order,
      );
    for (const next of ordered) {
      if (next.rule === rule || !covers(rule, next.rule)) continue;
      const same = card.projectId === next.card.projectId;
      if (!same && (!linked || !next.linked)) continue;
      const template = result.replacement ?? workshopTemplate(rule.replacement).replacement;
      if (next.card.page?.kind === 'extension') {
        if (
          next.independent ||
          (rule.minDepth ?? 0) !== (next.rule.minDepth ?? 0) ||
          (rule.maxDepth ?? Infinity) !== (next.rule.maxDepth ?? Infinity)
        )
          continue;
        const page = card.page;
        if (
          !(
            page?.kind === 'host' ||
            (page?.kind === 'entry' && page.pattern === statusPageMarker)
          ) ||
          !card.resources?.some((r) => r.kind === 'html') ||
          !result.hashes.length
        )
          continue;
        const script = workshopMarkup(template).scripts[0];
        if (!script) continue;
        const hook = workshopTemplate(next.card.page.template).replacement;
        if (template.length + hook.length > 2_000_000) continue;
        const replacement = template.slice(0, script.start) + hook + template.slice(script.start);
        // 只保留入口页自己已获准的公开静态图片。扩展不能加地址或读取其他作品的图片清单。
        result = {
          ...combine(result, next.card),
          replacement,
          page: page.kind === 'host' ? { ...page, extended: true } : page,
          images: result.images,
          imageUrls: result.imageUrls,
        };
        cards.set(next.rule.id, { ...next.card, page: { ...next.card.page, attached: true } });
        continue;
      }
      if (same && next.rule.order <= rule.order) continue;
      if (same && comment.test(next.rule.pattern)) {
        const replacement = insertSlot(template, next.rule);
        if (replacement && replacement.length <= 2_000_000)
          result = { ...combine(result, next.card), replacement };
      } else if (!result.extensionMatch && result.hashes.length) {
        const appended = appendScript(template, rule.replacement, next.rule);
        if (appended && appended.replacement.length <= 2_000_000)
          result = { ...combine(result, next.card), ...appended };
      }
    }
    if (result !== card) cards.set(rule.id, result);
  }
  return cards;
}
