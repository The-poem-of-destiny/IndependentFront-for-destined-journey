import type { TurnView } from '@engine/turn/session';
import type { ChatMessage } from '@engine/types/types';
import { turnNarrativeText } from './turn-narrative';

/** 原卡输入由会话持有，赠礼、重编、失败草稿等场景都不能由输入栏自行清空。 */
export interface TurnChatBinding {
  history: TurnView['history'];
  input: string;
  blocked: boolean;
  canSend: boolean;
  canCancel: boolean;
  hint: string;
  revising: boolean;
  status?: string;
}

type ChatLine = ChatMessage & {
  floor?: { label: string; location: string; summary: string };
};

/** 仅提取显示字段。楼层原文、请求和操作明细都不交给旧档的消息工具。 */
export function turnChatMessages(
  history: TurnChatBinding['history'],
  filter: (text?: string) => string,
): ChatLine[] {
  const lines: ChatLine[] = [];
  history.forEach(({ id, kind, data, presentation }, turn) => {
    const input = filter(data.input);
    if (input) {
      lines.push({ id: 'input:' + id, role: 'user', content: input, timestamp: 0, turn });
    }
    lines.push({
      id,
      role: 'assistant',
      content: filter(data.text),
      timestamp: 0,
      turn,
      floor: {
        label: data.creation
          ? '角色创建'
          : turn === 0
            ? '序章'
            : '第 ' + turn + ' 楼' + (kind === 'local' ? ' · 本地行动' : ''),
        location: turnNarrativeText(filter(presentation?.location)),
        summary: turnNarrativeText(filter(presentation?.summary)),
      },
    });
  });
  return lines;
}
