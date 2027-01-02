<script setup lang="ts">
import { computed, inject, onScopeDispose, ref, shallowRef, watch } from 'vue';
import {
  getActivePackPayload,
  isProtectedContentInstalled,
  subscribePackRuntime,
} from '@engine/content/pack-runtime';
import {
  backgroundRevision,
  backgroundStatus,
  cleanupBackgrounds,
  importBackgroundZip,
} from '../../../lib/background-library';
import { backgroundMigrationError } from '../../../lib/legacy-backgrounds';
import AppButton from '../../shared/AppButton.vue';
import AppCard from '../../shared/AppCard.vue';
import { assetDialogsKey } from './dialogs';

const dialogs = inject(assetDialogsKey)!;
const active = shallowRef(getActivePackPayload());
const locked = ref(!active.value && isProtectedContentInstalled());
const rows = computed(() =>
  active.value?.novelBackgroundFormat === 2 ? active.value.novelBackgrounds : undefined,
);
const status = shallowRef<Awaited<ReturnType<typeof backgroundStatus>>>();
const fileInput = ref<HTMLInputElement>();
const progress = ref('');
const message = ref('');
const error = ref('');
const busy = ref(false);
const controller = shallowRef<AbortController>();
const missing = computed(() => {
  const installed = new Set(status.value?.available);
  return rows.value?.filter((r) => r.sha256 && !installed.has(r.sha256)) ?? [];
});
const mb = (size: number) => (size / 1000000).toFixed(1) + ' MB';
let revision = 0;
const unsubscribe = subscribePackRuntime(() => {
  active.value = getActivePackPayload();
  locked.value = !active.value && isProtectedContentInstalled();
});
onScopeDispose(() => {
  revision++;
  unsubscribe();
  controller.value?.abort();
});

async function refresh(verify = false) {
  const current = rows.value;
  if (!current?.length) return;
  const token = ++revision;
  try {
    const result = await backgroundStatus(current, verify);
    if (token === revision) status.value = result;
    if (verify && current === rows.value)
      message.value = '已校验，' + result.installed + ' 张可用。';
  } catch (err) {
    if (token === revision) error.value = String(err);
  }
}
watch(
  rows,
  () => {
    revision++;
    controller.value?.abort();
    status.value = undefined;
    error.value = message.value = '';
    void refresh();
  },
  { immediate: true },
);
watch(backgroundRevision, () => {
  if (!busy.value) void refresh();
});

async function run(action: () => Promise<void>) {
  const current = rows.value;
  if (!current?.length || busy.value) return;
  busy.value = true;
  error.value = message.value = '';
  try {
    await action();
  } catch (err) {
    if (current === rows.value) error.value = err instanceof Error ? err.message : String(err);
  } finally {
    controller.value = undefined;
    progress.value = '';
    busy.value = false;
    if (current === rows.value) await refresh();
    else message.value = '';
  }
}
function importFiles() {
  const files = Array.from(fileInput.value?.files ?? []);
  if (fileInput.value) fileInput.value.value = '';
  const current = rows.value;
  if (!current || !files.length) return;
  void run(async () => {
    const abort = new AbortController();
    controller.value = abort;
    let added = 0,
      skipped = 0,
      rejected = 0;
    for (const file of files) {
      if (abort.signal.aborted) break;
      progress.value = file.name;
      const result = await importBackgroundZip(file, current, {
        signal: abort.signal,
        onProgress: (done, total) => {
          progress.value = file.name + ' · ' + done + ' / ' + total;
        },
      });
      added += result.added;
      skipped += result.skipped;
      rejected += result.rejected;
      message.value =
        '新增或修复 ' +
        added +
        ' 张，已有 ' +
        skipped +
        ' 张' +
        (rejected ? '，不匹配 ' + rejected + ' 张。请核对内容包版本。' : '。');
    }
  });
}
async function cleanup() {
  const current = rows.value;
  const files = status.value?.unusedFiles;
  const count = files?.length;
  if (!current || !count) return;
  const confirmed = await dialogs.askConfirm({
    title: '清理未使用的背景',
    message:
      '将移除当前内容包未引用的 ' +
      count +
      ' 张本地背景。使用旧内容包时可能需要重新导入 ZIP。角色素材和存档不受影响。',
    confirmLabel: '清理',
    danger: true,
  });
  if (!confirmed || current !== rows.value || count !== status.value?.unused) return;
  await run(async () => {
    const removed = await cleanupBackgrounds(current, { apply: true, confirmed: files });
    message.value = '已清理 ' + removed + ' 张背景。';
  });
}
</script>

