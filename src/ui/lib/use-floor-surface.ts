import { computed, onBeforeUnmount, proxyRefs, ref, watch } from 'vue';
import { row } from '@engine/turn/actions/shared';
import { activeRole } from '@engine/turn/creation';
import {
  appearanceWriteTarget,
  buildEffectivePresets,
  needsBaselineReport,
} from '@engine/character/character-appearance-resolve';
import { useUIStore } from '../stores/ui-store';
import { useGameStore } from '../stores/game-store';
import { useSettingsStore } from '../stores/settings-store';
import { useAudioStore } from '../stores/audio-store';
import { useSceneImageStore } from '../stores/scene-image-store';
import { useImagePresetStore } from '../stores/image-preset-store';
import { useCharacterAppearanceStore } from '../stores/character-appearance-store';
import { usePluginRuntimeStore } from '../stores/plugin-runtime-store';
import { useApiSourceStore } from '../stores/api-source-store';
import { getContentRegistry } from '../stores/content-store';
import { useNsfwText } from '../composables/useNsfwText';
import { daypartOf } from './fx-game-state';
import { emitFloorItemFlight } from './fx-item-flight-bus';
import { buildSceneImageSeams, runFloorImagePrompt } from './scene-image-seams';
import { provideFloorUI, type FloorUI } from './floor-ui';
import { hasOpenDialog } from './modal-focus';
import { floorCharacters } from './floor-characters';
import { turnScene } from './turn-overview';
import type { TurnControls } from './use-turn-controls';

