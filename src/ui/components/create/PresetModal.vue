<script setup lang="ts">
import { ref, onMounted, watch } from 'vue';
import { useCreateStore, type CreatePreset } from '../../stores/create-store';
import { turnCardEnabled } from '../../lib/turn-route';
import { parseAgeHint } from '@engine/character/character-age';
import {
  getCreatePresets,
  saveCreatePreset,
  deleteCreatePreset,
} from '@engine/persistence/database';
import type { CreatePresetRecord } from '@engine/persistence/database';
import AppModal from '../shared/AppModal.vue';
import AppButton from '../shared/AppButton.vue';
import { confirmDialog } from '../../lib/confirm-dialog';
import { useUIStore } from '../../stores/ui-store';
import { MAX_START_LEVEL, type CatalogItem } from '@engine/content/start-catalog-mechanics';
import { sanitizeCustomCatalogItem } from '@engine/content/start-custom-entries';
import { isProtectedContentInstalled } from '@engine/content/pack-runtime';
import {
  isStrictPackVerificationEnabled,
  sanitizeCreatePresetData,
} from '@engine/content/pack-policy-runtime';

const props = defineProps<{ visible: boolean }>();
const emit = defineEmits<{ close: [] }>();

const store = useCreateStore();
const ui = useUIStore();

/** 预设等级超过开局上限：加载时会被截到上限、额外属性点清零（旧预设可能存着 Lv.11~25） */
function exceedsLevelCap(p: CreatePresetRecord): boolean {
  return (p.data.character?.level ?? 1) > MAX_START_LEVEL;
}

const presetName = ref('');
const confirmName = ref<string | null>(null);
const presets = ref<CreatePresetRecord[]>([]);
const deleteConfirmId = ref<string | null>(null);
const overwriteConfirmId = ref<string | null>(null);
const importConflict = ref<{ presets: CreatePreset[]; conflicts: number } | null>(null);
const expandedId = ref<string | null>(null);

async function loadPresets() {
  presets.value = await getCreatePresets();
}

onMounted(() => {
  if (props.visible) loadPresets();
});
watch(
  () => props.visible,
  (v) => {
    if (v) loadPresets();
  },
);

function toggleExpand(id: string) {
  expandedId.value = expandedId.value === id ? null : id;
}

// 保存
async function handleSave() {
  const name = presetName.value.trim();
  if (!name) return;

  const existing = presets.value.find((p) => p.name === name);
  if (existing && confirmName.value !== name) {
    confirmName.value = name;
    return;
  }

  try {
    const now = Date.now();
    // JSON 序列化去 Vue reactive proxy，否则 IndexedDB 放不进去 (DataCloneError)
    const cleanData = JSON.parse(JSON.stringify(store.getCurrentPresetData()));
    const record: CreatePresetRecord = {
      id: existing?.id ?? crypto.randomUUID(),
      name,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
      data: {
        id: existing?.id ?? '',
        name,
        createdAt: existing?.createdAt ?? now,
        updatedAt: now,
        ...cleanData,
      } as CreatePreset,
    };

    await saveCreatePreset(record);
    confirmName.value = null;
    presetName.value = '';
    await loadPresets();
  } catch (err) {
    console.error('[PresetModal] 保存预设失败:', err);
    alert('保存预设失败，请检查浏览器存储空间。');
  }
}

/**
 * 「加载」会整份替换当前草稿（C-13）。草稿非空时先确认，并列出会被替换的内容；
 * 预设带大纲且当前已有大纲时点明大纲也会被替换。
 */
async function handleLoad(preset: CreatePresetRecord) {
  if (store.hasDraftContent || store.portrait?.candidate) {
    const data = preset.data;
    const details = [
      '难度、角色信息、属性分配、金钱与命运点数',
      '已选装备、道具、技能与背景故事',
      '命定核心、工坊与角色启用、剧情设置',
    ];
    if (Array.isArray(data.dlcEntryUids)) details.push('DLC 选择');
    if (store.portrait?.candidate || store.portrait?.key)
      details.push('清空本次立绘选择和候选图，已存素材保留');
    if (store.openingPromptEdited) details.push('开局提示词改写将恢复为默认');
    const carriesOutline = data.plotOutline !== undefined || data.plotOutlineChapters !== undefined;
    if (carriesOutline && store.plotOutline) {
      details.push('当前剧情大纲');
    }
    const confirmed = await confirmDialog({
      title: `加载预设「${preset.name}」？`,
      message: '当前填写的内容将被预设替换。',
      details,
      confirmLabel: '加载并替换',
      danger: true,
    });
    if (!confirmed) return;
  }
  const clampedFrom = store.applyPresetData(preset.data);
  warnIfClamped(preset, clampedFrom);
  emit('close');
}

