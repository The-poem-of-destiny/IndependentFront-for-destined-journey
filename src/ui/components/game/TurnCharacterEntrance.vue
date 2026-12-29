<script setup lang="ts">
/** 原卡 char_info 的登场快照。查看详情只发事件，不改变阅读进度或存档。 */
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import type { AssetFraming } from '@engine/types/types';
import type { TurnCharacterCard } from '../../lib/turn-character-card';
import { tierVar } from '../../lib/quality-colors';
import { useFxEnabled } from '../../lib/fx-gate';
import { ownModalFocus } from '../../lib/modal-focus';
import { useNsfwText } from '../../composables/useNsfwText';
import CharacterPortrait from '../shared/CharacterPortrait.vue';

const props = defineProps<{
  card: TurnCharacterCard;
  portraitUrl?: string | null;
  portraitIsVideo?: boolean;
  framing?: AssetFraming | null;
  raceColor?: string;
  tierColor?: string;
  entranceQuote?: string;
  animate?: boolean;
}>();

const tabs = [
  ['profile', '档案'],
  ['status', '状态'],
  ['equipment', '装备'],
  ['skills', '技能'],
  ['bag', '背包'],
] as const;
const emit = defineEmits<{
  view: [tab: (typeof tabs)[number][0]];
  'portrait-error': [];
}>();
const stats = [
  ['str', '力'],
  ['dex', '敏'],
  ['con', '体'],
  ['int', '智'],
  ['spi', '精'],
] as const;
const resources = ['hp', 'mp', 'sp'] as const;
const nsfw = useNsfwText();
const subtitle = computed(() =>
  [props.card.race, props.card.identity.join(' / '), props.card.occupation.join(' / ')]
    .map((text) => nsfw(text))
    .filter(Boolean),
);
const tierText = computed(() => {
  const n = props.card.tier;
  return n && n >= 1 && n <= 7 ? '第' + '一二三四五六七'[n - 1] + '层级' : props.card.tierName;
});
const quote = computed(() => nsfw(props.entranceQuote?.trim() || props.card.entranceQuote).trim());
const hasStats = computed(() => stats.some(([key]) => props.card.attributes[key] != null));
const hasResources = computed(() => resources.some((key) => props.card[key] != null));

// 自定义色来自世界书，仅接受纯色，不能透传任意 CSS 表达式。
function color(value: string | undefined, fallback: string) {
  return value && /^#(?:[a-f\d]{3}|[a-f\d]{6})$/i.test(value) ? value : fallback;
}
const palette = computed(() => ({
  '--race': color(props.raceColor, 'var(--theme-primary)'),
  '--tier': color(
    props.tierColor,
    props.card.tier ? tierVar(props.card.tier) : 'var(--theme-primary)',
  ),
}));
const failed = ref(false);
const hasPortrait = computed(() => !!props.portraitUrl && !failed.value);
watch(
  () => props.portraitUrl,
  () => {
    failed.value = false;
  },
);
function mediaError() {
  failed.value = true;
  emit('portrait-error');
}

const expanded = ref(false);
const popup = ref<HTMLElement | null>(null);
watch(
  popup,
  (el, _, cleanup) => {
    if (el)
      cleanup(
        ownModalFocus(el, () => {
          expanded.value = false;
        }),
      );
  },
  { flush: 'post' },
);

const fx = useFxEnabled();
const drawing = ref(!!props.animate && fx.value);
// 已经看到的卡片不会因快进结束、素材到达或重新打开特效而重播。
let timer: ReturnType<typeof setTimeout> | undefined;
function settle() {
  drawing.value = false;
  clearTimeout(timer);
}
if (drawing.value) timer = setTimeout(settle, 1850);
watch([fx, () => props.animate], ([on, animate]) => {
  if (!on || !animate) settle();
});
onBeforeUnmount(settle);
function view(tab: (typeof tabs)[number][0]) {
  settle();
  emit('view', tab);
}
function showQuote() {
  settle();
  expanded.value = true;
}
// 不随渲染产生新的随机轨迹；最后一颗在撤动画类之前熄灭。
const flecks = Array.from({ length: 31 }, (_, j) => {
  const i = j + 1;
  return {
    left: ((i * 57.3) % 100) + '%',
    top: 9 + ((i * 19.7) % 81) + '%',
    '--size': 1 + (i % 3) + 'px',
    '--dx': (i % 2 ? 12 : -11) + 'px',
    '--dy': -(30 + (i % 6) * 8) + 'px',
    '--delay': (5 + (i % 7) * 1.7).toFixed(1),
    '--life': (23 + (i % 6) * 3.1).toFixed(1),
  };
});
</script>

