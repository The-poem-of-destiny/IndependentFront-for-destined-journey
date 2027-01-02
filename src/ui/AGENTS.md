# AGENTS.md — `src/ui/` 前端层

「设置 → 素材 → 背景素材」只导入本地 ZIP。独立库由 `lib/background-library.ts` 校验与写入，旧包在内容存储层激活后迁移。舞台通过 `composables/useLandscapeImage.ts` 按当前索引取图，预读仅限下一页明确标记。锁定或换包必须撤销 URL。角色素材和音频导入不得接收官方背景 ZIP。

> 本文件是**根目录 `AGENTS.md` 的分册**，从中拆出，内容一字未改。
> 拆分理由：这份架构地图只描述 `src/ui/` 下的代码，改这里的代码时才需要它；
> 放进根目录会让每一次会话（哪怕只改引擎）都付它的上下文成本。
>
> **非 Claude Code 的工具**（Codex / Cursor / Windsurf 等）：根 `AGENTS.md` 只留了一行指针，
> 动 `src/ui/` 下任何文件之前，请连同本文件一起读。
> Claude Code 通过同目录的 `CLAUDE.md` 自动导入本文件，无需手动读取。
>
> 🔴 写任何前端 UI 代码前仍必须先看 `docs/design.md`（排版/间距/组件/装饰/动画规范），那条规则在根 `AGENTS.md`。

## Story v2 / 内容路由速览

