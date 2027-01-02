<script setup lang="ts">
import { computed, inject, onMounted, ref, watch } from 'vue';
import { characterAssetRows } from '@engine/character/character-definitions';
import { useAssetImage } from '@ui/composables/useAssetImage';
import { useAssetStore } from '@ui/stores/asset-store';
import { useGameStore } from '@ui/stores/game-store';
import { useFloorUI } from '@ui/lib/floor-ui';
import { floorCharacters } from '@ui/lib/floor-characters';
import { useTurnPortrait } from '@ui/lib/turn-visual-profile';
import { turnEntranceKey, type EntranceTab } from '@ui/lib/turn-entrance';
import type { TurnCharacterCard } from '@ui/lib/turn-character-card';
import TurnCharacterEntrance from './TurnCharacterEntrance.vue';

const ENTRANCE_PORTRAIT_CHAIN = ['立绘bg', '立绘'] as const;

const props = defineProps<{
  card: TurnCharacterCard;
  messageId?: string;
  animate: boolean;
  stage?: 'once' | 'off';
}>();
const host = inject(turnEntranceKey, undefined);
// 只由逐节正文报告。舞台自身也复用这张卡，不能再次触发登场。
if (props.stage) {
  const arrive = () => host?.arrive?.(props.card, props.messageId, props.stage === 'once');
  onMounted(arrive);
  watch(() => props.card.name, arrive, { flush: 'post' });
}
const floor = useFloorUI();
const assetStore = useAssetStore();
const game = useGameStore();
const profile = computed(() => host?.profileFor(props.messageId, props.card.name));
const resolvedAssetId = computed(() => {
  const def = floor?.active
    ? floorCharacters(floor.active, floor.creation, undefined, floor.notes).characters.find(
        (c) => c.type === 'npc' && c.name === props.card.name,
      )?.definition
    : (game.characters ?? []).find((c) => c.name === props.card.name)?.definition;
  if (!def) return undefined;
  const rows = characterAssetRows(def, assetStore.assets ?? []);
  return ENTRANCE_PORTRAIT_CHAIN.flatMap((type) => rows.filter((r) => r.type === type))[0]?.id;
});
const local = useAssetImage(
  () => props.card.name,
  () => ENTRANCE_PORTRAIT_CHAIN,
  { assetId: () => resolvedAssetId.value },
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
