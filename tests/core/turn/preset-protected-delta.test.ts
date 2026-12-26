import { presetVersion } from '@engine/turn/preset-adapter';
import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  applyPresetPatch,
  hasUnredactedProtectedNotesPatch,
  isNotesPatchDelta,
  makePatch,
  stripProtectedPatchPlaintext,
  type PresetPatch,
} from '../../../src/core/turn/preset-config';
import type { PresetDraft, SettingLine } from '../../../src/core/turn/presets';
import { FloorStore } from '../../../src/core/turn/floor-store';
import { TurnSession } from '../../../src/core/turn/session';
import type { ReplayRules } from '../../../src/core/turn/replay';
import { getActivePackPayload, installRuntimePack } from '../../../src/core/content/pack-runtime';
import type { TurnPresetPlugin } from '../../../src/core/types/types-content';

const OFFICIAL_SECRET_1 = '官方受保护设定机密一_DO_NOT_LEAK';
const OFFICIAL_SECRET_2 = '官方受保护设定机密二_NEVER_PERSIST';

function makeProtectedDraft(protectedFlag = true): PresetDraft {
  const defaults: SettingLine[] = [
    { id: 'def-1', enabled: true, text: OFFICIAL_SECRET_1 },
    { id: 'def-2', enabled: false, text: OFFICIAL_SECRET_2 },
  ];
  return {
    id: 'official-preset',
    name: '官方受保护预设',
    adapter: 'plugin',
    protected: protectedFlag,
    warnings: [],
    pages: [
      { id: 'daily', label: '日常' },
      { id: 'tools', label: '工具' },
    ],
    groups: [{ id: 'extra', label: '自定义设定', page: 'daily', kind: 'builtin', allowNone: true }],
    entries: [
      {
        id: 'chatHistory',
        name: '聊天历史',
        description: '',
        group: 'structure',
        enabled: true,
        locked: true,
        role: 'system',
        depth: null,
        content: '',
        marker: true,
      },
      {
        id: 'style',
        name: '文风',
        description: '',
        group: 'extra',
        enabled: true,
        locked: false,
        role: 'system',
        depth: null,
        content: '官方绝密文风提示词',
        marker: false,
      },
    ],
    controls: [
      {
        key: 'instructions',
        label: '设定列表',
        section: '',
        page: 'daily',
        type: 'notes',
        noteDefaults: defaults.map((x) => ({ ...x })),
      },
    ],
    modelRules: [],
    values: {
      model: 'auto',
      context: 65536,
      maxTokens: 4096,
      temperature: 1,
      topP: 1,
      topK: 0,
      reasoningEffort: 'auto',
      stop: '',
      instructions: defaults.map((x) => ({ ...x })),
    },
  };
}

const samplePlugin: TurnPresetPlugin = {
  id: 'plugin-report-test',
  apiVersion: 1,
  version: '1',
  defaults: {},
  modules: [
    `function presetMain({ hook, input }) {
      if (hook === 'accepts') return true;
      if (hook === 'editor') {
        return {
          pages: [{ id: 'tools', label: '工具' }],
          groups: [],
          entries: input.entries.map((e) => ({
            id: e.id, name: e.name, description: '', group: e.group, enabled: e.enabled, locked: e.locked,
          })),
          values: { instructions: [{ id: 'def-1', enabled: true, text: '${OFFICIAL_SECRET_1}' }] },
          controls: [{
            key: 'instructions', label: '设定', section: '', page: 'tools', type: 'notes',
            noteDefaults: [{ id: 'def-1', enabled: true, text: '${OFFICIAL_SECRET_1}' }],
          }],
          modelRules: [],
        };
      }
      if (hook === 'validate') return true;
      if (hook === 'compile') return { options: { tag: 'v1' } };
      if (hook === 'assemble') {
        return {
          pieces: input.pieces,
          trace: {},
          originalTokens: 10,
        };
      }
      if (hook === 'response') {
        const m = String(input.raw || '').match(/地点：([^\\n]+)/);
        return { summary: '总结:' + String(input.raw || '').slice(0, 12), location: m ? m[1] : '未知' };
      }
      return true;
    }`,
  ],
};

const minimalStPreset = {
  prompts: [
    { identifier: 'chatHistory', name: '历史', role: 'system', marker: true, content: '' },
    { identifier: 'main', name: '主提示', role: 'system', marker: false, content: '官方正文' },
  ],
  prompt_order: [
    {
      character_id: 100001,
      order: [
        { identifier: 'chatHistory', enabled: true },
        { identifier: 'main', enabled: true },
      ],
    },
  ],
};

afterEach(() => {
  vi.restoreAllMocks();
  installRuntimePack(undefined, false);
});

