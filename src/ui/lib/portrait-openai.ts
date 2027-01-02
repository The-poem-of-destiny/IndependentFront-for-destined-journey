import { scheduleApiRequest } from '@engine/api/api-rpm-limiter';
import { sniffPluginIconFormat } from './plugin-icon';

interface PortraitRequest {
  baseUrl: string;
  apiKey: string;
  model: string;
  prompt: string;
  transparent?: boolean;
  image?: Blob;
  signal: AbortSignal;
}

// 上游响应和底层异常可能回显密钥，只允许这些本地文案传给界面。
class PortraitResponseError extends Error {}

export function imageBase(raw: string): string {
  const invalid = new Error('请填写 HTTPS 图像 API 基址，本机回环地址也可用 HTTP');
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw invalid;
  }
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (
    (url.protocol !== 'https:' && !(loopback && url.protocol === 'http:')) ||
    url.username ||
    url.password ||
    url.href.includes('?') ||
    url.href.includes('#')
  )
    throw invalid;
  if (url.pathname === '/') url.pathname = '/v1';
  return url.href.replace(/\/+$/, '');
}

async function editForm(image: Blob, fields: Record<string, string>): Promise<FormData> {
  const format = sniffPluginIconFormat(new Uint8Array(await image.slice(0, 12).arrayBuffer()));
  if (!format || format === 'gif') throw new Error('修图原图须为 PNG、JPEG 或 WebP');
  const form = new FormData();
  for (const [name, value] of Object.entries(fields)) form.set(name, value);
  // 不发送用户的本地文件名。交给浏览器设置 multipart 边界。
  form.set('image', image.slice(0, image.size, `image/${format}`), `portrait.${format}`);
  return form;
}

async function readPortrait(response: Response): Promise<Blob> {
  if (!response.ok) {
    const hint =
      response.status === 401 || response.status === 403
        ? '请检查密钥和模型权限'
        : response.status === 429
          ? '请检查额度或稍后重试'
          : '请检查接口、模型和提示词';
    void response.body?.cancel().catch(() => {});
    throw new PortraitResponseError(`图像 API 请求失败（HTTP ${response.status}），${hint}`);
  }
  // 只收内嵌图片，不跟随第三方返回的任意地址。包含 base64 的 JSON 也要限制大小。
  const invalid = new PortraitResponseError('图像 API 未返回有效图片，请确认接口支持 b64_json');
  if (!response.body) throw invalid;
  let remaining = 24 * 1024 * 1024;
  const limited = response.body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        remaining -= chunk.byteLength;
        if (remaining < 0) throw new PortraitResponseError('图像 API 响应过大');
        controller.enqueue(chunk);
      },
    }),
  );
  const raw = await new Response(limited).text();
  let bytes: Uint8Array<ArrayBuffer>;
  try {
    const encoded = JSON.parse(raw)?.data?.[0]?.b64_json;
    if (typeof encoded !== 'string') throw invalid;
    const binary = atob(encoded);
    bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  } catch {
    throw invalid;
  }
  const format = sniffPluginIconFormat(bytes);
  if (!format || format === 'gif') throw invalid;
  return new Blob([bytes], { type: `image/${format}` });
}

/** 开档立绘由玩家主动请求。直连指定的 Images API，不自动重发可能已计费的请求。 */
export async function generateOpenAIPortrait(options: PortraitRequest): Promise<Blob> {
  const { image, signal } = options;
  const abortError = () => new DOMException('已取消', 'AbortError');
  if (signal.aborted) throw abortError();
  const baseUrl = imageBase(options.baseUrl);
  const apiKey = options.apiKey.trim();
  const fields = { model: options.model.trim(), prompt: options.prompt.trim(), size: '1024x1536' };
  if (!apiKey || !fields.model) throw new Error('请填写图像 API 密钥和模型');
  if (!fields.prompt) throw new Error('请填写提示词');
  const headers = new Headers();
  if (!image) headers.set('Content-Type', 'application/json');
  // 只给已验证的 GPT Image 2.5 预设请求透明 PNG，兼容网关和修图请求沿用原参数。
  const transparent =
    options.transparent &&
    baseUrl === 'https://api.openai.com/v1' &&
    /^gpt-image-2\.5-(flare|sunburst)(-\d{4}-\d{2}-\d{2})?$/.test(fields.model);
  const body = image
    ? await editForm(image, fields)
    : JSON.stringify(
        transparent ? { ...fields, background: 'transparent', output_format: 'png' } : fields,
      );
  const endpoint = `${baseUrl}/images/${image ? 'edits' : 'generations'}`;
  return scheduleApiRequest({ baseUrl, apiKey, label: '立绘图像 API' }, signal, async () => {
    if (signal.aborted) throw abortError();
    const controller = new AbortController();
    const cancel = () => controller.abort();
    signal.addEventListener('abort', cancel, { once: true });
    const timeout = setTimeout(cancel, 240_000);
    try {
      headers.set('Authorization', `Bearer ${apiKey}`);
      const response = await fetch(endpoint, {
        method: 'POST',
        headers,
        body,
        signal: controller.signal,
        redirect: 'error',
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
      });
      const result = await readPortrait(response);
      if (controller.signal.aborted) throw abortError();
      return result;
    } catch (error) {
      if (signal.aborted) throw abortError();
      if (controller.signal.aborted) throw new Error('图像 API 请求超时，请先确认计费情况');
      if (error instanceof PortraitResponseError) throw error;
      throw new Error('无法连接图像 API，请检查网络、基址和跨域权限（CORS）');
    } finally {
      clearTimeout(timeout);
      signal.removeEventListener('abort', cancel);
    }
  });
}
