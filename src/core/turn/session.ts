import { isProtectedTurnRuntime, scrubProtectedRuntime } from './protected-runtime';
import type { FloorData, FloorDraft, FloorStore, Head } from './floor-store';
import { promptVisualProfiles, type TurnVisualProfile } from './visual-profile';
import type { TurnRequest, TurnTransport } from './transport';
import type { PromptPlugin, PromptTrace, TemplateState } from './prompt/types';
import { assemblePrompt, type TurnSupplements } from './prompt';
import { CommittedHistory } from './prompt/history-cache';
import { hashMediaBytes } from '../assets/media-hash';
import { giftInput, type GiftIntent } from './gift';
import { discussionText, editedReply, historyText } from './settle';
import { TransportError } from './transport';
import { runPresetPlugin } from './preset-plugin';
import { projectJournal, readingHistory } from './preset-journal';
import { z } from 'zod';
import { advanceFloorThreads } from './floor-plot-threads';
import { replay, type ReplayRules } from './replay';
import {
  applyFloorEdit,
  type EditDraft,
  applyLocalAction,
  type LocalAction,
  battleFloor,
} from './actions';
import { runBattleStep, type BattleCommand, type BattleHost } from './combat/battle';
import { ensureBattleContent, floorBattle } from './combat/checkpoint';
import { deepEqualVars } from '../ejs/ejs-vars-diff';
import { checkFloorValues } from './floor-backup';
import { compilePreset, presetVersion, type PresetSelection } from './preset-adapter';
import { applyPresetPatch, stripProtectedPatchPlaintext } from './preset-config';
import { parsePreset } from './presets';
import { row } from './actions/shared';
import { settleFloorEvents, type EventState } from './event-receipt';
import { nsfwEnabled } from '../content/nsfw-filter';
import { getActivePackPayload } from '../content/pack-runtime';

export type TurnClient = Omit<TurnRequest, 'messages'> & {
  supplements?: (
    parent: TurnView,
    input: string,
    signal: AbortSignal,
    replay: false | { selection?: TurnSelection; eventState?: EventState },
  ) => Promise<
    TurnSupplements & {
      eventState?: EventState;
      selection?: TurnSelection;
      /** 只在本次游戏会话内复核原作品授权，不进楼层和草稿。 */
      workshopAuthorized?: () => boolean;
    }
  >;
  transport: TurnTransport;
  context?: number;
  preset?: PresetSelection;
};
export type TurnStage = 'prepare' | 'generate' | 'settle' | 'save';
export type TurnOutcome =
  | { status: 'saved'; id: string }
  | { status: 'cancelled' }
  | { status: 'draft'; draft: FloorDraft; persisted: boolean };
export type TurnMode = 'next' | 'resample' | 'rebuild';
export type TurnView = NonNullable<Awaited<ReturnType<FloorStore['branch']>>>;

/** 重抽只需复用选中记忆的顺序与玩家已授权的单次告知，不保存内容包正文。 */
const turnSelection = z.object({
  memoryIds: z.array(z.string()),
  pluginNotes: z.array(z.object({ id: z.string(), pluginId: z.string(), text: z.string() })),
});
type TurnSelection = z.infer<typeof turnSelection>;
type SavedPrompt = {
  protectedContent?: boolean;
  eventState?: EventState;
  selection?: TurnSelection;
  gift?: GiftIntent;
  explicit?: boolean;
  request: TurnRequest;
  sources: PromptTrace;
  template: TemplateState;
  presetSnapshot?: PresetSelection['snapshot'];
};
type TurnInput = {
  gift?: GiftIntent;
  saveId: string;
  expected: Head;
  client: TurnClient;
  input: string;
  mode: TurnMode;
  signal: AbortSignal;
  retry?: FloorDraft;
  onStage?: (stage: TurnStage) => void;
  onVisualProfiles?: (profiles: Record<string, TurnVisualProfile>) => void;
  onText?: (raw: string) => void;
};
type Prepared = {
  parent: TurnView;
  draft: FloorDraft;
  base: FloorData;
  prompt: SavedPrompt;
  workshopAuthorized?: () => boolean;
};

