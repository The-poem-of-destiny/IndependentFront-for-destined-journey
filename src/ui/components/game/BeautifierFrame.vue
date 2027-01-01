<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, shallowRef, watch } from 'vue';
import type { WorkshopCard } from '../../lib/workshop-cards';
import { creationPagePattern } from '../../lib/workshop-pages';
import type { BeautifierMatchSegment } from '@engine/story/beautifier';
import { WORKSHOP_RULE_ID_PREFIX } from '@engine/workshop/workshop-types';
import { notify } from '../../stores/store-utils';
import { clearWorkshopPrompts } from '../../lib/workshop-prompts';
import {
  BEAUTIFIER_FRAME_MESSAGE_SOURCE,
  BEAUTIFIER_FRAME_SANDBOX,
  buildBeautifierFrameDocument,
  collectThemeValues,
  createBeautifierBridgeId,
  isBeautifierCageInnerReady,
  isBeautifierFrameMessage,
  recommendedFrameMinHeight,
  type BeautifierFrameScriptPolicy,
  type BeautifierStorageEntry,
  type BeautifierStorageMutation,
} from '../../lib/beautifier-frame';
import {
  openBeautifierStorageSession,
  type BeautifierStorageSession,
} from '../../lib/beautifier-storage';

const props = withDefaults(
  defineProps<{
    markup: string;
    ruleName?: string;
    forwardContextMenu?: boolean;
    /** 见 `BeautifierFrameScriptPolicy`：规则作者 = `allow`，模型输出 = `block`。 */
    scripts?: BeautifierFrameScriptPolicy;
    /** 加固档（见 `lib/beautifier-hardening.ts`）：去掉 `http:` / `ws:` 并套 relay 牢笼帧。 */
    hardened?: boolean;
    workshop?: WorkshopCard;
    messageId?: string;
    user?: boolean;
    match?: BeautifierMatchSegment;
  }>(),
  {
    ruleName: '',
    forwardContextMenu: false,
    scripts: 'allow',
    hardened: false,
    workshop: undefined,
    messageId: undefined,
    match: undefined,
  },
);

/** 模型帧不参与共享正则命名空间，连会话都不开（少一个监听者，也少一份快照拷贝）。 */
const usesSharedStorage = computed(() => props.scripts === 'allow');

const emit = defineEmits<{
  resize: [height: number];
}>();

const frame = ref<HTMLIFrameElement>();
const bridgeId = ref(createBeautifierBridgeId());
const minimumHeight = computed(() => recommendedFrameMinHeight(props.markup));
const height = ref(Math.max(64, minimumHeight.value));
const dialog = ref(false);
const dialogHeight = ref('min(80dvh, 900px)');
const initialStat = shallowRef(props.workshop?.stat?.());
const initialVariables = shallowRef(props.workshop?.variables?.());
const saving = ref(false);
const promptOwner = Symbol('workshop-frame');
const interactive = computed(
  () => !!(props.workshop?.hashes.length || props.workshop?.handlers?.length),
);
const messageIndex = computed(() =>
  props.messageId ? props.workshop?.messageIndex?.(props.messageId) : undefined,
);
const matchData = computed(() => {
  if (props.workshop?.extensionMatch) return JSON.stringify(props.workshop.extensionMatch);
  const m = props.match;
  if (!m || m.origin !== 'rule' || !interactive.value) return undefined;
  return JSON.stringify({ source: m.source, captures: m.captures, groups: m.groups });
});
const recordData = computed(() =>
  props.messageId && props.workshop?.records
    ? JSON.stringify(props.workshop.records(props.messageId))
    : undefined,
);
const storageEntries = shallowRef<BeautifierStorageEntry[] | null>(null);

const title = computed(() => {
  const label =
    props.workshop || props.match?.ruleId.startsWith(WORKSHOP_RULE_ID_PREFIX)
      ? '工坊内容'
      : '美化内容';
  return props.ruleName ? `${label}：${props.ruleName}` : label;
});
// 游戏忙碌会临时禁用右键菜单。此时重载工坊文档会中断正在确认的写入，并清除本次请求的背景资料。
const relayContextMenu = computed(() => !!props.workshop || props.forwardContextMenu);
const srcdoc = computed(() => {
  if (storageEntries.value === null) return '';
  return buildBeautifierFrameDocument({
    markup: props.markup,
    bridgeId: bridgeId.value,
    forwardContextMenu: relayContextMenu.value,
    storageEntries: storageEntries.value,
    scripts: props.scripts,
    hardened: props.hardened,
    workshop: props.workshop && {
      hashes: props.workshop.hashes,
      handlers: props.workshop.handlers,
      libraries: props.workshop.libraries,
      resources: props.workshop.resources,
      imageUrls: props.workshop.imageUrls,
      opening:
        props.workshop.page?.kind === 'entry' &&
        props.workshop.page.pattern === creationPagePattern,
      records: recordData.value ? JSON.parse(recordData.value) : undefined,
      match: matchData.value ? JSON.parse(matchData.value) : undefined,
      messageIndex: messageIndex.value,
      prompts: !!props.workshop.prompt,
      user: props.user,
      stat: initialStat.value,
      variables: initialVariables.value,
      write: !!props.workshop.commit,
      images: !!props.workshop.images,
      configure: !!props.workshop.configure,
    },
  });
});

