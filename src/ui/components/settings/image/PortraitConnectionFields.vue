<script setup lang="ts">
import type { usePortraitApi } from '../../../composables/usePortraitApi';
import { useSettingsStore } from '../../../stores/settings-store';
import AppButton from '../../shared/AppButton.vue';

defineProps<{ settingsMode?: boolean }>();
const api = defineModel<ReturnType<typeof usePortraitApi>>('api', { required: true });
const settings = useSettingsStore();
</script>

<template>
  <div class="portrait-fields">
    <template v-if="settingsMode">
      <label
        >用途
        <select v-model="api.draft.editing">
          <option :value="false">文字生成</option>
          <option :value="true">图生图修图</option>
        </select>
      </label>
      <label v-if="!api.draft.editing"
        >默认生图 API
        <select v-model="api.provider">
          <option value="novelai">NovelAI</option>
          <option value="openai">ChatGPT · OpenAI</option>
        </select>
      </label>
      <label v-else class="row">
        <input v-model="api.separateEditor" type="checkbox" />单独配置修图 API
      </label>
    </template>
    <small v-if="api.draft.editing && !api.separateEditor">与 OpenAI 生图共用连接。</small>
    <label v-if="api.options.length || api.id">
      {{ api.useNai ? 'NovelAI' : api.draft.editing ? '修图' : 'OpenAI' }} 连接
      <select :value="api.id" @change="api.select(($event.target as HTMLSelectElement).value)">
        <option value="">{{ settingsMode ? '新增连接' : '新增或临时使用' }}</option>
        <option v-if="api.id && !api.saved" :value="api.id" disabled>原连接已失效</option>
        <option v-for="item in api.options" :key="item.id" :value="item.id">{{ item.name }}</option>
      </select>
    </label>
    <small v-if="!api.available">
      当前网页未开放转发，无法直连 NovelAI。请选 OpenAI 兼容接口或使用本地版。
    </small>
    <div v-if="api.saved" class="row">
      <small>已保存到本机 · {{ api.saved.baseUrl }}</small>
      <AppButton type="button" size="sm" variant="ghost" @click="api.remove">删除连接</AppButton>
    </div>
    <template v-else-if="!api.id && api.available">
      <label v-if="api.useNai"
        >NovelAI 令牌<input
          v-model="api.draft.token"
          type="password"
          autocomplete="off"
          placeholder="Persistent token"
      /></label>
      <template v-else>
        <label
          >API 基址<input
            v-model="api.input.baseUrl"
            type="url"
            spellcheck="false"
            @input="api.input.apiKey = ''"
        /></label>
        <div class="pair">
          <label>模型<input v-model="api.input.model" spellcheck="false" /></label>
          <label
            >API 密钥<input v-model="api.input.apiKey" type="password" autocomplete="off"
          /></label>
        </div>
      </template>
      <div class="row">
        <AppButton
          type="button"
          size="sm"
          :disabled="!api.configured"
          :loading="api.pending"
          @click="api.save"
          >保存到本机</AppButton
        >
        <small>{{
          settingsMode ? '保存后，新档自动使用。' : '保存后新档自动使用，不保存则仅本次有效。'
        }}</small>
      </div>
    </template>
    <small v-if="api.useNai && api.available"
      >{{ settings.settings.imageNovelai.model }} · 832 × 1216 ·
      {{ settings.settings.imageSteps }} 步</small
    >
    <small v-if="api.error" role="alert">{{ api.error }}</small>
  </div>
</template>

<style scoped>
.portrait-fields,
label {
  display: flex;
  flex-direction: column;
  gap: var(--theme-spacing-sm);
  min-width: 0;
  font-size: 0.85rem;
  color: var(--theme-text-secondary);
  overflow-wrap: anywhere;
}
.portrait-fields {
  padding-block: var(--theme-spacing-sm);
}
.row {
  display: flex;
  flex-direction: row;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--theme-spacing-sm);
}
.pair {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--theme-spacing-md);
}
input:not([type='checkbox']),
select {
  box-sizing: border-box;
  width: 100%;
  min-width: 0;
  min-height: 36px;
  padding: var(--theme-spacing-sm);
  background: var(--theme-content-bg);
  color: var(--theme-text-primary);
  border: 1px solid var(--theme-card-border);
  border-radius: var(--theme-radius-sm);
  font: inherit;
  font-size: 0.95rem;
}
small {
  font-size: inherit;
}
[role='alert'] {
  color: var(--theme-error);
}
</style>