type WorkshopSnapshot = {
  prompts: NonNullable<TurnSupplements['workshopPrompts']>;
  authorized: () => boolean;
};

function checkWorkshop(authorized?: () => boolean) {
  if (authorized && !authorized()) throw new Error('工坊背景资料授权已变化，请重新组装');
}

function seed() {
  return crypto.getRandomValues(new Uint32Array(1))[0];
}

function message(error: unknown) {
  return error instanceof Error ? error.message : '回合处理失败';
}

/** 兼容旧库中未带 replaces 的已保存草稿，不能把未落盘的 null 误读成自身 id。 */
function draftTarget(draft: FloorDraft): string | null {
  return draft.replaces === undefined ? draft.id : draft.replaces;
}

function attempt(expected: Head, parent: string, input: string, retry?: FloorDraft): FloorDraft {
  return {
    expected: { ...expected },
    parent,
    input,
    raw: '',
    stage: 'prepare',
    id: crypto.randomUUID(),
    replaces: retry ? draftTarget(retry) : null,
  };
}

function savedPrompt(runtime: Record<string, unknown> | undefined): SavedPrompt {
  const { request, sources, template, presetSnapshot, gift, eventState, selection, explicit } =
    (runtime ?? {}) as Partial<SavedPrompt>;
  if (
    !request ||
    !sources ||
    !template ||
    !Array.isArray(request.messages) ||
    (!request.messages.length && !isProtectedTurnRuntime(runtime ?? {})) ||
    !Number.isInteger(sources.seed) ||
    !request.messages.every(
      (m) => m && ['user', 'assistant', 'system'].includes(m.role) && typeof m.content === 'string',
    )
  )
    throw new Error('未保留完整请求，请重新组装');
  const saved = turnSelection.optional().safeParse(selection);
  if (!saved.success) throw new Error('记忆或插件记录不完整，请重新组装');
  return {
    request,
    sources,
    template,
    ...(runtime?.protectedContent === true ? { protectedContent: true } : {}),
    ...(typeof explicit === 'boolean' ? { explicit } : {}),
    ...(presetSnapshot ? { presetSnapshot } : {}),
    ...(eventState ? { eventState } : {}),
    ...(gift ? { gift } : {}),
    ...(saved.data ? { selection: saved.data } : {}),
  };
}

/** 保护包只保存复原请求所需的版本、随机种子和摘要，不将提示正文、官方默认设定明文或临时宏写进草稿和备份。 */
function forStorage(prompt: SavedPrompt): SavedPrompt {
  if (!isProtectedTurnRuntime(prompt)) return prompt;
  const request: TurnRequest = { ...prompt.request, messages: [] };
  delete request.outputTool;
  delete request.stop;
  return {
    ...(scrubProtectedRuntime(prompt) as SavedPrompt),
    request,
    ...(prompt.presetSnapshot
      ? {
          presetSnapshot: {
            ...prompt.presetSnapshot,
            protected: true,
            patch: prompt.presetSnapshot.personalPreset
              ? prompt.presetSnapshot.patch
              : stripProtectedPatchPlaintext(prompt.presetSnapshot.patch),
          },
        }
      : {}),
  };
}

/** 所有写入都以开始时看到的指针为条件。网络、模板和规则计算不占用存档事务。 */
export class TurnSession {
  private readonly history = new CommittedHistory();
  // 普通预设也须复核原授权。受保护预设额外用原背景重建请求，草稿修正与重抽换编号仍能复用。
  private readonly workshop = new Map<string, WorkshopSnapshot>();
  constructor(
    private readonly store: FloorStore,
    private readonly rules: ReplayRules,
  ) {}

  private async read(saveId: string, expected: Head, id?: string) {
    const view = await this.store.branch(saveId, id);
    if (!view || view.head.headId !== expected.headId || view.head.revision !== expected.revision)
      throw new Error('存档已变化，请重新读取后再操作');
    if (view.floor.data.contentId !== this.rules.contentId)
      throw new Error('原卡或规则版本已变化，请使用匹配版本打开存档');
    return view;
  }

