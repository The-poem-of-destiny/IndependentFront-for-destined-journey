/**
 * direct-output-fixes.test.ts — P2-31 / P2-32 回归测试：
 * - P2-31：思考块内提及或草拟 `<character_updates>` 不干扰正式更新解析；
 * - P2-32：`validateEntityRow` 对 `output.statuses` 补齐与顶层 `effects` 同口径的值类型与范围校验。
 */

import { describe, expect, it } from 'vitest';
import { buildDirectPatches, parseDirectOutput } from '../../../src/core/agents/direct-output';
import type { DirectDicePool } from '../../../src/core/agents/direct-dice';
import { createDefaultCharacterState } from '../../../src/core/types/types';

const POOL: DirectDicePool = [{ sides: 20, values: [12] }];

function baseUpdates(extra: Record<string, unknown> = {}) {
  return {
    version: 1,
    world: {},
    time: { delta_time: 5 },
    entities: [],
    state: {},
    effects: [],
    plot: {},
    combat: null,
    diceUsed: [],
    ...extra,
  };
}

function makeSmithEntity(statuses: unknown[]) {
  return {
    kind: 'character',
    placement: { location: '铁匠铺', present: true },
    output: {
      character: {
        name: '铁匠',
        race: '人类',
        gender: '男',
        tier: 1,
        level: 1,
        attributes: { str: 12, dex: 10, con: 11, int: 10, spi: 10 },
        identity: ['铁匠'],
        occupation: ['工匠'],
        background: '老实本分',
        appearance: '魁梧',
        clothing: '围裙',
        personality: '沉稳',
        likes: '好铁',
        skills: [],
        equipment: [],
        inventory: [],
        ascension: {
          enabled: false,
          path: '',
          description: '',
          elements: [],
          authorities: [],
          laws: [],
          deityPosition: '',
          divineKingdom: { name: '', description: '' },
        },
      },
      skills: [],
      equipment: [],
      inventory: [],
      statuses,
    },
  };
}

describe('P2-31: parseCharacterUpdates 基于剔除思考块后的 layout.text 解析', () => {
  it('思考块内草拟坏 JSON 或旧版 <character_updates> 不影响正式块接纳', () => {
    const raw =
      '<think>先构思一下 <character_updates>{坏草稿</character_updates> 和另一份 <character_updates>{"characters":[{"name":"草稿人物","profile_changes":{"background":"草稿"},"chronicle":[]}]}</character_updates></think>' +
      '<maintext>铁匠擦了擦汗，递过来一把崭新的铁锤。</maintext>' +
      '<character_updates>{"characters":[{"name":"旅人","profile_changes":{"appearance":"披着斗篷"},"chronicle":[]}]}</character_updates>' +
      `<direct_updates>${JSON.stringify(baseUpdates())}</direct_updates>`;

    const draft = parseDirectOutput(raw, POOL);
    expect(draft.characterUpdates).toHaveLength(1);
    expect(draft.characterUpdates[0].name).toBe('旅人');
    expect(draft.characterUpdates[0].profile_changes.appearance).toBe('披着斗篷');
    expect(draft.dropped).toBeUndefined();
  });

  it('思考块里写了 <character_updates> 但正文外缺失时，不把思考块草稿当正式更新落库', () => {
    const raw =
      '<thinking>如果写的话：<character_updates>{"characters":[{"name":"旅人","profile_changes":{"appearance":"草稿"},"chronicle":[]}]}</character_updates></thinking>' +
      '<maintext>铁匠抬头看了一眼。</maintext>' +
      `<direct_updates>${JSON.stringify(baseUpdates())}</direct_updates>`;

    const draft = parseDirectOutput(raw, POOL);
    expect(draft.characterUpdates).toEqual([]);
    expect(draft.dropped).toContain('character_updates：缺少 character_updates 区块，已忽略');
  });
});

describe('P2-32: entities[*].output.statuses 与顶层 effects 同口径校验并按最小坏单元丢弃', () => {
  it('丢弃非法 description / category / stacks / remainingTime / timeUnit，仅保留合法状态入库', () => {
    const updates = baseUpdates({
      entities: [
        makeSmithEntity([
          {
            name: '合法专注',
            owner: '铁匠',
            description: '聚精会神',
            category: '增益',
            stacks: 2,
            remainingTime: 10,
            timeUnit: '分钟',
          },
          {
            name: '坏描述',
            owner: '铁匠',
            description: 123,
            category: '增益',
            stacks: 1,
            remainingTime: 5,
            timeUnit: '分钟',
          },
          {
            name: '坏分类',
            owner: '铁匠',
            description: 'x',
            category: 99,
            stacks: 1,
            remainingTime: 5,
            timeUnit: '分钟',
          },
          {
            name: '零层数',
            owner: '铁匠',
            description: 'x',
            category: '增益',
            stacks: 0,
            remainingTime: 5,
            timeUnit: '分钟',
          },
          {
            name: '负时长',
            owner: '铁匠',
            description: 'x',
            category: '减益',
            stacks: 1,
            remainingTime: -3,
            timeUnit: '回合',
          },
          {
            name: '坏时间单位',
            owner: '铁匠',
            description: 'x',
            category: '特殊',
            stacks: 1,
            remainingTime: 1,
            timeUnit: '世纪',
          },
          {
            name: '永久合法',
            owner: '铁匠',
            description: '永久守护',
            category: '增益',
            stacks: 1,
            remainingTime: null,
            timeUnit: '小时',
          },
        ]),
      ],
    });
    const raw =
      '<maintext>铁匠走入店内。</maintext>' +
      '<character_updates>{"characters":[]}</character_updates>' +
      `<direct_updates>${JSON.stringify(updates)}</direct_updates>`;

    const draft = parseDirectOutput(raw, POOL);
    expect(draft.updates.entities).toHaveLength(1);
    const keptStatuses = draft.updates.entities[0].output.statuses ?? [];
    expect(keptStatuses.map((s) => s.name)).toEqual(['合法专注', '永久合法']);
    expect(draft.dropped).toEqual([
      'entities[0].output.statuses[1]：效果缺少描述／分类，已忽略',
      'entities[0].output.statuses[2]：效果缺少描述／分类，已忽略',
      'entities[0].output.statuses[3]：效果层数无效，已忽略',
      'entities[0].output.statuses[4]：效果时长无效，已忽略',
      'entities[0].output.statuses[5]：效果时间单位无效，已忽略',
    ]);

    const built = buildDirectPatches(draft, {
      characters: [createDefaultCharacterState({ name: '旅人', type: 'player' })],
      definitions: [],
      sourceTurnKey: 'turn-1',
    });
    const addChar = built.patches.find((p) => p.op === 'add_character');
    expect(addChar).toBeDefined();
    expect(
      (addChar!.value as { statusEffects: Array<{ name: string }> }).statusEffects.map(
        (s) => s.name,
      ),
    ).toEqual(['合法专注', '永久合法']);
  });
});
