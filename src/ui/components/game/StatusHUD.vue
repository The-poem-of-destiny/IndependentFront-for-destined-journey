<script setup lang="ts">
import type { FloorData } from '@engine/turn/floor-store';
import StatusOverview from './StatusOverview.vue';

defineProps<{ turnFloor?: FloorData; turnBusy?: boolean; turnUser?: string }>();
const emit = defineEmits<{ toolClick: [id: string] }>();
</script>

<template>
  <aside class="status-hud">
    <slot />
    <StatusOverview
      :turn-floor="turnFloor"
      :turn-busy="turnBusy"
      :turn-user="turnUser"
      @tool-click="emit('toolClick', $event)"
    >
      <template v-if="$slots.emblem" #emblem><slot name="emblem" /></template>
    </StatusOverview>
  </aside>
</template>

<style scoped>
.status-hud {
  /* 屏宽 25% —— 与左侧（工具栏 + 场景栏）对称，正文得到中间 50%
     内容整体放大 10%；zoom 只放大内容、不改已解析宽度，故宽度无需补偿 */
  zoom: 1.1;
  width: 25%;
  min-width: 240px;
  flex-shrink: 0;
  background: var(--theme-content-bg);
  border-left: 1px solid var(--theme-card-border);
  overflow-y: auto;
  display: flex;
  flex-direction: column;
}
</style>
