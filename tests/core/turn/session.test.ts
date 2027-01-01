import Dexie from 'dexie';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FloorStore, type Head } from '../../../src/core/turn/floor-store';
import { assemblePrompt } from '../../../src/core/turn/prompt';
import { openReference, type ReplayRules } from '../../../src/core/turn/replay';
import { TurnSession, type TurnClient, type TurnStage } from '../../../src/core/turn/session';
import { floorPlot } from '@engine/turn/floor-context';
import { fromGregorianEpochMinutes, toEpochMinutes } from '@engine/time/time-system';
import { floorTime } from '@engine/turn/floor-context';
import { floorThreads } from '@engine/turn/floor-plot-threads';
import { row } from '@engine/turn/actions/shared';
import { giftInput } from '../../../src/core/turn/gift';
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

  it('工坊写入与普通表单使用同一编辑流程，来源不受显示名称影响', async () => {
    await session.edit(
      saveId,
      initial,
      '调整',
      ({ meta }) => {
        meta.example = 1;
      },
      undefined,
      'workshop',
    );
    const workshop = await current();
    expect(workshop.floor.data.runtime).toMatchObject({ kind: 'local', localAction: 'workshop' });
    await session.edit(saveId, workshop.head, '工坊操作 · 测试', ({ meta }) => {
      meta.example = 2;
    });
    expect((await current()).floor.data.runtime.localAction).toBe('edit');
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
      enabledPluginIds: ['本机插件'],
    });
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

  it('移动到数组短横线时只跳过该操作，保存和恢复后都保留来源及后续更新', async () => {
    transport.mockResolvedValueOnce({
      raw: reply(
        { op: 'replace', path: '/主角/职业', value: ['甲', '乙'] },
        { op: 'move', from: '/主角/职业/0', path: '/主角/职业/-' },
        delta(5),
      ),
      metrics,
    });
    expect((await generate(initial)).status).toBe('saved');
    const restored = await importFloorBackup(store, await exportFloorBackup(store, saveId));
    for (const id of [saveId, restored]) {
      const { floor } = (await store.branch(id))!;
      expect(floor.data.stat.主角).toEqual({ 职业: ['甲', '乙'], 金钱: 15 });
      expect(floor.data.runtime.warnings).toEqual([
        '操作 2 /主角/职业/0 → /主角/职业/-：数组下标无效，已跳过',
      ]);
    }
  });

  it('交货任务只执行回复里的变量，建单不补目标，结单和重算不强制扣货或核对奖励', async () => {
    const task = { 状态: '进行中', 目标: '向药商交付「草药」×20', 奖励: '350Z' };
    const bag = { 草药: { 数量: 8 } };
    transport.mockResolvedValueOnce({
      raw: reply(
        { op: 'insert', path: '/主角/背包', value: bag },
        { op: 'insert', path: '/关系列表', value: { 药商: { 在场: true, 背包: {} } } },
        { op: 'insert', path: '/任务列表', value: { 采药委托: task } },
      ),
      metrics,
    });
    expect((await generate(initial, { input: '问药商有什么委托' })).status).toBe('saved');
    const accepted = await current();
    expect(accepted.floor.data.stat.任务列表).toEqual({ 采药委托: task });

    const complete = { op: 'replace', path: '/任务列表/采药委托/状态', value: '已完成' };
    transport.mockResolvedValueOnce({ raw: reply(complete, delta(350)), metrics });
    expect((await generate(accepted.head, { input: '和药商谈谈报酬' })).status).toBe('saved');
    const finished = await current();
    expect(finished.floor.data.stat).toEqual({
      主角: { 金钱: 360, 背包: bag },
      关系列表: { 药商: { 在场: true, 背包: {} } },
      任务列表: { 采药委托: { ...task, 状态: '已完成' } },
    });
    expect(finished.floor.data.runtime.questDeliveries).toBeUndefined();

    const transfer = { op: 'insert', path: '/关系列表/药商/背包/草药', value: { 数量: 30 } };
    await session.editReply(saveId, finished.head, reply(complete, delta(100), transfer));
    await session.recalculate(saveId, (await current()).head);
    expect((await current()).floor.data.stat).toMatchObject({
      主角: { 金钱: 110, 背包: bag },
      关系列表: { 药商: { 背包: { 草药: { 数量: 30 } } } },
      任务列表: { 采药委托: { 状态: '已完成' } },
    });
    expect(transport).toHaveBeenCalledTimes(2);
    expect(await store.readDraft(saveId)).toBeUndefined();
  });

  it('恢复旧档保留历史，遗留交付账本不阻拦续玩、本地动作和编辑，也不传给新楼', async () => {
    const opening = openReference(rules).data;
    opening.stat.关系列表 = { 药商: { 在场: true } };
    // 故意使用无法按旧结构解析的内容，验证后续操作不再依赖账本格式。
    const legacy = { 采药委托: { 旧记录: 5 } };
    opening.runtime.questDeliveries = legacy;
    opening.runtime.delivery = { quest: '采药委托', item: '草药', quantity: 5 };
    rules.apply = (stat, _before, runtime) => ({ stat, runtime, warnings: [] });
    await store.start('旧档', opening);
    const id = await importFloorBackup(store, await exportFloorBackup(store, '旧档'));
    const restored = (await store.branch(id))!;
    expect(restored.floor.data.runtime.questDeliveries).toEqual(legacy);
    const checkAndReturnToOpening = async () => {
      const branch = (await store.branch(id))!;
      expect(branch.floor.data.runtime.questDeliveries).toBeUndefined();
      expect(branch.floor.data.runtime.delivery).toBeUndefined();
      await store.checkout(id, branch.head, restored.floor.id);
      return (await store.branch(id))!.head;
    };
    expect((await generate(restored.head, { saveId: id })).status).toBe('saved');
    const local = await session.local(id, await checkAndReturnToOpening(), {
      kind: 'presence',
      name: '药商',
      present: false,
    });
    expect(local.status).toBe('saved');
    await session.edit(id, await checkAndReturnToOpening(), '改人设', ({ meta }) => {
      meta.persona = '旅人';
    });
    await checkAndReturnToOpening();
    expect((await store.branch(id))!.floor.data.runtime.questDeliveries).toEqual(legacy);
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

  it('旧楼层的事件线按 360 日纪元解码，写入新标识后不二次转换', () => {
    const date = floorTime('489年-3月-15日-星期日-8:00')!;
    const old = toEpochMinutes(date);
    const flags = floorThreads(
      {
        plotThreads: {
          nodes: {
            旧事: {
              name: '旧事',
              gist: '',
              thread: '',
              motive: '',
              status: 'resolved',
              foreshadows: [],
              payoffs: [],
              involvedNpcs: [],
              visibility: 'revealed',
              seededAt: old,
              resolvedAt: old + 3,
            },
          },
        },
      },
      {},
    );
    expect(fromGregorianEpochMinutes(flags.nodes.旧事.seededAt)).toMatchObject({
      year: 489,
      month: 3,
      day: 15,
    });
    expect(flags.nodes.旧事.resolvedAt).toBe(flags.nodes.旧事.seededAt + 3);
    expect(floorThreads({ plotThreads: flags }, {})).toEqual(flags);
  });

  it('随机事件只按第一条候选回执结算，编辑重算、重抽、回退分别读取原候选快照', async () => {
    const eventState = {
      day: 5,
      flags: {
        lastRollDay: 5,
        pending: [
          { name: '甲', brief: '初访', forced: true, placeKey: '渡口', armedDay: 5, priority: 1 },
          { name: '乙', brief: '路遇', armedDay: 5, priority: 0 },
        ],
      },
      offered: ['甲', '乙'],
    };
    client.supplements = vi.fn(async () => ({ eventState }));
    const raw = (name: string) =>
      reply().replace('正文', `<gametxt>正文</gametxt><event_trigger name="${name}"/>`);
    const flags = async () => row(row((await current()).floor.data.runtime.meta).randomEvents);
    transport.mockResolvedValue({ raw: raw('甲'), metrics });
    expect((await generate()).status).toBe('saved');
    expect((await current()).floor.data.text).toBe('正文');
    expect((await current()).floor.data.stat).toEqual(rules.initial);
    expect(await flags()).toEqual({
      lastRollDay: 5,
      lastTriggerDay: 5,
      visited: ['渡口'],
      fired: { 甲: { count: 1, lastDay: 5 } },
    });
    await session.editReply(saveId, (await current()).head, raw('乙'));
    expect((await flags()).visited).toEqual(['渡口']);
    for (let i = 0; i < 2; i++) {
      await session.recalculate(saveId, (await current()).head);
      expect(await flags()).toEqual({
        lastRollDay: 5,
        lastTriggerDay: 5,
        pending: [eventState.flags.pending[0]],
        fired: { 乙: { count: 1, lastDay: 5 } },
      });
    }
    transport.mockResolvedValue({ raw: reply(), metrics });
    expect((await generate((await current()).head, { mode: 'resample' })).status).toBe('saved');
    expect(await flags()).toEqual(eventState.flags);
    expect(client.supplements).toHaveBeenCalledTimes(1);
    await store.checkout(saveId, (await current()).head, '0');
    expect(await flags()).toEqual({});
  });

  it('主线同名、未展示的池内事件、示例和补丁里的回执都不会触发随机事件', async () => {
    const flags = {
      pending: [
        { name: '甲', brief: '路遇', armedDay: 1, priority: 1 },
        { name: '乙', brief: '未展示', armedDay: 1, priority: 0 },
      ],
    };
    client.supplements = async () => ({ eventState: { day: 1, flags, offered: ['甲'] } });
    const samples = [
      '<think><event_trigger name="甲"/></think>',
      '<event_trigger name="乙"/>',
      '<event_trigger name="丙"/><event_trigger name="甲"/>',
      '',
    ];
    for (const sample of samples) {
      const raw = reply(
        { op: 'insert', path: '/事件', value: { 开启: true, 标题: '甲' } },
        { op: 'insert', path: '/备注', value: '<event_trigger name="甲"/>' },
      ).replace('正文', '<gametxt>正文</gametxt>' + sample);
      transport.mockResolvedValue({ raw, metrics });
      expect((await generate((await current()).head)).status).toBe('saved');
      const { runtime, stat } = (await current()).floor.data;
      expect(stat.事件).toMatchObject({ 开启: true, 标题: '甲' });
      expect(row(runtime.meta).randomEvents).toEqual(flags);
      if (sample.startsWith('<event_trigger'))
        expect(runtime.warnings).toContain('随机事件回执与本轮候选不符，已忽略');
    }
  });

  it('停用期间仅更新最后掷骰日，保留待触发事件和已有档案', async () => {
    const flags = {
      lastRollDay: 1,
      pending: [{ name: '甲', brief: '路遇', armedDay: 1, priority: 1 }],
      visited: ['甲地'],
    };
    client.supplements = async () => ({
      eventState: { day: 1, flags, offered: [], disabled: true },
    });
    const raw = reply({
      op: 'insert',
      path: '/世界',
      value: { 时间: '纪元488年-1月-15日-星期日-8:00' },
    }).replace('正文', '正文<event_trigger name="甲"/>');
    transport.mockResolvedValue({ raw, metrics });
    expect((await generate()).status).toBe('saved');
    expect(row((await current()).floor.data.runtime.meta).randomEvents).toEqual({
      ...flags,
      lastRollDay: 14,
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

  it.each(['更新后的背景', undefined])(
    '草稿的「重新生成」按当前工坊授权重新组装，沿用原行动，当前背景为 %s',
    async (replacement) => {
      let text: string | undefined = '旧背景';
      client.supplements = async (_parent, _input, _signal, replay) => {
        if (replay || !text) return {};
        const original = text;
        return {
          workshopPrompts: [{ source: '旅店', text, depth: 0 }],
          workshopAuthorized: () => original === text,
        };
      };
      transport.mockRejectedValueOnce(new Error('断流'));
      expect((await generate()).status).toBe('draft');
      const retry = (await store.readDraft(saveId))!;
      text = replacement;
      expect((await generate(initial, { mode: 'next', retry, input: '新草稿' })).status).toBe(
        'saved',
      );
      expect(assemble.mock.calls[0][4].workshopPrompts?.[0].text).toBe('旧背景');
      expect(assemble.mock.calls[1][4].workshopPrompts?.[0].text).toBe(replacement);
      expect(assemble.mock.calls[1][3]).toBe(retry.input);
    },
  );

  it('普通预设即使保留完整请求，按原请求重试和重抽也须复核工坊背景授权', async () => {
    const base = assemble.getMockImplementation()!;
    assemble.mockImplementation(async (...args) => {
      const result = await base(...args);
      if (args[4].workshopPrompts?.length) {
        result.messages.unshift({ role: 'user', content: '旧楼背景' });
        result.trace.sources.unshift({ ids: ['workshop.prompt.0'], estimatedTokens: 8 });
      }
      return result;
    });
    let allowed = true;
    client.supplements = async () => ({
      workshopPrompts: [{ source: '旅店', text: '旧楼背景', depth: 0 }],
      workshopAuthorized: () => allowed,
    });
    transport.mockRejectedValueOnce(new Error('中断'));
    expect((await generate()).status).toBe('draft');
    const retry = (await store.readDraft(saveId))!;
    allowed = false;
    await expect(generate(initial, { mode: 'resample', retry })).rejects.toThrow('授权已变化');
    allowed = true;
    await generate(initial, { mode: 'resample', retry });
    expect(transport.mock.calls[1][0]).toEqual(transport.mock.calls[0][0]);
    const { head } = await current();
    allowed = false;
    await expect(generate(head, { mode: 'resample' })).rejects.toThrow('授权已变化');
    session = new TurnSession(store, rules);
    await expect(generate(head, { mode: 'resample' })).rejects.toThrow('重新组装');
    expect(transport).toHaveBeenCalledTimes(2);
  });

  it('受保护的工坊背景仅在本会话按原请求重抽和重试，不持久化，不挪用下一轮卡片', async () => {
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
    const oldText = '旧楼专用夜雾';
    const newText = '新楼专用山风';
    let activeText = oldText;
    let authorized = true;
    const base = assemble.getMockImplementation()!;
    assemble.mockImplementation(async (...args) => {
      const result = await base(...args);
      for (const item of args[4].workshopPrompts ?? []) {
        result.messages.unshift({ role: 'user', content: item.text });
        result.trace.sources.unshift({ ids: ['workshop.prompt.0'], estimatedTokens: 8 });
      }
      return result;
    });
    client.supplements = async (_parent, _input, _signal, replay) =>
      replay
        ? {}
        : {
            workshopPrompts: [{ source: '旅店', text: activeText, depth: 1 }],
            workshopAuthorized: () => authorized,
          };
    client.transport.plan = async ({ messages }) => ({
      version: 1,
      groups: [],
      sampling: { maxTokens: 128 },
      estimatedTokens: 20,
      fingerprint: messages.some((m) => m.content === oldText) ? 'a' : 'b',
    });
    transport.mockRejectedValueOnce(new Error('断流'));
    const failed = await generate();
    if (failed.status !== 'draft') throw Error('应保存失败草稿');
    const retry = (await store.readDraft(saveId))!;
    expect(JSON.stringify(retry)).not.toContain(oldText);
    activeText = newText;
    await generate(initial, { mode: 'resample', retry });
    const saved = await current();
    expect(JSON.stringify(saved.floor.data.runtime)).not.toContain(oldText);
    expect(transport.mock.calls[1][0]).toEqual(transport.mock.calls[0][0]);
    await generate(saved.head, { mode: 'resample' });
    expect(transport.mock.calls[2][0]).toEqual(transport.mock.calls[0][0]);
    expect(transport.mock.calls[2][0].messages[0].content).toBe(oldText);
    const head = (await current()).head;
    authorized = false;
    await expect(generate(head, { mode: 'resample' })).rejects.toThrow('授权已变化');
    authorized = true;
    session = new TurnSession(store, rules);
    await expect(generate(head, { mode: 'resample' })).rejects.toThrow('重新组装');
    expect(transport).toHaveBeenCalledTimes(3);
    await generate(head, { mode: 'next' });
    expect(transport.mock.calls[3][0].messages[0].content).toBe(newText);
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

  it('迁移后仅有楼层保护标记时允许修正和重算，缺少原预设时拒绝重放请求', async () => {
    rules.protectedContent = true;
    transport.mockResolvedValueOnce({ raw: malformedBlock, metrics });
    const result = await generate();
    if (result.status !== 'draft') throw new Error('应保留草稿');
    expect(result.draft.runtime).toMatchObject({
      protectedContent: true,
      request: { messages: [] },
    });
    expect(result.draft.runtime?.presetSnapshot).toBeUndefined();
    expect(await session.repair(saveId, result.draft, reply(delta(-3)))).toMatchObject({
      status: 'saved',
    });
    await session.recalculate(saveId, (await current()).head);
    const after = await current();
    expect(after.floor.data.stat.主角).toEqual({ 金钱: 7 });
    await expect(generate(after.head, { mode: 'resample' })).rejects.toThrow('重新组装');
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
});
