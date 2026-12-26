/**
 * entity-gen-agent.test.ts — 通用实体生成（entity_gen）测试
 *
 * 2026-10-02：由 char-gen-agent.test.ts + item-gen-chain.test.ts 合并重写。
 * 覆盖：统一解析（protocolText/tags 两层、忽略结构化效果字段）/ patches 形状 /
 * assembleCharacterState / runEntityGenChain（角色 & 批量）/ 重铸。
 */

import { describe, it, expect, vi } from 'vitest';
import {
  runEntityGenChain,
  assembleCharacterState,
  buildEntityGenPatches,
  buildRewritePatches,
  rewriteLoadoutItem,
  buildEntityRequestsXML,
  callEntityGenForCraft,
  $chargen,
} from '../../../src/core/agents/entity-gen-agent';
import type {
  EntityGenClient,
  EntityGenDeps,
  EntityGenRequest,
  RewriteTarget,
} from '../../../src/core/agents/entity-gen-agent';
import {
  parseEntityGenOutput,
  parseStatusesXML,
  parseStatusEffectsXML,
  extractPersonalityText,
} from '../../../src/core/agents/entity-gen-parse';
import type {
  EntityGenOutput,
  EntityGenRequestMarker,
  ApiEndpoint,
  AgentConfig,
  AgentContext,
  WorldBook,
} from '../../../src/core/types/types';
import { callItemGenForCraft } from '../../../src/core/crafting/craft-gen-chain';
import { ENTITY_LORE_QUERY_TOOL_NAME } from '../../../src/core/content/entity-lore-filter';

// ========== Factory Helpers ==========

function makeEndpoint(overrides: Partial<ApiEndpoint> = {}): ApiEndpoint {
  return {
    id: 'ep-test',
    name: 'Test Endpoint',
    provider: 'deepseek',
    baseUrl: 'https://api.test.com',
    apiKey: 'test-key',
    defaultModel: 'deepseek-chat',
    models: ['deepseek-chat'],
    timeout: 60000,
    ...overrides,
  };
}

function makeContext(overrides: Partial<AgentContext> = {}): AgentContext {
  return {
    userInput: 'test input',
    history: [],
    worldBooks: [],
    characters: [],
    variables: {},
    plotEvents: [],
    memories: [],
    agentOutputs: new Map(),
    ...overrides,
  };
}

function makeMarker(overrides: Partial<EntityGenRequestMarker> = {}): EntityGenRequestMarker {
  return {
    type: 'entity_gen_request',
    rawContent: '<entity_gen_request type="item">治疗药水</entity_gen_request>',
    position: 0,
    attributes: { entityType: 'item' },
    bodyText: '治疗药水',
    ...overrides,
  };
}

function makeClient(output: string, opts: { error?: string } = {}): EntityGenClient {
  return {
    chatWithTools: async () => ({
      output: opts.error ? null : output,
      rawResponse: opts.error ? '' : output,
      tokensUsed: 0,
      cacheHit: false,
      duration: 0,
      ...(opts.error ? { error: opts.error } : {}),
    }),
  };
}

function makeDeps(output: string, stateManager?: EntityGenDeps['stateManager']): EntityGenDeps {
  return {
    clientFactory: () => makeClient(output),
    ...(stateManager ? { stateManager } : {}),
  };
}

// ========== parseEntityGenOutput ==========

it('entity_gen preserves narrator identity and past while filling mechanics', async () => {
  const chat = vi.fn(
    makeClient(
      '<entity_result><character><name>另一个名字</name><race>人类</race><level>4</level><background>不一致的过去</background></character></entity_result>',
    ).chatWithTools,
  );
  const result = await runEntityGenChain(
    {
      saveId: 's1',
      marker: makeMarker({ attributes: { entityType: 'character', characterName: '向导' } }),
      context: makeContext(),
      endpoint: makeEndpoint(),
      introducedBy: 'turn1',
      narrativeCharacter: {
        name: '向导',
        profile_changes: { background: '来自河谷', goals: '寻找旧友' },
        chronicle: [
          {
            title: '离乡',
            summary: '离开河谷。',
            importance: 8,
            time: { kind: 'past', label: '数年前' },
          },
        ],
      },
    },
    { clientFactory: () => ({ chatWithTools: chat }) },
  );
  expect(chat).toHaveBeenCalledTimes(1);
  expect(JSON.stringify(chat.mock.calls[0])).toContain('数年前');
  expect(result.character).toMatchObject({
    name: '向导',
    background: '来自河谷',
    goals: '寻找旧友',
    level: 4,
    introducedBy: 'turn1',
  });
  expect(result.character?.definition?.name).toBe('向导');
});

