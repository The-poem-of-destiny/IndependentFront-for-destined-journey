import type { Floor } from '@engine/turn/floor-store';
import type {
  RandomEventRollContext,
  RandomEventSaveFlags,
} from '@engine/types/types-random-events';
import { getMapIndex } from '@engine/map/map-runtime';
import { resolveTileByLocation } from '@engine/map/map-index';
import { getRandomEventPack } from '@engine/random-events/random-event-runtime';
import { buildRandomEventOffer } from '@engine/random-events/random-event-context';
import { armFirstVisitEvent, rollRandomEvents } from '@engine/random-events/random-event-scheduler';
import { resolveRandomEventPlaceKey } from '@engine/random-events/random-event-snapshot';
import { getSeason, getTimeOfDay, GAME_EPOCH_YEAR } from '@engine/time/time-system';
import { row, visible } from '@engine/turn/actions/shared';
import { turnScene } from './turn-overview';

/** 与原卡旅行、日历一样按公历推进。初始化只记录今天，不补掷过往年份。 */
export function floorEventContext(floor: Floor) {
  const { stat, runtime } = floor.data;
  const { time, location } = turnScene(floor.data, (str) => str ?? '');
  if (!time) return;
  const date = new Date(0);
  date.setUTCFullYear(time.year, time.month - 1, time.day);
  if (date.getUTCMonth() !== time.month - 1) return;
  const day = (date.getTime() - Date.UTC(GAME_EPOCH_YEAR, 0, 1)) / 86400000;
  const level = row(stat.主角).等级;
  const tileId = resolveTileByLocation(getMapIndex(), location, undefined);
  const pluginVariables = row(row(runtime.meta).pluginVariables);
  const variables = Object.keys(pluginVariables).length ? { ...stat, ...pluginVariables } : stat;
  const ctx: RandomEventRollContext = {
    locationPath: location,
    placeKey: resolveRandomEventPlaceKey(tileId ?? undefined, location),
    playerLevel: typeof level === 'number' ? level : undefined,
    season: getSeason(time.month),
    timeOfDay: getTimeOfDay(time),
    variables,
    quests: Object.fromEntries(
      visible(stat.任务列表).map(({ name, item }) => [name, String(item.状态 ?? '')]),
    ),
    affections: Object.fromEntries(
      visible(stat.关系列表).flatMap(({ name, item }) =>
        typeof item.好感度 === 'number' ? [[name, item.好感度]] : [],
      ),
    ),
  };
  const flags = row(row(runtime.meta).randomEvents) as RandomEventSaveFlags;
  return { day, ctx, flags };
}

export function floorEventOffers(
  floor: Floor,
  frequency: number,
  previous?: { flags: RandomEventSaveFlags; day: number },
) {
  const { config, defs } = getRandomEventPack();
  if (!defs.length) return;
  const context = floorEventContext(floor);
  if (!context) return;
  const { day, ctx } = context;
  if (previous) {
    return {
      ...previous,
      offer: buildRandomEventOffer(defs, config, previous.flags, ctx, previous.day),
    };
  }
  const args = { saveSeed: floor.saveId, currentDay: day, frequency };
  let flags = rollRandomEvents(defs, config, context.flags, ctx, args) ?? context.flags;
  if (ctx.placeKey)
    flags = armFirstVisitEvent(defs, flags, ctx, { ...args, placeKey: ctx.placeKey }) ?? flags;
  const offer = buildRandomEventOffer(defs, config, flags, ctx, day);
  return { flags, day, offer };
}
