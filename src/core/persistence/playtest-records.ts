/**
 * 实机测试数据的 Dexie 读写口（v37 `playtestEvents` / `playtestReports`）。
 *
 * 🔴 设备本地数据：不进 FullBackup / 单存档导出、删存档**不**级联（事件只挂 saveKey 摘要，不是外键）。
 * 🔴 写入**不进** `withSaveWriteLock`：采集绝不能和存档提交抢锁，丢一条指标好过拖慢一回合。
 */
import { getDatabase } from './database';
import { PLAYTEST_MAX_EVENTS, PLAYTEST_MAX_REPORTS } from '../playtest/playtest-projection';
import type {
  PlaytestEvent,
  PlaytestEventRecord,
  PlaytestLocalRecordMeta,
  PlaytestReport,
  PlaytestReportRecord,
} from '../types/types-playtest';

const PLAYTEST_QUARANTINED_UPLOADED_AT = -1;

export interface PlaytestRecordScope {
  /** 登录账号归属键；`null` 表示未登录本机数据；省略表示不过滤 */
  ownerKey?: string | null;
  /** 测试批次标签；省略表示不过滤 */
  cohort?: string | null;
  /** 已关闭测试期的水位线时间戳：不早于该时刻的旧期积压不再自动跨期上传 */
  afterAt?: number;
}

export interface PlaytestRecentFilter extends PlaytestRecordScope {
  /** 仅关联同存档（或同为无存档语境）的事件，防止跨存档串回合（PT-08） */
  saveKey?: string | null;
}

export interface PlaytestCohortSummary {
  /** 批次标识；无批次标签的历史记录为 null */
  cohort: string | null;
  events: number;
  reports: number;
  excerpts: number;
  earliestAt: number;
  latestAt: number;
}

export async function addPlaytestEvent(
  event: PlaytestEvent,
  scope?: Pick<PlaytestRecordScope, 'ownerKey' | 'cohort'>,
): Promise<void> {
  await getDatabase().playtestEvents.put({
    ...event,
    uploadedAt: 0,
    ...(scope && 'ownerKey' in scope ? { ownerKey: scope.ownerKey } : {}),
    ...(scope && 'cohort' in scope ? { cohort: scope.cohort } : {}),
  });
}

export async function addPlaytestReport(
  report: PlaytestReport,
  scope?: Pick<PlaytestRecordScope, 'ownerKey' | 'cohort'>,
): Promise<void> {
  await getDatabase().playtestReports.put({
    ...report,
    uploadedAt: 0,
    ...(scope && 'ownerKey' in scope ? { ownerKey: scope.ownerKey } : {}),
    ...(scope && 'cohort' in scope ? { cohort: scope.cohort } : {}),
  });
}

const strip = <T extends PlaytestLocalRecordMeta>(
  row: T,
): Omit<T, keyof PlaytestLocalRecordMeta> => {
  const {
    uploadedAt: _uploadedAt,
    ownerKey: _ownerKey,
    cohort: _cohort,
    quarantineError: _quarantineError,
    ...rest
  } = row;
  return rest;
};

function matchesScope(
  row: PlaytestLocalRecordMeta & { at: number },
  scope?: PlaytestRecordScope,
): boolean {
  if (!scope) return true;
  if (scope.ownerKey !== undefined && (row.ownerKey ?? null) !== scope.ownerKey) return false;
  if (scope.cohort !== undefined && (row.cohort ?? null) !== scope.cohort) return false;
  if (scope.afterAt !== undefined && row.at <= scope.afterAt) return false;
  return true;
}

/** 最近 N 条事件 id（按时间倒序），按账号、批次与存档隔离关联上下文（PT-01 / PT-08） */
export async function recentPlaytestEventIds(
  limit: number,
  filter?: PlaytestRecentFilter,
): Promise<string[]> {
  const rows = await getDatabase().playtestEvents.orderBy('at').reverse().toArray();
  const matched: string[] = [];
  for (const row of rows) {
    if (!matchesScope(row, filter)) continue;
    if (filter && filter.saveKey !== undefined && (row.saveKey ?? null) !== filter.saveKey)
      continue;
    matched.push(row.id);
    if (matched.length >= limit) break;
  }
  return matched;
}

