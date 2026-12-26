import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { nextTick } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import type { WorldBook } from '@engine/types/types';
import { installRuntimePack } from '@engine/content/pack-runtime';
import {
  clearAllData,
  initializeDatabase,
  getAssets,
  getDatabase,
} from '@engine/persistence/database';
import { discordSession } from '../../../src/ui/lib/discord-auth-client';
import { remoteAssetSlotKey } from '../../../src/ui/lib/remote-asset-sync';

const settingsBag = {
  remoteAssetsEnabled: true,
  remoteAssetTombstones: [] as string[],
};
vi.mock('../../../src/ui/stores/settings-store', () => ({
  useSettingsStore: () => ({ settings: settingsBag }),
}));

const worldbookBooks: WorldBook[] = [];
vi.mock('../../../src/ui/stores/worldbook-store', () => ({
  useWorldBookStore: () => ({ init: async () => {}, books: worldbookBooks }),
}));

vi.mock('../../../src/ui/stores/workshop-store', () => ({
  useWorkshopStore: () => ({ init: async () => {} }),
}));

let registryRemoteAssets: unknown = [];
vi.mock('../../../src/ui/stores/content-store', () => ({
  ensureContentRegistryLoaded: async () => {},
  getContentRegistry: () => ({ remoteAssets: registryRemoteAssets, characters: [] }),
}));

vi.mock('../../../src/ui/stores/audio-store', () => ({
  useAudioStore: () => ({ refreshTracks: async () => {}, builtinTracks: [] }),
}));

import { useAssetStore } from '../../../src/ui/stores/asset-store';

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);

function mockFetchPng() {
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
    return new Response(PNG.slice().buffer as ArrayBuffer, {
      status: 200,
      headers: { 'content-type': 'image/png' },
    });
  });
}

function makeWorkshopBook(name: string, url: string): WorldBook {
  const now = Date.now();
  const profileLiteral = JSON.stringify({ characterName: name, avatarUrl: url });
  return {
    id: 'workshop:wk-1',
    name: '工坊扩展',
    partition: 'creative_workshop',
    builtIn: false,
    updatedAt: now,
    entries: [
      {
        uid: 'workshop.wk-1:char_1',
        name,
        content: [
          '<%# char-info-ejs-builder:start:v2 %>',
          '<%_',
          '{',
          `  const profile = ${profileLiteral};`,
          '}',
          '_%>',
          '<%# char-info-ejs-builder:end:v2 %>',
        ].join('\n'),
        key: [name],
        keysecondary: [],
        selectiveLogic: 0,
        enabled: true,
        order: 0,
        position: 0,
      },
    ],
  };
}

let fetchSpy: ReturnType<typeof vi.spyOn> | null = null;

beforeEach(async () => {
  try {
    await clearAllData();
  } catch {
    /* first run */
  }
  await initializeDatabase();
  setActivePinia(createPinia());
  installRuntimePack(undefined, false);
  discordSession.value = null;
  settingsBag.remoteAssetsEnabled = true;
  settingsBag.remoteAssetTombstones = [];
  worldbookBooks.length = 0;
  registryRemoteAssets = [];
  fetchSpy = mockFetchPng();
});

afterEach(() => {
  installRuntimePack(undefined, false);
  discordSession.value = null;
  fetchSpy?.mockRestore();
  fetchSpy = null;
});

