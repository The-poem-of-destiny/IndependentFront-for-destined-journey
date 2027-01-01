import { defineConfig } from 'vite';
import { workshopBrowserLibraries } from './workshop-libraries.config';
import vue from '@vitejs/plugin-vue';
import { createPublicKey, type KeyObject } from 'node:crypto';
import { resolve, relative, isAbsolute } from 'path';
import fs from 'fs';
import { buildHonoApp, isBffRoute, isOpaqueSandboxOrigin, OPAQUE_ORIGIN_ERROR } from './server/app';
import { getRequestListener } from '@hono/node-server';
import type { Server as HttpServer } from 'node:http';
import type { Connect } from 'vite';
import { isPluginCanaryPath, isPluginsApiPath } from './server/routes/plugins';
import { isRequestIntoPluginsDir, resolvePluginsDir } from './server/plugin-dir';
import { attachCanaryUpgradeHandler, createCanaryStore } from './server/plugin-canary';

/**
 * 构建期强校验（WEB-01）：严格内容包校验模式开启时（`VITE_STRICT_PACK_VERIFICATION=true`，
 * 或 `VITE_WEB_DEPLOY=true` 且未显式关闭），必须提供合法的官方 ECDSA P-256 SPKI 公钥
 * `VITE_OFFICIAL_PACK_SIGNING_PUBKEY`，否则直接中断构建，避免静默产出跳过验签的公网前端包。
 */
export function validateStrictPackBuildEnv(env: Record<string, unknown>): void {
  const rawStrict = String(env.VITE_STRICT_PACK_VERIFICATION ?? '').trim();
  const rawWeb = String(env.VITE_WEB_DEPLOY ?? '').trim();
  const strictPackVerification =
    rawStrict === 'true' || (rawStrict !== 'false' && rawWeb === 'true');
  if (!strictPackVerification) return;

  const pubkey = String(env.VITE_OFFICIAL_PACK_SIGNING_PUBKEY ?? '').trim();
  if (!pubkey) {
    throw new Error(
      '严格内容包校验已开启（VITE_WEB_DEPLOY=true 或 VITE_STRICT_PACK_VERIFICATION=true），' +
        '但缺少构建期变量 VITE_OFFICIAL_PACK_SIGNING_PUBKEY。' +
        '请提供官方 ECDSA P-256 验签公钥（SPKI DER Base64），Docker Compose 构建请使用 `docker compose --env-file .env.web up -d --build`。',
    );
  }
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(pubkey) || pubkey.length % 4 !== 0) {
    throw new Error(
      'VITE_OFFICIAL_PACK_SIGNING_PUBKEY 不是合法的 Base64 字符串（期望 ECDSA P-256 SPKI DER Base64）',
    );
  }
  const der = Buffer.from(pubkey, 'base64');
  if (der.length === 0 || der.toString('base64') !== pubkey) {
    throw new Error(
      'VITE_OFFICIAL_PACK_SIGNING_PUBKEY 不是规范 Base64 编码（期望 ECDSA P-256 SPKI DER Base64）',
    );
  }
  let keyObj: KeyObject;
  try {
    keyObj = createPublicKey({ key: der, format: 'der', type: 'spki' });
  } catch {
    throw new Error(
      'VITE_OFFICIAL_PACK_SIGNING_PUBKEY 无法解析为 SPKI DER 公钥，请使用 fate-content-pack-server 的 scripts/keygen-pack-signing.mjs 生成',
    );
  }
  if (
    keyObj.type !== 'public' ||
    keyObj.asymmetricKeyType !== 'ec' ||
    keyObj.asymmetricKeyDetails?.namedCurve !== 'prime256v1'
  ) {
    throw new Error(
      'VITE_OFFICIAL_PACK_SIGNING_PUBKEY 必须是 ECDSA P-256（prime256v1）SPKI DER 公钥',
    );
  }
}