export async function listPendingPlaytest(
  maxEvents: number,
  maxReports: number,
  scope?: PlaytestRecordScope,
): Promise<{ events: PlaytestEvent[]; reports: PlaytestReport[] }> {
  // 有明确上传作用域但未登录（ownerKey === null）时绝不自动上传未归属数据（PT-01）
  if (scope && 'ownerKey' in scope && !scope.ownerKey) {
    return { events: [], reports: [] };
  }
  const db = getDatabase();
  const [rawEvents, rawReports] = await Promise.all([
    db.playtestEvents.where('uploadedAt').equals(0).toArray(),
    db.playtestReports.where('uploadedAt').equals(0).toArray(),
  ]);
  rawEvents.sort((a, b) => a.at - b.at);
  rawReports.sort((a, b) => a.at - b.at);
  const events = rawEvents.filter((row) => matchesScope(row, scope)).slice(0, maxEvents);
  const reports = rawReports.filter((row) => matchesScope(row, scope)).slice(0, maxReports);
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

/**
 * 隔离被中心服 `400 INVALID_PLAYTEST_BATCH` 判定为数据校验失败的单条记录（PT-04）：
 * 不再自动进入待上传队列（防无限重试），但保留在本地数据库中供玩家导出反馈包。
 */
export async function quarantinePlaytest(
  eventIds: string[],
  reportIds: string[],
  reason: string,
): Promise<void> {
  const db = getDatabase();
  await db.transaction('rw', db.playtestEvents, db.playtestReports, async () => {
    if (eventIds.length > 0) {
      await db.playtestEvents.where('id').anyOf(eventIds).modify({
        uploadedAt: PLAYTEST_QUARANTINED_UPLOADED_AT,
        quarantineError: reason,
      });
    }
    if (reportIds.length > 0) {
      await db.playtestReports.where('id').anyOf(reportIds).modify({
        uploadedAt: PLAYTEST_QUARANTINED_UPLOADED_AT,
        quarantineError: reason,
      });
    }
  });
}

export async function countQuarantinedPlaytest(
  scope?: PlaytestRecordScope,
): Promise<{ events: number; reports: number }> {
  const db = getDatabase();
  const [events, reports] = await Promise.all([
    db.playtestEvents
      .where('uploadedAt')
      .equals(PLAYTEST_QUARANTINED_UPLOADED_AT)
      .filter((row) => matchesScope(row, scope))
      .count(),
    db.playtestReports
      .where('uploadedAt')
      .equals(PLAYTEST_QUARANTINED_UPLOADED_AT)
      .filter((row) => matchesScope(row, scope))
      .count(),
  ]);
  return { events, reports };
}

/** 丢弃指定的实机测试记录 */
export async function dropPlaytest(eventIds: string[], reportIds: string[]): Promise<void> {
  const db = getDatabase();
  await db.transaction('rw', db.playtestEvents, db.playtestReports, async () => {
    await db.playtestEvents.bulkDelete(eventIds);
    await db.playtestReports.bulkDelete(reportIds);
  });
}

export async function listAllPlaytest(scope?: PlaytestRecordScope): Promise<{
  events: PlaytestEvent[];
  reports: PlaytestReport[];
}> {
  const db = getDatabase();
  const [events, reports] = await Promise.all([
    db.playtestEvents.orderBy('at').toArray(),
    db.playtestReports.orderBy('at').toArray(),
  ]);
  return {
    events: events
      .filter((row) => matchesScope(row, scope))
      .map((row) => strip(row) as PlaytestEvent),
    reports: reports
      .filter((row) => matchesScope(row, scope))
      .map((row) => strip(row) as PlaytestReport),
  };
}

export async function countPlaytest(
  scope?: PlaytestRecordScope,
  pendingScope?: PlaytestRecordScope,
): Promise<{
  events: number;
  reports: number;
  pendingEvents: number;
  pendingReports: number;
  excerpts: number;
}> {
  const db = getDatabase();
  if (!scope && !pendingScope) {
    const [events, reports, pendingEvents, pendingReports, excerpts] = await Promise.all([
      db.playtestEvents.count(),
      db.playtestReports.count(),
      db.playtestEvents.where('uploadedAt').equals(0).count(),
      db.playtestReports.where('uploadedAt').equals(0).count(),
      db.playtestReports.filter((row) => row.excerpt !== undefined).count(),
    ]);
    return { events, reports, pendingEvents, pendingReports, excerpts };
  }
  const effectivePending = pendingScope ?? scope;
  const canHavePending = !(
    effectivePending &&
    'ownerKey' in effectivePending &&
    !effectivePending.ownerKey
  );
  const [allEvents, allReports] = await Promise.all([
    db.playtestEvents.toArray(),
    db.playtestReports.toArray(),
  ]);
  const visibleEvents = allEvents.filter((row) => matchesScope(row, scope));
  const visibleReports = allReports.filter((row) => matchesScope(row, scope));
  const pendingEvents = canHavePending
    ? allEvents.filter((row) => row.uploadedAt === 0 && matchesScope(row, effectivePending)).length
    : 0;
  const pendingReports = canHavePending
    ? allReports.filter((row) => row.uploadedAt === 0 && matchesScope(row, effectivePending)).length
    : 0;
  const excerpts = visibleReports.filter((row) => row.excerpt !== undefined).length;
  return {
    events: visibleEvents.length,
    reports: visibleReports.length,
    pendingEvents,
    pendingReports,
    excerpts,
  };
}

/**
 * 环形上限：超出时按时间淘汰最旧的，**已上传优先淘汰，其次已隔离坏记录，最后才是待上传**。
 */
export async function trimPlaytest(
  maxEvents = PLAYTEST_MAX_EVENTS,
  maxReports = PLAYTEST_MAX_REPORTS,
): Promise<void> {
  const db = getDatabase();
  const rank = (uploadedAt: number) => (uploadedAt > 0 ? 0 : uploadedAt < 0 ? 1 : 2);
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
    rows.sort((a, b) => rank(a.uploadedAt) - rank(b.uploadedAt) || a.at - b.at);
    await table.bulkDelete(rows.slice(0, total - max).map((row) => row.id));
  };
  await trim<PlaytestEventRecord>(db.playtestEvents, maxEvents);
  await trim<PlaytestReportRecord>(db.playtestReports, maxReports);
}

