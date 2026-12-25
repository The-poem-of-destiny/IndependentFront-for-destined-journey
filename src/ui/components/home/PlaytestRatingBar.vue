<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import type { PlaytestReport } from '@engine/types/types-playtest';
import {
  activePlaytestSurvey,
  claimPlaytestRatingPrompt,
  submitPlaytestReport,
} from '../../lib/playtest-client';
import { getPlaytestLastSession } from '../../lib/use-turn-controls';
import { useUIStore } from '../../stores/ui-store';
import AppButton from '../shared/AppButton.vue';
import PlaytestSurveyModal from '../shared/PlaytestSurveyModal.vue';

/**
 * 实机测试退出游戏后的弹出入口（设计 §5 第 4 条）：从游戏页回到首页时触发。
 *
 * - 中心服下发了非空问卷时，直接弹出问卷弹窗替换打分条；
 * - 问卷表单为空时，回退显示底部 1–5 星 + 一句话评价条。
 * 克制：本次会话 ≥ 5 回合、同一天最多出现一次、可关闭；判定全在 `claimPlaytestRatingPrompt`。
 */
const props = withDefaults(
  defineProps<{
    saveId?: string | null;
    turn?: number;
  }>(),
  { saveId: null, turn: undefined },
);
const ui = useUIStore();
const visible = ref(false);
const surveyPromptOpen = ref(false);
const rating = ref<NonNullable<PlaytestReport['rating']>>();
const comment = ref('');
const submitting = ref(false);
const canSubmit = computed(() => rating.value !== undefined && !submitting.value);
const effectiveSaveId = computed(() => props.saveId ?? getPlaytestLastSession()?.saveId ?? null);
const effectiveTurn = computed(() => props.turn ?? getPlaytestLastSession()?.turn);
const stars = [1, 2, 3, 4, 5] as const;

onMounted(() => {
  if (!claimPlaytestRatingPrompt()) return;
  if (activePlaytestSurvey()) {
    surveyPromptOpen.value = true;
  } else {
    visible.value = true;
  }
});

async function submit() {
  if (!canSubmit.value) return;
  submitting.value = true;
  const ok = await submitPlaytestReport({
    category: 'other',
    severity: 'minor',
    text: comment.value,
    rating: rating.value,
    saveId: effectiveSaveId.value,
    ...(effectiveTurn.value !== undefined ? { turn: effectiveTurn.value } : {}),
  });
  submitting.value = false;
  if (!ok) {
    ui.toast('评价没能保存，请稍后再试', 'error');
    return;
  }
  ui.toast('已记录，感谢你的评价', 'success');
  visible.value = false;
}
</script>

<template>
  <PlaytestSurveyModal
    :open="surveyPromptOpen"
    entry="prompt"
    :save-id="effectiveSaveId"
    :turn="effectiveTurn"
    @close="surveyPromptOpen = false"
  />
  <form v-if="visible" class="rating-bar" aria-label="本局评价" @submit.prevent="submit">
    <span class="rating-title">这局玩得怎么样？</span>
    <span class="rating-stars" role="radiogroup" aria-label="评分">
      <button
        v-for="star in stars"
        :key="star"
        type="button"
        role="radio"
        class="rating-star"
        :class="{ 'is-on': rating !== undefined && star <= rating }"
        :aria-checked="rating === star"
        :aria-label="`${star} 星`"
        @click="rating = star"
      >
        ★
      </button>
    </span>
    <input
      v-model="comment"
      class="rating-comment"
      type="text"
      maxlength="200"
      placeholder="一句话说说（可不填）"
    />
    <AppButton
      size="sm"
      variant="primary"
      type="submit"
      :disabled="!canSubmit"
      :loading="submitting"
    >
      提交
    </AppButton>
    <button type="button" class="rating-close" aria-label="关闭" @click="visible = false">×</button>
  </form>
</template>

<style scoped>
.rating-bar {
  position: fixed;
  left: 50%;
  bottom: var(--theme-spacing-xl);
  z-index: 20;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--theme-spacing-sm);
  width: min(40rem, calc(100% - 2 * var(--theme-spacing-lg)));
  padding: var(--theme-spacing-sm) var(--theme-spacing-md);
  transform: translateX(-50%);
  background: var(--theme-card-bg);
  border: 1px solid var(--theme-card-border);
  border-radius: var(--theme-radius-md);
  box-shadow:
    0 1px 0 0 color-mix(in srgb, var(--theme-card-border) 40%, transparent),
    0 4px 12px rgba(0, 0, 0, 0.08),
    var(--theme-shadow-lg);
}
.rating-title {
  font-family: var(--theme-font-title);
  font-size: 0.875rem;
  font-weight: 600;
  color: var(--theme-text-primary);
}
.rating-stars {
  display: inline-flex;
}
.rating-star {
  padding: 0 2px;
  font-size: 1.125rem;
  line-height: 1;
  color: var(--theme-text-muted);
  cursor: pointer;
  background: none;
  border: none;
  transition: color var(--theme-transition-fast);
}
.rating-star.is-on {
  color: var(--theme-primary);
}
.rating-star:focus-visible,
.rating-close:focus-visible {
  outline: 1px solid var(--theme-primary);
  outline-offset: 1px;
}
.rating-comment {
  flex: 1;
  min-width: 8rem;
  padding: 4px var(--theme-spacing-sm);
  font-family: inherit;
  font-size: 0.8125rem;
  color: var(--theme-text-primary);
  background: var(--theme-card-bg);
  border: 1px solid var(--theme-card-border);
  border-radius: var(--theme-radius-sm);
}
.rating-comment:focus-visible {
  outline: none;
  border-color: color-mix(in srgb, var(--theme-primary) 55%, var(--theme-card-border));
}
.rating-close {
  padding: 0 4px;
  font-size: 1.125rem;
  line-height: 1;
  color: var(--theme-text-muted);
  cursor: pointer;
  background: none;
  border: none;
}
</style>
