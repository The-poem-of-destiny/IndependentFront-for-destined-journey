<script setup lang="ts">
import { computed, onMounted, onBeforeUnmount, proxyRefs, ref, watch } from 'vue';
import { rememberPlaytestLastSession, useTurnControls } from '../../lib/use-turn-controls';
import { useNsfwText } from '../../composables/useNsfwText';
import { row } from '@engine/turn/actions/shared';
import { stripStoryBackgrounds } from '@engine/story/story-backgrounds';
import TurnDialogs from './TurnDialogs.vue';
import TurnComposer from './TurnComposer.vue';
import TurnChoices from './TurnChoices.vue';
import { useGameStore } from '../../stores/game-store';
import { useSettingsStore } from '../../stores/settings-store';
import { useFloorSurface } from '../../lib/use-floor-surface';
import { useWanxiang } from '../../composables/useWanxiang';
import WanxiangScenery from './WanxiangScenery.vue';
import WanxiangEmblem from './WanxiangEmblem.vue';
import TopBar from './TopBar.vue';
import SideToolbar from './SideToolbar.vue';
import ChatFlow from './ChatFlow.vue';
import ScenePanel from './ScenePanel.vue';
import StatusHUD from './StatusHUD.vue';
import AppModal from '../shared/AppModal.vue';
import ItemsPanel from './ItemsPanel.vue';
import CharacterListPanel from './CharacterListPanel.vue';
import QuestsPanel from './QuestsPanel.vue';
import PlotPanel from './PlotPanel.vue';
import MemoryPanel from './MemoryPanel.vue';
import SnapshotPanel from './SnapshotPanel.vue';
import CgGalleryPanel from './CgGalleryPanel.vue';
import MapPanel from './MapPanel.vue';
import CalendarPanel from './CalendarPanel.vue';
import StateEditorPanel from './StateEditorPanel.vue';
import DebugPanel from './DebugPanel.vue';
import MiniPlayer from './MiniPlayer.vue';
import { LOCAL_COMBAT_ENABLED } from '@engine/turn/actions/combat';
import CombatPanel from './combat/CombatPanel.vue';
import GameMenu from './GameMenu.vue';
import WorkshopCardAccess from '../workshop/WorkshopCardAccess.vue';
import { provideWorkshopCards } from '../../lib/workshop-cards';
import PlaytestFeedbackModal from './PlaytestFeedbackModal.vue';
import PlaytestSurveyModal from '../shared/PlaytestSurveyModal.vue';
import type { PlaytestExcerpt, PlaytestReportCategory } from '@engine/types/types-playtest';
import FxGameLayer from '../fx/FxGameLayer.vue';
import { useFxEnabled } from '../../lib/fx-gate';
import PluginSurfaceLayer from './PluginSurfaceLayer.vue';
import { usePluginRuntimeStore } from '../../stores/plugin-runtime-store';
import { hasOpenDialog } from '../../lib/modal-focus';
const game = useGameStore();
const fxEnabled = useFxEnabled();
const pluginRuntime = usePluginRuntimeStore();
const s = useSettingsStore().settings;
const filter = useNsfwText();
const chatFlowRef = ref<InstanceType<typeof ChatFlow> | null>(null);
const scenePanel = ref<InstanceType<typeof ScenePanel>>();
const mobileTabs = [
  { id: 'chat', label: '故事', icon: 'fa-book-open' },
  { id: 'scene', label: '场景', icon: 'fa-compass' },
  { id: 'status', label: '状态', icon: 'fa-user' },
  { id: 'tools', label: '工具', icon: 'fa-toolbox' },
] as const;
const mobileTab = ref<(typeof mobileTabs)[number]['id']>('chat');
function showStory() {
  mobileTab.value = 'chat';
}

const session = useTurnControls(chatFlowRef, showStory);
const turn = proxyRefs(session);
const novel = computed(() => turn.ready && s.readingMode === 'novel');
watch(novel, showStory);
watch(
  () => [novel.value, turn.error, turn.draft, turn.gift, turn.revise, turn.notice] as const,
  ([reading, ...alerts]) => {
    if (reading && alerts.some(Boolean)) chatFlowRef.value?.revealComposer();
  },
  { flush: 'post' },
);
const { floor, scene, music: showMiniPlayer } = useFloorSurface(session);
const workshopCards = provideWorkshopCards(floor, () => !!turn.gift);
const { wanxiang, atlas } = useWanxiang(scene, floor);
const menuOpen = ref(false);
const surveyOpen = ref(false);
/**
 * 实机测试反馈表单。不占 `game.activeModal` 单选位（它不是页面级信息面板），
 * 开着时 Esc 由 AppModal 经 hasOpenDialog() 让路，与其他浮层同一条路。
 */
