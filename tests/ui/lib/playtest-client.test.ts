// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearAllData } from '../../../src/core/persistence/database';
import {
  addPlaytestReport,
  countPlaytest,
  listAllPlaytest,
} from '../../../src/core/persistence/playtest-records';
import type { DebugTurnRecord } from '../../../src/core/types/types';
import type { PlaytestBatch } from '../../../src/core/types/types-playtest';

const mocks = vi.hoisted(() => ({
  request: vi.fn(),
  sessionRef: null as {
    value: { user: { id: string }; serverUrl?: string; access?: { eligible: boolean } } | null;
  } | null,
  revisionRef: null as { value: number } | null,
  nowOffsetMs: 0,
}));

class MockPackApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly retryAfterMs = 0,
  ) {
    super(message);
  }
}

async function installFreshDiscordAuthMock() {
  const { shallowRef } = await import('vue');
  const sessionRef = shallowRef<{
    user: { id: string };
    serverUrl?: string;
    access?: { eligible: boolean };
  } | null>({ user: { id: '123' }, access: { eligible: true } });
  const revisionRef = shallowRef(0);
  mocks.sessionRef = sessionRef;
  mocks.revisionRef = revisionRef;
  vi.doMock('../../../src/ui/lib/discord-auth-client', () => ({
    authenticatedPackRequest: (...args: unknown[]) => mocks.request(...args),
    discordSession: sessionRef,
    discordAuthRevision: revisionRef,
    effectivePackNow: () => Date.now() + mocks.nowOffsetMs,
    PackApiError: MockPackApiError,
  }));
}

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

async function loadFreshClient() {
  vi.resetModules();
  await installFreshDiscordAuthMock();
  client = await import('../../../src/ui/lib/playtest-client');
  client.installPlaytestContext({
    packVersion: () => '2.8.0',
    theme: () => 'parchment',
    protocolOf: () => 'openai-chat',
    view: () => 'game',
  });
}

beforeEach(async () => {
  await clearAllData();
  localStorage.clear();
  mocks.request.mockReset();
  mocks.nowOffsetMs = 0;
  await loadFreshClient();
  mocks.sessionRef!.value = { user: { id: '123' }, access: { eligible: true } };
});
afterEach(() => vi.useRealTimers());

