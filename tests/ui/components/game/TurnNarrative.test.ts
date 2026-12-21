// @vitest-environment jsdom
import { mount } from '@vue/test-utils';
import { expect, it } from 'vitest';
import TurnNarrative from '@ui/components/game/TurnNarrative.vue';

it('原卡面板仅渲染文本和内置组件，流式片段补齐后显示后文', async () => {
  const text =
    '<item_info><style>.a{color:red}</style><img src="https://example.invalid/img"><script>不展示</script>物品</item_info>';
  const page = mount(TurnNarrative, {
    props: { text: text + '<style>未完成', streaming: true },
    global: { stubs: { ActionPanel: { props: ['raw'], template: '<aside>{{raw}}</aside>' } } },
  });
  expect(page.text()).not.toMatch(/不展示|未完成|color|example/);
  expect(page.get('section').text()).toContain('物品');
  await page.setProps({
    text: text + '<action_info>{检定}\n|结果: 成功|</action_info><b>正文</b>&lt;img src=x&gt;',
    streaming: false,
  });
  expect(page.get('aside').text()).toBe('{检定}\n|结果: 成功|');
  expect(page.text()).toContain('正文<img src=x>');
  expect(page.find('img,script,style,b,iframe').exists()).toBe(false);
  page.unmount();
});
