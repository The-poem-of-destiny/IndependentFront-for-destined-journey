/**
 * SillyTavern 兼容叙事引擎 — Core Types
 *
 * v4: 多 Agent 引擎架构 — 新增角色/记忆/剧情/存档/Agent 管线类型
 */

// Q-11：本文件唯一的**运行时** import。field-enums 自己零 import（叶子模块），
// 所以这条边不成环。品质集合是铁律 5 指定的中文枚举 SSOT，`QualityLevel` /
// `QUALITY_RANK` / `QUALITY_BY_RANK` 一律从它派生，不再手抄第二份。
import { RARITY_LEVELS, type Rarity } from '../content/field-enums';

import type { GameTime } from '../time/time-system';
// type-only 单向边：types-image.ts **不 import 本文件**（图像子系统的类型全部自持），
// 所以这条边不成环。只为把 SceneImageMarker 接进 DetectedMarker 联合。
import type { SceneImageMarker } from './types-image';
// 地图 v1: `AgentContext.mapFlags` 的形状（分册 types-map.ts，口径同上 —— 只 type-only 反向引用）
// 地图 v1.2: `AgentContext.mapFacts` 的形状（同一分册，同一条 type-only 口径）
import type { MapFactsFlags, MapSaveFlags } from './types-map';
// 随机事件 v1: `AgentContext.randomEventOffer` 的形状。**type-only，不成环** ——
// `random-event-context.ts` 自己只 import `random-event-scheduler` 与 `types-random-events`，
// 两者都不 import 本文件。这里刻意不复述那个形状（复述一份就是第二个真源）。
import type { RandomEventOfferEntry } from '../random-events/random-event-context';
// 捏人预设（`CreatePreset`）里的两个目录形状。**type-only 且不成环** ——
// `start-catalog-mechanics.ts` 是零 import 的叶子模块（机制半边，D24）。
import type { CatalogItem, BackgroundTemplate } from '../content/start-catalog-mechanics';

// 音频子系统的接口/seam 类型拆分在 types-audio.ts（本文件已逾 800 行）。
// 从这里统一再导出，「types.ts 是唯一类型来源」这条 import 路径依然成立。
// 注意: 音频**数据模型**类型 (AudioTrack / AudioPlaylist / ...) 仍定义在本文件下方，
// 不在 types-audio.ts 里 —— 避免第二个真相来源。
export * from './types-audio';
export * from './types-api';

// ========== World Book (Lorebook) Types (v3, deprecated) ==========
// Phase 8 用新 WorldBook 类型替代，旧 Lorebook/LorebookEntry 保留兼容导入

// ========== World Book Types (Phase 8) ==========

export type WorldBookPartition =
  | 'world_setting' // 世界设定 — 宇宙观/规则/层级/登神
  | 'race' // 种族 — 全部族血脉与特性
  | 'faction' // 势力 — 国家/城邦/政治实体
  | 'character' // 角色 — NPC/命定核心/人物卡
  | 'event' // 事件 — 剧情线/EJS 事件脚本
  | 'adventure_area' // 冒险区域 — 地下城/危险地带
  | 'monster_ecology' // 怪物生态 — 魔物/BOSS/生态链
  | 'industry' // 产业 — 经济/贸易/锻造/炼金/服务业
  | 'organization' // 组织 — 公会/商会/秘密结社
  | 'system_core' // 系统 — 命定核心/变量更新/数值公式
  | 'variable' // 变量 — 初始设定/变量规则/output_format
  | 'quick_feature' // 快捷功能 — 命运抽卡/盲盒/FP扩展
  | 'extra_setting' // 额外设定 — 数值表/战斗/制作/旅行/状态
  | 'cot' // COT — Chain-of-Thought 推理模板
  | 'dlc' // DLC — 可开关扩展内容
  | 'combat_extra' // 战斗/数值相关额外世界书 — 战斗/数值/生成叙事约定
  | 'creative_workshop'; // 创意工坊 — 社区二创内容

export interface WorldBookEntry {
  uid: string; // 全局唯一命名空间标识：namespace:partition/slug
  name: string; // 条目名称（对应 ST 的 comment）
  content: string; // 注入正文
  enabled: boolean; // 开关（false 时该条目对所有 agent 都不注入）
  key: string[]; // 关键词
  keysecondary: string[]; // 辅助关键词
  selectiveLogic: 0 | 1 | 2 | 3; // AND_ANY / NOT_ALL / NOT_ANY / AND_ALL
  order: number; // 排序（越大越靠后）
  position: number; // 世界书内位置分组（ST 兼容保留）
  /**
   * 条目溯源（D14）—— 仅由安装/更新流程写入，正常编辑不碰。
   * 目前只有创意工坊一种来源；未来其它来源在此并列加字段，不改 WorldBookEntry 顶层形状。
   */
  extra?: {
    workshop?: {
      projectId: string;
      projectName: string;
      sourceUid: string | number; // 上游原始 uid，仅溯源
      sourceComment: string; // 上游 comment（= 本引擎的 name）
      constant?: boolean; // 常驻条目不要求关键词命中
      sourceHash: string; // 安装时正文哈希 —— 供 D15 精确判定是否被改过
    };
    /** 条目路由元数据（内容计划 §3.1）：读取范围、Story 放置、激活规则与稳定身份 */
    lore?: LoreEntryMeta;
  };
}

/**
 * Story 新模式里条目的放置（内容计划 §3.1 / Story 计划 §3.1.1）：
 * `fixed` 常驻顶部（第 1 区）/ `region` 当前地理区域的背景（第 3 区）/ `turn` 本轮按规则成为候选（第 5 区）。
 * 只控制 Story 分区，**不代替**其他 Agent 的读取范围；旧模式不读它。
 */
export type LoreSection = 'fixed' | 'region' | 'turn';

/** 关键日期里的「月-日」。历法 12 月 × 30 日；按月重复的项可以省略月份。 */
export interface LoreKeyDateMonthDay {
  month?: number; // 1-12
  day: number; // 1-30
}

export type LoreKeyDateWhen =
  /** 单日或连续多日；`end` 早于 `start` 表示跨年 */
  | { precision: 'day'; start: LoreKeyDateMonthDay; end?: LoreKeyDateMonthDay }
  /** 在某月，具体哪天不定（整月都是节庆请写成 1 日至 30 日的 `day` 范围） */
  | { precision: 'month'; month: number }
  | { precision: 'season'; season: 'spring' | 'summer' | 'autumn' | 'winter' }
  /** 有这个日子，日期不定 */
  | { precision: 'none' };

export type LoreKeyDateRepeat =
  /** `interval` 缺省 1；大于 1 时必须给 `anchorYear`，`(年 − anchorYear) % interval === 0` 的年份举办 */
  | { unit: 'year'; interval?: number; anchorYear?: number }
  | { unit: 'month' }
  | { unit: 'once'; year: number };

/**
 * 世界书条目上的关键日期（节庆、纪念日等）。只供本地日历显示，**不进入任何提示词**；
 * 给模型读的仍是条目正文。格式见 docs/planning/2026-11-13-key-date-lore-format-design.md。
 */
export interface LoreKeyDate {
  /** 条目内唯一的 slug，定下后不改；全局稳定键 = `<条目 uid>#<id>` */
  id: string;
  name: string;
  aliases?: string[];
  when: LoreKeyDateWhen;
  /** 缺省 = 每年 */
  repeat?: LoreKeyDateRepeat;
  /** 日期只是大约 */
  approximate?: boolean;
  /** 地区名，匹配规则同 `activation.locations`；缺省或空 = 通行全大陆 */
  regions?: string[];
  /** 给玩家看的一句话。纯文本，不执行 EJS */
  summary?: string;
  /** 时刻或时长的补充说明 */
  timeNote?: string;
  category?: string;
  tags?: string[];
  major?: boolean;
  /** 节庆内日程；`day` 是节庆的第几天，从 1 起 */
  highlights?: Array<{ day: number; title: string }>;
  /** 缺省 true；false = 不自动出现在玩家日历上 */
  public?: boolean;
}

/** Annual dates use the engine calendar (12 months of 30 days). */
export interface LoreAnnualWindow {
  start: { month: number; day: number };
  end: { month: number; day: number };
  beforeDays: number;
  afterDays: number;
}

/** Conditions within a branch are AND; branches are OR. No scripts or recursive expressions. */
export interface LoreReadBranch {
  locations?: string[];
  keywords?: string[];
  annualWindow?: LoreAnnualWindow;
}

/** Explicit v2 read policy; absent in legacy assemblies. */
export interface LoreReadContext {
  location: string;
  recentText: string;
  gameTime?: GameTime;
}

/** Relevance is OR; readWhen is a separate, non-bypassable Story v2 read gate. */
export interface LoreActivation {
  /** A location path segment contains a declared name. */
  locations?: string[];
  characters?: string[];
  keywords?: string[];
  excludeKeywords?: string[];
  readWhen?: { any: LoreReadBranch[] };
}

export interface FixedLoreRecord {
  text: string;
  sourceHash: string;
  definitionSources: Record<string, string>;
}
export type FixedLoreSnapshot = Record<string, FixedLoreRecord>;

/** 条目级路由元数据。`audiences`/`section` 逐条目声明；书级同名声明仅旧包兼容。 */
export interface LoreEntryMeta {
  /** 允许读取的 Agent ID；**唯一的读取范围来源**（Agent 设置不再有世界书清单） */
  audiences?: string[];
  section?: LoreSection;
  /** 激活即必选（选择 Agent 无权删除） */
  required?: boolean;
  /** 给选择 Agent 看的检索摘要（不替代注入正文） */
  summary?: string;
  aliases?: string[];
  category?: string;
  /** 依赖的条目键（最小背景）；依赖**不授予**读取权限 */
  dependsOn?: string[];
  activation?: LoreActivation;
  /** Literal definition projection for mixed EJS entries; never executes an unselected body. */
  definitions?: Record<string, string>;
  /** Placement and evaluation lifetime are independent; onCreate is valid only for fixed. */
  evaluation?: 'perTurn' | 'onCreate';
  /** 稳定渲染顺序与候选预算的优先级（越大越先） */
  priority?: number;
  /** 显式拆分来源：父条目 UID 与分片序号。 */
  source?: { parentUid: string; part: number };
  /** 关键日期（本地日历用）。运行期读取走 `parseLoreKeyDates`，不直接信任这里的形状。 */
  keyDates?: LoreKeyDate[];
  /**
   * 整条露骨标记：露骨内容开关关闭时，条目从游戏侧整体消失（不激活、不进目录/选择、
   * 不做依赖目标、日历不收）。世界书编辑器仍显示。见 `content/nsfw-filter.ts`。
   */
  nsfw?: boolean;
}

/** 书级组织元数据：只承载分类与命名空间；读取范围 / Story 放置逐条目声明。 */
export interface LoreBookMeta {
  category?: string;
  /** 条目键命名空间（派生键用）；缺席时用书 id */
  namespace?: string;
}

export interface WorldBook {
  id: string;
  name: string;
  partition: WorldBookPartition;
  description?: string;
  entries: WorldBookEntry[];
  builtIn?: boolean; // Phase 8: 项目内置世界书，禁止删除
  /** 书级组织元数据（内容计划 §3.1）：分类与命名空间；读取范围/放置逐条目声明 */
  lore?: LoreBookMeta;
  /**
   * 最后写入时间（v14 索引字段）。
   *
   * 可选是因为 `data/worldbooks/*.json` 里的内置书没有该字段——它由 worldbook-store
   * 在每次落库时盖戳。Dexie 索引容忍缺值行（该行不进 updatedAt 索引，主键查询不受影响）。
   */
  updatedAt?: number;
}

// ========== Creative Workshop Types (D13) ==========

/**
 * 一条处置记录的类别 —— **「丢了」和「装上了但会这样」不是一回事**。
 *
 * 首版把两者合流成一个 `string[]`，UI 统一按「N 项内容未导入」报数，于是一条
 * 装好了、也启用了、只是执行环境受限的正则，会被算进「未导入」——
 * 用户读到的是安装失败，实际内容装得好好的。类别就是为了让 UI 不再说这个谎。
 *
 * - `dropped` —— 上游语义在当前显示路径**确实丢了**（`promptOnly`、不含 AI 输出
 *   位置 2 的规则、`trimStrings`、可达的 findRegex 宏替换；`markdownOnly=false`
 *   的提示词侧改写也只保留显示侧）
 * - `degraded` —— **装了**，但受隔离契约限制（parent/宿主 API 不开放、sessionStorage
 *   仅当前 frame 有效、IndexedDB 不开放、`{{...}}` 宏原样输出；共享 localStorage/
 *   regexStorage、远程资源与网络 API 已开放）
 * - `sideEffect` —— **装了**，且有**规则自身之外**的副作用。富 replacement 进入独立
 *   iframe 后，现行 mapper 不再为 `<style>` 产生这类记录；类型保留以兼容历史行。
 */
export type WorkshopNoteKind = 'dropped' | 'degraded' | 'sideEffect';

/** 带类别的处置记录 */
export interface WorkshopNote {
  kind: WorkshopNoteKind;
  text: string;
}

/**
 * 落库形态 —— **裸字符串是历史数据**。
 *
 * P1 首版把 `droppedNotes` 写成了 `string[]`，用户库里已经有这种行了。读侧一律
 * 经 `normalizeWorkshopNotes()` 归一（裸串按 `dropped` 处理，与旧文案语气一致），
 * 不做迁移脚本：这是纯展示字段，为它扫全表升级不划算，就地兼容即可。
 */
export type WorkshopNoteLike = string | WorkshopNote;

/**
 * 创意工坊项目元数据。
 *
 * 一个项目对应一本 `partition: 'creative_workshop'` 的 WorldBook（D7），
 * 本类型只承载 WorldBook 没有字段位的项目生命周期数据。
 * 上游 `project` 响应有 34 字段，此处只落自己要的 —— 原始响应不整包存库（否则即第二真相来源，违反铁律4）。
 */
export interface WorkshopProject {
  id: string; // 上游 uuid，跨版本稳定
  rootProjectId: string; // 版本族系根
  name: string;
  description: string;
  version: string; // 上游自由填，本引擎只做串比对不解析
  authorName: string; // authorGlobalName 优先，回退 authorName
  tags: string[]; // 展示/筛选；保留标签 system/core 会授予核心叙事 Agent 可见性
  coverUrl?: string;
  downloadUrl: string;
  fileSize: number;

  // ===== 本地状态 =====
  installState: 'installed' | 'update_available' | 'broken';
  installedVersion: string;
  installedAt: number;
  fetchedAt: number; // 上次拉取上游元数据时间（TTL 判定）
  /**
   * 安装时的处置记录，供 UI 提示。
   *
   * ⚠️ 元素类型是 `string | WorkshopNote` 的联合而不只是 `WorkshopNote`：老行里
   * 存的是裸字符串（P1 首版），读侧必须过 `normalizeWorkshopNotes()`。新写入一律
   * 是结构化的。
   */
  droppedNotes?: WorkshopNoteLike[];
  /** 最后写入时间（v14 索引字段），每次落库盖戳 */
  updatedAt: number;
}

// ========== World Book (Lorebook) Types (v3, deprecated) ==========
// Phase 8 已迁移到 WorldBook / WorldBookEntry，以下类型保留供 ST 导入兼容

/** @deprecated Phase 8: 用 WorldBookEntry 替代 */
export interface LorebookEntry {
  id: string;
  keys: string[];
  secondaryKeys: string[];
  content: string;
  comment?: string;
  order: number;
  /** SillyTavern position: 0=before_char, 1=after_char, 2=before_example(AN top), 3=after_example(AN bottom), 4=at_depth, 5=example_msg_top, 6=example_msg_bottom, 7=outlet */
  position:
    | 'before_char'
    | 'after_char'
    | 'before_example'
    | 'after_example'
    | 'at_depth'
    | 'example_msg_top'
    | 'example_msg_bottom'
    | 'outlet';
  depth?: number;
  role?: number;
  selective: boolean;
  /** 0=and_any(not_any?), 1=or(not_all?), actual SillyTavern has 4 logics but we normalize to and/or where possible */
  selectiveLogic: 'and_any' | 'not_all' | 'not_any' | 'and_all';
  constant: boolean;
  probability: number;
  useProbability?: boolean;
  addMemo: boolean;
  sticky?: number;
  cooldown?: number;
  delay?: number;
  weight?: number;
  scanDepth?: number;
  caseSensitive?: boolean;
  matchWholeWords?: boolean;
  excludeRecursion?: boolean;
  preventRecursion?: boolean;
  useGroupScoring?: boolean;
  matchPersonaDescription?: boolean;
  matchCharacterDescription?: boolean;
  matchCharacterPersonality?: boolean;
  matchCharacterDepthPrompt?: boolean;
  matchScenario?: boolean;
  matchCreatorNotes?: boolean;
  group?: string;
  decorators?: string[];
  characterFilter?: {
    isExclude?: boolean;
    names?: string[];
    tags?: number[];
  };
}

/** @deprecated Phase 8: 用 WorldBook 替代 */
export interface Lorebook {
  id: string;
  name: string;
  description?: string;
  entries: LorebookEntry[];
  recursiveScanning: boolean;
  caseSensitive: boolean;
  matchWholeWords: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface SillyTavernLorebookExport {
  name: string;
  description?: string;
  entries: Record<
    string,
    {
      uid: number;
      key: string[];
      keysecondary: string[];
      comment: string;
      content: string;
      constant: boolean;
      selective: boolean;
      selectiveLogic: 0 | 1 | 2 | 3;
      addMemo: boolean;
      order: number;
      position: 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7;
      role: number;
      disable: boolean;
      probability: number;
      depth: number;
      group: string;
      useProbability: boolean;
      excluded: boolean;
      sticky: number;
      cooldown: number;
      delay: number;
      weight: number;
      scanDepth: number;
      caseSensitive: boolean;
      matchWholeWords: boolean;
      excludeRecursion: boolean;
      preventRecursion: boolean;
      useGroupScoring: boolean;
      matchPersonaDescription: boolean;
      matchCharacterDescription: boolean;
      matchCharacterPersonality: boolean;
      matchCharacterDepthPrompt: boolean;
      matchScenario: boolean;
      matchCreatorNotes: boolean;
      decorators: string[];
      characterFilter: {
        isExclude?: boolean;
        names?: string[];
        tags?: number[];
      };
    }
  >;
  settings?: {
    recursive_scanning?: boolean;
    case_sensitive?: boolean;
    match_whole_words?: boolean;
  };
}

// 🪦 Q-04：`MatchedEntry` 已删除。它是 v3 世界书栈（lorebook-engine/prompt-assembler，
//    已在前一批清掉）的匹配结果类型，此后唯一的活引用是 `AgentContext.lorebookMatches`，
//    而那个字段只有 8 处「写空数组」、零处读。现役世界书匹配走 `worldbook-loader.ts`。

// ========== Preset Types ==========

/**
 * 预设适用的生成方式范围：
 *   · story = 仅剧情；direct = 两种直出都可见（旧行沿用此义，免迁移）；
 *   · direct_main = 仅直出（无缓存）；direct_cached = 仅缓存直出。
 * 判定唯一入口见 `prompts/preset-resolution.ts` 的 `presetScopeMatches`。
 */
export type PresetScope = 'story' | 'direct' | 'direct_main' | 'direct_cached';

/** SillyTavern-compatible chat completion preset.
 *  `settings` stores the raw SillyTavern preset JSON (temp_openai, prompt_order, prompts, etc.)
 */
export interface ChatPreset {
  id: string;
  name: string;
  description?: string;
  /** Raw SillyTavern preset fields. For OpenAI presets this includes temp_openai, prompt_order, prompts, etc. */
  settings: Record<string, any>;
  createdAt: number;
  updatedAt: number;
  /**
   * 预设适用的生成方式（可选，无 Dexie 索引）。缺省 = 对所有方式可见；
   * 归属判定见 `prompts/preset-resolution.ts` 的 `buildPresetCatalog`。
   */
  scope?: PresetScope;
  /**
   * 出厂预设的「播种指纹」（可选，无 Dexie 索引，不升库版本）：上次播种/装包写进这一行的
   * 出厂内容指纹（`prompts/factory-preset-sync.ts` 的 `factoryPresetFingerprint`）。
   * 行内容仍等于它 = 玩家没改过，出厂更新可静默覆盖；不等 = 旧版 app 就地改过，覆盖前先另存副本。
   * 玩家预设（含复制出来的副本）一律不带这个字段。
   */
  factorySeedHash?: string;
}

// ========== Settings Types ==========

export interface ApiSettings {
  baseUrl: string;
  apiKey: string;
  model: string;
  timeout: number;
  secondary?: {
    enabled: boolean;
    baseUrl: string;
    apiKey: string;
    model: string;
    temperature?: number;
    maxTokens?: number;
  };
}

// ========== v4 API 总控 & Agent 配置 ==========

/** 单个 API 端点定义 */
export interface ApiEndpoint {
  id: string; // UUID
  name: string; // 用户自定义名称，如 'DeepSeek主号'
  provider: string; // 'deepseek' | 'openai' | 'moonshot' | 'custom'
  baseUrl: string;
  apiKey: string; // 加密存储
  defaultModel: string;
  models: string[]; // 可用模型列表
  timeout: number;
  /** Canonical API source timeout; `timeout` remains for the legacy endpoint shape. */
  timeoutMs?: number;
  /** Current persisted sources require both fields; legacy rows fail strict loading. */
  kind?: import('./types-api').ApiSourceKind;
  protocol?: import('./types-api').ApiProtocol;
  bodyOverrides?: import('./types-api').JsonObject;
  bodyOmitPaths?: string[];
  /** 源级自定义请求头（「参数跟随模型」的头那一半）；受保护头名在解析层被拒。 */
  headerOverrides?: import('./types-api').HeaderOverrides;
  /** 可选传输模式覆写；公网默认纯直连且前端隐藏，仅在兜底转发开关启用时生效。 */
  transportMode?: import('./types-api').ApiTransportMode;
  /** 源级默认采样参数；Agent 覆写优先于它。 */
  defaultParameters?: import('./types-api').LlmDefaultParameters;
  anthropicVersion?: string;
  anthropicBeta?: string[];
  revision?: number;
  /**
   * 🆕 2026-08-22 Delta 会话（ADR 设计 §8.3 / §9）：该端点的上下文窗口 token 上限，
   * 由使用者按实际 provider 配置；**不维护内置模型能力表，不按 model 名硬编码上限**。
   * 缺省（undefined）= 不做主动预算判断（provider 不返回 prompt token 时同样不猜）。
   * 消费方：prompt-session-assembler 的预算重基线公式
   *   `lastPromptTokens + max(0, lastGrowthTokens) + agent.maxTokens >= contextWindowTokens`。
   */
  contextWindowTokens?: number;
}

/** API RPM 配额身份的调用侧引用；完整 Key 只参与内存中的指纹计算。 */
export interface ApiCredentialRef {
  baseUrl: string;
  apiKey: string;
  /** 玩家可读名称；只进入等待快照，不参与凭据身份。 */
  label: string;
}

/** 一份“归一化端点 + API Key”组合的持久 RPM 策略。 */
export interface ApiRpmPolicy {
  /** SHA-256 凭据指纹；策略表不保存第二份明文 API Key。 */
  credentialId: string;
  /** 每 60 秒最多真实发送次数。 */
  rpmLimit: number;
  updatedAt: number;
}

export interface ApiRpmWaitItem {
  credentialId: string;
  label: string;
  rpmLimit: number;
  queuedCount: number;
  resumeAt: number;
}

export interface ApiRpmWaitSnapshot {
  waits: ApiRpmWaitItem[];
}

/** 单个 Agent 的配置 */
export interface AgentConfig {
  agentId: string; // 'story' | 'memory_recall' | 'plot_check' | 'request_dispatcher' | 'vars_update' | 'memory_summary' | 'plot_correct'
  enabled: boolean; // 是否启用
  apiEndpointId: string; // 指向 ApiEndpoint.id
  model: string; // 覆盖 endpoint 的默认 model
  temperature: number;
  maxTokens: number;
  topP: number;
  frequencyPenalty: number;
  presencePenalty: number;
  retryOnFail: boolean;
  /**
   * 🆕 2026-08-16: 失败自动重试次数（AgentClient.chat / chatStream 的循环上限）。
   * 缺省 = 1（兼容 retryOnFail 旧语义：true=1 次）。外部取消（abort）永不重试。
   */
  maxRetries?: number;
  timeout: number;
  userId: string; // DeepSeek 缓存隔离（自动生成）
  promptTemplate: {
    // Prompt 模板
    fixedSystem: string; // 前固定部分（缓存命中关键）
    fixedExamples: string; // Few-shot 示例
  };
  // 🪦 `worldBookIds` 已退役（内容计划 §7.2）：读取范围只来自条目路由元数据（lore-routing.ts）
  presetId?: string; // Phase 8: 该 Agent 使用的预设 ID
  /** 🆕 Agentic: 启用 OpenAI function calling（工具调用），默认 false */
  toolsEnabled?: boolean;
  /** 🆕 Agentic: 最大工具调用轮数，超限后强制输出（默认 5） */
  maxToolCallRounds?: number;
  /**
   * 🆕 Agentic: 允许的工具 ID 白名单。
   * 未设置（undefined）表示允许该 Agent 默认白名单内的全部工具；
   * 显式传入数组（含空数组 []）时仅允许列出的工具 ID（[] 表示禁用全部工具）。
   */
  allowedToolIds?: string[];
  /** 🆕 Phase 8.6: 历史对话注入层数（几轮 user+ai 对，0=不注入，不填=按 agent 类别默认） */
  historyLayers?: number;
  /** 🆕 Phase 8.6: 每条历史正文截断字数（不填=按 agent 类别默认，长正文 agent 默认更大） */
  historySlice?: number;
  /** 🆕 Phase 9: 覆盖模板中的 fixedSystem（agent-config.json 的 systemPrompt 字段）。
   * 如果设置了此字段，buildAgentMessages 将优先使用它，而不是模板中的 fixedSystem+fixedExamples。 */
  systemPrompt?: string;
  /**
   * 🆕 2026-08-22 Delta 会话（设计 §9）：该 Agent 的**单一**用户自定义末尾指令。
   * 每轮最新 user 消息末尾的一段文本（`tail_prompt` 区块），空值（undefined / 空白）
   * = 不注入。消费方：prompt-session-assembler（签名材料 + 最末区块渲染）。
   * 🔴 v1 只此一个 tail：不增加第二个 tail、优先级列表、条件表达式或 per-scope 配置。
   */
  tailPrompt?: string;
  /** 🆕 Phase 10: Custom template string with {{PLACEHOLDER}} references.
   *  If not set, the default template from placeholder-registry.ts is used. */
  template?: string;
  /** 🆕 工坊 Phase 2 / ADR-30 D5: 该 Agent 的装配 pass 是否产出 EJS `vars` 差量提交候选。
   *  默认只有 story 持权（agent-config.json 置 true）；无权 pass 求值照常、草稿即弃。
   *  机制是逐 Agent 声明的前瞻设计——将来某工坊书需要「对特定 Agent 可见 + 持久状态机」时发权即可。 */
  ejsVarsCommit?: boolean;
  /** 🆕 Phase 7e: AbortSignal for external cancellation（用于 GamePipeline abort） */
  abortSignal?: AbortSignal;
  /** 🆕 Phase 7e: 流式回调 — 设置后编排器使用 chatStream() 替代 chat() */
  streamCallbacks?: import('../agents/agent-client').StreamCallbacks;
}

// ========== Preset (Phase 8) ==========

/** Agent 预设 — 每个 Agent 的固定提示词（职责/思维链/格式） */
export interface AgentPreset {
  id: string;
  name: string;
  fixedSystem: string; // 固定系统提示词（缓存敏感）
  fixedExamples: string; // Few-shot 示例
  temperature?: number;
  maxTokens?: number;
  topP?: number;
  frequencyPenalty?: number;
  presencePenalty?: number;
}

/**
 * Agent Prompt 模板（运行时使用）
 *
 * Phase 10 起提示词装配由 placeholder 模板系统承担（`placeholder-registry.ts`）；
 * 本结构只剩「systemPrompt 缺失时的兜底文本」这一个职责。
 *
 * 🪦 Q-04：`variableContext` / `variableInstruction` 两个闭包已删除 —— 它们唯一的调用点
 *    `buildFallbackMessages` 只在「无模板」时才走，而 DEFAULT_TEMPLATES 已覆盖全部 Agent。
 */
export interface AgentPromptTemplate {
  /** 固定部分（缓存敏感 — 不变则命中） */
  fixedSystem: string;
  fixedExamples: string;
}

/** Phase 10: Placeholder resolver function signature */
export type PlaceholderResolver = (
  ctx: AgentContext,
  config: AgentConfig,
  params?: Record<string, string>,
) => string;

/** Phase 10: Local params injected by chain orchestrators (story→craft→item) */
export type LocalParams = Record<string, string>;

export interface PipelineStage {
  agents: string[]; // 本阶段运行的 Agent ID（同阶段可并行）
  waitFor: string[]; // 等待哪些 Agent 完成
  /**
   * 🆕 并行化改造（2026-08-16）：per-agent 依赖覆盖。
   * 同一 stage 内不同 Agent 的上游依赖可以不同 —— 某个 Agent 的依赖失败只跳过
   * 它自己，不连坐同 stage 的其他 Agent。缺省（或该 agent 未声明）时回退
   * `waitFor`（= 该 stage 所有 agent 共用同一组依赖，与原语义一致）。
   */
  agentWaitFor?: Record<string, string[]>;
}

export interface Pipeline {
  stages: PipelineStage[]; // 顺序执行的阶段
  /** 必须成功产出非空结果的 Agent；缺席时保持旧的“任一阶段完成即成功”语义 */
  requiredAgents?: string[];
  timeout: number; // 整体超时 ms
  retryOnFail: boolean; // 失败重试策略
}

/** 默认 Agent 管线 (Phase 10 更新; 2026-08-16 并行化重排: 6 层 → 4 层) */
export const DEFAULT_AGENT_PIPELINE: Pipeline = {
  timeout: 120000,
  retryOnFail: true,
  requiredAgents: ['story'],
  stages: [
    // Stage 0: 记忆召回 + 剧情触发检查（并行）
    { agents: ['memory_recall', 'plot_pre_check'], waitFor: [] },
    // Stage 1: 正文 AI
    { agents: ['story'], waitFor: ['memory_recall', 'plot_pre_check'] },
    // Stage 2: 请求调度 + 记忆摘要（并行 —— 两者都只依赖 story，互不依赖）
    { agents: ['request_dispatcher', 'memory_summary'], waitFor: ['story'] },
    // Stage 2.5: 日常检定 daily_check（Phase 3）—— 周期/条件结算。
    //   🔴 必须排在 dispatcher **之后**：delta_time 由 dispatcher 产出、applyTimeAdvance 也在
    //      它这一 stage 的标记处理里调用，插在之后才满足「时间推进之后再结算」。
    //   🔴 排在 vars_update **之前**：本回合新施加的状态不被同回合立刻扣计时。
    { agents: ['daily_check'], waitFor: ['story', 'request_dispatcher'] },
    // Stage 3: 变量更新 + 剧情复检（并行 —— 各自独立依赖，互不连坐：
    //          vars_update 不需要 memory_summary，plot_post_check 不需要 dispatcher）
    {
      agents: ['vars_update', 'plot_post_check'],
      waitFor: ['story', 'request_dispatcher', 'memory_summary'],
      agentWaitFor: {
        vars_update: ['story', 'request_dispatcher'],
        plot_post_check: ['story', 'memory_summary'],
      },
    },
  ],
};

/**
 * Story 上下文新模式（v2）测试档使用的管线（计划 §2.4 / §10）。
 *
 * 与 DEFAULT 的差别在前两层：`memory_recall` 单独先跑（v2 回合里它读的是每回合摘要与
 * 阶段归档，编排器按 `storyContext.recall` 走新模式召回，结果展开成正文），剧情前置检查
 * **显式等它**再跑 —— 前置检查模板读 `{{AGENT.MEMORY_RECALL}}`，并行时读到的永远是空
 * （计划 §10 第 5 步）。新模式召回失败不报错（输出空串），不会连坐前置检查与 Story。
 * 摘要仍由 memory_summary 在 Stage 2 产出（v2 回合里它换用每回合摘要契约）。
 */
export const STORY_CONTEXT_V2_PIPELINE: Pipeline = {
  timeout: 120000,
  retryOnFail: true,
  requiredAgents: ['story'],
  stages: [
    { agents: ['memory_recall'], waitFor: [] },
    { agents: ['plot_pre_check'], waitFor: ['memory_recall'] },
    { agents: ['story'], waitFor: ['memory_recall', 'plot_pre_check'] },
    { agents: ['request_dispatcher', 'memory_summary'], waitFor: ['story'] },
    {
      agents: ['vars_update', 'plot_post_check'],
      waitFor: ['story', 'request_dispatcher', 'memory_summary'],
      agentWaitFor: {
        vars_update: ['story', 'request_dispatcher'],
        plot_post_check: ['story', 'memory_summary'],
      },
    },
  ],
};

// ========== 剧情设置 (Phase 4) ==========

/** 剧情配置 — 存入 AppSettings */
export interface PlotSettings {
  mode: 'off' | 'side' | 'main';
  /** 雷点 — 生成剧情大纲时的绝对禁区（所有模式通用，仅 plot_outline 生成/重写时注入；空串=无雷点） */
  tabooContent: string;
  /** 主线专属 */
  main?: {
    durationYears: number; // 主线持续年份
    allowNonWorldbookNpc: boolean; // 是否引入世界书外 NPC
    difficultyTier?: number; // 事件难度层级 (1-7, 对应生命层级; 不填=自适应)
    genrePreference: Array<
      | 'combat'
      | 'mystery'
      | 'social'
      | 'romance'
      | 'exploration'
      | 'politics'
      | 'survival'
      | 'tragedy'
    >;
    customPreference: string; // 自定义偏好 / 主要事件输入框（可留空；留空由大纲 AI 自行构思主轴）
    chapterCount?: number; // 章节数量（用户输入的数字，空=AI 自己判断）
    eventsPerChapter?: number; // 每章事件数（用户输入的数字，空=AI 自己判断）
  };
  /** 支线专属 */
  side?: {
    focusRegion: string; // 专注区域（空=当前区域）
    chapterCount?: number; // 章节数量（用户输入的数字，0=AI 自己判断）
    eventsPerChapter?: number; // 每章事件数（用户输入的数字，0=AI 自己判断）
  };
}

export const DEFAULT_PLOT_SETTINGS: PlotSettings = {
  mode: 'off',
  tabooContent: '',
};

// ========== 剧情大纲 (Phase 4) ==========

/** 剧情大纲 — AI 生成 + 自检 + 确认 */
export interface PlotOutline {
  id: string;
  saveId: string;
  mode: 'off' | 'side' | 'main';
  /** 大纲标题（AI 生成，如"血色纹章"）— PlotPanel 头部显示 */
  title: string;
  /** 一句话摘要（≤80字，防剧透层下的可见部分） */
  summary: string;
  /** 大纲正文（AI 生成的叙事大纲） */
  content: string;
  /** 大事件结构化存储（不再每次从 content 正则重新解析） */
  chapters: Array<{ title: string; summary: string; status: 'pending' | 'active' | 'completed' }>;
  /** 自检结果（AI 对大纲的评价） */
  selfCritique?: string;
  /** 是否已确认 */
  confirmed: boolean;
  /** 大纲版本号（每次世界线变动 +1） */
  version: number;
  /** 大纲覆盖的时间范围 */
  timeRange: { start: string; end: string };
  /** 大方向锚（核心张力 / 主角主题 / 关键关系人）— post_check 演化时的「不偏离」判据 */
  directionAnchors?: string;
  createdAt: number;
  updatedAt: number;
}

/**
 * 大纲章节里的单个关键事件（plot_outline Agent 输出的结构化形状）。
 * 与 {@link PlotOutline.chapters} 的简版（仅 title/summary/status）不同 —— 这个带
 * 触发/完成/失败条件与时间窗口，供 `outlineToEvents` 在开局时生成事件树。
 */
export interface PlotKeyEventOutput {
  title: string;
  description: string;
  triggerHint?: string;
  /** 事件时间窗口（年-月粒度，如 "512-03" 到 "512-05"） */
  timeWindow?: { start: string; end: string };
  /** 完成条件提示 */
  completeHint?: string;
  /** 失败条件提示 */
  failHint?: string;
}

/**
 * 剧情大纲章节（AI 输出的结构化形状）—— `ParsedOutlineOutput.chapters` 与捏人预设共用，
 * 定义只此一份（避免 plot-outline 与 types 各写一套导致漂移）。
 */
export interface PlotChapterOutput {
  title: string;
  summary: string;
  /** 此大事件涉及的关键 NPC 议程（去中心化行动线索；主要 depth 0 大事件用） */
  npcAgendas?: string;
  /** 主角不介入时，该态势的世界默认演化（反事实基线；主要 depth 0 大事件用） */
  ifAbsent?: string;
  keyEvents: PlotKeyEventOutput[];
}

export interface AppSettings {
  key?: string;
  api: ApiSettings;
  /** 'single' = primary API handles all tasks. 'dual' = primary handles story, secondary handles variables. */
  apiMode: 'single' | 'dual';
  activePresetId: string | null;
  activeLorebookIds: string[];
  userName: string;
  characterName: string;
  theme: 'dark' | 'light';
  language: 'zh' | 'en';
  autoSave: boolean;
  autoSaveInterval: number;
  uiMode: 'game' | 'chat';
  customTags: string[];
  formatPromptTemplate: string;
  thinkingDisplay: 'fold' | 'hide' | 'inline';

