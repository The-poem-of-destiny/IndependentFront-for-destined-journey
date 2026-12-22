import type { TurnView } from '@engine/turn/session';
import type { FloorNotice } from '@engine/turn/floor-notices';
import { row } from '@engine/turn/actions/shared';
import type { ChatMessage } from '@engine/types/types';
import { escapeHtmlBasic } from '@engine/story/beautifier';
import { extractStoryBeats } from '@engine/story/story-beats';
import { splitSceneImageSegments } from '@engine/image/image-segments';
import { rewriteParts, turnNarrativeMarkup, turnNarrativeText } from './turn-narrative';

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
  rewrites?: Record<string, string>;
  generatedFloorId?: string;
}

type ChatLine = ChatMessage & {
  floor?: {
    label: string;
    location: string;
    summary: string;
    changeCount?: number;
    notices: Notice[];
    clock: string;
  };
};
type Notice = FloorNotice & { timestamp?: number };

const labels: Record<FloorNotice['type'], string> = {
  char_gen: '新角色加入',
  character_update: '角色微调',
  item_gen: '新物品获得',
  item_update: '物品变动',
  quest_update: '任务进度',
  combat: '战斗结果',
  plugin_note: '插件通知',
};
export function noticeLabel(notice: FloorNotice) {
  return labels[notice.type] + ' · ' + notice.name;
}

/** 插件可见告知挂在写入时的楼层。通知与一次性提示分离，重进、回退和消费提示均不重复插入。 */
function pluginMessages(source: unknown, filter: (text?: string) => string) {
  const messages = new Map<string, Notice[]>();
  const seen = new Set<string>();
  if (!Array.isArray(source)) return messages;
  for (const value of source) {
    const { id, floorId, pluginName, text, visible, createdAt } = row(value);
    if (
      visible !== true ||
      typeof id !== 'string' ||
      seen.has(id) ||
      typeof floorId !== 'string' ||
      typeof pluginName !== 'string' ||
      typeof text !== 'string'
    )
      continue;
    const detail = filter(text).trim();
    if (!detail) continue;
    seen.add(id);
    const list = messages.get(floorId) ?? [];
    list.push({
      type: 'plugin_note',
      name: filter(pluginName),
      details: [detail],
      timestamp:
        typeof createdAt === 'number' && Number.isFinite(createdAt) ? createdAt : undefined,
    });
    messages.set(floorId, list);
  }
  return messages;
}

export function floorStory(text: string, streaming = false) {
  return extractStoryBeats(turnNarrativeMarkup(text, streaming));
}

/** 复制和配图只拿读者能看到的文字，不带插画意图或内部标记。 */
export function floorProse(content: string): string {
  return turnNarrativeText(
    splitSceneImageSegments(content)
      .map((part) => (part.kind === 'text' ? part.text : ''))
      .join(''),
  );
}

/** 一次请求处理整楼。只替换原来的可见叙述，模型返回的卡片、插画和分节一律不接纳。 */
export function floorRewritePlan(source: string) {
  const { markup, slots } = rewriteParts(source);
  if (!slots.length) throw new Error('这条消息没有可润色的正文');
  const numbered = slots.length > 1;
  const heading = (index: number) => '【第' + (index + 1) + '段】';
  const system =
    '请润色以下故事正文，保留人物、视角、事实和事件顺序。不要续写或输出解释、思考、变量操作及代码。仅返回润色后的中文正文。' +
    (numbered
      ? '每段开头的【第几段】编号必须原样保留，按顺序逐段返回，不要漏段、合并或拆段。'
      : '');
  const input = slots.map(({ text }, i) => (numbered ? heading(i) + '\n' : '') + text).join('\n\n');
  function restore(response: string) {
    const body = rewriteParts(response)
      .slots.map((slot) => slot.text)
      .join('\n');
    if (!body) throw new Error('没有收到可展示的正文');
    const parts = numbered ? body.split(/(【第\d+段】)/) : ['', '', body];
    if (parts[0].trim() || parts.length !== 1 + slots.length * 2)
      throw new Error('润色结果的分段不完整，已保留原文');
    let result = '';
    let cursor = 0;
    for (const [i, slot] of slots.entries()) {
      const text = parts[i * 2 + 2].trim();
      if (!text || (numbered && parts[i * 2 + 1] !== heading(i)))
        throw new Error('润色结果的分段不完整，已保留原文');
      // 可见实体已解码，不能让模型写进下一次显示时会生效的新标记。
      result += markup.slice(cursor, slot.start) + escapeHtmlBasic(text);
      cursor = slot.end;
    }
    return result + markup.slice(cursor);
  }
  return { system, input, restore };
}

/** 仅提取显示字段。楼层原文、请求和操作明细都不交给旧档的消息工具。 */
export function turnChatMessages(
  history: TurnChatBinding['history'],
  filter: (text?: string) => string,
  rewrites?: Record<string, string>,
  pluginNotices?: unknown,
): ChatLine[] {
  const lines: ChatLine[] = [];
  const plugins = pluginMessages(pluginNotices, filter);
  history.forEach(({ id, kind, data, presentation }, turn) => {
    const input = filter(data.input);
    const timestamp = presentation?.createdAt ?? 0;
    if (input) {
      lines.push({ id: 'input:' + id, role: 'user', content: input, timestamp, turn });
    }
    const rewritten = rewrites?.[id];
    const hasRewrite = typeof rewritten === 'string' && !!rewritten.trim();
    const { content, breaks, enters } = floorStory(filter(hasRewrite ? rewritten : data.text));
    lines.push({
      id,
      role: 'assistant',
      content,
      timestamp,
      ...(kind === 'story' ? { storyTurnStatus: 'accepted', stage: { breaks, enters } } : {}),
      ...(hasRewrite ? { preRewriteContent: floorStory(filter(data.text)).content } : {}),
      turn,
      floor: {
        label: data.creation
          ? '角色创建'
          : turn === 0
            ? '序章'
            : '第 ' + turn + ' 楼' + (kind === 'local' ? ' · 本地行动' : ''),
        location: turnNarrativeText(filter(presentation?.location)),
        summary: turnNarrativeText(filter(presentation?.summary)),
        clock: turnNarrativeText(filter(presentation?.clock)),
        notices: [
          ...(presentation?.notices ?? [])
            .map(({ type, name, details }) => ({
              type,
              name: filter(name),
              timestamp,
              details: details.map((detail) => turnNarrativeText(filter(detail))).filter(Boolean),
            }))
            .filter((notice) => notice.name && notice.details.length),
          ...(plugins.get(id) ?? []),
        ],
        changeCount: presentation?.changeCount,
      },
    });
  });
  return lines;
}
