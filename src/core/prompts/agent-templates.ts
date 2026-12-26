/**
 * Agent Prompt 模板系统 — Phase 10 简化版
 *
 * Phase 10 变更:
 * - fixedSystem + fixedExamples 缩减为最小存根（约一行中文描述）
 * - variableContext + variableInstruction 返回空字符串
 * - 完整提示词存放位置:
 *   - Story Agent: agent-config.json 的 preset → assemblePresetContent()
 *   - 其他 Agent: agent-config.json 的 systemPrompt 字段
 *   - 未来: placeholder-registry 的 {{PLACEHOLDER}} 模板
 *
 * 使用方式:
 *   const tpl = getAgentTemplate(agentId);
 *   const messages = buildAgentMessages(agentId, ctx, configs, worldBooks, presets);
 */

import { filterNsfwMessages, nsfwEnabled } from '../content/nsfw-filter';
import { isProtectedContentInstalled } from '../content/pack-runtime';
import {
  isProtectedFixedLoreKey,
  shouldRedactProtectedDebugExports,
} from '../content/pack-policy-runtime';
import type {
  AgentPromptTemplate,
  AgentContext,
  AgentConfig,
  AgentPreset,
  WorldBook,
  WorldBookEntry,
} from '../types/types';
import { DIRECT_STYLE } from './direct-prompt';
import type { GameTime } from '../time/time-system';
import { CHARACTER_UPDATE_PROTOCOL, buildCharacterContext } from '../character/character-chronicle';
import { MONTH_NAMES, toGameDay, fromEpochMinutes } from '../time/time-system';
import {
  buildPlotThreadSnapshot,
  plotThreadRevealLabel,
  plotThreadStatusLabel,
} from '../plot/plot-threads';
import {
  getEntriesForAgent,
  loreRecentText,
  filterActiveEntries,
  prerenderWorldBookEntries,
} from '../content/worldbook-loader';
import { isLoreEntryVisibleTo, loreEntryKey } from '../content/lore-routing';
import { buildLoreDefinitions } from '../content/lore-definitions';
import {
  filterEntityLoreForRequest,
  inferEntityLoreFilterRequestFromLocalParams,
  isProtectedOrWorkshopBook,
  isProtectedOrWorkshopEntry,
  type EntityLoreFilterRequest,
  type EntityLoreFilterResult,
} from '../content/entity-lore-filter';
import { getPreset, assemblePresetContent } from './preset-loader';
import { resolveTemplateWithGlobals } from './template-resolver';
import type { EjsCapabilityInput } from '../ejs/ejs-capabilities';
import { DANGEROUS_PATH_SEGMENTS } from '../variables/var-resolver';
import { getDefaultTemplate, PLACEHOLDER_REGISTRY } from './placeholder-registry';
// 地图 v1（§5 接线表）：`$map` 与 uid 446 的 `runtime_geo_compact_data` 都在装配期算。
// 三个模块全是纯函数叶 / 无 I/O 注入缝 —— 本文件仍然不碰 Dexie。
import { getMapPack } from '../map/map-runtime';
import { buildMapSnapshot, buildRuntimeGeoData } from '../map/map-context';
import { getLocationNodes } from '../map/location-db';
import { isEngineLogEnabled, logEngine } from '../runtime/engine-logger';

// ========== 通用工具 ==========

/**
 * Phase 8.6: 各 Agent 历史注入（最近几轮 user+ai 对）的默认值。
 * 由 buildAgentMessages 调用 formatHistory 时，优先读 ctx.agentConfig.historyLayers；
 * AgentConfig 未设该字段则回退到这里。层数 N → 注入最近 N*2 条消息（user/ai 一对）。
 */
export function defaultHistoryLayers(agentId: string): number {
  switch (agentId) {
    case 'direct_main':
    case 'story':
      return 6; // 正文 AI, 主上下文, 注入较多轮
    case 'memory_summary':
      return 4; // 记忆总结需看连续剧情
    case 'plot_post_check':
      return 4; // 剧情/世界线需连续上下文
    case 'plot_outline':
      return 3;
    case 'memory_recall':
      return 3;
    // 后置抽取型: 原本不看历史, 8.6 默认给 1 轮上轮辅助上文, 可配 0 关闭
    case 'request_dispatcher':
    case 'vars_update':
    case 'entity_gen':
    case 'craft_gen':
      return 1;
    default:
      return 2;
  }
}

/**
 * Phase 8.6: 各 Agent 每条历史正文截断字数的默认值。
 * 长正文 agent (story/memory_summary) 给较大值, 后置抽取型给中等值。
 */
export function defaultHistorySlice(agentId: string): number {
  switch (agentId) {
    case 'story':
    case 'memory_summary':
      return 1500;
    case 'plot_post_check':
    case 'plot_outline':
    case 'memory_recall':
      return 1000;
    // 后置型历史是辅助上文, 不必太长
    case 'request_dispatcher':
    case 'vars_update':
    case 'entity_gen':
    case 'craft_gen':
      return 800;
    default:
      return 800;
  }
}

// ========== 工坊 Phase 2 / ADR-30: EJS 求值 pass 上下文 ==========

/**
 * 深拷贝（纯数据面）：数组/Date/纯对象递归，其余（函数、类实例）原样返回；危险键剔除。
 * 语义对齐 `ejs-runtime.ts` 的同名私有函数（那边不导出，此处不跨模块耦合，各留一份十行实现）。
 * 危险键集来自 `var-resolver`（全仓唯一定义）。
 */
function deepCloneVars<T>(value: T): T {
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map((v) => deepCloneVars(v)) as unknown as T;
  if (value instanceof Date) return new Date(value.getTime()) as unknown as T;
  const proto = Object.getPrototypeOf(value) as object | null;
  if (proto !== Object.prototype && proto !== null) return value;
  const out: Record<string, any> = {};
  for (const k of Object.keys(value as Record<string, any>)) {
    if (DANGEROUS_PATH_SEGMENTS.has(k)) continue;
    out[k] = deepCloneVars((value as Record<string, any>)[k]);
  }
  return out as unknown as T;
}

/**
 * `matchChatMessages()` 的检索面：该 Agent 历史窗口内的消息正文拼接串。
 *
 * 窗口口径**复用历史注入口径**（`config.historyLayers` → `defaultHistoryLayers(agentId)`，
 * 层数 N → 最近 N*2 条），与提示里实际能看到的历史一致（设计 §4 降级：上游可查全聊天记录，我们查注入窗口）。
 * 刻意**不套 `historySlice` 截断**——那是给 AI 看的省字数手段，用来做子串/正则命中会误判「没提到」。
 */
export function buildEjsHistoryText(
  agentId: string,
  ctx: AgentContext,
  config?: AgentConfig,
): string {
  const layers =
    config?.historyLayers ?? ctx.agentConfig?.historyLayers ?? defaultHistoryLayers(agentId);
  if (layers <= 0 || !ctx.history?.length) return '';
  return ctx.history
    .slice(-layers * 2)
    .map((m) => m.content ?? '')
    .join('\n');
}

/**
 * 构造本次装配 pass 的 EJS 求值上下文（设计 D4/D5/D6）。
 *
 * - `stats`：`ctx.statData` 的 **pass 级克隆**（回合级投影只建一次，克隆杜绝跨 pass 写泄漏）
 * - `vars`：`ctx.variables.sys` 的 pass 级草稿；条目按序在其上读写，后续条目立即可见
 * - 持 `ejsVarsCommit` 权且 `ctx.ejsVarsDrafts` 存在 → 把 `{ base, draft }` 登记进表。
 *   `draft` 就是返回值里那个对象引用（求值写入后调用方拿到最终态）；`base` 是另一份独立克隆。
 *   往 Map 里 set **不算 mutate 原 ctx 的既有字段**（容器由上游创建并共享）。
 */
/**
 * 世界书 `extra_setting` uid 446「长途移动与地理参考」读的那个局部变量名（地图 v1 §8.1-2）。
 *
 * 那条目是一段 `constant: true` 的 EJS 程序，`getLocalVar('runtime_geo_compact_data', …)`
 * 拿不到数据时走自己的区域级空回退 —— **引擎此前从未供过这个变量**（全仓 grep 零命中），
 * 于是它一直在空转，而空转不报错、只是 Mermaid 图里没有玩家周边。
 * 键名是**消费侧定的**，改这里等于把那条目重新打回空转，所以它单列成常量（测试钉住）。
 */
