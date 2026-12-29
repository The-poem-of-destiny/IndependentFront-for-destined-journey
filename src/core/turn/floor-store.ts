import { isProtectedTurnRuntime, scrubProtectedRuntime } from './protected-runtime';
import Dexie, { type Table } from 'dexie';
import { hashMediaBytes } from '../assets/media-hash';
import { deepEqualVars } from '../ejs/ejs-vars-diff';
import { withSaveWriteLock } from '../state/state-write-queue';
import {
  checkFloorRecord,
  checkFloorValues,
  checkJournal,
  prepareFloorBackup,
  parseFloorBackup,
} from './floor-backup';
import { withFloorMedia, type FloorMedia } from './floor-media';
import { floorDiagnostics, journalDiagnostics } from './diagnostics';
import { row as fields } from './actions/shared';
import { floorNotices, type FloorNotice } from './floor-notices';
import { floorWorkshopSelection } from './creation';
import { storyVisualProfiles, type TurnVisualProfile } from './visual-profile';

/** 已结算的完整快照。运行状态与正文一起恢复，切换分支时不重放操作。 */
export type FloorData = {
  creation?: import('./creation').CreatedRole;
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
/** 附着在楼层的独立记录。编辑记录不改变剧情指针或楼层快照。 */
export type JournalEntry = {
  id: string;
  saveId: string;
  floorId: string;
  kind: 'discussion' | 'normal' | 'large';
  createdAt: number;
  text: string;
  input?: string;
  hidden?: boolean;
  covers?: string[];
  metrics?: Record<string, unknown>;
  status?: 'pending' | 'failed' | 'done';
  error?: string;
  sourceIds?: string[];
  pluginId?: string;
  hideCovered?: boolean;
  manual?: boolean;
  /** 每次尝试都生成新标识。页面关闭后只允许显式接管超时任务。 */
  claim?: { id: string; expiresAt: number };
};
const CLAIM_MS = 3 * 60_000;
const occupied = '总结任务仍在运行，请稍后重试';
class SummaryConflict extends Error {}

function ownsClaim(current: JournalEntry | undefined, pending: JournalEntry) {
  return (
    current?.status === 'pending' &&
    current.claim &&
    current.claim.id === pending.claim?.id &&
    current.claim.expiresAt > Date.now()
  );
}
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
type FloorSummary = Omit<Floor, 'data'> & {
  kind: 'local' | 'story' | 'opening';
  data: Pick<FloorData, 'input' | 'text'>;
};
type Message = FloorSummary & {
  data: Pick<FloorData, 'input' | 'text' | 'raw' | 'contentId' | 'creation'>;
  presentation?: {
    choices?: unknown[];
    notices?: FloorNotice[];
    visualProfiles?: Record<string, TurnVisualProfile>;
    location?: string;
    summary?: string;
    createdAt?: number;
    changeCount?: number;
    hp?: number;
    maxHp?: number;
    clock?: string;
  };
  sequence?: number;
};
type Snapshot = Pick<Floor, 'id' | 'saveId'> &
  Pick<FloorData, 'runtime' | 'stat' | 'operations'> & { requestId?: string };
type StoredRequest = { saveId: string; id: string; request: unknown };
export type FloorNotes = Record<string, unknown>;
type StoredHead = Head & {
  notes?: FloorNotes;
  saveId: string;
  formatVersion: number;
  updatedAt: number;
  importedFrom?: string;
};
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

function presentationOf(floor: Floor): Message['presentation'] {
  const { kind, correction, refreshedReport, report } = floor.data.runtime;
  if (
    floor.parentId === null ||
    kind === 'local' ||
    (correction && !refreshedReport) ||
    !report ||
    typeof report !== 'object' ||
    Array.isArray(report)
  )
    return;
  const { location, summary } = report as Record<string, unknown>;
  const presentation: NonNullable<Message['presentation']> = {};
  if (typeof location === 'string') presentation.location = location;
  if (typeof summary === 'string') presentation.summary = summary;
  return Object.keys(presentation).length ? presentation : undefined;
}

function message(row: Floor | Message): Message {
  const {
    id,
    saveId,
    parentId,
    data: { input, text, raw, contentId, creation },
  } = row;
  if ('kind' in row) return row;
  const kind =
    parentId === null ? 'opening' : row.data.runtime.kind === 'local' ? 'local' : 'story';
  let presentation = presentationOf(row);
  if (kind === 'story' && /<char_info\b/i.test(text)) {
    presentation = { ...presentation, visualProfiles: storyVisualProfiles(row.data.runtime, text) };
  }
  const { createdAt, changes, correction, refreshedReport, report, choices } = row.data.runtime;
  const options = ((!correction || refreshedReport) && fields(report).choices) || choices;
  if (kind !== 'local' && Array.isArray(options) && options.length)
    presentation = { ...presentation, choices: options };
  if (kind !== 'opening') {
    const notices = floorNotices(row.data);
    if (notices.length) presentation = { ...presentation, notices };
  }
  if (typeof createdAt === 'number' && Number.isFinite(createdAt)) {
    const health = fields(fields(row.data.stat.主角).生命值);
    const max = fields(health.上限);
    const clock = fields(row.data.stat.世界).时间;
    presentation = {
      ...presentation,
      createdAt,
      ...(typeof clock === 'string' ? { clock } : {}),
      ...(typeof health.当前 === 'number' ? { hp: health.当前 } : {}),
      ...(typeof max._基础 === 'number' && typeof max.额外 === 'number'
        ? { maxHp: Math.max(0, max._基础 + max.额外) }
        : {}),
      ...(Array.isArray(changes) ? { changeCount: changes.length } : {}),
    };
  }
  return {
    id,
    saveId,
    parentId,
    kind,
    data: { input, text, raw, contentId, ...(creation ? { creation } : {}) },
    ...(presentation ? { presentation } : {}),
  };
}

function summarize({ id, saveId, parentId, kind, data: { text, input } }: Message): FloorSummary {
  return { id, saveId, parentId, kind, data: { text, input } };
}

/** 单楼和整档共用还原规则。快照与请求均须为本楼独占的内存副本。 */
function restoreFloor(row: Message, snapshot?: Snapshot, stored?: StoredRequest): Floor {
  if (!snapshot) throw new Error('存档缺少楼层快照');
  const { id, saveId, parentId, data, presentation } = row;
  const { stat, runtime, operations } = snapshot;
  if (presentation?.location !== undefined || presentation?.summary !== undefined) {
    const report = { ...(runtime.report as Record<string, unknown>) };
    if (typeof presentation.location === 'string') report.location = presentation.location;
    if (typeof presentation.summary === 'string') report.summary = presentation.summary;
    runtime.report = report;
  }
  if (snapshot.requestId) {
    if (!stored) throw new Error('存档缺少原始请求');
    runtime.request = stored.request;
  }
  return { id, saveId, parentId, data: { ...data, stat, runtime, operations } };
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
  for (const floor of rows) {
    // 进入写事务前归一化私有副本，幂等重试也与实际落盘内容对照。
    if (isProtectedTurnRuntime(floor.data.runtime)) {
      floor.data.runtime = scrubProtectedRuntime(floor.data.runtime);
    }
    const {
      id,
      saveId,
      data: { stat, runtime, operations },
    } = floor;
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
    // 报告中的显示字段仅存于轻量消息行。加载完整楼层时再恢复原有报告形状。
    const presentation = presentationOf(floor);
    if (presentation) {
      const report = { ...(runtime.report as Record<string, unknown>) };
      for (const key of Object.keys(presentation)) delete report[key];
      snapshot.runtime = { ...snapshot.runtime, report };
    }
    snapshots.push(snapshot);
  }
  return { snapshots, requests };
}

/** 楼层以档内 turnId 为主键。只有当前叙事楼可原位编辑或重算。 */
export class FloorStore {
  private readonly db: Dexie;
  private readonly heads: Table<StoredHead, string>;
  private readonly floors: Table<Floor | Message, [string, string]>;
  private readonly snapshots: Table<Snapshot, [string, string]>;
  private readonly requests: Table<StoredRequest, [string, string]>;
  private readonly drafts: Table<FloorDraft, string>;
  private readonly journals: Table<JournalEntry, [string, string]>;

  constructor(name = 'pod-if-turn-floors') {
    this.db = new Dexie(name);
    this.db.version(1).stores({ heads: 'saveId', floors: '[saveId+id], saveId' });
    // v1 的完整行保持原样。新楼将消息和结算状态按同一复合主键分开，读历史只加载目标快照。
    this.db
      .version(2)
      .stores({ snapshots: '[saveId+id], saveId', requests: '[saveId+id], saveId', drafts: '' });
    this.db.version(3).stores({ journals: '[saveId+id], saveId' });
    this.heads = this.db.table('heads');
    this.floors = this.db.table('floors');
    this.snapshots = this.db.table('snapshots');
    this.requests = this.db.table('requests');
    this.drafts = this.db.table('drafts');
    this.journals = this.db.table('journals');
  }

  close(): void {
    this.db.close();
  }

  private write(
    saveId: string,
    action: (insert: (firstSequence?: number, replace?: boolean) => Promise<void>) => Promise<void>,
    rows: Floor[] = [],
  ): Promise<void> {
    return withSaveWriteLock(saveId, async () => {
      // 摘要计算不占用 IndexedDB 事务，仍遵循同档写入顺序。
      const { snapshots, requests } = await split(rows);
      const insert = async (firstSequence = 0, replace = false) => {
        const messages = rows.map((row, i) => ({ ...message(row), sequence: firstSequence + i }));
        if (replace) {
          await this.floors.bulkPut(messages);
          await this.snapshots.bulkPut(snapshots);
        } else {
          await this.floors.bulkAdd(messages);
          await this.snapshots.bulkAdd(snapshots);
        }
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
    const snapshot = await this.snapshots.get([row.saveId, row.id]);
    const stored = snapshot?.requestId
      ? await this.requests.get([row.saveId, snapshot.requestId])
      : undefined;
    return restoreFloor(row, snapshot, stored);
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
          updatedAt: Date.now(),
        });
      },
      [{ id: ROOT_ID, parentId: null, saveId, data: snapshot }],
    );
  }

  /** floors 包含所有分支，当前对话只沿 floor 的父链读取。 */
  async read(
    saveId: string,
  ): Promise<
    | { head: Head; floor: Floor; floors: Floor[]; journal?: JournalEntry[]; notes?: FloorNotes }
    | undefined
  > {
    return this.db.transaction(
      'r',
      [this.heads, this.floors, this.snapshots, this.requests, this.journals],
      async () => {
        const head = await this.getHead(saveId);
        if (!head) return undefined;
        // 只有整档备份和删除复核需要所有分支。四张表各查一次本档索引，避免逐楼发出请求。
        const [rows, snapshots, requests, journal] = await Promise.all([
          this.floors.where('saveId').equals(saveId).toArray(),
          this.snapshots.where('saveId').equals(saveId).toArray(),
          this.requests.where('saveId').equals(saveId).toArray(),
          this.journals.where('saveId').equals(saveId).sortBy('createdAt'),
        ]);
        const byFloor = new Map(snapshots.map((s) => [s.id, s]));
        const byRequest = new Map(requests.map((r) => [r.id, r]));
        const used = new Set<string>();
        const floors = orderedRows(rows).map((row) => {
          if (!('kind' in row)) return row;
          const snapshot = byFloor.get(row.id);
          const stored = snapshot?.requestId ? byRequest.get(snapshot.requestId) : undefined;
          // 重抽会复用同一份落盘请求，只为重复引用复制对象。
          if (stored && used.has(stored.id))
            return restoreFloor(row, snapshot, structuredClone(stored));
          if (stored) used.add(stored.id);
          return restoreFloor(row, snapshot, stored);
        });
        const floor = floors.find((row) => row.id === head.headId);
        if (!floor) throw new Error('存档缺少活动楼层');
        return {
          head: pointer(head),
          ...(head.notes ? { notes: head.notes } : {}),
          floor,
          floors,
          ...(journal.length ? { journal } : {}),
        };
      },
    );
  }

  /** 只读目录。其他格式的存档由各自的读取器管理。 */
  private async orderedHeads() {
    return (await this.heads.toArray())
      .filter((head) => head.formatVersion === FORMAT_VERSION)
      .sort((a, b) => a.updatedAt - b.updatedAt);
  }

  /** 首页只读存档指针，避免为「继续」加载每个存档的正文和快照。 */
  async saveIndex() {
    return (await this.orderedHeads()).map(({ saveId, updatedAt }) => ({ id: saveId, updatedAt }));
  }

  async creation(saveId: string) {
    return (await this.floors.get([saveId, ROOT_ID]))?.data.creation;
  }

  /** 查看单个历史楼层，不加载整棵分支或改动指针。 */
  async floor(saveId: string, id: string) {
    return this.db.transaction('r', [this.floors, this.snapshots, this.requests], async () => {
      const row = await this.floors.get([saveId, id]);
      return row ? this.hydrate(row) : undefined;
    });
  }

  /** 同一档的阅读状态、命名和标记不挤占剧情楼层。在事务内合并其他面板的新标记。 */
  async annotate(saveId: string, expected: Head, change: (notes: FloorNotes) => void) {
    const base = pointer(expected);
    let saved: FloorNotes = {};
    await this.write(saveId, async () => {
      const head = await this.checkHead(saveId, base);
      const notes = head.notes ?? {};
      change(notes);
      checkFloorValues(notes);
      saved = JSON.parse(JSON.stringify(notes)) as FloorNotes;
      await this.heads.put({ ...head, notes: saved });
    });
    return saved;
  }

  async list() {
    return this.db.transaction('r', this.heads, this.floors, async () => {
      const heads = await this.orderedHeads();
      const rows = await this.floors.bulkGet(heads.map((h) => [h.saveId, h.headId]));
      const roots = await this.floors.bulkGet(heads.map((h) => [h.saveId, ROOT_ID]));
      return heads.map((h, i) => {
        const row = rows[i];
        const creation = roots[i]?.data.creation;
        return {
          saveId: h.saveId,
          updatedAt: h.updatedAt,
          characterName: creation?.name,
          workshopEntries:
            creation || h.notes?.workshopEntries !== undefined
              ? floorWorkshopSelection(creation, h.notes)
              : undefined,
          ...(Array.isArray(h.notes?.enabledPluginIds)
            ? {
                enabledPluginIds: h.notes.enabledPluginIds.filter(
                  (id): id is string => typeof id === 'string',
                ),
              }
            : {}),
          ...(h.notes?.pluginHardened === true ? { pluginHardened: true } : {}),
          name:
            typeof h.notes?.name === 'string' && h.notes.name.trim()
              ? h.notes.name
              : creation?.name,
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
      [this.heads, this.floors, this.snapshots, this.requests, this.journals],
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
        const journal = journalDiagnostics(await this.journal(saveId, [...seen]));
        return { format: 'pod-if-turn-diagnostics', version: 1, floors: floors.reverse(), journal };
      },
    );
  }

  /** 指定目标仅用于预览，不切换指针。备用分支只返回摘要。 */
  async branch(saveId: string, id?: string) {
    return (await this.turnBranch(saveId, { id }))?.view;
  }

  /** 重抽与重算在同一事务里取当前回复和父楼视图。只投影一次历史，不把回复混入父楼上下文。 */
  async turnBranch(saveId: string, from: 'parent' | { id?: string } = {}) {
    return this.db.transaction(
      'r',
      [this.heads, this.floors, this.snapshots, this.requests],
      async () => {
        const head = await this.getHead(saveId);
        if (!head) return undefined;
        const rows = orderedRows(await this.floors.where('saveId').equals(saveId).toArray());
        const byId = new Map(rows.map((row) => [row.id, row]));
        const active = byId.get(head.headId);
        if (!active) throw new Error('存档缺少活动楼层');
        const id = from === 'parent' ? active.parentId : from.id;
        const target = byId.get(id ?? head.headId);
        if (!target) {
          throw new Error(from === 'parent' ? '存档父链损坏' : '本存档中没有指定的楼层');
        }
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
        // 旧版轻量行没有视觉投影。仅补读包含人物卡的本分支旧楼，绝不回写档案。
        const missing = history.filter(
          (m) =>
            m.kind === 'story' &&
            !m.presentation?.visualProfiles &&
            /<char_info\b/i.test(m.data.text),
        );
        if (missing.length) {
          const stored = await this.snapshots.bulkGet(missing.map((m) => [saveId, m.id]));
          missing.forEach((m, index) => {
            const snapshot = stored[index];
            if (snapshot)
              m.presentation = {
                ...m.presentation,
                visualProfiles: storyVisualProfiles(snapshot.runtime, m.data.text),
              };
          });
        }
        const view = {
          head: pointer(head),
          ...(head.notes ? { notes: head.notes } : {}),
          floor: await this.hydrate(target),
          history: history.reverse(),
          floors: rows.map((row) => summarize(message(row))),
        };
        const reply =
          from === 'parent' && active !== target ? await this.hydrate(active) : view.floor;
        return { view, reply };
      },
    );
  }

  /** 预览、重抽和当前分支都按调用方已读到的整条父链过滤。 */
  async journal(saveId: string, branchIds: string[]): Promise<JournalEntry[]> {
    const ids = new Set(branchIds);
    if (!ids.size) return [];
    return this.journals
      .where('saveId')
      .equals(saveId)
      .filter((entry) => ids.has(entry.floorId) && (entry.covers ?? []).every((id) => ids.has(id)))
      .sortBy('createdAt');
  }

  /** 编辑只修改已完成的总结文本，保留来源、消耗与附着楼。 */
  async editSummary(entry: JournalEntry, text: string, expected: Head): Promise<void> {
    if (entry.kind === 'discussion' || (entry.status ?? 'done') !== 'done' || entry.hidden)
      throw new Error('只可编辑当前显示的已完成总结');
    if (!text.trim()) throw new Error('总结不能为空');
    await this.putJournal({ ...entry, text: text.trim() }, expected, entry);
  }

  /** 对页面交给我们的记录逐条核对旧值。任何一条过期都不能只改半页。 */
  async setJournalVisibility(
    entries: JournalEntry[],
    hidden: boolean,
    expected: Head,
  ): Promise<void> {
    if (!entries.length) return;
    const before = structuredClone(entries);
    const saveId = before[0].saveId;
    const base = pointer(expected);
    if (
      before.some((e) => e.saveId !== saveId || (e.status ?? 'done') !== 'done') ||
      new Set(before.map((e) => e.id)).size !== before.length
    )
      throw new Error('请选择同一存档中已完成的不同记录');
    await this.write(saveId, async () => {
      await this.checkHead(saveId, base);
      const view = await this.branch(saveId);
      if (!view) throw new Error('存档不存在');
      const parents = new Map(view.history.map((row) => [row.id, row.parentId]));
      checkJournal(before, saveId, parents);
      const current = await this.journals.bulkGet(before.map((e) => [saveId, e.id]));
      if (!deepEqualVars(current, before)) throw new Error('记录已变化，本页未修改，请重新读取');
      const changes = before.filter((e) => !!e.hidden !== hidden).map((e) => ({ ...e, hidden }));
      if (changes.length) await this.journals.bulkPut(changes);
    });
  }

  /** 即使两个页面为相同计划分配了不同记录 ID，只有仍匹配原始分支记录的一个能领取。 */
  async claimSummary(
    entry: JournalEntry,
    expected: Head,
    basis: JournalEntry[],
    retry?: JournalEntry,
    source?: Floor,
  ) {
    const pending: JournalEntry = {
      ...entry,
      claim: { id: crypto.randomUUID(), expiresAt: Date.now() + CLAIM_MS },
    };
    try {
      await this.putJournal(pending, expected, retry ?? null, {
        basis,
        source: !entry.manual && !retry ? source : undefined,
      });
    } catch (error) {
      // 正常并发下另一页已经领取，不需要再用失败提示打断玩家。
      if (!entry.manual && !retry && error instanceof SummaryConflict) return;
      throw error;
    }
    return pending;
  }

  async renewSummary(pending: JournalEntry): Promise<void> {
    const { saveId, id } = pending;
    await this.write(saveId, async () => {
      const current = await this.journals.get([saveId, id]);
      if (!current?.claim || !ownsClaim(current, pending))
        throw new Error('总结任务已过期或已被接管');
      current.claim.expiresAt = Date.now() + CLAIM_MS;
      await this.journals.put(current);
    });
  }

  /** 生成任务以 pending 记录作比较凭据，避免另一个页面先删除或完成后又写回。 */
  async putJournal(
    entry: JournalEntry,
    expected: Head,
    previous?: JournalEntry | null,
    plan?: { basis: JournalEntry[]; source?: Floor },
  ): Promise<void> {
    const candidate = structuredClone(entry);
    const { saveId, id } = candidate;
    const base = pointer(expected);
    const before = structuredClone(previous);
    const basis = structuredClone(plan?.basis);
    await this.write(saveId, async () => {
      const current = await this.journals.get([saveId, id]);
      const finishing =
        before?.claim && (candidate.status === 'done' || candidate.status === 'failed');
      const view = await this.branch(saveId, finishing ? candidate.floorId : undefined);
      if (!view) throw new Error('存档不存在');
      if (finishing && before) {
        // 收尾只写原任务所属的不可变分支，不能因剧情推进或切回兄弟楼而永久悬挂。
        if (
          !ownsClaim(current, before) ||
          candidate.claim ||
          !deepEqualVars(current, { ...before, claim: current?.claim })
        )
          throw new Error('总结任务已过期或已被接管');
      } else {
        // 自动规划可能跨过多次推进。只接受仍在当前父链且未被改写的原楼，
        // 同一事务下仍以整条当前分支核对记录、占用和覆盖范围。
        if (plan?.source && candidate.claim && view.head.revision !== base.revision) {
          if (
            candidate.floorId !== plan.source.id ||
            !view.history.some((row) => row.id === candidate.floorId) ||
            !deepEqualVars(await this.floor(saveId, candidate.floorId), plan.source)
          )
            throw new SummaryConflict('总结所在分支或原文已变化');
        } else {
          await this.checkHead(saveId, base);
        }
        if (current?.claim && current.claim.expiresAt > Date.now()) throw new Error(occupied);
        if (before !== undefined && !deepEqualVars(current ?? null, before))
          throw new Error('讨论或总结已变化，请重新读取');
      }
      const parents = new Map(view.history.map((row) => [row.id, row.parentId]));
      checkJournal([candidate], saveId, parents);
      if (candidate.claim) {
        if (!basis || !candidate.pluginId || candidate.claim.id === current?.claim?.id)
          throw new Error('请重新领取总结任务');
        const scope = (items: JournalEntry[]) =>
          items.filter((e) => e.pluginId === candidate.pluginId && e.kind !== 'discussion');
        const actual = scope(await this.journal(saveId, [...parents.keys()]));
        if (!deepEqualVars(actual, scope(basis)))
          throw new SummaryConflict('总结计划已变化，请重新读取');
        if (
          actual.some(
            (e) =>
              e.id !== candidate.id &&
              e.status === 'pending' &&
              e.claim &&
              e.claim.expiresAt > Date.now(),
          )
        )
          throw new SummaryConflict(occupied);
        if (
          actual.some(
            (e) =>
              e.id !== candidate.id &&
              e.kind === candidate.kind &&
              !(candidate.manual && e.hidden) &&
              deepEqualVars(e.covers, candidate.covers) &&
              deepEqualVars(e.sourceIds, candidate.sourceIds),
          )
        )
          throw new SummaryConflict('本范围已有总结或未完成的任务，请先检查记录');
      }
      if (current && deepEqualVars(current, candidate)) return;
      if (
        current?.kind === 'normal' &&
        (current.status ?? 'done') === 'done' &&
        current.text !== candidate.text
      ) {
        // 共用父楼可能被另一个分支的大总结引用。隐藏、待重试的下游记录也仍保留来源。
        const dependent = await this.journals
          .where('saveId')
          .equals(saveId)
          .filter((e) => e.kind === 'large' && !!e.sourceIds?.includes(id))
          .first();
        if (dependent)
          throw new Error(
            '此普通总结已被大总结引用，请先删除关联的大总结。其他分支也可能保留引用。',
          );
      }
      if (
        current &&
        (current.floorId !== candidate.floorId ||
          current.kind !== candidate.kind ||
          current.createdAt !== candidate.createdAt ||
          current.pluginId !== candidate.pluginId ||
          current.manual !== candidate.manual ||
          !deepEqualVars(current.covers, candidate.covers) ||
          !deepEqualVars(current.sourceIds, candidate.sourceIds))
      )
        throw new Error('不能改变讨论或总结的来源');
      if (
        candidate.sourceIds?.length &&
        (!current ||
          candidate.claim ||
          (current.status === 'pending' && candidate.status !== 'failed'))
      ) {
        const sources = await this.journals.bulkGet(
          candidate.sourceIds.map((source) => [saveId, source]),
        );
        if (
          sources.some(
            (source) => !source || source.kind !== 'normal' || !parents.has(source.floorId),
          )
        )
          throw new Error('总结来源缺失或不属于本分支');
        checkJournal([candidate, ...sources], saveId, parents);
      }
      await this.journals.put(candidate);
    });
  }

  async removeJournal(
    saveId: string,
    id: string,
    expected: Head,
    previous?: JournalEntry,
  ): Promise<void> {
    const base = pointer(expected);
    const before = structuredClone(previous);
    await this.write(saveId, async () => {
      await this.checkHead(saveId, base);
      const current = await this.journals.get([saveId, id]);
      if (!current) return;
      if (current.claim && current.claim.expiresAt > Date.now()) throw new Error(occupied);
      if (before && !deepEqualVars(current, before))
        throw new Error('讨论或总结已变化，请重新读取');
      const view = await this.branch(saveId);
      if (!view!.history.some((row) => row.id === current.floorId))
        throw new Error('记录不属于本分支');
      await this.journals.delete([saveId, id]);
    });
  }

  async readDraft(saveId: string): Promise<FloorDraft | undefined> {
    return this.drafts.get(saveId);
  }

  /** 组装和限流等待期间其他页面仍可推进，发送前须在同一次只读事务里核对版本和草稿。 */
  async checkedDraft(saveId: string, expected: Head, replacedId?: string | null) {
    const base = pointer(expected);
    return this.db.transaction('r', this.heads, this.drafts, async () => {
      await this.checkHead(saveId, base);
      return this.matchingDraft(saveId, base, replacedId);
    });
  }

  /** 写入口已在各自的事务中核对版本。过期草稿只供查阅，不阻塞新回合。 */
  private async matchingDraft(saveId: string, expected: Head, replacedId?: string | null) {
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
    checkFloorRecord(candidate);
    await this.write(saveId, async () => {
      if (!(await this.floors.get([saveId, candidate.parent]))) throw new Error('存档缺少草稿父楼');
      if (await this.floors.get([saveId, candidate.id])) throw new Error('该回合已提交');
      const previous = await this.matchingDraft(saveId, candidate.expected, replacedId);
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
    const { backup, original, view: payload } = await prepareFloorBackup(this, saveId);
    if (
      original.sceneImages.some(
        (image) => image.status === 'queued' || image.status === 'generating',
      )
    )
      throw new Error('本档仍有进行中的插画，请先打开存档完成或取消出图。');
    // 文件仅用于核验导出结果。并发修改必须与脱敏前读取的本机快照对照。
    const parents = new Set(payload.floors.map((row) => row.parentId));
    return {
      backup,
      floors: payload.floors.length,
      branches: payload.floors.filter((row) => !parents.has(row.id)).length,
      images: original.sceneImages.length,
      storedImages: original.sceneImages.filter(
        (image) => image.status === 'done' && !image.blobDropped,
      ).length,
      appearances: original.characterAppearances.length,
      async verify(saved: string) {
        if (saved !== backup) throw new Error('所选文件与本次备份不一致，请选择刚下载的文件。');
        await parseFloorBackup(saved);
        return (store: FloorStore) =>
          store.removeChecked(
            saveId,
            payload.head,
            payload.floors,
            original,
            payload.journal,
            payload.notes,
          );
      },
    };
  }

  private removeChecked(
    saveId: string,
    expected: Head,
    floors: Floor[],
    media: FloorMedia,
    journal?: JournalEntry[],
    notes?: FloorNotes,
  ): Promise<void> {
    return withFloorMedia(saveId, { remove: media }, (apply) =>
      this.write(saveId, async () => {
        await this.checkHead(saveId, expected);
        await this.requireNoDraft(saveId);
        // 同名档被删除后重建可能恰好有相同版本。连非活动分支也必须能由备份还原。
        const current = await this.read(saveId);
        if (!deepEqualVars(current?.floors, floors)) {
          throw new Error('楼层与备份不一致，请重新预检存档。');
        }
        if (!deepEqualVars(current?.notes, notes))
          throw new Error('存档标记与备份不一致，请重新预检存档。');
        if (!deepEqualVars(current?.journal, journal))
          throw new Error('讨论或总结与备份不一致，请重新预检存档。');
        await this.floors.where('saveId').equals(saveId).delete();
        await this.snapshots.where('saveId').equals(saveId).delete();
        await this.requests.where('saveId').equals(saveId).delete();
        await this.journals.where('saveId').equals(saveId).delete();
        await this.drafts.delete(saveId);
        await apply();
        await this.heads.delete(saveId);
      }),
    );
  }

  /** 仅接纳已校验的楼层备份。同一份备份再次导入时保留恢复后新增的进度。 */
  async restore(json: string): Promise<string> {
    const { saveId, head, floors, digest, journal, notes, media } = await parseFloorBackup(json);
    await withFloorMedia(
      saveId,
      { restore: media ?? { sceneImages: [], characterAppearances: [] } },
      (apply) =>
        this.write(
          saveId,
          async (insert) => {
            const previous = await this.getHead(saveId);
            if (previous) {
              if (previous.importedFrom === digest) return;
              throw new Error('恢复目标已存在，不能覆盖');
            }
            await insert();
            if (journal.length) await this.journals.bulkAdd(journal);
            await apply();
            await this.heads.add({
              saveId,
              ...head,
              formatVersion: FORMAT_VERSION,
              updatedAt: Date.now(),
              importedFrom: digest,
              ...(notes ? { notes } : {}),
            });
          },
          floors,
        ),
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
        const draft = await this.matchingDraft(saveId, base, replacedId);
        if (draft && (draft.id === turnId || draft.id === replacedId)) {
          checkDraftBase(draft, parentId, base);
          if (draft.id === turnId && !deepEqualVars(draft.data, snapshot))
            throw new Error('已保存草稿与提交候选不一致');
          await this.drafts.delete(saveId);
        }
        await insert(head.revision + 1);
        // 只在正文真正落库时消费这次发出的告知。重试、修正和恢复草稿也经过同一事务。
        // 消费的楼层告知按分支归档到 pluginNotesArchive，保证回退或重新生成回到父楼时仍可重放。
        const sent = fields(snapshot.runtime.selection).pluginNotes;
        if (snapshot.runtime.kind === 'story' && Array.isArray(sent) && sent.length) {
          const selected = new Map(sent.map(fields).map((note) => [note.id, note]));
          const matchesSelected = (note: Record<string, unknown>) => {
            const { id, pluginId, text } = note;
            const selectedNote = typeof id === 'string' && selected.get(id);
            return (
              !!selectedNote && selectedNote.pluginId === pluginId && selectedNote.text === text
            );
          };
          const archive = Array.isArray(head.notes?.pluginNotesArchive)
            ? head.notes.pluginNotesArchive.map(fields)
            : [];
          let archiveChanged = false;
          for (let i = 0; i < archive.length; i += 1) {
            const item = archive[i];
            if (!matchesSelected(item)) continue;
            const consumed = Array.isArray(item.consumedBy)
              ? item.consumedBy.filter((cid): cid is string => typeof cid === 'string')
              : [];
            if (!consumed.includes(turnId)) {
              archive[i] = { ...item, consumedBy: [...consumed, turnId] };
              archiveChanged = true;
            }
          }
          if (Array.isArray(head.notes?.pluginNotes)) {
            const remaining: unknown[] = [];
            for (const note of head.notes.pluginNotes) {
              const entry = fields(note);
              if (!matchesSelected(entry)) {
                remaining.push(note);
                continue;
              }
              if (typeof entry.floorId === 'string' && entry.floorId) {
                const existingIdx = archive.findIndex(
                  (item) =>
                    item.id === entry.id &&
                    item.pluginId === entry.pluginId &&
                    item.floorId === entry.floorId &&
                    item.text === entry.text,
                );
                if (existingIdx >= 0) {
                  const consumed = Array.isArray(archive[existingIdx].consumedBy)
                    ? (archive[existingIdx].consumedBy as unknown[]).filter(
                        (cid): cid is string => typeof cid === 'string',
                      )
                    : [];
                  if (!consumed.includes(turnId)) {
                    archive[existingIdx] = {
                      ...archive[existingIdx],
                      consumedBy: [...consumed, turnId],
                    };
                    archiveChanged = true;
                  }
                } else {
                  archive.push({ ...entry, consumedBy: [turnId] });
                  archiveChanged = true;
                }
              }
            }
            head.notes.pluginNotes = remaining;
          }
          if (archiveChanged && head.notes) {
            head.notes.pluginNotesArchive = archive;
          }
        }
        await this.heads.put({
          ...head,
          headId: turnId,
          revision: head.revision + 1,
          updatedAt: Date.now(),
        });
      },
      [{ id: turnId, parentId, saveId, data: snapshot }],
    );
  }

  /** 消息、快照和版本一起更新，原楼号、顺序、标记与分支指针不变。 */
  async replaceReply(expected: Head, floor: Floor) {
    const base = pointer(expected);
    const candidate = structuredClone(floor);
    const { saveId, id, parentId, data } = candidate;
    checkFloorValues(data);
    await this.write(
      saveId,
      async (insert) => {
        const head = await this.checkHead(saveId, base);
        await this.matchingDraft(saveId, base, null);
        const current = await this.floors.get([saveId, id]);
        if (
          !current ||
          id !== head.headId ||
          !parentId ||
          parentId !== current.parentId ||
          message(current).kind !== 'story' ||
          data.runtime.kind !== 'story' ||
          current.data.contentId !== data.contentId ||
          current.data.input !== data.input
        )
          throw new Error('只能修改当前叙事回复');
        // 回退到旧楼时它可能是多个分支的共同历史，改写后子楼快照将失去对应的父状态。
        if (
          await this.floors
            .where('saveId')
            .equals(saveId)
            .filter((entry) => entry.parentId === id)
            .first()
        )
          throw new Error('此楼已有后续回复或操作，无法原位修改');
        await insert('sequence' in current ? current.sequence : 0, true);
        // 旧档可能保存过仅供阅读的润色文本，不能让它继续遮住编辑后的原文。
        if (current.data.raw !== data.raw) {
          const rewrites = fields(head.notes?.rewrites);
          if (current.data.text !== data.text || rewrites[id]) {
            // 旧总结不再替代用户改过的正文。保留记录供查看，撤销仍在读取旧文的任务。
            await this.journals
              .where('saveId')
              .equals(saveId)
              .filter((entry) => entry.kind !== 'discussion' && !!entry.covers?.includes(id))
              .modify((entry) => {
                if (entry.status === 'pending') {
                  delete entry.claim;
                  entry.status = 'failed';
                  entry.error = '正文已修改，请重新总结';
                } else if (entry.status !== 'failed') entry.hidden = true;
              });
          }
          delete rewrites[id];
        }
        await this.heads.put({ ...head, revision: head.revision + 1, updatedAt: Date.now() });
      },
      [candidate],
    );
  }

  async checkout(saveId: string, expected: Head, id: string): Promise<void> {
    const base = { ...expected };
    await this.write(saveId, async () => {
      const head = await this.checkHead(saveId, base);
      const target = await this.floors.get([saveId, id]);
      if (!target) throw new Error('本存档中没有指定的楼层');
      await this.hydrate(target);
      await this.heads.put({
        ...head,
        headId: id,
        revision: head.revision + 1,
        updatedAt: Date.now(),
      });
    });
  }
}
