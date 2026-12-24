import { createServer, normalizePath } from 'vite';
import { realpathSync } from 'node:fs';
import { dirname } from 'node:path';
import { pinnedCard } from './plugin.mjs';
import { presetCatalogPath } from './reference.mjs';
import { localCardOnly } from './play-content.mjs';

const port = Number(process.env.POD_TURN_PORT || 5173);
const root = realpathSync(dirname(dirname(presetCatalogPath())));
// 只借用目录位置。不能让 vite.config.ts 再注册整目录 overlay 和 BFF 写回。
delete process.env.POEM_CONTENT_DIR;
const privateFiles = normalizePath(root) + '/**';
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
    watch: { ignored: [privateFiles] },
  },
  plugins: [
    pinnedCard(),
    {
      name: 'local-card-only',
      enforce: 'pre',
      configResolved(config) {
        // 保留 Vite 及项目对环境文件、证书、Git、插件目录等的拒绝规则。
        config.server.fs.deny.push(privateFiles);
      },
      configureServer(vite) {
        vite.middlewares.use(localCardOnly(root, port));
      },
    },
  ],
});
await server.listen();
server.printUrls();
