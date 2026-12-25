/**
 * StateManager.updatePlayerPersona — 玩家主动修订叙事人设。
 *
 * 只修改当前存档唯一主角的整段人设，不产 GameEvent。
 * 写入仍必须进入 per-save 队列并在锁内重读，避免覆盖同回合刚落下的其它角色状态。
 */
import { beforeEach, describe, expect, it } from 'vitest';
import {
  clearAllData,
  getCharacters,
  initializeDatabase,
  saveCharacter,
  saveSaveSlot,
} from '../../../src/core/persistence/database';
import { createStateManager } from '../../../src/core/state/state-manager';
import { withSaveWriteLock } from '../../../src/core/state/state-write-queue';
import {
  createDefaultCharacterState,
  type CharacterState,
  type SaveSlot,
} from '../../../src/core/types/types';

const SAVE_ID = 'save-persona-001';

function makeSave(): SaveSlot {
  return {
    id: SAVE_ID,
    name: 'Persona Test',
    slot: 0,
    createdAt: 1,
    updatedAt: 1,
    activeSnapshotId: null,
    metadata: {
      characterName: '阿黑',
      userName: 'Tester',
      gameStartTime: '0488-01-01',
      totalTurns: 0,
    },
  };
}

async function seedPlayer(overrides: Partial<CharacterState> = {}): Promise<CharacterState> {
  const player = createDefaultCharacterState({
    id: 'player-1',
    saveId: SAVE_ID,
    name: '阿黑',
    type: 'player',
    personality: '天真',
    appearance: '身形纤细',
    background: '来自异世界',
    hp: 80,
    maxHp: 100,
    ...overrides,
  });
  await saveCharacter(player);
  return player;
}

async function readPlayer(): Promise<CharacterState> {
  return (await getCharacters(SAVE_ID)).find((char) => char.type === 'player')!;
}

beforeEach(async () => {
  try {
    await clearAllData();
  } catch {
    /* 首次运行时数据库尚未建立 */
  }
  await initializeDatabase();
  await saveSaveSlot(makeSave());
});

describe('StateManager.updatePlayerPersona', () => {
  it('原样写入整段人设，保留缩进、空行和其他字段，不产生 GameEvent', async () => {
    const player = await seedPlayer();
    const manager = createStateManager(SAVE_ID);

    const persona = '  冷静但心软，银白短发。\n\n  曾在边境长大。\n';
    const result = await manager.updatePlayerPersona(persona);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.changed).toBe(true);
    expect(result.character).toEqual({ ...player, background: persona });
    expect(await readPlayer()).toEqual(result.character);
    expect(manager.getEvents()).toEqual([]);
  });

  it('允许清空人设，保留其余角色资料', async () => {
    const player = await seedPlayer();

    const result = await createStateManager(SAVE_ID).updatePlayerPersona('');

    expect(result).toMatchObject({ ok: true, changed: true });
    expect(await readPlayer()).toEqual({ ...player, background: '' });
  });

  it('内容未变化时返回 changed:false', async () => {
    await seedPlayer();

    const result = await createStateManager(SAVE_ID).updatePlayerPersona('来自异世界');

    expect(result).toMatchObject({ ok: true, changed: false });
  });

  it('写锁内重读最新角色，保留排在前面的状态提交', async () => {
    await seedPlayer();
    let release!: () => void;
    let announceHeld!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    const lockAcquired = new Promise<void>((resolve) => (announceHeld = resolve));

    const earlierCommit = withSaveWriteLock(SAVE_ID, async () => {
      const fresh = await readPlayer();
      fresh.hp = 37;
      fresh.location = '召唤大厅';
      await saveCharacter(fresh);
      announceHeld();
      await held;
    });
    await lockAcquired;

    const personaWrite = createStateManager(SAVE_ID).updatePlayerPersona('被召唤而来');
    release();
    await earlierCommit;
    await personaWrite;

    expect(await readPlayer()).toMatchObject({
      hp: 37,
      location: '召唤大厅',
      personality: '天真',
      appearance: '身形纤细',
      background: '被召唤而来',
    });
  });

  it('没有主角或存在多个主角时明确拒绝，不任选一条写入', async () => {
    const missing = await createStateManager(SAVE_ID).updatePlayerPersona('旅人');
    expect(missing).toEqual({ ok: false, error: '当前存档找不到唯一主角' });

    await seedPlayer();
    await saveCharacter(
      createDefaultCharacterState({
        id: 'player-2',
        saveId: SAVE_ID,
        name: '另一位主角',
        type: 'player',
      }),
    );
    const duplicate = await createStateManager(SAVE_ID).updatePlayerPersona('旅人');
    expect(duplicate).toEqual({ ok: false, error: '当前存档找不到唯一主角' });
    expect((await getCharacters(SAVE_ID)).filter((char) => char.type === 'player')).toHaveLength(2);
  });
});
