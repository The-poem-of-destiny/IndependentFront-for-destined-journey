<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { PlaytestSurveyEntry, PlaytestSurveyQuestion } from '@engine/types/types-playtest';
import {
  buildPlaytestSurveyResponse,
  type PlaytestSurveyDraft,
} from '@engine/playtest/playtest-survey';
import { activePlaytestSurvey, submitPlaytestReport } from '../../lib/playtest-client';
import { useUIStore } from '../../stores/ui-store';
import AppModal from './AppModal.vue';
import AppButton from './AppButton.vue';

/**
 * 实机测试结构化问卷弹窗。
 * 三个入口共用：首页常驻按钮（home）、游戏菜单（menu）、退出游戏满 5 回合弹出（prompt）。
 * 问卷由中心服 `/api/v1/playtest/config` 下发；表单为空时不渲染。
 */
const props = withDefaults(
  defineProps<{
    open: boolean;
    entry: PlaytestSurveyEntry;
    turn?: number;
    saveId?: string | null;
  }>(),
  { turn: undefined, saveId: null },
);
const emit = defineEmits<{ close: []; submitted: [] }>();
const ui = useUIStore();

const survey = computed(() => activePlaytestSurvey());
const modalOpen = computed(() => props.open && survey.value !== null);
const draft = ref<PlaytestSurveyDraft>({});
const missingIds = ref<Set<string>>(new Set());
const submitting = ref(false);

function resetDraft() {
  draft.value = {};
  missingIds.value = new Set();
}

watch(
  () => [props.open, survey.value?.id] as const,
  ([open]) => {
    if (open) resetDraft();
  },
);

function ratingRange(q: PlaytestSurveyQuestion): number[] {
  const min = q.min ?? 1;
  const max = q.max ?? 5;
  const out: number[] = [];
  for (let n = min; n <= max; n += 1) out.push(n);
  return out;
}

function setRating(questionId: string, value: number) {
  draft.value = { ...draft.value, [questionId]: value };
  if (missingIds.value.has(questionId)) {
    const next = new Set(missingIds.value);
    next.delete(questionId);
    missingIds.value = next;
  }
}

function setSingle(questionId: string, value: string) {
  draft.value = { ...draft.value, [questionId]: value };
  if (missingIds.value.has(questionId)) {
    const next = new Set(missingIds.value);
    next.delete(questionId);
    missingIds.value = next;
  }
}

function isMultiSelected(questionId: string, value: string): boolean {
  const current = draft.value[questionId];
  return Array.isArray(current) && current.includes(value);
}

function toggleMulti(questionId: string, value: string) {
  const current = draft.value[questionId];
  const nextList = Array.isArray(current) ? [...current] : [];
  const idx = nextList.indexOf(value);
  if (idx >= 0) nextList.splice(idx, 1);
  else nextList.push(value);
  draft.value = { ...draft.value, [questionId]: nextList };
  if (nextList.length > 0 && missingIds.value.has(questionId)) {
    const next = new Set(missingIds.value);
    next.delete(questionId);
    missingIds.value = next;
  }
}

function textValue(questionId: string): string {
  const current = draft.value[questionId];
  return typeof current === 'string' ? current : '';
}

function setText(questionId: string, value: string) {
  draft.value = { ...draft.value, [questionId]: value };
  if (value.trim().length > 0 && missingIds.value.has(questionId)) {
    const next = new Set(missingIds.value);
    next.delete(questionId);
    missingIds.value = next;
  }
}

const validation = computed(() => {
  const current = survey.value;
  if (!current) return { ok: false as const, missingRequiredIds: [] as string[], empty: true };
  return buildPlaytestSurveyResponse(current, draft.value, props.entry);
});

async function submit() {
  const current = survey.value;
  if (!current || submitting.value) return;
  const built = buildPlaytestSurveyResponse(current, draft.value, props.entry);
  if (!built.ok) {
    missingIds.value = new Set(built.missingRequiredIds);
    if (built.missingRequiredIds.length > 0) {
      ui.toast('请先完成标有 * 的必答题', 'warning');
    } else {
      ui.toast('请至少填写一题后再提交', 'warning');
    }
    return;
  }
  submitting.value = true;
  const ok = await submitPlaytestReport({
    category: 'other',
    severity: 'minor',
    text: '',
    turn: props.turn,
    saveId: props.saveId,
    survey: built.response,
  });
  submitting.value = false;
  if (!ok) {
    ui.toast('问卷没能保存，请稍后再试', 'error');
    return;
  }
  ui.toast('已记录，感谢填写问卷', 'success');
  emit('submitted');
  emit('close');
}
</script>