describe('parseEntityGenOutput', () => {
  it('解析 <entity_result> 角色块（内嵌技能/装备/道具/登神）', () => {
    const raw = `<entity_result>
      <character>
        <name>艾琳</name>
        <race>精灵</race>
        <gender>女</gender>
        <tier>2</tier>
        <level>8</level>
        <attributes str="4" dex="10" con="5" int="7" spi="8"/>
        <identity>巡林者</identity>
        <occupation>弓箭手</occupation>
        <background>精灵巡林者</background>
        <personality>wOaGz(A)+冷静果断</personality>
        <skills>
          <skill name="精准射击" type="active" quality="稀有" cost_type="SP" cost_amount="15" cooldown="3" power="120" attr="dex" dtype="物理">
            精准瞄准
            <effect name="命中提升">命中率+20%</effect>
            <tag>远程</tag>
          </skill>
        </skills>
        <equipment>
          <equip slot="武器" name="长弓" quality="优良" durability="50" stats="str:2,dex:5">
            一把精灵长弓<tag>弓</tag>
          </equip>
        </equipment>
        <inventory>
          <item name="箭袋" quantity="3" type="消耗品" rarity="普通">备用箭矢</item>
        </inventory>
        <ascension enabled="true" path="星辰" description="登神之路">
          <elements><element name="星辰" description="星辰之力"/></elements>
        </ascension>
      </character>
    </entity_result>`;

    const out = parseEntityGenOutput(raw);
    expect(out.character?.name).toBe('艾琳');
    expect(out.character?.race).toBe('精灵');
    expect(out.character?.personality).toBe('wOaGz(A)+冷静果断');
    expect(out.character?.skills[0].name).toBe('精准射击');
    expect(out.character?.skills[0].quality).toBe('稀有');
    expect(out.character?.skills[0].skillPower).toBe(120);
    expect(out.character?.skills[0].relevantAttribute).toBe('dex');
    expect(out.character?.skills[0].effects).toEqual({ 命中提升: '命中率+20%' });
    // 两层协议字段
    expect(out.character?.skills[0].tags).toContain('远程');
    expect(out.character?.skills[0].protocolText).toContain('<effect name="命中提升">');
    expect(out.character?.equipment[0].slot).toBe('武器');
    expect(out.character?.equipment[0].stats).toEqual({ str: 2, dex: 5 });
    expect(out.character?.inventory[0].name).toBe('箭袋');
    expect(out.character?.ascension.enabled).toBe(true);
    expect(out.character?.ascension.path).toBe('星辰');
  });

  it('解析顶层 skills/equipment/inventory/statuses（独立生成）', () => {
    const raw = `<entity_result>
      <skills><skill name="火球术" type="active" power="300" attr="int" dtype="能量">放火<tag>火焰</tag></skill></skills>
      <equipment><equip slot="身体" name="法袍" quality="史诗" stats="int:8">法袍</equip></equipment>
      <inventory><item name="面包" quantity="5" type="食物" rarity="普通">干粮</item></inventory>
      <statuses><status name="灼烧" category="减益" stacks="2" remainingTime="3" timeUnit="回合">持续<effect name="dot">每回合30伤</effect><tag>燃烧</tag></status></statuses>
    </entity_result>`;

    const out = parseEntityGenOutput(raw);
    expect(out.character).toBeUndefined();
    expect(out.skills[0].name).toBe('火球术');
    expect(out.skills[0].tags).toEqual(['火焰']);
    expect(out.equipment[0].name).toBe('法袍');
    expect(out.inventory[0].name).toBe('面包');
    const status = out.statuses![0];
    expect(status.name).toBe('灼烧');
    expect(status.category).toBe('减益');
    expect(status.stacks).toBe(2);
    expect(status.timeUnit).toBe('回合');
    expect(status.effects).toEqual({ dot: '每回合30伤' });
    expect(status.tags).toContain('燃烧');
  });

  it('🔴 不解析 modifiers/buffs/automaton 块（忽略且不落进 description）', () => {
    const raw = `<entity_result>
      <skills><skill name="毒刃" type="active">带毒
        <modifiers>{"category":"检定","bonus":5}</modifiers>
        <buffs>{"name":"流血","stacks":1}</buffs>
        <automaton>{"subscribe":"damage.after","intents":[]}</automaton>
      </skill></skills>
    </entity_result>`;

    const out = parseEntityGenOutput(raw);
    const skill = out.skills[0] as (typeof out.skills)[number] & {
      modifiers?: unknown;
      buffs?: unknown;
      automata?: unknown;
    };
    expect(skill.modifiers).toBeUndefined();
    expect(skill.buffs).toBeUndefined();
    expect(skill.automata).toBeUndefined();
    expect(skill.description).not.toContain('category');
    expect(skill.description).not.toContain('subscribe');
  });

  it('JSON 兜底：分组形状 / 单对象', () => {
    const grouped = JSON.stringify({
      skills: [{ name: '斩击', type: 'active', description: '挥砍' }],
      inventory: [{ name: '药水', quantity: 2, type: '消耗品' }],
    });
    expect(parseEntityGenOutput(grouped).skills[0].name).toBe('斩击');

    const single = JSON.stringify({
      name: '薇拉',
      race: '人类',
      attributes: { str: 10, dex: 10, con: 10, int: 10, spi: 10 },
    });
    expect(parseEntityGenOutput(single).character?.name).toBe('薇拉');
  });

  it('全失败 → 空输出（不抛）', () => {
    const out = parseEntityGenOutput('这只是一句普通文本');
    expect(out.character).toBeUndefined();
    expect(out.skills).toHaveLength(0);
    expect(out.statuses).toHaveLength(0);
  });

  it('parseStatusesXML 归一化非法 category/timeUnit', () => {
    const out = parseStatusesXML('<status name="x" category="乱写" timeUnit="乱写">y</status>');
    expect(out[0].category).toBe('减益');
    expect(out[0].timeUnit).toBe('回合');
  });

  it('parseStatusEffectsXML 解析 vars_update 的 <status_effects> 形状', () => {
    const out = parseStatusEffectsXML(
      '<effect owner="理查德" name="中毒" category="减益" stacks="2" remainingTime="3" timeUnit="回合">毒素侵蚀<effect name="dot">10</effect></effect>',
    );
    expect(out).toHaveLength(1);
    expect(out[0].owner).toBe('理查德');
    expect(out[0].effects).toEqual({ dot: '10' });
  });

  it('parseStatusEffectsXML：remainingTime 解析不出数值（"永久"）回落 60，不整条丢状态', () => {
    const out = parseStatusEffectsXML(
      '<effect owner="理查德" name="诅咒" category="减益" remainingTime="永久" timeUnit="回合">缠身</effect>' +
        '<effect owner="理查德" name="眩晕" category="减益" remainingTime="0" timeUnit="回合">一瞬</effect>' +
        '<effect owner="理查德" name="祝福" category="增益" timeUnit="回合">庇佑</effect>',
    );
    expect(out.map((e) => [e.name, e.remainingTime])).toEqual([
      ['诅咒', 60],
      ['眩晕', 0],
      ['祝福', 60],
    ]);
    for (const e of out) expect(Number.isFinite(e.remainingTime)).toBe(true);
  });

  it('extractPersonalityText 保留性格编码', () => {
    expect(
      extractPersonalityText(
        '<character><personality code="wOaGz(A)">冷静果断</personality></character>',
      ),
    ).toBe('wOaGz(A)+冷静果断');
    expect(
      extractPersonalityText('<character><personality>wOaGz(A)+描述</personality></character>'),
    ).toBe('wOaGz(A)+描述');
  });
});

// ========== buildEntityGenPatches ==========

