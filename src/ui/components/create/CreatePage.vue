<script setup lang="ts">
import {
  computed,
  defineAsyncComponent,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  shallowRef,
  watch,
} from 'vue';
import { useCreateStore } from '../../stores/create-store';
import { useUIStore } from '../../stores/ui-store';
import CreateJourneyFrame from './CreateJourneyFrame.vue';
import CreateSteps from './CreateSteps.vue';
import CreateFooter from './CreateFooter.vue';
import PointsBar from './PointsBar.vue';
import CreateReadiness from './CreateReadiness.vue';
import { useSettingsStore } from '../../stores/settings-store';
import { useContentStore } from '../../stores/content-store';
import { checkJourneyReadiness } from '../../lib/journey-readiness';
import PresetModal from './PresetModal.vue';
import { initializeCachedDirectSettings } from '../../lib/direct-settings';
import {
  ATTRIBUTES_STEP,
  JOURNEY_STEPS,
  LEGACY_STEPS,
  PORTRAIT_STEP,
  stepNumber,
  confirmStep,
  creationStepDisabled,
  PRESET_STEP,
  MISSING_FIELDS_PREFIX,
  type BlockedHint,
} from '../../lib/create-options';
import { isDirectMode } from '@engine/story/generation-mode';
import {
  getActivePackPayload,
  isProtectedContentInstalled,
  subscribePackRuntime,
} from '@engine/content/pack-runtime';
import { confirmDialog } from '../../lib/confirm-dialog';
import { MAX_START_LEVEL } from '@engine/content/start-catalog-mechanics';
import { turnCardEnabled } from '../../lib/turn-route';
import { useTurnCreation } from '../../lib/use-turn-creation';
import AppButton from '../shared/AppButton.vue';
import AppModal from '../shared/AppModal.vue';
import FormSelect from '../shared/form/FormSelect.vue';
import TurnPresetPanel from '../settings/TurnPresetPanel.vue';

const store = useCreateStore();
const ui = useUIStore();
const settings = useSettingsStore();
const content = useContentStore();
const checking = ref(true);
const checkError = ref('');
const creationError = ref('');
const accepted = ref(false);
const turn = turnCardEnabled ? useTurnCreation() : undefined;
const editingDefaults = ref(false);
const assistant = ref<InstanceType<typeof TurnPresetPanel>>();
const presetEditor = ref<InstanceType<typeof TurnPresetPanel>>();
const lastStep = confirmStep(!!turn);
const adjustingPreset = computed(() => !!turn && store.currentStep === PRESET_STEP);
const staging = ref(false);
const overlay = ref<'dlc' | 'workshop' | 'preset'>();
const shortcutEditor = ref<InstanceType<typeof TurnPresetPanel>>();
const chapterIndex = computed(() => JOURNEY_STEPS.findIndex(({ id }) => id === store.currentStep));
const chapter = computed(() => JOURNEY_STEPS[chapterIndex.value]);
const CreateDlcDialog = defineAsyncComponent(() => import('./CreateDlcDialog.vue'));
const CreateWorkshopDialog = defineAsyncComponent(() => import('./CreateWorkshopDialog.vue'));
const packLocked = ref(isProtectedContentInstalled() && !getActivePackPayload());
const unsubscribePackRuntime = subscribePackRuntime(() => {
  const locked = isProtectedContentInstalled() && !getActivePackPayload();
  packLocked.value = locked;
  if (locked) {
    editingDefaults.value = false;
    store.showPresetModal = false;
    if (!turn) accepted.value = false;
  }
});
const issues = computed(() => {
  if (turn) return turn.issues;
  const list = checkJourneyReadiness(
    settings.settings,
    settings.projectAgentDefaults.agents,
    store.plotMode,
    store.generationMode,
  );
  if (packLocked.value) {
    return [
      {
        message: content.leaseMessage || '当前受保护内容包已锁定，请先在设置中解锁后继续。',
        blocking: true,
      },
      ...list,
    ];
  }
  return list;
});
const blocked = computed(
  () =>
    packLocked.value ||
    !isDirectMode(store.generationMode) ||
    checking.value ||
    !!checkError.value ||
    store.contentStatus !== 'ready' ||
    issues.value.some((issue) => issue.blocking),
);
// 原卡入口在「开局条件」内确认连接、模式和难度。只有检查不通过才单列修复页。
const ready = computed(() => (!!turn || accepted.value) && !blocked.value);
watch(ready, (visible) => {
  if (!visible) overlay.value = undefined;
});
const stepBusy = computed(
  () =>
    staging.value ||
    store.isCreating ||
    !!store.portrait?.busy ||
    !!(turn && store.isPlotGenerating),
);
onBeforeUnmount(() => {
  unsubscribePackRuntime();
  if (turn && store.isPlotGenerating) store.abortPlotGeneration();
});

