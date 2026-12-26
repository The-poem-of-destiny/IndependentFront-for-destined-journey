import { isIP } from 'node:net';
import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { cors } from 'hono/cors';
import { chatRoutes } from './routes/chat';
import { statusRoutes } from './routes/status';
import { embeddingsRoutes } from './routes/embeddings';
import { modelsRoutes } from './routes/models';
import { imageRoutes } from './routes/image';
import { createContentWriteRoutes } from './routes/content';
import { createContentPackRoutes } from './routes/content-pack';
import { playtestRoutes } from './routes/playtest';
import { llmRoutes } from './routes/llm';
import { rerankRoutes } from './routes/rerank';
import { bindProxyForwardPolicy } from './routes/proxy';
import { PROXY_AUTH_HEADER, type ProxyAuthVerifier } from './security/proxy-auth';
import type { ProxyRateLimiter } from './security/rate-limiter';
import type { SsrfLookupFn } from './security/ssrf-guard';
import {
  createCanaryRecorder,
  createPluginRoutes,
  isPluginCanaryPath,
  type PluginRoutesOptions,
} from './routes/plugins';
import {
  CANARY_DEFAULT_MAX_NONCES_PER_BUCKET,
  CANARY_PUBLIC_MAX_NONCES,
  createCanaryStore,
} from './plugin-canary';
import type { CanaryStore } from './plugin-canary';
import { resolvePluginsDir } from './plugin-dir';
import type { ResolvePluginsDirResult } from './plugin-dir';

export const OPAQUE_ORIGIN_ERROR = 'opaque sandbox origins cannot access application APIs';
export const PUBLIC_PROXY_DISABLED_ERROR = 'public proxy forwarding is disabled';
const DEFAULT_PUBLIC_PROXY_MAX_BODY_BYTES = 16 * 1024 * 1024; // 16 MiB

export function isOpaqueSandboxOrigin(origin: string | undefined): boolean {
  return origin?.trim().toLowerCase() === 'null';
}

export interface BffAppOptions {
  /**
   * 真实内容 overlay 目录（`POEM_CONTENT_DIR` 解析后的绝对路径）。
   * `null` / 缺省 = 未配置：两条写回路由一律回 501（见 `routes/content.ts`）。
   * 公网模式（`publicDeployMode: true`）强制置为 `null`。
   */
  contentDir?: string | null;
  /** 公网多租户网页部署开关：启用 DNS 级 SSRF 防护、收紧 CORS、锁定写回路由并默认关闭转发。 */
  publicDeployMode?: boolean;
  /**
   * 是否开放 `/api/{llm,chat,embeddings,rerank,models,image}` 兜底转发路由。
   * - 本地开发 / 便携版（`publicDeployMode !== true`）：默认 `true`
   * - 公网网页部署（`publicDeployMode === true`）：**默认 `false`**（转发路由恒回 403 PROXY_DISABLED）
   */
  proxyEnabled?: boolean;
  /**
   * 允许跨域的前端 Origin 白名单；`'*'` 表示全部放行。
   * - 本地默认 `'*'`
   * - 公网默认空数组（仅同源，非白名单跨域不放行）
   */
  corsAllowedOrigins?: readonly string[] | '*';
  /** 公网显式开启兜底转发时的会话鉴权器（读取 `X-Poem-Auth`）。 */
  proxyAuth?: ProxyAuthVerifier;
  /** 公网显式开启兜底转发时的速率与并发限流器。 */
  proxyRateLimiter?: ProxyRateLimiter;
  /** 公网转发单次请求体字节上限（默认 16 MiB）。 */
  proxyMaxBodyBytes?: number;
  /** 公网转发上游建连 / 响应超时（ms）。 */
  proxyUpstreamTimeoutMs?: number;
  /**
   * 是否采信反向代理转发头（`X-Forwarded-For` / `X-Real-IP`）作为限流主体 IP：
   * - 默认 `false`（或由 `TRUST_PROXY` 环境变量显式开启），仅使用真实 socket 对端地址，防伪造头绕过限流；
   * - `true` 或正整数 `n` 表示可信反代跳数（取 `X-Forwarded-For` 右侧第 `n` 个地址而非客户端可控首段）。
   */
  trustProxy?: boolean | number;
  /** 测试注入用自定义 DNS 解析函数（仅公网模式生效）。 */
  ssrfLookup?: SsrfLookupFn;
  /**
   * 插件目录（`resolvePluginsDir(process.env, 仓库根)` 的结果，`POEM_PLUGINS_DIR` 覆盖）。
   * 缺省 = 按当前进程的环境变量与工作目录现解析一次。`ok: false` 时插件路由回
   * `enabled: false`（见 `routes/plugins.ts`）。公网模式强制禁用服务器本地插件目录。
   */
  pluginsDir?: ResolvePluginsDirResult;
  /**
   * 金丝雀存储（设计文档 §4.8）。vite 要把同一份交给 WebSocket `upgrade` 处理器，
   * 所以由调用方传入；缺省新建一份。
   */
  canaryStore?: CanaryStore;
}

