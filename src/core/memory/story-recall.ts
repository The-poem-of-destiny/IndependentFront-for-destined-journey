/**
 * Story 上下文新模式（v2）的**记忆召回**：候选清单、查询文本、LLM 召回契约与解析、
 * 选中记忆的展开（计划 §9 / D07 / D22 / D31–D33）。
 *
 * 两步召回：先定位（LLM 按编号挑，或 Embedding 按向量排），再读详情 —— 最终交给 Story 的是
 * 摘要正文、事件详细记录和**来源原文**，不是 ID 与分数列表（§9.2）。
 *
 *   候选 = 当前分支上已生效的阶段归档（A1…）+ 来源在正文窗口**之外**的有效摘要片段（S1…，
 *          含已被归档承接、退出第 4 区常驻的片段 —— 它们的原文仍可回查，D30）。
 *          窗口起点与「已生效」判据与第 4 区同源（`storyWindowStart` / `resolveAppliedStoryArchives`）。
 *          窗口内回合的原文已在第 4 区，不作为候选。
 *   原文 = 两种粒度都实现（D32）：`turn` 整回合玩家输入 + 正文；`snippet` 与查询最相关的
 *          段落加前后各一段。粒度由开发者设置切换，用于比较效果与消耗。
 *
 * 🔴 召回不改变归档状态、不改变第 4 区摘要范围，旧原文也不占最近 N 轮的名额（D33）。
 * 🔴 与窗口内原文重复：不重复贴原文，只写明「原文在最近对话中」（临时规则，计划 P5 待细化）。
 * 🔴 原文总量有上限（`STORY_RECALL_RAW_CHAR_BUDGET`，临时值）：超出的回合只保留摘要与档案，
 *    并明确标注省略；摘要与档案本身不截。
 * 🔴 **格式定义与解析器同源**（同 story-turn-summary.ts）。只在 v2 测试档使用；旧模式召回
 *    （agent-config.json 的 memory_recall + memory-store）原样不动。
 *
 * 纯函数、无 I/O、不读时钟。
 */
import type {
  ChatMessage,
  EmbeddingMetadata,
  StoryArchiveRecord,
  StoryRecallExpansionDiagnostics,
  StoryTurnSummaryRecord,
} from '../types/types';
import { parseModelJson } from '../utils/model-json';
import {
  archivedSegmentIdsOf,
  collectCompleteStoryTurns,
  resolveActiveStoryArchives,
  resolveAppliedStoryArchives,
  resolveValidStorySegments,
  storyWindowStart,
  type StoryTurn,
  type StoryTurnSummarySegment,
} from './memory-context';
import { normalizedBigrams, storyArchiveOutcomeLabel } from './story-archive';
import { collectArchiveSourceTurns } from './story-archive-detail';
import { buildEmbeddingText } from './memory-store';
import { formatGameTime, type GameTime } from '../time/time-system';
import { estimateTokensFromChars } from '../utils/token-estimate';

/** 原文读取粒度（D32）：整回合 / 相关片段加前后文。 */
export type StoryRecallRawMode = 'turn' | 'snippet';

/** 召回读到的摘要片段：第 4 区片段形状 + 可选向量。 */
export type StoryRecallSegment = StoryTurnSummarySegment &
  Partial<
    Pick<
      StoryTurnSummaryRecord,
      'embedding' | 'embeddingMeta' | 'characters' | 'locations' | 'topics' | 'gameTimeRange'
    >
  >;

interface StoryRecallCandidateBase {
  /** 本轮清单里的编号（A1 / S1），召回 Agent 只用它指代候选 */
  ref: string;
  /** 清单 / 重排使用的文本 */
  text: string;
  /** 来源回合在当前分支上的位置（越大越新），兜底排序用 */
  position: number;
  embedding?: number[];
  embeddingMeta?: EmbeddingMetadata;
}

export type StoryRecallCandidate =
  | (StoryRecallCandidateBase & { kind: 'archive'; archive: StoryArchiveRecord })
  | (StoryRecallCandidateBase & {
      kind: 'segment';
      segment: StoryRecallSegment;
      /** 已被有效归档承接（不在第 4 区常驻） */
      archived: boolean;
    });

/** 原文总字数上限（临时值，计划 P5 随测试调整）。 */
const STORY_RECALL_RAW_CHAR_BUDGET = 12000;
/** 片段方案在最相关段落前后各带的段数。 */
const SNIPPET_CONTEXT_PARAGRAPHS = 1;
/** 查询文本里最近一回合正文的取尾长度。 */
const QUERY_RECENT_STORY_CHARS = 600;
/** LLM 召回候选预筛选的默认条目上限（独立于最终 topK）。 */
export const DEFAULT_STORY_RECALL_CANDIDATE_MAX_COUNT = 40;
/** LLM 召回候选预筛选的默认正文 token 预算（按 1.5 字/token 粗估，约 12,000 字符）。 */
export const DEFAULT_STORY_RECALL_CANDIDATE_MAX_TOKENS = 8000;
const STORY_RECALL_CHARS_PER_TOKEN = 1.5;
const ARCHIVE_QUOTA_COUNT_RATIO = 0.45;
const ARCHIVE_QUOTA_CHAR_RATIO = 0.25;
const MAX_SOURCE_SEGMENTS_PER_ARCHIVE = 4;

/** 预筛选保留候选的入选来源标记（仅诊断，不暴露原文）。 */
type StoryRecallCandidateSource =
  'direct' | 'scene' | 'entity' | 'clause' | 'linked-archive' | 'archive-source' | 'recent';

/** 预筛选丢弃候选的原因枚举。 */
type StoryRecallDropReason = 'count-budget' | 'char-budget';

/** LLM 召回候选预算配置（独立于最终 topK 选中上限）。 */
interface StoryRecallCandidateBudget {
  /** 发送给召回模型的候选条目上限；缺省 40。 */
  maxCandidates?: number;
  /** 候选清单正文 token 上限（按 1.5 字/token 粗估）；缺省 8000。 */
  maxTokens?: number;
  /** 可选显式字符上限；与 maxTokens 同时给出时取更小值。 */
  maxChars?: number;
  /** 端点上下文窗口（token）；配置后按剩余可用窗口收紧候选预算。 */
  contextWindowTokens?: number;
  /** 除候选清单外的召回提示词占用（token）。 */
  promptOverheadTokens?: number;
  /** 召回请求的输出预留（token）。 */
  outputReserveTokens?: number;
}

/** LLM 召回候选预筛选诊断（仅记录编号、计数、来源与体积，不含原文与凭据）。 */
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
    source: StoryRecallCandidateSource;
  }>;
  droppedCount: number;
  dropReasons: Record<StoryRecallDropReason, number>;
  /** 装配完整消息后实际发给模型的输入体积（调用 `attachStoryRecallActualInput` 写入）。 */
  actualInputChars?: number;
  actualInputEstimatedTokens?: number;
}

