/**
 * story-archive-background.test.ts — CTX-03 数据库层持久性、去重、锁内复核、
 * 详情与向量原子替换（向量失败清旧向量并记录原因）及分批换窗规则回归。
 */
import { beforeEach, describe, expect, it } from 'vitest';
import {
  clearAllData,
  commitStoryArchiveRetry,
  commitStoryTurnMemory,
  getDatabase,
  getMessages,
  getStoryArchiveRetries,
  getStoryArchives,
  getStoryTurnSummaries,
  initializeDatabase,
  pruneOrphanStoryContextRecords,
  queueStoryArchiveRetries,
  recordStoryArchiveRetryFailure,
  saveMessages,
  saveSaveSlot,
  splitLegacyStoryArchiveRetries,
} from '../../../src/core/persistence/database';
import {
  collectCompleteStoryTurns,
  resolveActiveStoryArchives,
  resolveAppliedStoryArchives,
  storyWindowStart,
} from '../../../src/core/memory/memory-context';
import {
  buildStoryArchiveRetryRecords,
  type StoryArchiveRecordWithMeta,
} from '../../../src/core/memory/story-archive';
import {
  storySegmentFingerprint,
  storyTurnSource,
} from '../../../src/core/memory/story-memory-source';
import type {
  EmbeddingMetadata,
  SaveSlot,
  StoryArchiveRecord,
  StoryArchiveRetryRecord,
  StoryTurnSummaryRecord,
} from '../../../src/core/types/types';

function makeSave(id: string): SaveSlot {
  return {
    id,
    name: id,
    slot: 0,
    createdAt: 1,
    updatedAt: 1,
    activeSnapshotId: null,
    metadata: {
      characterName: '旅人',
      userName: '玩家',
      gameStartTime: '',
      totalTurns: 3,
      storyContextV2: { schema: 1, markedAt: 1 },
    },
  };
}

function makeTurnMessages(saveId: string, turnKey: string, turn: number, story: string) {
  return [
    {
      id: turnKey,
      role: 'user' as const,
      content: `行动${turn}`,
      timestamp: turn * 2,
      saveId,
      turn,
    },
    {
      id: `${turnKey}-a`,
      role: 'assistant' as const,
      content: story,
      timestamp: turn * 2 + 1,
      saveId,
      turn,
    },
  ];
}

function makeSegment(
  saveId: string,
  messages: ReturnType<typeof makeTurnMessages>,
  id: string,
  eventName: string,
  content: string,
  order = 0,
): StoryTurnSummaryRecord {
  const turn = collectCompleteStoryTurns(messages)[0];
  return {
    id,
    saveId,
    ...storyTurnSource(turn),
    order,
    eventName,
    content,
    createdAt: 10,
  };
}

function makeBriefArchive(
  id: string,
  saveId: string,
  turnMessages: ReturnType<typeof makeTurnMessages>,
  covered: StoryTurnSummaryRecord[],
  eventName: string,
  sequence = 0,
): StoryArchiveRecord {
  const turn = collectCompleteStoryTurns(turnMessages)[0];
  return {
    id,
    saveId,
    eventName,
    outcome: 'completed',
    evidence: turn.storyMessages[0].content,
    overview: `${eventName}概括`,
    detail: { cause: `${eventName}简要起因`, process: '', ending: '', promises: '', impact: '' },
    detailSource: 'summary',
    coveredSegmentIds: covered.map((s) => s.id),
    coveredSources: [
      ...new Map(
        covered.map((s) => [
          s.sourceTurnKey,
          {
            sourceTurnKey: s.sourceTurnKey,
            sourceMessageIds: s.sourceMessageIds,
            sourceFingerprint: s.sourceFingerprint,
          },
        ]),
      ).values(),
    ],
    coveredSegmentFingerprints: Object.fromEntries(
      covered.map((s) => [s.id, storySegmentFingerprint(s)]),
    ),
    ...storyTurnSource(turn),
    sequence,
    createdAt: 20 + sequence,
  };
}

