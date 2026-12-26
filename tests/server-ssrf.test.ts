import http from 'node:http';
import { PassThrough } from 'node:stream';
import { gzipSync } from 'node:zlib';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildHonoApp } from '../server/app';
import {
  isBlockedPublicHostname,
  isPrivateOrReservedIp,
  SsrfBlockedError,
  ssrfSafeFetch,
} from '../server/security/ssrf-guard';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('isPrivateOrReservedIp', () => {
  it.each([
    '127.0.0.1',
    '127.255.255.254',
    '10.0.0.1',
    '172.16.0.1',
    '172.31.255.254',
    '192.168.0.1',
    '169.254.169.254',
    '100.64.0.1',
    '100.127.255.254',
    '0.0.0.0',
    '224.0.0.1',
    '255.255.255.255',
    '::1',
    '::',
    'fc00::1',
    'fd00:ec2::254',
    'fe80::1',
    'ff02::1',
    '::ffff:127.0.0.1',
    '::ffff:7f00:1',
    '::ffff:169.254.169.254',
    '::ffff:a9fe:a9fe',
    '[::ffff:192.168.1.1]',
    '::ffff:0:127.0.0.1',
    '::ffff:0:a9fe:a9fe',
    '2002:7f00:0001::',
    '2002:a9fe:a9fe::',
    '2001:0000:4136:e378:8000:63bf:3fff:fdd2',
  ])('拦截私网 / 回环 / 云元数据 / 保留地址：%s', (ip) => {
    expect(isPrivateOrReservedIp(ip)).toBe(true);
  });

  it.each(['1.1.1.1', '8.8.8.8', '93.184.216.34', '2606:4700:4700::1111'])(
    '放行合法公网地址：%s',
    (ip) => {
      expect(isPrivateOrReservedIp(ip)).toBe(false);
    },
  );
});

