<script setup lang="ts">
/**
 * 输出美化设置分区 — 管理正则替换规则
 *
 * Phase 10i: 三段式布局 — 自动管理 / 已启用 / 可用规则库(折叠)。
 * 预设规则从 beautifier-rules.json 加载，用户规则完全可控。
 */
import { ref, computed, onMounted } from 'vue';
import { getActivePinia } from 'pinia';
import { useSettingsStore } from '../../stores/settings-store';
import { useGameStore } from '../../stores/game-store';
import { useBeautifierStore } from '../../stores/beautifier-store';
import { useWorkshopStore } from '../../stores/workshop-store';
import { useWorldBookStore } from '../../stores/worldbook-store';
import { collectActiveSignalsFromEntries, resolveAutoEnable } from '@engine/story/beautifier';
import {
  isReservedOfficialBeautifierRuleId,
  isWorkshopBeautifierRuleId,
} from '@engine/content/pack-policy-runtime';
import { floorBeautifierEntries } from '../../composables/useBeautify';
import {
  buildWorkshopEnableOptions,
  floorWorkshopProjectIds,
  selectedWorkshopProjectIds,
} from '../../lib/workshop-enable';
import { workshopBookId } from '@engine/workshop/workshop-types';
import { floorWorkshopSelection, type CreatedRole } from '@engine/turn/creation';
import type { FloorNotes } from '@engine/turn/floor-store';
import type { BeautifierRule } from '@engine/types/types';
import AppButton from '../shared/AppButton.vue';
import AppCard from '../shared/AppCard.vue';
import RuleEditorModal from './RuleEditorModal.vue';
import { useUIStore } from '../../stores/ui-store';
import { TURN_LIST } from '../../lib/turn-route';
import { confirmDialog } from '../../lib/confirm-dialog';
import { parseRuleImport } from './beautifier-import';
import { turnSettingsScope } from './turn-settings-scope';

const cfg = useSettingsStore();
const s = cfg.settings;
const game = useGameStore();
const ui = useUIStore();
// Phase 0b: 用户规则住在 Dexie（唯一入口 beautifier-store），预设规则是纯内存派生缓存。
// `beautifierBuiltinDisabled` 仍在 settings（几个 id，体积无关紧要）。
const beautifier = useBeautifierStore();
const activePinia = getActivePinia();
const workshop = activePinia ? useWorkshopStore(activePinia) : null;
const worldbooks = activePinia ? useWorldBookStore(activePinia) : null;

// ===== State =====

const expanded = ref<Record<string, boolean>>({});
const showEditor = ref(false);
const editingRule = ref<BeautifierRule | null>(null);
const libraryExpanded = ref(false);
const loading = ref(true);
// 🔴 预设规则**唯一持有者**是 beautifier-store（pack 规则 > 占位文件，见其
//    refreshPresetRules）。本分区只读 store 的响应式投影，**绝不自己 loadPresetRules
//    + 整份覆盖 beautifier.presetRules** —— 2026-08-08 真机：设置页 onMounted 曾直接
//    `loadPresetRules()`（占位 5 条）盖掉 pack 的 22 条，进一次设置页所有美化就没了。
const floorEntries = ref<string[]>([]);
const floorCreation = ref<CreatedRole | undefined>(undefined);
const floorNotes = ref<FloorNotes>({});

const activeTurnSaveId = computed<string | null>(() => {
  if (Array.isArray(ui.viewHistory)) {
    const scoped = turnSettingsScope(ui).saveId;
    return scoped && scoped !== TURN_LIST ? scoped : null;
  }
  return ui.turnSaveId && ui.turnSaveId !== TURN_LIST ? ui.turnSaveId : null;
});

