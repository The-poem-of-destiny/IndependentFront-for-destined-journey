/** @vitest-environment jsdom */
import Dexie from 'dexie';
import { afterEach, expect, it, vi } from 'vitest';
import { createPinia } from 'pinia';
import { defineComponent, h, shallowReactive } from 'vue';
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { FloorStore, type FloorData } from '@engine/turn/floor-store';
import { TurnSession } from '@engine/turn/session';
import type { LocalAction } from '@engine/turn/actions';
import { provideFloorUI, type FloorUI } from '@ui/lib/floor-ui';
import CombatPanel from '@ui/components/game/combat/CombatPanel.vue';

// 面板暂时不挂载，单独验证恢复开关后原有的交互。
vi.mock('@engine/turn/actions/combat', async (load) => ({
  ...(await load<typeof import('@engine/turn/actions/combat')>()),
  LOCAL_COMBAT_ENABLED: true,
}));

enableAutoUnmount(afterEach);

function fixture(): FloorData {
  const person = {
    生命层级: '第一层级/普通',
    等级: 5,
    属性: { 力量: 5, 敏捷: 5, 体质: 5, 智力: 5, 精神: 5 },
    生命值: { 当前: 350, 上限: { _基础: 400, 额外: 0 } },
    体力值: { 当前: 20, 上限: { _基础: 30, 额外: 0 } },
    位置: '门外',
    装备: {},
    技能: {},
    背包: {},
  };
  return {
    stat: {
      世界: { 地点: '城门外' },
      主角: {
        ...structuredClone(person),
        技能: {
          试斩: {
            类型: '主动',
            消耗: '攻击: 10 SP',
            标签: ['力量', '单体', '伤害', '威力: 70'],
            效果: { 斩击: '造成物理伤害' },
          },
          连击: { 类型: '主动', 消耗: '攻击: 30 SP', 标签: ['多段'] },
          不显示: { 类型: '主动', _隐藏: true },
        },
      },
      关系列表: {
        甲: { ...person, 在场: true },
        乙: { ...person, 在场: true, 状态效果: { 护盾: { 类型: '增益', 剩余时间: '本轮' } } },
        丙: { ...person, 在场: false },
        隐藏角色: { ...person, 在场: true, _隐藏: true },
      },
    },
    runtime: { messageId: 4 },
    text: '来人拔剑。<think>内部内容</think>',
    raw: '私有资料',
    contentId: '测试',
    input: '',
    operations: [],
  };
}

async function setup(data: FloorData) {
  const name = 'floor-combat-' + crypto.randomUUID();
  const db = new FloorStore(name);
  await db.start('战斗测试', data);
  const session = new TurnSession(db, {
    contentId: '测试',
    initial: {},
    opening: '',
    plan: { version: '1' },
    normalize: structuredClone,
    apply: (stat, _before, runtime) => ({ stat, runtime, warnings: [] }),
  });
  const load = async () => (await db.branch('战斗测试'))!;
  const floor = shallowReactive({
    saveId: '战斗测试',
    view: await load(),
    get active() {
      return this.view.floor;
    },
    get floorId() {
      return this.view.floor.id;
    },
    blocked: false,
    fill: vi.fn(() => floor.close()),
    close: vi.fn(),
    act: vi.fn(async (action: LocalAction) => {
      await session.local(floor.saveId, floor.view.head, action);
      floor.view = await load();
    }),
    checkout: vi.fn(async (id: string) => {
      await db.checkout(floor.saveId, floor.view.head, id);
      floor.view = await load();
    }),
  });
  const wrapper = mount(
    defineComponent({
      setup() {
        provideFloorUI(floor as unknown as FloorUI);
        return () => h(CombatPanel);
      },
    }),
    { attachTo: document.body, global: { plugins: [createPinia()], stubs: { teleport: true } } },
  );
  const pick = (label: string) =>
    wrapper
      .findAll('button')
      .find((node) => node.text().includes(label))!
      .trigger('click');
  return {
    floor,
    session,
    load,
    wrapper,
    pick,
    cleanup: async () => {
      db.close();
      await Dexie.delete(name);
    },
  };
}