describe('buildEntityGenPatches', () => {
  function output(partial: Partial<EntityGenOutput>): EntityGenOutput {
    return { skills: [], equipment: [], inventory: [], statuses: [], ...partial };
  }

  it('装备 → add_item（带 equippedSlot + protocolText/tags）', () => {
    const patches = buildEntityGenPatches(
      output({
        equipment: [
          {
            slot: '武器',
            name: '长剑',
            description: '锋利的剑',
            stats: { str: 3 },
            quality: '优良',
            protocolText: '锋利的剑',
            tags: ['单手'],
          },
        ],
      }),
      '理查德',
    );
    expect(patches).toHaveLength(1);
    expect(patches[0].op).toBe('add_item');
    expect(patches[0].target).toBe('characters.理查德');
    const value = patches[0].value as Record<string, unknown>;
    expect(value.equippedSlot).toBe('武器');
    expect(value.protocolText).toBe('锋利的剑');
    expect(value.tags).toEqual(['单手']);
  });

  it('技能 → add_skill（透传 skillPower/relevantAttribute/damageType/rarity/protocolText）', () => {
    const patches = buildEntityGenPatches(
      output({
        skills: [
          {
            name: '火球术',
            description: '放火',
            type: 'active',
            quality: '史诗',
            skillPower: 300,
            relevantAttribute: 'int',
            damageType: '能量',
            protocolText: '放火',
            tags: ['火焰'],
          },
        ],
      }),
      '理查德',
    );
    expect(patches[0].op).toBe('add_skill');
    const value = patches[0].value as Record<string, unknown>;
    expect(value.rarity).toBe('史诗');
    expect(value.skillPower).toBe(300);
    expect(value.relevantAttribute).toBe('int');
    expect(value.damageType).toBe('能量');
    expect(value.protocolText).toBe('放火');
  });

  it('状态 → add_status_effect（owner 缺省取 characterId）', () => {
    const patches = buildEntityGenPatches(
      output({
        statuses: [
          {
            owner: '',
            name: '灼烧',
            category: '减益',
            description: '燃烧',
            stacks: 1,
            maxStacks: 1,
            remainingTime: 3,
            timeUnit: '回合',
          },
        ],
      }),
      '理查德',
    );
    expect(patches[0].op).toBe('add_status_effect');
    expect(patches[0].target).toBe('characters.理查德');
    expect((patches[0].value as Record<string, unknown>).owner).toBe('理查德');
  });

  it('登神 → update_character.value.ascension', () => {
    const patches = buildEntityGenPatches(
      output({
        ascension: {
          enabled: true,
          path: '星辰',
          description: '登神',
          elements: [{ name: '空间', description: 'x', effects: ['a'] }],
          authorities: [],
          laws: [],
          deityPosition: '',
          divineKingdom: { name: '', description: '' },
        },
      }),
      '理查德',
    );
    expect(patches[0].op).toBe('update_character');
    expect((patches[0].value as Record<string, unknown>).ascension).toBeTruthy();
  });
});

// ========== assembleCharacterState ==========

describe('assembleCharacterState', () => {
  it('合并角色内嵌与顶层条目（去重）+ 两层字段透传', () => {
    const out: EntityGenOutput = {
      character: {
        name: '艾琳',
        race: '精灵',
        gender: '女',
        tier: 2,
        level: 8,
        attributes: { str: 4, dex: 10, con: 5, int: 7, spi: 8 },
        identity: ['巡林者'],
        occupation: ['弓箭手'],
        background: '背景',
        appearance: '外貌',
        clothing: '斗篷',
        personality: '冷静',
        likes: '森林',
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
        skills: [{ name: '精准射击', description: 'x', type: 'active' }],
        equipment: [],
        inventory: [],
      },
      skills: [
        { name: '精准射击', description: '重复应去重', type: 'active' },
        { name: '火球术', description: 'y', type: 'active', protocolText: 'y', tags: ['火焰'] },
      ],
      equipment: [],
      inventory: [],
      statuses: [],
    };

    const char = assembleCharacterState(out);
    expect(char.name).toBe('艾琳');
    // 顶层补充技能在前、角色内嵌在后（去重后角色内嵌的同名不再重复）
    expect(char.skills.map((s) => s.name)).toEqual(['火球术', '精准射击']);
    const fireball = char.skills.find((s) => s.name === '火球术');
    expect(fireball?.protocolText).toBe('y');
    expect(fireball?.tags).toEqual(['火焰']);
    expect(char.tierName).toBeTruthy();
    expect(char.maxHp).toBeGreaterThan(0);
  });

  it('顶层 statuses → CharacterState.statusEffects', () => {
    const out: EntityGenOutput = {
      character: {
        name: '艾琳',
        race: '精灵',
        gender: '女',
        tier: 1,
        level: 1,
        attributes: { str: 10, dex: 10, con: 10, int: 10, spi: 10 },
        identity: [],
        occupation: [],
        background: '',
        appearance: '',
        clothing: '',
        personality: '',
        likes: '',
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
        skills: [],
        equipment: [],
        inventory: [],
      },
      skills: [],
      equipment: [],
      inventory: [],
      statuses: [
        {
          owner: '',
          name: '祝福',
          category: '增益',
          description: '增益',
          stacks: 1,
          maxStacks: 1,
          remainingTime: 5,
          timeUnit: '分钟',
        },
      ],
    };
    const char = assembleCharacterState(out);
    expect(char.statusEffects).toHaveLength(1);
    expect(char.statusEffects[0].name).toBe('祝福');
  });

  it('装备 quality → 落库 rarity，背包 rarity 归一化（与 buildEntityGenPatches 对齐）', () => {
    const out: EntityGenOutput = {
      character: {
        name: '维奥莱塔',
        race: '人类',
        gender: '女',
        tier: 6,
        level: 24,
        attributes: { str: 10, dex: 10, con: 10, int: 10, spi: 10 },
        identity: [],
        occupation: [],
        background: '',
        appearance: '',
        clothing: '',
        personality: '',
        likes: '',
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
        skills: [],
        equipment: [
          { slot: '武器', name: '皇权之杖', description: '杖', stats: {}, quality: '神话' },
          { slot: 'armor', name: '星纹礼裙', description: '裙', stats: {}, quality: 'epic' },
          { slot: '饰品', name: '旧戒指', description: '戒', stats: {}, quality: '不存在的品质' },
        ],
        inventory: [],
      },
      skills: [],
      equipment: [],
      inventory: [
        { name: '药剂', description: '药', type: '消耗品', quantity: 2, rarity: 'rare' },
        { name: '石子', description: '石', type: '杂物', quantity: 1, rarity: '乱写' },
      ],
      statuses: [],
    };
    const char = assembleCharacterState(out);
    const byName = (n: string) => char.inventory.find((i) => i.name === n);
    expect(byName('皇权之杖')?.rarity).toBe('神话');
    expect(byName('星纹礼裙')?.rarity).toBe('史诗');
    expect(byName('旧戒指')?.rarity).toBeUndefined();
    expect(byName('旧戒指')).not.toHaveProperty('rarity');
    expect(byName('药剂')?.rarity).toBe('稀有');
    expect(byName('石子')?.rarity).toBeUndefined();
  });
});

// ========== runEntityGenChain ==========

