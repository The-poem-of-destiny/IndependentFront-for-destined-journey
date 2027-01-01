import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { resolvePackServerUrl } from '../content-pack-release';

type PackServerRoute = readonly ['GET' | 'POST', string, string];

/**
 * Local BFF only forwards opaque sessions/ciphertext; no Discord secret or pack key is held here.
 * Shared by the content-pack and playtest prefixes, which differ only in their body limit.
 */
export function createPackServerForwarder(
  maxBody: number,
  routes: readonly PackServerRoute[],
): Hono {
  const app = new Hono();
  app.use('*', async (c, next) => {
    c.header('Cache-Control', 'no-store');
    await next();
  });
  app.use('*', bodyLimit({ maxSize: maxBody }));
  for (const [method, path, upstream] of routes) {
    app.on(method, path, async (c) => {
      const authorization = c.req.header('Authorization');
      if (
        !authorization ||
        !/^Bearer [\w.-]+$/i.test(authorization) ||
        authorization.length > 16400
      )
        return c.json({ ok: false, code: 'AUTH_REQUIRED', error: '请先登录 Discord' }, 401);
      try {
        const base = resolvePackServerUrl();
        if (!base)
          return c.json(
            {
              ok: false,
              code: 'PACK_SERVER_NOT_CONFIGURED',
              error: '尚未配置 POEM_PACK_SERVER_URL',
            },
            503,
          );
        // 与客户端一致，只延长包含图片的整包密文传输。
        const timeoutSignal = AbortSignal.timeout(path === '/blob' ? 180_000 : 30_000);
        const signal =
          typeof AbortSignal.any === 'function'
            ? AbortSignal.any([c.req.raw.signal, timeoutSignal])
            : timeoutSignal;
        const response = await fetch(`${base}${upstream}`, {
          method,
          headers:
            method === 'POST'
              ? { Authorization: authorization, 'Content-Type': 'application/json' }
              : { Authorization: authorization },
          ...(method === 'POST' ? { body: await c.req.text() } : {}),
          signal,
          redirect: 'error',
        });
        const headers = new Headers({
          'Content-Type': response.headers.get('Content-Type') || 'application/json',
          'Cache-Control': 'no-store',
        });
        const retryAfter = response.headers.get('Retry-After');
        if (retryAfter) headers.set('Retry-After', retryAfter);
        return new Response(response.body, { status: response.status, headers });
      } catch {
        return c.json(
          {
            ok: false,
            code: 'PACK_SERVER_UNAVAILABLE',
            error: '内容中心服暂时无法连接，请稍后重试',
          },
          502,
        );
      }
    });
  }
  return app;
}

function isLoopbackHttpUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    return (
      parsed.protocol === 'http:' &&
      ['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname.toLowerCase())
    );
  } catch {
    return false;
  }
}

export function createContentPackRoutes(options: { publicDeployMode?: boolean } = {}): Hono {
  const app = createPackServerForwarder(4096, [
    ['GET', '/latest', '/api/v1/pack/latest'],
    ['GET', '/blob', '/api/v1/pack/blob'],
    ['POST', '/renew', '/api/v1/pack/renew'],
    ['POST', '/verify', '/api/v1/auth/discord/verify'],
    ['POST', '/logout', '/api/v1/auth/discord/logout'],
  ]);
  app.get('/config', (c) => {
    try {
      const serverUrl = resolvePackServerUrl();
      if (options.publicDeployMode && serverUrl && isLoopbackHttpUrl(serverUrl)) {
        return c.json(
          {
            ok: false,
            code: 'PACK_SERVER_LOOPBACK_IN_PUBLIC_MODE',
            error: '公网部署模式下不可向浏览器下发本机回环中心服地址，请配置公网 HTTPS 地址',
          },
          503,
        );
      }
      return c.json({ ok: true, serverUrl });
    } catch {
      return c.json({ ok: false, error: '中心服地址配置无效' }, 503);
    }
  });
  return app;
}
