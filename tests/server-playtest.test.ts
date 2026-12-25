import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildHonoApp } from '../server/app';

const base = 'https://packs.example';
const auth = { Authorization: 'Bearer dps1.payload.signature' };
beforeEach(() => {
  vi.stubEnv('POEM_PACK_SERVER_URL', base);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('playtest BFF', () => {
  it.each([
    ['GET', 'config', 'playtest/config'],
    ['POST', 'batch', 'playtest/batch'],
  ])('forwards %s /%s to the pack server', async (method, path, upstream) => {
    const fetch = vi.fn(async () => Response.json({ ok: true, serverTime: 1 }));
    vi.stubGlobal('fetch', fetch);
    const body = method === 'POST' ? JSON.stringify({ schema: 1 }) : undefined;
    const res = await buildHonoApp().request(`/api/playtest/${path}`, {
      method,
      headers: { ...auth, Cookie: 'private=secret' },
      body,
    });
    expect(res.status).toBe(200);
    expect(fetch).toHaveBeenCalledWith(
      `${base}/api/v1/${upstream}`,
      expect.objectContaining({
        method,
        headers: method === 'POST' ? { ...auth, 'Content-Type': 'application/json' } : { ...auth },
        ...(body ? { body } : {}),
      }),
    );
  });

  it('accepts batches above the 4 KiB content-pack limit but caps them at 256 KiB', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json({ ok: true, serverTime: 1 })),
    );
    const app = buildHonoApp();
    const post = (path: string, size: number) =>
      app.request(path, {
        method: 'POST',
        headers: { ...auth, 'Content-Type': 'application/json' },
        body: JSON.stringify({ padding: 'x'.repeat(size) }),
      });
    expect((await post('/api/playtest/batch', 10_000)).status).toBe(200);
    expect((await post('/api/content-pack/renew', 10_000)).status).toBe(413);
    expect((await post('/api/playtest/batch', 270_000)).status).toBe(413);
  });

  it('requires a Bearer session before contacting the pack server', async () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    expect((await buildHonoApp().request('/api/playtest/config')).status).toBe(401);
    expect(fetch).not.toHaveBeenCalled();
  });
});
