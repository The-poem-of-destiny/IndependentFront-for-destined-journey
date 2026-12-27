// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import SceneAssetEditor from '@ui/components/game/SceneAssetEditor.vue';
import type { SceneAsset } from '@ui/lib/turn-overview';

const confirmDiscard = vi.hoisted(() => vi.fn(async () => true));
vi.mock('@ui/lib/confirm-dialog', () => ({ confirmDialog: confirmDiscard }));
enableAutoUnmount(afterEach);
beforeEach(() => confirmDiscard.mockClear());

function openEditor() {
  const asset: SceneAsset = {
    id: '旧仓库',
    name: '旧仓库',
    hidden: false,
    type: '仓库',
    quality: '旧制',
    location: '港区',
    settlement: '尚未结算',
    tags: ['用途:存货'],
    space: '',
    description: '',
    contents: [
      {
        id: '货架',
        name: '货架',
        quality: '',
        tags: [],
        space: '',
        description: '',
        effects: [['收纳', '行李']],
      },
      {
        id: '木箱',
        name: '木箱',
        quality: '普通',
        quantity: 2,
        tags: [],
        space: '',
        description: '',
        effects: [],
      },
    ],
  };
  const wrapper = mount(SceneAssetEditor, {
    props: { asset, busy: false },
    global: { stubs: { teleport: true } },
  });
  const button = (label: string) => wrapper.findAll('button').find((b) => b.text() === label)!;
  const select = (index: number) => wrapper.get('select').setValue(String(index));
  const save = () => button('保存修改').trigger('click');
  return { asset, wrapper, button, select, save };
}

it('主资产和内部资产的编辑保存在同一草稿，只在确认后提交副本', async () => {
  const { asset, wrapper, button, select, save } = openEditor();
  const before = structuredClone(asset);
  expect(button('保存修改').attributes('disabled')).toBeDefined();
  const quality = wrapper.findAll('select')[1];
  await quality.setValue('普通');
  expect(quality.text()).toContain('旧制');
  await quality.setValue('旧制');
  expect(button('保存修改').attributes('disabled')).toBeDefined();
  await wrapper.get('[aria-label="标签 1"]').setValue('用途:仓储');
  await button('添加标签').trigger('click');
  await wrapper.get('[aria-label="标签 2"]').setValue('状态:运营中');
  await select(0);
  await wrapper.get('[aria-label="效果内容 1"]').setValue('小件');
  await button('添加效果').trigger('click');
  await wrapper.get('[aria-label="效果名 2"]').setValue('防护');
  await wrapper.get('[aria-label="效果内容 2"]').setValue('防潮');
  await select(1);
  await wrapper.get('input[type=number]').setValue('0');
  await select(-1);
  expect(wrapper.emitted('save')).toBeUndefined();
  await save();
  const [draft] = wrapper.emitted<[SceneAsset]>('save')![0];
  expect(draft.tags).toEqual(['用途:仓储', '状态:运营中']);
  expect(draft.contents[0].effects).toEqual([
    ['收纳', '小件'],
    ['防护', '防潮'],
  ]);
  expect(draft.contents[0].quantity).toBeUndefined();
  expect(draft.contents[1].quantity).toBe(0);
  expect(asset).toEqual(before);
  await wrapper.get('[aria-label="移除标签 2"]').trigger('click');
  expect(draft.tags).toHaveLength(2);
});

it('阻止空白标签、重复或无效的效果名以及非法数量，定位到待修正的内部资产', async () => {
  const { wrapper, button, select, save } = openEditor();
  await button('添加标签').trigger('click');
  await save();
  expect(wrapper.get('[role=alert]').text()).toContain('标签');
  await wrapper.get('[aria-label="移除标签 2"]').trigger('click');
  await select(0);
  await button('添加效果').trigger('click');
  for (const key of ['收纳', '__proto__', 'constructor']) {
    await wrapper.get('[aria-label="效果名 2"]').setValue(key);
    await save();
    expect(wrapper.get('[role=alert]').text()).toContain('效果名');
  }
  await wrapper.get('[aria-label="移除效果 2"]').trigger('click');
  await select(1);
  for (const quantity of ['-1', '1.5', '']) {
    await wrapper.get('input[type=number]').setValue(quantity);
    await select(-1);
    await save();
    expect(wrapper.get('[role=alert]').text()).toContain('数量');
    expect(wrapper.find('input[type=number]').exists()).toBe(true);
  }
  expect(wrapper.emitted('save')).toBeUndefined();
});

it('楼层被锁定时禁止保存，仍能退出编辑', async () => {
  const { wrapper, button, save } = openEditor();
  await wrapper.get('[aria-label="标签 1"]').setValue('未提交');
  await wrapper.setProps({ blocked: true });
  await save();
  expect(wrapper.emitted('save')).toBeUndefined();
  await button('取消').trigger('click');
  await flushPromises();
  expect(wrapper.emitted('close')).toHaveLength(1);
});

it('保存失败保留草稿，忙碌时防止关闭和重复提交，放弃编辑需确认', async () => {
  const { wrapper, button, save } = openEditor();
  await wrapper.get('[aria-label="标签 1"]').setValue('新标签');
  await wrapper.setProps({ busy: true });
  await save();
  await button('取消').trigger('click');
  expect(wrapper.emitted('save')).toBeUndefined();
  expect(confirmDiscard).not.toHaveBeenCalled();
  await wrapper.setProps({ busy: false, error: '未能保存修改' });
  expect(wrapper.get('[role=alert]').text()).toBe('未能保存修改');
  expect(wrapper.get<HTMLInputElement>('[aria-label="标签 1"]').element.value).toBe('新标签');
  confirmDiscard.mockResolvedValueOnce(false);
  await button('取消').trigger('click');
  await flushPromises();
  expect(wrapper.emitted('close')).toBeUndefined();
  await wrapper.get('[aria-label="关闭"]').trigger('click');
  await flushPromises();
  expect(wrapper.emitted('close')).toHaveLength(1);
});