interface BffRouteEntry {
  readonly prefix: string;
  readonly isProxy?: boolean;
  readonly create: (
    options: PluginRoutesOptions & {
      contentDir: string | null;
      publicDeployMode: boolean;
    },
  ) => Hono;
}

/**
 * BFF 路由表 —— **前缀清单的唯一真源**。
 *
 * 🔴 加一条 BFF 路由只改这张表：`app.route()` 的挂载与 `BFF_ROUTE_PREFIXES`
 *    都从它派生，`vite.config.ts` 的 dev / preview 两处中间件直接 import
 *    `isBffRoute` 来判前缀。此前这份五前缀白名单在 vite 里被**逐字抄了两遍**，
 *    与本文件合计三处手工同步 —— 漏改的症状是「代码看着完全正确，请求 404」。
 */
const BFF_ROUTE_TABLE: readonly BffRouteEntry[] = [
  { prefix: '/api/chat', isProxy: true, create: () => chatRoutes },
  { prefix: '/api/llm', isProxy: true, create: () => llmRoutes },
  { prefix: '/api/status', create: () => statusRoutes },
  { prefix: '/api/embeddings', isProxy: true, create: () => embeddingsRoutes },
  { prefix: '/api/rerank', isProxy: true, create: () => rerankRoutes },
  { prefix: '/api/models', isProxy: true, create: () => modelsRoutes },
  { prefix: '/api/image', isProxy: true, create: () => imageRoutes },
  {
    prefix: '/api/content-pack',
    create: ({ publicDeployMode }) => createContentPackRoutes({ publicDeployMode }),
  },
  { prefix: '/api/playtest', create: () => playtestRoutes },
  {
    prefix: '/api/worldbooks',
    create: ({ contentDir }) => createContentWriteRoutes({ contentDir, subDir: 'worldbooks' }),
  },
  {
    prefix: '/api/defaults',
    create: ({ contentDir }) =>
      createContentWriteRoutes({ contentDir, subDir: 'defaults', fallbackName: 'agent-config' }),
  },
  {
    prefix: '/api/plugins',
    create: createPluginRoutes,
  },
];

/** BFF 管辖的全部路由前缀（派生自 `BFF_ROUTE_TABLE`，勿另抄一份） */
export const BFF_ROUTE_PREFIXES: readonly string[] = BFF_ROUTE_TABLE.map((entry) => entry.prefix);

/** 受公网兜底转发门控的路由前缀（单一派生自 `BFF_ROUTE_TABLE`） */
const PROXY_ROUTE_PREFIXES: readonly string[] = BFF_ROUTE_TABLE.filter(
  (entry) => entry.isProxy === true,
).map((entry) => entry.prefix);

function isProxyRoute(path: string): boolean {
  return PROXY_ROUTE_PREFIXES.some((prefix) => path === prefix || path.startsWith(`${prefix}/`));
}

/**
 * 这条 URL 归不归 BFF 管 —— vite 的 dev / preview 两处中间件共用同一判据。
 *
 * 判据仍是**前缀匹配**（与被替换掉的那两份白名单逐字等价）：`/api/chatxyz`
 * 照旧算命中，交给 hono 自己回 404。
 */
export function isBffRoute(url: string): boolean {
  return BFF_ROUTE_PREFIXES.some((prefix) => url.startsWith(prefix));
}

