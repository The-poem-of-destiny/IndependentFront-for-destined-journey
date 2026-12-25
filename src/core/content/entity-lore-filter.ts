/**
 * 实体生成（entity_gen）世界书局部筛选器（CTX-04）。
 *
 * 设计约束：
 * 1. `audiences`（`isLoreEntryVisibleTo('entity_gen', ...)`）与 `resolveLoreDependenciesForAgent`
 *    永远作为不可放松的上限与合法性闸门：禁用条目、硬排除（`excludeKeywords`）、权限外条目、
 *    依赖失效根绝不会被重新带入。
 * 2. 在合法可读集合内，按 `entityType` 与请求元数据（归属者、当前/出身地点、种族、势力、
 *    材质、行业、工艺、特殊来源、请求正文线索）局部选取必需规则与场景补充，丢弃无关城市/势力/种族。
 * 3. 混合批次合并全部项所需条目并按 `loreEntryKey` 去重，连同有效 `dependsOn` 闭包一并保留。
 * 4. 纯函数、无 I/O、不修改入参；模板装配与 EJS 求值前统一调用，确保 `lore.get` / `lore.list`
 *    与 `{{LORE_BOOK_*}}` 共享同一收窄视图。
 */

import type {
  AgentConfig,
  AgentContext,
  ApiEndpoint,
  CharacterState,
  EntityGenRequestMarker,
  EntityGenType,
  LoreReadContext,
  ToolDefinition,
  WorldBook,
  WorldBookEntry,
} from '../types/types';
import {
  loreEntryKey,
  loreEntrySection,
  resolveLoreDependenciesForAgent,
  type RoutedLoreEntry,
} from './lore-routing';
import { filterNsfwText } from './nsfw-filter';
import { isProtectedPackBookId } from './pack-runtime';
import { isOfficialWorldBookEntryUid } from './pack-policy-runtime';
import { loreRecentText } from './lore-activation';
import { prerenderWorldBookEntries } from './worldbook-loader';
import { parseSetvars, resolveGetvars, resolveRandoms } from '../prompts/preset-loader';
import type { EjsEvalContext } from '../ejs/ejs-runtime';
import { DANGEROUS_PATH_SEGMENTS } from '../variables/var-resolver';
import { resolveLocationHierarchy, splitLocationSegments } from '../map/map-index';
import { getMapIndex } from '../map/map-runtime';

// ========== Public Types ==========

/** 单个实体生成项的筛选线索 */
interface EntityLoreItemRequest {
  entityType: EntityGenType;
  owner?: string;
  characterName?: string;
  race?: string;
  tier?: string;
  characterType?: string;
  faction?: string;
  originLocation?: string;
  currentLocation?: string;
  material?: string;
  industry?: string;
  craft?: string;
  specialSource?: string;
  slot?: string;
  quality?: string;
  bodyText?: string;
}

/** 一次 `entity_gen` 调用的完整筛选请求（支持单条与混合批次） */
export interface EntityLoreFilterRequest {
  items: EntityLoreItemRequest[];
  /** 当前场景地点路径（如玩家所在地的层级路径） */
  sceneLocation?: string;
  /** 额外文本线索（重铸目标/原因、制作结果、主线投影等） */
  extraCues?: string[];
  /** 显式白名单条目 key（仍受 `audiences` / 禁用 / 硬排除 / 依赖合法性约束） */
  whitelistKeys?: string[];
  /** 当前存档角色列表（用于解析归属者种族/身份/位置等属性） */
  characters?: readonly CharacterState[];
  /** 供硬排除 `excludeKeywords` 检查的近期文本 */
  recentText?: string;
  /** Story v2 读闸上下文（如有则透传给 `resolveLoreDependenciesForAgent`） */
  readContext?: LoreReadContext;
}

type EntityLoreSelectionReason =
  'whitelist' | 'always-required' | 'type-core' | 'context-match' | 'dependency';

/** 筛选诊断：记录各类目条目数量、基线与裁减结果、依赖与排除详情 */
interface EntityLoreFilterDiagnostics {
  entityTypes: EntityGenType[];
  baselineEntryCount: number;
  baselineRawChars: number;
  selectedEntryCount: number;
  selectedRawChars: number;
  omittedEntryCount: number;
  countsByCategory: Record<string, number>;
  baselineCountsByCategory: Record<string, number>;
  selectedKeys: string[];
  dependencyKeys: string[];
  whitelistKeys: string[];
  rejectedRoots: Array<{ key: string; dependencyKey: string; reason: string }>;
  excludedEntries: Array<{ key: string; reason: string }>;
  selectionReasons: Record<string, EntityLoreSelectionReason>;
}

/** 筛选结果：收窄后的世界书副本 + 合法可读全集（供工具按需补查） + 诊断 */
export interface EntityLoreFilterResult {
  books: WorldBook[];
  entries: RoutedLoreEntry[];
  /** `entity_gen` 权限上限内所有有效可读条目（已过禁用/硬排除/依赖校验） */
  validEntries: RoutedLoreEntry[];
  /** 权限内有效可读但被局部筛选省略的条目（工具开启时可按需补查） */
  omittedEntries: RoutedLoreEntry[];
  diagnostics: EntityLoreFilterDiagnostics;
}

/** 单次 `entity_gen` 执行的完整上下文与开销诊断 */
export interface EntityGenExecutionDiagnostics {
  lore: EntityLoreFilterDiagnostics;
  postRenderLoreChars: number;
  postRenderPromptChars: number;
  toolsEnabled: boolean;
  loreQueryToolEnabled: boolean;
  providerRounds: number;
  peakRoundTokens: number;
  peakRoundChars: number;
}

// ========== Generic Metadata & Classification Helpers ==========

const TRAVEL_UTILITY_SLUGS = new Set([
  'long_distance_travel',
  'map_tile_context',
  'transport_and_speed',
]);

const FULL_COMBAT_DM_SLUGS = new Set([
  'combat_protocol',
  'prebattle_resources',
  'combat_production',
]);

/** 从 `namespace:partition/slug` 提取 slug（纯小写） */
function entrySlug(uid: string): string {
  const slash = uid.lastIndexOf('/');
  return (slash >= 0 ? uid.slice(slash + 1) : uid).trim().toLowerCase();
}

/** 诊断统计归类键：优先条目声明的 `extra.lore.category`，否则回退书分区 */
function entryCategory(routed: RoutedLoreEntry): string {
  const cat = routed.entry.extra?.lore?.category?.trim();
  return cat && cat.length > 0 ? cat : routed.book.partition;
}

/** 从条目标题剥离 `[DLC][扩展]` 前缀与 `(...)` 编者注，提取可用于匹配的干净名称词 */
function extractCleanNameTokens(name: string): string[] {
  const tokens = new Set<string>();
  const trimmed = name.trim();
  if (!trimmed) return [];

  // 去掉括号编者注
  const noParens = trimmed.replace(/[（(][^）)]*[）)]/g, '').trim();
  // 提取方括号内的非泛标签片段
  const bracketMatches = [...noParens.matchAll(/\[([^\]]+)\]/g)].map((m) => m[1].trim());
  const genericTagRe = /^(?:DLC|本体|扩展|角色|产业|额外设定|种族|组织|势力|事件|系统)$/i;

  for (const part of bracketMatches) {
    if (!part || genericTagRe.test(part)) continue;
    // 处理 `种族-精灵`、`国名-城名`、`节庆_名称_介绍`
    const cleaned = part
      .replace(/^种族[-_]/, '')
      .replace(/^节庆[-_]/, '')
      .replace(/[-_]介绍$/, '')
      .trim();
    if (cleaned.length >= 2) tokens.add(cleaned);
    for (const seg of cleaned.split(/[-_/·]/)) {
      const s = seg.trim();
      if (
        s.length >= 2 &&
        !genericTagRe.test(s) &&
        !/^(?:概览|介绍|文化|政治|地理|贵族)$/.test(s)
      ) {
        tokens.add(s);
      }
    }
  }

  // 去掉方括号后剩余的正文名
  const bare = noParens
    .replace(/\[[^\]]+\]/g, '')
    .replace(/^种族[-_]/, '')
    .trim();
  if (bare.length >= 2) {
    tokens.add(bare);
    for (const seg of bare.split(/[-_/·]/)) {
      const s = seg.trim();
      if (s.length >= 2 && !genericTagRe.test(s)) tokens.add(s);
    }
  }

  return [...tokens];
}