  async battle(
    saveId: string,
    expected: Head,
    command: BattleCommand,
    host?: BattleHost,
    options: {
      ensureCurrent?: () => Promise<unknown>;
      endpointId?: string;
      signal?: AbortSignal;
    } = {},
  ) {
    const { signal } = options;
    const { floor, history } = await this.read(saveId, expected);
    await this.store.checkedDraft(saveId, expected, null);
    signal?.throwIfAborted();
    const base = { ...floor.data, creation: history[0]?.data.creation };
    const result = await runBattleStep(base, command, host);
    const data = battleFloor(floor.data, result);
    if (this.rules.protectedContent) data.runtime.protectedContent = true;
    // 空串表示跟随默认连接，不能用战前剧情绑定的旧连接替代。
    if (options.endpointId !== undefined) data.runtime.endpointId = options.endpointId;
    await options.ensureCurrent?.();
    if (command.kind === 'start')
      await this.store.commit(saveId, expected, floor.id, crypto.randomUUID(), data, null, signal);
    else await this.store.replaceBattle(expected, { ...floor, data }, signal);
  }

  async prepare(args: TurnInput): Promise<Prepared> {
    const { saveId, expected, input, client, mode, retry } = args;
    const card = client.preset?.prompt ?? this.rules.prompt;
    if (!card) throw new Error('没有可用的原卡预设');
    const current = await this.read(saveId, expected);
    const reply = current.floor;
    let parent = current;
    if (retry) {
      if (!deepEqualVars(retry.expected, expected) || retry.data)
        throw new Error('当前草稿无法重新生成');
      parent = await this.read(saveId, expected, retry.parent);
    } else if (mode !== 'next') {
      if (!reply.parentId || reply.data.runtime.kind !== 'story')
        throw new Error('仅叙事回复可以重抽或重新组装');
      parent = await this.read(saveId, expected, reply.parentId);
    }
    const base = parent.floor.data;
    const battle = floorBattle(base);
    ensureBattleContent(battle);
    if (battle && (battle.phase !== 'pending' || card.discussion))
      throw new Error('请先完成独立战斗并确认战报，或回到战前');
    const original = mode === 'resample';
    const journal =
      card.plugin && (card.plugin.background || card.discussion)
        ? await projectJournal(this.store, parent, card.plugin, !!card.discussion)
        : undefined;
    if (!original && this.rules.presetFromPack && !client.preset)
      throw new Error('尚未加载内容包预设');
    const draft = attempt(
      expected,
      parent.floor.id,
      retry?.input ?? (original ? reply.data.input : input.trim()),
      retry,
    );
    const { endpointId, endpointRevision } = client.sampling;
    const connection = {
      ...(endpointId !== undefined ? { endpointId } : {}),
      ...(endpointRevision !== undefined ? { endpointRevision } : {}),
    };
    const sampling: Record<string, unknown> = { ...card.sampling, ...connection };
    const context = Math.min(card.context, client.context ?? card.context);
    let prompt: SavedPrompt;
    let background: WorkshopSnapshot | undefined;
    const workshopKey = ({ request, sources }: SavedPrompt) =>
      JSON.stringify([saveId, parent.floor.id, request.wire?.fingerprint, sources.seed]);
    if (original) {
      prompt = structuredClone(savedPrompt(retry ? retry.runtime : reply.data.runtime));
      const request = prompt.request;
      // 只检查实际进入请求的背景。普通预设会直接重放保存的消息，不能绕过撤权检查。
      if (
        prompt.sources.sources?.some((p) => p.ids?.some((id) => id.startsWith('workshop.prompt.')))
      ) {
        background = this.workshop.get(workshopKey(prompt));
        if (!background) throw new Error('工坊背景资料已失效，请重新组装');
        checkWorkshop(background.authorized);
      }
      // 迁移后只有规则快照的旧楼可以重新结算，但无法证明原网络请求一致。
      if (prompt.protectedContent && !prompt.presetSnapshot?.protected)
        throw new Error('原受保护请求不可用，请重新组装');
      // 新版显式记录 false。旧请求只在原采样、连接修订和实际请求摘要一致时重放。
      const legacy = request.legacySource !== false;
      if (legacy) request.legacySource = true;
      const canReuseWire =
        !client.preset &&
        !prompt.presetSnapshot?.protected &&
        request.wire &&
        client.transport.plan;
      if (
        prompt.presetSnapshot?.pluginId &&
        !canReuseWire &&
        (client.preset?.snapshot.pluginId !== prompt.presetSnapshot.pluginId ||
          !deepEqualVars(prompt.presetSnapshot.patch, client.preset.snapshot.patch))
      )
        throw new Error('原预设插件或设置不可用，请重新组装');
      const savedConnection = legacy ? client.sampling : connection;
      const wasExplicit = prompt.presetSnapshot?.explicit ?? prompt.explicit;
      if (
        request.model !== client.model ||
        request.provider !== client.provider ||
        (wasExplicit === true && !nsfwEnabled()) ||
        (prompt.presetSnapshot?.connection
          ? !deepEqualVars(prompt.presetSnapshot.connection, savedConnection)
          : !deepEqualVars(request.sampling, { ...card.sampling, ...savedConnection }))
      )
        throw new Error('连接、模型或采样参数已变化，请重新组装');
      if (prompt.presetSnapshot?.protected) {
        if (
          !client.preset?.snapshot.protected ||
          !request.wire ||
          !client.transport.plan ||
          !deepEqualVars(prompt.presetSnapshot.patch, client.preset.snapshot.patch)
        )
          throw new Error('受保护预设或设置已变化，请重新组装');
        const rebuilt = await assemblePrompt(
          { ...this.rules, prompt: card },
          base,
          readingHistory(parent),
          draft.input,
          {
            seed: prompt.sources.seed,
            ...(await client.supplements?.(parent, draft.input, args.signal, {
              selection: prompt.selection,
              eventState: prompt.eventState,
            })),
            ...(background ? { workshopPrompts: background.prompts } : {}),
            journal,
            context: legacy ? client.context : context,
            reserve: request.wire.sampling.maxTokens,
          },
        );
        request.messages = rebuilt.messages;
        if (rebuilt.outputTool) request.outputTool = rebuilt.outputTool;
        if (card.stop?.length) request.stop = card.stop;
      }
    } else {
      const reserve = client.transport.budget?.(sampling) ?? sampling.maxTokens;
      if (typeof reserve !== 'number' || !Number.isSafeInteger(reserve) || reserve <= 0)
        throw new Error('生成上限必须是正整数');
      const cached = base.runtime.generationMode === 'direct_cached' && !card.discussion;
      // 缓存分区仅作路由。分支逐楼比较原文和输入，线上的实际请求仍由 wire 摘要核对。
      const scope = cached
        ? await hashMediaBytes(
            new TextEncoder().encode(
              JSON.stringify([
                saveId,
                base.contentId,
                client.provider,
                client.model,
                sampling,
                client.preset?.snapshot,
                card.preset,
                card.regex,
                card.cachePolicy,
                card.stream,
              ]),
            ),
          )
        : undefined;
      if (cached && !scope) throw new Error('无法核对缓存配置，请通过本机安全连接打开');
      const { workshopAuthorized, ...extra } =
        (await client.supplements?.(parent, draft.input, args.signal, false)) ?? {};
      if (workshopAuthorized && extra.workshopPrompts?.length) {
        checkWorkshop(workshopAuthorized);
        background = {
          prompts: structuredClone(extra.workshopPrompts),
          authorized: workshopAuthorized,
        };
      }
      const assembled = await assemblePrompt(
        { ...this.rules, prompt: card },
        base,
        readingHistory(parent),
        draft.input,
        {
          seed: seed(),
          ...extra,
          journal,
          reserve,
          context,
          ...(scope ? { cache: { scope, history: this.history } } : {}),
        },
      );
      const prefix = assembled.trace.sources.findIndex(
        (p) => !p.ids.every((id) => id.startsWith('preset.')),
      );
      prompt = {
        ...(extra?.selection ? { selection: extra.selection } : {}),
        ...(extra?.eventState ? { eventState: extra.eventState } : {}),
        ...(args.gift ? { gift: structuredClone(args.gift) } : {}),
        ...(this.rules.protectedContent || isProtectedTurnRuntime(base.runtime)
          ? { protectedContent: true }
          : {}),
        explicit: nsfwEnabled(),
        request: {
          model: client.model,
          provider: client.provider,
          sampling,
          legacySource: false,
          contextLimit: context,
          ...(assembled.outputTool ? { outputTool: assembled.outputTool } : {}),
          ...(card.stream === false ? { stream: false } : {}),
          ...(scope
            ? {
                cache: {
                  policy: card.cachePolicy ?? 'prefix',
                  key: 'turn-v1-' + scope.slice(0, 48),
                  prefixMessages: prefix < 0 ? 0 : prefix,
                },
              }
            : {}),
          ...(card.stop?.length ? { stop: card.stop } : {}),
          messages: assembled.messages,
        },
        sources: assembled.trace,
        template: assembled.state,
        ...(client.preset ? { presetSnapshot: { ...client.preset.snapshot, connection } } : {}),
      };
    }
    // 赠礼标记仅用于恢复输入栏。玩家改写行动后按实际文字处理。
    if (prompt.gift && giftInput(prompt.gift) !== draft.input) delete prompt.gift;
    if (client.transport.plan) {
      const wire = await client.transport.plan(prompt.request);
      if (original && !deepEqualVars(wire, prompt.request.wire))
        throw new Error('实际请求或连接已变化，请重新组装');
      if (wire.estimatedTokens + (wire.sampling.maxTokens ?? 0) > context)
        throw new Error('适配后的消息超出连接上下文，请核对模型窗口与输出上限');
      prompt.request.wire = wire;
    }
    await client.preset?.ensureCurrent?.();
    checkWorkshop(background?.authorized);
    // 只带可持久化的请求数据，不携带连接对象。
    checkFloorValues(prompt);
    draft.runtime = { ...forStorage(prompt) };
    if (background) {
      this.workshop.set(workshopKey(prompt), background);
      // 每组最多 8192 字，长档只保留最近的请求，已淘汰的请求须重新组装。
      if (this.workshop.size > 128) this.workshop.delete(this.workshop.keys().next().value!);
    }
    return { draft, base, prompt, parent, workshopAuthorized: background?.authorized };
  }

