/**
 * direct-transport.ts — 全 API 双通道传输决策与自动回退核心（纯 TS，零 DOM / 零 Vite）。
 *
 * 决策口径：
 * - 当 `isProxyFallbackEnabled() === false`（公网网页默认态）：
 *   全部 API 强制仅走 `'direct'` 浏览器直连，绝不向已关闭的 `/api/*` 代理路由发请求。
 * - 当 `isProxyFallbackEnabled() === true`（本地 dev / 便携版，或公网显式开启兜底转发）：
 *   支持 `'direct'` / `'proxy'` / `'auto'` 三态；`'auto'` 在公网部署态下：
 *   1. 本机/私网地址强制 `'direct'`（公网代理不可达且 SSRF 拦截）；
 *   2. 已知无 CORS 上游（NovelAI 官方域）直接走 `'proxy'`；
 *   3. 其余公网地址先尝试 `'direct'`，仅在非 abort 的网络/CORS `TypeError` 时自动回退 `'proxy'`
 *      并写入内存 TTL 缓存（业务 HTTP 4xx/5xx 绝不误切代理）。
 */
import type { ApiTransportMode } from '../types/types-api';
import {
  getBffAuthHeader,
  getBffRuntimeConfig,
  isProxyFallbackEnabled,
  POEM_AUTH_HEADER,
} from './bff-base';

/** `auto` 模式记住某 origin 需要回退代理的内存 TTL（30 分钟） */
const FALLBACK_CACHE_TTL_MS = 30 * 60_000;

/** 已知不返回浏览器 CORS 头的固定上游主机名（仅在兜底转发开启的 auto 模式下生效） */
const KNOWN_NO_CORS_HOSTS = new Set(['image.novelai.net', 'api.novelai.net']);

const proxyFallbackCache = new Map<string, number>();

function normalizeHost(rawHost: string): string {
  const lower = rawHost.trim().toLowerCase();
  return lower.startsWith('[') && lower.endsWith(']') ? lower.slice(1, -1) : lower;
}

function parseUrlSafe(baseUrl: string): URL | null {
  try {
    return new URL(baseUrl.trim());
  } catch {
    return null;
  }
}

function isIpv4PrivateOrLoopback(host: string): boolean {
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!match) return false;
  const [a, b, c, d] = match.slice(1).map(Number);
  if ([a, b, c, d].some((part) => part > 255)) return false;
  if (a === 127 || a === 10 || a === 0) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  return false;
}

/** 判定目标地址是否指向玩家本机回环或局域网私网（公网代理不可能触达）。 */
export function isLocalOrPrivateBaseUrl(baseUrl: string): boolean {
  const parsed = parseUrlSafe(baseUrl);
  if (!parsed) return false;
  const host = normalizeHost(parsed.hostname);
  if (
    host === 'localhost' ||
    host === '::1' ||
    host === '::' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local')
  ) {
    return true;
  }
  if (isIpv4PrivateOrLoopback(host)) return true;
  if (host.startsWith('fc') || host.startsWith('fd') || host.startsWith('fe80:')) return true;
  return false;
}

/** 判定目标地址是否属于已知无 CORS 头的固定域名。 */
function isKnownNoCorsBaseUrl(baseUrl: string): boolean {
  const parsed = parseUrlSafe(baseUrl);
  if (!parsed) return false;
  return KNOWN_NO_CORS_HOSTS.has(normalizeHost(parsed.hostname));
}

function fallbackCacheKey(channel: string, baseUrl: string): string {
  const parsed = parseUrlSafe(baseUrl);
  return `${channel}:${parsed ? parsed.origin.toLowerCase() : baseUrl.trim().toLowerCase()}`;
}

function hasCachedProxyFallback(channel: string, baseUrl: string, now = Date.now()): boolean {
  const key = fallbackCacheKey(channel, baseUrl);
  const expiresAt = proxyFallbackCache.get(key);
  if (expiresAt === undefined) return false;
  if (expiresAt <= now) {
    proxyFallbackCache.delete(key);
    return false;
  }
  return true;
}

function rememberProxyFallback(channel: string, baseUrl: string, now = Date.now()): void {
  proxyFallbackCache.set(fallbackCacheKey(channel, baseUrl), now + FALLBACK_CACHE_TTL_MS);
}

/** 清空 `auto` 模式的代理回退缓存（测试隔离用）。 */
export function clearTransportFallbackCache(): void {
  proxyFallbackCache.clear();
}

/**
 * 计算本次请求的实际执行策略。
 * - `direct`：仅走浏览器直连，绝不走代理
 * - `proxy`：直接走受控后端转发
 * - `auto`：先直连，仅遇非 abort 的网络/CORS TypeError 自动回退代理
 */
