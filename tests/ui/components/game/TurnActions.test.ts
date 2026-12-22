// @vitest-environment jsdom
import { mount } from '@vue/test-utils';
import { it, expect } from 'vitest';
import TurnActions from '../../../../src/ui/components/game/TurnActions.vue';

function create() {
  const floor = {
    contentId: '测试',
    operations: [],
    runtime: { messageId: 0 },
    text: '',
    raw: '',
    input: '',
    stat: {
      主角: {
        生命值: { 当前: 100 },
        金钱: 10,
        背包: {
          指环: { 类型: '戒指', 数量: 1 },
          药水: { 类型: '消耗品', 数量: 2 },
          不可见物品: { _隐藏: true },
        },
        装备: { 短剑: { 位置: '主手' } },
        资产: { 商铺: { 结算: '固定月租金: 10Z' }, 不可见资产: { _隐藏: true } },
      },
      世界: { 地点: '大陆-甲地' },
      关系列表: {
        在场者: { 在场: true, 生命值: { 当前: 20 }, 背包: {} },
        缺席者: { 在场: false },
        不可见人物: { 在场: true, _隐藏: true },
      },
    },
  };
  const geo = {
    places: [
      { id: 'a', name: '甲地' },
      { id: 'b', name: '乙地' },
    ],
    edges: [{ from: 'a', to: 'b', segments: [{ days: 3, transport: '马车' }] }],
  };
  const wrapper = mount(TurnActions, { props: { floor, geo, busy: false } });
  const button = (text: string) => {
    const el = wrapper.findAll('button').find((b) => b.text() === text);
    if (!el) throw new Error('找不到按钮 ' + text);
    return el;
  };
  return {
    wrapper,
    button,
    click: (text: string) => button(text).trigger('click'),
    actions: () => wrapper.emitted('action')?.map((a) => a[0]),
  };
}

it('仅发送可见对象的意图，禁用状态拒绝重入，金额和伤害均不由界面提交', async () => {
  const { wrapper, click, actions } = create();
  expect(wrapper.text()).not.toContain('不可见');
  await click('穿戴 · 饰品');
  await click('卸下');
  await click('使用一件');
  await click('资产');
  expect(wrapper.text()).not.toContain('不可见');
  await click('收取一期租金');
  await click('战斗');
  expect(wrapper.text()).not.toContain('缺席者');
  expect(wrapper.text()).not.toContain('不可见');
  await wrapper.get('select').setValue('在场者');
  await click('确认攻击');
  await click('角色管理');
  expect(wrapper.text()).not.toContain('不可见');
  expect(wrapper.text()).toContain('重新入场会补满人物资源');
  await click('离场');
  await wrapper.setProps({ busy: true });
  await click('入场');
  expect(actions()).toEqual([
    { kind: 'equip', name: '指环', slot: '饰品' },
    { kind: 'unequip', name: '短剑' },
    { kind: 'use', name: '药水' },
    { kind: 'rent', name: '商铺' },
    { kind: 'attack', target: '在场者', skill: null },
    { kind: 'presence', name: '在场者', present: false },
  ]);
  wrapper.unmount();
});

it('赠礼只向父组件提交显式意图，打开面板、录入与确认均不触发本地扣除', async () => {
  const { wrapper, click, button, actions } = create();
  await wrapper.get('[aria-label="赠礼 · 药水"]').trigger('click');
  expect(wrapper.text()).toContain('缺席者');
  expect(wrapper.text()).not.toContain('不可见');
  expect(button('写入行动').attributes('disabled')).toBeDefined();
  await wrapper.get('select').setValue('缺席者');
  await wrapper.get('input').setValue(0);
  expect(wrapper.get('[role="alert"]').text()).toContain('大于 0');
  expect(button('写入行动').attributes('disabled')).toBeDefined();
  await wrapper.get('input').setValue(3.5);
  expect(wrapper.get('input').attributes('max')).toBeUndefined();
  expect(wrapper.find('[role="alert"]').exists()).toBe(false);
  expect(button('写入行动').attributes('disabled')).toBeUndefined();
  expect(wrapper.emitted('gift')).toBeUndefined();
  await wrapper.setProps({ busy: true });
  await click('写入行动');
  expect(wrapper.emitted('gift')).toBeUndefined();
  await wrapper.setProps({ busy: false });
  await click('写入行动');
  expect(wrapper.emitted('gift')).toEqual([[{ item: '药水', recipient: '缺席者', quantity: 3.5 }]]);
  expect(actions()).toBeUndefined();
  expect(wrapper.find('input').exists()).toBe(false);
  expect(wrapper.text()).toContain('× 2');
  wrapper.unmount();
});

