<script setup lang="ts">
import { ref, computed, nextTick, onMounted, onUnmounted, defineAsyncComponent, watch } from 'vue';
import { useGameStore } from '../../stores/game-store';
import { useUIStore } from '../../stores/ui-store';
import { useContentStore } from '../../stores/content-store';
import { useSettingsStore } from '../../stores/settings-store';
import { useApiSourceStore } from '../../stores/api-source-store';
import {
  deriveOnboardingSteps,
  resolveOnboardingPanel,
  type OnboardingStepId,
} from '../../lib/onboarding';
import HomeOnboarding from './HomeOnboarding.vue';
import { FloorStore } from '@engine/turn/floor-store';
import AppButton from '../shared/AppButton.vue';
import AppModal from '../shared/AppModal.vue';
import AboutSection from '../settings/AboutSection.vue';
import ContentStatusBanner from '../shared/ContentStatusBanner.vue';
import PlaytestConsentCard from './PlaytestConsentCard.vue';
import PlaytestRatingBar from './PlaytestRatingBar.vue';
import PlaytestSurveyModal from '../shared/PlaytestSurveyModal.vue';
import AstralDriftBackdrop from './AstralDriftBackdrop.vue';
import { useBranding } from '../../branding-defaults';
import { findLatestSave } from './latest-save';
import { isWebPreviewLocked, notifyWebPreviewClosed } from '../../lib/web-preview-lock';
import { isStrictPackVerificationEnabled } from '../../lib/pack-policy';
import {
  activePlaytestSurvey,
  getPlaytestLastSession,
  hasSubmittedPlaytestSurvey,
} from '../../lib/playtest-client';
import { getActivePackPayload } from '@engine/content/pack-runtime';
import { turnCardEnabled, turnSource, TURN_LIST } from '../../lib/turn-route';

const game = useGameStore();
const ui = useUIStore();
const backdropReady = ref(false);
const backdrop = ref<InstanceType<typeof AstralDriftBackdrop> | null>(null);

// === 背景联动 ===
// 在按钮列上做事件委托：悬停 / 聚焦主按钮时能量拉满，其余操作按钮取中档，离开归零；
// 点击任一操作按钮再触发一次共鸣脉冲。只追加监听，不改动按钮本身的点击行为。
// 背景未就绪（或测试替身没有这些方法）时一律静默跳过。
function actionButtonOf(event: Event): HTMLElement | null {
  const target = event.target;
  if (!(target instanceof Element)) return null;
  const button = target.closest('button');
  // 开发用测试按钮不算首页操作。
  if (!button || button.classList.contains('dev-test-btn')) return null;
  return button;
}

function onActionEnter(event: Event) {
  const button = actionButtonOf(event);
  if (!button) return;
  backdrop.value?.setEnergy?.(button.classList.contains('btn-new-game') ? 1 : 0.55);
}

function onActionLeave(event: MouseEvent | FocusEvent) {
  const button = actionButtonOf(event);
  if (!button) return;
  // 指针只是在同一按钮内部的图标与文字之间移动时不算离开。
  const next = event.relatedTarget;
  if (next instanceof Node && button.contains(next)) return;
  backdrop.value?.setEnergy?.(0);
}

function onActionClick(event: Event) {
  if (!actionButtonOf(event)) return;
  backdrop.value?.pulse?.();
}

const savesLoaded = ref(false);
const turnSaves = ref<{ id: string; updatedAt: number }[]>([]);
const latestSave = computed(() => findLatestSave(turnCardEnabled ? turnSaves.value : game.saves));
const playtestSaveId = computed(
  () => getPlaytestLastSession()?.saveId ?? latestSave.value?.id ?? null,
);
const playtestTurn = computed(() => getPlaytestLastSession()?.turn);