/** 预设等级被截到开局上限时提示一次（整份载入与仅载入主角同一口径） */
function warnIfClamped(preset: CreatePresetRecord, clampedFrom: number | null) {
  if (clampedFrom == null) return;
  ui.toast(
    `预设「${preset.name}」原为 Lv.${clampedFrom}，超过初始等级上限，已调整为 Lv.${MAX_START_LEVEL}；额外属性点已清空，请重新分配。`,
    'warning',
  );
}

/**
 * 「仅载入主角」：只替换主角本人（身份、属性、人设与初始配置），
 * 难度、金钱命运点、起始地点、背景、命定核心、剧情与开局提示词改写保持不动。
 */
async function handleLoadPersona(preset: CreatePresetRecord) {
  if (store.hasDraftContent || store.portrait?.candidate) {
    const confirmed = await confirmDialog({
      title: `仅载入预设「${preset.name}」的主角？`,
      message: '只替换主角本人，其余设置保留当前填写。',
      details: [
        '替换：姓名、性别、年龄、生日、种族、身份、等级与属性分配',
        '替换：人设及已选装备、道具与技能',
        ...(store.portrait?.candidate || store.portrait?.key
          ? ['清空本次立绘选择和候选图，已存素材保留']
          : []),
        '保留：难度、金钱与命运点数、起始地点、背景',
        '保留：命定核心、DLC、工坊、剧情设置与大纲、开局提示词改写',
      ],
      confirmLabel: '载入主角',
      danger: true,
    });
    if (!confirmed) return;
  }
  const clampedFrom = store.applyPresetData(preset.data, 'persona');
  warnIfClamped(preset, clampedFrom);
  emit('close');
}

// 重命名（行内编辑）
const renamingId = ref<string | null>(null);
const renameDraft = ref('');
const renameError = ref('');

function startRename(preset: CreatePresetRecord) {
  deleteConfirmId.value = null;
  overwriteConfirmId.value = null;
  renamingId.value = preset.id;
  renameDraft.value = preset.name;
  renameError.value = '';
}

function cancelRename() {
  renamingId.value = null;
  renameDraft.value = '';
  renameError.value = '';
}

async function handleRename(preset: CreatePresetRecord) {
  const name = renameDraft.value.trim();
  if (!name) {
    renameError.value = '名称不能为空';
    return;
  }
  if (name === preset.name) {
    cancelRename();
    return;
  }
  if (presets.value.some((p) => p.id !== preset.id && p.name === name)) {
    renameError.value = `已有名为「${name}」的预设`;
    return;
  }
  try {
    busy.value = true;
    const now = Date.now();
    // 记录外壳与 data 内的名字同步改；id / createdAt 不动
    const cleanData = JSON.parse(JSON.stringify(preset.data)) as CreatePreset;
    await saveCreatePreset({
      id: preset.id,
      name,
      createdAt: preset.createdAt,
      updatedAt: now,
      data: { ...cleanData, name, updatedAt: now },
    });
    cancelRename();
    await loadPresets();
  } catch (err) {
    console.error('[PresetModal] 重命名预设失败:', err);
    renameError.value = '重命名失败，请检查浏览器存储空间。';
  } finally {
    busy.value = false;
  }
}

/** 生日显示为「M月D日」，缺省为「未设置」 */
function formatBirthday(p: CreatePresetRecord): string {
  const b = turnCardEnabled
    ? parseAgeHint(p.data.character, true).birthday
    : p.data.character?.birthday;
  if (!b || !b.month || !b.day) return '未设置';
  return `${b.month}月${b.day}日`;
}

async function handleDelete(id: string) {
  if (deleteConfirmId.value !== id) {
    overwriteConfirmId.value = null;
    deleteConfirmId.value = id;
    return;
  }
  await deleteCreatePreset(id);
  deleteConfirmId.value = null;
  await loadPresets();
}

