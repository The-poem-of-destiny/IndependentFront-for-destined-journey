#!/usr/bin/env node
/**
 * 实机测试数据汇总（设计：docs/planning/2026-11-11-playtest-feedback-design.md §6.3）。
 *
 * 输入：玩家「导出反馈包」的文件（source: client）和/或中心服 `export-playtest.mjs` 的导出
 * （source: server），可混着传；同一条记录按 id 去重，有 testerId 的那份优先。
 * 输出：Markdown 汇总，末尾附调试手册（docs/reference/debug-loop-handbook.md）的 P0–P3 问题表，
 * 人工填完放进 `docs/reviews/<日期>-playtest-*.md`。
 *
 * 🔴 报告会进仓库：正文摘录**只标有无，原文一个字都不输出**；测试者只显示匿名 ID 前 8 位。
 *    中心服导出带 `--with-contacts` 时的 contacts 字段这里不读。
 *
 * 用法：
 *   node scripts/playtest-report.mjs <导出文件...>                     输出到终端
 *   node scripts/playtest-report.mjs <导出文件...> --out <新文件.md>   写文件（不覆盖已有文件）
 *   可选 --top <N>：报错聚类显示前 N 条（默认 10）
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const ACTIONS = [
  ['rollback', '回退'],
  ['regenerate', '重新生成'],
  ['prose_rewrite', '润色'],
  ['restore_snapshot', '读快照'],
  ['restart_combat', '重开战斗'],
  ['cancel_generation', '停止生成'],
];
/** 设计 §6.3 的「玩家不满意信号」只算这三种 */
const DISSATISFACTION = new Set(['rollback', 'regenerate', 'prose_rewrite']);
const SEVERITY_ORDER = ['blocker', 'major', 'minor'];
const SEVERITY_LABEL = { blocker: '无法继续', major: '影响明显', minor: '小问题' };
const CATEGORY_LABEL = {
  bug: '故障',
  narrative: '叙事',
  balance: '数值',
  ui: '界面',
  performance: '性能',
  other: '其他',
};

/** 报错归并用的指纹：抹掉引号内容、id 和数字，让同一处代码的报错落到一行 */
export function errorFingerprint(message) {
  return String(message)
    .replace(/"[^"]*"|'[^']*'|`[^`]*`/g, '"…"')
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, '<id>')
    .replace(/\b[0-9a-f]{8,}\b/gi, '<id>')
    .replace(/\d+(?:\.\d+)?/g, 'N')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 160);
}

function percentile(values, p) {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil((p / 100) * sorted.length) - 1)];
}

const seconds = (ms) => `${(ms / 1000).toFixed(1)}s`;
const percent = (n, d) => (d > 0 ? `${((n / d) * 100).toFixed(1)}%` : '-');
const oneLine = (value, max = Infinity) =>
  String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
const cell = (value) => oneLine(value).replace(/\|/g, '\\|');
const shortTester = (id) => (id.startsWith('file:') ? id : id.slice(0, 8));
const countBy = (items, key) => {
  const map = new Map();
  for (const item of items) map.set(key(item), (map.get(key(item)) ?? 0) + 1);
  return map;
};
const formatCounts = (map) =>
  [...map.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([k, v]) => `${k} ${v}`)
    .join('、');
const table = (header, rows) =>
  [
    `| ${header.join(' | ')} |`,
    `| ${header.map(() => '---').join(' | ')} |`,
    ...rows.map((row) => `| ${row.map(cell).join(' | ')} |`),
  ].join('\n');

/** 合并多份导出：校验外形、补测试者、按 id 去重 */
function mergeFiles(files) {
  const events = new Map();
  const reports = new Map();
  const sources = [];
  for (const { name, data } of files) {
    if (data?.schema !== 1 || !Array.isArray(data.events) || !Array.isArray(data.reports))
      throw new Error(`${name} 不是 schema 1 的实机测试导出文件`);
    sources.push({
      name,
      source: data.source ?? 'client',
      events: data.events.length,
      reports: data.reports.length,
    });
    // 客户端导出没有 testerId：一个文件当作一台设备
    const tester = (row) => row.testerId ?? `file:${name}`;
    for (const [rows, into] of [
      [data.events, events],
      [data.reports, reports],
    ]) {
      for (const row of rows) {
        const existing = into.get(row.id);
        if (!existing || (!existing.testerId && row.testerId))
          into.set(row.id, { ...row, tester: tester(row) });
      }
    }
  }
  const byTime = (a, b) => a.at - b.at;
  return {
    sources,
    events: [...events.values()].sort(byTime),
    reports: [...reports.values()].sort(byTime),
  };
}

function overview({ events, reports }) {
  const turns = events.filter((e) => e.kind === 'turn_end');
  const times = [...events, ...reports].map((r) => r.at);
  const range = times.length
    ? `${new Date(Math.min(...times)).toISOString().slice(0, 10)} ~ ${new Date(Math.max(...times)).toISOString().slice(0, 10)}`
    : '-';
  const versions = (key) =>
    [...new Set([...events, ...reports].map((r) => r[key] ?? '-'))].join('、');
  return table(
    ['测试者', '会话', '事件', '回合', '反馈', '评价', '时间范围', '应用版本', '内容包版本'],
    [
      [
        new Set([...events, ...reports].map((r) => r.tester)).size,
        new Set([...events, ...reports].map((r) => r.sessionId)).size,
        events.length,
        turns.length,
        reports.filter((r) => r.rating === undefined).length,
        reports.filter((r) => r.rating !== undefined).length,
        range,
        versions('appVersion'),
        versions('packVersion'),
      ],
    ],
  );
}