export interface StoryRecallPreFilterInput {
  /** `buildStoryRecallCandidates` 产出的本轮全量候选（保留原始 A1… / S1… 编号）。 */
  candidates: readonly StoryRecallCandidate[];
  /** `buildStoryRecallQuery` 产出的查询文本。 */
  query: string;
  /** 可选本轮原始玩家输入；缺省时从 `query` 的「本轮：」段提取。 */
  userInput?: string;
  /** 可选当前在场/涉及人物名。 */
  characters?: readonly string[];
  /** 可选当前地点路径或名称。 */
  locations?: readonly string[];
  /** 可选当前主题词。 */
  topics?: readonly string[];
  /** 候选预算配置（独立于最终 topK）。 */
  budget?: StoryRecallCandidateBudget;
}

export interface StoryRecallPreFilterResult {
  /** 通过预算筛选、按原始年表顺序排列且保留原编号的候选子集。 */
  candidates: StoryRecallCandidate[];
  /** 直接传给 `{{STORY_RECALL_CANDIDATES}}` 的渲染文本。 */
  rendered: string;
  diagnostics: StoryRecallFilterDiagnostics;
}

function turnLabel(index: number): string {
  return `第${index + 1}回合`;
}

/** 第 N 回合正文的拼接（回合内多条正文按序合并）。 */
function storyTextOf(turn: StoryTurn): string {
  return turn.storyMessages.map((m) => m.content).join('\n\n');
}

/**
 * 本轮的召回候选（编号在本轮内稳定：归档按年表顺序 A1…，片段按来源回合顺序 S1…）。
 *
 * @param messages   本轮之前的正式消息（不含本轮玩家输入）
 * @param windowTurns 正文窗口 N（调用方已校验为正整数）
 * @param windowBatchTurns 换窗批大小 K（调用方已校验为正整数；缺省 1）
 */
export function buildStoryRecallCandidates(input: {
  messages: readonly ChatMessage[];
  windowTurns: number;
  windowBatchTurns?: number;
  segments: readonly StoryRecallSegment[];
  archives: readonly StoryArchiveRecord[];
}): StoryRecallCandidate[] {
  const turns = collectCompleteStoryTurns(input.messages);
  const turnIndex = new Map(turns.map((t, i) => [t.key, i]));
  const batchTurns = input.windowBatchTurns ?? 1;
  const windowStart = storyWindowStart(turns.length, input.windowTurns, batchTurns);
  const active = resolveAppliedStoryArchives(
    turns,
    resolveActiveStoryArchives(input.messages, input.archives, input.segments),
    windowStart,
    batchTurns,
  );
  const covered = archivedSegmentIdsOf(active);

  const archiveCandidates: StoryRecallCandidate[] = active.map((archive, i) => ({
    kind: 'archive',
    ref: `A${i + 1}`,
    archive,
    text: `【${archive.eventName}｜${storyArchiveOutcomeLabel(archive.outcome)}】${archive.overview}`,
    position: turnIndex.get(archive.sourceTurnKey) ?? -1,
    ...(archive.embedding ? { embedding: archive.embedding } : {}),
    ...(archive.embeddingMeta ? { embeddingMeta: archive.embeddingMeta } : {}),
  }));

  const segmentCandidates: StoryRecallCandidate[] = resolveValidStorySegments(turns, input.segments)
    .filter((v) => v.turnIndex < windowStart)
    .map(({ segment, turnIndex: index }, i) => {
      const archived = covered.has(segment.id);
      const event = segment.eventName ? `【${segment.eventName}】` : '';
      return {
        kind: 'segment' as const,
        ref: `S${i + 1}`,
        segment,
        archived,
        text: `${turnLabel(index)}${event}${segment.content}${archived ? '（已归档）' : ''}${segmentLocatorText(segment)}`,
        position: index,
        ...(segment.embedding ? { embedding: segment.embedding } : {}),
        ...(segment.embeddingMeta ? { embeddingMeta: segment.embeddingMeta } : {}),
      };
    });

  return [...archiveCandidates, ...segmentCandidates];
}

/** 给召回 Agent 的候选清单（`{{STORY_RECALL_CANDIDATES}}`）。 */
export function renderStoryRecallCandidates(candidates: readonly StoryRecallCandidate[]): string {
  if (candidates.length === 0) return '（没有可召回的记忆）';
  const archives = candidates.filter((c) => c.kind === 'archive');
  const segments = candidates.filter((c) => c.kind === 'segment');
  const parts: string[] = [];
  if (archives.length > 0) {
    parts.push(['事件档案：', ...archives.map((c) => `[${c.ref}] ${c.text}`)].join('\n'));
  }
  if (segments.length > 0) {
    parts.push(['回合摘要：', ...segments.map((c) => `[${c.ref}] ${c.text}`)].join('\n'));
  }
  return parts.join('\n\n');
}

/**
 * 兜底排序（没有可比向量 / 查询向量失败 / 未绑定 Embedding 源）：越新的越靠前，
 * 同一回合里事件档案排在回合摘要前面。不按任何「重要度」—— v2 记录没有这个字段。
 */
export function rankStoryRecallFallback(
  candidates: readonly StoryRecallCandidate[],
): StoryRecallCandidate[] {
  return [...candidates].sort(
    (a, b) => b.position - a.position || (a.kind === b.kind ? 0 : a.kind === 'archive' ? -1 : 1),
  );
}

const MINIMAL_CONTINUE_RE =
  /^(?:继续|继续吧|继续走|继续推进|继续看|继续说|接着|接着说|接着走|往下|往下走|下一步|然后呢|然后|好|好的|嗯|行|可以|明白|明白了|知道了|收到|出发|前进|走吧|开始吧|continue|next|goon|ok|yes)?$/;
const EARLY_CLAUSE_HINT_RE = /(?:第一|最初|最早|初次|头一回|起初|原来|当时)/;

function normalizeRecallText(text: string): string {
  return text.replace(/[\s\p{P}\p{S}]+/gu, '').toLowerCase();
}

function normalizedUnigrams(text: string): Set<string> {
  return new Set(Array.from(normalizeRecallText(text)));
}

function splitRecallClauses(text: string): string[] {
  return text
    .split(/[，。；、？！：,.;?!:\n]+/)
    .map((s) => s.trim())
    .filter((s) => normalizeRecallText(s).length >= 2);
}

function splitEntityParts(term: string): string[] {
  const parts = term
    .split(/[-/·・\s（）()【】]+/)
    .map(normalizeRecallText)
    .filter((p) => p.length >= 2);
  if (parts.length > 0) return [...new Set(parts)];
  const whole = normalizeRecallText(term);
  return whole.length >= 2 ? [whole] : [];
}

interface ParsedRecallQuery {
  currentInput: string;
  prevUser: string;
  prevStory: string;
  locatorCharacters: string[];
  locatorLocations: string[];
  locatorTopics: string[];
}