// 引擎版本 —— `package.json` 是唯一真源（D26/D40）。
// 内容包的 `minEngineVersion` 拿它做门（`content-source.ts` 的 checkEngineVersion）。
// 🔴 vitest 与本 config 共用一份配置，所以 `define` 在测试里**同样生效**：
//    「版本门在 vitest 下恒 skipped」的旧契约到此为止，测试用例要显式改写全局值。
const pkg = JSON.parse(fs.readFileSync(resolve(__dirname, 'package.json'), 'utf-8')) as {
  version: string;
};

// 内容-引擎分离波 4 / D14+D15：真实内容 overlay 目录。
// 设置 POEM_CONTENT_DIR 时，dev server 从该目录服务 /data/*（读 + PUT 写回），
// 否则 /data/* 由 public/data 静态服务（占位内容）。UI 侧「保存为默认」按钮
// 按 __POEM_CONTENT_DIR__（编译期布尔）隐藏 —— 🔴 不许用 HTTP 探测（SPA fallback
// 会让探测失败开，见 D14）。
const poemContentDir = process.env.POEM_CONTENT_DIR ? resolve(process.env.POEM_CONTENT_DIR) : null;

// 插件系统（设计文档 §4.6 / §4.8）：插件目录由 POEM_PLUGINS_DIR 覆盖，缺省为仓库上一级的
// poem-plugins/。解析失败（落在仓库根、public/、dist-ui/ 之内）时插件路由回 enabled:false，
// 但下面的 fs.deny 与拒绝中间件照样按这个路径拦 —— 多拦不漏拦。
const pluginsDirResult = resolvePluginsDir(process.env, __dirname);
const pluginsDir = pluginsDirResult.dir;

// 金丝雀存储只有一份：Hono 里的记录器与 http 服务的 WebSocket `upgrade` 处理器共用它，
// 否则自检的对照组在某一路上恒不命中。
const canaryStore = createCanaryStore();

// dev 与 preview 两处 buildHonoApp 共用同一份 options（单一真源，别在两处各写一遍）
const bffOptions = { contentDir: poemContentDir, pluginsDir: pluginsDirResult, canaryStore };

/**
 * 🔒 插件目录拒绝中间件（§4.6 第三层防线）—— dev 与 preview 都挂在**最前面**。
 * 凡是解析后落进插件目录的请求（含 `/@fs/`、编码、反斜杠等形式）一律 403；
 * `/api/plugins` 前缀本身交给 Hono（它只回 octet-stream，从不按扩展名服务文件）。
 */
const denyPluginsDirMiddleware: Connect.NextHandleFunction = (req, res, next) => {
  const u = req.url || '';
  if (!isPluginsApiPath(u) && isRequestIntoPluginsDir(u, pluginsDir, __dirname)) {
    res.statusCode = 403;
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.end('Forbidden');
    return;
  }
  next();
};

/** 给 http 服务挂金丝雀的 WebSocket 握手处理器（中间件模式下没有 httpServer，跳过） */
function attachCanary(httpServer: unknown): void {
  // vite 的 httpServer 类型是 http.Server | Http2SecureServer 联合；两者都发 `upgrade` 事件
  if (httpServer) attachCanaryUpgradeHandler(httpServer as HttpServer, canaryStore);
}

