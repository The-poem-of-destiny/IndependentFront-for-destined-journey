<script setup lang="ts">
import { ref, watch } from 'vue';
import { useFxEnabled } from '../../lib/fx-gate';
import { requestFrame } from '../../lib/fx-ticker';
import { createWeatherPainter, type WanxiangWeatherProps } from './wanxiang-weather';

const props = defineProps<WanxiangWeatherProps>();
const fxEnabled = useFxEnabled();
const canvas = ref<HTMLCanvasElement | null>(null);

// 两栏共用特效帧源。仅在画布出现时分配粒子和观察器，换天气直接读最新属性。
watch(
  [canvas, () => props.side],
  ([el, side], _, onCleanup) => {
    if (!el) return;
    const ctx = el.getContext('2d');
    if (!ctx) return;
    const paint = createWeatherPainter(ctx, side);
    let width = 0;
    let height = 0;
    let clock = 0;
    let last: number | undefined;
    let cancel: (() => void) | undefined;
    let disposed = false;
    let visible = typeof IntersectionObserver === 'undefined';

    function tick(now: number) {
      if (disposed || !visible || !width || !height) return;
      const { weather } = props;
      const falling = weather === 'rain' || weather === 'storm' || weather === 'snow';
      const step = 1000 / (falling ? 30 : 20);
      if (last === undefined || now - last >= step - 0.5) {
        // 切回后台标签页时不追赶错过的帧。
        if (last !== undefined) clock += Math.min(now - last, 90) / 1000;
        last = now;
        paint(props, width, height, clock);
      }
      cancel = requestFrame(tick);
    }

    function refresh() {
      cancel?.();
      last = undefined;
      if (!disposed && visible && width && height) cancel = requestFrame(tick);
    }

    const resize = () => {
      if (disposed) return;
      width = el.clientWidth;
      height = el.clientHeight;
      if (width && height) {
        // 统一按侧栏 CSS 像素作画，单栏上限 64 万像素。
        const scale = Math.min(
          window.devicePixelRatio || 1,
          2,
          Math.sqrt(640000 / (width * height)),
        );
        const w = Math.max(1, Math.floor(width * scale));
        const h = Math.max(1, Math.floor(height * scale));
        if (el.width !== w) el.width = w;
        if (el.height !== h) el.height = h;
        ctx.setTransform(w / width, 0, 0, h / height, 0, 0);
      }
      refresh();
    };
    const size = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(resize) : null;
    if (size) size.observe(el);
    else window.addEventListener('resize', resize);
    const intersection =
      typeof IntersectionObserver !== 'undefined'
        ? new IntersectionObserver((entries) => {
            visible = entries[entries.length - 1].isIntersecting;
            refresh();
          })
        : null;
    intersection?.observe(el);
    resize();

    onCleanup(() => {
      disposed = true;
      cancel?.();
      intersection?.disconnect();
      if (size) size.disconnect();
      else window.removeEventListener('resize', resize);
    });
  },
  { flush: 'post' },
);
</script>

<template>
  <canvas
    v-if="fxEnabled && weather !== 'unknown'"
    ref="canvas"
    class="fx-overlay fx-wanxiang-weather"
    :data-side="side"
    aria-hidden="true"
  />
</template>

<style scoped>
/* 装饰只覆盖所在侧栏。地图和景物处保留细节，正文与操作区让出。 */
:root[data-fx='on'] .fx-overlay.fx-wanxiang-weather {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  z-index: 0;
  pointer-events: none;
  mask-image: linear-gradient(#000a, #0005 28%, #0001 47%, #0003 68%, #000 87%);
}
:root[data-fx='on'] .fx-overlay.fx-wanxiang-weather[data-side='left'] {
  mask-image: linear-gradient(#0004, transparent 38%, #0004 56%, #000 79%);
}
</style>
