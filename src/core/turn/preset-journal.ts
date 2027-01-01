import { z } from 'zod';
import { stripStoryBackgrounds } from '../story/story-backgrounds';
import type { FloorStore, JournalEntry } from './floor-store';
import type { TurnClient, TurnView } from './session';
import type { CardPrompt, PromptPlugin, PromptTrace } from './prompt/types';
import { selectLore } from './prompt/world';
import { creationLore } from './prompt/creation-lore';
import { activeRole, scopedCardPrompt, withoutWorkshopSnapshots } from './creation';
import { createMacros } from './prompt/macros';
import { applyNsfwMode, filterNsfwMessages, nsfwEnabled } from '../content/nsfw-filter';
import { runPresetPlugin } from './preset-plugin';
import { TransportError, type TurnRequest } from './transport';
import { outputToolSchema } from './output-tool';
import { deepEqualVars } from '../ejs/ejs-vars-diff';

export type JournalProjection = {
  hiddenIds: string[];
  injections: { id: string; depth: number; content: string }[];
  discussions: { id: string; input: string; text: string }[];
};
const projection = z.object({
  hiddenIds: z.array(z.string()),
  injections: z.array(
    z.object({ id: z.string(), depth: z.number().int().min(0).max(10000), content: z.string() }),
  ),
});

/** 所有需要阅读历史的功能使用同一份润色文本，原始回复和结算依据始终保留。 */
export function readingHistory(view: TurnView) {
  const rewrites = view.notes?.rewrites;
  if (!rewrites || typeof rewrites !== 'object') return view.history;
  return view.history.map((entry) => {
    const text = (rewrites as Record<string, unknown>)[entry.id];
    if (entry.kind !== 'story' || typeof text !== 'string' || !text.trim()) return entry;
    const plain = text.replace(
      /<(?=\/?(?:updatevariable|jsonpatch|gametxt|\w+_output|\w+_body)\b)/gi,
      '＜',
    );
    return { ...entry, data: { ...entry.data, text, raw: '<gametxt>' + plain + '</gametxt>' } };
  });
}

function rowsFor(view: TurnView) {
  return readingHistory(view)
    .filter((m) => m.kind !== 'local' && !m.data.creation)
    .map(({ id, kind, data }) => ({
      id,
      kind,
      input: data.input,
      text: stripStoryBackgrounds(data.text),
      raw: data.raw,
    }));
}
function belongsTo(plugin: PromptPlugin, entry: JournalEntry) {
  return entry.pluginId === plugin.definition.id && (entry.status ?? 'done') === 'done';
}
function recordsFor(log: JournalEntry[], plugin: PromptPlugin) {
  return log
    .filter((e) => belongsTo(plugin, e) && e.kind !== 'discussion')
    .map(({ id, kind, text, covers, hidden, sourceIds, hideCovered }) => ({
      id,
      kind,
      text,
      covers,
      hidden,
      sourceIds,
      hideCovered,
    }));
}

/** 归档回填只在同分支、同一预设插件内生效。讨论默认不进入任何剧情请求。 */
export async function projectJournal(
  store: FloorStore,
  view: TurnView,
  plugin: PromptPlugin,
  discussion: boolean,
) {
  const result: JournalProjection = { hiddenIds: [], injections: [], discussions: [] };
  if (!discussion && !plugin.background) return result;
  const log = await store.journal(
    view.floor.saveId,
    view.history.map((m) => m.id),
  );
  if (discussion) {
    result.discussions = log
      .filter((e) => belongsTo(plugin, e) && !e.hidden && e.kind === 'discussion')
      .map(({ id, input, text }) => ({ id, input: input ?? '', text }));
  }
  if (plugin.background) {
    const records = recordsFor(log, plugin);
    if (records.length) {
      const rows = rowsFor(view);
      const projected = projection.parse(
        await runPresetPlugin(plugin.definition, 'summaryHistory', {
          rows,
          records,
          options: plugin.options,
        }),
      );
      const covered = new Set(records.filter((r) => !r.hidden).flatMap((r) => r.covers ?? []));
      if (
        projected.hiddenIds.some((id) => !covered.has(id)) ||
        projected.injections.some((i) => !records.some((r) => r.id === i.id && !r.hidden))
      )
        throw new Error('总结与当前分支不匹配');
      Object.assign(result, projected);
    }
  }
  return result;
}

