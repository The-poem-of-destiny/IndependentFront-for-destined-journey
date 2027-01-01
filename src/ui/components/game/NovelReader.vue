<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { effectiveMaxRating } from '@engine/image/image-prompt';
import { splitLocationSegments } from '@engine/map/map-index';
import { floorBattle } from '@engine/turn/combat/checkpoint';
import { floorTime } from '@engine/turn/floor-context';
import type { NovelReading } from '../../composables/useNovelReading';
import { useNsfwText } from '../../composables/useNsfwText';
import { useFloorRecord, useFloorUI } from '../../lib/floor-ui';
import { hasOpenDialog } from '../../lib/modal-focus';
import { inheritedLocation, readingAnchor } from '../../lib/novel-route';
import { turnHero, turnSetting } from '../../lib/turn-overview';
import { turnNarrativeText } from '../../lib/turn-narrative';
import { floorWeather } from '../../lib/wanxiang';
import { floorProse, type TurnChatBinding, type turnChatMessages } from '../../lib/turn-chat';
import { useSettingsStore } from '../../stores/settings-store';
import { useSceneImageStore } from '../../stores/scene-image-store';
import NovelBackdrop from './NovelBackdrop.vue';
import BeautifiedNarrative from './BeautifiedNarrative.vue';

const props = defineProps<{
  book: NovelReading;
  turn: TurnChatBinding;
  message?: ReturnType<typeof turnChatMessages>[number];
  firstUnread?: number;
  writing: boolean;
  busy: boolean;
  status: string;
  choices: boolean;
  fast: boolean;
  forwardContextMenu: boolean;
}>();
const emit = defineEmits<{
  pause: [];
  'fast-forward': [];
  menu: [];
  compose: [];
  stop: [];
  options: [];
}>();
const floor = useFloorUI();
const filter = useNsfwText();
const settings = useSettingsStore().settings;
const images = useSceneImageStore();
const data = computed(() => floor?.active?.data);
const inBattle = computed(() => {
  const battle = floorBattle(data.value);
  return !!battle && battle.phase !== 'pending';
});
const page = computed(() => props.book.page);
const source = computed(() => props.book.source);
const messageId = computed(() => (source.value?.draft ? undefined : props.message?.id));
const tail = computed(
  () =>
    !!messageId.value && props.book.atEdge && (!source.value?.view || source.value.view.finished),
);
const hero = computed(
  () =>
    data.value?.stat &&
    turnHero(
      data.value,
      filter,
      props.turn.history[0]?.data.creation?.name ?? floor?.rules?.prompt?.user,
    ),
);
// 正在读的故事和活动头可以不同。只取当前分支中允许揭晓的那一楼，不从未来的报告借用地点。
const measured = ref(false);
const anchor = computed(() => {
  const input = source.value;
  if (!measured.value || !input) return;
  const id = input.draft ? (props.turn.draftParentId ?? props.message?.id) : input.id;
  if (!id) return;
  const row = readingAnchor(
    props.turn.history,
    id,
    input.draft || (tail.value && !!page.value),
    props.firstUnread,
  );
  return row?.saveId === input.saveId ? row : undefined;
});
const { record } = useFloorRecord(floor, () => anchor.value?.id ?? '');
const scene = computed(() => {
  const entry = anchor.value;
  if (!entry) return;
  const snapshot = record.value;
  const data =
    snapshot?.id === entry.id && snapshot.saveId === entry.saveId ? snapshot.data : undefined;
  const world = data?.stat ? turnSetting(data, filter) : undefined;
  const report = turnNarrativeText(filter(entry.presentation?.location ?? ''));
  const [before, path] = report.split(/[@＠]/, 2);
  const [reportedPlace] = (path ?? before).split(/[|｜]/, 1);
  const clock =
    world?.clock ||
    turnNarrativeText(filter(entry.presentation?.clock ?? '')) ||
    (path ? before.trim() : '');
  const time = world?.time ?? floorTime(clock);
  const short = /^([01]?\d|2[0-3]):[0-5]\d$/.exec(clock);
  const weather =
    world?.weather.trim() ||
    filter(
      floorWeather(
        entry.kind === 'local' && data
          ? props.turn.history.slice(0, props.turn.history.indexOf(entry) + 1)
          : [entry],
        data?.runtime ?? {},
      ),
    );
  return {
    location: world?.location.trim() || reportedPlace.trim(),
    clock,
    time,
    hour: time?.hour ?? (short ? Number(short[1]) : undefined),
    weather,
    keepArrival: entry.kind === 'story' && inheritedLocation(data),
  };
});
const heroName = computed(
  () => hero.value?.name ?? props.turn.history[0]?.data.creation?.name ?? '',
);
const background = computed(() =>
  props.book.background(scene.value?.location ?? '', heroName.value),
);
const location = computed(() => {
  if (background.value) return background.value.location;
  const start = scene.value?.location ?? '';
  if (tail.value && start && anchor.value?.id === messageId.value && !scene.value?.keepArrival)
    return start;
  return props.book.arrival(heroName.value, start) ?? start;
});
const place = computed(() => {
  const parts = splitLocationSegments(location.value).reverse();
  const clock = scene.value?.time;
  const time = clock ? pad(clock.hour) + ':' + pad(clock.minute) : scene.value?.clock;
  return {
    title: parts.pop() || '冒险之途',
    detail: [...parts.slice(-2), time].filter(Boolean).join(' · '),
  };
});
const resources = computed(() =>
  [
    {
      label: '生命值',
      type: 'hp',
      icon: 'fa-heart',
      value: hero.value?.hp,
      max: hero.value?.maxHp,
    },
    {
      label: '法力值',
      type: 'mp',
      icon: 'fa-droplet',
      value: hero.value?.mp,
      max: hero.value?.maxMp,
    },
  ].filter((r) => r.value !== undefined),
);
function pad(n: number) {
  return String(n).padStart(2, '0');
}

