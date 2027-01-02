<script setup lang="ts">
import { computed, getCurrentInstance, inject, onMounted, ref, shallowRef, watch } from 'vue';
import { useDialoguePortrait } from '../../lib/dialogue-portrait';
import { useFloorUI } from '../../lib/floor-ui';
import { useFxEnabled } from '../../lib/fx-gate';
import { useNsfwText } from '../../composables/useNsfwText';
import { tierVar } from '../../lib/quality-colors';
import type { TurnCharacterCard } from '../../lib/turn-character-card';
import { turnEntranceKey } from '../../lib/turn-entrance';
import { useGameStore } from '../../stores/game-store';
import { useLandscapeImage } from '../../composables/useLandscapeImage';
import {
  landscapeRevision,
  loadLocalLandscapes,
  type NovelScenery,
} from '../../lib/novel-landscapes';
import { sceneryForLocation } from '../../lib/novel-scenery';
import { wanxiangWeather } from '../../lib/wanxiang';
import AssetMedia from '../shared/AssetMedia.vue';

const props = defineProps<{
  speaker: string;
  card?: Pick<TurnCharacterCard, 'name' | 'tier'>;
  messageId?: string;
  interactive?: boolean;
  showPortrait: boolean;
  location: string;
  background?: NovelScenery;
  nextBackgroundTag?: string;
  hour?: number;
  weather?: string;
}>();
const emit = defineEmits<{ inspect: [] }>();

