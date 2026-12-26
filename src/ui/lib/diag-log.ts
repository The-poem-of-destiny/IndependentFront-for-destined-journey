/**
 * diag-log —— 前端诊断环形缓冲（toast / 未捕获错误 / 未处理 rejection / Vue 组件错误）
 *
 * 目的：toast 一闪而过、未捕获错误只在控制台滚走，事后（尤其是 AI 在浏览器里自测时）
 * 读不到。这里把它们按到达顺序记进一个模块级数组（上限 200 条，超出丢最旧），
 * 并同步打一行 console；页面里用 `window.__podDiag.entries()` 读取、`clear()` 清空。
 *
 * 🔴 不 import ui-store（ui-store 反过来调 reportDiag，会成环），level 类型在本文件自定义。
 * 🔴 类型一律不 export（knip 棘轮跟踪 types）；挂载点用 `declare global` 声明。
 */
import type { App, ComponentPublicInstance } from 'vue';
import { isProtectedContentInstalled, subscribePackRuntime } from '@engine/content/pack-runtime';
import { redactSecrets } from '@engine/utils/redact-secrets';

type DiagSource = 'toast' | 'error' | 'rejection' | 'vue';
type DiagLevel = 'info' | 'success' | 'warning' | 'error';

interface DiagEntry {
  ts: number;
  source: DiagSource;
  level: DiagLevel;
  message: string;
  detail?: string;
}

interface PodDiagHandle {
  /** 返回缓冲的浅拷贝（按到达顺序，最旧在前） */
  entries: () => DiagEntry[];
  clear: () => void;
}

declare global {
  interface Window {
    __podDiag?: PodDiagHandle;
  }
}

/** 缓冲上限；超出丢最旧 */
const MAX_ENTRIES = 200;
const MAX_MESSAGE_CHARS = 2000;
const MAX_PROTECTED_MESSAGE_CHARS = 240;
const MAX_DETAIL_CHARS = 4000;

const buffer: DiagEntry[] = [];

// 内容包切换、锁定或卸载时自动清空诊断缓冲，避免敏感错误信息跨状态残留在内存中
subscribePackRuntime(() => {
  buffer.length = 0;
});

function truncate(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max)}…（已截断）` : text;
}

/** 任意值转成可读字符串：Error 取 `name: message`，其余 String，失败再试 JSON */
function describe(value: unknown): string {
  if (value instanceof Error) return `${value.name}: ${value.message}`;
  if (typeof value === 'string') return value;
  try {
    const s = String(value);
    if (s !== '[object Object]') return s;
  } catch {
    // String() 可能被自定义 toString 抛错，落到 JSON 兜底
  }
  try {
    return JSON.stringify(value) ?? '(无法描述)';
  } catch {
    return '(无法描述)';
  }
}

function stackOf(value: unknown): string | undefined {
  return value instanceof Error && typeof value.stack === 'string' ? value.stack : undefined;
}

/**
 * 记一条诊断并打 console（error → error、warning → warn、其余 → info）。
 * 首参固定为 `[source] message`，有 `raw` 时作第二参（便于在控制台展开原对象）。
 * 永不抛；不读 window，node 环境可直接调用。
 */
export function reportDiag(
  source: DiagSource,
  level: DiagLevel,
  message: string,
  detail?: string,
  raw?: unknown,
): void {
  try {
    const protectedMode = isProtectedContentInstalled();
    const sanitizedMessage = redactSecrets(String(message));
    const entry: DiagEntry = {
      ts: Date.now(),
      source,
      level,
      message: truncate(
        protectedMode ? sanitizedMessage.replace(/\s+/g, ' ').trim() : sanitizedMessage,
        protectedMode ? MAX_PROTECTED_MESSAGE_CHARS : MAX_MESSAGE_CHARS,
      ),
    };
    if (detail !== undefined && !protectedMode) {
      entry.detail = truncate(redactSecrets(String(detail)), MAX_DETAIL_CHARS);
    }
    buffer.push(entry);
    if (buffer.length > MAX_ENTRIES) buffer.splice(0, buffer.length - MAX_ENTRIES);

    const log =
      level === 'error' ? console.error : level === 'warning' ? console.warn : console.info;
    const head = `[${source}] ${entry.message}`;
    if (raw !== undefined && !protectedMode) log(head, raw);
    else log(head);
  } catch {
    // 诊断本身绝不能成为新的错误源
  }
}

function componentName(instance: ComponentPublicInstance | null): string | undefined {
  if (!instance) return undefined;
  const options = instance.$options as { name?: string; __name?: string } | undefined;
  return options?.name ?? options?.__name;
}

/**
 * 装上全局钩子：挂 `window.__podDiag`，监听 error / unhandledrejection，
 * 并接管 `app.config.errorHandler`（先记一笔再串联原有 handler）。
 * 🔴 设了 errorHandler 后 Vue 不再自己打 console，改由 reportDiag 打。
 */
export function installDiagHooks(app: App): void {
  window.__podDiag = {
    entries: () => buffer.slice(),
    clear: () => {
      buffer.length = 0;
    },
  };

  window.addEventListener('error', (e: ErrorEvent) => {
    const err: unknown = e.error;
    const message = err instanceof Error ? describe(err) : String(e.message ?? '');
    reportDiag('error', 'error', message, stackOf(err), err ?? undefined);
  });

  window.addEventListener('unhandledrejection', (e: PromiseRejectionEvent) => {
    const reason: unknown = e.reason;
    reportDiag('rejection', 'error', describe(reason), stackOf(reason), reason);
  });

  const prev = app.config.errorHandler;
  app.config.errorHandler = (err, instance, info) => {
    const name = componentName(instance);
    const detailParts = [`info: ${info}`];
    if (name) detailParts.push(`component: ${name}`);
    const stack = stackOf(err);
    if (stack) detailParts.push(stack);
    reportDiag('vue', 'error', describe(err), detailParts.join('\n'), err);
    prev?.(err, instance, info);
  };
}
