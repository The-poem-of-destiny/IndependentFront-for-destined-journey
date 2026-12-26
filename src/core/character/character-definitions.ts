import type { AssetMetaRecord, CharacterState, SaveSlot, WorldBook } from '../types/types';
import type { CharacterDefinition, CharacterPastEntry } from '../types/types-character';
import { ASSET_TYPES } from '../types/types';
import { getContentRegistry } from '../content/content-registry-runtime';
import {
  getActivePackPayload,
  isProtectedContentInstalled,
  isProtectedPackBookId,
} from '../content/pack-runtime';
import {
  isProtectedFixedLoreKey,
  isReservedOfficialBookId,
  isStrictPackVerificationEnabled,
  isWorkshopBookId,
  isWorkshopEntryUid,
} from '../content/pack-policy-runtime';
import { extractRemoteAssetDecls } from '../assets/remote-asset-catalogue';
import { isRecord, parseCharacterProfile, parseChronicleDraft } from './character-updates';
import { extractLoreAge, parseAgeHint } from './character-age';
import { applyNsfwMode, isNsfwFlagged, nsfwEnabled } from '../content/nsfw-filter';

/** Content boundary: bad definitions are diagnosed independently, never evaluated as scripts. */
export function readCharacterDefinitions(raw: unknown, card = false): CharacterDefinition[] {
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) {
    console.warn('[characters] 原生角色定义必须为数组');
    return [];
  }
  const definitions: CharacterDefinition[] = [];
  for (const row of raw) {
    const profile = isRecord(row) ? parseCharacterProfile(row.profile ?? {}) : null;
    if (
      !isRecord(row) ||
      typeof row.id !== 'string' ||
      !row.id ||
      typeof row.name !== 'string' ||
      !row.name.trim() ||
      !profile ||
      !Array.isArray(row.assets) ||
      !Array.isArray(row.past)
    ) {
      console.warn('[characters] 跳过无效的角色定义');
      continue;
    }
    const name = row.name.trim();
    if (definitions.some((d) => d.id === row.id || d.name === name)) {
      console.warn('[characters] 跳过重复的角色定义', row.id);
      continue;
    }
    const past = row.past.map(parseChronicleDraft);
    if (past.some((p) => !p || p.time.kind !== 'past')) {
      console.warn('[characters] 角色初始经历无效', row.id);
      continue;
    }
    const assets: CharacterDefinition['assets'] = [];
    for (const asset of row.assets) {
      if (
        !isRecord(asset) ||
        !(ASSET_TYPES as readonly unknown[]).includes(asset.type) ||
        (typeof asset.assetId !== 'string' && typeof asset.url !== 'string')
      ) {
        console.warn('[characters] 跳过无效素材关联', row.id);
        continue;
      }
      assets.push({
        type: asset.type as CharacterDefinition['assets'][number]['type'],
        ...(typeof asset.assetId === 'string' ? { assetId: asset.assetId } : {}),
        ...(typeof asset.url === 'string' && /^https?:\/\//i.test(asset.url)
          ? { url: asset.url }
          : {}),
        ...(typeof asset.variant === 'string' ? { variant: asset.variant } : {}),
      });
    }
    // 年龄线索写坏了只丢这一项（实例化时走兜底），不连累整份定义
    const ageHint = parseAgeHint(row, card);
    if (
      (row.age !== undefined && ageHint.age === undefined) ||
      (row.birthday !== undefined && !ageHint.birthday)
    )
      console.warn('[characters] 忽略无效的年龄/生日', row.id);
    definitions.push({
      id: row.id,
      name: row.name.trim(),
      profile,
      assets,
      past: past as CharacterPastEntry[],
      ...ageHint,
      ...(typeof row.lore === 'string' ? { lore: row.lore } : {}),
      ...(typeof row.loreEntry === 'string' && row.loreEntry.trim()
        ? { loreEntry: row.loreEntry.trim() }
        : {}),
      ...(row.nsfw === true ? { nsfw: true } : {}),
    });
  }
  return definitions;
}

/**
 * Read-only conversion of worldbook character entries into catalogue definitions.
 * The entry itself stays model-facing (linked via `loreEntry`); unrecognized/dynamic entries
 * are simply left as ordinary entries.
 */
