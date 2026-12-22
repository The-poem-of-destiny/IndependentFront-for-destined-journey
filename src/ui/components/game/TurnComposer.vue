<script setup lang="ts">
import { computed } from 'vue';
import { useNsfwText } from '@ui/composables/useNsfwText';
import { row } from '@engine/turn/actions/shared';
import type { TurnControls } from '@ui/lib/use-turn-controls';
import AppButton from '../shared/AppButton.vue';

const props = defineProps<{ session: TurnControls }>();
const filter = useNsfwText();
const {
  active,
  ready,
  busy,
  error,
  notice,
  refresh,
  selection,
  endpoints,
  endpointMissing,
  blocked,
  canLeave,
  rules,
  settings,
  draft,
  stale,
  recover,
  partialDraft,
  editableDraft,
  editor,
  generate,
  confirming,
  revise,
  gift,
  input,
  openTool,
  unsaved,
  openLibrary,
  library,
  creating,
} = props.session;
const qualityNote = computed(() => {
  const runtime = draft.value?.runtime ?? active.value?.data.runtime;
  if (runtime?.kind === 'local' || runtime?.correction) return '';
  const report = row(runtime?.report);
  if (typeof report.notice === 'string') return report.notice;
  const q = row(report.quality);
  if (typeof q.visible !== 'number' || typeof q.minimum !== 'number' || q.level === 'ok') return '';
  const label =
    q.level === 'suspected'
      ? '高度疑似路由降级'
      : q.level === 'short'
        ? '回复明显偏短'
        : '回复略短';
  return (
    label +
    ' · 有效正文 ' +
    q.visible +
    ' 字，要求至少 ' +
    q.minimum +
    ' 字。字数仅作提示，未自动重试。'
  );
});
</script>

<template>
  <div
    v-if="ready || (!library && !creating)"
    class="turn-composer"
    :class="{ unavailable: !ready }"
  >
    <div v-if="error" class="tools warning" role="alert">
      <h2 v-if="!ready">{{ rules ? '暂时无法打开存档' : '需要原卡资料' }}</h2>
      <span>{{ filter(error) }}</span>
      <AppButton
        v-if="!rules"
        size="sm"
        variant="primary"
        :disabled="!canLeave"
        @click="settings('content-pack')"
        >管理内容包</AppButton
      >
      <AppButton v-if="!ready" size="sm" :disabled="!canLeave" @click="openLibrary"
        >存档管理</AppButton
      >
      <AppButton size="sm" :disabled="busy" @click="refresh">重新读取</AppButton>
    </div>
    <p v-else-if="!ready && busy" role="status">正在读取原卡和存档…</p>
    <p v-if="notice" role="status">{{ filter(notice) }}</p>
    <p v-if="ready && qualityNote && !busy" role="status">{{ filter(qualityNote) }}</p>
    <template v-if="ready">
      <div v-if="draft" class="recovery">
        <strong>{{
          stale ? '其他版本的草稿，不能写入当前分支' : draft.data ? '尚未保存' : '未提交的回复'
        }}</strong>
        <p v-if="draft.input">原行动 · {{ filter(draft.input) }}</p>
        <p role="alert">{{ filter(draft.error) }}</p>
        <div class="tools">
          <AppButton v-if="!stale && draft.data" size="sm" :disabled="busy" @click="recover()"
            >重试保存</AppButton
          >
          <AppButton v-if="editableDraft" size="sm" :disabled="busy" @click="editor = true">{{
            partialDraft ? '手动补全' : '检查并修正'
          }}</AppButton>
          <AppButton v-else size="sm" :disabled="busy" @click="editor = true">查看草稿</AppButton>
          <AppButton
            v-if="!stale && !draft.data"
            size="sm"
            :disabled="busy"
            @click="generate('next', true)"
            >重新生成</AppButton
          >
          <AppButton size="sm" variant="ghost" :disabled="busy" @click="confirming = true"
            >丢弃草稿</AppButton
          >
        </div>
      </div>
      <p v-if="gift && !draft" role="status">
        赠礼 · {{ filter(gift.item) }} × {{ gift.quantity }} →
        {{ filter(gift.recipient) }}。赠礼结果由剧情决定，行动可继续编辑。
      </p>
      <div class="tools connection">
        <select v-model="selection" aria-label="对话连接" :disabled="busy">
          <option value="">{{ endpoints[0]?.defaultModel || '尚未设置对话 API' }}</option>
          <option v-if="endpointMissing" :value="selection" disabled>原连接已失效</option>
          <option v-for="ep in endpoints" :key="ep.id" :value="ep.id">
            {{ ep.name }} · {{ ep.defaultModel }}
          </option>
        </select>
        <AppButton
          v-if="!endpoints.length || endpointMissing"
          size="sm"
          :disabled="!canLeave"
          @click="settings('api')"
          >配置 API</AppButton
        >
        <AppButton
          v-if="revise"
          variant="ghost"
          size="sm"
          :disabled="busy"
          @click="
            revise = false;
            input = '';
            gift = undefined;
          "
          >取消编辑</AppButton
        >
        <AppButton v-else size="sm" variant="ghost" :disabled="blocked" @click="openTool('journal')"
          >场外讨论</AppButton
        >
      </div>
    </template>
    <div v-else-if="draft && unsaved" class="recovery">
      <p role="alert">还有未保存的回复。请重新读取内容包，或先复制回复再丢弃。</p>
      <div class="tools">
        <AppButton size="sm" :disabled="busy" @click="editor = true">查看草稿</AppButton>
        <AppButton variant="danger" size="sm" :disabled="busy" @click="confirming = true"
          >丢弃草稿</AppButton
        >
      </div>
    </div>
  </div>
