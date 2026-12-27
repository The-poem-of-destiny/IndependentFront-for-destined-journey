<script setup lang="ts">
import { GENERATION_MODE_LABELS, resolveGenerationMode } from '@engine/story/generation-mode';
import { computed, nextTick, proxyRefs, ref, shallowRef, watch } from 'vue';
import { FloorStore } from '@engine/turn/floor-store';
import { row } from '@engine/turn/actions/shared';
import { turnHero } from '@ui/lib/turn-overview';
import type { TurnControls } from '../../lib/use-turn-controls';
import { turnNarrativeText } from '../../lib/turn-narrative';
import { useNsfwText } from '../../composables/useNsfwText';
import TurnArchiveReader from '../game/TurnArchiveReader.vue';
import TurnSaveRemoval from '../game/TurnSaveRemoval.vue';
import FloorImageExport from './FloorImageExport.vue';
import type { FullBackup } from '@engine/persistence/database';
import type { SessionBackup } from '@engine/persistence/session-backup';
import { useGameStore } from '../../stores/game-store';
import { useSettingsStore } from '../../stores/settings-store';
import { useUIStore } from '../../stores/ui-store';
import { usePluginStore } from '../../stores/plugin-store';
import {
  buildSessionImportPluginNote,
  buildSessionImportWarnings,
} from '../../lib/session-import-messages';
import {
  decideStoryContextAdmission,
  isStoryContextV2Save,
} from '@engine/story/story-context-mode';
import { storyContextRejectionMessage } from '../../lib/story-context-admission';
import { turnCardEnabled } from '../../lib/turn-route';
import {
  FULL_IMPORT_LOCKED_MESSAGE,
  SAVE_DELETE_LOCKED_MESSAGE,
  findSavesLockedElsewhere,
  isSaveLockedElsewhere,
} from '../../lib/save-tab-lock';
import { findLatestSave } from '../home/latest-save';
import { isWebPreviewLocked, notifyWebPreviewClosed } from '../../lib/web-preview-lock';
import AppButton from './AppButton.vue';
import AppModal from './AppModal.vue';

/**
 * 首页与游戏菜单共用这个窗口。传入原卡会话时，目录和操作只使用该会话的楼层库。
 */
const props = defineProps<{ turn?: TurnControls }>();
const emit = defineEmits<{ closeTurn: [] }>();
const turn = props.turn && proxyRefs(props.turn);
const filter = useNsfwText();
const picker = ref<HTMLInputElement>();
const readerId = ref('');
const selectedTurnId = ref('');
const floorRemoval = ref<InstanceType<typeof TurnSaveRemoval>>();
const renaming = ref(false);
const selectedTurn = computed(() => {
  const rows = turn?.directory;
  return (
    rows?.find((item) => item.saveId === selectedTurnId.value) ??
    rows?.find((item) => item.saveId === turn?.active?.saveId) ??
    rows?.[0]
  );
});
const title = !turn && turnCardEnabled ? '旧档管理' : '存档管理';

function turnTitle(id: string, name?: string) {
  const stamp = /^card-(\d+)-/.exec(id)?.[1];
  const label = stamp
    ? new Date(Number(stamp)).toLocaleString('zh-CN')
    : '恢复档 · ' + id.slice(-8);
  return name ? filter(name) : label;
}

// 持久化的待修复回复会随存档继续保留，不属于需要确认放弃的临时输入。
async function canSwitch(reason: string) {
  if (!turn) return true;
  if (!turn.canLeave) return false;
  if (turn.draft && !turn.stale) return true;
  return !turn.input.trim() || (await turn.confirmReplace(reason));
}

const webPreviewLocked = computed(() => isWebPreviewLocked());

async function resumeTurn(saveId: string) {
  if (isWebPreviewLocked()) {
    notifyWebPreviewClosed();
    return;
  }
  if (!turn || turn.busy) return;
  if (turn.active?.saveId === saveId) return close();
  if (await canSwitch('即将切换到另一个存档。')) await turn.resume(saveId);
}

function newTurnGame() {
  if (isWebPreviewLocked()) {
    notifyWebPreviewClosed();
    return;
  }
  void turn?.newGame();
}

function openTurnImportPicker() {
  if (isWebPreviewLocked()) {
    notifyWebPreviewClosed();
    return;
  }
  picker.value?.click();
}

async function importTurn(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (isWebPreviewLocked()) {
    notifyWebPreviewClosed();
    return;
  }
  if (file && turn && (await canSwitch('导入后会打开恢复档。'))) await turn.restore(file);
}

const game = useGameStore();
const ui = useUIStore();
const cfg = useSettingsStore();

const savesLoaded = ref(false);
const selectedSaveId = ref<string | null>(null);
const selectedSave = computed(
  () => game.saves.find((save) => save.id === selectedSaveId.value) ?? null,
);
const latestSave = computed(() => findLatestSave(game.saves));
const selectedSaveData = ref<any>(null);
const saveManagerIntent = ref<'browse' | 'rename'>('browse');
const renamingSaveId = ref<string | null>(null);
const renameDraft = ref('');
const displayedId = computed(() => (turn ? selectedTurn.value?.saveId : selectedSaveId.value));
const directory = computed(() =>
  turn
    ? turn.directory.map((item) => ({
        id: item.saveId,
        name: turnTitle(item.saveId, item.name),
        characterName: filter(item.characterName),
        updatedAt: item.updatedAt,
        summary: turnNarrativeText(filter(item.text)).slice(0, 65),
        badge: turn.compatible(item.contentId) ? '' : '只读',
        playing: turn.active?.saveId === item.saveId,
        unavailable: !item.contentId,
        test: false,
      }))
    : game.saves.map((save) => ({
        id: save.id,
        name: save.name || '未命名存档',
        characterName: save.metadata?.characterName || '未知角色',
        updatedAt: save.updatedAt,
        summary: '第 ' + (save.metadata?.totalTurns ?? 0) + ' 回合',
        badge: GENERATION_MODE_LABELS[resolveGenerationMode(save)],
        playing: isPlayingSave(save.id),
        unavailable: false,
        test: isStoryContextV2Save(save),
      })),
);
const displayed = computed(() => directory.value.find((entry) => entry.id === displayedId.value));
const previewIssue = ref('');
const previewPending = ref(false);