function isTravelUtilityEntry(routed: RoutedLoreEntry): boolean {
  const slug = entrySlug(routed.entry.uid);
  if (TRAVEL_UTILITY_SLUGS.has(slug)) return true;
  const name = routed.entry.name ?? '';
  return /长途移动|地理参考|地图上下文|交通方式与速度/.test(name);
}

function isFullCombatDmEntry(routed: RoutedLoreEntry): boolean {
  const slug = entrySlug(routed.entry.uid);
  if (FULL_COMBAT_DM_SLUGS.has(slug)) return true;
  const name = (routed.entry.name ?? '').trim();
  return name === '战斗协议' || name === '[战斗协议]' || name === '战前资源推演';
}

function isOverviewLikeEntry(routed: RoutedLoreEntry): boolean {
  const slug = entrySlug(routed.entry.uid);
  if (slug === 'overview' || slug.endsWith('_overview')) return true;
  const name = routed.entry.name ?? '';
  return /概览/.test(name);
}

function hasExplicitActivation(routed: RoutedLoreEntry): boolean {
  const act = routed.entry.extra?.lore?.activation;
  if (!act) return false;
  return Boolean(
    act.locations?.length ||
    act.characters?.length ||
    act.keywords?.length ||
    act.readWhen?.any?.length,
  );
}

/** 若 `combat_extra` 与 `extra_setting` 同时存在同 slug 规则（如 quality_effect_limits / status_rules），优先保留 `combat_extra` 避免重复注入 */
function isSupersededDuplicateRule(
  routed: RoutedLoreEntry,
  combatExtraSlugs: ReadonlySet<string>,
): boolean {
  if (routed.book.partition !== 'extra_setting') return false;
  const slug = entrySlug(routed.entry.uid);
  return (
    (slug === 'quality_effect_limits' || slug === 'status_rules') && combatExtraSlugs.has(slug)
  );
}

function isNamingRuleEntry(routed: RoutedLoreEntry): boolean {
  const slug = entrySlug(routed.entry.uid);
  const name = routed.entry.name ?? '';
  return slug.includes('naming') || /命名|取名/.test(name);
}

function isQualityRuleEntry(routed: RoutedLoreEntry): boolean {
  const slug = entrySlug(routed.entry.uid);
  const name = routed.entry.name ?? '';
  return slug === 'quality_effect_limits' || /品质效果|品质限定|稀有度规则/.test(name);
}

function isStatusRuleEntry(routed: RoutedLoreEntry): boolean {
  const slug = entrySlug(routed.entry.uid);
  const name = routed.entry.name ?? '';
  return slug === 'status_rules' || slug === 'effect_narration' || /状态规则/.test(name);
}

function isCoreStatsEntry(routed: RoutedLoreEntry): boolean {
  const slug = entrySlug(routed.entry.uid);
  const name = routed.entry.name ?? '';
  return slug === 'core_stats' || slug === 'growth_narration' || /核心数值/.test(name);
}

function isGenerationRuleEntry(routed: RoutedLoreEntry): boolean {
  const slug = entrySlug(routed.entry.uid);
  const name = routed.entry.name ?? '';
  return (
    slug === 'skill_equipment_item_generation' ||
    slug === 'generation_protocol' ||
    /技能装备道具生成|生成规则|生成.*约定/.test(name)
  );
}

function isPriceRuleEntry(routed: RoutedLoreEntry): boolean {
  const slug = entrySlug(routed.entry.uid);
  const name = routed.entry.name ?? '';
  return slug === 'economic_price_guide' || /经济价格|价格指南|物价/.test(name);
}

function isTierRuleEntry(routed: RoutedLoreEntry): boolean {
  const slug = entrySlug(routed.entry.uid);
  const name = routed.entry.name ?? '';
  return slug === 'life_and_social_tiers' || /生命层级|层级.*阶级/.test(name);
}

function isAscensionRuleEntry(routed: RoutedLoreEntry): boolean {
  const slug = entrySlug(routed.entry.uid);
  const name = routed.entry.name ?? '';
  return slug === 'path_to_godhood' || /登神长阶|登神规则/.test(name);
}

function isCombatOverviewEntry(routed: RoutedLoreEntry): boolean {
  const slug = entrySlug(routed.entry.uid);
  const name = routed.entry.name ?? '';
  return slug === 'combat_protocol_overview' || /战斗协议概览/.test(name);
}

function isWorldCoreRuleEntry(routed: RoutedLoreEntry): boolean {
  if (routed.book.partition !== 'world_setting') return false;
  const slug = entrySlug(routed.entry.uid);
  if (isAscensionRuleEntry(routed)) return false;
  return (
    slug === 'world_rules' || slug === 'magic' || /世界规则|法则/.test(routed.entry.name ?? '')
  );
}

function isRaceCoreOverviewEntry(routed: RoutedLoreEntry): boolean {
  if (routed.book.partition !== 'race') return false;
  if (hasExplicitActivation(routed)) return false;
  const slug = entrySlug(routed.entry.uid);
  if (slug === 'monster' || slug === 'reproduction') return false;
  const section = loreEntrySection(routed.book, routed.entry);
  return (
    section === 'fixed' ||
    slug === 'overview' ||
    slug === 'bloodlines' ||
    slug === 'sapient_beings' ||
    slug === 'peoples' ||
    slug === 'heritage' ||
    slug === 'mixed_ancestry'
  );
}

/** 按 `entityType` 判断某条目是否属于常规必需规则 */
function isCoreRuleForEntityType(
  routed: RoutedLoreEntry,
  entityType: EntityGenType,
  combatExtraSlugs: ReadonlySet<string>,
): boolean {
  if (isTravelUtilityEntry(routed) || isFullCombatDmEntry(routed)) return false;
  if (isSupersededDuplicateRule(routed, combatExtraSlugs)) return false;

  switch (entityType) {
    case 'character':
      return (
        isNamingRuleEntry(routed) ||
        isRaceCoreOverviewEntry(routed) ||
        isTierRuleEntry(routed) ||
        isWorldCoreRuleEntry(routed) ||
        isCoreStatsEntry(routed) ||
        isGenerationRuleEntry(routed) ||
        isQualityRuleEntry(routed) ||
        isStatusRuleEntry(routed) ||
        ((routed.book.partition === 'faction' || routed.book.partition === 'organization') &&
          !hasExplicitActivation(routed) &&
          isOverviewLikeEntry(routed))
      );

    case 'equipment':
      return (
        isQualityRuleEntry(routed) ||
        isGenerationRuleEntry(routed) ||
        isCoreStatsEntry(routed) ||
        isPriceRuleEntry(routed)
      );

    case 'item':
      return (
        isGenerationRuleEntry(routed) || isQualityRuleEntry(routed) || isPriceRuleEntry(routed)
      );

    case 'skill':
      return (
        isGenerationRuleEntry(routed) ||
        isCoreStatsEntry(routed) ||
        isQualityRuleEntry(routed) ||
        isStatusRuleEntry(routed) ||
        isCombatOverviewEntry(routed)
      );

    case 'status':
      return isStatusRuleEntry(routed) || isCoreStatsEntry(routed) || isQualityRuleEntry(routed);

    case 'ascension':
      return (
        isAscensionRuleEntry(routed) ||
        isTierRuleEntry(routed) ||
        isCoreStatsEntry(routed) ||
        isQualityRuleEntry(routed) ||
        isWorldCoreRuleEntry(routed)
      );
  }
}

// ========== Cue Extraction & Matching ==========

