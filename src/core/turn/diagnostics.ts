import type { Floor, JournalEntry } from './floor-store';
import { row } from './actions/shared';

const encoder = new TextEncoder();
const bytes = (value: unknown) => encoder.encode(JSON.stringify(value)).byteLength;
const count = (value: unknown) => (Array.isArray(value) ? value.length : null);
const number = (value: unknown) =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;

function qualityOf(value: unknown) {
  const { visible, minimum, threshold, level } = row(value);
  if (
    typeof visible !== 'number' ||
    !Number.isSafeInteger(visible) ||
    visible < 0 ||
    typeof minimum !== 'number' ||
    !Number.isSafeInteger(minimum) ||
    minimum < 1 ||
    typeof threshold !== 'number' ||
    !Number.isInteger(threshold) ||
    threshold < 1 ||
    threshold > 100 ||
    (level !== 'ok' && level !== 'slight' && level !== 'short' && level !== 'suspected')
  )
    return null;
  return { visible, minimum, threshold, level };
}

/** 分支附加用量按类别独立汇总。隐藏不撤销消费，缺少任一条用量时该项总数保持未知。 */
export function journalDiagnostics(entries: JournalEntry[]) {
  function totals(kind: JournalEntry['kind']) {
    const group = entries.filter((e) => e.kind === kind);
    const metrics = group.map((e) => row(e.metrics));
    const usage = metrics.map((m) => row(m.usage));
    const sum = (values: Record<string, unknown>[], key: string) => {
      let total = 0;
      for (const value of values) {
        const n = number(value[key]);
        if (n === null || !Number.isSafeInteger(total + n)) return null;
        total += n;
      }
      return total;
    };
    return {
      entries: group.length,
      hidden: group.filter((e) => e.hidden).length,
      pending: group.filter((e) => e.status === 'pending').length,
      failed: group.filter((e) => e.status === 'failed').length,
      mainRequests: sum(metrics, 'mainRequests'),
      backgroundRequests: sum(metrics, 'backgroundRequests'),
      toolCalls: sum(metrics, 'toolCalls'),
      inputTokens: sum(usage, 'inputTokens'),
      outputTokens: sum(usage, 'outputTokens'),
      totalTokens: sum(usage, 'totalTokens'),
      reasoningTokens: sum(usage, 'reasoningTokens'),
      cacheReadTokens: sum(usage, 'cacheReadTokens'),
      cacheWriteTokens: sum(usage, 'cacheWriteTokens'),
    };
  }
  return { discussion: totals('discussion'), normal: totals('normal'), large: totals('large') };
}

/**
 * 只出固定枚举和数值。不得直接展开存档数据，模型名、错误、路径和条目名也可能包含私有文本。
 * 字节数为未去重的各部分 JSON 大小，不含数据库页和索引。
 */
export function floorDiagnostics(floor: Floor) {
  const { stat, runtime, operations, input, text, raw } = floor.data;
  const { request, ...state } = runtime;
  const metrics = row(runtime.metrics);
  const usage = row(metrics.usage);
  const trace = row(runtime.sources);
  const kind = floor.parentId === null ? 'opening' : runtime.kind === 'local' ? 'local' : 'story';
  const local = kind !== 'story';
  return {
    kind,
    mode: runtime.generationMode === 'direct_cached' ? 'direct_cached' : 'direct',
    corrected: runtime.correction === true,
    mainRequests: local ? 0 : number(metrics.mainRequests),
    backgroundRequests: local ? 0 : number(metrics.backgroundRequests),
    toolCalls: local ? 0 : number(metrics.toolCalls),
    quality: local || runtime.correction === true ? null : qualityOf(row(runtime.report).quality),
    firstTokenMs: number(metrics.firstTokenMs),
    durationMs: number(metrics.durationMs),
    inputTokens: number(usage.inputTokens),
    outputTokens: number(usage.outputTokens),
    cacheReadTokens: number(usage.cacheReadTokens),
    cacheWriteTokens: number(usage.cacheWriteTokens),
    estimatedInputTokens:
      number(row(row(request).wire).estimatedTokens) ?? number(trace.estimatedTokens),
    cachedHistory: number(trace.cachedHistory),
    omittedMessages: number(trace.omittedMessages),
    omittedTokens: number(row(trace.budget).omittedTokens),
    activations: count(trace.active),
    operations: operations.length,
    warnings: count(runtime.warnings),
    changes: count(runtime.changes),
    jsonBytes: {
      message: bytes({ input, text, raw }),
      snapshot: bytes({ stat, runtime: state, operations }),
      request: request == null ? 0 : bytes(request),
    },
  };
}
