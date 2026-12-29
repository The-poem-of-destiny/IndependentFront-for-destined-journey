# 独立前端综合审查 · 2026-12-24

2026-12-24 · [独立前端仓库](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey) · [master 快照 `c5ceb471877a`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/tree/c5ceb471877a71eea3f5b9cf044aae72b4cf4506) · [同一提交的 CI](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/actions/runs/51543253361) 已通过。审查对象为独立客户端、随附运行逻辑及相关 Web 服务接口。未修改产品代码。

**建议先修复实机测试的撤回授权与换号归属，再扩大测试范围。首发前应优先验证新档的状态写入和模型选择。**

合计 **106 条审查记录**，其中 **P1 14 条、P2 70 条、P3 22 条**。未发现达到 P0 定义的现象。按可行动的修复点计数，多种入口、表现与对照可归在同一条。记录包括功能缺陷、设计边界、回归覆盖和文档问题。

> **2026-12-24 补充复测**　以下统计和分项证据保留初审快照。[#203](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/pull/203) 合入后，在 [`ddca373`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/tree/ddca373dce5f4c07b7a92f9bc4e4e9d56639ce97) 复测了两项 P1。[W01](#w01) 的五回合计数与评价触发已恢复，[U01](#u01) 的存档管理入口已锁定，设置页仍能恢复备份。后续进展见[修复跟踪表](#tracker)。

> **2026-12-24 首发范围确认**　项目尚未发布，没有需要迁移的玩家旧档。[G01](#g01) 和 [S11](#s11) 依赖早期测试版的 `notes.rewrites`。当前版本编辑回复直接写入楼层，已排除这两项。下文保留初审复现记录和当时的建议。

> **2026-12-24 设计确认**　任务完成、扣货、收货和发奖由 AI 的变量更新决定。[G02](#g02)、[G03](#g03)、[G04](#g04) 保留原始复现记录，按设计排除。下文涉及前端交付校验的修复建议不再适用。

[先处理的风险](#risks) · [范围与验证](#verification) · [首次上手](#first-use) · [分项记录](#records) · [修复跟踪表](#tracker)

<a id="risks"></a>

## 先处理的风险

| 范围                 | 优先编号                              | 证据摘要                                                                                                               | 建议与放行条件                                                                                     |
| -------------------- | ------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| 实机测试与授权       | [W02](#w02)、[W03](#w03)、[W15](#w15) | 退出后，另一页仍把新事件交给模拟上传接口。存储满时撤回可能根本没有发出。换号后，旧反馈和正文片段落入新账号的本地记录。 | 撤回后拒绝新采集，发送前复核当前授权。把表单绑定到账号、批次和存档。先修这三项，再接通更多采集点。 |
| 角色与编辑内容       | [C01](#c01)、[C04](#c04)、[X04](#x04) | 混合冲突文件的两种导入选择都可能失败。加载预设和插件回填还可能丢失没提交的角色文字或记忆。                             | 按整批校验可写数据，完整识别草稿字段，外部回填不得强制关闭编辑窗口。                               |
| 受开关影响的发行功能 | [U01](#u01)、[W13](#w13)、[W01](#w01) | 预览期两处导入仍能写本地库，跨页卸载的包可在模拟续期后被写回。参与实机测试并保存五轮后，评价资格仍为假。               | 锁定时让所有写入入口使用同一判断。续约只更新仍安装的版本。授权验证通过后再统一回合统计。           |

同批建议验证 [W14](#w14)、[W16](#w16)、[W08](#w08)。新批次不应继承联系勾选，停测后仍要能撤回，网络结果未知时应避免自动重发可能计费的请求。

P0 指常规路径下的大范围不可用或不可恢复的数据损失。P1 表示在受影响功能发布或扩大使用前应优先处理。P2 有明确影响，通常存在触发条件或替代路径。P3 用于局部体验、说明或优化。级别体现修复优先级，不代表真实用户发生率。

<a id="verification"></a>

## 范围与验证

- **覆盖依据**　以 [`vite.config.ts:115-120`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/vite.config.ts#L115-L120) 的 `pack` 定义为准，从首页、建档、当前游戏和设置的可达入口向下追踪。对照 [`src/ui/lib/turn-route.ts:1-4`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/lib/turn-route.ts#L1-L4)、[`src/ui/App.vue:171-181`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/App.vue#L171-L181)、既有审查、已知问题和测试。旧运行分支只有影响当前功能、兼容或覆盖时才列入。
- **审查方式**　主审负责应用入口、浏览器交互、可访问性、跨页验证、全量测试和复核。三位子代理分别查建档、原卡回合及插件，存档、记忆及素材，以及 Web 协议、授权及预设。按数据流和可达性合并，未声称逐行审完全部仓库。
- **本地环境**　Linux、Node.js 24.22.3、npm 11.19.1、Vitest 4.1.8。使用锁文件，以 `npm ci --ignore-scripts --no-audit --no-fund` 安装。浏览器测试用 Chromium 156.0.8078.79、Playwright 1.62.0 及 axe-core 4.10.3，简中、默认字号，系统减动效偏好开启。
- **数据与服务**　普通生产构建和打开预览锁的 Web 构建使用浏览器拦截的本地文件。严格校验构建只提供一次性测试公钥。游戏布局与业务用例使用合成楼层、规则或内容包。账号、请求和模型响应为测试替身，数据库分别使用临时 Chromium 配置或内存 IndexedDB。没有真实玩家资料、线上授权、上传、扣费或外部插件执行。
- **未覆盖**　私有原卡与正式签发包的端到端运行、真实供应商和跨仓服务联调、桌面安装包、真实文件夹授权、音频播放、移动设备软键盘、Safari、Firefox、读屏器及长期弱网表现。自动规则结果限于采样状态。没有以本次结果推断线上泄露、越权取用内容或实际损失金额。

| 检查                | 结果          | 解释                                                                                                                                                               |
| ------------------- | ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 静态检查            | 通过          | TypeScript、Vue、工具脚本三项类型检查，ESLint 零警告门槛，Prettier 检查。Knip 基线 131 项，无新增。初次 npx 子进程受限，恢复运行权限后通过。                       |
| 发行构建            | 通过          | 普通生产包、启用预览锁与严格校验的 Web 包、Web 服务端均构建成功。Vite 分块和动静态导入提醒见 Q03。                                                                 |
| 首次全量 · 3 进程   | 受环境影响    | 14,845 通过、32 失败、24 跳过，另有 4 个未捕获错误。沙箱限制本地监听和子进程，放开后单独复跑的 6 个文件共 69 项均通过。建档断言另查。                              |
| 第二轮全量 · 4 进程 | 3 项失败      | 14,881 通过、3 失败、17 跳过。建档草稿空值断言失败。地图标记与长文本摘要测试均超过 5 秒，未据此断定产品功能异常。                                                  |
| 单进程定向复跑      | 426 项通过    | 以上 3 个文件串行全部通过。建档另有可控计时器用例确认跨实例旧写入，见 Q01。                                                                                        |
| 最终全量 · 2 进程   | 14,884 项通过 | 共 706 个测试文件，704 通过、2 跳过。共 14,901 项，0 失败、17 跳过，耗时 446.15 秒。                                                                               |
| 独立问题复现        | 112 项通过    | 从新目录复跑 29 个测试文件，含正常对照、异常断言和补充验证。通过表示得到了报告描述的结果。修复后须改写异常断言并按验收条件回归，不能把这些通过数并入项目全量测试。 |
| 浏览器走查          | 本地完成      | 首页、关于、14 个设置分区、API 弹窗、扩展与工坊、存档和准备页。另测 7 种游戏宽度、14 个工具面板、焦点回退、跨页状态、配额失败和授权场景。                          |

17 个跳过项中，11 个依赖外置原卡、包或运行资料（安装契约 6、受保护包与运行契约各 1、原卡建档与规则 3），3 个依赖可中断的 EJS 后端，另 3 个只适用于缓存直出分支。详细测试名随复现包提供。

正常对照包括明确数量交货正确结算、创角失败后重试只产生一个零楼、重复进档不自动重发开场、预设导出再导入保留正文、记忆召回限额生效，以及工坊页面分块临时加载失败后可重试恢复。这些对照只验证所述输入。

**复核命令**　在安装依赖后的仓库根目录分别执行 `npm run typecheck`、`npm run typecheck:vue`、`npm run typecheck:tools`、`npm run lint`、`npm run format:check`、`npm run knip:ratchet`、`npm run build` 与 `npm run build:web-server`。Web 构建另外设置 `VITE_WEB_PREVIEW_LOCK=true` 和测试用 `VITE_OFFICIAL_PACK_SIGNING_PUBKEY` 后执行 `npm run build:web`。最终测试为 `npm run test:run -- --maxWorkers=2`，额外保存 JSON 报告。

**复现材料**　随审查附带独立压缩包，解压后见 `scratch/README.md`。从解压目录执行 `bash scratch/run-probes.sh /path/to/front` 和 `bash scratch/run-browser.sh /path/to/front`。先准备说明中列出的依赖。各节示例假设 `scratch` 和 `front` 同级，目录可按实际位置替换。截图与脚本均在仓库之外，本文不依赖它们才能阅读。

<a id="first-use"></a>

## 首次上手

从空库出发，核对用户能否找到所需资料、配置连接、辨别何时可以开始创建。四个关键页面均取自本次 390 × 844 视口，准备页从新的空库进入。独立 HTML 报告按步骤内嵌原图。

| 步骤 | 页面       | 状态         | 观察                                                                                      | 对应记录                                           |
| ---- | ---------- | ------------ | ----------------------------------------------------------------------------------------- | -------------------------------------------------- |
| 1    | 首页引导   | 可进入       | 空库显示三步进度和直达按钮。添加 API 被列为必须，未说明可以先保存角色。                   | [U17](#u17)                                        |
| 2    | 内容包设置 | 入口清楚     | 可见“未安装内容包”、登录和本地导入两条路径。未使用真实账户或正式内容包。                  | —                                                  |
| 3    | 对话连接   | 位置提示有误 | 窄屏的添加按钮实际占一整行，空状态仍提示“右上角”。测试另复现了迟到响应和重复保存。        | [U16](#u16)、[U05](#u05)、[U06](#u06)、[U18](#u18) |
| 4    | 建档准备   | 提示需改进   | 本机检查区明确区分阻塞项和可选项。与首页的必要条件说明不一致，两处小标题对比度仅 2.74∶1。 | [U17](#u17)、[U09](#u09)                           |

<a id="records"></a>

## 分项记录

问题编号按模块固定，严重度与当前处理状态独立记录。每条包含触发条件或判断依据、影响、位置及建议验收方法。源码链接固定到审查提交，连续引用多段时，链接定位到第一段。

| 模块                                | P1  | P2  | P3  | 合计 |
| ----------------------------------- | --- | --- | --- | ---- |
| [W · 网页、连接与实机测试](#area-w) | 5   | 14  | 2   | 21   |
| [G · 回合、任务与地图](#area-g)     | 4   | 4   | 0   | 8    |
| [C · 建档与角色预设](#area-c)       | 2   | 6   | 1   | 9    |
| [U · 入口、设置与可用性](#area-u)   | 2   | 11  | 5   | 18   |
| [S · 存档、记忆与后台任务](#area-s) | 0   | 9   | 5   | 14   |
| [R · 提示词、预设与世界书](#area-r) | 0   | 7   | 1   | 8    |
| [X · 工坊与插件](#area-x)           | 1   | 7   | 1   | 9    |
| [M · 素材与离线同步](#area-m)       | 0   | 10  | 5   | 15   |
| [Q · 工程与回归覆盖](#area-q)       | 0   | 2   | 2   | 4    |
| 合计                                | 14  | 70  | 22  | 106  |

<a id="area-w"></a>

## 网页部署、模型与图像请求、内容包和实机测试

2026-12-24 以 `c5ceb47` 为基线，使用仓库已有的组件夹具、模拟服务端响应、内存流和隔离的 fake-indexeddb。组件测试先写入另一页操作后的存储状态，再派发同名事件或切换会话。W02 另用真实 Chromium 双页复核，W03 和 W15 另用浏览器配额、表单与数据库复核。所有请求均由测试替身接收，没有连接生产服务，也未使用真实密钥或产生费用。计费、跨进程和线上服务端的后果按条件说明。各项状态见跟踪表。对照 `docs/reviews/2026-12-22-web-playtest-cross-repo-review.md`，授权冲突、旧批次管理等已有修复仍有效，本次覆盖多页、存储失败、活跃表单和当前游戏入口。

在复现包目录执行 `bash web-review/run-review.sh /path/to/front`，将参数替换为已安装依赖的目标仓库路径。实测 7 个文件共 24 个用例，结果摘录见 `web-review/results.txt`，各项复现入口见 `web-review/status.md`。脚本在临时目录复用目标版本的夹具并输出日志。用例断言审查时的异常现象，通过代表可复现。修复后应将断言换成各项验收条件。

<a id="w01"></a>

### W01 · P1 · 当前游戏完成五个回合，实机测试仍计为零

> **2026-12-24 复测 · 已修复**　[#203](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/pull/203) 合入后，在 [`ddca373`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/tree/ddca373dce5f4c07b7a92f9bc4e4e9d56639ce97) 复测。沿用初审的游戏页与模拟回合，连续五次提交后读到六个楼层、一次 `session_start` 和五次 `turn_end`。连续两次调用 `claimPlaytestRatingPrompt()` 分别返回 `true` 和 `false`。初审的计数和评价问题已修复。本次未连接真实模型或上传服务。

- **实测范围**　开启测试并参与，在真实 `GamePage` 连续输入并发送五次。以成功保存的回合替代模型与规则执行，实际调用 `FloorStore.commit` 写入五个新楼层。连开场共读回六层，实机测试库只有一条 `session_start`，没有 `turn_end`，首页评价资格返回 `false`。开发者拿不到核心体验的耗时、用量和成功率，玩家也收不到五回合评价。风险集中于开启实机测试的版本。
- **证据**　[`src/ui/App.vue:173-178`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/App.vue#L173-L178) 的两个游戏入口共用 `GamePage`。[`src/ui/components/game/GamePage.vue:230,242`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/components/game/GamePage.vue#L230) 调用 [`src/ui/lib/use-turn-controls.ts:226-228,278-280`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/lib/use-turn-controls.ts#L226-L228)。[`src/ui/lib/use-turn-game.ts:491-532`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/lib/use-turn-game.ts#L491-L532) 给插件发回合结束信号，未调用测试采集。[`src/ui/stores/game-store.ts:906-913`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/stores/game-store.ts#L906-L913) 仅在旧链路 [`src/ui/lib/game-pipeline.ts:1586`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/lib/game-pipeline.ts#L1586) 等处收尾。[`src/ui/lib/playtest-client.ts:685-691,789-790`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/lib/playtest-client.ts#L685-L691) 只在 `recordTurnEnd` 中增加评价计数并安排回合上传。回退也缺新入口的采集点，和 [`src/ui/components/home/PlaytestConsentCard.vue:31-34`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/components/home/PlaytestConsentCard.vue#L31-L34) 的说明不一致。
- **修复与验收**　在实际回合收尾处统一报告成功、失败和取消，按白名单提取耗时、模型用量及状态，回退只在成功后计数。避免写入提示词、历史或原始回复。回归新回合、重抽、取消、失败和回退，检查五次正常提交恰有五条结束记录，一天只触发一次评价，拒绝参与后无自动事件。

<a id="w02"></a>

### W02 · P1 · 在另一标签页退出实机测试后，本页仍采集并发送新事件

- **实测范围**　同账号同批次的 A 页已参与并成功清空上传积压。模拟 B 页关闭参与，持久化 `participate=false` 后在 A 派发 `storage`。A 的 `isPlaytestCollecting()` 仍为真。此后产生的 `player_action` 被写入本机，模拟的 `playtest/batch` 收到了这条新事件。这里测量的是撤回后产生的数据，与撤回前积压数据如何处理无关。
- **浏览器复核**　另在真实的同源双页、localStorage 与 IndexedDB 下运行采集模块，用本地身份和请求替身代替中心服。乙页实际调用退出逻辑，甲页收到 1 次浏览器原生 storage 事件，盘上参与为 false、内存采集仍为 true。写入一条新的“重新生成”事件后，本地批次接收器读到了它。取消和重新生成的实际入口在 [`src/ui/components/game/GamePage.vue:122-130`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/components/game/GamePage.vue#L122-L130)。
- **证据**　[`src/ui/lib/playtest-client.ts:331-334,464-526`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/lib/playtest-client.ts#L331-L334) 仅在账号、资格或服务端配置变化时刷新内存同意状态。[`src/ui/lib/playtest-client.ts:638-649`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/lib/playtest-client.ts#L638-L649) 写入前重复检查的仍是这一旧值。[`src/ui/lib/playtest-client.ts:1365-1373`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/lib/playtest-client.ts#L1365-L1373) 上传读取同一缓存，[`src/ui/lib/playtest-client.ts:1454-1477`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/lib/playtest-client.ts#L1454-L1477) 监听联网和隐藏，没有同步其他页面的授权变化。
- **修复与验收**　按账号及批次监听授权键变化、清空和删除事件。自动采集和实际发批前核对最新授权及版本，异步等待期间若撤回应停止。对主动反馈与已有积压单独定义处理策略。用两页回归撤回、重新参与、切号和积压上传，检查撤回后新增自动事件为零。

<a id="w03"></a>

### W03 · P1 · 本机存储已满时，撤回联系授权未发送且参与开关会恢复

- **实测范围**　先保存参与及允许联系，再模拟 `localStorage.getItem` 正常、`setItem` 抛 `QuotaExceededError`。关闭参与及联系后内存开关短暂关闭，模拟服务收到的撤回请求为零。重新取得相同服务端配置后两个开关都恢复为开。授权撤回可能长期丢失。
- **浏览器复核**　单独在临时 Chromium 用户上下文把本地存储填至浏览器上限。撤回时同意键真实抛出配额异常，采集暂时为 false，本地请求替身收到 0 次撤回。重新取得模拟配置后，采集回到 true，联系授权仍为 true。
- **证据**　[`src/ui/lib/playtest-client.ts:271-297`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/lib/playtest-client.ts#L271-L297) 忽略写失败，随后只要旧键还能读就用旧值覆盖内存。[`src/ui/lib/playtest-client.ts:544-574`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/lib/playtest-client.ts#L544-L574) 将待撤回记录暂存后立即调用 [`src/ui/lib/playtest-client.ts:965-976`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/lib/playtest-client.ts#L965-L976)，后者重新读盘，找不到待办便返回成功。[`src/ui/lib/playtest-client.ts:417-443`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/lib/playtest-client.ts#L417-L443) 处理配置刷新又读回原授权。与此前修复的服务端时间戳冲突不同，这条路径尚未发出请求。
- **修复与验收**　让持久化函数返回明确结果，写入失败时保留内存中的最新否决决定和待办，直接以本次决定同步服务端。提示用户本机保存失败并提供重试。模拟可读不可写、完全禁用存储、离线恢复和重新加载，检查重新授权前不会自动恢复参与。

<a id="w04"></a>

### W04 · P2 · 对话连接测试把直连失败显示成响应流损坏

- **实测范围**　网页默认关闭转发，编辑对话连接至本机模型，模拟浏览器抛出 `TypeError: Failed to fetch`。界面只显示「连接测试失败：模型请求失败或响应流损坏，请检查连接和请求参数」。玩家无法据此区分本机服务、跨域配置、混合内容和模型回复损坏。
- **证据**　[`src/ui/components/settings/ApiSection.vue:373-387,407-418`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/components/settings/ApiSection.vue#L373-L387) 用新回合传输测试。[`src/core/turn/transport.ts:524-535`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/core/turn/transport.ts#L524-L535) 将网络错误统一替换为通用错误，再调用 [`src/core/api/direct-transport.ts:194-220`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/core/api/direct-transport.ts#L194-L220) 时已无可识别的错误类型或网络信息。[`docs/reference/web-deployment.md:19-22,93`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/docs/reference/web-deployment.md#L19-L22) 明确约定了中文直连排障提示。
- **修复与验收**　保留脱敏的错误类型与实际传输渠道，按类型调用现有排障提示。分别模拟 localhost、非加密局域网、HTTPS 跨域、JSON 损坏和主动取消，检查提示准确且不回显密钥、请求头或响应正文。

<a id="w05"></a>

### W05 · P2 · 代理要求登录 Discord 时，界面提示更换上游密钥

- **实测范围**　开启服务端转发，按本仓后端协议模拟返回 `401 AUTH_REQUIRED`。对话连接测试提示「API Key 无效或与该服务不匹配」，NovelAI 出图提示「NovelAI 令牌无效或已过期，去设置里重填」。此时请求尚未进入上游，替换模型密钥无法解决问题。
- **证据**　[`server/security/proxy-auth.ts:160-166,190-196`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/server/security/proxy-auth.ts#L160-L166) 和 [`server/app.ts:311-318`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/server/app.ts#L311-L318) 区分代理未登录并返回错误码。[`src/core/turn/transport.ts:474-477`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/core/turn/transport.ts#L474-L477) 丢弃响应体，[`src/ui/components/settings/ApiSection.vue:410-418`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/components/settings/ApiSection.vue#L410-L418) 按状态码推定密钥错误。[`src/ui/lib/image-client.ts:262-266,540-550`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/lib/image-client.ts#L262-L266) 也只按 HTTP 状态决定主提示。
- **修复与验收**　仅在确实经过本项目代理且响应为已知代理错误时，展示重新登录、刷新资格或转发不可用提示。上游 401 保持供应商相关引导。回归对话、模型列表和出图的代理 401、上游 401、代理关闭与非 JSON 错误页。

<a id="w06"></a>

### W06 · P2 · 检索连接获取模型连续失败，却提示成功并列出聊天模型

- **实测范围**　在记忆检索中新增向量连接，让模型列表的两种鉴权尝试都返回 401。界面仍提示「已获取 4 个模型」，下拉显示 `gpt-3.5-turbo`、`gpt-4`、`deepseek-chat` 和 `qwen-turbo`。这些名称来自示例表，无法证明该检索服务支持它们。错误的选择可带入后续配置。
- **证据**　[`src/ui/components/settings/MemorySection.vue:146`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/components/settings/MemorySection.vue#L146) 提供入口。[`src/core/api/api-tools.ts:23-45,106-138`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/core/api/api-tools.ts#L23-L45) 在失败时返回 `source='fallback'`、示例列表和错误。[`src/ui/components/settings/ApiSection.vue:433-463`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/components/settings/ApiSection.vue#L433-L463) 忽略来源，列表非空即提示成功。
- **修复与验收**　只把远端成功结果标记为已获取。检索服务没有模型发现接口时允许手填，并保留错误原因。回归两种检索协议的 401、404、空列表、断网、第二种鉴权成功，确认示例聊天模型不会被当作已验证候选。

<a id="w07"></a>

### W07 · P2 · 向量与重排请求未执行超时，连接测试也无法主动取消

- **实测范围**　向量、重排各测一次。将「请求超时」设为 10 毫秒，让模拟服务保持挂起，再修改接口地址。120 毫秒后按钮仍显示「测试中」，两次传给 `fetch` 的 `signal` 均为 `undefined`。旧请求继续占用测试状态，切换草稿也无法立即测试新连接。
- **记忆召回复核**　在真实 `indexFloorMemory` 和 `recallFloorMemories` 中分别挂起模拟的向量写入、向量查询和重排请求。连接超时均设为 10 毫秒，120 毫秒后仍均未结束，主动取消才结束。[`src/ui/lib/floor-recall.ts:38-53,79-106`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/lib/floor-recall.ts#L38-L53) 等待请求返回后才可降级。[`src/core/memory/memory-store.ts:298-318`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/core/memory/memory-store.ts#L298-L318) 重建向量源时将超时写为固定值，[`src/core/api/embedding.ts:53-103`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/core/api/embedding.ts#L53-L103) 与 [`src/core/api/reranker.ts:73-122`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/core/api/reranker.ts#L73-L122) 只转发上层取消信号。修复 W07 时应同时验证保存记忆和正文生成，超时可降级，主动取消不继续组装。
- **证据**　[`src/ui/components/settings/ApiSection.vue:360-366,396-401,419-422,894-904,1017-1025`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/components/settings/ApiSection.vue#L360-L366) 创建并取消了控制器，却没把它传给两个检索函数。[`src/core/api/embedding.ts:53-56,71-91`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/core/api/embedding.ts#L53-L56) 和 [`src/core/api/reranker.ts:73-78,94-114`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/core/api/reranker.ts#L73-L78) 只转发外部信号，未应用该连接的超时参数。
- **修复与验收**　将草稿的取消信号贯穿限流等待和网络请求，在取得请求名额后按连接配置启动超时，结束时释放计时器。用延迟响应验证超时、修改、关闭、卸载、旧请求迟到以及新请求可立即启动。

<a id="w08"></a>

### W08 · P2 · 自动兜底在提交结果未知时重发生成请求，存在重复计费风险

- **实测范围**　仅在启用转发并选择自动模式时，模拟直连接口调用后返回网络错误，代理正常响应。主回合先提交 `/chat/completions`，再提交 `/api/llm/openai-chat/generate`，两份 POST 正文相同，记录的 `mainRequests` 却为 1。ComfyUI 同样先后提交 `/prompt` 和 `/api/image/comfy/prompt`。测试证实两次客户端提交。只有第一次已被上游处理、但响应丢失等条件成立时，才会出现重复任务或扣费。默认关闭转发时不触发。
- **证据**　[`src/core/api/direct-transport.ts:138-147,170-187`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/core/api/direct-transport.ts#L138-L147) 遇非取消的 `TypeError` 即再次提交，浏览器无法据此判断第一次是否已执行。[`src/core/api/transport.ts:114-138`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/core/api/transport.ts#L114-L138) 与 [`src/ui/lib/image-client.ts:948-975`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/lib/image-client.ts#L948-L975) 把生成 POST 放进同一回退逻辑。[`src/core/turn/transport.ts:405-414,436-473`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/core/turn/transport.ts#L405-L414) 在两次尝试外层仅记一次请求。
- **修复与验收**　自动探测优先使用无副作用请求。对可能计费的 POST，结果不明时让玩家确认重试，或仅在上游确实支持跨通道幂等键时复用同一键。把逻辑回合和实际发送尝试分开记录。用本地计数服务模拟接收后断连、预检失败、主动取消和 5xx，核对任务数及统计。

<a id="w09"></a>

### W09 · P2 · 直连和代理都失败时，后续生成仍被固定到代理三十分钟

- **实测范围**　启用自动兜底后获取模型列表，让直连抛网络异常、代理返回 401。接着使模拟直连恢复正常，发送主回合时仍只调用代理并再次收到 401。一次短暂离线或仅限列表接口的跨域问题，会令原本可用的聊天请求继续失败。
- **证据**　[`src/core/api/direct-transport.ts:23,82-99,124-129,181-187`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/core/api/direct-transport.ts#L23) 在代理尚未返回前就写入 30 分钟缓存，键只包含渠道和 origin。[`src/core/api/transport.ts:117-120,152-156`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/core/api/transport.ts#L117-L120) 对列表和生成复用同一渠道，同源下不同服务路径也会相互影响。
- **修复与验收**　仅在代理明确可用时缓存，按实际服务路径和操作隔离，联网、编辑地址或代理失效后允许恢复探测。回归两路都失败、列表不可直连但生成可用、同源不同路径、网络恢复和缓存到期。重试有副作用的操作时遵守 W08 的限制。

<a id="w10"></a>

### W10 · P3 · 以 fc 或 fd 开头的普通域名被误判为私网

- **实测范围**　网页自动模式下，`https://fc-models.example`、`https://fd-models.example` 被强制设为 `direct`，对照 `https://models.example` 则为 `auto`。符合该前缀且需要跨域转发的公网服务，即使已开启兜底也不会使用。
- **证据**　[`src/core/api/direct-transport.ts:57-72,124-129`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/core/api/direct-transport.ts#L57-L72) 在所有主机名上直接判断 IPv6 私网前缀，未先区分域名与 IPv6 地址。
- **修复与验收**　先识别并规范化地址类型，再按网段判断。覆盖普通域名、IPv4 回环、IPv6 回环、IPv6 本地地址和本地域名，验证只有实际本机或私网目标才强制直连。

<a id="w11"></a>

### W11 · P2 · Claude 持续发送心跳时，正文超时永远不会到达

- **实测范围**　模拟 Anthropic Messages 流，空闲超时设 35 毫秒，每 20 毫秒仅发送 `event: ping` 和 `data: {"type":"ping"}`。虚拟时间 120 毫秒内无任何正文，仍在等待。停止心跳 36 毫秒后才报「模型回复超时」。只要网关持续发心跳，失去进展的回合就要依赖玩家手动取消。
- **证据**　[`src/core/turn/transport.ts:233-258,459-465`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/core/turn/transport.ts#L233-L258) 在解析任意非空 `data:` 前刷新计时器。[`src/core/api/anthropic-messages.ts:199-274`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/core/api/anthropic-messages.ts#L199-L274) 对 ping 不产生文本或完成事件。现有 [`tests/core/turn/transport.test.ts:254-287`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/tests/core/turn/transport.test.ts#L254-L287) 覆盖了完全沉默的流。
- **修复与验收**　先解析事件，将心跳与正常的内容、推理、工具参数等进展分开，必要时分别设置首字和流中空闲期限。验证仅注释心跳、Claude ping、正常慢速内容和玩家取消，超时后只清理一次且不会自动重发。

<a id="w12"></a>

### W12 · P2 · 按部署文档把内容中心服设为服务器回环地址，会把玩家的登录弹窗引向本机

- **实测范围**　按 [`docs/reference/web-deployment.md:41`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/docs/reference/web-deployment.md#L41) 和 [`deploy/web/.env.web.example:8-10,32-34`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/deploy/web/.env.web.example#L8-L10) 的配置分支，留空 `VITE_PACK_SERVER_URL`，让 `POEM_PACK_SERVER_URL=http://127.0.0.1:8787`。用实际后端配置路由配合模拟弹窗，前端打开 `http://127.0.0.1:8787/api/v1/auth/discord/login`。远端玩家的回环地址指向自己的设备，这种配置无法完成登录。实测到弹窗目标为止，未发起真实 OAuth。使用公开中心服地址的配置不受影响。
- **证据**　[`server/content-pack-release.ts:1-16`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/server/content-pack-release.ts#L1-L16) 允许回环地址，[`server/routes/content-pack.ts:70-80`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/server/routes/content-pack.ts#L70-L80) 将服务端地址直接返回给浏览器，转发列表没有登录和轮询。[`src/ui/lib/discord-auth-client.ts:188-201,379-381,424-455`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/lib/discord-auth-client.ts#L188-L201) 用该地址打开登录、校验消息来源并轮询结果。
- **修复与验收**　分离后端访问上游的内部地址与玩家可达的公开 OAuth origin。配置接口只返回浏览器可达的地址，并同步示例文件与部署说明。覆盖同域反代、跨域公开中心服、服务器回环上游三种环境，检查登录、轮询和回调来源一致。

<a id="w13"></a>

### W13 · P1 · 一个标签页卸载内容包，另一个标签页续期后又将它装回

- **实测范围**　使用仓库生成的合成测试包和有效会话，在严格校验模式安装。模拟另一页完成卸载，删除共享包行和租约并派发 `storage`，确认包表为 0 行、运行时内容已卸下。模拟同一合资格账号 16 分钟后恢复联网并正常收到续期，包表重新变成 1 行，租约重建且状态回到 `ACTIVE_UNLOCKED`。用户的卸载选择被后台任务撤销。前提是中心服仍允许该账号续期。
- **证据**　[`src/ui/stores/content-store.ts:1755-1778`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/stores/content-store.ts#L1755-L1778) 在执行卸载的页面停止调度。另一页面收到 [`src/ui/lib/discord-auth-client.ts:165-179`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/lib/discord-auth-client.ts#L165-L179) 的租约删除通知后，[`src/ui/stores/content-store.ts:802-810,855-865`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/stores/content-store.ts#L802-L810) 仅锁定，仍保留原包记录。[`src/ui/stores/content-store.ts:759-779`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/stores/content-store.ts#L759-L779) 允许继续续约，[`src/ui/lib/pack-lease-scheduler.ts:106-130`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/lib/pack-lease-scheduler.ts#L106-L130) 在恢复联网或心跳触发。[`src/ui/stores/content-store.ts:905-921,952-965`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/stores/content-store.ts#L905-L921) 直接 `put` 原记录，未确认共享表中仍装着同一版本。已有 [`tests/ui/stores/protected-content-pack.test.ts:352-380`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/tests/ui/stores/protected-content-pack.test.ts#L352-L380) 测的是同页卸载与迟到续期。
- **修复与验收**　收到跨页租约删除时核对共享安装状态，若包已卸载则停止调度、清空当前包和运行时元数据。续约写事务内比较包 ID、版本和安装标识，只更新同一次安装且仍存在的这一行。回归双页卸载、另一页升级、同页迟到响应和单纯丢失租约后正常恢复。

<a id="w14"></a>

### W14 · P2 · 新批次同意卡继承上批次的 Discord 联系勾选

- **实测范围**　在首页参与批次 A 并勾选允许联系，不离开首页，模拟配置切到批次 B。新批次的同意记录为 `null`，卡片再次出现时复选框却已选中。玩家只点「参与」便会把旧选择应用到新批次，违反默认匿名的交互约定。
- **证据**　[`src/ui/components/home/HomePage.vue:226`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/components/home/HomePage.vue#L226) 保持同意卡组件挂载。[`src/ui/components/home/PlaytestConsentCard.vue:9-16,21-22,40-46`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/components/home/PlaytestConsentCard.vue#L9-L16) 仅用 `v-if` 切换内部节点，`contactable` 只初始化一次。[`src/ui/lib/playtest-client.ts:529-536,544-564`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/lib/playtest-client.ts#L529-L536) 将勾选值保存到当下账号和批次。
- **修复与验收**　按 `currentPlaytestScopeKey()` 重建组件或同步重置选择，每次展示未表态的新账号或批次均默认不勾。覆盖不离开首页即换批次、换账号、拒绝后再出现和重新登录。

<a id="w15"></a>

### W15 · P1 · 换号后仍能把原账号的反馈草稿与正文片段提交到新账号

- **实测范围**　在账号 A 下打开反馈、填写文字并勾选附带正文。模拟另一页切换至账号 B 后，表单没有关闭。此时点击提交，在 B 的本地反馈集合中读到了 A 的文字、玩家输入与正文。实测确认了本机归属错误。若 B 有上传资格，这条记录会进入 B 的待上传范围。未点击提交时不会自动发送草稿。
- **浏览器复核**　在 Chromium 中挂载真实反馈窗口和提交按钮，替换账号来源与请求端。甲填写合成反馈并勾选附带正文，切换为乙后点击提交。按账号读取 IndexedDB，甲有 0 份报告，乙有 1 份，内容包括甲的输入与虚构正文。这只证明本地串号，未测试线上接收。
- **证据**　[`src/ui/App.vue:202-212`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/App.vue#L202-L212) 的页面键不含 Discord 身份。[`src/ui/components/game/GamePage.vue:300-308`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/components/game/GamePage.vue#L300-L308) 把表单放在回合就绪条件之外。[`src/ui/components/game/PlaytestFeedbackModal.vue:40-50,73-84`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/components/game/PlaytestFeedbackModal.vue#L40-L50) 只在重新打开时清空草稿，提交未核对归属。[`src/ui/lib/playtest-client.ts:611-622,741-776`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/lib/playtest-client.ts#L611-L622) 在提交时重新取当前账号、批次及会话。[`src/ui/components/settings/PlaytestDataPanel.vue:41-49`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/components/settings/PlaytestDataPanel.vue#L41-L49) 对清空确认已有换号失效处理，可复用。
- **修复与验收**　打开时绑定账号、批次、会话版本与存档。发生变化立即关闭、清空正文授权并要求重新确认，提交前再校验一次。回归 A→B、A→B→A、批次切换、退出登录及异步提交中换号，确认两个账号的记录、摘录与上传载荷不会串用。

<a id="w16"></a>

### W16 · P2 · 测试关停后清空本地数据，会一并隐藏仍然有效的联系授权撤回入口

- **实测范围**　同意联系，产生记录，随后让测试关停。起初设置页可见联系开关。清空最后的本机测试记录后，实际同意状态仍为 `contactable=true`，整张测试卡却消失，玩家无法再从该入口请求撤回。触发条件是没有其他历史批次或待处理的冲突。
- **证据**　[`src/ui/components/settings/PlaytestDataPanel.vue:52-67,185-198`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/components/settings/PlaytestDataPanel.vue#L52-L67) 的卡片显示条件不含现有联系授权。[`src/ui/lib/playtest-client.ts:539-541,865-870,960-976`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/lib/playtest-client.ts#L539-L541) 在关停后关闭反馈入口，清空只处理本机记录，而撤回事务设计上独立于测试开关。[`docs/planning/2026-11-11-playtest-feedback-design.md:29`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/docs/planning/2026-11-11-playtest-feedback-design.md#L29) 承诺可随时撤回。
- **修复与验收**　只要仍有有效联系授权、待撤回请求或冲突，就保留可见的管理入口。清空本机记录时明确其对服务端授权的影响。验证关停前后、历史记录有无、清空、离线重试和重新登录等状态。

<a id="w17"></a>

### W17 · P2 · 收到上传限流后只记下退避时间，时间到了不会自动补传

- **实测范围**　提交一条反馈，让首次上传返回 `429` 和 60 秒重试提示。页面留在前台、没有新事件，推进虚拟时钟 600 秒后仍只有第一次请求。手动触发立即成功。若玩家继续停留且没有后续触发，反馈会继续积压。这里未观察到本机记录丢失。
- **证据**　[`src/ui/lib/playtest-client.ts:1326-1355,1411-1444`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/lib/playtest-client.ts#L1326-L1355) 设置 `backoffUntil` 后没有为上传安排到期回调。已排队的两秒合并计时器若在退避期内运行，会直接返回。[`src/ui/lib/playtest-client.ts:1454-1471`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/lib/playtest-client.ts#L1454-L1471) 只在联网或页面隐藏等时间再次触发，联网还会清零退避。相比之下，配置重试在 [`src/ui/lib/playtest-client.ts:872-886`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/lib/playtest-client.ts#L872-L886) 有专用计时器。
- **修复与验收**　为上传建立单个可取消的到期计时器，保存用户及批次，在重试前重验资格和授权。联网时保留服务端明确要求的最早重试时刻。回归 429、断网、时间到期、多个写入合并、切号及测试关停，验证既不提前发送也不会永久搁置。

<a id="w18"></a>

### W18 · P2 · 读取 ComfyUI 轮询正文时取消，已排队的出图任务没有收到停止请求

- **实测范围**　让 `/prompt` 返回任务 ID，`/history` 已返回 200 响应头，在读取 JSON 正文时触发取消并模拟浏览器的 `AbortError`。客户端返回 `bad-response`，只观察到提交和轮询两个请求，没有向 `/queue` 发出清理。上游可能仍继续占用设备。即使界面已单独记为已取消，也不能据此确认上游任务停止。
- **证据**　[`src/ui/lib/image-client.ts:766-773`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/lib/image-client.ts#L766-L773) 把读体失败统一变为 `undefined`。[`src/ui/lib/image-client.ts:1032-1035`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/lib/image-client.ts#L1032-L1035) 随即用 [`src/core/image/providers/comfyui.ts:497-503`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/core/image/providers/comfyui.ts#L497-L503) 将其判为无效响应，没有进入 [`src/ui/lib/image-client.ts:929-940`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/lib/image-client.ts#L929-L940) 的取消清理。[`src/ui/lib/image-client.ts:990-997`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/lib/image-client.ts#L990-L997) 在读取提交回执时也会丢失中断原因，此时可能还没取得任务 ID。
- **修复与验收**　在每次读取响应体后先检查中断，已知任务 ID 的用户取消走现有定向清理，未取得 ID 时明确说明状态未知。保留超时和主动取消的不同语义。覆盖等响应头、读正文、两次轮询之间、下载结果时取消，并确认不会停止别人的任务。

<a id="w19"></a>

### W19 · P2 · ComfyUI 取消清理没有时限，单个卡住的清理请求可阻塞后续出图

- **实测范围**　已入队任务在轮询阶段取消，模拟清理用的 `POST /queue` 挂起。出图超时设为 1 秒，推进虚拟时间 30 秒后调用仍未完成。该请求未传 `signal`，直到手动释放模拟响应才返回 `aborted`。实际出图队列串行处理，下个任务也会等待。
- **证据**　[`src/ui/lib/image-client.ts:823-847`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/lib/image-client.ts#L823-L847) 的删除、查队列、停止操作都没有独立限时，[`src/ui/lib/image-client.ts:929-940`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/lib/image-client.ts#L929-L940) 会逐步等待清理。[`src/ui/stores/scene-image-store.ts:600-606,843-852,885-891`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/stores/scene-image-store.ts#L600-L606) 在当前发送结束前不会处理下一条。与 W18 不同，此处已进入清理流程。
- **修复与验收**　给整段清理单独设置短时限，并始终释放队列。若无法确认上游状态，告知玩家检查 ComfyUI。分别挂起删除、查询、响应体和停止操作，验证当前任务在清理期限内结束，后续任务能启动。

<a id="w20"></a>

### W20 · P2 · 内容包升级显示失败，实际已写入新版，界面却仍使用旧版

- **实测范围**　严格模式安装合成包 1.0.0，升级 2.0.0 时仅让租约键写入抛 `QuotaExceededError`。安装函数返回异常，读回 IndexedDB 已是 2.0.0，内存内容与设置页绑定的 `activePackVersion` 仍是 1.0.0。用户会在失败提示下继续运行旧版，重启后则要处理新版与旧租约的不同步。
- **证据**　[`src/ui/stores/content-store.ts:1704-1737`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/stores/content-store.ts#L1704-L1737) 的数据库事务先清理关联数据、迁移并写入新包，事务提交后才调用 [`src/ui/lib/discord-auth-client.ts:146-155`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/lib/discord-auth-client.ts#L146-L155) 持久化租约。存储异常会跳过 `activateProtected`。[`src/ui/components/settings/ContentPackSection.vue:147-158,295-312`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/components/settings/ContentPackSection.vue#L147-L158) 将异常显示为安装失败。续期也存在先写包行再写租约的顺序，见 [`src/ui/stores/content-store.ts:952-959`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/stores/content-store.ts#L952-L959)。
- **修复与验收**　在切换版本前暂存可恢复的安装状态，保证任一写入失败后能回到旧版，或明确进入新版已落盘、等待恢复租约的状态，避免继续显示旧版已激活。回归首次安装、升级、续期中配额耗尽、恢复写权限和离线重启，检查数据库、激活版本、租约和提示一致。

<a id="w21"></a>

### W21 · P3 · 「全部数据在测试结束后 30 天内删除」没有说明本机副本会保留

- **实测范围**　记录带正文的主动反馈，关闭测试，将时间推进到结束后第 31 天，执行客户端启动流程和本机容量清理。仍可从本机读回完整摘录。测试只验证客户端存储，未验证中心服的清理任务。
- **证据**　[`src/ui/components/home/PlaytestConsentCard.vue:28-38`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/components/home/PlaytestConsentCard.vue#L28-L38) 将本机记录与上传放在同一段说明中，随后承诺删除全部数据。[`src/ui/components/settings/PlaytestDataPanel.vue:167-171,224-225`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/components/settings/PlaytestDataPanel.vue#L167-L171) 也未区分保留期限。[`docs/planning/2026-11-11-playtest-feedback-design.md:227-229`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/docs/planning/2026-11-11-playtest-feedback-design.md#L227-L229) 将期限约定在中心服。[`src/ui/lib/playtest-client.ts:624-630,865-870`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/lib/playtest-client.ts#L624-L630) 和 [`src/core/persistence/playtest-records.ts:266-293`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/core/persistence/playtest-records.ts#L266-L293) 仅按容量或人工清空管理本机数据。
- **修复与验收**　文案中明确中心服保留期、本机副本与删除入口。若也要求本机按期删除，应制定离线反馈和未上传记录的处理规则再实施。用超过保留期的带正文报告核验同意卡、设置页、导出及清空行为。

<a id="area-g"></a>

## 原卡回合、背包、任务与地图

审查入口为当前正式游戏 `GamePage.vue` → `use-turn-controls.ts` / `use-turn-game.ts` → `TurnSession` → `FloorStore`。核对了 `docs/reference/turn-replay.md`、`docs/reference/original-ui-on-floors.md` 与 12 月 22 日的交付验收。下列问题均在本次审查时待修。独立攻击由 [`src/core/turn/actions/combat.ts:8`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/core/turn/actions/combat.ts#L8) 明确关闭，[`src/core/turn/actions/index.ts:95`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/core/turn/actions/index.ts#L95) 拒绝执行，战斗按正常原卡回复处理。旧版战斗沙盒的 FP、掉落及临时召唤已有单独记录，不能据此判定当前正式版也有这些问题。

复现使用独立 Vitest 用例，隔离的 fake-indexeddb、合成地理资料与简化规则。涉及整轮的用例实际调用提示组装、TurnSession、状态补丁、交付核对和读回分支，模型回复为本地固定数据。命令在装好依赖的仓库根目录运行 `./node_modules/.bin/vitest run --config ../scratch/game-vitest.config.mjs --reporter=verbose`。测试断言当前异常行为，绿色表示异常可以复现。未使用私有原卡脚本或真实模型。以下归为既有机制的新边界问题，未将此前报告的历史缺陷重复计入。

<a id="g01"></a>

### G01 · P1 · 带旧润色记录的分支无法发起下一回合

- **实测范围**　完整本地回合及备份恢复。先正常生成一楼，存档标记中保留 `notes.rewrites[楼层ID] = "润色内容"`，再点发送。原档、导出后重导入的档均在准备阶段报「缺少 UpdateVariable 更新块」。本次请求没有发到模型，原进度保留。影响当前分支仍进入历史组装的任一旧润色楼，不限于末楼。
- **证据**　[`src/core/turn/preset-journal.ts:28-38`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/core/turn/preset-journal.ts#L28-L38) 用只含 `<gametxt>` 的串替换历史消息原文。[`src/core/turn/session.ts:292-296`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/core/turn/session.ts#L292-L296) 调用组装，[`src/core/turn/prompt/index.ts:67-80`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/core/turn/prompt/index.ts#L67-L80) 对该串运行 `historyText()`，而 [`src/core/turn/settle.ts:190,247-249`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/core/turn/settle.ts#L190) 强制存在更新块。现有 [`tests/core/turn/session.test.ts:15-17,186-209`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/tests/core/turn/session.test.ts#L15-L17) 替换了整段提示组装，只查传参，因此没有触发异常。
- **修复与验收**　保留原始协议串和结算依据，将润色正文单独作为已解析的阅读文本传给历史渲染与缓存。只允许在这条阅读路径替换正文。新增真实组装回归，覆盖旧档、恢复档、多个分支、两种直出模式，核对下一轮只包含新正文，变量和原始回复均不变。

<a id="g02"></a>

### G02 · P1 · 模糊交货任务即使全额退货也能发奖，同一件货能结多单

- **实测范围**　整轮提交后重新读档。任务目标为「向药商交付若干草药」。主角初有 20 株，先扣 10、药商收 10，再补回主角 10 并移除药商草药，最后完成任务并发奖。结果为正式保存，主角仍有 20 株，药商库存为空，金额增加 350。另一组让两笔同目标任务共用 1 株，扣 1、收 1、同时完成并各发 350，结果为正式保存、余额增加 700。明确数量任务无扣货时的对照为草稿。
- **证据**　[`src/core/turn/delivery.ts:940-997`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/core/turn/delivery.ts#L940-L997) 只看操作过程的累计扣减和入账是否大于零，没有核查净变化或回补。[`src/core/turn/delivery.ts:2563-2580`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/core/turn/delivery.ts#L2563-L2580) 对每笔模糊委托只取布尔结果，成功后没有登记该笔已经使用的数量。入口归于 [`src/core/turn/replay.ts:57-73`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/core/turn/replay.ts#L57-L73)，当前 UI 自由输入路径可达。
- **修复与验收**　与明确数量任务共用可核验的实物数量、回补与属性一致性检查。逐单分配并扣除已占实物，证据无法唯一分配时留草稿并提示补充交付目标。回归上述两组异常及单笔确实交货的正常组，失败时金额、任务和背包均保持父楼状态。

<a id="g03"></a>

### G03 · P1 · 复合任务使用混合数量写法时，第二项漏扣仍会结单

- **实测范围**　给现有任务目标「交付目标：草药×20、药瓶1个给药商」，主角持有 20 株草药和 2 个药瓶。只向药商转移 20 株草药，完成任务并加 350。读回正式楼，药瓶仍为 2，金额增加 350，任务已完成。
- **证据**　[`src/core/turn/delivery.ts:769-793`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/core/turn/delivery.ts#L769-L793) 专门解析带「交付目标」前缀的文本，正则只提取乘号格式，命中任何一项就直接返回，跳过 [`src/core/turn/delivery.ts:796-856`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/core/turn/delivery.ts#L796-L856) 的未解析成分检查。对新任务，[`src/core/turn/delivery.ts:2203-2227`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/core/turn/delivery.ts#L2203-L2227) 还可能将这个不完整的结果补写成结构化目标。12 月 22 日已验收的复合委托用例关注分批记账，这里在提取整单需求时就漏项。
- **修复与验收**　要求显式列表解析覆盖每个物品片段。剩余片段交给统一解析器或标记待确认。未能覆盖全单时避免自动固化部分结果。增加混用乘号和量词、调换物品顺序、缺其中一项、全部交齐四组回归。

<a id="g04"></a>

### G04 · P2 · 指定收货方的明确交付允许凭空多出同名物品

- **实测范围**　任务结构化目标为向药商交付草药 20 株。初始主角 20 株，药商 0 株，本轮只包含主角扣 20、药商入 30、完成及发奖 350。正式保存后主角为 0、药商为 30。没有其他来源或采集动作。
- **证据**　[`src/core/turn/delivery.ts:2375-2389`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/core/turn/delivery.ts#L2375-L2389) 在日常自由输入结单时将义务标记为 `exact: false`，[`src/core/turn/delivery.ts:1648-1693`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/core/turn/delivery.ts#L1648-L1693) 分别核对主角和接收方的最低数量，没有比较两边的相应实物量。测试中的显式 `DeliveryIntent` 严格路径不能覆盖一般玩家输入。
- **修复与验收**　按物品及各收货方对账，比较已扣实物和已分配的入库量。允许有来源证据的独立收入，对多余且无来源的同名入库要求修正。至少覆盖 20→20、20→30、同轮先采后交、多人收货及无关独立收入。

<a id="g05"></a>

### G05 · P2 · 开启总结隐藏历史后，已到期的世界书条目仍会注入

- **实测范围**　真实 `assemblePrompt` 加合成的总结投影。第一次在消息计数 8 时激活黏性为 2 的条目，记录到期值 10。下一轮没有再次命中关键词，原分支正常移除。同一条分支若总结隐藏前两轮，调试信息仍以 `sticky` 为由选中。模型继续收到本应过期的资料，且占用上下文预算。
- **证据**　[`src/core/turn/prompt/index.ts:151-158,180-188`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/core/turn/prompt/index.ts#L151-L158) 先去除总结覆盖的楼层，再传入世界书扫描。[`src/core/turn/prompt/world.ts:17-21,35,47`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/core/turn/prompt/world.ts#L17-L21) 同时把剩余消息数量当作黏性时钟。总结影响历史可见性，也意外回拨了时钟。
- **修复与验收**　将原始分支中的消息序号与可供扫描的内容分开传递，排除本地操作和讨论对时钟的影响。分别在隐藏、恢复、滚动总结及回退重抽时确认同一分支的到期点一致。

<a id="g06"></a>

### G06 · P2 · 旅行能进入有完整父路径的重名地点，抵达后却无法从该地出发

- **实测范围**　合成地理表有「甲-街口」「乙-街口」两个地点和一条甲到甲街口的可逆路线。从甲出发成功，保存的地点是「甲-街口」。再次打开路线时 `current` 为空，路线数为 0。仅在资料中存在重名或关键字冲突时触发，未核实发行包中重名分布。
- **证据**　[`src/core/turn/actions/world.ts:116-130`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/core/turn/actions/world.ts#L116-L130) 从末级名称开始匹配，命中多个地点便退出，未看上一级的甲或乙。[`src/core/turn/actions/world.ts:152-164,177-192`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/core/turn/actions/world.ts#L152-L164) 出发时只组装路径，没有校验落点能否反查到原 ID。[`src/ui/components/game/MapTravelTab.vue:56-76`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/components/game/MapTravelTab.vue#L56-L76) 对未定位玩家仅提供浏览。
- **修复与验收**　用完整规范化父链逐级消歧，出发前验证整条落点路径可往返。仍有多解时给出原因并拒绝本地移动。测试同名、别名冲突、同名不同父级和有正式方位后缀的地名。

<a id="g07"></a>

### G07 · P2 · 自定义纪元下可显示时间，却不能跨天旅行

- **实测范围**　`新历0488年-01月-01日-星期日-08:00` 可由 `floorTime` 读取，地图显示 1 天路线，执行 `travelPlan` 抛「请先核对世界时间格式」。收租内部也使用该解析器，但当前本地行动入口已关闭，未计作可触发的界面问题。影响非「某某纪元」格式且规则已接纳的日期，默认纪元不一定触发。
- **证据**　[`src/core/turn/starting-stat.ts:112-115`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/core/turn/starting-stat.ts#L112-L115) 按品牌写入纪元，[`src/core/turn/floor-context.ts:9-24`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/core/turn/floor-context.ts#L9-L24) 与 [`src/core/time/time-system.ts:124-139`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/core/time/time-system.ts#L124-L139) 接受自定义前缀。另一路 [`src/core/turn/actions/world.ts:19-25,68,187`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/core/turn/actions/world.ts#L19-L25) 强制前缀以「纪元」结束，前面至少一个字符。零天路线直接返回，进一步造成规则不一致。
- **修复与验收**　共用楼层时间解析器并统一严格公历合法性检查。对中性空串、自定义前缀、现行纪元、闰日、无效月末分别检查旅行、收租和界面显示。

<a id="g08"></a>

### G08 · P1 · 数组移动到不支持的目标时静默删除源元素

> **2026-12-24 本地复测 · 已修复**　使用 Alpha 4.3.7 和模拟回复重跑下方案例，保存及备份恢复后职业均为「甲、乙」，楼层提示数组下标无效。前导零和无效中间路径同样保留来源，后续金钱增量仍生效。目标改为下标 1 后得到「乙、甲」。回归用例见 [补丁测试](../../tests/core/turn/patch.test.ts) 和 [回合存档测试](../../tests/core/turn/session.test.ts)。

- **实测范围**　主角的职业为 `["甲","乙"]`。模型回复发出 `{"op":"move","from":"/主角/职业/0","path":"/主角/职业/-"}`，希望移到末尾。直接执行补丁后只剩「乙」，警告列表为空。整轮流程也保存成功，重新读档只剩「乙」。
- **证据**　[`src/core/turn/patch.ts:385-394`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/core/turn/patch.ts#L385-L394) 先删除来源再写目标。数组写入 [`src/core/turn/patch.ts:256-272,275-291`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/core/turn/patch.ts#L256-L272) 在非插入模式下只认长度和规范索引，目标为短横线时什么也没写且未抛错。结果通过校验并发布。现有 [`tests/core/turn/patch.test.ts:153-166,227-242`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/tests/core/turn/patch.test.ts#L153-L166) 明确仅允许插入或添加操作用短横线追加，也要求移动失败保留来源，缺少两种情形结合的回归。
- **修复与验收**　移动时验证每一级目标容器及数组下标。无法写入则整条操作回滚并记录警告。保持既有插入语义。测试目标为短横线、前导零、非法中间路径、有效索引及同数组内跨位移动，断言失败时来源和目标均不变，其他有效操作仍然执行。

<a id="area-c"></a>

## 正式版建档、角色预设与自定义条目

以下为 `__TURN_SOURCE__="pack"` 下的独立复现。导入导出入口是建档向导的「角色预设」JSON。使用真实 Vue 组件、Pinia、Dexie 和内存 IndexedDB，文件选择与下载在 jsdom 内模拟，内容包、规则与模型使用合成数据。仓库根目录执行 `./node_modules/.bin/vitest run --config ../scratch/create-vitest.config.mjs --reporter=verbose`。断言包含现有问题和正常对照。未重复计算暂停的大纲、旧游戏模式、历史工坊选择缺项及跨实例定时器。

**正常对照**　模拟第一次创建存档失败后，姓名和所选装备保留。并发重试只创建一个零楼，原连接 ID 保留。另在真实游戏页模拟首次自动发送失败，玩家选择「重新生成」后沿用原开场，最终只新增一楼，离开再进没有重复发送。该测试使用替代提示组装和本地传输，不验证远端提供者或发行包脚本。

<a id="c01"></a>

### C01 · P1 · 角色预设遇到同名冲突后，两种导入按钮都可能写入失败

- **实测**　已有「甲」，导入含新版「甲」和新角色「乙」的文件。点「覆盖冲突」抛 `DataCloneError`，只剩旧甲。重试点「跳过冲突」，写乙时同样报错。冲突条仍在，无失败解释。对照中无冲突的全部导出、清库、重新导入成功。
- **证据**　[`src/ui/components/create/PresetModal.vue:34,312-318,327-343,388-394`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/components/create/PresetModal.vue#L34) 把待确认数组放进深层响应式引用，再将代理对象直接传给 [`src/core/persistence/database.ts:2892-2894`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/core/persistence/database.ts#L2892-L2894) 的 IndexedDB 写入。常规保存已有去代理处理。
- **修复与验收**　确认前后统一转为可克隆的纯数据，整批事务提交并显示结果。用全冲突、混合冲突、无冲突三类文件验证两种选择及失败重试。

<a id="c02"></a>

### C02 · P2 · 残缺的角色文件能入库，加载报错前已改写向导

- **实测**　导入仅含 `{"name":"残缺档","difficulty":"creative"}` 的 JSON，列表出现该预设。原本未选难度，点加载后难度变成创造模式，随即抛 `TypeError`，没有完成加载。解析或写库失败的异常也被静默吞掉。
- **证据**　[`src/ui/components/create/PresetModal.vue:295-342`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/components/create/PresetModal.vue#L295-L342) 仅核对名称就保存。[`src/ui/stores/create-store.ts:3033-3063`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/stores/create-store.ts#L3033-L3063) 先应用难度，再解引用缺失的角色和物品字段。
- **修复与验收**　兼容旧版外壳后逐项校验结构，先生成完整候选再更新向导。用缺角色、缺清单和好坏混合文件验证错误能定位到对应项，失败不改原配置。

<a id="c03"></a>

### C03 · P3 · 同一文件里的重名角色会生成两条同名预设

- **实测**　向空库导入两名角色，预设名均为「甲」。没有冲突确认，库内出现两个不同 ID 的甲。此后按名称保存只匹配列表第一条，容易覆盖错角色。
- **证据**　[`src/ui/components/create/PresetModal.vue:60-70,312-318,327-342`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/components/create/PresetModal.vue#L60-L70) 比对的是导入前的列表，整个循环结束后才刷新。[`src/core/persistence/database.ts:316`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/core/persistence/database.ts#L316) 的名称索引允许重复。
- **修复与验收**　导入前同时检测批内和库内重名，让用户选择保留、重命名或覆盖，并以 ID 确定实际写入目标。验证重复导入同一份文件不会留下歧义。

<a id="c04"></a>

### C04 · P1 · 跳步只写身世、性格或外貌后，加载预设无确认覆盖

- **实测**　新向导从步骤条直接进入基础信息，未选难度或填姓名，先写身世、性格和外貌。此时 `hasDraftContent` 仍为假，直接加载另一份空白设定的预设，三段文字全部消失，没有替换确认。
- **证据**　[`src/ui/components/create/CreatePage.vue:237-241,349-363`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/components/create/CreatePage.vue#L237-L241) 可以跳步和打开预设。[`src/ui/stores/create-store.ts:2622-2636`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/stores/create-store.ts#L2622-L2636) 判断草稿时漏掉上述字段。[`src/ui/components/create/PresetModal.vue:98-121,138-154`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/components/create/PresetModal.vue#L98-L121) 据此跳过确认，[`src/ui/stores/create-store.ts:3064-3067`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/stores/create-store.ts#L3064-L3067) 覆盖文字。
- **修复与验收**　按本次加载实际会替换的字段与初始值比较，覆盖完整载入及仅主角载入。分别只填写一项，确认取消后内容仍在，空白新向导可直接载入。

<a id="c05"></a>

### C05 · P2 · 完整载入未选难度的预设会继承旧角色的点数

- **实测**　先保存一份未选难度的角色，再选择创造模式，完整加载先前预设。旧难度和 100 万点预算留在新角色上，难度步骤缺项为空。完整载入与「只载入主角」在此处混淆。
- **证据**　[`src/ui/stores/create-store.ts:2979-2983,3033-3037,481-487`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/stores/create-store.ts#L2979-L2983) 保存空难度为 `""`，完整加载直接调用选择方法，查不到 ID 就保留旧状态。草稿恢复在 [`src/ui/stores/create-store.ts:2802-2804`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/stores/create-store.ts#L2802-L2804) 已先清空旧值。
- **修复与验收**　完整载入时重置难度和点数，再应用已知档位。验证空难度、旧 ID、有效难度和只载入主角。

<a id="c06"></a>

### C06 · P2 · 编辑自定义物品时切换分类，确认后更改消失

> **2026-12-24 本地复测 · 已修复**　编辑时锁定大类，保留原 ID。核对三类条目的子类型、数量、点数、库副本和开局字段。

- **实测**　已选自定义装备「木剑」，点击编辑，改选「道具」并改名「蒲草」，点确认。表单关闭，装备仍为木剑，道具列表为空。
- **证据**　[`src/ui/components/create/CustomItemForm.vue:111-133,195-211`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/components/create/CustomItemForm.vue#L111-L133) 允许改分类，保留原 ID。[`src/ui/components/create/CreateStepSelections.vue:44-56`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/components/create/CreateStepSelections.vue#L44-L56) 按新分类调用更新。[`src/ui/stores/create-store.ts:1275-1283`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/stores/create-store.ts#L1275-L1283) 在新列表中找不到旧 ID，静默空操作。
- **修复与验收**　编辑时锁定类别，或原子移除旧记录并插入新类别。跨三种分类测试数量、点数和自定义库副本，失败时保留编辑内容。

<a id="c07"></a>

### C07 · P2 · 自定义物品表单残留前一件内容，连续创建道具可写成武器

> **2026-12-24 本地复测 · 已修复**　每次打开都初始化字段，新建只沿用上次成功创建的分类，子类型按该分类初始化。

- **实测**　编辑木剑，改名「取消稿」再取消。打开新建，名称仍是「取消稿」。另一组先创建一件道具再连续创建第二件，第二件未切分类，实际保存为道具类别、武器类型。
- **证据**　[`src/ui/components/create/CreateStepSelections.vue:58-65,217-225`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/components/create/CreateStepSelections.vue#L58-L65) 常驻同一个表单。[`src/ui/components/create/CustomItemForm.vue:132-175,309-312`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/components/create/CustomItemForm.vue#L132-L175) 取消时不重置，编辑项变空时不处理，成功时把类型设为武器却没有同步分类。
- **修复与验收**　每次打开按新建或编辑初始化全部字段，子类型须属于当前分类。测试取消后新建、连续建道具和技能，并核对库内与首楼字段。

<a id="c08"></a>

### C08 · P2 · 同名技能收取两份点数，首楼只保留第一份

- **实测**　加入两条不同 ID、同名「远眺」的自定义技能，各 50 点，描述分别为甲和乙。向导选中 2 条，正式首楼剩余点数减少 100，角色却只有一条「远眺」，仅保留甲的描述。
- **证据**　[`src/ui/stores/create-store.ts:684,697-701,1184-1192,1265-1268`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/stores/create-store.ts#L684) 按 ID 判重和计费。[`src/core/content/start-loadout.ts:156-170`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/core/content/start-loadout.ts#L156-L170) 按名称保留第一条，[`src/ui/lib/turn-creation.ts:55-60,74-95`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/lib/turn-creation.ts#L55-L60) 保存向导已扣费的余额及去重后的状态。名称唯一是既有规则，问题在于计费与落档口径不同。
- **修复与验收**　在选中、编辑改名、预设导入及最终建档时统一处理同名冲突，明确替换或保留后重新计费。比对向导条数、余额与零楼实际技能。

<a id="c09"></a>

### C09 · P2 · 角色改种族后，已失效的限定背景仍写入开场

- **实测**　使用标明「仅人类」的合成背景。以人类点击选中，返回基础信息改为自定义精灵。背景按钮已禁用，条件检查明确不通过，最终缺项却为空。读回零楼，种族为精灵，首条玩家输入仍含仅人类背景。仅含限制条件的内容包受影响。
- **证据**　[`src/ui/components/create/BackgroundList.vue:33-55,106-124`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/components/create/BackgroundList.vue#L33-L55) 在选择时判断限制。[`src/ui/stores/create-store.ts:1297-1301,1326-1350`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/stores/create-store.ts#L1297-L1301) 保留原选择，[`src/ui/stores/create-store.ts:305-322,342-361,2426-2440`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/stores/create-store.ts#L305-L322) 没有在最终校验时复查，[`src/ui/stores/create-store.ts:2314-2347`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/stores/create-store.ts#L2314-L2347) 继续把该背景编入开场。
- **修复与验收**　选项变化后提示原背景已不适用，提交前统一按实际角色值检查。测试改种族、身份、地点和核心，覆盖退回重选与载入旧预设，保留玩家自己编辑的开场草稿。

<a id="area-u"></a>

## 发行入口、设置和交互

正式构建把 `__TURN_SOURCE__` 固定为 `pack`（[`vite.config.ts:115-120`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/vite.config.ts#L115-L120)）。这里按“首页 → 原卡楼层 → 设置”的真实路径判断可达性。浏览器走查使用本地生产包、独立上下文和虚构数据。游戏内的布局与命中区另用合成规则构建。外部请求被测试夹具接管，未连接真实服务。

<a id="u01"></a>

### U01 · P1 · 云端预览锁没有覆盖正在使用的两条存档恢复入口

> **2026-12-24 复测 · 部分修复**　[#203](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/pull/203) 合入后，在 [`ddca373`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/tree/ddca373dce5f4c07b7a92f9bc4e4e9d56639ce97) 复测。沿用初审的 Web 构建开关和同一份合成备份，在两个独立的 Chromium 空库中验证。“存档管理 → 导入备份”弹出关闭提示，未触发文件选择。“设置 → 数据与备份”仍可确认恢复，重新查阅目录读到一份“审查样本”。[恢复逻辑](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/ddca373dce5f4c07b7a92f9bc4e4e9d56639ce97/src/ui/components/settings/TurnArchivePanel.vue#L109-L130) 仍需检查预览锁。

- **浏览器实测**　用测试公钥、`VITE_WEB_DEPLOY=true` 与 `VITE_WEB_PREVIEW_LOCK=true` 构建。空库点击首页“新建存档”会看到“还没开门哦”。关闭后从“存档管理 → 导入备份”选一份由项目导出函数生成的单楼样本，列表已出现“审查样本”，并提示“备份已单独保存”。在第二个空库从“设置 → 数据与备份 → 预检单档或批量备份”确认，显示“已恢复或保留 1 份存档”。两个入口均实际写库。没有安装匹配内容包时，导入档只读。
- **预期与影响**　[`docs/reference/web-deployment.md:81`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/docs/reference/web-deployment.md#L81) 约定预览期锁定新建与导入。当前只在部分界面提示关闭，访客仍可把备份写入预览站点。这个结果仅涉及本地存档入口，不能据此推断受保护内容可以解锁。
- **定位**　[`src/ui/App.vue:217-225`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/App.vue#L217-L225) 在楼层模式下不挂旧版全局管理器。实际路径 [`src/ui/components/shared/SaveManager.vue:84-88,613-639`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/components/shared/SaveManager.vue#L84-L88) 调到 [`src/ui/lib/use-turn-game.ts:722-729`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/lib/use-turn-game.ts#L722-L729)，批量路径在 [`src/ui/components/settings/TurnArchivePanel.vue:111-128,151-164`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/components/settings/TurnArchivePanel.vue#L111-L128)。两者均未检查预览状态。另有一处**静态确认**，已载入兼容规则时“新建存档”直接调用 [`src/ui/lib/use-turn-controls.ts:302-307`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/lib/use-turn-controls.ts#L302-L307)，同样缺少此检查。未用真实包新建。
- **修复与验收**　统一新建、选文件和最终写入前的可用性判断。保留查阅和备份导出。在开启、关闭两种构建下分别覆盖空库、有档、已载规则三种状态。锁定时验证存档数量、分支和草稿都未变化。现有 [`tests/ui/web-preview-lock.test.ts:109-151`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/tests/ui/web-preview-lock.test.ts#L109-L151) 找的是“导入存档”，没有走实际的“导入备份”。

<a id="u02"></a>

### U02 · P1 · 图像提示词页面选了独立模型，发送时却使用剧情连接

> **2026-12-24 本地复测 · 已修复**　两个模拟连接验证了插画提示词的模型与采样参数。显式绑定失效会中止请求，缓存命中不发请求。

- **隔离实测与静态核对**　使用真实楼层读取和提示词请求逻辑，替换规则与网络。在夹具中将对话模型设为 story-model、插画模型设为 image-model，后者温度为 0.15。拦截到的请求使用 story-model 和剧情采样温度 0.86。界面复现时配置对话连接甲，在“图像生成 → 提示词生成”选乙并修改温度。启用自动配图后收到含图像标记的新故事楼，或改用另一方言重画一张没有手写提示词的图。需要重新生成提示词时，所用连接来自对话选择，参数来自预设。乙上的独立配置不起作用。命中同方言缓存或有手写提示词的重画会跳过这次调用。
- **影响**　用户依据界面选择了接收场景资料和承担费用的服务，实际请求可能把正文与角色资料交给另一条已配置的连接。未发送真实请求，未认定有实际扣费。此项只涉及文字提示词请求，后续绘图服务另行配置。
- **定位**　[`src/ui/components/settings/image/ImagePromptCard.vue:109-118`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/components/settings/image/ImagePromptCard.vue#L109-L118) 明确让用户选模型与温度。[`src/ui/components/game/ChatFlow.vue:1163-1206`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/components/game/ChatFlow.vue#L1163-L1206) 自动入队，[`src/ui/stores/scene-image-store.ts:932-958`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/stores/scene-image-store.ts#L932-L958) 在缓存未命中时调用提示词生成。[`src/ui/lib/use-floor-surface.ts:174-175`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/lib/use-floor-surface.ts#L174-L175) 传入 `turn.ask`，[`src/ui/lib/scene-image-seams.ts:79-92`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/lib/scene-image-seams.ts#L79-L92) 调用它，[`src/ui/lib/use-turn-game.ts:271-283,607-643`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/lib/use-turn-game.ts#L271-L283) 读取 `selection.value` 和后台采样，未读取 `agents.image_prompt` 的模型和温度。
- **修复与验收**　选定唯一的配置来源。若继续独立选模型，应按该配置解析连接，失效时明确阻止请求。若产品决定复用剧情连接，移除无效选项并在授权前展示实际目标。用两条模拟连接分别断言请求目的地、采样参数和调用次数，另测缓存命中零次请求。

<a id="u03"></a>

### U03 · P2 · 从游戏打开图像设置，当前存档的外貌变化不可见

- **组件实测**　用实际 UI store 进入 `turn/card-demo` 再进图像设置，提供属于同一档的角色外貌副本。设置作用域正确返回 `card-demo`，列表却显示“当前没有进行中的存档”，没有本档工具栏。玩家无法查看差异、重置或将临时外貌提升为初始设定。数据仍存在。
- **定位**　[`src/ui/stores/ui-store.ts:108-123`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/stores/ui-store.ts#L108-L123) 为楼层档写 `turnSaveId`，[`src/ui/lib/use-floor-surface.ts:147-171`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/lib/use-floor-surface.ts#L147-L171) 的游戏侧也按楼层档取外貌。[`src/ui/components/settings/image/ImagePresetList.vue:83-88,114-118,327-341`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/components/settings/image/ImagePresetList.vue#L83-L88) 只检查旧的 `activeSaveId`。
- **修复与验收**　复用 [`src/ui/components/settings/turn-settings-scope.ts:8-16`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/components/settings/turn-settings-scope.ts#L8-L16)，异步载入后重新核对目标。验证甲、乙两档不同外貌，从游戏、创角、首页进入时，只有正确在玩的档能看到和重置本档记录。

<a id="u04"></a>

### U04 · P2 · 从游戏菜单离开时，排队或进行中的配图会无提示中止

- **组件实测与静态追踪**　模拟图像队列非空、文字生成已结束、没有未保存回复。挂载真实菜单并点“设置”，界面直接进入设置，未出现确认框。卸载清理会终止进行中的任务并移除未发出的排队记录。若请求已发出，服务端可能仍计费。测试验证了菜单与导航，未实际调用收费服务。
- **定位**　[`src/ui/components/game/GameMenu.vue:100-119`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/components/game/GameMenu.vue#L100-L119) 的楼层分支直接发出导航事件。接收方 [`src/ui/lib/use-turn-controls.ts:84,297-320`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/lib/use-turn-controls.ts#L84) 只看回合忙碌与未落盘回复。[`src/ui/lib/use-floor-surface.ts:181-195`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/lib/use-floor-surface.ts#L181-L195) 在清理时调用 [`src/ui/stores/scene-image-store.ts:666-680`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/stores/scene-image-store.ts#L666-L680) 的 `abortAll`。已有的 [`src/ui/lib/leave-game-guard.ts:19-47`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/lib/leave-game-guard.ts#L19-L47) 能识别图像队列。
- **修复与验收**　将检查接入会卸载页面、切档或重新建档的动作，单纯打开管理器不需要取消队列。分别验证待发、生成中、空队列三态，取消离开时任务和输入框保持原样，明确离开才中止。

<a id="u05"></a>

### U05 · P2 · 上一条连接的迟到响应覆盖当前模型列表

- **浏览器实测**　在“添加 API”中填写甲并点“获取模型”，让响应暂缓。取消、重新添加乙，填入乙的地址后释放甲的模拟响应。乙的下拉菜单出现仅属于甲的 `only-A-model`，并弹获取成功提示。用户可能把不适用的模型保存到乙。
- **定位**　[`src/ui/components/settings/ApiSection.vue:360-368,424-475,497-505`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/components/settings/ApiSection.vue#L360-L368) 的取消机制只管理连接测试。获取列表完成后无条件覆盖共用的 `apiModels`。底层 [`src/core/api/transport.ts:141-166`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/core/api/transport.ts#L141-L166) 已支持取消信号。
- **修复与验收**　按弹窗会话与地址、协议、密钥等建立请求身份，变更或卸载时取消，返回时核实身份，再更新列表、提示和加载状态。回归取消后重开、原地换地址与响应倒序，乙只能看到乙的结果。

<a id="u06"></a>

### U06 · P2 · 添加 API 连续提交会创建两条连接

- **浏览器实测**　使用虚构地址和模型，在首次写入完成前同步触发两次“保存”点击。列表出现两条同名、同模型、同地址的连接，并有两次“API 已添加”。这是对快速重复激活的可控模拟，未测普通双击的发生概率。
- **定位与影响**　[`src/ui/components/settings/ApiSection.vue:570-600,1086-1090`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/components/settings/ApiSection.vue#L570-L600) 没有提交中状态，每次新建都重新分配 UUID。[`src/ui/stores/api-source-store.ts:229-242`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/stores/api-source-store.ts#L229-L242) 按 ID 写入，两条记录分别有效，后续修改或删除其中一条会留下另一条。
- **修复与验收**　保存函数同步上锁，按钮联动禁用，在 finally 中释放。一次新建会话共用一个稳定 ID。推迟 IndexedDB 完成时间后连续按两次，验证只有一条记录、一次提示，失败后能继续修改和重试。

<a id="u07"></a>

### U07 · P2 · 剧情设置承诺的逐档规划已经停用，界面仍允许编辑

- **浏览器与静态核对**　设置中的“剧情系统”允许选偏向、主线、章节、雷点，且承诺在捏人页“剧情规划”逐档调整。但正式向导跳过第 7 步，起始楼也不会收到该规划。玩家无法按说明启用大纲或确认设置是否生效。雷点说明仅限大纲，不能把它当成一般正文过滤器。
- **定位**　[`src/ui/components/settings/PlotSection.vue:64-95,185-192`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/components/settings/PlotSection.vue#L64-L95) 与 [`src/ui/lib/create-options.ts:10-14`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/lib/create-options.ts#L10-L14)、[`src/ui/lib/turn-creation.ts:38-65`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/lib/turn-creation.ts#L38-L65) 的开关相互矛盾。[`docs/reference/original-ui-on-floors.md:18`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/docs/reference/original-ui-on-floors.md#L18) 已明确暂停规划。另一个“随机事件”开关在 [`src/ui/lib/floor-supplements.ts:96`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/lib/floor-supplements.ts#L96) 仍有调用，不应连带隐藏。
- **修复与验收**　设置与建档共用同一能力判断。关闭时保留原有偏好数据，隐藏或禁用无效控件并说明原因。分别测开关两态下的设置文案、步骤可达性及起始楼字段。

<a id="u08"></a>

### U08 · P2 · 设置中 18 个表单控件缺少辅助技术可读名称

- **浏览器实测**　默认主题、简体中文、1440 × 900，使用 axe-core 4.10.3。外观主题 3 个复选框，消息显示 9 个复选框及 1 个下拉框，输出美化 3 个复选框，素材 1 个复选框，图像生成 1 个下拉框。共 16 个复选框和 2 个选择框。以“消息显示”为例，“制作完成”和“新角色加入”在视觉上有文字，读屏遍历时无法仅凭控件名称区分。
- **定位**　[`src/ui/components/settings/MessagesSection.vue:47-75`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/components/settings/MessagesSection.vue#L47-L75)、[`src/ui/components/settings/ThemeSection.vue:122-149`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/components/settings/ThemeSection.vue#L122-L149)、[`src/ui/components/settings/BeautifierSection.vue:279-315`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/components/settings/BeautifierSection.vue#L279-L315)、[`src/ui/components/settings/assets/AssetRemoteSyncStrip.vue:67`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/components/settings/assets/AssetRemoteSyncStrip.vue#L67)、[`src/ui/components/settings/agent/AgentParamsCard.vue:247-260`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/components/settings/agent/AgentParamsCard.vue#L247-L260)。多个开关只把滑块放在 label 内，可见文字是兄弟元素。
- **修复与验收**　以原生 label 或 aria-labelledby 关联现有可见文字，重复行包含具体规则名。用键盘和读屏逐项确认名称、角色、状态可区分，复跑 label、select-name 规则。自动检测结果只对应采样状态。

<a id="u09"></a>

### U09 · P2 · 创建准备页和两处设置的小字对比度偏低

- **浏览器实测**　默认深色主题。390 × 844 的创建准备页“生成模式”和“本机配置检查”标题为 2.74∶1（12.8px 粗体）。1440 × 900 下输出美化的 2 个“正文”标签为 3.21∶1，图像生成的 9 个参数来源标签为 4.45∶1。共 13 个节点未到普通文字 4.5∶1 的 AA 要求。前两组差距更大。
- **定位**　[`src/ui/components/create/CreateReadiness.vue:106,137,209-218`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/components/create/CreateReadiness.vue#L106)、[`src/ui/components/settings/BeautifierSection.vue:293-315`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/components/settings/BeautifierSection.vue#L293-L315)、[`src/ui/components/settings/agent/AgentParamsCard.vue:247-510`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/components/settings/agent/AgentParamsCard.vue#L247-L510)。标题用了弱化文字颜色，标签有自己的底色，须按最终合成色验证。
- **修复与验收**　提升对应主题下的文字亮度，优先处理准备页。各主题分别测正常、悬停和选中状态，保留字号设置与背景混合后的对比度数据。按 WCAG 2.1 的 1.4.3 验收。

<a id="u10"></a>

### U10 · P3 · “关于”里的许可证链接缺少常驻可辨识样式

- **浏览器实测**　“关于”面板内三处许可证链接默认无下划线，与邻近文字的颜色对比仅 1.7∶1。悬停后才出现下划线，触屏上不易判断哪些文本可点。
- **定位与修复**　[`src/ui/components/settings/AboutSection.vue:62-76,138-141`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/components/settings/AboutSection.vue#L62-L76)。保留常驻下划线或等效的非颜色提示。使用触摸、键盘和默认鼠标状态核对三个链接，复跑 link-in-text-block。

<a id="u11"></a>

### U11 · P3 · 首页版本与“关于”中的引擎版本不一致

- **浏览器实测**　同一份生产包首页页脚显示 v4.0.0，“关于 → 引擎版本”显示 1.0.1。在没有安装内容包的环境也显示“复兴纪元”。反馈问题和判断内容包兼容性时，玩家可能上报错误版本。
- **定位**　[`src/ui/components/home/HomePage.vue:14,381-385`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/components/home/HomePage.vue#L14) 使用 [`src/core/index.ts:24`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/core/index.ts#L24) 的常量和固定纪元。[`src/ui/components/settings/AboutSection.vue:13,31`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/components/settings/AboutSection.vue#L13) 使用 [`vite.config.ts:118-120`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/vite.config.ts#L118-L120) 注入的 package.json 版本。
- **修复与验收**　统一读取引擎版本。确实需要展示两种版本时明确标注各自含义，纪元由当前内容包提供。空库和装包后分别检查页脚、关于与兼容性提示。

<a id="u12"></a>

### U12 · P2 · 剧情偏向只能用指针切换

- **浏览器实测**　在“剧情系统”中检查八个选项，均为没有关联表单控件的 label，tabIndex 为 -1，无选中状态语义。尝试聚焦“解谜”未成功。连续按 30 次 Tab 均未进入这些选项，用鼠标点击“解谜”则可切换。该交互缺陷独立于 U07 的配置生效问题。
- **定位与修复**　[`src/ui/components/settings/PlotSection.vue:72-82`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/components/settings/PlotSection.vue#L72-L82)。若继续保留此组控件，改为带标签的复选框或具有 aria-pressed 的按钮。测试键盘多选、取消和焦点可见性，保留原有鼠标操作。

<a id="u13"></a>

### U13 · P3 · 游戏顶栏唯一的菜单按钮命中高度不足 36 像素

- **浏览器实测**　用合成存档打开游戏页，在 320、390、768、899、900、1024、1440 像素宽度下实测。默认字号的按钮约 65 × 29 CSS 像素。在顶栏中心竖线逐像素调用 `elementFromPoint`，44 个采样点中约 30 个命中按钮或其后代，没有伪元素扩展。窄屏上设置、退回首页等操作依赖这个入口。
- **定位与修复**　[`src/ui/components/game/TopBar.vue:53-62,85-104`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/components/game/TopBar.vue#L53-L62) 的上下内边距各 4 像素。[`docs/design.md:147,613`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/docs/design.md#L147) 规定高度至少 36 像素。这是项目内的设计要求。给按钮设置最小高度，检查顶栏边界、长存档名、各字号和相邻点击区，按实际命中区域验收。

<a id="u14"></a>

### U14 · P2 · 另一标签页改一项设置会撤销本页已保存的其他偏好

- **浏览器实测**　同一个 Chromium 用户上下文打开两页，都进入“设置 → 外观主题”。甲页打开“减少动态效果”，两页共享的设置里已存为 true。乙页仅关闭“首页动态背景”，共享记录中“减少动态效果”随之变回 false，甲页仍显示开启，刷新后恢复“跟随系统”。用的是两张真实标签页。系统级减动效始终独立生效。
- **定位与影响**　[`src/ui/stores/settings-store.ts:167-183,467-478,581-613`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/stores/settings-store.ts#L167-L183) 每页启动读取一份配置，任意深层变化触发整份写回，没有合并其他页面已更新的键。例子中丢失的是两项互不相关的偏好。该项只复现普通设置，实机测试同意记录另见 W02。
- **修复与验收**　区分本页修改过的键，监听其他页面的变更，写入前按修订号合并，避免把旧快照整体覆盖到新版本。验证两页以相反顺序修改不同设置、同一项发生冲突、后台标签页重新激活及关闭重开，确保无关项始终保留。

<a id="u15"></a>

### U15 · P2 · 本地设置写入失败时界面仍显示修改已生效，刷新后无提示回退

- **浏览器实测**　在全新临时浏览器上下文中用独立测试键填满该站点的 localStorage，关闭默认开启的“首页动态背景”。监测到写设置键抛出 `QuotaExceededError`，页面显示已关闭，未出现保存失败提示，持久化值仍为 true。刷新后开关又开启。此次由浏览器实际拒写，未伪造异常。
- **定位与影响**　[`src/ui/components/settings/ThemeSection.vue:114-125`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/components/settings/ThemeSection.vue#L114-L125) 直接绑定内存值。[`src/ui/stores/settings-store.ts:581-613`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/stores/settings-store.ts#L581-L613) 持久化返回 false，自动保存的监听器未处理结果。局部设置的存储上限可能早于 IndexedDB 配额达到，单看整站可用空间不能保证写入。
- **修复与验收**　区分暂缓迁移、已处置实例和真正写失败。持续失败时保留当前会话的修改，清楚标记“仅本次生效”，提供安全重试。解除空间限制后重试，验证刷新值一致、连续修改不会产生大量重复提示。

<a id="u16"></a>

### U16 · P3 · 窄屏 API 空状态指向了错误的位置

- **浏览器实测**　390 × 844 下，设置页的提示写着“点击右上角「＋ 添加 API」”，实际按钮在说明下方，占满整行。看向右上角只会看到分区导航。添加功能可以正常打开。
- **定位与修复**　[`src/ui/components/settings/ApiSection.vue:647-658,773-781,1176-1188`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/components/settings/ApiSection.vue#L647-L658) 在宽度不超过 620 像素时重新排版，提示仍固定写“右上角”。直接使用可见按钮名指引，分别在窄屏、桌面和文字放大后确认文案仍准确。

<a id="u17"></a>

### U17 · P3 · 首次上手没有区分“保存角色”和“发送开场”的必要条件

- **浏览器与静态核对**　新用户在首页看到“添加 API”标为必须，建档准备页又标为可选。准备页顶部写“当前为演示级占位内容”，下方要求安装含原卡资料的内容包。用户容易误判无包时能否试玩、未配置付费连接时能否先保存角色。实测为空库和默认发行包，未用私有原卡完成首次开场。
- **定位**　[`src/ui/lib/onboarding.ts:178-183,197-205,264-270`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/lib/onboarding.ts#L178-L183) 按完成首次游玩给出提示。[`src/ui/components/create/CreateReadiness.vue:101-106,137-155,166-172`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/components/create/CreateReadiness.vue#L101-L106) 沿用 [`src/ui/components/shared/ContentStatusBanner.vue:118-132`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/components/shared/ContentStatusBanner.vue#L118-L132) 的占位描述。[`src/ui/lib/use-turn-creation.ts:69-77,84-101`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/lib/use-turn-creation.ts#L69-L77) 的检查允许先保存角色，在发送开场前补配连接，原卡规则仍须成功载入，见 [`src/ui/lib/turn-rules.ts:90-100`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/lib/turn-rules.ts#L90-L100)。
- **修复与验收**　首页和准备页共用分阶段说明。明确“创建角色需要可用内容包，发送开场需要对话连接”，在发行版缺包时直接给出安装入口。分别验证无包、有包无连接、已配连接三种状态，核对对应主按钮是否真的可用。

<a id="u18"></a>

### U18 · P2 · 获取模型后，键盘无法从返回列表中选择

- **浏览器实测**　在“添加 API”弹窗让当前连接正常返回 model-A 和 model-B 两个候选。聚焦模型框后依次按向下键和回车，输入值仍为空。按 Tab 后焦点跳到高级设置，候选消失。重新聚焦并点击首项能正常写入 model-A。用户仍可手写模型 ID。该现象没有切换连接，与 U05 的迟到响应无关。
- **定位**　[`src/ui/components/settings/ApiSection.vue:145-154,871-891`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/components/settings/ApiSection.vue#L145-L154) 的候选为两个普通 div，tabIndex 均为 -1，选择只监听 mousedown。文本框未标记 combobox 状态，列表没有向辅助技术提供活跃项。
- **修复与验收**　保留手输能力，采用原生可访问的候选控件，或补齐可编辑组合框的展开、关联与当前项语义。用上下键导航，回车确认，Esc 先收起列表再处理外层弹窗。分别检查键盘、指针、读屏和输入法组合状态。

<a id="area-s"></a>

## 存档、恢复、记忆与后台任务

以正式原卡入口和 `pod-if-turn-floors` 为范围。复查了存档选择、回退、新旧草稿、单档与批量备份、旧档润色、分支历史缓存、总结、手动记忆、插画和按档预设。各项状态见跟踪表。已核对 `docs/known-issue.md` 和 `docs/reference/turn-replay.md`，旧引擎的 `session-backup.ts` 记忆编号问题未计入。既有保护设计引起的恢复限制在 S06、S09 单独说明。

复现用例位于 `saves-probes/`。在已安装依赖的仓库根目录执行 `./node_modules/.bin/vitest run --config ../scratch/saves-probes/saves-vitest.config.mjs --reporter=verbose`，外置测试目录需能解析该仓库的 `node_modules`。用例以异常现状为断言，通过表示成功重现。Vue 挂载使用 jsdom，数据库使用隔离的 fake-indexeddb。回合用例替换模型传输、模板组装和私有规则，实际执行结算、存储、恢复。页面用例控制请求完成时机，单独用真实总结处理器与合成预设验证数据后果。未连接外部模型，未观察实际计费。

<a id="s01"></a>

### S01 · P2 · 使用物品等正常推进会取消后台总结，后续自动总结随之停下

> **2026-12-24 已修复**　使用物品只填入行动框。添加记忆或继续剧情时，自动总结可在原楼领取并收尾，连续剧情按最新一轮合并触发。切换分支或存档后，尚未领取的旧计划不再发送，已发请求只写原楼。主动取消后可在「场外讨论 → 总结」重试或删除。使用模拟模型和隔离存档验证了规划、请求、刷新三个阶段的推进及切档、锁包、取消与重试。见 [回合测试](../../tests/ui/lib/use-turn-game.summary.test.ts) 和 [领取测试](../../tests/core/turn/preset-journal.test.ts)。

- **实测触发**　开启预设的后台总结。剧情已保存、总结请求仍在等待时，打开背包并点「使用一件」。子楼保存成功，总结信号变为已取消。另用两层真实分支和总结处理器重放该时序，原任务落成 `failed / 总结已取消`，再触发自动总结未产生第二次请求。
- **影响与证据**　[`src/ui/lib/use-turn-game.ts:106-113,177-194,362-389,522-526,577-587`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/lib/use-turn-game.ts#L106-L113) 允许此时执行本地动作，却在楼号或版本变化时一律中止后台任务，取消时不显示提示。[`src/core/turn/preset-journal.ts:219-228,344-390`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/core/turn/preset-journal.ts#L219-L228) 会记录失败，并在同一插件、同一父链存在未完成记录时跳过自动任务。玩家需要主动到讨论记录重试或移除，已发请求可能产生费用。现有 [`src/core/turn/floor-store.ts:645-664`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/core/turn/floor-store.ts#L645-L664) 已支持按原楼层收尾。
- **修复与验收**　同档沿原分支推进时允许有效任务完成，按任务所属楼和租约校验落库，刷新仍包含该楼的当前分支。分别回归使用物品、添加记忆、发送下一轮以及主动取消。前三种应只完成一次，主动取消应保留失败记录并给出处理入口。

<a id="s02"></a>

### S02 · P2 · 默认选择行动会直接覆盖未发文字

> **2026-12-24 本地复测 · 已修复**　替换和直发前保护手写输入及待赠礼，追加保留原文。弹层重开后更换选项能保留手写前缀。

- **实测触发**　已有剧情选项时先写一段未发送的行动，打开「可选行动」，保留默认「替换填入」并点击「说话」。原文字立刻被替换，确认函数调用次数为零。代码还会清空待赠礼选择。
- **影响与证据**　[`docs/reference/original-ui-on-floors.md:9`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/docs/reference/original-ui-on-floors.md#L9) 要求替换待发送行动前确认。[`src/ui/components/game/TurnChoices.vue:21-25,50-65`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/components/game/TurnChoices.vue#L21-L25) 首次填入时丢弃原文字并传出 `immediate=false`。[`src/ui/components/game/GamePage.vue:231,269-276`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/components/game/GamePage.vue#L231) 接入同一处理器，[`src/ui/lib/use-turn-controls.ts:186-204,229-244`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/lib/use-turn-controls.ts#L186-L204) 只有立即发送才会询问。未发文字没有对应的已提交楼层可恢复。
- **修复与验收**　明确区分追加、替换和立即发送。替换非空手写内容或赠礼前复用现有确认逻辑，取消时保留文本、赠礼和焦点。回归首次选择、重复选择、手改后选择、追加、取消和直接发送。

<a id="s03"></a>

### S03 · P2 · 保存记忆等待向量服务时，用户后写的内容会被清空

- **实测触发**　在「记忆 → 添加记忆」写入「最初的线索」并保存。延迟向量索引返回，在仍可编辑的输入框中改成「更新后的线索」。索引返回后面板收起，新楼中只有最初的文字。再次点「添加记忆」显示空白。
- **影响与证据**　[`src/ui/components/game/MemoryPanel.vue:83-119,322-354`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/components/game/MemoryPanel.vue#L83-L119) 提交前复制正文、关键词和重要度，等待索引后无条件收起并清空输入。等待期间只禁用提交和取消，三个输入控件仍可写入。慢速服务或离线回退会放大时间窗口。
- **修复与验收**　保存期间锁定这三个控件，或检查编辑修订号，仅清除已保存的版本。模拟慢响应、索引失败改走本地和用户继续编辑，验证展示的成功状态与落库内容一致，后写文本可保留。

<a id="s04"></a>

### S04 · P2 · 记忆召回数量允许负值，实际可接近全量

- **实测触发**　在「设置 → 记忆 & 缓存」把每轮最大召回数手工输入为 `-1`。浏览器标记数值越界，设置模型仍为 `-1`。本地关键词模式给出 65 条记忆，召回函数返回 64 条，超过界面上限 50。
- **影响与证据**　[`src/ui/components/settings/MemorySection.vue:84-103,119-129`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/components/settings/MemorySection.vue#L84-L103) 直接双向绑定。[`src/ui/stores/settings-store.ts:578-597`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/stores/settings-store.ts#L578-L597) 正常情况下自动保存变更。[`src/ui/lib/floor-recall.ts:20-25,97-106`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/lib/floor-recall.ts#L20-L25) 把负数传给 `slice(0, count)`，从末尾倒数截取。[`src/ui/lib/floor-supplements.ts:70-85,121-130`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/lib/floor-supplements.ts#L70-L85) 将结果作为提示材料，可能增大上下文、费用和提供给模型的历史范围，最终实发数量仍取决于上下文预算。快照上限也存在相同录入缺口，[`src/ui/components/game/SnapshotPanel.vue:45-52`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/components/game/SnapshotPanel.vue#L45-L52) 的负上限会过滤全部未标记快照，不会删除数据。
- **修复与验收**　在设置载入、改动和实际消费三处共用有限整数规范化。召回数限制 5 至 50，候选数介于召回数与 100，快照数 10 至 50。回归空值、负数、小数、超大值、旧设置重载，检查最终召回集合和快照显示。

<a id="s05"></a>

### S05 · P2 · 合法英文叙事会被当作凭据，回复与草稿同时无法保存

- **实测触发**　让模型返回普通正文 `The bearer of this letter arrives.` 和合法空变量补丁。解析与结算完成，正式写入报「楼层中含有凭据」，草稿也未落库。重试同一候选仍失败。
- **影响与证据**　[`src/core/turn/floor-backup.ts:36-54`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/core/turn/floor-backup.ts#L36-L54) 对所有字符串执行相同检查，英文短语 `bearer of` 也命中。[`src/core/turn/floor-store.ts:780-784,930-934`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/core/turn/floor-store.ts#L780-L784) 在正式楼与草稿入库前复用校验。[`src/core/turn/session.ts:399-438`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/core/turn/session.ts#L399-L438) 返回带完整候选的内存草稿，[`src/ui/lib/use-turn-controls.ts:57-64`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/lib/use-turn-controls.ts#L57-L64)、[`src/ui/components/game/TurnComposer.vue:78-101`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/components/game/TurnComposer.vue#L78-L101) 仅允许重试、查看或丢弃，不能就地修正文案。刷新会失去本次未保存的回复，之前的正式进度仍保留。
- **修复与验收**　保留结构化认证字段和高置信凭据的拒绝策略，区分普通叙述与认证上下文。针对无法通过检查的候选提供仅内存修正、重新校验与结算入口。并测普通英文叙述、真实格式的虚构凭据、备份往返，确保正常正文可保存且认证信息不会写入。

<a id="s06"></a>

### S06 · P2 · 过期草稿不拦新请求，却占用新回复唯一的草稿位置

- **实测触发**　先保存一楼和对应草稿，再从另一写入路径回退至开局，形成过期草稿。下一次生成能发出请求，返回格式异常时，新回复只留下内存草稿，数据库中仍是旧草稿。页面提示「已有其他草稿，请先处理」，而此时显示的是新的未落盘回复。
- **影响与证据**　[`src/core/turn/floor-store.ts:770-801,1046-1059`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/core/turn/floor-store.ts#L770-L801) 的预检允许版本不同的草稿，实际保存又无条件拒绝不同标识。[`src/ui/lib/use-turn-game.ts:106-113,249-258,449-459,675-689`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/lib/use-turn-game.ts#L106-L113) 在旧草稿过期时允许正常发起请求。旧记录保护符合 [`tests/core/turn/floor-store.test.ts:365-386`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/tests/core/turn/floor-store.test.ts#L365-L386) 的设计，缺口在于玩家发起新请求前没有可持久化位置。此条件可见于已存在过期草稿的档，或不支持 Web Locks 时另一个标签页持有较早的视图。普通单标签页不会主动对未处理草稿开放回退。
- **修复与验收**　让过期草稿和当前待处理回复分开存储，或在发起请求前要求玩家明确处理过期草稿。回归旧稿保留、失败回复刷新恢复、旧页面尝试再次写入和成功提交，不能静默覆盖任何一份回复。

<a id="s07"></a>

### S07 · P2 · 组装期间存档已推进，仍会发送基于旧进度的请求

- **实测触发**　在提示组装返回前插入另一次合法提交。新进度已经落库，旧回合仍调用传输一次。返回有效回复后正式提交与草稿保存都被版本检查拒绝，旧回复仅存内存。用例在同一数据库上确定性安排两次操作顺序。
- **影响与证据**　[`src/ui/lib/save-tab-lock.ts:101-106`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/lib/save-tab-lock.ts#L101-L106) 在无 Web Locks 环境放行。[`src/core/turn/session.ts:169-175,291-305,441-462`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/core/turn/session.ts#L169-L175) 早期读取版本，经过异步检索和组装后仅检查草稿。[`src/core/turn/floor-store.ts:770-777`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/core/turn/floor-store.ts#L770-L777) 不复核活动指针，实际传输前 [`src/core/turn/transport.ts:440-449`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/core/turn/transport.ts#L440-L449) 只得到预设检查回调。最终事务保护了新进度，但失效请求仍可能计费。此项不要求存在过期草稿。
- **修复与验收**　提交传输和限流排队结束时均读取最新指针与当前草稿，在请求已失效时提前停止。保留落库时的版本检查。分别在组装中、排队中、请求已真正发出后三个时间点推进另一标签页，前两者应无请求，后者应保护新进度并提供回复复制入口。

<a id="s08"></a>

### S08 · P2 · 允许写入的深层变量会让整档无法备份或删除

- **实测触发**　给测试回复附加一条合法的 `insert` 操作，以 `/资料` 为目标，值为 124 层单键对象。正式结算并提交成功，读回时字段存在。随后单档导出和删除预检均报「楼层数据嵌套过深」。即使回退到开局，导出仍失败。另用 125 层的运行时扩展直接提交，结果相同。
- **影响与证据**　[`src/core/turn/patch.ts:316-319,416-425`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/core/turn/patch.ts#L316-L319) 允许保留根扩展，[`src/core/turn/floor-store.ts:930-934`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/core/turn/floor-store.ts#L930-L934) 把单个楼层的 `data` 作为深度零。[`src/core/turn/floor-backup.ts:42-55,223-237,323-337`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/core/turn/floor-backup.ts#L42-L55) 在整个备份上用相同的 128 层限制，额外计入 `floors → 数组元素 → data` 三层。[`src/core/turn/floor-store.ts:385-396,818-821`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/core/turn/floor-store.ts#L385-L396) 会读取全部分支并强制生成备份。触发数据较极端，一次命中即可影响整档迁移与清理。
- **修复与验收**　按各业务对象统一深度起点，独立限制备份容器，兼容现有已保存的合法楼层。对边界值执行正式提交、导出、恢复和删除预检，加入已回退至其他分支的情形。超过限制的数据应在提交前明确拒绝。

<a id="s09"></a>

### S09 · P2 · 缺少匹配内容包时，遗留草稿或中断插画可使存档无法清理

- **实测触发**　在有未处理草稿的旧版本档上打开只读查阅。可以读到已提交正文，不能查看或处理草稿，导出的 JSON 也不包含草稿。删除预检要求使用原版本打开。另在没有进行中请求的隔离库里保留一条上次会话的 `generating` 插画，预检同样拒绝。主动载入图像库后该行才归为中断，预检恢复正常。
- **影响与证据**　[`docs/reference/turn-replay.md:124-128`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/docs/reference/turn-replay.md#L124-L128) 已说明临时草稿不进备份、删除前要处理草稿。[`src/ui/components/shared/SaveManager.vue:844-879`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/components/shared/SaveManager.vue#L844-L879) 和 [`src/ui/lib/use-turn-game.ts:213-217`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/lib/use-turn-game.ts#L213-L217) 将不匹配存档限制在只读入口，[`src/ui/components/game/TurnArchiveReader.vue:55-71,123-142`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/components/game/TurnArchiveReader.vue#L55-L71) 只读已提交分支。[`src/core/turn/floor-store.ts:811-826`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/core/turn/floor-store.ts#L811-L826) 对两类未完成记录均拒绝删除。[`src/ui/lib/use-floor-surface.ts:147-150,181-202`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/lib/use-floor-surface.ts#L147-L150)、[`src/ui/stores/scene-image-store.ts:363-377,406-420`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/stores/scene-image-store.ts#L363-L377) 的遗留任务对账依赖载入存档。若原版内容包不再可用，正常管理界面缺少恢复路径。
- **修复与验收**　保留保护性检查。在持有独占存档锁且确认无活跃任务后，提供不执行规则的草稿查看、复制、显式丢弃与中断任务对账，再走现有备份核验。回归无旧包、真正有其他标签页在生成、玩家取消清理、成功核验四种情况。

<a id="s10"></a>

### S10 · P3 · 删除恢复档再导入原文件，已删除档的预设偏好重新生效

- **实测触发**　第一次导入文件，给恢复档单独保存温度 0.6。下载并核验备份、删除该恢复档，确认读不到旧进度。把默认温度改为 0.8，再导入最初文件。新建的恢复档显示独立偏好，温度仍为 0.6。
- **影响与证据**　[`src/core/turn/floor-backup.ts:388-397`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/core/turn/floor-backup.ts#L388-L397) 根据文件摘要生成稳定标识。[`src/core/turn/floor-store.ts:865-885,890-916`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/core/turn/floor-store.ts#L865-L885) 清除楼层和媒体，[`src/ui/components/game/TurnSaveRemoval.vue:102-122`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/components/game/TurnSaveRemoval.vue#L102-L122) 额外清理插件确认。[`src/ui/lib/turn-presets.ts:24-33,117-125,195-204`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/lib/turn-presets.ts#L24-L33) 仍保留独立数据库中按档保存的偏好并优先使用。文档 [`docs/reference/turn-replay.md:124`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/docs/reference/turn-replay.md#L124) 规定重复导入保留偏好，未明确删除后重新导入的语义。这里记录的是删除后的残留行为，既有恢复档正常重复导入时保留偏好符合约定。
- **修复与验收**　明确删除是否同时清理该档专属偏好。建议删除成功后按档清理并提示清理失败，或在确认框说明保留范围、提供单独清除入口。分别验证普通重复导入、删除后重导、其他档及全局偏好不受牵连。

<a id="s11"></a>

### S11 · P3 · 旧档润色在只读查阅和目录预览中退回原文

- **实测触发**　在末楼原文「向南」的存档上保留旧版 `notes.rewrites`「改写后抵达雪地」。当前聊天投影采用润色版本，只读正文和目录仍显示「向南」。数据仍在库中，未发生正式正文删除。
- **影响与证据**　[`docs/reference/original-ui-on-floors.md:8`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/docs/reference/original-ui-on-floors.md#L8) 要求保留旧档润色显示。聊天和快照的取值见 [`src/ui/lib/turn-chat.ts:114-116`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/lib/turn-chat.ts#L114-L116)、[`src/ui/components/game/SnapshotPanel.vue:130-135`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/components/game/SnapshotPanel.vue#L130-L135)。只读分支名称与正文见 [`src/ui/components/game/TurnArchiveReader.vue:22-33,134-141`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/components/game/TurnArchiveReader.vue#L22-L33)，目录见 [`src/core/turn/floor-store.ts:440-470`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/core/turn/floor-store.ts#L440-L470) 和 [`src/ui/components/settings/TurnArchivePanel.vue:175-185`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/components/settings/TurnArchivePanel.vue#L175-L185)，三者直接使用原文。缺少旧卡时，玩家只能看到过时版本。此项与 G01 的下一轮提示组装错误发生在不同路径。
- **修复与验收**　共用按楼号读取有效润色正文的展示函数，再执行显示过滤。回归旧档、恢复后重映射的楼号、兄弟分支、空润色文本和只读查看，不改原始回复与活动指针。

<a id="s12"></a>

### S12 · P3 · 总结重试累计请求和用量，却漏记前次工具调用

- **实测触发**　第一次总结返回空正文，第二次重试成功。两次传输均报告一次工具调用和 7 个输出 token。最终记录显示后台请求 2、输出 token 14、工具调用 1。已知调用次数应为 2。
- **影响与证据**　[`src/core/turn/preset-journal.ts:132-152,360-388`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/core/turn/preset-journal.ts#L132-L152) 累加请求数与用量后展开最后一次的指标，覆盖此前的 `toolCalls`。[`src/core/turn/transport.ts:403-420`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/core/turn/transport.ts#L403-L420) 记录单次工具调用，[`src/core/turn/diagnostics.ts:29-57`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/core/turn/diagnostics.ts#L29-L57) 按最终记录汇总，导致当前分支统计少计。文档 [`docs/reference/turn-replay.md:120`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/docs/reference/turn-replay.md#L120) 明确该报告仅供诊断。
- **修复与验收**　按现有用量累计规则处理工具次数，区分明确零次、未知值、未真正发起请求。回归首次失败再成功、多次失败、普通文本回退，以及导出诊断时的未知值表示。

<a id="s13"></a>

### S13 · P3 · 插画中止已经落库，迟到的成功结果仍会覆盖中止记录

- **实测触发**　在返回图片字节后暂停本地摘要计算，调用正文的中止操作。返回值为 `aborted`，数据库状态为 `failed / aborted`。放行摘要计算，等队列结束，同一条记录改成 `done`，中止原因消失。用例使用现有图片服务替身与真实队列、存储，未调用真实出图服务。
- **影响与证据**　[`src/ui/components/game/SceneImageSegment.vue:446-449,486-494`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/components/game/SceneImageSegment.vue#L446-L449) 在生成状态显示中止操作。[`src/ui/lib/scene-image-seams.ts:454-466,563-570,644-657`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/lib/scene-image-seams.ts#L454-L466) 在上游完成后仍异步处理字节。[`src/ui/stores/scene-image-store.ts:653-660,843-880,1016-1023`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/stores/scene-image-store.ts#L653-L660) 只在失败路径保护中止状态，成功路径直接整行写入。时间窗口较窄，会造成用户确认结果与刷新后记录不一致。
- **修复与验收**　明确何时进入无法取消的保存阶段。若仍允许中止，在成功写入前原子核对任务归属和中止状态。若选择接收已完成的产物，应及时停用中止按钮并明确提示。回归传输中、摘要中、保存中和切档时的状态变化。

<a id="s14"></a>

### S14 · P3 · 记忆重要度筛选与卡片颜色的分档不同

- **实测触发**　分别保存重要度 7 与 4 的记忆，筛选「重要度 ≥7」可以找到 7，卡片却使用中档样式。筛选「重要度 4-6」可以找到 4，卡片却使用低档样式。
- **影响与证据**　[`src/ui/components/game/MemoryPanel.vue:127-134,368-372`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/components/game/MemoryPanel.vue#L127-L134) 使用 7 和 4 两个分界，[`src/ui/components/game/MemoryPanel.vue:192-196,282,386`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/components/game/MemoryPanel.vue#L192-L196) 使用 8 和 5。原始分值和召回权重不受此展示差异影响。
- **修复与验收**　让筛选、列表和详情共用同一个分档函数。以 3、4、6、7、8 为边界，逐项核对可见范围和颜色。

<a id="area-r"></a>

## 玩家预设、提示词、世界书与记忆

2026-12-24 在 `c5ceb47` 的 `pack` 入口下启用网页严格校验开关，以合成内容包、样例角色和内存 IndexedDB 运行组件及引擎。独立挂载的组件共享测试数据库，模拟两个页面先后提交。替换了解锁、原卡资料加载、服务响应等外部依赖，未接触真实内容或调用任何线上服务。下述「正文材料」指 `userLore` 返回的待注入文本，首回合请求验证截至 `TurnSession.prepare`。受保护预设的完整预览限制、停用的旧 Agent 配置和未接入的记忆压缩均按设计排除。

在复现包目录执行 `bash preset-review/run-review.sh /path/to/front`，参数为已安装依赖的仓库。单 worker 实测 5 个文件、13 个用例，8 个复现下述问题，4 个为正常对照，1 个补充 W07。结果与状态见 `preset-review/results.txt` 和 `preset-review/status.md`。问题用例通过表示异常可复现，修复后应反向断言。

对照结果　个人提示词正文、角色、深度及未知扩展经导出重导保持一致。取消切换保留编辑内容，单档覆盖、另一档跟随、恢复跟随符合预期。世界书异序号下移正常，拒绝放弃修改时编辑框保留。六条记忆限取五条，失效绑定走本地关键词，选中的五条进入实际提示，预览和复用原选择均未额外请求服务。

<a id="r01"></a>

### R01 · P2 · 新档预设校验通过，首次生成却因缓存策略与协议不匹配而失败

- **实测范围**　创角选择 OpenAI Chat 连接，在个人预设中把新档默认设为「缓存直出」，策略选「Claude Messages 缓存断点」。本机验证报告「已核对连接协议」，同配置新档的首回合却在发送前被拒绝。保持策略改用 Claude 连接，或保持原连接改用通用前缀，均能完成请求规划。
- **证据**　[`src/ui/components/create/CreatePage.vue:365-376`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/components/create/CreatePage.vue#L365-L376) 将连接传给助手。[`src/ui/components/settings/TurnPresetOptions.vue:59-74`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/components/settings/TurnPresetOptions.vue#L59-L74) 提供上述组合。[`src/ui/lib/turn-presets.ts:438-447,477-506`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/lib/turn-presets.ts#L438-L447) 无存档校验构造请求时漏传 `cache`。实际生成在 [`src/core/turn/session.ts:270-290,320-329,343-346`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/core/turn/session.ts#L270-L290) 加入策略，经 [`src/core/turn/transport.ts:294-303`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/core/turn/transport.ts#L294-L303) 拒绝。协议限制已有说明，见 [`docs/reference/turn-replay.md:68`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/docs/reference/turn-replay.md#L68)。
- **修复与验收**　让新档校验与正式生成共用策略检查。覆盖直出、通用前缀和两种显式策略，分别匹配及错配连接，切换连接后重新校验。校验与首回合应给出一致结果。

<a id="r02"></a>

### R02 · P2 · 另一页刚保存的同名配置方案可被无确认覆盖

- **实测范围**　先打开 A、B 两档的预设助手。A 把温度 0.2 保存为「同名」，B 再以温度 0.8 保存「同名」。两次都提示成功，确认框调用次数为零，重新载入只剩 0.8。受影响的是同一内容包内跨档共用的命名方案。
- **证据**　[`src/ui/components/settings/TurnPresetPanel.vue:178-189,280-304`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/components/settings/TurnPresetPanel.vue#L178-L189) 仅凭打开时的名称列表决定是否确认。[`src/ui/lib/turn-presets.ts:146-157,210-215`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/lib/turn-presets.ts#L146-L157) 按包和名称直接执行 `put`，未核对提交时是否已有该名称。
- **修复与验收**　首次保存使用只新增的写入。重名时读回现有版本并询问，覆盖时再核对版本。验证另一页新增、确认期间又修改、取消覆盖及另存一份，确认前保留原方案。

<a id="r03"></a>

### R03 · P2 · 世界书条目保存失败，随后修改其他条目会顺带提交失败的草稿

- **实测范围**　改写甲的正文并模拟首次存储失败。页面提示「保存失败」后关闭编辑框，数据库和正文材料仍是旧文。只取消启用乙，甲的失败草稿也落库并出现在正文材料中。玩家无法从上一次错误判断哪些内容已生效。
- **证据**　[`src/ui/components/settings/WorldBookEditor.vue:549-576`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/components/settings/WorldBookEditor.vue#L549-L576) 先改本地数组并关闭弹窗。[`src/ui/components/settings/WorldBookSection.vue:324-336`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/components/settings/WorldBookSection.vue#L324-L336) 捕获写入失败只显示提示。下一次开关操作在 [`src/ui/components/settings/WorldBookEditor.vue:475-479,649-664`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/components/settings/WorldBookEditor.vue#L475-L479) 再提交整个本地副本。
- **修复与验收**　分开保留已提交版本与编辑草稿。失败时保留可重试的编辑框，撤销时恢复已提交版本。回归一次失败后取消、切换其他条目、刷新及显式重试，只有重试成功后甲的新文才可进入正文。

<a id="r04"></a>

### R04 · P2 · 只改世界书条目名称也会拆散带逗号的关键词

- **实测范围**　导入单个字面关键词 `["青,城"]`。改名前「青」不触发，「青,城」触发。编辑时只改名称并保存，数据库变成 `["青","城"]`，单独输入「青」也带入该条正文材料。含英文逗号的短语及正则量词均会经过同一拆分逻辑。
- **证据**　[`src/ui/components/settings/WorldBookEditor.vue:527-534,549-561`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/components/settings/WorldBookEditor.vue#L527-L534) 将主词和辅助词用逗号连接，保存时无条件按逗号拆开。[`src/core/content/worldbook-loader.ts:82-101`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/core/content/worldbook-loader.ts#L82-L101) 按数组逐词匹配，主关键词任意一个命中即可触发。
- **修复与验收**　采用按词编辑的控件或可无损往返的格式。未编辑关键词时直接保留原数组。对带逗号的短语、正则及辅助关键词，验证改名、改正文、导入后直接保存均保持原数组和触发结果。

<a id="r05"></a>

### R05 · P2 · 世界书误填字符串关键词也能导入成功，多个存档无法生成

- **实测范围**　在「导入 ST 世界书」选择一个格式有误的 JSON，其中一条将 `key` 写成字符串 `"驿站"`。界面提示已导入并写入本机。两个独立档仅输入「观察」，均在正式请求组装时报 `key.map is not a function`。在世界书列表里禁用这一条后恢复。受影响的范围是读取该自定义书的档，正常数组格式可用。
- **证据**　[`src/ui/components/settings/WorldBookSection.vue:133-180,205-214`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/components/settings/WorldBookSection.vue#L133-L180) 检查了 `entries` 容器。[`src/core/content/worldbook-import.ts:25-35`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/core/content/worldbook-import.ts#L25-L35) 直接接受非空的 `key`。[`src/ui/lib/floor-supplements.ts:60-69`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/lib/floor-supplements.ts#L60-L69) 读取共享书库，[`src/core/turn/prompt/user-lore.ts:103-123`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/core/turn/prompt/user-lore.ts#L103-L123) 调用 [`src/core/content/worldbook-loader.ts:86-100`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/core/content/worldbook-loader.ts#L86-L100) 的数组操作。与 [`docs/reviews/2026-11-14-ui-ux-audit.md:180`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/docs/reviews/2026-11-14-ui-ux-audit.md#L180) 已处理的缺少条目表不同，本例有条目表，字段类型不符。
- **修复与验收**　落库前逐条校验字段，错误定位到条目和字段，保留同名旧书。已存在的异常条目应能跳过、修正或禁用。测试主词、辅助词的错误类型及合法数组，确认一条坏记录不会中断其他档的组装。

<a id="r06"></a>

### R06 · P3 · 同序号条目上下移无效，仍显示已保存

- **实测范围**　导入两条未填排序号的记录，系统给甲、乙都填了 100。点击甲的「下移」，出现「世界书已保存」，数据库与正文材料仍为甲、乙。改用 50 和 100 的对照组可正常交换。
- **证据**　[`src/core/content/worldbook-import.ts:34`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/core/content/worldbook-import.ts#L34) 默认排序号为 100。[`src/ui/components/settings/WorldBookEditor.vue:386-388,629-647`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/components/settings/WorldBookEditor.vue#L386-L388) 仅交换数值，两个相同值互换后顺序不变。[`src/core/turn/prompt/user-lore.ts:126-129`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/core/turn/prompt/user-lore.ts#L126-L129) 也按这个值排序。
- **修复与验收**　遇到相同排序号时调整组内顺序并持久化，或重排相关记录的序号。核对三个同序号条目连续上移、下移、重开编辑器和正文材料的顺序。

<a id="r07"></a>

### R07 · P2 · 两个页面分别修改世界书的不同条目，后保存的一页撤销前一页的修改

- **实测范围**　两个独立的 Pinia 实例从同一测试数据库打开同一自定义书。A 改甲，确认新文已经写入。B 只改乙，两边都收到保存成功。重读后甲恢复原文，只有乙保留新文，正文材料也同步回退。全程没有写入失败。
- **证据**　[`src/ui/components/settings/WorldBookEditor.vue:371,649-664`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/components/settings/WorldBookEditor.vue#L371) 克隆本地副本，保存时整书提交，只有更换书 ID 才重新载入。[`src/ui/stores/worldbook-store.ts:144-163`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/stores/worldbook-store.ts#L144-L163) 给副本加时间戳后直接覆盖整行，未检查读取以来的改动。
- **修复与验收**　按条目 UID 在事务内读取最新版本并合并独立修改，修改同一条时提示冲突，保留待提交文本。用两个实例验证异条合并、同条冲突、另页删除后旧页再保存，不允许已删除内容无提示复活。

<a id="r08"></a>

### R08 · P2 · 两份同名个人预设无法区分，创角中途更换默认也不会提示

- **实测范围**　导入两份文件名都为「演出.json」、正文要求不同的个人预设，下拉列表显示两个「演出」。以第一份完成创角准备检查，再模拟另一页更改默认。换成异名预设会要求重新检查，换成第二个「演出」则允许建档，开场请求只包含第二份的文字。用合成首楼代替角色属性计算，实际调用创角检查、建档、预设解析和组装。
- **证据**　[`src/ui/lib/turn-presets.ts:239-251`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/lib/turn-presets.ts#L239-L251) 按内容区分预设，显示名来自文件名。[`src/ui/components/settings/TurnPresetPanel.vue:74-83`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/components/settings/TurnPresetPanel.vue#L74-L83) 未区分同名个人条目。[`src/ui/lib/turn-presets.ts:162-173`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/lib/turn-presets.ts#L162-L173) 的创角摘要省略 ID，[`src/ui/lib/use-turn-creation.ts:99-103,113-130`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/lib/use-turn-creation.ts#L99-L103) 仅比较名称和互动选项是否存在。[`src/ui/components/create/CreatePage.vue:161-175,319-328`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/components/create/CreatePage.vue#L161-L175) 仍用检查时的名称向玩家说明开场设置。
- **修复与验收**　同名条目提供版本或可改写的区分名。将实际预设 ID 和有效配置版本带入创角摘要，提交前校验，变化时保留角色并要求重新确认。覆盖异名切换、同名切换、同 ID 改内容与未变更四种情况。

<a id="area-x"></a>

## 创意工坊、本地插件与楼层存档

从首页和游戏的扩展管理入口追到按档选择、插件命令、消息回填、告知注入、恢复备份与卸载。依据 [`docs/reference/original-ui-on-floors.md:36-37`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/docs/reference/original-ui-on-floors.md#L36-L37) 和 `docs/reference/plugin-authoring-guide.md`。使用独立 jsdom 页面、仓库的 `floorPage` / `worldFloor` 夹具和内存 IndexedDB，全部使用合成输入。未运行外部插件、联系工坊服务或连接模型。运行 `./node_modules/.bin/vitest run --config ../scratch/extensions-vitest.config.mjs --reporter=verbose`，绿色表示能重现所列现象。已知的主题推送、退出事件投递和旧档告知快照问题见 [`docs/known-issue.md:48-50`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/docs/known-issue.md#L48-L50)，未重复计入。另有一例在同一个 Vue 更新周期内连续写入两条回填时只保留最后一条，尚未证明正常插件帧会在同一周期内连续交付，因此不单独列为缺陷。

<a id="x01"></a>

### X01 · P2 · 同一扩展管理页默认选中两个不同存档

- **实测范围**　从首页打开，已有旧档和新档且未指定当前档。挂载两个真实面板，社区扩展默认选新档，本地插件默认选旧档。玩家从上半页切到下半页继续设置时容易误改另一档。同名存档的两个选择器都只展示名字，更难辨认。
- **证据**　[`src/core/turn/floor-store.ts:402-405,440-445`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/core/turn/floor-store.ts#L402-L405) 按更新时间升序返回，[`src/ui/lib/floor-plugin-saves.ts:10-21`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/lib/floor-plugin-saves.ts#L10-L21) 保持顺序。[`src/ui/components/workshop/CommunityExtensionSettings.vue:33-50,100-107`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/components/workshop/CommunityExtensionSettings.vue#L33-L50) 翻转并优先使用 `ui.turnSaveId`，[`src/ui/components/workshop/PluginManagerSection.vue:158-168,334-341`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/components/workshop/PluginManagerSection.vue#L158-L168) 原序取第一个且忽略该值。两者由 [`src/ui/components/workshop/ExtensionManagementPage.vue:82-90`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/components/workshop/ExtensionManagementPage.vue#L82-L90) 同页挂载。
- **修复与验收**　由父组件管理选中存档，进入时优先当前档，其次最近更新的档，同名时加日期或短编号。回归首页进入、游戏菜单进入、同名多档及用户切换后两面板的实际写入目标。

<a id="x02"></a>

### X02 · P2 · 本地插件读取存档失败仍显示旧档或声称没有存档

- **实测范围**　在已有缓存列表时让读取方法返回失败，真实插件面板仍默认选中「上次档」，无失败提示。冷启动没有缓存时直接进入「尚无可配置的存档」。玩家无法判断是读取失败还是档案丢失。
- **证据**　[`src/ui/components/workshop/PluginManagerSection.vue:170-184,332-347`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/components/workshop/PluginManagerSection.vue#L170-L184) 吞掉异常并执行默认选择。[`src/ui/stores/plugin-store.ts:557-560`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/stores/plugin-store.ts#L557-L560) 只在成功时替换列表。[`src/ui/components/workshop/PluginSaveEnableList.vue:36-48`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/components/workshop/PluginSaveEnableList.vue#L36-L48) 发现缓存已存在便不再读取。社区面板已有失败态和重试按钮。
- **修复与验收**　复用社区面板加载与失败策略。失败时明确提示并暂时禁用写入，重试成功后根据最新目录重选。覆盖已有缓存、空缓存、选中档已删除三种情况。

<a id="x03"></a>

### X03 · P2 · 停用或卸载插件后，遗留告知可长期堵住其他插件

- **实测范围**　在同一楼向甲的告知队列正常写入 16 条，随后只让乙生效。此时提示组装选中 0 条，乙追加第 1 条即返回 `QUOTA`。下一回合也不会消费甲的旧告知。停用后再卸载甲，面板既不把它列为已装，也不把它列为「已启用但未安装」。备份恢复同样会保留告知并清空启用列表。
- **证据**　[`src/ui/lib/plugin-floor-storage.ts:42-62,122-132`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/lib/plugin-floor-storage.ts#L42-L62) 对入队按分支所有插件计数，对出队只选择生效插件。[`src/core/turn/floor-store.ts:961-976`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/core/turn/floor-store.ts#L961-L976) 仅消费选中告知。[`src/ui/stores/plugin-store.ts:533-543,591-599,656-671,693-695`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/stores/plugin-store.ts#L533-L543) 停启和卸载均保留告知。[`src/core/turn/floor-backup.ts:421-444`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/core/turn/floor-backup.ts#L421-L444) 保留告知并重映射楼层。[`src/ui/components/workshop/PluginSaveEnableList.vue:157-185,207-215`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/components/workshop/PluginSaveEnableList.vue#L157-L185) 只列缺失且仍启用及已安装的插件。
- **修复与验收**　明确区分可投递和暂停的队列，限制活动队列及总存储，并让用户按来源查看和清理滞留告知，无须重装或删除其他数据。覆盖停用、卸载、重新授权、导入后未安装，以及重新启用时不重复投递。

<a id="x04"></a>

### X04 · P1 · 插件回填行动会关闭玩家正在编辑的记忆，丢失未保存文字

- **实测范围**　挂载游戏页，玩家行动输入「看地图」，进入记忆面板，点「添加记忆」并输入尚未提交的文字。通过插件运行时的回填接口传入「询问店主」。行动框正确保留两行，未自动发送，但记忆窗无提示关闭，重新打开编辑器内容为空。测试从运行时待回填字段进入，未加载实际第三方插件帧。
- **证据**　[`src/ui/lib/plugin-host.ts:298-309`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/lib/plugin-host.ts#L298-L309) 只检查忙碌和存档。[`src/ui/stores/plugin-runtime-store.ts:263-267,435-437`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/stores/plugin-runtime-store.ts#L263-L267) 写待回填字段，[`src/ui/lib/use-floor-surface.ts:69-71,106-115,204-210`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/lib/use-floor-surface.ts#L69-L71) 对普通模态编辑不阻塞，调用 `floor.close()` 后才改输入。[`src/ui/components/game/GamePage.vue:352-361`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/components/game/GamePage.vue#L352-L361)、[`src/ui/components/shared/AppModal.vue:109,134`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/components/shared/AppModal.vue#L109) 随关闭销毁子组件。[`src/ui/components/game/MemoryPanel.vue:22-26,322-346`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/components/game/MemoryPanel.vue#L22-L26) 以组件局部变量保存未提交内容。
- **修复与验收**　将外部回填与玩家主动离开面板的逻辑分开。存在编辑任务时保留面板与焦点，提示已追加行动，或暂存至编辑结束再处理。测试记忆、变量和物品编辑，确认原行动和编辑草稿都在，切档丢弃旧请求，始终由玩家发送。

<a id="x05"></a>

### X05 · P2 · 插件赠送同名物品会覆盖原有整组耐久和属性

- **实测范围**　经过真实命令翻译、楼层编辑及 `player.inventory` 回读。先给 5 枚耐久 60、力量 5 的银环，再追加 1 枚同名耐久 2、力量 1 的银环。6 枚全部显示为耐久 2、力量 1。[`docs/reference/plugin-authoring-guide.md:218`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/docs/reference/plugin-authoring-guide.md#L218) 约定同名只叠数量。
- **证据**　[`src/core/plugins/floor-plugin-commands.ts:89-92,306-311`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/core/plugins/floor-plugin-commands.ts#L89-L92) 合并原卡物品时使用旧字段，却无条件写入本次附带的插件字段。[`src/core/plugins/floor-plugin-fields.ts:83-89,93-102`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/core/plugins/floor-plugin-fields.ts#L83-L89) 按角色和物品名把后来的字段覆盖在整个堆叠上。转交在 [`src/core/plugins/floor-plugin-commands.ts:322-333`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/core/plugins/floor-plugin-commands.ts#L322-L333) 走相同的附加字段更新，建议一并验证。
- **修复与验收**　先判断目标已有物品，再同时选择原卡字段和插件字段的处理策略。按作者文档，同名追加时保留旧字段，明确的 `item.update` 才替换。回归同名异属性、目标为空、同名转交、主动更新及回退后的两套库存。

<a id="x06"></a>

### X06 · P2 · 限时状态写入两小时，插件回读却得到空时长和回合单位

- **实测范围**　插件用 `status.add` 创建持续 2 小时的「防护」。楼层中的「剩余时间」为「2小时」。插件再读 `player.statusEffects` 时获得 `remainingTime: null`、`timeUnit: "回合"`、`durationText: "2小时"`。文字还在，依赖标准数值单位的插件会误判或无法计算到期时间。
- **证据**　[`src/core/plugins/plugin-commands.ts:530-547`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/core/plugins/plugin-commands.ts#L530-L547) 和 [`src/core/plugins/floor-plugin-commands.ts:271-277`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/core/plugins/floor-plugin-commands.ts#L271-L277) 接收数值与单位，写入可解析字符串。[`src/ui/lib/turn-overview.ts:133-139`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/lib/turn-overview.ts#L133-L139) 只保留文字，[`src/ui/lib/floor-characters.ts:165-173`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/lib/floor-characters.ts#L165-L173) 将所有状态一律投影为空时长、回合单位。[`src/core/types/types.ts:1288-1300`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/core/types/types.ts#L1288-L1300) 把无法解析的原文单独留给 `durationText`。
- **修复与验收**　对分钟、小时和回合的标准格式还原结构化时长，保留条件截止语句，明确区分永久、零时长和无法解析。测试三种单位、永久、按条件解除和后续 `status.update` 往返。

<a id="x07"></a>

### X07 · P3 · 「清除全部数据」的确认范围大于实际删除范围

- **实测范围**　提交带一次性告知的楼层，在插件管理中调用清除本档数据。数据袋和待发送队列均为空，正常新回合没有再读取该告知，但已提交楼层的 `runtime.selection.pluginNotes` 仍包含原文。测试把该楼保存的选择传入已有的重放补充接口，插件仍启用时得到原告知。当前正常游戏页面未找到直接调用此重放模式的按钮，不能推断正常下一轮会再次发送。
- **证据**　[`src/ui/components/workshop/PluginSaveEnableList.vue:100-123`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/components/workshop/PluginSaveEnableList.vue#L100-L123) 的确认文案承诺清除本存档全部数据。[`src/ui/stores/plugin-store.ts:576-584`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/stores/plugin-store.ts#L576-L584) 仅清三类笔记。[`src/ui/lib/floor-supplements.ts:104-120,127-130`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/lib/floor-supplements.ts#L104-L120) 将已选文本持久保存，重建时优先使用历史选择。[`src/core/turn/session.ts:238-260`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/core/turn/session.ts#L238-L260) 的受保护预设重放使用该路径。
- **修复与验收**　在确认与完成提示中列明删除数据袋、待发送告知和可见通知，并说明已提交楼层、历史请求及备份的保留范围。若产品要求完全擦除，应另行设计与原请求重放的兼容方式。回归时分别核对新回合、历史、重放和恢复档。

<a id="x08"></a>

### X08 · P2 · 同一档在两个页面勾选不同社区扩展时，后提交者覆盖前一次选择

- **实测范围**　在真实社区面板加载未勾项目的档案后，用另一次数据库事务模拟另一页启用甲。原页面仍显示旧状态，再勾选乙。后一次把整份选择换成仅乙，甲从下一次提示或美化规则中消失。用户只勾选了乙，没有主动关闭甲。
- **证据**　[`src/ui/components/workshop/CommunityExtensionSettings.vue:40-42,67-80`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/components/workshop/CommunityExtensionSettings.vue#L40-L42) 依据页面缓存重建全部引用。[`src/ui/stores/plugin-store.ts:571-575,585-589`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/stores/plugin-store.ts#L571-L575) 将整组覆盖进笔记。[`src/ui/lib/floor-plugin-saves.ts:27-33`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/lib/floor-plugin-saves.ts#L27-L33) 写之前虽重读目录，却只取最新指针。[`src/core/turn/floor-store.ts:425-437`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/core/turn/floor-store.ts#L425-L437) 的笔记事务不会推进剧情版本，因此不能发现另一页已勾甲。
- **修复与验收**　在笔记事务中按最新选择执行指定项目的启用或停用，或增加独立选择版本并提示冲突。保留建档核心与旧版条目映射。测试两个页面各自勾选、交叉取消以及一个页面卸载期间另一个页面保存。

<a id="x09"></a>

### X09 · P2 · 修正草稿或重试保存成功后，插件没有收到回合接纳通知

- **对照实测**　在真实游戏组合函数中替代生成步骤，分别返回已保存的叙事楼和等待保存的草稿。直接保存后监听到 turn.start 和 turn.end。第二组通过真实 TurnSession.commit 重试，已读到新楼且草稿已清空，监听器仍只有 turn.start 和 `turn.failed`。依赖 `turn.end` 的插件会漏掉一次进度更新。静态核对显示修正结算也共用这条路径，同时跳过正常生成后的分节演出标记和启用时的自动总结触发点。状态视图另有监听器，不能推断所有插件都不会刷新。
- **证据**　[`docs/reference/plugin-authoring-guide.md:275-278`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/docs/reference/plugin-authoring-guide.md#L275-L278) 将接纳与 `turn.end` 绑定。[`src/ui/lib/use-turn-game.ts:491-532`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/lib/use-turn-game.ts#L491-L532) 直接生成时才派发结束事件。[`src/ui/components/game/TurnComposer.vue:85-86`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/components/game/TurnComposer.vue#L85-L86) 和 [`src/ui/components/game/TurnDialogs.vue:285`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/components/game/TurnDialogs.vue#L285) 调用 `recover`，[`src/ui/lib/use-turn-game.ts:661-673,249-269`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/lib/use-turn-game.ts#L661-L673) 保存成功后只清草稿、回读，没有派发。[`src/ui/stores/plugin-runtime-store.ts:699-711,726-737`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/stores/plugin-runtime-store.ts#L699-L711) 对回合事件只做转发，视图更新走另一条路径。
- **修复与验收**　让叙事楼的首次成功提交统一触发接纳通知，按楼层 ID 去重，不给纯本地楼发送叙事事件。后台请求仍需尊重用户现有设置与授权。覆盖直接成功、修正后成功、存储重试、重复保存、取消及本地编辑。

<a id="area-m"></a>

## 素材库、音频库与离线同步

本节覆盖素材导入导出、批量管理、跨页编辑、歌单、本地目录授权、远程镜像和离线启动。`media-probes/` 中 3 个测试文件、18 个用例均重现下述现象。使用 Vitest、jsdom、隔离的 fake-indexeddb、合成元数据和文件占位。以可控制的目录句柄模拟浏览器授权与读错误，以内存中的响应和异常模拟网络，未联网，未生成、读取或播放真实音频。旧页面由保留 Pinia 快照并直接更新同一数据库模拟，未在两个实体标签页中操作。通过用例代表重现现状，修复后须切换为期望行为断言。

已核对 [`docs/known-issue.md:179-197`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/docs/known-issue.md#L179-L197) 记录的缓存淘汰、对象地址释放和删除标记裁剪问题，本节未重复计数。M08 中拖动错位属于已知后果。M11 和 M13 另标出设计边界。下列各项待修或待产品确认。

<a id="m01"></a>

### M01 · P2 · 离线启动可能把已下载的远程素材整批清掉

- **实测触发**　保留一条远程素材和一条用户自有素材，开启默认同步。冷启动时模拟 `/data/content/remote-assets.json` 读取失败，其他来源也没有该条声明。启动链返回 `deleted=1`、`failed=[]`，远程记录和对应 Blob 均消失，自有素材保留。
- **影响与证据**　[`src/ui/App.vue:49-66`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/App.vue#L49-L66)、[`src/ui/stores/settings-store.ts:395`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/stores/settings-store.ts#L395) 使自动同步进入常规启动路径。[`src/ui/stores/content-store.ts:527-559,613-635,648-653`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/stores/content-store.ts#L527-L559) 在失败时回退至当前值，首次加载可能得到未定义，且缓存加载结果。[`src/ui/stores/asset-store.ts:2203-2238`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/stores/asset-store.ts#L2203-L2238) 和 [`src/ui/lib/remote-asset-sync.ts:120-139,284-288,868-884`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/lib/remote-asset-sync.ts#L120-L139) 将缺失声明当作完整空清单执行镜像删除。离线期间原先可用的素材随之不可用，恢复网络后还需重新获取声明与内容。此处实际删除了远程缓存条目，与已知的删除标记裁剪分开处理。
- **修复与验收**　跟踪各声明来源是否成功、完整和新鲜。无法确认来源时保留旧记录，提示部分来源不可用，手动同步允许重新读取。分别覆盖离线、解析失败、成功返回空表、部分来源失败和恢复网络，只有确认已撤下的来源才允许清理。

<a id="m02"></a>

### M02 · P2 · 关闭自动同步后，进行中的同步仍会删除已有素材

- **实测触发**　让 `syncRemoteAssets()` 等待世界书初始化，确认运行中后关闭开关，再放行初始化并返回合法空声明表。旧远程行依旧被删，结果为 `deleted=1`、`failed=[]`。
- **影响与证据**　[`src/ui/components/settings/assets/AssetRemoteSyncStrip.vue:61-76`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/components/settings/assets/AssetRemoteSyncStrip.vue#L61-L76) 允许同步期间关掉开关，并告知关闭后已下载的图片会保留。[`src/ui/stores/asset-store.ts:2193-2202,2209-2218,2232-2252`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/stores/asset-store.ts#L2193-L2202) 只在启动时检查设置，[`src/ui/lib/remote-asset-sync.ts:773,811-852,868-878`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/lib/remote-asset-sync.ts#L773) 后续仍会执行写入和镜像清理。关闭时点改变了用户能否保住现有缓存。
- **修复与验收**　为批次分配取消信号和版本号，关闭时使正在等待的批次失效，并在提交写入和清理前复核。分别在初始化、下载、清理前关闭以及迅速关闭再开启，确保旧任务停止提交且新批次独立运行。

<a id="m03"></a>

### M03 · P2 · 散装导入和导出均成功，生成的素材包却超出自身读取上限

> **2026-12-24 本地复测 · 已修复**　导入与导出共用单项限制，解压总量或清单超限时拆包，已有超限原件可单独保存。分包使用缩小的限额验证。

- **实测触发**　使用长度为 10,485,761 字节的全零图片占位，文件名为 `样本_头像.png`。`importFiles` 新增 1 项，`exportZip` 报 1 项成功、0 项失败，直接用本项目的 `readAssetZip` 读取所得归档抛出 `entry-too-large`。
- **影响与证据**　[`src/ui/components/settings/assets/AssetImportStrip.vue:168-194,302-316`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/components/settings/assets/AssetImportStrip.vue#L168-L194)、[`src/ui/stores/asset-store.ts:1296-1324,1867-1883,1975-1993`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/stores/asset-store.ts#L1296-L1324) 的散装入口与导出未沿用读取端限制。[`src/ui/lib/asset-zip.ts:75-93,643-658,796-803,903-925`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/lib/asset-zip.ts#L75-L93) 对非音频单项限 10 MiB，音频单项限 128 MiB，另有总量限制。超限会中止本次读包，同包其他合格文件也无法经这次操作恢复。判定依据是长度，不涉及图像解码。
- **修复与验收**　保留读包保护，共用可恢复性检查。导出前明确列出不兼容条目，支持独立保存超限原件和拆分总量超限的包。覆盖单项恰好达限、多一字节、夹带合格文件和总量达限场景，保证标记成功的归档可由同版本读回。

<a id="m04"></a>

### M04 · P2 · 导出时整张音轨表读取失败，仍提示导出成功

> **2026-12-24 本地复测 · 已修复**　整表读取失败时终止，另选仅导出可读取的库后才生成标为不完整的包。

- **实测触发**　数据库含一张图片和一条音轨，令 `getAudioTracks` 首次读游标时失败。`exportZip` 返回可下载归档，`failed=0`，提示「已导出 素材 1 · 音频 0」。恢复后检查数据库，音轨仍在源库。
- **影响与证据**　[`src/ui/stores/asset-store.ts:650-656,1867-1874,1900-1905,1954-1966,1987-1993`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/stores/asset-store.ts#L650-L656) 在素材刷新和音轨枚举时把异常回退成空数组。逐项检查能识别缺少内容的条目，但无法识别整张表读取失败。用户迁移前无法从成功提示判断文件缺了一整类内容。
- **修复与验收**　导出使用严格读取接口，区分空库和无法枚举。任一表失败时默认终止并提示重试，允许用户确认后另存明确标记的不完整归档。分别模拟素材表失败、音轨表失败、单个 Blob 缺失、真正空表，核对文件与提示一致。

<a id="m05"></a>

### M05 · P2 · 可以给音轨取一个回导时会被忽略的名字

> **2026-12-24 本地复测 · 已修复**　音轨归档名可逆转义。已测前导点、分隔符、重名和重复导入。

- **实测触发**　把一条音轨改名为 `.夜航`，保存成功。导出报告音频 1、失败 0。读回同一归档时 `entries` 为空，`.夜航.mp3` 出现在 `skippedNoise` 中。
- **影响与证据**　[`src/ui/components/settings/audio/AudioLibrary.vue:367-383,628-640`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/components/settings/audio/AudioLibrary.vue#L367-L383) 和 [`src/ui/stores/audio-store.ts:688-701`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/stores/audio-store.ts#L688-L701) 允许前导点，[`src/ui/stores/asset-store.ts:1935-1948`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/stores/asset-store.ts#L1935-L1948) 直接用显示名构造文件名。[`src/ui/lib/asset-zip.ts:301-308,500-504,632-641,911-934`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/lib/asset-zip.ts#L301-L308) 过滤隐藏文件。命名成功的条目在迁移时静默缺失。
- **修复与验收**　将归档文件名与显示名分开，采用可逆且不与保留文件冲突的规则。若暂时收紧命名，仍要兼容库中已有的特殊名称。回归前导点、路径分隔符、重名及同名不同扩展，确认清单、文件和回导显示名一致。

<a id="m06"></a>

### M06 · P2 · 旧页面改名会复活已删除的空素材和空音轨

- **实测触发**　页面先加载一条自有图片、一条自有音轨，在数据库另一端删除两者及其内容，再用旧页面的 `renameAsset` 和 `renameTrack` 改名。两次操作都返回成功，两条元数据都重新出现，对应 `getAssetBlob` 和 `getAudioBlob` 均返回未定义。
- **影响与证据**　[`src/ui/stores/audio-store.ts:669-670,688-701`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/stores/audio-store.ts#L669-L670)、[`src/ui/stores/asset-store.ts:2015-2047`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/stores/asset-store.ts#L2015-L2047) 从页面快照取得整行。[`src/core/persistence/database.ts:3022-3037,3044-3055,3130-3150`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/core/persistence/database.ts#L3022-L3037) 的保存操作允许新建，且改名时没有字节可写。旧页因此能撤销另一端的删除结果，留下无法读取或正常导出的记录。
- **修复与验收**　将编辑与创建分开。编辑事务内读取最新记录并校验版本，仅更新指定字段，已删除则刷新列表并提示。交错执行删除与改名、两页改不同字段及并发重名，验收不复活空行、不覆盖无关改动。

<a id="m07"></a>

### M07 · P2 · 保存曲目期间切换编辑行，下一首的标签和类型会写入上一首

- **实测触发**　挂载曲库组件，A 为音乐，B 为音效，标签各不相同。修改 A 的名称并保存，暂停改名写入，点开 B 的编辑面板，再放行 A。数据库中 A 得到新名、B 的标签和音效类型，B 的面板也被关掉。另一用例令保存类型这一步抛错，名字与标签已落库，类型仍旧，异常交给 Vue，组件没有提示。
- **影响与证据**　[`src/ui/components/settings/audio/AudioLibrary.vue:53-58,356-392,618-642`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/components/settings/audio/AudioLibrary.vue#L53-L58) 跨异步等待读取同一组可变编辑字段，未锁定当前提交。[`src/ui/stores/audio-store.ts:688-716`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/stores/audio-store.ts#L688-L716) 将一次保存分成三次落库。慢写入时可能串改其他曲目的元数据，部分失败时也难以判断哪些值已生效。
- **修复与验收**　点击保存时一次性获取目标 ID、版本和完整草稿，校验后在同一事务内提交。仅在当前仍编辑该行且草稿未变时关闭面板，异常时保留草稿并明确提示。覆盖慢写切行、双击保存、最后字段失败和失败后重试。

<a id="m08"></a>

### M08 · P2 · 并发修改歌单会丢失已确认的新增，改名还能写回已删除曲目的 ID

- **实测触发**　对同一个空歌单并发加入 A、B，两次结果均为 `ok=1`，落库只剩一首。另用 `[A,B]` 歌单，另一端删除 A 后数据库已正确裁成 `[B]`，旧页只修改歌单名却又写回 `[A,B]`，曲库中仍找不到 A。
- **影响与证据**　[`src/ui/stores/audio-store.ts:815-826,838-843,853-896,899-911`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/stores/audio-store.ts#L815-L826) 依据内存快照整行更新歌单，[`src/core/persistence/database.ts:3044-3055,3073-3079`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/core/persistence/database.ts#L3044-L3055) 无法阻止旧快照抵消删除事务。悬挂 ID 又会触发 [`docs/reference/audio_system.md:659`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/docs/reference/audio_system.md#L659) 已知的拖动错位。挂载 [`src/ui/components/settings/audio/AudioPlaylists.vue:35-39,103-123,198-207,232-244`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/components/settings/audio/AudioPlaylists.vue#L35-L39) 后实测，将 `[失效项,A,C]` 中可见 A 拖到 C 处，实际得到 `[A,失效项,C]`，可见顺序未变。此后果未另计。
- **修复与验收**　在事务内按最新歌单合并增删，改名只改名称，校验曲目引用时考虑内置曲目。拖动应按稳定 ID 映射。交错执行两页添加、删除后旧页改名和带失效项拖动，成功计数须与落库一致，已删 ID 不再出现。

<a id="m09"></a>

### M09 · P2 · 本地目录撤权后重扫静默失败，界面仍认为已授权

- **实测触发**　先选一个可访问的目录，再让句柄的权限查询返回 `denied`、枚举抛出 `NotAllowedError`。执行 `rescanFolder()` 后正常返回，`folderPermission` 仍为 `granted`，提示调用次数为零。
- **影响与证据**　[`src/ui/stores/audio-store.ts:380-399,411-420`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/stores/audio-store.ts#L380-L399) 捕获枚举异常后未同步权限状态。[`src/ui/components/settings/audio/AudioFolderStrip.vue:34-48,84-112`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/components/settings/audio/AudioFolderStrip.vue#L34-L48) 依据缓存状态展示授权入口，失效时仍只给出重扫和断开。[`src/ui/stores/audio-store.ts:326-349`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/stores/audio-store.ts#L326-L349) 的读取错误提示会引导用户授权，但入口可能不可见。
- **修复与验收**　枚举异常时重新查询当前句柄的权限，更新状态并区分撤权和一般读取错误，授权请求留给用户点击。回归 `granted → prompt`、`granted → denied`、重新授权成功与扫描途中更换目录，旧结果不得覆盖新句柄状态。

<a id="m10"></a>

### M10 · P2 · 目录中暂时读不了的文件被持久标为已移除

- **实测触发**　首次扫描正常，第二次枚举仍能看到同名文件，只让该条 `getFile()` 抛出 `NotReadableError`。扫描结束后数据库中的 `missing` 从假变为真，全程无错误提示。
- **影响与证据**　[`src/ui/lib/audio-folder.ts:212-233,242-254`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/lib/audio-folder.ts#L212-L233) 跳过读取失败的文件，再以不完整的结果判断缺失。[`src/ui/stores/audio-store.ts:411-443`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/stores/audio-store.ts#L411-L443) 保存该判断，[`src/ui/components/settings/audio/AudioLibrary.vue:593-604`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/components/settings/audio/AudioLibrary.vue#L593-L604) 展示「文件已移除」并限制操作。瞬时读错误因此延续至下一次成功扫描，用户可能误以为原文件被删除。
- **修复与验收**　区分已列出但不可读、确实未列出、扫描中断三种情况。读取失败时保留原记录并提供重试，完整扫描确认不存在后才持久标记。混合正常、读失败、已删除三种文件，检查每一项状态及恢复行为。

<a id="m11"></a>

### M11 · P3 · 断开本地目录后换一个目录，同名文件会直接继承原来的标签和歌单

- **实测触发**　目录甲包含 `相同.mp3`，大小元数据为 11，设置标签并加入歌单。断开目录后记录已标缺失，再连接含同一文件名的目录乙，大小元数据为 98。库中仍只有一条，ID 未变、大小更新为 98、缺失标记解除，甲的标签和歌单现指向乙的文件。
- **影响与证据**　[`src/ui/lib/audio-folder.ts:129-141,154-162`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/lib/audio-folder.ts#L129-L141)、[`src/ui/stores/audio-store.ts:402-443,455-475,507-533`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/stores/audio-store.ts#L402-L443) 按相对路径重连。[`docs/reference/audio_system.md:148-158`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/docs/reference/audio_system.md#L148-L158) 已约定重选原目录恢复关联。歧义发生在切换不同目录时，[`src/ui/components/settings/audio/AudioFolderStrip.vue:51-62`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/components/settings/audio/AudioFolderStrip.vue#L51-L62) 未提供同名映射确认。此项属于身份识别的设计边界，未发现断开后继续读取旧目录。
- **修复与验收**　在仍有句柄时可用 `isSameEntry` 比较，明确断开后勿保留旧授权。无法判断来源时展示待重连项和冲突，允许用户确认复用或新建。回归同目录重连、不同目录同名、大小变化和取消映射。

<a id="m12"></a>

### M12 · P3 · 从素材库导入音频时漏掉内置曲目重名检查

- **实测触发**　预置内置曲目「夜航」，再通过素材库 `importFiles` 导入同名文件占位。新增 1 项，曲库显示两个「夜航」，`findTrackByName("夜航")` 仍命中旧内置曲目。
- **影响与证据**　[`src/ui/stores/asset-store.ts:1093-1114,1190-1206,1221-1225`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/stores/asset-store.ts#L1093-L1114) 和 [`src/core/assets/asset-import-plan.ts:485-494,518-544`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/core/assets/asset-import-plan.ts#L485-L494) 的重名池只含数据库音轨。内置项由 [`src/ui/stores/audio-store.ts:204-218,249-257,604-618,673-678`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/stores/audio-store.ts#L204-L218) 合并，普通音频上传会看到更多名称。[`docs/reference/audio_system.md:353-368`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/docs/reference/audio_system.md#L353-L368) 约定新增自动编号、旧重名按既定顺序解析。新增同名项难以通过名称单独引用。
- **修复与验收**　两个导入入口共用完整的已占名称集合和编号规则，批内新增及时占名。分别验证内置同名、隐藏内置项、旧库重名与同批重名，旧引用维持稳定，新上传得到可单独寻址的名称。

<a id="m13"></a>

### M13 · P3 · 素材包迁移会把自定义音效归为音乐

- **实测触发**　导出一条有标签、分类为 `sfx` 的自有音轨。移除源条目模拟空库，回导报告新增 1 条，名字与标签仍在，类型变为 `music`。
- **影响与证据**　[`src/ui/stores/asset-store.ts:1187-1205,1935-1948`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/stores/asset-store.ts#L1187-L1205) 未在归档保存类型，[`src/core/assets/asset-import-plan.ts:535-545`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/core/assets/asset-import-plan.ts#L535-L545) 为新增条目赋默认类型。[`src/ui/components/settings/audio/AudioLibrary.vue:81,423-425,636-640`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/components/settings/audio/AudioLibrary.vue#L81) 允许用户维护并按类型区分条目。[`docs/planning/2026-07-29-asset-management-system-design.md:38,462-490`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/docs/planning/2026-07-29-asset-management-system-design.md#L38) 的 D10 有意限制清单可修改的字段。此项属于格式边界，用户以素材包迁移时需重新分类。
- **修复与验收**　先在导出与导入预览明确告知分类不随包迁移。若产品要求完整迁移，设计带版本且只作用于新建记录的分类字段，保持旧清单约束。覆盖音乐、音效、同名已有条目和旧版包，已有记录不得被外部清单强制重分类。

<a id="m14"></a>

### M14 · P3 · 零字节图片会被当作成功导入和导出的有效素材

- **实测触发**　传入空文件 `旅途_头像.png`，素材库报告新增 1 项，数据库记录 `bytes=0`，再导出依然计为 1 项、0 项失败。
- **影响与证据**　[`src/ui/stores/asset-store.ts:346-350,1130-1163,1296-1324,1867-1883`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/stores/asset-store.ts#L346-L350) 与 [`src/core/assets/asset-import-plan.ts:498-511,570-618`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/core/assets/asset-import-plan.ts#L498-L511) 依据文件名规划导入，空 Blob 也能通过存在性检查。用户无法从成功数发现源文件本身为空，归档也带着空条目。
- **修复与验收**　对需存储原始内容的导入逐项校验非空，给出文件名、失败原因和真实成功数。回归散装、压缩包、混合有效与空文件，以及仅持目录句柄的合法元数据，避免误伤后者。

<a id="m15"></a>

### M15 · P3 · 工坊元数据持续读取失败时，启动链的容错没有让独立素材源继续同步

- **实测触发**　模拟工坊元数据持续不可读，其他前置数据可用，执行实际启动链。工坊初始化被调用两次，`remoteSync.lastResult` 仍为 `null`，旧远程记录保留。本例验证同步未执行，单次间歇失败仍可能在第二次初始化时恢复。
- **影响与证据**　[`src/ui/App.vue:60-66`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/App.vue#L60-L66)、[`src/ui/lib/content-startup-chain.ts:16-27`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/lib/content-startup-chain.ts#L16-L27) 明确隔离工坊错误并继续调用同步。[`src/ui/stores/workshop-store.ts:139-155`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/stores/workshop-store.ts#L139-L155) 初始化失败后仍可再试，[`src/ui/stores/asset-store.ts:2204-2213,2268-2274`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/stores/asset-store.ts#L2204-L2213) 却再次等待同一依赖，捕获失败后只记录警告并返回空值。[`src/ui/components/settings/assets/AssetRemoteSyncStrip.vue:35-49`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/components/settings/assets/AssetRemoteSyncStrip.vue#L35-L49) 无本次失败结果可展示，普通声明源也无法更新。
- **修复与验收**　启动链传递各依赖的可用状态，在来源不完整时仅处理确认可靠的新增，配合 M01 禁止误删。界面提示本次降级和重试入口。覆盖工坊一次失败、持续失败、恢复后同步与关闭同步，验证启动不阻塞且独立来源仍可用。

<a id="area-q"></a>

## 工程质量、回归覆盖与记录

<a id="q01"></a>

### Q01 · P2 · 并存的建档实例会把旧草稿写回，导致测试结果受执行顺序影响

- **实测范围**　[`tests/ui/stores/create-store.test.ts:2074-2094`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/tests/ui/stores/create-store.test.ts#L2074-L2094) 的失败回调测试在前两次全量运行中报错，整文件运行也曾出现 250 通过、1 失败。三个失败文件串行复跑及第三轮双进程全量检查中，本例均通过。最后断言希望草稿为空，却读到本文件较早用例 [`tests/ui/stores/create-store.test.ts:1581-1586,1634-1649`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/tests/ui/stores/create-store.test.ts#L1581-L1586) 的角色“预设测试”。只用 `-t '缺少楼层入口'` 运行该例通过。尚未证明普通单页、单 Pinia 的玩家流程会复现同样的跨实例覆盖。
- **确定性复现**　可控计时器下，同一轮先建甲再建乙，甲在乙构造前已经修改但尚未刷新 watch。等待 Vue 刷新后由乙清除草稿，此时确为空。将时钟推进 405 毫秒，甲的名字重新出现。见 `visual/draft.test.ts`。
- **定位**　[`src/ui/stores/create-store.ts:170-181,2709-2745,3224-3232`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/stores/create-store.ts#L170-L181) 的模块变量只指向最后一个待取消计时器。新实例创建时只能取消已经排定的任务，旧实例随后才运行的 watch 可以再排一次写入。测试共享同一个 localStorage 替身，[`tests/ui/stores/create-store.test.ts:198-220`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/tests/ui/stores/create-store.test.ts#L198-L220) 只清 Map。
- **修复与验收**　每例结束处置 Pinia 与旧 store 的作用域，控制计时器。在产品层为草稿写入校验实例归属。加入同一轮切换实例的回归，确认旧计时器不能覆盖新草稿，并串行和并行重复运行整文件。

<a id="q02"></a>

### Q02 · P2 · 测试默认入口与生产入口不同，旧分支全绿也会漏掉实际回归

- **证据**　[`vite.config.ts:115-120`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/vite.config.ts#L115-L120) 固定原卡入口，[`vitest.config.ts:52-62`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/vitest.config.ts#L52-L62) 未定义 `__TURN_SOURCE__`，[`src/ui/lib/turn-route.ts:1-3`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/lib/turn-route.ts#L1-L3) 因此默认为另一条路径。部分用例会主动模拟原卡，但只挂载旧管理器的预览锁测试无法覆盖 U01。W01 也说明仅调用旧回合收尾函数无法证明当前游戏发出了事件。
- **修复与验收**　保留明确命名的旧版兼容套件，新增使用发行定义的集成任务，从 App 和首页实际点击到原卡存档、设置与成功回合。至少在 CI 覆盖预览锁两态、拒绝采集、五回合评价，以及含一条润色记录的续玩。验证构建结果与测试路径一致。

<a id="q03"></a>

### Q03 · P3 · 首屏入口包较大，预取没有考虑节流偏好

- **构建测量**　普通生产构建的入口 JS 为 1,371.94 kB，gzip 463.03 kB，入口 CSS 为 637.27 kB，gzip 159.26 kB。两者压缩后约 622.29 kB，尚不含字体、首页组件和数据。单独拆分的游戏页 JS 为 955.29 kB，gzip 295.93 kB。Vite 产生超过 500 kB 的分块提醒。gzip 为构建工具估算，实际传输依赖服务器压缩与缓存。
- **定位与影响**　[`src/ui/main.ts:40-75`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/main.ts#L40-L75) 直接导入全局样式、主题和本地字体声明。[`src/ui/App.vue:190-201`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/App.vue#L190-L201) 启动约 2.5 秒后依次预取建档、楼层页和设置。[`src/ui/lib/view-loader.ts:30-38,92-120`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/lib/view-loader.ts#L30-L38) 等待 CPU 空闲，但没有检查省流量偏好。弱网首次打开和仅查看首页时可能额外消耗流量。未测到真实设备卡顿，不能将拆出的游戏页和星流背景全部算入首屏阻塞量。
- **改进与验收**　先按构建依赖图找入口的大模块，再按需延后非首页能力。省流量模式跳过非必要预取。对比冷缓存首屏、首次进入游戏和再次返回的请求字节与交互耗时，保留预取对正常用户的收益。

<a id="q04"></a>

### Q04 · P3 · 已知问题清单仍用旧布局解释当前窄屏游戏页

- **静态核对**　[`docs/known-issue.md:232-252`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/docs/known-issue.md#L232-L252) 仍将 UI-02 记为未修，根因写的是固定 900px 最小宽度且没有窄屏降级。[`src/ui/components/game/GamePage.vue:199-209,446-454,477-522`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/src/ui/components/game/GamePage.vue#L199-L209) 已改成最小宽度 0，在 899px 及以下切换故事、场景、状态和工具，[`docs/reference/original-ui-on-floors.md:18-19`](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/c5ceb471877a71eea3f5b9cf044aae72b4cf4506/docs/reference/original-ui-on-floors.md#L18-L19) 也有新口径。旧结论会干扰当前排期。
- **浏览器实测**　合成单楼存档，默认字号。320、390、768、899 像素下依次切换四个页签，当前面板宽度与视口相同。900、1024、1440 像素下为多栏，主容器均无横向溢出。390 像素下另打开背包、角色、任务、地图等 14 个面板，按 Esc 后焦点均回到原工具按钮。
- **修复与验收**　已在已知问题清单中追加本次复核记录，保留历史结论和日期。继续检查超长文案、放大字号、软键盘和真机横屏。这里登记的是记录过时，不能推断所有窄屏内容都已适配。

<a id="tracker"></a>

## 修复跟踪表

验收时优先覆盖当前版本的新档及其备份恢复、单页与双页、正常写入与拒写、在线与离线、同账号与换号。数据修改应读回存储结果并统计实际请求次数。统一以修复提交、结果证据与复测日期闭环，产品边界需先确认预期。

2026-12-24 复测和设计确认后，83 项待修复，2 项仅涉及旧测试档，3 项按设计排除，1 项部分修复，10 项已修复，5 项待评估，1 项待补测，1 项已补充复核记录。P1 索引见 [已知问题](../known-issue.md)。

> **2026-12-29 分支进展**　[Playground 审查与验证](2026-12-29-playground.md) 补充了 S04、S07、S08、Q01 的候选修复，以及 Q02、Q03 的部分验证。以下“待审”和“部分待验”指分支实验，保留 12 月 24 日的基线统计。S06 的单草稿策略仍待决定。

| 编号        | 级别 | 摘要                                                                 | 证据       | 状态     | 复现入口或依据                                                        | 修复提交及复测         |
| ----------- | ---- | -------------------------------------------------------------------- | ---------- | -------- | --------------------------------------------------------------------- | ---------------------- |
| [W02](#w02) | P1   | 在另一标签页退出实机测试后，本页仍采集并发送新事件                   | 浏览器复核 | 待修复   | `web-review/consent.extra、consent-check.py consent`                  | —                      |
| [W03](#w03) | P1   | 本机存储已满时，撤回联系授权未发送且参与开关会恢复                   | 浏览器复核 | 待修复   | `web-review/consent.extra、consent-check.py consent`                  | —                      |
| [W15](#w15) | P1   | 换号后仍能把原账号的反馈草稿与正文片段提交到新账号                   | 浏览器复核 | 待修复   | `web-review/consent.extra、consent-check.py consent`                  | —                      |
| [U02](#u02) | P1   | 图像提示词页面选了独立模型，发送时却使用剧情连接                     | 隔离复现   | 已修复   | `visual/prompt.test.ts`                                               | 提示词连接及采样通过   |
| [G01](#g01) | P1   | 带旧润色记录的分支无法发起下一回合                                   | 隔离复现   | 已排除   | `game-probes.test.ts`                                                 | 仅涉及未发布的旧测试档 |
| [G08](#g08) | P1   | 数组移动到不支持的目标时静默删除源元素                               | 隔离复现   | 已修复   | `game-probes.test.ts`                                                 | 本地回归及备份恢复通过 |
| [G02](#g02) | P1   | 模糊交货任务即使全额退货也能发奖，同一件货能结多单                   | 隔离复现   | 已排除   | `game-probes.test.ts`                                                 | AI 决定任务结算        |
| [G03](#g03) | P1   | 复合任务使用混合数量写法时，第二项漏扣仍会结单                       | 隔离复现   | 已排除   | `game-probes.test.ts`                                                 | AI 决定任务结算        |
| [C01](#c01) | P1   | 角色预设遇到同名冲突后，两种导入按钮都可能写入失败                   | 隔离复现   | 待修复   | `create-probes.test.ts`                                               | —                      |
| [C04](#c04) | P1   | 跳步只写身世、性格或外貌后，加载预设无确认覆盖                       | 隔离复现   | 待修复   | `create-probes.test.ts`                                               | —                      |
| [X04](#x04) | P1   | 插件回填行动会关闭玩家正在编辑的记忆，丢失未保存文字                 | 隔离复现   | 待修复   | `extensions-probes.test.ts`                                           | —                      |
| [U01](#u01) | P1   | 云端预览锁没有覆盖正在使用的两条存档恢复入口                         | 浏览器实测 | 部分修复 | `lock.py web`                                                         | `99c5d1a` 设置仍可恢复 |
| [W13](#w13) | P1   | 一个标签页卸载内容包，另一个标签页续期后又将它装回                   | 隔离复现   | 待修复   | `web-review/pack.extra`                                               | —                      |
| [W01](#w01) | P1   | 当前游戏完成五个回合，实机测试仍计为零                               | 隔离复现   | 已修复   | `web-review/game.extra`                                               | `99c5d1a` 五回合通过   |
| [W14](#w14) | P2   | 新批次同意卡继承上批次的 Discord 联系勾选                            | 隔离复现   | 待修复   | `web-review/consent.extra`                                            | —                      |
| [W16](#w16) | P2   | 测试关停后清空本地数据，会一并隐藏仍然有效的联系授权撤回入口         | 隔离复现   | 待修复   | `web-review/consent.extra`                                            | —                      |
| [W08](#w08) | P2   | 自动兜底在提交结果未知时重发生成请求，存在重复计费风险               | 隔离复现   | 待修复   | `web-review/transport.test.ts、web-review/image.test.ts`              | —                      |
| [S08](#s08) | P2   | 允许写入的深层变量会让整档无法备份或删除                             | 隔离复现   | 待审     | `saves-probes/saves-session.test.ts`                                  | 12-29 深度边界 13      |
| [S05](#s05) | P2   | 合法英文叙事会被当作凭据，回复与草稿同时无法保存                     | 隔离复现   | 待修复   | `saves-probes/saves-session.test.ts`                                  | —                      |
| [S06](#s06) | P2   | 过期草稿不拦新请求，却占用新回复唯一的草稿位置                       | 隔离复现   | 待修复   | `saves-probes/saves-session.test.ts`                                  | —                      |
| [S07](#s07) | P2   | 组装期间存档已推进，仍会发送基于旧进度的请求                         | 隔离复现   | 待审     | `saves-probes/saves-session.test.ts`                                  | 12-29 发送前复核 12    |
| [M01](#m01) | P2   | 离线启动可能把已下载的远程素材整批清掉                               | 隔离复现   | 待修复   | `media-probes/media-remote.test.ts`                                   | —                      |
| [M02](#m02) | P2   | 关闭自动同步后，进行中的同步仍会删除已有素材                         | 隔离复现   | 待修复   | `media-probes/media-remote.test.ts`                                   | —                      |
| [W04](#w04) | P2   | 对话连接测试把直连失败显示成响应流损坏                               | 隔离复现   | 待修复   | `web-review/api.extra`                                                | —                      |
| [W05](#w05) | P2   | 代理要求登录 Discord 时，界面提示更换上游密钥                        | 隔离复现   | 待修复   | `web-review/api.extra、web-review/image.test.ts`                      | —                      |
| [W06](#w06) | P2   | 检索连接获取模型连续失败，却提示成功并列出聊天模型                   | 隔离复现   | 待修复   | `web-review/api.extra`                                                | —                      |
| [W07](#w07) | P2   | 向量与重排请求未执行超时，连接测试也无法主动取消                     | 隔离复现   | 待修复   | `web-review/api.extra、preset-review/recall.test.ts`                  | —                      |
| [W09](#w09) | P2   | 直连和代理都失败时，后续生成仍被固定到代理三十分钟                   | 隔离复现   | 待修复   | `web-review/transport.test.ts`                                        | —                      |
| [W11](#w11) | P2   | Claude 持续发送心跳时，正文超时永远不会到达                          | 隔离复现   | 待修复   | `web-review/transport.test.ts`                                        | —                      |
| [W12](#w12) | P2   | 按部署文档把内容中心服设为服务器回环地址，会把玩家的登录弹窗引向本机 | 隔离复现   | 待修复   | `web-review/deploy.test.ts`                                           | —                      |
| [W17](#w17) | P2   | 收到上传限流后只记下退避时间，时间到了不会自动补传                   | 隔离复现   | 待修复   | `web-review/consent.extra`                                            | —                      |
| [W18](#w18) | P2   | 读取 ComfyUI 轮询正文时取消，已排队的出图任务没有收到停止请求        | 隔离复现   | 待修复   | `web-review/image.test.ts`                                            | —                      |
| [W19](#w19) | P2   | ComfyUI 取消清理没有时限，单个卡住的清理请求可阻塞后续出图           | 隔离复现   | 待修复   | `web-review/image.test.ts`                                            | —                      |
| [W20](#w20) | P2   | 内容包升级显示失败，实际已写入新版，界面却仍使用旧版                 | 隔离复现   | 待修复   | `web-review/pack.extra`                                               | —                      |
| [G04](#g04) | P2   | 指定收货方的明确交付允许凭空多出同名物品                             | 隔离复现   | 已排除   | `game-probes.test.ts`                                                 | AI 决定任务结算        |
| [G05](#g05) | P2   | 开启总结隐藏历史后，已到期的世界书条目仍会注入                       | 隔离复现   | 待修复   | `game-probes.test.ts`                                                 | —                      |
| [G06](#g06) | P2   | 旅行能进入有完整父路径的重名地点，抵达后却无法从该地出发             | 隔离复现   | 待修复   | `game-probes.test.ts`                                                 | —                      |
| [G07](#g07) | P2   | 自定义纪元下可显示时间，却不能跨天旅行                               | 隔离复现   | 待修复   | `game-probes.test.ts`                                                 | —                      |
| [C02](#c02) | P2   | 残缺的角色文件能入库，加载报错前已改写向导                           | 隔离复现   | 待修复   | `create-probes.test.ts`                                               | —                      |
| [C05](#c05) | P2   | 完整载入未选难度的预设会继承旧角色的点数                             | 隔离复现   | 待修复   | `create-probes.test.ts`                                               | —                      |
| [C06](#c06) | P2   | 编辑自定义物品时切换分类，确认后更改消失                             | 隔离复现   | 已修复   | `create-probes.test.ts`                                               | 三类编辑与点数通过     |
| [C07](#c07) | P2   | 自定义物品表单残留前一件内容，连续创建道具可写成武器                 | 隔离复现   | 已修复   | `create-probes.test.ts`                                               | 取消、连续新建通过     |
| [C08](#c08) | P2   | 同名技能收取两份点数，首楼只保留第一份                               | 隔离复现   | 待修复   | `create-probes.test.ts`                                               | —                      |
| [C09](#c09) | P2   | 角色改种族后，已失效的限定背景仍写入开场                             | 隔离复现   | 待修复   | `create-probes.test.ts`                                               | —                      |
| [U03](#u03) | P2   | 从游戏打开图像设置，当前存档的外貌变化不可见                         | 组件复现   | 待修复   | `visual/interface.test.ts`                                            | —                      |
| [U04](#u04) | P2   | 从游戏菜单离开时，排队或进行中的配图会无提示中止                     | 组件复现   | 待修复   | `visual/interface.test.ts`                                            | —                      |
| [U05](#u05) | P2   | 上一条连接的迟到响应覆盖当前模型列表                                 | 浏览器实测 | 待修复   | `api.py`                                                              | —                      |
| [U06](#u06) | P2   | 添加 API 连续提交会创建两条连接                                      | 浏览器实测 | 待修复   | `api.py`                                                              | —                      |
| [U07](#u07) | P2   | 剧情设置承诺的逐档规划已经停用，界面仍允许编辑                       | 界面与代码 | 待修复   | `sweep.py ＋ 代码核对`                                                | —                      |
| [U08](#u08) | P2   | 设置中 18 个表单控件缺少辅助技术可读名称                             | 浏览器实测 | 待修复   | `access.py`                                                           | —                      |
| [U09](#u09) | P2   | 创建准备页和两处设置的小字对比度偏低                                 | 浏览器实测 | 待修复   | `access.py`                                                           | —                      |
| [U12](#u12) | P2   | 剧情偏向只能用指针切换                                               | 浏览器实测 | 待修复   | `access.py`                                                           | —                      |
| [U14](#u14) | P2   | 另一标签页改一项设置会撤销本页已保存的其他偏好                       | 浏览器实测 | 待修复   | `preferences.py`                                                      | —                      |
| [U15](#u15) | P2   | 本地设置写入失败时界面仍显示修改已生效，刷新后无提示回退             | 浏览器实测 | 待修复   | `preferences.py`                                                      | —                      |
| [U18](#u18) | P2   | 获取模型后，键盘无法从返回列表中选择                                 | 浏览器实测 | 待修复   | `keyboard.py`                                                         | —                      |
| [S01](#s01) | P2   | 使用物品等正常推进会取消后台总结，后续自动总结随之停下               | 隔离复现   | 已修复   | `saves-probes/saves-ui.test.ts、saves-probes/saves-summary.test.ts`   | 推进、切档与取消通过   |
| [S02](#s02) | P2   | 默认选择行动会直接覆盖未发文字                                       | 隔离复现   | 已修复   | `saves-probes/saves-ui.test.ts`                                       | 替换、取消与追加通过   |
| [S03](#s03) | P2   | 保存记忆等待向量服务时，用户后写的内容会被清空                       | 隔离复现   | 待修复   | `saves-probes/saves-ui.test.ts`                                       | —                      |
| [S04](#s04) | P2   | 记忆召回数量允许负值，实际可接近全量                                 | 隔离复现   | 待审     | `saves-probes/saves-recall.test.ts`                                   | 12-29 召回与限额 18    |
| [S09](#s09) | P2   | 缺少匹配内容包时，遗留草稿或中断插画可使存档无法清理                 | 隔离复现   | 待评估   | `saves-probes/saves-reader.test.ts、saves-probes/saves-media.test.ts` | —                      |
| [R01](#r01) | P2   | 新档预设校验通过，首次生成却因缓存策略与协议不匹配而失败             | 隔离复现   | 待修复   | `preset-review/preset.test.ts`                                        | —                      |
| [R02](#r02) | P2   | 另一页刚保存的同名配置方案可被无确认覆盖                             | 隔离复现   | 待修复   | `preset-review/profiles.test.ts`                                      | —                      |
| [R03](#r03) | P2   | 世界书条目保存失败，随后修改其他条目会顺带提交失败的草稿             | 隔离复现   | 待修复   | `preset-review/books.test.ts`                                         | —                      |
| [R04](#r04) | P2   | 只改世界书条目名称也会拆散带逗号的关键词                             | 隔离复现   | 待修复   | `preset-review/books.test.ts`                                         | —                      |
| [R05](#r05) | P2   | 世界书误填字符串关键词也能导入成功，多个存档无法生成                 | 隔离复现   | 待修复   | `preset-review/books.test.ts`                                         | —                      |
| [R07](#r07) | P2   | 两个页面分别修改世界书的不同条目，后保存的一页撤销前一页的修改       | 隔离复现   | 待修复   | `preset-review/books.test.ts`                                         | —                      |
| [R08](#r08) | P2   | 两份同名个人预设无法区分，创角中途更换默认也不会提示                 | 隔离复现   | 待修复   | `preset-review/creation.test.ts`                                      | —                      |
| [X01](#x01) | P2   | 同一扩展管理页默认选中两个不同存档                                   | 隔离复现   | 待修复   | `extensions-probes.test.ts`                                           | —                      |
| [X02](#x02) | P2   | 本地插件读取存档失败仍显示旧档或声称没有存档                         | 隔离复现   | 待修复   | `extensions-probes.test.ts`                                           | —                      |
| [X03](#x03) | P2   | 停用或卸载插件后，遗留告知可长期堵住其他插件                         | 隔离复现   | 待修复   | `extensions-probes.test.ts`                                           | —                      |
| [X05](#x05) | P2   | 插件赠送同名物品会覆盖原有整组耐久和属性                             | 隔离复现   | 待修复   | `extensions-probes.test.ts`                                           | —                      |
| [X06](#x06) | P2   | 限时状态写入两小时，插件回读却得到空时长和回合单位                   | 隔离复现   | 待修复   | `extensions-probes.test.ts`                                           | —                      |
| [X08](#x08) | P2   | 同一档在两个页面勾选不同社区扩展时，后提交者覆盖前一次选择           | 隔离复现   | 待修复   | `extensions-probes.test.ts`                                           | —                      |
| [X09](#x09) | P2   | 修正草稿或重试保存成功后，插件没有收到回合接纳通知                   | 隔离复现   | 待修复   | `visual/accept.test.ts`                                               | —                      |
| [M03](#m03) | P2   | 散装导入和导出均成功，生成的素材包却超出自身读取上限                 | 隔离复现   | 已修复   | `media-probes/media-library.test.ts`                                  | 单项限额与分包通过     |
| [M04](#m04) | P2   | 导出时整张音轨表读取失败，仍提示导出成功                             | 隔离复现   | 已修复   | `media-probes/media-library.test.ts`                                  | 读取失败与部分导出通过 |
| [M05](#m05) | P2   | 可以给音轨取一个回导时会被忽略的名字                                 | 隔离复现   | 已修复   | `media-probes/media-library.test.ts`                                  | 特殊曲名回导通过       |
| [M06](#m06) | P2   | 旧页面改名会复活已删除的空素材和空音轨                               | 隔离复现   | 待修复   | `media-probes/media-library.test.ts`                                  | —                      |
| [M07](#m07) | P2   | 保存曲目期间切换编辑行，下一首的标签和类型会写入上一首               | 隔离复现   | 待修复   | `media-probes/media-edit.test.ts`                                     | —                      |
| [M08](#m08) | P2   | 并发修改歌单会丢失已确认的新增，改名还能写回已删除曲目的 ID          | 隔离复现   | 待修复   | `media-probes/media-library.test.ts、media-probes/media-edit.test.ts` | —                      |
| [M09](#m09) | P2   | 本地目录撤权后重扫静默失败，界面仍认为已授权                         | 隔离复现   | 待修复   | `media-probes/media-library.test.ts`                                  | —                      |
| [M10](#m10) | P2   | 目录中暂时读不了的文件被持久标为已移除                               | 隔离复现   | 待修复   | `media-probes/media-library.test.ts`                                  | —                      |
| [Q01](#q01) | P2   | 并存的建档实例会把旧草稿写回，导致测试结果受执行顺序影响             | 隔离复现   | 待审     | `visual/draft.test.ts`                                                | 12-29 草稿写入 09      |
| [Q02](#q02) | P2   | 测试默认入口与生产入口不同，旧分支全绿也会漏掉实际回归               | 静态核对   | 部分待验 | `Vite 与 Vitest 配置比对`                                             | 12-29 pack 联调 19     |
| [W10](#w10) | P3   | 以 fc 或 fd 开头的普通域名被误判为私网                               | 隔离复现   | 待修复   | `web-review/transport.test.ts`                                        | —                      |
| [W21](#w21) | P3   | 「全部数据在测试结束后 30 天内删除」没有说明本机副本会保留           | 隔离复现   | 待修复   | `web-review/consent.extra`                                            | —                      |
| [C03](#c03) | P3   | 同一文件里的重名角色会生成两条同名预设                               | 隔离复现   | 待修复   | `create-probes.test.ts`                                               | —                      |
| [U10](#u10) | P3   | “关于”里的许可证链接缺少常驻可辨识样式                               | 浏览器实测 | 待修复   | `access.py`                                                           | —                      |
| [U11](#u11) | P3   | 首页版本与“关于”中的引擎版本不一致                                   | 浏览器实测 | 待修复   | `probe.py ＋ access.py`                                               | —                      |
| [U13](#u13) | P3   | 游戏顶栏唯一的菜单按钮命中高度不足 36 像素                           | 浏览器实测 | 待修复   | `playcheck.py play`                                                   | —                      |
| [U16](#u16) | P3   | 窄屏 API 空状态指向了错误的位置                                      | 浏览器实测 | 待修复   | `sweep.py`                                                            | —                      |
| [U17](#u17) | P3   | 首次上手没有区分“保存角色”和“发送开场”的必要条件                     | 界面与代码 | 待修复   | `probe.py ＋ sweep.py`                                                | —                      |
| [S10](#s10) | P3   | 删除恢复档再导入原文件，已删除档的预设偏好重新生效                   | 隔离复现   | 待评估   | `saves-probes/saves-prefs.test.ts`                                    | —                      |
| [S11](#s11) | P3   | 旧档润色在只读查阅和目录预览中退回原文                               | 隔离复现   | 已排除   | `saves-probes/saves-reader.test.ts`                                   | 仅涉及未发布的旧测试档 |
| [S12](#s12) | P3   | 总结重试累计请求和用量，却漏记前次工具调用                           | 隔离复现   | 待修复   | `saves-probes/saves-summary.test.ts`                                  | —                      |
| [S13](#s13) | P3   | 插画中止已经落库，迟到的成功结果仍会覆盖中止记录                     | 隔离复现   | 待修复   | `saves-probes/saves-media.test.ts`                                    | —                      |
| [S14](#s14) | P3   | 记忆重要度筛选与卡片颜色的分档不同                                   | 隔离复现   | 待修复   | `saves-probes/saves-ui.test.ts`                                       | —                      |
| [R06](#r06) | P3   | 同序号条目上下移无效，仍显示已保存                                   | 隔离复现   | 待修复   | `preset-review/books.test.ts`                                         | —                      |
| [X07](#x07) | P3   | 「清除全部数据」的确认范围大于实际删除范围                           | 隔离复现   | 待修复   | `extensions-probes.test.ts`                                           | —                      |
| [M11](#m11) | P3   | 断开本地目录后换一个目录，同名文件会直接继承原来的标签和歌单         | 隔离复现   | 待评估   | `media-probes/media-library.test.ts`                                  | —                      |
| [M12](#m12) | P3   | 从素材库导入音频时漏掉内置曲目重名检查                               | 隔离复现   | 待修复   | `media-probes/media-library.test.ts`                                  | —                      |
| [M13](#m13) | P3   | 素材包迁移会把自定义音效归为音乐                                     | 隔离复现   | 待评估   | `media-probes/media-library.test.ts`                                  | —                      |
| [M14](#m14) | P3   | 零字节图片会被当作成功导入和导出的有效素材                           | 隔离复现   | 待修复   | `media-probes/media-library.test.ts`                                  | —                      |
| [M15](#m15) | P3   | 工坊元数据持续读取失败时，启动链的容错没有让独立素材源继续同步       | 隔离复现   | 待修复   | `media-probes/media-remote.test.ts`                                   | —                      |
| [Q03](#q03) | P3   | 首屏入口包较大，预取没有考虑节流偏好                                 | 构建测量   | 部分待验 | `npm run build`                                                       | 12-29 依赖图 01–04     |
| [Q04](#q04) | P3   | 已知问题清单仍用旧布局解释当前窄屏游戏页                             | 界面与代码 | 已补注   | `playcheck.py play`                                                   | —                      |
