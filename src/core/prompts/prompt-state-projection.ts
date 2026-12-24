/**
 * prompt-state-projection.ts — 读取型投影与纯 diff（LLM 组装层 Delta 会话 · T1）
 *
 * 用途：把「当前权威状态」投影成只读、幂等的 `PromptStateProjection`，再对两份投影
 *       做纯 diff 产出 `PromptDeltaOp[]`，最后序列化进 `<context_delta>` 外壳。
 *       它是 `prompt-session-assembler.ts`（T2）的纯函数基座 —— 本模块**无 I/O、
 *       无全局状态、无 Math.random、无时钟**，也不 import StateManager / database /
 *       UI store / provider client（设计 §7 / 计划 §5 的纯度约束）。
 *
 * 设计真源：
 *   docs/planning/2026-08-22-llm-assembly-delta-architecture-scratch.md §7
 *     （7.1 不复用 StatePatch / 7.2 最小操作集 / 7.3 投影粒度 / 7.4 占位符分类）
 *   + docs/planning/2026-08-22-llm-assembly-delta-implementation-plan.md §5（T1）。
 *
 * 关键不变量：
 * - `PromptScope` 是**封闭联合**，不接受任意路径字符串；v1 支持面从设计 §7.4 的
 *   projection-backed 占位符 + 现状 `AgentContext` 可读字段推导（映射表见 scope 注释）。
 * - delta 数据面只有 `set` / `upsert` / `remove` 三种 op（设计 §7.2）；`rebase` 是给
 *   session assembler 的**控制信号**（NARRATIVE 检测到历史被编辑/删除/重排时），
 *   **永不渲染进 context_delta**（renderPromptDelta 收到即抛错）。
 * - 所有集合先按**逻辑名字**归一化成 Map 再比较（数组重排不产生 delta）。
 * - 变化判断一律用规范化内容深比较（`deepEqualValues`），**禁止**对象引用 `!==`。
 * - 输出按 scope / owner / name / field 固定排序，value 递归按键排序后 JSON 序列化，
 *   保证「相同输入多次渲染字节一致」。
 * - 名字（owner / name）一律是 AI 可见名称（角色名 / 物品名 / 技能名 / 任务名 /
 *   变量全名），**不是内部 id**；含中文 / 点号 / 方括号的名字只作为 JSON 值存在，
 *   从不拼路径。
 */

import type {
  AgentContext,
  CharacterState,
  ChatMessage,
  InventoryItem,
  MemoryRecord,
  Skill,
  StatusEffect,
} from '../types/types';
import { buildPlotThreadSnapshot } from '../plot/plot-threads';
import {
  VARS_UPDATE_PROJECTION_RULE_VERSION,
  projectVarsUpdateDetailFields,
  projectVarsUpdatePresentFields,
  projectVarsUpdatePresentStatusSummary,
  projectVarsUpdateRosterFields,
  resolveVarsUpdateVisibility,
  type VarsUpdateCharacterTier,
} from './context-visibility';

// ═══════════════════════════════════════════════════════════
// 封闭 scope 联合
// ═══════════════════════════════════════════════════════════

/**
 * v1 支持的投影 scope（封闭联合，不接受任意路径字符串）。
 *
 * 推导依据（设计 §7.4 projection-backed 占位符 → AgentContext 可读字段）：
 *
 * | scope           | 来源占位符             | 粒度 / op                                  | 索引                          |
 * | --------------- | ---------------------- | ------------------------------------------ | ----------------------------- |
 * | `character`     | CHARACTER_STATE        | 角色基础字段（不含资源）：`set`            | owner=角色名, field=字段名    |
 * | `resource`      | CHARACTER_STATE        | hp/mp/sp：`set`                            | owner=角色名, field=资源字段  |
 * | `inventory`     | INVENTORY              | 背包物品整元素：`upsert`/`remove`          | owner=角色名, name=物品名     |
 * | `skill`         | SKILL_STATE            | 技能整元素：`upsert`/`remove`              | owner=角色名, name=技能名     |
 * | `status_effect` | ACTIVE_EFFECTS         | 状态效果整元素：`upsert`/`remove`          | owner=角色名, name=效果名     |
 * | `quest`         | QUEST_STATE            | 任务整元素：`upsert`/`remove`              | name=任务名                   |
 * | `affection`     | GAME_TIME（好感度）    | 好感度标量：`set`                          | owner=角色名, field='value'   |
 * | `variable`      | GAME_TIME（世界键）    | 叙事变量标量：`set`/`remove`               | name=变量全名（含命名空间）   |
 * | `time`          | GAME_TIME              | 游戏时间标量：`set`                        | field=时间字段                |
 * | `plot`          | PLOT_EVENTS            | 剧情进度快照：`set`                        | field='value'                 |
 * | `map`           | MAP_CONTEXT            | 地图上下文整块：`upsert`/`remove`          | name='context'                |
 * | `lore_dynamic`  | LORE_BOOK_DYNAMIC      | 动态世界书整块：`upsert`/`remove`          | name='dynamic'                |
 * | `memory`        | MEMORY_ENTRIES         | 记忆条目整元素：`upsert`/`remove`          | name=记忆 id（AI 已见）       |
 * | `narrative`     | NARRATIVE              | 历史 append：`upsert`；异常时 `rebase`     | name=消息 id（append cursor） |
 * | `fate`          | CHARACTER_STATE（主角） | 主角命运点数（FP，SaveProfile.fp）：`set`   | field='命运点数'              |
 *
 * 不进入投影（设计 §7.3 / §7.4）：`USER_INPUT`、`RANDOM_EVENTS`、`RECENT_COMBAT`、
 * `AGENT.*` 与链占位符 —— 它们属于每轮的 `turn_context`，不是持久状态。
 */
export type PromptScope =
  | 'character'
  | 'resource'
  | 'inventory'
  | 'skill'
  | 'status_effect'
  | 'quest'
  | 'affection'
  | 'variable'
  | 'time'
  | 'plot'
  | 'map'
  | 'lore_dynamic'
  | 'memory'
  | 'narrative'
  | 'fate';

