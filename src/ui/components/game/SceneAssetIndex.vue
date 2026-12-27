<script setup lang="ts">
import { qualityVar } from '../../lib/quality-colors';
import type { SceneAsset } from '../../lib/turn-overview';

defineProps<{
  total: number;
  categories: { type: string; count?: number }[];
  visible: SceneAsset[];
  hidden: SceneAsset[];
  selected?: string;
}>();
const query = defineModel<string>('query', { required: true });
const category = defineModel<string>('category', { required: true });
const showHidden = defineModel<boolean>('showHidden', { required: true });
const emit = defineEmits<{ pick: [id: string] }>();
</script>

<template>
  <div class="asset-index">
    <div class="asset-filters">
      <label class="asset-search">
        <i class="fa-solid fa-magnifying-glass" aria-hidden="true" />
        <input v-model="query" type="search" aria-label="搜索资产" placeholder="名称、类型或标签" />
      </label>
      <select v-if="categories.length" v-model="category" aria-label="资产类型">
        <option value="">全部类型 ({{ total }})</option>
        <option v-for="entry in categories" :key="entry.type" :value="entry.type">
          {{ entry.type }} ({{ entry.count }})
        </option>
      </select>
    </div>
    <div v-if="!visible.length && !hidden.length" class="asset-no-match">
      没有匹配的资产
      <button
        type="button"
        @click="
          query = '';
          category = '';
        "
      >
        清除筛选
      </button>
    </div>
    <div v-else class="scene-asset-list">
      <template v-for="(group, i) in [visible, hidden]" :key="i">
        <button
          v-if="i && group.length"
          type="button"
          class="asset-hidden"
          :aria-expanded="showHidden"
          @click="showHidden = !showHidden"
        >
          <i
            class="fa-solid"
            :class="showHidden ? 'fa-chevron-down' : 'fa-chevron-right'"
            aria-hidden="true"
          />
          已隐藏（{{ group.length }}）
        </button>
        <template v-if="!i || showHidden">
          <div v-for="asset in group" :key="asset.id" class="asset-entry">
            <button
              type="button"
              class="asset-summary"
              :aria-expanded="$slots.default ? selected === asset.id : undefined"
              :aria-pressed="!$slots.default ? selected === asset.id : undefined"
              @click="emit('pick', asset.id)"
            >
              <span class="asset-heading">
                <i
                  class="quality-mark"
                  :style="{ color: qualityVar(asset.quality) }"
                  aria-hidden="true"
                />
                <strong>{{ asset.name }}</strong>
                <i
                  v-if="$slots.default"
                  class="fa-solid"
                  :class="selected === asset.id ? 'fa-chevron-up' : 'fa-chevron-down'"
                  aria-hidden="true"
                />
              </span>
              <span class="asset-kind">
                <span v-if="asset.quality">{{ asset.quality }}</span>
                <span>{{ asset.type || '未分类' }}</span>
                <span v-if="asset.contents.length" class="asset-count"
                  >内部 {{ asset.contents.length }}</span
                >
              </span>
              <span v-if="asset.location" class="asset-location">
                <i class="fa-solid fa-location-dot" aria-hidden="true" />
                {{ asset.location }}
              </span>
              <span v-if="asset.tags.length" class="asset-tags">{{ asset.tags.join(' · ') }}</span>
            </button>
            <slot v-if="selected === asset.id" />
          </div>
        </template>
      </template>
    </div>
  </div>
</template>

<style scoped>
.asset-index {
  font-size: 0.75rem;
  line-height: 1.55;
  overflow-wrap: anywhere;
  color: var(--theme-text-secondary);
}
.asset-filters {
  display: grid;
  gap: var(--theme-spacing-xs);
  margin-bottom: var(--theme-spacing-sm);
  grid-template-columns: minmax(0, 1fr);
}
.asset-search,
select {
  display: flex;
  align-items: center;
  gap: var(--theme-spacing-sm);
  min-height: 2rem;
  padding-inline: var(--theme-spacing-sm);
  color: var(--theme-text-primary);
  background: var(--theme-card-bg);
  border: 1px solid var(--theme-card-border);
  border-radius: var(--theme-radius-sm);
  min-width: 0;
  font: inherit;
}
.asset-search:focus-within {
  border-color: var(--theme-primary);
}
.asset-search input {
  padding: var(--theme-spacing-xs) 0;
  background: transparent;
  color: inherit;
  border: 0;
  outline: none;
  min-width: 0;
  width: 100%;
  font: inherit;
}
.asset-search input::placeholder {
  color: var(--theme-text-muted);
}
.scene-asset-list,
.asset-no-match {
  background: color-mix(in srgb, var(--theme-card-bg) 88%, transparent);
  border: 1px solid var(--theme-card-border);
  border-radius: var(--theme-radius-md);
}
.asset-entry + .asset-entry,
.asset-entry + .asset-hidden {
  border-top: 1px solid var(--theme-card-border);
}
button {
  padding: var(--theme-spacing-sm);
  border: 0;
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: start;
  cursor: pointer;
}
.asset-no-match {
  padding: var(--theme-spacing-sm);
  text-align: center;
}
.asset-no-match button {
  text-decoration: underline;
}
.asset-summary,
.asset-hidden {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  width: 100%;
  gap: var(--theme-spacing-xs);
}
.asset-hidden {
  display: flex;
  align-items: center;
}
button:is(:hover, :focus-visible, [aria-expanded='true'], [aria-pressed='true']) {
  background: var(--theme-primary-bg);
}
.asset-heading,
.asset-kind,
.asset-location {
  display: flex;
  align-items: center;
  gap: var(--theme-spacing-sm);
}
.asset-heading {
  font: 600 0.875rem/1.45 var(--theme-font-title);
  color: var(--theme-text-primary);
}
.asset-heading strong {
  flex: 1;
}
.fa-solid,
.asset-count {
  color: color-mix(in srgb, var(--theme-primary) 56%, var(--theme-text-primary));
  font-size: 0.6875rem;
}
.asset-kind {
  flex-wrap: wrap;
  row-gap: 0;
}
.asset-count {
  margin-inline-start: auto;
}
.quality-mark {
  flex: none;
  width: 0.45em;
  height: 0.45em;
  background: currentColor;
  transform: rotate(45deg);
}
.asset-tags {
  color: var(--theme-text-muted);
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
</style>
