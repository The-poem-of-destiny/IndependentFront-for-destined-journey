// @vitest-environment jsdom
import { mount, type VueWrapper } from '@vue/test-utils';
import Dexie from 'dexie';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { FloorStore, type FloorData } from '@engine/turn/floor-store';
import { exportFloorBackup } from '@engine/turn/floor-backup';
import TurnArchiveReader from '@ui/components/game/TurnArchiveReader.vue';
import TurnArchivePanel from '@ui/components/settings/TurnArchivePanel.vue';

const isolated = vi.hoisted(() => ({ name: '' }));
vi.mock('@engine/turn/floor-store', async (importActual) => {
  const original = await importActual<typeof import('@engine/turn/floor-store')>();
  return {
    FloorStore: class extends original.FloorStore {
      constructor() {
        super(isolated.name);
      }
    },
  };
});
vi.mock('@ui/stores/settings-store', () => ({
  useSettingsStore: () => ({ settings: { nsfwContent: false } }),
}));

let store: FloorStore;
let page: VueWrapper;
const saveId = 'card-1000-甲';
const global = {
  stubs: {
    AppModal: {
      template: '<section><button @click="$emit(\'close\')">关闭</button><slot /></section>',
    },
  },
};

function data(text: string, input = ''): FloorData {
  return {
    contentId: '缺少规则的版本',
    text,
    input,
    raw: '原始回复不应显示',
    stat: { 私有状态: '不应显示' },
    runtime: { kind: 'story' },
    operations: [],
  };
}

beforeEach(async () => {
  isolated.name = 'turn-archive-reader-' + crypto.randomUUID();
  store = new FloorStore();
  await store.start(saveId, data('序幕<nsfw>隐藏文字</nsfw>'));
  await store.commit(saveId, { headId: '0', revision: 0 }, '0', '甲', data('向北', '选择北门'));
  await store.commit(saveId, { headId: '甲', revision: 1 }, '0', '乙', data('向南', '选择南门'));
  await store.saveDraft(saveId, {
    id: '待处理',
    expected: { headId: '乙', revision: 2 },
    parent: '乙',
    input: '查看地图',
    raw: '待处理草稿',
    stage: 'settle',
  });
});

afterEach(async () => {
  page?.unmount();
  store.close();
  vi.restoreAllMocks();
  await Dexie.delete(isolated.name);
});

function button(text: string) {
  const choice = page.findAll('button').find((b) => b.text() === text);
  if (!choice) throw new Error('无此按钮 ' + text);
  return choice;
}

it('缺少原卡时查看兄弟分支不改写活动指针、草稿或完整备份', async () => {
  const backup = await exportFloorBackup(store, saveId);
  const pending = await store.readDraft(saveId);
  page = mount(TurnArchiveReader, { props: { saveId }, global });
  const story = () => page.get('.transcript').text();
  await vi.waitFor(() => expect(story()).toContain('向南'));
  expect(story()).toContain('序幕');
  expect(story()).not.toContain('向北');
  expect(page.text()).not.toMatch(/隐藏文字|待处理草稿|不应显示/);
  expect(page.text()).toContain('缺少规则的版本');
  await page.get('select').setValue('甲');
  await vi.waitFor(() => expect(story()).toContain('选择北门'));
  expect(story()).not.toContain('向南');
  expect((await store.branch(saveId))?.head).toEqual({ headId: '乙', revision: 2 });
  expect(await store.readDraft(saveId)).toEqual(pending);
  expect(await exportFloorBackup(store, saveId)).toEqual(backup);
  await button('回到存档进度').trigger('click');
  await vi.waitFor(() => expect(story()).toContain('向南'));
});

it('设置页只列正式存档，目录按需读取，关闭查阅后仍可访问目录', async () => {
  await store.start('lab-1', data('试验档'));
  const list = vi.spyOn(FloorStore.prototype, 'list');
  page = mount(TurnArchivePanel, { global });
  expect(list).not.toHaveBeenCalled();
  await button('查阅原卡存档').trigger('click');
  await vi.waitFor(() => expect(page.get('.directory').text()).toContain('向南'));
  expect(page.text()).not.toContain('试验档');
  await button('只读查阅').trigger('click');
  await vi.waitFor(() => expect(page.get('.transcript').text()).toContain('向南'));
  await button('关闭').trigger('click');
  expect(page.find('.transcript').exists()).toBe(false);
  expect(page.get('.directory').text()).toContain('向南');
});

it('读取不存在的存档时保留错误提示，切换档案后重新加载', async () => {
  page = mount(TurnArchiveReader, { props: { saveId: '已移除' }, global });
  await vi.waitFor(() => expect(page.get('[role="alert"]').text()).toContain('存档不存在'));
  await page.setProps({ saveId });
  await vi.waitFor(() => expect(page.get('.transcript').text()).toContain('向南'));
  expect(page.find('[role="alert"]').exists()).toBe(false);
});

it('没有规则时单档也需确认恢复，恢复后能读取所有分支', async () => {
  const text = await exportFloorBackup(store, saveId);
  page = mount(TurnArchivePanel, { global });
  async function chooseFile() {
    const input = page.get('input[type="file"]');
    Object.defineProperty(input.element, 'files', {
      configurable: true,
      value: [{ name: '单档.json', text: async () => text }],
    });
    await input.trigger('change');
    await vi.waitFor(() => expect(page.text()).toContain('确认恢复 1 份存档'));
  }
  await chooseFile();
  await button('取消').trigger('click');
  expect(await store.list()).toHaveLength(1);
  await chooseFile();
  expect(await store.list()).toHaveLength(1);
  await button('确认恢复 1 份存档').trigger('click');
  await vi.waitFor(() => expect(page.text()).toContain('已恢复或保留 1 份存档'));
  await button('查阅原卡存档').trigger('click');
  await vi.waitFor(() => expect(page.findAll('.entry')).toHaveLength(2));
  const restored = page.findAll('.entry').find((row) => row.text().includes('恢复档'));
  await restored!.get('button').trigger('click');
  await vi.waitFor(() => expect(page.get('.transcript').text()).toContain('向南'));
  expect(page.get('select').findAll('option')).toHaveLength(3);
  expect(page.get('select').text()).toContain('向北');
});
