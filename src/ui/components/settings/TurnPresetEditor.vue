<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';
import {
  modelEntries,
  presetEntryActive,
  resolvedModel,
  type PresetDraft,
  type PresetEntry,
} from '@engine/turn/presets';
import { estimateTokens } from '@engine/utils/token-estimate';
import { useNsfwEnabled } from '@ui/composables/useNsfwText';
import AppButton from '../shared/AppButton.vue';
import FormSelect from '../shared/form/FormSelect.vue';

const draft = defineModel<PresetDraft>({ required: true });
const props = withDefaults(defineProps<{ disabled?: boolean; currentModel?: string }>(), {
  disabled: false,
  currentModel: '',
});
const search = ref('');
const enabledOnly = ref(false);
const picked = ref('');
const dragged = ref('');
const list = ref<HTMLElement>();
const entries = computed(() => draft.value.entries);
const selectedModels = computed(() => {
  try {
    const variant = resolvedModel(draft.value.values.model, props.currentModel);
    return new Set(modelEntries(draft.value, variant).map((entry) => entry.id));
  } catch {
    // 导入的组合不完整时也应允许浏览条目，发送前仍会拒绝该组合。
    return new Set<string>();
  }
});
const explicit = useNsfwEnabled();
const isEnabled = (item: PresetEntry) => presetEntryActive(item, selectedModels.value, explicit());
const selectedByUser = (item: PresetEntry) =>
  item.group === 'models' && draft.value.adapter === 'prime'
    ? selectedModels.value.has(item.id)
    : item.enabled;
// 搜索命中正文时，玩家改掉关键词也必须留在原条目，否则下一个字符可能写到别处。
const editing = ref('');
watch([search, enabledOnly], () => {
  editing.value = '';
  picked.value = '';
});
const filter = computed(() => {
  const term = search.value.trim().toLowerCase();
  return entries.value
    .map((item, index) => ({ item, index }))
    .filter(
      ({ item }) =>
        editing.value === item.id ||
        ((!enabledOnly.value || isEnabled(item)) &&
          (!term ||
            [item.name, item.id, item.content].some((t) => t.toLowerCase().includes(term)))),
    );
});
const selected = computed(
  () => filter.value.find((x) => x.item.id === picked.value) || filter.value[0],
);
const entry = computed(() => selected.value?.item);
const group = computed(() => draft.value.groups.find((g) => g.id === entry.value?.group));
const members = computed(() => entries.value.filter((e) => e.group === entry.value?.group));
const enabled = computed(() => entries.value.filter(isEnabled));
const estimate = computed(() =>
  enabled.value.reduce((sum, e) => sum + estimateTokens(e.content), 0),
);
const roles: { value: PresetEntry['role']; label: string }[] = [
  { value: 'system', label: 'System' },
  { value: 'user', label: 'User' },
  { value: 'assistant', label: 'Assistant' },
];
const locked = (item: PresetEntry) => item.locked || item.marker;
const canToggle = computed(() => {
  const item = entry.value;
  if (!item || locked(item)) return false;
  if (group.value?.kind !== 'single') return true;
  return (
    !members.value.some(locked) &&
    (!item.enabled || group.value.allowNone || members.value.filter((x) => x.enabled).length > 1)
  );
});
function toggle() {
  const item = entry.value;
  if (!item || !canToggle.value) return;
  if (group.value?.kind === 'single' && !item.enabled)
    for (const m of members.value) m.enabled = false;
  item.enabled = !item.enabled;
}
function canMove(from: number, to: number) {
  return (
    !props.disabled &&
    from >= 0 &&
    to >= 0 &&
    to < entries.value.length &&
    from !== to &&
    !entries.value.slice(Math.min(from, to), Math.max(from, to) + 1).some(locked)
  );
}
async function move(from: number, to: number) {
  if (!canMove(from, to)) return;
  const [item] = entries.value.splice(from, 1);
  entries.value.splice(to, 0, item);
  picked.value = item.id;
  await nextTick();
  list.value?.querySelector('[aria-current="true"]')?.scrollIntoView?.({ block: 'nearest' });
}
function startDrag(event: DragEvent, item: PresetEntry) {
  if (!event.dataTransfer || locked(item) || props.disabled) return;
  dragged.value = item.id;
  event.dataTransfer.setData('text/plain', item.id);
  event.dataTransfer.effectAllowed = 'move';
}
const dragFrom = computed(() => entries.value.findIndex((e) => e.id === dragged.value));
function drop(to: number) {
  if (dragged.value) void move(dragFrom.value, to);
  dragged.value = '';
}
</script>

