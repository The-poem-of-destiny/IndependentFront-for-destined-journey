// @vitest-environment node
import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import Dexie from 'dexie';
import { afterEach, expect, it, vi } from 'vitest';
import type { ContentPack } from '@engine/types/types-content';
import { installRuntimePack } from '@engine/content/pack-runtime';
import { FloorStore } from '@engine/turn/floor-store';
import { exportFloorBackup } from '@engine/turn/floor-backup';
import { createTurnTransport } from '@engine/turn/transport';
import { TurnSession, type TurnClient } from '@engine/turn/session';
import { openReference } from '@engine/turn/replay';
import { loadReferenceRules } from '@ui/lib/turn-rules';
import { floorResponseMetadata } from '@engine/turn/settle';
import { parseCharacterUpdates } from '@engine/character/character-updates';
import {
  loadPresetEditor,
  savePreset,
  resolveTurnPreset,
  exportPreset,
} from '@ui/lib/turn-presets';

// 只替换网络与在线租约。加载真实包中的运行资料、编辑器、插件、模板和补丁规则。
vi.mock('@ui/stores/content-store', () => ({
  useContentStore: () => ({ ensurePackLeaseActive: async () => true }),
}));
const file = process.env.POEM_PACK_FILE;
const payload: ContentPack | undefined = file ? JSON.parse(readFileSync(file, 'utf8')) : undefined;
afterEach(() => {
  installRuntimePack(undefined, false);
  vi.unstubAllGlobals();
});
it.skipIf(!payload?.turnPresets?.runtime)(
  '已解锁的原卡包可按旧设置重抽，备份不带插件和请求正文，锁定后不能再发送',
  async () => {
    const name = 'contract-' + crypto.randomUUID();
    const store = new FloorStore(name);
    const model = 'gemini-3.8-flash';
    const saveId = '测试档';
    try {
      installRuntimePack(payload, true);
      const rules = await loadReferenceRules();
      expect(JSON.parse(payload!.turnPresets!.runtime!.sample).prompt.lore).toEqual([]);
      const catalog = new Map(
        payload!.worldBooks!.flatMap((book) => book.entries.map((e) => [e.uid, e] as const)),
      );
      for (const entry of rules.prompt!.lore) {
        expect(catalog.get(entry.uid!)?.content.replace(/\r\n?/g, '\n') === entry.content).toBe(
          true,
        );
      }
      const original = openReference(rules).data;
      original.runtime.generationMode = 'direct_cached';
      await store.start(saveId, original);
      const { draft } = await loadPresetEditor(saveId);
      expect(draft.protected).toBe(true);
      await expect(exportPreset(draft)).rejects.toThrow('不能导出');
      const option = draft.controls?.find((c) => c.onSelect?.target === 'stream')?.onSelect;
      if (option) draft.values[option.when.key] = option.when.equals;
      draft.values.stream = false;
      await savePreset(draft, saveId);
      const preset = await resolveTurnPreset(rules.prompt!, saveId, model);
      const endpoint = {
        id: 'connection',
        provider: 'custom' as const,
        name: '测试',
        models: [],
        baseUrl: 'https://example.test/v1',
        apiKey: 'not-a-real-secret',
        timeout: 20000,
        defaultModel: model,
      };
      const client: TurnClient = {
        provider: 'openai-chat',
        model,
        sampling: { endpointId: endpoint.id },
        preset,
        transport: createTurnTransport(endpoint),
      };
      const session = new TurnSession(store, rules);
      const args = {
        saveId,
        expected: (await store.branch(saveId))!.head,
        input: '观察附近。',
        mode: 'next' as const,
        signal: new AbortController().signal,
        client,
      };
      const { prompt } = await session.prepare(args);
      const hasMarker = (messages: { content: string }[], tag: string) =>
        messages.some((m) => m.content.includes(tag));
      expect(hasMarker(prompt.request.messages, '<character_updates>')).toBe(true);
      expect(hasMarker(prompt.request.messages, '<event_trigger name=')).toBe(false);
      const event = payload!.randomEvents?.defs[0] ?? { name: '测试事件', brief: '旅人抵达城门' };
      const nameOfEvent = event.name;
      client.supplements = async () => ({
        events: [
          JSON.stringify({ 候选事件: [{ name: nameOfEvent, brief: event.brief, forced: false }] }),
        ],
        eventState: {
          day: 1,
          offered: [nameOfEvent],
          flags: { pending: [{ name: nameOfEvent, brief: event.brief, priority: 1, armedDay: 1 }] },
        },
      });
      const offered = await session.prepare(args);
      expect(hasMarker(offered.prompt.request.messages, '<event_trigger name=')).toBe(true);
      const tool = prompt.request.outputTool;
      if (option) expect(!!tool).toBe(true);
      const raw =
        '<gametxt>一行离线正文。</gametxt>' +
        '<character_updates>{"characters":[{"name":"测试旅人","chronicle":[{"title":"进城","summary":"抵达城门。","importance":7,"time":{"kind":"this_turn"}}]}]}</character_updates>' +
        '<event_trigger name="' +
        nameOfEvent +
        '"/>' +
        '<UpdateVariable><JSONPatch>[{"op":"replace","path":"/主角/金钱","value":27}]</JSONPatch></UpdateVariable>' +
        (tool?.until ?? '');
      const response = () =>
        Response.json({
          model,
          choices: [
            {
              message: tool
                ? {
                    role: 'assistant',
                    content: null,
                    tool_calls: [
                      {
                        id: 'test',
                        type: 'function',
                        function: {
                          name: tool.name,
                          arguments: JSON.stringify({ [tool.field]: raw }),
                        },
                      },
                    ],
                  }
                : { role: 'assistant', content: raw },
              finish_reason: tool ? 'tool_calls' : 'stop',
            },
          ],
        });
      const sent: string[] = [];
      vi.stubGlobal(
        'fetch',
        vi.fn(async (_u: unknown, init: RequestInit) => {
          sent.push(String(init.body));
          return response();
        }),
      );
      expect((await session.generate(args)).status).toBe('saved');
      const first = (await store.branch(saveId))!;
      const data = first.floor.data;
      expect(data.text).toBe('一行离线正文。');
      expect(data.stat).toMatchObject({ 主角: { 金钱: 27 }, 事件: original.stat.事件 });
      expect(data.runtime.meta).toMatchObject({
        randomEvents: { fired: { [nameOfEvent]: { count: 1 } } },
      });
      expect(
        parseCharacterUpdates(floorResponseMetadata(data.raw, 'character_updates')).updates[0]
          ?.chronicle,
      ).toMatchObject([{ title: '进城', importance: 7 }]);
      expect(data.runtime).toMatchObject({
        request: { messages: [] },
        template: { macros: {} },
        metrics: { mainRequests: 1 },
      });
      const backup = await exportFloorBackup(store, saveId);
      for (const value of [
        endpoint.apiKey,
        endpoint.baseUrl,
        tool?.description,
        preset.prompt.plugin?.definition.modules[0].slice(0, 180),
        prompt.request.messages[0].content.slice(0, 320),
      ])
        if (value) expect(backup.includes(value)).toBe(false);
      draft.values.temperature = 0.47;
      await savePreset(draft, saveId);
      client.preset = await resolveTurnPreset(
        rules.prompt!,
        saveId,
        model,
        false,
        preset.snapshot.patch,
      );
      const replay = { ...args, mode: 'resample' as const, expected: first.head };
      expect((await session.generate(replay)).status).toBe('saved');
      expect(sent.length).toBe(2);
      expect(sent[0] === sent[1]).toBe(true);
      const second = (await store.branch(saveId))!;
      expect(second.floor.data.runtime.report).toEqual(data.runtime.report);
      installRuntimePack(undefined, true);
      await expect(preset.ensureCurrent!()).rejects.toThrow('内容包');
      await expect(session.generate({ ...replay, expected: second.head })).rejects.toThrow();
      expect(sent.length).toBe(2);
    } finally {
      store.close();
      await Dexie.delete(name);
    }
  },
  30000,
);