describe('runEntityGenChain', () => {
  it('角色路径：单次调用 → add_character，落库走 commitDomainCommand', async () => {
    const commit = vi.fn(async () => {});
    const raw = `<entity_result><character>
      <name>新角色</name><race>人类</race><tier>1</tier><level>1</level>
      <attributes str="10" dex="10" con="10" int="10" spi="10"/>
    </character></entity_result>`;
    const request: EntityGenRequest = {
      saveId: 'save-test',
      marker: makeMarker({ attributes: { entityType: 'character' } }),
      context: makeContext(),
      endpoint: makeEndpoint(),
    };
    const result = await runEntityGenChain(request, makeDeps(raw, { commitDomainCommand: commit }));
    expect(result.character?.name).toBe('新角色');
    expect(result.patches[0].op).toBe('add_character');
    expect(commit).toHaveBeenCalledTimes(1);
    expect(result.narrativeSummary).toContain('新角色');
  });

  it('批量物品路径：打包 <entity_requests> → add_item/add_skill', async () => {
    const raw = `<entity_result>
      <skills><skill name="斩击" type="active">挥砍</skill></skills>
      <inventory><item name="药水" quantity="2" type="消耗品">恢复</item></inventory>
    </entity_result>`;
    const request: EntityGenRequest = {
      saveId: 'save-test',
      markers: [
        makeMarker(),
        makeMarker({ attributes: { entityType: 'skill' }, bodyText: '斩击' }),
      ],
      context: makeContext({
        characters: [
          {
            name: '主角',
            type: 'player',
            skills: [],
            inventory: [],
          } as never,
        ],
      }),
      endpoint: makeEndpoint(),
    };
    const result = await runEntityGenChain(request, makeDeps(raw));
    const ops = result.patches.map((p) => p.op);
    expect(ops).toContain('add_skill');
    expect(ops).toContain('add_item');
    expect(result.patches[0].target).toBe('characters.主角');
  });

  it('无 owner 且无玩家角色 → 空 patches（不抛）', async () => {
    const request: EntityGenRequest = {
      saveId: 'save-test',
      markers: [makeMarker()],
      context: makeContext(),
      endpoint: makeEndpoint(),
    };
    const result = await runEntityGenChain(request, makeDeps('<entity_result></entity_result>'));
    expect(result.patches).toHaveLength(0);
  });

  it('调用失败 → 空输出（角色路径无 <character> 块 → 上浮可读错误）', async () => {
    const request: EntityGenRequest = {
      saveId: 'save-test',
      marker: makeMarker({ attributes: { entityType: 'character' } }),
      context: makeContext(),
      endpoint: makeEndpoint(),
    };
    const deps: EntityGenDeps = { clientFactory: () => makeClient('', { error: 'boom' }) };
    await expect(runEntityGenChain(request, deps)).rejects.toThrow(/无法解析/);
  });
});

describe('buildEntityRequestsXML', () => {
  it('N 个 marker → N 个 <request>（保留真实 type，仅装备带 slot，owner 透传）', () => {
    const xml = buildEntityRequestsXML([
      makeMarker({ attributes: { entityType: 'equipment', owner: '理查德' }, bodyText: '长剑' }),
      makeMarker({ attributes: { entityType: 'skill', owner: '理查德' }, bodyText: '火球术' }),
      makeMarker({ attributes: { entityType: 'item', owner: '艾琳' }, bodyText: '治疗药水' }),
      makeMarker({ attributes: { entityType: 'status', owner: '艾琳' }, bodyText: '灼烧' }),
      makeMarker({ attributes: { entityType: 'ascension', owner: '理查德' }, bodyText: '星穹' }),
      makeMarker({ attributes: { entityType: '' as never, owner: '理查德' }, bodyText: '缺省' }),
    ]);
    expect(xml).toContain('<request type="equipment" slot="武器" owner="理查德">');
    expect(xml).toContain('<request type="skill" owner="理查德">');
    expect(xml).toContain('<request type="item" owner="艾琳">');
    expect(xml).toContain('<request type="status" owner="艾琳">');
    expect(xml).toContain('<request type="ascension" owner="理查德">');
    expect(xml).toContain('<request type="equipment" slot="身体" owner="理查德">');
    expect((xml.match(/<request /g) || []).length).toBe(6);
  });
});

describe('P1-21: runEntityItemGen 按各 marker 的 owner 分组生成补丁', () => {
  it('多 owner 批次按 owner 分组分别调用并投递至各自角色；单 owner 批次仅调用一次', async () => {
    const seenPrompts: string[] = [];
    let callCount = 0;
    const deps: EntityGenDeps = {
      clientFactory: () => ({
        chat: async (messages) => {
          callCount += 1;
          const prompt = messages.map((m) => m.content).join('\n');
          seenPrompts.push(prompt);
          if (prompt.includes('火球术')) {
            return {
              output:
                '<entity_result><skills><skill name="火球术" type="active">火</skill></skills></entity_result>',
              rawResponse: '',
              tokensUsed: 10,
              cacheHit: false,
              duration: 5,
            };
          }
          return {
            output:
              '<entity_result><inventory><item name="治疗药水" quantity="1" type="消耗品">回血</item></inventory></entity_result>',
            rawResponse: '',
            tokensUsed: 10,
            cacheHit: false,
            duration: 5,
          };
        },
      }),
    };

    const multiRes = await runEntityGenChain(
      {
        saveId: 'save-multi-owner',
        markers: [
          makeMarker({ attributes: { entityType: 'skill', owner: '理查德' }, bodyText: '火球术' }),
          makeMarker({ attributes: { entityType: 'item', owner: '艾琳' }, bodyText: '治疗药水' }),
        ],
        context: makeContext({
          characters: [{ name: '理查德', type: 'player', skills: [], inventory: [] } as never],
        }),
        endpoint: makeEndpoint(),
      },
      deps,
    );

    expect(callCount).toBe(2);
    expect(seenPrompts[0]).toContain('type="skill"');
    expect(seenPrompts[0]).not.toContain('治疗药水');
    expect(seenPrompts[1]).toContain('type="item"');
    expect(seenPrompts[1]).not.toContain('火球术');
    expect(multiRes.patches).toHaveLength(2);
    expect(multiRes.patches[0]).toMatchObject({ op: 'add_skill', target: 'characters.理查德' });
    expect(multiRes.patches[1]).toMatchObject({ op: 'add_item', target: 'characters.艾琳' });

    // 单 owner 批次（含省略 owner 回落到玩家同名）零额外请求
    callCount = 0;
    const singleRes = await runEntityGenChain(
      {
        saveId: 'save-single-owner',
        markers: [
          makeMarker({ attributes: { entityType: 'skill', owner: '理查德' }, bodyText: '火球术' }),
          makeMarker({ attributes: { entityType: 'item' }, bodyText: '蓝药' }),
        ],
        context: makeContext({
          characters: [{ name: '理查德', type: 'player', skills: [], inventory: [] } as never],
        }),
        endpoint: makeEndpoint(),
      },
      deps,
    );
    expect(callCount).toBe(1);
    expect(singleRes.patches.every((p) => p.target === 'characters.理查德')).toBe(true);
  });
});

