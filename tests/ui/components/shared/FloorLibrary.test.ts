// @vitest-environment jsdom
import Dexie from 'dexie';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { defineComponent, h, ref } from 'vue';
import { mount, type VueWrapper } from '@vue/test-utils';
import { FloorStore, type FloorData } from '@engine/turn/floor-store';
import { exportFloorBackup } from '@engine/turn/floor-backup';
import * as combat from '@engine/turn/actions/combat';
import { useUIStore } from '@ui/stores/ui-store';
import { useTurnControls, type TurnControls } from '@ui/lib/use-turn-controls';
import SaveManager from '@ui/components/shared/SaveManager.vue';
import DataSection from '@ui/components/settings/DataSection.vue';

// 使用隔离的内存 IndexedDB，实际执行目录、预览、编辑、切档和导入操作。
const fixtures = vi.hoisted(() => ({ db: '', usage: vi.fn(), protected: false }));
vi.mock('@engine/content/pack-runtime', async (load) => ({
  ...(await load<typeof import('@engine/content/pack-runtime')>()),
  isProtectedContentInstalled: () => fixtures.protected,
}));
vi.mock('@ui/stores/content-store', () => ({
  useContentStore: () => ({ ensurePackLeaseActive: async () => !fixtures.protected }),
}));
vi.mock('@engine/turn/floor-store', async (load) => {
  const real = await load<typeof import('@engine/turn/floor-store')>();
  return {
    ...real,
    FloorStore: class extends real.FloorStore {
      constructor() {
        super(fixtures.db);
      }
    },
  };
});
vi.mock('@ui/lib/turn-route', () => ({
  turnCardEnabled: true,
  TURN_LIST: '@list',
  turnSource: 'pack',
}));
vi.mock('@ui/lib/turn-rules', () => ({ loadReferenceRules: async () => ({ contentId: '包' }) }));
vi.mock('@ui/stores/api-source-store', () => ({
  useApiSourceStore: () => ({ sources: [], initialize: vi.fn() }),
}));
vi.mock('@ui/stores/settings-store', () => ({
  useSettingsStore: () => ({
    settings: { apiPool: [], nsfwContent: false },
    getStorageUsage: async () => null,
  }),
}));
vi.mock('@engine/persistence/database', async (load) => ({
  ...(await load<typeof import('@engine/persistence/database')>()),
  getSceneImageUsage: fixtures.usage,
}));
vi.mock('@ui/stores/game-store', () => ({ useGameStore: () => ({}) }));

let db: FloorStore;
let wrapper: VueWrapper;
let turn: TurnControls;
const start = (name: string): FloorData => ({
  contentId: '包',
  stat: {
    命运点数: 6,
    世界: { 地点: '东门' },
    主角: {
      种族: '人类',
      等级: 4,
      属性: { 力量: 3, 敏捷: 6, 体质: 9, 智力: 5, 精神: 2 },
      生命值: { 当前: 12, 上限: { _基础: 65, 额外: 5 } },
    },
  },
  creation: {
    name,
    openingPrompt: '出发',
    persona: '一向独行',
    profile: { 玩家角色: { 身份: ['猎人'] }, 经验档位: '普通' },
    characters: [],
    disabledCharacters: [],
    extraEntries: [],
  },
  runtime: {},
  text: '出发',
  raw: '',
  input: '',
  operations: [],
});

beforeEach(async () => {
  fixtures.protected = false;
  fixtures.db = 'test-floor-library-' + crypto.randomUUID();
  fixtures.usage.mockResolvedValue({
    records: 2,
    storedCount: 2,
    storedBytes: 128,
    favoriteCount: 0,
    favoriteBytes: 0,
  });
  db = new FloorStore();
  await db.start('甲', start('昭月'));
  await db.start('乙', start('晓风'));
  setActivePinia(createPinia());
});
afterEach(async () => {
  wrapper?.unmount();
  db.close();
  await Dexie.delete(fixtures.db);
});

function library() {
  const ui = useUIStore();
  ui.navigate('turn', '@list');
  wrapper = mount(
    defineComponent({
      setup() {
        turn = useTurnControls(ref(null), () => {});
        return () => (turn.library.value ? h(SaveManager, { turn }) : h('div', '游戏'));
      },
    }),
    { global: { stubs: { teleport: true } } },
  );
}

