<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { resolveDlc, toggleDlc, type DlcCategory, type DlcGroup } from '../../lib/create-dlc';
import { useCreateStore } from '../../stores/create-store';
import AppButton from '../shared/AppButton.vue';
import AppModal from '../shared/AppModal.vue';

const emit = defineEmits<{ close: [] }>();
const store = useCreateStore();
const categories = ['角色', '事件', '扩展', '已启用'] as const;
const icons: Record<DlcCategory, string> = {
  角色: 'fa-user',
  事件: 'fa-scroll',
  扩展: 'fa-compass',
};
const category = ref<(typeof categories)[number]>(
  store.dlcGroups.find((item) => item.type === '角色')?.type ?? store.dlcGroups[0]?.type ?? '角色',
);
const search = ref('');
const query = computed(() => search.value.trim().toLowerCase());
const initial = new Set(store.enabledDlc.map((item) => item.name));
const selected = ref(new Set(initial));
const focused = ref('');
const visible = computed(() =>
  store.dlcGroups.filter((group) => {
    if (query.value)
      return [group.name, group.author, group.description, ...group.titles].some((text) =>
        text.toLowerCase().includes(query.value),
      );
    return category.value === '已启用'
      ? selected.value.has(group.name)
      : group.type === category.value;
  }),
);
const current = computed(
  () => visible.value.find((item) => item.name === focused.value) ?? visible.value[0],
);
const list = ref<HTMLElement>();
const detail = ref<HTMLElement>();
watch([query, category], () => {
  if (list.value) list.value.scrollTop = 0;
});
watch(current, () => {
  if (detail.value) detail.value.scrollTop = 0;
});
const dependents = computed(() =>
  store.dlcGroups
    .filter((item) => selected.value.has(item.name) && item.requires.includes(current.value?.name))
    .map((item) => item.name),
);
const added = computed(() => [...selected.value].filter((name) => !initial.has(name)).length);
const removed = computed(() => [...initial].filter((name) => !selected.value.has(name)).length);
function show(type: (typeof categories)[number]) {
  category.value = type;
  search.value = '';
  focused.value = '';
}
function locate(name: string) {
  const group = store.dlcGroups.find((item) => item.name === name);
  if (!group) return;
  show(group.type);
  focused.value = group.name;
  search.value = group.name;
}
async function toggle(group: DlcGroup) {
  focused.value = group.name;
  const next = await toggleDlc(store.dlcGroups, selected.value, group);
  if (next) selected.value = next;
}
function reset() {
  selected.value = resolveDlc(
    store.dlcGroups,
    new Set(store.dlcGroups.filter((group) => group.defaultEnabled).map((group) => group.name)),
  );
}
function apply() {
  store.applyDlc(selected.value);
  emit('close');
}
</script>

