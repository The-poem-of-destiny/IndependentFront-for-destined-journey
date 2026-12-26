/**
 * ssrf-guard.ts — 公网代理转发的 DNS 级 SSRF 与 DNS Rebinding 防护（纯 `node:` 内置模块）。
 *
 * 为什么用 `node:http` / `node:https` 自定义 `lookup` 而不是先 `dns.lookup()` 再 `fetch()`：
 * - 先 lookup 再 fetch 存在 TOCTOU DNS Rebinding 窗口（两次解析可能第一次回公网 IP、第二次回 127.0.0.1）。
 * - 自定义 `lookup` 在 TCP 建连瞬间执行 DNS 解析，校验全部返回 IP 均不在私有/回环/保留/元数据段后，
 *   把已校验的 IP 直接交给底层 socket，同时保留原始 hostname 做 TLS SNI 与 Host 校验。
 * - 全部使用 `node:` 内置模块（无第三方依赖），同时满足 Vite SSR 单文件打包约束。
 */
import dns from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import { Readable } from 'node:stream';
import zlib from 'node:zlib';

export class SsrfBlockedError extends Error {
  readonly code = 'SSRF_BLOCKED';

  constructor(message: string) {
    super(message);
    this.name = 'SsrfBlockedError';
  }
}

interface ResolvedAddress {
  address: string;
  family: number;
}

export type SsrfLookupFn = (hostname: string) => Promise<ResolvedAddress[]>;

const BLOCKED_HOSTNAMES = new Set([
  'localhost',
  'localhost.localdomain',
  'ip6-localhost',
  'ip6-loopback',
  'metadata.google.internal',
  'metadata.azure.com',
  'metadata',
]);

/** 归一化主机名（去方括号、去尾点、折小写）。 */
export function normalizeHostname(hostname: string): string {
  let normalized = hostname.trim().toLowerCase();
  if (normalized.startsWith('[') && normalized.endsWith(']')) {
    normalized = normalized.slice(1, -1);
  }
  while (normalized.endsWith('.')) normalized = normalized.slice(0, -1);
  return normalized;
}

function parseIpv4(ip: string): [number, number, number, number] | null {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  const nums: number[] = [];
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const value = Number(part);
    if (!Number.isInteger(value) || value < 0 || value > 255) return null;
    nums.push(value);
  }
  return [nums[0], nums[1], nums[2], nums[3]];
}

function isPrivateOrReservedIpv4(ip: string): boolean {
  const octets = parseIpv4(ip);
  if (!octets) return true;
  const [a, b, c] = octets;
  // 0.0.0.0/8（本网/未指定）
  if (a === 0) return true;
  // 10.0.0.0/8（RFC1918 私网）
  if (a === 10) return true;
  // 100.64.0.0/10（CGNAT / 云内网元数据段）
  if (a === 100 && b >= 64 && b <= 127) return true;
  // 127.0.0.0/8（Loopback）
  if (a === 127) return true;
  // 169.254.0.0/16（Link-Local / 云 IMDS）
  if (a === 169 && b === 254) return true;
  // 172.16.0.0/12（RFC1918 私网）
  if (a === 172 && b >= 16 && b <= 31) return true;
  // 192.0.0.0/24（IETF 协议保留）& 192.0.2.0/24（TEST-NET-1）
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return true;
  // 192.168.0.0/16（RFC1918 私网）
  if (a === 192 && b === 168) return true;
  // 198.18.0.0/15（基准测试私网）& 198.51.100.0/24（TEST-NET-2）
  if (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) return true;
  // 203.0.113.0/24（TEST-NET-3）
  if (a === 203 && b === 0 && c === 113) return true;
  // 224.0.0.0/4（多播）与 240.0.0.0/4（保留 / 广播）
  if (a >= 224) return true;
  return false;
}