// ========== 重铸 ==========

describe('重铸', () => {
  function makeOutput(): EntityGenOutput {
    return {
      skills: [
        {
          name: '火球术·改',
          description: 'x',
          type: 'active',
          replace: '火球术',
          protocolText: 'x',
        },
      ],
      equipment: [],
      inventory: [],
      statuses: [],
    };
  }

  it('buildRewritePatches：命中 replace → remove + add（同事务）', () => {
    const r = buildRewritePatches(makeOutput(), '理查德', '火球术');
    expect(r.ok).toBe(true);
    expect(r.patches[0].op).toBe('remove_skill');
    expect(r.patches[1].op).toBe('add_skill');
  });

  it('buildRewritePatches：未命中 → ok:false + reason', () => {
    const r = buildRewritePatches(makeOutput(), '理查德', '不存在的技能');
    expect(r.ok).toBe(false);
    expect(r.reason).toContain('replace');
  });

  it('rewriteLoadoutItem：命中 → commit 一次；未命中 → ok:false', async () => {
    const commit = vi.fn(async () => {});
    const target: RewriteTarget = {
      kind: 'skill',
      entry: { name: '火球术', description: 'old', type: 'active' },
    };
    const request = {
      saveId: 'save-test',
      characterId: '理查德',
      target,
      context: makeContext(),
      endpoint: makeEndpoint(),
    };
    const out = `<entity_result><skills><skill name="火球术·改" type="active" replace="火球术">x</skill></skills></entity_result>`;
    const r = await rewriteLoadoutItem(request, makeDeps(out, { commitDomainCommand: commit }));
    expect(r.ok).toBe(true);
    expect(commit).toHaveBeenCalledTimes(1);

    const r2 = await rewriteLoadoutItem(
      {
        ...request,
        target: { kind: 'skill', entry: { name: '目标', description: '', type: 'active' } },
      },
      makeDeps(out),
    );
    expect(r2.ok).toBe(false);
  });
});

// ========== callEntityGenForCraft ==========

describe('callEntityGenForCraft', () => {
  it('把 item_requests 作为 ENTITY_REQUEST 注入，产出 EntityGenOutput', async () => {
    const out = await callEntityGenForCraft(
      '<request type="equipment">长剑</request>',
      '<craft_output/>',
      { context: makeContext(), endpoint: makeEndpoint(), saveId: 'save-test' },
      makeDeps(
        '<entity_result><equipment><equip slot="武器" name="长剑">x</equip></equipment></entity_result>',
      ),
    );
    expect(out.equipment[0].name).toBe('长剑');
  });
});

// ========== $chargen ==========

describe('$chargen', () => {
  it('暴露 generate / assemble', () => {
    expect($chargen.generate).toBe(runEntityGenChain);
    expect($chargen.assemble).toBe(assembleCharacterState);
  });
});

// ========== CTX-04: 世界书局部筛选、工具门控与诊断 ==========