export default defineConfig({
  define: {
    // 默认从已安装的内容包读取规则。本机开发入口只覆盖资料来源。
    __TURN_SOURCE__: JSON.stringify('pack'),
    __ENGINE_VERSION__: JSON.stringify(pkg.version),
    __POEM_CONTENT_DIR__: JSON.stringify(poemContentDir !== null),
  },
  plugins: [
    vue(),
    workshopBrowserLibraries(),
    {
      name: 'strict-pack-signing-pubkey-gate',
      configResolved(resolvedConfig) {
        if (resolvedConfig.command === 'build') {
          validateStrictPackBuildEnv(resolvedConfig.env);
        }
      },
    },
    {
      name: 'file-write-api',
      configureServer(server) {
        // 🔴 中间件注册次序是承重的（D14）：configureServer 注册的中间件先于 Vite 的
        // publicDir 静态处理执行 —— overlay 必然赢。POEM_CONTENT_DIR 未设置时
        // 不注册任何 /data 中间件，占位内容由 public/data 原生静态服务。
        const dataDir = poemContentDir ?? resolve(__dirname, 'data');

        server.middlewares.use(denyPluginsDirMiddleware);
        attachCanary(server.httpServer);

        // 金丝雀两条路由例外：Hono 里的记录器要先看到 `Origin: null` 的探针请求，
        // 与 preview（没有这一层）保持同一挂载顺序（§4.8）
        server.middlewares.use((req, res, next) => {
          const u = req.url || '';
          if (
            u.startsWith('/api/') &&
            !isPluginCanaryPath(u) &&
            isOpaqueSandboxOrigin(req.headers.origin)
          ) {
            res.statusCode = 403;
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify({ error: OPAQUE_ORIGIN_ERROR }));
            return;
          }
          next();
        });

        // === BFF (hono)：同源 API 路由，dev 挂载（Phase A）===
        // 便携版（prod）走独立服务器 server/standalone.ts（同一份 buildHonoApp + 静态资源）
        //
        // 🔴 前缀清单由 server/app.ts 的 `isBffRoute` 派生，**不在这里再抄一份**：
        //    此前 dev 与 preview 各有一份逐字重复的五前缀白名单，加新路由忘改
        //    其中一处的症状是「代码看着完全正确，请求 404」。
        //    `/api/worldbooks`、`/api/defaults` 两条写回也已搬进 hono（server/routes/content.ts），
        //    contentDir 从这里注入，dev 与 preview 拿到同一份行为。
        const honoListener = getRequestListener(buildHonoApp(bffOptions).fetch);
        server.middlewares.use((req, res, next) => {
          if (isBffRoute(req.url || '')) return honoListener(req, res);
          next();
        });

        // 🔴 条件 overlay（D14）：只有设置 POEM_CONTENT_DIR 才注册 /data 读中间件。
        // 未设置时 /data/* 由 public/data 静态服务（占位）。
        // 写入口（PUT/POST）已不在这里，见下方那条 📌 说明。
        if (poemContentDir !== null) {
          server.middlewares.use('/data', (req, res, next) => {
            if (req.method !== 'GET' && req.method !== 'HEAD') return next();
            const url = new URL(req.url || '', 'http://localhost');
            // 🔴 Vite 中间件挂在 '/data' 前缀时，req.url 已经剥掉前缀
            // （实测：/data/worldbooks/x.json → req.url = /worldbooks/x.json）。
            // 不能再用 replace(/^\/data\//) —— 剥不存在的前缀会留下开头的 /，
            // resolve(dataDir, '/worldbooks/x') 因绝对路径直接丢掉 dataDir。
            const relPath = url.pathname.replace(/^\//, '');
            const filePath = resolve(dataDir, relPath);
            // 🔒 SEC-03：canonical containment —— 与 20 行之下的写路径同一道守卫。
            // 此前这里只判 `!relPath.includes('..')`，两处都不够：
            //   ① WHATWG URL 解析器早把点段规范化掉了，那个 '..' 判断是死代码；
            //   ② Windows 绝对路径（/C:/Windows/win.ini）不含 '..'，经 resolve 会**吞掉**
            //      dataDir 逃到任意位置，existsSync 为真 → dev server 200 回任意本地文件。
            // dataDir 指向的正是私有内容仓，所以这条在开发机上不是「一般文件读取」。
            const rel = relative(dataDir, filePath);
            if (rel.startsWith('..') || isAbsolute(rel)) return next();
            if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
              res.statusCode = 200;
              // 🔴 二进制必须按 Buffer 原样回（地图 v1 真机走查逮到：provinces.png 经
              // utf-8 往返后首字节 0x89 变成 U+FFFD 三字节，图不可解码且体积膨胀）。
              // 文本按 Buffer 回同样无损，所以统一走字节，不再假设「/data 全是 JSON」。
              const ext = filePath.slice(filePath.lastIndexOf('.') + 1).toLowerCase();
              const mime: Record<string, string> = {
                json: 'application/json',
                png: 'image/png',
                jpg: 'image/jpeg',
                jpeg: 'image/jpeg',
                webp: 'image/webp',
                txt: 'text/plain; charset=utf-8',
                md: 'text/markdown; charset=utf-8',
              };
              res.setHeader('Content-Type', mime[ext] ?? 'application/octet-stream');
              res.setHeader('Cache-Control', 'no-cache');
              res.end(fs.readFileSync(filePath));
              return;
            }
            next();
          });
        }

        // 📌 写入口（PUT/POST /api/worldbooks/:id 与 /api/defaults/:name）已迁进 hono
        //    （server/routes/content.ts），不再是这里的 inline 中间件 —— 那份实现只活在
        //    configureServer 分支里，`vite preview` 下必然 404。D14「只在 overlay 启用时
        //    才可写」的语义不变：contentDir 为 null 时那两条路由回 501，占位内容仍碰不到。

        // 🔒 P1-03: 旧的 /api/proxy 任意 URL 透传中间件已移除（BFF 重构后死代码 + SSRF 攻击面）。
        // agent-client / memory-store / api-tools 现走同源 /api/chat|embeddings|models（server/routes/proxy.ts），
        // 那里是受控的 X-Target-Base-URL 透传，不再有接受任意 URL 的开放代理。
      },
      configurePreviewServer(server) {
        // 🔴 D14 v1.2 补：vite preview 下 /api/* 必须通（验收 #2）。buildHonoApp 的
        // BFF 路由挂在 hono listener 上，preview 走同一个 getRequestListener。
        //
        // 🔴 这里与 configureServer 分支**必须是同一份判据与同一份 options** ——
        //    前缀清单走 `isBffRoute`，contentDir 同样注入，于是 dev 与 preview
        //    再也不会出现「dev 通、preview 404」的分叉（`/api/worldbooks`、
        //    `/api/defaults` 此前就是这么少了半边的）。
        server.middlewares.use(denyPluginsDirMiddleware);
        attachCanary(server.httpServer);
        const honoListener = getRequestListener(buildHonoApp(bffOptions).fetch);
        server.middlewares.use((req, res, next) => {
          if (isBffRoute(req.url || '')) return honoListener(req, res);
          next();
        });
      },
    },
  ],
  resolve: {
    alias: {
      '@': resolve(__dirname, 'src'),
      '@engine': resolve(__dirname, 'src/core'),
      '@ui': resolve(__dirname, 'src/ui'),
    },
  },
  optimizeDeps: {
    // 🔴 quickjs-emscripten 必须排除出依赖预打包：它的 wasm 是独立文件、
    // 靠 import.meta.url 相对定位。预打包会把 JS 挪进 .vite/deps/，相对路径断掉后
    // 取 wasm 的请求落到 SPA fallback（拿回 index.html，魔数 3c 21 44 4f = "<!DO"），
    // EJS 隔离后端装载即失败 → fail-closed（真机 2026-08-02 实测）。
    exclude: ['quickjs-emscripten'],
  },
  server: {
    port: 5173,
    open: true,
    fs: {
      // 🔒 插件目录列入 deny（§4.6）。自定义 deny 会整个替换 vite 的缺省值，所以缺省四条照抄
      deny: ['.env', '.env.*', '*.{crt,pem}', '**/.git/**', `${pluginsDir.replace(/\\/g, '/')}/**`],
    },
    watch: {
      // 内容-引擎分离波 4 / D14：真实内容在 overlay 目录（POEM_CONTENT_DIR），
      // 由服务端中间件按需读盘，不参与 Vite 热更新监视（改真实内容不触发前端重载）。
      ignored: poemContentDir !== null ? [`${poemContentDir}/**`] : [],
    },
  },
  build: {
    outDir: 'dist-ui',
    sourcemap: false,
  },
});
