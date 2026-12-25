/**
 * rate-limiter.ts — 公网兜底转发的速率与并发限流器（无外部依赖）。
 *
 * 按主体（Discord userId 或客户端 IP）独立施加两道闸：
 * 1. 每分钟请求数上限（RPM 滑动窗口）
 * 2. 同时在飞连接上限（防慢速流式长连接耗尽服务端句柄）
 */

export interface ProxyRateLimitOptions {
  /** 每分钟最大请求数（默认 60） */
  maxRequestsPerMinute?: number;
  /** 单主体最大并发连接数（默认 6） */
  maxConcurrent?: number;
  /** 窗口时长（ms，默认 60_000） */
  windowMs?: number;
  /** 活跃主体桶上限（默认 10_000），饱和时对未登记主体 fail-closed 防止驱逐正常用户计数 */
  maxBuckets?: number;
  now?: () => number;
}

export type ProxyRateLimitDecision =
  | { allowed: true; release: () => void }
  | { allowed: false; reason: 'rate_limit' | 'concurrency_limit'; retryAfterSeconds: number };

const DEFAULT_MAX_RPM = 60;
const DEFAULT_MAX_CONCURRENT = 6;
const DEFAULT_WINDOW_MS = 60_000;
const MAX_BUCKETS = 10_000;

export class ProxyRateLimiter {
  private readonly maxRpm: number;
  private readonly maxConcurrent: number;
  private readonly windowMs: number;
  private readonly maxBuckets: number;
  private readonly now: () => number;
  private readonly timestamps = new Map<string, number[]>();
  private readonly inflight = new Map<string, number>();

  constructor(options: ProxyRateLimitOptions = {}) {
    this.maxRpm = Math.max(1, options.maxRequestsPerMinute ?? DEFAULT_MAX_RPM);
    this.maxConcurrent = Math.max(1, options.maxConcurrent ?? DEFAULT_MAX_CONCURRENT);
    this.windowMs = Math.max(1_000, options.windowMs ?? DEFAULT_WINDOW_MS);
    this.maxBuckets = Math.max(1, Math.floor(options.maxBuckets ?? MAX_BUCKETS));
    this.now = options.now ?? Date.now;
  }

  acquire(subjectKey: string): ProxyRateLimitDecision {
    const key = subjectKey.trim() || 'anonymous';
    const current = this.now();
    const cutoff = current - this.windowMs;

    const currentInflight = this.inflight.get(key) ?? 0;
    if (currentInflight >= this.maxConcurrent) {
      return { allowed: false, reason: 'concurrency_limit', retryAfterSeconds: 2 };
    }

    let list = this.timestamps.get(key);
    if (list) {
      list = list.filter((ts) => ts > cutoff);
      if (list.length === 0) this.timestamps.delete(key);
      else this.timestamps.set(key, list);
    }

    if (list && list.length >= this.maxRpm) {
      const oldest = list[0];
      const retryAfterMs = Math.max(1_000, oldest + this.windowMs - current);
      return {
        allowed: false,
        reason: 'rate_limit',
        retryAfterSeconds: Math.ceil(retryAfterMs / 1000),
      };
    }

    if (!list && this.timestamps.size >= this.maxBuckets) {
      this.prune(cutoff);
      if (this.timestamps.size >= this.maxBuckets) {
        // 所有活跃桶均在当前窗口内未过期：对未知新主体 fail-closed，避免伪造主体洪水驱逐合法用户的限流计数
        return {
          allowed: false,
          reason: 'rate_limit',
          retryAfterSeconds: Math.max(1, Math.ceil(this.windowMs / 1000)),
        };
      }
    }

    const nextList = list ? [...list, current] : [current];
    this.timestamps.set(key, nextList);
    this.inflight.set(key, currentInflight + 1);

    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      const count = (this.inflight.get(key) ?? 1) - 1;
      if (count <= 0) this.inflight.delete(key);
      else this.inflight.set(key, count);
    };

    return { allowed: true, release };
  }

  private prune(cutoff: number): void {
    for (const [key, list] of this.timestamps.entries()) {
      const kept = list.filter((ts) => ts > cutoff);
      if (kept.length === 0) this.timestamps.delete(key);
      else this.timestamps.set(key, kept);
    }
  }
}
