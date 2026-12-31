<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useDialoguePortrait } from '../../lib/dialogue-portrait';
import AssetMedia from '../shared/AssetMedia.vue';

const props = defineProps<{ speaker: string; showPortrait: boolean; location: string }>();

// 地点只选择内置布景，不能作为图片地址。立绘bg 是整幅人像，不能叠在布景上。
const waterside = computed(() =>
  /港口|港湾|码头|渡口|水闸|桥墩|河岸|河畔|河道|江岸|湖畔|湖岸|海岸|海湾|海滩|海域/.test(
    props.location,
  ),
);
const standee = ['立绘'] as const;
const portrait = useDialoguePortrait(() => (props.showPortrait ? props.speaker : ''), standee);
// 切换时立即卸载前一个素材位，避免在新图读取和解码期间显示上一人的脸。
const key = computed(() => {
  const match = portrait.value;
  return match && JSON.stringify([match.saveId, props.speaker, match.assetId]);
});
const loaded = ref(false);
watch(key, () => {
  loaded.value = false;
});
</script>

<template>
  <div class="novel-backdrop" :class="{ waterside }" aria-hidden="true">
    <div
      v-if="portrait"
      :key="key"
      class="novel-standee"
      :class="{ loaded }"
      @load.capture="loaded = true"
      @loadeddata.capture="loaded = true"
      @error.capture="loaded = false"
    >
      <AssetMedia :name="speaker" :type="standee" :asset-id="portrait.assetId" />
    </div>
  </div>
</template>

<style scoped>
.novel-backdrop {
  position: absolute;
  inset: 0;
  overflow: hidden;
  pointer-events: none;
  user-select: none;
  background-color: var(--theme-window-bg);
  background-image: var(--novel-landscape, none);
  background-position: center 51%;
  background-size: cover;
  background-repeat: no-repeat;
}
.waterside {
  background-image: var(--novel-landscape-water, var(--novel-landscape, none));
}
.novel-backdrop::before {
  content: '';
  position: absolute;
  inset: 0;
  background: linear-gradient(
    90deg,
    color-mix(in srgb, var(--theme-overlay-bg) 55%, transparent),
    transparent 43%,
    transparent 81%,
    color-mix(in srgb, var(--theme-overlay-bg) 30%, transparent)
  );
}
.novel-standee {
  position: absolute;
  top: 1%;
  left: 39.5%;
  width: min(79%, 110vh);
  height: 146%;
  transform: translateX(-50%);
  opacity: 0;
}
.novel-standee.loaded {
  opacity: 1;
}
.novel-standee :deep(.asset-media) {
  object-fit: contain;
  object-position: center top;
  filter: drop-shadow(0 7px 19px color-mix(in srgb, var(--theme-overlay-bg) 48%, transparent));
}
@media (max-width: 880px) {
  .novel-backdrop {
    background-position: 60% center;
  }
  .novel-standee {
    left: 43%;
    top: 4%;
    width: 90%;
  }
}
@media (max-aspect-ratio: 10/11) {
  .novel-standee {
    left: 46.5%;
    top: 6%;
    width: 122%;
    height: 122%;
  }
  .waterside {
    background-position: 51% center;
  }
}
@media (max-height: 535px) and (orientation: landscape) {
  .novel-standee {
    left: 41%;
    top: 5%;
    height: 112%;
  }
}
</style>
