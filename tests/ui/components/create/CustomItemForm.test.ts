/**
 * CustomItemForm — 超支提示、分类编辑及连续新建
 *
 * @vitest-environment jsdom
 */
import { describe, it, expect, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { getCreateCustomItems, getDatabase } from '@engine/persistence/database';
import { buildStartingStat } from '@engine/turn/starting-stat';
import { useCreateStore } from '@ui/stores/create-store';
import CreateStepSelections from '@ui/components/create/CreateStepSelections.vue';
import { mount } from '@vue/test-utils';
import { defineComponent, h } from 'vue';
import CustomItemForm from '../../../../src/ui/components/create/CustomItemForm.vue';

const AppModalStub = defineComponent({
  name: 'AppModal',
  props: { open: Boolean },
  setup(_props, { slots }) {
    return () => h('div', [slots.header?.(), slots.default?.(), slots.footer?.()]);
  },
});

function mountForm(props: Record<string, unknown>) {
  return mount(CustomItemForm, {
    props: { visible: true, ...props },
    global: { stubs: { AppModal: AppModalStub } },
  });
}

describe('CustomItemForm — 超支提示', () => {
  it('消耗未超出可用点数时不提示', () => {
    const wrapper = mountForm({ availablePoints: 50 });
    expect(wrapper.find('.overspend-hint').exists()).toBe(false);
  });

  it('★ 消耗超出可用点数时写出保存后超支多少', () => {
    const wrapper = mountForm({ availablePoints: 30 }); // 默认消耗 50
    expect(wrapper.find('.overspend-hint').text()).toContain('超支 20 点');
  });

  it('未提供可用点数时不提示', () => {
    const wrapper = mountForm({});
    expect(wrapper.find('.overspend-hint').exists()).toBe(false);
  });
});

describe('CustomItemForm — 保存到我的自定义库', () => {
  const custom = {
    id: 'custom_skill_aaaa0001',
    name: '自制火花',
    category: 'skill' as const,
    type: '主动',
    rarity: 'common' as const,
    tag: [],
    effect: {},
    description: '一点火花',
    cost: 10,
  };

  async function clickSave(wrapper: ReturnType<typeof mountForm>) {
    const btn = wrapper.findAll('button').find((b) => b.text() === '确认添加')!;
    await btn.trigger('click');
  }

  it('新建时默认不勾选，保存 emit toLibrary: false', async () => {
    const wrapper = mountForm({});
    const checkbox = wrapper.find('.library-checkbox');
    expect(checkbox.exists()).toBe(true);
    expect((checkbox.element as HTMLInputElement).checked).toBe(false);
    await wrapper.find('.form-input').setValue('新技能');
    await clickSave(wrapper);
    const saved = wrapper.emitted('save')?.[0];
    expect(saved?.[1]).toEqual({ toLibrary: false });
  });

  it('★ 勾选后保存 emit toLibrary: true', async () => {
    const wrapper = mountForm({});
    await wrapper.find('.form-input').setValue('新技能');
    await wrapper.find('.library-checkbox').setValue(true);
    await clickSave(wrapper);
    expect(wrapper.emitted('save')?.[0]?.[1]).toEqual({ toLibrary: true });
  });

  it('★ 编辑已在库中的条目：inLibrary 让勾选初始为真', async () => {
    const wrapper = mountForm({ editItem: custom, inLibrary: true });
    expect((wrapper.find('.library-checkbox').element as HTMLInputElement).checked).toBe(true);
    await clickSave(wrapper);
    const saved = wrapper.emitted('save')?.[0];
    expect(saved?.[0]).toMatchObject({ id: custom.id, name: custom.name });
    expect(saved?.[1]).toEqual({ toLibrary: true });
  });

  it('编辑不在库中的条目：勾选初始为假', () => {
    const wrapper = mountForm({ editItem: custom, inLibrary: false });
    expect((wrapper.find('.library-checkbox').element as HTMLInputElement).checked).toBe(false);
  });

  it('编辑目录条目（非 custom_ id）时不提供存库选项，emit toLibrary: false', async () => {
    const wrapper = mountForm({ editItem: { ...custom, id: 's_主动_火花' }, inLibrary: false });
    expect(wrapper.find('.library-checkbox').exists()).toBe(false);
    await clickSave(wrapper);
    expect(wrapper.emitted('save')?.[0]?.[1]).toEqual({ toLibrary: false });
  });
});

describe('自定义条目的编辑和连续新建', () => {
  it.each([
    ['equipment', '饰品', '装备'],
    ['item', '材料', '道具'],
    ['skill', '被动', '技能'],
  ])('编辑 %s 时锁定分类并保留子类型、数量和原 ID', async (category, type, label) => {
    const editItem = {
      id: 'custom_' + category + '_a',
      name: '原名',
      category,
      type,
      cost: 30,
      quantity: category === 'item' ? 3 : undefined,
    };
    const wrapper = mountForm({ editItem, inLibrary: true });
    for (const button of wrapper.findAll('.cat-row button')) {
      expect((button.element as HTMLButtonElement).disabled).toBe(button.text() !== label);
      await button.trigger('click');
    }
    await wrapper.get('.form-input').setValue('改名');
    await wrapper.get('.form-footer .btn-primary').trigger('click');
    expect(wrapper.emitted('save')?.[0]).toEqual([
      expect.objectContaining({ ...editItem, name: '改名' }),
      { toLibrary: true },
    ]);
  });

  it('取消编辑后重新打开新建，清掉输入、属性和勾选', async () => {
    const wrapper = mountForm({
      editItem: {
        id: 'custom_equipment_a',
        category: 'equipment',
        name: '木剑',
        type: '武器',
        tag: ['旧标签'],
        effect: { 力量: '+1' },
        stats: { atk: 9 },
        cost: 20,
      },
      inLibrary: true,
    });
    await wrapper.get('.form-input').setValue('取消稿');
    await wrapper.get('.tag-row input').setValue('未确认');
    await wrapper.get('.effect-row input').setValue('未添加');
    await wrapper.get('.form-footer .btn-ghost').trigger('click');
    expect(wrapper.emitted('save')).toBeUndefined();
    await wrapper.setProps({ visible: false, editItem: null, inLibrary: false });
    await wrapper.setProps({ visible: true });
    for (const selector of ['.form-input', '.tag-row input', '.effect-row input', '.stat-input']) {
      expect(wrapper.get<HTMLInputElement>(selector).element.value).toBe('');
    }
    expect(wrapper.findAll('.chip')).toHaveLength(0);
    expect(wrapper.get<HTMLInputElement>('.library-checkbox').element.checked).toBe(false);
    expect(wrapper.get<HTMLInputElement>('.stepper-input').element.value).toBe('50');
  });

  it('连续新建道具及技能时，选择、点数、库副本和初始楼层使用对应分类的子类型', async () => {
    setActivePinia(createPinia());
    const store = useCreateStore();
    const wrapper = mount(CreateStepSelections, { global: { stubs: { AppModal: AppModalStub } } });
    try {
      const create = async (name: string, category?: string, quantity?: number) => {
        await wrapper.get('.cat-extra button').trigger('click');
        if (category)
          await wrapper
            .findAll('.cat-row button')
            .find((b) => b.text() === category)!
            .trigger('click');
        await wrapper.get('.custom-form .form-input').setValue(name);
        if (quantity) await wrapper.findAll('.stepper-input')[1].setValue(quantity);
        await wrapper.get('.library-checkbox').setValue(true);
        await wrapper.get('.form-footer .btn-primary').trigger('click');
        await vi.waitFor(async () =>
          expect((await getCreateCustomItems()).some((r) => r.name === name)).toBe(true),
        );
      };
      await create('草药', '道具', 3);
      await create('药水');
      await create('照明', '技能');
      await create('疾行');
      expect(store.itemCost).toBe(200);
      expect(store.skillCost).toBe(100);
      const rows = await getCreateCustomItems();
      expect(rows).toHaveLength(4);
      expect(rows.find((r) => r.name === '药水')?.data).toMatchObject({
        category: 'item',
        type: '消耗品',
        quantity: 1,
      });
      expect(rows.find((r) => r.name === '疾行')?.data).toMatchObject({
        category: 'skill',
        type: '主动',
      });
      // 已选道具编辑后按原 ID 更新，连同库副本和点数一起核对。
      const id = store.selectedItems[0].id;
      await wrapper.get('.selected-item .edit-btn').trigger('click');
      await wrapper.get('.cat-row button').trigger('click');
      await wrapper.get('.custom-form .form-input').setValue('蒲草');
      await wrapper.get('.form-select').setValue('材料');
      await wrapper.findAll('.stepper-input')[0].setValue(10);
      await wrapper.get('.form-footer .btn-primary').trigger('click');
      expect(store.selectedItems).toHaveLength(2);
      expect(store.itemCost).toBe(80);
      await vi.waitFor(async () => {
        const updated = await getCreateCustomItems();
        expect(updated).toHaveLength(4);
        expect(updated.find((r) => r.id === id)?.data).toMatchObject({
          category: 'item',
          name: '蒲草',
          type: '材料',
          quantity: 3,
          cost: 10,
        });
      });
      const stat = buildStartingStat(
        {
          initial: {},
          normalize: structuredClone,
          contentId: '测试',
          opening: '',
          plan: { version: '1' },
          apply: (stat, _previous, runtime) => ({ stat, runtime, warnings: [] }),
        },
        store.buildCharacterState('自定义'),
        0,
        {
          loadout: { equipments: [], items: store.selectedItems, skills: store.selectedSkills },
        },
      );
      expect(stat.主角).toMatchObject({
        背包: { 蒲草: { 类型: '材料', 数量: 3 }, 药水: { 类型: '消耗品', 数量: 1 } },
        技能: { 照明: { 类型: '主动' }, 疾行: { 类型: '主动' } },
      });
    } finally {
      wrapper.unmount();
      await getDatabase().createCustomItems.clear();
    }
  });
});
