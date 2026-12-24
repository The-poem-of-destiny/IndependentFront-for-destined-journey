import { describe, expect, it } from 'vitest';
import { buildHonoApp } from '../server/app';
import {
  isBlockedPublicHostname,
  isPrivateOrReservedIp,
  SsrfBlockedError,
  ssrfSafeFetch,
} from '../server/security/ssrf-guard';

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
});