  private settle(prepared: Prepared) {
    const { draft, base, prompt } = prepared;
    draft.stage = 'settle';
    const data = replay(this.rules, base, draft.input, draft.raw, prompt.sources.seed);
    data.runtime = {
      ...data.runtime,
      ...forStorage(prompt),
      endpointId: prompt.request.sampling.endpointId,
      createdAt: Date.now(),
      ...(draft.runtime?.metrics ? { metrics: draft.runtime.metrics } : {}),
      ...(draft.runtime?.report ? { report: draft.runtime.report } : {}),
      ...(draft.runtime?.correction ? { correction: true } : {}),
      ...(draft.runtime?.correction && draft.runtime.report ? { refreshedReport: true } : {}),
      ...(draft.runtime?.originalRaw === undefined
        ? {}
        : { originalRaw: draft.runtime.originalRaw }),
    };
    if (isProtectedTurnRuntime(data.runtime)) data.runtime = scrubProtectedRuntime(data.runtime);
    settleFloorEvents(base, data, prompt.eventState);
    const plotThreads = advanceFloorThreads(prepared.parent, data);
    if (plotThreads) data.runtime.meta = { ...row(data.runtime.meta), plotThreads };
    draft.data = data;
  }

  private async failed(
    saveId: string,
    draft: FloorDraft,
    error: unknown,
    replacedId = draftTarget(draft),
  ): Promise<TurnOutcome> {
    const pending = { ...draft, error: message(error) };
    delete pending.replaces;
    try {
      await this.store.saveDraft(saveId, pending, replacedId);
      return { status: 'draft', draft: pending, persisted: true };
    } catch (storageError) {
      pending.replaces = replacedId;
      pending.error += '。草稿没有写入本地存储，刷新后会丢失。' + message(storageError);
      return { status: 'draft', draft: pending, persisted: false };
    }
  }

