import { describe, expect, it } from 'vitest';
import {
  parsePreset,
  modelEntries,
  orderFor,
  list,
  resolvedModel,
  presetEntryActive,
} from '../../../src/core/turn/presets';
import {
  makePatch,
  applyPresetPatch,
  exportEditedPreset,
} from '../../../src/core/turn/preset-config';
import type { TurnPresetItem } from '../../../src/core/types/types-content';
import { compilePreset } from '../../../src/core/turn/preset-adapter';
import type { CardPrompt } from '../../../src/core/turn/prompt/types';

function example(): TurnPresetItem {
  const entry = (identifier: string, name: string, group: string, enabled = true) => ({
    identifier,
    name,
    enabled,
    role: 'system',
    content: identifier,
    extra: { destined_ui: { group } },
  });
  const prompts = [
    { identifier: 'chatHistory', marker: true, name: '历史', enabled: true, role: 'system' },
    entry('RECORDER_VARIABLE_UPDATE', '主接口变量', 'variable-mode'),
    entry('external', '额外接口变量', 'variable-mode', false),
    entry('slow', '慢', 'pace'),
    entry('fast', '快', 'pace', false),
    ...['Gemini', 'Claude'].flatMap((family) =>
      ['头部', '思维链', family === 'Gemini' ? '非预填充' : '尾部'].map((suffix, i) =>
        entry(family + i, family + suffix, 'model-adapter', family === 'Gemini'),
      ),
    ),
  ];
  return {
    id: 'synthetic',
    name: '合成样本',
    adapter: 'prime',
    preset: {
      prompts,
      prompt_order: [
        {
          character_id: 100001,
          order: prompts.map(({ identifier, enabled }) => ({ identifier, enabled })),
        },
      ],
      extensions: {
        destined_author: { blocks: [{ id: 'pace', label: '推进', kind: 'single', page: 'daily' }] },
        unknown: { keep: 1 },
      },
    },
  };
}

