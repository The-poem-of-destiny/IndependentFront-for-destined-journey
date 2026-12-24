import { describe, expect, it } from 'vitest';
import {
  parsePreset,
  modelEntries,
  orderFor,
  list,
  resolvedModel,
  presetEntryActive,
  validateDraft,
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
  const prompts = [
    { identifier: 'chatHistory', marker: true, name: '历史', role: 'system' },
    { identifier: 'slow', role: 'system', content: '慢', enabled: false },
    { identifier: 'fast', role: 'system', content: '快', enabled: true },
    { identifier: 'extra', role: 'system', content: '正文', nsfw: true },
    ...['start', 'end', 'alt'].map((identifier) => ({
      identifier,
      role: 'system',
      content: identifier,
    })),
  ];
  return {
    id: 'fixture',
    name: '合成样本',
    adapter: 'st',
    preset: {
      prompts,
      prompt_order: [
        {
          character_id: 100001,
          order: prompts.map(({ identifier }) => ({ identifier, enabled: identifier !== 'fast' })),
        },
      ],
      openai_max_context: 200000,
      openai_max_tokens: 60000,
      extensions: {
        unknown: { keep: 1 },
        tavern_helper: { scripts: [{ content: 'throw new Error()' }] },
      },
    },
  };
}
const card: CardPrompt = {
  context: 1024,
  blocks: [],
  sampling: { maxTokens: 128 },
  projection: 1,
  lore: [],
  regex: [],
  user: '甲',
  character: '乙',
  preset: '基础',
};

function pluginSample() {
  const item = example();
  item.adapter = 'plugin';
  item.plugin = {
    apiVersion: 1,
    id: 'sample',
    version: '1',
    modules: [
      'function presetMain({hook,input}){if(hook==="compile")return {options:{},stop:["end"]};' +
        'if(hook==="editor")return {pages:[{id:"tools",label:"设置"}],groups:[{id:"tempo",label:"推进",kind:"single",page:"tools",allowNone:false}],' +
        'entries:input.entries.map(e=>["start","end","alt"].includes(e.id)?{...e,group:"models",locked:true}:["fast","slow"].includes(e.id)?{...e,group:"tempo"}:e),' +
        'values:{format:"plain"},controls:[{key:"format",type:"select",section:"测试",label:"格式",page:"tools",options:[{value:"plain",label:"普通"},{value:"alt",label:"结构化"}]}],' +
        'modelRules:[{id:"generic",contains:[],entries:["start"],choice:{key:"format",ids:{plain:"end",alt:"alt"}}}]};return true;}',
    ],
  };
  return item;
}

