<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import { confirmDialog } from '@ui/lib/confirm-dialog';
import type { TurnControls } from '@ui/lib/use-turn-controls';
import { useUIStore } from '@ui/stores/ui-store';
import { useNsfwText } from '@ui/composables/useNsfwText';
import AppButton from '../shared/AppButton.vue';
import AppModal from '../shared/AppModal.vue';
import SaveManager from '../shared/SaveManager.vue';
import TurnInspector from './TurnInspector.vue';
import TurnJournal from './TurnJournal.vue';
import TurnActions from './TurnActions.vue';
import TurnBranches from './TurnBranches.vue';
import TurnPresetPanel from '../settings/TurnPresetPanel.vue';

const props = defineProps<{ session: TurnControls }>();
const ui = useUIStore();
const filter = useNsfwText();
const {
  rules,
  question,
  answer,
  journal,
  summaryEnabled,
  summarizing,
  saveJournalEntry,
  editSummary,
  setJournalVisibility,
  summarize,
  cancelSummary,
  discuss,
  view,
  active,
  draft,
  correction,
  stale,
  blocked,
  busy,
  status,
  canCancel,
  error,
  notice,
  input,
  gift,
  correct,
  creating,
  newMode,
  newPreset,
  generationMode,
  selection,
  endpoints,
  library,
  act,
  recover,
  discard,
  exportDiagnostics,
  cancel,
  newGame,
  confirmNew,
  ready,
  panel,
  canLeave,
  revise,
  editor,
  confirming,
  savedEdit,
  partialDraft,
  editableDraft,
  currentModel,
  locateJournal,
  offer,
  switchFloor,
  settings,
  confirmReplace,
} = props.session;
const assistant = ref<InstanceType<typeof TurnPresetPanel>>();
const editingDefaults = ref(false);
const defaultAssistant = ref<InstanceType<typeof TurnPresetPanel>>();
async function closeAssistant() {
  if (!assistant.value || (await assistant.value.canClose())) panel.value = undefined;
}
const draftEditDirty = computed(
  () => editor.value && !!draft.value && correction.value !== draft.value.raw,
);
async function closeDraftEditor() {
  if (busy.value) return;
  if (
    draftEditDirty.value &&
    !(await confirmDialog({
      title: '放弃这次修改？',
      message: '尚未校验的修改会丢失，原草稿保留。',
      confirmLabel: '放弃修改',
      cancelLabel: '继续编辑',
    }))
  )
    return;
  correction.value = draft.value?.raw ?? '';
  editor.value = false;
}
const savedEditDirty = computed(
  () => savedEdit.value !== undefined && savedEdit.value !== active.value?.data.raw,
);
function protectEdit(event: BeforeUnloadEvent) {
  if (!savedEditDirty.value && !draftEditDirty.value) return;
  event.preventDefault();
  event.returnValue = '';
}
onMounted(() => window.addEventListener('beforeunload', protectEdit));
onUnmounted(() => window.removeEventListener('beforeunload', protectEdit));
async function closeCorrection() {
  if (busy.value) return;
  if (
    savedEditDirty.value &&
    !(await confirmDialog({
      title: '放弃这次修正？',
      message: '尚未保存的修正会丢失，原楼层不变。',
      confirmLabel: '放弃修正',
      cancelLabel: '继续编辑',
    }))
  )
    return;
  savedEdit.value = undefined;
}
async function submitCorrection() {
  if (!ready.value || busy.value || !savedEdit.value?.trim() || !savedEditDirty.value) return;
  if (!(await confirmReplace('保存修正后会切换到新分支。')) || !savedEdit.value) return;
  await correct(savedEdit.value);
  if (!error.value) savedEdit.value = undefined;
}
async function discardReply() {
  const sibling = !stale.value && draft.value?.parent === active.value?.parentId;
  confirming.value = false;
  await discard();
  if (!draft.value) revise.value = sibling;
}
function closeLibrary() {
  if (busy.value) return;
  if (!view.value) ui.navigate('home');
  else library.value = false;
}
async function closeNew() {
  if (busy.value) return;
  if (editingDefaults.value) {
    if (!defaultAssistant.value || (await defaultAssistant.value.canClose()))
      editingDefaults.value = false;
    return;
  }
  creating.value = false;
  if (!view.value && !library.value) ui.navigate('home');
}
async function startGame() {
  if (!canLeave.value) return;
  if ((!draft.value || stale.value) && !(await confirmReplace('开始新旅程后将切换存档。'))) return;
  await confirmNew();
}
function defaultsApplied() {
  editingDefaults.value = false;
  void newGame();
}
const tools = {
  characters: '角色详情',
  records: '回合记录',
  items: '背包与装备',
  map: '地图与旅行',
  actions: '战斗与行动',
  branches: '存档分支',
};
const tool = computed(() => {
  const id = panel.value;
  return id && id !== 'preset' && id !== 'journal' ? id : undefined;
});
watch(rules, (value) => {
  if (!value) {
    editingDefaults.value = false;
    creating.value = false;
  }
});
</script>