const hidden = ref(false);
const automatic = ref(false);
const tailImage = computed(
  () =>
    tail.value &&
    images.byMessage(messageId.value!).some((item) => item.anchorKind === 'message-end'),
);
const rich = computed(() => (page.value?.rich ? [page.value.rich] : []));
const imageSlice = computed(() => ({
  base: 0,
  narrative: floorProse(source.value?.content ?? ''),
  tail: tail.value,
}));
const label = computed(() => {
  if (page.value?.speaker) return page.value.speaker;
  switch (page.value?.rich?.kind) {
    case 'image':
      return '插画';
    case 'character':
      return '角色';
    case 'panel':
      return '行动';
    case 'card':
    case 'prose':
      return '正文';
    default:
      return '旁白';
  }
});
const canRespond = computed(() => !props.book.canAdvance && !props.busy && !props.book.waiting);
const body = ref<HTMLElement>();
const reader = ref<HTMLElement>();
const pageKey = computed(() => [source.value?.id, page.value?.line, page.value?.offset].join(':'));
watch(
  pageKey,
  () => {
    if (body.value) body.value.scrollTop = 0;
  },
  { flush: 'post' },
);

function pause() {
  automatic.value = false;
}
function interrupt() {
  pause();
  emit('pause');
}
function restore() {
  if (!hidden.value) return false;
  hidden.value = false;
  return true;
}
function next() {
  interrupt();
  if (props.book.next()) return;
  if (!canRespond.value) return;
  if (inBattle.value) open('combat');
  else if (props.choices) emit('options');
  else emit('compose');
}
function previous() {
  interrupt();
  props.book.previous();
}
function toggleHidden() {
  interrupt();
  hidden.value = !hidden.value;
}
function key(value: string) {
  if (!['h', 'H', 'ArrowLeft', 'ArrowRight', ' ', 'Enter', 'End'].includes(value)) return false;
  if (restore()) return true;
  if (value === 'h' || value === 'H') toggleHidden();
  else if (value === 'ArrowLeft') previous();
  else if (value === 'End') {
    interrupt();
    props.book.skip();
  } else next();
  return true;
}
function open(tool: string) {
  interrupt();
  floor?.open(tool);
}
function exit() {
  interrupt();
  settings.readingMode = 'scroll';
}