/**
 * delta 操作（设计 §7.2 最小操作集 + narrative 控制信号）。
 *
 * 数据面只有三种：
 * - `set`    标量字段（时间 / 位置 / HP / 好感度 / 普通变量 / 剧情进度快照）。
 * - `upsert` 按名字寻址的完整集合元素（技能 / 物品 / 状态效果 / 任务 / 记忆 /
 *            历史消息 / 整块富文本 block）。存在则更新、不存在则新增。
 * - `remove` 删除按名字寻址的集合元素。
 *
 * `rebase` 是**控制信号**：NARRATIVE 检测到已表示消息被修改 / 删除 / 重排（或
 * previous/current 属于不同 Agent）时返回，表示「必须重基线」，**不产伪 delta**。
 * 它只给 session assembler 读，renderPromptDelta 收到会抛错（调用方应先判断重基线）。
 */
export type PromptDeltaOp =
  | { op: 'set'; scope: PromptScope; owner?: string; name?: string; field: string; value: unknown }
  | { op: 'upsert'; scope: PromptScope; owner?: string; name: string; value: unknown }
  | { op: 'remove'; scope: PromptScope; owner?: string; name: string }
  | { op: 'rebase'; reason: PromptRebaseReason };

/** rebase 的控制原因（机器可读 token，供 T2 记日志 / 判据用） */
export type PromptRebaseReason =
  'narrative_changed' | 'narrative_truncated' | 'agent_changed' | 'projection_rule_changed';

/**
 * 读取型、幂等的状态投影 —— session assembler 保存的 diff 起点（设计 §5.2）。
 *
 * 语义：只描述「现在是什么」，不描述「为何变成这样」（设计 §7.1，不复用 StatePatch）。
 * 除 `agentId` 与 `narrative` 外全部按**逻辑名字**归一化成 Map / 标量。
 */
export interface PromptStateProjection {
  /** 投影所属 Agent id（自校验：跨 Agent 的 diff 是调用方 bug → rebase） */
  agentId: string;
  /** 投影规则版本（CTX-05：`vars_update` 写入规则版本，防旧会话复用全员基线） */
  projectionRuleVersion?: string;
  /** `vars_update` 角色分层归属（角色名 → detail / present / roster；非 vars_update 缺席） */
  characterTiers?: Record<string, VarsUpdateCharacterTier>;
  /** 角色基础字段：角色名 → 字段名 → 值（不含资源 / 集合 / customFields） */
  characters: Record<string, Record<string, unknown>>;
  /** 角色资源：角色名 → 资源字段名 → 数值（hp/maxHp/mp/maxMp/sp/maxSp） */
  resources: Record<string, Record<string, number>>;
  /** 背包物品：角色名 → 物品名 → 整元素投影 */
  inventory: Record<string, Record<string, unknown>>;
  /** 技能：角色名 → 技能名 → 整元素投影 */
  skills: Record<string, Record<string, unknown>>;
  /** 状态效果：角色名 → 效果名 → 整元素投影 */
  statusEffects: Record<string, Record<string, unknown>>;
  /** 任务：任务名 → 整元素投影 */
  quests: Record<string, unknown>;
  /** 好感度：角色名 → 数值 */
  affections: Record<string, number>;
  /** 叙事变量：变量全名（含命名空间点号，如 `sys.天气`）→ 值 */
  variables: Record<string, unknown>;
  /** 游戏时间：时间字段 → 值；null = 无时钟 */
  time: Record<string, string | number> | null;
  /** 剧情进度快照（PLOT_EVENTS 的 active/pending 摘要）；null = 无剧情进度 */
  plot: unknown;
  /** 地图上下文快照（派生态 + 事实态 + 天气）；null = 未启用地图 */
  map: unknown;
  /** 动态世界书求值结果（整块 upsert 的 value）；null = 无动态区 */
  loreDynamic: string | null;
  /** 记忆条目：记忆 id → 整元素投影（剥离 AI 不可见字段） */
  memories: Record<string, unknown>;
  /** 历史消息（含 id —— append cursor 依据；只保留 AI 可见字段） */
  narrative: Array<Pick<ChatMessage, 'id' | 'role' | 'content'>>;
  /** 主角命运点数（SaveProfile.fp）；null = 未供值（不产 delta） */
  fate: number | null;
}

// ═══════════════════════════════════════════════════════════
// 常量
// ═══════════════════════════════════════════════════════════

/** 角色基础字段投影时排除的顶层键（资源 / 集合 / 内部 id / 自由扩展） */
const CHARACTER_BASE_EXCLUDED: ReadonlySet<string> = new Set([
  'id',
  'saveId',
  'name', // name 是 owner 索引，不重复 set
  'hp',
  'maxHp',
  'mp',
  'maxMp',
  'sp',
  'maxSp',
  'skills',
  'inventory',
  'statusEffects',
  'customFields',
  'definition',
  'introducedBy',
]);

/** 资源 scope 的字段（与 CharacterState 资源区一一对应） */
const RESOURCE_FIELDS = ['hp', 'maxHp', 'mp', 'maxMp', 'sp', 'maxSp'] as const;

/** 时间 scope 的字段（GameTime 六个标量 + 纪元标签） */
const TIME_FIELDS = ['era', 'year', 'month', 'day', 'weekday', 'hour', 'minute'] as const;

/** 地图整块 upsert 的固定 name */
const MAP_BLOCK_NAME = 'context';
/** 动态世界书整块 upsert 的固定 name */
const LORE_DYNAMIC_BLOCK_NAME = 'dynamic';

// ═══════════════════════════════════════════════════════════
// 纯函数工具
// ═══════════════════════════════════════════════════════════

/** 纯对象判定（排除 null / 数组 / Date 等宿主对象） */
function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value) as object | null;
  return proto === Object.prototype || proto === null;
}

