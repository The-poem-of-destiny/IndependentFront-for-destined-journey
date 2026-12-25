<script setup lang="ts">
/**
 * 世界书分区 —— 双块物理隔离（「内容包世界书」与「自定义世界书」独立分区）
 *
 * - 内容包世界书区：展示 `book.builtIn === true` 或 `isProtectedPackBookId(book.id)` 的官方/内置世界书；
 *   不提供外部导入入口，受保护内容包世界书仅随授权驻留内存、不落盘至自定义块。
 * - 自定义世界书区：展示玩家自建、导入与创意工坊书（独立存储于 IndexedDB 玩家自定义块）；
 *   「导入ST世界书」与「+ 新建世界书」归属该区，导入结果仅能落入自定义块且绝不覆盖任何内容包/内置书。
 */
import { computed, nextTick, ref } from 'vue';
import AppCard from '../shared/AppCard.vue';
import AppButton from '../shared/AppButton.vue';
import WorldBookEditor from './WorldBookEditor.vue';
import { useSettingsStore } from '../../stores/settings-store';
import { useUIStore } from '../../stores/ui-store';
import { useWorldBookStore } from '../../stores/worldbook-store';
import type { WorldBook } from '@engine/types/types';
import { importUserWorldBookEntries } from '@engine/content/worldbook-import';
import { isProtectedContentInstalled, isProtectedPackBookId } from '@engine/content/pack-runtime';
import { confirmDialog } from '../../lib/confirm-dialog';
import { resolveBffUrl } from '@engine/api/bff-base';
import {
  isReservedOfficialBookId,
  isStrictPackVerificationEnabled,
  validateCustomWorldBookImport,
} from '../../lib/pack-policy';

declare const __POEM_CONTENT_DIR__: boolean;
const canSaveAsDefault = __POEM_CONTENT_DIR__;

/** 新建 / 导入的自建书默认读取范围（正文与直出；玩家可在编辑器里增减） */
const DEFAULT_USER_BOOK_AUDIENCES = ['story', 'direct_main'] as const;

const cfg = useSettingsStore();
const s = cfg.settings;
const ui = useUIStore();
const wb = useWorldBookStore();

const activeWorldBook = ref<WorldBook | null>(null);

function isOfficialBlockBook(book: WorldBook): boolean {
  return book.builtIn === true || isProtectedPackBookId(book.id);
}

function isWorkshopBook(book: WorldBook): boolean {
  return book.partition === 'creative_workshop' || book.id.startsWith('workshop:');
}

const contentPackBooks = computed(() => wb.books.filter((b) => isOfficialBlockBook(b)));
const customBooks = computed(() => wb.books.filter((b) => !isOfficialBlockBook(b)));

const strictProtectedReadonly = computed(
  () => isProtectedContentInstalled() || isStrictPackVerificationEnabled(),
);

function isBookEditorReadonly(book: WorldBook): boolean {
  if (isProtectedPackBookId(book.id) || isWorkshopBook(book)) return true;
  return Boolean(isOfficialBlockBook(book) && !s.allowEditBuiltInBooks);
}

async function persistCustomBook(book: WorldBook): Promise<void> {
  const clean: WorldBook = { ...book, builtIn: false };
  const storeWithCustom = wb as typeof wb & {
    upsertCustomBook?: (b: WorldBook) => Promise<void>;
  };
  if (typeof storeWithCustom.upsertCustomBook === 'function') {
    await storeWithCustom.upsertCustomBook(clean);
  } else {
    await wb.upsertBook(clean);
  }
}

/** 保存内置世界书 → 写回 data/worldbooks/{id}.json（仅开发模式启用；受保护包不可写回） */
async function saveWorldBookAsDefault(book: WorldBook) {
  if (!canSaveAsDefault) return;
  if (!book.builtIn || isProtectedPackBookId(book.id)) {
    ui.toast('只有本地内置世界书可以保存为默认', 'warning');
    return;
  }
  try {
    const payload = { ...book, builtIn: true };
    const res = await fetch(resolveBffUrl(`/api/worldbooks/${encodeURIComponent(book.id)}`), {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload, null, 2),
    });
    const contentType = res.headers.get('content-type') ?? '';
    const isJson = contentType.toLowerCase().includes('application/json');
    const body = isJson ? ((await res.json().catch(() => null)) as { ok?: unknown } | null) : null;
    if (res.ok && isJson && body?.ok === true) {
      ui.toast(`已将"${book.name}"保存为项目默认`, 'success');
    } else {
      ui.toast(`保存失败 (${res.status})`, 'error');
    }
  } catch {
    ui.toast('保存失败，请确认开发服务器正在运行', 'error');
  }
}

