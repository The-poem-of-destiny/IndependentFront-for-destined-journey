/**
 * workshop-store.ts — 创意工坊**执行器**（Phase 1 / P1-3）
 *
 * 设计: docs/planning/2026-07-31-creative-workshop-compat-design.md D7/D8/D13/D15/D16/D17
 *
 * 职责与 asset-store 逐字同构: 一次安装/更新的**全部决策**（发哪些 uid、条目怎么转、
 * 哪些丢弃、与已装内容冲不冲、哪些条目被用户改过）已经由 `planInstall()` 这个纯同步
 * 函数定完了；本模块只做那件蠢而明显的事 —— **照单写行**。于是这里没有任何自己的
 * 转换逻辑，取而代之的是五条纪律:
 *
 * 1. **落库一律走既有唯一入口**。世界书经 `worldbook-store`、美化规则经
 *    `beautifier-store`，本模块**只**直写 `workshopProjects` 一张自己的表。
 *    伸手进别人的表就是第二个写入口，Phase 0/0b 的验收会当场作废。
 *
 * 2. **UID 由项目 ID 与条目名确定性生成**。跨机一致，不维护游标与数字号段。
 *
 * 3. **丢弃必须 loud**。`WorkshopBundle.notes`（客户端侧处置，如「载荷缺失，取自
 *    详情预览」）与 `InstallPlan.droppedNotes`（计划侧处置）**并进同一个数组**落进
 *    `WorkshopProject.droppedNotes`。任何一侧被吞掉，UI 上的处置计数就会少报。
 *    ⚠️ loud 不等于**报错**：note 分 `dropped` / `degraded` / `sideEffect` 三类，
 *    只有 `dropped` 配叫「未导入」，后两类是**装上了**之后的表现。
 *
 * 4. **冲突不自作主张（D15）**。`plan.conflicts` 非空时 `install()` **不提交**，
 *    返回 `needs_confirmation` + 冲突清单；UI 弹警告拿到用户确认后再调
 *    {@link useWorkshopStore.confirmInstall}。两段式是本模块对外接口的形状，
 *    不是可选项。
 *
 * 5. **网络失败不抛穿（D17）**。`workshop-client` 已经把一切变成判别联合；本模块
 *    把失败翻译成 `installState: 'broken'`（仅当该项目已在库）+ `status: 'failed'`
 *    回执。一次上游抽风不该冒泡成未捕获的 Promise rejection。
 *
 * 两条来源，一条管线: 网络安装与本地 `project-{id}.json` 导入只在「JSON 从哪来」
 * 上不同，汇合于 {@link WorkshopPrepared} → `commitInstall`。第二条并行管线就是
 * 第二套 uid 分配与第二套冲突判定。
 */
import { defineStore } from 'pinia';
import { computed, onScopeDispose, ref } from 'vue';
import { getDatabase } from '@engine/persistence/database';
import {
  getActivePackPayload,
  getPackRuntimeRevision,
  isProtectedContentInstalled,
  subscribePackRuntime,
} from '@engine/content/pack-runtime';
import {
  isWorkshopBeautifierRuleId,
  isWorkshopWorldBookRow,
} from '@engine/content/pack-policy-runtime';
import type { BeautifierRule, WorkshopProject } from '@engine/types/types';
import { planInstall } from '@engine/workshop/workshop-install-plan';
import { diffInstallPlan } from '@engine/workshop/workshop-diff';
import type { WorkshopUpdateDiff } from '@engine/workshop/workshop-diff';
import {
  normalizeWorkshopNotes,
  workshopBookId,
  workshopRuleId,
} from '@engine/workshop/workshop-types';
import type {
  BeautifierRuleDraft,
  InstallConflict,
  InstallPlan,
  InstallRegistry,
  WorkshopInstallInput,
} from '@engine/workshop/workshop-types';
import { discordAuthRevision } from '../lib/discord-auth-client';
import { fetchInstallInput, fetchProject } from '../lib/workshop-client';
import type { WorkshopBundle, WorkshopFailure } from '../lib/workshop-client';
import { useBeautifierStore } from './beautifier-store';
import { useWorldBookStore } from './worldbook-store';
import { afterCommit, detach } from './db-write';
import { syncNonFloorWorkshopTokens } from '../lib/workshop-enable';
import { forgetWorkshopCardAccess } from '../lib/workshop-card-permissions';