// === 开始前的三步（引导面板）===
// 完成状态全由真实状态推导（lib/onboarding.ts）：内容包看 content-store、API 看
// `settings.apiPool`（API 源 store 回填完才可信）、存档看存档列表。只持久化「不再显示」。
// 任一数据还在读取时面板整个不渲染，不闪现。
const content = useContentStore();
const settingsStore = useSettingsStore();
const apiSources = useApiSourceStore();
const contentLoaded = ref(false);
/** 本次会话里玩家的手动开合（null = 没动过，按状态自动决定）；不落存储 */
const onboardingManualOpen = ref<boolean | null>(null);
/** 内容态横幅：宽屏引导卡向上生长时顶边不越过它（横幅可能不渲染，取到的就不是元素） */
const contentBanner = ref<{ $el?: unknown } | null>(null);
const contentBannerEl = () => contentBanner.value?.$el ?? null;

const onboardingModel = computed(() =>
  deriveOnboardingSteps({
    turnSource,
    hasTurnRuntime: turnSource === 'pack' && !!getActivePackPayload()?.turnPresets?.runtime,
    contentLoaded: contentLoaded.value,
    contentStatus: content.contentStatus,
    activePackId: content.activePackId,
    apiLoaded: apiSources.initialized,
    apiPool: settingsStore.settings.apiPool ?? [],
    savesLoaded: savesLoaded.value,
    saveCount: turnCardEnabled ? turnSaves.value.length : game.saves.length,
    hideContentStep: isWebPreviewLocked(),
    strictPackMode: isStrictPackVerificationEnabled(),
  }),
);
const onboardingState = computed(() =>
  resolveOnboardingPanel({
    model: onboardingModel.value,
    dismissed: settingsStore.settings.onboardingDismissed === true,
    manualOpen: onboardingManualOpen.value,
  }),
);

function onOnboardingGo(step: OnboardingStepId) {
  if (step === 'content') ui.openSettings('content-pack');
  else if (step === 'api') ui.openSettings('api');
  else newGame();
}

function onOnboardingDismiss() {
  settingsStore.settings.onboardingDismissed = true;
  onboardingManualOpen.value = null;
}
// === 品牌面（D26）===
// 标题 / 副标题 / 风味文字 / 制作人员署名与世界速览全部由内容包供给，
// 未装包时是 branding-defaults 的中性值。这里**不留任何硬编码文案兜底** ——
// 留一份就是第二套默认值，两处漂移之后没人说得清屏幕上那句是从哪来的。
const { branding } = useBranding();
// 与「关于」使用同一构建版本，首页无需为一段页脚文字载入引擎导出入口。
const engineVersion = typeof __ENGINE_VERSION__ !== 'undefined' ? __ENGINE_VERSION__ : '未知';

// === 风味文字循环 ===
const quotes = computed(() => branding.value.subtitles);
const currentQuote = ref(0);
watch(
  () => quotes.value.length,
  (count, _, onCleanup) => {
    currentQuote.value = 0;
    if (count < 2) return;
    const timer = setInterval(() => {
      currentQuote.value = (currentQuote.value + 1) % count;
    }, 5000);
    onCleanup(() => clearInterval(timer));
  },
  { immediate: true },
);

const aboutOpen = ref(false);
const surveyOpen = ref(false);
const activeSurvey = computed(() => activePlaytestSurvey());
const surveySubmitted = computed(() => hasSubmittedPlaytestSurvey(activeSurvey.value?.id));
const showDevButton = ref(false);
// 🔒 P1-14: 快速测试按钮仅 DEV 构建存在 —— 生产构建不应有可清库/建测试存档的入口。
// 🔴 必须写成字面量 `import.meta.env.DEV ? … : null`：生产构建里整个分支、DevQuickTestRow
//    与 test-save chunk 才会一起被摇掉（照 content-store 开发期内容源开关的写法）。
const DevQuickTestRow = import.meta.env.DEV
  ? defineAsyncComponent(() => import('./DevQuickTestRow.vue'))
  : null;

