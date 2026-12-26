import { afterEach, describe, expect, it } from 'vitest';
import { installRuntimePack } from '../../../src/core/content/pack-runtime';
import { setEngineSettingsProvider } from '../../../src/core/runtime/engine-settings';
import {
  preparePromptSession,
  resetPromptSessionsForTest,
} from '@engine/prompts/prompt-session-assembler';
import { buildStoryContextV2Messages } from '@engine/prompts/story-context-v2';
import { buildAgentMessagesAsync } from '../../../src/core/prompts/agent-templates';
import {
  buildPluginView,
  type PluginProjectionInput,
} from '../../../src/core/plugins/plugin-projection';
import { applyFloorPluginPatch } from '../../../src/core/plugins/floor-plugin-commands';
import { assemblePrompt } from '../../../src/core/turn/prompt';
import { creationLore } from '../../../src/core/turn/prompt/creation-lore';
import { floorTime } from '../../../src/core/turn/floor-context';
import {
  fromGregorianEpochMinutes,
  toGregorianEpochMinutes,
} from '../../../src/core/time/time-system';
import {
  createDefaultCharacterState,
  type AgentConfig,
  type AgentContext,
  type WorldBook,
} from '../../../src/core/types/types';
import type { CardPrompt } from '../../../src/core/turn/prompt/types';
import type { FloorData } from '../../../src/core/turn/floor-store';
import type { ReplayRules } from '../../../src/core/turn/replay';

afterEach(() => {
  installRuntimePack(undefined, false);
  setEngineSettingsProvider(undefined);
});

describe('C1-01: 非楼层 EJS 跨书查询隔离（自定义书不可跨界读取官方/工坊世界书）', () => {
  it('用户自定义世界书 EJS 无法枚举或读取官方 fated:* 与工坊 workshop:* 条目，官方与工坊自身正常读取', async () => {
    const books: WorldBook[] = [
      {
        id: 'system_core',
        name: '官方核心',
        partition: 'system_core',
        builtIn: true,
        entries: [
          {
            uid: 'fated:system_core/secret',
            name: '官方机密',
            content: 'OFFICIAL_SECRET_BODY',
            enabled: true,
            key: [],
            keysecondary: [],
            selectiveLogic: 0,
            order: 10,
            position: 0,
            extra: { lore: { audiences: ['story'] } },
          },
          {
            uid: 'fated:system_core/reader',
            name: '官方读取者',
            content: 'OFFICIAL_CAN_READ:<%- lore.get("官方核心", "官方机密") %>',
            enabled: true,
            key: [],
            keysecondary: [],
            selectiveLogic: 0,
            order: 20,
            position: 0,
            extra: { lore: { audiences: ['story'] } },
          },
        ],
      },
      {
        id: 'workshop:proj-1',
        name: '工坊扩展',
        partition: 'creative_workshop',
        builtIn: false,
        entries: [
          {
            uid: 'workshop.proj-1:lore/ws_secret',
            name: '工坊机密',
            content: 'WORKSHOP_SECRET_BODY',
            enabled: true,
            key: [],
            keysecondary: [],
            selectiveLogic: 0,
            order: 30,
            position: 0,
            extra: { lore: { audiences: ['story'] } },
          },
          {
            uid: 'workshop.proj-1:lore/ws_reader',
            name: '工坊读取者',
            content: 'WORKSHOP_CAN_READ:<%- lore.get("工坊扩展", "工坊机密") %>',
            enabled: true,
            key: [],
            keysecondary: [],
            selectiveLogic: 0,
            order: 40,
            position: 0,
            extra: { lore: { audiences: ['story'] } },
          },
        ],
      },
      {
        id: 'user_custom_book',
        name: '自建书',
        partition: 'world_setting',
        builtIn: false,
        entries: [
          {
            uid: 'user:custom/own',
            name: '自建普通条',
            content: 'USER_OWN_BODY',
            enabled: true,
            key: [],
            keysecondary: [],
            selectiveLogic: 0,
            order: 50,
            position: 0,
            extra: { lore: { audiences: ['story'] } },
          },
          {
            uid: 'user:custom/probe',
            name: '自建探针',
            content:
              'OFF_LIST:<%- JSON.stringify(lore.list("官方核心")) %>|' +
              'WS_LIST:<%- JSON.stringify(lore.list("工坊扩展")) %>|' +
              'OFF_GET:<%- lore.get("官方机密") %>|' +
              'WS_GET:<%- lore.get("工坊机密") %>|' +
              'OWN_GET:<%- lore.get("自建普通条") %>',
            enabled: true,
            key: [],
            keysecondary: [],
            selectiveLogic: 0,
            order: 60,
            position: 0,
            extra: { lore: { audiences: ['story'] } },
          },
        ],
      },
    ];

    const ctx: AgentContext = {
      userInput: '测试',
      characters: [],
      history: [],
      worldBooks: [],
      plotEvents: [],
      memories: [],
      variables: { sys: {}, user: {} },
      agentOutputs: new Map(),
    };
    const configs: AgentConfig[] = [
      {
        agentId: 'story',
        enabled: true,
        model: 'test',
        apiEndpointId: 'ep',
        template: '{{LORE_BOOK}}',
      } as AgentConfig,
    ];

    const messages = await buildAgentMessagesAsync('story', ctx, configs, books);
    const body = messages?.map((m) => m.content).join('\n') ?? '';
    expect(body).toContain('OFFICIAL_CAN_READ:OFFICIAL_SECRET_BODY');
    expect(body).toContain('WORKSHOP_CAN_READ:WORKSHOP_SECRET_BODY');
    const isolated = 'OFF_LIST:[]|WS_LIST:[]|OFF_GET:|WS_GET:|OWN_GET:USER_OWN_BODY';
    expect(body).toContain(isolated);
    const v2 = await buildStoryContextV2Messages({
      ctx,
      configs: [],
      worldBooks: books,
      presets: [],
      segments: [],
      archives: [],
      windowTurns: 6,
    });
    expect(v2.messages.map((message) => message.content).join('\n')).toContain(isolated);
    try {
      const session = await preparePromptSession({
        saveId: '分层渲染测试',
        agentId: 'story',
        ctx,
        configs,
        worldBooks: books,
      });
      expect(session.messages.map((message) => message.content).join('\n')).toContain(isolated);
    } finally {
      resetPromptSessionsForTest();
    }
  });
});

