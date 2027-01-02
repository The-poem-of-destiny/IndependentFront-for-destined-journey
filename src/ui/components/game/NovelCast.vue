<script setup lang="ts">
import { computed, nextTick, ref, shallowRef, watch, type CSSProperties } from 'vue';
import { getTierConfig } from '@engine/character/tier-constants';
import type { NovelMember } from '@ui/composables/useNovelCast';
import { useFxEnabled } from '@ui/lib/fx-gate';
import { useNsfwText } from '@ui/composables/useNsfwText';
import NovelCastPortrait from './NovelCastPortrait.vue';

const props = defineProps<{
  cards: readonly NovelMember[];
  absent?: readonly NovelMember[];
  active: string;
  messageId?: string;
  origins?: ReadonlyMap<string, string>;
  collapsed: boolean;
}>();
const emit = defineEmits<{
  open: [card: NovelMember];
  switch: [];
  'update:collapsed': [collapsed: boolean];
}>();
const fx = useFxEnabled();
const filter = useNsfwText();
const away = ref(false);
const members = computed(() => (away.value ? (props.absent ?? []) : props.cards));
const switchLabel = computed(() => (away.value ? '切换到在场人物' : '切换到不在场人物'));
const list = ref<HTMLElement>();
const flight = shallowRef<{ name: string; style: CSSProperties }>();
function details(card: NovelMember) {
  const tier = card.tier ? getTierConfig(card.tier)?.name : undefined;
  return [tier ?? card.tierName, card.level == null ? '' : 'Lv. ' + card.level]
    .filter(Boolean)
    .join(' · ');
}
function finish() {
  flight.value = undefined;
}

// 只滚动人物列表，不能让自动定位人物带动整页或对话框。
function reveal(name: string) {
  const el = list.value;
  if (!el || props.collapsed) return;
  const member = Array.from(el.children).find((item) => item.getAttribute('data-name') === name);
  if (!member) return;
  const bounds = el.getBoundingClientRect();
  const slot = member.getBoundingClientRect();
  if (slot.top < bounds.top + 10) el.scrollTop -= bounds.top + 10 - slot.top;
  else if (slot.bottom > bounds.bottom - 10) el.scrollTop += slot.bottom - bounds.bottom + 10;
  return member;
}
watch(
  () => props.absent !== undefined,
  () => {
    away.value = false;
  },
);
watch(
  [list, () => props.active, () => props.collapsed, () => props.messageId],
  () => {
    finish();
    reveal(props.active);
  },
  { flush: 'post' },
);
watch(fx, finish);
watch(
  () => flight.value && members.value.some((card) => card.name === flight.value?.name),
  (present) => {
    if (!present) finish();
  },
);

async function land(name: string, from: DOMRect) {
  finish();
  away.value = !!props.absent?.some((person) => person.name === name);
  if (props.collapsed) emit('update:collapsed', false);
  await nextTick();
  // 飞行时临时把原头像移出可滚动列表。姓名换行不影响落点。
  const target = reveal(name)?.querySelector('.cast-badge')?.getBoundingClientRect();
  if (!fx.value || !target?.width || !from.width || !from.height) return;
  const size = Math.min(from.width, from.height, window.innerHeight * 0.38);
  const x = from.left + from.width / 2 - target.left - target.width / 2;
  const y = from.top + Math.min(from.height * 0.28, size * 0.6) - target.top - target.height / 2;
  const scale = size / target.width;
  flight.value = {
    name,
    style: {
      left: target.left + 'px',
      top: target.top + 'px',
      '--cast-size': target.width + 'px',
      '--start': `translate(${x}px,${y}px) scale(${scale})`,
      '--mid': `translate(${x * 0.54}px,${y * 0.56 - 42}px) scale(${Math.sqrt(scale)})`,
    },
  };
}
defineExpose({ land });
</script>

