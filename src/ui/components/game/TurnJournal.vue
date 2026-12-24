<script setup lang="ts">
import { computed, nextTick, ref, shallowRef, watch } from 'vue';
import type { JournalEntry } from '@engine/turn/floor-store';
import { useNsfwText } from '@ui/composables/useNsfwText';
import { confirmDialog } from '@ui/lib/confirm-dialog';
import AppButton from '../shared/AppButton.vue';
import AppCard from '../shared/AppCard.vue';
import AppTabs from '../shared/AppTabs.vue';

const props = defineProps<{
  entries: JournalEntry[];
  floorIds?: string[];
  busy: boolean;
  currentModel?: string;
  answer: string;
  canCancel: boolean;
  summaryEnabled: boolean;
  status?: string;
}>();
const question = defineModel<string>('question', { required: true });
const emit = defineEmits<{
  discuss: [];
  cancel: [];
  summarize: [kind: 'normal' | 'large'];
  toggle: [entry: JournalEntry];
  remove: [entry: JournalEntry];
  retry: [entry: JournalEntry];
  locate: [floorId: string];
  visibility: [entries: JournalEntry[], hidden: boolean];
  edit: [entry: JournalEntry, text: string];
}>();
const filter = useNsfwText();
const tab = ref<'discussion' | 'summary'>('discussion');
const labels = { discussion: '场外讨论', normal: '普通总结', large: '大总结' };
const byTime = computed(() =>
  [...props.entries].reverse().sort((a, b) => b.createdAt - a.createdAt),
);
const discussions = computed(() => byTime.value.filter((e) => e.kind === 'discussion'));
const summaries = computed(() => byTime.value.filter((e) => e.kind !== 'discussion'));
const tabs = computed(() => [
  { key: 'discussion' as const, label: '讨论', badge: discussions.value.length },
  { key: 'summary' as const, label: '总结', badge: summaries.value.length },
]);
const records = computed(() => (tab.value === 'discussion' ? discussions.value : summaries.value));
const search = ref('');
const floorNumber = ref<number | ''>('');
const visibility = ref<'all' | 'visible' | 'hidden'>('all');
const page = ref(1);
const pageSize = 5;
const filters = ref<HTMLDivElement>();
async function goToPage(value: number) {
  page.value = value;
  await nextTick();
  filters.value?.scrollIntoView?.({ block: 'start' });
}
const floorIndex = computed(() => new Map(props.floorIds?.map((id, i) => [id, i])));
const targetFloor = computed(() =>
  floorNumber.value === '' ? undefined : props.floorIds?.[floorNumber.value],
);
const matches = computed(() => {
  const needle = search.value.trim().toLowerCase();
  return records.value.filter((entry) => {
    if (visibility.value !== 'all' && !!entry.hidden !== (visibility.value === 'hidden'))
      return false;
    const floor = targetFloor.value;
    if (
      floorNumber.value !== '' &&
      (!floor || (entry.floorId !== floor && !entry.covers?.includes(floor)))
    )
      return false;
    if (!needle || labels[entry.kind].includes(needle)) return true;
    if (entry.hidden) return false;
    return [entry.kind === 'discussion' ? entry.input : '', entry.text, entry.error].some((text) =>
      filter(text).toLowerCase().includes(needle),
    );
  });
});
const pages = computed(() => Math.max(1, Math.ceil(matches.value.length / pageSize)));
const shown = computed(() =>
  matches.value.slice((page.value - 1) * pageSize, page.value * pageSize),
);
watch(tab, () => {
  search.value = '';
  floorNumber.value = '';
  visibility.value = 'all';
});
watch([tab, search, floorNumber, visibility], () => (page.value = 1));
watch(pages, (last) => (page.value = Math.min(page.value, last)));
function floorLabel(entry: JournalEntry) {
  const index = floorIndex.value.get(targetFloor.value ?? entry.floorId);
  return index === undefined ? '' : index === 0 ? '序章' : '第 ' + index + ' 楼';
}
function affected(hidden: boolean) {
  return shown.value.filter(
    (entry) => (entry.status ?? 'done') === 'done' && !!entry.hidden !== hidden,
  );
}
async function changePageVisibility(hidden: boolean) {
  const entries = affected(hidden);
  if (!entries.length || props.busy) return;
  const action = hidden ? '隐藏' : '恢复显示';
  const approved = await confirmDialog({
    title: action + '本页 ' + entries.length + ' 条记录？',
    message:
      tab.value === 'summary'
        ? '只有显示中的总结可参与后续回发。此操作不影响其他页。'
        : '仅改变当前页已完成记录的显示状态。',
    confirmLabel: action,
  });
  const current = affected(hidden);
  if (
    approved &&
    !props.busy &&
    entries.length === current.length &&
    entries.every((entry, i) => entry === current[i])
  )
    emit('visibility', entries, hidden);
}
const linked = computed(() => new Set(summaries.value.flatMap((entry) => entry.sourceIds ?? [])));
const editing = shallowRef<JournalEntry>();
const editingSummary = computed(() => tab.value === 'summary' && !!editing.value);
const editor = ref<HTMLTextAreaElement>();
const draft = ref('');
function endEdit() {
  editing.value = undefined;
  draft.value = '';
}
async function startEdit(entry: JournalEntry) {
  editing.value = entry;
  draft.value = entry.text;
  await nextTick();
  editor.value?.focus();
}
// 保存成功、隐藏或外部更新后收起旧草稿。切换内容等级也不能留下未过滤的正文。
watch(
  () => {
    const original = editing.value;
    if (!original) return false;
    const current = summaries.value.find(
      (e) => e.id === original.id && e.saveId === original.saveId,
    );
    return (
      !current ||
      current.hidden ||
      current.text !== original.text ||
      filter(current.text) !== current.text
    );
  },
  (invalid) => {
    if (invalid) endEdit();
  },
);
const canSend = computed(() => !props.busy && !!props.currentModel?.trim());
// 已存档的回答只在记录中显示。隐藏最新一条时也不能从临时回答中再看到它。
const pendingAnswer = computed(() => {
  const answer = filter(props.answer).trim();
  return answer && answer !== filter(discussions.value[0]?.text).trim() ? answer : '';
});
const displayTime = (createdAt: number) =>
  new Date(createdAt).toLocaleString('zh-CN', { hour12: false });
