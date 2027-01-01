import { afterEach, describe, expect, it, vi } from 'vitest';
import { createWorkshopImageCache, workshopImageUrls } from '@ui/lib/workshop-card-images';

const origin = 'https://pictures.example.org';
const url = origin + '/avatar.png';
const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
const response = () => new Response(png, { headers: { 'Content-Type': 'image/png' } });

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('工坊卡片的静态图片清单', () => {
  it('按模板顺序识别背景、图片和脚本中的固定地址并去重', () => {
    const template = `
      <style>.a {background: url('${url}')} .b {background-image: url(${origin}/B.webp)}</style>
      <img class="c" src="${origin}/c.gif"><img src=${origin}/d.jpg/>
      <script>const imageURL='${origin}/e.JPEG'; const faces=["${url}", "${origin}/f.png"];</script>
    `;
    expect(workshopImageUrls(template)).toEqual(
      ['avatar.png', 'B.webp', 'c.gif', 'd.jpg', 'e.JPEG', 'f.png'].map(
        (path) => origin + '/' + path,
      ),
    );
  });

  it('脚本里的图片映射只登记固定值，跳过旧地址键和动态值', () => {
    const template = `<script>const aliases={
      '${origin}/old.avif':'${origin}/new.avif',
      "${origin}/old.webp": "${origin}/new.webp",
      '${origin}/old.png': \`${origin}/new.png\`,
      fallback: "${origin}/fallback.AVIF" + suffix,
      cover: \`${origin}/\${name}.avif\`
    };</script>`;
    expect(workshopImageUrls(template)).toEqual(
      ['new.avif', 'new.webp', 'new.png'].map((path) => origin + '/' + path),
    );
  });

  it('文本、链接、远端脚本、宏和动态拼接都不触发图片请求', () => {
    expect(
      workshopImageUrls(`
      ${url} <a href="${url}">图片</a><script src="${url}"></script>
      <img src="${origin}/$1.png"><img src="${origin}/{{mood}}.png">
      <img src="${origin}/%24%7Bmood%7D.png?key=1"><img data-src="${url}">
      <style>.a { background:url("${url}?v=1"); } .b { background:url(${origin}/x.svg); }</style>
      <script>
      const a = "${url}" + extra;
      const b = prefix + "${url}";
      const c = "${origin}/" + name + ".png";
      const d = \`${origin}/\${name}.png\`;
      </script>
    `),
    ).toEqual([]);
  });

  it('只接收外站标准 HTTPS 地址，每份模板最多 48 张', async () => {
    vi.stubGlobal('location', new URL('https://game.example.org'));
    const request = vi.fn();
    vi.stubGlobal('fetch', request);
    const cache = createWorkshopImageCache();
    for (const host of [
      'http://images.example.org',
      'https://localhost',
      'https://abc.localhost',
      'https://127.0.0.1',
      'https://[::1]',
      'https://10.0.0.1',
      'https://router.local',
      'https://internal',
      'https://game.example.org',
      'https://abc:pass@pictures.example.org',
      'https://pictures.example.org:8443',
    ]) {
      const source = host + '/x.png';
      expect(workshopImageUrls(`<img src="${source}">`)).toEqual([]);
      expect(await cache.load(source, new AbortController().signal)).toBeUndefined();
    }
    expect(request).not.toHaveBeenCalled();
    const style = Array.from({ length: 64 }, (_, i) => `url(${origin}/${i}.png)`).join(' ');
    expect(workshopImageUrls(style)).toHaveLength(48);
  });
});

function fakeCanvas() {
  const close = vi.fn();
  const drawImage = vi.fn();
  const decode = vi.fn(async () => ({ width: 1280, height: 960, close }));
  vi.stubGlobal('createImageBitmap', decode);
  const encoded = new Blob([png, 'canvas'], { type: 'image/png' });
  vi.stubGlobal(
    'OffscreenCanvas',
    class {
      getContext() {
        return { drawImage };
      }
      async convertToBlob() {
        return encoded;
      }
    },
  );
  return { close, drawImage, decode, encoded };
}

