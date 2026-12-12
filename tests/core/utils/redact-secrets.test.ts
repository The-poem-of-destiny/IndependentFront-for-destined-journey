/**
 * redact-secrets.ts — 错误原文凭据脱敏（2026-11-16 自 ui/lib/turn-failure 下沉，行为不变）。
 */
import { describe, expect, it } from 'vitest';
import { redactSecrets } from '../../../src/core/utils/redact-secrets';

describe('redactSecrets', () => {
  it('抹掉密钥、Bearer 头、查询参数里的 key 与长令牌', () => {
    const raw =
      'HTTP 401: Incorrect API key provided: sk-proj-AbCdEf123456. Authorization: Bearer abc.def.ghi ' +
      'url=https://x.test/v1?key=SECRET123&x=1 "api_key":"zzz" token 0123456789abcdef0123456789abcdef99';
    const out = redactSecrets(raw);
    expect(out).not.toContain('sk-proj-AbCdEf123456');
    expect(out).not.toContain('abc.def.ghi');
    expect(out).not.toContain('SECRET123');
    expect(out).not.toContain('zzz');
    expect(out).not.toContain('0123456789abcdef0123456789abcdef99');
    expect(out).toContain('HTTP 401');
  });

  it('无凭据的普通文本原样返回', () => {
    expect(redactSecrets('HTTP 500: 上游暂时不可用')).toBe('HTTP 500: 上游暂时不可用');
  });

  it('抹掉 Bearer 头与 Authorization / x-api-key 头', () => {
    const out = redactSecrets(
      'Authorization: Bearer abc.def-123 x-api-key: hunter2-key api-key=plain',
    );
    expect(out).not.toContain('abc.def-123');
    expect(out).not.toContain('hunter2-key');
    expect(out).not.toContain('plain');
    expect(out).toContain('Bearer [已隐藏]');
  });

  it('抹掉 sk- 一类密钥', () => {
    const out = redactSecrets('Incorrect API key provided: sk-ab12cd34ef56');
    expect(out).toBe('Incorrect API key provided: [已隐藏的密钥]');
  });

  it('抹掉查询参数与 JSON 里的 key / token / secret', () => {
    const out = redactSecrets(
      'GET /v1?key=AIzaXYZ&x=1 {"api_key":"abc123","token":"t0k","secret":"s3c"}',
    );
    expect(out).not.toMatch(/AIzaXYZ|abc123|t0k|s3c/);
    expect(out).toContain('x=1');
  });

  it('抹掉 32 位以上的长令牌串', () => {
    const token = 'a'.repeat(40);
    expect(redactSecrets(`token-ish ${token} end`)).toBe('token-ish [已隐藏] end');
  });

  it('普通中文正文原样保留', () => {
    const text = '你走进集市，摊贩吆喝着新到的香料。';
    expect(redactSecrets(text)).toBe(text);
  });
});