const feedback = ref<{
  open: boolean;
  excerpt: PlaytestExcerpt | null;
  category: PlaytestReportCategory;
  turn?: number;
}>({ open: false, excerpt: null, category: 'bug' });

function currentSaveId(): string | null {
  return turn.active?.saveId ?? game.activeSaveId;
}

/** 菜单入口：候选摘录取最新一段正文及其前一条玩家输入（玩家不勾就不附带） */
function openFeedbackFromMenu() {
  const history = turn.chat?.history;
  if (history && history.length > 0) {
    const lastStory = [...history].reverse().find((f) => f.kind !== 'local');
    const turnIdx = lastStory ? history.findIndex((f) => f.id === lastStory.id) : undefined;
    feedback.value = {
      open: true,
      category: 'bug',
      turn: turnIdx !== undefined && turnIdx >= 0 ? turnIdx : undefined,
      excerpt: lastStory
        ? {
            playerInput: filter(lastStory.data.input),
            narrative: filter(stripStoryBackgrounds(lastStory.data.text)),
          }
        : null,
    };
    return;
  }
  const list = game.messages;
  const lastAssistant = [...list].reverse().find((m) => m.role === 'assistant');
  const lastUser = [...list].reverse().find((m) => m.role === 'user');
  feedback.value = {
    open: true,
    category: 'bug',
    turn: lastAssistant?.turn,
    excerpt: lastAssistant
      ? { playerInput: lastUser?.content ?? '', narrative: lastAssistant.content }
      : null,
  };
}

function openFeedbackForMessage(payload: {
  messageId: string;
  turn?: number;
  excerpt: PlaytestExcerpt;
}) {
  feedback.value = {
    open: true,
    category: 'narrative',
    turn: payload.turn,
    excerpt: payload.excerpt,
  };
}

function handleRegenerate() {
  void turn.regenerate();
}

function handleStop() {
  turn.cancel();
}
const turnTitle = computed(() => {
  const location = turn.ready ? row(turn.active?.data.stat.世界).地点 : undefined;
  return {
    title:
      typeof floor.notes.name === 'string' && floor.notes.name.trim()
        ? filter(floor.notes.name)
        : (typeof location === 'string' && filter(location).split('-').pop()) || '冒险之途',
    index: turn.ready && turn.view ? turn.view.history.length - 1 : 0,
  };
});

watch(
  [currentSaveId, () => turnTitle.value.index, () => game.messages.length],
  ([saveId, floorTurn]) => {
    if (!saveId) return;
    const legacyTurn = [...game.messages].reverse().find((m) => m.role === 'assistant')?.turn;
    rememberPlaytestLastSession({
      saveId,
      turn: turn.active ? floorTurn : legacyTurn,
    });
  },
  { immediate: true },
);

function editReply() {
  if (!turn.active || turn.blocked || turn.hasChildren) return;
  turn.clearError();
  turn.savedEdit = turn.active.data.raw;
}

function onKeyDown(e: KeyboardEvent) {
  if (s.developerMode && e.altKey && e.shiftKey && e.code === 'KeyD') {
    e.preventDefault();
    if (game.activeModal === 'debug') floor.close();
    else if (!hasOpenDialog()) floor.open('debug');
    return;
  }
  if (e.key !== 'Escape' || menuOpen.value || hasOpenDialog() || game.activeModal) return;
  if (
    turn.panel ||
    turn.library ||
    turn.editor ||
    turn.confirming ||
    turn.savedEdit !== undefined ||
    showMiniPlayer.value ||
    chatFlowRef.value?.ctxMenuOpen
  )
    return;
  const focused = pluginRuntime.focusedSurfaceId;
  if (focused != null) {
    e.preventDefault();
    pluginRuntime.closeSurface(focused);
    return;
  }
  if (chatFlowRef.value?.dismissNovel()) {
    e.preventDefault();
    return;
  }
  if (mobileTab.value !== 'chat' && window.matchMedia?.('(max-width: 899px)').matches) {
    showStory();
    return;
  }
  menuOpen.value = true;
}
watch(
  () => s.developerMode,
  (enabled) => {
    if (!enabled && game.activeModal === 'debug') floor.close();
  },
);
onMounted(() => window.addEventListener('keydown', onKeyDown, true));
onBeforeUnmount(() => window.removeEventListener('keydown', onKeyDown, true));
function onModalOpenChange(open: boolean) {
  if (!open) floor.close();
}
</script>

