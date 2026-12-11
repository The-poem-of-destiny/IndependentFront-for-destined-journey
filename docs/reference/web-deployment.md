# 公网网页版前后端分离部署说明

状态：2026-12-11 已实施（Phase 1 + Phase 2，分支 `feat/web-separation`）。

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

### 按需显式开启兜底转发（可选）

若确有需要为无 CORS 上游（如官方 NovelAI 或旧式网关）开启服务端受控转发，必须**同时**打开两端开关：

1. 后端环境变量设置 `ENABLE_PUBLIC_PROXY=true`，并配置鉴权（二选一）：
   - 推荐：`PROXY_AUTH_MODE=session-secret` + 与 `fate-content-pack-server` 共享的 `SESSION_SECRET`（至少 32 字符，可选 `DISCORD_GUILD_ID`），本地零 RTT 离线验签 `dps1` 会话；
   - 或：`PROXY_AUTH_MODE=verify-remote` + `POEM_PACK_SERVER_URL`（经中心服 `/api/v1/auth/discord/verify` 复验并短缓存）。
2. 前端构建设置 `VITE_ENABLE_PROXY_FALLBACK=true`。

开启后自动生效的安全红线：

- 代理请求使用独立头 `X-Poem-Auth: Bearer <dps1>`，不占用上游模型 `Authorization`；
- 按账号 / IP 施加 RPM 速率限制与单账号并发上限（超限返回 `429` + `Retry-After`），并施加请求体大小与上游超时上限；
- 建连期自定义 DNS `lookup`（`server/security/ssrf-guard.ts`）对全部 A/AAAA 记录校验私有、回环、链路本地、CGNAT 与云元数据 IP 段（含 IPv4-mapped IPv6），封堵 DNS Rebinding，同时保持 `redirect: 'manual'` 拒绝 3xx；
- 强制锁定写回接口（`contentDir: null`，`/api/worldbooks/*` 与 `/api/defaults/*` 恒回 `501`）；
- CORS 严格按 `CORS_ALLOWED_ORIGINS` 白名单放行（公网模式禁止 `*`）。

## 构建与运行

```bash
# 1. 构建公网静态前端（dist-ui/）
npm run build:web

# 2. 打包独立单文件 Web 后端（dist-server/web-server.mjs）
npm run build:web-server

# 3. 启动生产后端（默认 PUBLIC_DEPLOY_MODE=true、ENABLE_PUBLIC_PROXY=false）
WEB_ROOT=./dist-ui npm run start:web-server
```

Docker 与 Nginx 反向代理模板见：

- `deploy/web/Dockerfile`
- `deploy/web/docker-compose.yml`
- `deploy/web/nginx.conf.example`
- `deploy/web/.env.web.example`

## 运维与浏览器注意事项

- **永久固定 HTTPS 域名**：IndexedDB 存档与 API 配置按站点 Origin 隔离，切换域名或 HTTP/HTTPS 协议会让玩家看不到旧存档。
- **本机模型（Ollama / 本地 ComfyUI）**：HTTPS 网页可以直连本机回环地址 `http://127.0.0.1` / `http://localhost`，但本机服务必须开启 CORS（例如 Ollama 配置 `OLLAMA_ORIGINS=https://play.example.com`，ComfyUI 启动加 `--enable-cors-header`）。局域网非 HTTPS 地址（如 `http://192.168.x.x`）会被浏览器 Mixed Content 拦截。
- **反代配置**：开启转发时必须对 `/api/` 关闭缓冲（`proxy_buffering off`）并放宽超时至 300s；静态站需保证 `.wasm` 返回 `application/wasm`，且 `Cross-Origin-Opener-Policy` 为 `same-origin-allow-popups`（不可设为 `same-origin`）。
