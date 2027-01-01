// @vitest-environment jsdom
import { nextTick } from 'vue';
import { mount, type VueWrapper } from '@vue/test-utils';
import Dexie from 'dexie';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { FloorStore, type FloorDraft } from '@engine/turn/floor-store';
import { giftInput } from '@engine/turn/gift';
import { useSceneImageStore } from '@ui/stores/scene-image-store';
import type { ReplayRules } from '@engine/turn/replay';
import type { TurnSession } from '@engine/turn/session';
import GamePage from '@ui/components/game/GamePage.vue';
import { installRuntimePack } from '@engine/content/pack-runtime';
import { TURN_LIST } from '@ui/lib/turn-route';
import { useUIStore } from '@ui/stores/ui-store';
import { useSettingsStore } from '@ui/stores/settings-store';
import { useThemeStore } from '@ui/stores/theme-store';
import * as playtestClient from '@ui/lib/playtest-client';

const mocks = vi.hoisted(() => ({
  dbName: '',
  confirm: vi.fn(async () => true),
  generate: vi.fn<TurnSession['generate']>(),
  local: vi.fn<TurnSession['local']>(),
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
      contentId: 'test',
      plan: { version: 'test' },
      initial: {},
      opening: '抵达驿站<UpdateVariable><JSONPatch>[]</JSONPatch></UpdateVariable>',
      normalize: structuredClone,
      apply: (stat) => ({ stat, runtime: { endpointId: 'first' }, warnings: [] }),
    }) satisfies ReplayRules,
}));
vi.mock('@ui/lib/confirm-dialog', () => ({ confirmDialog: mocks.confirm }));
vi.mock('openseadragon', () => ({ default: vi.fn() }));
vi.mock('@ui/stores/content-store', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@ui/stores/content-store')>()),
  useContentStore: () => ({ ensurePackLeaseActive: async () => true }),
}));
vi.mock('@ui/stores/settings-store', async () => {
  const { reactive } = await import('vue');
  const settings = reactive({
    readingMode: 'scroll',
    apiPool: [
      { id: 'first', model: '甲' },
      { id: 'second', model: '乙' },
    ],
  });
  return { useSettingsStore: () => ({ settings, initApiSecrets: async () => ({ status: 'ok' }) }) };
});
vi.mock('@ui/stores/api-source-store', () => ({
  useApiSourceStore: () => ({ initialize: async () => {} }),
}));
vi.mock('@ui/lib/turn-client', () => ({ createTurnClient: mocks.client }));
vi.mock('@ui/lib/turn-presets', () => ({
  resolveTurnPreset: vi.fn(),
}));
vi.mock('@engine/turn/session', () => ({
  TurnSession: class {
    generate = mocks.generate;
    local = mocks.local;
  },
}));

let store: FloorStore;
let page: VueWrapper;

beforeEach(() => {
  setActivePinia(createPinia());
  useSettingsStore().settings.readingMode = 'scroll';
  mocks.dbName = 'turn-game-test-' + crypto.randomUUID();
  mocks.confirm.mockReset().mockResolvedValue(true);
  mocks.generate.mockReset().mockResolvedValue({ status: 'cancelled' });
  mocks.local.mockReset();
  mocks.client.mockClear();
  store = new FloorStore();
});

afterEach(async () => {
  page?.unmount();
  installRuntimePack(undefined, false);
  store.close();
  await Dexie.delete(mocks.dbName);
});

function display(realModals = false) {
  page = mount(GamePage, {
    global: {
      stubs: {
        FxGameLayer: true,
        MiniPlayer: true,
        TurnActions: true,
        StatusHUD: true,
        ScenePanel: true,
        TurnPresetPanel: {
          props: ['saveId', 'turn'],
          template: `<button class="apply-default" @click="$emit('saved')">{{saveId || turn ? '应用到本档' : '应用为默认'}}</button>`,
        },
        TurnNarrative: { props: ['text'], template: '<span>{{ text }}</span>' },
        TurnInspector: true,
        AppModal: realModals
          ? false
          : {
              props: { open: Boolean },
              template: `<div v-if="open"><button @click="$emit('update:open', false)">关闭</button><slot /></div>`,
            },
      },
    },
  });
}

const input = () => page.get<HTMLTextAreaElement>('textarea[aria-label="玩家行动"]');
const endpoint = () => (page.find('.chat-flow').exists() ? useUIStore().turnEndpointId : undefined);
function button(label: string) {
  const target = page
    .findAll('button')
    .find((el) => el.text() === label || el.attributes('aria-label') === label);
  if (!target) throw new Error('未找到按钮 ' + label);
  return target;
}

async function menu(id: 'settings' | 'saves' | 'home') {
  await page.get('button.menu-btn').trigger('click');
  await page.get('button[data-menu="' + id + '"]').trigger('click');
}

