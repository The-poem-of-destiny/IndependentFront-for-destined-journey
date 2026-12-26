import { describe, expect, it } from 'vitest';
import { applyFloorPluginPatch } from '@engine/plugins/floor-plugin-commands';
import { translatePluginCommands } from '@engine/plugins/plugin-commands';
import { buildAgentMessagesAsync } from '@engine/prompts/agent-templates';
import {
  buildStoryContextV2Messages,
  hydrateMissingFixedLore,
} from '@engine/prompts/story-context-v2';
import { missingWorkshopEntries } from '@engine/turn/creation';
import { assemblePrompt } from '@engine/turn/prompt';
import { renderTemplates } from '@engine/turn/prompt/templates';
import { userLore } from '@engine/turn/prompt/user-lore';
import {
  extractBuilderProfiles,
  promptVisualProfiles,
  storyVisualProfiles,
  stripBuilderBlocks,
} from '@engine/turn/visual-profile';
import type { FloorData } from '@engine/turn/floor-store';
import type { CardPrompt, TemplateState } from '@engine/turn/prompt/types';
import type { ReplayRules } from '@engine/turn/replay';
import type { AgentConfig, AgentContext, WorldBook } from '@engine/types/types';
import { createDefaultCharacterState } from '@engine/types/types';

function makeCard(): CardPrompt {
  return {
    user: '旅人',
    character: '旁白',
    preset: '测试预设',
    context: 8192,
    sampling: { maxTokens: 512 },
    blocks: [
      { id: 'worldInfoBefore', marker: true, role: 'system', content: '', depth: null },
      { id: 'chatHistory', marker: true, role: 'system', content: '', depth: null },
    ],
    lore: [
      {
        id: 1,
        order: 10,
        constant: true,
        keys: ['状态'],
        secondary: [],
        all: false,
        position: 0,
        depth: 4,
        sticky: 0,
        exclude: false,
        prevent: true,
        content:
          '<status_current_variables>\n<%= (function(){ const cleanData = getMessageVar("stat_data"); return YAML.stringify(cleanData, { blockQuote: \'literal\' }); })() %>\n</status_current_variables>',
      },
      {
        id: 2,
        order: 20,
        constant: true,
        keys: ['情报'],
        secondary: [],
        all: false,
        position: 0,
        depth: 4,
        sticky: 0,
        exclude: false,
        prevent: true,
        content: '变量=<%= getvar("guild.rank") %>|读取=<%= getwi("", "3") %>',
      },
      {
        id: 3,
        order: 30,
        constant: false,
        keys: ['密文'],
        secondary: [],
        all: false,
        position: 0,
        depth: 4,
        sticky: 0,
        exclude: true,
        prevent: true,
        content: '暗语已命中',
      },
    ],
    regex: [],
    projection: 1,
  };
}

