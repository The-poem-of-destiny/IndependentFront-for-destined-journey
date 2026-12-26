import { settleRandomEventTrigger } from '../random-events/random-event-scheduler';
import { scanEventTriggers } from '../story/marker-protocol';
import { cardDay } from '../time/card-date';
import { GAME_EPOCH_YEAR, type GameTime } from '../time/time-system';
import type { RandomEventSaveFlags } from '../types/types-random-events';
import { row } from './actions/shared';
import { floorTime } from './floor-context';
import type { FloorData } from './floor-store';
import { floorResponseMetadata } from './settle';

/** 保存掷骰后的快照和本次真正提供的名字，不复制包内详情。重算不重新掷骰。 */
export type EventState = {
  day: number;
  flags: RandomEventSaveFlags;
  /** 旧楼层没有这份名单，空数组则明确表示本轮没有候选。 */
  offered?: string[];
  disabled?: boolean;
};

export function floorEventDay(time: GameTime | null) {
  if (!time) return;
  const date = cardDay(time.year, time.month, time.day);
  if (date.getUTCMonth() !== time.month - 1) return;
  return (date.getTime() - Date.UTC(GAME_EPOCH_YEAR, 0, 1)) / 86400000;
}

/** 随机事件独立于主线。解析器已经排除了思考、示例和补丁内的回执。 */
export function settleFloorEvents(base: FloorData, data: FloorData, state?: EventState) {
  const receipts = /<event_trigger\b/i.test(data.raw)
    ? scanEventTriggers(floorResponseMetadata(data.raw, 'event_trigger'))
    : [];
  const warnings = data.runtime.warnings as string[];
  const name = receipts[0]?.name;
  if (receipts.length > 1) warnings.push('同一楼有多个随机事件回执，仅检查第一条');
  if (!state) {
    if (receipts.length) warnings.push('本轮未提供随机事件，已忽略回执');
    return;
  }
  const { day, flags, offered } = state;
  let next = flags;
  if (state.disabled) {
    // 停用期间跨过的天数不补掷，原有候选、足迹与触发记录原样保留。
    const clock = row(data.stat.世界).时间;
    const time = typeof clock === 'string' && floorTime(clock);
    if (time) next = { ...flags, lastRollDay: floorEventDay(time) ?? day };
    if (receipts.length) warnings.push('随机事件已关闭，已忽略回执');
  } else if (offered === undefined) {
    // 仅为旧楼层重算保留原有标题判定，不能把旧规则带入新回合。
    const event = row(data.stat.事件);
    const before = row(base.stat.事件);
    if (event.开启 === true && (before.开启 !== true || event.标题 !== before.标题))
      next = settleRandomEventTrigger(flags, String(event.标题 ?? ''), day)?.flags ?? flags;
  } else if (receipts.length) {
    const settled =
      name && offered.includes(name) ? settleRandomEventTrigger(flags, name, day) : null;
    if (settled) next = settled.flags;
    else warnings.push('随机事件回执与本轮候选不符，已忽略');
  }
  data.runtime.meta = { ...row(data.runtime.meta), randomEvents: next };
}
