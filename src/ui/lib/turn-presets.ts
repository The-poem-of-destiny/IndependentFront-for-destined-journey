import Dexie from 'dexie';
import { isProtectedContentInstalled } from '@engine/content/pack-runtime';
import { hashMediaBytes } from '@engine/assets/media-hash';
import { row } from '@engine/turn/actions/shared';
import { checkFloorValues } from '@engine/turn/floor-backup';
import { list, parsePreset, type PresetDraft } from '@engine/turn/presets';
import {
  applyPresetPatch,
  exportEditedPreset,
  makePatch,
  type PresetPatch,
} from '@engine/turn/preset-config';
import { compilePreset } from '@engine/turn/preset-adapter';
import type { Head } from '@engine/turn/floor-store';
import type { TurnClient } from '@engine/turn/session';
import { providerMessages } from '@engine/turn/provider-messages';
import type { TurnPresetItem } from '@engine/types/types-content';
import { loadTurnPresets } from './turn-preset-source';

type Preference = { scope: string; key: string; patch: PresetPatch };
type LocalPreset = TurnPresetItem & { scope: string };
const db = new Dexie('pod-if-turn-preferences');
db.version(1).stores({
  preferences: '[scope+key],scope',
  profiles: '[scope+key],scope',
  imports: '[scope+id],scope',
});
const preferences = db.table<Preference, [string, string]>('preferences');
const profiles = db.table<Preference, [string, string]>('profiles');
const imports = db.table<LocalPreset, [string, string]>('imports');
const keyFor = (saveId?: string) => (saveId ? 'save/' + saveId : 'default');
const plain = <T>(value: T): T => JSON.parse(JSON.stringify(value));
async function fingerprint(data: unknown) {
  const hash = await hashMediaBytes(new TextEncoder().encode(JSON.stringify(data)));
  if (!hash) throw new Error('请通过本机或安全连接打开预设助手');
  return hash;
}

async function library() {
  const context = await loadTurnPresets();
  const { source, scope, protectedPack, ensureCurrent } = context;
  const custom = await imports.where('scope').equals(scope).toArray();
  ensureCurrent();
  const bundled = new Set(source?.items ?? []);
  const ids = new Set(source?.items.map((item) => item.id));
  const items = [...bundled, ...custom.filter((item) => !ids.has(item.id))];
  return {
    scope,
    items,
    bundled,
    protectedPack,
    ensureCurrent,
    defaultId: source?.defaultId ?? custom[0]?.id ?? '',
  };
}
type Library = Awaited<ReturnType<typeof library>>;
// 个人导入的同版 Prime 常省略助手默认权重。仅复用公开的同标识槽位，导入原件保持不变。
function withDefaults(lib: Library, item: TurnPresetItem) {
  if (lib.protectedPack || lib.bundled.has(item) || item.adapter !== 'prime' || item.bodyPool)
    return item;
  const slots = new Set(
    list(item.preset.prompts)
      .filter(
        (p) =>
          typeof p.content === 'string' &&
          p.content.includes('<|女性体型池|>') &&
          p.content.includes('<|男性体型池|>'),
      )
      .map((p) => p.identifier),
  );
  if (!slots.size) return item;
  const defaults = [...lib.bundled].find(
    (candidate) =>
      candidate.adapter === 'prime' &&
      candidate.bodyPool &&
      list(candidate.preset.prompts).some((p) => slots.has(p.identifier)),
  );
  return defaults ? { ...item, bodyPool: defaults.bodyPool } : item;
}
async function open(lib: Library, id: string, patch?: PresetPatch, recover = false) {
  const item = lib.items.find((x) => x.id === id);
  if (!item) throw new Error('当前内容包没有指定预设，请安装带原卡预设的内容包或重新选择');
  const base = parsePreset(withDefaults(lib, item));
  const version = await fingerprint([item.preset, item.adapter, base.defaultBodyPool]);
  lib.ensureCurrent();
  let draft: PresetDraft;
  try {
    draft = patch ? applyPresetPatch(base, patch, version) : structuredClone(base);
  } catch (error) {
    if (!recover) throw error;
    draft = structuredClone(base);
    draft.warnings.push(
      '已保存的设置无法使用，已暂时载入原值。请检查并应用后再生成。' +
        (error instanceof Error ? error.message : ''),
    );
  }
  draft.origin = JSON.stringify([lib.scope, version, lib.bundled.has(item), lib.protectedPack]);
  draft.protected = lib.protectedPack && lib.bundled.has(item);
  return { item, base, draft, version };
}

async function chosen(lib: Library, saveId?: string, selectId?: string, recover = false) {
  const own = await preferences.get([lib.scope, keyFor(saveId)]);
  const pref = own ?? (saveId ? await preferences.get([lib.scope, 'default']) : undefined);
  const patch = selectId && pref?.patch.id !== selectId ? undefined : pref?.patch;
  const id = selectId ?? patch?.id ?? lib.defaultId;
  const missing = patch && !lib.items.some((item) => item.id === id) && !selectId;
  const result = missing ? await open(lib, lib.defaultId) : await open(lib, id, patch, recover);
  if (missing)
    result.draft.warnings.push(
      '原预设已停用，现使用包内默认值。旧修改仍保存在本机，不会套用到新预设。',
    );
  return { ...result, independent: !!own, configured: !!pref };
}

