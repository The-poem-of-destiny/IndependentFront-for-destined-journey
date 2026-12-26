// @vitest-environment jsdom
import { webcrypto } from 'node:crypto';
import { afterEach, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import {
  encryptPrivatePack,
  makeDiscordSession,
  renewPrivatePack,
} from '../../helpers/pack-auth-fixture';
import { useContentStore, setActivePackRecord } from '../../../src/ui/stores/content-store';
import { getDatabase } from '../../../src/core/persistence/database';
import { saveDiscordSession, savePackKeyLease } from '../../../src/ui/lib/discord-auth-client';

vi.mock('../../../src/ui/stores/beautifier-store', () => ({
  useBeautifierStore: () => ({ refreshPresetRules: async () => {} }),
}));
vi.mock('../../../src/ui/stores/settings-store', () => ({
  useSettingsStore: () => ({
    settings: { activePresetId: '' },
    projectAgentDefaults: { version: 1, agents: {} },
    saveNow: () => {},
    loadAgentProjectDefaults: async () => {},
    normalizePresetSelections: async () => {},
  }),
}));

afterEach(() => {
  vi.unstubAllGlobals();
});
async function install() {
  vi.stubGlobal('crypto', webcrypto);
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response('', { status: 404 })),
  );
  setActivePinia(createPinia());
  saveDiscordSession(makeDiscordSession());
  const store = useContentStore();
  await store.hydratePackState();
  const download = encryptPrivatePack();
  expect((await store.installProtectedPack(download)).ok).toBe(true);
  return { store, download };
}
it('有效授权在完整重载后离线恢复，退出再登录不能复用旧密钥', async () => {
  const { store, download } = await install();
  store.$dispose();
  setActivePackRecord(null);
  expect(JSON.stringify(localStorage)).not.toContain(download.keyLease.distributedKeyB64);
  vi.resetModules();
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => {
      throw new TypeError('offline');
    }),
  );
  const page = await import('../../../src/ui/stores/content-store');
  const auth = await import('../../../src/ui/lib/discord-auth-client');
  const next = page.useContentStore(createPinia());
  try {
    await next.hydratePackState();
    expect(next.leaseState).toBe('ACTIVE_UNLOCKED');
    expect(auth.discordKeyLease.value?.distributedKeyB64).toBe('');
    expect(
      vi.mocked(fetch).mock.calls.filter(([url]) => String(url).includes('/renew')),
    ).toHaveLength(0);
    // 原标签页续期后用 storage 事件通知本页。新索引发布时密钥必须已可读。
    const renewal = await renewPrivatePack(download);
    await getDatabase().contentPacks.update('fixture', {
      encryptedEnvelope: renewal.envelope,
      expiresAt: renewal.envelope.expiresAt,
    });
    await savePackKeyLease(renewal.keyLease);
    const key = 'poem_offline_lease_id';
    const id = localStorage.getItem(key);
    expect(id).toBeTruthy();
    window.dispatchEvent(new StorageEvent('storage', { key, newValue: id }));
    await vi.waitFor(() => expect(next.leaseExpiresAt).toBe(renewal.envelope.expiresAt));
    expect(next.leaseState).toBe('ACTIVE_UNLOCKED');
    await savePackKeyLease(null);
    window.dispatchEvent(new StorageEvent('storage', { key, oldValue: id }));
    expect(auth.discordKeyLease.value).toBeNull();
    expect(next.leaseState).not.toBe('ACTIVE_UNLOCKED');
    await auth.savePackKeyLease(renewal.keyLease);
    auth.clearDiscordSession();
    auth.saveDiscordSession(makeDiscordSession());
    await auth.restorePackKeyLease(renewal.envelope);
    expect(auth.discordKeyLease.value).toBeNull();
  } finally {
    next.$dispose();
    page.setActivePackRecord(null);
    auth.clearDiscordSession();
  }
});