export function resolveEffectiveTransportMode(
  requestedMode: ApiTransportMode | undefined,
  baseUrl: string,
  channel = 'default',
): ApiTransportMode {
  if (!isProxyFallbackEnabled()) return 'direct';

  const runtime = getBffRuntimeConfig();
  const mode = requestedMode ?? runtime.defaultTransportMode;
  if (mode === 'direct') return 'direct';
  if (mode === 'proxy') return 'proxy';

  // auto 分支：公网部署下本机/私网只能浏览器直连；本地/便携版走同源 BFF 无妨
  if (runtime.isWebDeploy && isLocalOrPrivateBaseUrl(baseUrl)) return 'direct';
  if (isKnownNoCorsBaseUrl(baseUrl)) return 'proxy';
  if (hasCachedProxyFallback(channel, baseUrl)) return 'proxy';
  return 'auto';
}

/** 判定异常是否属于主动取消（取消绝不能触发代理回退）。 */
function isAbortError(error: unknown, signal?: AbortSignal): boolean {
  if (signal?.aborted) return true;
  if (!error || typeof error !== 'object') return false;
  const name = (error as { name?: unknown }).name;
  return name === 'AbortError' || name === 'TimeoutError';
}

/**
 * 判定异常是否属于直连阶段的网络/CORS 失败（浏览器的 CORS 拒绝在 fetch 中恒抛 TypeError）。
 * HTTP 4xx/5xx 响应走的是正常 Response 返回分支，不会进到这里。
 */
function isDirectNetworkOrCorsError(error: unknown, signal?: AbortSignal): boolean {
  if (isAbortError(error, signal)) return false;
  return error instanceof TypeError;
}

/** 为代理请求附着独立会话鉴权头 `X-Poem-Auth`（若有）。 */
export function attachBffAuthHeader(headers: Record<string, string>): Record<string, string> {
  const auth = getBffAuthHeader();
  if (!auth) return headers;
  return { ...headers, [POEM_AUTH_HEADER]: auth };
}

export interface TransportExecutionOptions<T> {
  baseUrl: string;
  channel: string;
  transportMode?: ApiTransportMode;
  signal?: AbortSignal;
  direct: () => Promise<T>;
  proxy: () => Promise<T>;
}

/**
 * 按当前运行态与端点模式执行请求：
 * - 公网默认态（转发关闭）：恒走 `direct()`
 * - 开启态 `'auto'`：先 `direct()`，遇非 abort 的 TypeError 回退 `proxy()` 并记入 TTL 缓存
 */
export async function executeWithTransportFallback<T>(
  options: TransportExecutionOptions<T>,
): Promise<T> {
  const effective = resolveEffectiveTransportMode(
    options.transportMode,
    options.baseUrl,
    options.channel,
  );
  if (effective === 'proxy') return options.proxy();
  if (effective === 'direct') return options.direct();

  try {
    return await options.direct();
  } catch (error) {
    if (!isDirectNetworkOrCorsError(error, options.signal)) throw error;
    rememberProxyFallback(options.channel, options.baseUrl);
    return options.proxy();
  }
}

/**
 * 为公网网页直连失败生成可读的中文排障提示（非直连网络错误返回 null）。
 * 当兜底转发默认关闭时，严禁诱导玩家去开启前端不存在的代理选项。
 */
export function formatDirectTransportHint(baseUrl: string, error: unknown): string | null {
  const runtime = getBffRuntimeConfig();
  if (!runtime.isWebDeploy) return null;
  if (isAbortError(error)) return null;
  const message = error instanceof Error ? error.message : String(error ?? '');
  const looksLikeNetworkFailure =
    error instanceof TypeError || /failed to fetch|load failed|networkerror|cors/i.test(message);
  if (!looksLikeNetworkFailure) return null;

  const parsed = parseUrlSafe(baseUrl);
  if (!parsed) return null;
  const host = normalizeHost(parsed.hostname);

  if (KNOWN_NO_CORS_HOSTS.has(host)) {
    return runtime.proxyFallbackEnabled
      ? '官方 NovelAI 接口不支持浏览器直连，请将传输方式切换为「自动」或「服务端转发」'
      : '网页版默认未开放服务端转发，无法直连官方 NovelAI；请改用本地 ComfyUI 或 Windows 便携版';
  }
  if (host === 'localhost' || host === '127.0.0.1' || host === '::1') {
    return '网页直连本机服务失败：请确认本地服务已启动并开启 CORS（如 Ollama 设置 OLLAMA_ORIGINS，ComfyUI 启动参数加 --enable-cors-header）';
  }
  if (parsed.protocol === 'http:') {
    return 'HTTPS 网页无法直连非加密的 HTTP / 局域网地址，请改用 HTTPS 网关或使用 Windows 便携版';
  }
  return runtime.proxyFallbackEnabled
    ? '浏览器直连被拒绝（可能缺少 CORS 头或网络不可达），请检查地址或切换传输方式'
    : '浏览器直连失败（目标接口可能不支持跨域 CORS 或网络不可达），请确认该服务支持浏览器直连或改用支持 CORS 的网关';
}