describe('内容包内的预设与差异设置', () => {
  it('旧存档差异不能覆盖结构和内容分级，也不能写入错误的字段类型', async () => {
    const d = await parsePreset(example());
    const entry = d.entries.find((e) => e.id === 'extra')!;
    const apply = (change: object) =>
      applyPresetPatch(
        d,
        {
          id: d.id,
          version: 'v',
          values: {},
          entries: [{ id: entry.id, group: entry.group, change }],
        },
        'v',
      );
    for (const change of [
      { nsfw: false },
      { id: 'fast' },
      { locked: true },
      { enabled: 'true' },
      { content: 23 },
      JSON.parse('{"__proto__":{}}'),
    ])
      expect(() => apply(change)).toThrow('字段');
    expect(apply({ enabled: false }).entries.find((e) => e.id === 'extra')).toMatchObject({
      enabled: false,
      nsfw: true,
    });
  });
  it('生成参数使用预设本身的上限，流式、缓存、停止词和采样随 JSON 往返', async () => {
    const item = example(),
      base = await parsePreset(item),
      edited = structuredClone(base);
    expect(base.values.maxTokens).toBe(60000);
    Object.assign(edited.values, {
      stream: false,
      newGameMode: 'direct_cached',
      cachePolicy: 'anthropic',
      topK: 64,
      temperature: 0,
      topP: 0.9,
      reasoningEffort: 'low',
      stop: '终止\n结束',
      presencePenalty: 0.1,
      frequencyPenalty: -0.2,
    });
    const patch = makePatch(base, edited, '1');
    const { prompt } = await compilePreset(card, item, edited, patch, 'gemini-3.8-flash');
    expect(prompt.stream).toBe(false);
    expect(prompt.stop).toEqual(['终止', '结束']);
    expect(prompt.sampling).toMatchObject({
      topK: 64,
      reasoningEffort: 'low',
      maxTokens: 60000,
      temperature: 0,
    });
    expect(prompt.plugin).toBeUndefined();
    expect(
      (await parsePreset({ ...item, preset: exportEditedPreset(item.preset, edited) })).values,
    ).toEqual(edited.values);
    expect(() => applyPresetPatch({ ...base, id: '另一个' }, patch, '1')).toThrow('跨预设');
    expect(base.values.newGameMode).toBe('direct');
  });
  it('尊重内容偏好，条目的原始开关仍保留', async () => {
    const item = example(),
      d = await parsePreset(item);
    const extra = d.entries.find((e) => e.id === 'extra')!;
    expect(presetEntryActive(extra, new Set(), false)).toBe(false);
    expect(presetEntryActive(extra, new Set(), true)).toBe(true);
    expect(extra.enabled).toBe(true);
    expect(
      (await compilePreset(card, item, d, makePatch(d, d, '1'), 'gemini-3.8-flash')).snapshot
        .enabled,
    ).not.toContain('extra');
  });
  it('以实际顺序为准，并保留未知扩展和未执行的源脚本', async () => {
    const item = example(),
      copy = structuredClone(item);
    const d = await parsePreset(item);
    expect(d.entries.find((e) => e.id === 'slow')?.enabled).toBe(true);
    const exported = exportEditedPreset(item.preset, d);
    expect(exported.extensions).toMatchObject(copy.preset.extensions as object);
    expect(item).toEqual(copy);
    expect(list(orderFor(exported).order)).toEqual(list(orderFor(item.preset).order));
  });
  it('切换组合后正文和两份 ST 开关保持一致，缺失选项在发送前阻断', async () => {
    const item = pluginSample(),
      d = await parsePreset(item);
    d.values.format = 'alt';
    const selected = modelEntries(d, resolvedModel(d, 'gemini-3.8-flash')).map((e) => e.id);
    expect(selected).toEqual(['start', 'alt']);
    const exported = exportEditedPreset(item.preset, d);
    for (const values of [list(exported.prompts), list(orderFor(exported).order)])
      expect(
        values
          .filter((p) => p.enabled && /^(start|alt|end)$/.test(String(p.identifier)))
          .map((p) => p.identifier),
      ).toEqual(selected);
    const compiled = await compilePreset(
      card,
      item,
      d,
      makePatch(await parsePreset(item), d, '1'),
      'gemini-3.8-flash',
    );
    expect(compiled.prompt.blocks.map((e) => e.id)).not.toContain('end');
    expect(compiled.prompt.stop).toEqual(['end']);
    d.entries.pop();
    expect(() => modelEntries(d, 'generic')).toThrow('完整');
  });
  it('只保存玩家修改，更新后保留未改动的新条目，锁定内容无法被旧记录替换', async () => {
    const base = await parsePreset(pluginSample()),
      edited = structuredClone(base);
    edited.entries[1].enabled = false;
    edited.entries[2].enabled = true;
    edited.values.format = 'alt';
    const patch = makePatch(base, edited, '旧版');
    expect(patch.values).toEqual({ format: 'alt' });
    expect(JSON.stringify(patch)).not.toMatch(/presetMain|modules|慢/);
    base.entries[1].content = '后来更新';
    patch.entries.push({ id: 'start', group: 'models', change: { content: '替换' } });
    const updated = applyPresetPatch(base, patch, '新版');
    expect(updated.entries[1]).toMatchObject({ content: '后来更新', enabled: false });
    expect(updated.entries.find((e) => e.id === 'start')?.content).toBe('start');
    expect(updated.warnings.length).toBeGreaterThan(0);
  });
  it('拒绝改写结构、重复顺序、无效组合和超出预算的生成请求', async () => {
    const item = pluginSample(),
      d = await parsePreset(item);
    const edited = structuredClone(d);
    edited.entries[0].enabled = false;
    expect(() => makePatch(d, edited, 'v')).toThrow('保护');
    d.entries[2].enabled = true;
    expect(() => validateDraft(d)).toThrow('单选');
    d.entries[2].enabled = false;
    d.values.format = '错误';
    expect(() => validateDraft(d)).toThrow('格式');
    d.values.format = 'plain';
    d.values.maxTokens = d.values.context;
    expect(() => validateDraft(d)).toThrow('上下文');
    const order = orderFor(item.preset).order as unknown[];
    order.push(order[0]);
    await expect(parsePreset(item)).rejects.toThrow('重复');
  });
});
