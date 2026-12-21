/**
 * SaveProfile — 存档档案管理 (Phase 4.6)
 *
 * 职责: FP 读写、交易审计、契约管理、成就/新闻管理
 * ADR-22: FP 是存档级元货币，独立于 CharacterState
 */

import type {
  SaveProfile,
  FPTransaction,
  FateContract,
  Achievement,
  NewsItem,
} from '../types/types';
import { getSaveProfile, saveSaveProfile, createDefaultSaveProfile } from '../persistence/database';
import { withSaveWriteLock } from './state-write-queue';
import type { PluginPromptInputs, PluginResult, PluginRunGuard } from '../types/types-plugin';
import { PLUGIN_LIMITS } from '../plugins/plugin-surface';

// ========== Profile CRUD ==========

/**
 * 读存档档案；不存在则**当场创建**。
 *
 * 🔴 `era` 只在「不存在 → 新建」那一支用得上（D9 盖章）：存量档案一律读自己那份，
 * 传什么都不会改写它。所以在读路径上忘了传 era 不会污染既有存档 ——
 * 只有存档创建那一次的调用方（捏人页）需要把内容侧的 era 交进来。
 */
export async function getProfile(saveId: string, era?: string): Promise<SaveProfile> {
  const existing = await getSaveProfile(saveId);
  if (existing) {
    // M5: 存量记录归一化 — M1 加的 variables 字段在旧 profile 上可能缺失（M1 终审备忘履约）
    if (existing.variables === undefined) existing.variables = {};
    return existing;
  }
  const created = createDefaultSaveProfile(saveId, era);
  await saveSaveProfile(created);
  return created;
}

export async function updateProfile(profile: SaveProfile): Promise<void> {
  await saveSaveProfile(profile);
}

// ========== 经验档位（简单/普通模式，2026-08-24） ==========

/**
 * 读存档经验档位 —— 旧存档（createDefaultSaveProfile 加字段前的存量行）缺 `experienceMode`
 * 时兜底 `'normal'`（普通）。唯一读取辅助，消费方（战斗经验分档 / 前端显示）统一走这里。
 */
export function getExperienceMode(profile: SaveProfile): 'normal' | 'easy' {
  return profile.experienceMode === 'easy' ? 'easy' : 'normal';
}

// ========== FP Operations ==========

export function getFP(profile: SaveProfile): number {
  return profile.fp;
}

export async function addFP(
  profile: SaveProfile,
  amount: number,
  reason: string,
  source: FPTransaction['source'] = 'other',
): Promise<SaveProfile> {
  if (amount <= 0) return profile;

  profile.fp += amount;
  profile.fpHistory.push({
    id: crypto.randomUUID(),
    timestamp: Date.now(),
    amount,
    reason,
    balance: profile.fp,
    source,
  });
  await updateProfile(profile);
  return profile;
}

export async function spendFP(
  profile: SaveProfile,
  amount: number,
  reason: string,
  source: FPTransaction['source'] = 'other',
): Promise<SaveProfile> {
  if (amount <= 0) return profile;
  if (profile.fp < amount) {
    throw new Error(`FP 不足: 需要 ${amount}, 当前 ${profile.fp}`);
  }

  profile.fp -= amount;
  profile.fpHistory.push({
    id: crypto.randomUUID(),
    timestamp: Date.now(),
    amount: -amount,
    reason,
    balance: profile.fp,
    source,
  });
  await updateProfile(profile);
  return profile;
}

export function canAffordFP(profile: SaveProfile, amount: number): boolean {
  return profile.fp >= amount;
}

// ========== Contracts ==========

export async function addContract(
  profile: SaveProfile,
  contract: Omit<FateContract, 'id' | 'createdAt'>,
): Promise<SaveProfile> {
  profile.contracts.push({
    ...contract,
    id: crypto.randomUUID(),
    createdAt: Date.now(),
  });
  await updateProfile(profile);
  return profile;
}

export function getContracts(profile: SaveProfile): FateContract[] {
  return profile.contracts;
}

export function getContractByTarget(
  profile: SaveProfile,
  targetId: string,
): FateContract | undefined {
  return profile.contracts.find((c) => c.targetId === targetId);
}

// ========== Achievements ==========

export async function addAchievement(
  profile: SaveProfile,
  achievement: Omit<Achievement, 'id' | 'unlockedAt'>,
): Promise<SaveProfile> {
  profile.achievements.push({
    ...achievement,
    id: crypto.randomUUID(),
    unlockedAt: Date.now(),
  });
  await updateProfile(profile);
  return profile;
}

// ========== News ==========

export async function addNews(
  profile: SaveProfile,
  news: Omit<NewsItem, 'id' | 'publishedAt' | 'read'>,
): Promise<SaveProfile> {
  profile.news.push({
    ...news,
    id: crypto.randomUUID(),
    publishedAt: Date.now(),
    read: false,
  });
  await updateProfile(profile);
  return profile;
}

/** 标记一条新闻已读 —— **只改内存不落库**（`markNewsRead` 的纯变更那一半，理由同 `setQuestInPlace`） */
function markNewsReadInPlace(profile: SaveProfile, newsId: string): void {
  const item = profile.news.find((n) => n.id === newsId);
  if (item) item.read = true;
}

export async function markNewsRead(profile: SaveProfile, newsId: string): Promise<SaveProfile> {
  markNewsReadInPlace(profile, newsId);
  await updateProfile(profile);
  return profile;
}

// ═══════════════════════════════════════════════════════════
// P1-09 UI 辅助字段的持久化入口（**锁内窄字段读-改-写**）
// ═══════════════════════════════════════════════════════════

