<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef, watch } from 'vue';
import type { PresetControl, PresetDraft, SettingLine } from '@engine/turn/presets';
import { confirmDialog } from '@ui/lib/confirm-dialog';
import AppButton from '../shared/AppButton.vue';

const props = defineProps<{ control: PresetControl }>();
const draft = defineModel<PresetDraft>({ required: true });
const label = computed(() => props.control.label);
const list = (key: string) => draft.value.values[key] as SettingLine[];
const notes = computed(() => list(props.control.key));
const defaultIds = computed(
  () => new Set((props.control.noteDefaults ?? []).map((item) => item.id)),
);
const isProtectedDefault = (item: SettingLine) =>
  draft.value.protected === true && defaultIds.value.has(item.id);
const deleted = shallowRef<{ item: SettingLine; index: number }>();
const input = ref<HTMLInputElement>();
const status = ref('');
const incoming = shallowRef<{ key: string; label: string; rows: SettingLine[] }[]>([]);
let revision = 0;
watch(
  [draft, notes, () => draft.value.protected],
  () => {
    revision++;
    deleted.value = undefined;
    incoming.value = [];
    status.value = '';
  },
  { flush: 'sync' },
);
onBeforeUnmount(() => {
  revision++;
});

function move(index: number, offset: number) {
  const [item] = notes.value.splice(index, 1);
  notes.value.splice(index + offset, 0, item);
}
function add() {
  notes.value.push({ id: crypto.randomUUID(), enabled: true, text: '' });
}
function remove(index: number) {
  deleted.value = { item: notes.value.splice(index, 1)[0], index };
}
function undo() {
  if (!deleted.value) return;
  notes.value.splice(deleted.value.index, 0, deleted.value.item);
  deleted.value = undefined;
}
async function reset() {
  const defaults = props.control.noteDefaults;
  const current = revision;
  if (
    !defaults ||
    !(await confirmDialog({
      title: '恢复' + label.value + '默认值',
      message: '将替换此列表的全部条目，应用预设后生效。',
      confirmLabel: '恢复默认',
      danger: true,
    })) ||
    current !== revision
  )
    return;
  draft.value.values[props.control.key] = defaults.map((item) => ({ ...item }));
}

// 同一格式的列表共用一个备份入口。文件里只放正文和开关，导入时重新生成本地标识。
const backup = computed(() => props.control.noteBackup);
const fields = computed(() =>
  (draft.value.controls ?? []).filter(
    (c) =>
      c.type === 'notes' &&
      c.noteBackup &&
      c.noteBackup.format === backup.value?.format &&
      c.noteBackup.version === backup.value.version,
  ),
);
function download() {
  const spec = backup.value;
  if (!spec || draft.value.protected) return;
  const data = Object.fromEntries(
    fields.value.map((c) => [
      c.noteBackup!.field,
      list(c.key)
        .filter((item) => item.text.trim())
        .map(({ text, enabled }) => ({ text, enabled })),
    ]),
  );
  const json = JSON.stringify(
    { ...data, format: spec.format, version: spec.version, exportedAt: new Date().toISOString() },
    null,
    2,
  );
  const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
  try {
    const a = document.createElement('a');
    a.href = url;
    a.download = '自定义设定.json';
    a.click();
    status.value = '已导出设定列表。';
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}
const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);
const has = (row: Record<string, unknown>, key: string) =>
  Object.prototype.hasOwnProperty.call(row, key);
function parseRows(value: unknown): SettingLine[] {
  if (!Array.isArray(value)) throw new Error();
  return value.flatMap((row) => {
    if (
      !record(row) ||
      typeof row.text !== 'string' ||
      (row.enabled !== undefined && typeof row.enabled !== 'boolean')
    )
      throw new Error();
    const text = row.text.replace(/\r\n?/g, '\n');
    return text.trim() ? [{ id: crypto.randomUUID(), text, enabled: row.enabled !== false }] : [];
  });
}
function parseFile(data: unknown) {
  const spec = backup.value;
  if (!spec || !record(data)) throw new Error();
  let source = data;
  if (data.format === spec.format) {
    if (data.version !== spec.version) throw new Error();
  } else {
    // 旧文件只沿插件声明的自有字段读取 JSON，数组逐项展开，绝不执行文件内容。
    if (!spec.legacyPath) throw new Error();
    let rows: unknown[] = [data];
    for (const key of spec.legacyPath) {
      rows = rows.flatMap((row) => (record(row) && has(row, key) ? row[key] : []));
    }
    const found = rows.find(
      (row) => record(row) && fields.value.some((c) => has(row, c.noteBackup!.field)),
    );
    if (!record(found)) throw new Error();
    source = found;
  }
  const result = fields.value.flatMap((c) => {
    const field = c.noteBackup!.field;
    return has(source, field)
      ? [{ key: c.key, label: c.label, rows: parseRows(source[field]) }]
      : [];
  });
  if (!result.length) throw new Error();
  return result;
}
async function upload(event: Event) {
  const el = event.target as HTMLInputElement;
  const file = el.files?.[0];
  el.value = '';
  if (!file) return;
  const current = ++revision;
  status.value = '';
  incoming.value = [];
  try {
    const text = await file.text();
    if (current === revision) incoming.value = parseFile(JSON.parse(text));
  } catch {
    if (current === revision) status.value = '无法识别设定列表，请检查文件格式、版本和条目。';
  }
}
async function applyImport(overwrite: boolean) {
  const current = revision;
  const batch = incoming.value;
  if (
    overwrite &&
    !(await confirmDialog({
      title: '覆盖当前设定',
      message: '仅替换文件包含的列表。空列表会清空对应内容，应用预设后生效。',
      confirmLabel: '确认覆盖',
      danger: true,
    }))
  )
    return;
  if (current !== revision || batch !== incoming.value) return;
  let count = 0;
  for (const { key, rows } of batch) {
    if (overwrite) {
      draft.value.values[key] = rows;
      count += rows.length;
    } else {
      const existing = list(key);
      const seen = new Set(existing.map((item) => item.text.replace(/\r\n?/g, '\n').trim()));
      for (const row of rows) {
        const text = row.text.trim();
        if (seen.has(text)) continue;
        existing.push(row);
        seen.add(text);
        count++;
      }
    }
  }
  incoming.value = [];
  status.value = (overwrite ? '已导入 ' : '已追加 ') + count + ' 条设定。';
}
</script>

