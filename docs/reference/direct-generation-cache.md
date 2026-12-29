# 直出（缓存优化）v1

> 2026-12-29 更新。下文的缓存布局、调用统计及验证记录仅适用于旧版直出。原卡档的[缓存直出](turn-replay.md#预设助手)复用已确认的历史处理结果，允许配套预设插件将稳定资料前置，并可按连接启用渠道缓存。普通直出与未支持缓存布局的预设保持原顺序。

状态：2026-11-10 已实施缓存直出及分区优化，集成目标为 `direct-generation-v1`。本地自动化与浏览器建档/配置入口已验证；真实 API 定向测试已观察到渠道报告的缓存命中，结构化输出可靠性仍未完成验收，实际账单未验证。

2026-11-10 实测补充：通过本地代理调用标记为 `gemini-3.8-flash` 的模型，14 次主生成尝试中 7 次接纳、7 次因实体结构、必需数组、空状态对象或正文标签缺失被拒绝；未自动修复或重试，失败制作与战斗没有错误扣除资源。连续叙事的缓存直出四楼均接纳，缓存输入覆盖率分别为 0%、82.8%、84.8%、0%，合计 47.0%；第四楼因 `transcript_growth` 重建。摘要独立调用并保存，回溯调用已执行但未选中原文，归档与完整战斗／制作轨迹仍未验证。最新内容源码尚未声明 `direct_main` 读取权限，本次仅在隔离测试副本中补充设定条目的授权；正式包仍需作者适配。数据来自小规模、有失败中断的测试，不代表稳定命中率或节费比例。

📌 2026-11-14 更正：上面 2026-11-10 的实测是在没有配套预设的情况下做的（主人 2026-11-14 说明），接纳率与缓存覆盖率都不具备参考价值，不要据此判断输出格式的可靠性或缓存收益。

## 使用

1. 在「设置 → 生成配置 → 直出主生成（缓存优化）」选择 API 来源、模型参数和预设。首次初始化复制无缓存直出的有效配置，此后独立调整。
2. 「渠道缓存支持」默认选通用稳定前缀。仅在渠道明确支持时，选择 Claude Messages 原生缓存或 OpenAI 显式断点。Gemini 使用通用策略和渠道隐式缓存。
3. 新建存档，在准备页主动选择「直出（缓存优化）」。存档写入 `metadata.generationMode = 'direct_cached'`；确认页、存档界面沿用统一模式标签。创建后不能切换模式。
4. 正常聊天。原生角色、地图、库存、战斗和制作继续使用[直出共用契约](direct-generation.md)。开发者调试面板可查看会话轮数、重建原因及渠道用量。

📌 2026-11-17 补充（分支 `feat/direct-prose-combat`，未真机验证）：直出战斗默认改为正文战斗，由全局设置 `directStructuredCombat`（默认关）控制；本页「战斗」卡里的「结构化战斗」开关目前置灰，提示「暂未开放」。关闭时缓存帧的分区里不再有 `combat` 键，协议文字随之改变，已有的 `direct_cached` 会话会自动冷建一次。规则与后果见[直出模式 · 正文战斗](direct-generation.md#正文战斗2026-11-17)。

📌 2026-11-19 补充（分支 `feat/interactive-progression`，未真机验证）：直出协议新增「正文分节」（`<beat/>`）与正文战斗的「战斗逐拍」，`DIRECT_CACHE_PROTOCOL` 补一句「历史正文里的 `<beat/>` 已移除，每轮仍须照常分节」。固定前缀的协议文字因此改变，每个 `direct_cached` 存档会自动冷建一次会话；会话协议标识仍是 `direct-cache-v1`，无需改写存档。2026-12-23 更新，原卡楼层档的[互动式推进](turn-replay.md#互动式推进)随预设条目切换，缓存按实际预设区分。会话里的 assistant 历史只含剥过标记的正文。规则见[直出模式 · 正文分节与逐节演出](direct-generation.md#正文分节与逐节演出2026-11-19)。

📌 2026-11-21 补充（分支 `fix/ai-output-format-contracts`，未真机验证）：`buildDirectProtocol` 补齐了登神条目、状态、loadout 登神、装备槽、物品修改键、效果、剧情开关等形状说明，`CHARACTER_UPDATE_PROTOCOL` 也补了角色项与经历字段；`DIRECT_CACHE_PROTOCOL` 未改（它只描述输入帧）。固定前缀因此改变，每个 `direct_cached` 存档会自动冷建一次会话，会话协议标识仍是 `direct-cache-v1`。校验前的无损纠正（warn `direct.output_normalized`）与缓存直出同样适用。规则见[直出模式 · 格式容错与协议补全](direct-generation.md#格式容错与协议补全2026-11-21)。

📌 2026-11-21 再补（同分支，坏项丢弃继续，未真机验证）：`buildDirectProtocol` 的措辞又改了一次（无变化的 state 子键与 `fp` 整个省略、不写 `{}` 占位；`character_updates` 名字不存在改为「该条更新不会入库」），固定前缀再次改变，每个 `direct_cached` 存档会再冷建一次会话。坏项只丢最小单元、本楼照常接纳，因此这类输出不再算一次被拒输出；仍整楼拒收的情形与原先一样按被拒处理。规则见[直出模式 · 坏项丢弃继续](direct-generation.md#坏项丢弃继续2026-11-21)。

旧档无标签仍按 Agent 运行。缓存主生成的配置键为 `direct_cached`，执行与世界书权限身份仍为 `direct_main`，无需另授一份世界书读取权限。

2026-11-14 默认预设：内容包在 `agentDefaults.agents.direct_cached.presetId` 点名缓存直出的默认预设（预设本体放进包的 `presets` 或内嵌在同一条目），缺席时回退引擎内置的「直出 · 缓存优化」；与无缓存直出（`direct_main.presetId`）各自独立。story 的默认以 `agentDefaults.agents.story.presetId` 为准，不取 `presets[0]`。设置页「预设」下拉里引擎内置预设始终可选，详见[直出模式 · 各模式的默认预设怎么声明](direct-generation.md#各模式的默认预设怎么声明2026-11-14)。

📌 2026-11-17 补充：预设新增 `scope: 'direct_cached'`（仅缓存直出可见）与 `'direct_main'`（仅无缓存直出可见）；原有的 `'direct'` 仍对两种直出都可见。内容包可据此给缓存直出单独配一份只在本模式出现的默认预设（例如 Prime 1.18 直出缓存预设）。`agentDefaults.agents.direct_cached` 仍只是设置档案，世界书读取身份照旧是 `direct_main`。旧版引擎的下拉里看不到单一模式的预设（默认解析不受影响），需搭配含此改动的引擎版本。详见[直出模式 · 各模式的默认预设怎么声明](direct-generation.md#各模式的默认预设怎么声明2026-11-14)。

2026-11-10 权限修正：世界书整书与条目编辑器统一使用「直出主生成」读取范围，供两种直出模式共用，不再将缓存配置档案列为独立读取者。旧编辑器保存的 `direct_cached` 声明在读取时按 `direct_main` 识别，后续编辑权限时写回统一身份；显式空范围与其他 Agent 的权限保持原义，无数据库批量改写。

## 请求与记忆

每次生成尝试最多一次非记忆主请求。没有预热、显式创建供应商缓存、工具、自动修复、自动重试或失败降级请求。手动重试是新一次生成尝试。

📌 2026-11-20 更正（分支 `fix/direct-empty-response`，未真机验证）：上句「自动重试」有一个例外 —— 主回复可见正文为空（且结束原因不是 length / max_tokens）时，同一请求原样重发一次，至多两次计费主请求。重发沿用同一缓存票据，不重新 prepare；两次都空只算一次丢弃，不计作 `repeated_rejection`；重发那次若传输失败，照旧使会话失效。规则与报错见[直出模式 · 请求预算与体验边界](direct-generation.md#请求预算与体验边界)。

记忆回溯、摘要、补建和归档保留原流程与预算，不承诺整楼只有两次请求。缓存会话内暂留原文与当时的召回内容，最新召回只追加到当前轮；重建时重新读取记忆，并按原有历史窗口折叠。记忆更新本身不会要求每楼重建主会话。

📌 2026-11-13 修正：旧记忆模式（非 Story v2）的缓存帧此前把整个记忆库放在单个 `memoryEntries` 分区里。每楼新增一条记忆，整个库就重发一次；长存档每一两楼就会因 `transcript_growth` 重建，与上句不符。现改为每条记忆一个 `memory/记忆编号` 分区：新增只追加该条，编辑只替换该条，删除走 `remove`，模型仍能看到全部记忆。协议文字随之补充，已有缓存会话会自动冷建一次。记忆库随存档长度增长、不设上限：目标模型为 1M 窗口，按现有估算约数百至上千楼才达到 300k token，预算策略留待以后。Story v2 不受影响。

## 上下文契约

首次请求包含固定输出协议、文风与静态前缀、当前记忆基线，以及当前完整状态和输入。后续请求保持已接纳的请求与原始回复不变，末尾追加：

- `direct_context.set`：变化的顶层状态整块替换。`character/角色名/profile`、`skills`、`inventory`、`statusEffects` 分别保存该角色的档案、技能、库存与状态效果，HP/MP/SP 单独放在 `resources`。人物、背包、地图等均为绝对快照，不把差异误当成追加物品或数值增量。空数组表示清空；角色退出当前上下文时移除其全部分区。
- `direct_context.remove`：明确删除已不存在的顶层状态。
- 每轮重新确认当前战斗与人物资源；当前 app 状态优先于历史回复中的声明。
- `turn_context`：本轮玩家输入、最新召回、尾部指令和新骰池。骰池项为 `[骰面数, 骰值]`，索引和原有随机抽样规则不变；旧轮骰子不能再次使用。

📌 2026-11-20 更正（上一条「骰池项为 `[骰面数, 骰值]`」已被取代，分支 `fix/direct-dice-entity`，未真机验证）：`turn_context.dice_pool` 现在是字符串数组，每种骰一行，形如 `d20: {12, 5, 17}`，顺序 d4、d6、d8、d10、d12、d20、d100，与无缓存直出 `<dice_pool>` 里的行逐字相同。池缩到 80 个（各 10 + d20 20）。`diceUsed` 每项为 `{sides, index, purpose, target}`，`index` 是该骰型那一行内从 0 起的位置，不再是数组下标。协议文字变了，已有缓存会话会冷建一次；引擎须与同步改写过的私有内容包一起发布。详见 [直出模式 · 实体扁平容错与分组骰池](direct-generation.md#实体扁平容错与分组骰池2026-11-20)。

模型仍输出一次完整正文、角色更新和 `direct_updates`。只有核心状态与来源消息的事务接纳后，才将本次请求和原始 assistant 回复追加到缓存。Gemini/Claude 原生 assistant 签名按现有适配器保留。解析、状态事务、取消或过期任务失败不会推进缓存。

📌 2026-11-13 修正：失败尝试不再一律清空会话。输出被拒（解析或提交前校验失败）、取消等核心提交开始前的失败只丢弃本次未接纳的请求；失败楼不进历史，上一份已接纳会话仍与存档一致，原地重试与下一楼继续复用前缀。供应商或传输失败（可能源于会话本身，如原生签名失效）、核心提交已开始却未确认接纳，以及 `already-accepted`，仍整体失效并在下次冷建。供应商返回 200 却截断或安全拦截之类的软失败无法与普通输出被拒区分，因此同一份已接纳会话上连续丢弃 2 次后，下一次改为冷建（重建原因 `repeated_rejection`），接纳后计数清零。

📌 2026-11-14 修正：`character/角色名/profile` 此前同时装着位置、是否在场、当前行动、金钱、经验与心里话。这些字段几乎每楼都变，在场角色的整份档案（含背景、外貌等长文本）因此几乎每楼重发。现把这七个字段（`location`、`present`、`currentAction`、`money`、`totalExp`、`expToNext`、`thoughts`）拆到 `character/角色名/state` 分区，`profile` 只留其余字段。协议文字随之补充，已有缓存会话会自动冷建一次。`plot`、`variables`、`quests` 仍是整块替换，未拆。

📌 2026-11-14 修正（三处，借自 Story v2 的做法；上文「后续请求……末尾追加」与「原始 assistant 回复」两处描述以本条为准）：

- **本轮资料不留在会话里。** 每次请求末尾现在是两条 user 消息。前一条留存进会话，含 `direct_context` 与玩家输入（`player_input`）；后一条是 `turn_context`，含召回、骰池、尾部指令以及战斗与资源的现值，只随当前这一轮发出，不进会话。此前这些内容每楼都留在历史里重发，而协议本来就规定旧轮的骰池与召回不得再用。战斗与资源不再每轮无条件写进留存的 `direct_context`，只有变化时才写；当轮没有写进 `direct_context` 的现值由 `turn_context.current` 重申，已经写进去的不重复。
- **历史里只留正文。** 接纳后追加进会话的 assistant 消息只含玩家看到的正文，不再保存完整原始回复，也不再保留 Gemini/Claude 的原生 assistant 签名。协议文字写明：历史里只有正文不代表可以只输出正文，每轮仍须输出完整结构。
- **按分区记账。** 每次主请求记录本楼发送的分区及字符数、不留存尾部的字符数、请求总字符数与此刻重建的基线字符数，见下文「渠道适配与诊断」。

协议文字随之修改，已有缓存会话会自动冷建一次。真实模型下的输出格式稳定性与缓存收益尚未验证。

📌 2026-11-22 更正（上一条「后一条是 `turn_context`」，分支 `fix/direct-tail-and-opening`，未真机验证）：不留存的尾部消息现在是 `turn_context` 后接一段固定的输出格式提醒（`direct-prompt.ts` 的 `DIRECT_OUTPUT_REMINDER`，经 `prepareDirectContext` 的可选参数 `tailReminder` 原样接在 `</turn_context>` 之后）。提醒和 `turn_context` 一样只随本轮发出，不留存进 transcript，不进会话签名，协议常量也没变，所以已有存档**不冷建**。尾部字符数诊断（`tailChars`）包含提醒。不传 `tailReminder` 时尾部逐字节不变。起因与提醒内容见[直出模式 · 尾部格式提醒与开局提示词不再重发](direct-generation.md#尾部格式提醒与开局提示词不再重发2026-11-22)。同一分支里直出旧档认领开局提示词后不再重发 `openingPrompt`，缓存直出旧档只会多一次 `direct_context.remove: ["openingPrompt"]`，也不冷建。

📌 2026-11-17 修正：上文「每轮重新确认当前战斗与人物资源」与 2026-11-14 条里的「战斗与资源」，在 `directStructuredCombat` 关闭（当前唯一可用状态）时只剩人物资源：`direct_context` 与 `turn_context.current` 都不再带 `combat` 键，战斗只在正文里。

📌 2026-11-20 修正：`character/角色名/profile` 不再带 `ageAnchor` 原值，也不再带开局时冻结的 `customFields.age`，改为经 `projectCharacterAge`（`src/core/character/character-age.ts`）按当前游戏时间现算的 `age`；只有给定了生日才另带 `birthday: 'M月D日'`，兜底的 1 月 1 日不展示。协议文字加一句：`age` 与 `birthday` 由代码现算，只读。每过一个生日，该角色的 `profile` 分区重发一次。协议文字与 `profile` 内容都变了，已有 `direct_cached` 存档会自动冷建一次。

普通内置预设把引擎追加的动态上下文移到末尾。静态世界书留在固定前缀；区域与本轮资料进入可替换分区。Story v2 复用五区装配与单次 EJS 渲染，记忆区进入可折叠基线。在优化布局中，最新召回仅由 `turn_context.recall` 提供，当前时间与资源从结构化状态提供；角色档案、编年史和随机事件继续保留。保留作者原布局的旧模板兼容路径仍可能存在重复数据。

自定义模板或包含宏的旧预设默认保留作者布局；动态值仍位于前缀时会触发重建。预设作者可在 `settings.prompts` 的条目上明确设置 `directCachePlacement: "turn"`，允许缓存直出将该条目作为 `authoredTurn` 放到当前轮。未标记条目仍在原位置；Agent 和普通直出忽略此标记。条目间共享 ST 定义仍先统一处理，再分区。可通过预设 JSON 导入配置，例如：

```json
[
  { "content": "保持角色声音，遵循当前场景规则。", "injection_order": 10 },
  {
    "content": "当前参考：{{INVENTORY}}",
    "injection_order": 20,
    "directCachePlacement": "turn"
  }
]
```

这段数组是 `settings.prompts` 的示例。世界书的动态条目使用现有 `extra.lore.section: "turn"`；明确声明为 `fixed` 的动态 EJS 不会被擅自改成动态区。旧分区被替换或移除后不再属于本轮激活规则。显式作者条目可以重复引用数据，引擎只去除自己添加的重复内容。

### 状态树协议下的分区（2026-11-22）

📌 2026-11-22 新增，分支 `experimental-variables`，**未经真实模型与真机游玩验证**。开关与读写形状见 [直出模式 · 实验性变量协议](direct-generation.md#实验性变量协议状态树2026-11-22)。

- `stateProtocol: 'tree'` 时，`character/…` 与 `resources` 分区换成**以树路径为键**的分区（`variables/state-tree-sections.ts` 切分，`direct-context-frame.ts` 的 `buildDirectTreeSections` 接入），值整块替换该路径：`/世界`、`/命运点数`、`/新闻`、`/变量`、`/任务列表/<任务名>`、每个全量人物节点的每个直接子键（如 `/主角/生命值`、`/主角/背包`、`/主角/装备`）、每个摘要角色整块 `/关系列表/<人物名>`。路径段按 JSON Pointer 转义（`~` → `~0`、`/` → `~1`）。改 HP 只重发 `/主角/生命值`。记忆、世界书、地图等原有分区不变。
- 人物在全量与摘要之间切换时，旧一侧的分区随同一轮 `remove` 下发；tree 版协议明确「同一轮先 remove 后 set」。
- 尾部现值重申（`turn_context.current`）不再是 `combat` + `resources`，改由调用方传键（`directTreeCurrentSections`）：`combat` 加主角与在场全量人物的 `生命值` / `法力值` / `体力值` 三个分区。不传时仍是 legacy 的缺省。
- 缓存协议文字按开关取（`buildDirectCacheProtocol`）；legacy 原文逐字节不变。协议文字进会话签名，所以**每切一次开关，每个 `direct_cached` 存档冷建一次**，不需要别的迁移。
- 玩家手改（变量修改器、更新块修订）不改历史消息的 `content`，不影响缓存前缀、不冷建；状态变化经下一轮的分区差量带给模型。更新块记录不在会话 transcript 里。

## 重建与持久化

以下情况重新建立完整基线：

- 一段会话已接纳 8 次主生成，第 9 次重建。
- 累积上下文字符量超过当轮完整基线的 1.4 倍。
- 预计输入加输出预留超过端点配置窗口；若完整基线仍超限，则在请求前停止并提示缩短历史或调整输出预算。估算采用现有字符口径，不是真实 tokenizer。
- 模型、端点版本、请求体参数、文风/预设、记忆窗口、世界书内容或渲染后的固定前缀变化。普通区域切换和本轮条目激活变化由当前分区替换，不单独要求重建。
- 历史原文被编辑/截断，回退或内容授权变更使会话失效；缓存记录不存在或协议版本不符。
- 📌 2026-11-25 补注（此前漏列）：同一存档上一张票据还没接纳也没丢弃时又准备了一次（重入，例如上一次尝试尚未收尾就再发一次），本次按完整基线冷建，重建原因 `reentered`（`direct-context-session.ts` 的 `prepareDirectContext`）。判定顺序：`missing_session` → `protocol_changed` → `reentered` → `repeated_rejection` → `configuration_or_lore_changed` → `history_changed` → `turn_limit`；增长与窗口两条（`transcript_growth` / `context_budget`）在复用路径上再判。

📌 2026-11-14 新增：上面第一、二条的两个阈值可在「设置 → Agent 配置 → 直出主生成（缓存优化）→ 缓存会话」用滑块调整。会话楼数上限范围 2–24，默认 8；增长倍数上限范围 1.2–3，默认 1.4。范围、步长与默认值的唯一出处是 `direct-context-session.ts` 的 `DIRECT_CACHE_REBUILD_RANGE` / `DIRECT_CACHE_REBUILD_DEFAULTS`，设置缺席或越界时由 `normalizeDirectCacheRebuild` 收敛。阈值不进会话签名：调整本身不触发重建，只影响之后的判定。调大会让会话保持更久、重复利用的前缀更多，但旧正文更晚折叠、单次请求更长。

原文可能比记忆窗口多保留至多一段缓存会话。重建是本地装配，不产生额外 API 调用。

缓存使用既有 `promptSessions` 表，键为存档 ID 加 `direct_cached`，记录协议为 `direct-cache-v1`；与 Agent Delta 的记录独立。普通本地内容可刷新后恢复；缓存写入失败不撤销已接纳游戏状态。删档、回退、清理内容包复用既有失效和清理流程。

缓存不进入整库或单存档备份。Discord 受保护内容仅在当前页面内存保留，不读写磁盘提示词缓存。数据库版本升为 32（无数据改写），利用既有前向版本检查阻止旧 app 导入新模式后将其误当 Agent。

## 渠道适配与诊断

| 策略            | 发出的缓存参数                                                                                    |
| --------------- | ------------------------------------------------------------------------------------------------- |
| 通用稳定前缀    | 无供应商专属参数，兼容渠道自动缓存与 Gemini 隐式缓存                                              |
| Claude Messages | 静态前缀末尾、最后一条 system、最后一条留存消息三处显式 `cache_control`，必须使用对应协议         |
| OpenAI 显式断点 | `prompt_cache_key` 与消息 `prompt_cache_breakpoint`，必须使用支持这些字段的 Chat Completions 渠道 |

不根据模型名或 URL 猜测兼容性；不支持字段的渠道可能拒绝请求，需要手动改用通用策略。端点的高级请求体覆盖/省略继续生效，修改后重建会话。

📌 2026-11-14 修正：Claude Messages 策略的静态断点此前打在第一条和最后一条 system 上。最后一条 system 是历史块（旧记忆的正文历史，Story v2 的长期总览与前情摘要），每次重建都会变，重建那一楼因此读不到预设与固定世界书这段静态前缀。现改为打在静态前缀的最后一条 system 和最后一条 system 上。会话部分的断点同日也改了：请求末尾多了一条不留存的 `turn_context`，顶层自动断点会落在它上面，下一楼读不到，所以改为在最后一条留存消息上打显式断点，不再发送顶层 `cache_control`；显式断点共 3 个。OpenAI 显式断点策略原本打在最后一条消息上的断点同样改到最后一条留存消息。缓存时效仍是渠道默认的 5 分钟，未使用 1 小时档。真实渠道的命中与账单未验证。

📌 2026-11-14 新增：调试面板在缓存直出主请求的记录里显示会话记账，包括本楼发送与移除的分区及各自字符数（至多列 30 项，其余合计）、不留存尾部的字符数，以及请求总字符数相对重建基线的倍数与 1.4 倍上限。字符数与由它折算的 token 都是引擎估算，不是渠道用量。

调试面板区分缓存读、缓存写、普通输入、总输入和输出；渠道缺字段时显示「渠道未提供」，不显示假零。Claude 的总输入由普通输入、缓存读取和缓存写入相加，信息不足时保持未知。其他协议在已知总输入及读取数时计算普通输入。会话复用只说明本地前缀稳定，不证明供应商命中、延迟下降或费用节省。

参数契约参考：[OpenAI prompt caching](https://developers.openai.com/api/docs/guides/prompt-caching)、[Chat Completions](https://developers.openai.com/api/reference/resources/chat/subresources/completions/methods/create)、[Claude prompt caching](https://platform.claude.com/docs/en/build-with-claude/prompt-caching)、[Gemini caching](https://ai.google.dev/gemini-api/docs/caching)。

## 实现和验证

- `src/core/prompts/direct-context-session.ts`：准备、接纳、失效、Delta 与重建。
- `src/core/prompts/direct-context-frame.ts`：按角色分区的绝对状态、按条分区的记忆库、旧记忆的固定/动态布局及作者显式动态条目。
- `src/core/prompts/story-context-v2.ts`：v2 缓存帧，保留记忆基线并分离当前区域与本轮数据。
- `src/core/prompts/direct-context-store.ts`：可丢弃的持久化记录及受保护内容门。
- `src/core/api/prompt-caching.ts`：显式供应商策略和缓存模式专属用量口径。
- `src/core/agents/direct-main.ts`、`src/ui/lib/game-pipeline.ts`：单请求、既有输出校验和事务接纳后的缓存提交。

运行与全部检查命令见[直出模式](direct-generation.md#实现与验证)。重点回归覆盖前缀复用、原生回复签名、取消后迟到接纳、历史修改、预算和第 9 次重建、自定义宏布局、缓存恢复与备份排除、独立配置，以及两种记忆下的连续资源/制作/战斗与失败不重复结算。Agent 与无缓存直出仍运行原有回归。

2026-11-10 实验分支 `direct-cache-experiment-v1` 实施状态拆分、输入去重和动态数据分区，基于本地基线 `5dc1a1c`。1.4 倍增长阈值、8 楼上限、记忆流程与输出协议不变。前缀协议文字变化会让旧缓存自动重建，无需改写存档。合成测试与逐楼费用对照位于工作区 `artifacts/direct-cache-experiment-2026-11-10/`；该目录不纳入版本控制，结果只表示合成前缀复用能力，不代表供应商实测命中率。
