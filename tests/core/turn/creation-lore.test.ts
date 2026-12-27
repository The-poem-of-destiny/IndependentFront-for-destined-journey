import { describe, expect, it } from 'vitest';
import type { WorldBook, WorldBookEntry } from '../../../src/core/types/types';
import { assemblePrompt } from '@engine/turn/prompt';
import type { ReplayRules } from '@engine/turn/replay';
import { userLore } from '@engine/turn/prompt/user-lore';
import { setEngineSettingsProvider } from '@engine/runtime/engine-settings';
import {
  withoutWorkshopSnapshots,
  type CreatedRole,
  type CreationEntry,
} from '../../../src/core/turn/creation';
import { creationLore } from '../../../src/core/turn/prompt/creation-lore';
import { renderTemplates } from '../../../src/core/turn/prompt/templates';
import type { LoreEntry } from '../../../src/core/turn/prompt/types';
import { selectLore } from '../../../src/core/turn/prompt/world';

const actor: WorldBookEntry = {
  uid: 'test:character/actor',
  name: '守门人',
  key: ['大门', '守门人'],
  keysecondary: ['小镇', '东城'],
  selectiveLogic: 0,
  order: 25,
  position: 1,
  enabled: false,
  content: '目录中的人物',
};
const core = { ...actor, uid: 'test:system_core/one', content: '目录中的核心' };
const native: LoreEntry = {
  id: 10,
  order: actor.order,
  keys: actor.key,
  secondary: actor.keysecondary,
  position: 1,
  all: false,
  constant: false,
  depth: 4,
  sticky: 0,
  exclude: true,
  prevent: true,
  content: '原卡人物',
};
const reference = (e: WorldBookEntry): CreationEntry => ({
  uid: e.uid,
  name: e.name,
  order: e.order,
  keys: e.key,
});
const role: CreatedRole = {
  name: '玩家',
  persona: '',
  openingPrompt: '出发',
  characters: [reference(actor)],
  disabledCharacters: [],
  extraEntries: [],
};

