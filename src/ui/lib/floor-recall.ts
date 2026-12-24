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

type Recall = {
  count: number;
  candidates: number;
  embedding?: EmbeddingApiSource;
  reranker?: RerankerApiSource;
};

export function recallSettings(): Recall {
  const settings = useSettingsStore().settings;
  const sources = useApiSourceStore();
  const count = settings.memoryRecallCount || 20;
  const candidates = Math.max(count, settings.memoryCandidateCount || 60);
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
  const { count, candidates, embedding, reranker } = settings;
  const query = input.trim().toLowerCase();
  const score = (m: MemoryRecord) => {
    const text = filterNsfwText(m.content).trim().toLowerCase();
    const direct = query && text && (text.includes(query) || query.includes(text));
    return (
      (direct ? 1 : 0) + m.keywords.filter((key) => key && query.includes(key.toLowerCase())).length
    );
  };
  const rank = (items: MemoryRecord[]) =>
    [...items].sort(
      (a, b) => score(b) - score(a) || b.importance - a.importance || b.createdAt - a.createdAt,
    );
  let found = rank(records);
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