  // ===== v4 新增字段 =====
  /** API 端点列表 */
  apiEndpoints: ApiEndpoint[];
  /** 每 Agent 的详细配置 */
  agentConfigs: AgentConfig[];
  /** 管线配置（可调整顺序和并行策略） */
  agentPipeline: Pipeline;
  /** 缓存策略 */
  cacheStrategy: 'disabled' | 'userid_isolated' | 'aggressive';
  /** 快照保留数上限 */
  maxSnapshotsPerSave: number;
  /** 快照保留模式：tiered=阶梯淘汰(最近5全留+旧层稀疏化) / dense=每轮都留(FIFO) */
  snapshotRetentionMode: 'tiered' | 'dense';
  /** 记忆召回上限 */
  maxMemoriesRecall: number;
  /** Phase 4: 剧情模式配置 */
  plotSettings: PlotSettings;
  /** Phase 4: Embedding 使用的 API 端点 ID */
  embeddingEndpointId: string | null;
  /** Phase 4: Embedding 模型名 */
  embeddingModel: string;
  /** Phase 4: 向量维度 */
  embeddingDimension: number;
  /** Phase 4: 多少轮后触发记忆压缩 (默认 100) */
  memoryCompressionThreshold: number;
  /** Phase 7e: 输出美化 */
  beautifierEnabled: boolean;
  /**
   * @deprecated Phase 0b: 用户规则的唯一真源已是 Dexie `beautifierRules` 表
   *   （入口 `src/ui/stores/beautifier-store.ts`）。本字段属于 v1–v3 遗留的死表
   *   `settings`，生产零读写，保留仅为不改 DEFAULT_SETTINGS 形状。
   *
   * 🔴 Phase 10i 曾并列的 `beautifierPresetRules` 已**删除**：内置 22 条预设规则
   *   （~378 KB）是 `loadPresetRules()` 从 data/defaults/beautifier-rules.json
   *   现算出来的派生缓存，给它任何持久化字段位都是制造第二真相来源。
   */
  beautifierRules: BeautifierRule[];
}

export const DEFAULT_FORMAT_PROMPT = `你必须严格按照以下 XML 标签格式输出回复，不要使用 Markdown 包裹：
<thinking>……</thinking>     ← 可选；内部任何字符都视为思考过程，不被解析
<maintext>……</maintext>     ← 必填；本回合的剧情正文，可多段，保留换行
<option>选项 A
选项 B
选项 C</option>              ← 必填；至少 2 项，每行一个
<sum>……</sum>               ← 必填；本回合一句话总结
<vars>{ "金钱": +10, "HP": 38 }</vars>   ← 选填；JSON 深合并`;

export const DEFAULT_TAGS = ['maintext', 'option', 'sum', 'vars', 'thinking', 'think'] as const;
export const DEFAULT_OPAQUE_TAGS = ['thinking', 'think'] as const;

export const DEFAULT_SETTINGS: AppSettings = {
  api: {
    baseUrl: 'https://api.openai.com/v1',
    apiKey: '',
    model: 'gpt-3.5-turbo',
    timeout: 60000,
  },
  apiMode: 'single',
  activePresetId: null,
  activeLorebookIds: [],
  userName: '用户',
  characterName: 'AI',
  theme: 'dark',
  language: 'zh',
  autoSave: true,
  autoSaveInterval: 30,
  uiMode: 'game',
  customTags: ['maintext', 'option', 'sum', 'vars', 'thinking', 'think'],
  formatPromptTemplate: DEFAULT_FORMAT_PROMPT,
  thinkingDisplay: 'fold',
  // v4 新增
  apiEndpoints: [],
  agentConfigs: [],
  agentPipeline: DEFAULT_AGENT_PIPELINE,
  cacheStrategy: 'userid_isolated',
  maxSnapshotsPerSave: 30,
  snapshotRetentionMode: 'tiered',
  maxMemoriesRecall: 20,
  // Phase 4 新增
  plotSettings: DEFAULT_PLOT_SETTINGS,
  embeddingEndpointId: null,
  embeddingModel: 'Qwen/Qwen3-Embedding-8B',
  embeddingDimension: 4096,
  memoryCompressionThreshold: 100,
  /** Phase 7e: 输出美化 */
  beautifierEnabled: true,
  beautifierRules: [],
  /** v3 M5: 战斗引擎版本（M5 翻为 v3 默认；打回 v2 仍可用，保留一个版本周期） */
};

// ========== Chat Types ==========

export interface ChatMessage {
  id: string;
  role: 'system' | 'user' | 'assistant';
  content: string;
  timestamp: number;
  /** Story 正式回合状态；缺席兼容历史消息，pending/failed 不进入正文窗口或摘要补建。 */
  storyTurnStatus?: 'pending' | 'accepted' | 'failed';
  /** 正式正文绑定的玩家输入 id；重试的旧尝试不得并入相邻回合。 */
  storyTurnKey?: string;
  /** 系统诊断或侧链文本，不是 Story 正文。 */
  diagnostic?: boolean;
  /** 原回合的游戏时间事实；补建不得使用补建时的当前时间替代。 */
  storyGameTime?: GameTime;
  /** 🆕 Phase 10h: 消息所属存档 ID（持久化到 messages 表时设置） */
  saveId?: string;
  /** 🆕 Phase 10h: 消息轮次编号（持久化到 messages 表时设置） */
  turn?: number;
  /** 🆕 系统事件数据 — 仅 role='system' 时有值，供前端渲染卡片 */
  systemEvent?: SystemEvent;
  /**
   * 🆕 正文润色前的原文（审查 GAME-07，2026-11-14）。仅 assistant 正文被「润色」改写后存在，
   * 供玩家「还原润色前」；多次润色只保留**第一次**润色前的原文，还原后删除此字段。
   * 不进任何提示词与摘要 —— 只是可还原的备份。
   */
  preRewriteContent?: string;
  /**
   * 🆕 正文分节（交互式推进，2026-11-19）。模型在 `<maintext>` 内写的 `<beat/>` 已从 content 剥掉，
   * 这里只存断点偏移与新角色登场锚点；缺席 = 旧档或模型没分节，前端按段落兜底。
   * 偏移相对 content 计；润色等改写 content 后可能失效，读取方一律经 `resolveBeatBreaks` 自校验。
   */
  stage?: StoryStage;
  /**
   * 🆕 本楼状态更新记录（状态树协议，设计 2026-11-22-mvu-projection-protocol-design §12.2）。
   * 只在新协议（`tree`）下由接纳流程写到本楼 assistant 正文消息上；旧协议楼层缺席。
   * 随消息整存整取，不升 Dexie 版本（与 `stage`、`preRewriteContent` 同一先例）。
   */
  stateUpdates?: StateUpdateRecord;
}

/** 一条状态写入 op 的处理结果（§12.1 的状态标记）。 */
export type StateUpdateOpStatus = '已应用' | '已纠正' | '已丢弃' | '已手动修订';

/** 状态树写入的动作名（JSON Patch 形状，§4.3）。 */
export type StateTreeOpAction = 'replace' | 'add' | 'remove' | 'delta' | 'move';

/** 本楼单条状态写入 op 的记录（§12.2）。 */
export interface StateUpdateOpRecord {
  /** 纠正后的树路径（形如 `/主角/生命值/当前`）。 */
  path: string;
  /** 动作。 */
  op: StateTreeOpAction;
  /** `move` 的来源路径。 */
  from?: string;
  /** 写入值（纠正后）；`remove` 缺席。 */
  value?: unknown;
  status: StateUpdateOpStatus;
  /** 纠正说明或丢弃原因（中文）；已应用且无说明时缺席。 */
  note?: string;
  /** 写入前的值。只保留在最新一楼，接纳下一楼时清掉（§12.2）。 */
  before?: unknown;
  /** 写入后的值。只保留在最新一楼，接纳下一楼时清掉（§12.2）。 */
  after?: unknown;
  /**
   * 本条已并入同一份记录列表里的另一条，由那条代表落地（值为那条在 `StateUpdateRecord.ops` 里的下标，0 起）。
   * 撤销与补差都跳过本条，改那一条。与对方的 `mergedFrom` 互指。
   */
  foldedInto?: number;
  /** 并入方式：`fold` = 同批「删一边、加一边」折叠成一条 move；`slot` = 那条穿戴的位置取自本条。 */
  foldKind?: 'fold' | 'slot';
  /** 本条吸收了哪些记录（`ops` 下标，升序），与对方的 `foldedInto` 互指。 */
  mergedFrom?: number[];
  /**
   * 条目整对象前值：本条（`数量` / `层数` 叶子上的 delta / replace）把一个名字字典条目
   * （`背包` / `装备` / `状态效果`）减没了时，记该条目在投影里的整对象前值；条目路径 = `path` 去掉末段。
   * 撤销据此整对象重建，改值先重建再按新值设置（§12.3）。只有这种情形才写。
   * 与 `before` / `after` 同为大值：只保留在最新一楼，接纳下一楼时一并清掉（§12.2）。
   */
  entryBefore?: unknown;
}

/** 本楼状态更新记录：op 列表加本楼推进的游戏分钟数（§12.2）。 */
export interface StateUpdateRecord {
  ops: StateUpdateOpRecord[];
  /** 本楼推进的游戏时间（分钟），无推进为 0。 */
  deltaMinutes: number;
}

/** 新角色登场锚点：`at` 为该人物首次现身那一节的起始偏移（第一节为 0）。 */
export interface StoryStageEnter {
  name: string;
  at: number;
}

/** 正文分节旁路数据：`breaks` 为第 2 节起每节的起始偏移（严格递增，前两字符恒为 `\n\n`）。 */
export interface StoryStage {
  breaks: number[];
  enters: StoryStageEnter[];
}

// ========== Constants ==========

/** Common SillyTavern prompt_order identifiers used in OpenAI presets. */
export const DEFAULT_PROMPT_ORDER = [
  { identifier: 'main', name: 'Main Prompt', role: 'system' as const },
  { identifier: 'worldInfoBefore', name: 'World Info (Before)', role: 'system' as const },
  { identifier: 'charDescription', name: 'Character Description', role: 'system' as const },
  { identifier: 'charPersonality', name: 'Character Personality', role: 'system' as const },
  { identifier: 'scenario', name: 'Scenario', role: 'system' as const },
  { identifier: 'personaDescription', name: 'Persona Description', role: 'system' as const },
  { identifier: 'dialogueExamples', name: 'Dialogue Examples', role: 'system' as const },
  { identifier: 'chatHistory', name: 'Chat History', role: 'system' as const },
  { identifier: 'worldInfoAfter', name: 'World Info (After)', role: 'system' as const },
  { identifier: 'groupNudge', name: 'Group Nudge', role: 'system' as const },
];

export function createDefaultPreset(): Omit<ChatPreset, 'id' | 'createdAt' | 'updatedAt'> {
  return {
    name: '默认预设',
    description: 'SillyTavern 兼容的默认 OpenAI 预设',
    settings: {
      temp_openai: 0.8,
      freq_pen_openai: 0,
      pres_pen_openai: 0,
      top_p_openai: 0.9,
      top_k_openai: 0,
      top_a_openai: 0,
      min_p_openai: 0,
      repetition_penalty_openai: 1,
      openai_max_context: 4096,
      openai_max_tokens: 2048,
      stream_openai: false,
      max_context_unlocked: false,
      chat_completion_source: 'openai',
      openai_model: 'gpt-3.5-turbo',
      main: "Write {{char}}'s next reply in a fictional chat between {{char}} and {{user}}.",
      nsfw: '',
      jailbreak: '',
      enhanceDefinitions: '',
      impersonation_prompt: '',
      new_chat_prompt: '',
      new_group_chat_prompt: '',
      new_example_chat_prompt: '',
      continue_nudge_prompt: '',
      wi_format: '',
      group_nudge_prompt: '',
      scenario_format: '',
      personality_format: '',
      prompts: [],
      prompt_order: DEFAULT_PROMPT_ORDER.map((p, _i) => ({ ...p, enabled: true })),
    },
  };
}

// ========== v3 Game Mode Types ==========

export interface ParsedTags {
  thinking: string;
  maintext: string;
  options: string[];
  sum: string;
  varsRaw: string;
  varsCommands: VarsPatch;
  unknown: Record<string, string>;
}

/** 输出美化规则 — 正则替换管道 */
export interface BeautifierRule {
  id: string;
  name: string;
  scope: 'maintext' | 'options' | 'summary' | 'thinking' | 'global';
  pattern: string;
  flags: string;
  replacement: string;
  enabled: boolean;
  order: number;
  isBuiltin: boolean;
  /** 从最新对话消息起算的零基深度下限（ST regex minDepth 兼容）。 */
  minDepth?: number;
  /** 从最新对话消息起算的零基深度上限（ST regex maxDepth 兼容）。 */
  maxDepth?: number;
  /** 自动启用绑定 — 匹配时规则自动 enable 且不可手动关 */
  autoEnable?: {
    /** 世界书 ID 集合（如 ['system_core']） */
    worldBookIds?: string[];
    /** 具体条目的全局命名空间 UID。 */
    worldBookEntryUids?: string[];
    /** 角色名集合（如 ['妲丽安']） */
    characterNames?: string[];
  };
  /** 分组标签 — UI 折叠区按来源分组 */
  group?: string;
  /** 🔒 系统自动管理标记（运行时计算，不持久化） */
  locked?: boolean;
}

/**
 * Untrusted regex persistent storage.
 *
 * The dedicated Dexie table is the single shared untrusted namespace for every
 * regex, trust level, and preview. Iframes receive only a synchronous mirror
 * (`localStorage` / `window.regexStorage`), never an application table or a
 * caller-selected namespace. Host code enforces 5 MiB, 1024 keys, and a
 * 4096-byte UTF-8 key limit before persisting or broadcasting mutations.
 */
export interface RegexStorageRecord {
  key: string;
  value: string;
  updatedAt: number;
}

/**
 * 变量更新补丁 —— **声明式效果（`EffectDefinition.payload`）的载荷格式**。
 *
 * 唯一实现是 `effect-runtime.executeVarsPatch`，它把四个字段各自翻成 `StatePatch`
 * 交给 StateManager（ADR-21）。别把它跟下面的 {@link VarPathOps} 弄混 ——
 * 两者形状相近但用途不同，Q-12 之前正是因为两个同名 `applyVarsPatch` 各认一半字段，
 * 才让「按类型签名构造的补丁被无声吞掉一半」成为可能。
 */
export interface VarsPatch {
  /** 深合并到 chat.variables */
  merge: Record<string, any>;
  /** v4 新增: replace 操作 — 直接替换指定路径的值 */
  replace?: Array<{ path: string; value: any }>;
  /** v4 新增: delta 操作 — 对数值型变量做增量 */
  delta?: Array<{ path: string; amount: number }>;
  /** v4 新增: insert 操作 — 在数组指定位置插入 */
  insert?: Array<{ path: string; value: any; index?: number }>;
}

/**
 * 路径级变量操作集 —— `var-resolver.applyPathOps` 的入参（Q-12）。
 *
 * 与 {@link VarsPatch} 的分工：
 * - `VarsPatch` 是**效果系统的声明式载荷**，`merge` 必填，由 effect-runtime 翻成 StatePatch。
 * - `VarPathOps` 是**直接作用在变量树上的路径操作**，没有 `merge`，多 `remove`/`move`，
 *   由 `applyPathOps` 就地算出新树。EJS 差量（`ejs-vars-diff`）产出的就是这个形状。
 *
 * 之前这份形状是就地写死在 `applyVarsPatch` 形参上的匿名结构（既不叫这个名字、
 * 也没进 types.ts），于是 `types.ts` 上那份类型声明的承诺比任何实现都大。
 */
export interface VarPathOps {
  /** 直接替换指定路径的值 */
  replace?: Array<{ path: string; value: any }>;
  /** 对数值型变量做增量 */
  delta?: Array<{ path: string; amount: number }>;
  /** 在数组指定位置插入（缺 index 则追加） */
  insert?: Array<{ path: string; value: any; index?: number }>;
  /** 删除指定路径 */
  remove?: Array<{ path: string }>;
  /** 把一个路径的值搬到另一个路径 */
  move?: Array<{ from: string; to: string }>;
}

export type Task = 'story' | 'summary' | 'vars';
export type ApiTarget = 'primary' | 'secondary';

// ═══════════════════════════════════════════════════════════
// v4 新增类型 — 多 Agent 引擎架构
// ═══════════════════════════════════════════════════════════

// ========== 角色系统 (Character System) ==========

// M2: EquipmentSlot 接口已删除 — 装备不是独立实体，是物品的状态。
// 装备 = inventory 中 equippedSlot 非空的物品（规范 §3）。

/** 技能 */
export interface Skill {
  /** @deprecated 逻辑键=name（规范铁律1）。M2 起引擎不再读写，M3 后翻译层不再生成，仅为旧存档数据兼容保留字段位 */
  id?: string;
  name: string;
  description: string;
  type: 'active' | 'passive';
  /** 🆕 2026-09-11: 技能品质（普通~唯一）。item_gen `<skill quality="...">` 产出，与物品 `rarity` 同名同义。
   *  缺省 = 未定（UI 不再编造「史诗」，回落 `inferQuality` / 中性色） */
  rarity?: QualityLevel;
  cost?: { type: 'HP' | 'MP' | 'SP'; amount: number };
  /**
   * 🆕 解析不了的消耗原文（状态树协议 §5.2 / §5.7，2026-11-22）。与 `cost` 互斥：
   * 写入可解析的消耗时设 `cost` 并清本字段，不可解析时设本字段并清 `cost`（由 StateManager 把守）。
   * 显示时优先于 `cost`。
   */
  costText?: string;
  cooldown?: number; // 剩余冷却时间
  maxCooldown?: number;
  level?: number;
  /** 🆕 效果词条: 词条名→中文描述 (AI写, 前端展示) */
  effects?: Record<string, string>;
  /** 🆕 skillPower 链路修复 (2026-08-04): 主体技能威力。item_gen 按 Tier→威力区间表填，
   *  战斗结算进 calcInitialDamage 公式「属性×10×层级系数 + 技能威力 + 武器攻击力」。
   *  被动/纯辅助技能可 undefined；战斗结算缺省=0。 */
  skillPower?: number;
  /** 🆕 skillPower 链路修复: 关联属性（公式"属性×10×系数"取哪一维）。主动攻击技能由 item_gen 定型：
   *  法术/能量类=int、物理类=str、敏捷类=dex。 */
  relevantAttribute?: 'str' | 'dex' | 'con' | 'int' | 'spi';
  /** 🆕 skillPower 链路修复: 主体威力的伤害类型（结算通道）。法术=能量、物理=物理、精神攻击=精神。 */
  damageType?: DamageType;
  /** 🆕 entity_gen (2026-10-02): 协议文本 —— 条目 XML 的原样内文（零丢失，AI 依协议文本结算）。
   *  与 description 的分工：description 是剥掉标签的纯文本（给人看），protocolText 是原始条目文本（给 AI 读） */
  protocolText?: string;
  /** 🆕 entity_gen (2026-10-02): 标签原文集合（`<tag>` 子元素 + AI 直写的 `[...]`），只存文本不建强类型 */
  tags?: string[];
}

/** 背包物品 */
export interface InventoryItem {
  /** @deprecated 逻辑键=name（规范铁律1）。M2 起引擎不再读写，M3 后翻译层不再生成，仅为旧存档数据兼容保留字段位 */
  id?: string;
  name: string;
  description?: string;
  quantity: number;
  /** 🆕 穿戴槽位（EQUIP_SLOTS 枚举值）；null/undefined = 躺背包。装备不是独立实体，是物品的状态（规范 §3） */
  equippedSlot?: string | null;
  type?: string; // 'weapon' | 'armor' | 'consumable' | 'material' | 'quest'
  rarity?: '普通' | '优良' | '稀有' | '史诗' | '传说' | '神话' | '唯一';
  /** 🆕 M2: 装备数值加成（装备并入物品后归物品所有，规范 §3.1） */
  stats?: Record<string, number>;
  /** 🆕 M2: 当前耐久（规范 §3.1） */
  durability?: number;
  /** 🆕 M2: 最大耐久（规范 §3.1） */
  maxDurability?: number;
  data?: Record<string, any>;
  /** 🆕 效果词条: 词条名→中文描述 (AI写, 前端展示) */
  effects?: Record<string, string>;
  /** 🆕 entity_gen (2026-10-02): 协议文本 —— 条目 XML 的原样内文（零丢失） */
  protocolText?: string;
  /** 🆕 entity_gen (2026-10-02): 标签原文集合（`<tag>` + `[...]`），只存文本 */
  tags?: string[];
}

/** 状态效果 */
export interface StatusEffect {
  /** @deprecated 逻辑键=name（规范铁律1）。M2 起引擎不再读写，M3 后翻译层不再生成，仅为旧存档数据兼容保留字段位 */
  id?: string;
  name: string;
  description: string;
  category: '增益' | '减益' | '特殊'; // 世界书三分类
  stacks: number; // 层数
  /** 🆕 最大层数, undefined=无上限, 1 且 stackable=false=不可叠 */
  maxStacks?: number;
  /** 🆕 是否可叠加层数, 默认 true. false=永远1层 */
  stackable?: boolean;
  remainingTime: number | null; // 剩余时间, null=永久
  /**
   * 🆕 解析不了的时长原文（状态树协议 §5.2 / §5.7，2026-11-22），如「直到离开城镇」。
   * 有值时 `remainingTime` 为 null；之后任何一次写入 `remainingTime`（数值或 null）同时清掉本字段
   * （由 StateManager 把守）。显示时优先于数值时长。
   */
  durationText?: string;
  /** 🆕 F07: 已流逝但不足一个时间单位的小数余量。当前仅供 timeUnit='小时' 使用——
   *   `applyTimeAdvance` 把本次推进的分钟累进这里，每满整小时才扣 remainingTime，
   *   避免「30 分钟×2 次两次 floor(30/60)=0、一小时效果永不到期」的分区依赖。
   *   缺省 undefined = 0；旧存档缺失即按无余量处理（迁移只认当时表示的整值，不回溯）。 */
  carryMinutes?: number;
  timeUnit: '回合' | '分钟' | '小时'; // 时间单位（战斗中=回合，脱战=分钟/小时）
  source: string; // 来源 [分类]-[施加者]; [解除方式]
  effects: Record<string, number>; // 效果数值化 (保留, 简单数值效果)
  /** 🆕 效果词条: 词条名→中文描述 (AI写, 前端展示) */
  effectDescriptions?: Record<string, string>;
  /** 🆕 M2: buff id 前缀 —— 施加该 buff 的物品/技能名（"幽怨之剑"）。
   *  buff id = sourceKey ? `${sourceKey}.${name}` : name。与 source 展示串正交（source 承载"[分类]-[施加者];[解除方式]"） */
  sourceKey?: string;
  /** 🆕 M2: 生命周期类型（对齐 [状态规则] 4 种）。缺省=按 timeUnit 推导（'回合'→战斗型；remainingTime=null→持续型） */
  lifecycle?: '战斗' | '持续' | '触发' | '条件';
  /** 🆕 entity_gen (2026-10-02): 协议文本 —— 条目 XML 的原样内文（零丢失） */
  protocolText?: string;
  /** 🆕 entity_gen (2026-10-02): 标签原文集合（`<tag>` + `[...]`），只存文本 */
  tags?: string[];
}

// ===== 登神长阶 (Ascension) 子类型 =====

/** 要素 (Lv.13-16, 上限3) */
export interface ElementDetail {
  name: string;
  description: string;
  effects: string[]; // 被动效果列表
  /** 🆕 Phase 9: 词条名→中文描述 (AI 编写, 前端展示, 与 Skill.effects 对齐) */
  effectDescriptions?: Record<string, string>;
}

/** 权能 (Lv.17-20, 3要素→1权能) */
export interface AuthorityDetail {
  name: string;
  description: string;
  effects: string[];
  costDescription: string; // 消耗描述 (如 '25% 最大MP+SP+攻击+动作')
  /** 🆕 Phase 9: 词条名→中文描述 */
  effectDescriptions?: Record<string, string>;
}

/** 法则 (Lv.21-24) */
export interface LawDetail {
  name: string;
  description: string;
  effects: string[];
  costDescription: string;
  /** 🆕 Phase 9: 词条名→中文描述 */
  effectDescriptions?: Record<string, string>;
}

/** 统一角色状态 — NPC/主角/怪物/召唤物 共用 */
export interface CharacterState {
  // ===== 基础信息 =====
  id: string;
  /** 🆕 归属存档（一等字段，数据字段规范 铁律1/第1.2节；替代 customFields.saveId） */
  saveId: string;
  type: 'player' | 'npc' | 'monster' | 'summon';
  name: string;
  race: string;
  identity: string[]; // 身份标签
  occupation: string[]; // 职业标签

