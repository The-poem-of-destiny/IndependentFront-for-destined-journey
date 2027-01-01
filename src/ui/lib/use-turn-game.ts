import { computed, onMounted, onUnmounted, ref, shallowRef, watch } from 'vue';
import { summarizeBranch, type SummaryMode } from '@engine/turn/preset-journal';
import {
  activeRole,
  floorWorkshopSelection,
  missingWorkshopEntries,
  scopedCardPrompt,
} from '@engine/turn/creation';
import { FloorStore, type FloorDraft, type JournalEntry } from '@engine/turn/floor-store';
import { exportFloorBackup, importFloorBackup } from '@engine/turn/floor-backup';
import type { ReplayRules } from '@engine/turn/replay';
import type { TurnVisualProfile } from '@engine/turn/visual-profile';
import { storyPreview } from '@engine/turn/settle';
import { floorBattle } from '@engine/turn/combat/checkpoint';
import type { BattleCommand } from '@engine/turn/combat/battle';
import { row } from '@engine/turn/actions/shared';
import { giftInput, type GiftIntent } from '@engine/turn/gift';
import type { TurnGenerationMode } from '@engine/turn/presets';
import {
  TurnSession,
  type TurnView,
  type TurnStage,
  type TurnOutcome,
  type TurnMode,
} from '@engine/turn/session';
import { TransportError } from '@engine/turn/transport';
import type { EditDraft } from '@engine/turn/actions';
import { useApiSourceStore } from '../stores/api-source-store';
import { useSettingsStore } from '../stores/settings-store';
import { useUIStore } from '../stores/ui-store';
import { buildApiEndpoints } from './endpoint-resolver';
import { TURN_LIST } from './turn-route';
import {
  acquireSaveTabLock,
  SAVE_TAB_LOCKED_MESSAGE,
  type SaveTabLockHandle,
} from './save-tab-lock';
import { loadReferenceRules } from './turn-rules';
import {
  getActivePackPayload,
  isProtectedContentInstalled,
  subscribePackRuntime,
} from '@engine/content/pack-runtime';
import { createImagePromptClient, createTurnClient } from './turn-client';
import { resolveArchivedTurnPreset, resolveTurnPreset } from './turn-presets';
import { floorSupplements } from './floor-supplements';
import {
  emitPluginTurnSignal,
  waitForFloorPlugins,
  whenPluginWritesSettled,
} from './plugin-run-signals';
import { recordFloorTurnEnd } from './playtest-client';
import { useContentStore } from '../stores/content-store';
import { useWorkshopStore } from '../stores/workshop-store';
import { isWebPreviewLocked } from './web-preview-lock';

type Directory = Awaited<ReturnType<FloorStore['list']>>;
const labels: Record<TurnStage, string> = {
  prepare: '正在组装原卡提示',
  generate: '正在生成',
  settle: '正在核对变量',
  save: '正在保存',
};