/**
 * 焦点任务落库（`focusQuest`，QuestsPanel 的下拉选择）。
 *
 * 🔴 **两件事缺一不可，各挡一种败法**（2026-08-17 评审补，提交级缓存落地后暴露）：
 *
 *   ① **进写队列**（`withSaveWriteLock`）—— 与 `commitChatState` 那一段串行。
 *      不进队列时，这个写有可能落在提交的读-改-写中间，被出口那一次整档 flush 直接盖掉。
 *      （缓存之前每个补丁各自重读一次库，UI 的写被顺带吸收了 —— 那是**巧合**不是设计，
 *      读收进作用域之后这层意外保护就没有了。）
 *   ② **锁内重新读一份新鲜的 profile，只改那一个字段** —— 只加锁而拿着 UI 手里那份
 *      陈旧整档写回去，照样会把提交刚落的 fp/任务/变量全抹回旧值。锁解决的是交错，
 *      解决不了陈旧；真正的修法是这次**锁内的重读**。
 *
 * 语义仍是 P1-09 那条受控例外：UI 辅助字段，**失败不致命**（调用方 try/catch 记一条日志即可，
 * 别弹窗打断游玩）。AI 产生的 SaveProfile 变更照旧走 `vars_update`，不在此例外内。
 */
export async function persistFocusQuest(saveId: string, questName: string): Promise<void> {
  await withSaveWriteLock(saveId, async () => {
    const fresh = await getProfile(saveId);
    fresh.focusQuest = questName;
    await updateProfile(fresh);
  });
}

/**
 * 新闻已读标记落库（`news[].read`，ScenePanel 展开一条世界消息）。
 *
 * 两条铁律与 `persistFocusQuest` 同源（进队列 + 锁内重读窄改），此处只改中选那一条新闻的
 * `read` 标志：整档写回去会把提交期间新增的新闻/FP/任务一起抹掉。
 * 库里没有这个 id（快照回退把它撤掉了）时**静默不改**，与 `markNewsRead` 同口径。
 */
export async function persistNewsRead(saveId: string, newsId: string): Promise<void> {
  await withSaveWriteLock(saveId, async () => {
    const fresh = await getProfile(saveId);
    markNewsReadInPlace(fresh, newsId);
    await updateProfile(fresh);
  });
}

/**
 * 经验档位落库（`experienceMode`，设置页/游戏内「简单/普通」切换）。
 *
 * 两条铁律与 `persistFocusQuest` 同源（进写队列 + 锁内重读窄改，2026-08-17 评审补）：
 * ① 进 `withSaveWriteLock` 与 `commitChatState` 串行 —— 不进队列会被出口那次整档 flush 盖掉；
 * ② 锁内重读一份新鲜 profile、只改这一个字段 —— 拿 UI 手里那份陈旧整档写回去会抹掉提交刚落的
 *    fp/任务/变量。语义仍是 P1-09 那条受控例外：UI 辅助字段，失败不致命（调用方 try/catch）。
 */
export async function persistExperienceMode(
  saveId: string,
  mode: 'normal' | 'easy',
): Promise<void> {
  await withSaveWriteLock(saveId, async () => {
    const fresh = await getProfile(saveId);
    fresh.experienceMode = mode === 'easy' ? 'easy' : 'normal';
    await updateProfile(fresh);
  });
}

/**
 * 手动标记一个任务的状态（QuestsPanel 的「标记完成」）。
 *
 * 两条铁律与 `persistFocusQuest` 同源（进队列 + 锁内重读窄改），此处只改那一个任务的
 * `status` 字段：整档写回去会把提交期间落下的 fp / 变量 / 新闻一起抹掉。
 * 库里没有这个名字（快照回退把它撤掉了）时**静默跳过**，不抛。
 * AI 产生的任务状态变更仍走 `vars_update`，不经此入口。
 */
export async function persistQuestStatus(
  saveId: string,
  questName: string,
  status: string,
): Promise<void> {
  await withSaveWriteLock(saveId, async () => {
    const fresh = await getProfile(saveId);
    if (fresh.quests[questName]) fresh.quests[questName].status = status;
    await updateProfile(fresh);
  });
}

/**
 * 手动删除一个任务（QuestsPanel 已完成任务上的「删除」）。
 *
 * 两条铁律与 `persistFocusQuest` 同源（进队列 + 锁内重读窄改），此处只 `delete` 那一个
 * 任务键：整档写回去会把提交期间落下的其它字段一起抹掉。
 * 库里没有这个名字（快照回退把它撤掉了）时**静默跳过**，不抛。
 * AI 产生的任务删除仍走 `vars_update`，不经此入口。
 */
export async function persistRemoveQuest(saveId: string, questName: string): Promise<void> {
  await withSaveWriteLock(saveId, async () => {
    const fresh = await getProfile(saveId);
    delete fresh.quests[questName];
    await updateProfile(fresh);
  });
}

// ═══════════════════════════════════════════════════════════
// Quest 便利函数 (Phase 7e)
// ═══════════════════════════════════════════════════════════

import type { Quest } from '../types/types';
import { upsertQuest } from './patch-reducer';

/** 获取所有任务 */
export function getQuests(profile: SaveProfile): Record<string, Quest> {
  return profile.quests ?? {};
}

/** 获取单个任务 */
export function getQuest(profile: SaveProfile, name: string): Quest | undefined {
  return profile.quests[name];
}

/**
 * 设置/更新任务 —— **只改内存不落库**（`setQuest` 的纯变更那一半）。
 *
 * 🔴 `*InPlace` 这一族的存在理由只有一个：`StateManager.commitChatState` 的**提交作用域缓存**
 *    （见 state-manager.ts 的 `CommitScope` 注释）把「改」与「落」拆成了两拍 —— 一次提交里
 *    十个补丁改同一份 profile，出口只落一次库。
 * 📌 2026-11-25（审查报告 R5c）：合并语义（缺省任务补 `createDefaultQuest`）的唯一出处搬进
 *    `patch-reducer.ts` 的 `upsertQuest`（StateManager 的 update_quest、翻译层工作状态与本文件共用），
 *    本函数只转调；漂了不会报错，只会让几条路径产出不同形状的任务，所以别在这里再抄一份。
 */
