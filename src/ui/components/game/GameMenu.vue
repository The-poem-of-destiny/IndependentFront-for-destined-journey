<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useUIStore } from '../../stores/ui-store';
import { confirmLeaveGame } from '../../lib/leave-game-guard';
import { useWorkshopCards } from '../../lib/workshop-cards';
import AppModal from '../shared/AppModal.vue';
import {
  activePlaytestSurvey,
  hasSubmittedPlaytestSurvey,
  isPlaytestFeedbackVisible,
} from '../../lib/playtest-client';
import {
  usePluginContributions,
  type PluginContributionEntry,
} from '../../composables/usePluginContributions';

/**
 * 游戏页的二级菜单（2026-09-13）。
 *
 * 顶栏此前直接摆着「← 首页」「设置」「全屏」三颗常驻按钮，侧栏底部还另有一颗「设置」，
 * 侧栏中间另有一颗「扩展」—— 现在全部搬进这里，顶栏只留一颗统一入口（点它或按 Esc 呼出）。
 *
 * 「存档管理」打开 App.vue 常驻的应用级窗口，不触发页面导航，也不卸载 GamePage。
 *
 * 📌 2026-09-13 第二版：**全屏项已移除**，原位置换成「扩展」（侧栏那颗一并删掉）。
 * 全屏那项点下去只翻 `game.fullscreenStatus`，而那个布尔值全应用没有第二个读点 ——
 * 摆在这里既骗玩家也占位置。
 */
const props = defineProps<{ open: boolean; turn?: boolean; locked?: boolean }>();
const emit = defineEmits<{
  close: [];
  navigate: [id: Exclude<MenuAction, 'help' | 'feedback' | 'survey'>];
  feedback: [];
  survey: [];
}>();

const ui = useUIStore();
const workshopCards = useWorkshopCards();

function manageCards() {
  if (!workshopCards || props.locked) return;
  close();
  workshopCards.editing.value = workshopCards.projects.value[0]?.projectId ?? '';
}

/** 菜单内的两级：主菜单 / 帮助说明。每次重新打开都回到主菜单。 */
const panel = ref<'menu' | 'help'>('menu');
watch(
  () => props.open,
  (open) => {
    if (open) panel.value = 'menu';
  },
);

type MenuAction = 'settings' | 'saves' | 'home' | 'extensions' | 'feedback' | 'survey' | 'help';

/**
 * 顺序即**屏上顺序**。
 *
 * 🔴 「扩展」和设置一样是**跨页面导航**，会卸载 GamePage（在飞的生成由 COR-02 那道
 *    abort 收掉）；存档管理则是唯一留在当前页面上方的应用级窗口。
 */
const allItems: { id: MenuAction; label: string; icon: string; hint: string }[] = [
  { id: 'settings', label: '设置', icon: 'fa-solid fa-gear', hint: 'API / Agent / 主题 / 音频…' },
  {
    id: 'extensions',
    label: '扩展',
    icon: 'fa-solid fa-puzzle-piece',
    hint: '扩展管理 / 创意工坊',
  },
  {
    id: 'saves',
    label: '存档管理',
    icon: 'fa-solid fa-floppy-disk',
    hint: '读取 / 导出 / 删除 / 改名',
  },
  { id: 'home', label: '返回首页', icon: 'fa-solid fa-house', hint: '回到标题画面' },
  {
    id: 'feedback',
    label: '反馈',
    icon: 'fa-solid fa-comment-dots',
    hint: '实机测试：报告问题或建议',
  },
  {
    id: 'survey',
    label: '填写问卷',
    icon: 'fa-solid fa-clipboard-list',
    hint: '实机测试体验问卷',
  },
  {
    id: 'help',
    label: '帮助说明',
    icon: 'fa-solid fa-circle-question',
    hint: '游戏操作与快捷键',
  },
];

