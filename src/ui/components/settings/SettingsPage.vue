<script setup lang="ts">
/**
 * 设置页壳层 —— 页头 + 主导航 + Agent 子导航（Q-25）
 *
 * 每个分区都是一行子组件，本页只管导航与「当前在哪个分区 / 哪个 Agent」。
 * Agent 分区的配置面在 `settings/agent/`（分区壳 AgentSection → AgentConfigPanel），
 * 子导航的分组来自 `agent/agent-list.ts`。
 *
 * 分区共用的外壳样式在 `settings-chrome.css`：本页的 `<style scoped>` 只能命中
 * 自己的模板与子组件的**根节点**，够不到根节点里面，所以那份共用规则由各分区
 * （含本页）各自 `<style scoped src>` 引入 —— 一份源码，各自作用域。
 */
import { ref, computed, onMounted, onUnmounted, watch, nextTick, provide } from 'vue';
import { getActivePackPayload, subscribePackRuntime } from '@engine/content/pack-runtime';
import { useUIStore } from '../../stores/ui-store';
import type { SettingsAnchor, SettingsSection } from '../../stores/ui-store';
import { scrollBehavior } from '../../lib/reduced-motion';
import { useSettingsStore } from '../../stores/settings-store';
import { getAgentSettings } from '../../stores/agent-settings';
import { useWorldBookStore } from '../../stores/worldbook-store';
import { useGameStore } from '../../stores/game-store';
import { isDirectMode } from '@engine/story/generation-mode';
import { isStoryContextV2Save } from '@engine/story/story-context-mode';
import { agentIdsUsedBySave } from '../../lib/agent-roster';
import AppButton from '../shared/AppButton.vue';
import ContentStatusBanner from '../shared/ContentStatusBanner.vue';
import AgentSection from './agent/AgentSection.vue';
import AgentUpdateCenter from './agent/AgentUpdateCenter.vue';
import {
  generationSettingsGroups,
  resolveAgentSelection,
  type AgentGroupKey,
} from './agent/agent-list';
import { confirmDiscardPromptEdits, promptDraftDirty } from './agent/prompt-dirty-guard';
import {
  buildApiEndpoints,
  describeAgentBinding,
  type AgentBindingState,
} from '../../lib/endpoint-resolver';
import ApiSection from './ApiSection.vue';
import { cardSettingsKey } from './card-settings';
import ContentPackSection from './ContentPackSection.vue';
import WorldBookSection from './WorldBookSection.vue';
import PlotSection from './PlotSection.vue';
import MemorySection from './MemorySection.vue';
import ThemeSection from './ThemeSection.vue';
import MessagesSection from './MessagesSection.vue';
import BeautifierSection from './BeautifierSection.vue';
import AudioSection from './AudioSection.vue';
import AssetSection from './AssetSection.vue';
import ImageSection from './image/ImageSection.vue';
import DataSection from './DataSection.vue';
import TurnPresetPanel from './TurnPresetPanel.vue';
import { turnCardEnabled } from '@ui/lib/turn-route';
import { isSceneImageGenerationPaused } from '@ui/lib/scene-image-availability';
import { turnSettingsScope } from './turn-settings-scope';
import DeveloperSection from './DeveloperSection.vue';

const ui = useUIStore();
const game = useGameStore();
const cfg = useSettingsStore();
const s = cfg.settings; // 短别名，模板里用 s.xxx
// Phase 0：书本体在 Dexie，唯一入口是 worldbook-store（`s.worldBooks` 已不存在）
const wb = useWorldBookStore();

/**
 * 有没有配好 API —— **两个消费者都在壳层**，所以它没跟着 ApiSection 走：
 * 左侧 Agent 子导航的红色 `!` 角标，以及 Agent 分区里"没选模型且没配 API"那句提示。
 * 读的是 store，与 ApiSection 天然同源，不需要跨组件传。
 */
const hasApi = computed(() => s.apiPool.some((entry) => !entry.kind || entry.kind === 'llm'));

