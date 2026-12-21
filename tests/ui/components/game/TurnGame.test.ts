// @vitest-environment jsdom
import { mount, type VueWrapper } from '@vue/test-utils';
import Dexie from 'dexie';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { FloorStore, type FloorDraft } from '@engine/turn/floor-store';
import type { ReplayRules } from '@engine/turn/replay';
import type { TurnSession } from '@engine/turn/session';
import TurnGame from '@ui/components/game/TurnGame.vue';
import { TURN_LIST } from '@ui/lib/turn-route';
import { useUIStore } from '@ui/stores/ui-store';

const mocks = vi.hoisted(() => ({
  dbName: '',
  loadDefault: vi.fn(async () => ({ name: '测试预设', mode: 'direct', warnings: [] })),
  fromPack: false,
  generate: vi.fn<TurnSession['generate']>(),
  client: vi.fn((_pool: unknown, endpointId: string) => ({ endpointId })),
}));

// 每例独占一个 fake-indexeddb 库，页面与模拟的另一标签页各持一个连接。
vi.mock('@engine/turn/floor-store', async (importActual) => {
  const actual = await importActual<typeof import('@engine/turn/floor-store')>();
  return {
    FloorStore: class extends actual.FloorStore {
      constructor() {
        super(mocks.dbName);
      }
    },
  };
});
vi.mock('@ui/lib/turn-rules', () => ({
  loadReferenceRules: async () =>
    ({
      get presetFromPack() {
        return mocks.fromPack;
      },
      contentId: 'test',
      plan: { version: 'test' },
      initial: {},
      opening: '抵达驿站<UpdateVariable><JSONPatch>[]</JSONPatch></UpdateVariable>',
      normalize: structuredClone,
      apply: (stat) => ({ stat, runtime: { endpointId: 'first' }, warnings: [] }),
    }) satisfies ReplayRules,
}));
vi.mock('@ui/stores/game-store', () => ({ useGameStore: () => ({ clearActive: vi.fn() }) }));
vi.mock('@ui/stores/settings-store', () => ({
  useSettingsStore: () => ({
    settings: {
      apiPool: [
        { id: 'first', model: '甲' },
        { id: 'second', model: '乙' },
      ],
    },
    initApiSecrets: async () => ({ status: 'ok' }),
  }),
}));
vi.mock('@ui/stores/api-source-store', () => ({
  useApiSourceStore: () => ({ initialize: async () => {} }),
}));
vi.mock('@ui/lib/turn-client', () => ({ createTurnClient: mocks.client }));
vi.mock('@ui/lib/turn-presets', () => ({
  loadNewGamePreset: mocks.loadDefault,
  resolveTurnPreset: vi.fn(),
}));
vi.mock('@engine/turn/session', () => ({
  TurnSession: class {
    generate = mocks.generate;
  },
}));

let store: FloorStore;
let page: VueWrapper;

beforeEach(() => {
  setActivePinia(createPinia());
  mocks.dbName = 'turn-game-test-' + crypto.randomUUID();
  mocks.fromPack = false;
  mocks.loadDefault.mockClear();
  mocks.generate.mockReset().mockResolvedValue({ status: 'cancelled' });
  mocks.client.mockClear();
  store = new FloorStore();
});

afterEach(async () => {
  page?.unmount();
  store.close();
  await Dexie.delete(mocks.dbName);
});

function display() {
  page = mount(TurnGame, {
    global: {
      stubs: {
        TurnActions: true,
        TurnPresetPanel: {
          props: ['saveId', 'turn'],
          template: `<button class="apply-default" @click="$emit('saved')">{{saveId || turn ? '应用到本档' : '应用为默认'}}</button>`,
        },
        TurnNarrative: { props: ['text'], template: '<span>{{ text }}</span>' },
        TurnInspector: true,
        AppModal: {
          props: { open: Boolean },
          template: `<div v-if="open"><button @click="$emit('update:open', false)">关闭</button><slot /></div>`,
        },
      },
    },
  });
}

const input = () => page.get<HTMLTextAreaElement>('textarea[aria-label="玩家行动"]');
const endpoint = () => page.get<HTMLSelectElement>('select[aria-label="对话连接"]').element.value;
function button(label: string) {
  const target = page.findAll('button').find((el) => el.text() === label);
  if (!target) throw new Error('未找到按钮 ' + label);
  return target;
}

async function start() {
  const ui = useUIStore();
  ui.navigate('turn');
  display();
  await vi.waitFor(() => expect(button('开始旅程').attributes('disabled')).toBeUndefined());
  await button('开始旅程').trigger('click');
  await vi.waitFor(() => expect(endpoint()).toBe('first'));
  expect(page.get('article').text()).toContain('抵达驿站');
  expect(ui.turnSaveId).toMatch(/^card-/);
  return ui.turnSaveId!;
}

