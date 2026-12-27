<script setup lang="ts">
import { computed, ref, watchEffect } from 'vue';
import type { WanxiangScene } from '../../lib/wanxiang';

const props = defineProps<{ scene: WanxiangScene; atlas?: ImageBitmap }>();
const canvas = ref<HTMLCanvasElement>();
const engraved = ref(false);
// 旧版舆图的页边版画，按 2050 单位宽的原画归一化。其他画幅与无图档用内置符号。
const plates = {
  kraken: [1315, 83, 221, 143],
  dragon: [752, 1017, 130, 53],
  rabbit: [1916, 637, 116, 150],
  sun: [1789, 31, 228, 228],
  griffin: [1022, 103, 199, 116],
  fish: [1273, 1050, 190, 100],
  star: [73, 68, 98, 108],
};
const icon = computed(
  () =>
    ({
      kraken: 'anchor',
      dragon: 'dragon',
      rabbit: 'wheat-awn',
      sun: 'sun',
      griffin: 'feather',
      fish: 'fish',
      star: 'snowflake',
      compass: 'compass',
    })[props.scene.emblem],
);

watchEffect(
  () => {
    engraved.value = false;
    const { atlas, scene } = props;
    const target = canvas.value;
    const mark = scene.emblem;
    if (
      !target ||
      !atlas ||
      mark === 'compass' ||
      Math.abs(atlas.width / atlas.height - 1.753) > 0.01
    )
      return;
    const ctx = target.getContext('2d');
    if (!ctx) return;
    const [x, y, w, h] = plates[mark];
    const scale = atlas.width / 2050;
    const width = (target.width = Math.round(w * scale));
    const height = (target.height = Math.round(h * scale));
    ctx.drawImage(atlas, x * scale, y * scale, w * scale, h * scale, 0, 0, width, height);
    // 把版画明度转成墨线透明度，去掉图纸底色，按当前地块的金色重新套印。
    const image = ctx.getImageData(0, 0, width, height);
    const data = image.data;
    for (let i = 0; i < data.length; i += 4) {
      const light = (data[i] + data[i + 1] * 2 + data[i + 2]) / 4;
      const u = ((i / 4) % width) / width,
        v = Math.floor(i / 4 / width) / height;
      const edge = Math.min(1, Math.min(u, v, 1 - u, 1 - v) * 15);
      const margin =
        mark === 'dragon'
          ? Math.max(0, Math.min(1, (v - 0.06) * 6, (data[i] - data[i + 1] + 22) / 18))
          : 1;
      data[i + 3] = 255 * Math.max(0, (211 - light) / 186) * edge * margin;
    }
    ctx.putImageData(image, 0, 0);
    ctx.globalCompositeOperation = 'source-in';
    ctx.fillStyle = mark === 'sun' ? scene.style['--wx-deep'] : scene.style['--wx-gold'];
    ctx.fillRect(0, 0, width, height);
    engraved.value = true;
  },
  { flush: 'post' },
);
</script>

<template>
  <span class="wx-dial" aria-hidden="true">
    <span v-if="scene.style['--wx-hand']" class="wx-hand" />
    <span class="wx-engraving" :class="{ 'wx-sun': scene.emblem === 'sun' && engraved }">
      <canvas v-show="engraved" ref="canvas" />
      <i v-if="!engraved" class="fa-solid" :class="'fa-' + icon" />
    </span>
  </span>
</template>