async function remove(entry: JournalEntry) {
  const confirmed = await confirmDialog({
    title: '删除' + labels[entry.kind] + '？',
    message: '将永久删除这条记录。已写入的剧情和变量会保留。',
    details: [displayTime(entry.createdAt)],
    danger: true,
    confirmLabel: '删除',
  });
  if (confirmed && !props.busy && props.entries.includes(entry)) emit('remove', entry);
}
</script>

<template>
  <div class="journal">
    <AppTabs :tabs="tabs" :active="tab" @select="tab = $event" />
    <template v-if="tab === 'discussion'">
      <p>围绕当前分支提问。回答单独保存在讨论记录里，不推进剧情或修改变量。</p>
      <textarea
        v-model="question"
        :disabled="busy"
        aria-label="讨论问题"
        placeholder="例如，当前任务还有哪些线索？"
        rows="3"
      />
    </template>
    <template v-else>
      <p v-if="summaryEnabled">
        普通总结整理当前分支的剧情，大总结合并多条普通总结。隐藏的总结不参与后续回发。
      </p>
      <p v-else>当前预设未开启总结，已有记录仍可查看。</p>
    </template>
    <div class="actions">
      <AppButton v-if="busy && canCancel" variant="danger" @click="emit('cancel')"
        >取消生成</AppButton
      >
      <AppButton
        v-else-if="tab === 'discussion'"
        variant="primary"
        :disabled="!canSend || !question.trim()"
        @click="emit('discuss')"
        >发送问题</AppButton
      >
      <template v-else>
        <AppButton
          variant="primary"
          :disabled="!canSend || !summaryEnabled"
          @click="emit('summarize', 'normal')"
          >普通总结</AppButton
        >
        <AppButton :disabled="!canSend || !summaryEnabled" @click="emit('summarize', 'large')"
          >大总结</AppButton
        >
      </template>
      <span role="status">{{ filter(status) || currentModel || '请先设置对话连接' }}</span>
    </div>
    <p class="hint">提问、生成总结和重试会调用当前模型，可能产生额外费用。</p>
    <AppCard v-if="tab === 'discussion' && pendingAnswer" class="record" padding="sm">
      <strong>当前回答</strong>
      <div class="text">{{ pendingAnswer }}</div>
    </AppCard>
    <p v-if="!records.length && (tab !== 'discussion' || !pendingAnswer)" class="empty">
      当前分支还没有{{ tab === 'discussion' ? '讨论' : '总结' }}记录
    </p>
    <template v-if="records.length">
      <div ref="filters" class="filters">
        <input
          v-model="search"
          type="search"
          aria-label="搜索记录"
          placeholder="搜索可见内容或类别"
        />
        <input
          v-if="floorIds?.length"
          v-model="floorNumber"
          type="number"
          min="0"
          :max="floorIds.length - 1"
          aria-label="按楼筛选"
          placeholder="楼号"
          title="序章为 0，包含覆盖该楼的总结"
        />
        <select v-model="visibility" aria-label="显示范围">
          <option value="all">全部记录</option>
          <option value="visible">仅显示中</option>
          <option value="hidden">仅已隐藏</option>
        </select>
      </div>
      <div class="actions">
        <span aria-live="polite">共 {{ matches.length }} 条</span>
        <AppButton
          size="sm"
          variant="ghost"
          :disabled="busy || editingSummary || !affected(true).length"
          @click="changePageVisibility(true)"
          >本页隐藏</AppButton
        >
        <AppButton
          size="sm"
          variant="ghost"
          :disabled="busy || editingSummary || !affected(false).length"
          @click="changePageVisibility(false)"
          >本页恢复</AppButton
        >
      </div>
      <p v-if="!matches.length" class="empty">没有匹配的记录</p>
    </template>
    <AppCard v-if="tab === 'summary' && editing" class="record" padding="sm">
      <strong>编辑{{ labels[editing.kind] }} · {{ displayTime(editing.createdAt) }}</strong>
      <textarea
        ref="editor"
        v-model="draft"
        aria-label="编辑总结正文"
        :disabled="busy"
        rows="6"
        maxlength="1048576"
      />
      <p v-if="linked.has(editing.id)" class="problem">
        已被大总结引用，请先删除关联的大总结再编辑。
      </p>
      <p v-else>保存会替换原总结，后续回发将使用修改后的内容。</p>
      <div class="actions">
        <AppButton size="sm" variant="ghost" :disabled="busy" @click="endEdit">取消编辑</AppButton>
        <AppButton
          size="sm"
          variant="primary"
          :disabled="
            busy || !draft.trim() || draft.trim() === editing.text || linked.has(editing.id)
          "
          @click="emit('edit', editing, draft.trim())"
          >保存总结</AppButton
        >
      </div>
    </AppCard>
    <AppCard v-for="entry in shown" :key="entry.id" class="record" padding="sm">
      <header>
        <strong>{{ labels[entry.kind] }}</strong>
        <AppButton
          v-if="floorLabel(entry)"
          size="sm"
          variant="ghost"
          :aria-label="'定位到' + floorLabel(entry)"
          @click="emit('locate', targetFloor ?? entry.floorId)"
          >{{ floorLabel(entry) }}</AppButton
        >
        <time>{{ displayTime(entry.createdAt) }}</time>
        <span v-if="entry.hidden">已隐藏</span>
        <span v-else-if="entry.status === 'pending'">待完成</span>
        <span v-else-if="entry.status === 'failed'" class="problem">失败</span>
        <span v-else-if="entry.covers?.length">涵盖 {{ entry.covers.length }} 楼</span>
      </header>
      <template v-if="!entry.hidden">
        <p v-if="entry.input && entry.kind === 'discussion'" class="text">
          <strong>提问</strong> {{ filter(entry.input) }}
        </p>
        <div v-if="entry.text" class="text">
          <strong v-if="entry.kind === 'discussion'">回答 </strong>{{ filter(entry.text) }}
        </div>
        <p v-if="entry.error" class="problem">{{ filter(entry.error) }}</p>
        <template v-if="entry.kind !== 'discussion' && (entry.status ?? 'done') === 'done'">
          <p v-if="linked.has(entry.id)">已被大总结引用，请先删除关联的大总结再编辑。</p>
          <p v-else-if="filter(entry.text) !== entry.text">
            此总结包含分级标记，为保留原文暂不可编辑。
          </p>
        </template>
      </template>
      <div class="actions">
        <AppButton
          v-if="entry.kind !== 'discussion' && !entry.hidden && (entry.status ?? 'done') === 'done'"
          size="sm"
          variant="ghost"
          :disabled="busy || !!editing || linked.has(entry.id) || filter(entry.text) !== entry.text"
          @click="startEdit(entry)"
          >编辑总结</AppButton
        >
        <AppButton
          v-if="entry.status === 'failed' || entry.status === 'pending'"
          size="sm"
          :disabled="!canSend || (entry.kind !== 'discussion' && !summaryEnabled)"
          @click="emit('retry', entry)"
          >重试</AppButton
        >
        <AppButton
          size="sm"
          variant="ghost"
          :disabled="busy || editing?.id === entry.id"
          @click="emit('toggle', entry)"
        >
          {{ entry.hidden ? '恢复显示' : '隐藏' }}
        </AppButton>
        <AppButton
          size="sm"
          variant="ghost"
          :disabled="busy || editing?.id === entry.id"
          @click="remove(entry)"
          >删除</AppButton
        >
      </div>
    </AppCard>
    <nav v-if="pages > 1" class="actions" aria-label="记录翻页">
      <AppButton size="sm" :disabled="page <= 1" @click="goToPage(page - 1)">上一页</AppButton>
      <span aria-live="polite">第 {{ page }} / {{ pages }} 页</span>
      <AppButton size="sm" :disabled="page >= pages" @click="goToPage(page + 1)">下一页</AppButton>
    </nav>
  </div>