  /** 保存重试沿用同一回合 ID 和已结算候选，即使原提交已经成功也不会再执行一次。 */
  async commit(
    saveId: string,
    draft: FloorDraft,
    replacedId = draftTarget(draft),
  ): Promise<TurnOutcome> {
    if (!draft.data || draft.data.contentId !== this.rules.contentId)
      throw new Error('缺少可保存的候选结果');
    draft.stage = 'save';
    try {
      await this.store.commit(
        saveId,
        draft.expected,
        draft.parent,
        draft.id,
        draft.data,
        replacedId,
      );
      return { status: 'saved', id: draft.id };
    } catch (error) {
      return this.failed(saveId, draft, error, replacedId);
    }
  }

  async generate(args: TurnInput): Promise<TurnOutcome> {
    if (args.client.preset?.prompt.discussion) throw new Error('讨论不能进入剧情结算');
    const { signal, onStage, onText, saveId } = args;
    onStage?.('prepare');
    const prepared = await this.prepare(args);
    const { draft, prompt } = prepared;
    if (!signal.aborted) await this.store.checkedDraft(saveId, draft.expected, draftTarget(draft));
    if (signal.aborted) return { status: 'cancelled' };
    draft.stage = 'generate';
    args.onVisualProfiles?.(promptVisualProfiles(prompt.template.locals));
    onStage?.('generate');
    try {
      const ensureCurrent = args.client.preset?.ensureCurrent;
      const authorized = prepared.workshopAuthorized;
      const response = await args.client.transport(
        prompt.request,
        signal,
        (delta) => {
          if (signal.aborted) return;
          draft.raw += delta;
          if (prompt.request.stream !== false) onText?.(draft.raw);
        },
        authorized
          ? async () => {
              await ensureCurrent?.();
              checkWorkshop(authorized);
            }
          : ensureCurrent,
      );
      if (signal.aborted) return { status: 'cancelled' };
      draft.raw = response.raw;
      draft.runtime = { ...forStorage(prompt), metrics: response.metrics };
      await args.client.preset?.ensureCurrent?.();
      onStage?.('settle');
      draft.stage = 'settle';
      const plugin = args.client.preset?.prompt.plugin;
      if (plugin) {
        draft.runtime.report = await parsePluginReply(plugin, historyText(response.raw));
      } else if (prompt.presetSnapshot?.pluginId) {
        draft.runtime.report = {
          notice: '已按原请求生成。旧版插件不可用，本楼未执行插件展示和总结。',
        };
      }
      await args.client.preset?.ensureCurrent?.();
      if (signal.aborted) return { status: 'cancelled' };
      this.settle(prepared);
      if (signal.aborted) return { status: 'cancelled' };
    } catch (error) {
      if (signal.aborted) return { status: 'cancelled' };
      if (error instanceof TransportError && error.metrics)
        draft.runtime = { ...draft.runtime, metrics: error.metrics };
      return this.failed(saveId, draft, error);
    }
    onStage?.('save');
    return this.commit(saveId, draft);
  }