<template>
  <div
    class="game-page-layout"
    :style="wanxiang?.style"
    :data-wanxiang-land="wanxiang?.land"
    :data-wanxiang-paper="wanxiang?.paper"
    :data-wanxiang-weather="wanxiang?.weather"
  >
    <!-- 界面特效（闸门关时整段不渲染，布局与今天一致）；fixed 覆盖层，不是 flex 项 -->
    <FxGameLayer v-if="fxEnabled" />
    <TopBar
      v-if="!novel"
      :turn="turnTitle"
      :allow-novel="turn.ready"
      @open-menu="menuOpen = true"
      @open-novel="s.readingMode = 'novel'"
    />
    <div v-if="!turn.ready" class="save-loading turn-loading" role="status">
      <TurnComposer :session="session" />
    </div>
    <template v-else>
      <nav v-if="!novel" class="game-tabs" aria-label="游戏面板">
        <button
          v-for="tab in mobileTabs"
          :key="tab.id"
          type="button"
          :aria-pressed="mobileTab === tab.id"
          @click="mobileTab = tab.id"
        >
          <i class="fa-solid" :class="tab.icon" aria-hidden="true"></i>{{ tab.label }}
        </button>
      </nav>
      <div
        class="game-body"
        :class="{ 'rail-collapsed': game.sidebarCollapsed }"
        :data-pane="mobileTab"
      >
        <SideToolbar
          v-if="!novel"
          :busy="!turn.canLeave"
          :blocked="turn.blocked"
          :combat="turn.battleEnabled && !turn.revise"
          :fighting="!!turn.currentBattle || turn.hostingBattle"
          @tool-click="floor.open"
        />
        <ScenePanel
          v-if="!novel"
          ref="scenePanel"
          :cast="chatFlowRef?.sceneCast"
          :turn-floor="turn.active?.data"
          :weather-label="wanxiang?.weatherLabel"
          :turn-busy="turn.busy"
          @tool-click="floor.open"
        >
          <WanxiangScenery v-if="wanxiang" side="left" :scene="wanxiang" :atlas="atlas" />
        </ScenePanel>
        <ChatFlow
          ref="chatFlowRef"
          :turn="turn.chat"
          :is-generating="turn.busy"
          :system-events-visible="s.systemEventsVisible"
          :system-event-filters="s.systemEventFilters"
          :streaming-text="turn.preview"
          @scene-entrance="scenePanel?.enter($event)"
          @open-menu="menuOpen = true"
          @update:input="turn.input = $event"
          @send="turn.send"
          @select-option="turn.pickChoice($event)"
          @stop="handleStop"
          @edit-reply="editReply"
          @feedback="openFeedbackForMessage"
        >
          <template v-if="turn.active" #turn-actions>
            <button
              v-if="turn.active.parentId"
              class="turn-action"
              type="button"
              :disabled="turn.blocked"
              @click="turn.rollback()"
            >
              <i class="fa-solid fa-rotate-left" aria-hidden="true"></i>回退
            </button>
            <template v-if="turn.active.data.runtime.kind === 'story' && !turn.revise">
              <button
                type="button"
                class="turn-action"
                :disabled="turn.blocked || turn.endpointMissing || !turn.endpoints.length"
                @click="handleRegenerate"
              >
                <i class="fa-solid fa-rotate" aria-hidden="true"></i>重新生成
              </button>
              <button
                type="button"
                class="turn-action"
                :disabled="turn.blocked || turn.hasChildren"
                :title="turn.hasChildren ? '此楼已有后续回复或操作' : undefined"
                @click="turn.recalculate"
              >
                <i class="fa-solid fa-arrows-rotate" aria-hidden="true"></i>重新更新变量
              </button>
            </template>
            <button type="button" class="turn-action" @click="floor.open('records')">
              <i class="fa-solid fa-book-open" aria-hidden="true"></i>回合记录
            </button>
          </template>
          <template v-if="turn.options.length && !turn.blocked && !turn.revise" #after-messages>
            <TurnChoices
              :items="turn.options"
              :disabled="turn.busy"
              :can-request="!turn.endpointMissing && !!turn.endpoints.length"
              @pick="turn.pickChoice"
            />
          </template>
          <template #before-input><TurnComposer :session="session" /></template>
        </ChatFlow>
        <StatusHUD
          v-if="!novel"
          :turn-floor="turn.active?.data"
          :turn-user="turn.view?.history[0]?.data.creation?.name ?? turn.rules?.prompt?.user"
          :turn-busy="turn.busy"
          @tool-click="floor.open"
        >
          <WanxiangScenery v-if="wanxiang" side="right" :scene="wanxiang" />
          <template v-if="wanxiang" #emblem>
            <WanxiangEmblem :scene="wanxiang" :atlas="atlas" />
          </template>
        </StatusHUD>
        <PluginSurfaceLayer />
      </div>
    </template>

    <MiniPlayer :open="showMiniPlayer" @close="showMiniPlayer = false" />
    <WorkshopCardAccess v-if="workshopCards.editing.value !== undefined" />
    <GameMenu
      :open="menuOpen"
      turn
      :locked="!turn.canLeave"
      @close="menuOpen = false"
      @navigate="turn.navigate($event)"
      @feedback="openFeedbackFromMenu"
      @survey="surveyOpen = true"
    />
    <!-- 实机测试反馈（菜单「反馈」/ 正文右键「反馈这一段」两个入口共用） -->
    <PlaytestFeedbackModal
      :open="feedback.open"
      :excerpt="feedback.excerpt"
      :default-category="feedback.category"
      :turn="feedback.turn"
      :save-id="currentSaveId()"
      @close="feedback.open = false"
    />
    <!-- 实机测试结构化问卷（中心服下发非空问卷时由游戏菜单进入） -->
    <PlaytestSurveyModal
      :open="surveyOpen"
      entry="menu"
      :turn="turnTitle.index"
      :save-id="currentSaveId()"
      @close="surveyOpen = false"
    />
    <TurnDialogs :session="session" />
    <template v-if="turn.ready">
      <CombatPanel
        v-if="turn.battle.open || turn.battle.minimized"
        :key="JSON.stringify([turn.active?.saveId, turn.active?.id])"
        :battle="turn.battle"
        @reopen="floor.open('combat')"
      />
      <CombatPanel v-else-if="LOCAL_COMBAT_ENABLED && game.activeModal === 'combat'" />

      <AppModal
        title="背包 / 装备 / 技能"
        :open="game.activeModal === 'items'"
        size="xxl"
        closable
        @close="floor.close()"
        @update:open="onModalOpenChange"
      >
        <ItemsPanel />
      </AppModal>
      <AppModal
        title="角色列表"
        :open="game.activeModal === 'characters'"
        size="xxl"
        closable
        @close="floor.close()"
        @update:open="onModalOpenChange"
      >
        <CharacterListPanel />
      </AppModal>
      <AppModal
        title="任务"
        :open="game.activeModal === 'quests'"
        size="xxl"
        closable
        @close="floor.close()"
        @update:open="onModalOpenChange"
      >
        <QuestsPanel />
      </AppModal>
      <AppModal
        title="剧情规划"
        :open="game.activeModal === 'plot'"
        size="xxl"
        closable
        @close="floor.close()"
        @update:open="onModalOpenChange"
      >
        <PlotPanel />
      </AppModal>
      <AppModal
        title="记忆"
        :open="game.activeModal === 'memory'"
        size="xxl"
        closable
        @close="floor.close()"
        @update:open="onModalOpenChange"
      >
        <MemoryPanel :session="session" />
      </AppModal>
      <AppModal
        title="快照"
        :open="game.activeModal === 'snapshots'"
        size="md"
        closable
        @close="floor.close()"
        @update:open="onModalOpenChange"
      >
        <SnapshotPanel />
      </AppModal>
      <AppModal
        title="CG 图鉴"
        :open="game.activeModal === 'gallery'"
        size="xxl"
        closable
        @close="floor.close()"
        @update:open="onModalOpenChange"
      >
        <CgGalleryPanel />
      </AppModal>
      <AppModal
        title="地图"
        :open="game.activeModal === 'map'"
        size="xxl"
        closable
        @close="floor.close()"
        @update:open="onModalOpenChange"
      >
        <MapPanel />
      </AppModal>
      <AppModal
        title="日历"
        :open="game.activeModal === 'calendar'"
        size="xxl"
        closable
        @close="floor.close()"
        @update:open="onModalOpenChange"
      >
        <CalendarPanel />
      </AppModal>
      <!-- 变量修改器（状态树协议 T11）：通栏版式，页头与关闭按钮由面板自己画；Esc / 点遮罩照常关 -->
      <AppModal
        title="变量"
        :open="game.activeModal === 'variables'"
        size="full"
        bare
        @close="floor.close()"
        @update:open="onModalOpenChange"
      >
        <StateEditorPanel @close="floor.close()" />
      </AppModal>
      <AppModal
        title="调试 & 导出"
        :open="s.developerMode && game.activeModal === 'debug'"
        size="xxl"
        closable
        @close="floor.close()"
        @update:open="onModalOpenChange"
      >
        <DebugPanel />
      </AppModal>
    </template>
  </div>
