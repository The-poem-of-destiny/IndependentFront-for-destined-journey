import { detach } from './db-write';
import { getDatabase } from '@engine/persistence/database';
import type { ApiEndpoint } from '@engine/types/types';
import type {
  ApiProtocol,
  ApiSourceKind,
  ApiTransportMode,
  HeaderOverrides,
  JsonObject,
  LlmDefaultParameters,
} from '@engine/types/types-api';
import {
  coerceTransportMode,
  defaultApiTimeoutMs,
  parseApiSource,
} from '@engine/api/source-config';

type AppDatabase = ReturnType<typeof getDatabase>;

export const API_KEYS_MIGRATED_FLAG = 'apiKeysMigratedAt';

export interface StoredApiEntry {
  id: string;
  name: string;
  baseUrl: string;
  apiKey: string;
  maskedKey: string;
  model: string;
  models: string[];
  /**
   * 🔴 加新类型时**这里与 `readEntries` 的收窄三元一起改**（设计 §11）。
   *    只改一处的症状是「图像 API 存了、重开变成 chat」—— 收窄那一行会把不认识的
   *    值一律翻成 `'chat'`，而它跑在每次启动的读取路径上。
   */
  apiType: 'chat' | 'embedding' | 'reranker' | 'image';
  kind?: ApiSourceKind;
  protocol?: ApiProtocol;
  timeoutMs?: number;
  bodyOverrides?: JsonObject;
  bodyOmitPaths?: string[];
  headerOverrides?: HeaderOverrides;
  defaultParameters?: LlmDefaultParameters;
  revision?: number;
  anthropicVersion?: string;
  anthropicBeta?: string[];
  /** 🆕 2026-08-22 Delta 会话（T4）：上下文窗口 token 上限（非密钥字段，跟着映射走） */
  contextWindowTokens?: number;
  transportMode?: ApiTransportMode;
}

export type ApiKeyMigrationOutcome =
  | { status: 'already-migrated'; entries: StoredApiEntry[] }
  | { status: 'migrated'; entries: StoredApiEntry[]; keyCount: number }
  | {
      status: 'failed';
      stage: 'read' | 'write' | 'verify' | 'scrub';
      message: string;
      entries: StoredApiEntry[];
      legacyKeysRetained: boolean;
    };

export interface ApiKeyMigrationDeps {
  settings: Record<string, unknown>;
  /** Writes the redacted settings snapshot. Returning false means localStorage was not changed. */
  persistSettings: () => boolean;
  db?: AppDatabase;
}

export function maskApiKey(key: string): string {
  if (!key || key.length < 8) return key ? `${key.slice(0, 3)}***` : '';
  return `${key.slice(0, 3)}***${key.slice(-4)}`;
}

/**
 * 未知/缺失的 `apiType` 一律落 `'chat'` —— 老档里根本没有这个字段。
 *
 * 单独一个函数是因为它有**两个**收窄点（localStorage 读入与 Dexie 行回填），
 * 而此前那两处是各写一遍的三元表达式：加 `'image'` 时漏改一处，症状就是
 * 「图像 API 存了、重开变成 chat」（设计 §11 的原话）。
 */
function normalizeApiType(raw: unknown): StoredApiEntry['apiType'] {
  return raw === 'embedding' || raw === 'reranker' || raw === 'image' ? raw : 'chat';
}

