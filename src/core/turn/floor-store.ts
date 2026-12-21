import Dexie, { type Table } from 'dexie';
import { hashMediaBytes } from '../assets/media-hash';
import { deepEqualVars } from '../ejs/ejs-vars-diff';
import { withSaveWriteLock } from '../state/state-write-queue';
import { checkFloorValues, exportFloorBackup, parseFloorBackup } from './floor-backup';
import { floorDiagnostics } from './diagnostics';

/** 已结算的完整快照。运行状态与正文一起恢复，切换分支时不重放操作。 */
export type FloorData = {
  stat: Record<string, unknown>;
  runtime: Record<string, unknown>;
  text: string;
  input: string;
  raw: string;
  operations: unknown[];
  contentId: string;
};

export type Floor = {
  id: string;
  parentId: string | null;
  saveId: string;
  data: FloorData;
};

export type Head = { headId: string; revision: number };
export type FloorDraft = {
  id: string;
  /** 仅内存候选携带。字符串要求替换指定草稿，null 表示此前未落盘。已落盘草稿用自身 id 校验。 */
  replaces?: string | null;
  expected: Head;
  parent: string;
  input: string;
  raw: string;
  stage: string;
  error?: string;
  data?: FloorData;
  runtime?: Record<string, unknown>;
};
export type FloorSummary = Omit<Floor, 'data'> & {
  kind: 'local' | 'story' | 'opening';
  data: Pick<FloorData, 'input' | 'text'>;
};
type Message = FloorSummary & {
  data: Pick<FloorData, 'input' | 'text' | 'raw' | 'contentId'>;
  sequence?: number;
};
type Snapshot = Pick<Floor, 'id' | 'saveId'> &
  Pick<FloorData, 'runtime' | 'stat' | 'operations'> & { requestId?: string };
type StoredRequest = { saveId: string; id: string; request: unknown };
type StoredHead = Head & { saveId: string; formatVersion: number; importedFrom?: string };
const FORMAT_VERSION = 1;
const ROOT_ID = '0';

function pointer({ headId, revision }: Head): Head {
  return { headId, revision };
}

function checkDraftBase(draft: FloorDraft, parent: string, expected: Head): void {
  if (
    draft.parent !== parent ||
    draft.expected.headId !== expected.headId ||
    draft.expected.revision !== expected.revision
  ) {
    throw new Error('草稿的父楼或预期版本已变化');
  }
}

function message(row: Floor | Message): Message {
  const {
    id,
    saveId,
    parentId,
    data: { input, text, raw, contentId },
  } = row;
  if ('kind' in row) return row;
  const kind =
    parentId === null ? 'opening' : row.data.runtime.kind === 'local' ? 'local' : 'story';
  return { id, saveId, parentId, kind, data: { input, text, raw, contentId } };
}

function summarize({ id, saveId, parentId, kind, data: { text, input } }: Message): FloorSummary {
  return { id, saveId, parentId, kind, data: { text, input } };
}

// 同一 saveId 下的索引按随机主键排序。按提交版本显示，旧档缺少版本时让父楼先出现。
function orderedRows(rows: (Floor | Message)[]) {
  const sequence = (row: Floor | Message) => ('sequence' in row ? (row.sequence ?? 0) : 0);
  rows.sort((a, b) => sequence(a) - sequence(b));
  const byId = new Map(rows.map((row) => [row.id, row]));
  const result: (Floor | Message)[] = [];
  for (const row of rows) {
    const path = [];
    let node = byId.get(row.id);
    while (node) {
      path.push(node);
      byId.delete(node.id);
      node = node.parentId === null ? undefined : byId.get(node.parentId);
    }
    while (path.length) result.push(path.pop()!);
  }
  return result;
}