function setQuestInPlace(profile: SaveProfile, name: string, quest: Partial<Quest>): void {
  upsertQuest(profile, name, quest);
}

/** 设置/更新任务 (upsert) —— 改内存 + 立即落库的命名写入口 */
export async function setQuest(
  profile: SaveProfile,
  name: string,
  quest: Partial<Quest>,
): Promise<SaveProfile> {
  setQuestInPlace(profile, name, quest);
  await updateProfile(profile);
  return profile;
}

/** 删除任务 —— **只改内存不落库**（理由同 `setQuestInPlace`） */
function removeQuestInPlace(profile: SaveProfile, name: string): void {
  delete profile.quests[name];
}

/** 删除任务 */
export async function removeQuest(profile: SaveProfile, name: string): Promise<SaveProfile> {
  removeQuestInPlace(profile, name);
  await updateProfile(profile);
  return profile;
}

/** 获取活跃任务 (状态不为"已完成"和"失败") */
export function getActiveQuests(profile: SaveProfile): [string, Quest][] {
  return Object.entries(profile.quests ?? {}).filter(
    ([, q]) => q.status !== '已完成' && q.status !== '失败',
  );
}

/** 关注度序：高→中→低（未登记值回落「低」档） */
const QUEST_PRIORITY_ORDER: Record<string, number> = { 高: 0, 中: 1, 低: 2 };

/** 任务比较器：关注度 高→中→低，同关注度按名称（`getSortedQuests` 与 `getGroupedQuests` 共用） */
function compareQuests([aName, a]: [string, Quest], [bName, b]: [string, Quest]): number {
  return (
    (QUEST_PRIORITY_ORDER[a.priority] ?? 2) - (QUEST_PRIORITY_ORDER[b.priority] ?? 2) ||
    aName.localeCompare(bName)
  );
}

/** 按关注度排序: 高→中→低，同关注度按名称 */
export function getSortedQuests(profile: SaveProfile): [string, Quest][] {
  return Object.entries(profile.quests ?? {}).sort(compareQuests);
}

/**
 * 任务分段排序（QuestsPanel / ScenePanel 共用）：
 * `active` = 状态不是「已完成」也不是「失败」的任务（含未开始/进行中/搁置等）；
 * `done` = 状态是「已完成」或「失败」的任务。
 * 两组各自按关注度 高→中→低 排序，同关注度按名称。
 */
export function getGroupedQuests(profile: Pick<SaveProfile, 'quests'>): {
  active: [string, Quest][];
  done: [string, Quest][];
} {
  const isDone = (q: Quest): boolean => q.status === '已完成' || q.status === '失败';
  const entries = Object.entries(profile.quests ?? {});
  return {
    active: entries.filter(([, q]) => !isDone(q)).sort(compareQuests),
    done: entries.filter(([, q]) => isDone(q)).sort(compareQuests),
  };
}

// ═══════════════════════════════════════════════════════════
// Map Marker 便利函数 (Phase 7e)
// ═══════════════════════════════════════════════════════════

import type { MapMarker } from '../types/types';

/** 获取所有地图标记 */
export function getMapMarkers(profile: SaveProfile): MapMarker[] {
  return (profile.worldFlags.mapMarkers as MapMarker[]) ?? [];
}

/** 按 ID 查找标记 */
export function getMapMarker(profile: SaveProfile, id: string): MapMarker | undefined {
  return getMapMarkers(profile).find((m) => m.id === id);
}

/**
 * 地图标记落库（`worldFlags.mapMarkers`，MapPanel「标记工作台」，P1-09 受控例外）。
 *
 * 两条铁律与 `persistFocusQuest` 同源（进写队列 + 锁内重读窄改），此处**整格覆盖**
 * `worldFlags.mapMarkers` 这一个键，`worldFlags` 里的其它键（`map` / `mapFacts` …）与
 * profile 其余字段一律取库里那份新鲜的。
 *
 * 🔴 入参先 JSON 往返：调用方手里的标记常是 Vue 响应式代理（或嵌着代理），直接塞进
 *    profile 交给 Dexie，structured clone 抛 `DataCloneError`。旧入口 `setMapMarker`
 *    就栽在这里 —— 它把整份 reactive profile 交出去，错误被调用方 catch 吞掉，
 *    标记永不落库，而内存已改，所以当场看着像存上了（2026-11-30 修）。
 * 失败不致命：调用方 try/catch 记日志即可。
 */
export async function persistMapMarkers(saveId: string, markers: MapMarker[]): Promise<void> {
  // 引擎层不许 import ui 的 `detach`，这里内联同一个 JSON 往返（口径见 ui/stores/db-write.ts）
  const plain = JSON.parse(JSON.stringify(markers)) as MapMarker[];
  await withSaveWriteLock(saveId, async () => {
    const fresh = await getProfile(saveId);
    if (fresh.worldFlags === undefined || fresh.worldFlags === null) fresh.worldFlags = {};
    fresh.worldFlags.mapMarkers = plain;
    await updateProfile(fresh);
  });
}

// ═══════════════════════════════════════════════════════════
// 地图派生态（地图系统 v1 / 设计 §4 · §3.4-2）
// ═══════════════════════════════════════════════════════════

import type { MapSaveFlags } from '../types/types-map';