<template>
  <div class="notes">
    <div v-for="(item, i) of notes" :key="item.id" class="note">
      <div class="tools">
        <label>
          <input
            v-model="item.enabled"
            type="checkbox"
            :aria-label="label + '第 ' + (i + 1) + ' 条'"
          />
          第 {{ i + 1 }} 条
          <span v-if="isProtectedDefault(item)" class="protected-note-badge">
            内置只读（仅可开关或移除）
          </span>
        </label>
        <AppButton size="sm" variant="ghost" :disabled="i === 0" @click="move(i, -1)"
          >上移</AppButton
        >
        <AppButton size="sm" variant="ghost" :disabled="i === notes.length - 1" @click="move(i, 1)"
          >下移</AppButton
        >
        <AppButton size="sm" variant="ghost" @click="remove(i)">移除</AppButton>
      </div>
      <textarea
        v-model="item.text"
        rows="3"
        :readonly="isProtectedDefault(item)"
        :aria-label="label + '第 ' + (i + 1) + ' 条内容'"
        placeholder="输入一条设定"
        class="form-input"
      ></textarea>
    </div>
    <div class="tools">
      <AppButton size="sm" @click="add">添加{{ label }}</AppButton>
      <AppButton v-if="deleted" size="sm" @click="undo">撤销删除</AppButton>
      <AppButton v-if="control.noteDefaults" size="sm" variant="ghost" @click="reset"
        >恢复默认</AppButton
      >
    </div>
    <div v-if="fields[0]?.key === control.key" class="backup">
      <input ref="input" type="file" hidden accept=".json,application/json" @change="upload" />
      <p>
        {{ fields.map((c) => c.label).join('、') }}共用一份 JSON 备份。{{
          draft.protected ? '受保护预设不支持导出。' : ''
        }}
      </p>
      <div class="tools">
        <AppButton size="sm" @click="input?.click()">导入设定</AppButton>
        <AppButton v-if="!draft.protected" size="sm" @click="download">导出设定</AppButton>
      </div>
      <template v-if="incoming.length">
        <p>
          {{
            incoming.map((c) => c.label + ' ' + c.rows.length + ' 条').join('，')
          }}。追加时跳过重复内容。
        </p>
        <div class="tools">
          <AppButton size="sm" @click="applyImport(false)">追加合并</AppButton>
          <AppButton size="sm" @click="applyImport(true)">覆盖当前</AppButton>
          <AppButton size="sm" variant="ghost" @click="incoming = []">取消</AppButton>
        </div>
      </template>
      <p v-if="status" role="status">{{ status }}</p>
    </div>
  </div>
</template>

<style scoped src="./settings-chrome.css"></style>
<style scoped>
.notes,
.backup,
.note {
  display: grid;
  gap: var(--theme-spacing-sm);
  min-width: 0;
}
.backup {
  padding-top: var(--theme-spacing-sm);
  border-top: 1px solid var(--theme-card-border);
}
.backup p {
  font-size: 0.8125rem;
  color: var(--theme-text-muted);
  line-height: 1.55;
  margin: 0;
}
.tools,
.tools label {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--theme-spacing-xs);
}
.tools .app-btn {
  min-height: 34px;
  white-space: normal;
  overflow-wrap: anywhere;
}
.tools label {
  margin-right: auto;
  font-size: 0.8125rem;
}
.protected-note-badge {
  font-size: 0.75rem;
  color: var(--theme-text-muted);
}
textarea {
  width: 100%;
  min-width: 0;
  line-height: 1.55;
  resize: vertical;
}
</style>