describe('P1-2: 原卡楼层工坊 char-info-ejs-builder 剥离与 visual-profile 接线', () => {
  const builderEntry = [
    '<%# char-info-ejs-builder:start:v2 %>',
    '<%',
    'const profile = {',
    '  "characterName": "艾莉丝",',
    '  "custom_racecolor": "#aa55ff",',
    '  "custom_tiercolor": "#11cc88",',
    '  "登场台词": "命运之轮{已然}转动！",',
    '  "avatarUrl": "https://cdn.example.com/alice-avatar.png",',
    '  "gallery": [',
    '    { "viewer_visible": false, "sources": ["https://cdn.example.com/hidden.png"] },',
    '    { "title": "常服", "sources": ["https://cdn.example.com/alice-main.png", "javascript:alert(1)"] }',
    '  ]',
    '};',
    'setLocalVar(\'char_info.profiles["艾莉丝"]\', profile);',
    '%>',
    '<%# char-info-ejs-builder:end:v2 %>',
    '',
    '艾莉丝是星辉学院的年轻占星师。',
  ].join('\n');

  it('静态剥离 builder 脚本块并保留纯人设正文与带花括号的登场台词', () => {
    expect(stripBuilderBlocks(builderEntry)).toBe('艾莉丝是星辉学院的年轻占星师。');
    expect(extractBuilderProfiles(builderEntry)).toEqual({
      艾莉丝: {
        custom_racecolor: '#AA55FF',
        custom_tiercolor: '#11CC88',
        登场台词: '命运之轮{已然}转动！',
        cover_url: 'https://cdn.example.com/alice-avatar.png',
        gallery: [
          { viewer_visible: false },
          { sources: ['https://cdn.example.com/alice-main.png'] },
        ],
      },
    });
  });

  it('userLore 不把 JS 源码喂给模型，且 assemblePrompt 注入 visual-profile 打通首次登场', async () => {
    const workshopBook: WorldBook = {
      id: 'workshop:alice-pack',
      name: '艾莉丝工坊',
      partition: 'creative_workshop',
      builtIn: false,
      entries: [
        {
          uid: 'workshop.alice-pack:creative_workshop/alice_0000000000000001',
          name: '艾莉丝',
          content: builderEntry,
          enabled: true,
          key: ['艾莉丝'],
          keysecondary: [],
          selectiveLogic: 0,
          order: 10,
          position: 0,
          extra: {
            workshop: {
              projectId: 'alice-pack',
              projectName: '艾莉丝工坊',
              sourceUid: 1,
              sourceComment: '艾莉丝',
              constant: false,
              sourceHash: 'abc',
            },
          },
        },
      ],
    };
    const extra = userLore(
      [workshopBook],
      [],
      makeCard(),
      { location: '星辉学院', recentText: '听说艾莉丝今晚会来' },
      new Set(),
      new Set(['workshop:alice-pack']),
    );
    expect(extra.lore).toHaveLength(1);
    expect(extra.lore[0]).toContain('艾莉丝是星辉学院的年轻占星师。');
    expect(extra.lore[0]).not.toContain('setLocalVar');
    expect(extra.lore[0]).not.toContain('char-info-ejs-builder');
    expect(extra.workshopProfiles?.['艾莉丝']).toBeDefined();

    const rules: ReplayRules = {
      contentId: 'demo',
      initial: {},
      opening: '',
      plan: { version: '1' },
      prompt: makeCard(),
      geo: { places: [] },
      normalize: (s) => s,
      apply: (s) => ({ stat: s, runtime: {}, warnings: [] }),
    };
    const parent: FloorData = {
      contentId: 'demo',
      stat: { 主角: { 姓名: '旅人' }, 世界: { 地点: '星辉学院', 天气: '晴' } },
      runtime: { kind: 'opening', meta: { pluginVariables: { guild: { rank: '黄金' } } } },
      input: '',
      raw: '',
      text: '',
      operations: [],
    };
    const assembled = await assemblePrompt(rules, parent, [], '你好艾莉丝', {
      seed: 1,
      ...extra,
      pluginState: JSON.stringify({ 插件变量: { guild: { rank: '黄金' } } }),
    });
    const combined = assembled.messages.map((m) => m.content).join('\n');
    expect(combined).not.toContain('char-info-ejs-builder');
    expect(combined).toContain('变量=黄金|读取=暗语已命中');
    expect(combined).toContain('插件变量');
    expect(promptVisualProfiles(assembled.state.locals)).toEqual({
      艾莉丝: {
        raceColor: '#AA55FF',
        tierColor: '#11CC88',
        entranceQuote: '命运之轮{已然}转动！',
        portraitUrls: ['https://cdn.example.com/alice-main.png'],
      },
    });
    expect(
      storyVisualProfiles({ template: assembled.state }, '<char_info>\n姓名: 艾莉丝\n</char_info>'),
    ).toEqual({
      艾莉丝: {
        raceColor: '#AA55FF',
        tierColor: '#11CC88',
        entranceQuote: '命运之轮{已然}转动！',
        portraitUrls: ['https://cdn.example.com/alice-main.png'],
      },
    });
  });
});

