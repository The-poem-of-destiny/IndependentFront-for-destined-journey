<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from 'vue';
import { storeToRefs } from 'pinia';
import {
  useWorkshopCardAccessStore,
  type WorkshopCardPermissions,
} from '../../stores/workshop-card-access-store';
import { WorkshopResourceError } from '../../lib/workshop-resources';
import { useSettingsStore } from '../../stores/settings-store';
import AppModal from '../shared/AppModal.vue';
import AppButton from '../shared/AppButton.vue';

const access = useWorkshopCardAccessStore();
const { projects, editing } = storeToRefs(access);
const settings = useSettingsStore().settings;
const selected = computed(
  () => projects.value.find((p) => p.projectId === editing.value) ?? projects.value[0],
);
const choice = ref<WorkshopCardPermissions>({ scripts: false, read: false, images: false });
const saving = ref(false);
const pending = computed(
  () => saving.value || (!!selected.value && access.pending.has(selected.value.projectId)),
);
const error = ref('');
watch(
  () => choice.value.scripts,
  (enabled) => {
    if (!enabled) {
      choice.value.read = false;
      choice.value.prompts = false;
      choice.value.resources = false;
      choice.value.records = false;
    }
  },
);
watch(
  () => choice.value.write,
  (enabled) => {
    if (!enabled) {
      choice.value.inventory = false;
      choice.value.section = false;
    }
  },
);
watch(
  () => choice.value.read,
  (read) => {
    if (!read) choice.value.write = false;
  },
);
watch(
  [selected, () => selected.value && access.grants.get(selected.value.projectId)],
  ([, previous]) => {
    error.value = '';
    choice.value = previous
      ? { ...previous.permissions }
      : { scripts: false, read: false, images: false };
  },
  { immediate: true },
);

let submitting: string | undefined;
function close() {
  if (submitting) access.cancel(submitting);
  submitting = undefined;
  editing.value = undefined;
}
async function revoke() {
  if (!selected.value) return;
  const project = selected.value;
  submitting = undefined;
  try {
    if (await access.authorize(project, { scripts: false, images: false, read: false })) close();
  } catch {
    error.value = '无法撤销本机记录，请检查浏览器存储。';
  }
}
onUnmounted(close);
async function save() {
  if (!selected.value || pending.value) return;
  saving.value = true;
  submitting = selected.value.projectId;
  try {
    if (await access.authorize(selected.value, { ...choice.value })) close();
    else error.value = '作品或权限已变化，请重新确认。';
  } catch (reason) {
    error.value =
      reason instanceof WorkshopResourceError
        ? reason.message
        : '无法保存全局权限。请允许本地存储，并通过本机地址或 HTTPS 打开。';
  } finally {
    submitting = undefined;
    saving.value = false;
  }
}
</script>