/** `worldFlags.map` 在 profile 里的键 —— 只在本节出现，读写两侧共用一处 */
const MAP_FLAGS_KEY = 'map';

/**
 * 读地图派生态（`worldFlags.map`）。
 *
 * 缺席（新档 / 换包自愈前）返回**空袋子**而不是 `undefined`：全字段可选，
 * 「一格都没有」与「还没有这个袋子」对每个消费方都是同一件事（`MapSaveFlags` 文件头）。
 * 🔴 返回的空袋子是**新对象**，往里写不会落库 —— 落库只有 `updateMapFlags` 这一条路。
 */
export function getMapFlags(profile: SaveProfile): MapSaveFlags {
  const raw = profile.worldFlags?.[MAP_FLAGS_KEY];
  return raw !== null && typeof raw === 'object' ? (raw as MapSaveFlags) : {};
}

/**
 * 整份覆盖地图派生态（**命名写入口**，P1-09 口径）。
 *
 * 🔴 **整份覆盖而不是逐字段合并**：这一袋全是派生态，换包自愈要能把它清空（§3.4-2），
 *    而「合并」这个语义下清空是做不到的 —— 传一个只有新戳的袋子会被旧 `lastTileId` 补回来，
 *    于是自愈之后棋子仍然指着旧地图上的块。调用方负责算出**完整**的下一份。
 * 🔴 `saveSaveProfile` 落的是整份 profile，所以同一次调用前就地改过的 `variables`
 *    （天气断言那条）会随本次写一起落库 —— 天气与它的戳因此**不可能只落一半**。
 */
export async function updateMapFlags(
  profile: SaveProfile,
  flags: MapSaveFlags,
): Promise<SaveProfile> {
  setMapFlagsInPlace(profile, flags);
  await updateProfile(profile);
  return profile;
}

/**
 * 整份覆盖地图派生态 —— **只改内存不落库**（`updateMapFlags` 的纯变更那一半）。
 *
 * 存在理由同 `setQuestInPlace`：落库那一拍由 `StateManager` 的提交作用域缓存统一做。
 * `MAP_FLAGS_KEY` 与「缺 worldFlags 就补空袋子」这条兜底因此仍然只有本文件一处。
 */
export function setMapFlagsInPlace(profile: SaveProfile, flags: MapSaveFlags): void {
  // 存量记录（与手搓的测试 profile）可能整个缺 worldFlags；缺了就补一个空袋子
  if (profile.worldFlags === undefined || profile.worldFlags === null) profile.worldFlags = {};
  profile.worldFlags[MAP_FLAGS_KEY] = flags;
}

// ═══════════════════════════════════════════════════════════
// 随机事件每存档状态（随机事件系统 v1 / 设计 §3.2）
// ═══════════════════════════════════════════════════════════

import type { RandomEventSaveFlags } from '../types/types-random-events';

/** `worldFlags.randomEvents` 在 profile 里的键 —— 只在本节出现，读写两侧共用一处 */
const RANDOM_EVENT_FLAGS_KEY = 'randomEvents';

/**
 * 读随机事件状态（`worldFlags.randomEvents`）。
 *
 * 缺席（新档 / 还没掷过第一次骰）返回**空袋子**而不是 `undefined`：全字段可选，
 * 「一格都没有」与「还没有这个袋子」对每个消费方都是同一件事（`RandomEventSaveFlags` 注释）。
 * 🔴 返回的空袋子是**新对象**，往里写不会落库 —— 落库只有 `updateRandomEventFlags` 这一条路。
 */
export function getRandomEventFlags(profile: SaveProfile): RandomEventSaveFlags {
  const raw = profile.worldFlags?.[RANDOM_EVENT_FLAGS_KEY];
  return raw !== null && typeof raw === 'object' ? (raw as RandomEventSaveFlags) : {};
}

/**
 * 整份覆盖随机事件状态（**命名写入口**，P1-09 口径，形状照 `updateMapFlags`）。
 *
 * 🔴 **整份覆盖而不是逐字段合并**：四个调度纯函数（掷骰 / 首访 / 保洁 / 结算）返回的都是
 *    **完整的下一份** flags，且它们的产物里「某个数组变短了」「某个字段被删了」是主要的变化
 *    形态 —— 而「合并」这个语义下删除是做不到的。合并的症状是候选池只增不减：过期条目撤不掉、
 *    触发后清不了池。调用方负责算出完整的下一份。
 * 🔴 **与 `worldFlags.map` 的契约刚好相反**：这一袋存的是**事实不是派生态**（足迹与触发档案
 *    不可重算），所以没有换包自愈那条清空路径（设计 §3.2）。
 */
export async function updateRandomEventFlags(
  profile: SaveProfile,
  flags: RandomEventSaveFlags,
): Promise<SaveProfile> {
  setRandomEventFlagsInPlace(profile, flags);
  await updateProfile(profile);
  return profile;
}

/**
 * 整份覆盖随机事件状态 —— **只改内存不落库**（`updateRandomEventFlags` 的纯变更那一半）。
 * 存在理由同 `setQuestInPlace`。
 */
export function setRandomEventFlagsInPlace(
  profile: SaveProfile,
  flags: RandomEventSaveFlags,
): void {
  // 存量记录（与手搓的测试 profile）可能整个缺 worldFlags；缺了就补一个空袋子
  if (profile.worldFlags === undefined || profile.worldFlags === null) profile.worldFlags = {};
  profile.worldFlags[RANDOM_EVENT_FLAGS_KEY] = flags;
}

// ═══════════════════════════════════════════════════════════
// 地块事实态（地图 v1.2 / ADR-33 §3）
// ═══════════════════════════════════════════════════════════

import type { MapFactsFlags } from '../types/types-map';