onMounted(async () => {
  await nextTick();
  document.body.classList.add('home-entered');
  // 引导面板的两份前置数据：两个调用都幂等（与启动链共用同一个 Promise）。
  // 内容态读失败按「已读完、未装包」处理；API 源读失败则保持未知，面板不出现。
  apiSources.initialize().catch(() => undefined);
  content
    .hydratePackState()
    .catch(() => undefined)
    .finally(() => {
      contentLoaded.value = true;
    });
  void ensureSavesLoaded();
});

onUnmounted(() => {
  document.body.classList.remove('home-entered');
});

/** 首页和存档管理共用创建向导。 */
function newGame() {
  if (isWebPreviewLocked()) {
    notifyWebPreviewClosed();
    return;
  }
  ui.navigate('create');
}

function exitApp() {
  window.close();
}

function loadGame(saveId: string) {
  if (isWebPreviewLocked()) {
    notifyWebPreviewClosed();
    return;
  }
  ui.navigate(turnCardEnabled ? 'turn' : 'game', saveId);
}

function openSaves() {
  if (isWebPreviewLocked()) {
    notifyWebPreviewClosed();
    return;
  }
  if (turnCardEnabled) ui.navigate('turn', TURN_LIST);
  else ui.openSaveManager();
}

function openExtensions() {
  if (isWebPreviewLocked()) {
    notifyWebPreviewClosed();
    return;
  }
  ui.navigate('extensions');
}

let loadingSaves: Promise<void> | undefined;
const saveIndexFailed = ref(false);
function ensureSavesLoaded() {
  return (loadingSaves ??= loadSaves());
}
async function loadSaves() {
  try {
    if (turnCardEnabled) {
      const store = new FloorStore();
      try {
        turnSaves.value = (await store.saveIndex()).filter((save) => !save.id.startsWith('lab-'));
      } finally {
        store.close();
      }
    } else await game.loadSaves();
  } catch {
    // 索引读取失败时交给存档管理重试，避免「继续」误入建档。
    saveIndexFailed.value = turnCardEnabled;
  } finally {
    savesLoaded.value = true;
  }
}

async function startOrContinue() {
  if (isWebPreviewLocked()) {
    notifyWebPreviewClosed();
    return;
  }
  // 首页刚挂载时存档列表仍可能在读取中；点击不能因此误入新建流程。
  await ensureSavesLoaded();

  if (saveIndexFailed.value) return ui.navigate('turn', TURN_LIST);
  const save = latestSave.value;
  if (save) loadGame(save.id);
  else newGame();
}
</script>

