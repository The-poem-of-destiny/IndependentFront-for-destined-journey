<script setup lang="ts">
import { clampRating, effectiveMaxRating } from '@engine/image/image-prompt';
import { ref, shallowRef, provide, computed, watch, nextTick, onMounted, onUnmounted } from 'vue';
import { turnEntranceKey, type EntranceSelection, type SceneCast } from '@ui/lib/turn-entrance';
import { lookupVisualProfile } from '@engine/turn/visual-profile';
import CharacterViewerModal from './CharacterViewerModal.vue';
import TurnEntranceStage from './TurnEntranceStage.vue';
import { entranceCards, useTurnEntrances } from '../../composables/useTurnEntrances';
import { useNovelCast, type NovelMember } from '../../composables/useNovelCast';
import InputBar from './InputBar.vue';
import { useNsfwText } from '@ui/composables/useNsfwText';
import { floorRenderableRules, useBeautify } from '@ui/composables/useBeautify';
import {
  floorProse,
  floorStory,
  turnChatMessages,
  noticeLabel,
  type TurnChatBinding,
} from '@ui/lib/turn-chat';
import { useFloorUI } from '@ui/lib/floor-ui';
import { useWorkshopCards } from '@ui/lib/workshop-cards';
import { currentWorkshopPage } from '@ui/lib/workshop-pages';
import {
  alignFloorScroll,
  nearChatEnd,
  rememberFloorScroll,
  restoreFloorScroll,
} from '@ui/lib/floor-scroll';
import { floorCharacters } from '@ui/lib/floor-characters';
import type { AgentActivityRun, ChatMessage, SystemEvent } from '@engine/types/types';
import { isDirectMode } from '@engine/story/generation-mode';
import { WORKSHOP_RULE_ID_PREFIX } from '@engine/workshop/workshop-types';
import { escapeHtml } from '@engine/story/beautifier';
import { resolveStoryStage } from '@engine/story/story-beats';
import { splitSceneImageSegments } from '@engine/image/image-segments';
import { getMapPack } from '@engine/map/map-runtime';
import { useSettingsStore } from '../../stores/settings-store';
import { useGameStore, type TimelineRestoreResult } from '../../stores/game-store';
import { confirmDialog } from '../../lib/confirm-dialog';
import { activityRunSideTaskLabel } from '../../lib/agent-activity';
import {
  findUnfinishedTurn,
  groupDiscardedAttempts,
  isDiscardedAttempt,
} from '../../lib/turn-recovery';
import TurnRecoveryPanel from './TurnRecoveryPanel.vue';
import { useUIStore } from '../../stores/ui-store';
import { useSceneImageStore } from '../../stores/scene-image-store';
import { isSceneImageGenerationPaused } from '../../lib/scene-image-availability';
import { computeConversationalDepths } from '../../lib/chat-depth';
import { isPlaytestFeedbackVisible } from '../../lib/playtest-client';
import type { PlaytestExcerpt } from '@engine/types/types-playtest';
import { useFxEnabled } from '../../lib/fx-gate';
import {
  buildNameIndex,
  collectKnownNames,
  findFirstMentions,
  type NameIndex,
} from '../../lib/narrative-names';
import { useFreshMessages } from '../../composables/useFreshMessages';
import { useMessageKeyedCache } from '../../composables/useMessageKeyedCache';
import {
  useStagedPlayback,
  type PlaybackRecord,
  type StageTarget,
  type StreamingStageSnapshot,
} from '../../composables/useStagedPlayback';
import { resolveEntrances, type StageRosterEntry } from '../../lib/stage-entrance';
import type { StagePlaybackView } from '../../lib/stage-playback';
import { hasOpenDialog } from '../../lib/modal-focus';
import StagedNarrative from './StagedNarrative.vue';
import NovelReader from './NovelReader.vue';
import { useNovelReading } from '../../composables/useNovelReading';
import StateUpdateBlock from './StateUpdateBlock.vue';
import { shouldShowUpdateBlock } from './state-update-view';
import StageControls from './StageControls.vue';
import AppButton from '../shared/AppButton.vue';
import BeautifiedNarrative from './BeautifiedNarrative.vue';
import BeautifierFrame from './BeautifierFrame.vue';
import WorkshopUserMessage from './WorkshopUserMessage.vue';
import TurnActivityLedger from './TurnActivityLedger.vue';
import {
  isForegroundSavingMemory,
  presentArchiveRefinementState,
} from '../../lib/story-archive-status';
import CraftSystemCard from './cards/CraftSystemCard.vue';
import CharGenSystemCard from './cards/CharGenSystemCard.vue';
import CombatSystemCard from './cards/CombatSystemCard.vue';
import ItemSystemCard from './cards/ItemSystemCard.vue';
import SystemNotifBar from './cards/SystemNotifBar.vue';
import type { Component } from 'vue';

const CARD_COMPONENTS: Record<string, Component> = {
  craft: CraftSystemCard,
  char_gen: CharGenSystemCard,
  combat: CombatSystemCard,
  item_gen: ItemSystemCard,
};

const props = defineProps<{
  messages?: ChatMessage[];
  turn?: TurnChatBinding;
  isGenerating?: boolean;
  systemEventsVisible?: boolean;
  systemEventFilters?: Record<string, boolean>;
  streamingText?: string;
  /** 流式分节快照（交互式推进）：只在直出模式有值，见 GamePage 的 streamingStage */
  streamingStage?: StreamingStageSnapshot | null;
}>();

const emit = defineEmits<{
  'update:input': [value: string];
  send: [content: string];
  'select-option': [text: string];
  stop: [];
  'retry-turn': [messageId: string];
  'edit-reply': [];
  'open-menu': [];
  'scene-entrance': [name: string];
  /** 实机测试「反馈这一段」：宿主打开反馈表单，excerpt 是候选（玩家勾选才会附带） */
  feedback: [payload: { messageId: string; turn?: number; excerpt: PlaytestExcerpt }];
}>();

const settings = useSettingsStore();
const s = settings.settings;
const game = useGameStore();
const floor = useFloorUI();
const workshopCards = useWorkshopCards();
const roster = computed(() =>
  props.turn
    ? floor?.active
      ? floorCharacters(floor.active, floor.creation, undefined, floor.notes).characters
      : []
    : (game.characters ?? []),
);
const ui = useUIStore();
const sceneImages = useSceneImageStore();

const container = ref<HTMLDivElement>();
const inputBar = ref<InstanceType<typeof InputBar>>();
const novel = computed(() => !!props.turn && s.readingMode === 'novel');
const reader = ref<InstanceType<typeof NovelReader>>();
const entranceStage = ref<InstanceType<typeof TurnEntranceStage>>();
const writing = ref(false);
const filter = useNsfwText();
// 单独依赖 history，原卡的按键、赠礼、流式帧均不重新投影整段历史。
const history = computed(() => props.turn?.history);
const selectedEntrance = shallowRef<EntranceSelection>();
const visualProfiles = computed(
  () => new Map(history.value?.map((entry) => [entry.id, entry.presentation?.visualProfiles])),
);
provide(turnEntranceKey, {
  arrive: (card, id, play) => arrive(card, id, play),
  profileFor(id, name) {
    const origin = novel.value ? (cast.value.origins.get(name) ?? id) : id;
    return lookupVisualProfile(
      origin ? visualProfiles.value.get(origin) : props.turn?.draftProfiles,
      name,
    );
  },
  open(selection) {
    stopFastForward();
    // 编年史的原文按整楼保存，读完前不要透出本楼后续段落。
    const unread = firstUnread.value;
    const current =
      novel.value && !book.atEdge && !book.source?.draft ? readingMessage.value?.turn : undefined;
    const end = unread?.turn ?? history.value?.length;
    selectedEntrance.value = {
      ...selection,
      chronicleEnd: current === undefined ? end : Math.min(current, end ?? current),
    };
  },
});
watch(
  () => history.value,
  (next, prev) => {
    if (!selectedEntrance.value) return;
    if (next?.[0]?.saveId !== prev?.[0]?.saveId) {
      selectedEntrance.value = undefined;
      return;
    }
    const prevHeadId = prev?.[prev.length - 1]?.id;
    // 同档前进（含草稿交接）保留已打开的角色卡；仅当分支 checkout（旧头不在当前历史链）时清空。
    if (prevHeadId && !next?.some((entry) => entry.id === prevHeadId)) {
      selectedEntrance.value = undefined;
    }
  },
);
const rewrites = computed(() => props.turn?.rewrites);
const { getBeautifierRules, isBeautifierEnabled } = useBeautify(floor);
// 扣物、手动编辑等本地操作产生的记录不是模型回复，不应二次触发工坊卡片。
const localRules = computed(() =>
  getBeautifierRules().filter((rule) => !rule.id.startsWith(WORKSHOP_RULE_ID_PREFIX)),
);
const stageRules = computed(() =>
  isBeautifierEnabled()
    ? floorRenderableRules(
        getBeautifierRules(),
        workshopCards?.interactive.value,
        workshopCards?.cards.value,
      )
    : undefined,
);
const workshopPage = computed(() =>
  history.value && stageRules.value && workshopCards
    ? currentWorkshopPage(
        history.value,
        stageRules.value,
        workshopCards.cards.value,
        filter,
        rewrites.value,
      )
    : undefined,
);
const renderMessages = computed<ReturnType<typeof turnChatMessages>>(() =>
  history.value
    ? turnChatMessages(
        history.value,
        filter,
        rewrites.value,
        floor?.notes?.pluginNotices,
        stageRules.value,
      )
    : (props.messages ?? []),
);
const draftStory = computed(() =>
  props.turn && props.streamingText ? floorStory(filter(props.streamingText), true) : undefined,
);
const preview = computed(() => (props.turn ? draftStory.value?.content : props.streamingText));
const previewStage = computed(() => {
  if (!props.turn) return props.streamingStage;
  const story = draftStory.value;
  return story
    ? { breaks: story.breaks, enters: story.enters, backgrounds: story.backgrounds, closed: false }
    : undefined;
});
const expandedIds = ref<Record<string, boolean>>({});
const pinnedToBottom = ref(true);
const messageDepths = computed(() => computeConversationalDepths(renderMessages.value));
const activityRunsByMessage = computed(() => {
  const grouped = new Map<string, AgentActivityRun[]>();
  if (props.turn) return grouped;
  for (const run of game.agentActivityRuns ?? []) {
    if (!run.sourceMessageId) continue;
    const runs = grouped.get(run.sourceMessageId);
    if (runs) runs.push(run);
    else grouped.set(run.sourceMessageId, [run]);
  }
  return grouped;
});

/** 滚到底部（进存档 / 新消息 / 快照回退时调用）。nextTick 等本轮 DOM 落定。 */
let releaseScroll: (() => void) | undefined;
function scrollToBottom() {
  releaseScroll?.();
  pinnedToBottom.value = true;
  nextTick(() => {
    const el = container.value;
    if (el) el.scrollTop = el.scrollHeight;
  });
}

// 只滚动正文栏；定位有输入的楼层时，先让玩家行动出现在视口里。
function scrollToFloor(index: number) {
  if (!Number.isInteger(index) || index < 0) return;
  nextTick(() => {
    const el = container.value;
    const target = el?.querySelector<HTMLElement>(
      '[data-floor-input="' + index + '"], [data-floor="' + index + '"]',
    );
    if (!el || !target) return;
    const padding = parseFloat(getComputedStyle(el).paddingTop) || 0;
    releaseScroll?.();
    releaseScroll = alignFloorScroll(el, target, padding);
    handleChatScroll();
  });
}

function revealComposer() {
  if (!novel.value) return;
  pauseReading();
  reader.value?.restore();
  writing.value = true;
  nextTick(() => inputBar.value?.autoResize());
}

function focusInput() {
  // “直接发送”也会在下一拍请求焦点，不能因此把已收起的行动栏重新展开。
  if (novel.value && props.turn?.canCancel) return;
  revealComposer();
  nextTick(() => inputBar.value?.focusInput());
}

function openOptions() {
  revealComposer();
  nextTick(() => inputBar.value?.expandOptions());
}

function dismissNovel() {
  if (!novel.value) return false;
  if (reader.value?.restore()) return true;
  if (!writing.value) return false;
  if (!inputBar.value?.collapseOptions()) writing.value = false;
  return true;
}

function locateInHistory(index: number) {
  if (!novel.value) return scrollToFloor(index);
  s.readingMode = 'scroll';
  // 让显式楼层定位晚于切换排版时的滚动位置恢复。
  nextTick(() => scrollToFloor(index));
}

function locateLastFloor() {
  if (novel.value) return;
  if (history.value?.length) scrollToFloor(history.value.length - 1);
  else scrollToBottom();
}

// 同一楼的后台刷新不抢走阅读位置；切到同深度的另一条分支也必须定位。
const head = computed(() => history.value?.[history.value.length - 1]);
watch([() => head.value?.saveId, () => head.value?.id], locateLastFloor);
watch(
  () => props.turn?.canCancel,
  (canCancel) => {
    if (canCancel) {
      writing.value = false;
      scrollToBottom();
    }
  },
);

