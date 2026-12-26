import {
  getAgentSettings,
  patchAgentSettings,
  resolveAgentLlmParams,
  type AgentDefaultsLayer,
  type AgentSettingsEntry,
} from '../stores/agent-settings';
import { buildApiEndpoints, resolveAgentEndpoint } from './endpoint-resolver';
import type { UiSettings } from '../stores/settings-types';

// 直出预设的选择与回退统一由 @engine/prompts/preset-resolution 解析，这里不再另算。

/** One-time snapshot of the story connection and effective parameters, never its prompt. */
export function initializeDirectSettings(settings: UiSettings, defaults: AgentDefaultsLayer): void {
  if (settings.directInitialized) return;
  const story = getAgentSettings(settings, 'story', defaults);
  const resolved = resolveAgentEndpoint({
    boundPoolId: story.model,
    apiPool: buildApiEndpoints(settings.apiPool),
  });
  if (resolved.status !== 'resolved') return;
  const previous: Partial<AgentSettingsEntry> = settings.agents.direct_main ?? {};
  patchAgentSettings(settings, 'direct_main', {
    model: resolved.endpoint.id,
    ...resolveAgentLlmParams(settings, 'story', defaults, resolved.endpoint.defaultParameters),
    historyLayers: story.historyLayers ?? 6,
    maxRetries: 0,
    ...previous,
  });
  settings.directInitialized = true;
}

/** Settings profile only: execution and lore identity remain direct_main. */
export function initializeCachedDirectSettings(
  settings: UiSettings,
  defaults: AgentDefaultsLayer,
): void {
  initializeDirectSettings(settings, defaults);
  if (settings.directCachedInitialized || !settings.directInitialized) return;
  const current = getAgentSettings(settings, 'direct_main', defaults);
  const resolved = resolveAgentEndpoint({
    boundPoolId: current.model,
    apiPool: buildApiEndpoints(settings.apiPool),
  });
  const previous: Partial<AgentSettingsEntry> = settings.agents.direct_cached ?? {};
  // 只拷贝连接与有效采样/上下文参数，绝不拷贝 systemPrompt / template / tailPrompt
  patchAgentSettings(settings, 'direct_cached', {
    model: resolved.status === 'resolved' ? resolved.endpoint.id : current.model,
    ...resolveAgentLlmParams(
      settings,
      'direct_main',
      defaults,
      resolved.status === 'resolved' ? resolved.endpoint.defaultParameters : undefined,
    ),
    ...(current.historyLayers !== undefined ? { historyLayers: current.historyLayers } : {}),
    ...(current.historySlice !== undefined ? { historySlice: current.historySlice } : {}),
    maxRetries: 0,
    ...previous,
  });
  settings.directCacheProvider ??= 'prefix';
  settings.directCachedInitialized = true;
}

export function isDirectSettingsProfile(id: string): id is 'direct_main' | 'direct_cached' {
  return id === 'direct_main' || id === 'direct_cached';
}