// ============================================================
// 主导航
// ============================================================
type Section = SettingsSection;
const presetPanel = ref<InstanceType<typeof TurnPresetPanel>>();
const activeSection = ref<Section>(ui.consumeSettingsSectionRequest() ?? 'api');
const pageRoot = ref<HTMLElement | null>(null);
/** 挂载时随分区请求一起带来的卡片锚点，等 DOM 就绪后再滚 */
let initialAnchor: SettingsAnchor | null = ui.consumeSettingsAnchorRequest();

/** 分区切换走 out-in 过渡，目标卡要等新分区真正渲染出来；最多等约一秒，找不到就算了 */
const ANCHOR_MAX_FRAMES = 60;
let anchorToken = 0;
function scrollToAnchor(anchor: SettingsAnchor) {
  const token = ++anchorToken;
  let frames = 0;
  const attempt = () => {
    if (token !== anchorToken) return;
    const el = pageRoot.value?.querySelector<HTMLElement>(`[data-settings-anchor="${anchor}"]`);
    if (el) {
      // 减动效时瞬移（scrollBehavior 同时看系统偏好与应用内开关）
      el.scrollIntoView({ behavior: scrollBehavior(), block: 'start' });
      return;
    }
    if (++frames < ANCHOR_MAX_FRAMES) requestAnimationFrame(attempt);
  };
  attempt();
}

// 已在设置页时的跳转请求（如限流弹窗、横幅「去设置」）同样立即消费并切换分区，
// 不让请求滞留到下一次进入设置页时把用户劫持到旧分区。
watch(
  () => ui.requestedSettingsSection,
  (requested) => {
    if (!requested) return;
    const section = ui.consumeSettingsSectionRequest();
    const anchor = ui.consumeSettingsAnchorRequest();
    if (section) void selectSection(section);
    if (anchor) void nextTick(() => scrollToAnchor(anchor));
  },
);

const hasTurnPresets = ref(turnCardEnabled || !!getActivePackPayload()?.turnPresets);
const unsubscribePresets = subscribePackRuntime(() => {
  hasTurnPresets.value = turnCardEnabled || !!getActivePackPayload()?.turnPresets;
});
onUnmounted(unsubscribePresets);

// 原卡设置体系由运行入口（turnCardEnabled）决定，避免非原卡入口加载含 turnPresets 的内容包时误藏 Agent 配置与开发者开关。
const cardSettings = computed(() => turnCardEnabled);
provide(cardSettingsKey, cardSettings);
const allItems: { key: Section; label: string; icon: string }[] = [
  { key: 'api', label: 'API 配置', icon: 'fa-solid fa-plug' },
  // S-01：内容包是新玩家必装的东西，紧跟 API 配置，不再埋在「数据与备份」底部
  { key: 'content-pack', label: '内容包', icon: 'fa-solid fa-box-open' },
  { key: 'turn-preset', label: '预设助手', icon: 'fa-solid fa-sliders' },
  { key: 'agent', label: '生成配置', icon: 'fa-solid fa-sliders' },
  { key: 'worldbook', label: '世界书', icon: 'fa-solid fa-book-open' },
  { key: 'plot', label: '剧情系统', icon: 'fa-solid fa-scroll' },
  { key: 'memory', label: '记忆 & 缓存', icon: 'fa-solid fa-brain' },
  { key: 'theme', label: '外观主题', icon: 'fa-solid fa-palette' },
  { key: 'messages', label: '消息显示', icon: 'fa-solid fa-message' },
  { key: 'beautifier', label: '输出美化', icon: 'fa-solid fa-wand-magic-sparkles' },
  { key: 'audio', label: '音频', icon: 'fa-solid fa-music' },
  // 媒体三分区相邻（音频 / 素材 / 图像生成），数据操作排在它们之后（设计 §7.1）
  { key: 'asset', label: '素材', icon: 'fa-solid fa-image' },
  { key: 'image', label: '图像生成', icon: 'fa-solid fa-wand-sparkles' },
  { key: 'data', label: '数据与备份', icon: 'fa-solid fa-database' },
  { key: 'developer', label: '开发者模式', icon: 'fa-solid fa-code' },
];
const navItems = computed(() =>
  allItems.filter(({ key }) => {
    if (key === 'turn-preset') return hasTurnPresets.value;
    return !cardSettings.value || key !== 'agent';
  }),
);

