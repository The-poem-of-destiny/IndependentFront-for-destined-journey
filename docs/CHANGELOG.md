# 变更记录 (CHANGELOG)

> **本文件承载「进行中 + 近期交付」Phase 的详细记录。**
> Append-only，新条目加在顶部。已完成且稳定的旧 Phase（1-9、10a-h）细节见 `docs/phases/` + git log，不在此处重复。
>
> 指令文件（`AGENTS.md`）只保留 ≤30 行的 Phase 速览表，不写历史——历史在这里。

---

## 2027-01-02 · 视觉小说背景编号

- 阅读器按当前内容包的三位编号选图，旧楼仍可使用中文标签。互动推进只在读到实际标记时切换，回看恢复对应页面的背景，场景计划不会提前换图。
- 缺少有效标记时，从完整地点逐级查找上级背景，保留原地名，避免跨城匹配同名街区。详见[阅读模式与验收](reference/original-ui-on-floors.md#阅读模式)。

## 2027-01-01 · 建档主角立绘

- 角色资料后可用 NovelAI 或 OpenAI Images 生成候选图，支持主 API 辅助拟词、参考图修图与采用。OpenAI 内置对话和全身两套构图。旧草稿沿用原步骤编号。
- 本机连接库保存图像凭据。命名提示词库兼容旧版单套数据，角色模板和建档草稿只引用提示词编号。楼层按独立素材键显示主角，避免同名串图。跨设备需单独迁移素材。详见[建档与验收](reference/original-ui-on-floors.md)。

## 2027-01-01 · 工坊正则的旧页面兼容

- 根据原卡固定加载器识别状态页、自定义开局页和加载回调。最新已接纳楼缺少可见标记时，单独挂载已授权的页面。页面扩展可联动或独立运行，原文、复制和模型请求保持不变。
- 支持已核验页面的静态响应替换、同包 JSON / JSON5、相对路径、增补的本地模块、AVIF 和地图控件。页面图片按固定清单下载，按需要串行解码。
- 历史片段读取和主角单项编辑各自授权。开局页只生成草稿。页面延迟变更等待玩家点击保存并确认。见[运行规则与复验步骤](reference/workshop-regex-runtime.md)。
- 状态与变量副本递归排除隐藏条目和私有字段。确认框展示变量增删改、列表变化和物品效果。回退或切换分支会重建卡片并撤下原分支临时背景。
- 视觉小说保存工坊修改后保持在当前正文，可以继续操作或回退。独立编辑入口兼容状态页的不同正则标志，每条消息只显示一次。共用标记的卡片不再挤掉分节或改变换景位置。

## 2027-01-01 · 网页版工坊正则兼容

- 分开处理原文、显示、发送及双通道替换。支持 `$0`、`{{match}}`、玩家称呼、同作品的静态外框与行组合、嵌套自定义字段、惰性 JSON 和动态创建的固定事件。旧安装沿用已存用途，更新或重装后读取作者的两个开关。原始输入、回复和存档不被改写。
- 规则保留玩家输入、助手正文、双侧和纯提示词位置。按原回复恢复已有的正文外壳和占位符，本地操作不挤走最新正文卡片。提示词替换只处理请求副本。
- 从已安装模板解析固定脚本、事件和模块，将字符串中的捕获作为数据传入。常用库在隔离帧按需加载，允许经授权的固定外部页面、脚本、同站静态数据和受限联动。模型正文、预览、父页面和任意网络访问不开放。
- 作品变量、物品变更、临时背景和外部依赖分别授权。写入前合并确认，保存为可回退的本地楼层。只向输入框追加草稿时不确认。受保护请求的背景仅在当前会话按原请求摘要复用。
- 权限按已安装作品在本机全局生效，升级需重新确认。此前已被旧导入器丢弃的规则需要重新安装。查看[使用说明与复验方法](reference/workshop-regex-runtime.md)。

## 2026-12-31 · 工坊内容的全局交互权限

- 从「扩展管理 → 工坊内容」、创意工坊已安装列表或游戏菜单管理同一份本机授权。图片、固定脚本和主角状态读取分别控制，默认关闭。作品依旧按档启用，切档后仅读取当前角色。重装或更新作品需要重新确认。
- 楼层正文的双层隔离框支持已安装模板的固定脚本、静态图片和卡片内弹窗。主角和命运点只提供副本。玩家点击回填后，行动直接追加到已有草稿，不弹确认框，也不自动发送。规则预览、模型卡片和工坊世界书不获得脚本权限。
- 复验覆盖安装与撤权、切档和重载、模板校验、图片缓存、草稿直接追加。另用真实工坊规则和两份隔离历史存档在 Chrome 桌面、窄屏验证菜单、背包、头像及输入框。未请求模型或结算新楼。接口见[创作指南第 13 节](reference/worldbook-ejs-regex-authoring-guide.md#13-富-replacement-的-iframe-契约)。

## 2026-12-31 · 视觉小说背景随内容包更新

- 支持从内容包加载背景、中文标签和逐图取景参数，安装预览显示图片数量。更换或锁定内容包时清空旧画面。允许整包下载使用较长的超时，降低大包解码的内存开销。
- 根据预设提供的固定标签直接选取背景，例如 `<bg tag="旅馆客房"/>`。兼容旧版地点提示，未匹配的标签按漏标处理，不会清掉上一个已知地点。详见[阅读模式](reference/original-ui-on-floors.md#阅读模式)。

## 2026-12-31 · 视觉小说跟随剧情换景

- 支持剧情回复内独立的 `<bg/>`。读到对应段落时按地点、场所类型和环境关键词选取本地背景，回看时恢复该页场景。没有标记、标记失效和后续漏标仍可根据旁白与存档选景。
- 互动式推进和普通阅读共用同一份正文。背景提示不占推进步数，不出现在正则卡、复制文本、历史与摘要材料里。详见[阅读模式](reference/original-ui-on-floors.md#阅读模式)。

## 2026-12-31 · 视觉小说场景库

- 接入首批 100 张本地背景。城镇、室内、路途与远境按已读地点切换，窄屏逐图取景。只加载当前画面，缺图时回退到星盘。
- 公会、旅馆与驿站可根据所在地区和具体房间区分布景。谈论目的地、看委托和远眺时保留当前位置。回看按当时已读内容还原地点与光线。详见[选景及复验](reference/original-ui-on-floors.md#阅读模式)。

## 2026-12-31 · 可选视觉小说阅读模式

- 楼层游戏保留默认原版，顶栏或「设置 → 消息显示」可随时切换。视觉小说按旁白、对白和本档立绘展示，点击推进，复用原行动栏、回合操作和游戏菜单。
- 视觉小说按已读进度匹配公会大厅、学院和水岸。地点栏随背景一起回看，室外光线参考游戏时刻和天气。选景只用本地素材，不调用模型。
- 两种模式共用正文解析、流式交接与互动式推进。阅读器只分页已揭晓的文字，正则美化与原生卡片完整放进对话栏。详见[阅读模式与复验](reference/original-ui-on-floors.md#阅读模式)。

## 2026-12-31 · 可选独立战斗

- 「设置 → 剧情系统」可在原卡战斗和独立战斗间切换，默认保留原卡战斗。启用后从工具栏打开原版战斗界面，支持临时对手、逐人下令、读档继续、重开和战后行动。
- 战斗只保存本场进度。确认后将战报和资源终值交给主叙事统一更新变量。战后请求失败时保留战报，变量有出入时只提示。详见[战斗流程及复验](planning/2026-12-31-combat-on-floors.md)。
- 结算页可展开战斗记录，读档后也能回看最后一击和骰值。战报保留状态描述及数值，放宽内容分级后仍按开场状态核对。
- 修复开场擅自加人、临时单位面板不全、截断回复仍执行工具和等待写锁时停止仍会保存的问题。

## 2026-12-29 · 原卡回复中的格式自检

- 修复自检提纲重复列出思考和正文标签时，完整回复被误判为未闭合的问题。读取旧楼层和结算新回复都保留模型原文。
- 预览、历史、事件回执和变量更新共用分区规则。示例和真实嵌套仍留在自检区，无法确认边界时保留草稿。

## 2026-12-29 · 缓存直出的预设编排

- 原卡档选择缓存直出后，支持此模式的预设可以把较稳定的资料放在剧情请求前部。普通直出与场外讨论保持原顺序。
- 建档时按向导所选模式预览和校验请求，读档后按当前分支的实际模式处理。切换模式后需要重新校验。
- 本地历史复用与渠道缓存读取分开记录。实际命中以接口返回的用量为准。

## 2026-12-28 · 普通模式角色登场

- 普通模式收到完整角色面板时播放一次登场动效，后文照常显示。流式回复转为正式楼或读档时不重播。
- 没有立绘或立绘加载失败时，角色资料居中显示，窄屏也保留五维与资源。
- 兼容原卡中带冒号的技能消耗和带括注的清单标题，避免整张登场卡退回纯文本。

## 2026-12-28 · 自建角色开局

- 新档恢复原卡 1.9.26 的自建问候、开局提示词和首轮变量更新要求。生日与命定核心保留在角色资料中，没有选择背景时省略剧情段。
- 确认页和建档共用同一份开局文本。保留玩家改写的内容，旧档不补发问候。

## 2026-12-27 · 玩家文档与界面提示

- 修正清理插画、分享 ZIP 和迁移存档的提示，明确原图需单独保存。首页与设置页共用实机测试采集说明。
- 首页引导和内容包设置根据公开预览与严格校验状态说明安装方式，补充授权包换号影响和本机预设的保存范围。
- 同步九步建档、楼层操作、动态主题和工坊按档启用的说明。创作指南区分原卡直出的纯文本资料、静态美化与旧版脚本示例。
- 补充便携版说明和界面提示的回归测试。存档格式、采集字段、授权和脚本执行规则保持不变。

## 2026-12-27 · 新建存档

- 建档改为九步，先选择世界和命定核心，再设置开局条件。角色资料与属性分开填写，保留旧草稿的步骤编号。页面跟随游戏当前主题，窄屏可从目录跳步。
- 建档时可随时调整本档预设、进入创意工坊或选择 DLC。工坊系统与内置核心互斥，附加项目可多选。DLC 与角色启用联动，旧档沿用原有规则。
- 开局提示词的生成、改写和发送方式保持不变。

## 2026-12-26 · 场景资产栏

- 对照原卡状态栏 1.9.26 补齐资产管理。按品质排列，支持按名称、类型和标签搜索，按类型筛选。桌面可打开双栏管理，手机点按查看详情。
- 可编辑主资产和内部资产、隐藏和恢复资产，删除前需确认。改动保存在当前分支的新楼层，可回退。结算沿用原卡记录，前端不额外发放收益。
- 所有主题的左栏在「世界」右侧新增「资产」，窄屏从「场景」进入。展开可查看主角资产的结算、标签、空间、描述和内部资产。读档、回退和切换分支时跟随当前楼层更新。

## 2026-12-26 · 新增「动态」主题

- 在「设置 → 外观主题」末尾新增第 11 款主题「动态」，保留原有十款主题、默认主题和已保存的选择。
- 游戏页按当前楼层的地点裁取地图、匹配地貌纹章，按游戏时间调整天色、表针和纸色。天气优先取世界变量，其次取本分支的时地报告。读档、回退和切换分支时同步更新。
- 地图缺失时显示罗盘。没有天气记录时不添加天气效果。关闭界面特效或开启减少动态效果后，场景配色仍随游戏变化。

## 2026-12-26 · 外观主题与游戏画面预览

- 外观设置用十套主题的游戏截图展示实际布局和配色，主题名、选中标记和键盘焦点独立显示。
- 极光霜晶改用深蓝极光侧栏和浅色星纹书页。主角没有头像时显示银色星盘，已有头像、视频和立绘沿用原有显示方式。
- 改善浅色资源条、缺图角色名和夜樱漆匣名单的可读性。修正古铜机巧工具栏和血色玫瑰窗、翡翠温室在窄屏下的布局。

## 2026-12-26 · 楼层对白

- 普通对白使用圆形头像、角色名和细边气泡，纹样随十套主题切换。头像按当前存档的角色名和关联素材查找，缺图或重名时显示首字。旧版动作仍可显示。
- 配合 Alpha 4.3.9 的 Prime 普通对白格式，保留核心专属格式。前一句缺少结束符时，下一行的新发言仍能独立匹配。
- 流式显示、关闭美化、复制与存档预览使用可读对白。编辑、分节和后续模型历史保留原文。

## 2026-12-26 · 移植 #210 的兼容性修复（本地验证通过，线上待验收）

- 整库恢复在同一事务中替换表并清理运行缓存。旧包迁移按来源处理草稿和预设，保留个人导入项、诊断日志和其他存档的数据。
- 授权包在浏览器支持时使用不可导出的离线密钥句柄。工坊升级同步存档选择，内容切换后丢弃旧下载。自建素材和包内缓存按来源区分。
- 授权楼层按事件标识恢复下一轮提示，修正备份核验、旧剧情日期、插件装备更新、变量移动、流式输出与模型 JSON 解析。保留当前主线的行动草稿、单字段人设、创角预设确认、单一世界书和配图暂停策略。
- 移植服务端流式请求、异常回收、自检与代理处理，补充便携构建、公钥配置、战斗与制作、角色和主题兼容性测试。
- 本地验证使用 Alpha 4.3.8，全量 732 个测试文件通过，15,132 项通过、15 项跳过。另行复跑审查中的 18 个边界用例，全部通过。Chrome 独立配置验证了设置页导入、刷新保留及卸载，测试授权验证了离线解密、跨标签续期与退出。真实 Discord 登录、线上下载和公网反向代理尚未验证。

## 1.0.2 · 统一楼层内容来源与回合协议

- 默认开发入口与发行版均读取已安装的内容包。创角与楼层请求按同一份世界书的 UID 选择条目。旧版 Alpha 需升级至 4.3.8，保留存档兼容标识。
- 编年史读取角色亲历记录。随机事件仅按本轮提供的候选结算，重算复用原名单，主线事件单独处理。
- 暂停自动配图、手动配图和重画。保留设置及已有图片的查看、收藏和导出。

## 2026-12-24 · 后台总结随分支推进（S01）

- 添加记忆、继续剧情或刷新时，保留原楼仍有效的总结。连续推进合并为最新一轮，前一份落库后再按覆盖范围规划。切档或改走其他分支时，未领取的旧计划不再发送，已发请求只在原楼收尾。
- 已发送的总结被主动取消后保留失败记录，提示到「场外讨论 → 总结」重试或删除。切换或锁定内容包时取消任务并清空排队计划。
- 在隔离存档中模拟模型响应，覆盖规划、发送和刷新期间推进，以及改写原文、切换分支与存档、锁包和显式重试。

## 2026-12-24 · 游戏行动、插画提示词、创角与素材回导

- 正式游戏中，背包、装备、重铸、技能、加点、任务、旅行等玩法只填入行动框。玩家发送后由 AI 决定结果。移除从普通面板直接删除任务、技能和角色或指定当前位置的入口。保留变量编辑器、授权插件及人设、记忆、焦点等资料编辑。
- S02 保护未发送的行动和赠礼。替换或直接发送前确认，追加保留原文。重新打开选项仍能保留上一条选择前的手写内容。
- U02 插画提示词按「图像生成 → 提示词生成」的连接与采样参数发送，明确绑定的连接失效时提示重新配置。缓存命中时不请求文字模型。
- C06、C07 编辑自定义条目时固定大类和 ID，允许修改类内类型。新建重置表单，只沿用上次成功创建的分类。
- M03–M05 散装导入和素材包读写共用大小限制，超限原件可另存，大包可拆分下载。整表读取失败时停止导出，也可主动选择导出有明确标识的不完整包。特殊曲名经过可逆转义，重复导入不再新增副本。

## 2026-12-24 · 修复数组移动失败时丢失来源（G08）

- 移动目标含无效数组下标时，整条操作跳过并提示。数组长度字段仍可直接赋值，不能用作中间容器。后续有效更新正常保存。

## 2026-12-24 · 任务结算交给 AI

- 原卡回合和回复重算直接执行模型给出的变量更新。移除交付账本、目标解析、收货核对和奖励拦截。旧楼层原样保留，新楼不再继承交付记录。
- 旧 Agent 同步移除奖励暂存、净额核验和结算冲突对正文、摘要与归档的干预。生成物品时按指定收件人分批，旧交付标识不参与分批或入库。

## 2026-12-24 · 实机测试结构化问卷、楼层引擎埋点与预览锁补齐｜分支 `fix/turn-preview-lock-and-playtest`

- **实机测试结构化问卷（三入口 + 汇总）**：新增 `src/core/playtest/playtest-survey.ts`、`src/ui/components/shared/PlaytestSurveyModal.vue` 并扩展 `src/core/types/types-playtest.ts` 与 `src/ui/lib/playtest-client.ts`，消费中心服 `/api/v1/playtest/config` 下发的 `survey` 定义（支持 `rating` / `single` / `multi` / `text` 四种题型，允许表单为空；为空时不显示入口）。接入**首页常驻按钮**（`HomePage.vue`）、**游戏菜单项**（`GameMenu.vue` / `GamePage.vue`）与**退出游戏回首页弹出入口**（`PlaytestRatingBar.vue`：有问卷时弹出问卷替换打分条，无问卷时回退原 1-5 星评价条）；`scripts/playtest-report.mjs` 新增独立 `## 问卷` 聚合章节与概览表「问卷」列。
- **楼层引擎实机测试埋点补接**：`src/core/playtest/playtest-projection.ts` 新增纯函数 `projectFloorTurnEnd()`、`src/ui/lib/playtest-client.ts` 新增 `recordFloorTurnEnd()`，接入 `src/ui/lib/use-turn-game.ts` 回合收尾上报（恢复满 5 回合评价/问卷弹窗计数）与 `src/ui/lib/use-turn-controls.ts` 的 `rollback` / `restore_snapshot` 埋点（与 `regenerate` 互不重复）。
- **楼层版预览锁（`VITE_WEB_PREVIEW_LOCK=true`）补齐**：`HomePage.vue`（`startOrContinue` / `loadGame`）、`SaveManager.vue`（`:turn` 分支新建/导入备份/继续与无规则时隐藏「管理内容包」）、`use-turn-controls.ts`（`newGame`）与 `TurnComposer.vue` 统一接入预览锁拦截。

## 2026-12-24 · 前后端分离网页部署、实机测试数据收集与内容包五步强校验｜分支 `feat/web-separation`，**已实施，离线全过、待公网真机复测**

- **前后端分离与受控兜底转发**：新增独立公网后端 `server/web-app.ts` / `server/web-server.ts`（单文件构建 `npm run build:web-server` → `dist-server/web-server.mjs`）、`deploy/web/`（Dockerfile / docker-compose / nginx / `.env.web.example`）与浏览器直连通道 `src/core/api/direct-transport.ts`、`src/core/api/bff-base.ts`。公网模式默认纯浏览器直连且隐藏前端转发开关、锁定写回路由与服务器本地插件目录（`pluginsDir` 禁用）；显式开启转发时强制 `X-Poem-Auth` 会话验签（`server/security/proxy-auth.ts`）、RPM/并发限流（`server/security/rate-limiter.ts`）与 DNS 级 SSRF 防护（`server/security/ssrf-guard.ts`）。详见[公网网页版部署说明](reference/web-deployment.md)。
- **实机测试数据收集与反馈**：新增 `src/core/types/types-playtest.ts`、`src/core/playtest/playtest-projection.ts`、`src/core/persistence/playtest-records.ts`、`src/ui/lib/playtest-client.ts`、`server/routes/playtest.ts`、`scripts/playtest-report.mjs` 及前端同意/评价/反馈/管理组件（接入楼层游戏页菜单「反馈」与消息右键「反馈这一段」）。Dexie **保留 v36 给插件系统三表**，将设备本地表 `playtestEvents` / `playtestReports` 顺延至 **v37**（`DB_VERSION = 37`，不进 FullBackup 与单存档导出，补齐 `v36 → v37` 升版单测），支持按账号与批次隔离。
- **官方内容包五步强校验、双块物理隔离与预览锁**：新增 `src/core/content/pack-policy-runtime.ts`、`src/ui/lib/pack-policy.ts`、`src/ui/lib/web-preview-lock.ts` 与 `vite.config.ts` 构建期 ECDSA P-256 公钥校验（`npm run build:web` 缺公钥即阻断）；严格模式下解密前完成格式、密文 SHA-256、官方签名与 Discord 账号强绑定校验，世界书与预设落实双块物理隔离，保护区不落盘明文且全库/单档导入导出与调试导出剥离受保护内容。
- **战斗协议排序修复**：`src/core/combat/sandbox/protocol.ts` 同序战斗协议条目改为按声明顺序稳定排列。

## 2026-12-23 互动式推进与角色登场

- 新档可选择互动式推进，默认关闭。开启后正文逐节、逐段浮现，读完再显示行动选项。设置页不再单独控制正文演出。
- 楼层正文用 `<beat/>` 分节。完整的 `<char_info>` 在原位显示角色卡，首次揭晓时播放扫光和粒子动画，重读历史时静态显示。
- 登场卡沿用原卡立绘、配色和台词，支持直接打开档案、状态、装备、技能和背包。查看时暂停推进，编年史不显示尚未读完的楼层。详见[互动式推进](reference/turn-replay.md#互动式推进)。

## 2026-12-22 · Story v2 交付一致性与上下文优化（CTX-01 至 CTX-06）｜分支 `fix/story-v2-ctx-01-06`，**已实施，离线全过、待真机复测**

- **CTX-01 交付一致性（旧 Agent + 原卡）**：旧 Agent 新增显式 `add` 增量、结构化净额契约 `DeliveryNetContract` 与 `state/delivery-settlement.ts`、`StateManager.commitDeliverySettlement` 事务级写锁复核（按调度顺序演进工作态，防重放、余额覆盖、多余回执与矛盾终态，冲突仅回滚本笔并保留先提交交付与独立收入，结算冲突阻断虚假成功归档）；原卡在保留逐条结算规则的前提下接入 `turn/delivery.ts` 与 `InventoryFlow` 轨迹采集，支持同回合先采后交与分支本地跨回合已验证账本 `questDeliveries`（含复合委托按物品核算分批进度），预扣除显式赠礼并拦截自用、扣后回补、私人转交及遗漏扣货（保留可修正草稿）。同步内容仓 `request_dispatcher` / `vars_update` 提示词与示例。
- **CTX-02 记忆召回预筛选与窗口预算**：`memory/story-recall.ts` 与 `agents/agent-orchestrator.ts` 引入默认 40 条 / 8,000 token 候选预筛选（「继续」场景回退、归档与来源双向关联），首轮及格式重试均按实际外发输出上限核算整包预算，超窗时跳过模型调用并回退本地补取。
- **CTX-03 归档详情后台细化**：`memory/story-archive*.ts`、`persistence/database.ts`、`ui/lib/game-pipeline.ts` 与 `ui/lib/story-archive-status.ts` 将归档详情细化移出前台等待，简要归档先落库后恢复输入，后台按条串行细化并支持前台优先、锁内指纹复核与跨刷新恢复。
- **CTX-04 实体生成世界书收窄与安全补查**：新增 `content/entity-lore-filter.ts`，在模板装配与 EJS 求值前按实体类型与场景裁剪可读世界书；统一注册与执行侧 `allowedToolIds` 白名单（`[]` 禁用全部、`undefined` 默认允许），`query_lore` 复用只读 EJS 渲染并抑制未安全展开的模板源码。
- **CTX-05 状态更新分层投影**：`prompts/context-visibility.ts`、`placeholder-registry.ts`、`prompt-state-projection.ts` 与 `prompt-session-assembler.ts` 保留全员简表并按更新对象、物主与在场状态分层提供详情，统一去重背包与 `detailScope` 生命周期。
- **CTX-06 资料选择稳定前缀与目录触发**：`content/lore-activation.ts`、`content/lore-selection.ts`、`prompts/story-context-v2.ts` 精简情境并将固定指令与稳定目录置前，同步内容仓炼金、材料采集与贸易等 4 条世界书触发与摘要。
- 验证：引擎全量测试、53/53 专项验收用例（`round4-` / `recheck-` / `review-` / `round5-`）与静态检查全部通过；真实供应商计费/缓存命中、模型生成质量、真机恢复输入延迟与完整原卡长程对照仍待实机验证。详见[52 回合实测复核](reviews/2026-12-21-story-v2-52-turn-review.md)与[独立验收报告](reviews/2026-12-22-story-v2-acceptance.md)。

## 2026-12-22 恢复创意工坊

- 首页、设置页和游戏菜单可从扩展管理进入工坊。适配上游分页、筛选计数与仅提供预览的项目。无社区源时保留本地管理，登录状态按社区源隔离。
- 安装、更新、卸载将世界书、规则和项目记录放在同一事务中，写入失败维持原状态。查更新保留已装版本的名称和分类。
- 创角及已有楼层存档按项目选择世界书与美化规则。更新和卸载后按本机安装状态读取，避免继续使用旧档保存的正文。支持纯美化项目，拒绝用空项目覆盖已有内容。
- 楼层世界书按文本资料处理，遵循开关、常驻与关键词条件。楼层美化保留脚本限制。详见[操作与复验](reference/original-ui-on-floors.md#创意工坊)。

## 2026-12-22 回复操作与人设编辑

- 右键编辑最新回复，原位保存。手动更新变量时从父楼重放当前指令。重新生成先回退，再按当前预设和原行动组装请求。
- 移除润色入口，连接选择移入 API 设置。点击主角头像可编辑人设、上传肖像，分别裁剪和预览头像与立绘。
- 暂停独立战斗和额外经验倍率，战斗按原卡处理。行动、手动配图和创角剧情规划暂不可用。
- 隔离浏览器使用原卡资料和模拟回复，验证创角、回复编辑、重复重算、重新生成及肖像裁剪。详见[回合操作说明](reference/turn-replay.md)。

---

## 2026-12-22 原界面接入楼层引擎

- 桌面与窄屏共用一套游戏页。原工具栏、人物档案、道具、任务、地图、日历、记忆、剧情、快照、变量、调试及本地插件读取当前分支。保留行动、讨论、分支和记录。
- 聊天支持逐节演出、更新卡、插画、选项、右键操作与润色还原。回退恢复这次输入，重抽复用本轮记忆和获准的插件告知。存档支持改名、预览、插画资料备份和原图 ZIP。
- 首页、创角和游戏使用同一份连接表单。生成参数由预设控制。创角设置不会改写上一个存档。
- [逐项验收与测试范围](reference/original-ui-on-floors.md)

---

## 2026-12-21 · 八步角色创建接入原卡楼层存档

- 首页和存档管理恢复原创建页。准备页选择连接、默认预设、直出模式，最后一步确认角色和开场。小屏上八个步骤与确认按钮均可直接操作。
- 第 0 楼保存创建记录和原卡初始状态。确认后由当前预设生成第一幕，离线可先存档。重进游戏不会自动重发开场。取消和创建失败保留草稿。
- 人物选择、命定核心、剧情大纲和开局物品随档生效。本机试玩和导入内容包使用同一向导。详见[角色创建和第一幕](reference/turn-replay.md#角色创建和第一幕)。

## 2026-12-21 · 原卡模式按原有变量规则结算

- 直出和缓存直出按顺序处理变量更新。单条命令无效时记录原因，继续处理其余命令。原卡字段规则和自动化决定每条更新的实际结果。
- 允许替换对象、整包修改、带物品创建人物、改名移动和覆盖已有物品。赠礼只填入行动，前端不再核对库存守恒、指定接收人或转移属性。
- 本地操作的结果仍会告诉模型，后续叙事可以继续修改相同字段。保留损坏回复的草稿、同一回合重复保存保护和分支快照。

## 2026-12-21 · 原卡与预设助手沿用游戏主界面

- 首页按原卡存档更新时间提供「继续」，恢复「开始前的三步」。新建和存档管理沿用同一游戏页。设置里的「数据与备份」只展示当前可用的备份和存储操作。
- 移除独立原卡游戏页。通过 `GamePage`、原聊天区与输入栏接入流式预览、行动选项、重新组装、修正和草稿。场景、任务与角色信息从当前楼层读取。讨论、总结和本档预设可从工具栏进入。
- 窄屏按故事、场景、状态和工具切换面板。修复从存档管理叠开新建窗口时的遮挡，保护未发行动和授权失效时正在编辑的修正。
- 本机固定原卡和已安装的内容包共用一套界面。开发命令和验证范围见[原卡游戏与楼层回放](reference/turn-replay.md)。

## 2026-12-21 · 原卡版的预设插件与单次工具输出

- 原卡版 API 设置保留连接与模型，参数和流式选择移到预设。旧档与原条件重抽保留兼容路径。
- 新增内容包隔离插件接口，支持配置、消息编排、单次正文工具、回复长度提示、行动选项、讨论和分层总结。原始 ST 脚本不会在页面执行。
- 发行版从内容包读取经摘要校验的原卡资料。受保护模式关闭原文导出与完整预览，重抽按原版本复原并核对实际请求。构建、使用和备份见[原卡游戏与楼层回放](reference/turn-replay.md)。

## 2026-12-21 · 原卡回合、预设助手与直出建档

- 原卡与旧版建档只提供直出和缓存直出，已有 Agent 档仍可读取、备份与维护。恢复旧向导时保留人物和开场，需重新选择有效的直出模式。
- 命定之诗原卡预设只提供 Prime 2.4.2。助手可配置默认模式、渠道缓存策略、流式输出、采样与提示条目，能从游戏内设置预览当前行动。旧版差异不会跨预设套用。
- 原卡支持明确的赠礼行动、确认丢弃和修正已提交回复。调试记录区分本地历史复用、渠道用量和预算裁剪。回放与原生对照按当前预设版本核对。
- 本轮只做静态检查。新版原生对照、浏览器连续游玩和长档验收仍待实测。见[设计对照与验收范围](reference/turn-replay.md#设计对照与验收范围)。

## 进行中 / 近期交付（按交付时间倒序）

### 2026-12-21 原卡回合与独立存档（开发中）

- 原卡存档支持只读查看分支和导出备份，无需先加载匹配的原卡规则。
- 预设助手显示本档是否跟随默认，补齐外貌权重、语言、篇幅、对白、转述与历史过滤的配置和 ST 导出。应用新设置前保留旧配置，历史设置失效时允许从原值恢复。
- 正文与流式预览使用本地面板，不执行模型给出的 HTML 或脚本。进入设置再返回同一楼层时保留未发送的行动。分支搜索只使用可见文字。
- 保护本地结算资源，拒绝残缺对象覆盖和条件恢复误用。手动修正草稿时核对被替换的版本，删除非当前存档前核对已下载的完整备份。

- 游戏内预设助手预览共用正式回合的请求准备步骤，读取行动框、分支与连接预算，展示适配后的消息。设置页保留固定示例。
- [原卡入口与楼层回放](reference/turn-replay.md) 使用锁定的卡片、Schema 和自动化，模型读取筛选后的 JSON，更新沿用 MVU 扩展补丁。新档只走一次主生成。
- 内容包新增可选的 `turnPresets` 分节。命定之诗的原卡模式默认 Prime 2.4.2。预设助手支持本机默认、按档设置、配置方案、导入导出、高级编辑、提示预览和独立场外讨论。保持旧版内容包及旧版直出预设兼容。
- 接入可取消预览、同条件重抽、重组、错误草稿、逐项转换记录、角色和本地行动。已提交楼层与生成请求按存档隔离，提供单档与批量备份。
- 保留旧档入口和原有状态引擎。真实长期游玩、叙事盲评、正式页面与整库恢复的发布验收尚未完成。

### 2026-12-11 插件系统并入主线

- 本地插件可按存档启用。界面、命令、存储和示例见 [插件创作者指南](reference/plugin-authoring-guide.md)。
- 插件三张表顺延到 Dexie v36，保留 v34 引擎日志和 v35 自制开局条目。命运点命令复用现有账务入口，余额不足时整批回滚。
- 保留主线回合日志与直出容错。损坏的更新块导致拒收时，插件待告知内容留给下一次尝试。

### 2026-11-30 响应式代理落库静默失败四处修复｜分支 `fix/detach-persist-writes`，**已实施，未真机验证**

- 起因：2026-11-30 前端审查发现，Pinia 对象只展开一层就交给 Dexie，嵌套字段仍是 Vue Proxy，IndexedDB 抛 `DataCloneError` 被吞掉，界面提示成功、刷新后丢失。原测试全部 mock 了数据库，所以一直是绿的。
- 地图标记编辑：新增 `save-profile.ts` 的 `persistMapMarkers`（`withSaveWriteLock` + 锁内重读，只覆盖 `worldFlags.mapMarkers`），删 `setMapMarker` / `removeMapMarker`；`useMapMarkers.setMarkers` 深拷贝入参，存档无标记时编辑不再污染内容注册表。
- 润色 / 还原润色：`game-store` 的 `persistMessage` 改为 `detach`（消息带 `storyGameTime` / `stage` / `stateUpdates` 时原先必失败）。
- 存档改名：新增 `game.renameSave`（锁内重读后只改名，顺带不再拿陈旧整档覆盖引擎刚写的字段），SaveManager 改调它。
- 音频：`database.ts` 的 `saveAudioTrack` / `saveAudioPlaylist` 入口 JSON 往返（照 `savePreset`）；素材：`asset-store` 的 `claimByUser` 改 `detach`（带取景 `framing` 的行改名 / 设主图原先失败）。
- 测试：新增 `tests/core/state/save-profile.map-markers.test.ts`、`tests/ui/stores/audio-store.persist.test.ts`，并改造 MapPanel / game-store / database / asset-store / SaveManager 用例，落库类用例用 fake-indexeddb（`tests/ui` 用真 reactive 对象，`tests/core` 用嵌套裸 Proxy；SaveManager 组件测试仍 mock store，只断言改调 `renameSave`），新增与改造用例修前均红。

### 2026-11-28 直出正文外壳缺失时救回｜分支 `fix/direct-envelope-fallback`，**已实施，修复后未真机验证**

- 起因：真机（finish_reason=stop）被拒的直出回复，结构块完整、JSON 合法，只是正文没有外壳 —— 要么只有 `</maintext>` 没有开标签，要么正文完全裸露、直接接 `<options>` 等结构块（有时紧跟在 `<thinking>` 之后）。旧规则一律报「需要一个完整的 maintext（或 gametxt）区块」整楼拒收。
- `agents/direct-blocks.ts` 的 `locateDirectBlocks`：信封成立时行为不变；不成立时按 G1–G4 与 R-A / R-B 救回，`DirectBlockLayout` 增加可选 `envelopeRescue`（`close-only` / `bare`）。G1 零个信封开标签（A1 规则没有放宽，只要有任何信封开标签就不救）；G2 `direct_updates` 恰好 1 个开标签并已配成完整块；起点为最后一个完整思考块之后（无则文首），思考块之前（开头的代码围栏行除外）还有文字就不救；R-A 唯一闭标签格式完整、在起点之后、第一个结构块之前，R-B 零个闭标签时终点为 options / character_updates / direct_updates 已配对完整块里最靠前的开标签；正文候选开头的代码围栏行去掉；G3 候选里不得残留 `<think` / `</think`，也不得出现 `story/story-output.ts` 的 `CONTROL_TAGS`（本次改为导出）里任一控制标签的开标签或闭标签；G4 候选非空。
- `agents/direct-output.ts`：救回时草稿 `normalized` 记一条（「`<tag>`：缺少开标签，已按闭标签之前的内容接纳为正文」或「maintext：缺少正文外壳，已按首个结构区块之前的内容接纳为正文」），沿用 warn `direct.output_normalized`；未加草稿字段与日志事件，`fatal` 文案不变。
- 不改协议文字与 `DIRECT_OUTPUT_REMINDER`（`direct_cached` 不冷建），不改流式投影：这类回复在流式预览中仍为空，接纳后才显示正文。不救「有开标签、无闭标签」的截断形态。已知限制：不带思考标签的思维链前言会整段进入正文。
- 契约：[直出模式 · 坏项丢弃继续](reference/direct-generation.md#坏项丢弃继续2026-11-21)「仍整楼拒收」清单里的 2026-11-28 更正。测试：`tests/core/agents/direct-blocks.test.ts` 新增 26 例（正例 10、反例 16），`tests/core/agents/direct-main-normalize.test.ts` 新增 2 例（无缓存、缓存直出各 1）。

### 2026-11-28 诊断缓冲：toast 与未捕获错误可事后读取｜分支 `feat/diag-log`，**已实施，浏览器已验证**

- 目的：AI 在浏览器里自测时，一闪而过的 toast 和没被接住的异常也能事后读到。
- 新增 `src/ui/lib/diag-log.ts`：内存环形缓冲（最近 200 条），`reportDiag` 写缓冲并按级别打 console（前缀 `[toast]` / `[error]` / `[rejection]` / `[vue]`），永不抛；`installDiagHooks(app)` 挂 `window.__podDiag`（`entries()` / `clear()`）、`error` / `unhandledrejection` 监听与 `app.config.errorHandler`（串联原 handler）。
- `ui-store.toast()` 每条提示都经 `reportDiag` 记录；`main.ts` 在 `createApp` 后安装钩子。开着「完整运行日志」时这些 console 输出也会被引擎日志采集。
- 不做持久化：刷新页面后缓冲清空。资源加载失败（img / script 404）不采集。
- 测试：新增 `tests/ui/lib/diag-log.test.ts`，`tests/ui/stores/ui-store.toast.test.ts` 补 console 映射与写缓冲用例。2026-08-16 审查报告闭环表「全仓零全局错误兜底」一行改为部分完成。

### 2026-11-27 整合审查遗留 L1–L6 收尾 + 首页「开始前的三步」引导｜分支 `fix/beta-prep-l1-l6-onboarding`，**已实施，未真机验证**

- 范围：[两周整合审查](reviews/2026-11-25-consolidation-review.md)「遗留问题」节里晋升到 `docs/known-issue.md` 的六条缺陷 L1～L6（该节已从 known-issue 删除，报告闭环表与遗留节加 2026-11-27 注记），以及 [beta 发布前检查清单](planning/2026-11-20-pre-beta-release-checklist.md) 阻塞项「首次上手路径缺失」的应用内一半。
- L1 预演按槽位卸下：`state/patch-rehearsal.ts` 删掉不带名字的 `unequip_item` 放行分支，按槽位卸下同样走 `reduceCharacterPatch`；工作副本已按补丁顺序落下同批的穿戴 / 拆分，槽位为空就在预演里抛「该槽位无穿戴」，`buildDirectPatches` 只丢这一条并记 `dropped`，不再整楼提交失败。实际影响面在预演层：直出契约在 parse 层构造不出只给槽位的卸下。
- L2 内容包操作看标签页锁：`stores/content-store.ts` 的五个入口（`installProtectedPack` / `uninstallProtectedPack` / `installPack` / `upgradePack` / `uninstallPack`）写入前经 `findSavesLockedElsewhere` 试探，存档被别的标签页占着时返回新状态 `saves_in_use`、零写入；`upgradePack` 在给玩家看升级 diff 之前就先试探一次。提示文案唯一出处 `lib/save-tab-lock.ts` 的 `PACK_SAVES_IN_USE_MESSAGE`，设置页内容包分区、内容状态横幅与 `pack-uninstall-flow.ts` 按此分流 toast。写入失败时 `rollbackTo` 还原前再试探一次：命中时**仍整库还原**（未做范围化回滚），在抛出的错误文案后追加 `PACK_ROLLBACK_SAVES_RESTORED_NOTICE`，提醒刷新那个标签页；追加时构造新错误（原错误挂在 `cause`，原 `name` 非 `Error` 时写进文案），不改原对象 —— `DOMException` 等的 `message` 只读，原地赋值会抛 `TypeError`，跳过回滚后的内存恢复与 `wb.hydrate()`。
- L3 混合输入指针源：`lib/fx-pointer.ts` 的全局 `pointermove` 改按 `(any-hover: hover)` 注册，并丢弃 `pointerType === 'touch'` 的移动；触屏笔记本 / 接了鼠标的平板上 fx-foil 的光泽跟随鼠标。
- L4 无标签箭头标题：`lib/action-digest.ts` 在格子里没认出行动者时，标题 `甲 → 乙` 除了左边是名字形态，还要格子已认出目标，或箭头任一侧的名字在面板正文里**作为单位**出现（行首单位名、资源记号前的名字、名册单位、多目标行 `→ 名字`），才判交锋；叙述句里提到不算。旧格式「仅标题 + 结果行」的面板因此退回通用收起视图。
- L5 entity_gen 层数：`agents/entity-gen-parse.ts` 状态块的 `stacks` 解析不出数值回落 1；`maxStacks` 解析不出回落已解析的 `stacks`（至少 1）—— 比 known-issue 原写的「回落 1」更稳，免得 `stacks` 为 3 时上限被压成 1。显式 0 保留。
- L6 投影改由词表驱动：`variables/state-tree-projection.ts` 子节点按词表 `kernel` 取缺省值，需要改写的值按内核字段名登记在各实体的变换表里；`state-tree-spec.ts` 新增现算节点的派生标识 `derived`（年龄 / 生日 / 基础上限 / 时段 / 天气 / 回合），并给 `_生命层级` / `_升级所需经验` / `_属性点` 补了 `kernel`。背包 / 装备 / 技能等容器节点没有 `kernel`（加上会撞「同实体不重复」闸门），在投影里按词表节点登记组装方式。投影纳入 `tests/core/variables/state-tree-spec-source-gate.test.ts`。`kernel` / `rule` / `derived` 都不进协议文字，协议文字逐字节不变，`direct_cached` 不冷建。投影输出与改造前逐字一致（含存量档宽松形状：文本数组 / 词条与数值字典为 `null` 时不出键、`effects` 为数组或分号串与 `identity` 为字符串时沿用旧的展开结果、登神长阶 / 神国为非对象真值时出空壳），已用打包后的新旧 `buildStateTree` 在规范与宽松随机数据上逐字差分确认。唯一差异：登神长阶的要素 / 权能 / 法则是旧 Record 形状等不可迭代值时，旧投影整棵树抛错（tree 协议下该存档这一轮发不出去），现按空清单投影；原先能投影的存档内容不变。
- 首次上手引导：新增纯函数 `src/ui/lib/onboarding.ts`（`deriveOnboardingSteps` / `resolveOnboardingPanel`，界面文案的唯一出处，对齐 README「首次游玩」）与 `src/ui/components/home/HomeOnboarding.vue`，`HomePage.vue` 接线。三步：导入内容包（建议）/ 添加 API（必须，附 Embedding 可选副项）/ 新建存档（必须），每步带直达按钮。完成与否全由真实状态推导（content-store、`settings.apiPool` 经 `buildApiEndpoints` 筛 LLM 源、存档列表），任一数据仍在读取时不渲染；只持久化 `UiSettings.onboardingDismissed`。必需步满足后自动收起，三步全完成连入口一起隐藏；点「不再显示」后不再自动展开，收起入口仍可手动重开。授权包被锁定（内容态回落占位但保留 `activePackId`）时内容包步判「需处理」，提示重新登录或检查更新。布局：宽屏卡片贴左栏右侧、底边对齐按钮列向上生长，高度按横幅下沿封顶、卡内滚动、标题行 sticky；窄屏（宽 < 1100 或宽高比 < 23/20）排在按钮列下方，`.home-page` 定高自身滚动，`.home-stage-ui` 不许收缩。
- 测试：各条随改动补了回归用例（`tests/core/state/patch-rehearsal.test.ts`、`tests/core/agents/direct-salvage.test.ts`、新增 `tests/core/agents/entity-gen-parse.test.ts`、`tests/core/variables/state-tree-projection.test.ts` 与 source-gate、`tests/ui/stores/content-store-executor.test.ts`、`protected-content-pack.test.ts`、`tests/ui/lib/save-tab-lock.test.ts`、`fx-pointer.test.ts`、`action-digest.test.ts`、新增 `tests/ui/lib/onboarding.test.ts` 与 `tests/ui/components/home/HomeOnboarding.test.ts`、`HomePage.test.ts`）。未跑真实模型、未做真机游玩。首页引导用 headless Chrome 在 1440×900 / 1366×768 / 1280×720 / 1100×800 / 1024×768 / 900×780 / 800×600 实测默认、全部展开、收起三态（2026-11-27）：卡片不出视口、宽屏卡片不与横幅相交、关闭可点、页面可滚到底；遗留两处低危外观问题记入 `docs/known-issue.md`。
- 文档：`docs/known-issue.md` 删去该节；审查报告闭环表与遗留节、`docs/planning/2026-11-20-pre-beta-release-checklist.md`、`TODO.md` 首条、根 `AGENTS.md` 进度表、`src/core/AGENTS.md`、`src/ui/AGENTS.md`、`README.md`「首次游玩」的 2026-11-27 注记。

### 2026-11-25 两周整合审查修复｜整合分支 `refactor/review-fixes-2026-11-25`（PR #待定），**已实施，未真机验证**

- 范围：[两周整合审查](reviews/2026-11-25-consolidation-review.md)（PR #142～#182）第一批 A1～A12 与第三批 R1～R8，分七波 20 个分支逐个合进整合分支，每波过一轮审查。逐条状态与遗留见报告「修复状态闭环表」与「遗留问题」节；其中 6 条缺陷晋升到 `docs/known-issue.md`。第二批发布事项（引擎版本、内容仓收口、真机验证）按裁定不排期。
- 直出：`agents/direct-blocks.ts` 的 `locateDirectBlocks` 统一定位正文信封与 `direct_updates`，思考块里提到标签不再整楼拒收（A1；合法输出之后再提开标签名改按截断拒收）。校验改契约表驱动，值类型表 `DIRECT_VALUE_TYPES`，坏值只丢该行，归一化只做无损纠正（A2 / R1）。`direct-main.ts` 拆成 `direct-request` / `direct-send` / `direct-write-stats`，草稿携带开关与原文路径，接纳不再重读开关（R2）。
- 变量协议与状态：资源整对象写入不依赖键序（A7）；AI 来源命运点超扣钳 0、金钱钳 0 且非有限值归 0，`validateStatePatch` 拒非有限时长与 `update_item` 值类型不符（A2 / A9）；三处原子事务体合一。档案字段改走 `update_character` 补丁，与改名同批、直出在 `commitDirectTurn` 事务内（A8）。新 `state/patch-reducer.ts` 成为角色域与档案域补丁纯变换的唯一实现，StateManager、翻译层与预演共用，影子镜像删除（R5，先落多 op 对照安全网）。修改器撤销改内核快照整体还原，更新块修订与记录写回同事务（R4）。词表 `kernel` / `rule` 成为键 → 字段映射真源，翻译 304 角色 × 40 op 约 514ms → 9ms；translator 拆进 `variables/translator/`，共用工具收进 `state-tree-utils.ts`（R6）。战斗结算脏时长归 null，`vars_update` / entity_gen 状态时长解析不出时回落 60。
- 行动面板：千分位误读、两条回溯正则、带 `→` 标题误判交锋（A3 / A5 / A6）；`<action_info>` 标签识别只留引擎侧 `story-beats` 一份。五种样式共用 `lib/action-style-helpers.ts` 与 `ActionMoreHint`，多人结算在收起态逐人画出（A4），通用 / 名册视图收成 `ActionViewGeneric` / `ActionViewRoster`，时间常量与标签表各留唯一出口（R3）。「经验」算结算类关键格。
- 露骨内容：开 → 关后 Agent 模式基线签名与 `direct_cached` 会话签名各重建一次，关时签名不变（A10）；给模型的角色定义按开关投影，旧档首轮冻结用过滤前的书，世界书白名单单一来源 `loadWorldBookSets`（A11）。
- 预设：目录装配共用 `lib/preset-catalog.ts` 的 `buildUiPresetCatalog`，选择键只经 `selectPreset` 写，上下文模板预览按 `storyContextTemplateOf` 找，`reimportedPresetId` 删除（R7）。
- 存档锁：删档、整库导入、清除所有数据经 `navigator.locks.query()` 试探，被别的标签页占用时拒绝（R8）。
- 界面清理：首页快速测试拆成 `DevQuickTestRow.vue` 并以字面量 DEV 门控，生产不打包；删掉被全局规则覆盖的减动效 CSS；fx-foil 改走 fx-pointer / fx-ticker，TurnSeal 复用 `observeThemeSlug`；新增 `useMessageKeyedCache`，两处缓存随消息移除清理；变量修改器拆成三块子组件，状态编辑段独立成 `stores/state-edit-store.ts`（R6 / R8）。
- 工具链：`.gitattributes` 追加 `*.mjs` / `*.sh` 通配 `eol=lf`（A12），本机 autocrlf 下 shebang 不再失效。
- 验证：各条修复随分支补了回归用例；未跑真实模型、未做真机游玩与浏览器走查。
- 文档：审查报告闭环表与遗留问题节、`docs/known-issue.md`、根 `AGENTS.md`、`src/core/AGENTS.md`、`src/ui/AGENTS.md`、`docs/design.md` §6.4、`docs/reference/direct-generation.md` 与 `direct-generation-cache.md` 的 2026-11-25 注记。

### 2026-11-23 行动面板五种样式 + 战斗行为卡并入行动面板｜分支 `feat/action-info-beautify`，**已实施，未真机验证**

- 摘要与视图：新增纯函数 `src/ui/lib/action-digest.ts`（`digestActionPanel`：kind / 行动者 / 目标 / 结论 / 资源增减 / 名册 / 掷骰 / 逐目标命中 / 状态 / 结果句，认不出的面板退回 generic，收起时与旧版一致）与 `src/ui/lib/action-panel-view.ts`（`buildActionView`：卡片该画什么）。
- 样式：全局设置 `actionPanelStyle`（`src/ui/lib/action-panel-styles.ts` 唯一目录 + `composables/useActionPanelStyle.ts`）：对决条（缺省）/ 血条残影 / 战报行 / 跳字舞台 / 打出的牌；入口在「设置 → 消息显示 → 行动面板样式」与每个面板右上角的齿轮菜单（`ownModalFocus` 接管焦点）。旧设置缺键或坏值回落对决条。
- `ActionPanel.vue` 重写：每个面板一个 `<details>`，收起视图由 `components/game/action-panel/ActionStyle*.vue` 之一渲染，展开体是共用算式区 `ActionPanelCalc`；新 prop `entrance` 由 `BeautifiedNarrative` 在 once 档（特效闸门开、新到正文）传入，播样式自己的入场，历史消息不播。入场只动 opacity / transform，登记见 `docs/design.md` §6.4。
- 删除 `CombatBeatCard.vue` 与 `combat-view.ts` 的 `parseCombatBeat`：带 `|行动者|` 的直出战斗逐拍也交给 `ActionPanel`（交锋视图）；ChatFlow `STAGE_YIELD_SELECTOR` 去掉 `.combat-beat`。
- 协议（`src/core/prompts/direct-prompt.ts`）：正文战斗逐拍先写计算行，面板末尾再写结果行 `|判定|`、`|伤害|`/`|恢复|`、`|变更|名字 HP 旧→新|`（取代 `|消耗|` 与资源现值，含行动者自身消耗）、`|状态|`；两种战斗口径的非战斗面板末行写 `|结果|一句话结论|`。每个 `direct_cached` 存档冷建一次。私有内容包的直出预设已同步同一约定。
- 测试：新增 `tests/ui/lib/action-digest.test.ts`、`action-panel-view.test.ts`、`action-panel-styles.test.ts`、`tests/ui/components/game/action-panel/`、`tests/ui/components/settings/MessagesSection.test.ts`；删除 `CombatBeatCard.test.ts`，相关组件与协议测试随改。未跑真实模型、未做真机游玩与浏览器走查。
- 文档：`docs/reference/direct-generation.md`（2026-11-23 注记）、交互式推进设计稿 §4 / §6.4 / §6.5 / §7 更正注记、`docs/design.md` §6.4、`src/ui/AGENTS.md`。

### 2026-11-22 实验性变量协议 v1（状态树投影 + 路径补丁）第一期｜分支 `experimental-variables`，**已实施，未经真实模型与真机游玩验证**

- 范围：设计 `docs/planning/2026-11-22-mvu-projection-protocol-design.md` §8 第一期 T1–T14（共用内核 + 直出 + 变量修改器 + 每楼更新块 + 度量）。第二期（Agent 模式）与第三期（切默认值、删旧协议）未开始。
- 开关：全局设置 `stateProtocol: 'legacy' | 'tree'`，「设置 → 开发者 → 实验性变量协议（状态树）」，缺省 `legacy`（行为与之前逐字节一致）；只影响两种直出，每切一次 `direct_cached` 存档冷建一次。
- 引擎：新模块 `variables/state-tree-{spec,codecs,projection,sections,patch,translator,edit}.ts`、`state/patch-rehearsal.ts`（从 `direct-output.ts` 抽出预演）、`character/resource-caps.ts`、`prompts/state-tree-prompt.ts`；`direct-main` / `direct-output` / `direct-prompt` / `direct-context-{frame,session}` 按开关分支；`StateManager` 上限重算触发点、新字段落库、`commitPlayerEdit`（整批原子，`metadata.source: 'player_edit'`）。
- 上限拆分：新字段 `maxHpBonus` / `maxMpBonus` / `maxSpBonus`，有效上限 = max(1, 基础 + 额外)；顺带修掉「上限不随升级重算」。新建角色缺席的额外固化为「带来的上限 − 基础」（协调者裁定，偏离设计 §5.6 第 4 条），上限为 0 的项不被抬成 1。
- 文本字段：`StatusEffect.durationText`、`Skill.costText`；战斗沙盒往返、`ACTIVE_EFFECTS`、各状态 / 技能显示面、EJS `stats`（新增「持续说明」键）优先用文本。
- 前端：变量修改器 `game/StateEditorPanel.vue`（`activeModal === 'variables'`，侧栏「变量」）与每楼更新块 `game/StateUpdateBlock.vue`（默认折叠，只有最新一楼可改），各配纯函数视图层；`lib/status-view.ts`；`game-store` 新增状态编辑 / 更新块修订方法；接纳时写 `ChatMessage.stateUpdates` 并清掉更早楼层的前值 / 后值。
- 度量：每楼 `stateWriteStats` 进 `AgentResult` / `DebugAgentEntry` 与日志 `state.write_stats`；离线脚本 `node scripts/analyze-state-writes.mjs <文件…>`。
- 已知限制：从修改器撤销一次更新块修订只还原状态、不还原该楼记录，之后再修订该行会按现值报冲突；修改器第一期不能穿戴 / 卸下装备、不改新闻、人物不可改名。
- 测试：全量 `npx vitest run` 555 个文件、12236 通过 / 12 跳过（2026-11-22 T15 当场实测）。未跑真实模型、未做真机游玩与浏览器走查。
- 文档：设计稿状态行改为已实施并补 📌 注记与 §13；`docs/reference/direct-generation.md` 新节「实验性变量协议（状态树，2026-11-22）」、`direct-generation-cache.md` 新节「状态树协议下的分区」；EJS 创作者规范补「持续说明」；数据字段规范补「状态树投影与新字段」；`src/core/AGENTS.md` / `src/ui/AGENTS.md`；`docs/known-issue.md` 登记一条既有缺陷（`toSaveStatus` 补空描述）；根 `AGENTS.md` 导航、进度表与 ADR-37。

### 2026-11-22 直出尾部格式提醒 + 开局提示词不再重发｜分支 `fix/direct-tail-and-opening`，**已实施，未真机验证**

- 起因：真机 gemini-3.8-flash 一楼只输出裸正文（无 `maintext` / `character_updates` / `direct_updates`），被 `parseDirectOutput` 以「需要一个完整的 maintext（或 gametxt）区块」整楼拒收。请求末尾只有骰池数字、没有格式指令；SillyTavern Prime 预设与角色卡世界书都把格式指令放在最后。
- 尾部提醒：`src/core/prompts/direct-prompt.ts` 新增 `DIRECT_OUTPUT_REMINDER`（重申四个外壳的顺序与成对写出，对思考块中立：预设要求公开思考块时放在 `<maintext>` 之前）。无缓存直出末条 user 消息顺序为 `</dice_pool>` → `tailPrompt`（若有）→ 提醒；缓存直出经 `prepareDirectContext` 新增的可选 `tailReminder` 接在不留存的 `</turn_context>` 之后，不进签名、不进留存 transcript、不改协议常量，`direct_cached` 不冷建。
- 开局提示词：`src/ui/lib/game-pipeline.ts` 的 `buildContext` 在直出模式、`metadata.openingPromptConsumed === true` 且过滤后的历史里已有被接纳的 assistant 正文时不再提供 `openingPrompt`（首轮中断、开局回合从未被接纳的档仍提供原文）。旧直出档（11-09 至 11-20 建、无 `startLoadoutPersisted`）此前每轮把整段开局提示词放进 `direct_state`。Agent 模式不变（`{{SKILL_STATE}}` 仍读它）；缓存直出旧档只多一次 `direct_context.remove: ["openingPrompt"]`，不冷建。已接受的局限：旧档开局清单未落库时，此后只在历史首条消息与记忆里，滚出窗口后模型看不到。
- 测试：`direct-transport.test.ts`（两种直出的尾部顺序、缓存留存前缀不含提醒且不重基线）、`direct-context-session.test.ts`（`tailReminder` 缺省逐字节不变、不进接纳后 transcript）、契约闸门（提醒的外壳顺序与协议「输出顺序：」行一致、≤300 字符）、`game-pipeline.test.ts`（直出认领后不供值、Agent 模式照旧）、新增 `tests/core/agents/direct-opening-prompt.test.ts`。
- 文档：`docs/reference/direct-generation.md` 新节「尾部格式提醒与开局提示词不再重发（2026-11-22）」；`direct-generation-cache.md`、`agent_template_guide.md`、`src/core/AGENTS.md`、`src/ui/AGENTS.md` 加 📌 注记。

### 2026-11-21 直出坏项丢弃继续：只丢最小坏单元，正文与其余更新照收｜分支 `fix/ai-output-format-contracts`，**已实施，未真机验证**

- 机制：`src/core/agents/direct-output.ts` 新增 `DirectUnitError` 与 `attempt` / `salvageRows`，单行、单个子键、单个实体校验失败只删那一个并记「路径：原因，已忽略」；`fatal()` 仍整楼拒收；白名单外键由 `stripKeys` 剥除。草稿新增 `dropped?` 与 `updatesMissing?`。`direct-normalize.ts` 返回 `dropped`，登神形状偏差按单元处理，N5 缺名条目的记录移进 `dropped`。
- 连锁截断：`buildDirectPatches` 返回 `dropped` 与过滤后的 `characterUpdates`，实体被丢时引用它的补丁（含 `transfer` 的 `to`/`from`、equip 被丢条目）与叙事更新一并丢弃；人物解析与提交期同用新模块 `src/core/state/patch-rules.ts`（精确名 / 唯一别名 / 「主角／玩家」，`StateManager` 私有方法改为转调，行为不变）。建补丁时先过同一份 `validateStatePatch`，再按提交顺序（consume → equip → unequip → transfer → modify）预演物品与技能，提交时必抛的补丁逐条丢弃，记录格式「op（target）：提交期报错，已忽略」；loadout 的 `replace` 按条目成「删旧 + 加新」一组预演，失败整组回滚并点名。实体初始状态与 effects 撞名改在建补丁时只对留下的实体判；一个单元只记一条。`fp` 为 null / `{}` / `{delta:null}` 静默删除，带其他键却无 `delta`（如 `{amount:-3}`）记 `dropped`；`character_updates` 缺块、坏 JSON 或任一警告不再作废整楼。
- 仍整楼拒收：正文信封缺失 / 不完整 / 为空；`direct_updates` 不是恰好一个完整区块、非法 JSON 或顶层不是对象（零个开标签按空更新接纳并标 `updatesMissing`）；原型污染键；world `path` 命中禁用段；结构化战斗开启时的坏 `combat`；提交时账本事务失败。
- 协议：`direct-prompt.ts` 改为无变化的 state 子键与 `fp` 整个省略、不写 `{}` 占位，「整楼作废」改为「该条更新不会入库」。2026-11-21 实测长度：开启 9844 → 9925、关闭 9752 → 9833 字符，行数仍为 36。每个 `direct_cached` 存档冷建一次。
- 告警与界面：`AgentResult` / `DebugAgentEntry` 新增 `outputWarnings`；warn `direct.output_dropped` / `direct.updates_missing`；本楼接纳后弹一次不阻塞的 warning 提示；`DebugPanel` 在「结束原因」后列出已忽略项。
- 已知风险：丢掉坏的 `consume` 行而保留制作产物 = 白得物品（只在提示与调试记录可见）；被丢弃的新 NPC 实体已出现在正文，下一楼模型须重建。
- 测试：新增 `tests/core/agents/direct-salvage.test.ts`、`tests/core/state/patch-rules.test.ts`；闸门 3 钉住 `built.dropped` 为空；直出、归一化、传输、契约闸门、调试面板、管线边界测试同步改口径。
- 文档：`docs/reference/direct-generation.md` 新节「坏项丢弃继续（2026-11-21）」（单元边界表 + 整楼拒收清单），原「整楼作废 / 拒收」各处加 📌 更正；`direct-generation-cache.md`、`character-system.md`、直出 v1 设计稿、`src/core/AGENTS.md`、`src/ui/AGENTS.md` 加 📌 注记。

### 2026-11-21 直出格式契约：无损纠正 + 协议补全 + 漂移闸门｜分支 `fix/ai-output-format-contracts`，**已实施，未真机验证**

- 契约常量：新模块 `src/core/agents/direct-contract.ts`（只依赖 `content/field-enums`）收齐 `direct_updates` 白名单，校验器 `direct-output.ts`、归一化与协议文字共用。
- 无损纠正：`src/core/agents/direct-normalize.ts` 的 `normalizeDirectUpdates`（N1–N11：剥围栏、补分区、plot null、随身列表、登神、状态 owner、人物文本字段、effects 平铺与默认值、条目默认值、剥账务键、delta value→amount），草稿 `normalized?: string[]`，warn `direct.output_normalized`；`ParseDirectOutputOptions.plotEnabled?`。刻意不补：loadout 缺 `ascension`、`deityPosition` / `divineKingdom` / `statuses` 缺失、实体 `statuses` 缺 `remainingTime`（补 null 会把已有限时效果改成永久）；`remainingTime: null` 保留。审查后修正：归一化前整体拒收 `__proto__` / `prototype` / `constructor`，动态键复制改为不经原型的写法；人物实体顶层 `ascension` 搬进 `character`（两处都写则拒收）；N10 不进入 `world` 各操作的 `value` 子树（残留账务键照旧拒收）；顶层 effects add 缺时长补 null 并注明按永久处理；枚举外分类映射为「特殊」是明确例外，note 写明原值与映射值。复审后：登神条目缺名不再整楼拒收（HEAD 接纳），改为 N5 丢弃并记 note，人物内与 loadout 顶层同口径，同时连带删除实体 output 顶层 `elements` / `authorities` 的同下标项（`mapAscension` 按下标取 `effectDescriptions`，不删会错位）；loadout 登神缺 `enabled` 按条目推断是对 HEAD 结果的有意变化。
- `character_updates`：`parseCharacterUpdates` 解析前纠正（U1–U4），结果新增 `notes`；`TEXT_FIELDS` / `LIST_FIELDS` 导出并插进 `CHARACTER_UPDATE_PROTOCOL`；直出把 notes 加前缀并入 `normalized`。
- 协议补全：`buildDirectProtocol` 补登神三类条目形状、statuses、loadout 登神整份替换、装备槽 / 物品类型 / 品质、物品修改键、effects 的 value 包裹与必填项、人物必填、JSON 不加围栏、剧情开关、character_updates 名字规则、state 值类型、任务字段、diceUsed 非空；结构化战斗行补 `round` 与 `statusEffects` 形状；审查后再补：character 的 `ascension` 写在 `character` 里、顶层 `elements` / `authorities` 的用途、world path 禁用段（常量插值）、同名效果只写一行。复审后剧情开关与存档字段名两句改为模式中立的「输入状态区块（direct_state；缓存直出为 direct_context）」，缓存直出不再被指向不存在的 `direct_state`。2026-11-21 实测长度：开启 8200 → 9844、关闭 8138 → 9752 字符，行数 35 → 36。
- 闸门：`tests/core/prompts/direct-contract-gate.test.ts`（每份契约清单与 field-enums 词表按登记规则在指定协议行内出现、骨架示例零纠正通过、最大样例零纠正通过并建补丁）；`tests/core/agents/direct-main-normalize.test.ts` 钉住 `plotSettings.mode` → `plotEnabled` 与 warn `direct.output_normalized` 的接线，以及两种直出的输入里确有协议所指的 `plotSettings` 与存档字段名。
- 后果：每个 `direct_cached` 存档冷建一次；Agent 模式 story 与 Story v2 会话重基线一次；引擎协议是超集，不要求与内容包同步发布。
- 文档：`docs/reference/direct-generation.md` 新节「格式容错与协议补全（2026-11-21）」；`direct-generation-cache.md`、`character-system.md`、直出 v1 设计稿与 `src/core/AGENTS.md` 加 📌 2026-11-21 注记。

### 2026-11-21 预设互斥组 + 玩家开关覆写层 + 游戏内「预设」抽屉｜master 工作区，**已实施，未真机验证**

- 互斥组：预设 `settings.extensions.poem.groups` 登记「几选一」的条目（`id` / `label` / `description?` / `allowNone?` / `options[{identifier,label}]`）。引擎纯函数 `src/core/prompts/preset-groups.ts`（读取容错清洗、组状态 ok / none / conflict、选项补丁）。选中状态就是条目自身的 `enabled`，装配逻辑不读组元数据；五区占位条目不能入组。
- 开关覆写层：新设置 `UiSettings.presetEntryToggles[presetId][identifier]`（加载时 `normalizePresetEntryToggles` 收敛），只覆盖 `enabled`、全局按玩家存，作用于只读预设与带 `factorySeedHash` 的行（`lib/preset-entries.ts` 的 `presetUsesToggleLayer`）。只在 `usePresets().catalog` 与 `GamePipeline.loadPresets` 两处套用（`applyCatalogEntryToggles`）；出厂播种、播种指纹、装包、「保存为项目默认」（`pristineEffectivePreset`）读原始行。写入口 `setEntriesEnabled` / `resetEntryToggles`，与原样相同的键写入时丢掉。
- 生效总览：`src/core/prompts/preset-insight.ts`（`summarizePresetEntries`，逐条 token 估算，setvar 成本按读取次数归因）+ `src/core/utils/token-estimate.ts`（字符数 / 1.5 向上取整）；`preset-loader.ts` 抽出判据 `isAssembledPresetPrompt`（模块内）并导出 `listActivePresetPrompts` / `PRESET_SYSTEM_PLACEHOLDER_RE`，`assemblePresetContent` 改用同一判据（行为不变）。
- 界面：`composables/usePresetKnobs.ts` + `shared/PresetKnobGroup.vue` 共用；设置页 PresetManager 按组展示，只读预设拨开关不再复制「（我的修改）」，改文本仍写时复制（副本带当前开关）。游戏内新增「预设」抽屉 `game/PresetDrawer.vue`：侧栏新项 `preset`、`activeModal` 新取值 `'preset'`，改动从下一回合起生效。
- 内容包（私有内容仓）：叙事人称第一 / 第二 / 第三人称做成互斥组 `narration-person`，默认第三人称。
- 文档：`docs/reference/story_preset_format.md` 新增「互斥组」「玩家开关覆写层」两节；`src/ui/AGENTS.md`（含对 2026-11-14「只读一律写时复制」的 📌 2026-11-21 更正）与 `src/core/AGENTS.md` 补注记与新模块。

### 2026-11-20 直出空正文重发一次 + 明确报错｜分支 `fix/direct-empty-response`，**已实施，未真机验证**

- 问题：gemini-3.8-flash 经 OpenAI 兼容代理，用了 6805 个输出 token、约 1.07 万字符原生思考，正文为空；被报成误导性的「直出结果无效：需要一个完整的 direct_updates 区块」，界面归为 unknown。
- 重发：`direct-main.ts` 的 `generateDirectTurn` 在可见正文为空或只有空白时，把同一请求原样再发一次（同一缓存票据，不重新 prepare），`direct_main` 与 `direct_cached` 都适用；结束原因为 length / max_tokens 时不重发、直接失败。每次尝试至多两次计费主请求。格式/解析失败与供应商 error 结果照旧不重试；两次之间已取消则不发第二次。
- 报错：仍为空时错误以「模型返回了空正文」开头，写明思考长度、结束原因、输出 token 数与是否已重发（`direct-output.ts` 的 `isEmptyDirectReply` / `describeEmptyDirectReply`，warn `direct.empty_reply`）。
- 调试：丢弃的那次进 `AgentResult.providerRounds`（调试面板「Provider 往返」）；顶层 usage 只算最后一次。`StreamCallbacks.onComplete` 新带 `finishReason`，直出结果与 `DebugAgentEntry.finishReason` 保存，调试面板显示「结束原因」。
- 缓存：重发沿用同一票据；两次都空只算一次丢弃（不计 `repeated_rejection`）；重发时传输失败照旧使会话失效。
- 界面：`src/ui/lib/turn-failure.ts` 新增类别 `empty_reply`（只思考没写正文，可重试；反复出现就调高最大输出、降低思考强度或换模型/来源）；空正文且结束原因含 safety / content_filter / blocked / blocklist / prohibited / recitation / spii / refusal 的归 `rejected`。
- 文档：`docs/reference/direct-generation.md`（新注记，并就地更正「不自动重试」「零自动重试」两处）、`docs/reference/direct-generation-cache.md`、`src/core/AGENTS.md`、`src/ui/AGENTS.md` 加 📌 2026-11-20 注记。

### 2026-11-20 直出扁平角色实体容错 + 骰池缩小分组｜分支 `fix/direct-dice-entity`，**已实施，未真机验证**

- 问题：模型引入新 NPC 时把角色字段直接摊在 `entities[i].output` 上，整楼以「entities[0].output 含未支持的字段：name、race…」被拒；另外无缓存直出每楼骰池约 6200 字符，大多用不上。
- 扁平容错：`direct-output.ts` 的 `parseDirectOutput` 遇到 `kind: "character"`、`output` 无 `character` 但有字符串 `name` 的项，把除 `statuses` / `elements` / `authorities` 以外的键移进 `output.character`，顶层 `skills` / `equipment` / `inventory` 置 `[]`，结果与嵌套写法一致。草稿新增 `flattenedCharacters?: string[]`，`direct-main.ts` 记 warn `direct.entity_flattened`。协议文字补了嵌套写法示例。
- 骰池：新模块 `src/core/agents/direct-dice.ts`（`DirectDicePool` / `rollDirectDice` / `formatDirectDicePool`）。由 180 个（六种骰各 20 + d20 60）缩到 80 个（各 10 + d20 20）；按骰型分组每行一种（`d20: {12, 5, 17}`，顺序 d4、d6、d8、d10、d12、d20、d100）。无缓存放进 `<dice_pool>`，缓存版 `turn_context.dice_pool` 改为同样字符串的数组（取代 `[骰面数, 骰值]` 对）。
- `diceUsed`：项改为 `{sides, index, purpose, target}`，`index` 是该骰型行内从 0 起的序号；拒绝未知骰型、越界序号、重复 (sides, index) 与缺 `sides`。
- 后果：两份协议文字变化，每个 `direct_cached` 存档冷建一次；私有内容包的直出预设（`direct_combat_policy`）同步改写，🔴 引擎与内容包须一起发布（旧包只让模型登记 `index`，整楼被拒）；每楼 d20 由 60 降到 20，长战斗回合可能耗尽骰池、须按协议提前停下；未用真实模型验证。
- 文档：`docs/reference/direct-generation.md` 新增「实体扁平容错与分组骰池」节；`docs/reference/direct-generation-cache.md`、`docs/planning/2026-11-09-direct-generation-v1-design.md`、`src/core/AGENTS.md` 加 📌 2026-11-20 注记。

### 2026-11-20 角色预设增强 + 主角生日 + 自制开局条目库｜worktree `persona-presets`，**已实施，未真机验证**

- 自制开局条目全局库：新表 `createCustomItems`（Dexie v35，全局，删存档不动）。纯函数 `content/start-custom-entries.ts`（`sanitizeCustomCatalogItem` 收窄任意输入；`planLibrarySave` 把同「类别 + 名称」视为同一条目，替换与写入同事务）；前端唯一读写口 `stores/create-custom-library-store.ts`（只收 `custom_` 前缀 id）。`CustomItemForm` 加「保存到我的自定义库」勾选；选择步骤「我的自定义」组排最前，卡片可从库里删除。`FullBackup.createCustomItems` 为可选字段，导入三态：缺席（旧备份）整表不动、`[]` 清空、有数据整表覆盖。不设品质上限。
- 角色预设弹窗：加「重命名」（行内编辑，查重名）与「仅载入主角」（`applyPresetData(data, 'persona')`：只换主角本人，难度、金钱命运点、起始地点、背景、命定核心、剧情与开局提示词改写保持不动）；详情显示年龄与生日。
- 主角生日（可选，12 月 × 30 日）：`CreateStepBasic` 月 / 日下拉。填了才写 `customFields.birthday` 线索，经 `ensureCharacterAge` 进 `ageAnchor`；开场提示词多一行「生日」；`CreatePreset.character.birthday` 随预设与草稿保存（可选字段，不升草稿版本）。
- 直出年龄：direct / direct_cached 的角色投影经新函数 `projectCharacterAge`（`character/character-age.ts`）改发按游戏时间现算的 `age`（给定生日时带 `birthday`），不再发冻结的 `customFields.age` 与原始 `ageAnchor`；`direct-prompt.ts` 协议加一句「年龄由代码现算，只读」。协议与分区变化使已有 direct_cached 存档冷重建一次。
- 修复：`create-store.resetAll` 未清空性格 / 身材 / 身世 / 补充设定，上一个主角的文本会漏进下一个新档；现在连同生日一起清空。
- 测试：新增 `tests/core/content/start-custom-entries.test.ts`、`tests/ui/stores/create-custom-library-store.test.ts`、`tests/ui/components/create/CreateStepSelections.library.test.ts`；更新 database（v35 / 备份三态）、character-age、direct-context-frame、direct-generation、opening-prompt、create-journey、create-store 与捏人页组件用例。
- 文档：`src/core/AGENTS.md`、`src/ui/AGENTS.md`、数据字段规范、`docs/reference/character-system.md`、`docs/phases/phase7d/current_state.md`。

### 2026-11-20 开局清单落库 + 精简开场提示词 + 初始等级上限，**已实施，未真机验证**

- 初始等级上限：`content/start-catalog-mechanics.ts` 新增 `MAX_START_LEVEL = 10`（所有难度含创造模式）。`createJourney` 在开事务前拒收 [1, 10] 以外或非整数的等级（只拒收不截断）。捏人页等级输入上限由 25 改为 10 并加提示；超限进缺失项；加载超限预设或恢复超限草稿时截到 10、额外属性点清零并 toast 说明，预设列表挂「超出等级上限」角标。
- 开局装备 / 道具 / 技能在建档时结构化落库：新模块 `content/start-loadout.ts`（`buildStartLoadout`，形状对齐 entity_gen 的 add_item / add_skill；同槽首件穿上，同名合并，`parseSkillCost` 从 consume 读消耗），为每条合成纯文本 `protocolText`（描述 / 标签 / 效果 / 消耗 / 数值）。
- 📌 **推翻 2026-07-23 的决定**（f16fe5d：开局清单不落库，写进开场提示词，由 dispatcher 发 `item_gen_request` 正式生成）。当年的理由是直接落库的条目没有战斗数值、且会让 dispatcher 误判「已有物品」；现在战斗走协议沙盒，只读 `description` / `protocolText` / `tags`，那条链反而会改名、重掷数值。
  - 取舍：初始技能**没有** `skillPower` / `relevantAttribute` / `damageType`，战斗沙盒只靠 `protocolText` 理解它们。
- 新字段 `SaveSlot.metadata.startLoadoutPersisted`（新档为 true，与存档同一次写入）。`game-pipeline` 对带标记的存档不再给 `ctx.openingPrompt`：`{{SKILL_STATE}}` 不再从开场提示词重解析初始技能，直出模式后续回合不再重发开场提示词。旧档没有标记，行为不变。开场提示词本身仍作首条用户消息发送。
- 精简开场提示词：新纯函数 `prompts/opening-prompt.ts`，版式沿用 SillyTavern 开局模板（指明结构化区块 → 待创作的开局要素 → 第一轮须同步的时间与地点 → 开局剧情）。区块名与写回口径按生成模式区分（agent `<角色状态>` / direct `<direct_state>` / direct_cached `<direct_context>`）。不再列装备 / 技能 / 背包清单、金钱与天赋水平，也不写「不可改变既定事实」。
- 开场提示词可编辑：确认步新增 `create/OpeningPromptEditor.vue`（预览 / 改写 / 恢复默认，恢复先确认；改写后建档选择又变了时提示可能过期）。store 侧 `openingPromptDraft`（null = 跟随默认）等状态随向导草稿保存（可选字段，不升草稿版本）；改写稿清空进缺失项。
- 测试：新增 `tests/core/content/start-loadout.test.ts`、`tests/core/persistence/create-journey.test.ts`、`tests/core/prompts/opening-prompt.test.ts`、`tests/ui/components/create/OpeningPromptEditor.test.ts`，并更新 create-store、game-pipeline 与捏人页组件用例。
- 文档：`src/core/AGENTS.md`、`src/ui/AGENTS.md`、`docs/reference/agent_template_guide.md`（`{{SKILL_STATE}}` 开局声明段仅旧档）、`docs/phases/phase7d/current_state.md` 加 📌 2026-11-20 注记。

### 2026-11-20 直出被拒输出可观测｜分支 `fix/direct-rejected-output-observability`

- 问题：直出模型回复了但被 `parseDirectOutput` 拒绝（或供应商返回 error 结果）时，调试记录是空的，看不到模型原文；多余字段报错只说「含未支持的字段」，不说是哪个键、在哪。
- `direct-main.ts` 新增 `DirectTurnError`（带 `result` 与 `original`）；票据处置顺序不变，取消时仍原样抛出。`AgentOrchestrator.runDirect` 把 `result` 交给 `onAgentError` 第三参，向下游抛原始错误。
- `direct-output.ts`：多余字段报错列出键名（最多 5 个、超长截断、超出追加「等 N 个」）；实体校验带路径（`entities[i].output…`）；`direct_updates` 非法 JSON 给出明确原因。校验宽严不变。
- 测试：`tests/core/agents/direct-generation.test.ts` 新增报错路径、键名截断、非法 JSON、`DirectTurnError` 与编排器回调用例。未真机验证。

### 2026-11-20 露骨内容开关｜分支 `feat/nsfw-content-switch`（内容仓 `content/nsfw-switch`），**已实施，未真机验证**

- 主人裁定：内容包用 `<nsfw>…</nsfw>` 包露骨段落、`<sfw>…</sfw>` 是可选的净版替身；整条标记用 `nsfw: true`（世界书 `extra.lore.nsfw` / 预设提示词 / 角色定义）。
- 新模块 `src/core/content/nsfw-filter.ts`；全局设置 `nsfwContent`（默认关）经 `engine-settings` 注入缝读，开关在「设置 → 内容包」。
- 发给模型：世界书在 EJS 渲染后逐条过滤、整条标记条目剔除（含依赖边）、fixedLore 读取时过滤、预设条目经 `isPresetPromptActive`、`AgentClient` 出口安全网。关模式下插画分级上限钳到 `sensitive`。
- 显示：`useNsfwText()` 接到建档页、角色查看器 / 列表 / 编年史、地图标记、日历、调试面板；世界书编辑器显示原文并加 NSFW 徽章。
- 内容仓：`tools/nsfw-markup.mjs` 镜像 + 共用测试向量；构建 / 编辑器保存 lint；编辑器加包裹按钮与 NSFW 复选框；混淆器保留标签。
- 未做：真实内容迁移（作者工作）、编辑器 offset 跳转与关模式预览。设计：`docs/planning/2026-11-20-explicit-content-switch-design.md`。

### 2026-11-20 角色定义与人设条目并列｜分支 `feat/character-lore-link`，**已实施，未真机验证**

- 主人裁定：`characters.json` 是给引擎用的结构化目录，世界书角色条目是给模型读的人设，二者并列；条目里的 EJS（如按好感度分档的反应）要能生效。私有内容仓同步改为每角色一个源目录（方案 D′：构建期从 `content/characters/<id>/` 生成目录与条目）。
- 推翻 2026-10-31 的「原生定义替代旧人物 lore」：删除 `withoutCharacterLore`，不再把配上对的条目从所有 Agent 的世界书里剔除。
- `CharacterDefinition.loreEntry`（链接条目 uid）。选中定义即把条目并入白名单（`create-store.buildEnabledWorldBookEntries`），捏人页不再单列被链接的条目。旧档读取期补链（`linkCharacterDefinitions`：`legacyEntry.uid` → 注册表同 id），`loadActiveWorldBooks` 与 `createJourney` 的固定资料快照并入链接条目，`resolveCharacterLoreLinks` 对没加载上的条目回落 `lore`。
- 有链接条目时 `buildCharacterContext` 与 entity_gen 不再发 `lore`，避免重复注入。
- 测试：`character-definitions` / `character-chronicle` / `create-store` 新增链接、补链、回落与白名单用例；8 道闸门全绿；与内容仓新构建的包跑 `tests/contract` 7/7 通过。未做：真机游玩、旧档实机打开、Delta 会话冷建观察、token 实测。

### 2026-11-20 演出控制条移到输入框上方｜分支 `feat/stage-controls-dock`

- 主人反馈：逐节演出的小条「全文 / 演出 / 快进 / 全部显示」挂在正在演的正文末尾，随每节推进跟着跳，破坏沉浸。
- 新组件 `src/ui/components/game/StageControls.vue`，由 ChatFlow 挂在 `InputBar` 正上方：高度 0 的锚 + 绝对定位，出现、收起、消失都不推动正文与输入框；`.chat-messages` 底部内边距 32px → 56px，不盖住最后一条消息的操作条。
- 可收起：收起后只剩右下角「演出」标签（还能推进时带呼吸点），状态存新设置 `stagedControlsCollapsed`（默认展开）。收起只藏按钮，Space / Enter / 点正文推进照常。
- `StagedNarrative.vue` 删掉 `controls` / `fastForwarding` 两个 prop 与三个事件；ChatFlow 删掉不再使用的 `isActiveStage`。
- 测试：`ChatFlow.staged.test.ts` 新增一条（控制条在消息区之外、位于输入框之前；收起写设置、收起后照常推进、展开还原）。浏览器走查：停靠位置、收起 / 展开、收起时推进、放完淡出均已确认；预览窗格隐藏时过渡靠连拍推帧，只验了终态。

### 2026-11-19 交互式推进（直出正文逐节演出）｜分支 `feat/interactive-progression`，**已实施，未真机验证**

- 主人拍板：设置 `stagedNarrative` 默认开，关闭时 DOM 与引入前一致；聊天流内逐节放出，不做全屏舞台；新角色首次登场且无素材时只浮现名字题签；历史消息重看演出本期不做；登场只在本楼首次建档时触发（📌 同日修订：实现为「名字不在开楼名册里才演、演过就不再撤回」，不再用接纳后的新建名单过滤，模型误标 enter 的临时人物也会登场）；战斗以一名角色的一次行为为一节。
- 引擎：新模块 `src/core/story/story-beats.ts`（不进 `MARKER_SPECS`）。`extractStoryBeats` 剥掉 `<beat/>` / `<beat enter="名"/>`，节间以 `\n\n` 拼接；`resolveBeatBreaks` / `resolveStoryStage` 自校验断点，失效或缺席时按段落切，不切开 `action_info` / `item_info`。`projectStoryOutput` 只在出现标记时带 `stage`，无标记时正文逐字节不变；新增 `projectStreamingStoryStaged`。`ChatMessage.stage?`（`breaks` + `enters`）随消息落库，无 Dexie 迁移；标记写错不拒楼。
- 协议：`buildDirectProtocol` 两种战斗口径都加「正文分节」一行；正文战斗口径追加「战斗逐拍」（`action_info` 前三行固定为行动者 / 目标 / 行动）。`DIRECT_CACHE_PROTOCOL` 补「历史正文里的 `<beat/>` 已移除，每轮仍须照常分节」。
- 管线与设置：`StoryChunkCallback` 加第三参 `stage`（仅直出主笔给出）；GamePage 同帧提交 `streamingStage`。设置 `stagedNarrative` 在「设置 → 消息显示 → 正文演出」。
- 前端：纯函数 `src/ui/lib/stage-playback.ts`（字符偏移游标状态机，流式中只放出完整节）与 `stage-entrance.ts`（开楼名册里的名字不演；演过的登场卡按消息 + 名字钉住、不再撤回）；进度簿 `src/ui/composables/useStagedPlayback.ts`（只演本次会话新到的直出正文，草稿进度交接给正式消息不回退不重放，`holdOptions` 暂扣行动选项）；新组件 `StagedNarrative.vue`、`CharacterEntrance.vue`、`combat/CombatBeatCard.vue`（`combat-view.ts` 的 `parseCombatBeat`，有 `|行动者|` 行才成卡）。
- 与行动面板（#164）的分工：`<action_info>` 默认一律交给 `ActionPanel` 渲染；只有面板里有 `|行动者|` 行（直出正文战斗逐拍契约）时由 `CombatBeatCard` 接管。认行复用 `lib/action-panel.ts` 的 `parseActionPanel`，`parseCombatBeat` 是吃它输出格的独立纯函数，旧的 `parseCombatNarrative` 不恢复。
- 插画：`BeautifiedNarrative` 新增 `imageSlice` 属性，插画序号加上前面各节的图数，生图侧取整条正文，消息末尾图带只挂末节。
- 输入：Space / Enter 推进、按住 Ctrl 快进、End 全部显示、鼠标左键点正文推进；在按钮、链接、表单控件、卡片、弹窗、输入法选字、选中文字时让路；发送新输入前全部显示。小条「全文」直接关闭全局设置 `stagedNarrative`，重新开启在设置页。GameMenu 键位说明同步。
- 设计例外：登场遮罩用 `mask-position` 动画，已在 `docs/design.md` §6.4 登记。
- 后果与已知取舍：
  - 协议文字变了，每个 `direct_cached` 存档会冷建一次会话。
  - 每节独立跑美化，跨节的美化规则不再匹配。
  - 行为卡里的数值是模型自述，不是权威值。
  - 真实模型是否稳定输出 `<beat/>` 与战斗固定行未验证；私有内容包的直出预设可能与固定行冲突。
- 文档：新设计 `docs/planning/2026-11-19-interactive-progression-design.md`（根 `AGENTS.md` 导航树加行、进度表加速览一行）；`docs/reference/direct-generation.md`、`direct-generation-cache.md`、`src/core/AGENTS.md`、`src/ui/AGENTS.md` 加 📌 2026-11-19 注记。

### 2026-11-19 行动面板与对话卡片重做｜分支 `feat/action-panel-dialogue-card`，**未真机验证**

- `<action_info>` 面板解析常开：`BeautifiedNarrative.vue` 删 `actionPanels` prop（ChatFlow 两处绑定随之删除），Agent 与直出两种模式都把面板切出来交给新组件 `ActionPanel.vue`；流式中裁掉结尾半截残标签。唯一例外：美化生效且有启用的、scope 覆盖 maintext、深度范围含本条、能整块匹配正文里闭合面板的规则时，让位给规则不拆（`rulesClaimActionInfo`）。
- 新纯解析器 `src/ui/lib/action-panel.ts`（`splitActionInfo` / `parseActionPanel` / `summaryCells` / `highlightValue` / `sectionHue` / `rulesClaimActionInfo`）。`bareSheets` 选项只给战斗流：标签外整行 `{标题}` + 竖线行也算面板，保留原 `parseCombatNarrative` 的行为。
- 战斗中栏 `CombatMessageFlow.vue`：AI 正文面板与顶部「战况总览」（默认展开）都改用 `ActionPanel`，删 `.panel-box/.pb-*` 样式；`combat-view.ts` 删 `parseCombatNarrative` / `parsePanelRow` / `flowBlocksForChunk` / `CombatFlowBlock`，用例迁到 `tests/ui/lib/action-panel.test.ts`。
- 内置对话卡片：原生分支改交新组件 `DialogueCard.vue`（名字 / 情绪 / 台词 = 捕获组 1/2/3）；`beautifier.ts` 导出 `DIALOGUE_CARD_RULE_ID/PATTERN/FLAGS`，pattern 放宽。删 BeautifiedNarrative 与 ChatFlow 里的旧 `.dialogue-*` / `.action-panel` 样式（含硬编码 rgba 与 `#fff`）。主题新增 `--theme-hue-*` 变量。
- `ActionPanel` 新增 `defaultOpen` prop（战况总览用）。`useBeautify.ts` 头注释更正：战斗中栏不复用美化管线。
- 审查修复（同日）：
  - 定稿消息里未闭合的 `<action_info>` 只吃到第一个空行或第一个不像面板的行为止，其后仍是正文（流式中仍吃到结尾）；闭标签前又出现开标签时，前一个按未闭合处理。
  - 让位判据收紧：规则必须能编译，并且能把本条正文里一整块闭合的 `<action_info>…</action_info>` 从头到尾匹配下来；流式中不让位。
  - 结论色：否定前缀（未 / 不 / 没 / 没有 / 未能 / 无法）接成功类词判失败；混合分句取最后一个结论词；闪避 / 格挡 / 招架标签下的裸结论按出手方翻转（`闪避: 失败` = 成功色）。
  - 值高亮：箭头比较两侧第一个数（分数取分子、去千分位）；算式里的项、运算链、括号坐标、冒号后的负值不再当增减上色。箭头归一与去尾正则改成线性，加超长输入护栏测试。
  - 对话卡片 pattern：CRLF 空行同样算段落边界；排除 Markdown 图片 `![…](…)` 与纯数字名（脚注引文）。私有内容仓 `builtin-dialogue-card/rule.json` 同步为逐字节相同的 pattern。
  - 面板配色：标题条底 14%、标题字 12px 且向正文色收 50%；chip 底 10%、字向正文色收 60%。按 10 个主题 token 测算（面板底按 window/card 合成近似），标题最差 4.98:1、chip 最差 4.87:1（均为 misty-lilac）。
- 文档：`src/ui/AGENTS.md` 加 📌 2026-11-19 注记与新文件行。
- 验证：`npm run gates` 等，见 PR 描述；未在浏览器或真机上走查。

### 2026-11-17 直出正文战斗（结构化战斗锁定为关）｜分支 `feat/direct-prose-combat`，**进行中，未真机验证**

- 新全局设置 `directStructuredCombat`（`UiSettings` + 经 `runtime/engine-settings.ts` 注入缝读取的引擎设置），默认 false，引擎缺省也按 false。只作用于两种直出（`direct`、`direct_cached`）；Agent 模式战斗沙盒不变。
- 设置界面：「Agent 配置 → 直出主生成」与「直出主生成（缓存优化）」两页各加一张「战斗」卡，开关「结构化战斗」置灰不可点，提示「暂未开放」。功能锁定为关，代码路径保留在设置后面。
- 协议：`src/core/prompts/direct-prompt.ts` 的 `DIRECT_PROTOCOL` 常量改为 `buildDirectProtocol(structuredCombat)`。关闭时战斗那一行换成正文战斗指令：战斗写进叙事、不输出战斗块；HP/MP/SP 走 `state.characters` 的 replace/delta，状态走 effects；临时敌人不入库，状态留在正文与 action_info。`direct_state` 与缓存帧分区去掉 `combat` 键。
- 解析与接纳：`parseDirectOutput` 新选项 `structuredCombat`，关闭时丢弃模型给的战斗块（草稿标记 `combatIgnored`，引擎日志 warn `direct.combat_ignored`），本楼不判失败。`readDirectCombat` 关闭时返回 null，已有的 `worldFlags.directCombat` 只休眠不删；`commitDirectTurn` 收到 undefined 的 combat 时原样保留。判定入口 `isDirectStructuredCombatEnabled()`（`src/core/combat/direct-combat.ts`）；`game-pipeline` 的 `acceptDirectTurn` 关闭时跳过 `buildDirectCombat`。
- 后果与已知取舍：
  - 每个 `direct_cached` 存档会冷建一次会话（静态前缀变了）。
  - 战斗中途的存档升级后，HP/MP/SP 与状态回到开战前已存的值。
  - `isInCombat` 恒为 false，正文战斗期间随机事件与人设编辑锁不再拦截。
  - 以后重新开放开关时，休眠的旧记录会重新浮现，需要届时定过期处理规则。
  - 私有内容包的直出预设可能仍要求模型输出战斗块（会被丢弃并记 warn）；未用真实模型验证。
- 文档：`docs/reference/direct-generation.md`（新增「正文战斗」节，使用第 4 步与请求预算段加 📌 注记）、`docs/reference/direct-generation-cache.md`、`src/core/AGENTS.md`、`src/ui/AGENTS.md` 加 📌 2026-11-17 注记。

### 2026-11-17 预设 scope 细分到单一直出模式｜分支 `feat/preset-mode-scope`，**未真机验证**

- `PresetScope`（`src/core/types/types.ts`）从 `'story' | 'direct'` 扩为 `'story' | 'direct' | 'direct_main' | 'direct_cached'`：缺省 = 所有模式；`direct` = 两种直出都可见（旧含义，无迁移）；`direct_main` = 仅无缓存直出；`direct_cached` = 仅缓存直出。
- `src/core/prompts/preset-resolution.ts` 新增 `presetScopeMatches`（可见性唯一判定，目录解析、`AgentPresetBar`、`PresetManager` 共用）与 `copyScopeFor`（「复制为我的预设」与写时复制：单一模式的来源保持原 scope，其余取当前生成方式）。导入仍取 `profileScope`（两种直出共用 `direct`）；引擎内置直出预设保持 `direct`。`settings-store` 的 `PresetItem.scope` 改用同一类型。
- 内容侧（私有仓）：内容包声明 `agentDefaults.agents.direct_cached = {name, model: "", presetId}`（仅设置档案，不是世界书 audiences 身份）；Prime 1.18 直出预设（`d1180001`，scope `direct_main`）为 `direct_main` 默认，Prime 1.18 直出缓存预设（`d1180002`，scope `direct_cached`）为 `direct_cached` 默认。
- 🔴 兼容性：旧版引擎的下拉不列出单一模式 scope 的预设（默认解析仍有效），用到它们的内容包需要包含此改动的引擎版本。
- 文档：`docs/reference/direct-generation.md`、`docs/reference/direct-generation-cache.md`、`src/ui/AGENTS.md` 加 📌 2026-11-17 注记。
- 测试：`tests/core/prompts/preset-resolution.test.ts`、`tests/ui/components/settings/agent/AgentPresetBar.test.ts`、`PresetManager.copy-on-write.test.ts` 补用例。

### 2026-11-17 美化规则启动竞态 + `<gametxt>` 同义信封｜**未真机验证**

- 起因：gemini-3.8-flash 自动试玩（Agent 模式、未装内容包）时，正文里的 `[名字]("台词")` 对话与命定核心的 `<lilith>` 块原样显示；重新加载后同一存档渲染正常。另有 `<gametxt>` / `</gametxt>` 每回合都原样显示。
- 美化规则：`beautifier-store.ts` 的 `refreshPresetRules` 在取规则途中发现内容包修订号变了就直接丢弃结果，而未装包时 `hydratePackState` 恰好会让修订号 +1 且不再刷新，内置规则于是一直为空。改为过期即重来（最多 5 轮，末轮照收，末轮采纳前再读一次 pack 规则），写法照 settings-store 2026-11-14 的 `loadAgentProjectDefaults`。新增 3 条回归测试（旧代码上全红）。
- `<gametxt>`：世界书要求模型用它包正文，引擎此前只认 `<maintext>`。现两者是同义信封，名单只在 `story/story-output.ts` 的 `STORY_ENVELOPE_TAGS` 定义一份，`story-rescue.ts` 与直出 `direct-output.ts` 引用它。两种同现时从最后一个开标签取到其后第一个闭标签，残留信封标签剥掉；直出校验允许两种各一个，同种两个仍拒绝。新增 18 条测试。
- 未纳入：同版本重装内容包时规则可能被清空后不再重载（订阅回调只清不载），尚未核实，另行处理。

### 2026-11-16 Windows 便携版 zip（测试版）｜**未发布、未在干净机器上真机双击**

- 目标：给不装 Node / 不用 git 的玩家一个「解压 → 双击 `Start.bat`」的 Windows x64 免安装包。说明书：`docs/reference/portable-release.md`。
- 独立服务器：`server/standalone-app.ts`（纯函数装配的 Hono app，复用 `buildHonoApp` + 静态资源；SPA 路由回 index.html、带扩展名的缺失文件 404；`Origin: null` 与跨源 API 请求拒绝）+ `server/standalone.ts`（进程层：读 `app/config.json` 的 `packServerUrl`、监听、开浏览器、`--no-open`）。
- 🔴 源永久固定 `http://127.0.0.1:15173`（IndexedDB 存档按源隔离，换端口 / 主机名 = 存档全丢）；`localhost:15173` 308 回规范源；只绑 `127.0.0.1`；端口已被自己占用时只重开浏览器并以 0 退出，被别的程序占用时给中文指引，绝不结束进程。
- 启动器 `scripts/portable/Start.bat`（纯 ASCII，含 echo 文本，原因见 `docs/reference/dev-bat-notes.md` 第七节）+ 随包 `使用说明.txt`（源文件 `scripts/portable/README.txt`）。
- 打包 `npm run release:portable`（`scripts/build-portable.mjs`）：必须给 `--pack-server-url <origin>` / `POEM_PACK_SERVER_URL` 或显式 `--no-pack-server`；`.env*` 里有 `VITE_PACK_SERVER_URL` 时拒绝打包；复制打包机当前 `node.exe`（低于 `.nvmrc` 只警告）；node 目录缺 LICENSE 时从 GitHub 下载；剔除 `public/` 下被 git 忽略的文件（57 首本机 bgm 因此不进包）。产物在 `release/`（已 gitignore）。
- 冒烟 `scripts/smoke-portable.mjs`：`tar` 与 `Expand-Archive` 双解压到空格 + 中文路径，在无 node 的极简 `PATH` 下跑 `cmd /c Start.bat --no-open`，14 项检查。
- 2026-11-16 实测（版本 1.0.0，Node v22.20.0，低于 `.nvmrc` 22.23.2，只能当内部测试包）：423 个文件，zip 54.3 MiB。
- 测试：新增 `tests/server-standalone.test.ts`、`tests/build-portable.test.ts`、`tests/portable-launcher.test.ts`。
- 未做 / 待办（已记入 `TODO.md`「正式发布打包」）：干净 VM 真机双击、SmartScreen、资源管理器「全部解压缩」、真实 Discord 登录（中心服需允许 `http://127.0.0.1:15173`）、用 node >= `.nvmrc` 打正式包、bgm 授权、代码签名（可选）。

### 2026-11-17 修复：出厂预设按播种指纹同步（内容仓更新的 prompts 到不了玩家库）｜**未真机验证**

- 根因：`settings-store.seedFactoryPresets` 对「库里已有同 id」的出厂预设只同步 name、不同步 prompts。内容仓更新出厂预设后，玩家库里的旧行永远不更新，API 请求一直发旧预设（已用真实调试导出证实）。自 #148 起出厂预设在界面上只读，但旧版 app 可能留下就地改过的行，不能静默丢掉。
- 做法：预设行新增可选字段 `ChatPreset.factorySeedHash`（播种指纹，无索引，不升 Dexie 版本）= 去掉 createdAt / updatedAt / factorySeedHash 后键稳定序列化的 hash。新纯函数模块 `src/core/prompts/factory-preset-sync.ts`（`factoryPresetFingerprint` / `stampFactoryPreset` / `planFactoryPresetSync`，无 I/O、时间与新 id 由调用方注入），逐 id 四条规则：
  1. 库里没有 → 写出厂行并盖指纹；
  2. 行内容已等于出厂 → 至多补盖指纹，内容与时间戳不动、不留副本；
  3. 有指纹且行内容仍等于指纹（没改过）→ 静默覆盖并盖新指纹；
  4. 其余（无指纹的遗留行，或内容与指纹不符 = 被就地改过）→ 先另存玩家副本（新 id、名字加「（更新前备份）」、不带指纹、scope 取目录对该出厂行的判定），再覆盖。副本与覆盖同一个 presets 读写事务内的一次 `bulkPut`。
- 选择键一律不改，仍指向出厂 id；发生规则 4 时弹一条常驻 warning toast 点名副本（失败静默）。读库、计划、写库放在同一个 Dexie `presets` 读写事务里（两个标签页同时启动不会各存一份副本）；事务内读的是盘上行叠受保护内容的内存层（叠加层只参与判定、不写），写之前再判一次受保护内容与运行时修订号，变了就不写、交外层重来。
- 出厂预设来源：provider 列表（`/data/defaults/presets.json` 或已装包的 `pack.presets`）**优先于** agent-config 内嵌版（此前内嵌版优先）—— 与装包写入同源，否则同 id 两份内容不一致时播种与装包互相覆盖、升级报虚假冲突。引擎内置直出预设 id（`direct-generation-v1` / `direct-generation-cache-v1`）一律不播种，`migrateBuiltinPresetRows` 的「原样」判定也忽略 `factorySeedHash`，否则每次启动都会多一条「（我的修改）」副本并改写选择键。
- 装包（`content-store.applyInstall`）写入的预设同样盖指纹；新字段不影响装包判定：四态比较用的 `hashPresetRow` 取 id / name / description / settings，`buildPackBaseline` 的逐预设基线只取 id / name / settings。`duplicateAsUser`、`migrateBuiltinPresetRows` 的副本、PresetManager 写时复制的副本与「保存为项目默认」写出的 preset 一律不带该字段。
- 已知取舍：装包时玩家拒绝覆盖的「冲突预设」不再被永久保留 —— 下次启动播种会把它另存为备份副本后覆盖成包内版本。
- 测试：新增 `tests/core/prompts/factory-preset-sync.test.ts`；`settings-store.test.ts` 补七条播种用例（空库 / 静默覆盖 / 只补指纹 / 遗留行另存副本 + 选择键不变 + 幂等 / 指纹不符另存 / 只改名 / 读库后修订号变不写）；`content-store-executor`、`agent-defaults`、`PresetManager.copy-on-write` 各补一条；评审回归 `tests/ui/stores/settings-store.factory-presets.test.ts`（内置 id 不播种且连续启动不涨行 / 带指纹的内置旧行仍视为原样 / 内嵌版与 pack.presets 不一致时升级无虚假冲突 / 两实例并发启动只留一份副本）。

### 2026-11-16 修复：Gemini 下 `ChatRequest.model` 不进上游 URL（潜在缺陷）｜**未用真实 Gemini 验证**

- 根因：Gemini 请求体不含 `model`，BFF（`server/routes/llm.ts`）只从 `X-Model-ID` 头拼上游 URL，而 `buildLlmTransportHeaders` 把这个头写死成 `endpoint.defaultModel`。调用方传入与源默认不同的 `ChatRequest.model` 时，Gemini 会静默改用源默认模型。OpenAI 兼容与 Anthropic 协议的模型写在请求体里，不受影响。
- 影响面：**现行前端触发不到**。Agent 设置里的 `model` 键存的是 API 池 id，`game-pipeline` 给请求填的就是该池的 `defaultModel`，与头一致；只有引擎 API 层传入不同模型时才会出错。本次是防患修复。
- 修复：`transport.ts` 的 `LlmTransportRequest` 加可选 `model`，`X-Model-ID` 优先取它、空值回退源默认；`AgentClient` 用 `resolveRequestModel`（trim 后为空回退源默认）统一决定本次模型，请求体与传输头共用。
- 测试：新增 `tests/core/agents/agent-client.model-override.test.ts`（AgentClient 实际发出的请求原样交给真实 BFF，回显上游断言三协议 × 流式/非流式用的是覆写模型；撤掉修复时只有 Gemini 两条失败）；`transport.test.ts` 补头取值与回退单测。

### 2026-11-16 开发期内容源开关｜仅开发构建生效，**未真机验证**

- 起因：开发时浏览器里只要装过内容包，它就会静默盖住 `POEM_CONTENT_DIR` 挂在 `/data/*` 的本地内容目录，改内容仓文件看不到效果，也没有任何提示。
- 新 `lib/dev-content-source.ts`：偏好（localStorage `poem_dev_content_source_v1`，`pack` 默认 = 现状 / `local`）+ 环境事实 → 是否压制已装包与提示文案，纯函数。
- `stores/content-store.ts`：`hydratePackState` 在 `purgeProtectedPackPlaintext` 之后、激活包之前加一段 `if (import.meta.env.DEV)` 块，偏好 `local` 且有已装包时不激活它（Dexie 行不动，内容态回占位）；新增 `devContentSource` 状态；压制期间装 / 升 / 卸一律抛错。生产构建整块摇掉。
- 设置页「内容包」分区在包卡下方新增开发期 `DevContentSourceCard.vue`（切换后确认并刷新）；压制时分区标题写「已安装（包 id + 版本），已被开发内容源开关暂停启用」，导入 / 检查更新禁用（卸载按钮跟随激活包，不出现）。内容态横幅压制时正文改为「已被开关暂停」、不再劝导入，并多一行开发提示。
- 注意：未加密的本地文件包装包时已把世界书**与预设**写进 Dexie，压制后它们仍在；其中的预设此时不再被认作内容所有，会显示成可编辑的「我的预设」—— 这一模式下别编辑它们（提示文案同样写明）。
- 测试：新增 `tests/ui/stores/content-store-dev-source.test.ts`（压制、现状不变、压制期间操作被拒；加密包与 `legacy-locked` 包被压制时明文清理照跑、不解密、不启动租约调度器）。
- 文档：内容-引擎分离设计 D14/D16 补注优先级与开关，`dev-bat-notes.md` 内容仓模式补一条。

### 2026-11-16 完整运行日志（前端接线）｜**未在浏览器或真机上验证**

- 起因：引擎日志器（`runtime/engine-logger.ts` + `persistence/engine-log-store.ts`，T1）只管「记」，开关、落盘安装、回合作用域与导出都在前端。
- 设置：新增 `engineLogEnabled`（默认关）与 `engineLogLevel`（默认 `trace`，可选 trace / debug / info），独立于开发者模式。`main.ts` 安装 Dexie sink，`immediate` 监听两项设置推给 `configureEngineLogger`；`pagehide` 与页面隐藏时 `flushEngineLog()`；存储配额耗尽时日志器停写，前端同时把 `engineLogEnabled` 置为 false（开关与实际一致）并弹常驻错误提示，引导去开发者设置导出并清空后重新开启（`ui/lib/engine-log-storage-full.ts`）。装着受保护内容包时开关打开也照常落盘（主人裁定），设置说明里写明。
- 设置页「开发者模式」新卡片「完整运行日志」：开关 + 体积 / 保留 100 回合 / 明文落盘警示、粒度下拉（全部 / 详细 / 概要）、当前条数、导出（显示已导出行数，期间两颗按钮禁用）、清空（危险确认）。
- 导出：新 `lib/engine-log-export.ts`。先 flush，按 seq 每页 200 条读全部存档，逐行 JSONL，首行 header（应用版本、导出时间、条数、粒度）；优先 `showSaveFilePicker` 逐页流式写入，不支持时每页一个 Blob 分片再合成下载，不拼整份巨型字符串。文件名 `engine-log-YYYYMMDD-HHmmss.jsonl`。
- 回合作用域：`lib/game-pipeline.ts` 在 `startAgentLogTurn` / `finishAgentLogTurn` 旁开关 `beginLogScope`。正式回合传 `layerKey` = 来源玩家消息 id（重新生成同一条输入归入当前层）；战斗延后启动、刷新续战、独立润色不传 layerKey。五处 `buildDebugEntry` 旁各记一条 `agent` 类 debug 元数据（agentId / invocationId / 耗时 / tokens / 错误），完整请求与响应留给引擎侧埋点；debugTurns 行为不变。
- 存档事件：`game-store.ts` 的 `loadSave` 成功 / 失败、`restoreTimeline`（回退 / 恢复快照 / 重开战斗）各记一条 info。
- 审查修复：entity_gen / craft_gen 的「侧链开始」条目原本在 info 级记录整份 request（含 `endpoint.apiKey` 与 `headerOverrides`，此时密钥尚未登记，短于 6 字符的头值永不登记，都会明文落盘），改为只记白名单字段（saveId / marker / 端点 id·name / model），上下文只在 trace 级记数量；日志器序列化另加按键名的结构化脱敏作纵深防御（`maxTokens` / `tokensUsed` 等计数键不受影响）。
- 测试：`engine-log-export`（分页、header、两条写出路径、取消、写入失败中止）、`DeveloperSection.engine-log`、settings 默认值、`game-pipeline.engine-log`（layerKey 与成功 / 失败都会 end）。

### 2026-11-16 界面特效层（实验）｜分支 `effects-experiment`，**实验分支，未在浏览器或真机上验证**

- 起因：动效 v1 之后继续试「让界面更有质感」，单独开实验分支，整层可一键关掉。
- 闸门：新设置「界面特效」（`visualEffects`，外观主题分区；本实验分支默认开，合并前由主人裁定默认值）。只有它开着且不处于减动效时，`<html>` 才带 `data-fx="on"`；判定唯一在 `lib/fx-gate.ts`。所有特效 CSS 挂在 `:root[data-fx='on']` 下，特效组件 `v-if` 在闸门上，关掉等于今天的界面。
- 底座：`styles/fx-core.css`（覆盖层基类与层级变量）、`lib/fx-ticker.ts`（帧合并 + 偶发调度）、`lib/fx-pointer.ts`（全应用一个指针监听 + 视差）。特效住在 `components/fx/*` 的叶子覆盖层里，不写进主题样式表、不借主题伪元素，从不逐帧往 html / body 写变量。
- 十四项：指针光泽；偶发闪光（40–90s，crimson 不播）；底盘视差（obsidian、misty-lilac）；主题招牌（obsidian 刻度环与回合指针、bronze 回合擒纵轮、ocean 焦散、misty-lilac 极光、forest 凝露、ivory 金线；crimson / sakura / parchment / indigo 无）；流式正文墨迹洇开（`NarrativeParagraph.vue`）；名字初次登场下划线（只活在本次会话）；回合印记（`TurnSeal.vue`）；资源条回升；传说 / 神话 / 唯一卡片箔光（`v-foil`）；物品飞入背包图标；时段与天气氛围；战斗暗角与接缝染色；弹窗四角描框入场（`FxFrameTrace.vue`）。
- 设计规范：`docs/design.md` 新增 §6.4（闸门、覆盖层约定、主题表、登记例外、层级表），并在 §6.0 第 3 条加注：每个招牌主题至多一个超慢环境循环。另有三处非 transform / opacity 动画登记为例外（墨迹 `filter`、下划线 `background-size`、战斗接缝 `border-color`），都不是布局属性。墨迹的 blur 只作用于流式正文短暂存活的片段 span（同时至多 48 个），整段与整块浮现只动 opacity。
- 强度上调（浏览器走查后）：深色 obsidian 上首版黄昏染色与雨丝几乎看不出。时段染色 alpha 由 ≤ 0.05 调到黎明 / 黄昏约 0.08、夜晚约 0.09，雨丝 opacity 调到约 0.135（1.5 倍）；顶栏纹饰环与刻度描边约 28%、指针与齿约 45%；光泽 puck 峰值约 0.15、描边环约 30%。战斗暗角不变。雾此前只有染色带遮罩，上下边带压在正文栏上，现在与染色共用 25 / 50 / 25 遮罩，任何主题下阅读栏背后都没有氛围层。
- 测试：新增各 lib、composable 与 fx 组件单测（含 `useFxGameState`、`FxThemeAmbient`、`FxGlint` 的行为测试），ChatFlow / BeautifiedNarrative / AppModal / ResourceBar 测试补闸门开关两种情形；`tests/ui/App.fx-gate.test.ts` 钉 App 的闸门接线（设置、应用内减动效、系统偏好监听、卸载）。它逮到一处顺序缺陷：同一拍里同时改 `visualEffects` 与 `reducedMotion` 时闸门 watch 会读到上一拍的减动效属性，App.vue 现在在闸门 watch 里先写一遍减动效再开关闸。收尾时把 knip 报出的 13 个仅内部使用的导出改为不导出，删掉一个无人引用的常量。
- 验证边界：只跑了本地闸门与单测，**观感、帧率与各主题下的实际渲染都没有在浏览器或真机上看过**；合并前需要逐主题走查。

### 2026-11-16 UI 动效 v1｜分支 `feat/ui-aesthetic-motion`，**动画手感未真机验证**

- 起因：主人觉得界面偏朴素，要求从过渡、动效、版式入手。走查结论：全仓 200+ 处过渡都是默认 `ease` 与随手写的时长，全局过渡只有 3 组（其中 `slide-*` 零引用）；首次进入每个页面会「淡出 → 纯黑 1–3 秒 → 新页无入场地蹦出」；提示条是整块饱和色；资源条在过渡 `width`（违反 design.md 禁令）。
- 动效 token：`themes/variables.css` 新增 `--motion-*`（standard / enter / exit 三条缓动、90–420ms 五档时长、交错间隔）；`--theme-transition-fast/normal` 改由它组成，时长不变、缓动换新。规则与编排守则见 `docs/design.md` §6.0。
- 页面切换：新 `lib/view-loader.ts`（页面注册表 + 空闲预取）与 `shared/ViewLoading.vue`；`App.vue` 不再用 `defineAsyncComponent`，改为「载好再切换」，过渡名 `fade` → `view`。挂载 2.5 秒后逐个空闲预取其余页面，加载失败给「重试」。
- `styles/transitions.css` 重写：`view`（页面）、`fade`、`modal`（遮罩与面板时长相等，面板自下升起落定）与 `.motion-stagger`（全局关键帧 `motion-rise`，`backwards` 填充）；删除零引用的 `slide-*`。
- 共享件：提示条改为主题卡片底 + 语义色描边/图标，底部剩余时间细线（悬停停住），离场 FLIP 补位（容器改块级布局）；资源条改 `translateX` 并在下降时显示同色残影；读数与金币 / 命运点经新 `composables/useTweenedNumber.ts` 滚到新值并按涨跌短暂着色（只改显示，终点恒等于源值；主人 2026-11-16 裁定可做）。
- 局部：捏人步骤条丝线描线 / 勾号盖章 / 当前步骤一次性光环；设置页 15 个分区、存档列表、难度卡片交错入场；对话流「通知条 ⇄ 卡片」改为 `card-unfold` 过渡。全部只动 opacity / transform，减动效下瞬时，无常驻循环装饰动画。
- 测试：新增 `view-loader` 与 `useTweenedNumber` 单测，ResourceBar 测试改测 `translateX` 与残影；`DeveloperSection.test.ts` 的源码断言放宽为只钉分区接线（不钉展示类）。8 道闸门全过；本机 Node 25 的内置 `localStorage` 会让 6 个无关套件假红，需 `NODE_OPTIONS=--no-experimental-webstorage` 才与 CI（Node 20）等价。
- 验证边界：浏览器里确认了导航、提示条、资源条、弹窗、卡片展开的终态；预览面板在后台时帧率被系统节流，**动画时序与手感未经真人观看验证**。

### 2026-11-16 首次启动与新建存档走查修复｜分支 `fix/first-run-ux`，**未真机验证**

- 起因：2026-11-15 在浏览器里实走首次启动与新建存档（全新存储、1366×768、配一个连不上的假 API），主人选定修四项。
- 回合失败归类：本地代理把「连不上上游」包成 HTTP 502，此前按状态码判成「服务端错误，通常是暂时的」；现在归 network，文案提示核对服务地址（含端口），并给「去设置」（`lib/turn-failure.ts`）。
- 创建向导切步骤复位滚动：此前沿用上一步的滚动位置，第 2 步必填的「角色名」会落在视野外（`CreatePage.vue`）。
- 基础属性快捷分配：平均分配 / 随机分配 / 重置三个按钮，基础值可直接键入并按上限与剩余点数钳制（`create-store.ts`、`AttributeEditor.vue`、`CreateStepBasic.vue`）。
- 准入页重排（新 `CreateReadiness.vue`）：生成模式改三张卡，按主人裁定保持空默认、不标推荐；计费说明收进默认收起的说明；未选模式时清单首条写「尚未选择生成模式」，置灰按钮下写出还差几项；底部常驻的「打开 API 设置」去掉，只在清单里没有 API 行时才出现（多个 Agent 各有 API 问题时仍逐行各带一个按钮，C-02 未处理）；版式去掉外层灰卡，与创建向导各步一致。
- 文档：README「首次游玩配置」加过时提示，重写与应用内首次上手路径记入 `TODO.md`。

### 2026-11-15 插件系统 v1（ADR-36 暂定）：P1a / P1b / P2 自动化部分｜分支 `claude/plugin-system`，人工矩阵未跑，Chromium 上 S7 待人工验证

- 设计见 [插件系统设计](planning/2026-11-15-plugin-system-design.md)（含「📌 2026-11-15 实施注记」），创作者文档新写 [插件创作者指南](reference/plugin-authoring-guide.md)。
- 引擎：`src/core/plugins/`（名字表与上限、联网域名校验与 CSP 生成、manifest 解析、命令翻译与前置条件、读投影、安装计划，全部纯函数）；`types/types-plugin.ts`；`persistence/plugin-storage.ts`；Dexie v36 新表 `plugins` / `pluginFiles` / `pluginKv`（只有 `pluginKv` 进 FullBackup）；`StateManager.commitPluginCommand`（锁内复检运行态、事务内求值前置条件）；`save-profile.ts` 的插件存档数据、常驻提示块与告知队列窄写入口；占位符 `{{PLUGIN_NOTES}}` / `{{PLUGIN_CONTEXT}}`（只给 story 与 direct_main）；系统事件 `plugin_note`；单存档导出的依赖清单加「插件」；`redactSecrets` 搬进 `utils/redact-secrets.ts`。
- BFF：`server/routes/plugins.ts`（本地插件目录只读列表与文件，只收同源请求，只回 octet-stream）、`server/plugin-dir.ts`（默认仓库上一级 `poem-plugins/`，逐段校验 + 拒链接）、`server/plugin-canary.ts`（自检金丝雀，含 WebSocket `upgrade`）；`vite.config.ts` 在 dev / preview 最前面挂插件目录拒绝中间件并列入 `server.fs.deny`。
- 前端：双层牢笼帧（`lib/frame-cage.ts`、`lib/plugin-frame.ts`）、桥与宿主会话（`plugin-bridge` / `plugin-host` / `plugin-host-extensions`）、启动自检（`plugin-selfcheck`）、按存档 Web Locks、发送前等待在途写入、图标重编码、两个 store（`plugin-store` / `plugin-runtime-store`）；游戏页插件图层、浮动窗与标识边框、外链只复制、工具栏 / 菜单 / 物品面板三处贡献点、Esc 让路；扩展管理页「原版扩展」占位换成「插件管理」（安装与按存档启用的风险确认、自检面板、开发者模式的自动重载）。
- 美化帧加固：存档粘性标记 `metadata.pluginHardened` 置上后，两档美化帧去掉 `http:` / `ws:` 并套牢笼帧；未置上的存档输出逐字节不变。
- 主人当日裁定：Q2 接受、Q5 自检全过即启用（只保留 S7 选择器窄表）、Q6 备份不带包字节、Q8 玩家亲手交的文件不算破 C、Q9 默认目录 `../poem-plugins` 且自动重载默认关；新增 `browserBlocksLocal` 规则（浏览器自己拦 opaque 帧访问 loopback 时 S0 判通过）。
- 真机自检（Claude 浏览器窗格，Chromium 156.0.8078.75，dev server）：CAGE、S0（经 `browserBlocksLocal`）、S1–S4、S6 通过，S5 跳过，**S7 失败**（有 `showSaveFilePicker`，已验表为空）→ 目前 Chromium 上插件保持禁用。Firefox / Safari / 真 Chrome / preview server / 两标签页 Web Locks / 界面走查均未测。
- 设置页占位符面板补登两个新占位符（`placeholder-catalog.ts`）。
- 测试：2026-11-15 实测 `npm run gates` 八道闸门全绿：490 个文件 / 10928 个用例，10914 通过、14 跳过、0 失败；knip 棘轮 149 条已知、无新增。（此前一轮的两处红已修：隔离闸门给 `plugin-selfcheck.ts` 登记的联网原语从 17 处改为 18 处（新增的管线孪生帧）；属性测试对 `localhost` 的断言改为按整段标签判，`home.arpalocalhost` 不再误报。）
- 📌 2026-11-15 S7 自动化：主探针帧带宿主专用的 `probePickers` 选项，帧内引导脚本在插件代码运行前无激活调用三种文件选择器，结局随 `ready` 报回；管线孪生帧同样调用取「缺用户激活」的拒绝原文作对照。插件帧的 `SecurityError` 原文与对照不同即判被隔离（Chromium 156 实测两句原文不同），任何调用兑现即失败，判不出才回退到已验表。2026-11-15 在 Chromium 156 真机（dev）复跑：自检全过（`ok: true`，S7 自动通过、S5 跳过），示例商店经确认后安装成功、未确认的安装被拒。审查发现同源孪生帧会继承宿主页的用户激活，补上「每次调用前确认 `navigator.userActivation.isActive === false`，否则跳过并判不出」的守卫，并收紧为：对照帧的拒绝须是 `SecurityError` 才作基线、插件帧里调用限时内无结果（可能已弹出对话框）同兑现一样直接判 S7 失败；之后再次真机复跑仍全过。闸门：490 文件 / 10945 用例，10931 通过、14 跳过、0 失败。
- 未做：P3（工坊入口仍锁）、P4、Q1 / Q7 / Q11 / Q12；P1a 人工矩阵（含 WebRTC 抓包与插件帧内文件选择器点测）。遗留缺陷登记在 [已知缺陷](known-issue.md)「插件系统 v1 交付时的遗留缺陷与未修风险」。

### 2026-11-14 缓存直出：断点位置、角色档案分区与三处借自 Story v2 的改造｜分支 `fix/direct-cache-breakpoint-and-profile`，真实渠道与真实模型均未验证

- Claude Messages 缓存策略的静态断点从「第一条和最后一条 system」改为「静态前缀的最后一条 system 和最后一条 system」。此前最后一条 system 是每次重建都会变的历史块，重建那一楼读不到预设与固定世界书。
- 缓存帧的 `character/角色名/profile` 拆出 `state` 分区，装位置、是否在场、当前行动、金钱、经验与心里话；此前这些字段一变，整份档案就重发。
- 本轮资料不留在会话里：请求末尾拆成留存的一条（`direct_context` 加玩家输入）和不留存的 `turn_context`（召回、骰池、尾部指令、战斗与资源现值）。Claude 策略改为在最后一条留存消息上打显式断点，不再发送顶层自动断点；OpenAI 显式断点策略的末尾断点同样前移。
- 历史里只留正文：接纳后追加的 assistant 消息不再是完整原始回复，也不再保留原生 assistant 签名。
- 调试面板新增缓存直出的会话记账：本楼发送的分区与字符数、不留存尾部、相对重建基线的倍数。
- 重建时机可调：设置页「直出主生成（缓存优化）」新增「缓存会话」卡，含会话楼数上限（2–24，默认 8）与增长倍数上限（1.2–3，默认 1.4）两个滑块；调整本身不触发重建。
- Agent 参数卡版式整理（所有 Agent 页共用）：原「LLM 参数」一张卡拆成「采样参数」「上下文」「缓存会话」；来源角标收到参数名同一行，说明移到输入框下方，同一行的输入框对齐。设置页其他分区未动。
- 协议文字有改动，已有缓存会话自动冷建一次。`docs/reference/direct-generation-cache.md` 里 2026-11-10 的实测是在没有配套预设的情况下做的，已标注为不具备参考价值。
- 未做：Claude 1 小时缓存时效、`plot` / `variables` / `quests` 的按条拆分。说明见 [缓存直出](reference/direct-generation-cache.md)。

### 2026-11-14 UI/UX 普查 P0/P1 修复批次｜PR #151，**未真机验证**

- 对应 [全应用 UI/UX 普查](reviews/2026-11-14-ui-ux-audit.md)；逐条状态见报告第十节闭环表与各条行尾 📌。P0 1 条已修（引擎侧），P1 41 条修了 40 条，另顺手修了约 20 条 P2/P3；GAME-01（窄屏游戏页）按主人 2026-11-14 裁定「暂不做移动端适配，只考虑 PC / 笔记本显示器比例」不处理，同一裁定下纯窄屏条目一律暂缓。验证仅为各切片单测通过，**没有做真机游玩**。
- 共享件：`lib/confirm-dialog.ts` + `shared/ConfirmDialogHost.vue`（应用内 Promise 确认，App.vue 挂载；新确认一律用它，不再写 `window.confirm`）；toast 缺省时长按类型（错误 8 秒、警告 5 秒，`0` 常驻），加关闭按钮、悬停暂停与「已复制」反馈；`lib/leave-game-guard.ts`（生成 / 润色 / 插画在跑时，离开游戏页先确认）；`lib/content-startup-chain.ts`（启动内容链，工坊读失败单独兜底）。
- 回合循环：失败原因归类（`lib/turn-failure.ts`，原文脱敏）+ `TurnRecoveryPanel.vue`（「再次尝试」/「回退并重试」）；从持久化 `storyTurnStatus` 推导未完成回合（`lib/turn-recovery.ts`），废弃的尝试折叠；ChatFlow 最新一回合下加可见操作条，回退 / 重新生成先确认，开场回合写明不可回退；润色保留原文（`ChatMessage.preRewriteContent`，可「还原润色前」）并防重入（**停止按钮仍没有**）；输入法回车不再误发送；去掉消息原生悬停提示。类型侧新增 `AgentActivityStep.error`、`AgentActivityRun.failure`（只在内存）。
- 设置：新增分区「内容包」（合并 master 的 UIL-01「关于」移出侧栏后共 14 个分区）（`ContentPackSection.vue`，左栏第二），卸载走 `pack-uninstall-flow.ts` 永远先确认；Agent 角标改 `describeAgentBinding` 四态；默认层里本机不存在的池 id 读成未设置、「存为项目默认」写 `model: ''`（S-00 引擎侧；私有内容仓那两个 id 未清，记入 `TODO.md`）；新建 API 源不预填采样参数，Agent 卡显示实际生效值与来源（`resolveAgentLlmParamSources`）；提示词未保存守卫（`prompt-dirty-guard.ts`）；删除 API 源 / 图像连接 / 正文预设 / 美化规则、导入覆盖规则、Story 新模式开关都先确认（开关仍在开发者模式）；世界书新建唯一 id、导入重名先问、「恢复默认」挪进危险区且失败如实报错、排序号可保存、条目编辑关闭前脏检查、点条目名打开编辑、拒收无 `entries` 的 JSON。
- 创建：点数不足的卡片禁用并写「还差 N 点」（`selectCatalogItem`）、超支进缺失项并拦建档、消耗摘要列全、整份草稿持久化（`createWizardDraft_v1`）、加载预设先确认、页脚「重新开始」、命定核心键盘可选。
- 游戏内面板：标记编辑串写修复（`useMarkerDraft.ts`）、「设为当前位置」确认、势力地图地名搜索（`lib/map-place-search.ts`）；角色列表可打开 `CharacterViewerModal`、键盘可达、选中按名字保持；任务筛选自动复位、失败任务不再能「标记完成」、写库失败回滚提示；未到达章节打码（总纲摘要按类型声明保持可见）；图鉴重画先确认并走正文同一条手动路径、显示排队 / 生成中 / 失败；快照行显示该回合输入与正文首句（`snapshot-turn-context.ts`）、读取失败态、生成中禁止恢复。
- 扩展：首页「扩展管理」按钮只在有事可做时显示（`workshop/workshop-lock.ts`）；扩展管理页加纯本地已装列表与卸载（`InstalledExtensionList.vue`，确认列出受影响存档）；工坊读库失败显示错误态与重试；启用列表说明重写。
- 删除测试文件 `tests/ui/components/settings/DataSection.pack-update.test.ts`（随内容包卡搬去新分区）。

### 2026-11-14 Story v2 分批换窗与归档生效对齐｜待真机验证

- 新增正文换窗批大小 `storyWindowBatchTurns`（K），默认 1 保留逐回合滑动；K > 1 时原文窗口在 N 到 N+K−1 回合之间循环。第 4 区、召回候选和原文展开共用 `storyWindowStart` 判据。
- K > 1 时，归档在作出判断的回合换出原文窗口后进入长期总览，并同时移走覆盖片段；未结事件、归档生成与补建仍使用全部有效归档，不延迟事件结束事实。
- 开发者设置校验 K 为正整数，非法值中止发送；调试面板展示窗口与待生效归档，记忆面板标注「换窗后生效」。不裁剪原文窗口，峰值预算超限仍停止请求。
- 同步引擎索引与 [Story v2 交付说明](reference/story-v2-routing-delivery.md)，补齐窗口边界、前缀稳定性、召回及记忆面板回归测试。真实提供商缓存收益与界面真机走查尚未验证。

### 2026-11-14 Story v2 摘要精简与延续事件复读诊断｜待真机验证

- 正常摘要与历史补建统一为高浓缩事实索引：优先结论、变化和约定，默认一段，至少保留一段；延续事件只写本回合新进展，不复述已记录背景。示例仅使用结构占位符，避免具体名词污染摘要。
- 阶段归档概括与兜底详情收紧篇幅；依据原文重写的详细记录只保留关键转折，承诺中的数字、条件和期限仍须忠于原文。
- 未结事件清单说明增量用途并标注最近记录；新增字二元复读率诊断，仅展示于调试面板，不据此修改或丢弃摘要。
- 配套摘要、补建、归档提示词及复读率回归测试；真实模型的摘要质量与复读率变化尚未验证。

### 2026-11-14 设置页预设管理重做｜分支 `claude/preset-management-redesign`，待真机验证

- 每个 Agent 配置面的提示词区最上方新增「预设」状态条（`components/settings/agent/AgentPresetBar.vue`）。预设型 Agent（story / 直出两种）是分组下拉：默认（恰好一项「默认 · 名称」，选它即跟随默认）/ 内容包 / 引擎内置（仅直出）/ 我的预设，旁边标出生效预设的来源；原先选的预设不存在时提示「原先选择的预设已不存在，现使用默认预设」。动作：复制为我的预设、导入、导出、重命名与删除（仅我的预设，删除需确认）、恢复默认。其余 Agent 显示「默认（内容包 / 占位内容）」或「我的自定义（已改 N 处）」，恢复默认只清 systemPrompt 与上下文模板两项覆写。
- 写时复制：内容包、出厂文件与引擎内置的预设只读。对它们的任何条目编辑先复制成「<原名>（我的修改）」、切换过去再改，原预设不动。受保护内容包的预设不再接受「只进内存、刷新即丢」的编辑，直接写会被拒绝。
- 预设编辑弹窗缩成「重命名」（名称 + 描述）：删除引擎从不读取的采样字段（`temp_openai` / `top_p_openai` / `freq_pen_openai` / `pres_pen_openai`）与 Main Prompt 编辑框；删除「+ 新建」空白预设，新预设只能复制或导入（导入的预设归当前生成方式）。
- 动作栏：预设型 Agent 去掉只弹 toast 的「保存设置」；其余 Agent 改名「保存提示词」。「恢复成最新」改名「全部恢复默认」，对所有 Agent 与内容包状态都是同一件事：清覆写层但保留 API 池绑定（`model`），预设型再把选择回到默认 —— 此前没有项目默认时会连 `model` 一起清掉。
- 解析器跟进：引擎内置直出预设在内容包自带直出默认时仍可显式选中（`normalizePresetSelection` 不再清它，只在 `migrateBuiltinPresetRows` 删掉原样旧行时清）；出厂文件播种进 Dexie 的预设算内容所有，不再显示在「我的预设」。内容包如何声明各模式默认预设见 [直出模式](reference/direct-generation.md)。
- 待真机验证：装包 / 开发叠加两种环境下的分组与来源角标、写时复制后的刷新保留、受保护内容包锁定时的提示。

### 2026-11-14 首页 Astral Drift 视觉升级｜分支 `homepage-enhance`，仅做浏览器逐帧静帧检查

- 改动文件：`src/ui/components/home/drift/runtime.ts`、`AstralDriftBackdrop.vue`、`HomePage.vue`、`tests/ui/components/home/HomePage.test.ts`。完整记录见 [首页 Astral Drift 集成设计](planning/2026-08-09-home-astral-drift-integration-design.md) §8。
- 修复移植遗漏：手调的 `TUNING_DEFAULTS` 在生产从未生效（原型靠 DOM 滑块应用）；现由 `applyTuningDefaults()` 在构建时应用，构图恢复为已批准原型，火花与微尘回到各自的环上。原型 HUD 死代码删除；余烬改从 SVG 的静态九芒星脱出。
- 场景时钟改为累加器（移除 `THREE.Clock`），切回标签页不再打回 t=0。高光不再在色调映射前截断（最亮像素从 sRGB 226 到可达 255）；曝光 0.8，bloom 基础 0.17、半径 0.8。
- 竖屏改为相机后拉，盘面按宽度入画并位于按钮列下方。light 主题（chart）绕过色调映射，纸色对齐 `--theme-window-bg`，体积层 / bloom 经 `themeGain` 压低、光芒关闭；**D6 方向仍未裁定**。
- 新增：开场动画（`uIntro`；页面会话内首次完整版约 5 秒，之后简版；`AstralDriftSceneOptions.intro` 可强制 `'full' | 'short' | 'none'`），星系入场为「汇聚 → 点燃 → 释放」；共鸣脉冲（每 14–20 秒，`buildWave` 色散涟漪）；`ShinePass` 核心光芒（`SHINE_BASE` 0.24，light 主题关闭）；`setEnergy()` / `pulse()` 首页按钮联动（`.btn-column` 事件委托）；界面安静区；刻度环 `buildScale`（实现方添加，主人可去掉）。
- 精细度：法阵纹理 mipmap + 各向异性，符文图集 128 px 单元，近景符文环景深，星空约三倍，粒子削至约 40%；render-scale governor 从设备像素比起步、只向下调。
- 法阵中心七边形改为三支笔（{7/1}、{7/2}、{7/3}）按烘焙的揭示时间图逐线描出，取代原先随内层角向扫开的「扇形展开」。
- 被否决并记档的方案（勿再拿回）：圆盘过度卷紧后松开的星系入场、由核心向外推进的点燃前沿、每个亮符文都甩光痕的第一版光芒、中心多边形的角向扇形展开。
- 已知限制（未修，记入 `docs/known-issue.md`）：governor 只计 JS 提交耗时、保护不了弱 GPU；调整窗口大小可能黑一帧。
- 验证：八道闸门全绿（412 个测试文件，9508 通过、12 跳过）。浏览器检查为节流预览面板逐帧静帧（obsidian / crimson / ocean / parchment / indigo，375×812 与 768×1024）。**未做**：实时动效流畅度、真机走查、设计文档 T6 的降级矩阵与主题接线测试。`*.standalone.html` 原型已与生产分叉。

### 2026-11-13 日历系统 v1｜分支 `calendar-v1-key-dates`，待合并，界面已做浏览器走查（待真机游玩验证）

- 按存档隔离的本地日历，两种模式：沉浸（只有玩家录入的条目）与普通（再加世界书关键日期与已登场角色的生日，可按类别 / 地区 / 逐项隐藏）。设计与实施记录见 [日历系统 v1 设计](planning/2026-11-13-calendar-system-v1-design.md)。
- `src/core/calendar/`：`calendar-sources.ts`（三类来源归一）、`calendar-view.ts`（模式与显示选择、30 天月视图、近期列表）、`calendar-store.ts`（读写，进存档写队列）。类型在 `types/types-calendar.ts`。
- Dexie **v33** 新增 `saveCalendars`（每存档一行）。不进快照；进整库备份与单存档导出（导入时隐藏的生日键随角色 id 重映射）；删档级联删除。旧备份缺该字段照常导入。🔴 `DB_VERSION` 升到 33，本版导出的备份旧版应用会拒绝导入。
- 生日只显示「给定了生日」的角色（`character-age.ts` 新增 `hasGivenBirthday` / `ageTurningInYear`），兜底的 1 月 1 日不进日历。
- 日历不进入任何提示词：新增结构闸门 `tests/calendar-isolation-gate.test.ts`，提示词 / Agent / 记忆三层不得引用日历模块。
- 本分支叠在 `character-v1.1-age`（PR #145，未合并）之上，生日来源依赖其年龄锚点。
- 界面：`components/game/CalendarPanel.vue`（月视图 / 当日详情 / 未来 30 天 / 日期未定 / 条目增删改 / 显示选择 / 模式切换）+ `calendar-panel.ts` + `stores/calendar-store.ts`。入口：侧边工具栏「日历」、场景栏日期行。`game.activeModal` 新增取值 `calendar`。
- 独立审查后的修复（2026-11-13）：
  - 编辑器逐项校验月 / 日 / 年份，非法输入不能保存；保存失败时保留草稿。指定年份却不是整数的条目引擎直接拒绝，不再悄悄变成每年重复。
  - 日历行读到之前（或读取失败后）界面不显示任何自动来源、也不允许写入 —— 此前会短暂按普通模式渲染，沉浸模式存档因此露出节庆与生日。
  - 显示选择改为增量写入（`persistCalendarHidden`），连续点击不再互相覆盖。
  - 无具体日期的项遵守重复规则；日程「第几天」不能超出节期长度；多地区节庆在显示选择里的可勾选状态与实际显示规则一致。
  - 导入整库备份后清理不属于任何现存存档的日历行。
  - 隔离闸门改为全 `src/` 白名单制，并覆盖 `keyDates` 字段的直接读取，另加一条渲染结果的行为检查。
- 未做：内容仓的关键日期转换（实际游玩时节庆来源目前为空）；具名月显示。

### 2026-11-13 世界书关键日期格式（引擎侧）｜分支 `calendar-v1-key-dates`，待合并

- 新增条目元数据 `extra.lore.keyDates`：节庆、纪念日等日期的结构化描述，支持日 / 月 / 季 / 不定四种精度，每年、多年一度、每月、仅一次四种重复，以及地区、简介、别名、类别、日程等。历法为每月 30 天、一年 360 天。格式与普查依据见 [关键日期格式设计](planning/2026-11-13-key-date-lore-format-design.md)。
- `src/core/content/lore-key-dates.ts`：严格校验、容错解析、跨世界书汇总、「某年是否举办」「某天是否落在范围内」判定。内容包安装校验（`lore-protocol.ts`）的字段白名单加入 `keyDates` 并逐项校验。
- `keyDates` 不进入任何提示词，并已从区域资料指纹中排除；本次不改变任何模型可见内容。
- 范围说明：只做了格式的引擎侧。内容仓未改动（其白名单仍会拒绝该字段），日历系统尚未实现。
- 公开仓只收录格式与去专名的能力清单；对私有内容的逐条普查不入本仓。
- 验证：`tests/core/content/lore-key-dates.test.ts` 通过；除 `test:run` 外七道闸门通过；`test:run` 仅有 master 上既有的 6 个 UI 测试文件失败（本机 Node v25.9.0 的 `localStorage` 问题）。

### 2026-11-13 角色年龄与生日｜分支 `character-v1.1-age`，待合并，未做浏览器走查

- 此前只有主角建号时的 `customFields.age` 快照，没有生日，年龄不随游戏时间变化；NPC 没有年龄字段。
- 新增 `CharacterState.ageAnchor`（开局时的年龄 + 生日，唯一真源）与 `src/core/character/character-age.ts`；当前年龄按游戏时间现算，不落库、不需要逐回合维护。不保存出生年（单纪元下长寿角色的出生年无意义）。
- 原生角色定义新增可选的 `age`（开局年龄）/ `birthday`；`entity_gen` 解析层接受 `age` / `birthday`（XML 标签与 JSON 字段，表示生成那一刻的年龄），提示词侧尚未编写。
- 所有新角色经 `applyAddCharacter` / `createJourney` 补锚点；线索缺失或无效时兜底实例化那一刻 18 岁、生日 1 月 1 日。旧存档角色在回合收尾时回填一次。
- 在场角色上下文与角色列表面板显示推导年龄。契约见 [角色系统](reference/character-system.md)「年龄与生日」。
- 验证：`tests/core/character/character-age.test.ts` 与 `state-manager.test.ts` 新增用例通过；除 `test:run` 外七道闸门通过。`test:run` 有 6 个 UI 测试文件失败（`localStorage.clear is not a function`），在未改动的 master 上同样失败，本机 Node v25.9.0 环境所致。

### 2026-11-12 UI 逻辑审查修复批次｜分支 `fix/ui-logic-review-20261112`，待合并，未做浏览器走查

- 对应 [UI 逻辑复核报告](reviews/2026-11-08-ui-logic-review.md)；逐条状态见报告「修复状态回写（2026-11-12）」表，三个 P1 同步回写 [`known-issue.md`](known-issue.md)。
- P1：UIL-11 建档必填项按步聚合校验，最后一步与 `persistJourney` 同一道闸门（难度、姓名、种族、非空自定义起点、命定核心、点数、生成模式），失败跳到首个未通过步骤；UIL-12 预设保存/恢复工坊核心与扩展选择，读取预设先清旧选择，确认/背景页改用当前核心来源；UIL-20 抵达首页即清空 `activeSaveId` 并 `game.clearActive()`，设置里按存档生效的卡片标明作用存档。
- P2：设置跳转定位分区（UIL-06）、建档返回走 `ui.back('home')`（UIL-05）、难度选项与范围统一到 `src/ui/lib/create-options.ts`（UIL-10）、底栏显示缺失项（UIL-13）、关闭剧情时隐藏大纲区且 store 直接返回不发请求（UIL-14）、压缩阈值控件禁用并标「暂未接入」（UIL-09，自动压缩本身仍未实现）、持有物常驻打开入口与「杂物」改名（UIL-18）、存档窗口标「游玩中」（UIL-19）。
- P3：首页次级「新建存档」（UIL-03）、设置分区更名「数据与备份」（UIL-07 部分）、删除指向工坊的死空态（UIL-08 部分）、确认页起点名与难度文案（UIL-15）、移除「万象」页签（UIL-16）、NPC 行光标（UIL-17）。UIL-01 / 02 / 04 按裁定不改。
- 顺带修复：自定义起点可以空字符串落库、读取预设残留旧核心、陈旧的设置分区请求劫持下一次进入设置。
- PR #142 审查跟进（2026-11-12）：
  - 命定核心须能解析到已载入的系统条目或已安装「系统」工坊项目，解析不到的 id 在核心列表载入后清除；核心目录区分载入中/成功/失败，零核心时豁免必填并提示，载入失败显示「重试」（此前无限加载并硬阻塞）。
  - 创建成功后重置建档 store（含生成模式）防重复建档，「← 返回」保留草稿；剧情模式关闭时不保存大纲（含草稿恢复的）；最后一步缺失项可点击跳转；确认页恢复显示核心作者。
  - `activeSaveName` 回退取已载入存档名，新增 `ui-store.leave-save.test.ts`；设置分区请求支持锚点滚动（`openSettings('data', 'content-pack')`，减少动效时直接跳转）；持有物打开按钮移出折叠标题，补齐点击区与焦点样式。

### 2026-11-10 直出世界书权限修复与 master 同步

- 合入 master 的世界书连续多选修复，保留双方交付记录；仅更新 `direct-generation-v1`，不合入 master。
- 根因：世界书编辑器复用了设置页的 Agent 展示名单，把仅用于模型配置的 `direct_cached` 当作读取身份保存；实际两种直出均以 `direct_main` 读取，导致界面已勾选但主生成读不到条目。
- 整书与条目编辑共用「直出主生成」权限；唯一读取判据兼容旧 `direct_cached` 声明，编辑权限时写回 `direct_main`。不批量改写数据库，空范围仍拒绝读取，其他 Agent 不获得额外权限。

### 2026-11-10 世界书读取范围连续多选覆盖修复

- 根因：编辑器将权限写入本地条目副本，却从打开时的 `props.book.entries` 计算下一次勾选；列表页保存后不回传新书对象，导致连续多选只保留原有范围与最后一项。
- 读取范围并集与声明状态统一使用当前编辑副本，连续增加、取消及条目弹窗修改立即反映到顶部汇总；切换书时沿用既有副本重置逻辑，不增加书级权限字段。
- 验证：编辑器权限、世界书 store 与编码检查共 3 文件 / 81 项通过，Vue 类型检查通过。覆盖连续多选、取消、重新挂载、同书保存回流、切换书及逐条目范围汇总。未进行浏览器实机验收，未提交、推送或发布。

### 2026-11-10 直出审查修复

修复普通／缓存直出忽略项目默认预设的问题，统一初始化、运行时和设置界面的预设优先级；保留用户明确选择。前置记忆回溯真正失败时阻断主生成，不改变原有重试和非错误空结果的语义。

建档模式选择补齐可访问标签，并说明按次计费、按 token 计费与模型单价的选择情境。缓存渠道选择框复用现有表单样式并扩展可用宽度。上述行为配套回归测试，Agent 模式及存档内禁止切换模式的契约保持不变。

### 2026-11-10 直出真实 API 测试与集成记录

缓存直出及分区优化集成至 `direct-generation-v1` 前，使用最新内容源码构建隔离测试包，通过生产管线和 BFF 调用真实 API。原始包没有 `direct_main` 读取授权，仅在测试副本补充设定条目的权限，未改原始内容或公开私有请求／响应。

共 14 次主生成、7 次摘要、1 次回溯，另有一次连通性探测；每次尝试均只有一次非记忆请求。主生成 7 次接纳、7 次被协议校验拒绝，失败制作未扣材料，失败战斗未写入资源；连续叙事缓存直出四楼接纳，地点和地块访问记录、四份摘要均落库。渠道报告四楼缓存输入覆盖率为 0%、82.8%、84.8%、0%，合计 47.0%，末楼因上下文增长重建。角色结构、制作数组、空状态对象和正文标签的遵循仍需改进，非空回溯展开、归档、完整战斗与实际账单未验收。此记录补充下方历史条目的“真实模型待验证”，不将合成测试结果当作供应商节费保证。现行边界见 [缓存直出](reference/direct-generation-cache.md)。

### 2026-11-10 缓存直出分区实验

`direct-cache-experiment-v1` 基于 `5dc1a1c`，将角色拆成档案、技能、库存、状态效果与资源的绝对快照分区；移除引擎重复注入的召回和时间，保留原生角色与编年史。区域与本轮资料改为可替换分区，预设作者可通过 `directCachePlacement: "turn"` 显式移动动态条目；未标记内容保留原布局。普通直出、Agent、记忆和输出写回流程不变，仍使用 1.4 倍增长阈值和 8 楼上限。

原始 32 组合成场景连续复测一致，另测 8 组显式标记场景；普通直出 768 次请求的哈希与基线逐条一致。新增回归覆盖资源变化不重发库存、清空与离场删除、区域切换、单次召回和跨条目 ST 定义。2026-11-10 在隔离工作树运行全部本地闸门通过（399 个测试文件，9314 通过、9 跳过）；原工作区的旧工作树与历史实验文件会干扰 Knip 扫描。供应商真实命中、生成质量与实际账单仍待验证。配置说明见 [缓存直出](reference/direct-generation-cache.md)。

### 2026-11-10 直出（缓存优化）v1

`direct-generation-cache-v1` 增加建档固定模式 `direct_cached`，独立模型/参数/预设，仍沿用 `direct_main` 权限与输出契约。非记忆每次尝试至多一个主请求，原有记忆与 Agent 流程保留。已接纳原始消息维持前缀，当前状态用绝对替换和删除追加；会话最多 8 次主生成，增长/窗口/来源/配置变化时重建并折叠历史。

缓存只在核心状态事务接纳后提交，复用可丢弃缓存表，不进入备份；受保护内容不持久化提示词。Dexie v32 沿用版本闸门，避免旧 app 将新模式误当 Agent。通用策略不加渠道字段，可显式选择 Claude 缓存或 OpenAI 断点；诊断分开读、写和输入用量，未知保持未知。自动化覆盖两种记忆、连续战斗/制作、状态与会话提交、恢复/备份/权限和原有模式；真实模型效果、缓存命中及账单待验证。用法与边界见 [缓存直出](reference/direct-generation-cache.md)。

### 2026-11-09 直出（无缓存优化）v1

新建存档必须明确选择 Agent 或直出，模式写入存档且不可在档内切换；旧档缺标记时按 Agent 运行。直出每次生成尝试只发一次非记忆请求，主 AI 同次输出叙事、战斗、制作和原生状态，复用现有记忆流程；Agent 管线保留。角色定义绑定、库存、地图、跨楼战斗、快照与备份均已接线；核心状态和来源消息原子接纳，后续维护失败只警告。公开演示世界书已授权 direct_main，旧内容包需作者适配读取范围。

本地已验证全量 388 文件／9158 用例（8 skipped），类型检查、构建、lint、格式与编码；实际模型效果尚未验证。工作区 knip 的额外报告来自既有临时 worktree／artifacts。使用与边界见 [直出模式](reference/direct-generation.md)。

2026-11-09 推送后补测：新增六个场景，覆盖真实客户端的流式分片／零自动重试、旧记忆召回与摘要落库，以及连续制作和跨楼战斗。干净副本全量 389 文件／9164 用例通过（8 skipped），八项本地闸门全绿，knip 无新增；GitHub 草稿 PR #140 与 master 存在合并冲突，远程 CI 未启动。

2026-11-09 master 集成更正：已解决直出分支与 `8686806` 的冲突，保留建档固定模式、原生角色选择与 Discord 授权门。角色旧资料引用统一使用全局字符串 UID，取消重复拼接分区前缀；占位清单更新为 1.3.0，纳入原生角色分节与直出默认配置。本地八项闸门全绿：全量 395 文件／9280 用例通过（9 skipped），Knip 无新增。PR #140 保持草稿，合并到 master 需另行授权；远程检查结果以该 PR 对应提交的 CI 为准。

### CI：世界书历史窗口测试与默认值对齐

- 根因：此前 `db9ee1e` 已将世界书检索历史默认值由 6 条改为 2 条，并同步设置界面、类型说明及相关测试；`lore-lifecycle.test.ts` 仍假定缺省读取 6 条，导致窗口外消息被错误地期待为可激活资料。保留默认 2 条和生产读取逻辑，不扩大读取范围。
- 将该用例改为参数化边界测试，覆盖缺省 2 条、显式 0 / 1 / 2 / 6 / 12 条、窗口外关键词排除、窗口内最早消息命中、system 消息不参与计数或激活，以及当前输入不受历史窗口限制。
- 验证：相关 3 文件 / 98 项测试通过；完整 `npm run gates` 的三种类型检查、前端构建、格式、ESLint、Knip 棘轮通过。全量 385 文件 / 9233 用例为 9223 通过、1 失败、9 跳过；本次历史窗口用例全部通过，唯一剩余失败是本机 `zh-CN` 环境此前已记录的 `combat/sandbox/protocol.test.ts` 同序中文条目排序断言，未修改无关排序规则，不宣称本地全量全绿。未提交或推送，远端 CI 须在提交后重跑确认。

### 2026-11-08 世界书命名空间 UID 双仓切换｜实现与临时真实包契约完成，非发布

- `WorldBookEntry.uid` 成为唯一身份：官方 `fated:`、占位 `placeholder:`、工坊 `workshop.<projectId>:`、本地/ST 导入 `user:`；路由依赖、启用集合、美化、EJS 诊断、创角和编辑器直接使用完整 UID。严格校验语法、分区及全局唯一性，删除 `extra.lore.key` 和旧数字运行时兼容。EJS `lore.get/has/list` 保留按显示名读取的正文 API。
- 16 本 / 42 条占位只变 UID，去 UID 后整书与 HEAD 深比较一致；占位哈希清单更新至 1.2.0。私有内容仓 16 本 / 554 条与目录 slug、路由、导入报告及美化同步，非身份字段逐条深比较一致；历史指纹/数量基线未重置。按作者裁定仅删除一处已悬空美化绑定，保留规则与人物名绑定。
- 工坊项目 ID + 名称 stem / 摘要生成确定性 UID，移除 `nextUid` / `uidRange` 与备份数字跨机 remap；原始 ST 数字 `sourceUid` 仅是溯源。拆分父 UID 在安装/备份体检/导入时有序展开与去重，重复装包幂等；受保护运行时 overlay 优先于同 ID 磁盘旧父书，冻结、消息、快照与测试标记不变。
- 跨仓场景覆盖149条实际父级闭包、地图与最终 Story 请求。系统临时目录真实包通过 7 项契约（新增 UID 唯一性/身份字段/依赖及美化闭包），与编码测试合计 70 项通过；不覆盖私有仓 `dist/2.8.0`，临时复用的包版本 `2.8.0` / 引擎 `1.0.0` 仅用于验证，不能当作正式版本或旧引擎兼容声明。
- 三种类型检查、前端构建、格式、ESLint、Knip 棘轮通过（151 条既有问题无新增）。引擎最终带真实包全量 385 文件 / 9228 用例：9223 通过、2 失败、3 跳过；7 项包契约全部执行通过，失败仍是此前已复现的历史窗口及中文排序两项。内容全量 84 项：79 通过、5 项既有正文指纹/复活内容与渲染/数量/摘要差异保留，不改基线来变绿。两仓变更/新增文本编码、JSON 解析、`git diff --check` 与内容源一致性检查通过。
- 密钥扫描：私有内容 8 处、引擎全树 30 处复核为文档片段/示例、哈希数值或构建/依赖信息，仍报告 `DIRTY`，不宣称零命中。保留原有 Discord、密文包与正文宏投影改动；不暂存、提交、推送或发布。正式包版本/最低引擎版本、真实 LLM 与浏览器实机验收仍未完成。

### 2026-11-07 Discord 授权内容包客户端与 BFF｜已实施，生产联调未验收

- 独立中心服 v1 协议接入：Discord 弹窗/轮询登录、账号/资格展示、token 串行轮换、退出与跨标签失效；本地 BFF 仅透传 Bearer/JSON，移除旧公开 Release 解密及源码内嵌通用密钥。
- 在线包只在 IndexedDB 保存加密信封、账号/有效期与拥有项 id；WebCrypto 校验后正文由纯引擎内存层提供，世界书/预设编辑不回写明文表。显式本地 JSON 导入使用 `source: local-file`，保留离线持久化。
- 按用户裁定清理未标记来源的历史明文包并保留 `legacy-locked` 提示；玩家自建与工坊书保留。全库备份回灌清洗在线包拥有项；提示词 Delta、Debug Turn、战斗 transcript 在授权模式下禁止落盘，避免从派生缓存绕过密文边界。
- 自动续租/复验包含单飞、心跳、临期/精确到期检查、网络/可见性恢复及退避。明确撤权/401/退出/账号不符立即清运行时；临时故障不提前撤销有效租约。续租只更新信封头，正文密文与本次会话编辑不变，迟到响应不能复活退出/卸载内容。
- 开场认领、正文消息写入和侧链/战斗/大纲生成接入授权门；锁定中止旧调用并清提示词引用。授权模式不持久化战斗 transcript，刷新后不再从该缓存恢复在办战斗。
- 新增协议互通、篡改/账号/过期拒绝、BFF 透传、调度/登录来源、密文安装/备份/迁移/退出竞态测试。配置与限制见 [客户端说明](reference/discord-content-pack-client.md)。真实 Discord、生产中心服与浏览器实机联调未验收；不部署、不提交、不推送。
- 收尾审计修复在线包切换不同 id 本地包时的旧拥有项残留，避免备份清洗误删新本地行；失败恢复密文记录与会话编辑。排队中的 Delta/战斗缓存读取跨运行时版本变化会丢弃结果；401/确定撤权不依赖错误响应的时钟字段。
- 验证：`npm run gates` 的三种类型检查、前端构建、格式、ESLint、knip 棘轮通过；全量测试为 382 文件通过、2 文件失败，9180 用例通过、2 失败、8 skipped。失败为 `lore-lifecycle.test.ts` 的最近六条对话断言与 `combat/sandbox/protocol.test.ts` 的同序中文条目排序断言，均已在独立 `git archive HEAD` 临时副本复现（64 用例中相同 2 失败），未改动无关规则以掩盖失败。

### 2026-10-31 原生角色与编年史

角色内容分节、建档冻结、静态旧资料只读兼容和显式素材关联已接入；主叙事 `<character_updates>` 复用现有实体生成与正式回合接纳点，无新增 Agent。Dexie v31 经历表纳入快照、整库／单存档备份及删档；普通／Delta／v2 共用重要度 ≥7 和独立经历预算。角色查看器增加编年史页签。现行契约及验证入口见 [角色系统](reference/character-system.md)。

### 2026-10-24 合并：战斗沙盒 / entity_gen 分支并入 master｜已实施，gates 全绿

把挂了 18 天的 `exp/2026-10-02-Combat-experiments`（战斗去代码化 + 实体生成统一）吸收到 master 的
Story v2 / 条目级 lore 之上。真正的成本不在 14 个文本冲突，而在两边各自独立编了 DB 版本号、
各自重排了 agent 名册，以及 git 完全不会报的数据层断链。

- **DB**：`DB_VERSION` 26 → **30**。master 的 v27/28/29（`storyTurnSummaries` / `storyArchives` /
  `storyArchiveRetries`）原样保留；战斗沙盒 `combatSandboxes` 从原分支的 v27 **顺延到 v30**（只加表）。
  三种表的备份口径相反且都要守：story 三表随存档进 FullBackup，`combatSandboxes` 是 rebuildable 缓存、不进。
- **agent 名册 15 个**：`entity_gen` 取代 `char_gen` + `item_gen`，`combat_enemy` 随 v3 内核退役
  （新沙盒由单一 `combat` 主持人 + 逐单位决策承载），保留 master 的 `lore_select`，加 `daily_check` / `prose_rewrite`。
- **数据层断链修复**（git 不报、不修就静默失效）：世界书条目 `audiences` 里 `char_gen` → `entity_gen` 21 处、
  删 `combat_enemy` 10 处；`combat_extra.json` 4 条补 `audiences`；`lore-protocol.ts` 的 `AGENTS`
  白名单同步成真实名册（否则内容包安装会把新 audiences 判成 `unknown-agent` 拒装）；
  agent-config 删掉已退役的 `worldBookEnabled`/`worldBookIds`。
- **效果 / 脚本子系统**：`scripting/*` 与 `effects/effect-runtime|wiring|game-event|status-api|subscription-manager`
  跟随本分支删除（现役替代 = 声明式 VarsPatch + combat/sandbox），master 侧的 Q-07 接缝一并消失 —— 有意取舍。
- 涉及文件：`persistence/database.ts` · `state/state-manager.ts` · `ui/lib/game-pipeline.ts` ·
  `ui/components/game/GamePage.vue` · `ui/stores/settings-store.ts` · `content/lore-protocol.ts` ·
  `public/data/defaults/agent-config.json` · `public/data/worldbooks/*.json` · 守门与用例断言 6 处
- 计划与决策记录：`docs/planning/2026-10-24-exp-combat-to-master-merge-plan.md`
- 验证：`npm run gates` 八道闸门全绿（380 文件 / 9115 用例通过，8 skipped）

#### 内容仓同步：`Independend-Frontend-Assets`（同一轮顺带完成）

引擎的名册换了、DB 加了表之后，**真实内容仓必须跟着对齐** —— 否则占位内容能跑、装了真实包反而坏。

- **不能 `git merge`**：内容仓的 `main` 与 `exp/2026-10-02-Combat-experiments` **没有共同祖先**
  （远端历史被重写过，两条线的根提交信息相同但 SHA 不同），merge 会让 68 个文件全部 add/add 冲突。
  改走**补丁移植**：以 `origin/main` 为基线，只把原分支那 4 个文件的改动叠上去。
- **名册对齐 15 个**（与引擎仓逐字一致）：`entity_gen` 取代 `char_gen` + `item_gen`、删 `combat_enemy`、
  保留开发者的 `lore_select`、加 `daily_check` / `prose_rewrite`；顺带删掉已退役的 `worldBookEnabled` / `worldBookIds`。
- **`combat_extra` 的 uid 撞号（不修会静默串资料）**：原用 600–607，与 `dlc` / `extra_setting` / `faction`
  的既有 uid 重复 → 改用 **901501–901508**，补 `audiences: [entity_gen, daily_check]` 与 `section: turn`。
- **`audiences` 重映射 436 条**（`char_gen` / `item_gen` → `entity_gen`、删 `combat_enemy`），
  `data/routing/lore-routing.json` 追加 8 条 `combat_extra` 声明并保持原键序；
  `tools/lore-routing.mjs` 的 `AGENT_IDS` 同步成 15 个（这是打包闸门，不同步会直接报
  `Missing or invalid audiences`）。
- **story 预设两边正交，都保住**：开发者的 77 条（含 `story_zone_1…5` 五区占位）+ 原分支末尾那条
  `role=assistant` 预填充条目 = 78 条；`presets.json` 另追加「预填充测试版」。
- **4 条同名提示词真的撞了**，取开发者版本（配套五区上下文）：`基调(DS)` / `文风(日轻)` /
  `正文cot` / `尾部+思维链`；原分支其它 7 个 agent 的提示词迭代（combat per-unit / dispatcher / plot 系列等）全部保留。
- 涉及文件（内容仓）：`data/defaults/agent-config.json` · `data/defaults/presets.json` ·
  `data/worldbooks/*.json` · `data/worldbooks/combat_extra.json` · `data/routing/lore-routing.json` ·
  `tools/lore-routing.mjs` · `tools/build-pack.mjs` · `tests/worldbook-repo-sync.test.mjs` ·
  `tests/worldbook-zone-plan.test.mjs`
- 验证（内容仓）：`node --test tests/*.test.mjs` → **58/58 通过**；
  `node tools/build-pack.mjs --engine-version 1.0.0` → **16 本世界书 / 550 条 / 15 agent / 3 预设**，
  包内 `audiences` 旧名残留为 0。
- 备注：`worldbook-zone-engine.test.mjs` 写死了引擎仓目录名 `IndependentFront-for-destined-journey`，
  本机用目录联接指向 `fated_poem_independent` 才能跑（本机环境处理，未进仓库）。

### 内置角色选择为空时排除默认人物档案（2026-10-23）

- 内置 `character` 世界书始终按存档 `enabledWorldBookEntries` 白名单过滤；没有 `character:uid` 即不选择任何内置角色，不再沿用全局默认启用状态。统一覆盖建档、开局预览、正文、角色生成与状态更新的加载入口，无需新增字段或改写存档。
- 保留已选内置角色对默认停用的覆盖，以及用户书、工坊书和其它分区的原有过滤行为；不修改世界书正文、默认开关或读取范围。过滤结果改变后，已有 Delta 会话通过签名变化重建，清除旧提示词中残留的人物档案。
- 验证：先复现空选择与仅核心选择两个失败，再修复；相关7文件425项测试通过，覆盖各 Agent 的读取结果、选中角色、源数据不变、备份与建档、已有会话重建。真实内容和第52回合存档选择的离线核验通过；未新增真实模型调用或改写游戏存档。

### Story 地点上级链、父级依赖与记忆召回恢复（2026-10-23）

- 当前具名地点经已安装地图的明确归属补出省份/地块和国家，仅影响 Story v2 的读取上下文，不改角色位置或地图落位；国家域不借首府反推省份。读取门和正文资料选择共用路径，区域快照键按实际区域条目计算，同区域移动保持稳定，地图换包后立即使用新归属。
- 私有内容仓对148条资料显式补齐149条已核对父级边，保留既有依赖、正文、读取权限、启用与分区；纠正通用区域名导致的异国父级误判，边界设施不指定未经确认的唯一父级。远方选中地点的父级留在本轮区，不替换当前区域。
- 记忆展开保留有效来源回合的时间与实体定位，即使原文因预算省略仍可回查日期。LLM 空响应/格式错误最多格式重试一次，合法空数组不重试；失败时按查询有限补取最多3条匹配记忆，无匹配仍回报失败。逐次 provider 诊断与两次请求的实际缓存/token 用量均保留。
- 验证：相关41文件/1611项引擎测试、58项内容回归及重建2.8.0包6项装包契约通过，含149条实际父级闭包、实际地图与最终Story请求；主程序与工具类型检查、定向ESLint、前端构建通过。真实模型与缓存收益仍待实机验收，本条不是全量gates结果。

### Story 资料触发、补充目录排序与选择范围修复

- E补充目录先通过权限及依赖读取门，再按本轮输入、位置末两段及配置窗口内的近期消息，对名称、最多500字符摘要与显式激活词计算字二元重叠评分后取80条；同分保持原序，不读取或执行正文来排序。C目录、必选资料、80条目录上限及15条补充根上限保留。
- 选择指令明确15条是上限而非配额，只补当前地点、明确目的地、在场人物或正在处理事务所需资料；不以同国、相邻、可能路线为由批量补选城市，无必要补充时返回空数组。
- 私有内容仓同步修正6个已验证地点的自身名称触发与摘要，补齐银行、技能课程及冒险者公会的自然表达和地点触发。仅调整9条activation与summary，保留正文、开关、权限、分区和依赖。地点自动补链与父级依赖按用户要求暂缓。
- 验证：引擎内容与提示装配23文件 / 870项、内容仓55项及重建2.8.0新包装包契约6项通过；主程序及工具类型检查、定向ESLint、前端构建通过。35场景四组交叉对照共140次实际选择函数调用，确认原遗漏案例可进入目录、6个地点不再仅因父地点触发，未修改触发词的天陨学院也能通过排序进入E补充。未新增真实LLM调用，不将目录可见性当作实际模型选中率或缓存收益；未运行全量gates，未提交、推送或发布。

### Story 新模式设置归组与排版整理

- 「世界书检索历史消息数」移入「设置 → 开发者模式 → Story 上下文与记忆新模式」，与「召回原文粒度」归为一组；从世界书分区移除重复入口，设置值与检索行为保持原样。
- Story 卡片将开关放回标题旁，两项设置在桌面并排、窄屏单列，说明放在输入框下方；详细上下文与记忆规则收进可展开说明，存档模式限制仍直接可见。
- 验证：相关 2 文件 / 7 项组件测试、Vue 与工具类型检查、定向 ESLint 通过。浏览器核验桌面布局与 390px 窄屏单列，页面无横向溢出，核验后恢复桌面视图。修改文件格式及编码检查通过；未重跑全量闸门，未提交、推送或发布。

### 世界书检索历史消息数改为设置项

- 「设置 → 世界书」新增检索历史消息数，默认 6 条玩家 / AI 消息，支持 0（只看当前输入），校验非负整数并随全局设置持久化。
- 由本轮 `AgentContext.loreHistoryMessages` 供值，激活扫描、组合读取门和资料选择器共用历史截取；不与正文 Agent 的完整回合窗口混用，修改后下一轮生效。旧设置缺省保持原来的 6 条。
- 验证：相关 7 文件 / 276 项测试通过，覆盖窗口扩大、0、当前输入、读取门、设置保存与恢复、本轮快照和下一轮供值；主程序、Vue 与工具类型检查、构建、定向 ESLint 通过。实机验证 12 条在切换分区与刷新后保留、0 可用，核验后恢复默认 6 条。修改文件格式与编码检查通过；未重跑全量 `npm run gates`，未提交、推送或发布。

### 资料选择器占位符 UI 元数据补齐

- 模板预览识别 `{{LORE_CATALOG}}`，不再误报未注册；预览和目录说明明确其仅用于 `lore_select` / Story v2 专用装配，提供当前情境与目录元数据，不含条目正文。
- 占位符按钮仅在 `lore_select` 面板展示；保留编排器专用替换路径，不注册通用 resolver，不改默认模板。
- 新增目录范围、专用路径边界及预览渲染回归，保留真正未知占位符的提示。相关 4 文件 / 141 项测试、Vue 与工具类型检查、定向 ESLint 通过；修改文件格式及编码检查通过。未重跑全量 `npm run gates`，未执行真实 LLM/实机验收，未提交、推送或发布。

### 资料选择器 E 补充上限调整为 15

- 将实际补充上限从 3 改为去重后最多 15 个 E 根条目；选择器提示与运行时裁剪共用同一常量，依赖闭包另行展开。
- C / E 目录各 80 条的上限、读取门及预算裁剪规则保持不变。更新去重、越界引用、权限/依赖限制回归，新增 0 / 14 / 15 / 16 条边界测试。
- 验证：相关 4 文件 / 188 项测试通过，主程序与工具类型检查、定向 ESLint、修改文件格式及编码检查通过；本次未重跑全量 `npm run gates`，未提交、推送或发布。

### 433 裁定调整｜普通固定区，不做开局冻结

- 按最新作者裁定，433 只要求 `section: "fixed"`，省略 `evaluation`，按当前所选核心每次装配求值；正常核心不变时自然稳定，玩家手动改核造成文本变化和缓存失效可接受，不保留旧值、不拦截修改、不新增兜底。
- 私有内容仓同步侧车与源条目，并移除内容检查工作台“动态正文不能固定在第 1 区”的过时警告；未改正文、权限、启用开关或历史基线。通用 `onCreate` 能力保留为显式可选项，不再作为 433 的要求。
- 新增回归覆盖无快照建档、字面 / 混合 EJS 核心正常供值、同核心重复装配及手动改核后更新。内容侧另验证源条目与构建投影一致、检查器不再误报。
- 验证：内容侧 21 项通过，引擎相关 15 文件 / 672 项通过；主程序与工具类型检查、定向 ESLint、引擎改动文件定向格式及两仓编码检查通过。未重跑全量 `npm run gates`，未执行真实 LLM/实机验收，未生成或发布内容包。

### 开局冻结读取门补修｜实际建档上下文与原子回滚

- 修复 `createFixedLoreSnapshot` 未传 v2 上下文、导致定义来源和依赖绕过 `readWhen` 的问题；独立调用缺少上下文时也执行新读取门，不退回旧模式放行。无门控来源与旧模式装配行为不变。
- `createJourney` 在已有建档事务内先取得实际档案时间，再按待建主角地点冻结；建档没有当前输入和近期对话，提及文本为空，不扫描开局提示词。冻结失败时新建档案一并回滚，既有档案不被修改。
- 新增 11 项回归，覆盖地点/日期/提及/硬排除、缺上下文、依赖闭包、实际档案时间及失败回滚。先复现 8 项越门失败，修复后相关 15 文件 / 669 项通过；主程序与工具类型检查、定向 ESLint、改动文件格式与编码检查通过。
- 本次仅修引擎与对应契约，不补私有核心的 EJS 定义投影，不改内容正文、生产路由或权限；未重跑全量 `npm run gates`，未执行真实 LLM/实机验收，未提交、推送或发布。

### 2026-10-10 固定区求值与节庆强读取门

- 显式 `section` 优先于动态语法默认分区；分区与 `evaluation` 生命周期分离，其余动态规则不自动冻结。
- 新增独立 ST 定义环境：供值遵守 Agent 读取门但不依赖正文选择/预算；稳定覆盖顺序、空值覆盖、预设/世界书隔离、双 EJS 后端只读桥接。混合 EJS 的独立定义采用显式字面 `definitions` 投影，不执行未入选正文补值；v2 记录缺失与待求值来源。
- 新增 `evaluation: "onCreate"`：建档选择过滤后解析固定文本并随存档元数据保存；缺值/空结果不发布半份旅程，后续 v2 正文及同次 EJS 读取复用结果。当前无已发布存档，不做旧档迁移。
- 新增仅 Story v2 的 `activation.readWhen.any`：分支内 AND、分支间 OR，支持年度游戏历窗口/位置/提及；共用门控在依赖展开前生效，补充池/回退/间接 EJS 不能绕过。`required` 保证命中后必选，旧模式不启用新强门。
- 新增节庆全年日期、读取绕过、独立供值、双后端桥接、开局核心选择与单档往返回归。协议与作者接入边界见 [求值与读取门](reference/lore-evaluation-and-read-gates.md)。本轮只改引擎仓，不改私有生产声明/正文/开关，真实 LLM 与实机仍未验收，不提交、推送或发布。
- 验证：最终 `npm run gates` 八道闸门全部通过，429 文件 / 9900 项通过、8 跳过；本轮新增 54 项专项回归，Knip 135 条既有基线无新增。初轮校验发现无世界书调用不应提前收集相关性文本，已在共用 pass 构造处修正并重新跑完整闸门。修改文本编码检查通过。

### 2026-10-10 资料路由位置包含命中

- `src/core/content/lore-selection.ts` 的区域命中与本轮候选共用位置匹配函数：玩家路径任一层级包含非空声明字串即命中，不反向包含、不跨层级拼接；保留正向条件 OR 与排除优先。
- 仅放宽资料路由位置匹配，不修改地图落位、audiences、停用、硬排除、依赖闭包或 `regionSnapshotKey` 生成口径。
- 新增 9 项回归覆盖包含方向、层级边界、空值、重复选择的快照稳定性及读取限制；原当地/异地测试改用不重叠的位置声明，以符合包含语义。
- 验证：内容、Story v2 上下文、地图及编码回归共 20 文件 / 766 项通过；`npm run typecheck`、`npm run typecheck:tools` 与改动代码的定向 ESLint 通过。本次未重跑全量 `npm run gates`，未执行真实 LLM/实机验收，未提交、推送或发布。

### 2026-10-06 读取范围收敛为逐条目｜移除旧包兼容

- **读取权限只认条目级 `extra.lore.audiences`**：`loreEntryAudiences`/`loreEntrySection` 不再回退书级；缺声明诊断只按条目判定。15 本占位书 38 个条目的书级 `audiences` 已下移到每个条目。
- **移除旧包兼容层**：删除 `deriveLegacyBookAudiences` / `applyLegacyLoreAudiences` / `BUILTIN_BOOK_AUDIENCES` / `DEFAULT_WORKSHOP_AUDIENCES` 及 `agentDefaults.worldBookIds` 映射与 UI 接线；`LoreBookMeta` 去掉 `audiences`/`section`。旧包（书级声明）不再被适配，无声明条目不再注入。
- **新修订包安装校验**：`validateLoreProtocol` 拒绝书级 `audiences`/`section`，要求逐条目声明。
- **玩家自建书**：世界书编辑器「读取范围」面板改为把勾选写入每个条目的 `extra.lore.audiences`（新建条目按当前范围或默认 story），旧授权迁移也改写成条目级声明。
- **内容生成仓**：`tools/lore-routing.mjs` 逐条目校验并拒绝书级；521 个条目的书级 `audiences` 下移；构建产物不含书级声明。文档同步。
- **确认旧模式**：新增「旧模式（开关关闭）消费新版包」回归，验证条目级读取范围在非实验模式下生效、不调用 `lore_select`。
- 验证：`npm run gates` 八道闸门通过（427 文件 / 9835 通过、8 跳过）；内容仓 `node --test tests/lore-routing.test.mjs` 与 521 条目构建校验通过。真实 LLM/实机/全量语义复核继续暂缓；未提交、推送或发布。

### 2026-10-06 Story v2 验收修复｜A01–A14、原回合归档重试与长期回归

- 修复摘要 8 片段静默截断、Story v2 设置 N=0、正式/失败/诊断回合与重试历史混入；取消贯通异步完成、状态提交、正式接纳及推进，锁内首次写前复核来源。实际保存开始后明确正在提交，不伪称回退；既有副作用不提供跨管线原子撤销。
- 生成/读取/持久化共用完整来源及角色/正文指纹，覆盖语义指纹防同 ID 修订；摘要替换使关联归档与草稿失效并保留诊断。旧 v2 缺指纹读取失效可补建，人物/地点/主题与原回合游戏时间贯通解析、落库、备份、召回与面板，未知不伪造。
- 按用户裁定新增 v29 原判断回合归档重试表：保存已校验判断与未落库摘要草稿，后续有界自动重放，成功原子补写/落档并删除草稿；回退、删档、来源修订及整库/单档备份处理完整。无有效判断输出不伪造草稿；不再依赖下一轮重复结局。
- 旧模式、v2 与 EJS 读取共用停用/权限/硬排除/依赖闭包；安装和后导旧档复用显式父子启用映射。正式消息回合键、覆盖来源及嵌套草稿引用随导档重映射，指纹值保留。修复同回合多片段召回遗漏，v2 后置检查消费摘要文本投影，原 JSON 供解析。
- 完成分类预算、最终实际输出预留、逐项预算移除及逐条选择/排除解释；补权限编辑/只读范围组件测试，替换退役默认字段空循环并验证 audiences 与兼容表一致性。用户正式收敛第一版激活协议为位置/在场人物/关键词/排除词；私有作者分册与五份计划、交付说明、数据字典、指令速览同步。
- 验证：修复后重新执行完整 `npm run gates` 全通过，427 文件 / 9837 项通过、8 跳过；Knip 135 条既有基线无新增。真实新生成包跨仓契约 6 项通过，作者路由 3 项通过，私有密钥扫描 129 文件 / 0 命中；两仓修改文本编码和 JSON 解析通过。集成时最小修复未用导出与过期测试桩后重跑，不增加豁免或削弱原收尾断言。
- 实测和逐项处置见[验收记录第 10 节](planning/2026-10-04-story-v2-content-routing-acceptance-progress.md#10-本轮授权修复与修复后验证)。真实 LLM、浏览器实机、原文粒度真实效果/费用比较及全量私有语料语义复核继续暂缓，未提交、推送或发布；自动化修复通过不等于整体真实效果验收完成。

### Story v2 计划勾选校准｜实现与验收分离

- 按用户要求更新三份计划与交接文件的勾选状态：主体接线/既有自动化测试勾选完成，部分任务拆分为实现与未验收边界。
- 关联后续 [验收进度记录](planning/2026-10-04-story-v2-content-routing-acceptance-progress.md)：A01–A09 共 9 项仍未修复，新增边界验收 7 项失败；此前 gates 通过不代表整体验收通过。
- 保留扩展激活规则、完整调试展示、内容作者分册、长期回归/并发补验、归档失败恢复策略，以及真实 LLM/实机/全量语义验收的未完成状态。
- 本轮只改文档，不修改业务代码、不宣称修复，不提交推送。

### 2026-10-04 Story v2 与双模式内容路由｜源码及代表样例交付，效果验收保留

- 新模式接入五区消息、独立资料选择、区域路径快照键、必选/候选/有限补充与依赖闭包；只有已选条目执行 EJS，跨区共享单轮结果。旧模式保留原记忆与 Delta，权限与硬排除规则共同生效。
- 按实际请求体输出预留进行预算估算；EJS 前整体裁剪可选依赖组及召回块，不截断摘要/窗口原文或必选资料；最终仍超限则停止 Story 请求并记录分区诊断。
- 双模式 audiences 成为唯一权限，退役 Agent 世界书控件/运行字段/生成默认；旧作者声明与无声明用户书迁移保留显式空范围、失败重试和权限边界。新增路由修订严格安装校验，父启用引用按明确来源展开，不转换历史记忆。
- 私有仓新增侧车路由、overlay 刷新、五区预设刷新、构建来源报告和代表样例测试；保留真实正文及角色启用状态。占位版本更新为 1.1.0，新增 lore_select 默认配置。
- 前序批次的测试标记、摘要补建、阶段归档、回退/备份来源关系、召回与记忆/调试界面一并保留；文档与数据字典同步。完整契约见 [交付说明](reference/story-v2-routing-delivery.md)。
- 验证：`npm run gates` 八道闸门全部通过（三项类型检查、构建、格式、Lint、Knip 棘轮及全量测试）；422 个测试文件通过，9747 项通过、8 项跳过，Knip 135 条既有基线无新增。私有路由样例 3 项通过，实际生成包跨仓契约 6 项通过，私有 `scan-secrets` 退出码 0。两仓修改文件编码/解析检查通过，私有 521 条原正文与启用状态、原 14 Agent 的提示/模板逐项与 HEAD 比对一致。构建保留已有大 chunk 提示，jsdom 媒体/Canvas 未实现提示不影响测试通过。
- 边界：按用户确认不做全量逐条语义复核、真实 LLM 或浏览器实机；未提交、推送或发布。源码完成不等于效果验收。

### 2026-10-03 远行者舆图主题阶段存档｜已实施，视觉细化暂缓

- 保存当前印刷舆图版本：暖象牙色纸面、深绿页眉、细黄铜分隔线与头像内的小型罗盘；保留共享三栏布局、用户字体设置和资源条语义色。
- 将 Atlas 材质规则收回 `parchment.css`，在共享表面样式之后加载，移除共享样式中旧版 Atlas 专属装饰；新增轻量 SVG 罗盘。
- 已在桌面游玩页、设置与物品/角色面板进行浏览器走查，包含正文预览、页签、折叠面板、键盘焦点及 900px 最小应用宽度。手机适配未验收。
- 主人认为当前视觉仍需改进，要求先提交并日后再议；`DESIGN.md` 同步记录为阶段版本，生成图仅为本地探索，未接入运行界面。
- 验证（2026-10-03）：三项类型检查、格式检查、Lint 与全量测试通过（410 个文件、9604 项通过、8 项跳过）。默认构建目录受本机 Windows 删除权限限制，改用独立输出目录后生产构建通过；Knip 在只含暂存文件的干净副本中通过（135 项已知问题，无新增），工作目录原检查会误扫本地旧 worktree 与临时测试。

### 2026-10-05 修复：改 API 采样参数即报「raw.trim is not a function」

`ApiSection.vue` 的五个默认采样参数格（temperature / topP / 频率与存在惩罚 / maxTokens）与
「上下文窗口 token 上限」都是 `<input type="number" v-model>`，而 Vue 3 的 `v-model` 在
`type="number"` 上会**把绑定值隐式转成 number**（等价 `.number`）。保存时走的
`normalizeOptionalNumber` / `normalizeContextWindowTokens` 却按 `string` 处理、开口就是
`raw.trim()` → 一改那格即抛 `TypeError: raw.trim is not a function`，被 `saveApi` 的 catch
转成「API 配置无效」toast。（初始值是字符串，所以不改不报——症状只在「动手改」那一刻出现。）
两个归一化函数改为接受 `string | number`，数字分支直接判有限性 / 正整性。

- 涉及文件：`src/ui/components/settings/ApiSection.vue`

### 2026-10-05 游戏页自动存档（本轮快照吸收手动改动）｜已实施，待真机

问题：`turn` 快照在「一轮跑完」那一刻拍；之后的手动改动（正文润色 / 重铸 / 其它编辑）只落活表、**不进快照** —— 回档到本轮就丢了。

- **机制**：游戏页挂 `useAutosave`，监听活表（消息/角色/存档档案/剧情事件）任意改动，静默 **5 秒**（节流）后调用引擎 `amendCurrentTurnSnapshot`，把当前状态**覆写进本轮那张 `turn` 快照**（只覆盖载荷 + `preview`，`id/createdAt/turn/reason` 一律不变）。下一轮拍出新快照后，上一轮那张自然冻结。
  → 存档结构：`… 37 38 autosave_39`（39 被持续覆写）→ 跑完 40 轮后 `… 37 38 39(冻结) autosave_40`。
- **引擎**：`StateManager.amendCurrentTurnSnapshot()`（目标 = 最新一张 `reason==='turn'` 快照，无则 no-op；整段进 `withSaveWriteLock`）；`database.getLatestTurnSnapshotMeta`（只认 `turn`，不碰 `pre-combat`）。
- **UI**：`composables/useAutosave.ts`（deep watch + 节流 + 卸载清定时器）；`game-store.runAutosave` + `setAutosaveImpl` 注入缝；GamePage 装配；SnapshotPanel 给最新那张标「自动存档」。
- 只在「游戏页 + 非生成中 + 非战斗中」写（`runAutosave` 自判）。
- 涉及文件：`state-manager.ts` · `persistence/database.ts` · `composables/useAutosave.ts` · `stores/game-store.ts` · `lib/game-pipeline.ts` · `components/game/GamePage.vue` · `components/game/SnapshotPanel.vue`
- 验证：`npm run gates` 八道闸门全绿。

### 2026-10-05 Delta 增长重基线阈值 1.2 → 1.4｜已实施

`REBASE_GROWTH_RATIO`（累积 wire transcript 字符长度 / 当轮纯 prompt 层的比值）由 **1.2 上调为 1.4**：更晚才重基线，delta 会话攒得更久、少些冷基线（代价是重基线那一下 prompt 更大）。判据逻辑不变 —— 仍是**不依赖 provider token 的相对增长比**（`transcript_growth`），`contextWindowTokens` 的绝对溢出保险照旧可选（默认关）。

- 涉及文件：`prompt-session-assembler.ts`（常量 + 注释）；测试注释同步。
- 验证：`npm run gates` 八道闸门全绿。

### 2026-10-05 剧情预检联动：角色名册 + 新角色目标层级｜已实施，待真机

两处 agent 联动补强：pre_check 没法复用已有角色（次次堆新人）、战斗/冲突事件没有「该多大格局」的尺度。

- **pre_check 拿到全量角色名册**：`plot_pre_check` 模板注入 `{{CHARACTER_STATE}}`，可见性矩阵 `npc: FULL → KEYS`（那张表此前一直是**空转**的——矩阵标 FULL 但模板从不渲染）。于是 pre 能看到存档全部角色（名字/种族/类型/生命层级/位置/在场），可「先查名册 → 能复用就复用、没有才新开」。此前它只能从记忆/近期对话里偶发看到 NPC。
- **新角色可带大致生命层级**：`PlotCastPlanEntry`（本轮角色计划，**同轮 ephemeral、不落库**）新增可选 `tier`；pre 对新开角色规定与事件格局相称的层级（如国战该出 T5-T6，村斗都是低层），经 story 导演块 + dispatcher 的 `{{PLOT_CAST_PLAN}}` 下传，dispatcher 据此填 `entity_gen_request tier=`（该通道早已支持）。复用已有角色不填 tier（层级既定）。
- **dispatcher 校准改为「pre 给了就用 pre 的」**：原「敌方强度校准」只看**相对主角层级**；现在 `<plot_cast_plan>` 若有目标层级即以它为准（绝对尺度），相对校准只在缺席时兜底。这才解决「T1 主角撞国战会被压成村斗」的错位。
- 私有内容仓同步：`plot_pre_check` 模板 + systemPrompt、`request_dispatcher` systemPrompt。
- 涉及文件：`plot-threads.ts` · `context-visibility.ts` · `placeholder-registry.ts`（默认模板）；内容侧 `data/defaults/agent-config.json`
- 验证：`npm run gates` 八道闸门全绿。

### 2026-10-05 正文 AI 预填充（DeepSeek beta 前缀续写）｜已实施，待真机

story 预设**末尾那条「启用且 `role=assistant`」的条目 = 预填充素材**：开启预填充后，它不再并进
system 提示词，而是被抽出来追加到消息**最末尾**、标 `prefix: true`，模型从它接着续写
（DeepSeek `/beta` 前缀续写）。

- 引擎：`preset-loader.findTailAssistantEntry`（末尾**启用**条目是 assistant 才算）+ `getPresetPrefill`
  （读预设 `settings.prefill = { enabled, field }`；`field` = `content`（正文前缀，模型从条目文字
  后面接着写）或 `reasoning_content`（思维链种子、content 留空））；`assemblePresetContent` **把
  assistant 条目不并进 system**（否则同一段文字在 system 与末尾出现两次）；`agent-orchestrator`
  在 story + `openai-chat` 协议时，先 `ensureUserMessage` 再追加该条目为末尾 assistant 前缀
  —— 保证前缀**永远是最后一条**，且不在 tools 路径。追加在请求装配层，**不进 Delta wire transcript**。
- UI：预设管理**查看器**里，当末尾启用条目是 assistant 时**才出现**「预填充（前缀续写）」开关；
  打开后出现「填充位置」选择（正文前缀 / 思维链种子）+ DeepSeek Beta 提醒。开关是**预设级**
  `settings.prefill`，内容来自条目本身（**不再有独立种子字段**）。
- 🔴 只做提醒、不做端点校验：endpoint 是否真的是 DeepSeek `/beta` 由玩家在 API 源里配。
- 私有内容仓：预填充测试预设需把预填充内容做成一条 **`role=assistant` 的条目**（本喵喵先前放的
  `settings.prefill.seed` 字段已不再被读取，需换成条目）。
- 涉及文件：`preset-loader.ts` · `agent-orchestrator.ts` · `PresetManager.vue`（+ 测试：`preset-loader.test.ts` /
  `agent-orchestrator.test.ts` / `PresetManager.prefill.test.ts`）
- 验证：`npm run gates` 八道闸门全绿。

### 2026-10-04 战斗敌方难度校准 + 随机性别不再默认男｜已实施（prompt 需重装内容包生效）

真机反馈两点：打架时敌方战力与主角不匹配（AI 不会判断难度）；随机生成的角色清一色男性。

- **随机性别**：`random_name` / `random_appearance` 工具在未指定 `gender` 时**随机抽**（此前
  硬默认 `'男'`）—— AI 不写性别时不再永远是男名/男貌。私有内容仓 `entity_gen` 提示词同步补
  「正文未明确时性别随机、男女均衡，别默认男」。
- **战斗难度**：敌方 `tier` 与 `名字×N` 数量由 `request_dispatcher` 的「战斗判断」决定；该段补
  **敌方强度校准**（同层级 1v1 均势 / 低主角一层约 4-5 只集群才棘手 / 高一层慎用），同步发出的
  `<entity_gen_request tier="...">` 照此校准。
- 影响：公开仓引擎改动（工具默认性别）；战斗难度为**私有内容仓 prompt 改动**（需重新构建/安装内容包生效）。

### 2026-10-04 修复：正文流程里 AI 的 `fp.delta` 改不动命运点数｜已实施

真机：在正文回合里通过 `fp.delta` 改 FP，状态总览（`StatusOverview` 读 `saveProfile.fp`）纹丝不动。

- 根因：AI 补丁路径 `commitChatState` → `commitAiPatches` 对 `delta_variable profile.fp`
  **没有特判**，落到 `applyDeltaVariable` 被当成 `variables` 里的路径，写进
  `SaveProfile.variables.profile.fp` —— 提交「成功」但真源没动。只有 `commitDomainCommand`
  （combat / craft_gen 走那条）有 `profile.fp` 特判。
- 修法：`commitAiPatches` 补同口径特判 → `addFP` / `spendFP`（与 domain 路径一致）；
  加回归测试断言「AI 路径改真源、不落 variables 伪路径」。
- 影响面：仅 `vars_update` 的 `fp.delta`（正文流程）。combat / craft 的 FP 一直走 domain 路径，不受影响。

### 2026-10-04 正文润色 AI（DeepSeek beta 前缀续写，第 14 个 agent）｜已实施，待真机

新增一个「正文润色」侧链：在**最新一条正文**上右键「润色正文」，把该段正文交给 DeepSeek beta
的前缀续写重写，成功后就地覆盖并落库（原文可由既有快照回退）。

- 引擎：`story/prose-rewrite-agent.ts` —— 装配 `system + user(正文) + assistant(空前缀
`prefix:true` + 思维链种子)`；调用强制 `thinking.enabled` + `reasoning_effort=max`（`extraBody`）；
  抽不到正文 = 明确失败，绝不拿空串覆盖原文。本层不含任何世界观/小说内容。
- API 层：`LlmMessage` 新增 `prefix` / `reasoning_content`，openai-chat 请求体透传；
  `ChatRequest.extraBody` 浅并进源级 `bodyOverrides`（受保护根字段仍拒）。
- 第 14 个 agent `prose_rewrite`：`agent-config.json`（通用占位提示词 —— **真实文风规范由私有
  内容仓下发**）/ `agent-templates` / `placeholder-registry` / `agent-activity` / `agent-list` /
  `game-pipeline`（侧链集）。守卫测试 13 → 14（`placeholder-content` / `no-world-content`）。
- UI：ChatFlow 右键「润色正文」（仅最新一条正文）；API 池「填入 DeepSeek 前缀续写模板」一键预填
  `https://api.deepseek.com/beta` + `deepseek-flash`（**API Key 由用户填，不入库**）；
  `game-store` 注入缝 `setRewriteProseImpl` + `rewriteProse` / `replaceMessageContent`。
- 内容可配：真实文风规范经私有内容包下发为该 Agent 的 `systemPrompt`；参考脚本那段 assistant
  思维链前缀种子复用既有 `tailPrompt` 字段下发（**不新增 schema**），引擎侧只留通用兜底。
- 调试可见：`DebugAgentEntry.messages` 保留 `prefix` / `reasoning_content`（此前只投影
  `{role, content}` 会把这两格丢掉），DebugPanel 请求区显示「prefix 续写」徽标 + 注入的
  思维链前缀内容。
- 🔴 跨仓契约：**私有内容仓已同步**（`data/defaults/agent-config.json` 新增同名 `prose_rewrite`，
  参考脚本的「改写指令 + `<小说片段>` + `<ProseStyle>`」组合为 systemPrompt、前缀种子进 `tailPrompt`；
  编码门 U+FFFD/控制字符均 0）。私有仓改动尚未提交。
- 验证：`npm run gates` 八道闸门全绿（8738 passed / 357 files）。

### 2026-10-03 战斗终局回注自然语言战报｜已实施

主叙事 AI 不知道战斗发生了什么。修法：**DM 在终局显式调用新工具 `combat_write_summary`**，
用一段自然语言复述整场战斗（谁和谁交手、过程与结果、我方状况）；Code 存进 `meta.summary`，
终局时包成 `【战斗摘要】` 消息回注（缺席才退回它最后那条输出）。**不做数据化改写**。
（曾试过 Code 拼结构化头「结果/回合/经验」，按主人意见撤掉 —— 要的是叙事不是数据。）

- 新工具 `combat_write_summary { summary }`（`tools.ts`）；战斗工具 14 → **15**（测试已同步）。
- 公开仓 `buildCombatFlowText` + 私有仓 `agents.combat.systemPrompt` 的终局步骤改为「调 `combat_write_summary`」。

### 2026-10-03 修复：战斗中面板不刷新（同引用重赋不触发响应式）｜已实施

真机：战斗里**坐标轴、我方/敌方单位卡、血条全不更新**，只有整页刷新后才对。

- 根因：管线里的 `session.state` 是**同一个对象就地改**（工具 `Object.assign`），每个 exchange 后
  `setCombatState(session.state)` 赋的是**同一个引用** —— Vue 的 `ref` 对「同一引用重赋」**不触发**
  （`hasChanged` 判 `Object.is`），于是所有从 `combatState` 派生的 computed 全缓存不刷新。
  （已用最小脚本实测复现：改 `raw.hp` 后 `r.value = raw`，computed 仍是旧值。）
- 修法：`setCombatState` 改为**深拷贝再赋**（`cloneCombatState`）—— 引用必变，响应式生效。
- 验证：仅 tsc / vue-tsc（按主人要求暂不跑测试套件）+ 最小响应式脚本实测。

### 2026-10-03 战斗流：思维链与工具调用按「工具循环轮」交替｜已实施

此前把一整条 exchange 的思维链压成**一块**、工具全堆在它后面 → 看起来是「一大块思考 + 一堆工具」，
而不是模型真实的 `思考 → 工具 → 思考 → 工具`。

- `chatWithTools` 每轮循环开头回调 `onRoundStart(round)`；`runner` → store 的
  `beginCombatReasoning`（先收尾上一段、再开新段）据此**按轮切思维链块**。
- 结果：中栏呈现为 `[思考 Ns] → [工具行] → [思考 Ns] → [工具行] → … → 正文`，与真实推理节奏一致。
- 验证：仅 tsc / vue-tsc / tools（按主人要求暂不跑测试套件）。

### 2026-10-03 修复：DM 深陷「行动顺序」空转（8.8 万字思维链）+ 回合数归属｜已实施

真机 debug：DM 第 1 回合突然写出 **88621 字思维链、耗时 137 秒**，内容是**反复纠结用哪套行动顺序**
—— 它自己掷先攻得 `索尔希艾拉24/蕈人16/理查德25/真菌兽20`（数字与它写的序列就不自洽），
而 Code 又已按名册排了 `actionOrder`、推进了 `activeUnit`。两套顺序打架 → 弱模型原地死循环。

- **行动顺序改由 Code 独占**：`startCombatSession` 里新增 `rollCombatOrder`（`敏捷 + d20` 降序）
  写好 `meta.actionOrder`；DM **不再掷先攻、不写 actionOrder、不改 round**。
- `buildCombatRosterText` 顶部直接列出「行动顺序（Code 已定序，勿改）：A → B → …」，
  DM 一眼看到唯一权威顺序。
- 公开仓 `buildCombatFlowText` + 私有仓 `agents.combat.systemPrompt` 同步：删掉「掷先攻写行动轴」，
  改为「行动顺序与回合数由 Code 维护，你不要碰」；战前资源由 Code 填好，DM 只确认。
- 验证：仅 tsc / vue-tsc（按主人要求暂不跑测试套件）。

### 2026-10-03 战斗流三修：粘性滚动 / 思维链顺序 / 默认折叠｜已实施

- **粘性滚动**：`CombatMessageFlow` 加 `atBottom` 判定 —— 只有玩家**本来就在底部**时才自动跟到底；
  往上翻看历史时出字不再把他强拉回底部（此前每一段 delta 都强制滚底，导致什么都看不了）。
- **思维链顺序**：思维链此前是 exchange **结束后**才追加，于是排在工具调用**之后**，看起来像
  「工具调用藏在思维链里、看不到」。改为**每条 exchange 开头先插入一条空的 `reasoning` 占位**
  （`beginCombatReasoning`），流式填字，顺序变成 **思考 → 工具调用 → 正文**；无思维链时定稿移除该空块。
- **默认折叠**：思维链 `<details>` 默认折叠（此前实时块 `open`）；展开才看思维链正文。
- 验证：仅 tsc / vue-tsc / tools（按主人要求暂不跑测试套件）。

### 2026-10-03 战斗回合循环重构 + system/工具/思维链 UI｜已实施

真机：DM 在**一条 exchange 里把整轮全跑完**，甚至替玩家角色（`type:player`）擅自出手、消耗其槽位
——「AI 分不清何时停/继续」。修法是**把回合边界从 AI 手里收回到 Code**：

- **逐单位循环**（`game-pipeline.driveCombatSandbox` 重写）：一条 exchange 只结算**一个**单位。
  Code 决定当前 actor（`meta.activeUnit` 优先，否则按 `actionOrder` 顺延、跳过已死/已结算/无槽位）：
  - actor 是**我方（含玩家）** → 停下、把该单位交给输入框；玩家提交只跑这一条；
  - actor 是**敌方/中立** → Code 发一条 **system** 指令「现在轮到 X，自行结算」，DM 自理。
  - **AI 推进**：DM 用 `combat_set_meta.activeUnit` 写下一个该行动的单位；一轮走完 → `round++`、重置槽位。
  - 越界不管（AI 擅动别的单位不回滚）；加 80 步安全上限防跑飞。
- **system 气泡**：`CombatFlowEntry.role` 扩为 `user|assistant|system|tool|reasoning`；
  `CombatMessageFlow` 给 system（Code 回合指令）画带左边线的系统条。
- **工具调用一行**：`runner.onToolCall` → 每条工具调用落一行等宽（`⚙ 工具名 参数`，参数省略）。
- **思维链折叠块**：`agent-client.chatWithTools` 透出 `onReasoning`（复用已有的 `reasoningDelta`）；
  `runner.onReasoningDelta` → store `combatReasoning` 流式缓冲 → 定稿成原生 `<details>「思考 N.Ns」`
  可折叠块（opencode 风格）。
- **「继续」按钮**：规划区新增，纯发 `继续`（DM 莫名停下时玩家推它一把）。
- 私有内容仓 `agents.combat.systemPrompt` 同步改为 per-unit 流程（不再自己 `round++`、不再跑整轮）。
- 验证：仅 tsc / vue-tsc / tools（按主人要求暂不跑测试套件）。

### 2026-10-03 战斗 UI 三修：对话流时间线 / 集群续航 / 行动规划区｜已实施

- **对话流时间线错乱**：此前把 user 消息与主持人正文写成**两个 `v-for`**，导致所有 user 消息
  被堆到流顶部、正文全在下面（看起来像「自己发的消息没出现 / 等 AI 说完才冒出来」）。
  改回**单一循环按时间顺序**渲染（user 气泡 / 正文按出现次序交替）。
- **集群重开塌成单个**：重开战斗走 `restoreTimeline → handleCombatTrigger → marker 反推`，
  而 `markerFromCombatState` 只写名字、**不带 `×N`** → 集群被重建为 1 只。
  修：反推时集群单位写成 `名字×N`，`buildCombatRosterFromMarker` 据此重建集群。
- **行动规划区改造**（`CombatActionPlanner`）：
  - **行动者锁定当前轮到的角色**（`meta.pendingPlayerUnit`）——去掉可自由全选的下拉；
  - **攻击（普攻/技能）与动作（战术动作）各选一、可同时选定、一次提交**，
    拼成 `我方「X」：攻击用「A」，动作用「B」（面向…）`；卡片可点选/反选高亮。
  - **布局收口**：卡片排成**单行横向滚动**（不再 4 列换行堆高）、描述 `line-clamp: 2`，
    并给规划区 `max-height: 44vh + overflow-y:auto` —— 不再把上面的「我方/敌方/中栏」挤没。
- 验证：仅 tsc / vue-tsc（按主人要求暂不跑测试套件）。

### 2026-10-03 修复：刷新续战在「开场空窗」内失败导致不跳战斗界面｜已实施

真机：在战斗里刷新后重新进入，战斗面板不再出现。

- 根因（高度怀疑）：开战瞬间 `beginCombatSandboxSession` 先写一条 **`transcript=[]`** 的
  在办战斗行，紧接着才跑开场 exchange 再写第二条。**刷新正好落在这个空窗内时**，
  `resumeCombatSandbox` 因 `stored.transcript.length === 0` 直接 `return false` → 整场战斗被丢。
- 修法：空 transcript 不再当作「无战斗」——用权威状态重建开场输入（
  `buildCombatOpeningInput(marker, '', buildCombatRosterText(state))`）**重跑一次开场**。
- 同时给 `resumeCombatSandbox` 每条早退分支加 `[combat-resume]` 诊断日志（无行 / 已终局 /
  无玩家 / 无端点 / 恢复成功），便于下次一眼定位。
- 验证：仅跑 tsc / vue-tsc（按主人要求暂不跑测试套件）。

### 2026-10-03 战斗中栏改为 agent 对话流（输入框判据 + 用户消息）｜已实施

真机反馈两点：① 「思考中…」占位误导（DM 明明写「轮到你」却不见输入框）；② 玩家提交的意图
**根本不进对话流**，像「没传过去」。

- **输入框判据换成 `combatBusy`（主持人是否在跑一次 exchange）**：`awaiting = combatState && !combatBusy`。
  管线在每次 exchange 前置忙、`waitForCombatIntent()` 置闲 → 「主持人忙 = 转圈/流式正文」、
  「主持人空闲 = 轮到玩家」。彻底不再用 `meta.pendingPlayerUnit`（数据态，时序易脱节）。
  `CombatActionPlanner` 内部不再自行判「是否轮到玩家」（去掉 `isAwaitingPlayer` 锁）。
- **玩家输入进对话流**：`CombatFlowEntry` 加 `role: 'user' | 'assistant'`；`submitCombatIntent`
  先落一条 user 消息再交给主持人；`CombatMessageFlow` 把 user 条目渲染成右侧气泡。
  续战时从 transcript 重建历史时也带 role。
- 验证：`tests/core/combat` + `tests/ui/components/game/combat` 共 114 用例全绿；
  tsc / vue-tsc / tools / eslint / prettier 全绿。

### 2026-10-03 战斗结算经验修复 + 集群聚合｜已实施

真机 debug（`fated-poem-debug-c484e490-*.json`）暴露两处：

**① 结算 EXP 为 0。** DM 用 `combat_set_meta` 写的 `outcome` 是自由中文
（`"胜利（我方全歼敌军）"`），而 `computeCombatExpRewards` 只认枚举 `ally_win` → 整条经验归零
（本该 `Lv3 × T1系数 10 = 30`）。FP 其实正常（`fpReward:1` → `fpHistory +1`）。

- `settlement.ts` 新增 `normalizeCombatOutcome`：AI 写自由文本（「胜利（我方全歼敌军）」、英文
  `victory`、`战败`、`撤退`…）时按语义关键词**认成枚举**；认不出才 `deriveCombatOutcome` 按场上
  存活推导（全歼敌→`ally_win` / 我方全灭→`enemy_win` / 否则 `draw`）。`finalizeCombatSandbox`
  归一化写回，exp / 结算面板标题 / 胜负样式一起恢复。
- `computeCombatExpRewards` 补世界书 `[经验值获取]` 的**集群衰减**：`单体 × (1+(N-1)×0.2)`；
  并加**状态漏写兜底** —— 判胜却没有任何阵亡记录时（弱模型只在正文宣布全歼、不发
  `combat_update_unit`，实测状态里敌人还活着 → 之前判成平局、经验归零），改按全部敌方计入。
- 说明：`resource-calc.expFromMonster`（`Tier×25×(1+0.1Lv)`）与世界书不符，是旧公式，未采用。
- **从源头加强约束**（弱模型只叙述、不写状态是本轮反复出现的病根）：公开仓内置流程
  `buildCombatFlowText` 与私有仓 `agents.combat.systemPrompt` 同步加硬性「状态写回」小节 ——
  每次伤害/资源/状态变化必须**同一次输出内**用工具写回，**只叙述不发工具=该变化未发生**，
  死亡必须写 `alive=false`；终局先写回全体最终 HP/MP/SP/存活再置 `phase='ended'`；输出前自检。
- `finalizeCombatSandbox` 加诊断日志：判胜但状态仍有存活敌方时 warn（提示 DM 疑似漏写击杀）。

**② 集群从未成形。** 协议要求 ≥3 同类聚合，但 dispatcher 把「群」写成**一个** NPC 名字、Code 也
一个角色一个单位 → `群噬本能（需同类≥3）` 永不满足。

- 新增引擎纯函数 `combat/sandbox/roster.ts`：marker 名单支持 **`名字×N` 计数**（`× * x X` 都吃、
  同名累加）；同一名字人数 ≥3 → 聚合成**一个集群单位**（资源 = 个体上限 ×N、`cluster.alive/total=N`）。
- `game-pipeline.startCombatSession` 改用 `buildCombatRosterFromMarker`；`buildCombatRosterText`
  给 DM 显示「集群 N/N」；结算跳过集群编队（聚合资源不写回单只存档角色）。
- 私有内容仓 `agent-config.json` 的 request_dispatcher 提示词：教它对群体敌人写 `名字×N`。
- 验证：`tests/core/combat` 7 文件 86 用例全绿（含新增 roster/集群衰减/胜负推导）。

### 2026-10-03 修复：战斗输入框不出现（DM 说「轮到你了」、UI 却写「敌方行动中…」）｜已实施

真机：刷新续战 / 接力回合后，DM 正文已写明「轮到你了，请描述意图」，但面板底部是「敌方行动中…」、
**没有行动规划区（输入框）**。

**根因**：前端一直拿**数据态** `meta.pendingPlayerUnit` 当「该轮到玩家了」的判据
（`combat-view.isAwaitingPlayer`）。这个字段与「管线此刻到底在不在等玩家输入」是两件事：
续战、回放、回合交接时序都可能让它对不上 —— 对不上的表现正是这个 bug。

**修法（改成与真实交接同源的信号）**：

- `game-store` 新增 `combatAwaitingIntent`：**由管线在真正挂起 `waitForCombatIntent()` 时置 true**，
  玩家提交 / 放弃 / 开战 / 退出时置 false。
- `CombatPanel.awaiting` 改读 `game.combatAwaitingIntent`（不再读 `meta.pendingPlayerUnit`）。
  于是「管线在等输入」⇔「输入框出现」恒等，与 `pendingPlayerUnit` 的状态无关。
- `game-pipeline.beginCombatSandboxSession` 续战时仍补一次 `assignPlayerTurn(state)`
  （仅供规划区**选中正确行动者**；不参与输入框是否出现的判定），并从 `transcript` 的 assistant
  正文重建中栏历史（`combatFlow` 是内存态、刷新即丢）。
- 验证：tsc / vue-tsc 全绿；`tests/core/combat`、`tests/ui/components/game/combat`、
  `tests/ui/stores/game-store.test.ts` 共 154 用例全绿。

### 2026-10-03 战斗改为流式出字（边想边说）｜已实施

真机反馈：战斗里啥也看不见、只能干等。改为**正文逐字流出**到中栏。

- `agent-client.chatWithTools` 新增 `onTextDelta` 选项：传了就**每一轮工具循环改用 `chatStream`**
  发送并实时转发正文增量（只转发 delta，不转发收尾整段快照）；没传保持原非流式 `chat`。
  新增 `chatRoundStreaming()`（单轮流式 → 归一成 `InternalAgentResult`）。
- `combat/sandbox/runner` 透传 `onTextDelta`；`game-pipeline.driveCombatSandbox` 把它接到
  `game.appendCombatStream`，exchange 结束用 `finalizeCombatStream` 定稿（清预览 → 落 flow，避免重复）。
- `game-store` 新增 `combatStream` 预览 + `appendCombatStream`/`clearCombatStream`/`finalizeCombatStream`。
- `CombatMessageFlow` 渲染流式预览（与定稿同一套块解析），并随之自动滚动。

### 2026-10-03 删除冗余工具 `combat_yield_to_player`：玩家回合交接交给输入框｜已实施

设计复盘后的结论：**玩家回合的交接本来就是输入框** —— 管线每轮 exchange 结束必然
`waitForCombatIntent()`，玩家提交即续战。`combat_yield_to_player` 工具唯一多做的是给
`meta.pendingPlayerUnit` 赋值（UI 显示「轮到谁」），而这点信息 Code 直接算得出来，不必让模型
调工具、更不必让弱工具调用模型「记得调」——它没调时就出现「无输入框 + 那段 XML 被当正文渲染

- 管线死等」三连。

* **删除** `combat_yield_to_player`：工具定义 + 处理器（`combat/sandbox/tools.ts`）、combat 白名单
  （`agent-tools.ts`）、内置流程第 4 步措辞、战场活动文案（`agent-activity.ts`）、
  公开仓与私有仓 `agent-config.json` 的 combat systemPrompt、相关测试与契约片段。
* **Code 侧接手**：`runner.ts` 新增 `assignPlayerTurn(state)` —— 每轮 exchange 结束时，未终局且尚无
  指派、且有存活我方 → 把 `meta.pendingPlayerUnit` 指派为第一个存活我方（前端行动规划区据此显示）。
  顺带删掉上一版为容错该工具而加的正文 XML 解析兜底。
* `driveCombatSandbox` 的防死等保护保留（DM 连续不交出主持权时按放弃处理）。
* 验证：8 道闸门全绿；`test:run` 355 文件 / 8713（8705 通过 / 8 跳过）。

### 2026-10-03 修复：战斗面板可收起/返回 + 主持权交接兜底（弱工具调用模型）｜已实施

真机两个问题：

**① 战斗面板出不去**：它是 Teleport 到 body 的**全屏 overlay**，且**没有任何收起入口**，
`GamePage` 的 Esc 捕获又在 `isInCombat` 时直接 return —— 玩家被困在战斗里，连 debug 都打不开。

- `CombatPanel.vue` 加**纯 UI 的收起**：右上角「⌄ 收起」+ 收起后右下角「⚔ 返回战斗」，
  三态（就绪/战斗中/结算）通用；**Esc 也可收起**（弹窗打开时 AppModal 在 capture 阶段
  `stopImmediatePropagation`，不会误收）。收起**只隐藏 overlay，不动任何战斗权威状态**。

**② 没有输入框 + 一段 `<combat_yield_to_player>` 原始 XML + 一直「思考中」**：
根因不是「工具没传给模型」（`runner.ts` 确实把全部含 `combat_yield_to_player` 的工具传了），
而是**弱工具调用模型（deepseek-flash）把该工具写成了正文 XML 而没有 function call** ——
工具没执行 → `meta.pendingPlayerUnit` 没设 → 行动规划区不出现、管线死等，且那段 XML 被当叙事渲染。

- `runner.ts` 新增 `resolvePlayerHandoff(state, output)`：每轮 exchange 结束时收口 ——
  ① 认出正文里的 `<combat_yield_to_player>` 块 → 解析 `unit/prompt/options` 写回 `pendingPlayerUnit`
  并**从展示文本剥掉**；② 若既没调工具也没写块且未终局 → 兜底把主持权交给第一个存活我方；
  ③ 已终局则不动。保证玩家永远拿得到输入入口。
- `game-pipeline.driveCombatSandbox` 加防死等：DM 连续不交出主持权（且无存活我方可兜底）时，
  催若干轮后按放弃处理，不把玩家永久挂起。
- 新增 3 条 `resolvePlayerHandoff` 回归测试 + 3 条 CombatPanel 收起测试。
- 验证：8 道闸门全绿；`test:run` 355 文件 / 8714（8706 通过 / 8 跳过）。

> 参考：战斗面板设计原型在 `tmp/combat-preview/combat-v{2,3,4}.html`（v4 已含底部行动规划区
> 与右上角 `—` 收起）；本前端的规划区结构已对齐 v4，此前不出现纯粹因为 `awaiting` 为假。

### 2026-10-03 修复：CharacterListPanel 登神页签把要素渲染成一坨 JSON｜已实施

真机截图：角色详情面板的「登神」页签把 `elements` 对象逐条 `JSON.stringify` 成原始数据
（`0:{"name":"血魔之躯",...}`）。根因是该面板仍按 **Phase 9 之前的 Record 形状**渲染
（`v-for="(v,k)"` + `{{ (v as any).description || JSON.stringify(v) }}`），而数据早已是
**对象数组**、且 `description` 常为空串 → 整条落进 `JSON.stringify` 分支。

- `CharacterListPanel.vue` 的登神页签改用与 `CharacterViewerModal` **同源**的
  `buildAscensionTracks()` / `hasAnyAscension()`（唯一判定处），按 名称 / 描述 / 词条 / 消耗 +
  神位/神国 正常渲染；新增对应少量样式。
- `character-viewer.ts` 的 `toEntry()` 补上 `effectDescriptions`（Phase 9 的「词条名→描述」）
  的优先渲染（`名称：描述`），无该字段时回退到 `effects` 裸串。
- 新增两条回归测试（effectDescriptions 渲染 + 无该字段的回退）。
- 验证：8 道闸门全绿；`test:run` 355 文件 / 8708（8700 通过 / 8 跳过）。

### 2026-10-03 三处真机修复：daily_check 模板登记 / T4+ 登神内容 / 开场命定核心｜已实施

- **`daily_check` 报 "No template found for agent" 且调用不了**：`agent-templates.ts` 的
  `AGENT_TEMPLATES` 漏登记 `daily_check` → `getAgentTemplate` 返回 undefined → 编排器直接
  报错不调用。补上接口兼容 stub（完整提示词仍来自 agent-config.json），并把
  `daily_check` 归入 `agent-templates.test.ts` 的 `EXTERNALIZED_IDS`。
- **角色生成到 T4+ 不产配套要素/权能**：`entity_gen` 提示词原先只在显式 `<ascension>`/
  `type=ascension` 时产出登神内容。改为**生成角色且 tier ≥ 4（Lv.13+）时自动产出配套登神**：
  T4 要素、T5 追加权能、T6 追加法则、T7 追加神位/神国；tier < 4 保持 `enabled="false"`
  （私有仓 + 公开占位同步）。
- **开场白缺命定核心、开局 AI 意识不到**：`buildOpeningPrompt` 现在在开场 user 消息里补一段
  **命定核心可读连接**（核心名 + 剥掉 EJS、替换 `<user>` 后的正文节选），核心本体仍由世界书
  通道注入 —— 两者互补，防首轮正文把核心当普通背景设定。对应测试改为断言新行为。
- 验证：8 道闸门全绿；`test:run` 355 文件 / 8706（8698 通过 / 8 跳过）；两边
  `agent-config.json` 编码 U+FFFD 0 / ctrl 0 / 可解析。

### 2026-10-03 剧情模块节奏与信息透露（大纲 + pre_check 提示词）｜已实施

针对「AI 把宏观事件写成微观节奏」与「NPC 集体当谜语人」两个真机痛点，改提示词（纯内容，
引擎不动 —— 并发态势结构本就支持、细化层闸门已不节流）。

- **大纲（plot_outline）**：
  - 新增「**节奏与因果时距**」节：因果就近（相关方按能力尽快行动，setup→后果时间相邻）、
    延迟要有戏（可见的情报搜集/博弈/阻力，不能集体沉默数月）、态势可并发（同一时段多条并行，
    活跃主线控制在 1~3 条、其余 dormant）。**不是固定节拍/剧本**。
  - 自检评分**删掉「⚠️ 降权：强因果链」**（它在明文奖励松散无因果），改为奖励「因果就近与
    紧迫感 + 并发态势调度」；保留「降权：固定节拍 / 必经关卡」。
  - 工作流程第 5 步去掉「强制按月依次铺开」；子态势 desc 不再强绑「一个月」跨度。
- **细化层（plot_pre_check）**：
  - 第 0 步**拆成「推剧情 / 给信息」两层**：`suitableForPlot` 只管大节拍；「给信息」几乎常开，
    日常/亲密戏也至少给一条极轻、不点破的呼应或表面信号。
  - 新增「信息底线」（有活跃节点就漏一条表面信息，允许 `revealLevel=partial`）与
    「**NPC 不是谜语人**」（悬念来自信息不全/误传/谎言/立场冲突，不是拒绝开口）。
  - 核心原则 4 补「表面信息要主动给」；主线细化加节奏（优先推进/回收、能半揭就半揭）；
    relevantBackground 允许写可被玩家察觉的表面线索/动向；工作流程与输出前自检各补一条。
- 公开占位版 `agent-config.json` 同步以上要旨（通用措辞）。
- 验证：8 道闸门全绿；`test:run` 355 文件 / 8706（8698 通过 / 8 跳过）；两边
  `agent-config.json` 编码 U+FFFD 0 / ctrl 0 / 可解析。

### 2026-10-03 预设来源对齐 pack：无内容包时也读 `/data/defaults/presets.json`｜已实施

修一个开发期不一致：`data/defaults/presets.json` 原本**只**被 `tools/build-pack.mjs`
读进 pack 的 `presets` 分节，运行期引擎不 fetch 它 —— 于是**卸载内容包后走 overlay**，
「story 内嵌预设之外的额外默认预设」进不来，预设只剩内嵌的那一个（与装包态不一致）。

- `content-store` 新增 `resolveProjectPresets()`：pack 已装 → `pack.presets`；否则
  fetch `/data/defaults/presets.json`。**公开仓没有这个文件（404 是常态）**，故刻意不
  `reportContentFetch`（否则会把占位态误切成 `contentStatus='error'`），缺席一律回 `[]`。
- `settings-store.loadAgentProjectDefaults` 的播种改为：出厂预设 = agent-config 内嵌
  story 预设 ∪ provider 预设，**逐 id** 播种（库里没有 → 补；有同 id → 只同步 name，
  保留用户 prompts 编辑）。旧逻辑「DB 非空即整批不播种」连带把内嵌 story 预设也挡在外面。
  > 📌 2026-11-17 已推翻「有同 id → 只同步 name」：它让内容仓更新的出厂 prompts 永远到不了
  > 玩家库。现改为按播种指纹 `factorySeedHash` 同步整行，见顶部「2026-11-17 出厂预设按播种指纹同步」条目。
- 于是无 pack 的 overlay 开发态与装包态拿到同一组默认预设；公开仓占位态行为不变（仍 1 条）。
- 验证：8 道闸门全绿；`test:run` 355 文件 / 8704（8696 通过 / 8 跳过）；新增
  `resolveProjectPresets` 单测 + settings-store 播种集成测试。

### 2026-10-03 日常检定 Agent `daily_check`（Phase 3）｜已实施，真机待验证

战斗去代码化计划（`docs/planning/2026-10-02-combat-decode-entitygen-plan.md` §6）的代码线 D。
把「时间流逝导致的状态结算」从 Code 确定性逻辑翻转为 **AI 依状态/词条描述结算、Code 只做计算与落库**。

- **Code 不再管状态计时**：`applyTimeAdvance` 删掉了「遍历角色扣减 `remainingTime` / 到期移除」
  的整段逻辑（现只推时钟 + 天气/随机事件/地块结算三个钩子，恒返回空补丁）；
  `StatusEffect.carryMinutes`（F07 分区余量）随之退役。**计时全权交 `daily_check`**。
- **新 Agent `daily_check`**：独立成 pipeline stage，插在 **dispatcher（时间推进）之后、
  vars_update 之前**（本回合新施加的状态不被同回合立刻扣计时）；每回合无条件运行，
  **战斗会话活跃时暂停**（`ctx.combatActive`，照随机事件注入先例）。只做周期/条件结算
  （状态倒计时/到期/DoT-HoT/upkeep/条件触发），**不做社交/属性检定**，**不推时钟**。
- **新 op `update_status_effect`**：按名改既有状态的 `remainingTime`（null=永久）/ `stacks`，
  找不到名字 warn 忽略不抛；资源与上限仍走既有 `update_character`（白名单已含 `hp/maxHp/…`
  且自带 `[0, max]` 钳制）。`PATCH_HANDLERS` 是 `Record<StatePatchOp,…>`，漏接即编译错误。
- **纯翻译层 `daily-check-translator.ts`**（仿 `vars-update-translator`）：`<json>` 的
  `characterUpdates` / `statusAdds` / `statusUpdates` / `statusRemovals` → `StatePatch[]`；整组
  认不出当没写、单条认不出只丢那一条。
- 📌 **2026-10-03 追加（Option A / 日常物品·技能使用）**：
  - daily_check 扩展为也结算**正文里日常（非战斗）物品/技能的使用效果**（治疗/增益/减益/召唤等）：
    资源变化走 `characterUpdates`、**新增状态走 `statusAdds`（复用 `add_status_effect`）**、
    解除走 `statusRemovals`。**物品消耗/背包扣减仍归 `request_dispatcher → vars_update`**（Option A，
    避免同一瓶药被扣两次），daily_check 绝不输出物品移除。
  - daily_check 默认模板补 `{{SKILL_STATE}}` 数据块（判断正文施放的技能应产生哪些变化）；
    该占位符直接读 `ctx.characters[].skills`，不受 zone 门控。
  - `entity_gen` 提示词（私有仓 + 公开占位）新增「**强度自检**」节：数值/机制必须落在世界书
    对应品质/Tier 区间内；主动技能要能正常出伤/吸伤/施放、触发条件泛用合理；**偏强可接受、
    过弱（无法正常发挥作用的词条）一律重写**。
- **新占位符 `{{DELTA_TIME}}`**：orchestrator 在 `advanceTime` 之后写 `ctx.deltaTimeMinutes`
  供 resolver 读；归入 Delta 会话的 ephemeral（每轮 turn_context）。
- **内容资产**：私有内容仓与公开占位 `agent-config.json` 均加 `daily_check` 条目
  （worldBookIds 绑 `world_setting` + `combat_extra`，吃《状态规则》《品质效果限定》等生成规则）。
- 验证：8 道闸门全绿；`test:run` 355 文件 / 8700（8692 通过 / 8 跳过）；
  新增 `daily-check-translator.test.ts` + `update_status_effect` 单测；受影响的
  `applyTimeAdvance` F07 测试按新架构改为「Code 不动状态」+ op 单测。

### 2026-10-03 新战斗前端 C6：直接吃沙盒 `CombatState`，删投影桥｜已实施，真机待验证

战斗面板从「吃 v3 `CombatView`/`CombatEvent` 投影」改为**直接吃沙盒权威 `CombatState`**（唯一数据源），
并替掉 C2 兼容投影桥。

- **数据源**：`game-store` 暴露响应式 `combatState`（pipeline 每个 exchange 后 `setCombatState`）；
  组件遍历 `state.units` 按 `side` 分阵营，技能/装备/状态/五维/槽位全部从单位数据读 ——
  组件内零写死单位名/技能名/数值（集中映射在 `combat-view.ts`）。
- **三态**：就绪（`combatReady`：类型/环境 chip + 敌我名单 + 起因 + 跳过/开始）、
  战斗中（顶部当前行动单位资源条 + 坐标轴站位 + 中栏对话流（叙事 + `<action_info>` 等宽面板）+
  左右单位卡 + 行动规划区；右上角常驻「↺ 重开战斗」）、结算（`combatSettlement`：回合/经验/命运点 +
  战利品 + 状态结算 + 「接下来做什么」输入 + [继续]/[重开战斗]）。
- **接线**：新组件 `combat/CombatPanel.vue` + `CombatUnitCard.vue` / `CombatMessageFlow.vue` /
  `CombatPositionAxis.vue` / `CombatActionPlanner.vue` / `CombatReadyPanel.vue` /
  `CombatSettlementPanel.vue` / `combat-view.ts`（纯展示投影 + AI 输出解析）。
- **删投影桥**：`combat/sandbox/projection.ts`、`combat/ui-contract.ts`、`combat/ui-events.ts`、
  `combat/index.ts` 删除（前端不再走 `CombatEvent`）；store 删 `activeCombat`/`applyCombatEvent`/
  `submitCombatCommand`/`combatSummaryReview` 等 v3 残留。
- **结算「继续」**：点继续 = 落定结算并把「接下来做什么」输入当下一回合玩家输入续写正文
  （store `combatContinue` → GamePage watch → `pipeline.run`，与输入框同一条缝）。
- **重开 / 续战**：重开走现有 `preSnapshotId`/`restart`（结算态重开先 `resolve(null)` 放行 pipeline）；
  刷新续战照 `resumeCombatSandbox`。
- 验证：typecheck / vue / tools / build / format / lint / knip / test 8 道闸门全绿；
  `knip-baseline` 154 → 151 条；`test:run` 354 文件 / 8692（8684 通过 / 8 跳过）。

### 2026-10-02 战斗去代码化收尾：砍 v3 内核 + 删结构化效果字段（Phase 2 / C5a-C5b）｜已实施，真机待验证

把 v3 战斗内核与「结构化效果」残留整体清出仓库，战斗模块只剩协议沙盒 + 纯计算库 + UI 桥。

- **C5a 砍 v3 内核**：删 `combat/` 的 `kernel/reducer/state/dice-tape/windows/intents/rule-keys/
adjudication/agent-permissions/agent-visibility/projection-ui/projection-agent/coordinator/client/
participant/player-input/summon-pool/types.ts` 与 `automata/`（6 文件）及其全部战斗测试；
  `combat/index.ts` 收窄为只 re-export `ui-contract` 的三个 UI 类型。保留 `combat-damage.ts`/
  `combat-turn.ts`（sandbox 工具在用）与 `sandbox/**`。
- **C5b 删结构化效果字段**：`Skill`/`InventoryItem`/`StatusEffect`/`CombatParticipant` 与
  AI 输出镜像（`CharGenOutput`/`ItemGenOutput`）的 `modifiers`/`buffs`/`divinity`/`automata` 全删；
  `state-manager` 的 add_item/add_skill 落库透传同步去掉。
- **文件删除**：`combat/types.ts`、`combat/describe-modifier.ts`、`combat/describe-automaton.ts`、
  `combat/combat-intention.ts`、`combat/morale-system.ts`（后二者零引用）。`CombatCommand` 及
  UI 桥最小类型搬到 `combat/ui-contract.ts`（`CombatPhase`/`TerminalReason` 内联）。
- **craft-request**：`collectCraftBonuses` 的「生产检定 modifier」采集随实体字段删除而移除
  （entity_gen 已不产 modifier，路径穷尽；`CraftActionRequest.toolBonus/skillBonus` 回落 resolver 缺省 0）。
- **UI 同步**：`item-view.ts` 删 `entryCombatLines`/`entryRawCombatJson`；`ItemDetailBody.vue` 删
  「战斗修正」区块与「查看原始数据」折叠；`ItemsPanel.vue`/`CharacterListPanel.vue` 的重铸目标透传
  去掉 modifiers/buffs/divinity/automata；`stat-projection` 与前端注释同步。
- **未决点**：`effects/effect-types.ts`（Modifier 6 大类 + `resolveDivinityConflict`）在 C5b 后
  已无生产引用（仅其单测引用），按任务「craft 仍用则保留」的口径保留在库中待裁量。
- 验证：typecheck / vue / tools / build / format / lint / knip / test 8 道闸门全绿；
  `knip-baseline` 242 → 154 条；`test:run` 359 文件 / 8722（8714 通过 / 8 跳过），C5b 删 11 个
  失效用例（modifier/automaton 透传与战斗修正渲染）。

### 2026-10-02 game-pipeline 切沙盒后端 + 投影兼容 + 写回/持久化接线（Phase 2 / C1-C4）｜已实施，真机待验证

把 game-pipeline 的战斗路径从 v3 内核切到 `combat/sandbox`（**v3 文件一个未删**），并接通
终局写回、EXP 账务、刷新续战与前端兼容投影。

- **C1 prompt**：`combat.systemPrompt`（公开占位 + 私有内容仓两份）换成单一 DM 沙盒主持**流程骨架**
  （战前资源推演 → 循环回合/行动/站位/状态/战意 → 终局 `combat_set_meta`），细则交给注入的协议正文；
  `template` 保留原有占位符。沙盒 runner 新增 `systemPrompt` 入参 —— 该流程由 game-pipeline 从
  `chainData.agentConfigs` 的 combat 条目取。
- **C2 切换 + 投影**：`game-pipeline.startCombatSession` 改走 `createCombatState` + `runCombatSandbox`
  单一 DM 会话（我方单位轮次 `combat_yield_to_player` 停下等玩家，`submitCombatIntent` 回注续战）。
  新增 `combat/sandbox/projection.ts`：`CombatState → 现有 CombatEvent`（combat_started / initiative /
  round_started / units_snapshot / narrative / awaiting_player_input），让现有 `CombatPanel` /
  `game-store` 继续可用（C6 换新前端）。`pendingOptions` 投影成叙事选项行喂给现有输入 UI。
- **C3 终局写回**：终局 `buildCombatSettlementPatches`（hp/mp/sp + 状态差量）+ `computeCombatExpRewards`
  （被击杀敌方 `level × 经验系数` 平分给存活存档单位，镜像 v3 `buildExpRewardPatches`）合并**一次**
  `commitDomainCommand`（ADR-21）；`combat_ended`/`settlement` 事件顺序避开 `isInCombat` 闪断；
  结算结果回填 `_recentCombat`（`{{RECENT_COMBAT}}`）。
- **C4 持久化**：每 exchange 与终局把 `CombatState` + transcript 落 Dexie v27 `combatSandboxes`
  （`withSaveWriteLock`）；`GamePage` 挂载时 `resumeCombatSandbox()` 读回未终局战斗并恢复面板、跳过开场 Prompt。
- **工具面**：沙盒新增 `get_character` / `get_inventory` 只读查询（绑存档角色），凑齐 C1 流程里点名的工具；
  `AGENT_TOOL_MAP['combat']` 仍是 v3 内核静态面（未动），提示词契约闸门改以
  `COMBAT_SANDBOX_TOOL_DEFINITIONS` 为 combat 的真源、并认「# 全程工具」小节。
- **边界**：v3 内核（kernel/reducer/coordinator/automata）与其单测未删；`combat_enemy` agent 配置保留；
  前端组件未大改（靠投影兼容）。未决点：FP 结算无来源（`fpDelta` 恒 0）、刷新续战不携带 pre-combat
  快照（restart 在刷新后不可用）、真实 LLM 主持待真机。
- 验证：8 道闸门（typecheck/vue/tools/build/format/lint/knip/test）全绿；408 文件 / 9349 通过 / 8 跳过。

### 2026-10-02 战斗沙盒后端核心（Phase 2 第一步）｜已实施，真机待验证

战斗重写 Phase 2 的**新增协议驱动沙盒后端**（本步只做加法，v3 内核原样不动）。新增
`src/core/combat/sandbox/`：AI 读 v1.4.2 战斗协议自算结算，Code 持权威 `CombatState` 并提供
骰子/计算工具与终局白名单写回。

- **状态层**（`types.ts`/`state.ts`）：`CombatState = { meta, units }`，单位按**名字**索引
  （铁律1）；`createCombatState` 从存档角色建 `origin:'save'` 单位、按 tier-constants 补齐
  max 资源；`applyOps` 等为纯函数，负数/超上限**只 warn 照写不抛**。
- **终局写回**（`settlement.ts`）：`buildCombatSettlementPatches` 只写 `origin:'save'` 单位的
  `set_hp/set_mp/set_sp` + 状态差量；`temp` 单位与战斗专用字段丢弃；EXP/FP 留 `extras` 参数位。
- **协议装载**（`protocol.ts`）：`loadCombatProtocolText` 从世界书 `combat_extra` **点名取协议条目
  正文**，不看 `enabled`、不走 EJS 激活（ST 的 `$('#chat .mes')` 判断本引擎跑不了）。
- **工具面**（`tools.ts`）：13 个工具——`combat_add/update/remove_unit`、`combat_add/remove_status`、
  `combat_set_meta`、`combat_yield_to_player`、`roll_d20/d100/dice`（Code 真掷）、`calc`（安全算术，
  不 eval）、`calc_damage`（包 8 步管线）、`calc_initiative`（包先攻公式）。
  `ToolExecutionContext` 加可选 `combatState?`（旧工具零影响）。
- **编排**（`runner.ts`）：`runCombatSandbox` 单 exchange（系统提示 = 协议 + **一条连贯战斗流程** +
  参战表单 + 当前状态；玩家输入 user 回注续战）；终局判据 = `meta.phase==='ended'`，此时才产写回补丁。
- **持久化**：Dexie **v27 `combatSandboxes`**（每存档一行，存 CombatState + transcript）；
  rebuildable 缓存，不进 FullBackup / 单存档导出，删档级联删。DB_VERSION 26 → 27。
- **边界**：v3 内核（kernel/reducer/coordinator/automata/game-pipeline 战斗路径）与
  `combat-damage/combat-intention/combat-turn/morale-system` 一个字节未动。
- 验证：8 道闸门全绿；新增 `tests/core/combat/sandbox/` 6 文件 / 61 用例；`npm run test:run`
  407 文件 / 9335 通过 / 8 跳过。未决点：终局触发（phase='ended'）、协议来源（世界书 `combat_extra`）
  与前端渲染接线留待后续步骤。

### 2026-10-02 entity_gen 合并 + 实体两层化（Phase 1d）｜已实施，真机待验证

战斗去代码化第二步。把 `char_gen`（角色）+ `item_gen`（技能/装备/道具）**硬改名**合并为通用
`entity_gen`，实体产出改为**纯协议文本**（不再产 `modifiers/buffs/automata/divinity/scripts`）。

- **请求契约**：`<char_gen_request>` + `<item_gen_request>` 合并为单标签
  `<entity_gen_request type="character|skill|equipment|item|status|ascension">`；`MARKER_SPECS`
  只动一张表，编排器单回调 `onEntityGenRequest`（含角色即记 pendingCharGen，战斗分支语义不变）。
- **输出契约**：统一根 `<entity_result>`，按需分块 `<character>` / `<skills>` / `<equipment>` /
  `<inventory>` / `<statuses>` / `<ascension>`；解析器（新 `entity-gen-parse.ts`，从 char-gen-agent 抽出）
  填充两层字段 `protocolText`（条目原样内文）+ `tags`（`<tag>` 与 `[...]`），**忽略并剥离**
  `<modifiers>/<buff>/<automaton>/<script>/<divinity>`。
- **编排**：新 `entity-gen-agent.ts` 以 `entityType` 分派；角色单 `add_character`、物品/技能复数
  `add_skill`/`add_item`、状态 `add_status_effect`、登神 `update_character.value.ascension`；
  重铸路径与战斗召唤入口（`runEntityGenForCombat`）保留。`craft_gen` 制作产物链改调 entity_gen。
- **清理**：删 `char-gen-agent.ts` / `item-gen-chain.ts` 与全部旧 agentId 注册（orchestrator knownAgents /
  game-pipeline 回调与名单 / placeholder-registry 默认模板与占位符 / agent-list / agent-activity /
  placeholder-catalog / 指纹表）；`AGENT_TOOL_MAP` 删 char_gen/item_gen、加 entity_gen（工具并集）。
- **提示词**：占位 `public/data/defaults/agent-config.json` 删 char_gen/item_gen、新增 entity_gen
  （systemPrompt + template，worldBookEnabled=true，注入生成规则世界书 `combat_extra`）；
  `request_dispatcher` 占位提示词同步为 `<entity_gen_request type="...">`。占位 agent 数 14 → 13。
- **临时窗口**（预期代价）：战斗 v3 失去结构化效果来源（技能/装备不再产 modifiers/buffs/automata），
  在 Phase 2 战斗重写落地前短暂无效 —— 实验分支可接受，不发版。
- 验证：`typecheck` / `typecheck:vue` / `typecheck:tools` / `lint` / `knip:ratchet` / `build` 全绿；
  `npm run test:run` 401 文件 / 9274 通过 / 8 跳过。`placeholder-hashes.json` 与 agent-config 编码门通过。
  🔴 `agent-defaults-fingerprints.json` 已删 char_gen/item_gen 两行；entity_gen 指纹待私有内容仓更新后由
  `tools/build-agent-fingerprints.mjs` 重新生成（当前私有内容侧尚无 entity_gen）。

### 2026-10-02 战斗去代码化前置：v1.4.2 额外世界书 + 退役战斗外 JS 脚本（Phase A / 1b / 1c）｜已实施

战斗重写的两条前置线：内容侧新增 v1.4.2「战斗/数值相关额外世界书」，代码侧删掉**战斗外 JS
脚本执行链**与实体 `scripts` 字段。C1-C6 与 1d（entity_gen）另有条目，本条只补缺失的 A/1b/1c。

- **Phase A 内容线（私有内容仓）**：新增第 16 本世界书 `combat_extra`「战斗/数值相关额外世界书」，
  收录 v1.4.2 的 8 条 entry（战斗生产规则 / 状态规则 / 核心数值表 / 技能装备道具生成规则 /
  品质效果限定 / 战斗协议 / 战斗协议概览 / 战前资源推演）。三条战斗条目原有的 ST 专属
  `$('#chat .mes')` jQuery + EJS 激活壳已剥离，改由 Code 在战斗/生成会话内按需注入协议正文
  （本引擎跑不了 ST 的 DOM 判断）。**不替换**旧 `extra_setting` 条目：旧 uid 435/438/444/447
  原样保留、保持关闭，防回档风险。
- **Phase 1b 砍战斗外 JS 脚本**：删除 `src/core/scripting/*`（`script-executor` /
  `script-quickjs-backend` / `script-registry` / `script-backend`）与效果接线模块
  （`effects/effect-wiring` / `subscription-manager` / `status-api` / `effect-runtime` /
  `game-event`）及其全部测试；`state-manager` 中随脚本退役而空掉的状态按需结算接线同步移除。
- **Phase 1c 清实体 `scripts` 字段**：实体（`Skill` / `InventoryItem` / `StatusEffect`）与其
  解析、`onApply` / `onTick` / `onRemove` / `onTrigger` 生命周期钩子、`get_script_reference`
  工具一并退役；实体改为两层文本形态（`protocolText` + `tags`，由 1d 的 entity_gen 统一产出）。
- **影响面**：世界书 EJS 求值（ADR-30）与工坊正则**不受影响**——与 `$` API 是两条独立契约；
  战斗内效果此前已不走脚本。「让世界书自由文本效果代码化」的妥协桥梁（ADR-28 的 script 一半）
  自此成为历史。
- 验证：`typecheck` / `typecheck:vue` / `typecheck:tools` / `build` / `format:check` / `lint` /
  `knip:ratchet` / `test:run` 8 道闸门全绿。`agent-config.json` 与 `placeholder-hashes.json`
  编码门通过。

### 2026-09-30 API 池默认采样参数 + 自定义请求头（参数跟随模型）｜已实施，真机待验证

起因（两条真机/群反馈）：①「LLM 参数能不能跟随模型走？否则每次换模型都要把每个 Agent 手动重设一遍」；
② 用 opencode go 的 OpenAI 兼容端点报 `HTTP 400 MissingSessionID`，需在请求里附带 `x-opencode-session`
头，而当时的 API 配置只支持请求体覆盖、完全没有请求头面。

- **源级默认采样参数（1A）**：API 源新增 `defaultParameters`（temperature / topP / frequencyPenalty /
  presencePenalty / maxTokens）。有效优先级 **Agent 显式覆写 > 池默认 > 内容包默认层 > 硬兜底**，
  由新入口 `agent-settings.resolveAgentLlmParams` 统一解析，接在 `game-pipeline.buildAgentConfigs`
  与 `create-store` 大纲生成两处；`AgentClient.buildRequestBody` 再把池默认作为**请求缺值兜底**，
  于是侧链（char_gen/item_gen/craft_gen）与战斗这些直接 `chatWithTools({messages})`、不读 Agent
  覆写的调用点也能吃到池默认。🔴 池默认**刻意压过内容包默认层** —— `agent-config.json` 给每个 Agent
  都写了 0.7/65536，若排在默认层之下它永远轮不到生效。重试次数 / 历史层数 / 末尾指令**不跟随模型**
  （它们是角色行为），仍只住 Agent 设置。
- **源级自定义请求头（2A）**：`ApiSourceBase.headerOverrides`（name → value）。引擎侧
  `header-overrides.ts` 立**受保护头名**（鉴权 / Content-Type / 传输控制 / `X-Target-*` / `X-Model-ID`）
  与 CR/LF 注入防线；`transport` 打成 `X-Custom-Headers`（percent-encoded JSON）交给 BFF，
  `server/routes/proxy.ts` **再验一次**后并入上游请求，`server/app.ts` 的 CORS `allowHeaders` 同步放行。
  请求体侧早已有 `bodyOverrides`，本次补齐请求头这一半。
- **UI（ApiSection）**：新增「默认采样参数」分组（仅 LLM 源）与「自定义请求头（JSON）」高级项；
  默认采样参数预填 **temperature 1 / Top P 1 / 惩罚 0**（清空某一格 = 不设置该键）；添加与编辑共用同一弹窗，
  故 LLM 源的编辑里同样可改（截图多为 Embedding，采样参数对 embedding 不适用、刻意隐藏）；
  添加/编辑弹窗 `size` 由 `md` 提到 `lg`；🔴 编辑已有连接时输入框装的是**掩码**、真 key 只留在
  `_realKey`，明文显示改为显式 `showKey` 开关（此前 `:type` 判成 text，弹窗一开就明文暴露密钥）。
- 新增测试：`header-overrides` 校验/编码、`source-config` 解析、`transport` 载荷、`agent-client`
  兜底与请求值优先、`agent-settings.resolveAgentLlmParams` 优先级、BFF 自定义头透传（含受保护头名/
  CRLF/坏载荷）、`ApiSection` 源码契约。
- 验证：`npm run gates` 八道全绿（410 文件 / 9603 通过 / 8 跳过）；Knip 保持 135 项无新增。

### 2026-09-30 战斗目录与 Agent 命名收口

- 将现役内核、阶段、骰带、效果 DSL、协调器和全部战斗测试及夹具统一迁入 `src/core/combat/` / `tests/core/combat/`，同步导入、mock、源码扫描和前端投影路径。
- 战斗主持人 Agent 从 `combat_v3` 改为 `combat`，同步默认提示词、工具桶、配置装配、模板、设置导航和调用日志；敌方仍使用 `combat_enemy`，不保留旧 Agent 别名。旧键下的自定义配置需在新 Agent 下重新配置。
- 移除旧版事件、战斗状态、版本开关、修正收集器、通用战斗提示词及旧工具占位分支，以及没有生产调用的辅助函数。仍使用的基础计算保留；角色转换、客户端契约、UI 事件分别归入 `participant.ts`、`client.ts`、`ui-events.ts`。
- 统一运行入口 `runCombat`、视图 `activeCombat` 和无版本前缀的 UI 事件；移除动作卡片的旧嵌套结果分支，保留当前内核投影渲染。Knip 基线只删除已解决项，不增加豁免。
- 验证：八道闸门全部通过（407 个测试文件、9574 项通过、8 项跳过）；新增目录与 Agent 路由回归检查，确定性扫描覆盖合并后的基础规则。修改文件编码与 JSON 解析检查通过；Knip 已知问题由 146 项降至 135 项，无新增豁免。

### 2026-09-30 src 引擎文件按职责归类

- 引擎目录由 `src/sillytavern/` 改为 `src/core/`，对应测试放入 `tests/core/`；`@engine` 别名继续保留并指向新目录，引擎编译入口为 `dist/core/index.js`。
- 将引擎根目录平铺的实现和 JSON 清单迁入 Agent、提示词、状态、持久化、角色、战斗、制作、效果、脚本、EJS、内容、工坊、素材、音频、图像、地图、随机事件、剧情、记忆、变量、正文、时间、运行设置、工具和类型目录；图像后端移至 `image/providers/`。
- 保留 `src/core/index.ts` 公共入口和既有 v3 战斗内核、API 子目录；UI 沿用现有分类。全部自动化测试独立迁入 `tests/core/` 与 `tests/ui/`，测试夹具、音频替身和公共初始化一并迁移，Vitest 仅发现 `tests/**/*.test.ts`。应用内可调用的测试存档/场景预览服务仍为运行时代码。
- 同步静态/动态导入、mock、源码 glob、夹具、生成脚本与 CODEOWNERS；Knip 基线仅迁移既有问题的文件路径身份，不增加豁免。
- 新增 `docs/reference/src-directory-structure.md`，同步根目录及引擎/UI 分册的路径说明。新增源码布局闸门，禁止测试回到 `src/` 或实现文件重新平铺到引擎根目录。业务规则、状态写入契约和存档结构未变。
- 验证：`npm run gates` 全绿（408 个测试文件，9696 项通过、8 项跳过）；`npm run build:engine` 成功生成 `dist/core/index.js`。修改文件编码检查通过，JSON 正常解析，Knip 保持原有 146 项问题且仅迁移路径身份；测试辅助文件的未使用导出已收回或删除。

### 2026-09-26 命运点数（FP）叙事读写打通（正文可见 + AI 可盈亏）｜已实施，待真机

起因：真机报 `vars_update 未能写入: update_character 不认识的字段 "customFields.destinyPoints"`。
排查发现 FP 只有 EJS `stats.命运点数` 一条通道、且无人读；`customFields.destinyPoints` 只是**建号快照**
（`create-journey.ts` 已把它作为开局 FP 计入 `profile.fp`），AI 却把它当成当前 FP 去写。

- **正文可见 FP**：`{{CHARACTER_STATE}}` 末尾为主角追加一行 `命运点数(FP): N`（源 `ctx.statData.命运点数`）。
  `prompt-state-projection` 新增封闭 scope **`fate`**（15 个）—— 否则 delta 会话里正文只会看到基线旧值。
- **AI 可声明 FP 盈亏**：`vars-update-translator` 新增 `fp.delta` → `delta_variable profile.fp`，
  走既有 addFP/spendFP 账务。内容包 `vars_update` 提示词同步（可写 path 去掉 `customFields`、
  新增「命运点数（FP）」小节 + 输出 schema 的 `fp` 键）。
- **收紧写面**：`customFields` 从 `update_character` 白名单移除（扩展袋 AI 不得写；整对象写还会
  `Object.assign` 盖掉 `age/destinyCoreId/extra`）。
- 验证：`vars-update-translator.test.ts` 加 `fp.delta` 用例；`state-manager.test.ts` 加 customFields 拒绝；
  新增 `prompt-state-projection` 的 `fate` scope 用例与 CHARACTER_STATE 的 FP 行用例；`npm run gates` 全绿（9693）。

### 2026-09-26 主线细化叙事节奏修订（pre_check 交戏 + 导演段去阉割）｜已实施，待真机

真机反馈「主线明线演成 1000+ 字无对白哑剧」。诊断：story 被设计为只渲染不编剧（分工不变），
故节奏全压在 `plot_pre_check` 与引擎交接段上，而两处都在鼓励「藏」——

- **`plot_pre_check.systemPrompt`**（`public/data/defaults/agent-config.json`，真实内容包 `agentDefaults` 需同步）：
  新增核心原则「交戏，不交氛围」——每轮给 story 的必须是一个看得见的具体动作 / 一句话 / 一次局面
  变化，玩家能察觉并顺势回应；藏的是**身份与因果**，不是「发生了什么」；`directive` 规范由
  「演什么 / 揭到几分 / 藏什么」改为「交出可照演的一步 + 玩家可顺势插手的口子」，禁观望 / 潜行 /
  离场 / 沉默观察式落点；`motive` 须可行为化。
- **引擎导演段**（`game-pipeline.ts` `formatPlotThreadDirectorBlock`）：原「只作背景片段……玩家可遇见
  也可不遇见、不改变玩家手头正在做的事」改为「须演成看得见的具体事件、要玩家察觉得到回应得了；
  身份与因果可隐去，唯独「发生了什么」不许含糊；明线片段至多一到两段」。另把选角段补「角色照常可以
  说话、互动、提出诉求」，注入标签「本轮推进建议」→「本轮推进（须演成具体事件）」。
- 未动 story 预设（按设计 story 只渲染不编剧）；未加 Code 硬节流（先看提示词效果）。

### 2026-09-26 Delta 会话两处修订（增长重基线 + 会话持久化）｜已实施，待真机

真机反馈驱动的两处设计修订（设计真源 `docs/planning/2026-08-22-llm-assembly-delta-architecture-scratch.md`，
状态行与 §1.3/§5.2/§8.3/§12 均已加带日期的更正注记）：

- **问题 1 · 重基线判据改为「增长比」**（`prompt-session-assembler.ts`）：旧 token 绝对公式
  `lastPromptTokens + growth + outputBudget >= contextWindowTokens` 把默认 `maxTokens=65536`
  也预留进阈值，`contextWindowTokens=128000` 时实际 prompt 上限只有约 62k —— 开局正文本身很大的
  存档会**每回合都判预算不足**、delta 永远累积不起来。现改为「累积 wire transcript 字符长度 /
  当轮从零全量渲染的纯 prompt 层 > `REBASE_GROWTH_RATIO`（1.2）」时重基线
  （`rebaseReason='transcript_growth'`）。纯 prompt 层复用同一 `ejsPass` 调 `buildAgentMessages`
  （不二次求值世界书），是**本地字符长度比**、不依赖 provider token —— 旧 token 预算对 story 流式
  恒 false 的缺口一并消失。触发顺序：投影 rebase 信号 → token 保险 → 增长比。
  同时给 token 保险加一条**自动忽略**：`lastPromptTokens >= contextWindowTokens`（配置窗口已小于
  当前 prompt，如「开局正文就超过配置窗口」）时它本就无意义，直接跳过（否则每回合重置）。
  `renderDynamicLore`/`projectPromptState`/`diffPromptState` 收进 `preparePromptSession` 每轮只算一次。
- **问题 2 · 会话持久化**（新增 `prompt-session-store.ts` + Dexie **v26** `promptSessions` 表）：
  `(saveId, agentId)` 会话写入 Dexie，**刷新页面后**内存未命中时经注入缝 `PromptSessionStore.load`
  回读，`baselineSignature` 一致即续用上一轮 wire transcript（省一次冷基线），不一致/无行/读失败
  退回冷建。落库只存 transcript + 投影 + 签名 + 最近两次 token，`inFlight`/`pending*` 不落库。
  该表是 rebuildable 缓存：**不进 FullBackup / 单存档导出**，`deleteSaveSlot` 级联删，
  快照回退/切档由 `invalidatePromptSession` 删除（**回退仍整体失效，不做 fork**）。
  Dexie 实现读写走 `withSaveWriteLock`（与提交串行 + save/delete 时序），生产在 `src/ui/main.ts`
  安装 `createDexiePromptSessionStore()`；引擎默认不装 = 纯内存，既有引擎单测零改动。
- 验证：`prompt-session-assembler.test.ts` 加增长重基线两条；新增
  `prompt-session-store.test.ts`（刷新续用 / 签名不符冷建 / invalidate 删行 / 删档级联）；
  `database.test.ts` 版本与表清单升至 v26。

### 2026-09-26 API 配置三处修复（获取模型死循环 / 旧行连坐 / structuredClone 回归）

2026-09-16 多协议 API 配置重构合入后暴露的三个缺陷，一次修掉：

- **获取模型死循环**：新建 LLM 连接时点「获取模型」，`fetchModelList` 走
  `draftSource()` → `parseApiSource()` 的严格校验，而该校验要求 `defaultModel` 非空，
  于是「要先选模型才能拉列表、可拉列表才能选模型」。改为拉列表用**允许空模型的临时端点**
  （`ApiSection.vue` 的 `draftEndpointForModelList`），保存/测试仍走严格校验；BFF 的
  `GET /api/llm/:protocol/models` 本就不读 `X-Model-ID`。
- **一条旧 API 行连坐整个分区**：`api-source-store.initialize()` 对每条已存行 `parseApiSource`，
  任何一条旧格式行（缺 `kind`）都会让整批抛错 —— 而保存/删除入口都先 `await initialize()`，
  结果「坏行删不掉，新配置也保存不了」（报 `kind must be a non-empty string`）。改为**逐行解析、
  坏行跳过不抛**（不自动迁移、不自动删除），新增 `invalidSourceIds` + 显式
  `purgeInvalidSources()` 与 API 分区「清理 N 条无效配置」按钮。
- **🔴 structuredClone 回归（高严重度）**：API 重构新加了 `agent-client.ts` 构造器里的
  `structuredClone(options.endpoint)`，同时 `endpoint-resolver.buildApiEndpoints` 把响应式
  `apiPool` 里的嵌套 `models`/`bodyOverrides` 按引用塞进 endpoint —— Vue Proxy 不可 structuredClone，
  症状是**所有走 LLM 的 Agent 在发请求前全挂**（真机 debug 里 `plot_pre_check` 首当其冲，
  error=`DataCloneError`、0 token）。修复：`buildApiEndpoints` 末尾 `detach(endpoint)`
  切断响应式（`db-write.detach` 是全仓唯一一份切断实现）。
- 验证：`npm run gates` 全绿；`endpoint-resolver.test.ts` 加「响应式池 → 结果可 structuredClone」回归钉；
  `api-source-store.test.ts` 坏行跳过/清理用例；`ApiSection.image-endpoint.test.ts` 拉列表路径钉。

### 2026-09-26 内容包自动更新 v1｜已实施（端到端已验证，UI 走查待做）

内容包过去只能手动把 `fated-poem-pack-<ver>.json` 交给玩家导入。本版给一条
「检查更新 → 一键拉取 → 自动装/升级」的闭环，同时不把真实内容明文放进公开仓。

- **发布侧**（私有仓 `tools/build-release.mjs`）：`pack.json` → gzip → AES-256-GCM →
  `pack.bin` + 极小明文 `manifest.json`（只有版本号与两个 sha256，无世界观文字）。
- **下载通道**：新增 BFF `GET /api/content-pack/latest`（比对版本）与
  `/api/content-pack/blob`（拉取并解密回明文）。🔴 GitHub Release 资产下载会 302 到
  `release-assets.githubusercontent.com`，实测（2026-09-26）302 与最终 200 **都不带
  `Access-Control-Allow-Origin`**，浏览器直连必被 CORS 拦 —— 故拉取/解密全在服务端。
- **前端**：`src/ui/lib/content-pack-updater.ts`（纯 fetch 包装、判别联合永不抛穿）+
  DataSection 内容包卡加「检查更新 / 更新到 X」，复用**既有** install/upgrade 两阶段确认，
  不新开安装路径；版本比较复用引擎 `semverGte`。
- **威胁模型**（🔴 见设计 §2）：密钥内嵌公开源码 = **混淆不是保密**，只求「不明文 / 不被
  自动扫描 / 不扎眼」；真正保密需服务端持钥，与 release-only 前提冲突。
- 两道 sha256（密文 + 明文）校验防投毒；资产下载限 GitHub 主机白名单；路由**不接受任何
  URL/仓库参数**（从根上防 SSRF）。
- 设计全文：[内容包自动更新 v1](planning/2026-09-26-content-pack-auto-update-design.md)。

验证：`npm run gates` 全绿（406 文件 / 9,677 通过 / 8 跳过）；新增
`tests/server-content-pack.test.ts`（加密往返 / 版本比对 / 两条路由 / 投毒拒绝）与
`src/ui/lib/content-pack-updater.test.ts`。**端到端已验证**：发布仓
`The-poem-of-destiny/poem-dist` 已创建，当前最新 release `v2.8.0`
（15 本世界书 / 14 个 agent），引擎服务端模块对真实 GitHub 拉取 → 解密 → 解压 → 解析成功。
UI 真机走查待做。

> 📌 同日更正：首个 release `v2.7.5` 是 2026-09-11 构建的旧包（仅 13 agent，缺
> `combat_enemy`），已用 `v2.8.0`（14 agent）取代；旧 release 保留备查，`latest` 取到的是 v2.8.0。

### 2026-09-16 API 配置重构｜已实施（设置页宽屏/390px 已走查，真实供应商待验）

- 通用源按 `kind + protocol` 分型为 LLM / Embedding / Reranker；LLM 支持 OpenAI Chat、Gemini 与
  Claude Messages 原生协议，自定义 body 覆盖/JSON Pointer 省略、实际输出预算和连接 revision 共用一条入口。
- 新协议适配层归一化普通响应、SSE、usage 与工具调用，同时无损保留 Gemini `thoughtSignature` 和
  Claude thinking/signature/content blocks；Delta 与战斗会话使用完整 continuation，不再从日志重建。
- Hono BFF 增加受控 `/api/llm` 与 `/api/rerank`，模型列表支持协议分页；Gemini/Claude 鉴权头进入
  转发白名单，取消信号贯穿上游请求。
- Dexie 升至 v25，新增独立 `imageApiConnections`，NovelAI/ComfyUI 连接归图像分区管理；通用源启动时
  严格校验 `kind + protocol`，不自动补写旧端点、不移动旧图像端点，也不根据旧模型名推断记忆召回模式。
- 修复保存 API 后 Pinia 将嵌套请求体包装为 Proxy、`structuredClone` 因而抛 `DataCloneError` 的阻断问题；
  通用源投影与独立图像连接统一经 `db-write.detach()` 切断响应式代理，并由真实 Pinia Proxy 用例锁定。
- 记忆设置改为显式 LLM/Embedding 模式并可选 Reranker；向量空间包含非密钥参数指纹，候选池受数量与
  字符预算约束，绑定失效或上游失败均返回诊断并以本地重要度/时效非致命兜底。
- 自动化覆盖协议编解码、流式错误、原生续接、旧配置拒绝改写、用途绑定、向量与重排；未使用用户凭据进行
  OpenAI/Gemini/Claude/Embedding/Reranker/NovelAI/ComfyUI 的真实或付费调用。

### 2026-09-16 API 池移除供应商专属思维链开关｜已实施

- 删除 API 添加/编辑弹窗中的“开启思维链”选项，并从端点类型、密钥迁移、运行时映射与调试导出中移除对应字段。
- 通用 OpenAI 兼容请求不再自动注入 DeepSeek 专属的 `thinking` 或 `reasoning_effort` 参数，由所选模型与供应商自行决定推理行为。
- 保留响应中原生 reasoning 的解析与开发者诊断展示；它们属于兼容响应处理，不是 API 池开关。

### 2026-09-14 战斗 V3 主持人与敌方决策 Agent 切割｜公开仓已实施，真实战斗待验

- 保留持久 id `combat_v3` 作为战斗主持人，新增 `combat_enemy` 敌方决策；开启
  `combatAgentSplitEnabled` 后使用两份 client/messages/session，但两者共享唯一 Combat Kernel。
- 新增调用级权限与角色投影：按 battle/phase/current actor/command kind 拒绝越权或陈旧调用；
  敌方只见己方精确战斗信息，对玩家只见 HP 百分比、公开状态与已揭示技能，不接收玩家私有输入。
- 主持人负责玩家意图、开场、已提交事实演绎和终局总结；敌方只决定当前敌方单位，普通行动没有
  主持人审批模型环。空输出、工具耗尽与请求失败会暂停当前输入并提供重试/退出，不再静默 pass。
- 新增敌方端点继承与显式失效闭锁、设置页默认关闭开关、双角色活动文案及战斗暂停恢复面；关闭
  开关保持旧单主持人路径。公开默认配置、指纹、工具白名单与回归测试同步更新。

验证：2026-09-14 `npm run gates` 全绿（392 个测试文件、9,554 项通过、8 项跳过）；设置页桌面与
900×700 窄屏真机走查通过，双角色列表、默认关闭开关、启用态和敌方专用配置均显示正确。
正式内容 pack、真实 LLM 战斗与 usage 对照仍待执行，后续验收已登记 `TODO.md`。

📌 **2026-09-15 双角色方案全面迁移**：经方案确认，`combatAgentSplitEnabled` 试运行开关、
设置页“拆分主持人与敌方决策”按钮与 Coordinator 单主持人兼容分支已退役；所有战斗固定使用
`combat_v3` 主持人 + `combat_enemy` 敌方决策两份隔离会话。旧 localStorage 键会在加载和再次
持久化时清理；敌方端点继续执行显式失效闭锁。主持人 client 在开战时建立但不额外发送请求，
保证结构化玩家指令同样拥有结算演绎与终局总结；敌方 client 仍在首次敌方行动时惰性建立。
同时补严敌方自定义模板的数据源隔离，强制屏蔽玩家原始输入、剧情正文与最近对话，并修正
“已耗尽行动槽的存活目标不可被攻击”的授权误判。旧 `write_summary` 工具与会话摘要收集状态一并
删除，终局总结固定由主持人专用正文调用生成；公开默认主持人 prompt 已同步成新职责边界。
正式内容 pack 与真实战斗验收仍保留在 TODO。

验证：2026-09-15 `npm run gates` 全绿（395 个测试文件、9,588 项通过、8 项跳过）；设置页桌面与
900×700 窄屏真机复验通过，旧开关和空壳均不存在，浏览器控制台零错误。

📌 **2026-09-15 主持人提示词收口**：公开默认 `combat_v3.systemPrompt` 按开场、玩家意图、
内核结算演绎和终局总结四阶段重写；移除旧的双槽补满流程，保留玩家未指定的行动槽，
并明确工具接受声明不等于结算成功。敌方命令由战斗系统校验并交给唯一 Kernel 执行，
无需主持人审批；主持人只根据已提交事实写结果，不提前编造命中、死亡或胜负。
敌方提示词、上下文模板及模型参数保持不变。

📌 **2026-09-15 主持人上下文模板同步**：继续更新 `combat_v3.template`，保留世界设定、
战斗指令和参战方三区，按静态设定在前、开战背景在后的顺序组织；明确模板仅承载开战快照，
玩家意图、动态面板与结算事实由后续阶段消息追加。开战名单不覆盖后续加入或离场状态，
不再将战斗背景误作行动授权；敌方决策直交内核结算，主持人不代选、不审批。
本次不新增占位符，敌方配置与模型参数不变。

📌 **2026-09-15 敌方提示词与模板重写**：`combat_enemy.systemPrompt` 与 `template` 同步明确
玩家视角阵营标签、当前单位授权、受限查询与未知信息边界；决策依据可见战况和已知能力，
不将未提交计划当战果，不通过其他查询入口反推玩家私有信息。同批命令核对槽位与已知资源预算，
依赖前一动作结算的后续选择留到下一决策窗口；失败纠正与战术弃槽区分，不以自动结束回合掩盖错误。
模板保留原有四个占位符，静态设定在前，开战背景与阵容随后；动态面板仍由 Coordinator 裁剪注入。
不修改主持人配置、模型参数或战斗规则；正式内容包与真实 LLM 验收仍待执行。

📌 **2026-09-15 调试记录修复**：玩家从战斗就绪页延后点击开始时，现在会为整场战斗建立独立的
Debug Turn，并让 `combat_v3` / `combat_enemy` 的请求、响应、工具调用和重试共用该持久化账本；
成功、放弃、取消与异常路径统一关闭日志。此前这条路径在剧情回合结束后使用 `detached` id，记录会因
找不到对应 turn 被静默丢弃。新增成功、provider 失败与主动放弃三条生命周期回归断言。
验证：2026-09-15 `npm run gates` 全绿（395 个测试文件、9,582 项通过、8 项跳过）。

📌 **2026-09-15 敌方决策批次修复**：真机导出显示 `combat_enemy` 在同一决策中依次提交
`declare_attack → end_turn`，Provider 与单条工具翻译均成功，但 Coordinator 的整批校验把“任何包含
结束命令的多命令批次”一律拒绝，与 reducer 已支持的“攻击后结束回合”矛盾。现改为：
`EndTurn` 可作为攻击/动作后的最后一条命令，仅拒绝其后继续行动、多个结束命令或与
`Flee` 混用。真正的整批校验失败会把工具顺序与精确原因回馈到同一会话后再重试，
同时把 Coordinator 暂停原因回写到对应 `combat_v3` / `combat_enemy` 调用的 `error`，
避免导出日志出现“战斗暂停但 Agent error=null”的假成功记录。
验证：2026-09-15 `npm run gates` 全绿（395 个测试文件、9,585 项通过、8 项跳过）。

### 2026-09-13 游戏页统一出口菜单（顶栏三按钮 → 一颗入口 + Esc）｜已实施（真机验证通过）

游戏页顶栏原先直接摆着「← 首页」「设置」「全屏」三颗常驻按钮，侧栏底部还另有一颗「设置」。
现在收敛成一颗入口按钮（点它或按 `Esc`），二级菜单 `GameMenu.vue` 提供五项：

| 菜单项   | 行为                                                                                    |
| -------- | --------------------------------------------------------------------------------------- |
| 设置     | `ui.navigate('settings')`                                                               |
| 扩展     | `ui.navigate('extensions')` → `ExtensionManagementPage.vue`（其「← 返回」回得到游戏页） |
| 存档管理 | `ui.openSaveManager()` 直接打开应用级窗口，保持 GamePage 挂载                           |
| 返回首页 | `ui.navigate('home')`                                                                   |
| 帮助说明 | 二级面板：操作 + 快捷键两组，逐条对着代码写                                             |

📌 **同日第二版（收尾）**：①「全屏」从菜单退役、连 store 字段一起删 —— 它唯二的动作是翻
`game.fullscreenStatus`，而那个布尔值在游戏页布局里**一个读点都没有**（纯空转状态），
`game-store` 的 `fullscreenStatus` / `toggleFullscreen` 及 `game-store.test.ts` 里那半句
「保留布局偏好」断言一并移除（`sidebarCollapsed` 继续代表这组偏好）；②侧栏的「扩展」工具项
搬进菜单，侧栏剩 **10 项**，`GamePage.handleToolClick` 里的 `extensions` 分支随之删除
（跨页面入口集中在菜单里，不用再猜哪颗是真的）。

- **为什么收敛**：退出/设置与全屏一样是「离开当前叙事」的操作，不属于常用动线，常驻顶栏既占位又容易误触。
- **Esc 分层**（本次最硬的坑）：`onEscapeCapture` 挂在 **window + capture**，为的是抢在
  `modal-focus.ownModalFocus`（document + capture，`preventDefault` + `stopImmediatePropagation`）
  之前自己裁决；判据自上而下 —— `menuOpen`（菜单自己开着，关它归 AppModal）→ `hasOpenDialog()`
  → `game.activeModal !== null` → `game.isInCombat` / `showMiniPlayer` / ChatFlow 暴露的
  `ctxMenuOpen`，任一成立就让路。ChatFlow 的右键菜单 Esc 是 window **bubble**（最晚），
  无脑开菜单会出现「关右键菜单 + 弹游戏菜单」的双动作。
- **「存档管理」从首页拆成应用级窗口**：`shared/SaveManager.vue` 常驻 `App.vue`，首页与游戏菜单
  只打开 `ui.saveManagerOpen`，不会导航或卸载 GamePage；从游戏页进入时优先选中当前存档。
  若选择另一存档进入，`App.vue` 的 view key 会随 `activeSaveId` 改变并重挂 GamePage，避免沿用旧存档状态。
- 新增 `modal-focus.hasOpenDialog()`、`ui-store.openSaveManager()/closeSaveManager()`、
  ChatFlow 的 `defineExpose({ ctxMenuOpen })`；`TopBar.vue` 重写为「存档名 + 轮数 + 入口」且
  **不 import ui-store**（有 `?raw` 源码断言钉住），`SideToolbar.vue` 删掉「设置」与「扩展」两个工具项。
- 测试（2026-09-13 实测）：新增 `GameMenu.test.ts`（10 例）、`TopBar.test.ts`（4 例）、`GamePage.test.ts`
  的「菜单 Esc 分层」7 例（浮层让路 / 右键菜单让路 / 迷你播放器让路 / 战斗中让路 / 页面级弹窗位让路 /
  平地开合 / 顶栏按钮走同一条路）；`SideToolbar.test.ts`（5 例，含「不再有设置/扩展入口」）、
  `ui-store.test.ts`、`HomePage.test.ts` 各补对应用例；新增 `SaveManager.test.ts` 覆盖应用级打开、
  当前存档优先选择与重命名接线。
  🔴 两条易假绿的写法已写进 `src/ui/AGENTS.md`：Esc 必须从 `document.body` 冒泡派发，
  ChatFlow 替身要用 `vi.waitFor` 等挂上（否则 `chatFlowRef` 为 null，判据照样「通过」）。
  🔴 另有一条 lint 坑：这份测试文件里替身组件超过一个就踩 `vue/one-component-per-file`
  （`--max-warnings 0` 直接挂闸门），具名替身改用裸对象即可 —— VTU 对 `stubs` 里的对象走
  同一条 custom-implementation 分支，与 `defineComponent` 包一遍运行期无差别。

### 2026-09-12 设置页返回误入游戏修复｜已实施（首页路径真机验证通过）

- **现象**：会话里曾进入过存档时，从首页打开设置再点击返回会错误进入游戏；若对应存档已删除，
  随后还会提示 `Save <id> not found after timeline restore`。
- **根因**：设置页返回按钮用仍保留的 `ui.activeSaveId` 猜测来路，而该字段只表达最近的存档导航目标，
  离开游戏回到首页后不会自动清空，不能代表设置页的真实来源。
- **修复**：返回按钮改用 `ui.back('home')` 弹出 `viewHistory`，按真实页面来路返回；历史栈为空时才
  回落首页。新增源码级回归测试，禁止重新引入按 `activeSaveId` 猜来源的分支。

验证：2026-09-12 实测“首页 → 设置 → 返回”正确回到首页且控制台无存档加载错误；`npm run gates`
全绿（385 个测试文件、9,514 项通过、8 项跳过），中文编码三判据通过。

### 2026-09-12 物品/技能展示共用组件｜已实施（真机未验）

NPC 角色面板（`CharacterListPanel.vue`，游戏页「角色」弹窗）与通栏档案（`CharacterViewerModal.vue`）
的装备/技能/背包，和玩家背包面板（`ItemsPanel.vue`）是**各写一套**渲染，NPC 那两套都是简化版，
显示与主角不一致：技能卡**完全没有品质显示**、三块都没有「战斗修正」（modifiers/automata 中文
摘要）、effects 未归一化（数组形态会吐出 `"0" "1"` 数字键）。数据结构上主角与 NPC 等价
（都是 `InventoryItem[]` / `Skill[]`），故抽共用组件。

- **纯逻辑** `src/ui/lib/item-view.ts`：`PanelEntry` 判别联合 + `qualityOf`/`qualityRank`/
  `facetOf`/`listExtra`/`typeLabel`/`detailExtra`/`entryEffects`/`entryCombatLines`/
  `entryRawCombatJson`（品质判定走引擎唯一真源 `inferQualityFromStats`，不再各写一份）。
- **共用组件** `src/ui/components/game/ItemDetailBody.vue`：品质头 + 效果（归一化）+ 战斗修正 +
  描述 + 原始数据折叠（从 `ItemsPanel` 抽出，含样式）；纯展示，动作（丢弃/删除/重铸）仍由宿主提供。
- `ItemsPanel.vue` 详情正文改用共用件；**`CharacterListPanel.vue`（NPC 角色面板）与
  `CharacterViewerModal.vue` 的装备/技能/背包三 tab** 均改用共用件；`CharacterListPanel` 的
  旧「查看原始数据」tab 级区块删除（并入 `ItemDetailBody` 的逐条目原始数据折叠）；
  `character-viewer.itemQuality` 收敛为 `item-view.qualityOf` 的薄包装。

验证：`npm run gates` 全绿（389 文件 / 9,561 通过 / 8 跳过）；新增 `item-view.test.ts` +
`CharacterListPanel` / `CharacterViewerModal` 技能页「品质/战斗修正/归一化」回归测试。
真机 UI 走查待做。

### 2026-09-12 本轮角色计划（castPlan）｜已实施（真机未验）

补 ADR-35 主线细化层的一条断链：`plot_pre_check` 的本轮选角意图过去在 story 之后就丢了
（dispatcher 只看得到「已揭示+已提交」的旧节点表层，char_gen 只认旧节点 `involvedNpcs` 精确同名）。
设计全文见 [本轮角色计划设计](planning/2026-09-12-plot-cast-plan-design.md)（ADR-35 §3.4 的增量）。

- **pre_check 多透漏**：输出新增可选 `castPlan`（`ref`/`role`/`behavior`/`surface`/`nameConstraint`/
  `secret`）+ 工作流「选角盘点」一步 + 自检项。`secret`（幕后真相）**只进结构化，永不外发**。
- **dispatcher 完整复述**：新增 `{{PLOT_CAST_PLAN}}` 占位符（同轮 ephemeral，进 turn_context）；
  正文真出现的计划角色，`char_gen_request` 必须沿用 `ref` 并完整复述身份/行为/命名约束，不得改写。
- **Code 兜底直注 char_gen**：`buildCharGenPlotInjection` 扩展 —— 按 `ref` 命中即注入
  role/behavior/nameConstraint（不赌 dispatcher 转述质量）；与 §3.4 历史节点投影互补。
- **命名约束是「名字即线索」的明确窄口**（设计 §1.1）：`{mode:'full'|'segment'}`，仅在名字本身是
  线索（如家族共享姓氏）时给；默认仍由 `random_name_seed` 生成。优先级：castPlan 约束 > 描述性
  称呼→生成 > 默认随机。story 导演块同注入，保证正文用同一称呼。
- **不持久化**：plan 是计划不是事实，同轮 ephemeral，不写 `worldFlags`。
- 落点：`plot-threads.ts`（类型 + parse/project/find/format 纯函数）、`plot-engine.ts`（PreCheckResult）、
  `types.ts`（AgentContext）、`placeholder-registry.ts` + `placeholder-catalog.ts`、
  `prompt-session-assembler.ts`（ephemeral 正则）、`game-pipeline.ts`（注入编排）、两仓
  `agent-config.json`（三条提示词 + dispatcher 模板占位符）。

验证：`npm run gates` 全绿（388 文件 / 9,547 通过 / 8 跳过）；`plot-cast-plan.test.ts` 13 条；
私仓 `agent-config.json` 编码三判据通过。真实 LLM 回合验证留待真机。

> 📌 已知取舍：无 `ref` 的角色 Code 无法按名兜底（behavior 仅靠 dispatcher best-effort）；
> `nameConstraint.mode=segment` 时 `ref` 是引用键而非最终名（不做 ref→真名持久映射）；
> 名字约束角色若参战，宜用 `mode=full` 且 `ref` 即最终名（战斗名单按 characterName 精确匹配）。

### 2026-09-12 调试面板长文可查｜已实施（真机未验）

`DebugPanel.vue` 此前对请求消息（`m.content`，500 字）、响应（`rawResponse`，1000 字）、
思维链（`reasoning`，2000 字）、工具调用参数/结果（各 1200 字）用 `truncate()` 截断显示。
数据层本就完整（`buildDebugEntry` 原样存 `content`/`reasoning`），只是视图砍了 —— 排查时
看不到完整提示词/思维链。

- 删除 `truncate()` 及其全部调用点，四类内容全文渲染。
- 滚动容器从 `200~220px` 放宽到 `60vh`（`.debug-half pre` / `.debug-reasoning-pre` /
  `.debug-provider-rounds`，并给 `.debug-tool-call pre` 补上 `60vh` + `overflow:auto`），
  长文可完整滑动查看。

验证：`DebugPanel.*.test.ts` 21 条通过；`npm run gates` 全绿（387 文件 / 9,534 通过 / 8 跳过）。

### 2026-09-12 char_gen 命名约束｜已实施（真机未验）

正文未给真名时，`request_dispatcher` 会把「神秘女子」「守卫」「摊主」这类**描述性称呼**填进
`<char_gen_request characterName>`；char_gen 的「正文角色名非空则沿用」条款把它**当成真名**，
于是从不调用 `random_name_seed` 取名。名字是逻辑主键（数据字段规范铁律①），落库后改不了，
描述性称呼就被永久锁成角色名。

- **char_gen 提示词**（两仓 `agent-config.json`）：命名规则节新增「描述性称呼不是真名」硬规则 +
  自检条款③改写 —— 仅 `类型=enemy` 的战斗单位（敌方/怪物/召唤物）沿用称呼作名字（**战斗名单
  按名匹配，改名会让敌人进不了战斗**）；其余（npc/ally/未知）一律视为未指定，必须
  `random_name_seed` 生成真名。
- **dispatcher 提示词**：战斗参战方新角色**必须标 `characterType`**（敌 `enemy` / 己 `ally`），
  `characterName` 原样填称呼/物种名，保证阵营名单匹配。
- **引擎注入措辞**（`char-gen-agent.ts:181`）：与提示词口径对齐，避免「提示词教生成、注入行教沿用」。

验证：`char-gen-agent.test.ts` 90 条全绿；`tsc --noEmit` 通过；两仓 `agent-config.json`
编码三判据（U+FFFD 0 / 控制字符 0 / JSON 可解析）通过。真实 LLM 回合验证留待真机。

> 📌 关联未落地项：主人此前讨论的「让 `plot_pre_check` 约束本轮 char_gen 行为」**未实现**。
> 现有只有 ADR-35 §3.4 的 `buildCharGenPlotInjection`（按 `involvedNpcs` 命中的**已提交**节点做
> 行为投影），既不覆盖本轮 pre 新声明、也不管名字。本次只修命名。

### 2026-09-11 剧情编剧化 + 角色在场判定｜已实施（真机未验）

两个真机诊断（`fated-poem-debug-b9e71606-*`）驱动的引擎改动：

**A. 剧情预检从「触发检查员」升为「编剧」（ADR-35 修订）**

- 诊断：`worldFlags.plotThreads` 恒 null、十轮 `threadDeclarations` 全空。根因两条：闸门
  `activeEventCount>0 || insideWindow → blank_period` 把细化层整月关死；提示词只让它判触发、
  明令禁具体情节 → 没人设计剧情，正文只能即兴（真相/回收无人规划）。
- **闸门只留硬保险**（`plot-threads.ts`）：非主线模式 / 无大纲锚 / 战斗进行中三因关门，其余一律
  放行；窗口距离仅作调试展示。删掉概率分带 / 回合冷却 / `roll_failed` / `blank_period`。
- **账本加 3 栏**：`PlotThreadNode`/`PlotThreadDeclaration` 补 `truth`（谜底）、`payoffPlan`
  （回收计划）、`revealLevel`（`seed/partial/full` = 埋/半揭/全揭），reducer 透传、老档兼容
  （可选字段）。
- **pre/post 富块加宽**（`agent-templates.formatPlotThreadsBlock`）：`<主线事件线>` 每条补
  谜底 / 回收计划，状态行缀揭晓程度。🔴 不动 delta 的轻量 `plot` scope（那面与其他 Agent
  共享，加 motive/truth 会漏给 story）。
- **提示词改写**（`public/data/defaults/agent-config.json` + 私有内容包同名文件）：角色改「编剧」；
  新增**第 0 步场合判断**（`sceneMode`/`suitableForPlot`/`sceneNote`：关系亲密/日常/自主行动/
  主线推进/战斗/过渡）；新增硬规则（埋必配收 · 不许只埋不收 · 一轮最多埋 1 收 2 · 埋收隔开 ·
  贴窗口收 · 真相不外泄）；`directive` 放宽为「给落点但不给真相」；输出 schema 补字段。

**B. 角色离场/入场判定（present）**

- 诊断：玩家从港口街走到城北浅林（跨场景），秋尔/诺恩/摊主仍 `present=true`；调度器看不到
  present，且 present=false 的角色被**整批滤出** npc zone → 名册不完整（回来的老角色会被当
  新人重生成）。
- **快照结构**（`context-visibility.ts`）：npc zone 改收**全量**角色；过滤下移到**场景面**
  （NARRATIVE/SUMMARY 仍按 present 过滤，保留 2026-08-08 语义）；**名册面**（KEYS 表）加
  `Present` 列（在场/离场/—），FULL 面随之收全量。
- **调度器提示词**：在场判定从「正文出现的人物」改为**遍历全表**，位置与主角不同场景者
  （哪怕本轮没出场）标 `present=false`。

验证：`npm run gates` 全绿（387 文件 / **9,534 通过 / 8 跳过**）。编码三判据（U+FFFD 0 / ctrl 0 /
JSON 可解析）两仓 agent-config 均过。

延后：`char_gen` 新角色 `present` 仍默认 true（需动召唤链 marker）；post_check「计划该收未收 →
顺延」；时间线显示揭晓程度 / 回收计划。

### 2026-09-11 剧情时间线视图｜已实施（真机走查未做）

把「剧情」面板从纯竖向列表升级出一张**可按天缩放的连线图**（主人要求）：**横轴 = 游戏时间（天）**。

- **x = 游戏时间**：`x = startX + (day - minDay) * pxPerDay`，每天占 `pxPerDay` 像素；大纲关键事件
  取 `timeWindow.start` 年-月 → 该月首日，事件线节点取 `seededAt`。🔴 depth 0 章节容器不落节点。
  无 `timeWindow` 的节点进最左「未定时间」竖条。
- **顶部章节跨度条**：章节按其关键事件的时间跨度横跨一段、**章节名居中**；重叠的章节自动分多行。
- **ComfyUI 式连线**：章节条 → 关键事件（从条底扇出）、父事件 → 子事件、事件线伏笔/回收
  （`foreshadows`/`payoffs`），全部贝塞尔曲线。🔴 首轮真机走查修正：初版把 depth-0 章节当
  普通节点（它没有 `timeWindow`）而炸成一团，且错砍了结构连线 —— 现章节只作跨度条、连线保留。
- **时间缩放标尺**：控件（− / 滑块 / ＋）横向放大缩小时间跨度，刻度密度随缩放自动选（日 / 月 / 年）。
- **定位到现在**：一键把「现在」游标滚到视口中央（进面板自动定位一次）。
- **防剧透**：蒙版节点零字段进 DOM、隐藏端点的边整条不画；剧透模式逐条点击揭示（会话内存态）。
- **节点卡面**：事件名 + **一行摘要**（大纲 = `description`、事件线 = `gist`）+ 状态徽章；
  节点放大到 `220×76`、字号提一档；章节条改成**低调的下划线规则**（不再实心大条压顶）；
  画布给 `min-height` 撑满面板。悬停 tooltip 显示摘要全文。
- **落地**：纯布局函数 `src/ui/components/game/plot-timeline.ts`；组件 `PlotTimeline.vue`；
  `PlotPanel` 加「时间线 / 列表」切换（**默认时间线，旧章节手风琴 + 事件线竖向列表保留**）；
  剧情弹窗 `size` `lg → xxl`（`min(94vw, 1600px)`）。**零新依赖**（纯 SVG + CSS）。
  设计注记已回写 `docs/planning/2026-09-07-mainline-refinement-layer-design.md` §4.2。

验证：`npm run gates` 全绿（**387 个测试文件、9,537 项通过 / 8 项跳过**）；`build:engine` 含声明产物通过。

### 2026-09-11 修复批②｜技能品质链路 / `<buffs>` 描述泄漏（真机 debug）

真机导出（`fated-poem-debug-655aa8ec-*`）三个问题：

- **`<buffs>` 块整块丢失 + JSON 泄漏进 description**：item_gen 输出
  `<buffs>{...状态效果 JSON...}</buffs>`，但 `stripKnownChildBlocks` 只剥
  `effect/script/modifiers/automaton`、**没剥 `<buffs>`**；且三处
  `validateAndCollectCombatEffects(x, mods, undefined)` 的 buffs 参数永远 `undefined` —— 于是
  `Skill.buffs` / `InventoryItem.buffs` 恒空，JSON 正文再经 `stripInnerTags` 落进 `description`
  （灼热射线 / 钢锋长剑 描述尾部粘着 `{"name":"灼烧",…}`）。修：剥离补 `<buffs>`/`<buff>`；
  新增 `parseBuffsXML` 按行解析（交 `validateItemOutput` 校验，坏 buff 丢弃不中断）+ 三处调用点接入。
- **技能品质一律显示「史诗」**：`ItemsPanel.qualityOf` 对技能硬编码 `return '史诗'`（注释自述是为消除
  「列表灰点 / 详情史诗」的不一致 —— 把两边都改成了错的）。真根因是品质在整条链上无处可存：
  捏人预设的自定义技能有 `rarity`（开局提示渲染成「优良 / 稀有 / 普通」），但开局 `skills: []`
  按设计不落库、交 item_gen 生成，而 `<skill>` 格式没有 quality 字段、`Skill` 类型也没有 rarity。
  修：`Skill.rarity` + `<skill quality="…">`（parser 读 + JSON 兜底收）+ `assembleCharacterState`
  经 `normalizeRarity` 归一透传 + UI 改读 `skill.rarity`（缺省回落「普通」，不再编造）；
  两份 agent-config（公开占位 + 私有包）的 item_gen `<skill>` 格式补 `quality`，并指示开局初始技能
  照 dispatcher 请求里标明的品质原样填。
  > ⚠️ 首轮真机验收发现**两处漏网（与 2026-08-12 skillPower 完全同款）**：开局初始技能走的是
  > **item_gen 独立链**、不经 `assembleCharacterState` —— `buildItemGenPatches` 的 `add_skill` patch
  > 与 `state-manager.applyAddSkill` 的新技能字段白名单**都没收 `rarity`**，于是 AI 明明输出了
  > `quality="优良/稀有/普通"` 却落库即丢、技能全变「普通」。两处已补齐（归一化在 `applyAddSkill`，
  > 同 `applyAddItem` 的 `rarity`）。
- **火球术伤害核对**：`关联属性×10×层级系数 + 技能威力 + 武器攻击力`，火球术 = `8×10×2.8 + 400 + 75 = 699`
  （减免前）—— 数字本身正确；但技能的 on-hit 效果（法力燃烧 / 灼烧 DOT）战斗中不生效、且 `资源`
  modifier 编译方向反，**另记 [`docs/known-issue.md`](known-issue.md)**（涉战斗语义设计，暂不修）。

验证：受影响测试全绿；两处 `agent-config.json` 编码三判据（U+FFFD 0 / 控制字符 0 / JSON 可解析）通过。

### 2026-09-11 修复批｜开局注入 / 预设条目与大纲 / 端点悬空回落

- **item_gen 重铸占位符泄漏**：独立链 `itemLocalParams` 未提供 `{{REWRITE_TARGET}}`/`{{REWRITE_REASON}}`，
  模板占位符被解析器**原样保留**、字面量泄漏进提示词（模型被迫自问「这是不是重铸模式」）。
  补空串修复（模板注释写明「空 = 普通新增模式」）+ 回归测试。
- **捏人预设条目 CRUD**：`PresetManager` 新增条目增 / 删 / 改序（↑↓）/ 复制（副本插正下方）。
  纯逻辑剥到 `src/ui/lib/preset-entries.ts`（按 `injection_order` 取生效顺序、每次改动后按位置
  重编号，保证「界面顺序 = 生效顺序」）+ 单测；删除走二次确认。
- **开局收尾**：`buildOpeningPrompt` 结尾改回复述 + 续写指令
  （「首轮叙事请以『开局剧情』…先将这段开场重新演绎…再自然续写」）；`isNaturalOpeningSkillEnd`
  同步新增边界（旧自然语言边界保留，兼容旧档）。
- **捏人预设保存剧情大纲**：`CreatePreset` 新增 `plotOutline` / `plotOutlineChapters`，
  预设保存 / 读取往返（旧预设缺这两字段 → 保持当前大纲不动）；`CreateStepPlot` 在无大纲时
  也显示「导入大纲」（隐藏 file input 移出条件分支，否则无大纲时点不到）。
- **F10 端点悬空回落**：`getEndpointForAgent` 按绑定**来源**分档 —— 用户覆写层的悬空 id 维持
  fail-closed；**内容包默认层**塞的设备本地 pool id 换机必然悬空，改为回落默认端点 + 可见 warn
  （真机：item_gen 默认层绑了坏 id，dispatcher 发出的 8 条 `<item_gen_request>` 一条都没落库）。
  新增 `hasExplicitAgentModel`；私有内容仓 `agentDefaults.item_gen`/`plot_outline.model` 改空串。

验证：`npm run gates` 全绿（**385 个测试文件、9,513 项通过 / 8 项跳过**）。

### 主线细化层 v1（ADR-35）｜已实施（2026-09-09，真机待验证）

在剧情事件窗口之间的空白期，`plot_pre_check` 按 Code 节奏闸门现编「主线细化节点」，把宏观主线
落地为带动机的 NPC 行动；节点带 `foreshadows`/`payoffs` 伏笔引用自动连成事件线，
`plot_post_check` 在正文落定后结算（resolved/dissolved）并单向置揭示。设计与收口参数见
[设计文档](planning/2026-09-07-mainline-refinement-layer-design.md) §11；
实施方案与逐项验收记录见[实施计划](planning/2026-09-07-mainline-refinement-layer-implementation-plan.md) §6。

- **领域逻辑**：新增 `src/core/plot/plot-threads.ts`（纯函数：闸门 `evaluatePlotThreadGate`、
  declarations/updates/revealed 三 reducer、边推导、快照与表层投影、char_gen 实体化投影 A/B）。
  确定性随机经 `createEjsRng` 专用 salt，同一未完成回合重试不重掷；`Math.random`/时钟/DB 全禁。
- **存储**：`worldFlags.plotThreads`（照 ADR-32/33 事实态先例：零新 Dexie 表、按节点名寻址、
  永不随 packStamp 清空、随档/备份/快照往返）。写入口 `commitPlotThreadTurn`（per-save 锁内
  重读窄写 + `lastCommittedTurn` 幂等），成功回合在 `advanceTurn` 之前收口。
- **管线**：`plot-engine` 解析可选新字段（旧 JSON 兼容）；game-pipeline 求闸门 → 接受声明 →
  导演块（只给可演绎行动与场景融合要求）→ post 暂存 → 成功收口；char_gen 请求按
  §3.4 时点分流注入（未出现角色给全量行为化 / 已出现只给表层，motive 不进档案）。
- **上下文**：plot 投影并入节点快照并**显式清空**；新增 ephemeral 占位符
  `PLOT_THREAD_TURN`（pre/post 的闸门与同轮声明）与 `PLOT_THREAD_SURFACE`
  （dispatcher 表层投影）；pre/post 富块追加事件线快照。
- **内容**：公开占位集与私有内容仓的 plot_pre/post systemPrompt + 模板同步
  （编码三判据通过），私有仓 pack **2.7.0** 构建成功；`agent流程测试/要求.md` 追加细化测试要求。
  ⚠ 真实 LLM 回合验证留待真机。
- **UI**：`PlotThreadsPanel.vue`（剧情面板内带文字入口、按主线锚分组、轻量方向连线）+
  防剧透判定 `plot-thread-view.ts`（蒙版/组名/边/引用行四重遮蔽）+ 调试区块
  `plot-thread-debug.ts`（闸门预览直接调生产函数）。组件测试抓出并修复一处真实防剧透漏洞
  （已揭示节点详情里的「埋向/回收」引用隐藏端点）。⚠ 真机浏览器走查未做。

验证：`npm run gates` 全绿（**383 个测试文件、9,484 项通过、8 项跳过**）；新增 focused 覆盖：
领域逻辑 28 条、写入口并发/幂等 4 条、解析/投影/assembler 12 条、UI 组件 17 条、
单档往返 1 条、快照恢复 2 条。未调用付费 provider，真机游玩与 provider usage 数据留待验证。

### 剩余四项可靠性修复｜已实施（2026-09-05）

- EFFECT-01：效果订阅按权威角色集合对账，删除失效 owner、刷新脚本，离页/切档/删档拆线。
- STATE-01：保留 AI best-effort 语义，新增领域命令事务入口；制作、战斗、生成/重铸整批提交，失败不显示成功结果。FP 结算复用真实账务入口并与命令同事务。
- A11Y-01：共享弹窗补齐语义、焦点陷阱与归还，支持嵌套；通知可被读屏宣布，难度/背景/存档选择有键盘入口。
- DEV-01：删除双平台按端口强杀循环；端口冲突安全退出。Windows 实测两个占用端口的测试监听均保留。

PR #130 复核补修：制作工具暂存消耗与奖励，和产物一次提交；EXP 使用角色真源且奖励不重复，保留普通对话回退结算；焦点环排除隐藏祖先下的控件。

验收与独立 PR 复核记录见 [剩余四项可靠性修复](reviews/2026-09-05-remaining-reliability.md)。

### 首轮游玩可靠性｜已实施（2026-09-05，本机闸门通过，首次运行界面已走查）

- ONB-01：创角前检查内容目录、对话 API / 模型 / Agent 绑定并提供设置入口；沿用默认端点解析，保留演示内容、可选能力与免密钥本地服务，不自动发请求。
- DATA-01：并发创角共用一次提交；新增引擎 `createJourney`，五张旅程表同一事务落库，失败不留半档，界面显示错误并允许重试。
- LIFE-01：存档全量读取后按世代提交，过期加载与回读不覆盖新会话；离页使加载失效，游戏页及图像/外貌投影拒绝过期结果。
- LIFE-02：Stop 后等后台写入与回读完整收尾再解锁输入，管线入口拒绝重叠运行；已销毁管线不再更新后来页面。

`npm run gates` 通过；2026-09-05 实测 370 个测试文件，9,398 项通过、8 项跳过。首次运行缺 API 阻断与设置跳转已在浏览器验证，新界面默认视口与 480×800 走查通过；未调用付费 provider，未做长时间游玩验收。范围与回归证据见 [首轮可靠性验收](reviews/2026-09-05-first-session-reliability.md)。

2026-09-05 独立 Astra PR 复核补修：开场认领按原存档事务归还，保留已落库正文；延迟记忆写回校验会话归属；同档重挂载等待跨管线收尾屏障。三条独立复现已通过，复核无新增问题；完整闸门重跑 370 个测试文件、9,403 项通过、8 项跳过。

### 综合代码审查修复批 C 组 + 安全小组｜已实施（2026-09-05，`npm run gates` 全绿）

按 2026-09-04 风险聚焦代码审查（baseline `0cad0b9`）与 `Coding_Agent_Fix_References`
修复简报推进 7 条修复，合并为一批合入：

- **F07** 状态效果时间分区不变式：小时型效果每次推进直接 `Math.floor(minutes/60)`，
  两段 30 分钟永远凑不成 1 小时 → 引入 `StatusEffect.carryMinutes` 整数累积，满整小时才扣
  `remainingTime`；刷新拉长时长时余量归零（新窗口起点）；旧档缺省按 0 处理不凭空延长。
  回归钉死 60 / 30+30 / 10×6 分区不变式与中间态。
- **F08** 地图收益可恢复（known-issue 第 2 条闭环）：`incomeDue` 折叠成持久借据
  （`worldFlags.mapIncome`，零新 Dexie 表、随 FullBackup），与地图事实态同一次 profile 落库；
  `settlePendingMapIncome()` 以「给钱 + 标记 applied」同一 IDB 事务原子消费，崩溃重放恰一次。
  历史损失不回溯补偿，如实记入 known-issue。
- **F09** 嵌入向量溯源与安全召回：新增 `EmbeddingMetadata`（端点身份+模型+维度+预处理版本
  归一化指纹，不含凭据）随向量存储；召回四桶分类，只对兼容向量算余弦，坏行跳过不毒化整库；
  无指纹 legacy 记录走重要性/recency 兜底。存量向量停止语义排名直到显式重嵌入。
- **F10** 显式 API 端点绑定 fail-closed：新增纯解析器 `endpoint-resolver.ts` 统一主 DAG
  / 侧链 / 标题大纲路径，区分「未设置走默认」与「显式绑定失效报错」，杜绝 `find || apiPool[0]`
  静默改道；主 Agent 失效停轮 + toast，可选侧链按既有策略跳过（绝不换 provider）。
- **F11** 代理目的地策略：IPv6 字面量归一化后比对 SSRF 黑名单（补 IPv4-mapped 条目）；
  `redirect:'manual'` + 3xx 显式拒绝，不跟随绕过策略。
- **F13** 内容写原子性：边读边限 10 MiB（413）、JSON 校验（400）、临时文件 + 原子 rename，
  失败保留旧版本。
- **F15** 美化规则同 ID 用户优先：`mergeRules` / `useBeautify` 改为原位整条替换
  （保槽位顺序），locked 受保护不可替，重复 ID 后到覆盖，输入不被就地修改。

验证：新增回归覆盖以上各条（state-manager.map-income / endpoint-resolver 独立测试文件 +
各模块扩展）。完整 `npm run gates` 通过：**367 个测试文件、9,380 项通过与 8 项跳过**，
typecheck（引擎/Vue/工具）×3 + build + format + lint + knip 棘轮（140 基线无新增）全绿；
F08 并发审查（锁序/事务重放/陈档覆写）确认无死锁与丢更新。

### 游玩中玩家人设编辑｜已实施（2026-08-30，UI 真机走查通过）

主角状态栏新增“编辑人设”入口，仅编辑当前存档角色表中的 `personality`、
`appearance`、`background` 三个正式字段。保存由 StateManager 命名方法在 per-save 写锁内重读唯一
主角并窄字段落库，不伪装成世界内 `update_character` 事件；成功后由既有 `CHARACTER_STATE`
Delta 从下一次行动起注入，不改写旧消息、记忆或开场。设计明确叙事外貌与图像九槽外貌分离，
编辑器明确警告提示词变化可能降低缓存命中并产生额外模型费用；不新增数据库迁移、依赖或内容包
改动，也不提升内容包版本。UI 走查覆盖保存、复开持久化、768×900 和 480×800；聚焦 6 个测试
文件 73 项通过，生成组装验证下一次 Story 请求只追加三字段 Delta；完整 `npm run gates` 通过，
包含 365 个测试文件、9,293 项通过与 8 项跳过。为避免测试产生真实模型费用，未调用付费 provider。
详见
[`planning/2026-08-30-player-persona-editing-design.md`](planning/2026-08-30-player-persona-editing-design.md)。

### 创角开场提示词沉浸化｜已实施（2026-08-30，自动验收通过）

将首轮 user 消息从「创角完成 / 初始数据 / 分节标题 / 执行指令」改为连续的自然叙述交接：
剧情、时间、钱财、随身物品与人物特征仍保留为既定事实，但不再以游戏面板式标题和 `G` 缩写播报；
开场与角色状态投影统一以角色姓名作第三人称指代，公开默认提示词及真实内容包的 Story / 制作叙事
指令也同步改为第三人称有限视角，避免首轮后又被提示词拉回第二人称。收尾改为世界内的叙事交接，
不再出现执行指令。开场消息彻底移除起源印记名称、通用苏醒描述与强制显现指令，所选
`system_core` 只通过原有世界书通道注入，由各核心条目自行决定人格与出场方式。聚焦回归覆盖
无选择、装备、钱财、技能声明提取、旧命定核心池和 `system_core` 世界书条目两条选择路径。

### 综合应用审查首批闭环｜已实施（2026-08-29，渲染走查通过）

完成 2026-08-29 综合应用审查中 CRIT-01、SEC-01、TOOL-01、MODE-01 与 ONB-02 的修复，并按产品裁定撤销 BUILD-01、GOV-01 与 TRUST-02；CRIT-02 继续维持此前的撤销结论。

- 删除剧情触发路径中的宿主域 JavaScript 求值器；`triggerCondition` 统一作为自然语言条件交由 `plot_pre_check` Agent 判断，备份恢复后的恶意形式文本也不会执行。
- 整库备份不再导出 `settings` 或 `apiEndpoints`，导入旧版备份时同样忽略这两类凭据数据并保留设备本地配置；设置页与首页备份入口同步披露范围。
- 声明 Node.js 依赖兼容下限 20.19.0 与 npm 10.9.3，并以 `.nvmrc` 固定仍受上游支持的 Node 22.23.2；创建流程始终持久化难度模式与命运点。
- 创角基础信息步骤只有在基础属性点与升级额外属性点全部分配后才允许继续；确认页与最终建档边界重复校验，晚加载未分配的旧预设会返回基础属性页。渲染走查覆盖 0/25、24/25、25/25 以及升级额外点四种状态。
- 6 个聚焦测试文件共 416 项通过；完整 `npm run gates` 通过，包含 361 个测试文件、9,273 项通过与 8 项跳过；所有变更文本的 U+FFFD 与非法控制字符计数均为 0。

### 时间线恢复深模块｜已实施（2026-08-27，真机待验证）

将 `game-store.ts` 原有三份快照恢复编排收进私有 `restoreTimeline()`，由
`rollbackOneTurn()`、`restoreToSnapshot()`、`restartCombat()` 共用。`StateManager` 继续作为
Dexie 权威恢复边界；store 在事务成功后一次性回读完整存档投影，清除旧分支运行态，失效 prompt
session，并以恢复后的角色集合重接效果系统。

- 三个公开 action 统一返回 `rejected` / `restored` / `projection-failed`；调用面能区分恢复前拒绝与
  「权威状态已恢复、但 UI 投影失败」。后一状态会隔离当前会话、提示玩家并回到首页，避免继续操作
  旧分支内存态。
- 恢复锁复用 `isGenerating`，普通回合与战斗中的恢复请求在接触数据库前拒绝；重开战斗先验证
  pre-combat 快照与重触发句柄，再丢弃当前战斗。
- 全量投影覆盖 save、角色、消息、记忆、剧情事件、大纲与 profile，同时清除输入草稿、选项、
  Agent 活动、EJS 诊断、弹窗和战斗瞬态；主题、侧栏与全屏等布局偏好保持不变。
- 回归测试覆盖三态、事务成功后投影失败、旧分支瞬态清理、效果 owner 替换、恢复期间切换存档、
  缺失 pre-combat 快照及重触发失败。聚焦测试与 `npm run gates` 全部通过；未做真机游玩恢复走查。

### DebugPanel 最近 10 回合完整调用历史｜ ✅ 已实施，真机通过（2026-08-25）

修复 debug 导出只剩当前回合、同名 `char_gen` / `item_gen` 侧链互相覆盖的问题：每次 Agent 调用改以回合活动 ID + Agent + 序号组成 `invocationId`，Dexie v24 新增 `debugTurns` 按存档持久化并原子淘汰到最近 10 回合，删存档时级联删除且不进入日常 FullBackup。`chatWithTools` 额外保留每轮真实 provider usage，主 DAG 的 Delta revision / 重基线原因也贯通到面板与 JSON。DebugPanel 可切换 10 回合查看，汇总纳入 `memory_recall`；导出新增 `agentHistory`，同时保留最新回合 `agentLog` 兼容旧分析脚本。

PR 审查补强：失败回调现在携带完整 `AgentResult`，不会再用空响应与零 usage 覆盖已计费调用；Embedding 召回和记忆向量化均记录请求、模型、耗时及 provider token usage，其中向量响应只导出维度与 usage 摘要、不落整段向量。`debugTurns` 写入纳入 `withSaveWriteLock`，回合选择器补可访问名称并统一使用主题间距 token。

### 重铸系统：单条目物品/技能/装备主动重写｜ ✅ 已实施（2026-08-24）

主人需求：玩家主动重新生成角色的物品/技能（给定已知条目 + 可选用户描述做 debug 线索，如「火球术伤害不对，应该 400 能量伤害却只有 200 物理伤害」）。三处既有疑点一并查证/修复：**NPC 角色面板（CharacterListPanel）确实缺背包 tab**（CharacterViewerModal 有）、**查看脚本是旧版**（只取第一个条目的 scripts，主角 ItemsPanel 是新版 scripts + modifiers/automata JSON）、CharacterViewerModal 完全没有脚本查看。

**「替换」做在 item_gen 输出范式里（主人裁定：方便维护，只加一个范式）**，不是代码层 remove+add 硬替换：

- `agent-config.json` item_gen systemPrompt 新增**重铸模式**工作机制（<重铸目标> 区块非空时只重写那一条，条目带 `replace="目标条目名"` 属性声明替换）+ 输出范式三个条目（skill/equip/item）各加可选 `replace` 属性；template 新增 `<重铸目标>{{REWRITE_TARGET}}</重铸目标>` / `<重铸原因>{{REWRITE_REASON}}</重铸原因>` 区块（占位符经 localParams 注入，同 ITEM_REQUEST 机制；placeholder-registry 的兜底 template 同步）。
- `ItemGenOutput` 三元素各加 `replace?: string`；`parseSkillsXML`/`parseEquipmentXML`/`parseInventoryXML` + JSON 兜底各读 replace（缺省 undefined，**普通新增链路零影响**）。
- 引擎 `item-gen-chain.ts` 新增 `rewriteLoadoutItem(request, deps)` 编排（输入 = 角色名 + 目标条目完整数据 + 玩家描述 → REWRITE_TARGET/REWRITE_REASON 注入 → item_gen → patch 落库）+ 纯函数 `buildRewritePatches`（**只认 `replace === 目标名` 的那一条**，remove 旧（按名 remove_skill/remove_item）+ add 新（照 buildItemGenPatches 透传全部战斗声明）**同一次 commitChatState 原子**；其余输出条目一律忽略——重铸是单条目手术）。调用执行体抽成 `callItemGenRaw`（独立链与重铸链共用，不复制 Agentic 调用）。
- 前端：`GamePipeline.rewriteLoadoutItem`（照 image_prompt 手动档先例 `ensureChainData()` 惰性装配 + 独立活动账本）→ game-store 注入缝 `setRewriteLoadoutImpl` + `rewriteLoadoutItem` action（GamePage 挂缝）。主角 ItemsPanel、NPC CharacterListPanel（装备/技能/背包）各条目加「重铸」按钮 + 描述输入；**CharacterListPanel 补背包 tab** + **查看脚本升级为新版**（modifiers/automata JSON + scripts）。

**存档安全**（主人最关心的）：零 id 变更（按名寻址）、remove+add 同一事务（中途失败不留下「删了旧的没加新的」）、失败不阻断（返回 ok:false + 人话 reason 给 UI toast）；玩家随时可用既有快照回退（每回合自动打快照）。重铸不新增任何 Dexie 表/迁移，旧档照常读。

**验证**：`npm run gates` 八道全绿（typecheck / typecheck:vue / typecheck:tools / build / format:check / lint / knip:ratchet 139 无新增 / test:run），全量 **358 文件 9248 tests 通过 + 8 skipped**（37.9s）；新增引擎测试（parse replace XML+JSON / buildRewritePatches 三态+错点+忽略多余 / 编排集成 mock）与前端组件测试（ItemsPanel.rewrite / CharacterListPanel.rewrite：背包 tab / 重铸按钮 / 描述透传 / 脚本升级）；编码校验 17 个改动文件全 0。**未做**：真机游玩验收（手动重铸一条技能看数值修正 + 快照回退兜底）。

### 任务系统完善 + 经验系统 v2 + 旧档经验归一化｜ ✅ 已实施（2026-08-24）

两波改造同批合入（任务 Agent A 提交后，经验 Agent B 卡在 typecheck 由主 agent 接手收尾）：
`npm run gates` 八道全绿，**356 文件 9223 tests 通过 + 8 skipped**，编码校验 35 个改动文件全 0。

**任务系统完善**：

- **reward 提示词**（`agent-config.json` vars_update systemPrompt，主人定稿措辞）：`任务 upsert 字段：priority(低/中/高) / progress / reward；reward 严格参照正文写的奖励，如没有明确说明就按任务等级编写奖励，通常为金钱。` —— AI 不再乱编奖励。
- **手动任务完成 / 删除**：`save-profile.ts` 新增 `persistQuestStatus` / `persistRemoveQuest` 两个命名写入口，照 P1-09 先例进 `withSaveWriteLock` 且**锁内重读一份新鲜 profile 只改目标任务字段**（不被提交级缓存那次整档 flush 盖掉、也不拿 UI 手里的陈旧整档回写抹掉提交结果）；QuestsPanel 加「标记完成」「删除」按钮。
- **任务分组排序**：新增纯函数 `getGroupedQuests` —— 进行中优先，已完成 / 失败分段沉底，段内按 priority 排；QuestsPanel 与 ScenePanel 复用它。

**经验系统 v2（LevelXpTable 累计经验表迁移）**：

- 新增 `src/core/character/exp-table.ts`（引擎纯函数，照参考脚本仓 `config/index.ts` 的 `LevelXpTable` + `services/experience.ts` 的 `processExperienceAndLevel`）：`LEVEL_XP_TABLE` 累计经验表（Lv1=120 … Lv20=185840 … Lv24=401840，Lv25='MAX'）、`resolveLevelUps` 升级循环、`resolveAscensionFlyup` 登神长阶放宽版（持要素/权能/法则/神位即飞升到层级起点 13/17/21/25，**硬性限制**：当前层级必须 = 目标层级-1，否则只升级不飞升）、`getRequiredXpForLevel` / `xpToNextNumber` / `getTierUpgradeConfig` / `applyExpFloor`。
- **战斗经验系数修错**：此前战斗 EXP 误用核心数值表的 `combatCoefficient`（2.0/2.8/4.0/…，那是**战斗伤害**系数）；现按世界书 [经验值获取规则] 查 `EXPERIENCE_COEFFICIENTS`（normal: 10/20/50/100/250/600）。修正后 coordinator.test A2-1 断言 40→500。
- **简单 / 普通模式**：`SaveProfile.experienceMode: 'normal' | 'easy'`（默认 `'normal'`），easy 系数 [20,36,76,130,260,500]；**生产经验不分档**；随时可切（DataSection 下拉，切档即时生效）。旧档 `?? 'normal'`。
- **数值源收敛**：char-gen-agent / resource-calc / tier-constants / combat-v3 coordinator 的等级经验逻辑统一委托 exp-table，消除重复源；`createDefaultCharacter.expToNext` 100 → 120（对齐累计表 Lv1 门槛）。
- **UI**：StatusOverview 经验条改逐级累计（current=totalExp / max=当前级门槛）、CreateStepBasic 经验档位下拉、DataSection 模式切换（`loadExperienceMode` 改静态 import `getSaveProfile` —— 修掉 DataSection 动态 import 竞态）。

**旧存档经验归一化（方案 A，幂等只提升，2026-08-24）**：

旧档 `totalExp` 是「层级内已积累」语义（Lv5 只存 2），新语义是「全程累计」；打开旧档会显示 `2/2400`。归一化三件：

- `exp-table.ts` 新增 `applyExpFloor`：`totalExp = max(totalExp, 升到当前等级的门槛)`、`expToNext` 重算当前级门槛 —— **纯幂等**，已符合新语义的档 `changed=false` 零落库（绝不破坏正常存档），Lv5 旧档自愈为 `1200/2400`。
- `database.ts` 新增 `normalizePlayerProgression`（只处理主角、有变化才写库），game-store 的 `loadSave` / `refreshFromDb` 与 state-manager 的 `applyPlayerProgression` 三处接入（打开存档即刻自愈 + 任何战斗/制作提交兜底）。
- 新档初始化（create-store / types）同步用累计表语义，清掉旧 expCap 残留。

**Agent B 遗留修复**（经验 Agent 卡死点）：exp-table.ts 缺 `AscensionLike` 类型、state-manager 的 `ATTRIBUTE_KEYS` import 冲突、950 行 keys 作用域（改 `touchedKeys`）、types.test / coordinator.test 断言更新、create-store 恢复 lazy 创建 SaveProfile、DataSection.test.ts 动态 import 竞态修复 + game-store mock、engine-imports 测试 KNOWN_MODULES 补 `@engine/save-profile`；删除误产物 `src/ui/components/home/ThaumicCircle.standalone.html`。

**验证**：`npm run gates` 八道全绿，全量 **356 文件 9223 tests 通过 + 8 skipped**（34.0s）；新增 exp-table.test（升级/登神/系数/applyExpFloor 45 条）、char-gen-agent.test、save-profile 手动完成删除、QuestsPanel/ScenePanel/DataSection/StatusOverview 断言。**未做**：真机游玩验收（旧档自愈显示、升级自动加点、登神飞升、简单模式经验手感）。

### Delta 会话 v1 真机 bug：快照回退/重开战斗未失效 prompt session 致旧分支正文残留｜ ✅ 已修复（2026-08-23）

主人在真机验收 delta 会话时发现：同一轮 roll 出不满意的分支后回退快照再重新 roll，新正文里残留上一分支的台词（22:44 分支幻说「天亮前到东门等我」，回退到 15:17 再 roll 的 22:50 分支里妲丽安复述「她只说了天亮前到东门等她」）。根因两层：

1. **回退不清 session**：`game-store.ts` 的 `rollbackOneTurn` / `restoreToSnapshot` / `restartCombat` 恢复快照只还原 Dexie 权威状态，但 delta session 的 transcript 是跨轮累积的**内存态**，仍躺着被回退掉那轮的 user/assistant —— 重新发送时 `preparePromptSession` 复用旧 transcript，把「上一分支」的正文当上下文喂给模型。T4 的清理只挂在 `GamePage.onUnmounted`（离开游戏页才清），回退不离开页面。
2. **NARRATIVE append cursor 恰好检测不到**：每轮投影在 `buildContext` 时构建（先于 `emitMessage`，不含本轮 user 消息），回退后重新 roll 的投影与上一轮记录的投影完全一致 → `diffNarrative` 判「无变化」→ 不触发 rebase。

**修复**：三个回退点成功恢复后调 `invalidatePromptSession(saveId)`（传 string = 清该存档全部 session），下一轮 `prepare` 发现 session 已删 → 走 `missing_session` 重基线，从当前权威状态完整重建，不留尾巴。补三个断言测试。

**验证**：`npm run gates` 八道全绿，**355 文件 9169 tests 通过 + 8 skipped**。

### LLM 组装层 Delta 会话 v1｜ ✅ 已实施，真机运营验收待执行（2026-08-23）

主 DAG 普通 chat/chatStream 接入 **delta session**：七个主 DAG Agent（memory_recall 聊天路径 / plot_pre_check / story / request_dispatcher / memory_summary / vars_update / plot_post_check）首轮沿用现有完整 prompt 渲染（首轮 user 消息保留「继续」触发 + code 固定增量协议说明 + 可选 `tailPrompt`），后续成功轮复用该 Agent 的实际 wire transcript，只追加一条 user 增量消息（`<context_delta>` + `<turn_context>` + 可选 `tailPrompt`）；目标是把多个 Agent 各自重复携带的动态后缀从每轮成本里拆掉，预热后主 DAG 每回合 `prompt_cache_miss_tokens` 控制在 30,000 以内（真机验收项）。

**范围**：默认主 DAG 普通 chat/chatStream；`memory_recall` embedding、toolsEnabled / `chatWithTools`、`combat_v3`、char/item/craft/image 侧链、手动 `regenerateAgent`（先 invalidate 旧 session 再走无状态完整请求）一律走原路径。不持久化 transcript（内存态随刷新冷建基线）、不引入 tokenizer、不建模型能力表、不新增用户可编辑模板。

**新增/改动**：

- 新增 `src/core/prompts/prompt-state-projection.ts`（读取型、幂等投影 + 纯 diff：封闭 scope 联合 14 个、`set/upsert/remove` + `rebase` 控制信号、按逻辑名字归一化 + 规范化内容深比较、固定排序字节稳定，序列化进 `<context_delta>`；无 I/O 无全局状态）。
- 新增 `src/core/prompts/prompt-session-assembler.ts`（深模块，独占 `(saveId, agentId)` 的 transcript / baselineSignature / revision / 投影 diff 起点，只开 `preparePromptSession` / `completePromptSession` / `invalidatePromptSession` 三入口；成功后才推进、handle 代际 + revision 双校验防过期回写、动态世界书每轮同一 EJS pass 至多求值一次、§8.3 预算公式不猜模型上限）。
- `agent-client.ts`：`ensureUserMessage` 提为模块级导出纯函数；`usage.prompt_tokens` 解析到 `AgentResult.promptTokens`（provider 不返回时 undefined 不猜）。`agent-templates.ts`：`buildEjsPassContext` / `reportEjsFallback` 提为导出。
- `agent-orchestrator.ts`：callAgent 接线（非流式成功 complete / error abort invalidate；流式只在 onComplete complete、onError + reject invalidate；provider retry 复用同一 prepared messages；`requestMessages` 记录实际 wire messages）；`AgentResult` 增 `promptSessionRevision` / `promptRebased` / `promptRebaseReason` 诊断字段。
- 配置面：`AgentConfig.tailPrompt?`（单一末尾指令，空白归一化 undefined）+ `ApiEndpoint.contextWindowTokens?`（可选主动重基线依据，只接受正整数）；`agent-settings` / `settings-store` / `api-key-migration` 三处 store 迁移，`AgentParamsCard.vue` 加 tailPrompt 文本框、`ApiSection.vue` 加 contextWindowTokens 数字字段。
- 生命周期清理：`GamePage.vue` `onUnmounted`（离开游戏页 = 存档切换/销毁的既有清理点）调 `game-pipeline.ts` 的 `invalidatePromptSessions()`（per-save 实例方法，只清本存档全部 session，不影响其他存档）。

**提交**：5 个（19535c9 → e116051，分支 `feat/prompt-delta-session`）：`test(prompt): pin baseline wire-message contract` → `feat(prompt): add read-only state projection diff` → `feat(prompt): add per-save per-agent prompt sessions` → `feat(prompt): wire main DAG chat/chatStream` → `feat(prompt): add minimal settings and lifecycle cleanup`。逐项偏差记录见 `docs/planning/2026-08-22-llm-assembly-delta-implementation-plan.md` §0。

**验证**：`npm run gates` 八道全绿（typecheck / typecheck:vue / typecheck:tools / build / format:check / lint / knip:ratchet / test:run），全量 **355 文件 9169 tests 通过 + 8 skipped**（31.5s）。**未做**：生产 usage 运营验收（两个预热回合 + 五个连续普通主线回合、主 DAG miss 合计 ≤ 30k）——留给仓库所有者。

### API 凭据级 RPM 限流（ADR-34）｜ ✅ 已实施并走查设置页（2026-08-21）

新增应用级 `ApiRpmLimiter`，按“归一化端点 + API Key”的 SHA-256 指纹共享配额桶；Chat（含重试与工具后续轮次）、Embedding、模型列表/连接测试与 NovelAI 出图的每次真实 HTTP 发送都先取得许可，ComfyUI 本地后端不纳入。默认无限制；达到上限后的下一批请求按 FIFO 排队，整 60 秒后自动续发，且网络超时只从实际放行后开始计算。

设置页新增全局 RPM 卡片，同一凭据被多个 API 池条目复用时合并成一行；空值表示无限制。策略住 Dexie v23 的 `apiRateLimitPolicies`，进入 FullBackup，凭据编辑时迁移已有策略、最后一个引用删除时清理孤儿。根组件新增非阻断等待弹窗，展示凭据、上限、排队数和倒计时，并可直接打开 API 设置；倒计时结束自动消失、请求自动继续。

PR 审查返工补齐：整库恢复后立即重载并激活 RPM 策略；队列释放后短暂显示“正在继续…”再自动关闭；设置空态与紧密间距对齐设计 token；同一凭据的异步指纹准入按调用顺序串行，避免并发请求偶发打乱 FIFO。默认仍为无限制，只有保存正整数策略后才启用限流。

验证：RPM 与设置页重点回归 34 tests 全绿；全量 352 文件中 9,072 tests 通过 + 8 skipped，唯一失败是未改动的首页 `drift/runtime.ts` 既有外链字面量触发 `no-external-assets`（`www.w3.org` / `fonts.googleapis.com`），不属本次改动。typecheck / typecheck:vue / typecheck:tools / build / format:check / lint / knip:ratchet 均通过。设置页默认宽屏与 390 × 844 窄屏完成真机走查，控制台仅见既有 Three.js/WebGL warning。

### 扩展管理 / 创意工坊职责拆分｜ ✅ 已实施并完成页面走查（2026-08-20）

首页与设置页的「创意工坊」入口统一改名为「扩展管理」，并新增独立扩展管理页；原版扩展功能尚未实现，页面保留明确占位，不渲染假开关。社区项目的职责拆成两面：扩展管理页负责按存档选择已安装项目是否启用（继续写既有 `metadata.enabledWorldBookEntries`，不新增全局开关或第二数据源）；创意工坊子页面只负责浏览、安装、更新、卸载、投稿与兼容性信息。游戏侧栏原「工坊」弹窗退役，改为「扩展」入口并跳转扩展管理页；页面导航补多层历史栈，设置 / 游戏 → 扩展管理 → 创意工坊可以逐层返回。

**页面验证**：Windows 本地开发页走查首页入口、游戏侧栏入口、扩展管理、创意工坊子页面及两级返回；宽屏与 390 × 844 窄屏均无溢出，存档选择器与未安装空态正常。控制台无本次新增错误（既有 Three.js 弃用与首页 WebGL 降级 warning 不属本次）。按主人此前要求，本轮未运行自动化测试。

### 首页 Astral Drift WebGL 动态背景｜ ✅ 已实施，专项验收待补（2026-08-20）

**对应提交**：`a441924aa622014d2d327836264e0d61fe23148a`。首页新增 `AstralDriftBackdrop.vue` 背景壳与按空闲时机动态导入的 `drift/runtime.ts` 场景运行时；Three.js 不进入首屏主分块，场景就绪后淡入，失败时保留既有 CSS 静态首页。首页 DOM 移到独立安全列，宽屏使用左侧操作区、窄屏回到居中布局，动态背景激活后不再叠画旧星点与光晕。

**降级与生命周期**：设置页「外观主题」新增默认开启的「首页动态背景」开关；应用内或系统级减少动态效果、无 WebGL2、初始化异常、WebGL context lost 时均不让动态场景影响首页可用性。标签页隐藏 / 恢复会暂停 / 继续帧循环，离开首页会释放场景、材质、纹理、后处理目标与 renderer；主题切换原地更新 grade uniforms，不重建场景。浅色主题当前采用 D6 的 chart（墨纸反相）分支，深色主题采用 astral 分支——这是本次提交的实际实现，不代表对 2026-08-09 保留意见的追认，最终观感仍以主人后续裁定为准。

**依赖与许可**：`three` / `@types/three` 已入包，`public/licenses/three.txt` 与 `THIRD-PARTY-NOTICES.md` 同步补齐。实际实现将原计划的多文件场景拆分收敛为单个 `drift/runtime.ts`，对外只暴露 `createAstralDriftScene()` 与场景生命周期接口。

**验证状态**：同日后续首页页面走查证明生产首页可以加载，但目标提交未新增背景专项测试；当前 `HomePage.test.ts` 也将背景组件 stub 掉。十主题可读性、减动效 / WebGL2 / context-lost 降级矩阵、离页释放与多宽高比构图仍需独立补验，闭环项保留在 `TODO.md`。

### 地图 v1.2：地块动态 · 发展度 · 建筑 · 主建筑 · 编年史（ADR-33）｜ ✅ 已实施，待真机（2026-08-18）

设计（19 条裁定）：`docs/planning/2026-08-18-map-tile-dynamics-v1.2-design.md`；编排与偏差：同目录 `-implementation-plan.md`（7 波 8 任务 + 2 次定向返工）。首次给地块引入**事实态**，与 v1 的派生投影分仓：

- **存储（ADR-33 核心）**：新命名空间 `worldFlags.mapFacts`（状态/发展度/建筑/编年史），照 randomEvents 先例**永不随 packStamp 清空**、按**地块名**为键（换包名字消失休眠不删、回来复活，休眠块时间冻结）、零新 Dexie 表、随 saveProfiles 进 FullBackup。copy-on-write 播种，事实一经落定即权威。
- **写侧**：对 ADR-026 收窄改判 —— dispatcher 六个语义 op（`tile_status_add/remove` / `tile_building_add/update` / `tile_dev_progress_add` / `tile_history_note`），按名寻址、解析失败 warn 忽略不否决；owner/terrain/adjacency 依旧零写 op。教学段进 `agent-config.json`（🔴 公开仓侧已改，**私有内容仓那份未同步**——已知两仓漂移风险点）。
- **机制**：地块状态（同名即刷新、-1 永久仅 AI 可解、effects 收窄为 `devProgressPerMonth` + 纯 flavor）；发展度 10 档随包命名 + 进度条（升清 0 / 降落 50 / 双端钳位 / **单次结算至多跨一档、溢出丢弃**）；建筑槽数=档数、**严格槽位身份**（降档毁最高号槽，玩家产业不豁免）；**主建筑**独立字段不占槽、降档免疫、作者名优先缺席按档派生通名、可授予玩家；编年史每块 10 条 FIFO **首访钉扎**、AI 经 reason/note 富化、自动条目结构化存储（渲染中文在 resolver/UI，零中文闸门照旧）。
- **时间账本**：新 `time-ledger.ts` 零簿记调度（到期从锚纯推导，无 lastSettled 可漂移）+ `applyTimeAdvance` 锁内单钩子；每事实独立 30 天锚、跨大步 delta_time 完整补结算（上限 120 期）；收益入玩家 `money`（update_character delta，照 EXP 先例）；四类通知走 `addNews`。天气/随机事件不迁。
- **读侧**：MAP_CONTEXT 与 `$map` 本块全量（档/状态/建筑/主建筑/编年史头条 3-5 条）、邻块单行头条、缺席零 token；实施期收敛：发展度只在「pack 声明过或已有事实」时渲染，旧包不长幻影 Lv1。`EJS_SURFACE` `$map` 补齐 11 键 + **双向**键集断言（单向断言正是缺口能活下来的原因）。UI 只做势力地图信息卡扩展（发展条/状态/槽格/编年史，纯逻辑在 `map-political.ts` 可测层）。
- **闸门**：`map-literals-gate` 纳管 `map-dynamics.ts`（自动）与 `time-ledger.ts`（显式加 glob）。

验证：`npm run gates` 八道全绿，**345 文件 9030 tests + 8 skipped**（较实施前 +161），knip 棘轮无新增，两份中文 JSON 编码三判据过。**未做**：真机走查；跨仓三件（内容仓编译管线出真实档名/起始档/主建筑数据 + verify 门、sample-map 编辑器发展档/初始建筑创作面、私有仓 uid 510 与 agent-config 同步）。

### 全仓审查 P0/P1/P2 四项结构性重构（提交级缓存 / 快照拆表 / 分层收口 / BFF 路由单源）｜ ✅ 已实施（2026-08-17）

**来源**：`docs/reviews/2026-08-16-full-repo-review.md`（10 维 101 条已验证发现）里排在最前的四条**需要动结构**的项——与同日那波「低风险小修 21 条」互补，这一波是那份报告里被判为「改动大、要单独立案」的部分。

**改动清单（按项）**：

- **① `commitChatState` 提交级缓存（P0-high，性能）**：此前每个 patch 各跑一趟完整的读-改-写——10 个变量补丁 = 20 次 `getProfile` + 10 次 `updateProfile`，每个角色类补丁各扫一遍 `characters` 全表。现改为**入口读一次、出口冲刷一次**：`state-manager.ts` 新增 `CommitScope`（profile 惰性读 + 脏标记、本存档角色数组按补丁顺序就地演进、脏表与删除表构造上互斥）与六个读写口（`readProfile`/`persistProfile`/`readCharacters`/`persistCharacter`/`persistCharacters`/`dropCharacter`），作用域**只活在 `withSaveWriteLock` 那一段里**、`finally` 无条件复位；作用域外调用（快照 / 时间推进 / 在途旗 / 保洁 / 结算）自动退化成直读直写，调用点不必知道自己在不在提交里。四条不变式写进类型注释：缓存边界只有 SaveProfile + 本存档 characters（memories/plotEvents/saves 照旧直读直写）· 锁内独占 · 补丁 N 必须看得见补丁 N-1（按名解析走缓存那份数组，删除当场摘掉不得被后续补丁复活）· **flush 无条件发生**（有补丁失败也照落——旧路径里先成功的补丁本来就已进库）。`save-profile.ts` 顺势拆成**纯变更 + 落库包装**两半（`setQuestInPlace`/`removeQuestInPlace`/`setMapFlagsInPlace`/`setRandomEventFlagsInPlace` 与四个既有 async 写入口），合并语义与「缺 worldFlags 补空袋子」的兜底仍只有那一处。回归测试用间谍钉住 **I/O 预算**（23 个补丁的混合提交 = 1 读 1 写 profile + 1 读 1 次 bulkPut characters + 1 次 delete），且每条断言都配一份**终态**断言——I/O 掉下来而状态落错是这类改造唯一真正危险的失败形态。
- **② 快照元数据 / 载荷分表，Dexie v22（P0-high，性能）**：`snapshots` 行整份内嵌 characters/saveProfile/plotEvents/**messages**，而「列快照」「淘汰旧快照」这两个每回合都跑的动作只用得上 `turn`/`createdAt`——拆表前每回合要在主线程反序列化约 30 份整档对话历史。现 `snapshots` 只留 `SnapshotMeta`（id/saveId/createdAt/reason/turn + 展示缩略 `preview`），整档载荷搬进新表 `snapshotPayloads`（`id` 与元数据行同值，`saveId` 索引供级联删与单存档导出整批取）；`getSnapshots`/`getLatestSnapshot`/`trimSnapshots`/`deleteSnapshotsAfter` **一行都不读载荷表**（六个读方法全挂间谍钉死），只有 `getSnapshot(id)` 会 join，且**元数据在、载荷不在时直接抛**（半份快照恢复出去会把存档洗空）。`saveSnapshot`/`deleteSnapshot`/`trimSnapshots` 的两表写删各自包进单事务。v22 升版逐行拆胖快照并顺手回填 `preview`（`SnapshotPreview` = 打快照那一刻冻结的主角名/HP/游戏内日期，**不是第二个真源**，任何逻辑一律读载荷；旧行缺席 = 面板那一行不显示）。两种备份的导入侧都吃**旧格式**（v21 及以前整份内嵌、无 `snapshotPayloads` 字段），归一化在 `normalizeSnapshotBackupRows`，判据是载荷字段在不在、**不是版本号**；单存档导入时载荷行的 id **跟着元数据行重发的新 id 走**（各发各的号 = 把一对拆散）。`deleteSaveSlot` 与 `restoreSnapshot` 的表清单同步补上载荷表。`SnapshotPanel.vue` 改读 `SnapshotMeta.preview`。顺带补记 **v20/v21 两版既有未记档的 schema 漂移**（`contentPacks` / `mapBlobs`），`DB_VERSION` 21 → 22。`createSnapshot` 的四次 `structuredClone` 一并拿掉：四个 getter 都是裸 Dexie 读、天然与库无共享，落库那一步 Dexie 的 put 自己还会再克隆一次——被克隆的正是整档对话历史，每回合一次。
- **③ 引擎 → UI 反向依赖收口（P1，架构）**：`src/core/**` 曾有 6 条 `import ... from '../ui/*'` 的反向边，全都编译得过、跑得通、测试全绿，代价是引擎拖着整条前端链。新增注入缝 `content-registry-runtime.ts`（`ContentRegistry` 类型本体 + `installContentRegistry`/`getContentRegistry`/`createEmptyContentRegistry`/`resetContentRegistryRuntime`），四个同步消费方（agent-tools 品牌面 / random-tables 名字池 / bloodlines 血脉集 / location-db 地点集）改从缝里读；**注册表只有一份存储就在缝里**，content-store 的 `getContentRegistry()` 降级为转发、模块级 `let registry` 删除（与 mapPack/randomEvents 两面刻意不同——那两条缝装的是 `coerce*` 之后的派生值，本体两处各存一份就能各说各话）。`media-hash.ts`（SHA-256 全项目唯一实现）迁进引擎，`src/ui/lib/media-hash.ts` 留转发壳，前端四处 import 路径一字未改；`CreatePreset`（Dexie `createPresets` 的落库形状）从 `create-store.ts` 迁进 `types.ts`，create-store re-export 同名。两道机器闸门钉死方向：`eslint.config.js` 的 `no-restricted-imports`（静态边，含 type-only）+ `tests/layering-gate.test.ts`（源码扫描，专治动态 import / require / 字符串路径 / `vue`·`pinia` 说明符；`?raw` 源码读取放行且**不是文件级白名单**，豁免清单断言为空，扫描面非空自检防空转）。
- **④ BFF 路由前缀单一真源（P2，配置漂移）**：`server/app.ts` 立 `BFF_ROUTE_TABLE`，`app.route()` 挂载与 `BFF_ROUTE_PREFIXES`/`isBffRoute` 全部由它派生——此前那份五前缀白名单在 `vite.config.ts` 的 dev 与 preview 分支里被**逐字抄了两遍**，加路由漏改一处的症状是「代码看着完全正确，请求 404」。顺带把 `/api/worldbooks`、`/api/defaults` 两条写回从 vite inline 中间件升格为真路由（新 `server/routes/content.ts`）：它们原先只活在 `configureServer` 分支里，`vite preview` 下必然 404 而前端是无条件 fetch 的；现在 dev 与 preview 共用同一份实现，`contentDir` 从两处同样注入，D14「只在 overlay 启用时才可写」的语义不变（未配置回 **501 + 中文说明**，不是落到 SPA fallback 拿回 200 的 index.html）。P1-03 越界写防御（canonical containment）与「整个 body 收完再解码」（防 chunk 边界切碎多字节中文产 U+FFFD）原样保留。`vite.config.ts` 净减 128 行里的两份白名单 + 两段 inline 写中间件。

**验证**：`npm run gates` 八道全绿（typecheck / typecheck:vue / typecheck:tools / build / format:check / lint / knip:ratchet / test:run），全量 **338 文件 8669 tests 通过 + 8 skipped**（26.5s），零 flake 重跑；knip 棘轮 141 条无新增。新增/改写测试覆盖：提交级缓存 4 条（I/O 预算 + 终态 / 失败补丁不连坐 flush / 删除角色不被后续补丁复活 / 纯变量提交零角色表查询）· 快照分表 7 条（拆行 + preview 回填 + 列表与淘汰零载荷读的间谍 + 孤儿级联 + 半条快照抛错 + deleteSaveSlot 级联）+ v22 升版 3 条 + FullBackup/单存档备份新旧双格式往返 4 条 · 分层闸门 12 条（含闸门自身可信度自检）· BFF 路由 +11 条。

**评审修复（PR #113 复审 4 条，2026-08-17）**：①**P1-09 的洞就地补上**——`save-profile.ts` 新增 `persistFocusQuest` / `persistNewsRead` 两个窄字段写入口，进 `withSaveWriteLock` 的同时**在锁内重读一份新鲜 profile 再只改那一格**（只加锁而写 UI 手里那份陈旧整档，会反过来把提交刚落的 fp/任务抹回旧值——锁解决交错、重读解决陈旧，缺一条都不算修好），两个面板不再向引擎交出整份 profile（顺带省掉 JSON 克隆）。②分层闸门的 `?raw` 豁免收紧到**命中行自身**（说明符带 `?raw`，或本行就是带 raw 查询的 `import.meta.glob`）——此前「后 5 行窗口里出现过 `?raw`」的判据，一句 `// ?raw` 行尾注释就能让动态 import 同时骗过 eslint 与本闸门。③两个导入器都加**前向版本闸门**（`assertBackupNotFromFuture`）：备份戳 > `DB_VERSION` 直接拒并提示先更新应用（v22 备份进旧版会静默变成空壳快照，日后恢复才炸 DataError），戳更老或缺席照旧导入，三态容忍一格未动。④v22 升版改**逐行流式**（先取主键再逐行 get → 写载荷 → 覆盖成瘦元数据），不再 `toArray()` 把整表胖行一次性捞进内存——升版原子且每次启动重试，OOM 一次应用就永久打不开库。新增测试 16 条（UI 写入并发 4 · 闸门自测 4 · 版本闸门 7 · 3 存档 × 3 胖快照迁移 1）。

**留验事项**：①长存档真机计时对比（提交与快照两条热路径都是每回合跑，收益要在真机上量）；②`SnapshotPanel` 真机走查（`preview` 字段渲染 + 旧快照缺 preview 时那一行不显示）；③~~P1-09 的既有洞略微加宽~~ **已闭合（2026-08-17 评审修）**：focusQuest / news.read 两处 UI 写现经 `persistFocusQuest` / `persistNewsRead` 串进 per-saveId 写队列并在锁内窄字段读-改-写，提交窗口再长也不会互相覆盖（详见上一段 ①）；④`restoreSnapshot` 写路径仍保留 `structuredClone`（恢复罕用、且要防快照对象与库内对象共享引用，本次未动）。

### 远程素材 v1（URL 声明式素材目录 + 启动镜像同步）｜ ✅ 已实施，真机核心链路走查过（2026-08-17）

素材此前只能靠玩家手工导入本地文件。本次让**作者**能在自己已有的载体里声明一批 URL，玩家侧启动时自动落地成本地素材行。一句话机制：从**本地**载体扫出一张远程素材声明目录（catalogue）→ 与本地素材库做差集 → 缺的下、变的换、多的删 → 落成与手工导入完全同形的 `AssetMetaRecord` + 字节，渲染面零改动。

**来源双载体（都在本地，无第三方索引服务）**：

- **世界书条目** —— 认上游 `char-info-ejs-builder:vN` 约定，**静态抽取**条目正文里的 profile JSON 字面量，**绝不执行 EJS**（声明面不该有求值语义，也就没有沙盒面）。只扫**启用**条目；工坊装的书天然落在同一张 Dexie 表里，故工坊内容的声明随书一起被扫到。
- **内容包第 14 分节 `remoteAssets`** —— 纯 JSON 数组，三态语义照旧；`public/data/content/remote-assets.json` 是零 IP 占位集（`[]`）。
- **遗留项**：工坊**后端**自身的素材声明面待其升级后接入（前两个来源已共用同一套抽取/校验，第三个来源只是多一个 collect 口）。

**映射**：`avatarUrl` → `头像`；`gallery` 拍平后**首图为基础立绘**、其余按 `title` / `title+序号` 作变体。命名直接复用既有闸门 D1/D2/D16/D19（同一套 `asset-filename` 规则，不另起一套远程命名法），非法声明**单条跳过**不连坐整本书。

**引擎层（纯函数，零 IO）**：新增 `src/core/assets/remote-asset-catalogue.ts` —— `RemoteAssetDecl` 类型 + 四个纯函数 `extractRemoteAssetDecls`（单条目正文 → 声明）/ `collectWorldBookRemoteAssets`（整库启用条目）/ `normalizePackRemoteAssets`（内容包分节）/ `dedupeRemoteAssetDecls`（跨来源去重）。`AssetMetaRecord` 加**非索引**标记 `remote: { url, syncedAt }`（照 framing 先例，**不升 Dexie 版本**——非索引字段加进已有记录不需要 schema 迁移）。types-content / content-source / 占位哈希三处同步接线。

**UI 层**：

- `src/ui/lib/remote-asset-sync.ts` —— 纯函数 `planRemoteAssetSync`（声明目录 × 现有素材行 → 下载/替换/保留/删除四类计划）+ 注入依赖执行器 `runRemoteAssetSync`（fetch / db / 时钟全从 `RemoteAssetSyncDeps` 进，测试不打 network）。下载策略：直连 fetch → **wsrv.nl 代理回退**（移植自 `workshop-cover.ts`，直连失败的最常见原因是 CORS）、**30s 超时**、**25MB 上限**、扩展名以 `Content-Type` 优先、**并发 4**、逐条失败隔离（一张图挂不影响其余），**终态失败不再走代理重试**（404 之类重试也没用，只是白等两跳）。
- `asset-store.syncRemoteAssets()` —— 单飞（in-flight 复用同一个 Promise，启动链与手动按钮并发也只跑一次）+ `remoteSync` 状态 + 摘要 toast（**全 kept 时静默**，无事发生就别打扰）。
- `content-store` 注册第 10 个内容面；设置项 `remoteAssetsEnabled` **默认开**；`AssetSection` 新增 `AssetRemoteSyncStrip` 卡片（开关 + 立即同步 + 上次结果行）；`App.vue` 启动链接线，**永不阻塞启动**（同步整个失败也只是没图）。

**语义三铁则**（改这套东西之前先读这三条）：

1. **声明扫描 100% 本地**（世界书 + 内容包都在本机）→ 所以「镜像删除」**离线安全**：断网时扫不到声明这件事根本不会发生，不存在「网挂了把玩家素材删空」的路径。
2. **玩家手动导入的同名素材永远赢** —— 撞名时远程侧直接跳过，不覆盖、不改名、不报错。远程是补位，不是权威。
3. **开关关 = 完全 no-op** —— 不下也**不删**（关开关不该被解读成「清空远程素材」）。

同 URL 判 kept 不重下；URL 变更则换字节并 `release` 掉旧 object URL（避免 §7.5 那套 refcount 泄漏一条）。

**测试与验证**：两波共 **72** 个新测试（catalogue 抽取/去重/非法跳过、plan 四类差集、下载器超时/上限/代理回退/失败隔离、store 单飞与状态、组件渲染）；`npm run gates` **两轮全绿**（全量 339 文件 / 8693 通过）。

**真机 E2E**（2026-08-17，Windows + dev 服务器）：注入 DLC 形制测试书 → 启动同步自动下载 3 张 i.ibb.co 真图 → 映射正确（`头像` / `立绘` / `立绘·主立绘2`）+ `remote` 标记 + 哈希齐全；**二次启动幂等**（全 kept，无重复行）；**删书后启动镜像清空**（0 行）且摘要 toast 正确弹出（「删除 3」）；全程控制台零报错。

**审查轮修复（PR #114 六条已验证发现，2026-08-17）**：①`EXTENSION_BY_MIME` 改 `Object.create(null)` —— 键是攻击者可写的 `Content-Type`，`constructor` 查出原型上的函数、随后 `.trim()` 抛在工作池里，把「永不抛、逐条隔离」整条契约掀翻；②`asset-url` 新增 `evict(id)` 并接上 `onBytesReplaced`（原用 `release`：两个持有者时旧图永不刷新、恰好一个时打死正在显示的 URL）—— 条目当场摘除、旧 URL 零引用即撤 / 有人挂着则推迟到还完再撤，在飞加载按逐 id 世代号作废；③玩家动过 = 玩家所有：改名/提主图/取景/删除四条路径统一摘 `remote` 戳（`claimByUser`）并给原槽位立**墓碑**（`UiSettings.remoteAssetTombstones`，键与计划器共用 `remoteAssetSlotKey`），每次同步按当前声明清单收拢，修掉「改了名第二天变回去」「删掉的图自己回来」；④体积上限改**边读边数**（可流式则读到越界当场 `cancel`，否则回落 `arrayBuffer`），原实现要先把整份收进内存才判得出超限，`content-length` 撒谎即失效；⑤地址闸收紧到**公网 http(s)**（localhost/`*.localhost`/127/10/172.16-31/192.168/169.254/0.0.0.0/`::1`/fe80::/fc00::/IPv4 映射，均为字面量判定，DNS rebinding 明确不在 v1 范围；同时避免把内网地址经 wsrv.nl 回落披露出去），过不了闸的声明在**去重之前**静默滤掉；⑥写前/删前各回读一次此刻的行（`lookupSlot`/`lookupRow`）—— 计划是下载前的快照算的，玩家在这几秒里导入/改名的行必须赢。新增 **54** 个回归测试（含逐条变异验证：每条修复回退后对应用例都会红）。

**留验事项**：

- **设置分区 UI 未真机走查** —— 环境限制（浏览器窗格隐藏），有组件与仓库测试覆盖，已记进 `TODO.md`。
- 顺手修：`asset-filename.ts` 一处过期注释清理。
- 既有漂移（`defaults/agent-config` 占位哈希未重生成）**不属本次**，已另立任务。

### 全仓审查低风险小修一波（代码 8 + 配置 4 + 文档 9）｜ ✅ 已实施（2026-08-17）

**来源**：`docs/reviews/2026-08-16-full-repo-review.md`（10 维 101 条已验证发现）里筛出的「无需设计决策 + 改动小 + 低风险」子集，21 条落地 20 条（1 条部分落地）。

**改动清单（按组）**：

- **代码**：AgentContext 三个隐式 `as any` 槽转正（`plotOutline`/`craftProjects`/`activeCombat`），修掉写读键名不一致导致 outline 可见性区恒空的笔误（含变异验证过的回归测试）；DataSection.vue floating promise 补 `void` + try/catch；`database.ts` 新增 `deleteMemories`/`savePresets`/`deletePresets` 批量口，记忆压缩与内容包 presets 落库改 bulk（N 次 IDB 往返 → 1 次）；content-pack-plan/content-source 两处与事实相反的依赖方向 JSDoc 改为如实描述运行时环；提示词契约闸门（agent-tools / memory-summary）补「取不到就红」硬断言，杜绝措辞漂移时用例静默不生成；删除 database.test.ts 一条自我宣告失效的 `it.skip` 死测试；删除 knip 认定整文件未引用的 4 个死 Vue 组件（DestinyCoreCard / PartnerWorldBookPanel / FormCascader / FormKeyValue，共 516 行，含动态引用面排查；⚠️ 原挂 Phase 7d 在途豁免，要接回走 git 历史）并收紧棘轮基线 145→141。
- **配置**：`npm run gates` 一键聚合 CI 八道闸门（types→quality→test 顺序）；`.prettierrc` `endOfLine: "auto"` 修 Windows 下 `format:check` 776/776 假红（入库仍靠 autocrlf 保 LF，Linux CI 口径不变）；ci.yml 加 concurrency 取消组（master 不取消、其余 ref 取消旧 run）；tsconfig 补 `noFallthroughCasesInSwitch`/`noImplicitOverride` 两个零成本严格开关（`useUnknownInCatchVariables` 经查在 `strict: true` 下已默认开启，写出来是空操作，故不另列；`noImplicitReturns` 因 server/app.ts:27 与 vite.config.ts:52,199 三处 TS7030 暂缓，见留验）；package.json 删掉与 .npmignore 互斥的 `files` 死白名单。
- **文档**：根 AGENTS.md「常用命令」重写（`build`=Vite 前端打包的真实语义、八道闸门补全、`gates` 入口）+ `data/`→`public/data/` 路径全面同步 + 三节「必读」reference/ 资料补私有内容仓迁移说明（顺带修正文档里写错的私有仓路径：实为 `E:\Projects\POD-IF\fated_poem_independent_assets`）+ 文档导航树补漏；src/core/AGENTS.md 四处内容包路径同步 + combat-resolver / api-router 两块墓碑；docs/ARCHITECTURE.md 加过期横幅；debug-loop-handbook 修 `agency-client` 笔误与失效路径；PR 模板删公开仓不可见的死引用；public/audio/README.md 改为与空 manifest 现状一致；.gitattributes 过期注释修正。

**验证**：`npm run gates` 八道全绿（typecheck ×3 / build / format:check / lint / knip:ratchet / test:run），全量 336 文件 8603 tests 通过；全部含中文改动文件过编码体检（U+FFFD 0 / 控制字符 0）。

**留验事项**：①`noImplicitReturns` 待补 3 处显式 return 后整条合入；②顺带确证一条主线老 flake——content-store-registry.test.ts「装包后再跑一轮加载」用例在干净 master 上 15 跑 5 挂（memo 被迟到异步链污染），已单独立案，与本波改动无关；③AGENTS.md「直推 master 前的 Prettier 手工流程」一节在 endOfLine 修复后已失去前提 —— **已于 2026-08-17 清理**（520 文件重写的恐吓与 `git diff --numstat` 分辨假改动那条删除，「只 --write 改过的文件」的理由改为避免无关 churn，并注明本地 `format:check` 现在可信）。

### Agent 失败自动重试可配置化 + 幽灵快照根因修复 ｜ ✅ 已实施（2026-08-16）

**需求**：Agent 流报错默认自动重试 3 遍，仍失败再报错；重试次数可在设置页配置。
**现状**：`AgentClient.chat()` 循环重试 1 次（`config.retryOnFail ? 1 : 0`）；**`chatStream()`（story 走这条）零重试**——一次 500 或首字节超时直接整轮失败；次数不可配置。

**改动清单**：

- **`agent-client.ts`**：`chat()` 循环加 **AbortError 短路**（外部取消立即停，不白等退避——修现存「取消后仍重试 N 次」bug）；`chatStream()` 重构为 `streamOnce()` + 重试循环（成功 onComplete 一次；abort 立即停不重试；可重试错误且未超限 → **先 `onChunk('', true)` 清玩家可见预览**（防两段正文拼接显示），指数退避后重试；超限 onError）。
- **`types.ts`**：`AgentConfig.maxRetries?: number`（缺省回退 `retryOnFail` 旧布尔语义）。
- **设置接线五处**（Q-18 纪律，缺一处即静默失效）：`agent-config.json` 13 agent 全加 `maxRetries: 3`（纯插入 13 行，CRLF 逐行脚本保编码）；`agent-settings.ts` 的 `AgentSettingsEntry` + `AGENT_SETTINGS_DEFAULTS.maxRetries: 3` + `getAgentSettings` 解析；`game-pipeline.ts` 的 `buildAgentConfigs` 映射 + `loadPresets` 透传 + **streamCallbacks 的 `onChunk('', true)` 重置 `streamedRaw`**（重试清预览的 UI 半边）+ `getClientFactory` 侧链从 chainData 解析 maxRetries；`AgentParamsCard.vue` 加「失败重试次数」旋钮（0-5，带默认/已覆写徽标）。
- **orchestrator**：`callAgent`/`callAgenticAgent` 的 `maxRetries: config.maxRetries ?? (retryOnFail ? 1 : 0)`。

> 📌 **2026-11-20 更正**：上面「可重试错误」实际是**任何失败都重试**，已收紧为按错误类型判定（`agent-client.ts` 的 `decideRetry`）：4xx 除 408/429 外立即失败；429 照 Retry-After 等待（封顶 60 秒）；已收到输出增量后才失败的流式调用至多再重试 1 次；退避等待可取消；流式新增空闲超时（收到首块后每块重置，时长 = 单次请求超时）。默认 `maxRetries: 3` 不变。

**顺带修掉一个真实产品 bug（settings-store 幽灵快照复活，测试驱动定位）**：
`settings-store` 的 `saveNow()` 此前不检查 store 生命周期——`$dispose` 后构造期启动链（`loadAgentProjectDefaults → content-store → beautifier-store.refreshPresetRules`）经实例绑定的 `saveNow` 仍能把陈旧快照写回 localStorage。`saveNow` 加 `bootTaskCancelled` 检查（与 bootTimer 同一条防线，覆盖所有经实例的出写路径）。settings-store.test.ts 那条「已销毁的 store」用例的负载敏感失败（注释自证的「只在全量 + CPU 高负载下复现」）随之定位：**测试缺了「$dispose 后换活跃 pinia」这一步**（下一条用例 beforeEach 的形状），幽灵链在旧 pinia 上重建 store 并写入——测试补上 `setActivePinia(createPinia())`，断言从「localStorage 必须为 null」改为「污染不得进入新 store」（重建 store 写默认快照是合法行为，带幽灵条目才是缺陷）。

**验证**：8556 tests 全绿（settings-store 单文件 5 连跑稳定）· typecheck 0 错误 · lint 0 error · 编码闸门干净。

**留验事项**：真机断网/错端点观察重试日志与次数；`item_gen` 超时 300s × 3 次重试最坏约 15 分钟（超时罕见，per-agent 旋钮可调）；重试请求相同 → DeepSeek KVCache 命中，成本主要是时间。

### Agent 管线并行化（写队列地基 + 4 层管线 + 侧链旁路）｜ ✅ 已实施（待真机）（2026-08-16）

**背景**：管线 6 阶段几乎全串行，一轮完整跑完最长 6 分钟（story → dispatcher → vars_update → memory_summary → post_check 逐次排队 + dispatcher 侧链的 N 次 LLM 调用）。目标：LLM 调用并行、落库串行，预估 6 分钟 → 3 分钟内。

**三条铁律**（GLM 5.3 审查子代理修正，审查 17 问题点）：

1. LLM 调用无副作用可并行；一切 Dexie 写入必须串行（per-saveId FIFO 写队列）。
2. 锁粒度 = RMW 区段，锁内禁止调用任何会再入队列的函数（防自死锁——`commitChatState` 内部的 `reactToEvents` 嵌套提交、`applyTimeAdvance` 尾部自提交全部移锁外）。
3. 写队列顺带修复三个现状竞态：侧链并发 commitChatState 的 FP lost-update、commitChatState 尾部 saveSaveSlot 与 advanceTurn 的 totalTurns lost-update、随机事件结算/保洁的整条 SaveProfile 竞写（此前靠 2026-08-16 的 await 时序脆弱兜底）。

**三批交付**：

- **第一批（队列地基）**：新模块 `state-write-queue.ts`（`withSaveWriteLock` per-saveId FIFO + `withGlobalWriteLock` 全局 FIFO，错误传播、队尾吞错、完成即清理）；state-manager 八处写入收编（`commitChatState` / `applyTimeAdvance` / `confirmRandomEventTrigger` / `syncRandomEventsForTurn` / `syncMapJourney` / `advanceTurn` 拆两段 / `createSnapshot` / `restoreSnapshot` 7 表事务）；记忆 id 全局锁（`generateMemoryId + saveMemory` 序列，3 调用点：`summarizeAndSave` / `createCompressionSummaryMemory` / game-pipeline `persistPlotPostCheck`）；`PipelineStage.agentWaitFor` per-agent 依赖判定（某 agent 依赖失败只跳过它自己，不连坐同 stage 其他 agent——`types.ts` / `agent-orchestrator.ts` 三处 + 校验）。
- **第二批（③+② 强耦合同批）**：`persistMemorySummary` 的 embedding 落库挪进 `pendingPlotTasks` 后台队列（run() 末尾统一 await，finally 兜底 abort/失败路径）；`DEFAULT_AGENT_PIPELINE` 6 层 → 4 层（Stage 2 = request_dispatcher ‖ memory_summary，Stage 3 = vars_update ‖ plot_post_check，配 `agentWaitFor` 互不连坐）。
- **第三批（方案①）**：dispatcher 侧链（char_gen/item_gen/craft_gen）**启动不 await**，LLM 调用与 vars_update 并行；回合级 barrier（vars_update 提交前 await 侧链完整完成——防按名引用新 NPC 抛「角色不存在」）；combat 分支显式等 char_gen 链；run() 末尾 + 失败/abort 路径统一收尾侧链。

**涉及文件**：`state-write-queue.ts`(+`.test.ts`, 新) · `state-manager.ts` · `agent-orchestrator.ts` · `types.ts` · `memory-summarizer.ts` · `memory-store.ts` · `game-pipeline.ts` · `types.test.ts` · `agent-orchestrator.test.ts`（+75 测试，其中侧链旁路化专项 3 条：barrier 顺序 / combat 等待 / 末尾兜底）

**验证**：8548 tests 全绿 · typecheck 0 错误 · lint 0 error · 编码闸门干净。

**留验事项**：真机一轮游玩计时对比（预估关键路径 = story + max(dispatcher‖memory_summary) + max(vars_update‖post_check‖侧链)）；侧链并发后最多 4-5 路 LLM 并发，若遇 API 429 给侧链加信号量（≤2 条，本次未做）；`restoreSnapshot` 已入队（UI 另有 isGenerating 挡住管线中恢复）。

### 随机事件调试分区（DebugPanel）｜ ✅ 已实施，真机走查过（2026-08-16）

游戏页调试面板（开发者模式 + Alt+Shift+D）新增「随机事件」分区，按主人裁定**只做三样**：①当前 `available` 门槛通过的事件表（名字/触发/权重连乘/日概率，含「在池」标）；②MTTH 因子活体求值（读侧全部复用生产 `evaluateEventCondition` / `computeEventWeight`，零第二实现）；③每行「下回合触发」按钮 → `game-store.devArmRandomEvent` → StateManager 具名 dev 方法 `devForceArmRandomEvent`（ADR-21，不进工具表 AI 不可见），真实槽位采样固化 brief、`forced: true` 免疫淘汰与 TTL，渲染层复用既有 forced 必演指令行（零改动）。调度器新增纯函数 `armRandomEventForced`（同名先撤再入池）。新增 39 测试。真机走查：分区渲染 / available 过滤（夜半叩门被门槛拦下）/ 按钮入池 + 落库 + 在池标全过。审查修复三条（合入前）：① **dev 条目不带地点键** —— 带键会让 `settleRandomEventTrigger` 把当前地点记进 `visited`（在某座城里给一条无关事件按按钮 = 永久烧掉这座城的首访足迹，而 `visited` 是事实、无自愈路径），也会被「离开即撤」在下一个旅途回合悄悄撤下；现在它跨地点存活、触发不记足迹（`{{place}}` 仍按当前地点固化进 brief，那是快照语义）。② 「离开即撤」判据补 `placeKey === undefined` 一支（不带键的 forced 条目与地点无关，撤它没有依据）。③ `devForceArmRandomEvent` 补 `randomEventsEnabled` 闸（与另外四条钩子同档）：关闭时零写入 + warn，面板同步禁用按钮 —— 否则会写进一个注入侧永远返空串的池子，还 toast 成功。

### 随机事件系统 v1 ｜ ✅ 已实施（待真机）（2026-08-15）

剧情系统旗下的支线/遭遇子系统，**可独立于剧情系统本体开关**。一句话机制：Code 端种子化确定性调度（每条事件独立 MTTH × 声明式权重链、`available` 硬门槛、共享全局冷却、点名地点首访强制）逐天掷骰产出跨回合驻留的**候选池** → `{{RANDOM_EVENTS}}` 注入 story（不新开 Agent、战斗会话活跃时静默零 token）→ AI 有空时演绎一条并以 `<event_trigger name>` 回执 → Code 按名字结算（清非强制池 / 起冷却 / 记足迹）。触发**纯叙事零副作用**，状态变化仍由既有 dispatcher/vars_update 管线捕获（ADR-32，见 `AGENTS.md` 设计约定）。

四波交付：

- **W1（纯函数层）**：`types-random-events.ts` / `random-event-pack.ts`（`coerceRandomEventPack` 永不抛）/ `random-event-scheduler.ts`（逐天 MTTH + 权重 + 冷却 + 池保洁，零 `Math.random`、零时钟）/ `random-event-context.ts`（条件 DSL 求值）/ `random-event-runtime.ts`（注入缝单例），**128 测试**。
- **W2a（状态层）**：`SaveProfile.worldFlags.randomEvents` 四件套 + StateManager 两钩子（`applyTimeAdvance` 掷骰 / `applySetLocation` 首访）+ 命名写入口 `confirmRandomEventTrigger`（**不做成 StatePatchOp** —— 它不是 AI 面向的通用状态原语）+ 每回合 `syncRandomEventsForTurn` 保洁；`engine-settings.ts` 加 `randomEventsEnabled(true)` / `randomEventsFrequency(1)`。
- **W2b（内容层）**：`ContentPack` 第 13 分节 `randomEvents`（types-content / content-pack-plan / content-source / content-store 四处接线，三态语义照旧）+ `public/data/content/random-events.json` 零 IP 占位集（两条通用事件）。
- **W2c（AI 集成）**：`{{RANDOM_EVENTS}}` resolver（块自带 XML 外壳、数据面纯函数）+ `AgentContext.randomEventOffer/randomEventsEnabled/combatActive` 供值 + `MARKER_SPECS` 加 `event_trigger`（`lenientClosing`，AI 写的是自闭合形态）+ orchestrator `onEventTrigger` → game-pipeline handler + story 预设教学文案 + `placeholder-catalog` 条目。
- **W3（外围，本条）**：设置两字段（`settings-types` 声明 + `getDefaults()` 默认值 + `main.ts` provider 转发，三处缺一即静默失效）+ PlotSection「随机事件」子块（总开关 + 三档频率）+ `story-output.ts` 剥 `event_trigger`（与 `play_audio` 同类：零渲染意义的回执，漏出去就是玩家眼前一行尖括号；结算侧读的是未投影的原始输出，不受影响）+ 文档同步 + `placeholder-hashes.json` 重生成。

**8 条 grilling 裁定**（副作用面 / 战斗互斥 / 首访语义收窄 / 开关层级 / 清池策略 / 默认参数 / 首访粒度 / P2 排序）逐条记录在设计文档 §13，改这套东西之前先读那一节 —— 其中「`first_visit` 的 `scope` 必填、普通新地点不起事件」与「触发即清全部非 forced 候选」两条最容易被当成缺陷顺手"修好"。

留验事项：

- **AI 认领率待真机** —— 候选池驻留 + TTL 过期是设计内行为；若长期无视，调 story 预设话术（内容侧），**不加 Code 强制**。
- **正式事件包待内容仓侧创作**（含 `first_visit` 样例，需真实地块名）—— 公开仓只有零 IP 占位集的两条通用事件。
- `placeholder-hashes.json` 已重生成；本次顺带刷新了三条**本特性之前就已过期**的条目（`content/map-pack` / `content/name-pools` / `defaults/agent-config`）。
- `src/ui/stores/content-store-registry.test.ts` 的既有 flaky 与本波无关。

### 单存档导出/导入（跨客户端存档互传 + 依赖体检）｜ ✅ 已实施，真机走查过（2026-08-15）

此前「导入存档」按钮实际是**整库恢复**（`importAllData` 替换全部数据），且所有导入失败都吞成一句「文件格式不正确」。本次交付三件事：

- **引擎 `session-backup.ts`（新）**：单存档导出/导入。导出整取每存档 10 张表（清单同 `deleteSaveSlot`，插画字节不随行、拷贝盖 `blobDropped`）+ **内容依赖清单**（enabledWorldBookEntries 的 `partition:uid` token 逐条带书名/条目标题注记、工坊项目、已装内容包 id+版本、导出端 story 预设）；`checkSessionSaveDependencies` 导入前只读体检；导入**一律重发全部 id**（saveId + 每行 id + 内部引用：activeSnapshotId / sceneImages.messageId / plot 父子链 / 快照内嵌拷贝），同文件导两次得两个独立存档，全局表一行不改。依赖齐 → 存档零配置即玩（token 直接命中本机内容，地图凭 packStamp 自愈）；缺内容 → 警告弹窗逐条列出（分组文案在 `session-import-messages.ts`），可取消可强导。
- **两处毛边修复**：首页导入现在按 `isSessionBackup` 分流——单存档文件走体检导入，整库备份文件先弹「替换全部数据」危险确认（设置页数据分区同样加了确认弹窗）；所有导入 catch 如实显示真实错误信息 + console.error。
- **memory id 跨档撞车修复**（session-backup 实施中发现的既有 bug）：`memories` 表主键全局唯一，但 `generateMemoryId` 只扫单个存档——两个存档都会铸出 `MEM000001`，后写静默覆盖前写。改为全表扫 max（`allocateMemoryIds` 纯函数唯一实现，session-backup 与生成器共用），`test-save.ts` 的硬编码 id 同步改掉（`createTestSavePreservingData` 不清库，硬编码会覆盖真实存档的记忆行）。

测试：session-backup 33 用例（往返/双导入隔离/依赖体检四态/校验/全局表不动/blobDropped）+ 警告文案 9 用例 + 跨档撞车回归（真 fake-indexeddb 双存档共存断言）；全量 8296 tests 全绿 · typecheck/lint 0。真机走查（Vite dev + 真 IndexedDB）：导出按钮/toast、往返重键（slot 0→1、MEM000002 续号）、依赖体检三轴命中与警告文案逐条核对，控制台零错误。文件选择器后面的两个确认弹窗自动化够不到，触发逻辑经代码审查确认无绕过路径。

### IPA 音素种子起名（世界书 #480748 机制移植）｜ ✅ 已实施（2026-08-15）

主人复查「名字太少」时发现：世界书原版起名根本不是固定名字池，是 uid 480748「角色命名指导」（10184 字）的 **IPA-Seed 生成器**——五组音素池（P 爆破/S 擦流/D 鼻喉/X 异质/V 元音）× 11 种族 profile（权重/强制池/音素数/修饰符），每轮产音素种子交给 AI 按命名规则（文化风格→发音转写中文 + 阶级三段格式 + 种族特化）创名。这条条目**从未迁进 pack**（510 条里零命名相关），char_gen 只剩固定池（人类男名 32 个）——多样性天花板就是这么来的。按 ADR-28 移植：结果照搬、手段工程化。

- **引擎（本 PR）**：`random-tables.ts` 移植全套机制——五池 IPA 常量、连读音变规则、元音亮/暗组（机制留引擎）；`SeedProfile`（权重/强制池/count/修饰符）进 `namePools` 内容面新字段 `seedProfiles`（种族数据住 pack，容错解析：坏 profile 整条丢弃）；修饰符管线（首尾偏好/辅音连缀平滑/元音亮暗/音变/相邻去重）忠实移植；`randomNameSeed(race, count)` 公开入口（未知种族回退 defaultRace，无 profile 返空数组）。新工具 `random_name_seed`（char_gen 白名单，count 钳 1-3，空 profile 时带 hint 提示改用 random_name——别让 AI 对着空结果自编音素）。
- **内容仓**：`name-pools.json` 加 11 种族 seedProfiles（世界书 raceProfiles 原值，`亡灵(智慧体)` 键对齐池键 `亡灵`）；char_gen systemPrompt 加「命名规则」节（阶级格式 + 种族特化 + 防撞名）+ 工具清单/工作流/自检/示例四处接线（含「绝对禁止自己编造名字」改为「必须来自种子创名或工具返回」——原措辞会和种子创名打架）。
- **公开仓中性面**：占位 `name-pools.json` 铺 6 种族 profile；中性版 agent-config 工具清单同步。
- `random_name` 固定池保留为快速兜底（防重名护栏继续生效）；种子创名的撞名防线在提示词层（对照 <已有角色> 名单 + 音素组合空间远大于固定池）。

测试：random-tables 新增 12 用例（形状/count 区间/强制池/零权重池/相邻去重/连缀平滑/多样性/钳制/回退/兜底/容错解析）+ agent-tools 3 用例（端到端/空 hint/白名单）+ 占位内容 1 用例；契约测试 6/6（pack 2.3.0）；8246 tests 全绿 · lint 0 · typecheck 0 · knip 无新增。两仓编码三判据过，密钥扫描 29 命中全为已知误报。

### map-path 属性测试 flaky 修复（via 分段求和的浮点分组差）｜ ✅ 已修（2026-08-15）

#105 合并后 CI 挂红：`map-path.test.ts` 的 fast-check 随机 4×4 网格属性测试「天数 = 全程时间加完取一次 ceil」低概率失败（expected 115 / received 114），本地 8/8 复跑全过——典型浮点 flaky，与 #105 改动无关（那次合并只是触发了跑 CI 的机会）。

**根因**：带 `via` 的查询里，`findPath` 把各段 Dijkstra 的总时**按段相加**（`(e1+e2)+(e3+e4)`），而测试的独立重算沿最终路径**逐边累加**（`((e1+e2)+e3)+e4`）。浮点加法不结合，两种分组会差出一个 ε；当总和恰好压在整数边界上时，`ceil` 把 ε 放大成整整 1 天的差。无 via 时两种算法的累积序本来就相同（Dijkstra 的 dist 就是沿路径序累加的），所以只在 via 查询上以极低概率爆发。

**修复**：`findPath` 的 `timeDays` 改为沿**最终 `tilePath` 逐边重算**（段只用来拼路径，不再贡献时间）——与「沿 tilePath 顺序把每条边加一遍」逐字节同源，Dijkstra 的段代价从此只承担搜索职责。修后本地连跑 15 轮属性测试全绿；8230 tests 全绿 · lint/typecheck/knip 干净。

### random_name 防重名（同名 NPC 撞车护栏）｜ ✅ 已修（2026-08-15）

来自 `fated-poem-debug-7c342726-1786792653553.json` 真机复现：主人发现同一存档两个男性 NPC 都叫「奥斯瓦尔德」。debug 追踪实锤——**两次都是 `random_name` 工具随机出来的**（客栈掌柜「奥斯瓦尔德·狼牙」在前一场会话、值班医师「奥斯瓦尔德」在这场，给定名 1/32 × 1/32 撞车），而引擎对撞名**零护栏**：`randomName()` 是裸 `Math.random` 抽池，工具层没喂已有角色名单，char_gen 的查重规则又是全名精确匹配（「奥斯瓦尔德」≠「奥斯瓦尔德·狼牙」→ 不触发复用），AI 照单全收。

修复（ADR-11：确定性去重归 Code，不指望 prompt）：

- `random-tables.randomName()` 加 `avoid` 参数：比较粒度是「·」前的**给定名**（已有「奥斯瓦尔德·狼牙」时，「奥斯瓦尔德」「奥斯瓦尔德·X」都算撞车），从候选池**剔除**后再抽（不是重抽循环——有放回抽 N 次有 (k/n)^N 概率全撞，过滤才是必然正确）；候选池被 avoid 全覆盖时退回原名池（空名比重名更坏，会打断 `<char_result>` 生成链）；avoid 为空时行为与旧版逐字节一致。
- `agent-tools` 的 `random_name` 工具把 `context.characters` 的名字喂给抽样器；工具描述同步声明「自动避开与已有角色重名」（D26 两个精确断言随之更新）。
- 姓氏**不参与**比较——两个 NPC 同姓在叙事上像同族，可接受甚至是特性。

边界外（未修，按设计保留）：story 正文里已起名的 NPC 走「正文优先」路径不经工具，撞名风险仍在 LLM 起名本身（模式坍缩），属提示词层问题另议。内容仓名字池（人类男名 32 个）比占位池（10 个）大得多，扩池收益有限。

测试：random-tables 新增 6 用例（给定名粒度 / 姓氏不比较 / 多名过滤 / 全覆盖退回 / 空串忽略 / 无交集一致）+ agent-tools 新增 2 用例（端到端必然抽出仅剩名 / 全覆盖退回非空）；8230 tests 全绿 · lint 0 warning · typecheck 0 错误 · knip 棘轮无新增。

### 战斗结算可见化 + dispatcher 战后重触发修复 ｜ ✅ 已修（2026-08-13）

来自 `fated-poem-debug-7c342726-1786779529164.json` 主人实战复现的三项问题（前两项为同一轮 debug 链的连环发现）：

1. **战斗打完 HUD 血量/经验不动（满血假象）** — 战斗终局的 `commitChatState` 只写 Dexie，而战斗链路（`store.startCombat → coordinator.start → startCombatV3`）不经过 `run()` 的 finally —— store 从不回读。导出快照（`refreshFromDb` 后）里 HP 1634→1329、EXP +2 其实都落库了，只是 UI 一直显示开战前的旧值。修复：`startCombatV3` 终局后回读一次（含 COR-02 存档切走守卫）。
2. **战后收尾轮又触发一场一模一样的战斗** — dispatcher 的 reasoning 白纸黑字：它看到任务详情残留的「对峙、一触即发」（战斗前写的过时文本）+ 正文里的战斗痕迹（尸体/焦痕/伤口），按「战斗已发生必须发 combat_trigger」规则判定要重演。三层修复：
   - 引擎：`AgentContext.recentCombat`（pipeline 终局记录，内存级；aborted 不记）+ `{{RECENT_COMBAT}}` 占位符渲染 `<recent_combat>` 事实块（名单/结果/回合数，缺席零 token，照 MAP_CONTEXT 口径），dispatcher 模板注入；
   - 内容仓 `request_dispatcher`：战斗判断节新增「已结算战斗的战后延续 → 不发 combat_trigger」规则（点名尸体/焦痕/搜刮/过时任务详情四种误判源）+ 自检第 11 条；
   - `CombatV3Result.aborted` 标志：放弃的战斗不算已结算，不拦下一轮正常触发。
3. **战斗结算数值不可见 + 摘要不可改（主人需求 D）** — 战斗终局先弹**结算确认面板**（CombatPanel 第三态）：上半数值卡（胜负/回合/经验/FP/战利品——解决"结算看不见"），下半可编辑摘要 textarea（预填 AI 摘要防乱写）。「注入正文」用编辑后文本；「放弃注入」只收面板（数值不回滚，落库不可逆）；aborted 不弹不注入。挂起兜底三层：`exitCombat` resolve(null) + GamePage 卸载定向清理（只清确认态，进行中战斗保持）+ confirm/discard 消费 resolver。

顺手修：`combat_v3.systemPrompt` 两仓漂移（2026-08-12 DM 定位改造只改了内容仓，公开仓 `public/data/defaults/agent-config.json` 未同步 → F5 联动测试挂红），外科手术式同步（1 行 diff）。

测试：新增 14 用例（pipeline 终局流程/store 确认态/panel 结算分支/registry 占位符）；8222 tests 全绿 · lint 0 warning · typecheck 0 错误 · knip 棘轮无新增。内容仓编码三判据过（U+FFFD:0 / ctrl:0 / JSON 可解析），pack 2.2.1 构建过契约测试 6/6。

### 地图 v1.1：旅程天数校准二轮 + 出行方式预览（2026-08-13）

**pack v1.1.0**（schema 变更：`travelRules.modes[]`）。跨三仓交付，设计修订注记见 `docs/planning/2026-08-11-map-system-v1-integration.md` §6.2 顶部。

- **出行方式预览**：编译脚本新持默认表（马车 1.0 基线 / 步行 2.0 ← faction uid 141「十至十四日徒步或五至七日麋鹿骑行」/ 骑乘 0.8 / 空艇 0.25，后两者设计值——全语料对空艇零天数真值）。引擎侧 `TravelMode` 类型 + `coerceTravelRules` 容错（坏条目整条跳过、id 首见胜、旧包空数组零影响）+ `MapRoute.timeDays`（取整前总时间——倍率乘在取整前再 ceil，UI 纯函数 `estimateModeDays`）。势力图路线预览加方式参考行（各方式天数并排展示；同日按主人裁定从可选 chips 改为**纯参考**，出发指令保持基线措辞不带方式——要坐什么玩家在输入框自己说）。方式**只进预览**，不进出发指令 / 寻路状态 / 存档 / MAP_CONTEXT（天数是锚不是判决，裁定 §12-5）。
- **校准二轮**（内容仓 + 地图仓）：渡鸦港→银帆城补海峡边（`adjacencies.csv` 277↔38，模型 4.29→2.45 天）；时钟塔城 / 诺瓦·瓦伦蒂亚城按世界书地理落图（MARKERS 聚落标记，辰钟省中部偏北 #75 / 瓦伦蒂亚公国 #141），校准对 12→14、skipped 归零。verify 棘轮收紧：`maxWorstRelError 3.3→2.4`、`maxSkippedPairs 2→0`、`pairCount 14`。已知诚实局限：「1~~2 天短程对」是一簇尺度离群（单独最优 k 0.126~~0.169 vs 出包 0.42），修法只能改 lore 天数或重画地理。
- **两处硬化**：编译默认 `kmPerPx` 0.7（粗校残留）→ 0.42（标定值）；`EMBARK_COST_DAYS` 改名 `EMBARK_COST_KM`（引擎自始按 km 等效除以陆行费率，旧注释「天」是错的；值不变，裁定保留近零现状——沿岸船只叙事上总可得，且海路 1 天真值容不下每登船加半天）。
- 新增门：内容仓 verify 校验 modes（≥2 种、id 唯一、恰好一个 factor=1 基线）。测试：地图相关 12 套件 453 绿（新增 coercion / timeDays / estimateModeDays / 组件链路用例）；`theme-store.fonts` 11 条 + `DeveloperSection` 2 条为**既有**红测（干净工作树复现，与本次无关，已另立任务）。

### 进度表长注归档（2026-08-13 迁自 `AGENTS.md`）

以下六条长注原挂在 `AGENTS.md` 进度表下方，按「指令文件只留速览，历史在这里」的规则**原文**迁入。🔴 其中〔工坊入口已开放〕一条是工坊/正则代码的**安全执行边界**，仍具现行效力，读工坊/正则代码前必读。

> 🔓 **工坊入口已开放（2026-08-04）**：首页「创意工坊」按钮的 `HomePage.vue` `WORKSHOP_ENTRY_ENABLED` 已置 `true`。以下执行边界（2026-08-01 安全审计，2026-08-03 视觉边界修订）**一条没变**，仍是读工坊/正则代码时的必读；唯一遗留缺口是**脚本没有 CPU 预算**（恶意规则可让那一个 iframe 空转，宿主页面不受影响）。SEC-02 已由 QuickJS 隔离后端收口；SEC-01 不再用 DOM 白名单牺牲 replacement 兼容，而是把每次富正则命中放进各自无 same-origin 的 `sandbox="allow-scripts"` iframe，并使用 `credentialless` + `no-referrer`；未命中正文始终由宿主原生文本面渲染，正则 CSS/布局无法触及普通正文或其它命中。代价是跨命中 DOM 查询不再兼容。外部 HTTP(S) 资源与原生网络 API 为兼容性刻意放行；form、popup、download、top navigation、嵌套 frame、parent DOM、应用 Dexie/storage 与 API Key 仍不可达，应用自有 `/api` 也拒绝 `Origin: null`。正则唯一持久权限是 Dexie v16 `regexStorage`：所有正则、信任级别与预览共享同一个不可信命名空间，iframe 内以同步 `localStorage` 镜像和 `window.regexStorage` 别名使用，跨 frame 持久化/广播；`sessionStorage` 仍只活在当前 frame，IndexedDB 不开放。规则可向远程或本地网络发请求，也可外传该命中的 replacement/capture 与 regex-namespace 数据，这是当前威胁模型明确接受的暴露。**但这套全开契约只给「用户自己装过的规则」**：模型输出里合成的 `<item_info>` / `<task_info>` 卡片是另一档（`BeautifierMatchSegment.origin === 'model'`）—— CSP 只放行带 nonce 的宿主引导脚本，卡片自带 `<script>` / inline handler 由浏览器拦掉，`connect-src 'none'`，也不注入 `regexStorage` 快照；样式/图片照旧，视觉不降级。理由是模型正文会被世界书/角色卡/工坊文案里的注入牵着走，不该顺带拿到脚本面与网络出口。2026-08-02 公共工坊快照为 303 项目 / 99 条正则（0 编译失败）：60 条外部资源规则不再降级，16 条 parent 耦合与 14 条宿主 API 耦合仍受限；storage 词法命中 8 条，精查为 5 项目 6 条 active + 2 条仅注释，active 均只用 `getItem`/`setItem`/`removeItem` 且现已兼容。脚本仍无 CPU 预算（入口开放后这条仍未补）；已装规则按存档启用状态运行。详见 `docs/reviews/2026-08-01-repository-review.md` 与 `docs/reviews/2026-08-02-workshop-regex-compatibility.md`。

> 🟡 **工坊 P4 已实施（B1-B5），真机走查未做**：以上游工坊页（`github.com/AkabaneSaki/myrepo`，本地克隆 `E:\Projects\myrepo`）为参照做的功能对齐。B1 封面代理链 + 类型徽章 + Cloudflare 错误码 + 加载更多；B2 我的项目 / 订阅与已装 / 审核徽章；B3 更新前改动预告；B4 投稿·编辑·上传·可见性·删除；B5 审核队列 + 管理员 + 日志。**三条与上游刻意不同**已写进各自文件头注释：不给没有基础标签的项目盖章成「系统」、diff 由已算好的安装计划派生（不重新归一化一遍）、权限判定只用于画不画入口（门禁在上游 403）。**真机走查（2026-08-02）**：B4 写侧（投稿上传 / 编辑 / 删除）与 P3 社交（点赞 / 订阅）已人工走过。B1-B3（封面链 / 我的项目 / 更新 diff）尚未专门走查。🔴 **B5 审核面无法自测（已搁置）** —— 当前账号 `isAdmin: false`，延后到拿到管理员账号再做。

> 🩹 **走查后修的三处**（fable 审查发现，均已补回归测试）：
>
> 1. **并发 toggle 互相抹掉** —— 节流键按（项目 × 动作）分开，点赞与订阅可同时在飞；而校正/回滚都拿**起飞时**抓的快照整份盖回去，后落地的会把先落地的成果重置回起飞前，失败回滚还会连累并发动作、并留下一个服务端从没记过的「幻影赞」。现在校正基线取**落地那一刻**的覆盖层，回滚只放回自己那一对字段（`workshop-social-store.ts` 的 `rollback`）。
> 2. **编辑表单从本地已装库取初值** —— 「我的项目」列的是作者名下全部项目、未必装过，查空就开出空表单，而「提交修改」是整份 PUT，一次没留神就把上游的简介清成空串、标签清光。现在 `WorkshopBrowseModal` 的 `edit` 事件转达**上游整行**，本地那份只做兜底。
> 3. **登录弹窗不验地址** —— `window.open` 吃的是上游响应里的一个字段：`javascript:` 会在与本源关联的上下文里执行（当时 API Key 仍在 localStorage），而弹窗刻意保留 opener（登录靠 postMessage），放行陌生域等于把 `opener.location` 交出去。现在开窗前过 `isAllowedLoginUrl()`：只放 https + 主机钉死 `discord.com` 与工坊 worker（含子域）。
>
> 🟡 **图像生成 v1 已实施（7 波 22 任务），真机走查未做**：`<scene_image>` 成为引擎认识的标记，story 在正文里就地插标记当锚点，Code 走「限额 → `image_prompt` 侧链把中文转 danbooru → NovelAI V4.5 出图 → 落库 → 就地渲染」。三档开关（off / manual / auto）默认 **manual**。设计 D1–D55 全文在 `docs/planning/2026-08-04-image-generation-design.md`，实施编排与实际偏差在同目录的 `-implementation-plan.md`。**上游链路已真机跑通（2026-08-04）**：合成冒烟（不走真实游玩，手工造 danbooru 场景串）打通「装配 → 三重冗余 → 同源 BFF `forward()` → NAI → 真实 zip → PNG」，1 角色与 0 角色各出图一张，1216×832，约 1.8 秒。三条此前只有自压 fixture 的假设现已实测：真实响应 zip（魔数 `50 4b 03 04`，单条目 `image_0.png`）、0 角色空数组上游接受、`ucPreset: 0` 出图正常。**仍未真机的是游玩链路**：story 产标记 → `image_prompt` 侧链 → 限额 → 落库 → 正文渲染 / CG 图鉴，全部只有单测。四条钱相关的铁则分别钉在四个文件里：自动档不追溯开火（`lib/game-pipeline.ts`）、限额在侧链之前（`image-quota.ts`）、「无记录 + auto」出按钮而不是去生成（`scene-image-view.ts`）、手动永不被判成不可用（`useManualSceneImage.ts`）。
>
> 🩹 **真机第一次成功出图时逮到的（2026-08-04）**：`parseNaiZip` 先判 `content-type` 含不含 `zip`，不含就 `bad-response`。NAI 实际报的是 **`binary/octet-stream`** —— 于是第一张**已生成、已扣 Anlas** 的图被我们自己扔掉，还报成「NovelAI 返回了看不懂的内容」。根因是**拿可变的 header 去否决不可变的字节**：现在一律先试解包，content-type 只进失败 detail。同一轮还发现 `NAI_ANLAS_RULES` 的免费额度是 **Opus 专属**却对所有账户生效（见上一条 commit）。
>
> 🩹 **游玩链路真机第一轮逮到的（2026-08-05）**：出图端点那格 Base URL 是**自由文本**，一格连坑两轮，而**两次报错都指着无辜的地方** —— 填成 `https://api.novelai.net`（NAI 的**文本/账户**域）时，那台机器上 `/ai/generate-image` 还活着（所以是 400 不是 404）但模型枚举停在 V3，于是它对一个完全合法的 `nai-diffusion-4-5-full` 回 **「model must be a valid enum value」**，看起来像模型名写错；改对域名却漏掉 `https://` 时，BFF 的 `forward()` 回 **「invalid X-Target-Base-URL」**，看起来像 header 坏了。裁定：**出图地址由代码持有，用户只填令牌** —— `scene-image-seams` 不再读 `endpoint.baseUrl`，API 配置里出图端点的「主链接」与「模型」两格直接隐藏（`isImageEntry`）。`image-client` 仍收 `baseUrl`（自建镜像/测试替身）并新增 `resolveImageBaseUrl`：补协议、剃掉 BFF 自己会拼的 `/ai/generate-image`、文本域**只报错不改写**。同一轮还确认「弹回首页」不可能是组件异常 —— 全仓没有任何程序化跳首页的路径，`currentView` 初值就是 `home` 且只活在内存里，所以那是**整页重载**（待再现时取证）。
>
> 🩹 **实施中逮到的两处**：① `blurByDefault`（D46 打码）**声明了但没人传**，整条功能是死的 —— 根因是只有单组件测试，那种测试能证明逻辑对、**证明不了有人供值**，现已补从 ChatFlow 真渲染到底的链路测试。② `data/defaults/agent-config.json` 里曾有 **47 个 U+FFFD 坏字符**（16 段 / 6 个 agent，其中一处落在闭合 XML 标签的标签名里）—— **已于 2026-08-05 修复**（实测 U+FFFD:0 / ctrl:0 / JSON 可解析），`tests/encoding-invariants.test.ts` 把三条判据变成了常驻 CI 断言。
>
> 🟡 **工坊 P2 已实施（T1-T6），真机走查未做**：世界书条目正文的 EJS 现在**会在提示装配期求值**（ADR-30 两轴契约：只读 `stats` + 共写 `vars`，冲突 AI 赢；动态条目沉底、静态前缀字节稳定）。全语料冒烟 509 条目 / 61 动态 / **0 回退**（能力面别名层落地后 7 → 0，白名单已清空；语料门现按 **Legacy 与 QuickJS 双后端**各自跑双向白名单，基线一致），回退条目原文注入不阻断。代码位内嵌的 ST 值宏（`{{roll}}`/`{{random::}}`）已在编译期降成沙盒调用（`rewriteCodeMacros`），uid 358 出列。回退率 / 缓存命中字节 / 跨回合链尚未真机验证，设计全文见 `docs/planning/2026-07-31-workshop-phase2-ejs-design.md`。

---

### 战斗结算修复 + 攻击卡片详情扩充 ｜ ✅ 已修（2026-08-12）

来自 `fated-poem-debug-7c342726-1786542815092.json` 主人实战复现的三项战斗问题：

1. **打完架没经验值** — v3 内核 `settle()` 只算 FP 净变动，EXP/战利品留给 coordinator 补（terminal.ts 注释明说的 TODO），但 coordinator 的 `toPatches` 只产 FP patch、且 EXP 从未实现。新增 `buildExpRewardPatches()`：`ally_win` 时按「被杀敌方 level × getCombatCoefficient(tier)」求和平分给存活玩家方角色，走 `update_character` + `metadata:{delta:true}`（与 craft_gen 同路径）。`fled`/`enemy_win`/`draw` 不给。
2. **`[系统] 部分状态未能写入: Patch set on users.fp: 未知操作: set`** — `toPatches` 用 `op:'set'`（不在 StatePatchOp 联合）+ `target:'users.fp'`（错误路径），被 state-manager 完全拒收 → FP delta 彻底丢失。更糟的是 `set` 是覆盖语义，fpDelta=0 时会把玩家 FP **清零**（幸好被拒收了）。改为 `op:'delta_variable', target:'profile.fp'`（与 craft_gen FP 奖励同 op/target），delta=0 时不发。
3. **战斗消息流缺「思考中」指示** — `CombatMessageFlow` 末尾新增低调转圈「思考中…」提示（照 ChatFlow 先例），条件 = 在战斗 + 非等玩家输入 + 非终局。`CombatPanel` 计算 `isCombatThinking` 传入。

**攻击检定卡片扩充**（主人反馈"信息不够"）：

- 投影层（`projection-ui.ts:aggregateAttackCard`）补投三个此前丢弃的字段：`dice`（原始 d20 骰面）、`postStep6`（评级修正后/DR 减免前中间值）、`intentionLevel`（意图层级）。
- `CombatActionCard` v3 详情区从 4 行（技能/检定/伤害/HP）扩充为：意图 / 检定（+骰值 note）/ 伤害（+`初始→修正→减免`分解 note）/ HP。骰值能让玩家看到"骰出来多少"，伤害分解能看懂"怎么算的"。
- 伤害分解 note 只在有中间数据且值不同时出现，不对简单攻击刷屏。

**宽度对齐**：`CombatMessageFlow` 的 `.narrative-body` 此前有 `max-width:90ch` 收窄居中，叙事文字比攻击卡片窄一截——去掉后两者同宽（战斗记录框本身已约束宽度）。

### 地图系统 v1（ADR-31）｜ ✅ 已实施 + UI 真机走查（2026-08-12）

设计与 14 条裁定：`docs/planning/2026-08-11-map-system-v1-integration.md`；
编排与偏差记录：同目录 `-implementation-plan.md`。一天内 W0-W4 五波全部落地：

- **引擎六模块**（map-pack/index/path/weather/context/runtime，全纯函数叶）+ 结构闸门
  （`map-*.ts` 禁中文字面量 = 换图零改码的机器保证）。玩家位置真源仍是位置路径，
  地块只是**落位**投影；混合通行图寻路（陆海同图 + via/avoid）；确定性天气（词汇随包）。
- **接线**：applySetLocation 仅玩家落位 + packStamp(contentHash) 自愈；跨天天气重断言
  （Code 兜底 AI 覆盖）；`sys.旅行目的地` → journey 旗；`$map` 双 EJS 后端；
  `runtime_geo_compact_data` 只读种子（uid 446 十五个月来首次真的有数据，顺手点亮了它）；
  `{{MAP_CONTEXT}}`（dispatcher 模板）+ 内容仓 uid 510（story，免疫预设短路）双渲染器；
  两处天气供值漂移（buildStatData / buildCapabilityInput）一并修复。
- **UI**：MapPanel 新「势力地图」页签（sample 渲染栈自包含移植：着色/RDP 边界/命中/
  路线预览/出发指令进输入框不自动发送）；顺手修了 schedulePersist 空壳（标记编辑此前从不落库）。
- **数据**：编译管线 CK3 mapdata → map-pack.json（310 块 / 12 气候档全 57 中层 /
  kmPerPx=0.42 最小二乘标定，12 组城际 5 组 ±30%、诚实的粗）；真实包落内容仓，公开仓中立占位。
- **真机走查逮到并修掉**：dev overlay 中间件把二进制当 UTF-8 读（provinces.png 首字节
  0x89 → U+FFFD 三字节，图不可解码）——「/data 全是 JSON」的假设第一次遇到 PNG 就碎了；
  新档 lastTileId 未设时地图整体锁死 → 补只读显示落位。
  实测：艾瑟嘉德 → 铁炉堡路线预览「约 6 天」vs 世界书 7 天（−14%，与标定报告一致）。
- **未走查**（无 API key / 面板 wasm 限制）：真实 AI 轮次（MAP_CONTEXT 进提示词、叙事落位、
  delta_time 锚定）与 EJS 条目浏览器内渲染 —— 链路测试与双后端语料测试背书，待日常游玩验证。

### 战斗主持人/DM 模式改造 + 战斗双 bug 修复 ｜ ✅ 已修（2026-08-12）

**两个真机 bug 修复**（来自 `fated-poem-debug-7c342726-1786503133122.json`，主人实战复现）：

1. **Bug 1 — 结算叙事必崩**：`CombatClient.chat` 接口契约（裸数组）与生产实现 `AgentClient.chat`（`{messages}` 对象）脱节，`narrateSettlement` 每次玩家攻击结算后调用必抛 `Cannot read properties of undefined (reading 'length')`（agentLog 实证，duration 1002ms 吻合 maxRetries 重试）。修：接口与调用点统一为对象形状（`combat-v2-types.ts` + `coordinator.ts`）。**结算结果句此前从没成功生成过。**
2. **Bug 2 — 第二次攻击闪退**：玩家攻击槽耗尽后再点攻击 → 内核 `SLOT_EXHAUSTED` → coordinator 熔断（`steps>3`）→ abandon 整场（debug 的「战斗被放弃」= 页面闪退）。根因是**把玩家的误操作当系统故障熔断**。修：玩家侧 `SLOT_EXHAUSTED` 不熔断 → emit `v3_rejection_notice`（store 推提示行）+ 重新等待玩家输入；敌方 AI 侧熔断保护保留。UI 侧攻击槽耗尽时禁用普攻/技能 Tab + 行内提示。

**主持人/DM 模式改造**（设计纠偏）：

- 原设计把 `combat_v3` 定位为「敌方专属决策器」（systemPrompt 明文「只控制敌方、绝不替玩家做决定」），玩家侧走 UI 直连 Command / 正则解析，完全不经 AI。主人确认这偏离了 DM 的本来定位——`combat_v3` 应是**战斗主持人**：一个持久会话贯穿全场，既解析玩家意图、又扮演敌方。
- **engine**：`routeEnemyCommand` 泛化为 `routeHostCommand`（同一持久会话，buildUserContent 按敌我构造消息）；新增 `routePlayerIntent`（【玩家意图】文本 → 主持人理解 → `declare_*` 工具 → Command）。`decideForUnit` / `routeRequiredInput` 玩家分支优先走 `waitForPlayerIntent` 意图文本桥，测试未注入时回退旧 Command 路径。
- **桥接**：`RunCombatV3Opts.deps` 新增 `submitPlayerIntent` / `waitForPlayerIntent`；game-pipeline 接两路 pending resolve（意图 / Command 互斥）。
- **前端**：`store.submitCombatIntent(text)`；`CombatActionBar` 拼装不再产 Command，而是格式化自然语言（「我方艾萨使用技能火焰术攻击骷髅兵」）→ `submitCombatIntent`；自由文本原样交主持人；结束回合也走意图文本。
- **systemPrompt**（两仓 agent-config.json 同步改写）：敌方专属 → 战斗主持人（玩家轮次忠实解析玩家意图、敌方轮次扮演敌方、结算演绎、终局摘要；禁止替玩家发明行动 / 篡改意图）。
- **测试**：coordinator 新增 `routePlayerIntent` 直捣 ×2 + store 端到端「意图文本 → 主持人 → Command → 内核」链路 + `submitCombatIntent` 桥 ×2 + CombatActionBar 意图文本化重写。全仓 7675 tests 全绿。

### 战斗真机 debug 8 项修复 ｜ ✅ 已修（2026-08-12）

来自 `fated-poem-debug-7c342726-1786525609627.json` 主人实战复现的战斗问题，全部定位并修复：

1. **攻击卡片标题显示 UUID** —— `CombatActionCard` v3 分支直渲 `attackerId/targetId`（生产路径是角色 UUID）。修：`units`（id→name 名字字典）三级透传（CombatPanel → CombatMessageFlow → CombatActionCard），`v3Summary()` 反查名字、查不到回退 id；测试 fixture 补真实 UUID 形状钉住。
2. **火球术伤害偏低（~300 应 ~670）** —— 两层根因：
   - ① 主角初始技能缺 `skillPower/relevantAttribute/damageType`：断点不在 item_gen 生成，而在**落库两处透传遗漏**（`item-gen-chain.ts` 的 add_skill patch、`state-manager.ts` 的 applyAddSkill 白名单都没带三字段；2026-08-04 skillPower 修复漏了这两处）。已补透传 + 全链路测试。
   - ② 装备 stats 键中英不匹配：item_gen 产中文键（`攻击`/`防御力`），战斗读英文键（`atk`/`defense`）→ weaponAtk 恒 0、defense 恒 10。修：`characterToCombatParticipant` 加 `statNum` 多键兼容（英文优先、中文兜底），存量存档零迁移。
3. **骰池刷新中断玩家动作** —— 玩家攻击撞骰池耗尽（BeginOutput）时被中断命令被丢弃，续骰后重问玩家需重新输入。修：coordinator BeginOutput 分支把被中断命令以新 commandId（防幂等缓存死循环）排在 SupplyDice 之后重放，SlotConsume 相位守卫精确覆盖「玩家攻击被中断」；auto 相位骰尽保持既有行为。
4. **敌人逃跑闪退** —— 三处耦合根因一并修：
   - ① Flee `cost:'both'` 被攻击槽卡死：Flee 解耦为 `cost:'none'` 不占槽。
   - ② 敌方侧 rejection（SLOT_EXHAUSTED 等）落 `steps>3` 熔断 abandon（Bug 2 只修玩家侧）：删除熔断出口，统一降级 PassAttack 推进 + emit `v3_rejection_notice`。
   - ③ 逃跑成功语义错误（一个敌人逃跑=整场结束）：改为 `removeUnitIds` 移出战斗列表（`UnitDespawned('fled')`），终局交给 `checkTerminal`（单敌人→玩家获胜、多敌人→继续）；顺带修 `consumePlayerCommand` 漏透传 `biz.removeUnitIds` 的隐藏 bug（逃跑成功=白跑）与 `checkTerminal` 空战场返回 null 的卡死分支。

**验证**：全量 7704 tests 通过（+8 回归用例）、typecheck / lint 全绿、编码闸门 U+FFFD 0。

### 设置 store 启动任务绕开密钥保护闸门 ｜ ✅ 已修（2026-08-10）

追 `settings-store.test.ts` 那条负载敏感偶发失败时挖出来的**真实数据丢失缺陷**。

**根因（一个，两个症状）**：store 构造期那个 `setTimeout(0)` 启动任务，
① 用**裸 `localStorage.setItem`** 落盘，绕开了 `saveNow()` 的 `settingsPersistenceEnabled` 闸门；
② 是**无主**的 —— 不随 store 销毁取消。

**症状 1（生产，会丢数据）**：老档案的 API Key 唯一副本还在 localStorage，
`settingsPersistenceEnabled` 要等 `initApiSecrets()` 把 Dexie 那份**回读验证**过才放行。
而这个启动任务只要撞上一个 `presets` 键（连空数组都算，`migratePresetsMirrorToDexie` 的早退分支
也会 `persist()`）就会在验证之前把**脱敏后的** apiPool 写回去。此后 Dexie 若写不进
（无痕模式 / 配额 / IndexedDB 不可用），密钥就永久没了 —— 正是那道闸门存在的全部理由。
实测：构造 store、不调 `initApiSecrets`、推进几个宏任务，localStorage 里的 `sk-only-copy` 当场变成 `""`。

**症状 2（测试，那条偶发失败）**：任务落地时经
`loadAgentProjectDefaults → content-store → beautifier-store.refreshPresetRules` 调
`useSettingsStore().saveNow()` —— 而那个 `useSettingsStore()` 解析的是**当时活跃的 pinia**。
于是上一轮用例的启动任务，在下一轮 `beforeEach` 的 `await` 窗口里，把**上一轮**那份脱敏快照
写回了刚清空的 localStorage；新 store 构造时读到它，`apiPool[0]` 成了上一轮 `apiKey: ''` 的条目，
`saveApiEntry` 于是把新条目 push 到 index 1 —— 断言读 `apiPool[0].apiKey` 就是 `''`。
CPU 高负载把启动任务拖慢到刚好落进那个窗口，所以只在全量 + 竞争下复现。

**改动**

- 启动任务的 persist 回调改走 `saveNow()`（闸门恢复）。闸门关着时只在内存里删 `presets`，
  等 `doInitApiSecrets` 验证通过后那次 `persistRedactedSettings()` 一并落盘 —— 自愈，且幂等。
- 加 `onScopeDispose`：`$dispose()` / HMR 时 `clearTimeout` + 置取消位，任务不再写。
- 测试侧：`afterEach` 销毁 store；**`store_.clear()` 移到所有 `await` 之后、紧贴 store 构造**
  （窗口宽度归零，才是真正的兜底 —— 用例内部自建的 store 不归 `afterEach` 管）。

**验收**：两条新回归测试用宏任务推进**强制交错**，不靠负载；对 fix 前的代码**确定性变红**
（实测 2 failed），对 fix 后全绿。全量 **7529 passed / 9 skipped**，
并在原复现命令（全量 + typecheck:vue + lint + build 并行抢 CPU）下连跑多轮无失败。

### SEC-02 收口 —— 词条脚本迁入 QuickJS 隔离 ｜ ✅ 7527 tests 全绿，待真机（2026-08-10）

2026-08-09 审查唯一一条**越红线 ③**（窃取 API Key）的发现。`executeScript` 原先用 `new Function` +
13 个同名形参遮蔽，在**应用同源主线程**上跑 AI 产出的效果脚本 —— 文件里当年就写着
`({}).constructor.constructor("return globalThis")()` 能拿回真全局，并注明「正式接通前必须替换」；
而 Q-07 早已接通（读档 / 装卸物品 / 状态到期三条路都会执行），那句注释留到了审查当天。
逃逸之后 `indexedDB` → Dexie → `apiEndpoints.apiKey`，应用无任何 CSP，`fetch` 直接出网。

**改动**

- 新增 `script-backend.ts`（接缝 + `FailClosedScriptBackend` + 单例 + `installProductionScriptBackend()`）
  与 `script-quickjs-backend.ts`（QuickJS(wasm) realm 隔离，一次脚本一个 runtime+context，
  墙钟 50ms / 内存 32MB / 微任务抽干 / 句柄释放）。`main.ts` 在启动时装配，失败弹不消失的 error toast。
- `script-executor.ts` 的 `new Function` 路径**整段删除**，那句过期注释一并删掉。新增 `$call` 深度护栏（8 层）。
- 🔴 与 `ejs-backend.ts` **刻意不同：不留 Legacy**，`setScriptBackend` 也不导出 ——
  脚本执行面就是 SEC-02 本身，留一个可安装的 `new Function` 等于把刚拆掉的枪放回抽屉。
  装不上 = **fail-closed**（脚本一行不跑），不回落。

**兼容性（这次改动的全部风险所在）**

guest 面由后端**从 `buildSandbox()` 推导**，不另列名单；宿主闭包一行没改，所以 `_parentScripts`
盖章、`$call` 递归合并、`$event.on` 的 handle 编号仍在宿主侧原样发生。既有 54 条 script-executor
用例**未改一行断言**即在真隔离上通过。宿主全局仍显式遮蔽成 `undefined`（保真旧的形参遮蔽，
`if (window)` 这类防御性写法不至于整段中断），但 `Function`/`globalThis`/`eval` 刻意不遮蔽 ——
在 realm 里它们够不到宿主，留着更兼容。另补了 QuickJS 不自带的 `console` 门面。

**实测验收**（`script-quickjs-backend.test.ts` 19 条，含反假绿哨兵）

构造器逃逸只拿到 guest 全局（用只存在于宿主的哨兵证明拿不到宿主 realm，且**对照实验确认旧实现
确实把哨兵值原样交了出来**）· `fetch`/`indexedDB`/`XHR`/`WebSocket`/`process`/`require` 全不可达 ·
`while(true)` 53ms 被中断且不毒化后端 · 脚本间零泄漏（含内建原型）· guest 改原型不波及宿主 ·
每次执行约 0.47ms（200 次 93ms）。

闸门：tsc / vue-tsc / eslint / **7527 passed·9 skipped（294 文件）** / `vite build` 全绿；
knip 相对干净树**零新增死代码**。

> ✅ 上述改动放大出来的那条 `settings-store.test.ts` 偶发失败已定位并修复，见下一条。

### 升级/升层属性点系统 —— 引擎自动发放 + UI 自由分配 ｜ ✅ 待真机（2026-08-10）

ADR-11 补课：此前 `level`/`tier` 只有 AI 经 `update_character` 一条改动路径，「升级送点、升层加属性」没有任何确定性逻辑。现在归 Code：

- **升级发点**：玩家角色 `level` 提升 N 级 → `freeAttrPoints +N`（`applyUpdateCharacter` 落地后钩子，仅 `type==='player'`）。
- **升层加属性**：玩家角色 `tier` 提升 N 层 → 五维各 +N，按**新层级** `attributeCap` 封顶；钳制只封顶不回削（delta 五维加法不钳上限，已超上限的属性升层时不得被静默压低）。
- **双重发放 guard**：AI 在同一 patch 里显式写了 `freeAttrPoints` / `attributes` 时对应自动发放跳过；降级降层不回收；NPC/怪物/召唤不发。
- **分配入口**：新模块 `src/core/character/attribute-allocation.ts` 的 `allocateAttributePoint(saveId, charName, attr)` —— 校验点数 > 0 与层级上限，经 `commitChatState`（ADR-21 唯一写入口）提交 delta patch `{attributes:{[attr]:1}, freeAttrPoints:-1}`；patch 刻意不含 `level`/`tier`，分配永不触发自动发放。
- **UI**：`StatusOverview.vue` 属性区在 `freeAttrPoints > 0` 时出「自由点 N」徽章 + 每维「+」按钮（达层级上限禁用带 tooltip，层级配置未知不禁用）；单飞请求防最后一点双花；失败走既有 toast。`game-store.allocateAttrPoint` 成功后 `refreshFromDb()` 回读。

测试：state-manager +8 条 / attribute-allocation 新建 7 条 / game-store +5 条 / StatusOverview.attrpoints 新建 7 条。全量 7369 passed / 9 skipped，tsc、vue-tsc、eslint 全绿。真机走查未做。交接文档：`docs/archive/planning/2026-08-10-level-attr-points-handoff.md`。

### 战斗 Agent 会话模式改造 ｜ ✅ 7397 tests 全绿，待真机（2026-08-09）

设计: `docs/planning/2026-08-09-combat-agent-session-revamp-design.md`（决策调查在
`-design.md`，实施编排在 `-implementation-plan.md`）。lean-delegation 波 1-6 / T1-T17，
**7397 tests 全绿（288 文件 / 9 跳过）**。真机 debug 暴露的 8 个战斗问题本轮修复。

**核心改造（引擎侧 `src/core/combat-v3/`）**

- **持久会话（§2.1）**：整场战斗一个 client + 一条消息数组贯穿，system 只发一次、
  前缀稳定 → LLM 前缀缓存命中。回合压缩不做（战斗不会拖很久）。
- **工具链规范化（§2.2-§2.3）**：查询类（get_combat_state / get_character /
  get_inventory / get_unit_detail）与命令类（declare_attack / declare_action /
  pass_slot / flee / submit_adjudication / write_summary）**分流**——查询返回数据、
  命令产 Command，两者永不混淆。根治「查询工具被误当 Command 静默 pass」。get_character
  加 skills+装备字段；新增 get_unit_detail（五维+技能+装备一把抓）；get_hp_percent 删除。
- **submit_adjudication 补执行端（§2.4）**：toolCallToCommandSync 加 case → Adjudicate
  Command → 已就绪的内核 evaluateAdjudication 六步验证链（divinity≥5 法则级门槛）。
- **结算演绎（§2.5）**：数字即时（Code 卡片）+ AI 叙事补上——内核算完汇总结算事实串喂
  同一持久会话、AI 写一句结果句以 v3_narrative 流式进 combatLog；纯叙事增强不产 Command、
  不改状态、失败静默降级。
- **终局落库回写（§2.6）**：遍历最终 CombatState.units 按 characterId 匹配存档角色，
  覆写 hp/mp/sp/statusEffects，**与 FP patch 合并进同一次 commitChatState**（A2-1 整场
  只 commit 一次）；召唤物跳过。根治「战斗打完角色伤势不持久化」。否决方案 2（AI 报
  HP 交给 vars_update）——HP 是账务字段，数据字典铁律③。
- **system prompt 迁移（§2.7）**：coordinator 硬编码 125 字删除，改从 agent-config.json
  读 combat_v3.systemPrompt（持久会话适配版全文 1776 字，按时间线分章：开局/回合内/
  大方向/结束/演绎契约）。
- **write_summary 改造（T11）**：不再返回占位 Choose，真·终局摘要收集进
  CombatSessionHandle.summary，终局回注正文。

**前端侧（`src/ui/`）**

- **CombatPanel 重写 v3（§3.1/§3.3）**：四个组件改读 `v3ActiveCombat`（units 字典 +
  initiativeOrder 投影，不写 v3→v2 适配层）；单位卡片外层 HP/MP/SP/状态/战意 + 详情展开
  五维/技能。
- **v3_units_snapshot 事件（§3.4/T13）**：CombatOpened 后补发完整 units 字典 → store
  填充 v3ActiveCombat.units。根治「面板弹出来是空的」。
- **玩家输入桥时序修复（T15 根因/T16）**：`setCombatCoordinator` 提前到 runCombatV3
  **之前**（此前玩家首决策永久挂起）+ `v3_awaiting_player_input` 补 emit 源（player 阵营
  路由时 emit，敌方不 emit）。
- **玩家输入 submitCombatCommand（§3.2/T14）**：四步拼装直接产结构化 Command；
  自由文本过新增 `parsePlayerInput` 规则解析器（6 类规则 + 明确拒绝，绝不静默 fallback）；
  移除 v2 submitCombatInput。
- **跳过/重开战斗（§3.5/T16）**：进战斗前 createSnapshot('pre-combat', totalTurns)；
  「跳过战斗」（无经验可自由编写战斗过程）与「重开战斗」（restoreSnapshot → 重触发
  combat_trigger）按钮带确认弹窗。

**Bug 修复清单（设计 §四，8 项）**

| #   | 问题                                           | 修复                                      |
| --- | ---------------------------------------------- | ----------------------------------------- |
| 1   | 战斗 Agent 提示词缺失（125 字硬编码）          | §2.7 迁 agent-config.json + 补全 1776 字  |
| 2   | 查询工具被误当 Command（get_character → pass） | §2.2 查询/命令分流                        |
| 3   | 战斗面板不弹出（v3_combat_started units 空）   | §3.4 + T13 v3_units_snapshot + 输入桥时序 |
| 4   | v3 数据流未接进 CombatPanel                    | §3.1 组件切 v3 数据源                     |
| 5   | 阵营误判（非 player 全当 enemy）               | 已修（allies/enemies），待真机验证        |
| 6   | submit_adjudication 静默变 pass                | §2.4 补执行端                             |
| 7   | 战斗 HP/MP/SP 不落库                           | §2.6 终局覆写回写                         |
| 8   | get_hp_percent 冗余                            | §2.2 删除                                 |

🔴 **未做真机走查**：战斗面板弹出、敌方 AI 决策、结算演绎、跳过/重开战斗均为测试验证。
顺手发现未动的问题：① `users.fp` 的 FP patch 在 StateManager 无 handler（全仓仅一处，
疑似 FP 从未真正落库）；② UI 侧 abandon（handle.abandon 塞 PassAttack 回 pendingResolve）
不会真正终结旧战斗，被放弃的战斗在后台空挂、下一场会顶掉旧句柄（既有 abandon 机制设计限制）。

### Phase 7e 八套主题完整融合 —— 响应式边框归属与 16:9 真机矩阵 ｜ ✅ 完成（2026-08-08）

以已打磨的青花瓷与血色玻璃窗为结构基准，完成羊皮纸、翡翠、月白、极光、星仪、青铜、夜樱与深海八套游戏页主题。根因修复不是逐分辨率补丁：各个实时 DOM 区域统一拥有自己的边框和接缝，背景素材只作为区域内等比裁切的纹理或装饰，不再让带框 16:9 大图与响应式 UI 争夺边界。翡翠版本移除非等比拉伸；极光左右栏恢复真实半透明磨砂；所有主题的输入区、导航栏、叙事区和状态栏接缝均收进所属布局区域。

验证覆盖 `1440×900`、`1920×1080`、`2560×1440`、`3840×2160`、`1680×1050`、`3440×1440` 六档视口，八主题共 48 组几何审计全部通过；另走查输入聚焦、导航收起、装备分页与展开条目，浏览器控制台无 warning/error。新增主题表面归属回归测试 11 条；全套验证为 286 个测试文件、7336 passed / 9 skipped，TypeScript、Vue typecheck、lint 与 production build 全绿。视觉证据和逐轮差异记录见 `docs/archive/design-qa.md`，方向裁定见 `docs/planning/2026-08-08-selected-theme-directions.md`。

> > > > > > > origin/master

### 图像 v2 — ComfyUI 本地后端 + 提示词方言系统 ｜ ✅ 真机全过（2026-08-08）

设计: `docs/planning/2026-08-08-comfyui-image-provider-design.md`（C1–C16）。
分支 `txt-2-img-comfyui`，5 波交付，**7252 tests 全绿**。

**两件事，仅此两件**: ① ComfyUI 作为第二个出图后端（本地跑模型、零费用）与 NovelAI 并存可切换；
② **提示词方言**系统——本地模型分 danbooru 标签系与自然语系两大吃法，侧链提示词与装配方式
必须能整套切换。真正的提示词内容住私有内容仓，本仓只带最小可用的占位方言。

**头条决策**

| 决策    | 裁定                                                                                                                                                                                                                                                               |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| C1      | 分叉线 = `ImageProvider` 接口 + **能力位**（`supportsCharacterSlots` / `costModel` / `defaultTimeoutMs`）。store / 队列 / 七态真值表 / CG 图鉴 / 记录 schema 全部共用，一份不复制                                                                                  |
| C2/C3   | 方言与 provider **正交**，用户独立选；方言拥有**整个装配契约**（分隔符/归一化器/外貌渲染器/世界·分级·人数三段/负向支持/画质后缀/基础负向/构图词/systemPrompt）—— 只换 systemPrompt 仍会给 krea2 螺栓上六段 danbooru                                                |
| C4      | 方言是**纯数据 + 封闭旋钮集** = 内容注册表**第 7 面** `imageDialects`（`data/content/image-dialects.json`，pack 可整份替换）。私有仓不能跨边界发代码                                                                                                               |
| C5      | 内置两条（`danbooru-anime` 从 agent-config **逐字节搬运** / `natural-prose` 刻意单薄的占位）；`agents.image_prompt.systemPrompt` **退役删除**                                                                                                                      |
| C6      | 覆盖按**方言 id 键控** `imageDialectOverrides[dialectId]`，空 = 回落方言 JSON。🔴 全局单份覆盖会把 danbooru 调优带进 prose 档，静默废掉整个特性                                                                                                                    |
| C7      | 角色槽是 **provider 能力不是方言属性**；无槽后端由装配层压平（方言作者声明一个后端没有的能力，败法是静默丢角色）                                                                                                                                                   |
| C10–C13 | BFF 三条透传路由（prompt / history / view，全复用 `forward()`）；工作流 = 用户粘贴的 API-format JSON + **解析后按值替换**；失败新增 `workflow`（不可重试）与 `execution`（可重试）两类；轮询 `/history` 不做 WebSocket，超时 per-provider（NAI 120s / Comfy 600s） |
| C14     | 记录盖 `provider` + `dialectId` 戳（缺席读作 novelai + danbooru，老记录免迁移）；重画 = 用当下配置，方言不匹配则**不继承缓存场景串**、重跑侧链                                                                                                                     |
| C15     | prose 方言下只有标签形式的老预设**跳过**（不做跨方言降级），配套堵洞：`ComposedPrompt.warnings` 此前产出后全仓无人读 —— 现落库 `composeWarnings` 并在设置页角标 + CG 详情页说明                                                                                    |
| C16     | ComfyUI 地址住 provider 袋、**不进 API 池**（池建模的是带 key 的远端服务；且这格填错的败法是诚实的 connection-refused，不是 2026-08-05 那格误导过两轮排查的上游错）                                                                                                |

**两处 🔴 提前钉死的坑**：`POST /prompt` 会带着 `node_errors` 返回 **HTTP 200**——只看状态码
的分类器会去轮询一个永不出现的 prompt_id、最终报成超时（与 v1「content-type 撒谎扔掉付费图」
同形状）；占位符**在解析后的对象上按值替换**，原文字符串替换会被提示词里第一个引号打断 JSON。

**波次结构**

| 波  | 内容                                                                                                     | 决策                 |
| --- | -------------------------------------------------------------------------------------------------------- | -------------------- |
| 1   | `types-image` 方言/能力位/失败两类/记录戳 + `image-dialect.ts` 容错解析 + 内容注册表第 7 面              | C1/C4/C12/C14/C15    |
| 2   | `composePrompt` 方言参数化（含逐字节金测试）+ ComfyUI 传输全链（纯函数层 + 客户端 + BFF 三路由）         | C3/C7/C15 + C10–C13  |
| 3   | 设置全面重构为 per-provider 袋 + `image-settings-migration.ts` 一次性迁移                                | C8                   |
| 4   | seams 的 provider 分叉 + `PROVIDER_CAPABILITIES` 唯一能力表 + 限额按 costModel 拆分 + 方言感知重画       | C1/C5/C6/C9/C14/C15  |
| 5   | 设置页（后端/方言选择器 + per-dialect 覆盖编辑器 + `hide-prompt`）与游戏页（CG 详情告警 / 重画方言提示） | C2/C6/C9/C14/C15/C16 |

**两处用户明确推翻我的推荐（如实记录）**

1. **C8 设置全面重构**而非平铺字段旁挂 —— 接受一次真实迁移的风险，换对称的形状。
2. **C9 本地后端完全不设 L1/L2 限额**而非降档保留 —— 接受失控循环压满本地 GPU 的可能，
   换「本地免费就该无上限」的直觉一致性。L3（同回合去重）恒开是对偶后补上的正确性底线。

**真机走查（2026-08-08，实机 ComfyUI 0.27 + anima-aesthetic-v1.1）**：
✅ ComfyUI 全链路 —— 标记渲染成手动按钮（D37 title+intent）→ 限额放行（local）→ 侧链无
LLM 端点如实失败（D42 两出路）→「自己写提示词」→ 重画经 seams comfy 分叉 → BFF
`POST /prompt` → 5 次 `/history` 轮询 → `/view` 取字节 → 1216×832 落正文（%width%/%height%
从共享设置流进工作流）→ CG 图鉴含 后端/方言/seed 元数据 + composeWarnings 行（C15）。
✅ danbooru ↔ prose 切换 —— 提示词卡标签、三个覆盖框、extra-negative 可见禁用整套跟着换（C6）。
✅ 设置迁移在真实档上出新形状；用户工作流（UNETLoader + qwen CLIP/VAE 子图重建）值级替换实测。
🩹 走查逮到一处：生成中的「中止（本次仍会计费）」对本地后端撒谎 —— 现按**记录上的**
provider 判（在飞那张按它自己的后端计费，不按当前设置），comfy 记录只说「中止」。
✅ NovelAI 回归（2026-08-08 补）—— `scripts/nai-regression-smoke.ts` 走生产路径
（方言解析 → composePrompt → buildNaiRequest 三重冗余 → generateNaiImage 真实客户端 →
BFF → NAI）一次生成过：4.2s / 1.86MB PNG / content-type 仍是那个说谎的
`binary/octet-stream`，字节权威原则再次兜住。🔴 token 是免费额度（约 30 次），
这个脚本**不进循环、不进 CI**，手工按需跑。
另记一条真机线索：视图曾**非重载**弹回首页（Pinia 存活而 currentView/activeSaveId 被清）——
「弹回首页」有程序化路径，与此前「只可能是整页重载」的结论矛盾，待取证。

**PR #69 审查轮（2026-08-08）**：4 台并行审查逮到 **8 major** + 若干 minor，波 1×5 + 波 2×1
并行修复，每条都带回归测试。八条按「不修会怎样」记：配额跨后端记账（本地免费画的图顶满
NAI 每小时额度，账单上一分钱没花）· 队列中途切后端绕过限额（准入判 local、执行改道发 NAI，
一条都没过花钱那道闸）· 记录印章过期（重画拿当下设置装配，与手里那串提示词不同源）·
v1 提示词单点（兜底方言 systemPrompt 留空 → 侧链跑在 agent-templates 的一行 stub 上，
五条 v1 规则一条不剩，静默）· 跨方言覆盖污染 · ComfyUI 对象型错误被丢（`node_errors`
不是字符串就当无错，去轮询一个永不出现的 prompt_id）· 超时错误指错凶手 · 内容就绪守卫失效。
波 2 收尾另修一处：ComfyUI 的 blob 类型照 PNG 写死，`SaveAnimatedWEBP` / JPEG 收尾的工作流
落库即假账（CG 图鉴按 mime 派生的下载扩展名给出打不开的 `.png`）—— 改为照上游 content-type
标注（仍只作标注、不进判据），NAI 恒 PNG 不变。并补一条 GamePage 缝接线测试：
`rawDialects` 与方言 systemPrompt 两行都是类型上可选的，删掉任一行 tsc 照过、行为静悄悄
退回 v1（`blurByDefault` 当年的死法），现在删哪行都红。

---

### 内容-引擎分离 R1-R4 全部完成 ｜ ✅ v1.3 闭环（2026-08-07）

**R1 内容归家**：新私有内容仓 `fated_poem_independent_assets`（GitHub private，
`_private-staging/` 完整等价树迁入，100 文件 136MB）；🔴 全树密钥/PII 扫描首跑抓到
2 个真实 API key（deepseek + siliconflow——后者正是 T0.1 说的公开历史 key）——已 gitignore
排除；84MB 对局导出按主人裁定删除（价值已提炼进战斗样本/agent 分析，README 留记录）；
`tools/scan-secrets.mjs` 常态化。

**R2 pack 构建器**：`tools/build-pack.mjs`——schema 组装 + 编码门 + **D10 黑名单硬拦**
（Overlord / Fate=圣杯战争 / HP=踏星仪式三条 franchise 背景——HP 是化名「雾晶学院/魔法帽」，
靠 git 历史溯源定位）+ provenance 标记（kitsch/D35③ 授权未决）+ 逐节 SHA-256 + 自检。
产物 3.31MB（预估 3.2MB 吻合），15 本世界书 509 条（与设计 max uid≈509 吻合）。

**R3 真实 pack v1.0.0 + 分发**：契约测试（`POEM_PACK_FILE`）全绿——validate 0 error /
新鲜播种 0 冲突 / 编辑冲突路径活着。Release `pack-1.0.0` 已发内容仓；
`MIGRATION.md` 测试者迁移公告（四降级面：美化 22 条/地图标记/捏人目录/曲库 zip 通道）。

**R4 真机三走查**：占位演示环路 / 装包全链路 / 存档迁移全过（主人 2026-08-07 真机）；
key 轮换确认（验收 #7 勾掉）；可选扫尾三处语料文档（ARCHITECTURE 世界观半部 /
combat-v3-stress-test / narrative_context_example）移私有仓——工作树不再有正文级世界观语料。

**真机修出的四个引擎缺陷**（全部合入 master + 回归测试）：

| PR  | 缺陷                                                 | 根因                                                                                                                                                                                        |
| --- | ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| #49 | 装包失败零日志                                       | DataSection 空 catch 吞错，只弹 toast                                                                                                                                                       |
| #50 | 装包 DataCloneError「#<Object> could not be cloned」 | `packPending = ref(raw)` 被 Vue 深代理成 Proxy → savePreset(Proxy) / contentPacks.put(Proxy) 落库失败（Q-16 detach 纪律的漏网点——世界书有 detach，presets/整包没有）                        |
| #51 | 装包后美化规则仍是占位 5 条                          | ① boot 竞态：beautifier.init 先于 pack provider 注册，之后没人刷新 ② pack 规则缺字段归一化（`defaultEnabled` 未转 `enabled` → 全判不激活）                                                  |
| #52 | 地图加载失败（12.48MB 图源 30 秒超时中断）           | `MAP_OPEN_TIMEOUT_MS=30000` 砍掉慢网下载 + 只有内存缓存每次刷新重下 → v21 `mapBlobs` 字节本地化 + 下载不设超时 + 进度显示                                                                   |
| #54 | 记忆每轮不落库（7 轮只有 1 条）                      | memory_summary 默认 prompt 教模型「剧情事件/时间为空时 hiddenLine 留空」，而解析器按 Q-03 裁定弃掉空 hiddenLine 的整条记忆 —— prompt 改为必写非空兜底句 + 契约回归测试（私有内容仓同修）    |
| #55 | 进存档对话不自动滚到底                               | ChatFlow 只 watch messages.length：进存档是整数组替换（长度不变不触发）、挂载时消息已就位也不触发 —— 补 onMounted 滚动 + 数组引用 watch                                                     |
| #57 | 快照回退角色不回退 / 对话流只回退不恢复              | ① refreshFromDb 角色同步是合并语义（内存独有角色保留）→ 恢复后角色整表替换 ② 快照不存 messages，恢复只能按 turn 截断 → 新快照随拍消息、恢复整体覆写（向前恢复成立，旧快照兜底截断）         |
| #58 | char_gen 性格编码格式错误（WoAgy(F)）                | 旧版 prompt 广告白名单外幻影工具 call_item_gen → 模型一调报错即放弃全部工具、手编随机值 → 未知工具报错改可行动文案（引导写 XML 请求区块）+ 默认 prompt 工具白名单契约闸门（私有内容仓同修） |

| PR | 缺陷 | 根因 |
**R1-R4 之后补的一处仓库面缺口（2026-08-07）**：波 4 交换时顺手删掉了
`reference/workshop-reference/` 与 `reference/_local-notes/` 两条 ignore（留下两条无 pattern
的孤儿注释）。当时理由成立——`reference/` 整树已离场；但 R1 之后**真实内容会回到本机**
（设计 v1.3 写明可从 `2afc23c` 提取，私有内容仓也发整树），于是这些路径变成
「未跟踪且未忽略」，`git add -A` 一次就能把正文级语料推回公开仓。守门测试按 D32 只扫
`public/data/**`，扫不到这一面。现补一张恢复面防误提交网：`/data/`、`/reference/`、
`tests/agent-framework/`、`worldbook-ejs-corpus.test.ts`、四个内容工具脚本；同时删掉被它
覆盖的三条旧规则（`data/worldbooks/_batch_*`、`.api-config*.json`、两条孤儿注释）。
`git ls-files -i -c` 为空——没有任何已跟踪文件因此被忽略。

---

### 内容-引擎分离 波 4 + v1.3 缩减裁定 ｜ ✅ 波 4 完成（2026-08-07）

**波 4（PR #45，T17 原子交换 + T18 守门）**：真实内容全部离树（15 本世界书 / agent-config /
美化规则 / 目录七件 / `regex-remote-snapshot` / `reference/` 整树 / agent-framework 语料 /
`worldbook-ejs-corpus.test.ts` / 四个内容工具脚本，共 -172,726 行），占位内容落
`public/data/`（URL 不变）；`vite.config.ts` 换 `POEM_CONTENT_DIR` 条件 overlay +
`configurePreviewServer` 挂 BFF；新增守门 `tests/no-world-content.test.ts`（词表轴钉
`public/data/**` + 体量轴）与契约 `tests/contract/pack-install.contract.test.ts`
（`POEM_PACK_FILE` 门控）。CI 绿。真实内容暂存 `_private-staging/`（gitignored，仅在
执行 T17 的机器上；任何机器可从 `2afc23c` 恢复）。

**v1.3 缩减裁定（2026-08-07 主人）**：**不做开源发布**——本仓保持公开仅为让用户核验代码
无害；分离范围收窄至敏感内容本体（世界书正文/预设/提示词）。三仓拓扑（D1/D2/D4/D45）、
快照切仓（T25）、IP 专名清洗（T19/T20 大部）作废；私有仓与构建器缩水为「内容归家 +
本地构建脚本」。剩余工作重排为 **R1-R4**（内容归家 → pack 构建器 → 真实 pack v1.0.0 +
分发 → 真机三走查），聚焦用户导入路径；git 历史敏感内容永久公开被显式接受。
🔴 §5.8 时序现已生效：HEAD 是占位态，测试者拉更新即降级——真实 pack 必须先于他们更新可用。
详见设计文档文首 v1.3 节与实施计划 §6。

### 内容-引擎分离 波 2 + 波 3 —— 代码内 IP 数据驱动化 + 占位内容集 ｜ ✅ 完成（2026-08-06）

设计真源 `docs/planning/2026-08-05-content-engine-separation-design.md`（v1.2 / D1-D45），
编排 `-implementation-plan.md`（8 波 26 任务）。波 0（安全前置）与波 1（provider / pack 机制 /
agents 分层）已于 PR #36-#43 合入，本轮交付 **波 2（T8a + T8-T14）与波 3（T15-T16）**。

**波 2 —— 真实数据出代码，引擎只留 schema + 纯函数 + 注册表读取。**
本波结束时 app 行为与波前完全一致 —— 数据只是换了载体，这是「改造与搬家分离」的关键：
行为回归能在真实内容还在库里的时候就被发现，而不是等波 4 搬完家。

- **T8a（计划外补的前置）** —— 波 1 留下的注册表是**空骨架**，六面全 `undefined`，
  而波 2 七个任务都要往同一处灌注：这是计划没点名的唯一真实撞面。补
  `ensureContentRegistryLoaded()`（六面各自 fetch / 一面失败不拖累其余 / 永不抛 / memoize /
  已装 pack 经 `resolveSection` 继续赢），七个任务的文件面才真正互不重叠。
  卸载包后重拉占位 —— 否则卸个包捏人页与地图页直接空。
- **T8 捏人目录（D24）** —— `start-catalog-data.ts`（8704 行）删除，劈成
  `start-catalog-mechanics.ts`（机制）+ `data/content/catalog.json`（七池）。
  机制文件配了一条**导出名黑名单**结构闸门，防具体条目日后再漏回引擎。
  D9 起源印记区块改可选通用区块（没选就整块不出现，收尾指令不再留悬空的「展现其苏醒」）。
  🔴 Overlord / Fate / HP 三段背景**原样抽进 JSON** —— D10 黑名单在 pack 构建器执行，
  不在抽取时悄悄删，留审计痕迹。
- **T9 / T10（D25）** —— `location-db.ts` 921→292 行、`bloodlines.ts`、`random-tables.ts`
  数据清零走注册表，逐项结构校验、坏行丢弃而不是整表塌。顺带修了一个既有 bug：
  姓氏池为空的种族原本产出 `名·undefined`。
- **T11 地图 + 外链三清（D23）** —— MapPanel 的 `data/` 静态 import 断开（全仓 `src/` 下
  已无一条）；两条 `i.ibb.co` 热链移出代码，图源改由 `branding.mapSources` 供给；
  OSD 雪碧图自托管进 `public/osd/`（从已装 npm 包复制，不下载外部文件）。
  `no-external-assets.test.ts` 扩成扫 `src/**` 的 `https?://` 主机名白名单。
- **T12 era（D9）** —— 线程化而非删字段：`createDefaultTime(era?)` /
  `fromEpochMinutes(em, era?)` / `createDefaultSaveProfile(saveId, era?)` /
  `getProfile(saveId, era?)`，缺省空串（引擎不自造纪元名），存档创建时盖章、此后只读存档。
  选①不选②的理由：去字段要动持久化形状 + 约 60 处 fixture + Dexie 迁移，还会留下
  「老档带 era、新档没有」的半状态。
- **T13 branding / 版本门 / 工坊配置化（D26/D40/D41）** —— `branding-defaults.ts` 中性默认值
  - 注册表 branding 面；favicon / 标题 / dev.bat 等逐项去 IP。
    🔴 `__ENGINE_VERSION__` 要注入**两份 config**：本仓有独立 `vitest.config.ts`，vite 那份
    在测试里根本不生效；且 `define` 只替换**裸标识符**，T1 预留的 `globalThis.__ENGINE_VERSION__`
    注了也永远读不到。两条都踩过，各配一条回归钉 —— 钉红 = 版本门静默恒放行。
- **T14 演示面（D27）** —— test-save / test-fixtures / agent-templates stub /
  placeholder-registry 中性重写；通用奇幻 story 占位预设 11 条目 + 回退 systemPrompt。

**波 3 —— 占位内容集（三级标准：UI 不空破 / 演示环路可走 / 不承诺游戏性）。**

- **T15** —— 15 本占位世界书（同 id / 同分区 / `builtIn:true`，38 条目，
  uid 全在 900001-901402 保留段内，1 条 EJS 动态 + 37 条静态）+
  `scripts/build-placeholder-hashes.mjs`（输入目录参数化，波 4 换 `public/data` 重跑）→
  `src/core/content/placeholder-hashes.json`。hash 一致性不靠自觉：测试同时 import 构建脚本与
  `content-source.ts` / `content-pack-plan.ts`，两侧产出必须同串 —— 任一侧改了另一侧没改
  就当场变红（若失守，D20 会把每本没动过的占位书判成「已改」）。
- **T16** —— 占位 agent-config（13 个 id 与真实侧逐字相同，输出契约与工具约定保真，
  只换叙事风格）+ 占位六面（`data/placeholder/content/`，文件名与真实侧逐字相同 —— URL
  同形铁律）+ 占位标记 / 美化规则 / audio manifest。血脉 **id 与 statModifiers 与真实侧一致**，
  只换描述（数值机制变了捏人页数值门会塌）。

**收波时补的五处跨任务缺口**（各 agent 互相报到、没人认领的）：

1. `getProfile(saveId, era.value)` —— SaveProfile 是惰性创建的，这是生产上唯一的创建点，
   不透传等于新档纪元名落成空串，而存档一旦盖章就永不重读内容包。
2. 演示存档 `createDefaultTime(getBranding().era)`。
3. `PackBrandingSection` 与 `BrandingConfig` 对齐 —— `plotTemplate` 是段落数组不是字符串、
   `mapSources` 是 `{key,name,url}` 不是裸 URL 串。schema 与实际解析器对不上，症状是
   pack 供的 branding 静默走形。
4. 真实图源移进 `data/content/branding.json` 的 `mapSources` —— 波 2 铁律是「行为不变」，
   而 T11 删热链时没有把它们放回内容侧，地图会空。
5. 🔴 **占位基线清单读不到**：波 1 的 T7 写的是 `fetch('/data/placeholder-hashes.json')`，
   而清单由 T15 产在 `src/core/` 下随引擎打包 —— 那次 fetch **永远 404**，
   而空清单是**合法态**（四态回落 updated/conflicted），所以它不报错、不变红，
   只是让 D20 基线、D42 重播种、卸载 re-seed 三处一起静默失效。改成静态 import
   （`resolveJsonModule`），并补测试覆写口 `setPlaceholderHashesForTests`。
   就算把文件放到 `/data/` 也仍是错的：overlay 生效时那里是**真实内容**，
   拿真实内容当占位基线比对，等于把每一本都判成「用户没改过」。

**闸门**：typecheck ×3 干净 / lint 0 warning / knip 棘轮 145 无新增 / prettier 全过 /
**7078 tests passed**（波前 6875，+203）/ 编码门 U+FFFD=0、控制字符=0、JSON 可解析。

**编排上值得记的一条**：波 2 七个任务在同一工作树里并行跑，靠的是「文件面互不重叠 +
撞面显式移交」（`create-store.ts` 由 T8 独占并代执行 T10/T12 的改点，`MapPanel.vue` 由 T11
独占，`agent-tools.ts` 由 T10 独占）。代价是每个 agent 都会看到别人半成品造成的 typecheck 红，
brief 里必须写明「不属于你文件面的错忽略并记悬置」，否则会互相去修对方的文件。

### 测试体系加固 —— 编码闸门 / knip 棘轮 / 属性测试 / lint 收紧 ｜ ✅ 完成（2026-08-05）

起因是一次盘点：**6564 个用例没拦住 PR #22 评审的任何一条缺陷**——问题不是量不够，是**种类不全**
（当时零覆盖率 / 零 E2E / 零属性测试 / 零死代码检测）。本轮补四种**新种类**的闸门，全部进 CI。

**① 编码不变式闸门**（`tests/encoding-invariants.test.ts`，43 用例）——把 AGENTS.md 那条「改中文文本
之后必须验编码」的**手工命令**变成断言。三条判据：U+FFFD=0 / 控制字符=0 / JSON 可解析，且**raw 与
parsed 两遍都扫**（合法转义的退格源码干净、`JSON.parse` 也不报错，但落进字符串值里仍是真退格）。
扫 `data/` + `src|server|tests|scripts` 源码；**不扫** `reference/`（上游语料自带坏字，实测 workshop
正则快照 8 个 U+FFFD、某第三方角色卡 21 个 0x1C）。带「确实扫到了文件」哨兵，防路径写错导致的假绿。
**上线当天就逮到一条真的**：`ejs-backend-parity.test.ts` 里两个**真 0x08 退格**——作者想写正则单词边界，
落地成了退格字节，于是 `Intl` 那条豁免分支**永远匹配不到任何东西**，而测试一直是绿的。

**② knip 死代码棘轮**（`knip.json` + `scripts/knip-ratchet.mjs` + `knip-baseline.json`）——首轮 133 条，
其中绝大多数**不是垃圾**（捏人页 4 个 Vue 组件是 Phase 7d 在途件；图像生成 v1 才落地两天，
`NaiParameters` 这类是刚设计的接口面；抽样验证「未引用导出」多数在本文件内有用，真正修法是去掉
`export` 而非删代码）。故不做一次性大扫除，改**按身份棘轮**：只许变少不许变多，出现基线外的条目就
退出码 1。用身份而非计数，是为了让「修好一条又新增一条」的净零变化也能被抓住。顺手删掉真死的
`vue-router` 依赖（全仓零 import，删后 typecheck/vue-tsc/build 三关照过）。

**③ 属性测试**（fast-check，4 个 `*.property.test.ts`，33 用例）——覆盖 `crop-rects`（此前**零测试**）
/ `image-quota` / `image-anlas` / `image-prompt`。**做过变异验证**：6 个人工注入的缺陷全部被杀，
其中一个正是 2026-08-04 真机那天的 bug（anlas 默认档位从 `unset` 变回 `opus` → 对按点数付费的账户说不要钱）。

**④ ESLint 从提示板改成闸门**——此前 `npm run lint` 有 **193 条 warning 却 exit 0**，且
`no-empty: { allowEmptyCatch: true }` **明文允许**「异常被 catch 咽掉」这一 PR #22 的缺陷类，
更没开类型感知规则（`no-floating-promises` 这类不带类型信息根本无法工作）。现在：`--max-warnings 0`

- 类型感知三规则 + 禁空 catch + `unused-imports` 自动删未引用导入。**逮到 4 处真的 floating promise**，
  其中 `agent-orchestrator.callAgentStreaming` 那处：`chatStream` 拒绝时既没人 resolve 外层 promise
  （整条管线永久挂起）又多一个未处理拒绝，已补 `.catch`。清掉 186 条 unused-vars 基线（约 122 条是
  未引用导入自动删；其余逐条判定：形参/解构/循环变量改 `_` 前缀，确证死掉的声明直接删）。

**顺带发现的两个真问题**（未就地修，属功能改动不是 lint 清理）：`craft-dc.ts` 的 `materialSave`
算出来了**却没进返回值**——「材料节省」整条机制是死的，骰值照收结果照丢，已在原地留注释；
`placeholder-registry.formatCharacters` 是**从未接进注册表**的死函数（已删）。

**验证**：256 文件 / 6648 passed + 4 skipped 全绿；typecheck ×3、lint（0 warning）、knip 棘轮、build 全过。

### skillPower 链路修复 —— 主动攻击技能威力接入 v3 结算管线 ｜ ✅ 完成（2026-08-04）

排查 debug 真机样本发现：item_gen 生成的主动攻击技能（火球术威力 450）**没有进 v3 伤害结算**——
`attack.ts:128` 三 fallback 全 `skillPower:0`，公式「属性×10×层级系数 + **技能威力** + 武器攻击力」
里技能威力项恒为 0；AI 被逼把威力塞进 cast 脚本 `$resource.modifyHp(target,-450)`（战斗外固定伤害，
且 v3 战斗内根本不执行 cast 脚本）。根因是 v2→v3 迁移遗漏：v2 `combat_attack` schema 有 skillPower（AI 填），
v3 按 ADR-28 删了 AI 入口但**没建 Code 入口**（按 skillName 查）。

**单点收口**（`attack.ts:128`）：fallback 链从三层变四层——`payload.ability → activeSkills[skillName] →
attacker.ability → 字面量兜底 0`，敌方 AI / 玩家 / replay 三路径自动受益。**上游通路**：`Skill` 加
`skillPower/relevantAttribute/damageType` + `ItemGenOutput.skills`/`CharGenOutput.skills` 同步加字段；
`parseSkillsXML` 解析 `<skill power="..." attr="..." dtype="...">`（白名单过滤非法值）+ JSON 兜底路径 +
`assembleCharacterState` 三处透传；`characterToCombatParticipant` 摘主动技能 → `CombatParticipant.activeSkills` →
`createCombatState` 透传 → `CombatUnitState.activeSkills`。**item_gen prompt**：`<skill>` 加 `power/attr/dtype`
属性 + 主体威力铁律（禁 cast modifyHp，buff 必须写 `<buffs>` 子元素）。**旁路 D**：effect-parser 废弃
"技能威力"词条映射（防 power 属性与 effect 词条双通道重复计算）。**配套**：`combat-agent-api.md` 的 v2
`combat_attack` 规格加 v3 迁移标注。6 新测试用例（characterToCombatParticipant 摘主动技能 / parseSkillsXML
解析 power / createCombatState 透传 / 旧存档兼容）。**5934 tests 全绿**，零回归。

### 图像生成 v1 —— NovelAI 情景插画（标记锚点 / 三档开关 / CG 图鉴 / 第 13 分区）｜ ✅ 已实施，待真机（2026-08-04）

设计 `docs/planning/2026-08-04-image-generation-design.md`（v1.1 / D1–D55）落地，编排照
`docs/planning/2026-08-04-image-generation-implementation-plan.md` 走 lean-delegation：**实际 7 波 22 个任务**
（原计划 6 波 19 个，偏差与理由已写进该文件开头的「实际执行情况」一节）。

**链路**：story 在正文里就地写 `<scene_image title characters rating>一句中文</scene_image>` 当锚点 →
`GamePipeline.onSceneImage` 三档分流 → `checkQuota` → `image_prompt` 侧链把中文转 danbooru →
`composePrompt` 装配 → `buildNaiRequest` → BFF 透传 → `parseNaiZip` → 落库 → 正文就地渲染 + 进 CG 图鉴。

**引擎纯函数层（9 个新模块，全部无 I/O / 无随机 / 无时钟）**：`types-image.ts`（子系统类型分册，
数据模型也在里面——与 types.ts 既有实体零交织）· `image-defaults.ts`（默认值唯一出处；默认模型刻意
**不是 Curated**，它的官方画质后缀强制带 `rating:general`，本项目要支持露骨内容，带上等于每张图都在跟
自己的提示词打架）· `image-prompt.ts`（承重：角色预设绝不拼进 base、角色负向进**该角色的槽**，官方文档
确认并进 baseNegative 会串味；`normalizeTagString` 全仓唯一一份）· `image-quota.ts`（三层限额唯一判定，
自动/手动共用；记录必须含 queued/generating/failed，否则连点能在第一张落地前全部放行）·
`image-segments.ts`（分段在美化**之前**且不看美化开关，否则流式途中标记会漏成尖括号）·
`image-world-tags.ts`（时段/天气 → 标签，**映射不中一律返空串绝不猜**——天气是 AI 自由文本，
猜错是在画面上画出没发生的事）· `image-anlas.ts`（免费额度**估算**，规则数字只许出现在一处）·
`image-prompt-agent.ts`（侧链两端纯函数、中间一次 I/O；抽不到 `<image_prompt>` 就是明确失败，不启发式兜底）·
`image-providers/novelai.ts`（**三重冗余**：同一份内容展开到 `input` / `v4_prompt` / `characterPrompts`
三处且字段名各不相同，只填一处不报错、只静默产出不对的图，故由同一中间结构一次性展开）。
`marker-protocol.ts` 加 `scene_image`（只动 MARKER_SPECS，Q-05）+ `sanitizeCaption`。

**存储（Dexie v17）**：`sceneImages` / `sceneImageBlobs` / `imagePresets`。删存档连带删前两张，
`imagePresets` 全局不删（与素材库同口径）；FullBackup 收 `sceneImages` + `imagePresets`，
**blob 不进**（字节进 JSON 会爆炸）。记录**先落库再发请求**（D5），`startedAt` 与 `createdAt` 分开
——否则排第三位的图一上来就显示「已用 180 秒」。队列**串行**（NAI 有速率限制且并发同时扣费），
取消 queued 项零网络调用（有断言）。重画**追加 take 不覆盖**。

**前端**：`scene-image-store`（Dexie 唯一口 + 队列 + 状态机，限额/侧链/发请求做成三条注入缝，
生产实现集中在 `lib/scene-image-seams.ts`）· `image-preset-store`（主键 `${kind}:${name}`，name 不归一化）·
`lib/image-client.ts`（唯一网络接触点；成功路径**只准 `arrayBuffer()`**，按文本读会在非法 UTF-8 处产生
U+FFFD 把 zip 悄悄读坏）· `server/routes/image.ts`（复用 `forward()` 管道直通，NAI 没有 CORS 必须走 BFF）·
`SceneImageSegment.vue` + `scene-image-view.ts`（七态真值表抽成纯函数）· CG 图鉴三件套（零新数据模型，
懒加载双保险）· 设置页**第 13 分区** `settings/image/`（三张卡 = 三处不同存储：`agents` 袋子 / `UiSettings` /
Dexie）· ChatFlow 右键「为这一段配图」· DataSection 加本存档插画用量与清理。
前置重构：`AgentConfigPanel.vue` 从 `AgentSection.vue` 抽壳，图像分区第一张卡传不同 `agentId` 复用。

**四条钱相关的铁则，各自钉在一个文件里**：自动档**绝不追溯开火**（`game-pipeline.ts`；回调只在编排器
刚产出这条消息时触发一次，历史消息重渲染根本不经过它——注释已写明日后别为「补全历史插画」加扫描全量的路径）·
限额在 `image_prompt` **之前**（D32，两处都花钱）·「无记录 + auto」出的是**按钮不是去生成**
（`scene-image-view.ts`）· 手动**永不被判成不可用**，最多是要确认（`useManualSceneImage.ts`）。

🔴 **实施中逮到的三件事，都是坑不是功能**：

1. **给 story 的那句指令不写进 `agents.story.systemPrompt`** —— story 有一条别的 agent 没有的短路：
   `buildAgentMessages(story)` 先跑 `assemblePresetContent`，拿到内容就直接用、根本不看 systemPrompt，
   只有「一个预设都没有」时才回退 `fixedSystem + fixedExamples`。往那个字段写字有两种结果、没有一种是
   想要的：有预设时（常态）永远不生效；没预设时**顶掉整份** fixedSystem+fixedExamples。真源是**预设条目**，
   且 `assemblePresetContent` 按条目自身 `enabled` 过滤、**不读 `prompt_order`**（现行 101 条只有 32 条
   真的进提示词）。设计 §8.5 与 AGENTS.md 已同步。
2. **`blurByDefault` 声明了但没人传**，D46 打码整个是死的。根因是只有单组件测试——那种测试能证明逻辑对，
   **证明不了有人供值**。已补从 `ChatFlow` 真渲染到底的链路测试。
3. **`data/defaults/agent-config.json` 有 47 个 U+FFFD 坏字符**（16 段 / 6 个 agent），其中一处落在
   闭合 XML 标签的标签名里（模型看到的是坏标签）。**既有问题，本轮未修**，已另开任务。

**真机走查未做**：NAI 真实响应 zip、0 角色时两个数组、`ucPreset` 按模型各自编号这三点目前只有自压 fixture
做保证；若真机发现不对，改动只落在 `image-providers/novelai.ts` 一个文件里。`image_prompt` 的正式
systemPrompt 也**仍是临时最小版**（带 TODO）——提示词好不好要看真机出的图才谈得上调，是延后的独立任务。

### Q-21 结算层去重 —— 伤害管线两处调用合一 + 制作骰子接线 + 投影拆分 ｜ ✅ 完成（2026-08-04）

审查 `docs/reviews/2026-08-03-code-quality-refactor` 的 Q-21。原文列四刀，**第一刀（集群阈值梯两份）
已由 Q-04/Q-15 的删尸体覆盖** —— `cluster-system.ts` 与 `combat-damage.getClusterAttackCount`
都已不在仓库里，那两份「注释自陈分叉」的死实现连同它们的测试一起没了。剩下三刀本轮全做。

**伤害管线（含 live bug）**：`attack.ts` 里两处 17 字段的 `runDamagePipeline({...})` 收进
`buildDamageInput(attacker, defender, spec)`，两条路径的差异全部落到 `spec` 上、看得见。
两处已分叉的字段里，`damageType` 是当下就在错的：常规路径用
`command.payload.ability ?? attacker.ability ?? {…}`，格挡重算路径却回头读
`attacker.ability?.damageType ?? '物理'`。格挡一记伤害类型异于攻击者基础档的技能（火系法术、
真实伤害），管线 Step 5 会按另一条抗性算，`DamageApplied.damageType` 也报错。现在 `damageType`
冻进 `DamageRecomputeCtx`，恢复路径一个字段都不回头读 `attacker`。顺带：两处手抄的
`initialDamage`（第三份「属性×10×层级系数 + 技能威力 + 武器攻击力」）删掉改读 `damage.initialDamage`；
`finalizeAttack` 那个只被读了 `damageType` 一项的 8 字段 ability 形参收成一个 `DamageType`
（格挡路径因此不必再现编一个 ability —— 那个字面量里的 `'物理'` 正是分叉的第二处落点）；
`outcome.ts` 里逐字段抄自 `DamageRecomputeCtx` 的 `ImportedRecomputeCtx` 删掉，它注释里那句
「避免 types.ts 循环依赖」不成立（本文件已在从 `../types` 取 10 个类型）。

**制作骰子（含 live bug）**：`craft_check` 与 `craft_settle` 各装配一遍 15 字段的
`CraftActionRequest`，且都写 `d20Rolls: []`，注释「Will be rolled inside craftResolver」是错的 ——
`resolveCheck` 原样透传，`craft-dc.rollCraftDice` 落到 `d20Rolls[0] ?? 10`。于是**生产环境
每一次制作检定都是 d20 = 10**，连带**大失败不可达**（判据要 `d20Rolls.length === 1`，而 length 是 0）
与**优势/劣势整条死规则**（`rollCraftDice` 要 `length >= 2`）。与 Q-01 同形状，但 Q-01 的修复
只覆盖了 combat-v3 的 coordinator。现在装配收进 `craft-request.buildCraftRequest`（纯函数、无随机），
骰子在工具边界真掷（`agent-tools.takeCraftTape`，与「内核禁 Math.random、随机源在内核外」同口径）。
`craft_check` 掷的骰带按**请求指纹**存进 per-run 的 `ToolExecutionContext.craftDice`，
同参数的 `craft_settle` 取走 —— 用指纹而不是让 AI 回传 id：骰带不出引擎，AI 编造不了，
同一次制作重复 check 幂等（刷检定无效），换任一项就是另一次制作。
🔴 骰数由优/劣势决定（齐平 1 颗 / 优劣势 2 颗），**不能**图省事一律掷 2 颗 —— 那会让常规检定的
`length === 2`，把大失败判据换个姿势再打掉一次。

**制作投影**：`buildCraftPanelLines` / `buildCraftDescription`（约 140 行 `<action_info>` 竖线表）
搬进 `craft-projection.ts`，照 combat-v3 `projection-agent`/`projection-ui` 的先例。
`buildCraftDescription` 那四个由调用方各算一遍的形参（含自己重算的 `success`）就地推导。
顺手删掉 `craft-resolver` 里 6 个从未用到的 import（其中 `buildSettlementBreakdown` 是
`resolveSettlement` 的另一份实现，留着会让人以为结算读过材料节省）与生产零调用、
内部拿 `Math.random` 掷三颗骰的 `createCraftRequest`（它让任何造「传说」的测试有 15% 概率
被静默升成神话）。

涉及文件: 新增 `craft-request.ts` / `craft-projection.ts`（+ 两份测试）·
`combat-v3/phases/attack.ts` · `combat-v3/phases/outcome.ts` · `combat-v3/types.ts` ·
`agent-tools.ts` · `craft-resolver.ts` · `types.ts`（`CraftDiceTape` / `CraftToolArgs` /
`ToolExecutionContext.craftDice`）· `data/defaults/agent-config.json`（craft_gen 提示词）·
`reference/agent流程测试/agent预期分析.md`

验证: 218 文件 / 5928 passed / 4 skipped（基线 216 / 5883）· tsc & vue-tsc & typecheck:tools
0 错误 · lint 0 error · `vite build` 通过。**两处 live bug 各配了会红的回归测试** ——
把修复逐个还原后，伤害类型那条报 `expected '物理' to be '真实'`，制作骰子那 6 条全红。
🔴 未做真机走查。

### PR #24 审查收口（模型帧脚本策略 / 匹配预算 / 覆盖列表语义 / 开场重试）｜✅ 完成（2026-08-03）

- **模型输出不再顺带拿到脚本面与网络出口**：`<item_info>` / `<task_info>` 卡片的 markup 是**本轮模型输出**，不是用户装过的规则，却和工坊正则共用同一档全开 frame（`allow-scripts` + `connect-src http: https:` + 整份 `regexStorage` 快照内嵌进 srcdoc）。`BeautifierMatchSegment` 新增 `origin: 'rule' | 'model'`，renderer 据此分档：模型帧走 nonce-only `script-src` + `script-src-attr 'none'` + `connect-src 'none'`，且不注入共享命名空间。拦截由**浏览器执行 CSP** 完成，markup 一个字符都不改（不回退到正则消毒）；样式/图片/字体/媒体照旧，卡片视觉不降级。规则帧契约完全不动，工坊兼容面零影响。
- **匹配阶段封顶**：`findEligibleMatches` 的越界重试分支（匹配从文本范围内起头、却越过范围尾撞上前一条规则的占位符）是 O(n²)：贪婪 pattern 每次退一格重来、每次扫到正文末尾。现按扫描字符数记账封顶（`MAX_OVERLAP_SCAN_CHARS_PER_RULE = 5e6`），病态规则退化成「少匹配几处」而不是卡死渲染线程。只卡这一个分支——正常命中的 `exec` 一找到就返回，拿总量卡会误伤「长正文 + 多命中」的正经规则。回归用例去掉封顶后耗时 3.9 s 且断言失败，装上后 9 ms。
- **`beautifierBuiltinDisabled` 语义迁移**：该字段从「强制关掉」改成「相对出厂默认翻转」后，22 条预设里 21 条出厂 `defaultEnabled: false` —— 旧 UI 点它们是空操作，但 id 照样进了列表。不迁移的话老档升级会突然打开这 21 条。新增 `pruneLegacyBuiltinOverrides()`：带标志位、只保留旧语义下真的起过作用的 id（出厂开启的那些），认不出来的 id 保守留着。
- **开场生成失败可重试**：认领发生在长管线之前且刻意不归还，一次 API 抽风就把开场永久烧掉，玩家只剩一句自己的话、没有叙事、也没法重来。新增 `releaseOpeningPromptClaim()`；仅当「一句 assistant 正文都没产出」时归还，重挂载会重跑开场。用户消息已落库时不再重复插入（`run()` 的 `isUserMessage` 按现存消息判定），所以归还不会带来重复正文。
- **清理**：删掉零调用方的 `beautify()`（它还停留在旧的 `builtinDisabled` 语义，与 `mergeRules` 自相矛盾）；`processRules()` 补上「返回值不是可直接 `v-html` 的安全 HTML」的显式警告——隔离边界在渲染面，不在这个字符串里。移除 iframe 上的 `csp` 属性（CSP Embedded Enforcement 从未落地、Chrome 已移除，真正生效的是文档内 `<meta http-equiv>`）。合并 `App.vue` 里重复的 `worldbooks.init()`。
- **仍未收口（已记进审查文档）**：每命中一帧的常驻开销（长对话可累积数百 frame）与 inline 命中会断段——两者都需要真机量化，见 `docs/reviews/2026-08-02-workshop-regex-compatibility.md` 第 10/11 条。

### 输出美化视觉边界收口｜✅ 完成（2026-08-03）

- **根因**：只要消息含一个富正则命中，renderer 就把未命中正文与全部 replacement 拼进同一个 iframe；因此规则的 `body`、`span`、`*`、继承字体或背景等 CSS 仍会影响普通正文。iframe 根的 `color-scheme: light dark` 还会让透明画布按系统暗色偏好绘成深色。
- **边界修订**：未命中正文与内置对话卡片始终留在宿主原生 Vue renderer；每个非原生富命中各自进入 opaque `sandbox="allow-scripts"` iframe。规则自带的颜色体系、HTML/CSS/JS 与完整文档保持原样，但视觉作用域只覆盖该命中，不能触及普通正文或其它命中；跨命中 DOM 查询不再兼容。
- **验证**：组件回归测试以 `* { background:#111; color:#eee }` 钉死边界；青花瓷宽/窄视口真机检查确认普通正文保持透明底与钴蓝文字，深色规则卡片仍在 iframe 内使用自己的深色方案。全量测试与 production build 通过后方可交付。

### 生成链路 / Agent / 正文渲染审查与收口｜ ✅ 完成（2026-08-02）

- **管线成功契约**：默认 `story` 为必需 Agent；缺失、报错、`null`、空白输出或完成处理失败时不再推进回合。`onAgentComplete` 支持异步并由编排器等待，记忆与剧情持久化不再与下一阶段竞速。
- **SSE 结算**：支持 CRLF、多 `data:` 字段、`[DONE]`、尾部 usage 与 EOF；完成/错误只结算一次。`finish_reason` 后有 1 秒尾包窗口，异常常开连接会主动收口，不再无限挂起。
- **正文唯一投影**：新增 `story-output.ts`，流式预览与最终入库共用 `<maintext>` / `<option(s)>` / 控制区块解析；开标签前的内容先缓冲，投影后无可见正文则整轮失败；当前玩家输入只进 `userInput`，不再同时重复进历史区。
- **Agent 工具寻址**：角色名优先、旧 UUID 兼容；制作补丁统一使用角色逻辑名；物品筛选复用字段枚举别名，未知类型显式失败。
- **美化兼容边界**：撤销 DOM 消毒方案。正文编译为转义文本与原样富匹配片段；同一条已提交消息的全部片段进入一个无 same-origin、`credentialless`、`no-referrer` 的 `allow-scripts` iframe，使跨命中脚本与 inline replacement 共享原有 message DOM。外部 HTTP(S) 资源与原生网络 API 放行；form、popup、download、top navigation、嵌套 frame、parent DOM 与应用存储仍隔离，应用 `/api` 拒绝 `Origin: null`。规则 replacement、捕获组、HTML/CSS/script、事件属性、SVG/控件及完整文档保持原样；流式阶段不执行脚本，提交后才创建 frame。向远程/本地网络请求以及外传正文/regex-namespace 数据是明确接受的兼容代价。
- **正则专用持久存储**：Dexie v16 新增 `regexStorage`，整张表就是所有正则、信任级别与规则预览共享的唯一不可信命名空间；工坊更新/卸载不清理，并纳入 `FullBackup`（pre-v16 缺字段时保留现表）。宿主在 authored `<head>` script 执行前完成 hydration，iframe 以同步 `localStorage` 镜像及 `window.regexStorage` 别名读写，mutation 异步落库并向其它 frame 广播；`sessionStorage` 仍是 frame-ephemeral，IndexedDB、应用 storage/Dexie 与 API Key 不开放。配额为每命名空间 5 MiB、1024 keys、单 key 4096 UTF-8 bytes。
- **工坊正则元数据**：只把包含 AI-output `placement=2` 的规则接入 assistant 正文，避免 user-only 规则误投；`minDepth`/`maxDepth` 以最新 user/assistant 消息为 0、忽略 system event、含边界执行。公共语料里 `runOnEdit` 当前不可达，非零 `substituteRegex` 均因 findRegex 无宏而惰性。
- **API Key 迁移**：API Key 从 `fated-poem-settings` localStorage 快照迁入 Dexie `apiEndpoints`；事务写入并回读验证成功后才清理旧 key，任一阶段失败则保留唯一可恢复副本并在设置页提示。API CRUD 改为 Dexie-first。
- **BFF 响应编码**：Node `fetch` 会自动解压上游 gzip/deflate/Brotli 响应但保留 `content-encoding`；代理现与 `content-length` 一并剥离该失效头，避免浏览器二次解压并报 `ERR_CONTENT_DECODING_FAILED`。新增本地 Brotli 上游回归测试覆盖真实转发链路。
- **调试弹窗布局**：工具栏「调试 & 导出」弹窗与 `Alt+Shift+D` 开发抽屉曾共用 `.debug-panel`，Vue 父级 scoped 样式因此把弹窗内容误设为 fixed 并移出布局流；开发抽屉现改用独立 `.debug-drawer`，并新增双调试面的类名隔离回归测试。真机在 1280×720 与 900×700 下确认弹窗恢复正常高度，开发抽屉仍固定于右侧。
- **全量工坊语料**：2026-08-02 完成一次性匿名公共快照审查，覆盖 303/303 项目详情、303/303 payload 响应与 99 条正则（0 编译失败，最高 `$39`）。本地 41.6 MB 语料位于 gitignored `reference/workshop-reference/`；60 条外部资源规则已按联网契约放行，16 条父页面耦合与 14 条宿主 API 耦合仍明确报告降级；历史项目里已持久化的旧「禁止联网」提示会被过滤。storage 报表的 8 条是词法命中；逐条审查确认 5 个项目共 6 条 active、另 2 条只在注释中出现，active 全部仅调用 `localStorage.getItem`/`setItem`/`removeItem`，现由共享持久镜像覆盖。
- **创作者契约**：新增 `docs/reference/worldbook-ejs-regex-authoring-guide.md`，以中文统一规定世界书激活与排序、EJS 语法/能力/持久化/预算/回退、ST 正则字段映射、原生 replacement 语义、联网 iframe 与共享 `regexStorage`。同步校正 `poem-ejs.d.ts` 和文档导航，明确 EJS `local` 当前是每存档共享桶、QuickJS fail-closed 与 50 ms/5 s 预算、99 条语料中 94 条可落地，以及纯正则项目当前缺少存档启用信号。
- **验证**：全量 Vitest 207 文件、5807 通过 / 3 跳过；`tsc --noEmit`、`vue-tsc --noEmit`、Vite production build 与浏览器真机 iframe 探针通过。真机覆盖 pre-head hydration、同 frame 不重载、跨 frame 广播、页面重载持久、sessionStorage 重载清空，以及 parent DOM / IndexedDB / 应用 API 继续不可达。

### 真机 debug 修复轮 · 开局链路（美化/item_gen 批量/词条落库/userId 缓存）｜ ✅ 完成（2026-08-02）

基于 4 份真机 debug 导出（`484c6363` / `0b7f8f6e` / `2743e219` / `e91825e1` / `e91825e1`）逐项定位并修复开局链路的六类问题：

**1. 正文美化完全不生效（🔴 回归，`d185286` 引入）** — `beautifier.ts`

- 根因：P1-01 安全修复在 `processRules` 开头整体 `escapeHtmlBasic(text)`，22 条规则里 13 条依赖字面尖括号（`<dalian>`/`<revue>`/`<lilith>` 等）全部失配。
- 修复：改「原文跑正则 + 占位符保护 + 收尾整体转义」三步 —— 标签规则恢复、XSS 防线不降级。

**2. 技能效果一字一个（🔴）** — `item-effects.ts`（新）

- 根因：item_gen 落库的 `effects` 是**字符串**（`"材料分析:进行任意生产制作时DC-4"`），ItemsPanel 按 `Record<string,string>` 用 `v-for` 迭代 → 按字符拆行。
- 修复：新增 `normalizeEffects` 纯函数，兼容字符串/数组/对象三种形态，抽到 `item-effects.ts` 便于单测。

**3. `<maintext>` 标签漏进正文（🔴）** — `game-pipeline.ts`

- 根因：AI 输出只有开标签 `<maintext>` 无闭合 `</maintext>`，剥离正则要求闭合才匹配 → 标签漏进 message。
- 修复：`extractStoryOptions` 增加未闭合形态剥离。

**4. 初始技能走 item_gen 链路（🔴 断链三处）** — `placeholder-registry.ts` + `agent-config.json`

- 根因：主角 skills 落库为空（留 item_gen）、request_dispatcher 模板**无历史/初始内容注入**、prompt 缺"技能判断"规则段 → 初始技能永不生成。
- 修复：新增 `{{SKILL_STATE}}` 占位符（从 openingPrompt 提取初始技能声明）+ request_dispatcher 模板加 `<已有技能>` 区块 + systemPrompt 加"技能判断"规则段（逐条发 `<item_gen_request itemType="skill">`）。

**5. item_gen 批量生成 + 超时（🔴）** — `item-gen-chain.ts` + `game-pipeline.ts` + `agent-client.ts`

- 串行→批量：`handleItemGen` 从「每 marker 一次调用」改为「批量打包」+ 单批上限 5（调用次数 N → ceil(N/5)），新增 `buildItemRequestsXML` 纯函数。
- 超时：批量后单次调用 240s+ 撞 API 池 60s 默认超时 → `getClientFactory` 给 item_gen 传 300s。
- AI 思考过重：item_gen prompt「思考深度要求」段加批量优先规则（每条目 30-80 字，保证产出 `<item_result>` 优先）。
- `applyAddSkill` 补透传 `modifiers/buffs/divinity/automata`（此前只收 8 字段，item_gen 合法产出的技能 modifiers 落库即丢 → 生产检定加值不生效，与 `applyAddItem` S1/S3 对齐）。

**6. item_info / task_info 卡片结构化渲染（🔴）** — `beautifier.ts`

- story 预设引导 AI 输出 `<item_info>`/`<task_info>` HTML 美化卡片，但引擎不处理 → 标签被转义成文本。
- 修复：规则循环前提取卡片块为富匹配片段，交由同一隔离 iframe renderer；不再使用正则或 DOM sanitizer。

**7. userId 缓存跨存档复用（🟢 降本）** — `agent-client.ts`

- 根因：DeepSeek `user_id` 参与 KVCache 缓存隔离，`fp|saveId|agentId` 让每个存档缓存全 miss → 开新档全价重算（~0.5 元/次）。
- 修复：改为 `fp|agentId`（只按 agent 区分），`parseUserId` 兼容新旧格式回溯。

**回归防护**：beautifier 标签规则/结构化片段/item_info、normalizeEffects 三形态、未闭合 maintext、SKILL_STATE 提取、item_gen 批量打包、applyAddSkill 透传、userId 新格式 —— 全部补测试钉死。**5701 tests 全绿，typecheck 0 错误。**

---

### 工坊 P3+P4 · 真机走查 + 评审修复轮（PR #23）｜ ✅ 完成（2026-08-02）

分支 rebase 到 master（`04ffd80` 之上）—— 分支上原有的 11 个 EJS 提交是 PR #22 的旧版草稿，随 rebase 丢弃，保留 master 上经过评审的那版（回退白名单 7 → 0）。

**真机走查**：B4 写侧（投稿上传 / 编辑 / 删除）+ P3 社交（点赞 / 订阅）已人工走过。B1-B3 未专门走查；B5 审核面因当前账号 `isAdmin: false` **无法自测，已搁置**。

**评审修的三处**（fable 审查，均先写失败测试再改）

- **🔴 并发 toggle 互相抹掉**（`workshop-social-store.ts`）—— 节流键刻意按（项目 × 动作）分开，
  所以「点完赞马上点订阅」是受支持路径，两枪会同时在飞。而 `runToggle` 的校正与回滚都拿**起飞时**
  抓的 `base`/`previous` 整份盖回覆盖层：
  - 两个都成功、点赞后落地 → 点赞的校正用陈旧 base 把订阅的成果重置回起飞前，且因为覆盖层优先于
    响应（§3.3），刷新前不会自愈；
  - 点赞失败、订阅成功 → 点赞回滚 `removeOverride` 连订阅的乐观值一起清掉，随后订阅的校正又从
    含有点赞失败乐观值的 base 里把 `userLiked: true` 带了回来 —— 覆盖层里留下一个服务端从没记过的赞。

  现在校正基线取**落地那一刻**的 `overrides.value[id]`，回滚抽出 `rollback()` 只放回自己那一对字段；
  「回滚后删掉覆盖层」的条件收紧成「起飞前本来就没有 **且** 放回后恰好等于起飞基线」。

- **编辑表单从本地已装库取初值**（`WorkshopPage.vue` / `WorkshopBrowseModal.vue`）—— 「我的项目」列的是
  作者名下全部项目、未必在本地装过，查空就把表单开成空白，而「提交修改」是把 name/description/version/tags
  整份 PUT 上去，一次没留神就把上游还在的简介清成空串、标签清光。上游列表响应本来就带这些字段
  （契约 20 字段含 `description`），现在 `edit` 事件转达**上游整行**，本地那份只做兜底。

- **登录弹窗不验地址**（`workshop-social-store.ts`）—— `window.open` 吃的是起飞端点响应里的
  一个字段，也就是说由服务端（或任何能改写那条响应的人）说了算。两条后果：`javascript:` /
  `data:` 会在与本源关联的上下文里执行（localStorage 里是 API Key、IndexedDB 里是存档）；
  而弹窗**刻意保留 opener**（登录靠 postMessage 回传，`noopener=no`），任何被放行的第三方域
  都能 `opener.location = 钓鱼页` —— 偏偏这个弹窗的全部用途就是让用户在上面输账号密码。
  现在开窗前先过 `isAllowedLoginUrl()`：只放行 https，主机名钉死 `discord.com` 与工坊 worker
  两个域（含子域，且用 `host === a || host.endsWith('.' + a)` 判定，`notdiscord.com` 进不来）。

**补的测试**（+8）

- 两条并发用例：「两个都成功，后落地的不许把先落地的重置回起飞前」「点赞失败回滚不许连累订阅，
  也不许留下幻影赞」。此前的并发覆盖只有节流键分离与字段对隔离，且每个 toggle 都 `await` 过 ——
  **没有任何一条让两枪同时在飞**，缺陷正好活在那个洞里。
- 一条回归：「编辑」转达的是上游整行而非光一个 id（`installed` 刻意留空，复现没装过的那种项目）。
- 五条白名单：非 https 拒（含 `javascript:` / `data:`）· 陌生域拒（含 `notdiscord.com` 这种后缀陷阱、
  以及把域名藏在 query/hash 里的）· 放行 Discord 与 worker 含子域 · 畸形串与相对地址拒且不抛 ·
  端到端「起飞端点给了坏地址 → 一个弹窗都不许开」。
  ⚠️ 同时把三条老用例里的占位登录地址 `https://d/` 换成真实的 Discord 授权页 —— 那个占位符本来
  就没有意义，白名单一上就会被拦。

**验证**：192 文件 / 5620 通过 · typecheck + vue-tsc 零错误 · lint 零错误

**未修（评审列出，判为可后续）**：弹窗 `closed` 旗标声明了没读（关掉弹窗要空等 60s）· 60s 收场时在飞的
poll 可能吃掉并丢弃一次成功登录（KV 单次消费）· `parseToggleAck` 无条件先读 `liked`（上游今天只回一个旗标，
属前瞻）· 零持久化测试只断言了 `likesCount` 缺席，没覆盖整组字段。

### EJS 能力面 · 评审修复轮（PR #22）｜ ✅ 完成（2026-08-01）

外部评审在 PR #22 上 request changes，8 条全部核实属实（读代码 + 真后端探针取证），另外自查出 3 条评审没抓到的。

**修的**

- **能力面接生产**：`buildCapabilityInput()` 此前写好了但**零调用点**，`buildEjsPassContext()` 漏了 `capabilities` 字段
  —— 生产里 `char`/`quest`/`lore`/`local`/`ui`/`engine` 全取默认空值。字段可选 → 编译期不报 → 全绿 CI 掩护着空能力面上线。
- **QuickJS 补齐别名层**：guest 里 `getMessageVar`/`getvar`/`setvar`/`getLocalVar`/`getwi`/`getChatMessage`/
  `matchChatMessages`/`variables`/`YAML`/`TavernHelper`/`toastr`/`alert`/`localStorage`/`console`/`print` **全部缺席**，
  38 个真机片段里 27 个 `ReferenceError`。语义逐条对齐 `buildSandboxArgs`（读取优先级 stats→vars→defaults、危险键、默认值）。
- **QuickJS 支持 `await`**：改 async IIFE + 微任务泵（泵轮数有上限，自我调度的 job 链不能变成绕过 interrupt 的通道）。
- **QuickJS 接上代码位宏改写**：`rewriteCodeMacros` 从 `ejs-runtime` 导出，两个编译器共用同一套规则。
- **QuickJS 逐条目回滚**：进 guest 前存 `vars` 快照 + 宿主侧 `_local` 快照，失败即恢复（对齐 D8）。
- **QuickJS 逐条目播种**：`seed ‖ 条目正文`，与 Legacy 同口径；此前整 pass 一条序列，条目换个位置就换个结果。
- **QuickJS 对齐严格模式**：guest body 加 `'use strict'`。此前未声明赋值在 Legacy 下 `ReferenceError`、在 guest 下静默建全局。
- **🔴 句柄泄漏**：装配期 `unwrapResult` 的完成值句柄没释放，同步条目的 `.catch` reaction job 从没泵过 ——
  `runtime.dispose()` 时 QuickJS 断言 `list_empty(&rt->gc_obj_list)` 失败并 `abort()` 整个 wasm 实例。
  而 dispose 外面那圈 `try/catch` 把异常**咽掉了**：测试全绿，stderr 刷 38 行 `Aborted` 没人看见。
- **三处重复**：危险键集 5 份抄写收敛到 `var-resolver` 唯一导出；`worldbook-loader` 同/异步渲染共用 `partitionEntries` +
  `assembleResult`（分区规则是缓存前缀稳定性的地基，两条路径判定漂移 = 静默缓存击穿）。

**补的测试**

- `ejs-backend-parity.test.ts`（新）—— 根因修复。此前渲染正确性全测 Legacy、QuickJS 只测安全属性，
  「两后端渲染不同」这一整类缺陷结构性无人看守。断言统一为 `legacy(x) === quickjs(x)`（文本 + 成败 + 草稿末态）。
  C 档已登记差异显式豁免并**断言豁免数 ≤ 3**。
- `ejs-backend.test.ts`（新）—— 接缝此前无测试，违反「每个新模块必须配套 `*.test.ts`」。
- lodash T5 十个方法的测试（含 `cloneDeep` 的环 / 危险键）+「写方法一个都不提供」的守卫。
- `agent-templates.test.ts` 能力面接线回归 —— 穿过 `buildAgentMessages` 断言，含「`lore.get` 读不到该 Agent
  看不见的书」这条安全断言。
- `localStorage` shim 的安全用例：这个名字被别名层刻意占着，需单独证明占位的不是宿主那个。

**验证**：184 文件 / 5348 通过 + 3 跳过，`Aborted` 0 次，typecheck / lint（0 error）干净。

**仍未做**：真机走查；`ejs-preflight` 的 UI 接入；SEC-01（与 EJS 无关，`WORKSHOP_ENTRY_ENABLED` 继续 `false`）。

### EJS 能力面 T1-T8 — 隔离后端 + 12 个创作者 namespace ｜ ✅ 完成（2026-08-01）

设计真源: `docs/planning/2026-08-01-ejs-capability-surface-design.md`（含实测数据与全部裁定）。

**一句话**：世界书 EJS 从「参数遮蔽的伪沙盒」变成 **QuickJS realm 隔离 + 12 个显式能力**，
SEC-02 的四条攻击全部实测堵住，同时内置全语料回退 **7 → 0**。

**T1 异步 + 后端接缝**

- `ejs-backend.ts`：`EjsBackend` 接口 + `LegacyBackend`（现行 `new Function`）+ 可替换单例
- 含 `await` 的条目编译成 **`AsyncFunction`**（真机 3 条 `await getwi(...)`）；同步入口对它们给
  可读失败而非假装成功。**不无脑全用 AsyncFunction** —— 那会让上百处同步调用点连同 123 个单测一起塌
- `prerenderWorldBookEntries` 异步预渲染 + `buildAgentMessagesAsync`：
  **`PlaceholderResolver` / `resolveTemplate` 签名一个字没动**（否则 227 个单测跟着改）

**T2 种子随机** — `ejs-rng.ts`。种子 = `hash(saveId ‖ 回合号 ‖ 条目正文)`。
快照回退重放产出**同一份**世界书正文；`{{roll}}` / `{{random::}}` 与 `_.random` 全部改走它。

**T3 stats 扩面** — 背包/装备/技能/状态效果/登神长阶/金钱/队伍/世界(时段·回合·天气·地点)。
P2 设计 D4 曾把这些挂起，实际后果是语料 17 处读全走守卫默认分支 ——
对创作者是**沉默的错误**不是降级。仍不投 `effects/scripts/modifiers/automata`（引擎内部形状，不做承诺）。

**T4/T5 能力面 12 个 namespace**

- `ejs-capabilities.ts`：`chat` / `char` / `world` / `quest` / `lore` / `local` / `ui` / `engine`
- `ejs-fmt.ts`：`fmt.yaml`（语料 5 条刚需）+ 表格/数值/进度条 + **不依赖 `localeCompare` 的 `compareName`**
- `_` shim 17 → **27 方法**（补 `cloneDeep`/`isPlainObject`/`size`/`omit`/`mapKeys`/`forOwn`… 全读边）
- 边界：`lore` 遵守 Phase 8 可见性分区、每条目 8 次预算；`local` 按项目隔离、16/64 KB 上限；
  `ui.notify` 每 pass 3 条 + 同文去重 + **强制「内容说：」前缀**（防项目名伪装成系统提示）

**T6 别名层重接** — `getChatMessage` / `getwi` / `YAML` / `TavernHelper` / `toastr` / `alert` /
`localStorage` / `console` / `message_id` / `lastMessageId` 全部映射到能力面。
`localStorage` **永远碰不到真的 `window.localStorage`**（那里躺着 API Key）。
🟢 **内置全语料（509 条目）回退 7 → 0**。

**T7 QuickJS 后端** — `ejs-quickjs-backend.ts`（quickjs-emscripten 0.32，**主线程**）。实测：

| 攻击                                              | Legacy          | QuickJS                    |
| ------------------------------------------------- | --------------- | -------------------------- |
| `Object.constructor("return globalThis")().fetch` | 拿得到真全局 ❌ | `undefined` ✅             |
| `while(true){}`                                   | 冻死进程 ❌     | interrupt 掐断 ✅          |
| `/(a+)+b/.test("a".repeat(40))`                   | 冻死进程 ❌     | interrupt 掐断 ✅（762ms） |
| `"x".repeat(1e9)`                                 | OOM ❌          | 内存上限拒绝 ✅            |

第三条是 **AST 白名单方案结构性做不到**的（单表达式无循环，`__tick` 执行不到），
而真机 19 个条目用正则字面量 —— 这是选 QuickJS 的决定性证据。
Worker 不需要：interrupt 在主线程就能掐死死循环，宿主能力调用因此保持同步。

**T8 上线 + 创作者体验**

- `installProductionEjsBackend()` 在 `main.ts` 里**不 await** 地切换；现会**急加载 wasm 并跑探针**（审查轮修复），失败 **fail-closed**（不退回 Legacy）：动态条目按原文注入 + `console.error` + 首页 toast 提示
- `public/poem-ejs.d.ts`：创作者类型定义（12 namespace + 别名层全部标 `@deprecated` 并指向新写法）
- `ejs-preflight.ts`：装前预检。语法 / 未知符号 / 跨后端不一致 / 不可复现随机 / 代码位内嵌宏，
  逐条给**可执行的替代建议**。**不阻断安装** —— 职责是让人看见后果，不是替人做决定

**已知能力差异**（QuickJS，§3.14 登记）：无 `Intl` / `structuredClone`；`localeCompare` 非本地化；
**命名捕获组不可用**（真机语料 0 处使用）。全部有 `fmt.*` 替代且预检会标出。

**验证**：全仓 **182 文件 / 5301 tests + 3 skip**，typecheck / eslint 零错误。
新增依赖 `quickjs-emscripten@^0.32`。

**审查轮修复（2026-08-01，PR #22 评审 1-12 项）**

- 沙盒边界收口：vars 快照 / `readBackVars` 窗口补挂 interrupt（堵掉 `vars.toJSON` 死循环冻 UI）；
  `runPass` 创建期收进 try（永不抛穿）；`executePendingJobs` 改真实 `DisposableResult` 形状（空队列早退恢复 + 错误句柄 dispose）；
  install 急加载 wasm + 探针，失败 fail-closed 返 `false`
- 双后端 parity 对齐：`chat.match(RegExp)` 结构化跨界重建、能力预算逐条目重建、`world.isDaytime` guest shim、
  guest lodash 补 `_.chain/.value()`（内置 `dlc.json#477` 生产回退修复）、Legacy `stats` 逐条目深克隆
- 契约修正：`char.affection` 按名索引（原按 id 恒 0）；`quest` 投影改读真实字段（`detail/objective/reward`）；
  `getLocalVar/setLocalVar` 别名统一走 `local.*` 项目桶与护栏
- 装配接线：捏人页大纲改走 `buildAgentMessagesAsync`（不再绕过隔离后端）；同步渲染路径 fail-closed 闸门；
  异步路径 outcome 改按位置配对（uid 撞号不再串文）
- 语料与夹具：语料门 Legacy/QuickJS 双后端双向白名单（QuickJS 侧 0 回退）；混淆器补种子化拉丁词替换 +
  `--transform` 模式，法语诗句/专有名词泄漏清除，防泄漏测试升级
- 验证：**185 文件 / 5399 tests + 3 skip**，typecheck / typecheck:vue 零错误

**审查轮补修（2026-08-01，二次评审复现的两条后端分叉）**

- **trim 语义对齐**：`compileToGuestBody` 原先只跳过 `<%_`/`_%>`/`-%>` 标记字符、不做 trim，
  QuickJS 下大量条目多出空行（107/109 语料条目用 trim 标记）。改为与 Legacy 共用 `tokenizeTrimmed`
  （= `tokenize` + `applyTrim`），两路渲染字节一致
- **guest `__proto__` 漏拦**：guest DANGER 表 `{ __proto__: 1, ... }` 的 `__proto__` 不产生自有属性，
  `isDanger('__proto__')` 恒 false，writePath 能污染 guest `Object.prototype`（同 pass 跨条目串扰 +
  合法 `vars` 写入静默丢进原型）。改用不依赖自有属性的冻结列表分段判定，对齐宿主 `DANGEROUS_PATH_SEGMENTS`
  （**非沙盒逃逸**：realm 边界成立、不跨 pass、不碰宿主全局）
- **渲染字节 parity 门**：原语料门只比回退集合、不比渲染字节，正是上面两条漏网的根因。新增采样字节门
  （排除 19/109 用 `Math.random()` 的条目——未种子化的原生 PRNG 是已知后端差异，可复现路径是 `rng` 命名空间）
- 验证：**185 文件 / 5406 tests + 3 skip**，typecheck / typecheck:vue / prettier 零错误

> 🔒 **工坊入口仍保持下线**：EJS 侧边界已具备，但 **SEC-01（正则 `replaceString` → `v-html` 的 XSS）
> 尚未修复**，它与 EJS 无关、独立成链。

### EJS 能力面 T0 — 混淆真实语料 + 合成语料双闸门（全 CI，零人工）｜ ✅ 完成（2026-08-01）

设计真源: `docs/planning/2026-08-01-ejs-capability-surface-design.md`（§10.5 测试策略 + §11 切片 T0）。

**背景**：仓库 `data/worldbooks/`（509 条目 / 45 含 EJS）只有真机语料的 **4 成**——真机三本命定之诗世界书是 754 条目 / 109 含 EJS / 1524 块。但真实内容不能进 git（4.4 MB + 内容授权协议），且良性语料**测不到危险路径**（`.constructor` / 死循环 / ReDoS 全是 0 命中）。

**交付两套互补语料，都在 CI 跑：**

**① 混淆真实语料**（`scripts/scramble-worldbook-ejs.mjs` + `tests/fixtures/ejs-scrambled-corpus.json` 660 KB）

- 正文**整体换填充串**（不做字符置换——置换保留字频、可被频率分析还原）；`{{宏}}` 保形不保内容（`{{setvar::系统名::XXX}}` 的载荷就是世界观正文）
- 代码区 **CJK 一致置换**：同字恒同 → `getvar('X')` 与 `=== 'X'` 仍相等、`setMessageVar`→`getMessageVar` 读写链仍通
- **ASCII 标识符一致重命名**：抹掉音译人名。白名单含 JS 内建 / 宿主 API / **lodash 方法名** / `localeCompare` 等宿主成员 / 契约 token（`stat_data`）
  - 🔴 实施期踩到两次：漏 lodash 方法名 → `_.chain` 变 `_.n1dbx`，测出来是「方法名被改坏」不是「shim 缺方法」；漏 `localeCompare` / `lastMessageId` 同理。**白名单不全 = 基线失真**
- **生成器自带闸门**：逐条目比对「原文编译结果 == 混淆后编译结果」，不一致拒绝写出
- 测试闸门：双向白名单（16 条已知回退，每条带 `fixedBy` 指向切片）+ 执行不抛穿 + 无残留 `<%` + 失败条目 vars 零残留 + 状态稳定 + **混淆有效性抽查**（9 个专有名词零出现）
- 片段补充：38 个**自足**代码块（跨块 `if {` 半截块由自足性闸门滤掉），含 6 个 `await` 片段作 T1 反向闸门

**② 合成语料**（`ejs-synthetic-corpus.test.ts`，36 例 + 3 skip）

- **A 语法覆盖 15 例**：按真机特征表逐项（跨块 if/for、IIFE、模板串、`String.raw`、展开、可选链、计算下标、命名捕获组、try/catch、`<%#`、`<%%`、未闭合降级…）
- **D 契约不变式 13 例**：pass 内写→读可见、stats 优先、写永不穿透 stats、只读隔离、失败整体回滚（引用不变）、危险段拒写、环安全、静动分层字节稳定、差量前缀与体积护栏、代码位宏改写
- **E 对抗 8 例**：原型污染（写入侧 + 出境侧）、深递归、不可字符串化抛出物、超大输出；**3 例按 `INTERRUPTIBLE_BACKEND` 开关 skip**（死循环 / 灾难回溯 / `repeat(1e9)`——当前后端同步不可中断，真跑会挂死测试进程，vitest 超时救不了），并配**元测试保险丝**盯着开关
- 🔴 **两条「已知洞」用例断言当前事实并要求反转**：构造器逃逸目前**可以**拿回真全局（SEC-02）、`await` 目前编译失败。隔离后端 / AsyncFunction 落地时会红，逼实现者回来更新

**基线（16 条回退，全部有主）**：YAML×2 / getChatMessage×3 / lastMessageId×2 / message_id×1 / `_.cloneDeep`×2（shim 缺 9 方法）/ await×3 / 宏嵌代码位×3（设计内不修）。

**验证**：全仓 **177 文件 / 5186 tests 绿 + 3 skip**，typecheck / eslint 零错误。新增 `npm run ejs:fixture` 刷新夹具。

### 工坊 P2 补丁 — 代码位内嵌 ST 值宏改写（`{{roll}}` / `{{random::}}`）｜ ✅ 完成（2026-08-01）

设计真源: `docs/planning/2026-07-31-workshop-phase2-ejs-design.md` §4（原「注定回退」行已改写为已解决）。

**问题**：上游（ST + 酒馆助手）宏由 ST 核心**先**展开、EJS **后**求值，所以语料写得出 `<%_ if ({{roll 1d100}} >= 100) { _%>`（event.json uid 358）。本引擎 ADR-30 D1 的顺序是反的（EJS 在前、宏剥离在后），照直编译即 SyntaxError → 整条目回退原文注入，模板源码直喂 AI。

**修法**（不动 D1 顺序）：`ejs-runtime.ts` 编译期新增 `rewriteCodeMacros` —— 把**代码位**（`<% %>` / `<%= %>` / `<%- %>`）里的**自足值宏**降成沙盒调用：

- `{{roll 1d100}}` / `{{roll::1d100}}` → `__roll("1d100")`（复用 `dice.ts` 的 `parseDiceFormula` + `rollDice`，公式不可解析取 0 不抛错）
- `{{random::A,B,C}}` → `__random("A,B,C")`（语义对齐 `preset-loader.resolveRandoms`）

**三条不变式**（写进源码头注释，改前必读）：

1. **只动代码位** —— 文本位的宏原样交下游宏链，`{{user}}`/`{{getvar}}`/`{{setvar}}` 既有行为零改动
2. **只认自足值宏** —— `{{user}}` 在代码位多嵌于字符串字面量（实测 dlc#479 / system_core#417 共 5 处），改写反而破坏输出；`{{getvar}}` 取值依赖宏链 setvar 表，求值时机不安全
3. **改写成调用而非字面值** —— 正文字节不变 → `getCompiled` 的 session 级编译缓存照常命中，且每次执行真正重掷（字面值代换会把首轮结果冻死在缓存里）

**验证**：`ejs-runtime.test.ts` 新增 9 例（uid 358 形态、修正量、双冒号写法、不可解析取 0、区间、文本位不动、代码位 `{{user}}` 不动、引号注入、缓存不冻结）；全语料冒烟白名单 **8 → 7 条**（uid 358 出列，反向闸门已验证它真的不再回退）。全仓 175 文件 / 5136 tests 绿，typecheck 零错误。

### 词条效果贯穿链路修复 S4 — prompt 模板 + 失败品链路 + Skill 落库补字段 ｜ ✅ 完成（2026-08-01）

实施计划: `docs/archive/planning/2026-08-01-item-gen-combat-link-plan.md` §3 S4；待办追踪: `docs/archive/planning/combat-v3-fix-backlog.md`。S1-S3 打通 modifiers/automaton 代码链路后，S4 补齐 AI 侧模板 + 失败体验 + 技能生产加值落库（问题 2 + S2-2 收口）。

**S4a Skill 落库补 modifiers（收 S2-2 技能生产加值）:**

- `types.ts` `Skill` 接口补 `modifiers`/`buffs`/`divinity` 字段（S3 已加 automata）
- `char-gen-agent.ts` `assembleCharacterState` skills 映射透传 modifiers/buffs/divinity
- `agent-tools.ts` `collectCraftToolBonus` → `collectCraftBonuses`：同时收集**装备**（toolBonus，C 位）+ **技能**（skillBonus，B 位）「生产检定」modifier → craft_check/craft_settle 两处接线
- **S2-2 闭环**：技能「锻造辅助 生产+3」→ craft_check fixedBonus 含 +3（此前 skillBonus 恒 0）

**S4b craft_gen prompt（agent-config.json）:**

- `<item_requests>` 的 `<request>` 加 `<affix>` 词条意图子元素（`<affix>锻火余温：命中+2</affix>`），成功示例更新
- **失败/大失败也输出 `<item_requests>`**：失败品/残料（type="inventory"、quality=普通），失败 XML 示例 + 标签说明表 + 自检清单同步
- 失败品是象征性补偿，不结算 EXP/FP、不写战斗词条

**S4c item_gen prompt（agent-config.json）:**

- M3.5 的 `<automaton>` 注释段 → **具体 JSON 模板 + 2 示例**（damage.after 吸血 / check.hit 残血追击）+ 18 窗口清单 + trigger 封闭文法 + intents 8 大类 + ctx 根段白名单（防止 AI 产出不合规 JSON 被编译期静默剔除）
- 新增「收到 `<affix>` 必须翻译成 modifiers/automaton」硬性规则；生产向词条 → 检定类 `checkType='生产'` 说明
- `<equip>` 输出格式示例补完整 `<modifiers>`（含 checkType='生产'）+ `<automaton>` 块

**S4d 失败品链路（craft-gen-chain.ts）:**

- `runCraftGenChain`：item_gen 调用条件从 `success && itemRequests.length>0` → `itemRequests.length>0`（成功/失败都发）
- `buildCraftPatches`：失败时只落失败品 add_item（**不 auto-equip** / 不结算 EXP/FP）；成功路径保持 auto-equip + 结算
- 新测试 3 用例（失败装备失败品 / 失败库存失败品 / 成功回归不破坏 auto-equip）

**验收:** S4a（技能生产加值落库 + craft_check 生效）、S4d（失败品落库 / 成功回归）全绿。全量 **5126 测试 / 175 文件全绿**（+5）；typecheck 0；prettier 干净（agent-config.json 经 restringify 字节稳定验证，未跑 prettier）。

### 词条效果贯穿链路修复 S3 — `<automaton>` DSL 自由效果进 v3 战斗 ｜ ✅ 完成（2026-08-01）

实施计划: `docs/archive/planning/2026-08-01-item-gen-combat-link-plan.md` §3；待办追踪: `docs/archive/planning/combat-v3-fix-backlog.md`。S1/S2 打通 modifiers 链路后，S3 让 AI 产的自由效果 DSL automaton（`<automaton>` JSON）走通「解析 → 落库 → 编译 → 战斗生效」全链路（问题 1）。

**解析**：

- `char-gen-agent.ts` 新增 `parseAutomataXML`（复用 parseModifiersXML 容错模式：自闭合视为空 / 跳过注释 / 单行 parse 失败 warn 跳过 / 缺 subscribe+intents 判别跳过）
- 接入 `parseSkillsXML`/`parseEquipmentXML`/`parseInventoryXML` + JSON 兜底 `parseItemGenJSONLoose`；描述预剥离 automaton 块防污染

**类型**：`ItemGenOutput`（skills/equipment/inventory 三组元素）+ `InventoryItem` + `Skill` + `CombatParticipant` 加 `automata?: EffectAutomaton[]`（type-only import combat-v3/types）

**落库**：`assembleCharacterState`（三处透传）+ `applyAddItem`（补收 automata）+ `buildCraftPatches`（equipment/inventory 透传）

**编译**：`characterToCombatParticipant` 收集已装备物品 automata + **被动技能** automata（主动技能不走被动效果）→ `CombatParticipant.automata`；`createCombatState` `compileEffectProgram({...automata})` 编译进 activeEffects。DSL 编译期 9 条校验（A3-3）自动兜底不合规 automaton（subscribe 越界等剔除）。

**验收**: S3-1 ~ S3-4 全绿（解析 4 用例 + 编译 2 用例 + 落库 2 用例 + participant 收集 4 用例）。全量 **5121 测试 / 175 文件全绿**（+12）；typecheck 0；prettier 干净。

### 词条效果贯穿链路修复 S1+S2 — 物品/技能介入制造 + 落库链路 ｜ ✅ 完成（2026-08-01）

实施计划: `docs/archive/planning/2026-08-01-item-gen-combat-link-plan.md`；待办追踪: `docs/archive/planning/combat-v3-fix-backlog.md`。M5 退役 v2 后排查发现，item_gen 生成的装备词条（modifiers）在 v3 战斗/制造里没生效。本批修正向链路（落库丢 modifiers）+ 反向链路（物品/技能介入制造）。

**S1 正向链路闭环（applyAddItem 落库补收 3 字段）:**

- `state-manager.ts` `applyAddItem` 此前只收 9 字段，丢 `modifiers`/`buffs`/`divinity` → craft_gen→item_gen 产物 + item_gen 独立链（开局/char_gen）装备词条都落不了库。现补齐，一条修复通两条链。

**S2 反向链路（物品/技能介入制造）:**

- `effect-types.ts` `CheckModifier.checkType` 加 `'生产'`（世界书《品质效果限定》检定类含生产检定修正）
- `combat-item-validator.ts` `VALID_CHECK_TYPES` 加 `'生产'`
- `agent-tools.ts` `craft_check`/`craft_settle` 新增 `collectCraftToolBonus()`：从已装备物品收集「生产检定」modifier → `toolBonus`（世界书《生产制作协议》检定加值 = 属性+技能+道具+身份）
- **S2c 世界书语义落地**：`craft-dc.ts` `calcCraftCheck` 把 toolBonus 从 DC 减免拆出——**只进 fixedBonus（检定加值分子），不再同时减免 finalDC**（「检定加值」与「DC 减免」是两条独立声明）
- **防泄漏**：`compile.ts` 检定分支 `checkType='生产'` → 返回 null（不编译进战斗，否则 slotMap 落到 hitBonus 误成命中）
- **skillBonus 留 0**：落库 `Skill` 接口无 modifiers 字段，技能生产加值待 S4 补（字段级已支持）

**验收:** S1-1/S1-2（落库保留）、S2-1（装备生产+5 → craft_check 含 +5）、S2-3（回归护栏）、S2-4（战斗不误收）全绿；S2-2（技能生产加值）阻塞待 S4。全量 **5109 测试 / 174 文件全绿**；typecheck 0；prettier 干净。新增 6 用例。

### 战斗 v3 M5 — 收尾：默认翻 v3 + 退役 v2 + 文档同步 ｜ ✅ 完成（2026-08-01）

架构真源: `docs/reference/combat-system-architecture-v3.md`（§十四 引擎边界 / §十五 模块迁移映射表）；实施计划: `docs/archive/planning/2026-07-31-combat-v3-implementation-plan.md` §8。把 v3 从「可选引擎」翻转为「默认引擎」，退役 v2 战斗运行时。**战斗 v3 全里程碑（M0→M5）收尾**。

**PR1（翻默认 + 文档，不删代码，观察一版本周期）:**

- `types.ts` `combatEngineVersion` 默认 `'v2'` → `'v3'`（A5-1）；`game-pipeline.ts` 分支点兜底 `?? 'v3'`（旧存档无字段也走 v3）
- 文档同步（A5-4）：v2 架构文档加退役横幅（保留作为纯计算规则引用）/ `combat-agent-api.md` 标 v2 专用 + 指向 v3 接口 / handoff 文档收尾 + §2 待补完表标 ✅ 指向架构节号 / AGENTS.md 架构图加 `combat-v3/` 子目录 + ADR-20/29 补战斗内走 DSL

**PR2（真正退役 v2，主人拍板选 A）:**

- 🗑 删 6 文件（含测试 12 个）：`combat-runner` / `combat-pipeline` / `combat-actions-pipeline` / `combat-modifier-inject` / `combat-resolver` / `combat-settlement-pipeline`（职责已由 v3 接管）
- 🆕 `combat-v2-types.ts`：迁移存活契约（CombatClient/CombatEvent/PipelineContext/COMBAT_EVENTS/characterToCombatParticipant），v3/agent-tools/game-store/morale-pipeline 改指
- v2 分支优雅退役：`game-pipeline.ts` 打回 'v2' → 优雅提示（不炸、无悬空 import，A5-2）；`agent-tools.ts` 删 `AGENT_TOOL_MAP['combat']` + executeCombatToolCall + 19 v2 工具（保留 `combat_v3`）；`agent-config.json` 删 combat 条目（python 精确切片，保留 combat_v3）
- ✅ 保留（v3 内核在调）：`combat-panel` / `combat-damage` / `combat-intention` / `combat-turn` / `combat-morale-pipeline` / `combat-item-validator`

**验收:** A5-1 ~ A5-4 全过（默认 v3 / v2 优雅退役可打回 / typecheck+test 全绿 / 文档 4 处同步）。全量 **5101 测试 / 174 文件全绿**（5245 - 144 v2 测试块）；typecheck 0；prettier 干净；零残留引用。

**遗留:** `game-pipeline.ts` 的 flag 分支结构保留一个版本周期（下个周期再删 'v2' 分支与 flag 本身）。

### 战斗 v3 M4 — 压力测试：7 场 fixture 全绿 + RuleKey 补全 + divinity 泛化 + eventHash 冻结 ｜ ✅ 完成（2026-08-01）

架构真源: `docs/reference/combat-system-architecture-v3.md`（§八 closed RuleKey 与 divinity 压制 / §九 反射专项 R1-R8 / §十三 DomainEvent）；实施计划: `docs/archive/planning/2026-07-31-combat-v3-implementation-plan.md` §7。这是**最重的一个里程碑**——机制层（4 RuleKey + divinity 泛化）+ 窗口接线层（修 M3 真实缺口）+ replay harness 升级 + 7 场 fixture 端到端 + eventHash 冻结。

**机制层（A4-3/A4-4）:**

- `rule-keys.ts` — 四把 RuleKey 全注册（terminal.forceTerminal / morale.forceState / action.freezeSlot / death.threshold，各带 schema + divinity 门槛 + merge policy）+ `resolveOverride` 真正解析 + **`divinitySuppression(atk, def)`** 泛化：差 1~4 级 → ±20%/40%/60%/80%，≥5 级 → `{ certain: true }`（必成/必败，**不消费骰子**）
- `phases/attack.ts` — check.intent 意图对抗接压制（差≥5 跳过 intentCheck 骰，A4-4）+ unit.beforeDown 接 death.threshold（PreventDeath → DamagePrevented + 同批原子提交，A4-3）
- `intents.ts` — ApplyStatus.contest 接压制（守方 div 高≥5 状态抵抗）+ OverrideIntent → freezeSlotPatches
- `unit-turn.ts` — action.freezeSlot 生效（被冻结槽位不发）+ turn.open 窗口触发源
- `state.ts` — applyPending 合并 frozenSlots（max_rounds）+ applyOutcome 落 frozenSlots

**窗口接线层（修 M3 真实缺口）:**

- `attack.ts` `finalizeAttack` ⑨ damage.after **不再丢弃 evaluateWindow 结果** → `applyAfterWindow` 接 applyIntents（**M3 遗留：反射 intent 从未落地**，case-24/x1 跑不通的根因）
- **`reflectChain` 链式反伤递归**：depth 传播 + 每轮查新受击方被动 + R6 depth≥2 → `mutual_cancel` + `NarrativeCue('反射湮灭')`（case-x1 互反熔断，A4-2）
- R8 反伤命中骰 attackHit 通道 + 优势/劣势 + BeginOutput 续杯
- `windows.ts` resolveNumber 补全：parseExpression → evaluate → fallback（错误隔离不抛出），`ctx.damage.preReduction * N` 表达式可求值

**replay harness 升级（A4-1 地基）:**

- `replay.ts` — **M0 空转 → 驱动真实内核**（openCombat + dispatch 循环），RequiredInput 自动处理（BeginOutput 续杯 / PlayerCommand / CharGenRequest / EffectChoice / BoundedAdjudication）
- hash 基于 **DomainEvent 序列**（A4-5）；`fixtureBundle` 统一英文 attrs
- `reducer.ts` `adjudicate` — `terminal.forceTerminal` 落 `state.terminal`（case-09 认知剥夺终局生效）

**7 场 fixture + contract test（A4-1/A4-2）:**

| fixture                               | 断言重点                                                                    |
| ------------------------------------- | --------------------------------------------------------------------------- |
| case-06-summon（全量）                | 召唤端到端：UnitSummoned + this_round_tail 当回合参战 + FP 300→200          |
| case-07-prevent-death（全量）         | PreventDeath 保命（death.threshold）                                        |
| case-09-concept（全量）               | damage + roundCount + forceTerminal 落 state（Adjudicate → RuleOverridden） |
| case-13-time-freeze                   | freezeSlot 端到端：理查德 TurnOpened 0 攻 0 动                              |
| case-24-reflection（全量）            | 反射 depth=1 落地 + 攻方 HP 扣减                                            |
| **case-x1-mutual-reflection**（新增） | 双方 30% 反伤 → depth 2 熔断 → 反射湮灭 + 无 depth≥2 事件                   |
| **case-x2-true-death-revive**（新增） | HP→0 → death.threshold（divinity 6）→ 保命 + DamagePrevented                |

**eventHash 冻结（A4-5）:** 7 场 fixture 的 `expected.eventHash` 从 null 升级为具体 hash（h1vj9zgo 等），contract test 断言 `result.hash === fixture.expected.eventHash`——此后任何改动导致 hash 变化必须在 PR 说明。

**顺手修的:** `applyPending` 同名 buff tick 语义（remainingTime 不同=覆盖/相同=叠层）；DamageReflected.depth 用本轮深度（修 OBO 偏移）。

**验收:** A4-1 ~ A4-6 全过（5 场全量 + 2 极端 + 4 RuleKey + divinity 泛化 + eventHash 冻结 + 第 07 场续杯）。全量 **5245 测试 / 180 文件全绿**（combat-v3 291 / 35 files）；typecheck 0；prettier 干净；no-nondeterminism 守卫通过。

### 战斗 v3 M3.5 — 开放性出口：CharGenRequest + BoundedAdjudication + prompt 改写 ｜ ✅ 完成（2026-08-01）

架构真源: `docs/reference/combat-system-architecture-v3.md`（§十 char_gen 战斗中调用 / §十一 BoundedAdjudication 有界裁决）；实施计划: `docs/archive/planning/2026-07-31-combat-v3-implementation-plan.md` §6。把 v3 内核从「封闭战斗」打开——召唤走 char_gen（CharGenRequest），创意效果走有界裁决（BoundedAdjudication），并改写 `combat_v3` / `item_gen` / `char_gen` 三个 prompt。

**新建 3 文件:**

- `combat-v3/adjudication.ts` — `evaluateAdjudication(p, state)` 纯函数六步验证（照架构 §11.2）：divinity 硬门槛 <5 reject（**A35-4**）/ 目标合法 / RuleKey 已注册 / 不变量 / 边界 / 冲突检测；通过产 `AdjudicationAccepted` + `RuleOverridden`（或 `MiracleTriggered`）+ journal 带 reason（A35-5）
- `combat-v3/summon-pool.ts` — §6.4 预生成召唤物池最小实现（key 归一化 + `lookupSummon`），内容留空走实时 char_gen（「M3.5 不做也能验收」）
- `combat-v3/phases/spawn.test.ts` — A35-1/2/3 + actionEconomy 三态 + FP 原子扣费

**关键改动:**

- `coordinator.ts` — 替换 M2 两处 `throw UnsupportedInM2`：**CharGenRequest** 路由（③a 先查池 → ③b `await runCharGenForCombat` → ④ 解析校验 `SummonedUnitDefinition`（divinity≤cap clamp / 属性总和≤budget 等比缩放 / joinTiming 缺省 next_round_head / automaton 走 compileEffectProgram 失败剔除不阻断）→ ⑤ 提交 `SupplyUnit`）；**BoundedAdjudication** 路由（调 evaluateAdjudication，reject → EffectRejected(ADJUDICATION_REJECTED) 流回；通过 → 提交 `Adjudicate`）。**EffectChoice 保留 throw**（plan §6.7 只要求替换另两路）
- `reducer.ts` — `SupplyUnit` frame 恢复分支（plan §6.2 ⑥）：从冻结 frame 续跑 → 插 state.units → joinTiming='this_round_tail' `draw(initiative,1)` 插先攻序列尾部 / 'next_round_head' 下轮参与 → actionEconomy 三态槽位 → duration → `ApplyStatus('召唤时限', rounds)` → automaton 增量进 ActiveEffectIndex → **与 SpendResource(FP,100) 同一次原子提交**（不变量④）→ `UnitSummoned` + `ResourceSpent`；`Adjudicate` 内核重锤验证（持完整 CombatState 验 target.divinity）产事件 + journal
- `phases/action.ts` — `SpawnOrDespawnIntent` 且 `templateRef` 缺省 ⇒ freeze spawn frame 返回 `RequiredInput.CharGenRequest`（A35-1，内核不存 Promise）；命中 ⇒ 直接产 UnitSummoned
- `phases/round.ts` — 召唤时限到期 `round.close` 移除 → `UnitDespawned` + updateIndex 摘 automaton（A35-3）
- `char-gen-agent.ts` — 新增 `runCharGenForCombat`（战斗中、单个、**不落库**，复用现有链跳过 buildPatches/DB）；与 `runCharGenChain` 并列，不改现有入口
- `types.ts` — 定型 `Adjudicate`/`SupplyUnit` payload、`RequiredInput.CharGenRequest`/`BoundedAdjudication` 完整形状、新增 `SummonedUnitDefinition`/`ProposedAdjudication`/`AdjudicationResult`
- `state.ts` / `phases/outcome.ts` — `removeUnitIds`/`activeEffects` 收进 `applyOutcome`；修 `applyPending` 同名 buff tick 语义（remainingTime 不同=覆盖，相同=叠层）

**prompt 改写（`data/defaults/agent-config.json`，raw slicing 禁 prettier）:** `combat_v3` 删除掷骰指令（骰值由内核提供）+ 删除判输赢调 combat_end（终局内核判）+ 改为逐步决策模式（每次一个 Command）+ 新增「无法用标准动作表达 ⇒ submit_adjudication，且仅当 divinity ≥ 法则级」+ 保留叙事摘要（write_summary ≤500 字）；`item_gen` 输出改 `<automaton>` JSON 块 + 格式约束段（subscribe 窗口清单 / trigger 封闭文法 / intents 8 大类 / divinity ≤ 物品声明）；`char_gen` 新增 `combatParticipation` 输出段。**采 additive**：新增段为可选，保留 `<script>` 主链（避免破坏 assembleCharacterState 与既有测试）。

**`reference/agent流程测试/agent预期分析.md`:** 新增 §5.5 combat_v3 完整输出追踪（思维链 → 工具调用序列 → JSON）+ 下游解析链路。

**验收:** A35-1 ~ A35-5 全过（templateRef 缺省触发 / joinTiming 时序 / 时限到期移除 / divinity<5 reject / 通过产事件+journal）。全量 **5191 测试 / 169 文件全绿**（新增 25）；typecheck 0 错误；prettier 干净。

**已知遗留（M4 对齐）:** 第 06 场 fixture 端到端（A35-6）未做——fixture 是 concept 版（`_synthetic`，用老 DeclareAction+summon payload 结构），与 SpawnOrDespawnIntent 内核流不对接，M4 重做；`<automaton>` JSON 实装消费（compile → windows 求值）归 M4；`runCharGenForCombat` 召唤物防御/DR 用保守默认 0，后续精化。

### 战斗 v3 M3 — 效果系统：DSL + 编译链 + windows 实装 + damage.preview ｜ ✅ 完成（2026-08-01）

架构真源: `docs/reference/combat-system-architecture-v3.md`（§五 ReactionWindow / §六 EffectIntent / §七 EffectAutomaton DSL + 编译链 / §九 反射专项）；实施计划: `docs/archive/planning/2026-07-31-combat-v3-implementation-plan.md` §5。把「效果」从 v2 的任意 JS 脚本（`new Function` 执行）翻转为**声明式 automaton + 封闭微文法表达式**，`windows.ts` 从空转变实装。**战斗内全链路零 `new Function` / `eval`**（铁律 2，C1 战斗内消解）。

**新建 `combat-v3/automata/` 子目录 + 2 文件:**

- `automata/parser.ts` — 递归下降 parser：token 集封闭、词法期拒绝白名单外 token（`=`/`[`/`{`/反引号/`;`/`new`/`function`/`this`/未知标识符）、`ctx.` 点分路径合并、`parseCmp` 非结合（`a<b<c` 报错）、**`ExprSyntaxError` 带 1-based 列号**（A3-1）
- `automata/interpreter.ts` — 零 eval AST 解释器：字面量/路径/白名单函数（min/max/floor/ceil/abs/percent/has）/一元/二元；除零返回 0；未定义 ctx 路径抛 `ExprEvalError`（错误隔离）
- `automata/compile.ts` — `compileEffectProgram` 三来源编译链（① `modifiers[]` → push-handler automaton（ADR-29）/ ② `ParsedEffect` → 内建 adapter / ③ AI automaton JSON）+ **9 条编译期校验**（窗口存在/trigger 文法/kind∈8 大类/RuleKey 白名单/divinity≤所有者/数值 clamp/ctx 路径根段/五维直改/前缀，A3-3）
- `automata/builtins.ts` — 15 条内建映射（固伤/伤害%/受到伤害-%（修 M-6）/命中/闪避/先攻/DR/穿透/反伤/吸血/护盾/DoT/HoT/暴击率/次数）
- `automata/index-active.ts` — `buildIndex`/`updateIndex`：按窗口分组并按 §5.3 排序、离场移除
- `automata/reflection.ts` — 反射专项（§九）：R4 preReduction 基准 / R6 depth=2 熔断产 `NarrativeCue('反射湮灭')` / R7 基准不放大 / R8 attackHit 通道
- `intents.ts` — `validateBatch`（batch 内一个非法 ⇒ 整批 reject + `EffectRejected`，**不取消**核心攻击与同窗口其他 automaton，A3-7）+ `applyIntents` 解释执行
- `windows.ts`（实装）— 求值顺序（窗口→divinity→priority→stable id）/ 在场过滤 / charges 耗尽跳过 / trigger 错误隔离 / batch 原子性 / **预算 64 截断 + BUDGET_EXCEEDED**

**damage.preview 全流程（§5.4）:** `phases/attack.ts` 步骤⑥ 接 `RequestChoice`：`hasSubscribers` 判空 → 有订阅者则冻结 `ResolutionFrame` → 返回 `RequiredInput.EffectChoice`；`reducer.ts` 加 `DeclareBlock` frame 恢复分支 → 格挡 intent batch → **回到 `damage.compute` 重算**（不在 final 上打折）→ 487→97 比例。无订阅者**不暂停**（A3-6）。

**修改文件:** `combat-item-validator.ts` 新增 v3 共享常量（`V3_WINDOW_KEYS`/`V3_INTENT_KINDS`/`V3_RULE_KEYS`），**v2 运行时入口保留不删**；`phases/outcome.ts`/`round.ts`/`action.ts` 适配 Windows ctx；`state.ts` 加 `freezeFrame`/`restoreFrame`。

**验收:** A3-1 ~ A3-8 全过（parser 列号 / evaluate 零 eval / 编译期剔除 / modifier push-handler / 487→97 重算 / 无订阅不暂停 / batch 原子性 / 第 24 场反伤 depth=2 熔断）。全量 **5166 测试 / 166 文件全绿**；typecheck 0 错误；lint 0 error。

**M3 修复的 Critical/Major:** C1（战斗内消解：全链路零 `new Function`）/ M-6（守方百分比进 `collect_defender_mods`）/ M-2（ActiveEffectIndex 通电）/ M-12（窗口递归 ≤5 + 反射 depth ≤2 + 预算 64）/ M-15（automaton 返回 undefined 视为空 batch）。

**已知遗留（M3.5 对齐）:** Coordinator 的 `EffectChoice` 路由仍 `throw UnsupportedInM2`（M3 只做内核，M3.5 接 game-store→UI 格挡询问）；`makeWindowRuntimeCtx.resolveNumber` 对非数字表达式返回 fallback（M3 范围限于 damage.preview 全量求值，其余窗口表达式求值 M3.5/M4 补全）；`reflection`/`charges` 内建特判。

### 战斗 v3 M2 — 接线：Coordinator + feature flag + 双投影 + 前端桥 ｜ ✅ 完成（2026-08-01）

架构真源: `docs/reference/combat-system-architecture-v3.md`（§十三 双投影 / §十四 引擎边界 + Coordinator + feature flag + 四态 UI / §十二 FP 协议）；实施计划: `docs/archive/planning/2026-07-31-combat-v3-implementation-plan.md` §4。把 M1 的内核骨架接到真实业务路径：Coordinator 驱动完整战斗循环、feature flag 整场切换、投影 A（UI）/B（Agent 文本面板）、前端 Command 桥。v2 路径一行未删（flag 默认 `'v2'`）。

**新建文件（`combat-v3/`）:**

- `index.ts` — **唯一公共出口**：`openCombat(NewCombat | RestoreCombat): CombatSession` + 公共类型 + `runCombatV3`（coordinator 公共 seam）。internal 一律不导出（架构 §十四 14.1）
- `coordinator.ts` — `runCombatV3(opts)` 协调循环：openCombat → 首注骰 → dispatch 循环（无 requiredInput 则自动推进）→ 终局 RequestSettlement → **一次 `commitChatState`**（A2-1）。`routeRequiredInput` 四路由穷尽 switch（`default: never` 兜底，A2-3）：PlayerCommand（玩家→store / 敌方→Agent）/ BeginOutput（注骰）/ EffectChoice·BoundedAdjudication·CharGenRequest（M2 `throw UnsupportedInM2`）。`abandon()`：session 丢弃、FP 不落库、解除 isGenerating（**C4**）。敌方 Agent 工具预算 `MAX_TOOL_ROUNDS=8`，超限自动 pass
- `projection-ui.ts` — 投影 A：`projectToUi(events)` 对 **29 个 DomainEvent 穷尽 switch**（A2-6，漏一个编译不过）。v3 新增映射为 `v3_*` CombatEvent 变体（扩展 `combat-runner.ts` 的 CombatEvent 联合），v2 分支保留
- `projection-agent.ts` — 投影 B：`projectToAgent(view)` 从唯一 CombatView 生成 `<action_info>` 文本面板（M2 基于 CombatView 而非内部 CombatState——kernel 闭包藏 state，已标注为 M3 若需完整状态再调整）
- `fixtures/case-09-concept.fixture.json` + `case-09.test.ts` — 第 09 场端到端（真理火球 / 处决人 / FP 2400），断言 `roundCount` / `damage` / `terminal.reason: 'force_terminal'` / `fpDelta`

**修改文件:**

- `game-pipeline.ts` — `handleCombatTrigger` 加 **feature flag 分支点**（唯一，架构 §十四 14.5）：`combatEngineVersion === 'v3'` 走 `runCombatV3`，`'v2'` 走现有 `runCombat`（:1196-1225 保留）。v3 分支组装 bundle（`characterToCombatParticipant` 复用 combat-resolver）+ 前端 Command 桥（pending resolver）+ coordinator 句柄暴露给 store
- `game-store.ts` — 新增 `v3ActiveCombat` / `combatCoordinator` 句柄 / `submitCombatCommand`（自动补 `commandId`+`expectedRevision`）/ `abandonCombat` / `applyCombatEvent` v3 变体分支；v2 分支保留
- `agent-tools.ts` — 新增 `AGENT_TOOL_MAP['combat_v3']`（6 工具 + 4 只读，§4.4）；**不动** `['combat']`（v2 回滚要用）
- `agent-config.json` — 新增 `combat_v3` agent 条目（最小可用：逐 Command 决策、不掷骰、不判终局）
- `combat-runner.ts` — `CombatEvent` 联合扩展 v3 变体（`v3_*`），v2 变体原样保留

**验收:** A2-1 ~ A2-6 全过（v3 端到端一次 commitChatState / v2 行为完全一致 / RequiredInput 四路由穷尽 / abandon 不落库 / 摘要回注 / 29 DomainEvent 全映射）。全量 **5050 测试 / 157 文件全绿**；typecheck 0 错误；vue-tsc 0 错误；lint 0 error。

**M2 修复的 Critical/Major:** C4（abandon 流程）。M1 已修的 C3/C5/C6/C7/M-1/M-3/M-4/M-9 由 A2-1 端到端验证。

**已知遗留（M3 对齐）:** 前端 Vue 组件（CombatActionBar/CombatPanel 等）留最小改动、当前仍走 v2 渲染路径（标注 M2.5 前端完善）；`projectToAgent` 基于 CombatView 而非完整 CombatState（kernel 闭包藏 state）；`toPatches` 只算 FP 结算 patch（EXP/战利品 M4 settlement.before 补）；EffectChoice / BoundedAdjudication / CharGenRequest 三路由 `throw UnsupportedInM2`。

### 工坊 P4 — 上游功能对齐（B1–B5）｜ ✅ 完成 待真机（2026-08-01）

参照物: 上游工坊自己的两个客户端（`github.com/AkabaneSaki/myrepo`，本地克隆 `E:\Projects\myrepo`）——
worker 托管的工坊页 `cloudflare/src/pages/home/*`（~2100 行字符串拼装的原生 JS）与 ST 扩展
`src/CreativeWorkshop/*`。**方向是抄功能不抄实现**：我们有类型、有测试、有主题体系，
上游那套 `innerHTML` 全量重绘 + 手写 `escapeHtml` 的做法照搬进来是倒退。

**B1 展示面**

- `workshop-cover.ts`（新）— 封面候选链 `wsrv.nl 代理(640/webp) → 原图`，组件按序试、走完交回自己的首字母兜底。
  上游封面存 R2 原图（3 MB PNG 是常态），一页 20 张直连原图 = 开一次浏览模态下 60 MB
- `workshop-upstream-error.ts`（新）— Cloudflare 平台错误**优先于**业务错误：1027 日额度耗尽 / 1102 资源超限 /
  429 限流 / HTML 拦截页。⚠️ 顺序要紧——平台错误体有时也是带 `message` 的 JSON，那句 message 是英文栈信息
- 类型徽章（系统/扩展/角色/事件）+ 卡片下载数 + 加载更多分页（替掉上一页/下一页）

**B2 账号面**

- `WorkshopListingMeta`（新，第二个 sidecar）— 作者身份 + 审核状态。与 `WorkshopSocialMeta` 同一条纪律：
  **纯内存、绝不落库**。不并进 `WorkshopProjectMeta` 是因为那个类型是落库实体的投影
- `listMyProjects()` — 上游一次全量返回、不吃任何筛选参数，所以该视图的搜索/标签只能落到本地，
  排序与「加载更多」整个不出现（摆一个点了没反应的控件比没有更糟）
- 三视图切换：全部 / 我的项目 / 订阅与已装。后者是纯派生视图，不发请求

**B3 更新改动预告**

- `workshop-diff.ts`（新）— ★ 与上游实现的根本不同：上游重拉详情再把两边**各自重新归一化**一遍去比
  （两套字段读法），转换规则一改 diff 就开始撒谎。我们拿 `planInstall()` **已经算出的那批条目**去比，
  预告与提交在结构上不可能不一致
- `WorkshopConflictModal` 现在对**每一次更新**都出现，不只有冲突时。加/删条目同样不可逆，此前一个字都不说。
  有冲突才用「确认覆盖你修改过的条目」那句标题，否则只是「确认更新」

**B4 投稿面**

- client 写侧：`createProject` / `updateProject` / `setProjectVisibility` / `deleteProject` /
  `uploadProjectFile`（载荷·正则）/ `uploadProjectCover`（multipart）
- 🔴 **编辑已发布项目上游会开草稿并返回草稿 id**（`createDraftFromPublished`），后续文件必须传到新 id 上——
  传回旧 id 就是在改线上那一版。这是整个投稿面最容易错的一处，测试专门钉住
- `WorkshopSubmitModal`（新）— 四步进度逐步亮出；中途失败明确告知「项目已经建好了，去我的项目里编辑它补传，
  别再走一遍新建」（重走会留下第二个空项目）
- 卡片上的作者管理动作（编辑/隐藏/删除），按 `listing.authorId === 登录用户` 判定而非按所在视图判定

**B5 审核面（管理员）**

- client：`listPendingProjects` / `reviewProject` / `listAdmins` / `listAdminLogs` / `setAdmin`
- `WorkshopAdminModal`（新）— 待审核 / 管理员 / 操作日志三 Tab 合一（上游分三个入口）；后两个超管才可见
- 驳回**必须填理由**——理由会落到项目行上，作者在「我的项目」里看得到；不给理由的驳回等于让作者去猜
- 🔴 权限判定只决定**画不画入口**，不是安全边界：真门禁是上游那几行 403。客户端那份 `isAdmin` 是同一枚
  token 里抄来的显示用旗标，拿它当门禁等于把权限交给一个 localStorage 值

**与上游刻意不同的三处**（都写进了各自文件头）

1. 没有任何基础标签的项目**不出徽章**。上游 `getBaseTag` 退回 `BASE_TAGS[0]`，会把只挂「路边」的项目
   盖章成「系统」——而「系统」恰恰是最需要用户警惕的那类（D12）
2. diff 由安装计划派生，不重新归一化一遍（见上）
3. 保留我们自己的主题化占位图，不用上游那张深色 "No Preview" SVG（parchment 主题上是一块黑斑）

**上游的一个真 bug（未跟随）**: 上游搜索框只在**已加载的页**里做客户端过滤，`fetchProjects` 从不发
`?search=`，而它自家 API 支持。我们一直是服务端搜索，不跟。

**真机走查发现并修掉的两条（2026-08-01 当天）**

1. **待审核项目「删除」点了没反应** —— 二次确认用的是原生 `window.confirm`，它在内嵌
   webview 里会被**直接自动关掉并返回 false**，于是删除表现成「什么都没发生」：没有报错、
   没有请求。Chrome 里正常，所以极易被当成后端问题。改成应用内模态（与「卸载」那道确认同款），
   顺带排除了原生弹窗与主题格格不入的问题。⚠️ 上游服务端**不禁止**删除 pending 项目
   （`ProjectDelete` 只校验登录与归属）；上游页面是在 UI 上禁掉的，我们没跟。
2. **改完标题点进项目还是旧的，要等几分钟** —— 是**我们自己的详情缓存**在骗人
   （`WORKSHOP_DETAIL_TTL_MS` = 5 分钟），不是上游延迟。新增
   `invalidateWorkshopProject(projectId)`：写操作（投稿/编辑/删除/改可见性）成功后丢掉该 id
   的详情（**所有身份桶**）与**全部列表页**（改一个名字影响哪几页算不出来，而列表 TTL 只有
   120 秒、重拉很便宜）。载荷刻意不丢 —— 它按 `downloadUrl` 存键，上游发新版天然是另一把钥匙。
   编辑走草稿时新旧两个 id 都丢。

3. **列表每页只出一个项目，「加载更多」也一次只加一个** —— 根因是 `pageSize` 被带跑:
   `listMyProjects` 是**不分页**的端点，它回执里的 `pageSize` 只表示「这把拿到几条」，
   而浏览模态把任何一次响应的 `pageSize` 都无条件写回共用的查询状态。名下只有 1 个项目的
   作者点一次「我的项目」，`pageSize` 就被钉成 1，切回「全部」之后每页只剩一个 —— 而且
   这个坏状态会一直粘着，因为再没有任何一次响应会把它改回去。改成**只有服务端分页的视图
   才准回写** `pageSize`，并补了回归用例。

**功能删除（同日）**: 「导入本地文件」整条链路移除 —— 页面按钮 + file input、
`workshopStore.prepareInstallFromFile` / `installFromFile`、`WorkshopSourceKind` 的
`'local_file'` 支、`LOCAL_IMPORT_NOTE`，以及对应的 7 个用例。

> 缘由: 这个功能的前提是「用户手里有一份 `project-xxx.json`」，而查上游源码后确认
> **工坊页从来没有提供过下载入口**（三个 file input 全是投稿用的上传口，详情里那个
> `fa-download` 图标是「安装」按钮自己的）。一条没有起点的后路。
> ⚠️ 这一并撤掉了 D17 写的「离线来源」那半边: 上游 worker 挂掉时，现在没有任何安装途径。

**UI 调整（同日）**: 登录位 / 审核 / 投稿 / 导入本地文件 / 浏览工坊 五个入口从顶栏右角**下沉进
页面本体**，成为简介下方的一条动作区（左身份、右动作，「浏览工坊」作主动作排在最后）。
顶栏只留「返回」与标题。原来全挤在顶栏一条里，窄屏会折行顶掉标题，而这一页最主要的入口
「浏览工坊」反而在最边角。

> 「我的项目」列表本身的那几秒延迟不在此列: `listMyProjects` 本来就不进我们的缓存，
> 那是上游 D1 / 边缘那一侧的事，我们管不着。

**验证**: 160 文件 / 5235 tests 全绿（P3 收尾时是 5157）；`tsc` / `vue-tsc` 零错误；eslint 零错误
（顺带修掉 P3 遗留的两个 `prefer-const`，P3 交接文件里「eslint 零错误」那句当时就不成立）。
🔴 **B5 无法自测** —— 当前账号 `isAdmin: false`，审核面板要有管理员账号才能真机走查。

---

### 工坊 P3 — 社交面：Discord 登录 + 点赞 + 订阅 ｜ ✅ 完成 待真机（2026-08-01）

设计真源: `docs/archive/planning/2026-08-01-workshop-social-design.md`（D18–D25，接续工坊 D 编号）。上游后端源码已取得（github.com/AkabaneSaki/myrepo，`cloudflare/src/`），全部契约**直接读自源码**并以 file:line 落进设计文档附录——判决：会话是 Bearer JWT（零 Cookie），CORS `ACAO:*` 放行 `Authorization`，**直连 REST 成立**，附录 B iframe 桥永久搁置（D18）。

**引擎/客户端层（P3b）:**

- `workshop-types.ts` + `WorkshopSocialMeta` / `WorkshopToggleAck`；`workshop-manifest.ts` + `parseSocialMeta` / `parseToggleAck` 纯函数（缺字段回 0/false）
- `workshop-client.ts` — D21 契约修订（`WorkshopFetchInit` 扩 `method/headers/cache`，注释禁令同步改写）；`setWorkshopAuthTokenProvider` 注入缝 + `decodeJwtPayload`；已登录列表/详情 `no-store` + 缓存键身份前缀（`anon:`/`u<id>:`，载荷键刻意不分身份——按版本不可变）；`toggleLike/toggleSubscribe`（无体 POST、**永不重试**——上游是翻转语义非幂等）；`startLogin/pollLogin`；`WorkshopFailureKind` + `'unauthorized'`；双错误体形状解析
- `workshop-social-store.ts`（新）— 弹窗 + postMessage 快路径（source+state 双验证）+ 2s 轮询兜底 60s 超时（D19）；JWT 本地解码 + exp 判定 + localStorage `workshop-auth`（D20）；per-project 覆盖层 + 乐观→无条件校正→失败回滚 + 800ms（项目×动作）节流（D23）；登出零请求（上游 logout 是 no-op）

**UI 层（P3c）:** `WorkshopSocialActions.vue`（新，卡片/详情共用唯一动作入口）；`WorkshopPage` 顶栏登录位（头像/登出/guild 门槛失败文案 D25）；卡片与详情接 `socials`/`social`（随既有响应捎带，零新增读请求 D22）；卡片根节点 `<button>`→`div[role=button]`（按钮嵌套非法 HTML）。

**请求优化（读后端源码推导，O1–O6）:** 跳过 `/api/auth/me`（其字段就是 JWT payload 回抄）；列表 TTL 45s→120s 对齐上游 `s-maxage=120`；postMessage 快路径每登录省 ~30 次轮询；登出零请求；toggle 响应自带计数零回读；不引入上游自家的 `_=timestamp` 缓存破坏参数。前置小优化（已进 master `097b0e8`）：列表 45s TTL 缓存、安装不再 force 重下载荷、首装吃详情热缓存。

**验收:** 全量 **155 文件 / 5157 tests 全绿**；typecheck / vue-tsc / eslint 零错误。🔴 真机验证待做：真实 Discord OAuth（含不在服务器的 guild 门槛路径）需人工走一遍；社交字段零持久化（D13/D22 存储禁令不动，FullBackup 无变化）。

### 战斗 v3 M1 — 内核骨架：状态机 + 行动槽 + 原子提交 + 唯一终局 ｜ ✅ 完成（2026-08-01）

架构真源: `docs/reference/combat-system-architecture-v3.md`（§二 核心控制模型 / §三 CombatState 与原子提交 / §十三 DomainEvent）；实施计划: `docs/archive/planning/2026-07-31-combat-v3-implementation-plan.md` §3。M0 的地基（分通道骰带 + replay harness）之上，把 v2 的「Agent 主持流程」翻转为「代码内核主持流程」的**内核骨架**——所有变更走 `CombatSession.dispatch(command)` 单一入口，v2 代码仍不删（flag 默认 `'v2'`）。

**新建内核文件（全部在 `combat-v3/`）:**

- `types.ts`（扩）— 追加 `CombatPhase`（10 相位）/ `CombatUnitState` / `CombatState` / `CombatView`（只读投影）/ `ResolutionFrame` / `JournalEntry` / `RequiredInput` / `CombatTransition` / `CombatSession` / `CommandRejection` / `TerminalReason` / `DomainEvent`（M1 子集）/ `ReactionWindow`（18 窗口）/ `ActiveEffectIndex` / `PendingChangeSet` / `CombatDefinitionBundle`。M0 类型保留不动
- `state.ts` — `createCombatState`（bundle→units + FP 快照 + provenance）/ `toView`（脱敏只读投影）/ `applyPending`（**唯一状态写入**，revision 单调递增、HP clamp `[0,maxHp]`）/ `applyOutcome`（把 `PhaseOutcome` 一次性落 state，rejection 时零变更）
- `kernel.ts` — `createSession`：持有 state + `Map<commandId, CombatTransition>` 幂等缓存 + dispatch（调 reduce，经 `transition.next` 采纳完整权威状态）+ 熔断 200 微步骤抛 `KernelStuckError`
- `reducer.ts` — `reduce` 唯一入口：stale revision / Terminal 只收 `RequestSettlement` / 目标在执行者早期校验（A1-2 拒绝须零事件）/ `AUTO_PHASES` 推进表（数据驱动非 if-else）/ `commandUsed` 标志（一次 dispatch 一个 PlayerCommand）/ SupplyDice 续杯 / 一次 Command 一次 revision
- `phases/round.ts` — 增益 tick（round.open）/ 减益+DoT（round.close）+ buff `remainingTime` 真实递减到期移除（**M-1**）
- `phases/initiative.ts` — initiative 通道掷骰 → v2 `rollInitiative` → 总值降序、平手字典序；**不调 `rollAndSortInitiative`**（避开其 `Math.random` 兜底）
- `phases/unit-turn.ts` — 开槽（`canAct && hp>0` 才发槽，**M-3**）/ `consumeSlot`（cost 验证+消费）/ 士气 d20 从 `statusContest` 通道取（**M-4**）/ 线性推进到下一单位或 RoundClose
- `phases/attack.ts` — 微步骤链 §3.4：① check.intent 取 `intentCheck` **两颗**独立骰 → resolveIntention（**C5**）→ ②③④ collect_mods/check.hit 窗口 → ⑤ damage.compute 管线 + clamp≥0（**C7**）→ ⑥ damage.preview 窗口（M1 空转）→ ⑦ checkNonLethal（**C6**，HP 锁 1 + 昏迷）→ ⑧⑨ beforeDown/damage.after 窗口 → ⑩ 攻守双方资源同批提交（**M-9**）
- `phases/action.ts` — DeclareAction（道具/移动/专注/防御）+ Flee（statusContest 检定）
- `phases/terminal.ts` — 终局四出口 `checkTerminal`（HP 全灭/士气溃逃/逃跑成功/forceTerminal）+ `settle` 按 `settlementId` **幂等**（**C3**，同 id 二次调用返回既有结果不产第二套奖励）
- `rule-keys.ts` — 只注册 `terminal.forceTerminal` RuleKey（divinity≥5），其余三个 M4 补
- `windows.ts` — **空转版** evaluator：遍历 `ActiveEffectIndex`（此时恒空）返回空 intent 数组；round/attack/unit-turn 各窗口**调用点全就位**，M3 接入时只填索引不用改调用点

**验收:** A1-1 ~ A1-10 全过（行动槽强制/非法命令零事件零骰/同 commandId 幂等/原子提交/round tick/终局四出口/settle 幂等/双意图骰/非致死锁1/负 modifier 不治疗）+ §3.9 熔断。全量 **4792 测试 / 149 文件全绿**；typecheck 零错误；lint 零 error（3 个 `prefer-const` 已 `--fix`）。combat-v3 新增 92 测试（kernel 24 + reducer 22 + phases 28 + terminal 9 + state 9）。

**M1 修复的 Critical/Major:** C3（settle 幂等）/ C5（意图双骰）/ C6（非致死锁 1）/ C7（伤害 clamp≥0）/ M-1（buff tick）/ M-3（行动槽强制）/ M-4（士气骰真源）/ M-9（攻守资源同批）。

**已知遗留（M2 对齐）:** `phases/action.ts` 的 DeclareAction 尚未实现「道具消耗/移动范围/专注」等子类型的具体效果（M1 只消费动作槽 + 产事件）；`fixtures/case-06` 的 command kind `UseSkill`（非架构 §二 2.2 枚举）留待 M2 改 `DeclareAction`；EXP/战利品结算在 `settle` 只算 FP 净值，M2 settlement.before 窗口补全。

### 战斗 v3 M0 — 地基：分通道骰带 + replay harness + 纯函数签名改造 ｜ ✅ 完成（2026-08-01）

架构真源: `docs/reference/combat-system-architecture-v3.md`（§四 DiceTape / §1.4 五处代码修正）；实施计划: `docs/archive/planning/2026-07-31-combat-v3-implementation-plan.md` §2。把 v2 的「Agent 主持流程」翻转为「代码内核主持流程」的地基——所有新代码落 `src/core/combat-v3/`（deep module，唯一公共出口 `index.ts` 留待 M1），v2 代码 M5 前一行不删，靠 feature flag 整场切换。

**新建 `combat-v3/` deep module:**

- `types.ts` — DiceChannel / DiceEpoch / DiceTapeState / CombatProvenance + CombatFixture 全类型 + `DEFAULT_CHANNEL_SPLIT`（attackHit 32 / initiative 10 / intentCheck 7 / statusContest 6 / procCheck 5，D6 实测加权，RFC §5.7「各 12 颗均分」被推翻）+ CHANNEL_ORDER
- `dice-tape.ts` — `createTape` / `draw` / `beginEpoch` / `splitSixty` 纯函数（不可变更新）。draw 只推进目标通道 cursor，耗尽不推进任何 cursor；beginEpoch 旧 epoch 进 exhausted、cursor 归零；**不做通道间借用**（架构 §一 1.6 否决项，保 replay 干净）
- `replay.ts` — `replayCombat(fixture, reducer?)` 纯函数：validateFixture 结构校验 + buildTape 验证骰带可建 + hashFixture 规范化 djb2（忽略 `_synthetic`/`_provenance` 元数据）+ reducer 注入缝（M1 起驱动 commands）
- `fixtures/case-06-summon.fixture.json` / `case-24-reflection.fixture.json` — 两场简版 fixture，含 `_provenance` 骰值对照表（样本行号→fixture 骰值）+ `_synthetic` 标记

**v2 纯函数签名改造（差分测试地基，v2 行为零变化）:**

- `performAttackCheck`: `d20Roll: number` → `rolls: [number, number?]`，删除两处 `Math.random()` 模拟第二骰（修复架构 §1.4 M-5）
- `runMoraleCheckPipeline`: `d20Roll` 改必传（修复 M-4 战意骰恒 10）
- `combat-pipeline.ts` / `combat-resolver.ts` 调用点补传 `rolls:[d20,d20]` / `d20Roll:10`（v2 行为等价）；额外修复 `combat-resolver.ts:134` 守方意图骰的 `Math.random()` 统一为同值双喂
- `AppSettings.combatEngineVersion: 'v2'|'v3'` 默认 `'v2'`（feature flag，分支点唯一 `game-pipeline.handleCombatTrigger`，M5 才翻 v3）

**反非确定性守卫:** `no-nondeterminism.test.ts` 用 `import.meta.glob` + `?raw` 扫描 `combat-v3/` 全部 `.ts`（排除 test），断言零 `Math.random` / `new Function` / `eval`（铁律 1/2，全链路根除审查报告 C1）。

**验收:** A0-1 ~ A0-8 全过。全量 4757 测试 / 144 文件全绿；typecheck 零错误。combat-v3 新增 57 测试（dice-tape 35 + no-nondeterminism 4 + replay 22，含两场 fixture milestone 断言）；v2 战斗测试 177 个零行为变化。

**已知遗留（M1 对齐）:** fixture command kind 用了 `UseSkill`（非架构 §二 2.2 枚举），M0 replay 不校验 command kind，M1 内核 dispatch 时改 fixture 为 `DeclareAction`。

### 工坊 P2 — EJS 沙盒 + 只读 stats 投影（ADR-30）｜ ✅ 待真机（2026-07-31）

设计: `docs/planning/2026-07-31-workshop-phase2-ejs-design.md`（v1.2 拷问定稿，五轮）；实施计划: `docs/archive/planning/2026-07-31-workshop-phase2-implementation-plan.md`（波次 T1-T6）。世界书条目正文的 EJS 从「原样进上下文」变成「**提示装配期求值**」。

**两轴契约**（自主设计，不承诺 MVU/酒馆助手兼容，上游函数名仅作别名层）: `stats` 是**只读**面，纯代码推导数值（主角资源/等级/五维/命运点数/`世界.时间` = `formatGameTime` 规范串）；`vars` 是**与 AI 共写**的叙事变量空间（= `variables.sys` 草稿），EJS 与 AI 双写同一棵树，**冲突 AI 赢**。

**模块**:

- `ejs-runtime.ts` **重写**为整片编译 —— 一个条目的全部 token 编进**同一个函数体**，跨块 `if`/`for` 由此成立（旧的逐块 `new Function` 做不到，这是重写的存在理由）。tokenizer 一并重写，顺带修掉 `<%= x _%>` 的切词缺陷；含 `print()` 与 `"use strict"`；API 为 `compileEjsEntry` / `executeEjsEntry`，执行失败**回滚草稿**不留半截写入
- 新增 `ejs-lodash-shim.ts`（`_` 纯读边 17 方法 + `chain`，无任何写方法）· `stat-projection.ts`（`buildStatData` 出只读快照）· `ejs-vars-diff.ts`（草稿深 diff → `{replace,remove}` 交给 var-resolver 的 `applyVarsPatch`；`EJS_DIFF_SIZE_LIMIT = 256KB`）
- `worldbook-loader.ts` 新增 `hasDynamic`（三根针 `<%` / `{{random` / `{{getvar`）+ `renderWorldBookEntries`

**缓存分层与回退**: 静态区在前、**动态条目沉底**，使静态前缀字节稳定、前缀缓存不被动态内容击穿；编译结果按条目缓存。求值失败**按条目隔离**并注入原文（零回归兜底）。全语料冒烟 509 条目 / 61 动态 / **8 条已知回退白名单**（uid 343·353·357·358·417·421·477·505 —— 6 条依赖本引擎没有的酒馆助手 API、1 条 `await`、1 条 `{{roll}}` 宏嵌在 EJS 代码块内）。⚠️ 最后一条推翻了设计 D1 的宏剥离顺序假设，已裁定接受。

**接线与提交仲裁**: `LORE_BOOK` resolver 走 `renderWorldBookEntries` 并新增 `section=static|dynamic` 参数，`buildFallbackMessages` 同步；`AgentContext` 加 `statData`/`ejsVarsDrafts`/`ejsPass`，`AgentConfig` 加 `ejsVarsCommit`（**默认仅 story 为 true**，per-Agent 声明是前瞻扩展设计）。orchestrator 新增 `onEjsVarsFlush` 事件，在**每个 stage 跑完、`processStageMarkers` 之前**触发 → game-pipeline 算差量/护栏/落库 → `commitChatState(patches, { ejsVarsDiffs })`：**EJS 差量先落、AI 补丁后落**，同路径 AI 赢。差量顺序 = 管线阶段序 + 同阶段 `agentId` 字典序（钉死可复现）。超限**整份拒绝不截断** + toast 一次（每存档每来源）+ game-store `ejsVarsRejections` 持久诊断（DebugPanel 展示并进导出）。

**测试**: 145 files / 4928 tests 全绿；`npm run typecheck` 与 `vue-tsc` 均 0 错误。

🔴 **真机走查尚未做** —— 回退率、`cacheHitTokens` 前后对比、story 首包延迟、冰之歌跨回合链四项均未验证，状态口径按「✅ 待真机」而非「已交付」。

### 工坊 P1 — 创意工坊（= Phase 7f） ｜ ✅ 真机走查已过（2026-07-31）

设计: `docs/planning/2026-07-31-creative-workshop-compat-design.md`（v2，D1-D17）；实施计划: `docs/archive/planning/2026-07-31-workshop-phase0-1-implementation-plan.md`。上游是【命定之诗】创意工坊（角色卡内嵌酒馆助手脚本 + Cloudflare Worker 后端），本引擎**不嵌 iframe、不跑上游 JS**，只直连其公开 REST。

**新分区 `creative_workshop`**（`WorldBookPartition` 第 16 个成员）。**所有工坊条目一律归此分区**，无论上游标成系统/角色/事件/DLC —— 分区在本引擎是**信任域边界**，不是内容学分类；上游 `tags` 仅作展示与筛选，不参与判定。除分区外工坊条目与其它条目完全一视同仁（同表、同启用机制、同样可编辑、同样进备份），无门禁无特判。

**模块**（照素材系统「纯函数出计划 / 执行器只落库」分层）:

- 引擎纯函数层 `src/core/`: `workshop-types.ts` / `workshop-manifest.ts`（上游 JSON → 内部形状，容忍字段增删）/ `workshop-regex-map.ts`（ST 正则 → BeautifierRule）/ `workshop-install-plan.ts`（★ `planInstall` 纯同步出计划：发号/转换/匹配/冲突/丢弃全在无副作用函数里算完并可完整断言）
- UI 层 `src/ui/`: `lib/workshop-client.ts`（唯一网络接触点，判别联合永不抛穿 + 超时 + 取消）/ `lib/workshop-enable.ts`（启用展开纯函数）/ `stores/workshop-store.ts`（执行器，只落库）/ `components/workshop/` 6 组件 + `format.ts`·`failure-text.ts` / `shared/WorkshopEnableList.vue` / `game/WorkshopEnablePanel.vue`（每存档「内容启用」，建档后仍可改）；入口在首页「创意工坊」按钮 + 游戏页侧栏「工坊」 + 捏人页（原「角色启用」步骤改名「内容启用」）

**关键决策**:

- **一项目一本书** —— `worldBooks` 行 `id = workshop:${projectId}`，`partition = 'creative_workshop'`。这是**多本书共用一个分区的第一例**（内置书是 `id === partition` 一一对应）
- **uid 必须在分区内重新分配** ★否则数据损坏 —— `filterBooksByEnabledEntries()` 以 partition 为键建 uid 允许表，而上游每个项目 uid 都从 0 起编，跨项目撞号是必然。安装时由分区级分配器全局单调发号；上游 uid 降级为 `extra.workshop.sourceUid` 仅溯源
- **卸载不回收号段** —— 回收会让旧存档的 `enabledWorldBookEntries` 指向新项目的条目（静默内容错位）。游标地板取「在装项目 + 现有书 + **所有存档引用过的号**」三者最大
- **启用完全走既有机制** —— 写 `SaveSlot.metadata.enabledWorldBookEntries` 的 `creative_workshop:<uid>`，与 `system_core:413` 一视同仁；不新增 SaveSlot 字段、不改 `filterBooksByEnabledEntries`、不做分区特判。真正的闸门是 Agent 可见性（新装书不自动进任何 Agent 的 `worldBookIds`，这是既有规范非工坊特例）
- **UI 粒度是项目，不做命定核心冲突拦截** —— `tags` 是上游自由文本，无可靠机器信号，猜必误伤；显著展示 tags 与简介由用户判断
- **正则原样安装、默认启用、不剥离 `<script>`/`<style>`** —— 落进现有输出美化规则库，`group: '创意工坊 · <项目名>'` + `autoEnable.worldBookIds: ['workshop:<id>']`（装了才启用，卸载即失效）。⚠️ **已知并明确接受**: `<style>` 会全局泄漏样式进主题 token 体系；`<script>` 在 `v-html` 中不执行只占字节；内联 `onclick` 会触发
- **更新按名匹配、覆盖式** —— 存活条目 uid 不变（存档引用无需重写），删除的 uid 退休，新增的领新号；逐条比对 `sourceHash`，**改动过的先弹警告**（`WorkshopConflictModal`）再覆盖
- **丢弃必须 loud** —— `promptOnly`/`placement`/`minDepth`/`maxDepth`/`substituteRegex`/`runOnEdit`/`trimStrings` 及 `{{getvar::}}` 宏一律记 `droppedNotes`，项目卡片如实展示「N 项未导入」，静默截断会让用户以为装全了

**真机走查已过**: 真实上游 279 项目 14 页，完整跑通 浏览 → 筛选 → 详情 → 安装 → 启用 → 卸载。

🔴 **Phase 2（EJS 沙盒 + 只读 stats 投影）未做** —— 工坊装进来的世界书条目里的 **EJS 目前不会被求值**，正文原样进 Agent 上下文。这不是本次新增的缺陷（内置书今天就这样：`event.json` 297 个 EJS 块、`system_core.json` 252 个），但**工坊内容因此并未真正完整生效**。

**不做（Phase 3+）**: Discord 登录、点赞、订阅、投稿。

**测试**: 135 files / 4611 tests 全绿；`npm run typecheck` 与 `vue-tsc` 均 0 错误。

#### 工坊 P1 实施后修订（2026-07-31）｜ ✅ 真机已复验

真机走查后打的两处补丁。设计文档已同步：D16 追加「实施期修订」小节、D12 追加同屏并列条目。

**① `droppedNotes` 分三类 —— 原口径在撒谎**

装「艾莉亚核心先行版 v3.2.1」时 UI 顶部写「**34 项内容未导入**」，但那 34 条 note 里只有约 14 条是真丢弃；其余 20 条描述的是**已装且已启用、只是渲染受限或有副作用**的正则（Dexie 里 5 条正则全部 `enabled`，世界书也装得好好的）。用户读到只会以为安装失败。

| kind         | 含义                                  | 覆盖                                                                                                                         |
| ------------ | ------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `dropped`    | ST 字段本引擎无对应物，**确实没导入** | `placement` · `maxDepth` · `minDepth` · `runOnEdit` · `promptOnly`（整条跳过）· `substituteRegex` · `trimStrings` · 退休条目 |
| `degraded`   | **已装**，但渲染不完整                | ` ```html ` 围栏无渲染器 · 完整 HTML 文档被解析器截断 · `<script>` 惰性 · `{{宏}}` 无替换环节 · 上游重名本地改名             |
| `sideEffect` | **已装**，且有规则自身之外的副作用    | `<style>` 全局生效、可能覆盖应用主题 token                                                                                   |

- `types.ts` 新增 `WorkshopNoteKind` / `WorkshopNote` / `WorkshopNoteLike`
- `workshop-types.ts` 新增纯函数 `workshopNote` / `normalizeWorkshopNote(s)` / `groupWorkshopNotes` —— ★**向后兼容**：已装项目在 Dexie 里存的是旧 `string[]`，裸字符串与脏 `kind` 一律退回 `dropped`，**绝不抛**
- `workshop-regex-map.ts` / `workshop-install-plan.ts` 打 kind；文案口径统一在 `components/workshop/format.ts`
- `WorkshopInstalledList.vue` 折叠行三段分计数（`sideEffect` 带 ⚠ 且最显眼）；`WorkshopPage.vue` toast 同口径
- **已知后果一条未变** —— 改的只是停止把「已装但受限」误报成「未导入」。「丢弃必须 loud」不变，但 loud 的对象要分得清：把不同性质的事混成一个数字本身就是另一种静默截断
- **真机复验**：同一批 note 现显示「14 项未导入 · 15 项已装但效果受限 · ⚠ 5 项有全局副作用」，合计仍是 34

**② 捏人页工坊选择挪到「命定核心」步骤**

原先工坊多选在后面的「内容启用」步骤，与命定核心单选隔了一屏。现把工坊区从 `CreateStepCharacters.vue` 挪到 `CreateStepDestinyCore.vue`，拆成并列两轴（`一 · 命定核心` 单选·必选 / `二 · 工坊项目` 多选·可选），步骤名「内容启用」改回「**角色启用**」（即上文 P1 条目中「原『角色启用』步骤改名『内容启用』」一句已被撤回）。

**纯 UI 位置调整** —— `create-store` 三条轴逻辑与 `buildEnabledWorldBookEntries()` 输出**逐字未变**（有测试钉住）。D12「不做命定核心冲突拦截、只显著展示 tags 由用户判断」不变；同屏之后反而更好落实：用户能同时看到两边的 tags 与简介。

🔴 **Phase 2 仍未做** —— 工坊条目正文里的 EJS 依然不求值，本次修订与之无关。

**测试**: 138 files / 4645 tests 全绿；`npm run typecheck` 与 `vue-tsc` 均 0 错误。

### 工坊 P0b — 美化规则迁出 localStorage ｜ ✅

**起因同 P0**: 内置美化规则 22 条 = 386,645 字符（≈378 KB）每次启动都从磁盘重算，却仍被完整写进 localStorage；工坊正则落地后还要再加 ≈494 KB。这一阶段是**实施期间新增的前置**，设计定稿（v2）时未预见。

- Dexie **v15** 新增 `beautifierRules` 表；新增 `beautifier-store.ts`（Dexie 唯一入口）+ `beautifier-migration.ts`（复用 P0 的六步迁移）
- **`AppSettings.beautifierPresetRules` 字段整个删除** —— 派生缓存不该有持久化字段位，改为纯内存 ref（启动时从磁盘算）
- `beautifierBuiltinDisabled` 体积小且是真用户意图，**留在 settings 不迁**
- `FullBackup` 新增 `beautifierRules`（只含用户规则，内置预设不进备份）
- `beautifier.ts` 的 `processRules` / `mergeRules` **一行未动** —— 换的是存储层，不是规则语义

### 工坊 P0 — 世界书迁出 localStorage ｜ ✅

设计: 同上文档 D1-D5。**起因是三个后果，其中第三个是真缺陷**:

| 问题             | 实测                                                                                                                               |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| 配额压力         | 内置世界书紧凑序列化 889,962 字符（≈0.85 MB；localStorage 按 UTF-16 计约 1.7 MB），配额通常 5 MB，且溢出**静默 catch**             |
| 写放大           | deep watch 在**任何**设置变更时重新 `JSON.stringify` 整个 ≈2 MB 设置对象                                                           |
| **备份不覆盖** ★ | `exportAllData()` 只做 `db.*.toArray()`，**从不读 localStorage** —— 世界书根本不进备份，而设置页却标注「IndexedDB + localStorage」 |

- Dexie **v14** 新增 `worldBooks` / `workshopProjects` 两表。**死表 `lorebooks`/`settings` 原样保留不删** —— 删表要写 `表名: null`，会永久抹掉老用户可能仍存的 v1–v3 行；放着不花钱，导出也只是空数组
- 新增 `worldbook-store.ts`（Dexie 唯一入口）+ `worldbook-migration.ts`：**标志位判定**（`worldBooksMigratedAt`，不以「表里有没有行」判定——半失败会留下行看着像完成）→ 单事务 `bulkPut` → **回读逐本校验**（书数 + 条目数）→ 通过才删 localStorage 副本 → 任何一步失败**一律不动**、下次启动重试。不留 localStorage 回滚副本（留着就没释放配额，而释放配额正是迁移目的）
- 启动顺序：内置书合并必须在迁移**之后**、针对 Dexie 执行，否则源数组在迁移脚下漂移
- 消费端全部切换: `game-pipeline` / `SettingsPage` / `create-store` / `App.vue`；`filterBooksByEnabledEntries` 及下游不动，只是拿到的数组变长
- `FullBackup` 加 `worldBooks` + `workshopProjects` 两字段并递增版本，import 采**三态语义**: 字段缺席 → 整表不动（旧备份）· `[]` → 清空 · 有数据 → 覆盖

🔴 **独立审查发现并修复两个会丢数据的缺陷**:

1. **重复 id 的书在迁移中被静默合并** —— `bulkGet(['x','x'])` 对同一行返回两次，数量校验被骗过，`bulkPut` 只写进一行。已加 `dedupeIds`
2. **导入 pre-v14 旧备份会清空整张 worldBooks 表** —— `Array.isArray` 守卫写在 `clear()` 之后，旧备份没这个字段时表已经被清空了。已改为守卫先行（📌 加表进 FullBackup 时别照抄 clear-then-guard）

### 战斗 v2 — 战斗系统架构 v2 重构 ｜ ✅ M5 完成，待 M6 真机

战斗系统架构 v2 重构（管道+中间件+同构契约+6 大类效果对齐 #265160+buff 规则对齐 [状态规则]+19 event+Combat Agent+独立战斗面板+计算分工）。魔改不照抄世界书，趣味优先+代码兜底。架构: `docs/reference/combat-system-architecture.md`；计划: `docs/archive/planning/2026-07-28-combat-system-v2-plan.md`。M1-M6 六批次，§十三 待确认清单已全收口。

- **M1 ✅**（emitChain + script-registry，130 tests）
- **M2 ✅**（modifier 6 大类 + buff 去重，~140 tests）
- **M3 ✅**（管道版 + 19event + 登神 + HP 红线，~80 tests）
- **M4 ✅**（combat systemPrompt + 13 工具注册 + executeCombatToolCall 独立通道（B 方案）+ combat-runner 跨回合循环 + item_gen 6 大类契约 + 校验纯函数 54 测 + combat-agent-api.md 接口规格文档；agent-tools 58 测）
- **M5 ✅**（runner 路径 X 回合调度: 按行动轴逐单位 + 敌方自主/我方暂停等玩家 + 激活死字段 currentTurnIndex + 7 类 CombatEvent 事件流 + pendingResolver 暂停恢复 + hp 同步修正 + combat-store（combatLog/awaiting/submit）+ pipeline 桥接（enter/exit/applyCombatEvent）+ CombatPanel 覆盖层 + 4 子组件（CombatUnitCard/CombatActionCard/CombatMessageFlow/CombatActionBar）B+C 按钮注入文本框 + CombatHeader + useBeautify composable 抽取；combat-runner 7 测；M5 plan+RFC 文档）｜ 待真机验证

### 素材 — 素材管理系统 v1.0 ｜ ✅ 已实现 + 渲染面接通 + 大画像/裁剪台/画像弹窗

设计: `docs/planning/2026-07-29-asset-management-system-design.md`（D1-D22 决策表 + §12 风险与已知缺陷 + §13 反转理由 + §14 审查记录 + §15 实现纪要/两轮审查/渲染面落地 §15.9/大画像与裁剪台 §15.10（🔴 其真机记录只对 `e818b61` 版有效）/画像弹窗与审查轮 §15.11）。**行为参考 RP Terminal 素材系统，但刻意不移植代码**（架构差异过大）。

**v1 范围**: 三类型 `头像/立绘/立绘bg` 全部可导入 + 一键 zip 导入（素材与音频同一个导入器，按扩展名分流；`.webm` 仍归音频）+ zip 导出（**仅 blob 源音频，内置 57 首与本地文件夹源刻意排除**）。

**关键决策**:

- **命名约定** `<name>[_<type>][_<variant>].<ext>`，type 可省默认头像（文件名即 zip 格式）
- **严格 `===` 匹配不归一化**（对齐 state-manager.findByName，刻意不用 audio 的 normalizeAudioName）
- **命名不变式**: name 与 variant 的任何分段都不得等于类型 token（否则 format→parse 不是双射，`(苏婉,头像,立绘)` 会回读成 `(苏婉_头像,立绘)`）
- **与存档/characters 表零耦合**（无角色名册、无覆盖率计、无未匹配列表）
- **单存储层 IndexedDB Blob** + 走 audio 的 loadBlob 注入缝
- **mp4 只准用在不需要 alpha 的类型**（头像圆形裁切/立绘bg 整屏 ✅；立绘是抠图要合成 ❌）
- **永不覆盖，冲突编号进 variant 槽**（编进 name 会脱钩角色）
- 导入哈希去重（素材按 `(name,type)`，音频按归一化名）
- plan/execute 拆分（纯 `asset-import-plan.ts` 出计划，store 只执行）

**已实现 (2026-07-29)**: 5 纯引擎模块（asset-types/filename/index/resolve/import-plan）+ Dexie v13 两表 + `src/ui/lib/` 三件（asset-zip/media-hash/asset-url）+ asset-store.ts + AssetSection.vue 及 4 子组件 + 存档数据文案。332 tests / 12 files 全绿。

**合并后审查轮 (§15.6)**: 对 `97e5900` 对抗式审查，查出 7 条缺陷全部收口，修的过程中又自查出 5 条。要点: ①`allocateSlot` 文件名往返有损 ②新增 D19（名字经 zip 条目名往返的门）③`buildAssetIndex` 原型污染改 `Object.create(null)` ④补单文件导入 ⑤音频批内去重 hash 键 ⑥toast 文案修正。

**渲染面落地 (2026-07-29，§15.9)**: D4「只管理不渲染」**正式反转** —— 新增 `useAssetImage.ts`（唯一渲染缝）与 `AssetMedia.vue`；五个渲染位接通（StatusOverview 玩家 1:1 方框 / CreateStepConfirm / CharacterListPanel ×2 / ScenePanel 46×58 立牌位），全部保留原首字母兜底。🔴 修掉两个 v1 看不见的缺陷: ①`resolveAsset` 死代码（显式类型不降级）→ 改两条相反链 ②`asset-url.ts` 无引用计数 → NPC 同时出现两面板会死图，已改引用计数。

**大画像 + 取景 + 裁剪台 (2026-07-29，§15.10 / D21·D22)**: ①右栏大画像 `CharacterPortrait.vue`（判据是链上命中的那一档，不是"有没有图"）②裁剪台 `AssetCropEditor.vue`：一张源图烘出 `立绘 + 头像` 两份真字节，每类型三态 裁剪/整图/不生成（D22 两字段必填）③framing 逐行持久化 + 进 zip manifest（D21，显示元数据，非对象丢弃不夹逼，只落新建行）。

**画像位收干净 + 身份条 (2026-07-30，§15.11)**: ①`ad612d5` 画像上不再有任何家具，旋钮与相机徽章全收进 `PortraitSettingsDialog.vue`，`CharacterPortrait.vue` 退化成纯呈现组件 ②`a2411f3` 身份条盖到大立绘顶端（scrim 恒黑、字恒浅、刻意不用主题变量）③`1875d1c` 裁剪台两栏靠拢 + dev.bat IPv6 修复 ④`96b87ce`+`a12926b` 🔴 首页 🧪 快速测试按钮一直在调 `clearAllData()` 清空整个 IndexedDB（连全局素材库/音频库一起没），已修。

🔴 **真机验证记录只对 `e818b61` 那一版有效，现行 UI（`ad612d5` 之后）未经真机走查**。仍未验: 带 framing 的 zip 真文件往返 / mp4 两条路 / 素材库裁剪再编辑 / 不生成档端到端 / 键盘调裁剪框 / 四个 NPC 渲染位真机出图。4259 passed / 1 failed（同一条 SelectableCard 基线，与素材无关）。

⚠️ **两个顺带发现、刻意只记不修的真缺陷** (§12): ①`asset-store.compareRows` 把变体当字符串排（`_10` 排在 `_2` 前），`AssetCharacterDrawer` 打了 `{numeric:true}` 本地补丁——本地补丁盖共享比较器是走散的标准剧本 ②`SettingsPage.vue` 独占全仓 32 条 vue-tsc 错误里的 18 条（`PresetItem.settings`/`.template` 类型上不存在），结构上对 `npm run typecheck` 隐形（裸 tsc 不解析 .vue）。

### 真机迭代 — debug loop ｜ 🔄 持续验证中

debug loop 5 轮修复: 物品/角色零落库根因链（AI 输出 JSON 形状漂移 → 解析器 XML+JSON 双兜底）/ 侧链 systemPrompt + 世界书注入根治（此前恒 stub 裸奔）/ maxTokens 2048 兜底截断 / 创角初始装备改走 item_gen 链（不直接落库，交 item_gen 生成 stats）+ 自定义装备战斗数值输入 + 自定义物品编辑管理 / characterName 属性传递 / 嵌套标签剥离 / activePresetId 运行时尊重 / 世界书 ST 宏噪音清理。ST 预设 setvar/getvar 配对机制排查经验见 debug 记录。story 正文救援兜底（rescueStoryOutput: 正文吞思维链 raw 空 → 从 reasoning 抠 / 思维链泄漏进正文 → 截 maintext 前；空门控 + 取最后 maintext + story 守卫）。

### Audio — 音频系统 v1.0 ｜ ✅

说明书: `docs/reference/audio_system.md`（← 改音频必读）。audio-channels.ts（MusicChannel 音序器 + SfxChannel 声池，69 tests）+ audio-manager.ts（音轨库注册表/主音量/手势解锁/playByTag AI 钩子，54 tests）+ audio-fakes.ts 测试替身 + Dexie 三表（audioTracks/audioBlobs/audioPlaylists，全局非存档级，排除于 FullBackup）+ types.ts 7 类型 + audio-singleton.ts/audio-store.ts 桥接 + AudioSection.vue/MiniPlayer.vue。v1 不做远程 URL 音源/解码缓存/真交叉淡入；**SFX 基建完备但刻意无触发方**；`public/audio/manifest.json` 内置库刻意空载（授权未清）。

**本地音乐文件夹增补 (2026-07-27)**: audio-folder.ts（File System Access 唯一接触点，27 tests）+ Dexie v12 audioHandles 表（持久化目录句柄）+ AudioSourceKind 增 `'file'`。三后端并存；权限不跨浏览器重启需每会话一次手势；扫描永不删行。**引擎零改动**——整个新存储后端由既有 loadBlob 注入缝吸收。增补: `docs/archive/planning/2026-07-27-audio-local-files-addendum.md`

**按名称寻址 + 名称唯一性**: audio-names.ts（normalizeAudioName 四步归一化 / findByName 稳定取最早 / isNameTaken + uniqueAudioName，40 tests）。导入路径自动编号永不失败、手动录入拒绝重名；约束仅作用于新写入，存量重名不动。

**审查后修复 + 拆分 + 新功能 (2026-07-27)**: ①加载竞态收口（自增世代号 + 每个 await 后 isStale）②时长广播 ③store 错误处理族（forgetFolder 改返 boolean / rescanFolder / uploadFiles / markMissing 按 trackId 去重）④types-audio.ts 收纳 ⑤AudioSection.vue 1502 行拆壳层 + 5 子组件 ⑥播放列表拖拽排序 + 曲库多选与批量操作 ⑦database.ts 音频 reader 补 await。🔴 自动化测试全部跑在注入替身上。

**内置曲库上架 + 按地点选曲 (2026-07-27)**: `public/audio/bgm/` 收录 57 首（35 地点 A/B + 13 通用场景 + 9 人物主题，~267MB；无尽树海 B 源站 404 缺失），manifest 走 `source:'builtin'` 零代码改动上架；素材作者 Aoo；`license = PLACEHOLDER-PENDING-REVIEW`（测试占位，发布前需复核）。audio-tags.ts（四维标签，18 tests）+ audio-scene.ts（七段路径逐级回退 + 四维加权打分，42 tests）+ store playByScene()/playByLocation()（9 tests）。

**AI 接线 · Code 侧 (2026-07-27)**: `<play_audio situation mood variant action>` → marker-protocol 扫描 → orchestrator `onPlayAudio` → GamePipeline Stage1 只暂存、run() 末尾 refreshFromDb 后 flush → `playByScene`。AI 不写地点与在场角色；正文入库前 stripPlayAudioMarkers 剥标记。⚠️ AI 标记的 prompt 侧刻意留空。

**场景配乐接通 (v1 收尾)**: 三条来源——⓪界面切换（view-audio.ts + App.vue watch）①地点变化（主路径）②AI 标记。手势解锁监听上提到 main.ts。设置→音频→混音台「场景配乐」开关（`audioSceneAutoPlay`，默认开）。📌 免手势自动播放是平台约束非缺陷。✅ 真机验证已过（地点换歌/界面换歌/试听出声/手势解锁时机）；❌ 音效与 AI 标记无从验起。

**内置 mp3 移出仓库 (2026-07-28)**: 57 首（267MB）随音频系统误提交并推送。已 `git rm --cached public/audio/bgm/` + `.gitignore` 加音频扩展名规则；manifest.json 与 README.md 继续 tracked。后果: 全新 clone 会列出 57 首但点不响（文件 404）——把 mp3 放回即恢复。历史提交仍含字节，彻底瘦身需重写历史（本次刻意不做）。

### 10k — 快照面板 + 右键回退重发 ｜ ✅ 待真机验证

左侧 SideToolbar「快照」按钮（SnapshotPanel 历史快照恢复）+ 最新 AI 消息右键「回退本轮/复制」（回退 = restoreSnapshot 上一轮 + 回填本轮输入 → 重发即重生成 / 编辑重发）+ Snapshot 阶梯保留（trimSnapshots tiered: 最近 5 全留 + 旧层 4/8/10 稀疏，非 turn 档受保护）+ restoreSnapshot 增强（plotEvents 捕获 + 覆写 / memories 清理 / totalTurns 对齐）+ 设置「快照保留模式」可配置（pipeline 搭桥同步 AppSettings）。计划: `docs/archive/planning/2026-07-23-snapshot-rollback-plan.md`

### 10j — 剧情系统接线 ｜ ✅ 待真机验证

9 断点收口 + 三 Agent systemPrompt 重写（含雷点注入 + 修改模式）。计划: `docs/archive/planning/2026-07-19-plot-system-plan.md`；大纲仅捏人页生成（main + side），游戏内零生成，演化归 post_check.outlineChanges；plotYearlyGeneration 退役。

### 10i — 输出美化规则库 ｜ ✅

beautifier-rules.json 预设规则（22 条: 2 内置 + 20 远程）+ 世界书/角色 auto-enable 绑定 + BeautifierSection 三段式 UI + ChatFlow 合并规则渲染 + 远程 regex.json 导入脚本。

### 10h — ST 预设占位符适配 ｜ ✅

`{{setvar}}`/`{{getvar}}`/`{{random}}` 解析替换管线 + 前端条目开关可点自动保存。

### M1-M6 — 数据字段规范迁移 ｜ ✅（2787 tests 首次 100% 全绿）

52 项收口:

- **M1** 类型库层
- **M2** StateManager 按名寻址
- **M3** 翻译层零 id
- **M4** Prompt 契约对齐 + 过渡拆除
- **M5** SSOT（变量迁家 + 快照重建 + 新闻好感接线）
- **M6** 读方切换 + 双写退役 + 收官

规范: `docs/superpowers/specs/2026-07-16-data-field-conventions-design.md` + `2026-07-16-entity-field-audit.md`。核心铁律: 逻辑键=名字（AI 永不产 id）· 名字解析唯一入口 · AI 填叙事字段 Code 补账务字段 · 每类数据唯一真源 · 枚举中文集中定义。

---

### 2026-07-31 — 修复：选工坊命定核心卡在捏人第 3 步

**症状**：新建存档 → 命定核心步骤 → 选一个工坊的命定核心 → **下一步按钮永不亮起**，
且没有任何提示说明缺什么。

**根因**：`stepValid[2]` 只认 `selectedSystemCoreEntryUid`（内置 `system_core` 条目的
uid）。工坊项目走的是另一条轴（项目级多选 `enabledWorkshopProjectIds`），选中它不会
写那个 uid，闸门自然一直关着。上一轮把工坊多选挪到本步同屏时，只搬了位置，没有把
「工坊系统项目也是命定核心候选」这件事接进闸门。

**修法**（按主人指定）：标了「系统」标签的工坊项目**并入命定核心那份单选名单**，
与内置核心同等对待 —— 同一个单选槽、互斥、同样满足必选闸门。

- `workshopSystemOptions` / `workshopExtraOptions`：按 `tags.includes('系统')` 一分为二
- `selectedWorkshopCoreProjectId`：工坊核心的单选槽，与 `selectedSystemCoreEntryUid`
  **双向互斥**（命定核心只有一枚，选一个就清另一个）
- `stepValid[2]`：两者任一非空即放行
- `buildEnabledWorldBookEntries`：工坊核心与附加项目**合流**后交给
  `applyWorkshopSelection` —— 存储上二者没有区别（都是 `creative_workshop:<uid>`），
  区别只在捏人页的选择语义，下游 `filterBooksByEnabledEntries` 无需知情
- 下方多选区改用 `workshopExtraOptions`，同一个项目不会同屏出现两次

涉及文件: `create-store.ts` · `CreateStepDestinyCore.vue`（+ 两处测试）

验证: 141 文件 / 4700 测试全绿（+7）· typecheck & vue-tsc 0 错误 · lint 0 error。
🔴 仍未真机走查。

---

### 2026-07-31 — 工坊评审修复 + 减动效开关 + 工坊书对 Agent 可见

Fable 评审（`ed28320..107f80b`）的 7 项发现全部修掉，另加两个功能。

**🔴 三处「我说过的话是错的」**

1. `WorkshopDetailModal` 的 docblock 声称装前预告与装后报告「不可能分家」——**假的**。
   `mapWorkshopRegexes` 是**索引敏感**的（未命名正则兜底成 `未命名正则 ${序号+1}`），
   逐条单独调用时序号恒为 0，同一条正则装前显示「未命名正则 1」、装后显示
   「未命名正则 3」。修：`RegexMapContext` 加 `indexBase`，检视侧传真实序号。
   （评审用一个失败用例证明的，不是推测。）
2. 「防抖动」的 `gridKey` **自己就是抖动源**：它由 `sort|tag|search|page` 拼成，
   全是**输入**，在请求发出前就变了。打字（350ms 防抖）会在一发请求都没出去时
   重建网格三次并重放入场动画；翻页则先拿上一页卡片演一遍、数据到了再演一遍。
   修：改成结果落地时 +1 的 `renderSeq`。
3. 上一条 changelog 说全局减动效规则「兜住了」—— 只兜住一半。它没覆盖
   `animation-delay`，于是带 `both` 的交错入场在减动效下变成「隐身 280ms 再逐个弹出」，
   恰好砸在最不想看动效的人脸上。修：全局规则补 `animation-delay` /
   `transition-delay` / `scroll-behavior`。

**其余修复**

- 两个确认模态的忙碌态是**死代码**：`confirmOverwrite` / `confirmUninstall` 都先关模态
  再 await，「正在覆盖…」「卸载中…」永远没机会渲染。改成跑完再关，并在写入期间
  禁掉取消与遮罩关闭（写入不可中断，留个假出口不如禁掉）。
- 本地文件导入**绕过了忙碌闸门**，能在 60s 载荷下载途中并发跑第二个 commit，
  先收工的那个把忙碌态清掉、按钮提前解禁。补 `if (busyId) return`。
- 折叠行收起后**仍在无障碍树里**（0fr + overflow:hidden 只是视觉隐藏），且里面
  `overflow: auto` 的代码块在 Chrome 下可被 Tab 聚焦。补 `visibility`（延迟到动画
  结束）+ `aria-controls`。
- 上游正则 **id 可重复**（不可信输入）：撞号时 `workshopRuleId` 会让后一条静默盖掉
  前一条（「装了 5 条」实际只有 4 条）。`workshop-manifest` 加 `dedupeRegexIds`，
  首次出现者保留原 id。
- 详情模态主按钮不再「卸载时装按钮转圈」（补 `busyAction`）。

**🆕 减少动态效果开关**（设置 → 外观主题，**默认关**）

`settings.reducedMotion` → `<html data-reduced-motion>` → CSS 全站关动画。系统的
`prefers-reduced-motion` 仍**独立生效**，本开关只做「额外强制开启」，不做「强制关闭
系统偏好」。JS 侧不受 CSS 管辖的动作（平滑滚动）走 `lib/reduced-motion.ts` 同一判定。

**🆕 工坊书对所有 Agent 可见**

★ 此前是**装了等于没装**：Agent 只读 `AgentConfig.worldBookIds` 点过名的书，而工坊书
带的是新 id（`workshop:<projectId>`），不在任何 Agent 清单里 —— 于是「装了 + 存档里
勾了启用」的工坊内容，一个 Agent 都读不到。安装时 `grantWorkshopBookToAgents` 把书
挂进所有 Agent，卸载时 `revokeWorkshopBookFromAgents` 收回（不收回会积一串死 id）。

只动 `worldBookIds` 名单，**不碰** `agentWorldbookEnabled` —— 那是另一条轴（「这个
Agent 到底用不用世界书」），项目默认里 memory_recall / plot_pre_check / item_gen /
combat 是刻意关掉的，替用户翻开会让它们凭空吃下整包工坊内容。条目自身的 `enabled`
与存档级 `enabledWorldBookEntries` 仍照常过滤。

涉及文件: `workshop-regex-map.ts`(+`indexBase`) · `workshop-manifest.ts`(+去重) ·
`workshop-types.ts`(+两个 grant/revoke 纯函数) · `workshop-store.ts` ·
`WorkshopPage.vue` · `WorkshopBrowseModal.vue` · `WorkshopDetailModal.vue` ·
`WorkshopConflictModal.vue` · `settings-store.ts` · `SettingsPage.vue` · `App.vue` ·
`themes/variables.css` · 新增 `lib/reduced-motion.ts`

验证: 141 文件 / 4693 测试全绿（+26）· typecheck & vue-tsc 0 错误 · lint 0 error。
🔴 仍**未做真机走查**（预览面板不合成帧、Chrome 扩展未连接）。

---

### 2026-07-31 — 加载态动画：AppButton 忙碌态 + 水合骨架

补的是「按下去之后什么都没发生」的那段沉默。工坊一次安装要下几百 KB 载荷，
这段沉默可以长达几十秒。

**`AppButton` 新增 `loading`**（共享组件，可选 prop，不影响既有调用点）

- 转圈 + 自动禁用 + `aria-busy`；转圈用 `em` 与 `currentColor`，三档尺寸 ×
  四个 variant × 10 主题都不必另配
- ★ 与 `disabled` **语义不同**，别拿 disabled 顶替：disabled 是「不能做」，
  loading 是「正在做」。两者长一个样时，用户按下按钮后只看到它变灰，分不清是
  自己点漏了、还是被拒绝了、还是在跑。故 loading 有自己的压暗度（0.8，
  btn-disabled 的 0.5 会把转圈也压得看不清）

**转圈只落在按下的那个按钮上**：`WorkshopPage` 的 busy 状态从「项目 id」扩成
「id + 动作」（`beginBusy`/`endBusy` 成对）。一行并排三个按钮，只按 id 判定会三个
一起转，用户看不出跑的是「查更新」还是「卸载」—— 卸载不可逆，让它看起来在跑而
实际在跑别的是会吓到人的。

**🔴 水合骨架（顺带修掉一个真错）**：`WorkshopPage` 此前不看 `store.ready`，
于是每次进页面的头一瞬都渲染「尚未安装任何工坊项目」+「已安装（0）」——
对一个装了十个项目的用户来说这两句都是假的。现在水合中渲染骨架行。

**详情模态首屏骨架**替掉一行「正在取详情…」：文字态只有一行高，详情到位后整个模态
从一行猛涨到满屏，那一下窜动比等待本身更让人不适。

**减动效**：删掉本轮新写的 `animation: none` 局部覆盖，统一交给
`themes/variables.css` 的全局规则（`animation-duration: .01ms !important` +
`animation-iteration-count: 1 !important`）。★ 它比 `animation: none` 正确：后者会连
`both` 的终态一起撤销（卡片会停在 `opacity: 0`，减动效用户看到一片空网格），
前者是「瞬间跑完一轮」，天然停在终态。

涉及文件: `AppButton.vue`(+`loading`) · `WorkshopPage.vue` · `WorkshopInstalledList.vue`
(+`busyAction`/`hydrating`) · `WorkshopDetailModal.vue` · `WorkshopConflictModal.vue` ·
新增 `AppButton.test.ts`

验证: 140 文件 / 4667 测试全绿（+9）· typecheck & vue-tsc 0 错误 · lint 0 error。
🔴 同上：**未做真机走查**，动画观感待确认。

---

### 2026-07-31 — 工坊 P1 增补：装前检视 / 服务端排序 / 恒定标签条 + 抗抖动

对齐上游插件（`AkabaneSaki/myrepo`）功能盘点后补的三处差距，外加浏览模态的抖动治理。

**装前检视（详情模态）**

- 世界书条目与正则**逐条可展开**，不再只报一个总数。条目展开后给主/次关键词、
  匹配逻辑、order/position 与完整正文；正则给 pattern、replacement。
- ★ 每条正则带**处置预告**（不会生效 / 全局副作用），走的是安装时那个
  `mapWorkshopRegexes` —— 与装后已装列表**同源**。这是本屏比上游多出来的一件事：
  上游把 ST 字段搬进 ST，没有东西会丢，只需展示 pattern；我们的美化库不是 ST 正则
  引擎，与其装完再说「N 项未导入」，不如装之前就在每一条上标出来。
  🔴 若将来有人在这里另写一套判定，用户就会遇到「装前说好好的、装完说没导入」。
- 长列表先渲 25 行，其余按需 —— 上游有几百条目的项目，一次性展开会让模态卡一拍。

**服务端排序**：`WORKSHOP_SORT_MODES`（published/updated/likes/subscribes/downloads）。
排序必须服务端做且回到第 0 页，否则会排出「第 2 页的热门项目排在第 1 页的冷门项目之前」。
社交**计数**仍不消费（Phase 3+），按它们排序只是一个查询参数。

**恒定标签条**：`WORKSHOP_BASE_TAGS`（系统/扩展/角色/事件）替掉「从当前页现采」。
现采有两处害：翻到不含某标签的页时该标签会消失；条的行数随内容变化，每次翻页都把
下方整个网格顶上顶下。

**抗抖动 + 动画**（design.md §6.1 口径）

- 结果区 `min-height: 420px` —— 末页条数少时模态不再先塌后弹
- 首次加载用**骨架屏**替掉一行文字，先把最终布局占住
- 在飞时旧结果压暗（只动 opacity）而非抽走，屏幕上始终有内容
- 卡片入场 opacity + translateY(12px)/0.35s，逐格递延 40ms 至第 8 格封顶
- 折叠行展开走 `grid-template-rows: 0fr→1fr`（禁止 max-height 过渡）
- 翻页后滚回结果区顶部
- 全部配 `prefers-reduced-motion`（入场动画关掉时显式把卡片摁回可见，
  否则 `animation: none` 会连 `both` 的终态一起撤销 → 一片空网格）

涉及文件: `workshop-types.ts`(+`WORKSHOP_BASE_TAGS`) · `workshop-client.ts`
(+`WORKSHOP_SORT_MODES`) · `WorkshopBrowseModal.vue` · `WorkshopDetailModal.vue` ·
`format.ts` · 新增 `WorkshopDetailModal.test.ts`

验证: 139 文件 / 4658 测试全绿（+13）· typecheck & vue-tsc 0 错误 · lint 0 error。
🔴 **未做真机走查** —— 预览面板不合成帧（Vue `<Transition>` 依赖 rAF，导航卡在
leave 阶段），Chrome 扩展未连接。视觉与动画观感待真机确认。

---

## 历史速览

已完成且稳定的旧 Phase（1-9、10a-g、6x、Geography、Audit Fix）细节由 `docs/phases/` 各计划文档 + git log 承载，不再在此处展开。状态见 `AGENTS.md`「当前进度」速览表。

---

## 早期日更片段归档（2026-07-12/13/23/24，2026-08-18 并入）

这四份片段曾散在 `docs/planning/`，先于本文件「单一 append-only 详录」约定；原文并入于此，原件已删。

### 2026-07-12 — 游戏页 ScenePanel 视觉打磨 + 三段式重构

**背景**

主人指出游戏页左侧 `ScenePanel` 三个问题：与顶栏时间职责重复、底部太空、在场 NPC 太简陋。经一轮 Explore + Plan 双 agent 实证后定下**三段式架构**。

**完成**

- **TopBar 做减法**：去除时间职责（与左侧 ScenePanel 重复），改为「首页 / 存档名 / 全屏」极简窗口控制条。
- **ScenePanel 三段式重构**（宽度 190 → 240px，外层不滚交给内层）：
  - **上段**：时间 + 位置 + 天气合并区。时间视觉升级为 7 档时段图标（凌晨/早晨/中午/傍晚…）+ 氛围色 glow + 纪元标题字字重层级。
  - **中段**：在场 NPC 可滚动列表。每行升级为 hash 色首字母头像（28px）+ 名字 + tier 徽章（品质色描边），**点击单选展开心声气泡**，`scrollIntoView` 跟随。
  - **下段**：世界消息（新闻）。未读红点 + 相对时间（刚刚/N分钟前/今天 HH:MM/昨天/M-D）+ 点击展开全文。
- **game-store 补 4 项能力**：`latestVariables`（最新变量快照）/ `news`（带坏数据守护）/ `getThoughts()`（心里话三路径兼容 + customFields 回退）/ `hydratePreview`（预览注入 action）。
- **顺带修一个现存 bug**：`CharacterListPanel` 心里话卡片 `v-if="customFields?.thoughts"` 在真存档下恒 false，改用 `game.getThoughts()` 双路径读取让它真正可见。
- **新建两个纯函数工具件**（各带单测，共 33 测试）：
  - `utils/name-color.ts` — DJB2 hash → 品质色池，`nameColorVar` + `initialsOf`（与 AvatarPanel 强一致）。
  - `utils/time-format.ts` — 相对时间 `formatRel`，便于后续 MemoryPanel/QuestsPanel 复用。
- **test-fixtures 扩展**：`Ctrl+Shift+T` 预览注入可看到三段式全量数据（3 NPC + 2 新闻 + 末条 `variablesAfter` 演示心里话路径 A）。

**数据真相（本轮关键认知）**

"心里话"是项目核心设计的一环，存于两条路径 —— 运行时流变的 `chat.variablesAfter.stat_data['关系列表'][角色名].心里话`（路径 A，由 vars_update 写）和存档固化的 `CharacterState.customFields.thoughts`（路径 B）。本轮发现 **`src/` 里没有任何环节写入 `variablesAfter`**，故路径 A 在生产中恒 null；本轮接通 **路径 B 让中段真正可见**，路径 A 仅预埋三路径 fallback，等引擎层接 vars_update 后启用。验收不得将"看不到路径 A"当 bug。

**验收**

- `npm run typecheck`：本次涉及文件 0 新增错误（项目预存 TS error 与本任务无关）。
- `npm run test:run`：64 文件 / 2574 测试全绿（含本轮新增 33 工具件测试）。

**提交**：分支 `feat/scenepanel-three-section` 已 push 到 origin。

### 2026-07-13 — 全流程打通 Phase 1：基础设施 + 创角页改造

今天完成了「验证游戏全流程可行性」工作的一半，聚焦在数据库基础设施升级和捏人页面改造。

**数据库 v8**〔注：此处 v8 为当日口径，现行 `DB_VERSION` 已推进至 v22，见本文件顶部条目〕

新增 `messages` 表用于独立于 ChatSession 保存对话历史，支持 `saveId` 索引隔离不同存档、`[saveId+turn]` 复合索引按轮次排序。扩展了 `ChatMessage` 类型（新增 `saveId`/`turn` 字段）、`SaveSlot.metadata`（新增 `enabledWorldBookEntries`/`openingPrompt`/`openingPromptConsumed` 字段），并在 `Snapshot` 预留了 `messageIds` 字段供后续快照系统使用。消息持久化采用只存原始 AI 输出、加载时按需 beautify 的策略 —— 正则管道处理百条消息在微秒级，无需缓存 HTML。

**创角页改造**

**命运核心**不再使用硬编码列表，改为从 `system_core` 世界书条目动态加载，以紧凑单选列表展示，点击展开可查看内容摘要，选中后详情卡片显示在列表上方，支持取消重选。

**角色启用**为新增步骤（第 3 步），从 `character` 世界书条目加载所有角色卡，以多选网格展示，支持勾选/取消，底部显示已选计数。选中的世界书条目以 `partition:uid` 格式写入存档 metadata，游戏加载时按此列表过滤 Agent 可见的世界书上下文。

**基础信息**新增四个自由文本字段：性格、身材、身世、补充，使用可拉伸的 textarea 输入，内容注入 CharacterState.customFields 和开场提示词。

**装备选择**移除了下方开局/背景区域。

**背景故事**新增独立的自定义背景 textarea，始终可见，与预设背景择一使用。

**角色预设** Modal UI 革新，改为可展开的卡片式列表 —— 点击卡片头查看全字段详情（姓名/种族/身份/性格/身材/装备/技能等），逐项保存/加载/导出/导入。

**统计数据**

- 新增 1 个文件，修改 10 个文件
- 64 个测试文件 / 2582 个测试用例全部通过
- Build 零错误

**下一步**：Plan 3（GamePipeline 桥接层 + GamePage 接入引擎）和 Plan 4（端到端集成验证）。

### 2026-07-23 — 缓存 token 统计 + 输出美化修复 + 崩溃修复

**缓存 token 统计（DebugPanel）**

DebugPanel 新增「本轮缓存 token 汇总」：命中 / 未命中 / 输出 token（排除记忆召回），每条 Agent 日志也独立显示这三项 + 耗时。方便直观评估 DeepSeek prompt cache 效率。

- `types.ts`：`AgentResult` + `DebugAgentEntry` 新增 `cacheHitTokens` / `cacheMissTokens` / `completionTokens`
- `agent-client.ts`：`chat` / `chatWithTools` / `chatStream` 解析 DeepSeek `prompt_cache_hit_tokens` / `prompt_cache_miss_tokens` / `completion_tokens`；**流式请求补 `stream_options.include_usage`**（否则流式末尾 chunk 不返回 usage）
- `agent-orchestrator.ts`：流式 `onComplete` 透传三字段（**此前 story 走流式恒 0/0/0**）
- `game-pipeline.ts` / `game-store.ts` / `DebugPanel.vue`：链路透传 + 汇总展示

**输出美化修复（两个 bug）**

**bug1：开局正则不生效，要去设置转一圈才好**

预设规则加载原绑死在 `BeautifierSection.onMounted`，`s.beautifierPresetRules` 默认空，要打开「设置→输出美化」才填充。提到 `settings-store` 启动初始化（世界书加载后），游戏页一进来就有规则。

**bug2：自动管理全亮 + autoEnable 信号源错误**

根因两层：

- **数据层**：`beautifier-rules.json` 18 条规则挂了 `worldBookIds:["system_core"]`，核心书因含变量系统等默认 enabled 条目而恒活跃，`resolveAutoEnable` 的 OR 逻辑短路、绕过精确 uid 匹配 → 全 locked。删除该字段（uid 本就全对，保留）。
- **信号源**（更深）：autoEnable 原以「worldBooks 条目 enabled」为信号，但那是「是否注入 prompt」的开关（核心书 480 条目几乎全 enabled），**不等于「这局选了哪个命定核心」**。命定核心是存档级单选，存于 `save.metadata.enabledWorldBookEntries`（`system_core:413` 格式）。改为以此为信号源：
  - `beautifier.ts`：`collectActiveWorldBookSignals(books)` → `collectActiveSignalsFromEntries(entries)`
  - 设置页 + 游戏页都按存档命定核心 uid 判断，只有玩家本局选的核心（如妲丽安 413）对应的美化才激活

**AgentStatusPanel 崩溃修复**

`AgentStatusPanel.vue:42` 的 `game.agentStatus.label` 在 `isGenerating=true` 但 `agentStatus=null`（**Agent 切换间隙**：上一个 clear、下一个还没 update）时崩溃。给当前 Agent 行加 `v-if="game.agentStatus"`，间隙时整行不渲染（面板仍可显示已完成的 history）。

**统计**

- 修改 12 个文件，新增 1 个 changelog
- typecheck 0 错误

### 2026-07-24 — 回退机制 + Story 稳定性 + 角色状态口径修复

本日更新主要围绕三条线展开：一是新增快照/回退/重发能力，二是修复 Story Agent 上下文与正文输出稳定性，三是将角色资源公式和「在场」判定口径对齐世界书与真实游戏语义。

**快照面板 + 右键回退重发**

新增一套完整的回退机制，覆盖重新生成、编辑重发、历史回退三类需求。

- `SnapshotPanel.vue`：左侧工具栏新增「快照」入口，可查看历史保存点并恢复到任意快照。
- `ChatFlow.vue`：最新 AI 消息支持右键菜单：
  - 「回退本轮」：恢复到上一轮快照，并把本轮玩家输入回填到输入框。
  - 「复制」：复制当前 AI 消息正文。
- `game-store.ts`：新增 `rollbackOneTurn()`，串联输入捕获、快照恢复、输入回填与状态刷新。
- `state-manager.ts`：`createSnapshot()` 捕获 `plotEvents`；`restoreSnapshot()` 支持恢复剧情事件、清理快照时间之后的记忆、同步 `totalTurns`。
- `database.ts`：`trimSnapshots()` 支持保留模式：
  - `tiered`：最近 5 轮全留，旧快照按 4/8/10 回合阶梯稀疏保留，非 turn 档受保护。
  - `dense`：每轮都留。
- `SettingsPage.vue` / `settings-store.ts` / `game-pipeline.ts`：设置页新增「快照保留模式」，并在每轮管线运行前同步到数据库设置。

相关测试覆盖数据库快照裁剪、状态恢复、回退本轮等关键路径。

**Story 预设占位符修复 + 缓存命中优化**

修复 Story Agent 走 SillyTavern 预设路径时，预设内部系统占位符不递归解析的问题。

此前 `story` 是唯一通过 `assemblePresetContent()` 组装 `SYS_PROMPT` 的 Agent。预设内部的 `{{LORE_BOOK}}`、`{{CHARACTER_STATE}}`、`{{NARRATIVE}}`、`{{USER_INPUT}}`、`{{AGENT.MEMORY_RECALL}}` 等占位符会裸奔成字面文本，导致 Story 实际拿不到玩家输入、角色状态、世界书、记忆等关键上下文。

本次修复：

- `agent-templates.ts`：Story 分支在组装预设后检测系统占位符，并预跑 `resolveTemplateWithGlobals()`，将预设内部占位符就地渲染成真实数据。
- Story 默认 template 简化为 `{{SYS_PROMPT}}`，避免「预设内部 + template 追加」重复注入。
- 保留无预设、预设无系统占位符、自定义 template 三种场景的原有兜底行为。
- 修复动态记忆区块位置导致的大段 prompt cache miss：避免每轮记忆变化打断 25 万字世界书之后的缓存命中。

回归测试验证：规范预设路径占位符不裸奔，用户输入只出现一次。

**Story 正文救援兜底**

新增 `story-rescue.ts`，兜底修复两类真机中出现的 AI 输出缺陷：

1. **正文吞进 reasoning**：`raw` 为空，但 reasoning 里存在最后一个 `<maintext>` 正文。
2. **思维链泄漏到正文**：`raw` 非空但在 `<maintext>` 前混入前导思维链。

实现要点：

- `rescueStoryOutput()` 只对 `story` Agent 生效。
- raw 空门控：只救坏轮，避免误处理正常输出。
- 取最后一个 `<maintext>`：避开 reasoning 前部对格式的说明性提及。
- 注入点在 `agent-orchestrator.ts` 的 `callAgent` 末尾，流式与非流式结果都覆盖最终 `AgentResult`。
- 局限：只修最终结果，不重写流式增量内容。

新增 11 个单元测试覆盖正文提取、防误判与 story 守卫。

**角色资源公式对齐世界书**

修复 NPC 与捏人预览的 HP / MP / SP 计算公式，统一对齐世界书 `[角色生成]` 与 `[核心数值表]`。

- `tier-constants.ts`：废弃旧的 `calcHP()` / `calcMP()` / `calcSP()` 死公式，新增统一 `calcResources(tier, attrs)`：
  - HP = 体 × 100 × hpMul + 五维和
  - MP = (智 + 精) × 50 × mpMul
  - SP = (力 + 敏) × 50 × mpMul
- `char-gen-agent.ts`：NPC 生成改用 `calcResources()`，并补 `expToNext = tierConfig.expCap`。
- `create-store.ts`：捏人预览切换到 `calcResources()`，补中文属性键到英文键的映射。
- 示例修正：妲丽安 T3 资源从 HP 24 / MP 54 / SP 60 修正为 HP 2442 / MP 5700 / SP 5100，`expToNext` 从 100 修正为 4000。

相关测试覆盖公式、创角预览、角色生成、上下文模板与战斗引用路径。

**`location` / `present` 语义拆分**

拆分「角色所在地点」与「角色是否在场」两个概念，解决用 `location` 前缀匹配判断在场导致的显示错误。

- `types.ts`：`CharacterState` 新增 `present: boolean`，默认 `true`。
- `state-manager.ts`：`UPDATE_CHAR_WHITELIST` 允许 AI 写入 `present`。
- `char-query.ts`：新增 `isPresent()`；`getPresentCharacters()` 改为严格判断 `present === true`，不再依赖 `location` 前缀；`summarizeChar()` 显示 `[在场/离场]`。
- `ScenePanel.vue` / `CharacterListPanel.vue`：前端统一按 `present === true` 展示在场角色。
- `char-gen-agent.ts`：新生成 NPC 从上下文继承玩家 `location`，并默认 `present: true`。
- `agent-config.json`：`vars_update` systemPrompt 补充 `present` 字段说明，进场写 `true`，离场写 `false`。
- `docs/superpowers/specs/2026-07-16-data-field-conventions-design.md`：补充 `present` 字段规范。

**网页品牌与图标**

- `index.html`：页面标题从 `IndependentFront for Destined Journey` 改为「命定之诗与黄昏之歌」。
- `public/favicon.png`：新增 256×256 favicon，并配置 `rel=icon` 与 `apple-touch-icon`。

**配置与仓库维护**

- `.claude/agents/code-writer.md`：新增项目专用 `code-writer` 自定义 subagent 定义。
- `.gitignore`：忽略 `tmp/` 新文件、`tests/realtime_export/*.json`、`tests/realtime_export/log.txt` 等真机调试导出；历史已追踪脚本保留。
- `agent-config.json`：用户手动调整 6 处 `setvar` 词汇条目，细化词汇表配置。

**验证状态**

- Story 预设占位符修复：`typecheck` 0 错误，全量测试 2911/2912 通过，1 个预存 `SelectableCard` CSS 失败与本改动无关。
- 角色资源与在场字段修复：2917/2919 通过，2 个预存失败无关（`game-store` 剧情 flaky + `SelectableCard` CSS 主题化）。

---

## 未来条目

新 PR 在此处按日期倒序追加，格式:

```
### YYYY-MM-DD — <PR 标题 / Phase>
- 变更内容
- 涉及文件
- 验证方式（测试 / 真机 / 仅编译）
```