/** 自有可枚举键检查（防御原型污染键 `__proto__` 之类，绝不当作路径） */
function hasOwn(obj: object | null | undefined, key: string): boolean {
  return obj != null && Object.prototype.hasOwnProperty.call(obj, key);
}

/** 两数组的并集（保序、去重） */
function union<T>(a: readonly T[], b: readonly T[]): T[] {
  return Array.from(new Set([...a, ...b]));
}

/**
 * 规范化内容深比较（设计 §7.3：禁止用对象引用判断变化）。
 *
 * - 原始值 `===`；NaN 视为相等。
 * - 数组：长度 + 逐元素深比较（顺序有语义，**但集合在归一化成 Map 之前不经过这里**）。
 * - 纯对象：键集合相同 + 逐值深比较（键序无关）。
 * - 其余（宿主对象 / 函数等）：按 `===`（投影数据是 JSON-ish，出现即越界）。
 */
function deepEqualValues(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a === 'number' && typeof b === 'number' && Number.isNaN(a) && Number.isNaN(b)) {
    return true;
  }

  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b)) return false;
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i += 1) {
      if (!deepEqualValues(a[i], b[i])) return false;
    }
    return true;
  }

  if (isPlainObject(a) && isPlainObject(b)) {
    const keys = Object.keys(a);
    if (keys.length !== Object.keys(b).length) return false;
    for (const key of keys) {
      if (!hasOwn(b, key)) return false;
      if (!deepEqualValues(a[key], b[key])) return false;
    }
    return true;
  }

  return false;
}

/**
 * 递归把对象键排序，产出字节稳定的 JSON 值（供渲染时保证「相同输入多次渲染字节一致」）。
 * 只做纯数据的键排序，不改数组顺序、不改值本身。
 */
function normalizeForJson(value: unknown): unknown {
  if (Array.isArray(value)) return value.map((item) => normalizeForJson(item));
  if (isPlainObject(value)) {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value).sort()) {
      out[key] = normalizeForJson(value[key]);
    }
    return out;
  }
  return value;
}

/** 字符串比较（排序用） */
function cmpString(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** 取 op 的排序字段：只有 `set` 有 field，其余空串 */
function opSortField(op: PromptDeltaOp): string {
  return op.op === 'set' ? op.field : '';
}

/** op 的 scope / owner / name 取法（rebase 无这些字段，作哨兵值） */
function opScopeOf(op: PromptDeltaOp): string {
  return op.op === 'rebase' ? '~rebase' : op.scope;
}
function opOwnerOf(op: PromptDeltaOp): string {
  return op.op === 'rebase' ? '' : (op.owner ?? '');
}
function opNameOf(op: PromptDeltaOp): string {
  return op.op === 'rebase' ? '' : (op.name ?? '');
}

/**
 * op 固定排序：scope → owner → name → field（设计 §7.2「按固定 scope、owner、name、field
 * 排序后用 JSON 序列化」）。同 key 的相对序无关紧要（不会重复），保持稳定即可。
 */
function compareOps(a: PromptDeltaOp, b: PromptDeltaOp): number {
  return (
    cmpString(opScopeOf(a), opScopeOf(b)) ||
    cmpString(opOwnerOf(a), opOwnerOf(b)) ||
    cmpString(opNameOf(a), opNameOf(b)) ||
    cmpString(opSortField(a), opSortField(b))
  );
}

/**
 * 把带 `name` 键的元素数组按逻辑名字归一化成 Map（重复名字沿用上游「稳定取最早」，
 * 不做恢复系统 —— 设计 §7.3）。无名（空串）元素不投影。
 */
function toNameMap<T extends { name: string }>(
  items: readonly T[],
  project: (item: T) => unknown,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const item of items) {
    const key = item.name;
    if (key === '') continue;
    if (!hasOwn(out, key)) out[key] = project(item);
  }
  return out;
}

// ═══════════════════════════════════════════════════════════
// 投影（projectPromptState）
// ═══════════════════════════════════════════════════════════

/** 角色基础字段投影：顶层键 - 排除集（资源/集合/内部 id/自由扩展） */
function projectCharacterBase(character: CharacterState): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const source = character as unknown as Record<string, unknown>;
  for (const key of Object.keys(source)) {
    if (CHARACTER_BASE_EXCLUDED.has(key)) continue;
    out[key] = source[key];
  }
  return out;
}

/** 背包物品整元素投影：剥离 deprecated 内部 id，其余整元素保留（T1 不细分内部字段） */
function projectInventoryItem(item: InventoryItem): unknown {
  const { id: _internalId, ...rest } = item;
  return rest;
}

/** 技能整元素投影：同上 */
function projectSkill(skill: Skill): unknown {
  const { id: _internalId, ...rest } = skill;
  return rest;
}

/** 状态效果整元素投影：同上 */
function projectStatusEffect(effect: StatusEffect): unknown {
  const { id: _internalId, ...rest } = effect;
  return rest;
}

/** 记忆整元素投影：剥离 AI 不可见字段（embedding 向量 / 暗线 / 召回索引） */
function projectMemory(memory: MemoryRecord): unknown {
  return {
    id: memory.id,
    timeRange: memory.timeRange,
    importance: memory.importance,
    content: memory.content,
  };
}

/**
 * 叙事变量扁平化：`variables` 是命名空间嵌套（`{ user: {...}, sys: {...} }`），
 * 摊平成 `变量全名（ns.key）→ 值`。键名自身含点号/方括号时仍作为完整名字，不转义。
 */
function flattenVariables(variables: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const ns of Object.keys(variables)) {
    const value = variables[ns];
    if (isPlainObject(value)) {
      for (const key of Object.keys(value)) {
        out[`${ns}.${key}`] = value[key];
      }
    } else {
      out[ns] = value;
    }
  }
  return out;
}

/**
 * 生成读取型投影（设计 §7.1 / 计划 §5）。
 *
 * @param agentId             投影所属 Agent id（T2 传 session 的 agentId，供自校验）
 * @param context             当前 AgentContext（权威状态；读 `history` 需含消息 id）
 * @param renderedDynamicLore 动态世界书本 pass 的 EJS 求值结果（空串 = 无动态区）
 */
