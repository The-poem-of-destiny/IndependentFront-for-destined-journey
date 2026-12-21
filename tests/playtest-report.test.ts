import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  buildPlaytestReport,
  errorFingerprint,
  readPlaytestExportFile,
} from '../scripts/playtest-report.mjs';

const base = {
  sessionId: 's1',
  saveKey: 'abc123abc123',
  appVersion: '0.9.0',
  packVersion: '2.8.0',
};
const agent = (overrides: Record<string, unknown> = {}) => ({
  agentId: 'story',
  protocol: 'openai-chat',
  model: 'm1',
  durationMs: 4000,
  tokensUsed: 1000,
  rounds: 1,
  ok: true,
  ...overrides,
});
const turnEnd = (id: string, turn: number, at: number, agents = [agent()]) => ({
  ...base,
  id,
  at,
  kind: 'turn_end',
  turn,
  status: 'completed',
  durationMs: 5000,
  agents,
  storyContextV2: true,
});

const clientFile = {
  schema: 1,
  source: 'client',
  exportedAt: '2026-11-14T00:00:00.000Z',
  appVersion: '0.9.0',
  events: [
    turnEnd('e1', 1, 1000),
    turnEnd('e2', 2, 2000, [agent({ ok: false, errorCode: 'timeout', durationMs: 60000 })]),
    { ...base, id: 'e3', at: 2100, kind: 'player_action', action: 'rollback' },
    {
      ...base,
      id: 'e4',
      at: 2200,
      kind: 'error',
      source: 'vue',
      message: "TypeError: Cannot read properties of undefined (reading 'name')",
      stack: '',
      view: 'game',
    },
    {
      ...base,
      id: 'e5',
      at: 2300,
      kind: 'error',
      source: 'window',
      message: "TypeError: Cannot read properties of undefined (reading 'hp')",
      stack: '',
      view: 'game',
    },
  ],
  reports: [
    {
      ...base,
      id: 'r1',
      at: 2400,
      category: 'narrative',
      severity: 'major',
      text: '这一段 | 人物突然换了名字',
      turn: 2,
      excerpt: { playerInput: 'SECRET INPUT', narrative: 'SECRET NARRATIVE' },
      recentEventIds: ['e5', 'e4', 'e3', 'e2', 'e1'],
    },
    {
      ...base,
      id: 'r2',
      at: 2500,
      category: 'other',
      severity: 'minor',
      text: '还行',
      rating: 4,
      recentEventIds: [],
    },
  ],
};

// 中心服导出与玩家导出重叠了 e1，带 testerId 的那份应当胜出
const serverFile = {
  schema: 1,
  source: 'server',
  exportedAt: '2026-11-15T00:00:00.000Z',
  events: [
    { ...turnEnd('e1', 1, 1000), testerId: 'f00dfeedcafe0123', cohort: 'w1', receivedAt: 1 },
    {
      ...turnEnd('e6', 3, 3000, [agent({ model: 'm2', durationMs: 2000 })]),
      testerId: 'f00dfeedcafe0123',
    },
  ],
  reports: [],
};

const build = () =>
  buildPlaytestReport(
    [
      { name: 'client.json', data: clientFile },
      { name: 'server.json', data: serverFile },
    ],
    { now: new Date('2026-11-20T00:00:00.000Z') },
  );

