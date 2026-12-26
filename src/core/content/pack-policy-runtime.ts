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
  isProtectedPackBeautifierRuleId,
  isProtectedPackBookId,
  isProtectedPackEntryUid,
  isProtectedPackPresetId,
} from './pack-runtime';
import { uidPartition } from './worldbook-uid';
import { isBuiltinPresetId, PLACEHOLDER_STORY_PRESET_ID } from '../prompts/preset-resolution';
import type {
  ChatPreset,
  CreatePreset,
  FixedLoreSnapshot,
  SaveSlot,
  WorldBook,
} from '../types/types';
import type { BackgroundTemplate, CatalogItem } from './start-catalog-mechanics';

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

/** 受保护内容包已安装时（含便携版非严格模式），对调试导出与引擎日志中的受保护原文做脱敏与清理 */
export function shouldRedactProtectedDebugExports(): boolean {
  return isProtectedContentInstalled();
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

/** 引擎核心内置 + 官方占位美化规则保留 ID */
const OFFICIAL_RESERVED_BEAUTIFIER_RULE_IDS: ReadonlySet<string> = new Set([
  'builtin-dialogue-card',
  'builtin-kill-proliferation',
  ...Object.keys(rawManifest.byBeautifierRule ?? {}),
]);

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

/** 判断美化规则 ID 是否属于引擎内置、官方占位或当前/受保护内容包内置规则 */
export function isReservedOfficialBeautifierRuleId(id: string): boolean {
  const normalized = typeof id === 'string' ? id.trim() : '';
  if (!normalized) return false;
  if (
    OFFICIAL_RESERVED_BEAUTIFIER_RULE_IDS.has(normalized) ||
    normalized.startsWith('builtin-') ||
    normalized.startsWith('builtin:') ||
    isProtectedPackBeautifierRuleId(normalized)
  ) {
    return true;
  }
  const pack = getActivePackPayload();
  return Boolean(pack?.beautifierRules?.rules?.some((rule) => rule.id === normalized));
}

/** 判断书 ID 是否为创意工坊安装书保留前缀（`workshop:`） */
export function isWorkshopBookId(id: unknown): boolean {
  return typeof id === 'string' && id.trim().startsWith('workshop:');
}

/** 判断世界书记录是否归属创意工坊 */
export function isWorkshopWorldBookRow(book: unknown): boolean {
  if (!book || typeof book !== 'object') return false;
  const obj = book as { id?: unknown; partition?: unknown };
  return obj.partition === 'creative_workshop' || isWorkshopBookId(obj.id);
}

/** 判断条目 UID 是否属于创意工坊命名空间（`workshop.<projectId>:` / `workshop:`） */
export function isWorkshopEntryUid(uid: unknown): boolean {
  return typeof uid === 'string' && (uid.startsWith('workshop.') || uid.startsWith('workshop:'));
}

/** 判断美化规则 ID 是否为创意工坊安装规则保留前缀（`workshop-rule:`） */
export function isWorkshopBeautifierRuleId(id: unknown): boolean {
  return typeof id === 'string' && id.trim().startsWith('workshop-rule:');
}

/** 判断 UID 是否带有官方内容包（`fated:`）或内置占位（`placeholder:`）命名空间前缀 */
export function isOfficialWorldBookEntryUid(uid: unknown): boolean {
  return typeof uid === 'string' && (uid.startsWith('fated:') || uid.startsWith('placeholder:'));
}

function collectRawEntries(entriesField: unknown): unknown[] {
  if (Array.isArray(entriesField)) return entriesField;
  if (entriesField && typeof entriesField === 'object') {
    return Object.values(entriesField as Record<string, unknown>);
  }
  return [];
}

function hasOfficialEntryIdentity(entry: unknown): boolean {
  if (!entry || typeof entry !== 'object') return false;
  const obj = entry as {
    uid?: unknown;
    sourceUid?: unknown;
    extra?: { workshop?: { sourceUid?: unknown } };
  };
  return (
    isOfficialWorldBookEntryUid(obj.uid) ||
    isOfficialWorldBookEntryUid(obj.sourceUid) ||
    isOfficialWorldBookEntryUid(obj.extra?.workshop?.sourceUid)
  );
}

function hasWorkshopEntryIdentity(entry: unknown): boolean {
  if (!entry || typeof entry !== 'object') return false;
  const obj = entry as {
    uid?: unknown;
    sourceUid?: unknown;
    extra?: { workshop?: { sourceUid?: unknown } };
  };
  return (
    isWorkshopEntryUid(obj.uid) ||
    isWorkshopEntryUid(obj.sourceUid) ||
    isWorkshopEntryUid(obj.extra?.workshop?.sourceUid)
  );
}

/** 检查世界书对象、工坊载荷或原始导入 JSON 中是否夹带官方保留 UID（含 `sourceUid` 洗白路径） */
export function hasOfficialWorldBookUid(rawBook: unknown): boolean {
  if (!rawBook || typeof rawBook !== 'object') return false;
  if (Array.isArray(rawBook)) {
    return rawBook.some(hasOfficialEntryIdentity);
  }
  const obj = rawBook as Record<string, unknown>;
  for (const field of [
    'entries',
    'worldbookEntries',
    'worldbook_entries',
    'worldbookEntriesPreview',
  ]) {
    if (collectRawEntries(obj[field]).some(hasOfficialEntryIdentity)) return true;
  }
  return false;
}

/** 检查世界书对象或原始导入 JSON 中是否夹带创意工坊保留条目 UID（`workshop.*:` / `workshop:`） */
export function hasWorkshopWorldBookUid(rawBook: unknown): boolean {
  if (!rawBook || typeof rawBook !== 'object') return false;
  if (Array.isArray(rawBook)) {
    return rawBook.some(hasWorkshopEntryIdentity);
  }
  const obj = rawBook as Record<string, unknown>;
  for (const field of [
    'entries',
    'worldbookEntries',
    'worldbook_entries',
    'worldbookEntriesPreview',
  ]) {
    if (collectRawEntries(obj[field]).some(hasWorkshopEntryIdentity)) return true;
  }
  return false;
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
  if (isWorkshopWorldBookRow(obj)) {
    return {
      ok: false,
      code: 'RESERVED_ID_REJECTED',
      reason: '自定义世界书区禁止导入创意工坊保留分区（creative_workshop）或 workshop: 书 ID',
    };
  }
  if (hasOfficialWorldBookUid(obj)) {
    return {
      ok: false,
      code: 'OFFICIAL_UID_REJECTED',
      reason: '自定义世界书区拒绝导入包含官方保留条目 UID（fated: / placeholder:）的内容',
    };
  }
  if (hasWorkshopWorldBookUid(obj)) {
    return {
      ok: false,
      code: 'OFFICIAL_UID_REJECTED',
      reason: '自定义世界书区拒绝导入包含创意工坊保留条目 UID（workshop.*:）的内容',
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

/**
 * 校验创意工坊公开投稿的世界书载荷文件：
 * 允许裸条目数组或世界书对象；拒绝加密信封、整包 ContentPack、`builtIn: true`、
 * 官方保留书 ID 以及任何带 `fated:` / `placeholder:` 前缀的条目（含 `sourceUid` 洗白）。
 */
export function validateWorkshopSubmissionPayload(raw: unknown): CustomBlockValidationResult {
  if (!raw || typeof raw !== 'object') {
    return {
      ok: false,
      code: 'INVALID_FORMAT',
      reason: '工坊世界书文件格式无效：期望 JSON 对象或条目数组',
    };
  }
  if (!Array.isArray(raw)) {
    if (isEncryptedEnvelopeCandidate(raw) || isWholeContentPackCandidate(raw)) {
      return {
        ok: false,
        code: 'OFFICIAL_PACK_REJECTED',
        reason: '创意工坊禁止上传官方内容包或加密信封文件',
      };
    }
    const obj = raw as Record<string, unknown>;
    if (obj.builtIn === true) {
      return {
        ok: false,
        code: 'BUILTIN_FLAG_REJECTED',
        reason: '创意工坊禁止上传带有官方内置标记（builtIn: true）的世界书',
      };
    }
    if (typeof obj.id === 'string' && isReservedOfficialBookId(obj.id.trim())) {
      return {
        ok: false,
        code: 'RESERVED_ID_REJECTED',
        reason: `世界书 ID「${obj.id.trim()}」为官方/内容包保留 ID，禁止上传到创意工坊`,
      };
    }
  }
  if (isWorkshopWorldBookRow(raw) || hasWorkshopWorldBookUid(raw)) {
    return {
      ok: false,
      code: 'RESERVED_ID_REJECTED',
      reason: '请勿将已安装的工坊世界书或条目作为原创内容投稿',
    };
  }
  if (hasOfficialWorldBookUid(raw)) {
    return {
      ok: false,
      code: 'OFFICIAL_UID_REJECTED',
      reason: '创意工坊禁止上传包含官方保留条目 UID（fated: / placeholder:）的内容',
    };
  }
  return { ok: true };
}

/**
 * 校验创意工坊公开投稿的正则/美化规则文件：
 * 拒绝加密信封、整包 ContentPack、`isBuiltin: true` 及官方/内置保留美化规则 ID。
 */
export function validateWorkshopSubmissionRegex(raw: unknown): CustomBlockValidationResult {
  if (!raw || typeof raw !== 'object') {
    return {
      ok: false,
      code: 'INVALID_FORMAT',
      reason: '工坊正则文件格式无效：期望 JSON 对象或规则数组',
    };
  }
  if (!Array.isArray(raw)) {
    if (isEncryptedEnvelopeCandidate(raw) || isWholeContentPackCandidate(raw)) {
      return {
        ok: false,
        code: 'OFFICIAL_PACK_REJECTED',
        reason: '创意工坊禁止上传官方内容包或加密信封文件',
      };
    }
  }
  const items: unknown[] = [];
  if (Array.isArray(raw)) {
    items.push(...raw);
  } else {
    const obj = raw as Record<string, unknown>;
    let foundList = false;
    for (const field of [
      'rules',
      'regexEntries',
      'regexEntriesPreview',
      'regexes',
      'regex_entries',
    ]) {
      if (obj[field] !== undefined) {
        foundList = true;
        items.push(...collectRawEntries(obj[field]));
      }
    }
    if (!foundList) items.push(obj);
  }
  for (const item of items) {
    if (!item || typeof item !== 'object') continue;
    const rule = item as Record<string, unknown>;
    if (rule.isBuiltin === true) {
      return {
        ok: false,
        code: 'BUILTIN_FLAG_REJECTED',
        reason: '创意工坊禁止上传带有官方内置标记（isBuiltin: true）的美化规则',
      };
    }
    if (typeof rule.id === 'string' && isReservedOfficialBeautifierRuleId(rule.id.trim())) {
      return {
        ok: false,
        code: 'RESERVED_ID_REJECTED',
        reason: `美化规则 ID「${rule.id.trim()}」为官方/内置保留 ID，禁止上传到创意工坊`,
      };
    }
    if (typeof rule.id === 'string' && isWorkshopBeautifierRuleId(rule.id.trim())) {
      return {
        ok: false,
        code: 'RESERVED_ID_REJECTED',
        reason: `美化规则 ID「${rule.id.trim()}」为创意工坊安装规则保留前缀，禁止二次上传`,
      };
    }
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

/** 判断 fixedLore 快照键是否源于官方、受保护内容包或受保护态创意工坊世界书 */
export function isProtectedFixedLoreKey(key: string): boolean {
  if (!key) return false;
  if (key.startsWith('fated:')) return true;
  if (key.startsWith('user:')) return false;
  if (isWorkshopEntryUid(key)) {
    return isStrictPackVerificationEnabled() || isProtectedContentInstalled();
  }
  if (isProtectedPackEntryUid(key)) return true;
  if (isProtectedContentInstalled()) {
    const partition = uidPartition(key);
    if (partition && !key.startsWith('placeholder:') && isProtectedPackBookId(partition)) {
      return true;
    }
  }
  return false;
}

const CUSTOM_BACKGROUND_NAME = '【自定义开局】';

/** 受保护态下将非玩家自制目录条目收窄为引用壳（剥离 description/effect/consume/tag/stats 原文） */
export function sanitizeProtectedCatalogItem(item: CatalogItem): CatalogItem {
  if (!item || typeof item !== 'object') return item;
  if (typeof item.id === 'string' && item.id.startsWith('custom_')) return item;
  const next: CatalogItem = {
    id: item.id,
    name: item.name,
    category: item.category,
    type: item.type,
    rarity: item.rarity,
    tag: [],
    effect: {},
    description: '',
    cost: item.cost,
    ...(item.quantity !== undefined ? { quantity: item.quantity } : {}),
  };
  return next;
}

/** 受保护态下剥离非自定义开局背景的 description 与 fullText 原文，仅保留引用 ID 与名称 */
export function sanitizeProtectedBackground(
  bg: BackgroundTemplate | null | undefined,
): BackgroundTemplate | null {
  if (!bg || typeof bg !== 'object') return null;
  if (
    bg.name === CUSTOM_BACKGROUND_NAME ||
    (typeof bg.id === 'string' && bg.id.startsWith('custom_'))
  )
    return bg;
  return {
    id: bg.id,
    name: bg.name,
    description: '',
    fullText: '',
    ...(bg.requiredRace !== undefined ? { requiredRace: bg.requiredRace } : {}),
    ...(bg.requiredIdentity !== undefined ? { requiredIdentity: bg.requiredIdentity } : {}),
    ...(bg.requiredLocation !== undefined ? { requiredLocation: bg.requiredLocation } : {}),
    ...(bg.requiredDestinyCore !== undefined
      ? { requiredDestinyCore: bg.requiredDestinyCore }
      : {}),
  };
}

/** 受保护态下清洗创角预设中的官方目录与背景原文（保留玩家自制 custom_* 条目与自定义开局） */
export function sanitizeCreatePresetData<T extends Partial<CreatePreset>>(data: T): T {
  if (!data || typeof data !== 'object') return data;
  const equipments = Array.isArray(data.equipments)
    ? data.equipments.map(sanitizeProtectedCatalogItem)
    : data.equipments;
  const items = Array.isArray(data.items)
    ? data.items.map(sanitizeProtectedCatalogItem)
    : data.items;
  const skills = Array.isArray(data.skills)
    ? data.skills.map(sanitizeProtectedCatalogItem)
    : data.skills;
  const background =
    data.background !== undefined ? sanitizeProtectedBackground(data.background) : data.background;
  const next = {
    ...data,
    ...(equipments !== undefined ? { equipments } : {}),
    ...(items !== undefined ? { items } : {}),
    ...(skills !== undefined ? { skills } : {}),
    ...(background !== undefined ? { background } : {}),
  } as T & { openingPromptDraftBase?: unknown };
  if ('openingPromptDraftBase' in next) {
    delete next.openingPromptDraftBase;
  }
  return next;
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
