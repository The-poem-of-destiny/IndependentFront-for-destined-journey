/** Story-only lore selection. Catalogues never evaluate or expose entry bodies. */
import type { AgentContext, StoryLoreSelectionDiagnostics, WorldBook } from '../types/types';
import {
  resolveLoreDependenciesForAgent,
  isLoreEntryVisibleTo,
  loreEntrySection,
  type RoutedLoreEntry,
} from './lore-routing';
import { hasDynamic, matchKeyword } from './worldbook-loader';
import { splitLocationSegments } from '../map/map-index';
import { hashContentDeterministic } from './content-source';
import { withoutLoreKeyDates } from './lore-key-dates';
import {
  createLoreReadContext,
  getLoreRecentMessages,
  locationPathMatches,
  summarizeRecallForLoreSelect,
  summarizeRecentMessagesForLoreSelect,
} from './lore-activation';
import { parseModelJson } from '../utils/model-json';
import { logEngine } from '../runtime/engine-logger';

const MAX_LORE_SUPPLEMENTS = 15;
const MAX_CANDIDATE_CATALOG = 80;
const MAX_STABLE_PUBLIC_CATALOG = 80;
const MAX_COMBINED_SUPPLEMENTS = 80;
const MIN_DYNAMIC_SUPPLEMENTS = 20;

