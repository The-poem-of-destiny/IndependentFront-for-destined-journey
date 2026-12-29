import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MemoryRecord } from '@engine/types/types';
import type { EmbeddingApiSource } from '@engine/types/types-api';
import * as filters from '@engine/content/nsfw-filter';
import { setEngineSettingsProvider } from '@engine/runtime/engine-settings';
import { buildEmbeddingMetadata } from '@engine/memory/memory-store';
import { recallFloorMemories } from '@ui/lib/floor-recall';

vi.mock('@ui/stores/api-source-store', () => ({}));
vi.mock('@ui/stores/settings-store', () => ({}));

const signal = new AbortController().signal;
const embedding: EmbeddingApiSource = {
  id: 'demo',
  name: '检索',
  kind: 'embedding',
  protocol: 'openai-embeddings',
  apiKey: '',
  baseUrl: 'https://demo.example/v1',
  defaultModel: 'demo',
  models: ['demo'],
  timeoutMs: 1000,
  bodyOverrides: {},
  bodyOmitPaths: [],
  headerOverrides: {},
};

function record(id: number, extra: Partial<MemoryRecord> = {}): MemoryRecord {
  return {
    id: String(id),
    saveId: 's',
    content: '记录' + id,
    hiddenLine: '',
    keywords: [],
    timeRange: { start: '', end: '' },
    createdAt: id,
    realTimestamp: id,
    importance: 1,
    relatedCharacterIds: [],
    ...extra,
  };
}

afterEach(() => {
  vi.restoreAllMocks();
  setEngineSettingsProvider(undefined);
});

describe('楼层记忆排序', () => {
  it('同一次召回每条只评分一次，平分时按重要度、时间和原次序，保留输入顺序', async () => {
    const filter = vi.spyOn(filters, 'filterNsfwText');
    const records = Array.from({ length: 100 }, (_, i) =>
      record(i, { keywords: i % 2 ? ['abc'] : [], importance: i % 5, createdAt: i % 3 }),
    );
    const before = [...records];
    const result = await recallFloorMemories(records, ' ABC ', { count: 4, candidates: 8 }, signal);
    expect(result.map((m) => m.id)).toEqual(['29', '59', '89', '19']);
    expect(records).toEqual(before);
    expect(filter).toHaveBeenCalledTimes(records.length);
  });

  it('只用当前开关下可见的正文评分，跨调用不复用旧分数', async () => {
    const records = [record(1, { content: '<nsfw>Test</nsfw>' }), record(2)];
    const lookup = () => recallFloorMemories(records, 'test', { count: 1, candidates: 2 }, signal);
    expect(await lookup()).toEqual([records[1]]);
    setEngineSettingsProvider(() => ({ nsfwContent: true }));
    expect(await lookup()).toEqual([records[0]]);
  });

  it('兼容向量足够时不评分，需补位时只评剩余候选，查询失败仍对整组排序', async () => {
    const filter = vi.spyOn(filters, 'filterNsfwText');
    const response = () => Response.json({ data: [{ embedding: [1, 0] }] });
    vi.spyOn(globalThis, 'fetch')
      .mockRejectedValue(new Error('离线'))
      .mockResolvedValueOnce(response())
      .mockResolvedValueOnce(response());
    const vector = [1, 0];
    const records = [
      record(0, {
        embedding: vector,
        embeddingMeta: buildEmbeddingMetadata(vector, embedding, 'demo', '记录0'),
      }),
      record(1, { keywords: ['test'] }),
      record(2),
    ];
    const lookup = (count: number) =>
      recallFloorMemories(records, 'test', { count, candidates: 3, embedding }, signal);
    expect(await lookup(1)).toEqual([records[0]]);
    expect(filter).not.toHaveBeenCalled();
    expect(await lookup(2)).toEqual([records[0], records[1]]);
    expect(filter).toHaveBeenCalledTimes(2);
    filter.mockClear();
    expect(await lookup(2)).toEqual([records[1], records[2]]);
    expect(filter).toHaveBeenCalledTimes(3);
  });
});