export function useTurnGame() {
  const ui = useUIStore();
  const settings = useSettingsStore();
  const sources = useApiSourceStore();
  const store = new FloorStore();
  const rules = shallowRef<ReplayRules>();
  let engine: TurnSession | undefined;
  const compatible = (id?: string) =>
    !!id &&
    !!rules.value &&
    (id === rules.value.contentId || !!rules.value.compatibleIds?.includes(id));
  const question = ref('');
  const answer = ref('');
  const journal = shallowRef<JournalEntry[]>([]);
  const summaryEnabled = ref(false);
  const view = shallowRef<TurnView>();
  type SummaryJob = { current: TurnView; client: Awaited<ReturnType<typeof clientFor>> };
  const background = shallowRef<{ current: TurnView; controller: AbortController }>();
  let queued: SummaryJob | undefined;
  function onBranch(origin: TurnView, current = view.value) {
    return (
      current?.floor.saveId === origin.floor.saveId &&
      current.history.some((row) => row.id === origin.floor.id)
    );
  }
  const summarizing = computed(() => !!background.value && onBranch(background.value.current));
  function stopSummary() {
    queued = undefined;
    background.value?.controller.abort();
  }
  const draft = shallowRef<FloorDraft>();
  const persisted = ref(true);
  const busy = ref(false);
  const stage = ref<TurnStage>();
  const error = ref('');
  const notice = ref('');
  const input = ref('');
  const gift = shallowRef<GiftIntent>();
  const generationMode = computed<TurnGenerationMode>(() =>
    view.value?.floor.data.runtime.generationMode === 'direct_cached' ? 'direct_cached' : 'direct',
  );
  watch(
    input,
    () => {
      gift.value = undefined;
    },
    { flush: 'sync' },
  );
  const correction = ref('');
  const draftProfiles = shallowRef<Record<string, TurnVisualProfile>>();
  const draftParentId = ref<string>();
  const preview = ref('');
  const generatedFloorId = ref('');
  const interactiveProgression = ref(false);
  const mediaSaveId = ref('');
  const selection = ref(ui.turnEndpointId || '');
  watch(selection, (value) => {
    if (ui.currentView === 'turn') ui.turnEndpointId = value;
  });
  watch(
    () => ui.turnEndpointId,
    (value) => {
      const next = value || '';
      if (selection.value !== next) selection.value = next;
    },
  );
  const directory = shallowRef<Directory>([]);
  const library = ref(ui.turnSaveId === TURN_LIST);
  const endpoints = computed(() => buildApiEndpoints(settings.settings.apiPool));
  const active = computed(() => view.value?.floor);
  const currentBattle = computed(() => floorBattle(active.value?.data));
  const battleEnabled = computed(
    () => settings.settings.floorCombatMode === 'independent' || !!currentBattle.value,
  );
  const hostingBattle = ref(false);
  const status = computed(() => (stage.value ? labels[stage.value] : ''));
  const canCancel = computed(() => stage.value === 'prepare' || stage.value === 'generate');
  const stale = computed(
    () =>
      draft.value &&
      (draft.value.expected.headId !== view.value?.head.headId ||
        draft.value.expected.revision !== view.value?.head.revision),
  );
  const unsaved = computed(() => !!draft.value && !persisted.value);
  const blocked = computed(
    () =>
      busy.value ||
      unsaved.value ||
      (!!draft.value && !stale.value) ||
      (!!currentBattle.value && currentBattle.value.phase !== 'pending'),
  );
  let controller: AbortController | undefined;
  const sideJobs = new Set<AbortController>();
  let disposed = false;
  let tab: { saveId: string; lock: SaveTabLockHandle } | undefined;
  let activePack = getActivePackPayload();
  let protectedPack = isProtectedContentInstalled();
  const packIssue = ref('');
  const unsubscribe = subscribePackRuntime(() => {
    const latest = getActivePackPayload();
    const protectedNow = isProtectedContentInstalled();
    if (latest === activePack && protectedPack === protectedNow) return;
    activePack = latest;
    protectedPack = protectedNow;
    if (!rules.value) return;
    controller?.abort();
    stopSummary();
    journal.value = [];
    answer.value = '';
    summaryEnabled.value = false;
    rules.value = undefined;
    engine = undefined;
    packIssue.value = '内容包已切换或锁定，请重新读取后继续。';
  });

  async function requireRules() {
    const current = rules.value;
    if (isProtectedContentInstalled() && !(await useContentStore().ensurePackLeaseActive()))
      throw new Error('请先解锁当前内容包');
    if (!current || current !== rules.value || disposed)
      throw new Error('请重新读取原卡资料后继续');
    return current;
  }

  async function guard(action: () => Promise<void>, strict = false) {
    if (busy.value || disposed) {
      if (strict) throw new Error('当前操作尚未结束或已离开存档');
      return;
    }
    error.value = '';
    notice.value = '';
    busy.value = true;
    try {
      await action();
    } catch (e) {
      error.value = e instanceof Error ? e.message : '操作失败';
      if (strict) throw e;
    } finally {
      stage.value = undefined;
      preview.value = '';
      draftProfiles.value = undefined;
      draftParentId.value = undefined;
      controller = undefined;
      busy.value = false;
      if (disposed && !background.value) store.close();
    }
  }

  function showDraft(value: FloorDraft | undefined, saved = true) {
    draft.value = value;
    persisted.value = saved;
    correction.value = value?.raw ?? '';
  }

  // 包括另一标签页切出再切回同一楼的情形。保留失败回复，只清掉已脱离父楼的行动。
  function showBranch(next: TurnView, preserveInput = false) {
    const old = view.value;
    if (
      !old ||
      old.floor.saveId !== next.floor.saveId ||
      old.head.headId !== next.head.headId ||
      old.head.revision !== next.head.revision
    ) {
      if (!preserveInput) {
        input.value = '';
        gift.value = undefined;
      }
      question.value = '';
      answer.value = '';
      if (queued && !onBranch(queued.current, next)) queued = undefined;
      // 已发送的任务由原楼和租约收尾。推进时保留父链记录，切换分支时清空旧面板。
      if (!old || !onBranch(old, next)) {
        journal.value = [];
        notice.value = '';
      } else if (old.floor.id === next.floor.id) journal.value = [];
    }
    view.value = next;
  }

  async function read(saveId: string, choose = false) {
    if (tab?.saveId === saveId) return loadBranch(saveId, choose);
    const lock = await acquireSaveTabLock(saveId);
    if (!lock) throw new Error(SAVE_TAB_LOCKED_MESSAGE);
    try {
      // 新档读完再释放原档。目标档不兼容或加载中离开时不能遗留锁。
      if (disposed) return;
      await loadBranch(saveId, choose);
      if (disposed) return;
      tab?.lock.release();
      tab = { saveId, lock };
    } finally {
      if (tab?.lock !== lock) lock.release();
    }
  }

  async function loadBranch(saveId: string, choose: boolean) {
    const [next, pending] = await Promise.all([store.branch(saveId), store.readDraft(saveId)]);
    if (!next || !rules.value || !compatible(next.floor.data.contentId))
      throw new Error('此存档需要原来的卡片和规则版本');
    if (disposed) return;
    if (
      !engine ||
      active.value?.saveId !== saveId ||
      active.value.data.contentId !== next.floor.data.contentId
    )
      engine = new TurnSession(store, { ...rules.value, contentId: next.floor.data.contentId });
    showBranch(
      next,
      !choose &&
        active.value?.saveId === saveId &&
        (next.floor.parentId === active.value.id || next.floor.id === active.value.id),
    );
    ui.turnSaveId = saveId;
    showDraft(pending);
    library.value = false;
    if (choose || (pending && !stale.value)) {
      const related = stale.value ? undefined : pending;
      const opening =
        !floorBattle(next.floor.data) && next.history[0]?.data.creation?.openingPrompt;
      input.value =
        related?.input ?? (opening && !next.history.some((m) => m.kind === 'story') ? opening : '');
      const binding =
        row(row(related?.runtime?.request).sampling).endpointId ??
        next.floor.data.runtime.endpointId;
      selection.value = typeof binding === 'string' ? binding : '';
    }
    const creation = next.history[0]?.data.creation;
    if (creation && floorWorkshopSelection(creation, next.notes).length > 0) {
      // 仅在存档实际启用工坊条目时做非阻塞缺失检查，绝不拉长 read() 的 busy 窗口。
      void (async () => {
        try {
          const workshop = useWorkshopStore();
          await workshop.init();
          if (disposed || view.value?.floor.saveId !== saveId) return;
          const installedIds = new Set(workshop.projects.map((project) => project.id));
          const missing = missingWorkshopEntries(creation, next.notes, installedIds);
          if (missing.missingCore || missing.missingEntries.length) {
            const parts: string[] = [];
            if (missing.missingCore) parts.push(`命定核心「${missing.missingCore.name}」`);
            const others = missing.missingEntries
              .filter((entry) => entry.uid !== missing.missingCore?.uid)
              .map((entry) => entry.name || entry.uid);
            if (others.length) parts.push(`工坊扩展「${others.join('、')}」`);
            notice.value = `本存档启用了本机未安装的创意工坊内容（${parts.join('，')}）。存档引用已保留，请先到创意工坊安装后再继续，或按现状游玩。`;
          }
        } catch {
          // 工坊库或 Pinia 不可用时不阻塞读档
        }
      })();
    }
  }

  async function list() {
    directory.value = (await store.list()).filter((d) => !d.saveId.startsWith('lab-')).reverse();
    library.value = true;
  }
  async function finish(saveId: string, result: TurnOutcome, clearInput = false) {
    if (result.status === 'cancelled') {
      notice.value = '已取消，当前楼层未改变';
    } else if (result.status === 'draft') {
      showDraft(result.draft, result.persisted);
      if (!result.persisted) {
        // 另一标签页已提交时，刷新当前指针，仍保留本页未落盘的回复供复制。
        const live = await store.branch(saveId);
        if (live && !disposed) showBranch(live);
      }
    } else {
      // 事务成功后才发布新快照。读取失败也绝不重复提交或重新请求。
      showDraft(undefined);
      if (clearInput) input.value = '';
      try {
        await read(saveId);
      } catch {
        throw new Error('已保存，但未能读取新楼层，请重新读取存档');
      }
    }
  }

  async function prepareApiSources() {
    const migration = await settings.initApiSecrets();
    if (migration.status === 'failed') throw new Error('请先在设置中完成 API 密钥迁移');
    await sources.initialize();
  }

  /** 发包期间复用同一存档锁和取消信号，每次交还控制权都从已接纳的楼层继续。 */
  async function playBattle(command: BattleCommand) {
    await guard(async () => {
      if (!view.value || !engine || !battleEnabled.value)
        throw new Error('请先启用独立战斗并打开存档');
      if (unsaved.value || (draft.value && !stale.value)) throw new Error('请先处理当前草稿');
      const session = engine;
      const { saveId } = view.value.floor;
      const endpointId = selection.value;
      const rulesAtStart = await requireRules();
      const job = new AbortController();
      controller = job;
      hostingBattle.value = true;
      const ensureCurrent = async () => {
        const latest = await requireRules();
        if (
          job.signal.aborted ||
          latest !== rulesAtStart ||
          session !== engine ||
          active.value?.saveId !== saveId ||
          selection.value !== endpointId
        )
          throw new Error('战斗已停止');
      };
      try {
        await whenPluginWritesSettled();
        await ensureCurrent();
        const options = { ensureCurrent, endpointId, signal: job.signal };
        if (command.kind === 'confirm') {
          await session.battle(saveId, view.value.head, command, undefined, options);
          await read(saveId);
          return;
        }
        await prepareApiSources();
        const { createFloorCombatHost } = await import('./floor-combat-host');
        await ensureCurrent();
        const host = await createFloorCombatHost({
          saveId,
          ...options,
          apiPool: settings.settings.apiPool,
          context: rulesAtStart.prompt?.context,
        });
        let step: BattleCommand = command;
        // 全员受控、持续召唤等情形不能无限消耗请求。暂停后仍可由玩家手动继续。
        for (let count = 0; count < 12; count++) {
          await ensureCurrent();
          await session.battle(saveId, view.value.head, step, host, options);
          if (disposed || session !== engine) return;
          await read(saveId);
          if (step.kind === 'start') {
            input.value = '';
            gift.value = undefined;
          }
          const battle = currentBattle.value;
          if (
            !battle ||
            battle.phase !== 'active' ||
            battle.state.meta.pendingPlayerUnit ||
            job.signal.aborted
          )
            return;
          step = { kind: 'resume' };
        }
        notice.value = '已暂停连续行动，请查看战况后继续。';
      } catch (e) {
        if (!job.signal.aborted) throw e;
      } finally {
        hostingBattle.value = false;
      }
    }, true);
  }

  async function clientFor(
    saveId: string,
    reuse: boolean,
    discussion = false,
    legacySource = false,
    saved?: import('@engine/turn/preset-config').PresetPatch,
    archived = false,
  ) {
    await prepareApiSources();
    const client = createTurnClient(settings.settings.apiPool, selection.value, legacySource);
    if (rules.value?.presetFromPack) {
      if (reuse) {
        if (!(await useContentStore().ensurePackLeaseActive()))
          throw new Error('请先解锁当前内容包');
      } else {
        if (!rules.value.prompt) throw new Error('未加载原卡提示');
        const base = scopedCardPrompt(
          rules.value.prompt,
          activeRole(view.value?.history[0]?.data.creation, active.value?.data.runtime.meta),
        );
        client.preset =
          archived && saved
            ? await resolveArchivedTurnPreset(base, client.model, saved)
            : await resolveTurnPreset(base, saveId, client.model, discussion, saved);
      }
    }
    const prompt = client.preset?.prompt ?? rules.value?.prompt;
    if (prompt) client.supplements = floorSupplements(prompt);
    return client;
  }

  let journalRead = 0;
  async function refreshJournal(origin = view.value) {
    const source = rules.value;
    if (!source || !origin) return;
    const readId = ++journalRead;
    while (!disposed && view.value && onBranch(origin) && source === rules.value) {
      const current = view.value;
      const records = await store.journal(
        current.floor.saveId,
        current.history.map((h) => h.id),
      );
      if (disposed || source !== rules.value || readId !== journalRead) return;
      // 读取期间又推进了一楼时，按最新父链重读，不能让旧的待完成记录留在面板上。
      if (current.head !== view.value?.head) continue;
      journal.value = records;
      return records;
    }
  }
  const openJournal = () =>
    guard(async () => {
      summaryEnabled.value = false;
      if (!view.value) return;
      await refreshJournal();
      if (!rules.value?.presetFromPack || !rules.value.prompt) return;
      const name =
        endpoints.value.find((e) => e.id === selection.value)?.defaultModel ??
        endpoints.value[0]?.defaultModel ??
        '';
      const base = scopedCardPrompt(
        rules.value.prompt,
        activeRole(view.value.history[0]?.data.creation, active.value?.data.runtime.meta),
      );
      const preset = await resolveTurnPreset(base, view.value.floor.saveId, name);
      summaryEnabled.value = !!preset.prompt.plugin?.background;
    });
  function saveJournalEntry(entry: JournalEntry, remove = false) {
    return guard(async () => {
      if (!view.value || entry.saveId !== view.value.floor.saveId) return;
      await requireRules();
      if (remove) await store.removeJournal(entry.saveId, entry.id, view.value.head, entry);
      else await store.putJournal({ ...entry, hidden: !entry.hidden }, view.value.head, entry);
      answer.value = '';
      await refreshJournal();
    });
  }
  function editSummary(entry: JournalEntry, text: string) {
    return guard(async () => {
      if (!view.value || entry.saveId !== view.value.floor.saveId) return;
      await requireRules();
      await store.editSummary(entry, text, view.value.head);
      await refreshJournal();
    });
  }
  function setJournalVisibility(entries: JournalEntry[], hidden: boolean) {
    return guard(async () => {
      if (
        !view.value ||
        !entries.length ||
        entries.some((e) => e.saveId !== view.value?.floor.saveId)
      )
        return;
      await requireRules();
      await store.setJournalVisibility(entries, hidden, view.value.head);
      answer.value = '';
      await refreshJournal();
    });
  }
  async function automaticSummary(
    current: TurnView,
    client: Awaited<ReturnType<typeof clientFor>>,
  ) {
    if (disposed || !rules.value) return;
    if (!client.preset?.prompt.plugin?.background) {
      queued = undefined;
      return;
    }
    if (background.value) {
      // 新剧情只保留最新一次触发。前一个任务落库后，预设再按已覆盖范围规划。
      queued = { current, client };
      return;
    }
    const job = new AbortController();
    const source = rules.value;
    const pluginId = client.preset.prompt.plugin.definition.id;
    background.value = { current, controller: job };
    const visible = () => !disposed && source === rules.value && onBranch(current);
    let message = '';
    try {
      const completed = await summarizeBranch(
        store,
        current,
        client,
        job.signal,
        undefined,
        undefined,
        source.creationEntries,
        visible,
      );
      if (completed) message = '本分支总结已更新，可在场外讨论中查看。';
    } catch (e) {
      if (!job.signal.aborted)
        message = '剧情已保存。' + (e instanceof Error ? e.message : '后台总结未完成');
    } finally {
      if (visible()) {
        const records = await refreshJournal(current).catch(() => undefined);
        const problem = records?.find(
          (entry) =>
            entry.pluginId === pluginId &&
            entry.kind !== 'discussion' &&
            (entry.status === 'failed' || entry.status === 'pending'),
        );
        if (problem)
          message = (problem.error || '上一次总结尚未完成') + '。可在场外讨论 → 总结中重试或删除。';
        if (visible() && message) notice.value = message;
      }
      background.value = undefined;
      const next = queued;
      queued = undefined;
      if (next && onBranch(next.current)) void automaticSummary(next.current, next.client);
      if (disposed && !busy.value) store.close();
    }
  }
  function summarize(kind?: SummaryMode, retry?: JournalEntry) {
    return guard(async () => {
      const current = view.value;
      if (!current || disposed || summarizing.value || unsaved.value) return;
      controller = new AbortController();
      const signal = controller.signal;
      stage.value = 'prepare';
      const client = await clientFor(current.floor.saveId, false);
      if (signal.aborted) return;
      stage.value = 'generate';
      try {
        await summarizeBranch(
          store,
          current,
          client,
          signal,
          kind,
          retry,
          rules.value?.creationEntries,
        );
      } finally {
        await refreshJournal();
      }
    });
  }

  const discuss = () =>
    guard(async () => {
      if (!view.value || !engine || unsaved.value || !question.value.trim()) return;
      const { head, floor } = view.value;
      controller = new AbortController();
      const signal = controller.signal;
      stage.value = 'prepare';
      answer.value = '';
      try {
        const client = await clientFor(floor.saveId, false, true);
        if (signal.aborted) return;
        const text = await engine.discuss({
          saveId: floor.saveId,
          expected: head,
          client,
          input: question.value,
          mode: 'next',
          signal,
          onStage: (s) => {
            stage.value = s;
          },
        });
        if (!signal.aborted) {
          answer.value = text || '未返回可显示的讨论正文。';
          await refreshJournal();
        }
      } catch (e) {
        if (!signal.aborted) throw e;
      }
    });

  const generate = async (mode: TurnMode, retry = false) => {
    let postSignal: { type: 'turn.end' | 'turn.failed'; saveId: string } | undefined;
    await guard(async () => {
      generatedFloorId.value = '';
      if (!view.value || !engine) return;
      const { floor, head } = view.value;
      const previous = retry ? draft.value : undefined;
      const action = input.value;
      const offer = previous ? (previous.runtime?.gift as GiftIntent | undefined) : gift.value;
      if (retry && !previous) return;
      if (unsaved.value && !retry) return;
      if (draft.value && !stale.value && !retry) return;
      controller = new AbortController();
      const signal = controller.signal;
      stage.value = 'prepare';
      const resuming = mode === 'resample';
      const snapshot = row((previous?.runtime ?? floor.data.runtime).presetSnapshot);
      const needsPreset = snapshot.protected === true || typeof snapshot.pluginId === 'string';
      const saved =
        resuming && needsPreset
          ? (snapshot.patch as import('@engine/turn/preset-config').PresetPatch)
          : undefined;
      const legacy =
        resuming && row((previous?.runtime ?? floor.data.runtime).request).legacySource !== false;
      const client = await clientFor(
        floor.saveId,
        resuming && !needsPreset,
        false,
        legacy,
        saved,
        resuming && snapshot.protected !== true,
      );
      if (signal.aborted) return;
      // 正文演出和分节使用同一份请求快照，重抽沿用原请求的条目。
      const enabled = resuming ? snapshot.enabled : client.preset?.snapshot.enabled;
      interactiveProgression.value = Array.isArray(enabled) && enabled.includes('beat');
      if (
        Array.isArray(view.value?.notes?.enabledPluginIds) &&
        view.value.notes.enabledPluginIds.length
      )
        await waitForFloorPlugins(floor.saveId);
      await whenPluginWritesSettled();
      if (signal.aborted || !engine || disposed) return;
      const startedAt = Date.now();
      const parentHistoryLen = view.value?.history.length ?? 1;
      // 回合落盘和预览收起可能相隔一帧。预览一直从本次请求的父楼起读。
      draftParentId.value =
        previous?.parent ?? (mode === 'next' ? floor.id : (floor.parentId ?? undefined));
      emitPluginTurnSignal({ type: 'turn.start', saveId: floor.saveId });
      let savedTurn = false;
      let outcome: TurnOutcome | undefined;
      let thrownError: unknown;
      try {
        const result = await engine.generate({
          saveId: floor.saveId,
          expected: head,
          client,
          input: action,
          ...(!resuming && offer ? { gift: offer } : {}),
          mode,
          signal,
          retry: previous,
          onStage: (value) => {
            stage.value = value;
          },
          onVisualProfiles: (profiles) => {
            if (!signal.aborted && !disposed) draftProfiles.value = profiles;
          },
          onText: (text) => {
            const snapshot = row((previous?.runtime ?? floor.data.runtime).presetSnapshot);
            preview.value = storyPreview(
              text,
              !!client.preset?.snapshot.requireBody || (resuming && snapshot.requireBody === true),
            );
          },
        });
        outcome = result;
        await finish(
          floor.saveId,
          result,
          mode !== 'resample' && (!previous || previous.input === input.value.trim()),
        );
        if (result.status === 'saved' && view.value?.floor.id === result.id && !signal.aborted) {
          generatedFloorId.value = result.id;
          savedTurn = true;
          void automaticSummary(view.value, client);
        }
      } catch (err) {
        thrownError = err;
        throw err;
      } finally {
        postSignal = {
          type: savedTurn ? 'turn.end' : 'turn.failed',
          saveId: floor.saveId,
        };
        const status: 'completed' | 'failed' | 'cancelled' = savedTurn
          ? 'completed'
          : signal.aborted || outcome?.status === 'cancelled'
            ? 'cancelled'
            : 'failed';
        const turnIndex = savedTurn
          ? Math.max(0, (view.value?.history.length ?? parentHistoryLen + 1) - 1)
          : Math.max(
              0,
              mode === 'rebuild' || mode === 'resample' ? parentHistoryLen - 1 : parentHistoryLen,
            );
        const metrics = savedTurn
          ? row(view.value?.floor.data.runtime.metrics)
          : outcome?.status === 'draft'
            ? row(outcome.draft.runtime?.metrics)
            : thrownError instanceof TransportError && thrownError.metrics
              ? thrownError.metrics
              : undefined;
        const errText =
          outcome?.status === 'draft'
            ? outcome.draft.error
            : thrownError instanceof Error
              ? thrownError.message
              : thrownError !== undefined
                ? String(thrownError)
                : undefined;
        void recordFloorTurnEnd(
          {
            turn: turnIndex,
            status,
            durationMs: Math.max(0, Date.now() - startedAt),
            protocol: client.provider,
            model: client.model,
            metrics,
            error: errText,
          },
          floor.saveId,
        );
      }
    });
    // 必须在 guard 复位 busy = false 之后触发，确保插件 on('turn.end'/'turn.failed') 回调写入不撞 BUSY。
    if (postSignal) emitPluginTurnSignal(postSignal);
  };

  function stageGift(intent: GiftIntent) {
    if (!active.value || blocked.value) return;
    const action = giftInput(intent);
    if (!action) {
      error.value = '请选择物品和接收人，赠礼数量须大于 0。';
      return;
    }
    input.value = action;
    gift.value = { ...intent };
    error.value = '';
  }
  async function resolveRuntimePlugin(
    runtime: Record<string, unknown> | undefined,
    saveId: string,
  ): Promise<import('@engine/turn/prompt/types').PromptPlugin | undefined> {
    const snapshot = row(runtime?.presetSnapshot);
    const pluginId = typeof snapshot.pluginId === 'string' ? snapshot.pluginId : '';
    const patch = snapshot.patch as import('@engine/turn/preset-config').PresetPatch | undefined;
    if (!pluginId || !patch || typeof patch !== 'object') return undefined;
    const base = rules.value?.prompt;
    if (!base) return undefined;
    const model = typeof snapshot.model === 'string' ? snapshot.model : '';
    try {
      const resolved = await resolveTurnPreset(base, saveId, model, false, patch);
      if (resolved.prompt.plugin?.definition.id === pluginId) return resolved.prompt.plugin;
    } catch {
      // 忽略并尝试历史归档预设解析（含非受保护态下个人导入带插件预设）
    }
    try {
      const archived = await resolveArchivedTurnPreset(base, model, patch);
      if (archived?.prompt.plugin?.definition.id === pluginId) return archived.prompt.plugin;
    } catch {
      // 无可用插件时交由 session.refreshPluginReport 兜底
    }
    return undefined;
  }

  const editReply = (raw: string) =>
    writeFloor(async ({ floor, head }, session) => {
      const plugin = await resolveRuntimePlugin(floor.data.runtime, floor.saveId);
      await session.editReply(floor.saveId, head, raw, plugin);
      await read(floor.saveId);
    }, false);

  const recalculate = () =>
    writeFloor(async ({ floor, head }, session) => {
      stage.value = 'settle';
      const plugin = await resolveRuntimePlugin(floor.data.runtime, floor.saveId);
      await session.recalculate(floor.saveId, head, plugin);
      await read(floor.saveId);
      notice.value = '变量已更新';
    }, false);

  function writeFloor(
    task: (current: TurnView, session: TurnSession) => Promise<void>,
    strict: boolean,
  ) {
    return guard(async () => {
      const current = view.value;
      if (!current || !engine || unsaved.value || (draft.value && !stale.value)) {
        if (strict) throw new Error('请先处理当前草稿或重新读取存档');
        return;
      }
      await requireRules();
      if (!engine || current.head !== view.value?.head)
        throw new Error('当前楼层已变化，请重新操作');
      stage.value = 'save';
      await task(current, engine);
    }, strict);
  }
  const edit = (
    label: string,
    change: (draft: EditDraft) => void,
    editSeed?: number,
    source?: 'workshop',
  ) =>
    writeFloor(async ({ floor, head }, session) => {
      if (await session.edit(floor.saveId, head, label, change, editSeed, source))
        await read(floor.saveId);
    }, true);

  async function annotate(change: (notes: Record<string, unknown>) => void) {
    const current = view.value;
    if (!current) throw new Error('当前没有存档');
    await requireRules();
    const notes = await store.annotate(current.floor.saveId, current.head, change);
    if (!disposed && view.value?.floor.saveId === current.floor.saveId) {
      view.value = { ...view.value, notes };
    }
  }

  const readFloor = async (id: string) => {
    const saveId = active.value?.saveId;
    if (!saveId) return;
    await requireRules();
    const result = await store.floor(saveId, id);
    return !disposed && saveId === active.value?.saveId ? result : undefined;
  };

  // 插画提示词只用图像设置里指定的模型和采样参数，切换存档或内容包后丢弃结果。
  async function askImagePrompt(system: string, text: string, signal?: AbortSignal) {
    const floor = active.value;
    if (!floor) throw new Error('当前没有存档');
    const job = new AbortController();
    const abort = () => job.abort();
    if (signal?.aborted) abort();
    signal?.addEventListener('abort', abort, { once: true });
    sideJobs.add(job);
    try {
      const current = await requireRules();
      const ensure = () => {
        job.signal.throwIfAborted();
        if (disposed || active.value?.saveId !== floor.saveId || rules.value !== current)
          throw new Error('存档或内容包已切换，本次结果已丢弃');
      };
      ensure();
      await prepareApiSources();
      ensure();
      const client = createImagePromptClient(
        settings.settings,
        settings.projectAgentDefaults?.agents,
      );
      const result = await client.transport(
        {
          model: client.model,
          provider: client.provider,
          sampling: client.sampling,
          ...(current.prompt?.stream === false ? { stream: false } : {}),
          messages: [
            { role: 'system', content: system },
            { role: 'user', content: text },
          ],
        },
        job.signal,
        () => {},
        ensure,
      );
      ensure();
      if (!result.raw.trim()) throw new Error('模型返回了空文本');
      return result.raw.trim();
    } finally {
      signal?.removeEventListener('abort', abort);
      sideJobs.delete(job);
    }
  }

  const checkout = async (target: string, strict = false) => {
    let restoredSaveId: string | undefined;
    await writeFloor(async ({ floor, head }) => {
      if (!target || target === head.headId) return;
      generatedFloorId.value = '';
      await store.checkout(floor.saveId, head, target);
      await read(floor.saveId, true);
      restoredSaveId = floor.saveId;
    }, strict);
    // 必须在 guard 复位 busy = false 之后发 timeline.restored，避免插件回调写操作误报 BUSY。
    if (restoredSaveId) {
      emitPluginTurnSignal({ type: 'timeline.restored', saveId: restoredSaveId });
    }
  };

  const recover = async (completePartial = false) => {
    let postSignal: { type: 'turn.end' | 'turn.failed'; saveId: string } | undefined;
    await guard(async () => {
      if (!draft.value || !active.value || !engine || stale.value) return;
      await requireRules();
      if (!engine || !draft.value || !active.value) return;
      const saveId = active.value.saveId;
      const current = draft.value;
      if (
        Array.isArray(view.value?.notes?.enabledPluginIds) &&
        view.value.notes.enabledPluginIds.length
      )
        await waitForFloorPlugins(saveId);
      await whenPluginWritesSettled();
      if (!engine || disposed || draft.value !== current) return;
      emitPluginTurnSignal({ type: 'turn.start', saveId });
      let savedTurn = false;
      try {
        stage.value = 'save';
        const plugin = current.data
          ? undefined
          : await resolveRuntimePlugin(current.runtime, saveId);
        const result = current.data
          ? await engine.commit(saveId, current)
          : await engine.repair(saveId, current, correction.value, { completePartial, plugin });
        await finish(saveId, result, !!current.input && current.input === input.value.trim());
        if (result.status === 'saved' && view.value?.floor.id === result.id) {
          generatedFloorId.value = result.id;
          savedTurn = true;
        }
      } finally {
        postSignal = { type: savedTurn ? 'turn.end' : 'turn.failed', saveId };
      }
    });
    if (postSignal) emitPluginTurnSignal(postSignal);
  };

  const discard = () =>
    guard(async () => {
      if (!draft.value || !active.value) return;
      const original = stale.value ? '' : draft.value.input;
      const originalGift = stale.value
        ? undefined
        : (draft.value.runtime?.gift as GiftIntent | undefined);
      if (persisted.value) {
        await store.discardDraft(active.value.saveId, draft.value.id);
        showDraft(await store.readDraft(active.value.saveId));
      } else {
        // 只丢弃此页未写入的回复。其他标签页或重试前的草稿仍归原存档所有。
        showDraft(undefined);
        showDraft(await store.readDraft(active.value.saveId));
      }
      if (original && !draft.value) {
        input.value = original;
        gift.value = originalGift;
      }
    });

  function downloadJson(text: string, prefix: string) {
    const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = prefix + Date.now() + '.json';
    try {
      link.click();
    } finally {
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
  }

  const backup = (saveId: string) =>
    guard(async () => {
      downloadJson(await exportFloorBackup(store, saveId), 'pod-if-card-');
    });

  const exportDiagnostics = () =>
    guard(async () => {
      if (!settings.settings.developerMode || !view.value) return;
      const { floor, head } = view.value;
      const report = await store.diagnostics(floor.saveId, head);
      if (!disposed && settings.settings.developerMode)
        downloadJson(JSON.stringify(report, null, 2), 'pod-if-diagnostics-');
    });

  const restore = (file: File) =>
    guard(async () => {
      const id = await importFloorBackup(store, await file.text());
      await list();
      if (!compatible(directory.value.find((r) => r.saveId === id)?.contentId))
        throw new Error('备份已单独保存，请用匹配的原卡版本打开');
      await read(id, true);
      notice.value = '已打开恢复档。请在预设助手中查看本档当前设置，或应用已保存的方案。';
    });

  const refresh = () =>
    guard(async () => {
      if (!rules.value) {
        await initialize();
        return;
      }
      if (active.value && unsaved.value) {
        const live = await store.branch(active.value.saveId);
        if (live) showBranch(live);
      } else if (active.value) await read(active.value.saveId);
      else if (ui.turnSaveId && ui.turnSaveId !== TURN_LIST) await read(ui.turnSaveId, true);
      else await list();
    });

  function beforeUnload(event: BeforeUnloadEvent) {
    if (unsaved.value || busy.value) {
      event.preventDefault();
      event.returnValue = '';
    }
  }
  async function initialize() {
    if (ui.turnSaveId === TURN_LIST || library.value) await list();
    // 云端未开门预览锁态下跳过内容包解锁强校验，避免进入列表页弹出红字报错。
    if (isWebPreviewLocked()) return;
    // 冷启动也要等本机内容包读完；此时内存里的授权标记不一定已经就绪。
    if (!(await useContentStore().ensurePackLeaseActive()))
      throw new Error('请先在内容包设置中解锁当前内容包。');
    const pack = getActivePackPayload();
    const loaded = await loadReferenceRules();
    if (disposed) return;
    if (pack !== getActivePackPayload()) throw new Error('内容包已切换或锁定，请重新读取');
    rules.value = loaded;
    packIssue.value = '';
    if (disposed || library.value) return;
    if (unsaved.value && active.value) {
      // 锁定期间未落盘的回复必须保留，只有玩家明确丢弃才能用数据库中的草稿替换。
      const live = await store.branch(active.value.saveId);
      if (!live || !rules.value || !compatible(live.floor.data.contentId)) {
        rules.value = undefined;
        throw new Error('存档已变化，请先复制保留本页未保存的回复。');
      }
      showBranch(live);
      engine = new TurnSession(store, { ...rules.value, contentId: live.floor.data.contentId });
      return;
    }
    // 原地重新解锁时仍在同一档，保留未发送的行动及连接。
    if (ui.turnSaveId) await read(ui.turnSaveId, active.value?.saveId !== ui.turnSaveId);
    else await list();
  }
  onMounted(() => {
    window.addEventListener('beforeunload', beforeUnload);
    const openingId = ui.turnOpeningId;
    ui.turnOpeningId = undefined;
    void guard(initialize).then(() => {
      if (
        !disposed &&
        openingId &&
        active.value?.saveId === openingId &&
        active.value.data.creation &&
        !draft.value &&
        !error.value &&
        input.value.trim()
      )
        return generate('next');
    });
  });
  onUnmounted(() => {
    unsubscribe();
    disposed = true;
    tab?.lock.release();
    tab = undefined;
    for (const job of sideJobs) job.abort();
    window.removeEventListener('beforeunload', beforeUnload);
    if (canCancel.value || hostingBattle.value) controller?.abort();
    stopSummary();
    if (!busy.value && !background.value) store.close();
  });

  return {
    rules,
    currentBattle,
    battleEnabled,
    hostingBattle,
    playBattle,
    stopBattle: () => {
      if (hostingBattle.value) controller?.abort();
    },
    generatedFloorId,
    draftProfiles,
    draftParentId,
    interactiveProgression,
    mediaSaveId,
    compatible,
    question,
    answer,
    journal,
    summaryEnabled,
    summarizing,
    openJournal,
    refreshJournal,
    saveJournalEntry,
    editSummary,
    setJournalVisibility,
    summarize,
    cancelSummary: () => {
      if (summarizing.value) stopSummary();
    },
    discuss,
    view,
    active,
    draft,
    correction,
    stale,
    unsaved,
    blocked,
    busy,
    status,
    canCancel,
    error: computed(() => error.value || packIssue.value),
    clearError: () => {
      error.value = '';
    },
    notice,
    input,
    gift,
    stageGift,
    editReply,
    recalculate,
    generationMode,
    preview,
    selection,
    endpoints,
    library,
    directory,
    generate,
    edit,
    readFloor,
    annotate,
    askImagePrompt,
    checkout,
    recover,
    discard,
    backup,
    exportDiagnostics,
    restore,
    refresh,
    cancel: () => {
      if (canCancel.value) controller?.abort();
    },
    openLibrary: () => guard(list),
    refreshDirectory: () => guard(list),
    resume: (id: string) => guard(() => read(id, true)),
  };
}