/** `worldFlags.mapFacts` 在 profile 里的键 —— 只在本节出现，读写两侧共用一处 */
const MAP_FACTS_KEY = 'mapFacts';

/**
 * 读地块事实态（`worldFlags.mapFacts`）。
 *
 * 缺席（新档 / 还没有任何一块地偏离 pack 基线）返回**空袋子**（`{ tiles: {} }`）而不是
 * `undefined`：「一块地都没记过事」与「还没有这个袋子」对每个消费方都是同一件事。
 * 🔴 返回的空袋子是**新对象**，往里写不会落库 —— 落库只有 `updateMapFactsFlags` 这一条路。
 * 🔴 `tiles` 缺席/被写坏时同样补空表：这一袋会随存档往返（导出/导入/手改备份），
 *    类型说必填不等于运行期真有（口径照 `getRandomEventFlags` 的防御性读取）。
 */
export function getMapFactsFlags(profile: SaveProfile): MapFactsFlags {
  const raw = profile.worldFlags?.[MAP_FACTS_KEY];
  if (raw === null || typeof raw !== 'object') return { tiles: {} };
  const bag = raw as MapFactsFlags;
  if (bag.tiles === null || typeof bag.tiles !== 'object') return { ...bag, tiles: {} };
  return bag;
}

/**
 * 整份覆盖地块事实态（**命名写入口**，P1-09 口径，形状照 `updateRandomEventFlags`）。
 *
 * 🔴 **整份覆盖而不是逐字段合并**：`map-dynamics` 的纯函数返回的都是**完整的下一份**，
 *    且「某条状态被摘掉了」「某个槽变成空的了」正是主要的变化形态 —— 合并语义下删除做不到，
 *    症状是到期的状态永远撤不掉、被毁的建筑第二天又回来了。
 * 🔴 **与 `worldFlags.map` 的契约刚好相反**（ADR-33 §3，与 `worldFlags.randomEvents` 同侧）：
 *    这一袋存的是**事实不是派生态**，所以**永不随 packStamp 清空**。名字在现行包里消失只是
 *    **休眠**（不结算、不删除），包回来自动复活。别把它接进 `ensureMapFlags` 的自愈路径。
 */
export async function updateMapFactsFlags(
  profile: SaveProfile,
  facts: MapFactsFlags,
): Promise<SaveProfile> {
  setMapFactsInPlace(profile, facts);
  await updateProfile(profile);
  return profile;
}

/**
 * 整份覆盖地块事实态 —— **只改内存不落库**（`updateMapFactsFlags` 的纯变更那一半）。
 * 存在理由同 `setMapFlagsInPlace`：落库那一拍由 `StateManager` 的提交作用域缓存统一做。
 */
export function setMapFactsInPlace(profile: SaveProfile, facts: MapFactsFlags): void {
  // 存量记录（与手搓的测试 profile）可能整个缺 worldFlags；缺了就补一个空袋子
  if (profile.worldFlags === undefined || profile.worldFlags === null) profile.worldFlags = {};
  profile.worldFlags[MAP_FACTS_KEY] = facts;
}

// ═══════════════════════════════════════════════════════════
// 主线细化层状态（事件线 / plot threads，实施计划 §3.2）
// ═══════════════════════════════════════════════════════════

import type { PlotThreadFlags } from '../plot/plot-threads';

/** `worldFlags.plotThreads` 在 profile 里的键 —— 只在本节出现，读写两侧共用一处 */
const PLOT_THREADS_FLAGS_KEY = 'plotThreads';

/**
 * 读主线细化层状态（`worldFlags.plotThreads`）。
 *
 * 缺席（新档 / 从未推进过细化）返回**空袋子**（`{ nodes: {} }`）而不是 `undefined`：
 * 「一个节点都没有」与「还没有这个袋子」对每个消费方都是同一件事（§11.1）。
 * 🔴 返回的空袋子是**新对象**，往里写不会落库 —— 落库只有 `commitPlotThreadTurn` 这一条路。
 * 🔴 与 `worldFlags.map` 恰好相反（照 `randomEvents`/`mapFacts` 先例）：这一袋存**事实**，
 *    永不随 packStamp / 内容变更清空；节点名消失只休眠不删除。
 */
export function getPlotThreadFlags(profile: SaveProfile): PlotThreadFlags {
  const raw = profile.worldFlags?.[PLOT_THREADS_FLAGS_KEY];
  if (raw === null || typeof raw !== 'object') return { nodes: {} };
  const bag = raw as PlotThreadFlags;
  if (bag.nodes === null || typeof bag.nodes !== 'object') return { nodes: {} };
  return bag;
}

/**
 * 整份覆盖主线细化层状态 —— **只改内存不落库**（`commitPlotThreadTurn` 的纯变更那一半）。
 * 存在理由同 `setMapFlagsInPlace`：落库那一拍由 StateManager 的提交作用域缓存统一做。
 */
export function setPlotThreadFlagsInPlace(profile: SaveProfile, flags: PlotThreadFlags): void {
  // 存量记录（与手搓的测试 profile）可能整个缺 worldFlags；缺了就补一个空袋子
  if (profile.worldFlags === undefined || profile.worldFlags === null) profile.worldFlags = {};
  profile.worldFlags[PLOT_THREADS_FLAGS_KEY] = flags;
}

// ═══════════════════════════════════════════════════════════
// 主线细化层：成功回合窄写入口（实施计划 §3.5 —— P1-09 受控例外扩展）
// ═══════════════════════════════════════════════════════════

import {
  applyPlotThreadRevealed,
  applyThreadDeclarations,
  applyThreadUpdates,
} from '../plot/plot-threads';
import type { PlotThreadDeclaration, PlotThreadUpdate } from '../plot/plot-threads';

