// @vitest-environment jsdom
import Dexie from 'dexie';
import { createPinia, setActivePinia } from 'pinia';
import { defineComponent, h, reactive, ref } from 'vue';
import { mount, type VueWrapper } from '@vue/test-utils';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { BattleHost } from '@engine/turn/combat/battle';
import { FloorStore } from '@engine/turn/floor-store';
import { TurnSession } from '@engine/turn/session';
import { withSaveWriteLock } from '@engine/state/state-write-queue';
import { useUIStore } from '@ui/stores/ui-store';
import { useTurnControls, type TurnControls } from '@ui/lib/use-turn-controls';

const fixture = vi.hoisted(() => ({
  db: '',
  host: vi.fn<BattleHost>(),
  create: vi.fn(),
  client: vi.fn(),
  confirm: vi.fn(),
}));
const settings = reactive({ floorCombatMode: 'card', apiPool: [], nsfwContent: false });
vi.mock('@engine/turn/floor-store', async (load) => {
  const real = await load<typeof import('@engine/turn/floor-store')>();
  return {
    ...real,
    FloorStore: class extends real.FloorStore {
      constructor() {
        super(fixture.db);
      }
    },
  };
});
vi.mock('@ui/lib/confirm-dialog', () => ({ confirmDialog: fixture.confirm }));
vi.mock('@ui/lib/floor-combat-host', () => ({ createFloorCombatHost: fixture.create }));
vi.mock('@ui/lib/turn-client', () => ({ createTurnClient: fixture.client }));
vi.mock('@ui/lib/turn-rules', () => ({ loadReferenceRules: async () => ({ contentId: '演练' }) }));
vi.mock('@ui/stores/api-source-store', () => ({
  useApiSourceStore: () => ({ initialize: async () => {} }),
}));
vi.mock('@ui/stores/settings-store', () => ({
  useSettingsStore: () => ({ settings, initApiSecrets: async () => ({ status: 'ok' }) }),
}));
vi.mock('@ui/stores/content-store', () => ({
  useContentStore: () => ({ ensurePackLeaseActive: async () => true }),
}));

const gauge = { 当前: 20, 上限: { _基础: 20, 额外: 0 } };
const person = (dex: number) => ({
  在场: true,
  等级: 1,
  生命层级: '第一层级',
  属性: { 力量: 1, 敏捷: dex, 体质: 1, 智力: 1, 精神: 1 },
  生命值: gauge,
  法力值: gauge,
  体力值: gauge,
});
const setup = { allies: [], enemies: ['对手'] };
let store: FloorStore;
let wrapper: VueWrapper;
let turn: TurnControls;

async function display() {
  const pinia = createPinia();
  setActivePinia(pinia);
  useUIStore().navigate('turn', '测试档');
  wrapper = mount(
    defineComponent({
      setup() {
        turn = useTurnControls(ref(null), () => {});
        return () => h('div');
      },
    }),
    { global: { plugins: [pinia] } },
  );
  await vi.waitFor(() => expect(turn.ready.value && !turn.busy.value).toBe(true));
}

beforeEach(async () => {
  fixture.db = '楼层战斗-' + crypto.randomUUID();
  fixture.confirm.mockReset().mockResolvedValue(true);
  fixture.create.mockReset().mockResolvedValue(fixture.host);
  fixture.client.mockReset().mockReturnValue({ model: '测试' });
  fixture.host.mockReset().mockImplementation(async ({ state, opening }) => {
    if (!opening) {
      state.units.旅人.hp = 7;
      Object.assign(state.meta, { phase: 'ended', outcome: 'draw', summary: '切磋结束' });
    }
    return { state, rolls: [], output: '交手' };
  });
  settings.floorCombatMode = 'card';
  store = new FloorStore();
  await store.start('测试档', {
    stat: { 主角: person(50), 关系列表: { 对手: person(1) } },
    creation: {
      name: '旅人',
      openingPrompt: '未发出的自建开场',
      persona: '',
      profile: { 玩家角色: { 身份: ['旅人'] }, 经验档位: '普通' },
      characters: [],
      disabledCharacters: [],
      extraEntries: [],
    },
    runtime: { endpointId: '战前连接' },
    text: '开局',
    input: '',
    raw: '',
    contentId: '演练',
    operations: [],
  });
  await display();
});
afterEach(async () => {
  wrapper?.unmount();
  store.close();
  vi.restoreAllMocks();
  await Dexie.delete(fixture.db);
});

