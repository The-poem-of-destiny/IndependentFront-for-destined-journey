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
import { getSeason, getTimeOfDay } from '@engine/time/time-system';
import { floorEventDay, type EventState } from '@engine/turn/event-receipt';
import { row, visible } from '@engine/turn/actions/shared';
import { turnScene } from './turn-overview';

/** 与原卡旅行、日历一样按公历推进。初始化只记录今天，不补掷过往年份。 */
export function floorEventContext(floor: Floor) {
  const { stat, runtime } = floor.data;
  const { time, location } = turnScene(floor.data, (str) => str ?? '');
  if (!time) return;
  const day = floorEventDay(time);
  if (day === undefined) return;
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
  previous?: EventState,
  enabled = true,
) {
  const { config, defs } = getRandomEventPack();
  if (!defs.length) return;
  const context = floorEventContext(floor);
  if (!context) return;
  const { day, ctx } = context;
  if (previous) {
    const offer = previous.disabled
      ? []
      : buildRandomEventOffer(defs, config, previous.flags, ctx, previous.day);
    return {
      state: previous,
      offer: offer.filter(({ name }) => previous.offered?.includes(name) ?? true),
    };
  }
  if (!enabled) {
    if (context.flags.lastRollDay === undefined) return;
    return { state: { flags: context.flags, day, offered: [], disabled: true }, offer: [] };
  }
  const args = { saveSeed: floor.saveId, currentDay: day, frequency };
  let flags = rollRandomEvents(defs, config, context.flags, ctx, args) ?? context.flags;
  if (ctx.placeKey)
    flags = armFirstVisitEvent(defs, flags, ctx, { ...args, placeKey: ctx.placeKey }) ?? flags;
  const offer = buildRandomEventOffer(defs, config, flags, ctx, day);
  return { state: { flags, day, offered: offer.map(({ name }) => name) }, offer };
}
