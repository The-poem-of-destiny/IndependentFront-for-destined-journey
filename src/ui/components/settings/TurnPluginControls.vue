<script setup lang="ts">
import { computed, ref, watch, watchEffect } from 'vue';
import { resolvedModel, type PresetControl, type PresetDraft } from '@engine/turn/presets';
import FormSelect from '../shared/form/FormSelect.vue';
import AppButton from '../shared/AppButton.vue';
import TurnPresetNotes from './TurnPresetNotes.vue';

const props = defineProps<{
  controls: PresetControl[];
  currentModel?: string;
  groupLabel?: string;
}>();
const draft = defineModel<PresetDraft>({ required: true });
const values = computed(() => draft.value.values);
const enabledEntries = computed(() => draft.value.entries.filter((entry) => entry.enabled));
const entryEnabled = (id: string) => enabledEntries.value.some((entry) => entry.id === id);
const disabled = (control: PresetControl) =>
  (!!control.requiresGroup &&
    !enabledEntries.value.some((entry) => entry.group === control.requiresGroup)) ||
  (!!control.requiresEntry && !entryEnabled(control.requiresEntry));
const hidden = (control: PresetControl) =>
  !!control.hideWhen && values.value[control.hideWhen.key] === control.hideWhen.equals;

const notice = ref<{ key: string; message: string }>();
watch(
  [draft, () => values.value.stream, () => props.currentModel],
  () => {
    notice.value = undefined;
  },
  { flush: 'sync' },
);

// 只响应用户主动切换，不在载入、应用、重新渲染时修改已保存的开关。
function select(control: PresetControl, next: string) {
  const v = values.value;
  if (!control.options?.some((option) => option.value === next) || v[control.key] === next) return;
  v[control.key] = next;
  notice.value = undefined;
  const effect = control.onSelect;
  if (
    !effect ||
    effect.target !== 'stream' ||
    v.stream === effect.value ||
    v[effect.when.key] !== effect.when.equals
  )
    return;
  if (
    effect.model &&
    (props.currentModel || v.model !== 'auto') &&
    resolvedModel(draft.value, props.currentModel ?? '') !== effect.model
  )
    return;
  v.stream = effect.value;
  notice.value = { key: control.key, message: effect.notice };
}

// 不把展示规则写回草稿。只恢复被隐藏或禁用的无效数字，避免玩家无法再次应用。
const recent = new WeakMap<PresetDraft['values'], Map<string, number>>();
watchEffect(() => {
  const current = values.value;
  const valid = recent.get(current) ?? new Map<string, number>();
  for (const c of props.controls) {
    if (c.type !== 'number') continue;
    const n = current[c.key];
    if (
      typeof n === 'number' &&
      Number.isSafeInteger(n) &&
      n >= (c.min ?? -Infinity) &&
      n <= (c.max ?? Infinity)
    ) {
      valid.set(c.key, n);
    } else if ((hidden(c) || disabled(c)) && valid.has(c.key)) {
      current[c.key] = valid.get(c.key);
    }
  }
  recent.set(current, valid);
});

const sections = computed(() => {
  const result = new Map<string, PresetControl[]>();
  for (const control of props.controls) {
    if (hidden(control)) continue;
    const list = result.get(control.section) ?? [];
    list.push(control);
    result.set(control.section, list);
  }
  return [...result].map(([title, controls]) => ({ title, controls }));
});
function shortcuts(control: PresetControl) {
  return control.shortcuts?.filter(({ value }) =>
    control.type === 'text'
      ? typeof value === 'string'
      : control.type === 'number' &&
        typeof value === 'number' &&
        value >= (control.min ?? -Infinity) &&
        value <= (control.max ?? Infinity),
  );
}
function canRandomize(c: PresetControl) {
  const when = c.randomHex?.when;
  return c.type === 'text' && !!c.randomHex && (!when || values.value[when.key] === when.equals);
}
function randomize(c: PresetControl) {
  if (!canRandomize(c) || disabled(c) || !c.randomHex) return;
  const bytes = crypto.getRandomValues(new Uint8Array(c.randomHex.bytes));
  values.value[c.key] = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}
const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);

function weights(control: PresetControl) {
  const source = values.value[control.key];
  if (!record(source)) return [];
  return (control.weights ?? []).map((group) => {
    const items = source[group.key];
    const entries = Object.entries(record(items) ? items : {}).filter(
      (pair): pair is [string, number] => typeof pair[1] === 'number',
    );
    const total = entries.reduce((sum, [, n]) => sum + n, 0);
    return {
      ...group,
      entries: entries.map(([key, n]) => ({
        key,
        n,
        percent: total ? Math.round((n * 100) / total) + '%' : '—',
      })),
    };
  });
}
function updateWeight(key: string, group: string, label: string, event: Event) {
  const source = values.value[key];
  if (!record(source)) return;
  const items = source[group];
  if (!record(items)) return;
  values.value[key] = {
    ...source,
    [group]: { ...items, [label]: (event.target as HTMLInputElement).valueAsNumber },
  };
}
function restoreWeights(control: PresetControl) {
  if (control.defaults) {
    values.value[control.key] = Object.fromEntries(
      Object.entries(control.defaults).map(([key, items]) => [key, { ...items }]),
    );
  }
}
</script>