describe('工坊卡片的会话图片缓存', () => {
  it('固定下载不由帧选址，取用某档才解码，页面撤销后不再处理等待中的图', async () => {
    const { decode, encoded } = fakeCanvas();
    const request = vi.fn(async () => response());
    vi.stubGlobal('fetch', request);
    const cache = createWorkshopImageCache();
    const controller = new AbortController();
    const other = origin + '/second.png';
    const a = cache.load(url, controller.signal, 'on-demand');
    const b = cache.load(other, controller.signal, 'on-demand');
    await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(2));
    cache.decodePage(origin + '/outside.png');
    expect(decode).not.toHaveBeenCalled();
    cache.decodePage(other);
    cache.decodePage(other);
    expect(await b).toBe(encoded);
    expect(decode).toHaveBeenCalledOnce();
    controller.abort();
    expect(await a).toBeUndefined();
    cache.decodePage(url);
    expect(request).toHaveBeenCalledTimes(2);
    expect(decode).toHaveBeenCalledOnce();
    cache.dispose();
  });
  it('解码请求早于下载完成时同样交付，后来的等待者共享结果', async () => {
    const { decode, encoded } = fakeCanvas();
    const request = vi.fn(async () => response());
    vi.stubGlobal('fetch', request);
    const cache = createWorkshopImageCache();
    const { signal } = new AbortController();
    const a = cache.load(url, signal, 'on-demand');
    cache.decodePage(url);
    const b = cache.load(url, signal, 'on-demand');
    expect(await Promise.all([a, b])).toEqual([encoded, encoded]);
    expect(decode).toHaveBeenCalledOnce();
    expect(request).toHaveBeenCalledOnce();
    cache.dispose();
  });
  it('同图多个使用者共享直连和等比重编码，离开一张卡不影响其余卡', async () => {
    const { close, drawImage, decode, encoded } = fakeCanvas();
    const request = vi.fn(async () => response());
    vi.stubGlobal('fetch', request);
    const cache = createWorkshopImageCache();
    const first = new AbortController();
    const second = new AbortController();
    const a = cache.load(url, first.signal);
    const b = cache.load(url, second.signal);
    first.abort();
    expect(await a).toBeUndefined();
    expect(await b).toBe(encoded);
    expect(await cache.load(url, second.signal)).toBe(encoded);
    expect(request).toHaveBeenCalledOnce();
    expect(request).toHaveBeenCalledWith(
      url,
      expect.objectContaining({
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        redirect: 'error',
      }),
    );
    expect(decode).toHaveBeenCalledOnce();
    expect(drawImage).toHaveBeenCalledWith(expect.anything(), 0, 0, 1280, 960, 0, 0, 512, 384);
    expect(close).toHaveBeenCalledOnce();
    cache.dispose();
    expect(await cache.load(url, second.signal)).toBeUndefined();
  });

  it('已授权页面单独按 12 MiB 和 2048 缩图，普通卡不能复用其任务或缓存', async () => {
    const { decode, drawImage, encoded, close } = fakeCanvas();
    decode.mockResolvedValue({ width: 4096, height: 3072, close });
    const request = vi.fn(
      async (input: string) =>
        new Response(png, {
          headers: { 'Content-Length': String(12 * 1024 * 1024 + (input === url ? 0 : 1)) },
        }),
    );
    vi.stubGlobal('fetch', request);
    const cache = createWorkshopImageCache();
    const { signal } = new AbortController();
    const page = cache.load(url, signal, true);
    expect(await cache.load(url, signal)).toBeUndefined();
    expect(await page).toBe(encoded);
    expect(await cache.load(url, signal, true)).toBe(encoded);
    expect(await cache.load(url, signal)).toBeUndefined();
    expect(await cache.load(origin + '/big.png', signal, true)).toBeUndefined();
    expect(request).toHaveBeenCalledTimes(4);
    expect(decode).toHaveBeenCalledOnce();
    expect(drawImage).toHaveBeenCalledWith(expect.anything(), 0, 0, 4096, 3072, 0, 0, 2048, 1536);
    cache.dispose();
  });

  it('页面图按头部尺寸在解码时限制长边，竖图保持比例，小图不放大', async () => {
    const { decode } = fakeCanvas();
    const cache = createWorkshopImageCache();
    const { signal } = new AbortController();
    const webp = (chunk: string) => {
      const bytes = new Uint8Array(30);
      bytes.set(new TextEncoder().encode('RIFF\0\0\0\0WEBP' + chunk));
      return new DataView(bytes.buffer);
    };
    const extended = webp('VP8X');
    extended.setUint32(24, 8192 - 1, true);
    extended.setUint16(27, 4096 - 1, true);
    const lossy = webp('VP8 ');
    lossy.setUint16(26, 1024, true);
    lossy.setUint16(28, 4096, true);
    const lossless = webp('VP8L');
    lossless.setUint32(21, (8192 - 1) | ((2048 - 1) << 14), true);
    const small = new DataView(new ArrayBuffer(24));
    new Uint8Array(small.buffer).set(png);
    small.setUint32(16, 300);
    small.setUint32(20, 200);
    const large = new DataView(small.buffer.slice(0));
    large.setUint32(20, 3072);
    const headers = [extended, lossy, lossless, small, large];
    for (const [index, header] of headers.entries()) {
      vi.stubGlobal('fetch', async () => new Response(header.buffer));
      await cache.load(origin + '/' + index + (index < 3 ? '.webp' : '.png'), signal, true);
    }
    expect(decode.mock.calls.map((args: unknown[]) => args[1])).toEqual([
      { resizeWidth: 2048 },
      { resizeHeight: 2048 },
      { resizeWidth: 2048 },
      undefined,
      { resizeHeight: 2048 },
    ]);
    cache.dispose();
  });

  it('页面 PNG 和 WebP 在解码前限制原始像素数，边界值可载入，普通卡仍按原策略', async () => {
    const { decode, encoded } = fakeCanvas();
    const cache = createWorkshopImageCache();
    const { signal } = new AbortController();
    const source = new Uint8Array(30);
    const view = new DataView(source.buffer);
    vi.stubGlobal('fetch', async () => new Response(source));
    source.set(png);
    view.setUint32(16, 16384);
    view.setUint32(20, 8192);
    expect(await cache.load(url, signal, true)).toBe(encoded);
    view.setUint32(20, 8193);
    const large = origin + '/large.png';
    expect(await cache.load(large, signal, true)).toBeUndefined();
    source.set(new TextEncoder().encode('RIFF\0\0\0\0WEBPVP8X'));
    view.setUint32(24, 16384 - 1, true);
    view.setUint16(27, 8193 - 1, true);
    expect(await cache.load(origin + '/large.webp', signal, true)).toBeUndefined();
    expect(decode).toHaveBeenCalledOnce();
    expect(await cache.load(origin + '/large.webp', signal)).toBe(encoded);
    expect(decode).toHaveBeenCalledTimes(2);
    cache.dispose();
  });

  it('页面图下载和解码串行，普通卡可使用其余并发，撤权后丢弃解码结果', async () => {
    const { decode, encoded, close } = fakeCanvas();
    let finish!: () => void;
    decode.mockImplementationOnce(async () => {
      await new Promise<void>((resolve) => {
        finish = resolve;
      });
      return { width: 2048, height: 1024, close };
    });
    const request = vi.fn(async () => response());
    vi.stubGlobal('fetch', request);
    const cache = createWorkshopImageCache();
    const first = new AbortController();
    const { signal } = new AbortController();
    const a = cache.load(url, first.signal, true);
    const b = cache.load(origin + '/other.png', signal, true);
    expect(request).toHaveBeenCalledOnce();
    await vi.waitFor(() => expect(decode).toHaveBeenCalledOnce());
    first.abort();
    expect(await a).toBeUndefined();
    expect(await cache.load(url, signal)).toBe(encoded);
    expect(request).toHaveBeenCalledTimes(2);
    finish();
    expect(await b).toBe(encoded);
    expect(await cache.load(url, signal, true)).toBe(encoded);
    expect(request).toHaveBeenCalledTimes(4);
    expect(close).toHaveBeenCalledTimes(4);
    cache.dispose();
  });

  it('用文件头识别 AVIF，再交给浏览器解码和重编码，拒绝伪装或截断的文件头', async () => {
    const { decode, encoded } = fakeCanvas();
    const cache = createWorkshopImageCache();
    const { signal } = new AbortController();
    let index = 0;
    function load(header: string) {
      vi.stubGlobal(
        'fetch',
        async () => new Response(header, { headers: { 'Content-Type': 'image/avif' } }),
      );
      return cache.load(origin + '/' + index++ + '.avif', signal);
    }
    expect(await load('\0\0\0\x14ftypisom\0\0\0\0mp42avif')).toBeUndefined();
    expect(await load('\0\0\0\x14ftypavif')).toBeUndefined();
    expect(await load('\0\0\0\x14ftypavif\0\0\0\0mif1')).toBe(encoded);
    expect(await load('\0\0\0\x14ftypmif1\0\0\0\0avif')).toBe(encoded);
    expect(decode).toHaveBeenCalledTimes(2);
    expect(decode).toHaveBeenCalledWith(expect.objectContaining({ type: 'image/avif' }));
    cache.dispose();
  });

  it('不转发代理，拒绝伪装图片、超大响应和解码失败，允许下次重试', async () => {
    const { decode, encoded } = fakeCanvas();
    decode.mockRejectedValueOnce(new Error('截断'));
    const request = vi
      .fn(async () => response())
      .mockRejectedValueOnce(new TypeError('跨域'))
      .mockResolvedValueOnce(new Response('<svg/>', { headers: { 'Content-Type': 'image/png' } }))
      .mockResolvedValueOnce(new Response(png, { headers: { 'Content-Length': '99999999' } }));
    vi.stubGlobal('fetch', request);
    const cache = createWorkshopImageCache();
    const { signal } = new AbortController();
    for (let i = 0; i < 4; i++) expect(await cache.load(url, signal)).toBeUndefined();
    expect(await cache.load(url, signal)).toBe(encoded);
    expect(request).toHaveBeenCalledTimes(5);
    expect(decode).toHaveBeenCalledTimes(2);
  });

  it('按重编码后的字节计费，超额先逐出最久未使用的图片', async () => {
    const { encoded } = fakeCanvas();
    // 让替身报出大图尺寸，不必真的申请 16 MiB。
    Object.defineProperty(encoded, 'size', { value: 8 * 1024 * 1024 });
    const request = vi.fn(async () => response());
    vi.stubGlobal('fetch', request);
    const cache = createWorkshopImageCache();
    const { signal } = new AbortController();
    for (const name of ['a', 'b', 'a', 'c', 'a', 'b']) {
      expect(await cache.load(origin + '/' + name + '.webp', signal, name === 'a')).toBe(encoded);
    }
    expect(request).toHaveBeenCalledTimes(4);
    expect(request).toHaveBeenLastCalledWith(origin + '/b.webp', expect.anything());
  });

  it('限制并发，最后一张卡离开时取消任务，切档时排队和在途请求都停止', async () => {
    const signals: AbortSignal[] = [];
    vi.stubGlobal(
      'fetch',
      (_url: string, { signal }: RequestInit) =>
        new Promise((_, reject) => {
          signals.push(signal!);
          signal!.addEventListener('abort', () => reject(new Error('结束')));
        }),
    );
    const cache = createWorkshopImageCache();
    const users = Array.from({ length: 9 }, () => new AbortController());
    const tasks = users.map((user, i) => cache.load(origin + '/' + i + '.png', user.signal, i < 2));
    expect(signals.length).toBeGreaterThan(0);
    expect(signals).toHaveLength(4);
    const count = signals.length;
    users[0].abort();
    expect(await tasks[0]).toBeUndefined();
    expect(signals[0].aborted).toBe(true);
    await vi.waitFor(() => expect(signals).toHaveLength(count + 1));
    cache.dispose();
    expect(await Promise.all(tasks)).toEqual(users.map(() => undefined));
    expect(signals.every((s) => s.aborted)).toBe(true);
    expect(signals).toHaveLength(count + 1);
  });
});