/** 按请求的精确 JSON 字节在档内去重。没有安全摘要能力时保留内联原值。 */
async function split(rows: Floor[]) {
  const snapshots: Snapshot[] = [];
  const requests = new Map<string, StoredRequest>();
  for (const {
    id,
    saveId,
    data: { stat, runtime, operations },
  } of rows) {
    const snapshot: Snapshot = { id, saveId, stat, runtime, operations };
    if (runtime.request != null) {
      const bytes = new TextEncoder().encode(JSON.stringify(runtime.request));
      const hash = await hashMediaBytes(bytes);
      if (hash) {
        const { request, ...state } = runtime;
        snapshot.runtime = state;
        snapshot.requestId = hash;
        requests.set(hash, { id: hash, saveId, request });
      }
    }
    snapshots.push(snapshot);
  }
  return { snapshots, requests };
}

/** 仅用于新档。楼层以档内 turnId 为主键，只有活动指针允许改写。 */
export class FloorStore {
  private readonly db: Dexie;
  private readonly heads: Table<StoredHead, string>;
  private readonly floors: Table<Floor | Message, [string, string]>;
  private readonly snapshots: Table<Snapshot, [string, string]>;
  private readonly requests: Table<StoredRequest, [string, string]>;
  private readonly drafts: Table<FloorDraft, string>;

  constructor(name = 'pod-if-turn-floors') {
    this.db = new Dexie(name);
    this.db.version(1).stores({ heads: 'saveId', floors: '[saveId+id], saveId' });
    // v1 的完整行保持原样。新楼将消息和结算状态按同一复合主键分开，读历史只加载目标快照。
    this.db
      .version(2)
      .stores({ snapshots: '[saveId+id], saveId', requests: '[saveId+id], saveId', drafts: '' });
    this.heads = this.db.table('heads');
    this.floors = this.db.table('floors');
    this.snapshots = this.db.table('snapshots');
    this.requests = this.db.table('requests');
    this.drafts = this.db.table('drafts');
  }

  close(): void {
    this.db.close();
  }

  private write(
    saveId: string,
    action: (insert: (firstSequence?: number) => Promise<void>) => Promise<void>,
    rows: Floor[] = [],
  ): Promise<void> {
    return withSaveWriteLock(saveId, async () => {
      // 摘要计算不占用 IndexedDB 事务，仍遵循同档写入顺序。
      const { snapshots, requests } = await split(rows);
      const insert = async (firstSequence = 0) => {
        await this.floors.bulkAdd(
          rows.map((row, i) => ({ ...message(row), sequence: firstSequence + i })),
        );
        await this.snapshots.bulkAdd(snapshots);
        for (const request of requests.values()) {
          if (!(await this.requests.where(':id').equals([saveId, request.id]).count())) {
            await this.requests.add(request);
          }
        }
      };
      // Dexie 依赖异步回调跟踪事务内的 await，改成普通转发函数可能提前提交。
      return this.db.transaction('rw', this.db.tables, async () => action(insert));
    });
  }

  private async hydrate(row: Floor | Message): Promise<Floor> {
    if (!('kind' in row)) return row;
    const { id, saveId, parentId, data } = row;
    const snapshot = await this.snapshots.get([saveId, id]);
    if (!snapshot) throw new Error('存档缺少楼层快照');
    const { stat, runtime, operations } = snapshot;
    if (snapshot.requestId) {
      const stored = await this.requests.get([saveId, snapshot.requestId]);
      if (!stored) throw new Error('存档缺少原始请求');
      runtime.request = stored.request;
    }
    return { id, saveId, parentId, data: { ...data, stat, runtime, operations } };
  }

  private async getHead(saveId: string): Promise<StoredHead | undefined> {
    const head = await this.heads.get(saveId);
    if (head && head.formatVersion !== FORMAT_VERSION) throw new Error('不支持此存档格式');
    return head;
  }

