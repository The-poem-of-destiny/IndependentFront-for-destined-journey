import { createHmac, hkdfSync } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildWebApp, buildWebAppFromConfig, parseWebServerConfig } from '../server/web-app';
import { PUBLIC_PROXY_DISABLED_ERROR } from '../server/app';
import { createCanaryStore } from '../server/plugin-canary';
import {
  createRemoteProxyAuth,
  createSessionSecretProxyAuth,
  PROXY_AUTH_HEADER,
  verifyDps1SessionToken,
} from '../server/security/proxy-auth';
import { ProxyRateLimiter } from '../server/security/rate-limiter';

const TEST_SECRET = '0123456789abcdef0123456789abcdef-secret';

/** 构造与 `fate-content-pack-server/crypto-session.ts` 字节一致的 dps1 测试 token */
function mintDps1Token(payload: Record<string, unknown>, secret = TEST_SECRET): string {
  const signingKey = Buffer.from(
    hkdfSync('sha256', Buffer.from(secret, 'utf8'), 'dps-session-v1', 'hmac-sha256', 32),
  );
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const data = `dps1.${body}`;
  const sig = createHmac('sha256', signingKey).update(data).digest('base64url');
  return `${data}.${sig}`;
}

function validSessionPayload(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  const nowSec = Math.floor(Date.now() / 1000);
  return {
    v: 1,
    sub: '123456789012345678',
    username: 'tester',
    displayName: 'Tester',
    avatarUrl: null,
    guildId: '999888777',
    accessStatus: 'eligible',
    iat: nowSec - 10,
    exp: nowSec + 3600,
    verifiedAt: nowSec - 10,
    sealedDiscordToken: 'sealed',
    ...overrides,
  };
}

let tempDir: string | null = null;
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  if (tempDir) {
    rmSync(tempDir, { recursive: true, force: true });
    tempDir = null;
  }
});

describe('parseWebServerConfig', () => {
  it('公网默认关闭兜底转发，且默认启用公网安全模式', () => {
    const config = parseWebServerConfig({});
    expect(config.publicDeployMode).toBe(true);
    expect(config.proxyEnabled).toBe(false);
    expect(config.corsAllowedOrigins).toEqual([]);
    expect(config.proxyAuthMode).toBe('none');
  });

  it('关闭代理转发时，自检仍使用独立 Web 服务的 TRUST_PROXY 和真实连接信息', async () => {
    const first = 'registerFirstNonce';
    const second = 'registerOtherNonce';
    for (const enabled of [false, true]) {
      const app = buildWebAppFromConfig(
        parseWebServerConfig({ TRUST_PROXY: String(enabled) }),
        'test',
        {
          canaryStore: createCanaryStore({ maxNoncesPerBucket: 1 }),
        },
      );
      const send = (nonce: string, ip: string) =>
        app.request(
          '/api/plugins/__selfcheck/register?n=' + nonce,
          { headers: { 'Sec-Fetch-Site': 'same-origin', 'X-Real-IP': ip } },
          { incoming: { socket: { remoteAddress: '192.0.2.1' } } },
        );
      expect((await send(first, '203.0.113.1')).status).toBe(200);
      expect((await send(second, '203.0.113.2')).status).toBe(enabled ? 200 : 400);
    }
  });

  it('公网模式禁止 CORS_ALLOWED_ORIGINS=*，开启转发但缺鉴权时 fail-fast', () => {
    expect(() => parseWebServerConfig({ CORS_ALLOWED_ORIGINS: '*' })).toThrow('禁止');
    expect(() => parseWebServerConfig({ ENABLE_PUBLIC_PROXY: 'true' })).toThrow('必须配置鉴权');
    expect(() =>
      parseWebServerConfig({
        ENABLE_PUBLIC_PROXY: 'true',
        PROXY_AUTH_MODE: 'session-secret',
        SESSION_SECRET: 'too-short',
      }),
    ).toThrow('至少 32 字符');
    expect(() =>
      parseWebServerConfig({
        ENABLE_PUBLIC_PROXY: 'true',
        PROXY_AUTH_MODE: 'verify-remote',
      }),
    ).toThrow('POEM_PACK_SERVER_URL');
  });

  it('合法开启转发并共享 SESSION_SECRET 时自动选用 session-secret 鉴权', () => {
    const config = parseWebServerConfig({
      ENABLE_PUBLIC_PROXY: 'true',
      SESSION_SECRET: TEST_SECRET,
      DISCORD_GUILD_ID: '999888777',
      CORS_ALLOWED_ORIGINS: 'https://play.example.com, http://localhost:5173',
    });
    expect(config.proxyEnabled).toBe(true);
    expect(config.proxyAuthMode).toBe('session-secret');
    expect(config.corsAllowedOrigins).toEqual([
      'https://play.example.com',
      'http://localhost:5173',
    ]);
  });
});