function parseRecallQuerySections(query: string, explicitUserInput?: string): ParsedRecallQuery {
  type QuerySectionKey = '本轮' | '上回合玩家' | '上回合正文' | '上回合定位';
  const sections: Partial<Record<QuerySectionKey, string>> = {};
  const re = /(?:^|\n)(本轮|上回合玩家|上回合正文|上回合定位)：/g;
  const hits: Array<{ key: QuerySectionKey; start: number; bodyStart: number }> = [];
  let match: RegExpExecArray | null;
  while ((match = re.exec(query)) !== null) {
    hits.push({
      key: match[1] as QuerySectionKey,
      start: match.index,
      bodyStart: match.index + match[0].length,
    });
  }
  if (hits.length === 0) {
    return {
      currentInput: (explicitUserInput ?? query).trim(),
      prevUser: '',
      prevStory: '',
      locatorCharacters: [],
      locatorLocations: [],
      locatorTopics: [],
    };
  }
  for (let i = 0; i < hits.length; i++) {
    const end = i + 1 < hits.length ? hits[i + 1].start : query.length;
    sections[hits[i].key] = query.slice(hits[i].bodyStart, end).trim();
  }
  const locatorRaw = sections['上回合定位'] ?? '';
  const extractLocatorList = (label: string): string[] => {
    const out: string[] = [];
    const listRe = new RegExp(`${label}：([^；\\n]+)`, 'g');
    let m: RegExpExecArray | null;
    while ((m = listRe.exec(locatorRaw)) !== null) {
      for (const item of m[1].split('、')) {
        const trimmed = item.trim();
        if (trimmed) out.push(trimmed);
      }
    }
    return [...new Set(out)];
  };
  return {
    currentInput: (explicitUserInput ?? sections['本轮'] ?? '').trim(),
    prevUser: sections['上回合玩家'] ?? '',
    prevStory: sections['上回合正文'] ?? '',
    locatorCharacters: extractLocatorList('人物'),
    locatorLocations: extractLocatorList('地点'),
    locatorTopics: extractLocatorList('主题'),
  };
}

function isMinimalContinueInput(input: string): boolean {
  const norm = normalizeRecallText(input);
  return norm.length === 0 || (norm.length <= 8 && MINIMAL_CONTINUE_RE.test(norm));
}

/** 计算追加一条候选后 `renderStoryRecallCandidates` 的精确字符增量。 */
function renderedCandidateDelta(
  candidate: StoryRecallCandidate,
  archiveCount: number,
  segmentCount: number,
): number {
  const lineLen = candidate.ref.length + 3 + candidate.text.length; // `[ref] text`
  if (candidate.kind === 'archive') {
    if (archiveCount === 0) {
      return '事件档案：\n'.length + lineLen + (segmentCount > 0 ? 2 : 0);
    }
    return 1 + lineLen;
  }
  if (segmentCount === 0) {
    return '回合摘要：\n'.length + lineLen + (archiveCount > 0 ? 2 : 0);
  }
  return 1 + lineLen;
}

/**
 * LLM 召回路径的候选预筛选与预算控制（CTX-02）。
 *
 * 在 `buildStoryRecallCandidates` 生成的全量候选之上运行，不改动分支/来源/窗口/归档校验，
 * 不重编当轮 `A1…/S1…` 编号，也不提前展开原文：
 * 1. 复用 `buildStoryRecallQuery` 与 `normalizedBigrams`，结合本轮输入、上回合对话末尾、
 *    人物/地点/主题及分句覆盖打分；「继续」类短输入回退到上轮场景与定位。
 * 2. 双向关联归档与来源摘要（命中摘要时补入承接归档，命中归档时补入关键来源摘要），
 *    避免丢失被归档覆盖的远期细节。
 * 3. 去重并同时受候选条数上限与正文 token/字符预算（按端点剩余窗口取更小值）约束，
 *    输出完整筛选诊断。
 */