<template>
  <div
    class="home-page"
    :class="{ 'has-astral-backdrop': backdropReady }"
    @mouseenter="showDevButton = true"
    @mouseleave="showDevButton = false"
  >
    <AstralDriftBackdrop ref="backdrop" @ready="backdropReady = $event" />
    <!-- 内容态横幅（波 1 T2 / §5.8）：占位 / 检测到本地真实内容 / error -->
    <ContentStatusBanner v-if="!turnCardEnabled" ref="contentBanner" class="home-content-banner" />
    <!-- 实机测试知情同意（只在测试开着且本机未表态时出现） -->
    <PlaytestConsentCard />
    <!-- 实机测试「本局评价」（本次会话 ≥ 5 回合、每天至多一次） -->
    <PlaytestRatingBar :save-id="playtestSaveId" :turn="playtestTurn" />
    <!-- 装饰性背景光晕 -->
    <div class="bg-glow bg-glow-1" aria-hidden="true" />
    <div class="bg-glow bg-glow-2" aria-hidden="true" />

    <!-- 装饰性星点 -->
    <div class="stars" aria-hidden="true">
      <i
        v-for="i in 20"
        :key="i"
        class="star"
        :style="{
          left: `${Math.random() * 100}%`,
          top: `${Math.random() * 100}%`,
          '--delay': `${Math.random() * 6}s`,
          '--size': `${Math.random() * 2 + 1}px`,
          opacity: Math.random() * 0.5 + 0.2,
        }"
      />
    </div>

    <main class="home-stage-ui">
      <!-- 标题区域 -->
      <div class="title-section">
        <div class="title-frame">
          <div class="title-corner title-corner-tl" aria-hidden="true" />
          <div class="title-corner title-corner-tr" aria-hidden="true" />
          <div class="title-corner title-corner-bl" aria-hidden="true" />
          <div class="title-corner title-corner-br" aria-hidden="true" />

          <!--
          标题分行由 branding 供给（1-2 行都合法）。第一行套主色、其余行套次色，
          与原来「主 + 副」两行的视觉一致；只有一行时自然退化成单行主色。
        -->
          <h1 class="main-title">
            <span
              v-for="(line, i) in branding.titleLines"
              :key="i"
              :class="i === 0 ? 'title-line-t main-line' : 'title-line-b alt-line'"
              >{{ line }}</span
            >
          </h1>
        </div>

        <div class="title-divider">
          <span class="divider-diamond" aria-hidden="true" />
        </div>

        <p v-if="branding.tagline" class="sub-title">{{ branding.tagline }}</p>

        <!-- 风味文字（branding.subtitles 为空 = 内容包刻意关掉轮播，整块不渲染） -->
        <div v-if="quotes.length > 0" class="quote-container">
          <transition name="quote-fade" mode="out-in">
            <p :key="currentQuote" class="flavor-quote">「{{ quotes[currentQuote] }}」</p>
          </transition>
        </div>
      </div>

      <!-- 操作按钮 -->
      <div class="action-section">
        <div
          class="btn-column"
          @mouseover="onActionEnter"
          @mouseout="onActionLeave"
          @focusin="onActionEnter"
          @focusout="onActionLeave"
          @click="onActionClick"
        >
          <AppButton
            variant="primary"
            size="lg"
            block
            class="btn-new-game"
            @click="startOrContinue"
          >
            {{
              saveIndexFailed ? '存档读取失败，重新打开' : latestSave ? '✦ 继 续' : '✦ 新 建 存 档'
            }}
          </AppButton>
          <!-- 主按钮在有存档时变成「继续」，这里补回一级「新建存档」入口（UIL-03），
               否则开新档要绕进存档管理窗口 -->
          <AppButton
            v-if="latestSave"
            variant="secondary"
            size="lg"
            block
            class="btn-new-save"
            @click="newGame"
          >
            <i class="btn-icon fa-solid fa-plus" aria-hidden="true"></i>新 建 存 档
          </AppButton>
          <AppButton variant="secondary" size="lg" block class="btn-load" @click="openSaves">
            <i class="btn-icon fa-solid fa-folder-tree" aria-hidden="true"></i>存 档 管 理
          </AppButton>
          <AppButton
            variant="secondary"
            size="lg"
            block
            class="btn-extensions"
            @click="openExtensions"
          >
            <i class="btn-icon fa-solid fa-puzzle-piece" aria-hidden="true"></i>扩 展 管 理
          </AppButton>
          <AppButton
            variant="secondary"
            size="lg"
            block
            class="btn-settings"
            @click="ui.openSettings()"
          >
            <i class="btn-icon fa-solid fa-gear" aria-hidden="true"></i>设 置
          </AppButton>
          <AppButton
            v-if="activeSurvey"
            variant="secondary"
            size="lg"
            block
            class="btn-survey"
            @click="surveyOpen = true"
          >
            <i class="btn-icon fa-solid fa-clipboard-list" aria-hidden="true"></i
            >{{ activeSurvey.entryLabel || '填 写 问 卷' }}
            <span v-if="surveySubmitted" class="survey-done-badge">已填</span>
          </AppButton>
          <div class="btn-row">
            <AppButton
              variant="ghost"
              size="md"
              class="btn-ghost btn-about"
              @click="aboutOpen = true"
            >
              <i class="btn-icon fa-solid fa-circle-info" aria-hidden="true"></i>关 于
            </AppButton>
            <AppButton variant="ghost" size="md" class="btn-ghost btn-exit" @click="exitApp">
              <i class="btn-icon fa-solid fa-right-from-bracket" aria-hidden="true"></i>退 出
            </AppButton>
          </div>
          <!-- 🧪 开发用 — 悬停显示 -->
          <transition name="fade">
            <component
              :is="DevQuickTestRow"
              v-if="!turnCardEnabled && showDevButton && DevQuickTestRow"
            />
          </transition>
        </div>
        <!-- 开始前的三步：🔴 放在 .btn-column 之外（那一列的事件委托会触发背景脉冲） -->
        <HomeOnboarding
          :model="onboardingModel"
          :state="onboardingState"
          :top-guard="contentBannerEl"
          @go="onOnboardingGo"
          @open="onboardingManualOpen = true"
          @close="onboardingManualOpen = false"
          @dismiss="onOnboardingDismiss"
        />
      </div>
    </main>

    <!-- 底部信息 -->
    <footer class="home-footer">
      <span class="footer-version">v{{ engineVersion }}</span>
      <span class="footer-dot" aria-hidden="true">·</span>
      <span class="footer-era">复兴纪元</span>
    </footer>

    <!-- 关于弹窗（UIL-01：首页原位打开，不跨页面跳进设置页） -->
    <AppModal :open="aboutOpen" title="关于" size="lg" @update:open="aboutOpen = $event">
      <AboutSection />
    </AppModal>
    <!-- 实机测试常驻问卷入口弹窗（中心服下发非空问卷时开放） -->
    <PlaytestSurveyModal :open="surveyOpen" entry="home" @close="surveyOpen = false" />
  </div>