const activeSignals = computed(() => {
  const isTurnSave = activeTurnSaveId.value !== null;
  const entries = isTurnSave
    ? floorEntries.value
    : (game.activeSave?.metadata?.enabledWorldBookEntries ?? []);
  const books = worldbooks?.books ?? [];
  const { activeWorldBookIds, activeEntryUids } = collectActiveSignalsFromEntries(entries, books);
  const workshopOptions = buildWorkshopEnableOptions(
    workshop?.projects ?? [],
    books,
    beautifier.userRules,
  );
  const activeWorkshopProjectIds = isTurnSave
    ? floorWorkshopProjectIds(workshopOptions, {
        workshopEntries: floorWorkshopSelection(floorCreation.value, floorNotes.value),
      })
    : selectedWorkshopProjectIds(workshopOptions, entries);
  for (const projectId of activeWorkshopProjectIds) {
    activeWorldBookIds.add(workshopBookId(projectId));
  }
  if (isTurnSave) {
    for (const option of workshopOptions) {
      if (activeWorkshopProjectIds.includes(option.projectId)) {
        for (const uid of option.entryUids) activeEntryUids.add(uid);
      }
    }
  }
  return { activeWorldBookIds, activeEntryUids };
});

const presetRules = computed<BeautifierRule[]>(() => {
  // 按档自动启用只影响本页，不能把 locked 状态留给下一份存档。
  const { activeWorldBookIds, activeEntryUids } = activeSignals.value;
  return resolveAutoEnable(beautifier.presetRules, activeWorldBookIds, activeEntryUids, new Set());
});

/** 工坊规则在当前存档是否处于启用作用域（与 useBeautify 同口径） */
function workshopRuleScopeState(rule: BeautifierRule): 'active' | 'inactive' | null {
  const bindings = rule.autoEnable?.worldBookIds?.filter((id) => id.startsWith('workshop:')) ?? [];
  if (bindings.length === 0) return null;
  const activeIds = activeSignals.value.activeWorldBookIds;
  return bindings.some((binding) => activeIds.has(binding)) ? 'active' : 'inactive';
}

// 历史字段名；实际语义是相对内置 defaultEnabled 的手动翻转列表。
const builtinDisabled = computed<string[]>(() => s.beautifierBuiltinDisabled ?? []);

// 用户规则（Dexie 真源的响应式投影）
const userRules = computed<BeautifierRule[]>(() => beautifier.userRules);

// ===== 加载预设规则 =====

onMounted(async () => {
  try {
    // 先确保 store 已 hydrate（迁移 + 读 Dexie），否则 userRules 还是空的
    await beautifier.init();
    await beautifier.refreshPresetRules();
    if (worldbooks && !worldbooks.ready) {
      await worldbooks.init().catch(() => {});
    }
    if (workshop && !workshop.ready) {
      await workshop.init().catch(() => {});
    }
    const saveId = activeTurnSaveId.value;
    if (saveId) {
      const { FloorStore } = await import('@engine/turn/floor-store');
      const floors = new FloorStore();
      try {
        const view = typeof floors.branch === 'function' ? await floors.branch(saveId) : null;
        const creation = view?.history?.[0]?.data?.creation ?? (await floors.creation(saveId));
        floorCreation.value = creation;
        floorNotes.value = view?.notes ?? {};
        floorEntries.value = floorBeautifierEntries(creation);
      } finally {
        floors.close();
      }
    }
  } catch (err) {
    // 加载失败静默，UI 空态（store 内部已有 console.warn 留痕）
    console.warn('[BeautifierSection] 加载预设规则失败:', err);
  }
  loading.value = false;
});

// ===== Computed =====

const autoManagedRules = computed(() => presetRules.value.filter((r) => r.locked));

const manualEnabledRules = computed(() => presetRules.value.filter((r) => r.enabled && !r.locked));

const disabledRules = computed(() => presetRules.value.filter((r) => !r.enabled));

/** 按 group 分组 */
const disabledGrouped = computed(() => {
  const groups: Record<string, BeautifierRule[]> = {};
  for (const r of disabledRules.value) {
    const g = r.group || '其他';
    if (!groups[g]) groups[g] = [];
    groups[g].push(r);
  }
  return Object.entries(groups).sort(([a], [b]) => a.localeCompare(b));
});

// ===== Helpers =====

function scopeLabel(scope: string): string {
  const map: Record<string, string> = {
    maintext: '正文',
    options: '选项',
    summary: '摘要',
    thinking: '思维链',
    global: '全局',
  };
  return map[scope] ?? scope;
}

function toggleExpand(id: string) {
  expanded.value = { ...expanded.value, [id]: !expanded.value[id] };
}