export function filterStoryRecallCandidatesForLlm(
  input: StoryRecallPreFilterInput,
): StoryRecallPreFilterResult {
  // 去重（按 ref 保留首次出现，保护调用方意外传入重复项）
  const uniqueCandidates: StoryRecallCandidate[] = [];
  const seenRefs = new Set<string>();
  for (const candidate of input.candidates) {
    if (seenRefs.has(candidate.ref)) continue;
    seenRefs.add(candidate.ref);
    uniqueCandidates.push(candidate);
  }

  const maxCandidates = Math.max(
    0,
    Math.floor(input.budget?.maxCandidates ?? DEFAULT_STORY_RECALL_CANDIDATE_MAX_COUNT),
  );
  const configuredMaxTokens = Math.max(
    0,
    Math.floor(input.budget?.maxTokens ?? DEFAULT_STORY_RECALL_CANDIDATE_MAX_TOKENS),
  );
  const remainingWindowTokens =
    typeof input.budget?.contextWindowTokens === 'number' && input.budget.contextWindowTokens > 0
      ? Math.max(
          0,
          Math.floor(
            input.budget.contextWindowTokens -
              Math.max(0, input.budget.outputReserveTokens ?? 0) -
              Math.max(0, input.budget.promptOverheadTokens ?? 0),
          ),
        )
      : undefined;
  const effectiveMaxTokens =
    remainingWindowTokens !== undefined
      ? Math.min(configuredMaxTokens, remainingWindowTokens)
      : configuredMaxTokens;
  const tokenDerivedMaxChars = Math.floor(effectiveMaxTokens * STORY_RECALL_CHARS_PER_TOKEN);
  const effectiveMaxChars =
    input.budget?.maxChars !== undefined
      ? Math.min(Math.max(0, Math.floor(input.budget.maxChars)), tokenDerivedMaxChars)
      : tokenDerivedMaxChars;

  const parsed = parseRecallQuerySections(input.query, input.userInput);
  const usedContinueFallback = isMinimalContinueInput(parsed.currentInput);
  const beforeRendered = renderStoryRecallCandidates(uniqueCandidates);
  const beforeArchiveCount = uniqueCandidates.filter((c) => c.kind === 'archive').length;
  const beforeSegmentCount = uniqueCandidates.length - beforeArchiveCount;

  const budgetSummary: StoryRecallFilterDiagnostics['budget'] = {
    maxCandidates,
    maxTokens: configuredMaxTokens,
    effectiveMaxTokens,
    effectiveMaxChars,
    ...(remainingWindowTokens !== undefined ? { remainingWindowTokens } : {}),
  };

  if (uniqueCandidates.length === 0) {
    return {
      candidates: [],
      rendered: beforeRendered,
      diagnostics: {
        beforeCount: 0,
        afterCount: 0,
        beforeArchiveCount: 0,
        afterArchiveCount: 0,
        beforeSegmentCount: 0,
        afterSegmentCount: 0,
        beforeChars: beforeRendered.length,
        beforeEstimatedTokens: estimateTokensFromChars(beforeRendered.length),
        afterChars: beforeRendered.length,
        afterEstimatedTokens: estimateTokensFromChars(beforeRendered.length),
        budget: budgetSummary,
        usedContinueFallback,
        selectedSources: [],
        droppedCount: 0,
        dropReasons: { 'count-budget': 0, 'char-budget': 0 },
      },
    };
  }

  const N = uniqueCandidates.length;
  const segmentById = new Map<string, StoryRecallCandidate & { kind: 'segment' }>();
  for (const c of uniqueCandidates) {
    if (c.kind === 'segment') segmentById.set(c.segment.id, c);
  }

  // 为每条候选提取检索文本与实体集合（归档合并 detail 与其覆盖摘要的实体定位）
  const candidateDocs = uniqueCandidates.map((candidate) => {
    if (candidate.kind === 'archive') {
      const coveredSegs = candidate.archive.coveredSegmentIds
        .map((id) => segmentById.get(id))
        .filter((s): s is StoryRecallCandidate & { kind: 'segment' } => !!s);
      const characters = [...new Set(coveredSegs.flatMap((s) => s.segment.characters ?? []))];
      const locations = [...new Set(coveredSegs.flatMap((s) => s.segment.locations ?? []))];
      const topics = [...new Set(coveredSegs.flatMap((s) => s.segment.topics ?? []))];
      const doc = [
        candidate.archive.eventName,
        candidate.archive.overview,
        candidate.archive.detail.cause,
        candidate.archive.detail.process,
        candidate.archive.detail.ending,
        candidate.archive.detail.promises,
        candidate.archive.detail.impact,
        ...characters,
        ...locations,
        ...topics,
      ]
        .filter((s) => s.trim() !== '')
        .join('\n');
      return {
        doc,
        eventName: candidate.archive.eventName,
        characters,
        locations,
        topics,
      };
    }
    const seg = candidate.segment;
    const doc = [
      seg.eventName ?? '',
      seg.content,
      ...(seg.characters ?? []),
      ...(seg.locations ?? []),
      ...(seg.topics ?? []),
    ]
      .filter((s) => s.trim() !== '')
      .join('\n');
    return {
      doc,
      eventName: seg.eventName ?? '',
      characters: seg.characters ?? [],
      locations: seg.locations ?? [],
      topics: seg.topics ?? [],
    };
  });

  const docGrams = candidateDocs.map((d) => normalizedBigrams(d.doc));
  const docChars = candidateDocs.map((d) => normalizedUnigrams(d.doc));
  const avgDocGrams = Math.max(1, docGrams.reduce((sum, g) => sum + g.size, 0) / N);
  const avgDocChars = Math.max(1, docChars.reduce((sum, c) => sum + c.size, 0) / N);

  const gramDf = new Map<string, number>();
  const charDf = new Map<string, number>();
  const entityDf = new Map<string, number>();
  for (let i = 0; i < N; i++) {
    for (const g of docGrams[i]) gramDf.set(g, (gramDf.get(g) ?? 0) + 1);
    for (const ch of docChars[i]) charDf.set(ch, (charDf.get(ch) ?? 0) + 1);
    const seenEnt = new Set<string>();
    const meta = candidateDocs[i];
    for (const raw of [meta.eventName, ...meta.characters, ...meta.locations, ...meta.topics]) {
      for (const part of splitEntityParts(raw)) {
        if (seenEnt.has(part)) continue;
        seenEnt.add(part);
        entityDf.set(part, (entityDf.get(part) ?? 0) + 1);
      }
    }
  }
  const gramIdf = (g: string) => Math.log((N + 1) / ((gramDf.get(g) ?? 0) + 1)) + 0.5;
  const charIdf = (ch: string) => Math.log((N + 1) / ((charDf.get(ch) ?? 0) + 1));
  // 抑制在绝大多数回合里都出现的高频词（如主角名），突出区分度高的人物/地点/主题
  const entityIdfScale = (part: string) => {
    const df = entityDf.get(part) ?? 0;
    if (N >= 6 && df / N > 0.65) return 0.15;
    return Math.min(1.35, Math.max(0.4, Math.log((N + 1) / (df + 1)) / Math.log(N + 1) + 0.45));
  };

  const scoreBigrams = (qGrams: Set<string>, dGrams: Set<string>): number => {
    if (qGrams.size === 0 || dGrams.size === 0) return 0;
    let hit = 0;
    let qWeight = 0;
    for (const g of qGrams) {
      const w = gramIdf(g);
      qWeight += w;
      if (dGrams.has(g)) hit += w;
    }
    if (hit === 0) return 0;
    const normLen = 0.55 + 0.45 * (dGrams.size / avgDocGrams);
    return hit / (Math.max(1, qWeight) * normLen);
  };

  const scoreRareChars = (qChars: Set<string>, dChars: Set<string>): number => {
    let hit = 0;
    let total = 0;
    for (const ch of qChars) {
      const w = charIdf(ch);
      if (w < 1.1) continue;
      total += w;
      if (dChars.has(ch)) hit += w;
    }
    if (hit === 0 || total === 0) return 0;
    const normLen = 0.65 + 0.35 * (dChars.size / avgDocChars);
    return hit / (total * normLen);
  };

  const activeCharacters = [...new Set([...(input.characters ?? []), ...parsed.locatorCharacters])];
  const activeLocations = [...new Set([...(input.locations ?? []), ...parsed.locatorLocations])];
  const activeTopics = [...new Set([...(input.topics ?? []), ...parsed.locatorTopics])];

  const sceneText = [
    parsed.prevUser,
    parsed.prevStory,
    activeCharacters.join(' '),
    activeLocations.join(' '),
    activeTopics.join(' '),
  ]
    .filter((s) => s.trim() !== '')
    .join('\n');

  const inputGrams = usedContinueFallback
    ? new Set<string>()
    : normalizedBigrams(parsed.currentInput);
  const inputChars = usedContinueFallback
    ? new Set<string>()
    : normalizedUnigrams(parsed.currentInput);
  const sceneGrams = normalizedBigrams(sceneText);
  const normInput = normalizeRecallText(parsed.currentInput);
  const normScene = normalizeRecallText(sceneText);
  const normQuery = usedContinueFallback ? normScene : normInput;

  const activeEntityParts = new Set<string>();
  for (const term of [...activeCharacters, ...activeLocations, ...activeTopics]) {
    for (const part of splitEntityParts(term)) activeEntityParts.add(part);
  }

  const clauseSource = usedContinueFallback
    ? [parsed.prevUser, ...activeTopics, ...activeLocations].filter(Boolean).join('；')
    : parsed.currentInput;
  const clauses = splitRecallClauses(clauseSource)
    .slice(0, 12)
    .map((text) => ({
      text,
      norm: normalizeRecallText(text),
      grams: normalizedBigrams(text),
      chars: normalizedUnigrams(text),
      preferEarly: EARLY_CLAUSE_HINT_RE.test(text),
    }));

  const maxPosition = uniqueCandidates.reduce((m, c) => Math.max(m, c.position), 0);
  const posDenom = Math.max(1, maxPosition + 1);

  interface ScoredCandidate {
    candidate: StoryRecallCandidate;
    index: number;
    inputScore: number;
    sceneScore: number;
    entityScore: number;
    direct: number;
    clauseBoost: number;
    total: number;
    source: StoryRecallCandidateSource;
  }

  const entries: ScoredCandidate[] = uniqueCandidates.map((candidate, index) => {
    const dg = docGrams[index];
    const dc = docChars[index];
    const meta = candidateDocs[index];

    const inputScore = usedContinueFallback
      ? 0
      : scoreBigrams(inputGrams, dg) * 3.0 + scoreRareChars(inputChars, dc) * 0.45;
    const sceneScore = scoreBigrams(sceneGrams, dg) * (usedContinueFallback ? 2.6 : 0.75);

    let entityScore = 0;
    const scoreEntityList = (terms: readonly string[], weight: number) => {
      const seen = new Set<string>();
      for (const term of terms) {
        for (const part of splitEntityParts(term)) {
          if (seen.has(part)) continue;
          seen.add(part);
          const scale = entityIdfScale(part);
          if (normQuery.includes(part)) {
            entityScore += weight * scale;
          } else if (!usedContinueFallback && normScene.includes(part)) {
            entityScore += weight * 0.25 * scale;
          } else if (activeEntityParts.has(part)) {
            entityScore += weight * (usedContinueFallback ? 0.55 : 0.2) * scale;
          }
        }
      }
    };
    if (meta.eventName) scoreEntityList([meta.eventName], 0.75);
    scoreEntityList(meta.characters, 0.5);
    scoreEntityList(meta.locations, 0.45);
    scoreEntityList(meta.topics, 0.5);

    const direct = inputScore + sceneScore + entityScore;
    const recency = ((candidate.position + 1) / posDenom) * 0.04;

    let source: StoryRecallCandidateSource = 'recent';
    if (direct > 0) {
      if (entityScore >= inputScore && entityScore >= sceneScore && entityScore > 0) {
        source = 'entity';
      } else if (inputScore >= sceneScore && inputScore > 0) {
        source = 'direct';
      } else {
        source = 'scene';
      }
    }

    return {
      candidate,
      index,
      inputScore,
      sceneScore,
      entityScore,
      direct,
      clauseBoost: 0,
      total: direct + recency,
      source,
    };
  });

  // 分句覆盖加权：同一轮玩家问到多个旧事时，防止主话题淹没其余小问题
  for (const clause of clauses) {
    if (clause.grams.size === 0) continue;
    const scored = entries
      .map((entry, idx) => {
        const bg = scoreBigrams(clause.grams, docGrams[idx]) * 1.8;
        const rc = scoreRareChars(clause.chars, docChars[idx]) * 0.65;
        let ent = 0;
        const meta = candidateDocs[idx];
        for (const term of [
          meta.eventName,
          ...meta.characters,
          ...meta.locations,
          ...meta.topics,
        ]) {
          for (const part of splitEntityParts(term)) {
            if (clause.norm.includes(part)) ent += 0.4 * entityIdfScale(part);
          }
        }
        return { entry, score: bg + rc + ent };
      })
      .filter((x) => x.score >= 0.35)
      .sort((a, b) => {
        if (Math.abs(b.score - a.score) > 0.08) return b.score - a.score;
        return clause.preferEarly ? a.entry.index - b.entry.index : b.entry.index - a.entry.index;
      });
    for (let k = 0; k < Math.min(3, scored.length); k++) {
      const boost = k === 0 ? 0.55 : k === 1 ? 0.32 : 0.2;
      if (boost > scored[k].entry.clauseBoost) {
        scored[k].entry.clauseBoost = boost;
        if (boost > scored[k].entry.direct) scored[k].entry.source = 'clause';
      }
    }
  }

  for (const entry of entries) {
    entry.total =
      entry.direct + entry.clauseBoost + ((entry.candidate.position + 1) / posDenom) * 0.04;
  }

  // 归档 ↔ 来源摘要双向关联：
  // 1) 来源摘要高相关时拉起承接归档；2) 归档高相关时补入最相关的来源摘要（保留远期细节）
  const entryBySegmentId = new Map<string, ScoredCandidate>();
  const segmentEntriesByEvent = new Map<string, ScoredCandidate[]>();
  for (const entry of entries) {
    if (entry.candidate.kind === 'segment') {
      entryBySegmentId.set(entry.candidate.segment.id, entry);
      const ev = entry.candidate.segment.eventName;
      if (ev) {
        const list = segmentEntriesByEvent.get(ev) ?? [];
        list.push(entry);
        segmentEntriesByEvent.set(ev, list);
      }
    }
  }

  for (const entry of entries) {
    if (entry.candidate.kind !== 'archive') continue;
    const archive = entry.candidate.archive;
    let covered = archive.coveredSegmentIds
      .map((id) => entryBySegmentId.get(id))
      .filter((s): s is ScoredCandidate => !!s);
    if (covered.length === 0 && archive.eventName) {
      covered = segmentEntriesByEvent.get(archive.eventName) ?? [];
    }
    if (covered.length === 0) continue;

    const archiveBase = entry.direct + entry.clauseBoost;
    const maxSegBase = covered.reduce((m, s) => Math.max(m, s.direct + s.clauseBoost), 0);
    if (maxSegBase > archiveBase && maxSegBase * 0.9 > entry.total) {
      entry.total = maxSegBase * 0.9;
      entry.source = 'linked-archive';
    }
    if (archiveBase >= 0.25) {
      const rankedCovered = [...covered].sort(
        (a, b) => b.total - a.total || b.candidate.position - a.candidate.position,
      );
      for (let k = 0; k < Math.min(MAX_SOURCE_SEGMENTS_PER_ARCHIVE, rankedCovered.length); k++) {
        const seg = rankedCovered[k];
        const boosted = Math.max(seg.total, seg.direct + seg.clauseBoost + archiveBase * 0.5);
        if (boosted > seg.total) {
          seg.total = boosted;
          if (seg.direct + seg.clauseBoost < 0.2) seg.source = 'archive-source';
        }
      }
    }
  }

  // 按预算筛选：
  // 阶段 1：事件档案单条极短（约 75 字），先为高相关归档保留紧凑配额；
  // 阶段 2：按综合得分从高到低填满剩余条数与字符预算，确保不超预算且保留远期关键摘要。
  const pickedEntries: ScoredCandidate[] = [];
  const pickedRefs = new Set<string>();
  let renderedChars = 0;
  let pickedArchives = 0;
  let pickedSegments = 0;

  const tryPick = (entry: ScoredCandidate): 'added' | StoryRecallDropReason => {
    if (pickedRefs.has(entry.candidate.ref)) return 'added';
    if (pickedEntries.length >= maxCandidates) return 'count-budget';
    const delta = renderedCandidateDelta(entry.candidate, pickedArchives, pickedSegments);
    if (renderedChars + delta > effectiveMaxChars) return 'char-budget';
    pickedRefs.add(entry.candidate.ref);
    pickedEntries.push(entry);
    renderedChars += delta;
    if (entry.candidate.kind === 'archive') pickedArchives++;
    else pickedSegments++;
    return 'added';
  };

  const rankEntries = (a: ScoredCandidate, b: ScoredCandidate) =>
    b.total - a.total ||
    b.candidate.position - a.candidate.position ||
    (a.candidate.kind === b.candidate.kind
      ? a.index - b.index
      : a.candidate.kind === 'archive'
        ? -1
        : 1);

  const archiveQuotaCount = Math.min(
    maxCandidates,
    Math.max(Math.min(8, maxCandidates), Math.floor(maxCandidates * ARCHIVE_QUOTA_COUNT_RATIO)),
  );
  const archiveQuotaChars = Math.floor(effectiveMaxChars * ARCHIVE_QUOTA_CHAR_RATIO);
  const sortedArchives = entries.filter((e) => e.candidate.kind === 'archive').sort(rankEntries);
  for (const entry of sortedArchives) {
    if (pickedEntries.length >= archiveQuotaCount) break;
    const delta = renderedCandidateDelta(entry.candidate, pickedArchives, pickedSegments);
    if (renderedChars + delta > archiveQuotaChars && entry.total < 0.25) break;
    tryPick(entry);
  }

  const dropReasons: Record<StoryRecallDropReason, number> = {
    'count-budget': 0,
    'char-budget': 0,
  };
  const sortedAll = [...entries].sort(rankEntries);
  for (const entry of sortedAll) {
    if (pickedRefs.has(entry.candidate.ref)) continue;
    const outcome = tryPick(entry);
    if (outcome !== 'added') dropReasons[outcome]++;
  }

  // 恢复原候选清单顺序与原始 A1…/S1… 编号
  pickedEntries.sort((a, b) => a.index - b.index);
  const keptCandidates = pickedEntries.map((e) => e.candidate);
  const rendered = renderStoryRecallCandidates(keptCandidates);

  return {
    candidates: keptCandidates,
    rendered,
    diagnostics: {
      beforeCount: uniqueCandidates.length,
      afterCount: keptCandidates.length,
      beforeArchiveCount,
      afterArchiveCount: pickedArchives,
      beforeSegmentCount,
      afterSegmentCount: pickedSegments,
      beforeChars: beforeRendered.length,
      beforeEstimatedTokens: estimateTokensFromChars(beforeRendered.length),
      afterChars: rendered.length,
      afterEstimatedTokens: estimateTokensFromChars(rendered.length),
      budget: budgetSummary,
      usedContinueFallback,
      selectedSources: pickedEntries.map((e) => ({
        ref: e.candidate.ref,
        kind: e.candidate.kind,
        source: e.source,
      })),
      droppedCount: uniqueCandidates.length - keptCandidates.length,
      dropReasons,
    },
  };
}

