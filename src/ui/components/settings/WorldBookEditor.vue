<template>
  <div class="worldbook-editor">
    <div class="editor-header">
      <button
        class="back-btn"
        type="button"
        aria-label="返回世界书列表"
        @click.stop="$emit('back')"
      >
        <i class="fa-solid fa-arrow-left" aria-hidden="true"></i>
        <span>返回列表</span>
      </button>
      <h3>{{ book.name }} · 条目管理</h3>
      <button v-if="!readonly" class="add-btn" @click="addEntry">
        <i class="fa-solid fa-plus" aria-hidden="true"></i>
        <span>新建条目</span>
      </button>
      <button
        v-if="!readonly && !creationCatalog"
        class="batch-btn"
        :disabled="sortedEntries.length === 0"
        title="将本书所有条目设为启用"
        @click="enableAllEntries"
      >
        <i class="fa-solid fa-check-double" aria-hidden="true"></i>
        <span>全部启用</span>
      </button>
      <button
        v-if="!readonly && !creationCatalog"
        class="batch-btn"
        :disabled="sortedEntries.length === 0"
        title="将本书所有条目设为禁用"
        @click="disableAllEntries"
      >
        <i class="fa-solid fa-ban" aria-hidden="true"></i>
        <span>全部禁用</span>
      </button>
      <span v-if="readonly" class="builtin-notice"
        ><i class="fa-solid fa-lock" aria-hidden="true"></i>
        {{
          book.partition === 'creative_workshop' || book.id.startsWith('workshop:')
            ? '创意工坊世界书 · 只读'
            : '内置世界书 · 只读'
        }}</span
      >
    </div>

    <!-- 读取范围（内容计划 §3.2）：自建书在这里声明哪些 Agent 能读；内容包的书由内容声明 -->
    <fieldset v-if="cardSettings" class="audience-panel">
      <legend>正文生成</legend>
      <template v-if="audienceEditable">
        <label class="audience-option">
          <input
            type="checkbox"
            aria-label="本书参与正文"
            :checked="storyCount > 0 && storyCount === entries.length"
            :indeterminate="storyCount > 0 && storyCount < entries.length"
            :disabled="!entries.length"
            @change="toggleStoryBook"
          />
          <span>参与正文（{{ storyCount }} / {{ entries.length }} 条）</span>
        </label>
        <p class="audience-hint">
          可整书勾选，也可单独选择条目。已启用且满足触发条件的条目按纯文本读取，不执行 EJS
          模板或宏。
        </p>
      </template>
      <p v-else-if="creationCatalog" class="audience-hint">
        {{ book.partition === 'system_core' ? '命定核心' : '角色' }}由各存档在创建角色时选择。
        只有选中的条目会参与正文。修改过的正文按纯文本读取，不执行模板或宏。
      </p>
      <p v-else class="audience-hint">
        {{
          book.partition === 'creative_workshop'
            ? '工坊资料按存档启用，按纯文本读取，不执行 EJS 模板或宏。'
            : '读取范围由内容包声明。改写后的条目按纯文本读取，不执行 EJS 模板或宏。'
        }}
      </p>
    </fieldset>
    <fieldset v-else class="audience-panel">
      <legend>读取范围</legend>
      <template v-if="audienceEditable">
        <p class="audience-hint">
          勾选能读取本书的 Agent（写入每个条目的读取范围）。没有勾选任何 Agent 时，本书不会注入。
          普通直出与缓存优化共用「直出主生成」读取范围。
        </p>
        <div class="audience-grid">
          <label v-for="agent in AUDIENCE_AGENTS" :key="agent.id" class="audience-option">
            <input
              type="checkbox"
              :checked="bookAudiences.includes(agent.id)"
              :aria-label="`允许${agent.name}读取本书`"
              @change="toggleAudience(agent.id)"
            />
            <span>{{ agent.name }}</span>
          </label>
        </div>
      </template>
      <p v-else class="audience-hint">
        {{
          bookAudiences.length > 0
            ? `由内容声明：${bookAudiences.map(agentDisplayName).join('、')}`
            : scopeDeclared
              ? '由内容声明：不注入任何 Agent'
              : '未声明读取范围（不会注入任何 Agent）'
        }}
      </p>
    </fieldset>

    <!-- 空状态（全站唯一一套 `.empty-tab`，见 styles/utilities.css） -->
    <div v-if="sortedEntries.length === 0" class="empty-tab">
      <i class="fa-solid fa-book-open empty-tab-icon" aria-hidden="true"></i>
      这本世界书还没有条目
      <span class="empty-tab-hint">条目是注入给 AI 的知识块，按关键词或常驻方式生效</span>
      <button v-if="!readonly" class="empty-tab-action" @click="addEntry">新建条目</button>
    </div>

    <!-- 条目表格 -->
    <div v-else class="entry-table">
      <div class="entry-row entry-header">
        <span class="col-num">#</span>
        <span class="col-name">名称</span>
        <span class="col-toggle">{{ creationCatalog ? '选择' : '启用' }}</span>
        <span class="col-order">排序</span>
        <span class="col-actions">操作</span>
      </div>

      <div
        v-for="(entry, idx) in sortedEntries"
        :key="entry.uid"
        class="entry-row"
        :class="{ 'entry-disabled': !creationCatalog && !entry.enabled }"
        :tabindex="0"
        @keydown.enter="editEntry(idx)"
      >
        <span class="col-num">{{ idx + 1 }}</span>
        <span
          class="col-name"
          :title="entry.name"
          role="button"
          tabindex="0"
          @click="editEntry(idx)"
          @keydown.enter.stop="editEntry(idx)"
        >
          {{ entry.name || '(未命名)' }}
          <span
            v-if="nsfwBadge(entry)"
            class="nsfw-badge"
            :title="
              nsfwBadge(entry) === 'entry'
                ? '整条标记为露骨内容：露骨内容开关关闭时不进入游戏'
                : '含露骨段落标记：露骨内容开关关闭时这些段落不进入游戏'
            "
            >{{ nsfwBadge(entry) === 'entry' ? 'NSFW' : 'NSFW 段落' }}</span
          >
        </span>
        <span v-if="creationCatalog" class="col-toggle">按存档</span>
        <label
          v-else
          class="col-toggle toggle-label-inline"
          :title="entry.enabled ? '已启用' : '已禁用'"
        >
          <input
            v-model="entry.enabled"
            type="checkbox"
            :disabled="readonly"
            :aria-label="`启用 ${entry.name}`"
            @change="onToggleChange"
          />
          <span class="toggle-slider-sm"></span>
        </label>
        <span class="col-order">
          <button
            class="order-btn"
            :disabled="readonly || idx === 0"
            aria-label="上移"
            @click="moveUp(idx)"
          >
            <i class="fa-solid fa-chevron-up" aria-hidden="true"></i>
          </button>
          <!-- S-23：不用 v-model —— 输入过程中不改 entry.order（行不随按键重排），
               change（失焦 / 回车）时才提交并落库 -->
          <input
            :value="entry.order"
            type="number"
            :disabled="readonly"
            class="order-input"
            :aria-label="`${entry.name} 排序`"
            @keydown.enter.stop
            @change="commitOrder(entry, $event)"
          />
          <button
            class="order-btn"
            :disabled="readonly || idx === sortedEntries.length - 1"
            aria-label="下移"
            @click="moveDown(idx)"
          >
            <i class="fa-solid fa-chevron-down" aria-hidden="true"></i>
          </button>
        </span>
        <span class="col-actions">
          <button class="icon-btn" :aria-label="`编辑 ${entry.name}`" @click="editEntry(idx)">
            <i class="fa-solid fa-pen-to-square" aria-hidden="true"></i>
          </button>
          <button
            v-if="!readonly"
            class="icon-btn danger"
            :aria-label="`删除 ${entry.name}`"
            @click="deleteEntry(idx)"
          >
            <i class="fa-solid fa-trash" aria-hidden="true"></i>
          </button>
        </span>
      </div>
    </div>

    <!-- 条目编辑弹窗 -->
    <div
      v-if="editingIndex !== null"
      class="modal-overlay"
      @click.self="requestCloseEdit"
      @keydown.escape="requestCloseEdit"
    >
      <div class="edit-modal" role="dialog" aria-modal="true" aria-label="编辑条目">
        <h4>{{ readonly ? '查看条目' : '编辑条目' }}</h4>

        <label class="form-label" for="edit-name">名称</label>
        <input
          id="edit-name"
          ref="editNameInput"
          v-model="editForm.name"
          class="form-input"
          placeholder="条目名称"
          :disabled="readonly"
          :readonly="readonly"
        />

        <label class="form-label" for="edit-keys">关键词（逗号分隔）</label>
        <input
          id="edit-keys"
          v-model="editForm.keys"
          class="form-input"
          placeholder="阿斯塔利亚, 虚海"
          :disabled="readonly"
          :readonly="readonly"
        />

        <label class="form-label" for="edit-keysecondary">辅助关键词</label>
        <input
          id="edit-keysecondary"
          v-model="editForm.keysecondary"
          class="form-input"
          placeholder="世界设定"
          :disabled="readonly"
          :readonly="readonly"
        />

        <div class="edit-row">
          <label class="form-label"
            >逻辑
            <select
              v-model.number="editForm.selectiveLogic"
              class="form-input"
              aria-label="关键词匹配逻辑"
              :disabled="readonly"
            >
              <option :value="0">AND_ANY — 命中任一辅助关键词</option>
              <option :value="1">NOT_ALL — 未命中所有辅助关键词</option>
              <option :value="2">NOT_ANY — 未命中任何辅助关键词</option>
              <option :value="3">AND_ALL — 命中所有辅助关键词</option>
            </select>
          </label>

          <label class="form-label" for="edit-order"
            >排序
            <input
              id="edit-order"
              v-model.number="editForm.order"
              type="number"
              class="form-input order-input-sm"
              :disabled="readonly"
              :readonly="readonly"
            />
          </label>
        </div>

        <fieldset v-if="cardSettings && audienceEditable" class="audience-panel">
          <legend>正文生成</legend>
          <label class="audience-option">
            <input
              type="checkbox"
              aria-label="本条参与正文"
              :checked="inStory(editForm.audiences)"
              @change="
                editForm.audiences = storyAudience(editForm.audiences, !inStory(editForm.audiences))
              "
            />
            <span>参与正文</span>
          </label>
        </fieldset>
        <fieldset v-else-if="!cardSettings" class="audience-panel">
          <legend>本条目的读取范围</legend>
          <p class="audience-hint">
            勾选能读取本条目的 Agent。没有勾选任何 Agent 时，本条目不会注入。
            普通直出与缓存优化共用「直出主生成」读取范围。
          </p>
          <div class="audience-grid">
            <label v-for="agent in AUDIENCE_AGENTS" :key="agent.id" class="audience-option">
              <input
                type="checkbox"
                :checked="editForm.audiences.includes(agent.id)"
                :disabled="readonly"
                :aria-label="`允许${agent.name}读取本条`"
                @change="toggleEditAudience(agent.id)"
              />
              <span>{{ agent.name }}</span>
            </label>
          </div>
        </fieldset>

        <label class="form-label" for="edit-content">内容 (Markdown)</label>
        <textarea
          id="edit-content"
          v-model="editForm.content"
          class="form-textarea"
          rows="12"
          :disabled="readonly"
          :readonly="readonly"
        ></textarea>

        <div class="modal-actions">
          <button class="btn-secondary" @click="requestCloseEdit">
            {{ readonly ? '关闭' : '取消' }}
          </button>
          <button v-if="!readonly" class="btn-primary" @click="saveEdit">保存</button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, watch, nextTick } from 'vue';