describe('CTX-04: entity_gen 入口统一世界书筛选、工具门控与诊断', () => {
  function makeAgentConfig(overrides: Partial<AgentConfig> = {}): AgentConfig {
    return {
      agentId: 'entity_gen',
      enabled: true,
      apiEndpointId: 'ep-test',
      model: 'deepseek-chat',
      temperature: 0.7,
      maxTokens: 2048,
      topP: 1,
      frequencyPenalty: 0,
      presencePenalty: 0,
      retryOnFail: false,
      timeout: 60000,
      userId: 'u-test',
      promptTemplate: { fixedSystem: '', fixedExamples: '' },
      systemPrompt: '你是实体生成代理。',
      toolsEnabled: true,
      ...overrides,
    };
  }

  function makeTestWorldBooks(): WorldBook[] {
    return [
      {
        id: 'wb-rules',
        name: '规则书',
        partition: 'combat_extra',
        entries: [
          {
            uid: 't:combat_extra/core_stats',
            name: '核心数值表',
            content: '核心数值规则正文',
            enabled: true,
            key: [],
            keysecondary: [],
            selectiveLogic: 0,
            order: 1,
            position: 0,
            extra: { lore: { audiences: ['entity_gen'], section: 'turn' } },
          },
          {
            uid: 't:combat_extra/quality_effect_limits',
            name: '品质效果限定',
            content: '品质词条上限正文',
            enabled: true,
            key: [],
            keysecondary: [],
            selectiveLogic: 0,
            order: 2,
            position: 0,
            extra: { lore: { audiences: ['entity_gen'], section: 'turn' } },
          },
          {
            uid: 't:combat_extra/skill_equipment_item_generation',
            name: '技能装备道具生成规则',
            content: '技能装备道具生成正文',
            enabled: true,
            key: [],
            keysecondary: [],
            selectiveLogic: 0,
            order: 3,
            position: 0,
            extra: { lore: { audiences: ['entity_gen'], section: 'turn' } },
          },
          {
            uid: 't:combat_extra/status_rules',
            name: '状态规则',
            content: '状态持续时间规则正文',
            enabled: true,
            key: [],
            keysecondary: [],
            selectiveLogic: 0,
            order: 4,
            position: 0,
            extra: { lore: { audiences: ['entity_gen'], section: 'turn' } },
          },
        ],
      },
      {
        id: 'wb-extra',
        name: '价格与命名书',
        partition: 'extra_setting',
        entries: [
          {
            uid: 't:extra_setting/economic_price_guide',
            name: '[经济价格指南]',
            content: '物价基准正文',
            enabled: true,
            key: [],
            keysecondary: [],
            selectiveLogic: 0,
            order: 5,
            position: 0,
            extra: { lore: { audiences: ['entity_gen'], section: 'fixed' } },
          },
          {
            uid: 't:extra_setting/character_naming',
            name: '[角色命名指导]',
            content: '命名规则正文',
            enabled: true,
            key: [],
            keysecondary: [],
            selectiveLogic: 0,
            order: 6,
            position: 0,
            extra: { lore: { audiences: ['entity_gen'], section: 'fixed' } },
          },
        ],
      },
      {
        id: 'wb-faction',
        name: '势力名录',
        partition: 'faction',
        entries: [
          {
            uid: 't:faction/distant_city',
            name: '[遥远城邦]',
            content: '无关遥远城邦名录正文',
            enabled: true,
            key: [],
            keysecondary: [],
            selectiveLogic: 0,
            order: 10,
            position: 0,
            extra: {
              lore: {
                audiences: ['entity_gen'],
                section: 'turn',
                activation: { locations: ['遥远城邦'], keywords: ['遥远城邦'] },
              },
            },
          },
          {
            uid: 't:faction/disabled_city',
            name: '[停用城邦]',
            content: '停用城邦绝密正文',
            enabled: false,
            key: [],
            keysecondary: [],
            selectiveLogic: 0,
            order: 11,
            position: 0,
            extra: {
              lore: {
                audiences: ['entity_gen'],
                section: 'turn',
                activation: { locations: ['停用城邦'], keywords: ['停用城邦'] },
              },
            },
          },
        ],
      },
      {
        id: 'wb-industry',
        name: '产业书',
        partition: 'industry',
        entries: [
          {
            uid: 't:industry/smithing_and_equipment',
            name: '[锻造与装备]',
            content: '铁匠锻造工艺规范',
            enabled: true,
            key: [],
            keysecondary: [],
            selectiveLogic: 0,
            order: 12,
            position: 0,
            extra: {
              lore: {
                audiences: ['entity_gen'],
                section: 'turn',
                activation: { keywords: ['锻造', '铁匠', '装备'] },
              },
            },
          },
        ],
      },
    ];
  }

  it('批量装备生成、重铸与制作链均应用同一世界书筛选，记录完整诊断且排除无关城邦', async () => {
    const books = makeTestWorldBooks();
    const cfg = makeAgentConfig();
    const capturedPrompts: string[] = [];

    const clientFactory = (): EntityGenClient => ({
      chatWithTools: async (req) => {
        capturedPrompts.push(req.messages.map((m) => m.content).join('\n'));
        return {
          output:
            '<entity_result><equipment><equip slot="武器" name="普通铁剑" replace="旧铁剑" quality="普通">锋利</equip></equipment></entity_result>',
          rawResponse: '',
          tokensUsed: 1200,
          cacheHit: false,
          duration: 50,
          providerRounds: [
            { round: 1, tokensUsed: 900, promptTokens: 820, cacheHit: false, duration: 25 },
            { round: 2, tokensUsed: 1100, promptTokens: 980, cacheHit: true, duration: 25 },
          ],
        };
      },
    });

    const ctx = makeContext({
      characters: [{ name: '主角', type: 'player', skills: [], inventory: [] } as never],
    });

    // 1. 普通铁剑批量路径
    const itemRes = await runEntityGenChain(
      {
        saveId: 's-ctx04',
        markers: [
          makeMarker({
            attributes: { entityType: 'equipment', owner: '主角' },
            bodyText: '普通铁剑',
          }),
        ],
        context: ctx,
        endpoint: makeEndpoint(),
        configs: [cfg],
        worldBooks: books,
      },
      { clientFactory },
    );
    expect(capturedPrompts[0]).toContain('品质词条上限正文');
    expect(capturedPrompts[0]).toContain('铁匠锻造工艺规范');
    expect(capturedPrompts[0]).not.toContain('无关遥远城邦名录正文');
    expect(capturedPrompts[0]).not.toContain('停用城邦绝密正文');
    expect(itemRes.diagnostics).toBeDefined();
    expect(itemRes.diagnostics!.lore.countsByCategory.faction ?? 0).toBe(0);
    expect(itemRes.diagnostics!.postRenderLoreChars).toBeGreaterThan(0);
    expect(itemRes.diagnostics!.providerRounds).toBe(2);
    expect(itemRes.diagnostics!.peakRoundTokens).toBe(980);
    expect(itemRes.diagnostics!.peakRoundChars).toBeGreaterThan(0);

    // 2. 重铸路径
    const rewriteRes = await rewriteLoadoutItem(
      {
        saveId: 's-ctx04',
        characterId: '主角',
        target: {
          kind: 'equipment',
          entry: { name: '旧铁剑', description: '普通铁剑', slot: '武器', stats: {} },
        },
        userDescription: '补全普通铁剑数值',
        context: ctx,
        endpoint: makeEndpoint(),
        configs: [cfg],
        worldBooks: books,
      },
      { clientFactory },
    );
    expect(rewriteRes.ok).toBe(true);
    expect(capturedPrompts[1]).not.toContain('无关遥远城邦名录正文');
    expect(rewriteRes.diagnostics!.lore.countsByCategory.faction ?? 0).toBe(0);

    // 3. 制作链 → entity_gen 路径
    const craftOut = await callItemGenForCraft(
      {
        success: true,
        productName: '普通铁剑',
        quality: '普通',
        rating: '成功',
        checkSummary: '锻造成功',
        itemRequests: [
          { type: 'equipment', slot: '武器', quality: '普通', description: '刚出炉的普通铁剑' },
        ],
        narrative: '锻造完成',
        craftParams: {
          industry: '锻造',
          targetQuality: '普通',
          stage: '成品',
          quantity: 1,
          materials: '精铁锭x2',
          expGained: 10,
          fpGained: 0,
        },
      },
      {
        saveId: 's-ctx04',
        marker: {
          type: 'craft_gen_request',
          rawContent: '',
          position: 0,
          attributes: { characterId: '主角', industry: '锻造' },
          bodyText: '锻造铁剑',
        } as never,
        storyOutput: '',
        context: ctx,
        endpoint: makeEndpoint(),
        configs: [cfg],
        worldBooks: books,
      },
      {
        clientFactory: () => ({
          chat: async () => ({
            output: '',
            rawResponse: '',
            tokensUsed: 0,
            cacheHit: false,
            duration: 0,
          }),
          chatWithTools: clientFactory().chatWithTools,
        }),
      },
    );
    expect(craftOut.equipment[0].name).toBe('普通铁剑');
    expect(capturedPrompts[2]).toContain('铁匠锻造工艺规范');
    expect(capturedPrompts[2]).not.toContain('无关遥远城邦名录正文');
  });

  it('review-仅允许 get_inventory 时不得挂载 query_lore', async () => {
    const books = makeTestWorldBooks();
    const cfg = makeAgentConfig({ toolsEnabled: true, allowedToolIds: ['get_inventory'] });
    const ctx = makeContext({
      characters: [{ name: '主角', type: 'player', skills: [], inventory: [] } as never],
    });

    let seenToolNames: string[] = [];
    const toolRes = await runEntityGenChain(
      {
        saveId: 's-tool',
        markers: [
          makeMarker({
            attributes: { entityType: 'equipment', owner: '主角' },
            bodyText: '普通铁剑',
          }),
        ],
        context: ctx,
        endpoint: makeEndpoint(),
        configs: [cfg],
        worldBooks: books,
      },
      {
        clientFactory: () => ({
          chatWithTools: async (req) => {
            seenToolNames = req.tools.map((t) => t.function.name);
            return {
              output:
                '<entity_result><equipment><equip slot="武器" name="普通铁剑">x</equip></equipment></entity_result>',
              rawResponse: '',
              tokensUsed: 500,
              cacheHit: false,
              duration: 10,
            };
          },
        }),
      },
    );

    expect(seenToolNames).not.toContain(ENTITY_LORE_QUERY_TOOL_NAME);
    expect(toolRes.diagnostics?.loreQueryToolEnabled).toBe(false);
  });

  it('allowedToolIds 白名单在注册与执行两处统一生效（空列表 / 显式排除 / 显式允许 / undefined + craft 链）', async () => {
    const books = makeTestWorldBooks();
    const ctx = makeContext({
      characters: [
        {
          name: '主角',
          type: 'player',
          skills: [],
          inventory: [{ name: '精铁锭', quantity: 2, type: '材料', rarity: '普通' }],
        } as never,
      ],
    });
    const okReply = {
      output:
        '<entity_result><equipment><equip slot="武器" name="普通铁剑">x</equip></equipment></entity_result>',
      rawResponse: '',
      tokensUsed: 300,
      cacheHit: false,
      duration: 5,
    };

    // 1. allowedToolIds: []（空数组）→ 不挂载任何工具，且拦截所有工具执行（含 query_lore 与 get_inventory）
    let emptySeenTools: string[] = ['sentinel'];
    let emptyToolChoice = '';
    const emptyRes = await runEntityGenChain(
      {
        saveId: 's-wl-empty',
        markers: [
          makeMarker({
            attributes: { entityType: 'equipment', owner: '主角' },
            bodyText: '普通铁剑',
          }),
        ],
        context: ctx,
        endpoint: makeEndpoint(),
        configs: [makeAgentConfig({ toolsEnabled: true, allowedToolIds: [] })],
        worldBooks: books,
      },
      {
        clientFactory: () => ({
          chatWithTools: async (req, executor) => {
            emptySeenTools = req.tools.map((t) => t.function.name);
            emptyToolChoice = req.tool_choice;
            await expect(
              executor(ENTITY_LORE_QUERY_TOOL_NAME, { query: '遥远城邦' }),
            ).rejects.toThrow(/白名单/);
            await expect(executor('get_inventory', { characterId: '主角' })).rejects.toThrow(
              /白名单/,
            );
            return okReply;
          },
        }),
      },
    );
    expect(emptySeenTools).toEqual([]);
    expect(emptyToolChoice).toBe('none');
    expect(emptyRes.diagnostics?.toolsEnabled).toBe(false);
    expect(emptyRes.diagnostics?.loreQueryToolEnabled).toBe(false);

    // 2. allowedToolIds: ['get_inventory'] → 仅注册/允许 get_inventory，拒绝越权调用 query_lore 和 roll_d20
    let onlyInvTools: string[] = [];
    const onlyInvRes = await runEntityGenChain(
      {
        saveId: 's-wl-excl',
        markers: [
          makeMarker({
            attributes: { entityType: 'equipment', owner: '主角' },
            bodyText: '普通铁剑',
          }),
        ],
        context: ctx,
        endpoint: makeEndpoint(),
        configs: [makeAgentConfig({ toolsEnabled: true, allowedToolIds: ['get_inventory'] })],
        worldBooks: books,
      },
      {
        clientFactory: () => ({
          chatWithTools: async (req, executor) => {
            onlyInvTools = req.tools.map((t) => t.function.name);
            const invResult = await executor('get_inventory', { characterId: '主角' });
            expect(invResult.itemCount).toBe(1);
            await expect(
              executor(ENTITY_LORE_QUERY_TOOL_NAME, { query: '遥远城邦' }),
            ).rejects.toThrow(/白名单/);
            await expect(executor('roll_d20', {})).rejects.toThrow(/白名单/);
            return okReply;
          },
        }),
      },
    );
    expect(onlyInvTools).toEqual(['get_inventory']);
    expect(onlyInvRes.diagnostics?.toolsEnabled).toBe(true);
    expect(onlyInvRes.diagnostics?.loreQueryToolEnabled).toBe(false);

    // 3. allowedToolIds: ['get_inventory', 'query_lore'] → 仅注册并允许这两项，仍拒绝 roll_d20
    let explicitTools: string[] = [];
    const explicitRes = await runEntityGenChain(
      {
        saveId: 's-wl-incl',
        markers: [
          makeMarker({
            attributes: { entityType: 'equipment', owner: '主角' },
            bodyText: '普通铁剑',
          }),
        ],
        context: ctx,
        endpoint: makeEndpoint(),
        configs: [
          makeAgentConfig({
            toolsEnabled: true,
            allowedToolIds: ['get_inventory', ENTITY_LORE_QUERY_TOOL_NAME],
          }),
        ],
        worldBooks: books,
      },
      {
        clientFactory: () => ({
          chatWithTools: async (req, executor) => {
            explicitTools = req.tools.map((t) => t.function.name);
            const invResult = await executor('get_inventory', { characterId: '主角' });
            expect(invResult.itemCount).toBe(1);
            const loreResult = await executor(ENTITY_LORE_QUERY_TOOL_NAME, { query: '遥远城邦' });
            expect(loreResult.found).toBe(true);
            await expect(executor('roll_d20', {})).rejects.toThrow(/白名单/);
            return okReply;
          },
        }),
      },
    );
    expect(explicitTools).toEqual(['get_inventory', ENTITY_LORE_QUERY_TOOL_NAME]);
    expect(explicitRes.diagnostics?.toolsEnabled).toBe(true);
    expect(explicitRes.diagnostics?.loreQueryToolEnabled).toBe(true);

    // 4. craft → entity_gen 链同样严格遵守 allowedToolIds（注册与执行一致）
    let craftSeenTools: string[] = [];
    await callEntityGenForCraft(
      '<request type="equipment" slot="武器" quality="普通">普通铁剑</request>',
      '<craft_output><product_name>普通铁剑</product_name></craft_output>',
      {
        saveId: 's-wl-craft',
        context: ctx,
        endpoint: makeEndpoint(),
        configs: [makeAgentConfig({ toolsEnabled: true, allowedToolIds: ['get_inventory'] })],
        worldBooks: books,
      },
      {
        clientFactory: () => ({
          chatWithTools: async (req, executor) => {
            craftSeenTools = req.tools.map((t) => t.function.name);
            await expect(
              executor(ENTITY_LORE_QUERY_TOOL_NAME, { query: '遥远城邦' }),
            ).rejects.toThrow(/白名单/);
            return okReply;
          },
        }),
      },
    );
    expect(craftSeenTools).toEqual(['get_inventory']);
  });

  it('query_lore 在 entity_gen 工具调用中渲染有效 EJS 并抑制失败模板源码，绝不返回 <% 或 %>', async () => {
    const books = makeTestWorldBooks();
    const factionBook = books.find((b) => b.partition === 'faction')!;
    factionBook.entries.push(
      {
        uid: 't:faction/ejs_ok_city',
        name: '[动态可渲染城邦]',
        content: '城邦当前领主：<%- stats.领主名 %>',
        enabled: true,
        key: ['动态可渲染城邦'],
        keysecondary: [],
        selectiveLogic: 0,
        order: 23,
        position: 0,
        extra: { lore: { audiences: ['story', 'entity_gen'], section: 'turn' } },
      },
      {
        uid: 't:faction/ejs_fail_city',
        name: '[动态报错城邦]',
        content: '内部模板：<%- nonexistentRuntimeHelper("secret") %>',
        enabled: true,
        key: ['动态报错城邦'],
        keysecondary: [],
        selectiveLogic: 0,
        order: 24,
        position: 0,
        extra: {
          lore: {
            audiences: ['story', 'entity_gen'],
            section: 'turn',
            summary: '动态报错城邦摘要',
          },
        },
      },
    );

    const cfg = makeAgentConfig({ toolsEnabled: true });
    const ctx = makeContext({
      statData: { 领主名: '莱昂' },
      characters: [{ name: '主角', type: 'player', skills: [], inventory: [] } as never],
    });

    let okQueryResult: any;
    let failQueryResult: any;
    await runEntityGenChain(
      {
        saveId: 's-ejs-query',
        markers: [
          makeMarker({
            attributes: { entityType: 'equipment', owner: '主角' },
            bodyText: '普通铁剑',
          }),
        ],
        context: ctx,
        endpoint: makeEndpoint(),
        configs: [cfg],
        worldBooks: books,
      },
      {
        clientFactory: () => ({
          chatWithTools: async (_req, executor) => {
            okQueryResult = await executor(ENTITY_LORE_QUERY_TOOL_NAME, {
              query: 't:faction/ejs_ok_city',
            });
            failQueryResult = await executor(ENTITY_LORE_QUERY_TOOL_NAME, {
              query: 't:faction/ejs_fail_city',
            });
            return {
              output:
                '<entity_result><equipment><equip slot="武器" name="普通铁剑">x</equip></equipment></entity_result>',
              rawResponse: '',
              tokensUsed: 400,
              cacheHit: false,
              duration: 5,
            };
          },
        }),
      },
    );

    expect(okQueryResult.found).toBe(true);
    expect(okQueryResult.matches[0].content).toContain('城邦当前领主：莱昂');
    expect(okQueryResult.matches[0].content).not.toContain('<%');
    expect(okQueryResult.matches[0].content).not.toContain('%>');

    expect(failQueryResult.found).toBe(true);
    expect(failQueryResult.matches[0].templateSuppressed).toBe(true);
    expect(failQueryResult.matches[0].content).toContain('动态报错城邦摘要');
    expect(failQueryResult.matches[0].content).not.toContain('nonexistentRuntimeHelper');
    expect(JSON.stringify(failQueryResult)).not.toContain('<%');
    expect(JSON.stringify(failQueryResult)).not.toContain('%>');
  });

  it('端点支持工具时按需挂载只读 query_lore 并严格拦截停用条目；不支持工具时关闭工具调用并回落 chat', async () => {
    const books = makeTestWorldBooks();
    const cfg = makeAgentConfig({ toolsEnabled: true });
    const ctx = makeContext({
      characters: [{ name: '主角', type: 'player', skills: [], inventory: [] } as never],
    });

    // A. 支持工具：query_lore 可补查被省略的合法条目，但绝不返回停用条目
    let seenToolNames: string[] = [];
    let validQueryResult: any;
    let disabledQueryResult: any;

    const toolRes = await runEntityGenChain(
      {
        saveId: 's-tool',
        markers: [
          makeMarker({
            attributes: { entityType: 'equipment', owner: '主角' },
            bodyText: '普通铁剑',
          }),
        ],
        context: ctx,
        endpoint: makeEndpoint(),
        configs: [cfg],
        worldBooks: books,
      },
      {
        clientFactory: () => ({
          chatWithTools: async (req, executor) => {
            seenToolNames = req.tools.map((t) => t.function.name);
            validQueryResult = await executor(ENTITY_LORE_QUERY_TOOL_NAME, { query: '遥远城邦' });
            disabledQueryResult = await executor(ENTITY_LORE_QUERY_TOOL_NAME, {
              query: '停用城邦',
            });
            return {
              output:
                '<entity_result><equipment><equip slot="武器" name="普通铁剑">x</equip></equipment></entity_result>',
              rawResponse: '',
              tokensUsed: 500,
              cacheHit: false,
              duration: 10,
            };
          },
        }),
      },
    );

    expect(toolRes.diagnostics?.toolsEnabled).toBe(true);
    expect(toolRes.diagnostics?.loreQueryToolEnabled).toBe(true);
    expect(seenToolNames).toContain(ENTITY_LORE_QUERY_TOOL_NAME);
    expect(validQueryResult.found).toBe(true);
    expect(validQueryResult.matches[0].uid).toBe('t:faction/distant_city');
    expect(disabledQueryResult.found).toBe(false);

    // B. 端点禁用工具（bodyOmitPaths 剔除 /tools）：绝不调 chatWithTools，不启用 query_lore，回落 chat
    const chatWithToolsSpy = vi.fn();
    const chatSpy = vi.fn(async () => ({
      output:
        '<entity_result><equipment><equip slot="武器" name="普通铁剑">x</equip></equipment></entity_result>',
      rawResponse: '',
      tokensUsed: 400,
      cacheHit: false,
      duration: 10,
    }));

    const noToolRes = await runEntityGenChain(
      {
        saveId: 's-notool',
        markers: [
          makeMarker({
            attributes: { entityType: 'equipment', owner: '主角' },
            bodyText: '普通铁剑',
          }),
        ],
        context: ctx,
        endpoint: makeEndpoint({ bodyOmitPaths: ['/tools'] }),
        configs: [cfg],
        worldBooks: books,
      },
      {
        clientFactory: () => ({
          chatWithTools: chatWithToolsSpy,
          chat: chatSpy,
        }),
      },
    );

    expect(chatWithToolsSpy).not.toHaveBeenCalled();
    expect(chatSpy).toHaveBeenCalledTimes(1);
    expect(noToolRes.diagnostics?.toolsEnabled).toBe(false);
    expect(noToolRes.diagnostics?.loreQueryToolEnabled).toBe(false);
  });
});
