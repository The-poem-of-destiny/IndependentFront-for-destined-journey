import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resolvePackServerUrl } from '../server/content-pack-release';
import { buildHonoApp } from '../server/app';

const base = 'https://packs.example';
const auth = { Authorization: 'Bearer dps1.payload.signature' };
beforeEach(() => {
  vi.stubEnv('POEM_PACK_SERVER_URL', base);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('protected content pack BFF', () => {
  it('exposes only the configured origin and rejects unsafe configuration', async () => {
    expect(resolvePackServerUrl()).toBe(base);
    const res = await buildHonoApp().request('/api/content-pack/config');
    expect(await res.json()).toEqual({ ok: true, serverUrl: base });
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    for (const url of [
      'http://packs.example',
      'https://user:secret@packs.example',
      'https://packs.example/path',
    ]) {
      vi.stubEnv('POEM_PACK_SERVER_URL', url);
      expect(() => resolvePackServerUrl()).toThrow();
    }
  });
  it('does not contact any public source without a Bearer session', async () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    for (const path of ['latest', 'blob']) {
      const res = await buildHonoApp().request(`/api/content-pack/${path}`);
      expect(res.status).toBe(401);
    }
    expect(fetch).not.toHaveBeenCalled();
  });
  it.each([
    ['GET', 'latest', 'pack/latest'],
    ['GET', 'blob', 'pack/blob'],
    ['POST', 'renew', 'pack/renew'],
    ['POST', 'verify', 'auth/discord/verify'],
    ['POST', 'logout', 'auth/discord/logout'],
  ])('forwards %s /%s without decrypting or forwarding cookies', async (method, path, upstream) => {
    const timeout = vi.spyOn(AbortSignal, 'timeout');
    const body = { ok: true, serverTime: 123, envelope: { ciphertextB64: 'opaque' } };
    const fetch = vi.fn(async () => Response.json(body));
    vi.stubGlobal('fetch', fetch);
    const requestBody =
      method === 'POST' ? JSON.stringify({ packId: 'p', packVersion: '1.0.0' }) : undefined;
    const res = await buildHonoApp().request(`/api/content-pack/${path}`, {
      method,
      headers: { ...auth, Cookie: 'private=secret', 'X-Discord-Secret': 'secret' },
      body: requestBody,
    });
    expect(res.status).toBe(200);
    expect(timeout).toHaveBeenCalledWith(path === 'blob' ? 180_000 : 30_000);
    expect(await res.json()).toEqual(body);
    expect(fetch).toHaveBeenCalledWith(
      `${base}/api/v1/${upstream}`,
      expect.objectContaining({
        method,
        redirect: 'error',
        headers: method === 'POST' ? { ...auth, 'Content-Type': 'application/json' } : { ...auth },
        ...(requestBody ? { body: requestBody } : {}),
      }),
    );
  });
  it('rejects loopback HTTP pack server URL in publicDeployMode /config while allowing it locally', async () => {
    vi.stubEnv('POEM_PACK_SERVER_URL', 'http://127.0.0.1:8787');
    const localRes = await buildHonoApp({ publicDeployMode: false }).request(
      '/api/content-pack/config',
    );
    expect(localRes.status).toBe(200);
    expect(await localRes.json()).toEqual({ ok: true, serverUrl: 'http://127.0.0.1:8787' });

    const publicRes = await buildHonoApp({ publicDeployMode: true }).request(
      '/api/content-pack/config',
    );
    expect(publicRes.status).toBe(503);
    expect(await publicRes.json()).toMatchObject({
      ok: false,
      code: 'PACK_SERVER_LOOPBACK_IN_PUBLIC_MODE',
    });

    vi.stubEnv('POEM_PACK_SERVER_URL', base);
    const publicHttpsRes = await buildHonoApp({ publicDeployMode: true }).request(
      '/api/content-pack/config',
    );
    expect(publicHttpsRes.status).toBe(200);
    expect(await publicHttpsRes.json()).toEqual({ ok: true, serverUrl: base });
  });
  it.each([401, 403, 429, 503])('preserves upstream %s and retry hints', async (status) => {
    const body = { ok: false, serverTime: 123, code: 'TEST_ERROR', error: 'try later' };
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        Response.json(body, {
          status,
          headers: { 'Retry-After': '60', 'Set-Cookie': 'must-not-forward' },
        }),
      ),
    );
    const res = await buildHonoApp().request('/api/content-pack/blob', { headers: auth });
    expect(res.status).toBe(status);
    expect(await res.json()).toEqual(body);
    expect(res.headers.get('Retry-After')).toBe('60');
    expect(res.headers.get('Set-Cookie')).toBeNull();
  });
  it('fails closed for missing config, network faults and oversized requests', async () => {
    vi.stubEnv('POEM_PACK_SERVER_URL', '');
    expect((await buildHonoApp().request('/api/content-pack/blob', { headers: auth })).status).toBe(
      503,
    );
    vi.stubEnv('POEM_PACK_SERVER_URL', base);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('upstream secret');
      }),
    );
    const failed = await buildHonoApp().request('/api/content-pack/blob', { headers: auth });
    expect(failed.status).toBe(502);
    expect(await failed.text()).not.toContain('upstream secret');
    expect(
      (
        await buildHonoApp().request('/api/content-pack/renew', {
          method: 'POST',
          headers: auth,
          body: 'x'.repeat(4097),
        })
      ).status,
    ).toBe(413);
  });

  it('P2-6: 下游请求取消时将 abort 信号传导至中心服上游 fetch', async () => {
    let capturedSignal: AbortSignal | undefined;
    const clientAbort = new AbortController();
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init?: RequestInit) => {
        capturedSignal = init?.signal ?? undefined;
        clientAbort.abort();
        return Response.json({ ok: true });
      }),
    );

    await buildHonoApp().request('/api/content-pack/blob', {
      headers: auth,
      signal: clientAbort.signal,
    });
    expect(capturedSignal).toBeDefined();
    expect(capturedSignal?.aborted).toBe(true);
  });
});
