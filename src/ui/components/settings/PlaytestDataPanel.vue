<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import {
  canUploadPlaytest,
  clearPlaytestData,
  currentPlaytestScopeKey,
  exportPlaytestFile,
  isPlaytestClosed,
  isPlaytestFeedbackVisible,
  playtestConsent,
  playtestContactConflict,
  playtestCounts,
  playtestHistoryCohorts,
  playtestServerConfig,
  playtestUploadStatus,
  refreshPlaytestCounts,
  retryPlaytestContactRevocation,
  setPlaytestConsent,
  uploadPlaytestNow,
  type PlaytestDataTarget,
} from '../../lib/playtest-client';
import { discordSession } from '../../lib/discord-auth-client';
import { useUIStore } from '../../stores/ui-store';
import AppCard from '../shared/AppCard.vue';
import AppButton from '../shared/AppButton.vue';
import AppModal from '../shared/AppModal.vue';
import PlaytestCollectionNotice from '../shared/PlaytestCollectionNotice.vue';

/**
 * 「数据与备份」分区里的实机测试卡（设计 §5 第 5 条）：参与开关 / 联系授权 / 待上传条数 /
 * 导出反馈包 / 立即上传 / 清空 / 历史批次管理。正式发行（测试未开且未参与、本地也没数据）时整卡不渲染。
 */
const ui = useUIStore();
const busy = ref<'export' | 'upload' | 'clear' | 'revoke' | null>(null);
const clearConfirm = ref<{
  scopeKey: string;
  target: PlaytestDataTarget;
  title: string;
  description: string;
} | null>(null);

// 跨标签页换号或切换测试批次时，旧确认即刻失效，切回也需重新确认。
watch(
  currentPlaytestScopeKey,
  () => {
    clearConfirm.value = null;
  },
  { flush: 'sync' },
);

onMounted(() => void refreshPlaytestCounts());

const counts = computed(() => playtestCounts.value);
const historyCohorts = computed(() => playtestHistoryCohorts.value);
const contactConflict = computed(() => playtestContactConflict.value);
const hasLocalData = computed(() => (counts.value?.events ?? 0) + (counts.value?.reports ?? 0) > 0);
const hasHistoryData = computed(() => historyCohorts.value.length > 0);
const visible = computed(
  () =>
    isPlaytestFeedbackVisible() ||
    hasLocalData.value ||
    hasHistoryData.value ||
    Boolean(contactConflict.value),
);
const participating = computed(
  () => playtestConsent.value?.participate === true && !isPlaytestClosed(),
);
const contactable = computed(() => playtestConsent.value?.contactable === true);
const pending = computed(
  () => (counts.value?.pendingEvents ?? 0) + (counts.value?.pendingReports ?? 0),
);
const accountCanUpload = computed(() => canUploadPlaytest());
const canUpload = computed(() => accountCanUpload.value && pending.value > 0);
const closed = computed(() => isPlaytestClosed());
const endsAtText = computed(() => {
  const endsAt = playtestServerConfig.value?.endsAt;
  return endsAt ? new Date(endsAt).toLocaleString() : null;
});

function cohortLabel(cohort: string | null): string {
  return cohort ?? '未标记批次';
}

function toggleParticipate(event: Event) {
  setPlaytestConsent((event.target as HTMLInputElement).checked, contactable.value);
}
function toggleContactable(event: Event) {
  setPlaytestConsent(participating.value, (event.target as HTMLInputElement).checked);
}

async function retryRevocation() {
  busy.value = 'revoke';
  try {
    const ok = await retryPlaytestContactRevocation();
    if (ok) {
      ui.toast('已撤回联系授权', 'success');
    } else if (playtestContactConflict.value) {
      ui.toast('服务端仍存在更新的联系授权决定，请确认其他设备状态后再试', 'warning');
    } else {
      ui.toast('撤回请求暂未送达，已保留待重试标记', 'warning');
    }
  } finally {
    busy.value = null;
  }
}

async function exportFile(target: PlaytestDataTarget = { kind: 'current' }) {
  busy.value = 'export';
  try {
    const exported = await exportPlaytestFile(target);
    ui.toast(
      `已导出 ${exported.events} 条指标、${exported.reports} 条反馈（其中 ${exported.excerpts} 条附带正文）`,
      'success',
    );
  } catch {
    ui.toast('导出失败，请稍后再试', 'error');
  } finally {
    busy.value = null;
  }
}