<template>
  <AppCard padding="md" class="background-library">
    <template v-if="rows?.length">
      <div class="heading">
        <h4>视觉小说背景</h4>
        <span>内容包 {{ active?.packVersion }}</span>
      </div>
      <template v-if="status">
        <div class="coverage">
          <strong>{{ status.installed }} / {{ rows.length }} 张</strong
          ><span>本地占用 {{ mb(status.usedBytes) }}</span>
        </div>
        <progress :value="status.installed" :max="rows.length" aria-label="已安装背景"></progress>
        <details v-if="missing.length">
          <summary>缺少 {{ missing.length }} 张 · {{ mb(status.missingBytes) }}</summary>
          <ul>
            <li v-for="row in missing" :key="row.id">{{ row.code }} {{ row.tag }}</li>
          </ul>
        </details>
        <p v-else>背景已齐全</p>
      </template>
      <p v-else-if="!error">正在读取本地素材…</p>
      <p v-if="backgroundMigrationError && missing.length" class="error">
        旧图迁移未完成，建议导入完整版。{{ backgroundMigrationError }}
      </p>
      <p>选择下载好的完整包或增量 ZIP，无需解压。背景由全部存档共用。</p>
      <div class="actions">
        <AppButton variant="primary" size="sm" :disabled="busy" @click="fileInput?.click()"
          >导入背景素材包</AppButton
        >
        <input
          ref="fileInput"
          hidden
          type="file"
          multiple
          accept=".zip,application/zip"
          aria-label="选择背景 ZIP"
          @change="importFiles"
        />
        <AppButton size="sm" :disabled="busy" @click="run(() => refresh(true))"
          >检查完整性</AppButton
        >
        <AppButton v-if="status?.unused" variant="ghost" size="sm" :disabled="busy" @click="cleanup"
          >清理未使用的 {{ status.unused }} 张</AppButton
        >
        <AppButton v-if="controller" size="sm" variant="ghost" @click="controller.abort()"
          >取消导入</AppButton
        >
      </div>
      <p v-if="busy">{{ progress || '正在处理…' }}</p>
      <p role="status">{{ message }}</p>
      <p v-if="error" role="alert" class="error">{{ error }}</p>
    </template>
    <p v-else-if="locked">请先解锁内容包。</p>
    <p v-else-if="active?.novelBackgrounds?.length">
      当前内容包内嵌 {{ active.novelBackgrounds.length }} 张背景。升级后可导入独立背景包。
    </p>
    <p v-else>请先安装带背景索引的内容包。</p>
  </AppCard>
</template>
<style scoped>
.background-library {
  font-size: 0.9rem;
  color: var(--theme-text-secondary);
  overflow-wrap: anywhere;
}
.heading,
.coverage,
.actions {
  display: flex;
  gap: var(--theme-spacing-sm);
  flex-wrap: wrap;
  align-items: center;
}
.heading,
.coverage {
  justify-content: space-between;
}
h4,
strong {
  color: var(--theme-text-primary);
  font-size: 1rem;
  margin: 0;
}
.coverage {
  margin-top: var(--theme-spacing-lg);
}
progress {
  width: 100%;
  height: 0.6rem;
  margin: 0.6rem 0;
  accent-color: var(--theme-primary);
}
summary {
  cursor: pointer;
}
ul {
  max-height: 12rem;
  overflow: auto;
  list-style: none;
  padding: 0;
  line-height: 1.8;
}
p {
  margin: 0.8rem 0;
}
p:empty {
  display: none;
}
.error {
  color: var(--theme-error);
}
</style>