import type { WorldBook, WorldBookEntry } from '@engine/types/types';
import { createUserWorldBookUid } from '@engine/content/worldbook-uid';
import { loreEntryAudiences } from '@engine/content/lore-routing';
import { hasNsfwMarkup, isNsfwEntry } from '@engine/content/nsfw-filter';
import { AGENT_LIST, agentDisplayName } from './agent/agent-list';
import { confirmDialog } from '../../lib/confirm-dialog';
import { useCardSettings } from './card-settings';

const cardSettings = useCardSettings();

/** 可勾选的读取方（战斗与出图侧链不读玩家自建书，不列） */
const AUDIENCE_AGENTS = AGENT_LIST.filter(
  (a) =>
    a.id !== 'combat' &&
    a.id !== 'combat_enemy' &&
    a.id !== 'memory_recall' &&
    a.id !== 'direct_cached',
);

const editNameInput = ref<HTMLInputElement | null>(null);

const props = defineProps<{
  book: WorldBook;
  readonly?: boolean;
}>();

const emit = defineEmits<{
  back: [];
  update: [book: WorldBook];
}>();

// ===== State =====

const entries = ref<WorldBookEntry[]>(JSON.parse(JSON.stringify(props.book.entries)));

const editingIndex = ref<number | null>(null);
const editForm = ref({
  name: '',
  keys: '',
  keysecondary: '',
  selectiveLogic: 0 as number,
  order: 100,
  content: '',
  audiences: [] as string[],
});