<template>
  <AppModal v-if="selected" open title="工坊内容" size="sm" @close="close">
    <form class="card-access" @submit.prevent="save">
      <select
        v-if="projects.length > 1"
        aria-label="工坊项目"
        :value="selected.projectId"
        :disabled="saving"
        @change="editing = ($event.target as HTMLSelectElement).value"
      >
        <option v-for="project in projects" :key="project.projectId" :value="project.projectId">
          {{ project.name }} · {{ project.version }}
        </option>
      </select>
      <strong v-else>{{ selected.name }} · {{ selected.version }}</strong>
      <label v-if="selected.imageCount">
        <input
          v-model="choice.images"
          type="checkbox"
          :disabled="(!settings.remoteAssetsEnabled && !choice.images) || pending"
        />
        <span
          >加载卡片图片
          <small v-if="settings.remoteAssetsEnabled"
            >{{ selected.imageCount }} 张 · {{ selected.hosts.join('、') }}</small
          >
          <small v-else>远程素材已关闭，当前不会加载</small>
        </span>
      </label>
      <template v-if="selected.scripts">
        <label>
          <input v-model="choice.scripts" type="checkbox" :disabled="pending" />
          <span>运行交互脚本<small>卡片可追加行动到输入框，发送仍需手动操作。</small></span>
        </label>
        <label>
          <input v-model="choice.read" type="checkbox" :disabled="!choice.scripts || pending" />
          <span>允许读取主角状态、背包和命运点</span>
        </label>
        <label>
          <input v-model="choice.write" type="checkbox" :disabled="!choice.read || pending" />
          <span>允许申请保存作品变量和扣除命运点<small>每次写入前由你确认。</small></span>
        </label>
        <label v-if="choice.write">
          <input v-model="choice.inventory" type="checkbox" :disabled="pending" />
          <span>允许申请变动物品和兑换命运点</span>
        </label>
        <label v-if="choice.write && selected.extendsPages">
          <input v-model="choice.section" type="checkbox" :disabled="pending" />
          <span
            >允许独立页面申请编辑主角的一组数据<small
              >每次核对改动后保存，编辑器将独立显示。</small
            ></span
          >
        </label>
        <label v-if="selected.dependencies.length">
          <input
            v-model="choice.resources"
            type="checkbox"
            :disabled="
              !choice.scripts || (!settings.remoteAssetsEnabled && !choice.resources) || pending
            "
          />
          <span
            >加载外部脚本和页面，允许作品联动
            <small v-if="settings.remoteAssetsEnabled"
              >{{ selected.dependencies.length }} 个入口及同站静态数据 ·
              {{ selected.origins.join('、') }}</small
            >
            <small v-else>远程素材已关闭，当前不会加载</small>
          </span>
        </label>
        <label v-else-if="selected.extendsPages">
          <input
            v-model="choice.resources"
            type="checkbox"
            :disabled="!choice.scripts || pending"
          />
          <span>允许与已授权的状态页联动</span>
        </label>
        <label v-if="selected.pages">
          <input v-model="choice.records" type="checkbox" :disabled="!choice.scripts || pending" />
          <span>允许读取本作及联动作品匹配的历史正文片段</span>
        </label>
        <small v-if="access.issues.get(selected.projectId)" role="alert">{{
          access.issues.get(selected.projectId)
        }}</small>
        <label v-if="selected.prompts">
          <input v-model="choice.prompts" type="checkbox" :disabled="!choice.scripts || pending" />
          <span>允许在后续对话中附加作品提示词</span>
        </label>
      </template>
      <small
        >本机所有启用该作品的存档共用。只授权信任的作品，第三方脚本可能泄露卡片或角色信息。</small
      >
      <small v-if="error" role="alert">{{ error }}</small>
    </form>
    <template #footer>
      <AppButton @click="close">取消</AppButton>
      <AppButton v-if="pending && !saving" @click="revoke">撤销授权</AppButton>
      <AppButton variant="primary" :loading="pending" @click="save">保存全局权限</AppButton>
    </template>
  </AppModal>
</template>

<style scoped>
.card-access {
  display: grid;
  gap: var(--theme-spacing-md);
  overflow-wrap: anywhere;
}
.card-access select {
  width: 100%;
  min-width: 0;
  font: inherit;
  color: var(--theme-text-primary);
  background: var(--theme-card-bg);
  border: 1px solid var(--theme-card-border);
  border-radius: var(--theme-radius-sm);
  padding: var(--theme-spacing-sm);
}
.card-access label {
  display: flex;
  align-items: center;
  gap: var(--theme-spacing-sm);
  min-height: 36px;
  cursor: pointer;
}
.card-access input {
  flex-shrink: 0;
  accent-color: var(--theme-primary);
}
.card-access label:has(:disabled) {
  cursor: default;
  color: var(--theme-text-secondary);
}
.card-access small {
  display: block;
  color: var(--theme-text-secondary);
  line-height: 1.6;
}
.card-access [role='alert'] {
  color: var(--theme-error);
}
</style>
