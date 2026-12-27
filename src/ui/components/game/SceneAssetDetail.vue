<script setup lang="ts">
import { computed, ref, shallowRef } from 'vue';
import { useNsfwText } from '../../composables/useNsfwText';
import { useFloorUI } from '../../lib/floor-ui';
import { useUIStore } from '../../stores/ui-store';
import { confirmDialog } from '../../lib/confirm-dialog';
import { changeSceneAsset, type AssetChange } from '../../lib/scene-asset-edit';
import type { SceneAsset } from '../../lib/turn-overview';
import SceneAssetEditor from './SceneAssetEditor.vue';

const props = defineProps<{ asset: SceneAsset; busy?: boolean; full?: boolean }>();
const floor = useFloorUI();
const ui = floor && useUIStore();
const filter = useNsfwText();
const pending = ref(false);
const error = ref('');
const locked = computed(() => !floor || floor.blocked || props.busy || pending.value);
const editing = shallowRef<ReturnType<typeof begin>>();
function begin() {
  return { saveId: floor?.saveId, floorId: floor?.floorId, asset: props.asset };
}
function edit() {
  error.value = '';
  editing.value = begin();
}

async function commit(change: AssetChange) {
  if (!floor || locked.value) return;
  const start = editing.value ?? begin();
  const asset = start.asset;
  const label = {
    edit: '编辑资产',
    hide: asset.hidden ? '取消隐藏资产' : '隐藏资产',
    delete: '删除资产',
  }[change.kind];
  pending.value = true;
  error.value = '';
  try {
    if (
      change.kind === 'delete' &&
      !(await confirmDialog({
        title: label,
        message: `确定删除「${asset.name}」及其内部资产吗？`,
        confirmLabel: '删除',
        danger: true,
      }))
    )
      return;
    if (
      floor.saveId !== start.saveId ||
      floor.floorId !== start.floorId ||
      props.asset.id !== asset.id
    )
      throw new Error('当前楼层已变化，请重新打开资产');
    await floor.edit(label, changeSceneAsset(asset, change, filter));
    if (floor.floorId === start.floorId) throw new Error('没有保存新的改动');
    editing.value = undefined;
    ui?.toast(label + '成功', 'success');
  } catch (err) {
    error.value = err instanceof Error ? err.message : '资产保存失败，请重试';
    if (!editing.value) ui?.toast(error.value, 'error');
  } finally {
    pending.value = false;
  }
}
</script>

<template>
  <div class="asset-detail" :class="{ full }">
    <h4 v-if="full">{{ asset.name }}</h4>
    <div v-if="floor" class="asset-tools">
      <button type="button" :disabled="locked" @click="edit">编辑</button>
      <button type="button" :disabled="locked" @click="commit({ kind: 'hide' })">
        {{ asset.hidden ? '取消隐藏' : '隐藏' }}
      </button>
      <button
        type="button"
        :disabled="locked"
        class="asset-remove"
        @click="commit({ kind: 'delete' })"
      >
        删除
      </button>
    </div>
    <dl>
      <template v-if="full">
        <div v-if="asset.quality">
          <dt>品质</dt>
          <dd>{{ asset.quality }}</dd>
        </div>
        <div>
          <dt>类型</dt>
          <dd>{{ asset.type || '未分类' }}</dd>
        </div>
        <div v-if="asset.location">
          <dt>位置</dt>
          <dd>{{ asset.location }}</dd>
        </div>
      </template>
      <div>
        <dt>结算</dt>
        <dd>{{ asset.settlement || '—' }}</dd>
      </div>
      <div v-if="asset.space">
        <dt>总空间</dt>
        <dd>{{ asset.space }}</dd>
      </div>
      <div v-if="asset.tags.length">
        <dt>标签</dt>
        <dd>{{ asset.tags.join(' · ') }}</dd>
      </div>
      <div v-if="asset.description">
        <dt>描述</dt>
        <dd>{{ asset.description }}</dd>
      </div>
    </dl>
    <template v-if="asset.contents.length">
      <strong class="asset-contents">内部资产 ({{ asset.contents.length }})</strong>
      <template v-for="inside in asset.contents" :key="inside.id">
        <details
          v-if="
            inside.quality ||
            inside.space ||
            inside.description ||
            inside.tags.length ||
            inside.effects.length
          "
          :open="full"
        >
          <summary>
            {{ inside.name }}
            <span v-if="inside.quantity != null">× {{ inside.quantity }}</span>
          </summary>
          <dl>
            <div v-if="inside.quality">
              <dt>品质</dt>
              <dd>{{ inside.quality }}</dd>
            </div>
            <div v-if="inside.space">
              <dt>总占用空间</dt>
              <dd>{{ inside.space }}</dd>
            </div>
            <div v-if="inside.tags.length">
              <dt>标签</dt>
              <dd>{{ inside.tags.join(' · ') }}</dd>
            </div>
            <div v-if="inside.description">
              <dt>描述</dt>
              <dd>{{ inside.description }}</dd>
            </div>
            <div v-for="([key, value], i) in inside.effects" :key="i">
              <dt>{{ key }}</dt>
              <dd>{{ value }}</dd>
            </div>
          </dl>
        </details>
        <div v-else class="asset-plain">
          {{ inside.name }}
          <span v-if="inside.quantity != null">× {{ inside.quantity }}</span>
        </div>
      </template>
    </template>
    <SceneAssetEditor
      v-if="editing"
      :asset="editing.asset"
      :busy="pending"
      :blocked="locked"
      :error="error"
      @save="commit({ kind: 'edit', draft: $event })"
      @close="editing = undefined"
    />
  </div>