export function legacyCharacterDefinitions(
  books: readonly WorldBook[],
  workshopSelection?: ReadonlySet<string>,
): CharacterDefinition[] {
  const definitions: CharacterDefinition[] = [];
  for (const book of books) {
    // 工坊书只在调用方明确传入当前档选择时参与投影，避免所有已安装项目进入建档候选。
    const workshop = book.partition === 'creative_workshop';
    if (book.partition !== 'character' && (!workshop || !workshopSelection?.size)) continue;
    for (const entry of book.entries) {
      if (workshop && !workshopSelection?.has(book.id) && !workshopSelection?.has(entry.uid))
        continue;
      if (entry.enabled === false) continue;
      const declarations = extractRemoteAssetDecls(entry.content);
      const names = [...new Set(declarations.map((d) => d.name))];
      // Only migrate a positively identified, single-person profile. No guessed names.
      if (names.length !== 1) continue;
      const name = names[0];
      const lore = entry.content
        .replace(
          /<%#\s*char-info-ejs-builder:start(?::v\d+)?\s*%>[\s\S]*?<%#\s*char-info-ejs-builder:end(?::v\d+)?\s*%>/g,
          '',
        )
        .trim();
      if (!lore || /<%/.test(lore)) continue;
      const age = extractLoreAge(lore);
      definitions.push({
        ...(age !== undefined ? { age } : {}),
        id: `legacy:${book.id}:${entry.uid}`,
        name,
        profile: {},
        lore,
        ...(isNsfwFlagged(entry.extra?.lore) ? { nsfw: true } : {}),
        past: [],
        assets: declarations.map(({ type, variant, url }) => ({ type, variant, url })),
        loreEntry: entry.uid,
        legacyEntry: { bookId: book.id, uid: entry.uid, token: entry.uid },
      });
    }
  }
  return definitions;
}

export function availableCharacterDefinitions(
  books: readonly WorldBook[],
  card = false,
  workshopSelection?: ReadonlySet<string>,
): CharacterDefinition[] {
  const all = allCharacterDefinitions(books, card, workshopSelection);
  if (nsfwEnabled()) return all;
  // 露骨内容关：整条标记的角色、或链接到整条标记人设条目的角色，不进建档候选
  const nsfwEntries = nsfwEntryUids(books);
  return all.filter((d) => !d.nsfw && !nsfwEntries.has(characterLoreEntryUid(d) ?? ''));
}

function allCharacterDefinitions(
  books: readonly WorldBook[],
  card = false,
  workshopSelection?: ReadonlySet<string>,
): CharacterDefinition[] {
  const native = readCharacterDefinitions(getContentRegistry().characters, card);
  const legacy = legacyCharacterDefinitions(books, workshopSelection);
  const covers = (n: CharacterDefinition, l: CharacterDefinition) =>
    n.name === l.name || (!!n.loreEntry && n.loreEntry === l.legacyEntry?.uid);
  return [
    ...native.map((d) => ({
      ...d,
      legacyEntry: legacy.find((l) => covers(d, l))?.legacyEntry,
    })),
    ...legacy.filter((l) => !native.some((n) => covers(n, l))),
  ];
}

/** The worldbook entry a definition is linked to (explicit link, else the converted legacy entry). */
export function characterLoreEntryUid(definition: CharacterDefinition): string | undefined {
  return definition.loreEntry ?? definition.legacyEntry?.uid;
}

/**
 * Fill in each definition's model-facing entry link. Saves freeze definitions at creation, so
 * older frozen copies may lack `loreEntry`; they inherit it from the converted legacy entry or,
 * failing that, from the current registry definition with the same id. Pure; inputs untouched.
 */
export function linkCharacterDefinitions(
  definitions: readonly CharacterDefinition[],
  registry: readonly CharacterDefinition[] = readCharacterDefinitions(
    getContentRegistry().characters,
  ),
): CharacterDefinition[] {
  return definitions.map((definition) => {
    const uid =
      characterLoreEntryUid(definition) ?? registry.find((r) => r.id === definition.id)?.loreEntry;
    return uid && uid !== definition.loreEntry ? { ...definition, loreEntry: uid } : definition;
  });
}

/** Entry uids that selecting these definitions brings into the save's worldbook whitelist. */
export function characterLoreEntryUids(definitions: readonly CharacterDefinition[]): string[] {
  return [...new Set(definitions.flatMap((d) => characterLoreEntryUid(d) ?? []))];
}

function isProtectedCharacterUid(uid: string | undefined): boolean {
  if (!uid) return false;
  if (uid.startsWith('fated:') || uid.startsWith('placeholder:') || isProtectedFixedLoreKey(uid)) {
    return true;
  }
  if (isWorkshopEntryUid(uid)) {
    return isStrictPackVerificationEnabled() || isProtectedContentInstalled();
  }
  return false;
}

function isProtectedPackNativeCharacterId(id: string): boolean {
  if (!id || !isProtectedContentInstalled()) return false;
  const raw = getActivePackPayload()?.characters;
  if (!Array.isArray(raw)) return false;
  return raw.some((row) => isRecord(row) && row.id === id);
}