// ===== Computed =====

const sortedEntries = computed(() => {
  return [...entries.value].sort((a, b) => a.order - b.order);
});

/** 使用当前编辑副本计算并集，连续勾选不依赖父组件保存后的 props 回流。 */
const bookAudiences = computed(() => {
  const set = new Set<string>();
  for (const entry of entries.value) {
    for (const id of loreEntryAudiences(props.book, entry)) set.add(id);
  }
  return [...set];
});
const scopeDeclared = computed(() =>
  entries.value.some((entry) => entry.extra?.lore?.audiences !== undefined),
);
/** 只有玩家自建书可在这里改：内置书与工坊书的范围来自内容声明 */
const audienceEditable = computed(
  () =>
    !props.readonly && props.book.builtIn !== true && props.book.partition !== 'creative_workshop',
);
const creationCatalog = computed(
  () =>
    cardSettings.value &&
    props.book.builtIn === true &&
    (props.book.partition === 'system_core' || props.book.partition === 'character'),
);

// 正文同时读取原来的正文、直出两种声明。整书切换逐条处理，避免把其他条目的元数据合并进来。
const storyRoutes = new Set(['story', 'direct_main', 'direct_cached']);
const inStory = (list: readonly string[]) => list.some((id) => storyRoutes.has(id));
const storyCount = computed(
  () => entries.value.filter((e) => inStory(loreEntryAudiences(props.book, e))).length,
);
function defaultCardAudiences(): string[] {
  return props.book.partition === 'character'
    ? ['story', 'direct_main', 'entity_gen']
    : ['story', 'direct_main'];
}
function storyAudience(list: readonly string[], enabled: boolean) {
  if (!enabled) return list.filter((id) => !storyRoutes.has(id));
  if (inStory(list)) return [...list];
  const next = [...list];
  for (const id of defaultCardAudiences()) {
    if (!next.includes(id)) next.push(id);
  }
  return next;
}
function toggleStoryBook() {
  const enabled = storyCount.value < entries.value.length;
  entries.value = entries.value.map((entry) => {
    const list = entry.extra?.lore?.audiences ?? [];
    if (inStory(list) === enabled) return entry;
    return {
      ...entry,
      extra: {
        ...entry.extra,
        lore: { ...entry.extra?.lore, audiences: storyAudience(list, enabled) },
      },
    };
  });
  saveBook();
}

