/**
 * entity-lore-filter.test.ts — CTX-04 实体生成世界书局部筛选单元测试（全脱敏合成夹具）
 *
 * 验收覆盖：
 * (a) 普通铁剑请求排除无关城市/势力名录与无关种族/旅行工具条目
 * (b) 异地角色保留出身文化、出身势力（含依赖父国）与种族资料，排除无关城邦
 * (c) 混合批次保留各类必需规则并集且无重复
 * (d) 禁用条目绝不被依赖闭包、白名单或查询工具重新带入
 * (e) 严格遵守 audiences 上限、硬排除 excludeKeywords 与必选/白名单规则
 * (f) 模板装配与 EJS 求值（lore.get / lore.list）前统一生效
 * (g) 端点工具能力门控与只读 query_lore 权限边界
 */

import { describe, it, expect } from 'vitest';
import type {
  AgentConfig,
  AgentContext,
  ApiEndpoint,
  CharacterState,
  WorldBook,
  WorldBookEntry,
  WorldBookPartition,
} from '../../../src/core/types/types';
import { createDefaultCharacterState } from '../../../src/core/types/types';
import {
  endpointSupportsToolCalls,
  ENTITY_LORE_QUERY_TOOL_NAME,
  executeEntityLoreQueryTool,
  filterEntityLoreForRequest,
  inferEntityLoreFilterRequestFromLocalParams,
  resolveAllowedTools,
  createEntityLoreQueryTool,
} from '../../../src/core/content/entity-lore-filter';
import {
  buildAgentMessages,
  buildAgentMessagesAsync,
  buildReadOnlyEjsContext,
} from '../../../src/core/prompts/agent-templates';
import { FailClosedBackend, getEjsBackend, setEjsBackend } from '../../../src/core/ejs/ejs-backend';

// ========== 合成世界书夹具（零私有语料） ==========

function makeEntry(
  partition: WorldBookPartition,
  slug: string,
  name: string,
  content: string,
  overrides: Partial<WorldBookEntry> & { lore?: NonNullable<WorldBookEntry['extra']>['lore'] } = {},
): WorldBookEntry {
  const { lore, ...rest } = overrides;
  return {
    uid: `synth:${partition}/${slug}`,
    name,
    content,
    enabled: true,
    key: [],
    keysecondary: [],
    selectiveLogic: 0,
    order: 10,
    position: 0,
    extra: {
      lore: {
        audiences: ['story', 'entity_gen'],
        ...lore,
      },
    },
    ...rest,
  };
}

function makeBook(
  id: string,
  name: string,
  partition: WorldBookPartition,
  entries: WorldBookEntry[],
): WorldBook {
  return { id, name, partition, entries };
}