const RUNTIME_GEO_LOCAL_VAR = 'runtime_geo_compact_data';

/**
 * 当前天气标签（地图 v1 §7 / §5 接线表的两处「天气供值漂移」之一）。
 *
 * 真源是 `AgentContext.weather` —— 由 game-pipeline 按 `resolveSceneWeather` 的那条链
 * （`variables.sys.天气` → `worldFlags.天气` → `worldFlags.weather`）解析一次，
 * 状态面板 / `stats.世界.天气` / `world.天气` / `$map.weatherNow` 因此**同出一源**。
 * 这里只补一层「引擎自持」的兜底：`weather` 缺席时读 `variables.sys.天气`（真源那一格），
 * 让不经 game-pipeline 的调用方（测试 / 将来的第二个装配入口）也不至于永远拿空串。
 * 兜底刻意**不含** `worldFlags` 两格 —— 那是旧存档兼容，引擎侧上下文里根本没有那袋。
 */
function resolveContextWeather(ctx: AgentContext): string {
  const supplied = ctx.weather;
  if (typeof supplied === 'string' && supplied.trim() !== '') return supplied;
  const sys = ctx.variables?.['sys'] as Record<string, unknown> | undefined;
  const raw = sys?.['天气'];
  return typeof raw === 'string' && raw.trim() !== '' ? raw : '';
}

/**
 * 组装能力面输入（能力面 §3.3-§3.12 + 地图 v1 §5 的 `$map`）。
 *
 * 🔴 `lore` 的可见性是**安全相关**的：`getEntriesForAgent` 已经按 Phase 8 分区过滤，
 * 这里只在它的产出里查 —— EJS 绝不能成为绕过可见性模型的旁路。
 * 当 `isolateCustomBooks: true` 时（用户自定义世界书条目求值），仅暴露用户自定义书自身条目，
 * 屏蔽官方内置/受保护包书与创意工坊书条目及官方地理种子，防越权套取。
 */
function buildCapabilityInput(
  agentId: string,
  ctx: AgentContext,
  config: AgentConfig | undefined,
  configs: AgentConfig[] | undefined,
  worldBooks: WorldBook[] | undefined,
  options?: { isolateCustomBooks?: boolean },
): EjsCapabilityInput {
  const isolateCustom = options?.isolateCustomBooks === true;
  const scopedBooks = isolateCustom
    ? (worldBooks ?? []).filter((book) => !isProtectedOrWorkshopBook(book))
    : worldBooks;
  /**
   * 可见条目 + uid→书名 索引，**惰性建、建一次**。
   *
   * 为什么不在函数体里直接算：本函数是**每 Agent 每回合**都会跑的热路径，而这两样
   * 只有 `lore.get/list` 用得上 —— 真机语料里绝大多数条目一次都不调。
   * 急切构建等于给每一次提示装配平白加一遍全量条目扫描（内置书 600+ 条目）。
   */
  let loreIndex: { visible: WorldBookEntry[]; bookOf: Map<WorldBookEntry, WorldBook> } | null =
    null;
  const getLoreIndex = () => {
    if (loreIndex) return loreIndex;
    const rawVisible = scopedBooks
      ? filterActiveEntries(
          getEntriesForAgent(agentId, scopedBooks, loreRecentText(ctx), ctx.loreReadContext),
        )
      : [];
    const bookOf = new Map<WorldBookEntry, WorldBook>();
    for (const book of scopedBooks ?? []) {
      for (const e of book.entries ?? []) bookOf.set(e, book);
    }
    const visible = isolateCustom
      ? rawVisible.filter((entry) => !isProtectedOrWorkshopEntry(entry, bookOf.get(entry)))
      : rawVisible;
    loreIndex = { visible, bookOf };
    return loreIndex;
  };

  const weather = resolveContextWeather(ctx);
  const playerLocation =
    (ctx.characters ?? []).find((c) => c.type === 'player')?.location?.trim() || null;

  return {
    history: (ctx.history ?? []).map((m) => ({ role: m.role, content: m.content ?? '' })),
    characters: ctx.characters,
    affections: ctx.affections,
    gameTime: ctx.gameTime,
    quests: ctx.quests,
    focusQuest: ctx.focusQuest,
    turn: ctx.history?.length ?? 0,
    // 🔴 漂移修复（地图 v1 §5）：`ejs-capabilities.buildWorld` 一直读这一格写进 `world.天气`，
    //    而生产从来没人供值 —— 于是每一条读天气的世界书条目都在读空串，且不报错
    weather,
    /**
     * `$map` 的数据面（地图 v1 §5）。
     *
     * 不可变半边（地块 / 邻接 / 所有者）来自 `getMapPack()` 那条注入缝，可变半边来自
     * `ctx.mapFlags`（game-pipeline 经 `getMapFlags(profile)` 读出）。**空包 / 未落位时
     * 快照各格为空**，不抛不缺字段 —— 世界书 EJS 照常 `if ($map.currentTile)`。
     * 索引每次现建（`buildMapSnapshot` 的说明）：热换内容包后本回合就是新地图。
     */
    mapSnapshot: buildMapSnapshot(getMapPack(), {
      currentTileId: ctx.mapFlags?.lastTileId ?? null,
      weatherLabel: weather.length > 0 ? weather : null,
      journey: ctx.mapFlags?.journey ?? null,
      discontinuity: ctx.mapFlags?.lastMoveDiscontinuity ?? null,
      // 地图 v1.2（ADR-33 §5）：地块动态那半边。事实态与派生态是**两袋**且自愈语义相反
      // （`mapFacts` 永不随 packStamp 清空），供值同样在 game-pipeline 的 buildContext。
      // 漏供的症状不是报错，是 `$map.statuses` 永远为空 —— 与「今天没有状态」长得一样。
      facts: ctx.mapFacts ?? null,
      // 剩余天数的基准；数据面不读时钟，故在这里换算（`{{MAP_CONTEXT}}` resolver 同款）
      currentDay: ctx.gameTime === undefined ? null : toGameDay(ctx.gameTime),
    }),
    /**
     * uid 446 的 `runtime_geo_compact_data`（地图 v1 §8.1-2）。
     *
     * 走 `localSeed`（只读回落层）而不是往草稿里 `local.set`：这份投影每回合可重算，
     * 落进 `vars` 只会把几 KB 派生数据反复写进存档变量（并顶到 `local` 的项目配额）。
     * 尺度上与 `$map` **刻意并存**：这一份是城际/区域级（旧语义图 34 节点），
     * `$map` 是本地一跳的地块级 —— 316 块地全塞进 Mermaid 会撑爆它自带的 ≤30 边限流。
     */
    localSeed: isolateCustom
      ? undefined
      : { [RUNTIME_GEO_LOCAL_VAR]: buildRuntimeGeoData(getLocationNodes(), playerLocation) },
    // 第一本有该 Agent 可读条目的书（世界书清单退役前取的是清单第一项）
    charLoreBook:
      (scopedBooks ?? []).find((book) =>
        (book.entries ?? []).some((e) => isLoreEntryVisibleTo(agentId, book, e)),
      )?.id ?? '',
    projectId: 'builtin',
    engineVersion: undefined,
    lore: {
      get: (entryName, bookName) => {
        const { visible, bookOf } = getLoreIndex();
        const target = String(entryName ?? '');
        const bookTarget = bookName === undefined ? undefined : String(bookName);
        const matchesBook = (e: WorldBookEntry) => {
          if (bookTarget === undefined) return true;
          const book = bookOf.get(e);
          return book?.name === bookTarget || book?.id === bookTarget;
        };
        const matchesEntry = (e: WorldBookEntry) =>
          e.name === target ||
          e.uid === target ||
          (e.extra?.workshop?.sourceUid !== undefined &&
            String(e.extra.workshop.sourceUid) === target);
        const hit =
          visible.find((e) => e.name === target && matchesBook(e)) ??
          visible.find((e) => matchesEntry(e) && matchesBook(e));
        if (hit && ctx.loreReadContext && hit.extra?.lore?.evaluation === 'onCreate') {
          const key = loreEntryKey(bookOf.get(hit)!, hit);
          if (isolateCustom && isProtectedFixedLoreKey(key)) return null;
          return ctx.fixedLore?.[key]?.text ?? null;
        }
        return hit ? (hit.content ?? '') : null;
      },
      list: (bookName) => {
        const { visible, bookOf } = getLoreIndex();
        const bookTarget = String(bookName ?? '');
        return visible
          .filter((e) => {
            const book = bookOf.get(e);
            return book?.name === bookTarget || book?.id === bookTarget;
          })
          .map((e) => e.name ?? '');
      },
    },
    notify: ctx.ejsNotify,
    log: ctx.ejsLog,
  };
}