  private async checkHead(saveId: string, expected: Head): Promise<StoredHead> {
    const head = await this.getHead(saveId);
    if (!head) throw new Error('存档不存在');
    if (head.headId !== expected.headId || head.revision !== expected.revision) {
      throw new Error('存档已变化，请重新读取后再操作');
    }
    if (!Number.isSafeInteger(head.revision + 1)) throw new Error('存档版本超出范围');
    return head;
  }

  async start(saveId: string, data: FloorData): Promise<void> {
    const snapshot = structuredClone(data);
    checkFloorValues(snapshot);
    await this.write(
      saveId,
      async (insert) => {
        if (await this.getHead(saveId)) {
          const root = await this.floors.get([saveId, ROOT_ID]);
          if (root && deepEqualVars((await this.hydrate(root)).data, snapshot)) return;
          throw new Error('存档已存在，无法覆盖开局');
        }
        await insert();
        await this.heads.add({
          saveId,
          headId: ROOT_ID,
          revision: 0,
          formatVersion: FORMAT_VERSION,
        });
      },
      [{ id: ROOT_ID, parentId: null, saveId, data: snapshot }],
    );
  }

  /** floors 包含所有分支，当前对话只沿 floor 的父链读取。 */
  async read(saveId: string): Promise<{ head: Head; floor: Floor; floors: Floor[] } | undefined> {
    return this.db.transaction(
      'r',
      [this.heads, this.floors, this.snapshots, this.requests],
      async () => {
        const head = await this.getHead(saveId);
        if (!head) return undefined;
        const rows = orderedRows(await this.floors.where('saveId').equals(saveId).toArray());
        const floors = await Promise.all(rows.map((row) => this.hydrate(row)));
        const floor = floors.find((row) => row.id === head.headId);
        if (!floor) throw new Error('存档缺少活动楼层');
        return { head: pointer(head), floor, floors };
      },
    );
  }

  /** 只读目录。其他格式的存档由各自的读取器管理。 */
  async list() {
    return this.db.transaction('r', this.heads, this.floors, async () => {
      const heads = (await this.heads.toArray()).filter((h) => h.formatVersion === FORMAT_VERSION);
      const rows = await this.floors.bulkGet(heads.map((h) => [h.saveId, h.headId]));
      return heads.map((h, i) => {
        const row = rows[i];
        return {
          saveId: h.saveId,
          head: pointer(h),
          contentId: row?.data.contentId ?? '',
          text: row?.data.text ?? '存档缺少活动楼层，请从备份恢复',
        };
      });
    });
  }

  /** 仅由玩家显式导出时读取。沿当前分支逐楼转换，避免长档同时还原所有分支的请求。 */
  async diagnostics(saveId: string, expected: Head) {
    return this.db.transaction(
      'r',
      [this.heads, this.floors, this.snapshots, this.requests],
      async () => {
        const head = await this.checkHead(saveId, expected);
        const seen = new Set<string>();
        const floors: ReturnType<typeof floorDiagnostics>[] = [];
        let id: string | null = head.headId;
        while (id !== null) {
          if (seen.has(id)) throw new Error('存档父楼形成循环');
          seen.add(id);
          const source: Floor | Message | undefined = await this.floors.get([saveId, id]);
          if (!source) throw new Error('存档缺少父楼');
          floors.push(floorDiagnostics(await this.hydrate(source)));
          id = source.parentId;
        }
        return { format: 'pod-if-turn-diagnostics', version: 1, floors: floors.reverse() };
      },
    );
  }