// 只处理未完成的建档草稿。老档继续按各自的生成模式读取。
watch(
  () => store.generationMode,
  (mode) => {
    if (mode && !isDirectMode(mode)) store.generationMode = '';
  },
  { immediate: true },
);

// 恢复的草稿等级超过开局上限时 store 已截到上限并清空额外属性点，这里告诉玩家一次后清掉标记
watch(
  () => store.draftLevelClampedFrom,
  (from) => {
    if (from == null) return;
    ui.toast(
      `上次未完成的草稿为 Lv.${from}，超过初始等级上限，已调整为 Lv.${MAX_START_LEVEL}；额外属性点已清空，请重新分配。`,
      'warning',
    );
    store.draftLevelClampedFrom = null;
  },
  { immediate: true },
);

/** 步骤内容的滚动容器：切步骤后要回到顶部，否则新步骤的必填项可能落在视野外 */
const contentRef = ref<HTMLElement | null>(null);
function resetContentScroll() {
  if (contentRef.value) contentRef.value.scrollTop = 0;
}
// 准入页滚到底再点「开始创建角色」时，第 1 步会沿用准入页的滚动位置；进入后复位一次。
// 步骤之间的复位挂在 <Transition> 的 after-leave 上（旧内容淡出完再跳，不在淡出中途闪动）。
watch(ready, (isReady) => {
  if (isReady) void nextTick(resetContentScroll);
});

async function checkReadiness(resetMode = false) {
  checking.value = true;
  checkError.value = '';
  try {
    const result = await settings.initApiSecrets();
    if (result.status === 'failed') throw new Error('API 配置未能加载，请到 API 设置重试。');
    if (turn) return await turn.check(resetMode);
    if (isProtectedContentInstalled() && !(await content.ensurePackLeaseActive())) {
      packLocked.value = true;
      throw new Error(content.leaseMessage || '请先在设置中解锁当前内容包。');
    }
    packLocked.value = isProtectedContentInstalled() && !getActivePackPayload();
    await Promise.all([
      store.initContent(true),
      settings.loadAgentProjectDefaults(),
      store.loadWorldBookEntries(),
    ]);
    initializeCachedDirectSettings(settings.settings, settings.projectAgentDefaults.agents);
  } catch (error) {
    checkError.value =
      (turn || packLocked.value) && error instanceof Error
        ? error.message
        : '配置未能加载，请重新检查；若仍失败，请打开 API 设置。';
  } finally {
    checking.value = false;
  }
}

async function closeAssistant() {
  if (!assistant.value || (await assistant.value.canClose())) editingDefaults.value = false;
}
function defaultsApplied() {
  editingDefaults.value = false;
  void checkReadiness(true);
}

async function discardPreset() {
  if (
    !(await confirmDialog({
      title: '放弃新档的预设调整？',
      message: '将重新读取默认预设，保留已填写的角色资料。',
      confirmLabel: '恢复跟随默认',
    }))
  )
    return;
  store.creationPreset = undefined;
  await checkReadiness();
}

// 懒加载步骤组件
const Step0 = defineAsyncComponent(() => import('./CreateStepDifficulty.vue'));
const Step1 = defineAsyncComponent(() => import('./CreateStepBasic.vue'));
const Step2 = defineAsyncComponent(() => import('./CreateStepDestinyCore.vue'));
const Step3 = defineAsyncComponent(() => import('./CreateStepCharacters.vue'));
const Step4 = defineAsyncComponent(() => import('./CreateStepSelections.vue'));
const Step5 = defineAsyncComponent(() => import('./CreateStepBackground.vue'));
const Step6 = defineAsyncComponent(() => import('./CreateStepPlot.vue'));
const Step7 = defineAsyncComponent(() => import('./CreateStepConfirm.vue'));
const StepPortrait = defineAsyncComponent(() => import('./CreateStepPortrait.vue'));

const stepComponents = [Step0, Step1, Step2, Step3, Step4, Step5, Step6] as const;

const currentComponent = computed(() =>
  store.currentStep === lastStep ? Step7 : stepComponents[store.currentStep],
);

