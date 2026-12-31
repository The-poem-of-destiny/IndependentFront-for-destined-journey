/** @vitest-environment jsdom */
import 'fake-indexeddb/auto';
import { createPinia } from 'pinia';
import { nextTick, reactive } from 'vue';
import { enableAutoUnmount, mount } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createCombatState } from '@engine/combat/sandbox/state';
import type { FloorBattle } from '@ui/components/game/combat/floor-battle';
import CombatPanel from '@ui/components/game/combat/CombatPanel.vue';
import { ownModalFocus } from '@ui/lib/modal-focus';

enableAutoUnmount(afterEach);

function fixture(
  phase: FloorBattle['phase'] = 'setup',
  saved?: Pick<FloorBattle, 'state' | 'flow'>,
) {
  const state = createCombatState({
    meta: { round: 2, coordinateRange: 8, environment: '林间小路' },
    combatants: [
      { name: '游侠', side: 'ally', hp: 89, maxHp: 110, pos: 1 },
      {
        name: '骑手',
        side: 'ally',
        pos: 2,
        skills: [
          { name: '突刺', type: 'active' },
          { name: '警觉', type: 'passive' },
          { name: '坚守', type: '被动' },
        ],
      },
      { name: '守卫', side: 'enemy', pos: 7 },
    ],
  });
  const battle = reactive<FloorBattle>({
    open: true,
    minimized: false,
    hosting: false,
    phase,
    busy: false,
    roster: [
      { name: '游侠', player: true, hp: 89, maxHp: 110 },
      { name: '骑手', player: false },
      { name: '守卫', player: false },
      { name: '伤员', player: false, hp: 0, disabled: '生命值为零' },
    ],
    state,
    actor: '骑手',
    flow: [{ id: '1', role: 'assistant', round: 2, text: '双方对峙。<nsfw>隐藏信息</nsfw>' }],
    ...saved,
    act: vi.fn(),
    start: vi.fn(),
    stop: vi.fn(),
    resume: vi.fn(),
    confirm: vi.fn(),
    abandon: vi.fn(),
    restart: vi.fn(),
    minimize: vi.fn(),
    close: vi.fn(),
  });
  const wrapper = mount(CombatPanel, {
    props: { battle },
    attachTo: document.body,
    global: { plugins: [createPinia()], stubs: { teleport: true, AssetMedia: true } },
  });
  const button = (text: string) => wrapper.findAll('button').find((item) => item.text() === text)!;
  return { battle, wrapper, button };
}

