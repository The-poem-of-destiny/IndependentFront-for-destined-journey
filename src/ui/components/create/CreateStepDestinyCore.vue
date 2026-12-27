<script setup lang="ts">
import { computed, nextTick, ref } from 'vue';
import { useNsfwText } from '../../composables/useNsfwText';
import { turnCardEnabled } from '../../lib/turn-route';
import { useCreateStore } from '../../stores/create-store';
import AppButton from '../shared/AppButton.vue';
import WorkshopEnableList from '../shared/WorkshopEnableList.vue';
import CreateCoreCrest from './CreateCoreCrest.vue';

const emit = defineEmits<{ 'open-workshop': []; 'open-dlc': [] }>();
const store = useCreateStore();
const nsfw = useNsfwText();
const showAll = ref(false);
const expandedUid = ref<string | null>(null);
const dlcSummary = computed(() =>
  ['角色', '事件', '扩展']
    .map((type) => `${type} ${store.enabledDlc.filter((g) => g.type === type).length}`)
    .join('　·　'),
);

// 只处理展示副本。原始条目名、文本和标识仍由建档逻辑原样使用。
function summary(content: string): string {
  const clean = nsfw(content)
    .replace(/<%[\s\S]*?(?:%>|$)/g, '')
    .replace(/<user>/gi, '你')
    .replace(/<[^>]+>|\{\{[^}]+\}\}/g, '')
    .trim();
  const description = clean.match(/(?:^|\n)\s*定义[：:]\s*([^\n]+)/)?.[1] ?? clean;
  const text = description.replace(/\s+/g, ' ').trim();
  return text.length > 400 ? text.slice(0, 400) + '…' : text;
}

const visibleEntries = computed(() =>
  store.systemCoreEntries.flatMap((entry, index) => {
    if (!showAll.value && index >= 6 && entry.uid !== store.selectedSystemCoreEntryUid) return [];
    const author = entry.name.match(/[（(]([^()（）]+)[）)]$/)?.[1];
    const title = entry.name.replace(/^命定系统[-－]/, '').replace(/[（(][^()（）]+[）)]$/, '');
    return [
      { uid: entry.uid, index, title: title || entry.name, author, text: summary(entry.content) },
    ];
  }),
);

// ── C-19：命定核心单选组的键盘可达性（radiogroup + roving tabindex） ──
const groupEl = ref<HTMLElement | null>(null);

const builtinKey = (uid: string) => `b:${uid}`;
const workshopKey = (projectId: string) => `w:${projectId}`;

/** 组内全部候选，顺序与渲染顺序一致（内置在前、工坊在后） */
const radioKeys = computed(() => [
  ...visibleEntries.value.map((e) => builtinKey(e.uid)),
  ...store.workshopSystemOptions.map((o) => workshopKey(o.projectId)),
]);

/** 当前选中项的 key；没有选中时为 null */
const checkedKey = computed<string | null>(() => {
  if (store.selectedSystemCoreEntryUid !== null) {
    return builtinKey(store.selectedSystemCoreEntryUid);
  }
  if (store.selectedWorkshopCoreProjectId !== null) {
    return workshopKey(store.selectedWorkshopCoreProjectId);
  }
  return null;
});

/** roving tabindex：选中项（或无选中时的第一项）可 Tab 进入，其余为 -1 */
function tabIndexFor(key: string): number {
  const keys = radioKeys.value;
  const anchor = checkedKey.value && keys.includes(checkedKey.value) ? checkedKey.value : keys[0];
  return key === anchor ? 0 : -1;
}

function selectByKey(key: string) {
  if (key.startsWith('b:')) store.selectSystemCoreEntry(key.slice(2));
  else store.selectWorkshopCore(key.slice(2));
}

function focusKey(key: string) {
  const rows = groupEl.value?.querySelectorAll<HTMLElement>('[role="radio"]') ?? [];
  for (const row of Array.from(rows)) {
    if (row.dataset.coreKey === key) {
      row.focus();
      return;
    }
  }
}