/** 把 IPv6 字符串展开为 8 个 16-bit 整数；非法返回 null。 */
function parseIpv6Groups(raw: string): number[] | null {
  let ip = raw.trim().toLowerCase();
  const zoneIndex = ip.indexOf('%');
  if (zoneIndex >= 0) ip = ip.slice(0, zoneIndex);
  if (ip.startsWith('[') && ip.endsWith(']')) ip = ip.slice(1, -1);

  // 尾部点分 IPv4 形态（如 ::ffff:127.0.0.1 或 ::127.0.0.1）先转成两组 hex
  const lastColon = ip.lastIndexOf(':');
  if (lastColon >= 0 && ip.slice(lastColon + 1).includes('.')) {
    const v4 = parseIpv4(ip.slice(lastColon + 1));
    if (!v4) return null;
    const high = ((v4[0] << 8) | v4[1]).toString(16);
    const low = ((v4[2] << 8) | v4[3]).toString(16);
    ip = `${ip.slice(0, lastColon + 1)}${high}:${low}`;
  }

  const halves = ip.split('::');
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(':') : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  const missing = 8 - (left.length + right.length);
  if (halves.length === 1 && missing !== 0) return null;
  if (halves.length === 2 && missing < 1) return null;

  const full = [...left, ...Array<string>(Math.max(0, missing)).fill('0'), ...right];
  if (full.length !== 8) return null;

  const groups: number[] = [];
  for (const part of full) {
    if (!/^[0-9a-f]{1,4}$/.test(part)) return null;
    groups.push(Number.parseInt(part, 16));
  }
  return groups;
}

function isPrivateOrReservedIpv6(ip: string): boolean {
  const g = parseIpv6Groups(ip);
  if (!g) return true;
  const isAllZeroPrefix = g[0] === 0 && g[1] === 0 && g[2] === 0 && g[3] === 0 && g[4] === 0;
  // ::/128（未指定）与 ::1/128（Loopback）
  if (isAllZeroPrefix && g[5] === 0 && g[6] === 0 && (g[7] === 0 || g[7] === 1)) return true;
  // IPv4-mapped IPv6（::ffff:0:0/96）与 IPv4-compatible（::/96）→ 递归按 IPv4 校验
  if (isAllZeroPrefix && (g[5] === 0xffff || g[5] === 0)) {
    const v4 = `${g[6] >> 8}.${g[6] & 0xff}.${g[7] >> 8}.${g[7] & 0xff}`;
    return isPrivateOrReservedIpv4(v4);
  }
  // IPv4-translated IPv6（::ffff:0:0:0/96，RFC 2765）→ 递归按 IPv4 校验
  if (g[0] === 0 && g[1] === 0 && g[2] === 0 && g[3] === 0 && g[4] === 0xffff && g[5] === 0) {
    const v4 = `${g[6] >> 8}.${g[6] & 0xff}.${g[7] >> 8}.${g[7] & 0xff}`;
    return isPrivateOrReservedIpv4(v4);
  }
  // 6to4（2002::/16，RFC 3056 / RFC 7526，可内嵌任意 IPv4）
  if (g[0] === 0x2002) return true;
  // Teredo（2001:0000::/32，RFC 4380，可内嵌混淆 IPv4）
  if (g[0] === 0x2001 && g[1] === 0) return true;
  // 64:ff9b::/96（NAT64 知名段）与 64:ff9b:1::/48（本地 NAT64）
  if (g[0] === 0x0064 && g[1] === 0xff9b) return true;
  // 100::/64（丢弃前缀）
  if (g[0] === 0x0100 && g[1] === 0 && g[2] === 0 && g[3] === 0) return true;
  // 2001:db8::/32（文档保留）
  if (g[0] === 0x2001 && g[1] === 0x0db8) return true;
  // fc00::/7（Unique Local，含 AWS IPv6 IMDS fd00:ec2::254）
  if ((g[0] & 0xfe00) === 0xfc00) return true;
  // fe80::/10（Link-Local）
  if ((g[0] & 0xffc0) === 0xfe80) return true;
  // fec0::/10（已废弃 Site-Local）
  if ((g[0] & 0xffc0) === 0xfec0) return true;
  // ff00::/8（Multicast）
  if ((g[0] & 0xff00) === 0xff00) return true;
  return false;
}

/** 校验一个 IPv4 / IPv6 地址是否命中私有、回环、链路本地、云元数据或保留地址段。 */
export function isPrivateOrReservedIp(rawIp: string): boolean {
  const cleaned = normalizeHostname(rawIp);
  const version = net.isIP(cleaned);
  if (version === 4) return isPrivateOrReservedIpv4(cleaned);
  if (version === 6) return isPrivateOrReservedIpv6(cleaned);
  // 带 zone id 的 IPv6（如 fe80::1%eth0）
  if (cleaned.includes(':')) return isPrivateOrReservedIpv6(cleaned);
  return true;
}

/** 静态主机名闸门（在发起 DNS 解析前快速拦截明显内网/回环/元数据域名）。 */
export function isBlockedPublicHostname(rawHost: string): boolean {
  const host = normalizeHostname(rawHost);
  if (!host) return true;
  if (BLOCKED_HOSTNAMES.has(host)) return true;
  if (host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) {
    return true;
  }
  if (net.isIP(host) !== 0) return isPrivateOrReservedIp(host);
  return false;
}

