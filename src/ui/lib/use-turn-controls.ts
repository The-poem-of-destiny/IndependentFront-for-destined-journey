import { computed, nextTick, ref, watch, type Ref } from 'vue';
import { row } from '@engine/turn/actions/shared';
import type { GiftIntent } from '@engine/turn/gift';
import { useUIStore } from '../stores/ui-store';
import { confirmDialog } from './confirm-dialog';
import { recordPlayerAction } from './playtest-client';
import { useTurnGame } from './use-turn-game';
import { useFloorBattle } from './use-floor-battle';
import { useNsfwText } from '../composables/useNsfwText';
import type { TurnChatBinding } from './turn-chat';
import { isWebPreviewLocked, notifyWebPreviewClosed } from './web-preview-lock';

type Chat = { focusInput(): void; scrollToFloor(index: number): void };
type TurnPanel = 'actions' | 'journal' | 'branches' | 'records' | 'preset';

interface PlaytestLastSession {
  saveId: string | null;
  turn?: number;
}

const lastPlayedSession = ref<PlaytestLastSession | null>(null);

/** 记录本次会话最近游玩存档与回合号，供回到首页弹出评价/问卷时关联同存档最近事件（PT-08）。 */
export function rememberPlaytestLastSession(info: PlaytestLastSession): void {
  if (!info.saveId) return;
  lastPlayedSession.value = {
    saveId: info.saveId,
    ...(info.turn !== undefined ? { turn: info.turn } : {}),
  };
}

export function getPlaytestLastSession(): PlaytestLastSession | null {
  return lastPlayedSession.value;
}