/** 回车/空格选中；方向键按 WAI-ARIA radio 模式在组内移动并选中（首尾循环） */
function onRadioKeydown(event: KeyboardEvent, key: string) {
  // 行内的展开按钮自己处理按键，不当作选择
  if (event.target !== event.currentTarget) return;
  if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault();
    selectByKey(key);
    return;
  }
  const keys = radioKeys.value;
  const index = keys.indexOf(key);
  if (index < 0 || keys.length === 0) return;
  let next: number | null = null;
  if (event.key === 'ArrowDown' || event.key === 'ArrowRight') next = (index + 1) % keys.length;
  else if (event.key === 'ArrowUp' || event.key === 'ArrowLeft') {
    next = (index - 1 + keys.length) % keys.length;
  } else if (event.key === 'Home') next = 0;
  else if (event.key === 'End') next = keys.length - 1;
  if (next === null) return;
  event.preventDefault();
  const target = keys[next];
  selectByKey(target);
  void nextTick(() => focusKey(target));
}
</script>
<template>
  <section class="step-core">
    <button
      v-if="turnCardEnabled"
      class="world-card"
      type="button"
      :disabled="!store.dlcGroups.length"
      @click="emit('open-dlc')"
    >
      <span class="world-seal" aria-hidden="true"><i class="fa-solid fa-layer-group" /></span>
      <span class="world-label"
        ><b>DLC 选择</b>
        <small v-if="store.dlcGroups.length">{{ dlcSummary }}</small>
        <small v-else>{{
          store.coreCatalogStatus === 'loaded' ? '当前内容没有可选 DLC' : '目录未就绪'
        }}</small>
      </span>
      <span v-if="store.dlcGroups.length" class="tally"
        ><strong>{{ store.enabledDlc.length }}</strong> / {{ store.dlcGroups.length }} 组</span
      >
      <i class="fa-solid fa-angle-right" aria-hidden="true" />
    </button>

    <header class="subheading">
      <h3 class="axis-label">
        命定核心 <span class="axis-badge">单选 · {{ store.coreRequired ? '必选' : '可跳过' }}</span>
      </h3>
      <button
        v-if="store.systemCoreEntries.length > 6"
        type="button"
        class="quiet list-toggle"
        :aria-expanded="showAll"
        @click="showAll = !showAll"
      >
        {{ showAll ? '收起列表' : `全部 ${store.systemCoreEntries.length} 个核心` }}
        <i
          :class="['fa-solid', showAll ? 'fa-chevron-up' : 'fa-chevron-down']"
          aria-hidden="true"
        />
      </button>
    </header>
    <p
      v-if="store.coreCatalogStatus === 'idle' || store.coreCatalogStatus === 'loading'"
      class="core-loading"
      role="status"
    >
      正在加载命定核心…
    </p>
    <div
      v-else-if="store.coreCatalogStatus === 'failed'"
      class="core-loading core-failed"
      role="alert"
    >
      <p>命定核心加载失败，请重试。</p>
      <AppButton variant="secondary" size="sm" @click="store.loadWorldBookEntries()"
        >重试</AppButton
      >
    </div>
    <p v-else-if="store.coreCandidateCount === 0" class="core-loading core-empty">
      当前内容包未提供命定核心，可直接进入下一步。
    </p>

    <div ref="groupEl" class="core-list" role="radiogroup" aria-label="命定核心">
      <div v-if="visibleEntries.length" class="core-grid">
        <div
          v-for="entry in visibleEntries"
          :key="entry.uid"
          class="tile"
          :class="{ selected: store.selectedSystemCoreEntryUid === entry.uid }"
        >
          <div
            class="core-row"
            role="radio"
            :aria-checked="store.selectedSystemCoreEntryUid === entry.uid"
            :tabindex="tabIndexFor(builtinKey(entry.uid))"
            :data-core-key="builtinKey(entry.uid)"
            @click="store.selectSystemCoreEntry(entry.uid)"
            @keydown="onRadioKeydown($event, builtinKey(entry.uid))"
          >
            <span class="crest"><CreateCoreCrest :index="entry.index" /></span>
            <span class="core-row-body"
              ><b>{{ entry.title }}</b
              ><small>{{ entry.text || entry.author }}</small></span
            >
            <span class="core-radio" aria-hidden="true" />
          </div>
          <button
            type="button"
            class="core-chevron"
            :aria-label="`预览${entry.title}`"
            :aria-expanded="expandedUid === entry.uid"
            @click="expandedUid = expandedUid === entry.uid ? null : entry.uid"
          >
            <i class="fa-solid fa-angle-down" aria-hidden="true" />
          </button>
          <div v-if="expandedUid === entry.uid" class="core-preview">
            <b v-if="entry.author">{{ entry.author }}</b>
            {{ entry.text || '暂无简介' }}
          </div>
        </div>
      </div>
      <header class="subheading">
        <h3>工坊系统</h3>
        <button class="quiet workshop-link" type="button" @click="emit('open-workshop')">
          <i class="fa-solid fa-store" aria-hidden="true" /> 前往工坊
          <i class="fa-solid fa-angle-right" aria-hidden="true" />
        </button>
      </header>
      <div
        v-for="opt in store.workshopSystemOptions"
        :key="opt.projectId"
        class="tile"
        :class="{ selected: store.selectedWorkshopCoreProjectId === opt.projectId }"
      >
        <div
          role="radio"
          class="core-row core-row-workshop"
          :aria-checked="store.selectedWorkshopCoreProjectId === opt.projectId"
          :tabindex="tabIndexFor(workshopKey(opt.projectId))"
          :data-core-key="workshopKey(opt.projectId)"
          @click="store.selectWorkshopCore(opt.projectId)"
          @keydown="onRadioKeydown($event, workshopKey(opt.projectId))"
        >
          <span class="crest"><CreateCoreCrest :index="16" /></span>
          <span class="core-row-body">
            <b>{{ opt.name }}</b>
            <small>工坊 · {{ opt.authorName || '佚名' }} · {{ opt.tags.join(' / ') }}</small>
            <small>{{ opt.description || '作者未填写简介。' }}</small>
            <small v-if="!opt.entryUids.length" class="core-warn">此项目没有世界书条目。</small>
          </span>
          <span class="core-radio" aria-hidden="true" />
        </div>
      </div>
      <p
        v-if="
          !store.workshopSystemOptions.length &&
          store.workshopExtraOptions.length &&
          store.coreCatalogStatus === 'loaded'
        "
        class="empty-system"
      >
        尚未安装工坊系统
      </p>
    </div>

    <div v-if="store.selectedSystemCoreEntry || store.selectedWorkshopCore" class="selected-detail">
      <span
        >已选 · {{ store.selectedSystemCoreEntry?.name || store.selectedWorkshopCore?.name }}</span
      >
      <button
        type="button"
        class="quiet"
        @click="
          store.selectedWorkshopCore
            ? store.selectWorkshopCore(null)
            : store.selectSystemCoreEntry(null)
        "
      >
        取消选择
      </button>
    </div>

    <template v-if="store.workshopExtraOptions.length">
      <header class="subheading">
        <h3 class="axis-label">工坊项目 <span class="axis-badge">多选 · 可选</span></h3>
      </header>
    </template>
    <WorkshopEnableList
      v-if="
        store.workshopExtraOptions.length ||
        (!store.workshopSystemOptions.length && store.coreCatalogStatus === 'loaded')
      "
      :options="store.workshopExtraOptions"
      :selected="store.enabledWorkshopProjectIds"
      empty-text="尚未安装工坊项目"
      @toggle="store.toggleWorkshopProject"
    />
  </section>