function readEntries(settings: Record<string, unknown>): StoredApiEntry[] {
  const raw = settings.apiPool;
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((entry): entry is Record<string, unknown> =>
      Boolean(entry && typeof entry === 'object'),
    )
    .map((entry) => {
      const apiKey = typeof entry.apiKey === 'string' ? entry.apiKey : '';
      const timeout = entry.timeoutMs ?? entry.timeout;
      const options: Partial<StoredApiEntry> = {};
      if (typeof timeout === 'number' && Number.isSafeInteger(timeout) && timeout > 0)
        options.timeoutMs = timeout;
      if (
        typeof entry.revision === 'number' &&
        Number.isSafeInteger(entry.revision) &&
        entry.revision > 0
      )
        options.revision = entry.revision;
      // 旧投影可能没有 kind / protocol；只有显式提供多源配置时才套用新版校验。
      const apiType = normalizeApiType(entry.apiType ?? entry.kind);
      if (
        apiType !== 'image' &&
        (entry.protocol ||
          entry.kind ||
          entry.bodyOverrides ||
          entry.bodyOmitPaths ||
          entry.headerOverrides ||
          entry.defaultParameters ||
          entry.anthropicBeta ||
          entry.anthropicVersion)
      ) {
        const kind = entry.kind ?? (apiType === 'chat' ? 'llm' : apiType);
        const source = parseApiSource({
          ...entry,
          kind,
          protocol:
            entry.protocol ??
            (kind === 'embedding'
              ? 'openai-embeddings'
              : kind === 'reranker'
                ? 'openai-rerank'
                : 'openai-chat'),
          defaultModel: entry.model,
          timeoutMs: options.timeoutMs,
          revision: options.revision,
          transportMode: coerceTransportMode(entry.transportMode),
        });
        options.kind = source.kind;
        if (entry.protocol !== undefined) options.protocol = source.protocol;
        if (entry.bodyOverrides !== undefined) options.bodyOverrides = source.bodyOverrides;
        if (entry.bodyOmitPaths !== undefined) options.bodyOmitPaths = source.bodyOmitPaths;
        if (entry.headerOverrides !== undefined) options.headerOverrides = source.headerOverrides;
        if (source.kind === 'llm') {
          if (entry.defaultParameters !== undefined)
            options.defaultParameters = source.defaultParameters;
          if (entry.anthropicBeta !== undefined) options.anthropicBeta = source.anthropicBeta;
          if (entry.anthropicVersion !== undefined)
            options.anthropicVersion = source.anthropicVersion;
        }
      }
      return {
        ...options,
        id: typeof entry.id === 'string' ? entry.id : '',
        name: typeof entry.name === 'string' ? entry.name : '',
        baseUrl: typeof entry.baseUrl === 'string' ? entry.baseUrl : '',
        apiKey,
        maskedKey:
          typeof entry.maskedKey === 'string' && entry.maskedKey
            ? entry.maskedKey
            : maskApiKey(apiKey),
        model: typeof entry.model === 'string' ? entry.model : '',
        models: Array.isArray(entry.models)
          ? entry.models.filter((model): model is string => typeof model === 'string')
          : [],
        apiType,
        // 🆕 2026-08-22：contextWindowTokens 只认正整数，其余一律 undefined（不做主动预算判断）
        contextWindowTokens:
          typeof entry.contextWindowTokens === 'number' &&
          Number.isSafeInteger(entry.contextWindowTokens) &&
          entry.contextWindowTokens > 0
            ? entry.contextWindowTokens
            : undefined,
        transportMode: coerceTransportMode(entry.transportMode),
      };
    });
}

export function apiEntryToEndpoint(entry: StoredApiEntry): ApiEndpoint {
  const defaultKind = entry.apiType === 'chat' ? 'llm' : entry.apiType;
  const kind = entry.kind ?? (defaultKind === 'image' ? undefined : defaultKind);
  const defaultProtocol =
    kind === 'embedding'
      ? 'openai-embeddings'
      : kind === 'reranker'
        ? 'openai-rerank'
        : 'openai-chat';
  const timeoutMs = entry.timeoutMs ?? defaultApiTimeoutMs(kind ?? defaultKind);
  return {
    id: entry.id,
    name: entry.name,
    provider: entry.apiType,
    baseUrl: entry.baseUrl,
    apiKey: entry.apiKey,
    defaultModel: entry.model,
    models: [...entry.models],
    timeout: timeoutMs,
    timeoutMs,
    kind,
    protocol: entry.protocol ?? (kind ? defaultProtocol : undefined),
    bodyOverrides: entry.bodyOverrides ? detach(entry.bodyOverrides) : {},
    bodyOmitPaths: entry.bodyOmitPaths ? [...entry.bodyOmitPaths] : [],
    ...(entry.headerOverrides ? { headerOverrides: detach(entry.headerOverrides) } : {}),
    ...(entry.defaultParameters ? { defaultParameters: detach(entry.defaultParameters) } : {}),
    revision: entry.revision ?? 1,
    ...(entry.anthropicVersion !== undefined ? { anthropicVersion: entry.anthropicVersion } : {}),
    ...(entry.anthropicBeta ? { anthropicBeta: [...entry.anthropicBeta] } : {}),
    contextWindowTokens: entry.contextWindowTokens,
    transportMode: coerceTransportMode(entry.transportMode),
  };
}

