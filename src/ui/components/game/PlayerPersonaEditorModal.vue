<script setup lang="ts">
import { computed, reactive, watch } from 'vue';
import type { PlayerPersonaDraft } from '@engine/state/state-manager';
import AppButton from '../shared/AppButton.vue';
import AppModal from '../shared/AppModal.vue';

const props = withDefaults(
  defineProps<{
    open: boolean;
    name: string;
    identity: string;
    hasPortrait: boolean;
    persona: PlayerPersonaDraft;
    saving?: boolean;
    error?: string;
  }>(),
  {
    saving: false,
    error: '',
  },
);

const emit = defineEmits<{
  close: [];
  upload: [];
  frame: [];
  save: [draft: PlayerPersonaDraft];
}>();

const fields = [
  { key: 'personality', label: '性格', rows: 3 },
  { key: 'appearance', label: '外貌与体态', rows: 4 },
  { key: 'background', label: '背景经历', rows: 6 },
] as const;

const draft = reactive<PlayerPersonaDraft>({
  personality: '',
  appearance: '',
  background: '',
});
const baseline = reactive<PlayerPersonaDraft>({
  personality: '',
  appearance: '',
  background: '',
});

function normalize(value: string): string {
  return value.replace(/\r\n?/g, '\n').trim();
}

function normalizedOf(value: PlayerPersonaDraft): PlayerPersonaDraft {
  return {
    personality: normalize(value.personality),
    appearance: normalize(value.appearance),
    background: normalize(value.background),
  };
}

function resetDraft() {
  Object.assign(baseline, normalizedOf(props.persona));
  Object.assign(draft, baseline);
}

watch(
  () => props.open,
  (open) => {
    if (open) resetDraft();
  },
  { immediate: true },
);

const dirty = computed(() => {
  const next = normalizedOf(draft);
  return (
    next.personality !== baseline.personality ||
    next.appearance !== baseline.appearance ||
    next.background !== baseline.background
  );
});

function requestClose() {
  if (props.saving) return;
  if (dirty.value && !window.confirm('放弃未保存的人设修改？')) return;
  emit('close');
}

function onOpenChange(open: boolean) {
  if (!open) requestClose();
}

function submit() {
  if (props.saving || !dirty.value) return;
  emit('save', { ...draft });
}
</script>

<template>
  <AppModal :open="open" title="编辑人设" size="xl" :closable="!saving" @update:open="onOpenChange">
    <div class="persona-editor">
      <div class="persona-portrait">
        <div class="portrait-preview"><slot name="portrait" /></div>
        <div v-if="name.trim()" class="portrait-actions">
          <AppButton class="portrait-upload" :disabled="saving" @click="emit('upload')">
            <i class="fa-solid fa-camera" aria-hidden="true" />上传肖像
          </AppButton>
          <AppButton
            v-if="hasPortrait"
            class="portrait-frame-button"
            variant="ghost"
            :disabled="saving"
            @click="emit('frame')"
          >
            <i class="fa-solid fa-crop-simple" aria-hidden="true" />取景
          </AppButton>
        </div>
      </div>
      <div class="persona-profile">
        <header class="persona-heading">
          <slot name="avatar" />
          <div>
            <h2>{{ name || '主角' }}</h2>
            <p v-if="identity">{{ identity }}</p>
          </div>
        </header>
        <div v-for="field in fields" :key="field.key" class="persona-field">
          <label :for="`persona-${field.key}`">{{ field.label }}</label>
          <textarea
            :id="`persona-${field.key}`"
            v-model="draft[field.key]"
            :rows="field.rows"
            :disabled="saving"
          />
        </div>
      </div>
    </div>

    <template #footer>
      <p v-if="error" class="persona-error" role="alert">{{ error }}</p>
      <AppButton
        class="persona-footer-button"
        variant="ghost"
        :disabled="saving"
        @click="requestClose"
      >
        {{ dirty ? '取消' : '关闭' }}
      </AppButton>
      <AppButton
        class="persona-footer-button"
        variant="primary"
        :loading="saving"
        :disabled="!dirty"
        @click="submit"
      >
        {{ saving ? '保存中…' : '保存人设' }}
      </AppButton>
    </template>
  </AppModal>
</template>

<style scoped>
.persona-editor {
  display: grid;
  grid-template-columns: minmax(0, 34%) minmax(0, 1fr);
  gap: var(--theme-spacing-xl);
  align-items: start;
}

.persona-portrait {
  position: sticky;
  top: 0;
  display: grid;
  gap: var(--theme-spacing-lg);
}

.portrait-preview,
.portrait-actions,
.persona-heading {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: var(--theme-spacing-sm);
}

.portrait-actions {
  flex-wrap: wrap;
}

.persona-profile {
  display: grid;
  gap: var(--theme-spacing-lg);
  grid-template-columns: minmax(0, 1fr);
}

.persona-heading {
  justify-content: flex-start;
  gap: var(--theme-spacing-md);
  overflow-wrap: anywhere;
}

.persona-heading h2 {
  margin: 0;
  color: var(--theme-text-primary);
  font-family: var(--theme-font-title);
  font-size: 1.4rem;
  line-height: 1.4;
}

.persona-heading p {
  margin: var(--theme-spacing-xs) 0 0;
  font-size: 0.8125rem;
  line-height: 1.55;
  color: var(--theme-text-secondary);
}

.persona-field {
  display: flex;
  flex-direction: column;
  gap: var(--theme-spacing-xs);
}

.persona-field label {
  display: flex;
  align-items: center;
  gap: var(--theme-spacing-sm);
  color: var(--theme-primary);
  font-family: var(--theme-font-title);
  font-size: 0.875rem;
  font-weight: 600;
}

.persona-field label::after {
  content: '';
  flex: 1;
  height: 1px;
  background: linear-gradient(to right, var(--theme-card-border), transparent);
}

.persona-field textarea {
  width: 100%;
  box-sizing: border-box;
  resize: vertical;
  padding: var(--theme-spacing-sm) var(--theme-spacing-md);
  color: var(--theme-text-primary);
  background: var(--theme-content-bg);
  border: 1px solid var(--theme-card-border);
  border-radius: var(--theme-radius-md);
  font: inherit;
  font-size: 0.8125rem;
  line-height: 1.6;
  transition:
    border-color var(--theme-transition-fast),
    box-shadow var(--theme-transition-fast);
}

.persona-field textarea:focus {
  outline: none;
  border-color: var(--theme-primary);
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--theme-primary) 24%, transparent);
}

.persona-field textarea:disabled {
  opacity: 0.6;
  cursor: wait;
}

.persona-error {
  margin: auto auto auto 0;
  color: var(--theme-error);
  font-size: 0.8125rem;
  overflow-wrap: anywhere;
}

.persona-footer-button,
.portrait-actions button {
  min-height: 36px;
}

@media (max-width: 42rem) {
  .persona-editor {
    grid-template-columns: minmax(0, 1fr);
    gap: var(--theme-spacing-lg);
  }

  .persona-portrait {
    position: static;
    display: flex;
    align-items: center;
    justify-content: center;
  }

  .portrait-preview {
    width: min(40%, 9rem);
  }

  .portrait-actions {
    flex-direction: column;
  }
}

@media (prefers-reduced-motion: reduce) {
  .persona-field textarea {
    transition: none;
  }
}
</style>
