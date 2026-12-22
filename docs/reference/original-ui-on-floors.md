# 原界面逐项验收

2026-12-22 已实施。按 #189 的游戏界面与 #194 的入口差异核对。安装内容包和使用本机资料时，首页、创建页、游戏页及设置各只有一套。桌面使用原三栏，窄屏切换同一组组件。正式存档由 `TurnSession` 和 `FloorStore` 管理，不迁移旧档。

## 操作和保存范围

- 原卡数值、装备、人物和任务保存在原生中文字段中。需要结算的操作产生新楼层。手动记忆、事件进度和人设等补充资料随所在分支恢复。玩家操作不锁定模型下一轮可修改的字段。
- 名称、标记、阅读状态等只更新当前存档。当前末楼的回复与变量可分别原位更新。旧档润色和插画保留显示。复制、回看、预览、回退和切换分支不请求生成。
- 有待发送的行动时，替换前会征求确认。回退还原刚才发送的内容，选择分支或恢复快照保留其余进度。在本档启用的插件按当前楼层的父链读取数据与待发送告知。
- 游戏打开的预设助手以所玩存档为目标。从创建页进入设置时只使用默认预设和创角所选连接，返回原档时仍可继续编辑原行动。预设的专属逻辑随私有包加载。

## 逐项对照

每行给出可实际触发的操作和对应的自动化测试文件。文件名省略 `.test.ts`，可从仓库根目录用 `npm run test:run -- 文件名` 筛选。

| 原入口 | 验收动作与结果 | 回归用例 |
| --- | --- | --- |
| 首页、存档管理、创角 | 新建时「剧情规划」灰显，背景后直接确认，可先保存角色。继续和刷新不自动重发第一幕 | HomePage、CreatePage、GamePage.turn |
| 桌面与窄屏工具栏 | 原 12 项加行动、讨论、分支和记录。行动按钮灰显，打开开发者模式才出现调试。切换故事、场景、状态、工具，草稿仍在 | GamePage、GamePage.turn |
| 背包、装备、技能 | 筛选、查看详情、使用、穿脱、重铸、丢弃和删除。赠礼先填行动框，收到回复后按原卡更新数量 | FloorCast、ItemsPanel.rewrite、session |
| 角色、在场人物 | 从场景或人物列表打开档案、编年史和相册，点主角头像编辑人设、上传并裁剪头像和立绘，切回其他分支核对人物和经历 | StatusOverview.turn、FloorCast、CharacterListPanel.rewrite、floor-media |
| 属性点与持有物 | 有自由点时加点。核对点数和新属性，切换楼层后复查装备与技能 | StatusOverview.turn、FloorCast |
| 地图 | 标记地图可保存标记，势力地图可填入行动，旅行只从当前地点按可用路线结算。缺少图源时提示缺失 | MapPanel |
| 任务、场景消息 | 设置聚焦、完成、删除任务，展开目标。新闻标记已读，同标题内容更新后再次提示 | StatusOverview.turn、QuestsPanel |
| 日历 | 点日期打开月历，核对生日、跨月日程、沉浸模式。创建、导入、年龄与月历采用同一公历规则 | StatusOverview.turn、CreateStepBasic、character-age |
| 记忆、讨论、总结 | 增删、搜索和筛选手动记忆，查看分支总结。关键词召回不请求额外模型，启用向量服务后按所选连接检索。重新生成会按当前设置重新检索 | FloorStoryPanels、floor-supplements、preset-journal |
| 剧情 | 查看创角大纲和原卡事件，核对章节、主线、时间线和事件进度，回退后不显示后续进展 | FloorStoryPanels、session、DebugPanel.plot-threads |
| 快照、分支和记录 | 标记、分级显示或展开全部楼层，恢复快照后可切回原分支。历史记录只读 | FloorStoryPanels、GamePage.turn、TurnInspector |
| 变量 | 搜索路径，改字段、数组和自定义对象。试算后确认，撤销只切回本次修改的父楼 | StateEditorPanel.floor、session |
| 战斗 | 行动入口及独立战斗已暂停。本地攻击不可执行，战斗交给原卡回合 | CombatPanel.floor、TurnActions |
| 正文、美化和更新卡 | 开关逐节演出，展开正文和更新卡，核对插画、时间、可见通知和历史楼层 | ChatFlow、BeautifiedNarrative、floor-notices、useBeautify |
| 消息操作、可选行动 | 右键编辑末楼回复，保存后主动重算变量，重复操作不叠加。重新生成先回退再组装提示。选项可回填或按玩家设置发送 | ChatFlow、turn-narrative、GamePage.turn |
| 消息配图、图鉴 | 手动配图按钮灰显。仍可收藏、重画、导出或定位已有图片。窄屏从工具页跳回故事。旧图随楼层定位，回看不会重复生图 | ChatFlow.floor-images、CgGalleryPanel、GamePage.turn、scene-image-seams |
| 存档 | 预览名称、种族、等级、资源与五维。改名、导出、恢复和重复导入，核对分支和原档。删除前校验备份和最新进度 | FloorLibrary、TurnSaveRemoval、floor-backup、floor-media |
| 开发者工具 | 打开调试和逐楼记录，核对提示来源、结算、主线及随机事件。统计导出不含正文、密钥或私有预设 | DebugPanel.history、DebugPanel.random-events、TurnInspector、floor-store |
| 本地插件 | 从当前档授权，检查工具、菜单、覆盖层、回填、分支读写和单次告知。撤销权限后，受保护预设重组消息时不再注入该插件的告知 | plugin-runtime-store、plugin-floor-commands、floor-plugin-prompt、floor-supplements |
| 预设和设置 | 首页、创角和游戏中均可进入预设助手。对话 API 只配置连接。采样、流式和工具输出归预设，世界书独立管理，剧情和记忆各有设置页 | SettingsPage.section-request、ApiSection.card、TurnPresetPanel、WorldBookEditor.permissions、DataSection |

