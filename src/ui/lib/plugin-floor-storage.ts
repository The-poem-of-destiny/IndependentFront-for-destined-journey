import { row, type Row } from '@engine/turn/actions/shared';
import { PLUGIN_LIMITS } from '@engine/plugins/plugin-surface';
import type {
  PluginPromptInputs,
  PluginRecord,
  PluginResult,
  PluginRunGuard,
} from '@engine/types/types-plugin';
import type { FloorUI } from './floor-ui';
import type { PluginStorageExtensionDeps, PluginAiExtensionDeps } from './plugin-host-extensions';

type Scope = Pick<FloorUI, 'view' | 'floorId' | 'notes'>;
function branch(floor: Scope) {
  return floor.view?.history.map((entry) => entry.id) ?? [floor.floorId];
}
function bagOf(floor: Scope, notes: Row, id: string) {
  const versions = row(row(notes.pluginData)[id]);
  const latest = branch(floor)
    .reverse()
    .find((key) => Object.prototype.hasOwnProperty.call(versions, key));
  return latest ? row(versions[latest]) : {};
}
function queueOf(notes: Row) {
  return Array.isArray(notes.pluginNotes) ? notes.pluginNotes.map(row) : [];
}
function archiveOf(notes: Row) {
  return Array.isArray(notes.pluginNotesArchive) ? notes.pluginNotesArchive.map(row) : [];
}
function isConsumedOnBranch(entry: Row, allowed: ReadonlySet<string>) {
  return (
    Array.isArray(entry.consumedBy) &&
    entry.consumedBy.some((cid) => typeof cid === 'string' && allowed.has(cid))
  );
}
function activeBranchNotes(notes: Row, allowed: ReadonlySet<string>) {
  const active = queueOf(notes);
  const restored = archiveOf(notes).filter((entry) => !isConsumedOnBranch(entry, allowed));
  return [...active, ...restored];
}

/** 不信任备份里的插件名和权限，只从本机已确认的安装记录取。 */
export function floorPluginInputs(
  floor: Scope,
  records: PluginRecord[],
): PluginPromptInputs & { selected: Array<{ id: string; pluginId: string; text: string }> } {
  const allowed = new Set(branch(floor));
  const ids = new Set<string>();
  const selected: Array<{ id: string; pluginId: string; text: string }> = [];
  const contexts = records.flatMap(({ id, manifest }) => {
    const text = bagOf(floor, floor.notes, id).context;
    return manifest.capabilities.ai.includes('context') && typeof text === 'string' && text.trim()
      ? [{ pluginName: manifest.name, text }]
      : [];
  });
  const notes = activeBranchNotes(floor.notes, allowed).flatMap(
    ({ id, pluginId, floorId, text }) => {
      if (
        typeof id !== 'string' ||
        !id ||
        typeof floorId !== 'string' ||
        !allowed.has(floorId) ||
        ids.has(id) ||
        ids.size >= PLUGIN_LIMITS.noteQueue
      )
        return [];
      const record = records.find(({ id }) => id === pluginId);
      if (
        !record?.manifest.capabilities.ai.includes('note') ||
        typeof text !== 'string' ||
        !text.trim()
      )
        return [];
      ids.add(id);
      selected.push({ id, pluginId: record.id, text });
      return [{ pluginName: record.manifest.name, text }];
    },
  );
  return { notes, contexts, selected };
}

