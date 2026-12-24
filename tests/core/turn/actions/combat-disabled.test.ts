import Dexie from 'dexie';
import { expect, it } from 'vitest';
import { blockedReason, localActionSummary } from '@engine/turn/actions';
import { creationContext, scopedCardPrompt, type CreatedRole } from '@engine/turn/creation';
import { FloorStore, type FloorData } from '@engine/turn/floor-store';
import type { CardPrompt } from '@engine/turn/prompt/types';
import { replay, type ReplayRules } from '@engine/turn/replay';
import { TurnSession } from '@engine/turn/session';

const rules: ReplayRules = {
  initial: {},
  contentId: '包',
  plan: { version: '测试' },
  opening: '',
  normalize: structuredClone,
  apply: (stat, _before, runtime) => ({ stat, runtime, warnings: [] }),
};

it('本地攻击不会写档，旧攻击楼仍能继续由原卡更新生命值', async () => {
  const data: FloorData = {
    stat: { 主角: { 生命值: { 当前: 80 } } },
    runtime: { kind: 'local', localActions: [{ text: '既往攻击', attack: true }] },
    contentId: rules.contentId,
    text: '既往攻击',
    input: '',
    raw: '',
    operations: [],
  };
  const name = 'combat-disabled-' + crypto.randomUUID();
  const db = new FloorStore(name);
  try {
    await db.start('甲', data);
    const session = new TurnSession(db, rules);
    const initial = (await db.branch('甲'))!;
    await expect(
      session.local('甲', initial.head, { kind: 'attack', target: '乙', skill: null }),
    ).rejects.toThrow('战斗由原卡处理');
    expect((await db.branch('甲'))?.head).toEqual(initial.head);
    expect(localActionSummary(data)).toContain('既往攻击');
    expect(blockedReason(data, 'use')).toBe('');
    const next = replay(
      rules,
      data,
      '格挡',
      '格挡未果。<UpdateVariable><JSONPatch>[{"op":"delta","path":"/主角/生命值/当前","value":-10}]</JSONPatch></UpdateVariable>',
      1,
    );
    expect(next.stat).toMatchObject({ 主角: { 生命值: { 当前: 70 } } });
    expect(localActionSummary(next)).toBe('');
  } finally {
    db.close();
    await Dexie.delete(name);
  }
});

it('原卡人设和模板均不附加旧档经验倍率，也不改写存档和玩家自填正文', () => {
  const role: CreatedRole = {
    name: '甲',
    persona: JSON.stringify({
      玩家角色: { 姓名: '甲' },
      经验档位: '简单（战斗经验提升，随层级提高逐渐回归普通）',
    }),
    characters: [],
    disabledCharacters: [],
    extraEntries: [],
    openingPrompt: '出发',
  };
  const expected = JSON.stringify({ 玩家角色: { 姓名: '甲' } });
  expect(creationContext(role, [])).toBe(expected);
  expect(scopedCardPrompt({} as CardPrompt, role).profile?.persona).toBe(expected);
  expect(role.persona).toContain('战斗经验提升');
  const persona = '玩家自行记录经验档位';
  expect(creationContext({ ...role, persona }, [])).toBe(persona);
});