async function uploadNow() {
  busy.value = 'upload';
  await uploadPlaytestNow();
  busy.value = null;
  const status = playtestUploadStatus.value;
  if (status) ui.toast(status.message, status.ok ? 'success' : 'warning');
}

function openClearCurrent() {
  clearConfirm.value = {
    scopeKey: currentPlaytestScopeKey(),
    target: { kind: 'current' },
    title: '清空本地测试数据',
    description: '将删除当前批次在本机的所有指标与反馈。已上传到中心服的数据不受影响。',
  };
}

function openClearHistory(cohort: string | null) {
  const label = cohortLabel(cohort);
  clearConfirm.value = {
    scopeKey: currentPlaytestScopeKey(),
    target: { kind: 'cohort', cohort },
    title: `清空历史批次（${label}）`,
    description: `将删除当前账号在历史批次「${label}」留存在本机的所有指标与反馈。不会影响当前批次或其他账号的数据。`,
  };
}

async function confirmClear() {
  const req = clearConfirm.value;
  if (!req || req.scopeKey !== currentPlaytestScopeKey()) return;
  busy.value = 'clear';
  clearConfirm.value = null;
  await clearPlaytestData(req.target);
  busy.value = null;
  ui.toast(
    req.target.kind === 'cohort'
      ? `历史批次「${cohortLabel(req.target.cohort)}」本地数据已清空`
      : '本地测试数据已清空',
    'success',
  );
}
</script>

