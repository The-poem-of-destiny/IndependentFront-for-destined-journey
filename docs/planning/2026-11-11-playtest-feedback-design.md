# 小范围实机测试：数据收集与反馈模块设计 v1

> **状态**：P1 + P2 + P3 已实施（2026-11-14）；P3 验收「用真实数据出第一份 review 报告」待测试开始后完成。
> 中心服一半见 `fate-content-pack-server` 仓 `docs/PLAYTEST-PLAN.md`。
>
> **实施与本文的差异**：① `turn_end.agents[].retries` 改为 `rounds`（`DebugAgentEntry` 没有重试计数，
> 只有 provider 往返轮次，如实记录）；② 前端没有单独的 Pinia store，状态与 I/O 收在
> `src/ui/lib/playtest-client.ts`（shallowRef，先例 discord-auth-client），game-store 直接调用；
> ③ 纯函数在 `src/core/playtest/playtest-projection.ts`，Dexie 读写在 `src/core/persistence/playtest-records.ts`；
> ④ 反馈上报（`PlaytestReport`）也带 `appVersion` / `packVersion`；
> ⑤ 本局评价是 `category: 'other'`、`severity: 'minor'` 的带 `rating` 反馈，一句话可空；「本次会话 ≥ 5 回合」
> 按本次打开应用以来**完成**的调试回合计（含战斗回合），「出现一次」从评价条出现起算（不看是否提交）；
> ⑥ 分析脚本 `scripts/playtest-report.mjs` 末尾附 P0–P3 空表供人工填写，脚本不替人定优先级。
> **前置关联**：
>
> - `docs/planning/2026-11-07-discord-auth-content-pack-design.md`（Discord 鉴权 + 内容中心服；中心服现为独立部署的 `discord-content-pack-server`，不在本仓）
> - `docs/reference/debug-loop-handbook.md`（游玩→导出→分析→修复 调试循环）

---

## 0. 核心决策速览

| 维度         | 裁定                                                                                                                                       |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------ |
| **收什么**   | 三类：① 自动指标（回合 / Agent 调用的耗时、usage、成败，**不含任何提示词与响应正文**）② 前端错误 ③ 玩家主动反馈（文字 + 可选附带正文片段） |
| **存哪里**   | 本地 Dexie 新表（设备本地，不进 FullBackup / 单存档导出），环形上限；上传成功后标记，不立即删                                              |
| **怎么回传** | 两条通道：**P1 导出文件**（零服务端依赖，玩家发到 Discord 测试频道）→ **P2 上传中心服**（复用 Discord 会话 Bearer，经本地 BFF 同源转发）   |
| **谁能开**   | 中心服 `/config` 下发 `playtest.enabled` 开关；玩家首次进入时一次性知情同意，随时可在设置页关闭与清空                                      |
| **身份**     | 默认匿名：中心服从会话令牌解析用户，只存加盐哈希；玩家可选「允许开发者通过 Discord 联系我」，选了才额外存 Discord ID（随时可撤回）         |

---

## 1. 背景：为什么现有调试循环不够用

现有闭环（DebugPanel「导出 JSON」+ F12 复制 `log.txt`）是给开发者自己用的，放到测试者手里有三处断点：

1. **受保护内容下调试历史为空**。`game-store.ts` 读档时 `agentLogHistory = isProtectedContentInstalled() ? [] : debugTurns`
   —— 这是故意的（调试记录含明文世界书 / 提示词），但测试者恰好全部跑在 Discord 受控内容包上，
   所以他们那一侧**根本导不出东西**。
2. **门槛高**：DebugPanel 要开开发者模式，`log.txt` 要会开 F12；测试者遇到问题的那一刻最可能的反应是「算了」。
3. **只有问题，没有基线**：导出是遇到 bug 才做的，缺「正常回合多慢、多贵、失败率多少」这类分母。

所以本模块的定位是：**与 DebugPanel 并行的、只收元数据的轻量通道**，不是 DebugPanel 的替代品。
需要看提示词全文的深度排查，仍走开发者本机 + 调试循环手册。

---

## 2. 隐私分级（承重约束）