/** 成功回合收口的批次（全是归一化对象 + Code 回合信息；时间戳一律游戏 epoch minutes） */
export interface PlotThreadCommitBatch {
  turnNo: number;
  declarations: PlotThreadDeclaration[];
  updates: PlotThreadUpdate[];
  revealedNames: string[];
  seededAtEpochMinutes: number;
}

/**
 * 成功回合收口：把本轮细化暂存（pre 声明 + post 结算 + 揭示）落进 `worldFlags.plotThreads`。
 *
 * 两条铁律与 `persistFocusQuest` 同源（2026-08-17 评审补，提交级缓存落地后暴露）：
 * ① 进 `withSaveWriteLock` 与 `commitChatState` 串行 —— 不进队列会被出口那次整档 flush 盖掉；
 * ② **锁内重读一份新鲜 profile** —— 拿管线侧手里的陈旧 profile 进锁写回去，会把提交刚落的
 *    fp/变量/地图状态抹回旧值。锁解决交错，解决不了陈旧。
 *
 * 幂等：`lastCommittedTurn === turnNo` 时 no-op（同回合重复提交不推进冷却/时间戳）。
 * 失败（抛）由调用方（game-pipeline）进既有诊断通道；本入口不追加自动 LLM 重试。
 *
 * 🔴 **不**把细化结果转为 `PlotEvent` / StatePatch / 记忆记录 —— 它是独立事实态，
 *    与大纲事件树 / vars / 记忆三足分立（设计 §2）。
 */
export async function commitPlotThreadTurn(
  saveId: string,
  batch: PlotThreadCommitBatch,
): Promise<{ committed: boolean; nodeCount: number; settledCount: number; revealedCount: number }> {
  return withSaveWriteLock(saveId, async () => {
    const fresh = await getProfile(saveId);
    const current = getPlotThreadFlags(fresh);
    if (current.lastCommittedTurn === batch.turnNo) {
      return {
        committed: false,
        nodeCount: Object.keys(current.nodes).length,
        settledCount: 0,
        revealedCount: 0,
      };
    }

    // 顺序是契约：① 结算（仅 post 有正文证据，先固化终态）→ ② 揭示（单向置 bit）
    // ③ 声明（新建/推进；reducer 保证终态节点不被 pre 降级）。
    const afterUpdates = applyThreadUpdates(current, batch.updates, batch.seededAtEpochMinutes);
    const afterRevealed = applyPlotThreadRevealed(afterUpdates.flags, batch.revealedNames);
    const afterDeclarations = applyThreadDeclarations(
      afterRevealed.flags,
      batch.declarations,
      batch.seededAtEpochMinutes,
    );

    const next: PlotThreadFlags = {
      ...afterDeclarations.flags,
      lastAdvancedTurn: batch.turnNo,
      lastCommittedTurn: batch.turnNo,
    };
    setPlotThreadFlagsInPlace(fresh, next);
    await updateProfile(fresh);

    return {
      committed: true,
      nodeCount: Object.keys(next.nodes).length,
      settledCount: afterUpdates.settled.length,
      revealedCount: afterRevealed.revealed.length,
    };
  });
}

// ═══════════════════════════════════════════════════════════
// 插件的存档数据：命名写入口（插件系统设计 §3.5 / §5.6 / §5.8 —— P1-09 受控例外扩展）
// ═══════════════════════════════════════════════════════════
//
// 存放位置（随快照、回退、FullBackup 与单存档导出走，零新 Dexie 表）：
//   worldFlags.plugins[pluginId] = { kv: Record<string, unknown>, context?: string }
//     - `kv`：`host.storage.save` 的键值（值已过一次 JSON 往返）
//     - `context`：`host.ai.context.set` 的常驻提示块，每回合注入，直到插件清掉
//     - 整格（kv + context）序列化后的 UTF-8 字节计入 `PLUGIN_LIMITS.saveBagBytes`（每插件 256KB）
//   worldFlags.pluginNotes = [{ pluginId, pluginName, text, turn, visible? }, …]
//     - `host.ai.note` 的一次性告知队列，全存档合计至多 `PLUGIN_LIMITS.noteQueue` 条
//     - `turn` = 入队时**已完成**的回合号（插件读投影里的 `run.turn`）。写入在生成中一律 `BUSY`，
//       所以第 N 回合装配时队列里的每一条都满足 `turn < N`；第 N 回合成功收口后
//       `clearPluginNotesForTurn(saveId, N)` 清掉 `turn < N` 的条目（重复调用无副作用）。
//
// 每个写入口都照 `persistFocusQuest` 的两条铁律：进 `withSaveWriteLock` + 锁内重读新鲜 profile、
// 只改插件这两格；运行态守卫（`BUSY` / `IN_COMBAT`）在锁内再问一次（§6.1：等到锁时回合可能已开始）。
// 别的插件的格子、别的 worldFlags 一格不碰。

/** `worldFlags.plugins[pluginId]` 的形状 */
interface PluginSaveBag {
  kv: Record<string, unknown>;
  context?: string;
}

/** `worldFlags.pluginNotes` 的一条 */
interface PluginNoteEntry {
  pluginId: string;
  pluginName: string;
  text: string;
  turn: number;
  visible?: true;
}

const pluginUtf8 = new TextEncoder();

/** 会污染原型链的键，一律拒收（与 plugin-commands 的口径一致） */
const UNSAFE_PLUGIN_KEYS = new Set(['__proto__', 'prototype', 'constructor']);

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function pluginFail(
  code: 'BUSY' | 'IN_COMBAT' | 'INVALID' | 'QUOTA',
  message: string,
): PluginResult {
  return { ok: false, code, message };
}