interface ResolvedItemCues {
  /** 仅来自当前请求项本身的文本（用于匹配产地/材质/行业/特殊来源，不混入无关场景地名） */
  requestText: string;
  /** 含归属者属性（种族/职业/身份）与请求正文的匹配文本 */
  fullText: string;
  /** 仅用于地点匹配的切分段（character 含当前场景+出身地；物品/装备仅含显式出身地与请求势力） */
  locationSegments: string[];
  /** 仅角色名/归属者名集合 */
  characterNames: Set<string>;
  /** 种族线索（显式种族 + 技能/状态/登神时的归属者种族） */
  raceHints: string[];
  /** 扩展后的行业/工艺辅助关键词 */
  expandedDomainHints: string[];
  /** 是否触发高阶/登神线索 */
  hasAscensionCue: boolean;
  /** 是否触发战斗线索 */
  hasCombatCue: boolean;
  /** 是否触发魔物/生态线索 */
  hasMonsterCue: boolean;
  /** 是否触发任务/委托线索 */
  hasQuestCue: boolean;
  /** 是否触发状态效果线索（如药剂/毒药/祝福类物品或带状态装备） */
  hasStatusCue: boolean;
}

function expandLocationSegments(raw: string | undefined): string[] {
  if (!raw || !raw.trim()) return [];
  const base = splitLocationSegments(raw);
  const mapIndex = getMapIndex();
  const expanded = new Set<string>(base);
  if (mapIndex) {
    for (const seg of base) {
      for (const ancestor of resolveLocationHierarchy(mapIndex, seg)) {
        if (ancestor.trim()) expanded.add(ancestor.trim());
      }
    }
    for (const ancestor of resolveLocationHierarchy(mapIndex, raw)) {
      if (ancestor.trim()) expanded.add(ancestor.trim());
    }
  }
  return [...expanded];
}

function findOwnerCharacter(
  ownerName: string | undefined,
  characters: readonly CharacterState[] | undefined,
): CharacterState | undefined {
  if (!ownerName || !characters?.length) return undefined;
  return characters.find((c) => c.name === ownerName || c.id === ownerName);
}

function parseTierNumber(tier: string | undefined, bodyText: string | undefined): number {
  const fromAttr = tier?.match(/[1-7]/)?.[0];
  if (fromAttr) return Number(fromAttr);
  const fromBody = bodyText?.match(/\bT([1-7])\b|第([五六七567])层级/i);
  if (fromBody) {
    if (fromBody[1]) return Number(fromBody[1]);
    if (fromBody[2]) {
      const map: Record<string, number> = { 五: 5, 六: 6, 七: 7, '5': 5, '6': 6, '7': 7 };
      return map[fromBody[2]] ?? 0;
    }
  }
  return 0;
}

function deriveDomainHints(item: EntityLoreItemRequest, text: string): string[] {
  const hints: string[] = [];
  const combined = [item.industry, item.craft, item.material, item.specialSource, item.slot, text]
    .filter(Boolean)
    .join(' ');
  if (/锻造|打铁|铁匠|铁剑|长剑|钢|武器|护甲|铠|盾|战锤|铁砧|淬火/.test(combined)) {
    hints.push('锻造', '铁匠');
  }
  if (/炼金|药水|药剂|魔药|丹药|毒药|草药|制药|调配/.test(combined)) {
    hints.push('炼金');
  }
  if (/采集|矿石|矿脉|草药|素材|材料|收购|贸易|商队|货物/.test(combined)) {
    hints.push('材料', '采集', '贸易');
  }
  if (/魔导|符文|法阵|魔石|魔晶|炼金机械|魔导具/.test(combined)) {
    hints.push('魔导');
  }
  if (/裁缝|织物|丝绸|礼服|长袍|服饰|珠宝|奢侈/.test(combined)) {
    hints.push('服装与奢侈品');
  }
  if (/技能书|秘籍|卷轴|教学|课程|导师|剑术课/.test(combined)) {
    hints.push('技能书', '技能课程');
  }
  if (/黑市|走私|违禁|地下交易/.test(combined)) {
    hints.push('黑市');
  }
  if (/公会|委托|回执|悬赏/.test(combined)) {
    hints.push('冒险者公会');
  }
  if (/银行|票据|汇票|贷款|抵押|存款/.test(combined)) {
    hints.push('银行');
  }
  if (/魔宠|使魔|契约兽/.test(combined)) {
    hints.push('魔宠');
  }
  return hints;
}

function buildItemCues(
  item: EntityLoreItemRequest,
  request: EntityLoreFilterRequest,
): ResolvedItemCues {
  const ownerChar = findOwnerCharacter(item.owner, request.characters);
  const ownerFaction =
    typeof ownerChar?.customFields?.faction === 'string' ? ownerChar.customFields.faction : '';

  const requestParts = [
    item.characterName,
    item.race,
    item.faction,
    item.originLocation,
    item.currentLocation,
    item.material,
    item.industry,
    item.craft,
    item.specialSource,
    item.slot,
    item.quality,
    item.bodyText,
    ...(request.extraCues ?? []),
  ].filter((s): s is string => typeof s === 'string' && s.trim().length > 0 && s.trim() !== '未知');

  const requestText = requestParts.join('\n');

  // 技能/状态/登神需要结合归属者的种族、职业与特殊机制；普通铁剑/普通道具不因主角种族而硬拉种族条目
  const includeOwnerRace =
    item.entityType === 'skill' || item.entityType === 'status' || item.entityType === 'ascension';
  const raceHints: string[] = [];
  if (item.race && item.race !== '未知') raceHints.push(item.race);
  if (includeOwnerRace && ownerChar?.race) raceHints.push(ownerChar.race);

  const ownerExtraParts: string[] = [];
  if (includeOwnerRace && ownerChar) {
    if (ownerChar.race) ownerExtraParts.push(ownerChar.race);
    if (ownerChar.occupation?.length) ownerExtraParts.push(...ownerChar.occupation);
    if (ownerChar.identity?.length) ownerExtraParts.push(...ownerChar.identity);
    if (ownerFaction) ownerExtraParts.push(ownerFaction);
  }

  // 角色生成会参考当前场景所在地与出身地；普通物品/装备只在请求显式给出产地或势力时才匹配地点/势力
  const locationSegments: string[] = [];
  if (item.entityType === 'character') {
    locationSegments.push(
      ...expandLocationSegments(request.sceneLocation),
      ...expandLocationSegments(item.currentLocation),
      ...expandLocationSegments(item.originLocation),
      ...expandLocationSegments(item.faction),
    );
  } else {
    locationSegments.push(
      ...expandLocationSegments(item.originLocation),
      ...expandLocationSegments(item.faction),
    );
  }

  const expandedDomainHints = deriveDomainHints(item, requestText);

  const fullText = [
    requestText,
    ...ownerExtraParts,
    ...expandedDomainHints,
    ...(item.entityType === 'character' ? locationSegments : []),
  ]
    .filter(Boolean)
    .join('\n');

  const characterNames = new Set<string>();
  if (item.characterName?.trim()) characterNames.add(item.characterName.trim());
  if (item.owner?.trim()) characterNames.add(item.owner.trim());

  const tierNum = Math.max(
    parseTierNumber(item.tier, item.bodyText),
    includeOwnerRace && ownerChar ? ownerChar.tier : 0,
  );
  const hasAscensionCue =
    item.entityType === 'ascension' ||
    tierNum >= 5 ||
    /登神|神性|权能|神格|神国|法则|要素|神话|唯一|ascension/i.test(fullText);
  const hasCombatCue =
    item.characterType === 'enemy' ||
    /战斗|战技|敌对|首领|boss|护盾|破防|暴击|伤害/i.test(requestText);
  const hasMonsterCue = /魔物|魔兽|怪物|妖兽|领主级|巢穴|异兽/.test(fullText);
  const hasQuestCue = /任务|委托|悬赏|回执|凭证|契约书/.test(requestText);
  const hasStatusCue =
    item.entityType === 'status' ||
    /中毒|灼烧|流血|冰冻|麻痹|诅咒|祝福|增益|减益|药水|药剂|毒药|buff|debuff/i.test(requestText);

  return {
    requestText,
    fullText,
    locationSegments: [...new Set(locationSegments)],
    characterNames,
    raceHints,
    expandedDomainHints,
    hasAscensionCue,
    hasCombatCue,
    hasMonsterCue,
    hasQuestCue,
    hasStatusCue,
  };
}

