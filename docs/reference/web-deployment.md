# 公网网页版前后端分离部署说明

状态：2026-12-26 已更新内容保护、代理限流与插件自检。已验证本地服务端测试，公网反代部署待实测。

## 架构概览

网页版由三部分解耦组成：

1. **纯静态前端 SPA（`dist-ui/`）**：运行 Vue 3 + Pinia + 引擎核心（`src/core/`）+ QuickJS WASM，玩家存档与 API Key 均存于浏览器本地 IndexedDB（按站点 Origin 隔离）。
2. **独立 Web 生产后端（`dist-server/web-server.mjs`，源码 `server/web-server.ts` + `server/web-app.ts`）**：纯 Node.js 单文件入口，提供 `/healthz`、`/api/status`、`/api/content-pack/*` 与 `/api/playtest/*` 透传、可选静态托管，以及**默认关闭的受控兜底转发**。
3. **内容包中心服（`fate-content-pack-server`）**：独立部署，负责 Discord OAuth2 登录、加密内容包下发与实机测试收集。

本地开发（`npm run dev` + `POEM_CONTENT_DIR`）与 Windows 便携版（`server/standalone.ts`，固定 `http://127.0.0.1:15173`）继续走原有本地同源 BFF，不受网页版配置影响。

## 默认策略：纯浏览器直连 + 兜底转发默认关闭且隐藏

公网网页部署默认执行以下约束：

- **前端默认纯直连**：构建时设置 `VITE_WEB_DEPLOY=true`（或配置 `VITE_BFF_BASE_URL` / `VITE_PACK_SERVER_URL`），且不开启 `VITE_ENABLE_PROXY_FALLBACK`：
  - LLM（OpenAI Chat / Gemini / Anthropic Messages，含 Anthropic `anthropic-dangerous-direct-browser-access: true`）、Embedding、Reranker、Models、Chat Test、ComfyUI 全部由浏览器直接请求上游地址；
  - 设置页（API 池与图像连接）**完全不显示**传输方式或服务端转发选项；
  - 绝不向 `/api/*` 发送代理回退请求，直连遇到 CORS / Mixed Content / 本机未开 CORS 时给出中文排障提示。
- **后端默认不开放转发**：`PUBLIC_DEPLOY_MODE=true` 下 `ENABLE_PUBLIC_PROXY` 缺省为 `false`，所有转发路由（`/api/llm/*`、`/api/chat/*`、`/api/embeddings`、`/api/rerank`、`/api/models`、`/api/image/*`）统一返回 `403 { ok: false, code: 'PROXY_DISABLED' }`。

### 插件自检与代理来源

插件自检登记与按 IP 限流共用后端的 `TRUST_PROXY`。关闭兜底转发时，插件自检仍使用这项配置。

- 默认值 `false` 按连接对端地址计数。反代后面的所有玩家此时会共用同一份自检配额。
- 仅当后端只接受受信任代理的连接，且代理正确追加或覆盖转发头时，才设为实际代理跳数。同机单层 Nginx 可设为 `1`，等同于 `true`。多层部署从 `X-Forwarded-For` 右侧按跳数取地址，缺少足够跳数或地址无效就使用连接对端。只有单层代理且缺少该头时才读取 `X-Real-IP`。
- 反代应将自检的 WebSocket 升级请求转给独立 Web 服务。服务记录金丝雀命中后关闭连接，也会关闭没有对应处理器的升级连接。开发模式由 Vite 继续接收热更新请求。

### 按需显式开启兜底转发（可选）

若确有需要为无 CORS 上游（如官方 NovelAI 或旧式网关）开启服务端受控转发，必须**同时**打开两端开关：

1. 后端环境变量设置 `ENABLE_PUBLIC_PROXY=true`，并配置鉴权（二选一）：
   - 推荐：`PROXY_AUTH_MODE=session-secret` + 与 `fate-content-pack-server` 共享的 `SESSION_SECRET`（至少 32 字符，可选 `DISCORD_GUILD_ID`），本地零 RTT 离线验签 `dps1` 会话；
   - 或：`PROXY_AUTH_MODE=verify-remote` + `POEM_PACK_SERVER_URL`（经中心服 `/api/v1/auth/discord/verify` 复验并短缓存）。