/** 「反馈」只在实机测试期间出现；「问卷」仅在中心服下发了非空问卷表单时出现 */
const items = computed(() => {
  const survey = activePlaytestSurvey();
  const submitted = survey ? hasSubmittedPlaytestSurvey(survey.id) : false;
  return allItems
    .filter((item) => {
      if (item.id === 'feedback') return isPlaytestFeedbackVisible();
      if (item.id === 'survey') return survey !== null;
      return true;
    })
    .map((item) => {
      if (item.id === 'survey' && survey) {
        return {
          ...item,
          label: survey.entryLabel || item.label,
          hint: submitted ? `${survey.title}（已提交，可再次填写）` : survey.title,
        };
      }
      return item;
    });
});

const menuItems = computed(() =>
  props.turn
    ? items.value.map((item) => {
        if (item.id === 'settings') return { ...item, hint: '对话连接 / 预设助手 / 主题 / 音频' };
        if (item.id === 'saves') return { ...item, hint: '继续游戏 / 新建存档 / 导出与恢复' };
        return item;
      })
    : items.value,
);

function close() {
  emit('close');
}

/**
 * 跨页面导航会卸载 GamePage（中止在跑的回合与插画）—— 先过离开确认（GAME-08）。
 * 菜单先关掉再弹确认，免得两层弹窗叠在一起；取消就留在游戏页。
 */
async function leaveTo(view: 'settings' | 'home' | 'extensions', destination: string) {
  close();
  if (!(await confirmLeaveGame(destination))) return;
  ui.navigate(view);
}

function run(id: MenuAction) {
  if (id === 'feedback') {
    close();
    emit('feedback');
    return;
  }
  if (id === 'survey') {
    close();
    emit('survey');
    return;
  }
  if (props.turn && id !== 'help') {
    if (props.locked) return;
    close();
    emit('navigate', id);
    return;
  }
  switch (id) {
    case 'settings':
      void leaveTo('settings', '设置');
      return;
    case 'saves':
      close();
      ui.openSaveManager();
      return;
    case 'home':
      void leaveTo('home', '首页');
      return;
    case 'extensions':
      void leaveTo('extensions', '扩展');
      return;
    case 'help':
      panel.value = 'help';
  }
}

/**
 * 插件贡献的菜单项（插件系统设计 §5.7 `game.menu`）：排在内置五项之后，只有文本（不显示插件图标），
 * 标签只做文本插值。点下去先关菜单再打开插件界面 —— 插件窗不占弹窗位，叠在菜单下面会被挡住。
 */
const pluginMenu = usePluginContributions();
const pluginItems = pluginMenu.entriesFor('game.menu');

function runPlugin(entry: PluginContributionEntry) {
  close();
  pluginMenu.open(entry);
}

