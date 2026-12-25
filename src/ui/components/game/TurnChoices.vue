<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { row } from '@engine/turn/actions/shared';
import { useNsfwText } from '@ui/composables/useNsfwText';

const props = defineProps<{
  items: unknown[];
  input: string;
  disabled: boolean;
  canRequest: boolean;
}>();
const emit = defineEmits<{ pick: [text: string, immediate: boolean] }>();
const filter = useNsfwText();
const options = computed(() =>
  props.items.flatMap((item) => {
    const { text, tag } = typeof item === 'string' ? { text: item, tag: undefined } : row(item);
    if (typeof text !== 'string' || !filter(text).trim()) return [];
    return [{ text, tag: typeof tag === 'string' ? tag : '' }];
  }),
);
const modes = { fill: '替换填入', append: '追加填入', direct: '直接发送', readonly: '只读模式' };
type Mode = keyof typeof modes;
const key = 'turn-choice-settings-v1';
const mode = ref<Mode>('fill'),
  keepTag = ref(false);
const theme = ref<'default' | 'dark' | 'light'>('default');
try {
  const prefs = row(JSON.parse(localStorage.getItem(key) ?? '{}'));
  if (typeof prefs.mode === 'string' && Object.prototype.hasOwnProperty.call(modes, prefs.mode))
    mode.value = prefs.mode as Mode;
  if (prefs.theme === 'dark' || prefs.theme === 'light') theme.value = prefs.theme;
  keepTag.value = prefs.keepTag === true;
} catch {
  /* 存储被禁用时沿用本页默认值。 */
}
watch([mode, keepTag, theme], ([mode, keepTag, theme]) => {
  try {
    localStorage.setItem(key, JSON.stringify({ mode, keepTag, theme }));
  } catch {
    /* 仍可在本次会话中使用。 */
  }
});
let last = '';
watch(
  () => props.items,
  () => {
    last = '';
  },
);
function pick(item: { text: string; tag: string }) {
  if (props.disabled || mode.value === 'readonly') return;
  const text = filter(keepTag.value && item.tag ? item.tag + ' ' + item.text : item.text);
  if (mode.value === 'direct') {
    if (props.canRequest) emit('pick', text, true);
    return;
  }
  const previous = props.input;
  const prefix =
    mode.value === 'append'
      ? previous.trimEnd()
      : last && previous.endsWith(last)
        ? previous.slice(0, -last.length).trimEnd()
        : '';
  last = mode.value === 'fill' ? text : '';
  emit('pick', prefix ? prefix + '\n' + text : text, false);
}
</script>

<template>
  <section v-if="options.length" class="options" :class="theme" aria-label="行动选项">
    <header>
      <select v-model="mode" aria-label="选择行动后的操作" :disabled="disabled">
        <option v-for="(label, value) in modes" :key="value" :value="value">{{ label }}</option>
      </select>
      <label v-if="options.some((item) => item.tag)"
        ><input v-model="keepTag" type="checkbox" :disabled="disabled" />保留标签</label
      >
      <select v-model="theme" aria-label="行动选项配色">
        <option value="default">跟随主题</option>
        <option value="light">浅色</option>
        <option value="dark">深色</option>
      </select>
    </header>
    <button
      v-for="(item, index) in options"
      :key="index"
      type="button"
      :disabled="disabled || mode === 'readonly' || (mode === 'direct' && !canRequest)"
      @click="pick(item)"
    >
      <strong v-if="item.tag">{{ filter(item.tag) }}</strong
      >{{ filter(item.text) }}
    </button>
  </section>
</template>

<style scoped>
.options {
  --ink: var(--theme-text-secondary);
  --line: var(--theme-card-border);
  --accent: var(--theme-primary);
  --highlight: var(--theme-primary-bg);
  --option-bg: var(--theme-card-bg);
  --option-ink: var(--theme-text-primary);
  margin-block: var(--theme-spacing-xs);
  border: 1px solid var(--line);
  border-radius: var(--theme-radius-md, 8px);
  color: var(--ink);
  overflow-wrap: anywhere;
  overflow: hidden;
}
.dark {
  --ink: #e4e9ec;
  --accent: #a4daca;
  --line: #475665;
  --highlight: #243e43;
  --option-bg: #182128;
  --option-ink: #e4e9ec;
  background: #182128;
  color-scheme: dark;
}
.light {
  --ink: #39382e;
  --accent: #275548;
  --line: #d7d3c5;
  --highlight: #eaf3e9;
  --option-bg: #fffef9;
  --option-ink: #39382e;
  background: #fffef9;
  color-scheme: light;
}
header,
label {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--theme-spacing-xs);
}
header {
  padding: var(--theme-spacing-sm);
  justify-content: space-between;
  font-size: 0.85rem;
}
select {
  font: inherit;
  color: inherit;
  background: var(--option-bg);
  border: 1px solid var(--line);
  padding: var(--theme-spacing-xs);
  border-radius: 4px;
}
select option {
  background: var(--option-bg);
  color: var(--option-ink);
}
button {
  background: transparent;
  border: 0;
  border-top: 1px solid var(--line);
  width: 100%;
  display: block;
  text-align: start;
  font: inherit;
  line-height: 1.6;
  color: inherit;
  white-space: normal;
  overflow-wrap: anywhere;
  cursor: pointer;
  padding: var(--theme-spacing-md);
}
button:disabled {
  cursor: default;
}
strong {
  color: var(--accent);
  margin-inline-end: var(--theme-spacing-xs);
}
button:enabled:hover,
button:focus-visible {
  color: var(--accent);
  background: var(--highlight);
}
</style>
