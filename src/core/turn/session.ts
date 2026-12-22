import type { FloorData, FloorDraft, FloorStore, Head } from './floor-store';
import type { TurnRequest, TurnTransport } from './transport';
import type { PromptTrace, TemplateState } from './prompt/types';
import { assemblePrompt } from './prompt';
import { CommittedHistory } from './prompt/history-cache';
import { hashMediaBytes } from '../assets/media-hash';
import { giftInput, type GiftIntent } from './gift';
import { deliveryInput, type DeliveryIntent } from './delivery';
import { stripUnopenedThinking } from './settle';
import { replay, type ReplayRules } from './replay';
import { applyLocalAction, type LocalAction } from './actions';
import { deepEqualVars } from '../ejs/ejs-vars-diff';
import { checkFloorValues } from './floor-backup';
import type { PresetSelection } from './preset-adapter';
import { nsfwEnabled } from '../content/nsfw-filter';

export type TurnClient = Omit<TurnRequest, 'messages'> & {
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
type SavedPrompt = {
  gift?: GiftIntent;
  delivery?: DeliveryIntent;
  request: TurnRequest;
  sources: PromptTrace;
  template: TemplateState;
  presetSnapshot?: PresetSelection['snapshot'];
};
type TurnInput = {
  gift?: GiftIntent;
  delivery?: DeliveryIntent;
  saveId: string;
  expected: Head;
  client: TurnClient;
  input: string;
  mode: TurnMode;
  signal: AbortSignal;
  retry?: FloorDraft;
  onStage?: (stage: TurnStage) => void;
  onText?: (raw: string) => void;
};
type Prepared = {
  draft: FloorDraft;
  base: FloorData;
  prompt: SavedPrompt;
};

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
  const { request, sources, template, presetSnapshot, gift, delivery } = (runtime ??
    {}) as Partial<SavedPrompt>;
  if (
    !request ||
    !sources ||
    !template ||
    !Array.isArray(request.messages) ||
    (!request.messages.length && !presetSnapshot?.protected) ||
    !Number.isInteger(sources.seed) ||
    !request.messages.every(
      (m) => m && ['user', 'assistant', 'system'].includes(m.role) && typeof m.content === 'string',
    )
  )
    throw new Error('未保留完整请求，请重新组装');
  return {
    request,
    sources,
    template,
    ...(presetSnapshot ? { presetSnapshot } : {}),
    ...(gift ? { gift } : {}),
    ...(delivery ? { delivery } : {}),
  };
}

/** 保护包只保存复原请求所需的版本、随机种子和摘要，不将提示正文或临时宏写进草稿和备份。 */
function forStorage(prompt: SavedPrompt): SavedPrompt {
  if (!prompt.presetSnapshot?.protected) return prompt;
  return {
    ...prompt,
    request: { ...prompt.request, messages: [] },
    template: { ...prompt.template, macros: {} },
  };
}