// 旧快捷入口、已挂载时的分区请求以及内容包切换都经过相同的可见性判断。
const imagesPaused = isSceneImageGenerationPaused();
function availableSection(section: Section): Section {
  if (section === 'image' && imagesPaused) return 'api';
  if (navItems.value.some(({ key }) => key === section)) return section;
  if (cardSettings.value) return 'turn-preset';
  return section === 'turn-preset' && !hasTurnPresets.value ? 'content-pack' : 'agent';
}
watch(
  navItems,
  () => {
    activeSection.value = availableSection(activeSection.value);
  },
  { immediate: true },
);

/**
 * 子导航当前选中的 Agent（null = 显示「未选择」空态）。
 *
 * 读回来的持久化值先过 `resolveAgentSelection` —— 陈旧 id 的判定是纯函数，
 * 连同「为什么不能原样用」的理由一起放在 `agent-list.ts`。
 */
const visibleGroups = computed(() =>
  generationSettingsGroups(!!game.activeSave && game.generationMode === 'agent'),
);
const visibleEntries = computed(() => visibleGroups.value.flatMap((group) => group.items));
const activeAgent = computed(() => resolveAgentSelection(s.activeAgent, visibleEntries.value));

/** 切换分区不改持久化选择。旧档专用的选择离开旧档后仅隐藏，保留原值。 */
async function selectSection(key: Section) {
  key = availableSection(key);
  if (key !== activeSection.value && presetPanel.value && !(await presetPanel.value.canClose()))
    return;
  // S-15：换分区会卸载提示词草稿。没有未保存修改时**同步**放行（不多等一拍）
  if (key !== activeSection.value && promptDraftDirty.value) {
    if (!(await confirmDiscardPromptEdits())) return;
  }
  activeSection.value = availableSection(key);
}

/**
 * 选一个 Agent。
 *
 * 只做**页面骨架**该做的两件事：记住选了谁、把它持久化。草稿载入随
 * `AgentConfigPanel` 的 `watch(agentId, …, { immediate: true })` 走 ——
 * 分区整块是 `v-if`，进来时永远是新挂载，immediate 会在同一时刻触发；
 * 在分区内换 Agent 则走 prop 变化，同一条 watch 照常触发。
 */
async function selectAgent(agentId: string) {
  // S-15：换 Agent 会用存储里的值重新载入草稿 —— 有未保存修改先问一句
  if (agentId !== activeAgent.value && promptDraftDirty.value) {
    if (!(await confirmDiscardPromptEdits())) return;
  }
  if (resolveAgentSelection(agentId, visibleEntries.value)) s.activeAgent = agentId;
}

/** 页头「← 返回」：同样会丢掉未保存的提示词修改（返回目标仍按真实来路，兜底首页） */
async function goBack() {
  if (presetPanel.value && !(await presetPanel.value.canClose())) return;
  if (promptDraftDirty.value && !(await confirmDiscardPromptEdits())) return;
  ui.back('home');
}

/** 主导航「扩展管理」：整页离开设置，同样会丢掉未保存的提示词修改（S-15） */
async function goExtensions() {
  if (presetPanel.value && !(await presetPanel.value.canClose())) return;
  if (promptDraftDirty.value && !(await confirmDiscardPromptEdits())) return;
  ui.navigate('extensions');
}

/**
 * 子导航角标（S-08）：从 `resolveAgentEndpoint` 推导的四态，问的不是当前选中的那个。
 *
 * 🔴 此前角标只看 model 是否非空，于是方向整个说反了：没绑定的 Agent 本来自动用第一个
 *    API（挂红叉、看着像要逐个去绑），绑到一个不存在的池的却挂绿勾（运行时才硬失败）。
 *    现在与运行时同一个解析器：跟随默认是中性的，只有绑定失效才是红的。
 */