// 新消息是 `messages.value.push` —— 数组原地变更，只有 length 会变，靠它触发。
watch(
  () => (props.turn ? undefined : props.messages?.length),
  () => scrollToBottom(),
);

// 载入存档 / 快照回退是 `messages.value = await getMessages(...)` —— 整体换数组，
// **长度可能完全不变**（回到同一轮），length watcher 不会触发，必须盯数组引用。
watch(
  () => (props.turn ? undefined : props.messages),
  () => scrollToBottom(),
);

watch(
  () => props.streamingText,
  (text) => {
    // 原卡落盘后由楼层定位接管，清空预览时不能再次把长正文滚到末尾。
    if (props.turn && !text) return;
    handleNarrativeResize();
  },
);

function formatTime(ts?: number): string {
  if (!ts) return '';
  const d = new Date(ts);
  return d.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
}

function messageDepth(id: string): number {
  return messageDepths.value.get(id) ?? 0;
}

function toggleExpand(id: string) {
  if (expandedIds.value[id]) {
    collapseCard(id);
  } else {
    expandedIds.value = { ...expandedIds.value, [id]: true };
  }
}

function collapseCard(id: string) {
  // 整体替换对象确保 Vue 3 响应式追踪
  const next: Record<string, boolean> = {};
  for (const key of Object.keys(expandedIds.value)) {
    if (key !== id) next[key] = expandedIds.value[key];
  }
  expandedIds.value = next;
}

function isComplexEvent(type: string): boolean {
  return type === 'craft' || type === 'char_gen' || type === 'combat' || type === 'item_gen';
}

/** 该系统事件是否应该显示 */
function isEventVisible(ev: Pick<SystemEvent, 'type'>): boolean {
  if (props.turn ? props.systemEventsVisible === false : !props.systemEventsVisible) return false;
  if (props.systemEventFilters && ev.type in props.systemEventFilters) {
    return props.systemEventFilters[ev.type];
  }
  return true; // 未知类型默认显示
}

function eventIconClass(type: string): string {
  const icons: Record<string, string> = {
    craft: 'fa-solid fa-hammer',
    char_gen: 'fa-solid fa-user-plus',
    item_gen: 'fa-solid fa-gift',
    combat: 'fa-solid fa-swords' /* Font Awesome 6 pro — 降级为 fa-hand-fist */,
    character_update: 'fa-solid fa-arrow-trend-up',
    item_update: 'fa-solid fa-boxes-stacked',
    quest_update: 'fa-solid fa-list-check',
    plugin_note: 'fa-solid fa-puzzle-piece',
  };
  return icons[type] ?? 'fa-solid fa-circle-info';
}

function handleChatScroll() {
  const el = container.value;
  if (!el) return;
  pinnedToBottom.value = nearChatEnd(el);
  closeCtxMenu();
}

function handleNarrativeResize() {
  if (!pinnedToBottom.value) return;
  nextTick(() => {
    const el = container.value;
    if (el) el.scrollTop = el.scrollHeight;
  });
}

// ===== 特效层（动效 v1）：新消息浮现 / 名字初次登场 / 回合印记 =====
/**
 * 🔴 闸门关闭时这一节对模板零影响：`revealFor` 回 off、`mentionsFor` 回 undefined、
 *    不渲染印记、不加 `bubble-row-settled` —— 输出与改造前相同。
 *
 * 流式 → 提交的交接：草稿（`streamingText` 那一行）与正式消息是**两个不同的组件实例**。
 * 草稿在提交前就被清空、那一行随之卸载；正式消息随后 push 进数组。`useFreshMessages`
 * 记住它这一代生成流式过，于是正式消息不再浮现（`reveal = off`），也不重播
 * `.bubble-row` 的 msg-enter —— 读者刚在草稿里看完这些字，提交只是静默换成正式版。
 */
const fxEnabled = useFxEnabled();
// 楼层切换、手动修正也会占用 busy，只有实际经过请求阶段的一轮需要演出。
const generatingStory = ref(false);
watch(
  [() => props.isGenerating, () => props.turn?.canCancel, () => !!preview.value],
  ([busy, canCancel, hasPreview]) => {
    generatingStory.value =
      !!busy && (!props.turn || !!canCancel || hasPreview || generatingStory.value);
  },
  { immediate: true, flush: 'sync' },
);
const freshMessages = useFreshMessages({
  messages: () => renderMessages.value,
  floorSaveId: () => head.value?.saveId,
  isGenerating: () => generatingStory.value,
  streamingText: () => preview.value,
});

// 切回原版时已读气泡不要重新从下方浮入，否则定位时会把动画位移也算进去。
let restoredIds = new Set<string>();

/** 新消息怎么浮现：整条一次到达 → once；流式过 / 历史 → off */
function revealFor(msg: ChatMessage): 'off' | 'once' {
  if (restoredIds.has(msg.id) || !fxEnabled.value || !freshMessages.isFresh(msg.id)) return 'off';
  return freshMessages.wasStreamed(msg.id) ? 'off' : 'once';
}

function skipsEnter(msg: ChatMessage): boolean {
  return restoredIds.has(msg.id) || (fxEnabled.value && freshMessages.wasStreamed(msg.id));
}

/**
 * 「名字初次登场」只算一次、只给新消息，按 id 缓存在本组件实例里（会话内，不落库）。
 * 已知名单与早先正文都在**第一次**判定时现取 —— 新消息很少，历史一条都不碰。
 * 消息被移除（回退 / 切档 / 整体换数组）时随之清掉，见 useMessageKeyedCache。
 */
const mentionCache = useMessageKeyedCache<{ names: readonly string[]; index: NameIndex } | null>(
  () => renderMessages.value,
);

function mentionsFor(msg: ChatMessage): { names: readonly string[]; index: NameIndex } | undefined {
  if (!fxEnabled.value || !freshMessages.isFresh(msg.id)) return undefined;
  let cached = mentionCache.get(msg.id);
  if (cached === undefined) {
    const list = renderMessages.value;
    const at = list.findIndex((m) => m.id === msg.id);
    const names = collectKnownNames({
      characters: roster.value,
      mapTileNames: getMapPack().tiles.map((tile) => tile.name),
    });
    const index = buildNameIndex(names);
    const earlier = list.slice(0, at < 0 ? list.length : at).map((m) => m.content);
    const found = findFirstMentions(msg.content, index, earlier);
    cached = found.length > 0 ? { names: found, index } : null;
    mentionCache.set(msg.id, cached);
  }
  return cached ?? undefined;
}

// ===== 逐节演出（交互式推进 T6）=====
/**
 * 楼层模式跟随本轮预设的 beat 条目。旧版直出自带分节协议。
 * 进度簿在 useStagedPlayback，只演本次会话新到的正文。
 */
const stagedEnabled = () =>
  props.turn ? props.turn.interactiveProgression === true : isDirectMode(game.generationMode);
const staged = useStagedPlayback({
  enabled: stagedEnabled,
  floorRules: () => stageRules.value,
  messageDepth,
  messages: () => renderMessages.value,
  isGenerating: () => !!props.isGenerating,
  streamingText: () => preview.value,
  streamingStage: () => previewStage.value,
  fresh: freshMessages,
});
const { draftView, draftEpoch, holdOptions: holdStageOptions } = staged;
const firstUnread = computed(() => {
  if (!staged.active.value) return;
  return renderMessages.value.find(
    (m) => m.role === 'assistant' && staged.viewFor(m)?.finished === false,
  );
});

/** 草稿行走演出：开关开、正在生成、草稿里有正文（流结束清预览后仍保留，直到正式消息领走） */
const stagedDraft = computed<PlaybackRecord | null>(() => {
  const record = staged.draft.value;
  if (!stagedEnabled() || !props.isGenerating || record === null) return null;
  return record.state.input.content.trim().length > 0 ? record : null;
});

// 楼层落盘时 history 可以先于 busy / preview 更新。推进草稿一旦交接，
// 不能再以无分节的流式预览覆盖正式楼层。
const plainPreview = computed(() =>
  props.isGenerating && (!props.turn || !stagedEnabled()) && !stagedDraft.value
    ? preview.value
    : undefined,
);

const readingMessage = computed(() => {
  if (!novel.value) return;
  const target = staged.active.value?.target;
  const list = renderMessages.value;
  if (target?.kind === 'message') return list.find((msg) => msg.id === target.id);
  // 卡片保存后只更新当前状态。保留原正文页码和交互入口，操作回执仍在聊天中可见。
  let index = list.length - 1;
  if (props.turn?.keepReadingStory) {
    while (index > 0 && (list[index].localAction || list[index].role === 'user')) index--;
  }
  return list[index];
});

const book = useNovelReading({
  source() {
    if (!novel.value) return null;
    const saveId = head.value?.saveId ?? '';
    const draft = stagedDraft.value;
    if (draft || plainPreview.value) {
      return {
        id: 'draft:' + draftEpoch.value,
        saveId,
        content: draft?.state.input.content ?? plainPreview.value ?? '',
        backgrounds: draft ? draft.state.input.backgrounds : draftStory.value?.backgrounds,
        depth: 0,
        view: draft ? draftView.value : null,
        draft: true,
        streaming: !draft,
        handoff: false,
      };
    }
    const msg = readingMessage.value;
    if (!msg) return null;
    return {
      id: msg.id,
      saveId,
      content: msg.content,
      backgrounds: msg.backgrounds,
      workshop: msg.localAction
        ? undefined
        : {
            cards: workshopCards,
            envelope: msg.floor?.envelope,
            pages: workshopPage.value?.id === msg.id ? workshopPage.value.matches : undefined,
          },
      depth: messageDepth(msg.id),
      view: stagedViewOf(msg),
      draft: false,
      streaming: false,
      handoff: freshMessages.wasStreamed(msg.id),
    };
  },
  rules: () =>
    readingMessage.value?.localAction && !stagedDraft.value && !plainPreview.value
      ? stageRules.value?.filter((rule) => !rule.id.startsWith(WORKSHOP_RULE_ID_PREFIX))
      : stageRules.value,
  showImage: (occurrence) =>
    s.imageGenMode !== 'off' ||
    !!sceneImages
      .byMessage(readingMessage.value?.id ?? '')
      .some((image) => image.anchorKind === 'marker' && image.occurrence === occurrence),
  advance: advanceStage,
  skip: () => skipStage(),
});
const holdOptions = computed(() => holdStageOptions.value || (novel.value && !book.atEdge));

function stagedViewOf(msg: ChatMessage): StagePlaybackView | null {
  return staged.viewFor(msg);
}

/**
 * 本楼状态更新块的显示时机（§12.4）：与行动选项相同 —— 逐节演出放完才出现；
 * 流式期间消息还是 pending，`shouldShowUpdateBlock` 本身就不放行。
 */
function showsUpdateBlock(msg: ChatMessage): boolean {
  const view = stagedViewOf(msg);
  return shouldShowUpdateBlock(msg, !view || view.finished);
}

function stagedSettledEnd(msg: ChatMessage): number {
  return staged.recordFor(msg)?.settledEnd ?? 0;
}

/** 登场名册条目：名字 + 别名 */
function rosterEntryOf(character: { name: string; aliases?: string[] }): StageRosterEntry {
  return { name: character.name, aliases: character.aliases };
}

/**
 * 开楼时的名册（草稿用）：生成开始那一刻的全部角色。sync —— 赶在本回合任何建档之前拍下。
 * 正式消息不用它：按 `introducedBy === 回合键` 把本楼新建的角色分出来（direct-output 的 add_character）。
 */
let generationRoster: StageRosterEntry[] | null = null;
watch(
  () => !!props.isGenerating,
  (generating, was) => {
    if (generating && !was) generationRoster = roster.value.map(rosterEntryOf);
  },
  { flush: 'sync' },
);

/** 本条消息的登场名册：开楼名册 + 本楼新建（正式消息按 `introducedBy === 回合键` 分） */
function entranceRosters(msg: ChatMessage | null): {
  roster: StageRosterEntry[];
  created: StageRosterEntry[];
} {
  const characters = roster.value;
  if (!msg) return { roster: generationRoster ?? characters.map(rosterEntryOf), created: [] };
  const key = msg.storyTurnKey ?? msg.id;
  return {
    roster: characters.filter((c) => c.introducedBy !== key).map(rosterEntryOf),
    created: characters.filter((c) => c.introducedBy === key).map(rosterEntryOf),
  };
}

/** 一个登场名连同名册里同一人物的全部名字（播出时钉住，之后靠它认人、去重） */
function entranceNamesOf(name: string): string[] {
  const owner = roster.value.find((c) => c.name === name || (c.aliases ?? []).includes(name));
  return [...new Set([name, ...(owner ? [owner.name, ...(owner.aliases ?? [])] : [])])];
}

