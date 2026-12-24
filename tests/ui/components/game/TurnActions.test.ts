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
  const wrapper = mount(TurnActions, { props: { floor, busy: false } });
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

it('行动面板保留资产与角色管理，只发送可见对象的意图并阻止重入', async () => {
  const { wrapper, click, actions } = create();
  expect(wrapper.text()).not.toContain('不可见');
  expect(wrapper.text()).not.toContain('行装');
  expect(wrapper.text()).not.toContain('地图');
  expect(wrapper.text()).not.toContain('战斗');
  await click('收取一期租金');
  await click('设置上级');
  await click('确认归属');
  await click('角色管理');
  expect(wrapper.text()).not.toContain('不可见');
  expect(wrapper.text()).toContain('重新入场会补满人物资源');
  await click('离场');
  await wrapper.setProps({ busy: true });
  await click('入场');
  expect(actions()).toEqual([
    { kind: 'rent', name: '商铺' },
    { kind: 'link', name: '商铺', parent: null },
    { kind: 'presence', name: '在场者', present: false },
  ]);
  wrapper.unmount();
});