/** 词条匹配文本（大小写不敏感，过滤长度 < 2 的噪声词） */
function textIncludesTerm(haystackLower: string, term: string): boolean {
  const normalized = term.trim().toLowerCase();
  if (normalized.length < 2) return false;
  return haystackLower.includes(normalized);
}

/** 检查条目的 `activation` / `aliases` / `key` / 名称是否命中某一组线索 */
function matchesEntrySignals(
  routed: RoutedLoreEntry,
  cues: ResolvedItemCues,
  options: { allowSceneLocations: boolean; matchText: string },
): boolean {
  const entry = routed.entry;
  const meta = entry.extra?.lore;
  const act = meta?.activation;
  const lowerText = options.matchText.toLowerCase();

  // 1. 角色激活（character 分区或显式 activation.characters）
  if (act?.characters?.length) {
    for (const ch of act.characters) {
      if (cues.characterNames.has(ch) || textIncludesTerm(lowerText, ch)) return true;
    }
  }

  // 2. 地点激活
  if (act?.locations?.length) {
    for (const loc of act.locations) {
      if (!loc.trim()) continue;
      if (
        options.allowSceneLocations &&
        cues.locationSegments.some((seg) => seg.includes(loc) || loc.includes(seg))
      ) {
        return true;
      }
      if (textIncludesTerm(lowerText, loc)) return true;
    }
  }

  // 3. 关键词激活 + aliases
  if (act?.keywords?.length) {
    for (const kw of act.keywords) {
      if (textIncludesTerm(lowerText, kw)) return true;
    }
  }
  if (meta?.aliases?.length) {
    for (const alias of meta.aliases) {
      if (textIncludesTerm(lowerText, alias)) return true;
    }
  }

  // 4. `readWhen` 中的显式关键词分支（如节庆名被直接提及）
  if (act?.readWhen?.any?.length) {
    for (const branch of act.readWhen.any) {
      if (branch.keywords?.some((kw) => textIncludesTerm(lowerText, kw))) return true;
    }
  }

  // 5. 若无显式 activation，才回退到条目 `key` 与干净名称词（避免把 `[国名-城名]` 标题前缀当城邦匹配）
  if (!hasExplicitActivation(routed)) {
    for (const k of entry.key ?? []) {
      if (k.startsWith('[[') || k.startsWith('/')) continue;
      if (textIncludesTerm(lowerText, k)) return true;
    }
    for (const token of extractCleanNameTokens(entry.name ?? '')) {
      if (textIncludesTerm(lowerText, token)) return true;
    }
  }

  return false;
}

/** 按 `entityType` 与请求线索判断非核心条目是否需要作为补充拉入 */
function matchesContextForItem(
  routed: RoutedLoreEntry,
  item: EntityLoreItemRequest,
  cues: ResolvedItemCues,
  combatExtraSlugs: ReadonlySet<string>,
): boolean {
  if (isSupersededDuplicateRule(routed, combatExtraSlugs)) return false;

  const partition = routed.book.partition;
  const slug = entrySlug(routed.entry.uid);

  // 旅行/地图运行时条目：仅服务于叙事层地图/行程渲染，不因角色或物品正文出现“马车/坐骑”等词自动拉入
  if (isTravelUtilityEntry(routed)) {
    return false;
  }

  // 完整战斗 DM 协议：普通实体生成不拉入 17k 完整战斗协议
  if (isFullCombatDmEntry(routed)) {
    return false;
  }

  // `system_core`：体积可达 38k，仅用于 stDefinitions 供值（由 lore-definitions 读取）；
  // 除非请求显式点名系统核心本身，不整段注入正文
  if (partition === 'system_core') {
    return (
      /系统核心|起源印记|命定系统/.test(cues.requestText) &&
      matchesEntrySignals(routed, cues, {
        allowSceneLocations: false,
        matchText: cues.requestText,
      })
    );
  }

  // `character` 分区：只有当该角色名被当前请求显式提及才拉入
  if (partition === 'character') {
    return matchesEntrySignals(routed, cues, {
      allowSceneLocations: false,
      matchText: cues.requestText,
    });
  }

  // `faction` 分区：
  // - `character` 匹配当前地点、出身地点、显式势力与正文线索
  // - 装备/道具/技能/状态/登神仅在请求本身显式提及产地/势力/城市时匹配（普通铁剑绝不拉入无关城市名录）
  if (partition === 'faction') {
    if (isOverviewLikeEntry(routed)) return false;
    return matchesEntrySignals(routed, cues, {
      allowSceneLocations: item.entityType === 'character',
      matchText: item.entityType === 'character' ? cues.fullText : cues.requestText,
    });
  }

  // `race` 分区：
  // - `character` / `skill` / `status` / `ascension` 匹配请求种族与（技能/状态/登神的）归属者种族
  // - `equipment` / `item` 仅在请求本身显式提及种族工艺/材质时匹配
  if (partition === 'race') {
    if (slug === 'monster') return cues.hasMonsterCue;
    if (isRaceCoreOverviewEntry(routed)) return false;
    const raceText =
      item.entityType === 'equipment' || item.entityType === 'item'
        ? cues.requestText
        : [cues.fullText, ...cues.raceHints].join('\n');
    return matchesEntrySignals(routed, cues, {
      allowSceneLocations: false,
      matchText: raceText,
    });
  }

  // `industry` 分区：按材料/行业/工艺/特殊来源匹配（含泛化工艺关键词）
  if (partition === 'industry') {
    if (isOverviewLikeEntry(routed)) {
      return Boolean(item.industry || item.craft || item.material);
    }
    return matchesEntrySignals(routed, cues, {
      allowSceneLocations: false,
      matchText: cues.fullText,
    });
  }

  // `organization` 分区：按势力/公会/教会/商会等请求线索匹配
  if (partition === 'organization') {
    if (isOverviewLikeEntry(routed)) return false;
    return matchesEntrySignals(routed, cues, {
      allowSceneLocations: false,
      matchText: cues.fullText,
    });
  }

  // `world_setting` 分区：按登神/层级/宗教历史等线索按需补充
  if (partition === 'world_setting') {
    if (isAscensionRuleEntry(routed)) return cues.hasAscensionCue;
    if (isTierRuleEntry(routed))
      return cues.hasAscensionCue || /层级|进阶|突破/.test(cues.fullText);
    if (slug === 'overview') {
      return (
        item.entityType === 'character' &&
        /历史|纪元|宗教|圣灵|神明|信仰|历法|教会|神殿/.test(cues.fullText)
      );
    }
    return matchesEntrySignals(routed, cues, {
      allowSceneLocations: false,
      matchText: cues.requestText,
    });
  }

  // `combat_extra` 分区：战斗协议概览在敌对角色或战斗线索下补充
  if (partition === 'combat_extra') {
    if (isCombatOverviewEntry(routed)) {
      return cues.hasCombatCue || item.entityType === 'skill';
    }
    return matchesEntrySignals(routed, cues, {
      allowSceneLocations: false,
      matchText: cues.requestText,
    });
  }

  // `extra_setting` 分区：按具体机制线索补充
  if (partition === 'extra_setting') {
    if (slug === 'status_rules') return cues.hasStatusCue;
    if (slug === 'quests_and_commissions') return cues.hasQuestCue;
    if (slug === 'economic_price_guide') {
      return /价格|售价|价值|金币|银币|铜币|商店|出售|购买/.test(cues.requestText);
    }
    if (slug === 'affinity') {
      return item.entityType === 'character' && /好感|倾慕|爱慕|亲密|恋人/.test(cues.requestText);
    }
    if (slug === 'revival') {
      return /复活|重生|濒死|死而复生/.test(cues.requestText);
    }
    return matchesEntrySignals(routed, cues, {
      allowSceneLocations: false,
      matchText: cues.requestText,
    });
  }

  // 其余分区（monster_ecology / adventure_area / dlc / event / creative_workshop 等）：
  // 必须显式命中条目信号才拉入
  return matchesEntrySignals(routed, cues, {
    allowSceneLocations: item.entityType === 'character',
    matchText: item.entityType === 'character' ? cues.fullText : cues.requestText,
  });
}

// ========== Core Filter Function ==========

