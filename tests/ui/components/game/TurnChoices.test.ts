// @vitest-environment jsdom
import { mount } from '@vue/test-utils';
import { beforeEach, expect, it } from 'vitest';
import TurnChoices from '../../../../src/ui/components/game/TurnChoices.vue';

const items = [{ text: '向导问路', tag: '【交谈】' }, { text: '绕行' }, '<b>文字</b>'];
const create = () =>
  mount(TurnChoices, { props: { input: '', items, disabled: false, canRequest: true } });
beforeEach(() => localStorage.removeItem('turn-choice-settings-v1'));
it('默认去掉标签只填入，保留手写前缀，可追加、只读和显式直发', async () => {
  const panel = create();
  const mode = panel.get('select[aria-label="选择行动后的操作"]');
  const act = async (i: number) => panel.findAll('button')[i].trigger('click');
  expect(panel.find('b').exists()).toBe(false);
  await act(0);
  expect(panel.emitted('pick')?.[0]).toEqual(['向导问路', false]);
  await panel.setProps({ input: '先停下\n向导问路' });
  await act(1);
  expect(panel.emitted('pick')?.[1]).toEqual(['先停下\n绕行', false]);
  await panel.get('input').setValue(true);
  await panel.setProps({ input: '停下  ' });
  await mode.setValue('append');
  await act(0);
  expect(panel.emitted('pick')?.[2]).toEqual(['停下\n【交谈】 向导问路', false]);
  await mode.setValue('readonly');
  await act(0);
  expect(panel.emitted('pick')).toHaveLength(3);
  await mode.setValue('direct');
  await act(0);
  expect(panel.emitted('pick')?.[3]).toEqual(['【交谈】 向导问路', true]);
  await panel.setProps({ canRequest: false });
  await act(0);
  expect(panel.emitted('pick')).toHaveLength(4);
  panel.unmount();
  const next = create();
  expect(next.get<HTMLSelectElement>('select').element.value).toBe('direct');
  expect(next.emitted('pick')).toBeUndefined();
  next.unmount();
});
it('被分级隐藏的文本不会从选项带回输入框', async () => {
  const panel = create();
  await panel.setProps({
    items: [{ text: '行动<nsfw>隐藏</nsfw>' }, { text: '<nsfw>全部隐藏</nsfw>' }],
  });
  expect(panel.findAll('button')).toHaveLength(1);
  await panel.get('button').trigger('click');
  expect(panel.emitted('pick')?.[0]).toEqual(['行动', false]);
  panel.unmount();
});
