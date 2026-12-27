<script setup lang="ts">
/**
 * DialogueCard — 内置对话卡片规则（`builtin-dialogue-card`）的原生渲染
 *
 * 三个字段分别对应对话卡片 pattern 的捕获组：名字 / 情绪动作（可空）/ 台词。
 * 一律文本插值，不走 v-html —— 台词是模型原文，不许被当成标记解析。
 *
 * 🔴 类名 `.dialogue-card` / `.dialogue-name` / `.dialogue-mood` / `.dialogue-body` 是契约：
 *    `styles/integrated-game-surfaces.css` 与若干主题按全局类名覆盖底色与边框，别改名。
 */
import { computed } from 'vue';
import DialoguePortrait from './DialoguePortrait.vue';

const props = defineProps<{
  name: string;
  mood?: string;
  body: string;
}>();

/** 名字去掉两侧 Markdown 粗体残留的星号与空白 */
const displayName = computed(() => props.name.replace(/^[\s*]+|[\s*]+$/g, ''));

/** 情绪/动作：trim 后为空就不渲染 */
const displayMood = computed(() => props.mood?.trim() ?? '');
</script>

<template>
  <div class="dialogue-card">
    <div class="dialogue-frame" aria-hidden="true">
      <DialoguePortrait :name="displayName" />
    </div>
    <div class="dialogue-header">
      <span class="dialogue-name">{{ displayName }}</span>
      <svg class="dialogue-ornament" aria-hidden="true" viewBox="0 0 78 18">
        <path d="M0 9L9 8.5V9.5Z M31 8.3L78 9L31 9.7Z" fill="currentColor" />
        <path
          class="dialogue-motif"
          d="M0 -7V7M-7 0H7 M-5 0a5 5 0 1 0 10 0a5 5 0 1 0 -10 0 M-6 4Q-9 0 0 -2T6 -4Q9 0 0 2T-6 4"
          transform="translate(20 9)"
          fill="none"
          stroke-linejoin="round"
          stroke-linecap="round"
          stroke-width="1.05"
        />
      </svg>
      <span v-if="displayMood" class="dialogue-mood">{{ displayMood }}</span>
    </div>
    <div class="dialogue-body">{{ body }}</div>
  </div>
</template>

<style scoped>
/* 旧主题把卡底和边框画在整行。精制版只给台词上色，避免出现双层卡片。 */
:root[data-theme] body .game-page-layout .dialogue-card {
  background: transparent;
  border: 0;
  box-shadow: none;
  backdrop-filter: none;
}

