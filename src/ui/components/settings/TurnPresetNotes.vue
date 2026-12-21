<script setup lang="ts">
import type { PresetValues } from '@engine/turn/presets';
import AppButton from '../shared/AppButton.vue';

defineProps<{ label: string }>();
const notes = defineModel<PresetValues['userSettings']>({ required: true });

function move(index: number, offset: number) {
  const list = notes.value.slice();
  const [item] = list.splice(index, 1);
  list.splice(index + offset, 0, item);
  notes.value = list;
}
function add() {
  notes.value = [...notes.value, { id: crypto.randomUUID(), enabled: true, text: '' }];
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
        </label>
        <AppButton size="sm" variant="ghost" :disabled="i === 0" @click="move(i, -1)"
          >上移</AppButton
        >
        <AppButton size="sm" variant="ghost" :disabled="i === notes.length - 1" @click="move(i, 1)"
          >下移</AppButton
        >
        <AppButton size="sm" variant="ghost" @click="notes.splice(i, 1)">移除</AppButton>
      </div>
      <textarea
        v-model="item.text"
        rows="3"
        :aria-label="label + '第 ' + (i + 1) + ' 条内容'"
        placeholder="输入一条设定"
        class="form-input"
      ></textarea>
    </div>
    <AppButton size="sm" @click="add">添加{{ label }}</AppButton>
  </div>
</template>

<style scoped src="./settings-chrome.css"></style>
<style scoped>
.notes,
.note {
  display: grid;
  gap: var(--theme-spacing-sm);
  min-width: 0;
}
.notes > .app-btn {
  justify-self: start;
}
.tools,
.tools label {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--theme-spacing-xs);
}
.tools label {
  margin-right: auto;
  font-size: 0.8125rem;
}
textarea {
  width: 100%;
  min-width: 0;
  line-height: 1.55;
  resize: vertical;
}
</style>
