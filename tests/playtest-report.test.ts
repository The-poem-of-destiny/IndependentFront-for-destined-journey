import { describe, expect, it } from 'vitest';
import { buildPlaytestReport, errorFingerprint } from '../scripts/playtest-report.mjs';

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
});