export function apiEndpointToEntry(endpoint: ApiEndpoint, local?: StoredApiEntry): StoredApiEntry {
  const apiKey = endpoint.apiKey || local?.apiKey || '';
  const kind = endpoint.kind ?? local?.kind;
  const protocol = endpoint.protocol ?? local?.protocol;
  const timeoutMs = endpoint.timeoutMs ?? endpoint.timeout ?? local?.timeoutMs;
  const bodyOverrides = endpoint.bodyOverrides ?? local?.bodyOverrides;
  const bodyOmitPaths = endpoint.bodyOmitPaths ?? local?.bodyOmitPaths;
  const headerOverrides = endpoint.headerOverrides ?? local?.headerOverrides;
  const defaultParameters = endpoint.defaultParameters ?? local?.defaultParameters;
  const revision = endpoint.revision ?? local?.revision;
  const anthropicVersion = endpoint.anthropicVersion ?? local?.anthropicVersion;
  const anthropicBeta = endpoint.anthropicBeta ?? local?.anthropicBeta;
  const apiType =
    local?.apiType ??
    (kind === 'llm'
      ? 'chat'
      : kind === 'embedding' || kind === 'reranker'
        ? kind
        : normalizeApiType(endpoint.provider));
  return {
    id: endpoint.id,
    name: local?.name ?? endpoint.name,
    baseUrl: local?.baseUrl ?? endpoint.baseUrl,
    apiKey,
    maskedKey: maskApiKey(apiKey),
    model: local?.model ?? endpoint.defaultModel,
    models: local?.models?.length ? [...local.models] : [...(endpoint.models ?? [])],
    apiType,
    ...(kind !== undefined ? { kind } : {}),
    ...(protocol !== undefined ? { protocol } : {}),
    ...(timeoutMs !== undefined ? { timeoutMs } : {}),
    ...(bodyOverrides !== undefined ? { bodyOverrides: detach(bodyOverrides) } : {}),
    ...(bodyOmitPaths !== undefined ? { bodyOmitPaths: [...bodyOmitPaths] } : {}),
    ...(headerOverrides !== undefined ? { headerOverrides: detach(headerOverrides) } : {}),
    ...(defaultParameters !== undefined ? { defaultParameters: detach(defaultParameters) } : {}),
    ...(revision !== undefined ? { revision } : {}),
    ...(anthropicVersion !== undefined ? { anthropicVersion } : {}),
    ...(anthropicBeta !== undefined ? { anthropicBeta: [...anthropicBeta] } : {}),
    contextWindowTokens: local?.contextWindowTokens ?? endpoint.contextWindowTokens,
    transportMode: coerceTransportMode(local?.transportMode ?? endpoint.transportMode),
  };
}

function mergeEntries(rows: ApiEndpoint[], localEntries: StoredApiEntry[]): StoredApiEntry[] {
  const localById = new Map(localEntries.map((entry) => [entry.id, entry]));
  const merged = rows.map((row) => apiEndpointToEntry(row, localById.get(row.id)));
  const rowIds = new Set(rows.map((row) => row.id));
  for (const entry of localEntries) {
    if (!rowIds.has(entry.id)) merged.push(entry);
  }
  return merged;
}

/**
 * Moves legacy `settings.apiPool[*].apiKey` values into Dexie. The source is scrubbed only after
 * the transaction has been read back and verified. Any failure leaves the legacy localStorage
 * string untouched so it remains the recoverable copy on the next startup.
 */
