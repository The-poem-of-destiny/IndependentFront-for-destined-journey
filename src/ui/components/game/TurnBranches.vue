<script setup lang="ts">
import { computed, ref } from 'vue';
import type { TurnView } from '@engine/turn/session';
import { turnNarrativeText } from '@ui/lib/turn-narrative';
import { useNsfwText } from '@ui/composables/useNsfwText';

const props = defineProps<{ view: TurnView; blocked: boolean }>();
const emit = defineEmits<{ checkout: [id: string] }>();
const filter = useNsfwText();
const search = ref('');
const currentOnly = ref(false);
const onPath = computed(() => new Set(props.view.history.map((f) => f.id)));
const branchRows = computed(() => {
  const list = props.view.floors;
  const index = new Map(list.map((floor, i) => [floor.id, i]));
  return list
    .map((floor, i) => ({
      floor,
      index: i,
      parent: floor.parentId === null ? null : index.get(floor.parentId),
      input: filter(floor.data.input),
      story: turnNarrativeText(filter(floor.data.text)),
    }))
    .reverse();
});
const branches = computed(() => {
  const query = search.value.trim().toLowerCase();
  return branchRows.value.filter(
    ({ floor, input, story }) =>
      (!currentOnly.value || onPath.value.has(floor.id)) &&
      (!query || (input + '\n' + story).toLowerCase().includes(query)),
  );
});
</script>
<template>
  <div class="branches">
    <p class="subtle">切换会恢复该楼的状态，其他分支仍可返回。</p>
    <div class="search">
      <input
        v-model="search"
        type="search"
        placeholder="搜索行动或正文"
        aria-label="搜索存档正文"
      />
      <label><input v-model="currentOnly" type="checkbox" /> 只看当前路径</label>
    </div>
    <p v-if="!branches.length" class="subtle">没有匹配的楼层。</p>
    <button
      v-for="b in branches"
      :key="b.floor.id"
      class="branch"
      type="button"
      :disabled="blocked || b.floor.id === view.floor.id"
      :aria-current="b.floor.id === view.floor.id ? 'step' : undefined"
      @click="emit('checkout', b.floor.id)"
    >
      <small
        >编号 {{ b.index }} · {{ b.parent == null ? '开局' : '来自 ' + b.parent }} ·
        {{
          b.floor.id === view.floor.id ? '当前' : onPath.has(b.floor.id) ? '当前路径' : '其他分支'
        }}</small
      >
      <span>{{ (b.input || b.story).slice(0, 64) }}</span>
      <small v-if="b.input">{{ b.story.slice(0, 50) }}</small>
    </button>
  </div>
</template>

<style scoped>
.branches {
  min-width: 0;
}
.subtle,
small {
  color: var(--theme-text-secondary);
  font-size: 0.83rem;
}
.search {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--theme-spacing-md);
  margin-block: var(--theme-spacing-md);
}
.search input[type='search'] {
  flex: 1;
  min-width: 9rem;
  padding: var(--theme-spacing-sm);
  font: inherit;
  background: var(--theme-surface-muted);
  color: var(--theme-text-primary);
  border: 1px solid var(--theme-card-border);
  border-radius: var(--theme-radius-sm);
}
.search label {
  display: flex;
  align-items: center;
  min-height: 2.25rem;
}
.branch {
  padding: var(--theme-spacing-md);
  border: 0;
  background: transparent;
  cursor: pointer;
  color: var(--theme-text-primary);
  font: inherit;
  transition:
    background var(--theme-transition-fast),
    color var(--theme-transition-fast);
}
.branch[aria-current='step'],
.branch:enabled:hover {
  color: var(--theme-primary);
  background: color-mix(in srgb, var(--theme-primary) 8%, var(--theme-card-bg));
}
.branch {
  display: grid;
  text-align: start;
  width: 100%;
  gap: var(--theme-spacing-xs);
  border-bottom: 1px solid var(--theme-card-border);
  line-height: 1.6;
  overflow-wrap: anywhere;
}
.branch:disabled {
  cursor: default;
}
</style>
