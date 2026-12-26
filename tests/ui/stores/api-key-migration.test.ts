import { describe, expect, it, vi } from 'vitest';
import {
  API_KEYS_MIGRATED_FLAG,
  apiEndpointToEntry,
  apiEntryToEndpoint,
  migrateApiKeysToDexie,
  type StoredApiEntry,
} from '../../../src/ui/stores/api-key-migration';
import type { ApiEndpoint } from '@engine/types/types';

function entry(apiKey = 'sk-legacy-only-copy'): StoredApiEntry {
  return {
    id: 'ep-1',
    name: 'Primary',
    baseUrl: 'https://api.example.test',
    apiKey,
    maskedKey: 'sk-***copy',
    model: 'model-1',
    models: ['model-1'],
    apiType: 'chat',
  };
}

function fakeDb(options: { failWrite?: boolean } = {}) {
  const rows = new Map<string, ApiEndpoint>();
  const table = {
    toArray: async () => [...rows.values()],
    bulkPut: async (incoming: ApiEndpoint[]) => {
      if (options.failWrite) throw new Error('IndexedDB write failed');
      for (const row of incoming) rows.set(row.id, structuredClone(row));
    },
    bulkGet: async (ids: string[]) => ids.map((id) => rows.get(id)),
  };
  return {
    rows,
    db: {
      apiEndpoints: table,
      transaction: async (_mode: string, _table: unknown, callback: () => Promise<void>) =>
        callback(),
    } as any,
  };
}

describe('API key migration', () => {
  it('落库失败时不调用 scrub，旧密钥仍是唯一且完整的副本', async () => {
    const settings: Record<string, unknown> = { apiPool: [entry()] };
    const persistSettings = vi.fn(() => true);
    const { db } = fakeDb({ failWrite: true });

    const outcome = await migrateApiKeysToDexie({ settings, persistSettings, db });

    expect(outcome).toMatchObject({
      status: 'failed',
      stage: 'write',
      legacyKeysRetained: true,
    });
    expect(persistSettings).not.toHaveBeenCalled();
    expect((settings.apiPool as StoredApiEntry[])[0].apiKey).toBe('sk-legacy-only-copy');
    expect(settings[API_KEYS_MIGRATED_FLAG]).toBeUndefined();
  });

  it('localStorage scrub 失败时保留旧副本且不留下完成标志', async () => {
    const settings: Record<string, unknown> = { apiPool: [entry()] };
    const { db, rows } = fakeDb();

    const outcome = await migrateApiKeysToDexie({
      settings,
      persistSettings: () => false,
      db,
    });

    expect(outcome).toMatchObject({
      status: 'failed',
      stage: 'scrub',
      legacyKeysRetained: true,
    });
    expect(rows.get('ep-1')?.apiKey).toBe('sk-legacy-only-copy');
    expect((settings.apiPool as StoredApiEntry[])[0].apiKey).toBe('sk-legacy-only-copy');
    expect(settings[API_KEYS_MIGRATED_FLAG]).toBeUndefined();
  });

  it('已迁移启动从 Dexie 水合密钥而不依赖 localStorage', async () => {
    const settings: Record<string, unknown> = {
      [API_KEYS_MIGRATED_FLAG]: 1,
      apiPool: [entry('')],
    };
    const { db, rows } = fakeDb();
    rows.set('ep-1', {
      id: 'ep-1',
      name: 'Primary',
      provider: 'chat',
      baseUrl: 'https://api.example.test',
      apiKey: 'sk-from-indexeddb',
      defaultModel: 'model-1',
      models: ['model-1'],
      timeout: 60000,
    });

    const outcome = await migrateApiKeysToDexie({
      settings,
      persistSettings: vi.fn(() => true),
      db,
    });

    expect(outcome.status).toBe('already-migrated');
    expect(outcome.entries[0].apiKey).toBe('sk-from-indexeddb');
  });
});