function selectRow(saveId: string) {
  if (turn?.busy || renaming.value) return;
  if (renamingSaveId.value !== saveId) cancelRenameSave();
  if (turn) selectedTurnId.value = saveId;
  else selectedSaveId.value = saveId;
}

async function removeRow(saveId: string) {
  if (!turn) return deleteSave(saveId);
  cancelRenameSave();
  selectRow(saveId);
  await nextTick();
  if (selectedTurn.value?.saveId === saveId) await floorRemoval.value?.inspect();
}

// 只读取选中档的活动快照，切换时迟到的结果不得覆盖新预览。
watch(
  selectedTurn,
  async (entry, _, onCleanup) => {
    if (!turn) return;
    let cancelled = false;
    onCleanup(() => {
      cancelled = true;
    });
    selectedSaveData.value = null;
    previewIssue.value = '';
    previewPending.value = false;
    if (!entry?.head) return;
    previewPending.value = true;
    const store = new FloorStore();
    try {
      const floor = await store.floor(entry.saveId, entry.head.headId);
      if (cancelled) return;
      if (!floor) throw new Error('活动楼层已不存在，请刷新目录。');
      const hero = turnHero(floor.data, filter, entry.characterName);
      const world = row(floor.data.stat.世界);
      selectedSaveData.value = {
        ...hero,
        characterName: hero.name || filter(entry.characterName),
        location: filter(typeof world.地点 === 'string' ? world.地点 : ''),
      };
    } catch (error) {
      if (!cancelled) previewIssue.value = errText(error);
    } finally {
      store.close();
      if (!cancelled) previewPending.value = false;
    }
  },
  { immediate: true },
);
const saveManagerHint = computed(() => {
  if (turn) {
    if (turn.busy) return turn.status || '正在处理存档…';
    return '选择存档继续游玩，或从备份恢复全部分支。';
  }
  if (saveManagerIntent.value === 'rename') return '为选中的存档输入新名称并保存。';
  if (turnCardEnabled) return '这里只管理旧档。原卡存档可在首页继续游玩或恢复备份。';
  return '选择一个存档查看详情，或继续游戏。';
});

watch(selectedSaveId, async (id) => {
  if (!id) {
    selectedSaveData.value = null;
    return;
  }
  try {
    const { getSave, getCharacters, getSaveProfile } = await import('@engine/persistence/database');
    const save = await getSave(id);
    const chars = await getCharacters(id);
    const profile = await getSaveProfile(id);
    const player = chars?.find((candidate: any) => candidate.type === 'player');
    if (player) {
      selectedSaveData.value = {
        characterName: save?.metadata?.characterName || player.name,
        level: player.level,
        race: player.race,
        location: player.location,
        hp: player.hp,
        maxHp: player.maxHp,
        mp: player.mp,
        maxMp: player.maxMp,
        sp: player.sp,
        maxSp: player.maxSp,
        fp: profile?.fp || 0,
        attributes: player.attributes,
      };
    } else {
      selectedSaveData.value = {
        characterName: save?.metadata?.characterName || '未知角色',
        level: '?',
        race: '?',
        location: '?',
        hp: 0,
        maxHp: 0,
        mp: 0,
        maxMp: 0,
        sp: 0,
        maxSp: 0,
        fp: profile?.fp || 0,
        attributes: {},
      };
    }
  } catch {
    selectedSaveData.value = {
      characterName: '加载失败',
      level: '?',
      race: '?',
      location: '?',
      hp: 0,
      maxHp: 0,
      mp: 0,
      maxMp: 0,
      sp: 0,
      maxSp: 0,
      fp: 0,
      attributes: {},
    };
  }
});

watch(
  () => !turn && ui.saveManagerOpen,
  async (open) => {
    if (!open) return;
    await ensureSavesLoaded();
    saveManagerIntent.value = 'browse';
    cancelRenameSave();
    const activeSave = game.saves.find((save) => save.id === ui.activeSaveId);
    selectedSaveId.value = activeSave?.id ?? selectedSave.value?.id ?? latestSave.value?.id ?? null;
  },
  { immediate: true },
);

async function ensureSavesLoaded() {
  if (savesLoaded.value) return;
  try {
    await game.loadSaves();
  } catch {
    /* IndexedDB 不可用时按无存档处理 */
  } finally {
    savesLoaded.value = true;
  }
}

function close() {
  if (turn?.busy) return;
  if (turn) return emit('closeTurn');
  saveManagerIntent.value = 'browse';
  cancelRenameSave();
  ui.closeSaveManager();
}

/**
 * 是否是「正在游玩」的那个存档（UIL-19）。
 * 必须同时守 `currentView === 'game'`：首页打开窗口时 activeSaveId 可能还残留上一局的 id，
 * 那时没有任何存档在游玩，不能挂「游玩中」。
 */
function isPlayingSave(saveId: string): boolean {
  return ui.currentView === 'game' && ui.activeSaveId === saveId;
}

/** 回到正在游玩的存档 = 只关窗口：GamePage 一直挂着，不重新载入，也不重跑准入检查 */
function continuePlaying() {
  close();
}

function newGame() {
  if (isWebPreviewLocked()) {
    notifyWebPreviewClosed();
    return;
  }
  close();
  ui.navigate('create');
}

function loadGame(saveId: string) {
  if (isWebPreviewLocked()) {
    notifyWebPreviewClosed();
    return;
  }
  // 前门提示：模式不匹配时留在存档窗口里说明原因（游戏页载入时还会再判一次，那里是权威闸门）
  const admission = decideStoryContextAdmission(
    game.saves.find((save) => save.id === saveId),
    cfg.settings.storyContextV2Enabled === true,
  );
  if (!admission.ok) {
    ui.toast(storyContextRejectionMessage(admission.reason), 'warning', 6000);
    return;
  }
  close();
  ui.navigate('game', saveId);
}