describe('P1-5: 原卡楼层插件命令（add_item+equip_item / 已装备改删 / add_character 上限）', () => {
  function runCommands(
    stat: Record<string, unknown>,
    commands: Array<{ type: string; [key: string]: unknown }>,
  ) {
    const translated = translatePluginCommands({
      commands,
      expect: [],
      saveId: 's1',
      playerName: '主角',
      declared: commands.map((c) => c.type),
    });
    if (!translated.ok) throw new Error(translated.message);
    const draft = { stat, meta: {} as Record<string, unknown> };
    for (const patch of translated.patches) {
      applyFloorPluginPatch(draft, patch, 's1', undefined, 1);
    }
    return draft;
  }

  it('add_item 省略 effects 后紧接 equip_item 正常穿戴，并支持对已穿戴装备执行 update / remove / transfer', () => {
    const stat = {
      主角: {
        姓名: '主角',
        生命值: { 当前: 50, 上限: { _基础: 50, 额外: 0 } },
        背包: {},
        装备: {},
      },
      关系列表: { 伙伴: { 背包: {}, 装备: {} } },
    };
    const afterEquip = runCommands(stat, [
      { type: 'item.grant', item: { name: '铁剑', type: '装备', description: '朴素长剑' } },
      { type: 'item.equip', name: '铁剑', slot: '武器' },
    ]);
    expect((afterEquip.stat.主角 as Record<string, any>).装备['铁剑']).toMatchObject({
      位置: '武器',
      描述: '朴素长剑',
      效果: {},
    });

    // 更新已穿戴装备
    const afterUpdate = runCommands(afterEquip.stat, [
      { type: 'item.update', name: '铁剑', changes: { description: '精炼长剑' } },
    ]);
    expect((afterUpdate.stat.主角 as Record<string, any>).装备['铁剑'].描述).toBe('精炼长剑');

    // 转交已穿戴且带生命值上限加成的装备，同时扣回上限.额外
    const statWithBonus = {
      主角: {
        姓名: '主角',
        生命值: { 当前: 50, 上限: { _基础: 50, 额外: 0 } },
        背包: {},
        装备: {},
      },
      关系列表: { 伙伴: { 背包: {}, 装备: {} } },
    };
    const equippedBonus = runCommands(statWithBonus, [
      {
        type: 'item.grant',
        item: { name: '生命之戒', type: '装备', effects: { 祝福: '生命值上限+20' } },
      },
      { type: 'item.equip', name: '生命之戒', slot: '饰品' },
    ]);
    expect((equippedBonus.stat.主角 as Record<string, any>).生命值.上限.额外).toBe(20);

    const transferred = runCommands(equippedBonus.stat, [
      { type: 'item.transfer', name: '生命之戒', to: '伙伴' },
    ]);
    expect((transferred.stat.主角 as Record<string, any>).装备['生命之戒']).toBeUndefined();
    expect((transferred.stat.主角 as Record<string, any>).生命值.上限.额外).toBe(0);
    expect((transferred.stat.关系列表 as Record<string, any>).伙伴.背包['生命之戒'].数量).toBe(1);

    // 移除已穿戴装备
    const equippedToRemove = runCommands(
      {
        主角: {
          姓名: '主角',
          生命值: { 当前: 50, 上限: { _基础: 50, 额外: 0 } },
          背包: {},
          装备: {},
        },
        关系列表: {},
      },
      [
        { type: 'item.grant', item: { name: '圆盾', type: '装备' } },
        { type: 'item.equip', name: '圆盾', slot: '副手' },
        { type: 'item.remove', name: '圆盾', quantity: 1 },
      ],
    );
    expect((equippedToRemove.stat.主角 as Record<string, any>).装备['圆盾']).toBeUndefined();
    expect((equippedToRemove.stat.主角 as Record<string, any>).背包['圆盾']).toBeUndefined();
  });

  it('add_character 默认上限归属 _基础、额外为 0，不再在原卡自动化后翻倍', () => {
    const draft = runCommands({ 主角: { 姓名: '主角' }, 关系列表: {} }, [
      { type: 'character.add', character: { name: '新旅伴', type: 'npc' } },
    ]);
    const npc = (draft.stat.关系列表 as Record<string, any>)['新旅伴'];
    expect(npc.生命值.上限).toEqual({ _基础: 100, 额外: 0 });
    expect(npc.法力值.上限).toEqual({ _基础: 50, 额外: 0 });
    expect(npc.体力值.上限).toEqual({ _基础: 50, 额外: 0 });
  });
});