</template>

<style scoped>
.journal,
.record {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--theme-spacing-sm);
  overflow-wrap: anywhere;
}
.journal {
  color: var(--theme-text-primary);
  line-height: 1.6;
}
header,
.filters,
.actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--theme-spacing-sm);
}
header strong {
  font-family: var(--theme-font-title);
  color: var(--theme-primary);
}
header time {
  margin-inline-end: auto;
}
.journal :deep(.app-btn) {
  min-height: 36px;
}
nav {
  justify-content: center;
}
.record .actions {
  justify-content: end;
}
p {
  margin: 0;
  font-size: 0.875rem;
  color: var(--theme-text-secondary);
}
.hint,
.actions span,
header time,
header span {
  color: var(--theme-text-muted);
  font-size: 0.8125rem;
}
.text {
  white-space: pre-wrap;
}
input[type='search'] {
  flex: 1 1 11rem;
}
input[type='number'] {
  width: 5rem;
}
input,
select,
textarea {
  box-sizing: border-box;
  min-width: 0;
  min-height: 36px;
  padding: var(--theme-spacing-sm);
  background: var(--theme-content-bg);
  color: var(--theme-text-primary);
  border: 1px solid var(--theme-card-border);
  border-radius: var(--theme-radius-md);
  font: inherit;
}
textarea {
  min-height: 6rem;
  width: 100%;
  resize: vertical;
}
input:focus-visible,
select:focus-visible,
textarea:focus-visible {
  outline: 2px solid var(--theme-primary);
}
.empty {
  text-align: center;
  font-style: italic;
  padding-block: var(--theme-spacing-lg);
}
.problem {
  color: var(--theme-error);
}
</style>