// 首次打开阅读器时才读取本地开发目录。立绘bg 是整幅人像，不能叠在布景上。
onMounted(loadLocalLandscapes);
const requested = computed(() => props.background ?? sceneryForLocation(props.location));
const { frame, settled } = useLandscapeImage(
  requested,
  () => props.location,
  () => props.nextBackgroundTag,
);
const scenery = computed(() => frame.value?.scene ?? 'neutral');
const image = ref<HTMLImageElement>();
const imageState = ref<'loading' | 'ready' | 'failed'>('loading');
watch([scenery, landscapeRevision, () => frame.value?.url], () => {
  imageState.value = 'loading';
});
// load 只表示数据到齐。等浏览器解码完再撤下上一幅，避免换景瞬间露出暗底。
function holdPrevious(element: Element, done: () => void) {
  if (!element.querySelector('img') || imageState.value !== 'loading') return done();
  watch([scenery, imageState, landscapeRevision], () => done(), { once: true, flush: 'post' });
}
async function imageSettled(event: Event) {
  const node = image.value;
  if (!node || event.target !== node) return;
  let ready = event.type === 'load';
  if (ready && node.decode) {
    try {
      await node.decode();
    } catch {
      ready = false;
    }
  }
  // 快速回翻到同一地点也会创建新节点，晚到的解码结果只能归属原节点。
  if (node === image.value) {
    imageState.value = ready ? 'ready' : 'failed';
    settled();
  }
}
const active = computed(() => (imageState.value === 'failed' ? undefined : frame.value));
const displayed = computed(() => (active.value ? scenery.value : 'neutral'));
const light = computed(() => {
  if (!active.value?.daylight) return;
  const hour = props.hour;
  const sky = wanxiangWeather(props.weather ?? '');
  return {
    night: hour !== undefined && (hour < 5 || hour >= 20),
    twilight: hour !== undefined && ((hour >= 5 && hour < 7) || (hour >= 17 && hour < 20)),
    overcast: sky === 'cloud' || sky === 'rain' || sky === 'storm',
    mist: sky === 'fog' || sky === 'snow',
  };
});
// 舞台直接叠在场景上，缺少专用立绘时留空，不能降级到带底图的普通画像。
const standee = ['立绘vn'] as const;
const linked = useDialoguePortrait(() => (props.showPortrait ? props.speaker : ''), standee);
const pinia = getCurrentInstance()?.proxy?.$pinia;
const game = pinia && useGameStore(pinia);
const floor = useFloorUI();
const host = inject(turnEntranceKey, undefined);
const matches = computed(() => !!props.speaker && props.card?.name === props.speaker);
const portrait = computed(() => {
  if (linked.value) return linked.value;
  // 草稿中已登场但尚未入册的角色只能用同名本地立绘。名册内重名或分属别档时不猜身份。
  if (
    !game ||
    !props.showPortrait ||
    !matches.value ||
    game.characters?.some((c) => c.name === props.speaker)
  )
    return;
  return { saveId: floor?.saveId ?? game.activeSaveId, assetKey: undefined, assetId: undefined };
});
// 切换时立即卸载前一个素材位，避免在新图读取和解码期间显示上一人的脸。
const key = computed(() => {
  const match = portrait.value;
  return match && JSON.stringify([match.saveId, props.speaker, match.assetKey, match.assetId]);
});
type Media = HTMLImageElement | HTMLVideoElement;
const media = shallowRef<Media>();
const inspectable = computed(() => !!media.value && !!props.interactive && matches.value);
const hovered = ref(false);
const fx = useFxEnabled();
const filter = useNsfwText();
const tier = computed(() => {
  const color = host?.profileFor(props.messageId, props.speaker)?.tierColor;
  if (color && /^#(?:[a-f\d]{3}|[a-f\d]{6})$/i.test(color)) return color;
  return props.card?.tier ? tierVar(props.card.tier) : 'var(--theme-primary)';
});
const slot = ref<HTMLElement>();
function mediaChanged(event?: Event) {
  if (event && event.currentTarget !== slot.value) return;
  media.value = event?.type === 'error' ? undefined : (event?.target as Media | undefined);
  hovered.value = false;
  pixels = undefined;
}
watch(key, () => mediaChanged());

// 静态立绘首次命中才读一次缩略像素，之后悬停只查内存。视频按画面范围命中。
const size = 160;
let pixels: Uint8ClampedArray | null | undefined;
function alphaMask(image: HTMLImageElement) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  try {
    ctx.drawImage(image, 0, 0, size, size);
    return ctx.getImageData(0, 0, size, size).data;
  } catch {
    return null;
  }
}
function hit(event: MouseEvent) {
  const el = media.value;
  if (!el || !inspectable.value) return false;
  const bounds = el.getBoundingClientRect();
  const video = el instanceof HTMLVideoElement;
  const w = video ? el.videoWidth : el.naturalWidth;
  const h = video ? el.videoHeight : el.naturalHeight;
  if (!w || !h || !bounds.width || !bounds.height) return false;
  // 与下方 object-fit: contain / center top 对齐，左右和底部的留白仍用于翻页。
  const scale = Math.min(bounds.width / w, bounds.height / h);
  const x = (event.clientX - bounds.left - (bounds.width - w * scale) / 2) / (w * scale);
  const y = (event.clientY - bounds.top) / (h * scale);
  if (x < 0 || x >= 1 || y < 0 || y >= 1) return false;
  if (video) return true;
  if (pixels === undefined) pixels = alphaMask(el);
  return !pixels || pixels[(Math.floor(y * size) * size + Math.floor(x * size)) * 4 + 3] >= 24;
}
function inspect(event: MouseEvent) {
  if (
    event.button ||
    event.altKey ||
    event.ctrlKey ||
    event.metaKey ||
    event.shiftKey ||
    !hit(event)
  )
    return;
  event.stopPropagation();
  emit('inspect');
}
</script>

