import { computed, ref, shallowRef, watch, type Ref } from 'vue';
import { combatRoster, type CombatSetup } from '@engine/turn/combat/model';
import type { BattleCommand } from '@engine/turn/combat/battle';
import { battleContentWarning } from '@engine/turn/combat/checkpoint';
import { useNsfwEnabled } from '../composables/useNsfwText';
import { useSettingsStore } from '../stores/settings-store';
import type { FloorBattle } from '../components/game/combat/floor-battle';
import type { useTurnGame } from './use-turn-game';

const continueStory = '请依据战报续写战后的故事。';

/** 面板只保存打开状态。正在行动的角色、战报和回合都随楼层恢复。 */
export function useFloorBattle(
  game: ReturnType<typeof useTurnGame>,
  ready: Ref<boolean>,
  confirmReplace: (reason: string) => Promise<boolean>,
  showStory: () => void,
) {
  const { active, busy, currentBattle, view, battleEnabled, input, draft, stale } = game;
  const explicit = useNsfwEnabled();
  const settings = useSettingsStore();
  const panel = ref<'closed' | 'open' | 'minimized'>('closed');
  const open = computed(() => panel.value === 'open');
  const setup = shallowRef<CombatSetup>();
  const error = ref('');
  const roster = computed(() => {
    if (panel.value === 'closed' || !active.value || currentBattle.value) return [];
    return combatRoster({ ...active.value.data, creation: view.value?.history[0]?.data.creation });
  });
  function close() {
    panel.value = 'closed';
    setup.value = undefined;
    error.value = '';
  }
  watch([() => active.value?.saveId, ready, game.library], close);
  watch(currentBattle, (next, previous) => {
    if (previous && !next) close();
  });
  watch([battleEnabled, () => active.value?.id], ([enabled], [, oldId]) => {
    if (!enabled || (!currentBattle.value && oldId !== active.value?.id)) close();
  });
  function showBattle() {
    if (
      !battleEnabled.value ||
      !ready.value ||
      (!currentBattle.value && game.blocked.value && !game.hostingBattle.value)
    )
      return;
    error.value = '';
    panel.value = 'open';
  }
  async function execute(
    action: BattleCommand | { kind: 'abandon' } | { kind: 'restart' },
    nextAction = '',
  ) {
    if (busy.value || !ready.value || !open.value) return;
    error.value = '';
    if (draft.value && !stale.value) {
      error.value = '请先在故事区处理当前草稿。';
      return;
    }
    try {
      if (action.kind === 'abandon' || action.kind === 'restart') {
        const parent = active.value?.parentId;
        const checkpoint = currentBattle.value;
        if (!checkpoint || !parent) return;
        const restart = action.kind === 'restart';
        if (restart && settings.settings.floorCombatMode !== 'independent')
          throw new Error('请先切回独立战斗，再重开本场。');
        if (restart && checkpoint.explicit && !explicit()) throw new Error(battleContentWarning);
        if (
          checkpoint.phase === 'pending' &&
          !(await confirmReplace('将返回本场战斗开始前的楼层。'))
        )
          return;
        if (!open.value || !ready.value || busy.value || currentBattle.value !== checkpoint) return;
        const connection = game.selection.value;
        const saveId = active.value?.saveId;
        await game.checkout(parent, true);
        if (active.value?.saveId !== saveId || active.value?.id !== parent) return;
        close();
        if (restart && ready.value && battleEnabled.value) {
          // 重新进入原就绪页。重开前的战斗楼留在原分支，确认开战之前不请求主持人。
          game.selection.value = connection;
          setup.value = checkpoint.setup;
          panel.value = 'open';
        }
        return;
      }
      if (action.kind === 'start' && !(await confirmReplace('开战后将暂存战斗进度。'))) return;
      const storyInput = nextAction.trim() || continueStory;
      if (
        action.kind === 'confirm' &&
        currentBattle.value?.phase === 'pending' &&
        input.value &&
        input.value !== storyInput &&
        !(await confirmReplace('确认后将发送战报和战后行动。'))
      )
        return;
      if (!open.value || busy.value || !ready.value) return;
      if (action.kind !== 'confirm' || currentBattle.value?.phase !== 'pending')
        await game.playBattle(action);
      if (action.kind === 'confirm' && currentBattle.value?.phase === 'pending' && ready.value) {
        close();
        showStory();
        input.value = storyInput;
        await game.generate('next');
      }
    } catch (cause) {
      error.value = cause instanceof Error ? cause.message : '战斗操作失败';
    }
  }
  const battle = computed<FloorBattle>(() => {
    const checkpoint = currentBattle.value;
    const locked = !!checkpoint?.explicit && !explicit();
    return {
      open: open.value && ready.value,
      minimized:
        ready.value &&
        !open.value &&
        (panel.value === 'minimized' || !!checkpoint || game.hostingBattle.value),
      phase: checkpoint?.phase ?? 'setup',
      roster: roster.value,
      setup: !locked && !checkpoint ? setup.value : undefined,
      locked,
      state: locked ? undefined : checkpoint?.state,
      actor: locked ? undefined : checkpoint?.state.meta.pendingPlayerUnit,
      flow: locked ? [] : (checkpoint?.flow ?? []),
      busy: busy.value,
      hosting: game.hostingBattle.value,
      error:
        error.value ||
        (locked ? battleContentWarning : game.hostingBattle.value ? '' : game.error.value),
      start: (setup) => void execute({ kind: 'start', setup }),
      act: (text) => void execute({ kind: 'act', text }),
      resume: () => void execute({ kind: 'resume' }),
      stop: game.stopBattle,
      abandon: () => void execute({ kind: 'abandon' }),
      restart: () => void execute({ kind: 'restart' }),
      confirm: (text) => void execute({ kind: 'confirm' }, text),
      minimize: () => {
        panel.value = 'minimized';
      },
      close,
    };
  });
  return { battle, showBattle };
}