| 级别   | 内容                                                                                       | 默认                   | 说明                                                                 |
| ------ | ------------------------------------------------------------------------------------------ | ---------------------- | -------------------------------------------------------------------- |
| **L0** | 自动指标 + 错误（§3.1 / §3.2）                                                             | 同意后开               | 只有数字、枚举、Agent id、模型名、错误摘要                           |
| **L1** | 玩家亲手写的反馈文字、评分                                                                 | 玩家每次主动提交       | 本来就是写给我们看的                                                 |
| **L2** | 附带的**玩家可见正文**片段（所选那条消息 + 前一条玩家输入，截断 2000 字）                  | 反馈表单里**默认不勾** | 正文由受保护内容生成，逐条勾选才附带；勾了即随导出与上传两条通道发出 |
| **禁** | API Key、`baseUrl`、请求头、system/user 提示词、`rawResponse`、reasoning、世界书、预设正文 | 永不收集               | 结构上做不到：采集函数的入参类型里就没有这些字段（见 §4.2）          |

> 🔴 `baseUrl` 也在禁列：自建 / 内网地址本身就是隐私。provider 只收 `protocol`（openai-chat / gemini / claude）+ `model` 名。

---

## 3. 数据模型

新增类型分册 `src/core/types/types-playtest.ts`（照 `types-map.ts` 的规矩不 import `types.ts`）。

### 3.1 自动指标 `PlaytestEvent`

```ts
interface PlaytestEventBase {
  id: string; // uuid
  at: number; // ms
  sessionId: string; // 每次打开应用生成一次（内存，不落 localStorage）
  saveKey: string; // saveId 的 SHA-256 前 12 位，只用于把同档事件串起来
  appVersion: string; // 引擎版本 + git 短 SHA（构建期注入）
  packVersion: string | null;
  uploadedAt?: number;
}

type PlaytestEvent = PlaytestEventBase &
  (
    | { kind: 'session_start'; ua: string; viewport: [number, number]; theme: string }
    | {
        kind: 'turn_end';
        turn: number;
        status: 'completed' | 'failed' | 'cancelled';
        durationMs: number;
        agents: Array<{
          agentId: string;
          protocol: string;
          model: string;
          durationMs: number;
          tokensUsed: number;
          rounds: number; // provider 往返轮次（不是重试次数）
          ok: boolean;
          errorCode?: string; // 归一化错误类：timeout / http_4xx / http_5xx / parse / aborted / other
        }>;
        storyContextV2: boolean;
      }
    | {
        kind: 'player_action';
        action:
          | 'rollback'
          | 'restore_snapshot'
          | 'regenerate'
          | 'prose_rewrite'
          | 'restart_combat'
          | 'cancel_generation';
      }
    | { kind: 'combat_end'; rounds: number; outcome: string; durationMs: number }
    | {
        kind: 'error';
        source: 'vue' | 'window' | 'promise';
        message: string;
        stack: string;
        view: string;
      }
  );
```

设计要点：

- **`turn_end` 一回合一条**，Agent 明细内嵌，而不是每次调用一条 —— 分析时永远按回合看，拆开只会多一次 join。
- **`player_action` 是最有价值的隐式信号**：回退 / 重生成 / 润色的频率直接反映「这回合玩家不满意」，
  比主动反馈量大一个数量级。
- `error.message` 过一道脱敏（剥 URL、`sk-` / `Bearer` 样式串、超过 300 字截断），`stack` 只留前 8 帧。

### 3.2 主动反馈 `PlaytestReport`

```ts
interface PlaytestReport {
  id: string;
  at: number;
  sessionId: string;
  saveKey: string | null;
  category: 'bug' | 'narrative' | 'balance' | 'ui' | 'performance' | 'other';
  severity: 'blocker' | 'major' | 'minor'; // 对齐调试手册 P0/P1/P2+
  text: string; // ≤ 4000 字
  rating?: 1 | 2 | 3 | 4 | 5; // 仅「本局评价」入口有
  turn?: number;
  excerpt?: { playerInput: string; narrative: string }; // L2，玩家勾选才有
  recentEventIds: string[]; // 提交时刻最近 20 条 PlaytestEvent 的 id，供上下文回放
  uploadedAt?: number;
}
```

`recentEventIds` 让一条「刚才卡住了」的反馈自动关联到那几回合的耗时与错误，测试者不必描述技术细节。

### 3.3 持久化

- Dexie **v31** 新增 `playtestEvents: 'id, at, kind, uploadedAt'`、`playtestReports: 'id, at, uploadedAt'`。
- **设备本地数据**：不进 `exportAllData()`、不进单存档导出、删存档**不**级联（事件只挂 `saveKey` 哈希，不是外键）。
- 环形上限：事件 5000 条、反馈 200 条，超出按 `at` 淘汰最旧的（已上传的优先淘汰）。
- 写入走普通 Dexie 写，**不进 `withSaveWriteLock`** —— 采集绝不能和存档提交抢锁，丢一条指标好过拖慢一回合。
- 🔴 `DB_VERSION` 常量同步改 31（`src/core/AGENTS.md` 记过它漂移的前科）。