export interface AgentMessageAssemblyOptions {
  /** `entity_gen` 显式世界书局部筛选请求（未传时从 `localParams` 自动推断） */
  entityLoreRequest?: EntityLoreFilterRequest;
  /** `entity_gen` 世界书筛选完成回调（供调用方记录诊断与按需补查工具范围） */
  onEntityLoreFiltered?: (result: EntityLoreFilterResult) => void;
  /** 装配与渲染完成后的字符统计回调 */
  onPostRenderStats?: (stats: {
    loreStaticChars: number;
    loreDynamicChars: number;
    loreTotalChars: number;
    promptTotalChars: number;
  }) => void;
  /** 内部标记：由 `buildAgentMessagesAsync` 完成收窄后传给同步装配，避免重复筛选 */
  _entityLoreAlreadyScoped?: boolean;
}

/**
 * 在模板装配与 EJS 求值之前，对 `entity_gen` 统一收窄世界书可见范围：
 * - `effectiveWorldBooks`：经 `filterEntityLoreForRequest` 收窄后的副本（供模板渲染与 EJS `lore.get`/`lore.list`）
 * - `definitionWorldBooks`：原始可读世界书（经 `buildLoreDefinitions` 的 `resolveLoreDependenciesForAgent` 校验，
 *   仅提取字面 `setvar` 定义供已选规则条目内的 `{{getvar}}` / `destinyWiVar` 解析，不注入正文）
 */
function scopeWorldBooksForAgent(
  agentId: string,
  ctx: AgentContext,
  worldBooks: WorldBook[] | undefined,
  localParams: Record<string, string> | undefined,
  options: AgentMessageAssemblyOptions | undefined,
): {
  effectiveWorldBooks: WorldBook[] | undefined;
  definitionWorldBooks: WorldBook[] | undefined;
  entityLoreResult?: EntityLoreFilterResult;
} {
  if (agentId !== 'entity_gen' || !worldBooks?.length || options?._entityLoreAlreadyScoped) {
    return { effectiveWorldBooks: worldBooks, definitionWorldBooks: worldBooks };
  }
  const req =
    options?.entityLoreRequest ?? inferEntityLoreFilterRequestFromLocalParams(ctx, localParams);
  const entityLoreResult = filterEntityLoreForRequest(worldBooks, req);
  options?.onEntityLoreFiltered?.(entityLoreResult);
  return {
    effectiveWorldBooks: entityLoreResult.books,
    definitionWorldBooks: worldBooks,
    entityLoreResult,
  };
}

/**
 * 构造本次装配 pass 的 EJS 求值上下文（设计 D4/D5/D6）。
 *
 * 导出给 `prompt-session-assembler.ts`（Delta 会话 · T2）复用：该模块每轮要单独求值
 * 动态世界书（作为投影的 `loreDynamic`），必须与 `buildAgentMessagesAsync` 用同一个
 * pass 构造，保证「同一份 EJS pass 每轮至多求值一次」。
 */
export function buildEjsPassContext(
  agentId: string,
  ctx: AgentContext,
  config: AgentConfig | undefined,
  configs?: AgentConfig[],
  worldBooks?: WorldBook[],
  definitionWorldBooks?: WorldBook[],
  options?: { isolateCustomBooks?: boolean },
): NonNullable<AgentContext['ejsPass']> {
  const isolateCustom = options?.isolateCustomBooks === true;
  const sysVars = (ctx.variables?.sys ?? {}) as Record<string, any>;
  const draft = deepCloneVars(sysVars);

  if (config?.ejsVarsCommit === true && ctx.ejsVarsDrafts) {
    ctx.ejsVarsDrafts.set(agentId, { base: deepCloneVars(sysVars), draft });
  }

  const rawDefBooks = definitionWorldBooks ?? worldBooks;
  const defBooks = isolateCustom
    ? rawDefBooks
        ?.filter((book) => !isProtectedOrWorkshopBook(book))
        .map((book) => ({
          ...book,
          entries: (book.entries ?? []).filter((entry) => !isProtectedOrWorkshopEntry(entry, book)),
        }))
    : rawDefBooks;
  return {
    stats: deepCloneVars(ctx.statData ?? {}),
    vars: draft,
    stDefinitions: defBooks?.length
      ? buildLoreDefinitions(agentId, defBooks, loreRecentText(ctx), ctx.loreReadContext).values
      : {},
    historyText: buildEjsHistoryText(agentId, ctx, config),
    // 🔴 少了这一行，§3.5-§3.12 的八个 namespace 在生产里全取默认空值：
    // `char.all()` 空数组、`quest.has()` 恒 false、`lore.get()` 恒 null、`ui.notify` 无出口。
    // 字段可选，所以漏接**编译期不报**——由 backend-parity 与 wiring 测试盯住（见 agent-templates.test.ts）。
    capabilities: buildCapabilityInput(agentId, ctx, config, configs, worldBooks, {
      isolateCustomBooks: isolateCustom,
    }),
    // 种子**不掺 agentId**：同一回合多个 Agent 装配同一条目时应看到同一个掷骰结果，
    // 否则「战斗 Agent 与叙事 Agent 对同一事件掷出不同的数」——那是分裂，不是随机（设计 §7）。
    // 自定义书隔离模式不注入 `seed`。
    seed: isolateCustom ? undefined : ctx.ejsSeed,
  };
}

/**
 * 构造只读世界书补查工具（`query_lore`）使用的 EJS 求值上下文。
 *
 * 与正常提示装配共用 `buildEjsPassContext`（同一套 `stats` / `vars` / `stDefinitions` /
 * `historyText` / `capabilities` / `seed`），但剥离 `ejsVarsDrafts`，避免只读查询登记写草稿。
 */
export function buildReadOnlyEjsContext(
  agentId: string,
  ctx: AgentContext,
  config: AgentConfig | undefined,
  configs?: AgentConfig[],
  worldBooks?: WorldBook[],
  definitionWorldBooks?: WorldBook[],
  stDefinitionsOverride?: Readonly<Record<string, string>>,
  options?: { isolateCustomBooks?: boolean },
): NonNullable<AgentContext['ejsPass']> {
  const readOnlyCtx: AgentContext =
    ctx.ejsVarsDrafts !== undefined ? { ...ctx, ejsVarsDrafts: undefined } : ctx;
  const pass = buildEjsPassContext(
    agentId,
    readOnlyCtx,
    config,
    configs,
    worldBooks,
    definitionWorldBooks,
    options,
  );
  if (stDefinitionsOverride && !options?.isolateCustomBooks) {
    pass.stDefinitions = stDefinitionsOverride;
  }
  return pass;
}

/**
 * 把 EJS 回退条目送进 `ctx.ejsFallback`（带上书名，光有 uid 在 UI 上没法读）。
 *
 * 永不抛：诊断出口挂了不能反过来打断提示装配。
 *
 * 导出给 `prompt-session-assembler.ts`（Delta 会话 · T2）复用：该模块自己走
 * `buildEjsPassContext` + `prerenderWorldBookEntries` 求值动态世界书，回退诊断
 * 与 `buildAgentMessagesAsync` 走同一条出口，避免复制实现。
 */
export function reportEjsFallback(
  agentId: string,
  ctx: AgentContext,
  entries: Array<{ uid: string; error: string }>,
  worldBooks: WorldBook[] | undefined,
): void {
  if (!ctx.ejsFallback || entries.length === 0) return;
  const bookOf = new Map<string, string>();
  for (const book of worldBooks ?? []) {
    for (const e of book.entries ?? []) bookOf.set(e.uid, book.name);
  }
  try {
    ctx.ejsFallback({
      agentId,
      entries: entries.map((f) => ({ uid: f.uid, bookName: bookOf.get(f.uid), error: f.error })),
    });
  } catch (err) {
    console.warn('[LORE_BOOK] EJS 回退诊断出口抛错（已忽略）:', err);
  }
}

