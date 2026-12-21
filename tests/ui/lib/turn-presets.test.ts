import { afterEach, describe, expect, it, vi } from 'vitest';
import { installRuntimePack } from '@engine/content/pack-runtime';
import type { ContentPack } from '@engine/types/types-content';
import {
  exportPreset,
  followPresetDefault,
  importPreset,
  loadPresetEditor,
  loadNewGamePreset,
  loadProfile,
  saveProfile,
  savePreset,
} from '@ui/lib/turn-presets';

vi.mock('@ui/stores/content-store', () => ({
  useContentStore: () => ({ ensurePackLeaseActive: async () => true }),
}));

function library() {
  const prompts = [
    { role: 'system', identifier: 'chatHistory', marker: true },
    {
      role: 'system',
      identifier: 'variables',
      name: '主接口变量',
      content: 'RECORDER_VARIABLE_UPDATE',
      extra: { destined_ui: { group: 'variable-mode' } },
    },
    {
      role: 'system',
      identifier: 'body',
      name: '体型随机',
      content: '<|女性体型池|> <|男性体型池|>',
    },
  ];
  const preset = {
    prompts,
    temperature: 1,
    prompt_order: [{ order: prompts.map(({ identifier }) => ({ identifier, enabled: true })) }],
    extensions: {
      destined_author: { version: 1 },
      tavern_helper: { scripts: [{ data: { managed_values: {} } }] },
    },
  };
  const item = {
    id: 'sample',
    name: '样本',
    adapter: 'prime' as const,
    preset,
    scope: '不能作为来源标志',
    bodyPool: { female_build: { 甲: 1, 乙: 2 }, female_bust: { 丙: 3 }, male_build: { 丁: 1 } },
  };
  const pack = {
    packId: 'demo-' + crypto.randomUUID(),
    turnPresets: { items: [item], defaultId: item.id },
  } as unknown as ContentPack;
  return { pack, item, preset };
}
afterEach(() => installRuntimePack(undefined, false));

describe('预设库按实际内容来源分隔', () => {
  it('旧包的已停用预设不进入选项，旧档覆盖与已存方案不会套到不同的新预设', async () => {
    const { pack, item } = library();
    installRuntimePack(pack, false);
    const { draft } = await loadPresetEditor('故事');
    draft.values.temperature = 0.2;
    await savePreset(draft, '故事');
    await saveProfile('旧配置', draft);
    const next = structuredClone(pack);
    next.turnPresets = {
      defaultId: 'prime-1.18s',
      items: [
        { ...item, id: 'prime-1.18s', name: '旧版' },
        { ...item, id: 'prime-2.4.2', name: '新版' },
      ],
    };
    installRuntimePack(next, false);
    const fresh = await loadPresetEditor('故事');
    expect(fresh.choices).toEqual([{ id: 'prime-2.4.2', name: '新版' }]);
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
  it('同版个人文件只借用未保护包的默认权重，重复导入按原始文件去重', async () => {
    const { pack, item, preset } = library();
    installRuntimePack(pack, false);
    const edited = JSON.stringify({ ...preset, temperature: 0.75 });
    const imported = await importPreset(edited, '修改版.json');
    expect(imported.values.bodyPool).toEqual(item.bodyPool);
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
  it('包内自带 scope 字段也禁止导出，个人文件不继承保护包词库', async () => {
    const { pack, preset } = library();
    installRuntimePack(pack, true);
    const { draft } = await loadPresetEditor();
    expect(draft.protected).toBe(true);
    await expect(exportPreset({ ...draft, protected: false })).rejects.toThrow('不能导出');
    const personal = await importPreset(JSON.stringify({ ...preset, temperature: 0.7 }), '个人');
    expect(personal.protected).toBe(false);
    expect(personal.values.bodyPool).toBeUndefined();
    installRuntimePack(undefined, true);
    await expect(loadPresetEditor()).rejects.toThrow('未解锁');
  });
  it('仅变更包内助手配置后不再接受迁移前打开的旧编辑页', async () => {
    const { pack } = library();
    installRuntimePack(pack, false);
    const { draft } = await loadPresetEditor();
    const next = structuredClone(pack);
    next.turnPresets!.items[0].bodyPool!.female_build.甲 = 3;
    installRuntimePack(next, false);
    await expect(savePreset(draft)).rejects.toThrow('已变化');
  });
});
