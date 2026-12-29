<script setup lang="ts">
import AppButton from './AppButton.vue';

defineProps<{ label: string; failed: boolean }>();
const emit = defineEmits<{ retry: [] }>();

function retry(event: MouseEvent) {
  // 重试会立即卸载按钮。先把键盘焦点交还给仍挂载的弹窗或分区，避免跳回页首。
  const button = event.currentTarget as HTMLElement;
  button.closest<HTMLElement>('[tabindex="-1"]')?.focus({ preventScroll: true });
  emit('retry');
}
</script>

<template>
  <div v-if="failed" role="alert">
    {{ label }}加载失败。
    <AppButton size="sm" @click="retry">重试</AppButton>
  </div>
  <p v-else role="status">正在加载{{ label }}…</p>
</template>
