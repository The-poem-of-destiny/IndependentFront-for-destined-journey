import type { Context } from 'hono';
import {
  isBlockedPublicHostname,
  normalizeHostname,
  SsrfBlockedError,
  ssrfSafeFetch,
  type SsrfLookupFn,
} from '../security/ssrf-guard';

/** 公网部署模式下绑定到单次请求的转发策略（由 `server/app.ts` 按请求注入，并发隔离）。 */
export interface ProxyForwardPolicy {
  publicDeployMode: boolean;
  upstreamTimeoutMs?: number;
  lookupFn?: SsrfLookupFn;
}

const requestPolicies = new WeakMap<Request, ProxyForwardPolicy>();

/** 为单次请求绑定转发安全策略（WeakMap 随 Request GC 自动释放）。 */
export function bindProxyForwardPolicy(req: Request, policy: ProxyForwardPolicy): void {
  requestPolicies.set(req, policy);
}

/**
 * 透传时剥离的 hop-by-hop / 分块响应头。
 * PR #4 踩过坑：上游的 transfer-encoding/content-length 会与 BFF 自身分块冲突，必须剥掉。
 */
const STRIP_RESP_HEADERS = new Set([
  'transfer-encoding',
  'content-length',
  // Node fetch transparently decompresses gzip/deflate/br but keeps this
  // upstream header. Forwarding it makes the browser decode plain bytes again.
  'content-encoding',
  'connection',
  'keep-alive',
]);

/**
 * 🔒 P1-03 SSRF 黑名单 —— 云厂商元数据端点，可泄露实例凭据（IMDSv1 尤其危险）。
 *
 * 不拒绝 localhost / 私有 IP：本地 LLM（ollama:11434 等）需要它们。这是同源 BFF
 * （key 前端持有，非多租户云服务），且模型 XSS 已修（P1-01），不存在
 * 「同源攻击代码读代理响应」的组合链。若将来上云多租户，需改为 DNS 解析后
 * 逐 IP 校验私有/loopback/link-local 段，并在解析后二次校验防 DNS rebinding。
 */
const SSRF_BLOCKLIST = new Set([
  '169.254.169.254', // AWS / GCP / Azure IMDS（IPv4）
  'fd00:ec2::254', // AWS IMDS（IPv6）
  '::ffff:169.254.169.254', // IMDS 的 IPv4-mapped IPv6 形态（点分）
  '::ffff:a9fe:a9fe', // IMDS 的 IPv4-mapped IPv6 形态（hex，Node URL 规范化的样子）
  'metadata.google.internal',
  'metadata.azure.com',
]);

/**
 * 自定义请求头的**服务端**验单（安全边界：不 import 前端代码，前端自证作废）。
 *
 * 前端把源级 `headerOverrides` 打成 `X-Custom-Headers`（percent-encoded JSON）发进来；
 * 这里解析后并入上游请求。**任何受保护头名一律丢弃** —— 鉴权头由各协议的 key 生成、
 * `X-Target-*` 是 BFF 路由控制头，允许自定义等于开了一条注入通道。
 * （引擎侧 `src/core/api/header-overrides.ts` 是同一份口径的用户面；两处都要改。）
 */
const PROTECTED_REQUEST_HEADERS = new Set([
  'authorization',
  'api-key',
  'x-api-key',
  'x-goog-api-key',
  'anthropic-version',
  'anthropic-beta',
  'anthropic-dangerous-direct-browser-access',
  'content-type',
  'content-length',
  'host',
  'accept',
  'accept-encoding',
  'connection',
  'transfer-encoding',
  'x-target-base-url',
  'x-model-id',
  'x-llm-stream',
  'x-custom-headers',
  'x-poem-auth',
]);

const HEADER_NAME_PATTERN = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;
const CONTROL_CHAR_PATTERN = /[\u0000-\u001f\u007f]/;

/** 解析 `X-Custom-Headers` 载荷；任何非法/受保护项**静默丢弃**（不阻断请求）。 */
function collectCustomHeaders(raw: string | undefined): Record<string, string> {
  if (!raw) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(decodeURIComponent(raw));
  } catch {
    return {};
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
  const output: Record<string, string> = {};
  for (const [name, value] of Object.entries(parsed as Record<string, unknown>)) {
    if (typeof value !== 'string') continue;
    if (!HEADER_NAME_PATTERN.test(name)) continue;
    if (PROTECTED_REQUEST_HEADERS.has(name.toLowerCase())) continue;
    if (CONTROL_CHAR_PATTERN.test(value)) continue;
    output[name] = value;
  }
  return output;
}

