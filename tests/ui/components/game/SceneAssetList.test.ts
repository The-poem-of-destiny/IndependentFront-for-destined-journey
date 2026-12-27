// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { defineComponent, h } from 'vue';
import { createPinia } from 'pinia';
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import SceneAssetList from '@ui/components/game/SceneAssetList.vue';
import { turnAssets } from '@ui/lib/turn-overview';
import { worldFloor } from './world-floor';

const confirm = vi.hoisted(() => vi.fn(async () => true));
vi.mock('@ui/lib/confirm-dialog', () => ({ confirmDialog: confirm }));
enableAutoUnmount(afterEach);
beforeEach(() => confirm.mockReset());
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function openList() {
  const floor = worldFloor({
    input: '',
    text: '',
    raw: '',
    runtime: {},
    operations: [],
    contentId: 'test',
    stat: {
      主角: {
        金钱: 36,
        资产: {
          旧仓库: { 类型: '仓库', _隐藏: true, 标签: ['旧址'] },
          北岸: { 类型: '仓库', 品质: '普通' },
          乙店: { 类型: '店铺', 品质: '史诗', 标签: ['上级资产:Alpha'] },
          甲店: { 类型: '店铺', 品质: '史诗', 内部资产: { 书柜: { 数量: 2 } } },
          青舟: { 类型: '载具', 品质: '传说' },
        },
      },
    },
  });
  const wrapper = mount(
    defineComponent({
      setup: () => () =>
        h(SceneAssetList, { assets: turnAssets({ stat: floor.stat }, (text) => text) }),
    }),
    { global: { plugins: [createPinia()], stubs: { teleport: true } } },
  );
  const names = () => wrapper.findAll('.asset-heading strong').map((n) => n.text());
  const button = (label: string) => wrapper.findAll('button').find((b) => b.text() === label)!;
  const act = async (label: string) => {
    await button(label).trigger('click');
    await flushPromises();
  };
  const pick = (name: string) =>
    wrapper
      .findAll('.asset-summary')
      .find((b) => b.text().startsWith(name))!
      .trigger('click');
  return { wrapper, floor, names, act, pick, button };
}

it('按原卡品质降序、同品质按名升序，搜索名称、标签和类型并叠加筛选', async () => {
  const { wrapper, names, act } = openList();
  expect(names()).toEqual(['青舟', '乙店', '甲店', '北岸']);
  expect(wrapper.get('.asset-count').text()).toBe('内部 1');
  const search = wrapper.get('input[type="search"]');
  const category = wrapper.get('select');
  expect(category.text()).toContain('仓库 (2)');
  await search.setValue('  aLPha ');
  expect(names()).toEqual(['乙店']);
  await category.setValue('仓库');
  expect(names()).toEqual([]);
  await act('清除筛选');
  await search.setValue('载具');
  expect(names()).toEqual(['青舟']);
  await search.setValue('甲店');
  expect(names()).toEqual(['甲店']);
  await search.setValue('旧址');
  expect(names()).toEqual([]);
  await wrapper.get('.asset-hidden').trigger('click');
  expect(names()).toEqual(['旧仓库']);
});

it('隐藏、恢复和确认删除分别新建本地楼层，取消不写档，内容与金钱不会串改', async () => {
  const { wrapper, floor, names, act, pick } = openList();
  const original = floor.stat;
  await pick('甲店');
  await act('隐藏');
  expect(floor.floorId).toBe('1');
  expect(names()).not.toContain('甲店');
  await wrapper.get('.asset-hidden').trigger('click');
  await pick('甲店');
  await act('取消隐藏');
  expect(floor.floorId).toBe('2');
  expect(names()).toContain('甲店');
  confirm.mockResolvedValueOnce(false);
  await act('删除');
  expect(floor.floorId).toBe('2');
  expect(confirm).toHaveBeenCalledWith(
    expect.objectContaining({ danger: true, message: expect.stringContaining('甲店') }),
  );
  await act('删除');
  expect(floor.floorId).toBe('3');
  expect(names()).not.toContain('甲店');
  expect(floor.stat.主角).toMatchObject({
    金钱: 36,
    资产: { 乙店: { 类型: '店铺' }, 旧仓库: { _隐藏: true } },
  });
  expect(original.主角).toMatchObject({ 资产: { 甲店: { 内部资产: { 书柜: { 数量: 2 } } } } });
  expect(floor.fill).not.toHaveBeenCalled();
});

it('确认期间切换楼层不会误删新楼的同名资产', async () => {
  const { floor, names, act, pick } = openList();
  await pick('青舟');
  confirm.mockImplementationOnce(async () => {
    await floor.edit('切换', ({ meta }) => {
      meta.changed = true;
    });
    return true;
  });
  await act('删除');
  expect(floor.floorId).toBe('1');
  expect(names()).toContain('青舟');
});

it('双栏管理默认选择首项，编辑现有内部资产后更新详情', async () => {
  const { wrapper, floor, act } = openList();
  await wrapper.get('.asset-manage').trigger('click');
  expect(wrapper.get('.asset-inspector h4').text()).toBe('青舟');
  const manager = wrapper.get('.asset-workspace');
  await manager.get('input[type=search]').setValue('甲店');
  expect(manager.get('.asset-inspector h4').text()).toBe('甲店');
  await act('编辑');
  await wrapper.get('.asset-editor select').setValue('0');
  await wrapper.get('input[type=number]').setValue('0');
  await act('保存修改');
  expect(floor.floorId).toBe('1');
  expect(manager.get('.asset-detail').text()).toContain('× 0');
  expect(floor.stat.主角).toMatchObject({ 资产: { 甲店: { 内部资产: { 书柜: { 数量: 0 } } } } });
});

it('手机点按显示单独的资产详情，保存遇到错误可取消退出', async () => {
  vi.stubGlobal('matchMedia', () => ({ matches: true }));
  const { wrapper, floor, act, pick } = openList();
  await pick('甲店');
  expect(wrapper.get('[role=dialog] h4').text()).toBe('甲店');
  await act('编辑');
  await wrapper.get('.asset-editor select').setValue('0');
  await wrapper.get('input[type=number]').setValue('8');
  vi.spyOn(floor, 'edit').mockRejectedValueOnce(new Error('模拟写入失败'));
  await act('保存修改');
  expect(wrapper.get('[role=alert]').text()).toBe('模拟写入失败');
  expect(wrapper.get<HTMLInputElement>('input[type=number]').element.value).toBe('8');
  await act('取消');
  expect(wrapper.find('.asset-editor').exists()).toBe(false);
  expect(floor.floorId).toBe('0');
});
