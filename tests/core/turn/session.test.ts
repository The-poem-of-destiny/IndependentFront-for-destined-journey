import Dexie from 'dexie';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FloorStore, type Head } from '../../../src/core/turn/floor-store';
import { assemblePrompt } from '../../../src/core/turn/prompt';
import { openReference, type ReplayRules } from '../../../src/core/turn/replay';
import { TurnSession, type TurnClient, type TurnStage } from '../../../src/core/turn/session';
import { floorPlot } from '@engine/turn/floor-context';
import { floorThreads } from '@engine/turn/floor-plot-threads';
import { row } from '@engine/turn/actions/shared';
import { giftInput } from '../../../src/core/turn/gift';
import { deliveryInput, type DeliveryIntent } from '../../../src/core/turn/delivery';
import { exportFloorBackup, importFloorBackup } from '../../../src/core/turn/floor-backup';
import type { TurnTransport } from '../../../src/core/turn/transport';

// 只替代模板组装和网络。按真实补丁协议结算，经同一套存档事务切换分支。
vi.mock('../../../src/core/turn/prompt', () => ({ assemblePrompt: vi.fn() }));
const assemble = vi.mocked(assemblePrompt);
const saveId = '测试档';
const initial = { headId: '0', revision: 0 };
const malformedBlock = '<UpdateVariable><JSONPatch>[</JSONPatch></UpdateVariable>';
const delta = (value: number) => ({ op: 'delta', path: '/主角/金钱', value });
function reply(...operations: unknown[]) {
  return (
    '正文<UpdateVariable><JSONPatch>' + JSON.stringify(operations) + '</JSONPatch></UpdateVariable>'
  );
}
const metrics = { mainRequests: 1, backgroundRequests: 0 };
const response = (value: number) => ({ raw: reply(delta(value)), metrics });
const mockTransport = () => vi.fn<TurnTransport>().mockResolvedValue(response(-1));

function sample(): ReplayRules {
  return {
    contentId: '测试版本',
    plan: { version: '1' },
    initial: { 主角: { 金钱: 10 } },
    opening: reply(),
    normalize: structuredClone,
    apply: (stat, _previous, _runtime, seed) => ({ stat, runtime: { seed }, warnings: [] }),
    prompt: {
      user: '玩家',
      character: '向导',
      preset: '测试预设',
      context: 2048,
      sampling: { maxTokens: 128, temperature: 1 },
      blocks: [],
      lore: [],
      regex: [],
      projection: 1,
    },
  };
}