// ═══════════════════════════════════════════════════════════
// 常量与对外形状
// ═══════════════════════════════════════════════════════════

/**
 * 内容来自哪一侧。
 *
 * 曾经还有一支 `'local_file'`（本地 `project-xxx.json` 导入），2026-08-01 随该功能
 * 一并删除 —— 上游工坊页从来没有提供过下载入口，这条「离线后路」实际上没有起点。
 */
export type WorkshopSourceKind = WorkshopBundle['entriesSource'];

/**
 * 「算好了、还没写」的中间态 —— 两段式提交的载体。
 *
 * 保留 `input` 以便提交时重算当前已装条目的正文冲突与变更。
 */
export interface WorkshopPrepared {
  /** 预览、确认、提交须属于同一授权和同一次内容挂载。 */
  context: string;
  projectId: string;
  /** 喂给 `planInstall()` 的原始输入（详情 + 载荷合成，或本地文件解析结果） */
  input: WorkshopInstallInput;
  /** prepare 时算出的预览计划；提交时基于当前条目重算。 */
  plan: InstallPlan;
  /** 客户端侧处置记录（`WorkshopBundle.notes` / 本地导入溯源），必须并进 droppedNotes */
  sourceNotes: string[];
  entriesSource: WorkshopSourceKind;
}

/** 一次安装/更新的回执 */
export type WorkshopOutcome =
  | { status: 'installed'; project: WorkshopProject; plan: InstallPlan }
  /** D15: 有用户改过的条目将被覆盖 —— **尚未写任何一行**，等 UI 确认 */
  | { status: 'needs_confirmation'; prepared: WorkshopPrepared; conflicts: InstallConflict[] }
  | { status: 'failed'; error: WorkshopFailure };

/** prepare 阶段的判别联合（形状对齐 `WorkshopResult`，少一个 `fromCache`） */
export type WorkshopPrepareResult =
  { ok: true; prepared: WorkshopPrepared } | { ok: false; error: WorkshopFailure };

/** `checkUpdate()` 回执 */
export type WorkshopUpdateCheck =
  | { ok: true; project: WorkshopProject; hasUpdate: boolean }
  | { ok: false; error: WorkshopFailure };

function describeError(err: unknown): string {
  if (err instanceof Error && err.message) return err.message;
  if (typeof err === 'string' && err) return err;
  return '未知错误';
}

// ═══════════════════════════════════════════════════════════
// Store
// ═══════════════════════════════════════════════════════════

