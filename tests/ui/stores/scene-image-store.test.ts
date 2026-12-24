/**
 * scene-image-store 测试（图像生成 v1 / 设计 §7 · §8 · §14）
 *
 * 数据层是**真 Dexie + fake-indexeddb**，三条注入缝（限额 / 侧链 / 发请求）用替身。
 * 于是「队列、状态机、取消」这些**在网络客户端写好之前就该正确**的东西，
 * 在这里已经是可测的。
 *
 * 两条最要紧的断言（错了会直接花钱）:
 * - 限额拒绝时，侧链一次都没被调用（D32：闸门在最前面，两处花钱）
 * - 取消 `queued` 项**不产生任何网络调用**（D36：排队取消不花钱）
 */
import { describe, it, expect, beforeEach, afterEach, onTestFinished, vi } from 'vitest';
import { setActivePinia, createPinia } from 'pinia';
import * as persistence from '@engine/persistence/database';
import {
  clearAllData,
  deleteSaveSlot,
  getDatabase,
  getSceneImage,
  getSceneImagesByMessage,
  saveImagePreset,
  saveSaveSlot,
  saveSceneImage,
} from '@engine/persistence/database';
import type { ImagePreset, QuotaVerdict, SceneImageRecord } from '@engine/types/types-image';
import type { SaveSlot } from '@engine/types/types';
import {
  useSceneImageStore,
  type SceneImageGenerateInput,
  type SceneImageQuotaInput,
  type SceneImageSeams,
  type SceneImageSendInput,
  type SceneImageSendResult,
} from '../../../src/ui/stores/scene-image-store';

// ═══ 夹具 ═══

const SAVE = 'save_img';

function baseInput(over: Partial<SceneImageGenerateInput> = {}): SceneImageGenerateInput {
  return {
    saveId: SAVE,
    messageId: 'msg_1',
    turn: 3,
    anchorKind: 'marker',
    occurrence: 0,
    source: 'auto',
    intent: '苏婉在壁炉边第一次说起她的家乡',
    title: '炉火边的故乡',
    characters: ['苏婉'],
    rating: 'general',
    narrative: '壁炉噼啪作响，她把杯子搁在膝上。',
    location: '风铃旅店',
    ...over,
  };
}

function okSend(over: Partial<SceneImageSendResult> = {}): SceneImageSendResult {
  return {
    ok: true,
    blob: new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' }),
    mime: 'image/png',
    bytes: 3,
    hash: 'deadbeef',
    positive: 'tavern interior, warm candlelight',
    negative: 'modern clothing',
    model: 'nai-diffusion-4-5-full',
    seed: 12345,
    params: { steps: 23 },
    ...over,
  };
}

/**
 * 一个「什么都答得上来」的侧链替身。
 *
 * 大多数用例关心的是队列/状态机，不关心中文→标签那一步 —— 但它**不能省**：
 * 没有 `runPromptAgent` 且记录里也没有缓存的 `scenePrompt` 时，store 会明确落
 * `prompt-agent` 失败（而不是硬着头皮发一个空提示词去 NAI 烧钱）。
 */
function stubPromptAgent() {
  return async () => ({ scenePrompt: 'tavern interior', sceneNegative: '', desc: '' });
}

