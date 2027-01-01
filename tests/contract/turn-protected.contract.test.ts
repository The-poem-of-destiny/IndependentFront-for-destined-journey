// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { webcrypto } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createPinia, disposePinia, setActivePinia } from 'pinia';
import { expect, it, vi } from 'vitest';
import { getActivePackPayload } from '@engine/content/pack-runtime';
import { getDatabase, exportAllData } from '@engine/persistence/database';
import type { ContentPack } from '@engine/types/types-content';
import { clearDiscordSession, saveDiscordSession } from '@ui/lib/discord-auth-client';
import { loadPresetEditor, resolveTurnPreset } from '@ui/lib/turn-presets';
import { loadReferenceRules } from '@ui/lib/turn-rules';
import { setActivePackRecord, useContentStore } from '@ui/stores/content-store';
import { encryptPrivatePack, makeDiscordSession } from '../helpers/pack-auth-fixture';

vi.mock('@ui/stores/beautifier-store', () => ({
  useBeautifierStore: () => ({ refreshPresetRules: async () => {} }),
}));
vi.mock('@ui/stores/settings-store', () => ({
  useSettingsStore: () => ({
    settings: { activePresetId: '' },
    projectAgentDefaults: { version: 1, agents: {} },
    saveNow: () => {},
    loadAgentProjectDefaults: async () => {},
    normalizePresetSelections: async () => {},
  }),
}));
const file = process.env.POEM_PACK_FILE;
const pack: ContentPack | undefined = file ? JSON.parse(readFileSync(file, 'utf8')) : undefined;

it.skipIf(!pack?.turnPresets?.runtime)(
  '发行包按在线授权协议装入，离线解锁后可读取预设和规则，退出授权立即失效',
  async () => {
    const pinia = createPinia();
    vi.stubGlobal('crypto', webcrypto);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('', { status: 404 })),
    );
    setActivePinia(pinia);
    try {
      clearDiscordSession();
      setActivePackRecord(null);
      saveDiscordSession(makeDiscordSession());
      const store = useContentStore();
      await store.hydratePackState();
      const download = encryptPrivatePack(pack);
      const result = await store.installProtectedPack(download, { confirmConflicts: true });
      expect(result.ok).toBe(true);
      expect(store.leaseState).toBe('ACTIVE_UNLOCKED');
      const backgrounds = pack!.novelBackgrounds;
      expect(getActivePackPayload()?.novelBackgrounds?.length).toBe(backgrounds?.length);
      const stored = await getDatabase().contentPacks.get(pack!.packId);
      expect(stored?.source).toBe('discord');
      expect(stored?.payload).toBeUndefined();
      expect(stored?.encryptedEnvelope?.ciphertextB64.length).toBeGreaterThan(0);
      const exportText = JSON.stringify(await exportAllData());
      if (backgrounds?.length)
        expect(exportText.includes(backgrounds[0].webp.slice(0, 128))).toBe(false);
      const section = pack!.turnPresets!;
      const sample = section.runtime!.module.slice(50, 320);
      const source = section.items.find((i) => i.plugin)?.plugin?.modules[0].slice(0, 200);
      for (const value of [sample, source])
        if (value) expect(exportText.includes(value)).toBe(false);
      store.$dispose();
      setActivePackRecord(null);
      const resumed = useContentStore();
      await resumed.hydratePackState();
      expect(resumed.leaseState).toBe('ACTIVE_UNLOCKED');
      if (backgrounds?.length) {
        const restored = getActivePackPayload()?.novelBackgrounds;
        expect(restored?.map((row) => row.tag)).toEqual(backgrounds.map((row) => row.tag));
        expect(restored?.[0].webp === backgrounds[0].webp).toBe(true);
      }
      const rules = await loadReferenceRules();
      const { draft } = await loadPresetEditor('offline');
      expect(draft.protected).toBe(true);
      const preset = await resolveTurnPreset(rules.prompt!, 'offline', 'gemini-helium');
      expect(preset.snapshot.protected).toBe(true);
      expect(preset.snapshot.patch.id).toBe(section.defaultId);
      if (source) expect(preset.prompt.plugin?.definition.modules[0].startsWith(source)).toBe(true);
      clearDiscordSession();
      expect(getActivePackPayload()).toBeUndefined();
      expect(resumed.leaseState).toBe('LOCKED_NOT_LOGGED_IN');
      await expect(preset.ensureCurrent!()).rejects.toThrow();
      await expect(loadPresetEditor('offline')).rejects.toThrow();
      expect(() => rules.normalize({})).toThrow('锁定');
    } finally {
      clearDiscordSession();
      setActivePackRecord(null);
      disposePinia(pinia);
      vi.unstubAllGlobals();
    }
  },
  30000,
);
