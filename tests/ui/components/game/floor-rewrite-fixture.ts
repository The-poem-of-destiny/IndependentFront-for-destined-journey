import { createPinia } from 'pinia';
import { vi } from 'vitest';
import { defineComponent, h, shallowRef, type Component } from 'vue';
import { mount } from '@vue/test-utils';
import type { Floor } from '@engine/turn/floor-store';
import { provideFloorUI, type FloorUI } from '@ui/lib/floor-ui';

// 两个面板共用一份原卡快照，重铸只能填入行动框。
export function rewriteFixture() {
  const sword = {
    类型: '武器',
    品质: '稀有',
    位置: '武器',
    描述: '锋利长剑',
    效果: { 斩击: '攻击力+30' },
    标签: ['双手'],
  };
  const potion = {
    类型: '消耗品',
    品质: '普通',
    数量: 3,
    描述: '回血药水',
    效果: { 恢复: '生命值+10' },
  };
  const npc = {
    等级: 5,
    在场: true,
    种族: '人族',
    职业: ['剑士'],
    背包: { 草药: { 类型: '材料', 数量: 2, 品质: '普通', 描述: '野外采的草药' } },
    装备: { 精铁剑: { ...sword, 描述: '精铁锻造的长剑', 效果: { 斩击: '攻击力+25' } } },
    技能: {
      斩击: {
        类型: '主动',
        品质: '史诗',
        消耗: '5 SP',
        描述: '挥剑斩击',
        效果: { 灼烧: '每回合造成伤害' },
      },
    },
  };
  const stat = {
    主角: {
      等级: 8,
      金钱: 500,
      职业: ['术士'],
      生命层级: '英雄',
      背包: { 生命药水: potion, 精铁长剑: { ...sword, 数量: 1, 描述: '备用剑' } },
      装备: { 精铁长剑: sword },
      技能: {
        火球术: {
          类型: '主动',
          描述: '掷出火球',
          消耗: '10 MP',
          标签: ['范围'],
          效果: { 伤害: '10 点火焰伤害' },
        },
        血祭: { 类型: '被动', 描述: '以血换力', 消耗: '一缕寿元', 效果: { 增益: '力量+10' } },
      },
    },
    关系列表: { 苏婉: npc, 向导: structuredClone(npc) },
    命运点数: 3,
  };
  const opening: Floor = {
    id: '0',
    saveId: '重铸测试',
    parentId: null,
    data: {
      contentId: '测试',
      stat,
      runtime: {},
      text: '开场',
      input: '',
      raw: '',
      operations: [],
    },
  };
  const current = shallowRef(opening);
  const edit = vi.fn<FloorUI['edit']>();
  const fill = vi.fn<FloorUI['fill']>();
  const floor: FloorUI = {
    saveId: opening.saveId,
    rules: undefined,
    meta: {},
    notes: {},
    blocked: false,
    target: '',
    view: undefined,
    creation: {
      name: '理查德',
      persona: '{}',
      openingPrompt: '出发',
      characters: [],
      disabledCharacters: [],
      extraEntries: [],
    },
    get active() {
      return current.value;
    },
    get floorId() {
      return current.value.id;
    },
    get stat() {
      return current.value.data.stat;
    },
    edit,
    gift: vi.fn(),
    open: vi.fn(),
    close: vi.fn(),
    fill,
    annotate: vi.fn(),
    readFloor: vi.fn(),
    checkout: vi.fn(),
    rollback: vi.fn(),
    locate: vi.fn(),
  };
  function panel(component: Component) {
    return mount(
      defineComponent({
        setup() {
          provideFloorUI(floor);
          return () => h(component);
        },
      }),
      { global: { plugins: [createPinia()], stubs: { teleport: true } } },
    );
  }
  return { current, edit, fill, opening, panel, source: structuredClone(stat) };
}
