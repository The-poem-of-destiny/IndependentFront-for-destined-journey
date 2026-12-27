import { describe, expect, it } from 'vitest';
import { buildMapIndex } from '@engine/map/map-index';
import { coerceMapPack } from '@engine/map/map-pack';
import { floorTime } from '@engine/turn/floor-context';
import type { TurnView } from '@engine/turn/session';
import { floorWeather, wanxiangScene, wanxiangWeather } from '@ui/lib/wanxiang';

const index = buildMapIndex(
  coerceMapPack({
    resolution: { w: 200, h: 100 },
    tiles: [
      { id: 1, name: '青叶城', terrain: '针叶林', centroid: [70, 40] },
      { id: 2, name: '南港', terrain: '平原', centroid: [110, 60] },
      { id: 3, name: '水湾', terrain: '近海', water: 'lake', centroid: [40, 70] },
      { id: 4, name: '星城', terrain: '荒漠丘陵', centroid: [65, 85] },
    ],
  }),
);

const scene = (location: string, clock: string, weather: string) =>
  wanxiangScene(
    {
      location,
      time: floorTime('测试纪元488年-03月-05日-星期一-' + clock),
      weather,
    },
    index,
  );

describe('「动态」主题的场景取色', () => {
  it('按当前包解析嵌套地点，区分内陆港城、湖泊和荒漠', () => {
    expect(scene('北国-青叶城-旅馆', '09:00', '晴')).toMatchObject({
      center: { x: 0.35, y: 0.4 },
      land: 'forest',
      terrain: '针叶林',
      paper: 'light',
    });
    expect(scene('南港', '09:00', '晴').land).toBe('port');
    expect(scene('水湾', '09:00', '晴').land).toBe('lake');
    expect(scene('星城', '09:00', '晴').land).toBe('desert');
  });

  it('同一地点随日落、分针与天气独立改变，夜间换用深色纸面', () => {
    const noon = scene('南港', '12:00', '晴');
    const dusk = scene('南港', '17:30', '晴');
    expect(dusk.sunset).toBeGreaterThan(noon.sunset);
    expect(dusk.style['--wx-hand']).toBe('262.5deg');
    expect(scene('南港', '17:31', '晴').style['--wx-hand']).not.toBe(dusk.style['--wx-hand']);
    expect(scene('南港', '17:30', '雷暴').style['--wx-side']).not.toBe(dusk.style['--wx-side']);
    expect(scene('南港', '00:00', '晴')).toMatchObject({
      paper: 'dark',
      night: 1,
      style: { '--wx-hand': '0deg' },
    });
    expect(scene('', '', '')).toMatchObject({
      weather: 'unknown',
      land: 'atlas',
      center: null,
      night: 0,
      style: { '--wx-hand': undefined },
    });
  });

  it.each([
    ['暴雪', 'snow'],
    ['雷阵雨', 'storm'],
    ['大雨', 'storm'],
    ['晴转小雨', 'rain'],
    ['薄雾', 'fog'],
    ['阴天', 'cloud'],
    ['晴朗', 'clear'],
    ['不明', 'unknown'],
  ])('%s 对应 %s', (label, expected) => {
    expect(wanxiangWeather(label)).toBe(expected);
  });
});

type Message = TurnView['history'][number];
function story(raw: string, location?: string): Message {
  return {
    id: '1',
    parentId: '0',
    saveId: 'test',
    kind: 'story',
    data: { raw, text: '正文', input: '前行', contentId: 'test' },
    presentation: { location },
  };
}

describe('原卡天气来源', () => {
  it('优先使用该楼预设报告，非旅行的本地操作沿用当前分支的上一段叙事', () => {
    const previous = story('', '清晨 @ 古渡｜ 薄雾');
    const local: Message = { ...story(''), kind: 'local' };
    expect(floorWeather([previous, local], { kind: 'local' })).toBe('薄雾');
    expect(
      floorWeather([previous, local], { kind: 'local', localActions: [{ travel: true }] }),
    ).toBe('');
    expect(floorWeather([previous, story('未报天气')], {})).toBe('');
  });
  it('无报告时只认正文前的真实时地栏，忽略思考、示例、正文和补丁中的同名标签', () => {
    const lead =
      '<think><tp>时间 @ 城内 | 晴</tp></think><example><tp>时间 @ 城内 | 雪</tp></example>';
    const tail =
      '<gametxt><tp>时间 @ 城内 | 雾</tp></gametxt><UpdateVariable><JSONPatch>["<tp>时间 @ 城内 | 雷暴</tp>"]</JSONPatch></UpdateVariable>';
    expect(floorWeather([story(lead + '<tp>时间 @ 城内 | 小雨</tp>' + tail)], {})).toBe('小雨');
    expect(floorWeather([story(lead + tail)], {})).toBe('');
  });
});
