<script setup lang="ts">
import { computed } from 'vue';
import { useAssetImage } from '../../composables/useAssetImage';
import { PORTRAIT_STEP } from '../../lib/create-options';
import { useCreateStore } from '../../stores/create-store';
import { useThemeStore } from '../../stores/theme-store';

defineProps<{ disabled: boolean; presetName: string }>();
defineEmits<{
  back: [];
  theme: [];
  dlc: [];
  workshop: [];
  preset: [];
  restart: [];
  template: [];
  jump: [id: number];
}>();
const store = useCreateStore();
const { url: portraitUrl, isVideo } = useAssetImage(() => store.portrait?.key, '立绘');
const theme = useThemeStore();
const outfit = computed(
  () => store.selectedEquipments.length + store.selectedItems.length + store.selectedSkills.length,
);
const workshopCount = computed(
  () => store.enabledWorkshopProjectIds.size + Number(!!store.selectedWorkshopCore),
);
const links = computed(() => [
  {
    step: 2,
    label: '核心',
    value: store.selectedSystemCoreEntry
      ? store.destinyCoreName.replace(/^命定系统[-－]/, '').replace(/[（(][^()（）]+[）)]$/, '')
      : store.destinyCoreName || (store.coreRequired ? '待选择' : '无'),
    title: store.destinyCoreName,
  },
  { step: 0, label: '难度', value: store.difficulty?.label || '待选择' },
  {
    step: 1,
    label: '起点',
    value:
      store.startLocation === '自定义'
        ? store.startLocationLabel || '待选择'
        : store.startLocationLabel?.split('-').pop() || '待选择',
    title: store.startLocationLabel,
  },
  { step: 4, label: '行装', value: outfit.value ? outfit.value + ' 项' : '未携带' },
]);
const profile = computed(() =>
  [
    store.race === '自定义' ? store.customRace : store.race,
    store.identity === '自定义' ? store.customIdentity : store.identity,
    'Lv.' + store.level,
  ]
    .filter(Boolean)
    .join(' · '),
);
const balance = computed(() =>
  store.difficulty ? store.remainingPoints.toLocaleString() : '待定',
);
</script>