describe('C2-01: 非楼层插件投影剥离 character.definition 与隐藏剧情暗线', () => {
  it('player/characters 不含 definition，plot 过滤 hidden 并剥离暗线字段', () => {
    const player = createDefaultCharacterState({
      id: 'p1',
      saveId: 's1',
      type: 'player',
      name: '旅人',
      definition: {
        id: 'def-p1',
        name: '旅人',
        profile: { background: '机密背景' },
        assets: [],
        past: [
          {
            title: '旧事',
            summary: '机密过往',
            importance: 3,
            time: { kind: 'past', label: '昔日' },
          },
        ],
        lore: '机密人设全文',
      },
    });
    const input: PluginProjectionInput = {
      characters: [player],
      profile: {
        saveId: 's1',
        experienceMode: 'normal',
        fp: 0,
        fpHistory: [],
        contracts: [],
        achievements: [],
        news: [],
        quests: {},
        focusQuest: '',
        affections: {},
        gameTime: { era: '', year: 488, month: 1, day: 1, hour: 8, minute: 0, weekday: 1 },
        variables: {},
        worldFlags: {},
        updatedAt: 0,
      },
      messages: [],
      plotEvents: [
        {
          id: 'ev-visible',
          saveId: 's1',
          title: '明面事件',
          description: '公开描述',
          status: 'active',
          visibility: 'revealed',
          triggerCondition: '秘密触发条件',
          npcAgendas: '秘密议程',
          ifAbsent: '反事实基线',
          childrenIds: [],
          order: 0,
          relatedCharacterIds: [],
          worldLineChanged: false,
          depth: 0,
          createdAt: 1,
          updatedAt: 2,
        },
        {
          id: 'ev-hidden',
          saveId: 's1',
          title: '暗线事件',
          description: '不可泄露',
          status: 'pending',
          visibility: 'hidden',
          childrenIds: [],
          order: 1,
          relatedCharacterIds: [],
          worldLineChanged: false,
          depth: 0,
          createdAt: 1,
          updatedAt: 2,
        },
      ],
      run: { generating: false, inCombat: false, turn: 1, mode: 'agent' },
    };

    const pView = buildPluginView('player', input) as Record<string, unknown>;
    expect(pView).not.toHaveProperty('definition');
    const cView = buildPluginView('characters', input) as Array<Record<string, unknown>>;
    expect(cView[0]).not.toHaveProperty('definition');

    const plotView = buildPluginView('plot', input) as Array<Record<string, unknown>>;
    expect(plotView).toHaveLength(1);
    expect(plotView[0].id).toBe('ev-visible');
    expect(plotView[0]).not.toHaveProperty('triggerCondition');
    expect(plotView[0]).not.toHaveProperty('npcAgendas');
    expect(plotView[0]).not.toHaveProperty('ifAbsent');
  });
});

