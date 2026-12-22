<script setup lang="ts">
/**
 * 已安装社区扩展的启用设置 —— 扩展管理页独占的控制面。
 *
 * 按存档保存选中的工坊资料，和角色创建时的额外资料使用同一条文本通道。
 */
import { computed, onMounted, ref } from 'vue';
import type { WorldBook } from '@engine/types/types';
import { WORKSHOP_PARTITION } from '@engine/workshop/workshop-types';
import { usePluginStore } from '../../stores/plugin-store';
import { useWorkshopStore } from '../../stores/workshop-store';
import { useWorldBookStore } from '../../stores/worldbook-store';
import {
  applyWorkshopSelection,
  buildWorkshopEnableOptions,
  selectedWorkshopProjectIds,
} from '../../lib/workshop-enable';
import WorkshopEnableList from '../shared/WorkshopEnableList.vue';
import { WORKSHOP_LOCKED } from './workshop-lock';

const plugins = usePluginStore();
const workshop = useWorkshopStore();
const worldbooks = useWorldBookStore();

const selectedSaveId = ref('');
const loading = ref(true);
const saving = ref(false);
const errorMsg = ref('');

const savesByRecent = computed(() => plugins.floorSaves);
const selectedSave = computed(
  () => savesByRecent.value.find((save) => save.saveId === selectedSaveId.value) ?? null,
);
const options = computed(() =>
  buildWorkshopEnableOptions(workshop.projects, worldbooks.books as unknown as WorldBook[]),
);
const tokens = computed<string[]>(
  () => selectedSave.value?.workshopEntries.map((entry) => entry.uid) ?? [],
);
const selectedIds = computed(() => selectedWorkshopProjectIds(options.value, tokens.value));
/** 空态（W-02）：工坊锁定时不把人引向那张进不去的卡片 */
const emptyText = WORKSHOP_LOCKED
  ? '尚未安装社区扩展。创意工坊暂未开放，目前无法安装新的社区扩展。'
  : '尚未安装社区扩展 —— 可进入创意工坊浏览并安装';

function chooseDefaultSave() {
  if (selectedSave.value) return;
  selectedSaveId.value =
    plugins.activeFloorId &&
    savesByRecent.value.some((save) => save.saveId === plugins.activeFloorId)
      ? plugins.activeFloorId
      : (savesByRecent.value[0]?.saveId ?? '');
}

async function load() {
  loading.value = true;
  errorMsg.value = '';
  const outcomes = await Promise.allSettled([
    plugins.loadFloorSaves(),
    workshop.init(),
    worldbooks.init(),
  ]);
  chooseDefaultSave();
  if (outcomes.some((outcome) => outcome.status === 'rejected')) {
    errorMsg.value = '部分扩展状态读取失败，请稍后重试';
  }
  loading.value = false;
}

async function onToggle(projectId: string) {
  const saveId = selectedSaveId.value;
  if (!saveId || saving.value) return;
  const next = new Set(selectedIds.value);
  if (next.has(projectId)) next.delete(projectId);
  else next.add(projectId);

  saving.value = true;
  errorMsg.value = '';
  try {
    const enabled = new Set(applyWorkshopSelection(tokens.value, options.value, next));
    const entries = worldbooks.books
      .filter((book) => book.partition === WORKSHOP_PARTITION)
      .flatMap((book) =>
        book.entries
          .filter((entry) => enabled.has(entry.uid))
          .map((entry) => ({
            uid: entry.uid,
            name: entry.name ?? '',
            keys: [...(entry.key ?? [])],
            order: entry.order ?? 0,
            content: entry.content ?? '',
          })),
      );
    await plugins.setWorkshopEntries(saveId, entries);
  } catch {
    errorMsg.value = '保存失败，改动未写入存档';
  } finally {
    saving.value = false;
  }
}

onMounted(load);
</script>

<template>
  <div class="community-settings">
    <div class="community-settings-head">
      <div>
        <h4>已安装扩展启用</h4>
        <p>启用状态按存档分别保存，不影响其他存档。</p>
      </div>

      <label v-if="savesByRecent.length > 0" class="save-picker">
        <span>配置存档</span>
        <select v-model="selectedSaveId" :disabled="saving" aria-label="配置存档">
          <option v-for="save in savesByRecent" :key="save.saveId" :value="save.saveId">
            {{ save.name || `存档 ${save.saveId}` }}
          </option>
        </select>
      </label>
    </div>

    <p v-if="errorMsg" class="settings-error" role="alert">{{ errorMsg }}</p>
    <div v-if="loading" class="settings-empty">正在读取扩展设置…</div>
    <div v-else-if="savesByRecent.length === 0" class="settings-empty">
      尚无可配置的存档，创建存档后即可设置社区扩展的启用状态。
    </div>
    <WorkshopEnableList
      v-else
      :options="options"
      :selected="selectedIds"
      :disabled="saving || !selectedSave"
      :empty-text="emptyText"
      @toggle="onToggle"
    />
  </div>
</template>

<style scoped>
.community-settings {
  display: flex;
  flex-direction: column;
  gap: var(--theme-spacing-md);
  padding: var(--theme-spacing-lg);
  border: 1px solid var(--theme-card-border);
  border-radius: var(--theme-radius-lg);
  background: var(--theme-card-bg);
  box-shadow: var(--theme-shadow-sm);
}

.community-settings-head {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  justify-content: space-between;
  gap: var(--theme-spacing-md);
  padding-bottom: var(--theme-spacing-md);
  border-bottom: 1px solid var(--theme-card-border);
}

.community-settings-head h4 {
  margin: 0;
  color: var(--theme-text-primary);
  font-family: var(--theme-font-title);
  font-size: 0.9375rem;
  font-weight: 600;
}

.community-settings-head p {
  margin: var(--theme-spacing-xs) 0 0;
  color: var(--theme-text-muted);
  font-size: 0.75rem;
  line-height: 1.5;
}

.save-picker {
  display: flex;
  align-items: center;
  gap: var(--theme-spacing-sm);
  color: var(--theme-text-secondary);
  font-size: 0.75rem;
}

.save-picker select {
  min-width: 12rem;
  min-height: 36px;
  padding: var(--theme-spacing-sm) var(--theme-spacing-md);
  border: 1px solid var(--theme-card-border);
  border-radius: var(--theme-radius-sm);
  background: var(--theme-content-bg);
  color: var(--theme-text-primary);
  font: inherit;
}

.save-picker select:focus-visible {
  border-color: var(--theme-primary);
  outline: 2px solid color-mix(in srgb, var(--theme-primary) 30%, transparent);
  outline-offset: 1px;
}

.settings-empty {
  padding: var(--theme-spacing-xl) 0;
  color: var(--theme-text-muted);
  font-size: 0.8125rem;
  font-style: italic;
  text-align: center;
}

.settings-empty::before {
  display: block;
  margin-bottom: var(--theme-spacing-sm);
  content: '—';
  font-size: 1.25rem;
  opacity: 0.3;
}

.settings-error {
  margin: 0;
  color: var(--theme-error);
  font-size: 0.75rem;
}

@media (max-width: 640px) {
  .save-picker {
    width: 100%;
    align-items: stretch;
    flex-direction: column;
  }

  .save-picker select {
    width: 100%;
    min-width: 0;
  }
}
</style>
