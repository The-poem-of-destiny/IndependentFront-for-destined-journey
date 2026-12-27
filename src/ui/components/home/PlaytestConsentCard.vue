<script setup lang="ts">
import { computed, ref } from 'vue';
import { setPlaytestConsent, shouldAskPlaytestConsent } from '../../lib/playtest-client';
import AppButton from '../shared/AppButton.vue';
import PlaytestCollectionNotice from '../shared/PlaytestCollectionNotice.vue';

/**
 * 实机测试的一次性知情同意卡（设计 §5 第 1 条）。
 *
 * 只在「中心服说测试开着、且本机还没表态」时出现；之后在设置页「数据与备份」里改。
 * 「允许通过 Discord 联系我」默认不勾 —— 身份默认匿名是裁定（§9 第 2 条）。
 */
const visible = computed(() => shouldAskPlaytestConsent());
const contactable = ref(false);

function decide(participate: boolean) {
  setPlaytestConsent(participate, contactable.value);
}
</script>

<template>
  <section
    v-if="visible"
    class="consent-card"
    role="dialog"
    aria-labelledby="playtest-consent-title"
  >
    <h3 id="playtest-consent-title" class="consent-title">参与实机测试</h3>
    <p class="consent-lead">
      参与后，测试数据会保存在本机。登录 Discord 且有上传资格时，数据会自动上传给开发者。
    </p>
    <PlaytestCollectionNotice class="consent-lead" />
    <p class="consent-lead">
      反馈只在你点「提交」时记录，正文片段只在你逐条勾选时附带。已上传的数据在测试结束后 30
      天内删除。可在「设置 → 数据与备份」退出自动收集或清空本机记录。
    </p>
    <label class="consent-contact">
      <input v-model="contactable" type="checkbox" />
      <span>允许开发者通过 Discord 联系我（不勾选则以匿名身份记录）</span>
    </label>
    <div class="consent-actions">
      <AppButton variant="ghost" @click="decide(false)">不参与</AppButton>
      <AppButton variant="primary" @click="decide(true)">参与</AppButton>
    </div>
  </section>
</template>

<style scoped>
.consent-card {
  position: fixed;
  left: 50%;
  bottom: var(--theme-spacing-xl);
  z-index: 20;
  display: flex;
  flex-direction: column;
  gap: var(--theme-spacing-sm);
  width: min(34rem, calc(100% - 2 * var(--theme-spacing-lg)));
  max-height: calc(100dvh - 2 * var(--theme-spacing-xl));
  overflow-y: auto;
  padding: var(--theme-spacing-lg);
  transform: translateX(-50%);
  background: var(--theme-card-bg);
  border: 1px solid var(--theme-card-border);
  border-radius: var(--theme-radius-md);
  box-shadow:
    0 1px 0 0 color-mix(in srgb, var(--theme-card-border) 40%, transparent),
    0 4px 12px rgba(0, 0, 0, 0.08),
    var(--theme-shadow-lg);
}
.consent-title {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 0;
  font-family: var(--theme-font-title);
  font-size: 1rem;
  font-weight: 600;
  color: var(--theme-text-primary);
}
.consent-title::after {
  content: '';
  flex: 1;
  height: 1px;
  background: linear-gradient(to right, var(--theme-card-border), transparent);
}
.consent-lead {
  margin: 0;
  font-size: 0.8125rem;
  line-height: 1.6;
  color: var(--theme-text-secondary);
}
.consent-contact {
  display: flex;
  align-items: flex-start;
  gap: var(--theme-spacing-sm);
  font-size: 0.8125rem;
  color: var(--theme-text-primary);
  cursor: pointer;
}
.consent-contact input {
  margin-top: 3px;
}
.consent-actions {
  display: flex;
  justify-content: flex-end;
  gap: var(--theme-spacing-sm);
}
</style>