describe('公网默认态（ENABLE_PUBLIC_PROXY=false）', () => {
  it('健康检查与状态接口正常，全部转发路由返回 403 PROXY_DISABLED，写回路由恒 501', async () => {
    const app = buildWebApp({
      engineVersion: '1.0.1',
      corsAllowedOrigins: ['https://play.example.com'],
    });

    const health = await app.request('/healthz');
    expect(health.status).toBe(200);
    expect(health.headers.get('Cross-Origin-Opener-Policy')).toBe('same-origin-allow-popups');
    expect(health.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(await health.json()).toMatchObject({
      ok: true,
      service: 'fated-poem-web',
      version: '1.0.1',
      publicDeployMode: true,
      proxyEnabled: false,
    });

    expect((await app.request('/api/status')).status).toBe(200);

    for (const [method, path] of [
      ['POST', '/api/llm/openai-chat/generate'],
      ['GET', '/api/llm/openai-chat/models'],
      ['POST', '/api/chat/test'],
      ['POST', '/api/embeddings'],
      ['POST', '/api/rerank'],
      ['GET', '/api/models'],
      ['POST', '/api/image/generate'],
      ['POST', '/api/image/comfy/prompt'],
    ] as const) {
      const res = await app.request(path, {
        method,
        headers: { 'X-Target-Base-URL': 'https://api.openai.com/v1' },
      });
      expect(res.status, `${method} ${path}`).toBe(403);
      expect(await res.json()).toMatchObject({
        ok: false,
        code: 'PROXY_DISABLED',
        error: PUBLIC_PROXY_DISABLED_ERROR,
      });
    }

    const writeRes = await app.request('/api/defaults/agent-config', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });
    expect(writeRes.status).toBe(501);

    const unknownApi = await app.request('/api/unknown-route');
    expect(unknownApi.status).toBe(404);
    expect(await unknownApi.json()).toMatchObject({ ok: false });

    // CORS 白名单校验
    const badOrigin = await app.request('/api/status', {
      headers: { Origin: 'https://evil.example' },
    });
    expect(badOrigin.status).toBe(403);

    const goodOrigin = await app.request('/api/status', {
      headers: { Origin: 'https://play.example.com' },
    });
    expect(goodOrigin.status).toBe(200);
    expect(goodOrigin.headers.get('Access-Control-Allow-Origin')).toBe('https://play.example.com');
  });

  it('公网默认关闭兜底转发时，/api/playtest/* 仍正常透传至中心服且受 CORS 白名单约束', async () => {
    vi.stubEnv('POEM_PACK_SERVER_URL', 'https://packs.example.com');
    const fetchMock = vi.fn(async () =>
      Response.json({ ok: true, enabled: true, serverTime: Date.now() }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const app = buildWebApp({
      engineVersion: '1.0.1',
      corsAllowedOrigins: ['https://play.example.com'],
    });
    const auth = { Authorization: 'Bearer dps1.payload.signature' };

    const badOrigin = await app.request('/api/playtest/config', {
      headers: { ...auth, Origin: 'https://evil.example' },
    });
    expect(badOrigin.status).toBe(403);
    expect(fetchMock).not.toHaveBeenCalled();

    const cfgRes = await app.request('/api/playtest/config', {
      headers: { ...auth, Origin: 'https://play.example.com' },
    });
    expect(cfgRes.status).toBe(200);
    expect(cfgRes.headers.get('Access-Control-Allow-Origin')).toBe('https://play.example.com');
    expect(fetchMock).toHaveBeenCalledWith(
      'https://packs.example.com/api/v1/playtest/config',
      expect.objectContaining({ method: 'GET' }),
    );

    const batchBody = JSON.stringify({ schema: 1, contactable: false, events: [], reports: [] });
    const batchRes = await app.request('/api/playtest/batch', {
      method: 'POST',
      headers: {
        ...auth,
        Origin: 'https://play.example.com',
        'Content-Type': 'application/json',
      },
      body: batchBody,
    });
    expect(batchRes.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledWith(
      'https://packs.example.com/api/v1/playtest/batch',
      expect.objectContaining({ method: 'POST', body: batchBody }),
    );
  });

  it('配置 webRoot 时按策略托管静态资源与 SPA fallback，且缺失扩展名文件返回 404', async () => {
    tempDir = mkdtempSync(join(tmpdir(), 'poem-web-static-'));
    mkdirSync(join(tempDir, 'assets'), { recursive: true });
    writeFileSync(join(tempDir, 'index.html'), '<!doctype html><title>Poem</title>');
    writeFileSync(join(tempDir, 'assets', 'app-abc.js'), 'console.log(1);');

    const app = buildWebApp({ engineVersion: '1.0.1', webRoot: tempDir });

    const asset = await app.request('/assets/app-abc.js');
    expect(asset.status).toBe(200);
    expect(asset.headers.get('Cache-Control')).toContain('immutable');

    const spa = await app.request('/game/play');
    expect(spa.status).toBe(200);
    expect(spa.headers.get('Cache-Control')).toBe('no-cache');
    expect(await spa.text()).toContain('<title>Poem</title>');

    const missingAsset = await app.request('/assets/missing.wasm');
    expect(missingAsset.status).toBe(404);
  });

  it('同域 HTTPS 反向代理终止 TLS（内部 HTTP + X-Forwarded-Proto: https）时放行合法 POST，拒绝外域与降级来源（WEB-02）', async () => {
    // 1) 校验部署模板显式填写前端公开 HTTPS 来源与中心服地址
    const envTemplate = readFileSync(
      resolve(__dirname, '..', 'deploy', 'web', '.env.web.example'),
      'utf8',
    );
    expect(envTemplate).toMatch(/^CORS_ALLOWED_ORIGINS=https:\/\/play\.example\.com$/m);
    expect(envTemplate).toMatch(/^POEM_PACK_SERVER_URL=https:\/\/play\.example\.com$/m);

    vi.stubEnv('POEM_PACK_SERVER_URL', 'https://packs.example.com');
    const fetchMock = vi.fn(async () =>
      Response.json({ ok: true, serverTime: Date.now(), token: 'dps1.new.sig' }),
    );
    vi.stubGlobal('fetch', fetchMock);

    // 2) 同时覆盖「留空同域反代（corsAllowedOrigins: []）」与「模板显式白名单」两种配置
    for (const corsAllowedOrigins of [[], ['https://play.example.com']] as const) {
      const app = buildWebApp({
        engineVersion: '1.0.1',
        corsAllowedOrigins,
      });
      const proxyHeaders = {
        Authorization: 'Bearer dps1.payload.signature',
        'Content-Type': 'application/json',
        Host: 'play.example.com',
        'X-Forwarded-Proto': 'https',
        Origin: 'https://play.example.com',
      };

      const batchRes = await app.request('http://play.example.com/api/playtest/batch', {
        method: 'POST',
        headers: proxyHeaders,
        body: JSON.stringify({ schema: 1, contactable: false, events: [], reports: [] }),
      });
      expect(batchRes.status).toBe(200);

      const renewRes = await app.request('http://play.example.com/api/content-pack/renew', {
        method: 'POST',
        headers: proxyHeaders,
        body: JSON.stringify({ packId: 'fated-poem-official', packVersion: '2.8.0' }),
      });
      expect(renewRes.status).toBe(200);

      // 白名单外来源仍被拒绝
      const evilRes = await app.request('http://play.example.com/api/playtest/batch', {
        method: 'POST',
        headers: { ...proxyHeaders, Origin: 'https://evil.example.com' },
        body: '{}',
      });
      expect(evilRes.status).toBe(403);
      expect(await evilRes.json()).toMatchObject({ code: 'ORIGIN_NOT_ALLOWED' });

      // TLS 反代下伪造降级 HTTP 同名来源同样拒绝
      const downgradedRes = await app.request('http://play.example.com/api/playtest/batch', {
        method: 'POST',
        headers: { ...proxyHeaders, Origin: 'http://play.example.com' },
        body: '{}',
      });
      expect(downgradedRes.status).toBe(403);
    }
  });
});

describe('公网显式开启兜底转发态（鉴权 + 限流）', () => {
  it('verifyDps1SessionToken 与 fate-content-pack-server 签发格式完全兼容', () => {
    const valid = mintDps1Token(validSessionPayload());
    expect(
      verifyDps1SessionToken(valid, { sessionSecret: TEST_SECRET, guildId: '999888777' }),
    ).toMatchObject({ ok: true, userId: '123456789012345678' });

    // 篡改签名
    expect(
      verifyDps1SessionToken(`${valid.slice(0, -2)}AA`, { sessionSecret: TEST_SECRET }),
    ).toMatchObject({ ok: false, status: 401 });

    // 过期
    const expired = mintDps1Token(validSessionPayload({ iat: 1000, exp: 2000, verifiedAt: 1000 }));
    expect(verifyDps1SessionToken(expired, { sessionSecret: TEST_SECRET })).toMatchObject({
      ok: false,
      status: 401,
      code: 'SESSION_EXPIRED',
    });

    // 无资格
    const ineligible = mintDps1Token(validSessionPayload({ accessStatus: 'not_in_guild' }));
    expect(verifyDps1SessionToken(ineligible, { sessionSecret: TEST_SECRET })).toMatchObject({
      ok: false,
      status: 403,
      code: 'NOT_IN_GUILD',
    });
  });

  it('开启转发时强制校验 X-Poem-Auth 与 RPM 限流', async () => {
    const config = parseWebServerConfig({
      ENABLE_PUBLIC_PROXY: 'true',
      SESSION_SECRET: TEST_SECRET,
      DISCORD_GUILD_ID: '999888777',
      PROXY_RATE_LIMIT_RPM: '2',
      PROXY_MAX_CONCURRENT: '2',
    });
    const app = buildWebAppFromConfig(config, '1.0.1');

    // 未带 X-Poem-Auth -> 401
    const unauth = await app.request('/api/models', {
      headers: { 'X-Target-Base-URL': 'https://api.openai.com/v1' },
    });
    expect(unauth.status).toBe(401);
    expect(await unauth.json()).toMatchObject({ code: 'AUTH_REQUIRED' });

    const token = mintDps1Token(validSessionPayload());
    // 带合法 X-Poem-Auth 访问私网地址 -> 通过鉴权后被 SSRF 拦在 403，消耗 2 次配额，第 3 次触发 429
    const r1 = await app.request('/api/models', {
      headers: {
        [PROXY_AUTH_HEADER]: `Bearer ${token}`,
        'X-Target-Base-URL': 'http://127.0.0.1:11434/v1',
      },
    });
    expect(r1.status).toBe(403);
    await r1.text();

    const r2 = await app.request('/api/models', {
      headers: {
        [PROXY_AUTH_HEADER]: `Bearer ${token}`,
        'X-Target-Base-URL': 'http://127.0.0.1:11434/v1',
      },
    });
    expect(r2.status).toBe(403);
    await r2.text();

    const r3 = await app.request('/api/models', {
      headers: {
        [PROXY_AUTH_HEADER]: `Bearer ${token}`,
        'X-Target-Base-URL': 'http://127.0.0.1:11434/v1',
      },
    });
    expect(r3.status).toBe(429);
    expect(r3.headers.get('Retry-After')).toBeTruthy();
  });

  it('createRemoteProxyAuth 复验中心服并缓存结果；createSessionSecretProxyAuth 与 ProxyRateLimiter 正常收敛', async () => {
    let calls = 0;
    const remoteAuth = createRemoteProxyAuth({
      packServerUrl: 'https://packs.example.com',
      fetchImpl: (async () => {
        calls++;
        return new Response(
          JSON.stringify({
            ok: true,
            user: { id: '42' },
            access: { eligible: true },
            expiresAt: Date.now() + 60_000,
          }),
          { status: 200 },
        );
      }) as typeof fetch,
    });

    expect(await remoteAuth('Bearer dps1.tok.sig')).toEqual({ ok: true, userId: '42' });
    expect(await remoteAuth('Bearer dps1.tok.sig')).toEqual({ ok: true, userId: '42' });
    expect(calls).toBe(1);

    const localAuth = createSessionSecretProxyAuth({ sessionSecret: TEST_SECRET });
    expect(await localAuth(undefined)).toMatchObject({ ok: false, status: 401 });

    const limiter = new ProxyRateLimiter({ maxRequestsPerMinute: 10, maxConcurrent: 1 });
    const first = limiter.acquire('user:1');
    expect(first.allowed).toBe(true);
    const second = limiter.acquire('user:1');
    expect(second.allowed).toBe(false);
    if (first.allowed) first.release();
    const third = limiter.acquire('user:1');
    expect(third.allowed).toBe(true);
    if (third.allowed) third.release();
  });

  it('P2-7: 未启用 trustProxy 时忽略伪造 X-Forwarded-For；启用 trustProxy 时取可信右侧跳；活跃桶饱和时 fail-closed 不驱逐合法桶', async () => {
    const { buildHonoApp } = await import('../server/app');

    // 1) 默认 trustProxy=false：轮换伪造 X-Forwarded-For 仍命中同一桶，第 3 次被 429 拦截
    const untrusted = buildHonoApp({
      publicDeployMode: true,
      proxyEnabled: true,
      proxyRateLimiter: new ProxyRateLimiter({ maxRequestsPerMinute: 2, maxConcurrent: 4 }),
    });
    for (const fakeIp of ['198.51.100.1', '198.51.100.2']) {
      const res = await untrusted.request('/api/models', {
        headers: {
          'X-Forwarded-For': fakeIp,
          'X-Target-Base-URL': 'http://127.0.0.1:11434/v1',
        },
      });
      expect(res.status).toBe(403);
      await res.text();
    }
    const blocked = await untrusted.request('/api/models', {
      headers: {
        'X-Forwarded-For': '198.51.100.3',
        'X-Target-Base-URL': 'http://127.0.0.1:11434/v1',
      },
    });
    expect(blocked.status).toBe(429);

    // 2) 显式 trustProxy=true（1 跳反代）：客户端在左侧伪造不同 IP 但右侧真实反代 IP 相同，仍归入同一限流桶
    const trusted = buildHonoApp({
      publicDeployMode: true,
      proxyEnabled: true,
      trustProxy: true,
      proxyRateLimiter: new ProxyRateLimiter({ maxRequestsPerMinute: 2, maxConcurrent: 4 }),
    });
    for (const spoofedPrefix of ['1.1.1.1', '2.2.2.2']) {
      const res = await trusted.request('/api/models', {
        headers: {
          'X-Forwarded-For': `${spoofedPrefix}, 203.0.113.10`,
          'X-Target-Base-URL': 'http://127.0.0.1:11434/v1',
        },
      });
      expect(res.status).toBe(403);
      await res.text();
    }
    const sameClientBlocked = await trusted.request('/api/models', {
      headers: {
        'X-Forwarded-For': '3.3.3.3, 203.0.113.10',
        'X-Target-Base-URL': 'http://127.0.0.1:11434/v1',
      },
    });
    expect(sameClientBlocked.status).toBe(429);

    // 3) ProxyRateLimiter 活跃桶饱和时对未知新主体 fail-closed，且不驱逐已有活跃桶计数
    const smallLimiter = new ProxyRateLimiter({
      maxRequestsPerMinute: 1,
      maxConcurrent: 2,
      maxBuckets: 2,
    });
    const u1 = smallLimiter.acquire('ip:a');
    expect(u1.allowed).toBe(true);
    if (u1.allowed) u1.release();
    const u2 = smallLimiter.acquire('ip:b');
    expect(u2.allowed).toBe(true);
    if (u2.allowed) u2.release();
    // 桶已满：新主体 c 被拒，且 a 的计数未被驱逐（仍处于限流状态）
    expect(smallLimiter.acquire('ip:c')).toMatchObject({ allowed: false, reason: 'rate_limit' });
    expect(smallLimiter.acquire('ip:a')).toMatchObject({ allowed: false, reason: 'rate_limit' });
  });
});