/** 重置单本内置世界书 → 删除用户副本，从默认真源重新加载（§5.6：pack payload > 占位文件） */
async function resetSingleWorldBook(id: string) {
  const book = wb.getBook(id);
  if (!book || !isOfficialBlockBook(book)) return;
  const ok = await confirmDialog({
    title: '重置内容包 / 内置世界书',
    message: `将《${book.name}》恢复为默认？您对该书的所有修改将被清除。`,
    confirmLabel: '重置',
    danger: true,
  });
  if (!ok) return;
  try {
    const { loadDefaultBook } = await import('../../stores/content-store');
    const fresh = await loadDefaultBook(id);
    if (!fresh) {
      ui.toast('恢复失败：未找到默认版本', 'error');
      return;
    }
    await wb.upsertBook({ ...fresh, builtIn: true });
    if (activeWorldBook.value?.id === id) activeWorldBook.value = wb.getBook(id) ?? null;
    ui.toast(`"${book.name}"已恢复为默认`, 'success');
  } catch {
    ui.toast('恢复失败', 'error');
  }
}

/** 「导入 ST 世界书」：仅作用于自定义世界书区 */
function importWorldBook() {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = '.json';
  input.onchange = (e) => {
    const f = (e.target as HTMLInputElement).files?.[0];
    if (f) void importWorldBookFile(f);
  };
  input.click();
}

/**
 * 解析 + 双块隔离校验 + 冲突处理 + 落入自定义块（S-21 / S-28 / Phase 3 双块隔离）。
 * - 拒绝官方整包 JSON、`builtIn: true`、官方保留书 ID 或 `fated:` / `placeholder:` UID；
 * - 没有 `entries` 条目表的 JSON 直接拒绝；
 * - 若文件名推导出的 `id` 撞上官方/内容包世界书 ID，禁止走覆盖内容包书分支，自动分配不冲突的自定义 ID；
 * - 仅在与已有自定义世界书撞 ID 时询问「覆盖」或「导入为副本」。
 */
async function importWorldBookFile(f: File) {
  const baseName = f.name.replace(/\.json$/i, '');
  let raw: Record<string, unknown> & { lore?: { audiences?: unknown } };
  try {
    raw = JSON.parse(await f.text());
  } catch {
    ui.toast('导入失败：文件不是有效的 JSON', 'error');
    return;
  }
  const blockCheck = validateCustomWorldBookImport(raw);
  if (!blockCheck.ok) {
    ui.toast(`导入失败：${blockCheck.reason}`, 'error');
    return;
  }
  if (!raw || typeof raw !== 'object' || !raw.entries || typeof raw.entries !== 'object') {
    ui.toast('导入失败：文件里没有 entries 条目表，不是 SillyTavern 世界书', 'error');
    return;
  }

  let candidateId = baseName.trim() || 'custom_worldbook';
  const existingForCandidate = wb.getBook(candidateId);
  if (
    isReservedOfficialBookId(candidateId) ||
    (existingForCandidate && isOfficialBlockBook(existingForCandidate))
  ) {
    // 撞上官方保留 ID 或内容包世界书：禁止覆盖内容包书，强制分配全新自定义 ID 落入自定义区
    candidateId = wb.uniqueBookId(`custom_${candidateId}`);
  }

  let book: WorldBook;
  try {
    const declared = Array.isArray(raw.lore?.audiences)
      ? (raw.lore.audiences as unknown[]).filter((id): id is string => typeof id === 'string')
      : undefined;
    book = {
      id: candidateId,
      name: (typeof raw.name === 'string' && raw.name.trim()) || baseName,
      partition: 'world_setting',
      builtIn: false,
      description: typeof raw.description === 'string' ? raw.description : '',
      entries: importUserWorldBookEntries(
        raw.entries as Parameters<typeof importUserWorldBookEntries>[0],
        'world_setting',
        declared ?? DEFAULT_USER_BOOK_AUDIENCES,
      ),
    };
  } catch {
    ui.toast('导入失败：条目格式无法识别', 'error');
    return;
  }

  const existingCustom = customBooks.value.find((b) => b.id === book.id);
  if (existingCustom) {
    const overwrite = await confirmDialog({
      title: '已有同名世界书',
      message: `覆盖已有的《${existingCustom.name}》（${existingCustom.entries?.length || 0} 条目）？覆盖后原内容无法找回。`,
      confirmLabel: '覆盖',
      cancelLabel: '不覆盖',
      danger: true,
    });
    if (!overwrite) {
      const asCopy = await confirmDialog({
        title: '导入为副本？',
        message: `保留原有的《${existingCustom.name}》，把文件作为一本新书导入。`,
        confirmLabel: '导入为副本',
        cancelLabel: '取消导入',
      });
      if (!asCopy) return;
      book = { ...book, id: wb.uniqueBookId(book.id) };
    }
  }

  try {
    await persistCustomBook(book);
  } catch (err) {
    ui.toast(
      `导入失败：${err instanceof Error && err.message ? err.message : '写入存储出错'}`,
      'error',
    );
    return;
  }
  ui.toast(`已导入 "${book.name}" (${book.entries.length} 条目)`, 'success');
}

