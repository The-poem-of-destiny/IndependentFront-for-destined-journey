<script setup lang="ts">
import { ref, shallowRef, watch } from 'vue';
import { FloorStore } from '@engine/turn/floor-store';
import { forgetFloorPlugins } from '@ui/lib/floor-plugin-saves';
import { clearTurnSavePreference } from '@ui/lib/turn-presets';
import {
  acquireSaveTabLock,
  isSaveLockedElsewhere,
  SAVE_DELETE_LOCKED_MESSAGE,
} from '@ui/lib/save-tab-lock';
import AppButton from '../shared/AppButton.vue';
import AppModal from '../shared/AppModal.vue';
import FloorImageExport from '../shared/FloorImageExport.vue';
import { useUIStore } from '../../stores/ui-store';

const props = defineProps<{ saveId: string; disabled: boolean }>();
const emit = defineEmits<{ removed: [] }>();
type Preview = Awaited<ReturnType<FloorStore['prepareRemoval']>>;
const preview = shallowRef<Preview>();
const verified = shallowRef<Awaited<ReturnType<Preview['verify']>>>();
const picker = ref<HTMLInputElement>();
const open = ref(false);
const busy = ref('');
const error = ref('');
const downloaded = ref('');
const packing = ref(false);
const ui = useUIStore();

function close() {
  open.value = false;
  packing.value = false;
  preview.value = undefined;
  verified.value = undefined;
  downloaded.value = '';
  error.value = '';
}

watch([() => props.saveId, () => props.disabled], close);

async function run(label: string, action: () => Promise<void>) {
  if (busy.value || props.disabled) return;
  busy.value = label;
  error.value = '';
  try {
    await action();
  } catch (reason) {
    error.value = reason instanceof Error ? reason.message : '操作失败，存档已保留。';
  } finally {
    busy.value = '';
  }
}

function inspect() {
  return run('正在读取存档', async () => {
    open.value = true;
    if (await isSaveLockedElsewhere(props.saveId)) throw new Error(SAVE_DELETE_LOCKED_MESSAGE);
    const store = new FloorStore();
    try {
      const result = await store.prepareRemoval(props.saveId);
      if (open.value) preview.value = result;
    } finally {
      store.close();
    }
  });
}
defineExpose({ inspect });

function download() {
  const plan = preview.value;
  if (!plan || props.disabled || busy.value) return;
  verified.value = undefined;
  downloaded.value = '';
  error.value = '';
  try {
    const url = URL.createObjectURL(new Blob([plan.backup], { type: 'application/json' }));
    try {
      const link = document.createElement('a');
      link.href = url;
      link.download = 'pod-if-card-' + Date.now() + '.json';
      link.click();
      downloaded.value = link.download;
    } finally {
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
  } catch {
    error.value = '无法下载备份。请检查浏览器下载权限后重试。';
  }
}

function verify(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  const plan = preview.value;
  if (!file || !plan || !downloaded.value) return;
  return run('正在校验备份', async () => {
    verified.value = undefined;
    const apply = await plan.verify(await file.text());
    if (open.value) verified.value = apply;
  });
}

function remove() {
  const apply = verified.value;
  if (!apply) return;
  return run('正在删除存档', async () => {
    const saveId = props.saveId;
    const lock = await acquireSaveTabLock(saveId);
    if (!lock) throw new Error(SAVE_DELETE_LOCKED_MESSAGE);
    const store = new FloorStore();
    try {
      if (!open.value || props.saveId !== saveId || props.disabled || verified.value !== apply)
        return;
      await apply(store);
      try {
        await forgetFloorPlugins(saveId);
      } catch (reason) {
        console.warn('[save-manager] 清理插件确认失败', reason);
        ui.toast('存档已删除，但本机插件确认记录清理失败。', 'warning');
      }
      try {
        await clearTurnSavePreference(saveId);
      } catch (reason) {
        console.warn('[save-manager] 清理原卡存档预设偏好失败', reason);
      }
      close();
      emit('removed');
    } finally {
      store.close();
      lock.release();
      // 提交失败也不能沿用旧预检，尤其是另一标签页已经改变了进度时。
      preview.value = undefined;
      verified.value = undefined;
    }
  });
}
</script>

<template>
  <AppButton size="sm" variant="ghost" :disabled="disabled || !!busy" @click="inspect"
    >删除存档</AppButton
  >
  <AppModal v-if="open" open title="删除原卡存档" size="sm" :closable="!busy" @close="close">
    <div class="removal">
      <p>存档标识 {{ saveId }}</p>
      <template v-if="preview">
        <p>将永久删除本机的 {{ preview.floors }} 楼，共 {{ preview.branches }} 条分支。</p>
        <p v-if="preview.images || preview.appearances">
          本档的 {{ preview.images }} 条插画记录和
          {{ preview.appearances }} 份角色外貌也将删除，JSON 备份可恢复这些记录。
        </p>
        <template v-if="preview.storedImages">
          <p>
            包括收藏在内的 {{ preview.storedImages }} 张图片文件将永久删除。JSON
            无法恢复原图，请先下载并检查插画
            ZIP。压缩包还包含场景描述和提示词，分享图片时请先解压并单独发送。
          </p>
          <FloorImageExport :save-id="saveId" :disabled="!!busy" @busy="packing = $event" />
        </template>
        <p>
          备份包含私人剧情、原始回复和已保存的请求。请妥善保管。删除后可通过「导入备份」恢复为独立存档，继续游玩需要匹配的原卡版本。
        </p>
        <AppButton :disabled="!!busy" @click="download">下载单档备份</AppButton>
        <template v-if="downloaded">
          <p>请重新选择刚保存的 {{ downloaded }}，校验通过后才能删除。</p>
          <AppButton :disabled="!!busy" @click="picker?.click()">选择备份校验</AppButton>
          <input ref="picker" type="file" hidden accept=".json,application/json" @change="verify" />
        </template>
        <p v-if="verified" role="status">备份校验通过。请确认是否删除本机存档。</p>
      </template>
      <p v-if="busy" role="status">{{ busy }}</p>
      <p v-if="error" role="alert">{{ error }}</p>
    </div>
    <template #footer>
      <AppButton :disabled="!!busy" @click="close">保留存档</AppButton>
      <AppButton
        variant="danger"
        :disabled="disabled || !!busy || packing || !verified"
        @click="remove"
        >确认删除</AppButton
      >
    </template>
  </AppModal>
</template>

<style scoped>
.removal {
  display: grid;
  gap: var(--theme-spacing-md);
  overflow-wrap: anywhere;
}
.removal p {
  margin: 0;
  line-height: 1.6;
}
.removal [role='alert'] {
  color: var(--theme-error);
}
</style>