<template>
  <div v-for="section of sections" :key="section.title" class="plugin-section">
    <h4 v-if="section.title && section.title !== groupLabel">{{ section.title }}</h4>
    <div class="plugin-grid">
      <fieldset
        v-for="c of section.controls"
        :key="c.key"
        class="plugin-field"
        :class="{
          wide:
            ['weights', 'notes', 'toggle'].includes(c.type) ||
            (c.type === 'text' && !!c.shortcuts?.length),
        }"
        :disabled="disabled(c)"
      >
        <FormSelect
          v-if="c.type === 'select'"
          :label="c.label"
          :model-value="String(values[c.key] ?? '')"
          :options="c.options ?? []"
          :disabled="disabled(c)"
          @update:model-value="select(c, $event)"
        />
        <label v-else-if="c.type === 'number'" class="form-label">
          {{ c.label }}
          <input
            v-model.number="values[c.key]"
            class="form-input"
            type="number"
            :min="c.min"
            :max="c.max"
            :disabled="disabled(c)"
          />
        </label>
        <label v-else-if="c.type === 'text'" class="form-label">
          {{ c.label }}<input v-model="values[c.key]" class="form-input" :disabled="disabled(c)" />
        </label>
        <label v-else-if="c.type === 'toggle'" class="choice">
          <input v-model="values[c.key]" type="checkbox" :disabled="disabled(c)" />
          {{ c.label }}
        </label>
        <TurnPresetNotes v-else-if="c.type === 'notes'" v-model="draft" :control="c" />
        <details v-else-if="c.type === 'weights'" class="weights">
          <summary>{{ c.label }}</summary>
          <fieldset v-for="group of weights(c)" :key="group.key">
            <legend>{{ group.label }}</legend>
            <label v-for="item of group.entries" :key="item.key">
              <span>{{ item.key }}</span>
              <input
                type="range"
                :min="c.min"
                :max="c.max"
                :value="item.n"
                :aria-label="group.label + ' ' + item.key"
                :aria-valuetext="item.n + '，约 ' + item.percent"
                @input="updateWeight(c.key, group.key, item.key, $event)"
              />
              <output>{{ item.n }} · {{ item.percent }}</output>
            </label>
          </fieldset>
          <AppButton v-if="c.defaults" size="sm" @click="restoreWeights(c)">恢复默认权重</AppButton>
        </details>
        <div
          v-if="shortcuts(c)?.length || canRandomize(c)"
          class="shortcuts"
          role="group"
          :aria-label="c.label + '快捷输入'"
        >
          <AppButton
            v-for="s of shortcuts(c)"
            :key="s.value"
            type="button"
            size="sm"
            :variant="values[c.key] === s.value ? 'secondary' : 'ghost'"
            :aria-pressed="values[c.key] === s.value"
            :disabled="disabled(c)"
            @click="values[c.key] = s.value"
            >{{ s.label }}</AppButton
          >
          <AppButton
            v-if="canRandomize(c)"
            type="button"
            size="sm"
            :disabled="disabled(c)"
            @click="randomize(c)"
          >
            {{ c.randomHex?.label }}
          </AppButton>
        </div>
        <p v-if="c.key === 'model' && currentModel">
          {{ currentModel }} · {{ resolvedModel(draft, currentModel) }}
        </p>
        <p v-if="c.help">{{ c.help }}</p>
        <p v-if="notice?.key === c.key" role="status" class="warning">{{ notice.message }}</p>
        <p v-if="c.warning && values[c.key] && entryEnabled(c.warning.entry)" class="warning">
          {{ c.warning.text }}
        </p>
      </fieldset>
    </div>
  </div>
</template>

<style scoped src="./settings-chrome.css"></style>
<style scoped>
.plugin-section,
.plugin-grid,
.plugin-field {
  display: grid;
  min-width: 0;
  gap: var(--theme-spacing-sm);
  align-content: start;
}
.plugin-section {
  padding-block: var(--theme-spacing-sm);
}
.plugin-section + .plugin-section {
  border-top: 1px solid var(--theme-card-border);
}
.plugin-grid {
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 11rem), 1fr));
  align-items: start;
}
.plugin-field {
  padding: 0;
  border: 0;
  margin: 0;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--theme-spacing-xs);
}
.plugin-field :deep(select),
.plugin-field input {
  min-width: 0;
  max-width: 100%;
}
.wide {
  grid-column: 1 / -1;
}
.shortcuts {
  display: flex;
  flex-wrap: wrap;
  gap: var(--theme-spacing-xs);
}
.shortcuts .app-btn {
  padding-inline: var(--theme-spacing-sm);
  min-height: 34px;
  white-space: normal;
  overflow-wrap: anywhere;
}
.choice {
  display: flex;
  align-items: center;
  gap: var(--theme-spacing-sm);
  cursor: pointer;
  min-height: 36px;
}
h4 {
  font: inherit;
  font-weight: 600;
  margin: 0;
}
p {
  color: var(--theme-text-muted);
  line-height: 1.55;
  font-size: 0.8125rem;
  margin: 0;
}
.warning,
.weights summary {
  color: var(--theme-primary);
}
.weights summary {
  cursor: pointer;
  padding-block: var(--theme-spacing-sm);
}
.weights fieldset {
  border: 1px solid var(--theme-card-border);
  border-radius: var(--theme-radius-md);
  min-width: 0;
  margin: var(--theme-spacing-sm) 0;
  padding: var(--theme-spacing-sm);
}
.weights label {
  display: grid;
  grid-template-columns: minmax(3em, auto) minmax(0, 1fr) 5.5em;
  gap: var(--theme-spacing-sm);
  align-items: center;
  min-height: 36px;
}
.weights input {
  width: 100%;
  accent-color: var(--theme-primary);
}
.weights output {
  text-align: right;
  font-variant-numeric: tabular-nums;
}
</style>