/**
 * 判断角色定义是否归属官方 / 受保护内容包（锁包态下仍可凭 UID 前缀与 ownedBookIds 识别）。
 * 受保护角色落库与备份导出时应剥离 `lore` 明文，运行期按 `loreEntry` / 内存内容包动态关联。
 */
function isProtectedCharacterDefinition(definition: CharacterDefinition): boolean {
  if (!definition || typeof definition !== 'object') return false;
  const uid = characterLoreEntryUid(definition);
  if (isProtectedCharacterUid(uid)) return true;
  const bookId = definition.legacyEntry?.bookId;
  const protectWorkshop = isStrictPackVerificationEnabled() || isProtectedContentInstalled();
  if (
    bookId &&
    (isProtectedPackBookId(bookId) ||
      isReservedOfficialBookId(bookId) ||
      (protectWorkshop && isWorkshopBookId(bookId)))
  )
    return true;
  if (typeof definition.id === 'string' && definition.id.startsWith('legacy:')) {
    const rest = definition.id.slice('legacy:'.length);
    const sep = rest.indexOf(':');
    if (sep > 0) {
      const legacyBookId = rest.slice(0, sep);
      const legacyUid = rest.slice(sep + 1);
      if (
        isProtectedPackBookId(legacyBookId) ||
        isReservedOfficialBookId(legacyBookId) ||
        (protectWorkshop && isWorkshopBookId(legacyBookId)) ||
        isProtectedCharacterUid(legacyUid)
      ) {
        return true;
      }
    }
  }
  return isProtectedPackNativeCharacterId(definition.id);
}

/** 剥离受保护角色定义的 `lore` 明文（保留 `loreEntry` / `legacyEntry` 等只读引用）；不改入参。 */
function stripProtectedCharacterDefinitionLore(
  definition: CharacterDefinition,
): CharacterDefinition {
  if (definition.lore === undefined || !isProtectedCharacterDefinition(definition)) {
    return definition;
  }
  const { lore: _stripped, ...rest } = definition;
  return rest;
}

/** 批量剥离受保护角色定义的 `lore` 明文；无变化时原样返回。 */
export function stripProtectedCharacterDefinitions(
  definitions: readonly CharacterDefinition[] | undefined,
): CharacterDefinition[] | undefined {
  if (!Array.isArray(definitions)) return undefined;
  let changed = false;
  const next = definitions.map((d) => {
    const stripped = stripProtectedCharacterDefinitionLore(d);
    if (stripped !== d) changed = true;
    return stripped;
  });
  return changed ? next : (definitions as CharacterDefinition[]);
}

/** 返回剥离角色状态上受保护 `definition.lore` 后的副本；无变化时原样返回。 */
export function sanitizeCharacterStateDefinition(character: CharacterState): CharacterState {
  if (!character?.definition) return character;
  const stripped = stripProtectedCharacterDefinitionLore(character.definition);
  if (stripped === character.definition) return character;
  return { ...character, definition: stripped };
}

/** 返回剥离存档 `metadata.characterDefinitions[].lore` 后的副本；无变化时原样返回。 */
export function sanitizeSaveCharacterDefinitions(save: SaveSlot): SaveSlot {
  const defs = save?.metadata?.characterDefinitions;
  if (!Array.isArray(defs) || defs.length === 0) return save;
  const cleaned = stripProtectedCharacterDefinitions(defs);
  if (cleaned === defs) return save;
  return {
    ...save,
    metadata: {
      ...save.metadata,
      characterDefinitions: cleaned,
    },
  };
}

/** 整条标记为露骨（`extra.lore.nsfw: true`）的世界书条目 uid。 */
function nsfwEntryUids(books: readonly WorldBook[]): Set<string> {
  return new Set(
    books.flatMap((b) => b.entries.filter((e) => isNsfwFlagged(e.extra?.lore)).map((e) => e.uid)),
  );
}

/**
 * Keep `loreEntry` only where that entry is actually loaded; otherwise drop the link so the
 * definition's fallback `lore` is used instead of the character silently losing its profile.
 *
 * 传 `nsfw` 且开关为关时，额外做「给模型用」的投影（只在使用时，永不写回存档）。
 * `sourceBooks` 是开关过滤**之前**的书，用来认出「因露骨被剔」的链接条目（缺省用 `books`）：
 * - 整条 `nsfw: true` 的定义整个剔除；
 * - 链接条目因整条露骨标记被剔（在 `sourceBooks` 里有标记）的定义，不回落 `lore` 原文；
 * - 其余回落的 `lore` 过 `applyNsfwMode`。
 * 不传 `nsfw` 或开关为开：行为与原来逐字节相同（冻结 / 挂定义一律走这条）。
 */