const nextLabel = computed(() =>
  store.isCreating
    ? '正在创建…'
    : store.currentStep !== lastStep
      ? turn
        ? JOURNEY_STEPS[chapterIndex.value + 1]?.label + '  →'
        : '下一步 →'
      : turn && !turn.connection.model
        ? '先保存角色'
        : '✦ 开始命运之旅 ✦',
);

async function leavePreset(action: () => void) {
  if (stepBusy.value) return;
  if (adjustingPreset.value && ready.value && presetEditor.value) {
    staging.value = true;
    try {
      if (!(await presetEditor.value.stage()) || !ready.value) return;
    } finally {
      staging.value = false;
    }
  }
  action();
}

// 暂存“恢复跟随默认”这一操作，取消弹窗时仍保留之前的本档设置。
type PresetChange = Parameters<ReturnType<typeof useTurnCreation>['stage']>[0];
const pendingPreset = shallowRef<{ result: PresetChange }>();
function previewPreset(result?: PresetChange) {
  pendingPreset.value = { result };
}
function openPresetShortcut() {
  if (adjustingPreset.value) return resetContentScroll();
  pendingPreset.value = undefined;
  overlay.value = 'preset';
}
async function closePresetShortcut(keep: boolean) {
  if (staging.value || !shortcutEditor.value) return;
  staging.value = true;
  try {
    if (!(await (keep ? shortcutEditor.value.stage() : shortcutEditor.value.canClose()))) return;
    if (keep && ready.value && pendingPreset.value) turn?.stage(pendingPreset.value.result);
    pendingPreset.value = undefined;
    overlay.value = undefined;
  } finally {
    staging.value = false;
  }
}
function openThemeSettings() {
  void leavePreset(() => ui.openSettings('theme'));
}
function goBack() {
  void leavePreset(() => ui.back('home'));
}
function openRolePreset() {
  void leavePreset(() => {
    store.showPresetModal = true;
  });
}

async function handleNext() {
  if (stepBusy.value || !ready.value) return;
  creationError.value = '';
  if (store.currentStep === lastStep) {
    if (
      store.portrait?.candidate &&
      !(await confirmDialog({
        title: '还有一张立绘未采用',
        message: store.portrait.key
          ? '继续建档将保留原图，放弃新生成的候选图。'
          : '继续建档将放弃生成的候选图。',
        confirmLabel: '放弃候选图并建档',
        cancelLabel: '返回查看立绘',
      }))
    ) {
      store.portrait.editing = false;
      handleStepSelect(PORTRAIT_STEP);
      return;
    }
    try {
      const autoOpen = !!turn?.connection.model;
      const saveId = turn ? await store.startJourney(turn.save) : await store.startJourney();
      // 建档成功即清空草稿（含步骤、选择、大纲与生成模式）：否则回首页再点「新建存档」
      // 会直接落在确认页、上一个角色完整有效，一键就建出重复存档。
      // 只在成功后重置 —— 经「← 返回」离开而未建档时草稿保留是有意为之。
      store.resetAll();
      ui.navigate(turn ? 'turn' : 'game', saveId);
      if (autoOpen) ui.turnOpeningId = saveId;
    } catch (err) {
      console.error('[CreatePage] 创建存档失败:', err);
      // 必填项缺失：store 已跳回第一个缺项的步骤，这里把缺什么原样告诉玩家
      creationError.value = isMissingFieldsError(err)
        ? `${err.message}。已跳转到需要补全的步骤。`
        : turn && err instanceof Error && err.name === 'Error'
          ? '创建未完成，已保留草稿。' + err.message
          : '创建未完成，未保存新旅程。你的填写仍在，请重试。';
    }
  } else {
    await leavePreset(store.nextStep);
  }
}

/** persistJourney 的必填校验失败（消息以固定前缀开头），区别于落库等其他失败 */
function isMissingFieldsError(err: unknown): err is Error {
  return err instanceof Error && err.message.startsWith(MISSING_FIELDS_PREFIX);
}

/** 当前步骤下一步按钮被禁用的原因（仅必填步骤有）；缺项带所属步骤供页脚跳转 */
const blockedHint = computed<BlockedHint | null>(() => {
  if (store.isCreating) return null;
  const step = store.currentStep;
  // 最后一步用 store 的聚合清单（含「转生点数超支」，C-06），与 persistJourney 同一道闸门
  const items: BlockedHint['items'] =
    step === lastStep
      ? store.missingItems
      : (store.stepMissing[step] ?? []).map((label: string) => ({ label, step }));
  if (items.length === 0) return null;
  return {
    prefix: step === lastStep ? '开始旅程前还需补全：' : '还需完成：',
    currentStep: step,
    items,
  };
});