<template>
  <div class="editor">
    <div class="tools">
      <input
        v-model="search"
        class="form-input"
        type="search"
        aria-label="搜索提示词条目"
        placeholder="搜索名称、标识或正文"
      />
      <label><input v-model="enabledOnly" type="checkbox" /> 仅看本次启用</label>
    </div>
    <p>
      {{ enabled.length }} / {{ entries.length }} 条已启用，原文约
      {{ estimate.toLocaleString() }} tokens。实际消息受宏、世界书、历史和模型适配影响。
    </p>
    <div v-if="entry && selected" class="layout">
      <div ref="list" class="list" aria-label="提示词列表">
        <button
          v-for="{ item, index } of filter"
          :key="item.id"
          type="button"
          class="row"
          :aria-current="item.id === entry.id ? 'true' : undefined"
          :draggable="!locked(item) && !disabled"
          :class="{ target: dragged && canMove(dragFrom, index) }"
          @click="
            picked = item.id;
            editing = '';
          "
          @dragstart="startDrag($event, item)"
          @dragover.prevent
          @drop.prevent="drop(index)"
          @dragend="dragged = ''"
        >
          <span>{{ index + 1 }}. {{ item.name }}</span>
          <small
            >{{ isEnabled(item) ? '启用' : selectedByUser(item) ? '内容偏好已跳过' : '停用' }} ·
            {{ item.role }}{{ item.depth == null ? '' : ' · 深度 ' + item.depth
            }}{{ locked(item) ? ' · 锁定' : '' }}</small
          >
        </button>
      </div>
      <div class="detail">
        <strong>{{ entry.name }}</strong>
        <p v-if="entry.description">{{ entry.description }}</p>
        <small
          >{{ entry.id }} · {{ entry.content.length }} 字符 · 约
          {{ estimateTokens(entry.content) }} tokens</small
        >
        <div class="tools">
          <label
            ><input
              type="checkbox"
              :checked="selectedByUser(entry)"
              :disabled="!canToggle"
              @change="toggle"
            />
            启用</label
          >
          <small v-if="selectedByUser(entry) && !isEnabled(entry)"
            >内容偏好已跳过此项，原开关保留。</small
          >
          <AppButton
            size="sm"
            :disabled="!canMove(selected.index, selected.index - 1)"
            @click="move(selected.index, selected.index - 1)"
            >上移</AppButton
          >
          <AppButton
            size="sm"
            :disabled="!canMove(selected.index, selected.index + 1)"
            @click="move(selected.index, selected.index + 1)"
            >下移</AppButton
          >
        </div>
        <div class="attributes">
          <FormSelect
            v-model="entry.role"
            label="消息角色"
            :options="roles"
            :disabled="locked(entry)"
          />
          <label class="form-label"
            >注入位置
            <select
              class="form-input"
              :disabled="locked(entry)"
              :value="entry.depth === null ? 'flow' : 'depth'"
              @change="
                entry.depth = ($event.target as HTMLSelectElement).value === 'depth' ? 0 : null
              "
            >
              <option value="flow">按列表顺序</option>
              <option value="depth">指定深度</option>
            </select>
          </label>
          <label v-if="entry.depth !== null" class="form-label"
            >深度<input
              v-model.number="entry.depth"
              type="number"
              min="0"
              max="10000"
              :disabled="locked(entry)"
              class="form-input"
          /></label>
        </div>
        <textarea
          v-if="!entry.marker"
          v-model="entry.content"
          class="form-input"
          rows="12"
          aria-label="提示词正文"
          spellcheck="false"
          :readonly="locked(entry)"
          @focus="
            editing = entry.id;
            picked = entry.id;
          "
        ></textarea>
        <p v-if="locked(entry)">由结构协议或模型设置管理，此处只读。</p>
        <p v-else>
          拖动列表条目或用按钮调整顺序，无法跨越锁定条目。互斥组内启用新选项会自动关闭原选项。
        </p>
      </div>
    </div>
    <p v-else>没有匹配的提示词。请调整搜索条件。</p>
  </div>
</template>

<style scoped src="./settings-chrome.css"></style>
<style scoped>
.editor,
.detail {
  display: grid;
  gap: var(--theme-spacing-sm);
  min-width: 0;
  align-content: start;
}
.editor {
  container-type: inline-size;
}
.tools,
.attributes {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--theme-spacing-sm);
}
.tools input[type='search'] {
  flex: 1 1 12rem;
  min-width: 0;
}
.attributes > * {
  flex: 1 1 7rem;
  min-width: 0;
}
.attributes :deep(select) {
  min-width: 0;
  max-width: 100%;
}
p,
small {
  margin: 0;
  line-height: 1.55;
  font-size: 0.8125rem;
  color: var(--theme-text-muted);
  overflow-wrap: anywhere;
}
.layout {
  display: grid;
  grid-template-columns: minmax(12rem, 32%) minmax(0, 1fr);
  gap: var(--theme-spacing-lg);
}
.list {
  border: 1px solid var(--theme-card-border);
  border-radius: var(--theme-radius-md);
  max-height: 30rem;
  overflow: auto;
  overscroll-behavior: contain;
}
.row {
  display: grid;
  gap: var(--theme-spacing-xs);
  width: 100%;
  padding: var(--theme-spacing-sm);
  background: var(--theme-content-bg);
  font: inherit;
  color: var(--theme-text-secondary);
  text-align: left;
  border: 1px solid transparent;
  cursor: pointer;
  overflow-wrap: anywhere;
}
.row:hover {
  background: var(--theme-surface-muted);
}
.row[aria-current='true'],
.row.target:hover {
  background: color-mix(in srgb, var(--theme-primary) 8%, var(--theme-card-bg));
  border-color: color-mix(in srgb, var(--theme-primary) 30%, var(--theme-card-border));
  color: var(--theme-text-primary);
}
.row:focus-visible {
  outline: 2px solid var(--theme-primary);
  outline-offset: -2px;
}
textarea {
  resize: vertical;
  line-height: 1.55;
  min-width: 0;
}
@container (max-width: 38rem) {
  .layout {
    grid-template-columns: minmax(0, 1fr);
  }
  .list {
    max-height: 10rem;
  }
}
</style>
