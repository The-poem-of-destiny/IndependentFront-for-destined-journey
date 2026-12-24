import Dexie from 'dexie';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FloorStore, type JournalEntry, type FloorData } from '../../../src/core/turn/floor-store';
import { projectJournal, summarizeBranch } from '../../../src/core/turn/preset-journal';
import { exportFloorBackup } from '../../../src/core/turn/floor-backup';
import { TransportError, type TurnTransport } from '../../../src/core/turn/transport';
import type { TurnClient, TurnView } from '../../../src/core/turn/session';
import type { PromptPlugin } from '../../../src/core/turn/prompt/types';

const moduleText = [
  'function presetMain({hook,input}){',
  '  if(hook==="summaryResult") return {text:input.raw.trim()};',
  '  const {options,records,rows,manual}=input;',
  '  const visible=records.filter(r=>!r.hidden);',
  '  if(hook==="summaryHistory") return {',
  '    hiddenIds: options.bad ? ["unknown"] : visible.flatMap(r=>r.covers),',
  '    injections:visible.map(r=>({id:r.id,depth:0,content:r.text}))',
  '  };',
  '  if(options.disabled) return null;',
  '  if(options.query&&input.canQueryBackground)return {backgroundQuery:rows[0].text};',
  '  const normals=visible.filter(r=>r.kind==="normal");',
  '  const large=manual==="large";',
  '  if(large&&normals.length<2)return null;',
  '  const covered=records.flatMap(r=>r.covers);',
  '  const selected=options.repeat?rows[0]:rows.find(row=>!covered.includes(row.id));',
  '  if(!selected&&!large) return null;',
  '  return {kind:manual||"normal",hideCovered:true,stream:false,',
  '    sampling:{temperature:0.3,maxTokens:51},',
  '    outputTool:options.tool,',
  '    covers:options.invalid?["wrong"]:large?normals.flatMap(r=>r.covers):[selected.id],',
  '    sourceIds:large?normals.map(r=>r.id):undefined,',
  '    messages:[{role:"user",content:options.query?JSON.stringify(input.background):"仅供请求 "+rows.length}]};',
  '}',
].join('\n');
const data = (text: string): FloorData => ({
  stat: {},
  runtime: { kind: 'story' },
  operations: [],
  raw: text,
  input: '行动',
  text,
  contentId: '卡',
});
const result = {
  raw: '  完成  ',
  metrics: { mainRequests: 1, backgroundRequests: 0, usage: { outputTokens: 7 } },
};
const abort = () => new AbortController().signal;
function fixture() {
  const plugin: PromptPlugin = {
    definition: { id: 'sample', version: '1', apiVersion: 1, modules: [moduleText] },
    options: {},
    background: true,
  };
  const transport = vi.fn<TurnTransport>().mockResolvedValue(result);
  const client: TurnClient = {
    provider: 'openai-chat',
    model: 'gemini-3.8-flash',
    context: 4096,
    sampling: { endpointId: 'connection', endpointRevision: 1, temperature: 1.2 },
    transport,
    preset: {
      snapshot: {
        patch: { id: 'test', version: '1', values: {}, entries: [] },
        name: 'test',
        model: 'default',
        enabled: [],
        explicit: false,
      },
      prompt: {
        user: '我',
        character: '你',
        preset: 'test',
        context: 8192,
        sampling: { topP: 0.9, maxTokens: 77 },
        blocks: [],
        lore: [],
        regex: [],
        projection: 0,
        plugin,
      },
      ensureCurrent: vi.fn(),
    },
  };
  return { plugin, transport, client };
}
function waitForCall() {
  let notify!: () => void;
  const started = new Promise<void>((resolve) => {
    notify = resolve;
  });
  let release!: () => void;
  const blocked = new Promise<void>((resolve) => {
    release = resolve;
  });
  return {
    started,
    release,
    run: async () => {
      notify();
      await blocked;
      return result;
    },
  };
}

// 两个页面必须先完成自己的规划快照读取，然后才能进入任一领取事务。
function synchronizeReads(left: FloorStore, right: FloorStore) {
  let arrived = 0;
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  for (const db of [left, right]) {
    const original = db.journal.bind(db);
    vi.spyOn(db, 'journal').mockImplementationOnce(async (saveId, ids) => {
      const snapshot = await original(saveId, ids);
      if (++arrived === 2) release();
      await gate;
      return snapshot;
    });
  }
}

