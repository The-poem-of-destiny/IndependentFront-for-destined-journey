/**
 * proxy-auth.ts — 公网兜底转发的独立会话鉴权器（纯 `node:crypto`，零第三方依赖）。
 *
 * 🔴 仅在公网显式开启兜底转发（`ENABLE_PUBLIC_PROXY=true`）时介入转发路由；
 *    使用独立头 `X-Poem-Auth: Bearer <dps1>`，避免与上游 OpenAI 兼容接口的 `Authorization` 撞头。
 *
 * 支持两种模式：
 * 1. `session-secret`：与 `fate-content-pack-server` 共享 `SESSION_SECRET`，使用完全一致的
 *    HKDF-SHA256 + HMAC-SHA256 规则本地离线验签 `dps1` token，零额外网络往返。
 * 2. `verify-remote`：把 `dps1` 发往 `POEM_PACK_SERVER_URL/api/v1/auth/discord/verify` 复验，
 *    并对通过的 token 做短 TTL 哈希缓存（不保存明文 token）。
 */
import { createHash, createHmac, hkdfSync, timingSafeEqual } from 'node:crypto';

export const PROXY_AUTH_HEADER = 'X-Poem-Auth';
const MAX_TOKEN_LENGTH = 16384;
const REMOTE_CACHE_TTL_MS = 60_000;
const REMOTE_CACHE_MAX_ENTRIES = 2048;

interface ProxyAuthSuccess {
  ok: true;
  userId: string;
  exp?: number;
}

interface ProxyAuthFailure {
  ok: false;
  status: 401 | 403 | 502 | 503;
  code: string;
  error: string;
}

export type ProxyAuthResult = ProxyAuthSuccess | ProxyAuthFailure;

export type ProxyAuthVerifier = (authHeader: string | undefined) => Promise<ProxyAuthResult>;

export interface SessionSecretVerifyOptions {
  sessionSecret: string;
  /** 可选：指定时校验 token.guildId 精确匹配 */
  guildId?: string;
  /** 默认 true：要求 `accessStatus === 'eligible'` */
  requireEligible?: boolean;
  now?: () => number;
}

function extractBearerToken(header: string | undefined): string | null {
  if (!header) return null;
  const trimmed = header.trim();
  const match = /^Bearer\s+([\w.-]+)$/i.exec(trimmed);
  if (!match) return null;
  const token = match[1];
  if (!token || token.length > MAX_TOKEN_LENGTH) return null;
  return token;
}

function deriveDps1SigningKey(secret: string): Buffer {
  return Buffer.from(
    hkdfSync('sha256', Buffer.from(secret, 'utf8'), 'dps-session-v1', 'hmac-sha256', 32),
  );
}

/**
 * 本地离线校验 `fate-content-pack-server` 签发的 `dps1` 无状态会话 token。
 * 算法与 `fate-content-pack-server/crypto-session.ts` 逐字节对齐。
 */
export function verifyDps1SessionToken(
  token: string,
  options: SessionSecretVerifyOptions,
): ProxyAuthResult {
  const nowMs = (options.now ?? Date.now)();
  const nowSec = Math.floor(nowMs / 1000);
  const requireEligible = options.requireEligible ?? true;

  if (!token || token.length > MAX_TOKEN_LENGTH) {
    return { ok: false, status: 401, code: 'INVALID_TOKEN', error: '会话凭证无效' };
  }
  const parts = token.split('.');
  if (parts.length !== 3) {
    return { ok: false, status: 401, code: 'INVALID_TOKEN', error: '会话凭证格式无效' };
  }
  const [version, body, signature] = parts;
  if (version !== 'dps1' || !body || !signature || !/^[\w-]+$/.test(body)) {
    return { ok: false, status: 401, code: 'INVALID_TOKEN', error: '会话凭证格式无效' };
  }

  let supplied: Buffer;
  try {
    supplied = Buffer.from(signature, 'base64url');
  } catch {
    return { ok: false, status: 401, code: 'INVALID_TOKEN', error: '会话签名无效' };
  }
  const signingKey = deriveDps1SigningKey(options.sessionSecret);
  const expected = createHmac('sha256', signingKey).update(`${version}.${body}`).digest();
  if (
    supplied.toString('base64url') !== signature ||
    supplied.length !== expected.length ||
    !timingSafeEqual(expected, supplied)
  ) {
    return { ok: false, status: 401, code: 'INVALID_TOKEN', error: '会话签名校验失败' };
  }

  let payload: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { ok: false, status: 401, code: 'INVALID_TOKEN', error: '会话载荷无效' };
    }
    payload = parsed as Record<string, unknown>;
  } catch {
    return { ok: false, status: 401, code: 'INVALID_TOKEN', error: '会话载荷解析失败' };
  }

  if (
    payload.v !== 1 ||
    typeof payload.sub !== 'string' ||
    !/^\d{1,20}$/.test(payload.sub) ||
    typeof payload.guildId !== 'string' ||
    !['eligible', 'not_in_guild', 'missing_role', 'blocked'].includes(
      String(payload.accessStatus),
    ) ||
    !Number.isSafeInteger(payload.iat) ||
    !Number.isSafeInteger(payload.exp) ||
    !Number.isSafeInteger(payload.verifiedAt) ||
    Number(payload.iat) > nowSec + 30 ||
    Number(payload.verifiedAt) > nowSec + 30 ||
    Number(payload.exp) <= Number(payload.iat)
  ) {
    return { ok: false, status: 401, code: 'INVALID_TOKEN', error: '会话载荷不完整' };
  }
  if (options.guildId && payload.guildId !== options.guildId) {
    return { ok: false, status: 401, code: 'INVALID_TOKEN', error: '会话所属服务器不匹配' };
  }
  if (Number(payload.exp) <= nowSec) {
    return {
      ok: false,
      status: 401,
      code: 'SESSION_EXPIRED',
      error: 'Discord 登录已过期，请重新登录',
    };
  }
  if (requireEligible && payload.accessStatus !== 'eligible') {
    const code =
      payload.accessStatus === 'blocked'
        ? 'USER_BLOCKED'
        : payload.accessStatus === 'missing_role'
          ? 'MISSING_REQUIRED_ROLE'
          : 'NOT_IN_GUILD';
    return { ok: false, status: 403, code, error: '当前账号无社区资格，无法使用服务端转发' };
  }

  return { ok: true, userId: payload.sub, exp: Number(payload.exp) };
}