export function projectPromptState(
  agentId: string,
  context: AgentContext,
  renderedDynamicLore: string,
): PromptStateProjection {
  const characters: Record<string, Record<string, unknown>> = {};
  const resources: Record<string, Record<string, number>> = {};
  const inventory: Record<string, Record<string, unknown>> = {};
  const skills: Record<string, Record<string, unknown>> = {};
  const statusEffects: Record<string, Record<string, unknown>> = {};

  // characterId → 角色名（affections 的键是 id，AI 只认名字 —— 设计不变量 8）
  const nameById = new Map<string, string>();
  const isVarsUpdate = agentId === 'vars_update';
  const visibilityPlan = isVarsUpdate ? resolveVarsUpdateVisibility(context) : null;
  const characterTiers: Record<string, VarsUpdateCharacterTier> | undefined = isVarsUpdate
    ? {}
    : undefined;

  for (const character of context.characters ?? []) {
    if (character.name === '') continue;
    if (!nameById.has(character.id)) nameById.set(character.id, character.name);

    if (visibilityPlan && characterTiers) {
      const tier = visibilityPlan.tierByName.get(character.name) ?? 'roster';
      characterTiers[character.name] = tier;
      if (tier === 'detail') {
        characters[character.name] = projectVarsUpdateDetailFields(character);
        resources[character.name] = {
          hp: character.hp,
          maxHp: character.maxHp,
          mp: character.mp,
          maxMp: character.maxMp,
          sp: character.sp,
          maxSp: character.maxSp,
        };
        inventory[character.name] = toNameMap(character.inventory ?? [], projectInventoryItem);
        skills[character.name] = toNameMap(character.skills ?? [], projectSkill);
        statusEffects[character.name] = toNameMap(
          character.statusEffects ?? [],
          projectStatusEffect,
        );
      } else if (tier === 'present') {
        characters[character.name] = projectVarsUpdatePresentFields(character);
        resources[character.name] = {
          hp: character.hp,
          maxHp: character.maxHp,
          mp: character.mp,
          maxMp: character.maxMp,
          sp: character.sp,
          maxSp: character.maxSp,
        };
        statusEffects[character.name] = toNameMap(
          character.statusEffects ?? [],
          projectVarsUpdatePresentStatusSummary,
        );
      } else {
        characters[character.name] = projectVarsUpdateRosterFields(character);
      }
      continue;
    }

    characters[character.name] = projectCharacterBase(character);
    resources[character.name] = {
      hp: character.hp,
      maxHp: character.maxHp,
      mp: character.mp,
      maxMp: character.maxMp,
      sp: character.sp,
      maxSp: character.maxSp,
    };
    inventory[character.name] = toNameMap(character.inventory ?? [], projectInventoryItem);
    skills[character.name] = toNameMap(character.skills ?? [], projectSkill);
    statusEffects[character.name] = toNameMap(character.statusEffects ?? [], projectStatusEffect);
  }

  const quests: Record<string, unknown> = {};
  for (const [name, quest] of Object.entries(context.quests ?? {})) {
    if (name === '') continue;
    quests[name] = quest;
  }

  const affections: Record<string, number> = {};
  for (const [characterKey, value] of Object.entries(context.affections ?? {})) {
    const name =
      nameById.get(characterKey) ?? (hasOwn(characters, characterKey) ? characterKey : undefined);
    if (name === undefined) continue;
    if (characterTiers && characterTiers[name] !== 'detail') continue;
    affections[name] = value;
  }

  // 剧情进度快照：active/pending 事件按 order 排序的 `{title, status}` 摘要（标量 set 的 value）
  const plotEvents = (context.plotEvents ?? [])
    .filter((e) => e.status === 'active' || e.status === 'pending')
    .sort((a, b) => a.order - b.order)
    .map((e) => ({ title: e.title, status: e.status }));
  // 🧵 主线细化层（2026-09-09）：节点快照并入同一 plot scope —— 持久节点走 plot（baseline 与
  // delta 字段语义一致；快照数据面由 buildPlotThreadSnapshot 定序、稳定字节）。
  // 只投影「账务/寻址」子集（name/status/thread/visibility）；motive/gist 等叙事字段由
  // 富块部分（buildPlotContextBlock）在基线轮全量给出，这里保持 delta 轻量。
  // 🔴 未揭示节点对 pre/post 可见是既定设计（防剧透只在 UI/dispatcher 面），
  //    此投影只消费 context.plotThreadFlags（game-pipeline 供值），resolver 不自己读库。
  const threadEntries = context.plotThreadFlags
    ? buildPlotThreadSnapshot(context.plotThreadFlags, 0).entries.map((e) => ({
        name: e.name,
        status: e.status,
        thread: e.thread,
        visibility: e.visibility,
      }))
    : null;
  const plot: unknown =
    plotEvents.length > 0 || threadEntries !== null
      ? { events: plotEvents, threads: threadEntries }
      : null;

  // 地图上下文：派生态 + 事实态 + 天气（原始数据快照，整块 upsert；渲染归 T2/resolver）
  const hasWeather = typeof context.weather === 'string' && context.weather.trim() !== '';
  const map: unknown =
    context.mapFlags !== undefined || context.mapFacts !== undefined || hasWeather
      ? {
          flags: context.mapFlags ?? null,
          facts: context.mapFacts ?? null,
          weather: context.weather ?? null,
        }
      : null;

  const memories: Record<string, unknown> = {};
  for (const memory of context.memories ?? []) {
    if (memory.id === '') continue;
    if (!hasOwn(memories, memory.id)) memories[memory.id] = projectMemory(memory);
  }

  const narrative = (context.history ?? []).map((m) => ({
    id: m.id,
    role: m.role,
    content: m.content,
  }));

  const loreDynamic = renderedDynamicLore.trim() === '' ? null : renderedDynamicLore;

  // 主角命运点数（SaveProfile.fp 的只读投影来源：`ctx.statData.命运点数`）。
  // 只给主角，与 CHARACTER_STATE 里追加的那一行同源，保证 baseline 与 delta 一致。
  const fpRaw = context.statData?.['命运点数'];
  const fate = typeof fpRaw === 'number' ? fpRaw : null;

  return {
    agentId,
    ...(isVarsUpdate
      ? {
          projectionRuleVersion: VARS_UPDATE_PROJECTION_RULE_VERSION,
          characterTiers,
        }
      : {}),
    characters,
    resources,
    inventory,
    skills,
    statusEffects,
    quests,
    affections,
    variables: flattenVariables(context.variables ?? {}),
    time: context.gameTime
      ? {
          era: context.gameTime.era,
          year: context.gameTime.year,
          month: context.gameTime.month,
          day: context.gameTime.day,
          weekday: context.gameTime.weekday,
          hour: context.gameTime.hour,
          minute: context.gameTime.minute,
        }
      : null,
    plot,
    map,
    loreDynamic,
    memories,
    narrative,
    fate,
  };
}