const task = z.object({
  kind: z.enum(['normal', 'large']),
  covers: z.array(z.string()).min(1),
  sourceIds: z.array(z.string()).optional(),
  hideCovered: z.boolean(),
  messages: z
    .array(z.object({ role: z.enum(['system', 'user', 'assistant']), content: z.string() }))
    .min(1),
  stream: z.boolean().optional(),
  stop: z.array(z.string()).optional(),
  sampling: z
    .object({
      temperature: z.number().min(0).max(2).optional(),
      maxTokens: z.number().int().positive().optional(),
      reasoningEffort: z.enum(['minimal', 'low', 'medium', 'high']).optional(),
    })
    .optional(),
  outputTool: outputToolSchema.optional(),
});
export type SummaryMode = 'normal' | 'large';
const summaryResult = z.object({ text: z.string().trim().min(1).max(1048576) });
/** 重试保留已经发生的消耗。累计用量中不把某一次未知的字段当成零。 */
function asBackground(metrics: Record<string, unknown>, previous?: Record<string, unknown>) {
  const prior = Number(previous?.backgroundRequests ?? 0);
  const count = Number(metrics.mainRequests ?? 1);
  const current = metrics.usage as Record<string, unknown> | undefined;
  const old = previous?.usage as Record<string, unknown> | undefined;
  const usage =
    prior === 0
      ? current
      : count === 0
        ? old
        : Object.fromEntries(
            Object.entries(current ?? {}).flatMap(([key, value]) => {
              const before = old?.[key];
              return typeof value === 'number' && typeof before === 'number'
                ? [[key, before + value]]
                : [];
            }),
          );
  return { ...metrics, mainRequests: 0, backgroundRequests: prior + count, usage };
}

// 后台任务按本次材料独立扫描。深度注入、状态投影和剧情记忆不进入资料槽，不改变主线黏性。
function summaryBackground(
  card: CardPrompt,
  text: string,
  explicit: boolean,
  overrides: ReadonlyMap<number, string>,
) {
  const trace: PromptTrace = {
    seed: 0,
    preset: card.preset,
    active: [],
    sources: [],
    estimatedTokens: 0,
    omittedMessages: 0,
    reads: [],
    writes: [],
    random: [],
  };
  const expand = createMacros(card, {}, trace);
  const { selected } = selectLore(
    // 含动态模板的资料依赖剧情当时的状态。不能传出源码或以今日状态代算旧事。
    card.lore.filter(
      (e) =>
        (explicit || !e.nsfw) &&
        e.position !== 4 &&
        e.id !== card.projection &&
        !e.content.includes('<%'),
    ),
    [text],
    {},
    (id, source) => expand(id, applyNsfwMode(source, explicit)),
    [],
    { location: '', recentText: text },
  );
  selected.sort((a, b) => b.entry.order - a.entry.order).reverse();
  const group = (position: 0 | 1) =>
    selected
      .filter((s) => s.entry.position === position)
      .map((s) => {
        const override = overrides.get(s.entry.id);
        return override !== undefined ? applyNsfwMode(override, explicit) : s.content;
      })
      .filter(Boolean)
      .join('\n');
  return {
    ...card.profile,
    worldBefore: group(0),
    worldAfter: group(1),
  };
}