2. 前端构建设置 `VITE_ENABLE_PROXY_FALLBACK=true`。

开启后自动生效的安全红线：

- 代理请求使用独立头 `X-Poem-Auth: Bearer <dps1>`，不占用上游模型 `Authorization`；
- 按账号或 IP 限制请求速率和并发数，超限返回 `429` 与 `Retry-After`。同时限制请求体大小和上游超时。配额已满时拒绝新主体，保留活跃主体的计数。
- 建连期自定义 DNS `lookup`（`server/security/ssrf-guard.ts`）对全部 A/AAAA 记录校验私有、回环、链路本地、CGNAT 与云元数据 IP 段（含 IPv4-mapped IPv6、IPv4-translated `::ffff:0:0:0/96`、6to4 `2002::/16` 与 Teredo `2001:0000::/32`），封堵 DNS Rebinding，同时保持 `redirect: 'manual'` 拒绝 3xx 并主动取消被拒 3xx 上游流；策略绑定位于 `hono/body-limit` 放行回调内，确保 `Transfer-Encoding: chunked` 与无 `Content-Length` 流式 POST 同样强制执行公网 SSRF 与解压流生命周期防护；
- 强制锁定写回接口（`contentDir: null`，`/api/worldbooks/*` 与 `/api/defaults/*` 恒回 `501`）与服务器本地插件目录（`pluginsDir` 禁用，`GET /api/plugins` 返回 `enabled: false`）；
- CORS 严格按 `CORS_ALLOWED_ORIGINS` 白名单放行（公网模式禁止 `*`；即使在同域 HTTPS 反向代理终止 TLS 的部署下，也应在环境变量中显式填写前端公开 HTTPS origin，例如 `CORS_ALLOWED_ORIGINS=https://play.example.com`）。
- 中心服地址联动：若同域反代由 Nginx 直接将 `/api/v1/*` 转发给 `fate-content-pack-server`，前端构建期可设置 `VITE_PACK_SERVER_URL=https://play.example.com`；若留空 `VITE_PACK_SERVER_URL` 改由 `poem-web-server` 透传 `/api/content-pack/*` 与 `/api/playtest/*`，则后端必须设置 `POEM_PACK_SERVER_URL`（如 `https://play.example.com`、`https://packs.example.com` 或同宿主机回环 `http://127.0.0.1:8787`）。

## 官方内容包五步强校验与双块物理隔离（Phase 3）

公网构建（`VITE_WEB_DEPLOY=true` 或显式设置 `VITE_STRICT_PACK_VERIFICATION=true`）默认启用严格内容包校验与双块物理隔离，在零服务端额外算力的前提下阻断低成本盗版路径：

1. **生成签名密钥对**：在 `fate-content-pack-server` 目录执行 `node scripts/keygen-pack-signing.mjs`，将输出的私钥 `PACK_SIGNING_PRIVATE_KEY_B64` 写入中心服环境变量，将输出的公钥 `VITE_OFFICIAL_PACK_SIGNING_PUBKEY` 写入前端构建环境变量（`.env.web`）。严格模式开启但缺少有效 ECDSA P-256 SPKI 公钥时，Vite 构建会直接报错中止，运行时亦 fail-closed 拒绝加载。
2. **解密前五步强校验（先验后解）**：
   - **格式闸**：官方内容包入口拒绝一切明文 `ContentPack` JSON；
   - **密文哈希闸**：解密前对密文字节现算 `SHA-256` 并恒定时间比对 `ciphertextSha256`；
   - **官方签名闸**：以内置 ECDSA P-256 公钥在解密前校验不可变密文体签名 `bodySignatureB64`（不绑定 `expiresAt`，与 `POST /api/v1/pack/renew` 仅换头续期兼容）；
   - **账号强绑定闸**：解密前校验当前登录且具备社区资格的 Discord 账号 `user.id === boundUserId`，换号或未登录直接拒收不解密；
   - **运行时解密与离线恢复**。通过前四步后，使用官方服签发的 `PackKeyLease` 在内存中解密并核对 `plainSha256`。游戏库只保存密文信封。独立的 IndexedDB 库 `pod-if-offline-lease` 通过结构化克隆保存不可导出的 `CryptoKey` 和绑定信息，备份不包含租约。离线恢复时核对服务地址、账号、包版本和有效期。退出登录、撤权或换号时清理旧租约。若浏览器禁用存储、配额用尽或不支持克隆密钥，下次启动需联网续期。