function toggleLibrary() {
  libraryExpanded.value = !libraryExpanded.value;
}

// ===== Actions =====

function toggleBuiltinRule(ruleId: string) {
  const list = [...builtinDisabled.value];
  const idx = list.indexOf(ruleId);
  if (idx >= 0) {
    list.splice(idx, 1);
  } else {
    list.push(ruleId);
  }
  s.beautifierBuiltinDisabled = list;
  void beautifier.refreshPresetRules();
}

function toggleUserRule(rule: BeautifierRule) {
  void beautifier.toggleRule(rule.id);
}

function openAdd() {
  editingRule.value = null;
  showEditor.value = true;
}

function openEdit(rule: BeautifierRule) {
  if (isWorkshopBeautifierRuleId(rule.id)) {
    ui.toast('创意工坊安装的美化规则受只读保护，不可直接编辑', 'warning');
    return;
  }
  editingRule.value = { ...rule };
  showEditor.value = true;
}

async function saveRule(rule: BeautifierRule) {
  if (isReservedOfficialBeautifierRuleId(rule.id) || isWorkshopBeautifierRuleId(rule.id)) {
    ui.toast(`规则 ID「${rule.id}」为官方、内置或创意工坊保留 ID，请改用自定义 ID`, 'error');
    return;
  }
  // 编辑时若改了 id，先删旧行再写新行（upsert 按 id，否则会留下孤儿）
  const prevId = editingRule.value?.id;
  if (prevId && prevId !== rule.id) await beautifier.deleteRule(prevId);
  await beautifier.upsertRule({ ...rule, isBuiltin: false });
  showEditor.value = false;
}

/** 删除自定义规则（S-32）：先确认，点名规则 */
async function deleteRule(rule: BeautifierRule) {
  if (isWorkshopBeautifierRuleId(rule.id)) {
    ui.toast('创意工坊美化规则请在创意工坊或扩展管理中卸载对应项目', 'warning');
    return;
  }
  const ok = await confirmDialog({
    title: '删除规则',
    message: `删除自定义规则「${rule.name || rule.id}」？此操作不可撤销。`,
    confirmLabel: '删除',
    danger: true,
  });
  if (!ok) return;
  try {
    await beautifier.deleteRule(rule.id);
  } catch {
    ui.toast('删除失败', 'error');
    return;
  }
  ui.toast(`已删除规则「${rule.name || rule.id}」`, 'warning');
}

function exportRules() {
  const data = {
    version: 1,
    builtinDisabled: s.beautifierBuiltinDisabled,
    rules: beautifier.userRules.filter((r) => !isWorkshopBeautifierRuleId(r.id)),
  };
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `beautifier-rules-${Date.now()}.json`;
  a.click();
  URL.revokeObjectURL(url);
}

function importRules() {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = '.json';
  input.onchange = (e) => {
    const f = (e.target as HTMLInputElement).files?.[0];
    if (f) void importRulesFile(f);
  };
  input.click();
}

/**
 * 导入规则文件（S-33）：先解析校验，坏文件报原因；
 * 裸数组格式（历史语义 = 整体替换）在已有自定义规则时先确认，可改为追加；成功报数量。
 */
