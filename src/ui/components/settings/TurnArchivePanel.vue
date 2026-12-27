<script setup lang="ts">
import { ref, shallowRef } from 'vue';
import { FloorStore } from '@engine/turn/floor-store';
import { exportTurnArchive, previewTurnArchive, type ArchivePreview } from '@engine/turn/archive';
import { useNsfwText } from '@ui/composables/useNsfwText';
import { turnNarrativeText } from '@ui/lib/turn-narrative';
import { isWebPreviewLocked, notifyWebPreviewClosed } from '@ui/lib/web-preview-lock';
import { isSceneImageGenerationPaused } from '@ui/lib/scene-image-availability';
import TurnArchiveReader from '../game/TurnArchiveReader.vue';
import AppButton from '../shared/AppButton.vue';
import AppCard from '../shared/AppCard.vue';

const input = ref<HTMLInputElement>();
const preview = shallowRef<ArchivePreview>();
const working = ref(false);
const status = ref('');
const errors = ref<string[]>([]);
const filter = useNsfwText();
const directory = shallowRef<Awaited<ReturnType<FloorStore['list']>>>([]);
const readerId = ref('');

function browse() {
  if (isWebPreviewLocked()) {
    notifyWebPreviewClosed();
    return;
  }
  return run('正在读取原卡存档目录', async () => {
    const store = new FloorStore();
    try {
      directory.value = (await store.list())
        .filter((row) => !row.saveId.startsWith('lab-'))
        .reverse();
      status.value = directory.value.length
        ? '共 ' + directory.value.length + ' 份存档。只读查阅无需加载原卡。'
        : '本机还没有原卡存档，可先导入备份。';
    } finally {
      store.close();
    }
  });
}

function title(id: string) {
  const stamp = /^card-(\d+)-/.exec(id)?.[1];
  return stamp ? new Date(Number(stamp)).toLocaleString('zh-CN') : '恢复档 · ' + id.slice(-8);
}

async function run(label: string, task: () => Promise<void>) {
  if (working.value) return;
  working.value = true;
  status.value = label;
  errors.value = [];
  try {
    await task();
  } catch (error) {
    status.value = '';
    errors.value = [error instanceof Error ? error.message : '无法处理原卡备份'];
  } finally {
    working.value = false;
  }
}

