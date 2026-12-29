import Dexie from 'dexie';
import { isProtectedContentInstalled } from '@engine/content/pack-runtime';
import { validateCustomPresetImport } from '@engine/content/pack-policy-runtime';
import { hashMediaBytes } from '@engine/assets/media-hash';
import { row } from '@engine/turn/actions/shared';
import { checkFloorValues } from '@engine/turn/floor-backup';
import {
  parsePreset,
  validatePluginDraft,
  type PresetDraft,
  type TurnGenerationMode,
} from '@engine/turn/presets';
import { runPresetPlugin } from '@engine/turn/preset-plugin';
import {
  applyPresetPatch,
  exportEditedPreset,
  makePatch,
  type PresetPatch,
} from '@engine/turn/preset-config';
import { compilePreset, presetVersion } from '@engine/turn/preset-adapter';
import { activeRole, scopedCardPrompt } from '@engine/turn/creation';
import type { Head } from '@engine/turn/floor-store';
import type { TurnClient } from '@engine/turn/session';
import { providerMessages } from '@engine/turn/provider-messages';
import type { TurnPresetItem } from '@engine/types/types-content';
import { loadTurnPresets } from './turn-preset-source';

type Preference = { scope: string; key: string; patch: PresetPatch };
export type CreationPreset = Pick<Preference, 'scope' | 'patch'>;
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
  const { source, scope, protectedPack, ensureCurrent, ensureActive } = context;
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
    ensureActive,
    defaultId: source?.defaultId ?? custom[0]?.id ?? '',
  };
}
type Library = Awaited<ReturnType<typeof library>>;
// 个人预设只能借用当前非保护包中明确匹配的插件，导入文件里的脚本永远不作为模块。
async function withAdapter(lib: Library, item: TurnPresetItem): Promise<TurnPresetItem> {
  if (lib.bundled.has(item)) return item;
  const { id, name, preset } = item;
  if (!lib.protectedPack)
    for (const source of lib.bundled) {
      if (source.plugin && (await runPresetPlugin(source.plugin, 'accepts', { preset })) === true)
        return { id, name, preset, adapter: 'plugin', plugin: source.plugin };
    }
  return { id, name, preset, adapter: 'st' };
}
// 只调整内置预设的初始值。玩家在基础采样或模型开关中显式选择低推理时仍照常发送。
function bundledDefaults(source: PresetDraft): PresetDraft {
  const values = { ...source.values };
  if (values.reasoningEffort === 'low') values.reasoningEffort = 'auto';
  if (values.geminiLowReasoning === true) values.geminiLowReasoning = false;
  return { ...source, values };
}

async function open(lib: Library, id: string, patch?: PresetPatch, mode?: 'recover' | 'replay') {
  const stored = lib.items.find((x) => x.id === id);
  if (!stored) throw new Error('当前内容包没有指定预设，请安装带原卡预设的内容包或重新选择');
  const item = await withAdapter(lib, stored);
  const version = await presetVersion(item);
  lib.ensureCurrent();
  if (mode === 'replay' && patch && patch.version !== version)
    throw new Error('原预设版本不可用，请重新组装');
  const source = await parsePreset(item);
  const isProtected = lib.protectedPack && lib.bundled.has(stored);
  source.protected = isProtected;
  // 偏好相对前端默认值保存。楼层快照始终相对源文件保存和重放，避免默认值变化影响旧楼。
  const base = mode !== 'replay' && lib.bundled.has(stored) ? bundledDefaults(source) : source;
  base.protected = isProtected;
  lib.ensureCurrent();
  let draft: PresetDraft;
  try {
    draft = patch ? applyPresetPatch(base, patch, version) : structuredClone(base);
    await validatePluginDraft(item.plugin, draft);
  } catch (error) {
    if (mode !== 'recover') throw error;
    draft = structuredClone(base);
    draft.warnings.push(
      '已保存的设置无法使用，已暂时载入原值。请检查并应用后再生成。' +
        (error instanceof Error ? error.message : ''),
    );
  }
  lib.ensureCurrent();
  draft.origin = JSON.stringify([lib.scope, version, lib.bundled.has(stored), lib.protectedPack]);
  draft.protected = isProtected;
  return { item, source, base, draft, version };
}

