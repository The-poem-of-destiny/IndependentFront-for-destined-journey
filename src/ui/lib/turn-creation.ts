import { changesBetween } from '@engine/turn/changes';
import { LOCAL_COMBAT_ENABLED } from '@engine/turn/actions/combat';
import { parseAgeHint } from '@engine/character/character-age';
import { createdRole, CUSTOM_START_GREETING, type CreationEntry } from '@engine/turn/creation';
import type { FloorData } from '@engine/turn/floor-store';
import type { ReplayRules } from '@engine/turn/replay';
import { buildStartingStat } from '@engine/turn/starting-stat';
import type { TurnCreationData } from '../stores/create-store';
import { CREATION_PLOT_ENABLED } from './create-options';

/** 把目录选择、玩家资料和已确认的大纲固定在起始楼层。包内模板始终从当前内容源读取。 */
function creationProfile(rules: ReplayRules, data: TurnCreationData) {
  const { character, difficulty, outline } = data;
  const builtIn = new Set(rules.creationEntries?.map((entry) => entry.uid));
  function reference(entry: CreationEntry) {
    const { uid, name, order, keys } = entry;
    return builtIn.has(uid) ? { uid, name, order, keys } : entry;
  }
  const { birthday } = parseAgeHint(character.customFields, true);
  const profile = {
    玩家角色: {
      姓名: character.name,
      身份: character.identity,
      性别: character.gender,
      初始年龄: character.customFields.age,
      ...(birthday && { 生日: birthday }),
    },
    开局难度: difficulty.label,
    经验档位: LOCAL_COMBAT_ENABLED
      ? data.experienceMode === 'easy'
        ? '简单（战斗经验提升，随层级提高逐渐回归普通）'
        : '普通'
      : undefined,
    命定核心: data.core?.name,
  };
  const plot =
    CREATION_PLOT_ENABLED && data.plotSettings.mode !== 'off'
      ? JSON.stringify({
          剧情设置: {
            mode: data.plotSettings.mode,
            [data.plotSettings.mode]: data.plotSettings[data.plotSettings.mode],
          },
          已确认大纲: outline && {
            标题: outline.title,
            摘要: outline.summary,
            正文: outline.content,
            章节: data.outlineChapters.length ? data.outlineChapters : outline.chapters,
            时间范围: outline.timeRange,
            方向: outline.directionAnchors,
          },
        })
      : undefined;
  return createdRole.parse({
    name: character.name,
    ...(data.playerPortraitKey !== undefined && { playerPortraitKey: data.playerPortraitKey }),
    remainingPoints: data.remainingPoints,
    ...(data.interactiveProgression !== undefined
      ? { interactiveProgression: data.interactiveProgression }
      : {}),
    persona: character.background ?? '',
    profile,
    ...(plot ? { plot } : {}),
    openingPrompt: data.openingPrompt,
    ...(data.core ? { core: reference(data.core) } : {}),
    characters: data.characters.map(reference),
    disabledCharacters: data.disabledCharacters.map(reference),
    ...(data.dlcEntryUids !== undefined && { dlcEntryUids: data.dlcEntryUids }),
    extraEntries: data.extraEntries,
  });
}

/** 建档不结算固定开场。前态与当前值相同，避免把初始经验、装备当成一次升级或获得。 */
export function createStartingFloor(
  rules: ReplayRules,
  data: TurnCreationData,
  endpointId?: string,
): FloorData {
  const { character, generationMode, destinyPoints } = data;
  const initial = buildStartingStat(rules, character, destinyPoints, data);
  const after = rules.apply(structuredClone(initial), structuredClone(initial), {}, 0);
  const stat = { ...after.stat };
  delete stat.$internal;
  const automation = changesBetween(initial, stat);
  return {
    stat,
    creation: creationProfile(rules, data),
    runtime: {
      ...after.runtime,
      ...(rules.protectedContent ? { protectedContent: true } : {}),
      ...(endpointId ? { endpointId } : {}),
      generationMode,
      kind: 'opening',
      choices: [],
      automation,
      changes: automation,
      warnings: after.warnings,
    },
    input: '',
    raw: CUSTOM_START_GREETING,
    text: [
      character.name,
      'Lv.' + character.level,
      character.race,
      ...character.identity,
      character.location,
      data.core?.name,
      '剩余转生点 ' + data.remainingPoints,
    ]
      .filter(Boolean)
      .join(' · '),
    operations: [],
    contentId: rules.contentId,
  };
}
