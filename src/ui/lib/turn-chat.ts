import type { TurnVisualProfile } from '@engine/turn/visual-profile';
import type { TurnView } from '@engine/turn/session';
import type { FloorNotice } from '@engine/turn/floor-notices';
import { row } from '@engine/turn/actions/shared';
import type { BeautifierRule, ChatMessage } from '@engine/types/types';
import { extractStoryBeats } from '@engine/story/story-beats';
import { extractStoryBackgrounds, type StoryBackground } from '@engine/story/story-backgrounds';
import { splitSceneImageSegments } from '@engine/image/image-segments';
import { turnNarrativeMarkup, turnNarrativeText } from './turn-narrative';
import { floorDisplayProjector, type StoryEnvelope } from './floor-display';

/** 原卡输入由会话持有，赠礼、重编、失败草稿等场景都不能由输入栏自行清空。 */
export interface TurnChatBinding {
  history: TurnView['history'];
  /** 工坊卡片写入产生的本地回执不取代玩家正在阅读的正文。 */
  keepReadingStory?: boolean;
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
  draftParentId?: string;
  interactiveProgression?: boolean;
  draftProfiles?: Record<string, TurnVisualProfile>;
}

type ChatLine = ChatMessage & {
  localAction?: boolean;
  backgrounds?: readonly StoryBackground[];
  floor?: {
    envelope?: StoryEnvelope;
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
  return { ...extractStoryBackgrounds(content, breaks), enters: [] };
}

/** 复制和配图只拿读者能看到的文字，不带插画意图或内部标记。 */
export function floorProse(content: string): string {
  return turnNarrativeText(
    splitSceneImageSegments(content)
      .map((part) => (part.kind === 'text' ? part.text : ''))
      .join(''),
  );
}

/** 仅提取显示字段。楼层原文、请求和操作明细都不交给旧档的消息工具。 */
export function turnChatMessages(
  history: TurnChatBinding['history'],
  filter: (text?: string) => string,
  rewrites?: Record<string, string>,
  pluginNotices?: unknown,
  rules?: readonly BeautifierRule[],
): ChatLine[] {
  const lines: ChatLine[] = [];
  const plugins = pluginMessages(pluginNotices, filter);
  const project = floorDisplayProjector(rules);
  // 本地操作有气泡但不占对话深度。与聊天窗口、生成历史和可编辑的当前正文保持一致。
  let depth = 0;
  for (let turn = history.length - 1; turn >= 0; turn--) {
    const { id, kind, data, presentation } = history[turn];
    const input = filter(data.input);
    const timestamp = presentation?.createdAt ?? 0;
    const rewritten = rewrites?.[id];
    const hasRewrite = typeof rewritten === 'string' && !!rewritten.trim();
    const visible = filter(hasRewrite ? rewritten : data.text);
    const display = kind === 'story' && !hasRewrite ? project?.(data, depth, visible) : undefined;
    const { content, breaks, enters, backgrounds } = floorStory(display?.text ?? visible);
    lines.push({
      id,
      role: 'assistant',
      ...(kind === 'local' ? { localAction: true } : {}),
      content,
      ...(backgrounds.length ? { backgrounds } : {}),
      timestamp,
      ...(kind === 'story' ? { storyTurnStatus: 'accepted', stage: { breaks, enters } } : {}),
      turn,
      floor: {
        ...(display?.envelope ? { envelope: display.envelope } : {}),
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
    if (input) {
      lines.push({ id: 'input:' + id, role: 'user', content: input, timestamp, turn });
    }
    if (kind !== 'local') depth++;
    if (input) depth++;
  }
  return lines.reverse();
}