.dialogue-card {
  --metal: color-mix(in srgb, var(--theme-primary) 58%, var(--theme-card-border));
  --strong: color-mix(in srgb, var(--theme-primary) 62%, var(--theme-text-primary));
  --fine: color-mix(in srgb, var(--metal) 70%, transparent);
  --lit: color-mix(in srgb, var(--theme-primary) 43%, #fff8df);
  --frame: color-mix(in srgb, var(--theme-primary) 63%, #f1d8a4);
  --surface: var(--theme-card-bg);
  --bubble: color-mix(in srgb, var(--surface) 96%, var(--theme-primary));
  --gloss: rgb(255 255 255 / 6%);
  --shadow: rgb(15 10 8 / 20%);
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  align-items: start;
  justify-items: start;
  gap: 7px 21px;
  margin: var(--theme-spacing-lg) 0;
  font-family: var(--theme-font-title);
  text-indent: 0;
  text-align: left;
  white-space: normal;
  overflow-wrap: anywhere;
}

/* 部分主题卡底半透明，气泡和尖角相交时不能叠色。 */
@supports (color: rgb(from white r g b)) {
  .dialogue-card {
    --surface: rgb(from var(--theme-card-bg) r g b / 1);
  }
}
:is(
    [data-theme='parchment'],
    [data-theme='indigo'],
    [data-theme='ivory'],
    [data-theme='misty-lilac'],
    [data-theme='forest']
  )
  .dialogue-card {
  --gloss: rgb(255 255 255 / 45%);
  --shadow: rgb(15 10 8 / 7%);
  --frame: color-mix(in srgb, var(--theme-primary) 82%, #f1d8a4);
  --bubble: color-mix(in srgb, var(--surface) 98%, white);
}
[data-theme='crimson'] .dialogue-card {
  --strong: color-mix(in srgb, var(--theme-primary) 42%, var(--theme-text-primary));
}
[data-theme='misty-lilac'] .dialogue-card {
  --strong: color-mix(in srgb, var(--theme-primary) 31%, var(--theme-text-primary));
}

.dialogue-frame {
  grid-area: 2 / 1;
  position: relative;
  width: 54px;
  aspect-ratio: 1;
  margin: -16px 3px 0 5px;
  border-radius: 50%;
  background: var(--surface);
  box-shadow:
    0 0 0 1px var(--metal),
    0 0 0 3px var(--surface),
    0 0 0 4px var(--fine),
    0 5px 13px var(--shadow);
}
.dialogue-frame::before {
  content: '';
  position: absolute;
  inset: -5px;
  border-radius: 50%;
  background: conic-gradient(
    from -50deg,
    var(--frame),
    var(--lit) 13%,
    var(--frame) 24%,
    transparent 25% 49%,
    var(--frame) 50%,
    var(--lit) 63%,
    var(--frame) 76%,
    transparent 77%
  );
  mask-image: radial-gradient(closest-side, transparent calc(100% - 1.7px), black calc(100% - 1px));
  pointer-events: none;
}
.dialogue-frame::after {
  content: '';
  position: absolute;
  left: 50%;
  bottom: -4px;
  width: 6px;
  height: 6px;
  background: linear-gradient(135deg, var(--lit), var(--frame) 52%, var(--metal) 54%);
  box-shadow:
    0 0 0 1px var(--surface),
    0 0 0 2px var(--metal);
  transform: translate(-50%, 50%) rotate(45deg);
}
.dialogue-header {
  grid-area: 1 / 2;
  max-width: 100%;
  padding-left: var(--theme-spacing-xs);
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--theme-spacing-xs) 11px;
  line-height: 1.5;
}
.dialogue-name {
  font-size: max(14px, 0.95rem);
  font-weight: 700;
  letter-spacing: 0.12em;
  color: var(--strong);
}
.dialogue-ornament {
  width: 78px;
  height: 18px;
  color: var(--frame);
}
.dialogue-motif {
  stroke: var(--strong);
}
.dialogue-mood {
  font: 0.75rem/1.5 var(--theme-font-body);
  color: var(--theme-text-secondary);
}
.dialogue-body {
  grid-area: 2 / 2;
  position: relative;
  min-width: 0;
  max-width: 100%;
  padding: 11px 21px 12px;
  color: var(--theme-text-primary);
  font: 480 1rem/1.8 var(--theme-font-title);
  letter-spacing: 0.045em;
  white-space: pre-line;
  border: 1px solid var(--fine);
  border-radius: 12px;
  background: linear-gradient(115deg, transparent 4%, var(--gloss) 42%, transparent) var(--bubble);
  box-shadow:
    inset 0 1px var(--gloss),
    inset 0 -2px 8px color-mix(in srgb, var(--metal) 4%, transparent),
    0 3px 9px -2px var(--shadow);
}
.dialogue-body::before {
  content: '';
  position: absolute;
  top: 18px;
  left: -7px;
  width: 12px;
  height: 12px;
  transform: rotate(45deg);
  background: var(--bubble);
  border: solid var(--fine);
  border-width: 0 0 1px 1px;
  border-radius: 0 0 0 2px;
}
.dialogue-body::after {
  content: '';
  position: absolute;
  top: -1px;
  left: 12px;
  right: 12px;
  height: 1px;
  background: linear-gradient(
    90deg,
    transparent,
    var(--frame) 18%,
    var(--metal) 37%,
    transparent 70%
  );
  opacity: 0.72;
}
@media (max-width: 850px) {
  .dialogue-card {
    gap: 6px var(--theme-spacing-lg);
  }
  .dialogue-frame {
    width: 46px;
    margin-top: -14px;
  }
  .dialogue-name {
    font-size: max(14px, 0.9rem);
  }
  .dialogue-ornament {
    width: 63px;
  }
  .dialogue-body {
    padding: 9px 14px 10px;
    line-height: 1.7;
    letter-spacing: 0.02em;
  }
  .dialogue-body::before {
    top: 15px;
  }
}
@media (max-width: 360px) {
  .dialogue-card {
    column-gap: 14px;
  }
  .dialogue-frame {
    width: 38px;
    margin-top: -9px;
  }
  .dialogue-ornament {
    width: 51px;
  }
  .dialogue-body {
    padding-inline: 10px;
  }
}

/* 跟随根节点切换纹章，正文里的每一句都无需订阅主题变化。 */
[data-theme='parchment'] .dialogue-motif {
  d: path('M0 -8L2 -2L7 0L2 2L0 8L-2 2L-7 0L-2 -2Z M-4 -4L4 4M-4 4L4 -4');
}
[data-theme='crimson'] .dialogue-motif {
  d: path(
    'M0 -7Q4 -7 4 -4Q9 -3 6 2Q5 6 0 7Q-5 6 -6 2Q-9 -3 -4 -4Q-4 -7 0 -7Z M-4 -4L0 3L4 -4L-4 0L0 -4L4 0L0 5'
  );
}
[data-theme='indigo'] .dialogue-motif {
  d: path('M-8 2H5Q9 2 7 -2Q5 -4 3 -2Q0 -9 -4 -3Q-7 -4 -7 -1Q-7 0 -5 0H0Q3 0 2 -2 M-4 5H3');
}
[data-theme='bronze'] .dialogue-motif {
  d: path(
    'M-5 -2L-3 -5L-1 -5L0 -7L2 -5L5 -4L5 -1L7 0L5 2L5 4L2 5L0 7L-2 5L-5 4L-5 1L-7 0Z M-3 0a3 3 0 1 0 6 0a3 3 0 1 0 -6 0'
  );
}
[data-theme='sakura'] .dialogue-motif {
  d: path(
    'M0 0Q-6 -7 0 -7Q6 -7 0 0Q6 -6 7 -2Q8 3 0 0Q8 2 4 6Q0 9 0 0Q0 9 -4 6Q-8 2 0 0Q-8 3 -7 -2Q-6 -6 0 0Z'
  );
}
[data-theme='ivory'] .dialogue-motif {
  d: path(
    'M-7 0Q-3 -7 0 0Q3 7 7 0Q3 -7 0 0Q-3 7 -7 0Z M0 -7Q-6 -3 0 0Q6 3 0 7Q-6 3 0 0Q6 -3 0 -7Z'
  );
}
[data-theme='misty-lilac'] .dialogue-motif {
  d: path('M0 -8L5 0L0 8L-5 0Z M-8 0H8M0 -6V6M-4 -4L4 4M-4 4L4 -4');
}
[data-theme='forest'] .dialogue-motif {
  d: path('M-6 6L5 -4M-4 4Q-7 -5 7 -6Q7 5 -4 4Z M-1 1L-1 -3 M1 0H4');
}
[data-theme='ocean'] .dialogue-motif {
  d: path('M-8 2Q-5 5 -1 1T7 0Q1 -9 -5 -2Q-7 2 -3 1Q-1 0 -2 -2 M-6 5Q-3 7 1 4T7 3');
}
[data-theme='wanxiang'] .dialogue-motif {
  d: path(
    'M-7 0a7 7 0 1 0 14 0a7 7 0 1 0 -14 0 M4 -4L1 1L-4 4L-1 -1Z M0 -8V-6M0 6V8M-8 0H-6M6 0H8'
  );
}
</style>
