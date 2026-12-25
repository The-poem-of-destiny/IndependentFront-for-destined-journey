<script setup lang="ts">
/**
 * 已安装社区扩展的启用设置 —— 扩展管理页独占的控制面。
 *
 * 按楼层存档保存项目引用，生成时从已安装的书读取正文。
 */
import { computed, onMounted, ref } from 'vue';
import { useUIStore } from '../../stores/ui-store';
import { TURN_LIST } from '../../lib/turn-route';
import { turnSettingsScope } from '../settings/turn-settings-scope';
import { useBeautifierStore } from '../../stores/beautifier-store';
import { usePluginStore } from '../../stores/plugin-store';
import { useWorkshopStore } from '../../stores/workshop-store';
import { useWorldBookStore } from '../../stores/worldbook-store';
import { isWebPreviewLocked, notifyWebPreviewClosed } from '../../lib/web-preview-lock';
import {
  buildWorkshopEnableOptions,
  floorWorkshopProjectIds,
  workshopReference,
} from '../../lib/workshop-enable';
import { workshopBookId } from '@engine/workshop/workshop-types';
import type { CreationEntry } from '@engine/turn/creation';
import AppButton from '../shared/AppButton.vue';
import WorkshopEnableList from '../shared/WorkshopEnableList.vue';

const ui = useUIStore();
const beautifier = useBeautifierStore();
const plugins = usePluginStore();
const workshop = useWorkshopStore();
const worldbooks = useWorldBookStore();
const webPreviewLocked = computed(() => isWebPreviewLocked());

const selectedSaveId = ref('');
const loading = ref(true);
const saving = ref(false);
const errorMsg = ref('');
const readFailed = ref(false);

const savesByRecent = computed(() => [...plugins.floorSaves].reverse());
const selectedSave = computed(
  () => savesByRecent.value.find((save) => save.saveId === selectedSaveId.value) ?? null,
);
const options = computed(() =>
  buildWorkshopEnableOptions(workshop.projects, worldbooks.books, beautifier.userRules),
);
const selectedIds = computed(() =>
  selectedSave.value ? floorWorkshopProjectIds(options.value, selectedSave.value) : [],
);

function installedEntryMatchesOption(uid: string): boolean {
  for (const option of options.value) {
    if (uid === workshopBookId(option.projectId)) return true;
    if (option.entryUids.includes(uid)) return true;
    if (uid.startsWith(`workshop.${option.projectId.toLowerCase()}:`)) return true;
  }
  return false;
}

function extractMissingProjectId(uid: string): string {
  if (uid.startsWith('workshop:')) return uid.slice('workshop:'.length);
  const match = /^workshop\.([^:]+):/.exec(uid);
  return match ? match[1] : uid;
}

/** 存档中已启用、但本机尚未安装的工坊原始引用（切换已装扩展时必须原样保留） */
const missingRawEntries = computed<CreationEntry[]>(() => {
  const entries = (selectedSave.value?.workshopEntries ?? []) as Array<
    Pick<CreationEntry, 'uid'> & Partial<CreationEntry>
  >;
  return entries
    .filter((entry) => !installedEntryMatchesOption(entry.uid))
    .map((entry) => ({
      uid: entry.uid,
      name: entry.name ?? extractMissingProjectId(entry.uid),
      keys: Array.isArray(entry.keys) ? [...entry.keys] : [],
      order: typeof entry.order === 'number' ? entry.order : 0,
      ...(entry.content !== undefined ? { content: entry.content } : {}),
    }));
});

/** 去重后的未安装工坊提示列表 */
const missingItems = computed(() => {
  const seen = new Map<string, { key: string; name: string; projectId: string }>();
  for (const entry of missingRawEntries.value) {
    const projectId = extractMissingProjectId(entry.uid);
    if (seen.has(projectId)) continue;
    seen.set(projectId, {
      key: projectId,
      name: entry.name || projectId,
      projectId,
    });
  }
  return [...seen.values()];
});

