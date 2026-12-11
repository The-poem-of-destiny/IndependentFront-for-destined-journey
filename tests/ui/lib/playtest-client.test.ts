// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearAllData } from '../../../src/core/persistence/database';
import { listAllPlaytest, countPlaytest } from '../../../src/core/persistence/playtest-records';
import type { DebugTurnRecord } from '../../../src/core/types/types';

const mocks = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock('../../../src/ui/lib/discord-auth-client', async () => {
  const { shallowRef } = await import('vue');
  class PackApiError extends Error {
    constructor(
      public readonly status: number,
      public readonly code: string,
      message: string,
      public readonly retryAfterMs = 0,
    ) {
      super(message);
    }
  }
  return {
    authenticatedPackRequest: (...args: unknown[]) => mocks.request(...args),
    discordSession: shallowRef({ user: { id: '123' } }),
    PackApiError,
  };
});

type Client = typeof import('../../../src/ui/lib/playtest-client');
let client: Client;

const turn: DebugTurnRecord = {
  id: 't1',
  saveId: 'save-1',
  turn: 2,
  status: 'completed',
  startedAt: 1000,
  completedAt: 5000,
  entries: [
    {
      invocationId: 'i1',
      turnId: 't1',
      agentId: 'story',
      label: '正文',
      endpointId: 'src-1',
      endpointName: 'private',
      baseUrl: 'https://private.lan',
      model: 'm',
      messages: [{ role: 'system', content: 'PRIVATE LORE' }],
      rawResponse: 'PRIVATE RESPONSE',
      tokensUsed: 10,
      cacheHit: false,
      duration: 4000,
      startedAt: 1000,
    },
  ],
};

beforeEach(async () => {
  await clearAllData();
  localStorage.clear();
  mocks.request.mockReset();
  vi.resetModules();
  client = await import('../../../src/ui/lib/playtest-client');
  client.installPlaytestContext({
    packVersion: () => '2.8.0',
    theme: () => 'parchment',
    protocolOf: () => 'openai-chat',
    view: () => 'game',
  });
});
afterEach(() => vi.useRealTimers());

const enableServer = () => {
  client.playtestServerConfig.value = { enabled: true, cohort: null, endsAt: null };
};

