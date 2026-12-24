# 《命定之诗》游戏数据字段规范（数据字典）

## 状态树投影与新字段补充（2026-11-22）

> 第一期已实施（分支 `experimental-variables`），未经真实模型与真机游玩验证。设计全文：`docs/planning/2026-11-22-mvu-projection-protocol-design.md`。

### 状态树投影（按附录 C 模板）

**键规则**：树上一律中文键；人物、物品、技能、状态效果、任务按**名字**作键（铁律 1，AI 永不产 id），同一人物下物品名唯一，所以同名不会同时出现在 `背包` 与 `装备`。以 `_` 开头的键只读（由代码维护）；主角 `等级` 只读（改 `累计经验值`），NPC `等级` 可写。
**存储**：**不落库**，纯投影。读侧由 `variables/state-tree-projection.ts` 的 `buildStateTree` 从 `CharacterState[]` + `SaveProfile` 现算；写侧经 `variables/state-tree-translator.ts` 翻译成既有 `StatePatch`，存储形状不变。只在 `stateProtocol: 'tree'`（全局设置，缺省 `legacy`）的两种直出里出现，变量修改器也用它（全部全量）。
**字段表**（顶层）：

| 键         | 来源                                                       | 可写                       |
| ---------- | ---------------------------------------------------------- | -------------------------- |
| `世界`     | 游戏时间、主角 `location`、`_时段` / `_天气` / `_回合`     | 时间只能前进；主角地点可写 |
| `命运点数` | `SaveProfile.fp`                                           | 增减走账本，不足钳制       |
| `主角`     | 主角 `CharacterState`（人物节点；**没有 `地点` 键**）      | 除只读键外可写             |
| `关系列表` | 其余角色：全量人物节点 + `在场 / 地点 / 好感度`，或摘要块  | 同上；摘要角色的叶子也可写 |
| `任务列表` | `SaveProfile.quests`                                       | 可写                       |
| `新闻`     | `SaveProfile.news`（只投最近若干条）                       | AI 只增；修改器不改        |
| `变量`     | `SaveProfile.variables` 原样（ADR-30 vars 空间，键不翻译） | 可写                       |

人物节点子键：`档案`、`成长`、`生命值` / `法力值` / `体力值`（`{当前, 上限: {_基础, 额外}}`）、`金钱`、`当前行动`、`心里话`、`背包`（未穿戴物品，条目**不带** `位置`）、`装备`（已穿戴物品，`位置` = `equippedSlot`）、`技能`、`状态效果`、`登神长阶`。账务键（id / saveId / definition / ageAnchor 等）不出现。键词表唯一真源 `variables/state-tree-spec.ts`。
**引用关系**：路径解析对的是完整内核状态，不是投影出来的那部分；缓存直出的分区键就是树路径（`variables/state-tree-sections.ts`）。人物改名仍走 `rename_character`（修改器第一期不开放人物改名）。
**StatePatch 速查**：不新增 op。`replace` / `add` / `remove` / `delta` / `move` 五种路径 op 由翻译层映射到既有 op（`update_character`、`set_location`、`add_item` / `remove_item` / `equip_item`、`add_status_effect` / `update_status_effect`、`delta_variable profile.fp` 等），地点、时间、经验仍走各自的钩子 op。玩家编辑走 `StateManager.commitPlayerEdit`，补丁 `metadata.source: 'player_edit'`。
**禁止**：把状态树落库或当第二个真源；在投影里放账务键；绕过翻译层直接改内核字段；在协议文字里手写词表（一律从 `state-tree-spec.ts` 插值）；给 AI 写只读键开口子。

### 新字段登记

| 字段                                                                | 类型                 | 谁填                           | 说明                                                                                                                                                                                                          |
| ------------------------------------------------------------------- | -------------------- | ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `CharacterState.maxHpBonus?` / `maxMpBonus?` / `maxSpBonus?`        | number（整数，可负） | Code 固化；AI / 玩家写「额外」 | 资源上限的「额外」部分。基础 = `calcResources(tier, attributes)`，不落库；有效上限 = max(1, 基础 + 额外)，仍写回 `maxHp` 等。缺席读作「现上限 − 基础」，旧档总上限不变。唯一出处 `character/resource-caps.ts` |
| `StatusEffect.durationText?`                                        | string               | AI / 玩家（经纠正层）          | 解析不了的时长原文（如「直到离开城镇」），此时 `remainingTime` 为 null；之后写数值时长即清掉。显示优先于数值时长；EJS `stats` 投影为「持续说明」键                                                            |
| `Skill.costText?`                                                   | string               | AI / 玩家（经纠正层）          | 解析不了的消耗原文，与 `cost` 互斥（StateManager 把守）。显示优先于 `cost`                                                                                                                                    |
| `ChatMessage.stateUpdates?`                                         | `StateUpdateRecord`  | Code（接纳流程）               | 本楼状态更新记录：逐条 op（路径、动作、写入值、状态、说明、前值、后值）+ `deltaMinutes`。只在 tree 楼层出现；前值 / 后值只保留在最新一楼。随消息整存整取，不升 Dexie 版本                                     |
| `AgentResult.stateWriteStats?` / `DebugAgentEntry.stateWriteStats?` | `StateWriteStats`    | Code                           | 每楼状态写入统计 `{protocol, ops, applied, corrected, dropped, rejected, updatesMissing?}`，同时记日志 `state.write_stats`；只作参考                                                                          |

## 插件系统字段补充（2026-11-15）

设计见 [插件系统 v1](../../planning/2026-11-15-plugin-system-design.md)，类型唯一来源 `src/core/types/types-plugin.ts`。

- 新表三张（Dexie v36，全局共享，见 §1.1 补登）：`plugins`、`pluginFiles`、`pluginKv`。
- `SaveSlot.metadata.enabledPluginIds?: string[]`：玩家在本存档勾选的插件 id。存档元数据（`saves` 行），随两种备份走；只是「勾选」，本机生效还要本机确认与自检通过。
- `SaveSlot.metadata.pluginHardened?: true`：粘性标记，第一次在本存档启用插件或进入列了插件的存档时由 Code 置上，之后不清除；置上后本存档的美化帧走加固模式。
- `SaveProfile.worldFlags.plugins[pluginId]`：`{ kv, context? }`。`kv` 是插件的存档数据（JSON，每插件 256KB），`context` 是常驻提示块（≤4000 字）。写入只经 `save-profile.ts` 的插件窄写入口。随快照、回退、两种备份走；卸载插件不清。
- `SaveProfile.worldFlags.pluginNotes`：`{ pluginId, pluginName, text, turn, visible? }[]`，待告知队列（单条 ≤2000 字，每存档 ≤16 条），成功回合收口按回合号清空。随快照走。
- 插件按逻辑键写状态：命令里的角色、物品、技能都按名字寻址（铁律 1），任意深度出现 `id` / `saveId` 即拒（铁律 3）；记忆 id 由引擎分配。

## 日历字段补充（2026-11-13）

- 新表 `saveCalendars`（Dexie v33）：**存档私有**，主键 `saveId`，每存档至多一行；形状 `SaveCalendar { mode, entries, hiddenKinds, hiddenRegions, hiddenKeys, localRegionOnly, updatedAt }`。玩家经界面写入，AI 不读不写。不进快照载荷；进整库备份与单存档导出；删档级联。
- `WorldBookEntry.extra.lore.keyDates?: LoreKeyDate[]`：作者内容，关键日期（节庆等）。只供日历，不进提示词。格式见 `docs/planning/2026-11-13-key-date-lore-format-design.md`。
- 日历项的稳定键：`user:<条目 id>` / `<世界书条目 uid>#<关键日期 id>` / `birthday:<characterId>`。

## 角色年龄字段补充（2026-11-13）

- `CharacterState.ageAnchor?: { startAge, month, day }`：开局时刻的周岁与生日，年龄的唯一真源；当前年龄由 `ageAt(ageAnchor, gameTime)` 推导，不落库，也不保存出生年。账务字段（铁律 3）：仅 Code 经 `ensureCharacterAge` 写入，不进 `update_character` 白名单。
- `customFields.age`（主角建号年龄）与 `customFields.birthday` 降为**实例化线索**（表示实例化那一刻的年龄）：落库时折算成 `ageAnchor` 后不再读取，界面与提示词一律读推导值。
- `CharacterDefinition.age?` / `birthday?`：作者线索，`age` 表示开局时的年龄。缺失或无效兜底实例化那一刻 18 岁、生日 1 月 1 日。详见 `docs/reference/character-system.md`「年龄与生日」。

## 主角生日与自制开局条目库字段补充（2026-11-20）

- 主角生日：捏人页可选填（月 1-12、日 1-30）。填了才写 `customFields.birthday` 线索，落库时与 `customFields.age` 一起折算进 `ageAnchor`；不填不写，由 `ensureCharacterAge` 兜底 1 月 1 日，且不算「给定的生日」。`CreatePreset.character.birthday?: { month, day } | null` 随预设保存，旧预设缺省读作未填。
- 直出投影（direct / direct_cached）：角色快照里的年龄改为按游戏时间现算的 `age`（给定生日时另带 `birthday: 'M月D日'`），不再发 `ageAnchor` 原值与冻结的 `customFields.age` / `customFields.birthday`。年龄对模型只读，不进任何补丁白名单。
- 新表 `createCustomItems`（Dexie v35）：**全局共享**，主键 `id`（`custom_<category>_<uuid8>`），索引 `category` / `updatedAt`；行形状 `CreateCustomItemRecord { id, category, name, createdAt, updatedAt, data: CatalogItem }`。逻辑键是「类别 + 名称」，同名再存替换旧行。玩家经捏人页写入，AI 不读不写；不随存档删除。进 `FullBackup`（可选字段：缺席 = 整表不动，`[]` = 清空），不进单存档导出。

## 原生角色与编年史字段补充（2026-10-31）

完整契约见 [原生角色与编年史](../../reference/character-system.md)，类型唯一来源为 `src/core/types/types-character.ts`。

