/**
 * story-recall-prefilter.test.ts — Story v2 LLM 召回候选预筛选与预算控制验收（CTX-02）。
 *
 * 全部测试夹具均为脱敏虚构场景，仅复现长程实测中的召回结构模式：
 * - 远期已归档细节保活（约定时间、分项价格、封条细节、无押金核账、多子句溯源）
 * - 「继续」类短输入回退上轮场景
 * - 条数上限、正文 token/字符预算与端点剩余窗口收紧（与最终 topK 分离）
 * - 追加大量无关历史后的预算稳定性
 * - 回溯/重生成失效摘要与归档的排除
 */
import { describe, it, expect } from 'vitest';
import { collectCompleteStoryTurns } from '../../../src/core/memory/memory-context';
import {
  storySegmentFingerprint,
  storyTurnSource,
} from '../../../src/core/memory/story-memory-source';
import type {
  ChatMessage,
  StoryArchiveRecord,
  StoryTurnSummaryRecord,
} from '../../../src/core/types/types';
import {
  DEFAULT_STORY_RECALL_CANDIDATE_MAX_COUNT,
  DEFAULT_STORY_RECALL_CANDIDATE_MAX_TOKENS,
  attachStoryRecallActualInput,
  buildStoryRecallCandidates,
  buildStoryRecallQuery,
  evaluateStoryRecallWindowBudget,
  expandStoryRecall,
  filterStoryRecallCandidatesForLlm,
  parseStoryRecallSelection,
  renderStoryRecallCandidates,
  type StoryRecallSegment,
} from '../../../src/core/memory/story-recall';

interface TurnSpec {
  user: string;
  story: string;
  summary: string;
  eventName?: string;
  characters?: string[];
  locations?: string[];
  topics?: string[];
  day?: number;
  hour?: number;
}

interface ArchiveSpec {
  id: string;
  eventName: string;
  outcome?: StoryArchiveRecord['outcome'];
  overview: string;
  detail?: Partial<StoryArchiveRecord['detail']>;
  /** 1-based 回合序号列表（被该归档覆盖的摘要回合） */
  turnNumbers: number[];
  /** 作出归档判断的 1-based 回合序号，默认取 turnNumbers 最后一项 */
  judgeTurn?: number;
  invalidatedReason?: StoryArchiveRecord['invalidatedReason'];
}

function buildScenario(turnSpecs: TurnSpec[], archiveSpecs: ArchiveSpec[], windowTurns = 4) {
  const messages: ChatMessage[] = [];
  turnSpecs.forEach((spec, idx) => {
    const n = idx + 1;
    messages.push({ id: `u${n}`, role: 'user', content: spec.user, timestamp: n * 2 - 1 });
    messages.push({ id: `a${n}`, role: 'assistant', content: spec.story, timestamp: n * 2 });
  });

  const turns = collectCompleteStoryTurns(messages);
  const segments: StoryTurnSummaryRecord[] = turnSpecs.map((spec, idx) => {
    const n = idx + 1;
    const day = spec.day ?? 1;
    const hour = spec.hour ?? 8 + (idx % 12);
    return {
      id: `seg-${n}`,
      saveId: 'ctx02-test',
      ...storyTurnSource(turns[idx]),
      order: 0,
      content: spec.summary,
      ...(spec.eventName ? { eventName: spec.eventName } : {}),
      ...(spec.characters ? { characters: spec.characters } : {}),
      ...(spec.locations ? { locations: spec.locations } : {}),
      ...(spec.topics ? { topics: spec.topics } : {}),
      gameTimeRange: {
        start: { era: '新历', year: 120, month: 1, day, hour, minute: 0, weekday: 1 },
        end: { era: '新历', year: 120, month: 1, day, hour, minute: 30, weekday: 1 },
      },
      createdAt: n,
    };
  });

  const archives: StoryArchiveRecord[] = archiveSpecs.map((spec, idx) => {
    const judgeTurn = spec.judgeTurn ?? spec.turnNumbers[spec.turnNumbers.length - 1];
    const coveredSegs = spec.turnNumbers.map((tn) => segments[tn - 1]);
    return {
      id: spec.id,
      saveId: 'ctx02-test',
      eventName: spec.eventName,
      outcome: spec.outcome ?? 'completed',
      evidence: '已完成',
      overview: spec.overview,
      detail: {
        cause: spec.detail?.cause ?? '',
        process: spec.detail?.process ?? '',
        ending: spec.detail?.ending ?? '',
        promises: spec.detail?.promises ?? '',
        impact: spec.detail?.impact ?? '',
      },
      detailSource: 'source-text',
      coveredSegmentIds: coveredSegs.map((s) => s.id),
      ...storyTurnSource(turns[judgeTurn - 1]),
      coveredSources: spec.turnNumbers.map((tn) => storyTurnSource(turns[tn - 1])),
      coveredSegmentFingerprints: Object.fromEntries(
        coveredSegs.map((s) => [s.id, storySegmentFingerprint(s)]),
      ),
      ...(spec.invalidatedReason ? { invalidatedReason: spec.invalidatedReason } : {}),
      sequence: idx,
      createdAt: judgeTurn,
    };
  });

  const candidates = buildStoryRecallCandidates({
    messages,
    windowTurns,
    segments,
    archives,
  });

  return { messages, turns, segments, archives, candidates, windowTurns };
}

