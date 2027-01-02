<script setup lang="ts">
import { computed } from 'vue';
import { ASSET_TYPE_AVATAR_CHAIN } from '@engine/assets/asset-resolve';
import { useDialoguePortrait } from '../../lib/dialogue-portrait';
import AssetMedia from '../shared/AssetMedia.vue';

const props = defineProps<{ name: string }>();
const portrait = useDialoguePortrait(() => props.name);
const initial = computed(() => Array.from(props.name)[0] ?? '?');
</script>

<template>
  <span class="dialogue-portrait" aria-hidden="true">
    <!-- 换档、换人或改绑时立刻撤下旧头像，异步加载期间只显示首字。 -->
    <AssetMedia
      v-if="portrait"
      :key="JSON.stringify([portrait.saveId, name, portrait.assetKey, portrait.assetId])"
      :name="name"
      :asset-key="portrait.assetKey"
      :asset-id="portrait.assetId"
      :type="ASSET_TYPE_AVATAR_CHAIN"
      >{{ initial }}</AssetMedia
    >
    <template v-else>{{ initial }}</template>
  </span>
</template>

<style scoped>
.dialogue-portrait {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  height: 100%;
  overflow: hidden;
  border-radius: 50%;
  background: color-mix(in srgb, var(--theme-primary) 10%, var(--theme-card-bg));
  color: var(--strong, var(--theme-primary));
  font: 600 1.125rem/1 var(--theme-font-title);
  user-select: none;
}
</style>
