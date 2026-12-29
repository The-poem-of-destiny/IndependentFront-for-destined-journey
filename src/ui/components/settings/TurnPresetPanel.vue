<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, shallowRef, watch } from 'vue';
import { validateDraft, type PresetDraft, type TurnGenerationMode } from '@engine/turn/presets';
import {
  getActivePackPayload,
  isProtectedContentInstalled,
  subscribePackRuntime,
} from '@engine/content/pack-runtime';
import { confirmDialog } from '@ui/lib/confirm-dialog';
import { turnCardEnabled } from '@ui/lib/turn-route';
import {
  loadPresetEditor,
  savePreset,
  stageCreationPreset,
  type CreationPreset,
  resetPreset,
  followPresetDefault,
  saveProfile,
  loadProfile,
  deleteProfile,
  importPreset,
  exportPreset,
  previewPreset,
  validatePresetRequest,
  type TurnPreviewContext,
} from '@ui/lib/turn-presets';
import AppButton from '../shared/AppButton.vue';
import AppCard from '../shared/AppCard.vue';
import AppModal from '../shared/AppModal.vue';
import AppTabs from '../shared/AppTabs.vue';
import FormSelect from '../shared/form/FormSelect.vue';
import TurnPresetOptions from './TurnPresetOptions.vue';
import TurnPresetEditor from './TurnPresetEditor.vue';

const props = withDefaults(
  defineProps<{
    saveId?: string;
    endpointId?: string;
    currentModel?: string;
    disabled?: boolean;
    turn?: TurnPreviewContext;
    creation?: {
      mode: TurnGenerationMode;
      preset?: CreationPreset;
      interactiveProgression?: boolean;
    };
  }>(),
  {
    saveId: undefined,
    endpointId: undefined,
    currentModel: undefined,
    disabled: false,
    turn: undefined,
    creation: undefined,
  },
);
const emit = defineEmits<{
  saved: [];
  staged: [result?: Awaited<ReturnType<typeof stageCreationPreset>>];
}>();
const draft = ref<PresetDraft>();
const catalog = shallowRef<Awaited<ReturnType<typeof loadPresetEditor>>>();
const profiles = ref<string[]>([]);
const profile = ref('');
const name = ref('');
const input = ref<HTMLInputElement>();
const busy = ref('');
const status = ref('');
const validationLabel = '正在本机验证预设';
const checked = ref(false);
const error = ref('');
const page = ref('tools');
const preview = shallowRef<Awaited<ReturnType<typeof previewPreset>>>();
const baseline = ref('');
const draftState = computed(() => JSON.stringify(draft.value));
const dirty = computed(() => !!draft.value && baseline.value !== draftState.value);
const blocked = computed(() => props.disabled || !!busy.value);
const canPreview = turnCardEnabled;
const ownership = computed(() => {
  if (props.creation) return props.creation.preset || dirty.value ? '仅此新档' : '跟随默认';
  if (!catalog.value) return props.saveId ? '当前存档' : '默认设置';
  if (props.saveId) return catalog.value.independent ? '本档独立设置' : '本档跟随默认';
  if (catalog.value.configured) return '本机默认设置';
  return catalog.value.defaultId ? '内容包原始默认' : '本机导入';
});
const choices = computed(() => {
  const result = (catalog.value?.choices ?? []).map((item) => ({
    value: item.id,
    label: item.name + (item.id === catalog.value?.defaultId ? ' · 包内默认' : ''),
  }));
  const current = draft.value;
  if (current && !result.some((i) => i.value === current.id))
    result.push({ value: current.id, label: current.name });
  return result;
});
const tabs = computed(() => [
  ...(draft.value?.pages
    .filter(
      (p) =>
        draft.value?.adapter === 'plugin' ||
        p.id === 'tools' ||
        draft.value?.groups.some((g) => g.page === p.id && !['structure', 'models'].includes(g.id)),
    )
    .map((p) => ({ key: p.id, label: p.label })) ?? []),
  ...(draft.value?.protected ? [] : [{ key: 'advanced', label: '高级编辑' }]),
]);
const issue = computed(() => {
  if (!draft.value) return '';
  try {
    validateDraft(draft.value);
    return '';
  } catch (e) {
    return message(e);
  }
});
function message(e: unknown) {
  return e instanceof Error ? e.message : '处理预设时发生错误';
}