/** 用当前捏人配置覆盖指定预设（二次确认，与删除确认互斥） */
async function handleOverwrite(preset: CreatePresetRecord) {
  if (overwriteConfirmId.value !== preset.id) {
    deleteConfirmId.value = null;
    overwriteConfirmId.value = preset.id;
    return;
  }
  try {
    busy.value = true;
    const now = Date.now();
    const cleanData = JSON.parse(JSON.stringify(store.getCurrentPresetData()));
    await saveCreatePreset({
      id: preset.id,
      name: preset.name,
      createdAt: preset.createdAt,
      updatedAt: now,
      data: {
        ...cleanData,
        id: preset.id,
        name: preset.name,
        createdAt: preset.createdAt,
        updatedAt: now,
      } as CreatePreset,
    });
    overwriteConfirmId.value = null;
    await loadPresets();
  } catch (err) {
    console.error('[PresetModal] 覆盖预设失败:', err);
    alert('覆盖预设失败，请检查浏览器存储空间。');
  } finally {
    busy.value = false;
  }
}

function preparePresetForExport(data: CreatePreset): CreatePreset {
  if (isProtectedContentInstalled() || isStrictPackVerificationEnabled()) {
    return sanitizeCreatePresetData(data);
  }
  return data;
}

function handleExport(preset: CreatePresetRecord) {
  // 导出扁平的 CreatePreset 数据（不包 DB 外壳），与导入格式对齐；受保护态下剥离非自制目录/背景原文
  const blob = new Blob([JSON.stringify(preparePresetForExport(preset.data), null, 2)], {
    type: 'application/json;charset=utf-8',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `destiny_${preset.name}.preset.json`;
  a.click();
  URL.revokeObjectURL(url);
}

function handleExportAll() {
  if (presets.value.length === 0) return;
  // 导出扁平的 CreatePreset[] 数组（不包 DB 外壳），与导入格式对齐
  const exportData = presets.value.map((p) => preparePresetForExport(p.data));
  const blob = new Blob([JSON.stringify(exportData, null, 2)], {
    type: 'application/json;charset=utf-8',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `destiny_all_${new Date().toISOString().slice(0, 10)}.presets.json`;
  a.click();
  URL.revokeObjectURL(url);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function sanitizePresetCatalogItems(
  raw: unknown,
  category: 'equipment' | 'item' | 'skill',
): CatalogItem[] | null {
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) return null;
  const out: CatalogItem[] = [];
  for (const item of raw) {
    if (!isPlainObject(item)) return null;
    if (typeof item.id === 'string' && item.id.startsWith('custom_')) {
      const clean = sanitizeCustomCatalogItem(item);
      if (!clean || clean.category !== category) return null;
      out.push(clean);
      continue;
    }
    out.push(item as unknown as CatalogItem);
  }
  return out;
}

function sanitizeOptionalStringArray(raw: unknown): string[] | undefined | null {
  if (raw === undefined) return undefined;
  if (!Array.isArray(raw)) return null;
  return raw.filter((item): item is string => typeof item === 'string');
}

function sanitizeImportedPreset(raw: unknown): CreatePreset | null {
  if (!isPlainObject(raw)) return null;
  const payload = isPlainObject(raw.data)
    ? { ...raw.data, name: raw.name || raw.data.name, id: raw.id || raw.data.id }
    : raw;
  const presetName = typeof payload.name === 'string' ? payload.name.trim() : '';
  if (!presetName || !isPlainObject(payload.character)) return null;
  const equipments = sanitizePresetCatalogItems(payload.equipments, 'equipment');
  const items = sanitizePresetCatalogItems(payload.items, 'item');
  const skills = sanitizePresetCatalogItems(payload.skills, 'skill');
  const enabledWorkshopProjectIds = sanitizeOptionalStringArray(payload.enabledWorkshopProjectIds);
  const dlcEntryUids = sanitizeOptionalStringArray(payload.dlcEntryUids);
  const enabledCharacterEntryUids = sanitizeOptionalStringArray(payload.enabledCharacterEntryUids);
  const enabledCharacterDefinitionIds = sanitizeOptionalStringArray(
    payload.enabledCharacterDefinitionIds,
  );
  if (
    equipments === null ||
    items === null ||
    skills === null ||
    enabledWorkshopProjectIds === null ||
    dlcEntryUids === null ||
    enabledCharacterEntryUids === null ||
    enabledCharacterDefinitionIds === null
  ) {
    return null;
  }
  const normalized: CreatePreset = {
    ...(payload as unknown as CreatePreset),
    name: presetName,
    equipments,
    items,
    skills,
    ...(enabledWorkshopProjectIds !== undefined ? { enabledWorkshopProjectIds } : {}),
    ...(dlcEntryUids !== undefined ? { dlcEntryUids } : {}),
    ...(enabledCharacterEntryUids !== undefined ? { enabledCharacterEntryUids } : {}),
    ...(enabledCharacterDefinitionIds !== undefined ? { enabledCharacterDefinitionIds } : {}),
  };
  return isProtectedContentInstalled() || isStrictPackVerificationEnabled()
    ? sanitizeCreatePresetData(normalized)
    : normalized;
}

async function handleImport() {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = '.json';
  input.onchange = async () => {
    const file = input.files?.[0];
    if (!file) return;
    const text = await file.text();
    let raw: unknown;
    try {
      raw = JSON.parse(text);
    } catch {
      ui.toast('导入失败：文件不是有效的 JSON', 'error');
      return;
    }
    const rawArray = Array.isArray(raw) ? raw : [raw];
    // 兼容两种格式:
    //   旧: CreatePresetRecord[] (有顶层 id/name/data 壳，数据在 .data 里)
    //   新: CreatePreset[]     (直接就是预设数据，有 .difficulty/.character 等)
    const imported: CreatePreset[] = [];
    let skipped = 0;
    for (const item of rawArray) {
      const sanitized = sanitizeImportedPreset(item);
      if (sanitized) imported.push(sanitized);
      else skipped++;
    }
    if (imported.length === 0) {
      ui.toast('导入失败：预设文件结构无效或包含损坏的自制条目', 'error');
      return;
    }
    if (skipped > 0) {
      ui.toast(`已跳过 ${skipped} 条格式无效的预设记录`, 'warning');
    }
    const conflicts = imported.filter((p) => presets.value.some((ep) => ep.name === p.name)).length;
    if (conflicts > 0) {
      importConflict.value = { presets: imported, conflicts };
    } else {
      await batchImport(imported, false);
    }
  };
  input.click();
}

async function batchImport(imports: CreatePreset[], overwrite: boolean) {
  for (const p of imports) {
    if (!p.name) continue;
    const existing = presets.value.find((ep) => ep.name === p.name);
    if (existing && !overwrite) continue;
    const now = Date.now();
    await saveCreatePreset({
      id: existing?.id ?? crypto.randomUUID(),
      name: p.name,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
      data: p,
    });
  }
  importConflict.value = null;
  await loadPresets();
}

function formatTime(ts: number) {
  return new Date(ts).toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function presetPersona(data: CreatePreset) {
  return typeof data.persona === 'string' ? data.persona : '';
}

/** 构建预设摘要文本 */
function getPresetSummary(p: CreatePresetRecord): string {
  const d = p.data;
  const parts: string[] = [];
  if (d.character?.name) parts.push(d.character.name);
  if (d.character?.race) parts.push(d.character.race);
  if (d.difficulty) parts.push(d.difficulty);
  if (d.character?.level) parts.push(`Lv.${d.character.level}`);
  if (d.portraitPromptId) {
    const label = store.portrait?.prompts?.[d.portraitPromptId]?.label;
    parts.push(label ? '立绘 · ' + label : '立绘提示词已失效');
  }
  const persona = presetPersona(d);
  if (persona) parts.push(persona.slice(0, 20));
  return parts.join(' · ') || '空白预设';
}

const busy = ref(false);
</script>

<template>
  <AppModal :open="visible" @close="emit('close')">
    <template #header>角色预设</template>

    <!-- 保存 -->
    <p v-if="store.linkedPortraitPrompt" class="preset-summary">
      关联立绘提示词 · {{ store.linkedPortraitPrompt.name }}（已保存版本）
    </p>
    <div class="save-row">
      <input
        v-model="presetName"
        class="preset-input"
        placeholder="输入预设名称…"
        :disabled="busy"
        @keyup.enter="handleSave"
      />
      <AppButton size="sm" :disabled="busy" @click="handleSave">
        {{ confirmName === presetName.trim() ? '确认覆盖' : '保存当前配置' }}
      </AppButton>
    </div>

    <!-- 冲突提示 -->
    <div v-if="importConflict" class="conflict-banner">
      共 {{ importConflict.presets.length }} 个预设，其中 {{ importConflict.conflicts }} 个同名。
      <AppButton size="sm" @click="batchImport(importConflict.presets, true)">覆盖冲突</AppButton>
      <AppButton size="sm" variant="ghost" @click="batchImport(importConflict.presets, false)"
        >跳过冲突</AppButton
      >
      <AppButton size="sm" variant="ghost" @click="importConflict = null">取消</AppButton>
    </div>

    <!-- 列表 -->
    <div class="preset-list">
      <div v-if="presets.length === 0" class="empty">暂无保存的预设</div>
      <div
        v-for="p in presets"
        :key="p.id"
        class="preset-card"
        :class="{
          'delete-pending': deleteConfirmId === p.id,
          expanded: expandedId === p.id,
        }"
      >
        <!-- 卡片头部（可点击展开） -->
        <div
          class="preset-header"
          role="button"
          tabindex="0"
          @click="toggleExpand(p.id)"
          @keydown.enter="toggleExpand(p.id)"
          @keydown.space.prevent="toggleExpand(p.id)"
        >
          <div class="preset-header-main">
            <div class="preset-header-top">
              <span class="preset-name">{{ p.name }}</span>
              <span
                v-if="exceedsLevelCap(p)"
                class="level-cap-badge"
                data-test="preset-level-cap"
                :title="`初始等级最高 Lv.${MAX_START_LEVEL}，加载时会调整为 Lv.${MAX_START_LEVEL} 并清空额外属性点`"
                >超出等级上限</span
              >
              <span class="preset-expand-icon">{{ expandedId === p.id ? '▾' : '▸' }}</span>
            </div>
            <span class="preset-summary">{{ getPresetSummary(p) }}</span>
          </div>
          <span class="preset-time">{{ formatTime(p.updatedAt) }}</span>
        </div>

        <!-- 展开详情 -->
        <div v-if="expandedId === p.id" class="preset-detail">
          <div class="detail-grid">
            <div class="detail-col">
              <div class="detail-row">
                <span class="detail-label">角色</span
                ><span>{{ p.data.character?.name || '-' }}</span>
              </div>
              <div class="detail-row">
                <span class="detail-label">性别</span
                ><span>{{ p.data.character?.gender || '-' }}</span>
              </div>
              <div class="detail-row">
                <span class="detail-label">年龄</span
                ><span>{{ p.data.character?.age || '-' }}</span>
              </div>
              <div class="detail-row">
                <span class="detail-label">生日</span><span>{{ formatBirthday(p) }}</span>
              </div>
              <div class="detail-row">
                <span class="detail-label">种族</span
                ><span>{{ p.data.character?.race || '-' }}</span>
              </div>
              <div class="detail-row">
                <span class="detail-label">身份</span
                ><span>{{ p.data.character?.identity || '-' }}</span>
              </div>
              <div class="detail-row">
                <span class="detail-label">等级</span
                ><span :class="{ 'level-over-cap': exceedsLevelCap(p) }"
                  >Lv.{{ p.data.character?.level || 1
                  }}{{ exceedsLevelCap(p) ? `（加载后为 Lv.${MAX_START_LEVEL}）` : '' }}</span
                >
              </div>
              <div class="detail-row">
                <span class="detail-label">起始地点</span
                ><span class="truncate">{{ p.data.character?.startLocation || '-' }}</span>
              </div>
            </div>
            <div class="detail-col">
              <div class="detail-row">
                <span class="detail-label">人设</span>
                <span class="detail-persona">{{ presetPersona(p.data) || '-' }}</span>
              </div>
              <div class="detail-row">
                <span class="detail-label">装备</span
                ><span>{{ p.data.equipments?.length || 0 }} 件</span>
              </div>
              <div class="detail-row">
                <span class="detail-label">技能</span
                ><span>{{ p.data.skills?.length || 0 }} 个</span>
              </div>
              <div class="detail-row">
                <span class="detail-label">道具</span
                ><span>{{ p.data.items?.length || 0 }} 个</span>
              </div>
              <div class="detail-row">
                <span class="detail-label">剧情大纲</span
                ><span class="truncate">{{ p.data.plotOutline?.title || '无' }}</span>
              </div>
            </div>
          </div>
        </div>

        <!-- 操作栏 -->
        <div class="preset-actions">
          <template v-if="deleteConfirmId === p.id">
            <AppButton size="sm" variant="danger" :disabled="busy" @click="handleDelete(p.id)"
              >确认删除</AppButton
            >
            <AppButton size="sm" variant="ghost" @click="deleteConfirmId = null">取消</AppButton>
          </template>
          <template v-else-if="overwriteConfirmId === p.id">
            <AppButton size="sm" variant="danger" :disabled="busy" @click="handleOverwrite(p)"
              >确认覆盖</AppButton
            >
            <AppButton size="sm" variant="ghost" @click="overwriteConfirmId = null">取消</AppButton>
          </template>
          <template v-else-if="renamingId === p.id">
            <div class="rename-row">
              <input
                v-model="renameDraft"
                class="preset-input rename-input"
                data-test="preset-rename-input"
                aria-label="新的预设名称"
                :disabled="busy"
                @keyup.enter="handleRename(p)"
                @input="renameError = ''"
              />
              <AppButton size="sm" :disabled="busy" @click="handleRename(p)">确认</AppButton>
              <AppButton size="sm" variant="ghost" @click="cancelRename">取消</AppButton>
            </div>
            <span v-if="renameError" class="rename-error" data-test="preset-rename-error">{{
              renameError
            }}</span>
          </template>
          <template v-else>
            <AppButton
              size="sm"
              variant="primary"
              :disabled="busy"
              title="只替换主角本人，保留 DLC、工坊和开局提示词改写"
              @click="handleLoadPersona(p)"
              >仅载入主角</AppButton
            >
            <AppButton size="sm" :disabled="busy" title="载入完整角色模板" @click="handleLoad(p)"
              >加载</AppButton
            >
            <AppButton size="sm" variant="ghost" :disabled="busy" @click="startRename(p)"
              >重命名</AppButton
            >
            <AppButton
              size="sm"
              variant="ghost"
              :disabled="busy"
              title="用当前配置覆盖此预设"
              @click="handleOverwrite(p)"
              >覆盖</AppButton
            >
            <AppButton size="sm" variant="ghost" @click="handleExport(p)">导出</AppButton>
            <AppButton size="sm" variant="ghost" @click="deleteConfirmId = p.id">删除</AppButton>
          </template>
        </div>
      </div>
    </div>

    <!-- 底部 -->
    <div class="modal-footer">
      <AppButton size="sm" variant="ghost" @click="handleImport">导入</AppButton>
      <AppButton size="sm" variant="ghost" @click="handleExportAll">全部导出</AppButton>
      <AppButton size="sm" variant="ghost" @click="emit('close')">关闭</AppButton>
    </div>
  </AppModal>
</template>

<style scoped>
/* ── 保存栏 ── */
.save-row {
  display: flex;
  gap: var(--theme-spacing-sm);
  margin-bottom: var(--theme-spacing-md);
}
.preset-input {
  flex: 1;
  padding: var(--theme-spacing-xs) var(--theme-spacing-sm);
  border: 1px solid var(--theme-card-border);
  border-radius: var(--theme-radius-sm);
  background: var(--theme-card-bg);
  color: var(--theme-text-primary);
  font-size: 0.85rem;
}
.preset-input::placeholder {
  color: var(--theme-text-muted);
}
.preset-input:focus {
  outline: none;
  border-color: var(--theme-primary);
}

/* ── 冲突提示 ── */
.conflict-banner {
  padding: var(--theme-spacing-sm);
  background: var(--theme-card-border);
  border-radius: var(--theme-radius-sm);
  font-size: 0.8rem;
  color: var(--theme-quality-mythic, #e67e22);
  display: flex;
  align-items: center;
  gap: var(--theme-spacing-sm);
  flex-wrap: wrap;
  margin-bottom: var(--theme-spacing-md);
}

/* ── 列表容器 ── */
.preset-list {
  max-height: 440px;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: var(--theme-spacing-sm);
}
.empty {
  text-align: center;
  color: var(--theme-text-muted);
  padding: var(--theme-spacing-xl);
  font-size: 0.85rem;
}

/* ── 预设卡片 ── */
.preset-card {
  border: 1px solid var(--theme-card-border);
  border-radius: var(--theme-radius-md);
  background: var(--theme-card-bg);
  overflow: hidden;
  transition: border-color var(--theme-transition-fast);
  /* 父级 .preset-list 是 flex column + max-height，必须禁止收缩，
     否则预设多了会被等比压扁（只剩标题、操作栏被挤出），滚动条永不触发 */
  flex-shrink: 0;
}
.preset-card:hover {
  border-color: var(--theme-primary);
}
.preset-card.delete-pending {
  border-color: var(--theme-quality-mythic, #e67e22);
  background: color-mix(in srgb, var(--theme-quality-mythic, #e67e22) 5%, var(--theme-card-bg));
}
.preset-card.expanded {
  border-color: var(--theme-primary);
}

/* ── 卡片头部 ── */
.preset-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--theme-spacing-sm);
  padding: var(--theme-spacing-sm) var(--theme-spacing-md);
  cursor: pointer;
  user-select: none;
  transition: background var(--theme-transition-fast);
}
.preset-header:hover {
  background: var(--theme-surface-muted);
}
.preset-header-main {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
  flex: 1;
}
.preset-header-top {
  display: flex;
  align-items: center;
  gap: var(--theme-spacing-xs);
}
.preset-name {
  font-weight: 600;
  font-size: 0.9rem;
  color: var(--theme-text-primary);
}
.level-cap-badge {
  flex-shrink: 0;
  padding: 0 var(--theme-spacing-xs);
  border-radius: var(--theme-radius-sm);
  font-size: 0.6875rem;
  font-weight: 600;
  background: color-mix(in srgb, var(--theme-warning) 12%, transparent);
  color: var(--theme-warning);
  border: 1px solid color-mix(in srgb, var(--theme-warning) 30%, transparent);
}
.detail-row span.level-over-cap {
  color: var(--theme-warning);
}
.preset-expand-icon {
  font-size: 0.7rem;
  color: var(--theme-text-muted);
  flex-shrink: 0;
  transition: transform var(--theme-transition-fast);
}
.preset-summary {
  font-size: 0.7rem;
  color: var(--theme-text-muted);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.preset-time {
  font-size: 0.65rem;
  color: var(--theme-text-muted);
  flex-shrink: 0;
}

/* ── 展开详情 ── */
.preset-detail {
  padding: var(--theme-spacing-sm) var(--theme-spacing-md) var(--theme-spacing-md);
  border-top: 1px solid var(--theme-card-border);
  animation: slideDown 0.2s ease;
}
@keyframes slideDown {
  from {
    opacity: 0;
    max-height: 0;
  }
  to {
    opacity: 1;
    max-height: 20rem;
  }
}
.detail-grid {
  display: grid;
  /* minmax(0,1fr) 让两列允许收缩，避免某一列 nowrap 长文本撑爆另一列、把 label 挤剩一个字 */
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  gap: var(--theme-spacing-sm);
}
.detail-col {
  display: flex;
  flex-direction: column;
  gap: var(--theme-spacing-xs);
  min-width: 0;
}
.detail-row {
  display: flex;
  gap: var(--theme-spacing-xs);
  font-size: 0.75rem;
}
.detail-label {
  color: var(--theme-text-muted);
  flex-shrink: 0;
  min-width: 3.5em;
  font-weight: 500;
}
.detail-row span:last-child {
  color: var(--theme-text-primary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  /* flex 子项默认 min-width:auto 会等于整段 nowrap 文本宽度从而撑爆列；
     min-width:0 + flex:1 让它收缩并占满剩余空间，省略号才真正生效 */
  min-width: 0;
  flex: 1;
}

.detail-row .detail-persona:last-child {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

/* ── 操作栏 ── */
.preset-actions {
  display: flex;
  gap: var(--theme-spacing-xs);
  padding: var(--theme-spacing-xs) var(--theme-spacing-md) var(--theme-spacing-sm);
  justify-content: flex-end;
  flex-wrap: wrap;
}
.rename-row {
  display: flex;
  gap: var(--theme-spacing-xs);
  flex: 1;
  min-width: 0;
}
.rename-input {
  min-width: 0;
}
.rename-error {
  flex-basis: 100%;
  text-align: right;
  font-size: 0.75rem;
  color: var(--theme-error);
}

/* ── 底部 ── */
.modal-footer {
  display: flex;
  justify-content: center;
  gap: var(--theme-spacing-sm);
  margin-top: var(--theme-spacing-md);
  padding-top: var(--theme-spacing-sm);
  border-top: 1px solid var(--theme-card-border);
}
</style>