  // ===== 生命层级 =====
  tier: number; // 1-7
  tierName: string; // '普通' | '中坚' | '精英' | '史诗' | '传说' | '神话' | '神祗'
  level: number; // 1-25
  totalExp: number;
  expToNext: number;

  // ===== 五维属性 =====
  attributes: {
    str: number;
    dex: number;
    con: number;
    int: number;
    spi: number;
  };
  freeAttrPoints: number;

  // ===== 资源 =====
  hp: number;
  maxHp: number;
  mp: number;
  maxMp: number;
  sp: number;
  maxSp: number;
  /**
   * 🆕 资源上限的「额外」部分（状态树协议 §5.6，2026-11-22）：整数，可为负。
   * 有效上限 = max(1, 基础 + 额外)，基础恒由 `calcResources(tier, attributes)` 现算、不落库；
   * `maxHp` 等仍存有效总值。缺席时读作 `maxHp − 基础`（旧档总上限不变），见 `character/resource-caps.ts`。
   */
  maxHpBonus?: number;
  /** 🆕 法力上限的「额外」部分，语义同 `maxHpBonus`。 */
  maxMpBonus?: number;
  /** 🆕 体力上限的「额外」部分，语义同 `maxHpBonus`。 */
  maxSpBonus?: number;

  // ===== 登神长阶 (Lv.13+) =====
  ascension: {
    enabled: boolean; // 是否开启登神长阶
    elements: ElementDetail[]; // 要素 (Array, 有序, Phase 9: Record→Array)
    authority: AuthorityDetail[]; // 权能 (Array, 有序, Phase 9: Record→Array)
    law: LawDetail[]; // 法则 (Array, 有序, Phase 9: Record→Array)
    deityPosition: string; // 神位 (Lv.25)
    divineKingdom: {
      // 神国 (Lv.25巅峰)
      name: string;
      description: string;
    };
  };

  // ===== 装备/技能/背包 =====
  // M2: equipment[] 已删除 — 装备 = inventory 中 equippedSlot 非空的物品（规范 §3）
  skills: Skill[];
  inventory: InventoryItem[];
  statusEffects: StatusEffect[];

  // ===== 经济 =====
  money: number; // G

  // ===== 位置 =====
  location: string; // 当前详细位置路径（地理）
  /** 是否在主角附近/同场景（在场）。true=可被叙事直接互动；false=离场/远处/退场。
   *  AI 通过 vars_update 在角色进场/离场时切换。严格 === true 判断。 */
  present: boolean;

  // ===== 冒险者等级 =====
  adventurerRank: string; // '未评级' | 'D' | 'C' | 'B' | 'A' | 'S'

  // ===== 当前行为 =====
  currentAction: string;

  // ===== 血脉 (Phase 5) =====
  /** 血脉 ID 列表 — AI 通过世界书演绎具体效果 */
  bloodlineIds?: string[];

  /** 🆕 怪物/召唤物集群数量（哥布林 ×3 = 一条记录）。仅 type='monster'|'summon' 使用，缺省 1（规范 §2.2） */
  quantity?: number;
  /** 🆕 外貌描述（从 customFields.physics/appearance 升正式字段，规范 §2.1） */
  appearance?: string;
  /** 🆕 背景故事（从 customFields.backstory/background 升正式字段） */
  background?: string;
  /** 🆕 性格（从 customFields.personality 升正式字段） */
  personality?: string;
  /** 🆕 性别（从 customFields.gender 升正式字段） */
  gender?: string;
  /** 🆕 服装（从 customFields.clothing/outfit 升正式字段） */
  outfit?: string;
  /** 🆕 心里话（从 customFields.thoughts 升正式字段，好感度系统的叙事侧数据） */
  thoughts?: string;
  /** 原生定义的存档副本；初始资料不随游玩反写内容库。 */
  definition?: import('./types-character').CharacterDefinition;
  aliases?: string[];
  goals?: string;
  /**
   * 年龄锚点（开局时的年龄 + 生日）—— 年龄的唯一真源，当前年龄 = `ageAt(ageAnchor, gameTime)`，不落库。
   * 账务字段：由 Code 在实例化时经 `ensureCharacterAge` 写入，AI 不可改。
   * 仅旧存档里尚未回填的角色可能缺失。
   */
  ageAnchor?: import('./types-character').CharacterAgeAnchor;
  /** 初登场回合；只用于约束生成的过去，不交由模型填写。 */
  introducedBy?: string;

  // ===== 扩展字段 =====
  customFields: Record<string, any>;
}

/** 创建默认空角色状态 */
export function createDefaultCharacterState(
  overrides: Partial<CharacterState> = {},
): CharacterState {
  return {
    id: crypto.randomUUID(),
    saveId: '',
    type: 'npc',
    name: '',
    race: '人类',
    identity: [],
    occupation: [],
    tier: 1,
    tierName: '普通',
    level: 1,
    totalExp: 0,
    // 🆕 累计表语义（2026-08-24）：Lv1 累计门槛 = 120（旧 expCap=100 已退役）。
    //    types.ts 不 import exp-table（会成环），此处用字面量对齐 exp-table.LEVEL_XP_TABLE[1]。
    expToNext: 120,
    attributes: { str: 10, dex: 10, con: 10, int: 10, spi: 10 },
    freeAttrPoints: 0,
    hp: 100,
    maxHp: 100,
    mp: 50,
    maxMp: 50,
    sp: 50,
    maxSp: 50,
    ascension: {
      enabled: false,
      elements: [],
      authority: [],
      law: [],
      deityPosition: '',
      divineKingdom: { name: '', description: '' },
    },
    skills: [],
    inventory: [],
    statusEffects: [],
    money: 0,
    location: '',
    present: true,
    adventurerRank: '未评级',
    currentAction: '',
    customFields: {},
    ...overrides,
  };
}

// ========== 角色卡导入格式 ==========

/** 可导入的角色卡格式 */
export interface CharacterCard {
  name: string;
  description: string;
  personality: string; // 五维编码 wOaGz(A)
  scenario: string;
  firstMes: string;
  mesExample: string;

  // SillyTavern 扩展
  spec: string;
  spec_version: string;
  data: {
    extensions: {
      regex_scripts?: any[]; // 前端脚本注入
    };
    character_book?: SillyTavernLorebookExport; // 角色专属世界书
  };