// 🪦 Q-05：`formatCharacters` / `formatPlotEvents` 已删除。它们的最后调用点是 Q-04 删掉的
//    提示词闭包，此后是死代码；placeholder-registry 里那两份「Mirror of agent-templates」
//    才是现役实现（`{{CHARACTER_STATE}}` / `{{PLOT_EVENTS}}` 走它们）。
//    注意两边的空态串本就不同（这里返回「无角色数据」哨兵，placeholder 侧返回空串让占位符
//    渲染为空）——不是抄漏，别「统一」回来。本文件仍在用的是下面的 formatPlotEventsFull。

function formatGameTime(gt?: GameTime): string {
  if (!gt) return '';
  return (
    `${gt.era}${gt.year}年${MONTH_NAMES[gt.month - 1]}${gt.day}日 ` +
    `${String(gt.hour).padStart(2, '0')}:${String(gt.minute).padStart(2, '0')}`
  );
}

// ========== 剧情 Agent 动态上下文 (步5 每轮管线接线) ==========

/** 大纲摘要块: 标题/版本/摘要 + 当前章节 + 正文（截断）。大纲由 game-pipeline buildContext 挂到 ctx.plotOutline */
function formatPlotOutline(ctx: AgentContext): string {
  const o = ctx.plotOutline;
  if (!o) return '';
  const lines: string[] = [];
  lines.push(
    `《${o.title || '未命名大纲'}》(v${o.version ?? 1})${o.summary ? ` — ${o.summary}` : ''}`,
  );
  if (o.directionAnchors) lines.push(`大方向锚: ${o.directionAnchors}`);
  const current =
    o.chapters?.find((c) => c.status === 'active') ??
    o.chapters?.find((c) => c.status === 'pending');
  if (current)
    lines.push(`当前大事件: ${current.title}${current.summary ? ` — ${current.summary}` : ''}`);
  if (o.chapters?.length) {
    lines.push(`大事件进度: ${o.chapters.map((c) => `${c.title}[${c.status}]`).join(' → ')}`);
  }
  if (o.content) lines.push(o.content.slice(0, 2000));
  return lines.join('\n');
}

/** 活跃/待触发事件全量列表（含 visibility=hidden——防剧透只在 UI 层，对 AI 必须可见）: 标题+描述+触发条件 + 大事件级 NPC议程/反事实基线 */
function formatPlotEventsFull(ctx: AgentContext): string {
  const events = (ctx.plotEvents ?? []).filter(
    (e) => e.status === 'active' || e.status === 'pending',
  );
  if (!events.length) return '';
  return events
    .map((e) => {
      const cond = e.triggerCondition ? `\n触发条件: ${e.triggerCondition}` : '';
      // 时间窗口（年-月格式，如 488-05 ~ 488-06）——pre_check 判断「时间到了」的唯一依据，
      // 旧存档可能是弃用的季节格式（如 512-春），原样展示
      const tw = e.timeWindow?.start
        ? `\n时间窗口: ${e.timeWindow.start}${e.timeWindow.end && e.timeWindow.end !== e.timeWindow.start ? ` ~ ${e.timeWindow.end}` : ''}`
        : '';
      // 大事件（depth 0）附带 NPC 议程 + 反事实基线，供 post_check 做议程级演化判断
      const agendas = e.depth === 0 && e.npcAgendas ? `\nNPC议程: ${e.npcAgendas}` : '';
      const absent = e.depth === 0 && e.ifAbsent ? `\n不介入演化: ${e.ifAbsent}` : '';
      return `《${e.title}》(${e.status})\n${e.description}${cond}${tw}${agendas}${absent}`;
    })
    .join('\n---\n');
}

/** 角色状态摘要（位置/时间/主角层级） */
function formatStateSummary(ctx: AgentContext): string {
  const parts: string[] = [];
  const time = formatGameTime(ctx.gameTime);
  if (time) parts.push(`时间: ${time}`);
  const player = ctx.characters?.find((c) => c.type === 'player') ?? ctx.characters?.[0];
  if (player?.location) parts.push(`位置: ${player.location}`);
  if (player) parts.push(`主角: ${player.name} Lv.${player.level} ${player.tierName}`);
  return parts.join(' | ');
}

/** plot_outline 动态注入: 剧情配置（含雷点/偏向）+ 位置/时间 + 近期剧情摘要 */
function formatPlotSettingsContext(ctx: AgentContext): string {
  const ps = ctx.plotSettings;
  if (!ps) return '';
  const lines: string[] = [`模式: ${ps.mode}`];
  if (ps.tabooContent)
    lines.push(`雷点（绝对禁止生成的内容，优先级高于一切偏好）: ${ps.tabooContent}`);
  if (ps.mode === 'main' && ps.main) {
    lines.push(`主线持续年份: ${ps.main.durationYears}`);
    lines.push(`世界书外NPC: ${ps.main.allowNonWorldbookNpc ? '允许' : '禁止'}`);
    if (ps.main.difficultyTier) lines.push(`难度层级: T${ps.main.difficultyTier}`);
    if (ps.main.genrePreference?.length)
      lines.push(`剧情偏向: ${ps.main.genrePreference.join('/')}`);
    if (ps.main.customPreference) lines.push(`自定义偏好: ${ps.main.customPreference}`);
  }
  if (ps.mode === 'side' && ps.side) {
    if (ps.side.focusRegion) lines.push(`专注区域: ${ps.side.focusRegion}`);
  }
  return lines.join('\n');
}

// ========== Agent Templates (Phase 10: Minimal Stubs) ==========
// 完整提示词存放位置:
//   - Story Agent: agent-config.json 的 preset → assemblePresetContent()
//   - 其他 Agent: agent-config.json 的 systemPrompt 字段
//   - 模板: placeholder-registry 的 {{PLACEHOLDER}} 模板（DEFAULT_TEMPLATES 覆盖全部 Agent）
// fixedSystem/fixedExamples 仅作类型占位和 systemPrompt 缺失时的兜底。
//
// 🪦 Q-04：variableContext/variableInstruction 两个闭包已删除。它们在 Phase 10 就被
//    placeholder-registry 取代，此后唯一调用点是 buildFallbackMessages —— 而那条路只在
//    「config.template 与 DEFAULT_TEMPLATES 双双为空」时才走，DEFAULT_TEMPLATES 补齐后
//    不再存在这样的 Agent。留着的后果是：改提示词的人改了闭包里的句子却毫无效果。