<template>
  <AppModal open title="DLC 选择" size="xl" bare @close="emit('close')">
    <section class="dlc">
      <header>
        <h2>DLC 选择</h2>
        <span
          ><b>{{ selected.size }}</b> / {{ store.dlcGroups.length }} 组已启用</span
        >
        <button type="button" aria-label="关闭" class="close" @click="emit('close')">×</button>
      </header>
      <div class="filters">
        <nav aria-label="DLC 分类">
          <button
            v-for="type in categories"
            :key="type"
            type="button"
            :aria-pressed="!query && category === type"
            @click="show(type)"
          >
            {{ type }}
            <small>{{
              type === '已启用'
                ? selected.size
                : store.dlcGroups.filter((item) => item.type === type).length
            }}</small>
          </button>
        </nav>
        <label>
          <i class="fa-solid fa-magnifying-glass" aria-hidden="true"></i>
          <input
            v-model="search"
            type="search"
            placeholder="搜索全部 DLC、作者或简介"
            aria-label="搜索全部 DLC、作者或简介"
          />
        </label>
      </div>
      <div v-if="visible.length" class="split">
        <div ref="list" class="list">
          <div
            v-for="group in visible"
            :key="group.name"
            class="row"
            :class="{ focused: group === current }"
          >
            <button
              type="button"
              class="name"
              :aria-pressed="group === current"
              @click="focused = group.name"
            >
              <i class="fa-solid" :class="icons[group.type]" aria-hidden="true"></i>
              <span>{{ group.name }}</span>
              <i
                v-if="group.requires.some((name) => !selected.has(name))"
                class="fa-solid fa-lock"
                aria-label="需要前置"
              ></i>
              <small v-else-if="group.uids.length > 1">×{{ group.uids.length }}</small>
            </button>
            <button
              type="button"
              class="check"
              :aria-label="(selected.has(group.name) ? '停用' : '启用') + group.name"
              :aria-pressed="selected.has(group.name)"
              @click="toggle(group)"
            >
              <span
                ><i v-if="selected.has(group.name)" class="fa-solid fa-check" aria-hidden="true"></i
              ></span>
            </button>
          </div>
        </div>
        <article v-if="current" ref="detail">
          <div class="emblem">
            <i class="fa-solid" :class="icons[current.type]" aria-hidden="true"></i>
          </div>
          <small
            >{{ current.type }}　/　{{ current.uids.length }} 条目{{
              current.defaultEnabled ? '　/　默认启用' : ''
            }}</small
          >
          <h3>{{ current.name }}</h3>
          <small v-if="current.author">作者　{{ current.author }}</small>
          <p v-if="current.description">{{ current.description }}</p>
          <p v-else-if="current.titles.length && current.titles.join('、') !== current.name">
            {{ current.titles.join('、') }}
          </p>
          <div v-if="current.requires.length" class="related">
            前置
            <button
              v-for="name in current.requires"
              :key="name"
              type="button"
              :disabled="!store.dlcGroups.some((item) => item.name === name)"
              @click="locate(name)"
            >
              {{ name }}
              <i
                class="fa-solid"
                :class="selected.has(name) ? 'fa-circle-check' : 'fa-angle-right'"
                aria-hidden="true"
              ></i>
            </button>
          </div>
          <p v-if="dependents.length">依赖此项　{{ dependents.join('、') }}</p>
          <p v-if="current.excludes.length">互斥　{{ current.excludes.join('、') }}</p>
          <AppButton @click="toggle(current)">{{
            selected.has(current.name)
              ? '已启用 · 停用'
              : current.requires.some((name) => !selected.has(name))
                ? '查看前置并启用'
                : '启用此组'
          }}</AppButton>
        </article>
      </div>
      <div v-else class="empty">
        {{ query ? '未找到对应的 DLC' : category === '已启用' ? '尚未启用 DLC' : '暂无可用 DLC' }}
      </div>
      <footer>
        <AppButton variant="ghost" size="sm" @click="reset">恢复默认</AppButton>
        <span role="status">{{
          added || removed ? '新增 ' + added + ' · 停用 ' + removed : '仅此新档'
        }}</span>
        <AppButton variant="ghost" size="sm" @click="emit('close')">取消</AppButton>
        <AppButton
          variant="primary"
          size="sm"
          :disabled="!store.dlcGroups.length || store.coreCatalogStatus !== 'loaded'"
          @click="apply"
          >应用到本档</AppButton
        >
      </footer>
    </section>
  </AppModal>
</template>

