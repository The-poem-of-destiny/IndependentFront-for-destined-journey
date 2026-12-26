/**
 * web-server.ts — 公网网页服务独立 Node.js 生产入口。
 *
 * 🔴 保持纯 `node:` 可运行：会被 `scripts/build-web-server.mjs` 经 Vite SSR 打成单个
 *    `dist-server/web-server.mjs`，这里不依赖 vite 或任何开发期工具。
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Server } from 'node:http';
import { createAdaptorServer } from '@hono/node-server';
import {
  attachCanaryUpgradeHandler,
  CANARY_DEFAULT_MAX_NONCES_PER_BUCKET,
  CANARY_PUBLIC_MAX_NONCES,
  createCanaryStore,
} from './plugin-canary';
import { buildWebAppFromConfig, parseWebServerConfig } from './web-app';

const entryDir = dirname(fileURLToPath(import.meta.url));

function readEngineVersion(): string {
  const candidates = [join(entryDir, 'build-info.json'), resolve(entryDir, '..', 'package.json')];
  for (const file of candidates) {
    if (!existsSync(file)) continue;
    try {
      const parsed: unknown = JSON.parse(readFileSync(file, 'utf8'));
      const version = (parsed as { version?: unknown } | null)?.version;
      if (typeof version === 'string' && version.trim() !== '') return version.trim();
    } catch {
      /* 尝试下一处 */
    }
  }
  return 'unknown';
}

let config;
try {
  config = parseWebServerConfig(process.env);
} catch (error) {
  console.error(
    `[web-server] 配置校验失败：${error instanceof Error ? error.message : String(error)}`,
  );
  process.exit(1);
}

if (config.packServerUrl) {
  process.env.POEM_PACK_SERVER_URL = config.packServerUrl;
}

const engineVersion = readEngineVersion();
const canaryStore = config.publicDeployMode
  ? createCanaryStore({
      maxNonces: CANARY_PUBLIC_MAX_NONCES,
      maxNoncesPerBucket: CANARY_DEFAULT_MAX_NONCES_PER_BUCKET,
    })
  : createCanaryStore();
const app = buildWebAppFromConfig(config, engineVersion, { canaryStore });
const server = createAdaptorServer({ fetch: app.fetch, hostname: config.host });
attachCanaryUpgradeHandler(server as Server, canaryStore, 'standalone');

server.on('error', (err: NodeJS.ErrnoException) => {
  console.error('[web-server] 服务监听失败：', err.message);
  process.exit(1);
});

server.listen(config.port, config.host, () => {
  console.log(
    `[web-server] 已启动 http://${config.host}:${config.port} (version=${engineVersion}, public=${config.publicDeployMode}, proxy=${config.proxyEnabled}, static=${config.webRoot ? 'on' : 'off'})`,
  );
});

let shuttingDown = false;
function shutdown(): void {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log('[web-server] 正在优雅关闭…');
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 2000).unref();
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
