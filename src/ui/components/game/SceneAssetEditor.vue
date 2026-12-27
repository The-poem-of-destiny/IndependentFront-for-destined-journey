<script setup lang="ts">
import { computed, ref, toRaw } from 'vue';
import { RARITY_LEVELS } from '@engine/content/field-enums';
import { deepEqualVars } from '@engine/ejs/ejs-vars-diff';
import { safeKey } from '@engine/turn/actions/shared';
import { confirmDialog } from '../../lib/confirm-dialog';
import type { AssetEditDraft, SceneAsset } from '../../lib/turn-overview';
import AppButton from '../shared/AppButton.vue';
import AppModal from '../shared/AppModal.vue';

const props = defineProps<{
  asset: SceneAsset;
  busy: boolean;
  blocked?: boolean;
  error?: string;
}>();
const emit = defineEmits<{ save: [draft: AssetEditDraft]; close: [] }>();

// 只编辑副本。主资产和内部项共用表单，切换对象时保留各自输入。
const draft = ref({
  ...props.asset,
  tags: [...props.asset.tags],
  contents: props.asset.contents.map((item) => ({
    ...item,
    tags: [...item.tags],
    effects: item.effects.map(([key, value]): [string, string] => [key, value]),
  })),
});
const initial = JSON.stringify(draft.value);
const dirty = computed(() => JSON.stringify(draft.value) !== initial);
const selected = ref(-1);
const child = computed(() => draft.value.contents[selected.value]);
const current = computed(() => child.value ?? draft.value);
const originalQuality = computed(
  () => (props.asset.contents[selected.value] ?? props.asset).quality,
);
const qualities: readonly string[] = RARITY_LEVELS;
const validation = ref('');

function changeQuantity(event: Event) {
  const input = event.target as HTMLInputElement;
  child.value.quantity = !input.value && !input.validity.badInput ? undefined : input.valueAsNumber;
}

function validate(index: number) {
  const item = draft.value.contents[index];
  const before = props.asset.contents[index];
  const tags = (item ?? draft.value).tags;
  // 历史记录可能含有非标准值，未修改的字段仍由原卡原样保留。
  if (!deepEqualVars(tags, (before ?? props.asset).tags)) {
    const labels = tags.map((tag) => tag.trim());
    if (labels.includes('')) return '请填写或移除空白标签。';
    if (new Set(labels).size !== labels.length) return '标签不能重复。';
  }
  if (!item) return '';
  if (
    before.quantity !== item.quantity &&
    (item.quantity === undefined || !Number.isSafeInteger(item.quantity) || item.quantity < 0)
  )
    return '数量须为非负整数。';
  if (deepEqualVars(item.effects, before.effects)) return '';
  const keys = item.effects.map(([key]) => key.trim());
  if (keys.some((key) => !safeKey(key))) return '请填写有效的效果名。';
  if (new Set(keys).size !== keys.length) return '效果名不能重复。';
  if (item.effects.some(([, value]) => !value.trim())) return '请填写效果内容或移除该项。';
  return '';
}

function save() {
  if (props.busy || props.blocked || !dirty.value) return;
  for (let i = -1; i < draft.value.contents.length; i++) {
    validation.value = validate(i);
    if (validation.value) {
      selected.value = i;
      return;
    }
  }
  emit('save', structuredClone(toRaw(draft.value)));
}

async function cancel() {
  if (props.busy) return;
  if (
    dirty.value &&
    !(await confirmDialog({
      title: '放弃修改',
      message: '放弃所有未保存的资产修改？',
      confirmLabel: '放弃修改',
      cancelLabel: '继续编辑',
      danger: true,
    }))
  )
    return;
  if (!props.busy) emit('close');
}
</script>