- 楼层角色初见以 `<char_info>` 为准。`useTurnEntrances` 在当前会话去重，`TurnEntranceStage.vue` 复用原角色卡。互动式推进在新节揭晓时播放，结束后接入 `ScenePanel.vue` 左侧列表。视觉小说由 `useNovelCast` 合并已读快照与名册，`NovelCast.vue` 切换在场和不在场人物。普通模式保留正文卡，回看和读档不自动重播。详见[回合回放](../../docs/reference/turn-replay.md)。
- 视觉小说舞台只取 `立绘vn`，缺图留空。人物栏优先取 VN 组，初见与查看器主画像沿用 `立绘bg → 立绘`。两组主图独立，见[角色素材命名](../../docs/reference/character-system.md)。
- 楼层的[阅读模式](../../docs/reference/original-ui-on-floors.md#阅读模式)由 `settings.readingMode` 选择，默认 `scroll`。原版和 `NovelReader.vue` 共用 `ChatFlow.vue` 的 `useStagedPlayback`、行动输入及菜单。楼层的互动式推进由当前预设决定，勿按下方早期记录恢复全局 `stagedNarrative` 开关。`lib/narrative-parts.ts` 供两种模式解析同一正文，`useNovelReading` 只对已放出的内容分页。
- 视觉小说由 `lib/turn-chat.ts` 提取独立的 `<bg/>`，`lib/novel-pages.ts` 在原有正则匹配后按已读位置挂接场景。`lib/novel-landscapes.ts` 只索引当前内容包的编号、标签、取景和调光，开发时可读本机索引。`lib/novel-scenery.ts` 通过 `resolveBackgroundTag` 解析三位编号与旧中文标签。计划不提前切图。`lib/novel-route.ts` 用已读旁白与地点快照处理漏标。`NovelBackdrop.vue` 只解码当前布景，换包与锁定清空过渡。选景不更新变量，模型文本不能指定素材地址。

- 楼层的战斗模式由「设置 → 剧情系统」的 `floorCombatMode` 控制，默认原卡。`lib/use-floor-battle.ts` 将[独立战斗](../../docs/planning/2026-12-31-combat-on-floors.md)接到原版 `CombatPanel.vue` 的就绪、战斗和结算三态。主持人使用当前剧情连接，结算页的战报和下一步行动交给主叙事。旧档的 `directStructuredCombat` 与此独立。

- 2026-12-27 起，原卡建档由 `lib/create-options.ts` 的 `JOURNEY_STEPS` 决定展示顺序，草稿保留原步骤编号。`CreatePage.vue` 进入时检查配置，在「开局条件」里编辑连接和生成模式。`CreateJourneyFrame.vue` 提供本档预设、工坊和 DLC 入口。`lib/create-dlc.ts` 按当前目录分组，`create-store.ts` 将选择同步到角色和本档 `dlcEntryUids`。详见[新建存档](../../docs/reference/original-ui-on-floors.md#新建存档)。

- 2026-12-21 原卡模式从首页和存档管理进入同一个 `CreatePage.vue`。准备页用 `lib/use-turn-creation.ts` 检查当前包、连接和默认预设。`create-store.ts` 校验创角结果，`lib/turn-creation.ts` 建立第 0 楼，`lib/use-turn-game.ts` 消费本次确认的一次性开场请求。下述旧存档管线只供旧入口使用。

- 直出：准备页（`CreateReadiness.vue`，状态由 `CreatePage.vue` 持有）明确选择存档模式，`create-store.ts` 必填校验并持久化；`game-store.ts` 从存档解析模式与战斗投影，`lib/game-pipeline.ts` 独立直出分支复用原有记忆。`lib/direct-settings.ts` 初始化独立模型配置，设置页不提供档内模式切换。📌 2026-11-17：新增全局设置 `directStructuredCombat`（`UiSettings`，默认 false，经引擎 `runtime/engine-settings.ts` 注入缝读取）。「Agent 配置 → 直出主生成」与「直出主生成（缓存优化）」两页各有一张「战斗」卡，开关「结构化战斗」置灰不可点，提示「暂未开放」，功能锁定为关。关闭时 `lib/game-pipeline.ts` 的 `acceptDirectTurn` 跳过 `buildDirectCombat`（📌 2026-11-25 审查 R2：按 `draft.structuredCombat`，生成时口径，不在接纳时重读开关），`isInCombat` 恒为 false，正文战斗期间随机事件与人设编辑锁不再拦截。契约见 [直出模式 · 正文战斗](../../docs/reference/direct-generation.md#正文战斗2026-11-17)。📌 2026-11-22（`fix/direct-tail-and-opening`，未真机验证）：`lib/game-pipeline.ts` 的 `buildContext` 在直出模式（`isDirectMode`）、`metadata.openingPromptConsumed === true` 且过滤后的历史里已有被接纳的 assistant 正文时不再供 `openingPrompt`（首轮中断、开局回合从未被接纳的档仍供原文），旧直出档不再每轮随 `direct_state` 重发开局提示词；Agent 模式照旧供值（`{{SKILL_STATE}}` 要读）。见 [直出模式 · 尾部格式提醒与开局提示词不再重发](../../docs/reference/direct-generation.md#尾部格式提醒与开局提示词不再重发2026-11-22)。
- 📌 2026-11-21 直出坏项丢弃继续（`fix/ai-output-format-contracts`）：`lib/game-pipeline.ts` 提交叙事更新改用 `buildDirectPatches` 返回的过滤后 `characterUpdates`；建补丁期的连锁丢弃由 `recordDirectBuildNotes`（📌 2026-11-25 更正：原写 `recordDirectBuildDropped`，该名在代码里不存在；它同时记纠正 `direct.output_normalized`）记 warn `direct.output_dropped` 并追加到本回合 `direct_main` 调试记录的 `outputWarnings`。核心提交成功后只弹一次不阻塞的 warning 提示：缺 `direct_updates` 区块（`updatesMissing`）优先，否则合计解析与建补丁两处的丢弃数。`DebugPanel.vue` 在「结束原因」之后列出「已忽略 N 项」（`data-testid="output-warnings"`）。契约见 [直出模式 · 坏项丢弃继续](../../docs/reference/direct-generation.md#坏项丢弃继续2026-11-21)。
- 📌 2026-11-19 逐节演出（交互式推进）：全局设置 `stagedNarrative`（默认 true，「设置 → 消息显示 → 正文演出」）。纯状态机 `lib/stage-playback.ts`（字符偏移游标，流式中只放出完整节，断点缺席按段落临时切）与 `lib/stage-entrance.ts`（`resolveEntrances`：开楼名册里的名字不演，不拿本楼新建名单过滤）。登场规则是**演过就不再撤回**：卡片一旦播出就按当时的名字（含别名）钉进这条消息的账本，名册回读、接纳状态、是否在生成都不再撤掉它，位置按当前节重新定位、换位时静态显示；还没演的只在所在节是新放出的时候演；进度簿 `composables/useStagedPlayback.ts`（只演本次会话新到的直出正文，草稿进度交接给正式消息不回退不重放，`holdOptions` 让 `InputBar` 暂扣选项）。组件 `game/StagedNarrative.vue`（每节一个 `BeautifiedNarrative`）、`game/CharacterEntrance.vue`（立牌链，无素材只浮现名字题签，`mask-position` 动画是 `docs/design.md` §6.4 登记的例外）、`game/combat/CombatBeatCard.vue`（`combat-view.ts` 的 `parseCombatBeat`）。🔴 与 `ActionPanel` 的分工：`<action_info>` 默认一律交给 `ActionPanel`；只有面板里有 `|行动者|` 行（直出正文战斗逐拍契约）时由 `CombatBeatCard` 接管 —— 认行复用 `lib/action-panel.ts` 的 `parseActionPanel`，`parseCombatBeat` 只吃它摊平后的格，别再写第二个面板解析器。📌 2026-11-23（未真机验证）：上一句「CombatBeatCard 分工」已作废 —— `CombatBeatCard.vue` 与 `parseCombatBeat` 已删，`<action_info>` 一律交给 `ActionPanel`，有 `|行动者|` 行的面板由它按 `view.kind = exchange` 画成交锋；ChatFlow 的 `STAGE_YIELD_SELECTOR` 去掉了 `.combat-beat`（`.action-panel-card` 仍在）。`BeautifiedNarrative` 不再给面板叠 `fx-ink-block`，改传 `entrance`（`reveal === 'once' && onceActive`，闸门关 / 历史消息不播）让面板播当前样式自己的入场。认行仍只有 `parseActionPanel` 一个入口，别再写第二个面板解析器。🔴 `BeautifiedNarrative` 的 `imageSlice` 属性：插画 occurrence 按整条消息计数，每节要加上前面各节的图数，生图侧取整条正文，消息末尾图带只挂末节；缺省时行为不变。`lib/game-pipeline.ts` 的 `StoryChunkCallback` 第三参 `stage` 只在直出主笔给出，`GamePage` 同帧提交 `streamingStage`。键盘与点击在 `ChatFlow.vue`：Space / Enter 推进、按住 Ctrl 快进（单独按住约 300ms 才进入，期间按别的键或滚轮即取消，单按一下不推进）、End 全部显示、左键点正文推进，让路清单 `STAGE_YIELD_SELECTOR` 加右键菜单 / `hasOpenDialog()` / `activeModal` / `isInCombat` / 选字 / 输入法。小条「全文」直接把 `stagedNarrative` 设为 false（关闭时 DOM 与引入前一致）。📌 2026-11-20：小条不再挂在 `StagedNarrative` 末尾，改为 `game/StageControls.vue`，由 ChatFlow 挂在 `InputBar` 正上方（`.stage-dock` 高度 0、内层绝对定位，出现 / 收起都不挤动布局；`.chat-messages` 底部留 56px 免得盖住最后一条消息的操作条）；可收起成「演出」标签，状态存 `UiSettings.stagedControlsCollapsed`（默认 false）。设计见 [交互式推进设计](../../docs/planning/2026-11-19-interactive-progression-design.md)。
- 📌 2026-11-22 实验性变量协议（状态树，分支 `experimental-variables`，**未经真实模型与真机游玩验证**）：全局设置 `stateProtocol: 'legacy' | 'tree'`（`stores/settings-types.ts` + `settings-store.ts` 两处声明，经 `main.ts` 接到引擎设置缝；「设置 → 开发者 → 实验性变量协议（状态树）」开关，`DeveloperSection.vue`，缺省 legacy）。`lib/game-pipeline.ts` 接纳直出时把存档档案交给 `buildDirectPatches`、用返回的 `deltaTime`，tree 下把更新记录写到本楼 assistant 消息 `stateUpdates`，并在拍回合快照前清掉更早楼层记录里的前值 / 后值；`stateWriteStats` 补全后进调试记录。新组件 `game/StateEditorPanel.vue`（变量修改器，`activeModal === 'variables'`）与 `game/StateUpdateBlock.vue`（每楼更新块），各配纯函数 `state-editor-view.ts` / `state-update-view.ts`；`lib/status-view.ts` 是状态时长显示的唯一真源（`durationText` 优先）。`stores/game-store.ts` 新增：`readStateEditorSnapshot`、`commitStateEdit`、`undoLastStateEdit`（撤销栈 `stateEditUndoStack` 只在内存、存引擎撤销凭据，换回合清空，`clearStateEditUndo`；📌 2026-11-25 审查 R4 改）、`openStateEditorAt` / `stateEditorFocusPath` / `consumeStateEditorFocus`、`planStateUpdateRevision`、`commitStateUpdateRevision`；写入全走引擎 `StateManager.commitPlayerEdit`。🔴 已知限制：从修改器撤销一次更新块修订只还原状态、不还原该楼记录，之后再修订该行会按现值报冲突。📌 2026-11-25 此条已作废（审查 R4，`refactor/state-edit-snapshot-undo`）：修改器撤销改为内核快照整体还原（`StateManager.undoPlayerEdit`，指纹不符即拒绝）；更新块修订的状态提交与该楼记录写回在同一事务（`commitPlayerEdit` 的 `record` 参数），撤销时该楼记录一并还原，之后再修订该行不报冲突。📌 2026-11-25（审查 R6，`refactor/state-editor-split`）：`readStateEditorSnapshot` / `commitStateEdit` / `undoLastStateEdit` / `stateEditUndoStack` / `clearStateEditUndo` / `openStateEditorAt` / `stateEditorFocusPath` / `consumeStateEditorFocus` / `planStateUpdateRevision` / `commitStateUpdateRevision` 已从 `game-store` 搬到 `stores/state-edit-store.ts`（`useStateEditStore`），名字不变（上文「`stores/game-store.ts` 新增」按此读）。`game-store` 只留 `sessionEpoch` 世代号，切存档 / 时间线恢复时新 store 同步清空撤销栈与定位路径；提交在途时世代变了，旧撤销凭据不压进新会话。「最新一楼」只认 `state-update-view.ts` 的 `latestUpdateFloorId`。设计见 [状态树投影协议设计](../../docs/planning/2026-11-22-mvu-projection-protocol-design.md)。
- 📌 2026-11-20 露骨内容开关：全局设置 `nsfwContent`（默认 false，「设置 → 内容包 → 露骨内容」）。游戏界面显示内容包文本经 `composables/useNsfwText.ts`；🔴 世界书编辑器与 Agent / 预设提示词编辑器是「直接查看原文」，**不许**过滤（`WorldBookEditor` 只加 NSFW 徽章）。建档页的 `summary()` 必须先过滤再剥 HTML 标签。插画分级上限读 `effectiveMaxRating(imageMaxRating, nsfwContent)`，别直接读 `imageMaxRating`。`game-pipeline.loadActiveWorldBooks` 与 `create-store` 两处世界书加载经 `filterNsfwBooks`。设计见 [露骨内容开关](../../docs/planning/2026-11-20-explicit-content-switch-design.md)。
- 2026-12-21 起，本机固定资料和发行内容包共用 `GamePage.vue`、`ChatFlow.vue`、`InputBar.vue`、场景和状态面板。`__TURN_SOURCE__` 只指明资料来源。经 `lib/use-turn-game.ts` 从楼层快照读写，新档开放 `direct` 和 `direct_cached`。`TurnPresetPanel.vue` 区分本机默认和本档覆盖。
- 2026-12-22 起，原面板用 `lib/floor-ui.ts` 与 `lib/use-floor-surface.ts` 读取当前分支。按[原界面逐项验收](../../docs/reference/original-ui-on-floors.md)检查用户入口、保存和回退。首页和创角设置编辑默认预设，游戏设置编辑当前档。来源与入口都不改变对话 API 表单，采样、流式和工具参数归预设。
- 旧版缓存直出为 `direct_cached`，配置页单列缓存主生成的连接、参数、预设与渠道策略，运行时仍是 `direct_main`。`DebugPanel` 区分缓存读取、写入、普通输入与总输入，缺字段保持未知。详见 [缓存直出](../../docs/reference/direct-generation-cache.md)。

- 原生角色：`stores/content-store.ts` 载入 `characters` 分节；`create-store.ts` 选择并冻结作者定义；`lib/game-pipeline.ts` 暂存主叙事更新，在回合接纳后经 `StateManager` 提交。`CharacterViewerModal.vue` 内嵌 `CharacterChronicleTab.vue`，支持重要筛选、搜索、排序和来源详情；协议与边界见 [角色系统](../../docs/reference/character-system.md)。

- `lib/game-pipeline.ts` 仅在新模式构建独立 `lore_select` 配置；正式回合 pending/accepted/failed 与重试来源统一，取消/锁内提交有同源守卫；原回合归档草稿自动重试。旧模式不运行选择器。
- Story v2 设置 N>0，摘要语义/来源诊断保留未知；DebugPanel 显示分类预算、实际输出预留、移除项和逐条资料原因，不把估算当 provider usage。
- Agent 设置移除世界书清单，编辑器声明 audiences；`stores/worldbook-store.ts` 仅迁移无声明用户书，显式空范围不覆盖，失败可重试。
- `StoryMemoryV2Panel`、开发者设置及调试面板保留旧模式界面；关闭开关退出测试档但不撤销永久标记。
- `stores/content-store.ts` 将拆分父启用 token 展开为作者声明的子 token，与普通/测试档同用；验收边界见 [交付说明](../../docs/reference/story-v2-routing-delivery.md)。

## 前端架构 (Phase 7)

引擎文件已按职责归类，前端通过 `@engine/<目录>/<模块>` 引用；类型入口为
`@engine/types/types`。完整目录约定见 [src 目录与模块归属](../../docs/reference/src-directory-structure.md)。
前端测试独立放入 `tests/ui/`，按组件、store、服务及辅助逻辑分类。

```
src/ui/                              ← Vue 3 + Pinia + Vite 前端（单 URL 状态驱动）
├── main.ts                          ← 应用入口（createApp + Pinia + 主题 + 音频手势解锁监听 + 引擎日志 sink 与开关接线）
│                                       📌 2026-11-28：`createApp` 之后、`app.use(pinia)` 之前调 `lib/diag-log.ts` 的 `installDiagHooks(app)`
│                                          （挂 `window.__podDiag`、监听 error / unhandledrejection、接管 `app.config.errorHandler` 并串联原 handler）。
│                                          🔴 设了 errorHandler 后 Vue 不再自己打 console，由 reportDiag 打。事后读取：`window.__podDiag.entries()`
├── App.vue                          ← 根组件 = **视图状态机 + 全局存档窗口 + Toast + 启动链**
│                                       🔴 **全应用没有 vue-router**（别照旧文档去找 `<router-view>`）：
│                                          `viewComponent` 是对 `ui.currentView` 的 computed switch，
│                                          模板里一个 `<component :is>` + `<transition>` 渲染六个
│                                          `defineAsyncComponent`（Home/Create/Game/Settings/Extensions/Workshop）。
│                                          Game 的 key 包含 `activeSaveId`，应用级存档窗口切换存档时
│                                          会重挂 GamePage；只开关窗口不会动当前页面
│                                          「懒加载」是当年 router 留下的形状，路由本身已经不在了 ——
│                                          `useRouter()` / `$route` 一个都没有，加回来等于新引入一套
│                                          与 `ui.currentView` 并行的真源
│                                       📌 2026-11-16（动效 v1）：六个页面**不再是 `defineAsyncComponent`**，
│                                          改由 `lib/view-loader.ts` 的注册表显式持有「载好没有」——
│                                          没载好渲染 `shared/ViewLoading.vue`（key 为 `loading:<view>`），
│                                          载好后换成真页面；过渡名由 `fade` 改为 `view`。
│                                          🔴 别改回 defineAsyncComponent：它的包装组件在模块到手前渲染
│                                          空节点，Transition 只看得见包装层 —— 首次进每个页面都是
│                                          「淡出 → 纯黑 1–3 秒（dev 按需编译）→ 无入场动画地蹦出」。
│                                          挂载 2.5s 后按 create → game → settings → extensions → workshop
│                                          逐个空闲预取（`views.prefetch`，卸载时取消）
│                                       两个 watch：界面级场景配乐（`queryForView`，见 lib/view-audio.ts）
│                                       + 减少动态效果（**必须 `immediate`** —— 设置从 localStorage
│                                       水合回来不触发变更回调，少了它，开着该选项的用户重启后会先看
│                                       完整一轮动画）
│                                       启动链（全部 `void` + `catch`，任何一条都不许拦住启动）：
│                                       `settings.initApiSecrets()` /
│                                       `worldbooks.init() → workshop.init() → assets.syncRemoteAssets()`
│                                       —— **这三步的顺序是契约**：远程素材的声明有一半住在世界书条目
│                                       正文里（含工坊装进来的书），所以必须排在那两步之后；这里只是
│                                       踢一脚，真正的前置等待在 `syncRemoteAssets()` 内部（设置页的
│                                       「立即同步」不经过这条链，门只能在 action 里）
│                                       / `beautifier.init()` / `audio.init()` / `assets.init()`
│                                       —— 后两个刻意在**这里**而不是各自的设置分区：曲库与素材库要在
│                                       游戏页与捏人页渲染，而那两处都不经过设置页（此前只在
│                                       AssetSection.onMounted 里 init，症状是「导入过的头像不显示」）
│                                       📌 2026-11-14：世界书 → 工坊 → 远程素材这条链搬进
│                                       `lib/content-startup-chain.ts`（App.vue 只 `void` 调它）。
│                                       `workshop.init()` 读库失败现在会 reject（不再自吞），链里
│                                       **单独兜底**，否则一次工坊读失败会让素材同步整个不跑。
│                                       App.vue 另挂 `shared/ConfirmDialogHost.vue`（与 ToastContainer 并列）；
│                                       启动期两条 API 迁移错误 toast 用 `duration: 0` 常驻（G-06）
├── env.d.ts
│
├── composables/
│   ├── useMapViewer.ts              ← OpenSeadragon 生命周期
│   ├── useMapMarkers.ts             ← 地图标记 CRUD + Overlay 同步
│   │                                   🔴 overlay 居中**只做一次，归 OSD 的 `Placement.CENTER`**
│   │                                      （2026-08-13）：`.osd-marker` 根元素（MapPanel.vue 非
│   │                                      scoped 样式）尺寸恒等于图标、零位移样式 —— 在根元素上
│   │                                      叠 translate/margin 等于恒定屏幕偏移，缩放时标记就在
│   │                                      地图上滑走。名字标签绝对定位在根盒子外，**必须
│   │                                      pointer-events: auto**（none 会让点名牌穿透到画布）。
│   │                                      钉在 MapPanel.marker-anchor.test.ts（?raw 源码断言）
│   ├── useMapPolitical.ts           ← [地图 v1] 势力地图舞台的状态与生命周期（懒建 / 按
│   │                                   `contentHash` 失效 / 卸载释放 / 失败分档）
│   │                                   🔴 懒 + 释放两头都要（设计 §9 预算：一次构建约 280ms、
│   │                                      常驻 idBuf 约 35MB）。提到模块级「反正只建一次」
│   │                                      = 手滑点开一次就常驻 35MB 到本局结束
│   │                                   🔴 失效纪律分两层（2026-08-13 补第二层）：内存缓存按
│   │                                      `contentHash` 失效（不拿路径当键 —— 换图时内容变
│   │                                      路径不变，旧像素配新图不报错）；HTTP 请求经
│   │                                      content-store 的 `provincesRasterUrl(hash)` 挂
│   │                                      `?v=` 回源 + 取图 fetch `no-cache` 验新兜底 ——
│   │                                      只堵内存层时，换包重建仍会拿浏览器缓存的旧像素
│   ├── useMarkerDraft.ts            ← 🆕 [2026-11-14 / MAP-01] 标记工作台「编辑」页的表单草稿：
│   │                                   **只按选中标记 id 监听**来填（列表选中 / 地图点 overlay / 新增标记
│   │                                   三条路一视同仁）；不深监听标记本身，否则自己保存时会冲掉输入中的字
│   ├── useHoverPopup.ts             ← 悬停浮层唯一实现（读 settings.hoverDelayMs）
│   ├── useMessageKeyedCache.ts      ← 🆕 [2026-11-25 / 审查 R8] 按消息 id 的会话内缓存，消息移除（回退、切档、整体换数组）时随之清理；
│   │                                   消费方：ChatFlow `mentionCache`、useStagedPlayback `inputCache`。别再写不随消息清理的模块级 Map
│   ├── usePresets.ts                ← 正文 Agent 预设（ChatPreset）的共享响应式状态 + Dexie 持久化
│   │                                   🔴 Dexie `presets` 表是**唯一真源**：此前预设同时写 Dexie 与
│   │                                      `settings.presets` 镜像、UI 全读镜像 —— 装包写 Dexie、
│   │                                      UI 读镜像 = **装了看不见**。别把第二份镜像加回来
│   │                                   🔴 `presetsRef` 是**模块级单例**：挪进函数体会让 PresetManager
│   │                                      与 AgentConfigPanel 各持一份，`saveAsDefault` 写完另一边看不到。
│   │                                      `activePresetId` 仍留在 settings-store（D22：settings 只留它）
│   │                                   📌 2026-11-14：目录（`catalog`）与生效预设（`effectivePreset` /
│   │                                      `defaultPreset`）都经引擎 `prompts/preset-resolution.ts` 解析；
│   │                                      选择键空串 = 跟随默认（`selectPreset` 选中默认那条时存空串）。
│   │                                      🔴 只读预设一律不许写：内置直出预设与受保护内容包预设由模块级
│   │                                      `upsertPreset`/`removePreset` 直接拒绝（受保护包预设**不再**有
│   │                                      「只进内存」的编辑）；composable 返回的那对再按目录 `readonly`
│   │                                      拒绝内容包 / 出厂预设。要改先 `duplicateAsUser(id, scope, name?)`。
│   │                                      出厂文件播种进 Dexie 的预设经 `registerFactoryPresetIds`
│   │                                      （settings-store 播种时登记）算内容所有，不显示成「我的预设」。
│   │                                      `migrateBuiltinPresetRows` 删掉原样旧行时把指向它的选择键清空 ——
│   │                                      平时显式选中引擎内置预设是合法的
│   │                                   📌 2026-11-17：出厂 / 装包行带播种指纹 `factorySeedHash`（见 settings-store 条）。
│   │                                      🔴 凡是**复制出玩家预设**的路径（`duplicateAsUser`、
│   │                                      `migrateBuiltinPresetRows` 的副本、PresetManager 写时复制）都必须删掉
│   │                                      这个字段 —— 带着它的副本会被播种当成「没改过的出厂行」
│   │                                   📌 2026-11-25（审查 R7，`refactor/preset-catalog-factory`）：目录装配只经 `lib/preset-catalog.ts` 的
│   │                                      `buildUiPresetCatalog`（GamePipeline 与本文件共用，内容所有 id＝内容包 ∪ 出厂登记）；上文的
│   │                                      `registerFactoryPresetIds` 已迁到该文件。选择键只经 `selectPreset` 写，传空串＝跟随默认
│   │                                      （AgentConfigPanel「全部恢复默认」也走它）。`ReconcileResult.reimportedPresetId` 已删
│   ├── usePresetKnobs.ts            ← 🆕 [2026-11-21] 某 profile（story / direct / direct_cached）生效预设的「旋钮」视图：
│   │                                   互斥组及状态、生效总览（引擎 `preset-insight` 估 token）、已调整条数 + 三个动作。
│   │                                   PresetManager 与游戏内 PresetDrawer 共用；🔴 写入只经 `usePresets().setEntriesEnabled` /
│   │                                   `resetEntryToggles`，本文件不碰 Dexie / 设置袋
│   ├── useBeautify.ts               ← [工坊正则] 美化管线（从 ChatFlow.vue 抽出，CombatMessageFlow 复用）：
│   │                                   按当前存档合并预设规则与用户规则，交给统一 narrative renderer 编译。
│   │                                   autoEnable 解析与 BeautifierSection **同口径** ——
│   │                                   绑的是**启用的世界书条目 uid**，不是角色名
│   │                                   📌 2026-11-19：上面「CombatMessageFlow 复用」不实 —— 战斗中栏从没接过美化管线，
│   │                                   本文件的消费方只有 BeautifiedNarrative（含设置页规则预览）
│   ├── useAssetImage.ts             ← [素材] 渲染缝：(name,type?) → {url,isVideo,row}，世代号守卫 + 引用计数索引
│   │                                   `options.variant` 指定表情/差分（与 name/type 同属"要解析什么"，
│   │                                   故收 getter）—— 位置参数已被注入缝占了，在 options 包**后面**
│   │                                   再挂位置参数是读者陷阱
│   ├── usePlayerPortrait.ts         ← [Q-25] 玩家画像位：立牌链渲染 + 定点导入。lib/animated-asset.ts 识别视频与动图，原样导入立绘并跳过静态裁剪。
│   │                                   （文案一律出自 game/portrait-messages.ts，本层只决定"做什么"）
│   ├── useSceneImageUrls.ts         ← [图像 v1] 插画字节 → object URL（正文与 CG 图鉴共用一份缓存）
│   │                                   🔴 一律走 lib/asset-url.ts 的引用计数 LRU，**不写第二个**。
│   │                                      每个使用面自己记账：少还是泄漏，多还花的是**别人**那一份
│   │                                      （那份 LRU 只按 id 计数，不记是谁欠的）
│   ├── useManualSceneImage.ts       ← [图像 v1] 玩家主动要图那条路（发起 → 被限额拦下 → 弹一次确认 →
│   │                                   带确认重发）。手动有**两个入口**（正文按钮 + 消息右键），
│   │                                   D24「手动永不被判成不可用」两处都得守 —— 各写一遍的下场是
│   │                                   一处补了确认、另一处仍把人拦死在 toast 上
│   │                                   🔴 请求形状里**没有** source / quotaConfirmed 字段，所以
│   │                                      「顺手给自动档开个绕过口」在这一层是类型错误，不是代码审查
│   ├── useTweenedNumber.ts          ← 🆕 [2026-11-16 / 动效 v1 第 5 项] 数值滚动：`{ display, trend }`，
│   │                                   源值变化时显示值约 480ms 滚到新数、`trend` 标涨跌（模板据此短暂着色）。
│   │                                   🔴 只改显示：终点恒等于源值、挂载不滚、非整数不插值、减动效直接到位
│   │                                   （PRODUCT.md「一个真相来源」）。帧驱动可注入（`frames`），无 rAF 时退 16ms 定时器。
│   │                                   消费方：ResourceBar 读数、StatusOverview 钱袋/命运点、ItemsPanel 金币、
│   │                                   CharacterListPanel 命运点
│   ├── useFxGameState.ts            ← 🆕 [2026-11-16 / 特效层，实验分支] 游戏状态 → `<html>` 氛围属性
│   │                                   `data-fx-daypart`（dawn/dusk/night，白天不写）/ `data-fx-weather`（rain/fog）/
│   │                                   `data-fx-combat`；闸门关或卸载即全部移除。判定在 `lib/fx-game-state.ts`。
│   │                                   🔴 全应用只有 `fx/FxGameLayer.vue` 调它一次（属性是全局的，多处调用互相抢写）
│   ├── useFreshMessages.ts          ← 🆕 [2026-11-16 / 特效层] 分辨「挂载后 push 进来的新消息」与「载入的历史」，
│   │                                   并按 `isGenerating` 一代记下是否流式过（草稿在提交前就清空，不能看 push 那一刻）。
│   │                                   整体换数组（读档 / 回退）一律算历史；ChatFlow 据此决定墨迹与印记。
│   │                                   🔴「流式过」只记给本代**第一条**新 assistant 消息，`isGenerating` 一变就清；
│   │                                   之后同代推入的系统行仍按普通消息入场
│   ├── useActionPanelStyle.ts       ← 🆕 [2026-11-23] 行动面板样式读写（`settings.actionPanelStyle`）：`style` 经
│   │                                   `lib/action-panel-styles.ts` 的 `resolveActionPanelStyle` 归一（缺键 / 坏值回落对决条），
│   │                                   `setStyle` 写回设置袋。设置页下拉框与面板齿轮菜单共用这一份
│   ├── usePluginContributions.ts    ← 🆕 [插件 v1 / 2026-11-15] 游戏页各贡献点的入口列表：`entriesFor(...slots)` 只列
│   │                                   当前存档本机生效插件的贡献（标签纯文本插值，图标是 `plugin-icon` 重编码的 PNG data URL），
│   │                                   `open` / `close` / `surfaceOf` / `mountFrameFor` 转给 `plugin-runtime-store`。
│   │                                   SideToolbar（`game.toolbar` + `game.overlay`）、GameMenu（`game.menu`）、
│   │                                   ItemsPanel（`panel.items.footer`）三处共用
│   └── useAutosave.ts               ← 🆕 [自动存档 2026-10-05] 游戏页监活表（消息/角色/档案/事件）
│                                       改动，静默 5s（节流）后调 `game.runAutosave()` 把当前状态
│                                       覆写进「本轮 turn 快照」—— 手动润色/重铸不再因回档丢失。
│                                       卸载即清定时器。🔴 生成中/战斗中不写（runAutosave 自判）；
│                                       只挂 GamePage（快照面板给最新那张标「自动存档」）
│
├── lib/                             ← 前端侧的**非组件模块**（纯逻辑 / 唯一 I/O 面 / 注入缝装配）
│                                       🔴 **别把它读成「前端↔引擎的桥接层」** —— 那是意图不是现状：
│                                          实测（2026-08-18）`src/ui` 下有 **134 个非测试文件**直接
│                                          `import '@engine/*'`，其中只有 **19 个**住在本目录，
│                                          另外 115 个是 stores / components 自己直连引擎。
│                                          「引擎只经 lib/ 触达」这条**没有任何闸门**，写代码时不要
│                                          依赖它成立（比如「改引擎签名只要改 lib/」是错的）
│                                       ✅ 真正被机器闸门钉死的是**引擎侧的单向规则**（根 AGENTS.md
│                                          「分层方向只有一个：前端 → 引擎」）：`src/core/**` 禁止
│                                          反向 import `../ui/*` / `@ui/*` / `vue` / `pinia`（type-only 也算），
│                                          由 `eslint.config.js` 的 `no-restricted-imports` +
│                                          `tests/layering-gate.test.ts` 两道闸守着。**前端往引擎的方向
│                                          不受限**，所以本目录是「值得收口的东西的家」，不是必经之路
│   ├── journey-readiness.ts         ← 创角前本机配置检查；复用 endpoint-resolver 与主 DAG 名册，不发网络请求
│   │                                   📌 2026-11-14：报错里的 Agent 改用中文名（取自 agent-roster.ts）
│   ├── onboarding.ts                ← 🆕 [2026-11-27] 首页「开始前的三步」纯函数（无 Vue / Pinia）：`deriveOnboardingSteps`
│   │                                   （内容包「建议」/ API「必须」+ Embedding 可选副项 / 新建存档「必须」）与 `resolveOnboardingPanel`
│   │                                   （expanded / collapsed / hidden）。🔴 完成状态全由真实状态推导（content-store、`settings.apiPool`
│   │                                   经 `buildApiEndpoints` 筛 LLM 源、存档列表），只持久化 `UiSettings.onboardingDismissed`；
│   │                                   这组界面文案的**唯一出处**，对齐 README「首次游玩」，改一处要同步另一处
│   ├── agent-roster.ts              ← 🆕 2026-11-14 Agent 中文名表 + 直出名册 + 「哪种存档模式会读哪些
│   │                                   Agent 配置」的推导（主 DAG 成员与顺序直接摊平引擎管线，不手写）；
│   │                                   设置页子导航分组与 journey-readiness 共用
│   ├── game-pipeline.ts             ← GamePipeline（AgentConfig 组装/上下文/编排器/回调）
│   │                                   [图像 v1] +onSceneImage（照 onPlayAudio 的形状）
│   │                                   🔴 **自动档绝不追溯开火**（D15）：这个回调只在编排器**刚产出**
│   │                                      这条消息时触发一次，历史消息重渲染走 store 查询、根本不经过
│   │                                      这里 —— D15 是这么**白拿**的。日后千万别为了「补全历史插画」
│   │                                      加一条扫描全部消息的路径，那会把这条安全性一次性拆掉
│   │                                   🔴 checkQuota 在 image_prompt 侧链**之前**（D32）；限额拒绝时
│   │                                      **绝不丢弃标记** —— 什么都不做，让它落到「无记录」格渲染成
│   │                                      手动按钮（D21）。off 档标记照扫（否则会漏成文本）但不建记录
│   ├── story-archive-status.ts      ← 🆕 [2026-12-22 / CTX-03] 后台归档细化状态汇总与 ChatFlow 进度/重试提示视图模型
│   ├── endpoint-resolver.ts          ← [F10] Agent API 池绑定的 fail-closed 纯解析器（pool id → ApiEndpoint）：
│   │                                   「未设置（可走默认）」与「显式绑定但解析不到（stale，**绝不 reroute**）」
│   │                                   语义拆分的**唯一实现**（game-pipeline buildAgentConfigs / 侧链
│   │                                   getEndpointForAgent / create-store plot_outline 共用）。纯函数、
│   │                                   不持 UI 通知与网络 I/O；消费方自主处置 missing-pool / stale-binding。
│   │                                   🔴 Agent 设置里那个叫 `model` 的键实际存 **API 池 id**（历史命名，
│   │                                      不改名），传 `boundPoolId` 进解析器即可
│   │                                   📌 2026-11-14（S-08）：+`describeAgentBinding` → 四态
│   │                                   （no-api / follow-default / bound / stale），设置页 Agent 角标
│   │                                   **只从它推导**，别再按 id 是否非空画 ✓/✕；+`isLlmPoolEntry`
│   ├── audio-singleton.ts           ← AudioManager 应用级单例（setBlobResolver 注入缝）
│   ├── audio-folder.ts              ← [Audio] 本地音乐文件夹（File System Access 唯一接触点，仅 Chromium）
│   ├── asset-zip.ts                 ← [素材] 一键 zip 读写（流式 + SHA-256 + 体积上限）
│   ├── media-hash.ts                ← [素材] **转发壳** —— 实现已迁 `@engine/media-hash`（分层收口 2026-08-17）
│   │                                   仍是全项目唯一一份实现（不可用返 undefined 不换算法），只是换了住处：
│   │                                   引擎的 content-source 也要算同一份 hash，住前端就只能让引擎反向 import。
│   │                                   本文件**不许长出第二份实现**，它只为让四处既有 import 路径不变
│   ├── asset-url.ts                 ← [素材] object URL LRU + 引用计数
│   ├── image-crop.ts                ← [素材] 从源图切真字节（解码与画布两处注入缝）
│   ├── crop-rects.ts                ← [素材] 裁剪框几何（纯函数，源图像素坐标系）
│   ├── beautifier-frame.ts          ← [工坊正则] opaque iframe 文档/CSP/同步 storage 镜像与消息协议
│   │                                   📌 2026-11-15（插件 v1，设计 §11）：+`hardened` 选项 —— CSP 去掉 `http:` 与 `ws:`、
│   │                                   外面套一层 `frame-cage` 牢笼帧（relay 模式，消息协议与 `event.source` 校验不变）。
│   │                                   🔴 不加固时产物与以前**逐字节一致**（测试钉住）；开关读 `beautifier-hardening.ts`
│   ├── beautifier-hardening.ts      ← 🆕 [插件 v1] 美化帧加固的模块级开关：只读 ref `beautifierHardened` +
│   │                                   `setBeautifierHardened`。由 `plugin-runtime-store` 按当前存档的粘性
│   │                                   `metadata.pluginHardened`（或列了插件）置位；BeautifiedNarrative / BeautifierFrame 读它
│   ├── beautifier-storage.ts        ← [Dexie v16] regexStorage hydrate / 有序 mutation / 跨 frame 广播 / 配额
│   ├── workshop-client.ts           ← [工坊] 唯一网络接触点（判别联合永不抛穿 + 超时 + 取消）
│   │                                   P4: +listMyProjects / 投稿写侧（create/update/visibility/delete/上传三口）
│   │                                   / 审核面（pending/review/admins/logs/set-admin）
│   ├── workshop-cover.ts            ← [工坊 P4] 封面候选链（wsrv.nl 代理 → 原图；组件按序试）
│   ├── workshop-upstream-error.ts   ← [工坊 P4] Cloudflare 平台错误（1027 额度/1102 资源/429）优先于业务错误
│   ├── workshop-enable.ts           ← [工坊] 楼层档按 `workshop:<项目 id>` 引用，兼容旧条目 UID 集合
│   ├── workshop-cards.ts            ← 当前游戏页的卡片、状态和行动回填，切档销毁旧入口
│   ├── workshop-template.ts         ← 固定模板编译，与 workshop-markup / modules / libraries 协作
│   ├── workshop-composition.ts      ← 同作品静态槽与授权尾部扩展，组合能力取交集
│   ├── workshop-dependencies.ts     ← 固定 HTTPS 入口和数据清单，配合 workshop-resources 校验摘要
│   ├── workshop-resource-runtime.ts ← 帧内仅读取获准的文件，不接受帧自选地址
│   ├── workshop-card-runtime.ts     ← 隔离文档内的酒馆接口与状态副本，批量提交写入申请
│   ├── workshop-card-variables.ts   ← 写入复核、合并确认和本地楼层，物品交由 workshop-card-inventory
│   ├── workshop-card-projection.ts  ← 两种状态读取共用的可见字段过滤
│   ├── workshop-card-preview.ts     ← 作品变量增删改、列表变化与新增物品的确认明细
│   ├── workshop-prompts.ts          ← 按当前楼、作品、帧登记临时背景。请求副本和重抽需复核
│   ├── workshop-pages.ts            ← 旧页面加载器、追加扩展和当前已接纳楼的独立入口
│   ├── workshop-page-runtime.ts     ← 旧页面接口，配合 workshop-page-records / filter 读取获准的历史片段
│   ├── floor-display.ts             ← 按深度和当前规则恢复已接纳正文的原有外壳与占位符
│   ├── narrative-parts.ts           ← 聊天与视觉小说共用正文编译，卡片在换景分页前匹配一次
│   ├── workshop-card-bridge.ts      ← 双层受限帧内的工坊兼容接口、弹窗和图片替换
│   ├── workshop-card-images.ts      ← 固定 HTTPS 图像清单、限流下载、重编码与内存缓存
│   ├── workshop-card-permissions.ts ← 安装事务提交和账号清理后，撤回旧作品的本机授权
│   ├── image-client.ts              ← [图像 v1] 文生图上游的**唯一网络接触点**（照 workshop-client.ts：
│   │                                   判别联合永不抛穿 + 超时 + 取消）
│   │                                   🔴 成功路径**只准 arrayBuffer()，永远不许 json()/text()**：
│   │                                      NAI 成功响应是 zip 二进制，按文本读会在非法 UTF-8 处产生
│   │                                      U+FFFD 把 zip 悄悄读坏 —— 不报错、只是解不开，症状还伪装成
│   │                                      「上游返回了坏 zip」。text() 只在**非 2xx** 的错误体上用
│   │                                   🔴 必须走 BFF（`server/routes/image.ts` 复用 forward() 管道直通）
│   │                                      —— NAI 没有 CORS，浏览器直连必被拦；key 仍前端持有、
│   │                                      经 Authorization 透传，BFF 零状态
│   │                                   解 zip 归引擎的 image-providers/novelai.ts，本层不解析
│   │                                   🔴 **上游地址是常量，生产不传 `baseUrl`**（2026-08-05 真机连坑两轮）：
│   │                                      出图只有一个地址，而这一格错了之后上游报的错**全都指着无辜的
│   │                                      地方** —— 填成 `api.novelai.net`（NAI 的文本/账户域）时那台机器的
│   │                                      模型枚举停在 V3，于是对合法的 `nai-diffusion-4-5-full` 回
│   │                                      「model must be a valid enum value」；漏掉 `https://` 时 BFF 回
│   │                                      「invalid X-Target-Base-URL」。`baseUrl` 参数保留（自建镜像/测试
│   │                                      替身用），归一化与早退在 `resolveImageBaseUrl`：补协议、剃掉
│   │                                      BFF 会自己拼的 `/ai/generate-image`、文本域**只报错不改写**
│   │                                      （改写等于替用户决定令牌送去哪台机器）
│   │                                   [图像 v2 / C10·C13] +`generateComfyImage`：排队（POST
│   │                                   `/api/image/comfy/prompt`）→ 每 1.5s 轮询 `/comfy/history/{id}`
│   │                                   → 取图 `/comfy/view`，三条路由全部复用 BFF 的 `forward()`
│   │                                   （SSRF 名单早已放行 localhost，ollama 先例），用户免配 CORS
│   │                                   🔴 单 Promise 契约不变 —— 轮询在本层内部，**不做 WebSocket**；
│   │                                      超时是 **provider 属性**：NAI 维持 120s，Comfy 默认 600s
│   │                                      且可配。2 分钟硬闸会把仍在渲染的图记成失败，随后图又悄悄
│   │                                      落在输出目录里
│   │                                   🔴 地址口径与 NAI **相反**：`COMFY_DEFAULT_BASE_URL`
│   │                                      （`http://127.0.0.1:8188`）只是缺省，真值来自
│   │                                      `imageComfy.baseUrl`（C16）—— 本地地址填错的败法是诚实的
│   │                                      connection-refused，不是指向别处的上游错
│   │                                   解析（占位符替换 / node_errors / history 三态）归引擎的
│   │                                   image-providers/comfyui.ts，本层同样不解析
│   ├── scene-image-seams.ts         ← [图像 v1] 把 scene-image-store 的三条缝（checkQuota /
│   │                                   runPromptAgent / send）接到真实实现上，**唯一**生产实现
│   │                                   🔴 缝必须在**存档加载时**挂上，否则每次 generate() 都以
│   │                                      prompt-agent 失败告终，症状是「按了没反应、记录直接变红」
│   │                                   🔴 **不读 `endpoint.baseUrl`**（2026-08-05）：端点记录里只取
│   │                                      `apiKey`，地址走 image-client 的常量。加回来会同时红两处测试
│   │                                      （seams 的「地址一概不传」+ ApiSection.image-endpoint 的源码断言）
│   │                                   刻意做成**不碰 Pinia 的工厂**（入参全是取值函数）——「缝挂上没有」
│   │                                   「限额拒绝时侧链一次都没被调用」这类断言不必挂载任何组件
│   │                                   [图像 v2 / C1·C2·C3] **两条正交分叉线都在本文件收口**：
│   │                                   🔴 `PROVIDER_CAPABILITIES`（supportsCharacterSlots / costModel /
│   │                                      defaultTimeoutMs）是**全仓唯一一张能力表** —— `send` 按
│   │                                      `imageProvider` 分叉去 `generateNaiImage` / `generateComfyImage`，
│   │                                      装配的 `flattenCharacters`、限额的 `costModel` 都从这里取。
│   │                                      能力位属 provider 不属方言（C7）
│   │                                   🔴 方言**每次调用现取现解析**（`parseImageDialects` +
│   │                                      `resolveImageDialect`）：设置页换方言不必重挂缝。缝收到的是
│   │                                      **原料不是成品**（注册表那一面 + 覆盖袋），解析口径全仓一处
│   │                                   🔴 账本记的是**真正发出去的东西**（Q-21）：NAI 从请求体回读，
│   │                                      ComfyUI 从喂给 `substituteWorkflow` 的那袋值回读 ——
│   │                                      不从设置里再算一遍。seed 在这一层定死（客户端那个时钟兜底
│   │                                      只是保险）
│   │                                   `runtimeInfo()` 是记录戳（provider + dialectId）的唯一供给方
│   ├── map-political.ts             ← [地图 v1 / §9] 势力地图的**全部纯逻辑**：provinces.png
│   │                                   像素→tileId 解码 / 政治着色缓冲 / 边界折线（栅格→单位段
│   │                                   →链化→RDP→SVG path）/ 命中 / 高亮补丁 / 平移缩放数学 /
│   │                                   信息卡投影 / 「出发」指令措辞
│   │                                   🔴 **颜色↔tileId 是承重假设**：`MapTile.color` 自
│   │                                      2026-08-12 的 pack 起随包携带（definition.csv 权威色，
│   │                                      地块视图直接用它），但**像素解码仍靠** `colorForId(id)`
│   │                                      确定性哈希 —— provinces.png 的像素↔id 对应就是这个哈希
│   │                                      （实测与首发 definition.csv 316/316 全等；缺 color 的
│   │                                      旧包也回退它）。撞色时两块地**一起丢** —— 顶替的后果是
│   │                                      「整块地画错/点错」且完全无声
│   │                                   🔴 高亮必须是**一份**补丁：`putImageData` 是覆盖不是混合，
│   │                                      逐块 put 会把邻块已画的像素清成透明
│   ├── map-provinces-raster.ts      ← [地图 v1] 取图 + 解码那一步，**唯一**碰 canvas 的地方
│   │                                   （组件测试 mock 它；jsdom 没有 2D 上下文）。永不抛：
│   │                                   公开仓占位包**没有** provinces.png，404 是常态
│   ├── remote-asset-sync.ts         ← [远程素材 v1 / 波 2] 镜像同步：**算清单**（纯函数
│   │                                   `collectDesiredRemoteAssets` / `planRemoteAssetSync`）+
│   │                                   **执行清单**（`runRemoteAssetSync`，本模块唯一的 I/O 面，
│   │                                   fetch/落库/删除/哈希/时钟/发号全从 deps 交进来，故不挂 Pinia 可测）。
│   │                                   调用方是 App.vue 启动链的 `assets.syncRemoteAssets()`
│   │                                   🔴 **清单 100% 由本地算出**（本地世界书 + 已装内容包），网络只下字节
│   │                                      —— 所以断网时「镜像删除」是安全的（清单根本不问网络）。
│   │                                      一次下载失败**永远不许**删掉或降级任何已有行，只进 `failed` 逐条隔离
│   │                                   🔴 **用户的行永远赢**：同一个 `(name,type,variant)` 位上坐着没有
│   │                                      `remote` 戳的行（用户自己导的）时，远程声明让路，只计
│   │                                      `skippedUserOwned`。少了这条，装一次包就能把玩家配的立绘悄悄换掉
│   │                                   🔴 **只镜像自己那一半**：删除候选**仅限带 `remote` 戳的行**。
│   │                                      少了这道过滤，「同步」会变成「把素材库删到只剩声明里那几张」
│   ├── agent-activity.ts            ← 14 个 Agent 的**中文活动文案**（「书写此刻」「辨认后续事件」…）
│   │                                   ⚠️ 名册现在是 15 个：`lore_select` **尚无条目**（加它时漏的，
│   │                                      Record 缺键不报错，只会让该 agent 的活动行落到兜底文案）
│   │                                   📌 2026-11-14：已补 `lore_select`（挑选本轮资料）与 `direct_main`
│   │                                      （书写此刻）；上面的计数不再维护
│   │                                   + AgentToolActivity 的展示层投影；TurnActivityLedger 消费
│   ├── chat-depth.ts                ← ST 兼容的消息深度（zero-based，从末尾倒数）。
│   │                                   🔴 只有 user/assistant 占槽位 —— 应用自造的 system 事件**不占**，
│   │                                      否则深度与酒馆口径对不上
│   ├── item-effects.ts              ← 效果词条归一化纯函数（ItemsPanel 消费）。真机 2026-08-02：
│   │                                   item_gen 落库的 `effects` 有**三种形态**（对象 / `名:描述` 分号串 /
│   │                                   数组），全部压成 `{ name → desc }`。类型定义只描述了其中一种
│   ├── view-audio.ts                ← [Audio] 界面 → 场景配乐映射（纯函数，不碰 store 不播放；
│   │                                   调用方是 App.vue 的 watch）。离开游戏页**不 stop 而是换场景** ——
│   │                                   突然死寂比继续放更突兀，与「未命中时保持当前播放」同一条道理。
│   │                                   游戏页/设置页/工坊返回空 query = 不动音乐
│   ├── view-loader.ts               ← 🆕 [2026-11-16 / 动效 v1] 顶层页面注册表：`resolved` / `failed` /
│   │                                   `ensure`（**永不 reject**，失败记 `failed`、再调即重试；在途去重）
│   │                                   + `prefetch(order, { startDelayMs, scheduler })`（一次一个、每个等空闲，
│   │                                   返回取消函数）。App.vue 唯一调用方；为什么不用 defineAsyncComponent 见文件头
│   ├── reduced-motion.ts            ← 「现在该不该动画」的唯一判定（系统 `prefers-reduced-motion`
│   │                                   ∪ 应用内开关）。★读 DOM 的 `data-reduced-motion` 而**不是**
│   │                                   import settings-store：本模块被组件直接调，走 store 会把纯查询
│   │                                   变成对 Pinia 的依赖（单测就得摆 activePinia）
│   ├── fx-gate.ts                   ← 🆕 [2026-11-16 / 特效层，实验分支] 特效层**唯一闸门**：`<html data-fx="on">`
│   │                                   = 设置 `visualEffects` 开 **且** `isReducedMotion()` 为假。`syncFxGate` 单点写
│   │                                   （App.vue 的 watch，必须排在减动效 watch 之后），`isFxEnabled` 读 DOM（同
│   │                                   reduced-motion.ts，不 import store），`useFxEnabled` 给组件共享响应式镜像。
│   │                                   约定与例外见 docs/design.md §6.4
│   ├── fx-ticker.ts                 ← 🆕 [特效层] 帧合并（全部订阅者每帧一次 rAF，页面隐藏不排帧）+
│   │                                   `scheduleOccasional`（[min,max] 随机延时；隐藏或闸门关时跳过本次、不补发）
│   ├── fx-pointer.ts                ← 🆕 [特效层] 全应用至多一个 `pointermove`（仅 `(hover: hover)` 设备）+
│   │                                   `registerParallax`（只写元素自己的 transform，收敛后不再排帧）。
│   │                                   🔴 永远不要逐帧往 html/body 写 CSS 变量
│   │                                   📌 2026-11-27 更正（审查遗留 L3）：判据已改为 `(any-hover: hover)`（触屏笔记本 / 接了鼠标的平板也挂），
│   │                                   并丢弃 `pointerType === 'touch'` 的移动；上面「仅 `(hover: hover)` 设备」一句作废
│   ├── fx-sheen.ts                  ← 🆕 [特效层] 指针光泽的纯逻辑与控制器：控件 / 面板选择器、进入时量一次矩形、
│   │                                   高光坐标只写在 puck / ring 自己身上；`.chat-flow` / `.turn-activity` 排除
│   ├── fx-glint.ts                  ← 🆕 [特效层] 偶发闪光：40–90s 挑一个可见面板框沿一条边划过（约 900ms，不循环）；
│   │                                   有弹窗时只挑弹窗框；crimson 跳过；无 `element.animate` 不播
│   ├── fx-theme-signature.ts        ← 🆕 [特效层] 主题招牌**唯一一张表** `THEME_SIGNATURES`（顶栏纹饰 / 侧条氛围）
│   │                                   + 回合角度、刻度、侧条落点等纯函数 + 主题 slug 观察。
│   │                                   crimson / sakura / parchment / indigo 什么都不渲染
│   ├── fx-game-state.ts             ← 🆕 [特效层] 时段 / 天气类别 / 已落定回合数的纯投影（不碰 store）
│   ├── fx-foil.ts                   ← 🆕 [特效层] `v-foil` 指令：传说 / 神话 / 唯一（`RARITY_LEVELS` 下标 ≥ 4）
│   │                                   往宿主追加一个 `.fx-foil`，坐标只写在它自己身上；样式表由本模块按需注入一次，
│   │                                   规则挂在 `:root[data-fx='on']` 下。ItemSystemCard（带 2.5° 倾斜）与 ItemDetailBody 使用
│   │                                   📌 2026-11-25（审查 R8，`chore/ui-cleanup-batch`）：指针改经 fx-pointer 的全局源（悬停期间才订阅），
│   │                                   帧经 fx-ticker 合并，宿主不再挂 pointermove、不直接调 rAF（只挂 pointerenter / pointerleave）
│   ├── fx-item-flight.ts            ← 🆕 [特效层] 获得物品消息出现时一道光沿弧线飞向侧栏背包按钮、按钮轻弹；
│   │                                   闸门关 / 页面隐藏 / 目标不可见 / 已有一次在飞时整个跳过。只读 DOM、不碰数据
│   ├── fx-item-flight-bus.ts        ← 🆕 [特效层] 原卡楼层 `use-floor-surface.ts` → 应用级 `FxItemFlight.vue` 跨树
│   │                                   物品飞入通知总线（`emitFloorItemFlight` / `onFloorItemFlight`）
│   ├── narrative-reveal.ts          ← 🆕 [特效层] 流式正文「墨迹洇开」纯状态机：只有新追加的尾巴成 chunk，
│   │                                   各片拼接恒等于正文；单次至多 12 片、同时至多 48 片，420ms 后并回纯文本
│   ├── narrative-names.ts           ← 🆕 [特效层] 「名字初次登场」纯判定：最长优先、每条至多 3 个、只活在本次会话
│   ├── dev-content-source.ts        ← 🆕 [2026-11-16] **仅开发期**内容源选择的纯解析器：偏好（localStorage
│   │                                   `poem_dev_content_source_v1`，`pack` 默认 = 现状 / `local`）+ 是否配了
│   │                                   `POEM_CONTENT_DIR` + 已装包事实 → `{ suppressPack, suppressedPack, notices }`
│   │                                   与中文提示。不读 `import.meta.env`、不碰 Vue/Dexie —— 「只在 dev 生效」的门归调用点
│   ├── session-import-messages.ts   ← [存档互传] 单存档导入体检结果 → 中文告警行（纯函数，除类型零依赖）。
│   │                                   它是「到底会缺什么」这句话的**唯一措辞来源**（散进模板 = 两个入口
│   │                                   各说各的）；🔴 告警**不是错误**，缺内容照样导得进，语气一律陈述不阻拦
│   ├── confirm-dialog.ts            ← 🆕 [2026-11-14] 应用内确认（Promise 风格，`await confirmDialog({ title,
│   │                                   message, items?, danger? })`；取消 / Esc / 遮罩 = false，多次调用排队）。
│   │                                   宿主是 `shared/ConfirmDialogHost.vue`。🔴 **新的确认一律用它，别再写
│   │                                   `window.confirm`**（嵌入式 webview 里原生框直接返回 false）；
│   │                                   未挂宿主（单测）时才回退原生框
│   ├── diag-log.ts                  ← 🆕 [2026-11-28] 诊断环形缓冲（上限 200，丢最旧）：toast / 未捕获错误 / 未处理 rejection /
│   │                                   Vue 组件错误，`reportDiag` 入缓冲并按 level 打 console，`installDiagHooks` 由 main.ts 调；
│   │                                   页面里 `window.__podDiag.entries()` 读、`clear()` 清。🔴 不 import ui-store（成环），类型不 export
│   ├── engine-log-export.ts         ← 🆕 [2026-11-16] 完整运行日志导出：flush → 按 seq 分页（每页 200）逐行
│   │                                   JSONL，首行 header；优先 `showSaveFilePicker` 流式写入，否则每页一个 Blob
│   │                                   分片再下载。🔴 不许把全部日志拼成一个字符串（可达几百 MB）。I/O 全经 deps 注入
│   ├── engine-log-storage-full.ts   ← 🆕 [2026-11-16] 日志存储配额耗尽回调：把 `engineLogEnabled` 置 false（main.ts 的 watch 随即
│   │                                   关掉日志器，开关与实际一致）+ 常驻错误提示；导出清空后重新打开即恢复
│   ├── leave-game-guard.ts          ← 🆕 [2026-11-14 / GAME-08·G-03] `confirmLeaveGame(去处)`：有在跑的回合 /
│   │                                   润色 / 在飞或排队的插画时先危险确认，否则直接放行。凡是会卸载
│   │                                   GamePage 的入口（菜单设置/扩展/首页、插画「去设置」、RPM 弹窗）都先过它
│   ├── save-tab-lock.ts             ← 🆕 [2026-11-20] 存档单标签页锁：`acquireSaveTabLock(saveId)` 以 Web Locks
│   │                                   `poem-save:<saveId>` + `ifAvailable` 申请，拿不到返回 null。唯一调用点是
│   │                                   GamePage.onMounted（排在 loadSave 之前；失败 toast `SAVE_TAB_LOCKED_MESSAGE`
│   │                                   并回首页），卸载时等 `waitForGameSaveIdle` 后释放。同标签页同存档引用计数共用一把锁；
│   │                                   无 `navigator.locks` 或申请出错时放行。🔴 写队列只在本标签页内存里，
│   │                                   这把锁是两个标签页同写一档（便携版重复启动）唯一的护栏
│   │                                   📌 2026-11-25（审查 R8，`fix/save-tab-lock-import-delete`）：另导出 `findSavesLockedElsewhere` /
│   │                                   `isSaveLockedElsewhere`，经 `navigator.locks.query()` 只读试探；删档、整库导入、清除所有数据
│   │                                   （存档管理窗口与设置页数据分区）被别的标签页占用时拒绝，本标签页自持的锁不拦。
│   │                                   本地内容包装卸在同一事务中变更包记录、世界书、预设和存档选择
│   │                                   📌 2026-11-27 更正（审查遗留 L2）：上一句作废 —— `stores/content-store.ts` 装 / 升 / 卸内容包的五个入口
│   │                                   写入前经此试探，被别的标签页占用时返回 `saves_in_use`、零写入（提示常量 `PACK_SAVES_IN_USE_MESSAGE`）；
│   │                                   事务回滚后复查，命中时在错误文案后追加 `PACK_ROLLBACK_SAVES_RESTORED_NOTICE`（提醒刷新那个标签页）
│   ├── turn-failure.ts              ← 🆕 [2026-11-14 / GAME-05] 回合失败归类（auth/quota/rate_limit/network/
│   │                                   server/rejected/config/unknown）与措辞的**唯一出处**；原文先
│   │                                   `redactSecrets` 脱敏再截断（上游错误体可能回显密钥）。
│   │                                   📌 2026-11-16：本地代理包出的 502「upstream unreachable /
│   │                                   upstream redirect」与 5xx 里的连通性字样归 network（不再按
│   │                                   状态码判 server），network 类也给「去设置」
│   │                                   📌 2026-11-20（`fix/direct-empty-response`）：新类别
│   │                                   `empty_reply`（直出「模型返回了空正文」：只思考没写正文，可重试；
│   │                                   反复出现就调高最大输出、降低思考强度或换模型/来源）；空正文且
│   │                                   结束原因含 safety/content_filter/blocked/blocklist/prohibited/recitation/spii/refusal
│   │                                   的归 rejected
│   ├── turn-recovery.ts             ← 🆕 [2026-11-14 / GAME-09·10] 从**已持久化**消息推导「上一回合未完成」
│   │                                   （玩家消息 `storyTurnStatus`，旧消息退回「最新输入后无正文」）与
│   │                                   「已废弃的尝试」分组（failed 的 assistant 正文）。纯函数
│   ├── content-startup-chain.ts     ← 🆕 [2026-11-14] 启动期内容链（见上方 App.vue 注），永不 reject
│   ├── map-place-search.ts          ← 🆕 [2026-11-14 / MAP-03] 势力地图按名字找地方：地块 / 中层 / 势力名
│   │                                   **精确子串**匹配（不做拼音/模糊，ADR-31 落位契约），每条带选中块与取景块
│   ├── action-panel.ts              ← 🆕 [2026-11-19] `<action_info>` 行动面板的**纯解析器**（永不抛）：
│   │                                   `splitActionInfo`（正文 → 文本 / 面板片段；`partial` 裁流式半截残标签，
│   │                                   `bareSheets` 只给战斗流 —— 标签外整行 `{标题}` + 竖线行也当面板）/
│   │                                   `parseActionPanel`（分节 / 行 / 格 + 结论色）/ `summaryCells` / `highlightValue` /
│   │                                   `sectionHue` / `rulesClaimActionInfo`（启用规则能否整块匹配正文里的闭合面板）。
│   │                                   渲染在 `components/game/ActionPanel.vue`；原 combat-view 的
│   │                                   `parseCombatNarrative` 一族已删，用例迁到 tests/ui/lib/action-panel.test.ts
│   │                                   📌 2026-11-25（审查 A6）：`<action_info>` 标签识别只有引擎侧一份 —— `@engine/story/story-beats` 的
│   │                                   `panelTagPattern()` / `panelBlockRanges()`（认属性、内部空白、大小写）。action-panel、stage-playback、
│   │                                   story-beats 三处共用，别再各写正则
│   ├── action-digest.ts             ← 🆕 [2026-11-23] 行动面板**摘要提取**（纯函数、永不抛）：在 `parseActionPanel`
│   │                                   结构上读语义 —— `kind`（exchange > roster > outcome > generic）/ `actor` / `targets` /
│   │                                   `verdict` / `deltas`（`|变更|` 等的 HP/MP/SP 增减，同人同资源合并）/ `roster` / `roll` /
│   │                                   `targetResults` / `statuses` / `result`（`|结果|` 句）/ `facts`。generic 的 `facts` 恒等于
│   │                                   旧 `summaryCells(第一节)`，认不出的老面板收起时与以前一样。🔴 资源记号手写游标扫，不写会回溯的正则
│   │                                   📌 2026-11-27（审查遗留 L4）：无标签的 `甲 → 乙` 标题除左边名字形态外，还要格子已认出目标或箭头任一侧名字
│   │                                   在正文里作为单位出现（`titleNamesInBody`）才判交锋；「仅标题 + 结果行」的旧格式面板退回通用视图
│   ├── action-panel-view.ts         ← 🆕 [2026-11-23] 行动面板**视图模型** `buildActionView`（纯函数）：摘要 → 卡片该画什么
│   │                                   （逐目标命中 / 资源变化 / 状态 / 掷骰、`ownDeltas`、`outcome`、展开体 `calc` 的高亮 token）。
│   │                                   有 `|行动者|` 却无目标与对外 HP 变化的面板改判 outcome；样式组件只照着画，不自己推导
│   ├── action-panel-styles.ts       ← 🆕 [2026-11-23] 行动面板样式目录（唯一一张表）：duel 对决条（缺省）/ afterimage 血条残影 /
│   │                                   battlelog 战报行 / floating 跳字舞台 / card 打出的牌，各带中文名、说明、`entranceMs`；
│   │                                   `resolveActionPanelStyle` 把任意值归一成合法 id
│   ├── action-style-helpers.ts      ← 🆕 [2026-11-25 / 审查 R3] 五种样式共用的助手（`sgn` / `rc` / `hasRange` / `deltaClass` /
│   │                                   `ownClass` / `abs` / `primaryOf` / `verdictTone` / `actionLabel` / `genericFacts` / `rosterNote` /
│   │                                   `statusLines` / `settledDeltas`），样式组件里别再抄副本
│   ├── preset-catalog.ts            ← 🆕 [2026-11-25 / 审查 R7] `buildUiPresetCatalog`（GamePipeline 与 usePresets 共用的目录工厂）
│   │                                   + `registerFactoryPresetIds`（出厂登记）
│   ├── ── 插件系统 v1（2026-11-15，ADR-36 暂定；设计 docs/planning/2026-11-15-plugin-system-design.md）──
│   │                                   🔴 `tests/plugin-isolation-gate.test.ts` 扫 `plugin-*.ts` 与插件 store：不得 import
│   │                                      设置 / API 源 / Discord / 工坊社交模块，`fetch` 只许出现在登记的文件里且次数一致；
│   │                                      任何新的 URL 汇点（`:src` / `setAttribute('src')` 等）必须登记进 `tests/ui-url-sink-gate.test.ts`
│   ├── frame-cage.ts                ← 牢笼帧文档生成器（`buildCageDocument`）：内层帧运行时创建、不写 sandbox（继承外层）；
│   │                                   两种连接：`port-handoff`（插件帧，宿主把 MessagePort 交给牢笼、牢笼在内层首次 boot 时转交）
│   │                                   与 `relay`（美化帧，双向转发 window 消息）。内层第二次 `load` = 导航 → 拆掉内层并报 `cage-violation`
│   ├── plugin-frame.ts              ← 插件帧：`PLUGIN_FRAME_SANDBOX = 'allow-scripts allow-forms allow-pointer-lock'`、
│   │                                   `buildPluginFrameDocument`、`mountPluginFrame`（挂在 shadow tree 里）、帧内引导脚本与装载器
│   │                                   （DOMParser 取节点、按序重建 `<script>`、包内文件建帧内 `blob:` URL，不用 document.write）、
│   │                                   帧内全局 `host`；主题只下发 `--theme-*`（`filterPluginThemeValues`）
│   ├── plugin-bridge.ts             ← 端口协议：校验 `req` 形状、每插件 60 条/秒（超了 `QUOTA`）、单条 256KB、按 manifest 能力
│   │                                   放行（未声明 `DENIED`）；`subscribe` / `on` 在桥内处理，其余交给宿主 `invoke`。
│   │                                   新方法名必须加进桥的方法表，否则 `INVALID`
│   ├── plugin-host.ts               ← 每个界面一份宿主会话：写入门槛依次 `NO_SAVE` → 没拿到存档锁 `BUSY` → 运行态守卫；
│   │                                   `commit` = 翻译 → `StateManager.commitPluginCommand` → 锁外 `amendCurrentTurnSnapshot` →
│   │                                   回读刷新 → 推视图，整段包在 `trackPluginWrite` 里
│   ├── plugin-host-extensions.ts    ← P2 方法：存储两档、`ai.note` / `ai.context.set`（可见告知另落一条 `plugin_note` 系统事件）、
│   │                                   `ui.openExternal`（只弹复制链接窗，宿主不打开）
│   ├── plugin-selfcheck.ts          ← 启动自检 CAGE + S0–S7（`runPluginSelfCheck`，永不抛）。`PICKER_VERIFIED_ENGINES` 发布为空；📌 2026-11-15 起 S7 自动判定（主探针帧 `probePickers` + 管线孪生帧对照，比拒绝原文是否相同），判不出才回退到这张表；
│   │                                   `browserBlocksLocal` 规则与核心 / 可选对照通道见设计 §4.8 短注。
│   │                                   🔴 探针容器放屏幕外，**不能** `display:none`（否则 CSS / 字体请求不发）
│   ├── plugin-save-lock.ts          ← 按存档的 Web Locks（`acquirePluginSaveLock`，永不抛；held / waiting / unsupported /
│   │                                   released，只有 held 能写）。没有 `navigator.locks`（如局域网 IP 的 HTTP）= 插件写入全禁
│   ├── plugin-run-signals.ts        ← 管线与插件之间的模块级缝：`trackPluginWrite` / `whenPluginWritesSettled`（发送前等在途写入）、
│   │                                   回合信号 `turn.start` / `turn.end` / `turn.failed`、提示输入提供者。
│   │                                   🔴 `game-pipeline.ts` 只经这里与插件打交道，不 import 插件 store
│   ├── plugin-icon.ts               ← 贡献点图标：只收 PNG / JPEG / WebP / GIF（按文件头），解码、缩到 256 像素内、重编码成 PNG data URL；
│   │                                   不收 SVG。宿主 origin 下不为插件字节建别的 blob URL（设计 §4.4 规则二）
│   ├── plugin-client.ts             ← `/api/plugins` 的客户端：列目录、取文件并核对 sha256（判别联合，不抛）
│   ├── plugin-risk-messages.ts      ← 安装 / 按存档启用两种风险确认的文案（纯函数，两个弹窗共用，模板里不另写）
│   └── quality-colors.ts
│
├── themes/                          ← 🔴 主题 CSS **住在这里，不在 lib/**：
│                                       variables.css + 11 主题（2026-12-26 实测）
│                                       （parchment/obsidian/crimson/indigo/bronze/sakura/
│                                       ivory/misty-lilac/forest/ocean/wanxiang），由 main.ts 逐个 import
│
├── stores/
│   ├── theme-store.ts / ui-store.ts / create-store.ts
│   │      ui-store 的 `viewHistory` 负责页面级多层返回（例如设置 → 扩展管理 → 工坊），
│   │      `previousView` 只作兼容投影；`back()` 直接弹栈，不能再经 `navigate()` 把当前页
│   │      压回去。同视图重复 navigate 不入栈，否则返回目标会变成自己
│   │      📌 2026-11-12（UIL-20）：经 navigate 或 back **抵达 home** 即离开存档上下文 ——
│   │         清空 `activeSaveId` 并调 `game.clearActive()`；游戏页 → 设置不经过这里，仍保留档内上下文
│   │      create-store 的 startJourney 合并并发提交；isCreating 贯穿持久化与错误恢复。
│   │      📌 2026-11-12（UIL-11）：各步缺失项聚合校验，最后一步与 persistJourney 同一道闸门，
│   │         失败跳到首个未通过的步骤（步骤条仍可自由跳转，落库边界才是保证）
│   │      📌 2026-11-14：ui-store 的 toast 缺省时长按类型取（error 8s / warning 5s / 其余 3s，
│   │         `duration: 0` = 常驻到手动关闭），另有 `pauseToast` / `resumeToast`（悬停暂停）。
│   │         create-store 把**整份向导草稿**存 localStorage（`createWizardDraft_v1`，带版本号，
│   │         结构不兼容就升版本让旧键作废）；`overspentPoints` 进缺失项（「转生点数超支 N 点」，C-06）；
│   │         选择步骤的选中统一走 `selectCatalogItem`（点数不足返回 false，C-05），
│   │         预设加载 / 自定义物品走 add* 原语不受此闸，超支由建档边界拦
│   │      📌 2026-11-28：`toast()` 每条提示同时经 `lib/diag-log.ts` 的 `reportDiag('toast', type, message)` 记进诊断缓冲并打 console
│   │         （error → console.error / warning → console.warn / 其余 → console.info），一闪而过的提示事后可用 `window.__podDiag.entries()` 读
│   │      📌 2026-11-20（开局清单落库 + 精简开场提示词）：
│   │         ①初始等级上限 `MAX_START_LEVEL`（10，引擎 `content/start-catalog-mechanics.ts`，所有难度含创造模式）。
│   │           超过上限进缺失项；`applyPresetData` 遇超限预设截到上限、额外属性点清零并返回原等级
│   │           （PresetModal 据此 toast，列表行挂「超出等级上限」角标）；恢复草稿同理，经 `draftLevelClampedFrom`
│   │           交 CreatePage toast 一次。真正的拒收在引擎 `createJourney`，这里只是提前拦下并说明
│   │         ②`buildCharacterState` 经引擎 `content/start-loadout.ts` 的 `buildStartLoadout` 把选中的装备 / 道具 /
│   │           技能**直接写进** `inventory` / `skills`（推翻 2026-07-23「开局留空、走 item_gen」的决定），
│   │           并在 `metadata.startLoadoutPersisted: true`
│   │         ③`buildOpeningPrompt` 在原卡模式用 `buildTurnOpeningPrompt` 生成直接注入版开局，旧入口仍走引擎 `prompts/opening-prompt.ts`。
│   │           不再列装备 / 技能 / 背包清单、金钱与天赋水平。玩家可在确认页改写：`openingPromptDraft`（null = 跟随
│   │           默认）/ `openingPromptText`（建档实际写入的文本）/ `openingPromptEdited` / `openingPromptStale`
│   │           （改写后建档输入又变了）/ `setOpeningPromptText` / `restoreDefaultOpeningPrompt`；清空改写稿进缺失项。
│   │           改写稿随向导草稿保存（`openingPromptDraft` / `openingPromptDraftBase` 可选字段，不升草稿版本），
│   │           加载预设与重置都回到跟随默认
│   │      📌 2026-11-20（角色预设 / 生日 / 自制条目库）：
│   │         ①`birthday`（月 1-12、日 1-30，null = 未填）：填了才写 `customFields.birthday` 线索、进开场提示词「生日」行，
│   │           随预设（`CreatePreset.character.birthday`）与草稿保存（可选字段，不升草稿版本）
│   │         ②`applyPresetData(data, 'persona')` 只替换主角本人（身份 / 属性 / 自由填写的人设 / 已选装备道具技能），
│   │           难度、金钱命运点、起始地点、背景、命定核心、剧情与开局提示词改写保持不动
│   │         ③`resetAll` 清空人设和生日 —— 此前上一个主角的文本会漏进下一个新档
│   │         ④`activeGroups` 把自制条目库并成「我的自定义」组（`CUSTOM_LIBRARY_GROUP`），`subCategories` 恒排最前
│   ├── game-store.ts                ← 时间线恢复唯一 UI 编排边界：rollbackOneTurn /
│   │                                   restoreToSnapshot / restartCombat 共用私有 restoreTimeline；
│   │                                   三态结果区分恢复前拒绝、完整恢复、权威已恢复但投影失败。
│   │                                   成功后全量重建存档投影、失效 prompt session、重接效果系统；
│   │                                   projection-failed 必须清空当前会话并回首页重新进入存档
│   │                                   loadSave 先读完整投影再按世代提交；离页使在途加载失效。
│   │                                   ui.activeSaveId 只表达导航目标，活跃投影由 game-store 持有。
│   │                                   📌 2026-11-25（审查 R6）：状态编辑段已搬到 `state-edit-store.ts`；本 store 只留 `sessionEpoch` 世代号
│   ├── state-edit-store.ts          ← 🆕 [2026-11-25 / 审查 R6] `useStateEditStore`：变量修改器与更新块修订的状态与方法
│   │                                   （快照读取、提交、撤销栈与撤销、定位路径、更新块补差），自 game-store 搬来、名字不变；
│   │                                   按 game-store 的 `sessionEpoch` 清空撤销栈与定位路径
│   ├── settings-store.ts            ← 全应用最热的状态；deep watch 自动落 localStorage
│   │                                   API 完整连接不再住此处；只保留 Agent/记忆/图像绑定及兼容投影。
│   │                                   API RPM 策略住 Dexie v23，按策略行保存并热更新全局 limiter
│   │                                   🔴 **加新设置要改两处**（Q-18）：先在 settings-types.ts
│   │                                      的 `UiSettings` 上声明，再在 getDefaults() 给默认值。
│   │                                      「任意新字段零改动」那条设计意图已于 2026-08-04 反转
│   │                                      📌 2026-11-14 例外：**刻意以「键缺席」表示默认**的可选键只声明、不进
│   │                                      getDefaults()，并在声明处写明缺席时由谁兜底（如 `directCacheProvider`、
│   │                                      `directCacheRebuildTurns`、`directCacheGrowthLimit`；恢复默认 = 删键）
│   │                                   📌 2026-11-17：出厂预设播种（`seedFactoryPresets`）不再「同 id 只同步 name」，
│   │                                      改按播种指纹 `factorySeedHash` 走引擎 `prompts/factory-preset-sync.ts` 的
│   │                                      `planFactoryPresetSync`：没改过的行静默更新；无指纹或被就地改过的旧行先另存
│   │                                      「（更新前备份）」玩家副本再覆盖（同一次 bulkPut），弹常驻 toast 点名副本；
│   │                                      选择键不动。读库 / 计划 / 写库同一个 presets 读写事务，写前再判受保护内容
│   │                                      与运行时修订号，变了不写。来源以 provider 列表（presets.json / pack.presets）
│   │                                      优先于内嵌版（与装包同源）；引擎内置直出预设 id 不播种
│   │                                   📌 2026-11-15（插件 v1）：+`pluginDevAutoReload`（默认 `false`；开发者模式下「跟随插件
│   │                                      文件夹自动重载」，联网域名变了仍要重新确认；开发者模式关着时不生效）
│   ├── settings-types.ts            ← [Q-18] ★`UiSettings`（**type 不是 interface** —— 整份袋子
│   │                                   要传进 5 处 `Record<string, unknown>` 参数，interface 没有
│   │                                   隐式索引签名会当场编译不过；也**不能**加显式索引签名，
│   │                                   那会让 `s.agentTopp` 重新变成合法的 unknown）
│   │                                   已迁出的历史键与迁移标志位刻意**不声明** —— 应用代码碰它
│   │                                   就是编译错误，迁移模块经宽参数照常工作
│   │                                   🔴 [图像 v2 / C8] 图像那 17 个平铺 `image*` 字段全是 NAI 形，
│   │                                      已重构为 **per-provider 袋子**：`imageProvider` /
│   │                                      `imageDialectId` / `imageDialectOverrides[dialectId]` +
│   │                                      共享档（尺寸/步数/CFG/分级/打码/全局负向，两家都读，
│   │                                      comfy 侧作 `%token%` 替换值）+ `imageNovelai`（端点/模型/
│   │                                      采样器/档位 + **限额**，随 C9 归付费后端）+ `imageComfy`
│   │                                      （baseUrl / workflowJson / timeoutMs / pollIntervalMs）
│   ├── image-settings-migration.ts  ← [图像 v2 / C8] 上面那次重构的一次性形状迁移。与
│   │                                   `agent-settings-migration` **完全同一类**（同对象内重排、零跨存储、
│   │                                   无标志位、纯函数永不抛），**不是**六步迁移那一类
│   │                                   🔴 在 `ref()` **之前**同步跑：响应式状态从第一拍起只有新形状，
│   │                                      读取侧不需要「有时平铺、有时袋子」的兼容分支
│   │                                   🔴 **一个旧平铺键都不在时整个早退**，连 agents 袋那步也不做 ——
│   │                                      `agents.image_prompt.systemPrompt` 也要搬进方言覆盖，但无条件
│   │                                      搬运会在**下次启动时把用户刚写的提示词偷走**。旧平铺键当总闸
│   │                                      是安全的：那个 agent 与那 17 个字段是同一版上线的
│   │                                   🔴 覆盖**只在与默认不同时才落**（C6）：相等意味着用户从没改过，
│   │                                      落一份覆盖会把今天的默认值永久钉死在这个档案上。
│   │                                      `systemPrompt` 无法同步比较（方言 JSON 要 fetch），一律当覆盖搬
│   │                                      —— 内容相同的覆盖无害（行为逐字节一致，只是多存一份）
│   ├── agent-settings.ts            ← [Q-18 / 内容分离波 1 D44 v1.2] per-Agent 设置唯一读写口
│   │                                   （`getAgentSettings` / `patchAgentSettings` /
│   │                                   `resetAgentSettings` / `listConfiguredAgents` /
│   │                                   `updateAgentWorldBookIds` + `applyProjectDefaultToAgent`
│   │                                   + `fingerprintValue` / `migrateLegacyAgentOverrides`）
│   │                                   🔴 **`fillMissingAgentSettings` 已删**（D44 大修）：那条「只填空位」
│   │                                      的路径正是「新默认永远进不来」的根因，别照旧文档去找它
│   │                                   🔴 **两层「覆写 ?? 默认」**：覆写层 = `settings.agents[agentId]`，
│   │                                      只装**用户显式改过的 diff**；默认层 = pack `agentDefaults` >
│   │                                      占位文件，由调用方从 content-store 解析后当 `defaultsLayer`
│   │                                      参数传进来。boot 播种已删 —— 它把默认值抄进覆写层、看起来像
│   │                                      用户改过，于是 pack 的新默认永远够不到那个 agent。
│   │                                      合并只发生在**读取咽喉** `getAgentSettings`
│   │                                   🔴 **生产路径必须传 `defaultsLayer`**：不传时退回纯覆写层 + 兜底
│   │                                      （给测试的安全退化），而删播种后世界书/model/数值的唯一来源就是
│   │                                      默认层 —— 漏传的症状是**全体 agent 静默失去世界书**，不报错。
│   │                                      `listConfiguredAgents` / `updateAgentWorldBookIds` 同理迭代
│   │                                      **解析名册**（默认层键 ∪ 覆写层键），否则覆写层为空时工坊装书
│   │                                      会「授权给零个 agent」，用户看到的是「装了等于没装」
│   │                                   🔴 `historyLayers` / `historySlice` **必须保持可缺省，`undefined`
│   │                                      是承重的**：「键不存在」编码的是「让引擎按 Agent 类别决定」
│   │                                      （story / 侧链等类别的引擎默认各不相同）。所以这两键
│   │                                      **无第三层兜底**（两层都缺 → 返 `undefined`），且
│   │                                      `patchAgentSettings` 收到 `undefined` 是**删键**而不是写入
│   │                                      `undefined` —— 后者会让「键存在」成立，从而挡掉引擎默认
│   │                                   🔴 `resetAgentSettings` / `applyProjectDefaultToAgent` 的语义是
│   │                                      **清覆写层**（后者保留 `model` —— 用户选的 API 池不该被默认盖掉），
│   │                                      不再是「把来源值抄进覆写层」
│   │                                   + `AGENT_SETTINGS_DEFAULTS`（**第三层**硬兜底、全应用唯一出处：
│   │                                   temperature 0.7 / topP 1.0 / freqPen 0 / presPen 0 /
│   │                                   **maxTokens 65536**（2026-08-08 由 16384 上调，大纲 5×5 等重输出
│   │                                   不再贴边）/ **maxRetries 3**（2026-08-16，AgentClient.chat|chatStream
│   │                                   的循环上限，外部取消永不重试））
│   │                                   📌 2026-11-20：`maxRetries` 只是**上限**，不再「失败必重试」——
│   │                                   4xx（408/429 除外）不重试、429 按 Retry-After 等、已出字后断流至多 1 次；
│   │                                   规则真源在 `src/core/agents/agent-client.ts` 的 `decideRetry`
│   │                                   📌 2026-11-14（S-00）：默认层里的 `model`（池 id）在本机 `apiPool`
│   │                                   里查不到时，`getAgentSettings` 读成**未设置**（跟随默认）而不是
│   │                                   失效绑定；袋子里没有 `apiPool` 数组时原样返回。覆写层不做此处理
│   │                                   （用户自己绑的失效仍是 stale）。「存为项目默认」写 `model: ''`
│   │                                   📌 2026-11-14（S-10）：+`resolveAgentLlmParamSources` —— 五个采样参数
│   │                                   的实际值与来源（override / pool / default），与运行时同一份实现，
│   │                                   AgentParamsCard 据此显示「实际生效值 + 来源」
│   │                                   一次性 **指纹迁移**（D44 修正 3）：`@engine/agent-defaults-fingerprints.json`
│   │                                   逐 agent 逐字段 SHA-256，覆写层里命中历史默认指纹的键**删掉**，
│   │                                   用户真改过的（指纹不匹配）保留。指纹不泄内容，首启在
│   │                                   `loadAgentProjectDefaults` 之后跑一次
│   ├── agent-settings-migration.ts  ← [Q-18] 12 张并行 map → `agents` 的一次性形状迁移。
│   │                                   **不是**六步迁移那一类：同一个对象内重排、零跨存储、
│   │                                   无标志位（旧键在不在就是信号）、在 `ref()` **之前**同步跑
│   ├── audio-store.ts               ← [Audio] Pinia 薄壳（桥接单例 + CRUD + 三后端分流）
│   ├── asset-store.ts               ← [素材] 执行器（planImport 出计划，本店只落库）+ importForCharacter/importPortraitPair
│   ├── worldbook-store.ts           ← [工坊 P0] 🆕 世界书 Dexie 唯一入口（`settings.worldBooks` 已不存在）
│   ├── worldbook-migration.ts       ← [工坊 P0] localStorage→Dexie 六步迁移（标志位判定→单事务 bulkPut→逐本回读校验→过了才删源→失败一律不动可重试；dedupeIds 防同 id 静默合并）
│   ├── beautifier-store.ts          ← [工坊 P0b] 美化规则 Dexie 唯一入口（内置预设走纯内存 ref，不持久化）
│   │                                   📌 2026-11-17：`refreshPresetRules` 遇内容包修订号变化改为重来（≤5 轮），不再丢弃结果 ——
│   │                                   未装包时启动竞态曾让内置规则整组为空
│   ├── beautifier-migration.ts      ← [工坊 P0b] 复用 P0 六步迁移
│   ├── legacy-dexie-migration.ts    ← [Q-08] localStorage → Dexie 六步迁移的**唯一实现**
│   │                                   （上面两个 migration 都调它，不再各存一份）
│   │                                   🔴 全仓唯一「用户唯一副本 + 校验通过就删源」的数据销毁路径。
│   │                                      铁律：**宁可迁移永不成功，也不能半成功** —— 任何一步失败都让
│   │                                      localStorage 原封不动、标志位不置，下次启动重试
│   │                                   🔴 之所以只许有一份：世界书与美化规则曾各存一份逐字相同的六步，
│   │                                      而漂移已经开始（两份 `dedupeIds` 只差变量名，回读校验一份比
│   │                                      `entries.length`、一份比 `pattern`/`replacement`）。漏改一处的
│   │                                      代价不是编译错误，是**用户数据静默永久丢失**
│   │                                   🔴 `api-key-migration.ts` **刻意留在外面**：它没有 dedupe、不把
│   │                                      标志位当充分条件（还要看 `legacyKeysRetained`）、多一个带回滚的
│   │                                      第 4 阶段 scrub、还要把本地条目 merge 回去 —— 四条差异塞进同一个
│   │                                      泛型签名等于把骨架撑成带四个开关的怪物
│   ├── api-key-migration.ts         ← API 密钥搬进安全存储（App.vue 的 `initApiSecrets()`）。
│   │                                   🔴 加新 `apiType` 时**这里与 `readEntries` 的收窄三元一起改**：
│   │                                      只改一处的症状是「图像 API 存了、重开变成 chat」——
│   │                                      那行收窄跑在每次启动的读取路径上，把不认识的值一律翻成 `'chat'`
│   ├── api-source-store.ts          ← [API 配置重构] Dexie 通用源 + 图像连接的 Pinia 权威投影；
│   │                                   初始化时严格读取现行 schema，不补旧字段、不移动旧 image 行；
│   │                                   CRUD 后按跨表引用清理 RPM，完整连接不回写 localStorage
│   │                                   🔴 Pinia 会递归代理嵌套 body/连接；投影或落库前必须走 `db-write.detach()`，
│   │                                      不可直接 `structuredClone` Proxy（浏览器会抛 `DataCloneError`）
│   ├── content-store.ts             ← [内容分离波 1 / D16 §5.1] provider 执行层（纯函数半边在
│   │                                   `@engine/content-source`）。三件事：
│   │                                   ① **模块级 ready promise**（时序契约，最承重的一条）——
│   │                                      settings-store 的构造器在 `main.ts`、`app.mount` **之前**就
│   │                                      `setTimeout(0)` 触发 `loadProjectDefaults()`，App.vue 的 init 链
│   │                                      根本拦不住这个时序。所以 promise **必须在模块加载时创建**，
│   │                                      谁先到都等它（这样装包叠加层才来得及在 fetch 落地前灌进内存层）
│   │                                   ② **contentStatus**（§5.5）：三处 fetch + AgentConfigPanel raw 读 +
│   │                                      audio manifest + beautifier + builtin-worldbooks 全部经 provider
│   │                                      上报内容态。行为兜底不变（失败不阻塞启动），但失败进
│   │                                      `contentStatus='error'` 而不是静默
│   │                                   ③ **内容注册表**：catalog/locations/bloodlines/namePools/markers/
│   │                                      branding/imageDialects/mapPack 等分面的同步读取入口
│   │                                      （`/data/content/<name>.json`）
│   │                                   📌 2026-11-16：+`devContentSource`（`DevContentSourceResolution | null`，
│   │                                      生产恒 null）。`hydratePackState` 在 `purgeProtectedPackPlaintext` 之后、
│   │                                      激活任何包之前跑一段 `if (import.meta.env.DEV)` 块（字面形式不能改，
│   │                                      否则生产摇不掉）：偏好 `local` 且有已装包时**不激活**它（Dexie 行不动、
│   │                                      内容态 placeholder），此时 `installPack` / `installProtectedPack` /
│   │                                      `upgradePack` / `uninstallPack` / `uninstallProtectedPack` 一律抛错。
│   │                                      现状规则：已装内容包盖住 `/data/*`
│   ├── character-appearance-store.ts← [图像 v1 / D56·D58] 角色外貌**会话副本**的 Dexie 唯一读写口。
│   │                                   两份定义：**基线**在 `imagePresets.appearance`（全局、跨存档、
│   │                                   只有用户能改）；**会话**在本店（按存档隔离、由出图 AI 自动写、
│   │                                   删存档连带删）
│   │                                   🔴 「只有用户能改基线」这句话在 v1.3 之前是**假的**：D57 曾让 AI
│   │                                      为没基线的角色现建一份基线，而基线是全局的 —— A 周目的即兴会
│   │                                      成为 B 周目的定义，且两个重置口都够不着它。现在那种角色的即兴
│   │                                      外貌也落本店，于是本店是 **AI 唯一能写的地方**
│   │                                   🔴 自动写入之所以可接受全靠「写的是副本」，所以**必须**提供重置，
│   │                                      且不能只给一种粒度：`resetOne(name)` 与整档重置并存（某个角色
│   │                                      被写歪，别的角色的正确变化不该跟着丢）
│   ├── db-write.ts                  ← [Q-16] 落库前切断 Vue Proxy 的**唯一实现**（`detach`）。
│   │                                   `afterCommit` 在最外层事务提交后依写入顺序同步工坊、世界书和美化规则视图。
│   │                                   这条不变式由 Dexie 的 structured clone 强制、而**类型系统完全
│   │                                   看不见**：`db.worldBooks.put(reactiveBook)` 类型合法，只在运行时
│   │                                   炸 `DataCloneError`。此前八处各写各的名字、全仓 30+ 次裸
│   │                                   `JSON.parse(JSON.stringify(`
│   │                                   🔴 **内部保持 JSON 往返，别换成 `toRaw` + `structuredClone`**：
│   │                                      `toRaw` 只解顶层代理（嵌套 reactive 照样抛），且会改变落库形状
│   │                                      （Date 存成对象而非 ISO 串、`undefined` 键被保留）——
│   │                                      那是存储格式迁移，不是重构
│   │                                   📌 2026-11-30（`fix/detach-persist-writes`）：**展开一层 `{...x}` 不算 detach** ——
│   │                                      嵌套对象 / 数组（空数组也算）仍是 Proxy。曾因此静默不落库：标记编辑、润色、
│   │                                      存档改名、音频改名。三条规则：整档对象（SaveProfile / SaveSlot）不 detach，改
│   │                                      「`withSaveWriteLock` + 锁内重读 + 只改一格」（`persistMapMarkers`、`game.renameSave`）；
│   │                                      UI 有单一收口的在收口处 `detach`（`persistMessage`、`claimByUser`）；引擎写入口内联
│   │                                      JSON 往返（`savePreset`、`saveAudioTrack`、`saveAudioPlaylist`）。
│   │                                      🔴 测这类写入**别 mock 数据库**，要用 fake-indexeddb + 真 reactive 对象（`tests/core` 受分层闸门约束不许 import vue，改用嵌套裸 `new Proxy`）
│   ├── store-result.ts              ← [Q-14] store 层**单条**写操作的统一回执（判别联合）。
│   │                                   起因：`boolean` 的多义性把判定漏到每个调用点 —— AudioLibrary 曾被迫
│   │                                   在 `renameTrack` 返回 false 后反查 `findTrack(id)` 才能分清
│   │                                   「曲目没了」和「名字撞了」；store 明明早就知道，只是没法说出口
│   │                                   🔴 边界是**有意的，别顺手统一掉**：❌ 不管**批量**（走「尽力做完 +
│   │                                      分项计数」，`deleteTracks` 的 skipped 桶把 builtin + 查无此曲
│   │                                      归为**非错误**，统一回执不许把它们翻成失败）；
│   │                                      ❌ 不管**故意的静默无操作**（`setTrackTags`/`setTrackKind` 遇内置
│   │                                      曲目直接 return 是既定策略，改判别式等于凭空多一个分支）
│   ├── store-utils.ts               ← [Q-16] store 层共享小工具（`isQuotaError` 等）。此前 asset-store 与
│   │                                   audio-store 逐字各存一份，注释亲口写着「改一处记得改另一处」——
│   │                                   那句话本身就是本文件该存在的理由
│   ├── scene-image-store.ts         ← [图像 v1] sceneImages/sceneImageBlobs 的 Dexie 唯一读写口 +
│   │                                   `generate()` **串行**队列（NAI 有速率限制且并发同时扣费；
│   │                                   手动点击进同一个队列，不另开一条）
│   │                                   🔴 记录**先落库再发请求**（D5），状态 queued；轮到它才写 startedAt
│   │                                      —— **不是 createdAt**，否则排第三位的图一上来就显示「已用 180 秒」
│   │                                   🔴 `generate()` 的**读-判-写整段串行**（serializeAdmission）：
│   │                                      限额拿落库前的记录集算，两次调用交错就双双读到旧快照、
│   │                                      双双放行。手动开火有两个入口，各自的 busy 只锁自己那个
│   │                                      组件实例 —— 这是唯一一条会**多花钱**的竞态
│   │                                   🔴 取消 queued 项**不产生任何网络调用**（有断言）；中止在飞的
│   │                                      上游照样计费，两种取消的措辞必须不同（D36）。
│   │                                      `fail()` **不覆盖已经落成 aborted 的失败** —— 否则客户端随后
│   │                                      回的「已取消」会把「本次仍可能计费」抹掉，而中止只可能发生
│   │                                      在请求发出之后，也就是每次都被抹掉
│   │                                   🔴 排队中被取消/删掉的记录**永远轮不到 runOne 的 finally**，
│   │                                      所以侧链上下文由 dequeue/abortAll 负责删（纯内存泄漏，无症状）
│   │                                   🔴 `whenIdle()` 轮数用完**抛**不静默返回；它挡的是泵反复被 kick，
│   │                                      挡不住永不兑现的 send（那种交给测试框架超时更好定位）
│   │                                   🔴 重画是**追加 take 不覆盖**；同一锚点下 pinned 至多一条；
│   │                                      'marker' 与 'message-end' 两种锚点的 occurrence 各自独立计数
│   │                                   🔴 [图像 v2 / C14] 新记录盖 `provider` + `dialectId` 戳，值由缝的
│   │                                      `runtimeInfo()` 给 —— **store 不认识 provider 也不认识方言**，
│   │                                      只是把答案抄进记录。两处缺席都读作 novelai + 内置 danbooru
│   │                                      （`LEGACY_DIALECT_ID`），老记录免迁移
│   │                                   🔴 **缓存的场景串只在方言内有效**：重画时源记录方言不匹配就
│   │                                      **不继承** `scenePrompt`，让侧链重跑（D31 的缓存是方言内的）。
│   │                                      那串 danbooru 标签喂给吃句子的模型产出的是一张谁也没要的图，
│   │                                      而调用方以为「重画 = 用我现在的配置再来一次」。
│   │                                      `editedScenePrompt` **不在此列**（D26 逐字优先），
│   │                                      对不对由界面提示，不由 store 替他丢掉。缝没接 `runtimeInfo`
│   │                                      时一律算数 = v1 行为（不认识方言时凭空重跑是在白花钱）
│   │                                   🔴 装配告警落库（`composeWarnings`，C15）**只在非空时写** ——
│   │                                      缺席就是「一切正常」；告警只有缝交得出，store 自己算不出来
│   │                                   限额/侧链/发请求三件事都不在本店（三条注入缝，见 lib/scene-image-seams.ts）
│   │                                   🔴 用量统计与「清理」**不在本店** —— 走 `@engine/database` 的
│   │                                      getSceneImageUsage / listCleanableSceneImageIds /
│   │                                      dropSceneImageBlobs。本店那份重复实现已删（生产零调用方，
│   │                                      且与引擎那份类型同名、字段不同，import 写错就换了套语义）
│   ├── create-custom-library-store.ts ← [2026-11-20] 玩家自制开局条目（技能 / 物品 / 装备）全局库唯一读写口，
│   │                                   真源 Dexie v35 `createCustomItems`（全局，删存档不动，进 FullBackup）。
│   │                                   读出逐行过 `sanitizeCustomCatalogItem`，坏行不显示也不删；写入走
│   │                                   `planLibrarySave`（同类别同名替换旧行，同事务；替换对象按写入前现读的库算）。
│   │                                   选择步骤每次挂载都 `refresh()`（整库导入不刷新页面）；读失败不算加载过。🔴 只收 `custom_` 前缀 id
│   ├── image-preset-store.ts        ← [图像 v1] 角色视觉预设 CRUD。**地点已随 D59 废除**，
│   │                                   `ImagePresetKind` 只剩 'character'（表结构不动，v18 删了那些行）
│   │                                   🔴 主键 = `${kind}:${name}` —— 幻想设定里人名与地名撞车是会发生的
│   │                                   🔴 name 保**原始字符串**、`===` 匹配：不 trim / 不折大小写 / 不 NFKC
│   │                                      （铁律 1）。角色名真源在别处，这边偷偷改名只会让预设查不中；
│   │                                      改名走 rename()（删旧建新），原地 upsert 会留下孤儿记录
│   ├── workshop-card-access-store.ts ← 「工坊内容」本机全局授权。只记作品版本、模板和依赖校验值及权限，不进存档
│   ├── workshop-store.ts            ← [工坊 P1] 安装、更新、卸载共用三表事务。查更新保留已装项目的分类与名称
│   ├── plugin-store.ts              ← 🆕 [插件 v1 / 2026-11-15] 注册表与生命周期：本地目录列表（`plugin-client`）、安装计划、
│   │                                   安装 / 更新 / 卸载、按存档启用 / 停用（确认只记本机 `saveConsents`）、本机生效判定
│   │                                   （存档启用清单 ∩ 本机确认且 networkHash 一致 ∩ 自检通过）、自检状态（`ensureSelfCheck` /
│   │                                   重跑）、`forgetSave`（删档时清本机确认）、图标缓存。读 `settings.pluginDevAutoReload`
│   │                                   （只在开发者模式下生效）。🔴 启用写存档元数据必须走 `game.setSaveEnabledPlugins`
│   │                                   （`patchSaveMetadataFor` 会拿内存里的整行覆盖）
│   ├── plugin-runtime-store.ts      ← 🆕 [插件 v1] 当前存档的运行时：`enterSave` / `leaveSave`（GamePage 调）、存档锁与重试、打开的界面
│   │                                   （`openSurfaces` / 焦点 / z 序）、后台页面（≤8 个，屏幕外）、事件派发（save.* / turn.* /
│   │                                   combat.* / timeline.restored / state.changed）、外链弹窗、`pendingInputFill`、美化帧加固置位。
│   │                                   ⚠️ 已知缺口：主题实时切换不推给已开的帧；`save.leave` 可能到不了帧（见 known-issue）
│   └── workshop-social-store.ts     ← [工坊 P3] 社交状态（登录凭据按社区源隔离 / 弹窗与轮询登录 / JWT 本地解码 /
│                                       toggle 乐观→校正→回滚 + 800ms 节流；纯内存展示层，零 Dexie，D22/D23）
│
├── components/
│   ├── shared/                      ← 通用组件
│   │   ├── PresetKnobGroup.vue      ← 🆕 [2026-11-21] 预设互斥组单选（纯呈现，原生 radio；none / conflict 不预选、
│   │   │                               `allowNone` 多一项「不使用」）。不碰 store，选择由调用方写
│   │   ├── AppButton / AppModal / AppCard / AppTabs / ResourceBar / QualityBadge / BuffChip
│   │   │     AppModal 的 `size` 多一档 `full`（通栏两栏版式：**定死高度**而不是给
│   │   │     max-height，里面"左栏铺满 + 右栏自己滚"要一个能百分比化的高度），
│   │   │     另有 `bare`：不画页头、body 不留内边距，**Esc 与点遮罩照旧生效**
│   │   │     （🔴 别写成 `closable: false` —— 那会顺手废掉 design.md §4.5 要求的 Esc）
│   │   ├── AvatarPanel.vue          ← 头像（4 尺寸 × circle/square + video prop）
│   │   ├── AssetMedia.vue           ← [素材] 命中铺满/没命中交回插槽兜底；`variant` 可指定表情/差分
│   │   │                               （⚠️ 不是精确寻址：该变体缺席会退回主图、再退类型链下一档）
│   │   ├── CharacterPortrait.vue    ← [素材] 顶对齐大画像位（纯呈现组件，不碰 store）
│   │   │                               `fill` 档把**尺寸**交回外层容器（撤掉 4:5 与 24rem 上限），
│   │   │                               取景夹逼与焦点缩放两条铁律不变；`overflow:hidden` 必须留
│   │   ├── PortraitSettingsDialog.vue ← [素材] 画像唯一调节面（取景三滑块 + 换图）
│   │   ├── AssetCropEditor.vue      ← [素材] 裁剪台（一张源图烘出立绘+头像两份真字节）
│   │   ├── WorkshopEnableList.vue   ← [工坊] 项目粒度启用列表（捏人页与游戏页共用）
│   │   ├── ContentStatusBanner.vue  ← [内容分离波 1 / D16 §5.5] 内容态横幅（首页与设置页顶部）：
│   │   │                               消费 content-store 的 `contentStatus`，四态文案
│   │   │                               （placeholder / placeholder+检测到本地真实内容 / error /
│   │   │                               pack·needs_attention）。`activePackId` 为空时不渲染
│   │   │                               📌 2026-11-16：开发期内容源压制了已装包或有提示时，额外显示一行开发提示
│   │   │                               （读 content-store 的 `devContentSource`）；压制时正文改说「已被开关暂停」，不劝导入
│   │   ├── ApiRateLimitWaitPopup.vue ← 全局 RPM 等待提示（端点 / 队列 / 倒计时；到时自动消失续发）
│   │   ├── SaveManager.vue          ← 应用级存档管理窗口（列表 / 读取 / 导入导出 / 删除 / 改名）：
│   │   │                               常驻 App.vue，不属于 HomePage；首页与游戏菜单打开同一 store 状态
│   │   │                               📌 2026-11-12（UIL-19）：游戏内打开时正在游玩的存档标「游玩中」，
│   │   │                                  主操作为「继续游戏」（只关窗、不重走准入检查）
│   │   ├── ToastContainer.vue       ← 📌 2026-11-14（G-08）：每条有 × 关闭、悬停暂停；错误/警告点击复制后原地显示「已复制」
│   │   │                               📌 2026-11-16（动效 v1）：外观改为主题卡片底 + 语义色染底/描边（`--toast-accent`），
│   │   │                               底部细线显示剩余时间（与 store 计时同源，悬停/聚焦停住）；离场 FLIP 补位。
│   │   │                               🔴 容器必须是**块级**布局：离场项 `position: absolute`，flex 容器里它会先跳到顶部
│   │   ├── ViewLoading.vue          ← 🆕 [2026-11-16 / 动效 v1] 顶层页面加载态（App.vue 渲染）：前 200ms 不显示，
│   │   │                               失败给「重试」（emit `retry`），离场瞬时（transitions.css `.view-loading.view-leave-active`）
│   │   ├── ResourceBar.vue          ← 📌 2026-11-16（动效 v1）：填充层整条宽 + `translateX`（不再过渡 width）；
│   │   │                               数值下降时 `.res-ghost` 同色残影停留后追上（`.is-draining`），只读 props 不改数
│   │   │                               📌 2026-11-16（特效层）：闸门打开时数值回升加 `.is-rising` 与一道 `.res-crest` 一次性上扬
│   │   ├── FxFrameTrace.vue         ← 🆕 [2026-11-16 / 特效层] AppModal 入场的四角描线（scaleX/scaleY 从角点长出后淡去、
│   │   │                               定时器移除，不靠 animationend）。只在闸门打开时由 AppModal 渲染
│   │   ├── fx-frame-trace-timing.ts ← 🆕 上者与 AppModal 共用的时间表（`FX_MODAL_ENTER_MS` 是根 Transition 的显式
│   │   │                               enter 时长，必须不短于子元素 —— design.md §6.0 第 4 条）；独立成 .ts 是因为
│   │   │                               测试经 `*.vue` 垫片 import 看不到具名导出
│   │   ├── ConfirmDialogHost.vue    ← 🆕 [2026-11-14] `lib/confirm-dialog.ts` 的唯一宿主（App.vue 挂一次）。
│   │   │                               按请求 `v-if` + `:key` 挂 AppModal，打开时 Teleport 锚点排在已开弹窗之后，
│   │   │                               所以从别的弹窗里发起也盖在上面；危险确认默认聚焦「取消」
│   │   └── form/ (FormInput / FormSelect / FormStepper —— **只有这三个**；
│   │             早期文档里的 Cascader / KeyValue 从未落地，别照着 import)
│   ├── home/
│   │   ├── HomePage.vue             ← 游戏标题画面；DOM 操作列与 WebGL 背景分层，背景未就绪时保留 CSS 兜底
│   │   │                               📌 2026-11-14：在 `.btn-column` 上事件委托驱动背景联动
│   │   │                               （悬停 / 聚焦主操作 1、其余 0.55、离开 0；点击触发脉冲，不延迟原有点击）
│   │   │                               「扩展管理」常驻，入口与设置页、游戏菜单共用
│   │   │                               📌 2026-11-25（审查 R8，`chore/ui-cleanup-batch`）：快速测试住 `home/DevQuickTestRow.vue`，
│   │   │                               以字面量 `import.meta.env.DEV` 门控异步引入，生产不打包
│   │   │                               📌 2026-11-27：接线 `home/HomeOnboarding.vue`（放在 `.btn-column` 之外，免触发背景脉冲）；
│   │   │                               直达按钮分别打开设置「内容包」/「API 配置」分区与新建存档；手动开合只存在本次会话
│   │   ├── DevQuickTestRow.vue      ← 🆕 [2026-11-25] 首页开发用快速测试行（只在开发构建出现）
│   │   ├── HomeOnboarding.vue       ← 🆕 [2026-11-27] 「开始前的三步」面板：只渲染 `lib/onboarding.ts` 给的模型与文案，
│   │   │                               发 go / open / close / dismiss 事件，由 HomePage 处理。任一数据仍在读取时不渲染；
│   │   │                               必需步满足后自动收起，三步全完成连入口一起隐藏；「不再显示」后不再自动展开，收起入口仍可手动重开
│   │   │                               🔴 布局约束：宽屏卡片底边对齐按钮列、向上生长，`max-height` 由脚本按「按钮列底部 −（横幅下沿与视口顶
│   │   │                               较低者 + 16px）」写内联值（HomePage 经 `topGuard` 传入横幅元素），卡内滚动、标题行 sticky；
│   │   │                               `.home-page` 定高 100dvh 自身滚动，因此 `.home-stage-ui` 必须 `flex-shrink: 0`，否则窄屏内容对半溢出、
│   │   │                               顶部滚不到（`HomeOnboarding.test.ts` 有源码闸门）
│   │   ├── AstralDriftBackdrop.vue  ← [星流首页] 懒加载 / WebGL2 与减动效降级 / 可见性暂停 / 销毁壳
│   │   │                               📌 2026-11-14：`defineExpose({ setEnergy, pulse })` 转发给当前场景，无场景时空操作
│   │   ├── drift/runtime.ts         ← [星流首页] Three.js 场景单文件运行时；工厂 + 主题切换 + 生命周期
│   │   │                               📌 2026-11-14 视觉升级：对外接口新增 `setEnergy(level)` / `pulse()`，
│   │   │                               选项新增 `intro?: 'full' | 'short' | 'none'`（缺省：页面会话内首次完整、之后简版）；
│   │   │                               内含开场时间线（`uIntro`）、共鸣脉冲（`uPulse`）、`ShinePass` 光芒与界面安静区。
│   │   │                               记录与被否决方案见设计文档 §8
│   │   └── *.standalone.html        ← 🔴 8 个**设计原型**，不是生产界面（AstralDrift / AstralDriftHome /
│   │                                   AstralDriftHomeParticles / AstralDriftHomeTuner / AstralDriftV2 /
│   │                                   AstralDriftV2Tuner / MagicCircle / ObsidianAstrolabeV2）。
│   │                                   自包含单页，无人 import、不进打包 —— 改它们对游戏零影响，
│   │                                   反过来「首页看起来不对」也不要去这里找。
│   │                                   星流首页的集成方案在
│   │                                   `docs/planning/2026-08-09-home-astral-drift-integration-design.md`，
│   │                                   **2026-08-20 已实施；D6 当前已落代码但主人保留意见仍待裁定，
│   │                                   专项降级 / 生命周期 / 多宽高比验收仍在 TODO**
│   │                                   📌 2026-11-14：原型已与生产分叉（生产带有设计文档 §8 的全部改动），
│   │                                   不能再当作生产的等价参照
│   ├── settings/                    ← [Q-25] 14 个分区**全部**是一行子组件（2026-11-14 实测 `navItems`：
│   │                                   UIL-01 起 AboutSection 改由首页弹窗承载、移出侧栏；S-01 新增「内容包」排左栏第二）
│   │   ├── SettingsPage.vue         ← 纯壳层（1995 → 约 415 行）：页头 + 主导航 + Agent 子导航
│   │   │                               ≤720px 时主导航与 Agent 子导航改为顶部横向滚动条，内容恢复全宽；
│   │   │                               固定 180px 侧栏会把 390px 视口的设置表单压成逐字换行
│   │   │                               只留 activeSection / activeAgent / selectSection /
│   │   │                               selectAgent / restoreAgent / badgeOf（原 agentModelOf）与
│   │   │                               wb.init()（世界书分区也靠它）
│   │   │                               🔴 进 Agent 分区**恢复** `s.activeAgent`，别置 null：
│   │   │                                  此前主导航每个按钮都无条件清掉它（含「Agent 配置」
│   │   │                                  自己），而进分区必须点那一下 —— 于是持久化的选择
│   │   │                                  永远读不回来，每次都落在空态。重挂载由 `v-if` 保证，
│   │   │                                  不需要拿一次用户点击去换。恢复前先对 AGENT_LIST 验，
│   │   │                                  查不到就退空态（陈旧 id 会让页头渲染成空白）
│   │   │                               🔴 主导航末尾那条「扩展管理」**不是分区**：它 navigate 去
│   │   │                                  扩展管理页，故不进 `navItems`、也没有对应的 `activeSection`
│   │   │                                  值。塞进那张表 = 多一个点了只出现空白右栏的选项
│   │   │                               📌 2026-11-14：Agent 子导航角标改为 `describeAgentBinding` 四态（S-08）；
│   │   │                               换 Agent / 换分区 / 页头返回 / 「扩展管理」前过 `agent/prompt-dirty-guard.ts`（S-15）
│   │   ├── TurnPresetPanel.vue       ← 原卡设置与游戏内共用的助手，lib/turn-presets.ts 管理本机差异与方案
│   │   ├── TurnPresetOptions.vue / TurnPresetNotes.vue / TurnPresetEditor.vue ← 日常设置、历史、权重、附加设定与结构编辑
│   │   ├── TurnArchivePanel.vue      ← 原卡批量备份、预检恢复和只读入口
│   │   ├── agent/                    ← [Q-25] Agent 分区（照 settings/audio/ 的样子）
│   │   │   ├── AgentSection.vue      ← 分区壳：**单根** section.section.centered + 页头，
│   │   │   │                            其余全交给 AgentConfigPanel
│   │   │   ├── AgentConfigPanel.vue  ← ★可复用配置面（收 agentId）：两个草稿 + 三个动作
│   │   │   │                            （保存/恢复默认/存为项目默认）+ 三张卡。别的分区
│   │   │   │                            传不同 agentId 即可复用；**多根**，外框靠宿主 section
│   │   │   │                            🔴 草稿载入必须 watch(..., { immediate: true })：
│   │   │   │                               分区整块是 `v-if`，每次进分区本组件都是
│   │   │   │                               新挂载，普通 watch 不触发 → 文本框空着渲染
│   │   │   │                               → 「保存设置」把空串写进用户提示词
│   │   │   │                               （回归测试 AgentConfigPanel.test.ts 第一条）
│   │   │   │                            📌 2026-11-14：参数卡之后先是 AgentPresetBar（每个 Agent 都有），
│   │   │   │                              再是 PresetManager（预设型）或 AgentPromptCard（其余）。
│   │   │   │                              动作栏：[保存为默认（仅 dev）] [全部恢复默认] [保存提示词（仅非预设型）]。
│   │   │   │                              「全部恢复默认」只有一个意思：清覆写层但**保留 model**，
│   │   │   │                              预设型再把选择键清回跟随默认，然后重载草稿 —— 不再有
│   │   │   │                              「无项目默认就连 model 一起清」那一支。预设型不再有
│   │   │   │                              「保存设置」（它只弹 toast）；非预设型的改名「保存提示词」
│   │   │   │                            📌 2026-11-14（S-15）：两个草稿有「干净基线」，与之不同即在「保存提示词」
│   │   │   │                              左边挂「未保存」，并经 `prompt-dirty-guard.ts` 交给壳层拦导航；
│   │   │   │                              载入 / 保存 / 两种恢复默认之后都重置基线
│   │   │   ├── AgentPresetBar.vue    ← 🆕 2026-11-14「预设」状态条：预设型 Agent 是分组下拉
│   │   │   │                            （默认 / 内容包 / 引擎内置（仅直出）/ 我的预设，默认组只有一项
│   │   │   │                            「默认 · 名称」且存空串）+ 来源角标 + 失效选择提示 + 复制为我的预设 /
│   │   │   │                            导入（scope = 当前生成方式）/ 导出 / 重命名与删除（仅我的预设，删除
│   │   │   │                            要确认）/ 恢复默认；其余 Agent 是只读状态行「默认（内容包|占位内容）」
│   │   │   │                            或「我的自定义（已改 N 处）」，恢复默认 emit `reset-prompt`，由宿主只清
│   │   │   │                            systemPrompt 与上下文模板两项覆写
│   │   │   │                            📌 2026-11-14（S-16）：删掉正在用的预设后选择键回到「跟随默认」，
│   │   │   │                              toast 点名改用的默认预设；删除失败带原因报错
│   │   │   │                            📌 2026-11-17：可见性改调引擎 `presetScopeMatches`（scope 四值：
│   │   │   │                              缺省 / story / direct = 两种直出 / direct_main / direct_cached 各仅一种），
│   │   │   │                              组件里不再自己比 `profileScope`；「复制为我的预设」的副本 scope 取
│   │   │   │                              `copyScopeFor`（单一直出方式的来源保持原样）；导入仍取 `profileScope`
│   │   │   ├── AgentParamsCard.vue   ← API 池 + LLM 旋钮 + 世界书卡（共用 agentCfg/setAgentField）。
│   │   │   │                            📌 2026-11-14：原「LLM 参数」拆成三张卡 ——「采样参数」「上下文」「缓存会话」
│   │   │   │                              （后者仅 `direct_cached`：渠道缓存支持 + 两个重建时机滑块）。来源角标与
│   │   │   │                              参数名同行、说明在输入框下方，用 subgrid 对齐同一行的输入框。
│   │   │   │                              🔴 滑块的范围 / 步长 / 默认值只取引擎 `prompts/direct-context-session.ts` 的
│   │   │   │                              `DIRECT_CACHE_REBUILD_RANGE` / `_DEFAULTS`，组件里不写数字；
│   │   │   │                              回到默认 = **删键**（`directCacheRebuildTurns` / `directCacheGrowthLimit`），不写入默认值
│   │   │   │                            旋钮里除数值五参外还有 **失败重试次数**（`maxRetries`，
│   │   │   │                            2026-08-16）与 **历史层数 / 历史截断字数**
│   │   │   │                            （`historyLayers` / `historySlice`）
│   │   │   │                            🔴 后两格**留空 = 写 `undefined` = 删键**（`v === '' ? undefined`），
│   │   │   │                               编码「让引擎按 Agent 类别决定」；绑成 0 或空串会把那条语义
│   │   │   │                               变成一个真的上限，且不报错。见 stores/agent-settings.ts
│   │   │   │                            每格挂 `已覆写 / 默认` 角标（`isOverridden(field)`）——
│   │   │   │                            两层模型下「这个值从哪来」是用户唯一看得见的线索
│   │   │   ├── AgentUpdateCenter.vue  ← **覆写差异面板**（Agent 分区空态区）+ per-agent「清除覆写」。
│   │   │   │                            🔴 它原本叫「提示词更新中心」，为 `fillMissingAgentSettings`
│   │   │   │                               那个旧缺陷而生；D44 从源头解决后**已重定位**——
│   │   │   │                               现在列的是「覆写层里还有条目的 agent」，一键清回默认层
│   │   │   │                               （保留 model）。别按旧名字去理解它做什么
│   │   │   ├── AgentPromptCard.vue   ← systemPrompt + 上下文模板 + 占位符徽章 + 预览（非 story）
│   │   │   │                            占位符插入改用**模板 ref**，不再全局 querySelectorAll
│   │   │   ├── PresetManager.vue     ← 预设子系统 + 两个弹窗（story）；单根，弹窗在根卡内层
│   │   │                             🆕 2026-10-05：末条启用条目是 assistant 时，查看器出现「预填充
│   │   │                               （前缀续写）」开关 +「填充位置」（content / reasoning_content）
│   │   │                               选择，写预设 `settings.prefill`（判据复用引擎 `findTailAssistantEntry`）；
│   │   │                               另补「编辑预设」入口（此前 preset 级编辑无按钮可达）。
│   │   │                             📌 2026-11-14：选择器、导入/导出/删除与「编辑预设」都搬进
│   │   │                               AgentPresetBar（编辑缩成「重命名」：名称 + 描述）；引擎从不读取的
│   │   │                               采样字段（`temp_openai` 等）与 Main Prompt 编辑框已删，「+ 新建」
│   │   │                               空白预设已删（新预设只能复制或导入）。本组件只管生效预设的内容，
│   │   │                               且对只读预设**写时复制**：先复制成「<原名>（我的修改）」并切换，
│   │   │                               改动落在副本，原预设不动（`persistPreset`）。
│   │   │                             📌 2026-11-17：条目目录按引擎 `presetScopeMatches` 过滤；写时复制的副本
│   │   │                               scope 取 `copyScopeFor`（来源是 direct_main / direct_cached 时保持原样）。
│   │   │                             📌 2026-11-21 更正（上面 2026-11-14「只读一律写时复制」不再成立）：只读预设上**只拨开关**
│   │   │                               （含互斥组单选）不复制，写玩家覆写层 `UiSettings.presetEntryToggles`；改正文 / 增删 / 重排
│   │   │                               仍写时复制，副本带上当前看到的开关。条目按 `settings.extensions.poem.groups` 分组展示
│   │   │                               （共享 `shared/PresetKnobGroup.vue` + `composables/usePresetKnobs.ts`），格式见
│   │   │                               `docs/reference/story_preset_format.md`「互斥组」「玩家开关覆写层」两节。
│   │   │   ├── agent-list.ts         ← 9 个 Agent 的展示元数据 + getDefaultTemplateForAgent
│   │   │   │                            （story 走 PresetManager、image_prompt 走 ImagePromptCard（D53）、
│   │   │   │                              plot_* / memory_summary 走各自分区，故不在这张表里）
│   │   │   │                            （combat 为单一 DM 协议沙盒侧链；`image_prompt` 按 D53 刻意
│   │   │   │                              不入本表，故设置页 Agent 子导航少它一项；
│   │   │   │                              `prose_rewrite` 是正文润色侧链，手动触发）
│   │   │   │                            📌 2026-11-14：上面的「9 个」与「不在这张表里」已过时 —— 表里现含
│   │   │   │                              story / plot_* / memory_summary / 直出两份配置等，只有 image_prompt
│   │   │   │                              刻意不入。子导航分三组：「Agent 模式」（主 DAG，按管线阶段顺序，
│   │   │   │                              含仅 Story v2 的 lore_select）/「直出模式」/「辅助 Agent」。
│   │   │   │                              分组**由 `lib/agent-roster.ts` 推导**（摊平引擎两条管线 + 直出名册），
│   │   │   │                              原 `stage` 字段已删；有活跃存档时本存档会用到的行标「本存档使用」。
│   │   │   │                              漂移闸门：tests/ui/components/settings/agent/agent-list.groups.test.ts
│   │   │   ├── placeholder-catalog.ts← 23 项占位符 + 按 Agent 过滤（DAG 偏序 + 侧链归属）
│   │   │   │                            📌 2026-11-15：上面的计数已过时（不再维护）；新增 `PLUGIN_NOTES` / `PLUGIN_CONTEXT`
│   │   │   │                              （分类「插件」），只给 story 与 direct_main
│   │   │   ├── agent-defaults.ts     ← buildAgentDefaultEntry（纯装配；patch 副作用留调用方）
│   │   │   │                            📌 2026-11-14（S-00）：`model` 恒写 `''` —— 本机池 id 换台机器必然悬空
│   │   │   ├── prompt-dirty-guard.ts ← 🆕 [2026-11-14 / S-15] 提示词草稿「未保存」的**模块级**标志 +
│   │   │   │                            `confirmDiscardPromptEdits()`。纯内存，🔴 别放进 settings 袋子
│   │   │   │                            （会被持久化，刷新后草稿已没了标志还亮着）
│   │   │   └── agent-chrome.css      ← ★跨组件共用：.prompt-editor / .template-preview-panel
│   │   │                                🔴 @keyframes 必须与用它的规则同组件 —— Vue 的 scoped
│   │   │                                   编译器按组件 hash 重命名关键帧，分家动画就停了
│   │   ├── settings-chrome.css      ← [Q-25] ★共用外壳样式**唯一一份**（.section>h3/.section-desc/
│   │   │                               .form-*/.toggle-*/.detail-card）。各分区（含壳层）用
│   │   │                               `<style scoped src>` 引入 —— 一份源码，各自作用域。
│   │   │                               父组件的 scoped 样式只能命中子组件**根节点**，够不到里面
│   │   ├── ApiSection.vue           ← LLM / Embedding / Reranker 源 CRUD + 跨连接 RPM + 生产适配器测试/
│   │   │                               模型分页；协议、超时、上下文、bodyOverrides/bodyOmitPaths 可编辑
│   │   │                               🔴 必须**单根**：弹窗放 <section> 内层，否则父级 `.centered`
│   │   │                                  命不中根节点，本分区在宽屏下摊满整行（真机走查逮到）
│   │   │                               🔴 图像用途已于 2026-09-16 移出通用池，NovelAI 命名连接只在
│   │   │                                  图像生成分区编辑；Agent 选择器及运行时只接受 LLM 源
│   │   ├── WorldBookSection.vue     ← 世界书列表/导入/新建/删除/恢复 + 条目编辑器入口（约 368 行）
│   │   ├── WorldBookEditor.vue      ← 条目编辑器本体（约 909 行，本目录最大的单文件）：
│   │   │                               条目 CRUD + 关键词/插入位置/深度/触发策略 + EJS 正文
│   │   ├── BeautifierSection.vue    ← ✨ 输出美化分区（Phase 10i 三段式：自动管理 / 已启用 /
│   │   │                               可用规则库折叠）。预设规则从 `beautifier-rules.json` 来，
│   │   │                               用户规则完全可控
│   │   ├── beautifier-import.ts     ← 🆕 [2026-11-14 / S-33]「导入规则」文件解析校验（纯函数）；裸数组 = 整体替换，调用方先确认
│   │   ├── ContentPackSection.vue   ← 🆕 [2026-11-14 / S-01] 「内容包」分区：导入 / 升级 / 检查更新 / 卸载 +
│   │   │                               Discord 在线授权，逻辑整体从 DataSection 搬来、行为不变
│   │   │                               📌 2026-11-16：开发期在包卡**下方**多一张 `DevContentSourceCard.vue`（两选项开关
│   │   │                               「本地内容目录 / 内容包」+ 提示行；切换 = 写偏好 + `confirmDialog` + 刷新页面），
│   │   │                               以 `import.meta.env.DEV ? defineAsyncComponent(...) : null` 引入，生产不打包。
│   │   │                               `devContentSource.suppressPack` 为真时标题写「已安装（id + 版本），已被开发内容源
│   │   │                               开关暂停启用」，导入 / 检查更新禁用（卸载按钮跟随激活包，不渲染）。
│   │   │                               🔴 未加密包的世界书与预设已物化进 Dexie，压制后预设显示为「我的预设」，此模式下勿编辑
│   │   ├── pack-uninstall-flow.ts   ← 🆕 [2026-11-14 / S-36] 卸载内容包的确认流程（分区与内容态横幅共用）：
│   │   │                               **永远先确认**；改过包内世界书时 content-store 回 `needs_confirmation` 再问一次
│   │   ├── RuleEditorModal.vue      ← 美化规则编辑弹窗；★预览直接挂 game/BeautifiedNarrative.vue
│   │   │                               —— 与正文**同一条渲染链**，不另写一个「像正文」的预览
│   │   ├── TemplatePreview.vue      ← 上下文模板的分段高亮（text / placeholder），AgentPromptCard 消费
│   │   ├── PackInstallConfirmModal.vue ← [内容分离波 1 T7 / D19] 内容包安装/升级的两阶段确认：
│   │   │                               展示 `planPackInstall` 的计划（逐节 added/updated/removed/
│   │   │                               conflicted + 存档 uid 迁移说明 + 三类处置记录），确认后由
│   │   │                               DataSection 以 `{ confirmConflicts: true }` 重入 `installPack`。
│   │   │                               （📌 2026-11-14：宿主已改为 ContentPackSection）
│   │   │                               纯展示：不碰 store，也不判该不该显示（宿主决定传什么 plan）
│   │   ├── PlotSection.vue / ThemeSection.vue / MessagesSection.vue
│   │   ├── MemorySection.vue        ← 显式 LLM/Embedding 召回模式、Embedding/Reranker 源绑定、
│   │   │                               候选数与最终召回数；绑定失效只显示诊断，不静默换源
│   │   ├── DataSection.vue          ← 导出/导入/存储用量/清除全部（用量改为**本分区**挂载时读）
│   │   │                               [图像 v1] +本存档插画用量与清理。🔴 这一行**刻意不在图像分区**：
│   │   │                               用量是**每存档**的数字，而图像分区是全局设置；且「清理」与
│   │   │                               旁边那些清除动作是同一类事，放一起才找得到
│   │   │                               📌 2026-11-14：内容包卡已搬去「内容包」分区，这里只留一行指路
│   │   ├── DeveloperSection.vue     ← 开发者模式开关 + 诊断能力说明 + 导出隐私警告
│   │   │                               📌 2026-11-16：+「完整运行日志」卡（开关 / 粒度 / 条数 / 导出 / 清空）；
│   │   │                               开关推给引擎日志器的接线在 main.ts（`immediate` watch），不在本组件
│   │   ├── AboutSection.vue         ← 关于内容面板（UIL-01 起由首页「关于」弹窗原位挂载，路径保留供许可署名闸门扫描）
│   │   ├── AudioSection.vue         ← [Audio] 音频分区（壳层 + 5 子组件）
│   │   ├── AssetSection.vue         ← [素材] 素材分区壳层 + 5 子组件（AssetImportStrip /
│   │   │                               AssetRemoteSyncStrip / AssetLibrary / AssetCharacterDrawer /
│   │   │                               AssetDialogs）
│   │   │                               AssetRemoteSyncStrip = [远程素材 v1] 总开关 + 立即同步 +
│   │   │                               上次同步结果行。与 AssetImportStrip 是同一类东西（第三条
│   │   │                               **获取**素材的路径），故沿用 `.io-strip` 外壳与共用 `.toggle-*`。
│   │   │                               🔴 它**不做任何判断** —— 跑不跑、跑出什么、文案怎么写全在
│   │   │                                  asset-store 与 lib/remote-asset-sync.ts
│   │   │                                  （结果行用的就是那边导出的 `formatRemoteSyncCounts`）
│   │   └── image/                   ← [图像 v1] 图像生成分区（壳层 + 3 张卡）
│   │       ├── ImageSection.vue     ← 分区壳。**单根** section.centered（.centered 是 SettingsPage 的
│   │       │                           scoped 规则，只够得到子组件根节点；多根会在宽屏摊满整行，
│   │       │                           ApiSection 真机走查栽过一次）
│   │       │                           🔴 为什么是自己的分区而不是 Agent 分区里的一个类目（D50，
│   │       │                              这条推翻过一次）：Agent 子导航的角标读每 Agent 的 LLM 设置袋，
│   │       │                              「出图」在里面永远没有 model → 永久挂红叉。它本来就不是一个
│   │       │                              agent，是含**两次不同调用**的子系统（LLM 出标签 / NAI 出图）
│   │       ├── ImagePromptCard.vue  ← 第一卡「提示词生成」= 薄壳，内部是 AgentConfigPanel 传
│   │       │                           agentId="image_prompt"
│   │       │                           🔴 **渲染位置 ≠ 存储位置**（D52）：渲染的是 `agents` 袋子里的
│   │       │                              **同一份存储**，不复制到 UiSettings
│   │       │                           🔴 它**不进 agent-list.ts 的 AGENT_LIST**（D53）——同一份配置
│   │       │                              开两个入口，用户就要猜哪个是权威的（先例：combat）
│   │       │                           🔴 [图像 v2 / C3·C6] 给 AgentConfigPanel 传 **`hide-prompt`**
│   │       │                              （该 prop 为此新增），自己画一个**按方言**的编辑器：
│   │       │                              systemPrompt 是方言属性，存 `imageDialectOverrides[id]`，
│   │       │                              占位符显示的是**方言 JSON 的默认形态**（显示叠加后的值，
│   │       │                              用户就再也看不出自己改没改过）。留着那个旧框的下场正是 C6
│   │       │                              点名的静默漂移：两个长得一样的框，一个跟方言走一个不跟
│   │       ├── ImageConnectionCard.vue ← NovelAI 命名连接 CRUD（Key/固定地址）+ ComfyUI 本地地址入口
│   │       ├── ImageRenderCard.vue  ← 第三卡「出图」：后端选择 + 三档开关 + per-provider 参数与限额，
│   │       │                           NovelAI 绑定读独立图像连接，其他 provider 参数仍存 UiSettings
│   │       │                           🔴 三档不是三个光秃秃的单选（D44）：auto 项底下带后果行，
│   │       │                              首次切到 auto 弹一次确认（imageAutoConfirmed 记住）。
│   │       │                              后果行的数字取**当前设置值**，照文案写死会变成一句假话
│   │       │                           🔴 **免费额度是 Opus 专属的**（D43 补丁 2026-08-04）：默认参数满足
│   │       │                              Opus 全部三条，于是这行字曾对**每个**账户都说「免费」——
│   │       │                              按点数付费的账户每张扣约 17 点却被告知不花钱。档位由
│   │       │                              `imageNovelai.tier` 明说，默认 `'unset'`（不猜）；`estimateAnlasCost`
│   │       │                              的 tier 缺省同样是 `'unset'` 而非 `'opus'` —— 忘了传的调用方
│   │       │                              不该白得一个乐观答案
│   │       │                           🔴 免费额度指示只在 consumes-anlas 时报数：anlasPerSample 在免费档内
│   │       │                              也是正数（那是牌价不是这次要付的），照报会显示「免费，约 17 点」；
│   │       │                              输入框清空 → NaN 那一支单独渲染成「算不出来」——把**不知道**
│   │       │                              显示成**免费**是这个指示器最不该犯的错
│   │       │                           🔴 本分区里有**两处**都叫「提示词」：这张卡的画质后缀/全局负向是
│   │       │                              **图本身的提示词**，上一张卡的 systemPrompt 是**教模型怎么转标签**。
│   │       │                              写错框两边都不报错，只是画出来不对
│   │       │                           🔴 [图像 v2] 卡上多两个选择器：**后端**（novelai / comfyui，C1）
│   │       │                              与**方言**（与后端正交，C2；下拉从内容注册表第 7 面读，
│   │       │                              那一面缺席就退化成内置兜底方言 —— 下拉永远不是空的）。
│   │       │                              🔴 注册表**不是响应式的**（模块级 `let`）：computed 里直接读会
│   │       │                              永久缓存空目录，必须落 `ref` + 加载完再刷
│   │       │                           🔴 [C6] 画质后缀 / 全局负向两格绑的不再是平铺字段，而是
│   │       │                              **当前方言的覆盖**：空 = 回落方言 JSON 默认（不是「一个空后缀」）
│   │       │                           🔴 [C9·C16] 切到 ComfyUI 要把 NAI 专属的整块藏掉（端点 / 模型 /
│   │       │                              采样器 / Anlas 卡 / 每消息·每小时上限 —— 本地档那两个上限
│   │       │                              根本不存在），换上 baseUrl + 工作流粘贴框。判据写成
│   │       │                              「等于 comfyui」而不是「不等于 novelai」
│   │       │                           🔴 工作流**空 = 合法**（用内置最小 SDXL 图）；失焦校验只**提前告知
│   │       │                              不拦保存**（躺在里面的是用户从 ComfyUI 导出的整张图）。
│   │       │                              超时输入读不懂（清空/负数）**不写** —— 存成 0 等于每张图
│   │       │                              一发出去就超时
│   │       ├── preset-dialect-form.ts ← [图像 v2 / C15] 「这条预设在当前方言下还有没有可用形象」的纯判定
│   │       │                           🔴 必须与装配层（`composePrompt` 的 `missing-preset` 分支）**给出
│   │       │                              同一个答案**，所以是独立纯函数不是模板里的表达式 —— 两边不一致
│   │       │                              的表现不是报错，是「设置页说好好的，图里那个人就是没出现」
│   │       │                           🔴 `appearance` 用 `hasAppearanceContent` 而**不是** `!== undefined`
│   │       │                              （D62）：编辑器整份写回九个槽，「只填过老标签框」的预设带着一个
│   │       │                              存在但全空的 `appearance`，按存在性判会漏掉最该提示的那一类
│   │       │                           🔴 `dialects.danbooru` **不算数**：C15 明确不做跨方言降级透传
│   │       └── ImagePresetList.vue  ← 第三卡「视觉预设」：角色**初始设定**（属性槽）+ 本档变化
│   │                                   🔴 地点页签已随 D59 删除（地点无法穷举，改由侧链现写）
│   │                                   🔴 D56 两份定义：初始设定全局可编辑；剧情里的变化由出图 AI
│   │                                      **自动**写进**本存档副本**，两个重置口（单角色 / 整档）——
│   │                                      看不见 + 撤不掉的自动写入，正是当初拒绝「一份可变定义」的理由
│   │                                   🔴 D60/D61（v1.3）：**AI 一个字节都写不到基线**。没有基线的
│   │                                      角色，即兴外貌只落会话层 —— 所以本卡必须有「本档临时外貌」
│   │                                      那一节，否则那些角色**整个隐形**（上表按预设行渲染），
│   │                                      也没有单角色重置可按。「存为初始设定」是从即兴到用户拥有的
│   │                                      唯一路径，且**由人按下**
│   │                                   🔴 编辑器里九个槽**各有输入框且留空即空值**（D58）：
│   │                                      只写非空槽会让「清空某个槽」永远做不到
│   │                                   🔴 [图像 v2 / C15] 散文方言下「只有标签形式」的老预设会被装配层
│   │                                      **静默跳过**，所以每行要挂角标（判定在 preset-dialect-form.ts，
│   │                                      本组件只渲染）。跳过是静默的，正是要补这个角标的理由
│   │                                   🔴 名字被占用时如实报 store 的 name-taken，**别自动编号**：
│   │                                      预设是**按名字**被出图链路查中的，编过号的名字永远查不中
│   │                                   🔴 pinnedSeed 的说明必须照实说「同一 seed 只让构图更接近，
│   │                                      **不保证同一张脸**」—— 写成「锁定长相」是守不住的承诺
│   ├── create/                      ← 捏人页（角色创建向导）
│   │   ├── CreatePage.vue           ← 页壳：8 个 `defineAsyncComponent` 步骤 + 进度条 + 页脚，
│   │   │                               `store.currentStep` 决定渲染哪一步（与 App.vue 同一种
│   │   │                               「computed 选组件」形状，同样没有 router）。
│   │   │                               切步骤在 `<Transition>` 的 after-leave 复位滚动（2026-11-16）
│   │   ├── CreateReadiness.vue      ← 🆕 [2026-11-16] 准入页（启程前的准备）的模板与样式：
│   │   │                               ①生成模式三张卡（空默认、无推荐）+ 计费说明收进 details
│   │   │                               → ②本机配置检查（`lib/journey-readiness.ts`，未选模式时首条
│   │   │                               即「尚未选择生成模式」）→ 操作行（置灰时写出原因，API 设置
│   │   │                               入口不重复）。状态仍由 CreatePage 持有
│   │   │                               📌 2026-11-25：Agent 与直出（缓存优化）两张卡置灰、标「暂未开放」、不可点，
│   │   │                               当前只主推直出（无缓存优化）（只锁新建入口，已有存档照常玩）。锁定表 `lib/create-options.ts` 的
│   │   │                               `LOCKED_GENERATION_MODES` 是唯一出处；CreatePage 把旧草稿里残留的锁定模式清空
│   │   ├── CreateSteps.vue          ← 从 lib/create-options.ts 读取 JOURNEY_STEPS / LEGACY_STEPS。保存步骤 ID，不以显示顺序代替
│   │   ├── CreateStepPortrait.vue   ← 主角立绘可跳过。usePortraitApi 管本机连接，usePortraitPrompts 管命名提示词
│   │   │                               lib/portrait-draft.ts 保存本次临时输入，portrait-generation.ts 与 portrait-openai.ts 发起请求
│   │   │                               采用后仅用 playerPortraitKey 关联本机素材，不把密钥或图片写入楼层
│   │   ├── CreateStepDifficulty.vue      ← ① 难度
│   │   ├── CreateStepBasic.vue           ← ② 基础信息（姓名/性别/种族/血脉…）；📌 2026-11-20 等级输入上限
│   │   │                                    改为 `MAX_START_LEVEL`（原 25），下方提示「初始等级最高 Lv.10」
│   │   ├── CreateStepDestinyCore.vue     ← ③ 命定核心（★工坊项目粒度的启用在**这一步**，
│   │   │                                    复用 shared/WorkshopEnableList.vue）
│   │   ├── CreateStepCharacters.vue      ← ④ 角色启用：按**世界书条目 uid** 勾选
│   │   │                                    （`store.enabledCharacterEntryUids`），
│   │   │                                    与③的工坊项目粒度是两回事，别混
│   │   ├── CreateStepSelections.vue      ← ⑤ 装备/技能/道具选择
│   │   ├── CreateStepBackground.vue      ← ⑥ 背景故事
│   │   ├── CreateStepPlot.vue            ← ⑦ 剧情规划
│   │   ├── ../settings/TurnPresetPanel.vue ← ⑧ 原卡调整预设。切步时只保存当前内容源的差异，
│   │   │                                    建档时写入新档偏好，未修改则跟随默认。准备页仍编辑本机默认。
│   │   ├── CreateStepConfirm.vue         ← 确认提交（含素材/画像收尾）；📌 2026-11-20 末尾挂 OpeningPromptEditor
│   │   ├── OpeningPromptEditor.vue       ← 🆕 [2026-11-20] 开局提示词预览与编辑：显示 `store.openingPromptText`，
│   │   │                                    输入即 `setOpeningPromptText`，「恢复默认」先 `confirmDialog`（没改过时禁用），
│   │   │                                    `openingPromptStale` 时提示可恢复默认；`isCreating` 期间只读。
│   │   │                                    这段文本原样作为新存档的第一条用户消息
│   │   ├── AttributeEditor.vue / PointsBar.vue   ← 五维分配与点数条（点数余额的展示层）；2026-11-16 起基础列可直接键入（`editable` + `set` 事件），第 2 步另有平均 / 随机 / 重置三个快捷按钮，逻辑在 `create-store` 的 `setBasePoint` 等四个动作
│   │   ├── QualityFilter.vue / CategoryTabs.vue / CategorySelectionLayout.vue
│   │   │                                 ← 品质筛选 + 类目页签 + 「左类目 / 右列表」通用版式
│   │   ├── SelectableCard.vue / SelectedPanel.vue ← 可选卡片 + 已选面板（选择步骤的两半）
│   │   ├── BackgroundList.vue / CustomItemForm.vue / PlotOutlinePreview.vue
│   │   │                                 ← 背景列表 / 自定义条目录入 / 大纲预览
│   │   │                                   （📌 2026-11-20：CustomItemForm 有「保存到我的自定义库」勾选；
│   │   │                                   库内卡片在 SelectableCard 上可删除）
│   │   ├── PresetModal.vue          ← 捏人预设弹窗（📌 2026-11-20：+重命名 / 仅载入主角；详情显示年龄与生日）
│   │   ├── CreateFooter.vue         ← 上一步/下一步/校验提示（各步共用，别在步骤里各画一套）
│   │       测试位于 tests/ui/components/create/ ← AttributeEditor / PointsBar / SelectableCard / CreateSteps /
│   │                                   CreateStepDestinyCore / CreateStepConfirm.assets
│   ├── game/
│   │   ├── TurnDialogs.vue / TurnComposer.vue / TurnBranches.vue ← 复用游戏页与通用弹窗，提供建档、行动、草稿与分支操作
│   │   │   lib/use-turn-controls.ts 连接菜单、输入和弹窗。lib/use-turn-game.ts 负责读写、取消与草稿恢复
│   │   │   lib/turn-chat.ts 和 lib/turn-overview.ts 从当前分支提取聊天、场景与角色显示字段
│   │   ├── TurnNarrative.vue / TurnArchiveReader.vue / TurnSaveRemoval.vue ← 正文面板、只读分支和备份核对后删除
│   │   │   lib/turn-rules.ts 读取本机或包内原卡，lib/turn-preset-source.ts 校验当前包和授权
│   │   ├── TurnChoices.vue / TurnJournal.vue ← 通用行动选项、按分支管理讨论和总结
│   │   ├── TurnActions.vue / TurnInspector.vue  ← 资产、角色管理、战斗入口与楼层记录
│   │   │   lib/use-floor-surface.ts 为原面板、图库、插件和回合记录提供同一个 FloorUI
│   │   ├── TurnReplay.vue           ← 单独的离线样本回放页
│   │   ├── GamePage.vue             ← 共用游戏页，宽屏三栏，窄屏用故事、场景、状态、工具切换同一组组件
│   │   │                               原卡用 TurnDialogs 连接工具栏和存档窗口。以下 activeModal 仅针对原有引擎调用
│   │   │                               `game.activeModal` 是**单选位**，十个取值：items / characters /
│   │   │                               quests / plot / memory / snapshots / gallery / workshop / map /
│   │   │                               debug（最后一个还要 `s.developerMode`）
│   │   │                               📌 2026-11-13：新增第十一个取值 `calendar`（日历 v1），
│   │   │                                  侧栏工具相应多一项；场景栏日期行也打开它
│   │   │                               📌 2026-11-21：新增取值 `preset`（游戏内「预设」抽屉 `game/PresetDrawer.vue`，
│   │   │                                  焦点 / Esc 走 `ownModalFocus`），侧栏工具相应多一项「预设」
│   │   │                               📌 2026-11-22：新增取值 `variables`（变量修改器 `game/StateEditorPanel.vue`），
│   │   │                                  侧栏工具相应多一项「变量」（常驻，不需要开发者模式）；
│   │   │                                  更新块的「在变量修改器中打开此路径」经 `game.openStateEditorAt(path)` 打开它
│   │   │                               🔴 不占这个位的两类东西别顺手塞进来：迷你播放器是**浮动卡片**
│   │   │                                  （§6.2，必须先于 showModal 拦下），CharacterViewerModal 是
│   │   │                                  **场景栏自己的一层**
│   │   ├── GameMenu.vue             ← 游戏页**唯一**的「离开当前叙事」入口（2026-09-13）：顶栏只留一颗
│   │   │                               入口按钮（点它或按 `Esc`），五项 = 设置 / 扩展 / 存档管理 /
│   │   │                               返回首页 / 帮助说明；侧栏那颗重复的「设置」工具项已随之删除。
│   │   │                               📌 第二版（同日）：**「全屏」项退役**（它只翻一个全应用零读点的
│   │   │                                  布局布尔值），空出的菜单项换成从侧栏搬来的「扩展」；
│   │   │                                  store 侧 `fullscreenStatus` / `toggleFullscreen` 一并删除
│   │   │                               两级面板（主菜单 / 帮助说明）用一个 `panel` 状态机 + `watch(open)`
│   │   │                               归位，**不按 `open` 重挂组件**
│   │   │                               「存档管理」在游戏页内打开 shared/SaveManager.vue。原卡由会话提供列表与操作，
│   │   │                                  切换活动存档时不重挂 GamePage，也不调用旧库的 loadSaves
│   │   │                               🔴 帮助说明里的键位与交互**逐条对着代码写**（改键位时两处一起改）
│   │   ├── MapPanel.vue / TopBar.vue / SideToolbar.vue / ScenePanel.vue / ChatFlow.vue / InputBar.vue
│   │   ├── SceneAssetList.vue / SceneAssetIndex.vue ← 「世界」旁的资产页签，按当前楼层展示、搜索和筛选主角资产
│   │   ├── SceneAssetDetail.vue / SceneAssetEditor.vue ← 查看和编辑主资产、内部资产
│   │   │                               lib/turn-overview.ts 提取可显示字段，lib/scene-asset-edit.ts 通过楼层编辑写入改动
│   │   │                               [游戏菜单 2026-09-13] TopBar 只剩存档名 + 轮数 + 那颗入口按钮
│   │   │                               （只 `emit('openMenu')`，**不 import ui-store** —— 有 `?raw`
│   │   │                                  源码断言钉着）；SideToolbar 10 项工具（debug 仍要开发者模式），
│   │   │                               📌 2026-11-21 实测 SideToolbar 定义 12 项工具（含 calendar / preset / audio / debug，debug 仍要开发者模式）
│   │   │                               设置/退出/扩展不再各占一个入口（设置与扩展都收进菜单）
│   │   │                               [地图 v1] MapPanel 加页签「标记地图 / 势力地图」：两个都靠
│   │   │                               `v-show` 切（标记页签用 v-if 会拆掉 OSD 的挂载容器 ——
│   │   │                               切一次地图就白），势力页签额外一次性 `v-if` 懒挂载
│   │   │                               🔴 顺手修了 `schedulePersist` —— 它此前是**空壳**（定时器
│   │   │                                  回调里什么都不做），标记工作台改的名字/颜色关掉就没了。
│   │   │                                  现在按基线 diff 走 `setMapMarker`/`removeMapMarker`
│   │   │                                  （P1-09 命名写入口 + try/catch），挂载灌入预设**不算改动**
│   │   │                                  （否则预设被复制进存档，此后内容包更新永远不生效）
│   │   │                               📌 2026-11-30 更正（`fix/detach-persist-writes`）：上面那句「走 setMapMarker/removeMapMarker」
│   │   │                                  一直没真正落库 —— 它们把整份响应式 `game.saveProfile` 交给 Dexie，抛 `DataCloneError`
│   │   │                                  被 catch 吞掉。两者已删，改为有改动时一次 `persistMapMarkers(saveId, markers)`
│   │   │                                  （锁内重读、只覆盖 `worldFlags.mapMarkers`）；`useMapMarkers.setMarkers` 入口深拷贝，
│   │   │                                  存档无标记时编辑不再改到内容注册表
│   │   ├── MapPoliticalTab.vue      ← [地图 v1 / §9] 势力地图页签（自包含渲染栈，裁定 §12-12：
│   │   │                               **不做 OSD 叠加集成**）。着色 canvas（底图**合成在这张画布
│   │   │                               里**，不留独立 `<img>` 层 —— 被拉伸的图片层在深缩放下会丢光栅块）
│   │   │                               + 高亮 canvas +
│   │   │                               SVG 边界 + 指针交互 + 信息卡 + 路线预览（via/avoid 实时重算）
│   │   │                               四档着色（**自动**/势力/中层/地块，会话内 ref **不落任何存储**，
│   │   │                               默认自动）：自动档按 `view.s / view.min` 定粒度（CK3 口径）——
│   │   │                               < 1.5 势力、< 4.5 中层、≥ 4.5 地块，判定在纯函数
│   │   │                               `resolveEffectiveTintMode`，**渲染面一律读实档不读选档**
│   │   │                               （watch 也是，否则自动档跨阈值时颜色不跟着走）。
│   │   │                               进中层的阈值**就是**标签起显阈值本身（引用同一个常量，
│   │   │                               差一点点就会出现「变了色却没有名字」的一小段区间）。
│   │   │                               刻意**不做迟滞**：同一缩放显示什么不该取决于你是放大还是缩小过来的。
│   │   │                               自动档按钮带出实档（自动·势力/中层/地块）—— 否则玩家不明白
│   │   │                               「我什么都没点，颜色怎么变了」；测试按 `data-mode` 选按钮，
│   │   │                               别按文字（「自动·势力」含「势力」，包含匹配会点错按钮还照样绿）
│   │   │                               换档**重烘**那张离屏底片，绝不为三档各缓存一份 35MB；
│   │   │                               势力档直接复用舞台烘好的缓冲 = 逐像素不变。中层/地块档
│   │   │                               额外画名字标签，**粒度跟着着色粒度走**（地块档标
│   │   │                               地块名约 310 个；中层档标**中层名**、一个域一个约 45 个，
│   │   │                               落点取锚地块形心、缺锚才按 areaPx 加权平均 —— 等权会被
│   │   │                               碎块拽出主体；无成员地块的空壳中层不出标签）；
│   │   │                               低于 `min × 1.5` 整组不画
│   │   │                               🔴 **freeze-and-settle（性能契约，2026-08-12 真机剖析后重做）**：
│   │   │                                  缩放最坏帧曾达 250ms，两个元凶各自都够呛 ——
│   │   │                                  ①`.pv-*` 的 `vector-effect: non-scaling-stroke`（线宽按屏幕算 →
│   │   │                                  「拉大旧栅格」就是错的 → 每格滚轮整张 SVG 重栅格化，实测 204ms）；
│   │   │                                  ②每格改一次反缩放变量 → 310 个带描边中文标签逐帧重排+重刻字形（234ms）。
│   │   │                                  规矩：**`view` 只准喂 `.pol-world` 的 transform**（纯 GPU 变换），
│   │   │                                  一切按分辨率算的量（分档 / 标签可见性 / 标签与棋子位置 /
│   │   │                                  线宽变量 `--pol-stroke-k` / 途经点半径）一律读**防抖 150ms 后的**
│   │   │                                  `settledView`。`.pv-*` 上**禁止**再加 non-scaling-stroke
│   │   │                                  （加回来不报错，只是又开始卡）
│   │   │                               🔴 **标签与棋子住在 `.pol-world` 外的屏幕层 `.pol-screen`**：
│   │   │                                  Chromium 对巨大合成层的栅格化倍率有上限，超过后是把旧栅格拉大 ——
│   │   │                                  住在被 scale() 的层里的文字/头像**必糊，且字号技巧一个都救不了**。
│   │   │                                  屏幕层里字号就是朴素 12px/15px（**别再加 `var(--pol-*-k)`**）。
│   │   │                                  位置按**实时视图逐帧**投影 + 按视口裁剪
│   │   │                                  （`projectLabelsToScreen`，深缩放只留看得见的 ~35 个），
│   │   │                                  每个节点**只写 `transform: translate()`**、字号恒为 12/15px
│   │   │                                  → 大小不变是结构保证，位置逐帧精确跟随
│   │   │                                  🔴 **容器补偿 scale 这条路已废弃、禁止再用**：曾给屏幕层套
│   │   │                                  `scale(f)` 把停稳坐标映射到实时视图，用户直接看见
│   │   │                                  **字在缩放中变大变小、停手 150ms 后啪地跳回去**。
│   │   │                                  文字经过任何 scale 视觉大小就必然变，补偿救不了
│   │   │                               玩家不再涂色高亮，改画一枚棋子 `.pol-pin`（形心落点 +
│   │   │                               `useAssetImage` 头像链、无素材退首字；`transform-origin:
│   │   │                               bottom center` + `translate(-50%,-100%) scale(k)` 三件套
│   │   │                               让**针尖恒指着形心**，少一行就会随缩放滑走）。路线除涂色
│   │   │                               外再画一条折线（顺序）+ 途经点圆点，**只标真的落在
│   │   │                               `tilePath` 上的 via** —— via 是软约束，照原样画会在没经过
│   │   │                               的地块上撒谎
│   │   │                               🔴 「出发」只 `game.fillInput(...)` **不自动发送**（§8.2）：
│   │   │                                  与 ChatFlow 点行动选项同一条缝，**不开第二条写路径**
│   │   │                               🔴 唯一的写是「设为当前位置」→ `game.setPlayerLocation(地块名)`，
│   │   │                                  那条 action 只提交**一条** `set_location`；地块投影归
│   │   │                                  `applySetLocation` 的 `syncMapLocation` 钩子（位置路径先
│   │   │                                  落库、再投影，顺序是契约）。**本组件与那条 action 都不碰**
│   │   │                                  `worldFlags.map` —— 顺手补 `lastTileId` 写的是一份没有
│   │   │                                  patch 背书的派生态，换包自愈/快照回退都会与它打架且不报错。
│   │   │                                  天堑不可落位（findPath 把它剔出邻接图，落过去就哪都去不了）
│   │   │                               [图像 v1] ChatFlow 右键菜单加「为这一段配图」：回退只在**最新一条**
│   │   │                               消息上 —— assistant「回退本轮」/ user「回退到这条输入」（正文没
│   │   │                               生成时右键自己的输入撤回重发），配图**哪条都行**（story 被教了克制使用）
│   │   │                               🔴 `off` 档下这一项**不出现** —— 功能整个关掉了、右键里却还留着
│   │   │                                  一个能开始花钱的入口，是「关掉了但没完全关掉」那类最招人烦的 bug
│   │   │                               锚点是 anchorKind:'message-end'，不做选中文本锚定（原文一改就丢）
│   │   │                               📌 2026-11-14（GAME-04/06/07/10/15/22）：右键**不再是唯一入口** ——
│   │   │                               最新一回合的最后一条消息下有可见操作条（正文：重新生成 / 回退 /
│   │   │                               润色 / 配图 / 复制；只有输入：回退到这条输入），右键保留为快捷方式；
│   │   │                               回退与重新生成先 `confirmDialog`，开场回合不给并写明原因；消息不再挂原生 title。
│   │   │                               润色前的原文存 `ChatMessage.preRewriteContent`（只留第一次的），
│   │   │                               「还原润色前」换回并删字段；`game.isRewriting` 期间不能再润色、不能发送。
│   │   │                               failed 的 assistant 正文折成「已废弃的尝试（N）」；内存回合记录没了时
│   │   │                               按 `lib/turn-recovery.ts` 画「上一回合未完成」横幅（GAME-09）
│   │   │                               MapPanel 的编辑表单改走 `useMarkerDraft`（MAP-01）；MapPoliticalTab 加地名搜索
│   │   │                               （MAP-03），「设为当前位置」先确认「旧 → 新」（MAP-02）；
│   │   │                               InputBar 回车忽略 `isComposing` / keyCode 229（GAME-11）
│   │   ├── StatusHUD.vue / StatusOverview.vue / ItemsPanel.vue / CharacterListPanel.vue
│   │   ├── WanxiangScenery.vue / WanxiangEmblem.vue ← 「动态」主题侧景与纹章，场景由 composables/useWanxiang.ts 提供
│   │   ├── CharacterViewerModal.vue ← 非玩家角色的**通栏档案**（左画像 + 右信息面 6 页签：
│   │   │                               档案/状态/装备/技能/背包/相册）。入口是场景栏「在场」那一行
│   │   │                               📌 2026-11-14（CHR-01）：不再是唯一入口 —— 角色列表弹窗
│   │   │                               （CharacterListPanel）也能打开它，不在场的 NPC 也看得到编年史与相册；
│   │   │                               该列表改为 listbox + roving tabindex，选中项按名字保持（CHR-02）
│   │   │                               🔴 分工按**角色归属**不按内容：StatusOverview 是**玩家自己的**面，
│   │   │                                  本弹窗是**别人的**面。字段重叠但变更理由不同，不共用组件
│   │   │                               🔴 画像位只认 `立绘bg → 立绘`，**刻意不复用**共享的两条链 ——
│   │   │                                  那两条都以 `头像` 收尾，而一整栏高的位置上，一张 1:1 证件照
│   │   │                                  拉满看起来像 bug；这一位宁可空着走首字母兜底
│   │   │                               🔴 收的是**名字**不是角色对象：每次从 store 回查（M4 起名字唯一），
│   │   │                                  否则提交换掉整份 characters 后弹窗停在提交前的数值
│   │   │                               🔴 不占 `game.activeModal`（那是页面级弹窗的单选位），
│   │   │                                  它是场景栏自己的一层
│   │   │                               🔴 `.viewer-body` 的 `min-height: 0` 不是洁癖: 少了它窄屏那一档
│   │   │                                  （竖向叠栏）内部滚动作废，弹窗底部内容被切掉且滚不到
│   │   │                                  （jsdom 测不到，靠 `?raw` 源码断言钉住）
│   │   │                               🔴 两栏**都不设 background**：铺一层不透明底会盖掉主题给
│   │   │                                  `.modal-content` 的处理（indigo 的 frosted+blur、sakura 的
│   │   │                                  漆器底纹）。画像栏的底由画框自己给；先例是 `.char-panel`
│   │   │                                  （crimson 在那个前提上做了 `:has()` 液态玻璃）
│   │   │                               🔴 `.viewer-scroll` 要 `tabindex="0"`：它是弹窗唯一的滚动容器，
│   │   │                                  而某些页签下里面一个可聚焦元素都没有 —— 那时长背景故事
│   │   │                                  **只有鼠标读得到**
│   │   │                               🔴 状态效果的时长/层数一律 `== null` 判空: 存量行整键缺
│   │   │                                  `remainingTime` / `stacks`，严格判 `null` 会把
│   │   │                                  **「undefined小时」**印到界面上
│   │   ├── character-viewer.ts       ← 上者的展示层判定（纯函数，不 mount 可测）：副标题分段 /
│   │   │                               好感度视图 / 档案四行 / 登神三轨 / 装备背包分家 / 相册分组
│   │   │                               🔴 层级名由 `tier` 反查 TIER_CONFIGS，`tierName` 只当兜底 ——
│   │   │                                  两者会不一致（真机上一位 T5 贤者自称「普通」）
│   │   │                               🔴 登神三字段自 Phase 9 是数组，存量存档可能仍是 Record：
│   │   │                                  统一先摊平，不摊的表现不是少一行而是白屏；**裸字符串条目
│   │   │                                  要收下**（AI 写得出 `elements: ['空间']`，丢掉就是
│   │   │                                  「明明有两个要素却显示 0/3」）
│   │   │                               🔴 `identity`/`occupation`/`personality`/`appearance`/`outfit`
│   │   │                                  **一律先过收敛器**（`joinLoose`/`textLoose`）：它们经
│   │   │                                  `update_character` 的裸 `Object.assign` 落库、零校验，
│   │   │                                  `??` 兜不住一个字符串 —— `.join`/`.trim` 会从 mount 里抛穿，
│   │   │                                  整个弹窗打不开
│   │   │                               🔴 相册**一个 (类型,变体) 只出一格**：格子按行 id 做 key、图按
│   │   │                                  三元组解析，而索引对同一个位只认一个胜出行。不去重就是
│   │   │                                  两格标题与图都一样、界面上无从区分
│   │   ├── portrait-messages.ts     ← [Q-25] 画像导入路径的文案层（纯函数，零副作用，不 mount 可测）
│   │   ├── PresetDrawer.vue         ← 🆕 [2026-11-21] 游戏内「预设」抽屉（`activeModal === 'preset'`）：生效预设名 + 来源、
│   │   │                               生效总览、各互斥组、全部条目（默认折叠）、「恢复出厂开关」；profile 按存档生成方式取。
│   │   │                               生成中不锁开关（管线回合开始才读，下一回合生效）；去设置先过 `confirmLeaveGame`
│   │   ├── StateEditorPanel.vue     ← 🆕 [状态树协议 T11 / 2026-11-22] 变量修改器（`activeModal === 'variables'`）：
│   │   │                               左栏可折叠状态树 + 按名字 / 路径搜索，右栏选中节点的编辑表单；
│   │   │                               编辑 → op → 试算「将要发生的变更」→ 确认 → `stateEdit.commitStateEdit`（整批原子）。
│   │   │                               树每次打开从库里新读（`stateEdit.readStateEditorSnapshot` + `buildStateTree` 全部全量）。
│   │   │                               判定全在纯函数 `state-editor-view.ts`（只读键、控件、草稿 → op、锁定原因）。
│   │   │                               🔴 `_` 只读键与时间不可编辑；生成中 / 润色中 / 战斗中整面只读；
│   │   │                                  第一期不能穿戴 / 卸下装备、不改新闻、人物不可改名；手改不告知模型
│   │   │                               📌 2026-11-25（审查 R6，`refactor/state-editor-split`）：拆成壳 + `game/state-editor/` 下的 `StateEditorTree`（树导航）、
│   │   │                               `StateEditorFieldForm`（字段表单，多根）、`StateEditorPreview`（预览确认），共用静态类在 `state-editor-shared.css`；
│   │   │                               状态编辑接口改由 `stores/state-edit-store.ts`（`stateEdit.*`）提供，不再在 `game.*` 上
│   │   ├── state-editor/            ← 🆕 [2026-11-25] StateEditorPanel 的子组件：StateEditorTree / StateEditorFieldForm /
│   │   │                               StateEditorPreview + `state-editor-shared.css`
│   │   ├── StateUpdateBlock.vue     ← 🆕 [状态树协议 T13 / 2026-11-22] 每楼「本楼状态更新」块（原生 `<details>`，默认收起），
│   │   │                               ChatFlow 挂在已接纳正文消息下方，读 `ChatMessage.stateUpdates`；
│   │   │                               显示时机同行动选项（逐节演出放完才出现）。判定在纯函数 `state-update-view.ts`
│   │   │                               （显不显示、最新一楼、行视图、编辑输入解析、跳转落点）。
│   │   │                               只有最新一楼可改（改值 / 撤销 / 重新应用 / 新增），经 `stateEdit.planStateUpdateRevision` →
│   │   │                               `stateEdit.commitStateUpdateRevision`（📌 2026-11-25 审查 R6：原在 `game.*`）；现值与记录不符先提示冲突。更早楼层只读、可跳到修改器。
│   │   │                               🔴 全程文本插值，不走 `v-html`；legacy 楼层没有记录，不显示
│   │   ├── CalendarPanel.vue        ← 🆕 [日历 v1 / 2026-11-13] 按存档的本地日历（`activeModal === 'calendar'`）：
│   │   │                               月视图（固定 30 格）/ 当日详情 / 未来 30 天 / 条目增删改 / 显示选择 / 模式切换。
│   │   │                               来源与视图计算全在 `@engine/calendar/*`，措辞与草稿转换在 `calendar-panel.ts`，
│   │   │                               读写经 `stores/calendar-store.ts`（真源 Dexie `saveCalendars`）。
│   │   │                               🔴 日历不进任何提示词；沉浸模式下节庆与生日**不计算**，
│   │   │                                  连「显示选择」入口都不渲染（界面本身不该透露它们存在）
│   │   │                               🔴 不展示世界书条目正文，只用 `keyDates` 上的名称与 `summary`
│   │   │                               🔴 store 的 `calendar` 在读到本存档那一行之前是 `null`，面板据此显示读取中 / 失败态。
│   │   │                                  别拿默认行顶替：默认是普通模式，沉浸模式的存档会在加载中露出节庆与生日
│   │   ├── QuestsPanel.vue / PlotPanel.vue / MemoryPanel.vue / SnapshotPanel.vue / MiniPlayer.vue
│   │   │                               🔴 SnapshotPanel 自**快照拆表 v22**（2026-08-17）起只读
│   │   │                                  `SnapshotMeta.preview`（玩家台词 / 游戏时间），**不再拉整份
│   │   │                                  快照体** —— 列表渲染碰 body 会把拆表白拆
│   │   │                               📌 2026-11-14（SNP-01）：每行的玩家输入与正文首句由
│   │   │                               `snapshot-turn-context.ts` 从**已载入的 messages** 里找（turn 对齐 +
│   │   │                               `timestamp <= createdAt`），同样不读快照体；生成中「恢复到此」禁用
│   │   ├── TurnRecoveryPanel.vue    ← 🆕 [2026-11-14 / GAME-05·09·16] 回合没完成时的说明 + 两条出路：
│   │   │                               「再次尝试」（不回退）/「回退并重试」；宿主是 TurnActivityLedger 与
│   │   │                               ChatFlow 的未完成横幅，失败措辞只取 `lib/turn-failure.ts`
│   │   ├── snapshot-turn-context.ts ← 🆕 上面 SNP-01 那段的纯函数
│   │   ├── PlotThreadsPanel.vue     ← 🆕 [主线细化 ADR-35 / 2026-09-09] 事件线面板（挂在 PlotPanel 内、
│   │   │                               有节点才渲染）：按主线锚分组节点卡 + 轻量方向连线（`A → B` 按钮）。
│   │   │                               🔴 防剧透三件套全在 `plot-thread-view.ts`：蒙版判定（reveal + peek，
│   │   │                                  剧透模式只**允许** peek 不直接解除）、组名整组蒙版、边任一端隐藏
│   │   │                                  整条遮蔽；**引用行（埋向/回收）同样过滤可见端点** —— 组件测试
│   │   │                                  抓过一处「已揭示节点详情引用隐藏节点名」的真实泄漏
│   │   │                               🔴 只从 `game.saveProfile.worldFlags.plotThreads` 派生只读视图，
│   │   │                                  不建第二份持久 store；motive 仅剧透模式显式展开可见
│   │   ├── plot-thread-view.ts      ← 上者的展示层判定（纯函数，不 mount 可测）：分组/蒙版/边遮蔽/
│   │   │                               状态中文标签（引用引擎集中映射，UI 不内联第二份）
│   │   │                               📌 2026-11-14（PLT-01）：+章节蒙版 `isChapterMasked` / `chapterPeekKey` /
│   │   │                               `maskedChapterLabel`、`isOutlineEventMasked`，PlotPanel 与时间线共用。
│   │   │                               🔴 总纲 `PlotOutline.summary` **刻意不打码**（types.ts 声明它是防剧透可见层）
│   │   ├── BeautifiedNarrative.vue  ← [工坊正则] 正文渲染入口：`compileBeautifierSegments` 分段 +
│   │   │                               `splitSceneImageSegments` 切插画锚点，再分派给
│   │   │                               BeautifierFrame（美化段）与 SceneImageSegment（插画格）。
│   │   │                               ★设置页的 RuleEditorModal 预览也挂它 —— 编辑器与正文同一条链
│   │   │                               📌 2026-11-16（特效层）：闸门打开且需要动效的段落改交 NarrativeParagraph，
│   │   │                               其余照旧渲染裸 `<p>`
│   │   │                               📌 2026-11-19：`actionPanels` prop 已删，`<action_info>` 面板拆分**常开**（Agent 与
│   │   │                               直出都生效，`lib/action-panel.ts` 的 `splitActionInfo` + ActionPanel 渲染，流式裁半截
│   │   │                               残标签）。唯一例外：定稿消息、美化生效且有启用的 maintext 规则能整块匹配正文里的闭合面板
│   │   │                               （`rulesClaimActionInfo`）时让位给规则、不拆。内置对话卡片的原生分支改交
│   │   │                               DialogueCard；本文件与 ChatFlow 里的旧 `.dialogue-*` / `.action-panel` 样式已删。
│   │   │                               特效层把面板当非段落块（once 档整块浮现）
│   │   │                               📌 2026-11-23：面板不再叠 `fx-ink-block`，改传 `entrance`（once 档生效时）播样式自己的入场；
│   │   │                               `|行动者|` 面板不再分流给 CombatBeatCard（已删），一律 ActionPanel
│   │   ├── ActionPanel.vue          ← 🆕 [2026-11-19] 行动面板渲染：每分节一个原生 `<details>`（默认收起，
│   │   │                               `defaultOpen` 初始展开），标题条右侧 ≤3 个关键格 chip，展开体两列等宽网格；
│   │   │                               色相取 `--theme-hue-*`。收 `raw` 或已解析的 `panel`，空面板不渲染。
│   │   │                               🔴 全程文本插值、不走 v-html（面板是模型原文）
│   │   │                               📌 2026-11-23（未真机验证）：上面「每分节一个 `<details>` + ≤3 chip + 两列网格」已作废，
│   │   │                               改为**每个面板一个** `<details>`：`<summary>` 画当前样式（`useActionPanelStyle`，五选一）的
│   │   │                               收起视图，展开体是共用算式区 `action-panel/ActionPanelCalc.vue`；右上角齿轮
│   │   │                               `ActionPanelStyleMenu` 是 details 的兄弟（点它不开合）。数据走 `buildActionView`。
│   │   │                               新 prop `entrance`（只在 setup 读一次，过 `entranceMs` 定时撤掉，换样式立即撤）；
│   │   │                               直出战斗逐拍（原 CombatBeatCard）也由它渲染。🔴 根类名 `.action-panel-card` 是
│   │   │                               ChatFlow `STAGE_YIELD_SELECTOR` 的契约，别改名
│   │   ├── action-panel/            ← 🆕 [2026-11-23] ActionPanel 的子组件：五种样式的收起视图 `ActionStyleDuel` /
│   │   │                               `ActionStyleAfterimage` / `ActionStyleBattleLog` / `ActionStyleFloating` / `ActionStyleCard`
│   │   │                               （统一入参 `{ view, open, entering }`，各按 kind 出四套视图）、`ActionPanelCalc`（展开体）、
│   │   │                               `ActionPanelStyleMenu`（齿轮菜单，`ownModalFocus` 接管焦点，Esc / 点外面 / 卸载都要释放）、
│   │   │                               `ActionBadge`（脸位链头像，无素材显示首字题签）、`ActionGauge`（资源条 + 残影段）、
│   │   │                               `action-panel-base.css`（共用静态类，以 `<style scoped src>` 引入）。
│   │   │                               🔴 入场只动 opacity / transform、`backwards` 填充、挂在 `.is-entering` 下，减动效不播；
│   │   │                               @keyframes 必须写在各自组件里（scoped 改名），base.css 不写动画。登记见 docs/design.md §6.4
│   │   │                               📌 2026-11-25（审查 R3 / A4，`refactor/action-style-helpers`）：五种样式共用的助手收进 `lib/action-style-helpers.ts`，
│   │   │                               组件里别再抄副本；展开提示统一用 `ActionMoreHint.vue`（`.more` 样式住在它里面，不在 base.css）。没有单一出手方的
│   │   │                               多人结算面板，视图把各人放进 `targets`，五种样式的收起态都经 `settledDeltas` 逐人画出。
│   │   │                               📌 2026-11-25（审查 R3 / R8，`refactor/action-style-shared-views`）：新增 `ActionViewGeneric.vue`（对决条 / 血条残影 /
│   │   │                               跳字舞台的通用视图）与 `ActionViewRoster.vue`（对决条 / 跳字舞台 / 打出的牌的名册单位格，读数走 `#unit` 插槽）。
│   │   │                               🔴 共用组件渲染的元素不带样式组件的 scoped 属性，给它们写规则要用 `:deep()`。交错上限与步长只出自
│   │   │                               `entrance-timing.ts`（`STAGGER_INDEX_MAX` / `STAGGER_STEP_MS` / `BATTLELOG_STAGGER_LINES`）。结算资源标签正则
│   │   │                               `PRODUCT_LABEL_RE` / `QUALITY_LABEL_RE` / `EXP_LABEL_RE` 只出自 `lib/action-digest.ts`；「经验」算结算类关键格
│   │   ├── DialoguePortrait.vue     ← `lib/dialogue-portrait.ts` 按当前存档名册精确匹配唯一姓名，
│   │   │                               复用 AssetMedia 脸位链。未知、重名或缺图时显示首字。
│   │   ├── DialogueCard.vue         ← 内置对话卡片（`DIALOGUE_CARD_RULE_ID`）的原生渲染，头像和气泡跟随主题。
│   │   │                               props 名字 / 情绪（可空）/ 台词 = pattern 捕获组 1/2/3，文本插值。
│   │   │                               🔴 `.dialogue-card/-header/-name/-mood/-body` 类名是契约（主题与
│   │   │                               `styles/integrated-game-surfaces.css` 按全局类名覆盖），别改名
│   │   ├── NarrativeParagraph.vue   ← 🆕 [2026-11-16 / 特效层] 正文一个段落的三种呈现：`stream`（逐片墨迹洇开，
│   │   │                               `lib/narrative-reveal.ts`）/ `ink`（整段一次浮现）/ `plain`，可叠加名字下划线。
│   │   │                               🔴 根永远是一个 `<p>`，textContent 与裸 `<p>{{ text }}</p>` 逐字相同；落定后只剩一个文本节点
│   │   ├── TurnSeal.vue             ← 🆕 [2026-11-16 / 特效层] ChatFlow 新一回合正文落定时盖下的印记（aria-hidden）；
│   │   │                               由 BeautifiedNarrative 按 `seal` prop（off / still / pressed）渲染。
│   │   │                               🔴 别改回 ChatFlow 里的条件插槽：条件插槽会让每条历史正文随流式逐帧重渲染（闸门关着也会）
│   │   │                               主题 → 形制（方印 / 火漆 / 星芒）的唯一一张表在本文件
│   │   │                               📌 2026-11-25（审查 R8）：主题观察复用 `lib/fx-theme-signature.ts` 的 `observeThemeSlug`
│   │   ├── BeautifierFrame.vue      ← [工坊正则] opaque iframe 的渲染面：文档由
│   │   │                               `lib/beautifier-frame.ts` 生成（sandbox / CSP / 主题变量注入 /
│   │   │                               消息协议），storage 会话由 `lib/beautifier-storage.ts` 开。
│   │   │                               🔴 本组件只**装**那两份契约，不在这里另写第二套消息协议
│   │   │                               📌 2026-11-15（插件 v1）：+`hardened` prop（BeautifiedNarrative 按 `beautifierHardened` 传入），
│   │   │                               走加固文档时消息经牢笼帧中转，`event.source` 比对的是牢笼帧的 contentWindow
│   │   ├── DebugPanel.vue           ← 调试面板（`activeModal === 'debug'` 且 `developerMode`）：
│   │   │                               Agent 请求/响应 + EJS 后端状态 + 引擎设置 + **随机事件区块**
│   │   │                               战斗从就绪页延后启动时由 `game-pipeline` 建独立 Debug Turn；
│   │   │                               单一 `combat` 沙盒 DM 侧链分条记录，禁止回落 `detached`
│   │   │                               （v3 的 Coordinator 批次校验暂停已随内核删除）
│   │   ├── random-event-debug.ts    ← [随机事件 v1] 上者随机事件区块的展示层判定（纯函数，不 mount 可测）
│   │   │                               🔴 **不装任何判据的第二实现**：硬门槛走 `evaluateEventCondition`、
│   │   │                                  权重走 `computeEventWeight`、上下文走
│   │   │                                  `buildRandomEventRollContext` —— 全是生产函数。调试面板照抄
│   │   │                                  一份判据是最坏的一种重复：**它会在真机上说谎，而说谎的正是
│   │   │                                  那块用来查真相的面板**
│   │   │                               🔴 日概率必须与 `rollRandomEvents` 同算式同顺序：
│   │   │                                  `p = min(1, computeEventWeight(def, ctx, frequency) / mtthDays)`
│   │   │                                  —— 频率系数在 `min` **里面**。写成 `min(1, w/mtth) × freq`
│   │   │                                  在高权重事件上给出不同的数，不报错，只是让人拿着面板上的
│   │   │                                  数字去怀疑调度器
│   │   │                               🔴 本区块回答的是「调度器会不会考虑它」，**不做过期/权重 0 的
│   │   │                                  撤池判定**（`isPendingStillValid` 那一套）；`inPool` 只原样
│   │   │                                  报告池里有没有这个名字，不替它判活
│   │   ├── direct-cache-debug.ts    ← 🆕 [2026-11-14] DebugPanel「缓存直出记账」的展示层判定（纯函数）：
│   │   │                               把引擎的 `DirectCacheDiagnostics` 变成累计倍数、距重建余量与分区行。
│   │   │                               字符数与折算的 token 都是引擎估算，界面必须写明不是渠道用量
│   │   ├── plot-thread-debug.ts     ← 🆕 [主线细化 ADR-35] DebugPanel 事件线区块的展示层判定（纯函数）：
│   │   │                               节点状态计数/未揭示数/收口游标 + **下一轮闸门预览**（直接调生产
│   │   │                               `evaluatePlotThreadGate`，不复制判据；纯函数无副作用，查看面板
│   │   │                               不推进随机状态）。DebugPanel 区块对上一轮实际结果与下一轮预览
│   │   │                               分别标注
│   │   ├── TurnActivityLedger.vue   ← [管线并行化] 一回合的 Agent 活动账本（逐步骤状态/耗时/重试入口）；
│   │   │                               中文步骤名出自 `lib/agent-activity.ts`，本组件不自造文案
│   │   ├── SceneImageSegment.vue    ← [图像 v1] 正文里一格插画的六种样子。**不判定**该显示什么
│   │   │                               （那是 scene-image-view.ts），只把判定画出来
│   │   │                               🔴 按钮态/排队态/生成中态**占同样高度**，否则每张图落地时对话流
│   │   │                                  会往下跳一截，正在读的那一行被推走
│   │   │                               🔴 占位框里始终写 title 与 intent（D37）：5–60 秒的灰框是纯死时间，
│   │   │                                  而「这张画的是什么」本来就在记录里，写上去成本为零
│   │   ├── scene-image-view.ts      ← [图像 v1] ★七态真值表的**唯一**判定（纯函数，组件里没有第二处）
│   │   │                               🔴 **「无记录 + auto」出的是按钮，不是去生成**（D15/D21）。
│   │   │                                  自动档只对编排器刚产出的那条消息开火一次；渲染层若解释成
│   │   │                                  「没记录就补一张」，每次把开关拨到自动、每次滚回历史消息
│   │   │                                  都会**追溯烧钱**。设计点名这是最可能被人「顺手补全」掉的一环
│   │   │                               🔴 blurByDefault 曾经**声明了但没人传**，D46 打码整个是死的。
│   │   │                                  根因是只有单组件测试 —— 那种测试能证明逻辑对，
│   │   │                                  **证明不了有人供值**。现有从 ChatFlow 真渲染到底的链路测试
│   │   ├── scene-image-actions.ts   ← [图像 v1] done 态里两件纯判定：复制的必须是**这张实际发出去的**
│   │   │                               那份提示词（记录里躺着三个候选，取错不报错）；角标 2/3 的点击是
│   │   │                               **浏览**不是钉住（后者会落库、正文从此定死）
│   │   │                               🔴 [图像 v2 / C14] +重画前的方言提醒（SceneImageSegment 渲染）：
│   │   │                                  **只在有 `editedScenePrompt` 时提醒**。没手改时方言变了引擎会
│   │   │                                  自己重跑侧链，那条路已经是对的，再弹一句只会教会用户忽略它。
│   │   │                                  **提醒不是阻断**（那份手改可能正是为新方言写的）；两边缺席
│   │   │                                  都读作内置 danbooru 方言
│   │   ├── CgGalleryPanel.vue / CgGalleryDetail.vue / cg-gallery.ts
│   │   │                             ← [图像 v1] CG 图鉴 = 同一批 SceneImageRecord 的**第二个视图**，
│   │   │                               零新数据模型（折叠/排序/收录判据在纯函数 cg-gallery.ts）
│   │   │                               🔴 只列**已经画出来的**：未生成的标记与失败的记录都不进 ——
│   │   │                                  塞灰格子会让它从战利品陈列变成待办清单。已清理的**要列**，
│   │   │                                  显示成「字节已清理 + 重画」而不是破图
│   │   │                               🔴 懒加载**双保险**：IntersectionObserver **加上** 500ms 定时兜底
│   │   │                                  （对视口 ±1500px 复查）。单靠观察器在低带宽/弱设备上会不触发，
│   │   │                                  表现为一屏空白框 —— 那种「我这边好好的」的 bug
│   │   │                               🔴 [图像 v2 / C14·C15] 详情页多两行：**出图后端 / 方言**（缺席读作
│   │   │                                  novelai + danbooru，**不渲染成「未知」**）与 `composeWarnings`
│   │   │                                  的说明行 —— `ComposedPrompt.warnings` 在 v1 里产出后全仓无人读，
│   │   │                                  于是「某角色在那条方言下没有可用形象，已跳过」对玩家完全不可见，
│   │   │                                  他只看到画面里少了个人。措辞说**「出图时的方言」不是「当前方言」**：
│   │   │                                  告警是那一次装配留下的，把历史事实说成现状会让排查走错方向。
│   │   │                                  不做 toast（每张图都会响）、不阻断（AI 新造 NPC 无预设仍要画场景）
│   │   ├── PluginSurface.vue        ← 🆕 [插件 v1 / 2026-11-15] 一个插件界面：宿主在帧外画的标识边框（插件名 + 「联网」标记 +
│   │   │                               关闭）+ 帧容器；四种形态 window（`position:fixed`，可拖动 / 调大小，240×160..1600×1200）/
│   │   │                               overlay（`position:absolute; inset:0`，宿主必须是定位容器）/ panel / hidden。
│   │   │                               只在 `pluginId` 变时重挂帧；自己不绑 Esc
│   │   ├── PluginSurfaceLayer.vue   ← 🆕 [插件 v1] GamePage 游戏区里的插件图层：按 `plugin-runtime-store.openSurfaces` 渲染
│   │   │                               PluginSurface（`panel.items.footer` 的 panel 归 ItemsPanel 内联）、外链弹窗、跨标签页锁横幅
│   │   │                               （「重试」）。🔴 插件窗**不占** `game.activeModal`；z 序按名次映射，永远压不过页面级弹窗
│   │   ├── PluginExternalLinkModal.vue ← 🆕 [插件 v1] `host.ui.openExternal` 的宿主弹窗：显示完整地址 + 「复制链接」，**宿主不打开**（Q12）
│   │   ├── 📌 2026-11-15 插件贡献点（经 `composables/usePluginContributions`）：SideToolbar 末尾追加 `game.toolbar` /
│   │   │       `game.overlay` 按钮（标签写「插件：名字」）；GameMenu 追加 `game.menu` 项；ItemsPanel 底部 `panel.items.footer`
│   │   │       一节（panel 形态内联渲染 PluginSurface）。GamePage 挂 PluginSurfaceLayer，载入存档后
│   │   │       `pluginRuntime.enterSave`、卸载 / 切档时 `leaveSave`，并把 `pendingInputFill` 回填输入框（只填不发）；
│   │   │       系统通知开关新增 `plugin_note`（SystemNotifBar / MessagesSection），插件可见告知按纯文本渲染
│   │   ├── combat/                  ← [战斗去代码化 · C6] 直接吃沙盒 `CombatState`（唯一数据源），
│   │   │                               组件内零写死单位名/技能名/数值（展示映射集中在 `combat-view.ts`）：
│   │   │                               `CombatPanel.vue` 三态外壳（就绪/战斗/结算，右上角常驻「↺ 重开战斗」）；
│   │   │                               `CombatReadyPanel.vue`（类型/环境 chip + 敌我名单 + 跳过/开始）；
│   │   │                               `CombatUnitCard.vue` 左右单位卡 + `CombatMessageFlow.vue` 中栏对话流
│   │   │                               （叙事 + `<action_info>` 等宽面板）；`CombatPositionAxis.vue` 坐标轴站位；
│   │   │                               `CombatActionPlanner.vue` 行动规划区；`CombatSettlementPanel.vue` 结算
│   │   │                               （回合/经验/命运点 + 战利品 + 状态结算 + 「接下来做什么」输入 +
│   │   │                               [继续]/[重开战斗]）。
│   │   │                               🔴 已删投影桥 `/ utils`：`combat/sandbox/projection.ts`、`ui-contract.ts`、
│   │   │                                  `ui-events.ts`、`combat/index.ts` —— 前端不再走 v3 `CombatEvent`；
│   │   │                                  旧 `CombatActionBar/ActionCard/Header` 组件一并删除。
│   │   │                                  现行战斗真源 = `src/core/combat/sandbox/` +
│   │   │                                  `docs/planning/2026-10-02-combat-decode-entitygen-plan.md`
│   │   │                               📌 2026-11-19：CombatMessageFlow 的面板（含顶部「战况总览」，默认展开）改由
│   │   │                               `ActionPanel.vue` 渲染，切分用 `splitActionInfo(text, { bareSheets: true })`；
│   │   │                               `combat-view.ts` 的 `parseCombatNarrative` / `parsePanelRow` / `flowBlocksForChunk` /
│   │   │                               `CombatFlowBlock` 已删
│   ├── fx/                          ← 🆕 [2026-11-16 / 特效层，实验分支] 界面特效的叶子覆盖层，全部 `aria-hidden`、
│   │                                   `pointer-events: none`、只在 `useFxEnabled()` 为真时 `v-if` 挂载；
│   │                                   🔴 特效不写进主题样式表、不借主题伪元素（约定与层级表见 docs/design.md §6.4）
│   │   ├── FxLayer.vue              ← 应用级（App.vue 挂）：多根片段，不包容器（容器会多一个层叠上下文）
│   │   ├── FxSheen.vue              ← 指针光泽（puck + 2px 描边环），z 1500：弹窗之上、Toast 之下
│   │   ├── FxGlint.vue              ← 偶发闪光，z 1500；crimson 另有 `display: none` 兜底
│   │   ├── FxItemFlight.vue         ← 物品飞入背包图标（`--fx-z-front` 900）；只对挂载后新推入的消息起飞
│   │   ├── FxGameLayer.vue          ← 游戏页级（GamePage 挂为 `.game-page-layout` 最前几个子节点）；
│   │   │                               全应用唯一调用 `useFxGameState()` 的地方
│   │   ├── FxPlateParallax.vue      ← 底盘视差（至多 2px），只开 obsidian / misty-lilac（bronze、forest 的伪元素按底盘对位，会双影）
│   │   ├── FxThemeAmbient.vue       ← 主题氛围（ocean 焦散 / misty-lilac 极光 / forest 凝露 / ivory 金线），
│   │   │                               只住左右侧条与顶带，绝不垫在正文阅读栏背后
│   │   ├── FxAtmosphere.vue         ← 时段 / 天气染色（`.game-page-layout` 内 z 2，侧栏不透明）+ 战斗暗角
│   │   ├── FxWanxiangWeather.vue / wanxiang-weather.ts ← 「动态」主题的两侧天气，共用 fx-ticker
│   │   │                               （Teleport 到 body，z 1002）与接缝 `border-color` 一次性过渡
│   │   └── FxTurnOrnament.vue       ← 顶栏轮数旁纹饰（TopBar 挂）：obsidian 刻度环 600s 一圈 + 指针每回合 6°；
│   │                                   bronze 擒纵轮每回合一齿。挂载不动画
│   └── workshop/                    ← 扩展管理 + [工坊 P1] 创意工坊子页面
│       ├── ExtensionManagementPage.vue
│       │                               ← 首页、设置页和游戏菜单统一入口，可进入创意工坊。
│       │                                  社区扩展的按存档启用设置归本页
│       │                                  📌 2026-11-14：`workshop.init()` 失败时显示错误态与重试（W-03）
│       │                                  📌 2026-11-15：「原版扩展」占位卡已删，原位换成「插件管理」一节（PluginManagerSection）
│       ├── PluginManagerSection.vue   ← 🆕 [插件 v1 / 2026-11-15] 插件管理：本地插件目录状态（被 BFF 关掉时写原因）、插件列表
│       │                                 （状态 / 联网域名 / 能力摘要）、安装与更新（**只在**风险确认点了确认后才装）、卸载（先确认）、
│       │                                 自检面板、按存档启用（存档选择器 + PluginSaveEnableList）、开发者区「跟随文件夹自动重载」
│       │                                 （设置键 `pluginDevAutoReload`，默认关，只在开发者模式生效）
│       ├── PluginRiskConfirmModal.vue ← 🆕 [插件 v1] 风险确认弹窗（install 完整版 / save 短版；危险样式，默认焦点在「取消」，
│       │                                 勾选框全勾才可确认，更新时高亮新增域名）；文案只取 `lib/plugin-risk-messages.ts`
│       ├── PluginSelfCheckPanel.vue   ← 🆕 [插件 v1] 自检结果逐项列出（失败项在前）+「重新检查」；开发者模式下可打开
│       │                                 「人工矩阵探针」（挂进生产插件帧，由人点按钮对照抓包，S7 文件选择器靠它验）
│       ├── PluginSaveEnableList.vue   ← 🆕 [插件 v1] 某存档的插件开关：启用先过短版确认；标出「需要重新确认」（导入的存档 /
│       │                                 联网变了）与「已启用但未安装」；「清除此插件在本存档的数据」先确认
│       │                                 （删档时 SaveManager 调 `pluginStore.forgetSave` 清本机确认；单档导入后 toast 插件提示）
│       ├── InstalledExtensionList.vue ← 🆕 [2026-11-14 / W-01·W-08] 扩展管理页上的**纯本地**已装列表：
│       │                                 版本 / 条目与规则数 + 卸载（确认里列出勾选启用了它的存档，
│       │                                 执行走 `workshop-store.uninstall`）；刻意不放查更新 / 更新
│       ├── CommunityExtensionSettings.vue
│       │                               ← 按楼层存档勾选已装项目，含纯美化项目。优先当前存档，其次最近存档
│       ├── WorkshopPage.vue         ← 创意工坊子页面（浏览/安装/更新/卸载/投稿，不放存档启用设置）
│       ├── WorkshopCardAccess.vue   ← 工坊内容、创意工坊已装项目和游戏菜单共用的全局交互权限
│       ├── WorkshopBrowseModal.vue    ← 搜索 + 服务端排序（5 模式）+ 恒定四标签筛选 + 骨架屏
│       ├── WorkshopDetailModal.vue    ← 装前检视：条目/正则逐条展开
│       │                                 ★ 正则行的处置预告复用 `mapWorkshopRegexes`
│       │                                   （与装后已装列表同源，别另写第二套判定）
│       ├── WorkshopProjectCard.vue    ← tags 一条不折叠（D12，勿改成「更多」）
│       ├── WorkshopInstalledList.vue / WorkshopConflictModal.vue
│       │     ★ P4 起后者对**每一次更新**都出现（不只有冲突时）——多出改动预告一节；
│       │       有冲突才用那句惊悚标题，否则只是「确认更新」（狼来了会让用户闭眼点过去）
│       ├── WorkshopSubmitModal.vue    ← [工坊 P4] 投稿/编辑（多步进度 + 失败善后话）
│       │                                 🔴 编辑已发布项目上游会**换成草稿 id**，后续上传必须打新 id
│       ├── WorkshopAdminModal.vue     ← [工坊 P4] 审核面板（待审核/管理员/日志三 Tab，超管才见后两个）
│       ├── WorkshopSocialActions.vue  ← [工坊 P3] 点赞/订阅按钮对（卡片 compact / 详情 full 共用
│       │                                 **唯一**社交动作入口——四条失败分支文案必须同源，别各写一份）
│       └── format.ts / failure-text.ts（展示层纯函数；P3: +unauthorized 分支 / Discord 头像与登录引导文案）
│
└── styles/                          ← base.css / transitions.css / utilities.css
    │                                   📌 2026-11-16（动效 v1）：transitions.css 收全局过渡 `view`（顶层页面）/ `fade` /
    │                                   `modal` 与交错入场 `.motion-stagger`（全局关键帧 `motion-rise`），时长缓动全取
    │                                   variables.css 的 `--motion-*` token；规则见 docs/design.md §6.0。
    │                                   死代码 `slide-left/right` 已删（零引用）
    ├── fx-core.css                  ← 🆕 [2026-11-16 / 特效层，实验分支] 特效层共享底座（main.ts 引入）：
    │                                   `.fx-overlay` 基类、`--fx-z-back`（-1）/ `--fx-z-front`（900）、
    │                                   `.game-page-layout` 的 isolate 与覆盖层特异度、减动效安全网。
    │                                   🔴 规则挂在 `:root[data-fx='on']` 下，闸门关着时零命中；例外只有减动效安全网
    │                                   与只命中 fx 元素的规则（这些元素本身只在闸门开时存在）
    ├── cards-shared.css             ← 系统卡片共享样式（game/cards/ 的 Craft / Combat / Item 卡引用）。
    │                                   强调色由消费方设 `--sys-accent`（品质色/结局色），骨架用整圈
    │                                   边框色调 + 头部色点表达 —— **禁用左侧色条**；颜色一律走变量
    └── integrated-game-surfaces.css ← 七个主题的材质整合层（生成的底盘负责材质，组件只负责结构/
                                        可读性/交互，绝不在底盘之上再叠一层通用应用卡片）
                                        🔴 **加载顺序是契约**（见 main.ts 的注释）：本表刻意排在
                                           九个主题之后、而 `themes/ivory.css` 又刻意排在**本表之后**。
                                           ivory 的织锦浮雕要一块不透明连续布面，本表给它的却是
                                           全屏丝绸底盘 + 近乎透明面板，两者互斥且特异度相同 ——
                                           只靠特异度赢要给每条规则加冗余选择器，所以用顺序解决。
                                           本表不重定义任何 `--theme-*`，故这个位置对另外九个主题零影响
```

### 设置页 14 分区

> 📌 2026-11-14：UIL-01 把「关于」移出侧栏（14 → 13），S-01 新增「内容包」排左栏第二（13 → 14）。
> 左栏末尾的「扩展管理」是跳页链接，不算分区。

| 分区           | 内容                                                                                                                                                                                                                                                      |
| -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 🔌 API 配置    | LLM / Embedding / Reranker 分类源 CRUD、三种 LLM 协议、请求体覆盖/省略、连接测试、分页模型列表、跨连接 RPM                                                                                                                                                |
| 📦 内容包      | 导入 / 升级 / 检查更新 / 卸载（卸载永远先确认）+ Discord 在线授权（`ContentPackSection.vue`，2026-11-14 从「数据与备份」搬出）                                                                                                                            |
| 🤖 Agent 配置  | 11 个汉化 Agent、模型选择、世界书读取范围（只读，范围由条目 `extra.lore.audiences` 决定）、System Prompt 编辑；战斗为单一 `combat` DM 协议沙盒侧链                                                                                                        |
| 📚 世界书      | **早已不是占位**：书列表 + 导入/新建/删除/恢复（`WorldBookSection.vue`，约 368 行）+ 条目编辑器（`WorldBookEditor.vue`，约 909 行：条目 CRUD / 关键词 / 插入位置与深度 / 触发策略 / EJS 正文）。数据在 Dexie（工坊 P0 起 `settings.worldBooks` 已不存在） |
| 📖 剧情系统    | 8 种剧情偏向、模式/年份/难度/外部NPC/自定义偏好、大纲预览                                                                                                                                                                                                 |
| 🧠 记忆 & 缓存 | 显式 LLM/Embedding 召回模式、Embedding 与可选 Reranker 绑定、候选数/最终召回数、压缩阈值（📌 2026-11-12：未接入运行流程，控件已禁用并标「暂未接入」）/快照上限/缓存策略                                                                                   |
| 🎨 外观主题    | 按 `THEME_LIST` 展示主题网格、字体风格、字体大小、悬停延迟、减少动态效果；📌 2026-11-16（实验分支）+「界面特效」开关（`visualEffects`，默认开）                                                                                                           |
| 💬 消息显示    | 系统通知开关 + 7 种事件类型过滤；📌 2026-11-23 +「行动面板样式」下拉框（`actionPanelStyle`，五选一，缺省对决条）                                                                                                                                          |
| ✨ 输出美化    | 预设规则库 (22条) + auto-enable 绑定 + 三段式 UI + CRUD                                                                                                                                                                                                   |
| 🎵 音频        | 混音台 + 播放列表 + 音轨库（音乐文件夹条/上传/搜索/场景配乐开关）                                                                                                                                                                                         |
| 🖼 素材         | 导入条 + 素材库（按角色分组/扁平表/多选批删）+ 变体抽屉（设主图/裁剪/改名）                                                                                                                                                                               |
| 🖼 图像生成     | 四张卡：提示词生成 / 独立出图连接 / 出图参数 / 视觉预设；NovelAI 连接存 Dexie `imageApiConnections`，ComfyUI 地址与 provider 参数留在 `UiSettings`，`image_prompt` 仍绑定通用 LLM 源                                                                      |
| 💾 数据与备份  | 导出/导入/清除（排除音频库与素材库，各有独立导出口）；📌 2026-11-14 内容包卡已移出，只留指路                                                                                                                                                              |
| 🛠 开发者模式   | 持久开关（默认关闭）；控制调试工具栏、原始 Agent 请求/响应、reasoning、工具 payload、诊断导出与 `Alt + Shift + D` 抽屉；📌 2026-11-16 +「完整运行日志」卡（`engineLogEnabled` / `engineLogLevel`，独立于开发者模式；条数 / 导出 JSONL / 清空）            |

> 📌 **UIL-01**：「关于」（`AboutSection.vue`：制作人员、项目与技术信息、版权与第三方许可证署名）已移出设置页侧栏，改由首页「关于」按钮原位打开 `AppModal` 展示。

### 预设系统（正文 Agent 专用）

仿 SillyTavern AI Response Configuration 面板：预设选择器 + 导入 ST JSON / 新建 / 导出 / 删除；采样器参数预览；条目列表（启用/名称/角色/字数/编辑）；ST 导入完整保留 `prompts[]`。

📌 2026-11-14：上面这段是旧版形态。现在预设型 Agent（story / direct_main / direct_cached）的选择与预设级操作在
`AgentPresetBar`（分组下拉 + 来源角标 + 复制 / 导入 / 导出 / 重命名 / 删除 / 恢复默认），条目列表在 `PresetManager`；
没有「新建空白预设」，也没有采样器参数编辑。内容包 / 出厂 / 引擎内置预设只读，改动走写时复制。

📌 2026-11-21 更正：只读预设**改文本**仍走写时复制，**只拨开关**改写玩家覆写层 `UiSettings.presetEntryToggles[presetId][identifier]`
（只覆盖 `enabled`、全局按玩家存；作用于只读预设与带 `factorySeedHash` 的行，判据 `lib/preset-entries.ts` 的 `presetUsesToggleLayer`）。
读写口只有 `usePresets().setEntriesEnabled` / `resetEntryToggles`。
🔴 覆写层**只许在两处套用**：`usePresets().catalog` 与 `GamePipeline.loadPresets`（都经 `applyCatalogEntryToggles`）；
出厂播种、播种指纹、内容包装包、「保存为项目默认」（`pristineEffectivePreset`）一律读原始行 —— 第三处套用会让
指纹把出厂预设误判为「用户改过」，或把玩家开关写回内容。游戏内入口是「预设」抽屉（`activeModal === 'preset'`）。

📌 2026-11-25（审查 R7，`refactor/preset-catalog-factory`）：目录装配只经 `lib/preset-catalog.ts` 的 `buildUiPresetCatalog`（GamePipeline 与 usePresets 共用，内容所有 id＝内容包 ∪ 出厂登记）；`registerFactoryPresetIds` 迁到该文件。选择键只经 `selectPreset` 写，传空串＝跟随默认（AgentConfigPanel「全部恢复默认」也走它）。上下文模板预览经 `preset-entries.ts` 的 `storyContextTemplateOf`，不再按名字找『动态注入』。`ReconcileResult.reimportedPresetId` 已删。

### 2026-09-05 键盘契约补注

共享 `AppModal` 经 `lib/modal-focus.ts` 管理嵌套焦点、Tab 环绕、Escape 与焦点归还；Toast 使用 live region，点击型 AppCard 支持键盘。存档选择与背景选择使用独立原生按钮，避免包裹行内其他交互控件。

### 2026-09-13 游戏菜单与 Esc 分层补注

> 2026-12-21 补充。原卡沿用此菜单，Esc 先交给顶层弹窗或音乐播放器。窄屏当前为场景、状态或工具时，Esc 先返回故事。设置和扩展往返仅在同档、同一楼和同一版本时恢复未发送的行动。

游戏页的三颗常驻按钮（「← 首页」「设置」「全屏」）与侧栏「设置」合并成 `GameMenu` 一颗入口：点击或按 `Esc` 呼出，五项 = 设置 / 扩展 / 存档管理 / 返回首页 / 帮助说明。`Esc` 的裁决在 **`GamePage.vue` 的 `onEscapeCapture`**，挂在 **window + capture**：

- 📌 **同日第二版的两处收尾**：①「全屏」从菜单退役 —— 它唯二的动作是翻 `game.fullscreenStatus`，而那个布尔值**在游戏页布局里一个读点都没有**（顶栏那颗删掉后就成了空转），连同 `fullscreenStatus` / `toggleFullscreen` 从 `game-store` 一起删除；②侧栏的「扩展」工具项搬进菜单（`ui.navigate('extensions')` → `components/workshop/ExtensionManagementPage.vue`，其「← 返回」走 `ui.back('home')` —— `'home'` 只是**兜底**：`navigate` 会把来路压进 `viewHistory`，从游戏页进来时 pop 出来的就是游戏页），侧栏剩 10 项。**别再往侧栏加回扩展**：跨页面入口集中在菜单里才不用猜哪颗是真的。

- 🔴 **为什么非得是自己挂 window capture**：`modal-focus.ownModalFocus` 在 **document + capture** 上处理 Escape 并 `preventDefault` + `stopImmediatePropagation` —— 想「让路给浮层」就只能比它更早拿到事件，然后**主动**判断该不该开菜单。
- 分层判据（自上而下，任一成立就让路）：`menuOpen`（菜单自己开着，关它归 `AppModal`）→ `hasOpenDialog()`（任意浮层在栈里）→ `game.activeModal !== null`（页面级弹窗位有值，注意 mock 里漏给这个字段时是 `undefined` → 判据恒真）→ `game.isInCombat` / `showMiniPlayer` / `ChatFlow` 暴露的 `ctxMenuOpen`（右键菜单）。
- 「存档管理」是 `App.vue` 常驻的应用级 `shared/SaveManager.vue`：首页与游戏菜单只开同一 store 状态，不导航；从游戏页打开、关闭都保持 GamePage 挂载。选择另一存档进入时，App.vue 的 view key 随 `activeSaveId` 改变，才重挂 GamePage。
- 📌 **2026-11-15 插件界面（插件 v1，设计 §5.7）**：判据在 `hasOpenDialog()` / `activeModal` 之后、战斗 / 迷你播放器之前多一档 —— `pluginRuntime.focusedSurfaceId !== null`（有获得过焦点的插件界面）时，Esc 关掉那个界面而不是开菜单。焦点在插件帧**里面**时按键到不了宿主，那时 Esc 归插件自己。
- 测试注意：`Esc` 必须从 `document.body` 冒泡派发（`bubbles: true`），否则事件路径里没有 document、`modal-focus` 那条「浮层吃掉 Esc」的路会**假绿**；GamePage 的 `ChatFlow` 在 `v-else`（`loadingSave` 为 false 才渲染）后面，替身要等挂上再断言（`vi.waitFor`），否则 `chatFlowRef` 是 null、判据同样假绿。