  // 引擎元数据
  _engine: {
    gameSettings: {
      initialLevel: number;
      initialAttributes: Record<string, number>;
      // M2: initialEquipment 改为带 equippedSlot 的物品（装备=物品的状态，规范 §3）
      initialEquipment: InventoryItem[];
      initialSkills: Skill[];
    };
    displayConfig: {
      avatar: string; // 头像 URL/base64
      theme: string; // 角色专属配色
    };
  };
}

// ========== 记忆系统 (Memory System) ==========

/**
 * Embedding 空间元数据（F09 — 向量溯源指纹）
 *
 * 描述「这条向量是在哪个 embedding 空间里算出来的」。召回时只有 `spaceId` 相同的
 * 向量参与余弦排名；无此元数据的存量记录视为 legacy，**不假定兼容**（维度相同也
 * 不能证明同一空间），走 importance/recency 兜底直到显式重嵌入。
 *
 * 🔴 `spaceId` 只由非机密语义输入派生（归一化 endpoint 身份 + 模型 + 维度 +
 * 预处理版本）—— **绝不含 API Key / URL userinfo / query / hash**；key 轮换不改变
 * 空间身份。模型别名背后换了真模型而没改别名时本指纹无法察觉，需显式的空间版本
 * bump（空间指纹含预处理版本，bump 版本即换空间），不宣称做不到的兼容检测。
 */
export interface EmbeddingMetadata {
  /** 空间指纹：归一化 endpoint 身份 + 模型 + 维度 + 预处理版本的派生串 */
  spaceId: string;
  /** 产生这条向量时实际使用的模型别名 */
  model: string;
  /** 向量维度 */
  dimensions: number;
  /** 文本预处理版本（输入拼接规则集的标识；变更会推导进新空间） */
  preprocessingVersion: string;
  /** 被嵌入文本的确定性指纹（重嵌入时校验「要嵌的文本没变」用） */
  contentRevision: string;
  /** provider 报告的模型版本（OpenAI 兼容端点通常不可得；缺席即诚实不宣称） */
  modelRevision?: string;
}

/** 记忆记录 — MEM00XXX 编号 */
export interface MemoryRecord {
  id: string; // 'MEM000001'
  saveId: string; // 所属存档
  createdAt: number; // 游戏时间戳
  realTimestamp: number; // 真实时间戳
  timeRange: {
    // 时间跨度
    start: string; // 游戏时间字符串
    end: string; // 游戏时间字符串
  };
  /** 正文 — 对 AI 可见，≥200 字 */
  content: string;
  /** 暗线 — 仅引擎使用，AI 不可见 */
  hiddenLine: string;
  /** 关键词索引（用于召回匹配） */
  keywords: string[];
  /** 关联的角色 ID */
  relatedCharacterIds: string[];
  /** 重要度 (0-10) */
  importance: number;
  /** Embedding 向量（Phase 4 — 用于语义召回，维度取决于 embedding 模型） */
  embedding?: number[];
  /** Embedding 空间元数据（F09 — 缺失 = legacy 记录，召回走重要性兜底） */
  embeddingMeta?: EmbeddingMetadata;
}

// ========== 剧情系统 (Plot System) ==========

/** 嵌套剧情事件 — 扁平存储，childrenIds 引用 */
export interface PlotEvent {
  id: string;
  saveId: string;
  title: string;
  description: string;
  /** 事件状态 */
  status: 'pending' | 'active' | 'completed' | 'skipped' | 'failed';
  /** 触发条件（世界演化/收束条件的自然语言提示） */
  triggerCondition?: string;
  /** 完成条件（世界演化/收束条件的自然语言提示） */
  completeCondition?: string;
  /** 失败条件（世界演化/收束条件的自然语言提示） */
  failCondition?: string;
  /** 时间范围 */
  timeWindow?: { start: string; end: string };
  /** 子事件 ID 列表（扁平存储，运行时通过 resolvePlotTree() 重建嵌套树） */
  childrenIds: string[];
  /** 父事件 ID */
  parentId?: string;
  /** 排序权重 */
  order: number;
  /** 关联角色 */
  relatedCharacterIds: string[];
  /** 关联地点 */
  location?: string;
  /** 世界线变动标记 */
  worldLineChanged: boolean;
  /** 玩家可见性: hidden=未揭示(面板不显示) / revealed=已揭示（pre_check 触发时翻转） */
  visibility: 'hidden' | 'revealed';
  /** 所属大事件标题（逻辑键=名字，铁律1） */
  chapterTitle?: string;
  /** 此大事件涉及的关键 NPC 议程（去中心化行动线索，自然语言多议程描述；主要 depth 0 大事件用） */
  npcAgendas?: string;
  /** 主角不介入时，该态势的世界默认演化（反事实基线；主要 depth 0 大事件用） */
  ifAbsent?: string;
  /** 剧情层级深度 */
  depth: number;
  createdAt: number;
  updatedAt: number;
}

/** 运行时剧情树节点 — 嵌套结构 */
export interface PlotEventNode extends Omit<PlotEvent, 'childrenIds'> {
  children: PlotEventNode[];
}

/** 将扁平 PlotEvent 列表重建为嵌套树 */
export function resolvePlotTree(flatEvents: PlotEvent[]): PlotEventNode[] {
  const map = new Map<string, PlotEventNode>();
  const roots: PlotEventNode[] = [];

  for (const e of flatEvents) {
    // childrenIds 是扁平存储用的，树节点改用 children —— 解构剥掉它（重命名成 `_` 前缀
    // 才能同时满足「必须占位」与 no-unused-vars）
    const { childrenIds: _childrenIds, ...rest } = e;
    map.set(e.id, { ...rest, children: [] });
  }
  for (const node of map.values()) {
    if (node.parentId && map.has(node.parentId)) {
      map.get(node.parentId)!.children.push(node);
    } else {
      roots.push(node);
    }
  }
  // Sort children by order
  const sortChildren = (nodes: PlotEventNode[]) => {
    nodes.sort((a, b) => a.order - b.order);
    for (const n of nodes) sortChildren(n.children);
  };
  sortChildren(roots);
  return roots;
}

// ========== 存档系统 (Save System) ==========

/**
 * 快照列表的**冻结缩略** —— 打快照那一刻从载荷里抄下来的几个纯展示字段。
 *
 * 🔴 它不是第二个真源：任何**逻辑**（恢复 / 淘汰 / 导入导出）一律读 `SnapshotPayload`，
 *    这里的值只喂快照面板那一行字。存在的理由是列表要显示「主角 HP / 游戏内日期」，
 *    而为了这两行去读 30 份整档载荷，正是拆表要消灭的那笔开销。
 *    旧行没有这个字段（三态：缺席 = 那一行不显示），迁移时从载荷回填。
 */
export interface SnapshotPreview {
  /** 主角名（载荷 characters 里 type==='player' 那位） */
  playerName?: string;
  hp?: number;
  maxHp?: number;
  /** 游戏内时间（列表显示「纪元 X年Y月Z日」） */
  gameTime?: GameTime;
}

/**
 * 快照**元数据** — `snapshots` 表的一行（M5 规范 §11.2 的轻量半边）。
 *
 * 🔴 列表（`getSnapshots`）与淘汰（`trimSnapshots`）**只读这一层**：整份对话历史
 *    在载荷行里，而这两个动作每回合都跑，读进来只为按 turn/createdAt 排个序。
 */
export interface SnapshotMeta {
  /** Code 生成 UUID */
  id: string;
  /** 所属存档（一等字段） */
  saveId: string;
  /** 现实时间戳 */
  createdAt: number;
  /** 触发原因: turn=每轮一拍 / manual=手动 / pre-combat=战斗前 */
  reason: 'turn' | 'manual' | 'pre-combat';
  /** 对话回合游标（恢复时截断 messages 用；旧快照无 messages 时的兜底） */
  turn: number;
  /** 展示缩略（见 SnapshotPreview；旧行缺席） */
  preview?: SnapshotPreview;
}

/**
 * 快照**载荷** — `snapshotPayloads` 表的一行，`id` 与元数据行**同值**。
 *
 * 只有恢复 / 导入导出会读它。`saveId` 冗余在这里是为了删存档能按索引整批级联，
 * 不必先把元数据行查出来。
 */
export interface SnapshotPayload {
  /** = 对应 `SnapshotMeta.id` */
  id: string;
  /** 所属存档（级联删除的索引） */
  saveId: string;
  /** 角色状态深拷贝 */
  characters: CharacterState[];
  characterChronicle?: import('./types-character').CharacterChronicleEntry[];
  /** 存档档案深拷贝（任务/时间/好感/变量随行） */
  saveProfile: SaveProfile;
  /** 剧情事件深拷贝（🆕 回退时覆写恢复；可选=兼容旧快照，恢复时空数组兜底） */
  plotEvents?: PlotEvent[];
  /**
   * 🆕 对话消息深拷贝（恢复时整体覆写 messages —— 快照能**向前**恢复的基石）。
   * 旧快照无此字段 → 恢复退化为按 turn 截断（旧行为，无法找回已删消息）。
   */
  messages?: ChatMessage[];
}

/**
 * 快照**合体形状** — 打快照与恢复这两个调用点用它（元数据 + 载荷各字段拼在一起）。
 *
 * 形状与拆表前的 `Snapshot` **逐字段相同**（`preview` 是新增的可选项），所以老备份里
 * 那种整份内嵌的快照行照样是合法的 `Snapshot` —— 导入侧正是靠这一点吃下旧格式。
 */
export type Snapshot = SnapshotMeta & Omit<SnapshotPayload, 'id' | 'saveId'>;

/** 存档槽 — 10 槽，快照上限见 AppSettings.maxSnapshotsPerSave */
export interface SaveSlot {
  id: string;
  name: string;
  slot: number; // 0-9
  createdAt: number;
  updatedAt: number;
  /** 当前活跃快照 ID（指向 snapshots 表记录；恢复机制 M5 重建） */
  activeSnapshotId: string | null;
  /** 存档级元数据 */
  metadata: {
    characterName: string;
    userName: string;
    gameStartTime: string;
    totalTurns: number;
    /** 建档时明确选择，存档生命周期内固定；旧档缺席按 Agent 运行。 */
    generationMode?: 'agent' | 'direct' | 'direct_cached';
    /** 存档级启用的全局 UID（如 fated:system_core/dalian）。 */
    enabledWorldBookEntries?: string[];
    /**
     * 本存档勾选的插件 id（插件系统 §3.5）。只是「勾选」：实际生效还要本机的按存档确认
     * （`PluginRecord.saveConsents`）与自检通过，所以导入的存档在本机一律要重新确认。
     */
    enabledPluginIds?: string[];
    /** 首次启用插件时置上、永不清除：此后本存档的美化帧一律走加固模式（§4.4） */
    pluginHardened?: true;
    /** 建档时冻结所选原生角色；旧存档缺席时从仍启用的旧资料兼容读取。 */
    characterDefinitions?: import('./types-character').CharacterDefinition[];
    /** Phase 10h: 创角时的开场提示词文本 */
    openingPrompt?: string;
    /**
     * Phase 10h: 开场 Prompt 是否已发送给 AI。
     * 直出模式下为 true 且历史里已有被接纳的 assistant 正文后，buildContext 不再供
     * `ctx.openingPrompt`（不随 direct_state 重发）。
     */
    openingPromptConsumed?: boolean;
    /**
     * 开局装备/道具/技能是否已在建档时结构化落库（`content/start-loadout.ts` 的 `buildStartLoadout`）。
     *
     * true = 新档：初始技能已在主角 `skills` 里，管线不再把 openingPrompt 交给
     * `{{SKILL_STATE}}` 重解析（开场提示词仍作首条用户消息发送）。
     * 缺席 = 旧档：沿用「开场提示词声明 → dispatcher 发 entity_gen 请求」的旧路径。
     */
    startLoadoutPersisted?: boolean;
    /**
     * Story 上下文与记忆新模式（v2）的**永久**测试档标记。
     *
     * 🔴 只由代码在建档时写入（`createStoryContextV2Marker`），切换开关、重置配置、
     *    快照回退与导入导出都不得清除。缺席 = 普通存档，只能在旧模式下使用。
     *    判定一律走 `story/story-context-mode.ts` 的 `isStoryContextV2Save`。
     */
    storyContextV2?: StoryContextV2SaveMarker;
    /** Opening-only lore results; travels with the save, outside rollbackable variables. */
    fixedLore?: FixedLoreSnapshot;
  };
}

/**
 * Story 上下文新模式（v2）的**每回合短期摘要片段**（Dexie v27 `storyTurnSummaries`）。
 *
 * 一回合可按事件分成多段（计划 D28 / §8.3），每段是归档覆盖的最小单元。
 * 只有测试档会写这张表；旧模式记忆仍在 `memories`，两边互不读取。
 *
 * 🔴 来源绑定以**消息 id** 为准（计划 §7.3）：`sourceTurnKey` 是回合的玩家输入消息 id
 *    （开场无输入时取首条 Story 正文 id），`sourceMessageIds` 是该回合全部正式消息 id。
 *    重生成后正文消息换了 id，旧片段自然失效，不靠 turn 序号或时间戳判断。
 */
/** Story 记忆来源契约。指纹仅含有序角色/正文；备份重发消息 id 时原样保留。 */
export interface StoryMemorySource {
  sourceTurnKey: string;
  sourceMessageIds: string[];
  /** 旧 v2 缺席时不能证明正文未修订，读取失效并可补建，不自动回填。 */
  sourceFingerprint?: string;
}

export interface StoryMemoryGameTimeRange {
  start: GameTime | null;
  end: GameTime | null;
}

export interface StoryTurnSummaryRecord extends StoryMemorySource {
  id: string;
  saveId: string;
  sourceTurnKey: string;
  sourceMessageIds: string[];
  /** 同一回合内的片段顺序 */
  order: number;
  content: string;
  /** 片段所属事件名（可空：闲聊不强制归类） */
  eventName?: string;
  /** 模型提取的叙事实体名；旧行缺席保留未知，不以空数组伪造。 */
  characters?: string[];
  locations?: string[];
  topics?: string[];
  /** 代码读取原回合事实，不能拿补建时的当前时间代替。 */
  gameTimeRange?: StoryMemoryGameTimeRange;
  createdAt: number;
  /**
   * 召回用向量（可选，与 `embeddingMeta` 原子成对）：配置了 Embedding 源时在落库前计算，
   * 失败或未配置 = 两者都缺席，召回按兜底排序处理。规则同 `MemoryRecord`（F09）。
   */
  embedding?: number[];
  embeddingMeta?: EmbeddingMetadata;
}

/** 事件结束的三种方式（计划 D09 / Q03）：成功完成、放弃、失败都触发归档。 */
export type StoryArchiveOutcome = 'completed' | 'abandoned' | 'failed';

/** 事件详细记录（计划 D29）：供后续召回读取详情；约定与数字照原文。 */
export interface StoryArchiveDetail {
  cause: string;
  process: string;
  ending: string;
  promises: string;
  impact: string;
}

/**
 * Story 上下文新模式（v2）的**阶段归档记录**（Dexie v28 `storyArchives`）。
 *
 * 一条记录 = 一个已结束事件的双层产物：`overview`（纳入第 2 区长期总览的概括）+
 * `detail`（事件详细记录）。第 2 区总览不另存一份：它就是当前分支上全部有效归档按
 * `createdAt` / `sequence` 排成的年表，所以「归档节点」= 这串记录本身（计划 Q12 的取舍）。
 *
 * 🔴 有效性由来源派生：`sourceMessageIds`（作出归档判断的那个回合的消息）全部仍在当前
 *    分支才有效。回退到归档之前 → 记录被清理 / 失效 → 第 2 区自然退回上一节点，
 *    它覆盖的摘要片段自动恢复未归档语义（计划 D23 / §11.4），不需要单独的回退逻辑。
 */
export interface StoryArchiveRecord extends StoryMemorySource {
  id: string;
  saveId: string;
  eventName: string;
  outcome: StoryArchiveOutcome;
  /** 本回合正文中的结局依据（逐字摘录，代码校验确实出现在正文里） */
  evidence: string;
  /** 第 2 区概括记录 */
  overview: string;
  detail: StoryArchiveDetail;
  /**
   * 详细记录的来源：`source-text` = 依据事件各回合的玩家输入与正文原文生成（计划 D29）；
   * `summary` = 原文生成失败时回落到总结 Agent 依据摘要写的版本（界面上标明）。
   */
  detailSource: 'source-text' | 'summary';
  /** 被本次归档完整承接的摘要片段 id（退出第 4 区常驻范围，原记录保留可检索） */
  coveredSegmentIds: string[];
  /** 所有被覆盖回合的来源快照，不能只验证结局回合。 */
  coveredSources?: StoryMemorySource[];
  /** 摘要语义指纹，键随备份片段 id 重映射，值保持不变。 */
  coveredSegmentFingerprints?: Record<string, string>;
  /** 跨回合摘要替换不猜测新片段映射；保留归档行及原因供诊断。 */
  invalidatedReason?: 'summary-replaced' | 'coverage-missing';
  /** 作出归档判断的回合（`StoryTurn.key`）与其全部消息 id */
  sourceTurnKey: string;
  sourceMessageIds: string[];
  /** 同一回合内多条归档的先后 */
  sequence: number;
  createdAt: number;
  /** 召回用向量（可选，与 `embeddingMeta` 原子成对；按最终详细记录计算） */
  embedding?: number[];
  embeddingMeta?: EmbeddingMetadata;
  /** 后台详版写回时若向量计算失败，清空旧向量并记录失败原因（CTX-03） */
  embeddingError?: string;
}

/** R01：绑定原判断回合的待重试草稿。成功删除；覆盖替换保留失效诊断。 */
export interface StoryArchiveRetryRecord extends StoryMemorySource {
  id: string;
  saveId: string;
  rawOutput: string;
  /** 已通过判断校验的原归档草稿（详情失败也可保留 summary 版本）。 */
  archives: StoryArchiveRecord[];
  /** 整次提交失败时，保留尚未落库的原摘要 id 与正文，以便原子重放。 */
  summaries?: StoryTurnSummaryRecord[];
  coveredSegmentIds: string[];
  coveredSources: StoryMemorySource[];
  coveredSegmentFingerprints: Record<string, string>;
  invalidatedReason?: 'summary-replaced' | 'coverage-missing';
  /** 后台细化重试诊断（跨刷新保留失败与重试状态，CTX-03） */
  lastError?: string;
  attemptCount?: number;
  lastAttemptAt?: number;
  createdAt: number;
}

/** `SaveSlot.metadata.storyContextV2` 的形状；`schema` 只增不改，旧标记永远有效。 */
export interface StoryContextV2SaveMarker {
  schema: 1;
  /** 首次打标的真实时间戳（诊断用，不参与任何判定） */
  markedAt: number;
}

/**
 * 捏人预设 —— Dexie `createPresets` 表里 `CreatePresetRecord.data` 的形状。
 *
 * 🔴 **定义住在这里而不是 `create-store.ts`**（分层收口）：它是**落库形状**，
 * `database.ts` 要拿它给 `CreatePresetRecord.data` 标类型，而 `database.ts` 曾为此
 * `import type { CreatePreset } from '../../ui/stores/create-store'` —— 引擎反向依赖前端 store，
 * 只为一个类型。按仓库铁律「`types.ts` 是唯一类型来源」，这类跨层数据形状本来就该在这儿。
 * `create-store.ts` re-export 同一个名字，UI 消费方（`PresetModal.vue` 等）路径不变。
 */
export interface CreatePreset {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  difficulty: string;
  character: {
    name: string;
    gender: string;
    customGender?: string;
    age: number;
    /**
     * 主角生日（原卡按公历月长，允许闰日）。可选；旧预设缺省或 null 读作「未填」，
     * 建档时由 `ensureCharacterAge` 兜底为 1 月 1 日。
     */
    birthday?: { month: number; day: number } | null;
    race: string;
    customRace?: string;
    identity: string;
    customIdentity?: string;
    startLocation: string;
    customStartLocation?: string;
    level: number;
    basePoints: Record<string, number>;
    attributePoints: Record<string, number>;
    money: number;
    destinyPoints: number;
  };
  equipments: CatalogItem[];
  items: CatalogItem[];
  skills: CatalogItem[];
  background: BackgroundTemplate | null;
  customBackgroundText: string;
  destinyCoreId: string | null;
  plotSettings: PlotSettings | null;
  /** Phase 10h: 世界书驱动字段 */
  systemCoreEntryUid?: string | null;
  /**
   * 选作命定核心的工坊系统项目 id（与 `systemCoreEntryUid` 互斥）。
   * 旧预设缺此字段 → 读作「未选工坊核心」。
   */
  workshopCoreProjectId?: string | null;
  /** 勾选启用的工坊附加项目 id（不含被选作命定核心的那个）；旧预设缺省读作空 */
  enabledWorkshopProjectIds?: string[];
  enabledCharacterEntryUids?: string[];
  enabledCharacterDefinitionIds?: string[];
  /** 角色补充信息 */
  personality?: string;
  physics?: string;
  backstory?: string;
  extra?: string;
  /**
   * 剧情大纲本体 + 结构化章节。此前只存 `plotSettings`（参数），读回预设时生成的大纲丢失。
   * 旧预设没有这两个字段 → `applyPresetData` 保持当前大纲不动（不误清）。
   */
  plotOutline?: PlotOutline | null;
  plotOutlineChapters?: PlotChapterOutput[];
}

// ========== Agent 编排引擎 (Agent Orchestration) ==========

// ═══════════════════════════════════════════════════════════
// Agentic Tool Calling Types (Phase 8.5)
// ═══════════════════════════════════════════════════════════

/** OpenAI 兼容的函数定义（工具 schema） */
export interface ToolDefinition {
  type: 'function';
  function: {
    name: string;
    description: string;
    parameters: Record<string, any>; // JSON Schema 对象
  };
}

/** AI 响应中的单次工具调用 */
export interface ToolCallRequest {
  id: string;
  type: 'function';
  function: {
    name: string;
    arguments: string; // JSON-encoded arguments string
  };
}

/** 工具执行结果 */
export interface ToolCallResult {
  toolCallId: string;
  functionName: string;
  result: any; // 工具返回的原始值
  error?: string; // 执行失败时的错误消息
}

/**
 * 工具执行结果 —— `executeToolCall` 的返回类型（Q-14）。
 *
 * 之所以是宽松的 `Record<string, unknown>` 而不是判别联合：17 个工具的返回结构各不相同，
 * 且**由 `ALL_TOOL_DEFINITIONS` 里的 JSON Schema 对模型承诺**，编译期无法与之建立联系。
 * 收成这个类型的意义只在于「不是 `any`」—— 调用方拿到后不能再无声地点进不存在的字段。
 *
 * 失败**不**编码在返回值里，一律 throw（见 `executeToolCall` 文档）。
 */
export type ToolResult = Record<string, unknown>;

/** 工具执行所需的运行时上下文（非纯函数工具需要） */
export interface ToolExecutionContext {
  characters: CharacterState[];
  variables: Record<string, any>;
  saveId: string;
  /**
   * Q-21：`craft_check` 掷过的骰带，按请求指纹存放，供随后的 `craft_settle` 取走。
   *
   * 挂在这里是因为这是**唯一**跨工具调用、又不跨 run 的东西 —— 一轮 Agentic 循环
   * 一个上下文对象，循环结束就随之消失，不需要（也不应该）落盘。
   *
   * 键与值的语义见 `craft-request.ts`；构造方**不必**初始化它，
   * `takeCraftTape` 用到时才建。
   */
  craftDice?: Record<string, CraftDiceTape>;
  /** Defer settlement until the craft chain can commit its product in the same command. */
  stageCraftSettlement?: (patches: StatePatch[]) => void;
  /**
   * 🆕 2026-10-02（战斗重写 Phase 2）：战斗沙盒工具的运行时权威状态。
   *
   * 由 `runCombatSandbox` 的 toolExecutor 绑定、就地维护；非战斗工具不读它，旧工具零影响。
   * 类型指向沙盒分册（type-only），不把沙盒类型搬进本文件。
   */
  combatState?: import('../combat/sandbox/types').CombatState;
}

/** Agent 定义 */
export interface AgentDefinition {
  id: string; // 'story' | 'memory_recall' | 'plot_check' | ...
  name: string; // 显示名
  description: string; // 职责描述
  model: string; // 'deepseek-chat' | 'deepseek-reasoner'
  temperature: number;
  maxTokens: number;
  userId: string; // DeepSeek 缓存隔离 key
  dependsOn: string[]; // 依赖的 Agent ID 列表
  systemPrompt: {
    fixed: string; // 前固定部分（缓存命中关键）
    variable: (ctx: AgentContext) => string; // 后可变部分
  };
  outputSchema?: object; // 输出 JSON Schema (用于 function calling)
}

// ═══════════════════════════════════════════════════════════
// Phase 8 — Variable Zone 可见性系统
// ═══════════════════════════════════════════════════════════

/** Variable Zone 可见性级别 */
export type VisibilityLevel = 'FULL' | 'NARRATIVE' | 'SUMMARY' | 'KEYS' | 'NONE';

/** 8 个 Zone ID */
export type ZoneId =
  'memory' | 'npc' | 'world' | 'quest' | 'craft' | 'combat' | 'outline' | 'variable';

/** Zone 注入行为配置 */
export interface ZoneConfig {
  orderBy?: string; // 注入排序字段
  limit?: number; // 注入截断上限
  injectAs?: 'json' | 'list' | 'table' | 'summary';
}

/** 单个 Variable Zone — 三层自描述容器 */
export interface VariableZone {
  config: ZoneConfig;
  visibility: string[]; // Agent ID 可见白名单
  content: Record<string, any>;
}

/** Per-Agent 的 Zone 可见性矩阵 */
export interface ZoneVisibilityMatrix {
  memory: VisibilityLevel;
  npc: VisibilityLevel;
  world: VisibilityLevel;
  quest: VisibilityLevel;
  craft: VisibilityLevel;
  combat: VisibilityLevel;
  outline: VisibilityLevel;
  variable: VisibilityLevel;
}

/**
 * 最近一场已结算战斗的摘要（`AgentContext.recentCombat` 的载荷，2026-08-13）。
 * 由 game-pipeline 在战斗终局落库时记录，`{{RECENT_COMBAT}}` 渲染成事实区块，
 * 供 request_dispatcher 分辨「战后延续」vs「新开战斗」。
 */
export interface RecentCombatInfo {
  /** 我方参战名单（marker.allies 拆分；缺省名单时 = 玩家） */
  allies: string[];
  /** 敌方参战名单（marker.enemies 拆分） */
  enemies: string[];
  /** 结算结果（与 CombatSummaryResult.outcome 同口径） */
  outcome: 'ally_win' | 'enemy_win' | 'draw' | 'fled';
  /** 结算发生时的回合数（save.metadata.totalTurns 口径） */
  endedAtTurn: number;
}

/** Agent 运行上下文 */
export interface AgentContext {
  userInput: string;
  history: ChatMessage[];
  worldBooks: WorldBookEntry[]; // Phase 8: 本 Agent 可见的世界书条目
  characters: CharacterState[];
  characterDefinitions?: import('./types-character').CharacterDefinition[];
  characterChronicle?: import('./types-character').CharacterChronicleEntry[];
  variables: Record<string, any>;
  plotEvents: PlotEvent[];
  memories: MemoryRecord[];
  /** 用户任务列表 (Phase 10g) */
  quests?: Record<string, Quest>;
  agentOutputs: Map<string, any>; // 上游 Agent 的输出
  /** Present only while assembling Story v2, including its indirect EJS reads. */
  loreReadContext?: LoreReadContext;
  /** 世界书检索使用的历史消息数；缺省 2，0 表示仅使用当前输入。 */
  loreHistoryMessages?: number;
  /** Immutable opening results from SaveSlot metadata; never recomputed during assembly. */
  fixedLore?: FixedLoreSnapshot;

  // --- Phase 10: Plot mode ---
  /** 剧情模式配置（用于 orchestrator 决定是否跳过 plot_* agent） */
  plotSettings?: PlotSettings;

  // --- Phase 8: Variable Zone 可见性系统 ---
  /** 8-zone 变量区（由 buildZoneContext() 组装） */
  zones?: Record<ZoneId, VariableZone>;
  // 🪦 Q-04：`targetCharacterId`（"per-call 过滤 — vars_update 并行时指定当前目标角色"）已删除。
  //    消费它的只有 context-visibility 的 Group F，而 Group F 只被 buildZoneSection 调用、
  //    buildZoneSection 只被 buildFallbackMessages 调用 —— 整条链都在生产之外。**这个特性
  //    从来没在生产里跑过**：现役的 {{CHARACTER_STATE}} resolver 不看目标角色，vars_update
  //    并行调用拿到的一直是全量 npc zone。真要做 per-call 过滤得在 resolver 那侧重做。

  // --- Phase 8.6: per-Agent 可调上下文（由 buildAgentMessages 注入，读 AgentConfig） ---
  /** 当前 Agent 的配置（含 historyLayers/historySlice 等），模板函数借此读 per-agent 设置 */
  agentConfig?: AgentConfig;

  /** 存档级游戏时间（供 memory_summary 等 Agent 注入时间上下文） */
  gameTime?: GameTime;
  /** 本回合来源键（StoryTurn.key / 首个消息 id），供交付结算去重与冲突落账（CTX-01） */
  sourceTurnKey?: string;
  /** 本回合交付结算收集器（由 AgentOrchestrator.run 注入，供 entity_gen 侧链暂存交付补丁） */
  deliverySettlementCollector?: import('../state/delivery-settlement').DeliverySettlementCollector;

  /**
   * 🆕 daily_check（Phase 3）：**本轮**推进的游戏时间（分钟）。
   *
   * 🔴 由 orchestrator 在 `applyTimeAdvance` 之后写进 ctx（dispatcher 产出的 `delta_time`）——
   * 不是 game-pipeline 在 buildContext 供值，因为那个时点时间还没推进。`{{DELTA_TIME}}`
   * 与 daily_check 据此判断「过了多久、该结算什么」。缺省 / 非正数 = 本回合时间未推进。
   */
  deltaTimeMinutes?: number;

  // --- 地图 v1（§8.1 读侧）: `{{MAP_CONTEXT}}` 的两格可变输入 ---
  /**
   * 地图派生态（`SaveProfile.worldFlags.map`，由 game-pipeline 经 `getMapFlags()` 取出）。
   *
   * 🔴 这里**只放可变半边**（落位 / 在途 / 不连通）。不可变半边（地块 / 邻接 / 所有者 / 天气表）
   *    由 `map-runtime.getMapPack()` 那条注入缝给 —— 把整份包塞进每个 Agent 的上下文，
   *    等于让 316 块地随每次装配复制一遍。
   * 🔴 缺席 = 从未落位 / 没装地图包：`{{MAP_CONTEXT}}` 整段不出（零 token，§8.1）。
   */
  mapFlags?: MapSaveFlags;
  /**
   * 地块**事实态**（`SaveProfile.worldFlags.mapFacts`，地图 v1.2 / ADR-33 §3；
   * 由 game-pipeline 经 `getMapFactsFlags()` 取出）。
   *
   * 🔴 与上面那格的自愈语义**正好相反、而这是设计出来的**：`mapFlags` 是派生态
   *    （换包清空重落位），本格是**事实**（AI 叙事产生的状态/发展度/建筑/编年史，
   *    按地块名为键，永不随 packStamp 清空）。两格都缺席时地图读侧退回 v1.1 形态。
   * 🔴 缺席 = 没有任何事实 / 老存档：`{{MAP_CONTEXT}}` 与 `$map` 的动态各格**一格不出**
   *    （零 token，裁定 §8-12「缺席状态零 token」）。
   */
  mapFacts?: MapFactsFlags;
  /**
   * 当前天气标签串（自由文本，如「小雪」）。
   *
   * 读法与 `resolveSceneWeather` **同口径**：`variables.sys.天气` → `worldFlags.天气` →
   * `worldFlags.weather`（后两格兜旧存档）。供值在 game-pipeline —— 面板上写着「小雨」、
   * 提示词里却是晴天，是这条链最容易漂出来的样子。
   */
  weather?: string;

  /**
   * 最近一场**已结算**战斗的摘要（2026-08-13 真机 debug：dispatcher 战后轮重触发战斗）。
   *
   * 供值在 game-pipeline —— 战斗终局落库时记录（marker 名单 + outcome + 结算回合数），
   * `buildContext` 带进 ctx，`{{RECENT_COMBAT}}` 渲染成事实区块。request_dispatcher 据此
   * 分辨「正文在写已结算战斗的战后延续」vs「正文新开了一场战斗」—— 前者不再发
   * `<combat_trigger>`。
   *
   * 🔴 **内存级**（pipeline 实例生命周期，与 `_lastCombatMarker` 同口径，不持久化）：
   * 战斗后的**紧接着的下一轮**是误触发高发窗口，覆盖它就够；跨会话场景里已有角色表
   * 自带 hp=0/死亡状态可判。🔴 缺席 = 没有已结算战斗记录（零 token，区块整段不出）。
   */
  recentCombat?: RecentCombatInfo;

  // --- 随机事件 v1（§5.1 读侧）: `{{RANDOM_EVENTS}}` 的三格输入 ---
  /**
   * 当前该展示给 AI 的候选事件列表（`buildRandomEventOffer` 的产出，已过滤 + 已排序）。
   *
   * 🔴 供值在 game-pipeline 的 `buildContext` —— 与 `mapFlags` / `recentCombat` 同一条铁律：
   *    resolver 自己去读 Pinia 或 Dexie 就把引擎的依赖方向反过来了。漏供的症状不是报错，
   *    是那个块**静默消失**（blurByDefault 的教训），故有一条源码断言盯着那几行。
   * 🔴 这里放的是**数据快照不是措辞**：`<random_events>` 外壳、指令段、`[!]` 标记全在
   *    `PLACEHOLDER_REGISTRY.RANDOM_EVENTS` 的 resolver 里。
   * 🔴 缺席 / 空数组 = 池空 → 整段不出（零 token）。
   */
  randomEventOffer?: RandomEventOfferEntry[];
  /**
   * Story 上下文新模式（v2）：本轮开始时仍未结束的事件及其摘要（已渲染文本），
   * 供总结 Agent 先做归档判断（`{{STORY_OPEN_EVENTS}}`）。旧模式缺席 = 渲染为空。
   */
  storyOpenEvents?: string;
  /**
   * Story 上下文新模式（v2）：本轮可召回的记忆候选清单（已渲染文本，带 A1 / S1 编号），
   * 供召回 Agent 挑选（`{{STORY_RECALL_CANDIDATES}}`）。旧模式缺席 = 渲染为空。
   */
  storyRecallCandidates?: string;
  /**
   * 随机事件总开关的当前值（`engine-settings.randomEventsEnabled`）。
   *
   * 关掉时注入空串（裁定 §13-4）。**判据必须随上下文走**：resolver 自己去调
   * `getEngineSettings()` 就等于在装配层新开一条读设置的路，而 `buildContext` 已经在读了。
   * 缺席读作「没人告诉我」→ 不当作关（真正的空池由 `randomEventOffer` 判）。
   */
  randomEventsEnabled?: boolean;
  /**
   * 战斗会话是否活跃（`game-store.isInCombat`：就绪面板 / 结算确认 / v2 / v3 四判据同源）。
   *
   * 裁定 §13-2：战斗期间注入**全面静默**（零 token）—— MTTH 掷骰照常、候选静默驻池，
   * 战斗结束后下一回合恢复。🔴 **不是** `recentCombat`：那一格是**战后回执**（已结算），
   * 拿它当活跃位会让静默恰好发生在该恢复注入的那几轮。
   */
  combatActive?: boolean;

  // --- 插件系统（设计 §5.8）: `{{PLUGIN_NOTES}}` / `{{PLUGIN_CONTEXT}}` 的两格输入 ---
  /**
   * 本回合待告知 AI 的插件一次性告知（`host.ai.note` 入队、回合接纳后清空的那条队列）。
   *
   * 🔴 只放**本机已启用**插件的条目；供值在 game-pipeline 的 `buildContext`（经
   *    `plugin-run-signals` 的注入缝），resolver 不读任何 store。
   * 🔴 `text` 是第三方插件写的**不可信文本**：转义与外壳全在 `PLACEHOLDER_REGISTRY.PLUGIN_NOTES`。
   * 🔴 缺席 / 空数组 = 整段不出（零 token）。只注入 story 与 direct_main。
   */
  pluginNotes?: { pluginName: string; text: string }[];
  /**
   * 插件常驻提示块（`host.ai.context.set`，每回合注入直到插件清掉）。
   * 约束同 `pluginNotes`；措辞与转义在 `PLACEHOLDER_REGISTRY.PLUGIN_CONTEXT`。
   */
  pluginContext?: { pluginName: string; text: string }[];

  // --- 运行时填充槽（buildZoneContext 的 craft / combat / outline 三区 + <剧情大纲> 块） ---
  /**
   * 剧情大纲（mode≠off 时由 `game-pipeline.loadPlotData` 从 DB 取出挂上）。
   *
   * 🔴 这三个槽此前是两侧各打一个 `as any` 的隐式约定，键名一度写读不一致
   * （生产端写 `plotOutline`、`buildZoneContext` 读 `_plotOutline`，编译器两侧都看不见）。
   * 声明成正式可选字段后，键名错配立刻是编译错误。
   */
  plotOutline?: PlotOutline | null;
  /**
   * 制作项目列表（craft zone 的输入）。
   * 🔴 目前**没有任何生产方** —— 注释里说的 craft-resolver 从未落地，恒为 undefined。
   */
  craftProjects?: unknown[];

  /**
   * 存档开局提示词原文（save.metadata.openingPrompt）——含捏人页选的初始技能/装备
   * 自然语言声明（兼容旧档的 `--- 初始技能 ---` 分隔段）。request_dispatcher 的 {{SKILL_STATE}} 用它
   * 补出「主角落库 skills 为空」时的初始技能清单，引导发 `<entity_gen_request type="skill">`。
   *
   * 🔴 只有旧档才供值：`metadata.startLoadoutPersisted === true` 的新档开局清单已在建档时落库，
   * game-pipeline 的 buildContext 对它恒给 undefined；直出模式（direct / direct_cached）在
   * `metadata.openingPromptConsumed === true` 且历史里已有被接纳的 assistant 正文后同样给 undefined，
   * 不随 `direct_state` 重发（首轮中断、开局回合从未被接纳时仍供值；开场提示词本身仍经
   * sendOpeningPrompt 作首条用户消息发送，走 `userInput`）。
   */
  openingPrompt?: string;

