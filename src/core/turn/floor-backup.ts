import { isProtectedTurnRuntime, scrubProtectedRuntime } from './protected-runtime';
import { isPromptReference } from './rule-prompts';
import { hashMediaBytes } from '../assets/media-hash';
import { isDirectMode } from '../story/generation-mode';
import { getActivePackPayload } from '../content/pack-runtime';
import { getContentRegistry as getInstalledContentRegistry } from '../content/content-registry-runtime';
import { createdRole } from './creation';
import { DANGEROUS_PATH_SEGMENTS } from '../variables/var-resolver';
import {
  hasUnredactedProtectedNotesPatch,
  stripProtectedPatchPlaintext,
  type PresetPatch,
} from './preset-config';
import type { Floor, FloorStore, Head, JournalEntry } from './floor-store';
import {
  checkFloorMedia,
  mediaForBackup,
  readFloorMedia,
  restoredMedia,
  type FloorMedia,
} from './floor-media';

const FORMAT = 'pod-if-turn-floors';
const JOURNAL_VERSION = 2;
const NOTES_VERSION = 3;
const MEDIA_VERSION = 4;
const floorKeys = ['rewrites', 'bookmarks'] as const;
type Payload = {
  saveId: string;
  head: Head;
  floors: Floor[];
  journal?: JournalEntry[];
  notes?: Record<string, unknown>;
  media?: FloorMedia;
};

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function id(value: unknown): value is string {
  return typeof value === 'string' && !!value.trim();
}

// 备份必须可用于原条件重抽。发现认证信息时整份拒绝，不改写正文、请求和历史哈希。
const credentialKey =
  /^(?:(?:x-?)?api[-_]?key|(?:proxy-)?authorization|(?:set-)?cookie|(?:access|refresh|auth)[-_]?token|password|secret|client[-_]?secret)$/i;
