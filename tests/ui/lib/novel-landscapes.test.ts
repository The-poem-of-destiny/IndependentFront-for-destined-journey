import { afterEach, describe, expect, it, vi } from 'vitest';
import { installRuntimePack, setRuntimePackBooks } from '@engine/content/pack-runtime';
import {
  landscapeForScene,
  landscapeRevision,
  loadLocalLandscapes,
  sceneryForTag,
} from '@ui/lib/novel-landscapes';
import { sceneForBackground } from '@ui/lib/novel-scenery';
import { makePrivatePack } from '../../helpers/pack-auth-fixture';
import { background, installScenes, pixel } from '../../helpers/novel-backgrounds';

afterEach(() => {
  installRuntimePack(undefined, false);
  vi.unstubAllGlobals();
});

describe('视觉小说内容包背景库', () => {
  it('新标签精确选图，旧标记仍能推断，未知标签和网址不能自行指定资源', () => {
    installScenes([
      background('inn-room', '海边旅舍', 42),
      background('oasis', '沙海绿洲', 83, true),
    ]);
    expect(landscapeForScene('oasis')).toEqual({
      daylight: true,
      portraitX: 83,
      url: 'data:image/webp;base64,' + pixel,
    });
    expect(sceneForBackground({ tag: '沙海绿洲', type: '公会' }, '河堤')).toEqual({
      scenery: 'oasis',
      location: '沙海绿洲',
    });
    const room = '河港区-海锚旅馆二楼东侧单间';
    expect(sceneForBackground({ tag: '海边旅舍' }, room)).toEqual({
      scenery: 'inn-room',
      location: room,
    });
    expect(sceneForBackground({ type: '旅馆客房' }, '')?.scenery).toBe('inn-room');
    for (const name of [
      '绿洲',
      'oasis',
      '旅馆客房',
      'https://example.invalid/x.webp',
      'neutral',
      '__proto__',
    ]) {
      expect(sceneForBackground({ tag: name }, '')).toBeUndefined();
      if (name !== 'oasis') expect(landscapeForScene(name)).toBeUndefined();
    }
  });

  it('改其他章节不重新解码，换成旧包或锁定不沿用上一包，也不访问开发目录', async () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    installScenes();
    const before = landscapeRevision.value;
    setRuntimePackBooks([]);
    expect(landscapeRevision.value).toBe(before);
    installRuntimePack(makePrivatePack(), false);
    await loadLocalLandscapes();
    expect(sceneryForTag('公会大厅')).toBeUndefined();
    expect(landscapeForScene('guild-hall')).toBeUndefined();
    expect(landscapeForScene('waterside')?.url).toContain('waterside.webp');
    installRuntimePack(undefined, true);
    await loadLocalLandscapes();
    expect(landscapeForScene('waterside')).toBeUndefined();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('开发模式只拉索引，拒绝越界路径，异步到达的目录不会覆盖刚装入的包', async () => {
    const row = { id: 'archive', tag: '小书屋', group: '城区', portraitX: 41, daylight: false };
    let finish!: (r: Response) => void;
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(Response.json([{ ...row, id: '../archive' }]))
      .mockImplementationOnce(
        () =>
          new Promise<Response>((resolve) => {
            finish = resolve;
          }),
      )
      .mockResolvedValueOnce(Response.json([row]));
    vi.stubGlobal('fetch', fetch);
    await loadLocalLandscapes();
    expect(sceneryForTag(row.tag)).toBeUndefined();
    const loading = loadLocalLandscapes();
    installScenes();
    finish(Response.json([row]));
    await loading;
    expect(sceneryForTag(row.tag)).toBeUndefined();
    expect(sceneryForTag('旧水闸')).toBe('canal-sluice');
    installRuntimePack(undefined, false);
    expect(sceneryForTag(row.tag)).toBeUndefined();
    await Promise.all([loadLocalLandscapes(), loadLocalLandscapes()]);
    expect(sceneryForTag(row.tag)).toBe('archive');
    expect(landscapeForScene('archive')?.url).toBe('/data/content/novel-backgrounds/archive.webp');
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(fetch).toHaveBeenCalledWith('/data/content/novel-backgrounds.json', {
      cache: 'no-store',
    });
  });
});