<template>
  <AppModal
    :open="modalOpen"
    :title="survey?.title || '体验问卷'"
    size="md"
    closable
    @close="emit('close')"
    @update:open="(v: boolean) => !v && emit('close')"
  >
    <form v-if="survey" class="survey-form" @submit.prevent="submit">
      <p v-if="survey.description" class="survey-desc">{{ survey.description }}</p>

      <div class="survey-questions">
        <fieldset
          v-for="(q, index) in survey.questions"
          :key="q.id"
          class="survey-question"
          :class="{ 'is-missing': missingIds.has(q.id) }"
          :data-question-id="q.id"
        >
          <legend class="survey-q-title">
            <span class="survey-q-index">{{ index + 1 }}.</span>
            <span>{{ q.title }}</span>
            <span v-if="q.required" class="survey-required" aria-label="必答">*</span>
          </legend>
          <p v-if="q.description" class="survey-q-desc">{{ q.description }}</p>

          <!-- 评分题 -->
          <div
            v-if="q.type === 'rating'"
            class="survey-rating-group"
            role="radiogroup"
            :aria-label="q.title"
          >
            <button
              v-for="score in ratingRange(q)"
              :key="score"
              type="button"
              role="radio"
              class="survey-rating-btn"
              :class="{ 'is-selected': draft[q.id] === score }"
              :aria-checked="draft[q.id] === score"
              @click="setRating(q.id, score)"
            >
              <span v-if="(q.max ?? 5) <= 5" class="survey-rating-star" aria-hidden="true">★</span>
              <span>{{ score }}</span>
            </button>
          </div>

          <!-- 单选题 -->
          <div
            v-else-if="q.type === 'single'"
            class="survey-options"
            role="radiogroup"
            :aria-label="q.title"
          >
            <button
              v-for="opt in q.options ?? []"
              :key="opt.value"
              type="button"
              role="radio"
              class="survey-option-btn"
              :class="{ 'is-selected': draft[q.id] === opt.value }"
              :aria-checked="draft[q.id] === opt.value"
              @click="setSingle(q.id, opt.value)"
            >
              <span class="survey-option-dot" aria-hidden="true" />
              <span>{{ opt.label }}</span>
            </button>
          </div>

          <!-- 多选题 -->
          <div
            v-else-if="q.type === 'multi'"
            class="survey-options"
            role="group"
            :aria-label="q.title"
          >
            <label
              v-for="opt in q.options ?? []"
              :key="opt.value"
              class="survey-option-btn survey-multi-option"
              :class="{ 'is-selected': isMultiSelected(q.id, opt.value) }"
            >
              <input
                type="checkbox"
                :checked="isMultiSelected(q.id, opt.value)"
                @change="toggleMulti(q.id, opt.value)"
              />
              <span>{{ opt.label }}</span>
            </label>
          </div>

          <!-- 文本题 -->
          <div v-else class="survey-text-wrap">
            <textarea
              v-if="q.multiline"
              class="survey-textarea"
              rows="4"
              :maxlength="q.maxLength ?? 500"
              :placeholder="q.placeholder || '请填写你的想法'"
              :value="textValue(q.id)"
              @input="setText(q.id, ($event.target as HTMLTextAreaElement).value)"
            />
            <input
              v-else
              type="text"
              class="survey-input"
              :maxlength="q.maxLength ?? 500"
              :placeholder="q.placeholder || '请填写你的想法'"
              :value="textValue(q.id)"
              @input="setText(q.id, ($event.target as HTMLInputElement).value)"
            />
            <span class="survey-count"
              >{{ textValue(q.id).length }} / {{ q.maxLength ?? 500 }}</span
            >
          </div>

          <p v-if="missingIds.has(q.id)" class="survey-error" role="alert">此题为必答题</p>
        </fieldset>
      </div>

      <p class="survey-note">问卷仅随实机测试数据一起保存与上传，不包含提示词、正文或 API 配置。</p>

      <div class="survey-actions">
        <AppButton variant="ghost" type="button" @click="emit('close')">取消</AppButton>
        <AppButton
          variant="primary"
          type="submit"
          :disabled="submitting || (!validation.ok && validation.empty)"
          :loading="submitting"
        >
          提交问卷
        </AppButton>
      </div>
    </form>
  </AppModal>
</template>