<template>
  <AppModal
    v-if="ready && view && active && rules && tool"
    open
    :title="tools[tool]"
    size="lg"
    @update:open="!$event && (panel = undefined)"
  >
    <TurnInspector
      v-if="tool === 'characters' || tool === 'records'"
      :floor="active.data"
      :panel="tool === 'characters' ? '角色' : '记录'"
      :busy="busy"
      @report="exportDiagnostics"
    />
    <TurnBranches
      v-else-if="tool === 'branches'"
      :view="view"
      :blocked="blocked"
      @checkout="switchFloor"
    />
    <template v-else>
      <p v-if="revise" class="subtle">重新组装结束后可以执行本地行动。</p>
      <p v-else-if="gift" class="subtle">请先发送或编辑待赠礼行动，再调整物品和角色。</p>
      <TurnActions
        :floor="active.data"
        :geo="rules.geo ?? {}"
        :busy="blocked || revise || !!gift"
        :initial-tab="tool === 'map' ? '地图' : tool === 'actions' ? '战斗' : '行装'"
        @action="act"
        @gift="offer"
      />
    </template>
    <p v-if="error" role="alert">{{ filter(error) }}</p>
    <p v-if="notice" role="status">{{ filter(notice) }}</p>
  </AppModal>
  <AppModal
    v-if="ready && active && rules && panel === 'preset'"
    open
    title="预设助手 · 当前存档"
    size="lg"
    @update:open="!$event && closeAssistant()"
  >
    <TurnPresetPanel
      ref="assistant"
      :save-id="active.saveId"
      :current-model="currentModel"
      :turn="
        view && {
          action: input,
          generationMode,
          pendingDraft: !!draft && !stale,
          mode: revise ? 'rebuild' : 'next',
          expected: view.head,
          contentId: active.data.contentId,
          endpointId: selection || endpoints.length ? selection : undefined,
        }
      "
      :disabled="busy"
    />
  </AppModal>
  <AppModal
    v-if="ready && panel === 'journal'"
    open
    title="场外讨论与总结"
    size="lg"
    :closable="!busy"
    @update:open="!$event && (panel = undefined)"
  >
    <TurnJournal
      v-model:question="question"
      :floor-ids="view?.history.map((h) => h.id)"
      :entries="journal"
      :busy="busy || summarizing"
      :current-model="currentModel"
      :answer="answer"
      :can-cancel="canCancel || summarizing"
      :summary-enabled="summaryEnabled"
      :status="summarizing ? '正在后台总结' : status"
      @locate="locateJournal"
      @edit="editSummary"
      @visibility="setJournalVisibility"
      @discuss="discuss"
      @cancel="summarizing ? cancelSummary() : cancel()"
      @summarize="summarize($event)"
      @retry="summarize(undefined, $event)"
      @toggle="saveJournalEntry($event)"
      @remove="saveJournalEntry($event, true)"
    />
    <p v-if="error" role="alert">{{ filter(error) }}</p>
  </AppModal>
  <SaveManager v-if="library" :turn="session" @close-turn="closeLibrary" />
  <!-- 可能叠在存档管理上方。打开时挂载，让传送到 body 的窗口顺序与焦点顺序一致。 -->
  <AppModal
    v-if="creating"
    open
    :title="editingDefaults ? '预设助手 · 新档默认设置' : '新建存档'"
    :size="editingDefaults ? 'lg' : 'sm'"
    :closable="!busy"
    @update:open="!$event && closeNew()"
  >
    <div v-if="rules && editingDefaults" class="library">
      <TurnPresetPanel ref="defaultAssistant" :disabled="busy" @saved="defaultsApplied" />
      <div class="tools">
        <AppButton :disabled="busy" @click="closeNew">返回建档</AppButton>
      </div>
    </div>
    <div v-else class="library">
      <p>{{ rules?.plan.version }}{{ newPreset ? ' · ' + newPreset : '' }}</p>
      <p class="subtle">开场在本机完成，生成方式随这个存档保存。两种模式都在一次回复中更新变量。</p>
      <fieldset class="mode-choices" :disabled="busy">
        <legend>生成方式</legend>
        <label
          ><input v-model="newMode" type="radio" value="direct" />直出
          <small>每次从当前分支完整组装。</small></label
        >
        <label
          ><input v-model="newMode" type="radio" value="direct_cached" />缓存直出
          <small>复用相同历史的处理结果，按设置使用渠道缓存。</small></label
        >
      </fieldset>
      <p v-if="error" role="alert">{{ filter(error) }}</p>
      <p v-if="notice" role="status">{{ filter(notice) }}</p>
      <div class="tools">
        <AppButton :disabled="busy" @click="closeNew">取消</AppButton>
        <AppButton v-if="rules?.presetFromPack" :disabled="busy" @click="editingDefaults = true">{{
          newPreset ? '默认预设' : '检查预设'
        }}</AppButton>
        <AppButton
          v-if="rules?.presetFromPack && !newPreset"
          :disabled="!canLeave"
          @click="settings('content-pack')"
          >管理内容包</AppButton
        >
        <AppButton v-else variant="primary" :disabled="busy || !rules" @click="startGame"
          >开始旅程</AppButton
        >
      </div>
    </div>
  </AppModal>
  <AppModal
    :open="savedEdit !== undefined"
    title="修正已保存的回复"
    size="lg"
    :closable="!busy"
    @update:open="!$event && closeCorrection()"
  >
    <div v-if="active && savedEdit !== undefined" class="library">
      <p>{{ filter(active.data.input) }}</p>
      <p class="subtle">
        从原父楼按原随机记录重新结算。保存后切到新分支，原回复仍可切回，不会请求模型。
      </p>
      <textarea
        v-model="savedEdit"
        class="raw"
        aria-label="修正已保存的完整回复"
        :disabled="busy"
      />
      <p v-if="error" role="alert">{{ filter(error) }}</p>
      <div class="tools">
        <AppButton :disabled="busy" @click="closeCorrection">取消</AppButton>
        <AppButton
          variant="primary"
          :disabled="busy || !ready || !savedEditDirty || !savedEdit.trim()"
          @click="submitCorrection"
          >校验并另存分支</AppButton
        >
      </div>
    </div>
  </AppModal>
  <AppModal
    :open="editor"
    :title="!editableDraft ? '查看草稿' : partialDraft ? '手动补全回复' : '修正回复'"
    size="lg"
    :closable="!busy"
    @update:open="!$event && closeDraftEditor()"
  >
    <div v-if="draft" class="library">
      <p>{{ filter(draft.input) }}</p>
      <p role="alert">{{ filter(draft.error) }}</p>
      <p v-if="error" role="alert">{{ filter(error) }}</p>
      <p v-if="editableDraft && partialDraft" class="subtle">
        回复中断。请补全正文和变量更新块，核对物品与数值后再保存。
      </p>
      <textarea
        v-model="correction"
        class="raw"
        aria-label="完整模型回复"
        :readonly="!editableDraft"
        :disabled="busy"
      ></textarea>
      <template v-if="editableDraft">
        <p class="subtle">从原来的父楼重新校验完整回复，成功后保存。不会再调用模型。</p>
        <AppButton
          variant="primary"
          :disabled="
            busy || !correction.trim() || (partialDraft && correction.trim() === draft.raw.trim())
          "
          @click="recover(partialDraft)"
          >{{ partialDraft ? '校验补全并保存' : '重新校验并保存' }}</AppButton
        >
      </template>
    </div>
  </AppModal>
  <AppModal
    :open="confirming"
    title="丢弃未提交的草稿"
    size="sm"
    @update:open="confirming = $event"
  >
    <p>此回复将无法恢复，已保存的楼层保持不变。当前分支的原行动会回填到输入框。</p>
    <div class="tools">
      <AppButton @click="confirming = false">保留草稿</AppButton>
      <AppButton variant="danger" @click="discardReply">确认丢弃</AppButton>
    </div>
  </AppModal>