const llmPool = computed(() => buildApiEndpoints(s.apiPool));
const turnScope = computed(() => turnSettingsScope(ui));
const currentModel = computed(() => {
  const { endpointId } = turnScope.value;
  const pool = llmPool.value;
  return (endpointId ? pool.find((ep) => ep.id === endpointId) : pool[0])?.defaultModel.trim();
});
const turnPreview = computed(() => {
  const { saveId, endpointId } = turnScope.value;
  if (!saveId) return;
  const saved = ui.turnComposer;
  if (!saved || saved.saveId !== saveId) return;
  return {
    generationMode: saved.generationMode,
    contentId: saved.contentId,
    action: saved.input,
    expected: { headId: saved.headId, revision: saved.revision },
    mode: saved.revise ? ('rebuild' as const) : ('next' as const),
    pendingDraft: saved.pendingDraft,
    endpointId: endpointId || llmPool.value.length ? endpointId : undefined,
  };
});
const agentBindings = computed<Record<string, AgentBindingState>>(() => {
  const layer = cfg.projectAgentDefaults?.agents ?? {};
  const out: Record<string, AgentBindingState> = {};
  for (const ag of visibleEntries.value) {
    out[ag.id] = describeAgentBinding(getAgentSettings(s, ag.id, layer).model, llmPool.value);
  }
  return out;
});

/** 角标的文字 / 样式 / 悬停说明（同一份说明也给 aria-label） */
function badgeOf(agentId: string): { text: string; cls: string; title: string } {
  const state = agentBindings.value[agentId];
  if (!hasApi.value || !state || state.kind === 'no-api') {
    return { text: '!', cls: 'sub-nav-bad', title: '尚未配置对话 API' };
  }
  if (state.kind === 'stale') {
    return { text: '✕', cls: 'sub-nav-bad', title: '绑定失效：选中的 API 已被删除，请重新选择' };
  }
  if (state.kind === 'bound') {
    return { text: '✓', cls: 'sub-nav-ok', title: `已指定：${state.endpoint.name}` };
  }
  return { text: '默', cls: 'sub-nav-default', title: `跟随默认：${state.endpoint.name}` };
}

/**
 * 当前存档实际会读哪些 Agent 配置（没有活跃存档 → null，子导航不打任何标记）。
 * 只做**标记**、不重排：分组顺序固定，免得同一个 Agent 换个存档就换了位置。
 */
const saveUsedAgents = computed<ReadonlySet<string> | null>(() => {
  const save = game.activeSave;
  if (!save) return null;
  return agentIdsUsedBySave(game.generationMode, isStoryContextV2Save(save));
});
/** 与当前存档模式对应的那一组 */
const saveModeGroup = computed<AgentGroupKey | null>(() => {
  if (!game.activeSave) return null;
  return isDirectMode(game.generationMode) ? 'direct' : 'agent';
});

// Phase 0: 保证进设置页时世界书已就绪（init() 幂等，App.vue 已踢过一次）
// Agent 分区的"这个 Agent 能看哪几本"勾选列表要用它；API 密钥的解密改由
// ApiSection 自己在挂载时踢（Q-25）。
onMounted(() => {
  if (initialAnchor) {
    scrollToAnchor(initialAnchor);
    initialAnchor = null;
  }
  void wb.init().catch(() => {
    /* 世界书装不起来不该拦住设置页其它分区 */
  });
});
</script>

