/**
 * 实机测试数据的 Dexie 读写口（v31 `playtestEvents` / `playtestReports`）。
 *
 * 🔴 设备本地数据：不进 FullBackup / 单存档导出、删存档**不**级联（事件只挂 saveKey 摘要，不是外键）。
 * 🔴 写入**不进** `withSaveWriteLock`：采集绝不能和存档提交抢锁，丢一条指标好过拖慢一回合。
 */
import { getDatabase } from './database';
import { PLAYTEST_MAX_EVENTS, PLAYTEST_MAX_REPORTS } from '../playtest/playtest-projection';
import type {
  PlaytestEvent,
  PlaytestEventRecord,
  PlaytestReport,
  PlaytestReportRecord,
} from '../types/types-playtest';

export async function addPlaytestEvent(event: PlaytestEvent): Promise<void> {
  await getDatabase().playtestEvents.put({ ...event, uploadedAt: 0 });
}

export async function addPlaytestReport(report: PlaytestReport): Promise<void> {
  await getDatabase().playtestReports.put({ ...report, uploadedAt: 0 });
}

const strip = <T extends { uploadedAt: number }>(row: T): Omit<T, 'uploadedAt'> => {
  const { uploadedAt: _uploadedAt, ...rest } = row;
  return rest;
};

/** 最近 N 条事件 id（按时间倒序），供反馈关联上下文 */
export async function recentPlaytestEventIds(limit: number): Promise<string[]> {
  const rows = await getDatabase().playtestEvents.orderBy('at').reverse().limit(limit).toArray();
  return rows.map((row) => row.id);
}

export async function listPendingPlaytest(
  maxEvents: number,
  maxReports: number,
): Promise<{ events: PlaytestEvent[]; reports: PlaytestReport[] }> {
  const db = getDatabase();
  const [events, reports] = await Promise.all([
    db.playtestEvents.where('uploadedAt').equals(0).limit(maxEvents).toArray(),
    db.playtestReports.where('uploadedAt').equals(0).limit(maxReports).toArray(),
  ]);
  return {
    events: events.map((row) => strip(row) as PlaytestEvent),
    reports: reports.map((row) => strip(row) as PlaytestReport),
  };
}

export async function markPlaytestUploaded(
  eventIds: string[],
  reportIds: string[],
  at: number,
): Promise<void> {
  const db = getDatabase();
  await db.transaction('rw', db.playtestEvents, db.playtestReports, async () => {
    await db.playtestEvents.where('id').anyOf(eventIds).modify({ uploadedAt: at });
    await db.playtestReports.where('id').anyOf(reportIds).modify({ uploadedAt: at });
  });
}

/** 丢弃被中心服判为坏数据的一批（400），避免无限重试 */
export async function dropPlaytest(eventIds: string[], reportIds: string[]): Promise<void> {
  const db = getDatabase();
  await db.transaction('rw', db.playtestEvents, db.playtestReports, async () => {
    await db.playtestEvents.bulkDelete(eventIds);
    await db.playtestReports.bulkDelete(reportIds);
  });
}

export async function listAllPlaytest(): Promise<{
  events: PlaytestEvent[];
  reports: PlaytestReport[];
}> {
  const db = getDatabase();
  const [events, reports] = await Promise.all([
    db.playtestEvents.orderBy('at').toArray(),
    db.playtestReports.orderBy('at').toArray(),
  ]);
  return {
    events: events.map((row) => strip(row) as PlaytestEvent),
    reports: reports.map((row) => strip(row) as PlaytestReport),
  };
}

export async function countPlaytest(): Promise<{
  events: number;
  reports: number;
  pendingEvents: number;
  pendingReports: number;
  excerpts: number;
}> {
  const db = getDatabase();
  const [events, reports, pendingEvents, pendingReports, excerpts] = await Promise.all([
    db.playtestEvents.count(),
    db.playtestReports.count(),
    db.playtestEvents.where('uploadedAt').equals(0).count(),
    db.playtestReports.where('uploadedAt').equals(0).count(),
    db.playtestReports.filter((row) => row.excerpt !== undefined).count(),
  ]);
  return { events, reports, pendingEvents, pendingReports, excerpts };
}

/**
 * 环形上限：超出时按时间淘汰最旧的，**已上传的优先淘汰**（待上传的是还没送到的数据）。
 */
export async function trimPlaytest(
  maxEvents = PLAYTEST_MAX_EVENTS,
  maxReports = PLAYTEST_MAX_REPORTS,
): Promise<void> {
  const db = getDatabase();
  const trim = async <T extends { id: string; at: number; uploadedAt: number }>(
    table: {
      count(): Promise<number>;
      toArray(): Promise<T[]>;
      bulkDelete(ids: string[]): Promise<void>;
    },
    max: number,
  ) => {
    const total = await table.count();
    if (total <= max) return;
    const rows = await table.toArray();
    rows.sort((a, b) => Number(a.uploadedAt === 0) - Number(b.uploadedAt === 0) || a.at - b.at);
    await table.bulkDelete(rows.slice(0, total - max).map((row) => row.id));
  };
  await trim<PlaytestEventRecord>(db.playtestEvents, maxEvents);
  await trim<PlaytestReportRecord>(db.playtestReports, maxReports);
}

export async function clearPlaytest(): Promise<void> {
  const db = getDatabase();
  await db.transaction('rw', db.playtestEvents, db.playtestReports, async () => {
    await db.playtestEvents.clear();
    await db.playtestReports.clear();
  });
}