/** 所有写入都以开始时看到的指针为条件。网络、模板和规则计算不占用存档事务。 */
export class TurnSession {
  private readonly history = new CommittedHistory();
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
    const original = retry || mode === 'resample';
    if (!original && this.rules.presetFromPack && !client.preset)
      throw new Error('尚未加载内容包预设');
    const draft = attempt(
      expected,
      parent.floor.id,
      retry?.input ?? (original ? reply.data.input : input.trim()),
      retry,
    );
    const sampling = { ...card.sampling, ...client.sampling };
    if (!original && args.gift && args.delivery) throw new Error('不能同时指定赠礼和交付目标');
    if (!original && args.gift && giftInput(base.stat, args.gift) !== draft.input)
      throw new Error('赠礼行动已修改，请重新选择赠礼或改为自由输入');
    if (!original && args.delivery && deliveryInput(base.stat, args.delivery) !== draft.input)
      throw new Error('交付行动已修改，请重新选择交付目标或改为自由输入');
    let prompt: SavedPrompt;
    if (original) {
      prompt = structuredClone(savedPrompt(retry ? retry.runtime : reply.data.runtime));
      const request = prompt.request;
      if (
        request.model !== client.model ||
        request.provider !== client.provider ||
        (prompt.presetSnapshot?.explicit === true && !nsfwEnabled()) ||
        (prompt.presetSnapshot?.connection
          ? !deepEqualVars(prompt.presetSnapshot.connection, client.sampling)
          : !deepEqualVars(request.sampling, sampling))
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
          parent.history,
          draft.input,
          {
            seed: prompt.sources.seed,
            context: client.context,
            reserve: request.wire.sampling.maxTokens,
          },
        );
        request.messages = rebuilt.messages;
      }
    } else {
      const reserve = client.transport.budget?.(sampling) ?? sampling.maxTokens;
      if (typeof reserve !== 'number' || !Number.isSafeInteger(reserve) || reserve <= 0)
        throw new Error('生成上限必须是正整数');
      const cached = base.runtime.generationMode === 'direct_cached' && !card.prime?.discussion;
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
      const assembled = await assemblePrompt(
        { ...this.rules, prompt: card },
        base,
        parent.history,
        draft.input,
        {
          seed: seed(),
          reserve,
          context: client.context,
          ...(scope ? { cache: { scope, history: this.history } } : {}),
        },
      );
      const prefix = assembled.trace.sources.findIndex(
        (p) => !p.ids.every((id) => id.startsWith('preset.')),
      );
      prompt = {
        ...(args.gift ? { gift: structuredClone(args.gift) } : {}),
        ...(args.delivery ? { delivery: structuredClone(args.delivery) } : {}),
        request: {
          model: client.model,
          provider: client.provider,
          sampling,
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
          ...(card.prime?.stop?.length ? { stop: card.prime.stop } : {}),
          messages: assembled.messages,
        },
        sources: assembled.trace,
        template: assembled.state,
        ...(client.preset
          ? { presetSnapshot: { ...client.preset.snapshot, connection: client.sampling } }
          : {}),
      };
    }
    if (original && prompt.gift && giftInput(base.stat, prompt.gift) !== draft.input)
      throw new Error('原始赠礼行动与父楼不一致，请重新组装');
    if (original && prompt.delivery && deliveryInput(base.stat, prompt.delivery) !== draft.input)
      throw new Error('原始交付行动与父楼不一致，请重新组装');
    if (client.transport.plan) {
      const wire = await client.transport.plan(prompt.request);
      if (original && !deepEqualVars(wire, prompt.request.wire))
        throw new Error('实际请求或连接已变化，请重新组装');
      if (wire.estimatedTokens + (wire.sampling.maxTokens ?? 0) > (client.context ?? card.context))
        throw new Error('适配后的消息超出连接上下文，请核对模型窗口与输出上限');
      prompt.request.wire = wire;
    }
    // 只带可持久化的请求数据，不携带连接对象。
    checkFloorValues(prompt);
    draft.runtime = { ...forStorage(prompt) };
    return { draft, base, prompt };
  }

  private settle(prepared: Prepared) {
    const { draft, base, prompt } = prepared;
    draft.stage = 'settle';
    const data = replay(
      this.rules,
      base,
      draft.input,
      draft.raw,
      prompt.sources.seed,
      prompt.delivery,
      prompt.gift,
    );
    data.runtime = {
      ...data.runtime,
      ...forStorage(prompt),
      endpointId: prompt.request.sampling.endpointId,
      ...(draft.runtime?.metrics ? { metrics: draft.runtime.metrics } : {}),
      ...(draft.runtime?.correction ? { correction: true } : {}),
      ...(draft.runtime?.originalRaw === undefined
        ? {}
        : { originalRaw: draft.runtime.originalRaw }),
    };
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
    if (args.client.preset?.prompt.prime?.discussion) throw new Error('讨论不能进入剧情结算');
    const { signal, onStage, onText, saveId } = args;
    onStage?.('prepare');
    const prepared = await this.prepare(args);
    const { draft, prompt } = prepared;
    if (!signal.aborted) await this.store.checkedDraft(saveId, draft.expected, draftTarget(draft));
    if (signal.aborted) return { status: 'cancelled' };
    draft.stage = 'generate';
    onStage?.('generate');
    try {
      const response = await args.client.transport(prompt.request, signal, (delta) => {
        if (signal.aborted) return;
        draft.raw += delta;
        if (prompt.request.stream !== false) onText?.(draft.raw);
      });
      if (signal.aborted) return { status: 'cancelled' };
      draft.raw = response.raw;
      draft.runtime = { ...forStorage(prompt), metrics: response.metrics };
      onStage?.('settle');
      this.settle(prepared);
      if (signal.aborted) return { status: 'cancelled' };
    } catch (error) {
      if (signal.aborted) return { status: 'cancelled' };
      return this.failed(saveId, draft, error);
    }
    onStage?.('save');
    return this.commit(saveId, draft);
  }

  /** 场外讨论只消费当前分支的副本。即使模型输出了合法补丁，也没有提交或草稿路径。 */
  async discuss(args: TurnInput): Promise<string> {
    if (!args.client.preset?.prompt.prime?.discussion || args.retry || args.mode !== 'next')
      throw new Error('场外讨论需要独立的讨论预设');
    args.onStage?.('prepare');
    const prepared = await this.prepare(args);
    if (args.signal.aborted) return '';
    args.onStage?.('generate');
    const response = await args.client.transport(prepared.prompt.request, args.signal, () => {});
    if (args.signal.aborted) return '';
    const raw = stripUnopenedThinking(response.raw).replace(
      /<(recorder_thinking|think|thinking|analysis)\b[^>]*>[\s\S]*?<\/\1>/gi,
      '',
    );
    const answer = /<recorder_body\b[^>]*>([\s\S]*?)<\/recorder_body>/i.exec(raw)?.[1] ?? raw;
    return answer.replace(/<UpdateVariable\b[^>]*>[\s\S]*?(?:<\/UpdateVariable>|$)/gi, '').trim();
  }

  /** 手动修正已接纳的回复只增加兄弟楼。校验失败留在编辑器，旧楼和其它草稿不动。 */
  async correct(saveId: string, expected: Head, raw: string): Promise<TurnOutcome> {
    const { floor } = await this.read(saveId, expected);
    if (!floor.parentId || floor.data.runtime.kind !== 'story')
      throw new Error('只有已保存的叙事回复可以修正');
    if (!raw.trim() || raw === floor.data.raw) throw new Error('请先修改回复内容');
    const prompt = structuredClone(savedPrompt(floor.data.runtime));
    const parent = await this.read(saveId, expected, floor.parentId);
    const draft = attempt(expected, floor.parentId, floor.data.input);
    draft.raw = raw;
    draft.runtime = {
      ...forStorage(prompt),
      originalRaw: floor.data.raw,
      correction: true,
      metrics: { mainRequests: 0, backgroundRequests: 0 },
    };
    this.settle({ draft, base: parent.floor.data, prompt });
    return this.commit(saveId, draft);
  }

  async repair(
    saveId: string,
    previous: FloorDraft,
    raw: string,
    options: { completePartial?: boolean } = {},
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
    draft.raw = raw;
    try {
      this.settle({ draft, base: parent.floor.data, prompt });
    } catch (error) {
      return this.failed(saveId, draft, error);
    }
    return this.commit(saveId, draft);
  }

  async local(saveId: string, expected: Head, action: LocalAction): Promise<TurnOutcome> {
    const { floor } = await this.read(saveId, expected);
    const draft = attempt(expected, floor.id, '');
    const data = applyLocalAction(this.rules, floor.data, action, seed());
    draft.data = data;
    return this.commit(saveId, draft);
  }
}
