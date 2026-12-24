import { defineStore } from 'pinia';
import { computed, ref } from 'vue';
// game-store 不反向引用 ui-store，静态导入不成环；只在函数体内取实例。
import { useGameStore } from './game-store';
import { reportDiag } from '../lib/diag-log';

export interface Toast {
  id: string;
  message: string;
  type: 'info' | 'success' | 'warning' | 'error';
  duration: number;
}

/** 各类提示缺省停留时长（毫秒）；0 = 常驻直到手动关闭 */
const TOAST_DEFAULT_DURATION: Record<Toast['type'], number> = {
  info: 3000,
  success: 3000,
  warning: 5000,
  error: 8000,
};

/** 所有页面视图 */
export type AppView = 'home' | 'create' | 'game' | 'turn' | 'settings' | 'extensions' | 'workshop';

/** 设置页主分区；跨页面入口通过这一类型传递目标。 */
export type SettingsSection =
  | 'api'
  | 'content-pack'
  | 'turn-preset'
  | 'agent'
  | 'worldbook'
  | 'plot'
  | 'memory'
  | 'theme'
  | 'messages'
  | 'beautifier'
  | 'audio'
  | 'asset'
  | 'image'
  | 'data'
  | 'developer';

/**
 * 设置页分区内可直达的卡片锚点；对应元素带 `data-settings-anchor="<锚点>"`。
 * 跨页面入口要落到分区底部某张卡时用它，免得用户进了分区还得自己往下找。
 */
export type SettingsAnchor = 'content-pack';