| 实体／字段                                   | 所属与填写者                             | 规则                                                                                                                |
| -------------------------------------------- | ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `CharacterDefinition`                        | 作者内容；`characters` 分节              | 作者提供稳定 `id/name/profile/assets/past`，可选自然语言 `lore`；素材只存关联，过去保留时间精度                     |
| `SaveSlot.metadata.characterDefinitions`     | 代码建档冻结                             | 深拷贝所选定义；后续内容更新不覆盖本档                                                                              |
| `CharacterState.definition/introducedBy`     | 代码；存档私有                           | 初始定义副本、创建回合键；来源重映射随单存档导入，模型不填                                                          |
| `CharacterState.aliases/goals`               | 作者／主叙事                             | 字符串数组／字符串；当前叙事状态，按角色名字经 StateManager 更新                                                    |
| `CharacterChronicleEntry`                    | Dexie v31 `characterChronicle`；存档私有 | 代码生成 `id/saveId/characterId/source/order/createdAt`；模型给出 `title/summary/importance/impact/location/people` |
| `time`                                       | 模型粗略过去／代码本轮游戏时间           | `past + label` 或 `game + GameTime                                                                                  | null`；不拿写入时间冒充发生时间 |
| `origin/source/sourceText`                   | 代码绑定                                 | 作者／生成过去／游玩经历；绑定定义或完整回合来源与指纹，保留来源片段                                                |
| `SnapshotPayload.characterChronicle`         | 代码                                     | 与当前角色档案一起快照／恢复；旧快照缺席视为空                                                                      |
| `CreatePreset.enabledCharacterDefinitionIds` | 玩家选择                                 | 原生定义 ID 列表；已识别旧条目选择映射到新定义                                                                      |

名字仍是模型寻址键；新增别名匹配必须唯一，ID 由代码维护。经历通过独立的 `StateManager.commitCharacterUpdates` 受限入口提交，不增加任意历史改写 StatePatch。已保存条目全部可见，没有 `visibility/discovered` 字段。重要度为 0–10 整数，低于 7 不自动注入。

## Story v2 与路由字段补充（2026-10-06 修复同步）

- `WorldBook.lore`：`audiences: string[]`、可选 `section: fixed|region|turn`、`namespace/category`。`WorldBookEntry.extra.lore` 可覆盖 audiences/section，含稳定 `key`、`summary/aliases/category`、`required`、`dependsOn: string[]` 与声明式 `activation`（locations/characters/keywords/excludeKeywords）。显式空 audiences 不授权，依赖不授权。位置命中为**包含**判定（路径任一层级包含声明字串即命中，2026-10-10 裁定放宽，原为逐字相等；代码实现状态见交付说明）。
- 拆分来源 `extra.lore.source`：`parentKey`、`legacyUid`、非负 `part`；仅用于作者追溯与启用引用扩展，不推断记忆来源。内容包 `loreRoutingVersion: 1` 开启严格路由校验，旧包缺席使用作者历史声明映射。
- 测试档永久 `metadata.storyContextV2` 标记。消息 `storyTurnStatus?: pending|accepted|failed`、`storyTurnKey?` 和 `diagnostic?` 约束正式正文；`storyGameTime?` 保存原回合游戏时间事实，备份保留。旧无标记消息兼容，但 pending/failed/诊断不构成摘要来源。
- `StoryMemorySource` 共用 `sourceTurnKey`、完整有序 `sourceMessageIds` 及可选 `sourceFingerprint`。指纹仅有序角色/正文，不含物理 ID；旧 v2 缺指纹视为来源未知而非自动可信。生成、读取和锁内事务均复核；备份只重映射引用，指纹值不改。
- Dexie v27 `storyTurnSummaries` 保存全部有效摘要片段，可选 `characters/locations/topics: string[]` 与 `gameTimeRange: {start: GameTime|null,end: GameTime|null}`；缺失语义字段保持未知。v28 `storyArchives` 保存双层归档、覆盖片段及 `coveredSources`、`coveredSegmentFingerprints`，覆盖替换/缺失可保留 `invalidatedReason` 诊断，不猜测新覆盖映射。
- v29 `storyArchiveRetries` 保存原判断回合来源、`rawOutput`、归档草稿、覆盖来源/片段修订及可选原摘要草稿 `summaries`；重试绑定原回合，不用当前轮证据替代。成功删除，来源失效清理，覆盖替换失效保留。三张表随删档、回退、整库/单档备份处理，引用重映射含嵌套草稿；不从内容包转换历史记忆。
- `StoryLoreSelectionDiagnostics.decisions` 定位逐条选择/排除理由；原候选、依赖拒绝、区域路径/快照键保留。`StoryContextV2Diagnostics.budgetCategories` 分固定、总览、区域、摘要、原文、本轮资料、召回、事实/指引及输出预留；`budgetRemovals` 定位移除项及理由，保留五区字符数与 `outputReservedTokens`。这些是粗估/实际请求预留及调试信息，不是 provider usage。

完整消费边界见 [Story v2 交付说明](../../reference/story-v2-routing-delivery.md)。

> 版本: v1.0 草案 · 2026-07-16
> 定位: **理想态标准**。代码向本规范靠拢，不是本规范迁就代码。
> 背景: 2026-07-16 全量盘点发现 52 项字段/契约不一致（见附录 B），四大病根:
> ① id 无政府状态（六套 id 体系 + `player_1` 假 id）② "谁负责补字段"无约定
> ③ 同一概念多处存储（变量/快照/新闻/好感度全是双轨）④ AI↔翻译层↔StateManager 三层契约失配无人守门。
> 窗口期: 项目处于开发期，无真实玩家存档需要兼容，允许 breaking change 一次到位。

---

## 第 0 章 五条铁律（横切一切实体）

| #      | 铁律                         | 一句话                                                                                                                                                                                 |
| ------ | ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 铁律 1 | **逻辑键 = 名字**            | 角色 `(saveId, name)`、物品/技能/状态效果 `(所属角色, name)`、任务 `(saveId, name)`。UUID 降级为纯内部物理主键（仅角色保留），**永不出现在 AI 契约、StatePatch target、prompt 示例中** |
| 铁律 2 | **名字解析唯一入口**         | StateManager 提供 `resolveCharacter(name)` / 集合内按 name 查找的统一辅助，全引擎只此一处做名字→记录查找。解析失败必须进 `errors[]` 上浮，禁止静默 no-op                               |
| 铁律 3 | **字段分工**                 | AI 只填叙事字段（name/description/effects/rarity/…），Code 补账务字段（saveId/时间戳/数量合并/枚举归一化）。**AI 永远不产 id**                                                         |
| 铁律 4 | **每类数据唯一真源（SSOT）** | 每类数据只有一个家（见第 13 章 SSOT 总表）。发现双轨即为 bug                                                                                                                           |
| 铁律 5 | **枚举值统一中文、集中定义** | slot/type/rarity/quest.status/statusEffect.category 等枚举在 `src/core/content/field-enums.ts`（新建）一处定义，写入时统一做归一化校验                                                 |

> 📌 **2026-09-14 战斗 Agent 控制边界补记**：`combat_host` / `combat_enemy`、battle/session/
> decisionWindow、authorizedActor 与 allowedCommandKinds 都是 Code 协调器的调用上下文，不是
> AI 生成字段，也不进入 StatePatch 或存档实体。AI 仍只按展示名提交工具参数；Code 负责名字解析、
> 当前 actor/阶段/命令种类授权与最终 id 绑定。敌方看到的 HP 百分比、公开状态和已揭示技能是从
> 最新 Combat Kernel 投影出的临时只读视图，不建立第二份战斗真源，也不允许查询工具绕过同一策略。

---

## 第 1 章 存储拓扑（目标态）

**单 Dexie 库、多存档混住、行级 saveId 隔离**（沿用现有模式并做严）。换存档 = `activeSaveId` 指针切换 + `loadSave()` 读入 Pinia，零搬运。导出/导入仅为备份/分享功能。

### 1.1 表清单与身份声明（新表必须先在此登记身份）