/** 只有一份正在游玩的楼层。旧控件需要的角色、时间等都由这份快照派生。 */
export function useFloorSurface(session: TurnControls) {
  const turn = proxyRefs(session);
  const ui = useUIStore();
  const game = useGameStore();
  const settings = useSettingsStore().settings;
  const audio = useAudioStore();
  const images = useSceneImageStore();
  const presets = useImagePresetStore();
  const appearance = useCharacterAppearanceStore();
  const sources = useApiSourceStore();
  const plugins = usePluginRuntimeStore();
  const filter = useNsfwText();
  const target = ref('');
  const music = ref(false);
  const floor: FloorUI = {
    get active() {
      return turn.ready ? turn.active : undefined;
    },
    get saveId() {
      return floor.active?.saveId ?? '';
    },
    get floorId() {
      return floor.active?.id ?? '';
    },
    get view() {
      return turn.ready ? turn.view : undefined;
    },
    get rules() {
      return turn.rules;
    },
    get creation() {
      return floor.view?.history[0]?.data.creation;
    },
    get stat() {
      return floor.active?.data.stat ?? {};
    },
    get meta() {
      return row(floor.active?.data.runtime.meta);
    },
    get notes() {
      return floor.view?.notes ?? {};
    },
    get blocked() {
      return !turn.ready || turn.blocked || turn.revise || !!turn.currentBattle;
    },
    get target() {
      return target.value;
    },
    async edit(label, change, editSeed, source) {
      if (floor.blocked) throw new Error('请先结束当前操作');
      await turn.edit(label, change, editSeed, source);
    },
    annotate: turn.annotate,
    gift(intent) {
      if (floor.blocked) return;
      void turn.offer(intent).then((accepted) => {
        if (accepted) floor.close();
      });
    },
    open(tool, focus = '') {
      if (!turn.ready || (tool === 'debug' && !settings.developerMode)) return;
      if (tool === 'actions') return;
      if (tool === 'combat') {
        if (!turn.battleEnabled || turn.revise || turn.panel || game.activeModal || hasOpenDialog())
          return;
        turn.showBattle();
        return;
      }
      if (tool === 'audio') {
        music.value = !music.value;
        return;
      }
      target.value = focus;
      if (['journal', 'branches', 'records', 'preset'].includes(tool)) {
        turn.openTool(tool);
        if (turn.panel === tool) game.closeModal();
      } else {
        turn.panel = undefined;
        game.showModal(tool);
      }
    },
    close() {
      game.closeModal();
      turn.panel = undefined;
      target.value = '';
    },
    fill(text) {
      if (floor.blocked || !text.trim()) return;
      floor.close();
      turn.choose(turn.input.trim() ? turn.input.trimEnd() + '\n' + text : text);
    },
    rollback: turn.rollback,
    async locate(id) {
      floor.close();
      return turn.locateJournal(id);
    },
    async checkout(id) {
      if (turn.blocked || !(await turn.confirmReplace('切换楼层会恢复当时的状态。'))) return;
      await turn.checkout(id, true);
      if (floor.floorId === id) floor.close();
    },
    readFloor: turn.readFloor,
  };
  provideFloorUI(floor);
  const scene = computed(() => floor.active && turnScene(floor.active.data, filter));
  watch(
    () => [floor.active, floor.notes.workshopEntries, floor.notes.workshopEntriesVersion] as const,
    ([active]) => {
      game.characters = active
        ? floorCharacters(active, activeRole(floor.creation, floor.meta), undefined, floor.notes)
            .characters
        : [];
    },
    { immediate: true, flush: 'sync' },
  );
  watch(
    () => turn.busy,
    (busy) => {
      game.isGenerating = busy;
    },
    { immediate: true, flush: 'sync' },
  );

  async function loadMedia(saveId: string, current: () => boolean) {
    await images.load(saveId, current);
    if (!current()) return;
    await Promise.all([sources.initialize(), presets.init(), appearance.load(saveId, current)]);
    if (!current()) return;
    images.setSeams(
      buildSceneImageSeams({
        settings: () => settings,
        imageConnections: () => sources.imageConnections,
        rawDialects: () => getContentRegistry().imageDialects,
        presets: () => buildEffectivePresets(presets.presets, appearance.rows),
        world: () => ({
          gameTime: scene.value?.time ?? undefined,
          weather: scene.value?.weather,
          location: scene.value?.location,
        }),
        charactersNeedingBaseline: (names) =>
          names.filter((name) =>
            needsBaselineReport(presets.find('character', name), appearance.patchOf(name)),
          ),
        applyAppearances: async (list) => {
          for (const item of list) {
            if (!current()) return;
            const dest = appearanceWriteTarget(presets.find('character', item.name));
            if (dest.kind !== 'skip') await appearance.applyPatch(item.name, dest.base, item.patch);
          }
        },
        runPromptAgent: (request, signal, system) =>
          runFloorImagePrompt(turn.askImagePrompt, request, signal, system),
      }),
    );
    turn.mediaSaveId = saveId;
  }

  watch(
    () => floor.saveId,
    (saveId, _, cleanup) => {
      floor.close();
      turn.mediaSaveId = '';
      if (!saveId) return;
      let live = true;
      const current = () => live && floor.saveId === saveId;
      cleanup(() => {
        live = false;
        images.abortAll();
        images.setSeams({});
        if (plugins.saveId === saveId) plugins.leaveSave();
      });
      void plugins.enterSave(saveId, floor).catch(() => {
        if (current()) ui.toast('未能载入本档插件', 'warning');
      });
      void loadMedia(saveId, current).catch(() => {
        if (current()) ui.toast('配图资料未能载入，请检查图像设置', 'warning');
      });
    },
    { immediate: true },
  );
  watch(
    () => plugins.pendingInputFill,
    (text) => {
      if (text == null) return;
      plugins.pendingInputFill = null;
      if (plugins.saveId === floor.saveId) floor.fill(text);
    },
  );
  const floorInCombat = computed(() => {
    if (turn.currentBattle?.phase === 'active') return true;
    const world = row(floor.stat.世界);
    const combat = row(floor.stat.战斗);
    if (combat.进行中 === true || world.战斗中 === true) return true;
    if (typeof world.状态 === 'string' && world.状态.includes('战斗')) return true;
    const latest = floor.view?.history[floor.view.history.length - 1];
    return Boolean(latest?.presentation?.notices?.some((notice) => notice.type === 'combat'));
  });

  watch(
    [() => scene.value?.location, () => scene.value?.time?.hour, floorInCombat],
    async ([location, , inCombat]) => {
      if (!location || settings.audioSceneAutoPlay === false) return;
      const dp = daypartOf(scene.value?.time);
      const variant = dp === 'night' || dp === 'dusk' ? 'B' : 'A';
      try {
        await audio.init();
        if (location === scene.value?.location && floor.saveId)
          await audio.playByScene({
            location,
            characters: scene.value.people.map((p) => p.name),
            variant,
            ...(inCombat ? { situations: ['战斗'] } : {}),
          });
      } catch {
        ui.toast('场景音乐未能载入', 'warning');
      }
    },
    { immediate: true },
  );
  let lastFlightSaveId = floor.saveId;
  let seenFlightIds = new Set<string>((floor.view?.history ?? []).map((entry) => entry.id));

  watch(
    () => [floor.saveId, floor.view?.history ?? [], floor.view?.history.length ?? 0] as const,
    ([saveId, history]) => {
      if (!saveId || saveId !== lastFlightSaveId) {
        lastFlightSaveId = saveId;
        seenFlightIds = new Set(history.map((entry) => entry.id));
        return;
      }
      // 分支切换/回退时历史长度缩短或未增长，仅重新记账不起飞
      if (history.length <= seenFlightIds.size) {
        seenFlightIds = new Set(history.map((entry) => entry.id));
        return;
      }
      let gained = false;
      for (const entry of history) {
        if (seenFlightIds.has(entry.id)) continue;
        seenFlightIds.add(entry.id);
        if (entry.presentation?.notices?.some((notice) => notice.type === 'item_gen')) {
          gained = true;
        }
      }
      if (gained) emitFloorItemFlight();
    },
    { flush: 'post' },
  );

  onBeforeUnmount(() => {
    game.closeModal();
    game.characters = [];
    game.isGenerating = false;
  });
  return { floor, music, scene };
}
