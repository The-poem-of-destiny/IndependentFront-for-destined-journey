<script setup lang="ts">
import { ref, onScopeDispose } from 'vue';
import AppButton from './AppButton.vue';
import { useUIStore } from '../../stores/ui-store';
const props = defineProps<{ saveId: string; disabled?: boolean }>();
const emit = defineEmits<{ busy: [boolean] }>();
const ui = useUIStore();
const busy = ref(false);
let disposed = false;
onScopeDispose(() => {
  disposed = true;
});
async function downloadImages() {
  if (busy.value || props.disabled) return;
  busy.value = true;
  emit('busy', true);
  const id = props.saveId;
  try {
    const { floorImageZip } = await import('../../lib/floor-image-zip');
    const blob = await floorImageZip(id);
    if (disposed || id !== props.saveId) return;
    const url = URL.createObjectURL(blob);
    try {
      const link = document.createElement('a');
      link.href = url;
      link.download = 'pod-if-images-' + Date.now() + '.zip';
      link.click();
    } finally {
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
  } catch (error) {
    if (!disposed)
      ui.toast(error instanceof Error ? error.message : '导出本存档插画失败。', 'error');
  } finally {
    busy.value = false;
    emit('busy', false);
  }
}
</script>
<template>
  <AppButton
    variant="ghost"
    size="sm"
    title="ZIP 内含场景描述、提示词、模型和种子。只分享图片时请先解压并检查文件。"
    :loading="busy"
    :disabled="disabled || busy"
    @click="downloadImages"
    >导出本存档插画 ZIP</AppButton
  >
</template>
