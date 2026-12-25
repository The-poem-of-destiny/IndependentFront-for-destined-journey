import { createServer } from 'node:http';
import { resolve } from 'node:path';
import { build, createServer as viteServer } from 'vite';
import vue from '@vitejs/plugin-vue';
import { pinnedCard } from './plugin.mjs';
import { verify } from './verify.mjs';

const config = {
  configFile: false,
  envFile: false,
  publicDir: false,
  resolve: { alias: { '@engine': resolve('src/core'), '@ui': resolve('src/ui') } },
  plugins: [vue(), pinnedCard({ lab: true })],
};
if (process.argv.includes('--verify')) {
  const vite = await viteServer({
    ...config,
    server: { middlewareMode: true, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  });
  try {
    const { referenceRules } = await vite.ssrLoadModule('/scripts/turn-lab/adapter.mjs');
    const engine = await vite.ssrLoadModule('/src/core/turn/replay.ts');
    const { assemblePrompt } = await vite.ssrLoadModule('/src/core/turn/prompt/index.ts');
    await verify({ ...engine, assemblePrompt }, referenceRules, process.argv.includes('--export'));
  } finally {
    await vite.close();
  }
} else {
  // 只向本机暴露本次回放所需的三份内存文件，禁止读出任意工作区路径。
  const bundle = await build({
    ...config,
    build: {
      target: 'esnext',
      write: false,
      rollupOptions: {
        input: resolve('scripts/turn-lab/main.mjs'),
        output: { entryFileNames: 'app.js', assetFileNames: '[name][extname]' },
      },
      cssCodeSplit: false,
    },
  });
  const assets = new Map(
    bundle.output.map((item) => [
      '/' + item.fileName,
      item.type === 'chunk' ? item.code : item.source,
    ]),
  );
  assets.set(
    '/',
    '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>命定之诗 · 离线回放</title><link rel="stylesheet" href="/style.css"><div id="app"></div><script type="module" src="/app.js"></script></html>',
  );
  const port = Number(process.env.POD_LAB_PORT || 18436);
  const server = createServer((req, res) => {
    const path = req.url;
    if (req.headers.host !== '127.0.0.1:' + port || !assets.has(path)) {
      res.writeHead(404).end();
      return;
    }
    const contentType =
      path === '/'
        ? 'text/html; charset=utf-8'
        : path.endsWith('.css')
          ? 'text/css; charset=utf-8'
          : path.endsWith('.wasm')
            ? 'application/wasm'
            : 'text/javascript; charset=utf-8';
    res.writeHead(200, {
      'Content-Type': contentType,
      'Cache-Control': 'no-store',
      'Content-Security-Policy':
        "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self'; style-src 'self'; frame-ancestors 'none'; base-uri 'none'",
    });
    res.end(assets.get(path));
  });
  server.listen(port, '127.0.0.1', () => console.log('离线回放 http://127.0.0.1:' + port + '/'));
}
