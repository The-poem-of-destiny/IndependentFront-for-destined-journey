<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type {
  PlaytestExcerpt,
  PlaytestReportCategory,
  PlaytestReportSeverity,
} from '@engine/types/types-playtest';
import { PLAYTEST_TEXT_LIMITS } from '@engine/playtest/playtest-projection';
import { submitPlaytestReport } from '../../lib/playtest-client';
import { useUIStore } from '../../stores/ui-store';
import AppModal from '../shared/AppModal.vue';
import AppButton from '../shared/AppButton.vue';
import FormSelect from '../shared/form/FormSelect.vue';

/**
 * 实机测试反馈表单（设计 §5 第 2、3 条）。两个入口共用：游戏菜单「反馈」与正文右键「反馈这一段」。
 *
 * 🔴 正文摘录（L2）**默认不勾**：正文由受保护内容生成，交出去要玩家逐条明确同意。
 *    勾选框只在宿主给了 `excerpt` 候选时出现。
 */
const props = withDefaults(
  defineProps<{
    open: boolean;
    excerpt?: PlaytestExcerpt | null;
    defaultCategory?: PlaytestReportCategory;
    turn?: number;
    saveId?: string | null;
  }>(),
  { excerpt: null, defaultCategory: 'bug', turn: undefined, saveId: null },
);
const emit = defineEmits<{ close: [] }>();
const ui = useUIStore();

const category = ref<PlaytestReportCategory>(props.defaultCategory);
const severity = ref<PlaytestReportSeverity>('minor');
const text = ref('');
const attachExcerpt = ref(false);
const submitting = ref(false);

// 每次打开都是一份新表单：上一次的草稿不该带进另一段正文的反馈
watch(
  () => props.open,
  (open) => {
    if (!open) return;
    category.value = props.defaultCategory;
    severity.value = 'minor';
    text.value = '';
    attachExcerpt.value = false;
  },
);

const categoryOptions: { value: PlaytestReportCategory; label: string }[] = [
  { value: 'bug', label: '故障 / 报错' },
  { value: 'narrative', label: '剧情与叙事' },
  { value: 'balance', label: '数值与平衡' },
  { value: 'ui', label: '界面与操作' },
  { value: 'performance', label: '速度与卡顿' },
  { value: 'other', label: '其他' },
];
const severityOptions: { value: PlaytestReportSeverity; label: string }[] = [
  { value: 'minor', label: '小问题' },
  { value: 'major', label: '影响明显' },
  { value: 'blocker', label: '无法继续游玩' },
];

const maxText = PLAYTEST_TEXT_LIMITS.reportText;
const canSubmit = computed(() => text.value.trim().length > 0 && !submitting.value);
const excerptPreview = computed(() => {
  const narrative = props.excerpt?.narrative.trim() ?? '';
  return narrative.length > 80 ? `${narrative.slice(0, 80)}…` : narrative;
});

async function submit() {
  if (!canSubmit.value) return;
  submitting.value = true;
  const ok = await submitPlaytestReport({
    category: category.value,
    severity: severity.value,
    text: text.value,
    turn: props.turn,
    saveId: props.saveId,
    ...(attachExcerpt.value && props.excerpt ? { excerpt: props.excerpt } : {}),
  });
  submitting.value = false;
  if (!ok) {
    ui.toast('反馈没能保存，请稍后再试', 'error');
    return;
  }
  ui.toast('已记录，感谢你的反馈', 'success');
  emit('close');
}
</script>

