import type { FloorData } from './floor-store';
import type { ReplayRules } from './replay';
import type { TurnMessage } from './transport';

type Injection = TurnMessage & {
  should_scan: boolean;
  id: string;
  depth: number;
  position: string;
};

function hasId(value: unknown): value is { id: string } {
  return !!value && typeof value === 'object' && 'id' in value && typeof value.id === 'string';
}

export function promptReferences(prompts: unknown[]) {
  return prompts.filter(hasId).map(({ id }) => ({ id }));
}

export function isPromptReference(value: unknown): value is { id: string } {
  return hasId(value) && Object.keys(value).length === 1;
}

/** 只让当前已授权的原卡规则解释事件。用副本预览，日期与消息号保持不变，避免消费升级提示。 */
export function rulePrompts(rules: ReplayRules, parent: FloorData): Injection[] {
  const { prompts, date, messageId, seed } = parent.runtime;
  if (!Array.isArray(prompts)) return [];
  if (!prompts.some(isPromptReference)) return prompts as Injection[];
  const preview = rules.apply(
    structuredClone(parent.stat),
    structuredClone(parent.stat),
    structuredClone({ date, messageId }),
    typeof seed === 'number' ? seed : 0,
    true,
  );
  const restored = new Map<string, Injection>();
  if (Array.isArray(preview.runtime.prompts)) {
    for (const item of preview.runtime.prompts as Injection[]) restored.set(item.id, item);
  }
  return prompts.map((event) => {
    if (!isPromptReference(event)) return event;
    const item = restored.get(event.id);
    if (!item) throw new Error('当前原卡无法恢复上轮规则提示，请检查内容包版本');
    return item;
  });
}
