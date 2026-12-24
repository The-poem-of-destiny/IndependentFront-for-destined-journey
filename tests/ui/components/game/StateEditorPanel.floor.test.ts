/** @vitest-environment jsdom */
import Dexie from 'dexie';
import { afterEach, expect, it, vi } from 'vitest';
import { createPinia } from 'pinia';
import { defineComponent, h, shallowReactive } from 'vue';
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { FloorStore } from '@engine/turn/floor-store';
import { TurnSession } from '@engine/turn/session';
import type { EditDraft } from '@engine/turn/actions';
import type { ReplayRules } from '@engine/turn/replay';
import { provideFloorUI, type FloorUI } from '@ui/lib/floor-ui';
import StateEditorPanel from '@ui/components/game/StateEditorPanel.vue';

enableAutoUnmount(afterEach);

async function setup(target: string) {
  const name = 'floor-editor-' + crypto.randomUUID();
  const db = new FloorStore(name);
  const saveId = '变量测试';
  const seeds: number[] = [];
  await db.start(saveId, {
    stat: {
      主角: { 生命值: { 当前: 5, _基础: 2 }, 等级: 1 },
      '甲/乙~': { 数组: [2, null, { 名称: '末项' }], 标志: true },
      顶层: '原文',
    },
    runtime: { meta: { 便签: '保留' } },
    text: '开局',
    raw: '',
    contentId: '测试',
    input: '',
    operations: [],
  });
  const rules: ReplayRules = {
    contentId: '测试',
    initial: {},
    opening: '',
    plan: { version: '1' },
    normalize: (stat) => {
      if (stat.顶层 === '坏数据') throw new Error('原卡转换失败');
      return structuredClone(stat);
    },
    apply: (stat, _before, runtime, seed) => {
      seeds.push(seed);
      return { stat, runtime, warnings: [] };
    },
  };
  const session = new TurnSession(db, rules);
  const load = async () => (await db.branch(saveId))!;
  const floor = shallowReactive({
    saveId,
    target,
    rules,
    view: await load(),
    get active() {
      return this.view.floor;
    },
    get floorId() {
      return this.view.floor.id;
    },
    get stat() {
      return this.view.floor.data.stat;
    },
    get meta() {
      return this.view.floor.data.runtime.meta;
    },
    blocked: false,
    edit: vi.fn(async (label: string, change: (draft: EditDraft) => void, seed?: number) => {
      await session.edit(saveId, floor.view.head, label, change, seed);
      floor.view = await load();
    }),
    checkout: vi.fn(async (id: string) => {
      await db.checkout(saveId, floor.view.head, id);
      floor.view = await load();
    }),
    readFloor: (id: string) => db.floor(saveId, id),
  });
  const wrapper = mount(
    defineComponent({
      setup() {
        provideFloorUI(floor as unknown as FloorUI);
        return () => h(StateEditorPanel);
      },
    }),
    { attachTo: document.body, global: { plugins: [createPinia()] } },
  );
  await flushPromises();
  const pick = (label: string) =>
    wrapper
      .findAll('button')
      .find((node) => node.text() === label)!
      .trigger('click');
  const click = (name: string) =>
    wrapper.get('[data-testid="state-editor-' + name + '"]').trigger('click');
  const confirm = async () => {
    const before = floor.floorId;
    await click('confirm');
    await vi.waitFor(() => expect(floor.floorId).not.toBe(before));
    await flushPromises();
  };
  return {
    wrapper,
    floor,
    load,
    pick,
    click,
    confirm,
    seeds,
    cleanup: async () => {
      db.close();
      await Dexie.delete(name);
    },
  };
}

it('定位原卡下划线字段，预览与实际存档共用种子，撤销保留分支', async ({ onTestFinished }) => {
  const { wrapper, floor, load, click, confirm, cleanup, seeds } =
    await setup('/主角/生命值/_基础');
  onTestFinished(cleanup);
  const parent = floor.floorId;
  const input = wrapper.get('input[aria-label="_基础"]');
  expect(input.attributes('disabled')).toBeUndefined();
  await input.setValue('-3.5');
  await click('preview');
  expect(wrapper.get('.se-preview-list').text()).toContain('/主角/生命值/_基础');
  expect(wrapper.get('.se-actions .btn-ghost').attributes('disabled')).toBeDefined();
  expect(floor.edit).not.toHaveBeenCalled();
  await confirm();
  expect(seeds).toEqual([expect.any(Number), seeds[0]]);
  const written = (await load()).floor;
  expect(written.data.stat).toMatchObject({ 主角: { 生命值: { _基础: -3.5 } } });
  expect(written.data.runtime.meta).toMatchObject({ 便签: '保留', editorUndo: parent });
  await click('undo');
  await vi.waitFor(() => expect(floor.floorId).toBe(parent));
  expect((await load()).floor.data.stat).toMatchObject({ 主角: { 生命值: { _基础: 2 } } });
  expect((await floor.readFloor(written.id))?.data.stat).toEqual(written.data.stat);
});

