// @vitest-environment jsdom
import { mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { nextTick } from 'vue';
import { expect, it } from 'vitest';
import TurnInspector from '../../../../src/ui/components/game/TurnInspector.vue';
import { useSettingsStore } from '../../../../src/ui/stores/settings-store';
import type { FloorData } from '../../../../src/core/turn/floor-store';

function fixture(): FloorData {
  return {
    contentId: '样本',
    input: '交出银戒指',
    text: '她收起了戒指。',
    raw: '回复原文<nsfw>净版省略</nsfw><script>未执行</script>',
    operations: [],
    stat: {
      主角: {
        生命值: { 当前: 0, 上限: { _基础: 10, 额外: 3 } },
        法力值: { 当前: 2, 上限: { _基础: 10 } },
        金钱: 0,
        背包: { 隐藏物品: { _隐藏: true, 数量: 1 } },
      },
      关系列表: {
        同行者: { 好感度: 0, 在场: true, 命定契约: false, 背包: { 银戒指: { 数量: 1 } } },
        隐藏人物: { _隐藏: true },
      },
    },
    runtime: {
      kind: 'story',
      warnings: ['结算明细'],
      changes: [
        { path: '/主角/背包/银戒指', before: { 数量: 1 } },
        { path: '/关系列表/同行者/背包/银戒指', after: { 数量: 1 } },
        { path: '/主角/背包/隐藏物品/数量', before: 2, after: 1 },
        { path: '/关系列表/隐藏人物/好感度', before: 2, after: 1 },
      ],
      request: {
        messages: [
          { role: 'system', content: '内部资料' },
          { role: 'user', content: '交出银戒指' },
        ],
      },
      metrics: { mainRequests: 1, backgroundRequests: 0, usage: { inputTokens: 87 } },
      sources: {
        omittedMessages: 0,
        sources: [{ ids: ['lore.42'], estimatedTokens: 7 }, { ids: ['input'] }],
      },
    },
  };
}

function open(panel: '角色' | '记录') {
  setActivePinia(createPinia());
  return mount(TurnInspector, { props: { panel, floor: fixture() } });
}

it('资源按原卡合计，不补未知；同时显示持有礼物的人、在场和契约', () => {
  const wrapper = open('角色');
  const text = wrapper.text();
  expect(text).toContain('0 / 13');
  expect(text).toContain('2 / —');
  expect(text).toContain('在场 · 未契约');
  expect(wrapper.get('.person').text()).toContain('银戒指 × 1');
  expect(text).not.toContain('隐藏');
  wrapper.unmount();
});

it('公开变化列出赠礼两端，隐藏条目和调试原文不进入页面', () => {
  const wrapper = open('记录');
  const text = wrapper.text();
  expect(text).toContain('主角 · 背包 · 银戒指');
  expect(text).toContain('关系列表 · 同行者 · 背包 · 银戒指');
  expect(text).toContain('× 1 → 无');
  expect(text).toContain('无 → × 1');
  expect(text).not.toMatch(/隐藏|内部资料|回复原文|结算明细/);
  expect(wrapper.find('button').exists()).toBe(false);
  wrapper.unmount();
});

it('开发者模式按条读取输入来源，区分零和未知，用纯文本展示原文，关闭时立即卸载', async () => {
  const wrapper = open('记录');
  const settings = useSettingsStore().settings;
  settings.developerMode = true;
  await nextTick();
  const reveal = (name: string) =>
    wrapper
      .findAll('button')
      .find((button) => button.text().includes(name))!
      .trigger('click');
  expect(wrapper.text()).toContain('1 / 0');
  expect(wrapper.text()).toContain('87 / —');
  await reveal('导出当前分支脱敏统计');
  expect(wrapper.emitted('report')).toHaveLength(1);
  await reveal('模型输入');
  expect(wrapper.text()).toContain('lore.42');
  expect(wrapper.get('pre').text()).toBe('内部资料');
  await wrapper.get('select').setValue('1');
  expect(wrapper.get('pre').text()).toBe('交出银戒指');
  await reveal('原始回复');
  expect(wrapper.text()).toContain('回复原文');
  expect(wrapper.text()).not.toContain('净版省略');
  expect(wrapper.find('script').exists()).toBe(false);
  settings.developerMode = false;
  await nextTick();
  expect(wrapper.find('pre').exists()).toBe(false);
  wrapper.unmount();
});
