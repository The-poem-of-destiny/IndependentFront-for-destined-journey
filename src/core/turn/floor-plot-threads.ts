import { z } from 'zod';
import { stripStoryBackgrounds } from '../story/story-backgrounds';
import {
  applyThreadDeclarations,
  applyThreadUpdates,
  applyPlotThreadRevealed,
  evaluatePlotThreadGate,
  type PlotThreadFlags,
  type PlotThreadNode,
} from '../plot/plot-threads';
import { fromEpochMinutes, toGregorianEpochMinutes } from '../time/time-system';
import { row, safeKey, type Row } from './actions/shared';
import { LOCAL_COMBAT_ENABLED } from './actions/combat';
import { floorPlot, floorTime } from './floor-context';
import type { FloorData } from './floor-store';
import type { TurnView } from './session';

const names = z.array(z.string());
const node = z.object({
  name: z.string(),
  gist: z.string(),
  thread: z.string(),
  motive: z.string(),
  status: z.enum(['active', 'resolved', 'dissolved', 'dormant']),
  foreshadows: names,
  payoffs: names,
  involvedNpcs: names,
  visibility: z.enum(['hidden', 'revealed']),
  seededAt: z.number(),
  resolvedAt: z.number().optional(),
  revealLevel: z.enum(['seed', 'partial', 'full']).optional(),
  truth: z.string().optional(),
  payoffPlan: z.string().optional(),
});

function validTitle(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    safeKey(value) &&
    !Object.prototype.hasOwnProperty.call(Object.prototype, value.trim())
  );
}

type FloorThreadFlags = PlotThreadFlags & { calendar: 'gregorian' };

/** 只读已形成的事件线。未识别的扩展字段留在原卡数据中。 */
export function floorThreads(meta: Row, stat: Row): FloorThreadFlags {
  const source = row(meta.plotThreads ?? stat.plotThreads);
  const nodes: Record<string, PlotThreadNode> = {};
  for (const [key, value] of Object.entries(row(source.nodes))) {
    if (!validTitle(key)) continue;
    const result = node.safeParse(value);
    if (!result.success || result.data.name !== key) continue;
    const entry = result.data;
    if (source.calendar !== 'gregorian') {
      // 旧楼按每月 30 天编码，必须先解出原年月日，不能直接套用公历纪元。
      entry.seededAt = toGregorianEpochMinutes(fromEpochMinutes(entry.seededAt));
      if (entry.resolvedAt !== undefined)
        entry.resolvedAt = toGregorianEpochMinutes(fromEpochMinutes(entry.resolvedAt));
    }
    nodes[key] = entry;
  }
  return {
    calendar: 'gregorian',
    nodes,
    ...(typeof source.lastAdvancedTurn === 'number'
      ? { lastAdvancedTurn: source.lastAdvancedTurn }
      : {}),
    ...(typeof source.lastCommittedTurn === 'number'
      ? { lastCommittedTurn: source.lastCommittedTurn }
      : {}),
  };
}

const time = (stat: Row) => {
  const clock = row(stat.世界).时间;
  return typeof clock === 'string' ? floorTime(clock) : null;
};

/**
 * 主线从本次已确认的原卡事件推进。记录只随楼层落盘，重抽、撤销和修正均从所选父楼重算。
 * 没有报告的动机、伏笔和关联人物保持未填写，不用额外模型请求补写。
 */
export function advanceFloorThreads(
  parent: TurnView,
  data: FloorData,
): FloorThreadFlags | undefined {
  const creation = parent.history[0]?.data.creation;
  const base = parent.floor.data;
  const meta = row(base.runtime.meta);
  if (!creation?.plot && !meta.plot) return;
  const plot = floorPlot(meta, parent.floor.saveId, creation, base.stat);
  if (plot.mode !== 'main') return;
  const currentTime = time(base.stat);
  const nextTime = time(data.stat);
  if (!currentTime || !nextTime) return;
  const turnNo = parent.history.filter((h) => h.kind === 'story').length + 1;
  const flags = floorThreads(meta, base.stat);
  const actions = base.runtime.localActions;
  const gate = evaluatePlotThreadGate({
    saveId: parent.floor.saveId,
    turnNo,
    currentTime,
    flags,
    combatActive:
      LOCAL_COMBAT_ENABLED && Array.isArray(actions) && actions.some((a) => row(a).attack === true),
    mode: 'main',
    outlineTitle: plot.outline?.title,
    chapterTitles: plot.outline?.chapters.map((c) => c.title),
    chapterEventTitles: plot.events.flatMap((e) => (e.chapterTitle ? [e.chapterTitle] : [])),
    pendingEvents: plot.events,
    activeEventCount: plot.events.filter((e) => e.status === 'active').length,
  });

  const event = row(data.stat.事件);
  const last = row(base.stat.事件);
  const active =
    validTitle(event.标题) && (event.开启 === true || event.结束 === true) ? event.标题.trim() : '';
  const completed = new Set(
    Array.isArray(event.已完成事件) ? event.已完成事件.filter(validTitle).map((s) => s.trim()) : [],
  );
  if (active && event.结束 === true) completed.add(active);
  const previous = new Set(Array.isArray(last.已完成事件) ? last.已完成事件 : []);
  const next = new Set([...completed].filter((name) => !previous.has(name)));
  if (
    active &&
    (active !== last.标题 || event.阶段 !== last.阶段 || last.开启 !== true || !flags.nodes[active])
  )
    next.add(active);
  const when = toGregorianEpochMinutes(nextTime);
  const declarations = gate.allowed
    ? [...next].map((name) => {
        const anchor = plot.events.find((e) => e.title === name);
        const stage = name === active && typeof event.阶段 === 'string' ? event.阶段 : '';
        return {
          name,
          gist: stage || flags.nodes[name]?.gist || name,
          status: 'active' as const,
          thread: anchor?.chapterTitle || flags.nodes[name]?.thread || plot.outline?.title || '',
          involvedNpcs: anchor?.relatedCharacterIds ?? [],
        };
      })
    : [];
  const advanced = applyThreadDeclarations(flags, declarations, when);
  // 进行中的战斗只阻止建立新节点，已经有明确结局的旧节点可以照常结算。
  const updates = [...completed]
    .filter((name) => advanced.flags.nodes[name])
    .map((name) => ({ name, status: 'resolved' as const }));
  const settled = applyThreadUpdates(advanced.flags, updates, when);
  const prose = stripStoryBackgrounds(data.text);
  const visible = Object.keys(settled.flags.nodes).filter((name) => prose.includes(name));
  const revealed = applyPlotThreadRevealed(settled.flags, visible);
  if (!advanced.accepted.length && !settled.settled.length && !revealed.revealed.length) return;
  const lastAdvancedTurn = advanced.accepted.length ? turnNo : flags.lastAdvancedTurn;
  return {
    calendar: 'gregorian',
    nodes: revealed.flags.nodes,
    lastCommittedTurn: turnNo,
    ...(lastAdvancedTurn !== undefined ? { lastAdvancedTurn } : {}),
  };
}