/**
 * 当前文档的内层是否已就绪。加固档走 relay 牢笼：内层加载前宿主发出的消息会被牢笼
 * 丢掉，所以宿主 → 帧的消息一律等美化帧的 `ready`（或牢笼的 `inner-ready`）之后再发；
 * 之前丢掉的主题与存储状态由就绪时那一次 theme + storage-reset 补齐。非加固档行为不变。
 */
let innerReady = false;
let imageSession: ReturnType<NonNullable<WorkshopCard['images']>>;

// 软键盘、操作栏和窄屏标签都会缩小聊天区。只在卡片弹窗打开时跟踪可用空间。
watch(dialog, (open, _, cleanup) => {
  const el = frame.value;
  if (!open || !el) return;
  const viewport = el.closest('.chat-messages');
  const fit = () => {
    // 上下各留 8px，底部另给「到最新」的按钮留出 48px，与滚动边距对齐。
    if (viewport?.clientHeight)
      dialogHeight.value = Math.min(900, Math.max(1, viewport.clientHeight - 64)) + 'px';
    void nextTick(() => {
      if (dialog.value && el === frame.value)
        el.scrollIntoView?.({ block: 'center', behavior: 'instant' });
    });
  };
  fit();
  if (!viewport || typeof ResizeObserver === 'undefined') return;
  const observer = new ResizeObserver(fit);
  observer.observe(viewport);
  cleanup(() => observer.disconnect());
});

function postToFrame(message: Record<string, unknown>): void {
  if (props.hardened && !innerReady) return;
  frame.value?.contentWindow?.postMessage(message, '*');
}

function themeValues(): Record<string, string> {
  const values = collectThemeValues(getComputedStyle(document.documentElement));
  // 嵌入式浏览器缩放时，沙箱内的布局视口可能比外层对话栏宽。
  const width = frame.value?.clientWidth;
  if (props.hardened && props.scripts === 'block' && width) {
    values['--theme-beautifier-inline-size'] = width + 'px';
  }
  return values;
}

function sendTheme(): void {
  postToFrame({
    source: BEAUTIFIER_FRAME_MESSAGE_SOURCE,
    bridgeId: bridgeId.value,
    type: 'theme',
    values: themeValues(),
  });
}

function sendStorageSync(mutations: readonly BeautifierStorageMutation[]): void {
  postToFrame({
    source: BEAUTIFIER_FRAME_MESSAGE_SOURCE,
    bridgeId: bridgeId.value,
    type: 'storage-sync',
    mutations,
  });
}

function sendStorageReset(entries: readonly BeautifierStorageEntry[]): void {
  postToFrame({
    source: BEAUTIFIER_FRAME_MESSAGE_SOURCE,
    bridgeId: bridgeId.value,
    type: 'storage-reset',
    entries,
  });
}

let storageSession: BeautifierStorageSession | undefined;

async function commitStorage(mutations: readonly BeautifierStorageMutation[]): Promise<void> {
  const session = storageSession;
  if (!session) return;

  try {
    await session.commit(mutations);
    if (session !== storageSession) return;
    // Echoing the durable batch is normally a no-op in the source frame. It
    // also repairs its mirror if an earlier rejected batch forced a reset.
    sendStorageSync(mutations);
  } catch {
    if (session !== storageSession) return;
    const entries = session.snapshot();
    sendStorageReset(entries);
  }
}

function sendStat() {
  const stat = props.workshop?.stat?.();
  if (!stat || !innerReady) return;
  postToFrame({
    source: BEAUTIFIER_FRAME_MESSAGE_SOURCE,
    bridgeId: bridgeId.value,
    type: 'workshop-state',
    variables: props.workshop?.variables?.(),
    stat,
  });
}
// 组件原位换作品时，先让下方的文档监听器撤销旧窗口，再向已就绪的当前窗口同步。
watch([() => props.workshop?.stat?.(), () => props.workshop?.variables?.()], sendStat, {
  flush: 'post',
});