export async function migrateApiKeysToDexie(
  deps: ApiKeyMigrationDeps,
): Promise<ApiKeyMigrationOutcome> {
  let localEntries: StoredApiEntry[];
  try {
    localEntries = readEntries(deps.settings);
  } catch (error) {
    return {
      status: 'failed',
      stage: 'read',
      message: String(error),
      entries: [],
      legacyKeysRetained:
        Array.isArray(deps.settings.apiPool) &&
        deps.settings.apiPool.some((entry) => Boolean(entry?.apiKey)),
    };
  }
  const legacyKeysRetained = localEntries.some((entry) => Boolean(entry.apiKey));
  const ids = localEntries.map((entry) => entry.id);
  if (ids.some((id) => !id) || new Set(ids).size !== ids.length) {
    return {
      status: 'failed',
      stage: 'read',
      message: 'API endpoint IDs are missing or duplicated',
      entries: localEntries,
      legacyKeysRetained,
    };
  }

  let db: AppDatabase;
  let existingRows: ApiEndpoint[];
  try {
    db = deps.db ?? getDatabase();
    existingRows = await db.apiEndpoints.toArray();
  } catch (error) {
    return {
      status: 'failed',
      stage: 'read',
      message: String(error),
      entries: localEntries,
      legacyKeysRetained,
    };
  }

  // A flag is not enough if a previous localStorage write restored a key-bearing snapshot.
  if (deps.settings[API_KEYS_MIGRATED_FLAG] && !legacyKeysRetained) {
    return { status: 'already-migrated', entries: mergeEntries(existingRows, localEntries) };
  }

  const existingById = new Map(existingRows.map((row) => [row.id, row]));
  const rows = localEntries.map((entry) => {
    const existing = existingById.get(entry.id);
    return apiEntryToEndpoint({
      ...(existing ? apiEndpointToEntry(existing) : {}),
      ...entry,
      transportMode: entry.transportMode ?? existing?.transportMode,
      contextWindowTokens: entry.contextWindowTokens ?? existing?.contextWindowTokens,
      apiKey: entry.apiKey || existing?.apiKey || '',
    });
  });

  try {
    await db.transaction('rw', db.apiEndpoints, async () => {
      if (rows.length > 0) await db.apiEndpoints.bulkPut(rows);
    });
  } catch (error) {
    return {
      status: 'failed',
      stage: 'write',
      message: String(error),
      entries: localEntries,
      legacyKeysRetained,
    };
  }

  let allRows: ApiEndpoint[];
  try {
    const readBack = await db.apiEndpoints.bulkGet(rows.map((row) => row.id));
    for (let index = 0; index < rows.length; index += 1) {
      const expected = rows[index];
      const actual = readBack[index];
      if (!actual || actual.id !== expected.id || actual.apiKey !== expected.apiKey) {
        throw new Error(`API endpoint verification failed: ${expected.id}`);
      }
    }
    allRows = await db.apiEndpoints.toArray();
  } catch (error) {
    return {
      status: 'failed',
      stage: 'verify',
      message: String(error),
      entries: localEntries,
      legacyKeysRetained,
    };
  }

  const previousFlag = deps.settings[API_KEYS_MIGRATED_FLAG];
  deps.settings[API_KEYS_MIGRATED_FLAG] = Date.now();
  if (!deps.persistSettings()) {
    if (previousFlag === undefined) delete deps.settings[API_KEYS_MIGRATED_FLAG];
    else deps.settings[API_KEYS_MIGRATED_FLAG] = previousFlag;
    return {
      status: 'failed',
      stage: 'scrub',
      message: 'Unable to replace the legacy localStorage snapshot',
      entries: mergeEntries(allRows, localEntries),
      legacyKeysRetained,
    };
  }

  return {
    status: 'migrated',
    entries: mergeEntries(allRows, localEntries),
    keyCount: rows.filter((row) => Boolean(row.apiKey)).length,
  };
}