// ===== 新建世界书（仅创建进自定义世界书区） =====

const newBookOpen = ref(false);
const newBookName = ref('');
const newBookError = ref('');
const newBookInput = ref<HTMLInputElement | null>(null);

async function newWorldBook() {
  newBookOpen.value = true;
  newBookName.value = '';
  newBookError.value = '';
  await nextTick();
  newBookInput.value?.focus();
}

function cancelNewWorldBook() {
  newBookOpen.value = false;
  newBookError.value = '';
}

async function submitNewWorldBook() {
  const name = newBookName.value.trim();
  if (!name) {
    newBookError.value = '请输入世界书名称';
    return;
  }
  const dup = wb.books.find((b) => b.name.trim() === name);
  if (dup) {
    newBookError.value = `已有同名世界书《${dup.name}》，请换个名字`;
    return;
  }
  let id = wb.uniqueBookId(name);
  if (isReservedOfficialBookId(id)) {
    id = wb.uniqueBookId(`custom_${id}`);
  }
  const book: WorldBook = {
    id,
    name,
    partition: 'world_setting',
    builtIn: false,
    entries: [],
  };
  try {
    await persistCustomBook(book);
  } catch {
    ui.toast('创建失败', 'error');
    return;
  }
  newBookOpen.value = false;
  activeWorldBook.value = wb.getBook(id) ?? book;
  ui.toast(`已创建 "${name}"`, 'success');
}

async function deleteWorldBook(id: string) {
  const book = wb.getBook(id);
  if (!book || isOfficialBlockBook(book)) return;
  if (isWorkshopBook(book)) {
    ui.toast(
      '创意工坊世界书请前往「创意工坊 / 扩展管理」卸载，以同步清理项目与美化规则',
      'warning',
    );
    return;
  }
  const ok = await confirmDialog({
    title: '删除世界书',
    message: `删除《${book.name}》及其全部 ${book.entries?.length || 0} 条条目？此操作不可撤销。`,
    confirmLabel: '删除',
    danger: true,
  });
  if (!ok) return;
  try {
    await wb.deleteBook(id);
  } catch {
    ui.toast('删除失败', 'error');
    return;
  }
  if (activeWorldBook.value?.id === id) activeWorldBook.value = null;
  ui.toast(`已删除"${book.name}"`, 'warning');
}

function closeWorldBookEditor() {
  activeWorldBook.value = null;
}

/** 恢复默认会删掉的自定义书（仅自建 / 导入；工坊书保留并由工坊统一卸载） */
const removableBooks = computed(() => customBooks.value.filter((b) => !isWorkshopBook(b)));

async function resetWorldBooks() {
  const doomed = removableBooks.value;
  const shown = doomed.slice(0, 5).map((b) => `《${b.name}》（${b.entries?.length || 0} 条目）`);
  if (doomed.length > shown.length) shown.push(`……另有 ${doomed.length - shown.length} 本`);
  const ok = await confirmDialog({
    title: '恢复全部世界书为默认',
    message:
      doomed.length > 0
        ? `将删除以下 ${doomed.length} 本自建或导入的世界书，并清除对内置书的所有修改。此操作不可撤销。`
        : '将清除对内置书的所有修改，重新载入默认版本。此操作不可撤销。',
    details: shown,
    confirmLabel: '删除并恢复默认',
    danger: true,
  });
  if (!ok) return;
  try {
    await wb.resetToDefaults();
    cfg.saveNow();
  } catch (err) {
    const reason = err instanceof Error && err.message ? `：${err.message}` : '';
    ui.toast(`恢复失败${reason}。现有世界书未改动`, 'error');
    return;
  }
  activeWorldBook.value = null;
  ui.toast('世界书已恢复为默认', 'success');
}

