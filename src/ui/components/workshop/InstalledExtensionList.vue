<script setup lang="ts">
/**
 * 已安装的社区扩展列表（W-01，2026-11-14）—— 扩展管理页上的**纯本地**维护面。
 *
 * 不联网查更新。卸载前重新读取楼层存档，按启用面板的同一口径列出受影响的存档。
 * 读取失败时仍可确认卸载，但明确说明影响范围未知。
 *
 * 文案口径复用 `format.ts`（版本 / 日期 / 处置记录摘要），与工坊页已装列表一致。
 */
import { computed, ref } from 'vue';
import type { WorkshopProject } from '@engine/types/types';
import {
  groupWorkshopNotes,
  workshopBookId,
  workshopRuleId,
} from '@engine/workshop/workshop-types';
import AppButton from '../shared/AppButton.vue';
import WorkshopCardAccess from './WorkshopCardAccess.vue';
import { useWorkshopCardAccessStore } from '../../stores/workshop-card-access-store';
import { confirmDialog } from '../../lib/confirm-dialog';
import { listPluginSaves } from '../../lib/floor-plugin-saves';
import { buildWorkshopEnableOptions, floorWorkshopProjectIds } from '../../lib/workshop-enable';
import { useBeautifierStore } from '../../stores/beautifier-store';
import { useUIStore } from '../../stores/ui-store';
import { useWorkshopStore } from '../../stores/workshop-store';
import { useWorldBookStore } from '../../stores/worldbook-store';
import { formatDate, formatVersion, summarizeNoteGroups } from './format';

const workshop = useWorkshopStore();
const worldbooks = useWorldBookStore();
const beautifier = useBeautifierStore();
const ui = useUIStore();
const access = useWorkshopCardAccessStore();

/** 正在卸载的项目 id —— 同一时间只处理一个，避免两次确认交错 */
const busyId = ref('');

interface InstalledRow {
  project: WorkshopProject;
  version: string;
  installedAt: string;
  entryCount: number;
  ruleCount: number;
  notes: string;
}

const rows = computed<InstalledRow[]>(() =>
  workshop.projects.map((project) => {
    const book = worldbooks.getBook(workshopBookId(project.id));
    const rulePrefix = workshopRuleId(project.id, '');
    return {
      project,
      version: formatVersion(project.installedVersion) || '未标注',
      installedAt: formatDate(project.installedAt),
      entryCount: book?.entries?.length ?? 0,
      ruleCount: beautifier.userRules.filter((rule) => rule.id.startsWith(rulePrefix)).length,
      notes: summarizeNoteGroups(groupWorkshopNotes(project.droppedNotes)),
    };
  }),
);

async function savesEnabling(projectId: string): Promise<string[]> {
  const saves = await listPluginSaves();
  const options = buildWorkshopEnableOptions(
    workshop.projects,
    worldbooks.books,
    beautifier.userRules,
  );
  return saves
    .filter((save) => floorWorkshopProjectIds(options, save).includes(projectId))
    .map((save) => save.name || `存档 ${save.saveId}`);
}

async function onUninstall(project: WorkshopProject) {
  if (busyId.value) return;
  busyId.value = project.id;
  try {
    const enabledIn = await savesEnabling(project.id).catch(() => undefined);
    const impact = !enabledIn
      ? '无法读取存档，可能有存档正在使用此扩展。'
      : enabledIn.length
        ? `以下 ${enabledIn.length} 个存档启用了此扩展，卸载后将不再生效。`
        : '目前没有存档勾选启用它。';
    const confirmed = await confirmDialog({
      title: `卸载「${project.name}」？`,
      message: `将删除它带来的世界书条目和美化规则，无法撤销。${impact}`,
      details: enabledIn?.length ? enabledIn : undefined,
      confirmLabel: '卸载',
      danger: true,
    });
    if (!confirmed) return;

    let ok = false;
    try {
      ok = await workshop.uninstall(project.id);
    } catch {
      ok = false;
    }
    if (ok) ui.toast(`已卸载「${project.name}」`, 'success');
    else ui.toast(`卸载「${project.name}」失败，请稍后重试`, 'error');
  } finally {
    busyId.value = '';
  }
}
</script>