function toggleAudience(agentId: string) {
  if (props.readonly) return;
  const next = bookAudiences.value.includes(agentId)
    ? bookAudiences.value.filter((id) => id !== agentId)
    : [...bookAudiences.value, agentId];
  // 面板是「本书」口径：统一写进每个条目的条目级读取范围（不再有书级 audiences 字段）。
  entries.value = entries.value.map((entry) => ({
    ...entry,
    extra: { ...(entry.extra ?? {}), lore: { ...(entry.extra?.lore ?? {}), audiences: [...next] } },
  }));
  saveBook();
}

// ===== Methods =====

function toggleEditAudience(agentId: string) {
  const list = editForm.value.audiences;
  editForm.value.audiences = list.includes(agentId)
    ? list.filter((id) => id !== agentId)
    : [...list, agentId];
}

/** 排序号提交（S-23）：与上下移按钮同一条 saveBook 路径；非法输入回显原值 */
function commitOrder(entry: WorldBookEntry, event: Event) {
  if (props.readonly) return;
  const input = event.target as HTMLInputElement;
  const next = Number(input.value);
  if (input.value.trim() === '' || !Number.isFinite(next)) {
    input.value = String(entry.order);
    return;
  }
  if (next === entry.order) return;
  entry.order = next;
  saveBook();
}

function onToggleChange() {
  if (props.readonly) return;
  // 条目启用/禁用的切换直接走 saveBook → Pinia → localStorage 持久化链路
  saveBook();
}

// ===== 批量启停（整书级） =====

function enableAllEntries() {
  if (props.readonly) return;
  entries.value.forEach((e) => {
    e.enabled = true;
  });
  saveBook();
}

function disableAllEntries() {
  if (props.readonly) return;
  entries.value.forEach((e) => {
    e.enabled = false;
  });
  saveBook();
}

function addEntry() {
  if (props.readonly) return;
  const newEntry: WorldBookEntry = {
    uid: createUserWorldBookUid(props.book.partition, '新条目'),
    name: '新条目',
    content: '',
    enabled: true,
    key: [],
    keysecondary: [],
    selectiveLogic: 0,
    order: entries.value.length > 0 ? Math.max(...entries.value.map((e) => e.order)) + 10 : 100,
    position: 0,
    extra: {
      lore: {
        audiences: cardSettings.value
          ? entries.value.length && !storyCount.value
            ? []
            : defaultCardAudiences()
          : bookAudiences.value.length > 0
            ? [...bookAudiences.value]
            : ['story', 'direct_main'],
      },
    },
  };
  entries.value.push(newEntry);
  saveBook();
}