/**
 * 「重新开始」（H-04 / C-12）：草稿现在会跨刷新保留，放弃的角色必须有一个明确的丢弃入口。
 * 清空后回到准备页（生成模式也一并清掉），命定核心名单随 resetAll 清空，这里重新加载。
 */
async function handleRestart() {
  if (stepBusy.value) return;
  const confirmed = await confirmDialog({
    title: '重新开始创建角色？',
    message: '当前填写的角色草稿会被清空，且无法恢复。',
    details: [
      '难度、生成模式、角色信息、立绘与属性分配',
      '已选装备、道具、技能与背景',
      '命定核心与剧情设置、已生成的大纲',
      ...(turn ? ['本次新档的预设调整、DLC 和工坊选择'] : []),
    ],
    confirmLabel: '清空并重新开始',
    danger: true,
  });
  if (!confirmed) return;
  creationError.value = '';
  store.resetAll();
  if (turn) {
    accepted.value = false;
    void checkReadiness(true);
  } else void store.loadWorldBookEntries();
}

function handleStepSelect(step: number) {
  if (
    stepBusy.value ||
    !(turn ? JOURNEY_STEPS : LEGACY_STEPS).some(({ id }) => id === step) ||
    step === store.currentStep ||
    creationStepDisabled(step)
  )
    return;
  void leavePreset(() => {
    store.currentStep = step;
  });
}

onMounted(() => {
  void checkReadiness();
});
</script>

