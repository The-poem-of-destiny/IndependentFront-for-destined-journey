<script setup lang="ts">
import { computed } from 'vue';
import { useGameStore } from '../../stores/game-store';
import { useAudioStore } from '../../stores/audio-store';
import { useSettingsStore } from '../../stores/settings-store';
import { usePluginContributions } from '../../composables/usePluginContributions';

const props = defineProps<{
  busy?: boolean;
  blocked?: boolean;
  combat?: boolean;
  fighting?: boolean;
}>();
const game = useGameStore();
const audio = useAudioStore();
const settings = useSettingsStore().settings;

/** 播放中给音乐图标一点低幅呼吸（仅 opacity，不碰布局属性） */
const musicPlaying = computed(() => audio.state.music.status === 'playing');

const emit = defineEmits<{
  toolClick: [id: string];
}>();

const allTools = [
  { id: 'combat', label: '战斗', icon: 'fa-solid fa-shield-halved' },
  { id: 'items', label: '背包', icon: 'fa-solid fa-box' },
  { id: 'characters', label: '角色', icon: 'fa-solid fa-users' },
  { id: 'quests', label: '任务', icon: 'fa-solid fa-scroll' },
  { id: 'map', label: '地图', icon: 'fa-solid fa-map' },
  { id: 'calendar', label: '日历', icon: 'fa-solid fa-calendar-days' },
  { id: 'memory', label: '记忆', icon: 'fa-solid fa-brain' },
  { id: 'plot', label: '剧情', icon: 'fa-solid fa-book-open' },
  { id: 'snapshots', label: '快照', icon: 'fa-solid fa-clock-rotate-left' },
  // 变量修改器（状态树协议 T11）：常驻、不需要开发者模式（设计 §9 #13）
  { id: 'variables', label: '变量', icon: 'fa-solid fa-table-list' },
  { id: 'gallery', label: '图鉴', icon: 'fa-solid fa-images' },
  { id: 'preset', label: '预设', icon: 'fa-solid fa-sliders' },
  { id: 'audio', label: '音乐', icon: 'fa-solid fa-music' },
  { id: 'actions', label: '行动', icon: 'fa-solid fa-hand-sparkles' },
  { id: 'journal', label: '讨论', icon: 'fa-solid fa-comments' },
  { id: 'branches', label: '分支', icon: 'fa-solid fa-code-branch' },
  { id: 'records', label: '记录', icon: 'fa-solid fa-clipboard-list' },
  { id: 'debug', label: '调试', icon: 'fa-solid fa-bug' },
];
const tools = computed(() =>
  allTools.filter(
    (tool) =>
      (tool.id !== 'debug' || settings.developerMode) && (tool.id !== 'combat' || props.combat),
  ),
);

/**
 * 插件贡献的按钮（插件系统设计 §5.7）：追加在内置工具列末尾。
 * `game.toolbar` 是本来的槽位；`game.overlay` 没有自己的入口位置，触发按钮也放在这里
 * （点一下打开覆盖层，覆盖层自己带关闭）。标签只做文本插值，图标只认宿主重编码的 PNG。
 */
const pluginTools = usePluginContributions();
const pluginButtons = pluginTools.entriesFor('game.toolbar', 'game.overlay');

function handleClick(id: string) {
  emit('toolClick', id);
}
</script>

<template>
  <nav class="side-toolbar" :class="{ collapsed: game.sidebarCollapsed }">
    <button
      v-for="tool in tools"
      :key="tool.id"
      class="tool-btn"
      :data-tool="tool.id"
      :disabled="
        tool.id === 'actions' ||
        (tool.id === 'combat' && !fighting && blocked) ||
        (tool.id === 'journal' && blocked) ||
        (tool.id === 'preset' && busy)
      "
      :title="tool.label"
      :aria-label="tool.label"
      @click="handleClick(tool.id)"
    >
      <i :class="[tool.icon, { breathing: tool.id === 'audio' && musicPlaying }]" />
      <span v-show="!game.sidebarCollapsed" class="tool-label">{{ tool.label }}</span>
    </button>
    <button
      v-for="entry in pluginButtons"
      :key="entry.key"
      class="tool-btn plugin-tool"
      :data-plugin-tool="entry.key"
      :title="`${entry.label}（插件：${entry.pluginName}）`"
      :aria-label="`${entry.label}（插件：${entry.pluginName}）`"
      @click="pluginTools.open(entry)"
    >
      <img v-if="entry.icon" class="plugin-tool-icon" :src="entry.icon" alt="" />
      <i v-else class="fa-solid fa-puzzle-piece" aria-hidden="true" />
      <span v-show="!game.sidebarCollapsed" class="tool-label">{{ entry.label }}</span>
    </button>
    <button
      class="collapse-toggle"
      :title="game.sidebarCollapsed ? '展开侧栏' : '折叠侧栏'"
      :aria-expanded="!game.sidebarCollapsed"
      :aria-label="game.sidebarCollapsed ? '展开侧栏' : '折叠侧栏'"
      @click="game.toggleSidebar()"
    >
      {{ game.sidebarCollapsed ? '▶' : '◀' }}
    </button>
  </nav>