watch(
  [
    automatic,
    pageKey,
    () => props.book.canAdvance,
    () => props.book.waiting,
    () => !!page.value?.rich,
  ],
  ([enabled], _, onCleanup) => {
    if (!enabled) return;
    // 自动阅读不代替玩家做选择，也不自动越过需要滚动或交互的富内容。
    if (page.value?.rich || (!props.book.canAdvance && !props.book.waiting)) return pause();
    if (props.book.waiting) return;
    const timer = window.setTimeout(
      () => {
        const selection = window.getSelection();
        if (hasOpenDialog() || document.hidden || (selection && !selection.isCollapsed))
          return pause();
        if (!props.book.next()) pause();
      },
      Math.max(2600, (page.value?.text.length ?? 0) * 140),
    );
    onCleanup(() => window.clearTimeout(timer));
  },
);
function measure() {
  const el = body.value;
  if (!el?.clientWidth) return;
  const style = getComputedStyle(el);
  const width = parseFloat(style.fontSize) + (parseFloat(style.letterSpacing) || 0);
  const rows = parseInt(style.getPropertyValue('--rows'), 10) || 3;
  // 滚动条只影响美化卡片自身，不能让相邻的正文重新分页。
  props.book.resize(Math.max(8, Math.floor(el.offsetWidth / (width || 20)) - 1), rows);
}
let observer: ResizeObserver | undefined;
onMounted(() => {
  if (typeof ResizeObserver !== 'undefined') {
    observer = new ResizeObserver(measure);
    if (body.value) observer.observe(body.value);
    if (reader.value) observer.observe(reader.value);
  }
  measure();
  // 首次实测前的默认页宽可能把尚未读到的末段挤到第一页，不能让它成为退场动画的起点。
  measured.value = true;
});
onBeforeUnmount(() => observer?.disconnect());
defineExpose({ key, restore, hidden, pause });
</script>