function buildSyntheticWorldBooks(): WorldBook[] {
  return [
    makeBook('wb-world', '世界设定书', 'world_setting', [
      makeEntry('world_setting', 'world_rules', '[世界规则]', '世界基础法则与遭遇尺度', {
        order: 1,
        lore: { audiences: ['story', 'entity_gen'], section: 'fixed' },
      }),
      makeEntry('world_setting', 'life_and_social_tiers', '[生命层级与社会阶级]', '层级上限表', {
        order: 2,
        lore: { audiences: ['story', 'entity_gen'], section: 'fixed' },
      }),
      makeEntry('world_setting', 'path_to_godhood', '[登神长阶]', '登神要素与权能规则', {
        order: 3,
        lore: { audiences: ['story', 'entity_gen'], section: 'fixed' },
      }),
    ]),
    makeBook('wb-combat', '生成规则书', 'combat_extra', [
      makeEntry('combat_extra', 'core_stats', '核心数值表', 'T1-T7 核心数值倍率', {
        order: 10,
        lore: { audiences: ['entity_gen'], section: 'turn' },
      }),
      makeEntry(
        'combat_extra',
        'skill_equipment_item_generation',
        '技能装备道具生成规则',
        '生成格式与数值约定 {{getvar::核心加成}}',
        { order: 11, lore: { audiences: ['entity_gen'], section: 'turn' } },
      ),
      makeEntry('combat_extra', 'quality_effect_limits', '品质效果限定', '普通至神话词条上限', {
        order: 12,
        lore: { audiences: ['entity_gen'], section: 'turn' },
      }),
      makeEntry('combat_extra', 'status_rules', '状态规则', '增益与减益持续时间规则', {
        order: 13,
        lore: { audiences: ['entity_gen'], section: 'turn' },
      }),
      makeEntry('combat_extra', 'combat_protocol_overview', '战斗协议概览', '精简战斗兼容参考', {
        order: 14,
        lore: { audiences: ['entity_gen'], section: 'turn' },
      }),
      makeEntry('combat_extra', 'combat_protocol', '战斗协议', '冗长战斗回合主持协议', {
        order: 15,
        lore: { audiences: ['combat', 'entity_gen'], section: 'turn' },
      }),
    ]),
    makeBook('wb-extra', '额外设定书', 'extra_setting', [
      makeEntry('extra_setting', 'character_naming', '[角色命名指导]', '角色命名音节与文化规则', {
        order: 20,
        lore: { audiences: ['entity_gen'], section: 'fixed' },
      }),
      makeEntry('extra_setting', 'economic_price_guide', '[经济价格指南]', '装备与道具物价基准', {
        order: 21,
        lore: { audiences: ['entity_gen'], section: 'fixed' },
      }),
      makeEntry('extra_setting', 'quality_effect_limits', '[品质效果限定]', '叙事侧重复品质规则', {
        order: 22,
        lore: { audiences: ['story', 'entity_gen'], section: 'fixed' },
      }),
      makeEntry('extra_setting', 'long_distance_travel', '[长途移动与地理参考]', '超长航线地图表', {
        order: 23,
        lore: { audiences: ['story', 'entity_gen'], section: 'turn', required: true },
      }),
      makeEntry('extra_setting', 'story_only_secret', '[仅叙事可见]', '绝密叙事设定', {
        order: 24,
        lore: { audiences: ['story'], section: 'fixed' },
      }),
    ]),
    makeBook('wb-race', '种族书', 'race', [
      makeEntry('race', 'overview', '[种族概览]', '大陆主要种族分类', {
        order: 30,
        lore: { audiences: ['story', 'entity_gen'], section: 'fixed' },
      }),
      makeEntry('race', 'human', '[种族-人类]', '人类血脉与适应力', {
        order: 31,
        lore: {
          audiences: ['story', 'entity_gen'],
          section: 'turn',
          activation: { keywords: ['人类'] },
        },
      }),
      makeEntry('race', 'elf', '[种族-精灵]', '精灵血脉与林地亲和', {
        order: 32,
        lore: {
          audiences: ['story', 'entity_gen'],
          section: 'turn',
          activation: { keywords: ['精灵'] },
        },
      }),
      makeEntry('race', 'dwarf', '[种族-矮人]', '矮人血脉与山地锻造', {
        order: 33,
        lore: {
          audiences: ['story', 'entity_gen'],
          section: 'turn',
          activation: { keywords: ['矮人'] },
        },
      }),
    ]),
    makeBook('wb-faction', '势力书', 'faction', [
      makeEntry('faction', 'overview', '[势力概览]', '大陆主要势力总览', {
        order: 40,
        lore: { audiences: ['story', 'entity_gen'], section: 'fixed' },
      }),
      makeEntry('faction', 'river_kingdom', '[河谷王国]', '河谷王国总览', {
        order: 41,
        lore: {
          audiences: ['story', 'entity_gen'],
          section: 'region',
          activation: { locations: ['河谷王国'], keywords: ['河谷王国'] },
        },
      }),
      makeEntry('faction', 'river_kingdom_culture', '[河谷王国-文化]', '河谷王国地方礼俗与文化', {
        order: 42,
        lore: {
          audiences: ['story', 'entity_gen'],
          section: 'region',
          activation: { locations: ['河谷王国'], keywords: ['河谷王国'] },
        },
      }),
      makeEntry('faction', 'windport_town', '[河谷王国-风港镇]', '风港镇港口市集设定', {
        order: 43,
        lore: {
          audiences: ['story', 'entity_gen'],
          section: 'turn',
          dependsOn: ['synth:faction/river_kingdom'],
          activation: { locations: ['风港镇'], keywords: ['风港镇'] },
        },
      }),
      makeEntry('faction', 'forest_duchy', '[林境公国]', '林境公国总览', {
        order: 44,
        lore: {
          audiences: ['story', 'entity_gen'],
          section: 'region',
          activation: { locations: ['林境公国'], keywords: ['林境公国'] },
        },
      }),
      makeEntry('faction', 'forest_duchy_culture', '[林境公国-文化]', '林境公国巡林与古歌文化', {
        order: 45,
        lore: {
          audiences: ['story', 'entity_gen'],
          section: 'region',
          activation: { locations: ['林境公国'], keywords: ['林境公国'] },
        },
      }),
      makeEntry('faction', 'starwood_city', '[林境公国-星林城]', '星林城树冠都城设定', {
        order: 46,
        lore: {
          audiences: ['story', 'entity_gen'],
          section: 'turn',
          dependsOn: ['synth:faction/forest_duchy'],
          activation: { locations: ['星林城'], keywords: ['星林城'] },
        },
      }),
      makeEntry('faction', 'frost_citadel', '[北境寒堡-雪原城]', '无关北境城邦名录', {
        order: 47,
        lore: {
          audiences: ['story', 'entity_gen'],
          section: 'turn',
          activation: { locations: ['雪原城'], keywords: ['雪原城'] },
        },
      }),
      makeEntry('faction', 'sand_empire', '[沙海国]', '无关沙漠国度设定', {
        order: 48,
        lore: {
          audiences: ['story', 'entity_gen'],
          section: 'region',
          activation: { locations: ['沙海国'], keywords: ['沙海国'] },
        },
      }),
    ]),
    makeBook('wb-industry', '产业书', 'industry', [
      makeEntry('industry', 'smithing_and_equipment', '[锻造与装备]', '锻造工艺与铁匠规范', {
        order: 50,
        lore: {
          audiences: ['story', 'entity_gen'],
          section: 'turn',
          activation: { keywords: ['锻造', '铁匠', '装备'] },
        },
      }),
      makeEntry('industry', 'alchemy', '[炼金]', '炼金药剂调配规则', {
        order: 51,
        lore: {
          audiences: ['story', 'entity_gen'],
          section: 'turn',
          activation: { keywords: ['炼金'] },
        },
      }),
      makeEntry('industry', 'material_gathering_and_trade', '[材料采集与贸易]', '采集与商贸规则', {
        order: 52,
        lore: {
          audiences: ['story', 'entity_gen'],
          section: 'turn',
          activation: { keywords: ['材料', '采集', '贸易'] },
        },
      }),
    ]),
    makeBook('wb-core', '核心书', 'system_core', [
      makeEntry(
        'system_core',
        'sample_core',
        '示例核心',
        '{{setvar::核心加成::额外词条校验}}超长核心人设正文',
        {
          order: 60,
          lore: { audiences: ['story', 'entity_gen'], section: 'turn', required: true },
        },
      ),
    ]),
  ];
}

