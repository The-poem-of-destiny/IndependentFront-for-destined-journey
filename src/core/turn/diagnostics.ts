import type { Floor } from './floor-store';
import { row } from './actions/shared';

const encoder = new TextEncoder();
const bytes = (value: unknown) => encoder.encode(JSON.stringify(value)).byteLength;
const count = (value: unknown) => (Array.isArray(value) ? value.length : null);
const number = (value: unknown) =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;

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