async function importRulesFile(f: File) {
  let data: unknown;
  try {
    data = JSON.parse(await f.text());
  } catch {
    ui.toast('导入失败：文件不是有效的 JSON', 'error');
    return;
  }
  const parsed = parseRuleImport(data);
  if (typeof parsed === 'string') {
    ui.toast(`导入失败：${parsed}`, 'error');
    return;
  }
  const { rules, replace, builtinDisabled: importedDisabled } = parsed;
  const workshopConflict = rules.find((r) => isWorkshopBeautifierRuleId(r.id));
  if (workshopConflict) {
    ui.toast(
      `导入失败：规则 ID「${workshopConflict.id}」为创意工坊保留前缀（workshop-rule:），不可作为自定义规则导入`,
      'error',
    );
    return;
  }

  let mode: 'replace' | 'append' = 'append';
  const existing = beautifier.userRules.length;
  if (replace && existing > 0) {
    const ok = await confirmDialog({
      title: '替换自定义规则？',
      message: `将替换现有 ${existing} 条自定义规则，被替换的规则无法找回。`,
      confirmLabel: '替换',
      cancelLabel: '不替换',
      danger: true,
    });
    if (!ok) {
      const append = await confirmDialog({
        title: '改为追加导入？',
        message: `保留现有 ${existing} 条自定义规则，把文件里的 ${rules.length} 条追加进来（同 id 的会被更新）。`,
        confirmLabel: '追加导入',
        cancelLabel: '取消导入',
      });
      if (!append) return;
    } else mode = 'replace';
  }

  const existingIds = new Set(beautifier.userRules.map((r) => r.id));
  const updated = rules.filter((r) => existingIds.has(r.id)).length;
  try {
    if (mode === 'replace') await beautifier.replaceAllRules(rules);
    else await beautifier.upsertRules(rules);
  } catch {
    ui.toast('导入失败：写入存储出错', 'error');
    return;
  }
  if (importedDisabled) s.beautifierBuiltinDisabled = importedDisabled;
  ui.toast(
    mode === 'replace'
      ? `已导入 ${rules.length} 条规则，替换了原有 ${existing} 条`
      : updated > 0
        ? `已导入 ${rules.length} 条规则（新增 ${rules.length - updated} 条，更新同 id ${updated} 条）`
        : `已导入 ${rules.length} 条规则`,
    'success',
  );
}
</script>

