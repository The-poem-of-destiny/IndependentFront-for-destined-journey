<script setup lang="ts">
import AppButton from '../shared/AppButton.vue';
import type { BlockedHint } from '../../lib/create-options';

defineProps<{
  journey?: boolean;
  busy?: boolean;
  canPrev?: boolean;
  canNext?: boolean;
  nextLabel?: string;
  /**
   * 下一步被禁用时的原因：前缀 + 缺项。缺项带所属步骤，不在当前步骤的渲染成可点的跳转，
   * 让玩家直接去补，而不是只被告知「缺了」。null = 不显示。
   */
  blocked?: BlockedHint | null;
}>();

defineEmits<{
  prev: [];
  next: [];
  openPreset: [];
  restart: [];
  jump: [step: number];
}>();
</script>

<template>
  <footer class="create-footer" :class="{ journey }">
    <div v-if="!journey" class="footer-left">
      <AppButton variant="ghost" size="sm" :disabled="busy" @click="$emit('openPreset')">
        <i class="btn-icon fa-solid fa-bookmark" aria-hidden="true"></i>角色预设
      </AppButton>
      <!-- H-04：草稿跨刷新保留后，放弃的角色要能一键丢弃（确认由页壳负责） -->
      <AppButton variant="ghost" size="sm" :disabled="busy" @click="$emit('restart')">
        <i class="btn-icon fa-solid fa-rotate-left" aria-hidden="true"></i>重新开始
      </AppButton>
    </div>

    <div class="footer-right">
      <p v-if="canNext === false && blocked?.items.length" class="blocked-hint" role="status">
        {{ blocked.prefix
        }}<template v-for="(item, i) in blocked.items" :key="item.label"
          ><template v-if="i > 0">、</template
          ><button
            v-if="item.step !== blocked.currentStep"
            type="button"
            class="blocked-link"
            :title="`前往补全「${item.label}」`"
            @click="$emit('jump', item.step)"
          >
            {{ item.label }}</button
          ><template v-else>{{ item.label }}</template></template
        >
      </p>
      <div class="footer-nav">
        <AppButton
          v-if="!journey || canPrev"
          variant="secondary"
          size="md"
          :disabled="canPrev === false"
          @click="$emit('prev')"
        >
          ← 上一步
        </AppButton>
        <AppButton variant="primary" size="md" :disabled="canNext === false" @click="$emit('next')">
          {{ nextLabel || '下一步 →' }}
        </AppButton>
      </div>
    </div>
  </footer>
</template>

<style scoped>
.create-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: var(--theme-spacing-md) var(--theme-spacing-lg);
  padding-bottom: max(var(--theme-spacing-md), env(safe-area-inset-bottom, 12px));
  background: var(--theme-card-bg);
  border-top: 1px solid var(--theme-card-border);
  flex-shrink: 0;
}
.footer-left {
  display: flex;
  gap: var(--theme-spacing-xs);
  flex-shrink: 0;
}
.footer-right {
  display: flex;
  align-items: center;
  gap: var(--theme-spacing-md);
  min-width: 0;
}
.blocked-hint {
  margin: 0;
  font-size: 0.75rem;
  color: var(--theme-warning);
  text-align: right;
}
.blocked-link {
  padding: 0;
  border: none;
  background: none;
  font: inherit;
  color: inherit;
  text-decoration: underline;
  text-underline-offset: 2px;
  cursor: pointer;
}
.blocked-link:hover,
.blocked-link:focus-visible {
  color: var(--theme-text-primary);
}
.footer-nav {
  display: flex;
  gap: var(--theme-spacing-sm);
  flex-shrink: 0;
}
.btn-icon {
  margin-right: 4px;
}
@media (max-width: 640px) {
  .create-footer {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    padding: var(--theme-spacing-xs) var(--theme-spacing-sm);
    padding-bottom: max(var(--theme-spacing-sm), env(safe-area-inset-bottom, 0px));
    gap: var(--theme-spacing-xs);
  }
  .footer-left {
    justify-content: space-between;
  }
  .footer-right {
    flex-direction: column;
    align-items: stretch;
    gap: var(--theme-spacing-xs);
  }
  .blocked-hint {
    text-align: center;
  }
  .footer-nav {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr);
  }
}

.journey {
  grid-area: foot;
  background: var(--theme-content-bg);
  padding-inline: var(--journey-gutter);
  border-inline: 1px solid var(--theme-window-border);
}
.journey .footer-right {
  flex: 1;
  justify-content: flex-end;
}
.journey .footer-nav {
  display: flex;
  justify-content: flex-end;
}
.journey .footer-nav :deep(button) {
  min-height: 2.7rem;
}
.journey .footer-nav :deep(button:last-child) {
  min-width: min(10rem, 48vw);
  font-family: var(--theme-font-title);
  font-weight: 700;
  letter-spacing: 0.05em;
  background: var(--journey-accent);
  color: var(--journey-action-ink);
  border-color: var(--journey-accent);
}
.journey .blocked-hint {
  color: var(--theme-text-secondary);
  line-height: 1.5;
  overflow: auto;
  max-height: 4.8em;
}
@media (max-width: 40rem) {
  .journey .footer-nav {
    justify-content: space-between;
  }
  .journey .footer-nav :deep(button:last-child) {
    margin-left: auto;
  }
}
</style>