export const useWorkshopStore = defineStore('workshop', () => {
  /** 已装项目 —— Dexie `workshopProjects` 的响应式投影 */
  const diskProjects = ref<WorkshopProject[]>([]);
  const protectedLocked = ref(isProtectedContentInstalled() && !getActivePackPayload());
  /** 受保护内容包锁包期间隐藏已装工坊项目，待解锁恢复（保留可写 computed 兼容测试直写投影） */
  const projects = computed<WorkshopProject[]>({
    get: () => (protectedLocked.value ? [] : diskProjects.value),
    set: (next) => {
      diskProjects.value = next;
    },
  });
  onScopeDispose(
    subscribePackRuntime(() => {
      protectedLocked.value = isProtectedContentInstalled() && !getActivePackPayload();
    }),
  );
  /** init() 是否已**成功**完成；失败时保持 false，原因见 {@link initError} */
  const ready = ref(false);
  /**
   * 最近一次 init() 失败的原因（成功后清空）。
   *
   * 页面据此显示错误态，而不是永远停在「正在读取…」；读库失败也落在这里，
   * 不再伪装成「尚未安装」。
   */
  const initError = ref('');

  let initPromise: Promise<void> | null = null;

  // ── 启动 ────────────────────────────────────────────────

  /**
   * 启动流程，幂等（并发调用共用同一个 Promise）。
   *
   * 先初始化世界书与美化规则，再读取项目元数据。
   * 失败时记下 {@link initError} 并丢掉缓存的 Promise —— 下一次调用可以重试，
   * 而不是永远拿到同一个被拒绝的结果。
   */
  async function init(): Promise<void> {
    if (!initPromise) initPromise = doInit();
    return initPromise;
  }

  async function doInit(): Promise<void> {
    try {
      await useWorldBookStore().init();
      await useBeautifierStore().init();
      await hydrate();
      initError.value = '';
      ready.value = true;
    } catch (err) {
      initError.value = describeError(err);
      initPromise = null;
      throw err;
    }
  }

  /**
   * 从 Dexie 读全表填 ref。
   *
   * 读失败时**抛出**：吞掉错误会让页面把「读不出来」显示成「尚未安装」，
   * 而那是一句对装过项目的用户撒的谎。由 init() 统一收进 {@link initError}。
   */
  async function hydrate(): Promise<void> {
    diskProjects.value = await getDatabase().workshopProjects.toArray();
  }

  /** 本项目已装条目（按名称检测更新冲突）。 */
  function buildRegistry(projectId: string): InstallRegistry {
    const book = useWorldBookStore().getBook(workshopBookId(projectId));
    return { installed: isInstalled(projectId), existingEntries: book?.entries ?? [] };
  }

  // ── 读 ──────────────────────────────────────────────────

  function getProject(projectId: string): WorkshopProject | undefined {
    return projects.value.find((p) => p.id === projectId);
  }

  function isInstalled(projectId: string): boolean {
    return getProject(projectId) !== undefined;
  }

  // ── 计划（不写任何一行）────────────────────────────────

  /** 走网络取详情 + 载荷，出计划。失败时把已装项目置 `broken`，**不抛** */
  function currentContext() {
    return getPackRuntimeRevision() + '/' + discordAuthRevision.value;
  }
  function canCommit(context: string) {
    return !protectedLocked.value && context === currentContext();
  }

  async function prepareInstall(
    projectId: string,
    opts: { force?: boolean } = {},
  ): Promise<WorkshopPrepareResult> {
    const context = currentContext();
    if (!canCommit(context))
      return { ok: false, error: { kind: 'cancelled', message: '请先解锁内容包', url: '' } };
    const previous = getProject(projectId);
    const res = await fetchInstallInput(projectId, opts);
    if (!canCommit(context) || getProject(projectId) !== previous) {
      return { ok: false, error: { kind: 'cancelled', message: '已安装项目已变更', url: '' } };
    }
    if (!res.ok) {
      await markBroken(projectId);
      return { ok: false, error: res.error };
    }
    const bundle = res.data;
    let prepared: WorkshopPrepared;
    try {
      prepared = toPrepared(bundle.input, bundle.notes, bundle.entriesSource);
    } catch (err) {
      await markBroken(projectId);
      return {
        ok: false,
        error: { kind: 'malformed', message: describeError(err), url: '' },
      };
    }
    if (!prepared.plan.entries.length && !prepared.plan.rules.length) {
      const blockedOfficial = prepared.plan.droppedNotes.some(
        (n) => n.kind === 'dropped' && n.text.includes('官方保留 UID'),
      );
      return {
        ok: false,
        error: {
          kind: blockedOfficial ? 'malformed' : 'no_source',
          message: blockedOfficial
            ? '该项目仅包含受双块隔离拦截的官方保留条目，已拒绝安装。'
            : '当前版本没有世界书条目或支持的美化规则，未改动本机内容。',
          url: '',
        },
      };
    }
    return { ok: true, prepared };
  }

  function toPrepared(
    input: WorkshopInstallInput,
    sourceNotes: string[],
    entriesSource: WorkshopSourceKind,
  ): WorkshopPrepared {
    return {
      context: currentContext(),
      projectId: input.project.id,
      input,
      sourceNotes,
      entriesSource,
      plan: planInstall(input, buildRegistry(input.project.id)),
    };
  }

  // ── 提交（照单写行）────────────────────────────────────

  /** 等待事务锁时，另一页或本页的先前操作可能已变更安装状态。 */
  function sameRevision(before?: WorkshopProject, current?: WorkshopProject) {
    return (
      before?.installedAt === current?.installedAt &&
      before?.installedVersion === current?.installedVersion &&
      before?.updatedAt === current?.updatedAt
    );
  }

  /** 安装、更新和卸载共用事务，更新时同步存档选择。各 store 的视图只在事务成功后更新。 */
  function writeProject(projectId: string, change: () => Promise<void>) {
    const db = getDatabase();
    const previous = getProject(projectId);
    return db.transaction(
      'rw',
      db.worldBooks,
      db.beautifierRules,
      db.workshopProjects,
      db.saves,
      async () => {
        if (!sameRevision(previous, await db.workshopProjects.get(projectId)))
          throw new Error('安装状态已变更，请刷新后重试');
        await change();
      },
    );
  }

  async function commitInstall(
    prepared: WorkshopPrepared,
  ): Promise<{ project: WorkshopProject; plan: InstallPlan }> {
    const checkContext = () => {
      if (!canCommit(prepared.context)) throw new Error('授权或内容包已变更，请重新确认安装');
    };
    checkContext();
    // prepare 后条目可能被编辑过，提交前基于当前条目重算。
    const registry = buildRegistry(prepared.projectId);
    const previousEntryUids = (registry.existingEntries ?? []).map((e) => e.uid);
    const plan = planInstall(prepared.input, registry);
    const meta = prepared.input.project;
    const now = Date.now();

    const previous = getProject(meta.id);
    const row: WorkshopProject = {
      id: meta.id,
      rootProjectId: meta.rootProjectId,
      name: meta.name,
      description: meta.description,
      version: meta.version,
      authorName: meta.authorName,
      tags: [...meta.tags],
      coverUrl: meta.coverUrl,
      downloadUrl: meta.downloadUrl,
      fileSize: meta.fileSize,
      installState: 'installed',
      installedVersion: meta.version,
      // 重装/更新不重置「第一次装进来是什么时候」
      installedAt: previous?.installedAt ?? now,
      fetchedAt: now,
      // 预览来源只能说明完整性未知，不能算作丢失了一条内容。
      droppedNotes: normalizeWorkshopNotes([
        ...prepared.sourceNotes.map((text) =>
          prepared.entriesSource === 'detail_preview' ? { kind: 'degraded' as const, text } : text,
        ),
        ...plan.droppedNotes,
      ]),
      updatedAt: now,
    };
    if (prepared.plan.isUpdate !== plan.isUpdate) throw new Error('安装状态已变更，请重新确认');
    await writeProject(meta.id, async () => {
      checkContext();
      // 仅在事务提交后、各表发布新投影前撤掉旧权限，覆盖同版本重装。
      afterCommit(() => forgetWorkshopCardAccess(meta.id));
      await useWorldBookStore().upsertBook({
        id: plan.bookId,
        name: meta.name,
        partition: plan.partition,
        description: meta.description,
        entries: plan.entries,
        builtIn: false,
      });
      await replaceProjectRules(meta.id, plan.rules);
      await putProject(row);
      // 更新工坊项目时，同步非楼层存档中已完整启用该项目的条目集合，避免新增条目破坏全选判定。
      if (plan.isUpdate) {
        await syncUpdatedProjectInNonFloorSaves(
          meta.id,
          previousEntryUids,
          plan.entries.map((e) => e.uid),
          plan.rules.length > 0,
        );
      }
      checkContext();
    });
    // 异步触发远端资产同步，使新装工坊角色立绘在当次会话即可生效。
    void import('./asset-store')
      .then(({ useAssetStore }) => {
        if (canCommit(prepared.context)) return useAssetStore().syncRemoteAssets();
      })
      .catch((err) => {
        console.warn('[workshop-store] 安装后同步远端资产失败:', err);
      });
    // 楼层档在生成时按本档的项目选择解析当前安装内容，不另写全局开关。
    return { project: row, plan };
  }

  async function syncUpdatedProjectInNonFloorSaves(
    projectId: string,
    previousEntryUids: readonly string[],
    nextEntryUids: readonly string[],
    hasNextRules: boolean,
  ): Promise<void> {
    const db = getDatabase();
    const saves = await db.saves.toArray();
    for (const save of saves) {
      const current = save.metadata?.enabledWorldBookEntries;
      if (!Array.isArray(current) || current.length === 0) continue;
      const synced = syncNonFloorWorkshopTokens(
        current,
        projectId,
        previousEntryUids,
        nextEntryUids,
        hasNextRules,
      );
      if (synced.length === current.length && synced.every((v, i) => v === current[i])) continue;
      await db.saves.put({
        ...save,
        metadata: {
          ...save.metadata,
          enabledWorldBookEntries: synced,
        },
      });
    }
  }

  /**
   * 本项目的美化规则整体替换。
   *
   * 先删后写而不是只写: 上游新版本删掉的正则若不删，会永远留在美化库里，
   * 而它的 `autoEnable` 仍绑着这本书 —— 一条卸不掉也找不到出处的规则。
   *
   * 传空数组即「删光本项目规则」，卸载走的就是这一支。
   */
  async function replaceProjectRules(
    projectId: string,
    rules: BeautifierRuleDraft[],
  ): Promise<void> {
    const beautifier = useBeautifierStore();
    const prefix = workshopRuleId(projectId, '');
    const keep = new Set(rules.map((r) => r.id));
    const stale = beautifier.userRules.filter((r) => r.id.startsWith(prefix) && !keep.has(r.id));
    for (const rule of stale) {
      await beautifier.deleteRule(rule.id);
    }
    // BeautifierRuleDraft = Omit<BeautifierRule, 'locked'>，locked 是运行时计算字段
    await beautifier.upsertRules(rules as BeautifierRule[]);
  }

  async function putProject(row: WorkshopProject): Promise<void> {
    const clean = detach(row);
    await getDatabase().workshopProjects.put(clean);
    afterCommit(() => {
      const idx = diskProjects.value.findIndex((p) => p.id === clean.id);
      if (idx >= 0) diskProjects.value[idx] = clean;
      else diskProjects.value.push(clean);
    });
  }

  /** 查更新或标记断网不得重建已卸载的项目，也不得覆盖等待期间装上的新版。 */
  async function updateStatus(
    previous: WorkshopProject,
    status: Pick<WorkshopProject, 'installState'> &
      Partial<Pick<WorkshopProject, 'version' | 'fetchedAt'>>,
  ) {
    const db = getDatabase();
    return db.transaction('rw', db.workshopProjects, async () => {
      const current = await db.workshopProjects.get(previous.id);
      if (!current || !sameRevision(previous, current)) return;
      const row = { ...current, ...status, updatedAt: Date.now() };
      await putProject(row);
      return row;
    });
  }

  /** 上游取不到时的收场（D17）：已装项目标 `broken`；没装过则什么都不做 */
  async function markBroken(projectId: string): Promise<void> {
    const previous = getProject(projectId);
    if (!previous || previous.installState === 'broken') return;
    await updateStatus(previous, { installState: 'broken' });
  }

  // ── 对外动作 ────────────────────────────────────────────

  /**
   * 安装或更新（走网络）。
   *
   * 有冲突且未 `force` 时**不写任何一行**，返回 `needs_confirmation`；
   * UI 弹警告后调 {@link confirmInstall} 提交同一个 `prepared`。
   */
  async function install(
    projectId: string,
    opts: { force?: boolean; refresh?: boolean } = {},
  ): Promise<WorkshopOutcome> {
    const prep = await prepareInstall(projectId, { force: opts.refresh === true });
    if (!prep.ok) return { status: 'failed', error: prep.error };
    return settle(prep.prepared, opts.force === true);
  }

  /** 用户在覆盖警告上点了确认（D15）—— 无条件提交 */
  async function confirmInstall(prepared: WorkshopPrepared): Promise<WorkshopOutcome> {
    return settle(prepared, true);
  }

  async function settle(prepared: WorkshopPrepared, force: boolean): Promise<WorkshopOutcome> {
    if (!force && prepared.plan.conflicts.length > 0) {
      return { status: 'needs_confirmation', prepared, conflicts: prepared.plan.conflicts };
    }
    try {
      const { project, plan } = await commitInstall(prepared);
      return { status: 'installed', project, plan };
    } catch (err) {
      // 落库炸了（配额 / IndexedDB 不可用）—— 同样不抛穿
      return {
        status: 'failed',
        error: { kind: 'malformed', message: `安装写入失败：${describeError(err)}`, url: '' },
      };
    }
  }

  /**
   * 卸载：删书 + 删规则 + 删项目行。
   *
   * UID 内含项目身份，残留存档引用不会误命中其他项目。
   */
  async function uninstall(projectId: string): Promise<boolean> {
    if (!isInstalled(projectId) && !useWorldBookStore().getBook(workshopBookId(projectId))) {
      return false;
    }
    await writeProject(projectId, async () => {
      afterCommit(() => forgetWorkshopCardAccess(projectId));
      await useWorldBookStore().deleteBook(workshopBookId(projectId));
      await replaceProjectRules(projectId, []);
      await getDatabase().workshopProjects.delete(projectId);
      afterCommit(() => {
        diskProjects.value = diskProjects.value.filter((p) => p.id !== projectId);
      });
    });
    return true;
  }

  /**
   * 清空本机已安装的全部创意工坊内容（世界书、美化规则、项目元数据）。
   * 用于退出 Discord、切换绑定账号或卸载受保护内容包时的防残留清理。
   */
  async function purgeAllInstalledProjects(): Promise<void> {
    const db = getDatabase();
    await db.transaction('rw', db.worldBooks, db.beautifierRules, db.workshopProjects, async () => {
      const books = await db.worldBooks.toArray();
      const workshopBookIds = books.filter((b) => isWorkshopWorldBookRow(b)).map((b) => b.id);
      if (workshopBookIds.length > 0) await db.worldBooks.bulkDelete(workshopBookIds);

      const rules = await db.beautifierRules.toArray();
      const workshopRuleIds = rules
        .filter((r) => isWorkshopBeautifierRuleId(r.id))
        .map((r) => r.id);
      if (workshopRuleIds.length > 0) await db.beautifierRules.bulkDelete(workshopRuleIds);

      await db.workshopProjects.clear();
    });
    forgetWorkshopCardAccess(null);
    diskProjects.value = [];
    await useWorldBookStore().hydrate?.();
    await useBeautifierStore().hydrate?.();
  }

  /**
   * 拉一次上游元数据，刷新版本对比与 `fetchedAt`（不下载载荷、不写内容）。
   *
   * 版本只做**串比对**不解析（D13）—— 上游 version 是自由填的字符串。
   */
  async function checkUpdate(
    projectId: string,
    opts: { force?: boolean } = {},
  ): Promise<WorkshopUpdateCheck> {
    const previous = getProject(projectId);
    if (!previous) {
      return { ok: false, error: { kind: 'malformed', message: '该项目尚未安装', url: '' } };
    }
    const res = await fetchProject(projectId, opts);
    // 等待网络时，玩家可能已返回扩展管理并卸载，不能把旧元数据写回去。
    if (getProject(projectId) !== previous) {
      return { ok: false, error: { kind: 'cancelled', message: '已安装项目已变更', url: '' } };
    }
    if (!res.ok) {
      await markBroken(projectId);
      return { ok: false, error: res.error };
    }
    const meta = res.data.project;
    const hasUpdate = meta.version !== previous.installedVersion;
    // 标签决定创角时是核心还是附加项目。名称、标签等随实际安装内容一起切换。
    const row = await updateStatus(previous, {
      version: meta.version,
      installState: hasUpdate ? 'update_available' : 'installed',
      fetchedAt: Date.now(),
    });
    if (!row)
      return { ok: false, error: { kind: 'cancelled', message: '已安装项目已变更', url: '' } };
    return { ok: true, project: row, hasUpdate };
  }

  /**
   * 「这一版会改什么」（B3）—— 拿**已经算好的计划**对库里的现状比一次。
   *
   * 刻意接受 `WorkshopPrepared` 而不是 projectId: 面板要预告的必须是**用户马上要
   * 提交的那一份**。重新拉一次详情再算，中间上游又发了一版的话，预告的和提交的
   * 就不是同一批内容了 —— 而这个面板存在的全部意义就是「所见即所提交」。
   *
   * 不发请求、不写库。
   */
  function previewUpdate(prepared: WorkshopPrepared): WorkshopUpdateDiff {
    const book = useWorldBookStore().getBook(workshopBookId(prepared.projectId));
    const beautifier = useBeautifierStore();
    const prefix = workshopRuleId(prepared.projectId, '');
    const existingRules = beautifier.userRules.filter((r) => r.id.startsWith(prefix));
    return diffInstallPlan(prepared.plan, book?.entries ?? [], existingRules);
  }

  return {
    projects,
    ready,
    initError,
    previewUpdate,
    init,
    hydrate,
    getProject,
    isInstalled,
    prepareInstall,
    commitInstall,
    install,
    confirmInstall,
    uninstall,
    purgeAllInstalledProjects,
    checkUpdate,
  };
});
