import { floorDisplayMarkers } from '@engine/turn/settle';
import type { BeautifierRule } from '@engine/types/types';
import { WORKSHOP_RULE_ID_PREFIX } from '@engine/workshop/workshop-types';
import { floorRuleMarkers } from './turn-narrative';

export type StoryEnvelope = { open: string; close: string; ruleIds: string[] };

type Reply = { raw: string; text: string };
type Display = ReturnType<typeof floorDisplayMarkers>;
const cache = new WeakMap<Reply, Reply & { display: Display }>();

function readMarkers(data: Reply) {
  const saved = cache.get(data);
  if (saved && saved.raw === data.raw && saved.text === data.text) return saved.display;
  const display = floorDisplayMarkers(data.raw, data.text);
  cache.set(data, { raw: data.raw, text: data.text, display });
  return display;
}

/** 只为启用的工坊助手显示规则检查协议标记。历史没有相关规则时不解析回复。 */
export function floorDisplayProjector(rules?: readonly BeautifierRule[]) {
  const entries = rules?.flatMap((rule) => {
    if (
      !rule.enabled ||
      !rule.id.startsWith(WORKSHOP_RULE_ID_PREFIX) ||
      rule.workshopTarget === 'user' ||
      rule.workshopTarget === 'prompt'
    )
      return [];
    const markers = floorRuleMarkers([rule], rule.minDepth ?? 0);
    return [...markers].some(
      (marker) =>
        marker === 'gametxt' || marker === 'statusplaceholderimpl' || marker.startsWith('!'),
    )
      ? [{ rule, markers }]
      : [];
  });
  if (!entries?.length) return;
  return (data: Reply, depth: number, visible: string) => {
    if (!data.raw || !visible) return;
    const active = entries.filter(
      ({ rule }) =>
        (rule.minDepth == null || depth >= rule.minDepth) &&
        (rule.maxDepth == null || depth <= rule.maxDepth),
    );
    if (!active.length) return;
    const display = readMarkers(data);
    if (!display) return;
    const ruleIds = active
      .filter(({ markers }) => markers.has('gametxt'))
      .map(({ rule }) => rule.id);
    const envelope =
      display.envelope && ruleIds.length ? { ...display.envelope, ruleIds } : undefined;
    // 过滤器已经裁掉部分文字时，绝不能用未过滤的正文重新填充内容。
    const text =
      visible === data.text
        ? display.text
            .replace(
              /<!--\s*([a-z_][\w:.-]{0,127})\s*-->|<StatusPlaceHolderImpl\s*\/>/gi,
              (token, hook: string | undefined) => {
                const mark = hook ? '!' + hook.toLowerCase() : 'statusplaceholderimpl';
                return active.some(({ markers }) => markers.has(mark)) ? token : '';
              },
            )
            .trim()
        : visible;
    return { text, envelope };
  };
}