/** 记录装配完成后的完整 LLM 召回请求输入体积（字符数与粗估 token）。 */
export function attachStoryRecallActualInput(
  diagnostics: StoryRecallFilterDiagnostics,
  messages: ReadonlyArray<{ content: string }>,
): StoryRecallFilterDiagnostics {
  const actualInputChars = messages.reduce((sum, m) => sum + m.content.length, 0);
  return {
    ...diagnostics,
    actualInputChars,
    actualInputEstimatedTokens: estimateTokensFromChars(actualInputChars),
  };
}

/** 整包召回请求（消息数组 + 实际输出上限）相对端点上下文窗口的预算核算结果。 */
interface StoryRecallWindowCheck {
  inputChars: number;
  inputEstimatedTokens: number;
  outputReserveTokens: number;
  totalEstimatedTokens: number;
  contextWindowTokens?: number;
  exceedsWindow: boolean;
  /** 不超过上下文窗口时允许的最大输入字符数（未配置窗口时缺席）。 */
  maxInputChars?: number;
}

/** 核算完整召回请求（消息数组 + 实际输出上限）相对端点窗口的预算占用。 */
export function evaluateStoryRecallWindowBudget(input: {
  messages: ReadonlyArray<{ content: string }>;
  outputReserveTokens: number;
  contextWindowTokens?: number;
}): StoryRecallWindowCheck {
  const inputChars = input.messages.reduce((sum, m) => sum + m.content.length, 0);
  const inputEstimatedTokens = estimateTokensFromChars(inputChars);
  const outputReserveTokens = Math.max(0, Math.floor(input.outputReserveTokens));
  const totalEstimatedTokens = inputEstimatedTokens + outputReserveTokens;
  const windowTokens =
    typeof input.contextWindowTokens === 'number' && input.contextWindowTokens > 0
      ? Math.floor(input.contextWindowTokens)
      : undefined;
  return {
    inputChars,
    inputEstimatedTokens,
    outputReserveTokens,
    totalEstimatedTokens,
    ...(windowTokens !== undefined
      ? {
          contextWindowTokens: windowTokens,
          exceedsWindow: totalEstimatedTokens > windowTokens,
          maxInputChars: Math.floor(
            Math.max(0, windowTokens - outputReserveTokens) * STORY_RECALL_CHARS_PER_TOKEN,
          ),
        }
      : { exceedsWindow: false }),
  };
}