export async function clearPlaytest(scope?: PlaytestRecordScope): Promise<void> {
  const db = getDatabase();
  if (!scope) {
    await db.transaction('rw', db.playtestEvents, db.playtestReports, async () => {
      await db.playtestEvents.clear();
      await db.playtestReports.clear();
    });
    return;
  }
  await db.transaction('rw', db.playtestEvents, db.playtestReports, async () => {
    const [events, reports] = await Promise.all([
      db.playtestEvents.toArray(),
      db.playtestReports.toArray(),
    ]);
    const eventIds = events.filter((row) => matchesScope(row, scope)).map((row) => row.id);
    const reportIds = reports.filter((row) => matchesScope(row, scope)).map((row) => row.id);
    if (eventIds.length > 0) await db.playtestEvents.bulkDelete(eventIds);
    if (reportIds.length > 0) await db.playtestReports.bulkDelete(reportIds);
  });
}

/**
 * 汇总指定账号（`ownerKey === null` 表示未登录本机）在本地各测试批次的记录数量，
 * 严格按 `ownerKey` 隔离，绝不读取其他账号的数据（PT-05）。
 */
export async function listPlaytestCohorts(
  ownerKey: string | null,
): Promise<PlaytestCohortSummary[]> {
  const db = getDatabase();
  const [events, reports] = await Promise.all([
    db.playtestEvents.toArray(),
    db.playtestReports.toArray(),
  ]);
  const buckets = new Map<string, PlaytestCohortSummary>();
  const touch = (cohort: string | null, at: number): PlaytestCohortSummary => {
    const key = cohort === null ? '\u0000null' : `c:${cohort}`;
    let summary = buckets.get(key);
    if (!summary) {
      summary = {
        cohort,
        events: 0,
        reports: 0,
        excerpts: 0,
        earliestAt: at,
        latestAt: at,
      };
      buckets.set(key, summary);
    } else {
      if (at < summary.earliestAt) summary.earliestAt = at;
      if (at > summary.latestAt) summary.latestAt = at;
    }
    return summary;
  };
  for (const row of events) {
    if ((row.ownerKey ?? null) !== ownerKey) continue;
    touch(row.cohort ?? null, row.at).events += 1;
  }
  for (const row of reports) {
    if ((row.ownerKey ?? null) !== ownerKey) continue;
    const bucket = touch(row.cohort ?? null, row.at);
    bucket.reports += 1;
    if (row.excerpt !== undefined) bucket.excerpts += 1;
  }
  return [...buckets.values()].sort(
    (a, b) => b.latestAt - a.latestAt || (a.cohort ?? '').localeCompare(b.cohort ?? ''),
  );
}