/** 已钉住的登场卡当前该在哪一节：先认 enter 标记，再认名字首现，都没有就留在原处 */
function locatePinned(
  names: readonly string[],
  fallback: number,
  enters: readonly { name: string; at: number }[],
  sections: StagePlaybackView['sections'],
): number {
  const mark = enters.find((enter) => names.includes(enter.name.trim()));
  if (mark) {
    const hit = sections.find((s) => mark.at >= s.start && mark.at < s.end);
    return hit ? hit.index : sections.length - 1;
  }
  const mention = sections.find((s) => names.some((name) => s.text.includes(name)));
  return mention ? mention.index : Math.min(fallback, sections.length - 1);
}

interface StageEntrances {
  /** 节序号 → 该节之前登场的人物 */
  bySection: ReadonlyMap<number, readonly string[]>;
  /** 早先已经演过的名字（卡片换位重挂时静态显示） */
  still: ReadonlySet<string>;
}

/**
 * 已放出各节的登场卡 ——「演过就不再撤回」：
 *
 * - 已播出的卡钉在账本里（播出时的名字 + 同一人物的别名），之后无论名册回读、接纳状态、
 *   是否在生成都保持显示；位置每次按当前的节重新定位（临时段落换模型断点、润色挪节起点都跟着走）；
 * - 还没演的按现规则判定（名字不在开楼名册里就演，不拿新建名单过滤），且只在所在节是上次判定
 *   之后才放出的时候演 ——「已读过就不演」；
 * - 草稿交接时账本随记录带走。
 */
function entrancesFor(
  record: PlaybackRecord,
  view: StagePlaybackView,
  msg: ChatMessage | null,
): StageEntrances {
  const book = record.entrances;
  const still = new Set(book.pinned.keys());
  const sections = view.sections;
  const enters = msg ? resolveStoryStage(msg.content, msg.stage).enters : record.state.input.enters;
  const bySection = new Map<number, string[]>();
  const place = (index: number, name: string) => {
    if (index < 0 || index >= view.revealedCount) return;
    bySection.set(index, [...(bySection.get(index) ?? []), name]);
  };

  const taken = new Set<string>();
  for (const [name, entry] of book.pinned) {
    if (sections.length === 0) break;
    entry.section = locatePinned(entry.names, entry.section, enters, sections);
    for (const n of entry.names) taken.add(n);
    place(entry.section, name);
  }

  const { roster, created } = entranceRosters(msg);
  for (const entrance of resolveEntrances(enters, roster, created, sections)) {
    const names = entranceNamesOf(entrance.name);
    if (names.some((n) => taken.has(n))) continue;
    const section = sections[entrance.sectionIndex];
    if (entrance.sectionIndex >= view.revealedCount || section.start < book.evaluatedEnd) continue;
    book.pinned.set(entrance.name, { names, section: entrance.sectionIndex });
    for (const n of names) taken.add(n);
    place(entrance.sectionIndex, entrance.name);
  }

  book.evaluatedEnd = Math.max(book.evaluatedEnd, view.visibleEnd);
  return { bySection, still };
}

const NO_ENTRANCES: StageEntrances = { bySection: new Map(), still: new Set() };

/**
 * 同一份输入在多次渲染里只判定一次：判定会写账本，再判一次会把刚演的名字当成「早先演过」，
 * 卡片就不画了。输入 = 视图 + 名册（store 可能原地 push，连长度一起比）。
 */
const entranceCache = new WeakMap<
  PlaybackRecord,
  { view: StagePlaybackView; characters: unknown; count: number; result: StageEntrances }
>();

function messageEntrances(msg: ChatMessage): StageEntrances {
  if (props.turn) return NO_ENTRANCES;
  const record = staged.recordFor(msg);
  const view = staged.viewFor(msg);
  if (!record || !view) return NO_ENTRANCES;
  const characters = roster.value;
  const count = characters?.length ?? 0;
  const hit = entranceCache.get(record);
  if (hit && hit.view === view && hit.characters === characters && hit.count === count) {
    return hit.result;
  }
  const result = entrancesFor(record, view, msg);
  entranceCache.set(record, { view, characters, count, result });
  return result;
}

const draftEntrances = computed<StageEntrances>(() => {
  if (props.turn) return NO_ENTRANCES;
  const record = stagedDraft.value;
  const view = draftView.value;
  return record && view ? entrancesFor(record, view, null) : NO_ENTRANCES;
});

function advanceStage(): boolean {
  const advanced = staged.advance();
  if (advanced) handleNarrativeResize();
  return advanced;
}

function skipStage(target?: StageTarget) {
  stopFastForward();
  skipEntrances();
  staged.skipAll(target);
  handleNarrativeResize();
}

/** 发送新输入：先把还在演的全部放完，再交给 GamePage */
function sendInput(content: string) {
  stopFastForward();
  staged.skipEverything();
  emit('send', content);
}

// ---- 快进：按住 Ctrl，或点小条上的「快进」 ----
const FAST_FORWARD_MS = 220;
const fastForwarding = ref<'key' | 'button' | null>(null);
const {
  arrive,
  current: entrance,
  messageId: entranceId,
  skip: skipEntrances,
  cardsOf,
  replay,
  handoffId,
} = useTurnEntrances({
  enabled: () => !!props.turn && (novel.value || stagedEnabled()),
  generating: generatingStory,
  novel,
  book,
  messages: () => renderMessages.value,
  fresh: freshMessages,
  fast: () => !!fastForwarding.value,
});
const { cast, active: activeMember } = useNovelCast({
  book,
  roster,
  cardsOf,
  messages: () => renderMessages.value,
  parent: () => props.turn?.draftParentId,
  handoffId,
});
// 场景栏在正文外。先用当前已揭晓的卡片补足未入册人物，入库后由真实人物接管。
const stagedFragment = computed(() => {
  if (novel.value || !props.turn?.interactiveProgression) return;
  if (stagedDraft.value)
    return stagedDraft.value.state.input.content.slice(0, draftView.value?.visibleEnd ?? 0);
  const msg = firstUnread.value;
  return msg?.content.slice(0, stagedViewOf(msg)?.visibleEnd ?? 0);
});
const visibleCards = computed(() => entranceCards(stagedFragment.value ?? ''));
const sceneCast = computed<SceneCast | undefined>(() => {
  if (novel.value || !props.turn?.interactiveProgression) return;
  const draft = stagedDraft.value;
  const msg = draft
    ? undefined
    : (firstUnread.value ?? renderMessages.value[renderMessages.value.length - 1]);
  const all = msg && cardsOf(msg);
  const visible = stagedFragment.value === undefined ? all : visibleCards.value;
  if (!all?.size && !visible?.size) return;
  const pending = new Set(all?.keys());
  const arrivals = new Map<string, EntranceSelection>();
  const profiles = msg ? visualProfiles.value.get(msg.id) : props.turn.draftProfiles;
  for (const [name, card] of visible ?? []) {
    pending.delete(name);
    if (roster.value.some((person) => person.name === name)) continue;
    arrivals.set(name, {
      card,
      tab: 'profile',
      profile: lookupVisualProfile(profiles, name),
      chronicleEnd: firstUnread.value?.turn ?? history.value?.length,
    });
  }
  return { pending, arrivals };
});
watch(entrance, (card) => {
  if (card && novel.value) pauseReading();
});
function replayMember(member: NovelMember) {
  const snapshot = cast.value.profiles.get(member.name);
  if (!snapshot) return;
  pauseReading();
  replay(
    snapshot,
    cast.value.origins.get(member.name) ?? (book.source?.draft ? undefined : book.source?.id),
  );
}
function closeEntrance() {
  const name = entrance.value?.name;
  const from = novel.value && entranceStage.value?.portraitRect();
  entrance.value = undefined;
  if (name && from) void nextTick(() => reader.value?.land(name, from));
  if (name && !novel.value && props.turn?.interactiveProgression) emit('scene-entrance', name);
}
let fastForwardTimer: ReturnType<typeof setInterval> | null = null;

function stepFastForward() {
  if (novel.value) {
    if (
      writing.value ||
      reader.value?.hidden ||
      stageYields(null) ||
      (!book.next() && !book.waiting)
    )
      stopFastForward();
    return;
  }
  if (hasOpenDialog()) {
    stopFastForward();
    return;
  }
  const current = staged.active.value;
  if (!current) {
    stopFastForward();
    return;
  }
  if (advanceStage()) return;
  // 按钮快进放到追上就停；按住 Ctrl 时还在流式，就等下文到了接着放
  if (fastForwarding.value === 'button' && !current.view.waiting) stopFastForward();
}

function startFastForward(source: 'key' | 'button') {
  reader.value?.pause();
  fastForwarding.value = source;
  if (fastForwardTimer !== null) return;
  stepFastForward();
  if (fastForwarding.value !== null)
    fastForwardTimer = setInterval(stepFastForward, FAST_FORWARD_MS);
}

function stopFastForward() {
  fastForwarding.value = null;
  if (fastForwardTimer !== null) clearInterval(fastForwardTimer);
  fastForwardTimer = null;
}

function toggleFastForward() {
  if (fastForwarding.value !== null) stopFastForward();
  else startFastForward('button');
}

// ---- 输入：Space / Enter 推进、按住 Ctrl 快进、End 全部显示、左键点正文推进 ----
/** 点在这些东西上 / 焦点在这些东西里时，按键与点击归它们自己 */
const STAGE_YIELD_SELECTOR = [
  'button',
  'a[href]',
  'input',
  'textarea',
  'select',
  'label',
  'summary',
  'iframe',
  '[contenteditable]:not([contenteditable="false"])',
  '[role="button"]',
  '[role="menuitem"]',
  '[role="option"]',
  '[role="tab"]',
  '[role="link"]',
  '.system-notif',
  '.floor-notice',
  '.system-card-wrapper',
  '.action-panel-card',
  '.dialogue-card',
  '.novel-rich',
  '.scene-image',
  '.turn-actions',
  '.stage-bar',
  '.ctx-menu',
].join(', ');

function stageYields(target: EventTarget | null): boolean {
  if (
    ctxMenu.value !== null ||
    hasOpenDialog() ||
    (!props.turn && (game.activeModal != null || game.isInCombat))
  ) {
    return true;
  }
  const selection = typeof window.getSelection === 'function' ? window.getSelection() : null;
  if (selection && !selection.isCollapsed && selection.toString().trim().length > 0) return true;
  return target instanceof Element && target.closest(STAGE_YIELD_SELECTOR) !== null;
}

/**
 * 按住 Ctrl 快进：单独按住超过 `CTRL_HOLD_MS`、期间没按别的键也没滚轮，才进入快进；松开即停。
 * 🔴 单按一下 Ctrl 本身不推进 —— Ctrl+F / Ctrl+R / Ctrl+滚轮缩放都以 Ctrl 起手，
 *    一按下就推进会把这些快捷键全变成误触。
 */
const CTRL_HOLD_MS = 300;
let ctrlHoldTimer: ReturnType<typeof setTimeout> | null = null;

function cancelCtrlHold() {
  if (ctrlHoldTimer !== null) clearTimeout(ctrlHoldTimer);
  ctrlHoldTimer = null;
  if (fastForwarding.value === 'key') stopFastForward();
}

function pauseReading() {
  cancelCtrlHold();
  stopFastForward();
  reader.value?.pause();
}

function canFastForward() {
  return novel.value
    ? !writing.value && !reader.value?.hidden && (book.canAdvance || book.waiting)
    : !!staged.active.value;
}

function onStageKeydown(e: KeyboardEvent) {
  if (e.key === 'Control') {
    if (e.repeat || ctrlHoldTimer !== null || fastForwarding.value === 'key') return;
    if (e.altKey || e.metaKey || e.shiftKey || e.isComposing) return;
    if (!canFastForward() || stageYields(e.target)) return;
    ctrlHoldTimer = setTimeout(() => {
      ctrlHoldTimer = null;
      if (canFastForward() && !stageYields(null)) startFastForward('key');
    }, CTRL_HOLD_MS);
    return;
  }
  // 按住 Ctrl 期间按了别的键 = 别的意图（复制、查找、刷新）：取消快进，不抢
  cancelCtrlHold();
  if (e.defaultPrevented || e.isComposing || e.keyCode === 229) return;
  if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
  if (novel.value) {
    if (writing.value || stageYields(e.target)) return;
    if (e.repeat && (e.key === 'Enter' || e.key === ' ' || e.key.toLowerCase() === 'h')) {
      e.preventDefault();
      return;
    }
    if (reader.value?.key(e.key)) e.preventDefault();
    return;
  }
  if (!staged.active.value) return;
  if (e.key !== ' ' && e.key !== 'Enter' && e.key !== 'End') return;
  if (stageYields(e.target)) return;
  if (e.key === 'End') {
    e.preventDefault();
    skipStage();
    return;
  }
  if (advanceStage()) e.preventDefault();
}

function onStageKeyup(e: KeyboardEvent) {
  if (e.key === 'Control') cancelCtrlHold();
}

/** 滚轮（含 Ctrl+滚轮缩放）一律取消按住 Ctrl 的快进 */
function onStageWheel() {
  if (novel.value) pauseReading();
  else if (ctrlHoldTimer !== null || fastForwarding.value === 'key') cancelCtrlHold();
}

function onStageBlur() {
  if (novel.value) pauseReading();
  else cancelCtrlHold();
}

