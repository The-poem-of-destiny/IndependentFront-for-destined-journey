<script setup lang="ts">
import { ref, computed, watch, onMounted } from 'vue';
import { useGameStore } from '../../stores/game-store';

const emit = defineEmits<{
  'update:modelValue': [content: string];
  send: [content: string];
  stop: [];
}>();

const props = defineProps<{
  /** 传入时由外部会话管理输入与提交后的清理，不消费当前旧档的待填内容。 */
  modelValue?: string;
  hint?: string;
  locked?: boolean;
  sendDisabled?: boolean;
  sendLabel?: string;
  stopLabel?: string;
  disabled?: boolean;
  stopping?: boolean;
  /**
   * 非生成态下暂时不能发送的原因（如「正在润色正文…」，GAME-07）。
   * 有值时输入框与发送键锁住、占位文字换成这句；不显示停止键 —— 那颗只停回合。
   */
  lockedReason?: string;
  /**
   * 暂扣行动选项（交互式推进）：本楼正文还在逐节演出、或尚未被接纳时为真 ——
   * 选项要等末节放完且回合已接纳后才出现，免得玩家没读完就先看到下一步的选择。
   */
  holdOptions?: boolean;
}>();

const placeholder = computed(
  () => props.lockedReason || props.hint || '输入你的行动…（Enter 发送 · Shift+Enter 换行）',
);

const game = useGameStore();
const controlled = computed(() => props.modelValue !== undefined);
const locked = computed(() => props.disabled || props.locked || !!props.lockedReason);
const localInput = ref('');
const input = computed({
  get: () => props.modelValue ?? localInput.value,
  set: (value: string) => {
    if (controlled.value) emit('update:modelValue', value);
    else localInput.value = value;
  },
});
const showOptions = ref(false);
watch(locked, (value) => {
  if (value) showOptions.value = false;
});
const textareaRef = ref<HTMLTextAreaElement | null>(null);

/** vars_update 解析出的动态行动选项 */
const dynamicOptions = computed(() => (controlled.value ? [] : game.pendingOptions));

// 演出开始暂扣时，已打开的选项浮层一并收起
watch(
  () => props.holdOptions,
  (hold) => {
    if (hold) showOptions.value = false;
  },
);

// 监听 ChatFlow 选项点击 → 填入输入框
watch(
  () => (controlled.value ? null : game.pendingInput),
  (v) => {
    if (v) {
      input.value = v;
      game.clearPendingInput();
      autoResize();
    }
  },
);

/**
 * 随内容自动增高：textarea 高度贴合内容，上限约 6 行。
 * 内容少时回到单行，超出上限内部滚动（max-height 由 CSS 钳制）。
 */
function autoResize() {
  const el = textareaRef.value;
  if (!el) return;
  el.style.height = 'auto';
  el.style.height = `${el.scrollHeight}px`;
}

// 赠礼、选项、回填和会话确认发送均由外部更新，等 textarea 写入后再测高度。
watch(() => props.modelValue, autoResize, { flush: 'post' });
onMounted(() => {
  if (controlled.value) autoResize();
});
defineExpose({
  focusInput: () => {
    autoResize();
    textareaRef.value?.focus();
  },
  expandOptions: () => {
    if (!locked.value && !props.holdOptions) showOptions.value = true;
  },
  collapseOptions: () => {
    const open = showOptions.value;
    showOptions.value = false;
    return open;
  },
  autoResize,
});

function handleKeydown(e: KeyboardEvent) {
  // 🔴 输入法选字时按回车是在确认候选词，不是发送（GAME-11）。macOS 的 Chrome/Safari
  //    与部分 Linux 输入法此时仍报 `Enter`，只能靠 isComposing / keyCode 229 认出来
  if (e.isComposing || e.keyCode === 229) return;
  // 保留原卡 Ctrl/Cmd+Enter 快捷键。两种会话均支持 Enter 发送、Shift+Enter 换行。
  if (e.key === 'Enter' && !e.shiftKey && (controlled.value || (!e.ctrlKey && !e.metaKey))) {
    e.preventDefault();
    // 从阅读画面长按回车切到输入栏时，重复按键不能自动发送未提交的草稿。
    if (!e.repeat) handleSend();
  }
}

function selectOption(option: string) {
  input.value = option;
  showOptions.value = false;
}

function closeAfterPick(event: MouseEvent) {
  if (controlled.value && event.target instanceof Element && event.target.closest('button')) {
    showOptions.value = false;
    textareaRef.value?.focus();
  }
}

function handleSend() {
  if (locked.value || props.sendDisabled) return;
  const text = input.value.trim();
  if (!text) return;
  emit('send', text);
  if (!controlled.value) {
    input.value = '';
    autoResize();
  }
}

function handleStop() {
  emit('stop');
}
</script>