function countByCategory(entries: readonly RoutedLoreEntry[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const r of entries) {
    const cat = entryCategory(r);
    counts[cat] = (counts[cat] ?? 0) + 1;
  }
  return counts;
}

/**
 * 核心局部筛选入口：
 * 1. 先走 `resolveLoreDependenciesForAgent('entity_gen', ...)` 锁死权限上限、禁用、硬排除与依赖合法性；
 * 2. 按 `request.items` 中每个 `entityType` 与上下文线索选取必需规则与场景补充；
 * 3. 对角色命中的城邦/地名，经已验证的 `dependsOn` 闭包保留其所属国家，并补充该国 `section === 'region'` 文化条目；
 * 4. 合并混合批次结果并按 `key` 去重，连同有效依赖闭包一起输出收窄后的 `WorldBook[]` 与诊断。
 */
export function filterEntityLoreForRequest(
  books: readonly WorldBook[],
  request: EntityLoreFilterRequest,
): EntityLoreFilterResult {
  // 把请求中的全部线索文本并入 excludeKeywords 判定文本，确保硬排除在请求侧同样生效
  const combinedRecentParts = [
    request.recentText ?? '',
    request.sceneLocation ?? '',
    ...(request.extraCues ?? []),
    ...request.items.flatMap((it) => [
      it.characterName ?? '',
      it.owner ?? '',
      it.race ?? '',
      it.faction ?? '',
      it.originLocation ?? '',
      it.currentLocation ?? '',
      it.material ?? '',
      it.industry ?? '',
      it.craft ?? '',
      it.specialSource ?? '',
      it.bodyText ?? '',
    ]),
  ].filter(Boolean);
  const effectiveRecentText = combinedRecentParts.join('\n');

  const effectiveReadContext: LoreReadContext | undefined = request.readContext
    ? {
        ...request.readContext,
        recentText: [request.readContext.recentText, effectiveRecentText]
          .filter(Boolean)
          .join('\n'),
      }
    : undefined;

  // Step 1: 唯一合法性闸门（audiences 上限 + enabled + excludeKeywords + readWhen + dependsOn 闭包）
  const validity = resolveLoreDependenciesForAgent(
    'entity_gen',
    books,
    effectiveRecentText,
    effectiveReadContext,
  );
  const validEntries = validity.entries;
  const validByKey = new Map(validEntries.map((r) => [r.key, r] as const));

  // 收集 combat_extra 已提供的规则 slug，避免 extra_setting 重复注入同一份规则
  const combatExtraSlugs = new Set<string>();
  for (const r of validEntries) {
    if (r.book.partition === 'combat_extra') {
      combatExtraSlugs.add(entrySlug(r.entry.uid));
    }
  }

  // 若请求未提供任何 items，默认按通用非角色实体（equipment + item + skill）兜底，避免丢失基础规则
  const items: EntityLoreItemRequest[] =
    request.items.length > 0
      ? request.items
      : [{ entityType: 'equipment' }, { entityType: 'item' }, { entityType: 'skill' }];

  const entityTypes = [...new Set(items.map((it) => it.entityType))];
  const itemCuesList = items.map((item) => ({ item, cues: buildItemCues(item, request) }));
  const hasCharacterItem = entityTypes.includes('character');

  const selectedReasons = new Map<string, EntityLoreSelectionReason>();
  const whitelistSet = new Set(request.whitelistKeys ?? []);
  const appliedWhitelistKeys: string[] = [];

  const markSelected = (key: string, reason: EntityLoreSelectionReason) => {
    if (!validByKey.has(key)) return;
    if (!selectedReasons.has(key)) {
      selectedReasons.set(key, reason);
    }
  };

  // Step 2a: 显式白名单（前提：已通过 validity，绝不拉回禁用/硬排除/无权限条目）
  for (const key of whitelistSet) {
    if (validByKey.has(key)) {
      markSelected(key, 'whitelist');
      appliedWhitelistKeys.push(key);
    }
  }

  // Step 2b: 条目级 `required: true` 规则（无 activation 且非旅行/系统核心体 = 全局必选；有 activation = 命中即必选）
  for (const r of validEntries) {
    if (r.entry.extra?.lore?.required !== true) continue;
    // system_core 体积可达 38k，其字面 {{setvar}} 供值由 buildLoreDefinitions 独立提供；
    // 除非显式白名单或请求提及系统核心/登神，不作为全局必选整段灌入普通物品或角色提示词
    if (r.book.partition === 'system_core') {
      const wantsCore =
        entityTypes.includes('ascension') ||
        itemCuesList.some(({ cues }) => /系统核心|起源印记|命定系统/.test(cues.requestText));
      if (wantsCore) markSelected(r.key, 'always-required');
      continue;
    }
    if (isTravelUtilityEntry(r)) {
      continue;
    }
    if (!hasExplicitActivation(r)) {
      markSelected(r.key, 'always-required');
      continue;
    }
    const activated = itemCuesList.some(({ item, cues }) =>
      matchesEntrySignals(r, cues, {
        allowSceneLocations: item.entityType === 'character',
        matchText: item.entityType === 'character' ? cues.fullText : cues.requestText,
      }),
    );
    if (activated) {
      markSelected(r.key, 'always-required');
    }
  }

  // Step 2c: 按每个 item 的 `entityType` 与请求线索选取核心规则 + 场景补充（混合批次自然求并集）
  for (const { item, cues } of itemCuesList) {
    for (const r of validEntries) {
      if (isCoreRuleForEntityType(r, item.entityType, combatExtraSlugs)) {
        markSelected(r.key, 'type-core');
      } else if (matchesContextForItem(r, item, cues, combatExtraSlugs)) {
        markSelected(r.key, 'context-match');
      }
    }
  }

  // Step 2d: 角色路径下，若命中了某城市/子势力，经其已验证的 `dependsOn` 父势力补充同属国家的 `section === 'region'` 文化条目
  if (hasCharacterItem) {
    const matchedRegionLocations = new Set<string>();
    for (const rootKey of [...selectedReasons.keys()]) {
      const closure = validity.closures.get(rootKey) ?? [];
      for (const member of closure) {
        if (member.book.partition !== 'faction') continue;
        if (loreEntrySection(member.book, member.entry) !== 'region') continue;
        for (const loc of member.entry.extra?.lore?.activation?.locations ?? []) {
          if (loc.trim()) matchedRegionLocations.add(loc.trim());
        }
      }
    }
    if (matchedRegionLocations.size > 0) {
      for (const r of validEntries) {
        if (r.book.partition !== 'faction') continue;
        if (loreEntrySection(r.book, r.entry) !== 'region') continue;
        const locs = r.entry.extra?.lore?.activation?.locations ?? [];
        if (locs.some((loc) => matchedRegionLocations.has(loc.trim()))) {
          markSelected(r.key, 'context-match');
        }
      }
    }
  }

  // Step 3: 展开所有选中根的已验证依赖闭包并去重（绝不引入禁用/无权限/排除条目）
  const finalMap = new Map<string, RoutedLoreEntry>();
  const dependencyKeys: string[] = [];

  for (const rootKey of selectedReasons.keys()) {
    const closure = validity.closures.get(rootKey);
    if (!closure) continue;
    for (const member of closure) {
      if (!finalMap.has(member.key)) {
        finalMap.set(member.key, member);
        if (!selectedReasons.has(member.key)) {
          selectedReasons.set(member.key, 'dependency');
          dependencyKeys.push(member.key);
        }
      }
    }
  }

  // Step 4: 保持原书顺序与书内条目顺序构建收窄后的 `WorldBook[]`（不修改入参）
  const selectedKeySet = new Set(finalMap.keys());
  const scopedBooks: WorldBook[] = books.map((book) => ({
    ...book,
    entries: (book.entries ?? []).filter((entry) => selectedKeySet.has(loreEntryKey(book, entry))),
  }));

  const orderedEntries: RoutedLoreEntry[] = [];
  const omittedEntries: RoutedLoreEntry[] = [];
  for (const r of validEntries) {
    if (selectedKeySet.has(r.key)) orderedEntries.push(r);
    else omittedEntries.push(r);
  }

  const baselineRawChars = validEntries.reduce((sum, r) => sum + (r.entry.content?.length ?? 0), 0);
  const selectedRawChars = orderedEntries.reduce(
    (sum, r) => sum + (r.entry.content?.length ?? 0),
    0,
  );

  const selectionReasonsObj: Record<string, EntityLoreSelectionReason> = {};
  for (const [k, reason] of selectedReasons) {
    if (selectedKeySet.has(k)) selectionReasonsObj[k] = reason;
  }

  const diagnostics: EntityLoreFilterDiagnostics = {
    entityTypes,
    baselineEntryCount: validEntries.length,
    baselineRawChars,
    selectedEntryCount: orderedEntries.length,
    selectedRawChars,
    omittedEntryCount: omittedEntries.length,
    countsByCategory: countByCategory(orderedEntries),
    baselineCountsByCategory: countByCategory(validEntries),
    selectedKeys: orderedEntries.map((r) => r.key),
    dependencyKeys,
    whitelistKeys: appliedWhitelistKeys,
    rejectedRoots: validity.rejectedRoots,
    excludedEntries: validity.excludedEntries,
    selectionReasons: selectionReasonsObj,
  };

  return {
    books: scopedBooks,
    entries: orderedEntries,
    validEntries,
    omittedEntries,
    diagnostics,
  };
}