<template>
  <div
    class="stage-entrance turn-character-entrance"
    :class="{ 'is-drawing': drawing }"
    :style="palette"
    @contextmenu.stop
  >
    <figure
      class="ill-shell"
      :class="{ 'text-only': !hasPortrait }"
      :aria-label="card.name + '登场'"
    >
      <div class="entrance-portrait" @error.capture="mediaError">
        <CharacterPortrait
          v-if="hasPortrait"
          :name="card.name"
          :src="portraitUrl"
          :video="portraitIsVideo"
          :framing="framing"
          fill
        />
        <span v-else-if="card.level != null" class="level-badge">
          <small>LV.</small>{{ card.level }}
        </span>
        <span v-else class="portrait-initials" aria-hidden="true">{{
          Array.from(card.name)[0]
        }}</span>
        <template v-if="drawing">
          <i class="glint" aria-hidden="true"></i>
          <i
            v-for="(style, i) in flecks"
            :key="i"
            class="fleck"
            aria-hidden="true"
            :style="style"
          ></i>
        </template>
        <button
          type="button"
          class="open-profile"
          aria-haspopup="dialog"
          :aria-label="'查看' + card.name + '的角色档案'"
          @click.stop="view('profile')"
        ></button>
      </div>
      <figcaption class="ill-right">
        <div class="entrance-name">
          <strong class="ill-name">{{ card.name }}</strong>
          <div v-if="subtitle.length" class="ill-sub">
            <template v-for="(label, i) in subtitle" :key="i"
              ><i v-if="i" aria-hidden="true">◆</i>{{ label }}</template
            >
          </div>
          <div v-if="(hasPortrait && card.level != null) || tierText" class="ill-level">
            <span v-if="hasPortrait && card.level != null">LV. {{ card.level }}</span>
            <i v-if="hasPortrait && card.level != null && tierText" aria-hidden="true">✦</i>
            <span v-if="tierText">{{ tierText }}</span>
          </div>
        </div>
        <div v-if="hasStats || hasResources" class="ill-stat">
          <div v-if="hasStats" class="ill-flags">
            <span v-for="([key, label], i) in stats" :key="key" :style="{ '--i': i }"
              >{{ label }}<b>{{ card.attributes[key] ?? '—' }}</b></span
            >
          </div>
          <div v-if="hasResources" class="ill-pools">
            <span v-for="key in resources" :key="key"
              >{{ key.toUpperCase() }}<b>{{ card[key] ?? '—' }}</b></span
            >
          </div>
        </div>
        <button
          v-if="quote"
          type="button"
          class="ill-line"
          aria-label="查看完整台词"
          aria-haspopup="dialog"
          @click.stop="showQuote"
        >
          <span class="ill-diamond" aria-hidden="true"><i></i></span>
          <span class="quote">{{ quote }}</span>
          <span class="ill-tail" aria-hidden="true"></span>
        </button>
        <nav class="ill-nav" :aria-label="card.name + '的资料'">
          <button
            v-for="[key, label] in tabs"
            :key="key"
            type="button"
            :data-show="key"
            aria-haspopup="dialog"
            @click.stop="view(key)"
          >
            {{ label }}
          </button>
        </nav>
      </figcaption>
      <div
        v-if="expanded"
        ref="popup"
        class="ill-full"
        role="dialog"
        :aria-label="card.name + '的登场台词'"
        aria-modal="true"
        tabindex="-1"
        @click.stop.self="expanded = false"
      >
        <div class="ill-dialog">
          <button type="button" aria-label="关闭台词" @click.stop="expanded = false">×</button>
          <span class="ill-diamond" aria-hidden="true"><i></i></span>
          <span class="full-quote">{{ quote }}</span>
          <span class="ill-tail" aria-hidden="true"></span>
        </div>
      </div>
    </figure>
  </div>
</template>