/** 锁内复检运行态；放行返回 `null` */
function checkPluginGuard(guard: PluginRunGuard): PluginResult | null {
  const state = guard();
  if (state === 'BUSY') return pluginFail('BUSY', '正在生成，暂不能写入');
  if (state === 'IN_COMBAT') return pluginFail('IN_COMBAT', '战斗中，暂不能写入');
  return null;
}

/** 读出 `worldFlags.plugins` 里某插件那一格（认不出的形状当没有）；`kv` 是库里那份的引用 */
function readPluginBag(profile: SaveProfile, pluginId: string): PluginSaveBag | undefined {
  const bags: unknown = profile.worldFlags?.plugins;
  if (!isPlainRecord(bags) || !Object.prototype.hasOwnProperty.call(bags, pluginId))
    return undefined;
  const raw = bags[pluginId];
  if (!isPlainRecord(raw)) return undefined;
  const bag: PluginSaveBag = { kv: isPlainRecord(raw.kv) ? raw.kv : {} };
  if (typeof raw.context === 'string') bag.context = raw.context;
  return bag;
}

/** 写回某插件那一格；空格（无键且无 context）整格删掉，`plugins` 空了也删 */
function writePluginBag(profile: SaveProfile, pluginId: string, bag: PluginSaveBag | null): void {
  profile.worldFlags ??= {};
  const current: unknown = profile.worldFlags.plugins;
  const bags: Record<string, unknown> = isPlainRecord(current) ? { ...current } : {};
  const empty = bag === null || (Object.keys(bag.kv).length === 0 && bag.context === undefined);
  if (empty) delete bags[pluginId];
  else bags[pluginId] = bag;
  if (Object.keys(bags).length === 0) delete profile.worldFlags.plugins;
  else profile.worldFlags.plugins = bags;
}

function readPluginNotes(profile: SaveProfile): PluginNoteEntry[] {
  const raw: unknown = profile.worldFlags?.pluginNotes;
  if (!Array.isArray(raw)) return [];
  return raw.filter(
    (n): n is PluginNoteEntry =>
      isPlainRecord(n) &&
      typeof n.pluginId === 'string' &&
      typeof n.pluginName === 'string' &&
      typeof n.text === 'string' &&
      typeof n.turn === 'number',
  );
}

function writePluginNotes(profile: SaveProfile, notes: PluginNoteEntry[]): void {
  profile.worldFlags ??= {};
  if (notes.length === 0) delete profile.worldFlags.pluginNotes;
  else profile.worldFlags.pluginNotes = notes;
}

function overSaveBagQuota(bag: PluginSaveBag): PluginResult | null {
  const bytes = pluginUtf8.encode(JSON.stringify(bag)).length;
  if (bytes <= PLUGIN_LIMITS.saveBagBytes) return null;
  return pluginFail('QUOTA', `插件存档数据超过 ${PLUGIN_LIMITS.saveBagBytes} 字节上限`);
}

/**
 * 读某插件在本存档的键值（`storage.save.get` 的数据源）。返回深拷贝，改它不影响库里那份。
 * 只读不建档：存档档案不存在时返回空对象。读不受 `BUSY` / `IN_COMBAT` 限制（§6.1）。
 */
export async function getPluginSaveBag(
  saveId: string,
  pluginId: string,
): Promise<Record<string, unknown>> {
  const profile = await getSaveProfile(saveId);
  const bag = profile ? readPluginBag(profile, pluginId) : undefined;
  return bag ? (JSON.parse(JSON.stringify(bag.kv)) as Record<string, unknown>) : {};
}

/**
 * `storage.save.set` / `storage.save.remove` 的落库入口。
 * 值必须能 JSON 序列化，落库的是 JSON 往返后的规整值；写后整格超 256KB 返回 `QUOTA`、什么也不写。
 * 删除不存在的键视为成功。
 */
export async function writePluginSaveKv(
  saveId: string,
  pluginId: string,
  op: { set: [string, unknown] } | { remove: string },
  guard: PluginRunGuard,
): Promise<PluginResult> {
  const key = 'set' in op ? op.set[0] : op.remove;
  if (typeof key !== 'string' || key.length === 0) {
    return pluginFail('INVALID', '键必须是非空字符串');
  }
  if (UNSAFE_PLUGIN_KEYS.has(key)) return pluginFail('INVALID', `键不能是 ${key}`);

  let value: unknown;
  if ('set' in op) {
    let json: string | undefined;
    try {
      json = JSON.stringify(op.set[1]);
    } catch {
      return pluginFail('INVALID', '值必须能 JSON 序列化');
    }
    if (json === undefined) return pluginFail('INVALID', '值必须能 JSON 序列化');
    value = JSON.parse(json) as unknown;
  }

  return withSaveWriteLock(saveId, async () => {
    const blocked = checkPluginGuard(guard);
    if (blocked) return blocked;
    const fresh = await getProfile(saveId);
    const bag = readPluginBag(fresh, pluginId) ?? { kv: {} };
    const kv = { ...bag.kv };
    if ('set' in op) {
      kv[key] = value;
    } else {
      if (!Object.prototype.hasOwnProperty.call(kv, key)) return { ok: true };
      delete kv[key];
    }
    const next: PluginSaveBag = { ...bag, kv };
    const quota = overSaveBagQuota(next);
    if (quota) return quota;
    writePluginBag(fresh, pluginId, next);
    await updateProfile(fresh);
    return { ok: true };
  });
}

/**
 * `host.ai.context.set` 的落库入口：设置或清掉（`null` / 空串）本插件的常驻提示块。
 * 非字符串返回 `INVALID`；超过 `PLUGIN_LIMITS.contextChars` 字或整格超 256KB 返回 `QUOTA`。
 */