export async function loadPresetEditor(saveId?: string, selectId?: string) {
  const lib = await library();
  const { draft, independent, configured } = await chosen(lib, saveId, selectId, true);
  const names = await profiles.where('scope').equals(lib.scope).primaryKeys();
  lib.ensureCurrent();
  return {
    draft,
    independent,
    configured,
    choices: lib.items.map(({ id, name }) => ({ id, name })),
    profiles: names.map(([, key]) => key),
    defaultId: lib.bundled.size ? lib.defaultId : '',
  };
}

/** 新档与正式生成共用严格读取，只有编辑器可以暂时退回未应用的原值。 */
export async function loadNewGamePreset() {
  const lib = await library();
  const { draft } = await chosen(lib);
  lib.ensureCurrent();
  return { name: draft.name, mode: draft.values.newGameMode ?? 'direct', warnings: draft.warnings };
}

async function edit(input: PresetDraft) {
  const lib = await library();
  const draft = plain(input);
  const { base, item, version, draft: fresh } = await open(lib, draft.id);
  if (draft.origin !== fresh.origin) throw new Error('内容包已变化，请重新加载预设');
  const patch = makePatch(base, draft, version);
  checkFloorValues(patch);
  return {
    scope: lib.scope,
    patch,
    item,
    draft: applyPresetPatch(base, patch, version),
    isProtected: fresh.protected,
    ensureCurrent: lib.ensureCurrent,
  };
}

export async function savePreset(draft: PresetDraft, saveId?: string) {
  const { scope, patch } = await edit(draft);
  await preferences.put({ scope, key: keyFor(saveId), patch });
}

export async function followPresetDefault(saveId: string) {
  if (!saveId) throw new Error('请先选择原卡存档');
  const { scope } = await library();
  await preferences.delete([scope, keyFor(saveId)]);
}

export async function resetPreset(id: string) {
  return (await open(await library(), id)).draft;
}

export async function saveProfile(name: string, draft: PresetDraft) {
  const key = name.trim();
  if (!key) throw new Error('请输入方案名称');
  const { scope, patch } = await edit(draft);
  await profiles.put({ scope, key, patch });
}

export async function loadProfile(name: string) {
  const lib = await library();
  const stored = await profiles.get([lib.scope, name]);
  if (!stored) throw new Error('当前内容包缺少该方案');
  if (!lib.items.some((item) => item.id === stored.patch.id))
    throw new Error('此方案对应的预设已停用，无法套用到其他预设。原方案仍保留在本机。');
  return (await open(lib, stored.patch.id, stored.patch)).draft;
}

export async function deleteProfile(name: string) {
  const { scope } = await library();
  await profiles.delete([scope, name]);
}

export async function importPreset(json: string, name: string) {
  let preset: Record<string, unknown>;
  try {
    preset = row(JSON.parse(json.replace(/^\uFEFF/, '')));
  } catch {
    throw new Error('预设文件不是有效的 JSON');
  }
  const lib = await library();
  const { scope, items } = lib;
  const version = await fingerprint(preset);
  for (const item of items) {
    if ((await fingerprint(item.preset)) === version) return (await open(lib, item.id)).draft;
  }
  const id = 'local-' + version;
  if (items.some((item) => item.id === id)) throw new Error('已有不同预设使用了此标识');
  const adapter = row(preset.extensions).destined_author ? 'prime' : 'st';
  const item: LocalPreset = {
    scope,
    id,
    adapter,
    name: name.replace(/\.json$/i, '').trim() || '导入的预设',
    preset,
  };
  const draft = parsePreset(withDefaults(lib, item));
  // 外部脚本、工具绑定和正则按原样保存，仅由显式的数据适配器解释声明。
  checkFloorValues(draft);
  lib.ensureCurrent();
  await imports.put(item);
  lib.items.push(item);
  return (await open(lib, id)).draft;
}
export async function exportPreset(input: PresetDraft) {
  const { draft, item, isProtected, ensureCurrent } = await edit(input);
  ensureCurrent();
  if (isProtected) throw new Error('受保护的内容包不能导出原始预设');
  return JSON.stringify(exportEditedPreset(item.preset, draft), null, 2);
}

export async function resolveTurnPreset(
  base: import('@engine/turn/prompt/types').CardPrompt,
  saveId: string,
  model: string,
  discussion = false,
) {
  const lib = await library();
  const { draft, item, base: original, version } = await chosen(lib, saveId);
  lib.ensureCurrent();
  const selection = compilePreset(
    base,
    item,
    draft,
    makePatch(original, draft, version),
    model,
    discussion,
  );
  // 即使使用个人导入的预设，原卡世界书和模板也可能来自受保护包。
  if (lib.protectedPack) selection.snapshot.protected = true;
  return selection;
}