<template>
  <div class="input-bar">
    <div
      v-if="showOptions && !locked && !holdOptions && (!controlled || $slots.options)"
      class="options-popup"
      :role="controlled ? 'group' : 'listbox'"
      @keydown.esc.stop="showOptions = false"
      @click="closeAfterPick"
    >
      <div class="options-title">可选行动</div>
      <slot name="options" />
      <button
        v-for="(opt, i) in dynamicOptions"
        :key="i"
        class="option-item"
        role="option"
        @click="selectOption(opt)"
      >
        {{ opt }}
      </button>
      <button class="option-custom" @click="showOptions = false">自定义输入...</button>
    </div>

    <!-- 非生成态：显示选项按钮 -->
    <button
      v-if="!locked && !props.holdOptions && (dynamicOptions.length > 0 || $slots.options)"
      class="input-btn"
      title="可选行动"
      :aria-expanded="showOptions"
      :aria-haspopup="controlled ? undefined : 'listbox'"
      @click="showOptions = !showOptions"
    >
      <i class="fa-solid fa-list-ul" />
    </button>

    <textarea
      ref="textareaRef"
      v-model="input"
      class="input-field"
      rows="1"
      :placeholder="placeholder"
      aria-label="玩家行动"
      :disabled="locked"
      @input="!controlled && autoResize()"
      @keydown="handleKeydown"
    />

    <!-- 非生成态：发送按钮 -->
    <button
      v-if="!props.disabled"
      class="input-btn send-btn"
      :title="sendLabel || '发送'"
      :aria-label="sendLabel || '发送'"
      :disabled="locked || sendDisabled"
      @click="handleSend"
    >
      <i class="fa-solid fa-paper-plane" />
    </button>

    <!-- 生成态：停止按钮 -->
    <button
      v-if="props.disabled"
      class="input-btn stop-btn"
      :title="props.stopping ? '正在停止' : stopLabel || '停止生成'"
      :aria-label="props.stopping ? '正在停止' : stopLabel || '停止生成'"
      :disabled="props.stopping"
      @click="handleStop"
    >
      <i :class="props.stopping ? 'fa-solid fa-hourglass-half' : 'fa-solid fa-stop'" />
    </button>
  </div>
</template>

<style scoped>
.input-bar {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 8px 12px;
  background: var(--theme-title-bar-bg);
  border-top: 1px solid var(--theme-card-border);
  position: relative;
  flex-shrink: 0;
}
.input-btn {
  flex-shrink: 0;
  width: 2.25rem;
  height: 2.25rem;
  border: none;
  background: var(--theme-surface-muted);
  color: var(--theme-text-secondary);
  font-size: 0.875rem;
  border-radius: var(--theme-radius-sm, 6px);
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  transition: background 100ms;
}
.input-btn:hover {
  background: var(--theme-tab-hover-bg);
  color: var(--theme-text-primary);
}
.send-btn {
  color: var(--theme-primary);
}
.send-btn:disabled {
  cursor: not-allowed;
  opacity: 0.5;
}
.stop-btn {
  color: var(--theme-error);
  background: color-mix(in srgb, var(--theme-error) 10%, transparent);
  border: 1px solid color-mix(in srgb, var(--theme-error) 30%, transparent);
}
.stop-btn:hover {
  background: color-mix(in srgb, var(--theme-error) 20%, transparent);
  color: var(--theme-error);
}
.stop-btn:disabled {
  cursor: wait;
  opacity: 0.65;
}
.input-field {
  flex: 1;
  min-width: 0;
  min-height: 36px;
  max-height: 9.75rem; /* 约 6 行（36px + 5×行高），超出内部滚动 */
  padding: 8px 12px;
  border: 1px solid var(--theme-card-border);
  border-radius: var(--theme-radius-sm, 6px);
  background: var(--theme-card-bg);
  color: var(--theme-text-primary);
  font-size: 0.875rem;
  font-family: inherit;
  line-height: 1.5;
  resize: vertical; /* 右下角拖拽手柄：只允许上下拉 */
  outline: none;
  transition: border-color 150ms;
}
.input-field:focus {
  border-color: var(--theme-primary);
}
.input-field::placeholder {
  color: var(--theme-text-muted);
}
@media (prefers-reduced-motion: reduce) {
  .input-field {
    transition: none;
  }
}
.options-popup {
  position: absolute;
  bottom: 100%;
  left: 12px;
  width: min(26rem, calc(100% - 24px));
  max-height: min(65dvh, 32rem);
  overflow-y: auto;
  background: var(--theme-card-bg);
  border: 1px solid var(--theme-card-border);
  border-radius: var(--theme-radius-md, 8px);
  padding: 8px;
  margin-bottom: 4px;
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.3);
  z-index: var(--z-dropdown, 100);
}
.options-title {
  font-size: 0.8125rem;
  font-weight: 600;
  color: var(--theme-text-secondary);
  padding: 4px 8px;
  margin-bottom: 4px;
}
.option-item {
  display: block;
  width: 100%;
  text-align: left;
  padding: 10px 12px;
  border: none;
  background: none;
  color: var(--theme-text-primary);
  font-size: 0.8125rem;
  cursor: pointer;
  border-radius: var(--theme-radius-sm, 4px);
  font-family: inherit;
  transition: background 100ms;
}
.option-item:hover {
  background: var(--theme-surface-muted);
}
.option-custom {
  display: block;
  width: 100%;
  text-align: left;
  padding: 8px 10px;
  border: none;
  border-top: 1px solid var(--theme-card-border);
  background: none;
  color: var(--theme-text-muted);
  font-size: 0.75rem;
  cursor: pointer;
  font-family: inherit;
  margin-top: 4px;
}
.option-custom:hover {
  color: var(--theme-text-secondary);
}
</style>
