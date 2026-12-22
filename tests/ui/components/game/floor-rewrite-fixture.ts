import { createPinia } from 'pinia';
import { vi } from 'vitest';
import { defineComponent, h, shallowRef, type Component } from 'vue';
import { mount } from '@vue/test-utils';
import { applyFloorEdit } from '@engine/turn/actions';
import type { Floor } from '@engine/turn/floor-store';
import type { ReplayRules } from '@engine/turn/replay';
import { provideFloorUI, type FloorUI } from '@ui/lib/floor-ui';

// 两种入口走同一份原卡快照和新引擎的本地编辑，网络边界仅返回可控文本。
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
  const rules: ReplayRules = {
    initial: stat,
    plan: { version: '测试' },
    opening: '',
    contentId: '测试',
    normalize: (data) => data,
    apply: (data) => ({ stat: data, runtime: {}, warnings: [] }),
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
  const ask = vi.fn<FloorUI['ask']>(async () => JSON.stringify({ 描述: '重铸后的描述' }));
  const edit = vi.fn<FloorUI['edit']>(async (label, change) => {
    const data = applyFloorEdit(rules, current.value.data, label, change, 0);
    if (data)
      current.value = {
        saveId: opening.saveId,
        id: String(+current.value.id + 1),
        parentId: current.value.id,
        data,
      };
  });
  const floor: FloorUI = {
    saveId: opening.saveId,
    rules,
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
    ask,
    edit,
    act: vi.fn(),
    gift: vi.fn(),
    open: vi.fn(),
    close: vi.fn(),
    fill: vi.fn(),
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
  return {
    current,
    ask,
    edit,
    opening,
    panel,
    source: stat,
    data: () => floor.stat as typeof stat,
    request: () => JSON.parse(ask.mock.calls[0][1]),
  };
}