async function leaveDraft(stage: 'settle' | 'generate' = 'settle') {
  const id = await start();
  page.unmount();
  const { head, floor } = (await store.branch(id))!;
  const draft: FloorDraft = {
    id: 'pending',
    expected: head,
    parent: floor.id,
    input: '向店主问路',
    raw: '待修正的回复',
    stage,
    runtime: { request: { sampling: { endpointId: 'second' } } },
  };
  await store.saveDraft(id, draft);
  return { id, draft, floor };
}

it('建档确认前不写开场，两种直出共用存档入口，缓存档进入设置仍保留模式', async () => {
  const ui = useUIStore();
  ui.navigate('turn');
  display();
  await vi.waitFor(() => expect(button('开始旅程').attributes('disabled')).toBeUndefined());
  expect(await store.list()).toHaveLength(0);
  expect(page.findAll('.mode-choices input').map((el) => el.attributes('value'))).toEqual([
    'direct',
    'direct_cached',
  ]);
  await page.get('input[value="direct_cached"]').setValue(true);
  await button('开始旅程').trigger('click');
  await vi.waitFor(() => expect(endpoint()).toBe('first'));
  expect((await store.branch(ui.turnSaveId!))?.floor.data.runtime.generationMode).toBe(
    'direct_cached',
  );
  await input().setValue('查看周围');
  await button('设置').trigger('click');
  expect(ui.turnComposer).toMatchObject({
    generationMode: 'direct_cached',
    input: '查看周围',
    pendingDraft: false,
    contentId: 'test',
  });
});

it('从原卡存档目录修复新档默认预设时不传当前档，不覆盖原档的行动', async () => {
  mocks.fromPack = true;
  const id = await start();
  await input().setValue('尚未发送的行动');
  await button('存档').trigger('click');
  await vi.waitFor(() => expect(button('新建存档').element.disabled).toBe(false));
  mocks.loadDefault.mockRejectedValueOnce(new Error('默认偏好损坏'));
  await button('新建存档').trigger('click');
  await vi.waitFor(() => expect(button('检查预设').element.disabled).toBe(false));
  await button('检查预设').trigger('click');
  expect(page.get('.apply-default').text()).toBe('应用为默认');
  await button('应用为默认').trigger('click');
  await vi.waitFor(() => expect(button('开始旅程').element.disabled).toBe(false));
  expect(mocks.loadDefault).toHaveBeenCalledTimes(3);
  expect(useUIStore().turnSaveId).toBe(id);
  expect(input().element.value).toBe('尚未发送的行动');
  expect(await store.list()).toHaveLength(1);
});

it('新建后从设置返回和从存档目录继续都沿用同一原卡档', async () => {
  const id = await start();
  const ui = useUIStore();
  await input().setValue('先记下这段未发送的行动');
  await button('设置').trigger('click');
  expect(ui.currentView).toBe('settings');
  expect(ui.consumeSettingsSectionRequest()).toBe('api');
  expect(ui.activeSaveId).toBeNull();
  page.unmount();
  ui.back();
  expect(ui.currentView).toBe('turn');
  display();
  await vi.waitFor(() => expect(endpoint()).toBe('first'));
  expect(ui.turnSaveId).toBe(id);
  expect(input().element.value).toBe('先记下这段未发送的行动');
  expect(ui.turnComposer).toBeUndefined();

  await button('首页').trigger('click');
  page.unmount();
  ui.navigate('turn', TURN_LIST);
  display();
  await vi.waitFor(() => expect(button('继续').element.disabled).toBe(false));
  await button('继续').trigger('click');
  await vi.waitFor(() => expect(page.get('article').text()).toContain('抵达驿站'));
  expect(input().element.value).toBe('');
  expect(ui.turnSaveId).toBe(id);
  expect(await store.list()).toHaveLength(1);
  expect(mocks.generate).not.toHaveBeenCalled();
});

it('不匹配的旧版本只允许查阅和导出，不创建新档或推进指针', async () => {
  const id = await start();
  page.unmount();
  const original = (await store.branch(id))!;
  await store.start('old', {
    ...original.floor.data,
    contentId: 'older-rules',
    text: '过去的旅程',
  });
  const oldHead = (await store.branch('old'))!.head;
  const ui = useUIStore();
  ui.navigate('home');
  ui.navigate('turn', TURN_LIST);
  display();
  await vi.waitFor(() => expect(button('只读查看').element.disabled).toBe(false));
  await button('只读查看').trigger('click');
  await vi.waitFor(() => expect(page.text()).toContain('只读模式'));
  await vi.waitFor(() => expect(page.get('.reader .transcript').text()).toContain('过去的旅程'));
  expect((await store.branch('old'))?.head).toEqual(oldHead);
  expect(await store.list()).toHaveLength(2);
  expect(mocks.generate).not.toHaveBeenCalled();
});