export const AGENT_TEMPLATES: Record<string, AgentPromptTemplate> = {
  direct_main: { fixedSystem: DIRECT_STYLE, fixedExamples: '' },
  // ---- memory_recall: 记忆召回 ----
  memory_recall: {
    fixedSystem:
      '记忆召回系统。你从记忆库中筛选与用户输入最相关的记忆条目，只返回真正相关的记忆，宁缺毋滥。完整提示词见 agent-config.json 和模板系统。',
    fixedExamples: '{"memories": [{"id": "MEM000001", "relevance": 0.95, "reason": "匹配原因"}]}',
  },

  // ---- plot_pre_check: 剧情触发检查（正文前，Phase 4） ----
  plot_pre_check: {
    fixedSystem:
      '剧情触发检查系统。根据剧情大纲和当前状况，判断需要触发哪些剧情事件、需要召回哪些剧情背景信息。完整提示词见 agent-config.json 和模板系统。',
    fixedExamples:
      '{"triggeredEvents": [{"title": "事件标题", "reason": "触发原因"}], "relevantBackground": "剧情背景摘要", "directive": "本轮推进建议"}',
  },

  // ---- story: 正文 AI (核心) ----
  story: {
    fixedSystem:
      '叙事引擎。你生成下一段剧情正文，输出 <maintext>/<option>/<sum>/<vars> XML。使用第二人称"你"叙事，保持世界观一致性。完整提示词见 agent-config.json 和预设系统。',
    fixedExamples:
      '<maintext>示例正文</maintext>\n<option>选项A\n选项B</option>\n<sum>示例总结</sum>',
  },

  // ---- request_dispatcher: 请求调度器（原 vars_update）----
  request_dispatcher: {
    fixedSystem:
      '请求调度系统。分析正文后判断新-vs-已有角色/物品/制作，输出 <json> 全局变量 + XML request 标签分派给下游 Agent。完整提示词见 agent-config.json 和模板系统。',
    fixedExamples:
      '{"replace": [{"path": "位置", "value": "石桥镇"}], "delta": [{"path": "金钱", "amount": -50}]}',
  },

  // ---- vars_update: 变量更新（合并原 char_update + item_update，可选 Agentic）----
  vars_update: {
    fixedSystem:
      '角色/物品状态更新系统。根据请求调度器的标签更新角色状态和物品状态。完整提示词见 agent-config.json 和模板系统。',
    fixedExamples:
      '{"characters": {"replace": [{"name": "莱恩", "path": "hp", "value": 88}]}, "items": {"consume": [{"owner": "莱恩", "target": "治疗药水", "quantity": 1}]}}',
  },

  // ---- memory_summary: 记忆总结 ----
  memory_summary: {
    fixedSystem:
      '记忆压缩系统。每轮对话结束后将重要事件总结为结构化记忆（content/hiddenLine/keywords/importance）。完整提示词见 agent-config.json 和模板系统。',
    fixedExamples:
      '{"content": "详细记忆正文(>=200字)", "hiddenLine": "暗线线索", "keywords": ["关键词1", "关键词2"], "importance": 5}',
  },

  // ---- plot_post_check: 剧情修正（正文后，Phase 4） ----
  plot_post_check: {
    fixedSystem:
      '世界线修正系统。分析剧情发展是否导致世界线变动，判断是否需要修改剧情大纲和事件状态（minor/moderate/major）。完整提示词见 agent-config.json 和模板系统。',
    fixedExamples:
      '{"worldLineChanged": false, "changeLevel": "none", "outlineChanges": {"action": "none", "changes": ""}, "eventUpdates": [{"title": "事件标题", "action": "complete"}], "newChildEvents": []}',
  },

  // ---- plot_outline: 大纲生成（Phase 4） ----
  plot_outline: {
    fixedSystem:
      '大纲生成系统。根据剧情配置、世界观设定和角色信息生成完整剧情大纲（含章节划分和自检报告JSON）。完整提示词见 agent-config.json 和模板系统。',
    fixedExamples:
      '{"title": "大纲标题", "summary": "一句话摘要", "content": "# 大纲内容...", "chapters": [{"title": "章节标题", "summary": "章节摘要", "keyEvents": [{"title": "", "description": "", "triggerHint": ""}]}], "selfCritique": {"score": 7}}',
  },

  // ---- craft_gen: 制作效果生成 (Phase 6e, Phase 9b 重写) ----
  // 完整提示词已迁移到 agent-config.json 的 systemPrompt 字段
  // 输出格式: <craft_result> XML（含 <item_requests>，由 entity_gen 细化数值）
  craft_gen: {
    fixedSystem:
      '制作系统。通过 tools 调用获取真实数据生成制作结果，输出 <craft_result> XML。完整提示词见 agent-config.json 和模板系统。',
    fixedExamples: '',
  },

  // ---- entity_gen: 实体生成（2026-10-02 合并 char_gen + item_gen） ----
  // 完整提示词已迁移到 agent-config.json 的 systemPrompt 字段
  // 输出格式: <entity_result> XML（按 type 产 character/skill/equipment/item/status/ascension）
  entity_gen: {
    fixedSystem:
      '实体生成系统。把上游需求落成角色/技能/装备/道具/状态/登神，通过 tools 获取真实随机值，输出 <entity_result> XML。完整提示词见 agent-config.json 和模板系统。',
    fixedExamples: '',
  },

  // ---- image_prompt: 情景插画的中文 → danbooru 侧链 (图像生成 G 阶段, D28) ----
  // 完整提示词在 agent-config.json 的 systemPrompt 字段（G 阶段先落临时最小版，D55）
  // 输出格式: <image_prompt> / <image_negative> / <image_desc> 三个 XML 标签
  // 🔴 它**不进** src/ui/components/settings/agent/agent-list.ts 的 AGENT_LIST（D53）——
  //    渲染在设置页第 13 分区「🖼 图像生成」，同一份配置不开两个入口。
  //    （combat 与此相反：没有专属配置面，已进 AGENT_LIST，设置页 Agent 子导航可见。）
  image_prompt: {
    fixedSystem:
      '情景插画提示词系统。把 story 写的那句中文场景描述转成 danbooru 标签串，输出 <image_prompt>/<image_negative>/<image_desc>。完整提示词见 agent-config.json 和模板系统。',
    fixedExamples: '',
  },

  // ---- daily_check: 日常检定（Phase 3） ----
  // 完整提示词在 agent-config.json 的 systemPrompt 字段。
  // 输出格式: <json>（characterUpdates / statusAdds / statusUpdates / statusRemovals）
  daily_check: {
    fixedSystem:
      '日常检定系统。结算时间流逝带来的状态倒计时/到期/周期效果，以及日常物品与技能使用的效果，输出 <json>（characterUpdates/statusAdds/statusUpdates/statusRemovals）。完整提示词见 agent-config.json 和模板系统。',
    fixedExamples: '',
  },

  // ---- prose_rewrite: 正文润色侧链（手动触发，DeepSeek beta 前缀续写） ----
  // 完整提示词在 agent-config.json 的 systemPrompt 字段（真实文风规范由内容包下发）。
  // 行为：把最新一段正文按文风规范重写；装配/抽取在 story/prose-rewrite-agent.ts。
  prose_rewrite: {
    fixedSystem:
      '正文润色系统。把一段已经写好的正文，按系统给定的文风规范重新改写一遍，只输出改写后的正文本身。完整提示词见 agent-config.json 和模板系统。',
    fixedExamples: '',
  },

  // ---- v3 兼容别名: plot_check / plot_correct ----
  plot_check: {
    fixedSystem: '剧情规划系统。完整提示词见 agent-config.json 和模板系统。',
    fixedExamples: '',
  },

  plot_correct: {
    fixedSystem: '剧情修正系统。完整提示词见 agent-config.json 和模板系统。',
    fixedExamples: '',
  },
};

// ========== 模板获取工具 ==========

/** 获取指定 Agent 的模板，不存在返回 undefined */
export function getAgentTemplate(agentId: string): AgentPromptTemplate | undefined {
  return AGENT_TEMPLATES[agentId];
}

/**
 * 步5: 剧情 Agent 的富上下文块 — 覆盖模板里的 {{PLOT_EVENTS}} 占位符。
 * 默认占位符只给 [id]+标题+截断描述，剧情 Agent 需要大纲/触发条件/状态摘要。
 * hidden 事件对 AI 必须可见（防剧透只在 UI 层）。
 */
export function buildPlotContextBlock(agentId: string, ctx: AgentContext): string {
  const parts: string[] = [];
  if (agentId === 'plot_outline') {
    const settings = formatPlotSettingsContext(ctx);
    if (settings) parts.push(`<剧情配置>\n${settings}\n</剧情配置>`);
  }
  const outline = formatPlotOutline(ctx);
  if (outline) parts.push(`<剧情大纲>\n${outline}\n</剧情大纲>`);
  const events = formatPlotEventsFull(ctx);
  if (events) parts.push(`<剧情事件列表>\n${events}\n</剧情事件列表>`);
  const state = formatStateSummary(ctx);
  if (state) parts.push(`<当前状态>\n${state}\n</当前状态>`);
  // 🧵 主线细化层（2026-09-09）：事件线富块只进 pre/post（PLOT_AGENT_IDS 的消费方）。
  //    含未揭示节点（防剧透只在 UI/dispatcher 面）；**不进 Story / dispatcher / entity_gen**。
  const threads = formatPlotThreadsBlock(ctx);
  if (threads) parts.push(threads);
  return parts.join('\n\n');
}

/**
 * 🔴 富块只被 buildPlotContextBlock（→ PLOT_EVENTS localParam）使用；本身对未揭示
 * motive 与连线**全量可见**（pre/post 的伏笔原料，设计 §6）。底层快照排序由
 * `buildPlotThreadSnapshot` 一把定死（活跃→休眠→近期终态，seededAt → 名字）。
 */