<template>
  <div ref="pageRoot" class="settings-page">
    <!-- 内容态徽标（波 1 T2 / §5.5）：占位 / error / 检测到本地真实内容 -->
    <ContentStatusBanner
      v-if="!cardSettings || activeSection === 'content-pack'"
      class="settings-content-banner"
    />
    <!-- 顶部栏 -->
    <div class="settings-header">
      <AppButton variant="ghost" size="sm" @click="goBack">← 返回</AppButton>
      <h2 class="settings-title">系统设置</h2>
      <div class="header-spacer" />
    </div>

    <div class="settings-body">
      <!-- ====== 左侧主导航 ====== -->
      <nav class="main-nav">
        <button
          v-for="item in navItems"
          :key="item.key"
          class="nav-item"
          :class="{ 'nav-active': activeSection === item.key }"
          :disabled="item.key === 'image' && imagesPaused"
          :title="item.key === 'image' && imagesPaused ? '配图暂未开放' : undefined"
          @click="selectSection(item.key)"
        >
          <span class="nav-icon"><i :class="item.icon" aria-hidden="true"></i></span>
          <span class="nav-label">{{ item.label }}</span>
        </button>

        <!--
          🔴 这一条**不是分区**：它离开设置页去扩展管理，所以既不进 `navItems`、
          也永远不会拿到 `.nav-active`（`activeSection` 里没有它的 key）。
          分隔线 + 右侧外链箭头就是在说这件事 —— 长得和上面一模一样的话，
          用户会以为点了会在右侧开一块面板，结果整页换掉。
          回来的路由扩展管理页的返回键负责（走 `ui.previousView`）。
        -->
        <div class="nav-divider" aria-hidden="true"></div>
        <button class="nav-item nav-external" @click="goExtensions">
          <span class="nav-icon"><i class="fa-solid fa-puzzle-piece" aria-hidden="true"></i></span>
          <span class="nav-label">扩展管理</span>
          <i
            class="fa-solid fa-arrow-up-right-from-square nav-external-mark"
            aria-hidden="true"
          ></i>
        </button>
      </nav>

      <!-- ====== 生成配置子导航 ====== -->
      <!--
        组标题只是文字，
        不是可聚焦项；每一行仍是一个按钮。有活跃存档时，本存档会用到的行与
        对应模式的组标题各挂一个小标记 —— 只标记、不重排。
      -->
      <nav v-if="activeSection === 'agent'" class="sub-nav" aria-label="生成配置列表">
        <section
          v-for="group in visibleGroups"
          :key="group.key"
          class="sub-nav-group"
          :aria-labelledby="`sub-nav-group-${group.key}`"
        >
          <div class="sub-nav-group-head">
            <h4 :id="`sub-nav-group-${group.key}`" class="sub-nav-group-title">
              {{ group.label }}
              <span v-if="saveModeGroup === group.key" class="sub-nav-tag sub-nav-tag-save">
                本存档模式
              </span>
            </h4>
            <p class="sub-nav-group-caption">{{ group.caption }}</p>
          </div>
          <button
            v-for="ag in group.items"
            :key="ag.id"
            class="sub-nav-item"
            :class="{ 'sub-nav-active': activeAgent === ag.id }"
            :title="ag.desc"
            @click="selectAgent(ag.id)"
          >
            <span class="sub-nav-text">
              <span class="sub-nav-name">{{ ag.name }}</span>
              <span v-if="ag.tags.length || saveUsedAgents?.has(ag.id)" class="sub-nav-tags">
                <span v-if="saveUsedAgents?.has(ag.id)" class="sub-nav-tag sub-nav-tag-save">
                  本存档使用
                </span>
                <span v-for="tag in ag.tags" :key="tag" class="sub-nav-tag">{{ tag }}</span>
              </span>
            </span>
            <!-- S-08：无 API「!」/ 跟随默认（中性）/ 已指定 ✓ / 绑定失效 ✕（红） -->
            <span
              class="sub-nav-badge"
              :class="badgeOf(ag.id).cls"
              :title="badgeOf(ag.id).title"
              :aria-label="badgeOf(ag.id).title"
              :data-binding="agentBindings[ag.id]?.kind"
              >{{ badgeOf(ag.id).text }}</span
            >
          </button>
        </section>
      </nav>

      <!-- ====== 右侧内容（居中）====== -->
      <div class="settings-content" :class="{ 'content-with-subnav': activeSection === 'agent' }">
        <Transition name="section-fade" mode="out-in">
          <div :key="activeSection" class="section-wrapper">
            <!-- ========== API 池 ========== -->
            <!-- motion-stagger：分区根（单根 section.section）的直接子块依次入场（动效 v1） -->
            <ApiSection
              v-if="activeSection === 'api'"
              :key="cardSettings ? 'card-api' : 'legacy-api'"
              class="motion-stagger"
            />

            <!-- ========== 内容包 ========== -->
            <ContentPackSection v-if="activeSection === 'content-pack'" class="motion-stagger" />
            <TurnPresetPanel
              v-if="activeSection === 'turn-preset' && hasTurnPresets"
              ref="presetPanel"
              :save-id="turnScope.saveId"
              :endpoint-id="turnScope.endpointId"
              :turn="turnPreview"
              :current-model="currentModel"
            />

            <!-- ========== Agent 详情 ========== -->
            <AgentSection
              v-if="activeSection === 'agent' && activeAgent"
              class="motion-stagger"
              :agent-id="activeAgent"
            />

            <!-- Agent 未选择时的提示 -->
            <section
              v-if="activeSection === 'agent' && !activeAgent"
              class="section centered motion-stagger"
            >
              <div class="empty-tab">
                <i class="fa-solid fa-sliders empty-tab-icon" aria-hidden="true"></i>
                请从左侧选择一项生成配置
                <span class="empty-tab-hint">
                  每项可单独配置 API 池与采样参数。「默」表示跟随第一个 API，✓ 表示已指定，红色 ✕
                  表示原 API 已删除，需要重新选择。
                </span>
              </div>
              <!-- 提示词更新中心：项目默认更新后，用户存量配置不会自动跟新（fillMissing
                   只填空位），这里给一个一键同步的入口。没有更新时组件自己不渲染。 -->
              <AgentUpdateCenter :entries="visibleEntries" />
            </section>

            <!-- ========== 世界书 (Phase 8) ========== -->
            <WorldBookSection v-if="activeSection === 'worldbook'" class="motion-stagger" />

            <!-- ========== 剧情系统 ========== -->
            <PlotSection v-if="activeSection === 'plot'" class="motion-stagger" />

            <!-- ========== 记忆 & 缓存 ========== -->
            <MemorySection v-if="activeSection === 'memory'" class="motion-stagger" />

            <!-- ========== 外观主题 ========== -->
            <ThemeSection v-if="activeSection === 'theme'" class="motion-stagger" />

            <!-- ========== 消息显示 ========== -->
            <MessagesSection v-if="activeSection === 'messages'" class="motion-stagger" />

            <!-- ========== 输出美化 ========== -->
            <BeautifierSection v-if="activeSection === 'beautifier'" class="motion-stagger" />

            <!-- ========== 音频 ========== -->
            <AudioSection v-if="activeSection === 'audio'" class="motion-stagger" />

            <!-- ========== 素材 ========== -->
            <AssetSection v-if="activeSection === 'asset'" class="motion-stagger" />

            <!-- ========== 图像生成 ========== -->
            <ImageSection v-if="activeSection === 'image'" class="motion-stagger" />

            <!-- ========== 数据与备份 ========== -->
            <DataSection v-if="activeSection === 'data'" class="motion-stagger" />

            <!-- ========== 开发者模式 ========== -->
            <DeveloperSection v-if="activeSection === 'developer'" class="motion-stagger" />
          </div>
          <!-- /section-wrapper -->
        </Transition>
      </div>
    </div>

    <!-- 添加/编辑 API 弹窗 -->
  </div>
