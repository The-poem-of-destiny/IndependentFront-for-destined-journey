/**
 * web-app.ts — 公网网页服务独立后端的纯函数 Hono 装配（不监听端口、不碰 process.exit）。
 *
 * 复用 `server/app.ts` 的 `buildHonoApp`，在此之上施加：
 * 1. 全局浏览器安全头（含 `Cross-Origin-Opener-Policy: same-origin-allow-popups` 保 Discord 弹窗）；
 * 2. 健康检查 `GET /healthz`；
 * 3. 公网默认关闭兜底转发（`proxyEnabled = false`），显式开启时强制 `X-Poem-Auth` + 限流 + DNS 级 SSRF 防护；
 * 4. 未知 `/api/*` 恒回 JSON 404，绝不落到 SPA fallback；
 * 5. 可选静态前端托管（`webRoot` 非空时提供 `/assets/*` 永久缓存与 SPA fallback；前后端完全分离由 CDN/Nginx 托管时可省略）。
 */
import { Hono } from 'hono';
import type { MiddlewareHandler } from 'hono';
import { serveStatic } from '@hono/node-server/serve-static';
import { buildHonoApp, isBffRoute, resolveTrustedProxyHops } from './app';
import type { CanaryStore } from './plugin-canary';
import {
  createRemoteProxyAuth,
  createSessionSecretProxyAuth,
  type ProxyAuthVerifier,
} from './security/proxy-auth';
import { ProxyRateLimiter } from './security/rate-limiter';
import type { SsrfLookupFn } from './security/ssrf-guard';

const IMMUTABLE_CACHE = 'public, max-age=31536000, immutable';
const NO_CACHE = 'no-cache';
const DEFAULT_PORT = 8788;
const DEFAULT_HOST = '0.0.0.0';
const DEFAULT_RATE_LIMIT_RPM = 60;
const DEFAULT_MAX_CONCURRENT = 6;
const DEFAULT_MAX_BODY_BYTES = 16 * 1024 * 1024;
const DEFAULT_UPSTREAM_TIMEOUT_MS = 120_000;

type ProxyAuthMode = 'session-secret' | 'verify-remote' | 'none';

export interface WebServerConfig {
  port: number;
  host: string;
  publicDeployMode: boolean;
  /** 公网兜底转发总开关：**默认 false**（关闭且不对外提供代理服务）。 */
  proxyEnabled: boolean;
  trustProxy: number;
  corsAllowedOrigins: readonly string[] | '*';
  proxyAuthMode: ProxyAuthMode;
  sessionSecret?: string;
  discordGuildId?: string;
  packServerUrl?: string;
  webRoot?: string;
  hstsEnabled: boolean;
  proxyRateLimitRpm: number;
  proxyMaxConcurrent: number;
  proxyMaxBodyBytes: number;
  proxyUpstreamTimeoutMs: number;
}

export interface WebAppOptions {
  engineVersion: string;
  publicDeployMode?: boolean;
  /** 默认 false（当 `publicDeployMode !== false` 时）。 */
  proxyEnabled?: boolean;
  trustProxy?: boolean | number;
  corsAllowedOrigins?: readonly string[] | '*';
  proxyAuth?: ProxyAuthVerifier;
  proxyRateLimiter?: ProxyRateLimiter;
  proxyMaxBodyBytes?: number;
  proxyUpstreamTimeoutMs?: number;
  /** 可选前端构建目录（`dist-ui`）；不传时作为纯后端 API 服务运行。 */
  webRoot?: string | null;
  hstsEnabled?: boolean;
  ssrfLookup?: SsrfLookupFn;
  /** 共享金丝雀存储：供 web-server.ts 挂载 WebSocket upgrade 处理器与 BFF 共用同一状态。 */
  canaryStore?: CanaryStore;
}

function parseBoolean(raw: string | undefined, fallback: boolean, name: string): boolean {
  if (raw === undefined || raw.trim() === '') return fallback;
  const lowered = raw.trim().toLowerCase();
  if (lowered === 'true' || lowered === '1') return true;
  if (lowered === 'false' || lowered === '0') return false;
  throw new Error(`${name} 必须为 true 或 false`);
}