describe('创建时选择的人物与核心', () => {
  it('本机原卡仅保留目录仍有且本档选择的 DLC，未匹配的默认条目只保留给旧档', () => {
    const marked = { ...native, pinnedDlc: true };
    const deleted = { ...marked, keys: ['旧称'], id: 30 };
    const unrelated = { ...native, id: 20 };
    const base = [marked, deleted, unrelated];
    const source = [{ ...actor, name: '[DLC][角色][守门人]向导' }];
    const picked = { ...role, dlcEntryUids: [actor.uid] };
    expect(creationLore(base, role, source, {})).toEqual(base);
    expect(creationLore(base, picked, source, {})).toEqual([marked, unrelated]);
    expect(creationLore(base, { ...role, dlcEntryUids: [] }, source, {})).toEqual([unrelated]);
    expect(
      creationLore(base, { ...picked, disabledCharacters: [reference(actor)] }, source, {}),
    ).toEqual([unrelated]);
  });
  it('工坊核心名称只跟随本档已启用的安装版本，不改原始或手写人设', () => {
    const player = { 姓名: '旅人' };
    const persona = JSON.stringify({ 玩家角色: player, 命定核心: '旧核心' });
    const current = {
      ...role,
      persona,
      profile: { 玩家角色: player, 命定核心: '旧核心' },
      core: { uid: 'workshop:p1', name: '旧核心', order: 1, keys: [] },
    };
    expect(withoutWorkshopSnapshots(current)!.profile?.命定核心).toBeUndefined();
    expect(withoutWorkshopSnapshots(current, '新核心')).toMatchObject({
      profile: { 玩家角色: player, 命定核心: '新核心' },
      persona,
    });
    expect(withoutWorkshopSnapshots(current)!.persona).toBe(persona);
    expect(current.profile.命定核心).toBe('旧核心');
    expect(current.core.name).toBe('旧核心');
  });

  it('内置目录的编辑不绕过本档选择，触发时仅在模板处理完成后注入改写正文', async () => {
    const first = { ...core, key: [], keysecondary: [], order: 100, content: '原始核心甲' };
    const second = { ...first, uid: 'test:system_core/two', content: '原始核心乙' };
    const source: WorldBook[] = [
      {
        id: 'core',
        name: '核心',
        builtIn: true,
        partition: 'system_core',
        entries: [first, second],
      },
      { id: 'actors', name: '人物', builtIn: true, partition: 'character', entries: [actor] },
    ];
    const saved = structuredClone(source);
    saved[0].entries[0].content = '覆盖核心甲 <% throw 1 %>{{user}}<nsfw>隐秘段落</nsfw>';
    saved[0].entries[1].enabled = true;
    saved[0].entries[1].content = '覆盖核心乙';
    saved[1].entries[0].content = '覆盖人物';
    saved[1].entries[0].order = 31;
    saved[1].entries[0].key = ['门卫'];
    saved[1].entries[0].keysecondary = ['北城'];
    const rules: ReplayRules = {
      initial: {},
      contentId: 'test',
      plan: { version: 'test' },
      opening: '',
      geo: {},
      normalize: (stat) => stat,
      apply: (stat) => ({ stat, runtime: {}, warnings: [] }),
      creationEntries: source.flatMap((b) => b.entries),
      prompt: {
        user: '玩家',
        character: '旁白',
        preset: '测试',
        context: 8192,
        sampling: { maxTokens: 300 },
        regex: [],
        projection: 1,
        blocks: [
          { id: 'worldInfoAfter', role: 'system', marker: true, depth: null, content: '' },
          { id: 'chatHistory', role: 'system', marker: true, depth: null, content: '' },
        ],
        lore: [
          native,
          {
            ...native,
            id: 1,
            order: 2,
            constant: true,
            position: 4,
            depth: 1,
            keys: [],
            secondary: [],
            content:
              "<status_current_variables><% const cleanData=_.omit(getMessageVar('stat_data'),'事件'); %><%= YAML.stringify(cleanData, { blockQuote: 'literal' }) %></status_current_variables>",
          },
        ],
      },
    };
    async function render(creation: CreatedRole, input = '北城门卫') {
      const parent = {
        stat: { 主角: {}, 世界: {} },
        runtime: {},
        text: '',
        input: '',
        raw: '',
        operations: [],
        contentId: 'test',
        creation,
      };
      const extra = userLore(
        saved,
        source,
        rules.prompt!,
        { location: '', recentText: input },
        new Set(),
      );
      expect(extra.lore).toEqual([]);
      const result = await assemblePrompt(
        rules,
        parent,
        [{ kind: 'opening', data: parent }],
        input,
        { ...extra, seed: 1 },
      );
      return result.messages.map((m) => m.content).join('\n');
    }
    setEngineSettingsProvider(() => ({ nsfwContent: false }));
    try {
      const selected = { ...role, core: reference(first) };
      const text = await render(selected);
      expect(text.match(/覆盖核心甲/g)).toHaveLength(1);
      expect(text.match(/覆盖人物/g)).toHaveLength(1);
      expect(text).toContain('{{user}}');
      expect(text).not.toMatch(/原始核心|原卡人物|目录中的人物|覆盖核心乙|隐秘段落|<%/);
      expect(await render(selected, '门卫')).not.toContain('覆盖人物');
      expect(await render(selected, '小镇守门人')).not.toMatch(/覆盖人物|原卡人物/);
      expect(await render({ ...role, characters: [] })).not.toMatch(
        /原始核心|覆盖核心|覆盖人物|原卡人物/,
      );
      expect(await render({ ...selected, disabledCharacters: [reference(actor)] })).not.toContain(
        '覆盖人物',
      );
      saved[1].entries = [];
      expect(await render(selected)).not.toMatch(/覆盖人物|原卡人物/);
      expect(await render({ ...role, core: reference(second) })).toContain('覆盖核心乙');
    } finally {
      setEngineSettingsProvider(undefined);
    }
  });

  it('未选中的内置人物不由原卡自动启用，非人物的成对标签仍保留', () => {
    const marker = { ...native, id: 2, constant: true, keys: [], order: 600, content: '<人物>' };
    const wrapper = {
      ...actor,
      uid: 'test:character/open',
      key: [],
      order: 600,
      content: '<人物>',
    };
    expect(
      creationLore([native, marker], { ...role, characters: [] }, [actor, wrapper], {}),
    ).toEqual([marker]);
  });

  it('原卡已有的人物保留原始触发规则，关闭时只排除排序与完整有序关键词唯一匹配的一条', () => {
    const base = [
      native,
      { ...native, id: 11, order: 26 },
      { ...native, id: 12, keys: [...native.keys].reverse() },
      { ...native, id: 13, keys: ['大门'] },
    ];
    const off = { ...role, characters: [], disabledCharacters: [reference(actor)] };
    expect(creationLore(base, role, [actor], {})).toEqual(base);
    expect(creationLore(base, off, [actor], {})).toEqual(base.slice(1));
    const ambiguous = [...base, { ...native, id: 14 }];
    expect(creationLore(ambiguous, off, [actor], {})).toEqual(ambiguous);
    expect(creationLore(base, off, [], {})).toEqual(base);
    expect(base).toHaveLength(4);
  });

  it('未映射的人物仍要命中主词和辅助词，不会因勾选或切换其他条目而常驻、重复或换号', () => {
    const base = [{ ...native, keys: [] }];
    const both = {
      ...role,
      core: reference(core),
      characters: [...role.characters, reference(actor)],
    };
    const entries = [core, actor];
    const result = creationLore(base, both, entries, {});
    const scan = (text: string) =>
      selectLore(result, [text], {}, (_, content) => content).selected.map((x) => x.content);
    expect(scan('守门人')).toEqual([core.content]);
    expect(scan('东城')).toEqual([core.content]);
    expect(scan('小镇的守门人')).toEqual([core.content, actor.content]);
    expect(result).toHaveLength(3);
    expect(new Set(result.map((e) => e.id)).size).toBe(3);
    expect(creationLore(base, role, entries, {})[1].id).toBe(result[2].id);
    expect(creationLore(base, { ...role, characters: [] }, entries, {})).toEqual(base);
  });

  it('同一轮触发的两份人物模板可各自使用同名局部常量', async () => {
    const cast = ['甲', '乙'].map((name, i) => ({
      ...actor,
      uid: 'test:character/actor' + i,
      content: '<% const label = "' + name + '"; %><%= label %>',
    }));
    const entries = creationLore([], { ...role, characters: cast.map(reference) }, cast, {});
    const content = entries.map((e) => e.content).join('\n');
    const rendered = await renderTemplates(
      [{ uid: 'actors', content }],
      {},
      {},
      { macros: {}, locals: {}, sticky: {} },
      {
        seed: 1,
        reads: [],
        writes: [],
        random: [],
        preset: '',
        active: [],
        sources: [],
        estimatedTokens: 0,
        omittedMessages: 0,
      },
    );
    expect(rendered.get('actors')).toBe('甲\n乙');
  });

  it('伪造的存档正文、排序、关键词、类别和工坊条目不能成为内置模板', () => {
    const forged = { ...reference(actor), keys: ['伪造'], order: 0, content: '<% throw 1 %>' };
    const selected = { ...role, core: forged, characters: [forged, reference(core)] };
    expect(creationLore([], selected, [actor, core], {})).toMatchObject([
      { content: actor.content, constant: false, keys: actor.key, order: actor.order },
    ]);
    const workshop = {
      projectId: 'x',
      projectName: 'x',
      sourceUid: 'x',
      sourceComment: '',
      sourceHash: '',
    };
    expect(creationLore([], selected, [{ ...actor, extra: { workshop } }], {})).toEqual([]);
  });

  it('将选中核心设为常驻，时间跟随父楼，冒号骰子宏交给原卡按种子展开', () => {
    const source = { ...core, content: '{{date}} {{time}} {{weekday}} {{roll:1d20}} {{user}}' };
    const selected = { ...role, core: reference(source) };
    const at = (时间: string) => creationLore([], selected, [source], { 世界: { 时间 } })[0];
    expect(at('测试纪元0488年-01月-01日-星期日-08:00')).toMatchObject({
      constant: true,
      content: '测试纪元0488年-01月-01日 08:00 星期日 {{roll 1d20}} {{user}}',
    });
    expect(at('488年-2月-1日-周三-9:20').content).toBe(
      '488年-2月-1日 9:20 周三 {{roll 1d20}} {{user}}',
    );
    expect(at('<% throw 1 %>{{setvar::a::b}}488年-2月-1日-周三-9:20').content).toBe(
      '日期未定 时刻未定 星期未定 {{roll 1d20}} {{user}}',
    );
    expect(source.content).toContain('{{date}}');
  });
});
