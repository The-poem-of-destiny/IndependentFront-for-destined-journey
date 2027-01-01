import { shallowRef } from 'vue';
import { resolveBffUrl } from '@engine/api/bff-base';
import type {
  DiscordAuthSession,
  PackKeyLease,
  EncryptedPackEnvelope,
} from '@engine/types/types-pack-auth';
import {
  cacheOfflineLease,
  LEASE_POINTER,
  readOfflineLease,
  revokePackKeyLease,
  sealPackKeyLease,
} from './pack-crypto';

const SESSION_KEY = 'poem_discord_auth_v1';
/** 仅用于清理历史遗留的持久化明文租约键，绝不再向 localStorage 写入密钥材料。 */
const LEGACY_LEASE_KEY = 'poem_discord_pack_lease_v1';
const CLOCK_KEY = 'poem_pack_clock_guard_v1';

function scrubLegacyLeaseStorage(): void {
  try {
    localStorage.removeItem(LEGACY_LEASE_KEY);
  } catch {
    /* 清理遗留键失败不影响内存隔离 */
  }
}

function isHtmlContentType(headers?: Pick<Headers, 'get'>): boolean {
  const ct = headers?.get('content-type')?.toLowerCase() ?? '';
  return ct.includes('text/html') || ct.includes('application/xhtml+xml');
}
function stored(key: string): unknown {
  try {
    return JSON.parse(localStorage.getItem(key) || 'null');
  } catch {
    return null;
  }
}
function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('服务端响应格式无效');
  return value as Record<string, unknown>;
}
function serverOrigin(raw: string): string {
  const url = new URL(raw);
  if (
    !['https:', 'http:'].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.pathname !== '/' ||
    url.search ||
    url.hash ||
    (url.protocol === 'http:' && !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))
  )
    throw new Error('内容中心服地址必须为 HTTPS origin（本机回环可用 HTTP）');
  return url.origin;
}
function parseSession(value: unknown): DiscordAuthSession | null {
  try {
    const s = record(value),
      user = record(s.user),
      access = record(s.access);
    if (
      typeof s.token !== 'string' ||
      !/^dps1\.[\w-]+\.[\w-]+$/.test(s.token) ||
      typeof user.id !== 'string' ||
      !/^\d{1,20}$/.test(user.id) ||
      typeof user.username !== 'string' ||
      typeof user.displayName !== 'string' ||
      !(user.avatarUrl === null || typeof user.avatarUrl === 'string') ||
      typeof access.eligible !== 'boolean' ||
      typeof access.code !== 'string' ||
      typeof access.guildId !== 'string' ||
      typeof access.message !== 'string' ||
      !Number.isSafeInteger(s.expiresAt) ||
      !Number.isSafeInteger(s.verifiedAt) ||
      typeof s.serverUrl !== 'string'
    )
      return null;
    serverOrigin(s.serverUrl);
    return s as unknown as DiscordAuthSession;
  } catch {
    return null;
  }
}
export const discordSession = shallowRef<DiscordAuthSession | null>(
  parseSession(stored(SESSION_KEY)),
);
export const discordKeyLease = shallowRef<PackKeyLease | null>(null);
export const discordAuthRevision = shallowRef(0);
// 启动时立即清除任何历史版本遗留在 localStorage 中的裸租约键
scrubLegacyLeaseStorage();

const initialClock = stored(CLOCK_KEY) as { clockOffset?: number; maxObservedTime?: number } | null;
let clockOffset = Number.isFinite(initialClock?.clockOffset) ? initialClock!.clockOffset! : 0;
let maxObservedTime = Number.isFinite(initialClock?.maxObservedTime)
  ? initialClock!.maxObservedTime!
  : 0;
let monotonicTime = performance.now();
let anchorTime = maxObservedTime;
let clockSavedAt = 0;
function persistClock(): void {
  try {
    localStorage.setItem(CLOCK_KEY, JSON.stringify({ clockOffset, maxObservedTime }));
  } catch {
    /* In-memory watermark still protects this session. */
  }
  clockSavedAt = performance.now();
}
export function effectivePackNow(): number {
  maxObservedTime = Math.max(
    Date.now() + clockOffset,
    maxObservedTime,
    anchorTime + performance.now() - monotonicTime,
  );
  if (performance.now() - clockSavedAt > 60000) persistClock();
  return maxObservedTime;
}
function observePackServerTime(serverTime: number): void {
  if (!Number.isSafeInteger(serverTime) || serverTime <= 0) throw new Error('中心服时间戳无效');
  clockOffset = serverTime - Date.now();
  maxObservedTime = Math.max(maxObservedTime, serverTime);
  anchorTime = maxObservedTime;
  monotonicTime = performance.now();
  persistClock();
}