/** 静态 SPA fallback（200 text/html）误命中的统一中文错误提示。 */
export const SPA_HTML_RESPONSE_ERROR =
  '接口返回了 HTML 页面而非 JSON，请检查接口地址、反代路由或 VITE_BFF_BASE_URL 配置';

/** 判定响应 Content-Type 是否为 HTML（如静态托管 SPA fallback 误把 `/api/*` 回成 `index.html`）。 */
export function isHtmlResponse(response: { headers?: Pick<Headers, 'get'> }): boolean {
  const ct = response.headers?.get?.('content-type')?.toLowerCase() ?? '';
  return ct.includes('text/html') || ct.includes('application/xhtml+xml');
}

/**
 * 将受控 BFF 代理返回的标准错误码（`server/app.ts` + `server/security/proxy-auth.ts`）
 * 映射为安全的中文用户提示（不回显任何上游原文或凭据）。非白名单错误码返回 `null`。
 */
export function formatControlledProxyError(
  status: number,
  code: string | undefined,
  retryAfterSec?: number | null,
): string | null {
  if (!code || !/^[A-Z0-9_]{1,64}$/.test(code)) return null;
  if (
    status === 401 &&
    (code === 'AUTH_REQUIRED' || code === 'SESSION_EXPIRED' || code === 'INVALID_TOKEN')
  ) {
    return '公网代理鉴权已过期或未登录，请重新登录 Discord 后重试（HTTP 401）';
  }
  if (status === 403) {
    if (code === 'PROXY_DISABLED') {
      return '当前服务端未开放公网转发，请改用支持 CORS 的直连接口（HTTP 403）';
    }
    if (code === 'SSRF_BLOCKED') {
      return '目标接口地址被公网代理安全策略拒绝（HTTP 403）';
    }
    if (code === 'ORIGIN_NOT_ALLOWED') {
      return '当前站点来源未被公网代理允许，请检查部署配置（HTTP 403）';
    }
    if (
      code === 'USER_BLOCKED' ||
      code === 'MISSING_REQUIRED_ROLE' ||
      code === 'NOT_IN_GUILD' ||
      code === 'ACCESS_DENIED'
    ) {
      return '公网代理访问被拒绝，请检查 Discord 社区资格或账号状态（HTTP 403）';
    }
  }
  if (status === 413 && code === 'REQUEST_TOO_LARGE') {
    return '请求体超过公网代理大小限制，请精简上下文后重试（HTTP 413）';
  }
  if (status === 429) {
    const sec =
      typeof retryAfterSec === 'number' && Number.isFinite(retryAfterSec) && retryAfterSec > 0
        ? Math.max(1, Math.ceil(retryAfterSec))
        : null;
    if (code === 'CONCURRENCY_LIMITED') {
      return sec !== null
        ? `公网代理并发已满，请约 ${sec} 秒后重试（HTTP 429）`
        : '公网代理并发已满，请稍后重试（HTTP 429）';
    }
    if (code === 'RATE_LIMITED') {
      return sec !== null
        ? `公网代理请求过于频繁，请约 ${sec} 秒后重试（HTTP 429）`
        : '公网代理请求过于频繁，请稍后重试（HTTP 429）';
    }
  }
  if (
    (status === 502 || status === 503) &&
    (code === 'AUTH_UPSTREAM_UNAVAILABLE' || code === 'AUTH_INVALID_RESPONSE')
  ) {
    return `公网代理鉴权中心服暂时不可用，请稍后重试（HTTP ${status}）`;
  }
  return null;
}

/** 从 JSON 文本中提取合法的受控代理错误码，并格式化为安全中文提示。 */
export function parseControlledProxyErrorText(
  status: number,
  bodyText: string,
  headers?: Pick<Headers, 'get'>,
): string | null {
  const retryRaw = headers?.get?.('retry-after')?.trim();
  const retrySec =
    retryRaw && /^\d+$/.test(retryRaw) ? Math.max(1, Number.parseInt(retryRaw, 10)) : null;
  try {
    const parsed = JSON.parse(bodyText) as { code?: unknown };
    const code = typeof parsed?.code === 'string' ? parsed.code : undefined;
    return formatControlledProxyError(status, code, retrySec);
  } catch {
    return null;
  }
}