const credentialValue =
  /\b(?:sk|rk|pk)-[a-z0-9_-]{8,}|\bbearer\s+[a-z0-9._~+/=-]+|(?:authorization|x-api-key|cookie)\s*:\s*\S|[?&](?:api[_-]?key|key|token|access_token|signature)=\S|https?:\/\/[^\s/?#@]+@/i;

export const MAX_FLOOR_DEPTH = 128;

export function checkFloorValues(value: unknown, depth = 0): void {
  if (depth > MAX_FLOOR_DEPTH) throw new Error('楼层数据嵌套过深');
  if (typeof value === 'string' && credentialValue.test(value)) throw new Error('楼层中含有凭据');
  if (typeof value === 'number' && !Number.isFinite(value)) throw new Error('楼层含非有限数值');
  if (!value || typeof value !== 'object') return;
  for (const [key, child] of Object.entries(value)) {
    if (DANGEROUS_PATH_SEGMENTS.has(key)) throw new Error('楼层字段名非法');
    if (credentialKey.test(key) || (key === 'token' && typeof child === 'string')) {
      throw new Error('楼层中含有凭据字段');
    }
    checkFloorValues(child, depth + 1);
  }
}

/** 备份行和草稿的 data 都会直接交给 commit，独立计深。头部和未知字段沿用容器原深度。 */
export function checkFloorRecord({ data, ...header }: Record<string, unknown>, depth = 0): void {
  checkFloorValues(header, depth);
  checkFloorValues(data);
}

const journalKeys = new Set([
  'id',
  'saveId',
  'floorId',
  'kind',
  'createdAt',
  'text',
  'input',
  'hidden',
  'covers',
  'metrics',
  'status',
  'error',
  'sourceIds',
  'pluginId',
  'hideCovered',
  'manual',
  'claim',
]);
const journalId = (key: unknown): key is string =>
  typeof key === 'string' &&
  /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/iu.test(key);

/** 只持久化发送指标。扩展返回的任意对象、请求体和模板一律不进记录。 */
function validMetrics(value: unknown, top = true): boolean {
  if (!record(value) || Object.prototype.toString.call(value) !== '[object Object]') return false;
  return Object.entries(value).every(([key, v]) => {
    if (v === undefined) return true;
    switch (key) {
      case 'mainRequests':
      case 'backgroundRequests':
      case 'firstTokenMs':
      case 'durationMs':
      case 'toolCalls':
        return typeof v === 'number';
      case 'toolFallback':
        return typeof v === 'boolean';
      case 'responseId':
      case 'model':
      case 'modelVersion':
      case 'finishReason':
        return typeof v === 'string' && /^[\w.:/+=-]{1,192}$/u.test(v) && !v.includes('://');
      case 'requests':
        return top && Array.isArray(v) && v.length <= 3 && v.every((r) => validMetrics(r, false));
      case 'usage':
        return (
          record(v) &&
          Object.entries(v).every(
            ([name, count]) =>
              count === undefined ||
              (name === 'cacheHit'
                ? typeof count === 'boolean'
                : /^(?:input|output|total|cacheRead|cacheMiss|cacheWrite|reasoning)Tokens$/u.test(
                    name,
                  ) && typeof count === 'number'),
          )
        );
      case 'sampling':
        return (
          record(v) &&
          Object.entries(v).every(
            ([name, n]) =>
              n === undefined ||
              (name === 'reasoningEffort'
                ? typeof n === 'string' && /^(minimal|low|medium|high)$/u.test(n)
                : /^(temperature|topP|topK|maxTokens|frequencyPenalty|presencePenalty)$/u.test(
                    name,
                  ) && typeof n === 'number'),
          )
        );
      default:
        return false;
    }
  });
}

export function checkJournal(
  entries: unknown,
  saveId: string,
  parents: Map<string, string | null>,
): asserts entries is JournalEntry[] {
  if (!Array.isArray(entries)) throw new Error('讨论或总结列表损坏');
  checkFloorValues(entries);
  const records = new Map<string, JournalEntry>();
  for (const entry of entries) {
    if (
      !record(entry) ||
      Object.keys(entry).some((key) => !journalKeys.has(key)) ||
      entry.saveId !== saveId ||
      !journalId(entry.id) ||
      records.has(entry.id) ||
      !id(entry.floorId) ||
      !parents.has(entry.floorId) ||
      !['discussion', 'normal', 'large'].includes(entry.kind as string) ||
      (entry.claim !== undefined &&
        (entry.kind === 'discussion' ||
          entry.status !== 'pending' ||
          !record(entry.claim) ||
          Object.keys(entry.claim).some((k) => k !== 'id' && k !== 'expiresAt') ||
          !journalId(entry.claim.id) ||
          typeof entry.claim.expiresAt !== 'number' ||
          !Number.isSafeInteger(entry.claim.expiresAt) ||
          entry.claim.expiresAt <= 0)) ||
      (entry.status !== undefined &&
        !['pending', 'failed', 'done'].includes(entry.status as string)) ||
      typeof entry.createdAt !== 'number' ||
      !Number.isSafeInteger(entry.createdAt) ||
      entry.createdAt < 0 ||
      typeof entry.text !== 'string' ||
      ((entry.status ?? 'done') === 'done' && !entry.text.trim()) ||
      [entry.input, entry.error, entry.text].some(
        (s) =>
          s !== undefined && (typeof s !== 'string' || s.length > 1048576 || /<script\b/iu.test(s)),
      ) ||
      (entry.pluginId !== undefined && (!id(entry.pluginId) || entry.pluginId.length > 256)) ||
      [entry.hidden, entry.hideCovered, entry.manual].some(
        (x) => x !== undefined && typeof x !== 'boolean',
      ) ||
      (entry.metrics !== undefined && !validMetrics(entry.metrics)) ||
      (entry.sourceIds !== undefined &&
        (!Array.isArray(entry.sourceIds) ||
          (entry.kind !== 'large' && entry.sourceIds.length > 0) ||
          entry.sourceIds.includes(entry.id) ||
          !entry.sourceIds.every(journalId) ||
          new Set(entry.sourceIds).size !== entry.sourceIds.length)) ||
      (entry.covers !== undefined &&
        (!Array.isArray(entry.covers) ||
          !entry.covers.every(id) ||
          new Set(entry.covers).size !== entry.covers.length))
    )
      throw new Error('讨论或总结损坏，或记录不属于本分支');
    records.set(entry.id, entry as JournalEntry);
  }
  for (const entry of records.values()) {
    const covered = new Set(entry.covers);
    const remaining = new Set(covered);
    for (const sourceId of entry.sourceIds ?? []) {
      // 已删除的普通总结不会连带删除大总结。仍存在的来源必须属于同一插件和父链。
      const source = records.get(sourceId);
      if (!source) continue;
      if (
        source.kind !== 'normal' ||
        source.pluginId !== entry.pluginId ||
        (source.status ?? 'done') !== 'done' ||
        source.covers?.some((key) => !covered.has(key))
      )
        throw new Error('总结来源缺失或不属于本分支');
      remaining.add(source.floorId);
    }
    // 覆盖范围只能沿附着楼向上追溯，不允许混入兄弟楼或未来的剧情。
    if (remaining.size) {
      let cursor: string | null | undefined = entry.floorId;
      while (cursor && remaining.size) {
        remaining.delete(cursor);
        cursor = parents.get(cursor);
      }
      if (remaining.size) throw new Error('总结覆盖范围不属于本分支');
    }
  }
}

function validate(payload: unknown): asserts payload is Payload {
  if (!record(payload) || !id(payload.saveId) || !Array.isArray(payload.floors)) {
    throw new Error('楼层备份结构损坏');
  }
  const { floors, notes, ...envelope } = payload;
  const { head, saveId } = payload;
  if (
    !record(head) ||
    !id(head.headId) ||
    typeof head.revision !== 'number' ||
    !Number.isSafeInteger(head.revision) ||
    head.revision < floors.length - 1 ||
    head.revision === Number.MAX_SAFE_INTEGER
  )
    throw new Error('楼层备份指针损坏');
  // 与 commit / annotate 的起点一致。备份多出的 floors[i].data 和 notes 外壳不占用存档深度。
  checkFloorValues(envelope);
  checkFloorValues(notes);
  const parents = new Map<string, string | null>();
  let contentId: string | undefined;
  let mode: 'direct' | 'direct_cached' | undefined;
  for (const row of floors) {
    if (
      !record(row) ||
      row.saveId !== saveId ||
      !id(row.id) ||
      parents.has(row.id) ||
      (row.id === '0' ? row.parentId !== null : !id(row.parentId))
    ) {
      throw new Error('楼层标识、所属存档或父楼损坏');
    }
    checkFloorRecord(row, 2);
    const { data } = row;
    if (
      !record(data) ||
      !id(data.contentId) ||
      !record(data.stat) ||
      !record(data.runtime) ||
      !Array.isArray(data.operations) ||
      typeof data.text !== 'string' ||
      typeof data.input !== 'string' ||
      typeof data.raw !== 'string'
    ) {
      throw new Error('楼层快照损坏');
    }
    if (
      data.creation !== undefined &&
      (row.id !== '0' || !createdRole.safeParse(data.creation).success)
    )
      throw new Error('角色创建资料损坏或不在起始楼层');
    if (contentId && contentId !== data.contentId) throw new Error('存档内容版本不一致');
    const { presetSnapshot, request, template, prompts } = data.runtime;
    const hasExtraLocals =
      record(template) &&
      record(template.locals) &&
      Object.keys(template.locals).some((key) => key !== 'char_info');
    const hasPrompts = Array.isArray(prompts) && !prompts.every(isPromptReference);
    if (
      isProtectedTurnRuntime(data.runtime) &&
      ((record(request) &&
        (!Array.isArray(request.messages) ||
          request.messages.length ||
          request.outputTool !== undefined ||
          request.stop !== undefined)) ||
        (record(template) && record(template.macros) && Object.keys(template.macros).length) ||
        hasExtraLocals ||
        hasPrompts ||
        (record(presetSnapshot) &&
          presetSnapshot.personalPreset !== true &&
          hasUnredactedProtectedNotesPatch(presetSnapshot.patch)))
    ) {
      throw new Error('受保护预设含请求正文、临时宏或未脱敏官方设定，不能备份。');
    }
    // 旧版原卡档没有此字段，始终按普通直出读取。切换到兄弟楼也不能切换模式。
    const saved = data.runtime.generationMode;
    const current = saved === undefined ? 'direct' : saved;
    if (!isDirectMode(current) || (mode && mode !== current))
      throw new Error('原卡档生成模式损坏或跨分支不一致');
    mode = current;
    contentId = data.contentId;
    parents.set(row.id, row.parentId as string | null);
  }
  if (!parents.has('0') || !parents.has(head.headId)) throw new Error('缺少开局或活动楼层');
  // 每条边只走一次，连没有被选中的兄弟分支也必须能回到唯一根节点。
  const connected = new Set(['0']);
  for (const key of parents.keys()) {
    const path = new Set<string>();
    let current = key;
    while (!connected.has(current)) {
      const parent = parents.get(current);
      if (!parent || path.has(current)) throw new Error('父楼缺失或楼层形成循环');
      path.add(current);
      current = parent;
    }
    for (const node of path) connected.add(node);
  }
  if (notes !== undefined) {
    if (!record(notes)) throw new Error('存档标记格式无效');
    for (const key of floorKeys) {
      const entries = notes[key];
      if (entries === undefined) continue;
      if (!record(entries) || Object.keys(entries).some((floorId) => !parents.has(floorId))) {
        throw new Error('存档标记引用了不存在的楼层');
      }
    }
  }
  if (payload.journal !== undefined) checkJournal(payload.journal, saveId, parents);
  if (payload.media !== undefined) checkFloorMedia(payload.media, saveId, parents);
}

async function checksum(payload: Payload): Promise<string> {
  const digest = await hashMediaBytes(new TextEncoder().encode(JSON.stringify(payload)));
  if (!digest) throw new Error('当前环境无法校验备份，请在本机或安全连接下操作');
  return digest;
}

function sanitizeProtectedFloorPatch(floor: Floor): Floor {
  const { runtime } = floor.data;
  const { presetSnapshot, request } = runtime;
  let next = scrubProtectedRuntime(runtime);
  if (
    !isProtectedTurnRuntime(runtime) &&
    record(request) &&
    (!Array.isArray(request.messages) ||
      request.messages.length ||
      request.outputTool !== undefined ||
      request.stop !== undefined)
  ) {
    const { outputTool: _tool, stop: _stop, ...rest } = request;
    next = { ...next, request: { ...rest, messages: [] } };
  }
  if (
    record(presetSnapshot) &&
    presetSnapshot.personalPreset !== true &&
    record(presetSnapshot.patch) &&
    hasUnredactedProtectedNotesPatch(presetSnapshot.patch)
  ) {
    next = {
      ...next,
      presetSnapshot: {
        ...presetSnapshot,
        patch: stripProtectedPatchPlaintext(presetSnapshot.patch as unknown as PresetPatch),
      },
    };
  }
  return next === runtime ? floor : { ...floor, data: { ...floor.data, runtime: next } };
}

const USER_CUSTOM_MARKER_ID_RE = /^marker-\d+-[0-9a-f]+$/i;

function sanitizeProtectedFloorNotes(
  notes: Record<string, unknown> | undefined,
  isProtected: boolean,
): Record<string, unknown> | undefined {
  if (!notes || !isProtected || !Array.isArray(notes.mapMarkers)) return notes;
  const officialIds = new Set<string>();
  const activeMarkers = getActivePackPayload()?.mapMarkers;
  if (Array.isArray(activeMarkers)) {
    for (const m of activeMarkers) {
      if (record(m) && typeof m.id === 'string' && m.id) officialIds.add(m.id);
    }
  }
  const regMarkers = getInstalledContentRegistry().markers;
  if (Array.isArray(regMarkers)) {
    for (const m of regMarkers) {
      if (record(m) && typeof m.id === 'string' && m.id) officialIds.add(m.id);
    }
  }
  const kept: unknown[] = [];
  let changed = false;
  for (const entry of notes.mapMarkers) {
    if (
      !record(entry) ||
      typeof entry.id !== 'string' ||
      officialIds.has(entry.id) ||
      !USER_CUSTOM_MARKER_ID_RE.test(entry.id)
    ) {
      changed = true;
      continue;
    }
    kept.push(entry);
  }
  if (!changed) return notes;
  return { ...notes, mapMarkers: kept };
}

/** 删除预检还需保留未标记清理的原始媒体快照，以辨认预检后发生的编辑。 */
export async function prepareFloorBackup(store: FloorStore, saveId: string) {
  const view = await store.read(saveId);
  if (!view) throw new Error('存档不存在');
  const original = await readFloorMedia(saveId);
  // 旧档可能只有叙事楼带预设保护标记，开场和本地楼须随同档处理。
  const hasProtectedFloor = view.floors.some((floor) => isProtectedTurnRuntime(floor.data.runtime));
  const media = mediaForBackup(original, hasProtectedFloor);
  const sanitizedNotes = sanitizeProtectedFloorNotes(view.notes, hasProtectedFloor);
  const payload = {
    saveId,
    head: view.head,
    floors: hasProtectedFloor ? view.floors.map(sanitizeProtectedFloorPatch) : view.floors,
    ...(view.journal ? { journal: view.journal } : {}),
    ...(sanitizedNotes ? { notes: sanitizedNotes } : {}),
    ...(media ? { media } : {}),
  };
  validate(payload);
  const backup = JSON.stringify({
    format: FORMAT,
    formatVersion: media
      ? MEDIA_VERSION
      : sanitizedNotes
        ? NOTES_VERSION
        : view.journal
          ? JOURNAL_VERSION
          : 1,
    payload,
    digest: await checksum(payload),
  });
  return { backup, original, view };
}

export async function exportFloorBackup(store: FloorStore, saveId: string): Promise<string> {
  return (await prepareFloorBackup(store, saveId)).backup;
}

/** 校验及重映射全部放在写事务外。摘要识别内容损坏和精确重复导入，不证明来源可信。 */
export async function parseFloorBackup(json: string) {
  let file: unknown;
  try {
    file = JSON.parse(json);
  } catch {
    throw new Error('楼层备份 JSON 无效');
  }
  if (
    !record(file) ||
    file.format !== FORMAT ||
    (file.formatVersion !== 1 &&
      file.formatVersion !== JOURNAL_VERSION &&
      file.formatVersion !== NOTES_VERSION &&
      file.formatVersion !== MEDIA_VERSION)
  ) {
    throw new Error('不支持此备份格式或版本');
  }
  const { payload, digest } = file;
  validate(payload);
  if ((file.formatVersion === MEDIA_VERSION) !== (payload.media !== undefined))
    throw new Error('媒体备份版本不匹配');
  if (
    file.formatVersion < MEDIA_VERSION &&
    (file.formatVersion === NOTES_VERSION) !== (payload.notes !== undefined)
  )
    throw new Error('存档标记备份版本不匹配');
  if (
    file.formatVersion < NOTES_VERSION &&
    (file.formatVersion === JOURNAL_VERSION) !== (payload.journal !== undefined)
  )
    throw new Error('讨论或总结备份版本不匹配');
  if (digest !== (await checksum(payload))) throw new Error('备份校验失败，文件可能已损坏');
  const saveId = 'restore-' + digest;
  const ids = new Map(payload.floors.map(({ id }, i) => [id, id === '0' ? '0' : 'restored-' + i]));
  const floors = payload.floors.map(({ id, parentId, data }) => ({
    id: ids.get(id)!,
    parentId: parentId === null ? null : ids.get(parentId)!,
    saveId,
    data,
  }));
  const head = { headId: ids.get(payload.head.headId)!, revision: payload.head.revision };
  for (const floor of floors) {
    const meta = floor.data.runtime.meta;
    if (record(meta) && id(meta.editorUndo)) {
      const updated = ids.get(meta.editorUndo);
      if (updated) meta.editorUndo = updated;
      else delete meta.editorUndo;
    }
  }
  const journal = (payload.journal ?? []).map((entry) => {
    const restored: JournalEntry = {
      ...entry,
      saveId,
      floorId: ids.get(entry.floorId)!,
      ...(entry.covers ? { covers: entry.covers.map((key) => ids.get(key)!) } : {}),
    };
    // 恢复档与原请求互不关联，不能继承活跃租约或自动补发。
    if (restored.status === 'pending' && restored.kind !== 'discussion') {
      delete restored.claim;
      restored.status = 'failed';
      restored.error = '备份时总结尚未完成，请确认后手动重试';
    }
    return restored;
  });
  const { notes } = payload;
  // 保留原存档勾选的插件列表以便恢复后展示「待重确认 / 缺失插件」引导；
  // 恢复档使用全新的 saveId，本机 saveConsents 不含新 saveId，因此不会自动获得执行权限。
  if (notes && notes.enabledPluginIds !== undefined) {
    if (
      !Array.isArray(notes.enabledPluginIds) ||
      !notes.enabledPluginIds.every((pluginId) => id(pluginId))
    ) {
      throw new Error('存档启用插件列表格式无效');
    }
    notes.enabledPluginIds = [...new Set(notes.enabledPluginIds)];
  }
  if (notes && record(notes.pluginData)) {
    for (const [id, versions] of Object.entries(notes.pluginData)) {
      if (!record(versions)) throw new Error('插件存储格式无效');
      notes.pluginData[id] = Object.fromEntries(
        Object.entries(versions).map(([oldId, value]) => {
          const target = ids.get(oldId);
          if (!target) throw new Error('插件存储引用了不存在的楼层');
          return [target, value];
        }),
      );
    }
  }
  for (const key of ['pluginNotes', 'pluginNotices']) {
    if (!notes || notes[key] === undefined) continue;
    if (!Array.isArray(notes[key])) throw new Error('插件告知格式无效');
    notes[key] = notes[key].map((note) => {
      if (!record(note) || !id(note.floorId) || !ids.has(note.floorId))
        throw new Error('插件告知引用了不存在的楼层');
      return { ...note, floorId: ids.get(note.floorId) };
    });
  }
  if (notes && notes.pluginNotesArchive !== undefined) {
    if (!Array.isArray(notes.pluginNotesArchive)) throw new Error('插件告知归档格式无效');
    notes.pluginNotesArchive = notes.pluginNotesArchive.map((note) => {
      if (!record(note) || !id(note.floorId) || !ids.has(note.floorId)) {
        throw new Error('插件告知归档引用了不存在的楼层');
      }
      if (
        note.consumedBy !== undefined &&
        (!Array.isArray(note.consumedBy) ||
          !note.consumedBy.every((cid) => id(cid) && ids.has(cid)))
      ) {
        throw new Error('插件告知归档消费楼层引用无效');
      }
      return {
        ...note,
        floorId: ids.get(note.floorId),
        ...(Array.isArray(note.consumedBy)
          ? { consumedBy: note.consumedBy.map((cid) => ids.get(cid as string)!) }
          : {}),
      };
    });
  }
  for (const key of floorKeys) {
    if (notes && record(notes[key])) {
      notes[key] = Object.fromEntries(
        Object.entries(notes[key]).map(([id, entry]) => [ids.get(id)!, entry]),
      );
    }
  }
  return {
    saveId,
    head,
    floors,
    digest,
    journal,
    ...(notes ? { notes } : {}),
    ...(payload.media ? { media: restoredMedia(payload.media, saveId, ids) } : {}),
  };
}

export function importFloorBackup(store: FloorStore, json: string): Promise<string> {
  return store.restore(json);
}