/** 同一个游戏页只挂一种存档。楼层与聊天区直接对接，不把角色或消息复制进旧档。 */
export function useTurnControls(chatFlow: Ref<Chat | null>, showStory: () => void) {
  const ui = useUIStore();
  const filter = useNsfwText();
  // 先记下离页时的选择。空字符串表示明确跟随首个连接，不能被上一楼绑定覆盖。
  const returnEndpoint = ui.turnEndpointId;
  const game = useTurnGame();
  const {
    active,
    view,
    input,
    draft,
    stale,
    busy,
    blocked,
    unsaved,
    endpoints,
    selection,
    gift,
    stageGift,
    generate,
    generationMode,
    clearError,
    openJournal,
    openLibrary,
    canCancel,
    status,
  } = game;
  const panel = ref<TurnPanel>();
  const ready = computed(() => game.compatible(active.value?.data.contentId));
  const { battle, showBattle } = useFloorBattle(game, ready, confirmReplace, showStory);
  const revise = ref(false);
  const editor = ref(false);
  const confirming = ref(false);
  const savedEdit = ref<string>();
  const currentModel = computed(
    () =>
      (selection.value
        ? endpoints.value.find((ep) => ep.id === selection.value)
        : endpoints.value[0]
      )?.defaultModel,
  );
  const partialDraft = computed(
    () => draft.value?.stage === 'generate' && !!draft.value.raw.trim(),
  );
  const editableDraft = computed(
    () =>
      ready.value &&
      !stale.value &&
      !!draft.value &&
      !draft.value.data &&
      (draft.value.stage === 'settle' || partialDraft.value),
  );
  const options = computed(() => {
    const runtime = active.value?.data.runtime;
    if (!runtime || game.currentBattle.value) return [];
    if (runtime.kind === 'local') {
      // 人设、记忆等本地编辑没有生成下一轮，仍可选择上一段剧情提供的行动。
      const history = view.value?.history ?? [];
      for (let i = history.length - 1; i >= 0; i--)
        if (history[i].kind !== 'local') return history[i].presentation?.choices ?? [];
      return [];
    }
    const report = row(runtime.report);
    if (Array.isArray(report.choices)) return report.choices;
    return Array.isArray(runtime.choices)
      ? runtime.choices.filter((c) => typeof c === 'string')
      : [];
  });
  const hasChildren = computed(
    () => view.value?.floors.some((f) => f.parentId === active.value?.id) ?? false,
  );
  const canLeave = computed(() => !busy.value && !unsaved.value);
  const endpointMissing = computed(
    () => !!selection.value && !endpoints.value.some((e) => e.id === selection.value),
  );
  const canSend = computed(
    () =>
      !blocked.value && !!input.value.trim() && !endpointMissing.value && !!endpoints.value.length,
  );
  const hint = computed(() => {
    if (game.currentBattle.value)
      return game.currentBattle.value.phase === 'pending'
        ? '输入战后行动，或打开战报继续生成'
        : '请在战斗面板中继续';
    return revise.value ? '编辑上轮行动' : '接下来，你想做什么？';
  });
  const inputKey = computed(
    () => active.value?.saveId + '/' + active.value?.id + '/' + view.value?.head.revision,
  );
  const chat = computed<TurnChatBinding | undefined>(() => {
    if (!ready.value || !view.value) return;
    return {
      history: view.value.history,
      keepReadingStory: view.value.floor.data.runtime.localAction === 'workshop',
      interactiveProgression: game.interactiveProgression.value,
      draftProfiles: game.draftProfiles.value,
      draftParentId: game.draftParentId?.value,
      hasChildren: hasChildren.value,
      generatedFloorId:
        game.mediaSaveId.value === active.value?.saveId &&
        active.value?.id === game.generatedFloorId.value
          ? game.generatedFloorId.value
          : undefined,
      rewrites: row(view.value.notes?.rewrites) as Record<string, string>,
      input: input.value,
      blocked: blocked.value,
      canSend: canSend.value,
      canCancel: canCancel.value,
      hint: hint.value,
      revising: revise.value,
      status: status.value,
    };
  });
  // 选项弹层每次点击后会卸载。只记住当前楼实际填入且未被改写的选项。
  let lastChoice = '';
  watch(
    input,
    (text) => {
      if (!text.endsWith(lastChoice)) lastChoice = '';
    },
    { flush: 'sync' },
  );
  watch(inputKey, () => {
    lastChoice = '';
    revise.value = false;
    const saved = ui.turnComposer;
    if (view.value && saved) {
      const { floor, head } = view.value;
      if (
        saved.saveId === floor.saveId &&
        saved.headId === head.headId &&
        saved.revision === head.revision
      ) {
        selection.value = returnEndpoint;
        if ((!draft.value || stale.value) && !saved.pendingDraft) {
          input.value = saved.input;
          gift.value = saved.gift ? { ...saved.gift } : undefined;
          revise.value = saved.revise;
        }
      }
      ui.turnComposer = undefined;
    }
    editor.value = false;
    savedEdit.value = undefined;
    if (active.value?.data.runtime.kind !== 'local') showStory();
  });
  watch(
    ready,
    (enabled) => {
      // 授权过期时保留正在编辑的修正，允许先复制或确认放弃。
      if (!enabled) panel.value = undefined;
    },
    { flush: 'sync' },
  );
  watch(draft, (value) => {
    if (!value) editor.value = false;
  });
  function openTool(id: string) {
    if (!ready.value) return;
    switch (id) {
      case 'journal':
        if (blocked.value) return;
        clearError();
        void openJournal();
        break;
      case 'preset':
        if (!canLeave.value) return;
        break;
      case 'actions':
      case 'records':
      case 'branches':
        break;
      default:
        return;
    }
    panel.value = id;
  }
  async function locateJournal(floorId: string) {
    const index = view.value?.history.findIndex((floor) => floor.id === floorId) ?? -1;
    if (index < 0) return false;
    panel.value = undefined;
    showStory();
    await nextTick();
    if (!chatFlow.value || view.value?.history[index]?.id !== floorId) return false;
    chatFlow.value.scrollToFloor(index);
    return true;
  }
  function focus() {
    showStory();
    void nextTick(() => chatFlow.value?.focusInput());
  }
  function choose(text: string) {
    input.value = text;
    gift.value = undefined;
    focus();
  }
  async function pickChoice(text: string, mode: 'fill' | 'append' | 'direct' = 'fill') {
    if (blocked.value || revise.value || !ready.value) return;
    const immediate = mode === 'direct';
    if (immediate && (endpointMissing.value || !endpoints.value.length)) return;
    const draft = input.value;
    const prefix =
      mode === 'append'
        ? draft.trimEnd()
        : mode === 'fill' && lastChoice && draft.endsWith(lastChoice)
          ? draft.slice(0, -lastChoice.length).trimEnd()
          : '';
    const next = prefix ? prefix + '\n' + text : text;
    if (mode !== 'append' && (immediate || draft !== next) && (draft.trim() || gift.value)) {
      const reason = immediate ? '选中的行动会立即发送。' : '选中的行动会替换当前内容。';
      if (!(await confirmReplace(reason))) {
        if (!blocked.value && !revise.value) focus();
        return;
      }
      if (blocked.value || revise.value || !ready.value) return;
    }
    if (next !== draft) choose(next);
    else focus();
    lastChoice = mode === 'fill' ? text : '';
    if (immediate) send();
  }
  async function offer(intent: GiftIntent) {
    const head = view.value?.head;
    const original = input.value;
    if (
      input.value.trim() &&
      !(await confirmDialog({
        title: '改为赠礼行动？',
        message: '赠礼会替换还没发出的文字。确认后仍可检查，再自行发送。',
        confirmLabel: '填入赠礼',
        cancelLabel: '保留原文',
      }))
    )
      return;
    if (head !== view.value?.head || input.value !== original || blocked.value || revise.value)
      return;
    stageGift(intent);
    if (gift.value) {
      panel.value = undefined;
      focus();
      return true;
    }
  }
  function send() {
    if (ready.value && canSend.value) void generate(revise.value ? 'rebuild' : 'next');
  }
  async function confirmReplace(reason: string) {
    if (!input.value.trim() && !gift.value) return true;
    const head = view.value?.head;
    const original = input.value;
    const originalGift = gift.value;
    return (
      (await confirmDialog({
        title: '放弃尚未发送的行动？',
        message: reason + '行动框中的文字和待赠礼选择将被替换。',
        confirmLabel: '继续',
        cancelLabel: '保留行动',
      })) &&
      head === view.value?.head &&
      original === input.value &&
      originalGift === gift.value &&
      !blocked.value
    );
  }
  async function regenerate() {
    const previous = active.value;
    if (!previous?.parentId || previous.data.runtime.kind !== 'story' || blocked.value) return;
    const endpoint = selection.value;
    if (!(await restoreAction())) return;
    recordPlayerAction('regenerate', previous.saveId);
    // 回退会加载父楼绑定，重新生成仍使用本轮选中的连接和最新预设。
    selection.value = endpoint;
    await generate('next');
  }
  function cancel() {
    if (!canCancel.value) return;
    recordPlayerAction('cancel_generation', active.value?.saveId);
    game.cancel();
  }
  async function switchFloor(id: string, recordAction = true) {
    if (blocked.value || !ready.value || !(await confirmReplace('切换楼层会恢复当时的状态。')))
      return;
    const saveId = active.value?.saveId;
    const previousId = active.value?.id;
    await game.checkout(id);
    if (active.value?.id === id) {
      panel.value = undefined;
      if (recordAction && previousId !== id) recordPlayerAction('restore_snapshot', saveId);
    }
  }
  /** 回退恢复这一轮实际提交的行动，分支和快照切换则保留目标楼自己的输入。 */
  async function restoreAction() {
    const previous = active.value;
    if (!previous?.parentId) return;
    await switchFloor(previous.parentId, false);
    if (
      active.value?.saveId !== previous.saveId ||
      active.value.id !== previous.parentId ||
      previous.data.runtime.kind !== 'story' ||
      blocked.value ||
      game.error.value
    )
      return;
    choose(filter(previous.data.input));
    const originalGift = previous.data.runtime.gift as GiftIntent | undefined;
    if (originalGift && input.value === previous.data.input) gift.value = { ...originalGift };
    return !!input.value.trim();
  }
  async function rollback() {
    const previous = active.value;
    await restoreAction();
    if (
      previous?.parentId &&
      active.value?.saveId === previous.saveId &&
      active.value.id === previous.parentId
    ) {
      recordPlayerAction('rollback', previous.saveId);
    }
  }
  function keepComposer() {
    if (view.value) {
      const { head, floor } = view.value;
      ui.turnComposer = {
        saveId: floor.saveId,
        headId: head.headId,
        revision: head.revision,
        contentId: floor.data.contentId,
        generationMode: generationMode.value,
        pendingDraft: !!draft.value && !stale.value,
        input: input.value,
        revise: revise.value,
        ...(gift.value ? { gift: { ...gift.value } } : {}),
      };
    }
  }
  function settings(section: 'api' | 'content-pack') {
    if (!canLeave.value) return;
    keepComposer();
    ui.openSettings(section);
  }
  async function newGame() {
    if (isWebPreviewLocked()) {
      notifyWebPreviewClosed();
      return;
    }
    if (!canLeave.value) return;
    if ((!draft.value || stale.value) && !(await confirmReplace('开始新旅程后将切换存档。')))
      return;
    keepComposer();
    ui.navigate('create');
  }
  async function navigate(destination: 'saves' | 'settings' | 'extensions' | 'home') {
    if (!canLeave.value) return;
    if (destination === 'saves') return void openLibrary();
    if (destination === 'settings') return settings('api');
    if (
      destination === 'home' &&
      (!draft.value || stale.value) &&
      !(await confirmReplace('返回首页后不会保留输入框中的文字。'))
    )
      return;
    if (destination === 'extensions') keepComposer();
    ui.navigate(destination);
  }
  return {
    ...game,
    battle,
    showBattle,
    newGame,
    ready,
    panel,
    canLeave,
    hasChildren,
    chat,
    options,
    revise,
    editor,
    confirming,
    savedEdit,
    partialDraft,
    editableDraft,
    endpointMissing,
    currentModel,
    openTool,
    choose,
    locateJournal,
    pickChoice,
    offer,
    send,
    regenerate,
    cancel,
    switchFloor,
    rollback,
    settings,
    navigate,
    confirmReplace,
  };
}

export type TurnControls = ReturnType<typeof useTurnControls>;
