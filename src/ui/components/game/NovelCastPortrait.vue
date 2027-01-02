<script setup lang="ts">
import { computed, inject, ref } from 'vue';
import { VN_AVATAR_CHAIN } from '@engine/assets/asset-resolve';
import type { NovelMember } from '@ui/composables/useNovelCast';
import { useAssetImage } from '@ui/composables/useAssetImage';
import { useNsfwText } from '@ui/composables/useNsfwText';
import { useDialoguePortrait } from '@ui/lib/dialogue-portrait';
import { tierVar } from '@ui/lib/quality-colors';
import { turnEntranceKey } from '@ui/lib/turn-entrance';
import { useTurnPortrait } from '@ui/lib/turn-visual-profile';
import CharacterPortrait from '../shared/CharacterPortrait.vue';

const props = defineProps<{ card: NovelMember; messageId?: string }>();
const host = inject(turnEntranceKey, undefined);
const filter = useNsfwText();
const profile = computed(() =>
  'saveId' in props.card ? undefined : host?.profileFor(props.messageId, props.card.name),
);
const tier = computed(() => {
  const color = profile.value?.tierColor;
  if (color && /^#(?:[a-f\d]{3}|[a-f\d]{6})$/i.test(color)) return color;
  return props.card.tier ? tierVar(props.card.tier) : 'var(--theme-primary)';
});

// 优先使用角色显式关联的头像。尚未入册的初见人物也可以按姓名找到本地素材。
const linked = useDialoguePortrait(() => props.card.name, VN_AVATAR_CHAIN);
const local = useAssetImage(() => linked.value?.assetKey ?? props.card.name, VN_AVATAR_CHAIN, {
  assetId: () => linked.value?.assetId,
});
const failed = ref<string | null>(null);
const localUrl = computed(() => (local.url.value === failed.value ? null : local.url.value));
const remote = useTurnPortrait(
  () => profile.value,
  () => props.card.name,
  () => !localUrl.value && (!local.row.value || !!local.url.value),
);
const url = computed(() => localUrl.value ?? remote.url.value);
function onError() {
  if (localUrl.value) failed.value = localUrl.value;
  else remote.retry();
}
const framing = computed(() => {
  const row = localUrl.value ? local.row.value : null;
  return (
    row?.framing ??
    (row?.type === '头像' || row?.type === '头像vn'
      ? { x: 50, y: 50, scale: 1 }
      : { x: 50, y: 6, scale: 2 })
  );
});
</script>

<template>
  <span
    class="cast-portrait"
    :style="{ '--tier': tier }"
    aria-hidden="true"
    @error.capture="onError"
  >
    <CharacterPortrait
      v-if="url"
      :name="filter(card.name)"
      :src="url"
      :video="localUrl ? local.isVideo.value : remote.isVideo.value"
      :framing="framing"
      fill
    />
    <b v-else>{{ Array.from(filter(card.name))[0] }}</b>
  </span>
</template>

<style scoped>
.cast-portrait {
  box-sizing: border-box;
  display: grid;
  grid-template: minmax(0, 1fr) / minmax(0, 1fr);
  place-items: center;
  width: 100%;
  height: 100%;
  overflow: hidden;
  border: 2px solid color-mix(in srgb, var(--tier) 76%, var(--theme-text-primary));
  border-radius: 50%;
  background: radial-gradient(
    ellipse at 50% 32%,
    color-mix(in srgb, var(--tier) 24%, var(--theme-card-bg)),
    var(--theme-window-bg)
  );
  color: var(--theme-text-primary);
  box-shadow:
    0 0 0 3px var(--theme-window-bg),
    0 0 0 4px color-mix(in srgb, var(--theme-primary) 70%, transparent),
    var(--theme-shadow-md);
  font: 550 calc(var(--cast-size) * 0.42) var(--theme-font-title);
}
.cast-portrait b {
  display: grid;
  place-items: center;
  width: 80%;
  height: 80%;
  border: 1px dashed color-mix(in srgb, var(--tier) 48%, transparent);
  border-radius: inherit;
  font: inherit;
}
</style>