it('切换楼层清空选择，本地操作受限时仍可写入赠礼行动', async () => {
  const { wrapper, button, click } = create();
  const open = () => wrapper.get('[aria-label="赠礼 · 药水"]').trigger('click');
  await open();
  await wrapper.get('select').setValue('在场者');
  await wrapper.setProps({
    floor: {
      ...wrapper.props('floor'),
      runtime: { kind: 'local', localActions: [{ text: '已使用' }] },
      stat: {
        主角: { 生命值: { 当前: 0 }, 背包: { 药水: { 数量: 0.5, 类型: '消耗品' } } },
        关系列表: { 缺席者: { 在场: false } },
      },
    },
  });
  expect(wrapper.find('input').exists()).toBe(false);
  await open();
  expect(wrapper.get('select').element.value).toBe('');
  expect(button('使用一件').attributes('disabled')).toBeDefined();
  expect(wrapper.text()).toContain('× 0.5');
  await wrapper.get('select').setValue('缺席者');
  await click('写入行动');
  expect(wrapper.emitted('gift')).toEqual([[{ item: '药水', recipient: '缺席者', quantity: 1 }]]);
  wrapper.unmount();
});

it('丢弃需选择合法数量并明确确认，快速重复点击只提交一次', async () => {
  const { wrapper, click, button, actions } = create();
  const open = () => wrapper.get('[aria-label="丢弃 · 药水"]').trigger('click');
  expect(wrapper.find('[aria-label="丢弃 · 短剑"]').exists()).toBe(false);
  await open();
  await click('取消丢弃');
  expect(wrapper.find('input').exists()).toBe(false);
  await open();
  for (const n of ['', '0', '3', '1.5']) {
    await wrapper.get('input').setValue(n);
    expect(button('确认丢弃').attributes('disabled')).toBeDefined();
  }
  await wrapper.get('input').setValue(2);
  expect(wrapper.text()).toContain('丢弃「药水」× 2');
  expect(actions()).toBeUndefined();
  const confirm = button('确认丢弃');
  await Promise.all([confirm.trigger('click'), confirm.trigger('click')]);
  expect(actions()).toEqual([{ kind: 'discard', name: '药水', quantity: 2 }]);
  expect(wrapper.find('input').exists()).toBe(false);
  wrapper.unmount();
});

it('离开行装、切换分支和开始其他操作均清除未确认的丢弃，未知库存不能丢弃', async () => {
  const { wrapper, click, actions } = create();
  const open = () => wrapper.get('[aria-label="丢弃 · 药水"]').trigger('click');
  await open();
  await click('资产');
  await click('行装');
  expect(wrapper.find('input').exists()).toBe(false);
  await open();
  await wrapper.setProps({ busy: true });
  expect(wrapper.find('input').exists()).toBe(false);
  await wrapper.setProps({ busy: false });
  await open();
  await wrapper.setProps({ floor: { ...wrapper.props('floor') } });
  expect(wrapper.find('input').exists()).toBe(false);
  const floor = wrapper.props('floor');
  await wrapper.setProps({
    floor: {
      ...floor,
      stat: { 主角: { 生命值: { 当前: 20 }, 背包: { 药水: { 类型: '消耗品' } } } },
    },
  });
  expect(wrapper.text()).toContain('未知');
  expect(wrapper.find('[aria-label="丢弃 · 药水"]').exists()).toBe(false);
  expect(actions()).toBeUndefined();
  wrapper.unmount();
});

it('浏览邻接路线不会移动，回到起点才能出发，存档切换清除预览', async () => {
  const { wrapper, click, actions } = create();
  await click('地图');
  expect(wrapper.text()).toContain('马车 · 3 天');
  await click('→ 乙地');
  expect(wrapper.text()).toContain('仅浏览');
  expect(wrapper.findAll('button').some((b) => b.text() === '出发')).toBe(false);
  expect(actions()).toBeUndefined();
  await wrapper.setProps({ floor: { ...wrapper.props('floor') } });
  await click('出发');
  expect(actions()).toEqual([{ kind: 'travel', from: 'a', to: 'b', index: 0 }]);
  await wrapper.setProps({ geo: {} });
  expect(wrapper.text()).toContain('未加载原卡地理资料');
  wrapper.unmount();
});