function onNovelClick(e: MouseEvent) {
  if (e.button !== 0 || e.defaultPrevented || writing.value) return;
  if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || stageYields(e.target)) return;
  reader.value?.key(' ');
}

function onStageClick(e: MouseEvent) {
  if (e.button !== 0 || e.defaultPrevented) return;
  if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
  if (!staged.active.value || stageYields(e.target)) return;
  advanceStage();
}

/**
 * 战斗摘要行（game-pipeline 的战斗终局回注）。它显式传空标记落库，既无 `storyTurnStatus`
 * 也无 `diagnostic`，结构上与旧存档里无状态的正文没有区别 —— 只能认它固定的前缀。
 * 🔴 窄判据：只认行首这一个字面量，别扩成「含【…】」之类的模糊匹配（正文里完全可能出现）。
 */
const COMBAT_SUMMARY_PREFIX = '【战斗摘要】';

/**
 * 回合印记：完成了的、未作废的故事正文才盖。
 * 不盖：pending / 已废弃的尝试；`diagnostic` 行（`[系统] …部分状态未能写入` 一类通知与
 * craft_gen 叙述，都经 emitMessage 的默认标记带 `diagnostic: true`）；战斗摘要行。
 */
function showsSeal(msg: ChatMessage): boolean {
  return (
    fxEnabled.value &&
    msg.role === 'assistant' &&
    !msg.diagnostic &&
    msg.storyTurnStatus !== 'pending' &&
    !isDiscardedAttempt(msg) &&
    !msg.content.startsWith(COMBAT_SUMMARY_PREFIX) &&
    msg.content.trim().length > 0
  );
}

/**
 * 刚刚完成的那一回合：`isGenerating` 由真转假时盖一次印。
 *
 * 🔴 只盖**这一代生成里新到**、且已被正式接纳（`accepted`）的那条故事正文。生成开始时记下
 *    当时最新一条 assistant 的 id，结束时只在它之后找 —— 回合失败 / 被中止时之后没有新的
 *    accepted 正文，于是什么都不盖（否则会把上一回合的印再盖一遍）。
 */
const pressedSealId = ref<string | null>(null);
let pressTimer: ReturnType<typeof setTimeout> | null = null;
let generationBaselineId: string | null = null;

/**
 * 交给 BeautifiedNarrative 的印记档。🔴 走 prop 不走条件插槽：条件插槽让每条历史正文在
 * ChatFlow 每次渲染时（流式时每帧）都被强制重渲染，闸门关着也一样。
 */
function sealFor(msg: ChatMessage): 'off' | 'still' | 'pressed' {
  if (!showsSeal(msg)) return 'off';
  return pressedSealId.value === msg.id ? 'pressed' : 'still';
}

function findPressTarget(): ChatMessage | undefined {
  const list = renderMessages.value;
  for (let i = list.length - 1; i >= 0; i--) {
    const msg = list[i];
    if (msg.id === generationBaselineId) return undefined;
    if (
      msg.role === 'assistant' &&
      msg.storyTurnStatus === 'accepted' &&
      freshMessages.isFresh(msg.id) &&
      showsSeal(msg)
    ) {
      return msg;
    }
  }
  return undefined;
}

watch(
  () => !!props.isGenerating,
  (generating, wasGenerating) => {
    if (generating) {
      if (!wasGenerating) generationBaselineId = latestAssistantMsg.value?.id ?? null;
      return;
    }
    if (!wasGenerating || !fxEnabled.value) return;
    const msg = findPressTarget();
    if (!msg) return;
    pressedSealId.value = msg.id;
    if (pressTimer !== null) clearTimeout(pressTimer);
    pressTimer = setTimeout(() => {
      pressedSealId.value = null;
      pressTimer = null;
    }, 900);
  },
);

// 回退只给最新输入和回复，编辑只给当前叙事楼。切换楼层立即关闭旧菜单。
const ctxMenu = ref<{
  x: number;
  y: number;
  msgId: string;
  role: ChatMessage['role'];
  canRollback: boolean;
  canImage: boolean;
  canEdit: boolean;
  canFeedback: boolean;
} | null>(null);
const toolsLocked = computed(() => !!props.turn?.blocked || !!props.isGenerating);
watch([() => head.value?.saveId, () => head.value?.id], closeCtxMenu);

/** 最新一条 assistant 消息（「回退本轮」仅对它生效）；已废弃的尝试不算（GAME-10） */
const latestAssistantMsg = computed<ChatMessage | undefined>(() => {
  const list = renderMessages.value;
  for (let i = list.length - 1; i >= 0; i--) {
    if (list[i].role === 'assistant' && !isDiscardedAttempt(list[i])) return list[i];
  }
  return undefined;
});

/**
 * 已废弃的尝试（GAME-10）：重试后旧输出被标成 failed 但仍在列表里。连续的几条折成
 * 一行「已废弃的尝试（N）」，默认收起；它们没有操作条、没有右键、不画插画。
 */
const discarded = computed(() => groupDiscardedAttempts(props.turn ? [] : (props.messages ?? [])));
const discardedOpen = ref<Record<string, boolean>>({});
function toggleDiscarded(id: string) {
  discardedOpen.value = { ...discardedOpen.value, [id]: !discardedOpen.value[id] };
}

/** 最新一条 user 消息（user 消息上「回退到这条输入」仅对它生效） */
const latestUserMsg = computed<ChatMessage | undefined>(() => {
  const list = renderMessages.value;
  for (let i = list.length - 1; i >= 0; i--) {
    if (list[i].role === 'user') return list[i];
  }
  return undefined;
});

const userRules = computed(() => {
  if (!props.turn || !floor || !isBeautifierEnabled() || !latestUserMsg.value) return [];
  // 用户输入和回答同时入档。仅绑定输入的规则从最后一次提交输入算起，
  // 双向规则仍按会话的用户、助手共同序列计数。
  const offset = messageDepth(latestUserMsg.value.id);
  return floorRenderableRules(
    getBeautifierRules('user'),
    workshopCards?.interactive.value,
    workshopCards?.cards.value,
  )
    .filter((rule) => rule.enabled)
    .map((rule) =>
      rule.workshopTarget !== 'user' || !offset
        ? rule
        : {
            ...rule,
            minDepth: rule.minDepth === undefined ? undefined : rule.minDepth + offset,
            maxDepth: rule.maxDepth === undefined ? undefined : rule.maxDepth + offset,
          },
    );
});

function activityRunsForMessage(messageId: string) {
  return activityRunsByMessage.value.get(messageId) ?? [];
}

/**
 * 🆕 「思考中」指示（2026-08-12）：生成期间显示当前 Agent 正在做什么。
 * 数据源：game.currentAgentActivityRun（running/stopping 的最新活动 run），
 * 取最新 running step 的 label（如「书写此刻」「推演战局」）+ 最新 tool 的
 * 友好文案（presentToolActivity 的 label）。无活动时兜底「正在构思…」。
 */
const isSavingMemory = computed(() => isForegroundSavingMemory(game.currentAgentActivityRun));
const archiveStatus = computed(() => presentArchiveRefinementState(game.archiveRefinement));

const inputLockedReason = computed(() => {
  if (game.isRewriting) return '正在润色正文，完成后再继续…';
  if (isSavingMemory.value) return '正在保存记忆…';
  return undefined;
});

const thinkingText = computed(() => {
  if (props.turn) return props.turn.status || '正在处理…';
  const run = game.currentAgentActivityRun;
  if (!run) return '正在构思…';
  // 最新 running step（没有则取整个 run 的最后一个 step）
  const step =
    [...run.steps].reverse().find((s) => s.status === 'running') ?? run.steps[run.steps.length - 1];
  if (!step) return '正在构思…';
  const tool = step.tools[step.tools.length - 1];
  if (tool) return `${step.label} · ${tool.label}`;
  return step.label;
});

function canRetryRun(run: AgentActivityRun): boolean {
  const messageId = run.sourceMessageId;
  if (
    !messageId ||
    props.isGenerating ||
    game.isRewriting ||
    (run.status !== 'failed' && run.status !== 'cancelled') ||
    // 润色等手动侧链不是回合：它失败了「重试」会把整回合重发一遍（GAME-17）
    activityRunSideTaskLabel(run) !== null
  ) {
    return false;
  }
  const messageRuns = activityRunsForMessage(messageId).filter(
    (entry) => activityRunSideTaskLabel(entry) === null,
  );
  return (
    latestUserMsg.value?.id === messageId && messageRuns[messageRuns.length - 1]?.id === run.id
  );
}

/**
 * 回退 / 重新生成可不可用 —— 与 `game.rollbackOneTurn` 同一条判据：
 * 要回到「上一回合结束时」的快照，当前回合至少得是第 2 回合。开场回合不提供这两项，
 * 并在操作条上写明原因（GAME-15：此前是先给出入口、点了再 toast 拒绝）。
 */
const latestTurnRollbackable = computed(() =>
  props.turn ? !!head.value?.parentId : (latestUserMsg.value?.turn ?? 0) >= 2,
);
const OPENING_TURN_NOTE = '开场回合不能回退或重新生成';

/**
 * 最新一回合的最后一条消息（跳过系统卡片）—— 可见操作条只挂在它下面（GAME-04）。
 * 是正文 → 重新生成 / 回退 / 配图 / 复制；是玩家输入（回合失败或被中止，
 * 没有正文）→ 「回退到这条输入」。
 */
const latestTurnMsg = computed<ChatMessage | undefined>(() => {
  const list = renderMessages.value;
  for (let i = list.length - 1; i >= 0; i--) {
    const role = list[i].role;
    if (role === 'user' || (role === 'assistant' && !isDiscardedAttempt(list[i]))) return list[i];
  }
  return undefined;
});

/**
 * GAME-09：回合没完成、而内存里的回合记录已经没了（去过设置页 / 刷新 / 切过存档）——
 * 从持久化状态推导出来，在那条输入下面立一条「上一回合未完成」横幅。
 */
const unfinishedTurn = computed(() =>
  props.turn
    ? undefined
    : findUnfinishedTurn(props.messages ?? [], {
        isGenerating: !!props.isGenerating,
        hasLiveRecord: (id) =>
          activityRunsForMessage(id).some((run) => activityRunSideTaskLabel(run) === null),
      }),
);

const UNFINISHED_MESSAGES = {
  failed: '上一回合没有完成。',
  interrupted: '上一回合在生成途中被中断，没有完成。',
  'no-reply': '这句输入还没有得到回应。',
} as const;

/** 操作条显示在这条消息下面吗（生成中 / 战斗中整条收起，那时一个都点不了） */
function showTurnActions(msg: ChatMessage): boolean {
  if (props.turn) {
    const anchor =
      novel.value && props.turn.keepReadingStory ? readingMessage.value?.id : head.value?.id;
    return msg.id === anchor && !holdOptions.value;
  }
  return (
    !props.turn && latestTurnMsg.value?.id === msg.id && !props.isGenerating && !game.isAgentCombat
  );
}

function menuFor(msg: ChatMessage) {
  // user 消息：只有最新一条能回退；「为这一段配图」是给正文的，user 上不出现
  if (msg.role === 'user') {
    return {
      canRollback:
        latestUserMsg.value?.id === msg.id &&
        latestTurnRollbackable.value &&
        (!props.turn || msg.id === 'input:' + head.value?.id),
      canImage: false,
      canEdit: false,
      canFeedback: false,
    };
  }
  if (isDiscardedAttempt(msg)) {
    return { canRollback: false, canImage: false, canEdit: false, canFeedback: false };
  }
  const isLatest = latestAssistantMsg.value?.id === msg.id;
  return {
    canRollback: isLatest && latestTurnRollbackable.value,
    canImage: s.imageGenMode !== 'off',
    canEdit: !props.turn?.hasChildren && head.value?.kind === 'story' && head.value.id === msg.id,
    // 实机测试期间任一正文都可反馈（正式发行时不出现）
    canFeedback: isPlaytestFeedbackVisible() && msg.content.trim().length > 0,
  };
}

/** 这条消息上右键有没有事可做（也决定要不要把美化框里的右键转发上来） */
function canOpenMenu(msg: ChatMessage): boolean {
  if (props.turn) return !toolsLocked.value && !holdOptions.value;
  if (game.isAgentCombat || props.isGenerating) return false;
  const can = menuFor(msg);
  return can.canRollback || can.canImage || can.canFeedback;
}

const ctxMenuEl = ref<HTMLElement | null>(null);

function ctxMenuItems(): HTMLButtonElement[] {
  return [
    ...(ctxMenuEl.value?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)') ??
      []),
  ];
}

function onContextMenu(e: MouseEvent, msg: ChatMessage) {
  if (!canOpenMenu(msg)) return;
  e.preventDefault();
  // 视口夹紧，避免菜单溢出屏幕
  const x = Math.max(0, Math.min(e.clientX, window.innerWidth - 200));
  const y = Math.max(0, Math.min(e.clientY, window.innerHeight - 200));
  ctxMenu.value = { x, y, msgId: msg.id, role: msg.role, ...menuFor(msg) };
  // 焦点移进菜单：键盘用户能直接上下选、回车执行（preventScroll —— 滚动会把菜单关掉）
  nextTick(() => ctxMenuItems()[0]?.focus({ preventScroll: true }));
}