</template>

<style scoped>
.turn-composer {
  flex: none;
  min-width: 0;
  max-height: 34vh;
  overflow-y: auto;
  overscroll-behavior: contain;
  color: var(--theme-text-secondary);
  font-size: 0.8125rem;
  padding: var(--theme-spacing-xs) var(--theme-spacing-md);
}
.tools {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--theme-spacing-xs);
}
.turn-composer.unavailable {
  width: 100%;
  max-height: 100%;
  padding: var(--theme-spacing-xl);
  background: var(--theme-card-bg);
  border: 1px solid var(--theme-card-border);
  border-radius: var(--theme-radius-lg);
}
.unavailable .tools {
  justify-content: center;
  gap: var(--theme-spacing-sm);
}
.unavailable h2,
.unavailable .warning span {
  flex-basis: 100%;
  line-height: 1.6;
}
.unavailable h2 {
  margin: 0;
  color: var(--theme-text-primary);
  font: 600 1.125rem var(--theme-font-title);
}
.unavailable .warning span {
  margin-bottom: var(--theme-spacing-sm);
  color: var(--theme-text-secondary);
}
.unavailable :deep(button) {
  min-height: 2.75rem;
}
.connection {
  flex-wrap: nowrap;
}
.connection select {
  flex: 1;
  min-width: 0;
  margin-right: auto;
  max-width: 17rem;
  padding: var(--theme-spacing-xs) var(--theme-spacing-sm);
  text-overflow: ellipsis;
  color: var(--theme-text-secondary);
  font: inherit;
  background: var(--theme-card-bg);
  border: 1px solid var(--theme-card-border);
  border-radius: var(--theme-radius-sm);
}
.connection :deep(button),
.connection select {
  min-height: 2.25rem;
}
@media (max-width: 899px) {
  .connection :deep(button),
  .connection select {
    min-height: 2.75rem;
  }
}
.warning,
p {
  overflow-wrap: anywhere;
  margin: 0;
  line-height: 1.6;
}
.warning,
[role='alert'] {
  color: var(--theme-warning);
}
.recovery {
  padding: var(--theme-spacing-sm);
  border: 1px solid var(--theme-card-border);
  border-radius: var(--theme-radius-md);
  background: var(--theme-card-bg);
}
.recovery p {
  overflow: auto;
  max-height: 10vh;
}
</style>