async function handleWorldBookUpdate(updated: WorldBook) {
  try {
    if (isWorkshopBook(updated)) return;
    if (isOfficialBlockBook(updated)) {
      if (isBookEditorReadonly(updated)) return;
      await wb.upsertBook(updated);
    } else {
      await persistCustomBook(updated);
    }
  } catch {
    ui.toast('保存失败', 'error');
    return;
  }
  ui.toast('世界书已保存', 'success');
}
</script>

<template>
  <section class="section centered">
    <!-- 编辑模式：显示条目编辑器 -->
    <WorldBookEditor
      v-if="activeWorldBook"
      :book="activeWorldBook"
      :readonly="isBookEditorReadonly(activeWorldBook)"
      @back="closeWorldBookEditor"
      @update="handleWorldBookUpdate"
    />

    <!-- 列表模式：明确拆分为「自定义世界书」与「内容包世界书」双分区 -->
    <template v-else>
      <div class="section-head">
        <div>
          <h3>世界书管理</h3>
          <p class="section-desc">
            管理世界书条目和参与正文生成的资料。「内容包世界书」与「自定义世界书」分块独立存储，互不覆盖。
          </p>
        </div>
      </div>

      <!-- ══════════ 分区一：自定义世界书（玩家自定义块） ══════════ -->
      <div class="wb-partition-block" data-testid="custom-worldbooks-section">
        <div class="wb-partition-head">
          <div>
            <h4>自定义世界书（{{ customBooks.length }}）</h4>
            <p class="text-sm text-muted">
              独立保存在本地自定义块；导入的 SillyTavern
              世界书与新建世界书仅进入本分区，绝不覆盖内容包世界书。
            </p>
          </div>
          <div class="worldbook-actions">
            <AppButton variant="secondary" size="sm" @click="importWorldBook"
              >导入ST世界书</AppButton
            >
            <AppButton variant="primary" size="sm" @click="newWorldBook">+ 新建世界书</AppButton>
          </div>
        </div>

        <!-- 新建世界书：行内输入行 -->
        <form v-if="newBookOpen" class="new-book-row" @submit.prevent="submitNewWorldBook">
          <label class="form-label" for="new-book-name">新世界书名称</label>
          <div class="new-book-controls">
            <input
              id="new-book-name"
              ref="newBookInput"
              v-model="newBookName"
              class="form-input"
              placeholder="例如：我的大陆设定"
              :aria-invalid="newBookError ? 'true' : undefined"
              aria-describedby="new-book-error"
              @input="newBookError = ''"
              @keydown.escape.prevent="cancelNewWorldBook"
            />
            <AppButton variant="primary" size="sm" type="submit">创建</AppButton>
            <AppButton variant="ghost" size="sm" type="button" @click="cancelNewWorldBook"
              >取消</AppButton
            >
          </div>
          <p v-if="newBookError" id="new-book-error" class="new-book-error" role="alert">
            {{ newBookError }}
          </p>
        </form>

        <AppCard v-if="customBooks.length === 0" padding="md">
          <div class="empty-tab">
            <i class="fa-solid fa-book-open empty-tab-icon" aria-hidden="true"></i>
            还没有自定义世界书
            <span class="empty-tab-hint">
              用上方「导入ST世界书」读入一份 SillyTavern 的 JSON，或「+ 新建世界书」从空白开始
            </span>
          </div>
        </AppCard>

        <div v-else class="worldbook-list">
          <AppCard v-for="book in customBooks" :key="book.id" padding="md" class="worldbook-card">
            <div class="wb-info">
              <h4>
                <i
                  class="fa-solid fa-book"
                  aria-hidden="true"
                  style="margin-right: 6px; opacity: 0.6"
                ></i
                >{{ book.name }}
                <span class="custom-badge">{{
                  book.partition === 'creative_workshop' ? '创意工坊' : '自定义'
                }}</span>
              </h4>
              <p class="text-sm text-muted">{{ book.description || book.partition }}</p>
              <span class="text-sm text-muted">{{ book.entries?.length || 0 }} 条目</span>
            </div>
            <div style="display: flex; gap: 8px; align-items: center">
              <span
                v-if="isWorkshopBook(book)"
                class="workshop-uninstall-hint"
                data-test="workshop-uninstall-hint"
              >
                请在工坊卸载
              </span>
              <AppButton
                v-else
                variant="danger"
                size="sm"
                :aria-label="`删除 ${book.name}`"
                :title="`删除 ${book.name}`"
                @click="deleteWorldBook(book.id)"
              >
                <i class="fa-solid fa-trash" aria-hidden="true"></i>
              </AppButton>
              <AppButton variant="secondary" size="sm" @click="activeWorldBook = book">
                浏览
                <i class="fa-solid fa-arrow-right" aria-hidden="true" style="margin-left: 4px"></i>
              </AppButton>
            </div>
          </AppCard>
        </div>
      </div>

      <!-- ══════════ 分区二：内容包世界书（官方保护块 / 内置区） ══════════ -->
      <div class="wb-partition-block" data-testid="official-worldbooks-section">
        <div class="wb-partition-head">
          <div>
            <h4>内容包世界书（{{ contentPackBooks.length }}）</h4>
            <p class="text-sm text-muted">
              <template v-if="strictProtectedReadonly">
                由已授权的官方加密内容包在内存提供（只读保护，不写入本地自定义块，不接受单书导入）。
              </template>
              <template v-else>
                官方内容包或内置世界书（受保护内容包书仅随授权驻留内存，不接受外部单书覆盖导入）。
              </template>
            </p>
          </div>
          <div v-if="!strictProtectedReadonly" class="worldbook-toolbar">
            <label
              class="toggle-label protection-toggle"
              :title="
                s.allowEditBuiltInBooks
                  ? '内置书当前可编辑，点击恢复只读保护'
                  : '内置书当前受只读保护，点击允许编辑'
              "
            >
              <span class="toggle-label-text">{{
                s.allowEditBuiltInBooks ? '可编辑' : '只读保护'
              }}</span>
              <input v-model="s.allowEditBuiltInBooks" type="checkbox" class="toggle-input" />
              <span class="toggle-slider"></span>
            </label>
          </div>
        </div>

        <AppCard v-if="contentPackBooks.length === 0" padding="md">
          <p class="text-sm text-muted" style="margin: 0">当前暂无已加载的内容包或内置世界书。</p>
        </AppCard>

        <div v-else class="worldbook-list">
          <AppCard
            v-for="book in contentPackBooks"
            :key="book.id"
            padding="md"
            class="worldbook-card"
          >
            <div class="wb-info">
              <h4>
                <i
                  class="fa-solid fa-book"
                  aria-hidden="true"
                  style="margin-right: 6px; opacity: 0.6"
                ></i
                >{{ book.name }}
                <span v-if="isProtectedPackBookId(book.id)" class="protected-badge"
                  >内容包 · 内存保护</span
                >
                <span v-else class="builtin-badge">内置</span>
              </h4>
              <p class="text-sm text-muted">{{ book.description || book.partition }}</p>
              <span class="text-sm text-muted">{{ book.entries?.length || 0 }} 条目</span>
            </div>
            <div style="display: flex; gap: 8px">
              <AppButton
                v-if="
                  canSaveAsDefault &&
                  book.builtIn &&
                  !isProtectedPackBookId(book.id) &&
                  s.allowEditBuiltInBooks
                "
                variant="ghost"
                size="sm"
                @click="saveWorldBookAsDefault(book)"
              >
                保存为默认
              </AppButton>
              <AppButton
                v-if="!strictProtectedReadonly || !isProtectedPackBookId(book.id)"
                variant="ghost"
                size="sm"
                style="color: var(--theme-warning)"
                @click="resetSingleWorldBook(book.id)"
              >
                重置
              </AppButton>
              <AppButton variant="secondary" size="sm" @click="activeWorldBook = book">
                <i class="fa-solid fa-eye" aria-hidden="true" style="margin-right: 4px"></i>
                浏览
                <i class="fa-solid fa-arrow-right" aria-hidden="true" style="margin-left: 4px"></i>
              </AppButton>
            </div>
          </AppCard>
        </div>
      </div>

      <!-- 危险区（S-22）：与导入/新建分开，放在分区最底部 -->
      <div class="danger-zone" role="group" aria-labelledby="wb-danger-title">
        <div class="danger-zone-text">
          <h4 id="wb-danger-title">恢复全部默认</h4>
          <p>
            清空自定义世界书区的所有自建与导入书（当前
            {{ removableBooks.length }} 本，已安装的创意工坊书会保留），并将内容包 /
            内置世界书恢复到默认状态。不可撤销。
          </p>
        </div>
        <AppButton variant="danger" size="sm" @click="resetWorldBooks">恢复全部默认…</AppButton>
      </div>
    </template>
  </section>
