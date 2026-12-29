<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue';
import { confirmDialog } from '@ui/lib/confirm-dialog';
import { useFloorRecord, useFloorUI } from '@ui/lib/floor-ui';
import { recordPlayerAction } from '@ui/lib/playtest-client';
import type { TurnControls } from '@ui/lib/use-turn-controls';
import { useLazyPanel } from '@ui/lib/view-loader';
import { useUIStore } from '@ui/stores/ui-store';
import { useNsfwText } from '@ui/composables/useNsfwText';
import AppButton from '../shared/AppButton.vue';
import AppModal from '../shared/AppModal.vue';
import PanelLoadState from '../shared/PanelLoadState.vue';
import SaveManagerHost from '../shared/SaveManagerHost.vue';
import TurnInspector from './TurnInspector.vue';
import TurnJournal from './TurnJournal.vue';
import TurnActions from './TurnActions.vue';
import TurnBranches from './TurnBranches.vue';
import type TurnPresetPanel from '../settings/TurnPresetPanel.vue';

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
  editReply,
  generationMode,
  selection,
  endpoints,
  library,
  recover,
  discard,
  exportDiagnostics,
  cancel,
  ready,
  panel,
  revise,
  editor,
  confirming,
  savedEdit,
  partialDraft,
  editableDraft,
  currentModel,
  locateJournal,
  switchFloor,
} = props.session;
const assistant = ref<InstanceType<typeof TurnPresetPanel>>();
const {
  component: presetPanel,
  failed: presetFailed,
  retry: retryPreset,
} = useLazyPanel(() => (ready.value && panel.value === 'preset' ? 'preset' : null), {
  preset: () => import('../settings/TurnPresetPanel.vue'),
});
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
      title: '放弃这次编辑？',
      message: '修改尚未保存。',
      confirmLabel: '放弃修改',
      cancelLabel: '继续编辑',
    }))
  )
    return;
  savedEdit.value = undefined;
}
async function submitCorrection() {
  if (!ready.value || busy.value || !savedEdit.value?.trim() || !savedEditDirty.value) return;
  const saveId = active.value?.saveId;
  await editReply(savedEdit.value);
  if (!error.value) {
    recordPlayerAction('prose_rewrite', saveId);
    savedEdit.value = undefined;
  }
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
const floor = useFloorUI();
const target = () => (panel.value === 'records' && floor ? floor.target || floor.floorId : '');
const { record, failed: recordFailed } = useFloorRecord(floor, target);
const historical = computed(() => !!record.value && record.value.id !== active.value?.id);
const tools = {
  records: '回合记录',
  actions: '行动',
  branches: '存档分支',
};
const tool = computed(() => {
  const id = panel.value;
  return id && id !== 'preset' && id !== 'journal' ? id : undefined;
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
    <template v-if="tool === 'records'">
      <p v-if="recordFailed" role="alert">未能读取所选楼层，请重新打开记录。</p>
      <p v-else-if="!record" role="status">正在读取这一楼…</p>
      <template v-else>
        <p v-if="historical" class="subtle">
          第 {{ view.history.findIndex((entry) => entry.id === record?.id) }} 楼 · 历史记录只读
        </p>
        <TurnInspector
          :floor="record.data"
          panel="记录"
          :historical="historical"
          :busy="busy"
          @report="exportDiagnostics"
        />
      </template>
    </template>
    <TurnBranches
      v-else-if="tool === 'branches'"
      :view="view"
      :blocked="blocked"
      @checkout="switchFloor"
    />
    <template v-else>
      <TurnActions :floor="active.data" :busy="blocked || revise" @action="floor?.fill($event)" />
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
    <component
      :is="presetPanel"
      v-if="presetPanel"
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
    <PanelLoadState v-else label="预设助手" :failed="presetFailed" @retry="retryPreset" />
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
  <SaveManagerHost :open="library" :turn="session" @close="closeLibrary" />
  <AppModal
    :open="savedEdit !== undefined"
    title="编辑回复"
    size="lg"
    :closable="!busy"
    @update:open="!$event && closeCorrection()"
  >
    <div v-if="active && savedEdit !== undefined" class="library">
      <textarea v-model="savedEdit" class="raw" aria-label="完整回复" :disabled="busy" />
      <p v-if="error" role="alert">{{ filter(error) }}</p>
      <div class="tools">
        <AppButton :disabled="busy" @click="closeCorrection">取消</AppButton>
        <AppButton
          variant="primary"
          :disabled="busy || !ready || !savedEditDirty || !savedEdit.trim()"
          @click="submitCorrection"
          >保存回复</AppButton
        >
      </div>
    </div>
  </AppModal>
  <AppModal
    :open="editor"
    :title="!editableDraft ? '查看草稿' : partialDraft ? '手动补全回复' : '编辑草稿'"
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
</style>