| 表                                                                      | 身份         | 主键               | saveId                                          | 说明                                                                                                                       |
| ----------------------------------------------------------------------- | ------------ | ------------------ | ----------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `saves`                                                                 | 存档本体     | id (=saveId, UUID) | —                                               | SaveSlot                                                                                                                   |
| `characters`                                                            | **存档私有** | id (UUID, 内部)    | ✅ **一等字段+索引**（🆕 从 customFields 提升） | 角色（含内嵌物品/技能/状态）                                                                                               |
| `saveProfiles`                                                          | 存档私有     | saveId             | ✅ 主键即 saveId                                | 任务/时间/好感/FP/新闻/**变量**(🆕)                                                                                        |
| `messages`                                                              | 存档私有     | id (UUID)          | ✅ 一等+索引                                    | 对话唯一真源                                                                                                               |
| `memories`                                                              | 存档私有     | id                 | ✅ 一等+索引                                    | 记忆                                                                                                                       |
| `plotEvents` / `plotOutlines`                                           | 存档私有     | id                 | ✅ 一等+索引                                    | 剧情                                                                                                                       |
| `snapshots`                                                             | 存档私有     | id                 | ✅ 一等+索引                                    | 快照唯一真源                                                                                                               |
| `lorebooks` / `presets` / `settings` / `apiEndpoints` / `createPresets` | **全局共享** | id/key             | ❌ 不设                                         | 世界书/预设/设置/API 池                                                                                                    |
| `audioTracks` / `audioBlobs` / `audioPlaylists` / `audioHandles`        | **全局共享** | id                 | ❌ 不设                                         | 音频资源（见第 15 章）。非存档状态，不入 StatePatch，**不进备份格式**（`audioHandles` 另有一层原因：目录句柄只对本机有效） |
| `chats`                                                                 | ⚰️ v3 遗留   | id                 | —                                               | 标记废弃，迁移批次中删除 → ✅ **已删**（M1 / Dexie v9 的 `chats: null`，复核 2026-08-18）                                  |

> **§1.1 补登（复核 2026-08-18）**：本节自称「新表必须先在此登记身份」，但上表停在 Dexie v12（音频），
> 此后 v13-v22 新增的 13 张表从未登记。以下按同一表格式补登，**口径全部现读 `src/core/persistence/database.ts`**
> （`DB_VERSION = 22`；schema 自 v13 起改走 `withSchema(基线, 增量)` 的 delta 写法，v1-v12 原样冻结）。
> 补登不改上表的历史裁决，只是把缺席的行补齐。
>
> | 表                         | 身份           | 主键                     | saveId                                    | 版本 | 说明                                                                                                                                          |
> | -------------------------- | -------------- | ------------------------ | ----------------------------------------- | ---- | --------------------------------------------------------------------------------------------------------------------------------------------- |
> | `assetMeta` / `assetBlobs` | **全局共享**   | id                       | ❌ 不设                                   | v13  | 素材库元数据 / 字节（照音频四表分表）。**不进 `FullBackup`**，走独立 zip 导出                                                                 |
> | `worldBooks`               | **全局共享**   | id                       | ❌ 不设                                   | v14  | 世界书唯一真源（工坊 P0 迁出 localStorage；v1-v3 的 `lorebooks` 是死表）。进 `FullBackup`                                                     |
> | `workshopProjects`         | **全局共享**   | id                       | ❌ 不设                                   | v14  | 工坊项目生命周期元数据。进 `FullBackup`                                                                                                       |
> | `beautifierRules`          | **全局共享**   | id                       | ❌ 不设                                   | v15  | 只存**用户规则**；内置预设是派生缓存，纯内存不落库。进 `FullBackup`                                                                           |
> | `regexStorage`             | **全局共享**   | key                      | ❌ 不设                                   | v16  | 隔离正则的共享持久 KV（iframe 只能经同步镜像访问）。进 `FullBackup`                                                                           |
> | `sceneImages`              | **存档私有**   | id                       | ✅ 一等+索引（另有 `[saveId+messageId]`） | v17  | 情景插画元数据 = **配方**（prompt/seed/model/标题说明）。进 `FullBackup`；`deleteSaveSlot` 级联删                                             |
> | `sceneImageBlobs`          | 字节（随插画） | id（=`sceneImages.id`）  | ❌ 不设（按 id 批删）                     | v17  | 图片字节。**不进 `FullBackup`**（字节进 JSON 要 base64，同 `audioBlobs`/`assetBlobs` 口径）                                                   |
> | `imagePresets`             | **全局共享**   | key（`${kind}:${name}`） | ❌ 不设                                   | v17  | 角色视觉预设（**初始设定基线**）。**删存档刻意不删**；`kind==='location'` 的行已随 v18 废除。进 `FullBackup`                                  |
> | `characterAppearances`     | **存档私有**   | key                      | ✅ 一等+索引（另有 `name`）               | v19  | 角色外貌**会话副本**（AI 唯一写得到的外貌表）。与 `imagePresets` 刻意相反：随存档隔离、级联删，且**进 `FullBackup`**                          |
> | `contentPacks`             | **全局共享**   | packId                   | ❌ 不设                                   | v20  | 内容包安装持久化，payload 是整包。**不进 `FullBackup`**（备份会变成可转发的完整内容包 + 体积翻倍），一致性靠 `reconcilePackState()`           |
> | `mapBlobs`                 | **全局共享**   | url                      | ❌ 不设                                   | v21  | 地图图源字节本地缓存（同一图源按 url 天然去重）。**不进 `FullBackup`**；卸载 pack 刻意保留                                                    |
> | `snapshotPayloads`         | **存档私有**   | id（=`snapshots.id`）    | ✅ 一等+索引                              | v22  | 快照拆表：`snapshots` 只留元数据（`SnapshotMeta`），整档载荷（characters/saveProfile/plotEvents/**messages**）搬这里。进 `FullBackup`；级联删 |
>
> 🔴 两条随补登一起记下的现状（都不在原表的裁决范围内，但读本节的人会踩）：
>
> 1. **`snapshots` 行已经不是 §11.2 那个整体形状了**（v22，2026-08-17）——它现在是元数据行
>    `{id, saveId, createdAt, reason, turn, preview}`，`characters` / `saveProfile` 住 `snapshotPayloads`，
>    两张表**一对一同 id**。拆的理由是读放大（列快照/淘汰旧快照每回合都跑，却只用得上 turn/createdAt）。
>    §11.2 的**语义**（打快照 = 整份深拷贝 / 恢复 = 覆写 + 按 turn 截断对话）一字未变，变的只是落库分了两张表。
> 2. **`deleteSaveSlot` 现在级联 12 张表**（§1.2 规则 2 的现状口径）：snapshots / snapshotPayloads /
>    memories / plotEvents / plotOutlines / messages / characters / saveProfiles / saves /
>    sceneImages / sceneImageBlobs / characterAppearances，整段包在一个 Dexie 事务里。
>    `imagePresets` 刻意**不在**其中（全局基线）。
>
> **§1.1 补登（2026-09-18 复核）**：Dexie v25 增加一个设备本地全局表：
>
> | 表                    | 身份                 | 主键 | saveId  | 版本 | 说明                                                                                    |
> | --------------------- | -------------------- | ---- | ------- | ---- | --------------------------------------------------------------------------------------- |
> | `imageApiConnections` | **设备本地敏感配置** | id   | ❌ 不设 | v25  | NovelAI/ComfyUI 命名连接；与 `apiEndpoints` 一样不进普通整库/单档备份，旧备份导入不覆盖 |
>
> `apiEndpoints` 只接受 LLM / Embedding / Reranker 的显式 `kind + protocol` 联合；数据库升级与启动读取
> 都不自动补旧字段或搬运旧图像行。设备本地连接及其自定义请求体不得因整库导入、单档导入或恢复操作被覆盖。
>
> **§1.1 补登（2026-11-15，插件系统 v1）**：Dexie v36（`DB_VERSION = 34`，当日实读 `database.ts`）增加三张全局表：
>
> | 表            | 身份         | 主键              | saveId  | 版本 | 说明                                                                                                        |
> | ------------- | ------------ | ----------------- | ------- | ---- | ----------------------------------------------------------------------------------------------------------- |
> | `plugins`     | **全局共享** | id                | ❌ 不设 | v36  | 插件安装记录（manifest、内容哈希、联网哈希、安装确认、本机按存档确认）。**不进 `FullBackup`**；卸载即删     |
> | `pluginFiles` | **全局共享** | `[pluginId+path]` | ❌ 不设 | v36  | 插件包文件字节（另有 `pluginId` 索引）。**不进 `FullBackup`**（Q6：备份不夹带可执行的第三方代码）；卸载即删 |
> | `pluginKv`    | **全局共享** | `[pluginId+key]`  | ❌ 不设 | v36  | 插件的全局数据（跨存档，不随回退，每插件 1MB）。**进 `FullBackup`**；卸载即删                               |
>
> 插件的存档数据不另建表，住 `SaveProfile.worldFlags.plugins` / `pluginNotes`（见文首「插件系统字段补充」）。

### 1.2 隔离三规则

1. 每张存档私有表 saveId 必为**一等字段 + Dexie 索引**。谁写入谁负责带上，禁止塞 `customFields`。
2. `deleteSaveSlot(saveId)` 必须级联清空**全部**私有表（含 characters，修现状 #9）。
3. 所有"当前存档数据"查询必须带 saveId 过滤；`$char.getNpcs(saveId)` 等接口的 saveId 参数必须真正生效（修 #30）。

### 1.3 存档导出/导入（备份格式）

```jsonc
{ "formatVersion": 1, "exportedAt": "...",
  "save": {...}, "characters": [...], "saveProfile": {...},
  "messages": [...], "memories": [...], "plotEvents": [...], "snapshots": [...] }
```

导入时**重新生成 saveId** 及所有内部 UUID，防撞车。整库备份（`exportAllData`）另存，两者并存。

> **§1.3 复核（2026-08-18）—— 与「存档互传」实装对账（2026-08-15 交付）**：
> 单存档导出/导入已实装，落在 `src/core/persistence/session-backup.ts`
> （`exportSessionSave` / `checkSessionSaveDependencies` / `importSessionSave`）。
> 「重发全部 id」与「两者并存」两条**照本节执行**（不重发 id 的败法是第二次导入静默覆盖第一次），
> 但**顶层形状与本节草案不同**，以代码为准：
>
> - 🔴 **没有 `formatVersion` 字段**。两种备份的版本戳都叫 `version`，值是 `DB_VERSION`（当前 **22**），
>   不是本节写的 `formatVersion: 1`。导入侧**只拿它做一个方向的判断**：戳 > 本机 `DB_VERSION` 直接拒
>   （`assertBackupNotFromFuture`：备份比本机新，导进来是一批读不出来的残档）；戳更老或缺席照旧原样导入
>   （老备份必须永远导得进来）。
>   ⚠️ 与之同名不同物的还有一个 `formatVersion`：那是**内容包**（`ContentPack`）的格式版本，唯一合法值是 `1`
>   （`content-source.ts` 的 `CURRENT_PACK_FORMAT_VERSION`），与存档备份无关，别互相换算。
> - 单存档备份多一个**结构判据字段** `kind: 'fated-poem-session-save'` —— 整库导入的判据
>   （`isFullBackupFile`）靠它把两条路分开：光看「`version` 是数字」会把角色卡/预设/社区 JSON 全放行，
>   而整库导入的下一步对字段缺席是容忍的，判据松一格的代价是把用户整个库清空。
> - 载荷键名与本节草案有出入：`saveProfile` → **`profile`**，且随子系统扩到
>   `plotOutlines` / `sceneImages`（**只有元数据，字节永不随行**）/ `characterAppearances` /
>   `snapshotPayloads`（v22 拆表；旧备份整份内嵌，导入侧按**载荷字段在不在**归一化，**不看版本号**）。
> - 多一份本节没有的东西：**内容依赖清单** `dependencies`（内容包 / 世界书条目 token / 工坊项目 /
>   story 预设），供导入前只读体检 `checkSessionSaveDependencies`。🔴 体检**永不因内容缺失而抛错**，
>   缺内容照样导得进，措辞一律陈述不阻拦（`src/ui/lib/session-import-messages.ts` 是那句话的唯一来源）。

---

## 第 2 章 角色 Character

**键规则**: 逻辑键 `(saveId, name)`，同存档内名字唯一。物理主键 UUID 仅内部使用。
**存储**: `characters` 表，一角色一条大记录，物品/技能/状态效果内嵌其下。

### 2.1 字段表

| 字段                                                | 类型                                 | 必填 | 谁填                       | 说明                                                                                                               |
| --------------------------------------------------- | ------------------------------------ | ---- | -------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| id                                                  | string (UUID)                        | ✅   | **Code**                   | 内部物理主键，不出现在 AI 契约                                                                                     |
| saveId                                              | string                               | ✅   | **Code**（落库层强制注入） | 🆕 一等字段                                                                                                        |
| name                                                | string                               | ✅   | AI/玩家                    | **逻辑键**。同存档唯一，写入时查重                                                                                 |
| type                                                | 'player'\|'npc'\|'monster'\|'summon' | ✅   | Code/AI                    |                                                                                                                    |
| quantity                                            | number                               | 可选 | Code                       | 🆕 **怪物集群数**（哥布林 ×3 = 一条记录）。仅 type='monster'/'summon' 使用，缺省=1                                 |
| race / identity[] / occupation[]                    | string / string[]                    | ✅   | AI                         |                                                                                                                    |
| tier / tierName / level / totalExp / expToNext      | number/string                        | ✅   | Code 校验                  | 数值约束走 validate.ts                                                                                             |
| attributes {str,dex,con,int,spi} / freeAttrPoints   | number                               | ✅   | Code 校验                  |                                                                                                                    |
| hp/maxHp/mp/maxMp/sp/maxSp / money                  | number                               | ✅   | Code                       |                                                                                                                    |
| ascension                                           | 结构不变                             | ✅   | AI+Code                    | ⚠️ 修改必须走 update_character，禁走变量（修 #12）                                                                 |
| inventory[]                                         | Item[]                               | ✅   | 见第 3 章                  | **物品唯一容器**（装备也在这，见 equippedSlot）                                                                    |
| ~~equipment[]~~                                     | —                                    | —    | —                          | ⚰️ **退役**（EquipmentSlot 类型删除）                                                                              |
| skills[]                                            | Skill[]                              | ✅   | 见第 4 章                  |                                                                                                                    |
| statusEffects[]                                     | StatusEffect[]                       | ✅   | 见第 5 章                  |                                                                                                                    |
| location / present / currentAction / adventurerRank | string/boolean                       | ✅   | AI                         | location(地理)与present(在场)分离；present严格===true判断；角色进出场景由vars_update切换                           |
| bloodlineIds[]                                      | string[]                             | 可选 | Code                       |                                                                                                                    |
| appearance / background / personality / gender      | string                               | 可选 | AI/玩家                    | 🆕 **从 customFields 升正式字段**。同义分裂裁决: physics→appearance、backstory→background、clothing→outfit（见下） |
| outfit / thoughts                                   | string                               | 可选 | AI                         | 🆕 升正式字段（服装/心里话）                                                                                       |
| customFields                                        | Record<string,any>                   | ✅   | —                          | 仅存真扩展数据（destinyCoreId/destinyPoints/age/likes/faction 等），**禁止再放 saveId 及上述已升级字段**           |

### 2.2 生命周期规则

- **玩家/持久 NPC**: 创角/char_gen 链创建，长期存在。名字冲突时 char_gen 必须改名后再落库。
- **怪物/召唤物 = 临时实体**: 带 quantity，战斗中减员改 quantity，**死亡或战斗结束即整条删除**（`remove_character`）。
- **改名**: 唯一途径是 `rename_character` 操作（Code 同步迁移 affections key 等按名引用）。不为改名设计其他机制。
- **别名解析**: `resolveCharacter('主角'|'玩家')` → 返回 type='player' 的角色（AI 常用称呼兜底）。

### 2.3 StatePatch 速查（本实体相关 op）

| op                           | target              | value / amount 形状                                                                                |
| ---------------------------- | ------------------- | -------------------------------------------------------------------------------------------------- |
| add_character                | `characters.<名字>` | 角色对象（无 id/saveId，**Code 补**）                                                              |
| remove_character 🆕          | `characters.<名字>` | — （怪物清场/删除用）                                                                              |
| rename_character 🆕          | `characters.<旧名>` | `"<新名>"`                                                                                         |
| update_character             | `characters.<名字>` | 部分字段对象。**白名单校验：禁止数组字段**（inventory/skills/statusEffects 必须走专用 op，修 #21） |
| set_hp/mp/sp、delta_hp/mp/sp | `characters.<名字>` | number（不变，仅 target 改名字）                                                                   |
| set_location                 | `characters.<名字>` | string                                                                                             |

---

## 第 3 章 物品 Item（含装备状态）

**键规则**: 同一角色下 `name` 唯一；同名写入 = **数量合并**。**物品无 id**（🆕 InventoryItem.id 退役）。
**存储**: `CharacterState.inventory[]`（内嵌，无独立表）。
**核心设计**: 装备不是独立实体，**是物品的一种状态**——`equippedSlot` 有值 = 穿在身上，null = 躺背包。穿脱 = 改一个字段，零搬运（根除 #7/#10/#41）。

### 3.1 字段表

| 字段                       | 类型                                         | 必填 | 谁填                | 说明                                                                           |
| -------------------------- | -------------------------------------------- | ---- | ------------------- | ------------------------------------------------------------------------------ |
| name                       | string                                       | ✅   | AI                  | **逻辑键**                                                                     |
| quantity                   | number                                       | ✅   | Code 归一           | 缺省=1；同名合并累加                                                           |
| equippedSlot               | slot枚举 \| null                             | ✅   | AI 提名 + Code 校验 | 🆕 null=背包。**堆叠与穿戴互斥**: quantity>1 不可直接穿，需先拆 1 个为独立记录 |
| type                       | '装备'\|'消耗品'\|'材料'\|'任务物品'\|'特殊' | 可选 | AI                  | 中文枚举（裁决 #38 三套取值）                                                  |
| rarity                     | 7级品质（普通~唯一）                         | 可选 | AI                  | **quality 字段废除，统一 rarity**（修 #39）                                    |
| description                | string                                       | 可选 | AI                  |                                                                                |
| stats                      | Record<string,number>                        | 可选 | AI                  | 属性加成（穿戴时生效）                                                         |
| durability / maxDurability | number                                       | 可选 | AI+Code             |                                                                                |
| effects                    | Record<词条名,中文描述>                      | 可选 | AI                  |                                                                                |
| scripts                    | Record<脚本名,代码>                          | 可选 | AI                  |                                                                                |
| data                       | Record<string,any>                           | 可选 | —                   | 扩展                                                                           |

### 3.2 slot 枚举（集中定义于 field-enums.ts，中文，对齐世界书装备条目）

`'武器' | '副手' | '头部' | '身体' | '手部' | '脚部' | '腰带' | '饰品'`
（英文 slot 全面退役，修 #37。一槽一件，穿入已占用槽 = 旧装备自动 `equippedSlot=null`。）

### 3.3 StatePatch 速查

| op               | target                | value / amount 形状                                                                                         |
| ---------------- | --------------------- | ----------------------------------------------------------------------------------------------------------- |
| add_item         | `characters.<角色名>` | `{name(必), quantity?, type?, rarity?, description?, stats?, effects?, scripts?, equippedSlot?}` — 同名合并 |
| remove_item      | `characters.<角色名>` | `{name(必), quantity?}` 缺省扣 1；**找不到 → errors[] 上浮**（不再静默，修 #5/#35）                         |
| equip_item       | `characters.<角色名>` | `{name(必), slot(必)}` → 设 equippedSlot（原 itemId 语义废除，修 #23）                                      |
| unequip_item     | `characters.<角色名>` | `{name(必)}` → 清 equippedSlot（原 slot-only 语义废除，修 #24）                                             |
| update_item 🆕   | `characters.<角色名>` | `{name(必), changes:{...}}`（替代 items.modify 的假字段污染，修 #21）                                       |
| transfer_item 🆕 | `characters.<甲>`     | `{name(必), to:'<乙名>', quantity?}` — Code 原子执行 扣甲+加乙（修 #5 transfer 断裂）                       |

**禁止**: AI 产物品 id ❌ · 英文 slot ❌ · quality 字段 ❌ · `itemgen_*`/`craft_*`/`varsupd_*` 前缀 id 全部退役 ❌

---

## 第 4 章 技能 Skill

**键规则**: 同一角色下 name 唯一（🆕 Skill.id 退役）。技能不可穿戴、不可堆叠（与物品的本质区别）。
**存储**: `CharacterState.skills[]`。

| 字段                                 | 类型                  | 必填 | 谁填         |
| ------------------------------------ | --------------------- | ---- | ------------ |
| name                                 | string                | ✅   | AI（逻辑键） |
| description                          | string                | ✅   | AI           |
| type                                 | 'active'\|'passive'   | ✅   | AI           |
| cost {type:'HP'\|'MP'\|'SP', amount} | 可选                  | AI   |
| cooldown / maxCooldown / level       | number                | 可选 | AI+Code      |
| effects / scripts                    | Record<string,string> | 可选 | AI           |
| rarity                               | 7级品质（普通~唯一）  | 可选 | AI           |

> 📌 **2026-09-11 新增 `rarity`**（技能品质，与物品 `rarity` 同名同义）：来源是 item_gen 的
> `<skill quality="...">`（对齐 `<equip quality>`），落库前经 `normalizeRarity` 归一（英文码也认）。
> 缺省 = 未定，**UI 不得编造** —— `ItemsPanel.qualityOf` 曾对技能硬编码返回「史诗」，导致开局写着
> 「优良/稀有/普通」的技能一律显示史诗。开局初始技能照 `request_dispatcher` 的 `<item_gen_request>`
> 正文里标明的品质原样填。

**StatePatch**: `add_skill` value=`{name,...}`（同名 = 覆盖升级，Code 不再要求 id，修 #4）；`update_skill` value=`{name, changes}`；`remove_skill` 🆕 value=`{name}`（替代 `{removeSkill:...}` 假字段，修 #21）。

---

## 第 5 章 状态效果 StatusEffect

**键规则**: 同一角色下 name 唯一（🆕 id 退役）。同名再施加 = 按 stackable/maxStacks 叠层。
**存储**: `CharacterState.statusEffects[]`（独立第三集合——它既不是物品也不是技能）。

| 字段                                                                   | 类型                   | 必填     | 谁填                       |
| ---------------------------------------------------------------------- | ---------------------- | -------- | -------------------------- |
| name                                                                   | string                 | ✅       | AI（逻辑键）               |
| description / source                                                   | string                 | ✅       | AI                         |
| category                                                               | '增益'\|'减益'\|'特殊' | ✅       | AI                         |
| stacks / maxStacks / stackable                                         | number/boolean         | stacks✅ | Code 归一（缺省 stacks=1） |
| remainingTime                                                          | number\|null           | ✅       | AI（null=永久）            |
| timeUnit                                                               | '回合'\|'分钟'\|'小时' | ✅       | AI                         |
| effects                                                                | Record<string,number>  | ✅       | AI                         |
| effectDescriptions / scripts / onApply / onTick / onRemove / onTrigger | 可选                   | AI       |

**StatePatch**: `add_status_effect` value=`{name,...}`（Code 不再要求 id——根除 #4 "必 throw"）；`remove_status_effect` value=`{name}`（按名删，修 #22 按 id 匹配永删不掉）。时间结算（applyTimeAdvance）按 name 匹配删除。

---

## 第 6 章 任务 Quest

**键规则**: `(saveId, 任务名)`。任务名即主键（现状即如此，予以确认）。改名 = 删旧建新。
**存储**: `SaveProfile.quests: Record<任务名, Quest>`。

| 字段                                   | 类型                               | 必填 | 谁填                                                |
| -------------------------------------- | ---------------------------------- | ---- | --------------------------------------------------- |
| status                                 | '进行中'\|'已完成'\|'失败'\|'搁置' | ✅   | AI 提名 + **Code 归一化**（自由字符串废除，修 #32） |
| priority                               | '低'\|'中'\|'高'                   | ✅   | AI                                                  |
| progress / detail / objective / reward | string                             | ✅   | AI                                                  |

**StatePatch**: `update_quest` value=`{name(必), ...fields}`（upsert）；`remove_quest` value=`{name}`（统一对象形状，裁决 #40 形态不一致）。
**AI 契约补课**: vars_update systemPrompt **必须显式教 quests 输出格式**（`<json>{quests:{upsert:[...],remove:[...]}}` + 示例），不能只靠自检清单暗示（修 #25）。

---

## 第 7 章 好感度 Affection & 关系数据

**SSOT 裁决**（修 #15/#44 双轨）: 好感度数值唯一真源 = `SaveProfile.affections`，**key = 角色名**（原 characterId 语义废除）；范围 [-100,+100]，Code clamp。心里话唯一真源 = `Character.thoughts`（第 2 章正式字段）。变量里的"关系列表[角色名].affinity/心里话"整体退役。

**StatePatch**: `set_affection` 🆕 target=`affections.<角色名>` value=number；`delta_affection` 🆕 同 target amount=number。
**接线**: vars_update 输出格式增加 affections 键（这是修"好感度恒 0"的前提，本规范先定形状）。
**联动**: `rename_character` 自动迁移 affections key。

---

## 第 8 章 存档 Profile（FP / 新闻 / 成就 / 契约 / 时间）

**存储**: `saveProfiles` 表，主键=saveId，惰性创建（现状确认）。

| 字段                     | 类型                     | SSOT 裁决 / 说明                                                                                                                                                                                                               |
| ------------------------ | ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| fp / fpHistory           | number / FPTransaction[] | 结构不变（FPTransaction.id 由 Code 生成，保留——审计流水需要）。接线（fp-system→管线）列入待办，不属本规范                                                                                                                      |
| quests                   | Record<任务名,Quest>     | 见第 6 章                                                                                                                                                                                                                      |
| affections               | Record<角色名,number>    | 见第 7 章                                                                                                                                                                                                                      |
| gameTime                 | GameTime                 | ✅ 唯一真源确认。修 weekday 往返 bug（#31: '周日'→7→'周六'漂移）                                                                                                                                                               |
| news                     | NewsItem[]               | **唯一真源 = 此处**（修 #16 双轨）: dispatcher 输出的世界新闻由 orchestrator 翻译为 `add_news` 🆕 patch（value=`{title, content, category}`，Code 补 id/publishedAt/read=false）写入此处；变量里的"世界新闻"/sys.news 路径退役 |
| contracts / achievements | 结构不变                 | 接线待办                                                                                                                                                                                                                       |
| variables                | Record<string,any>       | 🆕 **变量的新家**（见第 12 章；从快照寄生迁出，修 #1/#33）                                                                                                                                                                     |
| worldFlags               | Record<string,any>       | 保留（mapMarkers 等）。与 variables 分工: worldFlags=Code 写的引擎标志，variables=AI 写的叙事变量                                                                                                                              |
| focusQuest               | string                   | UI 修改必须回写（修 #14）                                                                                                                                                                                                      |

**📌 2026-09-09 补注（主线细化层 / ADR-35）**: `worldFlags.plotThreads` = `{ nodes: Record<节点名,
PlotThreadNode>, lastAdvancedTurn?, lastCommittedTurn? }`。照 `randomEvents` / `mapFacts` 事实态
先例：零新 Dexie 表、按**节点名**寻址（AI 永不产 id 的继续）、永不随 packStamp 清空、随
saveProfiles 进 FullBackup / 单档互传 / 快照恢复。写入口 = `save-profile.commitPlotThreadTurn`
（锁内重读窄写 + lastCommittedTurn 幂等），节点形状与 reducer 见 `plot-threads.ts`。

**🔴 铁律 5（中文枚举集中定义）的明确例外**: `PlotThreadNode.status` 存**英文四值**
（`active/dormant/resolved/dissolved`）、`visibility` 存 `hidden/revealed` —— 这是设计
（2026-09-07 主线细化层）的显式选择：状态由 Code reducer 判据消费、AI 输出契约也按英文设计。
中文显示映射**集中定义一次**在 `plot-threads.ts` 的 `PLOT_THREAD_STATUS_LABELS` /
`plotThreadStatusLabel()`，UI 与模板层引用它，禁止任何写入口各自翻译。

---

## 第 9 章 记忆 Memory & 剧情 Plot

**结构健康，予以确认**: MemoryRecord / PlotEvent / PlotOutline 字段与 saveId 一等索引模式不变。
**id**: 内部生成（MEM 自增 / UUID），不出现在 AI 契约（AI 通过 keywords/content 交互）。
**清理**: `relatedPlotEventId`（@deprecated）删除；PlotOutline version 原地覆盖与 getLatestPlotOutline 排序的语义冗余二选一（裁决: 保留 version 递增，删除排序依赖）。
**范围外标注**: memory_summary 输出未持久化（#3）、plot 管线 mode:'off'（#18）属**管线接线**问题，不是字段问题——本规范只锁定它们落库时的形状，接线单独立项。

> 📌 2026-09-16 更正：记忆召回现使用显式 `llm` / `embedding` 模式，不再在运行期按模型名猜测。
> 向量空间由 Embedding 源 ID、规范化 URL、实际模型、维度及不含 Key 的规范化参数指纹共同标识；
> Key 轮换不制造新空间，模型或影响向量的参数变化会隔离旧向量。可选 Reranker 只重排有数量与总字符
> 上限的本地候选池；绑定失效或上游失败返回非致命诊断并按本地重要度/时效兜底，不自动换源或重嵌入。

---

## 第 10 章 消息 ChatMessage

**SSOT**: `messages` 表 = 对话唯一真源（append-only）。`chats` v3 表废弃删除（#46）。

| 字段                                             | 裁决                                                                                                                                                   |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| id / saveId / role / content / timestamp         | 保留。saveId 必填（persistMessage 非空断言改为前置校验，activeSaveId 为 null 时拒绝写入并报错，修 #13）                                                |
| turn                                             | 保留（一问一答共享同一 turn，语义确认）。快照恢复的截断游标                                                                                            |
| systemEvent                                      | 保留（系统卡片）                                                                                                                                       |
| preRewriteContent?                               | 🆕 2026-11-14（GAME-07）可选。assistant 正文被「润色」改写前的原文，供「还原润色前」；多次润色只保留**第一次**的原文，还原后删除。不进任何提示词与摘要 |
| ~~variablesAfter / metadata / apiUsed / parsed~~ | ⚰️ 死字段全部删除（修 #33/#48）                                                                                                                        |

---

## 第 11 章 存档槽 SaveSlot & 快照 Snapshot

### 11.1 SaveSlot

| 字段                                                                                                             | 裁决                                                                                             |
| ---------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| id (=saveId) / name / slot / createdAt / updatedAt                                                               | 保留。slot 多槽位实现列入待办                                                                    |
| ~~snapshots[]（内嵌数组）~~                                                                                      | ⚰️ **删除**（快照唯一真源 = snapshots 表，修 #2 双轨死路径）                                     |
| activeSnapshotId                                                                                                 | 保留，指向 snapshots **表**记录                                                                  |
| metadata.characterName / userName / totalTurns / openingPrompt / openingPromptConsumed / enabledWorldBookEntries | 保留。totalTurns 语义修正: **每对话轮 +1**（由管线在轮结束时递增，不再每 commit +1，修 #27）     |
| metadata.gameStartTime                                                                                           | 语义裁决: **现实时间**（创档时刻，ISO 串）。游戏内时间只住 saveProfile.gameTime（修 #42 双语义） |
| ~~metadata.description~~                                                                                         | ⚰️ 删除（塞 JSON 无人读，#47；destinyCoreId 等移入玩家角色 customFields）                        |

### 11.2 Snapshot（整体重定义，修 #1/#2/#28）

```ts
interface Snapshot {
  id: string; // Code 生成 UUID
  saveId: string; // 一等字段
  createdAt: number; // 现实时间戳
  reason: 'turn' | 'manual' | 'pre-combat'; // 触发原因
  turn: number; // 对话回合游标（恢复时截断 messages 用）
  characters: CharacterState[]; // 深拷贝
  saveProfile: SaveProfile; // 深拷贝（含任务/时间/好感/变量——变量自然随行）
}
```

- **打快照** = 整份深拷贝（不再是硬编码空体）。触发: 每对话轮管线完成后一次（reason='turn'），滚动保留上限 30（读 AppSettings.maxSnapshotsPerSave，不再私藏常量）。
- **恢复快照** = ① characters + saveProfile 整体覆写当前存档 ② `messages` 表删除 `turn > 快照.turn` 的行（对话一起回滚，不做增量合并）。
- 快照**不存对话副本**（messages 是 SSOT，游标足矣——铁律 4）。
- ~~Snapshot.variables / messageIds / memoryIds / gameTime(现实时间)~~ 旧字段废除。

---

## 第 12 章 变量 Variables

**SSOT 裁决**: 变量唯一真源 = `SaveProfile.variables`（🆕），彻底告别"寄生最新快照"（修 #1 静默丢弃 + 空快照重置 + #33 双轨）。

- 命名空间: `user.*` / `sys.*` 前缀隔离（沿用既有约定）。
- 读: `getCurrentVariables()` 改读 saveProfile；写: `set/delta/remove/move/insert_variable` 五个 op 形状不变，落点改 saveProfile。
- 快照拍照时随 saveProfile 深拷贝自然入照，恢复时自然还原——零额外机制。
- `variables.关系列表` / `variables.世界新闻` 等旧路径按第 7/8 章裁决退役，namespace-normalizer 同步清理。

---

## 第 13 章 SSOT 总表（速查）

| 数据                                  | 唯一真源                                                                                                                 | 被裁掉的双轨                                                                                                            |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------- |
| 角色状态（含物品/技能/状态效果）      | `characters` 表                                                                                                          | ascension/exp 走变量的路径（#12）                                                                                       |
| 装备状态                              | `Item.equippedSlot`                                                                                                      | equipment[] 独立数组                                                                                                    |
| 任务 / 时间 / 好感 / FP / 新闻 / 变量 | `saveProfiles` 表                                                                                                        | 变量寄生快照、新闻走变量、关系列表 affinity                                                                             |
| 对话                                  | `messages` 表                                                                                                            | chats v3 表、快照内对话副本（从未有，明令禁止）                                                                         |
| 快照                                  | `snapshots` 表                                                                                                           | SaveSlot.snapshots 内嵌数组                                                                                             |
| 记忆 / 剧情                           | `memories` / `plotEvents` / `plotOutlines` 表                                                                            | —                                                                                                                       |
| 主线细化事件线（2026-09-09）          | `SaveProfile.worldFlags.plotThreads`（按节点名寻址；零新表）                                                             | 不混入 `plotEvents`（title 寻址契约）/ 不建边表（边由 foreshadows/payoffs 推导）/ 不占记忆                              |
| 全局配置                              | `settings` / `lorebooks` / `presets` / `apiEndpoints`                                                                    | —                                                                                                                       |
| 音频资源                              | `audioTracks`（元数据）/ `audioBlobs`（`source='blob'` 的字节）/ `audioPlaylists` / `audioHandles`（音乐文件夹目录句柄） | 音量等混音设置归 `settings`，不重复存在音轨上；`source='file'` 的字节唯一真源是用户磁盘上的文件夹，库里只存目录不存拷贝 |

---

## 第 14 章 AI 契约对齐要求（prompt 侧必改项）

1. **所有 prompt 示例中的 id 一律替换为名字**: `player_1` / `npc_guard_01` 全部退役，示例改用 `"理查德"` 之类的名字（agent-config.json vars_update/request_dispatcher/item_gen + agent-templates.ts:182 fixedExamples）。
2. vars_update `<json>` schema 增补: `quests` 键（第 6 章）、`affections` 键（第 7 章）；characters.* 的 `id` 字段更名为 `name`。
3. item_gen `<item_result>` XML 维持无 id 设计 ✅（现状正确），slot/type 枚举与 field-enums.ts 对齐。
4. request_dispatcher: 删除死掉的 delta 分支约定或补教（裁决: **删除**，orchestrator 同步删 #26 死分支）；`<item_gen_request>` 的 owner 属性写**角色名**。
5. 翻译层（orchestrator/三条侧链）按第 2-8 章 StatePatch 速查表重写，Code 负责: 名字解析、枚举归一、quantity 缺省、saveId 注入。

---

## 第 15 章 音频资源 AudioTrack / AudioBlobRecord / AudioPlaylist / AudioHandleRecord

> 新增于 2026-07-26（音频系统 v1）。设计原文见 `docs/archive/planning/2026-07-26-audio-system-design.md`。
> 增补于 2026-07-27（本地音乐文件夹）：`docs/archive/planning/2026-07-27-audio-local-files-addendum.md`。
> **定位**: 这是 **UI / 资源实体**，不是游戏状态——它既不进 StatePatch，也不是存档状态。
> 因此它不受"逻辑键 = 名字"（铁律 1）约束，仍用 id 作主键；而这与铁律 3「**AI 永不产 id**」
> 并不冲突: AI 侧唯一的寻址方式是**标签**（`playByTag(tag)`），AI 从头到尾看不到也写不出音轨 id。

**键规则**: `id`（string，纯内部物理主键）。内置音轨的 id 来自 `public/audio/manifest.json`，用户上传音轨的 id 由 Code 生成。`AudioBlobRecord.id` 与 `source='blob'` 的 `AudioTrack.id` 一一对应（`'file'` / `'builtin'` 音轨无 blob 行）。音轨改名不影响 id。`AudioHandleRecord` 另用固定字面量键，不与音轨 id 同名空间。

**存储**: 四张表，身份均为**全局共享**（不设 saveId）：

| 表               | 内容                                           | 为什么分开                                                                                                                                     |
| ---------------- | ---------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `audioTracks`    | 元数据，KB 级                                  | IndexedDB **无列投影**——字节若与元数据同行，`toArray()`（画音频库列表的那个查询）会把整库音频拉进内存。5 首无感，50 首灾难，且随库增长静默劣化 |
| `audioBlobs`     | 纯 `id → blob`                                 | 只在**播放时**读取；仅 `source='blob'` 的音轨有行                                                                                              |
| `audioPlaylists` | 有序 trackIds                                  | 播放列表是音序器概念，只收 `kind === 'music'` 的音轨                                                                                           |
| `audioHandles`   | 持久化的 `FileSystemDirectoryHandle`（🆕 v12） | 句柄是可结构化克隆但**非 JSON**，只能存 IndexedDB，进不了 `settings`/`localStorage`                                                            |

上传/删除是**同一事务内的两表写**，删除时清理孤儿 blob 并从各播放列表剔除悬挂 id。

**三种字节后端并存**（Store 的 `loadBlob` 按 `source` 分流，引擎侧只见一个注入缝）：

| `source`    | 字节住在               | 何时使用                                                     |
| ----------- | ---------------------- | ------------------------------------------------------------ |
| `'file'`    | 用户磁盘上的音乐文件夹 | 浏览器支持 File System Access（仅 Chromium）                 |
| `'blob'`    | `audioBlobs` 表        | 无 File System Access 的兜底路径；既有音轨永不迁移、永不删除 |
| `'builtin'` | `public/audio/`        | 内置 manifest 条目（不变）                                   |

**字段表 — AudioTrack**

| 字段                  | 类型                        | 必填 | 谁填            | 说明                                                                                                                                  |
| --------------------- | --------------------------- | ---- | --------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| id                    | string                      | ✅   | Code / manifest | 物理主键，不出现在任何 AI 契约                                                                                                        |
| name                  | string                      | ✅   | 玩家 / manifest | 显示名                                                                                                                                |
| kind                  | `'music'\|'sfx'`            | ✅   | 玩家 / manifest | 决定走音序通道还是声池；**可能填错**，故体积门禁独立于本字段兜底                                                                      |
| source                | `'blob'\|'builtin'\|'file'` | ✅   | Code            | `'file'` 🆕 2026-07-27；仍无 `'url'`（远程音源整类砍掉，见设计 §13）；日后新增纯属加法                                                |
| url                   | string                      | —    | Code            | 仅 `source='builtin'`: manifest 中的相对路径                                                                                          |
| relativePath          | string                      | —    | Code            | 🆕 仅 `source='file'`: 音乐文件夹内的文件名（目录句柄另存 `audioHandles`，不挂在音轨行上）                                            |
| missing               | boolean                     | —    | Code            | 🆕 仅 `source='file'`: 上次扫描时文件已不在。**标记而非删除**——标签/`kind`/播放列表位是玩家的整理成果，必须挺过文件临时移动或硬盘拔出 |
| mimeType / size       | string / number             | —    | Code            | 压缩后字节数                                                                                                                          |
| duration              | number                      | —    | Code            | 秒，首次加载后回填                                                                                                                    |
| tags                  | string[]                    | ✅   | 玩家 / manifest | 场景标签。**AI 侧唯一寻址方式**                                                                                                       |
| builtin               | boolean                     | —    | Code            | true = 不可删除，只可隐藏                                                                                                             |
| createdAt / updatedAt | number                      | ✅   | Code            | 账务字段                                                                                                                              |

**字段表 — AudioBlobRecord**

| 字段 | 类型   | 必填 | 谁填         | 说明                                                      |
| ---- | ------ | ---- | ------------ | --------------------------------------------------------- |
| id   | string | ✅   | Code         | `=== AudioTrack.id`                                       |
| blob | Blob   | ✅   | 玩家（上传） | 原始压缩字节；仅播放时读；仅 `source='blob'` 的音轨有此行 |

**字段表 — AudioHandleRecord**（🆕 2026-07-27）

| 字段    | 类型                      | 必填 | 谁填             | 说明                                                                                                                                    |
| ------- | ------------------------- | ---- | ---------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| id      | string                    | ✅   | Code             | 固定字面量键，当前只有一行 `'library-root'`（模型是**一个**音乐文件夹，非按文件发句柄）                                                 |
| handle  | FileSystemDirectoryHandle | ✅   | 玩家（选择目录） | 结构化克隆存库。权限**不跨浏览器重启**：启动后 `queryPermission()` 通常回 `'prompt'`，重新授权需用户手势，不可在 `onMounted` 里静默重试 |
| addedAt | number                    | ✅   | Code             | 账务字段                                                                                                                                |

**字段表 — AudioPlaylist**

| 字段                  | 类型     | 必填 | 谁填 | 说明                                                                      |
| --------------------- | -------- | ---- | ---- | ------------------------------------------------------------------------- |
| id                    | string   | ✅   | Code | 物理主键                                                                  |
| name                  | string   | ✅   | 玩家 | 显示名                                                                    |
| trackIds              | string[] | ✅   | 玩家 | **有序**；音轨删除时剔除悬挂 id。随机播放在副本上洗牌，存储顺序永不被改写 |
| createdAt / updatedAt | number   | ✅   | Code | 账务字段                                                                  |

**引用关系**: `AudioPlaylist.trackIds` → `AudioTrack.id`；`AudioBlobRecord.id` → `AudioTrack.id`；`AudioTrack.relativePath` → `audioHandles['library-root']` 目录下的文件名（跨表软引用，解析不到即置 `missing`）。音轨改名（改 `name`）**不需要迁移任何引用**——引用一律走 id，这正是本实体不适用铁律 1 的原因：它没有"按名寻址"的消费方。

**StatePatch 速查**: **无**。音频资源不产生任何 StatePatch op，不经 StateManager，不进快照，不进 `SaveProfile`。AudioManager 本身也**从不碰 Dexie**——CRUD 归 `database.ts`，Manager 只消费内存数组、被喂入 blob。

**混音设置的家**: 主/通道音量、静音、循环、随机、上次播放列表等属于**环境属性而非虚构状态**，唯一真源是全局 `settings`（`audioMasterVolume` / `audioMusicVolume` / `audioSfxVolume` / `audioRepeat` / `audioShuffle` / `audioLastPlaylistId` 等），不重复存在音轨或存档里。

**备份**: 音频四表**整体缺席** `FullBackup`（v1 无导出/导入）。`audioHandles` 还多一层理由——目录句柄是**本机私有**的，导到别的机器上既指不到目录也拿不到权限，导出等于导一坨垃圾。两个必须在 UI 里说清的后果——导入存档备份**不会动**音频库；`clearAllData()` 走 `db.delete()`，所以「清除全部数据」**会销毁音频库**，必须在确认弹窗里点名。

**禁止**:

- ❌ 把音轨 id / 播放列表 id 写进任何 prompt、AI 输出契约、StatePatch target——AI 只认标签
- ❌ 把音频字节挂回 `audioTracks` 行（列表查询会拉全库进内存）
- ❌ 按存档复制音频库（全局共享一份；按档复制等于白烧配额）
- ❌ 把音量/静音存进存档或音轨（环境属性归 `settings`，双轨即 bug）
- ❌ 把播放进度塞进广播状态（`subscribe` 只发离散变化；进度按需采样 `positionSec`）
- ❌ 扫描时删除文件已消失的音轨行（只置 `missing`；玩家的标签/`kind`/播放列表位必须活下来）
- ❌ 在无用户手势的时机（如 `onMounted`）静默请求文件夹权限（必失败，且看起来像 bug——必须走显式按钮）
- ❌ 让引擎（`audio-manager.ts` / `audio-channels.ts`）感知存储后端（字节来源全部收在 Store 的 `loadBlob` 注入缝背后；本地文件夹后端就是靠这条缝做到引擎零改动的）

---

## 附录 A 迁移批次（S1 丢数据 → S4 清理，每批 typecheck+全量测试）

| 批次                 | 内容                                                                                                                                                                                                                                                     | 覆盖问题                                      |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------- |
| M1 类型与库          | types.ts 字段增删（equippedSlot/quantity/saveId 一等/死字段删除）+ field-enums.ts + database v9（characters 索引、级联删除、chats 删表、$char.getNpcs 等 saveId 参数真正生效）+ 开发期清库重建                                                           | #8 #9 #13 #30 #43 #46 #47 #48                 |
| M2 StateManager 重写 | 名字解析入口 + 全部 apply* 按名字契约重写 + 新 op（remove/rename_character, transfer_item, update_item, remove_skill, set/delta_affection, add_news）+ 枚举归一化（quest.status 等）+ 验证失败进 errors[]（修 #35 风格分裂 + 深坑"验证失败不进 errors"） | #4 #5 #10 #19 #20 #21 #22 #23 #24 #32 #35 #40 |
| M3 翻译层重写        | orchestrator Stage2/3 + item/char/craft 三链 buildPatches 按新契约 + 'player_1' 兜底删除 + craft 双 Date.now 等 id 逻辑整体退役 + assembleCharacterState 无损映射（effects/scripts 全字段传递）                                                          | #6 #7 #11 #12 #26 #37 #38 #39 #41 #45         |
| M4 AI prompt 对齐    | 第 14 章全部（agent-config.json + agent-templates.ts）                                                                                                                                                                                                   | #25 及示例毒化源头                            |
| M5 SSOT 落地         | 变量迁 saveProfile + 快照重定义（打/恢复/滚动上限）+ 新闻/好感度走新 op（含关系列表退役）+ totalTurns 语义 + focusQuest 回写 + weekday bug                                                                                                               | #1 #2 #14 #15 #16 #27 #28 #31 #33 #42 #44     |
| M6 UI 适配与清理     | 装备栏 = inventory.filter(equippedSlot) + CharacterListPanel 读正式字段 + 死代码清理（markNewsRead 接线或删、#49-#52）                                                                                                                                   | #17 #34 #36 #49-#52                           |
| 范围外（另立项）     | memory_summary/plot/FP/EventBus 管线接线（#3 #18 #29）——数据形状本规范已锁定，接线不属字段规范                                                                                                                                                           | #3 #18 #29                                    |

> **M1 执行注记（2026-07-16）**: M1 已按"每批次编译绿灯"原则重校准——物品/技能/状态效果 id 退役与 EquipmentSlot 删除移至 M2/M3（随消费者 StateManager/翻译层重写同批）；Snapshot 类型重定义移至 M5（随快照机制重建同批）；新正式字段采用双写策略，读方 M6 切换。M1 实际完成: field-enums.ts、CharacterState.saveId 一等化(#8 #43)、Dexie v9(#46)、级联删除(#9)、char-query 隔离(#30)、persistMessage 校验(#13)、SaveSlot 清理(#47)、ChatMessage 死字段(#48 #33 前半)。

> **M2 执行注记（2026-07-17）**: M2 StateManager 按名寻址重写完成。硬前置: field-enums 5 别名表无原型化 + applyAddCharacter 无条件覆写 saveId。types.ts: StatePatchOp +8 op（remove/rename_character、remove_skill、update/transfer_item、set/delta_affection、add_news），Skill/InventoryItem/StatusEffect id 可选化 @deprecated，InventoryItem 补 stats/durability/maxDurability。StateManager: resolveCharacter 名字解析唯一入口（名字→主角/玩家别名→UUID 兜底）+ resolveCharTarget 子路径防御(#11) + validatePatch 重写（验证失败 throw 进 errors[]，34 op 全矩阵，修 #35 风格分裂）+ update_quest 接 normalizeQuestStatus(#32) + remove_quest 改 {name} 形态(#40)。状态效果三 op 按名寻址(#4 #22): add 无 id + 同名叠层/maxStacks 封顶 + category 归一化。技能 op 按名寻址(#4): add 同名=覆盖升级 + update {name,changes} + 新增 remove_skill。物品四 op(#5 #35): add 同名合并累加、remove 找不到 throw、update_item 白名单禁 name/quantity、transfer_item 两阶段原子转移 + 自转移防复制。equip/unequip 重写(#10 #23 #24): equippedSlot 单真源、穿脱零搬运、quantity>1 拒穿、同槽自动顶替。update_character(#19 #20 #21): 38 字段白名单禁数组字段/name/id/saveId + metadata.delta=true 真加法 + currentAction 承接端就绪。set/delta_affection + add_news(#15 #16 Code 侧): 写 SaveProfile + clamp ±100 + 账务字段 Code 补。remove/rename_character(§2.2): 按名删除 + 改名查重 + affections 键随迁。equipment[]/EquipmentSlot 全工程退役(#41): 23 文件，装备读取统一 `inventory.filter(i => i.equippedSlot)`。id 读点清理(#40 前置): Vue :key/校验/hasSkill 改 name。翻译层最小编译桥: orchestrator/三侧链/craft-resolver/effect-runtime 12 处发射点适配新契约 + normalizeSlot 发射门禁。
>
> **M2 过渡兼容点清单（M3/M4 拆除项）**: ① resolveCharacter UUID 兜底 → M4 删（跨存档可命中，destructive op 慎用；M4 删除前提: M3 已将三链（char/item/craft）buildPatches 的 target 改为名字）；② remove_item / remove_status_effect / unequip_item 裸 string value 过渡分支 → M3 删；③ 翻译层 12 处 `// M3 重写` 与 id 生成行 `// M3 删` 标记（agent-orchestrator/item-gen-chain/craft-gen-chain/craft-resolver/effect-runtime）→ M3 按新契约重写；④ resource-calc hasSkill/hasItem `|| id` 过渡容忍 → M3/M4 删；⑤ AI json `id` 键过渡读（M3 Task 1 实装 `name ?? id`，M4 拆）。M3 队列额外登记: effect-runtime forget→update_skill 空 changes 纯 no-op（应改 remove_skill）、effect transfer 只 remove 无 add（既有缺口）、craft equip metadata 带 stats 死重量、unequip 对未穿戴物品静默成功、convertScriptEffects stackSets `{name: effectId}` 过渡形态、add_item 不校验槽位占用（装备互斥仅 equip_item 强制）、add_skill 合并路径 Object.assign 透传未知键（junk 字段可入库）、craft 同名去重跳过丢产物 quantity（stackable 误入 equipment 时，终审复核登记）。
>
> **终审修复(2026-07-17)**: 未知op入errors / craft同名合并去重 / add_character查重 / update_character clamp+attributes深合并 / delta_affection数字守卫 / refreshTime遗留NaN防护 / remove·rename跨存档守卫 / field-enums别名表satisfies复得字面量检查 / namespace-normalizer死装备映射删除。
>
> **M3 执行注记（2026-07-17）**: M3 翻译层重写完成——AI 输出→StatePatch 三处翻译（orchestrator Stage3 + item/char/craft 三条侧链）全部按 M2 新契约重构。核心成果: ① orchestrator characters.* 循环 `key = name ?? id` 过渡读 + currentAction→update_character(#19) + money delta→update_character delta=true(#20) + characters.add equipment 单 add_item 带 equippedSlot（不再 add+equip 两步 + 零 id 生成）② characters.remove 统一 {name} 对象形态 ③ items.transfer→单 transfer_item 替代 remove+add 两步(#5) ④ item-gen-chain buildItemGenPatches: 装备单 add_item 带 equippedSlot+stats+durability + 废除 itemgen_eq_/inv_/skill_ 三处 id 生成 + owner 解析 `marker.owner ?? context 玩家名`（player_1 灭绝 #6）⑤ char-gen-agent buildCharGenPatches: 只产 1 个 add_character（target 用 character.name），附属 add_skill/add_item/equip_item + ascension set_variable 全部删除(#11 #12) + assembleCharacterState 无损映射(#45) + 正式字段直写 ⑥ craft-gen-chain buildCraftPatches: 废除 craft_/craft_eq_/craft_inv_ 三处 id 生成 + type 归一化(#38) + exp→update_character delta(#12) + owner 玩家名解析 ⑦ state-manager 三处 string-value 过渡桥（remove_status_effect/remove_item/unequip_item）删除 ⑧ OrchestratorEvents.onCharDetect 死回调接口删除 ⑨ Stage2 storyOutput 作用域 bug 修复。测试: typecheck 0 错误，2753/2754 通过（仅既有 create-store 命定之灵 1 失败）。
>
> **M3 剩余过渡（M4 拆除）**: ① `const key = r.name ?? r.id` 六处过渡读 → M4 已改为 `r.name`（缺 name 跳过并 warn）② resolveCharacter UUID 兜底 → M4 已删（铁律1 收口）③ agent-config.json 中 prompt 的 id 键示例 → M4 已全部改为 name 键。
>
> **M4 执行注记（2026-07-17）**: M4 AI Prompt 契约对齐 + 代码侧收口完成，过渡兼容全部拆除，铁律1（名字寻址唯一化）+ 铁律3（AI 永不产 id）全面落地。
> **Prompt 侧**: ① vars_update systemPrompt: 全部 25 处 `player_1`→角色名（id→name 键）、新增 quests/affections 教学块（quest 字段按 types.ts 用 detail 非 description）+ 枚举取值表（对齐 field-enums SSOT）、格式骨架同步 ② request_dispatcher: 9 处 player_1 + npc id 示例改角色名 + owner=「持有者的角色名（不是 id）」教学 + 意识体/附灵/器灵→char_gen_request 判定规则（妲丽安缺口）③ item_gen: slot 枚举对齐 8 中文槽位、type 枚举 5 值、顺修 U+FFFD 乱码；char_gen 验证本就零 id ④ memory_summary 示例 relatedCharacterIds 的 player_1→理查德 ⑤ story 预设 COT 的 char_detect 输出教学整行删除（char_gen 输入侧 {{CHAR_DETECT}} 占位符双通道保留）。
> **代码侧**: ⑥ resolveCharacter UUID 兜底删除（解析收敛为: 名字精确匹配 → 主角/玩家别名 → throw 角色不存在；getCharacter 依赖清除；remove/rename_character 跨存档守卫随兜底拆除转死路径同批移除）⑦ agent-orchestrator Stage3 characters.replace/delta/add/remove 四处 `key = name ?? id` 过渡读删除（实际四处非规划六处，dispatcher 侧无此形态；缺 name warn+跳过），equipment 分支 `?? value.itemId` 过渡读同批拆除 ⑧ agent-templates.ts fixedExamples 的 player_1→理查德（id→name）+ char_gen variableInstruction 的 char_detect→char_gen_request 措辞 ⑨ agent-tools.ts 脚本路径教学 `char.player_1.hp`→`char.player.hp`（对齐 namespace-normalizer 真实映射）。
> **测试**: state-manager.test 37 处按 id mock 改按名寻址，3 个兜底用例改负向断言（id 寻址必报 角色不存在）；orchestrator.test 数据 id→name 键 + id-only 条目全跳过回归用例。typecheck 0 错误，2754/2755 通过（仅既有 create-store 命定之灵 1 失败）。
> **文档**: agent_tools_reference（player_1 示例 + char_detect 废除标注 + 流程图）、agent预期分析（顶部 M4 契约同步注记 + 1/2 节历史标注）同步。
> **M5 待接线登记**: vars_update prompt 已教 affections 输出形状，但 orchestrator 尚无 `parsed.affections` 翻译 handler（M5 Task 5 接线，勿在 M5 前误判为 bug）。→ ✅ M5 已接线。
>
> **M5 执行注记（2026-07-17）**: SSOT（铁律4）全面落地，13 项问题收口。
> **① 变量迁家（#1 #33）**: 变量唯一真源迁入 `SaveProfile.variables`——state-manager getCurrentVariables/persistVariables 从"读写最新快照"改为读写 profile，寄生快照路径全删，**无快照时写入不再静默丢弃**；getProfile 加载归一化 `variables ??= {}`（M1 终审备忘履约）。注: 无前缀路径默认归 sys 命名空间（var-resolver parseVarPath 既有语义）。
> **② Snapshot 重定义（#2 写侧 #28）**: Snapshot 接口整体替换为 §11.2 形态 `{id, saveId, createdAt, reason: 'turn'|'manual'|'pre-combat', turn, characters, saveProfile}`（旧 index/timestamp/variables/messageIds/memoryIds/plotEvents/gameTime 全删）；`createSnapshot(reason, turn)` = getCharacters+getProfile 各 structuredClone 整份深拷贝落表 + activeSnapshotId 指向 + trimSnapshots 上限读 `settings.maxSnapshotsPerSave ?? 30`；StateManager 的 patchCount%N 自动快照与 maxSnapshots/autoSnapshot/autoSnapshotInterval 配置字段全删（StateManagerConfig 缩为 {saveId}）；Dexie v10: snapshots schema `'id, saveId, createdAt'` + upgrade clear 旧快照。
> **③ restoreSnapshot（#2 恢复侧 #49）**: 按 id 读快照 + saveId 防跨档 → characters 全删后整体覆写（快照后新增 NPC 消失）→ saveProfile 覆写（variables/quests/affections/news 随行回滚）→ `deleteMessagesAfterTurn(saveId, turn)` 对话截断（启用 `[saveId+turn]` 死复合索引，边界 turn 保留）→ activeSnapshotId 更新；含 fake-indexeddb 全链路集成测试。
> **④ 每轮一拍（#27）**: commitChatState 的 totalTurns+1 删除（每 commit 虚高根治）；新增 `advanceTurn()` = totalTurns+1 + createSnapshot('turn', 新回合数)，由 GamePipeline.run() 成功路径调用（try/catch 不阻塞）；HomePage 的 `Lv.{{totalTurns}}` 误用改为 `第 N 回合`。
> **⑤ 新闻/好感接线（#15 #16 #44）**: dispatcher 无专用 news 键——新闻实为 replace/insert 的 `世界新闻` 变量路径，翻译层拦截（isWorldNewsPath）转产 add_news（字符串→首句 title/对象→title/content 互备/数组→逐条/空值→warn 丢弃），从变量循环排除；vars_update 的 `parsed.affections.set/delta` → set/delta_affection patch（M4 教学项闭环，好感度恒 0 根治）；namespace-normalizer 的 sys.news/sys.relationships 映射退役（旧存档残留变量不迁移，接受陈旧）。
> **⑥ 杂修四连（#14 #31 #42）**: weekday 双约定混用根治（parse 用 ISO 序、format 用 WEEKDAY_NAMES 序）——统一 1=周日…7=周六 对齐现有消费方，parse 侧从 WEEKDAY_NAMES.indexOf()+1 推导结构性杜绝漂移，约定写死在常量注释；QuestsPanel focusQuest 双向 watch 回写 profile（JSON 克隆过 Dexie）；test-save gameStartTime 改现实 ISO；SaveSlot 注释指向 AppSettings.maxSnapshotsPerSave。
> **SSOT 总表状态**: 变量→SaveProfile.variables ✅ / 快照→snapshots 表（打=深拷贝/恢复=覆写+回滚）✅ / 新闻→profile.news ✅ / 好感→profile.affections ✅ 全部单源。测试: typecheck 0 错误，2777/2778 通过（仅既有 create-store 命定之灵 1 失败）。
>
> **M6 执行注记（2026-07-17）**: 迁移收官批次完成。
> **① 读方切正式字段（dbcb209, #34 前半）**: context-visibility formatCharacterNarrative 的 appearance/background/personality 一等字段优先；CharacterListPanel 6 处读点切正式字段（trait→personality 映射）；getThoughts 签名改 `(char?: CharacterState)` 删 charName 死参数 + 删 customFields 兜底（thoughts 单源）；test-save 补 3 个 NPC 一等 personality。
> **② 双写退役（8c39993, #34 后半）**: create-store buildCharacterState 停写 saveId/gender/personality/physics/backstory（customFields 只留 age/destinyCoreId/destinyPoints/extra）；test-save 4 处同式收缩（只留 age/role）；applyAddCharacter 的 customFields.saveId 双写行删除。先切读、再停写，两 commit 分离（回滚粒度铁律）。
> **③ 查询/类型清理（a98233d, #46 #50 #51 #52）**: refreshFromDb 改 getCharacters(saveId) 索引查询（合并语义保持）；ChatSession 接口删除（全 src 清零）；MemoryRecord.relatedPlotEventId 删除；createCompressionSummaryMemory 内部补 id 返回完整记录；getLatestPlotOutline 改按 updatedAt 排序（version 递增语义保留）；applyUpdateQuest 未用解构清理。
> **④ UI 死功能裁决（a98233d, #36 + M1 终审遗留）**: ScenePanel toggleNews 展开时 markNewsRead 接线（仅未读项，reactive 先行 + JSON 克隆落库）；deleteSaveSlot 8 表级联包进 Dexie 事务（含原子性回滚测试）。
> **⑤ 命定之灵用例排查**: 根因 = e42f971 有意改指针形式（配合 worldbook constant 激活修复），测试同 commit 未同步（commit message 自证）；测试改为锁定指针行为。**测试套件首次 2787/2787 全绿（100%）**。
> **⑥ 装备 UI 验收**: StatusOverview（8 槽位图标映射）/ItemsPanel（中文槽位直展）/CharacterListPanel（[槽位] 标签）三组件 equippedSlot 渲染逻辑核查无破损，M2 T12 filter 惯用式够用，纯样式优化不做。
>
> **范围外接线待办（M6 T5 留档移交，数据形状已锁定，接线属功能开发另立项）**:
>
> - **#17 FP/契约/成就管线**: SaveProfile.fp/fpHistory/contracts/achievements 字段与 fp-system.ts 计算函数就位，但无游戏流程写入点（FP 获取/消费的玩法触发、契约签订、成就解锁判定均未接线）。
> - **#29 EventBus 三件套**: game-event.ts EventBus + effect-runtime 声明式效果 + subscription-manager 持久订阅基础设施完备，GamePipeline 管线完成后的批量效果执行时序（ADR: 管线完成后批量执行）未接入 run() 主流程。
>   → ✅ **已闭环（Q-07, 2026-08-03；复核 2026-08-18）**：注册面在 `effect-wiring.ts` 的 `wireEffectSystem(saveId, characters)`，
>   由 `game-pipeline.ts` 在存档加载时调用（幂等，切档由 `unwireEffectSystem` 拆除后重建）；装备/卸下经 state-manager 的
>   equip/unequip handler 调 `wireObject`/`unwireObject`。**emit 源那一半**在 `state-manager.ts`：每次 `commitChatState`
>   提交后把本次 patch 产生的 `GameEvent` 经 `publishToEffectSystem` 发到按存档的 EventBus，脚本产出的效果经
>   `convertScriptEffects` 转 StatePatch 再走一轮 `commitChatState`（ADR-21 未开第二条写路径），反应轮深度上限 3。
> - **#3 memory_summary 落库**: memory_summary Agent 输出解析后的 MemoryRecord 写入（含 hiddenLine 新定义）在 orchestrator 无 Stage4 翻译点。
>   → ✅ **已闭环（复核 2026-08-18）**：落库点不在 orchestrator 而在管线侧 —— `GamePipeline.persistMemorySummary`
>   （`src/ui/lib/game-pipeline.ts`）在 `memory_summary` 的完成回调里调 `@engine/memory-summarizer` 的 `summarizeAndSave`
>   （解析/校验/id 生成/embedding 全在引擎，Q-03 收回）。2026-08-16 管线并行化后它被旁路成后台任务
>   （进 `pendingPlotTasks`，run() 末尾统一 await），故不再阻塞 stage 完成。
> - **#18 plot 双检接线**: plot_pre_check/plot_post_check 输出目前只进 context 不产 update_plot_event patch；plotEvents 状态推进依赖手动。
>   → ✅ **已闭环（10j 剧情系统接线；复核 2026-08-18）**：pre 侧 `handlePlotPreCheck` 同步注入「剧情导演」块供 story 读，
>   并后台跑 `preCheckPlot()`（pending→active + visibility→revealed）；post 侧 `persistPlotPostCheck` 调 `postCheckPlot()`
>   落库事件状态/新子事件/大纲版本，终局（completed/failed）事件转高重要度记忆（与 memory_summary 共用
>   `generateMemoryId` 发号器 + `withGlobalWriteLock` 全局写锁，防撞号）。
>   🔴 **但当年那句话的后半段要更正**：状态推进**不是**经 `update_plot_event` patch 走 StateManager，而是 `plot-engine.ts`
>   直写 `plotEvents` 表（`savePlotEvent` / `savePlotEvents`）。`update_plot_event` op 至今仍在 StateManager 的 handler 表里
>   （`state-manager.ts`，含测试），但**生产侧无发射点** —— 想按 ADR-21 把剧情落库也收回唯一写入口的话，那是一件仍未做的事，
>   别把「已接线」读成「已收口」。

## 附录 B 现状偏差清单

52 项问题全文见盘点归档（2026-07-16 survey-entity-fields workflow 输出）。编号 #1-#52 与本文各章"修 #N"标注对应：S1 丢数据 #1-#14 · S2 静默失效 #15-#36 · S3 命名混乱 #37-#46 · S4 冗余死字段 #47-#52。

---

## 附录 C 新实体扩展模板（拓展时照抄）

> ### 第 N 章 <实体名>
>
> **键规则**: (归属, name) / 说明改名与同名策略
> **存储**: 哪张表 / 内嵌在谁下面 · 身份: 存档私有 or 全局共享
> **字段表**: | 字段 | 类型 | 必填 | 谁填(AI/Code/玩家) | 说明 |
> **引用关系**: 被谁按 name 引用 · rename 时需迁移什么
> **StatePatch 速查**: 涉及的 op + target/value 形状
> **禁止**: 本实体的反模式清单
