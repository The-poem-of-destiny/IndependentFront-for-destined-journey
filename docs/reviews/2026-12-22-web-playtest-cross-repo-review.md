# Web 部署与实机测试跨仓库审核记录

2026-12-22 · 6 项均已完成代码修复与自动化回归验证（本机无 Docker 守护进程，实际 Docker 镜像构建待在部署机执行 `docker compose --env-file .env.web up -d --build` 复验）。

| 仓库                                  | 审核范围                                                        |
| ------------------------------------- | --------------------------------------------------------------- |
| IndependentFront-for-destined-journey | `feat/web-separation` 最新提交 `7722a5c` 及本地修改、未跟踪文件 |
| fate-content-pack-server              | `main` 的 `6bfd87c` 之上本地修改、未跟踪文件                    |

以下问题针对审核时两个工作区的组合状态。提交号只标识基线，无法单独还原未提交内容。前端链接相对本文，中心服路径相对其仓库根目录。

## 发布前处理

### [x] WEB-01 · P1 · Docker 构建未传入官方验签公钥

**依据**　[部署说明](../reference/web-deployment.md#L47)、[Compose](../../deploy/web/docker-compose.yml#L6)、[Dockerfile](../../deploy/web/Dockerfile#L14)、[策略读取](../../src/ui/lib/pack-policy.ts#L22)、[验签条件](../../src/ui/lib/pack-crypto.ts#L128)。静态审核。

按文档把 `VITE_OFFICIAL_PACK_SIGNING_PUBKEY` 写进 `.env.web` 后，Compose 只在运行阶段通过 `env_file` 注入该值。前端构建参数和 Dockerfile 均未传递公钥。若没有其他构建环境提供公钥，即使 Web 默认开启严格模式，空公钥也会让 `mustVerifySignature` 为假，跳过官方签名校验。

**修复与验收**　已打通 `.env.web.example`、Compose `build.args`（注明需 `--env-file .env.web`）、Dockerfile `ARG`/`ENV` 与 Vite 构建期校验（`vite.config.ts` 的 `validateStrictPackBuildEnv`），同步传递 `VITE_STRICT_PACK_VERIFICATION` 与 `VITE_WEB_PREVIEW_LOCK`。严格模式缺少公钥或公钥非合法 ECDSA P-256 SPKI Base64 时，Vite 构建直接报错中止；运行时 `pack-crypto.ts` 与 `content-store.ts` 同样 fail-closed 抛出 `MISSING_SIGNING_PUBLIC_KEY` 拒绝加载。已通过真实 Vite 生产构建产物（`dist-ui` 与 `web-server.mjs`）和跨仓真密钥验签验证；本机无 Docker 守护进程，尚未执行真实 `docker build` / `docker compose up`。

### [x] PT-01 · P1 · 撤回联系授权可能被错误确认

**依据**　中心服 `playtest-store.ts:164–177`、`routes/playtest.ts:44–52`、`config.ts:67–74`，前端[撤回同步](../../src/ui/lib/playtest-client.ts#L834)。存储行为已复现，接口和客户端行为经静态核对。

1. 对同一测试者以 `decidedAt=200` 授权，再用 `199` 撤回，模拟多设备时钟偏差或乱序。
2. 内存 SQLite 中，存储层返回 `true`，联系人表仍有 1 行。路由忽略返回值，固定响应 `contactable: false`。
3. 前端收到成功响应后删除待撤回标记。另一个触发条件是停测后仍有数据库但缺少 `PLAYTEST_SALT`，此时路由跳过删除也会返回成功。

**修复与验收**　中心服 `PlaytestStore.setContactConsentDetailed` 与 `POST /api/v1/playtest/contact` 返回真实授权状态 `contactable` 及可选 `consentAt`、`conflict: true`；停测且缺少 `PLAYTEST_SALT` 时若库中仍有联系人，返回 `503 PLAYTEST_REVOCATION_UNAVAILABLE`（绝不报成功）。前端 `syncPendingContactRevocation` 仅在确认 `contactable === false` 时清除待撤回标记；遇 `contactable === true` 时持久化并展示冲突提示（`PlaytestDataPanel.vue` 提供「重新撤回联系授权」入口）且停止无限重试旧请求。双仓单测与跨仓 HTTP 联调已覆盖正常撤回、重复撤回、旧请求晚到与停测缺盐四种情况。

### [x] PT-02 · P1 · 到期清库后迟到请求重新写入授权状态

**依据**　中心服 `playtest-store.ts:152–177,315–325`、`routes/playtest.ts:42–52`。已用内存 SQLite 复现。

将截止时间设为已超过清理宽限期，执行 `purgeIfDue()` 返回 `true`。随后调用 `setContactConsent(testerId, null, 201)`，再次清理返回 `false`，表 `tester_consent_state` 仍有 1 行。同一截止时间的清理完成标记阻止了再次清理。残留的是匿名标识和授权状态，未观察到原始 Discord 联系方式重新写入。

**修复与验收**　中心服在撤回路径超过清理宽限期时先确保触发 `purgeIfDue()`，确认当前 `endsAt` 已完成最终清理后直接幂等返回 `contactable: false` 且不写入 `tester_consent_state`。已用磁盘 SQLite 单测验证重复撤回、关闭重开（模拟重启）后四张业务表均为空，并验证延长 `endsAt` 后重新激活写入并按新截止时间完成清理。

## 后续修复

### [x] PT-03 · P2 · 换号时复用旧账号的配置请求

**依据**　[换号监听](../../src/ui/lib/playtest-client.ts#L410)、[配置请求](../../src/ui/lib/playtest-client.ts#L771)。静态审核。

A 的配置请求尚未完成时切换到 B，B 复用全局 `configFetching`。A 的响应因账号版本变化被丢弃，B 没有发起独立请求，也可能没有重试标记，导致无法正常参与测试。

**修复与验收**　`refreshPlaytestServerConfig` 改为按 `(accountEpoch, accountKey)` 复用在途请求，并在 `finally` 中仅清理自身持有的槽位。已用延迟响应单测覆盖 A→B、A→B→A 与 `initPlaytest` 监听自动切号场景，确认当前账号无需刷新即可获取自身配置且不被旧响应覆盖。

### [x] PT-04 · P2 · 不同账号共用测试会话 ID

**依据**　[会话初始化](../../src/ui/lib/playtest-client.ts#L289)、[报告统计](../../scripts/playtest-report.mjs#L146)。静态审核。

同一页面内先后登录两个账号，模块级 `sessionId` 保持不变。汇总脚本按该字段去重，可能合并两个账号的会话，并产生跨账号关联。

**修复与验收**　前端换号或登录态变更时重新生成 `sessionId`（同时重置本会话计数与 `session_start` 去重集）。汇总脚本 `scripts/playtest-report.mjs` 对带匿名 `testerId` 的记录按 `(testerId, sessionId)` 组合去重（并兼容同一玩家的客户端/中心服混合导出）。已通过前后端单测验证同账号连续记录计一次、换号分别计数。

### [x] PT-05 · P2 · 旧批次数据无法从界面导出或清除

**依据**　[当前查看范围](../../src/ui/lib/playtest-client.ts#L382)、[导出与清空](../../src/ui/lib/playtest-client.ts#L718)。静态审核。

同一账号在批次 A 留下记录，中心服切到批次 B 后，计数、导出和清空均限定为 B。A 的记录仍保存在 IndexedDB，用户无法通过当前面板管理。

**修复与验收**　自动上传仍严格限定为当前账号与当前批次；新增 `listPlaytestCohorts`、`playtestHistoryCohorts`、带批次目标的 `exportPlaytestFile`/`clearPlaytestData` 及 `PlaytestDataPanel.vue`「历史批次本地数据」管理区。已通过单测和组件测试覆盖双账号、双批次场景，确认旧批次可导出与清理、不跨批次补传，且不读取或删除其他账号数据。

## 验证范围

- **中心服（`fate-content-pack-server`）**：`npm run typecheck`、`npm run build`、`npm run format:check` 均通过；`tests/playtest-store.test.ts`、`tests/playtest-routes.test.ts`、`tests/playtest-schema.test.ts` 及另外 5 个核心测试套件共 8 个文件 138 项测试全部通过（注：`tests/tooling.test.ts` 中 2 项既有 POSIX `0o600` 权限位断言在 Windows NTFS 上返回 `0o666`，属平台无关既有差异）。
- **前端（`IndependentFront-for-destined-journey-web`）**：已补齐 `node_modules` 并通过 `npm run typecheck`、`npm run typecheck:vue`、`npm run typecheck:tools`、`npm run lint`、`npm run format:check`、`npm run knip:ratchet`。本次涉及的全部 7 个测试套件（`pack-strict-verification`、`content-store-strict-block`、`web-preview-lock`、`server-web`、`playtest-client`、`PlaytestDataPanel`、`playtest-report`）全部通过；全量 `npm run test:run` 中唯一因中文 `localeCompare` 差异失败的 `tests/core/combat/sandbox/protocol.test.ts` 已顺带修复并通过（601 个测试文件全部通过）。
- **构建与跨端联调**：已执行真实 Vite 生产构建验证缺公钥报错中止、传入中心服 `keygen-pack-signing.mjs` 真公钥构建成功且内联至 `dist-ui`、产出 `dist-server/web-server.mjs`，以及 `VITE_WEB_PREVIEW_LOCK` 与 `VITE_STRICT_PACK_VERIFICATION` 双开关行为；已用中心服编译产物完成跨仓 ECDSA P-256 验签与 `POST /api/v1/playtest/contact` 联调。
- **待在目标环境补验**：本机未安装 Docker 守护进程，尚未实际运行 `docker compose --env-file .env.web up -d --build` 构建容器镜像。