<template>
  <aside
    v-if="cards.length || absent?.length"
    class="novel-cast"
    :aria-label="away ? '不在场人物' : '在场人物'"
    @click.stop
    @mousedown.prevent
  >
    <div class="cast-controls">
      <button
        v-if="absent && !collapsed"
        class="cast-switch"
        type="button"
        :aria-label="switchLabel"
        :title="switchLabel"
        @click="
          away = !away;
          emit('switch');
        "
      >
        {{ away ? '不在场' : '在场' }}
        <i class="fa-solid fa-arrow-right-arrow-left" aria-hidden="true"></i>
      </button>
      <button
        class="cast-toggle"
        type="button"
        :aria-expanded="!collapsed"
        :aria-label="collapsed ? '展开人物栏' : '收起人物栏'"
        @click="emit('update:collapsed', !collapsed)"
      >
        <i
          class="fa-solid"
          :class="collapsed ? 'fa-chevron-left' : 'fa-chevron-right'"
          aria-hidden="true"
        ></i>
      </button>
    </div>
    <div
      :key="away ? 'absent' : 'present'"
      ref="list"
      class="cast-list"
      :class="{ folded: collapsed }"
      :inert="collapsed || undefined"
    >
      <button
        v-for="card in members"
        :key="card.name"
        type="button"
        class="cast-member"
        :class="{ active: card.name === active }"
        :data-name="card.name"
        :aria-current="card.name === active || undefined"
        :aria-label="'查看' + filter(card.name) + '的档案'"
        aria-haspopup="dialog"
        @click="emit('open', card)"
      >
        <span class="cast-label" aria-hidden="true">
          {{ filter(card.name) }}
          <small v-if="card.tier || card.tierName || card.level != null">{{ details(card) }}</small>
        </span>
        <span class="cast-badge">
          <Teleport to="body" :disabled="flight?.name !== card.name">
            <NovelCastPortrait
              :class="{ 'cast-flyer': flight?.name === card.name }"
              :style="flight?.name === card.name ? flight.style : undefined"
              :card="card"
              :message-id="origins?.get(card.name) ?? messageId"
              @animationend.self="finish"
              @animationcancel.self="finish"
            />
          </Teleport>
        </span>
        <span class="cast-name" aria-hidden="true">{{ filter(card.name) }}</span>
      </button>
      <span v-if="!members.length" class="cast-empty" role="status">暂无人物</span>
    </div>
  </aside>
</template>

