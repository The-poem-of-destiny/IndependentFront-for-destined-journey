import { createServer } from 'vite';
import { readFile } from 'node:fs/promises';
import { pinnedCard } from './plugin.mjs';
import { presetCatalogPath } from './reference.mjs';

const port = Number(process.env.POD_TURN_PORT || 5173);
const origin = 'http://localhost:' + port;
const catalog = presetCatalogPath();
const server = await createServer({
  define: { __TURN_SOURCE__: JSON.stringify('pinned') },
  // 原卡模块只在内存中，开发服务器的文件扫描无法保证提前发现这两项依赖。
  optimizeDeps: { include: ['lodash', 'zod'] },
  server: {
    host: 'localhost',
    port,
    strictPort: true,
    open: process.argv.includes('--open'),
    cors: false,
  },
  plugins: [
    pinnedCard(),
    {
      name: 'local-card-only',
      enforce: 'pre',
      configureServer(vite) {
        vite.middlewares.use((req, res, next) => {
          const source = req.headers.origin;
          if (req.headers.host !== 'localhost:' + port || (source && source !== origin)) {
            res.writeHead(403).end();
            return;
          }
          res.setHeader('Cache-Control', 'no-store');
          if (req.url?.split('?')[0] === '/data/defaults/turn-presets.json') {
            if (req.method !== 'GET') {
              res.writeHead(405).end();
              return;
            }
            void readFile(catalog).then(
              (data) =>
                res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' }).end(data),
              (error) => res.writeHead(error.code === 'ENOENT' ? 404 : 500).end(),
            );
            return;
          }
          next();
        });
      },
    },
  ],
});
await server.listen();
server.printUrls();