function formatPlotThreadsBlock(ctx: AgentContext): string {
  const flags = ctx.plotThreadFlags;
  if (!flags) return '';
  const snapshot = buildPlotThreadSnapshot(flags, 0);
  if (snapshot.entries.length === 0) return '';
  const era = ctx.gameTime?.era ?? '';
  const lines = snapshot.entries.map((e) => {
    const label = plotThreadStatusLabel(e.status);
    const reveal = plotThreadRevealLabel(e.revealLevel);
    const time = formatGameTime(fromEpochMinutes(e.seededAt, era));
    const actors = e.involvedNpcs.length > 0 ? `　参与:${e.involvedNpcs.join('、')}` : '';
    const refs: string[] = [];
    if (e.foreshadows.length > 0) refs.push(`埋向:${e.foreshadows.join('、')}`);
    if (e.payoffs.length > 0) refs.push(`回收:${e.payoffs.join('、')}`);
    const link = refs.length > 0 ? `\n  连线:${refs.join('；')}` : '';
    const truth = e.truth ? `\n  谜底:${e.truth}` : '';
    const plan = e.payoffPlan ? `\n  回收计划:${e.payoffPlan}` : '';
    return `- [${label}·${reveal}] ${e.name}（${time}）${e.thread ? `【${e.thread}】` : ''}\n  简述:${e.gist}\n  动机:${e.motive}${actors}${truth}${plan}${link}`;
  });
  return `<主线事件线>\n${lines.join('\n')}\n</主线事件线>\n<!-- 🧵 主线细化节点（含未揭示者与未回收伏笔：仍是伏笔原料，只需感知，勿向玩家点名）。 -->`;
}

const PLOT_AGENT_IDS = new Set(['plot_pre_check', 'plot_post_check', 'plot_outline']);

/**
 * 检测 story 预设是否自带系统占位符区块（规范预设）。
 * 命中 → 预设内部已有 {{LORE_BOOK}}/{{USER_INPUT}} 等占位符，需预解析 + 简化 template（去重）。
 * 未命中（纯 ST 预设 / 测试桩）→ 走默认 template 追加兜底。
 */
const STORY_PRESET_PLACEHOLDER_RE =
  /\{\{(?:LORE_BOOK|LORE_BOOK_STATIC|LORE_BOOK_DYNAMIC|USER_INPUT|CHARACTER_STATE|GAME_TIME|NARRATIVE|RANDOM_EVENTS|PLUGIN_NOTES|PLUGIN_CONTEXT|AGENT\.MEMORY_RECALL|AGENT\.PLOT_PRE_CHECK)\}\}/;

/**
 * `{{RANDOM_EVENTS}}` 这一个占位符本身（随机事件 v1 §5.1）。
 *
 * 🔴 与上面那条**不是**同一个问题：上面问「这份预设是不是规范预设」，这里问「这一份到底
 *    渲不渲染随机事件块」。规范预设一旦命中（哪怕只因为它写了 `{{LORE_BOOK_STATIC}}`），
 *    template 就被简化成 `{{SYS_PROMPT}}` —— 于是**存量预设**（写于本特性之前，
 *    自然不含这个占位符）会把候选块整段吞掉，而 `DEFAULT_TEMPLATES.story` 与
 *    `story-preset.json` 里都已经写上了。症状：老用户永远看不到随机事件，且不报错。
 */
const RANDOM_EVENTS_TOKEN_RE = /\{\{RANDOM_EVENTS\}\}/;

/**
 * 预设缺席时兜底追加的两个插件块（插件设计 §5.8，口径逐条照 `{{RANDOM_EVENTS}}`）。
 * 顺序即追加顺序：常驻提示在前、一次性告知在后（越靠近末尾越「本回合」）。
 */
const PLUGIN_FALLBACK_TOKENS = [
  { name: 'PLUGIN_CONTEXT', re: /\{\{PLUGIN_CONTEXT\}\}/ },
  { name: 'PLUGIN_NOTES', re: /\{\{PLUGIN_NOTES\}\}/ },
] as const;

/**
 * Phase 10: Build agent messages using the placeholder template system.
 *
 * For Story Agent: systemPrompt is assembled from preset entries via assemblePresetContent().
 * For other agents: systemPrompt comes from agent-config.json or fixedSystem fallback.
 *
 * The template system replaces old manual assembly (worldBookSection, variableSection, bodySection).
 * All content is resolved through {{PLACEHOLDER}} references in a unified template string.
 *
 * @param localParams - Phase 10: Local overrides for placeholders (chain callers pass {{CRAFT_REQUEST}}, etc.)
 */