describe('C1-02 & W2-P1-2: 原卡楼层个人导入 ST 预设宏隔离与 NSFW 渲染后过滤', () => {
  function baseRules(card: CardPrompt): ReplayRules {
    return {
      contentId: 'c1',
      prompt: card,
      geo: { regions: [], settlements: [], routes: [] } as unknown as ReplayRules['geo'],
      creationEntries: [],
      apply: (stat: Record<string, unknown>) => stat,
      normalize: (stat: Record<string, unknown>) => stat,
      parse: () => ({ operations: [], warnings: [] }),
    } as unknown as ReplayRules;
  }

  function baseFloor(): FloorData {
    return {
      contentId: 'c1',
      text: '',
      input: '',
      raw: '',
      operations: [],
      stat: { 主角: { 姓名: '主角' }, 世界: { 时间: '488年-01月-01日-星期一-08:00' } },
      runtime: { kind: 'opening', template: { macros: {}, locals: {}, sticky: {} }, meta: {} },
    };
  }

  it('受保护包下个人导入 ST 预设不可读取官方 lore.* 写入的 state.macros，且 NSFW 关闭时剥离 <nsfw>', async () => {
    installRuntimePack(undefined, true);
    setEngineSettingsProvider(() => ({ nsfwContent: false }));

    const card: CardPrompt = {
      user: '主角',
      character: '世界',
      preset: '个人预设',
      dataOnly: true,
      context: 8000,
      sampling: { maxTokens: 512 },
      regex: [],
      projection: 1,
      lore: [
        {
          id: 1,
          order: 10,
          constant: true,
          keys: [],
          secondary: [],
          all: false,
          position: 0,
          depth: 0,
          sticky: 0,
          exclude: false,
          prevent: false,
          content:
            "{{setvar::official_secret::TOP_SECRET}}<% const cleanData = { 主角: {}, 世界: {} }; %><status_current_variables><%- YAML.stringify(cleanData, { blockQuote: 'literal' }) %></status_current_variables><nsfw>露骨段落</nsfw><sfw>安全段落</sfw>",
        },
      ],
      blocks: [
        { id: 'worldInfoBefore', role: 'system', marker: true, content: '', depth: null },
        {
          id: 'probe',
          role: 'system',
          marker: false,
          content: 'LEAK={{getvar::official_secret}}',
          depth: null,
        },
        { id: 'chatHistory', role: 'system', marker: true, content: '', depth: null },
      ],
    };

    const result = await assemblePrompt(baseRules(card), baseFloor(), [], '继续探索', { seed: 42 });
    const joined = result.messages.map((m) => m.content).join('\n');
    expect(joined).toContain('LEAK=');
    expect(joined).not.toContain('LEAK=TOP_SECRET');
    expect(joined).not.toContain('露骨段落');
    expect(joined).toContain('安全段落');
  });

  it('creationLore 对玩家覆盖正文按 NSFW 开关过滤 <nsfw>/<sfw>', () => {
    setEngineSettingsProvider(() => ({ nsfwContent: false }));
    const plain = new Map<number, string>();
    creationLore(
      [],
      {
        name: '主角',
        openingPrompt: '',
        persona: '',
        characters: [{ uid: 'fated:character/alice', name: '爱丽丝', keys: ['爱丽丝'], order: 1 }],
        disabledCharacters: [],
        extraEntries: [],
      },
      [
        {
          uid: 'fated:character/alice',
          name: '爱丽丝',
          content: '原设定',
          enabled: true,
          key: ['爱丽丝'],
          keysecondary: [],
          selectiveLogic: 0,
          order: 1,
          position: 0,
        },
      ],
      {},
      {
        'fated:character/alice': {
          order: 1,
          keys: ['爱丽丝'],
          secondary: [],
          all: false,
          text: '公开<nsfw>隐藏</nsfw><sfw>可见</sfw>',
        },
      },
      plain,
    );
    expect([...plain.values()][0]).toBe('公开可见');
  });
});