  // --- 工坊 Phase 2 / ADR-30: 世界书 EJS 求值两轴 ---
  /**
   * 轴①`stats` 只读面快照（`buildStatData()` 产出）。
   * 每回合在 game-pipeline 构建一次，同回合多 Agent 复用；
   * 每个装配 pass 再克隆一份进 `ejsPass.stats`，杜绝跨 pass 写泄漏（设计 D4/D9）。
   */
  statData?: Record<string, any>;
  /**
   * EJS 随机种子的来源（能力面设计 §7 / 切片 T2）。
   *
   * `rng.*` 与 `{{roll}}` / `{{random::}}` 的序列由 `(ejsSeed ‖ 条目正文)` 决定 ——
   * 快照回退重放必须产出**同一份**世界书正文，否则玩家会看到「同一时间点、不同的世界内容」，
   * 且 debug loop 无法复现。由 game-pipeline 按 `buildPassSeed(saveId, 回合号)` 填。
   * 缺省 → 退化为固定串（同一次运行内仍确定，只是不跨会话复现）。
   */
  ejsSeed?: string;
  /** 好感度表（characterId → -100..100），供 EJS `char.affection` 用 */
  affections?: Record<string, number>;
  /** 玩家选中的焦点任务名，供 EJS `quest.focus()` 用 */
  focusQuest?: string;
  /** EJS `ui.notify` 的出口（不给 = 静默丢弃）。由 game-pipeline 接到 Toast */
  ejsNotify?: (message: string, level: 'info' | 'success' | 'warning' | 'error') => void;
  /** EJS `ui.log` 的出口（不给 = 丢弃）。**绝不落真 console**，免得刷屏 */
  ejsLog?: (args: unknown[]) => void;
  /**
   * 世界书条目 EJS 求值失败、已按 D8 回退原文注入的诊断出口（不给 = 只留 console.warn）。
   *
   * 为什么要有：回退是**静默**的 —— 条目照常进提示词，只是没被求值。玩家看到的现象是
   * 「世界书里那段状态面板变成了一堆 `<% %>` 源码」或者干脆什么都没变，
   * 而 `console.warn` 没人会去翻。接到 DebugPanel 才能在导出 JSON 里被带走（调试循环手册的口径）。
   */
  ejsFallback?: (info: {
    agentId: string;
    entries: Array<{ uid: string; bookName?: string; error: string }>;
  }) => void;
  /**
   * 轴②`vars` 草稿暂存 —— **仅持 `ejsVarsCommit` 权的 Agent** 的 pass 会写入本表（keyed by agentId）。
   *
   * 容器由 game-pipeline 创建（`new Map()`），`buildAgentMessages` 每 pass 往里 set；
   * `draft` 与该 pass `ejsPass.vars` 是**同一对象引用** —— EJS 求值写入后这里拿到的就是最终态。
   * `base` 是 pass 开始时的独立克隆，供回合结算做深 diff（消费方见 T6/game-pipeline，本表只负责运输）。
   */
  ejsVarsDrafts?: Map<string, { base: Record<string, any>; draft: Record<string, any> }>;
  /**
   * 本次装配 pass 的 EJS 求值上下文 —— 由 `buildAgentMessages` 构造并挂在**浅拷贝** tplCtx 上，
   * 供 `{{LORE_BOOK}}` resolver / `buildFallbackMessages` 消费。形状对齐 `ejs-runtime` 的 `EjsEvalContext`。
   * 缺席（外部直接调 resolver 等极端路径）时调用方退化为一次性空草稿。
   */
  ejsPass?: {
    /** 本 pass 的随机种子串（= `ctx.ejsSeed`，能力面 §7） */
    seed?: string;
    stats: Record<string, any>;
    vars: Record<string, any>;
    historyText: string;
    stDefinitions?: Readonly<Record<string, string>>;
    /**
     * 宿主能力面输入（能力面 §3.5-§3.12：chat/char/world/quest/lore/local/ui/engine）。
     *
     * 类型是 `EjsCapabilityInput`，但这里刻意写成结构宽松的形状——`types.ts` 是全仓
     * 唯一类型来源，不该反向 import 具体实现模块。缺省（`undefined`）时能力面整体退化为
     * 空值而**不报错**，所以漏接不会被编译器抓到，只能靠测试盯（见 agent-templates.test.ts）。
     */
    capabilities?: Record<string, any>;
    /**
     * pass 级 `{{LORE_BOOK}}` 渲染 memo（**由 resolver 自己填写**，其他人只读）。
     *
     * 为什么必须有：D7 明文支持把 `{{LORE_BOOK:section=static}}` 与 `:section=dynamic`
     * 拆到模板两处 —— 同一 pass 里 resolver 就会被调用两次。EJS 条目**不保证幂等**
     * （`setMessageVar("计数", 计数+1)` 这类写法在语料里合法），重复求值会让写翻倍落库。
     * 故首次求值后把整份结果缓存在本 pass 上，后续出现只挑段、不再求值。
     *
     * `agentId` 是自校验：ejsPass 本就是 per-pass 新建（天然按 Agent 隔离），
     * 万一将来有人复用同一个 ejsPass 跨 Agent，这个字段会让 memo 失效而不是串味。
     */
    loreRender?: {
      agentId: string;
      staticText: string;
      dynamicText: string;
      fallbackEntries: Array<{ uid: string; error: string }>;
    };
  };

  // --- 主线细化层（事件线，2026-09-09 接通；设计 docs/planning/2026-09-07-*-design.md） ---
  /**
   * 事件线**持久节点袋**（`SaveProfile.worldFlags.plotThreads`，由 game-pipeline 经
   * `getPlotThreadFlags()` 取出）。
   *
   * 🔴 这里只供 pre/post 的快照构建（`buildPlotThreadSnapshot` 与其数据源）；
   *    未揭示 motive 与连线意向**不得**随任何投影流出到 Story / dispatcher / char_gen ——
   *    那是 `projectPlotThreadSurface` 的职责，本袋永远不是渲染入口。
   * 🔴 缺席 = 从未推进细化 / 旧档：`{{PLOT_THREADS}}` 整段不出（零 token，与
   *    `mapFlags` / `randomEvents` 同一句「供值必须在这里」的铁律）。
   */
  plotThreadFlags?: import('../plot/plot-threads').PlotThreadFlags;
  /** 本轮细化闸门结果（pre 开始时由 Code 求值一次；调试面板直接消费同一函数产出的对象） */
  plotThreadGate?: import('../plot/plot-threads').PlotThreadGateResult;
  /**
   * 同轮临时工作集（pre 接受声明 + post 暂存结算；post 可见，**不是持久真源**）。
   * 成功回合收口由 `commitPlotThreadTurn` 落库；失败/取消整体丢弃。
   */
  plotThreadTurnContext?: import('../plot/plot-threads').PlotThreadTurnContext;
  /**
   * 本轮角色计划（2026-09-12；pre 产出、同轮 ephemeral、**不落库**）。
   * 可下发面经 `projectPlotCastPlan` 剥离 `secret`；`{{PLOT_CAST_PLAN}}` 与 char_gen 直注读它。
   */
  plotCastPlan?: import('../plot/plot-threads').PlotCastPlanEntry[];
}

/**
 * 缓存直出：本次主请求的会话记账，只供调试面板展示。
 * 字符数是引擎的估算口径（与重建判定同一口径），不是渠道用量。
 */
export interface DirectCacheDiagnostics {
  /** 本次是否重建了完整基线 */
  rebased: boolean;
  /** 本次实际发出的请求总字符数（含不留存的本轮尾部） */
  requestChars: number;
  /** 若此刻重建，完整基线请求的字符数（增长判定的分母） */
  baselineChars: number;
  /** 触发重建的增长倍数上限（requestChars / baselineChars 超过它即重建） */
  growthLimit: number;
  /** 不留存的本轮尾部（召回、骰池、尾部指令、战斗与资源现值、输出格式提醒）字符数 */
  tailChars: number;
  /** 本次 direct_context 发送的分区，按字符数降序，至多 30 项；remove 的字符数记 0 */
  sections: Array<{ key: string; action: 'set' | 'remove'; chars: number }>;
  /** 超出 30 项未逐条列出的分区数与合计字符数 */
  otherSections?: { count: number; chars: number };
}

/** 单个 Agent 的运行结果 */
export interface AgentResult {
  /** 缓存直出主请求的会话记账；其余请求缺席 */
  directCacheDiagnostics?: DirectCacheDiagnostics;
  providerUsage?: import('./types-api').NormalizedLlmUsage;
  agentId: string;
  output: any; // 解析后的输出
  rawResponse: string;
  /** 🆕 DeepSeek 思考模式 — 思维链内容 */
  reasoning?: string;
  tokensUsed: number;
  cacheHit: boolean; // DeepSeek 缓存命中
  /** 命中缓存的 prompt token 数（usage.prompt_tokens_details.cached_tokens） */
  cacheHitTokens?: number;
  /** 🆕 未命中缓存的 prompt token 数（usage.prompt_cache_miss_tokens，缺失当 0） */
  cacheMissTokens?: number;
  /** 🆕 输出 token 数（usage.completion_tokens） */
  completionTokens?: number;
  /**
   * 🆕 LLM 组装层 Delta 会话（T2）: 本次请求的 prompt token 数（usage.prompt_tokens）。
   * provider 不返回该字段时为 undefined —— 主动预算判断据此「不猜」（设计 §8.3）。
   */
  promptTokens?: number;
  /**
   * 🆕 LLM 组装层 Delta 会话（T3）: 本次请求对应的 session revision（1-based；无 session /
   * 排除路径 / regenerate 时 undefined）。诊断字段（设计 §11.2），只喂现有日志出口，无逻辑消费方。
   */
  promptSessionRevision?: number;
  /** 🆕 LLM 组装层 Delta 会话（T3）: 本次请求是否发生重基线（设计 §11.2 诊断字段）。 */
  promptRebased?: boolean;
  /**
   * 🆕 LLM 组装层 Delta 会话（T3）: 重基线原因（machine-readable token，设计 §11.2 诊断字段；
   * 值为 prompt-session-assembler 的 `PromptSessionRebaseReason`）。
   */
  promptRebaseReason?: string;
  /** 🆕 模型停止原因（stop=正常结束 / length=输出截断 / tool_calls=工具调用）—— 大纲诊断等用它区分「截断」与「格式坏」 */
  finishReason?: string;
  /** 输出里被按单元丢弃的内容（中文，带路径，形如「路径：原因，已忽略」）；无丢弃时缺席 */
  outputWarnings?: string[];
  duration: number; // ms
  error?: string;
  /** 🆕 Agentic: 本 Agent 产生的所有工具调用记录 */
  toolCalls?: Array<{ name: string; arguments: any; result: any }>;
  /** Lossless provider-native message delta produced by a successful tool loop. */
  continuationMessages?: import('./types-api').LlmMessage[];
  /** Agentic 多轮调用中，每次真实 provider 响应的 usage。普通 chat 不填。 */
  providerRounds?: AgentProviderRound[];
  /** 🆕 Debug: 发送给 AI 的完整请求消息（含系统提示词+上下文），用于调试面板导出 */
  requestMessages?: Array<{ role: string; content: string | null }>;
  /** 🆕 本楼状态写入统计（状态树协议 §7.1）；只在产出状态写入的请求上出现。 */
  stateWriteStats?: StateWriteStats;
}

/** 每楼一条的状态写入统计（状态树协议 §7.1），进 `AgentResult` 与日志事件 `state.write_stats`。 */
export interface StateWriteStats {
  /** 本楼使用的状态协议。 */
  protocol: 'legacy' | 'tree';
  /** op 总数。 */
  ops: number;
  /** 原样应用的条数。 */
  applied: number;
  /** 纠正后应用的条数。 */
  corrected: number;
  /** 丢弃的条数。 */
  dropped: number;
  /** 整楼拒收时为 true。 */
  rejected: boolean;
  /** 模型没写 direct_updates 区块（按空更新接纳）时为 true；缺区块率的分子。 */
  updatesMissing?: true;
}

/** 一次 agentic provider 往返的计量快照。 */
export interface AgentProviderRound {
  round: number;
  tokensUsed: number;
  cacheHit: boolean;
  cacheHitTokens?: number;
  cacheMissTokens?: number;
  completionTokens?: number;
  promptTokens?: number;
  finishReason?: string;
  duration: number;
  error?: string;
}

/** 单次 Agent 调用的完整调试记录。 */
export interface DebugAgentEntry {
  invocationId: string;
  turnId: string;
  agentId: string;
  label: string;
  endpointId: string;
  endpointName: string;
  baseUrl: string;
  model: string;
  /**
   * 请求消息（原样投影）。
   *
   * 🔴 前缀续写（DeepSeek beta）的两格必须保住：`reasoning_content` 是注入的思维链
   *    种子、`prefix` 标记这是待续写的 assistant 消息 —— 调试面板要能看到「到底往
   *    prefix 里塞了什么」，只留 `{role, content}` 会把这两格悄悄丢掉。
   */
  messages: Array<{
    role: string;
    content: string | null;
    reasoning_content?: string;
    prefix?: boolean;
  }>;
  rawResponse: string;
  reasoning?: string;
  toolCalls?: AgentResult['toolCalls'];
  providerRounds?: AgentProviderRound[];
  providerUsage?: import('./types-api').NormalizedLlmUsage;
  promptSessionRevision?: number;
  promptRebased?: boolean;
  promptRebaseReason?: string;
  directCacheDiagnostics?: DirectCacheDiagnostics;
  /** 上游给的结束原因（stop / length / content_filter…）；旧记录缺席 */
  finishReason?: string;
  /** 输出里被按单元丢弃、已忽略的内容（中文，带路径）；无丢弃或旧记录缺席 */
  outputWarnings?: string[];
  /** 本楼状态写入统计（§7.1，直出主生成才有）；旧记录缺席 */
  stateWriteStats?: StateWriteStats;
  error?: string;
  tokensUsed: number;
  cacheHit: boolean;
  cacheHitTokens?: number;
  cacheMissTokens?: number;
  completionTokens?: number;
  promptTokens?: number;
  duration: number;
  startedAt: number;
  completedAt?: number;
}

/** 每存档持久化的单回合调试历史；只保留最近 10 条。 */
export interface DebugTurnRecord {
  id: string;
  saveId: string;
  turn: number;
  sourceMessageId?: string;
  status: 'running' | 'completed' | 'failed' | 'cancelled';
  startedAt: number;
  completedAt?: number;
  entries: DebugAgentEntry[];
  /** Story 上下文新模式（v2）本回合的分区 / 召回 / 资料选择诊断；旧模式回合缺席 */
  storyContext?: StoryContextDebugRecord;
}

// ========== Story 上下文新模式（v2）诊断 ==========

export type StoryContextBudgetCategory =
  | 'fixed'
  | 'longTerm'
  | 'region'
  | 'summary'
  | 'rawHistory'
  | 'turnLore'
  | 'recall'
  | 'currentFactsAndDirections'
  | 'outputReserve';

/** 字符 / 1.5 的输入粗估，不是 provider token；outputReserve 为实际请求预留而非 usage。 */
export interface StoryContextBudgetItem {
  chars: number;
  estimatedTokens: number;
}

export interface StoryContextBudgetRemoval extends StoryContextBudgetItem {
  key: string;
  category: StoryContextBudgetCategory;
  reason: string;
}

/** 分区组装诊断（`buildStoryContextV2Messages` 产出，计划 §12.3）。 */
export interface StoryContextV2Diagnostics {
  windowTurns: number;
  /** 换窗批大小 K（旧诊断缺席） */
  windowBatchTurns?: number;
  /** 原文窗口起点（完整回合下标） */
  windowStart?: number;
  /** 距下次换窗的回合数 */
  nextSwapInTurns?: number;
  loreDefinitions?: { deferredKeys: string[]; missing: Record<string, string[]> };
  /** 进入第 2 区长期总览的已生效归档 id（历史年表顺序） */
  archiveIds: string[];
  /** 已有效、判断回合仍在原文窗口内而尚未生效的归档 id（仅 K > 1） */
  pendingArchiveIds?: string[];
  /** 进入第 4 区原文的回合 key */
  windowTurnKeys: string[];
  /** 进入第 4 区的摘要片段 id */
  summarySegmentIds: string[];
  /** 窗口外缺少有效摘要、以原文顶上的回合 key */
  missingSummaryTurnKeys: string[];
  /** 各区注入字符数（粗略用量；不是 provider token） */
  zoneChars: Record<1 | 2 | 3 | 4 | 5, number>;
  /** 本轮全部消息的字符数（含普通预设条目与本轮输入） */
  totalChars: number;
  /** Actual output reserve after provider body overrides/omissions (not provider usage). */
  outputReservedTokens?: number;
  budgetDroppedLoreKeys?: string[];
  budgetDroppedRecall?: boolean;
  /** 最终消息完整分类（含模板指令、标签与分隔符），不含凭据或正文。 */
  budgetCategories?: Record<StoryContextBudgetCategory, StoryContextBudgetItem>;
  /** EJS 前按依赖组移除的每项；字符数来自模板原文，不冒充渲染后 provider 用量。 */
  budgetRemovals?: StoryContextBudgetRemoval[];
  /** 第 1 / 3 / 5 区实际注入的世界书条目（稳定条目键）；资料选择接入前只有第 1 区 */
  loreKeysByZone?: Partial<Record<1 | 3 | 5, string[]>>;
}

/** 召回展开诊断（`expandStoryRecall`）。 */
export interface StoryRecallExpansionDiagnostics {
  rawMode: 'turn' | 'snippet';
  selectedRefs: string[];
  /** 贴了原文（整回合或片段）的回合 key */
  rawTurnKeys: string[];
  /** 原文在第 4 区窗口内、未重复贴出的回合 key */
  inWindowTurnKeys: string[];
  /** 因原文总量上限省略的回合 key */
  omittedTurnKeys: string[];
  /** 实际输出 / 预算省略的原文段落范围（0-based，按真实来源段落定位）。 */
  paragraphRanges?: Array<{
    ref: string;
    turnKey: string;
    start: number;
    end: number;
    omitted: boolean;
  }>;
  /** 已贴原文的字数（不含摘要与档案） */
  rawChars: number;
  /** 召回块总字数 */
  chars: number;
}

/** LLM 召回候选预筛选与预算控制诊断（CTX-02） */
export interface StoryRecallFilterDiagnostics {
  beforeCount: number;
  afterCount: number;
  beforeArchiveCount: number;
  afterArchiveCount: number;
  beforeSegmentCount: number;
  afterSegmentCount: number;
  beforeChars: number;
  beforeEstimatedTokens: number;
  afterChars: number;
  afterEstimatedTokens: number;
  budget: {
    maxCandidates: number;
    maxTokens: number;
    effectiveMaxTokens: number;
    effectiveMaxChars: number;
    remainingWindowTokens?: number;
  };
  usedContinueFallback: boolean;
  selectedSources: Array<{
    ref: string;
    kind: 'archive' | 'segment';
    source:
      'direct' | 'scene' | 'entity' | 'clause' | 'linked-archive' | 'archive-source' | 'recent';
  }>;
  droppedCount: number;
  dropReasons: Record<'count-budget' | 'char-budget', number>;
  actualInputChars?: number;
  actualInputEstimatedTokens?: number;
}

/** 一次新模式召回的回报（管线据此提示与记日志；不含向量与凭据）。 */
export interface StoryRecallReport {
  mode: 'llm' | 'embedding';
  /** `empty` = 没有候选，未发请求；`failed` = 本轮无召回（不阻断 Story） */
  status: 'ok' | 'empty' | 'failed';
  error?: string;
  /** 非致命的降级说明（未绑定 Embedding 源 / 查询向量失败 / 重排失败 / 无效编号） */
  notices: string[];
  candidateCount: number;
  expansion?: StoryRecallExpansionDiagnostics;
  filter?: StoryRecallFilterDiagnostics;
}

/** 资料选择（lore_select）诊断：必选 / 候选 / 选中 / 补充与回退原因。 */
export interface StoryLoreSelectionDiagnostics {
  /** Stable keys and deterministic reason codes only; never entry bodies or credentials. */
  decisions?: Array<{
    key: string;
    reason: string;
    outcome: 'selected' | 'excluded';
    zone?: 1 | 3 | 5;
  }>;
  status: 'ok' | 'skipped' | 'fallback';
  /** 回退原因（调用失败 / 输出认不出 / 未配置端点） */
  fallbackReason?: string;
  fixedKeys: string[];
  regionKeys: string[];
  requiredKeys: string[];
  candidateKeys: string[];
  selectedKeys: string[];
  supplementKeys: string[];
  budgetDroppedKeys?: string[];
  /** 模型给出、但不在允许范围内的引用（不生效） */
  rejectedRefs: string[];
  /** 依赖展开进来的条目，以及因读取范围被拒的依赖 */
  dependencyKeys: string[];
  blockedDependencyKeys: string[];
  /** 当前区域（位置路径）与第 3 区快照键 */
  regionPath: string[];
  regionSnapshotKey: string;
  reason?: string;
  /** 本轮资料选择路径与输入前缀/正文体量诊断（CTX-06） */
  selectionMode?: 'model' | 'local';
  selectorInputChars?: number;
  selectorPrefixChars?: number;
  selectorDynamicChars?: number;
  publicCatalogCount?: number;
  dynamicSupplementCount?: number;
  zone5LoreChars?: number;
  crossCitySupplementKeys?: string[];
}

/** 调试面板「Story 分区」一回合的全部诊断。 */
export interface StoryContextDebugRecord {
  assembly?: StoryContextV2Diagnostics & {
    /** 粗估 token（字符数 / 1.5，不是 provider 计数）与端点上下文窗口（未配置则缺席） */
    estimatedTokens: number;
    contextWindowTokens?: number;
    overBudget: boolean;
  };
  recall?: StoryRecallReport;
  lore?: StoryLoreSelectionDiagnostics;
  /** 本回合结束后补建的缺失摘要（回合 key）与补建失败的回合 */
  backfill?: { turnKeys: string[]; failedTurnKeys: string[] };
  /** 本回合延续事件片段的复读率（`measureSegmentRepetition`，0–1；诊断用，不参与判定） */
  repetition?: Array<{ eventName: string; ratio: number }>;
}

/** 玩家可见的单次 Agent 工具活动；只保留语义化文案，不携带原始参数或响应。 */
export interface AgentToolActivity {
  id: string;
  label: string;
  detail?: string;
  status: 'completed' | 'failed';
  completedAt: number;
}

/** 玩家可见的单个 Agent 步骤；同一回合允许并行与同名多次执行。 */
export interface AgentActivityStep {
  id: string;
  agentId: string;
  label: string;
  status: 'running' | 'completed' | 'failed' | 'cancelled';
  startedAt: number;
  completedAt?: number;
  tools: AgentToolActivity[];
  /** 🆕 失败原因原文（审查 GAME-05，2026-11-14）：已脱敏、已截断，仅 status='failed' 时有值 */
  error?: string;
}

/** 🆕 回合失败原因的分类（审查 GAME-05）。措辞与下一步建议在 UI 的 `lib/turn-failure.ts`。 */
export type TurnFailureCategory =
  | 'auth'
  | 'quota'
  | 'rate_limit'
  | 'network'
  | 'server'
  | 'rejected'
  | 'config'
  /** 直出模型只输出了思考、没有写出正文（引擎抛「模型返回了空正文…」） */
  | 'empty_reply'
  | 'unknown';

/** 🆕 失败回合给玩家看的原因（审查 GAME-05）。`detail` 已脱敏截断，只放进「技术详情」。 */
export interface TurnFailureInfo {
  category: TurnFailureCategory;
  /** 出错步骤的中文名（如「书写此刻」）；判断不出是哪一步时缺席 */
  stepLabel?: string;
  detail?: string;
}

/** 与一条玩家消息绑定的回合活动记录。原始调用细节只进入 DebugAgentEntry。 */
export interface AgentActivityRun {
  id: string;
  sourceMessageId: string | null;
  status: 'running' | 'stopping' | 'completed' | 'failed' | 'cancelled';
  startedAt: number;
  completedAt?: number;
  message?: string;
  standalone: boolean;
  steps: AgentActivityStep[];
  /** 🆕 status='failed' 时的归类原因（审查 GAME-05）；只在内存，不落库 */
  failure?: TurnFailureInfo;
}

/** 单笔交付结算的结果状态（CTX-01） */
export type DeliverySettlementStatus = 'committed' | 'failed' | 'duplicate';

/** 单笔交付在锁内复核的结构化预期净变更契约（CTX-01） */
export interface DeliveryNetContract {
  /** 是否源自调度器权威声明（true 时严控未声明金钱/FP/物品/任务终态变动） */
  strict: boolean;
  /** 角色金钱预期净变动 */
  moneyDeltas: Array<{
    payee: string;
    /** 明确数额净变动；省略且 requirePositive=true 时要求实际净变动 > 0 */
    expectedDelta?: number;
    requirePositive?: boolean;
  }>;
  /** 存档级命运点（FP）预期净变动 */
  fpDelta?: {
    expectedDelta?: number;
    requirePositive?: boolean;
  };
  /** 角色物品与回执/装备预期净数量变动（afterQty - beforeQty === expectedDelta） */
  itemDeltas: Array<{
    owner: string;
    itemName: string;
    expectedDelta: number;
    isReceiptOrReward?: boolean;
  }>;
  /** 预期终态存在的非物品类生成实体（技能/状态/角色/登神） */
  expectedEntities: Array<{
    entityType: 'skill' | 'status' | 'character' | 'ascension';
    owner?: string;
    name: string;
  }>;
  /** 预期任务终态 */
  questExpectations: Array<{
    operation: 'upsert' | 'remove';
    name?: string;
    expectedStatus?: string;
  }>;
  /** 本笔交付允许触及的任务名集合（strict=true 时用于拒绝未声明任务变更） */
  allowedQuestNames: string[];
  /** 是否禁止同任务在单笔交付内出现矛盾写入（upsert/remove 混用或多重冲突状态） */
  forbidQuestContradictions: boolean;
}

/** 单笔交付原子结算的回报（CTX-01） */
export interface DeliverySettlementOutcome {
  deliveryId: string;
  saveId: string;
  sourceTurnKey: string;
  status: DeliverySettlementStatus;
  /** 关联的任务名 */
  questNames: string[];
  /** 关联的交付物品名（扣货/增量） */
  itemNames: string[];
  /** 关联的回执/奖励物品名 */
  receiptNames: string[];
  /** 失败原因列表（status === 'failed' 时非空） */
  errors: string[];
  /** 面向玩家与待核提示的中文说明 */
  conflictNotice?: string;
  /** 本笔交付实际应用的补丁数（committed 时 > 0，failed/duplicate 时为 0） */
  patchesApplied: number;
}

/** 整回合的交付结算汇总报告（CTX-01） */
export interface TurnDeliverySettlementReport {
  saveId: string;
  sourceTurnKey: string;
  outcomes: DeliverySettlementOutcome[];
  hasFailures: boolean;
  failedDeliveries: DeliverySettlementOutcome[];
  /** 汇总的冲突与待核提示文案（存在失败时非空） */
  conflictBanner?: string;
}

/** 持久化在 SaveProfile.worldFlags 中的未解决交付冲突记录（供后续摘要补建约束，CTX-01） */
export interface DeliveryConflictRecord {
  deliveryId: string;
  sourceTurnKey: string;
  questNames: string[];
  itemNames: string[];
  receiptNames: string[];
  errors: string[];
  conflictNotice: string;
  recordedAt: number;
}

/** 编排器运行记录 */
export interface OrchestratorRun {
  id: string;
  pipeline: Pipeline;
  context: AgentContext;
  startedAt: number;
  completedStages: string[];
  currentStage: string | null;
  agentResults: Map<string, AgentResult>;
  status: 'idle' | 'running' | 'completed' | 'failed';
  /** 本回合交付原子结算报告（无交付事务时缺席，CTX-01） */
  deliverySettlement?: TurnDeliverySettlementReport;
}

// ═══════════════════════════════════════════════════════════
// Phase 4.5 — 事件系统基础设施 (GameEvent + StateManager)
// ═══════════════════════════════════════════════════════════

// ========== GameEvent ==========

/** 游戏事件类型 */
export type GameEventType =
  | 'character_action'
  | 'combat_action'
  | 'craft_action'
  | 'status_effect'
  | 'variable_change'
  | 'plot_trigger'
  | 'item_use'
  | 'skill_use'
  | 'location_change'
  | 'quest_update'
  /**
   * 随机事件被 AI 认领并由 Code 结算（随机事件系统 v1 / 设计 §5.2 步 5）。
   * 只记「触发过」这一事实 —— v1 事件零数值副作用（铁则 5），状态变化由既有的
   * dispatcher / vars_update 管线从正文里自然捕获。
   */
  | 'random_event'
  | 'system';

/** 游戏事件 — 结构化的事件记录 */
export interface GameEvent {
  id: string;
  type: GameEventType;
  /** 事件来源: Agent ID 或 'system' */
  source: string;
  timestamp: number;
  /** 游戏内时间戳 */
  gameTime?: string;
  /** 事件数据负载 */
  data: Record<string, any>;
  /** 是否已被处理 */
  processed: boolean;
  /** 处理结果 */
  result?: EffectResult[];
}

// ========== StatePatch ==========

/** 状态变更操作类型 */
export type StatePatchOp =
  | 'set_variable'
  | 'delta_variable'
  | 'add_character'
  | 'update_character'
  // M2: 按名寻址角色 ops (规范章节: characters §2)
  | 'remove_character' // 删除角色（按名）— 死亡/离场清理 (规范 §2)
  | 'rename_character' // 角色改名 — 逻辑键=名字，改名需专用 op 迁移键 (规范 §2)
  | 'add_status_effect'
  | 'update_status_effect' // daily_check（Phase 3）: 按名改既有状态的 remainingTime / stacks
  | 'remove_status_effect'
  | 'add_item'
  | 'remove_item'
  // M2: 按名寻址物品 ops (规范章节: items §3)
  | 'update_item' // 更新物品字段（按名）— 描述/词条/耐久等 (规范 §3)
  | 'transfer_item' // 物品转移（按名）— 角色间背包移动 (规范 §3)
  | 'equip_item'
  | 'unequip_item'
  | 'add_skill'
  | 'update_skill'
  // M2: 按名寻址技能 ops (规范章节: skills §4)
  | 'remove_skill' // 删除技能（按名）— 遗忘/替换 (规范 §4)
  | 'set_location'
  | 'set_hp'
  | 'set_mp'
  | 'set_sp'
  | 'delta_hp'
  | 'delta_mp'
  | 'delta_sp'
  | 'add_memory'
  | 'update_plot_event'
  // Phase 4.6: RFC 6902 JSON Patch ops
  | 'remove_variable'
  | 'move_variable'
  | 'insert_variable'
  // Phase 10g: Quest ops
  | 'update_quest'
  | 'remove_quest'
  // M2: 好感度/新闻 ops (规范章节: affections §7 / news §8)
  | 'set_affection' // 设置好感度绝对值（按角色名） (规范 §7)
  | 'delta_affection' // 好感度增量（按角色名） (规范 §7)
  | 'add_news' // 追加世界新闻条目 (规范 §8)
  // 地图 v1.2 / ADR-33 §2: 地块事实 ops（**叙事产生的事实**，v1 的所有者/地形/邻接保护面不变）
  // 🔴 寻址一律走 `value.tile`（**地块名**，承铁律1「逻辑键=名字」），`target` 只作标识用 'map' ——
  //    地块不是 characters/quests 那种住在 profile 里的实体，往 target 里塞名字会长出第二套寻址口径
  | 'tile_status_add' // 挂/刷新一条地块状态（同 title 即整条覆盖，裁定 §8-10）
  | 'tile_status_remove' // 移除一条地块状态（永久状态的唯一出口）
  | 'tile_building_add' // 记一座建筑（落最小空槽，裁定 §8-8）
  | 'tile_building_update' // 改建筑归属/描述/收益（玩家取得产业走这条）
  | 'tile_dev_progress_add' // 一次性发展度进度 ±N（裁定 §8-5 两种推动者之一）
  | 'tile_history_note'; // 追加一条自由文本编年史条目（裁定 §8-15③）

/** 原子状态补丁 — StateManager 的唯一输入格式 */
export interface StatePatch {
  op: StatePatchOp;
  /** 目标路径: 'characters.<名字>' | 'variables.<path>' | 'plotEvents.<id>' */
  target: string;
  value?: any;
  amount?: number;
  metadata?: Record<string, any>;
}

/** StateManager.commitChatState() 的返回结果 */
export interface StateCommitResult {
  success: boolean;
  patchesApplied: number;
  eventsGenerated: GameEvent[];
  /** M5 起 commitChatState 不再产快照（#28），字段保留供未来快照类操作回传 */
  snapshotId?: string;
  errors: string[];
}

// ========== Effect System ==========

/** 效果定义类型 */
export type EffectType =
  | 'vars_patch'
  | 'status_effect'
  | 'character_update'
  | 'dice_roll'
  | 'item_effect'
  | 'skill_effect';

/** 声明式效果定义 */
export interface EffectDefinition {
  id: string;
  type: EffectType;
  /** 效果来源: agent | system | resolver */
  source: 'agent' | 'system' | 'resolver';
  /** 效果负载（声明式） */
  payload:
    | VarsPatch
    | StatusEffectPayload
    | CharacterUpdatePayload
    | DiceRollPayload
    | ItemEffectPayload
    | SkillEffectPayload;
  /** 优先级（低→高执行） */
  priority: number;
  /** 执行条件（EJS 表达式） */
  condition?: string;
  /** 关联的事件 ID */
  relatedEventId?: string;
}

/** 效果执行结果 */
export interface EffectResult {
  effectId: string;
  success: boolean;
  /** 此效果产生的 StatePatch */
  patches: StatePatch[];
  /** 连锁触发的子效果 */
  childEffects: EffectDefinition[];
  error?: string;
  duration: number; // ms
}

// ========== Effect Payload Types ==========

/** StatusEffect 效果负载 */
export interface StatusEffectPayload {
  action: 'add' | 'remove' | 'update';
  targetCharacterId: string;
  effect: {
    name: string;
    description: string;
    stacks: number;
    remainingTime: number;
    source: string;
    effects: Record<string, number>;
  };
}

/** 角色更新效果负载 */
export interface CharacterUpdatePayload {
  characterId: string;
  changes: Partial<{
    hp: number;
    maxHp: number;
    mp: number;
    maxMp: number;
    sp: number;
    maxSp: number;
    level: number;
    tier: number;
    exp: number;
    attributes: Record<string, number>;
    location: string;
    statusEffects: StatusEffect[];
    skills: Skill[];
    inventory: InventoryItem[];
    money: number;
    currentAction: string;
  }>;
}

/** 骰子效果负载 */
export interface DiceRollPayload {
  formula: string; // 'd20' | '2d6+3' | 'd100'
  advantage?: boolean; // 优势
  disadvantage?: boolean; // 劣势
  modifier?: number; // 加值
  reason?: string; // 掷骰原因
  targetDC?: number; // 目标 DC（用于判定成功/失败）
}

/** 物品效果负载 */
export interface ItemEffectPayload {
  action: 'use' | 'equip' | 'unequip' | 'drop' | 'transfer';
  characterId: string;
  itemId: string;
  quantity?: number;
}

/** 技能效果负载 */
export interface SkillEffectPayload {
  action: 'use' | 'learn' | 'forget';
  characterId: string;
  skillId: string;
  targetId?: string; // 技能目标
}

// ========== Dice System (Layer 2) ==========

/** 骰子投掷结果 */
export interface DiceRollResult {
  formula: string;
  rolls: number[]; // 每次投掷的结果
  total: number; // 总和
  modifier: number;
  advantage: boolean;
  disadvantage: boolean;
  criticalSuccess: boolean; // 大成功 (如 d20=20)
  criticalFailure: boolean; // 大失败 (如 d20=1)
  meetsDC?: boolean; // 是否达到目标 DC
  description: string; // 人类可读描述
}

// ========== Resource Calculator (Layer 2) ==========

/** 资源计算结果 */
export interface ResourceQuery {
  characterId: string;
  query:
    | 'hp_percent'
    | 'mp_percent'
    | 'sp_percent'
    | 'tier'
    | 'level'
    | 'stat'
    | 'can_afford'
    | 'has_item'
    | 'has_skill'
    | 'has_status';
  params?: Record<string, any>;
}

/** 资源查询结果 */
export interface ResourceResult {
  characterId: string;
  query: string;
  value: number | boolean | string;
  description: string;
  timestamp: number;
}

// ═══════════════════════════════════════════════════════════
// Phase 6a — Combat System Types (对齐世界书 #837805 [战斗协议])
// ═══════════════════════════════════════════════════════════

// ========== Combat Types (世界书: 6 种) ==========

/** 战斗类型 — 影响士气阈值和集群行为 */
export type CombatType = '切磋' | '竞技' | '压制' | '死斗' | '标准' | '守卫';

/** 各战斗类型的士气溃败阈值 */
export const COMBAT_TYPE_MORALE_THRESHOLDS: Record<CombatType, number> = {
  切磋: 0.4,
  竞技: 0.3,
  压制: 0.5,
  死斗: 0.1,
  标准: 0.3,
  守卫: 0.35,
};

// ========== Damage Types (世界书: 4 种伤害类型) ==========

/** 4 种伤害类型 */
export type DamageType = '物理' | '能量' | '精神' | '真实';

/** 伤害类型 → 属性减免公式映射 */
export const DAMAGE_TYPE_FORMULAS: Record<DamageType, string> = {
  物理: '(最终体质+最终力量+最终敏捷)×0.25%',
  能量: '(最终精神+最终智力)×0.4%',
  精神: '最终精神×0.8%',
  真实: '0 (真实伤害无视所有减免)',
};

// ========== Hit Rating (世界书: 7 级命中评级) ==========

/** 命中评级 — 基于检定总值 (d20 + 命中 - 闪避) */
export interface HitRating {
  level: string; // '超暴击' | '强暴击' | '暴击' | '有效' | '勉强' | '擦伤' | '失手'
  coefficient: number; // 伤害倍率
  minCheckValue: number; // 最低检定总值
  triggersStatus: boolean; // 是否触发状态效果
}

/** 7 级命中评级表 (对齐世界书) */
export const HIT_RATINGS: HitRating[] = [
  { level: '超暴击', coefficient: 2.0, minCheckValue: 30, triggersStatus: true },
  { level: '强暴击', coefficient: 1.6, minCheckValue: 25, triggersStatus: true },
  { level: '暴击', coefficient: 1.3, minCheckValue: 20, triggersStatus: true },
  { level: '有效', coefficient: 1.0, minCheckValue: 11, triggersStatus: false }, // 需对抗检定
  { level: '勉强', coefficient: 0.8, minCheckValue: 8, triggersStatus: false }, // 需对抗检定
  { level: '擦伤', coefficient: 0.3, minCheckValue: 4, triggersStatus: false }, // 不触发
  { level: '失手', coefficient: 0.0, minCheckValue: -999, triggersStatus: false }, // 不触发
];

/** 根据检定总值获取命中评级 */
export function getHitRating(checkValue: number): HitRating {
  for (const r of HIT_RATINGS) {
    if (checkValue >= r.minCheckValue) return r;
  }
  return HIT_RATINGS[HIT_RATINGS.length - 1]; // 失手
}

// ========== Intention System (世界书: 6 级意图 + 非致死 + 处决) ==========

/** 意图层级 — 由用户输入触发判定 */
export type IntentionLevel =
  '非致死' | '常规' | '战术' | '机能' | '核心' | '抹杀' | '概念' | '处决';

/** 意图配置 — 各层级的判定难度与系数 */
export interface IntentionConfig {
  level: IntentionLevel;
  /** 意图难度（加到守方对抗中） */
  difficulty: number;
  /** 成功时的伤害系数 */
  coefficient: number;
  /** 是否需要对抗检定 */
  requiresContest: boolean;
  /** 是否触发额外状态效果 */
  triggersExtraEffects: boolean;
}

/** 意图配置表 (对齐世界书 #417617 战术部位与致死意图表 + #837805 战斗协议)
 *
 *  世界书6级: 非致死(1.0) / 常规(1.0) / 机能限制(1.05) / 核心要害(1.2) / 抹杀意图(1.4) / 概念破碎(1.6)
 *  代码扩展: '战术'(难度3,系数1.2) 填补常规→机能过渡; '处决'(系数1.3) 保底暴击机制独立化
 */
export const INTENTION_CONFIGS: Record<string, IntentionConfig> = {
  非致死: {
    level: '非致死',
    difficulty: 0,
    coefficient: 1.0,
    requiresContest: false,
    triggersExtraEffects: false,
  },
  常规: {
    level: '常规',
    difficulty: 0,
    coefficient: 1.0,
    requiresContest: false,
    triggersExtraEffects: false,
  },
  战术: {
    level: '战术',
    difficulty: 3,
    coefficient: 1.2,
    requiresContest: true,
    triggersExtraEffects: false,
  },
  机能: {
    level: '机能',
    difficulty: 5,
    coefficient: 1.05,
    requiresContest: true,
    triggersExtraEffects: true,
  },
  核心: {
    level: '核心',
    difficulty: 10,
    coefficient: 1.2,
    requiresContest: true,
    triggersExtraEffects: true,
  },
  抹杀: {
    level: '抹杀',
    difficulty: 15,
    coefficient: 1.4,
    requiresContest: true,
    triggersExtraEffects: true,
  },
  概念: {
    level: '概念',
    difficulty: 20,
    coefficient: 1.6,
    requiresContest: true,
    triggersExtraEffects: true,
  },
  处决: {
    level: '处决',
    difficulty: 0,
    coefficient: 1.3,
    requiresContest: false,
    triggersExtraEffects: true,
  },
};

/** 意图解析结果 */
export interface IntentionResult {
  level: IntentionLevel;
  /** 意图判定结果类型 */
  verdict: '无需判定' | '成功' | '失败' | '自动成功' | '强制无效';
  /** 对抗检定详情 */
  contested?: {
    attackerFormula: string; // '(攻方层级×5 + d20)'
    attackerValue: number;
    defenderFormula: string; // '(守方层级×5 + d20 + 意图难度)'
    defenderValue: number;
  };
  /** 最终生效的伤害系数 */
  coefficient: number;
  /** 额外状态效果（成功时） */
  extraEffects: string[];
  /** 叙事注释 */
  narrativeNote: string;
}

/** @deprecated 使用 IntentionLevel 代替 */
export type IntentionTier = IntentionLevel;

// ========== Readonly Hooks (M1 事件管道注入缝) ==========

/** 五维属性键: str=力量 / dex=敏捷 / con=体质 / int=智力 / spi=精神
 *  代码内统一用英文键（对齐 CharacterState.attributes），叙事/AI 输出用中文。 */
export type AttributeName = 'str' | 'dex' | 'con' | 'int' | 'spi';

/** 登神长阶强度 9 级（世界书 #265160 + 架构 §4.2）。
 *  冲突仲裁: 高阶压低阶（§13 决策 c 差值压制表，见 effect-types.resolveDivinityConflict） */
export type DivinityLevel = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;

/** 登神等级 → 中文名（展示用） */
export const DIVINITY_LEVEL_NAMES: Record<DivinityLevel, string> = {
  0: '普通',
  1: '微弱要素',
  2: '完整要素',
  3: '微弱权能',
  4: '完整权能',
  5: '微弱法则',
  6: '完整法则',
  7: '神位',
  8: '神国',
};

/** 角色只读查询钩子集 — 注入给 ScriptContext（脚本沙盒 $resource/$char）
 *  与 ChainContext.readHooks（emitChain 链上 handler），供其读取角色状态。
 *
 *  - 缺省实现返回 0 / false（兼容未注入场景，现有测试无需改）
 *  - 写入不经过此处 — HP/属性修改仍走 ScriptEffects 收集器，由 state-manager 统一 apply
 *  - 红线：脚本不得通过此钩子直接动 HP（getHp 只读，无 setHp） */
export interface ReadonlyHookSet {
  getHp(charId: string): number;
  getMaxHp(charId: string): number;
  getMp(charId: string): number;
  getMaxMp(charId: string): number;
  getSp(charId: string): number;
  getMaxSp(charId: string): number;
  getHpPercent(charId: string): number;
  getAttr(charId: string, attr: AttributeName): number;
  getTier(charId: string): number;
  isPresent(charId: string): boolean;
  /** 🆕 M2: 读角色现有状态效果列表（供 $status.query/has/getStacks） */
  getStatusEffects(charId: string): StatusEffect[];
  /** 🆕 M2: 查角色是否持有某 buff（按 buffId 或裸 name 匹配） */
  hasStatus(charId: string, buffIdOrName: string): boolean;
  /** 🆕 M2: 查角色某 buff 的层数（未持有返回 0） */
  getBuffStacks(charId: string, buffIdOrName: string): number;
}

// ========== Combat Participant ==========

/** 战斗参与者 — 角色 + 战斗专用字段 */
export interface CombatParticipant {
  characterId: string;
  name: string;
  tier: number;
  level: number;
  /** 五维属性 (战斗中为"最终"值，含装备/状态修正) */
  attributes: {
    str: number;
    dex: number;
    con: number;
    int: number;
    spi: number;
  };
  /** 当前资源 */
  hp: number;
  maxHp: number;
  mp: number;
  maxMp: number;
  sp: number;
  maxSp: number;
  /** 防御值 */
  defense: number;
  /** 伤害减免 (DR, 百分比) */
  dr: number;
  /** 穿透 (百分比) */
  penetration: number;
  /** 命中加值 */
  hitBonus: number;
  /** 闪避加值 */
  dodgeBonus: number;
  /** 速度修正 (百分比列表, 多来源取最高) */
  speedModifiers: number[];
  /** 固定先攻修正 (多来源取最高) */
  fixedInitiativeBonus: number;
  /** 当前回合可用资源 */
  attacksRemaining: number;
  actionsRemaining: number;
  /** 当前状态效果列表 */
  statusEffects: StatusEffect[];
  /** 武器攻击力 */
  weaponAtk: number;
  /** 阵营: 友方/敌方 */
  side: 'ally' | 'enemy';
  /** 是否可行动 */
  canAct: boolean;
  /** 战意状态 (Phase 6c) */
  morale?: MoraleState;
  /** 🆕 skillPower 链路修复 (2026-08-04): 主动技能战斗快照。characterToCombatParticipant 从
   *  char.skills 摘取主动技能的最小战斗集，createCombatState 透传进 CombatUnitState.activeSkills，
   *  供 handleAttack 在声明 declare_attack(skillName) 时按名查 skillPower/relevantAttribute/damageType。 */
  activeSkills?: ReadonlyArray<{
    name: string;
    skillPower: number;
    relevantAttribute?: 'str' | 'dex' | 'con' | 'int' | 'spi';
    damageType?: DamageType;
    divinity?: number;
  }>;
}

/** 伤害管线 8 步分解 (对齐世界书) */
export interface CombatDamageBreakdown {
  // Step 1: 初始伤害 = 关联属性×10×层级系数 + 技能威力 + 武器攻击力
  initialDamage: number;
  initialFormula: string;