function resolveActiveTurnSaveId(): string | null {
  if (Array.isArray(ui.viewHistory)) {
    const scoped = turnSettingsScope(ui).saveId;
    return scoped && scoped !== TURN_LIST ? scoped : null;
  }
  return ui.turnSaveId && ui.turnSaveId !== TURN_LIST ? ui.turnSaveId : null;
}

function chooseDefaultSave() {
  if (selectedSave.value) return;
  const current = resolveActiveTurnSaveId() || plugins.activeFloorId;
  selectedSaveId.value =
    current && savesByRecent.value.some((save) => save.saveId === current)
      ? current
      : (savesByRecent.value[0]?.saveId ?? '');
}

async function load() {
  loading.value = true;
  errorMsg.value = '';
  readFailed.value = false;
  try {
    await plugins.loadFloorSaves();
    chooseDefaultSave();
  } catch {
    readFailed.value = true;
    errorMsg.value = '读取存档失败，请重试。';
  }
  loading.value = false;
}

async function onToggle(projectId: string) {
  if (webPreviewLocked.value) {
    notifyWebPreviewClosed();
    return;
  }
  const saveId = selectedSaveId.value;
  if (!saveId || saving.value) return;
  const next = new Set(selectedIds.value);
  if (next.has(projectId)) next.delete(projectId);
  else next.add(projectId);

  saving.value = true;
  errorMsg.value = '';
  try {
    const entries = [
      ...missingRawEntries.value,
      ...options.value.filter((option) => next.has(option.projectId)).map(workshopReference),
    ];
    await plugins.setWorkshopEntries(saveId, entries);
  } catch {
    errorMsg.value = '无法确认保存结果，请重新读取存档。';
    readFailed.value = true;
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

      <label v-if="!loading && !readFailed && savesByRecent.length > 0" class="save-picker">
        <span>配置存档</span>
        <select v-model="selectedSaveId" :disabled="saving" aria-label="配置存档">
          <option v-for="save in savesByRecent" :key="save.saveId" :value="save.saveId">
            {{ save.name || `存档 ${save.saveId}` }}
          </option>
        </select>
      </label>
    </div>

    <p v-if="errorMsg" class="settings-error" role="alert">{{ errorMsg }}</p>
    <div
      v-if="!loading && !readFailed && selectedSave && missingItems.length > 0"
      class="missing-notice"
      data-test="missing-workshop-notice"
      role="status"
    >
      <strong>存档已启用但本机未安装的扩展（{{ missingItems.length }} 项）：</strong>
      <span>{{ missingItems.map((item) => `${item.name}（${item.projectId}）`).join('、') }}</span>
      <p class="missing-notice-hint">
        切换下方已安装扩展时会自动保留这些引用，在本机重新安装对应工坊项目后即可生效。
      </p>
    </div>
    <div v-if="loading" class="settings-empty">正在读取扩展设置…</div>
    <div v-else-if="readFailed"><AppButton size="sm" @click="load">重试</AppButton></div>
    <div v-else-if="savesByRecent.length === 0" class="settings-empty">
      尚无可配置的存档，创建存档后即可设置社区扩展的启用状态。
    </div>
    <WorkshopEnableList
      v-else
      :options="options"
      :selected="selectedIds"
      :disabled="saving || !selectedSave"
      empty-text="尚未安装社区扩展，可进入创意工坊浏览并安装。"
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

.missing-notice {
  padding: var(--theme-spacing-sm) var(--theme-spacing-md);
  border: 1px solid color-mix(in srgb, var(--theme-warning) 35%, var(--theme-card-border));
  border-radius: var(--theme-radius-md);
  background: color-mix(in srgb, var(--theme-warning) 8%, var(--theme-card-bg));
  color: var(--theme-text-primary);
  font-size: 0.75rem;
  line-height: 1.6;
}

.missing-notice-hint {
  margin: var(--theme-spacing-xs) 0 0;
  color: var(--theme-text-secondary);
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
