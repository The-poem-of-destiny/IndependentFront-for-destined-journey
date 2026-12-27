<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useFloorUI } from '../../lib/floor-ui';
import type { SceneAsset } from '../../lib/turn-overview';
import AppModal from '../shared/AppModal.vue';
import SceneAssetIndex from './SceneAssetIndex.vue';
import SceneAssetDetail from './SceneAssetDetail.vue';

const props = defineProps<{ assets: SceneAsset[]; busy?: boolean }>();
const floor = useFloorUI();
const query = ref('');
const category = ref('');
const showHidden = ref(false);
const expanded = ref<string>();
const manager = ref(false);
const mobileDetail = ref(false);

const categories = computed(() => {
  const counts = new Map<string, number>();
  for (const { type } of props.assets) {
    if (type) counts.set(type, (counts.get(type) ?? 0) + 1);
  }
  return [...counts.keys()].sort().map((type) => ({ type, count: counts.get(type) }));
});
watch(categories, (list) => {
  if (!list.some((entry) => entry.type === category.value)) category.value = '';
});

const matches = computed(() => {
  const needle = query.value.trim().toLowerCase();
  return props.assets.filter(
    (asset) =>
      (!category.value || asset.type === category.value) &&
      (!needle || [asset.name, asset.type, ...asset.tags].join(' ').toLowerCase().includes(needle)),
  );
});
const visible = computed(() => matches.value.filter((asset) => !asset.hidden));
const hidden = computed(() => matches.value.filter((asset) => asset.hidden));
const rows = computed(() =>
  showHidden.value ? [...visible.value, ...hidden.value] : visible.value,
);
const selected = computed(
  () =>
    rows.value.find((asset) => asset.id === expanded.value) ??
    (manager.value ? rows.value[0] : undefined),
);

watch(rows, (list) => {
  if (!list.some((asset) => asset.id === expanded.value)) {
    expanded.value = undefined;
    mobileDetail.value = false;
  }
  if (!hidden.value.length) showHidden.value = false;
});
watch(
  () => floor?.floorId,
  () => {
    // 切换楼层不能自动展开新楼层中隐藏的条目。
    showHidden.value = false;
  },
);

function pick(id: string) {
  if (window.matchMedia?.('(max-width: 720px)').matches) {
    expanded.value = id;
    mobileDetail.value = true;
  } else {
    expanded.value = !manager.value && id === expanded.value ? undefined : id;
  }
}

const index = computed(() => ({
  categories: categories.value,
  total: props.assets.length,
  visible: visible.value,
  hidden: hidden.value,
  selected: selected.value?.id,
  onPick: pick,
}));
</script>

<template>
  <div class="asset-bar">
    <span>持有资产 ({{ assets.length }})</span>
    <button type="button" class="asset-manage" @click="manager = true">
      <i class="fa-solid fa-expand" aria-hidden="true" /> 资产管理
    </button>
  </div>
  <SceneAssetIndex
    v-bind="index"
    v-model:query="query"
    v-model:category="category"
    v-model:show-hidden="showHidden"
  >
    <SceneAssetDetail v-if="selected && !mobileDetail && !manager" :asset="selected" :busy="busy" />
  </SceneAssetIndex>

  <AppModal v-if="manager" open title="资产管理" size="xl" @close="manager = false">
    <div class="asset-workspace">
      <SceneAssetIndex
        v-bind="index"
        v-model:query="query"
        v-model:category="category"
        v-model:show-hidden="showHidden"
      />
      <div :key="selected?.id" class="asset-inspector">
        <SceneAssetDetail v-if="selected && !mobileDetail" :asset="selected" :busy="busy" full />
        <span v-else>选择资产查看详情</span>
      </div>
    </div>
  </AppModal>
  <AppModal
    v-if="mobileDetail && selected"
    open
    title="资产详情"
    size="md"
    @close="
      mobileDetail = false;
      expanded = undefined;
    "
  >
    <SceneAssetDetail :asset="selected" :busy="busy" full />
  </AppModal>
</template>

<style scoped>
.asset-bar {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: var(--theme-spacing-xs);
  margin-bottom: var(--theme-spacing-sm);
  font-size: 0.75rem;
  color: var(--theme-text-secondary);
}
.asset-manage {
  cursor: pointer;
  border: 0;
  background: transparent;
  font: inherit;
  color: var(--theme-text-primary);
  padding: var(--theme-spacing-xs) 0;
}
.asset-manage:hover {
  text-decoration: underline;
}
.asset-workspace {
  display: grid;
  grid-template-columns: minmax(14rem, 34%) minmax(0, 1fr);
  gap: var(--theme-spacing-lg);
  height: min(64dvh, 40rem);
}
.asset-workspace > * {
  min-width: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
}
.asset-inspector {
  color: var(--theme-text-secondary);
}
@media (max-width: 720px) {
  .asset-workspace {
    grid-template-columns: minmax(0, 1fr);
  }
  .asset-inspector {
    display: none;
  }
  .asset-manage {
    display: none;
  }
}
</style>