async function editEntry(idx: number) {
  const entry = sortedEntries.value[idx];
  editingIndex.value = idx;
  editForm.value = {
    name: entry.name,
    keys: entry.key.join(', '),
    keysecondary: entry.keysecondary.join(', '),
    selectiveLogic: entry.selectiveLogic,
    order: entry.order,
    content: entry.content,
    // 未声明时以本书当前范围起手，保存后即为该条目的显式声明
    audiences: cardSettings.value
      ? [...(entry.extra?.lore?.audiences ?? [])]
      : entry.extra?.lore?.audiences !== undefined
        ? [...loreEntryAudiences(props.book, entry)]
        : [...bookAudiences.value],
  };
  editBaseline = JSON.stringify(editForm.value);
  await nextTick();
  editNameInput.value?.focus();
}

function saveEdit() {
  if (props.readonly) return;
  if (editingIndex.value !== null) {
    const entry = sortedEntries.value[editingIndex.value];
    entry.name = editForm.value.name;
    entry.key = editForm.value.keys
      .split(',')
      .map((k) => k.trim())
      .filter(Boolean);
    entry.keysecondary = editForm.value.keysecondary
      .split(',')
      .map((k) => k.trim())
      .filter(Boolean);
    entry.selectiveLogic = editForm.value.selectiveLogic as 0 | 1 | 2 | 3;
    entry.order = editForm.value.order;
    entry.content = editForm.value.content;
    if (
      !cardSettings.value ||
      (audienceEditable.value &&
        inStory(editForm.value.audiences) !== inStory(entry.extra?.lore?.audiences ?? []))
    )
      entry.extra = {
        ...(entry.extra ?? {}),
        lore: { ...(entry.extra?.lore ?? {}), audiences: [...editForm.value.audiences] },
      };
    saveBook();
  }
  editingIndex.value = null;
}

function cancelEdit() {
  editingIndex.value = null;
}

/** 打开弹窗时的表单快照，用于脏检查（S-24） */
let editBaseline = '';
let closePromptOpen = false;

/** 遮罩 / Esc / 取消：表单有改动时先确认，未改动直接关 */
async function requestCloseEdit() {
  if (editingIndex.value === null || closePromptOpen) return;
  const dirty = !props.readonly && JSON.stringify(editForm.value) !== editBaseline;
  if (!dirty) {
    cancelEdit();
    return;
  }
  closePromptOpen = true;
  try {
    const discard = await confirmDialog({
      title: '放弃未保存的修改？',
      message: `条目「${editForm.value.name || '(未命名)'}」的修改还没有保存，关闭后将丢失。`,
      confirmLabel: '放弃修改',
      cancelLabel: '继续编辑',
      danger: true,
    });
    if (discard) cancelEdit();
  } finally {
    closePromptOpen = false;
  }
}

async function deleteEntry(idx: number) {
  if (props.readonly) return;
  const target = sortedEntries.value[idx];
  if (!target) return;
  const ok = await confirmDialog({
    title: '删除条目',
    message: `删除条目「${target.name || '(未命名)'}」？此操作不可撤销。`,
    confirmLabel: '删除',
    danger: true,
  });
  if (!ok) return;
  const entry = target;
  const realIdx = entries.value.findIndex((e) => e.uid === entry.uid);
  if (realIdx >= 0) {
    entries.value.splice(realIdx, 1);
    saveBook();
  }
}

function moveUp(idx: number) {
  if (props.readonly || idx === 0) return;
  const a = sortedEntries.value[idx - 1];
  const b = sortedEntries.value[idx];
  const tmp = a.order;
  a.order = b.order;
  b.order = tmp;
  saveBook();
}

function moveDown(idx: number) {
  if (props.readonly || idx >= sortedEntries.value.length - 1) return;
  const a = sortedEntries.value[idx];
  const b = sortedEntries.value[idx + 1];
  const tmp = a.order;
  a.order = b.order;
  b.order = tmp;
  saveBook();
}

function saveBook() {
  if (props.readonly) return;
  emit('update', {
    ...props.book,
    entries: entries.value,
  });
}

// 只在切换书（book.id 变化）时重置本地副本；同书编辑的 emit 回流不触发重置，
// 否则 deep watch 会把本地修改（如启用开关）冲掉，导致"禁用后点不开"。
watch(
  () => props.book?.id,
  () => {
    entries.value = JSON.parse(JSON.stringify(props.book.entries));
  },
);

/**
 * 露骨内容徽章（本编辑器是「直接查看条目」的入口，正文永远显示原文、不按开关过滤，
 * 只用徽章告诉作者哪些条目受开关影响）。
 */