// ========== Request Builders for Every entity_gen Entry Point ==========

function resolvePlayerSceneLocation(ctx: AgentContext): string {
  const player = ctx.characters?.find((c) => c.type === 'player');
  return player?.location?.trim() ?? '';
}

function normalizeEntityType(raw: string | undefined): EntityGenType {
  const v = (raw ?? '').trim().toLowerCase();
  if (
    v === 'character' ||
    v === 'equipment' ||
    v === 'item' ||
    v === 'skill' ||
    v === 'status' ||
    v === 'ascension'
  ) {
    return v;
  }
  if (v === 'inventory' || v === 'consumable' || v === 'material') return 'item';
  return 'item';
}

/** 从 `<entity_gen_request>` marker 列表构造筛选请求（角色生成、批量生成共用） */
export function buildEntityLoreRequestFromMarkers(
  markers: readonly EntityGenRequestMarker[],
  ctx: AgentContext,
  options?: {
    extraCues?: string[];
    whitelistKeys?: string[];
    originLocation?: string;
  },
): EntityLoreFilterRequest {
  const sceneLocation = resolvePlayerSceneLocation(ctx);
  const items: EntityLoreItemRequest[] = markers.map((m) => {
    const attrs = m.attributes ?? ({} as EntityGenRequestMarker['attributes']);
    return {
      entityType: normalizeEntityType(attrs.entityType),
      owner: attrs.owner,
      characterName: attrs.characterName,
      race: attrs.race,
      tier: attrs.tier,
      characterType: attrs.characterType,
      faction: attrs.faction,
      specialSource: attrs.source,
      originLocation: options?.originLocation,
      currentLocation: attrs.entityType === 'character' ? sceneLocation : undefined,
      bodyText: m.bodyText ?? m.rawContent ?? '',
    };
  });

  return {
    items,
    sceneLocation,
    extraCues: options?.extraCues,
    whitelistKeys: options?.whitelistKeys,
    characters: ctx.characters ?? [],
    recentText: loreRecentText(ctx),
    readContext: ctx.loreReadContext,
  };
}

/** 从单条目重铸请求构造筛选请求 */
export function buildEntityLoreRequestFromRewrite(
  target: { kind: 'skill' | 'equipment' | 'inventory'; entry: Record<string, any> },
  characterId: string,
  userDescription: string | undefined,
  ctx: AgentContext,
): EntityLoreFilterRequest {
  const entityType: EntityGenType =
    target.kind === 'skill' ? 'skill' : target.kind === 'equipment' ? 'equipment' : 'item';
  const bodyParts = [
    target.entry.name,
    target.entry.description,
    target.entry.protocolText,
    ...(Array.isArray(target.entry.tags) ? target.entry.tags : []),
    userDescription,
  ].filter((s): s is string => typeof s === 'string' && s.trim().length > 0);

  return {
    items: [
      {
        entityType,
        owner: characterId,
        slot: typeof target.entry.slot === 'string' ? target.entry.slot : undefined,
        quality:
          typeof target.entry.quality === 'string'
            ? target.entry.quality
            : typeof target.entry.rarity === 'string'
              ? target.entry.rarity
              : undefined,
        bodyText: bodyParts.join('\n'),
      },
    ],
    sceneLocation: resolvePlayerSceneLocation(ctx),
    extraCues: userDescription ? [userDescription] : undefined,
    characters: ctx.characters ?? [],
    recentText: loreRecentText(ctx),
    readContext: ctx.loreReadContext,
  };
}

/** 从制作链产物请求构造筛选请求（`craft-gen-chain` → `entity_gen` 共用） */
export interface CraftEntityLoreMeta {
  owner?: string;
  productName?: string;
  industry?: string;
  materials?: string;
  quality?: string;
  itemRequests?: Array<{
    type: 'equipment' | 'inventory';
    slot?: string;
    quality?: string;
    description: string;
  }>;
}

export function buildEntityLoreRequestFromCraft(
  itemRequestsXML: string,
  craftDataXML: string,
  ctx: AgentContext,
  meta?: CraftEntityLoreMeta,
): EntityLoreFilterRequest {
  const items: EntityLoreItemRequest[] = [];
  if (meta?.itemRequests?.length) {
    for (const req of meta.itemRequests) {
      items.push({
        entityType: req.type === 'equipment' ? 'equipment' : 'item',
        owner: meta.owner,
        slot: req.slot,
        quality: req.quality ?? meta.quality,
        industry: meta.industry,
        material: meta.materials,
        craft: meta.industry,
        specialSource: 'craft',
        bodyText: [meta.productName, req.description, meta.materials].filter(Boolean).join('\n'),
      });
    }
  } else {
    items.push(
      ...parseRequestsFromText(itemRequestsXML, {
        owner: meta?.owner,
        industry: meta?.industry,
        material: meta?.materials,
        quality: meta?.quality,
        specialSource: 'craft',
      }),
    );
  }

  return {
    items:
      items.length > 0
        ? items
        : [
            {
              entityType: 'equipment',
              owner: meta?.owner,
              industry: meta?.industry,
              material: meta?.materials,
              craft: meta?.industry,
              quality: meta?.quality,
              specialSource: 'craft',
              bodyText: [meta?.productName, itemRequestsXML, craftDataXML]
                .filter(Boolean)
                .join('\n'),
            },
          ],
    sceneLocation: resolvePlayerSceneLocation(ctx),
    extraCues: [craftDataXML].filter(Boolean),
    characters: ctx.characters ?? [],
    recentText: loreRecentText(ctx),
    readContext: ctx.loreReadContext,
  };
}

/**
 * 从模板 `localParams` 兜底推断 `EntityLoreFilterRequest`：
 * 即使调用方直接调 `buildAgentMessages('entity_gen', ...)` / `buildAgentMessagesAsync('entity_gen', ...)`
 * 而未显式传 `entityLoreRequest`，仍能统一按同一筛选规则缩小读取范围。
 */