// ═══════════════════════════════════════════════════════════
// 纯 diff（diffPromptState）
// ═══════════════════════════════════════════════════════════

/**
 * NARRATIVE append cursor（设计 §7.4）：previous 的历史必须是 current 的**纯前缀**
 * （同 id、同 role、同 content 逐条相等）。是 → 只对新消息产 upsert；否 → 只返回
 * rebase 控制信号，不产伪 delta。
 */
function diffNarrative(
  previous: PromptStateProjection['narrative'],
  current: PromptStateProjection['narrative'],
  out: PromptDeltaOp[],
): boolean {
  const prefixLength = previous.length;
  if (current.length < prefixLength) {
    // 历史变短 = 被删除 / historyLayers 收窄 → 前缀被改，必须重基线
    out.push({ op: 'rebase', reason: 'narrative_truncated' });
    return false;
  }
  for (let i = 0; i < prefixLength; i += 1) {
    const prev = previous[i];
    const cur = current[i];
    if (prev.id !== cur.id || prev.role !== cur.role || prev.content !== cur.content) {
      // 已表示消息被修改或重排（含中间插入）→ 必须重基线
      out.push({ op: 'rebase', reason: 'narrative_changed' });
      return false;
    }
  }
  for (let i = prefixLength; i < current.length; i += 1) {
    const message = current[i];
    out.push({
      op: 'upsert',
      scope: 'narrative',
      name: message.id,
      value: { role: message.role, content: message.content },
    });
  }
  return true;
}

/** 角色基础字段 diff：标量 set（新增角色发全字段；消失/字段消失不产 op —— remove 只按名寻址） */
function diffCharacterFields(
  previous: PromptStateProjection['characters'],
  current: PromptStateProjection['characters'],
  out: PromptDeltaOp[],
): void {
  for (const name of union(Object.keys(previous), Object.keys(current))) {
    const prevFields = previous[name];
    const curFields = current[name];
    if (prevFields === undefined && curFields !== undefined) {
      for (const field of Object.keys(curFields)) {
        out.push({ op: 'set', scope: 'character', owner: name, field, value: curFields[field] });
      }
    } else if (prevFields !== undefined && curFields !== undefined) {
      for (const field of Object.keys(curFields)) {
        if (!hasOwn(prevFields, field) || !deepEqualValues(prevFields[field], curFields[field])) {
          out.push({ op: 'set', scope: 'character', owner: name, field, value: curFields[field] });
        }
      }
    }
  }
}

/** 角色资源 diff：hp/mp/sp 标量 set（与基础字段分开 —— 资源变化不重发整名角色） */
function diffResources(
  previous: PromptStateProjection['resources'],
  current: PromptStateProjection['resources'],
  out: PromptDeltaOp[],
): void {
  for (const name of union(Object.keys(previous), Object.keys(current))) {
    const prevRes = previous[name];
    const curRes = current[name];
    if (prevRes === undefined && curRes !== undefined) {
      for (const field of RESOURCE_FIELDS) {
        out.push({ op: 'set', scope: 'resource', owner: name, field, value: curRes[field] });
      }
    } else if (prevRes !== undefined && curRes !== undefined) {
      for (const field of RESOURCE_FIELDS) {
        const prevValue = prevRes[field];
        const curValue = curRes[field];
        if (curValue !== prevValue) {
          out.push({ op: 'set', scope: 'resource', owner: name, field, value: curValue });
        }
      }
    }
  }
}

/**
 * 按 (owner, name) 寻址的集合元素 diff（技能/物品/状态效果/任务/记忆共用）：
 * 先归一化成 Map，再新增 → upsert、内容变化 → upsert、消失 → remove。顺序无关。
 */
function diffNameKeyedElements(
  scope: PromptScope,
  previous: Record<string, unknown>,
  current: Record<string, unknown>,
  owner: string | undefined,
  out: PromptDeltaOp[],
): void {
  for (const name of union(Object.keys(previous), Object.keys(current))) {
    const prevHas = hasOwn(previous, name);
    const curHas = hasOwn(current, name);
    if (prevHas && curHas) {
      if (!deepEqualValues(previous[name], current[name])) {
        out.push({ op: 'upsert', scope, owner, name, value: current[name] });
      }
    } else if (curHas && !prevHas) {
      out.push({ op: 'upsert', scope, owner, name, value: current[name] });
    } else if (prevHas && !curHas) {
      out.push({ op: 'remove', scope, owner, name });
    }
  }
}

/** 好感度 diff：标量 set（owner=角色名） */
function diffAffections(
  previous: PromptStateProjection['affections'],
  current: PromptStateProjection['affections'],
  out: PromptDeltaOp[],
): void {
  for (const name of union(Object.keys(previous), Object.keys(current))) {
    const prevValue = previous[name];
    const curValue = current[name];
    if (curValue !== undefined && curValue !== prevValue) {
      out.push({ op: 'set', scope: 'affection', owner: name, field: 'value', value: curValue });
    }
  }
}