  /** 场外讨论只消费当前分支的副本。即使模型输出了合法补丁，也没有提交或草稿路径。 */
  async discuss(args: TurnInput): Promise<string> {
    if (!args.client.preset?.prompt.discussion || args.retry || args.mode !== 'next')
      throw new Error('场外讨论需要独立的讨论预设');
    args.onStage?.('prepare');
    const prepared = await this.prepare(args);
    if (args.signal.aborted) return '';
    args.onStage?.('generate');
    const selection = args.client.preset;
    const response = await args.client.transport(
      prepared.prompt.request,
      args.signal,
      () => {},
      selection.ensureCurrent,
    );
    if (args.signal.aborted) return '';
    await selection.ensureCurrent?.();
    const plugin = selection.prompt.plugin;
    const raw = discussionText(response.raw);
    const answer = plugin ? (await parsePluginReply(plugin, raw)).answer : raw;
    if (!answer || args.signal.aborted) return '';
    await selection.ensureCurrent?.();
    if (args.signal.aborted) return '';
    await this.store.putJournal(
      {
        id: crypto.randomUUID(),
        saveId: args.saveId,
        floorId: args.expected.headId,
        kind: 'discussion',
        input: args.input.trim(),
        text: answer,
        createdAt: Date.now(),
        status: 'done',
        pluginId: plugin?.definition.id,
        metrics: response.metrics,
      },
      args.expected,
      null,
    );
    return answer;
  }

