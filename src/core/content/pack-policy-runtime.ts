/**
 * pack-policy-runtime.ts — 严格内容包校验与双块物理隔离策略（引擎侧纯 TS 真源，零 DOM / 零 Vite / 零 Vue）。
 *
 * 前端侧由 `src/ui/lib/pack-policy.ts` 在模块初始化与 `src/ui/main.ts` 启动时将构建期环境变量
 * （`VITE_STRICT_PACK_VERIFICATION` / `VITE_WEB_DEPLOY` / `VITE_OFFICIAL_PACK_SIGNING_PUBKEY`）
 * 推入本注入缝，引擎层（`database.ts` / `session-backup.ts` / `create-journey.ts` / `agent-templates.ts`）
 * 与前端层（`pack-crypto.ts` / `content-store.ts` / 世界书与预设管理）共享同一套判别规则。
 */

import placeholderHashesRaw from './placeholder-hashes.json';
import {
  getActivePackPayload,
  isProtectedContentInstalled,
  isProtectedPackBookId,
  isProtectedPackPresetId,
} from './pack-runtime';
import { isBuiltinPresetId, PLACEHOLDER_STORY_PRESET_ID } from '../prompts/preset-resolution';
import type { ChatPreset, FixedLoreSnapshot, SaveSlot, WorldBook } from '../types/types';

export interface PackPolicyConfig {
  /** 是否开启官方内容包严格强校验与明文禁导策略 */
  strictPackVerification: boolean;
  /** 官方服务端 ECDSA P-256 公钥（SPKI DER Base64）；配置后解密前强制验签 */
  officialPackSigningPublicKeyB64: string;
}

const DEFAULT_POLICY_CONFIG: Readonly<PackPolicyConfig> = {
  strictPackVerification: false,
  officialPackSigningPublicKeyB64: '',
};

let policyConfig: PackPolicyConfig = { ...DEFAULT_POLICY_CONFIG };

export function configurePackPolicy(patch: Partial<PackPolicyConfig>): void {
  policyConfig = {
    ...policyConfig,
    ...patch,
    ...(patch.officialPackSigningPublicKeyB64 !== undefined
      ? { officialPackSigningPublicKeyB64: patch.officialPackSigningPublicKeyB64.trim() }
      : {}),
  };
}

function resetPackPolicyRuntime(): void {
  policyConfig = { ...DEFAULT_POLICY_CONFIG };
}
void resetPackPolicyRuntime;

export function isStrictPackVerificationEnabled(): boolean {
  return policyConfig.strictPackVerification;
}

export function getOfficialPackSigningPublicKeyB64(): string {
  return policyConfig.officialPackSigningPublicKeyB64;
}

/** 严格模式 + 当前装有受保护内容包时，对调试导出与日志中的受保护原文做脱敏 */
export function shouldRedactProtectedDebugExports(): boolean {
  return policyConfig.strictPackVerification && isProtectedContentInstalled();
}

const rawManifest = placeholderHashesRaw as {
  byBook?: Record<string, string>;
  byPreset?: Record<string, string>;
  byBeautifierRule?: Record<string, string>;
};

/** 公开仓 16 本内置/官方世界书保留 ID */
const OFFICIAL_RESERVED_BOOK_IDS: ReadonlySet<string> = new Set(
  Object.keys(rawManifest.byBook ?? {}),
);

/** 官方与占位预设保留 ID */
const OFFICIAL_RESERVED_PRESET_IDS: ReadonlySet<string> = new Set([
  PLACEHOLDER_STORY_PRESET_ID,
  ...Object.keys(rawManifest.byPreset ?? {}),
]);

/** 官方占位美化规则保留 ID */
const OFFICIAL_RESERVED_BEAUTIFIER_RULE_IDS: ReadonlySet<string> = new Set(
  Object.keys(rawManifest.byBeautifierRule ?? {}),
);

/** 判断书 ID 是否属于官方保留或当前激活/受保护的内容包世界书 */
export function isReservedOfficialBookId(id: string): boolean {
  if (!id) return false;
  if (OFFICIAL_RESERVED_BOOK_IDS.has(id) || isProtectedPackBookId(id)) return true;
  const pack = getActivePackPayload();
  return Boolean(pack?.worldBooks?.some((book) => book.id === id));
}

/** 判断预设 ID 是否属于引擎内置、官方保留或当前激活/受保护的内容包预设 */
function isReservedOfficialPresetId(id: string): boolean {
  if (!id) return false;
  if (
    OFFICIAL_RESERVED_PRESET_IDS.has(id) ||
    isBuiltinPresetId(id) ||
    isProtectedPackPresetId(id)
  ) {
    return true;
  }
  const pack = getActivePackPayload();
  if (pack?.presets?.some((preset) => preset.id === id)) return true;
  const agents = pack?.agentDefaults?.agents ?? {};
  return Object.values(agents).some((entry) => entry?.presetId === id || entry?.preset?.id === id);
}