describe('内容包内的预设与差异设置', () => {
  it('流式、缓存和采样设置随 JSON 往返，跨预设不自动覆盖', () => {
    const item = example();
    const base = parsePreset(item);
    const edited = structuredClone(base);
    Object.assign(edited.values, {
      stream: false,
      newGameMode: 'direct_cached',
      cachePolicy: 'anthropic',
      presencePenalty: 0.1,
      frequencyPenalty: -0.2,
    });
    const patch = makePatch(base, edited, 'v1');
    expect(() => applyPresetPatch({ ...base, id: '另一套' }, patch, 'v2')).toThrow('跨预设');
    const exported = exportEditedPreset(item.preset, edited);
    expect(exported.stream_openai).toBe(false);
    expect(parsePreset({ ...item, preset: exported }).values).toEqual(edited.values);
    expect(base.values.newGameMode).toBe('direct');
  });
  it('高级编辑与实际发送遵守同一组内容偏好，原条目不丢失', () => {
    const item = example();
    const slow = list(item.preset.prompts).find((p) => p.identifier === 'slow')!;
    slow.nsfw = true;
    const draft = parsePreset(item);
    const entry = draft.entries.find((p) => p.id === 'slow')!;
    expect(presetEntryActive(entry, new Set(), false)).toBe(false);
    expect(presetEntryActive(entry, new Set(), true)).toBe(true);
    expect(entry.enabled).toBe(true);
  });
  it('锁定正文协议开头并忽略旧的关闭记录，普通酒馆预设仍按源开关处理', () => {
    const item = example();
    const prompts = item.preset.prompts as Record<string, unknown>[];
    prompts.push({
      name: '语言与字数',
      identifier: 'length',
      content: '<VOID_body_protocols target="recorder_body">{{#setvar 字数}}范围{{/setvar}}',
    });
    (orderFor(item.preset).order as unknown[]).push({ identifier: 'length', enabled: false });
    const draft = parsePreset(item);
    const migrated = applyPresetPatch(
      draft,
      {
        id: draft.id,
        version: 'v1',
        values: {},
        entries: [{ id: 'length', group: 'reply', change: { enabled: false } }],
      },
      'v1',
    );
    expect(migrated.warnings).toHaveLength(1);
    expect(migrated.entries[migrated.entries.length - 1]).toMatchObject({
      group: 'structure',
      enabled: true,
      locked: true,
    });
    const st = parsePreset({ ...item, adapter: 'st' });
    expect(st.entries[st.entries.length - 1]).toMatchObject({
      enabled: false,
      locked: false,
    });
  });
  it('正常 Prime 生成绑定唯一的只读最终模板，普通酒馆预设无需该模板', () => {
    const item = example();
    const base: CardPrompt = {
      user: '玩家',
      character: '向导',
      context: 10000,
      sampling: {},
      preset: '合成',
      blocks: [],
      lore: [],
      regex: [],
      projection: 1,
    };
    function compile(source: TurnPresetItem) {
      const d = parsePreset(source);
      return compilePreset(base, source, d, makePatch(d, d, '1'), 'Gemini').prompt;
    }
    expect(() => compile(item)).toThrow('最终输出模板');
    expect(compile({ ...item, adapter: 'st' }).prime).toBeUndefined();
    (item.preset.prompts as unknown[]).push({
      name: '输出模板',
      identifier: 'final',
      content: '{{getvar::变量1}}',
      extra: { destined_ui: { control: 'readonly' } },
    });
    (orderFor(item.preset).order as unknown[]).push({ identifier: 'final', enabled: true });
    expect(compile(item).prime?.outputTemplateId).toBe('final');
    const d = parsePreset(item);
    Object.assign(d.values, {
      person: 'second',
      min: 1300,
      max: 1900,
      lengthMode: 'range',
      dialogueTurns: 0,
      globalSettings: [{ id: 'a', enabled: true, text: '{{user}}同行\n<bot>记事' }],
      userSettings: [{ id: 'b', enabled: true, text: '{{char}}提示' }],
    });
    const selected = compilePreset(base, item, d, makePatch(parsePreset(item), d, '1'), 'Gemini');
    expect(selected.prompt.prime?.slots).toMatchObject({
      人称: 'second',
      人称要求: '必须以第二人称有限视角创作正文',
      字数: '1300',
      字数要求: '1300—1900',
      对白轮次: '0',
      全局偏好: '- 玩家同行\n  向导记事',
      全局设定: '- 玩家同行\n  向导记事',
      用户附加设定: '- 向导提示',
    });
  });
  it('独立开关与体型权重随 ST 数据往返，保留未知脚本原文', () => {
    const item = example();
    item.bodyPool = {
      female_build: { 甲: 1, 乙: 4 },
      female_bust: { 丙: 1 },
      male_build: { 丁: 1 },
    };
    list(item.preset.prompts)[3].content += '<|女性体型池|><|男性体型池|>';
    Object.assign(item.preset.extensions as object, {
      tavern_helper: { scripts: [{ data: { managed_values: {} } }] },
      regex_scripts: [
        {
          scriptName: '仅保留最新',
          promptOnly: true,
          placement: [1],
          minDepth: 1,
          disabled: false,
        },
        {
          scriptName: '近层不发送',
          promptOnly: true,
          placement: [2],
          maxDepth: 10,
          disabled: true,
        },
        {
          scriptName: '远层仅发送',
          promptOnly: true,
          placement: [2],
          minDepth: 11,
          disabled: false,
        },
        { scriptName: '未识别', disabled: false, findRegex: '保留原文' },
      ],
    });
    const d = parsePreset(item);
    expect(d.values).toMatchObject({
      latestInputOnly: true,
      skipRecentSummary: false,
      compressOlder: true,
    });
    d.values.latestInputOnly = false;
    d.values.skipRecentSummary = true;
    d.values.compressOlder = false;
    d.values.bodyPool!.female_build.乙 = 0;
    const exported = exportEditedPreset(item.preset, d);
    const loaded = parsePreset({ ...item, preset: exported });
    expect(loaded.values).toMatchObject({
      latestInputOnly: false,
      skipRecentSummary: true,
      compressOlder: false,
      bodyPool: { female_build: { 甲: 1, 乙: 0 } },
    });
    expect(loaded.defaultBodyPool?.female_build.乙).toBe(4);
    expect((exported.extensions as { regex_scripts: unknown[] }).regex_scripts[3]).toEqual({
      scriptName: '未识别',
      disabled: false,
      findRegex: '保留原文',
    });
    expect(parsePreset(item).values.bodyPool?.female_build.乙).toBe(4);
  });
  it('以实际顺序开关为准，并保留未知扩展和源文件', () => {
    const item = example();
    list(item.preset.prompts)[3].enabled = false;
    const draft = parsePreset(item);
    expect(draft.entries.find((e) => e.id === 'slow')?.enabled).toBe(true);
    const edited = exportEditedPreset(item.preset, draft);
    expect(edited.extensions).toMatchObject({ unknown: { keep: 1 } });
    expect(list(item.preset.prompts)[3].enabled).toBe(false);
  });
  it('显式切换模型后两份 ST 开关与实际三项组合一致', () => {
    const item = example();
    const draft = parsePreset(item);
    draft.values.model = 'Claude';
    const edited = exportEditedPreset(item.preset, draft);
    const selected = modelEntries(draft, resolvedModel('auto', 'claude-test')).map((e) => e.id);
    expect(selected).toEqual(['Claude0', 'Claude1', 'Claude2']);
    for (const rows of [list(edited.prompts), list(orderFor(edited).order)]) {
      expect(
        rows
          .filter((p) => p.enabled && /^(Claude|Gemini)/.test(String(p.identifier)))
          .map((p) => p.identifier),
      ).toEqual(selected);
    }
  });
  it('只保存用户修改，新版未修改的正文继续生效', () => {
    const base = parsePreset(example());
    const draft = structuredClone(base);
    for (const e of draft.entries) if (e.group === 'pace') e.enabled = e.id === 'fast';
    draft.values.rounds = 2;
    const patch = makePatch(base, draft, 'v1');
    expect(patch.values).toEqual({ rounds: 2 });
    expect(JSON.stringify(patch)).not.toContain('RECORDER_VARIABLE_UPDATE');
    base.entries.find((e) => e.id === 'fast')!.content = '新版内容';
    const migrated = applyPresetPatch(base, patch, 'v2');
    expect(
      migrated.entries.filter((e) => e.group === 'pace' && e.enabled).map((e) => e.content),
    ).toEqual(['新版内容']);
    expect(migrated.warnings).toHaveLength(1);
  });
  it('阻止改写受保护条目、重复顺序和缺失必选项', () => {
    const item = example();
    const base = parsePreset(item);
    const draft = structuredClone(base);
    draft.entries[0].enabled = false;
    expect(() => makePatch(base, draft, '1')).toThrow('受保护');
    const order = list(orderFor(item.preset).order);
    order[3].enabled = false;
    expect(() => parsePreset(item)).toThrow('单选');
    order[3].identifier = order[0].identifier;
    expect(() => parsePreset(item)).toThrow('重复');
  });
});