it('攻击后编辑人设，战报和行动占用仍在，不能误撤编辑；切回攻击楼可以撤回', async ({
  onTestFinished,
}) => {
  const { floor, session, load, wrapper, pick, cleanup } = await setup(fixture());
  onTestFinished(cleanup);
  await floor.act({ kind: 'attack', target: '甲', skill: '试斩' });
  const attackId = floor.floorId;
  expect(wrapper.text()).toContain('撤回攻击');
  await session.edit(floor.saveId, floor.view.head, '修改人设', (draft) => {
    draft.meta.persona = '旅人';
  });
  floor.view = await load();
  await flushPromises();
  expect(wrapper.text()).toContain('本轮已攻击');
  expect(wrapper.text()).not.toContain('撤回攻击');
  expect(floor.active.data.runtime.meta).toMatchObject({ persona: '旅人' });
  await floor.checkout(attackId);
  await pick('撤回攻击');
  await pick('确认撤回');
  await vi.waitFor(() => expect(floor.floorId).toBe('0'));
});

it('按当楼目标和技能结算一次，保存资源扣除与战报，确认撤回恢复父楼', async ({ onTestFinished }) => {
  const { floor, wrapper, pick, cleanup } = await setup(fixture());
  onTestFinished(cleanup);
  const select = wrapper.get('[aria-label="攻击目标"]');
  expect(select.text()).toContain('甲');
  expect(wrapper.text()).not.toMatch(/丙|不显示|隐藏角色|私有资料|内部内容|NaN/);
  expect(wrapper.text()).toContain('护盾');
  expect(wrapper.text()).toContain('攻击: 10 SP');
  await select.setValue('甲');
  await pick('试斩');
  await pick('结算攻击');
  await vi.waitFor(() => expect(floor.floorId).not.toBe('0'));
  expect(floor.act).toHaveBeenCalledWith({ kind: 'attack', target: '甲', skill: '试斩' });
  expect(floor.active.data.stat).toMatchObject({
    主角: { 体力值: { 当前: 10 }, 生命值: { 当前: 350 } },
  });
  expect(wrapper.text()).toContain('消耗 10SP');
  expect(wrapper.text()).toContain('本轮已攻击');
  await wrapper.get('[aria-label="攻击目标"]').setValue('甲');
  await pick('普通攻击');
  expect(wrapper.get<HTMLButtonElement>('.planner-send').element.disabled).toBe(true);
  expect(floor.act).toHaveBeenCalledTimes(1);
  await pick('撤回攻击');
  await pick('确认撤回');
  await vi.waitFor(() => expect(floor.floorId).toBe('0'));
  expect(floor.active.data.stat).toMatchObject({ 主角: { 体力值: { 当前: 20 } } });
});

it('复合技能未结算时保留选择，写入行动只填正文，不重复扣费', async ({ onTestFinished }) => {
  const { floor, wrapper, pick, cleanup } = await setup(fixture());
  onTestFinished(cleanup);
  await wrapper.get('[aria-label="攻击目标"]').setValue('甲');
  await pick('连击');
  await pick('结算攻击');
  await vi.waitFor(() => expect(wrapper.get('[role="alert"]').text()).toContain('未结算攻击'));
  expect(floor.floorId).toBe('0');
  await pick('写入行动');
  expect(floor.fill).toHaveBeenCalledWith(expect.stringMatching(/连击.*甲/));
  expect(floor.close).toHaveBeenCalledOnce();
  expect(floor.act).toHaveBeenCalledOnce();
});

it('无目标和待处理草稿保留明确提示，解除锁定后组合动作只回填，Esc 能关闭', async ({
  onTestFinished,
}) => {
  const data = fixture();
  data.stat.关系列表 = {};
  const { floor, wrapper, pick, cleanup } = await setup(data);
  onTestFinished(cleanup);
  expect(wrapper.text()).toContain('当前没有在场人物');
  floor.blocked = true;
  await flushPromises();
  expect(wrapper.text()).toContain('草稿');
  expect(wrapper.get<HTMLTextAreaElement>('textarea').element.disabled).toBe(true);
  floor.blocked = false;
  await flushPromises();
  await pick('移动');
  await wrapper.get('textarea').setValue('退到树后');
  await pick('写入行动');
  expect(floor.fill).toHaveBeenCalledWith(expect.stringMatching(/移动.*退到树后/));
  expect(floor.act).not.toHaveBeenCalled();
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  expect(floor.close).toHaveBeenCalledTimes(2);
});

it('主角在 stat.主角.姓名 中改名后，楼层战斗面板优先显示改名后的姓名', async ({
  onTestFinished,
}) => {
  const data = fixture();
  (data.stat.主角 as Record<string, unknown>).姓名 = '改名后的主角';
  const { wrapper, cleanup } = await setup(data);
  onTestFinished(cleanup);
  expect(wrapper.text()).toContain('改名后的主角');
});