export function inferEntityLoreFilterRequestFromLocalParams(
  ctx: AgentContext,
  localParams?: Record<string, string>,
): EntityLoreFilterRequest {
  const entityReq = localParams?.ENTITY_REQUEST ?? localParams?.CHAR_DETECT ?? '';
  const craftResult = localParams?.CRAFT_RESULT ?? '';
  const rewriteTarget = localParams?.REWRITE_TARGET ?? '';
  const rewriteReason = localParams?.REWRITE_REASON ?? '';
  const sceneLocation = resolvePlayerSceneLocation(ctx);

  const items: EntityLoreItemRequest[] = [];

  // 1. 角色模式特征
  if (/实体类型:\s*character/i.test(entityReq)) {
    const race = entityReq.match(/种族:\s*([^\n]+)/)?.[1]?.trim();
    const tier = entityReq.match(/层级:\s*([^\n]+)/)?.[1]?.trim();
    const faction = entityReq.match(/势力:\s*([^\n]+)/)?.[1]?.trim();
    const characterType = entityReq.match(/类型:\s*([^\n]+)/)?.[1]?.trim();
    const characterName = entityReq.match(/指定名称:\s*([^\n（(]+)/)?.[1]?.trim();
    items.push({
      entityType: 'character',
      characterName,
      race,
      tier,
      faction,
      characterType,
      currentLocation: sceneLocation,
      bodyText: entityReq,
    });
  } else if (/<entity_gen_request\b/i.test(entityReq)) {
    const re = /<entity_gen_request\b([^>]*)>([\s\S]*?)<\/entity_gen_request>/gi;
    let m: RegExpExecArray | null;
    while ((m = re.exec(entityReq)) !== null) {
      const attrs = parseSimpleXmlAttrs(m[1] ?? '');
      items.push({
        entityType: normalizeEntityType(attrs.type),
        owner: attrs.owner,
        characterName: attrs.characterName,
        race: attrs.race,
        tier: attrs.tier,
        faction: attrs.faction,
        characterType: attrs.characterType,
        specialSource: attrs.source,
        currentLocation: attrs.type === 'character' ? sceneLocation : undefined,
        bodyText: (m[2] ?? '').trim(),
      });
    }
  } else if (/<request\b/i.test(entityReq)) {
    items.push(
      ...parseRequestsFromText(entityReq, {
        specialSource: craftResult ? 'craft' : undefined,
      }),
    );
  } else if (/重铸模式/.test(entityReq) || rewriteTarget.trim().length > 0) {
    const typeMatch = entityReq.match(/类型\s*(skill|equipment|item|status|ascension)/i)?.[1];
    items.push({
      entityType: normalizeEntityType(typeMatch ?? 'equipment'),
      bodyText: [entityReq, rewriteTarget, rewriteReason].filter(Boolean).join('\n'),
    });
  } else if (craftResult.trim().length > 0) {
    items.push({
      entityType: 'equipment',
      specialSource: 'craft',
      bodyText: [entityReq, craftResult].filter(Boolean).join('\n'),
    });
  } else if (entityReq.trim().length > 0) {
    items.push({
      entityType: guessEntityTypeFromFreeText(entityReq),
      bodyText: entityReq,
    });
  }

  return {
    items,
    sceneLocation,
    extraCues: [craftResult, rewriteTarget, rewriteReason].filter(Boolean),
    characters: ctx.characters ?? [],
    recentText: loreRecentText(ctx),
    readContext: ctx.loreReadContext,
  };
}

function parseSimpleXmlAttrs(attrStr: string): Record<string, string> {
  const out: Record<string, string> = {};
  const re = /(\w+)\s*=\s*"([^"]*)"/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(attrStr)) !== null) {
    out[m[1]] = m[2];
  }
  return out;
}

function parseRequestsFromText(
  xml: string,
  defaults?: Partial<EntityLoreItemRequest>,
): EntityLoreItemRequest[] {
  const items: EntityLoreItemRequest[] = [];
  const re = /<request\b([^>]*)>([\s\S]*?)<\/request>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml)) !== null) {
    const attrs = parseSimpleXmlAttrs(m[1] ?? '');
    items.push({
      ...defaults,
      entityType: normalizeEntityType(attrs.type),
      owner: attrs.owner ?? defaults?.owner,
      slot: attrs.slot ?? defaults?.slot,
      quality: attrs.quality ?? defaults?.quality,
      bodyText: (m[2] ?? '').trim(),
    });
  }
  return items;
}

function guessEntityTypeFromFreeText(text: string): EntityGenType {
  if (/登神|神格|神国|权能|法则/.test(text)) return 'ascension';
  if (/状态效果|减益|增益|中毒|灼烧|诅咒/.test(text)) return 'status';
  if (/技能|魔法|战技|被动|主动技/.test(text)) return 'skill';
  if (/角色|NPC|人物|出身|外貌|性格/i.test(text)) return 'character';
  if (/武器|长剑|铁剑|护甲|铠甲|盾牌|戒指|项链|法杖|长弓|装备/.test(text)) return 'equipment';
  return 'item';
}

// ========== Tool Capability Gate & Scoped Lore Query Tool ==========

export const ENTITY_LORE_QUERY_TOOL_NAME = 'query_lore';

const EJS_TAG_RE = /<%|%>/;

function clonePlainData<T>(value: T): T {
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map((v) => clonePlainData(v)) as unknown as T;
  if (value instanceof Date) return new Date(value.getTime()) as unknown as T;
  const proto = Object.getPrototypeOf(value) as object | null;
  if (proto !== Object.prototype && proto !== null) return value;
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(value as Record<string, unknown>)) {
    if (DANGEROUS_PATH_SEGMENTS.has(k)) continue;
    out[k] = clonePlainData((value as Record<string, unknown>)[k]);
  }
  return out as unknown as T;
}

/**
 * 解析最终允许的工具列表与工具名白名单集合（注册与执行共用同一份真源）：
 * - `allowedToolIds === undefined`：允许全部 `candidateTools`
 * - `allowedToolIds` 为数组（含空数组 `[]`）：仅允许名称显式包含在 `allowedToolIds` 中的候选工具
 */
export function resolveAllowedTools(
  candidateTools: readonly ToolDefinition[],
  allowedToolIds: readonly string[] | undefined,
): {
  tools: ToolDefinition[];
  allowedToolNames: ReadonlySet<string>;
} {
  if (allowedToolIds === undefined) {
    const tools = [...candidateTools];
    return {
      tools,
      allowedToolNames: new Set(tools.map((t) => t.function.name)),
    };
  }
  const whitelist = new Set(allowedToolIds);
  const tools = candidateTools.filter((t) => whitelist.has(t.function.name));
  return {
    tools,
    allowedToolNames: new Set(tools.map((t) => t.function.name)),
  };
}

/** 判断世界书是否属于受保护官方内容包、内置书或创意工坊书（用户自定义书不得跨界读取）。 */
export function isProtectedOrWorkshopBook(book: WorldBook | undefined): boolean {
  if (!book) return false;
  return (
    book.builtIn === true ||
    isProtectedPackBookId(book.id) ||
    book.partition === 'creative_workshop' ||
    book.id.startsWith('workshop:')
  );
}

/** 判断世界书条目是否属于官方受保护或创意工坊来源（与 `prerenderScopedWorldBookEntries` 同口径）。 */
export function isProtectedOrWorkshopEntry(
  entry: WorldBookEntry,
  book: WorldBook | undefined,
): boolean {
  if (isProtectedOrWorkshopBook(book)) return true;
  if (isOfficialWorldBookEntryUid(entry.uid)) return true;
  if (entry.extra?.workshop) return true;
  return false;
}

/** 只读世界书补查渲染选项（复用正常提示装配的 EJS 上下文与固定快照） */
export interface EntityLoreQueryOptions {
  /** 只读 EJS 求值上下文（官方/工坊条目使用；每次渲染前自动深克隆 stats/vars，不回写宿主变量） */
  ejsContext?: EjsEvalContext;
  /**
   * 用户自定义书条目使用的隔离 EJS 求值上下文（或按需构建器）：
   * 仅暴露自定义书条目并剥离 `seed` / 受保护 `localSeed`。
   * 若调用方未提供，对自定义书条目默认按最小权限剥离跨书 `lore`、`localSeed` 与 `seed`。
   */
  customEjsContext?: EjsEvalContext | (() => EjsEvalContext);
  /** 开局冻结的 onCreate 条目快照（如有） */
  fixedLore?: AgentContext['fixedLore'];
}

function buildSuppressedTemplateNotice(routed: RoutedLoreEntry): string {
  const rawSummary = routed.entry.extra?.lore?.summary?.trim();
  const safeSummary = rawSummary && !EJS_TAG_RE.test(rawSummary) ? filterNsfwText(rawSummary) : '';
  return safeSummary
    ? `[动态模板条目当前无法在只读补查中安全展开，已隐藏原始模板源码。摘要：${safeSummary}]`
    : '[动态模板条目当前无法在只读补查中安全展开，已隐藏原始模板源码。]';
}