function parsePositiveInt(
  raw: string | undefined,
  fallback: number,
  name: string,
  max = Number.MAX_SAFE_INTEGER,
): number {
  if (raw === undefined || raw.trim() === '') return fallback;
  if (!/^\d+$/.test(raw.trim())) throw new Error(`${name} 必须为正整数`);
  const parsed = Number(raw.trim());
  if (!Number.isSafeInteger(parsed) || parsed <= 0 || parsed > max) {
    throw new Error(`${name} 必须在 1..${max} 之间`);
  }
  return parsed;
}

function validateOrigin(raw: string, label: string, allowLoopbackHttp: boolean): string {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(`${label} 包含非法 origin：${raw}`);
  }
  const isLoopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname.toLowerCase());
  const protocolAllowed =
    url.protocol === 'https:' || (allowLoopbackHttp && url.protocol === 'http:' && isLoopback);
  if (
    !protocolAllowed ||
    url.username ||
    url.password ||
    url.pathname !== '/' ||
    url.search ||
    url.hash
  ) {
    throw new Error(`${label} 必须为精确 HTTPS origin（仅本机回环允许 HTTP）：${raw}`);
  }
  return url.origin;
}

function parseCorsAllowedOrigins(
  raw: string | undefined,
  publicDeployMode: boolean,
): readonly string[] | '*' {
  const trimmed = raw?.trim() ?? '';
  if (!trimmed) return publicDeployMode ? [] : '*';
  if (trimmed === '*') {
    if (publicDeployMode) {
      throw new Error('公网模式（PUBLIC_DEPLOY_MODE=true）禁止将 CORS_ALLOWED_ORIGINS 设为 *');
    }
    return '*';
  }
  const origins = trimmed
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean)
    .map((item) => validateOrigin(item, 'CORS_ALLOWED_ORIGINS', true));
  return [...new Set(origins)];
}

/**
 * 解析并强校验公网 Web 服务环境变量（启动期 fail-fast）。
 *
 * 关键安全默认：
 * - `PUBLIC_DEPLOY_MODE` 默认 `true`
 * - `ENABLE_PUBLIC_PROXY` 默认 `false`（公网不开放兜底转发）
 * - 开启 `ENABLE_PUBLIC_PROXY=true` 且处于公网模式时，强制校验鉴权配置（默认要求 `session-secret` 或 `verify-remote`）
 */