  /** 指定目标仅用于预览或取重抽父楼，不切换指针。备用分支只返回摘要。 */
  async branch(saveId: string, id?: string) {
    return this.db.transaction(
      'r',
      [this.heads, this.floors, this.snapshots, this.requests],
      async () => {
        const head = await this.getHead(saveId);
        if (!head) return undefined;
        const rows = orderedRows(await this.floors.where('saveId').equals(saveId).toArray());
        const byId = new Map(rows.map((row) => [row.id, row]));
        if (!byId.has(head.headId)) throw new Error('存档缺少活动楼层');
        const target = byId.get(id ?? head.headId);
        if (!target) throw new Error('本存档中没有指定的楼层');
        const history: Message[] = [];
        let current = target;
        for (;;) {
          history.push(message(current));
          if (current.parentId === null) break;
          const parent = byId.get(current.parentId);
          if (!parent || history.length >= rows.length) throw new Error('存档父链损坏');
          current = parent;
        }
        if (current.id !== ROOT_ID) throw new Error('存档缺少开局');
        return {
          head: pointer(head),
          floor: await this.hydrate(target),
          history: history.reverse(),
          floors: rows.map((row) => summarize(message(row))),
        };
      },
    );
  }

  async readDraft(saveId: string): Promise<FloorDraft | undefined> {
    return this.drafts.get(saveId);
  }

  /** 请求前只读预检，落盘时在同一写事务内再检查一次。过期草稿只供查阅，不阻塞新回合。 */
  async checkedDraft(saveId: string, expected: Head, replacedId?: string | null) {
    const draft = await this.drafts.get(saveId);
    if (replacedId != null && draft?.id !== replacedId)
      throw new Error('草稿已被修正或丢弃，请重新读取');
    if (replacedId === null && draft && deepEqualVars(draft.expected, expected))
      throw new Error('已有其他草稿，请先处理');
    return draft;
  }

  async saveDraft(saveId: string, draft: FloorDraft, replacedId = draft.replaces): Promise<void> {
    const candidate = structuredClone(draft);
    delete candidate.replaces;
    checkFloorValues(candidate);
    await this.write(saveId, async () => {
      if (!(await this.floors.get([saveId, candidate.parent]))) throw new Error('存档缺少草稿父楼');
      if (await this.floors.get([saveId, candidate.id])) throw new Error('该回合已提交');
      const previous = await this.checkedDraft(saveId, candidate.expected, replacedId);
      if (previous && previous.id !== candidate.id && previous.id !== replacedId)
        throw new Error('已有其他草稿，请先处理');
      if (previous) checkDraftBase(previous, candidate.parent, candidate.expected);
      // 同一尝试可重报存储错误，但改变回复或结算候选必须换用新的尝试标识。
      if (
        previous?.id === candidate.id &&
        !deepEqualVars(
          { ...previous, error: candidate.error },
          { ...candidate, error: candidate.error },
        )
      )
        throw new Error('同一草稿标识不能覆盖不同的回复或候选');
      await this.checkHead(saveId, candidate.expected);
      await this.drafts.put(candidate, saveId);
    });
  }

  async discardDraft(saveId: string, id: string): Promise<void> {
    await this.write(saveId, async () => {
      if ((await this.drafts.get(saveId))?.id === id) await this.drafts.delete(saveId);
    });
  }

  private async requireNoDraft(saveId: string): Promise<void> {
    if (await this.readDraft(saveId)) {
      throw new Error('此存档有未处理的草稿。请先用匹配的原卡版本打开，处理草稿后再删除。');
    }
  }

  /** 只读预检。只有重新读回并验证了同一份单档备份，才返回可供玩家确认的删除操作。 */
  async prepareRemoval(saveId: string) {
    await this.requireNoDraft(saveId);
    const backup = await exportFloorBackup(this, saveId);
    // 导入器会重映射楼层标识。预检与提交都要对照本机原始指针和楼层树。
    const { payload } = JSON.parse(backup) as { payload: { head: Head; floors: Floor[] } };
    const parents = new Set(payload.floors.map((row) => row.parentId));
    return {
      backup,
      floors: payload.floors.length,
      branches: payload.floors.filter((row) => !parents.has(row.id)).length,
      async verify(saved: string) {
        if (saved !== backup) throw new Error('所选文件与本次备份不一致，请选择刚下载的文件。');
        await parseFloorBackup(saved);
        return (store: FloorStore) => store.removeChecked(saveId, payload.head, payload.floors);
      },
    };
  }