describe('contextWindowTokens —— ApiEntry/ApiEndpoint 映射保留（T4）', () => {
  it('apiEntryToEndpoint 保留正整数 contextWindowTokens', () => {
    const endpoint = apiEntryToEndpoint({ ...entry(), contextWindowTokens: 128000 });
    expect(endpoint.contextWindowTokens).toBe(128000);
  });

  it('apiEntryToEndpoint 缺省 contextWindowTokens → undefined（不做预算判断）', () => {
    const endpoint = apiEntryToEndpoint(entry());
    expect(endpoint.contextWindowTokens).toBeUndefined();
  });

  it('apiEndpointToEntry 反向映射保留 endpoint.contextWindowTokens', () => {
    const stored = apiEndpointToEntry({
      id: 'ep-1',
      name: 'Primary',
      provider: 'chat',
      baseUrl: 'https://api.example.test',
      apiKey: 'sk-x',
      defaultModel: 'model-1',
      models: ['model-1'],
      timeout: 60000,
      contextWindowTokens: 8192,
    });
    expect(stored.contextWindowTokens).toBe(8192);
  });

  it('migrate 落库时把 contextWindowTokens 一起写进 Dexie（非密钥字段跟着走）', async () => {
    const settings: Record<string, unknown> = {
      apiPool: [{ ...entry(), contextWindowTokens: 64000 }],
    };
    const { db, rows } = fakeDb();

    const outcome = await migrateApiKeysToDexie({
      settings,
      persistSettings: vi.fn(() => true),
      db,
    });

    expect(outcome.status).toBe('migrated');
    expect(rows.get('ep-1')?.contextWindowTokens).toBe(64000);
  });

  it('首次迁移和密钥重试均保留多源设置，未配置超时时采用主线默认值', async () => {
    const { db, rows } = fakeDb();
    const options = {
      kind: 'llm',
      protocol: 'anthropic-messages',
      timeoutMs: 90_000,
      revision: 5,
      bodyOverrides: { metadata: { tier: 'pro' } },
      bodyOmitPaths: ['/top_p'],
      headerOverrides: { 'x-custom': '1' },
      defaultParameters: { temperature: 0.5 },
      anthropicBeta: ['test'],
      anthropicVersion: '2023-06-01',
    };
    const settings = {
      apiPool: [
        { ...entry(), ...options },
        { ...entry(), id: 'legacy', timeout: 70000 },
        { ...entry(), id: 'default' },
      ],
    };
    const outcome = await migrateApiKeysToDexie({ settings, db, persistSettings: () => true });
    expect(outcome.status).toBe('migrated');
    expect(rows.get('ep-1')).toMatchObject({ ...options, timeout: 90_000 });
    expect(rows.get('legacy')?.timeoutMs).toBe(70_000);
    expect(rows.get('default')?.timeoutMs).toBe(600_000);
    await migrateApiKeysToDexie({
      settings: { apiPool: [entry('replacement')] },
      db,
      persistSettings: () => true,
    });
    expect(rows.get('ep-1')).toMatchObject({ ...options, apiKey: 'replacement' });
  });

  it('apiEndpointToEntry 与 apiEntryToEndpoint 完整保留 10 项多源字段', () => {
    const endpoint: ApiEndpoint = {
      id: 'claude-1',
      name: 'Claude Primary',
      provider: 'llm',
      kind: 'llm',
      protocol: 'anthropic-messages',
      baseUrl: 'https://api.anthropic.example/v1',
      apiKey: 'sk-ant-123',
      defaultModel: 'claude-sonnet-4-5',
      models: ['claude-sonnet-4-5'],
      timeout: 90_000,
      timeoutMs: 90_000,
      bodyOverrides: { metadata: { tier: 'pro' } },
      bodyOmitPaths: ['/top_p'],
      headerOverrides: { 'x-custom': '1' },
      defaultParameters: { temperature: 0.7, maxTokens: 4096 },
      revision: 5,
      anthropicVersion: '2023-06-01',
      anthropicBeta: ['prompt-caching-2024-07-31'],
      contextWindowTokens: 200_000,
      transportMode: 'direct',
    };
    const projected = apiEndpointToEntry(endpoint);
    expect(projected).toMatchObject({
      apiType: 'chat',
      kind: 'llm',
      protocol: 'anthropic-messages',
      timeoutMs: 90_000,
      bodyOverrides: { metadata: { tier: 'pro' } },
      bodyOmitPaths: ['/top_p'],
      headerOverrides: { 'x-custom': '1' },
      defaultParameters: { temperature: 0.7, maxTokens: 4096 },
      revision: 5,
      anthropicVersion: '2023-06-01',
      anthropicBeta: ['prompt-caching-2024-07-31'],
      contextWindowTokens: 200_000,
      transportMode: 'direct',
    });
    const roundTripped = apiEntryToEndpoint(projected);
    expect(roundTripped).toMatchObject({
      kind: 'llm',
      protocol: 'anthropic-messages',
      timeoutMs: 90_000,
      bodyOverrides: { metadata: { tier: 'pro' } },
      bodyOmitPaths: ['/top_p'],
      headerOverrides: { 'x-custom': '1' },
      defaultParameters: { temperature: 0.7, maxTokens: 4096 },
      revision: 5,
      anthropicVersion: '2023-06-01',
      anthropicBeta: ['prompt-caching-2024-07-31'],
    });
  });
});
