import { filterNsfwText } from '@engine/content/nsfw-filter';
import { stripStoryBackgrounds } from '@engine/story/story-backgrounds';
import { createDefaultSaveProfile } from '@engine/persistence/database';
import { row, visible } from '@engine/turn/actions/shared';
import { floorBattle } from '@engine/turn/combat/checkpoint';
import { floorPlot } from '@engine/turn/floor-context';
import type { CharacterState, ChatMessage } from '@engine/types/types';
import {
  PLUGIN_MESSAGES_VIEW_LIMIT,
  type PluginProjectionInput,
} from '@engine/plugins/plugin-projection';
import type { FloorUI } from './floor-ui';
import { turnScene } from './turn-overview';

export function floorStoryCount(floor: FloorUI) {
  return floor.view?.history.filter((entry) => entry.kind === 'story').length ?? 0;
}

/** 只组装已公开的游戏视图；楼层请求、模板、调试信息、原始答复和角色目录不交给桥。 */
export function floorPluginProjection(
  floor: FloorUI,
  characters: CharacterState[],
  generating?: boolean,
): PluginProjectionInput {
  const active = floor.active;
  if (!active) throw new Error('没有正在游玩的存档');
  const scene = turnScene(active.data, filterNsfwText);
  const profile = createDefaultSaveProfile(floor.saveId);
  const { meta, stat } = floor;
  if (scene.time) profile.gameTime = scene.time;
  profile.quests = scene.quests;
  profile.news = scene.news.map((article) => ({ ...article, publishedAt: 0 }));
  profile.fp = typeof stat.命运点数 === 'number' ? stat.命运点数 : 0;
  profile.affections = Object.fromEntries(
    visible(stat.关系列表).flatMap(({ name, item }) =>
      typeof item.好感度 === 'number' ? [[name, item.好感度]] : [],
    ),
  );
  profile.variables = row(meta.pluginVariables);
  profile.worldFlags = { mapFacts: meta.mapFacts };
  const messages: ChatMessage[] = [];
  const stories = floor.view?.history.filter((entry) => entry.kind === 'story') ?? [];
  let turn = Math.max(0, stories.length - PLUGIN_MESSAGES_VIEW_LIMIT);
  const rewrites = row(floor.notes.rewrites);
  for (const entry of stories.slice(-PLUGIN_MESSAGES_VIEW_LIMIT)) {
    turn += 1;
    const timestamp = entry.presentation?.createdAt ?? 0;
    if (entry.data.input && entry.data.input !== floor.creation?.openingPrompt)
      messages.push({
        id: entry.id + '-in',
        role: 'user',
        content: filterNsfwText(entry.data.input),
        timestamp,
        turn,
      });
    const rewrite = rewrites[entry.id];
    const text = typeof rewrite === 'string' ? rewrite : entry.data.text;
    messages.push({
      id: entry.id,
      role: 'assistant',
      content: filterNsfwText(stripStoryBackgrounds(text)),
      timestamp,
      turn,
    });
  }
  return {
    characters: characters.map(({ definition: _definition, ...character }) => character),
    profile,
    messages,
    weather: scene.weather,
    plotEvents: floorPlot(meta, floor.saveId, floor.creation, stat).events,
    run: {
      generating: generating ?? floor.blocked,
      inCombat: !!floorBattle(active.data),
      turn,
      mode: active.data.runtime.generationMode === 'direct_cached' ? 'direct_cached' : 'direct',
    },
  };
}