it('默认原卡，战中换回原卡后仍能重进本场，确认只用本场连接发送战后剧情', async () => {
  const generate = vi
    .spyOn(TurnSession.prototype, 'generate')
    .mockResolvedValue({ status: 'cancelled' });
  turn.showBattle();
  expect(turn.battle.value.open).toBe(false);
  expect(turn.selection.value).toBe('战前连接');
  settings.floorCombatMode = 'independent';
  turn.selection.value = '本场连接';
  turn.showBattle();
  expect(turn.battle.value.roster[0].name).toBe('旅人');
  expect(turn.input.value).toBe('未发出的自建开场');
  turn.battle.value.start(setup);
  await vi.waitFor(() => expect(turn.battle.value.actor).toBe('旅人'));
  expect(fixture.confirm).toHaveBeenCalledTimes(1);
  expect(turn.input.value).toBe('');
  expect(turn.blocked.value).toBe(true);
  expect(fixture.create).toHaveBeenCalledWith(expect.objectContaining({ endpointId: '本场连接' }));
  settings.floorCombatMode = 'card';
  wrapper.unmount();
  await display();
  expect(turn.battleEnabled.value).toBe(true);
  expect(turn.selection.value).toBe('本场连接');
  expect(turn.input.value).toBe('');
  expect(fixture.host).toHaveBeenCalledTimes(1);
  turn.showBattle();
  turn.battle.value.act('格挡');
  await vi.waitFor(() => expect(turn.battle.value.phase).toBe('report'));
  expect(turn.battle.value.state?.units.旅人.hp).toBe(7);
  expect(turn.active.value?.data.stat).toMatchObject({ 主角: { 生命值: { 当前: 20 } } });
  wrapper.unmount();
  await display();
  turn.showBattle();
  expect(turn.input.value).toBe('');
  turn.battle.value.confirm();
  turn.battle.value.confirm();
  await vi.waitFor(() => expect(generate).toHaveBeenCalledTimes(1));
  expect(generate.mock.calls[0][0].input).toContain('依据战报');
  expect(fixture.client.mock.calls[0][1]).toBe('本场连接');
  expect(fixture.host).toHaveBeenCalledTimes(2);
  expect(turn.battle.value.phase).toBe('pending');
  expect(turn.battle.value.open).toBe(false);
  expect(turn.blocked.value).toBe(false);
  turn.showBattle();
  expect(turn.battle.value.open).toBe(true);
  await turn.checkout('0', true);
  expect(turn.battle.value.open).toBe(false);
  expect(turn.battleEnabled.value).toBe(false);
});