/** 判断美化规则 ID 是否属于官方占位或当前内容包内置规则 */
export function isReservedOfficialBeautifierRuleId(id: string): boolean {
  if (!id) return false;
  if (OFFICIAL_RESERVED_BEAUTIFIER_RULE_IDS.has(id)) return true;
  const pack = getActivePackPayload();
  return Boolean(pack?.beautifierRules?.rules?.some((rule) => rule.id === id));
}

/** 判断 UID 是否带有官方内容包（`fated:`）或内置占位（`placeholder:`）命名空间前缀 */
function isOfficialWorldBookEntryUid(uid: unknown): boolean {
  return typeof uid === 'string' && (uid.startsWith('fated:') || uid.startsWith('placeholder:'));
}

function collectRawEntries(entriesField: unknown): unknown[] {
  if (Array.isArray(entriesField)) return entriesField;
  if (entriesField && typeof entriesField === 'object') {
    return Object.values(entriesField as Record<string, unknown>);
  }
  return [];
}

/** 检查世界书对象或原始导入 JSON 中是否夹带官方保留 UID（`fated:` / `placeholder:`） */
export function hasOfficialWorldBookUid(rawBook: unknown): boolean {
  if (!rawBook || typeof rawBook !== 'object') return false;
  const entries = collectRawEntries((rawBook as { entries?: unknown }).entries);
  return entries.some(
    (entry) =>
      !!entry &&
      typeof entry === 'object' &&
      isOfficialWorldBookEntryUid((entry as { uid?: unknown }).uid),
  );
}

/**
 * 识别输入是否为官方加密内容包信封（或 `{ envelope, keyLease }` 下载包裹）候选。
 * 用于在 UI 文件导入入口区分「官方加密包信封」与「明文 ContentPack JSON」。
 */
export function extractEncryptedEnvelopeCandidate(raw: unknown): unknown | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  if (
    obj.envelope &&
    typeof obj.envelope === 'object' &&
    !Array.isArray(obj.envelope) &&
    ('ciphertextB64' in (obj.envelope as Record<string, unknown>) ||
      'boundUserId' in (obj.envelope as Record<string, unknown>))
  ) {
    return obj.envelope;
  }
  if (
    'ciphertextB64' in obj ||
    'wrappedDekB64' in obj ||
    'bodyNonceB64' in obj ||
    'wrapNonceB64' in obj ||
    'bodySignatureB64' in obj ||
    'ciphertextSha256' in obj
  ) {
    return obj;
  }
  return null;
}

export function isEncryptedEnvelopeCandidate(raw: unknown): boolean {
  return extractEncryptedEnvelopeCandidate(raw) !== null;
}

/** 识别输入是否疑似整包 ContentPack 明文 JSON（禁止混入玩家自定义单书/单预设导入区） */
function isWholeContentPackCandidate(raw: unknown): boolean {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false;
  if (isEncryptedEnvelopeCandidate(raw)) return false;
  const obj = raw as Record<string, unknown>;
  return (
    typeof obj.packId === 'string' ||
    typeof obj.packVersion === 'string' ||
    Array.isArray(obj.worldBooks) ||
    (!!obj.agentDefaults && typeof obj.agentDefaults === 'object') ||
    (!!obj.sectionHashes && typeof obj.sectionHashes === 'object')
  );
}

type CustomBlockValidationResult =
  | { ok: true }
  | {
      ok: false;
      code:
        | 'INVALID_FORMAT'
        | 'OFFICIAL_PACK_REJECTED'
        | 'BUILTIN_FLAG_REJECTED'
        | 'RESERVED_ID_REJECTED'
        | 'OFFICIAL_UID_REJECTED'
        | 'FACTORY_PRESET_REJECTED';
      reason: string;
    };

/**
 * 校验玩家自定义块的世界书导入：
 * 拒绝整包文件、加密信封、`builtIn: true`、官方保留书 ID 以及 `fated:` / `placeholder:` 官方条目 UID。
 */
export function validateCustomWorldBookImport(raw: unknown): CustomBlockValidationResult {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {
      ok: false,
      code: 'INVALID_FORMAT',
      reason: '自定义世界书格式无效：期望单个 JSON 对象',
    };
  }
  if (isEncryptedEnvelopeCandidate(raw) || isWholeContentPackCandidate(raw)) {
    return {
      ok: false,
      code: 'OFFICIAL_PACK_REJECTED',
      reason: '自定义世界书区仅支持导入玩家单本世界书，不能导入官方内容包整包文件',
    };
  }
  const obj = raw as Record<string, unknown>;
  if (obj.builtIn === true) {
    return {
      ok: false,
      code: 'BUILTIN_FLAG_REJECTED',
      reason: '自定义世界书区拒绝导入带有官方内置标记（builtIn: true）的世界书',
    };
  }
  if (typeof obj.id === 'string' && isReservedOfficialBookId(obj.id.trim())) {
    return {
      ok: false,
      code: 'RESERVED_ID_REJECTED',
      reason: `世界书 ID「${obj.id.trim()}」为官方/内容包保留 ID，不可写入自定义世界书区`,
    };
  }
  if (hasOfficialWorldBookUid(obj)) {
    return {
      ok: false,
      code: 'OFFICIAL_UID_REJECTED',
      reason: '自定义世界书区拒绝导入包含官方保留条目 UID（fated: / placeholder:）的内容',
    };
  }
  return { ok: true };
}