/** 没有该独立开关的旧包和个人预设继续沿用原来的显示设置。 */
function beatEntry(draft: PresetDraft) {
  return draft.entries.find(
    (entry) =>
      entry.id === 'beat' &&
      !entry.locked &&
      !entry.marker &&
      !draft.groups.some((group) => group.id === entry.group && group.kind === 'single'),
  );
}

async function chosen(lib: Library, saveId?: string, selectId?: string, recover = false) {
  const own = await preferences.get([lib.scope, keyFor(saveId)]);
  const pref = own ?? (saveId ? await preferences.get([lib.scope, 'default']) : undefined);
  const patch = selectId && pref?.patch.id !== selectId ? undefined : pref?.patch;
  const id = selectId ?? patch?.id ?? lib.defaultId;
  const missing = patch && !lib.items.some((item) => item.id === id) && !selectId;
  const result = missing
    ? await open(lib, lib.defaultId)
    : await open(lib, id, patch, recover ? 'recover' : undefined);
  if (missing)
    result.draft.warnings.push(
      '原预设已停用，现使用包内默认值。旧修改仍保存在本机，不会套用到新预设。',
    );
  // 建档选择随根楼备份。只在跟随默认时叠加这一项，不冻结其他默认设置。
  const beat = beatEntry(result.draft);
  if (saveId && !own && beat && (!selectId || selectId === (pref?.patch.id ?? lib.defaultId))) {
    const { FloorStore } = await import('@engine/turn/floor-store');
    const floors = new FloorStore();
    try {
      const choice = (await floors.creation(saveId))?.interactiveProgression;
      if (choice !== undefined) beat.enabled = choice;
    } finally {
      floors.close();
    }
    lib.ensureCurrent();
  }
  return { ...result, independent: !!own, configured: !!pref };
}

/** 向导草稿只保留差异。换包或升级后不能把旧选择静默套到另一个版本。 */
async function creationDraft(lib: Library, preset: CreationPreset) {
  if (preset.scope !== lib.scope) throw new Error('预设草稿来自其他内容包');
  const { patch } = plain(preset);
  const result = await open(lib, patch.id, patch);
  if (result.version !== patch.version) throw new Error('预设版本已变化');
  return result;
}