let epoch = 0;
let activePack = getActivePackPayload();
const protectedPack = ref(isProtectedContentInstalled());
// 运行态也会通告旧世界书和旧预设编辑。只在包切换、锁定或解锁时清除本页。
const unsubscribe = subscribePackRuntime(() => {
  const next = getActivePackPayload();
  const protectedNow = isProtectedContentInstalled();
  if (next === activePack && protectedNow === protectedPack.value) return;
  activePack = next;
  protectedPack.value = protectedNow;
  clear();
  if (!next && protectedNow) {
    error.value = '当前内容包已锁定，请在内容包设置中解锁。';
    return;
  }
  const ticket = epoch;
  queueMicrotask(() => {
    if (ticket === epoch) void reload();
  });
});
function beforeUnload(event: BeforeUnloadEvent) {
  if (!dirty.value) return;
  event.preventDefault();
  event.returnValue = '';
}
onMounted(() => window.addEventListener('beforeunload', beforeUnload));
onUnmounted(() => {
  window.removeEventListener('beforeunload', beforeUnload);
  epoch++;
  unsubscribe();
});
async function run<T>(
  label: string,
  task: (ticket: number) => Promise<T>,
  done: (result: T) => void,
) {
  if (busy.value) return;
  const ticket = ++epoch;
  busy.value = label;
  checked.value = label === validationLabel;
  status.value = '';
  error.value = '';
  try {
    const result = await task(ticket);
    if (ticket === epoch) done(result);
  } catch (e) {
    if (ticket === epoch) error.value = message(e);
  } finally {
    if (ticket === epoch) busy.value = '';
  }
}
function edit(next: PresetDraft) {
  draft.value = next;
  preview.value = undefined;
  page.value = tabs.value[0]?.key ?? 'tools';
}
function clear() {
  epoch++;
  busy.value = '';
  checked.value = false;
  status.value = '';
  error.value = '';
  draft.value = undefined;
  preview.value = undefined;
  catalog.value = undefined;
  baseline.value = '';
  profiles.value = [];
  profile.value = '';
  name.value = '';
}
async function reload() {
  clear();
  await run(
    '正在读取预设',
    () =>
      props.creation
        ? loadPresetEditor(undefined, undefined, props.creation)
        : loadPresetEditor(props.saveId),
    (result) => {
      catalog.value = result;
      profiles.value = result.profiles;
      edit(result.draft);
      baseline.value = JSON.stringify(result.draft);
    },
  );
}
watch(
  () => props.saveId,
  () => void reload(),
  { immediate: true },
);
async function discard() {
  if (!dirty.value) return true;
  const ticket = epoch;
  return (
    (await confirmDialog({
      title: '放弃未应用的修改？',
      message: '当前编辑内容将丢失。已保存的配置方案不会改变。',
      confirmLabel: '放弃修改',
      cancelLabel: '继续编辑',
    })) && ticket === epoch
  );
}
async function canClose() {
  return (
    (!busy.value || ['正在读取预设', '正在本机组装消息', validationLabel].includes(busy.value)) &&
    (await discard())
  );
}
// 向导切步时先校验并暂存，建档成功前不写入本机默认值或任何存档。
async function stage() {
  if (!props.creation || busy.value) return false;
  if (!dirty.value) return true;
  const current = draft.value;
  if (!current || issue.value) return false;
  let staged = false;
  await run(
    '正在检查新档预设',
    () => stageCreationPreset(current),
    (result) => {
      baseline.value = JSON.stringify(current);
      emit('staged', result);
      staged = true;
    },
  );
  return staged;
}
async function followForCreation() {
  if (!props.creation || !(await discard())) return;
  await run(
    '正在读取预设',
    () =>
      loadPresetEditor(undefined, undefined, {
        interactiveProgression: props.creation?.interactiveProgression,
      }),
    (result) => {
      catalog.value = result;
      edit(result.draft);
      baseline.value = JSON.stringify(result.draft);
      emit('staged');
    },
  );
}
defineExpose({ canClose, reload, stage });
const selectKey = ref(0);
async function select(id: string) {
  // 下拉框已由浏览器切换。取消或加载失败后仍需显示原来的预设。
  selectKey.value++;
  if (!id || id === draft.value?.id || blocked.value || !(await discard())) return;
  await run(
    '正在读取预设',
    () => loadPresetEditor(props.saveId, id),
    (result) => {
      catalog.value = result;
      edit(result.draft);
      status.value = props.creation ? '已载入。' : '已载入，应用后生效。';
    },
  );
}
function apply() {
  const current = draft.value;
  if (!current || issue.value || blocked.value) return;
  return run(
    '正在应用',
    () => savePreset(current, props.saveId),
    () => {
      if (catalog.value) catalog.value = { ...catalog.value, independent: true, configured: true };
      current.warnings = [];
      baseline.value = JSON.stringify(current);
      status.value = '已应用。';
      emit('saved');
    },
  );
}
async function reset() {
  const current = draft.value;
  if (!current || !(await discard())) return;
  await run(
    '正在读取原始预设',
    () => resetPreset(current.id),
    (value) => {
      edit(value);
      status.value = props.creation ? '已载入原始设置。' : '已载入原始设置，应用后生效。';
    },
  );
}
async function follow() {
  const saveId = props.saveId;
  const ticket = epoch;
  if (
    !saveId ||
    blocked.value ||
    !(await confirmDialog({
      title: '重新跟随内容包默认设置？',
      message: '当前档的独立设置和未应用的修改将移除。已保存的故事与配置方案均保留。',
      confirmLabel: '恢复跟随',
    })) ||
    ticket !== epoch
  )
    return;
  await run(
    '正在恢复跟随',
    () => followPresetDefault(saveId),
    () => {
      emit('saved');
      void reload();
    },
  );
}
async function storeProfile() {
  const value = name.value.trim();
  const ticket = epoch;
  const current = draft.value;
  if (!current || !value || issue.value || blocked.value) return;
  if (
    (profiles.value.includes(value) &&
      !(await confirmDialog({
        title: '覆盖同名方案？',
        message: '将用当前设置替换方案「' + value + '」。',
        confirmLabel: '覆盖',
        danger: true,
      }))) ||
    ticket !== epoch
  )
    return;
  await run(
    '正在保存方案',
    () => saveProfile(value, current),
    () => {
      if (!profiles.value.includes(value)) profiles.value = [...profiles.value, value];
      profile.value = value;
      name.value = '';
      status.value = '已保存方案「' + value + '」。';
    },
  );
}
async function restoreProfile() {
  const value = profile.value;
  if (!value || !(await discard())) return;
  await run(
    '正在载入方案',
    () => loadProfile(value),
    (result) => {
      edit(result);
      status.value = '已载入「' + value + (props.creation ? '」。' : '」，应用后生效。');
    },
  );
}
async function removeProfile() {
  const value = profile.value;
  const ticket = epoch;
  if (
    !value ||
    !(await confirmDialog({
      title: '删除配置方案？',
      message: '将从本机删除「' + value + '」，不改变已应用的设置。',
      confirmLabel: '删除',
      danger: true,
    })) ||
    ticket !== epoch
  )
    return;
  await run(
    '正在删除方案',
    () => deleteProfile(value),
    () => {
      profiles.value = profiles.value.filter((p) => p !== value);
      profile.value = '';
      status.value = '已删除方案。';
    },
  );
}
async function upload(event: Event) {
  const el = event.target as HTMLInputElement;
  const file = el.files?.[0];
  el.value = '';
  if (!file || blocked.value || !(await discard())) return;
  await run(
    '正在导入预设',
    async (ticket) => {
      const text = await file.text();
      if (ticket !== epoch) throw new Error('内容包已切换，请重新选择文件');
      const result = await importPreset(text, file.name.replace(/\.json$/i, ''));
      if (ticket !== epoch) throw new Error('内容包已切换，请重新选择文件');
      return { result, next: await loadPresetEditor(props.saveId, result.id) };
    },
    ({ result, next }) => {
      catalog.value = next;
      profiles.value = next.profiles;
      edit(result);
      status.value = props.creation ? '预设已导入本机。' : '预设已导入本机，应用后生效。';
    },
  );
}
function download() {
  const current = draft.value;
  if (!current || issue.value) return;
  return run(
    '正在导出预设',
    () => exportPreset(current),
    (text) => {
      const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
      try {
        const a = document.createElement('a');
        a.href = url;
        a.download = current.name.replace(/[\\/:*?"<>|]/g, '-') + '.json';
        a.click();
        status.value = '已导出当前编辑内容。';
      } finally {
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
    },
  );
}
const previewContext = computed(() =>
  props.creation ? { creationMode: props.creation.mode } : props.turn,
);
// 本机检查结果仅适用于本次草稿、模型、生成模式和待提交行动。
watch(
  [
    draftState,
    () => props.endpointId,
    () => props.currentModel,
    () => JSON.stringify(previewContext.value),
  ],
  () => {
    if (!checked.value) return;
    if (busy.value === validationLabel) {
      epoch++;
      busy.value = '';
    }
    status.value = '';
    error.value = '';
    checked.value = false;
  },
);
function verify() {
  const current = draft.value;
  if (!canPreview || !current || issue.value || props.turn?.pendingDraft || blocked.value) return;
  return run<string>(
    validationLabel,
    () =>
      validatePresetRequest(
        current,
        props.saveId,
        props.currentModel,
        previewContext.value,
        props.endpointId,
      ),
    (result) => {
      status.value = result;
    },
  );
}
function inspect() {
  const current = draft.value;
  if (
    !current ||
    issue.value ||
    props.turn?.pendingDraft ||
    protectedPack.value ||
    current.protected
  )
    return;
  return run(
    '正在本机组装消息',
    () => previewPreset(current, props.saveId, props.currentModel, previewContext.value),
    (result) => {
      preview.value = result;
    },
  );
}
</script>

<template>
  <AppCard class="assistant" padding="md">
    <div class="heading">
      <h4>{{ creation ? '调整预设' : '预设助手' }}</h4>
      <span>{{ ownership }}</span>
    </div>
    <p v-if="creation">修改仅用于这次新建的存档，切换步骤时自动保留。</p>
    <p v-else>
      {{
        saveId ? '应用后，此存档将独立使用所选预设。' : '新档和未单独设置的存档将使用此配置。'
      }}已应用的预设设置、个人导入的预设和保存的方案都留在本机浏览器，不随存档备份迁移。原始内容包保持不变。
    </p>
    <input ref="input" type="file" hidden accept=".json,application/json" @change="upload" />
    <fieldset v-if="draft" :disabled="blocked" class="controls">
      <div class="toolbar">
        <FormSelect
          v-if="choices.length > 1"
          :key="selectKey"
          :model-value="draft.id"
          :options="choices"
          label="当前预设"
          @update:model-value="select"
        />
        <strong v-else>{{ draft.name }}</strong>
        <AppButton v-if="creation?.preset" size="sm" @click="followForCreation"
          >恢复跟随默认</AppButton
        >
        <AppButton size="sm" @click="input?.click()">导入 JSON</AppButton>
        <AppButton size="sm" :disabled="!!issue || draft.protected" @click="download"
          >导出 JSON</AppButton
        >
      </div>
      <details class="profiles">
        <summary>配置方案与默认值</summary>
        <div class="stack">
          <p v-if="!creation">
            同一内容包的存档可以共用方案。保存方案会记录当前编辑内容，需另行应用才会影响生成。
          </p>
          <div class="toolbar">
            <label class="form-label"
              >方案名称<input
                v-model="name"
                class="form-input"
                placeholder="输入新名称或同名覆盖"
                maxlength="80"
            /></label>
            <AppButton size="sm" :disabled="!!issue || !name.trim()" @click="storeProfile"
              >保存方案</AppButton
            >
          </div>
          <div v-if="profiles.length" class="toolbar">
            <FormSelect
              v-model="profile"
              :options="profiles.map((p) => ({ label: p, value: p }))"
              label="已有方案"
              placeholder="选择配置方案"
            />
            <AppButton size="sm" :disabled="!profile" @click="restoreProfile">载入</AppButton>
            <AppButton size="sm" variant="ghost" :disabled="!profile" @click="removeProfile"
              >删除方案</AppButton
            >
          </div>
          <div class="toolbar">
            <AppButton size="sm" @click="reset">载入预设原值</AppButton>
            <AppButton v-if="saveId" size="sm" :disabled="!catalog?.independent" @click="follow"
              >恢复跟随默认</AppButton
            >
          </div>
        </div>
      </details>
      <p v-if="draft.protected">受保护的预设可调整选项，不开放原文编辑、导出或完整请求预览。</p>
      <p v-else-if="protectedPack">当前内容包受保护，完整请求预览已停用。</p>
      <p v-for="(warning, i) of draft.warnings" :key="i" class="warning">{{ warning }}</p>
      <AppTabs class="preset-pages" :tabs="tabs" :active="page" @select="page = $event" />
      <TurnPresetEditor
        v-if="page === 'advanced' && !draft.protected"
        v-model="draft"
        :current-model="currentModel"
        :disabled="blocked"
      />
      <TurnPresetOptions
        v-else
        v-model="draft"
        :page="page"
        :current-model="currentModel"
        :save-mode="creation?.mode ?? (saveId ? (turn?.generationMode ?? 'direct') : undefined)"
      />
    </fieldset>
    <div class="action-bar">
      <p v-if="error || issue" role="alert" class="problem">{{ error || issue }}</p>
      <details v-if="checked && !busy && status.length > 70" class="validation-result">
        <summary>
          <span role="status">{{ status.split(' · ').slice(0, 2).join(' · ') }}</span>
        </summary>
        <p>{{ status.split(' · ').slice(2).join(' · ') }}</p>
      </details>
      <p v-else-if="busy || status" role="status">{{ busy || status }}</p>
      <p v-if="turn?.pendingDraft">请先处理当前草稿，再预览新行动。重试草稿会沿用原请求。</p>
      <p v-if="!canPreview">请从本机原卡入口验证预设、预览请求和生成剧情。旧档沿用建档时的配置。</p>
      <div v-if="draft" class="toolbar">
        <span v-if="!creation" class="state">{{ dirty ? '尚未应用' : '已加载' }}</span>
        <AppButton size="sm" variant="ghost" :disabled="blocked || !dirty" @click="reload"
          >撤销修改</AppButton
        >
        <AppButton
          size="sm"
          title="仅在本机组装并检查，不发送给模型"
          :loading="busy === validationLabel"
          :disabled="!canPreview || blocked || !!issue || turn?.pendingDraft"
          @click="verify"
          >验证预设</AppButton
        >
        <AppButton
          size="sm"
          :loading="busy === '正在本机组装消息'"
          :disabled="
            !canPreview ||
            blocked ||
            !!issue ||
            protectedPack ||
            draft.protected ||
            turn?.pendingDraft
          "
          @click="inspect"
          >预览请求</AppButton
        >
        <AppButton
          v-if="!creation"
          variant="primary"
          size="sm"
          :loading="busy === '正在应用'"
          :disabled="blocked || !!issue"
          @click="apply"
          >{{ saveId ? '应用到本档' : '应用为默认' }}</AppButton
        >
      </div>
      <div v-else-if="!busy" class="toolbar">
        <AppButton v-if="!protectedPack" size="sm" :disabled="disabled" @click="input?.click()"
          >导入 JSON</AppButton
        >
        <AppButton size="sm" :disabled="disabled" @click="reload">重新读取</AppButton>
      </div>
    </div>

    <AppModal
      :open="!!preview"
      title="发送前预览"
      size="xl"
      @update:open="!$event && (preview = undefined)"
    >
      <div v-if="preview" class="stack">
        <strong
          >{{ preview.messages.length }} 条消息 · 估计
          {{ preview.estimatedTokens.toLocaleString() }} tokens</strong
        >
        <p>仅在本机组装，未发送给模型。消息可能包含私人剧情和设定。</p>
        <p v-if="dirty && !creation">此预览包含尚未应用的预设修改。请先应用，再按新设置生成。</p>
        <p>{{ preview.note }}</p>
        <details v-for="(m, i) of preview.messages" :key="i" class="message">
          <summary>
            {{ i + 1 }} · {{ m.role }} · {{ m.content.length.toLocaleString() }} 字符
          </summary>
          <pre>{{ m.content }}</pre>
        </details>
      </div>
    </AppModal>
  </AppCard>
</template>

<style scoped src="./settings-chrome.css"></style>
<style scoped>
.assistant,
.controls,
.stack {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  min-width: 0;
  gap: var(--theme-spacing-md);
  align-content: start;
}
.assistant {
  font-size: 0.875rem;
  color: var(--theme-text-primary);
  line-height: 1.55;
  overflow-wrap: anywhere;
}
.controls {
  padding: 0;
  border: 0;
  margin: 0;
}
.heading,
.toolbar {
  display: flex;
  align-items: center;
  gap: var(--theme-spacing-sm);
  flex-wrap: wrap;
}
.heading h4 {
  font-family: var(--theme-font-title);
  font-size: 1.125rem;
  color: var(--theme-text-primary);
  margin: 0;
}
.heading span,
.state {
  font-size: 0.8125rem;
  color: var(--theme-primary);
}
p {
  font-size: 0.8125rem;
  color: var(--theme-text-muted);
  margin: 0;
  line-height: 1.55;
}
.toolbar {
  align-items: flex-end;
}
.toolbar .form-label,
.toolbar > :deep(.form-field) {
  flex: 1 1 11rem;
  min-width: 0;
}
.toolbar :deep(select),
.toolbar input {
  min-width: 0;
  max-width: 100%;
}
.controls :deep(input[type='checkbox']) {
  accent-color: var(--theme-primary);
}
.assistant :deep(.app-btn) {
  min-height: 2.25rem;
}
summary {
  cursor: pointer;
  color: var(--theme-primary);
  padding-block: var(--theme-spacing-sm);
  font-size: 0.875rem;
}
.profiles,
.message {
  background: var(--theme-content-bg);
  border: 1px solid var(--theme-card-border);
  border-radius: var(--theme-radius-md);
  padding-inline: var(--theme-spacing-md);
}
.profiles .stack {
  padding-bottom: var(--theme-spacing-md);
}
.message pre {
  font-family: var(--theme-font-body);
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  line-height: 1.6;
  max-height: 50vh;
  overflow: auto;
}
.action-bar {
  position: sticky;
  bottom: 0;
  z-index: 1;
  background: var(--theme-card-bg);
  border-top: 1px solid var(--theme-card-border);
  display: grid;
  gap: var(--theme-spacing-sm);
  padding-block: var(--theme-spacing-sm);
}
/* 弹窗的滚动容器有内边距，固定工具栏要贴到可视区域底边。 */
.modal-body .action-bar {
  bottom: calc(0px - var(--theme-spacing-xl));
}
.controls :deep(input),
.controls :deep(select),
.controls :deep(textarea),
.controls :deep(button) {
  scroll-margin-bottom: min(35vh, 11rem);
}
.validation-result summary {
  padding: 0;
  font-size: 0.8125rem;
  line-height: 1.5;
}
.validation-result p {
  max-height: 18vh;
  overflow: auto;
  padding-top: var(--theme-spacing-xs);
}
/* 助手也嵌在游戏的窄弹窗内。所有分组都要能直接看见。 */
.preset-pages :deep(.tab-list) {
  flex-wrap: wrap;
}
.preset-pages :deep(.tab-item) {
  flex: 1 0 5rem;
  min-height: 2.75rem;
  padding-inline: var(--theme-spacing-xs);
}
@media (max-width: 520px) {
  .assistant,
  .controls {
    gap: var(--theme-spacing-sm);
  }
  .toolbar {
    gap: var(--theme-spacing-xs);
  }
  .toolbar :deep(.app-btn) {
    padding-inline: var(--theme-spacing-sm);
  }
  .action-bar {
    max-height: 43vh;
    overflow: auto;
  }
}
.action-bar .toolbar {
  align-items: center;
  justify-content: flex-end;
}
.state {
  margin-right: auto;
}
.problem {
  color: var(--theme-error);
}
.warning {
  color: var(--theme-warning);
}
</style>