describe('P1-9: missingWorkshopEntries 非破坏性检测未安装工坊核心与条目', () => {
  it('准确检出未安装的核心与扩展条目，忽略已安装和显式停用的项目', () => {
    const creation = {
      name: '旅人',
      persona: '{}',
      openingPrompt: '出发',
      core: { uid: 'workshop:core-1', name: '炼金核心', order: 0, keys: [] },
      characters: [],
      disabledCharacters: [],
      extraEntries: [
        { uid: 'workshop:ext-installed', name: '已装扩展', order: 0, keys: [] },
        {
          uid: 'workshop.ext-missing:creative_workshop/item_0000000000000001',
          name: '未装扩展',
          order: 0,
          keys: [],
        },
      ],
    };
    const res = missingWorkshopEntries(creation, undefined, new Set(['ext-installed']));
    expect(res.missingCore?.name).toBe('炼金核心');
    expect(res.missingEntries.map((e) => e.name)).toEqual(['未装扩展', '炼金核心']);

    // v2 显式停用核心后不再报缺核心
    const disabled = missingWorkshopEntries(
      creation,
      { workshopEntriesVersion: 2, workshopEntries: [] },
      new Set(),
    );
    expect(disabled.missingCore).toBeUndefined();
    expect(disabled.missingEntries).toEqual([]);
  });
});

describe('P1-10: EJS getwi / lore.get / lore.list 键域与命名空间 UID 兼容', () => {
  it('支持 book.id（含 charLoreBook）、命名空间 uid 与工坊 sourceUid 查找，且遵守 audiences', async () => {
    const worldBooks: WorldBook[] = [
      {
        id: 'world_setting',
        name: '世界观设定',
        partition: 'world_setting',
        builtIn: true,
        entries: [
          {
            uid: 'fated:world_setting/magic_rule',
            name: '魔导法则',
            content: '魔力遵循守恒律',
            enabled: true,
            key: [],
            keysecondary: [],
            selectiveLogic: 0,
            order: 10,
            position: 0,
            extra: { lore: { audiences: ['story'], section: 'fixed' } },
          },
          {
            uid: 'fated:world_setting/reader',
            name: '读取器',
            content:
              'byCharBook=<%= getwi(charLoreBook, "魔导法则") %>;byUid=<%= lore.get("fated:world_setting/magic_rule") %>;byList=<%= lore.list(charLoreBook).join(",") %>;bySource=<%= lore.get("99") %>;blocked=<%= lore.get("fated:world_setting/secret") %>',
            enabled: true,
            key: [],
            keysecondary: [],
            selectiveLogic: 0,
            order: 20,
            position: 0,
            extra: { lore: { audiences: ['story'], section: 'turn' } },
          },
          {
            uid: 'fated:world_setting/secret',
            name: '不可见条目',
            content: '绝密',
            enabled: true,
            key: [],
            keysecondary: [],
            selectiveLogic: 0,
            order: 25,
            position: 0,
            extra: { lore: { audiences: ['vars_update'], section: 'fixed' } },
          },
        ],
      },
      {
        id: 'workshop:p99',
        name: '工坊拓展',
        partition: 'creative_workshop',
        builtIn: false,
        entries: [
          {
            uid: 'workshop.p99:creative_workshop/legacy_0000000000000001',
            name: '旧条目',
            content: '工坊正文',
            enabled: true,
            key: [],
            keysecondary: [],
            selectiveLogic: 0,
            order: 30,
            position: 0,
            extra: {
              lore: { audiences: ['story'], section: 'turn' },
              workshop: {
                projectId: 'p99',
                projectName: '工坊拓展',
                sourceUid: 99,
                sourceComment: '旧条目',
                sourceHash: 'h',
              },
            },
          },
        ],
      },
    ];
    const ctx: AgentContext = {
      userInput: '测试',
      history: [],
      worldBooks: [],
      characters: [],
      variables: {},
      plotEvents: [],
      memories: [],
      agentOutputs: new Map(),
    };
    const config: AgentConfig = {
      agentId: 'story',
      enabled: true,
      apiEndpointId: '',
      model: '',
      temperature: 0.7,
      maxTokens: 1000,
      topP: 1,
      frequencyPenalty: 0,
      presencePenalty: 0,
      retryOnFail: false,
      timeout: 30000,
      userId: 'test',
      promptTemplate: { fixedSystem: 'sys', fixedExamples: '' },
      systemPrompt: 'sys',
      template: '{{LORE_BOOK_DYNAMIC}}',
    };
    const messages = await buildAgentMessagesAsync('story', ctx, [config], worldBooks);
    expect(messages).not.toBeNull();
    const out = (messages ?? []).map((m) => m.content).join('\n');
    expect(out).toContain('byCharBook=魔力遵循守恒律');
    expect(out).toContain('byUid=魔力遵循守恒律');
    expect(out).toContain('byList=魔导法则,读取器');
    expect(out).toContain('bySource=工坊正文');
    expect(out).toContain('blocked=');
    expect(out).not.toContain('绝密');
  });

  it('楼层 renderTemplates 对齐 TavernHelper.getVariables().stat_data 且不混入内部桥接键', async () => {
    const state: TemplateState = { locals: {}, macros: {}, sticky: {} };
    const trace = {
      preset: 'p',
      active: [],
      sources: [],
      estimatedTokens: 0,
      omittedMessages: 0,
      reads: [],
      writes: [],
      random: [],
      seed: 1,
    };
    const rendered = await renderTemplates(
      [
        {
          uid: 'check',
          content:
            '<%= Object.keys(TavernHelper.getVariables().stat_data).join(",") %>|<%= variables.stat_data.主角.金钱 %>',
        },
      ],
      { 主角: { 金钱: 88 } },
      { places: [] },
      state,
      trace,
    );
    expect(rendered.get('check')).toBe('主角|88');
  });
});