  // Step 2: 多段分割 (如有)
  afterMultiSplit: number;
  multiSplitInfo?: { count: number; perHit: number };

  // Step 3: 穿透修正 — 有效防御 = 防御 × (1 - 穿透%)
  penetration: { originalDef: number; penetrationRate: number; effectiveDef: number };

  // Step 4: 装备减免 — 伤害 × (有效防御 / (有效防御 + 2000))
  equipmentReduction: number;
  afterEquipmentReduction: number;

  // Step 5: 类型减免 (按伤害类型)
  typeReductionRate: number;
  typeReductionAmount: number;
  afterTypeReduction: number;

  // Step 6: 评级系数 + 意图系数
  ratingCoefficient: number;
  intentionCoefficient: number;
  afterRating: number;

  // Step 7: DR 修正
  drRate: number;
  drReduction: number;
  afterDr: number;

  // Step 8: 最终伤害
  finalDamage: number;
}

// ═══════════════════════════════════════════════════════════
// Phase 6b — Crafting System Types (对齐世界书 #683615 [生产制作协议])
// ═══════════════════════════════════════════════════════════

// ========== Unified Quality Type ==========

/** 7 级品质体系 (对齐世界书) */
/**
 * 7 级品质。
 *
 * Q-11：这里曾是**另写一遍**的同一个联合，与 `field-enums.RARITY_LEVELS` 派生的
 * `Rarity` 并行存在（还有 start-catalog 的英文 `CatalogRarityCode` 是第三套编码）。
 * 铁律 5 指定枚举中文集中定义在 field-enums，所以这里退化成别名 —— **改品质集合只动
 * `RARITY_LEVELS`**，下面两张表和 `quality-colors` 都从它派生，加第八级不可能漏。
 *
 * 名字保留是因为 13 个文件在用，且 `QualityLevel` 在制作/战斗语境下读起来比
 * `Rarity`（物品稀有度）更贴切；两者就是同一个类型。
 */
export type QualityLevel = Rarity;

/** 品质等级数值索引 (普通=0 → 唯一=6)。由 `RARITY_LEVELS` 派生，不再手抄 */
export const QUALITY_RANK: Record<QualityLevel, number> = Object.fromEntries(
  RARITY_LEVELS.map((q, i) => [q, i]),
) as Record<QualityLevel, number>;

/** 按 rank 索引取品质名。就是 `RARITY_LEVELS` 本身（可变副本，历史签名如此） */
export const QUALITY_BY_RANK: QualityLevel[] = [...RARITY_LEVELS];

// ========== Craft Industry & Stage ==========

/** 制作行业类型 (对齐世界书: 4 种) */
export type CraftIndustry = '锻造' | '炼金' | '烹饪' | '裁缝';

/** 行业→核心属性映射 */
export const CRAFT_INDUSTRY_ATTRIBUTE: Record<CraftIndustry, string> = {
  锻造: '力量',
  炼金: '智力',
  烹饪: '精神',
  裁缝: '敏捷',
};

/** 制作阶段 (对齐世界书: 3 级加工) */
export type CraftStage = '基础加工' | '半成品' | '成品';

/** 制作检定评级 */
export type CraftRating = '大失败' | '失败' | '成功' | '精益求精';

/** 各评级的产出数值区间 (成品) */
export const CRAFT_RATING_VALUE_RANGE: Record<CraftRating, { min: number; max: number }> = {
  大失败: { min: 0, max: 0 },
  失败: { min: 0, max: 0 },
  成功: { min: 0.4, max: 0.6 },
  精益求精: { min: 0.9, max: 1.0 },
};

// ========== Craft DC Configuration (对齐世界书 #265160 品质数值总表) ==========

/** 品质 DC 基准 (品质→基准DC) */
export const CRAFT_DC_BASE: Record<QualityLevel, number> = {
  普通: 6,
  优良: 10,
  稀有: 16,
  史诗: 22,
  传说: 30,
  神话: 40,
  唯一: 0, // 唯一品质无法生产制作获得
};

/** 品质 DC 修正范围 (材料/半成品 DC 修正) */
export const CRAFT_DC_MODIFIER_RANGE: Record<QualityLevel, [number, number]> = {
  普通: [0, 0],
  优良: [1, 2],
  稀有: [3, 5],
  史诗: [6, 9],
  传说: [10, 15],
  神话: [16, 25],
  唯一: [0, 0],
};

/** 品质经验表 (单次产出，对齐世界书 #284017) */
export const CRAFT_QUALITY_EXP: Record<QualityLevel, number> = {
  普通: 50,
  优良: 120,
  稀有: 400,
  史诗: 1200,
  传说: 3000,
  神话: 6000,
  唯一: 0,
};

// ========== Quality Production Bonuses (对齐世界书 #265160 生产加成表) ==========

export interface CraftProductionBonus {
  dcReduction: [number, number]; // DC 减轻范围
  resourceReduction: [number, number]; // 资源消耗减轻 %
  timeReduction: [number, number]; // 时间减轻 %
  batchBonus?: string; // 批量加成描述
  materialSave?: { d20Threshold: number; savePercent: number }; // 材料节省
  failureProtection: number; // 损毁率降至 (0=完全保护)
  perfectionThresholdReduction: number; // 精益求精阈值降低
  canUpgradeQuality?: boolean; // 品质提升 (传→神)
  greatFailureImmunity?: boolean; // 大失败豁免
}

/** 品质产能加成配置表 */
export const CRAFT_PRODUCTION_BONUSES: Record<QualityLevel, CraftProductionBonus> = {
  普通: {
    dcReduction: [1, 1],
    resourceReduction: [0, 0],
    timeReduction: [0, 0],
    failureProtection: 1.0,
    perfectionThresholdReduction: 0,
  },
  优良: {
    dcReduction: [2, 3],
    resourceReduction: [3, 5],
    timeReduction: [0, 0],
    failureProtection: 1.0,
    perfectionThresholdReduction: 0,
  },
  稀有: {
    dcReduction: [4, 5],
    resourceReduction: [6, 10],
    timeReduction: [20, 25],
    batchBonus: '产量+1',
    failureProtection: 1.0,
    perfectionThresholdReduction: 0,
  },
  史诗: {
    dcReduction: [6, 8],
    resourceReduction: [11, 16],
    timeReduction: [26, 35],
    materialSave: { d20Threshold: 16, savePercent: 25 },
    failureProtection: 0.25,
    perfectionThresholdReduction: 0,
  },
  传说: {
    dcReduction: [0, 0], // 传说自身不提供DC减免(但可通过材料)
    resourceReduction: [17, 24],
    timeReduction: [36, 50],
    materialSave: { d20Threshold: 14, savePercent: 25 },
    failureProtection: 0.15,
    perfectionThresholdReduction: 3,
  },
  神话: {
    dcReduction: [0, 0],
    resourceReduction: [25, 30],
    timeReduction: [51, 70],
    materialSave: { d20Threshold: 12, savePercent: 50 },
    failureProtection: 0.0,
    perfectionThresholdReduction: 6,
    canUpgradeQuality: true,
    greatFailureImmunity: true,
  },
  唯一: {
    dcReduction: [0, 0],
    resourceReduction: [0, 0],
    timeReduction: [0, 0],
    failureProtection: 1.0,
    perfectionThresholdReduction: 0,
  },
};

// ========== Craft Material / Input ==========

/** 制作投入物 */
export interface CraftMaterial {
  itemId: string;
  itemName: string;
  quantity: number;
  quality: QualityLevel;
  dcModifier: number; // 该材料带来的 DC 修正
  isRegulated?: boolean; // 管制投入物 (史诗+需许可)
  hasLicense?: boolean; // 是否有许可
}

// ========== Craft Action Request ==========

/** 制作动作请求 — AI 调用 $craft.startProject() 时生成 */
export interface CraftActionRequest {
  /** 制作者 ID */
  characterId: string;
  /** 制作行业 */
  industry: CraftIndustry;
  /** 制作阶段 */
  stage: CraftStage;
  /** 目标物品名称 */
  productName: string;
  /** 目标品质 */
  targetQuality: QualityLevel;
  /** 制作数量 */
  quantity: number;
  /** 图纸 ID (成品阶段需要) */
  recipeId?: string;
  /** 是否拥有图纸 */
  hasRecipe?: boolean;
  /** 投入物列表 */
  materials: CraftMaterial[];
  /** 制作者层级 */
  crafterTier: number;
  /** 制作者等级 */
  crafterLevel: number;
  /** 核心属性值 (由行业决定) */
  coreAttributeValue: number;
  /** 工具/设施加值 */
  toolBonus?: number;
  /** 技能加值 */
  skillBonus?: number;
  /** 身份/称号加值 */
  identityBonus?: number;
  /** 地点加值 */
  locationBonus?: number;
  /** 资源消耗 (HP/MP/SP) */
  resourceCosts: { hp: number; mp: number; sp: number };
  /** 当前资源 */
  currentResources: { hp: number; mp: number; sp: number };
  /** d20 骰值 (用于检定) */
  d20Rolls: number[]; // [d20_1, d20_2] for advantage/disadvantage/normal
  /** d20 骰值 (用于材料节省判定) */
  d20MaterialSave?: number;
  /** d20 骰值 (用于品质提升判定, 神话) */
  d20QualityUpgrade?: number;
}

/**
 * 一次制作用到的全部骰子（Q-21）。
 *
 * 三条互不相干：检定骰进 `calcCraftCheck`、材料节省与品质提升各自在结算里查阈值。
 * 打包成一个对象，是为了让「craft_check 掷的那一把，craft_settle 原样接着用」
 * 这件事只需要搬一个值。装配与消费见 `craft-request.ts`。
 */
export interface CraftDiceTape {
  /** 检定骰。正常 1 颗；优/劣势 2 颗（颗数由 `craftCheckDiceCount` 决定） */
  d20Rolls: number[];
  /** 材料节省判定（品质产能加成的 d20 阈值） */
  d20MaterialSave: number;
  /** 品质提升判定（神话产能：传说 → 神话，d20 ≥ 18） */
  d20QualityUpgrade: number;
}

/**
 * `craft_check` / `craft_settle` 的 AI 参数形状（两个工具 schema 一致）。
 *
 * 全部可缺省 —— 兜底默认值集中在 `buildCraftRequest`，不在各调用点。
 */
export interface CraftToolArgs {
  industry?: string;
  stage?: string;
  productName?: string;
  targetQuality?: string;
  quantity?: number;
  materials?: Array<{ name?: string; quantity?: number; quality?: string }>;
  /**
   * 是否持有图纸。
   *
   * 🔴 现行工具 schema **没有**这个参数，所以它总是缺省 → 成品阶段一律
   *    「未持图纸、强制单件」。缺省值必须按 false 处理而不是 `stage !== '成品'`，
   *    否则半成品/基础加工会凭空多出批量能力。
   */
  hasRecipe?: boolean;
}

// ========== Craft Check Breakdown ==========

/** 制作检定分解 (对齐世界书 第二阶段: 制作检定) */
export interface CraftCheckBreakdown {
  /** 基础 DC (由目标品质决定) */
  baseDC: number;
  /** 材料 DC 修正总和 */
  materialDCModifier: number;
  /** 材料 DC 明细 */
  materialDCDetails: Array<{ materialName: string; dcModifier: number }>;
  /** 工具/技能/道具 DC 减免 */
  bonusDCReduction: number;
  /** 最终 DC */
  finalDC: number;