export function resolveCharacterLoreLinks(
  definitions: readonly CharacterDefinition[],
  books: readonly WorldBook[],
  nsfw?: { enabled: boolean; sourceBooks?: readonly WorldBook[] },
): CharacterDefinition[] {
  const loaded = new Set(books.flatMap((book) => book.entries.map((entry) => entry.uid)));
  const hide = nsfw !== undefined && !nsfw.enabled;
  const flagged = hide ? nsfwEntryUids(nsfw.sourceBooks ?? books) : new Set<string>();
  const registryById = new Map(
    readCharacterDefinitions(getContentRegistry().characters).map((r) => [r.id, r]),
  );
  return definitions.flatMap((definition) => {
    if (hide && definition.nsfw) return [];
    if (definition.loreEntry && loaded.has(definition.loreEntry)) return [definition];
    let rest: CharacterDefinition = definition;
    if (definition.loreEntry) {
      const { loreEntry: _unloaded, ...unlinked } = definition;
      rest = unlinked;
    }
    if (rest.lore === undefined && !(definition.loreEntry && flagged.has(definition.loreEntry))) {
      const runtimeLore = registryById.get(rest.id)?.lore;
      if (runtimeLore !== undefined) {
        rest = { ...rest, lore: runtimeLore };
      }
    }
    if (!hide || rest.lore === undefined) return [rest];
    if (definition.loreEntry && flagged.has(definition.loreEntry)) {
      const { lore: _explicit, ...withoutLore } = rest;
      return [withoutLore];
    }
    const lore = applyNsfwMode(rest.lore, false);
    return [lore === rest.lore ? rest : { ...rest, lore }];
  });
}

/**
 * 本轮要用的角色定义（两份）：
 * - `toFreeze`：交给 `initializeCharacterDefinitions` 冻结 / 挂定义，**与露骨内容开关无关** ——
 *   旧档没有冻结定义时从开关过滤**之前**的书现转，链接也按过滤前的书解析，开关状态不写进存档；
 * - `forModel`：给模型的那份，按当时的开关投影（见 `resolveCharacterLoreLinks`）。
 *
 * `books` 是开关过滤后的书；`sourceBooks` 是同一白名单下、开关过滤之前的书（缺省 = `books`，
 * 开关为开时两者条目相同）。纯函数，不改入参。
 */
export function prepareTurnCharacterDefinitions(input: {
  frozen: readonly CharacterDefinition[] | undefined;
  books: readonly WorldBook[];
  sourceBooks?: readonly WorldBook[];
  nsfwEnabled: boolean;
}): { toFreeze: CharacterDefinition[]; forModel: CharacterDefinition[] } {
  const source = input.sourceBooks ?? input.books;
  const linked = linkCharacterDefinitions(input.frozen ?? legacyCharacterDefinitions(source));
  const resolvedFreeze = resolveCharacterLoreLinks(linked, source);
  const stripProtected = isStrictPackVerificationEnabled() || isProtectedContentInstalled();
  return {
    toFreeze: stripProtected
      ? (stripProtectedCharacterDefinitions(resolvedFreeze) ?? resolvedFreeze)
      : resolvedFreeze,
    forModel: resolveCharacterLoreLinks(linked, input.books, {
      enabled: input.nsfwEnabled,
      sourceBooks: source,
    }),
  };
}

export function characterAssetRows(
  definition: CharacterDefinition | undefined,
  assets: readonly AssetMetaRecord[],
): AssetMetaRecord[] {
  return (definition?.assets ?? []).flatMap((ref) => {
    const asset = assets.find(
      (a) =>
        a.type === ref.type &&
        (ref.assetId
          ? a.id === ref.assetId
          : !!ref.url && a.remote?.url === ref.url && (a.variant ?? '') === (ref.variant ?? '')),
    );
    return asset ? [asset] : [];
  });
}

export function matchCharacterDefinition(
  definitions: readonly CharacterDefinition[],
  name: string,
): CharacterDefinition | undefined {
  return definitions.find((d) => d.name === name || d.profile.aliases?.includes(name));
}

/** Author defaults fill gaps; established save state always wins. */
export function attachCharacterDefinition(
  character: CharacterState,
  definition: CharacterDefinition,
): CharacterState {
  const merged = {
    ...structuredClone(definition.profile),
    ...character,
    definition: structuredClone(definition),
  };
  for (const key of [
    'appearance',
    'background',
    'personality',
    'gender',
    'outfit',
    'goals',
  ] as const) {
    if (!merged[key] && definition.profile[key]) merged[key] = definition.profile[key];
  }
  return merged;
}