export function parseWebServerConfig(env: NodeJS.ProcessEnv): WebServerConfig {
  const port = parsePositiveInt(env.PORT, DEFAULT_PORT, 'PORT', 65535);
  const host = env.HOST?.trim() || DEFAULT_HOST;
  const publicDeployMode = parseBoolean(env.PUBLIC_DEPLOY_MODE, true, 'PUBLIC_DEPLOY_MODE');
  const proxyEnabled = parseBoolean(
    env.ENABLE_PUBLIC_PROXY,
    !publicDeployMode,
    'ENABLE_PUBLIC_PROXY',
  );
  const corsAllowedOrigins = parseCorsAllowedOrigins(env.CORS_ALLOWED_ORIGINS, publicDeployMode);

  const packServerRaw = env.POEM_PACK_SERVER_URL?.trim();
  const packServerUrl = packServerRaw
    ? validateOrigin(packServerRaw, 'POEM_PACK_SERVER_URL', true)
    : undefined;

  const sessionSecret = env.SESSION_SECRET?.trim() || undefined;
  const discordGuildId = env.DISCORD_GUILD_ID?.trim() || undefined;

  const rawAuthMode = env.PROXY_AUTH_MODE?.trim().toLowerCase();
  let proxyAuthMode: ProxyAuthMode;
  if (!rawAuthMode) {
    if (!publicDeployMode || !proxyEnabled) {
      proxyAuthMode = 'none';
    } else if (sessionSecret) {
      proxyAuthMode = 'session-secret';
    } else if (packServerUrl) {
      proxyAuthMode = 'verify-remote';
    } else {
      throw new Error(
        '公网开启兜底转发（ENABLE_PUBLIC_PROXY=true）时必须配置鉴权：请提供 SESSION_SECRET（本地验签 dps1）或 POEM_PACK_SERVER_URL（远端复验），或在内网受控环境显式设置 PROXY_AUTH_MODE=none',
      );
    }
  } else if (
    rawAuthMode === 'session-secret' ||
    rawAuthMode === 'verify-remote' ||
    rawAuthMode === 'none'
  ) {
    proxyAuthMode = rawAuthMode;
  } else {
    throw new Error('PROXY_AUTH_MODE 仅支持 session-secret / verify-remote / none');
  }

  if (proxyEnabled && proxyAuthMode === 'session-secret') {
    if (!sessionSecret || sessionSecret.length < 32) {
      throw new Error('PROXY_AUTH_MODE=session-secret 要求 SESSION_SECRET 至少 32 字符');
    }
  }
  if (proxyEnabled && proxyAuthMode === 'verify-remote' && !packServerUrl) {
    throw new Error('PROXY_AUTH_MODE=verify-remote 要求配置 POEM_PACK_SERVER_URL');
  }

  const webRoot = env.WEB_ROOT?.trim() || undefined;
  const hstsEnabled = parseBoolean(env.HSTS_ENABLED, publicDeployMode, 'HSTS_ENABLED');
  const proxyRateLimitRpm = parsePositiveInt(
    env.PROXY_RATE_LIMIT_RPM,
    DEFAULT_RATE_LIMIT_RPM,
    'PROXY_RATE_LIMIT_RPM',
  );
  const proxyMaxConcurrent = parsePositiveInt(
    env.PROXY_MAX_CONCURRENT,
    DEFAULT_MAX_CONCURRENT,
    'PROXY_MAX_CONCURRENT',
  );
  const proxyMaxBodyBytes = parsePositiveInt(
    env.PROXY_MAX_BODY_BYTES,
    DEFAULT_MAX_BODY_BYTES,
    'PROXY_MAX_BODY_BYTES',
  );
  const proxyUpstreamTimeoutMs = parsePositiveInt(
    env.PROXY_UPSTREAM_TIMEOUT_MS,
    DEFAULT_UPSTREAM_TIMEOUT_MS,
    'PROXY_UPSTREAM_TIMEOUT_MS',
  );

  return {
    port,
    host,
    publicDeployMode,
    proxyEnabled,
    trustProxy: resolveTrustedProxyHops(env.TRUST_PROXY),
    corsAllowedOrigins,
    proxyAuthMode,
    sessionSecret,
    discordGuildId,
    packServerUrl,
    webRoot,
    hstsEnabled,
    proxyRateLimitRpm,
    proxyMaxConcurrent,
    proxyMaxBodyBytes,
    proxyUpstreamTimeoutMs,
  };
}

/** 按配置构造公网代理鉴权器（关闭代理或 `none` 模式返回 undefined）。 */
function buildProxyAuthFromConfig(config: WebServerConfig): ProxyAuthVerifier | undefined {
  if (!config.proxyEnabled || config.proxyAuthMode === 'none') return undefined;
  if (config.proxyAuthMode === 'session-secret' && config.sessionSecret) {
    return createSessionSecretProxyAuth({
      sessionSecret: config.sessionSecret,
      guildId: config.discordGuildId,
    });
  }
  if (config.proxyAuthMode === 'verify-remote' && config.packServerUrl) {
    return createRemoteProxyAuth({ packServerUrl: config.packServerUrl });
  }
  return undefined;
}

function isReadMethod(method: string): boolean {
  return method === 'GET' || method === 'HEAD';
}

function isExtensionlessPath(path: string): boolean {
  const lastSegment = path.slice(path.lastIndexOf('/') + 1);
  return !lastSegment.includes('.');
}

async function tryServe(
  handler: MiddlewareHandler,
  c: Parameters<MiddlewareHandler>[0],
  cacheControl: string,
): Promise<Response | undefined> {
  const res = await handler(c, async () => {});
  if (!res) return undefined;
  res.headers.set('Cache-Control', cacheControl);
  return res;
}