<template>
  <section
    ref="reader"
    class="novel-reader"
    aria-label="视觉小说"
    :class="{ 'is-clear': hidden, 'is-writing': writing }"
  >
    <NovelBackdrop
      v-if="measured"
      :speaker="page?.portrait ?? ''"
      :location="location"
      :background="background?.scenery"
      :show-portrait="true"
      :hour="scene?.hour"
      :weather="scene?.weather"
    />
    <div v-show="!hidden" class="novel-shade" aria-hidden="true"></div>
    <header v-show="!hidden" class="novel-hud" @mousedown.prevent>
      <div class="novel-place">
        <button type="button" class="novel-map" title="打开地图" @click="open('map')">
          <svg
            class="novel-compass"
            aria-hidden="true"
            viewBox="-102 -102 204 204"
            fill="none"
            stroke="currentColor"
          >
            <circle v-for="r in [90, 74, 70, 44]" :key="r" :r="r" />
            <circle r="39" stroke-dasharray="3 4" />
            <path
              v-for="i in 80"
              :key="'ray' + i"
              :d="i % 5 ? 'M0 -86v3' : 'M0 -86v8'"
              :transform="'rotate(' + i * 4.5 + ')'"
            />
            <path opacity=".58" d="M-70 0L0 -70L70 0L0 70ZM-49 -49H49V49H-49Z" />
            <g
              v-for="i in 8"
              :key="'point' + i"
              :transform="'rotate(' + i * 45 + ') scale(' + (i % 2 ? 0.63 : 1) + ')'"
            >
              <path d="M0 -94L-12 -12L0 0L12 -12Z" stroke-width="1.5" />
              <path fill="currentColor" d="M0 -94L-12 -12L0 0Z" />
            </g>
            <circle r="14" fill="var(--theme-window-bg)" stroke-width="2" />
            <circle r="6" fill="currentColor" />
          </svg>
          <span
            ><strong>{{ place.title }}</strong
            ><small v-if="place.detail">{{ place.detail }}</small></span
          >
        </button>
        <button
          v-if="hero?.name || resources.length"
          type="button"
          class="novel-stats"
          title="人物"
          @click="open('characters')"
        >
          <span v-if="hero?.name" class="novel-hero">{{ hero.name }}</span>
          <span
            v-for="r in resources"
            :key="r.type"
            class="novel-meter"
            :class="r.type"
            :title="r.label + ' ' + r.value + (r.max ? ' / ' + r.max : '')"
          >
            <i class="fa-solid" :class="r.icon" aria-hidden="true"></i>
            <span v-if="r.max && r.max > 0" class="novel-gauge">
              <span
                :style="{ width: Math.min(100, Math.max(0, ((r.value ?? 0) / r.max) * 100)) + '%' }"
              ></span>
            </span>
            {{ r.value }}
          </span>
        </button>
      </div>
      <nav class="novel-tools" aria-label="游玩工具">
        <button type="button" title="背包" aria-label="背包" @click="open('items')">
          <i class="fa-solid fa-suitcase" aria-hidden="true"></i><span>背包</span>
        </button>
        <button type="button" title="任务" aria-label="任务" @click="open('quests')">
          <i class="fa-solid fa-scroll" aria-hidden="true"></i><span>任务</span>
        </button>
        <button type="button" title="切回原版" aria-label="切回原版" @click="exit">
          <i class="fa-solid fa-book-open" aria-hidden="true"></i><span>原版</span>
        </button>
        <button
          type="button"
          title="游戏菜单（Esc）"
          aria-label="游戏菜单"
          @click="
            interrupt();
            emit('menu');
          "
        >
          <i class="fa-solid fa-bars" aria-hidden="true"></i>
        </button>
      </nav>
    </header>
    <div v-show="!hidden" class="novel-page" :inert="writing">
      <div class="novel-byline" @mousedown.prevent>
        <strong :class="{ narrator: !page?.speaker }">{{ label }}</strong>
        <svg class="novel-motif" aria-hidden="true" viewBox="0 0 78 18">
          <path d="M0 9L9 8.5V9.5Z M31 8.3L78 9L31 9.7Z" fill="currentColor" />
          <path
            stroke="currentColor"
            d="M0 -7V7M-7 0H7 M-5 0a5 5 0 1 0 10 0a5 5 0 1 0 -10 0 M-6 4Q-9 0 0 -2T6 -4Q9 0 0 2T-6 4"
            transform="translate(20 9)"
            fill="none"
            stroke-linejoin="round"
            stroke-linecap="round"
            stroke-width="1.05"
          />
        </svg>
        <span v-if="page?.mood" class="novel-mood">{{ page.mood }}</span>
        <div class="novel-counter">
          <span>{{ source?.draft ? '生成中' : message?.floor?.label }}</span>
          <template v-if="book.count">
            {{ pad(book.index + 1) }}<small>/</small
            >{{ source?.view && !source.view.finished ? '…' : pad(book.count) }}
          </template>
          <button
            v-if="book.canAdvance || book.waiting"
            type="button"
            title="跳至末段（End）"
            aria-label="跳至末段"
            @click="key('End')"
          >
            <i class="fa-solid fa-forward-step" aria-hidden="true"></i>
          </button>
          <button
            v-else-if="!busy"
            type="button"
            title="回合记录"
            aria-label="回合记录"
            @click="open('records')"
          >
            <i class="fa-solid fa-clock-rotate-left" aria-hidden="true"></i>
          </button>
        </div>
      </div>
      <div
        ref="body"
        class="novel-lines"
        :class="{ 'has-rich': !!page?.rich || tailImage }"
        aria-live="polite"
        aria-atomic="true"
      >
        <p v-if="page?.text" class="novel-text">{{ page.text }}</p>
        <BeautifiedNarrative
          v-if="page?.rich || tailImage"
          :key="pageKey"
          class="novel-rich"
          floor
          :text="source?.content ?? ''"
          :prepared-parts="rich"
          :depth="source?.depth"
          :message-id="messageId"
          :turn="message?.turn ?? 0"
          :forward-context-menu="forwardContextMenu"
          :image-mode="settings.imageGenMode"
          :image-max-rating="effectiveMaxRating(settings.imageMaxRating, settings.nsfwContent)"
          :image-blur-by-default="settings.imageBlurByDefault"
          :image-dialect-id="settings.imageDialectId"
          :image-slice="imageSlice"
        />
        <p v-else-if="!page" role="status">{{ busy ? status : '本楼暂无正文' }}</p>
      </div>
      <nav class="novel-actions" aria-label="阅读操作" @mousedown.prevent>
        <button v-if="turn.canCancel" class="novel-write" type="button" @click="emit('stop')">
          <i class="fa-solid fa-stop" aria-hidden="true"></i>取消生成
        </button>
        <button v-else-if="inBattle" class="novel-write" type="button" @click="open('combat')">
          <i class="fa-solid fa-shield-halved" aria-hidden="true"></i>继续战斗
        </button>
        <button v-else class="novel-write" type="button" @click="emit('compose')">
          <i class="fa-solid fa-feather-pointed" aria-hidden="true"></i
          >{{ turn.input.trim() ? '继续写' : '自由行动' }}
        </button>
        <span class="novel-rule" aria-hidden="true"></span>
        <button
          type="button"
          aria-label="上一段"
          title="上一段（←）"
          :disabled="!book.index"
          @click="previous"
        >
          <i class="fa-solid fa-chevron-left" aria-hidden="true"></i><span>上一段</span>
        </button>
        <button
          type="button"
          :aria-label="automatic ? '暂停' : '自动'"
          :title="automatic ? '暂停' : '自动'"
          :aria-pressed="automatic"
          :disabled="!automatic && (!!page?.rich || !book.canAdvance)"
          @click="
            emit('pause');
            automatic = !automatic;
          "
        >
          <i class="fa-solid" :class="automatic ? 'fa-pause' : 'fa-play'" aria-hidden="true"></i
          ><span>{{ automatic ? '暂停' : '自动' }}</span>
        </button>
        <button
          v-if="source?.view && (!source.view.finished || fast)"
          type="button"
          :aria-label="fast ? '停止快进' : '快进'"
          title="快进（按住 Ctrl）"
          :aria-pressed="fast"
          @click="emit('fast-forward')"
        >
          <i class="fa-solid" :class="fast ? 'fa-pause' : 'fa-forward'" aria-hidden="true"></i
          ><span>快进</span>
        </button>
        <button type="button" title="隐藏界面（H）" aria-label="隐藏界面" @click="toggleHidden">
          <i class="fa-regular fa-eye" aria-hidden="true"></i><span>隐藏</span>
        </button>
        <button
          type="button"
          class="novel-next"
          :disabled="!canRespond && !book.canAdvance"
          title="点击画面或按空格"
          @click="next"
        >
          {{
            canRespond
              ? inBattle
                ? '战斗'
                : choices
                  ? '可选行动'
                  : '回复'
              : book.canAdvance
                ? '继续'
                : '等待中'
          }}
          <i class="fa-solid fa-angles-right" aria-hidden="true"></i>
        </button>
      </nav>
      <span v-if="busy && page" class="novel-status" role="status">{{ status }}</span>
    </div>
    <button
      v-if="hidden"
      class="novel-restore"
      type="button"
      title="显示界面"
      aria-label="显示界面"
      @click="restore"
    >
      <i class="fa-regular fa-eye" aria-hidden="true"></i>
    </button>
  </section>
</template>

<style scoped src="./novel-reader.css"></style>