async function start(generationMode = 'direct', choices: string[] = []) {
  const ui = useUIStore();
  const saveId = 'card-' + Date.now() + '-' + crypto.randomUUID();
  await store.start(saveId, {
    text: '抵达驿站',
    raw: '抵达驿站',
    input: '',
    contentId: 'test',
    operations: [],
    stat: {
      主角: { 生命值: { 当前: 12, 上限: 20 }, 背包: { 药水: { 类型: '消耗品', 数量: 3 } } },
      关系列表: { 旅人: { 在场: true } },
    },
    runtime: { kind: 'opening', endpointId: 'first', generationMode, choices },
  });
  ui.navigate('turn', saveId);
  display();
  await vi.waitFor(() => expect(endpoint()).toBe('first'));
  expect(page.get('[data-floor="0"]').text()).toContain('抵达驿站');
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

it('同一存档从顶栏往返视觉小说，保留输入、连接和指针，Esc 先收起行动栏', async () => {
  const id = await start('direct_cached');
  const head = (await store.branch(id))!.head;
  await input().setValue('我先去柜台。');
  const original = input().element;
  await button('切换到视觉小说').trigger('click');
  expect(page.get('.novel-lines').text()).toBe('抵达驿站');
  expect(page.find('.top-bar').exists()).toBe(false);
  await button('继续写').trigger('click');
  await input().setValue('换个问题。');
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
  await nextTick();
  expect(page.get('.novel-reader').classes()).not.toContain('is-writing');
  expect(page.find('[data-menu]').exists()).toBe(false);
  await button('切回原版').trigger('click');
  expect(page.find('.novel-reader').exists()).toBe(false);
  expect(input().element).toBe(original);
  expect(input().element.value).toBe('换个问题。');
  expect(endpoint()).toBe('first');
  expect((await store.branch(id))!.head).toEqual(head);
  expect(mocks.generate).not.toHaveBeenCalled();
});

it('小说末尾打开原有行动选项，直接发送只请求一次且不会被延迟聚焦遮住画面', async () => {
  await start('direct', ['向旅人问路']);
  mocks.generate.mockImplementationOnce(
    ({ signal }) =>
      new Promise((resolve) => {
        signal.addEventListener('abort', () => resolve({ status: 'cancelled' }), { once: true });
      }),
  );
  await button('切换到视觉小说').trigger('click');
  await page.get('.novel-next').trigger('click');
  await nextTick();
  await page.get('select[aria-label="选择行动后的操作"]').setValue('direct');
  await page.get('.options-popup section button').trigger('click');
  await vi.waitFor(() => expect(mocks.generate).toHaveBeenCalledOnce());
  expect(mocks.generate.mock.calls[0][0].input).toBe('向旅人问路');
  expect(page.get('.novel-reader').classes()).not.toContain('is-writing');
  await page.get('.novel-write').trigger('click');
  await vi.waitFor(() => expect(input().element.disabled).toBe(false));
  expect(input().element.value).toBe('向旅人问路');
  localStorage.removeItem('turn-choice-settings-v1');
});

it('缓存直出档沿用游戏页，进入设置仍保留模式', async () => {
  const ui = useUIStore();
  await start('direct_cached');
  expect(page.find('.game-page-layout .top-bar').exists()).toBe(true);
  expect(page.find('.game-body .side-toolbar [data-tool="preset"]').exists()).toBe(true);
  expect(page.find('.game-body .chat-flow .input-bar').exists()).toBe(true);
  expect(page.find('.turn-page').exists()).toBe(false);
  expect((await store.branch(ui.turnSaveId!))?.floor.data.runtime.generationMode).toBe(
    'direct_cached',
  );
  await input().setValue('查看周围');
  await menu('settings');
  expect(ui.turnComposer).toMatchObject({
    generationMode: 'direct_cached',
    input: '查看周围',
    pendingDraft: false,
    contentId: 'test',
  });
});

it.each(['', 'second'])(
  '进入设置再返回时保留设置中选中的连接「%s」，包括跟随默认',
  async (selected) => {
    await start();
    const ui = useUIStore();
    expect(page.find('select[aria-label="对话连接"]').exists()).toBe(false);
    await input().setValue('检查选择的模型');
    await menu('settings');
    ui.turnEndpointId = selected;
    page.unmount();
    ui.back();
    display();
    await vi.waitFor(() => expect(input().element.value).toBe('检查选择的模型'));
    expect(endpoint()).toBe(selected);
    expect(ui.turnEndpointId).toBe(selected);
    await button('发送').trigger('click');
    await vi.waitFor(() => expect(mocks.client).toHaveBeenCalled());
    expect(mocks.client.mock.calls[0][1]).toBe(selected);
  },
);

it('创角时暂存原档未发行动，取消后回到原档', async () => {
  const id = await start();
  const ui = useUIStore();
  await input().setValue('尚未发送的行动');
  await menu('saves');
  await vi.waitFor(() => expect(button('新建存档').element.disabled).toBe(false));
  mocks.confirm.mockResolvedValueOnce(false);
  await button('新建存档').trigger('click');
  expect(ui.currentView).toBe('turn');
  await button('新建存档').trigger('click');
  await vi.waitFor(() => expect(ui.currentView).toBe('create'));
  expect(ui.turnComposer?.input).toBe('尚未发送的行动');
  page.unmount();
  ui.back();
  display();
  await vi.waitFor(() => expect(input().element.value).toBe('尚未发送的行动'));
  expect(ui.turnSaveId).toBe(id);
  expect(await store.list()).toHaveLength(1);
  expect(mocks.generate).not.toHaveBeenCalled();
});

it.each([false, true])(
  '创建后按本次确认发送开场，重新读档只回填（自动发送 %s）',
  async (autoOpen) => {
    const ui = useUIStore();
    const id = 'card-new';
    await store.start(id, {
      text: '测试角色 · Lv.2',
      input: '',
      raw: '',
      stat: {},
      operations: [],
      contentId: 'test',
      creation: {
        name: '测试角色',
        persona: '人物',
        openingPrompt: '从雨夜开始',
        characters: [],
        disabledCharacters: [],
        extraEntries: [],
      },
      runtime: { kind: 'opening', endpointId: 'second', generationMode: 'direct' },
    });
    ui.navigate('turn', id);
    if (autoOpen) ui.turnOpeningId = id;
    display();
    await vi.waitFor(() => expect(input().element.value).toBe('从雨夜开始'));
    expect(page.get('[data-floor="0"]').text()).toContain('测试角色');
    expect(endpoint()).toBe('second');
    if (autoOpen) {
      await vi.waitFor(() => expect(mocks.generate).toHaveBeenCalledOnce());
      expect(mocks.generate.mock.calls[0][0]).toMatchObject({
        mode: 'next',
        input: '从雨夜开始',
        saveId: id,
        client: { endpointId: 'second' },
      });
    }
    expect(ui.turnOpeningId).toBeUndefined();
    page.unmount();
    display();
    await vi.waitFor(() => expect(input().element.value).toBe('从雨夜开始'));
    expect(mocks.generate).toHaveBeenCalledTimes(autoOpen ? 1 : 0);
    expect((await store.read(id))?.floors).toHaveLength(1);
    page.unmount();
    const local = {
      text: '整理装备',
      input: '',
      raw: '',
      stat: {},
      operations: [],
      contentId: 'test',
      runtime: { kind: 'local', generationMode: 'direct' },
    };
    await store.commit(id, { headId: '0', revision: 0 }, '0', '准备', local);
    display();
    await vi.waitFor(() => expect(input().element.value).toBe('从雨夜开始'));
    page.unmount();
    await store.commit(id, { headId: '准备', revision: 1 }, '准备', '第一幕', {
      ...local,
      runtime: { kind: 'story', generationMode: 'direct' },
      text: '雨停',
      raw: '雨停',
    });
    display();
    await vi.waitFor(() => expect(input().element.value).toBe(''));
    expect(mocks.generate).toHaveBeenCalledTimes(autoOpen ? 1 : 0);
  },
);

it('新建后从设置返回和从存档目录继续都沿用同一原卡档', async () => {
  const id = await start();
  const ui = useUIStore();
  await input().setValue('先记下这段未发送的行动');
  await menu('settings');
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

  mocks.confirm.mockResolvedValueOnce(false);
  await menu('home');
  await vi.waitFor(() => expect(mocks.confirm).toHaveBeenCalledOnce());
  expect(ui.currentView).toBe('turn');
  expect(input().element.value).toBe('先记下这段未发送的行动');
  await menu('home');
  await vi.waitFor(() => expect(ui.currentView).toBe('home'));
  page.unmount();
  ui.navigate('turn', TURN_LIST);
  display();
  await vi.waitFor(() => expect(button('继续').element.disabled).toBe(false));
  await button('继续').trigger('click');
  await vi.waitFor(() => expect(page.get('[data-floor="0"]').text()).toContain('抵达驿站'));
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
  await vi.waitFor(() => expect(page.findAll('.save-select').length).toBe(2));
  await page
    .findAll('.save-select')
    .find((el) => el.text().includes('过去的旅程'))!
    .trigger('click');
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

it('草稿期间从设置切换连接，重新生成保留原行动并使用新连接', async () => {
  const { draft } = await leaveDraft();
  display();
  await vi.waitFor(() => expect(endpoint()).toBe('second'));
  await menu('settings');
  const ui = useUIStore();
  ui.turnEndpointId = 'first';
  page.unmount();
  ui.back();
  display();
  await vi.waitFor(() => expect(endpoint()).toBe('first'));
  await button('重新生成').trigger('click');
  await vi.waitFor(() => expect(mocks.generate).toHaveBeenCalledOnce());
  expect(mocks.generate.mock.calls[0][0]).toMatchObject({
    client: { endpointId: 'first' },
    input: draft.input,
    retry: draft,
  });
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
  expect(mocks.client).toHaveBeenCalledWith(expect.any(Array), 'second', false);
  expect(mocks.generate.mock.calls[0][0]).toMatchObject({
    saveId: id,
    input: draft.input,
    retry: draft,
  });
});

async function pickChoice(mode: 'fill' | 'append' | 'direct', index = 0) {
  await page.get('[title="可选行动"]').trigger('click');
  await page.get('select[aria-label="选择行动后的操作"]').setValue(mode);
  await page.findAll('.options-popup section button')[index].trigger('click');
  await nextTick();
}

it('默认替换先确认，取消保留手写文字，追加不确认，直接发送只提交一次', async () => {
  await start('direct', ['查看柜台', '向旅人问路']);
  await input().setValue('我先看了看四周。');
  mocks.confirm.mockResolvedValueOnce(false);
  await pickChoice('fill');
  expect(input().element.value).toBe('我先看了看四周。');
  expect(mocks.confirm).toHaveBeenCalledOnce();
  await pickChoice('append');
  expect(input().element.value).toBe('我先看了看四周。\n查看柜台');
  expect(mocks.confirm).toHaveBeenCalledOnce();
  await pickChoice('fill', 1);
  expect(input().element.value).toBe('向旅人问路');
  await input().setValue('补充细节');
  mocks.confirm.mockResolvedValueOnce(false);
  await pickChoice('direct');
  expect(input().element.value).toBe('补充细节');
  expect(mocks.generate).not.toHaveBeenCalled();
  await pickChoice('direct', 1);
  await vi.waitFor(() => expect(mocks.generate).toHaveBeenCalledOnce());
  expect(mocks.generate.mock.calls[0][0].input).toBe('向旅人问路');
  localStorage.removeItem('turn-choice-settings-v1');
});

it('重新打开选项时保留手写前缀，取消替换不更改上一次选择', async () => {
  await start('direct', ['查看柜台', '向旅人问路']);
  await pickChoice('fill');
  expect(mocks.confirm).not.toHaveBeenCalled();
  await input().setValue('先停下\n查看柜台');
  mocks.confirm.mockResolvedValueOnce(false);
  await pickChoice('fill', 1);
  expect(input().element.value).toBe('先停下\n查看柜台');
  await pickChoice('fill', 1);
  expect(input().element.value).toBe('先停下\n向旅人问路');
  expect(mocks.generate).not.toHaveBeenCalled();
});

it('确认期间输入变化时不覆盖后写的文字', async () => {
  await start('direct', ['查看柜台']);
  await input().setValue('停下');
  let resolve!: (ok: boolean) => void;
  mocks.confirm.mockImplementationOnce(
    () =>
      new Promise<boolean>((done) => {
        resolve = done;
      }),
  );
  await pickChoice('fill');
  await input().setValue('我改变了主意');
  resolve(true);
  await nextTick();
  expect(input().element.value).toBe('我改变了主意');
  expect(mocks.generate).not.toHaveBeenCalled();
});

it('取消替换保留待赠礼，背包使用只追加行动，手动发送前存档不变', async () => {
  const id = await start('direct', ['查看柜台']);
  const before = (await store.branch(id))!;
  await button('背包').trigger('click');
  await page.get('.item-row').trigger('click');
  await button('赠礼').trigger('click');
  await page.get('.item-panel select').setValue('旅人');
  await page.get('.item-panel input').setValue('2');
  await button('写入行动').trigger('click');
  await vi.waitFor(() => expect(input().element.value).toContain('「药水」× 2'));
  const original = input().element.value;
  mocks.confirm.mockResolvedValueOnce(false);
  await pickChoice('fill');
  expect(input().element.value).toBe(original);
  expect(page.text()).toContain('赠礼 · 药水');
  await button('背包').trigger('click');
  await page.get('.item-row').trigger('click');
  expect(page.text()).not.toContain('使用一件');
  await button('使用 · 写入行动').trigger('click');
  await vi.waitFor(() => expect(input().element.value).toBe(original + '\n我使用「药水」。'));
  expect(mocks.local).not.toHaveBeenCalled();
  expect(mocks.generate).not.toHaveBeenCalled();
  const after = (await store.branch(id))!;
  expect(after.head).toEqual(before.head);
  expect(after.floor.data.stat).toEqual(before.floor.data.stat);
  await input().setValue('改为问好');
  expect(page.text()).not.toContain('赠礼 · 药水');
  await button('发送').trigger('click');
  await vi.waitFor(() => expect(mocks.generate).toHaveBeenCalledOnce());
  const [request] = mocks.generate.mock.calls[0];
  expect(request.input).toBe('改为问好');
  expect(request.gift).toBeUndefined();
});

it.each([true, false])(
  '游戏页按请求的 beat 条目自动决定是否逐节演出（开启 %s）',
  async (enabled) => {
    await start();
    mocks.client.mockImplementationOnce((_pool, endpointId) => ({
      endpointId,
      preset: { snapshot: { enabled: enabled ? ['beat'] : [] } },
    }));
    mocks.generate.mockImplementationOnce(
      ({ signal, onText }) =>
        new Promise((resolve) => {
          onText?.('<gametxt>门外响起敲门声。<beat/>旅人推门进来。<beat/>他放下行囊。');
          signal.addEventListener('abort', () => resolve({ status: 'cancelled' }), { once: true });
        }),
    );
    await input().setValue('走到门边');
    await button('发送').trigger('click');
    await vi.waitFor(() => expect(page.text()).toContain('门外响起敲门声。'));
    expect(page.find('.staged-narrative').exists()).toBe(enabled);
    if (enabled) {
      expect(page.text()).not.toContain('旅人推门进来。');
      await page.get('.chat-messages').trigger('click');
    }
    expect(page.text()).toContain('旅人推门进来。');
    await button('取消生成').trigger('click');
    await vi.waitFor(() => expect(page.text()).toContain('已取消'));
  },
);

it('生成过程中两种阅读模式共用本档 beat 进度，取消后返回原楼和未发行动', async () => {
  const id = await start('direct_cached');
  mocks.client.mockImplementationOnce((_pool, endpointId) => ({
    endpointId,
    preset: { snapshot: { enabled: ['beat'] } },
  }));
  mocks.generate.mockImplementationOnce(
    ({ signal, onText }) =>
      new Promise((resolve) => {
        onText?.('<gametxt>轻叩两声。<beat/>门开了。<beat/>尚在生成。');
        signal.addEventListener('abort', () => resolve({ status: 'cancelled' }), { once: true });
      }),
  );
  await input().setValue('敲门');
  await button('发送').trigger('click');
  await vi.waitFor(() => expect(page.text()).toContain('轻叩两声。'));
  await button('切换到视觉小说').trigger('click');
  expect(page.get('.novel-lines').text()).toBe('轻叩两声。');
  await page.get('.novel-reader').trigger('click');
  expect(page.get('.novel-lines').text()).toBe('门开了。');
  await button('切回原版').trigger('click');
  expect(page.get('.staged-narrative').attributes('data-stage-revealed')).toBe('2');
  expect(page.text()).not.toContain('尚在生成');
  await button('切换到视觉小说').trigger('click');
  expect(page.get('.novel-lines').text()).toBe('门开了。');
  await button('取消生成').trigger('click');
  await vi.waitFor(() => expect(page.text()).toContain('已取消'));
  expect(page.get('.novel-lines').text()).toBe('抵达驿站');
  expect(input().element.value).toBe('敲门');
  expect(mocks.generate).toHaveBeenCalledOnce();
  expect((await store.branch(id))?.history).toHaveLength(1);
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
  await menu('settings');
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

it('游玩中从存档管理新建进入原创建页，不再叠加第二个简易建档弹窗', async () => {
  const id = await start();
  page.unmount();
  display(true);
  await vi.waitFor(() => expect(endpoint()).toBe('first'));
  await page.get('.menu-btn').trigger('click');
  document.querySelector<HTMLButtonElement>('button[data-menu="saves"]')!.click();
  const findStart = () =>
    Array.from(document.querySelectorAll<HTMLButtonElement>('.save-panel-header button')).find(
      (b) => b.textContent?.trim() === '新建存档',
    );
  await vi.waitFor(() => expect(findStart()?.disabled).toBe(false));
  findStart()!.click();
  await vi.waitFor(() => expect(useUIStore().currentView).toBe('create'));
  expect(document.querySelectorAll('[role=dialog]')).toHaveLength(1);
  expect(document.querySelector('.mode-choices')).toBeNull();
  expect(useUIStore().turnSaveId).toBe(id);
  expect(await store.list()).toHaveLength(1);
});

async function startStory() {
  const id = await start();
  page.unmount();
  const { head, floor } = (await store.branch(id))!;
  await store.commit(id, head, floor.id, 'story-1', {
    ...floor.data,
    raw: '原始回复',
    input: '推门',
    text: '廊下听雨',
    runtime: { ...floor.data.runtime, kind: 'story' },
  });
  display();
  await vi.waitFor(() => expect(page.get('[data-floor="1"]').text()).toContain('廊下听雨'));
  return id;
}

it('内容包重新解锁时，原地读取同一楼保留未发行动和选择的连接', async () => {
  const id = await start();
  await input().setValue('等到雨停再出门');
  installRuntimePack(undefined, true);
  await vi.waitFor(() => expect(page.find('.chat-flow').exists()).toBe(false));
  installRuntimePack(undefined, false);
  await button('重新读取').trigger('click');
  await vi.waitFor(() => expect(input().element.value).toBe('等到雨停再出门'));
  expect(endpoint()).toBe('first');
  expect((await store.branch(id))?.head.revision).toBe(0);
  expect(mocks.generate).not.toHaveBeenCalled();
});

it('修正中内容包锁定，保留手写修改供复制，锁定期间不能提交', async () => {
  const id = await startStory();
  expect(page.get('.current-actions').text()).not.toMatch(
    /同条件重抽|重新组装|修正回复|润色|编辑回复/,
  );
  await page.get('[data-floor="1"]').trigger('contextmenu');
  document.querySelector<HTMLElement>('.ctx-menu .fa-pen')!.click();
  await vi.waitFor(() => expect(page.find('textarea[aria-label="完整回复"]').exists()).toBe(true));
  const field = () => page.get<HTMLTextAreaElement>('textarea[aria-label="完整回复"]');
  await field().setValue('尚未保存的手写修改');
  expect(button('保存回复').element.disabled).toBe(false);
  installRuntimePack(undefined, true);
  await vi.waitFor(() => expect(button('保存回复').element.disabled).toBe(true));
  expect(field().element.value).toBe('尚未保存的手写修改');
  expect(page.find('.chat-flow').exists()).toBe(false);
  expect((await store.branch(id))?.floor.data.raw).toBe('原始回复');
  expect(mocks.generate).not.toHaveBeenCalled();
});

it('重新生成先切回父楼，再以原行动发出新请求，取消后仍可恢复旧回复', async () => {
  const id = await startStory();
  page.unmount();
  const viewBefore = (await store.branch(id))!;
  await store.saveDraft(id, {
    id: 'stale',
    expected: viewBefore.head,
    parent: viewBefore.floor.id,
    input: '过期行动',
    raw: '',
    stage: 'generate',
  });
  await store.checkout(id, viewBefore.head, viewBefore.floor.id);
  display();
  await vi.waitFor(() => expect(page.text()).toContain('其他版本的草稿'));
  expect(button('重新更新变量').element.disabled).toBe(false);
  await button('重新生成').trigger('click');
  await vi.waitFor(() => expect(mocks.generate).toHaveBeenCalledOnce());
  expect(mocks.generate.mock.calls[0][0]).toMatchObject({
    saveId: id,
    expected: { headId: '0', revision: 3 },
    input: '推门',
    mode: 'next',
  });
  const view = (await store.branch(id))!;
  expect(view.head.headId).toBe('0');
  expect(view.floors.some((f) => f.id === 'story-1')).toBe(true);
  expect(input().element.value).toBe('推门');
});

it('回退和分支切换更新同一聊天区，保留兄弟楼层，不调用生成', async () => {
  const id = await startStory();
  expect(page.findAll('.current-actions')).toHaveLength(1);
  await button('回退').trigger('click');
  await vi.waitFor(() => expect(page.find('[data-floor="1"]').exists()).toBe(false));
  expect((await store.branch(id))?.head.headId).toBe('0');
  expect(input().element.value).toBe('推门');
  await page.get('[data-tool="branches"]').trigger('click');
  await page.get('input[aria-label="搜索存档正文"]').setValue('听雨');
  expect(page.findAll('button.branch')).toHaveLength(1);
  await page.get('button.branch').trigger('click');
  await vi.waitFor(() => expect(page.get('[data-floor="1"]').text()).toContain('廊下听雨'));
  expect((await store.branch(id))?.head.headId).toBe('story-1');
  expect(mocks.generate).not.toHaveBeenCalled();
});

it('「动态」随读档、回退和分支选择读取当前楼的场景，切回原主题时清除覆盖', async ({
  onTestFinished,
}) => {
  const theme = useThemeStore();
  const previous = theme.current;
  const root = document.documentElement;
  const previousAttr = root.getAttribute('data-theme');
  const saved = localStorage.getItem('fated-poem-theme');
  onTestFinished(() => {
    theme.apply(previous);
    if (previousAttr === null) root.removeAttribute('data-theme');
    else root.setAttribute('data-theme', previousAttr);
    if (saved === null) localStorage.removeItem('fated-poem-theme');
    else localStorage.setItem('fated-poem-theme', saved);
  });

  const id = 'card-wanxiang';
  const snapshot = (
    text: string,
    location: string,
    clock: string,
    weather: string,
    input = '',
  ) => ({
    text,
    raw: input
      ? `<recorder_body><tp>${clock} @ ${location} | ${weather}</tp><gametxt>${text}</gametxt></recorder_body>`
      : text,
    input,
    contentId: 'test',
    operations: [],
    stat: {
      世界: {
        地点: location,
        时间: `测试纪元488年-03月-05日-星期一-${clock}`,
        ...(!input && { 天气: weather }),
      },
    },
    runtime: {
      kind: input ? 'story' : 'opening',
      endpointId: 'first',
      generationMode: 'direct',
      ...(input && { report: { location: `${clock} @ ${location} | ${weather}` } }),
    },
  });
  await store.start(id, snapshot('选择岔路', '青松森林', '12:00', '小雨'));
  await store.commit(
    id,
    (await store.branch(id))!.head,
    '0',
    'east',
    snapshot('到达东门', '黄金沙漠', '14:00', '晴', '向东走'),
  );
  await store.commit(
    id,
    (await store.branch(id))!.head,
    '0',
    'west',
    snapshot('到达西门', '黄金沙漠', '23:30', '小雪', '向西走'),
  );

  theme.apply('wanxiang');
  useUIStore().navigate('turn', id);
  display();
  const layout = () => page.get<HTMLElement>('.game-page-layout').element;
  const expectScene = (land: string, paper: string, weather: string, hand: string) =>
    vi.waitFor(() => {
      expect(layout().dataset).toMatchObject({
        wanxiangLand: land,
        wanxiangPaper: paper,
        wanxiangWeather: weather,
      });
      expect(layout().style.getPropertyValue('--wx-side')).not.toBe('');
      expect(layout().style.getPropertyValue('--wx-hand')).toBe(hand);
    });
  await expectScene('desert', 'dark', 'snow', '352.5deg');
  await button('回退').trigger('click');
  await expectScene('forest', 'light', 'rain', '180deg');
  await page.get('[data-tool="branches"]').trigger('click');
  await page.get('input[aria-label="搜索存档正文"]').setValue('东门');
  await page.get('button.branch').trigger('click');
  await expectScene('desert', 'light', 'clear', '210deg');
  expect((await store.branch(id))?.head.headId).toBe('east');
  expect(mocks.generate).not.toHaveBeenCalled();

  theme.apply(previous);
  await nextTick();
  expect(
    layout()
      .getAttributeNames()
      .filter((name) => name.startsWith('data-wanxiang-')),
  ).toEqual([]);
  expect(layout().style.cssText).not.toContain('--wx-');
});

it('楼层引擎生成、回退与重新生成分别准确上报实机测试埋点且不重复计入回退', async () => {
  const turnSpy = vi.spyOn(playtestClient, 'recordFloorTurnEnd').mockResolvedValue();
  const actionSpy = vi.spyOn(playtestClient, 'recordPlayerAction').mockImplementation(() => {});
  try {
    const id = await start();
    mocks.client.mockReturnValue({
      endpointId: 'first',
      provider: 'openai-chat',
      model: 'gpt-4o',
    } as never);
    mocks.generate.mockImplementationOnce(async ({ saveId, expected, input: userAction }) => {
      await store.commit(saveId, expected, expected.headId, 'story-pt-1', {
        text: '夜雨初歇',
        raw: '夜雨初歇',
        input: userAction,
        contentId: 'test',
        operations: [],
        stat: { 主角: { 生命值: { 当前: 12, 上限: 20 } } },
        runtime: {
          kind: 'story',
          endpointId: 'first',
          generationMode: 'direct',
          metrics: { mainRequests: 1, durationMs: 950, usage: { totalTokens: 888 } },
        },
      });
      return { status: 'saved', id: 'story-pt-1' };
    });

    await input().setValue('推开客栈木门');
    await button('发送').trigger('click');
    await vi.waitFor(() => expect(turnSpy).toHaveBeenCalledTimes(1));
    expect(turnSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({
        turn: 1,
        status: 'completed',
        protocol: 'openai-chat',
        model: 'gpt-4o',
        metrics: expect.objectContaining({
          durationMs: 950,
          usage: { totalTokens: 888 },
        }),
      }),
      id,
    );

    // 点「重新生成」只记 regenerate + 一次新 turn_end，不误记 rollback 或 restore_snapshot
    actionSpy.mockClear();
    turnSpy.mockClear();
    mocks.generate.mockImplementationOnce(async ({ saveId, expected, input: userAction }) => {
      await store.commit(saveId, expected, expected.headId, 'story-pt-2', {
        text: '灯火摇曳',
        raw: '灯火摇曳',
        input: userAction,
        contentId: 'test',
        operations: [],
        stat: { 主角: { 生命值: { 当前: 12, 上限: 20 } } },
        runtime: {
          kind: 'story',
          endpointId: 'first',
          generationMode: 'direct',
          metrics: { mainRequests: 1, durationMs: 820, usage: { totalTokens: 777 } },
        },
      });
      return { status: 'saved', id: 'story-pt-2' };
    });
    await button('重新生成').trigger('click');
    await vi.waitFor(() => expect(turnSpy).toHaveBeenCalledTimes(1));
    expect(actionSpy.mock.calls.map(([a]) => a)).toEqual(['regenerate']);

    // 点「回退」只记 rollback，不重复记 restore_snapshot
    actionSpy.mockClear();
    await button('回退').trigger('click');
    await vi.waitFor(() => expect((actionSpy.mock.calls.length ?? 0) > 0).toBe(true));
    expect(actionSpy).toHaveBeenCalledTimes(1);
    expect(actionSpy).toHaveBeenCalledWith('rollback', id);
  } finally {
    turnSpy.mockRestore();
    actionSpy.mockRestore();
  }
});

it.each([false, true])(
  '首轮右键回退只填回实际行动，不拼接默认开场，保留赠礼选择（赠礼 %s）',
  async (withGift) => {
    const id = 'card-action';
    const gift = { item: '药水', recipient: '旅人', quantity: 1 };
    const action = withGift ? giftInput(gift)! : '从被修改的开场开始';
    const base = {
      text: '测试角色',
      raw: '',
      input: '',
      contentId: 'test',
      stat: {},
      operations: [],
      runtime: { kind: 'opening', endpointId: 'first' },
    };
    await store.start(id, {
      ...base,
      creation: {
        name: '测试角色',
        persona: '人物',
        openingPrompt: '默认开场',
        characters: [],
        disabledCharacters: [],
        extraEntries: [],
      },
    });
    await store.commit(id, (await store.branch(id))!.head, '0', 'story', {
      ...base,
      input: action,
      raw: '雨停了',
      text: '雨停了',
      runtime: { ...base.runtime, kind: 'story', ...(withGift ? { gift } : {}) },
    });
    useUIStore().navigate('turn', id);
    display();
    await vi.waitFor(() => expect(page.get('[data-floor="1"]').text()).toContain('雨停了'));
    await page.get('.bubble-row-player').trigger('contextmenu');
    document.querySelector<HTMLElement>('.ctx-menu .fa-rotate-left')!.click();
    await vi.waitFor(() => expect(input().element.value).toBe(action));
    expect(page.text().includes('赠礼 · 药水')).toBe(withGift);
    expect((await store.branch(id))?.head.headId).toBe('0');
    expect(mocks.generate).not.toHaveBeenCalled();
  },
);

it('工具页的图鉴跳转先显示故事再定位当前分支的楼层，不切档或生成', async () => {
  const id = await startStory();
  const images = useSceneImageStore();
  await images.load(id);
  images.records.push({
    id: 'picture',
    saveId: id,
    messageId: 'story-1',
    anchorKind: 'marker',
    occurrence: 0,
    take: 0,
    turn: 1,
    status: 'done',
    source: 'auto',
    title: '檐下夜雨',
    description: '',
    intent: '雨',
    scenePrompt: 'rain',
    sceneNegative: '',
    characters: [],
    rating: 'general',
    positive: '',
    negative: '',
    model: '测试',
    params: {},
    createdAt: 1,
  });
  await button('工具').trigger('click');
  expect(page.get('.game-body').attributes('data-pane')).toBe('tools');
  await page.get('[data-tool="gallery"]').trigger('click');
  await vi.waitFor(() => expect(page.find('.cg-cell').exists()).toBe(true));
  await page.get('.cg-cell').trigger('click');
  await button('跳回那条消息').trigger('click');
  await vi.waitFor(() => expect(page.get('.game-body').attributes('data-pane')).toBe('chat'));
  expect(page.find('.cg-gallery').exists()).toBe(false);
  expect((await store.branch(id))?.head.headId).toBe('story-1');
  expect(mocks.generate).not.toHaveBeenCalled();
});

it('楼层引擎生成、回退与重新生成分别准确上报实机测试埋点且不重复计入回退', async () => {
  const turnSpy = vi.spyOn(playtestClient, 'recordFloorTurnEnd').mockResolvedValue();
  const actionSpy = vi.spyOn(playtestClient, 'recordPlayerAction').mockImplementation(() => {});
  try {
    const id = await start();
    mocks.client.mockReturnValue({
      endpointId: 'first',
      provider: 'openai-chat',
      model: 'gpt-4o',
    } as never);
    mocks.generate.mockImplementationOnce(async ({ saveId, expected, input: userAction }) => {
      await store.commit(saveId, expected, expected.headId, 'story-pt-1', {
        text: '夜雨初歇',
        raw: '夜雨初歇',
        input: userAction,
        contentId: 'test',
        operations: [],
        stat: { 主角: { 生命值: { 当前: 12, 上限: 20 } } },
        runtime: {
          kind: 'story',
          endpointId: 'first',
          generationMode: 'direct',
          metrics: { mainRequests: 1, durationMs: 950, usage: { totalTokens: 888 } },
        },
      });
      return { status: 'saved', id: 'story-pt-1' };
    });

    await input().setValue('推开客栈木门');
    await button('发送').trigger('click');
    await vi.waitFor(() => expect(turnSpy).toHaveBeenCalledTimes(1));
    expect(turnSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({
        turn: 1,
        status: 'completed',
        protocol: 'openai-chat',
        model: 'gpt-4o',
        metrics: expect.objectContaining({
          durationMs: 950,
          usage: { totalTokens: 888 },
        }),
      }),
      id,
    );

    // 点「重新生成」只记 regenerate + 一次新 turn_end，不误记 rollback 或 restore_snapshot
    actionSpy.mockClear();
    turnSpy.mockClear();
    mocks.generate.mockImplementationOnce(async ({ saveId, expected, input: userAction }) => {
      await store.commit(saveId, expected, expected.headId, 'story-pt-2', {
        text: '灯火摇曳',
        raw: '灯火摇曳',
        input: userAction,
        contentId: 'test',
        operations: [],
        stat: { 主角: { 生命值: { 当前: 12, 上限: 20 } } },
        runtime: {
          kind: 'story',
          endpointId: 'first',
          generationMode: 'direct',
          metrics: { mainRequests: 1, durationMs: 820, usage: { totalTokens: 777 } },
        },
      });
      return { status: 'saved', id: 'story-pt-2' };
    });
    await button('重新生成').trigger('click');
    await vi.waitFor(() => expect(turnSpy).toHaveBeenCalledTimes(1));
    expect(actionSpy.mock.calls.map(([a]) => a)).toEqual(['regenerate']);

    // 点「回退」只记 rollback，不重复记 restore_snapshot
    actionSpy.mockClear();
    await button('回退').trigger('click');
    await vi.waitFor(() => expect((actionSpy.mock.calls.length ?? 0) > 0).toBe(true));
    expect(actionSpy).toHaveBeenCalledTimes(1);
    expect(actionSpy).toHaveBeenCalledWith('rollback', id);
  } finally {
    turnSpy.mockRestore();
    actionSpy.mockRestore();
  }
});