/** 输入与演出快捷键在两种入口共用，焦点规则见 ChatFlow 的 stageYields。 */
const readingShortcuts = [
  { keys: ['Enter'], text: '在输入框内发送行动' },
  { keys: ['Shift', 'Enter'], text: '在输入框内换行' },
  { keys: ['空格 / Enter'], text: '正文演出时推进一节。请先移开输入框或按钮上的焦点。' },
  { keys: ['按住 Ctrl'], text: '快进正文演出，松开即停' },
  { keys: ['End'], text: '显示本楼全部正文' },
];
const helpGroups = [
  {
    title: '操作',
    rows: [
      {
        keys: ['最新一回合下方的按钮'],
        text: '重新生成 / 回退 / 复制',
      },
      { keys: ['右键消息'], text: '打开消息操作菜单' },
      {
        keys: ['点击侧栏图标'],
        text: '打开背包 / 角色 / 任务 / 地图 / 记忆 / 剧情 / 快照 / 图鉴等面板',
      },
      { keys: ['点击侧栏 ◀ ▶'], text: '折叠或展开左侧工具侧栏' },
      { keys: ['点击轮次上的选项'], text: '把待选行动填进输入框' },
      {
        keys: ['点击正文'],
        text: '正文演出时推进下一节（点在按钮、链接、卡片上或正在选字时不推进）',
      },
      {
        keys: ['输入框上方的演出条'],
        text: '快进或显示本楼全部正文，可收起成「演出」标签',
      },
    ],
  },
  {
    title: '快捷键',
    rows: [
      ...readingShortcuts,
      { keys: ['Esc'], text: '呼出 / 关闭本菜单（有弹窗或浮动卡片时先关掉它们）' },
      { keys: ['Ctrl / ⌘', 'Enter'], text: '战斗中提交行动指令' },
      { keys: ['←', '→'], text: '迷你播放器聚焦进度条或音量条时：快退快进 / 调节音量' },
      { keys: ['Alt', 'Shift', 'D'], text: '调试面板（需开启开发者模式）' },
    ],
  },
];
const turnHelp = [
  {
    title: '游戏操作',
    rows: [
      {
        keys: ['工具栏'],
        text: '查看角色、背包、地图、分支和回合记录，或调整预设。手机上点「工具」打开。',
      },
      {
        keys: ['重新生成'],
        text: '用原行动、当前连接和预设重新生成。想改行动，先点「回退」。旧回复可从「分支」找回。',
      },
      {
        keys: ['编辑回复'],
        text: '等正文演出结束，右键没有后续回复或操作的当前剧情楼，点「编辑回复」。保存后如需重算状态，再点「重新更新变量」。',
      },
      {
        keys: ['未提交的回复'],
        text: '可编辑的草稿会显示「手动补全」或「检查并修正」。仅保存失败时，点「重试保存」。',
      },
      { keys: ['场外讨论'], text: '提问、总结或查找记录。讨论不推进剧情。' },
      {
        keys: ['存档管理'],
        text: '管理单个存档，插画原图另存 ZIP。批量备份请到「设置 → 数据与备份」。',
      },
    ],
  },
  {
    title: '快捷键',
    rows: [
      ...readingShortcuts,
      { keys: ['←', '→'], text: '视觉小说里回看上一段或继续阅读' },
      { keys: ['H'], text: '视觉小说里隐藏或显示界面' },
      { keys: ['Esc'], text: '先关闭当前窗口，或呼出游戏菜单' },
    ],
  },
];
</script>

<template>
  <AppModal
    :open="props.open"
    :title="panel === 'menu' ? '游戏菜单' : '帮助说明'"
    size="sm"
    closable
    @close="close"
    @update:open="(v: boolean) => !v && close()"
  >
    <div v-if="panel === 'menu'" class="menu-list">
      <button
        v-for="item in menuItems"
        :key="item.id"
        class="menu-item"
        :data-menu="item.id"
        :disabled="
          turn && locked && item.id !== 'help' && item.id !== 'feedback' && item.id !== 'survey'
        "
        @click="run(item.id)"
      >
        <i :class="item.icon" aria-hidden="true" />
        <span class="menu-item-main">
          <span class="menu-item-label">{{ item.label }}</span>
          <span class="menu-item-hint">{{ item.hint }}</span>
        </span>
      </button>
      <button
        v-if="turn && workshopCards?.installed.value.length"
        class="menu-item"
        data-menu="workshop-cards"
        :disabled="locked"
        @click="manageCards"
      >
        <i class="fa-solid fa-wand-magic-sparkles" aria-hidden="true" />
        <span class="menu-item-main">
          <span class="menu-item-label">工坊内容</span>
          <span class="menu-item-hint">管理全局交互权限</span>
        </span>
      </button>
      <button
        v-for="entry in pluginItems"
        :key="entry.key"
        class="menu-item"
        :data-plugin-menu="entry.key"
        @click="runPlugin(entry)"
      >
        <i class="fa-solid fa-puzzle-piece" aria-hidden="true" />
        <span class="menu-item-main">
          <span class="menu-item-label">{{ entry.label }}</span>
          <span class="menu-item-hint">插件：{{ entry.pluginName }}</span>
        </span>
      </button>
      <p v-if="turn && locked" class="menu-item-hint" role="status">
        请先结束当前操作或处理未保存的回复。
      </p>
    </div>

    <div v-else class="help-panel">
      <section v-for="group in turn ? turnHelp : helpGroups" :key="group.title" class="help-group">
        <h4 class="help-title">{{ group.title }}</h4>
        <div v-for="row in group.rows" :key="row.text" class="help-row">
          <span class="help-keys">
            <kbd v-for="key in row.keys" :key="key">{{ key }}</kbd>
          </span>
          <span class="help-text">{{ row.text }}</span>
        </div>
      </section>
      <button class="help-back" @click="panel = 'menu'">← 返回菜单</button>
    </div>
  </AppModal>