/** 后台任务有独立的待处理记录。中断只能由玩家明确重试，不能隐式重复计费。 */
export async function summarizeBranch(
  store: FloorStore,
  view: TurnView,
  client: TurnClient,
  signal: AbortSignal,
  manual?: SummaryMode,
  retry?: JournalEntry,
  entries: readonly import('../types/types').WorldBookEntry[] = [],
  canClaim: () => boolean = () => true,
) {
  const card = client.preset?.prompt;
  const plugin = card?.plugin;
  if (signal.aborted) return;
  if (!card || !plugin?.background) {
    if (manual || retry) throw new Error('请先在预设中启用分层总结');
    return;
  }
  await client.preset?.ensureCurrent?.();
  const saveId = view.floor.saveId;
  const log = await store.journal(
    saveId,
    view.history.map((m) => m.id),
  );
  const problem = log.find(
    (e) =>
      e.pluginId === plugin.definition.id &&
      e.kind !== 'discussion' &&
      (e.status === 'pending' || e.status === 'failed'),
  );
  if (problem && !retry) {
    if (manual) throw new Error('请先处理上一次未完成的总结');
    return;
  }
  const existing = retry && log.find((e) => e.id === retry.id);
  if (existing?.claim && existing.claim.expiresAt > Date.now())
    throw new Error('总结任务仍在运行，请稍后重试');
  if (
    retry &&
    (!existing ||
      existing.kind === 'discussion' ||
      existing.pluginId !== plugin.definition.id ||
      !['failed', 'pending'].includes(existing.status ?? '') ||
      existing.claim?.id !== retry.claim?.id ||
      !deepEqualVars(existing, { ...retry, ...(existing.claim ? { claim: existing.claim } : {}) }))
  )
    throw new Error('总结记录已变化，请重新读取');
  // 剧情已向前推进时，重试只读取原领取时已存在的楼层，不能把后来几楼也算进旧任务。
  const history = retry
    ? view.history.slice(0, view.history.findIndex((row) => row.id === retry.floorId) + 1)
    : view.history;
  const ids = new Set(history.map((row) => row.id));
  const records = recordsFor(
    log.filter((e) => ids.has(e.floorId)),
    plugin,
  );
  const input = {
    rows: rowsFor({ ...view, history }),
    records,
    options: plugin.options,
    manual: retry ? (retry.manual ? retry.kind : undefined) : manual,
  };
  let plan = await runPresetPlugin(plugin.definition, 'summary', {
    ...input,
    canQueryBackground: true,
  });
  const query = z
    .object({ backgroundQuery: z.string().max(4194304) })
    .strict()
    .safeParse(plan);
  if (query.success) {
    const base =
      retry && retry.floorId !== view.floor.id ? await store.branch(saveId, retry.floorId) : view;
    if (!base) throw new Error('总结所在楼层已不存在，请重新读取');
    const extra = await client.supplements?.(base, query.data.backgroundQuery, signal, {});
    signal.throwIfAborted();
    const creation = withoutWorkshopSnapshots(
      activeRole(history[0]?.data.creation, base.floor.data.runtime.meta),
      extra?.workshopCoreName,
    );
    // 只查静态资料。人物开关与正文一致，不能按当前时间替过去的核心展开日期宏。
    const scoped = scopedCardPrompt(card, creation);
    const overrides = new Map<number, string>();
    const ignored = new Set(extra?.excludedLore);
    const lore = creation
      ? creationLore(
          scoped.lore,
          { ...creation, core: undefined },
          entries,
          {},
          extra?.creationOverrides,
          overrides,
        )
      : scoped.lore;
    const explicit = client.preset
      ? client.preset.snapshot.explicit === true && nsfwEnabled()
      : nsfwEnabled();
    const background = summaryBackground(
      { ...scoped, lore: lore.filter((e) => !ignored.has(e.id)) },
      query.data.backgroundQuery,
      explicit,
      overrides,
    );
    plan = await runPresetPlugin(plugin.definition, 'summary', { ...input, background });
  }
  if (!plan) {
    if (manual || retry) throw new Error('当前分支没有足够的可总结内容');
    return;
  }
  const parsed = task.safeParse(plan);
  if (!parsed.success) throw new Error('预设返回的总结计划或工具参数不完整');
  const next = parsed.data;
  if (
    retry &&
    (retry.kind !== next.kind ||
      !deepEqualVars(next.covers, retry.covers) ||
      !deepEqualVars(next.sourceIds, retry.sourceIds))
  )
    throw new Error('原总结范围已变化，请删除旧任务后重新生成');
  if (signal.aborted) return;
  const { endpointId, endpointRevision } = client.sampling;
  const request: TurnRequest = {
    model: client.model,
    provider: client.provider,
    sampling: {
      ...(card.backgroundSampling ?? card.sampling),
      ...next.sampling,
      endpointId,
      endpointRevision,
    },
    messages: filterNsfwMessages(next.messages, nsfwEnabled()),
    outputTool: next.outputTool,
    stop: next.stop,
    contextLimit: Math.min(card.context, client.context ?? card.context),
    stream: next.stream ?? card.stream,
    legacySource: false,
  };
  const taskEntry: JournalEntry = {
    id: retry?.id ?? crypto.randomUUID(),
    saveId,
    floorId: retry?.floorId ?? view.floor.id,
    createdAt: retry?.createdAt ?? Date.now(),
    pluginId: plugin.definition.id,
    kind: next.kind,
    manual: retry ? retry.manual : !!manual,
    status: 'pending',
    text: '',
    covers: next.covers,
    hideCovered: next.hideCovered,
    ...(next.sourceIds ? { sourceIds: next.sourceIds } : {}),
    ...(existing?.metrics ? { metrics: existing.metrics } : {}),
  };
  // 规划期间可能切到了别的存档，原档的版本不会体现这次切换。
  if (!canClaim()) return;
  const pending = await store.claimSummary(taskEntry, view.head, log, existing, view.floor);
  if (!pending) return;
  const controller = new AbortController();
  const cancel = () => controller.abort();
  signal.addEventListener('abort', cancel, { once: true });
  const check = async () => {
    await client.preset?.ensureCurrent?.();
    await store.renewSummary(pending);
  };
  // 正常长请求和限流队列都续期，页面退出后无人续期的任务才允许显式接管。
  const heartbeat = setInterval(() => {
    void store.renewSummary(pending).catch(cancel);
  }, 30_000);
  let metrics: Record<string, unknown> | undefined;
  try {
    if (signal.aborted) throw new Error('总结已取消');
    const response = await client.transport(request, controller.signal, () => {}, check);
    metrics = asBackground(response.metrics, existing?.metrics);
    if (controller.signal.aborted) throw new Error('总结已取消');
    await client.preset?.ensureCurrent?.();
    const result = summaryResult.parse(
      await runPresetPlugin(plugin.definition, 'summaryResult', {
        raw: response.raw,
        kind: next.kind,
        options: plugin.options,
      }),
    );
    if (signal.aborted) throw new Error('总结已取消');
    await client.preset?.ensureCurrent?.();
    if (controller.signal.aborted) throw new Error('总结已取消');
    const completed: JournalEntry = { ...taskEntry, status: 'done', text: result.text, metrics };
    await store.putJournal(completed, view.head, pending);
    return completed;
  } catch (e) {
    if (e instanceof TransportError && e.metrics)
      metrics = asBackground(e.metrics, existing?.metrics);
    const error = signal.aborted
      ? '总结已取消'
      : e instanceof TransportError
        ? e.message
        : '总结未完成，请检查预设或回复格式';
    await store.putJournal(
      { ...taskEntry, status: 'failed', error, ...(metrics ? { metrics } : {}) },
      view.head,
      pending,
    );
    if (!signal.aborted) throw new Error(error);
  } finally {
    clearInterval(heartbeat);
    signal.removeEventListener('abort', cancel);
  }
}