/** 叙事变量 diff：标量 set / 按名 remove（名字含点号/方括号时只是 JSON 值，不拼路径） */
function diffVariables(
  previous: PromptStateProjection['variables'],
  current: PromptStateProjection['variables'],
  out: PromptDeltaOp[],
): void {
  for (const name of union(Object.keys(previous), Object.keys(current))) {
    const prevHas = hasOwn(previous, name);
    const curHas = hasOwn(current, name);
    if (prevHas && curHas) {
      if (!deepEqualValues(previous[name], current[name])) {
        out.push({ op: 'set', scope: 'variable', name, field: 'value', value: current[name] });
      }
    } else if (curHas && !prevHas) {
      out.push({ op: 'set', scope: 'variable', name, field: 'value', value: current[name] });
    } else if (prevHas && !curHas) {
      out.push({ op: 'remove', scope: 'variable', name });
    }
  }
}

/** 游戏时间 diff：逐字段标量 set */
function diffTime(
  previous: PromptStateProjection['time'],
  current: PromptStateProjection['time'],
  out: PromptDeltaOp[],
): void {
  if (previous === null && current === null) return;
  if (previous !== null && current !== null) {
    for (const field of TIME_FIELDS) {
      const prevValue = previous[field];
      const curValue = current[field];
      if (curValue !== prevValue) {
        out.push({ op: 'set', scope: 'time', field, value: curValue });
      }
    }
    return;
  }
  if (current !== null) {
    for (const field of TIME_FIELDS) {
      out.push({ op: 'set', scope: 'time', field, value: current[field] });
    }
  }
  // 有 → 无：时间不会消失，不产 op
}

/**
 * 对两份投影做纯 diff（设计 §7.2 / 计划 §5）。
 *
 * 顺序：
 * 1. `agentId` 自校验（跨 Agent 是调用方 bug → rebase）。
 * 2. NARRATIVE append cursor（异常 → 只返回 rebase 信号）。
 * 3. 角色基础字段 / 资源 → set。
 * 4. 技能/物品/状态效果/任务/记忆 → 按 (owner,name) 整元素 upsert/remove。
 * 5. 好感度 / 变量 / 时间 → set。
 * 6. 剧情进度 → 标量 set；地图 / 动态世界书 → 整块 upsert/remove。
 */
/** 将状态效果投影收敛为 present 摘要形态（用于 detail → present 过渡比对，避免无变化误发） */
function toPresentStatusSummaryView(
  effects: Record<string, unknown> | undefined,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [name, raw] of Object.entries(effects ?? {})) {
    if (!isPlainObject(raw)) continue;
    const summary: Record<string, unknown> = {
      name: raw.name ?? name,
      category: raw.category,
      remainingTime: raw.remainingTime,
      timeUnit: raw.timeUnit,
    };
    if (raw.durationText) summary.durationText = raw.durationText;
    out[name] = summary;
  }
  return out;
}

/**
 * CTX-05 分层角色 diff（仅用于带 `characterTiers` 的 `vars_update` 投影）：
 * - 角色消失/改名：对旧名发 `remove(scope='character')`，新名走全量下发，不留幽灵角色。
 * - 首次进入或重返 `detail`：下发 `detailScope(status='entered')` + 当前全部可修改字段/资源/背包/技能/状态/好感快照。
 * - 退出 `detail`（降为 `present` 或 `roster`）：显式下发 `detailScope(status='revoked')` 撤销旧详情有效性，
 *   不发伪 `remove` 误导模型以为物品/技能被删除，同时继续 diff 保留档位的字段变化。
 * - `present` ↔ `roster` 切换：入场补发在场字段与资源，离场发降级撤销声明。
 * - 同档位保持：正常最小字段/集合 diff。
 */