function onFrameReady(): void {
  if (innerReady && props.workshop) return;
  innerReady = true;
  sendTheme();
  if (storageSession) sendStorageReset(storageSession.snapshot());
  if (
    props.workshop?.stat?.() !== initialStat.value ||
    props.workshop?.variables?.() !== initialVariables.value
  )
    sendStat();
  const id = bridgeId.value;
  imageSession = props.workshop?.images?.((url, blob) => {
    if (!mounted || id !== bridgeId.value) return;
    postToFrame({
      source: BEAUTIFIER_FRAME_MESSAGE_SOURCE,
      bridgeId: id,
      type: 'workshop-image',
      url,
      blob,
    });
  });
  if (imageSession)
    postToFrame({
      source: BEAUTIFIER_FRAME_MESSAGE_SOURCE,
      bridgeId: id,
      type: 'workshop-images-ready',
    });
}

async function writeVariables(card: WorkshopCard, before: string, after: string, draft?: string) {
  if (saving.value) return;
  const id = bridgeId.value;
  const current = () => mounted && id === bridgeId.value && props.workshop === card;
  saving.value = true;
  try {
    if (
      !card.commit ||
      !props.messageId ||
      document.activeElement !== frame.value ||
      before !== card.variables?.()
    )
      throw new Error('工坊写入请求已失效');
    await card.commit(props.messageId, before, after, current, draft);
    if (!current()) return;
    postToFrame({
      source: BEAUTIFIER_FRAME_MESSAGE_SOURCE,
      bridgeId: id,
      type: 'workshop-saved',
      variables: card.variables?.(),
    });
    notify('工坊更改已保存', 'info');
  } catch (error) {
    if (!current()) return;
    notify(error instanceof Error ? error.message : '未能保存工坊更改', 'error');
    resetDocument();
  } finally {
    if (current()) saving.value = false;
  }
}

function onMessage(event: MessageEvent): void {
  // 加固档下来源是牢笼帧窗口：它就是这个 iframe 元素的 contentWindow，校验照旧。
  if (!frame.value?.contentWindow || event.source !== frame.value.contentWindow) return;
  if (props.hardened && isBeautifierCageInnerReady(event.data, bridgeId.value)) {
    // 美化帧自己的 `ready` 通常先到；牢笼的 inner-ready 只是兜底，已就绪就不重复补发。
    if (!innerReady) onFrameReady();
    return;
  }
  if (!isBeautifierFrameMessage(event.data, bridgeId.value)) return;

  if (event.data.type === 'ready') {
    onFrameReady();
    return;
  }

  const card = props.workshop;
  if (card && innerReady) {
    if (event.data.type === 'workshop-decode' && event.data.imageIndex !== undefined) {
      const url = card.imageUrls?.[event.data.imageIndex];
      if (url) imageSession?.decode(url);
      return;
    }
    if (
      event.data.type === 'workshop-prompt' &&
      props.messageId &&
      event.data.key &&
      event.data.text !== undefined &&
      event.data.depth !== undefined
    ) {
      card.prompt?.(
        promptOwner,
        props.messageId,
        event.data.key,
        event.data.text,
        event.data.depth,
      );
      return;
    }
    if (
      event.data.type === 'workshop-write' &&
      card.commit &&
      event.data.before &&
      event.data.after
    ) {
      void writeVariables(card, event.data.before, event.data.after, event.data.text);
      return;
    }
    if (
      event.data.type === 'write-denied' &&
      document.activeElement === frame.value &&
      !saving.value
    ) {
      if (event.data.reason === 'permission') card.requestWrite?.();
      notify(
        event.data.reason === 'permission'
          ? '请先在工坊内容中允许申请保存'
          : '工坊变量无效，未保存',
        'error',
      );
      resetDocument();
      return;
    }
    if (event.data.type === 'configure' && document.activeElement === frame.value) {
      card.configure?.();
    }
    if (event.data.type === 'draft' && event.data.text) {
      const added =
        !saving.value && document.activeElement === frame.value && card.draft?.(event.data.text);
      if (card.page?.kind === 'entry' && card.page.pattern === creationPagePattern) {
        postToFrame({
          source: BEAUTIFIER_FRAME_MESSAGE_SOURCE,
          bridgeId: bridgeId.value,
          type: 'workshop-draft',
          added: !!added,
        });
      }
      return;
    }
    if (event.data.type === 'dialog' && interactive.value && dialog.value !== event.data.open) {
      if (event.data.open && document.activeElement !== frame.value) return;
      dialog.value = !!event.data.open;
      if (!dialog.value) void nextTick(() => frame.value?.scrollIntoView?.({ block: 'nearest' }));
    }
  }

  if (event.data.type === 'storage-mutate' && event.data.mutations) {
    void commitStorage(event.data.mutations);
    return;
  }

  if (event.data.type === 'height' && Number.isFinite(event.data.height)) {
    if (dialog.value) return;
    // 完整文档的预估高度只用于首帧，收起的卡片应当可以恢复自身高度。
    const measured = Math.ceil(event.data.height!);
    const minimum = props.workshop && measured > 0 ? 1 : minimumHeight.value;
    const nextHeight = Math.min(6000, Math.max(minimum, measured));
    if (nextHeight === height.value) return;
    height.value = nextHeight;
    emit('resize', nextHeight);
    return;
  }

  if (event.data.type === 'contextmenu') {
    if (props.workshop && !props.forwardContextMenu) return;
    const el = frame.value;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    el.dispatchEvent(
      new MouseEvent('contextmenu', {
        bubbles: true,
        cancelable: true,
        clientX: rect.left + (event.data.x ?? 0),
        clientY: rect.top + (event.data.y ?? 0),
      }),
    );
  }
}