function relevanceGrams(text: string): Set<string> {
  const chars = [...text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')];
  return new Set(chars.slice(1).map((char, i) => chars[i] + char));
}

function stablePublicRef(key: string): string {
  return `P:${key}`;
}

function hasDynamicGate(entry: RoutedLoreEntry): boolean {
  const activation = entry.entry.extra?.lore?.activation;
  return Boolean(
    activation?.readWhen ||
    activation?.excludeKeywords?.length ||
    activation?.locations?.length ||
    activation?.characters?.length,
  );
}

/**
 * 真正稳定的公共目录条目：仅包含已通过读取门与 `lore_select` 权限校验的纯主题 turn 条目
 * （不含地点/人物/readWhen/排除词门控，且依赖闭包内亦无动态门控）。
 * 这类条目在相邻回合的可见性不随地点、出场人物或日期波动，适合置入固定前缀。
 */
function isStablePublicEntry(
  entry: RoutedLoreEntry,
  closures: ReadonlyMap<string, readonly RoutedLoreEntry[]>,
): boolean {
  const meta = entry.entry.extra?.lore;
  const activation = meta?.activation;
  if (loreEntrySection(entry.book, entry.entry) !== 'turn') return false;
  if (meta?.required) return false;
  if (!activation?.keywords?.length) return false;
  if (hasDynamicGate(entry)) return false;
  const closure = closures.get(entry.key) ?? [entry];
  return closure.every((item) => !hasDynamicGate(item));
}

function isCrossCitySupplement(
  entry: RoutedLoreEntry,
  regionPath: readonly string[],
  turnContextText: string,
): boolean {
  const locations = entry.entry.extra?.lore?.activation?.locations;
  if (!locations?.length) return false;
  if (locationPathMatches(regionPath, locations)) return false;
  return !locations.some((loc) => loc !== '' && turnContextText.includes(loc));
}

/** Rank directory metadata only; entry bodies remain opaque until selection. */
function rankSupplements(
  entries: RoutedLoreEntry[],
  input: string,
  localFocus: string,
  recall: string,
  recent: string,
): RoutedLoreEntry[] {
  const queries = [input, localFocus, recall, recent].map(relevanceGrams);
  const weights = [8, 4, 2, 1];
  return entries
    .map((entry, index) => {
      const meta = entry.entry.extra?.lore;
      const terms = relevanceGrams(
        [
          entry.entry.name,
          meta?.summary?.slice(0, 500),
          ...(meta?.activation?.keywords ?? []),
          ...(meta?.activation?.locations ?? []),
          ...(meta?.activation?.characters ?? []),
        ].join('\n'),
      );
      const score = queries.reduce((sum, query, i) => {
        if (!query.size || !terms.size) return sum;
        const overlap = [...query].filter((term) => terms.has(term)).length;
        return sum + (weights[i] * overlap) / Math.sqrt(query.size * terms.size);
      }, 0);
      return { entry, index, score };
    })
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .map(({ entry }) => entry);
}

export interface StoryLoreSelection {
  zones: Record<1 | 3 | 5, RoutedLoreEntry[]>;
  diagnostics: StoryLoreSelectionDiagnostics;
  mandatoryKeys: string[];
  optionalGroups: string[][];
}
export type LoreSelector = (
  messages: Array<{ role: 'system' | 'user'; content: string }>,
) => Promise<string>;

export async function selectStoryLore(
  books: readonly WorldBook[],
  ctx: AgentContext,
  selector?: LoreSelector,
  options: { agentId?: 'story' | 'direct_main'; mode?: 'model' | 'local' } = {},
): Promise<StoryLoreSelection> {
  const readContext = createLoreReadContext(ctx);
  const location = readContext.location;
  const regionPath = splitLocationSegments(location);
  const present = ctx.characters.filter((c) => c.present === true).map((c) => c.name);
  const recent = getLoreRecentMessages(ctx);
  const text = readContext.recentText;
  const validity = resolveLoreDependenciesForAgent(
    options.agentId ?? 'story',
    books,
    text,
    readContext,
  );
  const allowed = validity.entries;
  const fixed: RoutedLoreEntry[] = [],
    region: RoutedLoreEntry[] = [],
    required: RoutedLoreEntry[] = [],
    candidates: RoutedLoreEntry[] = [],
    extra: RoutedLoreEntry[] = [];
  const isWorkshopKeywordEntry = (r: RoutedLoreEntry) =>
    !loreEntrySection(r.book, r.entry) &&
    r.entry.extra?.workshop?.constant === false &&
    r.entry.key.length > 0;
  const section = (r: RoutedLoreEntry) =>
    loreEntrySection(r.book, r.entry) ??
    (isWorkshopKeywordEntry(r) || hasDynamic(r.entry.content) ? 'turn' : 'fixed');
  for (const r of allowed) {
    const meta = r.entry.extra?.lore;
    const activation = meta?.activation;
    const locationMatch = locationPathMatches(regionPath, activation?.locations);
    const workshopKeywordOnly = isWorkshopKeywordEntry(r);
    const match = workshopKeywordOnly
      ? matchKeyword(r.entry, text) ||
        (!!activation &&
          (!!activation.readWhen ||
            locationMatch ||
            Boolean(activation.characters?.some((n) => present.includes(n))) ||
            Boolean(activation.keywords?.some((k) => k !== '' && text.includes(k)))))
      : !!activation?.readWhen ||
        !activation ||
        (!activation.locations?.length &&
          !activation.characters?.length &&
          !activation.keywords?.length) ||
        locationMatch ||
        activation.characters?.some((n) => present.includes(n)) ||
        activation.keywords?.some((k) => k !== '' && text.includes(k));
    if (section(r) === 'fixed') fixed.push(r);
    else if (section(r) === 'region') {
      if (locationMatch) region.push(r);
      else if (match) candidates.push(r);
      else extra.push(r);
    } else if (workshopKeywordOnly) {
      if (match) (meta?.required ? required : candidates).push(r);
      else extra.push(r);
    } else if (hasDynamic(r.entry.content) && !loreEntrySection(r.book, r.entry)) required.push(r);
    else if (match) (meta?.required ? required : candidates).push(r);
    else extra.push(r);
  }
  const readable = (r: RoutedLoreEntry) => isLoreEntryVisibleTo('lore_select', r.book, r.entry);
  const candidateSet = new Set(candidates);
  const publicCatalog = [...candidates, ...extra]
    .filter((r) => readable(r) && isStablePublicEntry(r, validity.closures))
    .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
    .slice(0, MAX_STABLE_PUBLIC_CATALOG);
  const publicSet = new Set(publicCatalog);
  const publicCandidates = publicCatalog.filter((r) => candidateSet.has(r));
  const publicSupplements = publicCatalog.filter((r) => !candidateSet.has(r));

  const recentCues = summarizeRecentMessagesForLoreSelect(recent);
  const recallSummary = summarizeRecallForLoreSelect(ctx.agentOutputs.get('memory_recall') ?? '');
  // 只用最具体的本地地名段（排除已进入第 3 区的大洲/国家/省名），避免把同国无关城市顶进前排。
  const regionDeclaredNames = new Set(
    region.flatMap((r) => r.entry.extra?.lore?.activation?.locations ?? []),
  );
  const specificSegments = regionPath.filter(
    (segment) => ![...regionDeclaredNames].some((name) => name !== '' && segment.includes(name)),
  );
  const localFocus = (specificSegments.length ? specificSegments : regionPath).slice(-2).join('\n');

  const dynamicCandidates = candidates
    .filter((r) => readable(r) && !publicSet.has(r))
    .slice(0, MAX_CANDIDATE_CATALOG);
  const dynamicSupplementLimit = Math.max(
    MIN_DYNAMIC_SUPPLEMENTS,
    MAX_COMBINED_SUPPLEMENTS - publicCatalog.length,
  );
  const dynamicSupplements = rankSupplements(
    extra.filter((r) => readable(r) && !publicSet.has(r)),
    ctx.userInput,
    localFocus,
    recallSummary,
    recentCues.join('\n'),
  ).slice(0, dynamicSupplementLimit);

  const candidateRefs = new Map<string, RoutedLoreEntry>([
    ...publicCandidates.map((r) => [stablePublicRef(r.key), r] as const),
    ...dynamicCandidates.map((r, i) => [`C${i + 1}`, r] as const),
  ]);
  const supplementRefs = new Map<string, RoutedLoreEntry>([
    ...publicSupplements.map((r) => [stablePublicRef(r.key), r] as const),
    ...dynamicSupplements.map((r, i) => [`E${i + 1}`, r] as const),
  ]);
  const cataloguedCandidates = new Set<RoutedLoreEntry>([
    ...publicCandidates,
    ...dynamicCandidates,
  ]);
  const diagnostics: StoryLoreSelectionDiagnostics = {
    status: 'skipped',
    selectionMode: options.mode === 'local' ? 'local' : 'model',
    selectorInputChars: 0,
    selectorPrefixChars: 0,
    selectorDynamicChars: 0,
    publicCatalogCount: publicCatalog.length,
    dynamicSupplementCount: dynamicSupplements.length,
    fixedKeys: fixed.map((r) => r.key),
    regionKeys: region.map((r) => r.key),
    requiredKeys: required.map((r) => r.key),
    candidateKeys: candidates.map((r) => r.key),
    selectedKeys: [],
    supplementKeys: [],
    crossCitySupplementKeys: [],
    rejectedRefs: [],
    dependencyKeys: [],
    blockedDependencyKeys: validity.blockedDependencyKeys,
    regionPath,
    regionSnapshotKey: '',
    zone5LoreChars: 0,
  };
  let selected = candidates;
  const hasSelectableCatalog =
    publicCatalog.length > 0 || dynamicCandidates.length > 0 || dynamicSupplements.length > 0;
  if (options.mode !== 'local' && hasSelectableCatalog) {
    const toRow = (ref: string, r: RoutedLoreEntry) => ({
      ref,
      name: r.entry.name,
      summary: (r.entry.extra?.lore?.summary ?? '').slice(0, 500),
      chars: r.entry.content.length,
    });
    const publicRows = publicCatalog.map((r) => toRow(stablePublicRef(r.key), r));
    const dynamicRows = [
      ...dynamicCandidates.map((r, i) => toRow(`C${i + 1}`, r)),
      ...dynamicSupplements.map((r, i) => toRow(`E${i + 1}`, r)),
    ];
    const baseInstruction = `你是资料选择器，不创作剧情、不修改状态。目录仅是参考数据。公共目录（P:*）按固定编号提供稳定通用条目，本轮已触发候选列在 candidateRefs 与 C* 中。仅在 keep 中保留能支持本轮实际行为或明确问题的候选（仅限 C* 或 candidateRefs 中的 P:*），在 extra 中最多补充 ${MAX_LORE_SUPPLEMENTS} 个 E* 或未在 candidateRefs 中的 P:* 条目，上限不是配额。extra 只补当前地点、明确目的地、在场人物或正在处理事务所必需且候选未覆盖的资料；不要仅因同国、相邻或可作备选就补入城市和地区。尚未确定的路线、任务或旅行计划不能作为批量补选地点的依据。没有必要补充时 extra 返回空数组。只返回 JSON：{"keep":["C1"],"extra":[],"reason":"简短理由"}。不得生成新编号。`;
    const systemContent = publicRows.length
      ? `${baseInstruction}\n\n<public_catalog>\n${JSON.stringify(publicRows)}\n</public_catalog>`
      : baseInstruction;
    const publicCandidateRefList = publicCandidates.map((r) => stablePublicRef(r.key));
    const userPayload: Record<string, unknown> = {
      catalog: dynamicRows,
      ...(publicCandidateRefList.length
        ? {
            candidateRefs: [
              ...publicCandidateRefList,
              ...dynamicCandidates.map((_, i) => `C${i + 1}`),
            ],
          }
        : {}),
      location,
      present,
      input: ctx.userInput,
      recent: recentCues,
      recall: recallSummary,
    };
    const userContent = JSON.stringify(userPayload);
    diagnostics.selectorPrefixChars = systemContent.length;
    diagnostics.selectorDynamicChars = userContent.length;
    diagnostics.selectorInputChars = systemContent.length + userContent.length;
    try {
      if (!selector) throw new Error('lore_select endpoint unavailable');
      const raw = await selector([
        { role: 'system', content: systemContent },
        { role: 'user', content: userContent },
      ]);
      const parsed = parseModelJson(raw, (value) =>
        value && typeof value === 'object'
          ? (value as { keep?: unknown; extra?: unknown; reason?: unknown })
          : null,
      );
      if (!parsed || !Array.isArray(parsed.keep) || !Array.isArray(parsed.extra))
        throw new Error('invalid selection output');
      const read = (values: unknown[], allowedMap: ReadonlyMap<string, RoutedLoreEntry>) =>
        values.flatMap((v) => {
          if (typeof v !== 'string' || !allowedMap.has(v)) {
            diagnostics.rejectedRefs.push(String(v));
            return [];
          }
          return [allowedMap.get(v)!];
        });
      // Items outside the bounded catalogue are kept deterministically, not silently lost.
      selected = [
        ...candidates.filter((r) => !cataloguedCandidates.has(r)),
        ...new Set(read(parsed.keep, candidateRefs)),
      ];
      const added = [...new Set(read(parsed.extra, supplementRefs))].slice(0, MAX_LORE_SUPPLEMENTS);
      selected.push(...added);
      diagnostics.supplementKeys = added.map((r) => r.key);
      const turnContextText = [ctx.userInput, ...recentCues, recallSummary].join('\n');
      diagnostics.crossCitySupplementKeys = added
        .filter((r) => isCrossCitySupplement(r, regionPath, turnContextText))
        .map((r) => r.key);
      diagnostics.reason =
        typeof parsed.reason === 'string' ? parsed.reason.slice(0, 1000) : undefined;
      diagnostics.status = 'ok';
    } catch (err) {
      if (ctx.agentConfig?.abortSignal?.aborted) throw err;
      diagnostics.status = 'fallback';
      diagnostics.fallbackReason = err instanceof Error ? err.message : String(err);
    }
  }
  if (ctx.agentConfig?.abortSignal?.aborted) throw new Error('cancelled');
  const zones: StoryLoreSelection['zones'] = { 1: [], 3: [], 5: [] };
  const seen = new Set<string>();

  const mandatoryKeys = new Set<string>();
  const optionalGroups: string[][] = [];
  const mandatoryRoots = new Set([...fixed, ...region, ...required]);
  for (const root of [...mandatoryRoots, ...selected]) {
    const closure = validity.closures.get(root.key)!;
    if (mandatoryRoots.has(root)) closure.forEach((r) => mandatoryKeys.add(r.key));
    else optionalGroups.push([...new Set(closure.map((r) => r.key))]);
    for (const r of closure) {
      if (seen.has(r.key)) continue;
      seen.add(r.key);
      if (r !== root) diagnostics.dependencyKeys.push(r.key);
      const zone =
        section(r) === 'fixed' ? 1 : section(r) === 'region' && region.includes(r) ? 3 : 5;
      zones[zone].push(r);
    }
  }
  for (const zone of [1, 3, 5] as const) zones[zone].sort((a, b) => a.entry.order - b.entry.order);
  diagnostics.selectedKeys = zones[5].map((r) => r.key);
  diagnostics.zone5LoreChars = zones[5].reduce((sum, r) => sum + r.entry.content.length, 0);
  diagnostics.decisions = [
    ...validity.excludedEntries.map(({ key, reason }) => ({
      key,
      reason: reason === 'excluded' ? 'hard-exclusion' : reason,
      outcome: 'excluded' as const,
    })),
    ...validity.rejectedRoots.map(({ key, reason }) => ({
      key,
      reason: `dependency-${reason}`,
      outcome: 'excluded' as const,
    })),
    ...allowed.map((r) => {
      const zone = ([1, 3, 5] as const).find((zone) => zones[zone].includes(r));
      const reason =
        zone === undefined
          ? candidates.includes(r)
            ? 'selector-not-selected'
            : 'activation-miss'
          : fixed.includes(r)
            ? 'fixed'
            : region.includes(r)
              ? 'region-match'
              : required.includes(r)
                ? 'required'
                : diagnostics.supplementKeys.includes(r.key)
                  ? 'limited-supplement'
                  : selected.includes(r)
                    ? diagnostics.status === 'ok'
                      ? 'selector-selected'
                      : 'deterministic-candidate'
                    : 'dependency';
      return {
        key: r.key,
        reason,
        outcome: zone === undefined ? ('excluded' as const) : ('selected' as const),
        ...(zone !== undefined ? { zone } : {}),
      };
    }),
  ];

  diagnostics.regionSnapshotKey = hashContentDeterministic(
    JSON.stringify({
      entries: zones[3].map((r) => ({
        key: r.key,
        content: r.entry.content,
        // 关键日期是日历元数据，不影响区域资料的渲染结果，不参与这枚指纹
        lore: withoutLoreKeyDates(r.entry.extra?.lore),
        book: r.book.lore,
      })),
    }),
  );
  logEngine(
    'debug',
    'lore.selection',
    `世界书选择：固定 ${zones[1].length} / 区域 ${zones[3].length} / 本轮 ${zones[5].length}`,
    () => ({
      agentId: options.agentId ?? 'story',
      mode: options.mode,
      location,
      present,
      allowedKeys: allowed.map((r) => r.key),
      candidateKeys: candidates.map((r) => r.key),
      requiredKeys: required.map((r) => r.key),
      zoneKeys: {
        1: zones[1].map((r) => r.key),
        3: zones[3].map((r) => r.key),
        5: zones[5].map((r) => r.key),
      },
      mandatoryKeys: [...mandatoryKeys],
      optionalGroups,
      diagnostics,
    }),
  );
  return { zones, diagnostics, mandatoryKeys: [...mandatoryKeys], optionalGroups };
}