/** LLM failure only: keep a few query-matching memories, without filling unrelated slots. */
export function selectStoryRecallQueryFallback(
  candidates: readonly StoryRecallCandidate[],
  query: string,
  maxCount: number,
): StoryRecallCandidate[] {
  const grams = normalizedBigrams(
    query.replace(/^(?:本轮|上回合玩家|上回合正文|上回合定位)：/gm, ''),
  );
  return rankStoryRecallFallback(candidates)
    .map((candidate) => {
      const document =
        candidate.kind === 'archive'
          ? [
              candidate.archive.eventName,
              candidate.archive.overview,
              ...Object.values(candidate.archive.detail),
            ]
          : [
              candidate.segment.eventName ?? '',
              candidate.segment.content,
              ...(candidate.segment.characters ?? []),
              ...(candidate.segment.locations ?? []),
              ...(candidate.segment.topics ?? []),
            ];
      const terms = normalizedBigrams(document.join('\n'));
      const overlap = [...terms].filter((term) => grams.has(term)).length;
      return { candidate, score: overlap / Math.sqrt(Math.max(1, terms.size * grams.size)) };
    })
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, Math.min(3, maxCount))
    .map(({ candidate }) => candidate);
}

/**
 * Embedding / 重排用的查询文本：本轮玩家输入 + 最近一回合的玩家输入与正文末尾。
 * 玩家只说「继续」时，靠最近的场景与人物定位（计划 §9.1 不能只依靠一句「继续」）。
 */
export function buildStoryRecallQuery(input: {
  userInput: string;
  messages: readonly ChatMessage[];
  /** 当前分支摘要中的实体与时间用于定位；旧行缺失字段不补猜。 */
  segments?: readonly StoryRecallSegment[];
}): string {
  const turns = collectCompleteStoryTurns(input.messages);
  const last = turns.length > 0 ? turns[turns.length - 1] : undefined;
  const parts = [`本轮：${input.userInput.trim()}`];
  if (last) {
    const story = storyTextOf(last);
    const tail =
      story.length > QUERY_RECENT_STORY_CHARS ? story.slice(-QUERY_RECENT_STORY_CHARS) : story;
    if (last.userMessage?.content.trim())
      parts.push(`上回合玩家：${last.userMessage.content.trim()}`);
    if (tail.trim()) parts.push(`上回合正文：${tail.trim()}`);
    const locators = resolveValidStorySegments(turns, input.segments ?? [])
      .filter(({ segment }) => segment.sourceTurnKey === last.key)
      .map(({ segment }) => segmentLocatorText(segment).trim())
      .filter(Boolean);
    if (locators.length) parts.push(`上回合定位：${[...new Set(locators)].join('；')}`);
  }
  return parts.join('\n');
}

