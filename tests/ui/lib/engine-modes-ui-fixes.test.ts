// @vitest-environment jsdom
import Dexie from 'dexie';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FloorStore, type FloorData } from '@engine/turn/floor-store';
import type { CardPrompt } from '@engine/turn/prompt/types';
import type { PluginRecord } from '@engine/types/types-plugin';
import { floorPluginCommands } from '@ui/lib/plugin-floor-commands';
import { floorPluginProjection } from '@ui/lib/plugin-floor-projection';
import { floorPluginInputs, floorPluginStorage } from '@ui/lib/plugin-floor-storage';
import { floorSupplements } from '@ui/lib/floor-supplements';
import { floorEditorTree } from '@ui/components/game/state-editor/floor-editor';
import { worldFloor } from '../components/game/world-floor';
import {
  onPluginTurnSignal,
  resetPluginRunSignalsForTest,
  setPluginPromptInputProvider,
} from '@ui/lib/plugin-run-signals';
import { useSettingsStore } from '@ui/stores/settings-store';
import { useGameStore } from '@ui/stores/game-store';
import { useUIStore } from '@ui/stores/ui-store';
import { useContentStore } from '@ui/stores/content-store';
import { useTurnGame } from '@ui/lib/use-turn-game';
import { TURN_LIST } from '@ui/lib/turn-route';
import { defineComponent } from 'vue';
import { mount } from '@vue/test-utils';

vi.mock('@ui/lib/turn-rules', () => ({
  loadReferenceRules: async () => ({
    contentId: 'demo',
    initial: {},
    opening: '',
    normalize: (s: unknown) => s,
    apply: (s: unknown) => ({ stat: s, runtime: {}, warnings: [] }),
  }),
}));