/** 构造基于共享 `SESSION_SECRET` 的离线 `dps1` 鉴权器。 */
export function createSessionSecretProxyAuth(
  options: SessionSecretVerifyOptions,
): ProxyAuthVerifier {
  return async (header) => {
    const token = extractBearerToken(header);
    if (!token) {
      return {
        ok: false,
        status: 401,
        code: 'AUTH_REQUIRED',
        error: '请先登录 Discord 后再使用转发',
      };
    }
    return verifyDps1SessionToken(token, options);
  };
}

export interface RemoteProxyAuthOptions {
  packServerUrl: string;
  cacheTtlMs?: number;
  fetchImpl?: typeof fetch;
  now?: () => number;
}

/** 构造通过内容中心服 `/api/v1/auth/discord/verify` 复验的鉴权器（带短 TTL 哈希缓存）。 */
export function createRemoteProxyAuth(options: RemoteProxyAuthOptions): ProxyAuthVerifier {
  const base = options.packServerUrl.trim().replace(/\/+$/u, '');
  const ttlMs = options.cacheTtlMs ?? REMOTE_CACHE_TTL_MS;
  const fetchImpl = options.fetchImpl ?? fetch;
  const now = options.now ?? Date.now;
  const cache = new Map<string, { userId: string; expiresAt: number }>();

  return async (header) => {
    const token = extractBearerToken(header);
    if (!token) {
      return {
        ok: false,
        status: 401,
        code: 'AUTH_REQUIRED',
        error: '请先登录 Discord 后再使用转发',
      };
    }
    const tokenHash = createHash('sha256').update(token).digest('hex');
    const cached = cache.get(tokenHash);
    const currentNow = now();
    if (cached && cached.expiresAt > currentNow) {
      return { ok: true, userId: cached.userId };
    }
    if (cached) cache.delete(tokenHash);

    let res: Response;
    try {
      res = await fetchImpl(`${base}/api/v1/auth/discord/verify`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: '{}',
        signal: AbortSignal.timeout(10_000),
        redirect: 'error',
      });
    } catch {
      return {
        ok: false,
        status: 502,
        code: 'AUTH_UPSTREAM_UNAVAILABLE',
        error: '鉴权中心服暂时无法连接',
      };
    }

    let body: Record<string, unknown>;
    try {
      const parsed: unknown = await res.json();
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error('bad json');
      }
      body = parsed as Record<string, unknown>;
    } catch {
      return {
        ok: false,
        status: 502,
        code: 'AUTH_INVALID_RESPONSE',
        error: '鉴权中心服返回无效响应',
      };
    }

    if (!res.ok || body.ok !== true) {
      const status = res.status === 403 ? 403 : 401;
      return {
        ok: false,
        status,
        code: typeof body.code === 'string' ? body.code : 'AUTH_REJECTED',
        error: typeof body.error === 'string' ? body.error : 'Discord 会话校验未通过',
      };
    }

    const access = body.access as
      { eligible?: unknown; code?: unknown; message?: unknown } | undefined;
    const user = body.user as { id?: unknown } | undefined;
    if (access?.eligible !== true) {
      return {
        ok: false,
        status: 403,
        code: typeof access?.code === 'string' ? access.code : 'ACCESS_DENIED',
        error: typeof access?.message === 'string' ? access.message : '当前账号无社区资格',
      };
    }
    const userId = typeof user?.id === 'string' && user.id ? user.id : 'verified';
    if (cache.size >= REMOTE_CACHE_MAX_ENTRIES) {
      const firstKey = cache.keys().next().value;
      if (firstKey !== undefined) cache.delete(firstKey);
    }
    const sessionExpMs =
      typeof body.expiresAt === 'number' && Number.isFinite(body.expiresAt)
        ? body.expiresAt
        : currentNow + ttlMs;
    cache.set(tokenHash, { userId, expiresAt: Math.min(currentNow + ttlMs, sessionExpMs) });
    return { ok: true, userId };
  };
}