<template>
  <section class="section centered">
    <h3>输出美化</h3>
    <p class="section-desc">
      用正则表达式为正文添加卡片或样式。工坊规则跟随存档选择，只有美化规则的项目也可以单独启用。
    </p>

    <!-- 加载态 -->
    <div v-if="loading" class="loading-placeholder">加载规则库中…</div>

    <template v-else>
      <!-- 全局开关 -->
      <AppCard padding="md">
        <h4>全局开关</h4>
        <div class="toggle-row">
          <span>启用输出美化</span>
          <label class="toggle-label">
            <input v-model="s.beautifierEnabled" type="checkbox" class="toggle-input" />
            <span class="toggle-slider" />
          </label>
        </div>
      </AppCard>

      <!-- 自动管理 -->
      <AppCard v-if="autoManagedRules.length > 0" padding="md">
        <h4>自动管理</h4>
        <p class="card-desc">这些规则随存档启用的内容自动生效，无法在这里手动切换。</p>
        <div v-for="rule in autoManagedRules" :key="rule.id" class="rule-item rule-locked">
          <div class="rule-header">
            <span class="rule-lock-icon">—</span>
            <span class="rule-name">{{ rule.name }}</span>
            <span
              v-if="workshopRuleScopeState(rule)"
              class="rule-source-tag"
              :class="{ 'rule-source-inactive': workshopRuleScopeState(rule) === 'inactive' }"
              data-test="workshop-rule-scope"
            >
              {{
                workshopRuleScopeState(rule) === 'active'
                  ? '工坊 · 当前存档生效'
                  : '工坊 · 当前存档未启用'
              }}
            </span>
            <span class="rule-scope text-xs text-muted">{{ scopeLabel(rule.scope) }}</span>
            <span class="rule-source-tag">{{ rule.group }}</span>
          </div>
        </div>
      </AppCard>

      <!-- 已启用 -->
      <AppCard v-if="manualEnabledRules.length > 0" padding="md">
        <h4>已启用</h4>
        <p class="card-desc">当前生效的规则，可手动启用/禁用。</p>
        <div v-for="rule in manualEnabledRules" :key="rule.id" class="rule-item">
          <div class="rule-header">
            <label class="toggle-label">
              <input
                type="checkbox"
                :checked="rule.enabled"
                class="toggle-input"
                @change="toggleBuiltinRule(rule.id)"
              />
              <span class="toggle-slider" />
            </label>
            <span class="rule-name">{{ rule.name }}</span>
            <span
              v-if="workshopRuleScopeState(rule)"
              class="rule-source-tag"
              :class="{ 'rule-source-inactive': workshopRuleScopeState(rule) === 'inactive' }"
              data-test="workshop-rule-scope"
            >
              {{
                workshopRuleScopeState(rule) === 'active'
                  ? '工坊 · 当前存档生效'
                  : '工坊 · 当前存档未启用'
              }}
            </span>
            <span class="rule-scope text-xs text-muted">{{ scopeLabel(rule.scope) }}</span>
            <button class="rule-expand-btn" @click="toggleExpand(rule.id)">
              {{ expanded[rule.id] ? '收起' : '查看' }}
            </button>
          </div>
          <div v-if="expanded[rule.id]" class="rule-detail">
            <div class="rule-field">
              <span>正则:</span><code>{{ rule.pattern }}</code>
            </div>
            <div class="rule-field">
              <span>替换:</span
              ><code
                >{{ rule.replacement.slice(0, 200)
                }}{{ rule.replacement.length > 200 ? '...' : '' }}</code
              >
            </div>
          </div>
        </div>
      </AppCard>

      <!-- 可用规则库 -->
      <AppCard padding="md">
        <div class="library-header" @click="toggleLibrary">
          <h4 style="margin: 0; cursor: pointer">
            可用规则库 · {{ disabledRules.length }} 条未启用
          </h4>
          <span class="library-arrow">{{ libraryExpanded ? '▼' : '▸' }}</span>
        </div>
        <p v-if="!libraryExpanded" class="text-muted text-sm" style="margin-top: 6px">
          <template v-for="([group, rules], i) in disabledGrouped" :key="group">
            {{ group }} ({{ rules.length }}){{ i < disabledGrouped.length - 1 ? ' · ' : '' }}
          </template>
        </p>
        <template v-if="libraryExpanded && disabledGrouped.length > 0">
          <div v-for="[group, rules] in disabledGrouped" :key="group" class="group-section">
            <div class="group-label">{{ group }} · {{ rules.length }} 条</div>
            <div v-for="rule in rules" :key="rule.id" class="rule-item rule-disabled-item">
              <div class="rule-header">
                <label class="toggle-label">
                  <input
                    type="checkbox"
                    :checked="false"
                    class="toggle-input"
                    @change="toggleBuiltinRule(rule.id)"
                  />
                  <span class="toggle-slider" />
                </label>
                <span class="rule-name rule-name-dim">{{ rule.name }}</span>
                <span class="rule-scope text-xs text-muted">{{ scopeLabel(rule.scope) }}</span>
                <button class="rule-expand-btn" @click="toggleExpand(rule.id)">
                  {{ expanded[rule.id] ? '收起' : '查看' }}
                </button>
              </div>
              <div v-if="expanded[rule.id]" class="rule-detail">
                <div class="rule-field">
                  <span>正则:</span><code>{{ rule.pattern }}</code>
                </div>
                <div class="rule-field">
                  <span>替换:</span
                  ><code
                    >{{ rule.replacement.slice(0, 200)
                    }}{{ rule.replacement.length > 200 ? '...' : '' }}</code
                  >
                </div>
              </div>
            </div>
          </div>
        </template>
        <div v-if="libraryExpanded && disabledGrouped.length === 0" class="empty-tab">
          预设规则库里的规则都已启用
          <span class="empty-tab-hint">这里只列还没启用的，暂时空着说明没有可加的了</span>
        </div>
      </AppCard>

      <!-- 自定义规则 -->
      <AppCard padding="md">
        <div
          style="
            display: flex;
            justify-content: space-between;
            align-items: center;
            margin-bottom: 12px;
          "
        >
          <h4 style="margin: 0">自定义规则</h4>
          <AppButton variant="primary" size="sm" @click="openAdd">＋ 添加规则</AppButton>
        </div>
        <div v-if="userRules.length === 0" class="empty-tab">
          还没有自定义规则
          <span class="empty-tab-hint">
            点击右上角「＋ 添加规则」，用正则表达式把模型输出里的片段改写成卡片或样式
          </span>
        </div>
        <div v-for="rule in userRules" :key="rule.id" class="rule-item">
          <div class="rule-header">
            <label class="toggle-label">
              <input
                type="checkbox"
                :checked="rule.enabled"
                class="toggle-input"
                @change="toggleUserRule(rule)"
              />
              <span class="toggle-slider" />
            </label>
            <span class="rule-name">{{ rule.name }}</span>
            <span
              v-if="workshopRuleScopeState(rule)"
              class="rule-source-tag"
              :class="{ 'rule-source-inactive': workshopRuleScopeState(rule) === 'inactive' }"
              data-test="workshop-rule-scope"
            >
              {{
                workshopRuleScopeState(rule) === 'active'
                  ? '工坊 · 当前存档生效'
                  : '工坊 · 当前存档未启用'
              }}
            </span>
            <span class="rule-scope text-xs text-muted">{{ scopeLabel(rule.scope) }}</span>
            <template v-if="isWorkshopBeautifierRuleId(rule.id)">
              <button class="rule-expand-btn" @click="toggleExpand(rule.id)">
                {{ expanded[rule.id] ? '收起' : '查看' }}
              </button>
              <span class="text-xs text-muted" data-test="workshop-rule-readonly-hint"
                >工坊只读</span
              >
            </template>
            <template v-else>
              <button
                class="rule-action-btn"
                title="编辑规则"
                :aria-label="`编辑规则 ${rule.name}`"
                @click="openEdit(rule)"
              >
                ✎
              </button>
              <button
                class="rule-action-btn rule-delete-btn"
                title="删除规则"
                :aria-label="`删除规则 ${rule.name}`"
                @click="deleteRule(rule)"
              >
                <i class="fa-solid fa-trash" aria-hidden="true"></i>
              </button>
            </template>
          </div>
          <div v-if="expanded[rule.id]" class="rule-detail">
            <div class="rule-field">
              <span>正则:</span><code>{{ rule.pattern }}</code>
            </div>
            <div class="rule-field">
              <span>替换:</span
              ><code
                >{{ rule.replacement.slice(0, 200)
                }}{{ rule.replacement.length > 200 ? '...' : '' }}</code
              >
            </div>
          </div>
        </div>
      </AppCard>

      <!-- 导入/导出 -->
      <div class="rule-form-actions">
        <AppButton variant="secondary" size="sm" @click="exportRules">导出规则</AppButton>
        <AppButton variant="secondary" size="sm" @click="importRules">导入规则</AppButton>
      </div>
    </template>
  </section>

  <!-- 规则编辑弹窗 -->
  <RuleEditorModal
    v-if="showEditor"
    :rule="editingRule"
    @save="saveRule"
    @cancel="showEditor = false"
  />