<template>
  <AppModal
    :open="props.open"
    title="反馈"
    size="md"
    closable
    @close="emit('close')"
    @update:open="(v: boolean) => !v && emit('close')"
  >
    <form class="feedback-form" @submit.prevent="submit">
      <div class="feedback-row">
        <FormSelect v-model="category" label="类别" :options="categoryOptions" />
        <FormSelect v-model="severity" label="严重程度" :options="severityOptions" />
      </div>

      <label class="feedback-field">
        <span class="feedback-label">发生了什么</span>
        <textarea
          v-model="text"
          class="feedback-text"
          rows="6"
          :maxlength="maxText"
          placeholder="描述你看到的情况，以及你原本期望的样子"
        />
        <span class="feedback-count">{{ text.length }} / {{ maxText }}</span>
      </label>

      <label v-if="props.excerpt" class="feedback-excerpt">
        <input v-model="attachExcerpt" type="checkbox" />
        <span class="feedback-excerpt-main">
          <span class="feedback-excerpt-title">附带这一段正文</span>
          <span class="feedback-excerpt-hint">
            会一并发送你的输入与这段正文（各截取前 {{ PLAYTEST_TEXT_LIMITS.excerpt }} 字）
          </span>
          <span v-if="excerptPreview" class="feedback-excerpt-preview"
            >「{{ excerptPreview }}」</span
          >
        </span>
      </label>

      <p class="feedback-note">
        反馈会关联最近几回合的耗时与报错记录，但不包含提示词、模型回复或 API 配置。
      </p>

      <div class="feedback-actions">
        <AppButton variant="ghost" type="button" @click="emit('close')">取消</AppButton>
        <AppButton variant="primary" type="submit" :disabled="!canSubmit" :loading="submitting">
          提交
        </AppButton>
      </div>
    </form>
  </AppModal>
</template>

<style scoped>
.feedback-form {
  display: flex;
  flex-direction: column;
  gap: var(--theme-spacing-md);
}
.feedback-row {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(10rem, 1fr));
  gap: var(--theme-spacing-md);
}
.feedback-field {
  display: flex;
  flex-direction: column;
  gap: var(--theme-spacing-xs);
}
.feedback-label {
  font-size: 0.8125rem;
  font-weight: 600;
  color: var(--theme-text-secondary);
}
.feedback-text {
  width: 100%;
  min-height: 8rem;
  padding: var(--theme-spacing-sm);
  font-family: inherit;
  font-size: 0.875rem;
  line-height: 1.6;
  color: var(--theme-text-primary);
  background: var(--theme-card-bg);
  border: 1px solid var(--theme-card-border);
  border-radius: var(--theme-radius-sm);
  resize: vertical;
  transition: border-color var(--theme-transition-fast);
}
.feedback-text:focus-visible {
  outline: none;
  border-color: color-mix(in srgb, var(--theme-primary) 55%, var(--theme-card-border));
}
.feedback-count {
  align-self: flex-end;
  font-size: 0.75rem;
  color: var(--theme-text-muted);
}
.feedback-excerpt {
  display: flex;
  align-items: flex-start;
  gap: var(--theme-spacing-sm);
  padding: var(--theme-spacing-sm) var(--theme-spacing-md);
  cursor: pointer;
  background: color-mix(in srgb, var(--theme-primary) 6%, var(--theme-card-bg));
  border: 1px solid color-mix(in srgb, var(--theme-primary) 25%, var(--theme-card-border));
  border-radius: var(--theme-radius-md);
}
.feedback-excerpt input {
  margin-top: 3px;
}
.feedback-excerpt-main {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}
.feedback-excerpt-title {
  font-size: 0.8125rem;
  font-weight: 600;
  color: var(--theme-text-primary);
}
.feedback-excerpt-hint {
  font-size: 0.75rem;
  color: var(--theme-text-muted);
}
.feedback-excerpt-preview {
  font-family: var(--theme-font-title);
  font-size: 0.8125rem;
  font-style: italic;
  color: var(--theme-text-secondary);
  overflow-wrap: anywhere;
}
.feedback-note {
  margin: 0;
  font-size: 0.75rem;
  line-height: 1.5;
  color: var(--theme-text-muted);
}
.feedback-actions {
  display: flex;
  justify-content: flex-end;
  gap: var(--theme-spacing-sm);
}
</style>