3. **双块物理隔离与创意工坊内容保护（官方/工坊保护块 vs 玩家自定义块）**：
   - 世界书管理拆分为「自定义世界书」与「内容包世界书」两区，外部导入与投稿仅进入自定义区且禁止覆盖官方保留书 ID 或夹带 `builtIn: true`、`fated:`、`workshop:`、`creative_workshop`、`workshop.*:`、`workshop-rule:` 等受保护标识；
   - 受保护官方预设禁用复制与导出（保留 `presetEntryToggles` 与 `$notesDelta: 1` 结构化用户增量），非预设 Agent 官方提示词只读不落入持久化设置；单书/美化/素材 ZIP 禁止导出受保护与工坊内容，锁包时响应式隐藏已装工坊内容并清理属于保护包的远程素材与地图缓存，`importAllData` / `exportAllData` / `session-backup` / `floor-backup` 与调试导出均剥离受保护明文（便携版构建亦支持注入公开验签公钥并启用同口径调试导出脱敏）。

## 构建与运行

```bash
# 1. 构建公网静态前端（dist-ui/）；严格模式默认开启，必须提供官方验签公钥
VITE_OFFICIAL_PACK_SIGNING_PUBKEY="<SPKI DER Base64>" npm run build:web

# 2. 打包独立单文件 Web 后端（dist-server/web-server.mjs）
npm run build:web-server

# 3. 启动生产后端（默认 PUBLIC_DEPLOY_MODE=true、ENABLE_PUBLIC_PROXY=false）
WEB_ROOT=./dist-ui npm run start:web-server
```

使用 Docker Compose 时，由于 `env_file` 仅在运行期注入而不参与 `build.args` 插值，请通过 `--env-file .env.web` 启动构建：

```bash
cd deploy/web
docker compose --env-file .env.web up -d --build
```

常用前端构建开关（均已打通 `.env.web` → `docker-compose.yml` → `Dockerfile` → Vite）：

- `VITE_STRICT_PACK_VERIFICATION`：严格内容包校验开关，公网部署（`VITE_WEB_DEPLOY=true`）默认 `true`，开启时必须同时提供合法的 `VITE_OFFICIAL_PACK_SIGNING_PUBKEY`；
- `VITE_WEB_PREVIEW_LOCK`：云端未开门预览锁，默认 `false`，设为 `true` 时锁定新建/导入入口并隐藏占位提示与内容包导入按钮。

Docker 与 Nginx 反向代理模板见：

- `deploy/web/Dockerfile`
- `deploy/web/docker-compose.yml`
- `deploy/web/nginx.conf.example`
- `deploy/web/.env.web.example`

## 运维与浏览器注意事项

- **永久固定 HTTPS 域名**：IndexedDB 存档与 API 配置按站点 Origin 隔离，切换域名或 HTTP/HTTPS 协议会让玩家看不到旧存档。
- **本机模型（Ollama / 本地 ComfyUI）**：HTTPS 网页可以直连本机回环地址 `http://127.0.0.1` / `http://localhost`，但本机服务必须开启 CORS（例如 Ollama 配置 `OLLAMA_ORIGINS=https://play.example.com`，ComfyUI 启动加 `--enable-cors-header`）。局域网非 HTTPS 地址（如 `http://192.168.x.x`）会被浏览器 Mixed Content 拦截。
- **反代配置**：开启转发时必须对 `/api/` 关闭缓冲（`proxy_buffering off`）并放宽超时至 300s；静态站需保证 `.wasm` 返回 `application/wasm`，且 `Cross-Origin-Opener-Policy` 为 `same-origin-allow-popups`（不可设为 `same-origin`）。
