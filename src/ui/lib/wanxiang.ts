import {
  countryOfTile,
  resolveTileByLocation,
  splitLocationSegments,
  type MapIndex,
} from '@engine/map/map-index';
import type { MapTile } from '@engine/types/types-map';
import type { TurnView } from '@engine/turn/session';
import { discussionText } from '@engine/turn/settle';
import { row } from '@engine/turn/actions/shared';
import type { turnScene } from './turn-overview';

export type WanxiangWeather = 'clear' | 'cloud' | 'rain' | 'storm' | 'fog' | 'snow' | 'unknown';

type Scene = Pick<ReturnType<typeof turnScene>, 'location' | 'time' | 'weather'>;

// 原卡的世界变量通常只有时地。预设把「时间 @ 地点 | 天气」投影在楼层报告中。
// 本地操作不另报天气，只回看到本分支最近的叙事，缺报时不沿用更早的天气。
export function floorWeather(history: TurnView['history'], runtime: Record<string, unknown>) {
  // 旅行会在本地推进地点和日期，抵达地没有新报告时不能搬用出发地的天气。
  if (
    runtime.kind === 'local' &&
    (runtime.localAction === 'travel' ||
      (Array.isArray(runtime.localActions) &&
        runtime.localActions.some((action) => row(action).travel === true)))
  )
    return '';
  for (let i = history.length - 1; i >= 0; i--) {
    const message = history[i];
    if (message.kind === 'local') continue;
    const report = message.presentation?.location;
    const fromReport = report?.match(/[@＠][^<>|｜]*[|｜]\s*([^<>|｜]+)$/)?.[1]?.trim();
    if (fromReport) return fromReport;
    const raw = message.data.raw;
    if (!/<tp\b/i.test(raw)) return '';
    // 复用引擎的可见文本分区，跳过思考、示例、注释和更新块，只读正文前的时地栏。
    const header = discussionText(raw).split(/<gametxt\b/i, 1)[0];
    return header.match(/<tp\b[^>]*>[^<>|｜]*[|｜]\s*([^<>|｜]+)<\/tp\s*>/i)?.[1]?.trim() ?? '';
  }
  return '';
}

// 只从场景栏已经接纳的天气描述取色。复合天气先认末尾的转变，再认强度。
export function wanxiangWeather(description: string): WanxiangWeather {
  const text = description.split(/转为|转|变为/).pop() ?? '';
  if (/雪|冰雹|冰粒/.test(text)) return 'snow';
  if (/雷暴|雷阵?雨|大雨|暴雨|骤雨|倾盆|暴风雨|狂风.*雨/.test(text)) return 'storm';
  if (/雨/.test(text)) return 'rain';
  if (/雾|霾|沙暴|风沙|扬沙/.test(text)) return 'fog';
  if (/多云|阴|乌云|浓云|密云/.test(text)) return 'cloud';
  if (/晴|明朗|无云|阳光|星空|极光|万里无云/.test(text)) return 'clear';
  return 'unknown';
}

// 侧栏、书页用墨、天色、纸色、印章。配色是固定值，地点文本本身永不进入样式。
const palettes = {
  port: ['#174858', '#195469', '#65afba', '#f3f6ef', 'kraken'],
  sea: ['#113266', '#255284', '#389ab1', '#f0f6fa', 'kraken'],
  lake: ['#1b5656', '#165850', '#81bfb5', '#eff5e9', 'fish'],
  forest: ['#214834', '#2d5d41', '#82b57b', '#f4f5e8', 'dragon'],
  marsh: ['#303e45', '#435454', '#7ba6a0', '#eef2ed', 'fish'],
  desert: ['#793b21', '#8c461b', '#eda553', '#fcf0d7', 'sun'],
  ice: ['#202e64', '#324b89', '#83b5ea', '#f4f6fc', 'star'],
  peak: ['#343e57', '#414e77', '#8aaec7', '#f2f3f8', 'griffin'],
  field: ['#5e5228', '#716020', '#dcb76e', '#f9f4df', 'rabbit'],
  hill: ['#5d3940', '#823e4b', '#c79278', '#faefe7', 'dragon'],
  plain: ['#394844', '#47604b', '#9fb47e', '#f6f3e6', 'griffin'],
  atlas: ['#1c4353', '#275462', '#7aa8b6', '#f5f1e7', 'compass'],
} as const;
type Land = keyof typeof palettes;

function landOf(text: string): Land | undefined {
  if (/港口|港湾|港$|海岸|码头|海湾|渡口|渡$/.test(text)) return 'port';
  if (/冰原|冰川|苔原|雪山|冰封|冻土|雪原/.test(text)) return 'ice';
  if (/湖/.test(text)) return 'lake';
  if (/沙漠|荒漠|绿洲|沙海|戈壁/.test(text)) return 'desert';
  if (/森林|雨林|林地|松林|密林|针叶林|林海/.test(text)) return 'forest';
  if (/沼泽|湿地/.test(text)) return 'marsh';
  if (/远洋|近海|海域|群岛|大洋/.test(text)) return 'sea';
  if (/山脉|峡谷|山峰|高原|山岭/.test(text)) return 'peak';
  if (/丘陵/.test(text)) return 'hill';
  if (/草原|农田|牧场|原野/.test(text)) return 'field';
  if (/平原/.test(text)) return 'plain';
}