describe('asset-store 受保护内容包与创意工坊远程素材隔离（W2-P0-3）', () => {
  it('exportZip 排除受保护官方包与工坊远程素材（含本地改名后），仅导出用户自导素材', async () => {
    installRuntimePack(
      {
        packId: 'official-pack',
        packVersion: '1.0.0',
        name: '官方包',
      } as any,
      true,
    );
    registryRemoteAssets = [{ name: '官方角色', type: '头像', url: 'https://cdn.example/off.png' }];
    worldbookBooks.push(makeWorkshopBook('工坊角色', 'https://cdn.example/wk.png'));

    const store = useAssetStore();
    await store.syncRemoteAssets();
    expect(store.assets.map((a) => a.name).sort()).toEqual(['官方角色', '工坊角色']);

    // 尝试改名官方远程素材，不应洗白其受保护来源
    const offRow = store.assets.find((a) => a.name === '官方角色')!;
    const renamed = await store.renameAsset(offRow.id, { name: '改名官方角色' });
    expect(renamed.outcome).toBe('ok');

    // 用户手动导入一张素材
    const userFile = new File([PNG], '自建角色_头像.png', { type: 'image/png' });
    await store.importFiles([userFile]);

    const exported = await store.exportZip();
    expect(exported.assets).toBe(1);
    expect(exported.skippedProtected).toBe(2);
    expect(exported.message).toContain('受保护/工坊素材 2');
  });

  it('锁包时立刻隐藏受保护与工坊素材，且锁包期 syncRemoteAssets 不清零墓碑', async () => {
    installRuntimePack(
      {
        packId: 'official-pack',
        packVersion: '1.0.0',
        name: '官方包',
      } as any,
      true,
    );
    registryRemoteAssets = [{ name: '官方角色', type: '头像', url: 'https://cdn.example/off.png' }];
    worldbookBooks.push(makeWorkshopBook('工坊角色', 'https://cdn.example/wk.png'));

    const store = useAssetStore();
    await store.syncRemoteAssets();
    expect(store.assets).toHaveLength(2);

    // 用户删除官方角色并立下墓碑
    const offRow = store.assets.find((a) => a.name === '官方角色')!;
    await store.deleteAsset(offRow.id);
    const tombstone = remoteAssetSlotKey('官方角色', '头像');
    expect(settingsBag.remoteAssetTombstones).toContain(tombstone);

    // 锁包（受保护安装仍为 true，但内存 payload 置 undefined）
    registryRemoteAssets = [];
    installRuntimePack(undefined, true);
    await nextTick();
    await new Promise((r) => setTimeout(r, 10));

    // 工坊与受保护行在锁包态均被隐藏，且无法通过 assetBlob 读取
    expect(store.assets).toHaveLength(0);

    // 锁包期间再次触发 syncRemoteAssets：绝不能清零已立墓碑，也不能删除库里暂存的受保护/工坊行
    await store.syncRemoteAssets();
    expect(settingsBag.remoteAssetTombstones).toContain(tombstone);
    expect((await getAssets()).some((r) => r.name === '工坊角色')).toBe(true);
  });

  it('卸载使在途下载作废，即使请求没有响应中止信号也不能重新落库', async () => {
    installRuntimePack(
      { packId: 'official-pack', packVersion: '1.0.0', name: '官方包' } as any,
      true,
    );
    registryRemoteAssets = [{ name: '官方角色', type: '头像', url: 'https://cdn.example/off.png' }];
    const store = useAssetStore();
    let resume!: () => void;
    const paused = new Promise<void>((resolve) => {
      resume = resolve;
    });
    fetchSpy!.mockImplementationOnce(async () => {
      await paused;
      return new Response(PNG.slice().buffer, {
        status: 200,
        headers: { 'content-type': 'image/png' },
      });
    });
    const sync = store.syncRemoteAssets();
    await vi.waitFor(() => expect(fetchSpy).toHaveBeenCalled());
    registryRemoteAssets = [];
    installRuntimePack(undefined, false);
    resume();
    expect(await sync).toBeNull();
    expect(await getAssets()).toHaveLength(0);
    expect(store.assets).toHaveLength(0);
  });

  it('自建世界书与官方声明槽位相同、地址不同，保留实际下载的玩家素材', async () => {
    installRuntimePack(
      { packId: 'official-pack', packVersion: '1.0.0', name: '官方包' } as any,
      true,
    );
    const book = makeWorkshopBook('私人角色', 'https://cdn.example/mine.png');
    book.id = 'user-book-1';
    book.partition = 'character';
    book.entries[0].uid = 'user:character/mine';
    worldbookBooks.push(book);
    registryRemoteAssets = [
      { name: '私人角色', type: '头像', url: 'https://cdn.example/other.png' },
      { name: '官方角色', type: '头像', url: 'https://cdn.example/off.png' },
    ];
    const store = useAssetStore();
    await store.syncRemoteAssets();
    expect(await getAssets()).toHaveLength(2);
    installRuntimePack(undefined, true);
    expect(store.assets.map((row) => row.name)).toEqual(['私人角色']);
    installRuntimePack(undefined, false);
    await vi.waitFor(async () => {
      expect((await getAssets()).map((row) => row.name)).toEqual(['私人角色']);
      expect(store.assets.map((row) => row.name)).toEqual(['私人角色']);
    });
  });

  it('补记旧缓存归属时只清理匹配官方声明的远程行', async () => {
    installRuntimePack(
      { packId: 'official-pack', packVersion: '1.0.0', name: '官方包' } as any,
      true,
    );
    registryRemoteAssets = [{ name: '官方角色', type: '头像', url: 'https://cdn.example/off.png' }];
    const store = useAssetStore();
    await store.syncRemoteAssets();
    const [row] = await getAssets();
    Reflect.deleteProperty(row, 'protectedOrigin');
    await getDatabase().assetMeta.put(row);
    await store.syncRemoteAssets();
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect((await getAssets())[0]).toMatchObject({ protectedOrigin: 'protected-pack' });
    installRuntimePack(undefined, false);
    await vi.waitFor(async () => expect(await getAssets()).toHaveLength(0));
  });

  it('退出 Discord 或卸载受保护内容包时彻底清理持久化的受保护/工坊远程素材行', async () => {
    discordSession.value = {
      token: 'dps1.abc.def',
      serverUrl: 'https://pack.example',
      expiresAt: Date.now() + 3600_000,
      verifiedAt: Date.now(),
      user: { id: '12345', username: 'u1', displayName: 'U1', avatarUrl: null },
      access: { eligible: true, code: 'OK', guildId: '1', message: 'ok' },
    };
    installRuntimePack(
      {
        packId: 'official-pack',
        packVersion: '1.0.0',
        name: '官方包',
      } as any,
      true,
    );
    registryRemoteAssets = [{ name: '官方角色', type: '头像', url: 'https://cdn.example/off.png' }];
    worldbookBooks.push(makeWorkshopBook('工坊角色', 'https://cdn.example/wk.png'));

    const store = useAssetStore();
    await store.syncRemoteAssets();
    const userFile = new File([PNG], '玩家自建_头像.png', { type: 'image/png' });
    await store.importFiles([userFile]);
    expect((await getAssets()).map((r) => r.name).sort()).toEqual([
      '官方角色',
      '工坊角色',
      '玩家自建',
    ]);

    // 退出 Discord 会话 → 清理受保护/工坊远程行，保留玩家自建素材
    discordSession.value = null;
    await nextTick();
    await new Promise((r) => setTimeout(r, 30));

    expect((await getAssets()).map((r) => r.name)).toEqual(['玩家自建']);
    expect(store.assets.map((r) => r.name)).toEqual(['玩家自建']);
  });
});
