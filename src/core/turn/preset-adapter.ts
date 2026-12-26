import { hashMediaBytes } from '../assets/media-hash';
import { z } from 'zod';
import { applyNsfwMode, nsfwEnabled } from '../content/nsfw-filter';
import type { TurnPresetItem } from '../types/types-content';
import type { CardPrompt } from './prompt/types';
import type { PresetPatch } from './preset-config';
import {
  modelEntries,
  presetEntryActive,
  resolvedModel,
  type PresetDraft,
  validateDraft,
} from './presets';
import { runPresetPlugin } from './preset-plugin';

const settings = z.record(z.string(), z.unknown());
const plan = z.object({
  options: settings,
  reasoningEffort: z.enum(['minimal', 'low', 'medium', 'high']).optional(),
  macros: z.record(z.string(), z.string()).optional(),
  variables: z.record(z.string(), z.string()).optional(),
  stop: z.array(z.string().min(1).max(512)).max(16).optional(),
  requireBody: z.boolean().optional(),
  background: z.boolean().optional(),
});

export async function presetVersion(item: Pick<TurnPresetItem, 'preset' | 'adapter' | 'plugin'>) {
  const bytes = new TextEncoder().encode(JSON.stringify([item.preset, item.adapter, item.plugin]));
  const version = await hashMediaBytes(bytes);
  if (!version) throw new Error('请通过本机或安全连接打开预设助手');
  return version;
}

export type PresetSelection = {
  prompt: CardPrompt;
  ensureCurrent?: () => void | Promise<void>;
  snapshot: {
    patch: PresetPatch;
    name: string;
    model: string;
    enabled: string[];
    explicit: boolean;
    pluginId?: string;
    requireBody?: boolean;
    protected?: boolean;
    personalPreset?: boolean;
    connection?: Record<string, unknown>;
  };
};

/** 宿主决定可用条目及连接。插件只有机会编排内容，不能自行指定模型、地址或凭据。 */
export async function compilePreset(
  base: CardPrompt,
  item: TurnPresetItem,
  d: PresetDraft,
  patch: PresetPatch,
  model: string,
  discussion = false,
): Promise<PresetSelection> {
  validateDraft(d);
  if (item.id !== d.id || item.adapter !== d.adapter || (item.adapter === 'plugin' && !item.plugin))
    throw new Error('预设来源已变化，请重新读取');
  if (discussion && !item.plugin) throw new Error('此预设未声明场外讨论协议');
  const v = d.values;
  const variant = resolvedModel(d, model);
  const explicit = nsfwEnabled();
  const models = modelEntries(d, variant);
  const modelIds = new Set(models.map((m) => m.id));
  const enabled = d.entries.filter((e) => presetEntryActive(e, modelIds, explicit));
  const blocks = enabled.map(({ id, role, marker, content, depth }) => ({
    id,
    role,
    marker,
    depth,
    content: applyNsfwMode(content, explicit).replace(/\r\n?/g, '\n'),
  }));
  const plugin = item.plugin;
  const compiled = plugin
    ? plan.parse(
        await runPresetPlugin(plugin, 'compile', {
          draft: d,
          preset: item.preset,
          explicit,
          discussion,
          variant,
          enabled: enabled.map((e) => e.id),
          user: base.user,
          character: base.character,
          lore: base.lore.map(({ id, content }) => ({
            id,
            content: applyNsfwMode(content, explicit),
          })),
        }),
      )
    : undefined;
  const stop = [...new Set([...(compiled?.stop ?? []), ...v.stop.split(/\r?\n/).filter(Boolean)])];
  if (stop.length > 16) throw new Error('停止序列过多');
  const sampling: CardPrompt['sampling'] = {
    temperature: v.temperature,
    topP: v.topP,
    maxTokens: v.maxTokens,
    presencePenalty: v.presencePenalty ?? 0,
    frequencyPenalty: v.frequencyPenalty ?? 0,
    ...(v.topK ? { topK: v.topK } : {}),
    ...(v.reasoningEffort !== 'auto' ? { reasoningEffort: v.reasoningEffort } : {}),
  };
  const prompt: CardPrompt = {
    ...base,
    dataOnly: true,
    preset: d.name,
    context: v.context,
    sampling: compiled?.reasoningEffort
      ? { ...sampling, reasoningEffort: compiled.reasoningEffort }
      : sampling,
    backgroundSampling: sampling,
    stream: v.stream !== false,
    cachePolicy: v.cachePolicy ?? 'prefix',
    blocks,
    stop,
    discussion,
    plugin: plugin && compiled ? { definition: plugin, ...compiled } : undefined,
  };
  return {
    prompt,
    snapshot: {
      patch,
      name: d.name,
      model: variant,
      explicit,
      ...(plugin ? { pluginId: plugin.id, requireBody: compiled?.requireBody === true } : {}),
      enabled: enabled.map((e) => e.id),
      ...(d.protected ? { protected: true } : {}),
    },
  };
}