function segmentLocatorText(segment: Partial<StoryTurnSummaryRecord>): string {
  const parts: string[] = [];
  for (const [field, label] of [
    ['characters', '人物'],
    ['locations', '地点'],
    ['topics', '主题'],
  ] as const) {
    if (segment[field]?.length) parts.push(`${label}：${segment[field].join('、')}`);
  }
  if (segment.gameTimeRange) {
    const time = (value: GameTime | null) => (value ? formatGameTime(value) : '未知');
    parts.push(`时间：${time(segment.gameTimeRange.start)} — ${time(segment.gameTimeRange.end)}`);
  }
  return parts.length ? `\n${parts.join('；')}` : '';
}

/** 摘要片段落库前的向量化输入（事件名当关键词，与旧记忆同一拼接规则）。 */
export function storySegmentEmbeddingText(
  segment: Pick<StoryTurnSummaryRecord, 'eventName' | 'content'> & Partial<StoryTurnSummaryRecord>,
): string {
  return buildEmbeddingText(
    segment.eventName ? [segment.eventName] : [],
    segment.content + segmentLocatorText(segment),
  );
}

/** 阶段归档落库前的向量化输入：概括 + 详细记录（按最终详细记录计算）。 */
export function storyArchiveEmbeddingText(
  archive: Pick<StoryArchiveRecord, 'eventName' | 'overview' | 'detail'>,
): string {
  const d = archive.detail;
  const body = [archive.overview, d.cause, d.process, d.ending, d.promises, d.impact]
    .filter((s) => s.trim() !== '')
    .join('\n');
  return buildEmbeddingText([archive.eventName], body);
}

// ========== LLM 召回契约 ==========

/** v2 召回的 systemPrompt（覆盖 memory_recall 在 v2 回合中的提示词）。 */
export const STORY_RECALL_SYSTEM_PROMPT = [
  '你是记忆召回系统。即将书写本轮剧情，请从 <候选记忆> 里挑出本轮需要回查具体细节的过往记忆。',
  '候选分两类：[A编号] 已结束事件的档案；[S编号] 某一回合的短期摘要（标了「已归档」的已被事件档案承接）。',
  '选中后，引擎会把档案的详细记录与当时的原文交给正文作者。',
  '',
  '判断依据：<玩家输入>、<当前时空> 的场景、<角色状态> 里的在场人物，以及 <最近对话>。',
  '玩家输入很短（如「继续」）时，按当前场景与最近对话判断接下来会涉及什么。',
  '优先选择：本轮会涉及的约定、承诺、交易条件、欠款与期限；对白原话；数字；人物之间的过往与关系变化；关键因果。',
  '<最近对话> 里已经写明的内容不必再选。只是「有点相关」的不要选，宁缺毋滥；没有需要的就给空数组。',
  '只能使用候选清单里出现的编号，绝不编造。',
  '',
  '只输出一个 <json> 块：',
  '<json>',
  '{ "memories": [ { "id": "S3", "reason": "为什么本轮需要它" } ] }',
  '</json>',
].join('\n');

/** v2 召回的上下文模板（覆盖 memory_recall 在 v2 回合中的模板）。 */
export const STORY_RECALL_TEMPLATE = [
  '{{SYS_PROMPT}}',
  '',
  '<候选记忆>',
  '{{STORY_RECALL_CANDIDATES}}',
  '</候选记忆>',
  '',
  '<当前时空>',
  '{{GAME_TIME}}',
  '</当前时空>',
  '',
  '<角色状态>',
  '{{CHARACTER_STATE}}',
  '</角色状态>',
  '',
  '<最近对话>',
  '{{NARRATIVE:layers=3}}',
  '</最近对话>',
  '',
  '<玩家输入>',
  '{{USER_INPUT}}',
  '</玩家输入>',
].join('\n');

export interface StoryRecallSelection {
  /** 清单里确实存在的编号，按模型给出的顺序去重 */
  refs: string[];
  /** 模型给出、但清单里没有的编号（不生效，进诊断） */
  unknownRefs: string[];
}

function normalizeRef(value: unknown): string | null {
  const raw =
    typeof value === 'string'
      ? value
      : value && typeof value === 'object' && 'id' in value
        ? (value as { id: unknown }).id
        : null;
  if (typeof raw !== 'string') return null;
  const ref = raw
    .trim()
    .replace(/^\[|\]$/g, '')
    .trim()
    .toUpperCase();
  return ref === '' ? null : ref;
}

/**
 * 解析召回 Agent 的输出。认不出 → `null`；空数组是合法的「本轮不需要回忆」。
 * 编号必须出现在本轮清单里，超出 `maxCount` 的部分丢弃。
 */
export function parseStoryRecallSelection(
  rawOutput: string,
  candidates: readonly StoryRecallCandidate[],
  maxCount: number,
): StoryRecallSelection | null {
  const known = new Set(candidates.map((c) => c.ref));
  return parseModelJson<StoryRecallSelection>(rawOutput, (payload) => {
    const list = Array.isArray(payload)
      ? payload
      : payload && typeof payload === 'object'
        ? (payload as { memories?: unknown }).memories
        : undefined;
    if (!Array.isArray(list)) return null;
    const refs: string[] = [];
    const unknownRefs: string[] = [];
    for (const item of list) {
      const ref = normalizeRef(item);
      if (!ref) continue;
      if (!known.has(ref)) {
        if (!unknownRefs.includes(ref)) unknownRefs.push(ref);
        continue;
      }
      if (!refs.includes(ref)) refs.push(ref);
    }
    return { refs: refs.slice(0, Math.max(0, maxCount)), unknownRefs };
  });
}

// ========== 展开 ==========

// 诊断与回报的形状住在 types.ts（调试记录 `StoryContextDebugRecord` 要原样收它们）

export interface StoryRecallExpansion {
  /** 召回块正文（不含外壳，由 Story 第 5 区 / 前置检查模板各自包标签）；无选中 = 空串 */
  text: string;
  diagnostics: StoryRecallExpansionDiagnostics;
}

function splitParagraphs(text: string): string[] {
  return text
    .split(/\n+/)
    .map((p) => p.trim())
    .filter((p) => p !== '');
}

/** 片段方案：与探针最相关的段落加前后文；段落不多时整段给出。 */
function storySnippet(storyText: string, probe: string): { start: number; end: number } {
  const paragraphs = splitParagraphs(storyText);
  if (paragraphs.length <= 1 + 2 * SNIPPET_CONTEXT_PARAGRAPHS) {
    return { start: 0, end: paragraphs.length - 1 };
  }
  const probeGrams = normalizedBigrams(probe);
  let best = 0;
  let bestScore = -1;
  paragraphs.forEach((p, i) => {
    let score = 0;
    for (const g of normalizedBigrams(p)) if (probeGrams.has(g)) score++;
    if (score > bestScore) {
      bestScore = score;
      best = i;
    }
  });
  const start = Math.max(0, best - SNIPPET_CONTEXT_PARAGRAPHS);
  const end = Math.min(paragraphs.length - 1, best + SNIPPET_CONTEXT_PARAGRAPHS);
  return { start, end };
}