/** 每个插件仅能操作自己的数据，同档写入由标记事务串行合并。 */
export function floorPluginStorage(
  floor: FloorUI,
  authorized: () => boolean,
): Pick<PluginStorageExtensionDeps, 'getSaveBag' | 'writeSaveKv'> &
  Pick<PluginAiExtensionDeps, 'enqueueNote' | 'setContext'> {
  async function change(
    saveId: string,
    guard: PluginRunGuard,
    edit: (notes: Row) => PluginResult,
  ): Promise<PluginResult> {
    let result: PluginResult = { ok: false, code: 'NO_SAVE', message: '存档已切换' };
    if (floor.saveId !== saveId) return result;
    try {
      await floor.annotate((notes) => {
        if (floor.saveId !== saveId || !authorized()) return;
        const blocked = guard();
        if (blocked !== 'ok') {
          result = { ok: false, code: blocked, message: '当前不能写入' };
          return;
        }
        result = edit(notes);
      });
      return result;
    } catch {
      return { ok: false, code: 'INVALID', message: '插件数据未能保存' };
    }
  }
  function updateBag(notes: Row, id: string, bag: Row): PluginResult {
    if (new TextEncoder().encode(JSON.stringify(bag)).byteLength > PLUGIN_LIMITS.saveBagBytes)
      return { ok: false, code: 'QUOTA', message: '插件存档空间不足' };
    const data = row(notes.pluginData);
    const versions = { ...row(data[id]) };
    // 若当前楼层已有子楼层（回退至公共祖先楼），先把旧快照下沉给尚未独立落快照的直系子楼，
    // 防止在祖先楼上无 commit 写入 KV/context 污染其他历史分支。
    const children = (floor.view?.floors ?? []).filter((entry) => entry.parentId === floor.floorId);
    if (children.length) {
      const prev = bagOf(floor, notes, id);
      for (const child of children) {
        if (!Object.prototype.hasOwnProperty.call(versions, child.id)) {
          versions[child.id] = JSON.parse(JSON.stringify(prev));
        }
      }
    }
    versions[floor.floorId] = bag;
    notes.pluginData = { ...data, [id]: versions };
    return { ok: true };
  }
  return {
    async getSaveBag(saveId, id) {
      if (floor.saveId !== saveId || !authorized()) return {};
      return JSON.parse(JSON.stringify(row(bagOf(floor, floor.notes, id).kv))) as Row;
    },
    writeSaveKv: (saveId, id, op, guard) =>
      change(saveId, guard, (notes) => {
        const bag = bagOf(floor, notes, id);
        const kv = { ...row(bag.kv) };
        if ('set' in op) kv[op.set[0]] = op.set[1];
        else delete kv[op.remove];
        return updateBag(notes, id, { ...bag, kv });
      }),
    setContext: (saveId, id, text, guard) =>
      change(saveId, guard, (notes) => {
        if (text && text.length > PLUGIN_LIMITS.contextChars)
          return { ok: false, code: 'QUOTA', message: '常驻提示太长' };
        const bag = { ...bagOf(floor, notes, id) };
        if (text) bag.context = text;
        else delete bag.context;
        return updateBag(notes, id, bag);
      }),
    enqueueNote: (saveId, id, pluginName, text, options, guard) =>
      change(saveId, guard, (notes) => {
        const queue = queueOf(notes);
        if (!text.trim()) return { ok: false, code: 'INVALID', message: '告知不能为空' };
        const ids = new Set(branch(floor));
        if (
          text.length > PLUGIN_LIMITS.noteChars ||
          activeBranchNotes(notes, ids).filter(
            (entry) => typeof entry.floorId === 'string' && ids.has(entry.floorId),
          ).length >= PLUGIN_LIMITS.noteQueue
        )
          return { ok: false, code: 'QUOTA', message: '告知过长或待告知队列已满' };
        const item = {
          id: crypto.randomUUID(),
          floorId: floor.floorId,
          pluginId: id,
          text,
          ...options,
        };
        notes.pluginNotes = [...queue, item];
        // 展示记录与只消费一次的提示分开，读档和重抽不会重复发送或再次追加。
        if (options.visible) {
          const notices = Array.isArray(notes.pluginNotices) ? notes.pluginNotices : [];
          notes.pluginNotices = [...notices, { ...item, pluginName, createdAt: Date.now() }];
        }
        return { ok: true };
      }),
  };
}