<template>
  <div class="create-page" :class="{ 'journey-wizard': turn && ready }">
    <CreateJourneyFrame
      v-if="turn && ready"
      :disabled="stepBusy"
      :preset-name="turn.presetName"
      @back="goBack"
      @theme="openThemeSettings"
      @dlc="overlay = 'dlc'"
      @workshop="overlay = 'workshop'"
      @preset="openPresetShortcut"
      @restart="handleRestart"
      @template="openRolePreset"
      @jump="handleStepSelect"
    />
    <!-- 原路返回：从游戏内开新档时取消应回到游戏页，而不是首页（UIL-05） -->
    <button
      v-if="!turn || !ready"
      class="back-btn"
      title="返回上一页"
      :disabled="stepBusy"
      @click="goBack"
    >
      ← 返回
    </button>

    <CreateSteps
      v-if="ready"
      :current="store.currentStep"
      :with-preset="!!turn"
      :disabled="stepBusy"
      @select="handleStepSelect"
    />

    <PointsBar
      v-if="ready && !turn"
      :total="store.reincarnationPoints"
      :used="store.totalCost"
      :difficulty-label="store.difficulty?.label"
    />

    <main ref="contentRef" class="create-content" :aria-busy="checking || stepBusy">
      <div v-if="turn && ready && chapter" class="folio-heading">
        <span>{{ stepNumber(chapterIndex + 1) }}</span>
        <h1>{{ chapter.label }}</h1>
        <span class="journey-rule" /><small>{{ chapter.chapter }}</small>
      </div>
      <div v-if="turn && checking" class="content-gate" role="status">正在读取建档资料…</div>
      <CreateReadiness
        v-else-if="!ready || (turn && store.currentStep === 0)"
        v-model:generation-mode="store.generationMode"
        :embedded="!!turn && ready"
        :issues="issues"
        :checking="checking"
        :check-error="checkError"
        :catalog-status="store.contentStatus"
        :content-source="content.contentStatus"
        :blocked="blocked"
        @accept="accepted = true"
        @recheck="checkReadiness()"
        @open-settings="ui.openSettings"
      >
        <div v-if="turn" class="turn-defaults">
          <FormSelect
            v-model="ui.creationEndpointId"
            label="对话连接"
            :options="turn.options"
            :disabled="checking"
          />
          <div class="turn-preset">
            <span>开场预设 · {{ turn.presetName || (checking ? '读取中…' : '尚未就绪') }}</span>
            <AppButton
              v-if="turn.presetAvailable && !ready"
              size="sm"
              :disabled="checking"
              @click="editingDefaults = true"
            >
              {{ turn.presetName ? '默认预设' : '检查预设' }}
            </AppButton>
            <AppButton v-if="ready" size="sm" @click="openPresetShortcut">调整本档预设</AppButton>
            <AppButton v-if="checkError" size="sm" @click="ui.openSettings('content-pack')"
              >管理内容包</AppButton
            >
            <AppButton v-if="checkError && store.creationPreset" size="sm" @click="discardPreset"
              >放弃新档预设调整</AppButton
            >
          </div>
          <label v-if="store.interactiveProgression !== undefined" class="progression-choice">
            <input v-model="store.interactiveProgression" type="checkbox" :disabled="checking" />
            <span>
              互动式推进
              <small>自动开启正文分节和演出。点击正文或按空格逐节阅读，读完后显示行动选项。</small>
            </span>
          </label>
        </div>
      </CreateReadiness>
      <p v-if="creationError" class="creation-error" role="alert">{{ creationError }}</p>
      <div v-if="turn && ready && store.currentStep === lastStep" class="confirmation-links">
        <AppButton size="sm" :disabled="stepBusy" @click="overlay = 'dlc'"
          >DLC · {{ store.enabledDlc.length }} / {{ store.dlcGroups.length }}</AppButton
        >
        <AppButton size="sm" :disabled="stepBusy" @click="overlay = 'workshop'"
          >工坊 ·
          {{
            store.enabledWorkshopProjectIds.size + Number(!!store.selectedWorkshopCore)
          }}</AppButton
        >
        <AppButton size="sm" :disabled="stepBusy" @click="openPresetShortcut"
          >{{ turn.presetName }} · {{ store.creationPreset ? '仅此新档' : '跟随默认' }}</AppButton
        >
      </div>
      <p v-if="turn && ready && store.currentStep === lastStep" class="opening-note" role="status">
        {{
          turn.connection.model
            ? '保存后使用 ' +
              turn.presetName +
              '，向 ' +
              turn.connection.model +
              ' 发送开局提示词并生成第一幕。'
            : '将先保存角色和开局提示词。配置对话连接后，使用 ' + turn.presetName + ' 生成第一幕。'
        }}
      </p>
      <!-- 内容加载门（D24）：三态。加载失败与「内容确实为空」在这里不可区分，
           也不必区分 —— 两者都是「没有可选内容」，画同一个空态。**不崩**。 -->
      <div
        v-if="ready && (store.contentStatus === 'loading' || store.contentStatus === 'idle')"
        class="content-gate"
      >
        正在加载内容目录…
      </div>
      <Transition
        v-else-if="ready"
        name="step-fade"
        mode="out-in"
        @after-leave="resetContentScroll"
      >
        <TurnPresetPanel
          v-if="turn && adjustingPreset && isDirectMode(store.generationMode)"
          ref="presetEditor"
          :creation="{
            mode: store.generationMode,
            preset: store.creationPreset,
            interactiveProgression: store.interactiveProgression,
          }"
          :current-model="turn.connection.model"
          :endpoint-id="ui.creationEndpointId"
          :disabled="stepBusy"
          @staged="turn.stage"
        />
        <Step2
          v-else-if="store.currentStep === 2"
          @open-workshop="overlay = 'workshop'"
          @open-dlc="overlay = 'dlc'"
        />
        <Step1
          v-else-if="turn && (store.currentStep === 1 || store.currentStep === ATTRIBUTES_STEP)"
          :key="store.currentStep"
          :section="store.currentStep === 1 ? 'profile' : 'attributes'"
        />
        <StepPortrait v-else-if="store.currentStep === PORTRAIT_STEP" />
        <component :is="currentComponent" v-else :key="store.currentStep" />
      </Transition>
    </main>

    <CreateFooter
      v-if="ready"
      :busy="stepBusy"
      :journey="!!turn"
      :can-prev="!stepBusy && (turn ? chapterIndex > 0 : store.currentStep > 0)"
      :can-next="!stepBusy && (store.stepValid[store.currentStep] ?? true)"
      :next-label="nextLabel"
      :blocked="blockedHint"
      @prev="leavePreset(store.prevStep)"
      @jump="handleStepSelect"
      @next="handleNext"
      @open-preset="openRolePreset"
      @restart="handleRestart"
    />

    <CreateDlcDialog v-if="turn && ready && overlay === 'dlc'" @close="overlay = undefined" />
    <CreateWorkshopDialog v-if="ready && overlay === 'workshop'" @close="overlay = undefined" />
    <AppModal
      v-if="turn && ready && overlay === 'preset' && isDirectMode(store.generationMode)"
      open
      title="调整预设 · 仅此新档"
      size="xxl"
      :closable="!staging"
      @close="closePresetShortcut(false)"
    >
      <TurnPresetPanel
        ref="shortcutEditor"
        :creation="{
          mode: store.generationMode,
          preset: pendingPreset ? pendingPreset.result?.preset : store.creationPreset,
          interactiveProgression: store.interactiveProgression,
        }"
        :current-model="turn.connection.model"
        :endpoint-id="ui.creationEndpointId"
        :disabled="stepBusy"
        @staged="previewPreset"
      />
      <template #footer
        ><AppButton :disabled="staging" @click="closePresetShortcut(false)">取消</AppButton
        ><AppButton variant="primary" :disabled="staging" @click="closePresetShortcut(true)"
          >保存到本档草稿</AppButton
        ></template
      >
    </AppModal>
    <PresetModal :visible="store.showPresetModal" @close="store.showPresetModal = false" />
    <AppModal
      v-if="turn && editingDefaults"
      open
      title="预设助手 · 新档默认设置"
      size="lg"
      @update:open="!$event && closeAssistant()"
    >
      <TurnPresetPanel
        ref="assistant"
        :current-model="turn.connection.model"
        :endpoint-id="ui.creationEndpointId"
        @saved="defaultsApplied"
      />
    </AppModal>
  </div>