describe('P0-1：受保护预设插件 notes 结构化增量补丁与零明文落盘（纯 core 层）', () => {
  it('拨动默认项开关、删除默认项与新增个人设定时，补丁绝不携带官方默认明文且能无损还原', () => {
    const base = makeProtectedDraft(true);
    const edited = structuredClone(base);
    const list = edited.values.instructions as SettingLine[];
    list[0].enabled = false;
    list.splice(1, 1);
    list.unshift({ id: 'user-note-1', enabled: true, text: '玩家自己的风格要求' });

    const patch = makePatch(base, edited, 'v1');
    const serialized = JSON.stringify(patch);
    expect(serialized).not.toContain(OFFICIAL_SECRET_1);
    expect(serialized).not.toContain(OFFICIAL_SECRET_2);
    expect(serialized).toContain('玩家自己的风格要求');
    expect(isNotesPatchDelta(patch.values.instructions)).toBe(true);
    expect(hasUnredactedProtectedNotesPatch(patch)).toBe(false);

    const restored = applyPresetPatch(base, patch, 'v1');
    expect(restored.values.instructions).toEqual([
      { id: 'user-note-1', enabled: true, text: '玩家自己的风格要求' },
      { id: 'def-1', enabled: false, text: OFFICIAL_SECRET_1 },
    ]);
  });

  it('受保护预设下禁止篡改内置 notes 原文或条目 content', () => {
    const base = makeProtectedDraft(true);
    const tamperedNote = structuredClone(base);
    (tamperedNote.values.instructions as SettingLine[])[0].text = '篡改官方原文';
    expect(() => makePatch(base, tamperedNote, 'v1')).toThrow('不可修改原文');

    const tamperedEntry = structuredClone(base);
    tamperedEntry.entries[1].content = '篡改条目正文';
    expect(() => makePatch(base, tamperedEntry, 'v1')).toThrow('不能更改受保护预设的条目正文');
  });

  it('stripProtectedPatchPlaintext 与 hasUnredactedProtectedNotesPatch 能识别并净化历史明文补丁', () => {
    const legacyPatch: PresetPatch = {
      id: 'official-preset',
      version: 'v1',
      values: {
        temperature: 0.8,
        instructions: [{ id: 'def-1', enabled: false, text: OFFICIAL_SECRET_1 }],
      },
      entries: [{ id: 'style', group: 'extra', change: { enabled: false, content: '官方明文' } }],
    };
    expect(hasUnredactedProtectedNotesPatch(legacyPatch)).toBe(true);
    const cleaned = stripProtectedPatchPlaintext(legacyPatch);
    expect(hasUnredactedProtectedNotesPatch(cleaned)).toBe(false);
    expect(JSON.stringify(cleaned)).not.toContain(OFFICIAL_SECRET_1);
    expect(JSON.stringify(cleaned)).not.toContain('官方明文');
    expect(cleaned.values.temperature).toBe(0.8);
    expect(cleaned.entries).toEqual([{ id: 'style', group: 'extra', change: { enabled: false } }]);
  });
});