<template>
  <header class="journey-cap">
    <button
      type="button"
      class="brand"
      :disabled="disabled"
      title="返回上一页"
      aria-label="返回上一页"
      @click="$emit('back')"
    >
      <i class="fa-solid fa-chevron-left" aria-hidden="true" /><b>命定之诗</b><span>新建存档</span>
    </button>
    <nav aria-label="新档设置">
      <button type="button" :disabled="disabled" @click="$emit('dlc')">
        <i class="fa-solid fa-layer-group" aria-hidden="true" />DLC 选择<small>{{
          store.enabledDlc.length
        }}</small>
      </button>
      <button type="button" :disabled="disabled" @click="$emit('workshop')">
        <i class="fa-solid fa-store" aria-hidden="true" />创意工坊<small v-if="workshopCount">{{
          workshopCount
        }}</small>
      </button>
      <button type="button" :disabled="disabled" :title="presetName" @click="$emit('preset')">
        <i class="fa-solid fa-sliders" aria-hidden="true" />调整预设<i
          v-if="store.creationPreset"
          class="fa-solid fa-check"
          aria-label="已调整"
        />
      </button>
    </nav>
    <div class="tools">
      <button
        type="button"
        class="role"
        title="角色模板"
        aria-label="角色模板"
        :disabled="disabled"
        @click="$emit('template')"
      >
        <i class="fa-solid fa-bookmark" aria-hidden="true" />
      </button>
      <button
        type="button"
        title="重新开始"
        aria-label="重新开始"
        :disabled="disabled"
        @click="$emit('restart')"
      >
        <i class="fa-solid fa-rotate-left" aria-hidden="true" />
      </button>
      <button
        type="button"
        title="外观设置"
        aria-label="外观设置"
        :disabled="disabled"
        @click="$emit('theme')"
      >
        <i class="fa-solid fa-palette" aria-hidden="true" /><span>{{
          theme.currentTheme?.nameZh
        }}</span>
      </button>
    </div>
  </header>
  <aside class="dossier" aria-label="角色概览">
    <button
      v-if="portraitUrl"
      type="button"
      class="portrait"
      aria-label="查看或更换主角立绘"
      :disabled="disabled"
      @click="$emit('jump', PORTRAIT_STEP)"
    >
      <video
        v-if="isVideo"
        :src="portraitUrl"
        muted
        playsinline
        autoplay
        loop
        aria-label="主角立绘"
      />
      <img v-else :src="portraitUrl" alt="主角立绘" />
    </button>
    <div v-else class="insignia" aria-hidden="true">
      <svg viewBox="-102 -102 204 204" fill="none" stroke="currentColor">
        <circle v-for="r in [90, 74, 70, 44]" :key="r" :r="r" />
        <circle r="39" stroke-dasharray="3 4" />
        <path
          v-for="i in 80"
          :key="'ray' + i"
          :d="i % 5 ? 'M0 -86v3' : 'M0 -86v8'"
          :transform="'rotate(' + i * 4.5 + ')'"
        />
        <path opacity=".58" d="M-70 0L0 -70L70 0L0 70ZM-49 -49H49V49H-49Z" />
        <g
          v-for="i in 8"
          :key="'point' + i"
          :transform="'rotate(' + i * 45 + ') scale(' + (i % 2 ? 0.63 : 1) + ')'"
        >
          <path d="M0 -94L-12 -12L0 0L12 -12Z" stroke-width="1.5" />
          <path fill="currentColor" d="M0 -94L-12 -12L0 0Z" />
        </g>
        <circle r="14" fill="var(--journey-rail)" stroke-width="2" />
        <circle r="6" fill="currentColor" />
      </svg>
    </div>
    <button type="button" class="traveller" :disabled="disabled" @click="$emit('jump', 1)">
      <b>{{ store.name.trim() || '未命名的旅人' }}</b
      ><span>{{ profile }}</span>
    </button>
    <div class="ornament" aria-hidden="true">
      <span class="journey-rule" />◆<span class="journey-rule" />
    </div>
    <button
      v-for="item in links"
      :key="item.label"
      type="button"
      class="status-row"
      :title="item.title || item.value"
      :disabled="disabled"
      @click="$emit('jump', item.step)"
    >
      {{ item.label }}<b>{{ item.value }}</b
      ><i class="fa-solid fa-angle-right" aria-hidden="true" />
    </button>
    <button
      type="button"
      class="balance"
      :class="{ over: store.difficulty && store.remainingPoints < 0 }"
      :disabled="disabled"
      @click="$emit('jump', 4)"
    >
      <i class="fa-solid fa-coins" aria-hidden="true" />剩余转生点<b>{{ balance }}</b>
    </button>
    <button type="button" class="templates" :disabled="disabled" @click="$emit('template')">
      <i class="fa-solid fa-bookmark" aria-hidden="true" />角色模板
    </button>
  </aside>
  <div class="compact-balance" :class="{ over: store.difficulty && store.remainingPoints < 0 }">
    剩余转生点 <b>{{ balance }}</b>
  </div>
</template>

