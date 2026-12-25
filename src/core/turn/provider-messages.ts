import type { TurnMessage } from './transport';
import type { LlmProtocol } from '../types/types-api';

// 记录索引即可从原始消息还原适配后文本，避免每楼再存一套长提示。
export type ProviderGroup = {
  role: TurnMessage['role'];
  indices: number[];
  wrapped: number[];
};

export function providerMessages(messages: TurnMessage[], protocol: LlmProtocol, model = '') {
  const groups: ProviderGroup[] = [];
  const adapted: TurnMessage[] = [];
  // 与酒馆的原生 Gemini 适配一致。禁止末尾预填充的模型需要以用户消息收尾。
  const asUser =
    protocol === 'gemini' &&
    /^(?:models\/)?gemini-(?:(?:4|helium)(?:-|$)|3\.[678]-flash|3\.5-flash-lite)/i.test(model);
  const first = messages.findIndex((m) => m.role !== 'system');
  // Claude / Gemini 只接收顶部系统指令。以助手开局时将最后一段前置背景作为会话起点；
  // 若无任何前置 system 消息且直接以 assistant 开局，则将首条转为 user 避免协议 400。
  const start = first > 0 && messages[first].role === 'assistant' ? first - 1 : first;
  const fold = protocol !== 'openai-chat';
  const leadingAssistant = fold && first === 0 && messages[0]?.role === 'assistant';
  for (const [index, m] of messages.entries()) {
    const wrapped = fold && index >= start && m.role === 'system';
    const role =
      wrapped ||
      (leadingAssistant && index === 0) ||
      (asUser && m.role === 'assistant' && index === messages.length - 1)
        ? 'user'
        : m.role;
    const content = wrapped ? '<system_context>\n' + m.content + '\n</system_context>' : m.content;
    const previous = adapted[adapted.length - 1];
    if (fold && previous?.role === role) {
      previous.content += '\n\n' + content;
      groups[groups.length - 1].indices.push(index);
      if (wrapped) groups[groups.length - 1].wrapped.push(index);
    } else {
      adapted.push({ role, content });
      groups.push({ role, indices: [index], wrapped: wrapped ? [index] : [] });
    }
  }
  return { messages: adapted, groups };
}
