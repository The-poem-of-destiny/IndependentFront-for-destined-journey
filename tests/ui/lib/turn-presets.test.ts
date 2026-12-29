import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildLlmRequest } from '@engine/api/llm-adapter';
import { installRuntimePack } from '@engine/content/pack-runtime';
import { assemblePrompt } from '@engine/turn/prompt';
import type { ContentPack } from '@engine/types/types-content';
import {
  clearTurnPreferencesByScope,
  exportPreset,
  followPresetDefault,
  importPreset,
  loadPresetEditor,
  loadNewGamePreset,
  loadProfile,
  previewPreset,
  saveProfile,
  savePreset,
  stageCreationPreset,
  startWithCreationPreset,
  validatePresetRequest,
  resolveArchivedTurnPreset,
  resolveTurnPreset,
} from '@ui/lib/turn-presets';

vi.mock('@ui/stores/content-store', () => ({
  useContentStore: () => ({ ensurePackLeaseActive: async () => true }),
}));
vi.mock('@ui/stores/settings-store', () => ({
  useSettingsStore: () => ({
    settings: {
      apiPool: [
        { id: 'first', model: '未补全连接', baseUrl: '' },
        { id: 'selected', model: '创角连接', baseUrl: 'https://selected.invalid' },
      ],
    },
  }),
}));
vi.mock('@ui/lib/turn-rules', () => ({
  loadReferenceRules: async () => ({
    contentId: '测试包',
    initial: {},
    opening: '开场<UpdateVariable><JSONPatch>[]</JSONPatch></UpdateVariable>',
    prompt: { lore: [] },
    normalize: (stat: unknown) => stat,
    apply: (stat: unknown) => ({ stat, runtime: {}, warnings: [] }),
  }),
}));
// 仅替换无关的楼层补充和正文组装，连接解析、预设编译和本机请求规划走实际实现。
vi.mock('@ui/lib/floor-supplements', () => ({ floorSupplements: () => async () => ({}) }));
vi.mock('@engine/turn/prompt', () => ({
  assemblePrompt: vi.fn(async () => ({
    messages: [{ role: 'user', content: '测试' }],
    trace: { estimatedTokens: 4, sources: [{ ids: ['input'], estimatedTokens: 4 }] },
  })),
}));

function library() {
  const prompts = [
    { role: 'system', identifier: 'chatHistory', marker: true },
    { role: 'system', identifier: 'sample', name: '样例', content: '普通条目' },
  ];
  const preset = {
    prompts,
    temperature: 1,
    prompt_order: [{ order: prompts.map(({ identifier }) => ({ identifier, enabled: true })) }],
    extensions: {
      sample: { version: 1 },
      tavern_helper: { scripts: [{ data: { managed_values: {} } }] },
    },
  };
  const item = {
    id: 'sample',
    name: '样本',
    adapter: 'plugin' as const,
    plugin: {
      id: 'sample',
      apiVersion: 1 as const,
      version: '1',
      defaults: { factor: 3 },
      modules: [
        'function presetMain({hook,input,defaults}){if(hook==="accepts") return !!input.preset.extensions?.sample; if(hook==="editor") return {entries:input.entries,pages:[{id:"tools",label:"设置"}],groups:[],modelRules:[],values:{factor:defaults.factor},controls:[{key:"factor",type:"number",section:"样例",page:"tools",label:"比例"}]}; if(hook==="export") return input.preset;return true;}',
      ],
    },
    preset,
    scope: '不能作为来源标志',
  };
  const pack = {
    packId: 'demo-' + crypto.randomUUID(),
    turnPresets: { items: [item], defaultId: item.id },
  } as unknown as ContentPack;
  return { pack, item, preset };
}
afterEach(() => installRuntimePack(undefined, false));

const card = {
  user: '甲',
  character: '乙',
  preset: '测试',
  blocks: [],
  context: 1024,
  lore: [],
  regex: [],
  projection: 1,
  sampling: { maxTokens: 128 },
};

