// @vitest-environment node
import { readFileSync } from 'node:fs';
import Dexie from 'dexie';
import { describe, it, expect, vi } from 'vitest';
import { createDefaultCharacterState } from '@engine/types/types';
import type { ContentPack } from '@engine/types/types-content';
import { installRuntimePack } from '@engine/content/pack-runtime';
import { getTierForLevel, tierNameForTier, xpToNextNumber } from '@engine/character/exp-table';
import { calcResources } from '@engine/character/tier-constants';
import { activeRole, creationContext } from '@engine/turn/creation';
import { FloorStore } from '@engine/turn/floor-store';
import { exportFloorBackup, importFloorBackup, parseFloorBackup } from '@engine/turn/floor-backup';
import { replay, type ReplayRules } from '@engine/turn/replay';
import { createStartingFloor } from '@ui/lib/turn-creation';
import { loadReferenceRules } from '@ui/lib/turn-rules';
import type { TurnCreationData } from '@ui/stores/create-store';

const entry = {
  uid: 'sample:system_core/test',
  name: '测试核心',
  keys: [],
  order: 7,
  content: '目录内部正文',
};
function input(): TurnCreationData {
  const attributes = { str: 5, dex: 6, int: 7, con: 8, spi: 9 };
  const tier = getTierForLevel(5);
  return {
    character: createDefaultCharacterState({
      name: '纸舟',
      type: 'player',
      identity: ['信使'],
      gender: '女',
      location: '沿岸渡口',
      background: '谨慎，短发。\n\n  出生于山村。',
      customFields: { age: 19, birthday: { month: 2, day: 8 } },
      level: 5,
      tier,
      tierName: tierNameForTier(tier),
      totalExp: xpToNextNumber(4),
      expToNext: xpToNextNumber(5),
      attributes,
      money: 23,
      ...calcResources(tier, attributes),
    }),
    difficulty: { id: 'normal', label: '普通', points: 100, desc: '' },
    era: '测试纪元',
    destinyPoints: 4,
    remainingPoints: 35,
    generationMode: 'direct_cached',
    experienceMode: 'easy',
    loadout: { equipments: [], items: [], skills: [] },
    core: entry,
    characters: [],
    disabledCharacters: [],
    extraEntries: [],
    openingPrompt: '从寻找失物开始',
    plotSettings: { mode: 'side', tabooContent: '只用于生成大纲', side: { focusRegion: '河边' } },
    outline: {
      mode: 'side',
      id: '测试',
      saveId: '待定',
      title: '失物',
      summary: '一封遗失的信',
      content: '归还信件',
      chapters: [],
      confirmed: true,
      version: 1,
      timeRange: { start: '', end: '' },
      createdAt: 0,
      updatedAt: 0,
      selfCritique: '内部评语',
    },
    outlineChapters: [
      {
        title: '第一天',
        summary: '渡河',
        keyEvents: [{ title: '乘船', description: '此时船还未开' }],
      },
    ],
  };
}
function fixture(): ReplayRules {
  return {
    contentId: '测试',
    plan: { version: '测试' },
    initial: { 世界: {}, 主角: {}, 关系列表: { 旧人物: {} } },
    opening: '不应读取的固定开局',
    creationEntries: [
      { ...entry, key: [], keysecondary: [], enabled: false, selectiveLogic: 0, position: 1 },
    ],
    normalize: (value) => value,
    apply: (value) => ({
      stat: { ...value, $internal: {} },
      runtime: { messageId: 1 },
      warnings: [],
    }),
  };
}
describe('从原创建向导交接楼层存档', () => {
  it.each([
    [1, 31],
    [2, 29],
    [2, 30],
  ])('开局人设按原卡月长保留有效生日 %i 月 %i 日', (month, day) => {
    const source = input();
    source.character.customFields.birthday = { month, day };
    const result = createStartingFloor(fixture(), source);
    const role = result.creation!.profile!.玩家角色;
    if (month === 2 && day === 30) expect(role).not.toHaveProperty('生日');
    else expect(role.生日).toEqual({ month, day });
  });
  it('只结算一次创建初值，保留角色和剩余点数，旧预设中的剧情和战斗经验偏好不进新档', () => {
    const rules = fixture();
    const apply = vi.spyOn(rules, 'apply');
    const data = input();
    const floor = createStartingFloor(rules, data, 'chosen');
    expect(apply).toHaveBeenCalledOnce();
    const [current, previous] = apply.mock.calls[0];
    expect(current).toEqual(previous);
    expect(current).not.toBe(previous);
    expect(floor).toMatchObject({
      input: '',
      raw: '<customized>\n自定义开局开始\n</customized>',
      operations: [],
      creation: { name: '纸舟', remainingPoints: 35, openingPrompt: data.openingPrompt },
      runtime: {
        kind: 'opening',
        generationMode: 'direct_cached',
        endpointId: 'chosen',
        messageId: 1,
      },
      stat: { 世界: { 地点: '沿岸渡口' }, 主角: { 等级: 5, 金钱: 23 }, 关系列表: {}, 命运点数: 4 },
    });
    expect(floor.stat).not.toHaveProperty('$internal');
    expect(floor.creation?.persona).toBe(data.character.background);
    expect(floor.creation?.profile).toEqual({
      开局难度: '普通',
      命定核心: entry.name,
      玩家角色: {
        身份: ['信使'],
        性别: '女',
        姓名: '纸舟',
        初始年龄: 19,
        生日: { month: 2, day: 8 },
      },
    });
    expect(floor.creation?.plot).toBeUndefined();
    const context = creationContext(floor.creation!, []);
    expect(context).toContain('谨慎，短发。\n\n  出生于山村。');
    expect(context).not.toContain('经验档位');
    const cleared = creationContext(activeRole(floor.creation, { persona: '' })!, []);
    expect(cleared).toContain('信使');
    expect(cleared).not.toContain('山村');
    expect(data.outline?.content).toBe('归还信件');
    expect(JSON.stringify(floor)).not.toMatch(
      /固定开局|旧人物|目录内部正文|内部评语|只用于生成大纲/,
    );
  });
  it('角色只存在根楼，分支、续玩、备份和恢复都保留，拒绝伪造创建楼', async () => {
    const db = 'creation-' + crypto.randomUUID();
    const floors = new FloorStore(db);
    try {
      const rules = fixture();
      const dlcEntryUids = ['sample:event/harbor'];
      const playerPortraitKey = '主角-' + crypto.randomUUID();
      const root = createStartingFloor(rules, {
        ...input(),
        playerPortraitKey,
        dlcEntryUids,
        interactiveProgression: true,
      });
      expect(root.creation?.playerPortraitKey).toBe(playerPortraitKey);
      expect(creationContext(root.creation!, [])).not.toContain(playerPortraitKey);
      expect(createStartingFloor(rules, input()).creation).not.toHaveProperty('playerPortraitKey');
      expect(root.creation?.dlcEntryUids).toEqual(dlcEntryUids);
      expect(
        createStartingFloor(rules, { ...input(), dlcEntryUids: [] }).creation?.dlcEntryUids,
      ).toEqual([]);
      expect(createStartingFloor(rules, input()).creation).not.toHaveProperty('dlcEntryUids');
      expect(root.creation?.interactiveProgression).toBe(true);
      await floors.start('原档', root);
      const first = replay(
        rules,
        root,
        root.creation!.openingPrompt,
        '出发<UpdateVariable><JSONPatch>[]</JSONPatch></UpdateVariable>',
        5,
      );
      await floors.commit('原档', { headId: '0', revision: 0 }, '0', '首楼', first);
      expect((await floors.list())[0]).toMatchObject({ name: '纸舟', text: '出发' });
      const json = await exportFloorBackup(floors, '原档');
      const id = await importFloorBackup(floors, json);
      const branch = (await floors.branch(id))!;
      expect(branch.history[0].data.creation).toEqual(root.creation);
      expect(branch.floor.data).not.toHaveProperty('creation');
      await floors.checkout(id, branch.head, '0');
      expect((await floors.branch(id))?.floor.data.creation).toEqual(root.creation);
      const file = JSON.parse(json);
      file.payload.floors[1].data.creation = root.creation;
      await expect(parseFloorBackup(JSON.stringify(file))).rejects.toThrow('角色创建资料');
      delete file.payload.floors[1].data.creation;
      file.payload.floors[0].data.creation.playerPortraitKey = '其他角色';
      await expect(parseFloorBackup(JSON.stringify(file))).rejects.toThrow('角色创建资料');
      file.payload.floors[0].data.creation.playerPortraitKey = playerPortraitKey;
      file.payload.floors[0].data.creation.name = [];
      await expect(parseFloorBackup(JSON.stringify(file))).rejects.toThrow('角色创建资料');
    } finally {
      floors.close();
      await Dexie.delete(db);
    }
  });
  const path = process.env.POD_CARD_RUNTIME;
  it.skipIf(!path)('真实原卡初值不套用问候或误判升级', async () => {
    const runtime = JSON.parse(readFileSync(path!, 'utf8'));
    installRuntimePack(
      {
        packId: 'test',
        turnPresets: { runtime },
        worldBooks: [
          {
            partition: 'variable',
            entries: [
              {
                uid: 'sample:variable/view',
                key: [],
                keysecondary: [],
                content: '测试展示',
                enabled: true,
                extra: { turn: { projection: true } },
              },
            ],
          },
        ],
      } as unknown as ContentPack,
      true,
    );
    try {
      const rules = await loadReferenceRules();
      const start = createStartingFloor({ ...rules, opening: '' }, input());
      expect(start.stat).toMatchObject({
        主角: { 等级: 5, 累计经验值: xpToNextNumber(4), 金钱: 23 },
        世界: { 地点: '沿岸渡口' },
        命运点数: 4,
      });
      expect(start.stat.关系列表).toEqual({});
      expect(start.runtime.kind).toBe('opening');
    } finally {
      installRuntimePack(undefined, false);
    }
  });
});