</template>

<style scoped>
.menu-item:disabled {
  opacity: 0.5;
  cursor: default;
}
.menu-list {
  display: flex;
  flex-direction: column;
  gap: var(--theme-spacing-sm);
}
.menu-item {
  display: flex;
  align-items: center;
  gap: var(--theme-spacing-md);
  width: 100%;
  padding: var(--theme-spacing-md);
  text-align: left;
  font-family: inherit;
  cursor: pointer;
  background: var(--theme-card-bg);
  border: 1px solid var(--theme-card-border);
  border-radius: var(--theme-radius-md);
  transition:
    background var(--theme-transition-fast),
    border-color var(--theme-transition-fast);
}
.menu-item:hover,
.menu-item:focus-visible {
  background: color-mix(in srgb, var(--theme-primary) 8%, var(--theme-card-bg));
  border-color: color-mix(in srgb, var(--theme-primary) 30%, var(--theme-card-border));
}
.menu-item i {
  width: 1rem;
  flex-shrink: 0;
  text-align: center;
  font-size: 0.9rem;
  color: var(--theme-primary);
}
.menu-item-main {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}
.menu-item-label {
  font-size: 0.875rem;
  font-weight: 600;
  color: var(--theme-text-primary);
}
.menu-item-hint {
  font-size: 0.75rem;
  color: var(--theme-text-muted);
}

.help-panel {
  display: flex;
  flex-direction: column;
  gap: var(--theme-spacing-lg);
}
.help-group {
  display: flex;
  flex-direction: column;
  gap: var(--theme-spacing-sm);
}
/* Section 装饰线（design.md §5.1） */
.help-title {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 0;
  font-family: var(--theme-font-title);
  font-size: 0.875rem;
  font-weight: 600;
  color: var(--theme-text-primary);
}
.help-title::after {
  content: '';
  flex: 1;
  height: 1px;
  background: linear-gradient(to right, var(--theme-card-border), transparent);
}
.help-row {
  display: flex;
  align-items: baseline;
  gap: var(--theme-spacing-md);
}
.help-keys {
  display: flex;
  align-items: center;
  gap: var(--theme-spacing-xs);
  flex-shrink: 0;
  min-width: 8.5rem;
  flex-wrap: wrap;
}
kbd {
  padding: 2px 6px;
  font-family: 'Cascadia Code', monospace;
  font-size: 0.6875rem;
  color: var(--theme-text-secondary);
  background: var(--theme-surface-muted);
  border: 1px solid var(--theme-card-border);
  border-radius: var(--theme-radius-sm);
  white-space: nowrap;
}
.help-text {
  font-size: 0.8125rem;
  line-height: 1.5;
  color: var(--theme-text-secondary);
}
.help-back {
  align-self: flex-start;
  padding: 4px 10px;
  font-family: inherit;
  font-size: 0.8125rem;
  color: var(--theme-text-muted);
  background: none;
  border: 1px solid var(--theme-card-border);
  border-radius: var(--theme-radius-sm);
  cursor: pointer;
  transition:
    color var(--theme-transition-fast),
    background var(--theme-transition-fast);
}
.help-back:hover {
  color: var(--theme-text-primary);
  background: var(--theme-tab-hover-bg);
}
</style>