export class PackApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly retryAfterMs = 0,
  ) {
    super(message);
  }
}
export type PackClientFetch = (
  input: string,
  init?: RequestInit,
) => Promise<Pick<Response, 'ok' | 'status' | 'json'> & { headers?: Pick<Headers, 'get'> }>;
let requestTail: Promise<unknown> = Promise.resolve();
let loginTask: Promise<void> | null = null;
let cancelLogin: (() => void) | undefined;
let storageListening = false;

export function saveDiscordSession(
  session: DiscordAuthSession | null,
  forceRevision = false,
): void {
  const previous = discordSession.value;
  if (session) localStorage.setItem(SESSION_KEY, JSON.stringify(session));
  else {
    try {
      localStorage.removeItem(SESSION_KEY);
    } catch {
      /* Logout must still clear memory. */
    }
  }
  if (
    previous &&
    (previous.user.id !== session?.user.id ||
      previous.serverUrl !== session?.serverUrl ||
      !session.access.eligible)
  ) {
    void savePackKeyLease(null);
  }
  discordSession.value = session;
  if (
    forceRevision ||
    previous?.user.id !== session?.user.id ||
    previous?.access.eligible !== session?.access.eligible ||
    previous?.serverUrl !== session?.serverUrl
  )
    discordAuthRevision.value++;
}
export function savePackKeyLease(lease: PackKeyLease | null): Promise<void> {
  const previous = discordKeyLease.value;
  if (previous && previous !== lease) {
    revokePackKeyLease(previous);
  }
  scrubLegacyLeaseStorage();
  discordKeyLease.value = lease ? sealPackKeyLease(lease) : null;
  return cacheOfflineLease(discordKeyLease.value, discordSession.value);
}

/** 仅在同一登录上下文中恢复，异步读库期间切换账号、撤销或续期均使旧结果失效。 */
export async function restorePackKeyLease(envelope: EncryptedPackEnvelope): Promise<void> {
  if (discordKeyLease.value) return;
  const revision = discordAuthRevision.value;
  const lease = await readOfflineLease(envelope, discordSession.value, effectivePackNow());
  if (lease && revision === discordAuthRevision.value && !discordKeyLease.value)
    discordKeyLease.value = lease;
}
export function clearDiscordSession(): void {
  cancelLogin?.();
  if (!discordSession.value) void savePackKeyLease(null);
  saveDiscordSession(null, true);
}
export function initializeDiscordAuthClient(): void {
  if (storageListening || typeof window === 'undefined') return;
  storageListening = true;
  scrubLegacyLeaseStorage();
  window.addEventListener('storage', (event) => {
    if (event.key === SESSION_KEY || event.key === null) {
      const previous = discordSession.value;
      const next = parseSession(stored(SESSION_KEY));
      discordSession.value = next;
      const changed =
        previous?.user.id !== next?.user.id ||
        previous?.access.eligible !== next?.access.eligible ||
        previous?.serverUrl !== next?.serverUrl;
      if (!next || changed) {
        // 来源页已替换或撤销共享缓存，其他标签页只释放自身的旧句柄。
        revokePackKeyLease(discordKeyLease.value);
        discordKeyLease.value = null;
      }
      if (changed) discordAuthRevision.value++;
    } else if (event.key === LEASE_POINTER) {
      if (!event.newValue) {
        revokePackKeyLease(discordKeyLease.value);
        discordKeyLease.value = null;
      } else {
        const revision = discordAuthRevision.value;
        const previous = discordKeyLease.value;
        void readOfflineLease(undefined, discordSession.value, effectivePackNow()).then((lease) => {
          if (
            !lease ||
            revision !== discordAuthRevision.value ||
            previous !== discordKeyLease.value
          )
            return;
          revokePackKeyLease(previous);
          discordKeyLease.value = lease;
        });
      }
    } else if (event.key === LEGACY_LEASE_KEY) {
      scrubLegacyLeaseStorage();
    } else if (event.key === CLOCK_KEY) {
      const clock = stored(CLOCK_KEY) as { maxObservedTime?: number } | null;
      if (Number.isFinite(clock?.maxObservedTime))
        maxObservedTime = Math.max(maxObservedTime, clock!.maxObservedTime!);
    }
  });
  window.addEventListener('pagehide', persistClock);
}