describe('playtest client', () => {
  it('未同意时不采集自动指标，但玩家主动提交的反馈照常保存', async () => {
    await client.recordTurnEnd(turn);
    client.recordPlayerAction('rollback', 'save-1');
    await client.recordPlaytestEvent({ kind: 'player_action', action: 'regenerate' });
    expect((await countPlaytest()).events).toBe(0);
    expect(
      await client.submitPlaytestReport({ category: 'bug', severity: 'minor', text: ' 卡住 ' }),
    ).toBe(true);
    const { reports } = await listAllPlaytest();
    expect(reports).toHaveLength(1);
    expect(reports[0]).toMatchObject({ text: '卡住', packVersion: '2.8.0', recentEventIds: [] });
    expect(reports[0]!.excerpt).toBeUndefined();
  });

  it('同意后记录回合元数据，正文不进本地库', async () => {
    client.setPlaytestConsent(true, false);
    await client.recordTurnEnd(turn);
    const { events } = await listAllPlaytest();
    const turnEnd = events.find((e) => e.kind === 'turn_end');
    expect(turnEnd).toMatchObject({ kind: 'turn_end', turn: 2, durationMs: 4000 });
    expect(turnEnd!.saveKey).toMatch(/^[0-9a-f]{12}$/);
    expect(JSON.stringify(events)).not.toMatch(/PRIVATE|private\.lan/);
    expect(events.some((e) => e.kind === 'session_start')).toBe(true);
  });

  it('反馈只在传入时附带摘录，并关联最近的事件', async () => {
    client.setPlaytestConsent(true, false);
    await client.recordTurnEnd(turn);
    await client.submitPlaytestReport({
      category: 'narrative',
      severity: 'major',
      text: '重复',
      excerpt: { playerInput: '我推门', narrative: '门开了' },
    });
    const { reports } = await listAllPlaytest();
    expect(reports[0]!.excerpt).toEqual({ playerInput: '我推门', narrative: '门开了' });
    expect(reports[0]!.recentEventIds.length).toBeGreaterThan(0);
  });

  it('上传：带联系授权、成功后标记已上传', async () => {
    client.setPlaytestConsent(true, true);
    enableServer();
    await client.recordTurnEnd(turn);
    mocks.request.mockResolvedValue({ ok: true });
    await client.uploadPlaytestNow();
    const batchCall = mocks.request.mock.calls.find(([path]) => path === 'playtest/batch');
    expect(batchCall?.[1]).toMatchObject({ schema: 1, contactable: true });
    expect((batchCall?.[1] as { events: unknown[] }).events.length).toBeGreaterThan(0);
    expect((await countPlaytest()).pendingEvents).toBe(0);
    expect(client.playtestUploadStatus.value).toMatchObject({ ok: true });
  });

  it('上传：400 丢弃坏批，不无限重试', async () => {
    const { PackApiError } = await import('../../../src/ui/lib/discord-auth-client');
    enableServer();
    await client.submitPlaytestReport({ category: 'bug', severity: 'minor', text: 'x' });
    mocks.request.mockRejectedValueOnce(new PackApiError(400, 'INVALID_PLAYTEST_BATCH', 'bad'));
    await client.uploadPlaytestNow();
    expect(await countPlaytest()).toMatchObject({ reports: 0, pendingReports: 0 });
  });

  it('上传：测试已结束时停下、本地保留，并隐藏入口', async () => {
    const { PackApiError } = await import('../../../src/ui/lib/discord-auth-client');
    enableServer();
    await client.submitPlaytestReport({ category: 'bug', severity: 'minor', text: 'x' });
    mocks.request.mockRejectedValueOnce(new PackApiError(403, 'PLAYTEST_ENDED', 'ended'));
    await client.uploadPlaytestNow();
    expect((await countPlaytest()).pendingReports).toBe(1);
    expect(client.playtestServerConfig.value?.enabled).toBe(false);
    expect(client.isPlaytestFeedbackVisible()).toBe(false);
  });

  it('测试未开或未登录时不上传', async () => {
    await client.submitPlaytestReport({ category: 'bug', severity: 'minor', text: 'x' });
    await client.uploadPlaytestNow();
    expect(mocks.request).not.toHaveBeenCalled();
  });

  it('切换联系授权立即发一次空批，让撤回生效', async () => {
    enableServer();
    client.setPlaytestConsent(true, true);
    mocks.request.mockResolvedValue({ ok: true });
    client.setPlaytestConsent(true, false);
    await vi.waitFor(() =>
      expect(mocks.request).toHaveBeenCalledWith('playtest/batch', {
        schema: 1,
        contactable: false,
        events: [],
        reports: [],
      }),
    );
    expect(JSON.parse(localStorage.getItem(client.PLAYTEST_CONSENT_KEY)!)).toMatchObject({
      participate: true,
      contactable: false,
    });
  });

  it('同意卡只在测试开着且未表态时出现；不参与时联系授权恒为否', () => {
    expect(client.shouldAskPlaytestConsent()).toBe(false);
    enableServer();
    expect(client.shouldAskPlaytestConsent()).toBe(true);
    client.setPlaytestConsent(false, true);
    expect(client.shouldAskPlaytestConsent()).toBe(false);
    expect(client.playtestConsent.value).toMatchObject({ participate: false, contactable: false });
  });

  it('同一错误最多记三次', async () => {
    client.setPlaytestConsent(true, false);
    for (let i = 0; i < 5; i++) client.recordPlaytestError('window', new Error('loop'));
    await vi.waitFor(async () => {
      const { events } = await listAllPlaytest();
      expect(events.filter((e) => e.kind === 'error')).toHaveLength(3);
    });
  });
  it('本局评价：会话满 5 个完成回合、测试开着、未在问同意时才出现，同一天只出现一次', async () => {
    enableServer();
    client.setPlaytestConsent(false, false);
    for (let i = 0; i < 4; i++) await client.recordTurnEnd(turn);
    await client.recordTurnEnd({ ...turn, status: 'failed' });
    expect(client.claimPlaytestRatingPrompt()).toBe(false);
    await client.recordTurnEnd(turn);
    expect(client.claimPlaytestRatingPrompt()).toBe(true);
    expect(client.claimPlaytestRatingPrompt()).toBe(false);
    // 隔天再出现
    localStorage.setItem('poem_playtest_rating_day_v1', 'Thu Jan 01 1970');
    expect(client.claimPlaytestRatingPrompt()).toBe(true);
  });

  it('本局评价：正式发行（测试未开、未参与）或同意卡还在时不出现', async () => {
    for (let i = 0; i < 5; i++) await client.recordTurnEnd(turn);
    expect(client.claimPlaytestRatingPrompt()).toBe(false);
    enableServer();
    expect(client.shouldAskPlaytestConsent()).toBe(true);
    expect(client.claimPlaytestRatingPrompt()).toBe(false);
  });

  it('本局评价提交为带 rating 的反馈，一句话可空', async () => {
    expect(
      await client.submitPlaytestReport({
        category: 'other',
        severity: 'minor',
        text: '',
        rating: 4,
      }),
    ).toBe(true);
    const { reports } = await listAllPlaytest();
    expect(reports[0]).toMatchObject({ rating: 4, text: '', category: 'other' });
  });
});