  /** 结合当前内存内容包与快照解析预设插件并刷新回复报告；无插件楼层返回 undefined。 */
  private async refreshPluginReport(
    runtime: Record<string, unknown> | undefined,
    raw: string,
    explicitPlugin?: PromptPlugin,
  ): Promise<Record<string, unknown> | undefined> {
    if (explicitPlugin) {
      return parsePluginReply(explicitPlugin, historyText(raw));
    }
    const snapshot = (runtime as Partial<SavedPrompt> | undefined)?.presetSnapshot;
    if (!snapshot?.pluginId || !snapshot.patch || snapshot.personalPreset) return undefined;
    const pack = getActivePackPayload();
    const item = pack?.turnPresets?.items.find(
      (candidate) =>
        candidate.id === snapshot.patch.id && candidate.plugin?.id === snapshot.pluginId,
    );
    if (!item?.plugin) return undefined;
    try {
      const version = await presetVersion(item);
      if (pack !== getActivePackPayload() || snapshot.patch.version !== version) return undefined;
      const original = await parsePreset(item);
      if (snapshot.protected) original.protected = true;
      const draft = applyPresetPatch(original, snapshot.patch, version);
      if (snapshot.protected) draft.protected = true;
      const basePrompt: import('./prompt/types').CardPrompt = {
        user: '主角',
        character: '世界',
        preset: draft.name,
        context: draft.values.context,
        sampling: {},
        blocks: [],
        lore: [],
        regex: [],
        projection: 0,
      };
      const selection = await compilePreset(
        basePrompt,
        item,
        draft,
        snapshot.patch,
        snapshot.model ?? '',
        false,
      );
      if (pack !== getActivePackPayload() || !selection.prompt.plugin) return undefined;
      return await parsePluginReply(selection.prompt.plugin, historyText(raw));
    } catch {
      return undefined;
    }
  }

  /** 保存编辑只改原文和展示，沿用上一次实际结算的快照与操作记录，并尝试刷新插件报告。 */
  async editReply(saveId: string, expected: Head, raw: string, plugin?: PromptPlugin) {
    const { floor } = await this.read(saveId, expected);
    const { data } = floor;
    if (!floor.parentId || data.runtime.kind !== 'story') throw new Error('只能编辑当前叙事回复');
    if (!raw.trim() || raw === data.raw) throw new Error('请先修改回复内容');
    const { text, choices } = editedReply(raw);
    const report = await this.refreshPluginReport(data.runtime, raw, plugin);
    data.runtime.originalRaw ??= data.raw;
    data.runtime.correction = true;
    data.runtime.choices = choices;
    if (report) {
      data.runtime.report = report;
      data.runtime.refreshedReport = true;
    } else {
      delete data.runtime.report;
      delete data.runtime.refreshedReport;
    }
    data.raw = raw;
    data.text = text;
    await this.store.replaceReply(expected, floor);
  }

