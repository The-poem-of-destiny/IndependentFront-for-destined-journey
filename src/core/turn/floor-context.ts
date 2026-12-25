import { z } from 'zod';
import { parseGameTime } from '../time/time-system';
import { outlineToEvents } from '../plot/outline-events';
import type { MemoryRecord, PlotEvent, PlotOutline } from '../types/types';
import { activeRole, type CreatedRole } from './creation';
import { row, type Row } from './actions/shared';

/** 原卡允许单位数月、日和小时，以及「星期天」。 */
export function floorTime(clock: string) {
  const date = parseGameTime(
    clock
      .replace('星期天', '周日')
      .replace('星期', '周')
      .replace(/-(\d)(?=月|日|:)/g, '-0$1'),
  );
  if (
    !date ||
    date.month < 1 ||
    date.month > 12 ||
    date.day < 1 ||
    date.day > 31 ||
    date.hour >= 24 ||
    date.minute >= 60
  ) {
    return null;
  }
  const check = new Date(0);
  check.setUTCFullYear(date.year, date.month - 1, date.day);
  return check.getUTCFullYear() === date.year &&
    check.getUTCMonth() === date.month - 1 &&
    check.getUTCDate() === date.day
    ? date
    : null;
}

const names = z.array(z.string());
const range = z.object({ start: z.string(), end: z.string() });
const memory = z.looseObject({
  id: z.string(),
  content: z.string(),
  hiddenLine: z.string().catch(''),
  realTimestamp: z.number(),
  createdAt: z.number(),
  timeRange: range,
  keywords: names,
  relatedCharacterIds: names,
  importance: z.number(),
  embedding: z.array(z.number()).optional(),
});

export function floorMemories(meta: Row, saveId: string): MemoryRecord[] {
  if (!Array.isArray(meta.memories)) return [];
  return meta.memories.flatMap((value) => {
    const result = memory.safeParse(value);
    return result.success ? [{ ...result.data, saveId } as MemoryRecord] : [];
  });
}

const chapter = z.object({
  title: z.string(),
  summary: z.string().catch(''),
  status: z.enum(['pending', 'active', 'completed']).catch('pending'),
  npcAgendas: z.string().optional(),
  ifAbsent: z.string().optional(),
  keyEvents: z
    .array(
      z.object({
        title: z.string(),
        description: z.string().catch(''),
        triggerHint: z.string().optional(),
        completeHint: z.string().optional(),
        failHint: z.string().optional(),
        timeWindow: range.optional(),
      }),
    )
    .catch([]),
});
const event = z.looseObject({
  id: z.string(),
  title: z.string(),
  description: z.string(),
  status: z.enum(['pending', 'active', 'completed', 'skipped', 'failed']),
  visibility: z.enum(['hidden', 'revealed']),
  childrenIds: names,
  order: z.number(),
  relatedCharacterIds: names,
  worldLineChanged: z.boolean(),
  depth: z.number(),
  createdAt: z.number(),
  updatedAt: z.number(),
});
const text = (value: unknown) => (typeof value === 'string' ? value : '');

/** 读建档时冻结的中文字段。没有事件编辑时，稳定编号让每次读档看到同一棵树。 */
export function floorPlot(meta: Row, saveId: string, creation?: CreatedRole, stat: Row = {}) {
  let source: Row = {};
  try {
    source = row(JSON.parse(activeRole(creation, meta)?.plot || '{}'));
  } catch {
    // 纯文本大纲仍按原文进入上下文，不猜测章节。
  }
  const rawMode = row(source.剧情设置).mode;
  const mode = rawMode === 'main' || rawMode === 'side' ? rawMode : 'off';
  const raw = row(source.已确认大纲);
  const chapters = z.array(chapter).catch([]).parse(raw.章节);
  let seq = 0;
  const events = Array.isArray(meta.plotEvents)
    ? meta.plotEvents.flatMap((value) => {
        const result = event.safeParse(value);
        return result.success ? [{ ...result.data, saveId } as PlotEvent] : [];
      })
    : outlineToEvents(chapters, saveId, () => 'chapter-event-' + ++seq, 0);
  // 原卡有独立的当前事件和已完成事件。按名称关联已确认大纲，未列入大纲的照常显示。
  const current = row(stat.事件);
  const finished = new Set(
    Array.isArray(current.已完成事件) ? current.已完成事件.map(text).filter(Boolean) : [],
  );
  const active = text(current.标题);
  if (active && current.结束 === true) finished.add(active);
  const titles = new Set(finished);
  if (active && current.开启 === true) titles.add(active);
  for (const title of titles) {
    const existing = events.find((e) => e.title === title);
    const status = finished.has(title) ? 'completed' : 'active';
    if (existing) {
      existing.status = status;
      existing.visibility = 'revealed';
      if (title === active && text(current.阶段)) existing.description = text(current.阶段);
    } else {
      events.push({
        id: 'card-event-' + title,
        saveId,
        title,
        description: title === active ? text(current.阶段) : '',
        order: events.length,
        status,
        visibility: 'revealed',
        childrenIds: [],
        relatedCharacterIds: [],
        // 独立事件没有上级章节，按关键事件显示，避免时间线把它折成空章节。
        depth: 1,
        worldLineChanged: false,
        createdAt: 0,
        updatedAt: 0,
      });
    }
  }
  // 子事件的推进同时揭示所属章节。章内尚有未完成的关键事件时，不擅自宣告整章结束。
  const byId = new Map(events.map((e) => [e.id, e]));
  for (const parent of events) {
    if (parent.depth !== 0 || !parent.childrenIds.length) continue;
    const children = parent.childrenIds.map((id) => byId.get(id));
    if (!children.some((child) => child?.visibility === 'revealed')) continue;
    parent.visibility = 'revealed';
    if (parent.status === 'pending')
      parent.status = children.every((child) => child?.status === 'completed')
        ? 'completed'
        : 'active';
  }
  const outline: PlotOutline | undefined = Object.keys(raw).length
    ? {
        id: 'opening',
        saveId,
        mode,
        confirmed: true,
        title: text(raw.标题),
        summary: text(raw.摘要),
        content: text(raw.正文),
        directionAnchors: text(raw.方向),
        version: 1 + events.filter((e) => e.worldLineChanged).length,
        timeRange: range.catch({ start: '', end: '' }).parse(raw.时间范围),
        chapters: chapters.map(({ title, summary, status }) => {
          const top = events.find((e) => e.depth === 0 && (e.chapterTitle || e.title) === title);
          if (top?.status === 'active' || top?.status === 'completed') status = top.status;
          return { title, summary, status };
        }),
        createdAt: 0,
        updatedAt: 0,
      }
    : undefined;
  return { mode, outline, events };
}
