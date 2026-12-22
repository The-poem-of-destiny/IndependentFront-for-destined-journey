<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { blockedReason } from '@engine/turn/actions';
import { row } from '@engine/turn/actions/shared';
import { atlas } from '@engine/turn/actions/world';
import { useNsfwText } from '../../composables/useNsfwText';
import type { FloorUI } from '../../lib/floor-ui';
import AppButton from '../shared/AppButton.vue';

const props = defineProps<{ floor: FloorUI }>();
const text = useNsfwText();
const preview = ref('');
const error = ref('');
const location = computed(() => text(String(row(props.floor.stat.世界).地点 ?? '')));
const map = computed(() => atlas(props.floor.stat, props.floor.rules?.geo ?? {}, preview.value));
const focus = computed(() =>
  map.value.places.find((p) => p.id === (preview.value || map.value.current)),
);
const home = computed(() => !preview.value || preview.value === map.value.current);
const reason = computed(() =>
  props.floor.active ? blockedReason(props.floor.active.data, 'travel') : '',
);

// 浏览路线不移动角色，出发时由引擎按当前楼重新核对起点和天数。
async function depart(route: ReturnType<typeof atlas>['routes'][number]) {
  if (props.floor.blocked || !home.value || reason.value || route.days === null) return;
  error.value = '';
  try {
    await props.floor.act({ kind: 'travel', index: route.index, from: route.from, to: route.to });
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : '旅行失败，请重试';
  }
}
watch(
  () => props.floor.floorId,
  () => {
    preview.value = '';
    error.value = '';
  },
);
</script>

<template>
  <div class="travel-tab">
    <strong>所在位置 · {{ location || '未定位' }}</strong>
    <p v-if="!map.places.length">未加载原卡地理资料，无法旅行。</p>
    <template v-else>
      <label>
        浏览路线
        <select v-model="preview">
          <option value="">回到当前位置</option>
          <option v-for="place in map.places" :key="place.id" :value="place.id">
            {{ text(place.name) }}
          </option>
        </select>
      </label>
      <p v-if="!focus">当前地点无法唯一定位。可浏览各地路线。</p>
      <template v-else>
        <strong>{{ text(focus.name) }}</strong>
        <p v-if="focus.brief">{{ text(focus.brief) }}</p>
        <p v-if="!home">仅浏览，从当前所在地点才能出发。</p>
        <p v-else-if="reason || error" role="alert">{{ reason || error }}</p>
        <p v-if="!map.routes.length">原卡未记录此地的连接路线，请通过叙事离开。</p>
        <div v-for="route in map.routes" :key="route.index" class="route">
          <AppButton variant="ghost" size="sm" @click="preview = route.to">
            {{ text(route.name) }}
          </AppButton>
          <span
            >{{ text(route.transport) }} ·
            {{ route.days !== null ? route.days + ' 天' : '天数未知' }}</span
          >
          <AppButton
            v-if="home"
            size="sm"
            :disabled="floor.blocked || !!reason || route.days === null"
            @click="depart(route)"
            >出发</AppButton
          >
        </div>
      </template>
    </template>
  </div>
</template>

<style scoped>
.travel-tab {
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: var(--theme-spacing-md);
  padding: var(--theme-spacing-md);
  color: var(--theme-text-primary);
}
.travel-tab p,
.route span {
  margin: 0;
  color: var(--theme-text-secondary);
}
.travel-tab label,
.route {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--theme-spacing-sm);
}
.travel-tab select {
  max-width: 100%;
  color: var(--theme-text-primary);
  background: var(--theme-card-bg);
  border: 1px solid var(--theme-card-border);
  border-radius: var(--theme-radius-md);
  padding: var(--theme-spacing-sm);
}
.route {
  border-top: 1px solid var(--theme-card-border);
  padding-top: var(--theme-spacing-sm);
}
.route span {
  flex: 1;
  font-size: 0.875rem;
}
</style>