</template>

<style scoped>
/* 宽度由 GamePage 的 --rail-w 统一供给（展开 4.2rem / 折叠 1.925rem，较原先各收窄 30%），
   ScenePanel 读同一个变量补足左侧 25%，两边不会算岔。
   刻意不做 width 过渡 —— design.md §1 禁止布局属性过渡，且渐变宽度会与
   ScenePanel 的 calc 瞬时值脱节，折叠瞬间出现缝。 */
.side-toolbar {
  display: flex;
  flex-direction: column;
  width: var(--rail-w, 4.2rem);
  flex-shrink: 0;
  background: var(--theme-tab-bar-bg);
  border-right: 1px solid var(--theme-card-border);
  padding: 24px 0 8px;
  gap: 4px;
  overflow-y: auto;
}
/* 收窄后横排放不下「图标 + 两字标签」，改为图标在上标签在下 */
.tool-btn {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
  padding: 7px 2px;
  border: none;
  background: none;
  color: var(--theme-tab-text);
  font-size: 0.875rem;
  cursor: pointer;
  font-family: inherit;
  border-radius: 6px;
  margin: 0 4px;
  transition:
    background 100ms,
    color 100ms;
}
.side-toolbar.collapsed .tool-btn {
  padding: 8px 2px;
  margin: 0 2px;
}
/* 首屏优先放下全部常规工具。极矮窗口和额外的插件按钮仍由工具栏独立滚动。 */
@media (min-width: 900px) and (max-height: 1040px) {
  .side-toolbar {
    padding-block: var(--theme-spacing-sm);
    gap: 2px;
  }
  .side-toolbar:not(.collapsed) .tool-btn {
    flex-shrink: 0;
    gap: 2px;
    --rail-button-padding: clamp(1px, 2.4dvh - 18px, 7px);
    padding-block: var(--rail-button-padding);
    line-height: 1.2;
  }
}
.tool-btn:disabled {
  opacity: 0.5;
  cursor: default;
}
.tool-btn:enabled:hover {
  background: var(--theme-tab-hover-bg);
  color: var(--theme-tab-active-text);
}
.tool-btn i {
  width: 1rem;
  text-align: center;
  font-size: 0.9rem;
  flex-shrink: 0;
}
/* 播放中的低幅呼吸 — 只动 opacity，不动布局 */
.tool-btn i.breathing {
  color: var(--theme-primary);
  animation: mini-breathe 2.4s ease-in-out infinite;
}
@keyframes mini-breathe {
  0%,
  100% {
    opacity: 1;
  }
  50% {
    opacity: 0.55;
  }
}
@media (prefers-reduced-motion: reduce) {
  .tool-btn i.breathing {
    animation: none;
    opacity: 1;
  }
}
.tool-label {
  white-space: nowrap;
  overflow: hidden;
}
/* 插件按钮：标签可能比内置两字长，截断不换行；图标与内置字形图标同尺寸 */
.plugin-tool .tool-label {
  max-width: 100%;
  text-overflow: ellipsis;
}
.plugin-tool-icon {
  width: 1rem;
  height: 1rem;
  flex-shrink: 0;
  object-fit: contain;
}
.collapse-toggle {
  margin: auto 4px 0;
  padding: 8px 2px;
  border: none;
  border-top: 1px solid var(--theme-card-border);
  background: none;
  color: var(--theme-text-muted);
  cursor: pointer;
  font-size: 0.75rem;
  font-family: inherit;
}
.collapse-toggle:hover {
  color: var(--theme-text-secondary);
}
</style>