</template>

<style scoped>
/* ═══════════════════════════════════════
   首页 — 标题画面
   优雅的暗色奇幻风格
   ═══════════════════════════════════════ */
.home-page {
  --drift-column-center: 0.191;
  --drift-column-width: 0.242;
  display: flex;
  flex-direction: column;
  align-items: stretch;
  justify-content: flex-start;
  min-height: 100vh;
  /* 定高才能让下面的 overflow-y: auto 生效：#app 是 100vh + overflow hidden，
     只给 min-height 时首页被撑高后超出部分直接被裁掉、滚不到（窄视口下引导卡并入
     文档流时就是这样）。 */
  height: 100vh;
  height: 100dvh;
  position: relative;
}
.home-content-banner {
  position: absolute;
  top: 0.75rem;
  left: 50%;
  transform: translateX(-50%);
  max-width: min(90vw, 640px);
  z-index: 5;
}
.home-page {
  overflow-x: hidden;
  overflow-y: auto;
  background:
    radial-gradient(
      ellipse 80% 50% at 50% 25%,
      color-mix(in srgb, var(--theme-primary) 6%, transparent),
      transparent
    ),
    radial-gradient(
      ellipse 60% 40% at 30% 60%,
      color-mix(in srgb, var(--theme-quality-epic) 4%, transparent),
      transparent
    ),
    radial-gradient(
      ellipse 60% 40% at 70% 60%,
      color-mix(in srgb, var(--theme-quality-legendary) 3%, transparent),
      transparent
    ),
    var(--theme-window-bg);
}

.home-page.has-astral-backdrop .bg-glow,
.home-page.has-astral-backdrop .stars {
  display: none;
}

.home-stage-ui {
  position: relative;
  z-index: 2;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  /* 🔴 不许被 .home-page（定高 flex 列）压缩：压到 100vh 后内容一高，
     justify-content: center 会把溢出对半分到上下两头，顶部那半滚不到。
     不收缩时本列随内容长高，内容不足一屏仍按 min-height 居中，与原来观感一致。 */
  flex-shrink: 0;
  box-sizing: border-box;
  width: clamp(272px, 25vw, 348px);
  min-height: 100vh;
  margin-left: clamp(28px, 7vw, 108px);
  padding: var(--theme-spacing-2xl) 0 calc(var(--theme-spacing-2xl) * 2);
  text-align: center;
  user-select: none;
}