export function buildAgentMessages(
  agentId: string,
  ctx: AgentContext,
  configs?: AgentConfig[],
  worldBooks?: WorldBook[],
  presets?: AgentPreset[],
  localParams?: Record<string, string>,
  options?: AgentMessageAssemblyOptions,
): Array<{ role: string; content: string }> | null {
  const tpl = getAgentTemplate(agentId);
  if (!tpl) return null;

  // Phase 8.6: 提前找到本 agent 的 config (供预设/世界书/历史注入共用)
  const config = configs?.find((c) => c.agentId === agentId);
  const { effectiveWorldBooks, definitionWorldBooks } = scopeWorldBooksForAgent(
    agentId,
    ctx,
    worldBooks,
    localParams,
    options,
  );
  // 关键: 不可 mutate 原 ctx (orchestrator 同 stage 多 agent 共享), 用浅拷贝注入 agentConfig
  // 工坊 P2: 同时挂本 pass 的 EJS 求值上下文（stats 克隆 + vars 草稿 + 历史检索面），
  // 供 {{LORE_BOOK}} resolver / buildFallbackMessages 消费。
  // 🔴 `ctx.ejsPass` 已存在 → **复用**，不重建。
  //    `buildAgentMessagesAsync` 会先建好 pass 并跑完预渲染（含 vars 草稿写入 + ejsVarsDrafts 登记）；
  //    这里若重建，那份草稿连同 EJS 的写会被一个空的新草稿顶掉，静默丢状态。
  const tplCtx: AgentContext = {
    ...ctx,
    ...(config ? { agentConfig: config } : {}),
    ejsPass:
      ctx.ejsPass ??
      buildEjsPassContext(agentId, ctx, config, configs, effectiveWorldBooks, definitionWorldBooks),
  };

  // Step 1: Get the template string
  // Priority: 1) agent-config.json template field  2) getDefaultTemplate from placeholder-registry  3) empty string
  const configuredTemplate = config?.template || '';
  const defaultTemplate = getDefaultTemplate(agentId);
  const usesBuiltinDefaultTemplate =
    !configuredTemplate ||
    configuredTemplate.replace(/\r\n/g, '\n').trim() ===
      defaultTemplate.replace(/\r\n/g, '\n').trim();
  let template = configuredTemplate || defaultTemplate;
  // Q-04: 曾经这里落到 buildFallbackMessages（用 tpl.variableContext/variableInstruction 手工拼）。
  // DEFAULT_TEMPLATES 补齐全部 Agent 后不存在无模板的 Agent，「没模板 → null」是唯一分支。
  if (!template) return null;

  // Step 2: Assemble SYS_PROMPT content (Story uses preset, others use systemPrompt)
  let sysPromptContent = '';
  // 真机修(2026-07-23): story 规范预设自带 <本次任务信息参考> 区块（含全套系统占位符）时，
  // 预解析预设内部占位符 + 简化 template，避免与默认 template 的追加占位符重复渲染同一段数据。
  let storyPresetHasPlaceholders = false;
  // 随机事件 v1: 预设原文里到底有没有 `{{RANDOM_EVENTS}}`（判据必须取**替换前**的原文，
  // 替换后拿到的是渲染结果，池空时它是空串，与「预设根本没写这个占位符」长得一模一样）
  let presetRendersRandomEvents = false;
  // 插件块同理：判据取替换前的预设原文
  const presetRendersPluginToken = new Set<string>();

  if ((agentId === 'story' || agentId === 'direct_main') && presets && config?.presetId) {
    // Story Agent: assemble from preset
    const preset = getPreset(config.presetId, presets);
    if (preset) {
      // ⚠️ 传 '' 并**不能**阻止默认块：assemblePresetContent 内部是
      //    `defaultContextBlock || DEFAULT_STORY_CONTEXT_BLOCK`，空串会落回默认块。
      //    实际行为：预设自带占位符 → 直接返回原文，不追加；预设不带占位符 → 追加
      //    DEFAULT_STORY_CONTEXT_BLOCK，随后下面的检测必然命中、走预解析把它就地渲染。
      //    两条路都不会重复渲染同一段数据，故结果正确，只是这里的 '' 是无效参数。
      const presetContent = assemblePresetContent(preset, '');
      storyPresetHasPlaceholders = STORY_PRESET_PLACEHOLDER_RE.test(presetContent);
      presetRendersRandomEvents = RANDOM_EVENTS_TOKEN_RE.test(presetContent);
      for (const token of PLUGIN_FALLBACK_TOKENS) {
        if (token.re.test(presetContent)) presetRendersPluginToken.add(token.name);
      }
      if (storyPresetHasPlaceholders) {
        // 规范预设内部写满 {{LORE_BOOK}}/{{CHARACTER_STATE}}/{{AGENT.MEMORY_RECALL}}/
        // {{NARRATIVE}}/{{USER_INPUT}} 等系统占位符。但 resolveTemplate 单层扫描只解析
        // template 原文、不递归解析 SYS_PROMPT 展开值内部（见 template-resolver.ts），
        // 这里对预设内容预跑一次 resolveTemplate，把内部占位符就地渲染成数据。
        // 收益: 数据在预设中部 <本次任务信息参考> 原地渲染一次（不重复），预设前半段
        // 静态内容保持稳定 → 缓存友好（动态字节仅落在预设中部的 MEMORY/NARRATIVE/INPUT 处，
        // 而非像旧实现那样动态 memory 排在 25 万字世界书之前导致整段 miss）。
        // 安全: 占位符正则 [A-Z] 开头，不会误伤小写 ST 宏（getvar/char/user 已由
        // assemblePresetContent 处理完毕）。
        sysPromptContent = resolveTemplateWithGlobals(
          presetContent,
          agentId,
          tplCtx,
          config ?? ({ agentId } as AgentConfig),
          effectiveWorldBooks ?? [],
          configs ?? [],
          localParams ?? {},
        );
      } else {
        sysPromptContent = presetContent;
      }
    }
  }

  if (!sysPromptContent && config?.systemPrompt) {
    // Other agents: use systemPrompt from agent-config.json
    sysPromptContent = config.systemPrompt;
  }

  if (!sysPromptContent) {
    // Fallback to old fixedSystem + fixedExamples (backward compatibility)
    sysPromptContent = [tpl.fixedSystem, tpl.fixedExamples].filter(Boolean).join('\n\n');
  }

  // story + 规范预设（已预解析内部占位符）+ 未自定义 template → 简化为 {{SYS_PROMPT}}，
  // 避免默认 template 追加的 {{LORE_BOOK}} 等与预设内部占位符重复渲染同一段数据。
  // 无预设 / 预设无占位符 / 自定义 template 场景仍走完整 template 兜底。
  if (
    (agentId === 'story' || agentId === 'direct_main') &&
    storyPresetHasPlaceholders &&
    usesBuiltinDefaultTemplate
  ) {
    template = '{{SYS_PROMPT}}';
  }

  // Step 3: Set globals and resolve
  const wbs = effectiveWorldBooks ?? [];
  const cfgs = configs ?? [];

  // Build localParams with SYS_PROMPT override (the assembled preset/systemPrompt)
  const allLocalParams: Record<string, string> = {
    SYS_PROMPT: sysPromptContent,
    ...(localParams ?? {}),
  };

  // 步5: 剧情 Agent 用富上下文块覆盖 {{PLOT_EVENTS}}（大纲+触发条件+hidden事件+状态摘要）
  if (PLOT_AGENT_IDS.has(agentId) && !('PLOT_EVENTS' in allLocalParams)) {
    const plotBlock = buildPlotContextBlock(agentId, tplCtx);
    if (plotBlock) allLocalParams['PLOT_EVENTS'] = plotBlock;
  }

  let resolved = resolveTemplateWithGlobals(
    template,
    agentId,
    tplCtx,
    config ?? ({ agentId } as AgentConfig),
    wbs,
    cfgs,
    allLocalParams,
  );
  if (
    (agentId === 'story' || agentId === 'direct_main') &&
    ctx.characterDefinitions !== undefined
  ) {
    resolved = [
      resolved,
      CHARACTER_UPDATE_PROTOCOL,
      localParams?.CHARACTER_CONTEXT ?? buildCharacterContext(ctx),
    ]
      .filter(Boolean)
      .join('\n\n');
  }

  // 🎲 随机事件 v1: 存量预设的兜底追加（**只给 story**）。
  //
  // 谁需要它：本特性之前存下来的 story 预设。它们必然不含 `{{RANDOM_EVENTS}}`，却几乎必然
  // 命中 STORY_PRESET_PLACEHOLDER_RE（写了 `{{LORE_BOOK_STATIC}}` 就够）→ template 被简化成
  // `{{SYS_PROMPT}}` → 候选块**整段消失**。默认模板与 `story-preset.json` 都已写上占位符，
  // 于是这个缺口只落在老用户身上，而且完全无声：没有报错，只是随机事件永远不触发。
  //
  // 🔴 **不做数据迁移**：预设是用户拥有的文本（可能已被逐字改写），引擎不该往里面塞句子。
  // 🔴 判据是「**渲染路径里到底有没有那个占位符**」而不是「输出里有没有那个块」：后者要拿
  //    渲染结果去比字符串，池空时两种情形长得一样，池非空时又会因为一处措辞改动静默失效。
  // 🔴 块自带 `<random_events>` 外壳且**空池返回空串**（三条空串出口见 resolver），
  //    所以追加是零成本的 —— 有内容才多一段，没内容一个 token 都不多。
  if (
    (agentId === 'story' || agentId === 'direct_main') &&
    !presetRendersRandomEvents &&
    !RANDOM_EVENTS_TOKEN_RE.test(template)
  ) {
    const block =
      localParams?.RANDOM_EVENTS ??
      PLACEHOLDER_REGISTRY['RANDOM_EVENTS'](tplCtx, config ?? ({ agentId } as AgentConfig), {});
    if (block.trim().length > 0) resolved = `${resolved}\n${block}`;
  }

  // 🧩 插件块（插件设计 §5.8）：与上面同一套兜底 —— 预设/模板没写占位符也照样送达。
  //    空输入返空串、追加零成本；调用方以 localParams 置空（如缓存直出把它们挪出前缀）时同样不追加。
  if (agentId === 'story' || agentId === 'direct_main') {
    for (const token of PLUGIN_FALLBACK_TOKENS) {
      if (presetRendersPluginToken.has(token.name) || token.re.test(template)) continue;
      const block =
        localParams?.[token.name] ??
        PLACEHOLDER_REGISTRY[token.name](tplCtx, config ?? ({ agentId } as AgentConfig), {});
      if (block.trim().length > 0) resolved = `${resolved}\n${block}`;
    }
  }

  return [{ role: 'system', content: resolved }];
}

/**
 * 按信任层级隔离执行世界书 EJS 预渲染：
 * - 官方内置/受保护包书与创意工坊书条目使用完整 `ejsPass`（保持合法跨条目能力）；
 * - 用户自定义世界书的动态条目（含 `<%`）改用仅包含用户自定义书的隔离 `loreLookup`，
 *   禁止通过 `lore.get`/`lore.list`/`getwi` 枚举或读取官方 `fated:*` 与工坊 `workshop:*` 条目；
 * - 仍按 `order` 稳定顺序分段执行并共享 `ejsPass.vars`，保持静态/动态分区与变量写读语义。
 */
export async function prerenderScopedWorldBookEntries(
  agentId: string,
  activeEntries: WorldBookEntry[],
  ejsPass: NonNullable<AgentContext['ejsPass']>,
  ctx: AgentContext,
  config: AgentConfig | undefined,
  configs: AgentConfig[] | undefined,
  worldBooks: WorldBook[],
) {
  const bookOf = new Map<WorldBookEntry, WorldBook>();
  for (const book of worldBooks) {
    for (const entry of book.entries ?? []) bookOf.set(entry, book);
  }
  const hasProtectedOrWorkshop = worldBooks.some((book) => isProtectedOrWorkshopBook(book));
  const hasCustomEjs = activeEntries.some(
    (entry) =>
      (entry.content ?? '').includes('<%') && !isProtectedOrWorkshopEntry(entry, bookOf.get(entry)),
  );
  if (!hasProtectedOrWorkshop || !hasCustomEjs) {
    return prerenderWorldBookEntries(activeEntries, ejsPass);
  }

  const sorted = [...activeEntries].sort((a, b) => a.order - b.order);
  const customPass: NonNullable<AgentContext['ejsPass']> = {
    ...ejsPass,
    capabilities: buildCapabilityInput(agentId, ctx, config, configs, worldBooks, {
      isolateCustomBooks: true,
    }),
  };

  const runs: Array<{ custom: boolean; entries: WorldBookEntry[] }> = [];
  for (const entry of sorted) {
    const custom = !isProtectedOrWorkshopEntry(entry, bookOf.get(entry));
    const prev = runs[runs.length - 1];
    if (prev && prev.custom === custom) prev.entries.push(entry);
    else runs.push({ custom, entries: [entry] });
  }

  const staticParts: string[] = [];
  const dynamicParts: string[] = [];
  const fallbackEntries: Array<{ uid: string; error: string }> = [];
  const entryTexts = new Map<WorldBookEntry, string>();

  for (const run of runs) {
    const part = await prerenderWorldBookEntries(run.entries, run.custom ? customPass : ejsPass);
    if (part.staticText) staticParts.push(part.staticText);
    if (part.dynamicText) dynamicParts.push(part.dynamicText);
    fallbackEntries.push(...part.fallbackEntries);
    for (const [entry, text] of part.entryTexts) entryTexts.set(entry, text);
  }

  return {
    staticText: staticParts.join('\n\n'),
    dynamicText: dynamicParts.join('\n\n'),
    fallbackEntries,
    entryTexts,
  };
}