/** 菜单内方向键在项之间循环；Tab 离开即关菜单 */
function onCtxMenuKeydown(e: KeyboardEvent) {
  if (e.key === 'Tab') {
    closeCtxMenu();
    return;
  }
  if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp' && e.key !== 'Home' && e.key !== 'End') return;
  e.preventDefault();
  const items = ctxMenuItems();
  if (items.length === 0) return;
  const current = items.indexOf(document.activeElement as HTMLButtonElement);
  let next = 0;
  if (e.key === 'End') next = items.length - 1;
  else if (e.key === 'ArrowDown') next = (current + 1) % items.length;
  else if (e.key === 'ArrowUp') next = (current - 1 + items.length) % items.length;
  items[next].focus({ preventScroll: true });
}

function closeCtxMenu() {
  ctxMenu.value = null;
}

function findMessage(msgId: string | undefined): ChatMessage | undefined {
  return msgId ? renderMessages.value.find((m) => m.id === msgId) : undefined;
}

/** 回退结果的统一出口；true = 已在本存档回到上一回合 */
function reportRestore(result: TimelineRestoreResult): boolean {
  if (result.status === 'projection-failed') {
    ui.toast(result.error, 'error');
    ui.navigate('home');
    return false;
  }
  if (result.status === 'rejected') {
    ui.toast(result.error, 'warning');
    return false;
  }
  if (result.warning) ui.toast(result.warning, 'warning');
  return result.continuation === 'same-save';
}

/**
 * 「回退本轮」/「回退到这条输入」（GAME-06）：一个花钱生成的回合不能一点就没 ——
 * 先确认，说清楚丢掉的是什么。
 */
async function rollbackTurn(role: ChatMessage['role']): Promise<void> {
  if (props.turn) {
    const current = head.value;
    if (!floor || toolsLocked.value || !current?.parentId) return;
    try {
      await floor.rollback();
    } catch {
      ui.toast('未能切回上一楼，请检查当前存档', 'warning');
      return;
    }
    return;
  }
  const ok = await confirmDialog({
    title: role === 'user' ? '回退到这条输入？' : '回退这一回合？',
    message:
      role === 'user'
        ? '将回到上一回合结束时的状态，这句输入会填回输入框。'
        : '将回到上一回合结束时的状态，这一回合的输入会填回输入框。',
    details: [
      ...(role === 'user' ? [] : ['这一回合的正文会被丢弃（已花费的生成费用不会退回）']),
      '这一回合之后做的手动改动也会一并丢弃',
    ],
    confirmLabel: '回退',
    danger: true,
  });
  if (!ok) return;
  reportRestore(await game.rollbackOneTurn());
}

/**
 * 「重新生成」（GAME-04）：确认 → 回退本轮 → 用同一句输入走发送缝重发。
 * 🔴 不开第二条写路径：回退走 `rollbackOneTurn`，发送走与输入框同一个 `send` 事件
 *    （GamePage.handleSend）。`refillInput: false` 让那句话不再残留在输入框里。
 */
async function regenerateTurn(mode: 'regenerate' | 'rollback-retry' = 'regenerate'): Promise<void> {
  const input = latestUserMsg.value?.content;
  if (!input) return;
  const ok = await confirmDialog(
    mode === 'regenerate'
      ? {
          title: '重新生成这一回合？',
          message: '会丢弃这一回合的正文，用同一句输入重新调用模型（会再次计费）。',
          details: ['这一回合之后做的手动改动也会一并丢弃'],
          confirmLabel: '重新生成',
          danger: true,
        }
      : {
          // GAME-16：没完成的回合「回退并重试」—— 与不回退的「再次尝试」是两条不同的路
          title: '回退并重试？',
          message: '先回到上一回合结束时的状态，再用同一句输入重新调用模型（会再次计费）。',
          details: ['这一回合已经写入的内容会被丢弃'],
          confirmLabel: '回退并重试',
          danger: true,
        },
  );
  if (!ok) return;
  if (reportRestore(await game.rollbackOneTurn({ refillInput: false }))) emit('send', input);
}

async function copyMessage(msg: ChatMessage | undefined): Promise<void> {
  if (!msg) return;
  try {
    await navigator.clipboard.writeText(
      props.turn && msg.role === 'assistant' ? floorProse(msg.content) : msg.content,
    );
    ui.toast('已复制', 'success');
  } catch (e) {
    console.warn('[ChatFlow] 复制失败:', e);
    ui.toast('复制失败', 'warning');
  }
}

async function ctxRollback() {
  const role = ctxMenu.value?.role ?? 'assistant';
  closeCtxMenu();
  await rollbackTurn(role);
}

async function ctxCopy() {
  const msg = findMessage(ctxMenu.value?.msgId);
  closeCtxMenu();
  await copyMessage(msg);
}

function ctxEditReply() {
  const msg = findMessage(ctxMenu.value?.msgId);
  closeCtxMenu();
  if (msg && canOpenMenu(msg) && menuFor(msg).canEdit) emit('edit-reply');
}

/** 反馈这一段：带上这段正文与它之前那条玩家输入作为摘录候选（是否附带由玩家在表单里勾） */
function ctxFeedback() {
  const msgId = ctxMenu.value?.msgId;
  closeCtxMenu();
  const list = renderMessages.value;
  const index = list.findIndex((m) => m.id === msgId);
  const msg = list[index];
  if (!msg) return;
  let playerInput = '';
  for (let i = index - 1; i >= 0; i--) {
    if (list[i].role === 'user') {
      playerInput = list[i].content;
      break;
    }
  }
  emit('feedback', {
    messageId: msg.id,
    turn: msg.turn,
    excerpt: { playerInput, narrative: floorProse(msg.content) },
  });
}

// 只消费新引擎报告的成功生成。载入旧楼、检出分支、浏览图鉴和切换设置都不能触发收费。
watch(
  () => props.turn?.generatedFloorId,
  async (id, _, onCleanup) => {
    if (isSceneImageGenerationPaused()) return;
    if (!id || s.imageGenMode !== 'auto' || head.value?.id !== id || head.value.kind !== 'story')
      return;
    const saveId = head.value.saveId;
    const msg = renderMessages.value.find((line) => line.role === 'assistant' && line.id === id);
    if (!msg) return;
    let stale = false;
    onCleanup(() => {
      stale = true;
    });
    const narrative = floorProse(msg.content);
    for (const part of splitSceneImageSegments(msg.content)) {
      if (part.kind !== 'image') continue;
      if (
        stale ||
        sceneImages.activeSaveId !== saveId ||
        s.imageGenMode !== 'auto' ||
        head.value?.id !== id
      )
        return;
      if (
        sceneImages
          .byMessage(id)
          .some((image) => image.anchorKind === 'marker' && image.occurrence === part.occurrence)
      )
        continue;
      const { marker, occurrence } = part;
      try {
        await sceneImages.generate({
          saveId,
          messageId: id,
          turn: msg.turn ?? 0,
          anchorKind: 'marker',
          occurrence,
          source: 'auto',
          intent: marker.bodyText,
          title: marker.title,
          characters: marker.characters,
          rating: clampRating(marker.rating, effectiveMaxRating(s.imageMaxRating, s.nsfwContent)),
          narrative,
          location: msg.floor?.location || undefined,
        });
      } catch {
        ui.toast('自动配图未能加入队列', 'warning');
      }
    }
  },
);

function handleGlobalClick() {
  closeCtxMenu();
}
function handleEsc(e: KeyboardEvent) {
  if (e.key === 'Escape') closeCtxMenu();
}
function handleScrollClose() {
  closeCtxMenu();
}

// 窄屏切换面板、横竖屏转换或键盘弹出都会改变可读高度。只让原本停在底部的对话跟随。
let chatSize: ResizeObserver | undefined;
onMounted(() => {
  if (props.turn && container.value && typeof ResizeObserver !== 'undefined') {
    chatSize = new ResizeObserver(() => {
      if (!container.value?.clientHeight) return;
      if (pinnedToBottom.value) handleNarrativeResize();
      else handleChatScroll();
    });
    chatSize.observe(container.value);
  }
  window.addEventListener('click', handleGlobalClick);
  window.addEventListener('keydown', handleEsc);
  window.addEventListener('scroll', handleScrollClose, true); // capture：捕获容器内滚动
  window.addEventListener('keydown', onStageKeydown);
  window.addEventListener('keyup', onStageKeyup);
  window.addEventListener('blur', onStageBlur);
  window.addEventListener('wheel', onStageWheel, { capture: true, passive: true });
  // 进存档时消息早已就位，两个 watcher 都不会触发 —— 必须显式滚一次。
  // 后续插画字节异步装载会触发 resize（pinnedToBottom 初值 true），自动保持钉底。
  locateLastFloor();
});
onUnmounted(() => {
  releaseScroll?.();
  chatSize?.disconnect();
  window.removeEventListener('click', handleGlobalClick);
  window.removeEventListener('keydown', handleEsc);
  window.removeEventListener('scroll', handleScrollClose, true);
  window.removeEventListener('keydown', onStageKeydown);
  window.removeEventListener('keyup', onStageKeyup);
  window.removeEventListener('blur', onStageBlur);
  window.removeEventListener('wheel', onStageWheel, { capture: true });
  cancelCtrlHold();
  stopFastForward();
  if (pressTimer !== null) clearTimeout(pressTimer);
});

// 隐藏原版时卸下正文及其 iframe，保留滚动容器、输入栏和推进器。
// 在父层收起侧栏、正文宽度变化前记录当前可见的段落。
let scrollMark:
  | {
      id?: string;
      top: number;
      end?: number;
      anchor?: ReturnType<typeof rememberFloorScroll>;
    }
  | undefined;
watch(
  novel,
  (enabled) => {
    if (!enabled) return;
    releaseScroll?.();
    releaseScroll = undefined;
    const message = renderMessages.value[renderMessages.value.length - 1];
    const el = container.value;
    scrollMark = {
      id: head.value?.id,
      end: message && stagedViewOf(message)?.visibleEnd,
      top: el?.scrollTop ?? 0,
      anchor: el && rememberFloorScroll(el),
    };
  },
  { flush: 'sync' },
);
watch(novel, (enabled) => {
  pauseReading();
  closeCtxMenu();
  inputBar.value?.collapseOptions();
  writing.value = false;
  if (enabled) return;
  restoredIds = new Set(renderMessages.value.map((m) => m.id));
  const message = renderMessages.value[renderMessages.value.length - 1];
  const end = message && stagedViewOf(message)?.visibleEnd;
  const mark = scrollMark;
  scrollMark = undefined;
  if (!mark || mark.id !== head.value?.id) locateLastFloor();
  else if (end !== mark.end || preview.value) scrollToBottom();
  else {
    nextTick(() => {
      const el = container.value;
      if (!el || novel.value) return;
      releaseScroll = restoreFloorScroll(el, mark.anchor);
      if (!releaseScroll) el.scrollTop = mark.top;
      handleChatScroll();
    });
  }
  nextTick(() => inputBar.value?.autoResize());
});
watch(
  () => head.value?.saveId,
  () => {
    restoredIds.clear();
    writing.value = false;
    pauseReading();
  },
);

// Esc 先处理消息菜单，再收起阅读中的浮层，最后才打开游戏菜单。
defineExpose({
  sceneCast,
  ctxMenuOpen: computed(() => ctxMenu.value !== null),
  focusInput,
  revealComposer,
  dismissNovel,
  scrollToFloor: locateInHistory,
  scrollToBottom,
});
</script>