<style scoped>
.journey-cap,
.journey-cap nav,
.tools,
.dossier,
button,
.ornament {
  display: flex;
  align-items: center;
  gap: var(--theme-spacing-sm);
}
.journey-cap {
  grid-area: cap;
  display: grid;
  grid-template-columns: 1fr auto 1fr;
  padding: var(--theme-spacing-sm) var(--theme-spacing-xl);
  min-height: 3.75rem;
  color: var(--journey-cap-ink);
  background: var(--journey-cap);
  border-bottom: 1px solid var(--theme-window-border);
}
button {
  background: transparent;
  border: 1px solid transparent;
  color: inherit;
  min-height: 2.25rem;
  cursor: pointer;
  font: inherit;
  font-size: 0.875rem;
  border-radius: var(--theme-radius-sm);
  padding: var(--theme-spacing-xs) var(--theme-spacing-md);
  transition: background var(--theme-transition-fast);
}
button:not(:disabled):hover,
.journey-cap small {
  background: color-mix(in srgb, currentColor 10%, transparent);
}
.journey-cap i,
.journey-cap small {
  color: var(--journey-cap-accent);
}
.journey-cap small {
  padding-inline: var(--theme-spacing-xs);
  border-radius: var(--theme-radius-sm);
  font-weight: 700;
  font-size: 0.8rem;
}
.brand {
  justify-self: start;
  padding-left: 0;
}
.brand b,
.traveller b,
.templates,
.balance b {
  font-family: var(--theme-font-title);
  letter-spacing: 0.12em;
  font-size: 1.25rem;
}
.brand span {
  padding-left: var(--theme-spacing-md);
  border-left: 1px solid color-mix(in srgb, currentColor 30%, transparent);
  opacity: 0.85;
}
.tools {
  justify-self: end;
}
.tools button {
  min-width: 2.25rem;
  justify-content: center;
}
.tools button:last-child,
.templates {
  border-color: color-mix(in srgb, currentColor 24%, transparent);
}
.tools .role,
.compact-balance {
  display: none;
}
.dossier {
  grid-area: info;
  flex-direction: column;
  align-items: stretch;
  overflow: auto;
  min-height: 0;
  gap: 0;
  padding: var(--theme-spacing-xl);
  background: var(--journey-right);
  color: var(--journey-rail-ink);
}
.portrait {
  justify-content: center;
  flex: none;
  padding: 0;
  margin-block: var(--theme-spacing-sm);
}
.portrait :is(img, video) {
  display: block;
  max-width: 100%;
  height: clamp(8rem, 26vh, 18rem);
  object-fit: contain;
  border-radius: var(--theme-radius-sm);
}
.insignia {
  border-radius: 50%;
  width: clamp(5rem, 20vh, 12rem);
  aspect-ratio: 1;
  align-self: center;
  margin: var(--theme-spacing-sm) auto;
  flex: none;
  color: var(--journey-rail-accent);
  background: var(--journey-seal, none) center/contain no-repeat;
}
.insignia svg {
  display: block;
  width: 100%;
  transform: rotate(var(--journey-angle, 12deg));
  opacity: var(--journey-compass, 1);
}
.traveller {
  flex-direction: column;
  height: auto;
  min-height: max-content;
  overflow-wrap: anywhere;
  padding-block: var(--theme-spacing-md);
}
.traveller span {
  font-size: 0.8125rem;
  opacity: 0.9;
}
.ornament {
  color: var(--journey-rail-accent);
  font-size: 0.625rem;
  margin-block: var(--theme-spacing-sm);
}
.status-row,
.balance {
  padding: var(--theme-spacing-xs) 0;
  min-height: 2.6rem;
}
.status-row {
  border-radius: 0;
  border-bottom-color: color-mix(in srgb, currentColor 14%, transparent);
}
.status-row i {
  font-size: 0.7rem;
  color: var(--journey-rail-accent);
}
.status-row b,
.balance b {
  margin-left: auto;
  max-width: 62%;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.balance {
  margin-block: var(--theme-spacing-sm) var(--theme-spacing-lg);
  color: var(--journey-rail-accent);
}
.balance b {
  font-size: 1.125rem;
  letter-spacing: normal;
}
.over {
  color: var(--theme-error);
}
.templates {
  margin-top: auto;
  justify-content: center;
  min-height: 2.7rem;
  background: color-mix(in srgb, var(--journey-rail-accent) 9%, transparent);
  font-size: 1rem;
  font-weight: 700;
}
@media (max-width: 65rem) {
  .dossier,
  .brand span,
  .tools span {
    display: none;
  }
  .tools .role {
    display: flex;
  }
  .journey-cap {
    padding-inline: var(--theme-spacing-md);
  }
  .compact-balance {
    display: block;
    grid-area: budget;
    align-self: center;
    justify-self: end;
    color: var(--journey-rail-ink);
    font-size: 0.8125rem;
    padding-inline: var(--theme-spacing-md);
  }
  .compact-balance.over {
    color: var(--theme-error);
  }
  .tools,
  .journey-cap nav {
    gap: 0;
  }
  .journey-cap button {
    padding-inline: var(--theme-spacing-sm);
  }
}
@media (max-width: 48rem) {
  .journey-cap {
    grid-template-columns: 1fr auto;
    padding: var(--theme-spacing-xs) var(--theme-spacing-sm);
    gap: 0;
  }
  .journey-cap nav {
    grid-area: 2 / 1 / 3 / -1;
    justify-content: space-evenly;
  }
  .journey-cap nav button {
    padding-inline: var(--theme-spacing-xs);
    font-size: clamp(0.75rem, 3.5vw, 0.875rem);
    gap: var(--theme-spacing-xs);
  }
  .brand b {
    font-size: 1.0625rem;
  }
  .compact-balance {
    font-size: 0.75rem;
    padding-left: 0;
  }
}
@media (max-width: 23rem) {
  .journey-cap nav i {
    display: none;
  }
  .brand b {
    letter-spacing: 0;
  }
}
</style>
