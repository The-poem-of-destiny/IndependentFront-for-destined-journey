<script setup lang="ts">
import { computed } from 'vue';
import { row, visible, type Row } from '@engine/turn/actions/shared';
import { useNsfwText } from '@ui/composables/useNsfwText';
import { qualityVar } from '@ui/lib/quality-colors';

const props = defineProps<{ person: Row; hero?: boolean; fate?: unknown }>();
const filter = useNsfwText();

function show(value: unknown): string {
  if (Array.isArray(value)) return value.map(show).join('、') || '暂无';
  if (typeof value === 'string') return filter(value) || '—';
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return '—';
}

const profile = computed(() => [
  '种族',
  '身份',
  '职业',
  '生命层级',
  '等级',
  ...(props.hero ? ['金钱', '属性点'] : ['好感度']),
]);
const resources = computed(() =>
  ['生命值', '法力值', '体力值'].map((name) => {
    const { 当前, 上限 } = row(props.person[name]);
    const { _基础, 额外 } = row(上限);
    const max = typeof _基础 === 'number' && typeof 额外 === 'number' ? _基础 + 额外 : undefined;
    return { name, current: 当前, max };
  }),
);
const groups = computed(() =>
  ['背包', '装备', '资产', '技能', '状态效果'].map((name) => ({
    name,
    defined: !!props.person[name] && typeof props.person[name] === 'object',
    items: visible(props.person[name]),
  })),
);
</script>

<template>
  <div class="sheet">
    <dl class="resources">
      <div v-for="res in resources" :key="res.name">
        <dt>{{ res.name }}</dt>
        <dd>
          {{ show(res.current) }} <span>/ {{ show(res.max) }}</span>
        </dd>
      </div>
      <div v-if="hero">
        <dt>累计经验</dt>
        <dd>
          {{ show(person.累计经验值) }} <span>/ {{ show(person.升级所需经验) }}</span>
        </dd>
      </div>
    </dl>
    <dl class="profile">
      <div v-for="field in profile" :key="field">
        <dt>{{ field }}</dt>
        <dd>{{ show(person[field]) }}</dd>
      </div>
      <div v-if="hero">
        <dt>命运点数</dt>
        <dd>{{ show(fate) }}</dd>
      </div>
    </dl>
    <dl v-if="Object.keys(row(person.属性)).length" class="profile">
      <div v-for="field in ['力量', '敏捷', '体质', '智力', '精神']" :key="field">
        <dt>{{ field }}</dt>
        <dd>{{ show(row(person.属性)[field]) }}</dd>
      </div>
    </dl>
    <details v-for="group in groups" :key="group.name" :open="group.name === '背包'">
      <summary>{{ group.name }} · {{ group.defined ? group.items.length : '—' }}</summary>
      <p v-if="!group.items.length">{{ group.defined ? '暂无可见条目' : '未记录' }}</p>
      <article v-for="{ name, item } in group.items" :key="name">
        <div class="heading">
          <strong :style="item.品质 ? { color: qualityVar(String(item.品质)) } : undefined">{{
            show(name)
          }}</strong>
          <span v-if="group.name === '背包'"> × {{ show(item.数量) }}</span>
        </div>
        <p v-if="item.类型 || item.位置 || item.品质">
          {{ [item.位置, item.类型, item.品质].filter(Boolean).map(show).join(' · ') }}
        </p>
        <p v-if="item.描述">{{ show(item.描述) }}</p>
        <dl v-if="Object.keys(row(item.效果)).length" class="effects">
          <div v-for="(value, key) in row(item.效果)" :key="key">
            <dt>{{ show(key) }}</dt>
            <dd>{{ show(value) }}</dd>
          </div>
        </dl>
      </article>
    </details>
  </div>
</template>

<style scoped>
.sheet {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--theme-spacing-sm);
  color: var(--theme-text-primary);
  overflow-wrap: anywhere;
  font-size: 0.8125rem;
  line-height: 1.65;
  font-variant-numeric: tabular-nums;
}
dl,
dd,
p {
  margin: 0;
}
dl > div,
.heading {
  display: flex;
  justify-content: space-between;
  gap: var(--theme-spacing-xs);
}
dt,
.resources span,
p {
  color: var(--theme-text-secondary);
}
dt {
  flex-shrink: 0;
  max-width: 48%;
}
dd {
  text-align: end;
}
.resources,
.profile {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 8.25rem), 1fr));
  gap: var(--theme-spacing-xs) var(--theme-spacing-md);
}
.resources {
  padding-block: var(--theme-spacing-sm);
  border-block: 1px solid var(--theme-card-border);
  color: var(--theme-primary);
}
summary {
  cursor: pointer;
  color: var(--theme-text-secondary);
  padding-block: var(--theme-spacing-xs);
  font-weight: 600;
}
summary:hover,
summary:focus-visible,
details[open] > summary {
  color: var(--theme-primary);
}
article {
  margin-top: var(--theme-spacing-xs);
  padding: var(--theme-spacing-sm);
  border: 1px solid var(--theme-card-border);
  border-radius: var(--theme-radius-md);
  background: var(--theme-card-bg);
  box-shadow: var(--theme-shadow-sm);
}
strong::before {
  content: '';
  display: inline-block;
  width: 0.45em;
  height: 0.45em;
  margin-inline-end: var(--theme-spacing-sm);
  vertical-align: middle;
  background: currentColor;
  border-radius: var(--theme-radius-full);
}
.heading span {
  flex-shrink: 0;
}
.effects {
  margin-top: var(--theme-spacing-xs);
  padding-top: var(--theme-spacing-xs);
  border-top: 1px dashed var(--theme-card-border);
}
</style>