async function resolvePackServerUrl(fetchImpl: PackClientFetch = fetch): Promise<string> {
  const configured = import.meta.env.VITE_PACK_SERVER_URL as string | undefined;
  if (configured?.trim()) return serverOrigin(configured.trim());
  const response = await fetchImpl(resolveBffUrl('/api/content-pack/config'), {
    cache: 'no-store',
    signal: AbortSignal.timeout(10000),
  });
  if (isHtmlContentType(response.headers)) {
    throw new Error(
      '内容中心服配置接口返回了 HTML 页面，请检查反代路由或 VITE_BFF_BASE_URL / VITE_PACK_SERVER_URL 配置',
    );
  }
  let body: Record<string, unknown>;
  try {
    body = record(await response.json());
  } catch {
    throw new Error(
      '内容中心服配置接口返回了无效 JSON，请检查反代路由或 VITE_BFF_BASE_URL / VITE_PACK_SERVER_URL 配置',
    );
  }
  if (!response.ok || typeof body.serverUrl !== 'string' || !body.serverUrl)
    throw new Error(
      typeof body.error === 'string' && body.error
        ? body.error
        : '尚未配置内容中心服，请设置 POEM_PACK_SERVER_URL（静态部署使用 VITE_PACK_SERVER_URL）',
    );
  return serverOrigin(body.serverUrl);
}