function renderArchiveHead(archive: StoryArchiveRecord): string[] {
  const d = archive.detail;
  const lines = [
    `【事件档案】${archive.eventName}（${storyArchiveOutcomeLabel(archive.outcome)}）`,
    `概括：${archive.overview}`,
  ];
  const fields: Array<[string, string]> = [
    ['起因', d.cause],
    ['经过', d.process],
    ['结局', d.ending],
    ['约定', d.promises],
    ['影响', d.impact],
  ];
  for (const [label, value] of fields) if (value.trim()) lines.push(`${label}：${value}`);
  if (archive.detailSource === 'summary') lines.push('（详细记录依据摘要整理，未经原文核对）');
  return lines;
}

/**
 * 把选中的候选展开成召回块（计划 §9.2）。
 *
 * @param selected  已按相关性排好的候选（排前的先占原文额度）
 * @param probe     片段方案挑段落用的探针（查询文本；每个候选再叠加它自己的文本）
 */
export function expandStoryRecall(input: {
  selected: readonly StoryRecallCandidate[];
  messages: readonly ChatMessage[];
  windowTurns: number;
  windowBatchTurns?: number;
  /** 本档全部摘要片段（归档的来源回合要靠它们定位） */
  segments: readonly StoryRecallSegment[];
  rawMode: StoryRecallRawMode;
  probe: string;
  rawCharBudget?: number;
}): StoryRecallExpansion {
  const turns = collectCompleteStoryTurns(input.messages);
  const turnIndex = new Map(turns.map((t, i) => [t.key, i]));
  const windowStart = storyWindowStart(turns.length, input.windowTurns, input.windowBatchTurns);
  const budget = input.rawCharBudget ?? STORY_RECALL_RAW_CHAR_BUDGET;
  const diagnostics: StoryRecallExpansionDiagnostics = {
    rawMode: input.rawMode,
    selectedRefs: input.selected.map((c) => c.ref),
    rawTurnKeys: [],
    inWindowTurnKeys: [],
    omittedTurnKeys: [],
    rawChars: 0,
    chars: 0,
  };
  if (input.selected.length === 0) return { text: '', diagnostics };

  // 只记真正输出的段落范围；回合去重会丢掉同回合后选的不同原文。
  const shown = new Map<string, Set<number>>();
  diagnostics.paragraphRanges = [];
  const renderSourceTurns = (
    sourceTurns: readonly StoryTurn[],
    probe: string,
    ref: string,
  ): string[] => {
    if (sourceTurns.length === 0) return ['（原文缺失，只能提供以上摘要）'];
    const lines: string[] = [];
    for (const turn of sourceTurns) {
      const index = turnIndex.get(turn.key) ?? -1;
      const label = `〔${turnLabel(index)}〕`;
      const locators = resolveValidStorySegments(turns, input.segments)
        .filter(({ segment }) => segment.sourceTurnKey === turn.key)
        .map(({ segment }) => segmentLocatorText(segment).trim())
        .filter(Boolean);
      if (locators.length) lines.push(`${label}来源定位：${[...new Set(locators)].join('；')}`);
      if (index >= windowStart) {
        if (!diagnostics.inWindowTurnKeys.includes(turn.key)) {
          diagnostics.inWindowTurnKeys.push(turn.key);
        }
        lines.push(`${label}原文在最近对话中。`);
        continue;
      }
      const original = storyTextOf(turn);
      const paragraphs = splitParagraphs(original);
      const range =
        input.rawMode === 'snippet'
          ? storySnippet(original, probe)
          : { start: 0, end: paragraphs.length - 1 };
      const covered = shown.get(turn.key) ?? new Set<number>();
      const ranges: Array<{ start: number; end: number }> = [];
      for (let i = range.start; i <= range.end; i++) {
        if (covered.has(i)) continue;
        const last = ranges[ranges.length - 1];
        if (last && last.end === i - 1) last.end = i;
        else ranges.push({ start: i, end: i });
      }
      if (!ranges.length && shown.has(turn.key)) {
        lines.push(`${label}原文见前文。`);
        continue;
      }
      const user = shown.has(turn.key) ? '' : (turn.userMessage?.content.trim() ?? '');
      const partial =
        ranges.length !== 1 || ranges[0]?.start !== 0 || ranges[0]?.end !== paragraphs.length - 1;
      const body =
        input.rawMode === 'turn'
          ? original
          : ranges
              .map(
                ({ start, end }) =>
                  `${start > 0 ? '……\n' : ''}${paragraphs.slice(start, end + 1).join('\n')}${end < paragraphs.length - 1 ? '\n……' : ''}`,
              )
              .join('\n');
      const block = [
        `${label}原文：`,
        ...(user ? [`玩家：${user}`] : []),
        `${partial ? '正文（节选）' : '正文'}：${body}`,
      ].join('\n');
      const omitted = diagnostics.rawChars + block.length > budget;
      for (const r of ranges)
        diagnostics.paragraphRanges!.push({
          ref,
          turnKey: turn.key,
          start: r.start,
          end: r.end,
          omitted,
        });
      if (omitted) {
        if (!diagnostics.omittedTurnKeys.includes(turn.key))
          diagnostics.omittedTurnKeys.push(turn.key);
        lines.push(`${label}原文因本轮篇幅上限省略，以上摘要为准。`);
        continue;
      }
      for (const r of ranges) for (let i = r.start; i <= r.end; i++) covered.add(i);
      shown.set(turn.key, covered);
      if (!diagnostics.rawTurnKeys.includes(turn.key)) diagnostics.rawTurnKeys.push(turn.key);
      diagnostics.rawChars += block.length;
      lines.push(block);
    }
    return lines;
  };

  const items = input.selected.map((candidate) => {
    const probe = `${input.probe}\n${candidate.text}`;
    if (candidate.kind === 'archive') {
      const source = collectArchiveSourceTurns(turns, candidate.archive, input.segments);
      const detail = candidate.archive.detail;
      const archiveProbe = `${probe}\n${detail.process}\n${detail.promises}\n${detail.ending}`;
      return [
        ...renderArchiveHead(candidate.archive),
        ...renderSourceTurns(source, archiveProbe, candidate.ref),
      ];
    }
    const index = turnIndex.get(candidate.segment.sourceTurnKey) ?? -1;
    const event = candidate.segment.eventName ? `【${candidate.segment.eventName}】` : '';
    const source = turns.filter((t) => t.key === candidate.segment.sourceTurnKey);
    return [
      `【回合摘要】${turnLabel(index)}${event}${candidate.segment.content}`,
      ...[segmentLocatorText(candidate.segment).trim()].filter(Boolean),
      ...renderSourceTurns(source, probe, candidate.ref),
    ];
  });

  const text = [
    '以下是与本轮相关的过往记忆。摘要与档案是整理稿；涉及原话、约定、数字与期限时，以「原文」为准。',
    ...items.map((lines) => lines.join('\n')),
  ].join('\n\n');
  diagnostics.chars = text.length;
  return { text, diagnostics };
}