## 复验方法

1. 先运行 `npm run typecheck`、`npm run typecheck:vue`、`npm run typecheck:tools` 和 `npm run test:run`。有本机原卡与私有包时再运行 `npm run turn:verify`，见[资料准备](turn-replay.md#运行)。
2. 使用新的浏览器上下文和独立端口运行 `npm run dev:pack`。导入自己的测试包和连接。在 1440 × 900 和 390 × 844 视口逐项打开工具栏，从创建页进入设置再返回。检查显示、键盘操作、草稿和存档名称。
3. 模拟首轮回复，加入人物、任务、点数、物品和选项。聚焦任务，手动添加一条带关键词的记忆，标记快照，加点。发送含关键词的下一轮，核对请求中有记忆。重新生成后检查父楼与行动，切换兄弟分支，恢复快照并刷新。
4. 另建隔离档，导出单档备份，连续导入两次，列表应只有原档和一个恢复档。在恢复档预览变量、确认、撤销，再打开检查。插画配方及本档角色外貌随 JSON 备份，原图另存 ZIP。导入不会自动启用本地插件。

5. 要复验本地插件，把仓库自带的 `tests/fixtures/plugins/shop` 复制到仓库外的独立测试插件目录，启动前将 `POEM_PLUGINS_DIR` 设为该目录的绝对路径。进入扩展管理，检查自检结果和权限，再在测试档启用杂货铺。给测试档 29 金币，购买一份 10 金币的干粮。检查余额变为 19、余量从 5 变为 4，下一轮收到告知。回到购买前应恢复 29 金币和 5 件库存，背包中不再有刚购买的干粮。

浏览器实测采用隔离上下文、真实内容包和模拟回复，覆盖上述主要流程、十轮连续收发及本地示例插件的安装与交易。真实模型只验证了一次开局和刷新。消息进入请求时仍按当前预设过滤历史，开发者可从「记录」中的「历史摘要与输入筛选」核对。没有调用真实生图或向量服务，未做完整酒馆同环境采样对照和长档压力测试。