  /** 每次都从父快照重新应用本楼指令，不能在本楼余额上重复扣费。 */
  async recalculate(saveId: string, expected: Head, plugin?: PromptPlugin) {
    const { floor } = await this.read(saveId, expected);
    if (!floor.parentId || floor.data.runtime.kind !== 'story')
      throw new Error('只能重算当前叙事回复');
    const parent = await this.read(saveId, expected, floor.parentId);
    const { runtime, input, raw } = floor.data;
    const prompt = savedPrompt(runtime);
    const report = await this.refreshPluginReport(runtime, raw, plugin);
    const draft = attempt(expected, floor.parentId, input);
    draft.raw = raw;
    draft.runtime = { ...runtime };
    if (report) draft.runtime.report = report;
    else delete draft.runtime.report;
    this.settle({ draft, base: parent.floor.data, prompt, parent });
    const data = draft.data!;
    if (runtime.createdAt !== undefined) data.runtime.createdAt = runtime.createdAt;
    await this.store.replaceReply(expected, { ...floor, data });
  }

  async repair(
    saveId: string,
    previous: FloorDraft,
    raw: string,
    options: { completePartial?: boolean; plugin?: PromptPlugin } = {},
  ): Promise<TurnOutcome> {
    const complete = previous.stage === 'generate' && options.completePartial === true;
    if (previous.data || (!complete && previous.stage !== 'settle'))
      throw new Error('只有完整回复的结算错误可以手动修正');
    if (complete && (!previous.raw.trim() || !raw.trim() || previous.raw.trim() === raw.trim()))
      throw new Error('请先补全中断的回复，不能直接提交原片段');
    const draft = structuredClone(previous);
    draft.id = crypto.randomUUID();
    draft.replaces = draftTarget(previous);
    const prompt = savedPrompt(draft.runtime);
    const parent = await this.read(saveId, draft.expected, draft.parent);
    draft.runtime = {
      ...draft.runtime,
      originalRaw: draft.runtime?.originalRaw ?? draft.raw,
      correction: true,
      ...(complete ? { metrics: { mainRequests: 1, backgroundRequests: 0 } } : {}),
    };
    delete draft.runtime.report;
    draft.raw = raw;
    try {
      const report = await this.refreshPluginReport(draft.runtime, raw, options.plugin);
      if (report) draft.runtime.report = report;
      this.settle({ draft, base: parent.floor.data, prompt, parent });
    } catch (error) {
      return this.failed(saveId, draft, error);
    }
    return this.commit(saveId, draft);
  }

  async edit(
    saveId: string,
    expected: Head,
    label: string,
    change: (draft: EditDraft) => void,
    editSeed = seed(),
    source?: 'workshop',
  ) {
    const { floor } = await this.read(saveId, expected);
    const data = applyFloorEdit(this.rules, floor.data, label, change, editSeed);
    if (!data) return false;
    if (source === 'workshop') data.runtime.localAction = source;
    data.runtime.createdAt = Date.now();
    // 表单仍在面板内，失败后由玩家直接重试，不把表单错误转换成生成草稿。
    await this.store.commit(saveId, expected, floor.id, crypto.randomUUID(), data, null);
    return true;
  }

  async local(saveId: string, expected: Head, action: LocalAction): Promise<TurnOutcome> {
    const { floor } = await this.read(saveId, expected);
    const draft = attempt(expected, floor.id, '');
    const data = applyLocalAction(this.rules, floor.data, action, seed());
    data.runtime.createdAt = Date.now();
    draft.data = data;
    return this.commit(saveId, draft);
  }
}

const pluginReply = z.object({
  answer: z.string().max(1048576).optional(),
  summary: z.string().max(65536).optional(),
  location: z.string().max(8192).optional(),
  choices: z
    .array(z.object({ text: z.string().min(1).max(8192), tag: z.string().max(128).optional() }))
    .max(64)
    .optional(),
  quality: z
    .object({
      visible: z.number().int().nonnegative(),
      minimum: z.number().int().positive(),
      threshold: z.number().int().min(1).max(100),
      level: z.enum(['ok', 'slight', 'short', 'suspected']),
    })
    .optional(),
});
async function parsePluginReply(plugin: import('./prompt/types').PromptPlugin, raw: string) {
  const result = pluginReply.safeParse(
    await runPresetPlugin(plugin.definition, 'response', { raw, options: plugin.options }),
  );
  if (!result.success) throw new Error('预设返回的展示字段格式不正确');
  checkFloorValues(result.data);
  return result.data;
}