it('断流时必须补全才能手动校验，原片段不能直接提交', async () => {
  const { draft } = await leaveDraft('generate');
  display();
  await vi.waitFor(() => expect(endpoint()).toBe('second'));
  await button('手动补全').trigger('click');
  const raw = page.get<HTMLTextAreaElement>('textarea[aria-label="完整模型回复"]');
  expect(raw.element.readOnly).toBe(false);
  expect(button('校验补全并保存').element.disabled).toBe(true);
  await raw.setValue(draft.raw + '<UpdateVariable><JSONPatch>[]</JSONPatch></UpdateVariable>');
  expect(button('校验补全并保存').element.disabled).toBe(false);
  expect(mocks.generate).not.toHaveBeenCalled();
});

it('恢复草稿时优先回填原行动和原连接，重新生成携带该草稿', async () => {
  const { id, draft } = await leaveDraft();
  display();
  await vi.waitFor(() => expect(endpoint()).toBe('second'));
  expect(input().element.value).toBe(draft.input);
  expect(input().element.disabled).toBe(true);
  expect(button('发送').element.disabled).toBe(true);
  await button('重新生成').trigger('click');
  await vi.waitFor(() => expect(mocks.generate).toHaveBeenCalledTimes(1));
  expect(mocks.client).toHaveBeenCalledWith(expect.any(Array), 'second', true);
  expect(mocks.generate.mock.calls[0][0]).toMatchObject({
    saveId: id,
    input: draft.input,
    retry: draft,
  });
});

it('同一时刻快捷键和发送按钮只提交一次，取消后保留行动', async () => {
  const id = await start();
  mocks.generate.mockImplementationOnce(
    ({ signal }) =>
      new Promise((resolve) => {
        signal.addEventListener('abort', () => resolve({ status: 'cancelled' }), { once: true });
      }),
  );
  await input().setValue('出门');
  await Promise.all([
    input().trigger('keydown', { key: 'Enter', ctrlKey: true }),
    button('发送').trigger('click'),
  ]);
  await vi.waitFor(() => expect(mocks.generate).toHaveBeenCalledTimes(1));
  expect(input().element.disabled).toBe(true);
  await button('取消生成').trigger('click');
  await vi.waitFor(() => expect(page.text()).toContain('已取消'));
  expect(input().element.value).toBe('出门');
  expect((await store.branch(id))?.history).toHaveLength(1);
});

it('旧版本草稿不影响当前分支在设置往返时恢复未发的行动', async () => {
  const { id, draft, floor } = await leaveDraft();
  await store.commit(id, draft.expected, floor.id, 'other', { ...floor.data, text: '另一条路' });
  await store.checkout(id, (await store.branch(id))!.head, floor.id);
  display();
  await vi.waitFor(() => expect(endpoint()).toBe('first'));
  await input().setValue('新分支行动');
  await button('设置').trigger('click');
  expect(useUIStore().turnComposer?.pendingDraft).toBe(false);
  page.unmount();
  useUIStore().back();
  display();
  await vi.waitFor(() => expect(input().element.value).toBe('新分支行动'));
  expect(page.text()).toContain('其他版本的草稿');
});

it('另一页推进后又回到同一楼，旧版本草稿只可查看，丢弃后不回填旧行动', async () => {
  const { id, draft, floor } = await leaveDraft();
  await store.commit(id, draft.expected, floor.id, 'other', { ...floor.data, text: '另一条路' });
  await store.checkout(id, (await store.branch(id))!.head, floor.id);
  display();
  await vi.waitFor(() => expect(endpoint()).toBe('first'));
  expect(page.text()).toContain('其他版本的草稿');
  expect(page.text()).not.toContain('重新生成');
  expect(page.text()).not.toContain('检查并修正');
  expect(input().element.value).toBe('');
  await button('查看草稿').trigger('click');
  const raw = page.get<HTMLTextAreaElement>('textarea[aria-label="完整模型回复"]').element;
  expect(raw.readOnly).toBe(true);
  expect(raw.value).toBe(draft.raw);
  await button('关闭').trigger('click');
  await button('丢弃草稿').trigger('click');
  await button('确认丢弃').trigger('click');
  await vi.waitFor(() => expect(page.text()).not.toContain('其他版本的草稿'));
  expect(input().element.value).toBe('');
  expect(await store.readDraft(id)).toBeUndefined();
  expect(mocks.generate).not.toHaveBeenCalled();
});