/**
 * 异步装配入口 —— **生产路径用这个**（能力面设计 §11 切片 T1）。
 *
 * 形态是「**异步预渲染 + 同步 resolver**」，刻意不把整条模板链改异步：
 *
 * ```
 * 建 pass 上下文 → await 预渲染世界书（唯一的异步点） → 灌进 ejsPass.loreRender
 *   → 同步 buildAgentMessages（{{LORE_BOOK}} resolver 只从 memo 挑段，不再求值）
 * ```
 *
 * 收益：`PlaceholderResolver` / `resolveTemplate` 的签名**一个字不改**（否则 227 个单测跟着塌），
 * 而 `await getwi(...)` 这类 async 条目能跑了，将来切 QuickJS 后端也只动预渲染这一步。
 *
 * ⚠️ 同步的 `buildAgentMessages` 仍然可用（测试/极端路径），只是遇到 async 条目会按 D8 回退原文。
 */
export async function buildAgentMessagesAsync(
  agentId: string,
  ctx: AgentContext,
  configs?: AgentConfig[],
  worldBooks?: WorldBook[],
  presets?: AgentPreset[],
  localParams?: Record<string, string>,
  onRendered?: (context: AgentContext, entryTexts: ReadonlyMap<WorldBookEntry, string>) => void,
  options?: AgentMessageAssemblyOptions,
): Promise<Array<{ role: string; content: string }> | null> {
  if (!getAgentTemplate(agentId)) return null;

  const config = configs?.find((c) => c.agentId === agentId);
  const { effectiveWorldBooks, definitionWorldBooks, entityLoreResult } = scopeWorldBooksForAgent(
    agentId,
    ctx,
    worldBooks,
    localParams,
    options,
  );
  const ejsPass = buildEjsPassContext(
    agentId,
    ctx,
    config,
    configs,
    effectiveWorldBooks,
    definitionWorldBooks,
  );
  let entryTexts: ReadonlyMap<WorldBookEntry, string> = new Map();

  if (effectiveWorldBooks) {
    const activeEntries = filterActiveEntries(
      getEntriesForAgent(agentId, effectiveWorldBooks, loreRecentText(ctx), ctx.loreReadContext),
    );
    const rendered = await prerenderScopedWorldBookEntries(
      agentId,
      activeEntries,
      ejsPass,
      ctx,
      config,
      configs,
      effectiveWorldBooks,
    );
    entryTexts = rendered.entryTexts;
    ejsPass.stDefinitions = buildLoreDefinitions(
      agentId,
      definitionWorldBooks ?? effectiveWorldBooks,
      loreRecentText(ctx),
      ctx.loreReadContext,
      rendered.entryTexts,
    ).values;
    ejsPass.loreRender = {
      agentId,
      staticText: rendered.staticText,
      dynamicText: rendered.dynamicText,
      fallbackEntries: rendered.fallbackEntries,
    };
    if (entityLoreResult) {
      logEngine(
        'debug',
        'lore.entity_filter',
        `entity_gen 世界书筛选：${entityLoreResult.diagnostics.selectedEntryCount}/${entityLoreResult.diagnostics.baselineEntryCount} 条（渲染后 ${rendered.staticText.length + rendered.dynamicText.length} 字）`,
        () => ({
          diagnostics: entityLoreResult.diagnostics,
          postRenderStaticChars: rendered.staticText.length,
          postRenderDynamicChars: rendered.dynamicText.length,
          postRenderLoreChars: rendered.staticText.length + rendered.dynamicText.length,
        }),
        { agentId },
      );
    }
    logEngine(
      'debug',
      'lore.activation',
      `${agentId} 激活世界书条目 ${activeEntries.length} 条`,
      () => ({
        agentId,
        entries: activeEntries.map((entry) => {
          const text = rendered.entryTexts.get(entry);
          return {
            uid: entry.uid,
            name: entry.name,
            order: entry.order,
            key: entry.key,
            keysecondary: entry.keysecondary,
            selectiveLogic: entry.selectiveLogic,
            lore: entry.extra?.lore,
            renderedLength: text?.length ?? null,
            ejsChanged: text !== undefined && text !== entry.content,
          };
        }),
        fallbackEntries: rendered.fallbackEntries,
        staticLength: rendered.staticText.length,
        dynamicLength: rendered.dynamicText.length,
      }),
      { agentId },
    );
    if (isEngineLogEnabled('trace')) {
      const hideSource = isProtectedContentInstalled();
      const redactOutput = shouldRedactProtectedDebugExports();
      logEngine(
        'trace',
        'lore.ejs',
        `${agentId} 世界书 EJS 求值结果`,
        () => ({
          agentId,
          results: activeEntries.map((entry) => ({
            uid: entry.uid,
            name: entry.name,
            source: hideSource ? '[REDACTED_PROTECTED_EJS_SOURCE]' : entry.content,
            rendered: redactOutput
              ? '[REDACTED_PROTECTED_LORE]'
              : (rendered.entryTexts.get(entry) ?? null),
          })),
          staticText: redactOutput ? '[REDACTED_PROTECTED_LORE]' : rendered.staticText,
          dynamicText: redactOutput ? '[REDACTED_PROTECTED_LORE]' : rendered.dynamicText,
        }),
        { agentId },
      );
    }
    if (rendered.fallbackEntries.length > 0) {
      console.warn(
        `[LORE_BOOK] agent=${agentId} 有 ${rendered.fallbackEntries.length} 个条目 EJS 失败、已回退原文注入`,
      );
      // 同时送进诊断出口 —— console.warn 没人翻，DebugPanel 与导出 JSON 才是能被看到的地方
      reportEjsFallback(agentId, ctx, rendered.fallbackEntries, effectiveWorldBooks);
    }
  }

  onRendered?.({ ...ctx, ejsPass }, entryTexts);
  const assembled = buildAgentMessages(
    agentId,
    { ...ctx, ejsPass },
    configs,
    effectiveWorldBooks,
    presets,
    localParams,
    options ? { ...options, _entityLoreAlreadyScoped: true } : { _entityLoreAlreadyScoped: true },
  );
  // 露骨内容开关：组装完的整份消息再过一遍（角色档案 / CHARACTER_STATE / Agent 提示词等
  // 不经世界书渲染的文本都在这里收口；调试面板看到的也是过滤后的版本）
  const messages = assembled && filterNsfwMessages(assembled, nsfwEnabled());
  if (options?.onPostRenderStats) {
    const loreStaticChars = ejsPass.loreRender?.staticText.length ?? 0;
    const loreDynamicChars = ejsPass.loreRender?.dynamicText.length ?? 0;
    const promptTotalChars = messages
      ? messages.reduce((sum, m) => sum + (m.content?.length ?? 0), 0)
      : 0;
    options.onPostRenderStats({
      loreStaticChars,
      loreDynamicChars,
      loreTotalChars: loreStaticChars + loreDynamicChars,
      promptTotalChars,
    });
  }
  logEngine(
    'debug',
    'prompt.messages',
    `${agentId} 组装消息 ${messages?.length ?? 0} 条`,
    () => ({
      agentId,
      presetId: config?.presetId,
      localParamNames: localParams ? Object.keys(localParams) : [],
      messages,
    }),
    { agentId },
  );
  return messages;
}
