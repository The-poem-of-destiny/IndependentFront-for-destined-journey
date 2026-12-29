<script setup lang="ts">
import { useLazyPanel } from '../../lib/view-loader';
import type { TurnControls } from '../../lib/use-turn-controls';
import AppModal from '../shared/AppModal.vue';
import PanelLoadState from '../shared/PanelLoadState.vue';

const props = defineProps<{ active: string | null; session: TurnControls }>();
const emit = defineEmits<{ close: [] }>();

// 只复用带标准页头的工具。变量修改器自带关闭控件，继续使用自己的通栏外壳。
const titles = {
  items: '背包 / 装备 / 技能',
  characters: '角色列表',
  quests: '任务',
  plot: '剧情规划',
  memory: '记忆',
  snapshots: '快照',
  gallery: 'CG 图鉴',
  map: '地图',
  calendar: '日历',
  debug: '调试 & 导出',
};
const {
  key: tool,
  component: panel,
  failed,
  retry,
} = useLazyPanel<keyof typeof titles>(() => props.active, {
  items: () => import('./ItemsPanel.vue'),
  characters: () => import('./CharacterListPanel.vue'),
  quests: () => import('./QuestsPanel.vue'),
  plot: () => import('./PlotPanel.vue'),
  memory: () => import('./MemoryPanel.vue'),
  snapshots: () => import('./SnapshotPanel.vue'),
  gallery: () => import('./CgGalleryPanel.vue'),
  map: () => import('./MapPanel.vue'),
  calendar: () => import('./CalendarPanel.vue'),
  debug: () => import('./DebugPanel.vue'),
});
</script>

<template>
  <AppModal
    :open="tool !== null"
    :title="tool ? titles[tool] : undefined"
    :size="tool === 'snapshots' ? 'md' : 'xxl'"
    @close="emit('close')"
  >
    <template v-if="tool">
      <component :is="panel" v-if="panel" v-bind="tool === 'memory' ? { session } : {}" />
      <PanelLoadState v-else :label="titles[tool]" :failed="failed" @retry="retry" />
    </template>
  </AppModal>
</template>