<style scoped>
.stage-entrance {
  container-type: inline-size;
  --muted: color-mix(in srgb, var(--race) 30%, transparent);
  --lite: color-mix(in srgb, var(--tier) 20%, transparent);
  --paper: var(--theme-card-bg);
  /* 原卡允许纯黑等自定义色。装饰保留原色，读数混入主题前景，避免在同色底上消失。 */
  --race-ink: color-mix(in srgb, var(--theme-text-primary) 60%, var(--race));
  --tier-ink: color-mix(in srgb, var(--theme-text-primary) 60%, var(--tier));
  --beat: var(--motion-stagger-step);
  margin: 1.65em 0 1.5em;
  text-indent: 0;
  font-family: var(--theme-font-body);
  color: var(--theme-text-primary);
  line-height: 1.3;
  letter-spacing: normal;
  text-align: center;
}
.ill-shell {
  display: flex;
  isolation: isolate;
  position: relative;
  overflow: hidden;
  width: min(94%, 45rem);
  margin: 0 auto;
  min-height: clamp(21.875rem, 64cqw, 32.5rem);
  border-radius: var(--theme-radius-xl);
  border: 1px solid color-mix(in srgb, var(--tier) 32%, var(--theme-card-border));
  background: var(--paper);
  box-shadow:
    0 0 20px var(--lite),
    0 0 42px color-mix(in srgb, var(--tier) 11%, transparent),
    var(--theme-shadow-lg);
}
button {
  appearance: none;
  cursor: pointer;
  background: none;
  color: inherit;
  padding: 0;
  border: 0;
  font: inherit;
  letter-spacing: inherit;
}
button:focus-visible {
  outline: 1px solid var(--theme-primary);
  outline-offset: -3px;
}
.entrance-portrait {
  flex: 0 0 45%;
  position: relative;
  overflow: hidden;
  background: radial-gradient(
    ellipse at 46% 34%,
    color-mix(in srgb, var(--tier) 22%, var(--paper)),
    var(--paper) 75%
  );
}
.entrance-portrait :deep(.character-portrait),
.open-profile,
.glint,
.entrance-portrait::after {
  position: absolute;
  inset: 0;
}
.entrance-portrait :deep(.portrait-frame) {
  background: transparent;
}
.entrance-portrait::after {
  content: '';
  background:
    linear-gradient(90deg, transparent 60%, var(--paper)),
    linear-gradient(0deg, color-mix(in srgb, var(--paper) 56%, transparent), transparent 10%);
  pointer-events: none;
}
.open-profile {
  width: 100%;
  z-index: 1;
}
.ill-right {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: space-evenly;
  padding: 2cqw 3.4cqw 1.65cqw 1.2cqw;
  gap: var(--theme-spacing-sm);
  z-index: 2;
}
.entrance-name {
  display: flex;
  align-items: center;
  justify-content: center;
  flex-direction: column;
  gap: clamp(var(--theme-spacing-xs), 1cqw, var(--theme-spacing-sm));
  width: 100%;
  font-family: var(--theme-font-title);
}
.ill-name,
.ill-sub,
.quote {
  display: -webkit-box;
  overflow: hidden;
  overflow-wrap: anywhere;
  max-width: 100%;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
}
.ill-name {
  font-size: clamp(1.625rem, 4.9cqw, 2.375rem);
  line-height: 1.2;
  letter-spacing: 0.035em;
}
.ill-sub {
  font: 400 clamp(0.75rem, 2cqw, 0.9375rem)/1.5 var(--theme-font-body);
  color: var(--theme-text-secondary);
}
.ill-sub i {
  font-size: 0.6em;
  color: var(--race);
  font-style: normal;
  vertical-align: middle;
  opacity: 0.72;
  margin-inline: var(--theme-spacing-sm);
}
.ill-level {
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--tier-ink);
  font-weight: 700;
  font-size: clamp(0.6875rem, 1.9cqw, 0.875rem);
  letter-spacing: 0.09em;
  text-shadow: 0 0 8px var(--lite);
  gap: 1em;
}
.ill-level i {
  opacity: 0.65;
  font-size: 0.88em;
  font-style: normal;
}
.ill-level::before,
.ill-level::after {
  content: '';
  width: 5cqw;
  height: 1px;
  background: linear-gradient(90deg, transparent, var(--tier), transparent);
}
.ill-stat {
  width: 100%;
  max-width: 22rem;
}
.ill-flags,
.ill-pools {
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  gap: 1.05cqw;
  justify-content: center;
}
.ill-flags span {
  display: flex;
  flex-direction: column;
  gap: 0.65cqw;
  align-items: center;
  padding-top: 1.1cqw;
  background: color-mix(in srgb, var(--theme-content-bg) 72%, transparent);
  border-top: 2px solid var(--race);
  min-height: clamp(3.75rem, 10.35cqw, 5.1875rem);
  clip-path: polygon(0 0, 100% 0, 100% 85%, 50% 100%, 0 85%);
  font-size: clamp(0.75rem, 2cqw, 0.9375rem);
  font-weight: 600;
}
.ill-flags b {
  color: var(--race-ink);
  font: 700 clamp(1.125rem, 3.3cqw, 1.6875rem)/1.05 var(--theme-font-title);
  text-shadow: 0 2px 15px var(--muted);
}
.ill-pools {
  position: relative;
  margin-top: 2.15cqw;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 0;
  padding: 1.15cqw 0;
}
.ill-pools::before,
.ill-pools::after,
.ill-tail {
  content: '';
  width: 76%;
  height: 1px;
  background: linear-gradient(90deg, transparent, var(--muted), transparent);
}
.ill-pools::before,
.ill-pools::after {
  position: absolute;
  top: 0;
  left: 12%;
}
.ill-pools::after {
  top: auto;
  bottom: 0;
}
.ill-pools span {
  position: relative;
  display: grid;
  gap: 0.5cqw;
  color: var(--race-ink);
  font: 700 clamp(0.625rem, 1.6cqw, 0.8125rem)/1.3 var(--theme-font-title);
  letter-spacing: 0.15em;
  text-shadow: 0 0 10px var(--muted);
}
.ill-pools b {
  font-size: clamp(0.8125rem, 2.5cqw, 1.25rem);
  letter-spacing: 0.025em;
  color: var(--theme-text-primary);
  overflow-wrap: anywhere;
}
.ill-pools span + span::before {
  content: '';
  position: absolute;
  top: 4%;
  left: 0;
  height: 92%;
  width: 1px;
  background: linear-gradient(transparent, var(--muted), transparent);
}
.ill-line,
.ill-dialog {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 1.1cqw;
  letter-spacing: 0.055em;
  font:
    400 clamp(0.9375rem, 2.55cqw, 1.25rem)/1.6 KaiTi,
    var(--theme-font-title);
  padding: 1cqw 0;
  width: 100%;
}
.ill-diamond {
  width: 48%;
  display: flex;
  align-items: center;
  gap: var(--theme-spacing-sm);
  justify-content: center;
}
.ill-diamond::before,
.ill-diamond::after {
  content: '';
  flex: 1;
  height: 1px;
  background: linear-gradient(90deg, transparent, var(--race));
  opacity: 0.65;
}
.ill-diamond::after {
  transform: scaleX(-1);
}
.ill-diamond i {
  width: 0.375rem;
  height: 0.375rem;
  border: 1px solid var(--race);
  background: var(--muted);
  box-shadow: 0 0 8px var(--muted);
  transform: rotate(45deg);
}
.ill-tail {
  width: 38%;
}
.quote::before,
.full-quote::before {
  content: '“';
  opacity: 0.65;
  margin-right: 0.25em;
}
.quote::after,
.full-quote::after {
  content: '”';
  opacity: 0.65;
  margin-left: 0.25em;
}
.ill-full {
  position: absolute;
  inset: 0;
  z-index: 4;
  background: var(--theme-overlay-bg);
  backdrop-filter: blur(9px);
  display: grid;
  place-items: center;
  grid-template-rows: minmax(0, 1fr);
}
.ill-dialog {
  position: relative;
  border-radius: var(--theme-radius-lg);
  width: min(88%, 24rem);
  max-height: 90%;
  gap: var(--theme-spacing-lg);
  padding: var(--theme-spacing-2xl) var(--theme-spacing-md);
  background: var(--paper);
  border: 1px solid var(--muted);
  box-shadow: 0 0 30px var(--lite);
  font-size: clamp(1rem, 3.4cqw, 1.4375rem);
}
.full-quote {
  white-space: pre-line;
  overflow-wrap: anywhere;
  overflow: auto;
  overscroll-behavior: contain;
  max-width: 100%;
}
.ill-dialog button {
  position: absolute;
  right: 0;
  top: 0;
  font: 400 1.35rem/2.25rem var(--theme-font-body);
  width: 2.25rem;
  color: var(--race-ink);
}
.ill-nav {
  display: flex;
  flex: none;
  width: 100%;
  border-block: 1px solid color-mix(in srgb, var(--theme-primary) 27%, transparent);
  background: linear-gradient(
    90deg,
    transparent,
    color-mix(in srgb, var(--theme-tab-bar-bg) 55%, transparent),
    transparent
  );
}
.ill-nav button {
  position: relative;
  flex: 1;
  min-height: clamp(2.1875rem, 5.6cqw, 2.625rem);
  color: var(--theme-tab-active-text);
  font: 500 clamp(0.75rem, 2.1cqw, 0.9375rem)/1.1 var(--theme-font-body);
  letter-spacing: 0.04em;
  white-space: nowrap;
  transition:
    background var(--theme-transition-fast),
    color var(--theme-transition-fast);
}
.ill-nav button + button::before {
  content: '';
  position: absolute;
  left: 0;
  top: 31%;
  height: 38%;
  width: 1px;
  background: linear-gradient(transparent, var(--theme-card-border), transparent);
}
.ill-nav button:hover,
.ill-nav button:focus-visible,
.ill-line:hover {
  background: var(--theme-tab-hover-bg);
  color: var(--theme-primary);
}
.ill-nav button::after {
  content: '';
  position: absolute;
  bottom: -1px;
  inset-inline: 14%;
  height: 2px;
  background: var(--theme-tab-indicator);
  transform: scaleX(0);
  transition: transform var(--theme-transition-fast);
}
.ill-nav button:hover::after,
.ill-nav button:focus-visible::after {
  transform: scaleX(1);
}
@container (max-width:426px) {
  .ill-shell {
    width: min(88%, 21.375rem, 56dvh);
    aspect-ratio: 2/3;
    min-height: 0;
    max-height: min(31.875rem, 57dvh, max(12rem, calc(100dvh - 23.25rem)));
  }
  .entrance-portrait {
    flex: 1;
  }
  .entrance-portrait::after {
    background: linear-gradient(
      180deg,
      transparent 38%,
      color-mix(in srgb, var(--paper) 12%, transparent) 45%,
      var(--paper) 94%
    );
  }
  .ill-right {
    position: absolute;
    inset: auto 0 0;
    padding: var(--theme-spacing-sm);
    gap: var(--theme-spacing-xs);
    background: linear-gradient(
      transparent,
      color-mix(in srgb, var(--paper) 76%, transparent) 48%,
      var(--paper)
    );
  }
  .ill-stat,
  .ill-line .ill-diamond,
  .ill-line .ill-tail {
    display: none;
  }
  .ill-name {
    font-size: clamp(1.3125rem, 7cqw, 1.75rem);
    -webkit-line-clamp: 1;
  }
  .ill-sub,
  .ill-level {
    font-size: 0.6875rem;
    line-height: 1.3;
    -webkit-line-clamp: 1;
  }
  .ill-level {
    gap: var(--theme-spacing-sm);
  }
  .entrance-name {
    gap: var(--theme-spacing-xs);
  }
  .ill-line {
    font-size: clamp(0.8125rem, 4.15cqw, 1rem);
    padding: 0;
  }
  .ill-nav {
    border-bottom: 0;
  }
  .ill-nav button {
    font-size: 0.8125rem;
    min-height: 2.25rem;
  }
}
@container (max-width:325px) {
  .ill-sub {
    display: none;
  }
  .ill-right {
    padding-bottom: var(--theme-spacing-xs);
  }
  .ill-nav button {
    font-size: 0.75rem;
  }
}
/* 无立绘时沿用原卡的居中人物面板，窄屏也保留五维与资源。 */
.ill-shell.text-only {
  flex-direction: column;
  align-items: center;
  width: min(100%, 32rem);
  min-height: 0;
  max-height: none;
  aspect-ratio: auto;
  padding: var(--theme-spacing-lg) var(--theme-spacing-md) var(--theme-spacing-sm);
  gap: var(--theme-spacing-sm);
  background: radial-gradient(ellipse at 50% 0%, var(--lite), transparent 68%), var(--paper);
}
.text-only .entrance-portrait {
  flex: none;
  display: grid;
  place-items: center;
  color: var(--tier-ink);
  font: 700 1.375rem/1 var(--theme-font-title);
  width: 3rem;
  height: 3rem;
  border-radius: 50%;
  border: 1px solid var(--tier);
  box-shadow: 0 0 0 3px var(--lite);
}
.text-only .entrance-portrait::after {
  content: none;
}
.level-badge small {
  display: block;
  font-size: 0.625rem;
  letter-spacing: 0.1em;
}
.text-only .ill-right {
  position: static;
  background: none;
  padding: 0;
  width: 100%;
  gap: var(--theme-spacing-md);
}
.text-only .ill-stat {
  display: block;
}
.text-only .ill-name,
.text-only .ill-sub {
  display: -webkit-box;
  -webkit-line-clamp: 2;
}
/* C 版登场。遮片、立绘和高光各自动，避免覆盖素材本身的取景变换。 */
.is-drawing .ill-shell {
  animation: arrive var(--motion-duration-base) var(--motion-ease-enter) backwards;
}
.is-drawing .entrance-portrait::before {
  content: '';
  position: absolute;
  inset: 0;
  z-index: 1;
  pointer-events: none;
  background: var(--paper);
  animation: unveil calc(17 * var(--beat)) var(--motion-ease-enter) forwards;
}
.is-drawing .entrance-portrait :deep(.character-portrait) {
  animation: focus-portrait calc(23 * var(--beat)) var(--motion-ease-enter) backwards;
}
.glint {
  pointer-events: none;
  background: linear-gradient(
    119deg,
    transparent 33%,
    var(--lite) 46%,
    var(--tier) 50%,
    var(--lite) 51%,
    transparent 59%
  );
  mix-blend-mode: screen;
  opacity: 0;
  animation: shine calc(21 * var(--beat)) calc(2 * var(--beat)) var(--motion-ease-enter) backwards;
}
.fleck {
  position: absolute;
  pointer-events: none;
  opacity: 0;
  display: block;
  transform: rotate(45deg);
  width: var(--size);
  height: var(--size);
  background: var(--tier);
  box-shadow: 0 0 5px var(--tier);
  animation: drift calc(var(--life) * var(--beat)) calc(var(--delay) * var(--beat)) ease-out
    backwards;
}
.is-drawing .entrance-name {
  animation: rise var(--motion-duration-page) calc(5 * var(--beat)) var(--motion-ease-enter)
    backwards;
}
.is-drawing .ill-flags span {
  animation: drop var(--motion-duration-slow) calc((8 + var(--i)) * var(--beat))
    var(--motion-ease-enter) backwards;
}
.is-drawing .ill-pools,
.is-drawing .ill-line .ill-diamond {
  animation: stretch calc(13 * var(--beat)) calc(13 * var(--beat)) var(--motion-ease-enter)
    backwards;
}
.is-drawing .ill-line {
  animation: arrive calc(14 * var(--beat)) calc(16 * var(--beat)) var(--motion-ease-enter) backwards;
}
@keyframes arrive {
  from {
    opacity: 0;
  }
}
@keyframes rise {
  from {
    opacity: 0;
    transform: translateY(var(--theme-spacing-sm));
  }
}
@keyframes drop {
  from {
    opacity: 0;
    transform: translateY(calc(-1 * var(--theme-spacing-sm)));
  }
}
@keyframes stretch {
  from {
    opacity: 0;
    transform: scaleX(0.25);
  }
}
@keyframes unveil {
  from {
    transform: translate(-50%, -50%) scale(3) rotate(45deg);
  }
  to {
    transform: translate(128%, 128%) rotate(45deg);
  }
}
@keyframes focus-portrait {
  from {
    transform: scale(1.11);
    transform-origin: 50% 18%;
  }
  to {
    transform: scale(1);
    transform-origin: 50% 18%;
  }
}
@keyframes shine {
  from {
    opacity: 0.9;
    transform: translateX(-100%);
  }
  to {
    opacity: 0;
    transform: translateX(100%);
  }
}
@keyframes drift {
  from {
    opacity: 0;
    transform: translateY(12px) rotate(45deg);
  }
  22% {
    opacity: 0.95;
  }
  to {
    opacity: 0;
    transform: translate(var(--dx), var(--dy)) rotate(45deg);
  }
}
@media (prefers-reduced-motion: reduce) {
  .is-drawing :deep(*) {
    animation: none !important;
  }
  .is-drawing .entrance-portrait::before {
    display: none;
  }
}
</style>