function lowReasoningLibrary() {
  const { pack, item, preset } = library();
  Object.assign(preset, { reasoning_effort: 'low', top_k: 64, top_p: 0.95 });
  item.plugin.modules = [
    `function presetMain({hook,input}) {
      if (hook === 'editor') return {
        entries: input.entries, pages: [{id:'tools',label:'设置'}], groups: [], modelRules: [],
        values: {geminiLowReasoning:true},
        controls: [{key:'geminiLowReasoning',type:'toggle',section:'生成',page:'tools',label:'低推理'}]
      };
      if (hook === 'compile') return {
        options: {}, stop: ['Participant:'],
        reasoningEffort: input.draft.values.geminiLowReasoning ? 'low' : undefined
      };
      return true;
    }`,
  ];
  return { pack, preset };
}

describe('预设库按实际内容来源分隔', () => {
  it('创角预设按档写入，开场读取调整值，建档失败撤销且不改默认或旧档', async () => {
    const { pack } = lowReasoningLibrary();
    installRuntimePack(pack, true);
    const { draft } = await loadPresetEditor();
    draft.values.temperature = 0.45;
    const { preset } = await stageCreationPreset(draft);
    expect(preset.patch.values).toEqual({ temperature: 0.45 });
    expect(
      (await loadPresetEditor(undefined, undefined, { preset })).draft.values.temperature,
    ).toBe(0.45);
    await expect(
      startWithCreationPreset('新档', preset, undefined, async () => {
        throw new Error('建档失败');
      }),
    ).rejects.toThrow('建档失败');
    expect((await loadPresetEditor('新档')).independent).toBe(false);
    await startWithCreationPreset('新档', preset, undefined, async () => {});
    expect((await resolveTurnPreset(card, '新档', 'model')).prompt.sampling.temperature).toBe(0.45);
    expect((await loadPresetEditor()).draft.values.temperature).toBe(1);
    expect((await loadPresetEditor('旧档')).draft.values.temperature).toBe(1);
    installRuntimePack(lowReasoningLibrary().pack, true);
    await expect(loadNewGamePreset(preset)).rejects.toThrow('其他内容包');
  });

  it('内置预设的两处默认低推理都不发送，其余请求参数和手动选择保留', async () => {
    const { pack, preset } = lowReasoningLibrary();
    installRuntimePack(pack, false);
    const request = async () => {
      const { prompt } = await resolveTurnPreset(card, '故事', 'gemini-test');
      return buildLlmRequest({
        protocol: 'openai-chat',
        model: 'gemini-test',
        messages: [{ role: 'user', content: '行动' }],
        stream: prompt.stream !== false,
        stop: prompt.stop,
        userId: 'turn',
        ...prompt.sampling,
      }).body;
    };
    const expected = {
      model: 'gemini-test',
      messages: [{ role: 'user', content: '行动' }],
      temperature: 1,
      top_p: 0.95,
      top_k: 64,
      max_tokens: 8192,
      frequency_penalty: 0,
      presence_penalty: 0,
      stream: true,
      user_id: 'turn',
      stop: ['Participant:'],
      stream_options: { include_usage: true },
    };
    expect(await request()).toStrictEqual(expected);
    const { draft } = await loadPresetEditor();
    expect(draft.values).toMatchObject({ reasoningEffort: 'auto', geminiLowReasoning: false });
    draft.values.reasoningEffort = 'low';
    await savePreset(draft);
    expect(await request()).toStrictEqual({ ...expected, reasoning_effort: 'low' });
    draft.values.reasoningEffort = 'high';
    await savePreset(draft, '故事');
    expect(await request()).toStrictEqual({ ...expected, reasoning_effort: 'high' });
    draft.values.geminiLowReasoning = true;
    await savePreset(draft, '故事');
    expect(await request()).toStrictEqual({ ...expected, reasoning_effort: 'low' });
    const local = await importPreset(JSON.stringify({ ...preset, temperature: 0.7 }), '个人');
    expect(local.values).toMatchObject({ reasoningEffort: 'low', geminiLowReasoning: true });
  });

  it('新楼快照对照包内原值保存，受保护的旧楼仍能用原低推理设置重抽', async () => {
    const { pack } = lowReasoningLibrary();
    installRuntimePack(pack, true);
    const current = await resolveTurnPreset(card, '故事', 'gemini-test');
    const { patch } = current.snapshot;
    expect(patch.values).toEqual({ reasoningEffort: 'auto', geminiLowReasoning: false });
    for (const values of [{}, { reasoningEffort: 'auto', geminiLowReasoning: false }]) {
      const saved = { ...patch, values };
      const replay = await resolveTurnPreset(card, '故事', 'gemini-test', false, saved);
      expect(replay.snapshot.patch).toStrictEqual(saved);
      expect(replay.prompt.sampling.reasoningEffort).toBe(
        values.reasoningEffort ? undefined : 'low',
      );
    }
  });

  it('无插件的受保护内置预设也可还原旧楼的低推理，其他预设档位保持原值', async () => {
    const { pack, preset } = library();
    pack.turnPresets = {
      defaultId: 'test',
      items: ['low', 'medium'].map((level, i) => ({
        id: i ? 'custom' : 'test',
        name: '测试',
        adapter: 'st',
        preset: { ...preset, reasoning_effort: level },
      })),
    };
    installRuntimePack(pack, true);
    const current = await resolveTurnPreset(card, '故事', 'model');
    expect(current.snapshot.pluginId).toBeUndefined();
    expect(current.prompt.sampling).not.toHaveProperty('reasoningEffort');
    const saved = { ...current.snapshot.patch, values: {} };
    const replay = await resolveTurnPreset(card, '故事', 'model', false, saved);
    expect(replay.snapshot.patch).toStrictEqual(saved);
    expect(replay.prompt.sampling.reasoningEffort).toBe('low');
    expect((await loadPresetEditor(undefined, 'custom')).draft.values.reasoningEffort).toBe(
      'medium',
    );
  });

  it('建档仅覆盖 beat，跟随其余默认值，手动应用本档优先，恢复跟随后重用建档选择', async () => {
    const { pack, preset } = library();
    preset.prompts.push({
      role: 'system',
      identifier: 'beat',
      name: '互动式推进',
      content: '分节指令',
    });
    preset.prompt_order[0].order.push({ identifier: 'beat', enabled: false });
    pack.turnPresets = {
      defaultId: 'test',
      items: [{ id: 'test', name: '测试', adapter: 'st', preset }],
    };
    installRuntimePack(pack, false);
    expect((await loadNewGamePreset()).interactiveProgression).toBe(false);
    const { FloorStore } = await import('@engine/turn/floor-store');
    const db = new FloorStore();
    const on = crypto.randomUUID();
    const off = crypto.randomUUID();
    try {
      for (const saveId of [on, off]) {
        await db.start(saveId, {
          stat: {},
          runtime: { generationMode: saveId === on ? 'direct_cached' : 'direct' },
          creation: {
            name: '旅人',
            persona: '',
            openingPrompt: '出发',
            characters: [],
            disabledCharacters: [],
            extraEntries: [],
            interactiveProgression: saveId === on,
          },
          input: '',
          raw: '',
          text: '',
          operations: [],
          contentId: 'demo',
        });
      }
      const base = {
        user: '甲',
        character: '乙',
        preset: '测试',
        blocks: [],
        context: 1024,
        lore: [],
        regex: [],
        projection: 1,
        sampling: { maxTokens: 128 },
      };
      const request = (id: string) => resolveTurnPreset(base, id, 'model');
      const expected = await request(on);
      expect(expected.snapshot.enabled).toContain('beat');
      expect(expected.prompt.blocks.filter((b) => b.id === 'beat')).toHaveLength(1);
      expect((await request(off)).snapshot.enabled).not.toContain('beat');
      const global = (await loadPresetEditor()).draft;
      const entry = (d: typeof global) => d.entries.find((e) => e.id === 'beat')!;
      expect(entry(global).enabled).toBe(false);
      global.values.temperature = 0.33;
      entry(global).enabled = true;
      await savePreset(global);
      expect((await request(off)).snapshot.enabled).not.toContain('beat');
      const editor = await loadPresetEditor(on);
      expect(editor.independent).toBe(false);
      expect(editor.draft.values.temperature).toBe(0.33);
      expect(entry(editor.draft).enabled).toBe(true);
      entry(editor.draft).enabled = false;
      await savePreset(editor.draft, on);
      expect((await request(on)).snapshot.enabled).not.toContain('beat');
      await followPresetDefault(on);
      expect((await request(on)).snapshot.enabled).toContain('beat');
    } finally {
      db.close();
    }
  });

  it('预览与校验向组装器传入实际模式，向导覆盖新档默认值，已有档以父楼为准', async () => {
    const { pack } = lowReasoningLibrary();
    installRuntimePack(pack, false);
    const { draft } = await loadPresetEditor();
    const mode = () => vi.mocked(assemblePrompt).mock.lastCall?.[1].runtime.generationMode;
    draft.values.newGameMode = 'direct_cached';
    expect((await previewPreset(draft)).note).toContain('新档默认缓存直出');
    expect(mode()).toBe('direct_cached');
    const creation = { creationMode: 'direct' as const };
    const sample = await previewPreset(draft, undefined, '', creation);
    expect(sample.note).not.toContain('缓存直出');
    expect(mode()).toBe('direct');
    await validatePresetRequest(draft, undefined, '', creation, 'selected');
    expect(mode()).toBe('direct');
    expect(draft.values.newGameMode).toBe('direct_cached');

    const { FloorStore } = await import('@engine/turn/floor-store');
    const db = new FloorStore();
    const saveId = crypto.randomUUID();
    try {
      await db.start(saveId, {
        stat: {},
        runtime: { generationMode: 'direct' },
        input: '',
        raw: '开场',
        text: '开场',
        operations: [],
        contentId: '测试包',
      });
      expect((await previewPreset(draft, saveId)).note).not.toContain('缓存直出');
      expect(mode()).toBe('direct');
    } finally {
      db.close();
    }
  });

  it('无行动校验按实际模式检查连接协议，普通直出不应用缓存策略', async () => {
    const { pack } = lowReasoningLibrary();
    installRuntimePack(pack, false);
    const { draft } = await loadPresetEditor();
    const validate = (creationMode: 'direct_cached' | 'direct') =>
      validatePresetRequest(draft, undefined, '', { creationMode }, 'selected');
    draft.values.cachePolicy = 'anthropic';
    await expect(validate('direct_cached')).rejects.toThrow('缓存策略与连接协议不匹配');
    await expect(validate('direct')).resolves.toContain('已核对连接协议');
    draft.values.cachePolicy = 'prefix';
    await expect(validate('direct_cached')).resolves.toContain('已核对连接协议');
  });

  it('无档校验使用创角所选的连接，失效选择不退回默认', async () => {
    const { pack, preset } = library();
    pack.turnPresets = {
      defaultId: 'test',
      items: [{ id: 'test', name: '测试预设', adapter: 'st', preset }],
    };
    installRuntimePack(pack, false);
    const { draft } = await loadPresetEditor();
    await expect(
      validatePresetRequest(draft, undefined, '创角连接', undefined, 'selected'),
    ).resolves.toContain('已核对连接协议');
    await expect(
      validatePresetRequest(draft, undefined, '创角连接', undefined, 'missing'),
    ).rejects.toThrow('已失效');
    await expect(validatePresetRequest(draft)).rejects.toThrow('请补全');
  });
  it('普通重抽不使用别的插件版本，不能以同样途径读取保护包', async () => {
    const { pack } = library();
    const patch = { id: 'sample', version: 'old', entries: [], values: {} };
    installRuntimePack(pack, false);
    await expect(resolveArchivedTurnPreset(card, 'test', patch)).resolves.toBeUndefined();
    await expect(
      resolveArchivedTurnPreset(card, 'test', { ...patch, id: 'missing' }),
    ).resolves.toBeUndefined();
    installRuntimePack(pack, true);
    await expect(resolveArchivedTurnPreset(card, 'test', patch)).rejects.toThrow('受保护');
  });

  it('旧包的已停用预设不进入选项，旧档覆盖与已存方案不会套到不同的新预设', async () => {
    const { pack, item } = library();
    installRuntimePack(pack, false);
    const { draft } = await loadPresetEditor('故事');
    draft.values.temperature = 0.2;
    await savePreset(draft, '故事');
    await saveProfile('旧配置', draft);
    const next = structuredClone(pack);
    next.turnPresets = {
      defaultId: 'new',
      items: [{ ...item, id: 'new', name: '新版' }],
    };
    installRuntimePack(next, false);
    const fresh = await loadPresetEditor('故事');
    expect(fresh.choices).toEqual([{ id: 'new', name: '新版' }]);
    expect(fresh.draft.values.temperature).toBe(1);
    expect(await loadNewGamePreset()).toMatchObject({ name: '新版', mode: 'direct' });
    expect(fresh.draft.warnings.join('')).toContain('已停用');
    await expect(loadProfile('旧配置')).rejects.toThrow('已停用');
    installRuntimePack(pack, false);
    expect((await loadPresetEditor('故事')).draft.values.temperature).toBe(0.2);
  });
  it('同一包内默认和本档覆盖互不改写，恢复跟随后读取最新默认', async () => {
    const { pack } = library();
    installRuntimePack(pack, false);
    const defaults = await loadPresetEditor();
    defaults.draft.values.temperature = 0.8;
    await savePreset(defaults.draft);
    const local = await loadPresetEditor('a');
    expect(local.independent).toBe(false);
    expect(local.draft.values.temperature).toBe(0.8);
    local.draft.values.temperature = 0.6;
    await savePreset(local.draft, 'a');
    expect((await loadPresetEditor('a')).independent).toBe(true);
    expect((await loadPresetEditor('b')).draft.values.temperature).toBe(0.8);
    await followPresetDefault('a');
    expect((await loadPresetEditor('a')).draft.values.temperature).toBe(0.8);
  });
  it('同版个人文件只借用未保护包的插件默认值，重复导入按原始文件去重', async () => {
    const { pack, item, preset } = library();
    installRuntimePack(pack, false);
    const edited = JSON.stringify({ ...preset, temperature: 0.75 });
    const imported = await importPreset(edited, '修改版.json');
    expect(imported.values.factor).toEqual(item.plugin.defaults.factor);
    expect((await importPreset(edited, '重复.json')).id).toBe(imported.id);
    await importPreset(JSON.stringify({ ...preset, temperature: 0.8 }), '第二份');
    expect((await loadPresetEditor()).choices.map((c) => c.name)).toEqual(
      expect.arrayContaining(['样本', '修改版', '第二份']),
    );
    expect((await loadPresetEditor()).choices).toHaveLength(3);
    expect(JSON.parse(await exportPreset(imported)).temperature).toBe(0.75);
    installRuntimePack(library().pack, false);
    expect((await loadPresetEditor()).choices).toHaveLength(1);
  });
  it('卸包保留个人导入预设的改写和方案，受保护请求单独标记个人来源', async () => {
    const { pack, preset } = library();
    installRuntimePack(pack, true);
    const draft = await importPreset(JSON.stringify({ ...preset, temperature: 0.7 }), '个人');
    draft.entries.find((e) => e.id === 'sample')!.content = '玩家改写';
    await savePreset(draft);
    await saveProfile('我的方案', draft);
    await clearTurnPreferencesByScope(pack.packId);
    const loaded = await loadPresetEditor();
    expect(loaded.draft.entries.find((e) => e.id === 'sample')?.content).toBe('玩家改写');
    expect((await loadProfile('我的方案')).entries.find((e) => e.id === 'sample')?.content).toBe(
      '玩家改写',
    );
    const selected = await resolveTurnPreset(card, 'save', 'test');
    expect(selected.snapshot).toMatchObject({ protected: true, personalPreset: true });
  });
  it('包内自带 scope 字段也禁止导出，个人文件不继承保护包插件', async () => {
    const { pack, preset } = library();
    installRuntimePack(pack, true);
    const { draft } = await loadPresetEditor();
    expect(draft.protected).toBe(true);
    await expect(exportPreset({ ...draft, protected: false })).rejects.toThrow('不能导出');
    const personal = await importPreset(JSON.stringify({ ...preset, temperature: 0.7 }), '个人');
    expect(personal.protected).toBe(false);
    expect(personal.values.factor).toBeUndefined();
    installRuntimePack(undefined, true);
    await expect(loadPresetEditor()).rejects.toThrow('未解锁');
  });
  it('仅变更包内助手配置后不再接受迁移前打开的旧编辑页', async () => {
    const { pack } = library();
    installRuntimePack(pack, false);
    const { draft } = await loadPresetEditor();
    const next = structuredClone(pack);
    next.turnPresets!.items[0].plugin!.defaults!.factor = 2;
    installRuntimePack(next, false);
    await expect(savePreset(draft)).rejects.toThrow('已变化');
  });
});