it('读档重开保留战前选择与连接，确认结算后只把下一步行动交给主叙事一次', async () => {
  const generate = vi
    .spyOn(TurnSession.prototype, 'generate')
    .mockResolvedValue({ status: 'cancelled' });
  settings.floorCombatMode = 'independent';
  const selected = { ...setup, environment: '桥头' };
  turn.selection.value = '战斗连接';
  turn.showBattle();
  turn.battle.value.start(selected);
  await vi.waitFor(() => expect(turn.battle.value.actor).toBe('旅人'));
  const first = turn.active.value!.id;
  wrapper.unmount();
  await display();
  expect(turn.battle.value.minimized).toBe(true);
  turn.showBattle();
  turn.battle.value.restart();
  await vi.waitFor(() => expect(turn.battle.value.phase).toBe('setup'));
  expect(turn.battle.value.open).toBe(true);
  expect(turn.battle.value.setup).toEqual(selected);
  expect(turn.selection.value).toBe('战斗连接');
  expect(turn.active.value?.id).toBe('0');
  expect(fixture.host).toHaveBeenCalledTimes(1);
  turn.battle.value.minimize();
  expect(turn.battle.value.minimized).toBe(true);
  turn.showBattle();
  turn.battle.value.start(selected);
  await vi.waitFor(() => expect(turn.battle.value.actor).toBe('旅人'));
  expect(turn.active.value?.id).not.toBe(first);
  expect(turn.view.value?.floors.some((f) => f.id === first)).toBe(true);
  turn.battle.value.act('收手');
  await vi.waitFor(() => expect(turn.battle.value.phase).toBe('report'));
  turn.battle.value.confirm('  把剑收入鞘中。  ');
  await vi.waitFor(() => expect(generate).toHaveBeenCalledTimes(1));
  expect(generate.mock.calls[0][0].input).toBe('把剑收入鞘中。');
  expect(fixture.host).toHaveBeenCalledTimes(3);
  expect(turn.battle.value.phase).toBe('pending');
  expect(turn.active.value?.data.stat).toMatchObject({ 主角: { 生命值: { 当前: 20 } } });
  turn.input.value = '留给剧情的新行动';
  turn.showBattle();
  const prior = turn.active.value?.id;
  fixture.confirm.mockClear().mockResolvedValue(false);
  for (const action of ['abandon', 'restart'] as const) {
    turn.battle.value[action]();
    await vi.waitFor(() => expect(fixture.confirm).toHaveBeenCalled());
    expect(turn.active.value?.id).toBe(prior);
    expect(turn.input.value).toBe('留给剧情的新行动');
    fixture.confirm.mockClear();
  }
});

it('开场已排队保存时停止，保留战前楼层和未发出的行动', async () => {
  settings.floorCombatMode = 'independent';
  turn.showBattle();
  const before = turn.view.value!.head;
  const commit = vi.spyOn(FloorStore.prototype, 'commit');
  await withSaveWriteLock('测试档', async () => {
    turn.battle.value.start(setup);
    await vi.waitFor(() => expect(commit).toHaveBeenCalledTimes(1));
    turn.battle.value.stop();
  });
  await vi.waitFor(() => expect(turn.busy.value).toBe(false));
  expect(turn.battle.value.error).toBe('');
  expect(turn.battle.value.phase).toBe('setup');
  expect(turn.input.value).toBe('未发出的自建开场');
  expect(turn.view.value?.head).toEqual(before);
  expect((await store.branch('测试档'))?.head).toEqual(before);
});

it('取消开场不替换未发送的行动，停止主持后丢弃迟到结果，放弃回到战前', async () => {
  settings.floorCombatMode = 'independent';
  turn.showBattle();
  fixture.confirm.mockResolvedValueOnce(false);
  turn.battle.value.start(setup);
  await vi.waitFor(() => expect(fixture.confirm).toHaveBeenCalledTimes(1));
  expect(turn.input.value).toBe('未发出的自建开场');
  expect(fixture.host).not.toHaveBeenCalled();
  turn.battle.value.start(setup);
  await vi.waitFor(() => expect(turn.battle.value.actor).toBe('旅人'));
  const before = turn.view.value?.head;
  let complete!: () => void;
  fixture.host.mockImplementationOnce(async ({ state }) => {
    await new Promise<void>((resolve) => {
      complete = resolve;
    });
    state.units.旅人.hp = 1;
    return { state, output: '迟到', rolls: [] };
  });
  turn.battle.value.act('进攻');
  await vi.waitFor(() => expect(complete).toBeDefined());
  turn.battle.value.stop();
  complete();
  await vi.waitFor(() => expect(turn.busy.value).toBe(false));
  expect(turn.view.value?.head).toEqual(before);
  expect(turn.battle.value.state?.units.旅人.hp).toBe(20);
  turn.battle.value.abandon();
  await vi.waitFor(() => expect(turn.active.value?.id).toBe('0'));
  expect(turn.currentBattle.value).toBeUndefined();
  expect(turn.input.value).toBe('未发出的自建开场');
});