function agentTable(turns) {
  const groups = new Map();
  for (const call of turns.flatMap((t) => t.agents)) {
    const key = `${call.agentId}\u0000${call.protocol}\u0000${call.model}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(call);
  }
  const rows = [...groups.values()]
    .sort((a, b) => a[0].agentId.localeCompare(b[0].agentId) || b.length - a.length)
    .map((calls) => {
      const failed = calls.filter((c) => !c.ok);
      const avg = (pick) => calls.reduce((sum, c) => sum + pick(c), 0) / calls.length;
      return [
        calls[0].agentId,
        calls[0].protocol,
        calls[0].model,
        calls.length,
        seconds(
          percentile(
            calls.map((c) => c.durationMs),
            50,
          ),
        ),
        seconds(
          percentile(
            calls.map((c) => c.durationMs),
            95,
          ),
        ),
        Math.round(avg((c) => c.tokensUsed)),
        avg((c) => c.rounds).toFixed(1),
        percent(failed.length, calls.length),
        formatCounts(countBy(failed, (c) => c.errorCode ?? 'other')) || '-',
      ];
    });
  if (rows.length === 0) return '没有 Agent 调用记录。';
  return table(
    [
      'Agent',
      '协议',
      '模型',
      '调用',
      'p50 耗时',
      'p95 耗时',
      '平均 tokens',
      '平均轮次',
      '失败率',
      '错误类',
    ],
    rows,
  );
}

function turnSection(turns, actions) {
  const completed = turns.filter((t) => t.status === 'completed').length;
  const durations = turns.map((t) => t.durationMs);
  const lines = [
    `- 状态：${formatCounts(countBy(turns, (t) => t.status)) || '-'}`,
    `- 回合耗时：p50 ${seconds(percentile(durations, 50))}，p95 ${seconds(percentile(durations, 95))}`,
    `- Story 上下文 v2：${percent(turns.filter((t) => t.storyContextV2).length, turns.length)}`,
  ];
  const counts = countBy(actions, (a) => a.action);
  const unhappy = actions.filter((a) => DISSATISFACTION.has(a.action)).length;
  const rows = ACTIONS.map(([key, label]) => [
    label,
    counts.get(key) ?? 0,
    percent(counts.get(key) ?? 0, completed),
  ]);
  rows.push(['不满意信号合计（回退 + 重新生成 + 润色）', unhappy, percent(unhappy, completed)]);
  return `${lines.join('\n')}\n\n### 玩家操作（÷ 完成回合 ${completed}）\n\n${table(['操作', '次数', '比率'], rows)}`;
}

function combatSection(combats) {
  if (combats.length === 0) return '没有战斗记录。';
  const avgRounds = combats.reduce((sum, c) => sum + c.rounds, 0) / combats.length;
  return [
    `- 场次：${combats.length}`,
    `- 结局：${formatCounts(countBy(combats, (c) => c.outcome))}`,
    `- 平均回合数：${avgRounds.toFixed(1)}`,
    `- 时长：p50 ${seconds(
      percentile(
        combats.map((c) => c.durationMs),
        50,
      ),
    )}，p95 ${seconds(
      percentile(
        combats.map((c) => c.durationMs),
        95,
      ),
    )}`,
  ].join('\n');
}

function errorSection(errors, top) {
  if (errors.length === 0) return '没有前端报错记录。';
  const groups = new Map();
  for (const error of errors) {
    const key = errorFingerprint(error.message);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(error);
  }
  const rows = [...groups.entries()]
    .sort((a, b) => b[1].length - a[1].length)
    .slice(0, top)
    .map(([fingerprint, items], index) => [
      index + 1,
      fingerprint,
      items.length,
      new Set(items.map((e) => e.tester)).size,
      formatCounts(countBy(items, (e) => e.source)),
      formatCounts(countBy(items, (e) => e.view)),
      [...new Set(items.map((e) => e.appVersion))].join('、'),
    ]);
  return `共 ${errors.length} 条，${groups.size} 类，显示前 ${rows.length} 类。\n\n${table(
    ['#', '指纹', '次数', '测试者', '来源', '界面', '版本'],
    rows,
  )}`;
}

function ratingSection(ratings) {
  if (ratings.length === 0) return '没有本局评价。';
  const avg = ratings.reduce((sum, r) => sum + r.rating, 0) / ratings.length;
  const dist = [5, 4, 3, 2, 1].map(
    (n) => `${n} 星 ${ratings.filter((r) => r.rating === n).length}`,
  );
  const comments = ratings
    .filter((r) => r.text.trim())
    .map((r) => `- ${r.rating} 星（${shortTester(r.tester)}）：${oneLine(r.text, 200)}`);
  return [
    `- ${ratings.length} 条，平均 ${avg.toFixed(2)}`,
    `- 分布：${dist.join('、')}`,
    ...comments,
  ].join('\n');
}

/** 反馈关联的回合指标：优先取 recentEventIds 里与反馈同回合的 turn_end，否则取最近一条 */
function linkedTurn(report, eventsById) {
  const turns = report.recentEventIds
    .map((id) => eventsById.get(id))
    .filter((e) => e?.kind === 'turn_end')
    .sort((a, b) => b.at - a.at);
  const turn = turns.find((t) => t.turn === report.turn) ?? turns[0];
  if (!turn) return '-';
  const failed = turn.agents
    .filter((a) => !a.ok)
    .map((a) => `${a.agentId}(${a.errorCode ?? 'other'})`);
  return `第 ${turn.turn} 回合 ${seconds(turn.durationMs)} ${turn.status}${failed.length ? `，失败 ${failed.join('、')}` : ''}`;
}

function feedbackSection(feedback, events) {
  if (feedback.length === 0) return '没有反馈。';
  const categories = Object.keys(CATEGORY_LABEL);
  const matrix = SEVERITY_ORDER.map((severity) => [
    SEVERITY_LABEL[severity],
    ...categories.map(
      (c) => feedback.filter((r) => r.severity === severity && r.category === c).length,
    ),
  ]);
  const eventsById = new Map(events.map((e) => [e.id, e]));
  const sorted = [...feedback].sort(
    (a, b) =>
      SEVERITY_ORDER.indexOf(a.severity) - SEVERITY_ORDER.indexOf(b.severity) || a.at - b.at,
  );
  const rows = sorted.map((r, index) => [
    index + 1,
    SEVERITY_LABEL[r.severity] ?? r.severity,
    CATEGORY_LABEL[r.category] ?? r.category,
    shortTester(r.tester),
    r.turn ?? '-',
    oneLine(r.text, 200),
    linkedTurn(r, eventsById),
    r.excerpt ? '有' : '无',
  ]);
  return `${table(['严重度', ...categories.map((c) => CATEGORY_LABEL[c])], matrix)}\n\n${table(
    ['#', '严重度', '类别', '测试者', '回合', '内容', '关联指标', '正文摘录'],
    rows,
  )}`;
}

/**
 * @param {{ name: string; data: unknown }[]} files
 * @param {{ top?: number; now?: Date }} [options]
 */
export function buildPlaytestReport(files, options = {}) {
  const { top = 10, now = new Date() } = options;
  const data = mergeFiles(files);
  const ofKind = (kind) => data.events.filter((e) => e.kind === kind);
  const turns = ofKind('turn_end');
  const ratings = data.reports.filter((r) => r.rating !== undefined);
  const feedback = data.reports.filter((r) => r.rating === undefined);
  return [
    '# 实机测试汇总',
    '',
    `> 生成于 ${now.toISOString()}，由 \`scripts/playtest-report.mjs\` 产出。只含聚合与匿名测试者 ID，不含正文摘录。`,
    '',
    table(
      ['来源文件', '类型', '事件', '反馈'],
      data.sources.map((s) => [s.name, s.source, s.events, s.reports]),
    ),
    '',
    '## 概览',
    '',
    overview(data),
    '',
    '## Agent × 模型',
    '',
    agentTable(turns),
    '',
    '## 回合',
    '',
    turnSection(turns, ofKind('player_action')),
    '',
    '## 战斗',
    '',
    combatSection(ofKind('combat_end')),
    '',
    `## 前端报错 Top ${top}`,
    '',
    errorSection(ofKind('error'), top),
    '',
    '## 本局评价',
    '',
    ratingSection(ratings),
    '',
    '## 反馈',
    '',
    feedbackSection(feedback, data.events),
    '',
    '## 问题清单（人工填写）',
    '',
    '优先级口径见 `docs/reference/debug-loop-handbook.md`。',
    '',
    table(['#', '优先级', '问题简述', '根因', '修法', '涉及文件'], [['1', '', '', '', '', '']]),
    '',
  ].join('\n');
}

function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { out: { type: 'string' }, top: { type: 'string' } },
  });
  if (positionals.length === 0) {
    console.error(
      '用法：node scripts/playtest-report.mjs <导出文件...> [--out <新文件.md>] [--top N]',
    );
    process.exit(1);
  }
  const top = values.top ? Number(values.top) : 10;
  if (!Number.isInteger(top) || top < 1) {
    console.error('--top 需要正整数');
    process.exit(1);
  }
  const files = positionals.map((path) => ({
    name: basename(path),
    data: JSON.parse(readFileSync(resolve(path), 'utf8')),
  }));
  const markdown = buildPlaytestReport(files, { top });
  if (!values.out) {
    process.stdout.write(markdown);
    return;
  }
  // wx：不覆盖已经人工填过问题清单的报告
  writeFileSync(resolve(values.out), markdown, { flag: 'wx' });
  console.log(`已写入 ${resolve(values.out)}`);
}

// 只有直接执行时才跑；被测试 import 时不跑。
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main();
}
