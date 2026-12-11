<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import {
  clearPlaytestData,
  exportPlaytestFile,
  isPlaytestFeedbackVisible,
  playtestConsent,
  playtestCounts,
  playtestServerConfig,
  playtestUploadStatus,
  refreshPlaytestCounts,
  setPlaytestConsent,
  uploadPlaytestNow,
} from '../../lib/playtest-client';
import { discordSession } from '../../lib/discord-auth-client';
import { useUIStore } from '../../stores/ui-store';
import AppCard from '../shared/AppCard.vue';
import AppButton from '../shared/AppButton.vue';
import AppModal from '../shared/AppModal.vue';

/**
 * 「存档数据」分区里的实机测试卡（设计 §5 第 5 条）：参与开关 / 联系授权 / 待上传条数 /
 * 导出反馈包 / 立即上传 / 清空。正式发行（测试未开且未参与、本地也没数据）时整卡不渲染。
 */
const ui = useUIStore();
const busy = ref<'export' | 'upload' | 'clear' | null>(null);
const showClearConfirm = ref(false);

onMounted(() => void refreshPlaytestCounts());

const counts = computed(() => playtestCounts.value);
const hasLocalData = computed(() => (counts.value?.events ?? 0) + (counts.value?.reports ?? 0) > 0);
const visible = computed(() => isPlaytestFeedbackVisible() || hasLocalData.value);
const participating = computed(() => playtestConsent.value?.participate === true);
const contactable = computed(() => playtestConsent.value?.contactable === true);
const pending = computed(
  () => (counts.value?.pendingEvents ?? 0) + (counts.value?.pendingReports ?? 0),
);
const canUpload = computed(
  () => !!discordSession.value && playtestServerConfig.value?.enabled === true && pending.value > 0,
);
const endsAtText = computed(() => {
  const endsAt = playtestServerConfig.value?.endsAt;
  return endsAt ? new Date(endsAt).toLocaleString() : null;
});

function toggleParticipate(event: Event) {
  setPlaytestConsent((event.target as HTMLInputElement).checked, contactable.value);
}
function toggleContactable(event: Event) {
  setPlaytestConsent(participating.value, (event.target as HTMLInputElement).checked);
}

async function exportFile() {
  busy.value = 'export';
  try {
    const exported = await exportPlaytestFile();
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

async function clearAll() {
  busy.value = 'clear';
  showClearConfirm.value = false;
  await clearPlaytestData();
  busy.value = null;
  ui.toast('本地测试数据已清空', 'success');
}
</script>

<template>
  <AppCard v-if="visible" padding="md" class="playtest-card">
    <h4 class="playtest-title">实机测试</h4>
    <p class="text-muted text-sm">
      只记录耗时、用量、操作次数与报错摘要，不含 API Key、接口地址、提示词或模型回复。<template
        v-if="endsAtText"
        >测试于 {{ endsAtText }} 结束，</template
      >数据在测试结束后 30 天内删除。
    </p>

    <label class="toggle-label playtest-toggle">
      <input
        class="toggle-input"
        type="checkbox"
        :checked="participating"
        @change="toggleParticipate"
      />
      <span class="toggle-slider" aria-hidden="true" />
      <span class="text-sm">参与自动数据收集</span>
    </label>
    <label class="toggle-label playtest-toggle" :class="{ 'is-disabled': !participating }">
      <input
        class="toggle-input"
        type="checkbox"
        :checked="contactable"
        :disabled="!participating"
        @change="toggleContactable"
      />
      <span class="toggle-slider" aria-hidden="true" />
      <span class="text-sm">允许开发者通过 Discord 联系我</span>
    </label>

    <p v-if="counts" class="text-sm playtest-counts">
      本地 {{ counts.events }} 条指标、{{ counts.reports }} 条反馈，待上传 {{ pending }} 条
    </p>
    <p v-if="!discordSession" class="text-muted text-xs">
      未登录 Discord：数据只保存在本机，可导出文件发到测试频道。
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
        @click="exportFile"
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
        @click="showClearConfirm = true"
        >清空本地测试数据</AppButton
      >
    </div>

    <AppModal
      :open="showClearConfirm"
      title="清空本地测试数据"
      size="sm"
      @update:open="showClearConfirm = $event"
    >
      <p class="text-sm">
        将删除本机所有尚未导出或上传的指标与反馈。已上传到中心服的数据不受影响。
      </p>
      <template #footer
        ><AppButton variant="ghost" size="sm" @click="showClearConfirm = false">取消</AppButton
        ><AppButton variant="danger" size="sm" @click="clearAll">确认清空</AppButton></template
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
.playtest-actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--theme-spacing-sm);
}
</style>
