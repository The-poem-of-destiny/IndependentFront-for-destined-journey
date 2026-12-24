// @vitest-environment jsdom
import { mount } from '@vue/test-utils';
import { it, expect, vi } from 'vitest';
import TurnReplay from '../../../../src/ui/components/game/TurnReplay.vue';
import type { ReplayRules } from '../../../../src/core/turn/replay';

it('一次赠礼分出接受和拒绝，重载后能回退、切换并查看双方物品', async () => {
  const rules: ReplayRules = {
    contentId: crypto.randomUUID(),
    plan: { version: 'test' },
    opening: '开场<UpdateVariable><JSONPatch>[]</JSONPatch></UpdateVariable>',
    initial: { 主角: { 背包: {} }, 关系列表: { 弗洛洛: { 背包: {} } } },
    normalize: structuredClone,
    apply(stat, _previous, runtime) {
      return { stat, runtime: { messageId: Number(runtime.messageId ?? -2) + 2 }, warnings: [] };
    },
  };
  const create = () => mount(TurnReplay, { props: { rules } });
  let wrapper = create();
  async function click(name: string) {
    const target = wrapper.findAll('button').find((el) => el.text() === name);
    if (!target) throw Error(name);
    await target.trigger('click');
  }
  const at = async (title: string) =>
    vi.waitFor(() => expect(wrapper.get('article h2').text()).toContain(title));
  try {
    await at('开场');
    await click('取得银戒指');
    await at('第 1 楼');
    await click('收下戒指');
    await at('第 2 楼');
    expect(wrapper.get('section').text()).toContain('背包为空');
    await click('关系');
    expect(wrapper.get('section').text()).toContain('银戒指 × 1');
    await click('拒绝赠礼');
    await at('拒绝赠礼');
    expect(wrapper.get('section').text()).toContain('背包为空');
    wrapper.unmount();
    wrapper = create();
    await at('拒绝赠礼');
    expect(wrapper.get('section').text()).toContain('银戒指 × 1');
    await click('回退一楼');
    await at('第 1 楼');
    expect(wrapper.findAll('nav button')).toHaveLength(4);
    await wrapper
      .findAll('nav button')
      .find((el) => el.text().includes('收下戒指'))!
      .trigger('click');
    await at('第 2 楼 · 收下戒指');
    expect(wrapper.get('section').text()).toContain('背包为空');
  } finally {
    wrapper.unmount();
  }
});
