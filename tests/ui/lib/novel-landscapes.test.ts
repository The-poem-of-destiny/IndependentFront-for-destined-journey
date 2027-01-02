import { afterEach, describe, expect, it, vi } from 'vitest';
import { installRuntimePack, setRuntimePackBooks } from '@engine/content/pack-runtime';
import {
  landscapeForScene,
  landscapeRevision,
  loadLocalLandscapes,
  sceneryForTag,
} from '@ui/lib/novel-landscapes';
import { sceneForBackground, sceneryForLocation, sceneryOnDeparture } from '@ui/lib/novel-scenery';
import { makePrivatePack } from '../../helpers/pack-auth-fixture';
import { background, installScenes, pixel } from '../../helpers/novel-backgrounds';

afterEach(() => {
  installRuntimePack(undefined, false);
  vi.unstubAllGlobals();
});

describe('视觉小说内容包背景库', () => {
  it('编号在当前包精确转成中文标签，不看数组下标，也不把普通数字地点当成编号', () => {
    const harbor = { ...background('port', '海湾'), code: '007', locationPaths: ['北城-海港'] };
    const inn = { ...background('inn-room', '客房'), code: '102' };
    const room = '南城-海锚旅馆-客房';
    const byCode = (tag: string) => sceneForBackground({ tag }, room);
    for (const rows of [
      [inn, harbor],
      [harbor, inn],
    ]) {
      installScenes(rows);
      expect(byCode('007')).toEqual({ scenery: 'port', location: '海湾' });
      expect(byCode('007')).toEqual(byCode('海湾'));
      expect(byCode('102')).toEqual({ scenery: 'inn-room', location: room });
      expect(byCode('102')).toEqual(byCode('客房'));
      expect(sceneryForLocation('007')).toBe('neutral');
      expect(sceneryOnDeparture('007')).toBeUndefined();
      expect(sceneryOnDeparture(byCode('007')!.location)).toBe('port');
      for (const tag of ['001', '000', '７', '7', '07', '007 海湾', '103'])
        expect(byCode(tag)).toBeUndefined();
    }
    installScenes([{ ...background('new-port', '新港'), code: '007' }]);
    expect(byCode('007')).toEqual({ scenery: 'new-port', location: '新港' });
    installRuntimePack(undefined, true);
    expect(byCode('007')).toBeUndefined();
    installScenes([background('old-port', '海湾')]);
    expect(byCode('007')).toBeUndefined();
    expect(byCode('海湾')?.scenery).toBe('old-port');
  });

  it('位置只能从完整路径逐级去尾，不单独拿中间区名、末段或其他城市的同名街挑图', () => {
    const city = { ...background('capital', '帝都全景'), locationPaths: ['艾瑟嘉德'] };
    const district = { ...background('central', '城中广场'), locationPaths: ['艾瑟嘉德-中城区'] };
    const street = {
      ...background('feather', '羽饰长街'),
      locationPaths: ['艾瑟嘉德-中城区-飞羽街'],
    };
    const others = [
      {
        ...background('other', '中城区'),
        locationPaths: ['中城区', '中城区-飞羽街', '北城-中城区'],
      },
      { ...background('lane', '飞羽街'), locationPaths: ['飞羽街', '艾瑟嘉德-飞羽街'] },
    ];
    const here = '艾瑟嘉德-中城区-飞羽街';
    installScenes([city, ...others, district, street]);
    expect(sceneryForLocation(here)).toBe('feather');
    expect(sceneryForLocation(' 艾瑟嘉德 ＞ 中城区 ／ 飞羽街 — 帽店门口')).toBe('feather');
    expect(sceneryForLocation('艾瑟嘉德-中城区-飞羽街东')).toBe('central');
    expect(sceneryForLocation('艾瑟嘉德-中城区外-飞羽街')).toBe('capital');
    expect(sceneryForLocation('北城-中城区-飞羽街')).toBe('other');
    expect(sceneryForLocation('南城-中城区-飞羽街')).toBe('neutral');
    expect(sceneryForLocation('南城-艾瑟嘉德-中城区-飞羽街')).toBe('neutral');
    expect(sceneryForLocation('艾瑟嘉德-中城区-https://example.invalid/图')).toBe('neutral');
    expect(sceneryOnDeparture(here)).toBe('central');
    expect(sceneForBackground({ tag: '羽饰长街' }, '北城-中城区')?.scenery).toBe('feather');
    expect(sceneForBackground({ tag: here }, here)).toBeUndefined();
    installScenes([district, city, ...others]);
    expect(sceneryForLocation(here)).toBe('central');
    expect(sceneForBackground({ location: here }, '')).toEqual({
      location: here,
      scenery: 'central',
    });
    installScenes([...others, city]);
    expect(sceneryForLocation(here)).toBe('capital');
    installScenes(others);
    expect(sceneryForLocation(here)).toBe('neutral');
    installRuntimePack(undefined, true);
    expect(sceneryForLocation('北城-中城区-飞羽街')).toBe('neutral');
  });

  it('地点的专图优先，客房等已有具体布景不被上级城市盖掉，包内没有具体图时再回退', () => {
    const city = { ...background('city', '城门夜景'), locationPaths: ['南城', '河谷省-南城'] };
    const inn = { ...background('blue', '蓝灯旅馆'), locationPaths: ['南城-蓝灯旅馆'] };
    const name = '南城-蓝灯旅馆-客房';
    installScenes([
      city,
      inn,
      background('inn-keys', '旅馆大堂'),
      background('inn-room', '旅馆客房'),
    ]);
    expect(sceneryForLocation('南城-蓝灯旅馆')).toBe('blue');
    expect(sceneryForLocation(name)).toBe('inn-room');
    expect(sceneryForLocation('河谷省-南城-灰石公寓-一楼大堂')).toBe('inn-keys');
    expect(sceneryForLocation('河谷省-南城-青石客舍-柜台')).toBe('inn-keys');
    expect(sceneryForLocation('河谷省-南城-无名巷道')).toBe('city');
    installScenes([city, inn]);
    expect(sceneryForLocation(name)).toBe('blue');
    expect(sceneryForLocation('南城-新旅馆-客房')).toBe('city');
  });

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

  it('同名区和地标不跨城，旧提示中的类别和关键词仍能细化上级图', () => {
    installScenes([
      { ...background('aethergard', '白金桥'), locationPaths: ['艾瑟嘉德'] },
      { ...background('clocktower-west', '学院西门'), locationPaths: ['时钟塔城'] },
      { ...background('silversail', '金狮灯塔'), locationPaths: ['银帆城'] },
      { ...background('valentia-canals', '运河桥街'), locationPaths: ['诺瓦·瓦伦蒂亚城'] },
      { ...background('white-harbor', '白港鲸肋湾'), locationPaths: ['白港'] },
      background('freight-pier', '货运码头'),
      { ...background('plateau', '高原'), locationPaths: ['上古高原', '北方-上古高原'] },
      background('inn-keys', '旅馆大堂'),
      background('inn-room', '旅馆客房'),
      background('ember-taproom', '酒馆'),
    ]);
    expect(sceneryForLocation('艾瑟嘉德-学院区')).toBe('aethergard');
    expect(sceneryForLocation('艾瑟嘉德-学院区-西门回廊')).toBe('aethergard');
    expect(sceneryForLocation('时钟塔城-学院区')).toBe('clocktower-west');
    expect(sceneryForLocation('时钟塔城-学院区-西门回廊')).toBe('clocktower-west');
    expect(sceneForBackground({ location: '白港-鲸肋湾', type: '港口' }, '')?.scenery).toBe(
      'white-harbor',
    );
    expect(sceneryForLocation('艾瑟嘉德-中城区-金狮灯塔')).toBe('aethergard');
    expect(sceneryForLocation('南城-中城区-金狮灯塔')).toBe('neutral');
    expect(sceneryForLocation('南城-诺瓦·瓦伦蒂亚城-中城区')).toBe('neutral');
    expect(sceneryForLocation('南城-学院区-西门回廊')).toBe('neutral');
    expect(sceneryForLocation('银帆城-金狮灯塔')).toBe('silversail');
    expect(sceneryOnDeparture('北方-上古高原')).toBe('plateau');
    expect(sceneForBackground({ location: '时钟塔城-三足乌', type: '酒肆' }, '')?.scenery).toBe(
      'ember-taproom',
    );
    for (const location of ['艾瑟嘉德-中城区-飞羽街', '蓝灯客舍', '灰石公寓']) {
      expect(sceneForBackground({ location, type: '旅馆客房' }, '')).toEqual({
        location,
        scenery: 'inn-room',
      });
    }
    expect(
      sceneForBackground({ location: '艾瑟嘉德-中城区-飞羽街', tags: ['室内', '吧台', '酒架'] }, '')
        ?.scenery,
    ).toBe('ember-taproom');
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
    const row = {
      id: 'archive',
      code: '014',
      tag: '小书屋',
      group: '城区',
      portraitX: 41,
      daylight: false,
    };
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
    expect(sceneForBackground({ tag: '014' }, '')).toEqual({
      location: '小书屋',
      scenery: 'archive',
    });
    expect(landscapeForScene('archive')?.url).toBe('/data/content/novel-backgrounds/archive.webp');
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(fetch).toHaveBeenCalledWith('/data/content/novel-backgrounds.json', {
      cache: 'no-store',
    });
  });
});