</template>

<style scoped>
.loading-placeholder {
  text-align: center;
  padding: 32px;
  color: var(--theme-text-muted);
  font-size: 0.875rem;
}

/* ═══ 规则行 ═══ */
.rule-item {
  border-bottom: 1px solid var(--theme-card-border);
  padding: 8px 0;
}
.rule-item:last-child {
  border-bottom: none;
}
.rule-locked {
  background: var(--theme-surface-muted);
  border-radius: var(--theme-radius-sm, 4px);
  padding: 8px;
  margin-bottom: 4px;
  border-bottom: none;
  opacity: 0.85;
}
.rule-disabled-item {
  opacity: 0.6;
}
.rule-header {
  display: flex;
  align-items: center;
  gap: 10px;
}
.rule-lock-icon {
  font-size: 0.8rem;
  flex-shrink: 0;
}
.rule-name {
  font-size: 0.85rem;
  font-weight: 600;
  color: var(--theme-text-primary);
  flex: 1;
}
.rule-name-dim {
  color: var(--theme-text-muted);
}
.rule-scope {
  opacity: 0.7;
  white-space: nowrap;
}
.rule-source-tag {
  font-size: 0.625rem;
  padding: 1px 7px;
  border-radius: 10px;
  background: color-mix(in srgb, var(--theme-primary) 15%, transparent);
  color: var(--theme-primary);
  font-weight: 500;
  white-space: nowrap;
}
.rule-source-inactive {
  background: var(--theme-surface-muted);
  color: var(--theme-text-muted);
}

/* ═══ 规则库折叠 ═══ */
.library-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  cursor: pointer;
  user-select: none;
  transition: color var(--theme-transition-fast, 0.15s);
}
.library-header:hover {
  color: var(--theme-text-primary);
}
.library-arrow {
  font-size: 0.75rem;
  color: var(--theme-text-muted);
  transition: transform var(--theme-transition-fast, 0.15s);
}