  /** 固定加值 = 核心属性 + 技能 + 道具 + 身份 */
  fixedBonus: number;
  fixedBonusBreakdown: { attribute: number; skill: number; tool: number; identity: number };

  /** 骰池信息 */
  diceUsed: number;
  advantage: boolean;
  disadvantage: boolean;
  diceRolls: number[];
  diceValue: number;

  /** 判定 */
  totalValue: number;
  rating: CraftRating;

  /** 精益求精阈值 (DC+20, 可被降低) */
  perfectionThreshold: number;
}

// ========== Craft Settlement Breakdown ==========

/** 制作结算分解 (对齐世界书 第三阶段: 结算) */
export interface CraftSettlementBreakdown {
  /** 投入物损耗 */
  materialLoss: {
    lossRate: number; // 0/0.5/1.0
    lostMaterials: Array<{ itemName: string; quantity: number }>;
  };

  /** 产出物品质 (可能因品质继承降级) */
  outputQuality: QualityLevel;
  qualityDowngraded: boolean;
  qualityDowngradeReason?: string;

  /** 精益求精增益 */
  perfectionBonus?: {
    batchExtraYield?: number; // 批量+10%产量
    singleExtraAffix?: string; // 单件额外词条
    dcModifierDowngrade?: number; // 半成品单件 DC 修正降级
  };

  /** 产出物 DC 修正 (随机范围内) */
  productDCModifier: number;

  /** 成品数值区间 */
  valueRange?: { min: number; max: number };

  /** 管制物徽记 */
  certification?: string;

  /** 经验结算 */
  expReward: {
    baseExp: number;
    tierSuppressed: boolean; // 层级压制归零
    actualExp: number;
  };

  /** FP 奖励 */
  fpReward: number;

  /** 资源消耗 */
  resourceCost: { hp: number; mp: number; sp: number };
  resourceSufficient: boolean;
}

// ========== Craft Phase Results ==========

/** 制作阶段一: 生产准备 结果 */
export interface CraftPrepResult {
  stage: 'preparation';
  /** 能否继续 (资源不足则终止) */
  canProceed: boolean;
  /** 终止原因 */
  stopReason?: string;
  /** 实际批量数 */
  batchCount: number;
  /** 是否强制单件 */
  forcedSingle: boolean;
  forcedSingleReason?: string;
  /** 管制物检查 */
  regulatedCheck: { passed: boolean; missingLicenses: string[] };
  /** 品质要求检查 */
  qualityReqCheck: { passed: boolean; downgradeReason?: string };
  /** 资源预检 */
  resourceCheck: { sufficient: boolean; shortage: string[] };
}

/** 制作阶段二: 制作检定 结果 */
export interface CraftCheckResult {
  stage: 'check';
  breakdown: CraftCheckBreakdown;
}

/** 制作阶段三: 结算 结果 */
export interface CraftSettleResult {
  stage: 'settlement';
  breakdown: CraftSettlementBreakdown;
}

// ========== Craft Action Result ==========

/** 完整的制作动作结果 (对齐世界书三级面板) */
export interface CraftActionResult {
  /** 原始请求 */
  request: CraftActionRequest;

  /** 是否成功 (大失败/失败=false) */
  success: boolean;

  /** 产出物信息 */
  productId?: string;
  productName: string;
  productQuantity: number;
  outputQuality: QualityLevel;

  /** 三阶段结果 */
  prepResult: CraftPrepResult;
  checkResult: CraftCheckResult;
  settleResult: CraftSettleResult;

  /** 经验/FP */
  xpGained: number;
  fpGained: number;

  /** 产物效果定义 (如有) */
  effects: EffectDefinition[];

  /** 产生的 StatePatch */
  patches: StatePatch[];

  /** 面板描述 (用于 <action_info> 生成) */
  panelLines: string[];