async function deleteSave(saveId: string) {
  if (!confirm('确定要删除这个存档吗？此操作不可撤销。')) return;
  // 标签页锁（R8）：别的标签页正在玩这个档就不删；本标签页自己在玩的照旧可删（删完回首页）
  if (await isSaveLockedElsewhere(saveId)) {
    ui.toast(SAVE_DELETE_LOCKED_MESSAGE, 'warning', 6000);
    return;
  }
  try {
    const { deleteSaveSlot } = await import('@engine/persistence/database');
    await deleteSaveSlot(saveId);
    // 存档没了，各插件里对它的本机确认也一并清掉（失败不影响删除结果）
    try {
      await usePluginStore().forgetSave(saveId);
    } catch (err) {
      console.warn('[save-manager] 清理插件确认失败:', err);
    }
    await game.loadSaves();
    if (selectedSaveId.value === saveId) selectedSaveId.value = game.saves[0]?.id ?? null;
    ui.toast('存档已删除', 'success');
    if (ui.currentView === 'game' && ui.activeSaveId === saveId) {
      close();
      ui.activeSaveId = null;
      ui.navigate('home');
    }
  } catch (err) {
    ui.toast(`删除失败：${errText(err)}`, 'error');
  }
}

function beginRenameSave(saveId: string) {
  const save = directory.value.find((candidate) => candidate.id === saveId);
  if (!save) return;
  selectRow(saveId);
  renamingSaveId.value = saveId;
  renameDraft.value = save.name || '';
  saveManagerIntent.value = 'rename';
}

function cancelRenameSave() {
  renamingSaveId.value = null;
  renameDraft.value = '';
  saveManagerIntent.value = 'browse';
}

async function renameSave() {
  const saveId = renamingSaveId.value;
  const name = renameDraft.value.trim();
  if (!saveId || renaming.value || turn?.busy) return;
  if (!name) {
    ui.toast('存档名称不能为空', 'warning');
    return;
  }

  const save = directory.value.find((candidate) => candidate.id === saveId);
  if (!save || displayedId.value !== saveId) {
    ui.toast('重命名失败：找不到这个存档', 'error');
    return;
  }

  try {
    renaming.value = true;
    if (turn) {
      const head = selectedTurn.value?.head;
      if (!head) throw new Error('请刷新存档目录后重试');
      const rename = (notes: Record<string, unknown>) => {
        notes.name = name;
      };
      if (turn.active?.saveId === saveId) {
        // 继续当前档时不会重载分支，重命名要同步已经打开的视图。
        await turn.annotate(rename);
      } else {
        const store = new FloorStore();
        try {
          await store.annotate(saveId, head, rename);
        } finally {
          store.close();
        }
      }
      await turn.refreshDirectory();
    } else {
      await game.renameSave(saveId, name);
      await game.loadSaves();
    }
    cancelRenameSave();
    saveManagerIntent.value = 'browse';
    ui.toast('存档已重命名', 'success');
  } catch (err) {
    ui.toast(`重命名失败：${errText(err)}`, 'error');
  } finally {
    renaming.value = false;
  }
}