<style scoped>
.dlc {
  display: grid;
  grid-template-rows: auto auto minmax(0, 1fr) auto;
  height: min(44rem, 88dvh);
  background: var(--theme-content-bg);
  color: var(--theme-text-primary);
  font-size: 0.9rem;
}
header,
footer,
.filters,
nav,
label,
.row,
.name,
.related {
  display: flex;
  align-items: center;
}
header,
footer,
.filters {
  padding: 0.85rem 1.4rem;
  gap: 0.75rem;
}
header,
footer {
  background: var(--theme-card-bg);
}
header {
  border-bottom: 1px solid var(--theme-card-border);
}
footer {
  border-top: 1px solid var(--theme-card-border);
}
header span,
footer span,
small,
.name i {
  color: var(--theme-text-secondary);
  font-size: 0.82rem;
}
h2,
h3,
nav {
  margin: 0;
  font-family: var(--theme-font-title);
}
h2 {
  flex: 1;
  font-size: 1.28rem;
}
h3 {
  font-size: 1.5rem;
  margin: 0.45rem 0;
}
b,
.focused .name,
.focused .name i,
.related button,
.emblem {
  color: var(--theme-primary);
}
button:not(.app-btn),
input {
  background: none;
  border: 0;
  color: inherit;
  font: inherit;
}
button:not(.app-btn) {
  cursor: pointer;
  min-height: 2.4rem;
  border-radius: var(--theme-radius-sm);
}
button:disabled {
  cursor: default;
}
button:not(.app-btn):hover,
nav button[aria-pressed='true'] {
  background: var(--theme-tab-hover-bg);
}
header .close {
  width: 2.5rem;
  font-size: 1.5rem;
}
.filters {
  justify-content: space-between;
}
nav {
  flex-shrink: 0;
  padding: 0.2rem;
  background: var(--theme-surface-muted);
  border-radius: var(--theme-radius-md);
}
nav button {
  padding: 0 0.8rem;
}
nav button[aria-pressed='true'] {
  box-shadow: var(--theme-shadow-sm);
  font-weight: 600;
}
label,
.row,
article,
.list {
  border: 1px solid var(--theme-card-border);
  border-radius: var(--theme-radius-md);
  background: var(--theme-card-bg);
}
label {
  gap: 0.5rem;
  padding: 0 0.8rem;
  color: var(--theme-text-secondary);
  min-width: 0;
}
input {
  width: 100%;
  min-width: 0;
  height: 2.6rem;
}
.split {
  display: grid;
  grid-template-columns: 40% minmax(0, 1fr);
  gap: 1rem;
  min-height: 0;
  padding: 0 1.4rem 1rem;
}
.list,
article {
  box-shadow: var(--paper-stack);
  overflow: auto;
  overscroll-behavior: contain;
}
.list {
  padding: 0.45rem;
}
.row {
  border-color: transparent;
  border-radius: var(--theme-radius-sm);
}
.focused {
  background: color-mix(in srgb, var(--theme-primary) 8%, var(--theme-card-bg));
  border-color: color-mix(in srgb, var(--theme-primary) 45%, var(--theme-card-border));
}
.name {
  flex: 1;
  gap: 0.65rem;
  text-align: left;
  padding: 0.75rem;
}
.name span {
  flex: 1;
  overflow-wrap: anywhere;
}
.check {
  width: 2.7rem;
  display: grid;
  place-items: center;
}
.check span {
  display: grid;
  place-items: center;
  width: 1.15rem;
  height: 1.15rem;
  border: 1px solid var(--theme-text-muted);
  border-radius: var(--theme-radius-sm);
  font-size: 0.75rem;
}
.check[aria-pressed='true'] span {
  color: var(--theme-primary-text);
  background: var(--theme-primary);
  border-color: var(--theme-primary);
}
article {
  padding: 2rem;
  text-align: center;
  overflow-wrap: anywhere;
  background:
    radial-gradient(
      ellipse at 50% 0%,
      color-mix(in srgb, var(--theme-primary) 12%, transparent),
      transparent 65%
    ),
    var(--theme-card-bg);
}
article p,
.related {
  margin: 1rem auto;
  line-height: 1.75;
  color: var(--theme-text-secondary);
}
.related {
  justify-content: center;
  gap: 0.5rem;
  flex-wrap: wrap;
}
article .app-btn {
  margin-top: 1rem;
}
.emblem {
  display: grid;
  place-items: center;
  margin: 0.75rem auto 1.5rem;
  width: 4.8rem;
  aspect-ratio: 1;
  border-radius: 50%;
  border: 1px solid var(--theme-primary);
  outline: 1px solid var(--theme-card-border);
  outline-offset: 0.35rem;
  font-size: 2rem;
}
.empty {
  display: grid;
  place-items: center;
  color: var(--theme-text-secondary);
}
footer span {
  flex: 1;
  text-align: right;
}
@media (max-width: 800px) {
  header,
  footer,
  .filters {
    padding: 0.55rem;
    gap: 0.35rem;
  }
  .filters {
    align-items: stretch;
    flex-direction: column;
  }
  nav button {
    flex: 1;
    padding: 0 0.2rem;
  }
  .split {
    padding: 0 0.55rem 0.55rem;
    gap: 0.5rem;
  }
  .name {
    padding: 0.6rem 0.35rem;
    gap: 0.35rem;
  }
  article {
    padding: 1rem;
  }
}
@media (max-width: 560px) {
  .split {
    grid-template-columns: 1fr;
    grid-template-rows: 1fr 1fr;
  }
  .emblem,
  footer span {
    display: none;
  }
  h3 {
    font-size: 1.18rem;
  }
  article {
    padding: 0.65rem;
  }
  article p,
  .related {
    margin: 0.4rem 0;
  }
  article .app-btn {
    margin-top: 0.3rem;
  }
  footer .app-btn {
    padding: 0.6rem 0.5rem;
  }
  footer .app-btn:first-child {
    margin-right: auto;
  }
}
</style>