<template>
  <div class="novel-backdrop" :class="displayed" :aria-hidden="inspectable ? undefined : true">
    <!-- 内容源更换或锁定时销毁整段过渡，不保留上一幅已解密图片。 -->
    <Transition :key="landscapeRevision" name="novel-scene" mode="in-out" @enter="holdPrevious">
      <div :key="scenery" class="novel-landscape" :class="[displayed, light]">
        <img
          v-if="active"
          ref="image"
          :src="active.url"
          :style="{ '--portrait-x': active.portraitX + '%' }"
          :class="{ ready: imageState === 'ready' }"
          alt=""
          decoding="async"
          @load="imageSettled"
          @error="imageSettled"
        />
      </div>
    </Transition>
    <div
      v-if="portrait"
      :key="key"
      ref="slot"
      class="novel-standee"
      :class="{ loaded: !!media, inspectable, hovered: inspectable && hovered }"
      :style="inspectable ? { '--standee-tier': tier } : undefined"
      @load.capture="mediaChanged"
      @loadeddata.capture="mediaChanged"
      @error.capture="mediaChanged"
      @mousemove="hovered = fx && hit($event)"
      @mouseleave="hovered = false"
      @click="inspect"
    >
      <!-- 透明区点击须以普通正文目标冒泡，键盘按钮单独接管焦点和激活。 -->
      <button
        v-if="inspectable"
        type="button"
        class="standee-inspect"
        aria-haspopup="dialog"
        :aria-label="'查看' + filter(speaker) + '的角色档案'"
        @click.stop="emit('inspect')"
      ></button>
      <AssetMedia
        :name="speaker"
        :type="standee"
        :asset-key="portrait.assetKey"
        :asset-id="portrait.assetId"
      >
        <span hidden @vue:mounted="mediaChanged()" />
      </AssetMedia>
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
  background: radial-gradient(
    ellipse at 60% 35%,
    color-mix(in srgb, var(--theme-primary) 20%, var(--theme-window-bg)),
    var(--theme-window-bg) 75%
  );
}
.novel-landscape {
  position: absolute;
  inset: 0;
  isolation: isolate;
}
.novel-landscape img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
  object-position: center 51%;
  opacity: 0;
  transition: opacity var(--motion-duration-base) var(--motion-ease-enter);
}
.novel-landscape img.ready {
  opacity: 1;
}
.novel-landscape.night {
  --exposure: 0.65;
  --chroma: 0.92;
}
.novel-landscape.night::after {
  content: '';
  position: absolute;
  inset: 0;
  background: var(--theme-mp);
  mix-blend-mode: color;
  opacity: 0.44;
}
.novel-landscape.twilight {
  --exposure: 0.85;
  --chroma: 1.12;
}
.novel-landscape.overcast {
  --cloud: 0.9;
  --haze: 0.78;
}
.novel-landscape.mist {
  --clarity: 0.78;
  --haze: 0.65;
}
.novel-landscape:is(.night, .twilight, .overcast, .mist) {
  filter: brightness(calc(var(--exposure, 1) * var(--cloud, 1)))
    saturate(calc(var(--chroma, 1) * var(--haze, 1))) contrast(var(--clarity, 1));
}
.novel-landscape.neutral {
  background: url('../../assets/themes/obsidian/gilded-orrery-field-v3.webp') center / cover
    no-repeat;
  opacity: 0.55;
}
.novel-scene-enter-active {
  transition: opacity var(--motion-duration-base) var(--motion-ease-enter);
}
.novel-scene-leave-active {
  transition: opacity var(--motion-duration-fast) var(--motion-ease-exit);
}
.novel-landscape.neutral.novel-scene-enter-from,
.novel-landscape.novel-scene-leave-to {
  opacity: 0;
}
:root[data-reduced-motion='true'] .novel-landscape,
:root[data-reduced-motion='true'] .novel-landscape img {
  transition: none;
}
@media (prefers-reduced-motion: reduce) {
  .novel-landscape,
  .novel-landscape img {
    transition: none;
  }
}
.novel-landscape::before {
  content: '';
  position: absolute;
  inset: 0;
  z-index: 1;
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
.novel-standee.inspectable {
  pointer-events: auto;
}
.novel-standee .standee-inspect {
  position: absolute;
  inset: 1% 15% 57%;
  pointer-events: none;
}
.novel-standee :deep(.asset-media) {
  pointer-events: none;
  object-fit: contain;
  object-position: center top;
  filter: drop-shadow(0 7px 19px color-mix(in srgb, var(--theme-overlay-bg) 48%, transparent));
}
:root[data-fx='on'] .novel-standee:is(.hovered, :focus-within) :deep(.asset-media) {
  filter: drop-shadow(
      0 0 2px color-mix(in srgb, var(--standee-tier), var(--theme-text-primary) 40%)
    )
    drop-shadow(0 0 14px color-mix(in srgb, var(--standee-tier) 53%, transparent));
}
@media (max-width: 880px), (orientation: portrait) {
  .novel-landscape img {
    object-position: var(--portrait-x) center;
  }
}
@media (max-width: 880px) {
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
}
@media (max-height: 535px) and (orientation: landscape) {
  .novel-standee {
    left: 41%;
    top: 5%;
    height: 112%;
  }
}
</style>