function landscape(tile: MapTile | undefined, location: string): Land {
  // 地图中有些港城位于平原地块。先识别港城，湖和海则以地图的水域分类为准。
  if (tile) {
    if (landOf(tile.name) === 'port') return 'port';
    return tile.water ?? landOf(tile.terrain) ?? 'plain';
  }
  for (const part of splitLocationSegments(location)) {
    const land = landOf(part);
    if (land) return land;
  }
  return 'atlas';
}

const wetness = {
  clear: 0,
  cloud: 0.24,
  rain: 0.46,
  storm: 0.78,
  fog: 0.32,
  snow: 0.28,
  unknown: 0,
};
const clamp = (n: number) => Math.min(1, Math.max(0, n));
const smooth = (n: number) => clamp(n) ** 2 * (3 - 2 * clamp(n));
const hex = (channel: number) => Math.round(channel).toString(16).padStart(2, '0');

function mix(a: string, b: string, weight: number) {
  return (
    '#' +
    [1, 3, 5]
      .map((i) => {
        const from = parseInt(a.slice(i, i + 2), 16);
        const to = parseInt(b.slice(i, i + 2), 16);
        return hex(from + (to - from) * weight);
      })
      .join('')
  );
}

export function wanxiangScene(scene: Scene, index: MapIndex) {
  const id = resolveTileByLocation(index, scene.location, null);
  const tile = id == null ? undefined : index.tileById.get(id);
  const country = tile && countryOfTile(index, tile.id);
  const color = country && !country.unclaimed ? '#' + country.color.map(hex).join('') : '#c6ab73';
  const land = landscape(tile, scene.location);
  const [base, ink, sky, paper, emblem] = palettes[land];
  const weather = wanxiangWeather(scene.weather);
  const wet = wetness[weather];
  // 时间缺失时用均匀的环境光，不显示表针，也不拿系统时间或上一楼补齐。
  const h = scene.time ? scene.time.hour + scene.time.minute / 60 : null;
  const night = h == null ? 0 : 1 - smooth((h - 4.6) / 2.2) * smooth((20.1 - h) / 2.3);
  const sunset =
    h == null
      ? 0
      : Math.max(
          smooth(1 - Math.abs(h - 17.95) / 2.5),
          0.86 * smooth(1 - Math.abs(h - 6.1) / 2.1),
        ) *
        (1 - wet);
  const dark = night > 0.6;
  const side = mix(
    mix(mix(base, '#222e40', wet * 0.56), '#060e24', night * 0.6),
    '#5a3253',
    sunset * 0.16,
  );
  const tint = weather === 'snow' ? '#d4e8fc' : weather === 'fog' ? '#b9cac9' : '#597386';
  const horizon = mix(mix(mix(sky, '#e98e4d', sunset * 0.97), tint, wet), '#1f3666', night * 0.83);
  const goldBase = land === 'ice' ? '#c6defd' : land === 'forest' ? '#d6d991' : '#f6d099';
  const gold = mix(mix(goldBase, color, 0.27), '#fff9e9', 0.13);
  const page = dark
    ? mix('#10151f', side, 0.27)
    : mix(mix(paper, '#ffe6c5', sunset * 0.4), '#dadfe5', wet * 0.71);
  const { w, h: height } = index.pack.resolution;
  return {
    land,
    weather,
    night,
    sunset,
    emblem,
    tileId: id,
    weatherLabel: scene.weather,
    terrain: land === 'port' ? '海岸' : (tile?.terrain ?? ''),
    center:
      tile && w > 0 && height > 0
        ? { x: tile.centroid[0] / w, y: tile.centroid[1] / height }
        : null,
    paper: dark ? 'dark' : 'light',
    style: {
      '--wx-side': side,
      '--wx-deep': mix(side, '#040c17', 0.54),
      '--wx-lit': mix(side, mix(sky, '#d19659', sunset * 0.78), 0.34 - night * 0.2),
      '--wx-gold': gold,
      '--wx-accent': dark ? mix(gold, '#ffffff', 0.15) : mix(ink, '#2b2c35', 0.21),
      '--wx-page': page,
      '--wx-horizon': horizon,
      '--wx-light': mix(mix('#f6e5b2', '#ffb053', sunset), tint, wet) + hex(145 - night * 108),
      '--wx-azimuth':
        (h == null ? 50 : Math.round(Math.min(0.85, Math.max(0.15, (h - 4) / 17)) * 100)) + '%',
      '--wx-hand': h == null ? undefined : h * 15 + 'deg',
      '--wx-ink': dark ? '#efeee6' : mix('#202128', ink, 0.23),
      '--wx-secondary': dark ? '#c4c8d3' : mix('#3c4041', ink, 0.33),
      '--wx-bubble': dark ? mix(page, base, 0.32) : mix(page, '#ffffff', 0.55),
      '--wx-stars': (night * 0.84 + 0.08) * (1 - wet),
      '--wx-filter':
        'brightness(' +
        (1.09 - night * 0.3 - wet * 0.14) +
        ') saturate(' +
        (1.1 - wet * 0.58) +
        ')',
    },
  };
}
export type WanxiangScene = ReturnType<typeof wanxiangScene>;
