import { describe, expect, it } from 'vitest';
import {
  initializeDirectSettings,
  initializeCachedDirectSettings,
} from '../../../src/ui/lib/direct-settings';
import {
  buildPresetCatalog,
  builtinDirectPresets,
  resolveEffectivePreset,
  type PresetAgentDefaults,
} from '../../../src/core/prompts/preset-resolution';
import { checkJourneyReadiness } from '../../../src/ui/lib/journey-readiness';
import type { UiSettings } from '../../../src/ui/stores/settings-types';

/** 直出预设的生效 id：与运行时同一个解析器（目录里放着测试用到的全部预设） */
function resolveDirectPresetId(
  settings: Pick<UiSettings, 'directPresetId' | 'directCachedPresetId'>,
  profile: 'direct_main' | 'direct_cached',
  agentDefaults: Record<string, Record<string, unknown>>,
): string {
  const defaults = agentDefaults as PresetAgentDefaults;
  const ids = ['user-direct', 'user-cached', 'author-direct', 'author-cached', 'updated-cached'];
  const catalog = buildPresetCatalog({
    storedRows: ids.map((id) => ({ id, name: id, settings: {}, createdAt: 0, updatedAt: 0 })),
    agentDefaults: defaults,
    builtins: builtinDirectPresets(),
  });
  return resolveEffectivePreset({
    profile: profile === 'direct_cached' ? 'direct_cached' : 'direct',
    selection:
      profile === 'direct_cached' ? settings.directCachedPresetId : settings.directPresetId,
    agentDefaults: defaults,
    catalog,
  }).presetId;
}

describe('direct settings', () => {
  it.each([false, true])(
    'initializes project presets while preserving explicit selections (%s)',
    (selected) => {
      const settings = {
        agents: {},
        apiPool: [
          { id: 'ep', model: 'test', baseUrl: 'http://localhost:1234/v1', apiType: 'chat' },
        ],
        ...(selected ? { directPresetId: 'user-direct', directCachedPresetId: 'user-cached' } : {}),
      } as unknown as UiSettings;
      const defaults = {
        story: { model: 'ep' },
        direct_main: { model: 'ep', presetId: 'author-direct' },
        direct_cached: { model: 'ep', presetId: 'author-cached' },
      };
      initializeCachedDirectSettings(settings, defaults);
      expect(settings.directPresetId).toBe(selected ? 'user-direct' : undefined);
      expect(settings.directCachedPresetId).toBe(selected ? 'user-cached' : undefined);
      expect(resolveDirectPresetId(settings, 'direct_main', defaults)).toBe(
        selected ? 'user-direct' : 'author-direct',
      );
      expect(resolveDirectPresetId(settings, 'direct_cached', defaults)).toBe(
        selected ? 'user-cached' : 'author-cached',
      );
      defaults.direct_cached.presetId = 'updated-cached';
      expect(resolveDirectPresetId(settings, 'direct_cached', defaults)).toBe(
        selected ? 'user-cached' : 'updated-cached',
      );
    },
  );

  it('snapshots the effective story connection and parameters once without copying the story prompt', () => {
    const settings = {
      agents: { story: { model: 'ep', temperature: 0.8, systemPrompt: 'delegate everything' } },
      apiPool: [
        {
          id: 'ep',
          model: 'test',
          baseUrl: 'http://localhost:1234/v1',
          apiType: 'chat',
          defaultParameters: { maxTokens: 4096, topP: 0.7 },
        },
      ],
      activePresetId: 'story-preset',
    } as unknown as UiSettings;
    initializeDirectSettings(settings, {});
    expect(settings.agents.direct_main).toMatchObject({
      model: 'ep',
      temperature: 0.8,
      topP: 0.7,
      maxTokens: 4096,
      historyLayers: 6,
      maxRetries: 0,
    });
    expect(settings.agents.direct_main?.systemPrompt).toBeUndefined();
    expect(settings.directPresetId).toBeUndefined();
    expect(resolveDirectPresetId(settings, 'direct_main', {})).toBe('direct-generation-v1');
    settings.agents.story.temperature = 0.1;
    initializeDirectSettings(settings, {});
    expect(settings.agents.direct_main?.temperature).toBe(0.8);
    expect(settings.activePresetId).toBe('story-preset');
  });
  it('ignores stale non-memory Agent bindings only when creating a direct save', () => {
    const settings = {
      agents: { request_dispatcher: { model: 'deleted' } },
      apiPool: [{ id: 'ep', model: 'test', baseUrl: 'http://localhost:1234/v1', apiType: 'chat' }],
    };
    expect(checkJourneyReadiness(settings, {}, 'off', 'direct')).toEqual([]);
    expect(checkJourneyReadiness(settings, {}, 'off', 'agent')).toContainEqual(
      expect.objectContaining({ blocking: true }),
    );
  });
});

it('keeps the cached profile and preset independent after initialization', () => {
  const settings = {
    agents: { direct_main: { model: 'ep', temperature: 0.6 } },
    directInitialized: true,
    directPresetId: 'custom-direct',
    apiPool: [{ id: 'ep', model: 'test', baseUrl: 'http://localhost:1234/v1', apiType: 'chat' }],
  } as unknown as UiSettings;
  initializeCachedDirectSettings(settings, {});
  expect(settings.agents.direct_cached).toMatchObject({
    model: 'ep',
    temperature: 0.6,
    maxRetries: 0,
  });
  settings.agents.direct_cached.model = 'cached-ep';
  settings.directCachedPresetId = 'cached-preset';
  initializeCachedDirectSettings(settings, {});
  expect(settings.agents.direct_main.model).toBe('ep');
  expect(settings.directPresetId).toBe('custom-direct');
  expect(settings.directCachedPresetId).toBe('cached-preset');
  expect(checkJourneyReadiness(settings, {}, 'off', 'direct_cached')).toContainEqual(
    expect.objectContaining({ blocking: true }),
  );
});

it('never copies protected/default prompts into direct_cached and preserves user maxRetries (P0-2)', () => {
  const settings = {
    agents: {
      direct_main: { model: 'ep', temperature: 0.7 },
      direct_cached: { maxRetries: 2 },
    },
    directInitialized: true,
    apiPool: [{ id: 'ep', model: 'test', baseUrl: 'http://localhost:1234/v1', apiType: 'chat' }],
  } as unknown as UiSettings;
  const defaults = {
    direct_main: {
      model: 'ep',
      systemPrompt: 'PROTECTED_SYSTEM_PROMPT',
      template: 'PROTECTED_TEMPLATE',
      tailPrompt: 'PROTECTED_TAIL',
      temperature: 0.9,
      historyLayers: 8,
    },
  };
  initializeCachedDirectSettings(settings, defaults);
  expect(settings.agents.direct_cached).toMatchObject({
    model: 'ep',
    temperature: 0.7,
    historyLayers: 8,
    maxRetries: 2,
  });
  expect('systemPrompt' in settings.agents.direct_cached).toBe(false);
  expect('template' in settings.agents.direct_cached).toBe(false);
  expect('tailPrompt' in settings.agents.direct_cached).toBe(false);
});
