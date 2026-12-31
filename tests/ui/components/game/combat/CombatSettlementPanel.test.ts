/** @vitest-environment jsdom */
import 'fake-indexeddb/auto';
import { createPinia } from 'pinia';
import { afterEach, describe, expect, it } from 'vitest';
import { enableAutoUnmount, mount } from '@vue/test-utils';
import { createCombatState } from '@engine/combat/sandbox/state';
import CombatSettlementPanel from '@ui/components/game/combat/CombatSettlementPanel.vue';

enableAutoUnmount(afterEach);

function fixture() {
  return createCombatState({
    fillResources: false,
    combatants: [
      {
        name: '游侠<nsfw>隐藏身份</nsfw>',
        side: 'ally',
        hp: 78,
        maxHp: 90,
        mp: 4,
        maxMp: 20,
        sp: 19,
        maxSp: 25,
        statusEffects: [
          { name: '迟缓<nsfw>隐藏状态</nsfw>', stacks: 2, durationText: '离开林地' },
          { name: '蓄力', tempSource: '蓄力' },
        ],
      },
      {
        name: '哨兵',
        side: 'enemy',
        hp: 0,
        maxHp: 50,
        alive: false,
        statusEffects: [{ name: '疲惫', remainingTime: 5, timeUnit: '分钟' }],
      },
    ],
  });
}

function floorPanel() {
  return mount(CombatSettlementPanel, {
    global: { plugins: [createPinia()] },
    props: {
      settlement: {
        source: 'floor',
        outcome: 'ally_win',
        rounds: 3,
        summary: '守卫倒下。<nsfw>隐藏战况</nsfw>',
        flow: [],
      },
      state: fixture(),
    },
  });
}

describe('战斗结算框', () => {
  it('楼层战报同时显示双方最终数值和持续状态，倒下保留零值，奖励待主叙事结算', () => {
    const panel = floorPanel();
    expect(panel.get('.report-text').text()).toBe('守卫倒下。');
    expect(panel.find('.battle-history-toggle').exists()).toBe(false);
    expect(panel.get('.settle-title').text()).toContain('胜利');
    expect(panel.findAll('.sc-value').map((cell) => cell.text())).toEqual(['3', '待定', '待定']);
    expect(panel.get('.loot-empty').text()).toBe('待定');
    expect(panel.text()).not.toMatch(/隐藏|蓄力|\+0|无记录/);
    const lines = panel.findAll('.sc-line').map((line) => line.text());
    expect(lines[0]).toContain('我方 · 游侠');
    expect(lines[0]).toContain('生命 78/90 · 法力 4/20 · 体力 19/25');
    expect(lines[0]).toContain('迟缓 ×2（离开林地）');
    expect(lines[1]).toContain('敌方 · 哨兵');
    expect(lines[1]).toContain('已倒下 · 生命 0/50');
    expect(lines[1]).toContain('疲惫（5分钟）');
  });

  it('楼层可留空续写或带行动提交，忙碌时不能重复发送或重开', async () => {
    const panel = floorPanel();
    await panel.get('.btn-primary').trigger('click');
    await panel.get('textarea').setValue('  去检查伤势  ');
    await panel.get('.btn-primary').trigger('click');
    await panel.get('.btn-danger').trigger('click');
    await panel.setProps({ busy: true });
    expect(panel.get('textarea').element.disabled).toBe(true);
    await panel.get('.btn-primary').trigger('click');
    await panel.get('.btn-danger').trigger('click');
    expect(panel.emitted('continue')).toEqual([[''], ['去检查伤势']]);
    expect(panel.emitted('restart')).toEqual([[]]);
  });

  it('旧战斗继续展示已结算奖励和我方状态，填写行动后才能继续', async () => {
    const panel = mount(CombatSettlementPanel, {
      global: { plugins: [createPinia()] },
      props: {
        settlement: {
          outcome: 'draw',
          rounds: 4,
          totalExp: 24,
          totalFp: 0,
          loot: [],
          summaryText: '双方各退一步。',
        },
        state: fixture(),
      },
    });
    expect(panel.text()).not.toMatch(/待定|哨兵/);
    expect(panel.find('.battle-history-toggle').exists()).toBe(false);
    expect(panel.findAll('.sc-value').map((cell) => cell.text())).toEqual(['4', '+24', '0']);
    expect(panel.get('.loot-empty').text()).toContain('无记录');
    expect(panel.get<HTMLButtonElement>('.btn-primary').element.disabled).toBe(true);
    await panel.get('textarea').setValue('沿路返回');
    await panel.get('.btn-primary').trigger('click');
    expect(panel.emitted('continue')).toEqual([['沿路返回']]);
  });
});