---

## 4. 采集点

### 4.1 单一漏斗：调试回合的三个生命周期函数

`game-store.ts` 已有 `startAgentLogTurn` / `addAgentLogEntry` / `finishAgentLogTurn`，所有正式回合与战斗回合都经过它们，
`DebugAgentEntry` 上已有 `agentId / model / duration / tokensUsed / error`。在 `finishAgentLogTurn` 里把该回合
投影成一条 `turn_end` 交给采集器 —— **一处挂钩覆盖全部回合**，不在 `game-pipeline.ts` 的几十个 `catch` 里撒点。

🔴 这条钩子必须**独立于** `isProtectedContentInstalled()`：受保护时调试历史不落库也不展示，但内存中的回合记录照常经过
这三个函数，元数据投影照收（投影函数只读白名单字段，正文本来就不碰）。

### 4.2 投影函数做成「结构上碰不到正文」

`src/core/playtest/project-turn.ts`：纯函数 `projectTurnEnd(turn: DebugTurnRecord, ctx): PlaytestEvent`。
它**显式挑字段**（`entry.agentId`、`entry.model`……），绝不 spread `entry`；单测断言输出 JSON 里不出现
任何 `messages[].content` / `rawResponse` 的子串（喂一个带哨兵字符串的回合进去）。

### 4.3 其余采集点

| 事件            | 挂在哪                                                                                                          |
| --------------- | --------------------------------------------------------------------------------------------------------------- |
| `session_start` | `App.vue` 启动链，`playtest.init()` 之后，`void` + `catch`（不许拦启动）                                        |
| `player_action` | `game-store` 的 `restoreTimeline()` 三个公开入口 + 重生成 / 润色 / 取消生成各自的 action                        |
| `combat_end`    | 战斗终局结算处（`combat/sandbox/settlement` 的调用方）                                                          |
| `error`         | `main.ts`：`app.config.errorHandler` + `window` 的 `error` / `unhandledrejection`（目前全应用都没有，顺带补上） |

### 4.4 模块位置

- `src/core/playtest/`：类型投影、脱敏、环形淘汰等纯函数（无 I/O，可在引擎测试里跑）。
- `src/ui/stores/playtest-store.ts`：开关 / 同意状态、Dexie 读写、上传队列、导出。其它 store 只调它的 `record(event)`，
  未启用时 `record` 是空操作 —— 调用点不必判断开关。

---

## 5. 前端交互

遵守 PRODUCT.md「叙事优先」：**不弹窗打断游玩，不常驻浮标**。

1. **知情同意卡**（一次性）：`playtest.enabled` 且本机未表态时，首页出现一张卡片说明 L0–L2 收什么、不收什么，
   「参与」/「不参与」两个按钮；结果存 localStorage `poem_playtest_consent_v1`。不参与 = 只保留手动反馈入口，零自动采集。
   卡上另有一个默认不勾的选项「允许开发者通过 Discord 联系我」（§6.2 身份），同存于该键：
   `{ v: 1, participate: boolean, contactable: boolean, decidedAt: number }`。
2. **游戏菜单「反馈」项**（`GameMenu.vue`，与「帮助说明」同为二级面板）：类别 / 严重度 / 文字，
   附「附带最近一段正文」勾选框（默认不勾），提交后 toast「已记录，感谢」。
3. **正文右键「反馈这一段」**（`ChatFlow.vue` 现有右键菜单）：同一表单，预填该消息为 `excerpt` 候选、类别预选 narrative。
4. **本局评价**（可选，克制）：从游戏页返回首页、且本次会话 ≥ 5 回合时，首页底部出现一行可关闭的 1–5 星 + 一句话；
   同一天最多出现一次。
5. **设置页**：放进现有「存档数据」分区（与「清除」类动作同类，不新开导航项）—— 参与开关 / 「允许通过 Discord 联系我」开关 / 待上传条数 /
   「导出反馈包」/「立即上传」/「清空本地反馈数据」。

---

## 6. 回传

### 6.1 P1：导出文件（先上，零服务端依赖）

「导出反馈包」生成 `fated-poem-playtest-<sessionId 前 8 位>-<时间戳>.json`
（`{ schema: 1, appVersion, events, reports }`），玩家拖进 Discord 测试频道即可。
导出前展示一句「文件里包含 N 条指标、M 条反馈、K 段正文摘录」，玩家可以打开看 —— 纯 JSON，看得懂。

### 6.2 P2：上传中心服