async function renderLoreEntryForQuery(
  routed: RoutedLoreEntry,
  options?: EntityLoreQueryOptions,
  hasProtectedOrWorkshop = false,
): Promise<{ content: string; templateSuppressed?: boolean }> {
  if (routed.entry.extra?.lore?.evaluation === 'onCreate') {
    const fixedText = options?.fixedLore?.[routed.key]?.text;
    if (typeof fixedText === 'string') {
      const filteredFixed = filterNsfwText(fixedText);
      if (EJS_TAG_RE.test(filteredFixed)) {
        return { content: buildSuppressedTemplateNotice(routed), templateSuppressed: true };
      }
      return { content: filteredFixed };
    }
  }

  const isCustomEntry = !isProtectedOrWorkshopEntry(routed.entry, routed.book);
  const customBase = isCustomEntry
    ? typeof options?.customEjsContext === 'function'
      ? options.customEjsContext()
      : options?.customEjsContext
    : undefined;
  const baseEjs = customBase ?? options?.ejsContext;

  let stDefinitions = baseEjs?.stDefinitions ?? {};
  let capabilities = baseEjs?.capabilities;
  let seed = baseEjs?.seed;

  if (isCustomEntry) {
    // 强制信任隔离：自定义书条目绝不获取地理种子 `seed` 或受保护 `localSeed`；
    // 若调用方未显式提供已隔离的 `customEjsContext`，按 fail-closed 剥离跨书 `lore` 与受保护定义。
    seed = undefined;
    if (customBase) {
      capabilities = capabilities ? { ...capabilities, localSeed: undefined } : undefined;
    } else {
      capabilities = capabilities
        ? { ...capabilities, lore: undefined, localSeed: undefined, charLoreBook: '' }
        : undefined;
      if (hasProtectedOrWorkshop) {
        stDefinitions = {};
      }
    }
  }

  const isolatedEjs: EjsEvalContext = {
    stats: clonePlainData(baseEjs?.stats ?? {}),
    vars: clonePlainData(baseEjs?.vars ?? {}),
    stDefinitions,
    historyText: baseEjs?.historyText ?? '',
    capabilities,
    seed,
  };

  const rendered = await prerenderWorldBookEntries([routed.entry], isolatedEjs);
  if (rendered.fallbackEntries.length > 0) {
    return { content: buildSuppressedTemplateNotice(routed), templateSuppressed: true };
  }

  const rawRendered = rendered.entryTexts.get(routed.entry) ?? '';
  const { stripped } = parseSetvars(rawRendered);
  const postRendered = filterNsfwText(resolveRandoms(resolveGetvars(stripped, stDefinitions)));
  if (EJS_TAG_RE.test(postRendered)) {
    return { content: buildSuppressedTemplateNotice(routed), templateSuppressed: true };
  }
  return { content: postRendered };
}

/**
 * 判断当前活动端点与配置是否支持工具调用。
 * 仅在返回 `true` 时才启用 `entity_gen` 的工具调用及世界书按需补查工具。
 */
export function endpointSupportsToolCalls(
  endpoint: ApiEndpoint | undefined,
  config: AgentConfig | undefined,
  client?: { chatWithTools?: unknown },
): boolean {
  if (!client || typeof client.chatWithTools !== 'function') return false;
  if (config?.toolsEnabled === false) return false;
  if (!endpoint) return false;

  // 允许运行时扩展标记显式关闭工具支持（不修改 types.ts）
  const runtimeFlag = (endpoint as ApiEndpoint & { supportsTools?: boolean }).supportsTools;
  if (runtimeFlag === false) return false;

  // 非 LLM 端点不支持工具调用
  if (endpoint.kind && endpoint.kind !== 'llm') return false;

  // 用户在端点配置里显式剔除了 tools 字段，或锁定 tool_choice: 'none'
  const omitsTools = (endpoint.bodyOmitPaths ?? []).some((p) => {
    const norm = p.trim().toLowerCase();
    return norm === 'tools' || norm === '/tools';
  });
  if (omitsTools) return false;

  const overrideToolChoice = endpoint.bodyOverrides?.tool_choice;
  if (overrideToolChoice === 'none') return false;

  return true;
}

/** 构造只读世界书补查工具定义（仅在端点支持工具且存在被省略的合法条目时挂载） */
export function createEntityLoreQueryTool(): ToolDefinition {
  return {
    type: 'function',
    function: {
      name: ENTITY_LORE_QUERY_TOOL_NAME,
      description:
        '在当前 entity_gen 权限上限内按名称、关键词或分类补查未预注入的世界书详情（只读；禁用或无权限条目不可见）。',
      parameters: {
        type: 'object',
        properties: {
          query: {
            type: 'string',
            description: '要查询的条目名、地名、势力名、种族名或关键词',
          },
          category: {
            type: 'string',
            description: '可选分类/分区过滤（如 faction/race/industry/organization）',
          },
          limit: {
            type: 'integer',
            minimum: 1,
            maximum: 5,
            description: '最多返回条数，默认 3，上限 5',
          },
        },
        required: ['query'],
      },
    },
  };
}

/**
 * 执行只读世界书补查工具：严格只在已验证的 `validEntries`（权限上限内、已启用、未硬排除、
 * 依赖闭合有效）中检索，复用正常提示的 EJS 渲染与宏/露骨过滤管线；
 * 绝不返回禁用或权限外条目，也绝不返回未展开的原始 EJS 模板源码。
 */
export async function executeEntityLoreQueryTool(
  args: Record<string, any>,
  validEntries: readonly RoutedLoreEntry[],
  options?: EntityLoreQueryOptions,
): Promise<Record<string, unknown>> {
  const query = typeof args.query === 'string' ? args.query.trim() : '';
  if (!query) {
    throw new Error('缺少必需参数: query');
  }
  const category = typeof args.category === 'string' ? args.category.trim().toLowerCase() : '';
  const limit = Math.min(Math.max(Math.floor(Number(args.limit) || 3), 1), 5);
  const queryLower = query.toLowerCase();

  const scored: Array<{ routed: RoutedLoreEntry; score: number }> = [];
  for (const r of validEntries) {
    // 双重保险：不返回禁用条目
    if (!r.entry.enabled) continue;
    if (category) {
      const cat = entryCategory(r).toLowerCase();
      const part = r.book.partition.toLowerCase();
      if (cat !== category && part !== category) continue;
    }

    const nameLower = (r.entry.name ?? '').toLowerCase();
    const uidLower = r.key.toLowerCase();
    const meta = r.entry.extra?.lore;
    const summaryLower = (meta?.summary ?? '').toLowerCase();
    const signals = [
      ...(meta?.aliases ?? []),
      ...(meta?.activation?.keywords ?? []),
      ...(meta?.activation?.locations ?? []),
      ...(meta?.activation?.characters ?? []),
      ...(r.entry.key ?? []),
    ].map((s) => s.toLowerCase());

    let score = 0;
    if (nameLower === queryLower || uidLower === queryLower) score += 100;
    else if (nameLower.includes(queryLower) || uidLower.includes(queryLower)) score += 60;
    if (signals.some((s) => s === queryLower)) score += 50;
    else if (signals.some((s) => s.includes(queryLower) || queryLower.includes(s))) score += 30;
    if (summaryLower.includes(queryLower)) score += 15;

    if (score > 0) scored.push({ routed: r, score });
  }

  scored.sort((a, b) => b.score - a.score || a.routed.entry.order - b.routed.entry.order);
  const top = scored.slice(0, limit);
  if (top.length === 0) {
    return { found: false, query, matches: [] };
  }

  const hasProtectedOrWorkshop = validEntries.some((r) =>
    isProtectedOrWorkshopEntry(r.entry, r.book),
  );
  const matches = await Promise.all(
    top.map(async ({ routed }) => {
      const rendered = await renderLoreEntryForQuery(routed, options, hasProtectedOrWorkshop);
      return {
        uid: routed.key,
        name: routed.entry.name,
        category: entryCategory(routed),
        content: rendered.content,
        ...(rendered.templateSuppressed ? { templateSuppressed: true } : {}),
      };
    }),
  );

  return {
    found: true,
    query,
    matches,
  };
}
