type Usage = 'settings' | 'runtime';

function bounded(
  value: unknown,
  min: number,
  max: number,
  fallback: number,
  usage: Usage = 'settings',
) {
  const raw = typeof value === 'string' && value.trim() ? Number(value) : value;
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return fallback;
  const n = Math.trunc(raw);
  // 内部调用可显式缩小到 1 条。设置表单和持久化仍按界面下限约束。
  if (usage === 'runtime' && n > 0 && n < min) return n;
  return Math.min(max, Math.max(min, n));
}

export function recallLimits(value: unknown, pool: unknown, usage: Usage = 'runtime') {
  const count = bounded(value, 5, 50, 20, usage);
  return { count, candidates: bounded(pool, count, 100, 60) };
}

export function snapshotLimit(value: unknown, usage: Usage = 'runtime') {
  return bounded(value, 10, 50, 30, usage);
}

/** 旧引擎会实际淘汰快照。自动载入、另存设置时不得把既有的大窗口缩小到列表上限。 */
export function snapshotRetentionLimit(value: unknown) {
  return bounded(value, 10, Number.MAX_SAFE_INTEGER, 30);
}

export function normalizeMemorySettings(settings: Record<string, unknown>) {
  const { count, candidates } = recallLimits(
    settings.memoryRecallCount,
    settings.memoryCandidateCount,
    'settings',
  );
  return {
    memoryRecallCount: count,
    memoryCandidateCount: candidates,
    memorySnapshotLimit: snapshotRetentionLimit(settings.memorySnapshotLimit),
  };
}
