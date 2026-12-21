<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue';
import { confirmDialog } from '@ui/lib/confirm-dialog';
import type { GiftIntent } from '@engine/turn/gift';
import { useUIStore } from '@ui/stores/ui-store';
import { useNsfwText } from '@ui/composables/useNsfwText';
import { useTurnGame } from '@ui/lib/use-turn-game';
import { turnNarrativeText } from '@ui/lib/turn-narrative';
import { row } from '@engine/turn/actions/shared';
import AppButton from '../shared/AppButton.vue';
import AppModal from '../shared/AppModal.vue';
import TurnInspector from './TurnInspector.vue';
import TurnJournal from './TurnJournal.vue';
import TurnChoices from './TurnChoices.vue';
import TurnActions from './TurnActions.vue';
import TurnArchiveReader from './TurnArchiveReader.vue';
import TurnSaveRemoval from './TurnSaveRemoval.vue';
import TurnNarrative from './TurnNarrative.vue';
import TurnPresetPanel from '../settings/TurnPresetPanel.vue';

const ui = useUIStore();
const filter = useNsfwText();
const {
  rules,
  compatible,
  question,
  answer,
  journal,
  summaryEnabled,
  summarizing,
  openJournal,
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
  unsaved,
  blocked,
  busy,
  status,
  canCancel,
  error,
  clearError,
  notice,
  input,
  gift,
  stageGift,
  correct,
  creating,
  newMode,
  newPreset,
  generationMode,
  preview,
  selection,
  endpoints,
  library,
  directory,
  generate,
  act,
  checkout,
  recover,
  discard,
  backup,
  exportDiagnostics,
  restore,
  refresh,
  cancel,
  newGame,
  confirmNew,
  openLibrary,
  resume,
} = useTurnGame();

const qualityNote = computed(() => {
  const runtime = draft.value?.runtime ?? active.value?.data.runtime;
  if (runtime?.kind === 'local' || runtime?.correction) return '';
  const report = row(runtime?.report);
  if (typeof report.notice === 'string') return report.notice;
  const q = row(report.quality);
  if (typeof q.visible !== 'number' || typeof q.minimum !== 'number' || q.level === 'ok') return '';
  const label =
    q.level === 'suspected'
      ? '高度疑似路由降级'
      : q.level === 'short'
        ? '回复明显偏短'
        : '回复略短';
  return (
    label +
    ' · 有效正文 ' +
    q.visible +
    ' 字，要求至少 ' +
    q.minimum +
    ' 字。字数仅作提示，未自动重试。'
  );
});
const panels = ['角色', '行动', '分支', '记录'] as const;
const assistantOpen = ref(false);
const readerId = ref('');
const discussionOpen = ref(false);
const assistant = ref<InstanceType<typeof TurnPresetPanel>>();
const editingDefaults = ref(false);
const defaultAssistant = ref<InstanceType<typeof TurnPresetPanel>>();
const currentModel = computed(
  () =>
    (selection.value ? endpoints.value.find((ep) => ep.id === selection.value) : endpoints.value[0])
      ?.defaultModel,
);
async function closeAssistant() {
  if (!assistant.value || (await assistant.value.canClose())) assistantOpen.value = false;
}
const panel = ref<(typeof panels)[number]>('角色');
const search = ref('');
const currentOnly = ref(false);
const mobileDetails = ref(false);
const revise = ref(false);
const editor = ref(false);
const partialDraft = computed(() => draft.value?.stage === 'generate' && !!draft.value.raw.trim());
const editableDraft = computed(
  () =>
    !!rules.value &&
    !stale.value &&
    !!draft.value &&
    !draft.value.data &&
    (draft.value.stage === 'settle' || partialDraft.value),
);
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
const savedEdit = ref<string>();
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
const confirming = ref(false);
const composer = ref<HTMLTextAreaElement>();
const transcript = ref<HTMLElement>();
const fileInput = ref<HTMLInputElement>();
const world = computed(() => row(active.value?.data.stat.世界));
const location = computed(() =>
  filter(String(world.value.地点 ?? ''))
    .split('-')
    .pop(),
);
const options = computed(() => {
  const runtime = active.value?.data.runtime;
  if (!runtime || runtime.kind === 'local') return [];
  const report = runtime.correction ? {} : row(runtime.report);
  if (Array.isArray(report.choices)) return report.choices;
  return Array.isArray(runtime.choices) ? runtime.choices.filter((c) => typeof c === 'string') : [];
});
const onPath = computed(() => new Set(view.value?.history.map((f) => f.id)));
const branchRows = computed(() => {
  if (!view.value) return [];
  const list = view.value.floors;
  const index = new Map(list.map((floor, i) => [floor.id, i]));
  return list
    .map((floor, i) => ({
      floor,
      index: i,
      parent: floor.parentId === null ? null : index.get(floor.parentId),
      input: filter(floor.data.input),
      story: turnNarrativeText(filter(floor.data.text)),
    }))
    .reverse();
});
const branches = computed(() => {
  const query = search.value.trim().toLowerCase();
  return branchRows.value.filter(
    ({ floor, input, story }) =>
      (!currentOnly.value || onPath.value.has(floor.id)) &&
      (!query || (input + '\n' + story).toLowerCase().includes(query)),
  );
});
const canLeave = computed(() => !busy.value && !unsaved.value);
const endpointMissing = computed(
  () => !!selection.value && !endpoints.value.some((e) => e.id === selection.value),
);
const canSend = computed(
  () =>
    !blocked.value && !!input.value.trim() && !endpointMissing.value && !!endpoints.value.length,
);
const hint = computed(() =>
  revise.value ? '编辑上轮行动，按新条件生成兄弟分支' : '接下来，你想做什么？',
);
const inputKey = computed(
  () => active.value?.saveId + '/' + active.value?.id + '/' + view.value?.head.revision,
);
const following = ref(true);