it('自定义路径支持转义、对象新增、改名和删除，保留同批标志编辑', async ({ onTestFinished }) => {
  const { wrapper, floor, pick, confirm, cleanup } = await setup('/甲~1乙~0/标志');
  onTestFinished(cleanup);
  await wrapper.get('[aria-label="标志"]').setValue(false);
  await pick('新增条目');
  await wrapper.get('.se-structural input').setValue('风/雪~');
  await wrapper.get('[aria-label="JSON 值"]').setValue('{"值":[1,"字"]}');
  await wrapper.get('.se-structural').trigger('submit');
  expect(wrapper.get('.se-preview-list').text()).toContain('/甲~1乙~0/风~1雪~0');
  await confirm();
  expect(floor.stat['甲/乙~']).toMatchObject({ 标志: false, '风/雪~': { 值: [1, '字'] } });
  await pick('改名');
  await wrapper.get('.se-structural input').setValue('自定义');
  await wrapper.get('.se-structural').trigger('submit');
  await confirm();
  expect(floor.stat['甲/乙~']).toMatchObject({ 自定义: { 值: [1, '字'] } });
  await pick('删除');
  await confirm();
  expect(floor.stat['甲/乙~']).not.toHaveProperty('自定义');
});

it('数组插入、删除和空值转对象不留空洞，操作保留原始次序', async ({ onTestFinished }) => {
  const { wrapper, floor, pick, click, confirm, cleanup } = await setup('/甲~1乙~0/数组/1');
  onTestFinished(cleanup);
  await wrapper.get('textarea[aria-label="[1]"]').setValue('{"值":true}');
  await click('preview');
  await confirm();
  await pick('新增条目');
  await wrapper.get('.se-structural input').setValue('1');
  await wrapper.get('[aria-label="JSON 值"]').setValue('"插入"');
  await wrapper.get('.se-structural').trigger('submit');
  await confirm();
  await wrapper.get('[aria-label="删除变量 [0]"]').trigger('click');
  await confirm();
  expect(floor.stat['甲/乙~']).toMatchObject({ 数组: ['插入', { 值: true }, { 名称: '末项' }] });
});

it('规则失败、凭据和危险键拒绝试算，切楼清理草稿且不允许误撤销其他本地变更', async ({
  onTestFinished,
}) => {
  const { wrapper, floor, pick, click, confirm, cleanup } = await setup('/顶层');
  onTestFinished(cleanup);
  await wrapper.get('[aria-label="顶层"]').setValue('坏数据');
  await click('preview');
  expect(wrapper.get('.se-preview').text()).toContain('原卡转换失败');
  await click('confirm');
  expect(floor.edit).not.toHaveBeenCalled();
  await pick('返回修改');
  await wrapper.get('[aria-label="顶层"]').setValue('修改');
  await click('preview');
  await confirm();
  await pick('新增条目');
  await wrapper.get('[aria-label="JSON 值"]').setValue('{"apiKey":"勿存"}');
  expect(wrapper.get('.se-inline-error').text()).toContain('凭据');
  await wrapper.get('[aria-label="JSON 值"]').setValue('1');
  await wrapper.get('.se-structural input').setValue('__proto__');
  await wrapper.get('.se-structural').trigger('submit');
  expect(wrapper.get('.se-preview').text()).toContain('非法');
  await floor.edit('手动修改变量', (draft) => {
    draft.stat.顶层 = '其他来源';
  });
  await flushPromises();
  expect(wrapper.find('.se-preview').exists()).toBe(false);
  expect(wrapper.get('[data-testid="state-editor-undo"]').attributes('disabled')).toBeDefined();
  await click('undo');
  expect(floor.checkout).not.toHaveBeenCalled();
  expect(floor.stat.顶层).toBe('其他来源');
});