function nsfwBadge(entry: WorldBookEntry): 'entry' | 'inline' | null {
  if (isNsfwEntry(entry)) return 'entry';
  return hasNsfwMarkup(entry.content ?? '') ? 'inline' : null;
}
</script>

<style scoped>
.nsfw-badge {
  display: inline-block;
  margin-left: var(--theme-spacing-xs);
  padding: 0 6px;
  border: 1px solid var(--theme-error);
  border-radius: var(--theme-radius-sm);
  color: var(--theme-error);
  font-size: 0.6875rem;
  line-height: 1.5;
  vertical-align: middle;
}

.audience-panel {
  margin: 0 0 var(--theme-spacing-md);
  padding: var(--theme-spacing-sm) var(--theme-spacing-md) var(--theme-spacing-md);
  border: 1px solid var(--theme-card-border);
  border-radius: var(--theme-radius-md);
}
.audience-panel legend {
  padding: 0 var(--theme-spacing-xs);
  color: var(--theme-text-primary);
  font-size: 0.85rem;
  font-weight: 600;
}
.audience-hint {
  margin: 0 0 var(--theme-spacing-sm);
  color: var(--theme-text-muted);
  font-size: 0.75rem;
}
.audience-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(9rem, 1fr));
  gap: var(--theme-spacing-xs) var(--theme-spacing-md);
}
.audience-option {
  display: flex;
  align-items: center;
  gap: var(--theme-spacing-xs);
  min-height: 44px;
  font-size: 0.85rem;
  cursor: pointer;
}
.audience-option input {
  width: 18px;
  height: 18px;
  margin: 0;
  accent-color: var(--theme-primary);
}
/* ═══════════════════════════════════════
   世界书条目编辑器
   使用主题变量，支持所有主题
   ═══════════════════════════════════════ */

.worldbook-editor {
  max-width: 900px;
  width: 100%;
}

/* ===== 容器卡片 ===== */
.worldbook-editor {
  background: var(--theme-content-bg);
  border: 1px solid var(--theme-card-border);
  border-radius: var(--theme-radius-xl, 16px);
  padding: 24px;
}

/* ===== 顶栏 ===== */
.editor-header {
  display: flex;
  align-items: center;
  gap: 16px;
  margin-bottom: 20px;
  padding-bottom: 16px;
  border-bottom: 1px solid var(--theme-card-border);
}

.editor-header h3 {
  flex: 1;
  margin: 0;
  font-size: 1rem;
  font-family: var(--theme-font-title);
  color: var(--theme-text-primary);
}

.back-btn,
.add-btn,
.batch-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 8px 16px;
  border: 1px solid var(--theme-card-border);
  border-radius: var(--theme-radius-md, 8px);
  background: var(--theme-surface-muted);
  color: var(--theme-text-primary);
  cursor: pointer;
  font-family: inherit;
  font-size: 0.85rem;
  min-height: 36px;
  transition: all 0.15s;
}
.back-btn:hover,
.add-btn:hover,
.batch-btn:hover {
  filter: brightness(1.1);
}
.back-btn:active,
.add-btn:active,
.batch-btn:active {
  transform: scale(0.97);
}

.add-btn {
  background: var(--theme-primary);
  color: var(--theme-primary-text);
  border-color: transparent;
  font-weight: 600;
}

/* ===== 内置只读标识 ===== */
.builtin-notice {
  font-size: 0.8rem;
  color: var(--theme-text-muted);
  display: flex;
  align-items: center;
  gap: 6px;
}

/* 空状态的样式**不在这里** —— 全站唯一一份 `.empty-tab` 在 styles/utilities.css
 * （design.md §5.2）。本组件原先自带一套 `.empty-state` / `.empty-icon` /
 * `.empty-title` / `.empty-desc`，是设置页三种空态方言里的第三种。 */

/* ===== 条目表格 ===== */
.entry-table {
  border: 1px solid var(--theme-card-border);
  border-radius: var(--theme-radius-md, 8px);
  overflow: hidden;
}

.entry-row {
  display: flex;
  align-items: center;
  padding: 8px 16px;
  border-bottom: 1px solid var(--theme-card-border);
  gap: 8px;
  font-size: 0.85rem;
  transition: background 0.12s;
  color: var(--theme-text-primary);
}

.entry-row:last-child {
  border-bottom: none;
}

.entry-row:nth-child(even):not(.entry-header) {
  background: var(--theme-surface-muted);
}

.entry-row:hover {
  background: var(--theme-tab-hover-bg) !important;
}