describe('公网模式 SSRF 与 DNS Rebinding 防护', () => {
  it('静态拦截回环与云元数据主机名', () => {
    expect(isBlockedPublicHostname('localhost')).toBe(true);
    expect(isBlockedPublicHostname('api.localhost')).toBe(true);
    expect(isBlockedPublicHostname('metadata.google.internal')).toBe(true);
    expect(isBlockedPublicHostname('127.0.0.1')).toBe(true);
    expect(isBlockedPublicHostname('api.openai.com')).toBe(false);
  });

  it('ssrfSafeFetch 在建连期拦截 DNS 解析落入私网/混合公私网的域名', async () => {
    await expect(
      ssrfSafeFetch('http://rebind.example.test/v1/models', {
        method: 'GET',
        headers: {},
        lookupFn: async () => [{ address: '127.0.0.1', family: 4 }],
      }),
    ).rejects.toBeInstanceOf(SsrfBlockedError);

    // 混合返回一条公网 IP 与一条私网 IP，整次建连必须被拒绝
    await expect(
      ssrfSafeFetch('http://mixed.example.test/v1/models', {
        method: 'GET',
        headers: {},
        lookupFn: async () => [
          { address: '93.184.216.34', family: 4 },
          { address: '10.0.0.5', family: 4 },
        ],
      }),
    ).rejects.toBeInstanceOf(SsrfBlockedError);
  });

  it('公网开启转发时拒绝私网字面量、带凭据 URL 与解析到私网的域名，统一返回 403/400', async () => {
    const app = buildHonoApp({
      publicDeployMode: true,
      proxyEnabled: true,
      ssrfLookup: async () => [{ address: '192.168.1.10', family: 4 }],
    });

    const loopbackRes = await app.request('/api/models', {
      headers: { 'X-Target-Base-URL': 'http://127.0.0.1:11434/v1' },
    });
    expect(loopbackRes.status).toBe(403);
    expect(await loopbackRes.json()).toMatchObject({ code: 'SSRF_BLOCKED' });

    const privateRes = await app.request('/api/models', {
      headers: { 'X-Target-Base-URL': 'http://192.168.1.1/v1' },
    });
    expect(privateRes.status).toBe(403);

    const dnsRebindRes = await app.request('/api/models', {
      headers: { 'X-Target-Base-URL': 'http://evil-rebind.example/v1' },
    });
    expect(dnsRebindRes.status).toBe(403);
    expect(await dnsRebindRes.json()).toMatchObject({ code: 'SSRF_BLOCKED' });

    const credRes = await app.request('/api/models', {
      headers: { 'X-Target-Base-URL': 'https://user:pass@api.openai.com/v1' },
    });
    expect(credRes.status).toBe(400);
  });

  it('P0-1: 流式无 Content-Length 与 Transfer-Encoding: chunked POST 仍受公网 SSRF 策略约束，不会退回原生 fetch', async () => {
    const fetchSpy = vi.fn(
      async () => new Response('should-not-hit-native-fetch', { status: 200 }),
    );
    vi.stubGlobal('fetch', fetchSpy);

    const app = buildHonoApp({
      publicDeployMode: true,
      proxyEnabled: true,
      ssrfLookup: async () => [{ address: '10.0.0.5', family: 4 }],
    });

    // 1) Transfer-Encoding: chunked POST 命中私网字面量
    const chunkedRes = await app.request('/api/llm/openai-chat/generate', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Transfer-Encoding': 'chunked',
        'X-Target-Base-URL': 'http://127.0.0.1:9999/v1',
      },
      body: '{}',
    });
    expect(chunkedRes.status).toBe(403);
    expect(await chunkedRes.json()).toMatchObject({ code: 'SSRF_BLOCKED' });

    // 2) 流式 ReadableStream（无 Content-Length）POST 命中私网域名 DNS Rebinding
    const streamBody = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('{}'));
        controller.close();
      },
    });
    const streamReq = new Request('http://public.example/api/llm/openai-chat/generate', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Target-Base-URL': 'http://rebind.example/v1',
      },
      body: streamBody,
      duplex: 'half',
    } as RequestInit);
    const streamRes = await app.request(streamReq);
    expect(streamRes.status).toBe(403);
    expect(await streamRes.json()).toMatchObject({ code: 'SSRF_BLOCKED' });

    // 3) 流式 POST 带 URL 凭据
    const credStream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('{}'));
        controller.close();
      },
    });
    const credRes = await app.request(
      new Request('http://public.example/api/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Target-Base-URL': 'https://user:secret@api.openai.com/v1',
        },
        body: credStream,
        duplex: 'half',
      } as RequestInit),
    );
    expect(credRes.status).toBe(400);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('P1-1: ssrfSafeFetch 正确传导 gzip 解压流错误与 abort，且安全处理 205 空体响应不崩进程', async () => {
    const makeFakeResponse = (
      statusCode: number,
      headers: http.IncomingHttpHeaders,
      complete: boolean,
    ) => {
      const stream = new PassThrough();
      const res = Object.assign(stream, {
        statusCode,
        headers,
        complete,
      }) as PassThrough & http.IncomingMessage;
      return res;
    };

    // 1) 上游 gzip 流中途报错：消费者收到异常，不抛未捕获错误也不挂起
    vi.spyOn(http, 'request').mockImplementationOnce(((_url: unknown, _opts: unknown, cb: any) => {
      const req = new PassThrough() as unknown as http.ClientRequest;
      (req as unknown as { destroy: () => void }).destroy = () => {};
      queueMicrotask(() => {
        const res = makeFakeResponse(
          200,
          { 'content-encoding': 'gzip', 'content-type': 'text/plain' },
          false,
        );
        cb(res);
        const partial = gzipSync(Buffer.from('hello '.repeat(50))).subarray(0, 16);
        res.write(partial);
        queueMicrotask(() => res.destroy(new Error('upstream tcp reset')));
      });
      return req;
    }) as typeof http.request);

    const gzipRes = await ssrfSafeFetch('http://example.com/stream', {
      method: 'GET',
      headers: {},
      lookupFn: async () => [{ address: '93.184.216.34', family: 4 }],
    });
    await expect(gzipRes.text()).rejects.toThrow(
      /upstream tcp reset|aborted|prematurely|unexpected/i,
    );

    // 2) 上游返回 205 Reset Content：返回空体 Response，不抛 TypeError
    vi.spyOn(http, 'request').mockImplementationOnce(((_url: unknown, _opts: unknown, cb: any) => {
      const req = new PassThrough() as unknown as http.ClientRequest;
      (req as unknown as { destroy: () => void }).destroy = () => {};
      queueMicrotask(() => {
        const res = makeFakeResponse(205, {}, true);
        cb(res);
        res.end();
      });
      return req;
    }) as typeof http.request);

    const resetRes = await ssrfSafeFetch('http://example.com/reset', {
      method: 'GET',
      headers: {},
      lookupFn: async () => [{ address: '93.184.216.34', family: 4 }],
    });
    expect(resetRes.status).toBe(205);
    expect(resetRes.body).toBeNull();

    // 3) gzip 响应中途触发 options.signal abort：上游与解压流同步终止，读取立即结束不挂起
    const ac = new AbortController();
    const captured: { res: PassThrough | null } = { res: null };
    vi.spyOn(http, 'request').mockImplementationOnce(((_url: unknown, _opts: unknown, cb: any) => {
      const req = new PassThrough() as unknown as http.ClientRequest;
      (req as unknown as { destroy: () => void }).destroy = () => {};
      queueMicrotask(() => {
        const res = makeFakeResponse(200, { 'content-encoding': 'gzip' }, false);
        captured.res = res;
        cb(res);
        res.write(gzipSync(Buffer.from('streaming '.repeat(40))).subarray(0, 12));
        setTimeout(() => ac.abort(), 15);
      });
      return req;
    }) as typeof http.request);

    const abortedRes = await ssrfSafeFetch('http://example.com/slow-gzip', {
      method: 'GET',
      headers: {},
      signal: ac.signal,
      lookupFn: async () => [{ address: '93.184.216.34', family: 4 }],
    });
    await expect(abortedRes.text()).rejects.toThrow();
    expect(captured.res?.destroyed).toBe(true);
  });
});