describe('原卡回合的请求、草稿与分支', () => {
  let name: string;
  let store: FloorStore;
  let session: TurnSession;
  let rules: ReplayRules;
  let transport: ReturnType<typeof mockTransport>;
  let client: TurnClient;
  let controller: AbortController;

  beforeEach(async () => {
    name = 'turn-session-' + crypto.randomUUID();
    store = new FloorStore(name);
    rules = sample();
    await store.start(saveId, openReference(rules).data);
    session = new TurnSession(store, rules);
    controller = new AbortController();
    transport = mockTransport();
    client = {
      provider: 'openai-chat',
      model: '测试模型',
      sampling: { endpointId: '连接甲', endpointRevision: 1, temperature: 0.5 },
      transport,
    };
    assemble.mockReset().mockImplementation(async (_rules, parent, history, input, options) => {
      const previous = parent.runtime.template as { macros: { 次数: string } } | undefined;
      const count = Number(previous?.macros.次数 ?? '0') + 1;
      return {
        messages: [
          { role: 'system' as const, content: '已提交历史长度 ' + history.length },
          { role: 'user' as const, content: input },
        ],
        trace: {
          preset: '测试预设',
          active: [],
          sources: [],
          estimatedTokens: 20,
          omittedMessages: 0,
          seed: options.seed,
          reads: [],
          writes: ['次数'],
          random: [count],
        },
        state: {
          macros: { 次数: String(count) },
          locals: { 行动: input },
          sticky: { 甲: count + 2 },
        },
      };
    });
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    store.close();
    await Dexie.delete(name);
  });

  function generate(
    expected: Head = initial,
    overrides: Partial<Parameters<TurnSession['generate']>[0]> = {},
  ) {
    return session.generate({
      saveId,
      expected,
      client,
      input: '  买面包  ',
      mode: 'next',
      signal: controller.signal,
      ...overrides,
    });
  }

  async function current() {
    const view = await store.branch(saveId);
    if (!view) throw new Error('缺少当前分支');
    return view;
  }

  it('流式内容前给出演出资料，界面改写投影不影响提交的模板状态', async () => {
    const base = assemble.getMockImplementation()!;
    assemble.mockImplementationOnce(async (...args) => {
      const result = await base(...args);
      result.state.locals.char_info = { profiles: { 甲: { 登场台词: '初见' } } };
      return result;
    });
    const stages: string[] = [];
    const outcome = await generate(initial, {
      onStage: (s) => stages.push(s),
      onVisualProfiles: (profiles) => {
        expect(profiles).toEqual({ 甲: { entranceQuote: '初见' } });
        profiles.甲.entranceQuote = '改写';
        stages.push('演出');
      },
    });
    expect(outcome.status).toBe('saved');
    expect(stages.slice(0, 3)).toEqual(['prepare', '演出', 'generate']);
    expect((await current()).floor.data.runtime.template).toMatchObject({
      locals: { char_info: { profiles: { 甲: { 登场台词: '初见' } } } },
    });
  });

  it('人物、扩展变量和剧情资料跟随分支，空操作、过期表单和格式错误不改变存档', async () => {
    expect(await session.edit(saveId, initial, '空编辑', () => {})).toBe(false);
    await session.edit(saveId, initial, '调整人物', ({ stat, meta }) => {
      stat.主角 = { 金钱: 22 };
      stat.玩家自定义 = { 纪念品: ['旧票'] };
      meta.persona = '旅人';
      meta.plot = '去北方';
    });
    const edited = await current();
    expect(edited.floor.data.runtime).toMatchObject({ kind: 'local', meta: { persona: '旅人' } });
    expect(edited.history[1].presentation?.changeCount).toBe(2);
    await expect(session.edit(saveId, initial, '过期', () => {})).rejects.toThrow();
    await expect(
      session.edit(saveId, edited.head, '坏数据', ({ stat }) => {
        stat.数 = NaN;
      }),
    ).rejects.toThrow('非有限');
    expect((await current()).head).toEqual(edited.head);
    await generate(edited.head);
    const advanced = await current();
    expect(advanced.floor.data.stat).toMatchObject({
      主角: { 金钱: 21 },
      玩家自定义: { 纪念品: ['旧票'] },
    });
    expect(advanced.floor.data.runtime.meta).toEqual({ persona: '旅人', plot: '去北方' });
    await store.checkout(saveId, advanced.head, '0');
    expect((await current()).floor.data.stat).toEqual(rules.initial);
    expect((await current()).floor.data.runtime.meta).toBeUndefined();
    expect(await store.floor(saveId, advanced.floor.id)).toEqual(advanced.floor);
    expect(await store.floor('另一档', advanced.floor.id)).toBeUndefined();
  });

  it('标记不推进剧情，润色进入后续上下文，不会篡改原文或改变兄弟分支', async () => {
    await generate();
    const original = await current();
    const id = original.floor.id;
    await Promise.all([
      store.annotate(saveId, original.head, (notes) => {
        notes.rewrites = { [id]: '新正文' };
      }),
      store.annotate(saveId, original.head, (notes) => {
        notes.name = '北行';
        notes.bookmarks = { [id]: '第一章' };
        notes.enabledPluginIds = ['本机插件'];
      }),
    ]);
    expect((await current()).head).toEqual(original.head);
    expect((await store.list())[0].name).toBe('北行');
    expect((await current()).floor).toEqual(original.floor);
    const { verify, backup } = await store.prepareRemoval(saveId);
    const remove = await verify(backup);
    await store.annotate(saveId, original.head, (notes) => {
      notes.newsRead = { 标题: '内容' };
    });
    await expect(remove(store)).rejects.toThrow('存档标记');
    await generate(original.head);
    const messages = assemble.mock.calls[assemble.mock.calls.length - 1][2];
    expect(messages[messages.length - 1]?.data.raw).toContain('新正文');
    const restored = await store.restore(await exportFloorBackup(store, saveId));
    const copy = (await store.branch(restored))!;
    const newId = copy.history[1].id;
    expect(newId).not.toBe(id);
    expect(copy.notes).toMatchObject({
      name: '北行',
      rewrites: { [newId]: '新正文' },
      bookmarks: { [newId]: '第一章' },
    });
    expect(copy.notes).not.toHaveProperty('enabledPluginIds');
    await store.checkout(saveId, (await current()).head, '0');
    await generate((await current()).head);
    expect(JSON.stringify(assemble.mock.calls[assemble.mock.calls.length - 1][2])).not.toContain(
      '新正文',
    );
    expect((await current()).notes).toMatchObject({ name: '北行' });
  });

  it('编辑回复原位保存，手动重算始终从父楼余额开始，保留原请求和时间', async () => {
    await generate();
    const original = await current();
    const id = original.floor.id;
    await store.annotate(saveId, original.head, (notes) => {
      notes.rewrites = { [id]: '旧润色', other: '其他楼' };
    });
    await expect(session.editReply(saveId, original.head, '缺少变量')).rejects.toThrow('缺少');
    expect((await current()).head).toEqual(original.head);
    const raw = reply(delta(-3)).replace('正文', '买了三个面包');
    await session.editReply(saveId, original.head, raw);
    const edited = await current();
    expect(edited.head).toEqual({ headId: id, revision: original.head.revision + 1 });
    expect(edited.notes?.rewrites).toEqual({ other: '其他楼' });
    expect(edited.floor.data).toMatchObject({
      text: '买了三个面包',
      raw,
      stat: { 主角: { 金钱: 9 } },
      operations: [delta(-1)],
      runtime: { originalRaw: original.floor.data.raw, correction: true },
    });
    expect(edited.history[edited.history.length - 1].data.raw).toBe(raw);
    await expect(session.recalculate(saveId, original.head)).rejects.toThrow('变化');
    for (let i = 0; i < 2; i++) {
      await session.recalculate(saveId, (await current()).head);
      const next = await current();
      expect(next.floor.id).toBe(id);
      expect(next.floor.data.stat.主角).toEqual({ 金钱: 7 });
      expect(next.floor.data.operations).toEqual([delta(-3)]);
      expect(next.floor.data.runtime).toMatchObject({
        originalRaw: original.floor.data.raw,
        correction: true,
        metrics,
        request: original.floor.data.runtime.request,
        seed: original.floor.data.runtime.seed,
        createdAt: original.floor.data.runtime.createdAt,
      });
      expect(next.floors).toHaveLength(2);
    }
    expect(await store.readDraft(saveId)).toBeUndefined();
    expect(transport).toHaveBeenCalledOnce();
    expect(assemble).toHaveBeenCalledOnce();
  });

  it('编辑正文后旧总结不再覆盖原楼，讨论保留，在途的旧总结不能写回', async () => {
    await generate();
    const { floor, head } = await current();
    const record = {
      id: crypto.randomUUID(),
      saveId,
      floorId: floor.id,
      kind: 'normal' as const,
      createdAt: 1,
      text: '旧总结',
      covers: [floor.id],
      pluginId: 'test',
    };
    await store.putJournal(record, head);
    await store.putJournal(
      { ...record, id: crypto.randomUUID(), kind: 'discussion', text: '提问' },
      head,
    );
    const log = await store.journal(saveId, [floor.id]);
    const pending = await store.claimSummary(
      { ...record, id: crypto.randomUUID(), kind: 'large', status: 'pending', text: '' },
      head,
      log,
    );
    expect(pending?.claim).toBeDefined();
    await session.editReply(saveId, head, reply().replace('正文', '改写'));
    const entries = await store.journal(saveId, [floor.id]);
    expect(entries.find((e) => e.kind === 'normal')).toMatchObject({
      hidden: true,
      text: '旧总结',
    });
    expect(entries.find((e) => e.kind === 'discussion')?.hidden).toBeUndefined();
    expect(entries.find((e) => e.kind === 'large')).toMatchObject({ status: 'failed' });
    await expect(store.renewSummary(pending!)).rejects.toThrow('过期');
  });

  it('回退不会使已有子楼的共同历史变为可改写的末楼', async () => {
    await generate();
    const first = await current();
    await generate(first.head);
    await store.checkout(saveId, (await current()).head, first.floor.id);
    const historical = await current();
    await expect(session.editReply(saveId, historical.head, reply(delta(-5)))).rejects.toThrow(
      '后续',
    );
    await expect(session.recalculate(saveId, historical.head)).rejects.toThrow('后续');
    expect((await current()).floor).toEqual(first.floor);
  });

  it('未编辑的回复可以重算，已有草稿和过期编辑均不能覆盖当前楼', async () => {
    await generate();
    const before = await current();
    await session.recalculate(saveId, before.head);
    const now = await current();
    expect(now.floor).toEqual(before.floor);
    await expect(session.editReply(saveId, before.head, reply())).rejects.toThrow('变化');
    await store.saveDraft(saveId, {
      id: 'pending',
      expected: now.head,
      parent: now.floor.id,
      stage: 'generate',
      input: '继续',
      raw: '',
    });
    await expect(session.editReply(saveId, now.head, reply())).rejects.toThrow('草稿');
    await expect(session.recalculate(saveId, now.head)).rejects.toThrow('草稿');
    expect((await current()).floor).toEqual(before.floor);
  });

  it('缓存直出从开场继承，原消息和重抽保持一致，策略不影响普通直出', async () => {
    const opening = openReference(rules).data;
    opening.runtime.generationMode = 'direct_cached';
    await store.start('缓存档', opening);
    rules.prompt!.cachePolicy = 'openai';
    rules.prompt!.stream = false;
    await generate(initial, { saveId: '缓存档' });
    const head = (await store.branch('缓存档'))!;
    expect(head.floor.data.runtime.generationMode).toBe('direct_cached');
    expect(transport.mock.calls[0][0]).toMatchObject({
      stream: false,
      cache: { policy: 'openai', key: expect.stringMatching(/^turn-v1-/) },
    });
    expect(assemble.mock.calls[0][4].cache?.scope).toBeTruthy();
    rules.prompt!.stream = true;
    await generate(head.head, { saveId: '缓存档', mode: 'resample' });
    expect(transport.mock.calls[1][0]).toEqual(transport.mock.calls[0][0]);
    await generate();
    expect(transport.mock.calls[2][0].cache).toBeUndefined();
    expect(assemble.mock.calls[1][4].cache).toBeUndefined();
  });

  it('赠礼不约束剧情结果，修正、重抽和草稿保留原行动', async () => {
    const gift = { item: '指环', recipient: '同伴', quantity: 2.5 };
    const opening = openReference(rules).data;
    opening.stat = {
      主角: { 背包: { 指环: { 数量: 1 } } },
      关系列表: {
        同伴: { 在场: false, 背包: { 指环: { 数量: 1, 品质: '旧' } }, 装备: { 指环: {} } },
        旅人: { 背包: {} },
      },
    };
    await store.start('赠礼档', opening);
    const input = giftInput(gift)!;
    const unilateral = reply({ op: 'remove', path: '/主角/背包/指环' });
    const other = reply({ op: 'insert', path: '/关系列表/旅人/背包/指环', value: { 数量: 1 } });
    transport.mockResolvedValueOnce({ raw: unilateral, metrics });
    expect(await generate(initial, { saveId: '赠礼档', input, gift })).toMatchObject({
      status: 'saved',
    });
    const first = (await store.branch('赠礼档'))!;
    expect(first.floor.data.stat.主角).toEqual({ 背包: {} });
    expect(first.floor.data.runtime.gift).toEqual(gift);
    await session.editReply('赠礼档', first.head, other);
    await session.recalculate('赠礼档', (await store.branch('赠礼档'))!.head);
    const corrected = (await store.branch('赠礼档'))!;
    expect(corrected.floor.data.stat).toMatchObject({
      主角: { 背包: { 指环: { 数量: 1 } } },
      关系列表: { 旅人: { 背包: { 指环: { 数量: 1 } } } },
    });
    expect(corrected.floor.data.runtime.gift).toEqual(gift);
    transport.mockResolvedValueOnce({ raw: '正文' + malformedBlock, metrics });
    const next = await generate(corrected.head, { saveId: '赠礼档', mode: 'resample' });
    if (next.status !== 'draft') throw new Error('格式错误未保留草稿');
    expect(next.draft.runtime?.gift).toEqual(gift);
    expect(await session.repair('赠礼档', next.draft, reply())).toMatchObject({ status: 'saved' });
    const declined = (await store.branch('赠礼档'))!;
    expect(declined.floor.data.stat).toEqual(opening.stat);
    expect(declined.floor.data.runtime.gift).toEqual(gift);
    expect(declined.floor.data.input).toBe(input);
    expect(declined.floor.parentId).toBe('0');
    expect(transport).toHaveBeenCalledTimes(2);
  });

  it('玩家改写赠礼行动后照常发送，不再附带原选择', async () => {
    const gift = { item: '药', recipient: '旅人', quantity: 1 };
    expect(await generate(initial, { input: '改为问好', gift })).toMatchObject({ status: 'saved' });
    const { floor } = await current();
    expect(floor.data.input).toBe('改为问好');
    expect(floor.data.runtime.gift).toBeUndefined();
  });

  it('只请求一次，流式预览期间仍读取父楼，提交后一次发布模板与实际变化', async () => {
    const stages: TurnStage[] = [];
    const previews: string[] = [];
    transport.mockImplementationOnce(async (_request, _signal, emit) => {
      emit('正');
      emit('文');
      const view = await current();
      expect(view.head).toEqual(initial);
      expect(view.floor.data.runtime.template).toBeUndefined();
      return response(-1);
    });
    const result = await generate(initial, {
      onStage: (s) => stages.push(s),
      onText: (s) => previews.push(s),
    });
    const { floor, head } = await current();
    expect(result).toEqual({ status: 'saved', id: head.headId });
    expect(stages).toEqual(['prepare', 'generate', 'settle', 'save']);
    expect(previews).toEqual(['正', '正文']);
    expect(transport).toHaveBeenCalledOnce();
    expect(assemble).toHaveBeenCalledOnce();
    expect(floor.data.runtime).toMatchObject({
      template: { macros: { 次数: '1' }, locals: { 行动: '买面包' }, sticky: { 甲: 3 } },
      changes: [{ path: '/主角/金钱', before: 10, after: 9 }],
      request: {
        sampling: { maxTokens: 128, temperature: 1 },
        messages: transport.mock.calls[0][0].messages,
      },
      metrics,
    });
    expect(floor.data.runtime.seed).toBe(assemble.mock.calls[0][4].seed);
  });

  it('重新组装预览以父楼为起点，使用当前行动和连接预算，不发送或落盘', async () => {
    await generate();
    const before = await current();
    transport.mockClear();
    client.transport.budget = () => 512;
    const result = await session.prepare({
      saveId,
      expected: before.head,
      client,
      input: '  离开商店  ',
      mode: 'rebuild',
      signal: controller.signal,
    });
    expect(result.draft.parent).toBe(initial.headId);
    expect(result.prompt.request.messages).toEqual([
      { role: 'system', content: '已提交历史长度 1' },
      { role: 'user', content: '离开商店' },
    ]);
    expect(assemble.mock.calls[assemble.mock.calls.length - 1]?.[4].reserve).toBe(512);
    expect(transport).not.toHaveBeenCalled();
    expect(await current()).toEqual(before);
    expect(await store.readDraft(saveId)).toBeUndefined();
  });

  it('按渠道实际输出上限预留上下文，超限或适配后请求变化均在发送前停止', async () => {
    const wire = {
      version: 1,
      groups: [],
      sampling: { maxTokens: 512 },
      estimatedTokens: 80,
      fingerprint: '原请求',
    };
    client.transport.budget = () => 512;
    client.transport.plan = async () => ({ ...wire });
    client.context = 560;
    await expect(generate()).rejects.toThrow('超出');
    expect(assemble.mock.calls[0][4].reserve).toBe(512);
    expect(transport).not.toHaveBeenCalled();
    expect((await current()).head).toEqual(initial);
    client.context = 1024;
    await generate();
    const original = await current();
    expect(original.floor.data.runtime.request).toMatchObject({ wire });
    wire.fingerprint = '已变更';
    await expect(generate(original.head, { mode: 'resample' })).rejects.toThrow('重新组装');
    expect(transport).toHaveBeenCalledOnce();
    expect((await current()).head).toEqual(original.head);
  });

  it('发送前取消不请求，流中取消后忽略迟到的完整答复，不留草稿', async () => {
    const apply = vi.spyOn(rules, 'apply');
    controller.abort();
    expect(await generate()).toEqual({ status: 'cancelled' });
    expect(transport).not.toHaveBeenCalled();
    controller = new AbortController();
    transport.mockImplementationOnce(async (_request, _signal, emit) => {
      emit('第一段');
      emit('迟到');
      return response(-3);
    });
    const preview = vi.fn(() => controller.abort());
    expect(await generate(initial, { onText: preview })).toEqual({ status: 'cancelled' });
    expect(transport).toHaveBeenCalledOnce();
    expect(preview).toHaveBeenCalledOnce();
    expect(apply).not.toHaveBeenCalled();
    expect((await current()).head).toEqual(initial);
    expect(await store.readDraft(saveId)).toBeUndefined();
  });

  it('场外讨论即使返回合法补丁也不能写入草稿、变量或楼层', async () => {
    const prompt = rules.prompt!;
    client.preset = {
      prompt: { ...prompt, discussion: true },
      snapshot: {
        name: '讨论',
        model: 'generic',
        explicit: false,
        enabled: [],
        patch: { id: 'example', version: 'a', entries: [], values: {} },
      },
    };
    transport.mockResolvedValueOnce({
      raw: '<reasoning>内部</reasoning><analyze>草稿</analyze>答复' + reply(delta(-4)).slice(2),
      metrics,
    });
    const result = await session.discuss({
      client,
      saveId,
      expected: initial,
      input: '解释任务',
      mode: 'next',
      signal: controller.signal,
    });
    expect(result).toBe('答复');
    expect(await store.journal(saveId, ['0'])).toMatchObject([
      { kind: 'discussion', text: '答复', input: '解释任务' },
    ]);
    expect((await current()).head).toEqual(initial);
    expect(await store.readDraft(saveId)).toBeUndefined();
    await expect(generate()).rejects.toThrow('讨论');
    expect(transport).toHaveBeenCalledOnce();
  });

  it('预设变化不覆盖原重抽条件，重新组装才使用新采样', async () => {
    client.preset = {
      prompt: { ...rules.prompt!, sampling: { maxTokens: 128, topP: 0.8 } },
      snapshot: {
        name: '旧',
        model: 'generic',
        explicit: false,
        enabled: [],
        patch: { id: 'example', version: 'a', entries: [], values: {} },
      },
    };
    await generate();
    client.preset.prompt.sampling.topP = 0.5;
    await generate((await current()).head, { mode: 'resample' });
    expect(transport.mock.calls[1][0]).toEqual(transport.mock.calls[0][0]);
    await generate((await current()).head, { mode: 'rebuild' });
    expect(transport.mock.calls[2][0].sampling.topP).toBe(0.5);
  });

  it('普通楼层在旧插件不可用时仍能校验和复用原请求，不能套入新插件或绕过请求核验', async () => {
    client.preset = {
      prompt: rules.prompt!,
      snapshot: {
        name: '旧',
        model: 'generic',
        pluginId: 'original',
        explicit: false,
        enabled: [],
        patch: { id: 'old', version: '1', entries: [], values: {} },
      },
    };
    const plan = async () => ({
      version: 1,
      groups: [],
      sampling: { maxTokens: 128 },
      estimatedTokens: 20,
      fingerprint: 'v1',
    });
    client.transport.plan = plan;
    await generate();
    const original = await current();
    client.preset.snapshot.pluginId = 'new';
    await expect(generate(original.head, { mode: 'resample' })).rejects.toThrow('原预设');
    delete client.preset;
    delete client.transport.plan;
    await expect(generate(original.head, { mode: 'resample' })).rejects.toThrow('原预设');
    client.transport.plan = plan;
    expect(await generate(original.head, { mode: 'resample' })).toMatchObject({ status: 'saved' });
    expect(transport.mock.calls[1][0]).toEqual(transport.mock.calls[0][0]);
    expect((await current()).floor.data.runtime.report).toMatchObject({
      notice: expect.stringContaining('旧版插件'),
    });
  });

  it('主线关键事件随正式结算推进，重抽与回退不串入后续事件或隐藏剧情', async () => {
    const id = '事件测试';
    const creation = {
      name: '小林',
      persona: '船夫',
      openingPrompt: '找信',
      characters: [],
      extraEntries: [],
      disabledCharacters: [],
      plot: JSON.stringify({
        剧情设置: { mode: 'main' },
        已确认大纲: {
          标题: '沿江而行',
          章节: [{ title: '渡口', keyEvents: [{ title: '密信', description: '未来线索' }] }],
        },
      }),
    };
    await store.start(id, {
      ...openReference(rules).data,
      creation,
      stat: { 世界: { 时间: '纪元488年-1月-1日-星期日-8:00' }, 事件: {} },
    });
    const get = async () => (await store.branch(id))!;
    const flags = async () => {
      const data = (await get()).floor.data;
      return floorThreads(row(data.runtime.meta), data.stat);
    };
    const patch = (text: string, value: Record<string, unknown>) => ({
      raw: reply({ op: 'replace', path: '/事件', value }).replace('正文', text),
      metrics,
    });
    transport.mockResolvedValueOnce(
      patch('找到了密信', { 开启: true, 标题: '密信', 阶段: '找到信封' }),
    );
    await generate(initial, { saveId: id });
    const first = await get();
    const plot = floorPlot({}, id, creation, first.floor.data.stat);
    expect(plot.outline?.chapters[0].status).toBe('active');
    expect(plot.events[0]).toMatchObject({
      title: '渡口',
      status: 'active',
      visibility: 'revealed',
    });
    expect(await flags()).toMatchObject({
      lastAdvancedTurn: 1,
      nodes: {
        密信: {
          thread: '渡口',
          gist: '找到信封',
          visibility: 'revealed',
          status: 'active',
        },
      },
    });
    transport.mockResolvedValueOnce(
      patch('读完密信', { 标题: '密信', 结束: true, 已完成事件: ['密信'] }),
    );
    await generate(first.head, { saveId: id });
    const end = await get();
    expect((await flags()).nodes.密信.status).toBe('resolved');
    expect(floorPlot({}, id, creation, end.floor.data.stat).outline?.chapters[0].status).toBe(
      'completed',
    );
    transport.mockResolvedValueOnce(
      patch('另有发现', { 开启: true, 标题: '暗道', 阶段: '未打开' }),
    );
    await generate(end.head, { saveId: id, mode: 'resample' });
    expect((await flags()).nodes.密信.status).toBe('active');
    expect((await flags()).nodes.暗道.visibility).toBe('hidden');
    await store.checkout(id, (await get()).head, first.floor.id);
    expect(Object.keys((await flags()).nodes)).toEqual(['密信']);
    expect((await flags()).nodes.密信.status).toBe('active');
  });

  it('受保护重抽沿用原来的记忆顺序和插件告知，保存时只消费本次实际选中的告知', async () => {
    const first = { id: 'a', pluginId: 'shop', text: '首条' };
    const second = { id: 'a', pluginId: '另一插件', text: '新告知' };
    await store.annotate(saveId, initial, (notes) => {
      notes.pluginNotes = [first, second];
    });
    const selection = { memoryIds: ['记忆乙', '记忆甲'], pluginNotes: [first] };
    client.preset = {
      prompt: rules.prompt!,
      snapshot: {
        name: '保护',
        model: 'generic',
        explicit: false,
        protected: true,
        enabled: [],
        patch: { id: 'example', version: 'a', entries: [], values: {} },
      },
    };
    client.transport.plan = async () => ({
      version: 1,
      groups: [],
      sampling: { maxTokens: 128 },
      estimatedTokens: 20,
      fingerprint: 'v1',
    });
    const supply = vi.fn<NonNullable<TurnClient['supplements']>>(async (_p, _i, _s, replay) => ({
      selection: replay ? replay.selection : selection,
    }));
    client.supplements = supply;
    await generate();
    const saved = await current();
    expect(saved.notes?.pluginNotes).toEqual([second]);
    expect(saved.floor.data.runtime.selection).toEqual(selection);
    expect(saved.floor.data.runtime.request).toMatchObject({ messages: [] });
    await generate(saved.head, { mode: 'resample' });
    expect(supply.mock.calls[1][3]).toMatchObject({ selection });
    expect((await current()).notes?.pluginNotes).toEqual([second]);
    expect(transport.mock.calls[1][0]).toEqual(transport.mock.calls[0][0]);
  });

  it('导入的历史选择格式损坏时提示重新组装，不向模型发送错误的重抽', async () => {
    await generate();
    const { head, floor } = await current();
    await store.commit(saveId, head, floor.id, '损坏', {
      ...floor.data,
      runtime: { ...floor.data.runtime, selection: { memoryIds: 5, pluginNotes: [] } },
    });
    await expect(generate((await current()).head, { mode: 'resample' })).rejects.toThrow(
      '记忆或插件记录不完整，请重新组装',
    );
    expect(transport).toHaveBeenCalledOnce();
  });

  it('结算失败保留告知，修正草稿提交后清除，不重复发送', async () => {
    const note = { id: 'a', pluginId: 'shop', text: '一次性' };
    await store.annotate(saveId, initial, (notes) => {
      notes.pluginNotes = [note];
    });
    client.supplements = async () => ({ selection: { memoryIds: [], pluginNotes: [note] } });
    transport.mockResolvedValueOnce({ raw: malformedBlock, metrics });
    const result = await generate();
    if (result.status !== 'draft') throw new Error('应保留草稿');
    expect((await current()).notes?.pluginNotes).toEqual([note]);
    expect(await session.repair(saveId, result.draft, reply())).toMatchObject({ status: 'saved' });
    expect((await current()).notes?.pluginNotes).toEqual([]);
    expect(transport).toHaveBeenCalledOnce();
  });

  it('受保护预设不把请求正文和临时宏持久化', async () => {
    client.preset = {
      prompt: rules.prompt!,
      snapshot: {
        name: '限阅',
        model: 'generic',
        explicit: false,
        protected: true,
        enabled: [],
        patch: { id: 'example', version: 'a', entries: [], values: {} },
      },
    };
    transport.mockRejectedValueOnce(new Error('断流'));
    await generate();
    const saved = await store.readDraft(saveId);
    expect(saved?.runtime).toMatchObject({ request: { messages: [] }, template: { macros: {} } });
    expect(JSON.stringify(saved)).not.toContain('已提交历史长度');
    await store.discardDraft(saveId, saved!.id);
    await generate();
    expect((await current()).floor.data.runtime).toMatchObject({
      request: { messages: [] },
      template: { macros: {} },
    });
  });

  it('进入保存阶段后，晚到的取消不能把成功提交报告为取消', async () => {
    const result = await generate(initial, {
      onStage: (s) => {
        if (s === 'save') controller.abort();
      },
    });
    expect(result).toEqual({ status: 'saved', id: (await current()).head.headId });
    expect((await current()).history).toHaveLength(2);
  });

  it('断流保留部分原文和请求，重新生成按当前参数重新组装，不重复提交模板写入', async () => {
    transport.mockImplementationOnce(async (_request, _signal, emit) => {
      emit('片段');
      throw new Error('断流');
    });
    expect(await generate()).toMatchObject({ status: 'draft', persisted: true });
    const retry = await store.readDraft(saveId);
    if (!retry) throw new Error('断流未保留草稿');
    expect(retry).toMatchObject({ raw: '片段', stage: 'generate', input: '买面包', parent: '0' });
    expect(retry.data).toBeUndefined();
    expect((await current()).floor.data.runtime.template).toBeUndefined();
    await expect(session.repair(saveId, retry, reply())).rejects.toThrow('完整回复');
    rules.prompt!.sampling.temperature = 0.3;
    const result = await generate(initial, { retry, input: '不得替换原输入' });
    expect(result.status).toBe('saved');
    expect(transport.mock.calls[1][0].sampling.temperature).toBe(0.3);
    expect(assemble).toHaveBeenCalledTimes(2);
    const { floor } = await current();
    expect(floor.id).not.toBe(retry.id);
    expect(floor.data.input).toBe('买面包');
    expect(floor.data.runtime.template).toMatchObject({ macros: { 次数: '1' } });
    expect(await store.readDraft(saveId)).toBeUndefined();
  });

  it('仅在玩家明确补全后从原父楼重新校验断流草稿，保留原文和一次请求记录', async () => {
    transport.mockImplementationOnce(async (_request, _signal, emit) => {
      emit('正文<UpdateVariable>');
      throw new Error('断流');
    });
    await generate();
    const partial = (await store.readDraft(saveId))!;
    const confirm = { completePartial: true };
    await expect(session.repair(saveId, partial, partial.raw + ' ', confirm)).rejects.toThrow(
      '请先补全',
    );
    expect((await current()).head).toEqual(initial);
    const result = await session.repair(saveId, partial, reply(delta(-2)), confirm);
    expect(result.status).toBe('saved');
    const { floor } = await current();
    expect(floor.data.stat).toHaveProperty('主角.金钱', 8);
    expect(floor.data.runtime).toMatchObject({
      originalRaw: partial.raw,
      correction: true,
      metrics,
    });
    expect(await store.readDraft(saveId)).toBeUndefined();
    expect(transport).toHaveBeenCalledOnce();
    expect(assemble).toHaveBeenCalledOnce();
  });

  it('重生成后候选与草稿双写失败，重试保存仍只清理被替换的草稿', async () => {
    transport.mockRejectedValueOnce(new Error('连接中断'));
    const first = await generate();
    if (first.status !== 'draft') throw new Error('缺少首份草稿');
    vi.spyOn(store, 'commit').mockRejectedValueOnce(new Error('容量不足'));
    vi.spyOn(store, 'saveDraft').mockRejectedValueOnce(new Error('容量不足'));
    const retry = await generate(initial, { retry: first.draft });
    if (retry.status !== 'draft' || retry.persisted) throw new Error('缺少内存候选');
    expect((await store.readDraft(saveId))?.id).toBe(first.draft.id);
    expect((await current()).head).toEqual(initial);
    expect(await session.commit(saveId, retry.draft)).toEqual({
      status: 'saved',
      id: retry.draft.id,
    });
    expect(await store.readDraft(saveId)).toBeUndefined();
    expect((await current()).floor.data.stat.主角).toEqual({ 金钱: 9 });
    expect(transport).toHaveBeenCalledTimes(2);
  });

  it('无效增量和未知操作只记录告警，同一楼的有效更新仍会保存', async () => {
    const raw = reply(
      delta(-4),
      { op: 'delta', path: '/主角/金钱', value: '无效增量' },
      { op: '未知', path: '/主角/金钱', value: 99 },
      delta(1),
    );
    transport.mockResolvedValueOnce({ raw, metrics });
    expect(await generate()).toMatchObject({ status: 'saved' });
    const { floor } = await current();
    expect(floor.data.stat.主角).toEqual({ 金钱: 7 });
    expect(floor.data.runtime.warnings).toHaveLength(2);
    expect(await store.readDraft(saveId)).toBeUndefined();
  });

  it('修正包含格式错误的回复时始终从原父楼结算，并保留首次原文', async () => {
    const original = reply(delta(-4)) + malformedBlock;
    transport.mockResolvedValueOnce({ raw: original, metrics });
    const first = await generate();
    if (first.status !== 'draft') throw new Error('格式错误未保留草稿');
    expect(first.draft.stage).toBe('settle');
    const again = await session.repair(saveId, first.draft, reply(delta(-2)) + malformedBlock);
    if (again.status !== 'draft') throw new Error('修正失败时未保留草稿');
    expect(again.draft.id).not.toBe(first.draft.id);
    expect((await current()).floor.data.stat.主角).toEqual({ 金钱: 10 });
    const corrected = reply(delta(-2));
    const result = await session.repair(saveId, again.draft, corrected);
    expect(result).toEqual({ status: 'saved', id: (await current()).head.headId });
    expect((await current()).head.headId).not.toBe(again.draft.id);
    expect((await current()).floor).toMatchObject({
      parentId: '0',
      data: {
        stat: { 主角: { 金钱: 8 } },
        raw: corrected,
        runtime: { originalRaw: original, metrics },
      },
    });
    expect(await store.readDraft(saveId)).toBeUndefined();
    expect(transport).toHaveBeenCalledOnce();
    expect(assemble).toHaveBeenCalledOnce();
  });

  it('两页修正同一草稿时旧页不能提交、重新生成或丢弃另一页的修正', async () => {
    transport.mockResolvedValueOnce({ raw: '正文' + malformedBlock, metrics });
    const first = await generate();
    if (first.status !== 'draft' || !first.persisted) throw new Error('未保留待修正草稿');
    const other = new FloorStore(name);
    try {
      const old = (await other.readDraft(saveId))!;
      const newer = await session.repair(saveId, first.draft, '修正正文' + malformedBlock);
      if (newer.status !== 'draft' || !newer.persisted) throw new Error('未保存修正');
      const stale = await new TurnSession(other, rules).repair(saveId, old, reply(delta(-2)));
      if (stale.status !== 'draft') throw new Error('过期修正不应提交');
      expect(stale.persisted).toBe(false);
      expect(stale.draft.raw).toBe(reply(delta(-2)));
      expect(stale.draft.replaces).toBe(old.id);
      await expect(generate(initial, { retry: old })).rejects.toThrow('草稿已被修正');
      await expect(generate()).rejects.toThrow('已有其他草稿');
      expect(transport).toHaveBeenCalledOnce();
      await other.discardDraft(saveId, old.id);
      expect(await other.readDraft(saveId)).toEqual(newer.draft);
      expect((await current()).head).toEqual(initial);
    } finally {
      other.close();
    }
  });

  it('重生成过程中另一页已丢弃草稿时，完成的候选只留在内存且不能借重试保存复活', async () => {
    transport.mockRejectedValueOnce(new Error('断流'));
    const first = await generate();
    if (first.status !== 'draft') throw new Error('未生成草稿');
    transport.mockImplementationOnce(async () => {
      await store.discardDraft(saveId, first.draft.id);
      return response(-2);
    });
    const result = await generate(initial, { retry: first.draft });
    if (result.status !== 'draft' || result.persisted) throw new Error('需要保留内存候选');
    expect(result.draft.data?.stat.主角).toEqual({ 金钱: 8 });
    expect(await session.commit(saveId, result.draft)).toMatchObject({
      status: 'draft',
      persisted: false,
    });
    expect(await store.readDraft(saveId)).toBeUndefined();
    expect((await current()).head).toEqual(initial);
  });

  it('首次写草稿时容量不足，内存中的修正仍可提交，无需先在库中创建草稿', async () => {
    transport.mockResolvedValueOnce({ raw: '正文' + malformedBlock, metrics });
    vi.spyOn(store, 'saveDraft').mockRejectedValueOnce(new Error('容量不足'));
    const first = await generate();
    if (first.status !== 'draft' || first.persisted) throw new Error('需要保留内存草稿');
    expect(first.draft.replaces).toBeNull();
    expect(await session.repair(saveId, first.draft, reply(delta(-2)))).toMatchObject({
      status: 'saved',
    });
    expect((await current()).floor.data.stat.主角).toEqual({ 金钱: 8 });
    expect(transport).toHaveBeenCalledOnce();
    expect(await store.readDraft(saveId)).toBeUndefined();
  });

  it('已落盘的保存候选被丢弃后，另一页不能再提交它或恢复旧草稿', async () => {
    vi.spyOn(store, 'commit').mockRejectedValueOnce(new Error('容量不足'));
    const pending = await generate();
    if (pending.status !== 'draft' || !pending.persisted) throw new Error('需要有已保存的候选');
    await store.discardDraft(saveId, pending.draft.id);
    expect(await session.commit(saveId, pending.draft)).toMatchObject({
      status: 'draft',
      persisted: false,
    });
    expect(await store.readDraft(saveId)).toBeUndefined();
    expect((await current()).head).toEqual(initial);
  });

  it('保存失败后重开数据库，可幂等提交已结算候选，不重复掷骰、执行自动化或生成', async () => {
    const apply = vi.spyOn(rules, 'apply');
    vi.spyOn(store, 'commit').mockRejectedValueOnce(new Error('配额不足'));
    expect(await generate()).toMatchObject({
      status: 'draft',
      persisted: true,
      draft: { stage: 'save' },
    });
    expect((await current()).head).toEqual(initial);
    store.close();
    store = new FloorStore(name);
    session = new TurnSession(store, rules);
    const pending = await store.readDraft(saveId);
    if (!pending?.data) throw new Error('未保留待保存候选');
    for (let i = 0; i < 2; i++) {
      expect(await session.commit(saveId, pending)).toEqual({ status: 'saved', id: pending.id });
    }
    const view = await current();
    expect(view.head).toEqual({ headId: pending.id, revision: 1 });
    expect(view.floor.data).toEqual(pending.data);
    expect(await store.readDraft(saveId)).toBeUndefined();
    expect(apply).toHaveBeenCalledOnce();
    expect(transport).toHaveBeenCalledOnce();
    expect(assemble).toHaveBeenCalledOnce();
  });

  it('重抽保留原请求，重新组装使用新条件，两者均读取同一父楼。切回旧分支后历史隔离', async () => {
    await generate();
    const parent = await current();
    transport.mockResolvedValueOnce(response(-2));
    await generate(parent.head, { input: '买果汁' });
    const original = await current();
    transport.mockResolvedValueOnce(response(-3));
    await generate(original.head, { mode: 'resample', input: '忽略输入框' });
    const sibling = await current();
    expect(transport.mock.calls[2][0]).toEqual(transport.mock.calls[1][0]);
    expect(assemble).toHaveBeenCalledTimes(2);
    expect(sibling.floor).toMatchObject({
      parentId: parent.floor.id,
      data: {
        input: '买果汁',
        stat: { 主角: { 金钱: 6 } },
        runtime: {
          seed: original.floor.data.runtime.seed,
          template: original.floor.data.runtime.template,
        },
      },
    });
    client.model = '另一模型';
    await expect(generate(sibling.head, { mode: 'resample' })).rejects.toThrow('重新组装');
    expect(transport).toHaveBeenCalledTimes(3);
    transport.mockResolvedValueOnce(response(-4));
    await generate(sibling.head, { mode: 'rebuild', input: '改买牛奶' });
    const rebuilt = await current();
    expect(rebuilt.floor).toMatchObject({
      parentId: parent.floor.id,
      data: {
        input: '改买牛奶',
        stat: { 主角: { 金钱: 5 } },
        runtime: { template: { macros: { 次数: '2' } }, request: { model: '另一模型' } },
      },
    });
    expect(rebuilt.floors).toHaveLength(5);
    expect(assemble.mock.calls[2][2]).toEqual(parent.history);
    await store.checkout(saveId, rebuilt.head, original.floor.id);
    const restored = await current();
    expect(restored.floor).toEqual(original.floor);
    await generate(restored.head, { input: '继续' });
    expect(assemble.mock.calls[3][2]).toEqual(original.history);
    expect((await current()).floor.data.stat.主角).toEqual({ 金钱: 6 });
  });

  it('另一窗口切走再切回后，旧请求不能覆盖进度或写入过期草稿', async () => {
    await generate();
    const original = await current();
    const other = new FloorStore(name);
    try {
      transport.mockImplementationOnce(async () => {
        await other.checkout(saveId, original.head, '0');
        await other.checkout(saveId, (await current()).head, original.floor.id);
        return response(-4);
      });
      const result = await generate(original.head);
      expect(result).toMatchObject({ status: 'draft', persisted: false });
      const restored = await current();
      expect(restored.floor).toEqual(original.floor);
      expect(restored.head.revision).toBe(original.head.revision + 2);
      expect(await other.readDraft(saveId)).toBeUndefined();
      await expect(generate(original.head)).rejects.toThrow('已变化');
      expect(transport).toHaveBeenCalledTimes(2);
    } finally {
      other.close();
    }
  });

  describe('CTX-01 交付结算闭环（六组表格用例、修正重试、重抽与分支恢复）', () => {
    const heroHerb = '/主角/背包/草药';
    const merchantHerb = '/关系列表/药商/背包/草药';
    const herb = (数量: number) => ({ 数量, 品质: '普通', 标签: ['材料'], _隐藏: false });
    const rewardOps = [
      { op: 'delta', path: '/主角/金钱', value: 350 },
      { op: 'replace', path: '/任务列表/采药委托/状态', value: '已完成' },
    ];
    const delivery: DeliveryIntent = {
      quest: '采药委托',
      item: '草药',
      quantity: 20,
      recipient: '药商',
    };

    function deliveryRules(): ReplayRules {
      const base = sample();
      return {
        ...base,
        normalize(stat) {
          const copy = structuredClone(stat) as {
            主角?: { 背包?: Record<string, { 数量?: number; _隐藏?: boolean }> };
            关系列表?: Record<
              string,
              { 背包?: Record<string, { 数量?: number; _隐藏?: boolean }> }
            >;
          };
          const bags = [
            copy.主角?.背包,
            ...Object.values(copy.关系列表 ?? {}).map((npc) => npc.背包),
          ];
          for (const bag of bags) {
            if (!bag) continue;
            for (const [key, item] of Object.entries(bag)) {
              if (item && typeof item.数量 === 'number' && item.数量 <= 0) {
                Reflect.deleteProperty(bag, key);
              } else if (item) {
                item._隐藏 ??= false;
              }
            }
          }
          return copy;
        },
      };
    }

    async function startDeliverySave(
      id: string,
      held: number,
      objective = '向药商交付「草药」×20',
      extraQuests: Record<string, Record<string, unknown>> = {},
    ) {
      const localRules = deliveryRules();
      const opening = openReference(localRules).data;
      opening.stat = {
        主角: {
          金钱: 0,
          背包: held > 0 ? { 草药: herb(held) } : {},
          装备: {},
        },
        关系列表: {
          药商: { 在场: true, _隐藏: false, 背包: {}, 装备: {} },
        },
        任务列表: {
          采药委托: {
            状态: '进行中',
            关注度: '高',
            进展: `已持有 ${held} 株草药`,
            详情: '药商委托采集草药',
            目标: objective,
            奖励: '350Z',
          },
          ...extraQuests,
        },
      };
      await store.start(id, opening);
      return { localSession: new TurnSession(store, localRules), localRules, opening };
    }

    it.each([
      '将二十株草药送至药铺，由药商亲手点数验收',
      '将20株草药送至药铺，由药商亲手点数验收',
      '向药商交付20株草药',
      '将20株草药交给药商',
      '交付「草药」×20 和「药瓶」×1',
      '交付20株草药给药商',
    ])('review-交付未扣货时保留草稿 %s', async (objective) => {
      const c6 = await startDeliverySave('用例6', 8, objective);
      transport.mockResolvedValueOnce({
        raw: reply(...rewardOps),
        metrics,
      });
      const r6 = await c6.localSession.generate({
        saveId: '用例6',
        expected: initial,
        client,
        input: '直接领取草药委托报酬',
        mode: 'next',
        signal: controller.signal,
      });
      expect(r6.status).toBe('draft');
      expect((await store.branch('用例6'))!.floor.data.stat).toMatchObject({
        主角: { 金钱: 0, 背包: { 草药: { 数量: 8 } } },
        任务列表: { 采药委托: { 状态: '进行中' } },
      });
    });

    const regularObjective = '向药商交付「草药」×20';
    const twoItems = '向药商交付「草药」×20 和「药瓶」×1';
    const sendObjective = '将二十株草药送至药铺，由药商亲手点数验收';
    it.each([
      ['原卡正常', regularObjective, 20, true, 'saved'],
      ['正常送至', sendObjective, 20, false, 'saved'],
      ['显式少交', regularObjective, 1, true, 'draft'],
      ['显式少交有结构', regularObjective, 1, true, 'draft'],
      ['多物品少交', twoItems, 20, true, 'draft'],
      ['自动多物品少交', twoItems, 20, false, 'draft'],
      ['自动少交', regularObjective, 1, false, 'draft'],
      ['少交送至', sendObjective, 1, false, 'draft'],
      ['少交一半', regularObjective, 10, false, 'draft'],
      ['收款无交付', regularObjective, 0, false, 'draft'],
      ['交到未扣货', '将20株草药交到药商手中', 0, false, 'draft'],
      ['交至未扣货', '将20株草药交至药铺', 0, false, 'draft'],
      ['递交未扣货', '向药商递交20株草药', 0, false, 'draft'],
      ['上缴未扣货', '向药商上缴20株草药', 0, false, 'draft'],
    ] as const)('recheck-原卡 %s', async (variant, objective, count, explicit, expected) => {
      const c = await startDeliverySave(
        '补测',
        20,
        objective,
        variant === '显式少交有结构'
          ? {
              采药委托: {
                状态: '进行中',
                目标: objective,
                交付目标: { 物品: '草药', 数量: 20, 接收方: '药商' },
                奖励: '350Z',
              },
            }
          : {},
      );
      const intent = { ...delivery, quantity: count };
      transport.mockResolvedValueOnce({
        raw:
          count === 0
            ? reply(...rewardOps)
            : reply(
                { op: 'delta', path: heroHerb + '/数量', value: -count },
                {
                  op: 'insert',
                  path: merchantHerb,
                  value: { 数量: count, 品质: '普通', 标签: ['材料'] },
                },
                ...rewardOps,
              ),
        metrics,
      });
      const r = await c.localSession.generate({
        saveId: '补测',
        expected: initial,
        client,
        input: explicit ? deliveryInput(c.opening.stat, intent) : '交付草药领取委托报酬',
        ...(explicit ? { delivery: intent } : {}),
        mode: 'next',
        signal: controller.signal,
      });
      const state = (await store.branch('补测'))!.floor.data.stat;
      expect(r.status, JSON.stringify({ variant, hero: state.主角, quests: state.任务列表 })).toBe(
        expected,
      );
      if (expected === 'saved')
        expect(state).toMatchObject({
          主角: { 金钱: 350, 背包: {} },
          关系列表: { 药商: { 背包: { 草药: { 数量: 20 } } } },
          任务列表: { 采药委托: { 状态: '已完成' } },
        });
      if (expected === 'draft')
        expect(state).toMatchObject({
          主角: { 金钱: 0, 背包: { 草药: { 数量: 20 } } },
          任务列表: { 采药委托: { 状态: '进行中' } },
        });
    });

    it.each([
      ['未指定接收方自用', '将20株草药交至药铺', false, false],
      ['已指定接收方自用', regularObjective, false, false],
      ['给药商的私下赠礼', regularObjective, true, false],
      ['正常分批交至药铺', '将20株草药交至药铺', false, true],
      ['正常分批交给药商', regularObjective, true, true],
    ] as const)('round4-分批入账须关联任务 %s', async (id, objective, transfer, related) => {
      const c = await startDeliverySave(id, 20, objective);
      const debit = { op: 'delta', path: heroHerb + '/数量', value: -10 };
      const firstOps = [
        debit,
        ...(transfer
          ? [
              {
                op: 'insert',
                path: merchantHerb,
                value: { 数量: 10, 品质: '普通', 标签: ['材料'] },
              },
            ]
          : []),
        ...(related
          ? [
              {
                op: 'replace',
                path: '/任务列表/采药委托/进展',
                value: '任务已交 10 株，还差 10 株',
              },
            ]
          : []),
      ];
      transport.mockResolvedValueOnce({
        raw: reply(...firstOps).replace(
          '正文',
          related
            ? '药铺登记首批委托交货。'
            : transfer
              ? '药商收下私人赠礼，不计委托。'
              : '自用十株草药熬制药汤，委托尚未交货。',
        ),
        metrics,
      });
      const first = await c.localSession.generate({
        saveId: id,
        expected: initial,
        client,
        input: related
          ? '交付首批10株委托草药'
          : transfer
            ? '自费送药商10株草药作私人谢礼，不抵委托'
            : '用10株草药煎药自用，不交委托',
        mode: 'next',
        signal: controller.signal,
      });
      expect(first.status).toBe('saved');
      const branch = (await store.branch(id))!;
      const secondOps = [
        debit,
        ...(transfer ? [{ op: 'delta', path: merchantHerb + '/数量', value: 10 }] : []),
        ...rewardOps,
      ];
      transport.mockResolvedValueOnce({ raw: reply(...secondOps), metrics });
      const second = await c.localSession.generate({
        saveId: id,
        expected: branch.head,
        client,
        input: '把最后10株草药交付委托并领款',
        mode: 'next',
        signal: controller.signal,
      });
      const final = (await store.branch(id))!.floor.data.stat;
      const evidence = JSON.stringify({
        id,
        ledger: branch.floor.data.runtime.questDeliveries,
        hero: final.主角,
        quest: final.任务列表,
      });
      expect(second.status, evidence).toBe(related ? 'saved' : 'draft');
      expect(final).toMatchObject(
        related
          ? { 主角: { 金钱: 350 }, 任务列表: { 采药委托: { 状态: '已完成' } } }
          : {
              主角: { 金钱: 0, 背包: { 草药: { 数量: 10 } } },
              任务列表: { 采药委托: { 状态: '进行中' } },
            },
      );
    });

    it('round4-指定赠礼不能抵消同物品同接收方的委托', async () => {
      const id = '指定赠礼和交付';
      const c = await startDeliverySave(id, 20, regularObjective);
      const gift = { item: '草药', recipient: '药商', quantity: 20 };
      transport.mockResolvedValueOnce({
        raw: reply({ op: 'move', from: heroHerb, to: merchantHerb }).replace(
          '正文',
          '药商收下私人赠礼，委托仍需另行交付。',
        ),
        metrics,
      });
      const first = await c.localSession.generate({
        saveId: id,
        expected: initial,
        client,
        gift,
        input: giftInput(gift)!,
        mode: 'next',
        signal: controller.signal,
      });
      expect(first.status, first.status === 'draft' ? first.draft.error : undefined).toBe('saved');
      const branch = (await store.branch(id))!;
      expect(branch.floor.data.runtime.gift).toEqual(gift);
      expect(branch.floor.data.stat).toMatchObject({
        主角: { 金钱: 0 },
        关系列表: { 药商: { 背包: { 草药: { 数量: 20 } } } },
        任务列表: { 采药委托: { 状态: '进行中' } },
      });
      transport.mockResolvedValueOnce({ raw: reply(...rewardOps), metrics });
      const second = await c.localSession.generate({
        saveId: id,
        expected: branch.head,
        client,
        input: '直接领取草药委托报酬',
        mode: 'next',
        signal: controller.signal,
      });
      const final = (await store.branch(id))!.floor.data.stat;
      const evidence = JSON.stringify({
        gift: branch.floor.data.runtime.gift,
        ledger: branch.floor.data.runtime.questDeliveries,
        hero: final.主角,
        quest: final.任务列表,
      });
      expect(second.status, evidence).toBe('draft');
      expect(branch.floor.data.runtime.questDeliveries).toBeUndefined();
      expect(final).toMatchObject({
        主角: { 金钱: 0 },
        任务列表: { 采药委托: { 状态: '进行中' } },
      });
    });

    it.each([
      ['纯文本只交草药，药瓶自用', '文本', false],
      ['纯文本两项均已交付', '文本', true],
      ['结构化目标搭配文本进展，只交草药', '混合', false],
      ['结构化进度只交草药，药瓶自用', '结构化', false],
      ['结构化目标搭配文本进展，两项均已交付', '混合', true],
      ['结构化两项均已交付', '结构化', true],
    ] as const)('round5-分批进展按物品归属 %s', async (id, mode, both) => {
      const rules = deliveryRules();
      const opening = openReference(rules).data;
      opening.stat = {
        主角: { 金钱: 0, 背包: { 草药: herb(20), 药瓶: herb(1) }, 装备: {} },
        关系列表: {},
        任务列表: {
          采药委托: {
            状态: '进行中',
            目标: '交付「草药」×20 和「药瓶」×1',
            进展: '待交货',
            ...(mode === '文本'
              ? {}
              : {
                  交付目标: [
                    { 物品: '草药', 数量: 20 },
                    { 物品: '药瓶', 数量: 1 },
                  ],
                }),
            ...(mode === '结构化' ? { 交付进度: { 草药: 0, 药瓶: 0 } } : {}),
            奖励: '350Z',
          },
        },
      };
      await store.start(id, opening);
      const local = new TurnSession(store, rules);
      const input = both
        ? '委托首批交付10株草药和1个药瓶'
        : '委托首批只交付10株草药，另用掉自己的1个药瓶熬药';
      const update =
        mode === '结构化'
          ? {
              op: 'replace',
              path: '/任务列表/采药委托/交付进度',
              value: { 草药: 10, 药瓶: both ? 1 : 0 },
            }
          : {
              op: 'replace',
              path: '/任务列表/采药委托/进展',
              value: both ? '已交付10株草药，已交付1个药瓶' : '已交付10株草药',
            };
      const debit = { op: 'delta', path: heroHerb + '/数量', value: -10 };
      transport.mockResolvedValueOnce({
        raw: reply(debit, { op: 'delta', path: '/主角/背包/药瓶/数量', value: -1 }, update).replace(
          '正文',
          input,
        ),
        metrics,
      });
      const first = await local.generate({
        saveId: id,
        expected: initial,
        client,
        input,
        mode: 'next',
        signal: controller.signal,
      });
      expect(first.status, first.status === 'draft' ? first.draft.error : undefined).toBe('saved');
      const branch = (await store.branch(id))!;
      transport.mockResolvedValueOnce({ raw: reply(debit, ...rewardOps), metrics });
      const second = await local.generate({
        saveId: id,
        expected: branch.head,
        client,
        input: '只交剩余10株草药并领款',
        mode: 'next',
        signal: controller.signal,
      });
      const final = (await store.branch(id))!.floor.data.stat;
      const evidence = JSON.stringify({
        id,
        ledger: branch.floor.data.runtime.questDeliveries,
        hero: final.主角,
        quest: final.任务列表,
      });
      expect(second.status, evidence).toBe(both ? 'saved' : 'draft');
      expect(branch.floor.data.runtime.questDeliveries).toMatchObject({
        采药委托: { delivered: expect.arrayContaining([{ item: '草药', delivered: 10 }]) },
      });
      if (!both)
        expect(branch.floor.data.runtime.questDeliveries).toMatchObject({
          采药委托: { delivered: [{ item: '草药', delivered: 10 }] },
        });
      expect(final).toMatchObject(
        both
          ? { 主角: { 金钱: 350 }, 任务列表: { 采药委托: { 状态: '已完成' } } }
          : {
              主角: { 金钱: 0, 背包: { 草药: { 数量: 10 } } },
              任务列表: { 采药委托: { 状态: '进行中' } },
            },
      );
    });

    it.each([true, false])(
      'recheck-分批交货 10+10 应能一次结单，第二轮显式行动 %s',
      async (explicit) => {
        const id = '分批交付';
        const c = await startDeliverySave(id, 20, regularObjective);
        const intent = { ...delivery, quantity: 10 };
        transport.mockResolvedValueOnce({
          raw: reply(
            { op: 'delta', path: heroHerb + '/数量', value: -10 },
            { op: 'insert', path: merchantHerb, value: { 数量: 10, 品质: '普通', 标签: ['材料'] } },
            {
              op: 'replace',
              path: '/任务列表/采药委托/进展',
              value: '药商已收到 10 株草药，余 10 株',
            },
          ),
          metrics,
        });
        const first = await c.localSession.generate({
          saveId: id,
          expected: initial,
          client,
          input: deliveryInput(c.opening.stat, intent),
          delivery: intent,
          mode: 'next',
          signal: controller.signal,
        });
        expect(first.status).toBe('saved');
        const branch = (await store.branch(id))!;
        expect(branch.floor.data.stat).toMatchObject({
          主角: { 金钱: 0, 背包: { 草药: { 数量: 10 } } },
          关系列表: { 药商: { 背包: { 草药: { 数量: 10 } } } },
          任务列表: { 采药委托: { 状态: '进行中' } },
        });
        transport.mockResolvedValueOnce({
          raw: reply(
            { op: 'delta', path: heroHerb + '/数量', value: -10 },
            { op: 'delta', path: merchantHerb + '/数量', value: 10 },
            ...rewardOps,
          ),
          metrics,
        });
        const second = await c.localSession.generate({
          saveId: id,
          expected: branch.head,
          client,
          ...(explicit
            ? { input: deliveryInput(branch.floor.data.stat, intent), delivery: intent }
            : { input: '交付剩余10株并领取委托报酬' }),
          mode: 'next',
          signal: controller.signal,
        });
        expect(second.status, second.status === 'draft' ? second.draft.error : undefined).toBe(
          'saved',
        );
        expect((await store.branch(id))!.floor.data.stat).toMatchObject({
          主角: { 金钱: 350, 背包: {} },
          关系列表: { 药商: { 背包: { 草药: { 数量: 20 } } } },
          任务列表: { 采药委托: { 状态: '已完成' } },
        });
      },
    );
    it.each([
      ['交到药商手中', '将20株草药交到药商手中', true],
      ['交至药铺', '将20株草药交至药铺', false],
      ['递交', '向药商递交20株草药', true],
      ['上缴', '向药商上缴20株草药', true],
    ] as const)(
      '交货措辞正向扣货放行与接收方核对 %s',
      async (label, objective, requiresMerchant) => {
        const id = `措辞正向-${label}`;
        const c = await startDeliverySave(id, 20, objective);
        if (requiresMerchant) {
          // 有明确接收方时单边扣货仍拦为草稿
          transport.mockResolvedValueOnce({
            raw: reply({ op: 'delta', path: heroHerb + '/数量', value: -20 }, ...rewardOps),
            metrics,
          });
          const unilateral = await c.localSession.generate({
            saveId: id,
            expected: initial,
            client,
            input: '交付草药并领奖',
            mode: 'next',
            signal: controller.signal,
          });
          expect(unilateral.status).toBe('draft');
          if (unilateral.status === 'draft') {
            expect(unilateral.draft.error).toContain('转入药商背包');
            const repaired = await c.localSession.repair(
              id,
              unilateral.draft,
              reply(
                { op: 'delta', path: heroHerb + '/数量', value: -20 },
                {
                  op: 'insert',
                  path: merchantHerb,
                  value: { 数量: 20, 品质: '普通', 标签: ['材料'] },
                },
                ...rewardOps,
              ),
            );
            expect(repaired.status).toBe('saved');
          }
          expect((await store.branch(id))!.floor.data.stat).toMatchObject({
            主角: { 金钱: 350, 背包: {} },
            关系列表: { 药商: { 背包: { 草药: { 数量: 20 } } } },
            任务列表: { 采药委托: { 状态: '已完成' } },
          });
        } else {
          // 未建模店铺（仅药铺）单边扣货足额通过
          transport.mockResolvedValueOnce({
            raw: reply({ op: 'delta', path: heroHerb + '/数量', value: -20 }, ...rewardOps),
            metrics,
          });
          const ok = await c.localSession.generate({
            saveId: id,
            expected: initial,
            client,
            input: '将草药交至药铺',
            mode: 'next',
            signal: controller.signal,
          });
          expect(ok.status).toBe('saved');
          expect((await store.branch(id))!.floor.data.stat).toMatchObject({
            主角: { 金钱: 350, 背包: {} },
            任务列表: { 采药委托: { 状态: '已完成' } },
          });
        }
      },
    );

    it('显式部分交付在任务保持进行中时允许分批转交，不误拦非交货及纯货币缴费任务', async () => {
      // 1. 单物品显式部分交付（10 / 20）且任务保持进行中 → 放行
      const partialSingle = await startDeliverySave('部分交付档', 20, regularObjective);
      const partialIntent: DeliveryIntent = { ...delivery, quantity: 10 };
      transport.mockResolvedValueOnce({
        raw: reply(
          { op: 'delta', path: heroHerb + '/数量', value: -10 },
          { op: 'insert', path: merchantHerb, value: { 数量: 10, 品质: '普通', 标签: ['材料'] } },
        ),
        metrics,
      });
      const rPartial = await partialSingle.localSession.generate({
        saveId: '部分交付档',
        expected: initial,
        client,
        input: deliveryInput(partialSingle.opening.stat, partialIntent),
        delivery: partialIntent,
        mode: 'next',
        signal: controller.signal,
      });
      expect(rPartial.status).toBe('saved');
      expect((await store.branch('部分交付档'))!.floor.data.stat).toMatchObject({
        主角: { 金钱: 0, 背包: { 草药: { 数量: 10 } } },
        关系列表: { 药商: { 背包: { 草药: { 数量: 10 } } } },
        任务列表: { 采药委托: { 状态: '进行中' } },
      });

      // 2. 多物品任务仅先显式交付草药×20 且任务保持进行中 → 放行
      const partialMulti = await startDeliverySave('多物部分档', 20, twoItems);
      transport.mockResolvedValueOnce({
        raw: reply(
          { op: 'delta', path: heroHerb + '/数量', value: -20 },
          { op: 'insert', path: merchantHerb, value: { 数量: 20, 品质: '普通', 标签: ['材料'] } },
        ),
        metrics,
      });
      const rMultiPartial = await partialMulti.localSession.generate({
        saveId: '多物部分档',
        expected: initial,
        client,
        input: deliveryInput(partialMulti.opening.stat, delivery),
        delivery,
        mode: 'next',
        signal: controller.signal,
      });
      expect(rMultiPartial.status).toBe('saved');
      expect((await store.branch('多物部分档'))!.floor.data.stat).toMatchObject({
        主角: { 金钱: 0, 背包: {} },
        关系列表: { 药商: { 背包: { 草药: { 数量: 20 } } } },
        任务列表: { 采药委托: { 状态: '进行中' } },
      });

      // 3. 非交货措辞（交谈/交流/交涉/交手/交锋/交易/交接班）与纯货币缴费（缴纳/上缴税费）零误拦
      const negSave = await startDeliverySave('缴费与非交货对照', 20, regularObjective, {
        缴纳关税: { 状态: '进行中', 目标: '向城门官缴纳100金币入城税', 奖励: '50Z' },
        上缴罚款: { 状态: '进行中', 目标: '向卫兵队长上缴50Z罚款', 奖励: '30Z' },
        商谈协议: { 状态: '进行中', 目标: '与药商交涉并交易情报', 奖励: '40Z' },
        哨所换防: { 状态: '进行中', 目标: '与城门卫兵交接班', 奖励: '60Z' },
      });
      transport.mockResolvedValueOnce({
        raw: reply(
          { op: 'delta', path: '/主角/金钱', value: 180 },
          { op: 'replace', path: '/任务列表/缴纳关税/状态', value: '已完成' },
          { op: 'replace', path: '/任务列表/上缴罚款/状态', value: '已完成' },
          { op: 'replace', path: '/任务列表/商谈协议/状态', value: '已完成' },
          { op: 'replace', path: '/任务列表/哨所换防/状态', value: '已完成' },
        ),
        metrics,
      });
      const negResult = await negSave.localSession.generate({
        saveId: '缴费与非交货对照',
        expected: initial,
        client,
        input: '完成缴费与日常任务',
        mode: 'next',
        signal: controller.signal,
      });
      expect(negResult.status).toBe('saved');
      expect((await store.branch('缴费与非交货对照'))!.floor.data.stat).toMatchObject({
        主角: { 金钱: 180, 背包: { 草药: { 数量: 20 } } },
        任务列表: {
          采药委托: { 状态: '进行中' },
          缴纳关税: { 状态: '已完成' },
          上缴罚款: { 状态: '已完成' },
          商谈协议: { 状态: '已完成' },
          哨所换防: { 状态: '已完成' },
        },
      });
    });

    it('通过完整 TurnSession 重放全部六组表格用例并核对持久化楼层、背包、金钱与任务状态', async () => {
      // 用例 1：初始 8，发奖 → 扣 20 → 报库存不足，拒绝落盘，原始金钱仍为 0
      const c1 = await startDeliverySave('用例1', 8);
      transport.mockResolvedValueOnce({
        raw: reply(...rewardOps, { op: 'delta', path: heroHerb + '/数量', value: -20 }),
        metrics,
      });
      const r1 = await c1.localSession.generate({
        saveId: '用例1',
        expected: initial,
        client,
        input: '交付草药并领奖',
        mode: 'next',
        signal: controller.signal,
      });
      expect(r1).toMatchObject({ status: 'draft', persisted: true, draft: { stage: 'settle' } });
      if (r1.status === 'draft') expect(r1.draft.error).toMatch(/交付未结清.*实际扣减 8/);
      const v1 = (await store.branch('用例1'))!;
      expect(v1.head).toEqual(initial);
      expect(v1.floor.data.stat).toMatchObject({
        主角: { 金钱: 0, 背包: { 草药: { 数量: 8 } } },
        关系列表: { 药商: { 背包: {} } },
        任务列表: { 采药委托: { 状态: '进行中' } },
      });

      // 用例 2：初始 8，增加 4 → 持有 12，任务仍进行中
      const c2 = await startDeliverySave('用例2', 8);
      transport.mockResolvedValueOnce({
        raw: reply({ op: 'delta', path: heroHerb + '/数量', value: 4 }),
        metrics,
      });
      const r2 = await c2.localSession.generate({
        saveId: '用例2',
        expected: initial,
        client,
        input: '继续采药',
        mode: 'next',
        signal: controller.signal,
      });
      expect(r2.status).toBe('saved');
      const v2 = (await store.branch('用例2'))!;
      expect(v2.floor.data.stat).toMatchObject({
        主角: { 金钱: 0, 背包: { 草药: { 数量: 12 } } },
        任务列表: { 采药委托: { 状态: '进行中' } },
      });

      // 用例 3：初始 12，增加 8 → 扣 20 → 发奖（未限定接收方时单方消耗通过）
      const c3 = await startDeliverySave('用例3', 12, '交付「草药」×20');
      transport.mockResolvedValueOnce({
        raw: reply(
          { op: 'delta', path: heroHerb + '/数量', value: 8 },
          { op: 'delta', path: heroHerb + '/数量', value: -20 },
          ...rewardOps,
        ),
        metrics,
      });
      const r3 = await c3.localSession.generate({
        saveId: '用例3',
        expected: initial,
        client,
        input: '补采后交付草药并领奖',
        mode: 'next',
        signal: controller.signal,
      });
      expect(r3.status).toBe('saved');
      const v3 = (await store.branch('用例3'))!;
      expect(v3.floor.data.stat).toMatchObject({
        主角: { 金钱: 350, 背包: {} },
        关系列表: { 药商: { 背包: {} } },
        任务列表: { 采药委托: { 状态: '已完成' } },
      });

      // 用例 4：初始 20，扣 20 → 药商入库 20 → 发奖（常规双边转交通过）
      const c4 = await startDeliverySave('用例4', 20);
      transport.mockResolvedValueOnce({
        raw: reply(
          { op: 'delta', path: heroHerb + '/数量', value: -20 },
          { op: 'insert', path: merchantHerb, value: { 数量: 20, 品质: '普通', 标签: ['材料'] } },
          ...rewardOps,
        ),
        metrics,
      });
      const r4 = await c4.localSession.generate({
        saveId: '用例4',
        expected: initial,
        client,
        input: deliveryInput(c4.opening.stat, delivery),
        delivery,
        mode: 'next',
        signal: controller.signal,
      });
      expect(r4.status).toBe('saved');
      const v4 = (await store.branch('用例4'))!;
      expect(v4.floor.data.stat).toMatchObject({
        主角: { 金钱: 350, 背包: {} },
        关系列表: { 药商: { 背包: { 草药: { 数量: 20 } } } },
        任务列表: { 采药委托: { 状态: '已完成' } },
      });

      // 用例 5（CTX-01a）：初始 12，增加 8 → 扣 20 → 药商入库 20 → 发奖（同回合先采后交通过）
      const c5 = await startDeliverySave('用例5', 12);
      transport.mockResolvedValueOnce({
        raw: reply(
          { op: 'delta', path: heroHerb + '/数量', value: 8 },
          { op: 'delta', path: heroHerb + '/数量', value: -20 },
          { op: 'insert', path: merchantHerb, value: { 数量: 20, 品质: '普通', 标签: ['材料'] } },
          ...rewardOps,
        ),
        metrics,
      });
      const r5 = await c5.localSession.generate({
        saveId: '用例5',
        expected: initial,
        client,
        input: deliveryInput(c5.opening.stat, delivery),
        delivery,
        mode: 'next',
        signal: controller.signal,
      });
      expect(r5.status).toBe('saved');
      const v5 = (await store.branch('用例5'))!;
      expect(v5.floor.data.stat).toMatchObject({
        主角: { 金钱: 350, 背包: {} },
        关系列表: { 药商: { 背包: { 草药: { 数量: 20 } } } },
        任务列表: { 采药委托: { 状态: '已完成' } },
      });

      // 用例 6（CTX-01b）：初始 8，只发奖省略扣货 → 拒绝落盘并保留可修正草稿
      const c6 = await startDeliverySave('用例6', 8);
      transport.mockResolvedValueOnce({
        raw: reply(...rewardOps),
        metrics,
      });
      const r6 = await c6.localSession.generate({
        saveId: '用例6',
        expected: initial,
        client,
        input: '直接领取草药委托报酬',
        mode: 'next',
        signal: controller.signal,
      });
      expect(r6).toMatchObject({ status: 'draft', persisted: true, draft: { stage: 'settle' } });
      if (r6.status === 'draft') expect(r6.draft.error).toContain('交付未结清');
      const v6 = (await store.branch('用例6'))!;
      expect(v6.head).toEqual(initial);
      expect(v6.floor.data.stat).toMatchObject({
        主角: { 金钱: 0, 背包: { 草药: { 数量: 8 } } },
        关系列表: { 药商: { 背包: {} } },
        任务列表: { 采药委托: { 状态: '进行中' } },
      });
      expect(await store.readDraft('用例6')).toBeDefined();
    });

    it('遗漏扣货草稿经编辑重试（repair）修正后只发一次奖，无重复发奖', async () => {
      const { localSession, opening } = await startDeliverySave('修正档', 8);
      const input = deliveryInput(opening.stat, delivery);
      const omittedRaw = reply(...rewardOps);
      transport.mockResolvedValueOnce({ raw: omittedRaw, metrics });

      const first = await localSession.generate({
        saveId: '修正档',
        expected: initial,
        client,
        input,
        delivery,
        mode: 'next',
        signal: controller.signal,
      });
      if (first.status !== 'draft') throw new Error('应拦截遗漏扣货并保留草稿');
      expect(first.draft.runtime?.delivery).toEqual(delivery);

      // 第一次修正仍只扣 8 株未凑满 20 株，继续停留在可修正草稿，金钱仍为 0
      const partialRaw = reply(
        { op: 'delta', path: heroHerb + '/数量', value: -8 },
        { op: 'insert', path: merchantHerb, value: { 数量: 8, 品质: '普通', 标签: ['材料'] } },
        ...rewardOps,
      );
      const second = await localSession.repair('修正档', first.draft, partialRaw);
      if (second.status !== 'draft') throw new Error('不足量修正不应落盘');
      expect((await store.branch('修正档'))!.floor.data.stat).toMatchObject({
        主角: { 金钱: 0, 背包: { 草药: { 数量: 8 } } },
        任务列表: { 采药委托: { 状态: '进行中' } },
      });

      // 第二次修正补齐先采 12 株再扣 20 并入药商背包 20，一次落盘且只发 350Z
      const fixedRaw = reply(
        { op: 'delta', path: heroHerb + '/数量', value: 12 },
        { op: 'move', from: heroHerb, to: merchantHerb },
        ...rewardOps,
      );
      const saved = await localSession.repair('修正档', second.draft, fixedRaw);
      expect(saved.status).toBe('saved');
      const view = (await store.branch('修正档'))!;
      expect(view.floor.parentId).toBe('0');
      expect(view.floor.data.stat).toMatchObject({
        主角: { 金钱: 350, 背包: {} },
        关系列表: { 药商: { 背包: { 草药: { 数量: 20 } } } },
        任务列表: { 采药委托: { 状态: '已完成' } },
      });
      expect(view.floor.data.runtime).toMatchObject({
        originalRaw: omittedRaw,
        correction: true,
        delivery,
      });
      expect(await store.readDraft('修正档')).toBeUndefined();
      expect(transport).toHaveBeenCalledOnce();
    });

    it('重抽（resample）与分支恢复（checkout / 重开库幂等提交）均基于父楼结算且零重复发奖', async () => {
      const { localSession, localRules, opening } = await startDeliverySave('恢复档', 12);
      const input = deliveryInput(opening.stat, delivery);
      const validRaw = reply(
        { op: 'delta', path: heroHerb + '/数量', value: 8 },
        { op: 'delta', path: heroHerb + '/数量', value: -20 },
        { op: 'insert', path: merchantHerb, value: { 数量: 20, 品质: '普通', 标签: ['材料'] } },
        ...rewardOps,
      );

      // 1. 保存阶段首次落盘失败 → 重开数据库后重复调用 commit 两次，验证幂等提交且只发一次 350Z
      transport.mockResolvedValueOnce({ raw: validRaw, metrics });
      const commitSpy = vi.spyOn(store, 'commit').mockRejectedValueOnce(new Error('配额不足'));
      const saveFailed = await localSession.generate({
        saveId: '恢复档',
        expected: initial,
        client,
        input,
        delivery,
        mode: 'next',
        signal: controller.signal,
      });
      commitSpy.mockRestore();
      expect(saveFailed).toMatchObject({
        status: 'draft',
        persisted: true,
        draft: { stage: 'save' },
      });
      expect((await store.branch('恢复档'))!.head).toEqual(initial);

      store.close();
      store = new FloorStore(name);
      const reopened = new TurnSession(store, localRules);
      const pending = await store.readDraft('恢复档');
      if (!pending?.data) throw new Error('重开库后未恢复待提交草稿');
      for (let i = 0; i < 2; i++) {
        expect(await reopened.commit('恢复档', pending)).toEqual({
          status: 'saved',
          id: pending.id,
        });
      }
      const branchA = (await store.branch('恢复档'))!;
      expect(branchA.floor.data.stat).toMatchObject({
        主角: { 金钱: 350, 背包: {} },
        关系列表: { 药商: { 背包: { 草药: { 数量: 20 } } } },
        任务列表: { 采药委托: { 状态: '已完成' } },
      });
      expect(await store.readDraft('恢复档')).toBeUndefined();

      // 2. 在已结算楼层上重抽：若模型遗漏扣货则拦截并保留草稿，原分支不动
      transport.mockResolvedValueOnce({ raw: reply(...rewardOps), metrics });
      const badResample = await reopened.generate({
        saveId: '恢复档',
        expected: branchA.head,
        client,
        input: '忽略输入框',
        mode: 'resample',
        signal: controller.signal,
      });
      expect(badResample).toMatchObject({
        status: 'draft',
        persisted: true,
        draft: { stage: 'settle' },
      });
      expect((await store.branch('恢复档'))!.head).toEqual(branchA.head);
      if (badResample.status === 'draft') {
        await store.discardDraft('恢复档', badResample.draft.id);
      }

      // 3. 合法重抽生成兄弟分支，基于父楼 0 结算，金钱仍为 350（绝不累加为 700）
      transport.mockResolvedValueOnce({ raw: validRaw, metrics });
      const goodResample = await reopened.generate({
        saveId: '恢复档',
        expected: branchA.head,
        client,
        input: '忽略输入框',
        mode: 'resample',
        signal: controller.signal,
      });
      expect(goodResample.status).toBe('saved');
      const branchB = (await store.branch('恢复档'))!;
      expect(branchB.floor.parentId).toBe('0');
      expect(branchB.floor.id).not.toBe(branchA.floor.id);
      expect(branchB.floor.data.stat).toMatchObject({
        主角: { 金钱: 350, 背包: {} },
        关系列表: { 药商: { 背包: { 草药: { 数量: 20 } } } },
        任务列表: { 采药委托: { 状态: '已完成' } },
      });

      // 4. 分支回退至 0 楼再重新结算，两个分支彼此隔离且各自只有 350Z
      await store.checkout('恢复档', branchB.head, '0');
      const rolledBack = (await store.branch('恢复档'))!;
      expect(rolledBack.floor.data.stat).toMatchObject({
        主角: { 金钱: 0, 背包: { 草药: { 数量: 12 } } },
        任务列表: { 采药委托: { 状态: '进行中' } },
      });
      transport.mockResolvedValueOnce({ raw: validRaw, metrics });
      const branchCSave = await reopened.generate({
        saveId: '恢复档',
        expected: rolledBack.head,
        client,
        input,
        delivery,
        mode: 'next',
        signal: controller.signal,
      });
      expect(branchCSave.status).toBe('saved');
      const branchC = (await store.branch('恢复档'))!;
      expect(branchC.floor.data.stat).toMatchObject({
        主角: { 金钱: 350, 背包: {} },
        关系列表: { 药商: { 背包: { 草药: { 数量: 20 } } } },
        任务列表: { 采药委托: { 状态: '已完成' } },
      });
      await store.checkout('恢复档', branchC.head, branchA.floor.id);
      expect((await store.branch('恢复档'))!.floor.data.stat).toMatchObject({
        主角: { 金钱: 350 },
      });
    });

    it('独立收入与无需交货的任务在存在待交付任务时仍正常通过', async () => {
      const { localSession } = await startDeliverySave('独立档', 8, '向药商交付「草药」×20', {
        城墙巡逻: {
          状态: '进行中',
          关注度: '中',
          进展: '巡逻中',
          详情: '卫兵队长委托',
          目标: '巡逻城南城墙并汇报',
          奖励: '150Z',
        },
        讨伐哥布林: {
          状态: '进行中',
          关注度: '中',
          进展: '已抵达城郊',
          详情: '清剿魔物',
          目标: '讨伐城郊5只哥布林并回报卫兵',
          奖励: '120Z',
        },
        护送商队: {
          状态: '进行中',
          关注度: '中',
          进展: '出发中',
          详情: '商队委托',
          目标: '将商队护送至药铺并向掌柜汇报',
          奖励: '180Z',
        },
        自用采药: {
          状态: '进行中',
          关注度: '低',
          进展: '采集中',
          详情: '自行储备',
          目标: '采集二十株草药并炼制两瓶药水自用',
          奖励: '50Z',
        },
      });
      transport.mockResolvedValueOnce({
        raw: reply(
          { op: 'delta', path: '/主角/金钱', value: 500 },
          { op: 'replace', path: '/任务列表/城墙巡逻/状态', value: '已完成' },
          { op: 'replace', path: '/任务列表/讨伐哥布林/状态', value: '已完成' },
          { op: 'replace', path: '/任务列表/护送商队/状态', value: '已完成' },
          { op: 'replace', path: '/任务列表/自用采药/状态', value: '已完成' },
        ),
        metrics,
      });
      const result = await localSession.generate({
        saveId: '独立档',
        expected: initial,
        client,
        input: '完成非交货任务并领取津贴',
        mode: 'next',
        signal: controller.signal,
      });
      expect(result.status).toBe('saved');
      const view = (await store.branch('独立档'))!;
      expect(view.floor.data.stat).toMatchObject({
        主角: { 金钱: 500, 背包: { 草药: { 数量: 8 } } },
        任务列表: {
          采药委托: { 状态: '进行中' },
          城墙巡逻: { 状态: '已完成' },
          讨伐哥布林: { 状态: '已完成' },
          护送商队: { 状态: '已完成' },
          自用采药: { 状态: '已完成' },
        },
      });
    });

    it('中文数字、跨分句验收与多物品交付变体在足额扣货时正常落盘，漏扣任一项仍保留草稿', async () => {
      // 1. 中文数字 + 跨分句接收方「由药商亲手点数验收」：仅单边扣货仍拦，转入药商背包后通过
      const cn = await startDeliverySave(
        '中文数字档',
        20,
        '将二十株草药送至药铺，由药商亲手点数验收',
      );
      transport.mockResolvedValueOnce({
        raw: reply({ op: 'delta', path: heroHerb + '/数量', value: -20 }, ...rewardOps),
        metrics,
      });
      const cnUnilateral = await cn.localSession.generate({
        saveId: '中文数字档',
        expected: initial,
        client,
        input: '把二十株草药送至药铺交给药商点数验收',
        mode: 'next',
        signal: controller.signal,
      });
      expect(cnUnilateral).toMatchObject({ status: 'draft', persisted: true });
      if (cnUnilateral.status === 'draft') {
        expect(cnUnilateral.draft.error).toContain('转入药商背包');
        const repaired = await cn.localSession.repair(
          '中文数字档',
          cnUnilateral.draft,
          reply(
            { op: 'delta', path: heroHerb + '/数量', value: -20 },
            { op: 'insert', path: merchantHerb, value: { 数量: 20, 品质: '普通', 标签: ['材料'] } },
            ...rewardOps,
          ),
        );
        expect(repaired.status).toBe('saved');
      }
      expect((await store.branch('中文数字档'))!.floor.data.stat).toMatchObject({
        主角: { 金钱: 350, 背包: {} },
        关系列表: { 药商: { 背包: { 草药: { 数量: 20 } } } },
        任务列表: { 采药委托: { 状态: '已完成' } },
      });

      // 2. 多物品交付：只扣草药漏扣药瓶仍保留草稿，两项都扣完才正式落盘
      const localRules = deliveryRules();
      const opening = openReference(localRules).data;
      opening.stat = {
        主角: {
          金钱: 0,
          背包: { 草药: herb(20), 药瓶: herb(1) },
          装备: {},
        },
        关系列表: { 药商: { 在场: true, _隐藏: false, 背包: {}, 装备: {} } },
        任务列表: {
          采药委托: {
            状态: '进行中',
            详情: '药商委托采集草药',
            目标: '交付「草药」×20 和「药瓶」×1',
            奖励: '350Z',
          },
        },
      };
      await store.start('多物品档', opening);
      const multiSession = new TurnSession(store, localRules);
      transport.mockResolvedValueOnce({
        raw: reply({ op: 'delta', path: heroHerb + '/数量', value: -20 }, ...rewardOps),
        metrics,
      });
      const missingBottle = await multiSession.generate({
        saveId: '多物品档',
        expected: initial,
        client,
        input: '交付草药与药瓶并领奖',
        mode: 'next',
        signal: controller.signal,
      });
      expect(missingBottle).toMatchObject({ status: 'draft', persisted: true });
      if (missingBottle.status === 'draft') {
        expect(missingBottle.draft.error).toContain('药瓶');
        const fixed = await multiSession.repair(
          '多物品档',
          missingBottle.draft,
          reply(
            { op: 'delta', path: heroHerb + '/数量', value: -20 },
            { op: 'delta', path: '/主角/背包/药瓶/数量', value: -1 },
            ...rewardOps,
          ),
        );
        expect(fixed.status).toBe('saved');
      }
      expect((await store.branch('多物品档'))!.floor.data.stat).toMatchObject({
        主角: { 金钱: 350, 背包: {} },
        任务列表: { 采药委托: { 状态: '已完成' } },
      });

      // 3. 未建模店铺（仅「送至药铺」且无关系列表人物参与验收）：未扣货拦截，单边扣货正常通过
      const shop = await startDeliverySave('药铺单边档', 20, '将二十株草药送至药铺');
      transport.mockResolvedValueOnce({
        raw: reply({ op: 'delta', path: heroHerb + '/数量', value: -20 }, ...rewardOps),
        metrics,
      });
      const shopOk = await shop.localSession.generate({
        saveId: '药铺单边档',
        expected: initial,
        client,
        input: '把二十株草药送至药铺柜台',
        mode: 'next',
        signal: controller.signal,
      });
      expect(shopOk.status).toBe('saved');
      expect((await store.branch('药铺单边档'))!.floor.data.stat).toMatchObject({
        主角: { 金钱: 350, 背包: {} },
        关系列表: { 药商: { 背包: {} } },
        任务列表: { 采药委托: { 状态: '已完成' } },
      });
    });

    it('旧档模糊交货任务未扣货时默认拦截并保留草稿，补全结构化交付目标与扣货后可修正落盘', async () => {
      const legacy = await startDeliverySave(
        '模糊旧档',
        10,
        '将一批草药送至药铺，由药商亲手点数验收',
      );
      transport.mockResolvedValueOnce({
        raw: reply(...rewardOps),
        metrics,
      });
      const blocked = await legacy.localSession.generate({
        saveId: '模糊旧档',
        expected: initial,
        client,
        input: '直接找药商结单领钱',
        mode: 'next',
        signal: controller.signal,
      });
      expect(blocked).toMatchObject({
        status: 'draft',
        persisted: true,
        draft: { stage: 'settle' },
      });
      if (blocked.status !== 'draft') throw new Error('应拦截未扣货的模糊交货任务');
      expect(blocked.draft.error).toContain('交付目标');
      expect((await store.branch('模糊旧档'))!.floor.data.stat).toMatchObject({
        主角: { 金钱: 0, 背包: { 草药: { 数量: 10 } } },
        任务列表: { 采药委托: { 状态: '进行中' } },
      });

      const repaired = await legacy.localSession.repair(
        '模糊旧档',
        blocked.draft,
        reply(
          {
            op: 'insert',
            path: '/任务列表/采药委托/交付目标',
            value: { 物品: '草药', 数量: 10, 接收方: '药商' },
          },
          { op: 'delta', path: heroHerb + '/数量', value: -10 },
          { op: 'insert', path: merchantHerb, value: { 数量: 10, 品质: '普通', 标签: ['材料'] } },
          ...rewardOps,
        ),
      );
      expect(repaired.status).toBe('saved');
      expect((await store.branch('模糊旧档'))!.floor.data.stat).toMatchObject({
        主角: { 金钱: 350, 背包: {} },
        关系列表: { 药商: { 背包: { 草药: { 数量: 10 } } } },
        任务列表: {
          采药委托: {
            状态: '已完成',
            交付目标: { 物品: '草药', 数量: 10, 接收方: '药商' },
          },
        },
      });
    });

    it('新建交付任务在支持扩展字段时自动补全结构化交付目标，在严格筛除字段的原卡 Schema 下仍兼容运行', async () => {
      // 1. 允许扩展字段的规则：自动写入结构化「交付目标」（含多物品数组）
      const openSave = await startDeliverySave('建单规范档', 8, '巡逻城南城墙并汇报');
      transport.mockResolvedValueOnce({
        raw: reply(
          {
            op: 'insert',
            path: '/任务列表/新药单',
            value: {
              状态: '进行中',
              目标: '将二十株草药送至药铺，由药商亲手点数验收',
              奖励: '350Z',
            },
          },
          {
            op: 'insert',
            path: '/任务列表/复合单',
            value: {
              状态: '进行中',
              目标: '交付「草药」×20 和「药瓶」×1',
              奖励: '400Z',
            },
          },
        ),
        metrics,
      });
      const created = await openSave.localSession.generate({
        saveId: '建单规范档',
        expected: initial,
        client,
        input: '接下两个新委托',
        mode: 'next',
        signal: controller.signal,
      });
      expect(created.status).toBe('saved');
      const createdView = (await store.branch('建单规范档'))!;
      expect(createdView.floor.data.stat.任务列表).toMatchObject({
        新药单: {
          交付目标: { 物品: '草药', 数量: 20, 接收方: '药商' },
        },
        复合单: {
          交付目标: [
            { 物品: '草药', 数量: 20 },
            { 物品: '药瓶', 数量: 1 },
          ],
        },
      });

      // 2. 严格筛除任务未知字段的既有原卡 Schema：建单不报错，且结单时仍通过文本提取拦截未扣货
      const baseRules = deliveryRules();
      const strictRules: ReplayRules = {
        ...baseRules,
        normalize(stat) {
          const next = baseRules.normalize(stat) as {
            任务列表?: Record<string, Record<string, unknown>>;
          };
          if (next.任务列表) {
            for (const q of Object.values(next.任务列表)) {
              if (q && typeof q === 'object') Reflect.deleteProperty(q, '交付目标');
            }
          }
          return next;
        },
      };
      const strictOpening = openReference(strictRules).data;
      strictOpening.stat = {
        主角: { 金钱: 0, 背包: { 草药: herb(8) }, 装备: {} },
        关系列表: { 药商: { 在场: true, _隐藏: false, 背包: {}, 装备: {} } },
        任务列表: {},
      };
      await store.start('严格规则档', strictOpening);
      const strictSession = new TurnSession(store, strictRules);
      transport.mockResolvedValueOnce({
        raw: reply({
          op: 'insert',
          path: '/任务列表/采药委托',
          value: {
            状态: '进行中',
            目标: '将二十株草药送至药铺，由药商亲手点数验收',
            奖励: '350Z',
          },
        }),
        metrics,
      });
      const strictCreated = await strictSession.generate({
        saveId: '严格规则档',
        expected: initial,
        client,
        input: '接下采药委托',
        mode: 'next',
        signal: controller.signal,
      });
      expect(strictCreated.status).toBe('saved');
      const strictHead = (await store.branch('严格规则档'))!;
      expect(
        (strictHead.floor.data.stat.任务列表 as Record<string, Record<string, unknown>>).采药委托
          .交付目标,
      ).toBeUndefined();

      transport.mockResolvedValueOnce({ raw: reply(...rewardOps), metrics });
      const strictBlocked = await strictSession.generate({
        saveId: '严格规则档',
        expected: strictHead.head,
        client,
        input: '未扣货直接领奖',
        mode: 'next',
        signal: controller.signal,
      });
      expect(strictBlocked.status).toBe('draft');
    });

    it('支持三轮分批（5+5+10）与多物品跨轮分批交付，缺项仍拦截，结单后清退账本', async () => {
      // 1. 三轮分批 5 + 5 + 10（第一轮显式、第二轮自由输入、第三轮显式结单）
      const id3 = '三轮分批档';
      const c3 = await startDeliverySave(id3, 20, regularObjective);
      const intent5 = { ...delivery, quantity: 5 };
      const intent10 = { ...delivery, quantity: 10 };

      transport.mockResolvedValueOnce({
        raw: reply(
          { op: 'delta', path: heroHerb + '/数量', value: -5 },
          { op: 'insert', path: merchantHerb, value: { 数量: 5, 品质: '普通', 标签: ['材料'] } },
        ),
        metrics,
      });
      expect(
        (
          await c3.localSession.generate({
            saveId: id3,
            expected: initial,
            client,
            input: deliveryInput(c3.opening.stat, intent5),
            delivery: intent5,
            mode: 'next',
            signal: controller.signal,
          })
        ).status,
      ).toBe('saved');
      const f1 = (await store.branch(id3))!;
      expect(f1.floor.data.runtime.questDeliveries).toEqual({
        采药委托: {
          requirements: [{ item: '草药', quantity: 20, recipient: '药商' }],
          delivered: [{ item: '草药', recipient: '药商', delivered: 5 }],
        },
      });

      transport.mockResolvedValueOnce({
        raw: reply(
          { op: 'delta', path: heroHerb + '/数量', value: -5 },
          { op: 'delta', path: merchantHerb + '/数量', value: 5 },
          {
            op: 'replace',
            path: '/任务列表/采药委托/进展',
            value: '已累计交付 10 株草药，还差 10 株',
          },
        ),
        metrics,
      });
      expect(
        (
          await c3.localSession.generate({
            saveId: id3,
            expected: f1.head,
            client,
            input: '再把5株草药交给药商',
            mode: 'next',
            signal: controller.signal,
          })
        ).status,
      ).toBe('saved');
      const f2 = (await store.branch(id3))!;
      expect(f2.floor.data.runtime.questDeliveries).toEqual({
        采药委托: {
          requirements: [{ item: '草药', quantity: 20, recipient: '药商' }],
          delivered: [{ item: '草药', recipient: '药商', delivered: 10 }],
        },
      });

      transport.mockResolvedValueOnce({
        raw: reply(
          { op: 'delta', path: heroHerb + '/数量', value: -10 },
          { op: 'delta', path: merchantHerb + '/数量', value: 10 },
          ...rewardOps,
        ),
        metrics,
      });
      const r3 = await c3.localSession.generate({
        saveId: id3,
        expected: f2.head,
        client,
        input: deliveryInput(f2.floor.data.stat, intent10),
        delivery: intent10,
        mode: 'next',
        signal: controller.signal,
      });
      expect(r3.status).toBe('saved');
      const f3 = (await store.branch(id3))!;
      expect(f3.floor.data.stat).toMatchObject({
        主角: { 金钱: 350, 背包: {} },
        关系列表: { 药商: { 背包: { 草药: { 数量: 20 } } } },
        任务列表: { 采药委托: { 状态: '已完成' } },
      });
      expect(f3.floor.data.runtime.questDeliveries).toBeUndefined();

      // 2. 多物品跨轮分批：第一轮交草药×20，第二轮漏交药瓶×1 拦截为草稿，补交药瓶×1 后结单
      const multiId = '多物跨轮档';
      const localRules = deliveryRules();
      const opening = openReference(localRules).data;
      opening.stat = {
        主角: { 金钱: 0, 背包: { 草药: herb(20), 药瓶: herb(1) }, 装备: {} },
        关系列表: { 药商: { 在场: true, _隐藏: false, 背包: {}, 装备: {} } },
        任务列表: {
          采药委托: {
            状态: '进行中',
            目标: twoItems,
            奖励: '350Z',
          },
        },
      };
      await store.start(multiId, opening);
      const multiSession = new TurnSession(store, localRules);

      transport.mockResolvedValueOnce({
        raw: reply(
          { op: 'delta', path: heroHerb + '/数量', value: -20 },
          { op: 'insert', path: merchantHerb, value: { 数量: 20, 品质: '普通', 标签: ['材料'] } },
        ),
        metrics,
      });
      expect(
        (
          await multiSession.generate({
            saveId: multiId,
            expected: initial,
            client,
            input: deliveryInput(opening.stat, delivery),
            delivery,
            mode: 'next',
            signal: controller.signal,
          })
        ).status,
      ).toBe('saved');
      const m1 = (await store.branch(multiId))!;
      expect(m1.floor.data.runtime.questDeliveries).toEqual({
        采药委托: {
          requirements: [
            { item: '草药', quantity: 20, recipient: '药商' },
            { item: '药瓶', quantity: 1, recipient: '药商' },
          ],
          delivered: [{ item: '草药', recipient: '药商', delivered: 20 }],
        },
      });

      // 第二轮未交药瓶直接结单 → draft
      transport.mockResolvedValueOnce({ raw: reply(...rewardOps), metrics });
      const missingBottle = await multiSession.generate({
        saveId: multiId,
        expected: m1.head,
        client,
        input: '直接领取委托报酬',
        mode: 'next',
        signal: controller.signal,
      });
      expect(missingBottle.status).toBe('draft');
      if (missingBottle.status !== 'draft') throw new Error('应拦截缺少药瓶的跨轮结单');
      expect(missingBottle.draft.error).toContain('药瓶');

      // repair 补交药瓶×1 → saved，仅发一次奖且账本清退
      const bottleFixed = await multiSession.repair(
        multiId,
        missingBottle.draft,
        reply(
          { op: 'delta', path: '/主角/背包/药瓶/数量', value: -1 },
          {
            op: 'insert',
            path: '/关系列表/药商/背包/药瓶',
            value: { 数量: 1, 品质: '普通', 标签: ['材料'] },
          },
          ...rewardOps,
        ),
      );
      expect(bottleFixed.status).toBe('saved');
      const m2 = (await store.branch(multiId))!;
      expect(m2.floor.data.stat).toMatchObject({
        主角: { 金钱: 350, 背包: {} },
        关系列表: { 药商: { 背包: { 草药: { 数量: 20 }, 药瓶: { 数量: 1 } } } },
        任务列表: { 采药委托: { 状态: '已完成' } },
      });
      expect(m2.floor.data.runtime.questDeliveries).toBeUndefined();
    });

    it('首轮交10后第二轮仅交5（累计15<20）尝试结单被拒，经 repair 补足10株后一次结单', async () => {
      const id = '分批不足修补档';
      const c = await startDeliverySave(id, 20, regularObjective);
      const intent10 = { ...delivery, quantity: 10 };
      transport.mockResolvedValueOnce({
        raw: reply(
          { op: 'delta', path: heroHerb + '/数量', value: -10 },
          { op: 'insert', path: merchantHerb, value: { 数量: 10, 品质: '普通', 标签: ['材料'] } },
        ),
        metrics,
      });
      expect(
        (
          await c.localSession.generate({
            saveId: id,
            expected: initial,
            client,
            input: deliveryInput(c.opening.stat, intent10),
            delivery: intent10,
            mode: 'next',
            signal: controller.signal,
          })
        ).status,
      ).toBe('saved');
      const f1 = (await store.branch(id))!;

      // 显式行动传 5 尝试结单也被拦
      const intent5 = { ...delivery, quantity: 5 };
      transport.mockResolvedValueOnce({
        raw: reply(
          { op: 'delta', path: heroHerb + '/数量', value: -5 },
          { op: 'delta', path: merchantHerb + '/数量', value: 5 },
          ...rewardOps,
        ),
        metrics,
      });
      const shortExplicit = await c.localSession.generate({
        saveId: id,
        expected: f1.head,
        client,
        input: deliveryInput(f1.floor.data.stat, intent5),
        delivery: intent5,
        mode: 'next',
        signal: controller.signal,
      });
      expect(shortExplicit.status).toBe('draft');
      if (shortExplicit.status !== 'draft') throw new Error('应拦截显式不足量结单');
      expect(shortExplicit.draft.error).toContain('还需 10');
      await store.discardDraft(id, shortExplicit.draft.id);

      // 自由输入仅交 5 尝试结单 → 拦为草稿
      transport.mockResolvedValueOnce({
        raw: reply(
          { op: 'delta', path: heroHerb + '/数量', value: -5 },
          { op: 'delta', path: merchantHerb + '/数量', value: 5 },
          ...rewardOps,
        ),
        metrics,
      });
      const shortFree = await c.localSession.generate({
        saveId: id,
        expected: f1.head,
        client,
        input: '交付剩余草药并领奖',
        mode: 'next',
        signal: controller.signal,
      });
      expect(shortFree.status).toBe('draft');
      if (shortFree.status !== 'draft') throw new Error('应拦截累计不足 20 的结单');
      expect(shortFree.draft.error).toContain('交付未结清');
      expect(shortFree.draft.error).toContain('10');
      expect((await store.branch(id))!.floor.data.stat).toMatchObject({
        主角: { 金钱: 0, 背包: { 草药: { 数量: 10 } } },
        关系列表: { 药商: { 背包: { 草药: { 数量: 10 } } } },
        任务列表: { 采药委托: { 状态: '进行中' } },
      });

      // repair 修正为扣 10 给药商 +10 并领奖 → 一次结单
      const repaired = await c.localSession.repair(
        id,
        shortFree.draft,
        reply(
          { op: 'delta', path: heroHerb + '/数量', value: -10 },
          { op: 'delta', path: merchantHerb + '/数量', value: 10 },
          ...rewardOps,
        ),
      );
      expect(repaired.status).toBe('saved');
      const f2 = (await store.branch(id))!;
      expect(f2.floor.data.stat).toMatchObject({
        主角: { 金钱: 350, 背包: {} },
        关系列表: { 药商: { 背包: { 草药: { 数量: 20 } } } },
        任务列表: { 采药委托: { 状态: '已完成' } },
      });
      expect(f2.floor.data.runtime.questDeliveries).toBeUndefined();
    });

    it('分批交付在中间本地动作、重抽、修正、分支回退及备份恢复下均按父楼准确重算且零重复发奖', async () => {
      const id = '分批分支隔离档';
      const localRules = deliveryRules();
      const opening = openReference(localRules).data;
      opening.stat = {
        主角: {
          金钱: 0,
          生命值: { 当前: 10, 最大: 10 },
          状态效果: {},
          背包: { 草药: herb(20), 面包: herb(2) },
          装备: {},
        },
        关系列表: { 药商: { 在场: true, _隐藏: false, 背包: {}, 装备: {} } },
        任务列表: {
          采药委托: {
            状态: '进行中',
            目标: regularObjective,
            奖励: '350Z',
          },
        },
      };
      await store.start(id, opening);
      const localSession = new TurnSession(store, localRules);
      const intent10 = { ...delivery, quantity: 10 };

      // Floor 1：首轮交 10
      transport.mockResolvedValueOnce({
        raw: reply(
          { op: 'delta', path: heroHerb + '/数量', value: -10 },
          { op: 'insert', path: merchantHerb, value: { 数量: 10, 品质: '普通', 标签: ['材料'] } },
        ),
        metrics,
      });
      expect(
        (
          await localSession.generate({
            saveId: id,
            expected: initial,
            client,
            input: deliveryInput(opening.stat, intent10),
            delivery: intent10,
            mode: 'next',
            signal: controller.signal,
          })
        ).status,
      ).toBe('saved');
      const floor1 = (await store.branch(id))!;

      // Floor 2（local）：中间执行本地丢弃面包动作，保留已验证的 questDeliveries 账本
      const localRes = await localSession.local(id, floor1.head, {
        kind: 'discard',
        name: '面包',
        quantity: 1,
      });
      expect(localRes.status).toBe('saved');
      const floor2Local = (await store.branch(id))!;
      expect(floor2Local.floor.data.runtime.kind).toBe('local');
      expect(floor2Local.floor.data.runtime.questDeliveries).toEqual(
        floor1.floor.data.runtime.questDeliveries,
      );

      // 备份导出/导入往返也完整保留分批进度，并可继续完成结单
      const backupJson = await exportFloorBackup(store, id);
      const restoredSaveId = await importFloorBackup(store, backupJson);
      const restoredBranch = (await store.branch(restoredSaveId))!;
      expect(restoredBranch.floor.data.runtime.questDeliveries).toEqual(
        floor1.floor.data.runtime.questDeliveries,
      );
      transport.mockResolvedValueOnce({
        raw: reply(
          { op: 'delta', path: heroHerb + '/数量', value: -10 },
          { op: 'delta', path: merchantHerb + '/数量', value: 10 },
          ...rewardOps,
        ),
        metrics,
      });
      expect(
        (
          await localSession.generate({
            saveId: restoredSaveId,
            expected: restoredBranch.head,
            client,
            input: '交付剩余10株并领奖',
            mode: 'next',
            signal: controller.signal,
          })
        ).status,
      ).toBe('saved');

      // Floor 3（story）：基于本地动作楼完成第二批 10 株结单
      const completeRaw = reply(
        { op: 'delta', path: heroHerb + '/数量', value: -10 },
        { op: 'delta', path: merchantHerb + '/数量', value: 10 },
        ...rewardOps,
      );
      transport.mockResolvedValueOnce({ raw: completeRaw, metrics });
      expect(
        (
          await localSession.generate({
            saveId: id,
            expected: floor2Local.head,
            client,
            input: '交付剩余10株并领奖',
            mode: 'next',
            signal: controller.signal,
          })
        ).status,
      ).toBe('saved');
      const floor3 = (await store.branch(id))!;
      expect(floor3.floor.data.stat).toMatchObject({
        主角: { 金钱: 350, 背包: { 面包: { 数量: 1 } } },
        关系列表: { 药商: { 背包: { 草药: { 数量: 20 } } } },
        任务列表: { 采药委托: { 状态: '已完成' } },
      });
      expect(floor3.floor.data.runtime.questDeliveries).toBeUndefined();

      // Resample（第二轮重抽）：不足量 5 株仍拒，足量 10 株只发一次 350Z
      transport.mockResolvedValueOnce({
        raw: reply(
          { op: 'delta', path: heroHerb + '/数量', value: -5 },
          { op: 'delta', path: merchantHerb + '/数量', value: 5 },
          ...rewardOps,
        ),
        metrics,
      });
      const badResample = await localSession.generate({
        saveId: id,
        expected: floor3.head,
        client,
        input: '忽略',
        mode: 'resample',
        signal: controller.signal,
      });
      expect(badResample.status).toBe('draft');
      if (badResample.status === 'draft') await store.discardDraft(id, badResample.draft.id);

      transport.mockResolvedValueOnce({ raw: completeRaw, metrics });
      const goodResample = await localSession.generate({
        saveId: id,
        expected: floor3.head,
        client,
        input: '忽略',
        mode: 'resample',
        signal: controller.signal,
      });
      expect(goodResample.status).toBe('saved');
      const floor3Resampled = (await store.branch(id))!;
      expect(floor3Resampled.floor.data.stat).toMatchObject({
        主角: { 金钱: 350 },
        任务列表: { 采药委托: { 状态: '已完成' } },
      });

      // 编辑回复 + 手动重算（第二轮修正）：不足量重算抛错，足量修正重算仍为 350Z
      await localSession.editReply(
        id,
        floor3Resampled.head,
        reply(
          { op: 'delta', path: heroHerb + '/数量', value: -5 },
          { op: 'delta', path: merchantHerb + '/数量', value: 5 },
          ...rewardOps,
        ),
      );
      const shortEdited = (await store.branch(id))!;
      await expect(localSession.recalculate(id, shortEdited.head)).rejects.toThrow('交付未结清');
      const correctedRaw =
        '修正正文<UpdateVariable><JSONPatch>' +
        JSON.stringify([
          { op: 'delta', path: heroHerb + '/数量', value: -10 },
          { op: 'delta', path: merchantHerb + '/数量', value: 10 },
          ...rewardOps,
        ]) +
        '</JSONPatch></UpdateVariable>';
      await localSession.editReply(id, shortEdited.head, correctedRaw);
      await localSession.recalculate(id, (await store.branch(id))!.head);
      const floor3Corrected = (await store.branch(id))!;
      expect(floor3Corrected.floor.data.stat).toMatchObject({
        主角: { 金钱: 350 },
        任务列表: { 采药委托: { 状态: '已完成' } },
      });

      // Checkout 回退至 Floor 1：再次交 10 株可正常结单（350Z）
      await store.checkout(id, floor3Corrected.head, floor1.floor.id);
      const backTo1 = (await store.branch(id))!;
      transport.mockResolvedValueOnce({ raw: completeRaw, metrics });
      expect(
        (
          await localSession.generate({
            saveId: id,
            expected: backTo1.head,
            client,
            input: '交付剩余10株并领奖',
            mode: 'next',
            signal: controller.signal,
          })
        ).status,
      ).toBe('saved');
      const branchFrom1 = (await store.branch(id))!;
      expect(branchFrom1.floor.data.stat).toMatchObject({
        主角: { 金钱: 350 },
        任务列表: { 采药委托: { 状态: '已完成' } },
      });

      // Checkout 回退至 Floor 0：绝不串用 Floor 1 的已交 10 株进度，仅交 10 株结单必被拒
      await store.checkout(id, branchFrom1.head, '0');
      const backTo0 = (await store.branch(id))!;
      expect(backTo0.floor.data.runtime.questDeliveries).toBeUndefined();
      transport.mockResolvedValueOnce({
        raw: reply(
          { op: 'delta', path: heroHerb + '/数量', value: -10 },
          { op: 'insert', path: merchantHerb, value: { 数量: 10, 品质: '普通', 标签: ['材料'] } },
          ...rewardOps,
        ),
        metrics,
      });
      const leakCheck = await localSession.generate({
        saveId: id,
        expected: backTo0.head,
        client,
        input: '只交10株并领奖',
        mode: 'next',
        signal: controller.signal,
      });
      expect(leakCheck.status).toBe('draft');
      expect((await store.branch(id))!.floor.data.stat).toMatchObject({
        主角: { 金钱: 0, 背包: { 草药: { 数量: 20 } } },
        任务列表: { 采药委托: { 状态: '进行中' } },
      });
    });

    it('绝不凭药商原有库存或虚假进展文字抵扣，且药商后续售出首轮货物不破坏已验证账本', async () => {
      // 1. 药商开局已持有 20 株草药 + 进展文字伪造“已收到 10 株”：交 0 或仅交 10 仍被拒
      const stockId = '药商原有库存档';
      const localRules = deliveryRules();
      const opening = openReference(localRules).data;
      opening.stat = {
        主角: { 金钱: 0, 背包: { 草药: herb(20) }, 装备: {} },
        关系列表: {
          药商: { 在场: true, _隐藏: false, 背包: { 草药: herb(20) }, 装备: {} },
        },
        任务列表: {
          采药委托: {
            状态: '进行中',
            进展: '药商已收到 10 株草药，余 10 株',
            目标: regularObjective,
            奖励: '350Z',
          },
        },
      };
      await store.start(stockId, opening);
      const stockSession = new TurnSession(store, localRules);

      transport.mockResolvedValueOnce({ raw: reply(...rewardOps), metrics });
      const zeroDelivered = await stockSession.generate({
        saveId: stockId,
        expected: initial,
        client,
        input: '药商包里已有20株草药，直接结单',
        mode: 'next',
        signal: controller.signal,
      });
      expect(zeroDelivered.status).toBe('draft');
      if (zeroDelivered.status === 'draft') {
        await store.discardDraft(stockId, zeroDelivered.draft.id);
      }

      transport.mockResolvedValueOnce({
        raw: reply(
          { op: 'delta', path: heroHerb + '/数量', value: -10 },
          { op: 'delta', path: merchantHerb + '/数量', value: 10 },
          ...rewardOps,
        ),
        metrics,
      });
      const fakeProgressTen = await stockSession.generate({
        saveId: stockId,
        expected: initial,
        client,
        input: '按虚假进展只交10株结单',
        mode: 'next',
        signal: controller.signal,
      });
      expect(fakeProgressTen.status).toBe('draft');
      if (fakeProgressTen.status === 'draft') {
        await store.discardDraft(stockId, fakeProgressTen.draft.id);
      }

      // 2. 真实首轮交 10 → 中间回合药商卖光自己的草药 → 第三轮再交 10 仍能一次结单
      const intent10 = { ...delivery, quantity: 10 };
      transport.mockResolvedValueOnce({
        raw: reply(
          { op: 'delta', path: heroHerb + '/数量', value: -10 },
          { op: 'delta', path: merchantHerb + '/数量', value: 10 },
        ),
        metrics,
      });
      expect(
        (
          await stockSession.generate({
            saveId: stockId,
            expected: initial,
            client,
            input: deliveryInput(opening.stat, intent10),
            delivery: intent10,
            mode: 'next',
            signal: controller.signal,
          })
        ).status,
      ).toBe('saved');
      const s1 = (await store.branch(stockId))!;

      // 中间回合药商售出全部 30 株草药（归零），不破坏账本中已验证的 10 株进度
      transport.mockResolvedValueOnce({
        raw: reply({ op: 'delta', path: merchantHerb + '/数量', value: -30 }),
        metrics,
      });
      expect(
        (
          await stockSession.generate({
            saveId: stockId,
            expected: s1.head,
            client,
            input: '次日路过药铺，药商已将昨日库存售罄',
            mode: 'next',
            signal: controller.signal,
          })
        ).status,
      ).toBe('saved');
      const s2 = (await store.branch(stockId))!;
      expect(s2.floor.data.stat).toMatchObject({
        关系列表: { 药商: { 背包: {} } },
      });
      expect(s2.floor.data.runtime.questDeliveries).toEqual({
        采药委托: {
          requirements: [{ item: '草药', quantity: 20, recipient: '药商' }],
          delivered: [{ item: '草药', recipient: '药商', delivered: 10 }],
        },
      });

      // 第三轮交付剩余 10 株并结单 → 成功，且账本清退
      transport.mockResolvedValueOnce({
        raw: reply(
          { op: 'delta', path: heroHerb + '/数量', value: -10 },
          { op: 'insert', path: merchantHerb, value: { 数量: 10, 品质: '普通', 标签: ['材料'] } },
          ...rewardOps,
        ),
        metrics,
      });
      expect(
        (
          await stockSession.generate({
            saveId: stockId,
            expected: s2.head,
            client,
            input: '交付剩余10株并领奖',
            mode: 'next',
            signal: controller.signal,
          })
        ).status,
      ).toBe('saved');
      const s3 = (await store.branch(stockId))!;
      expect(s3.floor.data.stat).toMatchObject({
        主角: { 金钱: 350, 背包: {} },
        关系列表: { 药商: { 背包: { 草药: { 数量: 10 } } } },
        任务列表: { 采药委托: { 状态: '已完成' } },
      });
      expect(s3.floor.data.runtime.questDeliveries).toBeUndefined();
    });

    it('对抗验证：非交货进展备注不入账、赠礼同轮结单被拒、赠礼10+交货10分两轮不混算', async () => {
      // (a) 任务进展被改写为非交货备注 + 扣减 10 株草药 → questDeliveries 保持 undefined
      const noteId = '非交货备注档';
      const cNote = await startDeliverySave(noteId, 20, '将20株草药交至药铺');
      transport.mockResolvedValueOnce({
        raw: reply(
          { op: 'delta', path: heroHerb + '/数量', value: -10 },
          {
            op: 'replace',
            path: '/任务列表/采药委托/进展',
            value: '前往北坡采药，自用10株熬药，委托尚未交货',
          },
        ),
        metrics,
      });
      const noteTurn1 = await cNote.localSession.generate({
        saveId: noteId,
        expected: initial,
        client,
        input: '前往北坡采药并自用10株熬药',
        mode: 'next',
        signal: controller.signal,
      });
      expect(noteTurn1.status).toBe('saved');
      const noteBranch = (await store.branch(noteId))!;
      expect(noteBranch.floor.data.runtime.questDeliveries).toBeUndefined();

      transport.mockResolvedValueOnce({
        raw: reply({ op: 'delta', path: heroHerb + '/数量', value: -10 }, ...rewardOps),
        metrics,
      });
      const noteTurn2 = await cNote.localSession.generate({
        saveId: noteId,
        expected: noteBranch.head,
        client,
        input: '把剩下10株草药交至药铺并领款',
        mode: 'next',
        signal: controller.signal,
      });
      expect(noteTurn2.status).toBe('draft');

      // (b) 显式赠礼 20 株的同时模型企图同回合结单 → 必须拦为草稿
      const sameTurnGiftId = '赠礼同轮结单档';
      const cGiftSame = await startDeliverySave(sameTurnGiftId, 20, regularObjective);
      const gift20 = { item: '草药', recipient: '药商', quantity: 20 };
      transport.mockResolvedValueOnce({
        raw: reply({ op: 'move', from: heroHerb, to: merchantHerb }, ...rewardOps),
        metrics,
      });
      const giftSameRes = await cGiftSame.localSession.generate({
        saveId: sameTurnGiftId,
        expected: initial,
        client,
        gift: gift20,
        input: giftInput(gift20)!,
        mode: 'next',
        signal: controller.signal,
      });
      expect(giftSameRes.status).toBe('draft');
      expect((await store.branch(sameTurnGiftId))!.floor.data.stat).toMatchObject({
        主角: { 金钱: 0, 背包: { 草药: { 数量: 20 } } },
        关系列表: { 药商: { 背包: {} } },
        任务列表: { 采药委托: { 状态: '进行中' } },
      });

      // (c) 先赠礼 10 株，再分两轮交付 10+10（显式与自由输入均检验）：赠礼不抵扣，仅交 10 不能结单
      for (const explicitSecond of [true, false]) {
        const twoTurnId = `赠礼加交货-${explicitSecond ? '显式' : '自由'}`;
        const cTwo = await startDeliverySave(twoTurnId, 30, regularObjective);
        const gift10 = { item: '草药', recipient: '药商', quantity: 10 };
        transport.mockResolvedValueOnce({
          raw: reply(
            { op: 'delta', path: heroHerb + '/数量', value: -10 },
            { op: 'insert', path: merchantHerb, value: { 数量: 10, 品质: '普通', 标签: ['材料'] } },
          ),
          metrics,
        });
        const g1 = await cTwo.localSession.generate({
          saveId: twoTurnId,
          expected: initial,
          client,
          gift: gift10,
          input: giftInput(gift10)!,
          mode: 'next',
          signal: controller.signal,
        });
        expect(g1.status).toBe('saved');
        const b1 = (await store.branch(twoTurnId))!;
        expect(b1.floor.data.runtime.gift).toEqual(gift10);
        expect(b1.floor.data.runtime.questDeliveries).toBeUndefined();

        // 第二轮若交 10 株就企图直接结单 → 拦为草稿（赠礼 10 株绝不计入）
        transport.mockResolvedValueOnce({
          raw: reply(
            { op: 'delta', path: heroHerb + '/数量', value: -10 },
            { op: 'delta', path: merchantHerb + '/数量', value: 10 },
            ...rewardOps,
          ),
          metrics,
        });
        const premature = await cTwo.localSession.generate({
          saveId: twoTurnId,
          expected: b1.head,
          client,
          input: '交付10株草药并结单领款',
          mode: 'next',
          signal: controller.signal,
        });
        expect(premature.status).toBe('draft');
        if (premature.status === 'draft') {
          await store.discardDraft(twoTurnId, premature.draft.id);
        }

        // 第二轮正常分批交 10 株（进行中）→ 账本只记录 10 株（不是 20）
        const intent10 = { ...delivery, quantity: 10 };
        transport.mockResolvedValueOnce({
          raw: reply(
            { op: 'delta', path: heroHerb + '/数量', value: -10 },
            { op: 'delta', path: merchantHerb + '/数量', value: 10 },
            ...(explicitSecond
              ? []
              : [
                  {
                    op: 'replace',
                    path: '/任务列表/采药委托/进展',
                    value: '任务已交 10 株，还差 10 株',
                  },
                ]),
          ),
          metrics,
        });
        const d2 = await cTwo.localSession.generate({
          saveId: twoTurnId,
          expected: b1.head,
          client,
          ...(explicitSecond
            ? { input: deliveryInput(b1.floor.data.stat, intent10), delivery: intent10 }
            : { input: '交付首批10株委托草药给药商' }),
          mode: 'next',
          signal: controller.signal,
        });
        expect(d2.status).toBe('saved');
        const b2 = (await store.branch(twoTurnId))!;
        expect(b2.floor.data.runtime.questDeliveries).toEqual({
          采药委托: {
            requirements: [{ item: '草药', quantity: 20, recipient: '药商' }],
            delivered: [{ item: '草药', recipient: '药商', delivered: 10 }],
          },
        });

        // 第三轮交付剩余 10 株并结单 → 成功且账本清退
        transport.mockResolvedValueOnce({
          raw: reply(
            { op: 'delta', path: heroHerb + '/数量', value: -10 },
            { op: 'delta', path: merchantHerb + '/数量', value: 10 },
            ...rewardOps,
          ),
          metrics,
        });
        const d3 = await cTwo.localSession.generate({
          saveId: twoTurnId,
          expected: b2.head,
          client,
          input: '交付最后10株草药并领取委托报酬',
          mode: 'next',
          signal: controller.signal,
        });
        expect(d3.status).toBe('saved');
        const b3 = (await store.branch(twoTurnId))!;
        expect(b3.floor.data.stat).toMatchObject({
          主角: { 金钱: 350, 背包: {} },
          关系列表: { 药商: { 背包: { 草药: { 数量: 30 } } } },
          任务列表: { 采药委托: { 状态: '已完成' } },
        });
        expect(b3.floor.data.runtime.questDeliveries).toBeUndefined();
      }
    });
  });
});