describe('P1-13: hydrateMissingFixedLore 在本地单书与受保护模式下动态补建并传 userName', () => {
  it('无激活内容包时仍按开局元数据补建缺失的 fated: onCreate 快照，且保留已有快照与 {{user}} 展开', async () => {
    const books: WorldBook[] = [
      {
        id: 'system_core',
        name: '命定核心',
        partition: 'system_core',
        builtIn: true,
        entries: [
          {
            uid: 'fated:system_core/opening_fixed',
            name: '开局契约',
            content: '契约者={{user}}，来源={{getvar::origin}}',
            enabled: true,
            key: [],
            keysecondary: [],
            selectiveLogic: 0,
            order: 10,
            position: 0,
            extra: {
              lore: {
                audiences: ['story'],
                section: 'fixed',
                evaluation: 'onCreate',
              },
            },
          },
          {
            uid: 'fated:system_core/origin_def',
            name: '来源定义',
            content: '{{setvar::origin::星辰}}',
            enabled: true,
            key: [],
            keysecondary: [],
            selectiveLogic: 0,
            order: 5,
            position: 0,
            extra: {
              lore: {
                audiences: ['story'],
                section: 'fixed',
                activation: { excludeKeywords: ['干扰词'] },
              },
            },
          },
        ],
      },
    ];
    const existing = {
      'user:system_core/custom_1': {
        text: '保留的本地快照',
        sourceHash: 'keep',
        definitionSources: {},
      },
    };
    const hydrated = hydrateMissingFixedLore(existing, books, {
      characterName: '林风',
      userName: '林风',
      agentId: 'story',
    });
    expect(hydrated?.['user:system_core/custom_1']?.text).toBe('保留的本地快照');
    expect(hydrated?.['fated:system_core/opening_fixed']?.text).toBe('契约者=林风，来源=星辰');

    // buildStoryContextV2Messages 即使在当前轮包含供值条目的 excludeKeywords、无内容包激活下也能按开局上下文正常补建
    const result = await buildStoryContextV2Messages({
      ctx: {
        userInput: '测试包含干扰词的当前轮',
        history: [],
        worldBooks: [],
        characters: [
          createDefaultCharacterState({ id: 'p1', saveId: 's1', type: 'player', name: '林风' }),
        ],
        variables: {},
        plotEvents: [],
        memories: [],
        agentOutputs: new Map(),
      },
      worldBooks: books,
      configs: [],
      presets: [],
      segments: [],
      archives: [],
      windowTurns: 6,
    });
    expect(result.messages.map((m) => m.content).join('\n')).toContain('契约者=林风，来源=星辰');
  });
});