  /** 人类可读描述 */
  description: string;
}

/** 制作产物 (用于记录产出) */
export interface CraftProduct {
  productId: string;
  productName: string;
  stage: CraftStage;
  industry: CraftIndustry;
  quality: QualityLevel;
  quantity: number;
  dcModifier: number;
  effects: EffectDefinition[];
  certification?: string;
}

// ═══════════════════════════════════════════════════════════
// Phase 4.6+ — Foundation & Expansion Types
// ═══════════════════════════════════════════════════════════

// ========== SaveProfile (Phase 4.6) ==========

/** 🆕 经验档位：normal=普通（世界书系数），easy=简单（高经验系数，主人裁定 2026-08-24） */
export type ExperienceMode = 'normal' | 'easy';

export interface SaveProfile {
  saveId: string;
  /** 🆕 经验档位：normal=普通（世界书系数），easy=简单（高经验系数）。旧存档缺失时读取侧 `?? 'normal'` 兜底 */
  experienceMode: ExperienceMode;
  fp: number;
  fpHistory: FPTransaction[];
  contracts: FateContract[];
  achievements: Achievement[];
  news: NewsItem[];
  quests: Record<string, Quest>;
  /** 焦点任务名 (key into quests) */
  focusQuest: string;
  /** 好感度映射: characterId → [-100, +100] */
  affections: Record<string, number>;
  /** 🆕 存档级全局游戏时间 */
  gameTime: GameTime;
  /** 🆕 叙事变量唯一真源（user./sys. 命名空间；从快照寄生迁出，规范 §12。M5 接管读写） */
  variables: Record<string, any>;
  worldFlags: Record<string, any>;
  updatedAt: number;
}

export interface FPTransaction {
  id: string;
  timestamp: number;
  amount: number;
  reason: string;
  balance: number;
  source:
    | 'task'
    | 'intimacy'
    | 'achievement'
    | 'contract'
    | 'skill_fusion'
    | 'craft'
    | 'resurrection'
    | 'other';
}

export interface FateContract {
  id: string;
  targetId: string;
  targetName: string;
  tier: number;
  fpSpent: number;
  affectionLevel: string;
  createdAt: number;
}

export interface Achievement {
  id: string;
  name: string;
  description: string;
  unlockedAt: number;
  fpReward: number;
}

export interface NewsItem {
  id: string;
  title: string;
  content: string;
  category: string;
  publishedAt: number;
  read: boolean;
}

// ========== Quest System (Phase 7e) ==========

/** 任务 — 对齐原版 data_schema/utils.ts TaskSchema */
export interface Quest {
  /** 任务状态: 进行中 / 已完成 / 失败 / 搁置 等 */
  status: string;
  /** 关注度: 高 / 中 / 低 */
  priority: '低' | '中' | '高';
  /** 当前进展描述 */
  progress: string;
  /** 任务详情 */
  detail: string;
  /** 任务目标 */
  objective: string;
  /** 奖励描述 */
  reward: string;
}

/** 默认任务值 */
export function createDefaultQuest(): Quest {
  return {
    status: '',
    priority: '中',
    progress: '',
    detail: '',
    objective: '',
    reward: '',
  };
}

// ========== Effect Parser (Phase 4.6) ==========

export interface ParsedEffect {
  key: string;
  rawKey: string;
  value: number;
  isPercentage: boolean;
  isSubtractive: boolean;
}

// ========== Death & Resurrection (Phase 5) ==========

/** 死亡记录 — 复活由 AI 叙事处理 */
export interface DeathState {
  characterId: string;
  characterName: string;
  deathTimestamp: number;
  deathLocation: string;
  deathCount: number;
}

// ========== Bloodline (Phase 5) ==========

export interface Bloodline {
  id: string;
  name: string;
  description: string;
  tier: number;
  racialTraits: RacialTrait[];
  statModifiers: Partial<Record<string, number>>;
  specialAbilities: string[];
}

export interface RacialTrait {
  name: string;
  description: string;
  effect: string;
}

// ========== Tier Constants (Phase 5) ==========

export interface TierConfig {
  tier: number;
  name: string;
  levelRange: [number, number];
  hpMultiplier: number;
  mpMultiplier: number;
  spMultiplier: number;
  combatCoefficient: number;
  expCap: number;
  qualityCap: string;
  populationWeight: number;
  attributeCap: number;
}

// ========== Intention System (Phase 6a) — see INTENTION_CONFIGS and IntentionResult above ==========
// IntentionTier is defined above as an alias for IntentionLevel
// Damage calculations use CombatDamageBreakdown.

// ========== Cluster & Morale (Phase 6c) ==========

/** 集群状态 — ≥3 同类低级单位自动聚合 */
export interface ClusterState {
  /** 组成单位的模板 ID */
  unitTemplateId: string;
  /** 初始数量 */
  initialCount: number;
  /** 当前存活数量 (按 HP% 折算) */
  currentCount: number;
  /** 集群总 HP */
  clusterHp: number;
  /** 集群最大 HP (= 个体MaxHP × 初始数量) */
  clusterMaxHp: number;
  /** 本回合攻击次数 (由 HP% 决定: ≥80%→3, ≥50%→2, <50%→1) */
  attacksPerRound: number;
}

/** 集群形成结果 */
export interface ClusterFormResult {
  cluster: ClusterState;
  /** 被合并的个体角色 ID 列表 */
  mergedIds: string[];
  /** 形成原因描述 */
  reason: string;
}

/** 集群减员结果 */
export interface ClusterAttritionResult {
  /** 更新后的集群状态 (或 null 表示全灭) */
  cluster: ClusterState | null;
  /** 本回合减员数 */
  casualtiesThisRound: number;
  /** HP 百分比更新 */
  hpPercentBefore: number;
  hpPercentAfter: number;
}

/** 4 级战意状态 — steady → shaken → wavering → routing */
export type MoraleState = 'steady' | 'shaken' | 'wavering' | 'routing';

/** 士气检查结果 */
export interface MoraleCheckResult {
  /** 当前战意状态 */
  moraleState: MoraleState;
  /** 是否触发了战意事件 */
  triggered: boolean;
  /** 触发类型: auto=高阈值自动 / check=需d20检定 / none=未触发 */
  triggerType: 'auto' | 'check' | 'none';
  /** d20 检定详情 (仅 triggerType='check' 时) */
  checkRoll?: {
    d20Roll: number;
    target: number; // 目标值 (固定 12)
    passed: boolean; // d20 < 12 → 战意崩溃
  };
  /** 战意结果池输出 (投降/认输/溃逃等) */
  outcome?: string;
  /** 叙事情境描述 */
  narrative: string;
}

/** 战意结果池 — 对齐世界书 #837805 第五阶段 §3 */
export const MORALE_OUTCOME_POOL: Record<MoraleState, string[]> = {
  steady: [],
  shaken: ['继续战斗但动作犹豫', '表现出恐惧但未撤退'],
  wavering: ['投降', '认输', '求饶', '撤退', '中止战斗'],
  routing: ['溃逃', '阵线溃散', '被击昏', '被俘虏', '内讧', '投降', '求饶'],
};

/** 战意状态描述 (人类可读) */
export const MORALE_STATE_LABELS: Record<MoraleState, string> = {
  steady: '坚定',
  shaken: '动摇',
  wavering: '战意动摇',
  routing: '丧失战意/崩溃',
};

export interface CombatUnitTurn {
  characterId: string;
  name: string;
  agility: number;
  d20Roll: number;
  speedModifiers: number[];
  totalInitiative: number;
  attacksRemaining: number;
  actionsRemaining: number;
}

// ========== Phase 6e: Marker Protocol + SubAgent Types ==========

/** 已知 XML 标记标签名 — 正文与引擎的通信协议 (ADR-25) */
export type MarkerType =
  | 'craft_request'
  | 'combat_trigger'
  | 'char_detect' // 旧（保留向后兼容）
  | 'entity_gen_request' // 实体生成调度（2026-10-02 硬改名：char_gen_request + item_gen_request 合并）
  | 'char_update_request' // 角色调度
  | 'item_update_request' // 物品调度
  | 'craft_gen_request' // 制作调度（统一 _request 后缀）
  | 'play_audio' // 场景配乐（Story 直接输出，非阻塞）
  | 'scene_image' // 情景插画（图像生成 v1；标记即锚点，图就地插进正文）
  | 'event_trigger'; // 随机事件触发回执（随机事件 v1 §5.2；Story 认领候选池里的一条）

/** 所有标记的公共字段 */
export interface DetectedMarkerBase {
  /** 标记类型 */
  type: MarkerType;
  /** 含标签的完整 XML 原文 */
  rawContent: string;
  /** 在源文本中的字符偏移 (0-based) */
  position: number;
}

/**
 * <craft_request> 标记 — Story AI 在正文中产生制作意图时输出。
 * 🚩 延迟型: Stage 1 正文结束后暂存，Stage 2 统一执行 craft_gen → item_gen 链。
 */
export interface CraftRequestMarker extends DetectedMarkerBase {
  type: 'craft_request';
  /** 执行制作的角色 ID */
  characterId?: string;
  /** 制作行业: 锻造/炼金/烹饪/裁缝 */
  industry?: string;
  /** 目标产物名称 */
  productName?: string;
  /** 目标品质 */
  targetQuality?: string;
  /** 🆕 用户对该制品的期望需求 / 特殊效果要求 */
  expects?: string;
  /** 标签内部正文 (AI 描述的制作意图和背景) */
  bodyText?: string;
}

/**
 * <combat_trigger> 标记 — request_dispatcher 读叙事判定"交战"后输出（M5.1: 原 Story 直接输出，现统一到调度器）。
 * 🚩 独立型: dispatcher 输出后唤起独立战斗面板，不影响正文上下文。
 */
export interface CombatTriggerMarker extends DetectedMarkerBase {
  type: 'combat_trigger';
  /** 战斗类型: 切磋/竞技/压制/死斗/标准/守卫 */
  combatType?: string;
  /** 战斗环境描述 */
  environment?: string;
  /**
   * 己方角色名（逗号分隔，可含新生成的盟友）。缺省 = 仅玩家。
   * 🆕 2026-08-08: 此前 combat 把所有非 player 角色都当 enemy，
   * 己方 NPC（如契约的妲丽安）会被敌方 Agent 控制。调度器在 combat_trigger
   * 里显式声明 allies，pipeline 按名分阵营。
   */
  allies?: string;
  /**
   * 敌方角色名（逗号分隔，含新生成的怪物/NPC）。缺省 = 除 allies 外的在场角色。
   * 🆕 2026-08-08: 配合"敌方无名必生成"规则，调度器在此声明敌方名单，
   * 并为其发 <char_gen_request>。
   */
  enemies?: string;
  /** 标签内部正文 (AI 描述的战斗场景和参战方) */
  bodyText?: string;
}

/**
 * <char_detect> 标记 — Story AI 引入新角色时输出。
 * 👤 隐式型: vars_update (Stage 2) 扫描后异步触发 char_gen → item_gen 链。
 */
export interface CharDetectMarker extends DetectedMarkerBase {
  type: 'char_detect';
  /** AI 推断的角色名 (可能为空) */
  characterName?: string;
  /** 角色类型: npc/monster/summon */
  characterType?: string;
  /** 标签内部正文 (AI 描述的角色外观、言行、场景) */
  bodyText?: string;
}

/**
 * <play_audio> 标记 — Story AI 在场景/氛围发生转折时输出，切换 BGM。
 *
 * **地点不由 AI 提供**：位置已经在游戏状态里（`player.location`），让 AI 再写一遍
 * 只会多一处漂移源。AI 只负责它独有的判断——此刻是什么情绪、什么情境。
 *
 * 自闭合与成对写法都认：
 *   `<play_audio situation="战斗" mood="紧张"/>`
 *   `<play_audio>战斗, 紧张</play_audio>`（正文按逗号拆成自由词，喂给情绪与情境两维）
 */
export interface PlayAudioMarker extends DetectedMarkerBase {
  type: 'play_audio';
  /** 情境词（探索/战斗/潜行/仪式…），逗号或顿号分隔 */
  situation?: string;
  /** 情绪词（紧张/平静/悲壮…），逗号或顿号分隔 */
  mood?: string;
  /** 指定人物主题曲（可选；缺省由调用方按在场角色填） */
  character?: string;
  /** 氛围变体 A/B */
  variant?: string;
  /** `stop` = 停止当前 BGM，不再选曲 */
  action?: string;
  /** 标签内部正文：自由词，逗号分隔 */
  bodyText?: string;
}

/**
 * `<event_trigger>` 标记 — Story 认领候选池里的一条随机事件（随机事件 v1 §5.2）。
 *
 * 写法是自闭合、写在回复末尾：`<event_trigger name="神秘商人"/>`。成对与漏写闭合两种
 * 写法也认（`lenientClosing`，同 `scene_image` / `play_audio` 的理由：不认就等于
 * 「既不生效、也剥不掉」，那行尖括号会漏到玩家眼前）。
 *
 * 🔴 **`name` 是逻辑键，逐字匹配候选池**（铁则 1：AI 永不见 id）。结算侧
 * `StateManager.confirmRandomEventTrigger` **不做模糊解析** —— 模糊匹配会让
 * 「AI 编了一个相近的名字」静默变成「触发了另一个真事件」。
 * 🔴 没有正文：事件内容由 AI 写进 `<maintext>`，这个标记只是**回执**。
 */
export interface EventTriggerMarker extends DetectedMarkerBase {
  type: 'event_trigger';
  /** 事件名（候选池里的逻辑键）。缺省/空串 = AI 没写名字 → 结算侧 warn 忽略 */
  name?: string;
  /** 恒为空串（自闭合无正文）；成对写法下的正文一律无意义，不进结算 */
  bodyText?: string;
}

/** 三种标记的联合类型 */
export type DetectedMarker =
  | CraftRequestMarker
  | CombatTriggerMarker
  | CharDetectMarker // 旧（保留）
  | EntityGenRequestMarker
  | CharUpdateRequestMarker
  | ItemUpdateRequestMarker
  | CraftGenRequestMarker
  | PlayAudioMarker
  // 图像生成 v1：`<scene_image>`。定义住在 types-image.ts（子系统类型集中在那里），
  // 这里只把它接进联合，`marker-protocol.ts` 的 `MarkerOf`/`MarkerFields` 因此对它成立。
  //
  // 🔴 加/删 `MarkerType` 成员与改 `MARKER_SPECS` **必须同一次改动**：那张表是
  //    `{ [K in Exclude<MarkerType,'play_audio'>]: … }` 的映射类型，只改一边当场缺键、
  //    编译不过（设计 §3.1）。
  | SceneImageMarker
  // 随机事件 v1：`<event_trigger>`（§5.2 写侧）。同上一条 —— 它与 `MARKER_SPECS` 里的
  // `event_trigger` 一行是同一次改动的两半。
  | EventTriggerMarker;

/** 实体生成类型（`<entity_gen_request type="...">` 的取值） */
export type EntityGenType = 'character' | 'skill' | 'equipment' | 'item' | 'status' | 'ascension';

/** 已有物品更新操作类型（`<item_update_request operation="...">`） */
export type ItemUpdateOperation = 'add' | 'consume' | 'transfer' | 'modify' | 'equip' | 'unequip';

/**
 * <entity_gen_request> 标记 — request_dispatcher 检测到新实体（角色/技能/装备/道具/状态/登神）时输出。
 *
 * 🔴 2026-10-02 硬改名：原 `<char_gen_request>`（triggerName=character）与
 * `<item_gen_request>`（triggerName=skill/equipment/item/status/ascension）合并为单标签，
 * `type` 属性区分实体类型。触发 `entity_gen` 一次生成。
 */
export interface EntityGenRequestMarker extends DetectedMarkerBase {
  type: 'entity_gen_request';
  attributes: {
    /** 实体类型（XML 属性名就是 `type`，此处字段名 entityType 避免与 marker 判别字段冲突） */
    entityType: EntityGenType;
    /** 可选显式实体名称（供交付回执/奖励精确身份绑定，CTX-01） */
    name?: string;
    /** 可选显式目标实体名称别名（等价于 name） */
    target?: string;
    /** 可选显式正整数数量（适用于 item/equipment） */
    quantity?: string;
    /** skill/equipment/item/status/ascension 的归属角色名（铁律1 按名寻址） */
    owner?: string;
    /** 来源: craft | loot | gift | story */
    source?: string;
    /** 交付关联标识（同一交付的回执/奖励实体先暂存，由交付结算原子提交，CTX-01） */
    deliveryId?: string;
    /** character 专用：指定名字（可能为空，空则 AI 自取名） */
    characterName?: string;
    race?: string;
    tier?: string;
    characterType?: string;
    faction?: string;
  };
  bodyText: string;
}

/**
 * <char_update_request> 标记 — request_dispatcher 检测到已有角色状态变化时输出。
 * 保留在调度器输出中，由 Stage 3 vars_update 读取处理。
 */
export interface CharUpdateRequestMarker extends DetectedMarkerBase {
  type: 'char_update_request';
  attributes: {
    target: string; // 必填：角色 ID
    /** 交付关联标识（同一交付的奖励/扣款绑定，CTX-01） */
    deliveryId?: string;
    /** 可选结构化金钱变化量（供交付结算核验，CTX-01） */
    money?: string;
    moneyDelta?: string;
    /** 可选结构化命运点变化量（供交付结算核验，CTX-01） */
    fp?: string;
    fpDelta?: string;
  };
  bodyText: string;
}

/**
 * <item_update_request> 标记 — request_dispatcher 检测到已存在物品变更时输出。
 * 由 Stage 3 vars_update 读取处理。
 */
export interface ItemUpdateRequestMarker extends DetectedMarkerBase {
  type: 'item_update_request';
  attributes: {
    target: string; // 物品名
    operation: string; // add | consume | transfer | modify | equip | unequip
    quantity?: string;
    owner?: string;
    /** 可选接收方角色名（operation="transfer" 时用于严格核验接收方，CTX-01） */
    to?: string;
    recipient?: string;
    /** 交付关联标识（同一交付的增减/转移绑定，CTX-01） */
    deliveryId?: string;
  };
  bodyText: string;
}

/**
 * <quest_update_request> 标记 — request_dispatcher 检测到任务变更时输出。
 * 由 Stage 3 vars_update 转为 quests.upsert / remove，并可经 deliveryId 与交付结算关联。
 */
export interface QuestUpdateRequestMarker {
  type: 'quest_update_request';
  rawContent: string;
  position: number;
  attributes: {
    operation: string; // upsert | remove
    name?: string;
    /** 可选结构化目标状态（如 已完成 / 进行中 / 已失败，CTX-01） */
    status?: string;
    deliveryId?: string;
  };
  bodyText: string;
}

/**
 * <craft_gen_request> 标记 — request_dispatcher 检测到制作场景时输出。
 * 触发 craft_gen → item_gen 链。与旧 <craft_request> 语义相同，统一后缀。
 */
export interface CraftGenRequestMarker extends DetectedMarkerBase {
  type: 'craft_gen_request';
  attributes: {
    characterId?: string;
    industry?: string;
    productName?: string;
    targetQuality?: string;
  };
  bodyText: string;
}

/** 扫描文本后的标记检测结果 */
export interface MarkerScanResult {
  /** 检测到的所有标记，按 position 升序排列 */
  markers: DetectedMarker[];
  /** 剥离所有标记块后的纯文本 (非标记 XML 标签保留) */
  cleanText: string;
}

// ========== SubAgent 输出类型 ==========

/** Craft Agent (craft_gen) 的输出 — 制作创意效果 + 叙事注入 */
/** @deprecated 请使用 CraftGenOutput（定义在下方或 craft-gen-chain.ts） */
export interface CraftAgentOutput {
  /** 难度判定 */
  difficultyJudgment: {
    /** DC 修正值 (叠加到基础 DC) */
    dcModifier: number;
    /** 判定理由 */
    reasoning: string;
  };
  /** 创意效果词条列表 (AI 生成) */
  creativeEffects: Array<{
    /** 词条名称 */
    name: string;
    /** 词条自然语言描述 */
    description: string;
    /** 词条类型 */
    type: '增益' | '减益' | '特殊';
    /** 🆕 结构化数值效果: 效果名 → 数值 (如 {"atk": 5, "def": -3}) */
    effects?: Record<string, number>;
    /** 🆕 持续回合数 (null=永久) */
    duration?: number | null;
    /** 🆕 持续时长单位 */
    durationUnit?: '回合' | '分钟' | '小时';
    /** 🆕 是否可叠加层数 */
    stackable?: boolean;
    /** 🆕 最大层数 */
    maxStacks?: number;
    /** 🆕 伤害类型 (如 "物理"/"能量"/"精神"/"真实"/"毒") */
    damageType?: string;
    /** 🆕 施加状态效果的名称引用 */
    appliesStatus?: string;
  }>;
  /** 效果声明列表 (可被 effect-parser 解析) */
  effectDeclarations: string[];
  /** 注入回正文的制作叙事片段 */
  narrativeFlavor: string;
  /** 传递给 $craft API 的工具调用参数 */
  craftToolCall: {
    industry: string;
    productName: string;
    targetQuality: string;
    quantity: number;
    materials: string[];
    /** 🆕 用户对该制品的期望需求 / 特殊效果要求 */
    expects?: string;
  };
}

/**
 * craft_gen 解析后的结构化输出（与 craft-gen-chain.ts 中的定义保持一致）
 * 这是制作系统的真实输出类型，用于 CraftSystemEvent.details
 */
export interface CraftGenOutput {
  success: boolean;
  productName: string;
  quality: QualityLevel;
  rating: CraftRating;
  checkSummary: string;
  perfectionBonus?: string;
  itemRequests: ItemRequest[];
  narrative: string;
  craftParams: {
    industry: CraftIndustry;
    targetQuality: QualityLevel;
    stage: string;
    quantity: number;
    materials: string;
    expGained: number;
    fpGained: number;
  };
}

/**
 * craft_gen 的 <request> 子元素 — 派发给 item_gen 的制品需求
 */
export interface ItemRequest {
  type: 'equipment' | 'inventory';
  slot?: string; // equipment: 武器/头部/身体/腿部/脚部/首饰/戒指/项链
  quality: string;
  description: string; // 纯自然语言，不含数值
}

/** Char Gen Agent (char_gen) 的输出 — 新 NPC 完整数据 (对齐世界书 #865613) */
export interface CharGenOutput {
  name: string;
  race: string;
  /** 性别 ('男'|'女'|'无性'|'双性'|'其他') */
  gender: string;
  /** 阵营/所属势力 */
  faction?: string;
  tier: number;
  level: number;
  /** 五维属性 (范围由 tier 决定) */
  attributes: {
    str: number;
    dex: number;
    con: number;
    int: number;
    spi: number;
  };
  /** 身份标签 */
  identity: string[];
  /** 职业标签 */
  occupation: string[];
  /** 角色背景故事 (80-150 tokens) */
  background: string;
  /** 外貌描述 — 裸体 (100-200 tokens，含私密部位) */
  appearance: string;
  /** 衣物装饰 (80-150 tokens，全身从头到脚) */
  clothing: string;
  /** 性格描述 (40-80 tokens，含性格编码) */
  personality: string;
  /** 喜爱/偏好 (20-50 tokens) */
  likes: string;
  /** 🆕 心里话（40-80 tokens，角色内心独白/当前真实想法） */
  thoughts?: string;
  /** 年龄线索（周岁）；原样透传，落库时由 `ensureCharacterAge` 校验，缺失/无效走兜底 */
  age?: unknown;
  /** 生日线索（`3月15日` / `03-15` / `{month,day}`）；同上 */
  birthday?: unknown;
  /** 登神长阶 (Lv.13+ 可用) */
  ascension: {
    enabled: boolean;
    /** 登神路径描述 */
    path: string;
    description: string;
    /** 要素 (Lv.13-16, 1-3个) — 使用 ElementDetail 统一类型 */
    elements: Array<Pick<ElementDetail, 'name' | 'description' | 'effects' | 'effectDescriptions'>>;
    /** 权能 (Lv.17-20, 1个) — 使用 AuthorityDetail 统一类型 */
    authorities: Array<
      Pick<
        AuthorityDetail,
        'name' | 'description' | 'effects' | 'costDescription' | 'effectDescriptions'
      >
    >;
    /** 法则 (Lv.21-24, 1-2个) */
    laws: Array<{
      name: string;
      description: string;
      passiveEffects: string[];
      activeEffects: string[];
      costDescription: string;
    }>;
    /** 神位 (Lv.25) */
    deityPosition: string;
    /** 神国 (Lv.25 巅峰) */
    divineKingdom: { name: string; description: string };
  };
  /** 🆕 char_gen 自身生成的技能 (供异步 item_gen 参考，也直接写入角色) */
  skills: Array<{
    name: string;
    description: string;
    type: 'active' | 'passive';
    cost?: { type: 'HP' | 'MP' | 'SP'; amount: number };
    cooldown?: number;
    effects?: Record<string, string>;
    /** 🆕 2026-09-11: 技能品质（对齐 ItemGenOutput.skills.quality） */
    quality?: string;
    /** 🆕 skillPower 链路修复 (2026-08-04): 主体技能威力（同 ItemGenOutput.skills.skillPower） */
    skillPower?: number;
    relevantAttribute?: 'str' | 'dex' | 'con' | 'int' | 'spi';
    damageType?: DamageType;
    /** 🆕 entity_gen (2026-10-02): 协议文本（条目原样内文） */
    protocolText?: string;
    /** 🆕 entity_gen (2026-10-02): 标签原文集合 */
    tags?: string[];
  }>;
  /** 🆕 char_gen 自身生成的装备 */
  equipment: Array<{
    slot: string;
    name: string;
    description: string;
    stats: Record<string, number>;
    durability?: number;
    quality?: string;
    effects?: Record<string, string>;
    /** 🆕 entity_gen (2026-10-02): 协议文本（条目原样内文） */
    protocolText?: string;
    /** 🆕 entity_gen (2026-10-02): 标签原文集合 */
    tags?: string[];
  }>;
  /** 🆕 char_gen 自身生成的背包物品 */
  inventory: Array<{
    name: string;
    description: string;
    quantity: number;
    type: string;
    rarity?: string;
    /** 🆕 Q-13: 词条效果。此前只由 `(inv as any)` 读，类型上是隐形的 */
    effects?: Record<string, string>;
    /** 🆕 entity_gen (2026-10-02): 协议文本（条目原样内文） */
    protocolText?: string;
    /** 🆕 entity_gen (2026-10-02): 标签原文集合 */
    tags?: string[];
  }>;
  /** 🆕 真机 fix(2026-07-18): char_gen 原始 XML 输出，供 item_gen 提取 <item_requests>/<skill_requests>/<equipment_requests> */
  rawXml?: string;
}

/** Item Gen Agent (item_gen) 的输出 — 角色装备/技能/道具 (对齐世界书 #261442 + #265160) */
export interface ItemGenOutput {
  /** 技能列表 */
  skills: Array<{
    name: string;
    description: string;
    type: 'active' | 'passive';
    /** 消耗 (可选) */
    cost?: {
      type: 'HP' | 'MP' | 'SP';
      amount: number;
    };
    /** 冷却回合数 (可选) */
    cooldown?: number;
    /** 🆕 2026-09-11: 技能品质（来自 `<skill quality="...">`，对齐 `<equip quality>`） */
    quality?: string;
    /** 🆕 Phase 8.5: 词条效果 <effect name="...">...</effect> */
    effects?: Record<string, string>;
    /** 🆕 skillPower 链路修复 (2026-08-04): 主体技能威力（item_gen `<skill power="...">`）。
     *  战斗 v3 的 ability.skillPower 消费，进 calcInitialDamage 公式。被动/辅助可 undefined。 */
    skillPower?: number;
    /** 🆕 skillPower 链路修复: 关联属性（法术=int、物理=str、敏捷=dex） */
    relevantAttribute?: 'str' | 'dex' | 'con' | 'int' | 'spi';
    /** 🆕 skillPower 链路修复: 主体威力伤害类型 */
    damageType?: DamageType;
    /** 🆕 重铸 (2026-08-24): 声明「把 replace 指定的已知条目替换成本条目」（item_gen `<skill replace="...">`） */
    replace?: string;
    /** 🆕 entity_gen (2026-10-02): 协议文本（条目 XML 原样内文，零丢失） */
    protocolText?: string;
    /** 🆕 entity_gen (2026-10-02): 标签原文集合（`<tag>` + `[...]`） */
    tags?: string[];
  }>;
  /** 装备列表 */
  equipment: Array<{
    /** 装备槽位 */
    slot: string;
    name: string;
    description: string;
    /** 属性加成 */
    stats: Record<string, number>;
    /** 耐久度 (可选) */
    durability?: number;
    /** 品质 (可选) */
    quality?: string;
    /** 🆕 真机 fix(2026-07-18): 词条效果 <effect name="...">...</effect> */
    effects?: Record<string, string>;
    /** 🆕 重铸 (2026-08-24): 声明「把 replace 指定的已知条目替换成本条目」（item_gen `<equip replace="...">`） */
    replace?: string;
    /** 🆕 entity_gen (2026-10-02): 协议文本（条目 XML 原样内文，零丢失） */
    protocolText?: string;
    /** 🆕 entity_gen (2026-10-02): 标签原文集合（`<tag>` + `[...]`） */
    tags?: string[];
  }>;
  /** 背包物品列表 */
  inventory: Array<{
    name: string;
    description: string;
    quantity: number;
    type: string;
    /** 稀有度 (可选) */
    rarity?: string;
    /** 🆕 真机 fix(2026-07-18): 词条效果 <effect name="...">...</effect> */
    effects?: Record<string, string>;
    /** 🆕 重铸 (2026-08-24): 声明「把 replace 指定的已知条目替换成本条目」（item_gen `<item replace="...">`） */
    replace?: string;
    /** 🆕 entity_gen (2026-10-02): 协议文本（条目 XML 原样内文，零丢失） */
    protocolText?: string;
    /** 🆕 entity_gen (2026-10-02): 标签原文集合（`<tag>` + `[...]`） */
    tags?: string[];
  }>;
  /** 🆕 Phase 9: 登神要素 (含 effectDescriptions) */
  elements?: Array<Pick<ElementDetail, 'name' | 'description' | 'effects' | 'effectDescriptions'>>;
  /** 🆕 Phase 9: 权能 (含 effectDescriptions) */
  authorities?: Array<
    Pick<
      AuthorityDetail,
      'name' | 'description' | 'effects' | 'costDescription' | 'effectDescriptions'
    >
  >;
}

/** 状态效果产出（entity_gen `<status>` 子元素）—— 与落库 StatusEffect 形状对齐 */
export interface EntityStatusOutput {
  /** 归属角色名（按名寻址，铁律1） */
  owner: string;
  name: string;
  category: '增益' | '减益' | '特殊';
  description: string;
  stacks: number;
  maxStacks: number;
  remainingTime: number;
  timeUnit: '回合' | '分钟' | '小时';
  effects?: Record<string, string>;
  effectDescriptions?: Record<string, string>;
  /** 🆕 entity_gen: 协议文本（原样内文） */
  protocolText?: string;
  /** 🆕 entity_gen: 标签原文集合 */
  tags?: string[];
}

/**
 * entity_gen 的统一输出（`<entity_result>` 解析结果）。
 *
 * 按需分块：character 与 skills/equipment/inventory/statuses/ascension 各自可选。
 * `character` 存在时，其自带的技能/装备/道具/登神内嵌在 CharGenOutput 里（一次调用产全）。
 * 独立生成（skill/equipment/item/status/ascension）时只有对应块非空。
 */
export interface EntityGenOutput {
  /** 角色块（`<character>`）—— 完整角色数据 */
  character?: CharGenOutput;
  /** 顶层技能块（独立生成） */
  skills: ItemGenOutput['skills'];
  /** 顶层装备块（独立生成） */
  equipment: ItemGenOutput['equipment'];
  /** 顶层背包块（独立生成） */
  inventory: ItemGenOutput['inventory'];
  /** 状态块（独立生成 / 角色内嵌；缺省 = 无） */
  statuses?: EntityStatusOutput[];
  /** 顶层登神块（独立生成；要素/权能的 effectDescriptions 走 elements/authorities） */
  ascension?: CharGenOutput['ascension'];
  elements?: ItemGenOutput['elements'];
  authorities?: ItemGenOutput['authorities'];
}

/** Char Gen 链的最终结果 — char_gen → item_gen → 完整 CharacterState + Patches */
export interface CharGenChainResult {
  /** 组装后的完整角色状态 */
  character: CharacterState;
  /** 需要提交的状态补丁 */
  patches: StatePatch[];
  /** 叙事摘要 (供 vars_update 注入上下文) */
  narrativeSummary: string;
}

/** Combat Summary Agent 的输出 — 战斗结束后回注正文的摘要 */
export interface CombatSummaryResult {
  /** 战斗叙事摘要 (注入回正文上下文) */
  narrativeSummary: string;
  /** 战斗产生的状态补丁 (批量写入) */
  patches: StatePatch[];
  /** 总经验值 */
  totalExp: number;
  /** 总命运点数 */
  totalFp: number;
  /** 战利品列表 */
  loot: Array<{
    name: string;
    description: string;
    quantity: number;
    quality?: string;
  }>;
  /** 战斗回合数 */
  rounds: number;
  /** 胜负结果 */
  outcome: 'ally_win' | 'enemy_win' | 'draw' | 'fled';
}

// ========== ChatFlow 系统事件类型 (Phase 7e) ==========

/** 系统事件联合类型 — 前端根据 type 渲染不同卡片 */
export type SystemEvent =
  | CraftSystemEvent
  | CharGenSystemEvent
  | ItemGenSystemEvent
  | CombatSystemEvent
  | CharacterUpdateEvent
  | ItemUpdateEvent
  | QuestUpdateEvent
  | PluginNoteSystemEvent;

export interface CraftSystemEvent {
  type: 'craft';
  productName: string;
  quality: QualityLevel;
  rating: CraftRating;
  narrative: string;
  details: CraftGenOutput;
}

export interface CharGenSystemEvent {
  type: 'char_gen';
  characterName: string;
  race: string;
  tier: number;
  narrative: string;
  details: CharGenOutput;
}

export interface ItemGenSystemEvent {
  type: 'item_gen';
  itemName: string;
  quality: QualityLevel;
  itemType: string;
  narrative: string;
  details: ItemGenOutput;
}

export interface CombatSystemEvent {
  type: 'combat';
  outcome: 'ally_win' | 'enemy_win' | 'draw' | 'fled';
  narrative: string;
  details: CombatSummaryResult;
}

export interface CharacterUpdateEvent {
  type: 'character_update';
  characterName: string;
  narrative: string;
}

export interface ItemUpdateEvent {
  type: 'item_update';
  itemName: string;
  operation: string;
  narrative: string;
}

export interface QuestUpdateEvent {
  type: 'quest_update';
  questName: string;
  status: string;
  narrative: string;
}

/**
 * 插件给玩家看的通知条（`host.ai.note(text, { visible: true })`，插件设计 §5.8）。
 *
 * 🔴 `text` / `pluginName` 是第三方插件写的不可信文本：UI 一律按纯文本渲染（插值，不走 v-html）。
 * `narrative` 与其他变体同义（系统消息的 `content`），由宿主拼成「插件名：正文」。
 */
export interface PluginNoteSystemEvent {
  type: 'plugin_note';
  pluginId: string;
  pluginName: string;
  text: string;
  narrative: string;
}

// ========== Geography Types (Phase G) ==========

export interface LocationNode {
  id: string;
  name: string;
  type: 'continent' | 'region' | 'city' | 'area' | 'point';
  parentId: string | null;
  tier: number;
  description: string;
  neighbors: LocationEdge[];
}

export interface LocationEdge {
  targetId: string;
  terrain: TerrainType;
  distance: number;
  fromDirection?: string;
  toDirection?: string;
}

export type TerrainType =
  | '平原'
  | '河流'
  | '沼泽'
  | '森林'
  | '山地'
  | '沙漠'
  | '海洋'
  | '冻原'
  | '冰原'
  | '湿地'
  | '城市'
  | '飞艇';

// 🪦 `TravelResult`（旧语义图的旅行产物，声明至今零使用）已随地图系统 v1 退役（设计 §6.2）：
//    寻路的唯一产物形状是 `types-map.ts` 的 `MapRoute`（tilePath / days / crossings），
//    **不双轨** —— 两个都在的话，下一个人会照着没人调用的那个写实现。
//    旧字段里的 `travelTime` 四档（步行/骑乘/马车/传送）与 `dangerLevel` 刻意没有搬过去：
//    v1 的代价模型只有一个标量（§1 非目标），危险度是内容侧的事（`impassable` 标在包数据里）。

// ═══════════════════════════════════════════════════════════
// Phase 7e — Map System Types
// ═══════════════════════════════════════════════════════════

/** 地图标记图标 — Font Awesome class names */
export type MapMarkerIcon =
  | 'fa-solid fa-location-dot'
  | 'fa-solid fa-star'
  | 'fa-solid fa-flag'
  | 'fa-solid fa-landmark'
  | 'fa-solid fa-skull-crossbones'
  | 'fa-solid fa-city'
  | 'fa-solid fa-mountain'
  | 'fa-solid fa-tree'
  | 'fa-solid fa-water'
  | 'fa-solid fa-campground';

/** 地图标记 — 对齐原版 map-markers.d.ts */
export interface MapMarker {
  id: string;
  name: string;
  group?: string;
  description?: string;
  imageUrls?: string[];
  icon?: MapMarkerIcon;
  color?: string;
  /** OSD 归一化坐标 (0-1)，原点左上角 */
  position: { nx: number; ny: number };
}

// ═══════════════════════════════════════════════════════════
// Audio System — 音频子系统 (Dexie v11)
// 设计: docs/planning/2026-07-26-audio-system-design.md §2
// ═══════════════════════════════════════════════════════════

/** Where the audio bytes come from. 'url' was cut from v1 — re-adding it is purely additive. */
export type AudioSourceKind = 'blob' | 'builtin' | 'file';

/** What the track is for. Drives decode policy; the size guard (§4.4) is the rail when it's wrong. */
export type AudioTrackKind = 'music' | 'sfx';

/** Track metadata — cheap to list, holds no audio bytes (§3.2) */
export interface AudioTrack {
  id: string;
  name: string;
  kind: AudioTrackKind;
  source: AudioSourceKind;
  url?: string; // source='builtin': the manifest path
  mimeType?: string;
  size?: number; // compressed bytes
  duration?: number; // seconds, backfilled after first load
  tags: string[]; // scene tags — the AI hook's only addressing scheme (§8)
  builtin?: boolean; // cannot be deleted, only hidden
  /** source='file': filename within the library folder. The folder handle is stored separately. */
  relativePath?: string;
  /** source='file': the file was gone at last scan. Row is kept so tags/playlist slots survive. */
  missing?: boolean;
  /**
   * sha-256 of the bytes, written by the unified zip importer (D12 / §4.4).
   *
   * **Non-indexed property — needs no Dexie version bump.** Only new writes carry it;
   * rows without it fall through to `uniqueAudioName` exactly as before, and existing
   * tracks are never rewritten. Absent whenever `crypto.subtle` was unavailable
   * (insecure context), in which case dedupe is skipped rather than approximated.
   */
  hash?: string;
  /**
   * Attribution carried by an import pack's `manifest.json` (D10 / §5.2), and the
   * only place it can survive — a filename cannot express it.
   *
   * **Non-indexed properties — no Dexie version bump**, same as `hash` above: only new
   * writes carry them, rows without them behave exactly as before, and existing tracks
   * are never rewritten. Absent when the pack shipped no manifest entry for the file.
   *
   * The built-in library already models this per track in `public/audio/manifest.json`
   * (`credit: "Aoo"` / `license: "PLACEHOLDER-PENDING-REVIEW"`); before these columns
   * existed those values reached no Dexie row at all, so attribution died at the
   * loader. Retrofitting it onto a shipped library is materially harder than carrying
   * it from the start (§12).
   */
  credit?: string;
  license?: string;
  createdAt: number;
  updatedAt: number;
}

/** Audio bytes, stored apart from metadata and read only at play time */
export interface AudioBlobRecord {
  id: string; // === AudioTrack.id
  blob: Blob;
}

/**
 * Persisted File System Access handle for the user's music library folder.
 * Handles are structured-cloneable, so IndexedDB stores them directly —
 * they cannot go in localStorage; they are not JSON.
 */
export interface AudioHandleRecord {
  id: string; // 'library-root' — one row today
  handle: FileSystemDirectoryHandle;
  addedAt: number;
}

/** Playlists are a sequencer concept — music tracks only (§4.3) */
export interface AudioPlaylist {
  id: string;
  name: string;
  trackIds: string[]; // ordered; dangling ids pruned on track delete
  createdAt: number;
  updatedAt: number;
}

export type AudioRepeatMode = 'off' | 'all' | 'one';

/**
 * Discrete playback state. Deliberately excludes position — that is a getter
 * sampled on demand, never broadcast (§6.3).
 */
export interface AudioPlaybackState {
  music: {
    status: 'idle' | 'playing' | 'paused';
    trackId: string | null;
    playlistId: string | null;
    index: number;
    durationSec: number;
    volume: number; // 0..1, channel gain
    muted: boolean;
    repeat: AudioRepeatMode;
    shuffle: boolean;
  };
  sfx: {
    volume: number;
    muted: boolean;
    liveVoices: number;
  };
  masterVolume: number;
  masterMuted: boolean;
  /** AudioContext resumed by a user gesture yet (§7) */
  unlocked: boolean;
}

// ═══════════════════════════════════════════════════════════
// Asset System — 素材子系统 (Dexie v13)
// 设计: docs/planning/2026-07-29-asset-management-system-design.md §2 / §4.1
// ═══════════════════════════════════════════════════════════

/**
 * 素材类型（D4）。三者都可导入，v1 **一个都不渲染** —— v1 只交付管理系统，
 * 类型先立好，今天打包的素材包才能活到 v2。
 *
 * 为什么住在 types.ts 而不是 field-enums.ts: field-enums.ts 只收 **AI 提名**
 * 的游戏数据枚举（每个都配一个 normalize*()，铁律5 治的是模型输出漂移）。
 * AssetType 由用户在 UI 控件里选，模型永不提名它 —— 与 AudioSourceKind /
 * AudioTrackKind 同级，照音频先例走。
 */
export type AssetType = '头像' | '立绘' | '立绘bg';

/**
 * 素材大类。v1 只有 'character' —— 头像/立绘/立绘bg 都是角色美术。
 * 别名保留是因为 背景/全景/CG/misc 迟早要来；那时这里加联合成员即可。
 *
 * **永不落库**（§4.1）: 由 type 经 `categoryForType()` 派生，
 * 存一份就是第二个真相来源，违反铁律4（每类数据唯一真源）。
 */
export type AssetCategory = 'character';

/**
 * AssetType 的运行时清单 —— 文件名解析要拿它做**整段相等**比对
 * （见 asset-types.ts 的 isAssetTypeToken）。顺序即 UI 展示顺序。
 */
export const ASSET_TYPES: readonly AssetType[] = ['头像', '立绘', '立绘bg'];

/**
 * 一张素材在它的显示框里怎么摆 —— 焦点 + 缩放，**不改字节**。
 *
 * 为什么存在: 右栏那种「顶对齐的大画像」拿到的框比图窄得多，`object-fit: cover`
 * 只会按框中心裁，于是一张全身立绘被裁成腰腹。裁剪编辑器（另做真裁）解决的是
 * 「我要从这张源图切出头像和立绘」，而 framing 解决的是**同一张图在不同框里怎么摆**
 * —— 后者必须可逆、可反复调，所以只能是元数据，绝不能烘进字节。
 *
 * 三个字段刻意都是**与框尺寸无关的百分比/倍数**，而不是像素偏移: 框会随主题、
 * 缩放、窗口宽度变，存像素的话换个主题就全偏了。渲染侧的对应写法是
 * `object-position: x% y%` + `transform: scale()`（或等价的 background-size/position）。
 *
 * **单位与端点是契约的一部分**，别改口径:
 * - `x` / `y` 是 CSS `object-position` 的百分比语义 —— 0% 表示"图的左/上边贴框的左/上边"，
 *   100% 表示右/下边贴齐。所以 `y: 0` 就是**顶对齐**（脸在上方的画像最常要的那个）。
 * - `scale` 的 1 表示"恰好 cover"，即图刚好铺满框、没有多余部分可平移。
 *   小于 1 会在框里露出空白，所以下限就是 1；上限 3 是「放大到能只取一张脸」够用、
 *   同时不至于让一张 512px 的图糊成马赛克的经验值。
 *
 * ⚠️ 落库但**不建索引**（Dexie v13 的 `assetMeta` 索引串不含它）。Dexie 的
 * `stores()` 只声明索引，不声明列 —— 非索引字段随对象整体存取，**加它不需要升版**。
 * 反过来说也别指望能按 framing 查询，也不该有人这么查。
 *
 * 归一化: 任何来路不明的 framing（存量行没有、手改过的库、旧版写的越界值）
 * 一律先过 `clampAssetFraming()`（asset-types.ts）再交给渲染 —— 渲染层永远
 * 不该收到 NaN，一个 NaN 会让整条 CSS 声明失效，表现成"这张图偶尔没对齐"。
 */
export interface AssetFraming {
  /** 水平焦点 0-100(%)，50 = 居中 */
  x: number;
  /** 垂直焦点 0-100(%)，0 = 顶对齐 */
  y: number;
  /** 缩放倍数，1 = 恰好 cover；有效范围 [1, 3] */
  scale: number;
}

/**
 * 没调过的那张图该怎么摆 —— **顶对齐、水平居中、不放大**。
 *
 * 为什么默认 `y: 0` 而不是 50: 这三个类型全是角色美术，脸在上方。居中裁一张
 * 全身立绘得到的是腰，顶对齐得到的是脸 —— 后者在"用户还没调过"这个最常见的
 * 状态下明显更对。
 *
 * `Object.freeze` 不是洁癖: 这是个**被到处引用的共享默认值**，谁写一句
 * `row.framing = DEFAULT_ASSET_FRAMING` 再拖一下滑块，全库的默认值就一起变了。
 */
export const DEFAULT_ASSET_FRAMING: AssetFraming = Object.freeze({ x: 50, y: 0, scale: 1 });

/**
 * 素材元数据 —— 列表用，不含字节（字节在 assetBlobs 表，理由同音频 §3.2）。
 */
export interface AssetMetaRecord {
  id: string;
  /** 原始字符串，用 `===` 匹配角色名，**不做任何归一化**（D2） */
  name: string;
  type: AssetType;
  /** 情绪/表情，以及碰撞时自动分配的编号（D11） */
  variant?: string;
  /** 小写，不含点 */
  ext: string;
  mime: string;
  /** 未压缩前的字节数 */
  bytes: number;
  /** sha-256；`crypto.subtle` 不可用时缺省，此时退化到编号路径（§4.4） */
  hash?: string;
  /** 素材作者署名 —— 文件名带不了，只能由 manifest.json 补（D10） */
  credit?: string;
  license?: string;
  /**
   * 这张图在显示框里怎么摆（{@link AssetFraming}）。
   *
   * **可选，且缺省就是"没调过"** —— 不是"数据缺失"。存量行、导入进来的新行都没有它，
   * 读方一律 `clampAssetFraming(row.framing)` 拿到 {@link DEFAULT_ASSET_FRAMING}。
   * 非索引字段，加它**不需要 Dexie 升版**（见 AssetFraming 的说明）。
   *
   * ⚠️ **不进 zip 往返**: 文件名承载不了它，manifest 又只准补 tags/credit/license（D10）。
   * 所以导出再导入之后 framing 会回到默认 —— 这是刻意的取舍，不是漏做:
   * 它是"这台机器上这个框里怎么摆"的本地偏好，不是素材本身的属性。
   */
  framing?: AssetFraming;
  /**
   * 来源标记：远程目录同步产物（远程素材 v1）。
   *
   * **有它 = 这一行的字节是从 `url` 下下来的**，`syncedAt` 是那次下载完成的时刻。
   * 用户自己导入的行没有这个字段，两者从此可区分 —— 镜像同步只重下带戳的行，
   * 绝不碰用户手动导入的同名图。
   *
   * ⚠️ 落库但**不建索引**（Dexie 的 `stores()` 只声明索引，非索引字段随对象整体存取），
   * 所以加它**不需要升版**，与 {@link AssetFraming} 同一条先例。反过来也别指望能按
   * `remote.url` 查询。
   */
  remote?: { url: string; syncedAt: number };
  createdAt: number;
  updatedAt: number;
}

/**
 * 素材字节 —— 与元数据分表存储（§4.1），照 AudioBlobRecord 先例。
 * 分表的意义: `assetMeta.toArray()` 列全库时永不反序列化任何字节。
 * **存 Blob，永不 base64**（§4.2: base64 +33% 不可回收，且主线程反序列化）。
 */
export interface AssetBlobRecord {
  id: string; // === AssetMetaRecord.id
  blob: Blob;
}
