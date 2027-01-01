import { workshopBookId } from '@engine/workshop/workshop-types';

type Scope = { projectId: string; saveId: string; messageId: string };
type Prompt = { text: string; depth: number; authorized: () => boolean; branch?: AbortSignal };
type Registration = Scope & Prompt & { owner: symbol; key: string };
type Owner = Scope & { entries: Map<string, Prompt> };

// 只存于当前网页。owner 由宿主持有，卡片只能管理自己名下的键。
const owners = new Map<symbol, Owner>();
const MAX_COUNT = 8;
const MAX_TEXT = 8192;

function validId(value: string) {
  return (
    typeof value === 'string' && value.length <= 256 && !!value.trim() && !/[\0\r\n]/.test(value)
  );
}

export function registerWorkshopPrompt(input: Registration): void {
  if (!input || typeof input.owner !== 'symbol' || input.branch?.aborted || !input.authorized())
    return;
  const { owner, projectId, saveId, messageId, key, text, depth, authorized, branch } = input;
  if (
    ![projectId, saveId, messageId, key].every(validId) ||
    typeof text !== 'string' ||
    text.length > MAX_TEXT ||
    text.includes('\0') ||
    !Number.isSafeInteger(depth) ||
    depth < 0 ||
    depth > 1000
  )
    return;
  const current = owners.get(owner);
  if (
    current &&
    (current.projectId !== projectId ||
      current.saveId !== saveId ||
      current.messageId !== messageId)
  )
    return;
  if (!text.trim()) {
    current?.entries.delete(key);
    if (!current?.entries.size) owners.delete(owner);
    return;
  }
  const entries = current?.entries ?? new Map<string, Prompt>();
  if (!entries.has(key) && entries.size >= MAX_COUNT) return;
  let length = text.length;
  for (const [other, prompt] of entries) if (other !== key) length += prompt.text.length;
  if (length > MAX_TEXT) return;
  entries.set(key, { text, depth, authorized, branch });
  if (!current) owners.set(owner, { projectId, saveId, messageId, entries });
}

export function clearWorkshopPrompts(owner: symbol): void {
  owners.delete(owner);
}

/** 不跨楼、不跨档。所有帧和作品在单次生成时合计仍受同一额度限制。 */
export function selectedWorkshopPrompts(
  saveId: string,
  history: readonly { id: string; kind: string }[],
  selectedBooks: ReadonlySet<string>,
  checks?: (() => boolean)[],
) {
  const prompts: { projectId: string; text: string; depth: number }[] = [];
  let index = history.length - 1;
  while (index >= 0 && history[index].kind === 'local') index--;
  if (index < 0) return prompts;
  const latest = history[index].id;
  let length = 0;
  for (const slot of owners.values()) {
    if (
      slot.saveId !== saveId ||
      slot.messageId !== latest ||
      !selectedBooks.has(workshopBookId(slot.projectId))
    )
      continue;
    for (const entry of slot.entries.values()) {
      // 回退到同一条正文也会换分支。旧帧未完成卸载时不得沿用局部背景。
      if (entry.branch?.aborted || length + entry.text.length > MAX_TEXT || !entry.authorized())
        continue;
      length += entry.text.length;
      // 正文和授权检查分开交付。跨楼复核不依赖旧卡片仍挂载，也不把回调带进提示词。
      checks?.push(entry.authorized);
      prompts.push({ projectId: slot.projectId, text: entry.text, depth: entry.depth });
      if (prompts.length >= MAX_COUNT) return prompts;
    }
  }
  return prompts;
}