</template>

<!-- 共用外壳（.section>h3 / .section-desc / .form-* / .toggle-*）：唯一一份在 settings-chrome.css -->
<style scoped src="./settings-chrome.css"></style>

<style scoped>
.wb-partition-block {
  margin-top: var(--theme-spacing-lg);
}
.wb-partition-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: var(--theme-spacing-md);
  margin-bottom: var(--theme-spacing-sm);
  flex-wrap: wrap;
}
.wb-partition-head h4 {
  margin: 0 0 4px;
  font-size: 0.98rem;
}
.wb-partition-head p {
  margin: 0;
}
.worldbook-toolbar {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 10px;
  flex-shrink: 0;
}
.protection-toggle {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 4px 12px;
  border: 1px solid var(--theme-card-border);
  border-radius: var(--theme-radius-md);
  background: var(--theme-card-bg);
}
.toggle-label-text {
  font-size: 0.8rem;
  font-weight: 500;
  color: var(--theme-text-secondary);
  white-space: nowrap;
}
.worldbook-actions {
  display: flex;
  gap: 8px;
  align-items: center;
  flex-shrink: 0;
}
.worldbook-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.worldbook-card {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  transition: all 0.15s;
  border: 1px solid var(--theme-card-border);
  border-radius: var(--theme-radius-lg, 12px);
}
.worldbook-card:hover {
  border-color: color-mix(in srgb, var(--theme-primary) 25%, var(--theme-card-border));
  transform: translateY(-1px);
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.12);
}
.wb-info {
  flex: 1;
  min-width: 0;
}
.wb-info h4 {
  font-size: 15px;
  margin: 0 0 4px;
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.new-book-row {
  margin-bottom: var(--theme-spacing-md);
  padding: var(--theme-spacing-md);
  border: 1px solid var(--theme-card-border);
  border-radius: var(--theme-radius-md);
  background: var(--theme-card-bg);
}
.new-book-controls {
  display: flex;
  gap: var(--theme-spacing-sm);
  align-items: center;
}
.new-book-controls .form-input {
  flex: 1;
}
.new-book-error {
  margin: var(--theme-spacing-xs) 0 0;
  font-size: 0.8rem;
  color: var(--theme-error);
}
.danger-zone {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--theme-spacing-md);
  margin-top: var(--theme-spacing-xl);
  padding: var(--theme-spacing-md);
  border: 1px solid color-mix(in srgb, var(--theme-error) 45%, var(--theme-card-border));
  border-radius: var(--theme-radius-md);
  background: color-mix(in srgb, var(--theme-error) 6%, transparent);
}
.danger-zone h4 {
  margin: 0 0 4px;
  font-size: 0.95rem;
  color: var(--theme-error);
}
.danger-zone p {
  margin: 0;
  font-size: 0.8rem;
  color: var(--theme-text-secondary);
}
.builtin-badge,
.protected-badge,
.custom-badge {
  font-size: 11px;
  font-weight: 500;
  padding: 2px 8px;
  border-radius: 10px;
}
.builtin-badge {
  background: color-mix(in srgb, var(--theme-success) 12%, transparent);
  color: var(--theme-success);
  border: 1px solid color-mix(in srgb, var(--theme-success) 30%, transparent);
}
.protected-badge {
  background: color-mix(in srgb, var(--theme-warning) 14%, transparent);
  color: var(--theme-warning);
  border: 1px solid color-mix(in srgb, var(--theme-warning) 35%, transparent);
}
.custom-badge {
  background: color-mix(in srgb, var(--theme-primary) 12%, transparent);
  color: var(--theme-primary);
  border: 1px solid color-mix(in srgb, var(--theme-primary) 30%, transparent);
}
.workshop-uninstall-hint {
  font-size: 0.75rem;
  color: var(--theme-text-muted);
  white-space: nowrap;
}
</style>