it('原目录从楼层读资源、五维并重命名，切档与重新导入保留名称和原档', async () => {
  library();
  await vi.waitFor(() => expect(wrapper.findAll('.save-select')).toHaveLength(2));
  await wrapper.get('[aria-label="选择存档：昭月"]').trigger('click');
  await vi.waitFor(() => expect(wrapper.get('.preview-info').text()).toContain('昭月'));
  expect(wrapper.get('.preview-info').text()).toContain('Lv.4');
  expect(wrapper.get('.preview-info').text()).toContain('人类');
  expect(wrapper.get('.save-preview-stats').text()).toContain('12/70');
  expect(wrapper.findAll('.attr-value').map((el) => el.text())).toEqual(['3', '6', '9', '5', '2']);
  await wrapper.get('[aria-label="重命名存档：昭月"]').trigger('click');
  await wrapper.get('#save-rename-input').setValue('  东门纪行  ');
  await wrapper.get('form').trigger('submit');
  await vi.waitFor(() =>
    expect(wrapper.find('[aria-label="选择存档：东门纪行"]').exists()).toBe(true),
  );
  expect((await db.branch('甲'))?.head).toEqual({ headId: '0', revision: 0 });
  expect((await db.creation('甲'))?.name).toBe('昭月');
  await wrapper.get('.save-preview-actions button').trigger('click');
  await vi.waitFor(() => expect(turn.active.value?.saveId).toBe('甲'));
  turn.input.value = '';
  await turn.openLibrary();
  await wrapper.get('[aria-label="重命名存档：东门纪行"]').trigger('click');
  await wrapper.get('#save-rename-input').setValue('东门纪行新编');
  await wrapper.get('form').trigger('submit');
  await vi.waitFor(() => expect(turn.view.value?.notes?.name).toBe('东门纪行新编'));
  await vi.waitFor(() => expect(turn.busy.value).toBe(false));
  await wrapper.get('[aria-label="选择存档：晓风"]').trigger('click');
  await wrapper.get('.save-preview-actions button').trigger('click');
  await vi.waitFor(() => expect(turn.active.value?.saveId).toBe('乙'));
  await vi.waitFor(() => expect(turn.busy.value).toBe(false));
  turn.input.value = '';
  await turn.openLibrary();
  const backup = await exportFloorBackup(db, '甲');
  const picker = wrapper.get('input[type="file"]');
  Object.defineProperty(picker.element, 'files', { value: [{ text: async () => backup }] });
  await picker.trigger('change');
  await vi.waitFor(async () => expect(await db.list()).toHaveLength(3));
  await vi.waitFor(() => expect(turn.active.value?.saveId).not.toBe('乙'));
  expect(turn.active.value?.saveId).not.toBe('甲');
  expect(turn.view.value?.notes?.name).toBe('东门纪行新编');
});

it('暂停独立战斗后旧档经验档位不显示，插画统计和存档原值不变', async () => {
  useUIStore().navigate('turn', '甲');
  wrapper = mount(DataSection);
  await vi.waitFor(() => expect(wrapper.text()).toContain('2 张 / 128 B'));
  expect(wrapper.find('.mode-card').exists()).toBe(false);
  expect((await db.creation('甲'))?.profile?.经验档位).toBe('普通');
  expect((await db.branch('甲'))?.head.revision).toBe(0);
});

it('设置更新本分支的经验档位，保留创建资料和未发行动，插画统计读取同一档', async ({
  onTestFinished,
}) => {
  const enabled = vi.spyOn(combat, 'LOCAL_COMBAT_ENABLED', 'get').mockReturnValue(true);
  onTestFinished(() => enabled.mockRestore());
  const ui = useUIStore();
  ui.navigate('turn', '甲');
  ui.turnComposer = {
    saveId: '甲',
    headId: '0',
    revision: 0,
    contentId: '包',
    generationMode: 'direct',
    pendingDraft: false,
    revise: false,
    input: '在门口等候',
  };
  ui.openSettings('data');
  wrapper = mount(DataSection);
  await vi.waitFor(() =>
    expect(wrapper.get('.mode-card select').attributes('disabled')).toBeUndefined(),
  );
  expect(fixtures.usage).toHaveBeenCalledWith('甲');
  expect(wrapper.text()).toContain('2 张 / 128 B');
  await wrapper.get('.mode-card select').setValue('easy');
  await vi.waitFor(() => expect(ui.turnComposer?.revision).toBe(1));
  const next = await db.branch('甲');
  expect(ui.turnComposer).toMatchObject({ input: '在门口等候', headId: next?.head.headId });
  expect(next?.floor.data.runtime.meta).toMatchObject({
    profile: { 经验档位: expect.stringContaining('简单'), 玩家角色: { 身份: ['猎人'] } },
  });
  expect(next?.floor.data.runtime.meta).not.toHaveProperty('persona');
  expect((await db.creation('甲'))?.profile?.经验档位).toBe('普通');
  expect((await db.branch('乙'))?.head.revision).toBe(0);
});

it('未处理草稿的存档不能在设置里生成新的经验楼层', async ({ onTestFinished }) => {
  const enabled = vi.spyOn(combat, 'LOCAL_COMBAT_ENABLED', 'get').mockReturnValue(true);
  onTestFinished(() => enabled.mockRestore());
  await db.saveDraft('甲', {
    id: '草稿',
    parent: '0',
    expected: { headId: '0', revision: 0 },
    stage: 'settle',
    raw: '回复',
    input: '行动',
  });
  useUIStore().navigate('turn', '甲');
  wrapper = mount(DataSection);
  await vi.waitFor(() => expect(wrapper.text()).toContain('请先返回游戏处理当前草稿'));
  expect(wrapper.get('.mode-card select').attributes('disabled')).toBeDefined();
  expect((await db.readDraft('甲'))?.raw).toBe('回复');
});

it('内容包已锁定时设置不能在后台生成经验楼层', async ({ onTestFinished }) => {
  const enabled = vi.spyOn(combat, 'LOCAL_COMBAT_ENABLED', 'get').mockReturnValue(true);
  onTestFinished(() => enabled.mockRestore());
  fixtures.protected = true;
  useUIStore().navigate('turn', '甲');
  wrapper = mount(DataSection);
  await vi.waitFor(() =>
    expect(wrapper.get('.mode-card select').attributes('disabled')).toBeUndefined(),
  );
  await wrapper.get('.mode-card select').setValue('easy');
  await vi.waitFor(() =>
    expect(useUIStore().toasts.map((t) => t.message)).toContain('请先解锁当前内容包。'),
  );
  expect((await db.branch('甲'))?.head.revision).toBe(0);
});