function resolveRequestOrigin(reqUrl: string, headers: Headers): string {
  const parsed = new URL(reqUrl);
  const forwardedProto = headers.get('x-forwarded-proto')?.split(',')[0]?.trim().toLowerCase();
  const proto =
    forwardedProto === 'https' || forwardedProto === 'http'
      ? `${forwardedProto}:`
      : parsed.protocol;
  const forwardedHost = headers.get('x-forwarded-host')?.split(',')[0]?.trim();
  const host = forwardedHost && !/[/?#@\\\s]/.test(forwardedHost) ? forwardedHost : parsed.host;
  return `${proto}//${host}`;
}

function isOriginAllowed(
  origin: string,
  allowedOrigins: readonly string[] | '*',
  requestOrigin: string,
  publicDeployMode: boolean,
): boolean {
  if (allowedOrigins === '*') return true;
  if (allowedOrigins.length > 0) {
    return allowedOrigins.includes(origin) || (!publicDeployMode && origin === requestOrigin);
  }
  return origin === requestOrigin;
}

/** BFF 直接装配与独立 Web 服务配置共用，非法或缺省值不信任代理。 */
export function resolveTrustedProxyHops(option: boolean | number | string | undefined): number {
  const raw = typeof option === 'string' ? option.trim().toLowerCase() : option;
  if (raw === true || raw === 'true') return 1;
  const count = typeof raw === 'string' && /^\d+$/.test(raw) ? Number(raw) : raw;
  return typeof count === 'number' && Number.isSafeInteger(count) && count > 0 ? count : 0;
}

function extractPeerAddress(env: unknown): string | null {
  const remote = (env as { incoming?: { socket?: { remoteAddress?: unknown } } } | undefined)
    ?.incoming?.socket?.remoteAddress;
  if (typeof remote === 'string' && remote.trim()) return remote.trim();
  return null;
}

function extractClientIp(headers: Headers, env: unknown, trustedProxyHops: number): string {
  if (trustedProxyHops > 0) {
    const forwarded = headers.get('x-forwarded-for');
    if (forwarded) {
      const parts = forwarded.split(',');
      const address = parts[parts.length - trustedProxyHops]?.trim();
      // 缺失可信跳数时退回对端地址，不向左取客户端自行提供的头。
      if (address && isIP(address)) return address;
    } else if (trustedProxyHops === 1) {
      const realIp = headers.get('x-real-ip')?.trim();
      if (realIp && isIP(realIp)) return realIp;
    }
  }
  return extractPeerAddress(env) ?? 'direct';
}

function wrapBodyWithRelease(res: Response, release: () => void): Response {
  if (!res.body) {
    release();
    return res;
  }
  const stream = new TransformStream<Uint8Array, Uint8Array>({
    flush() {
      release();
    },
  });
  res.body
    .pipeTo(stream.writable)
    .catch(() => {
      release();
    })
    .finally(() => {
      release();
    });
  return new Response(stream.readable, {
    status: res.status,
    statusText: res.statusText,
    headers: res.headers,
  });
}

/**
 * BFF Hono app —— dev / preview（vite middleware）、便携版独立服务器（`server/standalone-app.ts`）
 * 与公网独立 Web 服务（`server/web-app.ts`）共享同一份路由代码。
 *
 * 路由契约见 docs/planning/2026-07-30-bff-api-refactor-plan.md §5。
 * 透传模式：前端持 key，BFF 只做"加 CORS 头的 fetch 转发器"，零状态 ——
 * 唯一的例外是 `contentDir` 那两条写回路由（内容 overlay，见 `routes/content.ts`）。
 */
export function buildHonoApp(options: BffAppOptions = {}): Hono {
  const publicDeployMode = options.publicDeployMode === true;
  // 公网模式强制锁定写回路由与本地插件目录，绝不允许读取或修改服务器磁盘内容
  const contentDir = publicDeployMode ? null : (options.contentDir ?? null);
  const pluginsDir: ResolvePluginsDirResult = publicDeployMode
    ? {
        ok: false,
        dir: '',
        reason: 'public-deploy',
        message: '公网模式已禁用服务器本地插件目录',
      }
    : (options.pluginsDir ?? resolvePluginsDir(process.env, process.cwd()));
  const canaryStore =
    options.canaryStore ??
    (publicDeployMode
      ? createCanaryStore({
          maxNonces: CANARY_PUBLIC_MAX_NONCES,
          maxNoncesPerBucket: CANARY_DEFAULT_MAX_NONCES_PER_BUCKET,
        })
      : createCanaryStore());
  // 公网默认关闭兜底转发，必须显式启用
  const proxyEnabled = options.proxyEnabled ?? !publicDeployMode;
  const corsAllowedOrigins =
    options.corsAllowedOrigins ?? (publicDeployMode ? ([] as readonly string[]) : '*');

  const trustedProxyHops = resolveTrustedProxyHops(options.trustProxy ?? process.env.TRUST_PROXY);
  const clientIp = (c: Context) => extractClientIp(c.req.raw.headers, c.env, trustedProxyHops);
  const app = new Hono();

  // 🔴 金丝雀记录器必须是第一个中间件（插件设计 §4.8）：探针帧发来的请求带
  //    `Origin: null`，要先记下命中，再交给下面的守卫与路由。
  app.use('*', createCanaryRecorder(canaryStore));

  // Sandboxed srcdoc frames intentionally send `Origin: null`. They may use
  // the public network, but must not turn the app's credential-forwarding BFF
  // into a local-network proxy.
  // 两条金丝雀路由例外：它们只回 204 / 302 到 loopback 金丝雀，不碰任何凭据或文件。
  app.use('*', async (c, next) => {
    const origin = c.req.header('Origin');
    const isCanary = isPluginCanaryPath(c.req.path);
    if (isOpaqueSandboxOrigin(origin) && !isCanary) {
      return c.json({ error: OPAQUE_ORIGIN_ERROR }, 403);
    }
    if (publicDeployMode && origin && !isCanary) {
      const reqOrigin = resolveRequestOrigin(c.req.url, c.req.raw.headers);
      if (!isOriginAllowed(origin, corsAllowedOrigins, reqOrigin, publicDeployMode)) {
        return c.json(
          { ok: false, code: 'ORIGIN_NOT_ALLOWED', error: 'origin is not allowed' },
          403,
        );
      }
    }
    await next();
  });

  // CORS 策略：本地默认放行 '*'；公网仅回显白名单内的前端 Origin
  app.use(
    '*',
    cors({
      origin:
        corsAllowedOrigins === '*'
          ? '*'
          : (origin, c) => {
              const reqOrigin = resolveRequestOrigin(c.req.url, c.req.raw.headers);
              return isOriginAllowed(origin, corsAllowedOrigins, reqOrigin, publicDeployMode)
                ? origin
                : '';
            },
      allowMethods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
      allowHeaders: [
        'Content-Type',
        'Authorization',
        PROXY_AUTH_HEADER,
        'X-Target-Base-URL',
        'X-Model-ID',
        'X-LLM-Stream',
        'api-key',
        'x-goog-api-key',
        'x-api-key',
        'anthropic-version',
        'anthropic-beta',
        // 源级自定义请求头载荷（前端 → BFF；BFF 解析后并入上游，保护名单见 proxy.ts）
        'X-Custom-Headers',
      ],
      exposeHeaders: ['Content-Type', 'Retry-After'],
    }),
  );

  // 公网代理路由统一门控：默认关闭；显式开启时强制请求体上限 + 会话鉴权 + 限流 + DNS 级 SSRF 防护
  if (publicDeployMode || !proxyEnabled) {
    const proxyBodyLimit = bodyLimit({
      maxSize: options.proxyMaxBodyBytes ?? DEFAULT_PUBLIC_PROXY_MAX_BODY_BYTES,
      onError: (c) =>
        c.json(
          { ok: false, code: 'REQUEST_TOO_LARGE', error: 'proxy request body too large' },
          413,
        ),
    });

    app.use('/api/*', async (c, next) => {
      if (c.req.method === 'OPTIONS' || !isProxyRoute(c.req.path)) {
        await next();
        return;
      }
      if (!proxyEnabled) {
        return c.json(
          { ok: false, code: 'PROXY_DISABLED', error: PUBLIC_PROXY_DISABLED_ERROR },
          403,
        );
      }

      let subjectKey = `ip:${clientIp(c)}`;
      if (options.proxyAuth) {
        const authResult = await options.proxyAuth(c.req.header(PROXY_AUTH_HEADER));
        if (!authResult.ok) {
          return c.json(
            { ok: false, code: authResult.code, error: authResult.error },
            authResult.status,
          );
        }
        subjectKey = `user:${authResult.userId}`;
      }

      let release: (() => void) | undefined;
      if (options.proxyRateLimiter) {
        const decision = options.proxyRateLimiter.acquire(subjectKey);
        if (!decision.allowed) {
          c.header('Retry-After', String(decision.retryAfterSeconds));
          return c.json(
            {
              ok: false,
              code:
                decision.reason === 'concurrency_limit' ? 'CONCURRENCY_LIMITED' : 'RATE_LIMITED',
              error:
                decision.reason === 'concurrency_limit'
                  ? '并发请求过多，请稍后重试'
                  : '请求过于频繁，请稍后重试',
            },
            429,
          );
        }
        release = decision.release;
      }

      let handedOffToBody = false;
      try {
        // 🔴 策略必须在 proxyBodyLimit 放行后的 next 回调内绑定到最终的 c.req.raw：
        //    hono/body-limit 遇到 Transfer-Encoding: chunked 或无 Content-Length 时会重建
        //    c.req.raw = new Request(...)，在它之前写入 WeakMap 会导致下游 forward() 丢失公网策略。
        await proxyBodyLimit(c, async () => {
          if (publicDeployMode) {
            bindProxyForwardPolicy(c.req.raw, {
              publicDeployMode: true,
              upstreamTimeoutMs: options.proxyUpstreamTimeoutMs,
              lookupFn: options.ssrfLookup,
            });
          }
          await next();
        });
        if (release && c.res) {
          c.res = wrapBodyWithRelease(c.res, release);
          handedOffToBody = true;
        }
      } finally {
        if (release && !handedOffToBody) release();
      }
    });
  }

  for (const entry of BFF_ROUTE_TABLE) {
    app.route(
      entry.prefix,
      entry.create({ contentDir, pluginsDir, canaryStore, publicDeployMode, clientIp }),
    );
  }

  return app;
}