/** Serialize token-carrying calls so concurrent endpoints cannot rotate the same OAuth refresh token. */
export function authenticatedPackRequest(
  path:
    | 'latest'
    | 'blob'
    | 'renew'
    | 'verify'
    | 'logout'
    | 'playtest/config'
    | 'playtest/batch'
    | 'playtest/contact',
  body?: unknown,
  fetchImpl: PackClientFetch = fetch,
): Promise<Record<string, unknown>> {
  const requestedRevision = discordAuthRevision.value;
  const run = async () => {
    // Storage events can lag behind a Web Lock grant; adopt the newest rotated token first.
    if (
      typeof navigator !== 'undefined' &&
      navigator.locks &&
      requestedRevision === discordAuthRevision.value
    ) {
      const latest = parseSession(stored(SESSION_KEY));
      if (
        latest?.user.id === discordSession.value?.user.id &&
        latest?.serverUrl === discordSession.value?.serverUrl
      )
        discordSession.value = latest;
    }
    const session = discordSession.value;
    if (requestedRevision !== discordAuthRevision.value)
      throw new PackApiError(401, 'SESSION_CHANGED', '登录账号已变化');
    if (!session || session.expiresAt <= effectivePackNow()) {
      clearDiscordSession();
      throw new PackApiError(401, 'AUTH_REQUIRED', '请先登录 Discord');
    }
    // Static deployments use the configured remote origin; local BFF deployments stay same-origin.
    const direct = !!import.meta.env.VITE_PACK_SERVER_URL;
    if (direct && serverOrigin(String(import.meta.env.VITE_PACK_SERVER_URL)) !== session.serverUrl)
      throw new PackApiError(401, 'SERVER_CHANGED', '中心服地址已变化，请重新登录');
    // 实机测试端点与内容包同用一份会话，但本地 BFF 另开前缀（请求体上限不同，见 server/routes/playtest.ts）
    const playtest = path.startsWith('playtest/');
    const remotePath = ['verify', 'logout'].includes(path)
      ? `auth/discord/${path}`
      : playtest
        ? path
        : `pack/${path}`;
    const url = direct
      ? `${session.serverUrl}/api/v1/${remotePath}`
      : resolveBffUrl(playtest ? `/api/${path}` : `/api/content-pack/${path}`);
    const method =
      body === undefined && ['latest', 'blob', 'playtest/config'].includes(path) ? 'GET' : 'POST';
    const response = await fetchImpl(url, {
      method,
      headers:
        method === 'POST'
          ? { Authorization: `Bearer ${session.token}`, 'Content-Type': 'application/json' }
          : { Authorization: `Bearer ${session.token}` },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      cache: 'no-store',
      // 图片随密文整包下载，低速连接需要更长的传输时间。会话和版本检查仍走短超时。
      signal: AbortSignal.timeout(path === 'blob' ? 180_000 : 30_000),
    });
    if (response.ok && isHtmlContentType(response.headers)) {
      throw new PackApiError(
        502,
        'INVALID_RESPONSE',
        '内容中心服接口返回了 HTML 页面，请检查反代路由或 VITE_PACK_SERVER_URL 配置',
      );
    }
    let result: Record<string, unknown>;
    try {
      result = record(await response.json());
    } catch {
      if (requestedRevision === discordAuthRevision.value && response.status === 401) {
        clearDiscordSession();
        throw new PackApiError(401, 'AUTH_REQUIRED', 'Discord 登录已失效，请重新登录');
      }
      if (response.status === 413) {
        throw new PackApiError(413, 'REQUEST_TOO_LARGE', '请求体超过大小限制');
      }
      if (isHtmlContentType(response.headers)) {
        throw new PackApiError(
          502,
          'INVALID_RESPONSE',
          '内容中心服接口返回了 HTML 页面，请检查反代路由或 VITE_PACK_SERVER_URL 配置',
        );
      }
      throw new PackApiError(502, 'INVALID_RESPONSE', '内容中心服返回无效响应');
    }
    if (requestedRevision !== discordAuthRevision.value)
      throw new PackApiError(401, 'SESSION_CHANGED', '登录账号已变化');
    // Error responses may omit clock metadata; they must still revoke confirmed access.
    if (Number.isSafeInteger(result.serverTime) && Number(result.serverTime) > 0)
      observePackServerTime(Number(result.serverTime));
    if (!response.ok || result.ok !== true) {
      const code = typeof result.code === 'string' ? result.code : 'REQUEST_FAILED';
      let currentSession = session;
      // Preserve rotated session credentials even when a request is rejected after upstream refresh (CP-07).
      if (response.status !== 401 && typeof result.token === 'string') {
        const rotated = parseSession({
          ...session,
          token: result.token,
          expiresAt:
            typeof result.expiresAt === 'number' ? result.expiresAt : sessionExpiry(result.token),
        });
        if (rotated) {
          currentSession = rotated;
          saveDiscordSession(rotated);
        }
      }
      if (response.status === 401) clearDiscordSession();
      else if (
        response.status === 403 &&
        ['NOT_IN_GUILD', 'MISSING_REQUIRED_ROLE', 'USER_BLOCKED'].includes(code)
      ) {
        saveDiscordSession({
          ...currentSession,
          access: {
            ...currentSession.access,
            eligible: false,
            code,
            message: String(result.error || 'Discord 资格已撤销'),
          },
        });
      }
      const retryAfter = response.headers?.get('Retry-After');
      const retryAfterMs = retryAfter
        ? Math.max(
            0,
            /^\d+$/.test(retryAfter)
              ? Number(retryAfter) * 1000
              : Date.parse(retryAfter) - Date.now(),
          )
        : 0;
      throw new PackApiError(
        response.status,
        code,
        typeof result.error === 'string'
          ? result.error
          : `内容中心服请求失败（HTTP ${response.status}）`,
        Number.isFinite(retryAfterMs) ? Math.min(retryAfterMs, 2147483647) : 0,
      );
    }
    if (!Number.isSafeInteger(result.serverTime) || Number(result.serverTime) <= 0)
      throw new PackApiError(502, 'INVALID_RESPONSE', '内容中心服时间戳缺失');
    if (typeof result.token === 'string') {
      const next = parseSession({
        ...session,
        token: result.token,
        ...(result.user ? { user: result.user } : {}),
        ...(result.access ? { access: result.access } : {}),
        expiresAt:
          typeof result.expiresAt === 'number' ? result.expiresAt : sessionExpiry(result.token),
        verifiedAt:
          typeof result.serverTime === 'number' && (path === 'renew' || path === 'verify')
            ? result.serverTime
            : session.verifiedAt,
      });
      if (!next) throw new PackApiError(502, 'INVALID_RESPONSE', '内容中心服会话格式无效');
      saveDiscordSession(next);
    }
    return result;
  };
  const withCrossTabLock = async (): Promise<Record<string, unknown>> =>
    await (typeof navigator !== 'undefined' && navigator.locks
      ? navigator.locks.request('poem-discord-auth-request', run)
      : run());
  const pending = requestTail.then(withCrossTabLock, withCrossTabLock);
  requestTail = pending.catch(() => {});
  return pending;
}
function sessionExpiry(token: string): number {
  try {
    const body = token.split('.')[1]!;
    const padded = body.replace(/-/g, '+').replace(/_/g, '/');
    const value = JSON.parse(
      new TextDecoder().decode(Uint8Array.from(atob(padded), (c) => c.charCodeAt(0))),
    ) as { exp: number };
    return value.exp * 1000;
  } catch {
    return 0;
  }
}

