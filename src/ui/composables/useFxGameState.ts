/**
 * useFxGameState — 把游戏状态投影成 `<html>` 上的氛围属性，供特效 CSS 挂钩
 *
 * 写入的属性（只在特效闸门打开时存在）：
 * - `data-fx-daypart` = dawn | dusk | night（白天不写 —— 白天即今天的界面）
 * - `data-fx-weather` = rain | fog（认不出的天气不写）
 * - `data-fx-combat`  = on（战斗中）
 *
 * 闸门关闭 / 组件卸载时全部移除。只由 `FxGameLayer` 调用一次（属性是全局的，
 * 多处调用会互相抢写）；别处需要回合数直接用 `settledTurnOf()`。
 */
import { computed, onScopeDispose, watch, type ComputedRef } from 'vue';
import { row } from '@engine/turn/actions/shared';
import { floorTime } from '@engine/turn/floor-context';
import { useGameStore } from '../stores/game-store';
import { useFloorUI, type FloorUI } from '../lib/floor-ui';
import { resolveSceneWeather } from '../lib/scene-image-seams';
import { useFxEnabled } from '../lib/fx-gate';
import {
  daypartOf,
  settledTurnOf,
  weatherKindOf,
  type FxDaypart,
  type FxWeatherKind,
} from '../lib/fx-game-state';

const DAYPART_ATTR = 'data-fx-daypart';
const WEATHER_ATTR = 'data-fx-weather';
const COMBAT_ATTR = 'data-fx-combat';

export interface FxGameState {
  daypart: ComputedRef<FxDaypart>;
  weather: ComputedRef<FxWeatherKind | null>;
  inCombat: ComputedRef<boolean>;
  generating: ComputedRef<boolean>;
  settledTurn: ComputedRef<number>;
}

function setAttr(name: string, value: string | null): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  if (value === null) root.removeAttribute(name);
  else if (root.getAttribute(name) !== value) root.setAttribute(name, value);
}

function clearAttrs(): void {
  setAttr(DAYPART_ATTR, null);
  setAttr(WEATHER_ATTR, null);
  setAttr(COMBAT_ATTR, null);
}

function floorInCombat(floor: FloorUI): boolean {
  const world = row(floor.stat.世界);
  const combat = row(floor.stat.战斗);
  if (combat.进行中 === true || world.战斗中 === true) return true;
  if (typeof world.状态 === 'string' && world.状态.includes('战斗')) return true;
  const latest = floor.view?.history[floor.view.history.length - 1];
  return Boolean(latest?.presentation?.notices?.some((notice) => notice.type === 'combat'));
}

export function useFxGameState(): FxGameState {
  const game = useGameStore();
  const floor = useFloorUI();
  const enabled = useFxEnabled();

  const daypart = computed(() => {
    if (floor?.active) {
      const world = row(floor.stat.世界);
      const timeText = typeof world.时间 === 'string' ? world.时间 : '';
      return daypartOf(floorTime(timeText));
    }
    return daypartOf(game.gameTime);
  });
  const weather = computed(() => {
    if (floor?.active) {
      const world = row(floor.stat.世界);
      const label = typeof world.天气 === 'string' ? world.天气 : '';
      return weatherKindOf(label);
    }
    return weatherKindOf(resolveSceneWeather(game.saveProfile));
  });
  const inCombat = computed(() => {
    if (floor?.active) return floorInCombat(floor);
    return Boolean(game.isInCombat);
  });
  const generating = computed(() => {
    if (floor?.active) return Boolean(floor.blocked) || Boolean(game.isGenerating);
    return Boolean(game.isGenerating);
  });
  const settledTurn = computed(() => {
    if (floor?.active) {
      return floor.view?.history.filter((entry) => entry.kind !== 'local').length ?? 0;
    }
    return settledTurnOf(game.messages ?? []);
  });

  watch(
    [enabled, daypart, weather, inCombat],
    ([on, dp, wx, combat]) => {
      if (!on) {
        clearAttrs();
        return;
      }
      setAttr(DAYPART_ATTR, dp === 'day' ? null : dp);
      setAttr(WEATHER_ATTR, wx);
      setAttr(COMBAT_ATTR, combat ? 'on' : null);
    },
    { immediate: true },
  );

  onScopeDispose(clearAttrs);

  return { daypart, weather, inCombat, generating, settledTurn };
}