/* ═══ 装饰性光晕 ═══ */
.bg-glow {
  position: fixed;
  border-radius: 50%;
  pointer-events: none;
  z-index: 0;
  animation: glowDrift 12s ease-in-out infinite alternate;
}
.bg-glow-1 {
  width: 600px;
  height: 600px;
  top: -200px;
  left: 50%;
  transform: translateX(-50%);
  background: radial-gradient(
    circle,
    color-mix(in srgb, var(--theme-primary) 5%, transparent),
    transparent 70%
  );
}
.bg-glow-2 {
  width: 400px;
  height: 400px;
  bottom: -100px;
  right: -100px;
  background: radial-gradient(
    circle,
    color-mix(in srgb, var(--theme-quality-epic) 4%, transparent),
    transparent 70%
  );
  animation-delay: -4s;
  animation-direction: alternate-reverse;
}
@keyframes glowDrift {
  0% {
    transform: translateX(-50%) translateY(0);
  }
  100% {
    transform: translateX(-50%) translateY(20px);
  }
}

/* ═══ 星点 ═══ */
.stars {
  position: fixed;
  inset: 0;
  pointer-events: none;
  z-index: 0;
}
.star {
  position: absolute;
  width: var(--size);
  height: var(--size);
  border-radius: 50%;
  background: var(--theme-text-muted);
  animation: starPulse 4s ease-in-out var(--delay) infinite;
}
@keyframes starPulse {
  0%,
  100% {
    opacity: 0.2;
  }
  50% {
    opacity: 0.8;
  }
}

/* ═══ 标题区 ═══ */
.title-section {
  width: 100%;
  margin-top: 0;
  text-align: center;
  position: relative;
  z-index: 1;
}

/* 装饰性四角框架 */
.title-frame {
  position: relative;
  display: inline-block;
  padding: 1.2rem 2.4rem;
}
.title-corner {
  position: absolute;
  width: 24px;
  height: 24px;
  border-color: color-mix(in srgb, var(--theme-primary) 50%, transparent);
  border-style: solid;
  transition: border-color 0.8s ease;
}
.title-corner-tl {
  top: 0;
  left: 0;
  border-width: 2px 0 0 2px;
}
.title-corner-tr {
  top: 0;
  right: 0;
  border-width: 2px 2px 0 0;
}
.title-corner-bl {
  bottom: 0;
  left: 0;
  border-width: 0 0 2px 2px;
}
.title-corner-br {
  bottom: 0;
  right: 0;
  border-width: 0 2px 2px 0;
}

.main-title {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 0;
  margin: 0;
  animation: titleEnter 1s ease-out;
}
.main-line {
  font-family: var(--theme-font-title);
  font-size: clamp(1.9rem, 3.1vw, 2.7rem);
  font-weight: 700;
  color: var(--theme-text-primary);
  letter-spacing: 6px;
  text-shadow:
    0 0 40px color-mix(in srgb, var(--theme-primary) 35%, transparent),
    0 0 80px color-mix(in srgb, var(--theme-primary) 15%, transparent);
  line-height: 1.3;
}
.alt-line {
  font-family: var(--theme-font-display);
  font-size: clamp(0.85rem, 1.2vw, 1.05rem);
  font-weight: 400;
  letter-spacing: 8px;
  color: var(--theme-text-secondary);
  text-shadow: 0 0 30px color-mix(in srgb, var(--theme-quality-legendary) 25%, transparent);
}

@keyframes titleEnter {
  from {
    opacity: 0;
    transform: translateY(-30px) scale(0.98);
  }
  to {
    opacity: 1;
    transform: translateY(0) scale(1);
  }
}