const briefMeta: EmbeddingMetadata = {
  spaceId: 'emb:v1',
  model: 'emb-m',
  dimensions: 2,
  preprocessingVersion: 'fmt-v1',
  contentRevision: 'brief',
};

const refinedMeta: EmbeddingMetadata = {
  ...briefMeta,
  contentRevision: 'refined',
};

beforeEach(async () => {
  await clearAllData();
  await initializeDatabase();
  await saveSaveSlot(makeSave('s1'));
});

describe('CTX-03 persistence: atomic detail + vector replacement & strict lock validation', () => {
  it('原子替换详情与对应向量；向量失败时清除旧简要向量并持久化失败原因', async () => {
    const m1 = makeTurnMessages('s1', 'u1', 1, '铁匠答应铸造短剑，交货日期为三天后。');
    await saveMessages(m1);
    const seg1 = makeSegment('s1', m1, 'seg-1', '铸剑', '铁匠接单');
    const seg2 = makeSegment('s1', m1, 'seg-2', '寻药', '商贩交出干草', 1);
    const arc1: StoryArchiveRecord = {
      ...makeBriefArchive('arc-1', 's1', m1, [seg1], '铸剑', 0),
      embedding: [0.1, 0.2],
      embeddingMeta: briefMeta,
    };
    const arc2: StoryArchiveRecord = {
      ...makeBriefArchive('arc-2', 's1', m1, [seg2], '寻药', 1),
      embedding: [0.3, 0.4],
      embeddingMeta: briefMeta,
    };
    let n = 0;
    const retries = buildStoryArchiveRetryRecords({
      saveId: 's1',
      rawOutput: '{}',
      archives: [arc1, arc2],
      now: 20,
      makeId: () => `retry-${++n}`,
    });
    expect(await commitStoryTurnMemory('s1', 'u1', [seg1, seg2], [arc1, arc2], { retries })).toBe(
      true,
    );

    // 任务 1：详情 + 新向量原子替换
    const refined1: StoryArchiveRecordWithMeta = {
      ...arc1,
      detail: {
        cause: '铁匠受托',
        process: '',
        ending: '三天后交剑',
        promises: '三天交货',
        impact: '',
      },
      detailSource: 'source-text',
      embedding: [0.9, 0.8],
      embeddingMeta: refinedMeta,
    };
    expect(await commitStoryArchiveRetry('s1', 'retry-1', [refined1])).toBe(true);
    const stored1 = (await getStoryArchives('s1')).find(
      (a) => a.id === 'arc-1',
    ) as StoryArchiveRecordWithMeta;
    expect(stored1.detailSource).toBe('source-text');
    expect(stored1.detail.promises).toBe('三天交货');
    expect(stored1.embedding).toEqual([0.9, 0.8]);
    expect(stored1.embeddingMeta?.contentRevision).toBe('refined');
    expect(stored1.embeddingError).toBeUndefined();

    // 任务 2：详情成功但向量生成失败 → 必须清除旧向量 [0.3, 0.4] 并记录 embeddingError
    const refined2: StoryArchiveRecordWithMeta = {
      ...arc2,
      detail: { cause: '商贩交付', process: '', ending: '拿到干草', promises: '', impact: '' },
      detailSource: 'source-text',
      embedding: undefined,
      embeddingMeta: undefined,
      embeddingError: 'embedding timeout',
    };
    expect(await commitStoryArchiveRetry('s1', 'retry-2', [refined2])).toBe(true);
    const stored2 = (await getStoryArchives('s1')).find(
      (a) => a.id === 'arc-2',
    ) as StoryArchiveRecordWithMeta;
    expect(stored2.detailSource).toBe('source-text');
    expect(stored2.detail.ending).toBe('拿到干草');
    expect(stored2.embedding).toBeUndefined();
    expect(stored2.embeddingMeta).toBeUndefined();
    expect(stored2.embeddingError).toBe('embedding timeout');
    expect(await getStoryArchiveRetries('s1')).toEqual([]);
  });

  it('写回前锁内复核覆盖摘要指纹、同 ID 改写与归档失效状态；过期写回一律拒绝', async () => {
    const m1 = makeTurnMessages('s1', 'u1', 1, '约定明日午时汇合。');
    const m2 = makeTurnMessages('s1', 'u2', 2, '明日午时顺利汇合，委托完成。');
    await saveMessages([...m1, ...m2]);
    const seg1 = makeSegment('s1', m1, 'seg-1', '汇合', '约定汇合');
    const seg2 = makeSegment('s1', m2, 'seg-2', '汇合', '顺利汇合');
    await commitStoryTurnMemory('s1', 'u1', [seg1], []);
    const arc = makeBriefArchive('arc-join', 's1', m2, [seg1, seg2], '汇合');
    const retries = buildStoryArchiveRetryRecords({
      saveId: 's1',
      rawOutput: '{}',
      archives: [arc],
      now: 30,
      makeId: () => 'retry-join',
    });
    await commitStoryTurnMemory('s1', 'u2', [seg2], [arc], { retries });

    // 1) 同 ID 修改 u2 正文 → commitStoryArchiveRetry 在锁内复核来源指纹后拒绝
    await getDatabase().messages.update('u2-a', { content: '对方爽约，计划取消。' });
    const staleRefined: StoryArchiveRecord = {
      ...arc,
      detail: { cause: '旧', process: '', ending: '顺利汇合', promises: '', impact: '' },
      detailSource: 'source-text',
    };
    expect(await commitStoryArchiveRetry('s1', 'retry-join', [staleRefined])).toBe(false);
    expect((await getStoryArchives('s1'))[0].detailSource).toBe('summary');

    // 恢复 u2 正文后，如果回退删掉 u2 消息同样拒绝
    await getDatabase().messages.update('u2-a', { content: '明日午时顺利汇合，委托完成。' });
    await getDatabase().messages.bulkDelete(['u2', 'u2-a']);
    await pruneOrphanStoryContextRecords('s1');
    expect(await commitStoryArchiveRetry('s1', 'retry-join', [staleRefined])).toBe(false);
    expect(await getStoryArchives('s1')).toEqual([]);
  });

  it('支持失败原因持久化、旧多归档打包重试拆分与去重入队', async () => {
    const m1 = makeTurnMessages('s1', 'u1', 1, '一次完成两件小事。');
    await saveMessages(m1);
    const seg1 = makeSegment('s1', m1, 'seg-a', '事件甲', '完成甲', 0);
    const seg2 = makeSegment('s1', m1, 'seg-b', '事件乙', '完成乙', 1);
    const arc1 = makeBriefArchive('arc-a', 's1', m1, [seg1], '事件甲', 0);
    const arc2 = makeBriefArchive('arc-b', 's1', m1, [seg2], '事件乙', 1);
    await commitStoryTurnMemory('s1', 'u1', [seg1, seg2], [arc1, arc2]);

    // 写入一条旧版打包两归档的重试记录
    const legacyRow: StoryArchiveRetryRecord = {
      id: 'legacy-1',
      saveId: 's1',
      ...storyTurnSource(collectCompleteStoryTurns(m1)[0]),
      rawOutput: '{}',
      archives: [arc1, arc2],
      coveredSegmentIds: ['seg-a', 'seg-b'],
      coveredSources: arc1.coveredSources!,
      coveredSegmentFingerprints: {
        ...arc1.coveredSegmentFingerprints,
        ...arc2.coveredSegmentFingerprints,
      },
      createdAt: 100,
    };
    await getDatabase().storyArchiveRetries.put(legacyRow);

    expect(await splitLegacyStoryArchiveRetries('s1')).toBe(1);
    const splitRows = await getStoryArchiveRetries('s1');
    expect(splitRows).toHaveLength(2);
    expect(splitRows.every((r) => r.archives.length === 1)).toBe(true);

    // 重复入队同一归档不产生重复行
    const dupRetry = buildStoryArchiveRetryRecords({
      saveId: 's1',
      rawOutput: '{}',
      archives: [arc1],
      now: 200,
      makeId: () => 'dup-retry',
    });
    expect(await queueStoryArchiveRetries('s1', dupRetry)).toBe(true);
    expect(await getStoryArchiveRetries('s1')).toHaveLength(2);

    // 记录单条失败原因与重试次数
    expect(await recordStoryArchiveRetryFailure('s1', splitRows[0].id, 'HTTP 503', 500)).toBe(true);
    const afterFail = (await getStoryArchiveRetries('s1')).find((r) => r.id === splitRows[0].id);
    expect(afterFail?.lastError).toBe('HTTP 503');
    expect(afterFail?.attemptCount).toBe(1);
    expect(afterFail?.lastAttemptAt).toBe(500);
  });

  it('简要归档与后台细化后归档均严格保持分批换窗 K > 1 进入长期总览的规则', async () => {
    const m1 = makeTurnMessages('s1', 'u1', 1, '事件一完成。');
    const m2 = makeTurnMessages('s1', 'u2', 2, '继续赶路。');
    const m3 = makeTurnMessages('s1', 'u3', 3, '抵达旅店。');
    await saveMessages([...m1, ...m2]);
    const seg1 = makeSegment('s1', m1, 'seg-1', '事件一', '完成事件一');
    const brief = makeBriefArchive('arc-1', 's1', m1, [seg1], '事件一');
    const retries = buildStoryArchiveRetryRecords({
      saveId: 's1',
      rawOutput: '{}',
      archives: [brief],
      now: 10,
      makeId: () => 'retry-1',
    });
    await commitStoryTurnMemory('s1', 'u1', [seg1], [brief], { retries });

    // N = 1, K = 2，当前共 2 回合 → overflow = 1, windowStart = floor(1/2)*2 = 0 → u1 仍在窗口内，暂不进入第 2 区
    const msgs2 = await getMessages('s1');
    const turns2 = collectCompleteStoryTurns(msgs2);
    const active2 = resolveActiveStoryArchives(
      msgs2,
      await getStoryArchives('s1'),
      await getStoryTurnSummaries('s1'),
    );
    expect(active2).toHaveLength(1);
    expect(
      resolveAppliedStoryArchives(turns2, active2, storyWindowStart(turns2.length, 1, 2), 2),
    ).toEqual([]);

    // 后台细化完成后，仍遵守同一分批换窗规则（第 2 回合时依然未换窗）
    await commitStoryArchiveRetry('s1', 'retry-1', [
      { ...brief, detail: { ...brief.detail, ending: '原文详版' }, detailSource: 'source-text' },
    ]);
    const active2Refined = resolveActiveStoryArchives(
      msgs2,
      await getStoryArchives('s1'),
      await getStoryTurnSummaries('s1'),
    );
    expect(active2Refined[0].detailSource).toBe('source-text');
    expect(
      resolveAppliedStoryArchives(turns2, active2Refined, storyWindowStart(turns2.length, 1, 2), 2),
    ).toEqual([]);

    // 推进到第 3 回合 → overflow = 2, windowStart = 2 → u1 换出窗口，正式进入第 2 区长期总览
    await saveMessages(m3);
    const msgs3 = await getMessages('s1');
    const turns3 = collectCompleteStoryTurns(msgs3);
    const active3 = resolveActiveStoryArchives(
      msgs3,
      await getStoryArchives('s1'),
      await getStoryTurnSummaries('s1'),
    );
    const applied3 = resolveAppliedStoryArchives(
      turns3,
      active3,
      storyWindowStart(turns3.length, 1, 2),
      2,
    );
    expect(applied3.map((a) => a.id)).toEqual(['arc-1']);
  });
});