function diffTieredCharacterState(
  previous: PromptStateProjection,
  current: PromptStateProjection,
  out: PromptDeltaOp[],
): void {
  const prevTiers = previous.characterTiers ?? {};
  const curTiers = current.characterTiers ?? {};

  const emitFullDetailSnapshot = (
    name: string,
    previousTier: VarsUpdateCharacterTier | undefined,
  ): void => {
    const curFields = current.characters[name] ?? {};
    const curRes = current.resources[name];
    const curInv = current.inventory[name] ?? {};
    const curSkills = current.skills[name] ?? {};
    const curEffects = current.statusEffects[name] ?? {};
    const curAffection = current.affections[name];

    out.push({
      op: 'set',
      scope: 'character',
      owner: name,
      field: 'detailScope',
      value: {
        tier: 'detail',
        status: 'entered',
        ...(previousTier ? { previousTier } : {}),
        inventoryCount: Object.keys(curInv).length,
        skillCount: Object.keys(curSkills).length,
        statusEffectCount: Object.keys(curEffects).length,
        note: '角色进入详情范围，以下为最新完整可修改状态快照',
      },
    });

    out.push({
      op: 'upsert',
      scope: 'character',
      name,
      value: curFields,
    });
    if (curRes) {
      out.push({
        op: 'upsert',
        scope: 'resource',
        name,
        value: curRes,
      });
    }
    for (const itemName of Object.keys(curInv)) {
      out.push({
        op: 'upsert',
        scope: 'inventory',
        owner: name,
        name: itemName,
        value: curInv[itemName],
      });
    }
    for (const skillName of Object.keys(curSkills)) {
      out.push({
        op: 'upsert',
        scope: 'skill',
        owner: name,
        name: skillName,
        value: curSkills[skillName],
      });
    }
    for (const effectName of Object.keys(curEffects)) {
      out.push({
        op: 'upsert',
        scope: 'status_effect',
        owner: name,
        name: effectName,
        value: curEffects[effectName],
      });
    }
    if (curAffection !== undefined) {
      out.push({ op: 'set', scope: 'affection', owner: name, field: 'value', value: curAffection });
    }
  };

  for (const name of union(Object.keys(prevTiers), Object.keys(curTiers))) {
    const prevTier = prevTiers[name];
    const curTier = curTiers[name];

    // Case 1: 角色消失或已改名（旧名移除）
    if (prevTier !== undefined && curTier === undefined) {
      out.push({ op: 'remove', scope: 'character', name });
      continue;
    }

    // Case 2: 新角色或改名后的新名
    if (prevTier === undefined && curTier !== undefined) {
      if (curTier === 'detail') {
        emitFullDetailSnapshot(name, undefined);
      } else {
        const curFields = current.characters[name] ?? {};
        for (const field of Object.keys(curFields)) {
          out.push({ op: 'set', scope: 'character', owner: name, field, value: curFields[field] });
        }
        if (curTier === 'present') {
          const curRes = current.resources[name];
          if (curRes) {
            for (const field of RESOURCE_FIELDS) {
              out.push({ op: 'set', scope: 'resource', owner: name, field, value: curRes[field] });
            }
          }
          diffNameKeyedElements('status_effect', {}, current.statusEffects[name] ?? {}, name, out);
        }
      }
      continue;
    }

    if (prevTier === undefined || curTier === undefined) continue;

    // Case 3: 进入或重返 detail 范围 → 完整下发最新可修改快照
    if (prevTier !== 'detail' && curTier === 'detail') {
      emitFullDetailSnapshot(name, prevTier);
      continue;
    }

    // Case 4: 退出 detail 范围（detail → present 或 detail → roster）→ 显式撤销旧详情
    if (prevTier === 'detail' && curTier !== 'detail') {
      const revokedScopes =
        curTier === 'roster'
          ? ['character_detail', 'resource', 'inventory', 'skill', 'status_effect', 'affection']
          : ['character_detail', 'inventory', 'skill', 'status_effect_detail', 'affection'];
      out.push({
        op: 'set',
        scope: 'character',
        owner: name,
        field: 'detailScope',
        value: {
          tier: curTier,
          status: 'revoked',
          previousTier: 'detail',
          revokedScopes,
          note: '角色已退出详情范围：此前会话中该角色的详情字段、背包、技能、状态详情与好感度快照均已失效，请勿继续视为当前值；再次进入详情范围时将重新下发最新快照。',
        },
      });

      const prevFields = previous.characters[name] ?? {};
      const curFields = current.characters[name] ?? {};
      for (const field of Object.keys(curFields)) {
        if (!hasOwn(prevFields, field) || !deepEqualValues(prevFields[field], curFields[field])) {
          out.push({ op: 'set', scope: 'character', owner: name, field, value: curFields[field] });
        }
      }
      if (curTier === 'present') {
        const prevRes = previous.resources[name];
        const curRes = current.resources[name];
        if (prevRes && curRes) {
          for (const field of RESOURCE_FIELDS) {
            if (curRes[field] !== prevRes[field]) {
              out.push({ op: 'set', scope: 'resource', owner: name, field, value: curRes[field] });
            }
          }
        }
        diffNameKeyedElements(
          'status_effect',
          toPresentStatusSummaryView(previous.statusEffects[name]),
          current.statusEffects[name] ?? {},
          name,
          out,
        );
      }
      continue;
    }

    // Case 5: 普通离场角色进入在场摘要（roster → present）
    if (prevTier === 'roster' && curTier === 'present') {
      const prevFields = previous.characters[name] ?? {};
      const curFields = current.characters[name] ?? {};
      for (const field of Object.keys(curFields)) {
        if (!hasOwn(prevFields, field) || !deepEqualValues(prevFields[field], curFields[field])) {
          out.push({ op: 'set', scope: 'character', owner: name, field, value: curFields[field] });
        }
      }
      const curRes = current.resources[name];
      if (curRes) {
        for (const field of RESOURCE_FIELDS) {
          out.push({ op: 'set', scope: 'resource', owner: name, field, value: curRes[field] });
        }
      }
      diffNameKeyedElements('status_effect', {}, current.statusEffects[name] ?? {}, name, out);
      continue;
    }

    // Case 6: 普通在场角色离场降为名册（present → roster）
    if (prevTier === 'present' && curTier === 'roster') {
      out.push({
        op: 'set',
        scope: 'character',
        owner: name,
        field: 'detailScope',
        value: {
          tier: 'roster',
          status: 'revoked',
          previousTier: 'present',
          revokedScopes: ['present_summary', 'resource', 'status_effect'],
          note: '角色已离场降为名册摘要：此前在场资源与状态摘要已失效，请勿继续视为当前值。',
        },
      });
      const prevFields = previous.characters[name] ?? {};
      const curFields = current.characters[name] ?? {};
      for (const field of Object.keys(curFields)) {
        if (!hasOwn(prevFields, field) || !deepEqualValues(prevFields[field], curFields[field])) {
          out.push({ op: 'set', scope: 'character', owner: name, field, value: curFields[field] });
        }
      }
      continue;
    }

    // Case 7: 档位未变（detail→detail / present→present / roster→roster），正常最小 diff
    const prevFields = previous.characters[name] ?? {};
    const curFields = current.characters[name] ?? {};
    for (const field of Object.keys(curFields)) {
      if (!hasOwn(prevFields, field) || !deepEqualValues(prevFields[field], curFields[field])) {
        out.push({ op: 'set', scope: 'character', owner: name, field, value: curFields[field] });
      }
    }
    if (curTier === 'detail' || curTier === 'present') {
      const prevRes = previous.resources[name];
      const curRes = current.resources[name];
      if (prevRes === undefined && curRes !== undefined) {
        for (const field of RESOURCE_FIELDS) {
          out.push({ op: 'set', scope: 'resource', owner: name, field, value: curRes[field] });
        }
      } else if (prevRes !== undefined && curRes !== undefined) {
        for (const field of RESOURCE_FIELDS) {
          if (curRes[field] !== prevRes[field]) {
            out.push({ op: 'set', scope: 'resource', owner: name, field, value: curRes[field] });
          }
        }
      }
      diffNameKeyedElements(
        'status_effect',
        previous.statusEffects[name] ?? {},
        current.statusEffects[name] ?? {},
        name,
        out,
      );
    }
    if (curTier === 'detail') {
      diffNameKeyedElements(
        'inventory',
        previous.inventory[name] ?? {},
        current.inventory[name] ?? {},
        name,
        out,
      );
      diffNameKeyedElements(
        'skill',
        previous.skills[name] ?? {},
        current.skills[name] ?? {},
        name,
        out,
      );
      const prevAff = previous.affections[name];
      const curAff = current.affections[name];
      if (curAff !== undefined && curAff !== prevAff) {
        out.push({ op: 'set', scope: 'affection', owner: name, field: 'value', value: curAff });
      }
    }
  }
}

