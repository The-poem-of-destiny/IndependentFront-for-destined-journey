<script setup lang="ts">
import { computed, ref } from 'vue';
import { EQUIP_SLOTS, type EquipSlot } from '@engine/content/field-enums';
import { blockedReason, type LocalAction } from '@engine/turn/actions';
import { itemSlot } from '@engine/turn/actions/inventory';
import { row, visible } from '@engine/turn/actions/shared';
import { giftInput } from '@engine/turn/gift';
import { useFloorUI } from '@ui/lib/floor-ui';
import type { PanelEntry } from '@ui/lib/item-view';
import { useNsfwText } from '@ui/composables/useNsfwText';
import { useUIStore } from '@ui/stores/ui-store';
import AppButton from '../shared/AppButton.vue';

const props = defineProps<{ entry: PanelEntry; disabled: boolean }>();
const floor = useFloorUI()!;
const ui = useUIStore();
const nsfw = useNsfwText();
const name = computed(() => props.entry.row.name);
const equipped = computed(() => props.entry.kind === 'item' && props.entry.row.equippedSlot);
const item = computed(() => row(row(row(floor.stat.主角).背包)[name.value]));
const slot = ref<EquipSlot>('武器');
const fixedSlot = computed(() => itemSlot(item.value));
const people = computed(() => visible(floor.stat.关系列表));
const restriction = computed(() => floor.active && blockedReason(floor.active.data, 'use'));
const pending = ref(false);
const busy = computed(() => props.disabled || floor.blocked || pending.value);
const form = ref<'gift' | 'discard'>();
const quantity = ref(1);
const recipient = ref('');
const gift = computed(() => ({
  item: name.value,
  recipient: recipient.value,
  quantity: quantity.value,
}));
const stock = computed(() => (typeof item.value.数量 === 'number' ? item.value.数量 : undefined));
const canDiscard = computed(
  () =>
    Number.isSafeInteger(quantity.value) &&
    quantity.value > 0 &&
    stock.value !== undefined &&
    quantity.value <= stock.value,
);
function toggle(next: 'gift' | 'discard') {
  form.value = form.value === next ? undefined : next;
  quantity.value = 1;
  recipient.value = '';
}
function stageGift() {
  if (busy.value || !giftInput(gift.value)) return;
  floor.gift(gift.value);
  form.value = undefined;
}
async function send(action: LocalAction) {
  if (busy.value || restriction.value || (action.kind === 'discard' && !canDiscard.value)) return;
  form.value = undefined;
  pending.value = true;
  try {
    await floor.act(action);
  } catch (error) {
    ui.toast(error instanceof Error ? error.message : '操作失败', 'error');
  } finally {
    pending.value = false;
  }
}
</script>

<template>
  <fieldset
    v-if="entry.kind === 'item' || entry.row.type === 'active'"
    class="item-actions"
    :disabled="busy"
  >
    <legend>行动</legend>
    <p v-if="restriction" role="status">{{ restriction }}</p>
    <button v-if="entry.kind === 'skill'" type="button" @click="floor.fill(`我施展「${name}」。`)">
      施展技能 · 写入行动
    </button>
    <button
      v-else-if="equipped"
      type="button"
      :disabled="!!restriction"
      @click="send({ kind: 'unequip', name })"
    >
      卸下
    </button>
    <template v-else>
      <template v-if="fixedSlot || item.类型 === '装备'">
        <label v-if="!fixedSlot"
          >装备位置
          <select v-model="slot" :disabled="!!restriction">
            <option v-for="s in EQUIP_SLOTS" :key="s">{{ s }}</option>
          </select>
        </label>
        <button
          type="button"
          :disabled="!!restriction"
          @click="send({ kind: 'equip', name, slot: fixedSlot ?? slot })"
        >
          穿戴 · {{ fixedSlot ?? slot }}
        </button>
      </template>
      <button
        v-else-if="item.类型 === '消耗品'"
        type="button"
        :disabled="!!restriction"
        @click="send({ kind: 'use', name })"
      >
        使用一件
      </button>
      <button type="button" @click="floor.fill(`我使用「${name}」。`)">使用 · 写入行动</button>
      <button
        v-if="people.length"
        type="button"
        :aria-expanded="form === 'gift'"
        @click="toggle('gift')"
      >
        {{ form === 'gift' ? '取消赠礼' : '赠礼' }}
      </button>
      <button
        v-if="stock && Number.isSafeInteger(stock)"
        type="button"
        :disabled="!!restriction"
        :aria-expanded="form === 'discard'"
        @click="toggle('discard')"
      >
        {{ form === 'discard' ? '取消丢弃' : '丢弃' }}
      </button>
      <div v-if="form === 'discard' && stock !== undefined" class="item-panel">
        <label
          >丢弃数量<input v-model.number="quantity" type="number" min="1" :max="stock" step="1"
        /></label>
        <small v-if="!canDiscard" role="alert">请输入 1 到 {{ stock }} 之间的整数。</small>
        <small v-else role="status"
          >将从背包丢弃「{{ nsfw(name) }}」× {{ quantity }}，剩余
          {{ stock - quantity }} 件。确认后立即生效，可回退到上一楼。</small
        >
        <AppButton
          type="button"
          variant="danger"
          size="sm"
          :disabled="!canDiscard || !!restriction"
          @click="send({ kind: 'discard', name, quantity })"
          >确认丢弃</AppButton
        >
      </div>
      <div v-else-if="form === 'gift'" class="item-panel">
        <label
          >接收人
          <select v-model="recipient">
            <option value="">选择人物</option>
            <option v-for="person in people" :key="person.name" :value="person.name">
              {{ nsfw(person.name) }}
            </option>
          </select>
        </label>
        <label>赠礼数量<input v-model.number="quantity" type="number" min="0" step="any" /></label>
        <small v-if="recipient && !giftInput(gift)" role="alert">请输入大于 0 的数量。</small>
        <small v-else>写入行动后可继续编辑，发送后由剧情决定赠礼结果。</small>
        <button type="button" :disabled="!giftInput(gift)" @click="stageGift">写入行动</button>
      </div>
    </template>
  </fieldset>
</template>

<style scoped>
.item-actions,
.item-panel {
  min-width: 0;
  display: flex;
  gap: var(--theme-spacing-sm);
  flex-wrap: wrap;
  align-items: center;
  font-size: 0.8125rem;
}
.item-actions {
  padding: var(--theme-spacing-sm);
  border: 1px solid var(--theme-card-border);
  border-radius: var(--theme-radius-sm);
}
.item-panel,
p,
small {
  flex-basis: 100%;
}
legend,
p,
small {
  color: var(--theme-text-secondary);
}
button,
select,
input {
  padding: 0.375rem 0.625rem;
  color: var(--theme-text-primary);
  background: var(--theme-card-bg);
  border: 1px solid var(--theme-card-border);
  border-radius: var(--theme-radius-sm);
  font: inherit;
}
button:not(:disabled) {
  cursor: pointer;
}
button:hover:not(:disabled) {
  border-color: var(--theme-primary);
}
button:disabled {
  opacity: 0.55;
}
label {
  display: flex;
  align-items: center;
  gap: 0.375rem;
  max-width: 100%;
}
input {
  width: 5rem;
}
select {
  min-width: 0;
  flex: 1;
}
</style>