</template>

<style scoped>
.turn-defaults {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--theme-spacing-sm);
  margin-top: var(--theme-spacing-lg);
}
.progression-choice {
  display: flex;
  align-items: baseline;
  gap: var(--theme-spacing-sm);
  padding-block: var(--theme-spacing-sm);
  cursor: pointer;
}
.progression-choice input {
  accent-color: var(--theme-primary);
}
.progression-choice small {
  display: block;
  color: var(--theme-text-secondary);
  line-height: 1.6;
}
.turn-preset {
  display: flex;
  flex-wrap: wrap;
  gap: var(--theme-spacing-sm);
  align-items: center;
}
.opening-note {
  line-height: 1.6;
  color: var(--theme-text-secondary);
  margin-block: var(--theme-spacing-md);
  font-size: 0.875rem;
}
.confirmation-links {
  display: flex;
  flex-wrap: wrap;
  gap: var(--theme-spacing-sm);
}
.creation-error {
  color: var(--theme-error);
}

.create-page {
  position: relative;
  height: 100vh;
  height: 100dvh;
  min-width: 0;
  background: var(--theme-window-bg);
}
.create-page:not(.journey-wizard) {
  display: flex;
  flex-direction: column;
}
.back-btn {
  position: absolute;
  top: 8px;
  left: 12px;
  z-index: 10;
  padding: 4px 12px;
  border: 1px solid var(--theme-card-border);
  border-radius: var(--theme-radius-md);
  background: var(--theme-card-bg);
  color: var(--theme-text-secondary);
  font-size: 0.8rem;
  font-weight: 600;
  cursor: pointer;
  transition: all var(--theme-transition-fast);
}
.back-btn:hover {
  border-color: var(--theme-primary);
  color: var(--theme-primary);
  background: color-mix(in srgb, var(--theme-primary) 8%, var(--theme-card-bg));
}
.create-content {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  max-width: 70rem;
  margin: 0 auto;
  width: 100%;
  padding: var(--theme-spacing-lg) var(--theme-spacing-xl);
  padding-bottom: calc(var(--theme-spacing-lg) + env(safe-area-inset-bottom, 20px));
}
@media (max-width: 960px) {
  .create-page:not(.journey-wizard) .create-content:has(.readiness) {
    margin-top: 2.5rem;
  }
}
@media (max-width: 560px) {
  .create-content {
    padding-inline: var(--theme-spacing-md);
  }
}
.step-loading {
  display: flex;
  align-items: center;
  justify-content: center;
  height: 100%;
  color: var(--theme-text-muted);
  font-size: 1rem;
}

/* 内容加载门（D24）—— 加载态居中、克制 */
.content-gate {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: var(--theme-spacing-xs);
  height: 100%;
  min-height: 12rem;
  color: var(--theme-text-muted);
  font-size: 0.875rem;
  text-align: center;
}
/* 步骤切换动画 */
.step-fade-enter-active,
.step-fade-leave-active {
  transition:
    opacity 0.2s ease,
    transform 0.2s ease;
}
.step-fade-enter-from {
  opacity: 0;
  transform: translateY(12px);
}
.step-fade-leave-to {
  opacity: 0;
  transform: translateY(-8px);
}
</style>
<style src="./journey.css"></style>