describe('playtest-report', () => {
  it('指纹抹掉引号内容、id 与数字，同一处代码的报错归为一类', () => {
    expect(errorFingerprint("Cannot read 'name' of 3f2a9c1d-0000-4000-8000-123456789abc")).toBe(
      errorFingerprint("Cannot read 'hp' of 00000000-1111-4222-8333-444444444444"),
    );
    expect(errorFingerprint('timeout after 120000ms')).toBe('timeout after Nms');
  });

  it('合并去重并按 Agent × 模型聚合', () => {
    const report = build();
    // e1 去重后：story/m1 共 2 次调用（e1、e2），其中一次超时
    expect(report).toContain(
      '| story | openai-chat | m1 | 2 | 4.0s | 60.0s | 1000 | 1.0 | 50.0% | timeout 1 |',
    );
    expect(report).toContain('| story | openai-chat | m2 | 1 |');
    // 测试者：一个客户端文件 + 一个中心服 testerId（只显示前 8 位）
    expect(report).toMatch(/\| 2 \| 1 \| 6 \| 3 \| 1 \| 1 \|/);
  });

  it('不满意信号按完成回合算比率，报错按指纹聚类', () => {
    const report = build();
    expect(report).toContain('| 回退 | 1 | 33.3% |');
    expect(report).toContain('| 不满意信号合计（回退 + 重新生成 + 润色） | 1 | 33.3% |');
    expect(report).toContain('共 2 条，1 类');
  });

  it('反馈关联同回合指标、转义表格竖线；评价单列', () => {
    const report = build();
    expect(report).toContain('第 2 回合 5.0s completed，失败 story(timeout)');
    expect(report).toContain('这一段 \\| 人物突然换了名字');
    expect(report).toContain('- 1 条，平均 4.00');
    expect(report).toContain('- 4 星（file:client.json）：还行');
  });

  it('正文摘录只标有无，原文不进报告；测试者 ID 不完整输出', () => {
    const report = build();
    expect(report).not.toContain('SECRET');
    expect(report).toContain('| 有 |');
    expect(report).not.toContain('f00dfeedcafe0123');
  });

  it('不是 schema 1 导出文件时报出文件名', () => {
    expect(() => buildPlaytestReport([{ name: 'bad.json', data: { schema: 2 } }])).toThrow(
      'bad.json',
    );
  });

  it('两个存档同为第 5 回合时只关联同测试者、同 saveKey 的回合，缺失可靠关联标为未知（PT-08）', () => {
    const saveATurn5 = {
      ...turnEnd('turn-a5', 5, 5000, [agent({ ok: true })]),
      saveKey: 'saveaaaaaaaa',
      testerId: 'tester1111111111',
    };
    const saveBTurn5 = {
      ...turnEnd('turn-b5', 5, 5100, [agent({ ok: false, errorCode: 'http_5xx' })]),
      status: 'failed',
      saveKey: 'savebbbbbbbb',
      testerId: 'tester1111111111',
    };
    const otherTesterSameSave = {
      ...turnEnd('turn-other', 5, 5200, [agent({ ok: false, errorCode: 'timeout' })]),
      status: 'failed',
      saveKey: 'saveaaaaaaaa',
      testerId: 'tester2222222222',
    };

    const md = buildPlaytestReport([
      {
        name: 'server.json',
        data: {
          schema: 1,
          source: 'server',
          exportedAt: '2026-12-13T00:00:00.000Z',
          events: [saveATurn5, saveBTurn5, otherTesterSameSave],
          reports: [
            {
              ...base,
              id: 'rep-a',
              at: 5300,
              saveKey: 'saveaaaaaaaa',
              testerId: 'tester1111111111',
              category: 'bug',
              severity: 'major',
              text: '存档A第5回合反馈',
              turn: 5,
              // recentEventIds 同时混入了存档B与另一测试者的第 5 回合，但必须只关联存档A自己的成功回合
              recentEventIds: ['turn-other', 'turn-b5', 'turn-a5'],
            },
            {
              ...base,
              id: 'rep-cross',
              at: 5400,
              saveKey: 'savecccccccc',
              testerId: 'tester1111111111',
              category: 'bug',
              severity: 'minor',
              text: '存档C缺少同档事件',
              turn: 5,
              recentEventIds: ['turn-b5', 'turn-a5'],
            },
          ],
        },
      },
    ]);

    expect(md).toContain('| 存档A第5回合反馈 | 第 5 回合 5.0s completed |');
    expect(md).toContain('| 存档C缺少同档事件 | 未知 |');
  });

  it('支持 18 万条含 12 次调用的回合汇总而不爆栈，并支持流式读取导出文件（CP-09）', () => {
    const twelveAgents = Array.from({ length: 12 }, (_, idx) =>
      agent({ agentId: `agent_${idx}`, durationMs: 1000 + idx * 100, tokensUsed: 500 }),
    );
    const events = Array.from({ length: 180_000 }, (_, i) => ({
      ...base,
      id: `e-${i}`,
      at: 1_700_000_000_000 + i * 1000,
      kind: 'turn_end',
      turn: (i % 100) + 1,
      status: 'completed',
      durationMs: 12_000,
      agents: twelveAgents,
      storyContextV2: true,
      testerId: `tester-${i % 20}`,
    }));

    const md = buildPlaytestReport([
      {
        name: 'scale-180k.json',
        data: {
          schema: 1,
          source: 'server',
          exportedAt: '2026-12-13T00:00:00.000Z',
          events,
          reports: [],
        },
      },
    ]);
    // 20 个不同匿名测试者各自计为独立会话（PT-04：按测试者 + 会话组合去重）
    expect(md).toContain('| 20 | 20 | 180000 | 180000 | 0 | 0 |');
    expect(md).toContain('| agent_0 | openai-chat | m1 | 180000 |');

    // 验证大文件流式分块解析器（强制设低阈值走流式分支）
    const dir = mkdtempSync(join(tmpdir(), 'report-stream-'));
    try {
      const p = join(dir, 'sample.json');
      writeFileSync(p, JSON.stringify(clientFile, null, 2), 'utf8');
      const streamed = readPlaytestExportFile(p, 10) as {
        schema: number;
        events: unknown[];
        reports: unknown[];
      };
      expect(streamed.schema).toBe(1);
      expect(streamed.events).toHaveLength(clientFile.events.length);
      expect(streamed.reports).toHaveLength(clientFile.reports.length);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 30_000);

  it('按匿名测试者与会话组合去重：同账号连续记录只计一次，换号后分别计数（PT-04）', () => {
    const md = buildPlaytestReport([
      {
        name: 'server-sessions.json',
        data: {
          schema: 1,
          source: 'server',
          exportedAt: '2026-12-22T00:00:00.000Z',
          events: [
            // 同一测试者连续记录同一 sessionId -> 只计 1 次
            { ...turnEnd('a-1', 1, 1000), sessionId: 'shared-s', testerId: 'tester_aaaa1111' },
            { ...turnEnd('a-2', 2, 2000), sessionId: 'shared-s', testerId: 'tester_aaaa1111' },
            // 另一测试者即使因旧客户端复用同一 sessionId，也必须分别计数
            { ...turnEnd('b-1', 1, 3000), sessionId: 'shared-s', testerId: 'tester_bbbb2222' },
            // 换号后生成的新 sessionId 也分别计数
            { ...turnEnd('c-1', 1, 4000), sessionId: 'fresh-s', testerId: 'tester_cccc3333' },
          ],
          reports: [
            {
              ...base,
              id: 'r-a',
              at: 2100,
              sessionId: 'shared-s',
              testerId: 'tester_aaaa1111',
              category: 'bug',
              severity: 'minor',
              text: '同账号同会话反馈',
              recentEventIds: [],
            },
          ],
        },
      },
    ]);
    // 测试者 3 位，会话 3 个（A 连续 2 事件 + 1 反馈合为 1 个，B 单独 1 个，C 单独 1 个）
    expect(md).toContain('| 3 | 3 | 4 | 4 | 1 | 0 |');
  });
});
