/**
 * audio-store.persist.test.ts — 曲库写操作真落库（不 mock 数据库）
 *
 * 🔴 根因：Pinia 里的曲目/歌单行只展开一层 `{ ...t }` 就交给 Dexie，嵌套的
 * `tags` / `trackIds` 仍是 Vue Proxy（空数组也算），structured clone 抛
 * `DataCloneError` → 改名 / 改类型 / 歌单改名静默不持久化。
 * `audio-store.test.ts` 整层替身掉了数据库，替身只做 `{ ...t }` 存 Map，
 * 永远看不见这条；本文件用 fake-indexeddb 真库钉住它。
 *
 * @vitest-environment jsdom
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import type { AudioPlaylist, AudioTrack } from '@engine/types/types';
import {
  initializeDatabase,
  clearAllData,
  saveAudioTrack,
  saveAudioPlaylist,
  getAudioTrack,
  getAudioPlaylist,
} from '@engine/persistence/database';

// settings-store: 只给音频需要的表面，避开启动期 fetch / 世界书加载（照抄 audio-store.test.ts）
const mockSettings: Record<string, unknown> = {};
vi.mock('../../../src/ui/stores/settings-store', () => ({
  useSettingsStore: () => ({ settings: mockSettings }),
}));

import { useAudioStore } from '../../../src/ui/stores/audio-store';
import { resetAudioManager } from '../../../src/ui/lib/audio-singleton';

function blobTrack(over: Partial<AudioTrack> = {}): AudioTrack {
  return {
    id: 'tp1',
    name: '晨雾',
    kind: 'music',
    source: 'blob',
    mimeType: 'audio/mpeg',
    size: 10,
    tags: ['清晨', '村庄'],
    createdAt: 1,
    updatedAt: 1,
    ...over,
  };
}

function playlist(over: Partial<AudioPlaylist> = {}): AudioPlaylist {
  return {
    id: 'pl1',
    name: '旅途',
    trackIds: ['tp1'],
    createdAt: 1,
    updatedAt: 1,
    ...over,
  };
}

beforeEach(async () => {
  resetAudioManager();
  setActivePinia(createPinia());
  await initializeDatabase();
  await clearAllData();
  for (const k of Object.keys(mockSettings)) delete mockSettings[k];
  Object.assign(mockSettings, {
    audioMasterVolume: 0.7,
    audioMusicVolume: 0.7,
    audioSfxVolume: 0.7,
    audioRepeat: 'all',
    audioShuffle: false,
    audioLastPlaylistId: '',
  });
  (globalThis as unknown as { fetch: unknown }).fetch = vi.fn(async () => ({
    ok: false,
    json: async () => [],
  }));
});

describe('audio-store 写操作真落库（嵌套 Proxy）', () => {
  it('renameTrack 落库新名字，tags 原样保留', async () => {
    await saveAudioTrack(blobTrack());
    const store = useAudioStore();
    await store.refreshTracks();

    const result = await store.renameTrack('tp1', '暮色');
    expect(result.ok).toBe(true);
    const row = await getAudioTrack('tp1');
    expect(row!.name).toBe('暮色');
    expect(row!.tags).toEqual(['清晨', '村庄']);
  });

  it('renameTrack 对空 tags 也能落库（空数组同样是 Proxy）', async () => {
    await saveAudioTrack(blobTrack({ tags: [] }));
    const store = useAudioStore();
    await store.refreshTracks();

    expect((await store.renameTrack('tp1', '无标签')).ok).toBe(true);
    expect((await getAudioTrack('tp1'))!.name).toBe('无标签');
  });

  it('setTrackKind 落库新类型，tags 原样保留', async () => {
    await saveAudioTrack(blobTrack());
    const store = useAudioStore();
    await store.refreshTracks();

    await store.setTrackKind('tp1', 'sfx');
    const row = await getAudioTrack('tp1');
    expect(row!.kind).toBe('sfx');
    expect(row!.tags).toEqual(['清晨', '村庄']);
  });

  it('renamePlaylist 落库新名字，trackIds 原样保留', async () => {
    await saveAudioTrack(blobTrack());
    await saveAudioPlaylist(playlist());
    const store = useAudioStore();
    await store.refreshTracks();
    await store.refreshPlaylists();

    const result = await store.renamePlaylist('pl1', '归途');
    expect(result.ok).toBe(true);
    const row = await getAudioPlaylist('pl1');
    expect(row!.name).toBe('归途');
    expect(row!.trackIds).toEqual(['tp1']);
  });
});