</template>
<style scoped>
.step-core {
  --accent: var(--journey-accent, var(--theme-primary));
  container-type: inline-size;
  color: var(--theme-text-primary);
}
.world-card,
.tile {
  border-radius: var(--theme-radius-sm);
  border: 1px solid var(--theme-card-border);
  background: var(--theme-card-bg);
  color: inherit;
  box-shadow: var(--paper-stack);
  transition:
    border-color var(--theme-transition-fast),
    background-color var(--theme-transition-fast);
}
.world-card {
  display: flex;
  align-items: center;
  width: 100%;
  gap: var(--theme-spacing-md);
  min-height: 4.625rem;
  padding: var(--theme-spacing-sm) var(--theme-spacing-lg);
  text-align: left;
  isolation: isolate;
  position: relative;
  background: color-mix(in srgb, var(--theme-primary) 10%, var(--theme-card-bg));
  cursor: pointer;
}
.world-card::before {
  content: '';
  position: absolute;
  inset: 0;
  z-index: -1;
  background-image: var(--journey-banner, none);
  background-size: cover;
  background-position: center;
  opacity: 0.28;
  mask-image: linear-gradient(90deg, transparent 25%, black 60%, transparent 93%);
}
.world-card:disabled {
  cursor: default;
}
.world-seal {
  display: grid;
  place-items: center;
  width: 2.25rem;
  height: 2.25rem;
  margin: 0 var(--theme-spacing-sm);
  background: color-mix(in srgb, var(--accent) 12%, transparent);
  border: 1px solid var(--theme-card-border);
  transform: rotate(45deg);
  color: var(--accent);
}
.world-seal i {
  transform: rotate(-45deg);
}
.world-label,
.core-row-body {
  display: grid;
  gap: var(--theme-spacing-xs);
  min-width: 0;
  flex: 1;
}
.world-label b,
.core-row-body b,
.subheading h3,
.tally strong {
  font: 700 1.05rem/1.4 var(--theme-font-title);
}
.world-label small,
.core-row-body small,
.tally,
.axis-badge,
.core-preview {
  font-size: 0.8125rem;
  line-height: 1.5;
  color: var(--theme-text-secondary);
}
.tally strong {
  font-size: 1.625rem;
  color: var(--accent);
  margin-right: var(--theme-spacing-xs);
}
.tally {
  white-space: nowrap;
}
.subheading,
.selected-detail {
  display: flex;
  align-items: center;
  gap: var(--theme-spacing-sm);
  min-height: 2.5rem;
  margin-top: var(--theme-spacing-sm);
}
.subheading h3 {
  display: flex;
  align-items: center;
  gap: var(--theme-spacing-sm);
  margin: 0;
  flex: 1;
}
.subheading h3::before {
  content: '◈';
  font-size: 0.75rem;
  color: var(--accent);
}
.subheading h3::after {
  content: '';
  height: 1px;
  flex: 1;
  background: linear-gradient(to right, var(--theme-card-border), transparent);
}
.axis-badge {
  font-weight: 400;
  font-size: 0.75rem;
}
.quiet,
.core-chevron {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: var(--theme-spacing-sm);
  min-height: 2.25rem;
  padding: 0 var(--theme-spacing-xs);
  border: 0;
  border-radius: var(--theme-radius-sm);
  background: transparent;
  color: var(--accent);
  cursor: pointer;
  font-size: 0.8125rem;
  transition: background-color var(--theme-transition-fast);
}
.quiet:hover,
.core-chevron:hover {
  background: var(--theme-surface-muted);
}
.quiet i {
  font-size: 0.7rem;
}
.core-loading,
.empty-system {
  padding: var(--theme-spacing-md);
  margin: 0;
  color: var(--theme-text-secondary);
  font-size: 0.875rem;
  text-align: center;
}
.empty-system {
  font-style: italic;
}
.core-failed,
.core-row-body .core-warn {
  color: var(--theme-warning);
}
.core-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--theme-spacing-sm) var(--theme-spacing-md);
  align-items: start;
}
.tile {
  position: relative;
  overflow-wrap: anywhere;
}
.tile + .tile:not(.core-grid > *) {
  margin-top: var(--theme-spacing-sm);
}
.tile:hover,
.world-card:enabled:hover,
.tile:focus-within {
  border-color: var(--accent);
}
.tile.selected {
  border-color: var(--accent);
  background: color-mix(in srgb, var(--accent) 9%, var(--theme-card-bg));
}
.core-row {
  display: flex;
  align-items: center;
  gap: var(--theme-spacing-md);
  padding: var(--theme-spacing-sm) var(--theme-spacing-md);
  min-height: 5.25rem;
  cursor: pointer;
  border-radius: inherit;
}
.core-row:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}
.core-row-body b {
  font-size: 1rem;
}
.core-grid .core-row-body small {
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
.crest {
  display: grid;
  place-items: center;
  width: 2.875rem;
  height: 2.875rem;
  flex: none;
  border-radius: 50%;
  border: 1px solid var(--theme-card-border);
  color: var(--accent);
  background: color-mix(in srgb, var(--accent) 7%, transparent);
  outline: 1px solid var(--theme-card-border);
  outline-offset: -4px;
}
.crest svg {
  width: 70%;
  height: 70%;
}
.core-radio {
  width: 1rem;
  height: 1rem;
  border-radius: 50%;
  border: 1px solid var(--theme-card-border);
  flex: none;
}
.selected .core-radio {
  border-color: var(--accent);
  background: radial-gradient(circle, var(--accent) 45%, transparent 50%);
}
.core-chevron {
  position: absolute;
  width: 2.25rem;
  right: 0.125rem;
  bottom: 0;
  font-size: 0.75rem;
  color: var(--theme-text-secondary);
}
.core-chevron[aria-expanded='true'] i {
  transform: rotate(180deg);
}
.core-preview {
  border-top: 1px solid var(--theme-card-border);
  padding: var(--theme-spacing-md) 2.5rem var(--theme-spacing-md) var(--theme-spacing-md);
}
.core-preview b {
  display: block;
  margin-bottom: var(--theme-spacing-xs);
}
.selected-detail {
  justify-content: space-between;
  color: var(--theme-text-secondary);
  font-size: 0.8125rem;
  overflow-wrap: anywhere;
}
.selected-detail .quiet {
  flex: none;
}
.step-core :deep(.empty-tab) {
  padding: var(--theme-spacing-md);
  font-style: italic;
}
.step-core :deep(.wk-grid) {
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 17.5rem), 1fr));
}
@container (max-width:34rem) {
  .core-grid {
    grid-template-columns: 1fr;
  }
  .world-card {
    padding-inline: var(--theme-spacing-md);
    gap: var(--theme-spacing-sm);
  }
  .tally strong {
    font-size: 1.2rem;
  }
}
@container (max-width:24rem) {
  .world-seal,
  .axis-badge {
    display: none;
  }
  .world-label small {
    font-size: 0.6875rem;
    white-space: nowrap;
  }
}
</style>