describe('W2-P1-7 / W2-P1-10 / W2-P2-11: floor-plugin-commands 修复验证', () => {
  it('update_character 不遮蔽 stat 已持有的 NPC 字段，兼容纯文本 persona，并安全格式化非 hp/mp/sp 技能消耗', () => {
    const draft = {
      stat: {
        主角: { 姓名: '旅人', 技能: {} },
        关系列表: { 莱恩: { 累计经验值: 5000, 金钱: 200 } },
      },
      meta: { persona: '纯文本背景描述，不是 JSON' },
    };

    // 1. 更新已有 NPC 的 stat 字段不应被镜像累加进 meta.pluginFields
    applyFloorPluginPatch(
      draft,
      {
        op: 'update_character',
        target: 'character.莱恩',
        value: { totalExp: 100, money: 50 },
        metadata: { delta: true },
      },
      'save-1',
      undefined,
      0,
    );
    expect((draft.stat.关系列表.莱恩 as Record<string, unknown>).累计经验值).toBe(5100);
    expect((draft.stat.关系列表.莱恩 as Record<string, unknown>).金钱).toBe(250);
    expect(draft.meta).not.toHaveProperty('pluginFields');

    // 2. 纯文本 persona 下更新主角人设字段不抛 SyntaxError 且保留原文
    applyFloorPluginPatch(
      draft,
      {
        op: 'update_character',
        target: 'character.旅人',
        value: { personality: '沉稳' },
      },
      'save-1',
      {
        name: '旅人',
        openingPrompt: '',
        persona: '纯文本背景描述，不是 JSON',
        characters: [],
        disabledCharacters: [],
        extraEntries: [],
      },
      0,
    );
    expect(draft.meta.persona).toBe('纯文本背景描述，不是 JSON');
    expect((draft.stat.主角 as Record<string, unknown>).性格).toBe('沉稳');

    // 3. 非 hp/mp/sp 技能消耗不拼接 "undefined"
    applyFloorPluginPatch(
      draft,
      {
        op: 'add_skill',
        target: 'character.旅人',
        value: { name: '祈愿', type: 'active', cost: { type: 'none', amount: 0 } },
      },
      'save-1',
      undefined,
      0,
    );
    const skill = (draft.stat.主角.技能 as Record<string, Record<string, unknown>>).祈愿;
    expect(skill.消耗).toBe('无');
    expect(String(skill.消耗)).not.toContain('undefined');
  });
});

describe('W2-P2-10: 原卡公历时间校验与公历 epoch 分钟转换', () => {
  it('floorTime 拒绝不存在的公历日期（2月30日/4月31日）且公历 epoch 不让 1月31日 与 2月1日 撞车', () => {
    expect(floorTime('488年-02月-30日-星期一-10:00')).toBeNull();
    expect(floorTime('488年-04月-31日-星期一-10:00')).toBeNull();

    const jan31 = floorTime('488年-01月-31日-星期一-10:00');
    const feb01 = floorTime('488年-02月-01日-星期二-10:00');
    const feb28 = floorTime('489年-02月-28日-星期三-10:00');
    const mar01 = floorTime('489年-03月-01日-星期四-10:00');
    expect(jan31).not.toBeNull();
    expect(feb01).not.toBeNull();
    expect(feb28).not.toBeNull();
    expect(mar01).not.toBeNull();

    const emJan31 = toGregorianEpochMinutes(jan31!);
    const emFeb01 = toGregorianEpochMinutes(feb01!);
    expect(emFeb01 - emJan31).toBe(1440);
    expect(fromGregorianEpochMinutes(emJan31)).toMatchObject({ year: 488, month: 1, day: 31 });
    expect(fromGregorianEpochMinutes(emFeb01)).toMatchObject({ year: 488, month: 2, day: 1 });

    // 平年 489 年 2月28日 -> 3月1日 间隔应恰为 1 天（1440 分钟）
    expect(toGregorianEpochMinutes(mar01!) - toGregorianEpochMinutes(feb28!)).toBe(1440);
  });
});