<template>
  <div class="chat-flow" :class="{ 'novel-flow': novel }">
    <NovelReader
      v-if="novel && turn"
      ref="reader"
      :book="book"
      :cast="cast.cards"
      :absent="cast.absent"
      :can-replay="!!activeMember && cast.profiles.has(activeMember.name)"
      :origins="cast.origins"
      :active-member="activeMember"
      :turn="turn"
      :message="readingMessage"
      :first-unread="firstUnread?.turn"
      :writing="writing"
      :busy="!!isGenerating"
      :fast="!!fastForwarding"
      :status="thinkingText"
      :choices="!!$slots['after-messages'] && !holdOptions"
      :forward-context-menu="!!readingMessage && !book.source?.draft && canOpenMenu(readingMessage)"
      @replay="replayMember"
      @click="onNovelClick"
      @contextmenu="readingMessage && !book.source?.draft && onContextMenu($event, readingMessage)"
      @pause="stopFastForward"
      @fast-forward="toggleFastForward"
      @menu="emit('open-menu')"
      @compose="focusInput"
      @options="openOptions"
      @stop="emit('stop')"
    />
    <div
      v-show="!novel"
      ref="container"
      class="chat-messages"
      :aria-label="turn ? '当前分支' : undefined"
      tabindex="0"
      @scroll="handleChatScroll"
      @click="onStageClick"
    >
      <div v-if="!renderMessages.length" class="chat-empty">
        <span class="chat-empty-glyph" aria-hidden="true">❦</span>
        <p>等待冒险开始...</p>
        <p class="chat-empty-hint">在下方输入你的行动来推进故事</p>
      </div>

      <template
        v-for="msg in novel ? [] : renderMessages"
        :key="turn ? msg.role + ':' + msg.id : msg.id"
      >
        <!-- 用户消息 -->
        <template v-if="msg.role === 'user'">
          <!-- 不挂原生 title：右键提示反复弹在正文上（GAME-22），可见入口改为下方操作条 -->
          <div
            class="bubble-row bubble-row-player"
            :class="{ 'bubble-row-settled': restoredIds.has(msg.id) }"
            :data-floor-input="turn ? msg.turn : undefined"
            @contextmenu="onContextMenu($event, msg)"
          >
            <div class="bubble bubble-player">
              <span class="bubble-prefix">你:</span>
              <WorkshopUserMessage
                v-if="userRules.length"
                :message-id="msg.id"
                :text="msg.content"
                :rules="userRules"
                :depth="messageDepth(msg.id)"
                :forward-context-menu="canOpenMenu(msg)"
                @resize="handleNarrativeResize"
              />
              <template v-else>
                <!-- 内容先过 escapeHtml()，再只把换行还原成 <br>。别把 escapeHtml 摘掉 -->
                <!-- eslint-disable-next-line vue/no-v-html -->
                <span class="bubble-text" v-html="escapeHtml(msg.content).replace(/\n/g, '<br>')" />
              </template>
              <span v-if="msg.timestamp" class="bubble-time">{{ formatTime(msg.timestamp) }}</span>
            </div>
          </div>

          <TurnActivityLedger
            v-for="run in activityRunsForMessage(msg.id)"
            :key="run.id"
            :run="run"
            :can-retry="canRetryRun(run)"
            :can-rollback-retry="latestTurnRollbackable"
            :rollback-blocked-reason="OPENING_TURN_NOTE"
            @retry="emit('retry-turn', msg.id)"
            @rollback-retry="regenerateTurn('rollback-retry')"
            @resize="handleNarrativeResize"
          />

          <!-- GAME-09：内存记录没了但存档里记着没完成 → 持久化推导出的横幅，出路与回合卡片一致 -->
          <TurnRecoveryPanel
            v-if="unfinishedTurn?.userMessageId === msg.id"
            class="turn-unfinished"
            :message="UNFINISHED_MESSAGES[unfinishedTurn.reason]"
            :cause-unknown="unfinishedTurn.reason !== 'no-reply'"
            :can-retry="!game.isRewriting && !game.isAgentCombat"
            :can-rollback-retry="!game.isRewriting && !game.isAgentCombat && latestTurnRollbackable"
            :can-rollback-edit="!game.isRewriting && !game.isAgentCombat && latestTurnRollbackable"
            :rollback-blocked-reason="latestTurnRollbackable ? undefined : OPENING_TURN_NOTE"
            @retry="emit('retry-turn', msg.id)"
            @rollback-retry="regenerateTurn('rollback-retry')"
            @rollback-edit="rollbackTurn('user')"
          />

          <!--
            最新输入没有正文（失败 / 中止）：可见的「回退到这条输入」（GAME-04）。
            「上一回合未完成」横幅在时，这一项已并进横幅的第三条出路，不再单独渲染一行
          -->
          <div
            v-if="showTurnActions(msg) && unfinishedTurn?.userMessageId !== msg.id"
            class="turn-actions turn-actions-player"
            role="group"
            aria-label="这条输入的操作"
          >
            <button
              v-if="latestTurnRollbackable"
              type="button"
              class="turn-action"
              :disabled="game.isRewriting"
              @click="rollbackTurn('user')"
            >
              <i class="fa-solid fa-rotate-left" aria-hidden="true" /> 回退到这条输入
            </button>
            <span v-else class="turn-actions-note">{{ OPENING_TURN_NOTE }}</span>
          </div>
        </template>

        <!--
          已废弃的尝试（GAME-10）：组首渲染一行可展开的「已废弃的尝试（N）」，其余组员不单独渲染。
          展开后只读：不转发右键、不画插画（不传 message-id = 没有插画锚点，档位 off）、没有操作条
        -->
        <div
          v-else-if="msg.role === 'assistant' && discarded.groups.has(msg.id)"
          class="bubble-row bubble-row-discarded"
        >
          <div class="discarded-attempts">
            <button
              type="button"
              class="discarded-toggle"
              :aria-expanded="!!discardedOpen[msg.id]"
              @click="toggleDiscarded(msg.id)"
            >
              <i
                class="fa-solid fa-chevron-right discarded-chevron"
                :class="{ 'is-open': discardedOpen[msg.id] }"
                aria-hidden="true"
              />
              已废弃的尝试（{{ discarded.groups.get(msg.id)!.length }}）
              <small>不属于故事，也不会交给模型</small>
            </button>
            <div v-if="discardedOpen[msg.id]" class="discarded-body">
              <BeautifiedNarrative
                v-for="attempt in discarded.groups.get(msg.id)"
                :key="attempt.id"
                :floor="!!turn"
                class="narrative-body discarded-narrative"
                :text="attempt.content"
                image-mode="off"
                @resize="handleNarrativeResize"
              />
            </div>
          </div>
        </div>

        <!-- AI 叙事消息 — 只渲染美化正文 -->
        <!-- data-message-id 是 CG 图鉴「跳回那条消息」的锚点（§10.3），别删 -->
        <div
          v-else-if="msg.role === 'assistant' && !discarded.memberIds.has(msg.id)"
          :data-message-id="msg.id"
          :data-floor="turn ? msg.turn : undefined"
          class="bubble-row bubble-row-narrative"
          :class="{ 'bubble-row-settled': skipsEnter(msg) }"
          @contextmenu="onContextMenu($event, msg)"
        >
          <div class="bubble bubble-narrative-full">
            <div v-if="msg.floor" class="floor-heading">
              <span>{{ msg.floor.label }}</span>
              <span v-if="msg.floor.location">{{ msg.floor.location }}</span>
            </div>
            <!-- 逐节演出（交互式推进）：只给本次会话新到的直出正文；其余与引入前一致 -->
            <StagedNarrative
              v-if="stagedViewOf(msg)"
              :floor="!!turn"
              class="narrative-body"
              :view="stagedViewOf(msg)!"
              :content="msg.content"
              :envelope="msg.floor?.envelope"
              :workshop-rules="turn && !msg.localAction ? stageRules : undefined"
              :settled-end="stagedSettledEnd(msg)"
              :instant="!!fastForwarding || staged.recordFor(msg)?.state.showAll"
              :entrances="messageEntrances(msg).bySection"
              :still-entrances="messageEntrances(msg).still"
              :depth="messageDepth(msg.id)"
              :forward-context-menu="canOpenMenu(msg)"
              :message-id="msg.id"
              :turn="msg.turn ?? 0"
              :image-mode="s.imageGenMode"
              :image-max-rating="effectiveMaxRating(s.imageMaxRating, s.nsfwContent)"
              :image-blur-by-default="s.imageBlurByDefault"
              :image-dialect-id="s.imageDialectId"
              :mentions="mentionsFor(msg)"
              :seal="sealFor(msg)"
              @resize="handleNarrativeResize"
            />
            <BeautifiedNarrative
              v-else
              :floor="!!turn"
              class="narrative-body"
              :text="msg.content"
              :envelope="msg.floor?.envelope"
              :rules="msg.localAction ? localRules : undefined"
              :depth="messageDepth(msg.id)"
              :forward-context-menu="canOpenMenu(msg)"
              :message-id="msg.id"
              :turn="msg.turn ?? 0"
              :image-mode="s.imageGenMode"
              :image-max-rating="effectiveMaxRating(s.imageMaxRating, s.nsfwContent)"
              :image-blur-by-default="s.imageBlurByDefault"
              :image-dialect-id="s.imageDialectId"
              :reveal="revealFor(msg)"
              :mentions="mentionsFor(msg)"
              :seal="sealFor(msg)"
              @resize="handleNarrativeResize"
            />
            <template
              v-if="
                workshopPage?.id === msg.id && (!stagedViewOf(msg) || stagedViewOf(msg)?.finished)
              "
            >
              <BeautifierFrame
                v-for="part in workshopPage.matches"
                :key="part.ruleId"
                :markup="part.replacement"
                :rule-name="part.ruleName"
                :message-id="msg.id"
                :workshop="workshopCards?.cards.value.get(part.ruleId)"
                :match="part"
                scripts="block"
                hardened
                :forward-context-menu="canOpenMenu(msg)"
                @resize="handleNarrativeResize"
              />
            </template>
            <span v-if="msg.timestamp" class="bubble-time">{{ formatTime(msg.timestamp) }}</span>
            <template v-if="msg.floor && (!stagedViewOf(msg) || stagedViewOf(msg)?.finished)">
              <details v-if="msg.floor.summary" class="floor-summary">
                <summary>本楼摘要</summary>
                {{ msg.floor.summary }}
              </details>
              <details
                v-for="(notice, index) in msg.floor.notices.filter(isEventVisible)"
                :key="notice.type + ':' + notice.name + ':' + index"
                class="floor-notice"
                :data-event="notice.type"
              >
                <summary class="floor-notice-heading">
                  <i
                    :class="['system-notif-icon', eventIconClass(notice.type)]"
                    aria-hidden="true"
                  />
                  <span class="system-notif-text">{{ noticeLabel(notice) }}</span>
                  <time v-if="notice.timestamp">{{ formatTime(notice.timestamp) }}</time>
                  <span class="system-notif-chevron" aria-hidden="true">▸</span>
                </summary>
                <div class="floor-notice-content">
                  <div v-if="msg.floor.clock">{{ msg.floor.clock }}</div>
                  <div v-for="(detail, i) in notice.details" :key="i">{{ detail }}</div>
                </div>
              </details>
              <button
                v-if="msg.floor.changeCount && systemEventsVisible !== false"
                class="system-notif floor-changes"
                type="button"
                @click="floor?.open('records', msg.id)"
              >
                <i class="system-notif-icon fa-solid fa-list-check" aria-hidden="true" />
                <span class="system-notif-text">本楼状态更新 · {{ msg.floor.changeCount }} 项</span>
                <span class="system-notif-chevron">▸</span>
              </button>
            </template>

            <!-- 本楼状态更新（状态树协议 §12）：已接纳、带记录、逐节演出放完才出现；默认收起 -->
            <StateUpdateBlock v-if="!turn && showsUpdateBlock(msg)" :message="msg" />

            <!--
              最新一回合的可见操作条（GAME-04）：常显但压低，悬停 / 聚焦时才提亮 ——
              正文优先，这一行不跟叙事抢视线。右键菜单保留为快捷方式。
            -->
            <div
              v-if="showTurnActions(msg)"
              class="turn-actions"
              :class="{ 'current-actions': !!turn }"
              role="group"
              aria-label="这一回合的操作"
            >
              <slot v-if="turn" name="turn-actions" />
              <template v-else-if="!turn && latestTurnRollbackable">
                <button
                  type="button"
                  class="turn-action"
                  :disabled="game.isRewriting"
                  @click="regenerateTurn('regenerate')"
                >
                  <i class="fa-solid fa-arrows-rotate" aria-hidden="true" /> 重新生成
                </button>
                <button
                  type="button"
                  class="turn-action"
                  :disabled="game.isRewriting"
                  @click="rollbackTurn('assistant')"
                >
                  <i class="fa-solid fa-rotate-left" aria-hidden="true" /> 回退
                </button>
              </template>
              <button v-if="s.imageGenMode !== 'off'" type="button" class="turn-action" disabled>
                <i class="fa-solid fa-image" aria-hidden="true" /> 配图
              </button>
              <button type="button" class="turn-action" @click="copyMessage(msg)">
                <i class="fa-solid fa-copy" aria-hidden="true" /> 复制
              </button>
              <span v-if="!turn && !latestTurnRollbackable" class="turn-actions-note">
                {{ OPENING_TURN_NOTE }}
              </span>
            </div>
          </div>
        </div>

        <!-- 系统事件消息 — 简单类型：纯通知条，无折叠 -->
        <div
          v-else-if="
            msg.role === 'system' &&
            msg.systemEvent &&
            isEventVisible(msg.systemEvent) &&
            !isComplexEvent(msg.systemEvent.type)
          "
          class="bubble-row bubble-row-system"
        >
          <SystemNotifBar :event="msg.systemEvent" />
        </div>

        <!-- 系统事件消息 — 复杂类型：通知条 ⇄ 卡片 -->
        <div
          v-else-if="msg.role === 'system' && msg.systemEvent && isEventVisible(msg.systemEvent)"
          class="bubble-row bubble-row-system"
        >
          <!-- 通知条 ⇄ 卡片：旧的一瞬淡出，新的自通知条处向下展开落定（design.md §4.6） -->
          <Transition name="card-unfold" mode="out-in">
            <!-- 折叠通知条 -->
            <div
              v-if="!expandedIds[msg.id]"
              key="notif"
              class="system-notif"
              :class="`system-notif-${msg.systemEvent.type}`"
              role="button"
              tabindex="0"
              :aria-expanded="false"
              @click="toggleExpand(msg.id)"
              @keydown.enter="toggleExpand(msg.id)"
              @keydown.space.prevent="toggleExpand(msg.id)"
            >
              <i :class="'system-notif-icon fa-solid ' + eventIconClass(msg.systemEvent.type)" />
              <span class="system-notif-text">{{ msg.content }}</span>
              <span class="system-notif-chevron">▸</span>
            </div>

            <!-- 展开卡片 -->
            <div v-else key="card" class="system-card-wrapper">
              <component
                :is="CARD_COMPONENTS[msg.systemEvent.type]"
                :event="msg.systemEvent"
                @collapse="collapseCard(msg.id)"
              />
            </div>
          </Transition>
        </div>
      </template>

      <!-- 🆕 思考中指示（2026-08-12）：生成态、正文未出时显示当前 Agent 活动 -->
      <div
        v-if="!novel && isGenerating && !preview && !stagedDraft"
        class="bubble-row bubble-row-thinking"
        role="status"
        aria-live="polite"
      >
        <div class="thinking-indicator">
          <span class="thinking-spinner" aria-hidden="true" />
          <span class="thinking-text">{{ thinkingText }}</span>
        </div>
      </div>

      <!-- 🆕 流式正文实时渲染 -->
      <div v-if="!novel && plainPreview" class="bubble-row bubble-row-narrative">
        <div class="bubble bubble-narrative-full">
          <BeautifiedNarrative
            :floor="!!turn"
            class="narrative-body streaming-content"
            :text="plainPreview"
            streaming
            @resize="handleNarrativeResize"
          />
        </div>
      </div>
      <!--
        演出中的草稿：只放出完整的节；流结束清预览后仍留着，直到正式消息领走进度（不回退、不重放）。
        重试会从头再流 —— draftEpoch 变了整块重挂
      -->
      <div v-else-if="!novel && stagedDraft && draftView" class="bubble-row bubble-row-narrative">
        <div class="bubble bubble-narrative-full">
          <StagedNarrative
            :key="draftEpoch"
            :floor="!!turn"
            class="narrative-body"
            :view="draftView"
            :instant="!!fastForwarding || stagedDraft.state.showAll"
            :content="stagedDraft.state.input.content"
            :entrances="draftEntrances.bySection"
            :still-entrances="draftEntrances.still"
            :waiting-text="thinkingText"
            @resize="handleNarrativeResize"
          />
        </div>
      </div>
    </div>

    <div v-if="!novel && turn && !pinnedToBottom" class="latest-dock">
      <AppButton variant="secondary" size="sm" @click="scrollToBottom">
        <i class="fa-solid fa-arrow-down" aria-hidden="true" /> 到最新
      </AppButton>
    </div>
    <!-- 演出控制条：浮在输入框上沿，只给正在演的那一条；可收起（设置 stagedControlsCollapsed） -->
    <Transition name="stage-dock-fade">
      <StageControls
        v-if="!novel && staged.active.value"
        :can-advance="staged.active.value.view.canAdvance"
        :fast-forwarding="fastForwarding !== null"
        :collapsed="s.stagedControlsCollapsed"
        @update:collapsed="s.stagedControlsCollapsed = $event"
        @fast-forward="toggleFastForward"
        @skip-all="skipStage()"
      />
    </Transition>

    <!-- Story v2 后台归档细化状态条（非阻塞：不影响输入框，允许玩家立即开始下一回合） -->
    <div
      v-if="!turn && archiveStatus.visible"
      class="archive-bg-status"
      :class="`is-${archiveStatus.tone}`"
      data-testid="archive-refinement-status"
      role="status"
      aria-live="polite"
    >
      <span class="archive-bg-icon" aria-hidden="true">
        <i
          :class="
            archiveStatus.tone === 'warning'
              ? 'fa-solid fa-triangle-exclamation'
              : 'fa-solid fa-feather-pointed'
          "
        />
      </span>
      <span class="archive-bg-copy">
        <span class="archive-bg-text">{{ archiveStatus.text }}</span>
        <span v-if="archiveStatus.detail" class="archive-bg-detail">{{
          archiveStatus.detail
        }}</span>
      </span>
      <button
        v-if="archiveStatus.canRetry"
        type="button"
        class="archive-bg-action"
        data-testid="archive-refinement-retry"
        @click="game.retryStoryArchiveRefinements()"
      >
        重试
      </button>
      <button
        v-if="archiveStatus.canDismiss"
        type="button"
        class="archive-bg-action"
        aria-label="关闭归档提示"
        @click="game.dismissArchiveEmbeddingWarning()"
      >
        知道了
      </button>
    </div>

    <div v-show="!novel || writing" class="chat-compose">
      <div v-if="novel" class="novel-action-bar">
        <div
          v-if="readingMessage && showTurnActions(readingMessage)"
          class="turn-actions current-actions"
        >
          <slot name="turn-actions" />
        </div>
        <button class="novel-return" type="button" title="收起并保留草稿" @click="writing = false">
          <i class="fa-solid fa-chevron-down" aria-hidden="true" />收起
        </button>
      </div>
      <slot name="before-input" />
      <InputBar
        ref="inputBar"
        :model-value="turn?.input"
        :hint="turn?.hint"
        :disabled="turn ? turn.canCancel : isGenerating"
        :locked="turn?.blocked"
        :locked-reason="turn ? undefined : inputLockedReason"
        :send-disabled="!!turn && !turn.canSend"
        :send-label="turn?.revising ? '生成新分支' : '发送'"
        :stop-label="turn ? '取消生成' : undefined"
        :stopping="!turn && game.currentAgentActivityRun?.status === 'stopping'"
        :hold-options="holdOptions"
        @update:model-value="emit('update:input', $event)"
        @send="sendInput"
        @stop="emit('stop')"
      >
        <template v-if="$slots['after-messages']" #options><slot name="after-messages" /></template>
      </InputBar>
    </div>

    <TurnEntranceStage
      v-if="entrance"
      ref="entranceStage"
      :key="entrance.name"
      :card="entrance"
      :message-id="entranceId"
      @close="closeEntrance"
    />
    <CharacterViewerModal
      v-if="selectedEntrance"
      :name="selectedEntrance.card.name"
      :entrance="selectedEntrance"
      @close="selectedEntrance = undefined"
    />

    <!-- 消息右键菜单 -->
    <Teleport to="body">
      <div
        v-if="ctxMenu"
        ref="ctxMenuEl"
        class="ctx-menu"
        role="menu"
        aria-label="消息操作"
        :style="{ left: ctxMenu.x + 'px', top: ctxMenu.y + 'px' }"
        @keydown="onCtxMenuKeydown"
      >
        <button
          v-if="ctxMenu.canRollback"
          type="button"
          role="menuitem"
          class="ctx-item"
          :disabled="(!turn && game.isAgentCombat) || toolsLocked"
          @click.stop="ctxRollback"
        >
          <i class="fa-solid fa-rotate-left" aria-hidden="true" />
          {{ ctxMenu.role === 'user' ? '回退到这条输入' : '回退本轮' }}
        </button>
        <button
          v-if="ctxMenu.canEdit"
          type="button"
          role="menuitem"
          class="ctx-item"
          :disabled="toolsLocked"
          @click.stop="ctxEditReply"
        >
          <i class="fa-solid fa-pen" aria-hidden="true" /> 编辑回复
        </button>
        <button v-if="ctxMenu.canImage" type="button" role="menuitem" class="ctx-item" disabled>
          <i class="fa-solid fa-image" aria-hidden="true" /> 为这一段配图
        </button>
        <button
          v-if="ctxMenu.canFeedback"
          type="button"
          role="menuitem"
          class="ctx-item"
          @click.stop="ctxFeedback"
        >
          <i class="fa-solid fa-comment-dots" aria-hidden="true" /> 反馈这一段
        </button>
        <button type="button" role="menuitem" class="ctx-item" @click.stop="ctxCopy">
          <i class="fa-solid fa-copy" aria-hidden="true" /> 复制
        </button>
      </div>
    </Teleport>
  </div>