export const useUIStore = defineStore('ui', () => {
  // ===== 导航 =====
  const currentView = ref<AppView>('home');
  const activeSaveId = ref<string | null>(null);
  // 设置页通过 activeSaveId 操作旧库。原卡档独立记住返回目标，不能借用旧档上下文。
  const turnSaveId = ref<string | null>(null);
  const turnEndpointId = ref('');
  const creationEndpointId = ref('');
  // 只有刚确认创建的档案可以自动发起开场。读档、回退和刷新不会再发送。
  const turnOpeningId = ref<string>();
  // 只跨设置页临时保留。正式生成草稿由楼层库管理，未发送的文字不写入磁盘。
  const turnComposer = ref<{
    saveId: string;
    headId: string;
    revision: number;
    input: string;
    revise: boolean;
    contentId: string;
    generationMode: import('@engine/turn/presets').TurnGenerationMode;
    pendingDraft: boolean;
    gift?: import('@engine/turn/gift').GiftIntent;
  }>();
  const viewHistory = ref<AppView[]>([]);
  const requestedSettingsSection = ref<SettingsSection | null>(null);
  const requestedSettingsAnchor = ref<SettingsAnchor | null>(null);

  /**
   * 离开当前视图前它是谁 —— 保留给旧消费端读取；真正的多层返回由 viewHistory 承担。
   * 同视图内的重复 navigate 不覆盖它，否则返回键会就地失效。
   */
  const previousView = ref<AppView>('home');

  /**
   * 当前存档上下文的显示名 —— 设置页里按存档生效的卡片用它标明「作用于哪个存档」。
   * 先查 game-store 的存档列表；列表里还没有这一行时（如刚建档的列表未刷新）退到
   * game-store 当前载入的那份存档。都取不到才返回 null，由调用方显示通用占位。
   */
  const activeSaveName = computed<string | null>(() => {
    const id = activeSaveId.value;
    if (!id) return null;
    const game = useGameStore();
    const listed = game.saves.find((save) => save.id === id)?.name;
    if (listed) return listed;
    return game.activeSaveId === id ? (game.activeSave?.name ?? null) : null;
  });

  /**
   * 回到首页即离开存档上下文：清掉 ui 与 game-store 两处的活跃存档。
   * 否则「首页 → 设置」里的单存档操作（体验模式、清理场景图、外观预设）会写到刚离开的存档。
   * 从旧档另开原卡档也需退出旧档。游戏页 → 设置不经过这里，返回时仍保有原上下文。
   */
  function leaveSaveContext() {
    activeSaveId.value = null;
    turnSaveId.value = null;
    turnEndpointId.value = '';
    turnComposer.value = undefined;
    useGameStore().clearActive();
  }

  function navigate(view: AppView, saveId?: string) {
    let origin = currentView.value;
    turnOpeningId.value = undefined;
    if (view === 'turn') {
      if (activeSaveId.value || currentView.value === 'game') {
        leaveSaveContext();
        // 旧档已退出，不能再靠返回键打开没有活动指针的游戏页。
        viewHistory.value = [];
        origin = 'home';
      }
      turnSaveId.value = saveId ?? null;
      if (turnComposer.value?.saveId !== turnSaveId.value) turnComposer.value = undefined;
    } else if (saveId !== undefined) {
      turnSaveId.value = null;
      turnComposer.value = undefined;
      activeSaveId.value = saveId;
    }
    if (view !== currentView.value) {
      previousView.value = origin;
      viewHistory.value.push(origin);
    }
    currentView.value = view;
    if (view === 'home') leaveSaveContext();
  }

  /**
   * 打开设置页的指定分区，可选地滚到分区内某张卡（anchor）。
   * SettingsPage 挂载时或已在设置页时立即消费该请求。
   */
  function openSettings(section: SettingsSection = 'api', anchor: SettingsAnchor | null = null) {
    requestedSettingsAnchor.value = anchor;
    requestedSettingsSection.value = section;
    navigate('settings');
  }

  function consumeSettingsSectionRequest(): SettingsSection | null {
    const section = requestedSettingsSection.value;
    requestedSettingsSection.value = null;
    return section;
  }

  /** 与分区请求配套的卡片锚点；取一次即清，不让旧锚点滞留到下一次进入。 */
  function consumeSettingsAnchorRequest(): SettingsAnchor | null {
    const anchor = requestedSettingsAnchor.value;
    requestedSettingsAnchor.value = null;
    return anchor;
  }

  /** 应用级存档管理窗口；不参与页面导航，游戏页打开时保持当前叙事挂载。 */
  const saveManagerOpen = ref(false);

  function openSaveManager() {
    saveManagerOpen.value = true;
  }

  function closeSaveManager() {
    saveManagerOpen.value = false;
  }

  /** 返回真实来路，不经 navigate，避免把当前页重新压回历史栈。 */
  function back(fallback: AppView = 'home') {
    const target = viewHistory.value.pop() ?? fallback;
    currentView.value = target;
    previousView.value = viewHistory.value[viewHistory.value.length - 1] ?? fallback;
    if (target === 'home') leaveSaveContext();
  }

  // ===== UI 状态 =====
  const statusBarOpen = ref(false);
  const statusTab = ref('status');
  const leftSidebarOpen = ref(true);
  const rightSidebarOpen = ref(true);
  const activeModal = ref<string | null>(null);
  const toasts = ref<Toast[]>([]);

  function toggleStatusBar() {
    statusBarOpen.value = !statusBarOpen.value;
  }

  function switchStatusTab(tabId: string) {
    statusTab.value = tabId;
  }

  function toggleLeftSidebar() {
    leftSidebarOpen.value = !leftSidebarOpen.value;
  }

  function toggleRightSidebar() {
    rightSidebarOpen.value = !rightSidebarOpen.value;
  }

  function showModal(id: string) {
    activeModal.value = id;
  }

  function closeModal() {
    activeModal.value = null;
  }

  /**
   * 自动消失计时器（不进响应式状态）。`remaining` 为剩余毫秒，`startedAt` 非空表示正在计时；
   * 悬停暂停时清掉句柄、扣掉已走的时间，恢复时按剩余时间重新计时。
   */
  const toastTimers = new Map<
    string,
    { handle: ReturnType<typeof setTimeout> | null; remaining: number; startedAt: number | null }
  >();

  function startToastTimer(id: string) {
    const timer = toastTimers.get(id);
    if (!timer || timer.handle !== null) return;
    timer.startedAt = Date.now();
    timer.handle = setTimeout(() => removeToast(id), timer.remaining);
  }

  /**
   * 弹出提示。`duration` 缺省时按类型取默认值：错误 8 秒、警告 5 秒、其余 3 秒
   * （重要错误不能 3 秒就消失，见审查 G-06）；显式传 0 表示常驻，直到用户手动关闭。
   * 每条提示同时记进诊断缓冲并打 console（`lib/diag-log.ts`），事后可用 `window.__podDiag.entries()` 读。
   */
  function toast(message: string, type: Toast['type'] = 'info', duration?: number) {
    const id = crypto.randomUUID();
    const resolved = duration ?? TOAST_DEFAULT_DURATION[type];
    toasts.value.push({ id, message, type, duration: resolved });
    reportDiag('toast', type, message);
    if (resolved > 0) {
      toastTimers.set(id, { handle: null, remaining: resolved, startedAt: null });
      startToastTimer(id);
    }
  }

  /** 暂停自动消失（鼠标悬停 / 键盘聚焦时调用）；常驻提示无计时器，调用无副作用 */
  function pauseToast(id: string) {
    const timer = toastTimers.get(id);
    if (!timer || timer.handle === null) return;
    clearTimeout(timer.handle);
    timer.handle = null;
    if (timer.startedAt !== null) {
      timer.remaining = Math.max(0, timer.remaining - (Date.now() - timer.startedAt));
    }
    timer.startedAt = null;
  }

  /** 恢复自动消失，按暂停时的剩余时间继续计时 */
  function resumeToast(id: string) {
    startToastTimer(id);
  }

  function removeToast(id: string) {
    const timer = toastTimers.get(id);
    if (timer?.handle != null) clearTimeout(timer.handle);
    toastTimers.delete(id);
    toasts.value = toasts.value.filter((t) => t.id !== id);
  }

  return {
    currentView,
    previousView,
    viewHistory,
    activeSaveId,
    turnSaveId,
    turnEndpointId,
    creationEndpointId,
    turnOpeningId,
    turnComposer,
    activeSaveName,
    requestedSettingsSection,
    requestedSettingsAnchor,
    saveManagerOpen,
    navigate,
    openSettings,
    consumeSettingsSectionRequest,
    consumeSettingsAnchorRequest,
    openSaveManager,
    closeSaveManager,
    back,
    statusBarOpen,
    statusTab,
    leftSidebarOpen,
    rightSidebarOpen,
    activeModal,
    toasts,
    toggleStatusBar,
    switchStatusTab,
    toggleLeftSidebar,
    toggleRightSidebar,
    showModal,
    closeModal,
    toast,
    removeToast,
    pauseToast,
    resumeToast,
  };
});
