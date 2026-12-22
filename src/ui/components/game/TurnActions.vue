<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { applyNsfwMode, nsfwEnabled } from '@engine/content/nsfw-filter';
import type { FloorData } from '@engine/turn/floor-store';
import { blockedReason, type LocalAction } from '@engine/turn/actions';
import { row, visible } from '@engine/turn/actions/shared';
import { useFloorUI } from '@ui/lib/floor-ui';

const surface = useFloorUI();
const props = defineProps<{
  floor: FloorData;
  busy: boolean;
}>();
const emit = defineEmits<{ action: [action: LocalAction] }>();
const tabs = ['资产', '角色管理'];
const tab = ref(tabs[0]);
const restriction = computed(() =>
  blockedReason(props.floor, tab.value === '角色管理' ? 'presence' : 'rent'),
);
const hero = computed(() => row(props.floor.stat.主角));
const assets = computed(() => visible(hero.value.资产));
const people = computed(() => visible(props.floor.stat.关系列表));
const selectedAsset = ref('');
const parent = ref('');
const text = (v: unknown) => applyNsfwMode(String(v ?? ''), nsfwEnabled());
function send(action: LocalAction) {
  if (!props.busy && !blockedReason(props.floor, action.kind)) emit('action', action);
}
watch(
  () => props.floor,
  () => {
    selectedAsset.value = '';
    parent.value = '';
  },
);
</script>
<template>
  <div class="turn-actions">
    <div class="choices" aria-label="本地操作">
      <button
        v-for="name in tabs"
        :key="name"
        type="button"
        :aria-pressed="tab === name"
        @click="tab = name"
      >
        {{ name }}
      </button>
      <button type="button" :disabled="busy" @click="surface?.open('combat')">战斗</button>
    </div>
    <p v-if="restriction" role="status">{{ restriction }}</p>
    <fieldset :disabled="busy || !!restriction">
      <legend>{{ tab }}</legend>
      <template v-if="tab === '资产'">
        <strong>持有 {{ hero.金钱 ?? '未知' }} Z</strong>
        <p v-if="!assets.length">当前没有可管理的资产。</p>
        <div v-for="{ name, item } in assets" :key="name" class="asset">
          <strong>{{ text(name) }}</strong>
          <p>{{ text(item.位置) }} · {{ text(item.结算) }}</p>
          <small v-if="Array.isArray(item.标签)">{{ text(item.标签.join(' · ')) }}</small>
          <p v-for="inside in visible(item.内部资产)" :key="inside.name">
            {{ text(inside.name) }} × {{ inside.item.数量 }}
          </p>
          <div class="choices">
            <button type="button" @click="send({ kind: 'rent', name })">收取一期租金</button>
            <button
              type="button"
              @click="
                selectedAsset = selectedAsset === name ? '' : name;
                parent = '';
              "
            >
              设置上级
            </button>
          </div>
          <label v-if="selectedAsset === name"
            >上级资产
            <select v-model="parent">
              <option value="">独立管理</option>
              <option
                v-for="other in assets.filter((x) => x.name !== name)"
                :key="other.name"
                :value="other.name"
              >
                {{ text(other.name) }}
              </option>
            </select>
            <button type="button" @click="send({ kind: 'link', name, parent: parent || null })">
              确认归属
            </button>
          </label>
        </div>
        <small>仅收取有起算日且已到期的固定租金。预计收益、资产交易与合并需通过叙事处理。</small>
      </template>
      <template v-else>
        <p v-if="!people.length">暂无可管理的人物。</p>
        <div v-for="{ name, item } in people" :key="name" class="line">
          <span>{{ text(name) }} · {{ item.在场 ? '在场' : '不在场' }}</span>
          <button type="button" @click="send({ kind: 'presence', name, present: !item.在场 })">
            {{ item.在场 ? '离场' : '入场' }}
          </button>
        </div>
        <small>按原卡规则，重新入场会补满人物资源。如果这会覆盖本轮伤害，请先推进叙事。</small>
      </template>
    </fieldset>
  </div>
</template>
<style scoped>
.turn-actions {
  font-size: 0.8125rem;
  overflow-wrap: anywhere;
  min-width: 0;
}
.choices,
.line {
  display: flex;
  gap: var(--theme-spacing-sm);
  align-items: center;
  flex-wrap: wrap;
}
.line {
  justify-content: space-between;
}
.line,
.asset {
  padding-block: var(--theme-spacing-sm);
  border-bottom: 1px solid var(--theme-card-border);
}
p {
  margin: var(--theme-spacing-sm) 0;
}
fieldset {
  border: 0;
  margin: var(--theme-spacing-md) 0;
  padding: 0;
  min-width: 0;
}
legend {
  font-size: 0.875rem;
  color: var(--theme-primary);
  font-family: var(--theme-font-title);
  padding: 0;
}
small {
  display: block;
  color: var(--theme-text-secondary);
  font-size: 0.75rem;
}
label {
  display: grid;
  gap: var(--theme-spacing-xs);
  margin-block: var(--theme-spacing-sm);
  grid-template-columns: minmax(0, 1fr);
}
@media (prefers-reduced-motion: no-preference) {
  button {
    transition:
      background-color var(--motion-duration-fast) var(--motion-ease-standard),
      color var(--motion-duration-fast) var(--motion-ease-standard);
  }
}
select,
button {
  min-height: 36px;
  max-width: 100%;
  color: inherit;
  border-radius: var(--theme-radius-sm);
  border: 1px solid var(--theme-card-border);
  background: var(--theme-surface-muted);
  padding: var(--theme-spacing-sm);
  font: inherit;
}
button,
select {
  cursor: pointer;
}
button:enabled:hover,
button[aria-pressed='true'] {
  background: color-mix(in srgb, var(--theme-primary) 8%, var(--theme-card-bg));
  color: var(--theme-primary);
  border-color: var(--theme-primary);
}
button:disabled,
select:disabled {
  opacity: 0.55;
  cursor: default;
}
</style>