function showPanel(p: (typeof panels)[number]) {
  panel.value = p;
  mobileDetails.value = true;
}
function trackScroll() {
  const el = transcript.value;
  if (el) following.value = el.scrollHeight - el.scrollTop - el.clientHeight < 100;
}
async function locateJournal(floorId: string) {
  const index = view.value?.history.findIndex((floor) => floor.id === floorId) ?? -1;
  if (index < 0) return;
  discussionOpen.value = false;
  mobileDetails.value = false;
  await nextTick();
  const scroll = transcript.value;
  const article = scroll?.querySelectorAll<HTMLElement>('article[data-floor]')[index];
  if (scroll && article) {
    scroll.scrollTop = article.offsetTop;
    trackScroll();
  }
}
function latest() {
  const el = transcript.value;
  if (el) el.scrollTop = el.scrollHeight;
  following.value = true;
}
watch(inputKey, async () => {
  revise.value = false;
  const saved = ui.turnComposer;
  if (view.value && saved) {
    const { floor, head } = view.value;
    if (
      (!draft.value || stale.value) &&
      !saved.pendingDraft &&
      saved.saveId === floor.saveId &&
      saved.headId === head.headId &&
      saved.revision === head.revision
    ) {
      input.value = saved.input;
      gift.value = saved.gift ? { ...saved.gift } : undefined;
      revise.value = saved.revise;
    }
    ui.turnComposer = undefined;
  }
  editor.value = false;
  savedEdit.value = undefined;
  await nextTick();
  const el = transcript.value;
  if (!el) return;
  const last = el.querySelector<HTMLElement>('article:last-of-type');
  el.scrollTop = last ? last.offsetTop : 0;
  trackScroll();
});
watch(preview, async () => {
  if (following.value) {
    await nextTick();
    latest();
  }
});
watch(draft, (value) => {
  if (!value) editor.value = false;
});
function choose(text: string) {
  input.value = text;
  gift.value = undefined;
  composer.value?.focus();
}
async function pickChoice(text: string, immediate: boolean) {
  if (blocked.value || revise.value) return;
  if (immediate) {
    if (
      endpointMissing.value ||
      !endpoints.value.length ||
      !(await confirmReplace('选中的行动会立即发送。'))
    )
      return;
    if (blocked.value || revise.value) return;
  }
  choose(text);
  if (immediate) send();
}
async function offer(intent: GiftIntent) {
  const head = view.value?.head;
  if (
    input.value.trim() &&
    !(await confirmDialog({
      title: '改为赠礼行动？',
      message: '赠礼会替换还没发出的文字。确认后仍可检查，再自行发送。',
      confirmLabel: '填入赠礼',
      cancelLabel: '保留原文',
    }))
  )
    return;
  if (head !== view.value?.head || blocked.value) return;
  revise.value = false;
  stageGift(intent);
  mobileDetails.value = false;
  await nextTick();
  composer.value?.focus();
}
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
  if (busy.value || !savedEdit.value?.trim() || !savedEditDirty.value) return;
  if (!(await confirmReplace('保存修正后会切换到新分支。')) || !savedEdit.value) return;
  await correct(savedEdit.value);
  if (!error.value) savedEdit.value = undefined;
}
function send() {
  if (canSend.value) {
    following.value = true;
    void generate(revise.value ? 'rebuild' : 'next');
  }
}
function keydown(event: KeyboardEvent) {
  if (!event.isComposing && event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
    event.preventDefault();
    send();
  }
}
async function confirmReplace(reason: string) {
  if (!input.value.trim()) return true;
  const head = view.value?.head;
  const original = input.value;
  return (
    (await confirmDialog({
      title: '放弃尚未发送的行动？',
      message: reason + '行动框中的文字和待赠礼选择将被替换。',
      confirmLabel: '继续',
      cancelLabel: '保留行动',
    })) &&
    head === view.value?.head &&
    original === input.value &&
    !blocked.value
  );
}
async function resample() {
  if (await confirmReplace('重抽成功后会切换到新分支。')) await generate('resample');
}
async function beginRebuild() {
  if (!(await confirmReplace('重新组装会载入上轮行动。')) || !active.value) return;
  revise.value = true;
  choose(active.value.data.input);
  const previous = active.value.data.runtime.gift as GiftIntent | undefined;
  if (previous) gift.value = { ...previous };
}
async function discardReply() {
  const sibling = !stale.value && draft.value?.parent === active.value?.parentId;
  confirming.value = false;
  await discard();
  if (!draft.value) revise.value = sibling;
}
function title(id: string) {
  const stamp = /^card-(\d+)-/.exec(id)?.[1];
  return stamp ? new Date(Number(stamp)).toLocaleString('zh-CN') : '恢复档 · ' + id.slice(-8);
}
function importFile(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (file) void restore(file);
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
function defaultsApplied() {
  editingDefaults.value = false;
  void newGame();
}
function settings(section: 'api' | 'content-pack') {
  if (!canLeave.value) return;
  if (view.value) {
    const { head, floor } = view.value;
    ui.turnComposer = {
      saveId: floor.saveId,
      headId: head.headId,
      revision: head.revision,
      contentId: floor.data.contentId,
      generationMode: generationMode.value,
      pendingDraft: !!draft.value && !stale.value,
      input: input.value,
      revise: revise.value,
      ...(gift.value ? { gift: { ...gift.value } } : {}),
    };
  }
  ui.openSettings(section);
}
</script>
<template>
  <main class="turn-page">
    <header class="bar">
      <AppButton size="sm" variant="ghost" :disabled="!canLeave" @click="ui.navigate('home')">
        <i class="fa-solid fa-arrow-left" aria-hidden="true"></i>首页
      </AppButton>
      <h1>{{ location || '命定之诗' }}</h1>
      <span class="clock">{{ filter(String(world.时间 ?? '')) }}</span>
      <AppButton
        v-if="active && rules"
        size="sm"
        variant="ghost"
        :disabled="!canLeave"
        @click="assistantOpen = true"
        >预设</AppButton
      >
      <AppButton size="sm" variant="ghost" :disabled="!canLeave" @click="openLibrary"
        >存档</AppButton
      >
      <AppButton size="sm" variant="ghost" :disabled="!canLeave" @click="settings('api')"
        >设置</AppButton
      >
    </header>
    <div v-if="!library && error" class="alert" role="alert">
      <span>{{ filter(error) }}</span>
      <AppButton v-if="!rules" size="sm" :disabled="!canLeave" @click="settings('content-pack')"
        >管理内容包</AppButton
      >
      <AppButton size="sm" :disabled="busy" @click="refresh">重新读取</AppButton>
    </div>
    <div v-if="notice" class="notice" role="status">{{ notice }}</div>
    <div v-if="qualityNote && !library && !creating && !busy" class="notice" role="status">
      {{ qualityNote }}
    </div>
    <section v-if="!rules && draft && unsaved" class="recovery">
      <p role="alert">
        本页还有未保存的回复。请重新读取内容包，或先查看并复制回复再丢弃。离开页面将丢失这份回复。
      </p>
      <div class="tools">
        <AppButton size="sm" :disabled="busy" @click="editor = true">查看草稿</AppButton>
        <AppButton variant="danger" size="sm" :disabled="busy" @click="confirming = true"
          >丢弃草稿</AppButton
        >
      </div>
    </section>

    <div v-if="active && view && rules" class="workspace" :class="{ details: mobileDetails }">
      <nav class="mobile-nav" aria-label="游戏页面">
        <button type="button" :aria-pressed="!mobileDetails" @click="mobileDetails = false">
          故事
        </button>
        <button
          v-for="p in panels"
          :key="p"
          type="button"
          :aria-pressed="mobileDetails && panel === p"
          @click="showPanel(p)"
        >
          {{ p }}
        </button>
      </nav>
      <section class="story" aria-label="当前分支">
        <div ref="transcript" class="scroll" tabindex="0" @scroll.passive="trackScroll">
          <div class="column">
            <article
              v-for="(item, i) in view.history"
              :key="item.id"
              :data-floor="i"
              :class="{ local: item.kind === 'local' }"
            >
              <header class="floor-title">
                {{ i === 0 ? '序章' : '第 ' + i + ' 楼' }}
                <span>{{
                  item.kind === 'local' ? '本地行动' : i ? '旅途' : rules.plan.version
                }}</span>
              </header>
              <p v-if="item.data.input" class="player">{{ filter(item.data.input) }}</p>
              <p v-if="item.presentation?.location" class="subtle meta">
                {{ filter(item.presentation.location) }}
              </p>
              <div class="prose"><TurnNarrative :text="filter(item.data.text)" /></div>
              <details v-if="item.presentation?.summary" class="subtle meta">
                <summary>本楼摘要</summary>
                <p>{{ filter(item.presentation.summary) }}</p>
              </details>
            </article>
            <div v-if="preview" class="prose preview">
              <TurnNarrative :text="filter(preview)" streaming />
            </div>
            <TurnChoices
              v-if="options.length && !blocked && !revise"
              :items="options"
              :input="input"
              :disabled="busy"
              :can-request="!endpointMissing && !!endpoints.length"
              @pick="pickChoice"
            />
          </div>
        </div>
        <div class="footer">
          <div class="column">
            <div v-if="draft" class="recovery">
              <strong>{{
                stale
                  ? '其他版本的草稿，不能写入当前分支'
                  : draft.data
                    ? '尚未保存'
                    : '未提交的回复'
              }}</strong>
              <p v-if="draft.input">原行动 · {{ filter(draft.input) }}</p>
              <p role="alert">{{ filter(draft.error) }}</p>
              <div class="tools">
                <AppButton v-if="!stale && draft.data" size="sm" :disabled="busy" @click="recover()"
                  >重试保存</AppButton
                >
                <AppButton v-if="editableDraft" size="sm" :disabled="busy" @click="editor = true">{{
                  partialDraft ? '手动补全' : '检查并修正'
                }}</AppButton>
                <AppButton v-else size="sm" :disabled="busy" @click="editor = true"
                  >查看草稿</AppButton
                >
                <AppButton
                  v-if="!stale && !draft.data"
                  size="sm"
                  :disabled="busy"
                  @click="generate('next', true)"
                  >重新生成</AppButton
                >
                <AppButton size="sm" variant="ghost" :disabled="busy" @click="confirming = true"
                  >丢弃草稿</AppButton
                >
              </div>
            </div>
            <div class="tools">
              <span v-if="busy" role="status">{{ status || '正在读取' }}</span>
              <template v-else>
                <AppButton
                  size="sm"
                  variant="ghost"
                  :disabled="blocked"
                  @click="
                    discussionOpen = true;
                    clearError();
                    openJournal();
                  "
                  >场外讨论</AppButton
                >
                <select v-model="selection" aria-label="对话连接">
                  <option value="">{{ endpoints[0]?.defaultModel || '尚未设置对话 API' }}</option>
                  <option v-if="endpointMissing" :value="selection" disabled>原连接已失效</option>
                  <option v-for="ep in endpoints" :key="ep.id" :value="ep.id">
                    {{ ep.name }} · {{ ep.defaultModel }}
                  </option>
                </select>
                <AppButton
                  v-if="!endpoints.length"
                  size="sm"
                  :disabled="!canLeave"
                  @click="settings('api')"
                  >配置 API</AppButton
                >
                <AppButton
                  v-if="active.parentId"
                  size="sm"
                  variant="ghost"
                  :disabled="blocked"
                  @click="checkout(active.parentId)"
                  >回退</AppButton
                >
                <template v-if="active.data.runtime.kind === 'story' && !revise">
                  <AppButton size="sm" variant="ghost" :disabled="blocked" @click="resample"
                    >同条件重抽</AppButton
                  >
                  <AppButton size="sm" variant="ghost" :disabled="blocked" @click="beginRebuild"
                    >重新组装</AppButton
                  >
                  <AppButton
                    size="sm"
                    variant="ghost"
                    :disabled="blocked"
                    @click="
                      clearError();
                      savedEdit = active.data.raw;
                    "
                    >修正回复</AppButton
                  >
                </template>
                <AppButton
                  v-if="revise"
                  size="sm"
                  @click="
                    revise = false;
                    input = '';
                  "
                  >取消编辑</AppButton
                >
              </template>
              <AppButton v-if="!following" size="sm" variant="ghost" @click="latest"
                >到最新</AppButton
              >
            </div>
            <p v-if="gift && !draft" class="subtle" role="status">
              赠礼 · {{ filter(gift.item) }} × {{ gift.quantity }} →
              {{ filter(gift.recipient) }}。对方收下才转移，修改行动文字会转为自由输入。
            </p>
            <div class="compose">
              <textarea
                ref="composer"
                v-model="input"
                rows="2"
                aria-label="玩家行动"
                :placeholder="hint"
                :disabled="blocked"
                @keydown="keydown"
              ></textarea>
              <AppButton v-if="canCancel" variant="danger" @click="cancel">取消生成</AppButton>
              <AppButton v-else variant="primary" :disabled="!canSend" @click="send">{{
                revise ? '生成新分支' : '发送'
              }}</AppButton>
            </div>
          </div>
        </div>
      </section>

      <aside aria-label="游戏详情">
        <nav class="tabs" aria-label="查看详情">
          <button
            v-for="p in panels"
            :key="p"
            type="button"
            :aria-pressed="panel === p"
            @click="showPanel(p)"
          >
            {{ p }}
          </button>
        </nav>
        <div class="side-scroll">
          <TurnInspector
            v-if="panel === '角色' || panel === '记录'"
            :floor="active.data"
            :panel="panel"
            :busy="busy"
            @report="exportDiagnostics"
          />
          <template v-else-if="panel === '行动'">
            <p v-if="revise" class="subtle">正在重新组装上轮回复。结束编辑后可以执行本地行动。</p>
            <p v-else-if="gift" class="subtle">请先发送或编辑待赠礼行动，再调整物品和角色。</p>
            <TurnActions
              :floor="active.data"
              :geo="rules.geo ?? {}"
              :busy="blocked || revise || !!gift"
              @action="act"
              @gift="offer"
            />
          </template>
          <template v-else>
            <h2>存档分支</h2>
            <p class="subtle">切换会恢复该楼的状态，其他分支仍可返回。</p>
            <div class="search">
              <input
                v-model="search"
                type="search"
                placeholder="查找行动、地点或承诺"
                aria-label="搜索存档正文"
              />
              <label><input v-model="currentOnly" type="checkbox" /> 只看当前路径</label>
            </div>
            <p v-if="!branches.length" class="subtle">没有匹配的楼层。</p>
            <button
              v-for="b in branches"
              :key="b.floor.id"
              class="branch"
              type="button"
              :disabled="blocked || b.floor.id === active.id"
              :aria-current="b.floor.id === active.id ? 'step' : undefined"
              @click="checkout(b.floor.id)"
            >
              <small
                >编号 {{ b.index }} · {{ b.parent == null ? '开局' : '来自 ' + b.parent }} ·
                {{
                  b.floor.id === active.id
                    ? '当前'
                    : onPath.has(b.floor.id)
                      ? '当前路径'
                      : '其他分支'
                }}</small
              >
              <span>{{ (b.input || b.story).slice(0, 64) }}</span>
              <small v-if="b.input">{{ b.story.slice(0, 50) }}</small>
            </button>
          </template>
        </div>
        <div v-if="status || draft" class="side-status" role="status">
          {{ status || '有未提交的草稿' }}
          <AppButton v-if="canCancel" size="sm" @click="cancel">取消生成</AppButton>
          <AppButton v-else-if="draft" size="sm" @click="mobileDetails = false">查看故事</AppButton>
        </div>
      </aside>
    </div>
    <p v-else-if="!creating && !library && !error" class="notice" role="status">
      正在读取原卡和存档
    </p>

    <AppModal
      v-if="active && rules && assistantOpen"
      :open="assistantOpen"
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
      v-if="discussionOpen"
      :open="discussionOpen"
      title="场外讨论与总结"
      size="lg"
      :closable="!busy"
      @update:open="discussionOpen = $event"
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

    <AppModal
      :open="library"
      title="原卡存档"
      size="lg"
      :closable="!busy"
      @update:open="!$event && closeLibrary()"
    >
      <div class="library">
        <div class="tools">
          <AppButton v-if="rules" variant="primary" :disabled="busy" @click="newGame"
            >新建存档</AppButton
          >
          <AppButton v-else :disabled="!canLeave" @click="settings('content-pack')"
            >管理内容包</AppButton
          >
          <AppButton :disabled="busy" @click="fileInput?.click()">导入备份</AppButton>
          <input
            ref="fileInput"
            type="file"
            hidden
            accept=".json,application/json"
            @change="importFile"
          />
        </div>
        <p class="subtle">
          备份包含各分支、原始回复和请求记录，受保护预设不保留请求正文。草稿与预设助手设置需另行保存。首次恢复跟随默认预设，重复导入保留本机已有进度和偏好。
        </p>
        <p v-if="error" role="alert">{{ filter(error) }}</p>
        <p v-if="!directory.length && !busy">尚无原卡存档。原有存档可在首页的旧档管理中打开。</p>
        <div v-for="item in directory" :key="item.saveId" class="save">
          <div>
            <strong>{{ title(item.saveId) }}</strong>
            <p>{{ turnNarrativeText(filter(item.text)).slice(0, 65) }}</p>
            <small v-if="!compatible(item.contentId)">需要打开对应的原卡版本</small>
          </div>
          <div class="tools">
            <AppButton
              v-if="compatible(item.contentId)"
              size="sm"
              :disabled="busy"
              @click="resume(item.saveId)"
              >继续</AppButton
            >
            <AppButton v-else size="sm" :disabled="busy" @click="readerId = item.saveId"
              >只读查看</AppButton
            >
            <AppButton size="sm" :disabled="busy || !item.contentId" @click="backup(item.saveId)"
              >导出备份</AppButton
            >
            <TurnSaveRemoval
              :save-id="item.saveId"
              :disabled="busy || active?.saveId === item.saveId || !item.contentId"
              @removed="openLibrary"
            />
          </div>
        </div>
      </div>
    </AppModal>

    <TurnArchiveReader v-if="readerId" :save-id="readerId" @close="readerId = ''" />
    <AppModal
      :open="creating"
      :title="editingDefaults ? '预设助手 · 新档默认设置' : '新建原卡存档'"
      :size="editingDefaults ? 'lg' : 'sm'"
      :closable="!busy"
      @update:open="!$event && closeNew()"
    >
      <div v-if="creating && editingDefaults" class="library">
        <TurnPresetPanel ref="defaultAssistant" :disabled="busy" @saved="defaultsApplied" />
        <div class="tools">
          <AppButton :disabled="busy" @click="closeNew">返回建档</AppButton>
        </div>
      </div>
      <div v-else-if="creating" class="library">
        <p>{{ rules?.plan.version }}{{ newPreset ? ' · ' + newPreset : '' }}</p>
        <p class="subtle">
          开场在本机完成，生成方式随这个存档保存。两种模式都在一次回复中更新变量。
        </p>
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
          <AppButton
            v-if="rules?.presetFromPack"
            :disabled="busy"
            @click="editingDefaults = true"
            >{{ newPreset ? '默认预设' : '检查预设' }}</AppButton
          >
          <AppButton
            v-if="rules?.presetFromPack && !newPreset"
            :disabled="!canLeave"
            @click="settings('content-pack')"
            >管理内容包</AppButton
          >
          <AppButton v-else variant="primary" :disabled="busy || !rules" @click="confirmNew"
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
            :disabled="busy || !rules || !savedEditDirty || !savedEdit.trim()"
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
  </main>
</template>

<style scoped>
.turn-page {
  height: 100vh;
  height: 100dvh;
  display: flex;
  flex-direction: column;
  color: var(--theme-text-primary);
  background: var(--theme-content-bg);
  font-family: var(--theme-font-body);
  overflow: hidden;
}
.bar,
.tools,
.compose,
.save,
.side-status,
.floor-title,
.alert,
.notice {
  display: flex;
  gap: var(--theme-spacing-sm);
  align-items: center;
}
.bar {
  flex: none;
  padding: var(--theme-spacing-md) var(--theme-spacing-xl);
  border-bottom: 1px solid var(--theme-window-border);
  background: var(--theme-title-bar-bg);
}
h1,
h2 {
  margin: 0;
  font-size: 1.1rem;
  font-family: var(--theme-font-title);
}
h1 {
  color: var(--theme-primary);
  margin-inline: var(--theme-spacing-md) auto;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.subtle,
.clock,
small,
.local,
.side-status,
.notice {
  font-size: 0.83rem;
  color: var(--theme-text-secondary);
}
.clock {
  margin-right: var(--theme-spacing-xl);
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
.alert,
.notice,
.side-status {
  justify-content: center;
  padding: var(--theme-spacing-sm) var(--theme-spacing-lg);
  overflow-wrap: anywhere;
  background: var(--theme-surface-muted);
}
.alert {
  max-height: 20vh;
  overflow: auto;
}
.workspace {
  flex: 1;
  min-height: 0;
  display: grid;
  grid-template-columns: minmax(0, 1fr) clamp(320px, 27vw, 440px);
  grid-template-rows: minmax(0, 1fr);
}
.story,
aside {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
}
.scroll,
.side-scroll,
.footer {
  overflow: auto;
  overscroll-behavior: contain;
  scrollbar-gutter: stable;
}
.scroll,
.side-scroll {
  flex: 1;
}
.scroll {
  position: relative;
  min-height: 0;
}
.column {
  margin: 0 auto;
  max-width: 50rem;
  padding-inline: clamp(1rem, 4vw, 3rem);
}
article {
  padding-top: var(--theme-spacing-2xl);
  overflow-wrap: anywhere;
}
.floor-title {
  color: var(--theme-primary);
  font: 0.8rem var(--theme-font-title);
  margin-bottom: var(--theme-spacing-md);
}
.floor-title span {
  color: var(--theme-text-secondary);
}
.floor-title::after {
  content: '';
  flex: 1;
  height: 1px;
  background: var(--theme-card-border);
}
.meta {
  white-space: pre-line;
  overflow-wrap: anywhere;
  line-height: 1.65;
  margin-block: var(--theme-spacing-md);
}
.meta summary {
  cursor: pointer;
  width: fit-content;
}
.prose,
.player {
  white-space: pre-wrap;
  line-height: 1.95;
  overflow-wrap: anywhere;
}
.prose {
  font-family: var(--theme-font-title);
}
.player {
  color: var(--theme-primary);
  margin: 0 0 var(--theme-spacing-md);
  font-size: 0.94rem;
}
.preview {
  margin-block: var(--theme-spacing-xl);
}
.scroll .column {
  padding-bottom: var(--theme-spacing-2xl);
}
.footer {
  max-height: 50%;
  flex: none;
  border-top: 1px solid var(--theme-card-border);
  padding-block: var(--theme-spacing-sm) max(env(safe-area-inset-bottom), var(--theme-spacing-lg));
  background: var(--theme-window-bg);
}
.tools {
  flex-wrap: wrap;
}
.footer .tools {
  column-gap: var(--theme-spacing-xs);
}
.tools select {
  margin-right: auto;
  max-width: min(100%, 15rem);
  font-size: 0.81rem;
}
.compose {
  margin-top: var(--theme-spacing-sm);
  align-items: stretch;
}
textarea,
select {
  background: var(--theme-surface-muted);
  color: var(--theme-text-primary);
  border-radius: var(--theme-radius-md);
  border: 1px solid var(--theme-card-border);
  padding: var(--theme-spacing-sm);
  font: inherit;
}
textarea {
  flex: 1;
  resize: vertical;
  min-width: 0;
  max-height: 24vh;
  line-height: 1.6;
}
.search {
  display: grid;
  gap: var(--theme-spacing-sm);
  font-size: 0.875rem;
  margin-block: var(--theme-spacing-md);
}
.search input[type='search'] {
  width: 100%;
  padding: var(--theme-spacing-sm);
  color: var(--theme-text-primary);
  background: var(--theme-surface-muted);
  border: 1px solid var(--theme-card-border);
  border-radius: var(--theme-radius-sm);
}
.raw {
  width: 100%;
  height: 40vh;
  max-height: 50vh;
  font-family: monospace;
}
.library,
.recovery {
  display: grid;
  gap: var(--theme-spacing-md);
  overflow-wrap: anywhere;
}
.library p,
.recovery p {
  margin: 0;
  line-height: 1.6;
}
.recovery {
  font-size: 0.875rem;
  margin-bottom: var(--theme-spacing-md);
}
.recovery p {
  max-height: 12vh;
  overflow: auto;
}
.save {
  justify-content: space-between;
  flex-wrap: wrap;
  border-top: 1px solid var(--theme-card-border);
  padding-top: var(--theme-spacing-md);
}
.save p {
  font-size: 0.88rem;
  color: var(--theme-text-secondary);
}
aside {
  border-inline-start: 1px solid var(--theme-card-border);
  background: var(--theme-window-bg);
}
.side-scroll {
  padding: var(--theme-spacing-lg);
}
.tabs,
.mobile-nav {
  display: flex;
  background: var(--theme-tab-bar-bg);
  border-bottom: 1px solid var(--theme-card-border);
}
.mobile-nav {
  display: none;
}
.tabs button,
.mobile-nav button,
.branch {
  background: transparent;
  border: 0;
  color: var(--theme-text-secondary);
  font: inherit;
  padding: var(--theme-spacing-md);
  cursor: pointer;
}
.tabs button,
.mobile-nav button {
  flex: 1;
  font-size: 0.9rem;
}
button[aria-pressed='true'],
.branch[aria-current='step'],
.branch:enabled:hover {
  color: var(--theme-primary);
  background: var(--theme-primary-bg);
}
.branch {
  display: grid;
  text-align: start;
  width: 100%;
  gap: var(--theme-spacing-xs);
  border-bottom: 1px solid var(--theme-card-border);
  line-height: 1.6;
  overflow-wrap: anywhere;
}
.branch:disabled {
  cursor: default;
}
@media (max-width: 800px) {
  .workspace {
    display: flex;
    flex-direction: column;
  }
  .bar {
    padding: var(--theme-spacing-sm);
    gap: var(--theme-spacing-xs);
  }
  .clock,
  .tabs,
  .workspace:not(.details) aside,
  .workspace.details .story {
    display: none;
  }
  h1 {
    font-size: 0.96rem;
    margin-inline-start: var(--theme-spacing-xs);
  }
  .story,
  aside {
    flex: 1;
  }
  .mobile-nav {
    display: flex;
  }
  .mobile-nav button {
    padding: var(--theme-spacing-md) 0;
  }
  .tools {
    gap: var(--theme-spacing-xs);
  }
  .tools select {
    max-width: 10rem;
  }
  .column {
    padding-inline: var(--theme-spacing-md);
  }
  article {
    padding-top: var(--theme-spacing-xl);
  }
}
</style>