const defaultLookup: SsrfLookupFn = async (hostname: string) => {
  const records = await dns.promises.lookup(hostname, { all: true, verbatim: true });
  return records.map((record) => ({ address: record.address, family: record.family }));
};

type LookupCallback = (
  err: NodeJS.ErrnoException | null,
  address: string | dns.LookupAddress[],
  family?: number,
) => void;

/**
 * 构造建连级 SSRF 防护 lookup 回调：解析目标全部 A/AAAA 记录并逐条校验，
 * 任一记录落入私网/回环/元数据段即拒绝建连，彻底封堵 DNS Rebinding。
 */
function createSsrfSafeLookup(lookupFn: SsrfLookupFn = defaultLookup): http.AgentOptions['lookup'] {
  const safeLookup = (
    hostname: string,
    options: dns.LookupOptions | LookupCallback,
    callback?: LookupCallback,
  ): void => {
    const cb: LookupCallback | undefined = typeof options === 'function' ? options : callback;
    const allRequested = typeof options === 'object' && options !== null && options.all === true;
    if (!cb) return;

    const normalized = normalizeHostname(hostname);
    if (isBlockedPublicHostname(normalized)) {
      cb(
        new SsrfBlockedError(
          'target host is not allowed in public proxy mode',
        ) as NodeJS.ErrnoException,
        '',
      );
      return;
    }

    const ipVersion = net.isIP(normalized);
    if (ipVersion !== 0) {
      if (isPrivateOrReservedIp(normalized)) {
        cb(
          new SsrfBlockedError(
            'target IP is not allowed in public proxy mode',
          ) as NodeJS.ErrnoException,
          '',
        );
        return;
      }
      if (allRequested) {
        cb(null, [{ address: normalized, family: ipVersion }]);
      } else {
        cb(null, normalized, ipVersion);
      }
      return;
    }

    void lookupFn(normalized).then(
      (records) => {
        if (!records.length) {
          cb(
            new SsrfBlockedError('target host resolved to no addresses') as NodeJS.ErrnoException,
            '',
          );
          return;
        }
        for (const record of records) {
          if (isPrivateOrReservedIp(record.address)) {
            cb(
              new SsrfBlockedError(
                'target host resolved to a private or reserved IP address',
              ) as NodeJS.ErrnoException,
              '',
            );
            return;
          }
        }
        if (allRequested) {
          cb(null, records);
        } else {
          cb(null, records[0].address, records[0].family);
        }
      },
      (error: unknown) => {
        const err = error instanceof Error ? error : new Error(String(error));
        cb(err as NodeJS.ErrnoException, '');
      },
    );
  };
  return safeLookup as http.AgentOptions['lookup'];
}

export interface SsrfSafeFetchOptions {
  method: string;
  headers: Record<string, string>;
  body?: ReadableStream<Uint8Array> | null;
  signal?: AbortSignal;
  timeoutMs?: number;
  lookupFn?: SsrfLookupFn;
}

interface DecodedResponseStream {
  stream: Readable;
  destroy: (err?: Error) => void;
}

function createDecodedResponseStream(res: http.IncomingMessage): DecodedResponseStream {
  const encoding = (res.headers['content-encoding'] ?? '').trim().toLowerCase();
  const decoder =
    encoding === 'gzip' || encoding === 'x-gzip'
      ? zlib.createGunzip()
      : encoding === 'deflate'
        ? zlib.createInflate()
        : encoding === 'br'
          ? zlib.createBrotliDecompress()
          : null;

  if (!decoder) {
    return {
      stream: res,
      destroy: (err?: Error) => {
        if (!res.destroyed) res.destroy(err);
      },
    };
  }

  const failDecoder = (err: Error) => {
    if (!decoder.destroyed) decoder.destroy(err);
  };
  res.on('error', failDecoder);
  res.on('aborted', () => failDecoder(new Error('upstream response aborted')));
  res.on('close', () => {
    if (!res.complete && !decoder.destroyed && !decoder.writableEnded) {
      decoder.destroy(new Error('upstream response closed prematurely'));
    }
  });
  decoder.on('error', () => {
    if (!res.destroyed) res.destroy();
  });
  decoder.on('close', () => {
    if (!res.destroyed && !res.complete) res.destroy();
  });
  res.pipe(decoder);

  return {
    stream: decoder,
    destroy: (err?: Error) => {
      if (!decoder.destroyed) decoder.destroy(err);
      if (!res.destroyed) res.destroy(err);
    },
  };
}