export function loginDiscord(): Promise<void> {
  if (loginTask) return loginTask;
  // Open synchronously in the click handler, before any asynchronous configuration lookup.
  const popup = window.open('about:blank', '_blank', 'popup,width=520,height=760');
  if (!popup) return Promise.reject(new Error('登录弹窗被拦截，请允许此站点打开弹窗'));
  // 在新会话校验通过前保留现有登录。关闭弹窗或配置错误不能触发工坊清理。
  const attemptId = crypto.randomUUID();
  const revision = discordAuthRevision.value;
  loginTask = (async () => {
    const serverUrl = await resolvePackServerUrl();
    if (revision !== discordAuthRevision.value) throw new Error('登录已取消');
    await new Promise<void>((resolve, reject) => {
      let settled = false,
        polling = false;
      const timeout = window.setTimeout(
        () => finish(new Error('Discord 登录超时，请重试')),
        600000,
      );
      const timer = window.setInterval(() => {
        void poll();
      }, 1500);
      function finish(error?: Error) {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        clearInterval(timer);
        window.removeEventListener('message', onMessage);
        cancelLogin = undefined;
        popup?.close();
        if (error) reject(error);
        else resolve();
      }
      function accept(value: unknown) {
        if (settled) return;
        try {
          const result = record(value);
          if (result.status !== 'completed') return;
          if (result.ok !== true) {
            finish(new Error(String(result.error || 'Discord 登录失败')));
            return;
          }
          if (revision !== discordAuthRevision.value) {
            finish(new Error('登录已取消'));
            return;
          }
          const session = parseSession({ ...result, serverUrl, verifiedAt: result.serverTime });
          if (!session) throw new Error('Discord 登录响应格式无效');
          observePackServerTime(Number(result.serverTime));
          saveDiscordSession(session, true);
          finish();
        } catch (error) {
          finish(error instanceof Error ? error : new Error('Discord 登录失败'));
        }
      }
      function onMessage(event: MessageEvent) {
        if (
          event.origin !== serverUrl ||
          event.source !== popup ||
          event.data?.type !== 'poem-discord-auth' ||
          event.data?.attemptId !== attemptId
        )
          return;
        accept(event.data);
      }
      async function poll() {
        if (popup?.closed) {
          finish(new Error('登录窗口已关闭，请重试'));
          return;
        }
        if (polling || settled) return;
        polling = true;
        try {
          const response = await fetch(
            `${serverUrl}/api/v1/auth/discord/result?attemptId=${attemptId}`,
            { cache: 'no-store', signal: AbortSignal.timeout(10000) },
          );
          if (response.ok) accept(await response.json());
        } catch {
          /* Polling tolerates temporary disconnects; the 10-minute deadline remains active. */
        } finally {
          polling = false;
        }
      }
      cancelLogin = () => finish(new Error('登录已取消'));
      window.addEventListener('message', onMessage);
      popup.location.href = `${serverUrl}/api/v1/auth/discord/login?origin=${encodeURIComponent(window.location.origin)}&attemptId=${attemptId}`;
    });
  })().finally(() => {
    popup.close();
    loginTask = null;
  });
  return loginTask;
}

export async function verifyDiscordAccess(): Promise<void> {
  await authenticatedPackRequest('verify', { forceRefresh: true });
}

export async function logoutDiscord(): Promise<void> {
  // Snapshot only for the best-effort request; clear keys/content immediately, not after network I/O.
  const session = discordSession.value;
  clearDiscordSession();
  if (!session) return;
  const direct = !!import.meta.env.VITE_PACK_SERVER_URL;
  try {
    await fetch(
      direct
        ? `${session.serverUrl}/api/v1/auth/discord/logout`
        : resolveBffUrl('/api/content-pack/logout'),
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${session.token}` },
        cache: 'no-store',
        signal: AbortSignal.timeout(10000),
      },
    );
  } catch {
    /* Local logout is authoritative for this client. */
  }
}