<template>
  <div class="installed-list" data-testid="installed-extensions">
    <div class="installed-head">
      <h4>工坊内容</h4>
      <p>管理已安装的社区扩展。交互权限和卸载对本机所有存档生效。</p>
    </div>

    <ul class="installed-rows">
      <li v-for="row in rows" :key="row.project.id" class="installed-row">
        <div class="installed-main">
          <span class="installed-name">{{ row.project.name }}</span>
          <div class="installed-meta">
            <span>{{ row.project.authorName || '佚名' }}</span>
            <span class="installed-dot" aria-hidden="true">·</span>
            <span>已装 {{ row.version }}</span>
            <template v-if="row.installedAt">
              <span class="installed-dot" aria-hidden="true">·</span>
              <span>装于 {{ row.installedAt }}</span>
            </template>
            <span class="installed-dot" aria-hidden="true">·</span>
            <span>{{ row.entryCount }} 条世界书条目</span>
            <span class="installed-dot" aria-hidden="true">·</span>
            <span>{{ row.ruleCount }} 条美化规则</span>
          </div>
          <p v-if="row.notes" class="installed-notes">{{ row.notes }}</p>
        </div>
        <div class="installed-actions">
          <AppButton
            v-if="access.projects.some((p) => p.projectId === row.project.id)"
            variant="secondary"
            size="sm"
            :disabled="!!busyId"
            @click="access.editing = row.project.id"
          >
            交互权限
          </AppButton>
          <AppButton
            variant="ghost"
            size="sm"
            :disabled="busyId !== ''"
            :loading="busyId === row.project.id"
            @click="onUninstall(row.project)"
          >
            {{ busyId === row.project.id ? '卸载中…' : '卸载' }}
          </AppButton>
        </div>
      </li>
    </ul>
    <WorkshopCardAccess v-if="access.editing !== undefined" />
  </div>
</template>

<style scoped>
.installed-list {
  display: flex;
  flex-direction: column;
  gap: var(--theme-spacing-md);
  padding: var(--theme-spacing-lg);
  border: 1px solid var(--theme-card-border);
  border-radius: var(--theme-radius-lg);
  background: var(--theme-card-bg);
  box-shadow: var(--theme-shadow-sm);
}

.installed-head {
  padding-bottom: var(--theme-spacing-md);
  border-bottom: 1px solid var(--theme-card-border);
}

.installed-head h4 {
  margin: 0;
  color: var(--theme-text-primary);
  font-family: var(--theme-font-title);
  font-size: 0.9375rem;
  font-weight: 600;
}

.installed-head p {
  margin: var(--theme-spacing-xs) 0 0;
  color: var(--theme-text-muted);
  font-size: 0.75rem;
  line-height: 1.5;
}

.installed-rows {
  display: flex;
  flex-direction: column;
  gap: var(--theme-spacing-sm);
  margin: 0;
  padding: 0;
  list-style: none;
}

.installed-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--theme-spacing-md);
  padding: var(--theme-spacing-sm) var(--theme-spacing-md);
  border: 1px solid var(--theme-card-border);
  border-radius: var(--theme-radius-md);
  background: var(--theme-card-bg);
}

.installed-main {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: var(--theme-spacing-xs);
  min-width: min(100%, 12rem);
}

.installed-actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--theme-spacing-sm);
  margin-inline-start: auto;
}
.installed-actions > * {
  min-height: 36px;
}

.installed-name {
  overflow: hidden;
  color: var(--theme-text-primary);
  font-family: var(--theme-font-title);
  font-size: 0.875rem;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.installed-meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--theme-spacing-xs);
  color: var(--theme-text-muted);
  font-size: 0.75rem;
}

.installed-dot {
  opacity: 0.6;
}

.installed-notes {
  margin: 0;
  color: var(--theme-text-muted);
  font-size: 0.6875rem;
  line-height: 1.5;
}
</style>