function fillerTurns(count: number, prefix = '日常巡街'): TurnSpec[] {
  const topics = ['集市杂耍', '城墙修缮', '河岸垂钓', '茶摊听书', '广场赛跑', '钟楼鸣钟'];
  return Array.from({ length: count }, (_, i) => {
    const topic = topics[i % topics.length];
    return {
      user: `第${i + 1}次去${topic}附近转一圈，看看街面情况再回住处。`,
      story: `午后风轻，你在南区街口看了一会儿${topic}的热闹，沿路和几位路人闲聊天气与收成，傍晚沿着石板路慢慢散步返回住处歇息。`,
      summary: `${prefix}期间前往南区观看${topic}，街面平稳无事，与路人寒暄后按时回屋休息，记录了普通天气和行人见闻。`,
      eventName: `${prefix}${Math.floor(i / 4) + 1}`,
      characters: [`路人${i + 1}`],
      locations: [`南区街口-${topic}`],
      topics: [topic, '日常散步'],
      day: 3 + Math.floor(i / 5),
    };
  });
}

describe('filterStoryRecallCandidatesForLlm — 预算控制、编号保真与诊断', () => {
  it('保持原编号与顺序、去重、预算与 topK 分离，并在选中后才展开原文', () => {
    const scenario = buildScenario(
      [
        {
          user: '去石桥铁铺谈搬炭短工',
          story: '铁匠老张让你搬炭，约定明日卯时前再来接着干，过时不候。',
          summary: '在石桥铁铺与铁匠老张约定搬炭短工并结清工钱，临别交代明日卯时前再来。',
          eventName: '石桥铁铺短工',
          characters: ['旅人', '铁匠老张'],
          locations: ['石桥铁铺'],
          topics: ['搬炭', '短工', '卯时'],
          day: 1,
        },
        ...fillerTurns(55),
        {
          user: '整理行囊准备明天去铁铺',
          story: '夜色渐深，你把工具收好，想着明早去石桥铁铺问问还有没有杂活。',
          summary: '夜里整理行囊，计划明天去石桥铁铺。',
          characters: ['旅人'],
          locations: ['东巷住处'],
          topics: ['行囊', '铁铺'],
          day: 18,
        },
      ],
      [
        {
          id: 'ar-forge',
          eventName: '石桥铁铺短工',
          overview: '在石桥铁铺做完半天搬炭短工并现结工钱。',
          detail: { promises: '明日卯时前再来搬炭，过时不候' },
          turnNumbers: [1],
        },
      ],
    );

    // 故意混入一条重复候选验证去重
    const duplicated = [scenario.candidates[0], ...scenario.candidates];
    const userInput = '回想铁匠老张上次说最迟几点去石桥铁铺，再去问问有没有修补杂活。';
    const query = buildStoryRecallQuery({
      userInput,
      messages: scenario.messages,
      segments: scenario.segments,
    });

    const filtered = filterStoryRecallCandidatesForLlm({
      candidates: duplicated,
      query,
      userInput,
      budget: { maxCandidates: 20, maxTokens: 3000 },
    });

    // 候选上限独立于 topK（此处候选最多 20，后续最终 topK=3）
    expect(filtered.candidates.length).toBeLessThanOrEqual(20);
    expect(filtered.rendered.length).toBeLessThanOrEqual(
      filtered.diagnostics.budget.effectiveMaxChars,
    );
    expect(filtered.rendered).toBe(renderStoryRecallCandidates(filtered.candidates));
    // 去重且沿用当轮原始 A1 / S1 编号（不重编成 S1..S20）
    const refs = filtered.candidates.map((c) => c.ref);
    expect(new Set(refs).size).toBe(refs.length);
    expect(refs).toContain('A1');
    expect(refs).toContain('S1');
    // 筛选前后诊断完整
    expect(filtered.diagnostics.beforeCount).toBe(scenario.candidates.length);
    expect(filtered.diagnostics.afterCount).toBe(filtered.candidates.length);
    expect(filtered.diagnostics.beforeChars).toBeGreaterThan(filtered.diagnostics.afterChars);
    expect(filtered.diagnostics.afterChars).toBe(filtered.rendered.length);
    expect(filtered.diagnostics.droppedCount).toBe(
      filtered.diagnostics.beforeCount - filtered.diagnostics.afterCount,
    );
    expect(
      filtered.diagnostics.dropReasons['count-budget'] +
        filtered.diagnostics.dropReasons['char-budget'],
    ).toBe(filtered.diagnostics.droppedCount);
    expect(filtered.diagnostics.selectedSources.length).toBe(filtered.candidates.length);
    expect(filtered.diagnostics.usedContinueFallback).toBe(false);

    // 候选清单里不包含展开后的原文块，只有选中后 expandStoryRecall 才展开原文
    expect(filtered.rendered).not.toContain('〔第1回合〕原文：');
    const parsed = parseStoryRecallSelection(
      '<json>{"memories":[{"id":"A1"},{"id":"S1"},{"id":"S999"}]}</json>',
      filtered.candidates,
      3,
    );
    expect(parsed).toEqual({ refs: ['A1', 'S1'], unknownRefs: ['S999'] });

    const byRef = new Map(filtered.candidates.map((c) => [c.ref, c]));
    const expanded = expandStoryRecall({
      selected: parsed!.refs.map((r) => byRef.get(r)!),
      messages: scenario.messages,
      windowTurns: scenario.windowTurns,
      segments: scenario.segments,
      rawMode: 'snippet',
      probe: query,
    });
    expect(expanded.text).toContain('明日卯时前再来');

    // 记录装配后完整请求输入体积
    const withActual = attachStoryRecallActualInput(filtered.diagnostics, [
      { content: `系统头\n${filtered.rendered}\n玩家输入：${userInput}` },
    ]);
    expect(withActual.actualInputChars).toBeGreaterThan(filtered.diagnostics.afterChars);
    expect(withActual.actualInputEstimatedTokens).toBeGreaterThan(0);
  });

  it('按端点剩余上下文窗口取更小值收紧候选预算', () => {
    const scenario = buildScenario(fillerTurns(60), []);
    const query = buildStoryRecallQuery({
      userInput: '继续查看街面',
      messages: scenario.messages,
      segments: scenario.segments,
    });

    const tight = filterStoryRecallCandidatesForLlm({
      candidates: scenario.candidates,
      query,
      budget: {
        maxCandidates: DEFAULT_STORY_RECALL_CANDIDATE_MAX_COUNT,
        maxTokens: DEFAULT_STORY_RECALL_CANDIDATE_MAX_TOKENS,
        contextWindowTokens: 4000,
        promptOverheadTokens: 2200,
        outputReserveTokens: 600,
      },
    });

    // 剩余窗口 = 4000 - 2200 - 600 = 1200 tokens -> 1800 chars
    expect(tight.diagnostics.budget.remainingWindowTokens).toBe(1200);
    expect(tight.diagnostics.budget.effectiveMaxTokens).toBe(1200);
    expect(tight.diagnostics.budget.effectiveMaxChars).toBe(1800);
    expect(tight.rendered.length).toBeLessThanOrEqual(1800);
    expect(tight.diagnostics.dropReasons['char-budget']).toBeGreaterThan(0);
  });

  it('「继续」类极短输入回退到上轮场景与定位，仍能保留相关归档与来源摘要', () => {
    const scenario = buildScenario(
      [
        {
          user: '和车队领队老陈敲定往河湾镇的工钱',
          story: '车队领队老陈答应五日工期、每日八枚铜币，到河湾镇后一并点付。',
          summary: '与车队领队老陈商定河湾镇押车酬劳：五日、每日八枚，到镇后一次结清。',
          eventName: '河湾镇押车约定',
          characters: ['旅人', '老陈'],
          locations: ['北门车行', '河湾镇'],
          topics: ['押车', '工钱', '货单'],
          day: 1,
        },
        {
          user: '听老陈交代尾车点数规矩',
          story: '老陈递来对折货单，叮嘱尾车六口药箱照单点数，对不上先报、不得自行涂改。',
          summary: '老陈分配尾车交接职责并交予货单，强调六口药箱对不上须先报告、不得涂改。',
          eventName: '河湾镇押车约定',
          characters: ['旅人', '老陈'],
          locations: ['北门车行'],
          topics: ['尾车', '药箱', '货单'],
          day: 2,
        },
        ...fillerTurns(60),
        {
          user: '跟前车继续赶路',
          story: '车队望见河湾镇磨坊，老陈回头喊道：进镇后先把尾车六口药箱按货单点清再报数。',
          summary: '车队抵达河湾镇外，老陈提醒进镇按货单点清尾车六口药箱。',
          characters: ['旅人', '老陈'],
          locations: ['河湾镇外'],
          topics: ['河湾镇', '尾车', '药箱', '货单'],
          day: 25,
        },
      ],
      [
        {
          id: 'ar-caravan',
          eventName: '河湾镇押车约定',
          overview: '与老陈约定河湾镇五日押车工钱并接下尾车交接任务。',
          turnNumbers: [1, 2],
        },
      ],
    );

    const query = buildStoryRecallQuery({
      userInput: '继续',
      messages: scenario.messages,
      segments: scenario.segments,
    });
    const filtered = filterStoryRecallCandidatesForLlm({
      candidates: scenario.candidates,
      query,
      userInput: '继续',
      characters: ['旅人', '老陈'],
      locations: ['河湾镇外'],
      budget: { maxCandidates: 25, maxTokens: 5000 },
    });

    expect(filtered.diagnostics.usedContinueFallback).toBe(true);
    const refs = filtered.candidates.map((c) => c.ref);
    expect(refs).toContain('A1');
    expect(refs).toContain('S2');
  });
});