</template>

<style scoped>
.save-loading {
  flex: 1;
  align-self: center;
  padding: var(--theme-spacing-lg);
  color: var(--theme-text-secondary);
  text-align: center;
}

.turn-loading {
  width: min(100%, 32rem);
  min-height: 0;
  display: flex;
  align-items: center;
  justify-content: center;
}

.game-page-layout {
  display: flex;
  flex-direction: column;
  height: 100vh;
  height: 100dvh;
  width: 100%;
  min-width: 0;
  background: var(--theme-window-bg);
  color: var(--theme-text-primary);
  overflow: hidden;
}
/* 三分屏比例（PC 16:9）: 左 25% (工具栏 + 场景栏) | 正文 50% | 状态栏 25%
   --rail-w 是工具栏实宽，ScenePanel 用 calc(25% - var(--rail-w)) 补足左侧那 25%，
   所以侧栏折叠时场景栏自动吃掉让出的宽度，左块恒为 25%。 */
.game-body {
  --rail-w: 4.2rem;
  /* 插件 overlay（position:absolute; inset:0）的定位参照 */
  position: relative;
  display: flex;
  flex: 1;
  overflow: hidden;
}
.game-body.rail-collapsed {
  --rail-w: 1.925rem;
}
.game-tabs {
  display: none;
}
/* 演出中允许直接回到最新一段，两个浮动按钮不能互相遮挡。 */
.game-body :deep(.latest-dock:has(+ .stage-dock)) {
  bottom: 3.25rem;
}
/* 同一组面板按可用宽度折叠，切换时保留各自的滚动位置与输入。 */
@media (max-width: 899px) {
  .game-tabs {
    display: flex;
    flex: none;
    border-bottom: 1px solid var(--theme-card-border);
    background: var(--theme-tab-bar-bg);
  }
  .game-tabs button {
    display: inline-flex;
    justify-content: center;
    align-items: center;
    flex: 1;
    gap: var(--theme-spacing-sm);
    min-height: 2.75rem;
    padding: var(--theme-spacing-xs);
    color: var(--theme-text-secondary);
    font-family: var(--theme-font-title);
    font-size: 0.875rem;
    border: 0;
    border-bottom: 2px solid transparent;
    cursor: pointer;
    background: transparent;
    transition: color var(--theme-transition-fast);
  }
  .game-tabs button[aria-pressed='true'] {
    color: var(--theme-primary);
    border-bottom-color: var(--theme-primary);
  }
  .game-body:not([data-pane='tools']) > :deep(.side-toolbar),
  .game-body:not([data-pane='scene']) > :deep(.scene-panel),
  .game-body:not([data-pane='chat']) > :deep(.chat-flow),
  .game-body:not([data-pane='status']) > :deep(.status-hud) {
    display: none;
  }
  .game-body > :deep(.scene-panel),
  .game-body > :deep(.status-hud) {
    width: 100%;
    min-width: 0;
    zoom: 1;
    border: 0;
  }
  .game-body > :deep(.side-toolbar) {
    width: 100%;
    display: grid;
    align-content: start;
    grid-template-columns: repeat(auto-fit, minmax(5.75rem, 1fr));
    gap: var(--theme-spacing-md);
    padding: var(--theme-spacing-lg);
    border: 0;
  }
  .game-body :deep(.side-toolbar .tool-btn) {
    min-height: 4.5rem;
    justify-content: center;
    margin: 0;
    gap: var(--theme-spacing-sm);
  }
  .game-body :deep(.side-toolbar .tool-label) {
    display: block !important;
  }
  .game-body :deep(.side-toolbar .collapse-toggle) {
    display: none;
  }
  .game-body :deep(.chat-messages) {
    padding: var(--theme-spacing-lg) var(--theme-spacing-md) 3.75rem;
  }
}
.placeholder-panel {
  padding: 2.5rem;
  text-align: center;
  color: var(--theme-text-muted);
  font-size: 0.875rem;
  min-height: 12.5rem;
  display: flex;
  align-items: center;
  justify-content: center;
}
/* Panel content inside modals needs explicit height to scroll */
:deep(.modal-body) > :first-child {
  max-height: 55vh;
  overflow-y: auto;
}
</style>