</template>

<style scoped>
.stage-dock-fade-enter-active,
.stage-dock-fade-leave-active {
  transition: opacity var(--motion-duration-base) var(--motion-ease-standard);
}
.stage-dock-fade-leave-active {
  transition-duration: var(--motion-duration-fast);
}
.stage-dock-fade-enter-from,
.stage-dock-fade-leave-to {
  opacity: 0;
}
@media (prefers-reduced-motion: reduce) {
  .stage-dock-fade-enter-active,
  .stage-dock-fade-leave-active {
    transition: none;
  }
}
.chat-compose {
  display: contents;
}
.novel-flow {
  position: relative;
  isolation: isolate;
  min-width: 0;
}
.novel-flow > .chat-compose {
  position: absolute;
  z-index: 2;
  bottom: max(3vh, env(safe-area-inset-bottom));
  align-self: center;
  display: flex;
  flex-direction: column;
  width: min(90%, 70rem);
  border: 1px solid var(--theme-card-border);
  border-radius: var(--theme-radius-md);
  background: color-mix(in srgb, var(--theme-window-bg) 96%, transparent);
  box-shadow: 0 1rem 4rem var(--theme-overlay-bg);
}
.novel-action-bar {
  display: flex;
  align-items: center;
  gap: var(--theme-spacing-sm);
  padding: var(--theme-spacing-xs) var(--theme-spacing-md);
}
.novel-action-bar .turn-actions {
  flex-wrap: nowrap;
  overflow-x: auto;
  min-width: 0;
  margin: 0;
}
.novel-action-bar :deep(.turn-action) {
  flex-shrink: 0;
}
.novel-return {
  display: inline-flex;
  align-items: center;
  gap: var(--theme-spacing-xs);
  flex: none;
  min-height: 2.25rem;
  margin-left: auto;
  border: 0;
  background: none;
  color: var(--theme-primary);
  font: inherit;
  cursor: pointer;
}
@media (max-width: 600px) {
  .novel-flow > .chat-compose {
    width: 100%;
    bottom: env(safe-area-inset-bottom, 0);
  }
}
@media (max-height: 500px) {
  .novel-flow :deep(.turn-composer) {
    max-height: 22dvh;
  }
  .novel-flow :deep(.input-field) {
    max-height: 22dvh;
  }
}
.chat-flow {
  flex: 1;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}
.archive-bg-status {
  display: flex;
  align-items: center;
  gap: var(--theme-spacing-sm);
  padding: var(--theme-spacing-xs) var(--theme-spacing-md);
  border-top: 1px solid var(--theme-card-border);
  background: color-mix(in srgb, var(--theme-primary) 6%, var(--theme-title-bar-bg));
  color: var(--theme-text-secondary);
  font-size: 0.75rem;
  line-height: 1.4;
  flex-shrink: 0;
}
.archive-bg-status.is-warning {
  background: color-mix(in srgb, var(--theme-warning) 10%, var(--theme-title-bar-bg));
  border-top-color: color-mix(in srgb, var(--theme-warning) 35%, var(--theme-card-border));
}
.archive-bg-icon {
  flex: 0 0 auto;
  color: var(--theme-primary);
  font-size: 0.6875rem;
}
.archive-bg-status.is-warning .archive-bg-icon {
  color: var(--theme-warning);
}
.archive-bg-copy {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: baseline;
  gap: var(--theme-spacing-sm);
  overflow: hidden;
}
.archive-bg-text {
  font-weight: 600;
  color: var(--theme-text-primary);
  white-space: nowrap;
}
.archive-bg-detail {
  color: var(--theme-text-muted);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.archive-bg-action {
  flex: 0 0 auto;
  padding: 2px var(--theme-spacing-sm);
  border: 1px solid var(--theme-card-border);
  border-radius: var(--theme-radius-sm, 4px);
  background: var(--theme-card-bg);
  color: var(--theme-primary);
  font-family: inherit;
  font-size: 0.75rem;
  cursor: pointer;
  transition:
    background-color var(--theme-transition-fast),
    color var(--theme-transition-fast);
}
.archive-bg-action:hover {
  background: var(--theme-surface-muted);
  color: var(--theme-text-primary);
}
@media (prefers-reduced-motion: reduce) {
  .archive-bg-action {
    transition: none;
  }
}
.chat-messages {
  flex: 1;
  overflow-y: auto;
  /* 底部留够演出控制条的高度：它浮在输入框上沿，不能盖住最后一条消息的操作条 */
  padding: 24px 20px 56px;
  display: flex;
  flex-direction: column;
  gap: 22px;
}
.floor-heading,
.floor-summary {
  color: var(--theme-text-secondary);
  font-size: 0.8125rem;
  overflow-wrap: anywhere;
}
.floor-heading {
  display: flex;
  flex-wrap: wrap;
  gap: var(--theme-spacing-sm);
  margin-bottom: var(--theme-spacing-sm);
}
.floor-heading span:first-child {
  color: var(--theme-primary);
  font-family: var(--theme-font-title);
}
.floor-summary {
  margin-top: var(--theme-spacing-sm);
  white-space: pre-line;
}
.floor-summary summary {
  cursor: pointer;
  width: fit-content;
}
.latest-dock {
  position: relative;
  height: 0;
  flex-shrink: 0;
  display: flex;
  align-items: flex-end;
  justify-content: center;
  z-index: 1;
}
.latest-dock > * {
  min-height: 36px;
  margin-bottom: var(--theme-spacing-sm);
}
.chat-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  height: 100%;
  max-width: 70ch;
  margin: 0 auto;
  color: var(--theme-text-muted);
  font-size: 1rem;
  font-family: var(--theme-font-title, serif);
}
.chat-empty-glyph {
  font-size: 1.5rem;
  color: color-mix(in srgb, var(--theme-primary) 55%, transparent);
  margin-bottom: 12px;
}
.chat-empty-hint {
  font-size: 0.8125rem;
  margin-top: 8px;
}
.bubble-row {
  display: flex;
  /* 消息入场（design.md §6）：入场缓动 —— 迅速到位、长尾落定，像下一页纸放到桌面上 */
  animation: msg-enter var(--motion-duration-slow) var(--motion-ease-enter) both;
}
@keyframes msg-enter {
  from {
    opacity: 0;
    transform: translateY(12px);
  }
  to {
    opacity: 1;
    transform: translateY(0);
  }
}
@media (prefers-reduced-motion: reduce) {
  .bubble-row {
    animation: none;
  }
}
/* 流式交接与切回原版时，已显示过的消息不重复入场。 */
.bubble-row.bubble-row-settled {
  animation: none;
}
.bubble-row-player,
.bubble-row-narrative {
  justify-content: center;
}

