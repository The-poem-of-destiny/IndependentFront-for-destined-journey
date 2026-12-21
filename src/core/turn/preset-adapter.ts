import { row } from './actions/shared';
import { applyNsfwMode, nsfwEnabled } from '../content/nsfw-filter';
import type { TurnPresetItem } from '../types/types-content';
import type { CardPrompt } from './prompt/types';
import type { PresetPatch } from './preset-config';
import {
  list,
  modelEntries,
  presetEntryActive,
  historyFilters,
  resolvedModel,
  type PresetDraft,
  type PresetValues,
  type SettingLine,
  validateDraft,
} from './presets';

export type PresetSelection = {
  prompt: CardPrompt;
  snapshot: {
    patch: PresetPatch;
    name: string;
    model: string;
    enabled: string[];
    explicit: boolean;
    prime?: boolean;
    protected?: boolean;
    connection?: Record<string, unknown>;
  };
};

function slots(v: PresetValues, user: string, character: string) {
  const text = (settings: SettingLine[]) =>
    settings
      .filter((s) => s.enabled && s.text.trim())
      .map(
        (s) =>
          '- ' +
          s.text
            .trim()
            .replace(/\r?\n/g, '\n  ')
            .replace(
              /\{\{\s*(user|char|bot|group|charIfNotGroup)\s*\}\}|<(user|char|bot|group|charIfNotGroup)>/gi,
              (_token, macro: string, tag: string) =>
                (macro || tag).toLowerCase() === 'user' ? user : character,
            ),
      )
      .join('\n');
  const person =
    v.person === 'first' ? '第一人称' : v.person === 'second' ? '第二人称' : '第三人称';
  const length =
    v.lengthMode === 'minimum'
      ? '不少于' + v.min
      : v.lengthMode === 'maximum'
        ? '不多于' + v.max
        : v.min + '—' + v.max;
  return {
    全局设定: text(v.globalSettings),
    全局偏好: text(v.globalSettings),
    用户附加设定: text(v.userSettings),
    对白比例: String(v.dialogueRatio),
    对白轮次: String(v.dialogueTurns),
    正文语言: v.bodyLanguage.trim(),
    字数: String(v.min),
    字数要求: length,
    战斗回合: String(v.rounds),
    人称: v.person,
    人称要求: '必须以' + person + '有限视角创作正文',
    思维链语言: v.thinkingLanguage.trim(),
  };
}

function omittedWords(source: Record<string, unknown>) {
  return list(row(source.extensions).regex_scripts).flatMap((r) => {
    if (
      r.disabled ||
      !r.promptOnly ||
      !Array.isArray(r.placement) ||
      !r.placement.includes(2) ||
      r.replaceString ||
      r.minDepth != null ||
      r.maxDepth != null
    )
      return [];
    return (
      /^\/([\p{Script=Han}]+(?:\|[\p{Script=Han}]+)*)\/g$/u
        .exec(String(r.findRegex))?.[1]
        .split('|') ?? []
    );
  });
}

export function compilePreset(
  base: CardPrompt,
  item: TurnPresetItem,
  d: PresetDraft,
  patch: PresetPatch,
  model: string,
  discussion = false,
): PresetSelection {
  validateDraft(d);
  const prime = d.adapter === 'prime';
  if (discussion && !prime) throw new Error('此预设未声明场外讨论协议');
  const v = d.values;
  const variant = resolvedModel(v.model, model);
  const explicit = nsfwEnabled();
  const models = modelEntries(d, variant);
  if (
    discussion &&
    (!models.some((e) => e.content.includes('<|命定_场外讨论|>')) ||
      !models.some(
        (e) => e.content.includes('场外讨论') && e.content.includes('</narrative_reference>'),
      ))
  )
    throw new Error('当前模型组合没有完整的场外讨论协议');
  const modelIds = new Set(models.map((m) => m.id));
  const enabled = d.entries.filter((e) => presetEntryActive(e, modelIds, explicit));
  const templates = enabled.filter(
    (e) => e.group === 'structure' && e.content.includes('{{getvar::变量1}}'),
  );
  if (prime && !discussion && templates.length !== 1)
    throw new Error('Prime 需要一份包含主接口变量的最终输出模板');
  const adaptAppearance =
    prime &&
    !discussion &&
    enabled.some((e) => e.group === 'char-appearance') &&
    !base.lore.some((e) => /角色外貌档位|destinyAppearanceMode/.test(e.content));
  // 历史过滤与本轮是否要求模型产出新摘要相互独立。只识别已适配的规则，不运行外部正则。
  const filters = historyFilters(item.preset);
  const sampling = {
    temperature: v.temperature,
    topP: v.topP,
    maxTokens: v.maxTokens,
    presencePenalty: v.presencePenalty ?? Number(item.preset.presence_penalty ?? 0),
    frequencyPenalty: v.frequencyPenalty ?? Number(item.preset.frequency_penalty ?? 0),
  };
  if (!Object.values(sampling).every(Number.isFinite)) throw new Error('预设采样值无效');
  const context = Number(item.preset.openai_max_context ?? base.context);
  if (!Number.isSafeInteger(context) || context <= 0) throw new Error('预设的上下文长度无效');
  const prompt: CardPrompt = {
    ...base,
    dataOnly: true,
    plainAppearance: !explicit && !adaptAppearance,
    preset: d.name,
    context,
    sampling,
    stream: v.stream !== false,
    cachePolicy: v.cachePolicy ?? 'prefix',
    blocks: enabled.map(({ id, role, marker, content, depth }) => ({
      id,
      role,
      marker,
      depth,
      content: applyNsfwMode(content, explicit).replace(/\r\n?/g, '\n'),
    })),
    prime: prime
      ? {
          slots: slots(v, base.user, base.character),
          outputTemplateId: templates[0]?.id,
          bodyPool: v.bodyPool,
          ...(adaptAppearance ? { appearance: { explicit } } : {}),
          discussion,
          summary: filters.compressOlder
            ? (v.compressOlder ?? !filters.compressOlder.disabled)
            : enabled.some((e) => e.content.includes('id="RECORDER_SUMMARY"')),
          ...(filters.skipRecentSummary
            ? { skipRecentSummary: v.skipRecentSummary ?? !filters.skipRecentSummary.disabled }
            : {}),
          retell: filters.latestInputOnly
            ? (v.latestInputOnly ?? !filters.latestInputOnly.disabled)
            : enabled.some(
                (e) => e.group === 'retelling' && e.content.includes('mode="integrate"'),
              ),
          omitWords: omittedWords(item.preset),
          stop: discussion ? [] : ['Participant:'],
        }
      : undefined,
  };
  return {
    prompt,
    snapshot: {
      patch,
      name: d.name,
      model: variant,
      explicit,
      prime,
      enabled: enabled.map((e) => e.id),
      ...(d.protected ? { protected: true } : {}),
    },
  };
}