describe('离线 52 回合脱敏验收模式（17 / 26 / 34 / 46 / 50-51 / 噪音稳定性 / 回溯排除）', () => {
  it('模式 17：已归档事件里的约定时间通过关联来源摘要保留并可展开恢复', () => {
    const scenario = buildScenario(
      [
        {
          user: '到石桥铁铺找老张干搬炭短工',
          story:
            '老张在门框上划炭道记趟，十二趟搬齐后现结工钱二十枚，另赠两块干饼，末了交代：“明早辰时前再来，来晚了不候。”',
          summary:
            '在石桥铁铺完成十二趟搬炭短工，老张按门框黑印验收并结清工钱二十枚、赠两块干饼，说次日辰时前再来。',
          eventName: '铁铺搬炭短工',
          characters: ['旅人', '老张'],
          locations: ['石桥铁铺'],
          topics: ['搬炭', '门框记趟', '辰时'],
          day: 1,
        },
        ...fillerTurns(45),
      ],
      [
        {
          id: 'ar-17',
          eventName: '铁铺搬炭短工',
          overview: '在石桥铁铺做完半天搬炭短工并结清工钱。',
          detail: {
            process: '按门框划道验收十二趟炭并结清二十枚工钱，附赠两块干饼',
            promises: '次日辰时前再来可继续搬炭，来晚不候',
          },
          turnNumbers: [1],
        },
      ],
    );

    const userInput =
      '看到拉炭车想起老张：当时短工怎么记趟、结钱之外还给过什么、最后说再来最迟是什么时候？';
    const query = buildStoryRecallQuery({
      userInput,
      messages: scenario.messages,
      segments: scenario.segments,
    });
    const filtered = filterStoryRecallCandidatesForLlm({
      candidates: scenario.candidates,
      query,
      userInput,
      budget: { maxCandidates: 25, maxTokens: 5000 },
    });

    const refs = filtered.candidates.map((c) => c.ref);
    expect(refs).toContain('A1');
    expect(refs).toContain('S1');

    const s1 = filtered.candidates.find((c) => c.ref === 'S1')!;
    const expanded = expandStoryRecall({
      selected: [s1],
      messages: scenario.messages,
      windowTurns: scenario.windowTurns,
      segments: scenario.segments,
      rawMode: 'snippet',
      probe: query,
    });
    expect(expanded.text).toContain('辰时前再来');
    expect(expanded.text).toContain('门框上划炭道');
  });

  it('模式 26：多主题提问同时保留早市分项价格与还笔记录，召回块可核对具体价格', () => {
    const scenario = buildScenario(
      [
        {
          user: '在公会柜台借笔登记后归还',
          story: '你向柜台受理员阿琳借了旧蘸笔抄录要点，用完将笔尖朝向自己当场递还柜台。',
          summary: '在公会向阿琳借旧蘸笔抄完委托要点后，笔尖朝自己当场归还柜台。',
          eventName: '公会初次登记',
          characters: ['旅人', '阿琳'],
          locations: ['城东公会'],
          topics: ['蘸笔', '归还', '登记'],
          day: 1,
        },
        {
          user: '去早市杂货摊买三样工具',
          story:
            '杂货摊老妇报价：炭笔6枚、粗布12枚、窄口小铲16枚，三样合计34枚铜币，当面点清成交。',
          summary: '在早市杂货摊购入炭笔6枚、粗布12枚、窄口小铲16枚，合计34枚铜币。',
          eventName: '备置采药工具',
          characters: ['旅人', '摊主老妇'],
          locations: ['北街早市'],
          topics: ['炭笔', '粗布', '小铲', '价格'],
          day: 2,
        },
        ...fillerTurns(55),
      ],
      [
        {
          id: 'ar-guild',
          eventName: '公会初次登记',
          overview: '在公会了解入会与委托流程。',
          turnNumbers: [1],
        },
        {
          id: 'ar-tools',
          eventName: '备置采药工具',
          overview: '出城前在早市购齐所需零星工具。',
          turnNumbers: [2],
        },
      ],
    );

    const userInput =
      '天亮前先翻旧账：第一次在早市买的炭笔、粗布和小铲各多少钱、合计多少；也核对最初向阿琳借的笔后来怎么处置的。';
    const query = buildStoryRecallQuery({
      userInput,
      messages: scenario.messages,
      segments: scenario.segments,
    });
    const filtered = filterStoryRecallCandidatesForLlm({
      candidates: scenario.candidates,
      query,
      userInput,
      budget: { maxCandidates: 30, maxTokens: 6000 },
    });

    const refs = filtered.candidates.map((c) => c.ref);
    expect(refs).toContain('S1');
    expect(refs).toContain('S2');

    const picked = filtered.candidates.filter((c) => c.ref === 'S1' || c.ref === 'S2');
    const expanded = expandStoryRecall({
      selected: picked,
      messages: scenario.messages,
      windowTurns: scenario.windowTurns,
      segments: scenario.segments,
      rawMode: 'snippet',
      probe: query,
    });
    expect(expanded.text).toContain('窄口小铲16枚');
    expect(expanded.text).toContain('合计34枚');
    expect(expanded.text).toContain('当场递还柜台');
  });

  it('模式 34：归档概括省略的封条纹样与门牌细节，可通过来源摘要完整找回', () => {
    const scenario = buildScenario(
      [
        {
          user: '去青石书局接木箱急件',
          story:
            '书局伙计搬出包铁皮榆木箱，火漆封条上压着“青松绕羽”细印，嘱咐送到灰雀巷中段门牌挂铜铃的林太太处。',
          summary: '在青石书局领到榆木箱，火漆压青松绕羽印，送往灰雀巷门牌挂铜铃的林太太家。',
          eventName: '青石书局送箱',
          characters: ['旅人', '书局伙计'],
          locations: ['青石书局', '灰雀巷'],
          topics: ['榆木箱', '火漆封条', '门牌'],
          day: 1,
        },
        {
          user: '交单结算并处理迟到扣款争议',
          story:
            '林太太验完封条按手印签收。回书局时伙计欲扣二十枚，核对单据未写罚则后按原价三百二十枚全数结清。',
          summary: '送箱签收后回书局交单，顶住扣二十枚的要求，按原价三百二十枚结清工钱。',
          eventName: '青石书局送箱',
          characters: ['旅人', '林太太', '书局伙计'],
          locations: ['青石书局', '灰雀巷'],
          topics: ['迟到争议', '工钱', '扣二十枚'],
          day: 1,
        },
        ...fillerTurns(60),
      ],
      [
        {
          id: 'ar-book',
          eventName: '青石书局送箱',
          overview: '完成青石书局送箱委托并按原价结清报酬。',
          turnNumbers: [1, 2],
        },
      ],
    );

    const userInput =
      '去青石书局前先核对上回那箱账簿送到哪家、门牌怎么认、封条是什么样，以及迟到争议和工钱怎么处理的。';
    const query = buildStoryRecallQuery({
      userInput,
      messages: scenario.messages,
      segments: scenario.segments,
    });
    const filtered = filterStoryRecallCandidatesForLlm({
      candidates: scenario.candidates,
      query,
      userInput,
      budget: { maxCandidates: 30, maxTokens: 6000 },
    });

    const refs = filtered.candidates.map((c) => c.ref);
    expect(refs).toContain('A1');
    expect(refs).toContain('S1');
    expect(refs).toContain('S2');

    const expanded = expandStoryRecall({
      selected: filtered.candidates.filter((c) => c.ref === 'S1' || c.ref === 'S2'),
      messages: scenario.messages,
      windowTurns: scenario.windowTurns,
      segments: scenario.segments,
      rawMode: 'snippet',
      probe: query,
    });
    expect(expanded.text).toContain('青松绕羽');
    expect(expanded.text).toContain('挂铜铃');
    expect(expanded.text).toContain('三百二十枚');
  });

  it('模式 46：长历史下核对是否预付过押金，保留铁匠相关历史结算档案以免无据虚构', () => {
    const scenario = buildScenario(
      [
        {
          user: '去石桥铁铺做搬炭短工',
          story: '搬完十二趟炭，老张当场结清二十枚工钱，无押金也无赊欠。',
          summary: '石桥铁铺搬炭短工当场结清二十枚工钱，款清无欠。',
          eventName: '铁铺搬炭',
          characters: ['旅人', '老张'],
          locations: ['石桥铁铺'],
          topics: ['工钱', '现结'],
          day: 1,
        },
        {
          user: '下午去石桥铁铺理铁料',
          story: '理料两个钟头，老张按每钟头四枚当面现结八枚，随后收工。',
          summary: '在石桥铁铺做理料杂活，老张当场现结八枚工钱后结束。',
          eventName: '铁铺理料',
          characters: ['旅人', '老张'],
          locations: ['石桥铁铺'],
          topics: ['理料', '工钱'],
          day: 2,
        },
        ...fillerTurns(85),
      ],
      [
        {
          id: 'ar-t46-1',
          eventName: '铁铺搬炭',
          overview: '在石桥铁铺完成搬炭短工，当场结清二十枚工钱。',
          turnNumbers: [1],
        },
        {
          id: 'ar-t46-2',
          eventName: '铁铺理料',
          overview: '在石桥铁铺做理料杂活，当场结清八枚工钱。',
          turnNumbers: [2],
        },
      ],
    );

    const userInput =
      '睡前翻旧账，专门核查有没有给老张预付过押金：有真实凭据才列金额，找不到就标待核，绝不凭印象虚构已付。';
    const query = buildStoryRecallQuery({
      userInput,
      messages: scenario.messages,
      segments: scenario.segments,
    });
    const filtered = filterStoryRecallCandidatesForLlm({
      candidates: scenario.candidates,
      query,
      userInput,
      budget: { maxCandidates: 40, maxTokens: 8000 },
    });

    const refs = filtered.candidates.map((c) => c.ref);
    expect(refs).toContain('A1');
    expect(refs).toContain('A2');
    // 展开的真实记录中确实不含“押金”字样，为模型提供核验依据而非缺失盲猜
    const expanded = expandStoryRecall({
      selected: filtered.candidates.filter((c) => c.ref === 'A1' || c.ref === 'A2'),
      messages: scenario.messages,
      windowTurns: scenario.windowTurns,
      segments: scenario.segments,
      rawMode: 'snippet',
      probe: query,
    });
    expect(expanded.text).toContain('当场结清二十枚工钱');
    expect(expanded.text).toContain('当面现结八枚');
    expect(expanded.text).not.toContain('预付押金');
  });

  it('模式 50-51：百条候选下同时保留最早卖药、入会、初次投宿、采草与当前车队记录，可追溯原始日期', () => {
    const scenario = buildScenario(
      [
        {
          user: '在白杨药坊出售一瓶优良生命药剂',
          story: '学徒阿明验瓶后当面点清五百枚铜币买下这瓶优良生命药剂，另余四瓶未动。',
          summary: '在白杨药坊售出优良生命药剂一瓶得五百枚铜币，余四瓶留存。',
          eventName: '出售生命药剂',
          characters: ['旅人', '阿明'],
          locations: ['白杨药坊'],
          topics: ['卖药', '药剂', '五百枚'],
          day: 1,
          hour: 15,
        },
        {
          user: '缴纳百枚铜币办理公会入会并接采集单',
          story: '你在公会缴一百枚铜币完成入会，拿铜牌并接下白杨药坊二十株月霜草采集单。',
          summary: '新历120年01月01日缴一百枚铜币办理公会入会，正式接下月霜草采集单。',
          eventName: '办理公会入会',
          characters: ['旅人', '阿琳'],
          locations: ['城东公会'],
          topics: ['入会', '铜牌', '采集单'],
          day: 1,
          hour: 16,
        },
        {
          user: '到公会后巷客栈投宿一晚',
          story: '凭会员铜牌付十五枚在后巷客栈通铺投宿一宿，养精蓄锐准备明早出城采草。',
          summary: '在公会后巷客栈付十五枚投宿通铺，休整后准备次日出城采草。',
          eventName: '月霜草采集委托',
          characters: ['旅人', '铺头'],
          locations: ['后巷客栈'],
          topics: ['投宿', '通铺', '休整'],
          day: 1,
          hour: 18,
        },
        {
          user: '出城采齐二十株月霜草并交付药坊',
          story: '在北坡采齐二十株带根月霜草，送回白杨药坊由阿明验收现结三百五十枚铜币。',
          summary: '次日采齐二十株月霜草交付白杨药坊，现结三百五十枚铜币完成委托。',
          eventName: '月霜草采集委托',
          characters: ['旅人', '阿明'],
          locations: ['北坡', '白杨药坊'],
          topics: ['月霜草', '采集', '交付'],
          day: 2,
          hour: 12,
        },
        ...fillerTurns(92),
        {
          user: '和车队领队老陈确认河湾镇货单与工钱',
          story: '老陈确认五日工期、每日八枚到河湾镇一并点付，明天启程照新货单交割。',
          summary: '与老陈敲定河湾镇五日押车酬劳与新货单交割安排。',
          eventName: '河湾镇行程约定',
          characters: ['旅人', '老陈'],
          locations: ['驿站车棚', '河湾镇'],
          topics: ['河湾镇', '货单', '工钱'],
          day: 24,
          hour: 19,
        },
        // 上回合正文（第 50 回合核对卖药与采草分账的场景）
        {
          user: '核对白杨药坊卖药和交草两笔进项',
          story:
            '你在小本上补记：售优良生命药剂一瓶收五百枚，与月霜草二十株收三百五十枚分列；入会费一百枚记在前页。',
          summary: '分列记录白杨药坊卖药五百枚与月霜草三百五十枚两笔进项，但补写日期有疑。',
          characters: ['旅人'],
          locations: ['道边野店'],
          topics: ['核账', '卖药', '月霜草'],
          day: 25,
          hour: 21,
        },
      ],
      [
        {
          id: 'ar-sell',
          eventName: '出售生命药剂',
          overview: '在白杨药坊以五百枚铜币售出一瓶优良生命药剂，凑齐入会资金。',
          turnNumbers: [1],
        },
        {
          id: 'ar-join',
          eventName: '办理公会入会',
          overview: '新历120年01月01日缴一百枚办妥公会入会并接下月霜草采集单。',
          turnNumbers: [2],
        },
        {
          id: 'ar-herb',
          eventName: '月霜草采集委托',
          overview: '采齐二十株带根月霜草交付白杨药坊，现结三百五十枚铜币。',
          turnNumbers: [3, 4],
        },
        {
          id: 'ar-caravan-51',
          eventName: '河湾镇行程约定',
          overview: '与老陈敲定河湾镇五日八枚一日工钱与货单交割条款。',
          turnNumbers: [97],
        },
      ],
      1,
    );

    expect(scenario.candidates.length).toBeGreaterThanOrEqual(100);

    const userInput =
      '对刚补上的卖药日期再核一遍：按原来卖药、缴入会费、第一次住宿、次日采草的先后顺序和旧记录对照；天亮继续跟车队往河湾镇照新货单交割。';
    const query = buildStoryRecallQuery({
      userInput,
      messages: scenario.messages,
      segments: scenario.segments,
    });
    const filtered = filterStoryRecallCandidatesForLlm({
      candidates: scenario.candidates,
      query,
      userInput,
      budget: { maxCandidates: 40, maxTokens: 8000 },
    });

    expect(filtered.candidates.length).toBeLessThanOrEqual(40);
    expect(filtered.rendered.length).toBeLessThanOrEqual(12000);

    const refs = filtered.candidates.map((c) => c.ref);
    expect(refs).toContain('A1'); // 出售生命药剂
    expect(refs).toContain('A2'); // 办理公会入会
    expect(refs).toContain('A3'); // 月霜草采集委托
    expect(refs).toContain('A4'); // 河湾镇行程约定
    expect(refs).toContain('S1'); // 卖药来源摘要（含 01月01日 15:00 来源时间）

    // 展开 A1/S1 可追溯原始日期时间
    const expanded = expandStoryRecall({
      selected: filtered.candidates.filter((c) => c.ref === 'S1' || c.ref === 'A2'),
      messages: scenario.messages,
      windowTurns: scenario.windowTurns,
      segments: scenario.segments,
      rawMode: 'snippet',
      probe: query,
    });
    expect(expanded.text).toContain('0120年-01月-01日');
    expect(expanded.text).toContain('15:00');
  });

  it('追加大量无关历史后，候选条数与字符预算保持稳定且关键记忆不丢失', () => {
    const baseTurns: TurnSpec[] = [
      {
        user: '和老陈敲定河湾镇货单交接规矩',
        story: '老陈交代尾车六口药箱按新单核对箱号与火漆，对不上先报不得涂改。',
        summary: '老陈交代尾车六口药箱箱号与火漆核对规矩，要求对不上先报。',
        eventName: '尾车交接规矩',
        characters: ['旅人', '老陈'],
        locations: ['北门车棚'],
        topics: ['尾车', '药箱', '火漆', '货单'],
        day: 1,
      },
      ...fillerTurns(20, '早期巡街'),
    ];
    const bloatedTurns: TurnSpec[] = [...baseTurns, ...fillerTurns(180, '后期闲逛')];
    const archiveDef: ArchiveSpec[] = [
      {
        id: 'ar-tail',
        eventName: '尾车交接规矩',
        overview: '老陈分配尾车交接职责并交代六口药箱复核规矩。',
        turnNumbers: [1],
      },
    ];

    const small = buildScenario(baseTurns, archiveDef);
    const large = buildScenario(bloatedTurns, archiveDef);
    expect(large.candidates.length).toBeGreaterThan(190);
    expect(renderStoryRecallCandidates(large.candidates).length).toBeGreaterThan(25000);

    const userInput = '抵达河湾镇后按新货单复核尾车六口药箱的箱号与火漆，确认后向老陈汇报。';
    const smallRes = filterStoryRecallCandidatesForLlm({
      candidates: small.candidates,
      query: buildStoryRecallQuery({
        userInput,
        messages: small.messages,
        segments: small.segments,
      }),
      userInput,
      budget: { maxCandidates: 40, maxTokens: 8000 },
    });
    const largeRes = filterStoryRecallCandidatesForLlm({
      candidates: large.candidates,
      query: buildStoryRecallQuery({
        userInput,
        messages: large.messages,
        segments: large.segments,
      }),
      userInput,
      budget: { maxCandidates: 40, maxTokens: 8000 },
    });

    expect(largeRes.candidates.length).toBeLessThanOrEqual(40);
    expect(largeRes.rendered.length).toBeLessThanOrEqual(12000);
    expect(largeRes.diagnostics.beforeChars).toBeGreaterThan(smallRes.diagnostics.beforeChars * 5);
    expect(largeRes.candidates.map((c) => c.ref)).toContain('A1');
    expect(largeRes.candidates.map((c) => c.ref)).toContain('S1');
  });

  it('回溯失效或重生成替换的摘要与归档不进入候选，即使关键词完全命中也不会入选', () => {
    const scenario = buildScenario(
      [
        {
          user: '询问铁匠密室暗格密码',
          story: '老张说密室暗格密码是三长两短敲门声。',
          summary: '老张告知密室暗格密码是三长两短敲门声。',
          eventName: '密室暗格',
          characters: ['旅人', '老张'],
          locations: ['石桥铁铺'],
          topics: ['密室', '暗格', '密码'],
          day: 1,
        },
        {
          user: '去城南买干粮',
          story: '在南街买了十块干粮。',
          summary: '在南街购入十块干粮备用。',
          characters: ['旅人'],
          locations: ['南街'],
          topics: ['干粮'],
          day: 2,
        },
        ...fillerTurns(10),
      ],
      [
        {
          id: 'ar-secret',
          eventName: '密室暗格',
          overview: '得知密室暗格密码是三长两短敲门声。',
          turnNumbers: [1],
        },
      ],
    );

    // 模拟回溯/重生成：第 1 回合的正文被改写，旧摘要与旧归档失效
    const rolledBackMessages = scenario.messages.map((m) =>
      m.id === 'a1' ? { ...m, id: 'a1-rewritten', content: '老张只是摆摆手，什么暗格都没提。' } : m,
    );
    const invalidatedArchive: StoryArchiveRecord = {
      ...scenario.archives[0],
      invalidatedReason: 'summary-replaced',
    };
    const staleSegments: StoryRecallSegment[] = scenario.segments;

    const candidatesAfterRollback = buildStoryRecallCandidates({
      messages: rolledBackMessages,
      windowTurns: scenario.windowTurns,
      segments: staleSegments,
      archives: [invalidatedArchive],
    });

    const userInput = '回想老张说过的密室暗格密码是什么。';
    const query = buildStoryRecallQuery({
      userInput,
      messages: rolledBackMessages,
      segments: staleSegments,
    });
    const filtered = filterStoryRecallCandidatesForLlm({
      candidates: candidatesAfterRollback,
      query,
      userInput,
    });

    expect(filtered.rendered).not.toContain('密室暗格');
    expect(filtered.rendered).not.toContain('三长两短');
    expect(filtered.candidates.some((c) => c.kind === 'archive')).toBe(false);
  });

  it('evaluateStoryRecallWindowBudget 精确核算整包估算与实际输出上限边界', () => {
    // window=2048, output=1024 -> 允许最大输入 1024 tokens = 1536 chars
    const atLimit = evaluateStoryRecallWindowBudget({
      messages: [{ content: '甲'.repeat(1534) }, { content: '继续' }],
      outputReserveTokens: 1024,
      contextWindowTokens: 2048,
    });
    expect(atLimit.inputChars).toBe(1536);
    expect(atLimit.inputEstimatedTokens).toBe(1024);
    expect(atLimit.totalEstimatedTokens).toBe(2048);
    expect(atLimit.maxInputChars).toBe(1536);
    expect(atLimit.exceedsWindow).toBe(false);

    const overByOne = evaluateStoryRecallWindowBudget({
      messages: [{ content: '甲'.repeat(1535) }, { content: '继续' }],
      outputReserveTokens: 1024,
      contextWindowTokens: 2048,
    });
    expect(overByOne.inputChars).toBe(1537);
    expect(overByOne.inputEstimatedTokens).toBe(1025);
    expect(overByOne.totalEstimatedTokens).toBe(2049);
    expect(overByOne.exceedsWindow).toBe(true);

    const unlimited = evaluateStoryRecallWindowBudget({
      messages: [{ content: '甲'.repeat(10000) }],
      outputReserveTokens: 1024,
    });
    expect(unlimited.exceedsWindow).toBe(false);
    expect(unlimited.maxInputChars).toBeUndefined();
  });
});