/* ═══ 标题分割线 ═══ */
.title-divider {
  display: flex;
  align-items: center;
  justify-content: center;
  margin: 20px auto;
  width: 200px;
  position: relative;
}
.title-divider::before,
.title-divider::after {
  content: '';
  flex: 1;
  height: 1px;
  background: linear-gradient(
    90deg,
    transparent,
    color-mix(in srgb, var(--theme-primary) 40%, transparent)
  );
}
.title-divider::after {
  background: linear-gradient(
    90deg,
    color-mix(in srgb, var(--theme-primary) 40%, transparent),
    transparent
  );
}
.divider-diamond {
  width: 8px;
  height: 8px;
  margin: 0 16px;
  background: var(--theme-primary);
  transform: rotate(45deg);
  opacity: 0.6;
  flex-shrink: 0;
}

/* ═══ 副标题 ═══ */
.sub-title {
  font-family: 'Palatino Linotype', 'Book Antiqua', Palatino, serif;
  font-size: 1rem;
  color: var(--theme-text-muted);
  letter-spacing: 4px;
  margin: 0 0 6px;
  font-weight: 400;
  animation: subEnter 0.8s ease-out 0.2s both;
}
@keyframes subEnter {
  from {
    opacity: 0;
    transform: translateY(-10px);
  }
  to {
    opacity: 1;
    transform: translateY(0);
  }
}

/* ═══ 风味文字 ═══ */
.quote-container {
  min-height: 2rem;
  margin-top: 16px;
  animation: quoteEnter 0.8s ease-out 0.4s both;
}
@keyframes quoteEnter {
  from {
    opacity: 0;
  }
  to {
    opacity: 1;
  }
}
.flavor-quote {
  font-family: 'KaiTi', 'STKaiti', '楷体', var(--theme-font-body);
  font-size: 0.95rem;
  color: var(--theme-text-muted);
  font-style: italic;
  margin: 0;
  letter-spacing: 1px;
}
.quote-fade-enter-active,
.quote-fade-leave-active {
  transition: opacity 0.8s ease;
}
.quote-fade-enter-from,
.quote-fade-leave-to {
  opacity: 0;
}

/* ═══ 按钮区 ═══ */
.action-section {
  width: 100%;
  margin-top: 2.2rem;
  position: relative;
  z-index: 1;
  animation: btnsEnter 0.8s ease-out 0.5s both;
}
@keyframes btnsEnter {
  from {
    opacity: 0;
    transform: translateY(16px);
  }
  to {
    opacity: 1;
    transform: translateY(0);
  }
}

.btn-column {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
  width: 100%;
}