describe('CombatPanel 通过楼层接口推进独立战斗', () => {
  it('阵营默认旁观，受伤角色不可选，向引擎只发选人和环境', async () => {
    const { battle, wrapper, button } = fixture();
    expect(button('开始战斗').attributes('disabled')).toBeDefined();
    expect(wrapper.get('.combat-ready-title').text()).toContain('战斗就绪');
    expect(wrapper.findAll('.combat-ready-roster')).toHaveLength(2);
    expect(
      wrapper.get('[aria-label="选择我方"] [value="伤员"]').attributes('disabled'),
    ).toBeDefined();
    expect(wrapper.text()).toContain('生命值为零');
    await wrapper.get('[aria-label="选择我方"]').setValue('骑手');
    expect(
      wrapper.get('[aria-label="选择敌方"] [value="骑手"]').attributes('disabled'),
    ).toBeDefined();
    await wrapper.get('[aria-label="选择敌方"]').setValue('守卫');
    await wrapper.get('input[maxlength="500"]').setValue(' 雨夜 ');
    await button('开始战斗').trigger('click');
    expect(battle.start).toHaveBeenCalledWith({
      allies: ['骑手'],
      enemies: ['守卫'],
      environment: '雨夜',
    });
  });

  it('允许仅与临时对手开战，禁止同名单位或主角失去行动资格时开战', async () => {
    const { battle, wrapper, button } = fixture();
    await wrapper.get('input[maxlength="60"]').setValue(' 游侠 ');
    expect(button('开始战斗').attributes('disabled')).toBeDefined();
    await wrapper.get('input[maxlength="60"]').setValue(' 灰狼 ');
    await button('开始战斗').trigger('click');
    expect(battle.start).toHaveBeenCalledWith({ allies: [], enemies: [], temporaryEnemy: '灰狼' });
    battle.roster[0]!.disabled = '生命值为零';
    await nextTick();
    expect(button('开始战斗').attributes('disabled')).toBeDefined();
  });

  it('保留原三栏、资源条、站位轴、总览和行动区，失败保留草稿，成功换轮清空', async () => {
    const { battle, wrapper, button } = fixture('active');
    expect(wrapper.findAll('.combat-unit-card')).toHaveLength(3);
    expect(wrapper.findAll('.cu-item-tag').map((item) => item.text())).toEqual([
      '主动',
      '被动',
      '被动',
    ]);
    expect(wrapper.get('.combat-planner').text()).not.toMatch(/警觉|坚守/);
    expect(wrapper.text()).not.toContain('隐藏信息');
    for (const selector of [
      '.combat-head',
      '.resbar',
      '.axis-wrap',
      '.combat-grid',
      '.combat-overview',
      '.planner-continue',
    ]) {
      expect(wrapper.find(selector).exists()).toBe(true);
    }
    expect(wrapper.findAll('.combat-col')).toHaveLength(2);
    expect(wrapper.text()).toContain('林间小路');
    await button('突刺').trigger('click');
    await wrapper.get('textarea').setValue('击落守卫的武器');
    expect(button('继续').attributes('disabled')).toBeDefined();
    await button('继续').trigger('click');
    expect(battle.act).not.toHaveBeenCalled();
    expect(battle.resume).not.toHaveBeenCalled();
    await button('提交行动').trigger('click');
    expect(battle.act).toHaveBeenCalledWith('攻击用「突刺」。击落守卫的武器');
    battle.busy = true;
    battle.hosting = true;
    await nextTick();
    expect(button('提交行动').attributes('disabled')).toBeDefined();
    await button('停止').trigger('click');
    expect(battle.stop).toHaveBeenCalledOnce();
    battle.busy = false;
    battle.hosting = false;
    battle.error = '连接中断';
    await nextTick();
    expect(wrapper.get('textarea').element.value).toBe('击落守卫的武器');
    expect(wrapper.get('[role="alert"]').text()).toContain('连接中断');
    battle.state!.meta.round++;
    await nextTick();
    expect(wrapper.get('textarea').element.value).toBe('');
    expect(wrapper.find('.acard.is-picked').exists()).toBe(false);
  });

  it('切换行动者时直接显示新角色的资源，不从上一名角色的数值滚动', async () => {
    const { battle, wrapper } = fixture('active');
    const state = battle.state!;
    Object.assign(state.units['守卫']!, { hp: 6041, maxHp: 6041 });
    state.meta.activeUnit = '守卫';
    await nextTick();
    expect(wrapper.get('.resbar .res-values').text()).toBe('6041 / 6041');
    state.meta.activeUnit = '游侠';
    await nextTick();
    expect(wrapper.get('.resbar-name').text()).toBe('游侠');
    expect(wrapper.get('.resbar .res-values').text()).toBe('89 / 110');
  });

  it('非玩家阶段可暂停后继续，收起与放弃分开，放弃须确认', async () => {
    const { battle, wrapper, button } = fixture('active');
    battle.actor = undefined;
    await nextTick();
    expect(wrapper.find('textarea').exists()).toBe(false);
    await button('继续战斗').trigger('click');
    expect(battle.resume).toHaveBeenCalledOnce();
    await wrapper.get('.combat-minimize').trigger('click');
    expect(battle.minimize).toHaveBeenCalledOnce();
    battle.minimized = true;
    battle.open = false;
    await nextTick();
    const editor = document.createElement('div');
    document.body.appendChild(editor);
    const release = ownModalFocus(editor, () => {});
    try {
      await wrapper.get('.combat-reopen').trigger('click');
      expect(wrapper.emitted('reopen')).toBeUndefined();
    } finally {
      release();
      editor.remove();
    }
    await wrapper.get('.combat-reopen').trigger('click');
    expect(wrapper.emitted('reopen')).toHaveLength(1);
    battle.minimized = false;
    battle.open = true;
    await nextTick();
    await wrapper.get('.restart-btn').trigger('click');
    expect(battle.abandon).not.toHaveBeenCalled();
    await button('放弃战斗').trigger('click');
    expect(battle.abandon).toHaveBeenCalledOnce();
  });

  it('内容分级收紧时立即隐藏全部战况和战报，只能放弃或收起', async () => {
    const { battle, wrapper, button } = fixture('active');
    battle.locked = true;
    battle.error = '当前分级下无法查看本场战斗';
    battle.state!.meta.outcome = 'ally_win';
    battle.state!.meta.summary = '不可展示的战报';
    for (const phase of ['active', 'report', 'pending'] as const) {
      battle.phase = phase;
      await nextTick();
      expect(wrapper.get('[role="alert"]').text()).toBe(battle.error);
      expect(wrapper.text()).not.toMatch(/游侠|骑手|对峙|胜利|不可展示|继续|确认|下令|停止/);
      expect(button('放弃战斗')).toBeDefined();
      expect(wrapper.find('.combat-minimize').exists()).toBe(true);
    }
  });

  it('最后一击直接进入结算，读档后仍可回看已过滤的指令、骰值和正文，不重发请求', async () => {
    const live = fixture('active');
    const { state, flow } = live.battle;
    Object.assign(state!.meta, { outcome: 'ally_win', summary: '守卫投降。', notes: '内部笔记' });
    flow.push(
      { id: '2', role: 'user', round: 2, text: '击落武器<nsfw>隐藏指令</nsfw>' },
      { id: '3', role: 'system', round: 2, text: '命中 d20 = 17<nsfw>隐藏骰值</nsfw>' },
      {
        id: '4',
        role: 'tool',
        round: 2,
        text: '内部工具',
        tool: { name: 'combat_update_unit', args: '内部参数' },
      },
      { id: '5', role: 'reasoning', round: 2, text: '内部推理' },
      { id: '6', role: 'assistant', round: 2, text: '长剑脱手落地。<nsfw>隐藏正文</nsfw>' },
    );
    live.battle.phase = 'report';
    await nextTick();

    const checkHistory = async ({ battle, wrapper }: ReturnType<typeof fixture>) => {
      expect(wrapper.get('.report-text').text()).toBe('守卫投降。');
      const toggle = wrapper.get('.battle-history-toggle');
      expect(toggle.attributes('aria-expanded')).toBe('false');
      expect(wrapper.find('.combat-messages').exists()).toBe(false);
      await toggle.trigger('click');
      expect(toggle.attributes('aria-expanded')).toBe('true');
      const history = wrapper.get('.battle-history');
      expect(history.findAll('.narr, .um-text, .sys-text').map((line) => line.text())).toEqual([
        '双方对峙。',
        '击落武器',
        '命中 d20 = 17',
        '长剑脱手落地。',
      ]);
      expect(history.find('.combat-overview').exists()).toBe(false);
      expect(wrapper.text()).not.toMatch(/内部|隐藏|combat_update_unit/);
      await toggle.trigger('click');
      expect(wrapper.find('.battle-history').exists()).toBe(false);
      expect(battle.act).not.toHaveBeenCalled();
      expect(battle.start).not.toHaveBeenCalled();
      expect(battle.resume).not.toHaveBeenCalled();
      expect(battle.confirm).not.toHaveBeenCalled();
    };
    await checkHistory(live);
    live.wrapper.unmount();
    await checkHistory(fixture('pending', { state, flow }));
  });

  it('只读战报隐藏临时状态和分级内容，后续重试只交回主叙事', async () => {
    const { battle, wrapper, button } = fixture('report');
    battle.state!.meta.summary = '双方收手。<nsfw>隐藏信息</nsfw>';
    battle.state!.meta.outcome = 'draw';
    battle.state!.units['游侠']!.statusEffects = [
      { name: '疲惫', durationText: '离开战场', category: '减益' },
      { name: '蓄力', tempSource: '蓄力', category: '增益' },
    ];
    await nextTick();
    expect(wrapper.text()).toContain('双方收手');
    expect(wrapper.get('.combat-settlement').text()).toContain('生命 89');
    expect(wrapper.text()).toContain('离开战场');
    expect(wrapper.text()).not.toMatch(/蓄力|隐藏信息/);
    expect(wrapper.text()).toContain('待主叙事结算');
    await wrapper.get('.next-input').setValue('安抚受惊的马匹');
    await button('继续').trigger('click');
    expect(battle.confirm).toHaveBeenCalledWith('安抚受惊的马匹');
    battle.phase = 'pending';
    battle.busy = true;
    await nextTick();
    expect(wrapper.get('.next-input').attributes('disabled')).toBeDefined();
    battle.busy = false;
    await nextTick();
    await button('继续').trigger('click');
    expect(battle.confirm).toHaveBeenCalledTimes(2);
    expect(battle.act).not.toHaveBeenCalled();
    expect(battle.start).not.toHaveBeenCalled();
  });

  it('重开须确认，跳过就绪页不会调用主持人', async () => {
    const { wrapper, battle, button } = fixture();
    await button('跳过战斗').trigger('click');
    const confirm = wrapper
      .findAll('button')
      .find((b) => b.text() === '跳过战斗' && b.classes().includes('btn-primary'))!;
    await confirm.trigger('click');
    expect(battle.close).toHaveBeenCalledOnce();
    expect(battle.start).not.toHaveBeenCalled();
    battle.phase = 'active';
    await nextTick();
    await wrapper.get('.restart-btn').trigger('click');
    expect(battle.restart).not.toHaveBeenCalled();
    await button('确认重开').trigger('click');
    expect(battle.restart).toHaveBeenCalledOnce();
  });
});
