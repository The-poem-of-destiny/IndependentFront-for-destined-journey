import type { TurnVisualProfile } from '@engine/turn/visual-profile';
import type { TurnView } from '@engine/turn/session';
import type { FloorNotice } from '@engine/turn/floor-notices';
import { row } from '@engine/turn/actions/shared';
import type { BeautifierRule, ChatMessage } from '@engine/types/types';
import type { NarrativeSegment } from '@engine/types/types-image';
import type { ComputedRef, InjectionKey } from 'vue';
import { extractStoryBeats } from '@engine/story/story-beats';
import { splitSceneImageSegments } from '@engine/image/image-segments';
import { turnNarrativeMarkup, turnNarrativeText } from './turn-narrative';

/** 原卡输入由会话持有，赠礼、重编、失败草稿等场景都不能由输入栏自行清空。 */
export interface TurnChatBinding {
  history: TurnView['history'];
  hasChildren?: boolean;
  input: string;
  blocked: boolean;
  canSend: boolean;
  canCancel: boolean;
  hint: string;
  revising: boolean;
  status?: string;
  rewrites?: Record<string, string>;
  generatedFloorId?: string;
  interactiveProgression?: boolean;
  draftProfiles?: Record<string, TurnVisualProfile>;
}

/** 同一会话的分节与楼层正文共用过滤后的美化规则。 */
export const turnChatRulesKey: InjectionKey<ComputedRef<BeautifierRule[] | undefined>> =
  Symbol('turn-chat-rules');

export type ChatLine = ChatMessage & {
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
  // 楼层模式的角色卡在 char_info 原位渲染，旧 enter 属性只保留分节作用。
  const { content, breaks } = extractStoryBeats(turnNarrativeMarkup(text, streaming));
  return { content, breaks, enters: [] };
}

/** 复制和配图只拿读者能看到的文字，不带插画意图或内部标记。 */
export function floorProse(content: string): string {
  return sceneImageProse(splitSceneImageSegments(content), true);
}

/** 正文组件已经做过插画分段，直接从同一组分段提取侧链文本。 */
export function sceneImageProse(segments: readonly NarrativeSegment[], floor: boolean): string {
  const text = segments.map((part) => (part.kind === 'text' ? part.text : '')).join('');
  return floor ? turnNarrativeText(text) : text.trim();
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