</template>

<style scoped>
.tools {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--theme-spacing-sm);
}
.subtle,
small {
  font-size: 0.83rem;
  color: var(--theme-text-secondary);
}
.library {
  display: grid;
  gap: var(--theme-spacing-md);
  overflow-wrap: anywhere;
}
.library p {
  margin: 0;
  line-height: 1.6;
}
.raw {
  display: block;
  width: 100%;
  min-width: 0;
  height: 40vh;
  resize: vertical;
  color: var(--theme-text-primary);
  background: var(--theme-surface-muted);
  font-family: monospace;
  border-radius: var(--theme-radius-md);
  border: 1px solid var(--theme-card-border);
  padding: var(--theme-spacing-sm);
}
.mode-choices {
  display: grid;
  gap: var(--theme-spacing-sm);
  border: 0;
  margin: 0;
  padding: 0;
  min-width: 0;
}
.mode-choices label {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  align-items: center;
  gap: var(--theme-spacing-xs) var(--theme-spacing-sm);
  padding: var(--theme-spacing-md);
  border: 1px solid var(--theme-card-border);
  border-radius: var(--theme-radius-md);
  cursor: pointer;
}
.mode-choices label:has(input:checked) {
  border-color: var(--theme-primary);
  background: color-mix(in srgb, var(--theme-primary) 8%, transparent);
}
.mode-choices input {
  accent-color: var(--theme-primary);
}
.mode-choices small {
  grid-column: 2;
  line-height: 1.55;
}
</style>