const enableServer = (
  overrides: Partial<{
    enabled: boolean;
    canUpload: boolean;
    cohort: string | null;
    endsAt: number | null;
  }> = {},
) => {
  client.playtestServerConfig.value = {
    enabled: true,
    canUpload: true,
    cohort: null,
    endsAt: null,
    ...overrides,
  };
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

  it('反馈只在传入时附带摘录，并关联同存档最近的事件', async () => {
    client.setPlaytestConsent(true, false);
    await client.recordTurnEnd(turn);
    await client.submitPlaytestReport({
      category: 'narrative',
      severity: 'major',
      text: '重复',
      saveId: 'save-1',
      excerpt: { playerInput: '我推门', narrative: '门开了' },
    });
    const { reports } = await listAllPlaytest();
    expect(reports[0]!.excerpt).toEqual({ playerInput: '我推门', narrative: '门开了' });
    expect(reports[0]!.recentEventIds.length).toBeGreaterThan(0);
  });

  it('上传：带联系授权与版本戳、成功后标记已上传', async () => {
    client.setPlaytestConsent(true, true);
    enableServer();
    await client.recordTurnEnd(turn);
    mocks.request.mockResolvedValue({ ok: true });
    await client.uploadPlaytestNow();
    const batchCall = mocks.request.mock.calls.find(([path]) => path === 'playtest/batch');
    expect(batchCall?.[1]).toMatchObject({ schema: 1, contactable: true });
    expect(typeof (batchCall?.[1] as PlaytestBatch).contactConsentAt).toBe('number');
    expect((batchCall?.[1] as { events: unknown[] }).events.length).toBeGreaterThan(0);
    expect((await countPlaytest()).pendingEvents).toBe(0);
    expect(client.playtestUploadStatus.value).toMatchObject({ ok: true });
  });

  it('PT-04：一条无效指标（129 字符模型名）与合法手写反馈合批 400 时，拆批隔离坏指标，合法反馈恰好送达一次且本地保留可导出，状态不误报全部成功', async () => {
    const { PackApiError } = await import('../../../src/ui/lib/discord-auth-client');
    enableServer();
    client.setPlaytestConsent(true, false);

    // 写入一条带 129 字符超长模型名的指标，以及一条正常手写反馈
    const longModelTurn: DebugTurnRecord = {
      ...turn,
      id: 't-long',
      entries: [{ ...turn.entries[0]!, model: 'm'.repeat(129) }],
    };
    await client.recordTurnEnd(longModelTurn);
    await client.submitPlaytestReport({
      category: 'bug',
      severity: 'major',
      text: '宝贵的玩家手写反馈',
      saveId: 'save-1',
    });

    const deliveredReports: string[] = [];
    mocks.request.mockImplementation(async (path: string, payload?: unknown) => {
      if (path !== 'playtest/batch') return { ok: true };
      const body = payload as PlaytestBatch;
      const badIdx = body.events.findIndex(
        (ev) => ev.kind === 'turn_end' && ev.agents.some((a) => a.model.length > 128),
      );
      if (badIdx >= 0) {
        throw new PackApiError(
          400,
          'INVALID_PLAYTEST_BATCH',
          `events[${badIdx}].agents[0].model: expected a string of 1..128 characters`,
        );
      }
      for (const r of body.reports) deliveredReports.push(r.text);
      return { ok: true };
    });

    await client.uploadPlaytestNow();

    // 合法反馈恰好送达一次，且没有被删除（仍保留在本地供导出）
    expect(deliveredReports).toEqual(['宝贵的玩家手写反馈']);
    const localAfter = await listAllPlaytest();
    expect(localAfter.reports.map((r) => r.text)).toEqual(['宝贵的玩家手写反馈']);
    expect(await countPlaytest()).toMatchObject({
      pendingEvents: 0,
      pendingReports: 0,
      reports: 1,
    });
    // 有未解决的隔离坏记录时，界面状态绝不显示 ok: true / 「已全部上传」
    expect(client.playtestUploadStatus.value?.ok).toBe(false);
    expect(client.playtestUploadStatus.value?.message).not.toBe('已全部上传');

    // 非数据校验类的其他 400（如 INVALID_REQUEST）保留待上传记录并提示原因
    await client.submitPlaytestReport({
      category: 'ui',
      severity: 'minor',
      text: '另一条待传反馈',
    });
    mocks.request.mockRejectedValueOnce(new PackApiError(400, 'INVALID_REQUEST', '网关参数异常'));
    await client.uploadPlaytestNow();
    expect((await countPlaytest()).pendingReports).toBe(1);
    expect(client.playtestUploadStatus.value).toMatchObject({
      ok: false,
      message: '网关参数异常',
    });
  });

  it('PT-01：按账号与批次隔离授权、待传反馈及最近事件（覆盖 A→B→A、登出重登、上传中换号、未归属历史数据）', async () => {
    enableServer({ cohort: 'alpha-1' });
    mocks.request.mockResolvedValue({ ok: true });

    // 先写入一条无账号归属的历史记录：任何账号登录都不应把它带去上传
    await addPlaytestReport({
      id: '00000000-0000-4000-8000-000000000099',
      at: 900,
      sessionId: 'legacy-s',
      saveKey: null,
      appVersion: '0.9.0',
      packVersion: null,
      category: 'other',
      severity: 'minor',
      text: 'LEGACY_UNATTRIBUTED_REPORT',
      recentEventIds: [],
    });

    // 账号 A（123）同意参与并开启联系授权，记录回合与带摘录的反馈（尚未触发 2s 延迟上传）
    client.setPlaytestConsent(true, true);
    await client.recordSessionStart();
    mocks.request.mockClear();
    await client.recordTurnEnd(turn);
    await client.submitPlaytestReport({
      category: 'narrative',
      severity: 'major',
      text: 'ACCOUNT_A_FEEDBACK',
      saveId: 'save-1',
      excerpt: { playerInput: 'A输入', narrative: 'A正文摘录' },
    });

    // 切换到账号 B（456）：B 不继承 A 的同意与 contactable，也不上传 A 或未归属记录
    mocks.request.mockClear();
    mocks.sessionRef!.value = { user: { id: '456' }, access: { eligible: true } };
    enableServer({ cohort: 'alpha-1' });
    expect(client.playtestConsent.value).toBeNull();
    await client.uploadPlaytestNow();
    expect(mocks.request.mock.calls.filter(([p]) => p === 'playtest/batch')).toHaveLength(0);

    // B 提交自己的反馈时，recentEventIds 绝不混入 A 的事件
    await client.submitPlaytestReport({
      category: 'ui',
      severity: 'minor',
      text: 'ACCOUNT_B_FEEDBACK',
      saveId: 'save-1',
    });
    const allBeforeUpload = await listAllPlaytest();
    const bReport = allBeforeUpload.reports.find((r) => r.text === 'ACCOUNT_B_FEEDBACK')!;
    expect(bReport.recentEventIds).toEqual([]);

    // B 上传只发出 B 自己的反馈，且 contactable 为 false，不含 A 的文字与摘录
    await client.uploadPlaytestNow();
    const bBatches = mocks.request.mock.calls
      .filter(([p]) => p === 'playtest/batch')
      .map(([, b]) => b as PlaytestBatch);
    expect(bBatches).toHaveLength(1);
    expect(bBatches[0]!.contactable).toBe(false);
    expect(bBatches[0]!.reports.map((r) => r.text)).toEqual(['ACCOUNT_B_FEEDBACK']);
    expect(JSON.stringify(bBatches)).not.toContain('ACCOUNT_A_FEEDBACK');
    expect(JSON.stringify(bBatches)).not.toContain('LEGACY_UNATTRIBUTED_REPORT');

    // 退出登录 → 再切回账号 A（123），并模拟上传中途再次换号
    mocks.sessionRef!.value = null;
    expect(client.playtestConsent.value).toBeNull();
    mocks.sessionRef!.value = { user: { id: '123' }, access: { eligible: true } };
    enableServer({ cohort: 'alpha-1' });
    expect(client.playtestConsent.value).toMatchObject({ participate: true, contactable: true });

    let releaseInFlight!: () => void;
    mocks.request.mockClear();
    mocks.request.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          releaseInFlight = () => resolve({ ok: true });
        }),
    );
    const inFlight = client.uploadPlaytestNow();
    await vi.waitFor(() =>
      expect(mocks.request.mock.calls.filter(([p]) => p === 'playtest/batch')).toHaveLength(1),
    );
    const aBatch = mocks.request.mock.calls.find(
      ([p]) => p === 'playtest/batch',
    )![1] as PlaytestBatch;
    expect(aBatch.contactable).toBe(true);
    expect(aBatch.reports.map((r) => r.text)).toEqual(['ACCOUNT_A_FEEDBACK']);

    // 上传途中切回 B：旧队列收尾后不得把状态污染到 B，且未归属历史数据仍留在本地
    mocks.sessionRef!.value = { user: { id: '456' }, access: { eligible: true } };
    releaseInFlight();
    await inFlight;
    expect(client.playtestConsent.value).toBeNull();
    const remaining = await listAllPlaytest();
    expect(remaining.reports.some((r) => r.text === 'LEGACY_UNATTRIBUTED_REPORT')).toBe(true);
  });

  it('PT-02 & CP-08：中心服关闭、返回结束错误或到达截止时间后停止新采集，下一期不发旧积压；无上传资格账号不弹线上同意卡', async () => {
    const { PackApiError } = await import('../../../src/ui/lib/discord-auth-client');

    // CP-08：全局开启但当前账号无上传资格时不弹线上同意卡
    enableServer({ enabled: true, canUpload: false });
    expect(client.shouldAskPlaytestConsent()).toBe(false);

    // 正常有资格账号同意参与并记录一回合
    enableServer({ enabled: true, canUpload: true, cohort: 'phase-1' });
    expect(client.shouldAskPlaytestConsent()).toBe(true);
    client.setPlaytestConsent(true, false);
    await client.recordTurnEnd(turn);
    const countAfterActive = (await countPlaytest()).events;
    expect(countAfterActive).toBeGreaterThanOrEqual(2);

    // 1) 收到关闭配置（enabled: false 且结束时间已过）：不再新增回合、操作、报错，反馈入口隐藏
    enableServer({
      enabled: false,
      canUpload: false,
      cohort: 'phase-1',
      endsAt: Date.now() - 1000,
    });
    expect(client.isPlaytestCollecting()).toBe(false);
    expect(client.isPlaytestFeedbackVisible()).toBe(false);
    await client.recordTurnEnd(turn);
    client.recordPlayerAction('rollback', 'save-1');
    client.recordPlaytestError('window', new Error('after-close'));
    expect((await countPlaytest()).events).toBe(countAfterActive);

    // 2) 新一期开启（哪怕未改 cohort 或换到 phase-2）：不会自动把上一期的未传积压发出去
    mocks.request.mockResolvedValue({ ok: true });
    enableServer({
      enabled: true,
      canUpload: true,
      cohort: 'phase-2',
      endsAt: Date.now() + 86_400_000,
    });
    await client.uploadPlaytestNow();
    expect(mocks.request.mock.calls.filter(([p]) => p === 'playtest/batch')).toHaveLength(0);

    // 3) 模拟到达已知 endsAt 截止时间后自动停采
    client.setPlaytestConsent(true, false);
    await client.recordSessionStart();
    const beforeDeadlineCount = (await countPlaytest()).events;
    mocks.nowOffsetMs = 2 * 86_400_000;
    expect(client.isPlaytestCollecting()).toBe(false);
    await client.recordTurnEnd(turn);
    expect((await countPlaytest()).events).toBe(beforeDeadlineCount);

    // 4) 模拟上传收到 403 PLAYTEST_ENDED 后立即停采且本地保留
    mocks.nowOffsetMs = 0;
    enableServer({ enabled: true, canUpload: true, cohort: 'phase-3', endsAt: null });
    client.setPlaytestConsent(true, false);
    await client.submitPlaytestReport({ category: 'bug', severity: 'minor', text: 'phase3' });
    mocks.request.mockRejectedValueOnce(new PackApiError(403, 'PLAYTEST_ENDED', 'ended'));
    await client.uploadPlaytestNow();
    expect(client.playtestServerConfig.value?.enabled).toBe(false);
    expect(client.isPlaytestCollecting()).toBe(false);
    expect(client.isPlaytestFeedbackVisible()).toBe(false);
    const countAfterEnded = (await countPlaytest()).events;
    await client.recordTurnEnd(turn);
    expect((await countPlaytest()).events).toBe(countAfterEnded);
  });

  it('PT-03：自动报错剥离 URL 查询串与片段，消息与堆栈均不含凭据或业务正文标记', async () => {
    enableServer();
    client.setPlaytestConsent(true, false);
    const err = new Error(
      '剧情生成异常 BUSINESS_PROSE_SECRET at https://llm.example.com/v1?key=PRIVATE_TEST_VALUE#FRAG_TOKEN',
    );
    err.stack = [
      'Error: 剧情生成异常 BUSINESS_PROSE_SECRET at https://llm.example.com/v1?key=PRIVATE_TEST_VALUE#FRAG_TOKEN',
      '    at sendReq (https://play.example.com/src/core/api/transport.ts?key=PRIVATE_TEST_VALUE#FRAG_TOKEN:55:9)',
    ].join('\n');
    client.recordPlaytestError('promise', err);

    await vi.waitFor(async () => {
      const { events } = await listAllPlaytest();
      expect(events.some((e) => e.kind === 'error')).toBe(true);
    });
    const { events } = await listAllPlaytest();
    const serialized = JSON.stringify(events);
    expect(serialized).not.toContain('PRIVATE_TEST_VALUE');
    expect(serialized).not.toContain('BUSINESS_PROSE_SECRET');
    expect(serialized).not.toContain('FRAG_TOKEN');
    expect(serialized).toContain('/src/core/api/transport.ts:55:9');
  });

  it('PT-05：超过 256 KiB 的多条长中文反馈按 UTF-8 字节自动拆批送达，且遇 413 自动折半重试', async () => {
    const { PackApiError } = await import('../../../src/ui/lib/discord-auth-client');
    enableServer();

    // 11 条各含 4,000 汉字正文 + 两段 2,000 汉字摘录的反馈（总序列化 > 267 KB > 262,144 B）
    for (let i = 0; i < 11; i++) {
      await client.submitPlaytestReport({
        category: 'narrative',
        severity: 'minor',
        text: '汉'.repeat(4000),
        excerpt: {
          playerInput: '问'.repeat(2000),
          narrative: '答'.repeat(2000),
        },
      });
    }

    const batchByteSizes: number[] = [];
    let deliveredCount = 0;
    let simulatedProxy413Once = false;
    mocks.request.mockImplementation(async (path: string, payload?: unknown) => {
      if (path !== 'playtest/batch') return { ok: true };
      const bytes = new TextEncoder().encode(JSON.stringify(payload)).byteLength;
      expect(bytes).toBeLessThanOrEqual(262_144);
      const b = payload as PlaytestBatch;
      if (!simulatedProxy413Once && b.reports.length > 2) {
        simulatedProxy413Once = true;
        throw new PackApiError(413, 'REQUEST_TOO_LARGE', 'Request Entity Too Large');
      }
      batchByteSizes.push(bytes);
      deliveredCount += b.reports.length;
      return { ok: true };
    });

    await client.uploadPlaytestNow();
    expect(batchByteSizes.length).toBeGreaterThanOrEqual(2);
    expect(deliveredCount).toBe(11);
    expect((await countPlaytest()).pendingReports).toBe(0);
    expect(client.playtestUploadStatus.value).toMatchObject({ ok: true });
  });

  it('PT-06：断网时撤回联系授权并停止参与后持久化待同步标记，刷新重连且无新事件时仍能完成撤回', async () => {
    enableServer();
    mocks.request.mockResolvedValueOnce({ ok: true });
    client.setPlaytestConsent(true, true);
    await vi.waitFor(() =>
      expect(mocks.request).toHaveBeenCalledWith(
        'playtest/contact',
        expect.objectContaining({ schema: 1, contactable: true }),
      ),
    );

    // 模拟断网时撤回联系授权并停止参与（本地无任何待传事件/反馈）
    mocks.request.mockReset();
    mocks.request.mockRejectedValueOnce(new Error('offline'));
    client.setPlaytestConsent(false, false);
    await vi.waitFor(() => expect(mocks.request).toHaveBeenCalledTimes(1));

    // 模拟页面刷新重新加载模块，且此时中心服测试甚至已关闭（enabled: false）
    await loadFreshClient();
    mocks.sessionRef!.value = { user: { id: '123' }, access: { eligible: true } };
    mocks.request.mockReset();
    mocks.request.mockImplementation(async (path: string) => {
      if (path === 'playtest/config') return { ok: true, enabled: false, canUpload: false };
      return { ok: true, contactable: false };
    });

    await client.initPlaytest();
    expect(mocks.request).toHaveBeenCalledWith(
      'playtest/contact',
      expect.objectContaining({ schema: 1, contactable: false }),
    );

    // 收到确认后清除待撤回标记，再次上传不会重复发撤回请求
    mocks.request.mockClear();
    await client.uploadPlaytestNow();
    expect(mocks.request.mock.calls.filter(([p]) => p === 'playtest/contact')).toHaveLength(0);
  });

  it('PT-07：启动时离线读取配置失败，恢复联网后无需刷新页面即可自动重取配置并补传积压', async () => {
    client.setPlaytestConsent(true, false);
    await client.recordTurnEnd(turn);

    // 1) 断网启动：playtest/config 失败
    mocks.request.mockRejectedValueOnce(new Error('network down'));
    await client.initPlaytest();
    expect(client.playtestServerConfig.value).toBeNull();
    expect((await countPlaytest()).pendingEvents).toBeGreaterThan(0);

    // 2) 同一页面恢复联网（触发 window online 事件）：自动重拉 config 并完成积压上传
    mocks.request.mockReset();
    mocks.request.mockImplementation(async (path: string) => {
      if (path === 'playtest/config') {
        return { ok: true, enabled: true, canUpload: true, cohort: null, endsAt: null };
      }
      return { ok: true };
    });

    window.dispatchEvent(new Event('online'));
    await vi.waitFor(async () => {
      expect(client.playtestServerConfig.value?.enabled).toBe(true);
      expect((await countPlaytest()).pendingEvents).toBe(0);
    });
  });

  it('测试未开或未登录时不上传', async () => {
    await client.submitPlaytestReport({ category: 'bug', severity: 'minor', text: 'x' });
    await client.uploadPlaytestNow();
    expect(mocks.request).not.toHaveBeenCalled();
  });

  it('切换联系授权立即调用独立 contact 接口同步', async () => {
    enableServer();
    mocks.request.mockResolvedValue({ ok: true });
    client.setPlaytestConsent(true, true);
    client.setPlaytestConsent(true, false);
    await vi.waitFor(() =>
      expect(mocks.request).toHaveBeenCalledWith(
        'playtest/contact',
        expect.objectContaining({
          schema: 1,
          contactable: false,
        }),
      ),
    );
    expect(client.playtestConsent.value).toMatchObject({
      participate: true,
      contactable: false,
    });
  });

  it('同意卡只在测试开着、有上传资格且未表态时出现；不参与时联系授权恒为否', () => {
    expect(client.shouldAskPlaytestConsent()).toBe(false);
    enableServer();
    expect(client.shouldAskPlaytestConsent()).toBe(true);
    client.setPlaytestConsent(false, true);
    expect(client.shouldAskPlaytestConsent()).toBe(false);
    expect(client.playtestConsent.value).toMatchObject({ participate: false, contactable: false });
  });

  it('同一错误最多记三次', async () => {
    client.setPlaytestConsent(true, false);
    const makeSameSiteError = () => new Error('loop');
    for (let i = 0; i < 5; i++) client.recordPlaytestError('window', makeSameSiteError());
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

  it('审核 PT-01：仅在服务端确认 contactable=false 时清除待撤回；遇 503/缺字段保留待办，遇更新授权冲突时提示并停止无限重试旧请求', async () => {
    const { PackApiError } = await import('../../../src/ui/lib/discord-auth-client');
    enableServer({ cohort: 'alpha-1' });
    mocks.request.mockResolvedValueOnce({ ok: true, contactable: true });
    client.setPlaytestConsent(true, true);
    await vi.waitFor(() => expect(mocks.request).toHaveBeenCalledTimes(1));

    // 1) 停测缺盐（503 PLAYTEST_REVOCATION_UNAVAILABLE）：保留待撤回标记，不误确认
    mocks.request.mockReset();
    mocks.request.mockRejectedValueOnce(
      new PackApiError(503, 'PLAYTEST_REVOCATION_UNAVAILABLE', 'PLAYTEST_SALT missing'),
    );
    client.setPlaytestConsent(false, false);
    await vi.waitFor(() => expect(mocks.request).toHaveBeenCalledTimes(1));

    // 2) 响应缺失明确 contactable 布尔值：仍保留待办
    mocks.request.mockResolvedValueOnce({ ok: true });
    expect(await client.syncPendingContactRevocation()).toBe(false);

    // 3) 服务端存在更新的授权决定（返回真实 contactable: true + conflict: true + consentAt）：
    //    明确提示冲突、同步本机真实联系授权、且后续同步/上传不再无限重试这条过时的旧请求
    const newerServerConsentAt = Date.now() + 5_000;
    mocks.request.mockResolvedValueOnce({
      ok: true,
      serverTime: Date.now(),
      contactable: true,
      conflict: true,
      consentAt: newerServerConsentAt,
    });
    expect(await client.syncPendingContactRevocation()).toBe(false);
    expect(client.playtestContactConflict.value).not.toBeNull();
    expect(client.playtestContactConflict.value?.serverConsentAt).toBe(newerServerConsentAt);
    expect(client.playtestConsent.value?.contactable).toBe(true);

    // 再次自动同步与上传都不会无限重发旧撤回请求
    mocks.request.mockClear();
    expect(await client.syncPendingContactRevocation()).toBe(true);
    await client.uploadPlaytestNow();
    expect(mocks.request.mock.calls.filter(([p]) => p === 'playtest/contact')).toHaveLength(0);

    // 4) 用户主动点击重新撤回：生成严格大于 serverConsentAt 的新时间戳，收到 contactable=false 后清除冲突
    mocks.request.mockResolvedValueOnce({
      ok: true,
      serverTime: Date.now(),
      contactable: false,
      consentAt: newerServerConsentAt + 1,
    });
    expect(await client.retryPlaytestContactRevocation()).toBe(true);
    expect(client.playtestContactConflict.value).toBeNull();
    expect(client.playtestConsent.value?.contactable).toBe(false);
    const retryCall = mocks.request.mock.calls.find(([p]) => p === 'playtest/contact');
    expect((retryCall?.[1] as { decidedAt?: number }).decidedAt).toBeGreaterThan(
      newerServerConsentAt,
    );
  });

  it('审核 PT-03：换号时按账号与切换版本隔离配置请求（A→B 与 A→B→A），当前账号无需刷新即拿到自身配置且不被旧响应覆盖', async () => {
    type Deferred = {
      account: string;
      resolve: (value: Record<string, unknown>) => void;
    };
    const pending: Deferred[] = [];
    mocks.request.mockImplementation((path: string) => {
      if (path !== 'playtest/config') return Promise.resolve({ ok: true });
      const account = mocks.sessionRef!.value?.user.id ?? 'none';
      return new Promise<Record<string, unknown>>((resolve) => {
        pending.push({ account, resolve });
      });
    });

    // 1) A→B：A 请求尚未完成时切换到 B，B 必须发起独立请求，不能复用 A 的 in-flight Promise
    const reqA1 = client.refreshPlaytestServerConfig();
    expect(pending.map((p) => p.account)).toEqual(['123']);

    mocks.sessionRef!.value = { user: { id: '456' }, access: { eligible: true } };
    const reqB1 = client.refreshPlaytestServerConfig();
    expect(pending.map((p) => p.account)).toEqual(['123', '456']);
    // 同一账号 B 并发重复调用仍正常复用 B 自己的 in-flight 请求
    const reqB1Dup = client.refreshPlaytestServerConfig();
    expect(pending).toHaveLength(2);

    // 先返回 B 的配置，再迟到返回 A 的配置：B 的配置不得被 A 覆盖
    pending[1]!.resolve({
      ok: true,
      enabled: true,
      canUpload: true,
      cohort: 'cohort-b',
      endsAt: null,
    });
    expect(await reqB1).toBe(true);
    expect(await reqB1Dup).toBe(true);
    expect(client.playtestServerConfig.value).toMatchObject({ enabled: true, cohort: 'cohort-b' });

    pending[0]!.resolve({
      ok: true,
      enabled: false,
      canUpload: false,
      cohort: 'cohort-a',
      endsAt: null,
    });
    expect(await reqA1).toBe(false);
    expect(client.playtestServerConfig.value).toMatchObject({ enabled: true, cohort: 'cohort-b' });

    // 2) A→B→A：三段交错延迟响应，A1/B2 迟到返回既不覆盖 A2，A1 的 finally 也不得清掉后续账号的 in-flight 状态
    pending.length = 0;
    mocks.sessionRef!.value = { user: { id: '123' }, access: { eligible: true } };
    const reqA2 = client.refreshPlaytestServerConfig();
    mocks.sessionRef!.value = { user: { id: '456' }, access: { eligible: true } };
    const reqB2 = client.refreshPlaytestServerConfig();
    mocks.sessionRef!.value = { user: { id: '123' }, access: { eligible: true } };
    const reqA3 = client.refreshPlaytestServerConfig();
    expect(pending.map((p) => p.account)).toEqual(['123', '456', '123']);

    // A2（旧）先完成 -> 其 finally 不能清掉 A3（当前），再次调用仍复用 A3
    pending[0]!.resolve({
      ok: true,
      enabled: false,
      canUpload: false,
      cohort: 'stale-a',
      endsAt: null,
    });
    expect(await reqA2).toBe(false);
    const reqA3Reuse = client.refreshPlaytestServerConfig();
    expect(pending).toHaveLength(3);

    // A3（当前）完成，随后 B2（旧）迟到完成 -> 保持 A3 配置
    pending[2]!.resolve({
      ok: true,
      enabled: true,
      canUpload: true,
      cohort: 'fresh-a',
      endsAt: null,
    });
    expect(await reqA3).toBe(true);
    expect(await reqA3Reuse).toBe(true);
    expect(client.playtestServerConfig.value).toMatchObject({ enabled: true, cohort: 'fresh-a' });

    pending[1]!.resolve({
      ok: true,
      enabled: false,
      canUpload: false,
      cohort: 'stale-b',
      endsAt: null,
    });
    expect(await reqB2).toBe(false);
    expect(client.playtestServerConfig.value).toMatchObject({ enabled: true, cohort: 'fresh-a' });

    // 3) 已安装 initPlaytest 监听时，A 的初始化配置请求未返回即切到 B：watcher 自动为 B 发起独立配置请求
    await loadFreshClient();
    pending.length = 0;
    const initPromise = client.initPlaytest();
    await vi.waitFor(() => expect(pending.map((p) => p.account)).toEqual(['123']));
    mocks.sessionRef!.value = { user: { id: '456' }, access: { eligible: true } };
    await vi.waitFor(() => expect(pending.map((p) => p.account)).toEqual(['123', '456']));

    pending[0]!.resolve({
      ok: true,
      enabled: false,
      canUpload: false,
      cohort: 'init-a',
      endsAt: null,
    });
    await initPromise;
    expect(client.playtestServerConfig.value).toBeNull();

    pending[1]!.resolve({
      ok: true,
      enabled: true,
      canUpload: true,
      cohort: 'init-b',
      endsAt: null,
    });
    await vi.waitFor(() =>
      expect(client.playtestServerConfig.value).toMatchObject({ enabled: true, cohort: 'init-b' }),
    );
  });

  it('提交途中换号时，手动反馈保留原会话，自动指标不借用新账号的授权', async () => {
    enableServer({ cohort: 'alpha-1' });
    client.setPlaytestConsent(true, false);
    const send = (text: string) =>
      client.submitPlaytestReport({ category: 'bug', severity: 'minor', text });
    await send('before');
    const pending = send('pending');
    const event = client.recordTurnEnd(turn);
    mocks.sessionRef!.value = { user: { id: '456' }, access: { eligible: true } };
    enableServer({ cohort: 'alpha-1' });
    client.setPlaytestConsent(true, false);
    await Promise.all([pending, event, send('after')]);

    const a = await listAllPlaytest({ ownerKey: 'user:123' });
    const b = await listAllPlaytest({ ownerKey: 'user:456' });
    expect(a.reports).toHaveLength(2);
    expect(b.reports).toHaveLength(1);
    expect(a.reports[1]!.sessionId).toBe(a.reports[0]!.sessionId);
    expect(a.reports[0]!.sessionId).not.toBe(b.reports[0]!.sessionId);
    expect(a.events.some((e) => e.kind === 'turn_end')).toBe(false);
  });

  it('审核 PT-04：同一账号连续记录共用会话 ID，换号与重新切回时生成全新会话 ID', async () => {
    enableServer({ cohort: 'alpha-1' });
    client.setPlaytestConsent(true, false);
    await client.recordTurnEnd(turn);
    await client.submitPlaytestReport({ category: 'bug', severity: 'minor', text: 'A-r1' });

    const afterA1 = await listAllPlaytest({ ownerKey: 'user:123', cohort: 'alpha-1' });
    const sessionA1 = afterA1.reports[0]!.sessionId;
    expect(afterA1.events.every((e) => e.sessionId === sessionA1)).toBe(true);

    // 切换到账号 B：生成新 sessionId
    mocks.sessionRef!.value = { user: { id: '456' }, access: { eligible: true } };
    enableServer({ cohort: 'alpha-1' });
    client.setPlaytestConsent(true, false);
    await client.recordTurnEnd(turn);
    await client.submitPlaytestReport({ category: 'bug', severity: 'minor', text: 'B-r1' });

    const afterB = await listAllPlaytest({ ownerKey: 'user:456', cohort: 'alpha-1' });
    const sessionB = afterB.reports[0]!.sessionId;
    expect(sessionB).not.toBe(sessionA1);
    expect(afterB.events.every((e) => e.sessionId === sessionB)).toBe(true);

    // 再切回账号 A：生成第三次新 sessionId
    mocks.sessionRef!.value = { user: { id: '123' }, access: { eligible: true } };
    enableServer({ cohort: 'alpha-1' });
    await client.submitPlaytestReport({ category: 'bug', severity: 'minor', text: 'A-r2' });

    const afterA2 = await listAllPlaytest({ ownerKey: 'user:123', cohort: 'alpha-1' });
    const reportA2 = afterA2.reports.find((r) => r.text === 'A-r2')!;
    expect(reportA2.sessionId).not.toBe(sessionA1);
    expect(reportA2.sessionId).not.toBe(sessionB);
  });

  it('审核 PT-05：切到新批次后自动上传不跨批次补传，旧批次可按本人历史批次导出与清理，且不读不删其他账号数据', async () => {
    // 账号 A 在批次 alpha-1 留下事件与反馈
    enableServer({ cohort: 'alpha-1' });
    client.setPlaytestConsent(true, false);
    await client.recordTurnEnd(turn);
    await client.submitPlaytestReport({
      category: 'narrative',
      severity: 'major',
      text: 'ACCOUNT_A_COHORT_1',
    });

    // 账号 B 也在批次 alpha-1 留下反馈
    mocks.sessionRef!.value = { user: { id: '456' }, access: { eligible: true } };
    enableServer({ cohort: 'alpha-1' });
    client.setPlaytestConsent(true, false);
    await client.submitPlaytestReport({
      category: 'ui',
      severity: 'minor',
      text: 'ACCOUNT_B_COHORT_1',
    });

    // 切回账号 A，中心服切换到批次 alpha-2
    mocks.sessionRef!.value = { user: { id: '123' }, access: { eligible: true } };
    enableServer({ cohort: 'alpha-2' });
    client.setPlaytestConsent(true, false);
    await client.submitPlaytestReport({
      category: 'bug',
      severity: 'minor',
      text: 'ACCOUNT_A_COHORT_2',
    });
    await client.refreshPlaytestCounts();

    // 1) 历史批次仅列出 A 自己的 alpha-1，不混入当前批次 alpha-2 或账号 B 的数据
    expect(client.playtestHistoryCohorts.value).toHaveLength(1);
    expect(client.playtestHistoryCohorts.value[0]).toMatchObject({
      cohort: 'alpha-1',
      reports: 1,
    });
    expect(client.playtestHistoryCohorts.value[0]!.events).toBeGreaterThanOrEqual(1);

    // 2) 自动上传严格只发当前批次 alpha-2，绝不跨批次补传 alpha-1
    mocks.request.mockResolvedValue({ ok: true });
    await client.uploadPlaytestNow();
    const batches = mocks.request.mock.calls
      .filter(([p]) => p === 'playtest/batch')
      .map(([, b]) => b as PlaytestBatch);
    expect(batches).toHaveLength(1);
    expect(batches[0]!.reports.map((r) => r.text)).toEqual(['ACCOUNT_A_COHORT_2']);
    expect(JSON.stringify(batches)).not.toContain('ACCOUNT_A_COHORT_1');
    expect(JSON.stringify(batches)).not.toContain('ACCOUNT_B_COHORT_1');

    // 3) 导出 A 的历史批次 alpha-1：仅包含 A 的 alpha-1，不含 alpha-2 与账号 B
    const exportedBlobs: Blob[] = [];
    const origCreateUrl = URL.createObjectURL;
    const origRevokeUrl = URL.revokeObjectURL;
    const origClick = HTMLAnchorElement.prototype.click;
    URL.createObjectURL = vi.fn((b: Blob) => {
      exportedBlobs.push(b);
      return 'blob:history';
    }) as typeof URL.createObjectURL;
    URL.revokeObjectURL = vi.fn() as typeof URL.revokeObjectURL;
    HTMLAnchorElement.prototype.click = vi.fn();
    try {
      const exported = await client.exportPlaytestFile({ kind: 'cohort', cohort: 'alpha-1' });
      expect(exported.reports).toBe(1);
      expect(exported.events).toBeGreaterThanOrEqual(1);
    } finally {
      URL.createObjectURL = origCreateUrl;
      URL.revokeObjectURL = origRevokeUrl;
      HTMLAnchorElement.prototype.click = origClick;
    }
    const exportedJson = JSON.parse(await exportedBlobs[0]!.text()) as {
      reports: Array<{ text: string }>;
    };
    expect(exportedJson.reports.map((r) => r.text)).toEqual(['ACCOUNT_A_COHORT_1']);
    expect(JSON.stringify(exportedJson)).not.toContain('ACCOUNT_A_COHORT_2');
    expect(JSON.stringify(exportedJson)).not.toContain('ACCOUNT_B_COHORT_1');

    // 4) 清空 A 的历史批次 alpha-1：删掉 A 的 alpha-1，保留 A 的 alpha-2 与账号 B 的 alpha-1
    await client.clearPlaytestData({ kind: 'cohort', cohort: 'alpha-1' });
    expect(client.playtestHistoryCohorts.value).toEqual([]);
    const aCohort1 = await listAllPlaytest({ ownerKey: 'user:123', cohort: 'alpha-1' });
    expect(aCohort1.events).toHaveLength(0);
    expect(aCohort1.reports).toHaveLength(0);
    const aCohort2 = await listAllPlaytest({ ownerKey: 'user:123', cohort: 'alpha-2' });
    expect(aCohort2.reports.map((r) => r.text)).toEqual(['ACCOUNT_A_COHORT_2']);
    const bCohort1 = await listAllPlaytest({ ownerKey: 'user:456', cohort: 'alpha-1' });
    expect(bCohort1.reports.map((r) => r.text)).toEqual(['ACCOUNT_B_COHORT_1']);
  });

  it('楼层引擎 recordFloorTurnEnd 写入 turn_end 并在累计 5 次完成回合后触发首页评价条', async () => {
    enableServer({ cohort: 'floor-beta' });
    client.setPlaytestConsent(true, false);

    for (let i = 1; i <= 5; i++) {
      await client.recordFloorTurnEnd(
        {
          turn: i,
          status: 'completed',
          durationMs: 1200 + i * 10,
          protocol: 'openai-chat',
          model: 'gpt-4o',
          metrics: { mainRequests: 1, durationMs: 1100, usage: { totalTokens: 600 + i } },
        },
        'floor-save-1',
      );
    }
    await client.recordFloorTurnEnd(
      {
        turn: 6,
        status: 'failed',
        durationMs: 500,
        protocol: 'openai-chat',
        model: 'gpt-4o',
        error: 'Request timed out',
      },
      'floor-save-1',
    );

    const stored = await listAllPlaytest({ ownerKey: 'user:123', cohort: 'floor-beta' });
    // 同一毫秒写入的事件按随机主键排序，按回合号核对完成和超时记录。
    const turns = stored.events
      .filter((e) => e.kind === 'turn_end')
      .sort((a, b) => a.turn - b.turn);
    expect(turns.map((event) => event.turn)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(turns[0]).toMatchObject({
      kind: 'turn_end',
      turn: 1,
      status: 'completed',
      storyContextV2: false,
      agents: [
        {
          agentId: 'direct_main',
          protocol: 'openai-chat',
          model: 'gpt-4o',
          tokensUsed: 601,
          rounds: 1,
          ok: true,
        },
      ],
    });
    expect(turns[5]).toMatchObject({
      kind: 'turn_end',
      turn: 6,
      status: 'failed',
      agents: [{ ok: false, errorCode: 'timeout' }],
    });
    expect(client.claimPlaytestRatingPrompt()).toBe(true);
  });

  it('从中心服 /config 接收问卷定义（空表单不显示），提交结构化问卷后记已填并按批次上传', async () => {
    // 1) 空表单 -> activePlaytestSurvey 为 null
    mocks.request.mockResolvedValueOnce({
      ok: true,
      enabled: true,
      canUpload: true,
      cohort: 'survey-c1',
      endsAt: null,
      survey: { id: 'empty', title: '空问卷', questions: [] },
    });
    await client.refreshPlaytestServerConfig();
    expect(client.activePlaytestSurvey()).toBeNull();
    expect(client.isPlaytestSurveyVisible()).toBe(false);

    // 2) 非空表单 -> 解析生效并可提交上传
    mocks.request.mockResolvedValueOnce({
      ok: true,
      enabled: true,
      canUpload: true,
      cohort: 'survey-c1',
      endsAt: null,
      survey: {
        id: 'sv-v1',
        title: '测试问卷',
        questions: [{ id: 'q1', type: 'rating', title: '打分', required: true, min: 1, max: 5 }],
      },
    });
    await client.refreshPlaytestServerConfig();
    expect(client.isPlaytestSurveyVisible()).toBe(true);
    expect(client.hasSubmittedPlaytestSurvey('sv-v1')).toBe(false);

    const saved = await client.submitPlaytestReport({
      category: 'other',
      severity: 'minor',
      text: '',
      survey: {
        surveyId: 'sv-v1',
        surveyTitle: '测试问卷',
        entry: 'home',
        answers: [{ questionId: 'q1', questionTitle: '打分', type: 'rating', value: 5 }],
      },
    });
    expect(saved).toBe(true);
    expect(client.hasSubmittedPlaytestSurvey('sv-v1')).toBe(true);

    mocks.request.mockResolvedValue({ ok: true });
    await client.uploadPlaytestNow();
    const batches = mocks.request.mock.calls
      .filter(([p]) => p === 'playtest/batch')
      .map(([, b]) => b as PlaytestBatch);
    expect(batches).toHaveLength(1);
    expect(batches[0]!.reports[0]?.survey).toEqual({
      surveyId: 'sv-v1',
      surveyTitle: '测试问卷',
      entry: 'home',
      answers: [{ questionId: 'q1', questionTitle: '打分', type: 'rating', value: 5 }],
    });
  });
});