/** 黑名单判定（F11 归一化版本；本地单租户模式只拦云元数据端点） */
function isBlocked(llmTargetHost: string): boolean {
  return SSRF_BLOCKLIST.has(normalizeHostname(llmTargetHost));
}

export function stripHopHeaders(src: Headers): Record<string, string> {
  const out: Record<string, string> = {};
  src.forEach((v, k) => {
    if (!STRIP_RESP_HEADERS.has(k.toLowerCase())) out[k] = v;
  });
  return out;
}

/**
 * 透传到上游 OpenAI 兼容端点 —— 无状态转发器（透传模式，见方案 §4.1）。
 *
 * - baseUrl 取自 `X-Target-Base-URL` header（key 仍前端持有，SillyTavern 模式）
 * - `Authorization` / `api-key`(Azure 风格) 透传给上游
 * - body 与 SSE 流管道转发，不缓冲（支持 stream:true）
 */
export async function forward(c: Context, suffix: string): Promise<Response> {
  const baseRaw = c.req.header('X-Target-Base-URL');
  const trimmed = baseRaw?.trim();
  if (!trimmed) {
    return c.json({ error: "missing 'X-Target-Base-URL' header" }, 400);
  }
  if (!/^https?:\/\//i.test(trimmed)) {
    return c.json({ error: 'invalid X-Target-Base-URL (must start with http/https)' }, 400);
  }

  // 🔒 SEC-09（2026-08-09 审查实测）：base 必须先规范化掉 query 与 fragment，再拼 suffix。
  //
  // 上游 URL 是 `${base}${suffix}` 的**字符串直接相加**，而各路由（尤其 image.ts 的 comfy
  // 三条）依赖「suffix 由服务端决定」来限定上游路径。这个依赖此前不成立：base 末尾放一个
  // `#`，整段 suffix 就落进 fragment、永远不会发给服务端 ——
  //   base   = http://127.0.0.1:5173/data/C:/Users/x/.ssh/id_rsa#
  //   suffix = /view?filename=x
  //   → pathname = /data/C:/Users/x/.ssh/id_rsa，hostname 仍是 127.0.0.1（黑名单只查这个）
  // 于是 BFF 从「只能打上游 API 的固定几条路径」变成任意主机 + 任意路径的取回器。
  //
  // 这里**规范化而不是拒绝**：能走到这一步的 base 本来就带不了合法的 query/fragment
  // （拼上 suffix 之后必然是垃圾 URL），剃掉它们不会弄坏任何一次真实调用。
  // 用 `parsed.href` 而不是 `origin + pathname` —— 后者会丢掉 userinfo。
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return c.json({ error: 'invalid X-Target-Base-URL (unparsable)' }, 400);
  }
  parsed.search = '';
  parsed.hash = '';
  const base = parsed.href.replace(/\/+$/, '');

  const policy = requestPolicies.get(c.req.raw);
  const publicDeployMode = policy?.publicDeployMode === true;

  if (publicDeployMode) {
    if (parsed.username || parsed.password) {
      return c.json(
        { ok: false, code: 'INVALID_TARGET_URL', error: 'target URL must not contain credentials' },
        400,
      );
    }
    if (isBlocked(parsed.hostname) || isBlockedPublicHostname(parsed.hostname)) {
      return c.json(
        {
          ok: false,
          code: 'SSRF_BLOCKED',
          error: 'target host is not allowed in public proxy mode',
        },
        403,
      );
    }
  } else if (isBlocked(parsed.hostname)) {
    // 🔒 P1-03 SSRF 防护：本地同源模式拒绝云元数据端点（见 SSRF_BLOCKLIST 注释）
    return c.json({ error: 'blocked target by SSRF protection' }, 403);
  }

  const headers: Record<string, string> = {
    'Content-Type': c.req.header('Content-Type') || 'application/json',
    Accept: c.req.header('Accept') || 'application/json',
  };
  const auth = c.req.header('Authorization');
  if (auth) headers['Authorization'] = auth;
  const apiKey = c.req.header('api-key'); // Azure 风格
  if (apiKey) headers['api-key'] = apiKey;
  const googleApiKey = c.req.header('x-goog-api-key');
  if (googleApiKey) headers['x-goog-api-key'] = googleApiKey;
  const anthropicApiKey = c.req.header('x-api-key');
  if (anthropicApiKey) headers['x-api-key'] = anthropicApiKey;
  const anthropicVersion = c.req.header('anthropic-version');
  if (anthropicVersion) headers['anthropic-version'] = anthropicVersion;
  const anthropicBeta = c.req.header('anthropic-beta');
  if (anthropicBeta) headers['anthropic-beta'] = anthropicBeta;
  // 源级自定义请求头：受保护头名已在 collectCustomHeaders 内剔除，不会覆盖上面的鉴权/控制头。
  Object.assign(headers, collectCustomHeaders(c.req.header('X-Custom-Headers')));

  let upstream: Response;
  try {
    const reqBody = c.req.raw.body;
    const streaming = !!reqBody && c.req.method !== 'GET' && c.req.method !== 'HEAD';
    // F11：默认拒绝上游 3xx。fetch 的 redirect:'follow' 会在无策略复核的情况下跟去
    // 任意 Location —— 黑名单只在初始目的地验过一次，跟随后的目标可绕过 SSRF 防护。
    // 明确要求 final provider base URL 本身，而不是透传一个会引走请求的 3xx。
    if (publicDeployMode) {
      upstream = await ssrfSafeFetch(`${base}${suffix}`, {
        method: c.req.method,
        headers,
        body: streaming ? reqBody : null,
        signal: c.req.raw.signal,
        timeoutMs: policy?.upstreamTimeoutMs,
        lookupFn: policy?.lookupFn,
      });
    } else {
      upstream = await fetch(`${base}${suffix}`, {
        method: c.req.method,
        headers,
        redirect: 'manual',
        signal: c.req.raw.signal,
        ...(streaming ? { body: reqBody, duplex: 'half' as const } : {}),
      });
    }
  } catch (e) {
    if (e instanceof SsrfBlockedError) {
      return c.json(
        {
          ok: false,
          code: 'SSRF_BLOCKED',
          error: 'target host is not allowed in public proxy mode',
        },
        403,
      );
    }
    // undici 的 fetch 失败时抛 TypeError("fetch failed")，真因（ECONNRESET /
    // ENOTFOUND / ETIMEDOUT / 证书错 等）在 e.cause 里。只读 .message 会丢掉
    // 这层关键信息，把 cause.code / cause.message 拼进去回给前端 + 打 server 日志。
    const err = e as { message?: string; cause?: { code?: string; message?: string } };
    const cause = err?.cause;
    const detail = cause ? (cause.code ?? cause.message ?? String(cause)) : '';
    const reason = detail
      ? `${err?.message ?? 'fetch error'}: ${detail}`
      : (err?.message ?? String(e));
    // 公网模式日志仅记录目标 host 与错误码，绝不记录路径查询或凭据。
    console.error('[proxy] upstream fetch failed:', {
      targetHost: parsed.host,
      ...(publicDeployMode ? {} : { target: `${base}${suffix}` }),
      method: c.req.method,
      message: err?.message,
      cause: cause ? { code: cause.code, message: cause.message } : undefined,
    });
    return c.json({ error: `upstream unreachable: ${reason}` }, 502);
  }

  // F11：manual 模式下 3xx 不外发。透传给客户端一个会自带的 302/307，客户端 fetch
  // 仍会跟随 —— 等于绕过本端策略。改为显式策略错误，提示用户直接在
  // X-Target-Base-URL 配置最终地址。
  if (upstream.status >= 300 && upstream.status < 400) {
    await upstream.body?.cancel().catch(() => {});
    return c.json(
      {
        error: `upstream redirect (${upstream.status}) rejected by proxy redirect policy; configure the final base URL directly`,
      },
      502,
    );
  }

  const respHeaders = stripHopHeaders(upstream.headers);
  if (publicDeployMode) {
    // 禁止 Nginx 等反向代理对流式 SSE 做缓冲
    respHeaders['X-Accel-Buffering'] = 'no';
  }

  // 上游 body（ReadableStream）直接管道转发，SSE 不缓冲
  return new Response(upstream.body, {
    status: upstream.status,
    headers: respHeaders,
  });
}