describe('独立总结任务', () => {
  let name: string, store: FloorStore, other: FloorStore, view: TurnView;
  const entries = () =>
    store.journal(
      '档',
      view.history.map((r) => r.id),
    );
  beforeEach(async () => {
    name = 'summary-' + crypto.randomUUID();
    store = new FloorStore(name);
    other = new FloorStore(name);
    await store.start('档', data('开始'));
    await store.commit('档', { headId: '0', revision: 0 }, '0', '甲', data('第一天'));
    view = (await store.branch('档'))!;
  });
  afterEach(async () => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    store.close();
    other.close();
    await Dexie.delete(name);
  });

  it('按总结批次匹配世界书，不注入深度条目和其他楼层，不追加模型请求', async () => {
    const { client, plugin, transport } = fixture();
    plugin.options = { query: true };
    const card = client.preset!.prompt;
    const common = {
      order: 1,
      constant: false,
      keys: ['开始'],
      secondary: [],
      all: false,
      depth: 1,
      sticky: 0,
      exclude: false,
      prevent: true,
    };
    card.lore = [
      { ...common, id: 1, position: 0, content: '出发地 {{user}}' },
      { ...common, id: 2, position: 1, content: '向导 {{char}}' },
      { ...common, id: 3, position: 1, keys: ['第一天'], content: '尚未发生' },
      { ...common, id: 4, position: 4, content: '深度状态' },
      { ...common, id: 5, position: 1, content: '<% 避免泄漏源码 %>' },
    ];
    card.profile = { description: '角色资料' };
    await summarizeBranch(store, view, client, abort(), 'normal');
    expect(transport).toHaveBeenCalledOnce();
    expect(JSON.parse(transport.mock.calls[0][0].messages[0].content)).toEqual({
      worldBefore: '出发地 我',
      worldAfter: '向导 你',
      description: '角色资料',
    });
    expect(JSON.stringify(await entries())).not.toContain('出发地');
  });

  it('角色创建楼不占总结批次，背景资料遵循本档的人物选择', async () => {
    const { client, plugin, transport } = fixture();
    plugin.options = { query: true };
    const actor = { uid: 'test:character/guide', name: '向导', keys: ['第一天'], order: 5 };
    view.history[0].data.creation = {
      name: '来客',
      persona: '旅行者',
      openingPrompt: '启程',
      characters: [],
      disabledCharacters: [actor],
      extraEntries: [],
    };
    client.preset!.prompt.lore = [
      {
        keys: actor.keys,
        order: actor.order,
        secondary: [],
        all: false,
        depth: 1,
        sticky: 0,
        constant: false,
        exclude: false,
        prevent: true,
        id: 1,
        position: 1,
        content: '向导资料',
      },
    ];
    const summary = await summarizeBranch(store, view, client, abort(), 'normal', undefined, [
      {
        ...actor,
        key: actor.keys,
        keysecondary: [],
        selectiveLogic: 0,
        position: 1,
        enabled: false,
        content: '目录资料',
      },
    ]);
    expect(summary?.covers).toEqual(['甲']);
    expect(JSON.parse(transport.mock.calls[0][0].messages[0].content)).toEqual({
      worldBefore: '',
      worldAfter: '',
      persona: '旅行者',
    });
  });

  it('背景查询读取润色后正文和本档人设，角色编辑作为纯文本，原始内容不被改写', async () => {
    const { client, plugin, transport } = fixture();
    plugin.options = { query: true };
    const actor = { uid: 'test:character/guide', name: '向导', keys: ['新旅程'], order: 5 };
    view.history[0].data.creation = {
      name: '旅人',
      persona: '日记',
      openingPrompt: '启程',
      characters: [actor],
      disabledCharacters: [],
      extraEntries: [],
    };
    view.floor.data.runtime.meta = { persona: '此前修改过的档案' };
    view.notes = { rewrites: { 甲: '新旅程' } };
    const text = '新稿 {{user}}';
    client.supplements = async () => ({
      creationOverrides: {
        [actor.uid]: { order: actor.order, keys: actor.keys, secondary: [], all: false, text },
      },
    });
    await summarizeBranch(store, view, client, abort(), 'normal', undefined, [
      {
        ...actor,
        key: actor.keys,
        keysecondary: [],
        selectiveLogic: 0,
        position: 1,
        enabled: false,
        content: '旧稿',
      },
    ]);
    expect(transport).toHaveBeenCalledOnce();
    expect(JSON.parse(transport.mock.calls[0][0].messages[0].content)).toMatchObject({
      worldAfter: text,
      persona: '此前修改过的档案',
    });
    expect(view.history[1].data).toMatchObject({ text: '第一天', raw: '第一天' });
  });

  it('关闭总结、没有计划、已取消或出现越界覆盖时均不发送', async () => {
    const { client, plugin, transport } = fixture();
    plugin.background = false;
    await summarizeBranch(store, view, client, abort());
    await expect(summarizeBranch(store, view, client, abort(), 'normal')).rejects.toThrow('启用');
    plugin.background = true;
    plugin.options.disabled = true;
    await summarizeBranch(store, view, client, abort());
    await expect(summarizeBranch(store, view, client, abort(), 'large')).rejects.toThrow('足够');
    plugin.options = {};
    const controller = new AbortController();
    controller.abort();
    await summarizeBranch(store, view, client, controller.signal);
    plugin.options.invalid = true;
    await expect(summarizeBranch(store, view, client, abort())).rejects.toThrow();
    plugin.options = { tool: { name: 'bad.name', field: 'bad' } };
    await expect(summarizeBranch(store, view, client, abort())).rejects.toThrow('工具参数');
    expect(transport).not.toHaveBeenCalled();
    expect(await entries()).toEqual([]);
  });
  it('普通和大总结采用预设预算及连接标识，费用只计入后台，存档不包含请求原文', async () => {
    const { client, transport } = fixture();
    const first = await summarizeBranch(store, view, client, abort());
    const second = await summarizeBranch(store, view, client, abort(), 'normal');
    const large = await summarizeBranch(store, view, client, abort(), 'large');
    expect(large).toMatchObject({
      kind: 'large',
      text: '完成',
      manual: true,
      status: 'done',
      covers: ['0', '甲'],
      sourceIds: [first!.id, second!.id],
      metrics: { backgroundRequests: 1, mainRequests: 0, usage: { outputTokens: 7 } },
    });
    expect(transport.mock.calls[0][0]).toMatchObject({
      model: 'gemini-3.8-flash',
      contextLimit: 4096,
      stream: false,
      legacySource: false,
      sampling: {
        temperature: 0.3,
        endpointId: 'connection',
        endpointRevision: 1,
        maxTokens: 51,
        topP: 0.9,
      },
    });
    expect(transport).toHaveBeenCalledTimes(3);
    const backup = await exportFloorBackup(store, '档');
    expect(backup).not.toContain('仅供请求');
    expect(backup).not.toContain('presetMain');
    expect((await store.branch('档'))?.head).toEqual(view.head);
  });
  it('按分支回填可见总结，讨论只投影到讨论模式，拒绝越界隐藏', async () => {
    const { client, plugin } = fixture();
    const summary = (await summarizeBranch(store, view, client, abort()))!;
    const note: JournalEntry = {
      id: crypto.randomUUID(),
      kind: 'discussion',
      floorId: '甲',
      pluginId: 'sample',
      saveId: '档',
      createdAt: 9,
      input: '问',
      text: '答',
    };
    await store.putJournal(note, view.head);
    await store.putJournal({ ...note, id: crypto.randomUUID(), hidden: true }, view.head);
    await store.putJournal({ ...note, id: crypto.randomUUID(), pluginId: 'other' }, view.head);
    expect(await projectJournal(store, view, plugin, false)).toEqual({
      discussions: [],
      hiddenIds: ['0'],
      injections: [{ depth: 0, id: summary.id, content: '完成' }],
    });
    const projected = await projectJournal(store, view, plugin, true);
    expect(projected.discussions).toEqual([{ id: note.id, input: '问', text: '答' }]);
    plugin.options.bad = true;
    await expect(projectJournal(store, view, plugin, false)).rejects.toThrow('不匹配');
    plugin.options.bad = false;
    await store.putJournal({ ...summary, hidden: true }, view.head, summary);
    expect(await projectJournal(store, view, plugin, false)).toEqual({
      discussions: [],
      hiddenIds: [],
      injections: [],
    });
  });

  it('两个页面同时规划只会发送一次，运行中的任务不能被抢占', async () => {
    const { client, transport } = fixture();
    const gate = waitForCall();
    synchronizeReads(store, other);
    transport.mockImplementation(gate.run);
    const races = Promise.allSettled([
      summarizeBranch(store, view, client, abort()),
      summarizeBranch(other, view, client, abort()),
    ]);
    await gate.started;
    try {
      const [pending] = await entries();
      await expect(
        summarizeBranch(other, view, client, abort(), undefined, pending),
      ).rejects.toThrow('稍后');
      expect(await entries()).toHaveLength(1);
    } finally {
      gate.release();
    }
    const outcomes = await races;
    expect(outcomes.every((o) => o.status === 'fulfilled')).toBe(true);
    expect(outcomes.filter((o) => o.status === 'fulfilled' && o.value)).toHaveLength(1);
    expect(transport).toHaveBeenCalledOnce();
    expect(await entries()).toMatchObject([{ status: 'done' }]);
  });

  it('插件再次给出已经完成的同一范围，宿主不会为同一个自动任务二次计费', async () => {
    const { plugin, client, transport } = fixture();
    plugin.options.repeat = true;
    await summarizeBranch(store, view, client, abort());
    await summarizeBranch(other, view, client, abort());
    expect(transport).toHaveBeenCalledOnce();
    expect(await entries()).toHaveLength(1);
  });

  it.each(['同分支推进', '切换兄弟分支', '改写后推进', '手动总结时推进'])(
    '规划期间%s，只有原文不变的同分支自动任务可领取',
    async (change) => {
      const { client, transport, plugin } = fixture();
      plugin.options.query = true;
      const gate = waitForCall();
      client.supplements = async () => {
        await gate.run();
        return {};
      };
      const manual = change === '手动总结时推进';
      const job = summarizeBranch(store, view, client, abort(), manual ? 'normal' : undefined);
      await gate.started;
      try {
        if (change === '改写后推进')
          await other.replaceReply(view.head, { ...view.floor, data: data('改写') });
        const current = (await other.branch('档'))!;
        await other.commit(
          '档',
          current.head,
          change === '切换兄弟分支' ? '0' : '甲',
          '乙',
          data('第二天'),
        );
      } finally {
        gate.release();
      }
      if (change === '同分支推进') {
        expect(await job).toMatchObject({ floorId: '甲', status: 'done' });
        expect(transport).toHaveBeenCalledOnce();
        expect(await entries()).toHaveLength(1);
      } else {
        if (manual) await expect(job).rejects.toThrow('存档已变化');
        else expect(await job).toBeUndefined();
        expect(transport).not.toHaveBeenCalled();
        expect(await entries()).toEqual([]);
      }
    },
  );

  it('已发送的任务在原楼收尾，切到另一个分支不会污染新分支', async () => {
    const { client, transport } = fixture();
    const gate = waitForCall();
    transport.mockImplementationOnce(gate.run);
    const job = summarizeBranch(store, view, client, abort());
    await gate.started;
    await other.commit('档', view.head, '0', '乙', data('重写'));
    gate.release();
    expect(await job).toMatchObject({ floorId: '甲', status: 'done' });
    expect(await store.journal('档', ['0', '乙'])).toEqual([]);
    const current = (await store.branch('档'))!;
    expect(await summarizeBranch(other, current, client, abort())).toMatchObject({
      floorId: '乙',
      status: 'done',
    });
    expect(transport).toHaveBeenCalledTimes(2);
  });

  it('取消时剧情已推进，也能清理领取状态。旧范围只能在用户重试时按原亲本重建', async () => {
    const { client, transport, plugin } = fixture();
    plugin.options = { query: true };
    const parents: string[] = [];
    client.supplements = async (branch) => {
      parents.push(branch.floor.id);
      return {};
    };
    const gate = waitForCall();
    transport.mockImplementationOnce(gate.run);
    const controller = new AbortController();
    const job = summarizeBranch(store, view, client, controller.signal, 'normal');
    await gate.started;
    await other.commit('档', view.head, '甲', '乙', data('第二天'));
    controller.abort();
    gate.release();
    await job;
    const [failed] = await entries();
    expect(failed).toMatchObject({ status: 'failed', error: '总结已取消' });
    const current = (await other.branch('档'))!;
    await summarizeBranch(other, current, client, abort());
    expect(transport).toHaveBeenCalledOnce();
    const resumed = await summarizeBranch(other, current, client, abort(), undefined, failed);
    expect(resumed).toMatchObject({ floorId: '甲', status: 'done', id: failed.id });
    expect(parents).toEqual(['甲', '甲']);
    expect(transport.mock.calls[1][0].messages).toEqual(transport.mock.calls[0][0].messages);
  });

  it('失败和格式错误保留后台消耗，两个页面抢同一个重试只发送一次', async () => {
    const { client, transport } = fixture();
    const failure = new TransportError('上游失败');
    failure.metrics = { mainRequests: 2, usage: { outputTokens: 12 } };
    transport.mockRejectedValueOnce(failure);
    await expect(summarizeBranch(store, view, client, abort())).rejects.toThrow('上游失败');
    const [failed] = await entries();
    expect(failed).toMatchObject({
      status: 'failed',
      metrics: { mainRequests: 0, backgroundRequests: 2, usage: { outputTokens: 12 } },
    });
    transport.mockResolvedValueOnce({ ...result, raw: ' ' });
    await Promise.allSettled(
      [store, other].map((s) => summarizeBranch(s, view, client, abort(), undefined, failed)),
    );
    expect(transport).toHaveBeenCalledTimes(2);
    expect(await entries()).toMatchObject([
      { status: 'failed', metrics: { backgroundRequests: 3, usage: { outputTokens: 19 } } },
    ]);
  });

  it('旧版待处理任务在两个页面同时显式重试时也只能发一次', async () => {
    const { client, transport } = fixture();
    const pending: JournalEntry = {
      id: crypto.randomUUID(),
      floorId: '甲',
      saveId: '档',
      kind: 'normal',
      manual: false,
      createdAt: 1,
      pluginId: 'sample',
      text: '',
      status: 'pending',
      hideCovered: true,
      covers: ['0'],
    };
    await store.putJournal(pending, view.head, null);
    synchronizeReads(store, other);
    const attempts = await Promise.allSettled(
      [store, other].map((db) => summarizeBranch(db, view, client, abort(), undefined, pending)),
    );
    expect(transport).toHaveBeenCalledOnce();
    expect(attempts.filter((r) => r.status === 'fulfilled' && r.value)).toHaveLength(1);
    expect(await entries()).toMatchObject([{ id: pending.id, status: 'done' }]);
  });

  it('页面断开超时后不自动接管。显式重试换新领取标识，旧响应不能覆盖已完成的结果', async () => {
    const { client, transport } = fixture();
    const gate = waitForCall();
    transport.mockImplementationOnce(gate.run);
    const original = summarizeBranch(store, view, client, abort());
    await gate.started;
    const [running] = await entries();
    try {
      await expect(other.removeJournal('档', running.id, view.head, running)).rejects.toThrow(
        '稍后',
      );
      vi.spyOn(Date, 'now').mockReturnValue(running.claim!.expiresAt + 1);
      await summarizeBranch(other, view, client, abort());
      expect(transport).toHaveBeenCalledOnce();
      transport.mockResolvedValueOnce({ ...result, raw: '新回复' });
      const updated = await summarizeBranch(other, view, client, abort(), undefined, running);
      expect(updated).toMatchObject({ status: 'done', text: '新回复' });
      expect(transport).toHaveBeenCalledTimes(2);
    } finally {
      gate.release();
    }
    await expect(original).rejects.toThrow('接管');
    expect(await entries()).toMatchObject([{ status: 'done', text: '新回复' }]);
  });

  it('限流队列和长请求续期后，旧页面读到的过期时间不能导致抢占', async () => {
    const { client, transport } = fixture();
    const gate = waitForCall();
    transport.mockImplementationOnce(gate.run);
    const original = summarizeBranch(store, view, client, abort());
    await gate.started;
    const [running] = await entries();
    try {
      const now = vi.spyOn(Date, 'now').mockReturnValue(running.claim!.expiresAt - 10_000);
      await transport.mock.calls[0][3]!();
      now.mockReturnValue(running.claim!.expiresAt + 1);
      await expect(
        summarizeBranch(other, view, client, abort(), undefined, running),
      ).rejects.toThrow('稍后');
      expect(transport).toHaveBeenCalledOnce();
    } finally {
      gate.release();
    }
    expect(await original).toMatchObject({ status: 'done' });
  });

  it('恢复备份的待处理任务不沿用旧领取，也不自动发送。原页面完成不会触及恢复档', async () => {
    const { client, transport } = fixture();
    const gate = waitForCall();
    transport.mockImplementationOnce(gate.run);
    const job = summarizeBranch(store, view, client, abort());
    await gate.started;
    const saveId = await other.restore(await exportFloorBackup(store, '档'));
    const restored = (await other.branch(saveId))!;
    const [interrupted] = await other.journal(
      saveId,
      restored.history.map((r) => r.id),
    );
    expect(interrupted.status).toBe('failed');
    await summarizeBranch(other, restored, client, abort());
    expect(transport).toHaveBeenCalledOnce();
    gate.release();
    await job;
    expect(
      await summarizeBranch(other, restored, client, abort(), undefined, interrupted),
    ).toMatchObject({ status: 'done', saveId });
  });
});
