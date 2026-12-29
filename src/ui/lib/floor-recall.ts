import type { MemoryRecord } from '@engine/types/types';
import type { EmbeddingApiSource, RerankerApiSource } from '@engine/types/types-api';
import { applyRerank, requestRerank } from '@engine/api/reranker';
import {
  buildEmbeddingText,
  computeEmbeddingWithMeta,
  recallByEmbedding,
} from '@engine/memory/memory-store';
import { filterNsfwText } from '@engine/content/nsfw-filter';
import { useSettingsStore } from '../stores/settings-store';
import { useApiSourceStore } from '../stores/api-source-store';
import { recallLimits } from './memory-limits';

type Recall = {
  count: number;
  candidates: number;
  embedding?: EmbeddingApiSource;
  reranker?: RerankerApiSource;
};

export function recallSettings(): Recall {
  const settings = useSettingsStore().settings;
  const sources = useApiSourceStore();
  const { count, candidates } = recallLimits(
    settings.memoryRecallCount,
    settings.memoryCandidateCount,
  );
  if (settings.memoryRecallMode !== 'embedding') return { count, candidates };
  const embedding = sources.embeddingSources?.find((s) => s.id === settings.embeddingSourceId);
  return {
    count,
    candidates,
    embedding,
    reranker: embedding
      ? sources.rerankerSources?.find((s) => s.id === settings.rerankerSourceId)
      : undefined,
  };
}

/** 只对玩家明确选择的向量源写入。服务临时离线时正文仍能保存和按关键词召回。 */
export async function indexFloorMemory(entry: MemoryRecord, signal: AbortSignal) {
  const { embedding } = recallSettings();
  if (!embedding) return entry;
  const text = buildEmbeddingText(entry.keywords, entry.content);
  try {
    const vector = await computeEmbeddingWithMeta(
      filterNsfwText(text),
      embedding,
      undefined,
      signal,
    );
    return { ...entry, embedding: vector.embedding, embeddingMeta: vector.meta };
  } catch {
    signal.throwIfAborted();
    return entry;
  }
}

export const memoryLine = (m: MemoryRecord) =>
  filterNsfwText(buildEmbeddingText(m.keywords, m.content));

export async function recallFloorMemories(
  records: MemoryRecord[],
  input: string,
  settings: Recall,
  signal: AbortSignal,
) {
  if (!records.length) return [];
  const { embedding, reranker } = settings;
  const { count, candidates } = recallLimits(settings.count, settings.candidates);
  const query = input.trim().toLowerCase();
  const score = (m: MemoryRecord) => {
    if (!query) return 0;
    const text = filterNsfwText(m.content).trim().toLowerCase();
    let hits = text && (text.includes(query) || query.includes(text)) ? 1 : 0;
    for (const key of m.keywords) {
      if (key && query.includes(key.toLowerCase())) hits++;
    }
    return hits;
  };
  // 分数仅在本次排序内有效，避免比较器反复过滤正文或跨次复用旧设置。
  const rank = (items: MemoryRecord[]) => {
    if (items.length < 2) return items;
    return items
      .map((item) => ({ item, score: score(item) }))
      .sort(
        (a, b) =>
          b.score - a.score ||
          b.item.importance - a.item.importance ||
          b.item.createdAt - a.item.createdAt,
      )
      .map(({ item }) => item);
  };
  let found: MemoryRecord[];
  if (embedding && records.some((m) => m.embedding?.length)) {
    const entries = records.map((item) => ({
      item,
      embedding: item.embedding,
      embeddingMeta: item.embeddingMeta,
    }));
    const result = await recallByEmbedding(
      entries,
      input,
      reranker ? candidates : count,
      embedding,
      rank,
      signal,
    );
    signal.throwIfAborted();
    found = result.map((r) => r.item);
  } else {
    found = rank(records);
  }
  if (reranker && found.length > count) {
    try {
      const pool = found.slice(0, candidates);
      const result = await requestRerank(reranker, input, pool.map(memoryLine), count, signal);
      found = applyRerank(pool, result, count);
    } catch {
      signal.throwIfAborted();
    }
  }
  return found.slice(0, count);
}
