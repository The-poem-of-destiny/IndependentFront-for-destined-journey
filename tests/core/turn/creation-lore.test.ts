import { describe, expect, it } from 'vitest';
import type { WorldBookEntry } from '../../../src/core/types/types';
import type { CreatedRole, CreationEntry } from '../../../src/core/turn/creation';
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