export type TurnPreviewContext = {
  generationMode?: import('@engine/turn/presets').TurnGenerationMode;
  action: string;
  pendingDraft: boolean;
  mode: 'next' | 'rebuild';
  expected: Head;
  contentId: string;
  endpointId?: string;
};

/** 只在副本上运行组装，保留当前楼层与真实请求的随机记录。 */
export async function previewPreset(
  input: PresetDraft,
  saveId?: string,
  model = '',
  turn?: TurnPreviewContext,
) {
  const { draft, item, patch, ensureCurrent } = await edit(input);
  ensureCurrent();
  if (isProtectedContentInstalled()) throw new Error('受保护的内容包不开放完整请求预览');
  const { referenceRules: rules } = await import('./turn-rules');
  ensureCurrent();
  if (!rules?.prompt) throw new Error('完整预览需要从原卡入口打开');
  const [{ assemblePrompt }, { FloorStore }, { openReference }] = await Promise.all([
    import('@engine/turn/prompt'),
    import('@engine/turn/floor-store'),
    import('@engine/turn/replay'),
  ]);
  const store = new FloorStore();
  try {
    if (turn && saveId) {
      if (turn.contentId !== rules.contentId && !rules.compatibleIds?.includes(turn.contentId))
        throw new Error('此存档需要匹配的原卡规则');
      if (turn.pendingDraft) throw new Error('请先处理当前草稿，再预览新行动');
      await store.checkedDraft(saveId, { ...turn.expected }, null);
      const { TurnSession } = await import('@engine/turn/session');
      const session = new TurnSession(store, { ...rules, contentId: turn.contentId });
      const client: TurnClient = {
        model,
        provider: 'openai-chat',
        sampling: {},
        transport: async () => {
          throw new Error('预览不能发送模型请求');
        },
      };
      if (turn.endpointId !== undefined) {
        const [{ createTurnClient }, { useSettingsStore }] = await Promise.all([
          import('./turn-client'),
          import('../stores/settings-store'),
        ]);
        const connection = createTurnClient(useSettingsStore().settings.apiPool, turn.endpointId);
        // 只交给预览组装器本地预算与适配函数，避免传入发送能力。
        client.model = connection.model;
        client.provider = connection.provider;
        client.sampling = connection.sampling;
        client.context = connection.context;
        client.transport.budget = connection.transport.budget;
        client.transport.plan = connection.transport.plan;
      }
      client.preset = compilePreset(rules.prompt, item, draft, patch, client.model);
      const action = turn.action.trim();
      const { prompt } = await session.prepare({
        saveId,
        expected: turn.expected,
        input: action || '观察周围的环境。',
        mode: turn.mode,
        client,
        signal: new AbortController().signal,
      });
      const { request, sources } = prompt;
      ensureCurrent();
      const { wire, provider } = request;
      const messages =
        provider === 'gemini' || provider === 'anthropic-messages'
          ? providerMessages(request.messages, provider).messages
          : request.messages;
      return {
        messages,
        estimatedTokens: wire?.estimatedTokens ?? sources.estimatedTokens,
        note: [
          turn.mode === 'rebuild' ? '从上轮回复的父楼重新组装' : '从当前楼层继续',
          action ? '使用行动框内容' : '行动框为空，使用示例行动',
          wire ? client.model + ' · 已应用连接设置' : '未选择连接，使用预设参数',
          request.cache ? '缓存直出' : '直出',
          request.stream === false ? '整段回复' : '流式回复',
          '输出上限 ' +
            (wire?.sampling.maxTokens ?? client.preset.prompt.sampling.maxTokens) +
            ' tokens',
          '裁剪历史 ' + sources.omittedMessages + ' 条',
          '正式生成时会重新随机取值。',
        ].join(' · '),
      };
    }
    const view = saveId ? await store.branch(saveId) : undefined;
    if (saveId && !view) throw new Error('找不到预览所选存档');
    const parent = view?.floor.data ?? openReference(rules).data;
    if (parent.contentId !== rules.contentId && !rules.compatibleIds?.includes(parent.contentId))
      throw new Error('此存档需要匹配的原卡规则');
    const history = view?.history ?? [{ kind: 'opening' as const, data: parent }];
    const { prompt, snapshot } = compilePreset(rules.prompt, item, draft, patch, model);
    const result = await assemblePrompt(
      { ...rules, contentId: parent.contentId, prompt },
      parent,
      history,
      '观察周围的环境。',
      { seed: 1 },
    );
    ensureCurrent();
    return {
      messages: result.messages,
      estimatedTokens: result.trace.estimatedTokens,
      note:
        (view ? '当前存档' : '原卡开场') +
        ' · ' +
        snapshot.model +
        (draft.values.newGameMode === 'direct_cached' ? ' · 新档默认缓存直出' : ' · 新档默认直出') +
        (draft.values.stream === false ? ' · 整段回复' : ' · 流式回复') +
        ' · 使用示例行动和固定随机种子，未应用连接覆盖，未发送请求。',
    };
  } finally {
    store.close();
  }
}