/* ═══ 分组 ═══ */
.group-section {
  margin-top: 12px;
  padding-top: 8px;
  border-top: 1px solid var(--theme-card-border);
}
.group-section:first-child {
  margin-top: 16px;
}
.group-label {
  font-size: 0.72rem;
  font-weight: 700;
  color: var(--theme-text-secondary);
  text-transform: uppercase;
  letter-spacing: 0.05em;
  margin-bottom: 6px;
  padding-left: 2px;
}

/* ═══ 详情折叠 ═══ */
.rule-expand-btn,
.rule-action-btn {
  background: none;
  border: 1px solid var(--theme-card-border);
  color: var(--theme-text-secondary);
  font-size: 0.7rem;
  padding: 3px 8px;
  border-radius: var(--theme-radius-sm, 4px);
  cursor: pointer;
  font-family: inherit;
  transition: all var(--theme-transition-fast, 0.15s);
}
.rule-expand-btn:hover,
.rule-action-btn:hover {
  background: var(--theme-tab-hover-bg);
  color: var(--theme-text-primary);
}
.rule-delete-btn:hover {
  color: var(--theme-error) !important;
  border-color: var(--theme-error);
}
.rule-detail {
  margin-top: 8px;
  padding: 8px 12px;
  background: var(--theme-content-bg);
  border-radius: var(--theme-radius-sm, 6px);
  border: 1px solid var(--theme-card-border);
}
.rule-field {
  display: flex;
  gap: 8px;
  margin-bottom: 4px;
  font-size: 0.75rem;
  align-items: flex-start;
}
.rule-field span {
  color: var(--theme-text-muted);
  white-space: nowrap;
  min-width: 36px;
}
.rule-field code {
  font-family: 'Monaco', 'Menlo', 'Cascadia Code', monospace;
  font-size: 0.72rem;
  color: var(--theme-text-secondary);
  word-break: break-all;
}

/* ═══ 全局开关 ═══ */
.toggle-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 4px 0;
}
.toggle-row span {
  font-size: 0.85rem;
}
.toggle-label {
  position: relative;
  display: inline-block;
  width: 40px;
  height: 22px;
  cursor: pointer;
}
.toggle-input {
  opacity: 0;
  width: 0;
  height: 0;
}
.toggle-slider {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  bottom: 0;
  background: var(--theme-surface-muted);
  border-radius: 22px;
  transition: background var(--theme-transition-fast, 0.15s);
}
.toggle-slider::before {
  content: '';
  position: absolute;
  height: 16px;
  width: 16px;
  left: 3px;
  bottom: 3px;
  background: var(--theme-text-muted);
  border-radius: 50%;
  transition: transform var(--theme-transition-fast, 0.15s);
}
.toggle-input:checked + .toggle-slider {
  background: var(--theme-primary);
}
.toggle-input:checked + .toggle-slider::before {
  transform: translateX(18px);
  background: var(--theme-primary-text);
}
/* ═══ 本该来自 settings-chrome.css 的两条 ═══
 *
 * 🔴 本分区是 13 个里**唯一没有** `<style scoped src="./settings-chrome.css">` 的，
 *    所以共用外壳的规则一条都够不着（父组件的 scoped 样式只能命中子组件根节点）。
 *    直接补 import 会把共用的 `.toggle-slider` 也带进来，而本分区自带一套**不同实现**
 *    （`::before` 做旋钮、开启时是金色；共用那套是 `::after`、开启时是绿色），
 *    两套叠在一起会出现两个旋钮。统一成一套是独立一件事，需要真机走查，不在本轮。
 *
 *    所以这里只把本轮用到的两条照抄过来。**这是权宜之计，不是范例** ——
 *    改 settings-chrome.css 里的对应规则时，记得这里还有一份。
 */
.section > .app-card {
  margin-top: var(--theme-spacing-lg);
}
.card-desc {
  margin: 0 0 var(--theme-spacing-md);
  font-size: 0.85rem;
  color: var(--theme-text-muted);
  line-height: 1.55;
}

/* 规则表单底部的确认/取消 */
.rule-form-actions {
  display: flex;
  gap: var(--theme-spacing-sm);
  margin-top: var(--theme-spacing-md);
  justify-content: flex-end;
}
</style>
