<script setup lang="ts">
import { ref, watchEffect } from 'vue';
import type { WanxiangScene } from '../../lib/wanxiang';
import { useFxEnabled } from '../../lib/fx-gate';
import FxWanxiangWeather from '../fx/FxWanxiangWeather.vue';

const props = defineProps<{
  side: 'left' | 'right';
  scene: WanxiangScene & { pinned: boolean };
  atlas?: ImageBitmap;
}>();
const enabled = useFxEnabled();
const map = ref<HTMLCanvasElement>();

// 不拉伸整张图，也不为每个地块加载一张插画。只把当前地块周围的小片画到侧栏。
watchEffect(
  () => {
    const { atlas, scene } = props;
    const canvas = map.value;
    if (!canvas || !atlas || !scene.center) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const span = atlas.width / 9;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(
      atlas,
      atlas.width * scene.center.x - span / 2,
      atlas.height * scene.center.y - span / 2,
      span,
      span,
      0,
      0,
      canvas.width,
      canvas.height,
    );
  },
  { flush: 'post' },
);
</script>

<template>
  <div class="wx-scenery" :class="'wx-' + side" aria-hidden="true">
    <div class="wx-stars" />
    <template v-if="side === 'left'">
      <div v-if="atlas && scene.center" class="wx-map">
        <canvas ref="map" width="640" height="640" />
        <span v-if="scene.pinned" class="wx-pin" />
      </div>
      <div v-else class="wx-compass" />
    </template>
    <div v-else class="wx-landscape" />
    <FxWanxiangWeather
      v-if="enabled"
      :side="side"
      :night="scene.night"
      :sunset="scene.sunset"
      :weather="scene.weather"
      :terrain="scene.terrain"
    />
  </div>
</template>