/**
 * 校验玩家自定义块的预设导入：
 * 拒绝整包文件、加密信封、带出厂指纹 `factorySeedHash` 的官方预设以及官方保留预设 ID。
 */
export function validateCustomPresetImport(raw: unknown): CustomBlockValidationResult {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {
      ok: false,
      code: 'INVALID_FORMAT',
      reason: '自定义预设格式无效：期望单个 JSON 对象',
    };
  }
  if (isEncryptedEnvelopeCandidate(raw) || isWholeContentPackCandidate(raw)) {
    return {
      ok: false,
      code: 'OFFICIAL_PACK_REJECTED',
      reason: '自定义预设区仅支持导入玩家单个预设，不能导入官方内容包整包文件',
    };
  }
  const obj = raw as Record<string, unknown>;
  if (typeof obj.factorySeedHash === 'string' && obj.factorySeedHash.trim().length > 0) {
    return {
      ok: false,
      code: 'FACTORY_PRESET_REJECTED',
      reason: '自定义预设区拒绝导入带有官方出厂指纹的受保护预设',
    };
  }
  if (typeof obj.id === 'string' && isReservedOfficialPresetId(obj.id.trim())) {
    return {
      ok: false,
      code: 'RESERVED_ID_REJECTED',
      reason: `预设 ID「${obj.id.trim()}」为官方/内容包保留 ID，不可写入自定义预设区`,
    };
  }
  return { ok: true };
}

/** 判断一条世界书记录是否属于官方/内置/受保护块（严格模式全库备份导入/导出时应隔离剔除） */
export function isOfficialOrProtectedWorldBookRow(book: WorldBook): boolean {
  if (!book || typeof book !== 'object') return false;
  if (
    book.partition === 'creative_workshop' &&
    typeof book.id === 'string' &&
    book.id.startsWith('workshop:')
  ) {
    return book.builtIn === true || hasOfficialWorldBookUid(book);
  }
  return (
    book.builtIn === true || isReservedOfficialBookId(book.id) || hasOfficialWorldBookUid(book)
  );
}

/** 判断一条预设记录是否属于官方/内置/受保护块（严格模式全库备份导入/导出时应隔离剔除） */
export function isOfficialOrProtectedPresetRow(preset: ChatPreset): boolean {
  if (!preset || typeof preset !== 'object') return false;
  return (
    isReservedOfficialPresetId(preset.id) ||
    (typeof preset.factorySeedHash === 'string' && preset.factorySeedHash.trim().length > 0)
  );
}

/** 判断 fixedLore 快照键是否源于官方或受保护内容包世界书 */
export function isProtectedFixedLoreKey(key: string): boolean {
  if (!key) return false;
  if (key.startsWith('fated:')) return true;
  if (isProtectedContentInstalled()) {
    const colon = key.indexOf(':');
    const prefix = colon >= 0 ? key.slice(0, colon) : '';
    if (prefix && isProtectedPackBookId(prefix)) return true;
  }
  return false;
}

/** 剥离 fixedLore 中属于官方/受保护内容包的明文条目，仅保留玩家自定义块条目 */
export function stripProtectedFixedLore(
  fixedLore: FixedLoreSnapshot | undefined,
): FixedLoreSnapshot | undefined {
  if (!fixedLore || typeof fixedLore !== 'object') return fixedLore;
  const keptEntries = Object.entries(fixedLore).filter(([key]) => !isProtectedFixedLoreKey(key));
  if (keptEntries.length === Object.keys(fixedLore).length) return fixedLore;
  if (keptEntries.length === 0) return undefined;
  return Object.fromEntries(keptEntries);
}

/** 返回剥离受保护 fixedLore 后的存档副本（不修改原对象） */
export function sanitizeSaveFixedLore(save: SaveSlot): SaveSlot {
  if (!save?.metadata?.fixedLore) return save;
  const cleaned = stripProtectedFixedLore(save.metadata.fixedLore);
  if (cleaned === save.metadata.fixedLore) return save;
  const nextMeta = { ...save.metadata };
  if (cleaned === undefined) delete nextMeta.fixedLore;
  else nextMeta.fixedLore = cleaned;
  return { ...save, metadata: nextMeta };
}