<template>
  <AppCard v-if="visible" padding="md" class="playtest-card">
    <h4 class="playtest-title">实机测试</h4>
    <PlaytestCollectionNotice class="text-muted text-sm" />
    <p class="text-muted text-sm">
      登录 Discord 且有上传资格时，测试数据会自动上传给开发者。
      <template v-if="endsAtText">测试于 {{ endsAtText }} 结束。</template>
      已上传的数据在测试结束后 30 天内删除。本机记录可在此单独清空。
    </p>

    <label class="toggle-label playtest-toggle" :class="{ 'is-disabled': closed }">
      <input
        class="toggle-input"
        type="checkbox"
        :checked="participating"
        :disabled="closed"
        @change="toggleParticipate"
      />
      <span class="toggle-slider" aria-hidden="true" />
      <span class="text-sm">参与自动数据收集</span>
    </label>
    <label
      class="toggle-label playtest-toggle"
      :class="{ 'is-disabled': !contactable && (!participating || !discordSession) }"
    >
      <input
        class="toggle-input"
        type="checkbox"
        :checked="contactable"
        :disabled="!contactable && (!participating || !discordSession)"
        @change="toggleContactable"
      />
      <span class="toggle-slider" aria-hidden="true" />
      <span class="text-sm">允许开发者通过 Discord 联系我</span>
    </label>

    <div
      v-if="contactConflict"
      class="playtest-conflict"
      role="alert"
      data-testid="playtest-contact-conflict"
    >
      <p class="text-xs playtest-conflict-text">{{ contactConflict.message }}</p>
      <AppButton
        variant="secondary"
        size="sm"
        :loading="busy === 'revoke'"
        :disabled="!discordSession || busy !== null"
        data-testid="playtest-retry-revoke"
        @click="retryRevocation"
        >重新撤回联系授权</AppButton
      >
    </div>

    <p v-if="counts" class="text-sm playtest-counts">
      本地 {{ counts.events }} 条指标、{{ counts.reports }} 条反馈，待上传 {{ pending }} 条
    </p>
    <p v-if="!discordSession" class="text-muted text-xs">
      未登录 Discord：数据只保存在本机，可导出文件发到测试频道。
    </p>
    <p v-else-if="closed" class="text-muted text-xs">
      本期线上数据收集已结束，不再新增自动指标；既有本机数据仍可导出或清空。
    </p>
    <p
      v-else-if="playtestServerConfig?.enabled && playtestServerConfig.canUpload === false"
      class="text-muted text-xs"
    >
      当前 Discord 账号暂无线上上传资格：数据只保存在本机，可导出文件发到测试频道。
    </p>
    <p v-else-if="playtestUploadStatus" class="text-muted text-xs">
      上次上传：{{ playtestUploadStatus.message }}
    </p>

    <div class="playtest-actions">
      <AppButton
        variant="secondary"
        size="sm"
        :loading="busy === 'export'"
        :disabled="!hasLocalData || busy !== null"
        @click="exportFile()"
        >导出反馈包</AppButton
      >
      <AppButton
        variant="ghost"
        size="sm"
        :loading="busy === 'upload'"
        :disabled="!canUpload || busy !== null"
        @click="uploadNow"
        >立即上传</AppButton
      >
      <AppButton
        variant="ghost"
        size="sm"
        :disabled="!hasLocalData || busy !== null"
        @click="openClearCurrent"
        >清空本地测试数据</AppButton
      >
    </div>

    <div v-if="hasHistoryData" class="playtest-history" data-testid="playtest-history-cohorts">
      <h5 class="playtest-history-title">历史批次本地数据</h5>
      <p class="text-muted text-xs">
        以下为当前账号在旧测试批次留存在本机的数据，不会自动补传；可按批次单独导出或清空。
      </p>
      <ul class="playtest-history-list">
        <li
          v-for="item in historyCohorts"
          :key="item.cohort ?? '__legacy__'"
          class="playtest-history-item"
          :data-cohort="item.cohort ?? ''"
        >
          <span class="text-xs playtest-history-meta">
            <strong>{{ cohortLabel(item.cohort) }}</strong> · {{ item.events }} 条指标、{{
              item.reports
            }}
            条反馈
          </span>
          <span class="playtest-history-actions">
            <AppButton
              variant="secondary"
              size="sm"
              :disabled="busy !== null"
              data-testid="playtest-history-export"
              @click="exportFile({ kind: 'cohort', cohort: item.cohort })"
              >导出</AppButton
            >
            <AppButton
              variant="ghost"
              size="sm"
              :disabled="busy !== null"
              data-testid="playtest-history-clear"
              @click="openClearHistory(item.cohort)"
              >清空</AppButton
            >
          </span>
        </li>
      </ul>
    </div>

    <AppModal
      :open="clearConfirm !== null"
      :title="clearConfirm?.title ?? '清空本地测试数据'"
      size="sm"
      @update:open="
        (open: boolean) => {
          if (!open) clearConfirm = null;
        }
      "
    >
      <p class="text-sm">{{ clearConfirm?.description }}</p>
      <template #footer
        ><AppButton variant="ghost" size="sm" @click="clearConfirm = null">取消</AppButton
        ><AppButton variant="danger" size="sm" @click="confirmClear">确认清空</AppButton></template
      >
    </AppModal>
  </AppCard>
</template>

<style scoped src="./settings-chrome.css"></style>
<style scoped>
.playtest-card {
  display: flex;
  flex-direction: column;
  gap: var(--theme-spacing-sm);
}
.playtest-title {
  margin: 0 0 4px;
  font-size: 0.95rem;
}
.playtest-toggle {
  min-height: 36px;
}
.playtest-toggle.is-disabled {
  opacity: 0.5;
  cursor: not-allowed;
}
.playtest-counts {
  margin: 0;
  color: var(--theme-text-secondary);
}
.playtest-conflict {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 6px;
  padding: 8px 10px;
  border-radius: var(--theme-radius-sm, 6px);
  border: 1px solid var(--theme-warning, #c98a2c);
  background: color-mix(in srgb, var(--theme-warning, #c98a2c) 10%, transparent);
}
.playtest-conflict-text {
  margin: 0;
  color: var(--theme-text-primary);
}
.playtest-actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--theme-spacing-sm);
}
.playtest-history {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding-top: var(--theme-spacing-sm);
  border-top: 1px solid var(--theme-border-subtle, rgba(128, 128, 128, 0.2));
}
.playtest-history-title {
  margin: 0;
  font-size: 0.85rem;
}
.playtest-history-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.playtest-history-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: var(--theme-spacing-sm);
}
.playtest-history-meta {
  color: var(--theme-text-secondary);
}
.playtest-history-actions {
  display: flex;
  gap: 6px;
}
</style>