function toWebHeaders(raw: http.IncomingHttpHeaders): Headers {
  const headers = new Headers();
  for (const [key, value] of Object.entries(raw)) {
    if (value === undefined) continue;
    if (Array.isArray(value)) {
      for (const item of value) headers.append(key, item);
    } else {
      headers.set(key, value);
    }
  }
  return headers;
}

/**
 * 在公网代理模式下执行防 DNS Rebinding 的上游 HTTP/HTTPS 请求：
 * - 不自动跟随 3xx（与 `fetch(..., { redirect: 'manual' })` 同口径）
 * - 支持 Web ReadableStream 流式请求体与流式 SSE / 二进制响应体
 * - 透明解压 gzip / deflate / br（与 Node fetch 行为一致）
 */
export function ssrfSafeFetch(targetUrl: string, options: SsrfSafeFetchOptions): Promise<Response> {
  const url = new URL(targetUrl);
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return Promise.reject(new SsrfBlockedError('only http and https protocols are allowed'));
  }
  if (url.username || url.password) {
    return Promise.reject(
      new SsrfBlockedError('URL credentials are not allowed in public proxy mode'),
    );
  }
  if (isBlockedPublicHostname(url.hostname)) {
    return Promise.reject(new SsrfBlockedError('target host is not allowed in public proxy mode'));
  }

  const transport = url.protocol === 'https:' ? https : http;
  const lookup = createSsrfSafeLookup(options.lookupFn);

  return new Promise<Response>((resolve, reject) => {
    let settled = false;
    const fail = (err: unknown) => {
      if (settled) return;
      settled = true;
      reject(err instanceof Error ? err : new Error(String(err)));
    };

    const req = transport.request(
      url,
      {
        method: options.method,
        headers: options.headers,
        lookup,
        ...(options.timeoutMs ? { timeout: options.timeoutMs } : {}),
      },
      (res) => {
        if (settled) {
          res.resume();
          return;
        }
        const status = res.statusCode ?? 502;
        const headers = toWebHeaders(res.headers);
        const isNullBody =
          status === 204 || status === 205 || status === 304 || options.method === 'HEAD';
        const decoded = isNullBody ? null : createDecodedResponseStream(res);
        if (isNullBody) {
          res.resume();
        }
        const destroyAll = (err?: Error) => {
          if (decoded) decoded.destroy(err);
          else if (!res.destroyed) res.destroy(err);
        };
        let response: Response;
        try {
          const bodyStream = decoded
            ? (Readable.toWeb(decoded.stream) as ReadableStream<Uint8Array>)
            : null;
          response = new Response(bodyStream, { status, headers });
        } catch (err) {
          destroyAll(err instanceof Error ? err : new Error(String(err)));
          req.destroy();
          fail(err);
          return;
        }
        settled = true;
        if (options.signal) {
          const onAbort = () =>
            destroyAll(new DOMException('The operation was aborted.', 'AbortError'));
          if (options.signal.aborted) {
            onAbort();
          } else {
            options.signal.addEventListener('abort', onAbort, { once: true });
            const cleanup = () => options.signal?.removeEventListener('abort', onAbort);
            res.once('close', cleanup);
            if (decoded && decoded.stream !== res) decoded.stream.once('close', cleanup);
          }
        }
        resolve(response);
      },
    );

    req.on('error', fail);
    req.on('timeout', () => {
      req.destroy(new Error('upstream request timed out'));
    });

    let uploadStream: Readable | null = null;
    if (options.signal) {
      const onAbort = () => {
        const abortErr = new DOMException('The operation was aborted.', 'AbortError');
        uploadStream?.destroy(abortErr);
        req.destroy(abortErr);
        fail(abortErr);
      };
      if (options.signal.aborted) {
        onAbort();
        return;
      }
      options.signal.addEventListener('abort', onAbort, { once: true });
      req.once('close', () => options.signal?.removeEventListener('abort', onAbort));
    }

    if (options.body && options.method !== 'GET' && options.method !== 'HEAD') {
      const nodeStream = Readable.fromWeb(
        options.body as unknown as import('node:stream/web').ReadableStream<Uint8Array>,
      );
      uploadStream = nodeStream;
      nodeStream.on('error', (err) => {
        req.destroy(err);
        fail(err);
      });
      nodeStream.pipe(req);
    } else {
      req.end();
    }
  });
}
