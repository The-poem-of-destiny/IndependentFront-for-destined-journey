<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useFxEnabled } from '@ui/lib/fx-gate';
import { ownModalFocus } from '@ui/lib/modal-focus';
import type { TurnCharacterCard } from '@ui/lib/turn-character-card';
import TurnCharacterBlock from './TurnCharacterBlock.vue';
import { mountEntrance } from './turn-entrance-motion';

defineProps<{ card: TurnCharacterCard; messageId?: string }>();
const emit = defineEmits<{ close: [] }>();
const stage = ref<HTMLElement>();
const fx = useFxEnabled();
const playing = ref(fx.value);
let motion: ReturnType<typeof mountEntrance> | undefined;
let releaseFocus: (() => void) | undefined;

defineExpose({
  portraitRect: () =>
    playing.value
      ? undefined
      : stage.value?.querySelector('.entrance-portrait')?.getBoundingClientRect(),
});

function advance() {
  if (playing.value) motion?.finish();
  else emit('close');
}
function keydown(event: KeyboardEvent) {
  // 台词框和档案按钮保留原生键盘行为。长按也只消耗一次，避免跳过后立刻关闭。
  if (event.target !== stage.value && !(event.target as Element).matches('.stage-next')) return;
  if (event.key !== ' ' && event.key !== 'Enter') return;
  event.preventDefault();
  if (!event.repeat && !event.isComposing) advance();
}

onMounted(() => {
  const el = stage.value!;
  releaseFocus = ownModalFocus(el, () => emit('close'));
  motion = mountEntrance(el, playing.value, () => {
    playing.value = false;
  });
});
watch(fx, (enabled) => {
  if (!enabled) motion?.finish();
});
onBeforeUnmount(() => {
  motion?.destroy();
  releaseFocus?.();
});
</script>

<template>
  <Teleport to="body">
    <div
      ref="stage"
      class="entrance-stage"
      role="dialog"
      aria-modal="true"
      :aria-label="card.name + '登场'"
      tabindex="-1"
      @click.stop="advance"
      @keydown.stop="keydown"
      @contextmenu.stop.prevent
    >
      <div class="stage-veil" aria-hidden="true"></div>
      <button type="button" class="stage-next" @click.stop="advance">
        {{ playing ? '跳过演出' : '继续阅读' }}
      </button>
      <div class="stage-card" :inert="playing || undefined" @click.stop>
        <TurnCharacterBlock :card="card" :message-id="messageId" :animate="false" />
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.entrance-stage {
  position: fixed;
  inset: 0;
  /* 档案查看器使用 AppModal (1000)。 */
  z-index: 999;
  isolation: isolate;
  overflow: hidden;
  cursor: pointer;
  overscroll-behavior: contain;
}
.stage-veil {
  position: absolute;
  inset: 0;
  background: var(--theme-overlay-bg);
  backdrop-filter: blur(5px);
}
.stage-card {
  position: absolute;
  cursor: default;
  top: 50%;
  left: 50%;
  width: min(94%, 49rem);
  transform: translate(-50%, -50%) scale(var(--fit, 1));
}
.stage-card[inert] {
  pointer-events: none;
}
.stage-card :deep(.stage-entrance) {
  margin: 0;
}
.stage-next {
  position: absolute;
  right: max(var(--theme-spacing-md), env(safe-area-inset-right));
  bottom: max(var(--theme-spacing-md), env(safe-area-inset-bottom));
  z-index: 1;
  padding: var(--theme-spacing-sm) var(--theme-spacing-md);
  border: 1px solid var(--theme-card-border);
  border-radius: var(--theme-radius-md);
  background: var(--theme-window-bg);
  color: var(--theme-primary);
  font: inherit;
  cursor: pointer;
  transition: border-color var(--theme-transition-fast);
}
.stage-next:hover,
.stage-next:focus-visible {
  border-color: var(--theme-primary);
}

/* 同一个画框从特写展开成完整卡片；撤掉属性即完整恢复原卡取景、阴影和交互。 */
[data-camera] :deep(.ill-shell) {
  transform: var(--frame);
  box-shadow:
    0 0 0 1px var(--tier),
    0 0 24px var(--lite),
    var(--theme-shadow-lg);
}
[data-camera] :deep(.ill-shell::after) {
  content: '';
  position: absolute;
  inset: 0;
  z-index: 4;
  pointer-events: none;
  mix-blend-mode: screen;
  background: linear-gradient(
    119deg,
    transparent 33%,
    var(--lite) 46%,
    var(--tier) 50%,
    var(--lite) 51%,
    transparent 59%
  );
  opacity: var(--shine);
  transform: var(--sweep);
}
[data-camera] :deep(.entrance-portrait) {
  z-index: 3;
  transform-origin: left center;
  transform: var(--panel);
}
[data-camera] :deep(.entrance-portrait::after) {
  opacity: var(--detail);
}
[data-camera] :deep(.portrait-media) {
  object-fit: fill;
  /* 原卡用行内样式保存玩家取景，演出临时覆盖，不写回。 */
  transform-origin: top left !important;
  transform: var(--camera) !important;
}
[data-camera] :deep(.ill-right) {
  transform-origin: right center;
  transform: var(--caption);
}
.stage-card[inert] :deep(.ill-right) {
  opacity: var(--detail, 0);
}
.stage-card[inert] :deep(.ill-nav) {
  opacity: var(--nav, 0);
}

@container (max-width: 426px) {
  /* 舞台没有下方对白栏，小屏也给立绘留出完整高度。 */
  .stage-card :deep(.ill-shell:not(.text-only)) {
    max-height: min(31.875rem, 72dvh);
  }
  [data-camera] :deep(.ill-right) {
    /* 原卡窄屏在立绘上叠字，无独立右栏。 */
    z-index: 4;
  }
}
</style>