function deferred<T>(): { promise: Promise<T>; resolve: (v: T) => void } {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

function makeRecord(over: Partial<SceneImageRecord> = {}): SceneImageRecord {
  return {
    id: 'simg_seed',
    saveId: SAVE,
    messageId: 'msg_1',
    anchorKind: 'marker',
    occurrence: 0,
    take: 0,
    turn: 1,
    status: 'done',
    source: 'auto',
    title: '标题',
    description: '说明',
    intent: '意图',
    scenePrompt: 'tavern interior',
    sceneNegative: '',
    characters: ['苏婉'],
    rating: 'general',
    positive: 'tavern interior',
    negative: '',
    model: 'nai-diffusion-4-5-full',
    params: {},
    mime: 'image/png',
    bytes: 3,
    createdAt: 1000,
    ...over,
  };
}

function makePreset(over: Partial<ImagePreset> = {}): ImagePreset {
  return {
    key: 'character:苏婉',
    kind: 'character',
    name: '苏婉',
    dialects: { danbooru: { positive: '1girl, silver hair', negative: '' } },
    createdAt: 1,
    updatedAt: 1,
    ...over,
  };
}

beforeEach(() => {
  setActivePinia(createPinia());
});

afterEach(async () => {
  await clearAllData();
});

// ═══ 落库与查询 ═══

describe('切档使所有尚未发出的插画失效', () => {
  it.each(['准入读库', '排队落库', '出队读库', '生成状态落库'])(
    '%s 期间切档不借用新档的连接',
    async (stage) => {
      const store = useSceneImageStore();
      await store.load(SAVE);
      const started = deferred<void>();
      const resume = deferred<void>();
      async function pause() {
        started.resolve();
        await resume.promise;
      }
      // 真实读写完成后，暂缓把结果交回队列，精确停在各个异步间隙。
      const { getSceneImages, getSceneImage, saveSceneImage } = persistence;
      const gate =
        stage === '准入读库'
          ? vi.spyOn(persistence, 'getSceneImages').mockImplementationOnce(async (id) => {
              const result = await getSceneImages(id);
              await pause();
              return result;
            })
          : stage === '出队读库'
            ? vi.spyOn(persistence, 'getSceneImage').mockImplementationOnce(async (id) => {
                const result = await getSceneImage(id);
                await pause();
                return result;
              })
            : vi.spyOn(persistence, 'saveSceneImage').mockImplementation(async (record, blob) => {
                const result = await saveSceneImage(record, blob);
                if (
                  record.saveId === SAVE &&
                  record.status === (stage === '排队落库' ? 'queued' : 'generating')
                )
                  await pause();
                return result;
              });
      onTestFinished(() => {
        resume.resolve();
        gate.mockRestore();
      });
      const oldAgent = vi.fn(stubPromptAgent());
      const agent = vi.fn(stubPromptAgent());
      const send = vi.fn(async () => okSend());
      store.setSeams({ runPromptAgent: oldAgent, send });
      const old = store.generate(baseInput());
      await started.promise;
      await store.load('另一档');
      store.setSeams({ runPromptAgent: agent, send });
      resume.resolve();
      const result = await old;
      if (stage === '准入读库' || stage === '排队落库')
        expect(result).toMatchObject({ ok: false, reason: 'aborted' });
      await store.whenIdle();
      expect(oldAgent).not.toHaveBeenCalled();
      expect(agent).not.toHaveBeenCalled();
      expect(send).not.toHaveBeenCalled();
      expect(await getSceneImages(SAVE)).toEqual([]);
      expect(store.records).toEqual([]);
      await store.generate(baseInput({ saveId: '另一档' }));
      await store.whenIdle();
      expect(send).toHaveBeenCalledTimes(1);
      expect(store.records[0]).toMatchObject({ saveId: '另一档', status: 'done' });
    },
  );

  it('离开后立即重开同一存档，排队等待准入的旧请求也不可复活', async () => {
    const store = useSceneImageStore();
    await store.load(SAVE);
    const agent = vi.fn(stubPromptAgent());
    store.setSeams({ runPromptAgent: agent, send: async () => okSend() });
    const waiting = [store.generate(baseInput()), store.generate(baseInput({ occurrence: 1 }))];
    store.abortAll();
    await store.load(SAVE);
    for (const result of await Promise.all(waiting))
      expect(result).toMatchObject({ ok: false, reason: 'aborted' });
    await store.whenIdle();
    expect(agent).not.toHaveBeenCalled();
    expect(await persistence.getSceneImages(SAVE)).toEqual([]);
  });
});

describe('落库与索引查询', () => {
  it('按 [saveId+messageId] 取一条消息上的记录，不串到别的存档/消息', async () => {
    await saveSceneImage(makeRecord({ id: 'a', saveId: 'sA', messageId: 'm1' }));
    await saveSceneImage(makeRecord({ id: 'b', saveId: 'sA', messageId: 'm1', occurrence: 1 }));
    await saveSceneImage(makeRecord({ id: 'c', saveId: 'sA', messageId: 'm2' }));
    await saveSceneImage(makeRecord({ id: 'd', saveId: 'sB', messageId: 'm1' }));

    const rows = await getSceneImagesByMessage('sA', 'm1');
    expect(rows.map((r) => r.id).sort()).toEqual(['a', 'b']);
  });

  it('删存档连带删 sceneImages 与字节，imagePresets 不删', async () => {
    const db = getDatabase();
    await saveSaveSlot({
      id: SAVE,
      slot: 1,
      name: '存档',
      createdAt: 1,
      updatedAt: 1,
    } as SaveSlot);
    await saveSceneImage(makeRecord({ id: 'keep', saveId: 'other_save' }));
    await saveSceneImage(
      makeRecord({ id: 'gone' }),
      new Blob([new Uint8Array([9])], { type: 'image/png' }),
    );
    await saveImagePreset(makePreset());

    expect(await db.sceneImageBlobs.get('gone')).toBeDefined();

    await deleteSaveSlot(SAVE);

    expect(await getSceneImage('gone')).toBeUndefined();
    expect(await db.sceneImageBlobs.get('gone')).toBeUndefined();
    // 别的存档的记录不受影响
    expect(await getSceneImage('keep')).toBeDefined();
    // 🔴 预设是全局的，删存档不该带走它
    expect(await db.imagePresets.get('character:苏婉')).toBeDefined();
  });
});

// ═══ 限额闸门（D32）═══

describe('限额（D32：闸门在最前面）', () => {
  it('限额拒绝时，侧链与网络一次都没被调用，且不留记录', async () => {
    const store = useSceneImageStore();
    await store.load(SAVE);
    const runPromptAgent = vi.fn();
    const send = vi.fn();
    store.setSeams({
      checkQuota: () => ({ ok: false, reason: 'rolling-window', message: '已达本小时上限' }),
      runPromptAgent,
      send,
    });

    const res = await store.generate(baseInput());
    await store.whenIdle();

    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.reason).toBe('rolling-window');
      expect(res.message).toBe('已达本小时上限');
    }
    expect(runPromptAgent).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
    expect(await getSceneImagesByMessage(SAVE, 'msg_1')).toHaveLength(0);
  });

  /**
   * 🔴 **并发连点绕不过限额**（准入临界区串行化）。
   *
   * `generate()` 的读-判-写中间有两次 await，而限额是拿**落库前**读到的记录集算的。
   * 不串行的话两次调用会各自读到「还没有对方那条」的旧快照、双双放行 —— 限额被整整
   * 绕过一次，而绕过的代价是真金白银。
   *
   * 这个窗口在生产里是够得着的：手动开火有**两个入口**（正文按钮 / 消息右键），各自的
   * `busy` 只锁自己那个组件实例。
   */
  it('🔴 两次并发 generate 只放行一条 —— 限额不被连点绕过', async () => {
    const store = useSceneImageStore();
    await store.load(SAVE);
    const send = vi.fn(async () => okSend());
    store.setSeams({
      // 「这条消息上已经有记录了就不许再来」—— 判据只看传进来的那一份快照，
      // 与真实的 checkQuota 一样，所以旧快照会让它误判
      checkQuota: ({ records }): QuotaVerdict =>
        records.some((r) => r.messageId === 'msg_1')
          ? { ok: false, reason: 'per-message', message: '这条消息已经有插画了' }
          : { ok: true },
      runPromptAgent: stubPromptAgent(),
      send,
    });

    const [first, second] = await Promise.all([
      store.generate(baseInput({ occurrence: 0 })),
      store.generate(baseInput({ occurrence: 1 })),
    ]);
    await store.whenIdle();

    // 恰好一条通过、一条被拦 —— 而不是两条都过
    expect([first.ok, second.ok].filter(Boolean)).toHaveLength(1);
    expect(await getSceneImagesByMessage(SAVE, 'msg_1')).toHaveLength(1);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('限额判定拿到的是本存档全部记录（含 queued/failed），否则连点能绕过', async () => {
    await saveSceneImage(makeRecord({ id: 'q', status: 'queued' }));
    await saveSceneImage(makeRecord({ id: 'f', status: 'failed', occurrence: 1 }));
    const store = useSceneImageStore();
    await store.load(SAVE);
    const checkQuota = vi.fn((_input: SceneImageQuotaInput): QuotaVerdict => ({ ok: true }));
    store.setSeams({ checkQuota, runPromptAgent: stubPromptAgent(), send: async () => okSend() });

    await store.generate(baseInput({ occurrence: 2 }));
    await store.whenIdle();

    const seen = checkQuota.mock.calls[0][0];
    expect(seen.records.map((r) => r.id).sort()).toEqual(['f', 'q']);
  });

  it('手动 + quotaConfirmed 跳过判定照发（D24：确认之后不再拦）', async () => {
    const store = useSceneImageStore();
    await store.load(SAVE);
    const checkQuota = vi.fn((): QuotaVerdict => ({
      ok: false,
      reason: 'per-message',
      message: '这条消息已经有 2/2 张',
    }));
    const send = vi.fn(async () => okSend());
    store.setSeams({ checkQuota, runPromptAgent: stubPromptAgent(), send });

    const res = await store.generate(
      baseInput({ source: 'manual', quotaConfirmed: true, occurrence: 5 }),
    );
    await store.whenIdle();

    expect(res.ok).toBe(true);
    // 判定被整个跳过 —— 不是「问了但忽略答案」
    expect(checkQuota).not.toHaveBeenCalled();
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('🔴 auto 拿不到这个绕过口 —— 自动档带 quotaConfirmed 照样被拦', async () => {
    // 无人值守的花钱没有确认者。这条测试存在的理由: 别让将来有人「顺手给自动档也开一个」。
    const store = useSceneImageStore();
    await store.load(SAVE);
    const runPromptAgent = vi.fn();
    const send = vi.fn();
    store.setSeams({
      checkQuota: () => ({ ok: false, reason: 'same-turn', message: '这一回合已经自动生成过了' }),
      runPromptAgent,
      send,
    });

    const res = await store.generate(baseInput({ source: 'auto', quotaConfirmed: true }));
    await store.whenIdle();

    expect(res.ok).toBe(false);
    expect(runPromptAgent).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
    expect(await getSceneImagesByMessage(SAVE, 'msg_1')).toHaveLength(0);
  });
});

// ═══ 队列与状态机 ═══

describe('串行队列与状态机', () => {
  it('记录先落库（queued）再发请求；排队期间没有 startedAt', async () => {
    const store = useSceneImageStore();
    await store.load(SAVE);

    const firstCalled = deferred<void>();
    const release = deferred<SceneImageSendResult>();
    const send = vi.fn(async (_input: SceneImageSendInput) => {
      firstCalled.resolve();
      return release.promise;
    });
    store.setSeams({ runPromptAgent: stubPromptAgent(), send });

    const a = await store.generate(baseInput({ occurrence: 0 }));
    const b = await store.generate(baseInput({ occurrence: 1 }));
    expect(a.ok && b.ok).toBe(true);
    if (!a.ok || !b.ok) return;

    await firstCalled.promise;

    // 第一条：已经在飞，startedAt 已写
    const rowA = await getSceneImage(a.id);
    expect(rowA?.status).toBe('generating');
    expect(typeof rowA?.startedAt).toBe('number');
    expect(rowA!.startedAt!).toBeGreaterThanOrEqual(rowA!.createdAt);

    // 第二条：**已经落库**（刷新页面也还在，D5），但还没发请求
    const rowB = await getSceneImage(b.id);
    expect(rowB?.status).toBe('queued');
    // 🔴 排队中的记录不能有 startedAt —— 否则 UI 会显示「已用 180 秒」（D37）
    expect(rowB?.startedAt).toBeUndefined();
    expect(send).toHaveBeenCalledTimes(1);

    release.resolve(okSend());
    await store.whenIdle();
    expect(send).toHaveBeenCalledTimes(2);
    expect((await getSceneImage(b.id))?.status).toBe('done');
  });

  it('成功后写字节与账务字段（mime/bytes/hash/seed/model/params）', async () => {
    const store = useSceneImageStore();
    await store.load(SAVE);
    store.setSeams({ runPromptAgent: stubPromptAgent(), send: async () => okSend() });

    const res = await store.generate(baseInput());
    await store.whenIdle();
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    const row = await getSceneImage(res.id);
    expect(row?.status).toBe('done');
    expect(row?.mime).toBe('image/png');
    expect(row?.bytes).toBe(3);
    expect(row?.hash).toBe('deadbeef');
    expect(row?.seed).toBe(12345);
    expect(row?.model).toBe('nai-diffusion-4-5-full');
    expect(row?.params).toEqual({ steps: 23 });
    expect(await store.blobOf(res.id)).toBeDefined();
  });

  it('缺 send 缝时记录落 failed，而不是永远悬在 generating', async () => {
    const store = useSceneImageStore();
    await store.load(SAVE);
    store.setSeams({});

    const res = await store.generate(baseInput());
    await store.whenIdle();
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    const row = await getSceneImage(res.id);
    // 侧链也没接，所以先在 prompt-agent 那一关就失败了 —— 关键是**不悬着**
    expect(row?.status).toBe('failed');
    expect(row?.errorKind).toBe('prompt-agent');
  });

  it('侧链失败即到此为止，绝不发 NAI', async () => {
    const store = useSceneImageStore();
    await store.load(SAVE);
    const send = vi.fn(async () => okSend());
    store.setSeams({
      runPromptAgent: async () => ({
        ok: false as const,
        kind: 'prompt-agent' as const,
        message: '抽不到 <image_prompt>',
        retryable: true,
      }),
      send,
    });

    const res = await store.generate(baseInput());
    await store.whenIdle();
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(send).not.toHaveBeenCalled();
    const row = await getSceneImage(res.id);
    expect(row?.status).toBe('failed');
    expect(row?.errorKind).toBe('prompt-agent');
    expect(row?.error).toBe('抽不到 <image_prompt>');
  });

  it('缝里抛异常不会让泵停摆，后一条照样跑', async () => {
    const store = useSceneImageStore();
    await store.load(SAVE);
    let call = 0;
    store.setSeams({
      runPromptAgent: stubPromptAgent(),
      send: async () => {
        call += 1;
        if (call === 1) throw new Error('boom');
        return okSend();
      },
    });

    const a = await store.generate(baseInput({ occurrence: 0 }));
    const b = await store.generate(baseInput({ occurrence: 1 }));
    await store.whenIdle();
    expect(a.ok && b.ok).toBe(true);
    if (!a.ok || !b.ok) return;

    expect((await getSceneImage(a.id))?.status).toBe('failed');
    expect((await getSceneImage(b.id))?.status).toBe('done');
  });
});

// ═══ 侧链复用（D26 / D31）═══

describe('侧链复用', () => {
  it('有 editedScenePrompt 时跳过侧链，且用的是用户改过的那份', async () => {
    const store = useSceneImageStore();
    await store.load(SAVE);
    const runPromptAgent = vi.fn(async () => ({
      scenePrompt: 'agent 写的',
      sceneNegative: '',
      desc: '',
    }));
    let seenPrompt = '';
    store.setSeams({
      runPromptAgent,
      send: async (input) => {
        seenPrompt = input.scenePrompt;
        return okSend();
      },
    });

    const first = await store.generate(baseInput());
    await store.whenIdle();
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(runPromptAgent).toHaveBeenCalledTimes(1);

    await store.update(first.id, { editedScenePrompt: '用户改过的' });
    const redraw = await store.generate(baseInput({ redrawFrom: first.id }));
    await store.whenIdle();
    expect(redraw.ok).toBe(true);

    // 🔴 改完提示词点重画，结果却按 agent 的原话生成，是这类界面最挫败的一种失败
    expect(runPromptAgent).toHaveBeenCalledTimes(1);
    expect(seenPrompt).toBe('用户改过的');
    // 原文一个字节不动，于是「改回去」永远可行
    expect((await getSceneImage(first.id))?.scenePrompt).toBe('agent 写的');
  });

  it('重画继承上一 take 的 scenePrompt，同样跳过侧链（省钱）', async () => {
    const store = useSceneImageStore();
    await store.load(SAVE);
    const runPromptAgent = vi.fn(async () => ({
      scenePrompt: 'tavern interior',
      sceneNegative: 'blurry',
      desc: 'agent 写的说明',
    }));
    store.setSeams({ runPromptAgent, send: async () => okSend() });

    const first = await store.generate(baseInput());
    await store.whenIdle();
    expect(first.ok).toBe(true);
    if (!first.ok) return;

    const redraw = await store.generate(baseInput({ redrawFrom: first.id }));
    await store.whenIdle();
    expect(redraw.ok).toBe(true);
    if (!redraw.ok) return;

    expect(runPromptAgent).toHaveBeenCalledTimes(1);
    const row = await getSceneImage(redraw.id);
    expect(row?.scenePrompt).toBe('tavern interior');
    expect(row?.sceneNegative).toBe('blurry');
  });
});

// ═══ 后端 / 方言盖章（图像 v2 / C14）═══

describe('provider 与 dialectId 盖章', () => {
  /** 一套可现改的 runtimeInfo —— 「换了方言再重画」正是 C14 要覆盖的那一步 */
  function runtimeSeam(box: { provider: 'novelai' | 'comfyui'; dialectId: string }) {
    return () => ({ provider: box.provider, dialectId: box.dialectId });
  }

  it('新记录盖当下的章', async () => {
    const store = useSceneImageStore();
    await store.load(SAVE);
    store.setSeams({
      runPromptAgent: stubPromptAgent(),
      send: async () => okSend(),
      runtimeInfo: runtimeSeam({ provider: 'comfyui', dialectId: 'natural-prose' }),
    });

    const res = await store.generate(baseInput());
    await store.whenIdle();
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    const row = await getSceneImage(res.id);
    expect(row?.provider).toBe('comfyui');
    expect(row?.dialectId).toBe('natural-prose');
  });

  it('缝没接 runtimeInfo 时**不盖章** —— 缺席读作 novelai/danbooru（老记录的样子）', async () => {
    const store = useSceneImageStore();
    await store.load(SAVE);
    store.setSeams({ runPromptAgent: stubPromptAgent(), send: async () => okSend() });

    const res = await store.generate(baseInput());
    await store.whenIdle();
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    const row = await getSceneImage(res.id);
    expect(row?.provider).toBeUndefined();
    expect(row?.dialectId).toBeUndefined();
  });

  it('🔴 重画时方言**没换** → 照旧复用缓存的场景串（D31 省钱那条路还在）', async () => {
    const box = { provider: 'novelai' as const, dialectId: 'danbooru-anime' };
    const runPromptAgent = vi.fn(async () => ({
      scenePrompt: 'tavern interior',
      sceneNegative: '',
      desc: '',
    }));
    const store = useSceneImageStore();
    await store.load(SAVE);
    store.setSeams({ runPromptAgent, send: async () => okSend(), runtimeInfo: runtimeSeam(box) });

    const first = await store.generate(baseInput());
    await store.whenIdle();
    expect(first.ok).toBe(true);
    if (!first.ok) return;

    const redraw = await store.generate(baseInput({ redrawFrom: first.id }));
    await store.whenIdle();
    expect(redraw.ok).toBe(true);
    if (!redraw.ok) return;

    expect(runPromptAgent).toHaveBeenCalledTimes(1);
    expect((await getSceneImage(redraw.id))?.scenePrompt).toBe('tavern interior');
  });

  it('🔴 重画时方言**换了** → 弃缓存重跑侧链（那串标签在新方言里是喂错模型的）', async () => {
    const box = { provider: 'novelai' as const, dialectId: 'danbooru-anime' };
    let produced = 'tavern interior, warm candlelight';
    const runPromptAgent = vi.fn(async () => ({
      scenePrompt: produced,
      sceneNegative: '',
      desc: '',
    }));
    const store = useSceneImageStore();
    await store.load(SAVE);
    store.setSeams({ runPromptAgent, send: async () => okSend(), runtimeInfo: runtimeSeam(box) });

    const first = await store.generate(baseInput());
    await store.whenIdle();
    expect(first.ok).toBe(true);
    if (!first.ok) return;

    // 用户在设置页把方言换成散文档，然后按了重画
    box.dialectId = 'natural-prose';
    produced = 'A woman sits by the fire.';
    const redraw = await store.generate(baseInput({ redrawFrom: first.id }));
    await store.whenIdle();
    expect(redraw.ok).toBe(true);
    if (!redraw.ok) return;

    expect(runPromptAgent).toHaveBeenCalledTimes(2);
    const row = await getSceneImage(redraw.id);
    expect(row?.scenePrompt).toBe('A woman sits by the fire.');
    expect(row?.dialectId).toBe('natural-prose');
    // 源记录一个字节不动（D17：重画是追加 take）
    expect((await getSceneImage(first.id))?.scenePrompt).toBe('tavern interior, warm candlelight');
  });

  it('🔴 方言换了也**不丢**用户改过的那份（D26 逐字优先，界面去提示，不由我们替他丢）', async () => {
    const box = { provider: 'novelai' as const, dialectId: 'danbooru-anime' };
    const runPromptAgent = vi.fn(async () => ({
      scenePrompt: 'agent 写的',
      sceneNegative: '',
      desc: '',
    }));
    let seenPrompt = '';
    const store = useSceneImageStore();
    await store.load(SAVE);
    store.setSeams({
      runPromptAgent,
      send: async (input) => {
        seenPrompt = input.scenePrompt;
        return okSend();
      },
      runtimeInfo: runtimeSeam(box),
    });

    const first = await store.generate(baseInput());
    await store.whenIdle();
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    await store.update(first.id, { editedScenePrompt: '用户亲手写的' });

    box.dialectId = 'natural-prose';
    await store.generate(baseInput({ redrawFrom: first.id }));
    await store.whenIdle();

    expect(runPromptAgent).toHaveBeenCalledTimes(1);
    expect(seenPrompt).toBe('用户亲手写的');
  });

  /**
   * 「第一张在飞、第二张还排着」的摆法 —— 队列是串行的，卡住在飞的那条就够了。
   * 两条评审用例（章会不会说假话 / 会不会绕过花钱闸）都要在这个窗口里改设置。
   */
  function gatedSend(): {
    seam: (input: SceneImageSendInput) => Promise<SceneImageSendResult>;
    firstStarted: Promise<void>;
    release: () => void;
  } {
    const started = deferred<void>();
    const gate = deferred<SceneImageSendResult>();
    let calls = 0;
    return {
      seam: async () => {
        calls += 1;
        if (calls === 1) {
          started.resolve();
          return gate.promise;
        }
        return okSend();
      },
      firstStarted: started.promise,
      release: () => gate.resolve(okSend()),
    };
  }

  it('🔴 侧链在新方言上重跑了 → 方言章跟着换（记录不许攥着散文串却自称 danbooru）', async () => {
    // 评审复现的那一幕：两张排着队，中途把方言换成散文档。第二张的侧链是在散文档上跑的，
    // 章却停在入队那一刻 —— 于是 CG 详情页那行「出图时的方言」在说假话，而且日后切回
    // danbooru 时 `dialectMatches` 又会判成一致，把这串散文当缓存继承给一次 danbooru 的重画。
    const box = { provider: 'novelai' as const, dialectId: 'danbooru-anime' };
    const runPromptAgent = vi.fn(async () => ({
      scenePrompt:
        box.dialectId === 'danbooru-anime' ? 'tavern, night' : 'A quiet tavern at night.',
      sceneNegative: '',
      desc: '',
    }));
    const gated = gatedSend();
    const store = useSceneImageStore();
    await store.load(SAVE);
    store.setSeams({ runPromptAgent, send: gated.seam, runtimeInfo: runtimeSeam(box) });

    const first = await store.generate(baseInput({ occurrence: 0, source: 'manual' }));
    const second = await store.generate(baseInput({ occurrence: 1, source: 'manual' }));
    expect(first.ok && second.ok).toBe(true);
    if (!first.ok || !second.ok) return;

    // 第一张在飞、第二张还排着 —— 用户这时去设置页换了方言
    await gated.firstStarted;
    box.dialectId = 'natural-prose';
    gated.release();
    await store.whenIdle();

    const late = await getSceneImage(second.id);
    expect(late?.scenePrompt).toBe('A quiet tavern at night.');
    // 修之前这里仍是 'danbooru-anime'：提示词是散文的，章却说它是标签的
    expect(late?.dialectId).toBe('natural-prose');
    // 换方言之前就跑完侧链的那一张不受影响（章描述的是**它自己**那串的出身）
    const early = await getSceneImage(first.id);
    expect(early?.scenePrompt).toBe('tavern, night');
    expect(early?.dialectId).toBe('danbooru-anime');
  });

  it('🔴 但 provider 那一格**不跟着刷** —— 它是准入时过的那道花钱闸留下的凭证', async () => {
    // 与上一条刻意相反，理由是两格管的事不同：方言换了只是换一种说法，后端换了是换一个账单。
    // 跟着当下设置刷 provider，等于给「排一串本地的活、中途切成 NovelAI」开一条免检通道 ——
    // 那些记录准入时走的是 local 那条，L1/L2 根本没判过。
    const box = { provider: 'comfyui' as 'comfyui' | 'novelai', dialectId: 'danbooru-anime' };
    const runPromptAgent = vi.fn(async () => ({
      scenePrompt: 'tavern, night',
      sceneNegative: '',
      desc: '',
    }));
    const gated = gatedSend();
    const store = useSceneImageStore();
    await store.load(SAVE);
    store.setSeams({ runPromptAgent, send: gated.seam, runtimeInfo: runtimeSeam(box) });

    const first = await store.generate(baseInput({ occurrence: 0, source: 'manual' }));
    const second = await store.generate(baseInput({ occurrence: 1, source: 'manual' }));
    expect(first.ok && second.ok).toBe(true);
    if (!second.ok) return;

    await gated.firstStarted;
    box.provider = 'novelai';
    box.dialectId = 'natural-prose';
    gated.release();
    await store.whenIdle();

    const late = await getSceneImage(second.id);
    expect(late?.provider).toBe('comfyui');
    expect(late?.dialectId).toBe('natural-prose');
  });

  it('装配告警（C15）原样落进记录；没有告警时这一格缺席', async () => {
    const store = useSceneImageStore();
    await store.load(SAVE);
    store.setSeams({
      runPromptAgent: stubPromptAgent(),
      send: async () => okSend({ composeWarnings: [{ kind: 'missing-preset', name: '无名旅人' }] }),
    });

    const withWarn = await store.generate(baseInput());
    await store.whenIdle();
    expect(withWarn.ok).toBe(true);
    if (!withWarn.ok) return;
    expect((await getSceneImage(withWarn.id))?.composeWarnings).toEqual([
      { kind: 'missing-preset', name: '无名旅人' },
    ]);

    store.setSeams({ runPromptAgent: stubPromptAgent(), send: async () => okSend() });
    const clean = await store.generate(baseInput({ messageId: 'msg_2' }));
    await store.whenIdle();
    expect(clean.ok).toBe(true);
    if (!clean.ok) return;
    expect((await getSceneImage(clean.id))?.composeWarnings).toBeUndefined();
  });
});

// ═══ 锚点编号（D17 / D34）═══

describe('锚点编号', () => {
  it('重画是**追加 take**，不覆盖上一张', async () => {
    const store = useSceneImageStore();
    await store.load(SAVE);
    store.setSeams({ runPromptAgent: stubPromptAgent(), send: async () => okSend() });

    const a = await store.generate(baseInput());
    await store.whenIdle();
    const b = await store.generate(baseInput());
    await store.whenIdle();
    expect(a.ok && b.ok).toBe(true);
    if (!a.ok || !b.ok) return;

    const takes = store.takesAt('msg_1', 'marker', 0);
    expect(takes.map((r) => r.take)).toEqual([0, 1]);
    expect(await getSceneImage(a.id)).toBeDefined();
    expect(await getSceneImage(b.id)).toBeDefined();
  });

  it("anchorKind 'marker' 与 'message-end' 的 occurrence 各自独立计数", async () => {
    const store = useSceneImageStore();
    await store.load(SAVE);
    store.setSeams({ runPromptAgent: stubPromptAgent(), send: async () => okSend() });

    // 两个 marker，占 occurrence 0 / 1（由分段器给号）
    await store.generate(baseInput({ anchorKind: 'marker', occurrence: 0 }));
    await store.generate(baseInput({ anchorKind: 'marker', occurrence: 1 }));
    // 两个玩家主动要的图，不传 occurrence → 在**自己那一类里**顺延
    await store.generate(baseInput({ anchorKind: 'message-end', occurrence: undefined }));
    await store.generate(baseInput({ anchorKind: 'message-end', occurrence: undefined }));
    await store.whenIdle();

    const markers = store.byMessage('msg_1').filter((r) => r.anchorKind === 'marker');
    const ends = store.byMessage('msg_1').filter((r) => r.anchorKind === 'message-end');
    expect(markers.map((r) => r.occurrence).sort()).toEqual([0, 1]);
    // 🔴 从 0 开始，没有被 marker 那两条顶到 2 / 3
    expect(ends.map((r) => r.occurrence).sort()).toEqual([0, 1]);
    // 而且各自都是第 0 个 take（互不干扰）
    expect(store.takesAt('msg_1', 'message-end', 0).map((r) => r.take)).toEqual([0]);
    expect(store.takesAt('msg_1', 'marker', 0).map((r) => r.take)).toEqual([0]);
  });

  it('删掉中间某个 take 后，下一次重画不与仍活着的记录撞号', async () => {
    const store = useSceneImageStore();
    await store.load(SAVE);
    store.setSeams({ runPromptAgent: stubPromptAgent(), send: async () => okSend() });

    const a = await store.generate(baseInput());
    await store.whenIdle();
    const b = await store.generate(baseInput());
    await store.whenIdle();
    expect(a.ok && b.ok).toBe(true);
    if (!a.ok || !b.ok) return;

    await store.remove(a.id); // 删掉 take 0，只剩 take 1
    const c = await store.generate(baseInput());
    await store.whenIdle();
    expect(c.ok).toBe(true);

    const takes = store.takesAt('msg_1', 'marker', 0).map((r) => r.take);
    expect(takes).toEqual([1, 2]);
    expect(new Set(takes).size).toBe(takes.length);
  });
});

// ═══ 取消（D36）═══

describe('取消', () => {
  it('取消 queued 项**不产生任何网络调用**，记录也一并消失', async () => {
    const store = useSceneImageStore();
    await store.load(SAVE);

    const firstCalled = deferred<void>();
    const release = deferred<SceneImageSendResult>();
    const send = vi.fn(async () => {
      firstCalled.resolve();
      return release.promise;
    });
    store.setSeams({ runPromptAgent: stubPromptAgent(), send });

    const a = await store.generate(baseInput({ occurrence: 0 }));
    const b = await store.generate(baseInput({ occurrence: 1 }));
    expect(a.ok && b.ok).toBe(true);
    if (!a.ok || !b.ok) return;

    await firstCalled.promise;
    expect((await getSceneImage(b.id))?.status).toBe('queued');

    const outcome = await store.cancel(b.id);
    expect(outcome).toBe('cancelled');

    release.resolve(okSend());
    await store.whenIdle();

    // 🔴 只有第一条发出去过
    expect(send).toHaveBeenCalledTimes(1);
    // 排队取消不花钱 → 记录整条撤销，正文那一格回到「无记录」，限额也退回来
    expect(await getSceneImage(b.id)).toBeUndefined();
    expect(store.find(b.id)).toBeUndefined();
  });

  it('中止在飞的那条：记录留着并落 failed/aborted（花过的钱不装作没花）', async () => {
    const store = useSceneImageStore();
    await store.load(SAVE);
    const called = deferred<void>();
    const release = deferred<SceneImageSendResult>();
    store.setSeams({
      runPromptAgent: stubPromptAgent(),
      send: async (_input, signal) => {
        called.resolve();
        await release.promise;
        return signal.aborted
          ? { ok: false as const, kind: 'aborted' as const, message: '已中止', retryable: true }
          : okSend();
      },
    });

    const a = await store.generate(baseInput());
    expect(a.ok).toBe(true);
    if (!a.ok) return;
    await called.promise;

    const outcome = await store.cancel(a.id);
    expect(outcome).toBe('aborted');
    release.resolve(okSend());
    await store.whenIdle();

    const row = await getSceneImage(a.id);
    expect(row).toBeDefined();
    expect(row?.status).toBe('failed');
    expect(row?.errorKind).toBe('aborted');
  });

  /**
   * 🔴 D36 的两种取消**措辞必须不同**，而这一条差点在实现里丢掉：
   *
   * `cancel()` 写下「已中止（本次仍可能计费）」之后，在飞的那次请求会以客户端的
   * `aborted`（文案「已取消」）回来，`fail()` 原样写下去就把**可能已经计费**这件最要紧的
   * 事抹掉了 —— 而中止只可能发生在请求已经发出去之后，也就是**每一次**都会被抹掉。
   */
  it('🔴 中止的措辞不被客户端的「已取消」盖掉（计费提示是这条记录上最要紧的字）', async () => {
    const store = useSceneImageStore();
    await store.load(SAVE);
    const called = deferred<void>();
    const release = deferred<void>();
    store.setSeams({
      runPromptAgent: stubPromptAgent(),
      send: async () => {
        called.resolve();
        await release.promise;
        // 真实的 image-client 在被 abort 时回的就是这一句
        return { ok: false as const, kind: 'aborted' as const, message: '已取消', retryable: true };
      },
    });

    const a = await store.generate(baseInput());
    if (!a.ok) throw new Error('generate 应当成功');
    await called.promise;

    await store.cancel(a.id);
    release.resolve();
    await store.whenIdle();

    const row = await getSceneImage(a.id);
    expect(row?.errorKind).toBe('aborted');
    expect(row?.error).toContain('可能计费');
    expect(row?.error).not.toBe('已取消');
  });

  it('取消 done/failed 是 noop', async () => {
    await saveSceneImage(makeRecord({ id: 'done_one' }));
    const store = useSceneImageStore();
    await store.load(SAVE);
    expect(await store.cancel('done_one')).toBe('noop');
    expect(await store.cancel('不存在')).toBe('noop');
  });
});

// ═══ 上一次会话的遗留对账（D5 / D25 / §10.2）═══

describe('遗留在飞记录的对账', () => {
  it('上次会话留下的 generating / queued 在 load() 后都落 failed，原因说得清发生了什么', async () => {
    // 页面关掉时队列与 AbortController 都没了，库里这两行却还写着在飞 ——
    // 不对账的话 §10.2 会画一个永远转下去的圈 + 一个从上辈子开始算的「已用 N 秒」
    await saveSceneImage(makeRecord({ id: 'g', status: 'generating', startedAt: 1 }));
    await saveSceneImage(makeRecord({ id: 'q', status: 'queued', occurrence: 1 }));

    const store = useSceneImageStore();
    await store.load(SAVE);

    for (const id of ['g', 'q']) {
      const row = await getSceneImage(id);
      expect(row?.status).toBe('failed');
      expect(row?.errorKind).toBe('aborted');
      // 措辞指向真正发生的事，不是「网络错误」那种会让人以为是 NAI 出问题的说法
      expect(row?.error).toContain('上次');
      expect(row?.error).not.toContain('网络');
    }
    // 投影同步更新，UI 立刻从转圈变成可重试的失败
    expect(store.find('g')?.status).toBe('failed');
    expect(store.find('q')?.status).toBe('failed');
  });

  it('🔴 对账不产生任何网络调用（D25：永不自动重试）', async () => {
    // 关页面之前那一次请求可能已经扣过费了，替玩家重发一次是拿他的钱做决定
    await saveSceneImage(makeRecord({ id: 'g', status: 'generating' }));
    await saveSceneImage(makeRecord({ id: 'q', status: 'queued', occurrence: 1 }));

    const store = useSceneImageStore();
    const runPromptAgent = vi.fn();
    const send = vi.fn();
    store.setSeams({ runPromptAgent, send });

    await store.load(SAVE);
    await store.whenIdle();

    expect(runPromptAgent).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
    // 也没有偷偷把它们塞回队列
    expect(store.queue).toHaveLength(0);
    expect(store.generatingId).toBeNull();
  });

  it('done / failed 的记录一个字节都不动', async () => {
    await saveSceneImage(makeRecord({ id: 'done_one' }));
    await saveSceneImage(
      makeRecord({
        id: 'failed_one',
        occurrence: 1,
        status: 'failed',
        errorKind: 'rate-limit',
        error: '已达速率上限',
      }),
    );

    const store = useSceneImageStore();
    await store.load(SAVE);

    const done = await getSceneImage('done_one');
    expect(done?.status).toBe('done');
    expect(done?.error).toBeUndefined();
    expect(done?.errorKind).toBeUndefined();

    const failed = await getSceneImage('failed_one');
    expect(failed?.errorKind).toBe('rate-limit');
    // 原来的失败原因不该被对账的措辞盖掉
    expect(failed?.error).toBe('已达速率上限');
  });

  it('🔴 本次会话正在飞 / 正在排队的记录不被误伤', async () => {
    // cleanup() 之类的路径会在会话中途重新 load()，那时队列里的东西是有人认领的
    const store = useSceneImageStore();
    await store.load(SAVE);

    const called = deferred<void>();
    const release = deferred<SceneImageSendResult>();
    store.setSeams({
      runPromptAgent: stubPromptAgent(),
      send: async () => {
        called.resolve();
        return release.promise;
      },
    });

    const a = await store.generate(baseInput({ occurrence: 0 }));
    const b = await store.generate(baseInput({ occurrence: 1 }));
    expect(a.ok && b.ok).toBe(true);
    if (!a.ok || !b.ok) return;
    await called.promise;

    await store.load(SAVE);

    expect((await getSceneImage(a.id))?.status).toBe('generating');
    expect((await getSceneImage(b.id))?.status).toBe('queued');

    // 而且泵没被打断，第二条照样轮得到
    release.resolve(okSend());
    await store.whenIdle();
    expect((await getSceneImage(a.id))?.status).toBe('done');
    expect((await getSceneImage(b.id))?.status).toBe('done');
  });
});

// ═══ 钉住（D45）═══

describe('钉住', () => {
  it('同一锚点下 pinned 至多一条', async () => {
    await saveSceneImage(makeRecord({ id: 't0', take: 0 }));
    await saveSceneImage(makeRecord({ id: 't1', take: 1 }));
    await saveSceneImage(makeRecord({ id: 't2', take: 2 }));
    // 另一个锚点，不该被牵连
    await saveSceneImage(makeRecord({ id: 'other', occurrence: 1, pinned: true }));

    const store = useSceneImageStore();
    await store.load(SAVE);

    await store.pin('t0');
    await store.pin('t2');

    const pinned = store.takesAt('msg_1', 'marker', 0).filter((r) => r.pinned === true);
    expect(pinned.map((r) => r.id)).toEqual(['t2']);
    // 落库的也只有一条
    expect((await getSceneImage('t0'))?.pinned).toBe(false);
    expect((await getSceneImage('t2'))?.pinned).toBe(true);
    // 别的锚点原样
    expect((await getSceneImage('other'))?.pinned).toBe(true);
  });

  it('没有 pinned 时正文显示 take 最大者；有则显示钉住的那张', async () => {
    await saveSceneImage(makeRecord({ id: 't0', take: 0 }));
    await saveSceneImage(makeRecord({ id: 't1', take: 1 }));
    const store = useSceneImageStore();
    await store.load(SAVE);

    expect(store.displayedAt('msg_1', 'marker', 0)?.id).toBe('t1');
    await store.pin('t0');
    expect(store.displayedAt('msg_1', 'marker', 0)?.id).toBe('t0');
  });
});

// 🪦 「清理（D47）」与「用量统计」的用例已搬去 `database.scene-image-usage.test.ts` ——
//    本 store 那两份重复实现（`cleanup()` / `usage`）已删（生产零调用方，且是
//    `hasStoredSceneImageBytes` 那条判据的第三个副本）。唯一真源在 `@engine/persistence/database`。

// ═══ 视图 ═══

describe('视图', () => {
  it('图鉴按 turn 升序（剧情顺序）', async () => {
    await saveSceneImage(makeRecord({ id: 'late', turn: 9, createdAt: 1 }));
    await saveSceneImage(makeRecord({ id: 'early', turn: 2, occurrence: 1, createdAt: 2 }));
    const store = useSceneImageStore();
    await store.load(SAVE);
    expect(store.gallery.map((r) => r.id)).toEqual(['early', 'late']);
  });
});

// ═══ 缝的形状 ═══

describe('注入缝', () => {
  it('setSeams 可以整体换掉（传 {} 回到「都不接」的状态）', async () => {
    const store = useSceneImageStore();
    await store.load(SAVE);
    const seams: SceneImageSeams = {
      runPromptAgent: stubPromptAgent(),
      send: async () => okSend(),
    };
    store.setSeams(seams);

    const a = await store.generate(baseInput());
    await store.whenIdle();
    expect(a.ok).toBe(true);
    if (!a.ok) return;
    expect((await getSceneImage(a.id))?.status).toBe('done');

    store.setSeams({});
    const b = await store.generate(baseInput({ occurrence: 1 }));
    await store.whenIdle();
    expect(b.ok).toBe(true);
    if (!b.ok) return;
    expect((await getSceneImage(b.id))?.status).toBe('failed');
  });
});

// ═══ whenIdle 的失败面 ═══

describe('whenIdle', () => {
  /**
   * 🔴 等不到就**抛**，不静默返回。
   *
   * 它此前跑满 100 轮后直接 `return`，于是调用方（全是测试）拿到一个「已经空了」的
   * 假承诺，接下来的断言在一个还在跑的队列上执行 —— 表现是随机失败的用例，
   * 而报错指向断言、不指向这里。一个等不到的等待应该说自己等不到。
   */
  /**
   * 🔴 收尾纪律：**别把一条还在飞的记录留给 afterEach**。
   *
   * 这个用例第一版就是这么写的（`send: () => new Promise(() => {})`，永不兑现），
   * 每个断言都绿、`Test Files 250 passed` 也照印，但 `afterEach` 的 `clearAllData()`
   * 关掉 Dexie 之后，还停在泵里的那条会撞上 `DatabaseClosedError`，冒成一条
   * **没人接的 rejection**，整轮 vitest 以非零码退出。本地只看 “Tests passed” 那两行
   * 是看不见它的 —— CI 才把它照出来。所以这里用可控的 deferred，跑完放掉。
   */
  it('🔴 轮数用完时抛错并报出还剩几条，而不是假装跑空了', async () => {
    const store = useSceneImageStore();
    await store.load(SAVE);
    // 可控地把第一条卡在 generating，第二条排在队列里
    const hang = deferred<SceneImageSendResult>();
    store.setSeams({ runPromptAgent: stubPromptAgent(), send: () => hang.promise });

    await store.generate(baseInput({ occurrence: 0 }));
    await store.generate(baseInput({ occurrence: 1 }));

    // 轮数预算给 0：直接走到超时分支（不 await 那个还没兑现的泵，所以用例不会挂住）
    await expect(store.whenIdle(0)).rejects.toThrow(/仍未跑空/);
    // 🔴 消息里必须带上「还剩几条」—— 一句没有数字的超时对排查毫无帮助
    await expect(store.whenIdle(0)).rejects.toThrow(/还剩 1 条/);

    // 收尾：放掉在飞的那条，等队列真的跑空再交还给 afterEach
    hang.resolve(okSend());
    await store.whenIdle();
  });

  it('正常跑空时照常返回（超时分支不是常态）', async () => {
    const store = useSceneImageStore();
    await store.load(SAVE);
    store.setSeams({ runPromptAgent: stubPromptAgent(), send: async () => okSend() });

    await store.generate(baseInput());
    await expect(store.whenIdle()).resolves.toBeUndefined();
  });
});