describe('P1-3 / P1-4 / P1-5 / P2-11: 楼层插件存储、锁态、提示词与编辑器回归', () => {
  let dbName: string;
  let store: FloorStore;
  const saveId = 'engine-modes-ui-test';
  const records: PluginRecord[] = [
    {
      id: 'shop',
      manifest: { name: '杂货店', capabilities: { ai: ['note', 'context'] } },
    } as PluginRecord,
  ];
  const baseFloorData: FloorData = {
    contentId: 'demo',
    stat: { 主角: { 金钱: 100 } },
    runtime: {
      kind: 'opening',
      meta: {
        pluginVariables: { sys: { flag: true } },
        pluginNews: { 街闻: { 公告: '集市开张' } },
      },
    },
    input: '',
    raw: '',
    text: '开局',
    operations: [],
  };

  beforeEach(async () => {
    setActivePinia(createPinia());
    useSettingsStore().settings.randomEventsEnabled = false;
    dbName = 'engine-modes-ui-' + crypto.randomUUID();
    store = new FloorStore(dbName);
    await store.start(saveId, baseFloorData);
  });

  afterEach(async () => {
    resetPluginRunSignalsForTest();
    store.close();
    await Dexie.delete(dbName);
  });

  it('P1-4: pluginNotes 在故事楼提交后按分支归档；继续推进不重注，回退/重生成至父楼可恢复重放', async () => {
    const root = (await store.branch(saveId))!;
    // 在 0 楼入队一次性插件提示
    const note = { id: 'n1', floorId: '0', pluginId: 'shop', text: '玩家刚买了一把铁剑' };
    await store.annotate(saveId, root.head, (notes) => {
      notes.pluginNotes = [note];
    });
    const beforeCommit = (await store.branch(saveId))!;
    expect(
      floorPluginInputs(
        { view: beforeCommit, floorId: beforeCommit.floor.id, notes: beforeCommit.notes ?? {} },
        records,
      ).notes,
    ).toEqual([{ pluginName: '杂货店', text: '玩家刚买了一把铁剑' }]);

    // 提交故事楼 f1（消费 n1）
    await store.commit(saveId, beforeCommit.head, '0', 'f1', {
      ...baseFloorData,
      input: '行动1',
      text: '结果1',
      runtime: {
        kind: 'story',
        selection: {
          memoryIds: [],
          pluginNotes: [{ id: 'n1', pluginId: 'shop', text: note.text }],
        },
      },
    });
    const onF1 = (await store.branch(saveId))!;
    expect(onF1.notes?.pluginNotes).toEqual([]);
    // 继续从 f1 推进时不应重复注入
    expect(
      floorPluginInputs({ view: onF1, floorId: onF1.floor.id, notes: onF1.notes ?? {} }, records)
        .notes,
    ).toEqual([]);

    // 模拟「重新生成 / 回退」：切回父楼 0
    await store.checkout(saveId, onF1.head, '0');
    const backAtRoot = (await store.branch(saveId))!;
    expect(
      floorPluginInputs(
        { view: backAtRoot, floorId: backAtRoot.floor.id, notes: backAtRoot.notes ?? {} },
        records,
      ).notes,
    ).toEqual([{ pluginName: '杂货店', text: '玩家刚买了一把铁剑' }]);

    // 重生成产出兄弟楼 f1_alt 并消费 n1
    await store.commit(saveId, backAtRoot.head, '0', 'f1_alt', {
      ...baseFloorData,
      input: '行动1重试',
      text: '结果1重试',
      runtime: {
        kind: 'story',
        selection: {
          memoryIds: [],
          pluginNotes: [{ id: 'n1', pluginId: 'shop', text: note.text }],
        },
      },
    });
    const onF1Alt = (await store.branch(saveId))!;
    expect(
      floorPluginInputs(
        { view: onF1Alt, floorId: onF1Alt.floor.id, notes: onF1Alt.notes ?? {} },
        records,
      ).notes,
    ).toEqual([]);
  });

  it('P1-4: 回退至已有子楼的公共祖先楼写入插件 KV 时，旧值自动下沉给子楼不污染兄弟分支', async () => {
    const root = (await store.branch(saveId))!;
    await store.annotate(saveId, root.head, (notes) => {
      notes.pluginData = { shop: { 0: { kv: { stock: 5 } } } };
    });
    const afterSeed = (await store.branch(saveId))!;
    await store.commit(saveId, afterSeed.head, '0', 'f1', {
      ...baseFloorData,
      input: '继续',
      text: '分支1',
      runtime: { kind: 'story' },
    });
    const onF1 = (await store.branch(saveId))!;
    await store.checkout(saveId, onF1.head, '0');
    let current = (await store.branch(saveId))!;

    const floorProxy = {
      get saveId() {
        return saveId;
      },
      get floorId() {
        return current.floor.id;
      },
      get view() {
        return current;
      },
      get notes() {
        return current.notes ?? {};
      },
      async annotate(change: (notes: Record<string, unknown>) => void) {
        await store.annotate(saveId, current.head, change);
        current = (await store.branch(saveId))!;
      },
    } as any;

    const storage = floorPluginStorage(floorProxy, () => true);
    const res = await storage.writeSaveKv(saveId, 'shop', { set: ['stock', 1] }, () => 'ok');
    expect(res).toEqual({ ok: true });
    // 当前 0 楼读到新值 1
    expect(await storage.getSaveBag(saveId, 'shop')).toEqual({ stock: 1 });

    // 切回历史分支 f1，仍读到原来的 5（未被 0 楼改写污染）
    await store.checkout(saveId, current.head, 'f1');
    current = (await store.branch(saveId))!;
    expect(await storage.getSaveBag(saveId, 'shop')).toEqual({ stock: 5 });
  });

  it('P1-3: 静态草稿 blocked=true 时 projection.run.generating 可独立传 false，且 host.commit 明确返回 BUSY', async () => {
    const floor = worldFloor(baseFloorData);
    const blockedFloor = Object.assign(Object.create(Object.getPrototypeOf(floor)), floor, {
      get blocked() {
        return true;
      },
    });
    expect(floorPluginProjection(blockedFloor, [], false).run.generating).toBe(false);

    const commands = floorPluginCommands(
      blockedFloor,
      records[0],
      () => floorPluginProjection(blockedFloor, [], false),
      () => true,
    );
    const result = await commands.commitPluginCommand({
      saveId: blockedFloor.saveId,
      pluginId: 'shop',
      patches: [],
      expect: [],
      isAllowed: () => 'ok',
    });
    expect(result).toMatchObject({ ok: false, code: 'BUSY' });
  });

  it('P1-5: floorSupplements 输出 pluginState 摘要且 floorEditorTree 支持只读插件状态节点', async () => {
    const parent = (await store.branch(saveId))!;
    setPluginPromptInputProvider(() => ({ notes: [], contexts: [], selected: [] }), saveId);
    const card: CardPrompt = {
      user: '主角',
      character: '旁白',
      preset: '测试',
      context: 4096,
      sampling: {},
      blocks: [],
      lore: [],
      regex: [],
      projection: 1,
    };
    const sup = await floorSupplements(card)(parent, '前进', new AbortController().signal, false);
    expect(sup.pluginState).toContain('插件变量');
    expect(sup.pluginState).toContain('集市开张');

    const tree = floorEditorTree(
      baseFloorData.stat,
      baseFloorData.runtime.meta as Record<string, unknown>,
    );
    expect(tree).toHaveLength(2);
    expect(tree[1].label).toBe('插件状态（只读）');
    expect(tree[1].canAdd).toBe(false);
    expect(floorEditorTree(baseFloorData.stat)).toHaveLength(1);
  });

  const TurnGameHost = defineComponent({
    props: {
      onReady: { type: Function, required: true },
    },
    setup(props) {
      props.onReady(useTurnGame());
      return () => null;
    },
  });

  it('P2-3: 云端预览锁开启时 useTurnGame.initialize 跳过 ensurePackLeaseActive 不报红字错', async () => {
    vi.stubEnv('VITE_WEB_PREVIEW_LOCK', 'true');
    const ui = useUIStore();
    ui.turnSaveId = TURN_LIST;
    const content = useContentStore();
    const leaseSpy = vi.spyOn(content, 'ensurePackLeaseActive').mockResolvedValue(false);
    let gameApi!: ReturnType<typeof useTurnGame>;
    const wrapper = mount(TurnGameHost, {
      props: {
        onReady: (api: ReturnType<typeof useTurnGame>) => {
          gameApi = api;
        },
      },
    });
    try {
      await vi.waitFor(() => expect(gameApi.busy.value).toBe(false));
      expect(leaseSpy).not.toHaveBeenCalled();
      expect(gameApi.error.value).toBe('');
    } finally {
      wrapper.unmount();
      vi.unstubAllEnvs();
    }
  });

  it('P1-3: checkout 发出 timeline.restored 与 recover 发出 turn.end 时 busy 与 game.isGenerating 均已复位为 false', async () => {
    const liveStore = new FloorStore();
    const liveSaveId = 'live-p1-3-' + crypto.randomUUID();
    await liveStore.start(liveSaveId, baseFloorData);
    const root = (await liveStore.branch(liveSaveId))!;
    await liveStore.commit(liveSaveId, root.head, '0', 'f1', {
      ...baseFloorData,
      input: '前进',
      text: '抵达广场',
      runtime: { kind: 'story' },
    });

    const ui = useUIStore();
    ui.turnSaveId = liveSaveId;
    const content = useContentStore();
    vi.spyOn(content, 'ensurePackLeaseActive').mockResolvedValue(true);
    const game = useGameStore();
    const events: Array<{ type: string; busy: boolean; generating: boolean }> = [];
    let api!: ReturnType<typeof useTurnGame>;
    const stop = onPluginTurnSignal((signal) => {
      if (signal.saveId !== liveSaveId) return;
      events.push({ type: signal.type, busy: api.busy.value, generating: game.isGenerating });
    });

    const wrapper = mount(TurnGameHost, {
      props: {
        onReady: (readyApi: ReturnType<typeof useTurnGame>) => {
          api = readyApi;
        },
      },
    });
    try {
      await vi.waitFor(() => expect(api.active.value?.id).toBe('f1'));
      await api.checkout('0');
      expect(events).toEqual([{ type: 'timeline.restored', busy: false, generating: false }]);

      // 验证 recover() 发出 turn.start 与 turn.end 且 turn.end 时 busy=false
      events.length = 0;
      const onZero = (await liveStore.branch(liveSaveId))!;
      await liveStore.saveDraft(liveSaveId, {
        id: 'f2-draft',
        parent: '0',
        expected: onZero.head,
        input: '重试行动',
        raw: '修复后的正文',
        stage: 'settle',
        error: '解析失败',
        data: {
          ...baseFloorData,
          input: '重试行动',
          text: '修复后的正文',
          raw: '修复后的正文',
          runtime: { kind: 'story' },
        },
      });
      await api.refresh();
      await vi.waitFor(() => expect(api.draft.value?.id).toBe('f2-draft'));
      await api.recover();
      expect(events).toEqual([
        { type: 'turn.start', busy: true, generating: false },
        { type: 'turn.end', busy: false, generating: false },
      ]);
    } finally {
      stop();
      wrapper.unmount();
      liveStore.close();
      await Dexie.delete('pod-if-turn-floors');
    }
  });
});