function errText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function safeFileName(name: string): string {
  const cleaned = name.replace(/[/\\:*?"<>|]/g, '').trim();
  return cleaned || '未命名存档';
}

async function exportSave(saveId: string) {
  try {
    // 行内按钮可以直接导出其他存档，不能从活动存档或右侧详情推断生成方式。
    const save = game.saves.find((candidate) => candidate.id === saveId);
    if (!save) throw new Error('找不到要导出的存档');
    const mode = resolveGenerationMode(save);
    const { exportSessionSave } = await import('@engine/persistence/session-backup');
    const opts: { storyPreset?: { id: string; name: string } } = {};
    // storyPreset 是备份兼容字段。三种旧存档分别解析运行时生效的预设。
    const { getPresets } = await import('@engine/persistence/database');
    const { effectivePresetFrom } = await import('../../composables/usePresets');
    const effective = effectivePresetFrom(
      cfg.settings,
      mode === 'agent' ? 'story' : mode,
      (await getPresets()) ?? [],
      cfg.projectAgentDefaults?.agents,
    );
    if (effective.preset)
      opts.storyPreset = { id: effective.preset.id, name: effective.preset.name };
    const backup = await exportSessionSave(saveId, opts);
    const name = safeFileName(save.name || '未命名存档');
    const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `fated-poem-save-${name}-${Date.now()}.json`;
    anchor.click();
    URL.revokeObjectURL(url);
    ui.toast('存档已导出', 'success');
  } catch (err) {
    console.error('[session-backup] 导出存档失败:', err);
    ui.toast(`导出失败：${errText(err)}`, 'error');
  }
}

// shallowRef 避免把解析出的备份深代理成 IndexedDB 无法结构化克隆的 Proxy。
const pendingSessionBackup = shallowRef<SessionBackup | null>(null);
const pendingFullBackup = shallowRef<FullBackup | null>(null);
const sessionWarnings = ref<string[]>([]);
/** 告警窗确认后导入时要补亮的插件提示（同意不随存档走） */
const pendingPluginNote = ref<string | null>(null);
const showSessionWarnModal = ref(false);
const showFullBackupModal = ref(false);

async function importSave() {
  if (isWebPreviewLocked()) {
    notifyWebPreviewClosed();
    return;
  }
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = '.json';
  input.onchange = async (event) => {
    const file = (event.target as HTMLInputElement).files?.[0];
    if (!file) return;
    let data: unknown;
    try {
      data = JSON.parse(await file.text());
    } catch {
      ui.toast('导入失败：文件不是有效的 JSON', 'error');
      return;
    }
    try {
      const { isSessionBackup, isFullBackupFile } =
        await import('@engine/persistence/session-backup');
      if (isSessionBackup(data)) {
        await beginSessionImport(data);
        return;
      }
      if (isFullBackupFile(data)) {
        pendingFullBackup.value = data as FullBackup;
        showFullBackupModal.value = true;
        return;
      }
      ui.toast('导入失败：无法识别的文件格式', 'error');
    } catch (err) {
      console.error('[session-backup] 导入存档失败:', err);
      ui.toast(`导入失败：${errText(err)}`, 'error');
    }
  };
  input.click();
}

async function beginSessionImport(backup: SessionBackup) {
  try {
    const { checkSessionSaveDependencies } = await import('@engine/persistence/session-backup');
    const check = await checkSessionSaveDependencies(backup);
    const pluginNote = buildSessionImportPluginNote(check);
    if (check.ok) {
      await runSessionImport(backup, false, pluginNote);
      return;
    }
    pendingSessionBackup.value = backup;
    pendingPluginNote.value = pluginNote;
    sessionWarnings.value = buildSessionImportWarnings(check);
    showSessionWarnModal.value = true;
  } catch (err) {
    console.error('[session-backup] 导入前体检失败:', err);
    ui.toast(`导入失败：${errText(err)}`, 'error');
  }
}

async function runSessionImport(
  backup: SessionBackup,
  withWarnings: boolean,
  pluginNote: string | null,
) {
  try {
    const { importSessionSave } = await import('@engine/persistence/session-backup');
    await importSessionSave(backup);
    await game.loadSaves();
    if (withWarnings) ui.toast('存档已导入（部分依赖内容缺失）', 'warning');
    else ui.toast('存档导入成功', 'success');
    // 体检通过时没有告警窗，这句「插件要在本机重新确认」只能靠这里告诉玩家
    if (pluginNote) ui.toast(pluginNote, 'warning', 8000);
  } catch (err) {
    console.error('[session-backup] 导入存档失败:', err);
    ui.toast(`导入失败：${errText(err)}`, 'error');
  }
}

async function confirmSessionImport() {
  const backup = pendingSessionBackup.value;
  const pluginNote = pendingPluginNote.value;
  closeSessionWarnModal();
  if (backup) await runSessionImport(backup, true, pluginNote);
}

function closeSessionWarnModal() {
  showSessionWarnModal.value = false;
  pendingSessionBackup.value = null;
  pendingPluginNote.value = null;
  sessionWarnings.value = [];
}

async function confirmFullBackupImport() {
  const data = pendingFullBackup.value;
  closeFullBackupModal();
  if (!data) return;
  // 标签页锁（R8）：整库导入会覆盖所有存档，别的标签页在玩任一存档时拒绝
  if ((await findSavesLockedElsewhere()).length > 0) {
    ui.toast(FULL_IMPORT_LOCKED_MESSAGE, 'warning', 6000);
    return;
  }
  try {
    const { importAllData } = await import('@engine/persistence/database');
    await importAllData(data);
    await cfg.reloadApiEntries();
    await game.loadSaves();
    ui.toast('整库备份恢复成功', 'success');
  } catch (err) {
    console.error('[session-backup] 整库备份恢复失败:', err);
    ui.toast(`导入失败：${errText(err)}`, 'error');
  }
}

function closeFullBackupModal() {
  showFullBackupModal.value = false;
  pendingFullBackup.value = null;
}

function formatTime(timestamp: number) {
  return new Date(timestamp).toLocaleDateString('zh-CN', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}
</script>

<template>
  <AppModal
    :open="turn?.library ?? ui.saveManagerOpen"
    :closable="!turn?.busy"
    :title="title"
    size="xl"
    bare
    @update:open="!$event && close()"
  >
    <section class="save-panel" :class="{ 'turn-library': turn }">
      <header class="save-panel-header">
        <div class="save-panel-heading">
          <h2 class="save-panel-title">{{ title }}</h2>
          <p class="save-panel-hint" role="status">{{ saveManagerHint }}</p>
        </div>
        <div class="save-panel-header-actions">
          <template v-if="turn">
            <AppButton
              v-if="turn.rules"
              variant="ghost"
              size="sm"
              :disabled="!turn.canLeave"
              @click="newTurnGame"
              >新建存档</AppButton
            >
            <AppButton
              v-else-if="!webPreviewLocked"
              variant="ghost"
              size="sm"
              :disabled="!turn.canLeave"
              @click="turn.settings('content-pack')"
              >管理内容包</AppButton
            >
            <AppButton
              variant="ghost"
              size="sm"
              :disabled="!turn.canLeave"
              @click="openTurnImportPicker"
              >导入备份</AppButton
            >
            <input
              ref="picker"
              type="file"
              hidden
              accept=".json,application/json"
              @change="importTurn"
            />
          </template>
          <template v-else>
            <AppButton variant="ghost" size="sm" @click="newGame">{{
              turnCardEnabled ? '新建原卡存档' : '新建存档'
            }}</AppButton>
            <AppButton variant="ghost" size="sm" @click="importSave">导入存档</AppButton>
          </template>
          <button class="save-panel-close" :disabled="turn?.busy" aria-label="关闭" @click="close">
            ✕
          </button>
        </div>
      </header>

      <p v-if="turn?.error" class="save-error" role="alert">{{ filter(turn.error) }}</p>
      <div class="save-panel-body">
        <div class="save-panel-left">
          <div v-if="!directory.length && !turn?.busy" class="empty-saves">
            <div class="empty-icon" aria-hidden="true"></div>
            <p class="text-muted">
              {{ turn ? '尚无原卡存档' : turnCardEnabled ? '还没有旧档' : '还没有存档' }}
            </p>
            <AppButton v-if="!turnCardEnabled && !turn" variant="primary" size="sm" @click="newGame"
              >创建第一个存档</AppButton
            >
          </div>
          <div v-else class="save-list motion-stagger">
            <div
              v-for="save in directory"
              :key="save.id"
              class="save-item"
              :class="{ 'save-item-active': displayedId === save.id }"
              @click="selectRow(save.id)"
            >
              <button
                type="button"
                class="save-select"
                :aria-pressed="displayedId === save.id"
                :aria-label="`选择存档：${save.name}${save.test ? '（测试方案）' : ''}`"
                :disabled="turn?.busy || renaming"
                @click.stop="selectRow(save.id)"
              >
                <span class="save-avatar">{{ (save.characterName || save.name || '?')[0] }}</span>
                <span class="save-info">
                  <span class="save-name">
                    {{ save.name }}
                    <span v-if="save.badge" class="save-badge">{{ save.badge }}</span>
                    <span
                      v-if="save.playing"
                      class="save-badge save-badge-playing"
                      title="当前正在游玩这个存档"
                      >游玩中</span
                    >
                    <span v-if="save.test" class="save-badge">测试方案</span>
                  </span>
                  <span class="save-meta text-muted save-excerpt">
                    {{ save.characterName ? save.characterName + ' · ' : '' }}{{ save.summary }}
                  </span>
                  <span v-if="save.updatedAt" class="save-meta text-muted text-xs">{{
                    formatTime(save.updatedAt)
                  }}</span>
                </span>
              </button>
              <div class="save-row-actions">
                <button
                  type="button"
                  class="save-row-action"
                  :disabled="turn?.busy || renaming"
                  :aria-label="`重命名存档：${save.name}`"
                  title="重命名存档"
                  @click.stop="beginRenameSave(save.id)"
                >
                  <i class="fa-solid fa-pen" aria-hidden="true"></i>
                </button>
                <button
                  type="button"
                  class="save-row-action"
                  :disabled="turn?.busy || renaming || save.unavailable"
                  :aria-label="`导出存档：${save.name}`"
                  title="导出存档"
                  @click.stop="turn ? turn.backup(save.id) : exportSave(save.id)"
                >
                  <i class="fa-solid fa-download" aria-hidden="true"></i>
                </button>
                <button
                  type="button"
                  class="save-row-action save-row-action-danger"
                  :disabled="turn?.busy || renaming || save.unavailable || (!!turn && save.playing)"
                  :aria-label="`删除存档：${save.name}`"
                  title="删除存档"
                  @click.stop="removeRow(save.id)"
                >
                  <i class="fa-solid fa-xmark" aria-hidden="true"></i>
                </button>
              </div>
            </div>
          </div>
        </div>
        <div class="save-panel-right">
          <template v-if="displayed">
            <div :key="displayed.id" class="save-details">
              <template v-if="selectedSaveData">
                <div class="save-preview-header">
                  <div class="preview-avatar">{{ (selectedSaveData.characterName || '?')[0] }}</div>
                  <div class="preview-info">
                    <h3>{{ selectedSaveData.characterName || displayed.name }}</h3>
                    <p class="text-muted text-sm">
                      Lv.{{ selectedSaveData.level || '?' }} ·
                      {{ selectedSaveData.race || '未知种族' }}
                    </p>
                    <p class="text-muted text-xs">{{ selectedSaveData.location || '未知地点' }}</p>
                  </div>
                </div>
                <div class="save-preview-stats">
                  <div class="preview-stat">
                    <span class="stat-label hp-label">HP</span>
                    <span class="stat-value"
                      >{{ selectedSaveData.hp ?? '—' }}/{{ selectedSaveData.maxHp ?? '—' }}</span
                    >
                  </div>
                  <div class="preview-stat">
                    <span class="stat-label mp-label">MP</span>
                    <span class="stat-value"
                      >{{ selectedSaveData.mp ?? '—' }}/{{ selectedSaveData.maxMp ?? '—' }}</span
                    >
                  </div>
                  <div class="preview-stat">
                    <span class="stat-label sp-label">SP</span>
                    <span class="stat-value"
                      >{{ selectedSaveData.sp ?? '—' }}/{{ selectedSaveData.maxSp ?? '—' }}</span
                    >
                  </div>
                  <div class="preview-stat">
                    <span class="stat-label fp-label">FP</span>
                    <span class="stat-value">{{ selectedSaveData.fp ?? '—' }}</span>
                  </div>
                </div>
                <div
                  v-if="Object.keys(selectedSaveData.attributes || {}).length"
                  class="save-preview-attrs"
                >
                  <span
                    v-for="(value, key) in selectedSaveData.attributes"
                    :key="key"
                    class="preview-attr"
                  >
                    <span class="attr-label">{{
                      { str: '力', dex: '敏', con: '体', int: '智', spi: '精' }[key] || key
                    }}</span>
                    <strong class="attr-value">{{ value ?? '—' }}</strong>
                  </span>
                </div>
              </template>
              <div v-else class="save-preview-header">
                <h3>{{ displayed.name }}</h3>
                <p v-if="previewPending" role="status">正在读取存档…</p>
                <p v-else-if="previewIssue" role="alert">{{ previewIssue }}</p>
              </div>
              <template v-if="turn && selectedTurn">
                <p v-if="!turn.compatible(selectedTurn.contentId)" class="text-muted text-sm">
                  需要匹配的原卡版本才能继续游玩。
                </p>
                <p class="turn-preview">
                  {{ turnNarrativeText(filter(selectedTurn.text)).slice(0, 240) }}
                </p>
                <p class="text-muted text-sm">
                  「导出备份」只保存所选存档。批量备份请到「设置 →
                  数据与备份」点「导出全部原卡存档」。存档 JSON
                  包含各分支的私人剧情、原始回复、请求记录、插画配方和角色外貌。受保护预设不保留请求正文。请另存草稿与预设设置。
                </p>
                <p class="text-muted text-sm">
                  原图请逐档另存
                  ZIP。压缩包还包含场景描述和提示词，只分享图片时请先解压，检查后单独发送。
                </p>
              </template>
            </div>
            <form
              v-if="renamingSaveId === displayed.id"
              class="save-rename-form"
              @submit.prevent="renameSave"
            >
              <label for="save-rename-input">存档名称</label>
              <div class="save-rename-controls">
                <input
                  id="save-rename-input"
                  v-model="renameDraft"
                  class="save-rename-input"
                  maxlength="40"
                  autocomplete="off"
                  autofocus
                />
                <AppButton
                  variant="primary"
                  size="sm"
                  type="submit"
                  :disabled="renaming || turn?.busy"
                  >保存名称</AppButton
                >
                <AppButton
                  variant="ghost"
                  size="sm"
                  type="button"
                  :disabled="renaming"
                  @click="cancelRenameSave"
                >
                  取消
                </AppButton>
              </div>
            </form>

            <div v-else-if="turn && selectedTurn" class="save-preview-actions">
              <AppButton
                v-if="turn.compatible(selectedTurn.contentId)"
                variant="primary"
                :disabled="!turn.canLeave"
                @click="resumeTurn(displayed.id)"
                >继续</AppButton
              >
              <AppButton
                v-else
                :disabled="turn.busy || displayed.unavailable"
                @click="readerId = displayed.id"
                >只读查看</AppButton
              >
              <AppButton
                variant="ghost"
                :disabled="turn.busy"
                @click="beginRenameSave(displayed.id)"
                >重命名存档</AppButton
              >
              <AppButton
                variant="ghost"
                :disabled="turn.busy || displayed.unavailable"
                @click="turn.backup(displayed.id)"
                >导出备份</AppButton
              >
              <FloorImageExport
                :save-id="displayed.id"
                :disabled="turn.busy || displayed.unavailable"
              />
              <TurnSaveRemoval
                ref="floorRemoval"
                :save-id="displayed.id"
                :disabled="turn.busy || displayed.playing || displayed.unavailable"
                @removed="turn.refreshDirectory"
              />
            </div>
            <div v-else-if="!turn" class="save-preview-actions">
              <AppButton
                v-if="isPlayingSave(displayed.id)"
                variant="primary"
                size="md"
                @click="continuePlaying"
              >
                继续游戏
              </AppButton>
              <AppButton v-else variant="primary" size="md" @click="loadGame(displayed.id)">
                进入游戏
              </AppButton>
              <AppButton variant="ghost" size="md" @click="beginRenameSave(displayed.id)">
                重命名存档
              </AppButton>
              <AppButton variant="ghost" size="md" @click="exportSave(displayed.id)">
                导出存档
              </AppButton>
              <AppButton variant="danger" size="md" @click="deleteSave(displayed.id)">
                删除存档
              </AppButton>
            </div>
          </template>

          <div v-else class="save-preview-empty">
            <div class="empty-icon" aria-hidden="true"></div>
            <p class="text-muted">选择一个存档查看详情</p>
          </div>
        </div>
      </div>
    </section>
  </AppModal>

  <TurnArchiveReader v-if="readerId" :save-id="readerId" @close="readerId = ''" />

  <AppModal
    :open="showSessionWarnModal"
    title="导入前请确认"
    size="md"
    @update:open="!$event && closeSessionWarnModal()"
  >
    <p>这份存档依赖的部分内容在本机缺失或版本不同：</p>
    <ul class="import-warn-list">
      <li v-for="(line, index) in sessionWarnings" :key="index">{{ line }}</li>
    </ul>
    <p class="text-muted text-sm">
      缺失内容<strong>不影响导入本身</strong>，但相关世界书条目在游玩时不会注入。
    </p>
    <template #footer>
      <AppButton variant="ghost" size="sm" @click="closeSessionWarnModal">取消</AppButton>
      <AppButton variant="primary" size="sm" @click="confirmSessionImport">仍要导入</AppButton>
    </template>
  </AppModal>

  <AppModal
    :open="showFullBackupModal"
    title="整库备份恢复"
    size="sm"
    @update:open="!$event && closeFullBackupModal()"
  >
    <p>
      这个文件是一份<strong>整库备份</strong>，不是单个存档。导入会用它<strong
        style="color: var(--theme-error)"
        >替换备份范围内的现有数据</strong
      >。
    </p>
    <p class="text-muted text-sm">
      包括所有存档、角色、记忆、剧情与世界书等。API 端点与 API 密钥不会从备份恢复，本机已保存的 API
      凭据不会被覆盖；换到新设备后需要重新配置 API。备份范围内的现有数据将被覆盖，此操作不可撤销。
    </p>
    <template #footer>
      <AppButton variant="ghost" size="sm" @click="closeFullBackupModal">取消</AppButton>
      <AppButton variant="danger" size="sm" @click="confirmFullBackupImport">
        替换备份数据并导入
      </AppButton>
    </template>
  </AppModal>
</template>

<style scoped>
.save-panel {
  display: flex;
  flex-direction: column;
  width: 100%;
  height: min(600px, 80vh);
  overflow: hidden;
  background: var(--theme-window-bg);
  border-radius: inherit;
}
.turn-library .save-panel-right {
  overflow: hidden;
}
.save-details {
  overflow-y: auto;
  flex: 1;
  min-height: 0;
}
.turn-library .save-preview-actions {
  flex-shrink: 0;
  padding-top: var(--theme-spacing-sm);
}
.turn-library .save-panel-header-actions :deep(button),
.turn-library .save-preview-actions :deep(button) {
  min-height: 2.25rem;
}
.save-error {
  padding-inline: var(--theme-spacing-md);
  overflow: auto;
  max-height: 12vh;
  color: var(--theme-error);
  overflow-wrap: anywhere;
}
.save-excerpt {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.turn-preview {
  white-space: pre-line;
  line-height: 1.7;
  font-family: var(--theme-font-title);
  overflow-wrap: anywhere;
}
.save-panel-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-shrink: 0;
  padding: var(--theme-spacing-lg) var(--theme-spacing-xl);
  background: var(--theme-title-bar-bg);
  border-bottom: 1px solid var(--theme-card-border);
}
.save-panel-heading {
  min-width: 0;
}
.save-panel-title {
  margin: 0;
  font-family: var(--theme-font-title);
  font-size: 1.2rem;
  color: var(--theme-text-primary);
  letter-spacing: 1px;
}
.save-panel-hint {
  margin: var(--theme-spacing-xs) 0 0;
  font-size: 0.78rem;
  line-height: 1.4;
  color: var(--theme-text-muted);
}
.save-panel-header-actions {
  display: flex;
  align-items: center;
  gap: var(--theme-spacing-sm);
}
.save-panel-close {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 36px;
  height: 36px;
  font-size: 1.1rem;
  color: var(--theme-text-muted);
  cursor: pointer;
  background: none;
  border: none;
  border-radius: var(--theme-radius-sm);
  transition:
    color var(--theme-transition-fast),
    background var(--theme-transition-fast);
}
.save-panel-close:hover,
.save-panel-close:focus-visible {
  color: var(--theme-text-primary);
  background: var(--theme-tab-hover-bg);
}
.save-panel-body {
  display: flex;
  flex: 1;
  overflow: hidden;
}
.save-panel-left {
  width: 300px;
  flex-shrink: 0;
  padding: var(--theme-spacing-lg) var(--theme-spacing-md);
  overflow-y: auto;
  border-right: 1px solid var(--theme-card-border);
}
.save-list {
  display: flex;
  flex-direction: column;
  gap: var(--theme-spacing-xs);
}
.save-item {
  display: flex;
  align-items: center;
  gap: var(--theme-spacing-sm);
  padding: var(--theme-spacing-sm) var(--theme-spacing-md);
  cursor: pointer;
  border: 1px solid transparent;
  border-radius: var(--theme-radius-md);
  transition:
    background var(--theme-transition-fast),
    border-color var(--theme-transition-fast);
}
.save-item:hover {
  background: var(--theme-tab-hover-bg);
  border-color: var(--theme-card-border);
}
.save-item-active {
  background: color-mix(in srgb, var(--theme-primary) 8%, var(--theme-card-bg));
  border-color: var(--theme-primary);
  box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--theme-primary) 20%, transparent);
}
.save-select {
  display: flex;
  align-items: center;
  gap: var(--theme-spacing-sm);
  flex: 1;
  min-width: 0;
  padding: 0;
  font: inherit;
  color: inherit;
  text-align: left;
  cursor: pointer;
  background: transparent;
  border: 0;
}
.save-select:focus-visible {
  outline: 2px solid var(--theme-primary);
  outline-offset: 3px;
}
.save-avatar {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 36px;
  height: 36px;
  flex-shrink: 0;
  font-family: var(--theme-font-title);
  font-size: 14px;
  font-weight: 700;
  color: var(--theme-primary-text, var(--theme-primary));
  background: var(--theme-primary-bg, color-mix(in srgb, var(--theme-primary) 20%, transparent));
  border-radius: 50%;
}
.save-info {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}
.save-name {
  font-size: 0.9rem;
  font-weight: 600;
  color: var(--theme-text-primary);
}
/* 测试方案徽章：强调徽章通用配方（design.md §1） */
.save-badge {
  display: inline-block;
  margin-left: var(--theme-spacing-xs);
  padding: 0 var(--theme-spacing-xs);
  border: 1px solid color-mix(in srgb, var(--theme-warning) 36%, var(--theme-card-border));
  border-radius: var(--theme-radius-sm);
  color: var(--theme-warning);
  background: color-mix(in srgb, var(--theme-warning) 12%, transparent);
  font-size: 0.6875rem;
  font-weight: 500;
  line-height: 1.5;
  vertical-align: middle;
}
/* 「游玩中」徽章：同一配方换主色，与警示色的「测试方案」区分 */
.save-badge-playing {
  border-color: color-mix(in srgb, var(--theme-primary) 36%, var(--theme-card-border));
  color: var(--theme-primary);
  background: color-mix(in srgb, var(--theme-primary) 12%, transparent);
}
.save-meta {
  font-size: 0.72rem;
}
.save-row-actions {
  display: flex;
  align-items: center;
  flex-shrink: 0;
  gap: 2px;
  opacity: 0;
  transition: opacity var(--theme-transition-fast);
}
.save-item:hover .save-row-actions,
.save-item:focus-within .save-row-actions {
  opacity: 1;
}
.save-row-action {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  font-size: 0.78rem;
  color: var(--theme-text-muted);
  cursor: pointer;
  background: none;
  border: none;
  border-radius: var(--theme-radius-sm);
  transition:
    color var(--theme-transition-fast),
    background-color var(--theme-transition-fast);
}
.save-row-action:hover,
.save-row-action:focus-visible {
  color: var(--theme-text-primary);
  background-color: var(--theme-tab-hover-bg);
  outline: none;
}
.save-row-action-danger:hover,
.save-row-action-danger:focus-visible {
  color: var(--theme-error);
  background-color: color-mix(in srgb, var(--theme-error) 10%, transparent);
}
.save-panel-right {
  display: flex;
  min-width: 0;
  flex: 1;
  flex-direction: column;
  padding: var(--theme-spacing-xl) var(--theme-spacing-2xl);
  overflow-y: auto;
}
.save-preview-header {
  display: flex;
  gap: var(--theme-spacing-lg);
  align-items: center;
  margin-bottom: var(--theme-spacing-xl);
}
.preview-avatar {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 56px;
  height: 56px;
  flex-shrink: 0;
  font-family: var(--theme-font-title);
  font-size: 22px;
  font-weight: 700;
  color: var(--theme-text-primary);
  background: linear-gradient(
    135deg,
    color-mix(in srgb, var(--theme-primary) 40%, transparent),
    color-mix(in srgb, var(--theme-quality-epic) 40%, transparent)
  );
  border-radius: 50%;
  box-shadow: 0 0 20px color-mix(in srgb, var(--theme-primary) 15%, transparent);
}
.preview-info h3 {
  margin: 0 0 var(--theme-spacing-xs);
  font-family: var(--theme-font-title);
  font-size: 1.3rem;
  color: var(--theme-text-primary);
}
.save-preview-stats {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: var(--theme-spacing-sm);
  margin-bottom: var(--theme-spacing-xl);
}
.preview-stat {
  display: flex;
  flex-direction: column;
  gap: var(--theme-spacing-xs);
  align-items: center;
  padding: var(--theme-spacing-sm);
  background: var(--theme-surface-muted);
  border-radius: var(--theme-radius-md);
}
.stat-label {
  font-size: 0.65rem;
  font-weight: 700;
  letter-spacing: 1px;
}
.hp-label {
  color: var(--theme-hp);
}
.mp-label {
  color: var(--theme-mp);
}
.sp-label {
  color: var(--theme-sp);
}
.fp-label {
  color: var(--theme-quality-epic);
}
.stat-value {
  font-size: 0.95rem;
  font-weight: 700;
  color: var(--theme-text-primary);
}
.save-preview-attrs {
  display: flex;
  flex-wrap: wrap;
  gap: var(--theme-spacing-sm);
  margin-bottom: var(--theme-spacing-xl);
}
.preview-attr {
  display: flex;
  flex-direction: column;
  gap: 2px;
  align-items: center;
  padding: var(--theme-spacing-xs) var(--theme-spacing-md);
  background: color-mix(in srgb, var(--theme-primary) 6%, var(--theme-surface-muted));
  border-radius: var(--theme-radius-md);
}
.attr-label {
  font-size: 0.68rem;
  color: var(--theme-text-muted);
}
.attr-value {
  font-size: 1.1rem;
  color: var(--theme-text-primary);
}
.save-preview-actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--theme-spacing-sm);
  align-items: center;
  margin-top: auto;
}
.save-rename-form {
  display: flex;
  flex-direction: column;
  gap: var(--theme-spacing-sm);
  margin-top: auto;
  padding: var(--theme-spacing-lg);
  background: var(--theme-surface-muted);
  border: 1px solid var(--theme-card-border);
  border-radius: var(--theme-radius-md);
}
.save-rename-form label {
  font-size: 0.78rem;
  font-weight: 600;
  color: var(--theme-text-secondary);
}
.save-rename-controls {
  display: flex;
  gap: var(--theme-spacing-sm);
  align-items: center;
}
.save-rename-input {
  min-width: 0;
  min-height: 36px;
  flex: 1;
  padding: var(--theme-spacing-sm) var(--theme-spacing-md);
  font: inherit;
  color: var(--theme-text-primary);
  background-color: var(--theme-card-bg);
  border: 1px solid var(--theme-card-border);
  border-radius: var(--theme-radius-md);
}
.save-rename-input:focus-visible {
  border-color: var(--theme-primary);
  outline: 2px solid color-mix(in srgb, var(--theme-primary) 25%, transparent);
  outline-offset: 1px;
}
.save-preview-empty {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: var(--theme-spacing-sm);
  align-items: center;
  justify-content: center;
  color: var(--theme-text-muted);
}
.empty-saves {
  display: flex;
  flex-direction: column;
  gap: var(--theme-spacing-md);
  align-items: center;
  padding: var(--theme-spacing-2xl) 0;
  text-align: center;
}
.empty-icon {
  font-size: 2rem;
  opacity: 0.4;
}
.import-warn-list {
  display: flex;
  flex-direction: column;
  gap: var(--theme-spacing-xs);
  margin: var(--theme-spacing-sm) 0 var(--theme-spacing-md);
  padding-left: 1.2em;
  font-size: 0.875rem;
  line-height: 1.6;
  color: var(--theme-text-secondary);
}