<template>
  <AppModal open title="编辑资产" size="lg" :closable="!busy" @close="cancel">
    <fieldset class="asset-editor" :disabled="busy" @input="validation = ''">
      <label v-if="draft.contents.length">
        编辑对象
        <select v-model="selected">
          <option :value="-1">{{ draft.name }}</option>
          <optgroup label="内部资产">
            <option v-for="(item, index) in draft.contents" :key="item.id" :value="index">
              {{ item.name }}
            </option>
          </optgroup>
        </select>
      </label>
      <strong v-else>{{ draft.name }}</strong>
      <div :key="selected" class="asset-fields">
        <div class="pair">
          <label
            >品质
            <select v-model="current.quality">
              <option value="">无</option>
              <option v-if="originalQuality && !qualities.includes(originalQuality)">
                {{ originalQuality }}
              </option>
              <option v-for="q in qualities" :key="q">{{ q }}</option>
            </select>
          </label>
          <label v-if="child"
            >数量
            <input type="number" min="0" step="1" :value="child.quantity" @input="changeQuantity" />
          </label>
          <label v-else>类型<input v-model="draft.type" /></label>
        </div>
        <label v-if="!child">位置<input v-model="draft.location" /></label>
        <label v-if="!child">结算<textarea v-model="draft.settlement" rows="2" /></label>
        <label
          >{{ child ? '总占用空间' : '总空间' }}<textarea v-model="current.space" rows="2" />
        </label>
        <div class="line">
          <span>标签</span>
          <AppButton type="button" size="sm" variant="ghost" @click="current.tags.push('')"
            >添加标签</AppButton
          >
        </div>
        <div v-for="(_, index) in current.tags" :key="index" class="line">
          <input v-model="current.tags[index]" :aria-label="'标签 ' + (index + 1)" />
          <AppButton
            type="button"
            variant="ghost"
            :aria-label="'移除标签 ' + (index + 1)"
            @click="current.tags.splice(index, 1)"
            >×</AppButton
          >
        </div>
        <label>描述<textarea v-model="current.description" rows="3" /></label>
        <template v-if="child">
          <div class="line">
            <span>效果</span>
            <AppButton type="button" size="sm" variant="ghost" @click="child.effects.push(['', ''])"
              >添加效果</AppButton
            >
          </div>
          <div v-for="(effect, index) in child.effects" :key="index" class="effect">
            <input v-model="effect[0]" placeholder="效果名" :aria-label="'效果名 ' + (index + 1)" />
            <textarea
              v-model="effect[1]"
              rows="2"
              placeholder="效果内容"
              :aria-label="'效果内容 ' + (index + 1)"
            />
            <AppButton
              type="button"
              variant="ghost"
              :aria-label="'移除效果 ' + (index + 1)"
              @click="child.effects.splice(index, 1)"
              >×</AppButton
            >
          </div>
        </template>
      </div>
    </fieldset>
    <template #footer>
      <div class="asset-editor-footer">
        <span v-if="validation || error" role="alert">{{ validation || error }}</span>
        <AppButton type="button" :disabled="busy" @click="cancel">取消</AppButton>
        <AppButton
          type="button"
          variant="primary"
          :loading="busy"
          :disabled="blocked || !dirty"
          @click="save"
          >保存修改</AppButton
        >
      </div>
    </template>
  </AppModal>
</template>

<style scoped>
.asset-editor,
.asset-fields,
label,
.pair,
.effect {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--theme-spacing-md);
  min-width: 0;
}
.asset-editor {
  padding: 0;
  border: 0;
  margin: 0;
  font-size: 0.8125rem;
  color: var(--theme-text-secondary);
  overflow-wrap: anywhere;
}
.asset-editor strong {
  font: 600 1.125rem/1.4 var(--theme-font-title);
  color: var(--theme-text-primary);
}
.pair {
  grid-template-columns: repeat(2, minmax(0, 1fr));
}
.effect {
  grid-template-columns: minmax(0, 1fr) minmax(0, 2fr) auto;
  align-items: start;
  gap: var(--theme-spacing-sm);
}
label {
  gap: var(--theme-spacing-xs);
}
.line,
.asset-editor-footer {
  display: flex;
  gap: var(--theme-spacing-sm);
  align-items: center;
  justify-content: space-between;
}
.asset-editor-footer {
  flex: 1;
  flex-wrap: wrap;
  justify-content: flex-end;
}
[role='alert'] {
  margin-inline-end: auto;
  font-size: 0.8125rem;
  color: var(--theme-error);
  overflow-wrap: anywhere;
}
input,
select,
textarea {
  border: 1px solid var(--theme-card-border);
  border-radius: var(--theme-radius-sm);
  background: var(--theme-surface-muted);
  color: var(--theme-text-primary);
  line-height: 1.5;
  width: 100%;
  min-width: 0;
  padding: var(--theme-spacing-sm);
}
textarea {
  resize: vertical;
}
input:focus,
select:focus,
textarea:focus {
  border-color: var(--theme-primary);
}
.asset-editor button {
  min-height: 2.25rem;
}
@media (max-width: 34rem) {
  .effect {
    grid-template-columns: minmax(0, 1fr) auto;
  }
  .effect textarea {
    grid-row: 2;
    grid-column: 1 / -1;
  }
  .pair {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
