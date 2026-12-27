<script setup lang="ts">
import { computed, ref } from 'vue';
import { useCreateStore } from '../../stores/create-store';
import AppButton from '../shared/AppButton.vue';
import AppModal from '../shared/AppModal.vue';
import WorkshopPage from '../workshop/WorkshopPage.vue';

const emit = defineEmits<{ close: [] }>();
const store = useCreateStore();
const busy = ref(false);
const available = computed(
  () =>
    new Set(
      store.workshopOptions
        .filter((option) => option.entryUids.length > 0 || option.hasRules)
        .map((option) => option.projectId),
    ),
);

function selected(id: string): boolean {
  return store.selectedWorkshopCoreProjectId === id || store.enabledWorkshopProjectIds.has(id);
}

function toggle(id: string) {
  if (!available.value.has(id)) return;
  if (store.workshopSystemOptions.some((option) => option.projectId === id)) {
    store.selectWorkshopCore(store.selectedWorkshopCoreProjectId === id ? null : id);
  } else {
    store.toggleWorkshopProject(id);
  }
}
</script>

<template>
  <AppModal open title="创意工坊" size="xl" :closable="!busy" @close="emit('close')">
    <p class="scope-note">
      启用选择仅用于此新档。设为核心会替换当前核心，更新或卸载会影响所有使用该项目的存档。
    </p>
    <WorkshopPage embedded @busy="busy = $event" @changed="store.refreshWorkshopOptions()">
      <template #selection="{ project }">
        <AppButton
          size="sm"
          :variant="selected(project.id) ? 'primary' : 'secondary'"
          :disabled="busy || !available.has(project.id)"
          :aria-pressed="selected(project.id)"
          :aria-label="
            project.name + (project.tags.includes('系统') ? ' · 设为核心' : ' · 新档启用')
          "
          @click="toggle(project.id)"
        >
          <template v-if="!available.has(project.id)">{{
            store.coreCatalogStatus === 'loaded' ? '无可用内容' : '目录未就绪'
          }}</template>
          <template v-else-if="project.tags.includes('系统')">{{
            selected(project.id) ? '已选为核心' : '设为核心'
          }}</template>
          <template v-else>{{ selected(project.id) ? '已启用' : '新档启用' }}</template>
        </AppButton>
      </template>
    </WorkshopPage>
    <template #footer>
      <AppButton variant="primary" :disabled="busy" @click="emit('close')">返回建档</AppButton>
    </template>
  </AppModal>
</template>

<style scoped>
.scope-note {
  margin: 0 0 var(--theme-spacing-md);
  font-size: 0.875rem;
  line-height: 1.6;
  color: var(--theme-text-secondary);
}
</style>