function download() {
  return run('正在逐档导出', async () => {
    const store = new FloorStore();
    try {
      const archive = await exportTurnArchive(store);
      errors.value = archive.errors;
      if (!archive.count) {
        status.value = archive.errors.length ? '没有可导出的完整存档' : '本机还没有原卡存档';
        return;
      }
      const url = URL.createObjectURL(new Blob(archive.parts, { type: 'application/json' }));
      try {
        const link = document.createElement('a');
        link.href = url;
        link.download =
          'pod-if-archive-' + (archive.errors.length ? 'partial-' : '') + Date.now() + '.json';
        link.click();
      } finally {
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
      status.value =
        '已生成 ' +
        archive.count +
        ' 份存档的备份' +
        (archive.errors.length ? '，另有 ' + archive.errors.length + ' 份未导出' : '');
    } finally {
      store.close();
    }
  });
}

function openInspect() {
  if (isWebPreviewLocked()) {
    notifyWebPreviewClosed();
    return;
  }
  input.value?.click();
}

function openReader(saveId: string) {
  if (isWebPreviewLocked()) {
    notifyWebPreviewClosed();
    return;
  }
  readerId.value = saveId;
}

function inspect(event: Event) {
  const picker = event.target as HTMLInputElement;
  const file = picker.files?.[0];
  picker.value = '';
  if (isWebPreviewLocked()) {
    notifyWebPreviewClosed();
    return;
  }
  if (!file) return;
  return run('正在校验文件，尚未写入', async () => {
    preview.value = undefined;
    const result = await previewTurnArchive(await file.text(), { allowSingle: true });
    errors.value = result.errors;
    status.value =
      file.name +
      ' · 预检通过 ' +
      result.count +
      ' 份，共 ' +
      result.floors +
      ' 楼。已跳过 ' +
      result.duplicates +
      ' 份重复项、' +
      result.errors.length +
      ' 份无效存档。尚未写入。';
    if (result.count) preview.value = result;
  });
}

function confirm() {
  if (isWebPreviewLocked()) {
    notifyWebPreviewClosed();
    return;
  }
  const batch = preview.value;
  if (!batch) return;
  return run('正在逐档恢复', async () => {
    const store = new FloorStore();
    try {
      const result = await batch.apply(store);
      errors.value = [...batch.errors, ...result.errors];
      status.value =
        '已恢复或保留 ' +
        result.count +
        ' 份存档。' +
        (result.errors.length
          ? '另有 ' + result.errors.length + ' 份写入失败，可重新选择文件继续恢复。'
          : '点“查阅原卡存档”即可查看。');
      directory.value = [];
      preview.value = undefined;
    } finally {
      store.close();
    }
  });
}
function cancel() {
  preview.value = undefined;
  status.value = '已取消，未写入存档';
  errors.value = [];
}
</script>

<template>
  <AppCard class="turn-archive" padding="md">
    <h4>原卡存档备份</h4>
    <p>
      换浏览器或清除站点数据前，请点「导出全部原卡存档」，检查是否有漏导的存档。草稿、API
      设置与预设助手偏好需另行保存。
    </p>
    <p>
      JSON 包含各分支的私人剧情、原始回复、请求记录、插画配方和角色外貌。受保护预设不保留请求正文。
      <strong>JSON 不含插画原图。</strong
      ><template v-if="isSceneImageGenerationPaused()">当前版本无法重画。</template
      >请在「存档管理」中逐档点「导出本存档插画 ZIP」并检查文件。
    </p>
    <p>只恢复可信来源的备份。首次恢复跟随默认预设，重复导入保留本机已有进度和偏好。</p>
    <div v-if="!preview" class="actions">
      <AppButton size="sm" :disabled="working" @click="browse">查阅原卡存档</AppButton>
      <AppButton size="sm" variant="secondary" :disabled="working" @click="download"
        >导出全部原卡存档</AppButton
      >
      <AppButton size="sm" variant="secondary" :disabled="working" @click="openInspect"
        >预检单档或批量备份</AppButton
      >
      <input
        ref="input"
        type="file"
        accept=".json,application/json"
        hidden
        :disabled="working"
        @change="inspect"
      />
    </div>
    <p role="status" aria-live="polite">{{ status }}</p>
    <ul v-if="errors.length" role="alert">
      <li v-for="(problem, index) in errors" :key="index">{{ problem }}</li>
    </ul>
    <div
      v-if="!preview && directory.length"
      class="directory"
      aria-label="原卡存档目录"
      role="group"
    >
      <div v-for="item in directory" :key="item.saveId" class="entry">
        <div>
          <strong>{{ filter(item.name) || title(item.saveId) }}</strong>
          <p>{{ turnNarrativeText(filter(item.text)).slice(0, 65) }}</p>
        </div>
        <AppButton
          size="sm"
          variant="secondary"
          :disabled="working || !item.contentId"
          @click="openReader(item.saveId)"
          >只读查阅</AppButton
        >
      </div>
    </div>
    <TurnArchiveReader v-if="readerId" :save-id="readerId" @close="readerId = ''" />
    <template v-if="preview">
      <p>
        仅恢复通过校验的存档，原档不会被覆盖。同一份备份再次导入时保留恢复后的进度。继续游玩需要匹配的原卡版本。
      </p>
      <div class="actions">
        <AppButton variant="primary" size="sm" :loading="working" @click="confirm"
          >确认恢复 {{ preview.count }} 份存档</AppButton
        >
        <AppButton size="sm" variant="ghost" :disabled="working" @click="cancel">取消</AppButton>
      </div>
    </template>
  </AppCard>
</template>

<style scoped>
.turn-archive {
  margin-block-end: var(--theme-spacing-lg);
  overflow-wrap: anywhere;
}
h4 {
  font-family: var(--theme-font-title);
  margin: 0;
}
p,
ul {
  font-size: 0.8125rem;
  line-height: 1.7;
  margin: var(--theme-spacing-sm) 0;
  color: var(--theme-text-secondary);
}
p:empty {
  margin: 0;
}
.actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--theme-spacing-sm);
}
.directory {
  max-height: 20rem;
  overflow: auto;
}
.entry {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: var(--theme-spacing-md);
  align-items: center;
  padding-block: var(--theme-spacing-sm);
  border-top: 1px solid var(--theme-card-border);
  font-size: 0.875rem;
}
.entry p {
  margin-bottom: 0;
}
ul {
  color: var(--theme-error);
  max-height: 12rem;
  overflow: auto;
  padding-inline-start: var(--theme-spacing-xl);
}
</style>
