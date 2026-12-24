<script setup lang="ts">
import { computed, inject, ref } from 'vue';
import { useAssetImage } from '@ui/composables/useAssetImage';
import { useTurnPortrait } from '@ui/lib/turn-visual-profile';
import { turnEntranceKey, type EntranceTab } from '@ui/lib/turn-entrance';
import type { TurnCharacterCard } from '@ui/lib/turn-character-card';
import TurnCharacterEntrance from './TurnCharacterEntrance.vue';

const props = defineProps<{ card: TurnCharacterCard; messageId?: string; animate: boolean }>();
const host = inject(turnEntranceKey, undefined);
const profile = computed(() => host?.profileFor(props.messageId, props.card.name));
const local = useAssetImage(
  () => props.card.name,
  () => ['立绘bg', '立绘'] as const,
);
const failedLocal = ref<string | null>(null);
const localUrl = computed(() => (local.url.value === failedLocal.value ? null : local.url.value));
const remote = useTurnPortrait(
  () => profile.value,
  () => props.card.name,
  () => !localUrl.value && (!local.row.value || !!local.url.value),
);
function onPortraitError() {
  if (localUrl.value) failedLocal.value = localUrl.value;
  else remote.retry();
}
function view(tab: EntranceTab) {
  host?.open({ tab, card: props.card, profile: profile.value });
}
</script>

<template>
  <TurnCharacterEntrance
    :card="card"
    :animate="animate"
    :portrait-url="localUrl ?? remote.url.value"
    :portrait-is-video="localUrl ? local.isVideo.value : remote.isVideo.value"
    :framing="localUrl ? local.row.value?.framing : undefined"
    :race-color="profile?.raceColor"
    :tier-color="profile?.tierColor"
    :entrance-quote="profile?.entranceQuote"
    @portrait-error="onPortraitError"
    @view="view"
  />
</template>