function makeEntityConfig(overrides: Partial<AgentConfig> = {}): AgentConfig {
  return {
    agentId: 'entity_gen',
    enabled: true,
    apiEndpointId: 'ep-1',
    model: 'test-model',
    temperature: 0.7,
    maxTokens: 2048,
    topP: 1,
    frequencyPenalty: 0,
    presencePenalty: 0,
    retryOnFail: false,
    timeout: 60000,
    userId: 'u-1',
    promptTemplate: { fixedSystem: '', fixedExamples: '' },
    systemPrompt: '你是实体生成代理。',
    toolsEnabled: true,
    ...overrides,
  };
}

function makeContext(overrides: Partial<AgentContext> = {}): AgentContext {
  const player: CharacterState = createDefaultCharacterState({
    name: '林恩',
    type: 'player',
    race: '人类',
    tier: 1,
    level: 3,
    location: '河谷王国-风港镇',
  });
  return {
    userInput: '查看装备',
    history: [],
    worldBooks: [],
    characters: [player],
    variables: {},
    plotEvents: [],
    memories: [],
    agentOutputs: new Map(),
    ...overrides,
  };
}

// ========== Acceptance Tests ==========

describe('entity-lore-filter (CTX-04)', () => {
  it('(a) 普通铁剑请求：保留装备核心规则与锻造产业，排除无关城市/势力名录、无关种族与旅行条目', () => {
    const books = buildSyntheticWorldBooks();
    const res = filterEntityLoreForRequest(books, {
      items: [
        {
          entityType: 'equipment',
          owner: '林恩',
          slot: '武器',
          material: '普通精铁',
          bodyText: '一把普通铁剑，铁匠铺常见制式单手剑',
        },
      ],
      sceneLocation: '河谷王国-风港镇',
    });

    const keys = new Set(res.diagnostics.selectedKeys);
    // 必需规则：品质、生成规则、核心数值、价格 + 锻造产业
    expect(keys.has('synth:combat_extra/quality_effect_limits')).toBe(true);
    expect(keys.has('synth:combat_extra/skill_equipment_item_generation')).toBe(true);
    expect(keys.has('synth:combat_extra/core_stats')).toBe(true);
    expect(keys.has('synth:extra_setting/economic_price_guide')).toBe(true);
    expect(keys.has('synth:industry/smithing_and_equipment')).toBe(true);

    // 排除重复品质规则、旅行条目、完整战斗协议、无关城市/势力/种族/仅叙事条目
    expect(keys.has('synth:extra_setting/quality_effect_limits')).toBe(false);
    expect(keys.has('synth:extra_setting/long_distance_travel')).toBe(false);
    expect(keys.has('synth:combat_extra/combat_protocol')).toBe(false);
    expect(keys.has('synth:extra_setting/story_only_secret')).toBe(false);
    expect(keys.has('synth:faction/frost_citadel')).toBe(false);
    expect(keys.has('synth:faction/sand_empire')).toBe(false);
    expect(keys.has('synth:faction/windport_town')).toBe(false);
    expect(keys.has('synth:faction/starwood_city')).toBe(false);
    expect(keys.has('synth:race/elf')).toBe(false);
    expect(keys.has('synth:race/dwarf')).toBe(false);
    expect(res.diagnostics.countsByCategory.faction ?? 0).toBe(0);
    expect(res.diagnostics.selectedEntryCount).toBeLessThan(res.diagnostics.baselineEntryCount);
  });

  it('(b) 异地角色请求：保留出身城市、出身势力（含依赖父国与出身文化）、种族与命名/层级规则，排除无关城邦', () => {
    const books = buildSyntheticWorldBooks();
    const res = filterEntityLoreForRequest(books, {
      items: [
        {
          entityType: 'character',
          characterName: '希尔薇',
          race: '精灵',
          tier: 'T2',
          originLocation: '星林城',
          currentLocation: '河谷王国-风港镇',
          bodyText: '来自星林城的精灵斥候，在风港镇打探消息',
        },
      ],
      sceneLocation: '河谷王国-风港镇',
    });

    const keys = new Set(res.diagnostics.selectedKeys);
    // 角色必需规则
    expect(keys.has('synth:extra_setting/character_naming')).toBe(true);
    expect(keys.has('synth:race/overview')).toBe(true);
    expect(keys.has('synth:world_setting/life_and_social_tiers')).toBe(true);
    expect(keys.has('synth:combat_extra/skill_equipment_item_generation')).toBe(true);
    expect(keys.has('synth:combat_extra/quality_effect_limits')).toBe(true);
    expect(keys.has('synth:combat_extra/status_rules')).toBe(true);
    expect(keys.has('synth:combat_extra/core_stats')).toBe(true);
    // 出身种族 + 出身城邦 + 依赖父国 + 出身国文化 + 当前城镇与当地文化
    expect(keys.has('synth:race/elf')).toBe(true);
    expect(keys.has('synth:faction/starwood_city')).toBe(true);
    expect(keys.has('synth:faction/forest_duchy')).toBe(true);
    expect(keys.has('synth:faction/forest_duchy_culture')).toBe(true);
    expect(keys.has('synth:faction/windport_town')).toBe(true);
    expect(keys.has('synth:faction/river_kingdom')).toBe(true);
    expect(keys.has('synth:faction/river_kingdom_culture')).toBe(true);
    // 无关城邦、无关国家与无关种族一律排除
    expect(keys.has('synth:faction/frost_citadel')).toBe(false);
    expect(keys.has('synth:faction/sand_empire')).toBe(false);
    expect(keys.has('synth:race/dwarf')).toBe(false);
  });

  it('(c) 混合批次请求：合并各类必需规则与场景补充并去重（零重复 UID）', () => {
    const books = buildSyntheticWorldBooks();
    const res = filterEntityLoreForRequest(books, {
      items: [
        { entityType: 'equipment', owner: '林恩', slot: '武器', bodyText: '精铁短剑' },
        { entityType: 'item', owner: '林恩', bodyText: '草药炼金药剂' },
        { entityType: 'skill', owner: '林恩', bodyText: '迅捷斩击战技' },
        { entityType: 'status', owner: '林恩', bodyText: '短暂灼烧减益' },
        { entityType: 'ascension', owner: '林恩', bodyText: '初阶星火要素' },
      ],
      characters: [
        createDefaultCharacterState({
          name: '林恩',
          type: 'player',
          race: '矮人',
          tier: 2,
          level: 5,
        }),
      ],
    });

    const keys = res.diagnostics.selectedKeys;
    // 无重复 key
    expect(new Set(keys).size).toBe(keys.length);
    const keySet = new Set(keys);
    // 装备价格 + 技能战斗概览 + 状态规则 + 登神长阶 + 炼金/锻造产业 + 技能归属者种族(矮人)
    expect(keySet.has('synth:extra_setting/economic_price_guide')).toBe(true);
    expect(keySet.has('synth:combat_extra/combat_protocol_overview')).toBe(true);
    expect(keySet.has('synth:combat_extra/status_rules')).toBe(true);
    expect(keySet.has('synth:world_setting/path_to_godhood')).toBe(true);
    expect(keySet.has('synth:industry/alchemy')).toBe(true);
    expect(keySet.has('synth:industry/smithing_and_equipment')).toBe(true);
    expect(keySet.has('synth:race/dwarf')).toBe(true);
    // 无关城邦仍排除
    expect(keySet.has('synth:faction/frost_citadel')).toBe(false);
  });

  it('(d) 禁用条目绝不被依赖闭包、显式白名单或 query_lore 工具重新带入', async () => {
    const books = buildSyntheticWorldBooks();
    const factionBook = books.find((b) => b.partition === 'faction')!;
    const forestDuchy = factionBook.entries.find((e) => e.uid === 'synth:faction/forest_duchy')!;
    forestDuchy.enabled = false;

    const res = filterEntityLoreForRequest(books, {
      items: [
        {
          entityType: 'character',
          race: '精灵',
          originLocation: '星林城',
          bodyText: '来自星林城的旅人',
        },
      ],
      whitelistKeys: ['synth:faction/forest_duchy', 'synth:faction/starwood_city'],
    });

    const selected = new Set(res.diagnostics.selectedKeys);
    const valid = new Set(res.validEntries.map((r) => r.key));
    // 禁用条目不可出现，依赖它的星林城也被合法性闸门拒绝
    expect(selected.has('synth:faction/forest_duchy')).toBe(false);
    expect(selected.has('synth:faction/starwood_city')).toBe(false);
    expect(valid.has('synth:faction/forest_duchy')).toBe(false);
    expect(valid.has('synth:faction/starwood_city')).toBe(false);
    expect(res.diagnostics.rejectedRoots).toContainEqual({
      key: 'synth:faction/starwood_city',
      dependencyKey: 'synth:faction/forest_duchy',
      reason: 'disabled',
    });

    // query_lore 工具也绝不返回禁用条目或依赖失效条目
    const queryDisabled = await executeEntityLoreQueryTool({ query: '林境公国' }, res.validEntries);
    const matchedUids = ((queryDisabled.matches as Array<{ uid: string }>) ?? []).map((m) => m.uid);
    expect(matchedUids).not.toContain('synth:faction/forest_duchy');
    expect(matchedUids).not.toContain('synth:faction/starwood_city');
  });

  it('(e) 严格遵守 audiences 上限、硬排除 excludeKeywords 与显式白名单/全局必选规则', () => {
    const books = buildSyntheticWorldBooks();
    const extraBook = books.find((b) => b.partition === 'extra_setting')!;
    extraBook.entries.push(
      makeEntry(
        'extra_setting',
        'custom_required_rule',
        '自定义全局必选规则',
        '全局必须遵守的数值约束',
        {
          order: 25,
          lore: { audiences: ['entity_gen'], section: 'fixed', required: true },
        },
      ),
      makeEntry('extra_setting', 'excluded_rule', '触发硬排除的规则', '出现禁词即排除', {
        order: 26,
        lore: {
          audiences: ['entity_gen'],
          section: 'fixed',
          required: true,
          activation: { excludeKeywords: ['禁忌词'] },
        },
      }),
    );

    const res = filterEntityLoreForRequest(books, {
      items: [{ entityType: 'item', bodyText: '带有禁忌词的普通包裹' }],
      whitelistKeys: [
        'synth:extra_setting/story_only_secret', // 不在 entity_gen audiences 内 → 必须拒绝
        'synth:extra_setting/excluded_rule', // 命中硬排除 → 必须拒绝
        'synth:faction/sand_empire', // 权限内且有效 → 白名单保留
      ],
    });

    const selected = new Set(res.diagnostics.selectedKeys);
    expect(selected.has('synth:extra_setting/custom_required_rule')).toBe(true);
    expect(selected.has('synth:faction/sand_empire')).toBe(true);
    expect(selected.has('synth:extra_setting/story_only_secret')).toBe(false);
    expect(selected.has('synth:extra_setting/excluded_rule')).toBe(false);
  });

  it('(f) 模板装配与 EJS 求值（lore.get / lore.list）前统一生效，同时保留合法字面 setvar 定义', async () => {
    const books = buildSyntheticWorldBooks();
    const combatBook = books.find((b) => b.partition === 'combat_extra')!;
    combatBook.entries.push(
      makeEntry(
        'combat_extra',
        'ejs_probe',
        '核心数值探测',
        '探测结果: 寒堡=<%= lore.get("[北境寒堡-雪原城]") || "FILTERED" %> | 势力列表=<%= lore.list("势力书").join(",") || "EMPTY" %>',
        {
          order: 19,
          lore: { audiences: ['entity_gen'], section: 'turn', required: true },
        },
      ),
    );

    const cfg = makeEntityConfig();
    const ctx = makeContext();
    const localParams = {
      ENTITY_REQUEST:
        '<entity_requests><request type="equipment" slot="武器">一把普通铁剑</request></entity_requests>',
      REWRITE_TARGET: '',
      REWRITE_REASON: '',
      CRAFT_RESULT: '',
    };

    const asyncMsgs = await buildAgentMessagesAsync(
      'entity_gen',
      ctx,
      [cfg],
      books,
      [],
      localParams,
    );
    const asyncText = asyncMsgs![0].content;
    // EJS lore.get/lore.list 无法读取被局部筛选裁掉的无关城邦
    expect(asyncText).toContain('寒堡=FILTERED');
    expect(asyncText).toContain('势力列表=EMPTY');
    expect(asyncText).not.toContain('无关北境城邦名录');
    // 已选规则内的 {{getvar::核心加成}} 仍能从合法可读的 system_core 字面定义正常解析
    expect(asyncText).toContain('额外词条校验');
    // 而 system_core 的超长人设正文不会整段灌入普通铁剑提示词
    expect(asyncText).not.toContain('超长核心人设正文');

    // 同步 buildAgentMessages 路径同样在 EJS 求值前收窄
    const syncMsgs = buildAgentMessages('entity_gen', ctx, [cfg], books, [], localParams);
    const syncText = syncMsgs![0].content;
    expect(syncText).toContain('寒堡=FILTERED');
    expect(syncText).not.toContain('无关北境城邦名录');
  });

  it('(g) endpointSupportsToolCalls 门控与 localParams 推断覆盖所有入口形态', () => {
    const baseEp: ApiEndpoint = {
      id: 'ep-1',
      name: 'ep',
      provider: 'openai',
      baseUrl: 'https://api.example.com',
      apiKey: 'k',
      defaultModel: 'm',
      models: ['m'],
      timeout: 30000,
    };
    const cfg = makeEntityConfig({ toolsEnabled: true });
    const clientWithTools = { chatWithTools: async () => ({}) };

    expect(endpointSupportsToolCalls(baseEp, cfg, clientWithTools)).toBe(true);
    expect(endpointSupportsToolCalls(baseEp, cfg, {})).toBe(false);
    expect(
      endpointSupportsToolCalls(baseEp, makeEntityConfig({ toolsEnabled: false }), clientWithTools),
    ).toBe(false);
    expect(
      endpointSupportsToolCalls({ ...baseEp, bodyOmitPaths: ['/tools'] }, cfg, clientWithTools),
    ).toBe(false);
    expect(
      endpointSupportsToolCalls(
        { ...baseEp, bodyOverrides: { tool_choice: 'none' } },
        cfg,
        clientWithTools,
      ),
    ).toBe(false);
    expect(
      endpointSupportsToolCalls(
        { ...baseEp, supportsTools: false } as ApiEndpoint,
        cfg,
        clientWithTools,
      ),
    ).toBe(false);

    const inferredChar = inferEntityLoreFilterRequestFromLocalParams(makeContext(), {
      ENTITY_REQUEST: '实体类型: character\n种族: 精灵\n势力: 林境公国\n来自星林城',
    });
    expect(inferredChar.items[0].entityType).toBe('character');
    expect(inferredChar.items[0].race).toBe('精灵');
    expect(inferredChar.items[0].faction).toBe('林境公国');
  });

  it('(h) resolveAllowedTools 统一区分 undefined / 空数组 / 显式排除 / 显式允许', () => {
    const invTool = {
      type: 'function' as const,
      function: { name: 'get_inventory', description: 'inv', parameters: { type: 'object' } },
    };
    const diceTool = {
      type: 'function' as const,
      function: { name: 'roll_d20', description: 'd20', parameters: { type: 'object' } },
    };
    const candidates = [invTool, diceTool, createEntityLoreQueryTool()];

    const undefRes = resolveAllowedTools(candidates, undefined);
    expect(undefRes.tools.map((t) => t.function.name)).toEqual([
      'get_inventory',
      'roll_d20',
      ENTITY_LORE_QUERY_TOOL_NAME,
    ]);
    expect(undefRes.allowedToolNames.has(ENTITY_LORE_QUERY_TOOL_NAME)).toBe(true);

    const emptyRes = resolveAllowedTools(candidates, []);
    expect(emptyRes.tools).toEqual([]);
    expect(emptyRes.allowedToolNames.size).toBe(0);

    const excludedRes = resolveAllowedTools(candidates, ['get_inventory']);
    expect(excludedRes.tools.map((t) => t.function.name)).toEqual(['get_inventory']);
    expect(excludedRes.allowedToolNames.has(ENTITY_LORE_QUERY_TOOL_NAME)).toBe(false);

    const includedRes = resolveAllowedTools(candidates, [
      'get_inventory',
      ENTITY_LORE_QUERY_TOOL_NAME,
    ]);
    expect(includedRes.tools.map((t) => t.function.name)).toEqual([
      'get_inventory',
      ENTITY_LORE_QUERY_TOOL_NAME,
    ]);
    expect(includedRes.allowedToolNames.has(ENTITY_LORE_QUERY_TOOL_NAME)).toBe(true);
    expect(includedRes.allowedToolNames.has('roll_d20')).toBe(false);
  });

  it('(i) query_lore 复用正常 EJS 渲染管线，安全展开动态条目、隔离写副作用，并对失败/不可展开模板绝不泄露 <% 或 %>', async () => {
    const books = buildSyntheticWorldBooks();
    const factionBook = books.find((b) => b.partition === 'faction')!;
    factionBook.entries.push(
      makeEntry(
        'faction',
        'dynamic_clean_city',
        '[动态晴港城]',
        '晴港城主=<%- stats.城主 || "未知" %>；加成={{getvar::核心加成}}<% setvar("污染标记", "should_not_leak") %>',
        {
          order: 49,
          lore: { audiences: ['story', 'entity_gen'], section: 'turn', summary: '晴港城动态摘要' },
        },
      ),
      makeEntry(
        'faction',
        'dynamic_broken_city',
        '[动态残缺城]',
        '残缺模板：<%- missingCustomHelper("不会存在") %> 绝对不可外泄源码',
        {
          order: 50,
          lore: { audiences: ['story', 'entity_gen'], section: 'turn', summary: '残缺城只读摘要' },
        },
      ),
      makeEntry(
        'faction',
        'dynamic_literal_tag_city',
        '[动态字面标签城]',
        '输出字面标记：<%%= raw %>',
        {
          order: 51,
          lore: { audiences: ['story', 'entity_gen'], section: 'turn' },
        },
      ),
      makeEntry(
        'faction',
        'dynamic_disabled_city',
        '[停用动态城]',
        '绝密停用动态正文：<%- stats.城主 %>',
        {
          order: 52,
          enabled: false,
          lore: { audiences: ['story', 'entity_gen'], section: 'turn' },
        },
      ),
    );

    const filterRes = filterEntityLoreForRequest(books, {
      items: [{ entityType: 'equipment', owner: '林恩', slot: '武器', bodyText: '普通铁剑' }],
      sceneLocation: '河谷王国-风港镇',
    });

    const drafts = new Map<string, { base: Record<string, any>; draft: Record<string, any> }>();
    const ctx = makeContext({
      statData: { 城主: '艾琳' },
      variables: { sys: { 原始变量: '保留' } },
      ejsVarsDrafts: drafts,
    });
    const readOnlyEjs = buildReadOnlyEjsContext(
      'entity_gen',
      ctx,
      makeEntityConfig({ ejsVarsCommit: true }),
      [makeEntityConfig()],
      books,
      books,
    );
    // 只读上下文绝不向 ejsVarsDrafts 登记写草稿
    expect(drafts.size).toBe(0);

    // 1. 正常动态条目：完整渲染 stats + {{getvar}}，且不回写宿主变量
    const cleanRes = await executeEntityLoreQueryTool(
      { query: 'synth:faction/dynamic_clean_city' },
      filterRes.validEntries,
      { ejsContext: readOnlyEjs },
    );
    expect(cleanRes.found).toBe(true);
    const cleanMatch = (cleanRes.matches as Array<Record<string, any>>)[0];
    expect(cleanMatch.content).toContain('晴港城主=艾琳');
    expect(cleanMatch.content).toContain('加成=额外词条校验');
    expect(cleanMatch.content).not.toContain('<%');
    expect(cleanMatch.content).not.toContain('%>');
    expect(cleanMatch.templateSuppressed).toBeUndefined();
    expect((ctx.variables as Record<string, any>).sys).toEqual({ 原始变量: '保留' });
    expect((readOnlyEjs.vars as Record<string, any>)['污染标记']).toBeUndefined();

    // 2. EJS 求值失败的动态条目：绝不返回原始模板源码，返回安全诊断提示
    const brokenRes = await executeEntityLoreQueryTool(
      { query: 'synth:faction/dynamic_broken_city' },
      filterRes.validEntries,
      { ejsContext: readOnlyEjs },
    );
    expect(brokenRes.found).toBe(true);
    const brokenMatch = (brokenRes.matches as Array<Record<string, any>>)[0];
    expect(brokenMatch.templateSuppressed).toBe(true);
    expect(brokenMatch.content).toContain('已隐藏原始模板源码');
    expect(brokenMatch.content).toContain('残缺城只读摘要');
    expect(brokenMatch.content).not.toContain('missingCustomHelper');
    expect(brokenMatch.content).not.toContain('<%');
    expect(brokenMatch.content).not.toContain('%>');
    expect(JSON.stringify(brokenRes)).not.toContain('<%');
    expect(JSON.stringify(brokenRes)).not.toContain('%>');

    // 3. 渲染后仍残留 <% / %> 字面标签的动态条目：同样拦截不返回
    const literalRes = await executeEntityLoreQueryTool(
      { query: 'synth:faction/dynamic_literal_tag_city' },
      filterRes.validEntries,
      { ejsContext: readOnlyEjs },
    );
    const literalMatch = (literalRes.matches as Array<Record<string, any>>)[0];
    expect(literalMatch.templateSuppressed).toBe(true);
    expect(JSON.stringify(literalRes)).not.toContain('<%');
    expect(JSON.stringify(literalRes)).not.toContain('%>');

    // 4. 停用动态条目依然严格拦截
    const disabledRes = await executeEntityLoreQueryTool(
      { query: '停用动态城' },
      filterRes.validEntries,
      { ejsContext: readOnlyEjs },
    );
    expect(disabledRes.found).toBe(false);

    // 5. FailClosedBackend 下：动态条目绝不回退源码，静态条目正常返回
    const prevBackend = getEjsBackend();
    setEjsBackend(new FailClosedBackend('测试隔离不可用'));
    try {
      const failClosedDynamic = await executeEntityLoreQueryTool(
        { query: 'synth:faction/dynamic_clean_city' },
        filterRes.validEntries,
        { ejsContext: readOnlyEjs },
      );
      const fcMatch = (failClosedDynamic.matches as Array<Record<string, any>>)[0];
      expect(fcMatch.templateSuppressed).toBe(true);
      expect(JSON.stringify(failClosedDynamic)).not.toContain('<%');
      expect(JSON.stringify(failClosedDynamic)).not.toContain('%>');

      const failClosedStatic = await executeEntityLoreQueryTool(
        { query: 'synth:faction/frost_citadel' },
        filterRes.validEntries,
        { ejsContext: readOnlyEjs },
      );
      const staticMatch = (failClosedStatic.matches as Array<Record<string, any>>)[0];
      expect(staticMatch.content).toContain('无关北境城邦名录');
      expect(staticMatch.templateSuppressed).toBeUndefined();
    } finally {
      setEjsBackend(prevBackend);
    }
  });
});