@media (max-width: 700px) {
  .save-panel {
    height: min(86vh, 680px);
  }
  .save-panel-header {
    align-items: flex-start;
    flex-wrap: wrap;
    gap: var(--theme-spacing-sm);
    padding: var(--theme-spacing-md) var(--theme-spacing-lg);
  }
  .save-panel-header-actions {
    flex-wrap: wrap;
    justify-content: flex-end;
    flex: 1;
  }
  .save-panel-body {
    flex-direction: column;
  }
  .save-panel-left {
    width: 100%;
    max-height: 42%;
    border-right: none;
    border-bottom: 1px solid var(--theme-card-border);
  }
  .save-panel-right {
    padding: var(--theme-spacing-lg);
  }
  .turn-library .save-panel-header-actions {
    flex: 1 0 100%;
    justify-content: flex-start;
  }
  .turn-library .save-panel-right,
  .turn-library .save-panel-left {
    padding: var(--theme-spacing-sm) var(--theme-spacing-md);
  }
  .turn-library .save-preview-header {
    margin-bottom: var(--theme-spacing-sm);
  }
  .turn-library .save-preview-actions {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: var(--theme-spacing-xs);
  }
  .turn-library .save-preview-actions :deep(button),
  .turn-library .save-panel-header-actions :deep(button) {
    min-height: 44px;
    padding-inline: var(--theme-spacing-xs);
  }
  .turn-library .save-preview-actions :deep(button) {
    font-size: 0.85rem;
  }
  .turn-library .save-panel-close {
    margin-inline-start: auto;
    min-width: 44px;
  }
  .save-preview-stats {
    grid-template-columns: repeat(2, 1fr);
  }
  .save-row-actions {
    opacity: 1;
  }
  .save-rename-controls {
    flex-wrap: wrap;
  }
  .save-rename-input {
    flex-basis: 100%;
  }
}

@media (prefers-reduced-motion: reduce) {
  .save-item,
  .save-row-actions,
  .save-row-action,
  .save-panel-close {
    transition: none;
  }
}
</style>