function resetDocument() {
  imageSession?.stop();
  imageSession = undefined;
  clearWorkshopPrompts(promptOwner);
  saving.value = false;
  if (storageSession) storageEntries.value = storageSession.snapshot();
  innerReady = false;
  dialog.value = false;
  initialStat.value = props.workshop?.stat?.();
  initialVariables.value = props.workshop?.variables?.();
  bridgeId.value = createBeautifierBridgeId();
  height.value = Math.max(64, minimumHeight.value);
  nextTick(sendTheme);
}
watch(
  [
    () => props.markup,
    relayContextMenu,
    () => props.hardened,
    () => props.workshop,
    () => props.messageId,
    () => props.user,
    messageIndex,
    recordData,
    matchData,
  ],
  resetDocument,
);

// 只同步静态卡片的宽度，避免帧回报高度再次触发测量。
watch(frame, (el, _, onCleanup) => {
  if (!el || !props.hardened || props.scripts !== 'block' || typeof ResizeObserver === 'undefined')
    return;
  let width = el.clientWidth;
  const observer = new ResizeObserver(() => {
    if (el.clientWidth === width || !el.clientWidth) return;
    width = el.clientWidth;
    sendTheme();
  });
  observer.observe(el);
  onCleanup(() => observer.disconnect());
});

let themeObserver: MutationObserver | undefined;
let mounted = false;

onMounted(() => {
  mounted = true;
  window.addEventListener('message', onMessage);
  themeObserver = new MutationObserver(sendTheme);
  themeObserver.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['class', 'style', 'data-theme'],
  });

  if (!usesSharedStorage.value) {
    storageEntries.value = [];
    return;
  }

  void openBeautifierStorageSession((mutations) => {
    if (!storageSession) return;
    sendStorageSync(mutations);
  })
    .then((session) => {
      if (!mounted) {
        session.close();
        return;
      }
      storageSession = session;
      storageEntries.value = session.snapshot();
    })
    .catch(() => {
      // The storage module normally degrades to shared memory itself. Keep the
      // renderer usable even if session construction fails unexpectedly.
      if (mounted) storageEntries.value = [];
    });
});

onUnmounted(() => {
  imageSession?.stop();
  clearWorkshopPrompts(promptOwner);
  mounted = false;
  window.removeEventListener('message', onMessage);
  themeObserver?.disconnect();
  storageSession?.close();
  storageSession = undefined;
});
</script>

<template>
  <!-- 静态卡片切换右键状态时会更换通信标识。复用仍在加载的懒加载窗口可能只收到旧文档的高度。 -->
  <iframe
    v-if="storageEntries !== null"
    :key="hardened && scripts === 'block' ? bridgeId : undefined"
    ref="frame"
    class="beautifier-frame"
    :title="title"
    :srcdoc="srcdoc"
    :sandbox="BEAUTIFIER_FRAME_SANDBOX"
    credentialless
    referrerpolicy="no-referrer"
    loading="lazy"
    :data-workshop-dialog="dialog || undefined"
    :aria-busy="saving || undefined"
    :inert="saving"
    :style="{
      height: dialog ? dialogHeight : `${height}px`,
      colorScheme: workshop ? 'light' : undefined,
    }"
    @load="sendTheme"
  />
</template>

<style scoped>
.beautifier-frame {
  display: block;
  width: 100%;
  min-width: 0;
  border: 0;
  overflow: hidden;
  background: transparent;
}
.beautifier-frame[data-workshop-dialog] {
  scroll-margin-bottom: 48px;
}
</style>