- 中心服（`discord-content-pack-server`，由我们改）新增 `POST /api/v1/playtest/batch`，Bearer = 现有 Discord 会话令牌。
  请求体 `{ schema: 1, contactable: boolean, events: PlaytestEvent[], reports: PlaytestReport[] }`。
- **身份（默认匿名，可选实名）**：服务端从令牌解析 Discord 用户，事件与反馈一律只挂
  `testerId = HMAC(PLAYTEST_SALT, userId)`。另有一张 `testerContacts: testerId → { discordId, username, updatedAt }`
  映射表，**以最近一批的 `contactable` 为准**：`true` 写入 / 刷新，`false` 删除该行。
  于是玩家撤回授权后，下一次上传即抹掉映射，历史数据退回匿名，无需逐条改写。
  客户端在 `contactable` 开关变化时立刻发一次空批（`events: [] , reports: []`）让撤回即时生效。
- **正文摘录**：`excerpt` 只出现在玩家勾选过的那条反馈里，随批上传；服务端与反馈同表存放，不单独索引。
- **保留期：测试期内全量保留，测试结束后 30 天内清理**。中心服以 `PLAYTEST_ENDS_AT` 标记测试结束，
  之后拒收上传，并在结束后 30 天内整库清空（事件、反馈、联系人映射）；不做滚动过期。
  `/config` 下发 `endsAt`，同意卡据此写明「测试结束后 30 天内删除」。服务端细节见中心服仓 `docs/PLAYTEST-PLAN.md`。
- 本地 BFF 新增 `/api/playtest` 前缀（**只改 `BFF_ROUTE_TABLE`**），独立 `bodyLimit` 256KB
  —— 不能塞进 `content-pack.ts`，那边是 4KB 上限。
- 客户端：每回合结束 / 页面 `visibilitychange→hidden` 时把未上传的批量发出（每批 ≤ 200 条），
  成功写 `uploadedAt`，失败指数退避，离线静默积压。未登录 Discord 时只积压不报错。
- `/config` 响应扩展 `playtest: { enabled: boolean; cohort?: string }`：测试结束服务端一关，所有客户端停采，无需发版。

### 6.3 分析侧

`scripts/playtest-report.mjs`：读一批导出文件（或中心服导出），聚合输出：

- 每 Agent × 模型的 p50/p95 耗时、平均 tokens、失败率与错误类分布；
- 每回合「玩家不满意信号」率（回退 / 重生成 / 润色 ÷ 回合数）；
- 错误按 message 指纹聚类 Top N；
- 反馈按类别 / 严重度列表，带关联回合的指标。

产出按调试手册的 P0–P3 表格写进 `docs/reviews/<日期>-playtest-*.md`（只含聚合与匿名 ID，正文摘录不进仓库）。

---

## 7. 分期与验收

| 期     | 范围                                                                             | 验收                                                                                            |
| ------ | -------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| **P1** | 类型 + Dexie v31 + 采集器 + 全局错误钩子 + 同意卡 + 菜单 / 右键反馈 + 设置页导出 | 受保护内容下跑 5 回合，导出文件含 5 条 `turn_end`；哨兵测试证明无正文泄漏；`npm run gates` 通过 |
| **P2** | 中心服接口 + BFF 路由 + 上传队列 + `/config` 开关                                | 断网积压、恢复后补传；关闭开关后不再新增事件                                                    |
| **P3** | `playtest-report.mjs` + 本局评价                                                 | 用 P1/P2 真实数据出第一份 review 报告                                                           |

P1 可以独立交付，实机测试第一周就能用文件通道收数据。

---

## 8. 明确不做

- 不做会话录像、点击热力图、实时埋点 SDK（第三方 SDK 违反「不引外链」闸门，也和隐私分级冲突）。
- 不收集完整对话 / 提示词；需要深度排查时，请测试者在知情前提下单独配合，走开发者本机。
- 不做排行榜式的「贡献统计」展示（PRODUCT.md anti-reference）。

---

## 9. 已裁定（2026-11-11）

1. **中心服由我们改**：P2 的服务端那半在 `discord-content-pack-server` 仓实施，本仓只做客户端与 BFF 转发。
2. **身份默认匿名，可选 Discord ID**：同意卡与设置页提供「允许开发者通过 Discord 联系我」，默认不勾；机制见 §6.2。
3. **正文摘录勾选即上传**：L2 不限于导出文件通道，玩家勾选的那条随批上传。
4. **测试结束后 30 天内清理**：测试期内不删除，结束后 30 天内整库清空（2026-11-11 由「滚动 30 天」改定），见 §6.2。
5. **保留「本局评价」**：按 §5 第 4 条实施（会话 ≥ 5 回合、每天至多一次、可关闭），归 P3。
