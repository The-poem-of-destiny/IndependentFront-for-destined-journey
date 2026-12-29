<script setup lang="ts">
import type { TurnControls } from '../../lib/use-turn-controls';
import { useLazyPanel } from '../../lib/view-loader';
import AppModal from './AppModal.vue';
import PanelLoadState from './PanelLoadState.vue';

const props = withDefaults(defineProps<{ open: boolean; turn?: TurnControls }>(), {
  turn: undefined,
});
const emit = defineEmits<{ close: [] }>();

// 存档管理器自带弹窗。模块就绪前先接管 Esc 和焦点，关闭后不让迟到的加载结果重开窗口。
const { component, failed, retry } = useLazyPanel(() => (props.open ? 'saves' : null), {
  saves: () => import('./SaveManager.vue'),
});
</script>

<template>
  <component :is="component" v-if="component" :turn="turn" @close-turn="emit('close')" />
  <AppModal
    v-else-if="open"
    open
    title="存档管理"
    size="xl"
    :closable="!turn?.busy.value"
    @close="emit('close')"
  >
    <PanelLoadState label="存档管理" :failed="failed" @retry="retry" />
  </AppModal>
</template>
