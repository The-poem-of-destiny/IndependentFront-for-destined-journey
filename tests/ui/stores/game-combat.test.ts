import { createPinia, disposePinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { useGameStore, type CombatSettlementPayload } from '@ui/stores/game-store';

const result: CombatSettlementPayload = {
  outcome: 'ally_win',
  totalExp: 2,
  totalFp: 5,
  loot: [],
  rounds: 1,
  summaryText: '战斗结束',
};
let pinia: ReturnType<typeof createPinia>;
beforeEach(() => {
  pinia = createPinia();
  setActivePinia(pinia);
});
afterEach(() => {
  disposePinia(pinia);
  setActivePinia(undefined);
});

it.each(['重新进入', '替换结算', '销毁会话'])('%s 不遗留前一次结算的等待者', async (mode) => {
  const game = useGameStore();
  const previous = game.awaitCombatSettlement(result);
  if (mode === '重新进入') game.enterCombat();
  else if (mode === '销毁会话') game.$dispose();
  else {
    const current = game.awaitCombatSettlement(result);
    game.continueCombatSettlement('仅续写新结算');
    await expect(current).resolves.toBe('仅续写新结算');
  }
  await expect(previous).resolves.toBeNull();
});

it('工具消息插在流式片段之间时仍更新原占位；新战斗不会沿用旧占位', () => {
  const game = useGameStore();
  game.beginCombatReasoning(1);
  game.appendCombatReasoning(' 前');
  game.appendCombatTool('roll', {});
  game.appendCombatReasoning('后 ');
  game.finalizeCombatReasoning();
  expect(game.combatFlow.map((line) => line.text)).toEqual(['前后', 'roll']);
  game.beginCombatReasoning(2);
  game.appendCombatTool('roll', {});
  game.finalizeCombatReasoning();
  expect(game.combatFlow.map((line) => line.text)).toEqual(['前后', 'roll', 'roll']);
  game.beginCombatReasoning(3);
  game.enterCombat();
  game.appendCombatReasoning('迟到片段');
  expect(game.combatFlow).toEqual([]);
});