.btn-new-game {
  box-shadow: 0 0 24px color-mix(in srgb, var(--theme-primary) 30%, transparent);
  transition:
    transform 0.2s ease,
    box-shadow 0.3s ease;
  letter-spacing: 3px;
}
.btn-new-game:hover {
  transform: translateY(-2px);
  box-shadow:
    0 0 40px color-mix(in srgb, var(--theme-primary) 50%, transparent),
    0 6px 20px color-mix(in srgb, #000 30%, transparent);
}
.btn-new-game:active {
  transform: translateY(0);
}

.btn-new-save,
.btn-load,
.btn-extensions,
.btn-settings {
  background: color-mix(in srgb, var(--theme-card-bg) 82%, transparent);
  border-color: var(--theme-card-border);
  color: var(--theme-text-primary);
  backdrop-filter: blur(6px);
  transition:
    transform 0.2s ease,
    box-shadow 0.2s ease;
}
.btn-new-save:hover,
.btn-load:hover,
.btn-extensions:hover,
.btn-settings:hover {
  transform: translateY(-2px);
  box-shadow: 0 4px 16px color-mix(in srgb, #000 25%, transparent);
}

.btn-ghost {
  background: color-mix(in srgb, var(--theme-card-bg) 55%, transparent);
  border-color: transparent;
  color: var(--theme-text-primary);
  backdrop-filter: blur(7px);
  transition: transform 0.2s ease;
}
.btn-ghost:hover {
  background: color-mix(in srgb, var(--theme-card-bg) 78%, transparent);
  border-color: color-mix(in srgb, var(--theme-primary) 34%, transparent);
  transform: translateY(-1px);
}

.btn-icon {
  font-size: 1.1em;
  margin-right: 4px;
}

.survey-done-badge {
  margin-left: 6px;
  padding: 1px 6px;
  font-size: 0.72em;
  line-height: 1.4;
  color: var(--theme-primary);
  background: color-mix(in srgb, var(--theme-primary) 14%, transparent);
  border: 1px solid color-mix(in srgb, var(--theme-primary) 40%, transparent);
  border-radius: 999px;
}

.btn-row {
  display: flex;
  gap: 12px;
  width: 100%;
}
.btn-row > * {
  flex: 1;
}

.fade-enter-active,
.fade-leave-active {
  transition: opacity 0.3s;
}
.fade-enter-from,
.fade-leave-to {
  opacity: 0;
}

/* ═══ 底部 ═══ */
.home-footer {
  position: fixed;
  bottom: var(--theme-spacing-lg);
  left: clamp(28px, 7vw, 108px);
  z-index: 2;
  justify-content: center;
  width: clamp(272px, 25vw, 348px);
  margin: 0;
  padding: 0;
  font-size: 0.75rem;
  color: var(--theme-text-muted);
  opacity: 0.4;
  display: flex;
  gap: 8px;
  align-items: center;
  letter-spacing: 1px;
}
.footer-dot {
  opacity: 0.3;
}

@media (max-aspect-ratio: 23/20) {
  .home-page {
    --drift-column-center: 0.5;
    --drift-column-width: 0.88;
  }

  .home-stage-ui {
    justify-content: flex-start;
    width: min(88vw, 380px);
    min-height: calc(100dvh - 2.75rem);
    padding-bottom: var(--theme-spacing-lg);
    margin: 0 auto;
    padding-top: 6vh;
  }

  .title-frame {
    padding: var(--theme-spacing-lg) var(--theme-spacing-xl);
  }

  .action-section {
    margin-top: var(--theme-spacing-xl);
  }

  .home-footer {
    position: relative;
    inset: auto;
    margin: 0 auto var(--theme-spacing-lg);
    flex-shrink: 0;
    width: min(88vw, 380px);
  }
}

@media (max-height: 760px) and (min-aspect-ratio: 23/20) {
  .home-stage-ui {
    justify-content: flex-start;
    padding-top: calc(var(--theme-spacing-2xl) * 2);
  }

  .title-frame {
    padding-top: var(--theme-spacing-md);
    padding-bottom: var(--theme-spacing-md);
  }

  .title-divider {
    margin-top: var(--theme-spacing-md);
    margin-bottom: var(--theme-spacing-md);
  }

  .action-section {
    margin-top: var(--theme-spacing-lg);
  }
}

/* ═══ 无障碍：减弱动效 ═══ */
@media (prefers-reduced-motion: reduce) {
  .bg-glow,
  .star,
  .main-title,
  .sub-title,
  .quote-container,
  .action-section {
    animation: none;
  }
  .quote-fade-enter-active,
  .quote-fade-leave-active,
  .fade-enter-active,
  .fade-leave-active {
    transition: none;
  }
  .btn-new-game,
  .btn-load,
  .btn-extensions,
  .btn-settings,
  .btn-ghost {
    transition: none;
  }
  .btn-new-game:hover,
  .btn-load:hover,
  .btn-extensions:hover,
  .btn-settings:hover,
  .btn-ghost:hover {
    transform: none;
  }
}

/* ═══ 滚动条美化 ═══ */
.home-page::-webkit-scrollbar {
  width: 6px;
}
.home-page::-webkit-scrollbar-track {
  background: transparent;
}
.home-page::-webkit-scrollbar-thumb {
  background: color-mix(in srgb, var(--theme-text-muted) 15%, transparent);
  border-radius: 3px;
}
</style>