</template>

<!-- 共用外壳（.section>h3 / .section-desc / .form-* / .toggle-*）：唯一一份在 settings-chrome.css -->
<style scoped src="./settings-chrome.css"></style>

<style scoped>
.settings-page {
  display: flex;
  flex-direction: column;
  height: 100vh;
  background: var(--theme-window-bg);
}
.settings-content-banner {
  margin: 8px 16px 0;
}
.settings-header {
  display: flex;
  align-items: center;
  padding: 12px 20px;
  background: var(--theme-title-bar-bg);
  border-bottom: 1px solid var(--theme-card-border);
  gap: 16px;
  flex-shrink: 0;
}
.settings-title {
  font-family: var(--theme-font-title);
  font-size: 1.1rem;
  color: var(--theme-text-primary);
  margin: 0;
}
.header-spacer {
  flex: 1;
}
.settings-body {
  display: flex;
  flex: 1;
  overflow: hidden;
}
/* 主导航 */
.main-nav {
  width: 180px;
  flex-shrink: 0;
  background: var(--theme-title-bar-bg);
  border-right: 1px solid var(--theme-card-border);
  padding: 12px 8px;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.nav-item {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px 12px;
  border: 1px solid transparent;
  border-radius: var(--theme-radius-md);
  background: transparent;
  color: var(--theme-tab-text);
  font-family: inherit;
  font-size: 0.88rem;
  cursor: pointer;
  transition:
    background var(--theme-transition-fast),
    color var(--theme-transition-fast),
    border-color var(--theme-transition-fast);
  text-align: left;
}
.nav-item:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}
.nav-item:hover:not(:disabled) {
  background: var(--theme-tab-hover-bg);
  color: var(--theme-text-primary);
}
.nav-active {
  background: color-mix(in srgb, var(--theme-primary) 8%, var(--theme-card-bg));
  color: var(--theme-text-primary);
  font-weight: 600;
  border-color: color-mix(in srgb, var(--theme-primary) 30%, var(--theme-card-border));
}
.nav-icon {
  font-size: 1rem;
  line-height: 1;
  flex-shrink: 0;
  width: 24px;
  text-align: center;
  opacity: 0.7;
  display: flex;
  align-items: center;
  justify-content: center;
}
.nav-icon i {
  font-size: 1rem;
}
.nav-active .nav-icon {
  opacity: 1;
  color: var(--theme-primary);
}
.nav-label {
  flex: 1;
}
/* 离开设置页的入口：与分区之间留一道分隔线 + 一个外链角标 */
.nav-divider {
  height: 1px;
  margin: 8px 12px;
  background: var(--theme-card-border);
}
.nav-external-mark {
  font-size: 0.7rem;
  opacity: 0.5;
  flex-shrink: 0;
}
.nav-external:hover .nav-external-mark {
  opacity: 0.9;
}
/* Agent 子导航 */
.sub-nav {
  width: 170px;
  flex-shrink: 0;
  background: var(--theme-content-bg);
  border-right: 1px solid var(--theme-card-border);
  padding: 10px 8px;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.sub-nav-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 9px 12px;
  border: none;
  border-radius: var(--theme-radius-sm);
  background: transparent;
  color: var(--theme-tab-text);
  font-family: inherit;
  font-size: 0.8rem;
  cursor: pointer;
  transition: all var(--theme-transition-fast);
  text-align: left;
}
.sub-nav-item:hover {
  background: var(--theme-tab-hover-bg);
  color: var(--theme-text-primary);
}
.sub-nav-active {
  background: color-mix(in srgb, var(--theme-primary) 8%, var(--theme-card-bg));
  color: var(--theme-primary);
  font-weight: 600;
}
.sub-nav-text {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.sub-nav-name {
  line-height: 1.5;
}
/* 分组：标题 + 一句白话说明；组与组之间留一段距离 */
.sub-nav-group {
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.sub-nav-group + .sub-nav-group {
  margin-top: var(--theme-spacing-md);
}
.sub-nav-group-head {
  padding: var(--theme-spacing-xs) var(--theme-spacing-sm);
}
.sub-nav-group-title {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--theme-spacing-xs);
  margin: 0;
  font-family: var(--theme-font-title);
  font-size: 0.75rem;
  font-weight: 600;
  color: var(--theme-text-secondary);
  letter-spacing: 0.03em;
}
.sub-nav-group-caption {
  margin: 2px 0 0;
  font-size: 0.6875rem;
  line-height: 1.5;
  color: var(--theme-text-muted);
}
.sub-nav-tags {
  display: flex;
  flex-wrap: wrap;
  gap: var(--theme-spacing-xs);
}
.sub-nav-tag {
  font-size: 0.625rem;
  font-weight: 400;
  line-height: 1.4;
  padding: 0 var(--theme-spacing-xs);
  border-radius: var(--theme-radius-sm);
  border: 1px solid var(--theme-card-border);
  color: var(--theme-text-muted);
  white-space: nowrap;
}
.sub-nav-tag-save {
  color: var(--theme-primary);
  border-color: color-mix(in srgb, var(--theme-primary) 30%, var(--theme-card-border));
  background: color-mix(in srgb, var(--theme-primary) 6%, transparent);
}
.sub-nav-badge {
  font-size: 0.65rem;
  width: 18px;
  height: 18px;
  border-radius: 50%;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}
.sub-nav-bad {
  background: color-mix(in srgb, var(--theme-error) 15%, var(--theme-card-bg));
  color: var(--theme-error);
  border: 1px solid color-mix(in srgb, var(--theme-error) 40%, var(--theme-card-border));
}
/* 跟随默认：中性，不是错误 —— 没绑定的 Agent 自动用第一个 API */
.sub-nav-default {
  background: color-mix(in srgb, var(--theme-text-muted) 12%, var(--theme-card-bg));
  color: var(--theme-text-muted);
  border: 1px solid var(--theme-card-border);
  font-size: 0.6rem;
}
.sub-nav-ok {
  background: color-mix(in srgb, var(--theme-success) 15%, var(--theme-card-bg));
  color: var(--theme-success);
  border: 1px solid color-mix(in srgb, var(--theme-success) 40%, var(--theme-card-border));
}
/* 内容区 */
.settings-content {
  flex: 1;
  overflow-y: auto;
  padding: 32px 40px;
}
.content-with-subnav {
  padding: 32px 32px;
}
.section-wrapper {
  width: 100%;
}
/* 分区切换动画 */
/* 分区切换（动效 v1）：旧分区快速淡出；新分区整体只淡入，位移交给分区内的
   motion-stagger（标题 / 说明 / 各卡片依次升起），两层都位移会显得发飘 */
.section-fade-enter-active {
  transition: opacity var(--motion-duration-base) var(--motion-ease-standard);
}
.section-fade-leave-active {
  transition:
    opacity var(--motion-duration-fast) var(--motion-ease-exit),
    transform var(--motion-duration-fast) var(--motion-ease-exit);
}
.section-fade-enter-from {
  opacity: 0;
}
.section-fade-leave-to {
  opacity: 0;
  transform: translateY(-4px);
}
/* 居中 */
.centered {
  max-width: 780px;
  margin: 0 auto;
}

@media (max-width: 720px) {
  .settings-content-banner {
    margin: var(--theme-spacing-sm);
  }

  .settings-header {
    padding: var(--theme-spacing-sm) var(--theme-spacing-md);
  }

  .settings-body {
    flex-direction: column;
  }

  .main-nav,
  .sub-nav {
    width: 100%;
    flex-direction: row;
    overflow-x: auto;
    overflow-y: hidden;
    border-right: 0;
    border-bottom: 1px solid var(--theme-card-border);
  }

  .main-nav {
    padding: var(--theme-spacing-xs) var(--theme-spacing-sm);
  }

  .sub-nav {
    padding: var(--theme-spacing-xs) var(--theme-spacing-sm);
  }

  .nav-item,
  .sub-nav-item {
    flex: 0 0 auto;
    white-space: nowrap;
  }

  /* 横向滚动条里：每组排成一行，组说明收起，组标题留作分段提示 */
  .sub-nav-group {
    flex: 0 0 auto;
    flex-direction: row;
    align-items: center;
  }

  .sub-nav-group + .sub-nav-group {
    margin-top: 0;
    margin-left: var(--theme-spacing-md);
  }

  .sub-nav-group-caption {
    display: none;
  }

  .sub-nav-group-title {
    white-space: nowrap;
  }

  .nav-divider {
    width: 1px;
    height: auto;
    margin: var(--theme-spacing-xs);
    flex: 0 0 1px;
  }

  .settings-content,
  .content-with-subnav {
    padding: var(--theme-spacing-lg) var(--theme-spacing-md);
  }
}

/* 减少动态效果（design.md 检查清单）。
   `.storage-bar-fill` 随 DataSection 走了；`.template-preview-panel` 随
   agent-chrome.css 走了（它与自己的 @keyframes 必须同组件，否则 Vue 的
   scoped 编译器按组件重命名关键帧，动画会一声不响地停掉）。 */
@media (prefers-reduced-motion: reduce) {
  .section-fade-enter-active,
  .section-fade-leave-active {
    transition: none;
  }
}
</style>