export function buildWebApp(options: WebAppOptions): Hono {
  const publicDeployMode = options.publicDeployMode ?? true;
  const proxyEnabled = options.proxyEnabled ?? !publicDeployMode;
  const hstsEnabled = options.hstsEnabled ?? publicDeployMode;
  const webRoot = options.webRoot?.trim() || null;

  const app = new Hono();
  const bff = buildHonoApp({
    contentDir: null,
    publicDeployMode,
    proxyEnabled,
    trustProxy: options.trustProxy,
    corsAllowedOrigins: options.corsAllowedOrigins,
    proxyAuth: options.proxyAuth,
    proxyRateLimiter: options.proxyRateLimiter,
    proxyMaxBodyBytes: options.proxyMaxBodyBytes,
    proxyUpstreamTimeoutMs: options.proxyUpstreamTimeoutMs,
    ssrfLookup: options.ssrfLookup,
    canaryStore: options.canaryStore,
  });

  // 1) 全局浏览器安全头（COOP 必须为 same-origin-allow-popups，确保 Discord OAuth 弹窗 postMessage 通畅）
  app.use('*', async (c, next) => {
    await next();
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('Referrer-Policy', 'no-referrer');
    c.header('X-Frame-Options', 'DENY');
    c.header('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
    if (hstsEnabled) {
      c.header('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
  });

  // 2) 健康检查端点（容器/反代探活专用）
  app.get('/healthz', (c) => {
    c.header('Cache-Control', 'no-store');
    return c.json({
      ok: true,
      service: 'fated-poem-web',
      version: options.engineVersion,
      publicDeployMode,
      proxyEnabled,
      ts: Date.now(),
    });
  });

  // 3) /api/* 全量收口给共享 BFF；未知 /api/* 恒回 JSON 404，绝不落到 SPA fallback
  app.all('/api/*', async (c) => {
    if (!isBffRoute(c.req.path)) return c.json({ ok: false, error: 'not found' }, 404);
    return bff.fetch(c.req.raw, c.env);
  });

  // 4) 可选静态前端托管（单容器部署时启用；纯前后端分离时可留空，由 CDN / Nginx 直接提供 dist-ui）
  if (webRoot) {
    const staticFiles = serveStatic({ root: webRoot });
    const indexHtml = serveStatic({ root: webRoot, path: 'index.html' });

    app.use('*', async (c, next) => {
      if (!isReadMethod(c.req.method)) return next();
      const cacheControl = c.req.path.startsWith('/assets/') ? IMMUTABLE_CACHE : NO_CACHE;
      const res = await tryServe(staticFiles, c, cacheControl);
      if (res) return res;
      await next();
    });

    app.all('*', async (c) => {
      if (isReadMethod(c.req.method) && isExtensionlessPath(c.req.path)) {
        const res = await tryServe(indexHtml, c, NO_CACHE);
        if (res) return res;
      }
      return c.text('Not Found', 404);
    });
  } else {
    app.all('*', (c) => c.json({ ok: false, error: 'not found' }, 404));
  }

  return app;
}

/** 按解析后的 `WebServerConfig` 一步装配生产 Hono app。 */
export function buildWebAppFromConfig(
  config: WebServerConfig,
  engineVersion: string,
  extra: { ssrfLookup?: SsrfLookupFn; canaryStore?: CanaryStore } = {},
): Hono {
  const proxyAuth = buildProxyAuthFromConfig(config);
  const proxyRateLimiter = config.proxyEnabled
    ? new ProxyRateLimiter({
        maxRequestsPerMinute: config.proxyRateLimitRpm,
        maxConcurrent: config.proxyMaxConcurrent,
      })
    : undefined;

  return buildWebApp({
    engineVersion,
    publicDeployMode: config.publicDeployMode,
    proxyEnabled: config.proxyEnabled,
    trustProxy: config.trustProxy,
    corsAllowedOrigins: config.corsAllowedOrigins,
    proxyAuth,
    proxyRateLimiter,
    proxyMaxBodyBytes: config.proxyMaxBodyBytes,
    proxyUpstreamTimeoutMs: config.proxyUpstreamTimeoutMs,
    webRoot: config.webRoot,
    hstsEnabled: config.hstsEnabled,
    ssrfLookup: extra.ssrfLookup,
    canaryStore: extra.canaryStore,
  });
}