/* 表头 */
.entry-row.entry-header {
  background: var(--theme-surface-muted);
  font-weight: 600;
  font-size: 0.78rem;
  color: var(--theme-text-secondary);
  border-bottom: 2px solid var(--theme-card-border);
}

/* 禁用行 — 用专属 class 避开全局 .disabled 工具类
   (utilities.css 的 .disabled 带 pointer-events:none，会让禁用行内所有按钮/开关失效，
    连重新启用都点不了；这里只做视觉降级，不阻断交互) */
.entry-row.entry-disabled {
  opacity: 0.4;
  text-decoration: line-through;
}

/* ===== 列宽 ===== */
.col-num {
  width: 32px;
  text-align: center;
  color: var(--theme-text-muted);
  font-size: 0.75rem;
}

.col-name {
  flex: 1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  cursor: pointer;
  color: var(--theme-primary);
  font-weight: 500;
}

.col-toggle {
  width: 56px;
  text-align: center;
}

.col-order {
  width: 138px;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
}

.col-actions {
  width: 80px;
  text-align: center;
  display: flex;
  justify-content: center;
  gap: 4px;
}

/* ===== Toggle 开关 (小号) ===== */
.toggle-label-inline {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  min-width: 44px;
  min-height: 44px;
  position: relative;
}

.toggle-label-inline input[type='checkbox'] {
  position: absolute;
  width: 36px;
  height: 22px;
  opacity: 0;
  cursor: pointer;
}

.toggle-slider-sm {
  display: inline-block;
  width: 36px;
  height: 22px;
  background: var(--theme-card-border);
  border-radius: 11px;
  position: relative;
  transition: background 0.2s;
}

.toggle-slider-sm::after {
  content: '';
  position: absolute;
  top: 2px;
  left: 2px;
  width: 18px;
  height: 18px;
  background: var(--theme-text-primary);
  border-radius: 50%;
  transition: transform 0.2s;
}

.toggle-label-inline input:checked + .toggle-slider-sm {
  background: var(--theme-success);
}

.toggle-label-inline input:checked + .toggle-slider-sm::after {
  transform: translateX(14px);
}

.toggle-label-inline input:focus-visible + .toggle-slider-sm {
  outline: 2px solid var(--theme-primary);
  outline-offset: 2px;
}

/* ===== 排序控件 ===== */
.order-input {
  width: 54px;
  text-align: center;
  border: 1px solid var(--theme-card-border);
  border-radius: var(--theme-radius-sm, 6px);
  padding: 4px 6px;
  font-size: 0.85rem;
  background: var(--theme-content-bg);
  color: var(--theme-text-primary);
  font-family: inherit;
  min-height: 32px;
}

.order-input:focus {
  outline: none;
  border-color: var(--theme-primary);
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--theme-primary) 15%, transparent);
}

.order-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  border: 1px solid var(--theme-card-border);
  border-radius: var(--theme-radius-sm, 6px);
  background: var(--theme-content-bg);
  cursor: pointer;
  color: var(--theme-text-secondary);
  font-size: 0.75rem;
  transition: all 0.15s;
}

.order-btn:hover:not(:disabled) {
  background: var(--theme-tab-hover-bg);
  color: var(--theme-text-primary);
}

.order-btn:disabled {
  opacity: 0.25;
  cursor: default;
}

/* ===== 操作图标按钮 ===== */
.icon-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 36px;
  height: 36px;
  border: none;
  border-radius: var(--theme-radius-sm, 6px);
  background: transparent;
  cursor: pointer;
  color: var(--theme-text-secondary);
  font-size: 0.85rem;
  transition: all 0.15s;
}

.icon-btn:hover {
  background: var(--theme-tab-hover-bg);
  color: var(--theme-text-primary);
}

.icon-btn:active {
  transform: scale(0.9);
}

.icon-btn:focus-visible {
  outline: 2px solid var(--theme-primary);
  outline-offset: 2px;
}

.icon-btn.danger:hover {
  background: color-mix(in srgb, var(--theme-error) 15%, transparent);
  color: var(--theme-error);
}

/* ===== 编辑弹窗 ===== */
.modal-overlay {
  position: fixed;
  inset: 0;
  background: var(--theme-overlay-bg);
  backdrop-filter: blur(6px);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 100;
  animation: wbFadeIn 0.15s ease;
}

@keyframes wbFadeIn {
  from {
    opacity: 0;
  }
  to {
    opacity: 1;
  }
}