export async function setPluginContext(
  saveId: string,
  pluginId: string,
  text: string | null,
  guard: PluginRunGuard,
): Promise<PluginResult> {
  if (text !== null && typeof text !== 'string') {
    return pluginFail('INVALID', '提示块必须是字符串或 null');
  }
  if (text !== null && text.length > PLUGIN_LIMITS.contextChars) {
    return pluginFail('QUOTA', `提示块超过 ${PLUGIN_LIMITS.contextChars} 字上限`);
  }
  return withSaveWriteLock(saveId, async () => {
    const blocked = checkPluginGuard(guard);
    if (blocked) return blocked;
    const fresh = await getProfile(saveId);
    const bag = readPluginBag(fresh, pluginId) ?? { kv: {} };
    const next: PluginSaveBag = { kv: bag.kv };
    if (text) next.context = text;
    if (next.context === bag.context) return { ok: true };
    const quota = overSaveBagQuota(next);
    if (quota) return quota;
    writePluginBag(fresh, pluginId, next);
    await updateProfile(fresh);
    return { ok: true };
  });
}

/**
 * `host.ai.note` 的落库入口：进待告知队列，下一回合装配时注入，回合成功收口后清掉。
 * `opts.turn` 是入队时已完成的回合号（见本节开头的说明）；`opts.visible` 只是记录，
 * 给玩家看的通知条由宿主另行落。空串 / 非字符串返回 `INVALID`；
 * 超过 `PLUGIN_LIMITS.noteChars` 字或队列已满 `PLUGIN_LIMITS.noteQueue` 条返回 `QUOTA`。
 */
export async function enqueuePluginNote(
  saveId: string,
  pluginId: string,
  pluginName: string,
  text: string,
  opts: { turn: number; visible?: boolean },
  guard: PluginRunGuard,
): Promise<PluginResult> {
  if (typeof text !== 'string' || text.trim().length === 0) {
    return pluginFail('INVALID', '告知内容必须是非空字符串');
  }
  if (text.length > PLUGIN_LIMITS.noteChars) {
    return pluginFail('QUOTA', `告知内容超过 ${PLUGIN_LIMITS.noteChars} 字上限`);
  }
  if (!Number.isSafeInteger(opts.turn) || opts.turn < 0) {
    return pluginFail('INVALID', '回合号必须是非负整数');
  }
  return withSaveWriteLock(saveId, async () => {
    const blocked = checkPluginGuard(guard);
    if (blocked) return blocked;
    const fresh = await getProfile(saveId);
    const notes = readPluginNotes(fresh);
    if (notes.length >= PLUGIN_LIMITS.noteQueue) {
      return pluginFail('QUOTA', `待告知队列已满（${PLUGIN_LIMITS.noteQueue} 条）`);
    }
    const entry: PluginNoteEntry = { pluginId, pluginName, text, turn: opts.turn };
    if (opts.visible === true) entry.visible = true;
    writePluginNotes(fresh, [...notes, entry]);
    await updateProfile(fresh);
    return { ok: true };
  });
}

/**
 * 第 `turnNo` 回合成功收口时调用：清掉本回合装配时已注入的告知（`turn < turnNo` 的条目）。
 * 幂等：重复调用或队列已空时不写库。返回清掉的条数。
 * 🔴 自己会进写锁 —— 别在 `withSaveWriteLock` 段里调它（同 saveId 自等死锁）。
 */
export async function clearPluginNotesForTurn(saveId: string, turnNo: number): Promise<number> {
  return withSaveWriteLock(saveId, async () => {
    const existing = await getSaveProfile(saveId);
    if (!existing) return 0;
    const notes = readPluginNotes(existing);
    const kept = notes.filter((n) => n.turn >= turnNo);
    const removed = notes.length - kept.length;
    if (removed === 0) return 0;
    writePluginNotes(existing, kept);
    await updateProfile(existing);
    return removed;
  });
}

/**
 * 「清除此插件在本存档的数据」（§6.4）：删掉该插件的键值、常驻提示块与待告知条目，
 * 别的插件一格不动。玩家主动操作，不受运行态守卫限制。幂等：没有数据时不写库。
 */
export async function clearPluginSaveData(saveId: string, pluginId: string): Promise<void> {
  await withSaveWriteLock(saveId, async () => {
    const existing = await getSaveProfile(saveId);
    if (!existing) return;
    const hadBag = readPluginBag(existing, pluginId) !== undefined;
    const notes = readPluginNotes(existing);
    const kept = notes.filter((n) => n.pluginId !== pluginId);
    if (!hadBag && kept.length === notes.length) return;
    writePluginBag(existing, pluginId, null);
    writePluginNotes(existing, kept);
    await updateProfile(existing);
  });
}

/**
 * 本回合要注入提示词的插件文本（§5.8）：只收 `enabledPluginIds` 里的插件。
 * 告知按入队顺序；常驻提示块按 `enabledPluginIds` 的顺序，名字取 `nameOf(pluginId)`。
 * 只读不建档。
 */
export async function readPluginPromptInputs(
  saveId: string,
  enabledPluginIds: readonly string[],
  nameOf: (pluginId: string) => string,
): Promise<PluginPromptInputs> {
  const profile = await getSaveProfile(saveId);
  if (!profile || enabledPluginIds.length === 0) return { notes: [], contexts: [] };
  const enabled = new Set(enabledPluginIds);
  const notes = readPluginNotes(profile)
    .filter((n) => enabled.has(n.pluginId))
    .map((n) => ({ pluginName: n.pluginName, text: n.text }));
  const contexts: PluginPromptInputs['contexts'] = [];
  for (const pluginId of enabled) {
    const context = readPluginBag(profile, pluginId)?.context;
    if (context) contexts.push({ pluginName: nameOf(pluginId), text: context });
  }
  return { notes, contexts };
}