</template>

<style scoped>
.asset-detail {
  --asset-accent: color-mix(in srgb, var(--theme-primary) 56%, var(--theme-text-primary));
  padding: var(--theme-spacing-sm);
  line-height: 1.6;
  color: var(--theme-text-secondary);
  overflow-wrap: anywhere;
}
.full {
  font-size: 0.875rem;
  padding: var(--theme-spacing-xs);
}
h4 {
  font: 600 1.2rem/1.5 var(--theme-font-title);
  color: var(--theme-text-primary);
  margin: 0 0 var(--theme-spacing-sm);
}
.asset-tools {
  display: flex;
  flex-wrap: wrap;
  gap: var(--theme-spacing-xs);
  padding-bottom: var(--theme-spacing-sm);
}
.asset-tools button {
  padding: var(--theme-spacing-xs) var(--theme-spacing-sm);
  min-height: 2rem;
  font: inherit;
  color: var(--theme-text-primary);
  background: var(--theme-surface-muted);
  border-radius: var(--theme-radius-sm);
  border: 1px solid var(--theme-card-border);
  cursor: pointer;
}
.asset-tools button:enabled:hover {
  background: var(--theme-primary-bg);
  border-color: var(--asset-accent);
}
.asset-tools button:disabled {
  opacity: 0.55;
  cursor: default;
}
.asset-tools .asset-remove {
  margin-inline-start: auto;
  color: color-mix(in srgb, var(--theme-error) 76%, var(--theme-text-primary));
}
dl,
dd {
  margin: 0;
}
dl > div {
  display: flex;
  gap: var(--theme-spacing-sm);
}
dl > div + div {
  margin-top: var(--theme-spacing-xs);
}
dt {
  flex: none;
  max-width: 32%;
  color: var(--theme-text-muted);
}
dd {
  min-width: 0;
  white-space: pre-line;
}
.full dt {
  width: 5em;
}
.full dl > div + div {
  margin-top: var(--theme-spacing-sm);
}
.asset-contents {
  display: block;
  color: var(--asset-accent);
  margin-top: var(--theme-spacing-sm);
  padding-top: var(--theme-spacing-sm);
  border-top: 1px dashed var(--theme-card-border);
}
summary,
.asset-plain {
  padding-block: var(--theme-spacing-xs);
  color: var(--theme-text-primary);
  font-variant-numeric: tabular-nums;
}
summary {
  cursor: pointer;
}
summary::marker {
  color: var(--asset-accent);
}
.full details,
.full .asset-plain {
  margin-top: var(--theme-spacing-sm);
  padding: var(--theme-spacing-sm) var(--theme-spacing-md);
  background: var(--theme-surface-muted);
  border-radius: var(--theme-radius-md);
}
</style>