<style scoped>
.novel-cast {
  --cast-size: clamp(56px, 8.2dvh, 82px);
  position: absolute;
  top: var(--cast-center, 40%);
  right: calc(var(--outer) - 14px);
  transform: translateY(-50%);
  width: 112px;
  max-height: min(var(--cast-room, 53dvh), 55%);
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--theme-spacing-xs);
  pointer-events: none;
  cursor: default;
}
.novel-cast button {
  display: flex;
  align-items: center;
  justify-content: center;
  flex: none;
  padding: 0;
  border: 0;
  background: transparent;
  font: inherit;
  cursor: pointer;
  user-select: none;
}
.novel-cast button:focus-visible {
  outline: 2px solid var(--glint);
  outline-offset: 3px;
}
.cast-controls {
  display: flex;
  justify-content: center;
  align-items: center;
  gap: var(--theme-spacing-xs);
}
.cast-controls button,
.cast-list {
  pointer-events: auto;
}
.novel-cast .cast-controls button {
  min-width: 2rem;
  min-height: 2rem;
  border-radius: 2rem;
  border: 1px solid color-mix(in srgb, var(--glint) 52%, transparent);
  background: color-mix(in srgb, var(--ink) 82%, transparent);
  color: var(--glint);
  font-size: 0.82rem;
  box-shadow: var(--theme-shadow-md);
}
.novel-cast .cast-controls button:hover {
  border-color: var(--glint);
  background: var(--ink);
}
.novel-cast .cast-controls button.cast-switch {
  padding: 0 0.58em;
  font-size: 0.8rem;
  gap: 0.4em;
  white-space: nowrap;
}
.cast-switch i {
  font-size: 0.8em;
}
.cast-list {
  display: flex;
  flex-direction: column;
  align-items: center;
  width: 100%;
  min-height: 0;
  gap: clamp(14px, 2dvh, 21px);
  padding: 12px 0 4px;
  overflow-y: auto;
  overscroll-behavior: contain;
  scrollbar-width: none;
}
.cast-list.folded {
  visibility: hidden;
  pointer-events: none;
}
.novel-cast button.cast-member {
  flex-direction: column;
  width: 100%;
  gap: 9px;
  outline-offset: -2px;
}
.cast-badge {
  position: relative;
  width: var(--cast-size);
  height: var(--cast-size);
}
.cast-member:is(.active, :hover, :focus-visible) .cast-portrait {
  box-shadow:
    0 0 0 3px var(--ink),
    0 0 0 4px var(--glint),
    0 0 0 7px var(--ink),
    0 0 0 8px color-mix(in srgb, var(--glint) 66%, transparent),
    0 0 20px var(--tier);
}
.active .cast-badge:has(.cast-portrait)::before,
.active .cast-badge:has(.cast-portrait)::after {
  content: '';
  position: absolute;
  top: calc(50% - 4px);
  right: -11px;
  z-index: 1;
  width: 8px;
  height: 8px;
  background: var(--glint);
  box-shadow:
    0 0 0 1px var(--ink),
    0 0 8px var(--theme-primary);
  transform: rotate(45deg);
}
.active .cast-badge:has(.cast-portrait)::before {
  left: -11px;
  right: auto;
}
.cast-name,
.cast-empty {
  box-sizing: border-box;
  width: 100%;
  color: var(--paper);
  background: linear-gradient(
    90deg,
    transparent,
    color-mix(in srgb, var(--ink) 90%, transparent) 14% 86%,
    transparent
  );
  font: 530 0.8125rem/1.4 var(--theme-font-title);
  padding: 2px 0.55em;
  text-align: center;
  text-shadow: 0 1px 3px var(--ink);
}
.cast-name {
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  overflow-wrap: anywhere;
  white-space: normal;
  text-wrap: balance;
}
.cast-member:is(.active, :hover, :focus-visible) .cast-name {
  color: var(--glint);
}
.cast-label {
  position: absolute;
  right: calc(100% - 14px);
  width: max-content;
  max-width: min(60vw, 20rem);
  padding: var(--theme-spacing-sm) var(--theme-spacing-lg) var(--theme-spacing-sm) 3rem;
  pointer-events: none;
  opacity: 0;
  text-align: right;
  white-space: normal;
  overflow-wrap: anywhere;
  background: linear-gradient(90deg, transparent, var(--ink) 30%);
  color: var(--glint);
  font-size: 0.95rem;
  letter-spacing: 0.09em;
  transition: opacity var(--motion-duration-fast) var(--motion-ease-standard);
}
.cast-label small {
  display: block;
  margin-top: var(--theme-spacing-xs);
  color: var(--paper);
  font-size: 0.75rem;
}
.cast-member:focus-visible .cast-label {
  opacity: 1;
}
@media (hover: hover) {
  .cast-member:hover .cast-label {
    opacity: 1;
  }
}
.cast-portrait.cast-flyer {
  position: fixed;
  z-index: 998;
  width: var(--cast-size);
  height: var(--cast-size);
  pointer-events: none;
  animation: cast-land calc(18 * var(--motion-stagger-step)) cubic-bezier(0.36, 0, 0.16, 1) both;
}
@keyframes cast-land {
  from {
    opacity: 0.84;
    transform: var(--start);
  }
  50% {
    opacity: 1;
    transform: var(--mid);
  }
  to {
    transform: none;
  }
}
@media (max-width: 650px) {
  .novel-cast {
    width: 92px;
    right: calc(5.4vw - 14px);
    --cast-size: clamp(43px, 12vw, 59px);
  }
  .novel-cast .cast-controls button {
    min-width: 28px;
    min-height: 28px;
  }
  .novel-cast .cast-controls button.cast-switch,
  .cast-name,
  .cast-empty {
    font-size: 0.75rem;
  }
  .novel-cast .cast-controls button.cast-switch {
    padding: 0 0.35em;
    gap: 0.25em;
  }
}
@media (max-height: 535px) and (orientation: landscape) {
  .novel-cast {
    --cast-size: 36px;
  }
  .cast-list {
    gap: 8px;
    padding-block: 9px 2px;
  }
  .novel-cast button.cast-member {
    gap: 5px;
  }
  .cast-name {
    font-size: 0.75rem;
  }
}
@media (prefers-reduced-motion: reduce) {
  .cast-label {
    transition: none;
  }
}
</style>