export async function loadPresetEditor(
  saveId?: string,
  selectId?: string,
  creation?: { preset?: CreationPreset; interactiveProgression?: boolean },
) {
  const lib = await library();
  const { draft, independent, configured } = creation?.preset
    ? {
        draft: (await creationDraft(lib, creation.preset)).draft,
        independent: true,
        configured: true,
      }
    : await chosen(lib, saveId, selectId, true);
  const beat = beatEntry(draft);
  if (beat && creation?.interactiveProgression !== undefined)
    beat.enabled = creation.interactiveProgression;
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
export async function loadNewGamePreset(preset?: CreationPreset) {
  const lib = await library();
  const { draft } = preset ? await creationDraft(lib, preset) : await chosen(lib);
  lib.ensureCurrent();
  const beat = beatEntry(draft);
  return {
    name: draft.name,
    mode: draft.values.newGameMode ?? 'direct',
    warnings: draft.warnings,
    ...(beat ? { interactiveProgression: beat.enabled } : {}),
  };
}

async function edit(input: PresetDraft) {
  const lib = await library();
  const draft = plain(input);
  const { base, item, version, draft: fresh } = await open(lib, draft.id);
  if (draft.origin !== fresh.origin) throw new Error('内容包已变化，请重新加载预设');
  const patch = makePatch(base, draft, version);
  checkFloorValues(patch);
  const checked = applyPresetPatch(base, patch, version);
  await validatePluginDraft(item.plugin, checked);
  lib.ensureCurrent();
  return {
    scope: lib.scope,
    patch,
    item,
    draft: checked,
    isProtected: fresh.protected,
    ensureCurrent: lib.ensureCurrent,
  };
}

export async function savePreset(draft: PresetDraft, saveId?: string) {
  const { scope, patch } = await edit(draft);
  await preferences.put({ scope, key: keyFor(saveId), patch });
}

export async function stageCreationPreset(draft: PresetDraft) {
  const { scope, patch, item } = await edit(draft);
  return {
    preset: { scope, patch },
    name: item.name,
    interactiveProgression: beatEntry(draft)?.enabled,
  };
}

/** 偏好与楼层分属两个数据库。先写新档独立设置，建楼失败时只撤销本次新增的记录。 */
export async function startWithCreationPreset(
  saveId: string,
  preset: CreationPreset,
  interactiveProgression: boolean | undefined,
  start: () => Promise<void>,
) {
  const lib = await library();
  const { draft, base, version, item } = await creationDraft(lib, preset);
  const beat = beatEntry(draft);
  if (beat && interactiveProgression !== undefined && beat.enabled !== interactiveProgression) {
    beat.enabled = interactiveProgression;
    await validatePluginDraft(item.plugin, draft);
  }
  const patch = makePatch(base, draft, version);
  checkFloorValues(patch);
  const { scope, ensureCurrent } = lib;
  ensureCurrent();
  const key = keyFor(saveId);
  await preferences.add({ scope, key, patch });
  try {
    ensureCurrent();
    await start();
  } catch (error) {
    await preferences.delete([scope, key]);
    throw error;
  }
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

/** 清理指定内容包 scope 下的预设偏好与方案（默认保留玩家个人导入的 ST 预设）。 */
export async function clearTurnPreferencesByScope(
  scope: string,
  options: { includeImports?: boolean } = {},
): Promise<void> {
  if (!scope) return;
  await db.transaction('rw', preferences, profiles, imports, async () => {
    const personal = new Set(
      options.includeImports
        ? []
        : (await imports.where('scope').equals(scope).toArray()).map((item) => item.id),
    );
    for (const table of [preferences, profiles]) {
      await table
        .where('scope')
        .equals(scope)
        .filter((row) => !personal.has(row.patch.id))
        .delete();
    }
    if (options.includeImports) {
      await imports.where('scope').equals(scope).delete();
    }
  });
}

/** 清理单个原卡存档的独立预设偏好（删除存档时调用）。 */
export async function clearTurnSavePreference(saveId: string, scope?: string): Promise<void> {
  if (!saveId) return;
  const key = keyFor(saveId);
  if (scope) {
    await preferences.delete([scope, key]);
    return;
  }
  const all = await preferences.toArray();
  const targets = all
    .filter((item) => item.key === key)
    .map((item) => [item.scope, item.key] as [string, string]);
  if (targets.length > 0) await preferences.bulkDelete(targets);
}

/** 清空整个 `pod-if-turn-preferences` 偏好库（清除全部数据或一键重置偏好时调用）。 */
export async function clearAllTurnPreferences(
  options: { includeImports?: boolean } = { includeImports: true },
): Promise<void> {
  await db.transaction('rw', preferences, profiles, imports, async () => {
    await preferences.clear();
    await profiles.clear();
    if (options.includeImports !== false) {
      await imports.clear();
    }
  });
}

export async function importPreset(json: string, name: string) {
  let raw: unknown;
  try {
    raw = JSON.parse(json.replace(/^\uFEFF/, ''));
  } catch {
    throw new Error('预设文件不是有效的 JSON');
  }
  const check = validateCustomPresetImport(raw);
  if (!check.ok) throw new Error(check.reason ?? '不允许导入该预设文件');
  const preset = row(raw);
  const lib = await library();
  const { scope, items } = lib;
  const version = await fingerprint(preset);
  for (const item of items) {
    if ((await fingerprint(item.preset)) === version) return (await open(lib, item.id)).draft;
  }
  const id = 'local-' + version;
  if (items.some((item) => item.id === id)) throw new Error('已有不同预设使用了此标识');
  const item: LocalPreset = {
    scope,
    id,
    adapter: 'st',
    name: name.replace(/\.json$/i, '').trim() || '导入的预设',
    preset,
  };
  const selected = await withAdapter(lib, item);
  const draft = await parsePreset(selected);
  await validatePluginDraft(selected.plugin, draft);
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
  const preset = exportEditedPreset(item.preset, draft);
  const output = item.plugin
    ? await runPresetPlugin(item.plugin, 'export', { preset, draft })
    : preset;
  ensureCurrent();
  return JSON.stringify(output, null, 2);
}

// 普通旧楼已保留完整请求。私有模块缺失或发生变更时仅使用原请求，不让新版插件解释旧回复。
export async function resolveArchivedTurnPreset(
  base: import('@engine/turn/prompt/types').CardPrompt,
  model: string,
  saved: PresetPatch,
) {
  const lib = await library();
  if (lib.protectedPack) throw new Error('当前为受保护内容，请重新组装');
  const stored = lib.items.find((item) => item.id === saved.id);
  if (!stored) return;
  const item = await withAdapter(lib, stored);
  const version = await presetVersion(item);
  lib.ensureCurrent();
  if (!item.plugin || version !== saved.version) return;
  const original = await parsePreset(item);
  const draft = applyPresetPatch(original, saved, version);
  await validatePluginDraft(item.plugin, draft);
  const selection = await compilePreset(base, item, draft, saved, model);
  lib.ensureCurrent();
  selection.ensureCurrent = lib.ensureActive;
  return selection;
}

export async function resolveTurnPreset(
  base: import('@engine/turn/prompt/types').CardPrompt,
  saveId: string,
  model: string,
  discussion = false,
  saved?: PresetPatch,
) {
  const lib = await library();
  const { draft, item, source, version } = saved
    ? await open(lib, saved.id, saved, 'replay')
    : await chosen(lib, saveId);
  lib.ensureCurrent();
  const selection = await compilePreset(
    base,
    item,
    draft,
    makePatch(source, draft, version),
    model,
    discussion,
  );
  // 即使使用个人导入的预设，原卡世界书和模板也可能来自受保护包。
  if (lib.protectedPack) {
    selection.snapshot.protected = true;
    if (!source.protected) selection.snapshot.personalPreset = true;
  }
  lib.ensureCurrent();
  selection.ensureCurrent = lib.ensureActive;
  return selection;
}

export type TurnPreviewContext = {
  generationMode?: TurnGenerationMode;
  action: string;
  pendingDraft: boolean;
  mode: 'next' | 'rebuild';
  expected: Head;
  contentId: string;
  endpointId?: string;
};
type PreviewContext = TurnPreviewContext | { creationMode: TurnGenerationMode };

/** 只在副本上运行组装，保留当前楼层与真实请求的随机记录。 */
async function inspectPreset(
  validateOnly: boolean,
  input: PresetDraft,
  saveId?: string,
  model = '',
  context?: PreviewContext,
  endpointId?: string,
) {
  const { draft, item, patch, ensureCurrent } = await edit(input);
  ensureCurrent();
  if (!validateOnly && isProtectedContentInstalled())
    throw new Error('受保护的内容包不开放完整请求预览');
  const { loadReferenceRules } = await import('./turn-rules');
  const rules = await loadReferenceRules();
  ensureCurrent();
  if (!rules?.prompt) throw new Error('完整预览需要从原卡入口打开');
  const [{ assemblePrompt }, { FloorStore }, { openReference }] = await Promise.all([
    import('@engine/turn/prompt'),
    import('@engine/turn/floor-store'),
    import('@engine/turn/replay'),
  ]);
  const store = new FloorStore();
  try {
    const turn = context && 'expected' in context ? context : undefined;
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
      const view = await store.branch(saveId);
      const base = scopedCardPrompt(
        rules.prompt,
        activeRole(view?.history[0]?.data.creation, view?.floor.data.runtime.meta),
      );
      client.preset = await compilePreset(base, item, draft, patch, client.model);
      const { floorSupplements } = await import('./floor-supplements');
      client.supplements = floorSupplements(client.preset.prompt, true);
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
          ? providerMessages(request.messages, provider, request.model).messages
          : request.messages;
      return {
        messages: validateOnly ? [] : messages,
        estimatedTokens: wire?.estimatedTokens ?? sources.estimatedTokens,
        note: [
          turn.mode === 'rebuild' ? '从上轮回复的父楼重新组装' : '从当前楼层继续',
          action ? '使用行动框内容' : '行动框为空，使用示例行动',
          wire ? client.model + ' · 生成参数来自预设' : '未选择连接，使用预设参数',
          request.cache ? '缓存直出' : '直出',
          request.outputTool ? '工具返回 · 单次请求' : '文本返回',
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
    // 仅给临时开场补上向导选择或新档默认值，已有存档始终使用父楼的模式。
    const creationMode = context && 'creationMode' in context ? context.creationMode : undefined;
    if (!view) parent.runtime.generationMode = creationMode ?? draft.values.newGameMode ?? 'direct';
    if (parent.contentId !== rules.contentId && !rules.compatibleIds?.includes(parent.contentId))
      throw new Error('此存档需要匹配的原卡规则');
    const history = view?.history ?? [{ kind: 'opening' as const, data: parent }];
    let client: TurnClient | undefined;
    if (validateOnly) {
      const [{ createTurnClient }, { useSettingsStore }] = await Promise.all([
        import('./turn-client'),
        import('../stores/settings-store'),
      ]);
      const pool = useSettingsStore().settings.apiPool;
      // 创角时没有行动上下文，但本机校验仍须使用向导选择的连接。
      const selected = turn?.endpointId ?? endpointId;
      if (selected || pool?.length) client = createTurnClient(pool, selected);
    }
    const { prompt, snapshot } = await compilePreset(
      scopedCardPrompt(rules.prompt, activeRole(history[0]?.data.creation, parent.runtime.meta)),
      item,
      draft,
      patch,
      client?.model ?? model,
    );
    const input = '观察周围的环境。';
    let supplements;
    if (view) {
      const { floorSupplements } = await import('./floor-supplements');
      supplements = await floorSupplements(prompt, true)(
        view,
        input,
        new AbortController().signal,
        false,
      );
    }
    const result = await assemblePrompt(
      { ...rules, contentId: parent.contentId, prompt },
      parent,
      history,
      input,
      {
        ...supplements,
        seed: 1,
        context: Math.min(prompt.context, client?.context ?? prompt.context),
      },
    );
    const cached = parent.runtime.generationMode === 'direct_cached' && !prompt.discussion;
    // 与正式组装一样，只标记开头连续的纯预设消息。本机规划无需真实存档键。
    const prefix =
      cached && client
        ? result.trace.sources.findIndex((p) => !p.ids.every((id) => id.startsWith('preset.')))
        : 0;
    const wire = await client?.transport.plan?.({
      model: client.model,
      provider: client.provider,
      messages: result.messages,
      ...(cached
        ? {
            cache: {
              policy: prompt.cachePolicy ?? 'prefix',
              key: 'turn-v1-preview',
              prefixMessages: Math.max(0, prefix),
            },
          }
        : {}),
      sampling: { ...prompt.sampling, ...client.sampling },
      outputTool: result.outputTool,
      stream: prompt.stream,
      stop: prompt.stop,
      contextLimit: Math.min(prompt.context, client.context ?? prompt.context),
      legacySource: false,
    });
    if (
      wire &&
      wire.estimatedTokens + (wire.sampling.maxTokens ?? 0) >
        Math.min(prompt.context, client?.context ?? prompt.context)
    )
      throw new Error('适配后的消息超出连接上下文，请检查生成设置');
    ensureCurrent();
    return {
      messages: validateOnly ? [] : result.messages,
      estimatedTokens: wire?.estimatedTokens ?? result.trace.estimatedTokens,
      note:
        (view ? '当前存档' : '原卡开场') +
        ' · ' +
        snapshot.model +
        (result.outputTool ? ' · 工具返回 · 单次请求' : ' · 文本返回') +
        (wire ? ' · 已核对连接协议' : ' · 未验证连接协议') +
        (view || creationMode ? ' · ' : ' · 新档默认') +
        (cached ? '缓存直出' : '直出') +
        (draft.values.stream === false ? ' · 整段回复' : ' · 流式回复') +
        ' · 使用预设参数、示例行动和固定随机种子，未发送请求。',
    };
  } finally {
    store.close();
  }
}

export function previewPreset(
  input: PresetDraft,
  saveId?: string,
  model = '',
  context?: PreviewContext,
) {
  return inspectPreset(false, input, saveId, model, context);
}

/** 仅返回本地规划结果。即使检测保护包也不开放原始请求和插件内容。 */
export async function validatePresetRequest(
  input: PresetDraft,
  saveId?: string,
  model = '',
  context?: PreviewContext,
  endpointId?: string,
) {
  const report = await inspectPreset(true, input, saveId, model, context, endpointId);
  return (
    '本机校验通过，未发送请求。预估输入 ' + report.estimatedTokens + ' tokens · ' + report.note
  );
}