export function diffPromptState(
  previous: PromptStateProjection,
  current: PromptStateProjection,
): PromptDeltaOp[] {
  const out: PromptDeltaOp[] = [];

  if (previous.agentId !== current.agentId) {
    return [{ op: 'rebase', reason: 'agent_changed' }];
  }

  if (
    (previous.projectionRuleVersion ?? '') !== (current.projectionRuleVersion ?? '') ||
    (previous.characterTiers !== undefined) !== (current.characterTiers !== undefined)
  ) {
    return [{ op: 'rebase', reason: 'projection_rule_changed' }];
  }

  if (!diffNarrative(previous.narrative, current.narrative, out)) {
    return out; // 只含 rebase 信号，不继续产伪 delta
  }

  if (previous.characterTiers !== undefined && current.characterTiers !== undefined) {
    diffTieredCharacterState(previous, current, out);
  } else {
    diffCharacterFields(previous.characters, current.characters, out);
    diffResources(previous.resources, current.resources, out);

    for (const owner of union(Object.keys(previous.inventory), Object.keys(current.inventory))) {
      diffNameKeyedElements(
        'inventory',
        previous.inventory[owner] ?? {},
        current.inventory[owner] ?? {},
        owner,
        out,
      );
    }
    for (const owner of union(Object.keys(previous.skills), Object.keys(current.skills))) {
      diffNameKeyedElements(
        'skill',
        previous.skills[owner] ?? {},
        current.skills[owner] ?? {},
        owner,
        out,
      );
    }
    for (const owner of union(
      Object.keys(previous.statusEffects),
      Object.keys(current.statusEffects),
    )) {
      diffNameKeyedElements(
        'status_effect',
        previous.statusEffects[owner] ?? {},
        current.statusEffects[owner] ?? {},
        owner,
        out,
      );
    }

    diffAffections(previous.affections, current.affections, out);
  }

  diffNameKeyedElements('quest', previous.quests, current.quests, undefined, out);

  // 记忆是一层结构（name=记忆 id，无 owner 维度）—— 与 quest 同形，不做两层遍历
  diffNameKeyedElements('memory', previous.memories, current.memories, undefined, out);

  diffVariables(previous.variables, current.variables, out);
  diffTime(previous.time, current.time, out);

  // 主角命运点数：标量 set（null ↔ number 也显式发，避免 delta 会话里保留旧值）。
  // `?? null` 兼容本字段引入前持久化的旧投影（fate=undefined）。
  const prevFate = previous.fate ?? null;
  const curFate = current.fate ?? null;
  if (prevFate !== curFate) {
    out.push({ op: 'set', scope: 'fate', field: '命运点数', value: curFate });
  }

  // 🔴 2026-09-09（🧵 主线细化）：plot 变化一律发 set —— 连「变回 null」也显式清空。
  //    旧实现只发非 null，模型（尤其 delta 会话里）会保留上一份节点视图，造成
  //    「事件线清空了、模型还以为有旧节点」的静默陈旧。
  if (!deepEqualValues(previous.plot, current.plot)) {
    out.push({ op: 'set', scope: 'plot', field: 'value', value: current.plot });
  }

  if (!deepEqualValues(previous.map, current.map)) {
    if (current.map !== null) {
      out.push({ op: 'upsert', scope: 'map', name: MAP_BLOCK_NAME, value: current.map });
    } else {
      out.push({ op: 'remove', scope: 'map', name: MAP_BLOCK_NAME });
    }
  }

  if (!deepEqualValues(previous.loreDynamic, current.loreDynamic)) {
    if (current.loreDynamic !== null) {
      out.push({
        op: 'upsert',
        scope: 'lore_dynamic',
        name: LORE_DYNAMIC_BLOCK_NAME,
        value: current.loreDynamic,
      });
    } else {
      out.push({ op: 'remove', scope: 'lore_dynamic', name: LORE_DYNAMIC_BLOCK_NAME });
    }
  }

  return out;
}

// ═══════════════════════════════════════════════════════════
// 渲染（renderPromptDelta）
// ═══════════════════════════════════════════════════════════

/**
 * 把 delta 序列化进 `<context_delta>` 外壳（设计 §6.2 / §7.2）。
 *
 * - 固定排序：scope → owner → name → field；value 递归按键排序，保证字节稳定。
 * - 每个 op 一行（`JSON.stringify` 后的完整 JSON 对象），便于 AI 解析与增量语义
 *   （同一 (scope, owner, name, field) 以 revision 最大者为当前值）。
 * - 空 ops → 返回空串（调用方应跳过本轮 delta 区块，不产生空标签）。
 * - 收到 `rebase` 控制信号 → 抛错：重基线信号只给 session assembler，不可渲染。
 */
export function renderPromptDelta(revision: number, ops: PromptDeltaOp[]): string {
  const dataOps = ops.filter((op) => op.op !== 'rebase');
  if (dataOps.length !== ops.length) {
    throw new Error(
      '[prompt-state-projection] renderPromptDelta 收到 rebase 控制信号 —— 调用方应先处理重基线，' +
        '不应把控制信号渲染进 context_delta',
    );
  }
  if (dataOps.length === 0) return '';

  const sorted = [...dataOps].sort(compareOps);
  const lines = sorted.map((op) => JSON.stringify(normalizeForJson(op)));
  return `<context_delta revision="${revision}">\n${lines.join('\n')}\n</context_delta>`;
}
