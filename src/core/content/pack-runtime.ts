import type { ContentPack } from '../types/types-content';
import type { ChatPreset, WorldBook } from '../types/types';

let payload: ContentPack | undefined;
let protectedInstalled = false;
let worldBooks: WorldBook[] = [];
let presets: ChatPreset[] = [];
let revision = 0;
const listeners = new Set<() => void>();
let ownedBookIds = new Set<string>();
let ownedPresetIds = new Set<string>();
let ownedBeautifierRuleIds = new Set<string>();
let ownedEntryUids = new Set<string>();
let ownedEntryNamespaces = new Set<string>();
export function isProtectedPackBookId(id: string): boolean {
  return protectedInstalled && ownedBookIds.has(id);
}
export function isProtectedPackPresetId(id: string): boolean {
  return protectedInstalled && ownedPresetIds.has(id);
}
export function isProtectedPackBeautifierRuleId(id: string): boolean {
  return protectedInstalled && ownedBeautifierRuleIds.has(id);
}
export function isProtectedPackEntryUid(uid: string): boolean {
  if (!protectedInstalled || !uid) return false;
  if (uid.startsWith('user:') || uid.startsWith('workshop.')) return false;
  if (ownedEntryUids.has(uid)) return true;
  const colon = uid.indexOf(':');
  if (colon > 0 && ownedEntryNamespaces.has(uid.slice(0, colon))) return true;
  return worldBooks.some((book) => book.entries.some((entry) => entry.uid === uid));
}

/** No persistence here: the only decrypted content source, shared by UI and engine readers. */
export function getActivePackPayload(packId?: string): ContentPack | undefined {
  return !packId || payload?.packId === packId ? payload : undefined;
}

export function isProtectedContentInstalled(): boolean {
  return protectedInstalled;
}
export function getPackRuntimeRevision(): number {
  return revision;
}
export function getRuntimePackBooks(): WorldBook[] {
  return worldBooks;
}
export function getRuntimePackPresets(): ChatPreset[] {
  return presets;
}

function notify(): void {
  revision++;
  for (const listener of listeners) listener();
}

export function subscribePackRuntime(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function installRuntimePack(
  pack: ContentPack | undefined,
  protectedPack: boolean,
  ownership?: { bookIds?: string[]; presetIds?: string[]; beautifierRuleIds?: string[] },
): void {
  payload = pack;
  protectedInstalled = protectedPack;
  worldBooks = protectedPack
    ? (pack?.worldBooks ?? []).map((book) => ({ ...book, builtIn: true }))
    : [];
  const embedded = Object.values(pack?.agentDefaults?.agents ?? {})
    .map((entry) => entry.preset)
    .filter((preset): preset is ChatPreset => !!preset);
  const byId = new Map(embedded.map((preset) => [preset.id, preset]));
  for (const preset of pack?.presets ?? []) byId.set(preset.id, preset);
  presets = protectedPack ? [...byId.values()] : [];
  ownedBookIds = protectedPack
    ? new Set([
        ...(ownership?.bookIds ?? (pack ? [] : ownedBookIds)),
        ...(pack?.worldBooks ?? []).map((book) => book.id),
      ])
    : new Set();
  ownedPresetIds = protectedPack
    ? new Set([...(ownership?.presetIds ?? (pack ? [] : ownedPresetIds)), ...byId.keys()])
    : new Set();
  const packRuleIds = (pack?.beautifierRules?.rules ?? []).map((rule) => rule.id);
  ownedBeautifierRuleIds = protectedPack
    ? new Set([
        ...(ownership?.beautifierRuleIds ?? (pack ? [] : ownedBeautifierRuleIds)),
        ...packRuleIds,
      ])
    : new Set();
  const packEntryUids = (pack?.worldBooks ?? []).flatMap((book) =>
    (book.entries ?? []).map((entry) => entry.uid),
  );
  const packEntryNamespaces = packEntryUids
    .map((uid) => {
      const colon = uid.indexOf(':');
      return colon > 0 ? uid.slice(0, colon) : '';
    })
    .filter((ns) => ns !== '' && ns !== 'user' && !ns.startsWith('workshop.'));
  ownedEntryUids = protectedPack
    ? new Set([...(pack ? [] : ownedEntryUids), ...packEntryUids])
    : new Set();
  ownedEntryNamespaces = protectedPack
    ? new Set([...(pack ? [] : ownedEntryNamespaces), ...packEntryNamespaces])
    : new Set();
  notify();
}

export function setRuntimePackBooks(books: WorldBook[]): void {
  if (protectedInstalled && !payload) throw new Error('内容包已锁定，无法编辑世界书');
  worldBooks = books;
  notify();
}
export function setRuntimePackPresets(rows: ChatPreset[]): void {
  if (protectedInstalled && !payload) throw new Error('内容包已锁定，无法编辑预设');
  presets = rows;
  notify();
}

export function overlayRows<T extends { id: string }>(
  disk: readonly T[],
  overlay: readonly T[],
): T[] {
  const rows = new Map(disk.map((row) => [row.id, row]));
  for (const row of overlay) rows.set(row.id, row);
  return [...rows.values()];
}