/* 🆕 思考中指示（2026-08-12）：生成态占位 —— 中央居中的低调「正在…」提示 */
.bubble-row-thinking {
  justify-content: center;
  padding: var(--theme-spacing-sm) var(--theme-spacing-md);
}

.thinking-indicator {
  display: inline-flex;
  align-items: center;
  gap: var(--theme-spacing-sm);
  padding: var(--theme-spacing-xs) var(--theme-spacing-md);
  border: 1px solid color-mix(in srgb, var(--theme-primary) 22%, var(--theme-card-border));
  border-radius: var(--theme-radius-sm);
  background: color-mix(in srgb, var(--theme-card-bg) 88%, var(--theme-content-bg));
  color: var(--theme-text-secondary);
  font-size: 0.8125rem;
  font-family: var(--theme-font-body);
}

.thinking-spinner {
  width: 0.875rem;
  height: 0.875rem;
  flex: 0 0 auto;
  border: 2px solid color-mix(in srgb, var(--theme-primary) 25%, transparent);
  border-top-color: var(--theme-primary);
  border-radius: 50%;
  animation: thinking-spin 0.8s linear infinite;
}

@keyframes thinking-spin {
  to {
    transform: rotate(360deg);
  }
}
/* 正文列已经是屏宽 50%，宽度由布局决定而非 ch 上限 ——
   原先 72ch 会在宽屏上把正文钉在中间、两侧留出大片空白。 */
.bubble {
  width: 100%;
  max-width: 100%;
  padding: 10px 14px;
  border-radius: var(--theme-radius-md, 8px);
  font-size: 0.875rem;
  line-height: 1.6;
}
/* 玩家发言 — 手稿旁注: 淡金底 + 整圈细描边 */
.bubble-player {
  overflow-wrap: anywhere;
  background: color-mix(in srgb, var(--theme-primary) 6%, var(--theme-card-bg));
  color: var(--theme-text-primary);
  text-align: left;
  border: 1px solid color-mix(in srgb, var(--theme-primary) 30%, var(--theme-card-border));
}
/* 叙事正文 — 书页而非卡片: 无边框无底色，靠留白与衬线成页 */
.bubble-narrative-full {
  width: 100%;
  max-width: 100%;
  padding: 4px 8px;
  color: var(--theme-text-primary);
  font-size: 0.9375rem;
  line-height: 1.8;
  text-align: left;
}

/* ===== 叙事正文 ===== */
.narrative-body {
  font-family: var(--theme-font-title, 'Noto Serif SC', serif);
  color: var(--theme-text-primary);
  line-height: 1.8;
  text-wrap: pretty;
}

/* 叙事正文段落排版 */
.narrative-body :deep(p) {
  text-indent: 2em;
  margin: 0 0 0.6em;
}
.narrative-body :deep(p:last-child) {
  margin-bottom: 0;
}

.bubble-prefix {
  font-weight: 600;
  font-size: 0.75rem;
  color: var(--theme-text-muted);
  margin-right: 6px;
  font-family: system-ui, sans-serif;
}
.bubble-time {
  display: block;
  font-size: 0.6875rem;
  color: var(--theme-text-muted);
  margin-top: 4px;
}
/* ===== 流式正文 ===== */
.streaming-content {
  /* 流式渲染时使用闪烁光标提示正在输出 */
  position: relative;
}
.streaming-content::after {
  content: '▍';
  animation: cursor-blink 1s steps(1) infinite;
  color: var(--theme-primary);
  opacity: 0.8;
}
@keyframes cursor-blink {
  0%,
  100% {
    opacity: 1;
  }
  50% {
    opacity: 0;
  }
}

/* ===== 系统消息 ===== */
.bubble-row-system {
  justify-content: center;
}

/* 折叠通知条 */
.floor-notice {
  width: 100%;
  margin: 6px 0;
}
.floor-notice-heading {
  list-style: none;
  box-sizing: border-box;
}
.floor-notice-heading::-webkit-details-marker {
  display: none;
}
.floor-notice[open] .system-notif-chevron {
  transform: rotate(90deg);
}
.floor-notice-content {
  padding: 8px 14px;
  font-size: 0.8125rem;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  color: var(--theme-text-secondary);
}
.floor-notice-heading,
.system-notif {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 14px;
  border-radius: var(--theme-radius-md, 8px);
  background: color-mix(in srgb, var(--theme-surface-muted) 70%, transparent);
  border: 1px solid var(--theme-card-border);
  cursor: pointer;
  max-width: 100%;
  width: 100%;
  font-size: 0.8125rem;
  color: var(--theme-text-secondary);
  transition:
    background 0.15s,
    border-color 0.15s;
  user-select: none;
}
.floor-notice-heading:hover,
.system-notif:hover {
  background: var(--theme-surface-hover, var(--theme-card-bg));
  border-color: color-mix(in srgb, var(--theme-primary) 35%, var(--theme-card-border));
}
.system-notif-icon {
  font-size: 0.8125rem;
  opacity: 0.7;
  width: 1.125rem;
  text-align: center;
}
.system-notif-text {
  flex: 1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.system-notif-chevron {
  font-size: 0.625rem;
  opacity: 0.5;
  transition: transform 0.2s;
}

/* 展开卡片 */
.system-card-wrapper {
  max-width: 100%;
  width: 100%;
}

/* 通知条 ⇄ 卡片的切换（动效 v1）：只动 opacity / transform，行高的变化不做过渡
   （design.md §1 禁止过渡布局属性）；原点在顶部，读起来是「从通知条处展开」 */
.card-unfold-enter-active {
  transform-origin: top center;
  transition:
    opacity var(--motion-duration-base) var(--motion-ease-standard),
    transform var(--motion-duration-slow) var(--motion-ease-enter);
}
.card-unfold-leave-active {
  transition: opacity var(--motion-duration-instant) var(--motion-ease-exit);
}
.card-unfold-enter-from {
  opacity: 0;
  transform: translateY(-4px) scaleY(0.96);
}
.card-unfold-leave-to {
  opacity: 0;
}

/* ===== 上一回合未完成横幅（GAME-09）===== */
.turn-unfinished {
  width: 100%;
}

/* ===== 已废弃的尝试（GAME-10）=====
   压低到几乎只是一行旁注：默认收起，展开后正文也整体减淡，读得到但不像故事。 */
.bubble-row-discarded {
  justify-content: center;
}
.discarded-attempts {
  width: 100%;
  padding: 0 8px;
}
.discarded-toggle {
  display: inline-flex;
  align-items: baseline;
  gap: 6px;
  padding: 3px 6px;
  border: 1px dashed var(--theme-card-border);
  border-radius: var(--theme-radius-sm, 4px);
  background: none;
  color: var(--theme-text-muted);
  font-family: var(--theme-font-body, system-ui, sans-serif);
  font-size: 0.75rem;
  cursor: pointer;
}
.discarded-toggle small {
  font-size: 0.6875rem;
  opacity: 0.8;
}
.discarded-toggle:hover {
  color: var(--theme-text-secondary);
}
.discarded-toggle:focus-visible {
  outline: 2px solid var(--theme-primary);
  outline-offset: 2px;
}
.discarded-chevron {
  font-size: 0.625rem;
  transition: transform 150ms ease;
}
.discarded-chevron.is-open {
  transform: rotate(90deg);
}
.discarded-body {
  margin-top: var(--theme-spacing-sm, 8px);
  padding-left: var(--theme-spacing-md, 12px);
  border-left: 2px solid var(--theme-card-border);
  opacity: 0.6;
  font-size: 0.875rem;
  line-height: 1.7;
}
.discarded-narrative + .discarded-narrative {
  margin-top: var(--theme-spacing-md, 12px);
}
@media (prefers-reduced-motion: reduce) {
  .discarded-chevron {
    transition: none;
  }
}

/* ===== 最新一回合的操作条（GAME-04）=====
   常显但压低（叙事优先）：悬停该回合 / 键盘聚焦进来时才提亮到正常对比度。 */
.turn-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--theme-spacing-xs, 4px);
  margin-top: var(--theme-spacing-sm, 8px);
  font-family: var(--theme-font-body, system-ui, sans-serif);
  font-size: 0.75rem;
  line-height: 1.4;
  opacity: 0.6;
  transition: opacity 150ms ease;
}
.turn-actions.current-actions {
  opacity: 1;
}
.turn-actions.current-actions :deep(.turn-action:not(:disabled)) {
  color: var(--theme-text-secondary);
}
@media (max-width: 899px) {
  .turn-actions.current-actions :deep(.turn-action) {
    min-height: 44px;
  }
}
.turn-actions-player {
  justify-content: flex-start;
  padding: 0 var(--theme-spacing-sm, 8px);
}
.bubble-row:hover .turn-actions,
.turn-actions:hover,
.turn-actions:focus-within {
  opacity: 1;
}
.turn-actions :deep(.turn-action) {
  display: inline-flex;
  min-height: 36px;
  align-items: center;
  gap: 5px;
  padding: 3px 8px;
  border: 1px solid transparent;
  border-radius: var(--theme-radius-sm, 4px);
  background: none;
  color: var(--theme-text-muted);
  font: inherit;
  cursor: pointer;
  transition:
    color 150ms ease,
    background 150ms ease,
    border-color 150ms ease;
}
.turn-actions :deep(.turn-action:hover:not(:disabled)) {
  color: var(--theme-text-primary);
  background: var(--theme-surface-hover, var(--theme-card-bg));
  border-color: var(--theme-card-border);
}
.turn-actions :deep(.turn-action:focus-visible) {
  outline: 2px solid var(--theme-primary);
  outline-offset: 1px;
  color: var(--theme-text-primary);
}
.turn-actions :deep(.turn-action:disabled) {
  cursor: not-allowed;
  opacity: 0.5;
}
.turn-actions :deep(.turn-action i) {
  font-size: 0.6875rem;
  opacity: 0.85;
}
.turn-actions-note {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 3px 4px;
  color: var(--theme-text-muted);
}
@media (prefers-reduced-motion: reduce) {
  .turn-actions,
  .turn-actions :deep(.turn-action) {
    transition: none;
  }
}

/* ===== 右键菜单 ===== */
.ctx-menu {
  position: fixed;
  z-index: 9999;
  min-width: 160px;
  background: var(--theme-content-bg);
  border: 1px solid var(--theme-card-border);
  border-radius: var(--theme-radius-sm, 4px);
  box-shadow: var(--theme-shadow-md, 0 4px 12px rgba(0, 0, 0, 0.25));
  padding: 4px;
  display: flex;
  flex-direction: column;
  gap: 2px;
  font-family: system-ui, sans-serif;
}
.ctx-item {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 7px 10px;
  border: none;
  background: none;
  color: var(--theme-text-primary);
  font-size: 0.8125rem;
  font-family: inherit;
  cursor: pointer;
  border-radius: var(--theme-radius-sm, 4px);
  text-align: left;
}
.ctx-item:hover:not(:disabled),
.ctx-item:focus-visible {
  background: var(--theme-surface-hover, var(--theme-card-bg));
}
.ctx-item:focus-visible {
  outline: 2px solid var(--theme-primary);
  outline-offset: -2px;
}
.ctx-item:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}
.ctx-item i {
  width: 1rem;
  text-align: center;
  opacity: 0.8;
}
</style>
