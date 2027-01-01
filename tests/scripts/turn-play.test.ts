// @vitest-environment node
import { createServer, request } from 'node:http';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { localCardOnly } from '../../scripts/turn-lab/play-content.mjs';

// Windows 受限账户不能创建链接。只替换链接解析结果，其余文件仍走真实路径。
vi.mock('node:fs/promises', async (load) => {
  const fs = await load<typeof import('node:fs/promises')>();
  return {
    ...fs,
    realpath: (file: string) =>
      file.endsWith('bloodlines.json') ? join(__dirname, 'outside.json') : fs.realpath(file),
  };
});

describe('本机原卡开发入口', () => {
  const root = realpathSync(mkdtempSync(join(__dirname, '.play-')));
  const data = join(root, 'data');
  const files = [
    'content/catalog',
    'content/characters',
    'content/image-dialects',
    'content/map-pack',
    'content/random-events',
    'content/remote-assets',
    'content/novel-backgrounds',
    'worldbooks/system_core',
    'worldbooks/character',
    'defaults/agent-config',
    'defaults/beautifier-rules',
    'defaults/map-marker-presets',
    'defaults/turn-presets',
  ];
  const handle = localCardOnly(data, 5173);
  const server = createServer((req, res) => {
    handle(req, res, () => res.writeHead(404).end());
  });
  let port: number;

  beforeAll(async () => {
    for (const dir of ['content', 'defaults', 'worldbooks']) {
      mkdirSync(join(data, dir), { recursive: true });
    }
    for (const file of [...files, 'defaults/not-public']) {
      writeFileSync(join(data, file + '.json'), JSON.stringify({ file }));
    }
    mkdirSync(join(data, 'content/novel-backgrounds'));
    writeFileSync(join(data, 'content/novel-backgrounds/test-room.webp'), 'RIFF');
    writeFileSync(join(data, 'content/novel-backgrounds/not_allowed.webp'), 'hidden');
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('未分配测试端口');
    port = address.port;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    rmSync(root, { recursive: true, force: true });
  });

  function get(path: string, method = 'GET', headers = {}) {
    return new Promise<{ status: number; body: string; cache?: string; type?: string }>(
      (resolve, reject) => {
        request(
          {
            host: '127.0.0.1',
            port,
            path,
            method,
            headers: { host: 'localhost:5173', ...headers },
          },
          (res) => {
            let body = '';
            res.setEncoding('utf8').on('data', (data) => {
              body += data;
            });
            res.on('end', () =>
              resolve({
                status: res.statusCode!,
                body,
                cache: res.headers['cache-control'],
                type: res.headers['content-type'],
              }),
            );
          },
        )
          .on('error', reject)
          .end();
      },
    );
  }

  it('向导、原卡预设和大纲只读同一套明确列出的 JSON', async () => {
    for (const file of files) {
      const response = await get('/data/' + file + '.json?v=1');
      expect(response).toEqual({
        status: 200,
        body: JSON.stringify({ file }),
        cache: 'no-store',
        type: 'application/json; charset=utf-8',
      });
    }
  });

  it('仅本机原卡模式下同源读取合法名称的 WebP', async () => {
    const path = '/data/content/novel-backgrounds/';
    expect(await get(path + 'test-room.webp')).toEqual({
      status: 200,
      body: 'RIFF',
      type: 'image/webp',
      cache: 'no-store',
    });
    expect((await get(path + 'test-room.webp', 'POST')).status).toBe(405);
    expect(
      (await get(path + 'test-room.webp', 'GET', { origin: 'https://example.invalid' })).status,
    ).toBe(403);
    for (const file of [
      'not_allowed.webp',
      '../catalog.json',
      '%2e%2e%2fcatalog.json',
      'test-room.png',
      'extra/test-room.webp',
    ]) {
      expect((await get(path + file)).status).toBe(404);
    }
  });

  it('禁止写入、跨源和越界文件，缺少指定文件时不回退占位', async () => {
    const url = '/data/content/catalog.json';
    expect((await get(url, 'PUT')).status).toBe(405);
    expect((await get(url, 'GET', { origin: 'https://example.invalid' })).status).toBe(403);
    expect((await get(url, 'GET', { host: 'example.invalid' })).status).toBe(403);
    expect((await get('/data/defaults/not-public.json')).status).toBe(404);
    expect((await get('/data/content/../defaults/not-public.json')).status).toBe(404);
    expect((await get('/data/content/locations.json')).status).toBe(404);
  });

  it('拒绝将目录链接到只读根之外', async () => {
    expect((await get('/data/content/bloodlines.json')).status).toBe(403);
  });

  it('turn:lab 构建目标支持顶层 await 并放行插件 WASM 的 MIME 与 CSP', () => {
    const labSource = readFileSync(resolve('scripts/turn-lab/lab.mjs'), 'utf8');
    expect(labSource).toContain("target: 'esnext'");
    expect(labSource).toContain("'application/wasm'");
    expect(labSource).toContain("'wasm-unsafe-eval'");
    expect(labSource).toContain("connect-src 'self'");
  });
});