.edit-modal {
  background: var(--theme-card-bg);
  border: 1px solid var(--theme-card-border);
  border-radius: var(--theme-radius-xl, 16px);
  padding: 28px;
  width: min(640px, calc(100vw - 32px));
  max-height: 85vh;
  max-height: 85dvh;
  overflow-y: auto;
  animation: wbSlideUp 0.2s ease;
  box-shadow: 0 8px 32px rgba(0, 0, 0, 0.3);
}

@keyframes wbSlideUp {
  from {
    transform: translateY(16px);
    opacity: 0;
  }
  to {
    transform: translateY(0);
    opacity: 1;
  }
}

.edit-modal h4 {
  margin: 0 0 20px;
  padding-bottom: 14px;
  border-bottom: 1px solid var(--theme-card-border);
  font-size: 1.1rem;
  font-weight: 700;
  color: var(--theme-text-primary);
}

.edit-row {
  display: flex;
  gap: 12px;
  align-items: flex-end;
  margin-bottom: 0;
}

/* ===== 表单 ===== */
.edit-modal .form-label {
  display: block;
  font-size: 0.8rem;
  font-weight: 600;
  color: var(--theme-text-secondary);
  margin-bottom: 4px;
  margin-top: 14px;
  flex: 1;
}

.edit-modal .form-input {
  width: 100%;
  padding: 10px 14px;
  font-size: 0.85rem;
  line-height: 1.5;
  color: var(--theme-text-primary);
  background: var(--theme-content-bg);
  border: 1px solid var(--theme-card-border);
  border-radius: var(--theme-radius-md, 8px);
  outline: none;
  box-sizing: border-box;
  font-family: inherit;
  transition:
    border-color 0.15s,
    box-shadow 0.15s;
}

.edit-modal .form-input:focus {
  border-color: var(--theme-primary);
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--theme-primary) 15%, transparent);
}

.edit-modal .form-input::placeholder {
  color: var(--theme-text-muted);
  opacity: 0.5;
}

.edit-modal select.form-input {
  cursor: pointer;
  padding-right: 30px;
}

/* ===== 复选框标签 ===== */
.checkbox-label {
  display: flex !important;
  align-items: center;
  gap: 8px;
  cursor: pointer;
  min-height: 44px;
  font-size: 0.85rem;
  color: var(--theme-text-secondary);
  padding-top: 18px !important;
}

.checkbox-label input[type='checkbox'] {
  width: 18px;
  height: 18px;
  cursor: pointer;
  accent-color: var(--theme-primary);
}

.order-input-sm {
  width: 72px;
  text-align: center;
}

/* ===== 文本域 ===== */
.form-textarea {
  width: 100%;
  border: 1px solid var(--theme-card-border);
  border-radius: var(--theme-radius-md, 8px);
  padding: 12px 14px;
  font-size: 0.82rem;
  line-height: 1.6;
  font-family: 'Monaco', 'Menlo', 'Cascadia Code', monospace;
  background: var(--theme-content-bg);
  color: var(--theme-text-primary);
  resize: vertical;
  min-height: 200px;
  outline: none;
  box-sizing: border-box;
  transition:
    border-color 0.15s,
    box-shadow 0.15s;
}

.form-textarea:focus {
  border-color: var(--theme-primary);
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--theme-primary) 15%, transparent);
}

.form-textarea::placeholder {
  color: var(--theme-text-muted);
  opacity: 0.5;
}

/* ===== 弹窗按钮 ===== */
.modal-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 24px;
  padding-top: 16px;
  border-top: 1px solid var(--theme-card-border);
}

.btn-primary,
.btn-secondary {
  display: inline-flex;
  align-items: center;
  padding: 10px 24px;
  border-radius: var(--theme-radius-md, 8px);
  cursor: pointer;
  font-size: 0.85rem;
  font-weight: 600;
  font-family: inherit;
  min-height: 40px;
  transition: all 0.15s;
}

.btn-primary {
  background: var(--theme-primary);
  color: var(--theme-primary-text);
  border: none;
}

.btn-primary:hover {
  filter: brightness(1.1);
}

.btn-secondary {
  background: var(--theme-surface-muted);
  color: var(--theme-text-secondary);
  border: 1px solid var(--theme-card-border);
}

.btn-secondary:hover {
  background: var(--theme-tab-hover-bg);
  color: var(--theme-text-primary);
}

/* ===== 禁用态 ===== */
input:disabled,
select:disabled,
textarea:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}
button:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}

/* ===== Focus visible ===== */
button:focus-visible,
input:focus-visible,
select:focus-visible,
textarea:focus-visible {
  outline: 2px solid var(--theme-primary);
  outline-offset: 2px;
}
</style>
