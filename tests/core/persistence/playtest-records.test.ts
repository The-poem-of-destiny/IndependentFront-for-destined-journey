import { beforeEach, describe, expect, it } from 'vitest';
import { clearAllData, exportAllData } from '../../../src/core/persistence/database';
import {
  addPlaytestEvent,
  addPlaytestReport,
  clearPlaytest,
  countPlaytest,
  dropPlaytest,
  listAllPlaytest,
  listPendingPlaytest,
  markPlaytestUploaded,
  recentPlaytestEventIds,
  trimPlaytest,
} from '../../../src/core/persistence/playtest-records';
import type { PlaytestEvent, PlaytestReport } from '../../../src/core/types/types-playtest';

const event = (id: string, at: number): PlaytestEvent => ({
  id,
  at,
  sessionId: 's',
  saveKey: null,
  appVersion: 'test',
  packVersion: null,
  kind: 'player_action',
  action: 'rollback',
});
const report = (id: string, at: number, withExcerpt = false): PlaytestReport => ({
  id,
  at,
  sessionId: 's',
  saveKey: null,
  appVersion: 'test',
  packVersion: null,
  category: 'bug',
  severity: 'minor',
  text: '卡住了',
  recentEventIds: [],
  ...(withExcerpt ? { excerpt: { playerInput: '我推门', narrative: '门开了' } } : {}),
});

beforeEach(async () => {
  await clearAllData();
});

describe('playtest records', () => {
  it('新写入的都是待上传；标记后不再出现在待上传列表，读出时不带 uploadedAt', async () => {
    await addPlaytestEvent(event('e1', 1));
    await addPlaytestEvent(event('e2', 2));
    await addPlaytestReport(report('r1', 3, true));
    expect(await countPlaytest()).toEqual({
      events: 2,
      reports: 1,
      pendingEvents: 2,
      pendingReports: 1,
      excerpts: 1,
    });
    await markPlaytestUploaded(['e1'], ['r1'], 99);
    const pending = await listPendingPlaytest(10, 10);
    expect(pending.events.map((e) => e.id)).toEqual(['e2']);
    expect(pending.reports).toEqual([]);
    const all = await listAllPlaytest();
    expect(all.events).toHaveLength(2);
    expect('uploadedAt' in all.events[0]!).toBe(false);
    expect(await recentPlaytestEventIds(1)).toEqual(['e2']);
  });

  it('环形上限优先淘汰已上传的，再按时间淘汰最旧的', async () => {
    for (let i = 0; i < 6; i++) await addPlaytestEvent(event(`e${i}`, i));
    await markPlaytestUploaded(['e4'], [], 99);
    await trimPlaytest(4, 10);
    const ids = (await listAllPlaytest()).events.map((e) => e.id);
    expect(ids).toEqual(['e1', 'e2', 'e3', 'e5']);
  });

  it('丢弃与清空', async () => {
    await addPlaytestEvent(event('e1', 1));
    await addPlaytestReport(report('r1', 2));
    await dropPlaytest(['e1'], []);
    expect((await countPlaytest()).events).toBe(0);
    await clearPlaytest();
    expect((await countPlaytest()).reports).toBe(0);
  });

  it('设备本地数据：不进整库备份', async () => {
    await addPlaytestEvent(event('e1', 1));
    const backup = await exportAllData();
    expect(JSON.stringify(backup)).not.toContain('"e1"');
  });
});