  private removeChecked(saveId: string, expected: Head, floors: Floor[]): Promise<void> {
    return this.write(saveId, async () => {
      await this.checkHead(saveId, expected);
      await this.requireNoDraft(saveId);
      // 同名档被删除后重建可能恰好有相同版本。连非活动分支也必须能由备份还原。
      const current = await this.read(saveId);
      if (!deepEqualVars(current?.floors, floors)) {
        throw new Error('楼层与备份不一致，请重新预检存档。');
      }
      await this.floors.where('saveId').equals(saveId).delete();
      await this.snapshots.where('saveId').equals(saveId).delete();
      await this.requests.where('saveId').equals(saveId).delete();
      await this.drafts.delete(saveId);
      await this.heads.delete(saveId);
    });
  }

  /** 仅接纳已校验的楼层备份。同一份备份再次导入时保留恢复后新增的进度。 */
  async restore(json: string): Promise<string> {
    const { saveId, head, floors, digest } = await parseFloorBackup(json);
    await this.write(
      saveId,
      async (insert) => {
        const previous = await this.getHead(saveId);
        if (previous) {
          if (previous.importedFrom === digest) return;
          throw new Error('恢复目标已存在，不能覆盖');
        }
        await insert();
        await this.heads.add({
          saveId,
          ...head,
          formatVersion: FORMAT_VERSION,
          importedFrom: digest,
        });
      },
      floors,
    );
    return saveId;
  }

  async commit(
    saveId: string,
    expected: Head,
    parentId: string,
    turnId: string,
    data: FloorData,
    replacedId?: string | null,
  ): Promise<void> {
    // 在排队前固定候选与预期版本，避免调用方复用草稿时改变本次写入。
    const base = { ...expected };
    const snapshot = structuredClone(data);
    checkFloorValues(snapshot);
    await this.write(
      saveId,
      async (insert) => {
        const existing = await this.floors.get([saveId, turnId]);
        if (existing) {
          // 重试可能晚于回退或后续回合，已成功写入的候选不再移动指针。
          if (
            existing.parentId === parentId &&
            deepEqualVars((await this.hydrate(existing)).data, snapshot)
          )
            return;
          throw new Error('回合标识冲突，已有楼层与候选不一致');
        }
        const head = await this.checkHead(saveId, base);
        // 重抽沿原回复的父楼结算，比较版本时仍以当前选中的楼层为准。
        const parent = await this.floors.get([saveId, parentId]);
        if (!parent) throw new Error('本存档中没有指定的父楼');
        if (parent.data.contentId !== snapshot.contentId) throw new Error('存档内容版本不一致');
        // 比较和清理都在同一事务。前面的已提交判断优先，以免把幂等重试误报为草稿丢失。
        const draft = await this.checkedDraft(saveId, base, replacedId);
        if (draft && (draft.id === turnId || draft.id === replacedId)) {
          checkDraftBase(draft, parentId, base);
          if (draft.id === turnId && !deepEqualVars(draft.data, snapshot))
            throw new Error('已保存草稿与提交候选不一致');
          await this.drafts.delete(saveId);
        }
        await insert(head.revision + 1);
        await this.heads.put({ ...head, headId: turnId, revision: head.revision + 1 });
      },
      [{ id: turnId, parentId, saveId, data: snapshot }],
    );
  }

  async checkout(saveId: string, expected: Head, id: string): Promise<void> {
    const base = { ...expected };
    await this.write(saveId, async () => {
      const head = await this.checkHead(saveId, base);
      const target = await this.floors.get([saveId, id]);
      if (!target) throw new Error('本存档中没有指定的楼层');
      await this.hydrate(target);
      await this.heads.put({ ...head, headId: id, revision: head.revision + 1 });
    });
  }
}
