import { expect, it } from 'vitest';
import { row } from '@engine/turn/actions/shared';
import { floorEventDay, settleFloorEvents } from '@engine/turn/event-receipt';
import { floorTime } from '@engine/turn/floor-context';
import type { FloorData } from '@engine/turn/floor-store';

function floor(raw = ''): FloorData {
  return {
    contentId: '测试',
    input: '',
    text: '正文',
    raw:
      '<gametxt>正文</gametxt>' +
      raw +
      '<UpdateVariable><JSONPatch>[]</JSONPatch></UpdateVariable>',
    operations: [],
    stat: {},
    runtime: { warnings: [], meta: { persona: '旅人' } },
  };
}

const snapshot = {
  day: 7,
  flags: { pending: [{ name: '相逢', armedDay: 7, priority: 1, brief: '故人' }] },
};

it('旧楼重算保留原有回执依据，新楼候选为空时主线同名也不消费池中条目', () => {
  const legacy = floor();
  legacy.stat.事件 = { 开启: true, 标题: '相逢' };
  const current = structuredClone(legacy);
  settleFloorEvents(floor(), legacy, snapshot);
  expect(legacy.runtime.meta).toMatchObject({
    persona: '旅人',
    randomEvents: { fired: { 相逢: { count: 1, lastDay: 7 } } },
  });
  settleFloorEvents(floor(), current, { ...snapshot, offered: [] });
  expect(row(current.runtime.meta).randomEvents).toEqual(snapshot.flags);
});

it('没有调度快照时忽略回执，不创建随机事件状态', () => {
  const data = floor('<event_trigger name="相逢"/>');
  settleFloorEvents(floor(), data);
  expect(data.runtime.meta).toEqual({ persona: '旅人' });
  expect(data.runtime.warnings).toEqual(['本轮未提供随机事件，已忽略回执']);
});

it('编年史的引文不算事件回执，重复回执只结算一次', () => {
  const tag = '<event_trigger name="相逢"/>';
  const quote = '<character_updates>' + JSON.stringify([{ summary: tag }]) + '</character_updates>';
  const data = floor(quote + tag + tag);
  settleFloorEvents(floor(), data, { ...snapshot, offered: ['相逢'] });
  expect(data.runtime.warnings).toEqual(['同一楼有多个随机事件回执，仅检查第一条']);
  expect(data.runtime.meta).toMatchObject({ randomEvents: { fired: { 相逢: { count: 1 } } } });
  const quotedOnly = floor(quote);
  settleFloorEvents(floor(), quotedOnly, { ...snapshot, offered: ['相逢'] });
  expect(row(quotedOnly.runtime.meta).randomEvents).toEqual(snapshot.flags);
  expect(quotedOnly.runtime.warnings).toEqual([]);
});

it('事件日期沿用楼层公历，跳过不存在的日期', () => {
  const day = (value: string) => floorEventDay(floorTime(value + '-星期日-8:00')!);
  expect(day('488年-2月-29日')).toBe(59);
  expect(day('488年-3月-1日')).toBe(60);
  expect(day('489年-2月-29日')).toBeUndefined();
});
