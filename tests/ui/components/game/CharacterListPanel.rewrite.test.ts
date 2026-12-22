// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { flushPromises, enableAutoUnmount } from '@vue/test-utils';
import { rewriteFixture } from './floor-rewrite-fixture';
import CharacterListPanel from '@ui/components/game/CharacterListPanel.vue';

const mockUi = { toast: vi.fn() };
vi.mock('@ui/stores/game-store', () => ({ useGameStore: () => ({}) }));
vi.mock('@ui/stores/ui-store', () => ({ useUIStore: () => mockUi }));
vi.mock('@ui/stores/asset-store', () => ({
  useAssetStore: () => ({
    assets: [],
    assetUrl: vi.fn(async () => null),
    releaseAssetUrl: vi.fn(),
  }),
}));
beforeEach(() => {
  vi.clearAllMocks();
});
enableAutoUnmount(afterEach);
async function open(tab: string) {
  const fixture = rewriteFixture();
  const wrapper = fixture.panel(CharacterListPanel);
  await wrapper
    .findAll('.npc-card')
    .find((c) => c.text().includes('苏婉'))!
    .trigger('click');
  await wrapper
    .findAll('.tab-row button')
    .find((b) => b.text().startsWith(tab))!
    .trigger('click');
  await flushPromises();
  return { ...fixture, wrapper };
}
describe('角色详情的原卡条目', () => {
  it('背包只展示未装备物品，装备不会混入列表', async () => {
    const { wrapper } = await open('背包');
    expect(wrapper.findAll('.equip-card')).toHaveLength(1);
    expect(wrapper.get('.equip-card').text()).toContain('草药');
    expect(wrapper.get('.equip-card').text()).not.toContain('精铁剑');
  });
  it('技能与主角共用详情，展示品质和效果', async () => {
    const { wrapper } = await open('技能');
    expect(wrapper.get('.d-quality').text()).toBe('史诗');
    expect(wrapper.get('.fx-name').text()).toBe('灼烧');
    expect(wrapper.get('.fx-desc').text()).toBe('每回合造成伤害');
  });
  it.each([
    ['装备', '精铁剑'],
    ['技能', '斩击'],
    ['背包', '草药'],
  ] as const)(
    '在%s里重铸%s只改选中的角色，保留其他区、角色、旧楼和未指定字段',
    async (group, name) => {
      const { wrapper, source, data, edit, ask, request, current } = await open(group);
      const previous = source.关系列表.苏婉[group];
      const before = Object.values(previous)[0];
      expect(wrapper.get('.d-desc').text()).toBe(before.描述);
      await wrapper.get('.rewrite-btn').trigger('click');
      const prompt = '保留效果，说明改为新版。';
      await wrapper.get('.rewrite-desc').setValue(prompt);
      await wrapper.get('.rewrite-confirm').trigger('click');
      await flushPromises();
      expect(ask).toHaveBeenCalledOnce();
      expect(request()).toEqual({
        持有者: '苏婉',
        等级: 5,
        职业: ['剑士'],
        分区: group,
        名称: name,
        当前条目: before,
        重铸要求: prompt,
      });
      expect(edit).toHaveBeenCalledOnce();
      expect(current.value.parentId).toBe('0');
      expect(data().关系列表.苏婉).toEqual({
        ...source.关系列表.苏婉,
        [group]: { [name]: { ...before, 描述: '重铸后的描述' } },
      });
      expect(data().关系列表.向导).toEqual(source.关系列表.向导);
      expect(data().主角).toEqual(source.主角);
      expect(wrapper.get('.npc-card.selected').text()).toContain('苏婉');
      expect(wrapper.get('.d-desc').text()).toBe('重铸后的描述');
      expect(wrapper.find('.rewrite-body').exists()).toBe(false);
      expect(mockUi.toast).toHaveBeenCalledWith(expect.stringContaining(name), 'success');
    },
  );
  it('原卡拒绝修改时保留输入与旧条目，不误报重铸成功', async () => {
    const { wrapper, edit, current, opening } = await open('技能');
    edit.mockRejectedValueOnce(new Error('原卡无法保存修改'));
    await wrapper.get('.rewrite-btn').trigger('click');
    await wrapper.get('.rewrite-desc').setValue('斩击伤害类型错了');
    await wrapper.get('.rewrite-confirm').trigger('click');
    await flushPromises();
    expect(mockUi.toast).toHaveBeenCalledWith('原卡无法保存修改', 'error');
    expect(current.value).toBe(opening);
    expect(wrapper.get('textarea').element.value).toBe('斩击伤害类型错了');
    expect(wrapper.get('.d-desc').text()).toBe('挥剑斩击');
  });
  it.each(['切换人物', '切换分区', '取消重铸'])(
    '%s 时取消旧请求，不会改到另一条目',
    async (action) => {
      const { wrapper, ask, edit } = await open('技能');
      let resolve!: (text: string) => void;
      ask.mockImplementationOnce(
        () =>
          new Promise((done) => {
            resolve = done;
          }),
      );
      await wrapper.get('.rewrite-btn').trigger('click');
      await wrapper.get('.rewrite-confirm').trigger('click');
      if (action === '切换人物')
        await wrapper
          .findAll('.npc-card')
          .find((c) => c.text().includes('向导'))!
          .trigger('click');
      else if (action === '切换分区')
        await wrapper
          .findAll('.tab-row button')
          .find((b) => b.text().startsWith('背包'))!
          .trigger('click');
      else await wrapper.get('.rewrite-btn').trigger('click');
      expect(wrapper.find('.rewrite-body').exists()).toBe(false);
      expect(ask.mock.calls[0][2]?.aborted).toBe(true);
      resolve(JSON.stringify({ 描述: '迟到的回复' }));
      await flushPromises();
      expect(edit).not.toHaveBeenCalled();
      expect(mockUi.toast).not.toHaveBeenCalled();
    },
  );
});