<style scoped>
.survey-form {
  display: flex;
  flex-direction: column;
  gap: var(--theme-spacing-md);
}
.survey-desc {
  margin: 0;
  font-size: 0.875rem;
  line-height: 1.6;
  color: var(--theme-text-secondary);
}
.survey-questions {
  display: flex;
  flex-direction: column;
  gap: var(--theme-spacing-md);
  max-height: 55vh;
  overflow-y: auto;
  padding-right: 2px;
}
.survey-question {
  display: flex;
  flex-direction: column;
  gap: var(--theme-spacing-xs);
  margin: 0;
  padding: var(--theme-spacing-sm) var(--theme-spacing-md);
  background: var(--theme-card-bg);
  border: 1px solid var(--theme-card-border);
  border-radius: var(--theme-radius-md);
}
.survey-question.is-missing {
  border-color: var(--theme-danger, #d9534f);
}
.survey-q-title {
  display: flex;
  align-items: baseline;
  gap: 6px;
  padding: 0;
  font-size: 0.875rem;
  font-weight: 600;
  color: var(--theme-text-primary);
}
.survey-q-index {
  color: var(--theme-primary);
}
.survey-required {
  color: var(--theme-danger, #d9534f);
}
.survey-q-desc {
  margin: 0;
  font-size: 0.75rem;
  line-height: 1.5;
  color: var(--theme-text-muted);
}
.survey-rating-group {
  display: flex;
  flex-wrap: wrap;
  gap: var(--theme-spacing-xs);
  margin-top: 2px;
}
.survey-rating-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  min-width: 2.5rem;
  justify-content: center;
  padding: 6px 10px;
  font-family: inherit;
  font-size: 0.8125rem;
  color: var(--theme-text-secondary);
  background: var(--theme-surface-muted);
  border: 1px solid var(--theme-card-border);
  border-radius: var(--theme-radius-sm);
  cursor: pointer;
  transition:
    border-color var(--theme-transition-fast),
    background var(--theme-transition-fast),
    color var(--theme-transition-fast);
}
.survey-rating-btn.is-selected {
  color: var(--theme-primary);
  background: color-mix(in srgb, var(--theme-primary) 12%, var(--theme-card-bg));
  border-color: color-mix(in srgb, var(--theme-primary) 55%, var(--theme-card-border));
}
.survey-rating-star {
  font-size: 0.875rem;
}
.survey-options {
  display: flex;
  flex-direction: column;
  gap: var(--theme-spacing-xs);
  margin-top: 2px;
}
.survey-option-btn {
  display: flex;
  align-items: center;
  gap: var(--theme-spacing-sm);
  width: 100%;
  padding: 7px 10px;
  text-align: left;
  font-family: inherit;
  font-size: 0.8125rem;
  color: var(--theme-text-primary);
  background: var(--theme-surface-muted);
  border: 1px solid var(--theme-card-border);
  border-radius: var(--theme-radius-sm);
  cursor: pointer;
  transition:
    border-color var(--theme-transition-fast),
    background var(--theme-transition-fast);
}
.survey-option-btn.is-selected {
  background: color-mix(in srgb, var(--theme-primary) 10%, var(--theme-card-bg));
  border-color: color-mix(in srgb, var(--theme-primary) 55%, var(--theme-card-border));
}
.survey-option-dot {
  width: 0.75rem;
  height: 0.75rem;
  flex-shrink: 0;
  border-radius: 50%;
  border: 1.5px solid var(--theme-text-muted);
}
.survey-option-btn.is-selected .survey-option-dot {
  border-color: var(--theme-primary);
  background: var(--theme-primary);
  box-shadow: inset 0 0 0 2px var(--theme-card-bg);
}
.survey-multi-option input {
  margin: 0;
  flex-shrink: 0;
}
.survey-text-wrap {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin-top: 2px;
}
.survey-input,
.survey-textarea {
  width: 100%;
  padding: var(--theme-spacing-xs) var(--theme-spacing-sm);
  font-family: inherit;
  font-size: 0.8125rem;
  line-height: 1.5;
  color: var(--theme-text-primary);
  background: var(--theme-card-bg);
  border: 1px solid var(--theme-card-border);
  border-radius: var(--theme-radius-sm);
}
.survey-textarea {
  min-height: 5.5rem;
  resize: vertical;
}
.survey-input:focus-visible,
.survey-textarea:focus-visible,
.survey-rating-btn:focus-visible,
.survey-option-btn:focus-visible {
  outline: 1px solid var(--theme-primary);
  outline-offset: 1px;
}
.survey-count {
  align-self: flex-end;
  font-size: 0.75rem;
  color: var(--theme-text-muted);
}
.survey-error {
  margin: 0;
  font-size: 0.75rem;
  color: var(--theme-danger, #d9534f);
}
.survey-note {
  margin: 0;
  font-size: 0.75rem;
  line-height: 1.5;
  color: var(--theme-text-muted);
}
.survey-actions {
  display: flex;
  justify-content: flex-end;
  gap: var(--theme-spacing-sm);
}
</style>