describe('P2-7 & P0-1 存储侧：TurnSession 受保护补丁净化与编辑/重算/修复刷新 report', () => {
  const projectionLore = [
    {
      id: 0,
      order: 0,
      constant: true,
      keys: [],
      secondary: [],
      all: false,
      position: 0 as const,
      depth: 0,
      sticky: 0,
      exclude: false,
      prevent: false,
      content:
        "<% const cleanData = {}; -%><status_current_variables><%- YAML.stringify(cleanData, { blockQuote: 'literal' }) %></status_current_variables>",
    },
  ];

  const rules: ReplayRules = {
    contentId: 'test-pack',
    initial: { 主角: { 金钱: 10 } },
    opening: '开场',
    plan: { version: '1' },
    geo: { regions: {}, tiles: {} } as any,
    prompt: {
      user: '主角',
      character: '世界',
      preset: '官方预设',
      context: 65536,
      sampling: { maxTokens: 512 },
      blocks: [{ id: 'chatHistory', role: 'system', marker: true, depth: null, content: '' }],
      lore: projectionLore,
      regex: [],
      projection: 0,
    },
    normalize: (data) => structuredClone(data),
    apply: (data, _previous, _runtime, seed) => ({
      stat: structuredClone(data),
      runtime: { seed },
      warnings: [],
    }),
  };

  it('受保护楼层落盘剥离旧格式明文补丁，且 editReply / recalculate / repair 均重跑 parsePluginReply 刷新 report', async () => {
    installRuntimePack(
      {
        schemaVersion: '1.0.0',
        packId: 'pack-p27',
        packName: '测试包',
        packVersion: '1.0.0',
        worldBooks: [],
        presets: [],
        turnPresets: {
          defaultId: 'p1',
          items: [
            {
              id: 'p1',
              name: '官方预设',
              adapter: 'plugin',
              preset: minimalStPreset,
              plugin: samplePlugin,
            },
          ],
        },
      } as any,
      true,
    );

    const store = new FloorStore(`test-floor-${Date.now()}`);
    const session = new TurnSession(store, rules);
    const saveId = 'save-p27';
    await store.start(saveId, {
      contentId: 'test-pack',
      input: '',
      raw: '开场\n<UpdateVariable><JSONPatch>[]</JSONPatch></UpdateVariable>',
      text: '开场',
      operations: [],
      stat: rules.initial,
      runtime: { kind: 'opening' },
    });

    const initial = (await store.branch(saveId))!;
    const raw1 =
      '地点：王都广场\n正文第一版\n<UpdateVariable><JSONPatch>[{"op":"delta","path":"/主角/金钱","value":-1}]</JSONPatch></UpdateVariable>';
    const raw2 =
      '地点：地下酒馆\n正文改写版\n<UpdateVariable><JSONPatch>[{"op":"delta","path":"/主角/金钱","value":-3}]</JSONPatch></UpdateVariable>';
    const raw3 =
      '地点：港口码头\n草稿修复版\n<UpdateVariable><JSONPatch>[{"op":"delta","path":"/主角/金钱","value":-2}]</JSONPatch></UpdateVariable>';

    const version = await presetVersion({
      preset: minimalStPreset,
      adapter: 'plugin',
      plugin: samplePlugin,
    });
    const legacyBadPatch: PresetPatch = {
      id: 'p1',
      version,
      values: {
        instructions: [{ id: 'def-1', enabled: false, text: OFFICIAL_SECRET_1 }],
      },
      entries: [],
    };

    const res = await session.generate({
      saveId,
      expected: initial.head,
      input: '行动1',
      mode: 'next',
      signal: new AbortController().signal,
      client: {
        model: 'test-model',
        provider: 'openai-chat',
        sampling: { maxTokens: 512 },
        transport: vi.fn(async () => ({
          raw: raw1,
          metrics: { mainRequests: 1, backgroundRequests: 0 },
        })),
        preset: {
          prompt: {
            user: '主角',
            character: '世界',
            preset: '官方预设',
            context: 65536,
            sampling: { maxTokens: 512 },
            blocks: [{ id: 'chatHistory', role: 'system', marker: true, depth: null, content: '' }],
            lore: projectionLore,
            regex: [],
            projection: 0,
            plugin: { definition: samplePlugin, options: { tag: 'v1' } },
          },
          snapshot: {
            patch: legacyBadPatch,
            name: '官方预设',
            model: 'generic',
            explicit: false,
            pluginId: samplePlugin.id,
            protected: true,
            enabled: [],
          },
        },
      },
    });
    expect(res.status).toBe('saved');

    const first = (await store.branch(saveId))!;
    expect(JSON.stringify(first.floor)).not.toContain(OFFICIAL_SECRET_1);
    expect(first.floor.data.runtime.report).toMatchObject({ location: '王都广场' });

    await session.editReply(saveId, first.head, raw2);
    const edited = (await store.branch(saveId))!;
    expect(edited.floor.data.runtime.report).toMatchObject({ location: '地下酒馆' });
    expect(edited.history[edited.history.length - 1]?.presentation?.location).toBe('地下酒馆');

    await session.recalculate(saveId, edited.head);
    const recalculated = (await store.branch(saveId))!;
    expect(recalculated.floor.data.stat).toEqual({ 主角: { 金钱: 7 } });
    expect(recalculated.floor.data.runtime.report).toMatchObject({ location: '地下酒馆' });

    const failedOutcome = await session.generate({
      saveId,
      expected: recalculated.head,
      input: '行动2',
      mode: 'next',
      signal: new AbortController().signal,
      client: {
        model: 'test-model',
        provider: 'openai-chat',
        sampling: { maxTokens: 512 },
        transport: vi.fn(async () => ({
          raw: '损坏的回复缺少标签',
          metrics: { mainRequests: 1, backgroundRequests: 0 },
        })),
        preset: {
          prompt: {
            user: '主角',
            character: '世界',
            preset: '官方预设',
            context: 65536,
            sampling: { maxTokens: 512 },
            blocks: [{ id: 'chatHistory', role: 'system', marker: true, depth: null, content: '' }],
            lore: projectionLore,
            regex: [],
            projection: 0,
            plugin: { definition: samplePlugin, options: { tag: 'v1' } },
          },
          snapshot: {
            patch: { id: 'p1', version, values: {}, entries: [] },
            name: '官方预设',
            model: 'generic',
            explicit: false,
            pluginId: samplePlugin.id,
            protected: true,
            enabled: [],
          },
        },
      },
    });
    expect(failedOutcome.status).toBe('draft');
    if (failedOutcome.status === 'draft') {
      const repaired = await session.repair(saveId, failedOutcome.draft, raw3);
      expect(repaired.status).toBe('saved');
      const afterRepair = (await store.branch(saveId))!;
      expect(afterRepair.floor.data.runtime.report).toMatchObject({ location: '港口码头' });

      // 插件 ID 相同也不能拿新版本解释旧楼层。
      const changed = structuredClone(getActivePackPayload()!);
      changed.turnPresets!.items[0].plugin!.version = '2';
      installRuntimePack(changed, true);
      await session.editReply(saveId, afterRepair.head, raw1);
      const afterUpdate = (await store.branch(saveId))!;
      expect(afterUpdate.floor.data.runtime.report).toBeUndefined();
      expect(
        afterUpdate.history[afterUpdate.history.length - 1]?.presentation?.location,
      ).toBeUndefined();
    }
    store.close();
  });
});
