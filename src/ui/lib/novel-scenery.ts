import { splitLocationSegments } from '@engine/map/map-index';
import {
  hasLocationPaths,
  hasScenery,
  regionForTag,
  resolveBackgroundTag,
  sceneryForPath,
  type NovelScenery,
} from './novel-landscapes';

type PlaceRule = readonly [Exclude<NovelScenery, 'neutral'>, RegExp, RegExp?];

// 从最细一段的尾部认地名。只有显式写出限定条件的规则才能看紧邻的上级，
// 例如「白港-港湾区」是开局地标，「白港-旅店-港湾区」不能越过旅店去借白港。
const places: readonly PlaceRule[] = [
  ['clocktower-west', /(?:时钟塔城|时钟塔学院|时计塔|学院区)$/],
  ['clocktower-west', /西门回廊$/, /(?:时钟塔城|学院区?)$/],
  ['aethergard', /(?:艾瑟嘉德|云上白金桥|白金拱桥|帝都|皇宫外城)$/],
  ['valentia-canals', /(?:瓦伦蒂亚城?|运河桥街|瓦城运河)$/],
  ['valentia-canals', /(?:外城区|中城区|内层区)$/, /瓦伦蒂亚城?$/],
  ['tide-throne', /(?:潮汐王座|天穹之冠|天穹冠冕|琉璃回廊|珊瑚龙庭|海龙脊背)$/],
  ['tide-throne', /[上中下]层区(?:[(（](?:天穹之冠|琉璃回廊|珊瑚龙庭)[)）])?$/, /潮汐王座$/],
  ['skycaravan-court', /(?:巡天王庭|巨兽背庭|巡天巨兽|暴风沙漠王庭)$/],
  ['white-harbor', /(?:白港湾?|鲸肋[镇湾]|捕鲸码头)$/],
  ['white-harbor', /(?:北崖台|港湾区)$/, /白港$/],
  ['golden-granary', /(?:金谷城(?:郊|粮仓)?|金穗粮仓)$/],
  ['ironforge-wall', /(?:铁炉堡|铁炉要塞|炉山重墙|山炉城墙)$/],
  ['raven-harbor', /(?:渡鸦港|渡鸦码头|商栈[小后]巷)$/],
  ['windmill-town', /(?:风车镇郊?|风磨坊|磨坊坡)$/],
  ['redleaf-crossroads', /(?:红叶镇外?|枫林十字道|红枫大道)$/],
  ['silvercreek', /(?:银溪镇|月泪河(?:畔|边)?)$/],
  ['mist-village', /(?:迷雾村(?:白塔)?|九层白塔)$/],
  ['stormfort', /(?:风暴堡|怒涛海峡|风暴灯塔)$/],
  ['silversail', /(?:银帆城|金狮灯塔|层叠码头)$/],
  ['pearl-bay', /(?:珍珠湾(?:夜城)?|七贝夜城|七大巨贝|琉璃栈桥)$/],
  ['skymirror-wetlands', /(?:天镜湖(?:湿地)?|连岛栈?桥)$/],
  ['hyacinth-rampart', /(?:风信子城门?|葱茵湖|湖岸折墙)$/],
  ['windcut-isthmus', /(?:风切堡|两海关墙|寒铁闸门|风切地峡)$/],
  ['dragonroar', /(?:龙吼堡垒?|龙骸阶道|试炼阶梯)$/],
  ['frostmirror-yards', /(?:霜镜港|铁木船[厂坞]|霜镜船坞|干船坞)$/],
  ['ambergard-square', /(?:琥珀加德|金穗河(?:麦市)?|金冠高地|琥珀麦市)$/],
  ['ambergard-square', /(?:麦市区|谷物市场)$/, /琥珀加德$/],
  ['forestsong', /(?:林歌城|森灯长街|林谷市集|霜叶之森)$/],
  ['forestsong', /(?:谷心市街|学院林区)$/, /林歌城$/],

  ['endless-forest', /(?:无尽树海|树海外围|树海雨林)$/],
  ['endless-labyrinth', /(?:无尽(?:深渊)?地城|树海地城|位面迷宫|地城入口)$/],
  ['ranger-shelter', /(?:文明哨站|树海哨站|树海营地)$/],
  ['fungal-hollow', /(?:真菌洼地|菌类洼地|孢子谷)$/],
  ['reed-shoal', /(?:臭鱼窝|诺瓦尔河河湾|树海浅滩)$/],
  ['primeval-basin', /(?:恐龙生态瓶|原始丛林|炼金试验场)$/],
  ['dragonbone-hills', /(?:龙骨丘陵|树海龙骨|龙骨倒刺)$/],
  ['thunderwood', /(?:永寂雷林|永寂密林|树海雷林)$/],
  ['silent-sanctuary', /(?:埋骨圣所|树海古战场|地城前线旧址)$/],
  ['wailing-marsh', /(?:悲鸣沼泽|南境沼泽|诅咒泽国)$/],
  ['bone-resonance', /(?:伯恩·?瑞瑟喃斯|骸响之都|亡者之门|魔法塔林)$/],
  ['star-shards', /(?:碎星群岛|无尽海东部|远海岛链)$/],
  ['fallen-star', /(?:落星之?岛|陨石坑)$/],
  ['sky-remnant', /(?:艾琉德雷姆·?尼尔|天穹涡流|浮空古城|联合魔法塔)$/],
  ['frozen-waste', /(?:永冻冰原|极地冰盖|冰原深处)$/],
  ['dragonspine', /(?:龙脊山脉|龙脊群峰|魔晶矿脉)$/],
  ['kemosh', /(?:克摩什(?:大陆)?|安博卡|黑曜晶原)$/],
  ['border-rain', /(?:边陲之国|悲叹之城|悲叹外城)$/],
  ['white-parish', /(?:白教区|白教堂|白巫女圣殿|百合静?池)$/],
  ['cliff-village', /(?:悬崖村|悲叹城外村落|外侧悬崖)$/],
  ['drowned-woods', /(?:迷雾森林|沉没(?:图书馆|书馆)|迷雾沼泽|城中废墟森林)$/],
  ['parish-catacombs', /(?:地下墓穴|白教区地下|古代墓道|石棺室)$/],
  ['twin-citadels', /(?:双生堡垒|锁链城堡|悲叹城中部)$/],
  ['prison-well', /(?:无光地渊|囚井|地牢|监牢)$/],
  ['ash-capital', /(?:都城城区|王国都城|王宫废墟|都城广场|飘灰广场)$/],
  ['sealed-laboratory', /(?:都城禁区|封印实验室|王宫实验室|魔导实验室)$/],
  ['white-flower-core', /(?:污染核心|污秽源头|都城最深处|禁区尽头|白花尽头)$/],
];

const guild = /(?:公会|分驻所)(?:总部|分部)?(?:大厅|大堂|前厅)?(?:内|里)?$/;
const inn =
  /(?:旅店|旅馆|客栈|旅舍|旅社|客店|客舍|公寓)(?:[一二三四五六七八九十\d]+楼)?(?:大堂|大厅|前厅)?$/;
const station = /(?:驿站|车马行)(?:[一二三四五六七八九十\d]+楼)?(?:大堂|大厅|前厅)?$/;
const forestry = /(?:林务哨所|林务站|林场|苗圃)$/;
const sluice = /(?:水闸|闸口|水文闸|石闸)(?:外侧?|边|旁|前|附近)?$/;
const slope = /(?:甘蜜南坡|引水石渠|引水渠|分水渠|山渠)$/;
const river =
  /(?:米耶洛溪(?:[上中下](?:游|段))?|岸堤|堤岸|河堤|防洪堤|护堤|河岸|石堤|石堤道|江岸)$/;
const pier = /(?:码头|栈桥|船埠|港口|河港|码头区|河港区)$/;
const counter = /(?:接待处|接待台|柜台|前台|服务台|登记处)(?:前|旁|边)?$/;
const sharedRoom =
  /^(?:[一二三四五六七八九十\d]+楼)?(?:(?:大厅|大堂|前厅|接待台|柜台|前台|接待处|档案室|资料室|阅览室)(?:前|旁|边)?)?$/;

// 只穿过本楼的公共区域和楼号，绝不跳过客房、相邻建筑或未知地点去借远处的店名。
function building(path: string[]) {
  const site = path
    .find((part) => !sharedRoom.test(part))
    ?.replace(/((?:公会|分驻所)(?:大厅)?)(?:公开)?(?:档案室|资料室|阅览室)$/, '$1');
  return site && (guild.test(site) || inn.test(site) || station.test(site))
    ? site
    : (path[0] ?? '');
}

// 同一地点可能在一段里，也可能写成多级路径。二者共用一套限定规则。
const qualified: readonly PlaceRule[] = [
  [
    'guild-entrance',
    /(?:橡木|木制|厚重的?)?(?:大门|正门|门廊|门前|门口|门外|门边|门旁|门阶)(?:口|前|旁|外侧?|下)?$/,
    guild,
  ],
  ['guild-entrance', /(?:大厅|大堂|前厅)外$/, guild],
  ['high-guild', /公会总厅$/],
  ['dockside-guild', /河港分部$/],
  ['guild-archive', /(?:阅览室|档案室|剪报室|资料库|资料室|资料架旁)$/, guild],
  ['inn-keys', /(?:大厅|前厅|大堂)(?:内|里)?$/, inn],
  ['inn-keys', counter, inn],
  ['inn-room', /(?:房间|房内|客房内|卧室|床边)$/, inn],
  ['winter-cubicle', /(?:东厢)?(?:隔板)?(?:小?单间|隔间)$/, station],
  ['posting-hall', /(?:大厅|前厅|大堂|发车牌|候车厅)(?:旁|前|内|里)?$/, station],
  ['posting-hall', counter, station],
  ['caravan-yard', /(?:门廊|门|院)?外侧?$/, station],
  ['nursery-rows', /(?:西坡(?:苗垄|.{1,12}硬地旁?)?|篱笆豁口|排水土埂|苗床)$/, forestry],
  ['forest-overlook', /(?:北坡|北侧高坡|高坡)(?:土埂|平台|硬地)?$/, forestry],
  ['woodpile-porch', /(?:东侧石墙(?:避风处)?|木屋门前|农具棚|避风处)$/, forestry],
  ['forest-post', /(?:小院|院外|院坪(?:石坎)?|门廊外|东南转角.{1,12}硬地)$/, forestry],
  [
    'hillside-flume',
    /(?:第[一二三四五六七八九十\d]+道)?(?:闸口|水闸)(?:外(?:侧)?(?:干石平?台)?)?$/,
    slope,
  ],
  ['canal-sluice', /(?:木棚旁|干石平?台|石板路|石阶|闸门前)$/, sluice],
  ['river-levee', /(?:鹅卵弯高岸|旧渠背水石湾|石板路|青石道|木棚旁|石阶)$/, river],
  ['freight-pier', /(?:告示牌前|石阶|货场|岸边|水边)$/, pier],
];

const common: readonly PlaceRule[] = [
  ['guild-archive', /(?:公开资料室|公会资料室|剪报室|档案室|资料室)(?:内|里)?$/],
  ['winter-cubicle', /(?:隔板单间|木隔间|冬季客舍)$/],
  ['inn-room', /(?:客房|单间|客栈房间|旅馆房间|旅店房间)(?:内|里|门口)?$/],
  ['bunkroom', /(?:通铺区?|共用铺位|驿站寝室)(?:内|里)?$/],
  ['inn-keys', inn],
  ['posting-hall', /(?:驿站|驿站前厅|发车牌)(?:旁|内|里)?$/],
  ['caravan-yard', /(?:停车坪|车马行|马厩|换乘场)$/],
  ['gate-square', /(?:城门(?:内|口|广场|内广场)|[东南西北]门(?:内侧)?广场)$/],
  ['ember-taproom', /(?:酒馆区?|酒吧|酒场|酒馆大厅|酒馆大堂|酒馆吧台)(?:里|内|前)?$/],
  ['dock-eatery', /(?:饭铺|饭馆|饭堂|食铺|食堂|小餐馆)(?:内|里)?$/],
  ['flatbread-stall', /(?:麦饼铺|街边饼摊|烤饼摊|点心摊|食巷|面包[铺摊店])(?:前|内|旁)?$/],
  [
    'old-goods',
    /(?:旧货街(?:[一二三四五六七八九十\d]+号)?|旧货铺口?|旧货商|二手铺|杂货摊)(?:门口|前|内)?$/,
  ],
  ['forge-front', /(?:铁器行(?:锻炉)?|铁匠铺|铁匠作坊|铁铺|锻造坊)(?:门外|门前|门口|内|里)?$/],
  ['apothecary', /(?:草药店|药铺|药房|药剂店|药材铺|炼金店)(?:里|内)?$/],
  ['sunshaft-ruins', /(?:地下遗迹|地底遗迹|遗址|地下通道|石窟|地下神殿|洞穴|山洞)(?:深处|内)?$/],
  ['chapel', /(?:神殿|教堂|礼拜堂|圣堂|中殿|祈祷室)(?:内|里)?$/],
  ['study-office', /(?:书房|会客室|办公室|会长室|管事房|私人书斋)(?:内|里)?$/],
  ['infirmary', /(?:医馆|治疗所|诊疗室|病房|医疗室|疗养院)(?:内|里)?$/],
  ['tea-parlor', /(?:会客厅|茶室|雅间|包间|起居室)(?:内|里)?$/],
  ['alchemy-lab', /(?:炼金工坊|实验室|研究室|炼金术室|魔导工坊)(?:内|里)?$/],
  ['academy-stacks', /(?:图书馆|藏书阁|藏书室|书库|禁书区|阅览室)(?:内|里)?$/],
  ['lecture-theatre', /(?:教室|讲堂|课堂|阶梯教室)(?:内|里)?$/],
  ['council-chamber', /(?:议事厅|领主大厅|议会厅|商会会堂|会议厅)(?:内|里)?$/],
  ['palace-audience', /(?:王座厅|[觐谒]见厅|皇宫大殿|宫殿正厅|王宫大殿)(?:内|里)?$/],

  ['levee-hut', /(?:工棚|水务署木棚|堤边木棚|临时木棚|交接棚)(?:外|内|旁|前)?$/],
  ['hillside-flume', /(?:甘蜜南坡(?:旧引水)?石渠|引水石渠|引水渠|分水渠|山渠|甘蜜南坡)$/],
  [
    'canal-sluice',
    /(?:水闸|闸口|水文闸|石闸)(?:外侧?|旁|边)?(?:木棚旁|干石平?台|石板路|石阶|闸门前)$/,
  ],
  ['canal-sluice', sluice],
  ['twin-arch', /(?:拱桥|石桥|桥墩|老桥|^桥面)(?:[东西南北]?(?:桥?墩|端|侧)|上|下|边)?$/],
  ['packet-landing', /(?:渡口(?:交接站)?|客运栈桥|候船亭|售票亭|民用船埠)(?:旁|边|前|附近)?$/],
  ['cabin-window', /(?:船舱|客舱|舱房|舱室|舱内)(?:里|内)?$/],
  ['barge-deck', /(?:甲板|舷边|船舱外|平底船|渡船上)(?:上|前端|中部)?$/],
  ['covered-carriage', /(?:车厢(?:内部|内|里)?|篷车内|大篷车|马车内)$/],
  [
    'northern-road',
    /(?:官道|驿路|驿道|车道|郊外道路|石砾大道)(?:[东西南北]段|界碑停靠处|岔路口|上|旁)?$/,
  ],
  [
    'river-levee',
    /(?:堤道|堤岸|岸堤|石堤|河堤|防洪堤|护堤|河岸|江岸)(?:石板[路道]|青石道|石阶)?(?:中?[南北]段|中段|[东西南北]端|边|旁|上|下|一带|附近)?$/,
  ],
  ['river-levee', river],
  [
    'freight-pier',
    /(?:外河码头|码头|栈桥|船埠|港口|河港)(?:区|边|旁|上|前|附近|尽头|[东西南北]侧(?:石阶与货场边沿)?)?$/,
  ],
  [
    'waterside',
    /(?:水岸|港湾|河道|河畔|湖畔|湖岸|海岸|海湾|海滩|海域)(?:区|边|旁|前|外|附近|一带|尽头|[东西南北外内][侧端])?$/,
  ],
  ['waterside', /(?:石板路|石板道|青石道|石阶|水边|岸边)$/, /(?:港湾|湖畔|湖岸|海湾|海岸|海滩)$/],

  ['nursery-rows', /(?:苗垄|苗圃|排水土埂)$/],
  ['forest-post', /(?:林务哨所|林场|哨所院坪|林务站|苗圃小院)$/],
  ['forest-overlook', /(?:林丘北坡|北侧高坡|高坡土埂)$/],
  ['woodpile-porch', /(?:柴垛|避风廊|避风走廊|农具棚)$/],
  ['wild-trail', /(?:森林|树林|密林|林间小径|林中小路|林道|林地)(?:南侧洼道|深处|边缘|里|中)?$/],
  ['healing-garden', /(?:药圃|草药园|药田|温室|苗床)(?:内|里)?$/],
  ['camp-watch', /(?:营地|营火|扎营处|露营地)(?:旁|边|中|内)?$/],
  ['open-grassland', /(?:草原|旷野|草甸|平原|原野)(?:上|深处)?$/],
  ['snow-saddle', /(?:雪山|山口|垭口|雪岭|北地山道)$/],
  ['sand-ridges', /(?:沙漠|沙海|沙丘|砾漠|风蚀岩丘)(?:边缘|深处)?$/],
  ['awning-market', /(?:早市|市集|集市|街市|露天市场|摊位|菜市|鱼市(?:报摊)?|市场)(?:内|上|里)?$/],
  [
    'stone-lane',
    /(?:商业区|旅店区|商业街|石板街|辅街|石巷|街巷|街口|大街|街道|窄街|小巷|窄巷|巷口|石板路)(?:上|中|里)?$/,
  ],
];

function matchPlace(rules: readonly PlaceRule[], place: string, parent: string) {
  for (const [scene, pattern, within] of rules) {
    const match = pattern.exec(place);
    if (!match) continue;
    if (!within) return scene;
    const prefix = place.slice(0, match.index).replace(/[的·\s]+$/, '');
    // 楼号可能跟在建筑名后，也可能单独写在「一楼大厅」这一段。
    const context = /^(?:[一二三四五六七八九十\d]+楼)?$/.test(prefix) ? parent : prefix;
    if (within.test(context)) return scene;
  }
}

function guildHall(place: string, parent: string, path: string[]): NovelScenery | undefined {
  const room =
    /(?:一楼)?(?:(?:大厅|大堂|前厅)(?:内|里)?|(?:接待处|接待台|柜台|前台)(?:前|旁|边)?|[进大]?门内)$/.exec(
      place,
    );
  const site = guild.test(place)
    ? place
    : room && (place.slice(0, room.index).replace(/[的·\s]+$/, '') || parent);
  if (!site || !guild.test(site)) return;
  // 已确定身在公会才看所属城区。河港分驻所比全城通用的公会厅更具体。
  if (/分驻所|河港(?:区)?的?(?:冒险者)?公会/.test(site) || path.includes('河港区'))
    return 'dockside-guild';
  if (/艾瑟嘉德|帝都/.test(site) || path.includes('艾瑟嘉德') || path.includes('帝都'))
    return 'high-guild';
  return 'guild-hall';
}

/** 旁白省去限定词时，只补已有地标下能确认的局部位置。不把上级城市本身当作新场景。 */
export function arrivalInContext(target: string, origin: string) {
  if (!origin || origin === '途中' || origin.endsWith(target)) return target;
  const path = splitLocationSegments(origin);
  const parent = building(path);
  if (/^(?:冒险者)?公会(?:大厅|大堂|前厅|门前|门口|资料室|档案室|阅览室)?$/.test(target)) {
    const district = path.find((part) => /^(?:河港区|艾瑟嘉德|帝都)$/.test(part));
    if (district) return district + '-' + target;
    if (/分驻所/.test(parent)) return target.replace(/^(?:冒险者)?公会/, '分驻所');
  }
  // 如「你走到柜台前」，只能沿用紧邻的公会、旅馆或驿站。
  if (
    !/^(?:柜台|前台|接待|大堂|大厅|前厅|档案室|资料室|阅览室|西门回廊|发车牌|隔间|单间|房间|北坡|西坡|篱笆豁口|木屋门前)/.test(
      target,
    )
  )
    return target;
  if (
    matchPlace(places, target, parent) ||
    matchPlace(qualified, target, parent) ||
    guildHall(target, parent, path)
  )
    return origin + '-' + target;
  return target;
}

function invalidLocation(location: string) {
  return /[:<\\]|\/\/|(?:室内|屋内|馆内|店内)(?:的)?(?:码头|港口|栈桥|河岸)$/.test(location);
}

/** 「途中」不暴露未读楼层的目的地。沿用已知的上级区域，不把刚离开的建筑当成当前位置。 */
export function sceneryOnDeparture(origin: string) {
  if (invalidLocation(origin)) return;
  const parts = splitLocationSegments(origin);
  const current = sceneryForPath(parts);
  if (!current) return regionForTag(origin);
  if (current.exact && !area.test(parts[0] ?? '')) {
    const parent = sceneryForPath(parts.slice(1));
    if (parent) return parent.scenery;
  }
  return current.scenery;
}

function localScene(location: string, allowParent: boolean): NovelScenery {
  const path = splitLocationSegments(location);
  const [place = '', immediate = ''] = path;
  if (!place || invalidLocation(location)) return 'neutral';
  const registered = sceneryForPath(path);
  if (registered?.exact) return registered.scenery;
  const fallback = allowParent && registered ? registered.scenery : 'neutral';
  // 已知所属地区时，末级同名地点不能借用另一城市的专属图，例如「学院区」。
  const landmark = matchPlace(places, place, immediate);
  if (landmark) {
    if (registered) return registered.scenery === landmark ? landmark : fallback;
    if (immediate && hasLocationPaths(landmark)) return 'neutral';
    return hasScenery(landmark) ? landmark : 'neutral';
  }
  const parent = building(path.slice(1));
  const specific =
    matchPlace(qualified, place, parent) ??
    guildHall(place, parent, path) ??
    matchPlace(common, place, immediate);
  // 具体房间优先于城市远景；当前包没有这张图时，仍可按地点路径回退。
  return specific && hasScenery(specific) ? specific : fallback;
}

export function sceneryForLocation(location: string): NovelScenery {
  return localScene(location, true);
}

// 类型和关键词与实际地名共用选景表。这里只补模型常用、在地图里很少单独成名的类别。
const kindAliases: readonly PlaceRule[] = [
  ['inn-room', /^(?:旅馆|旅店|客栈|住宿)?(?:单人间|双人间|套房|客舍|卧房|卧室)$/],
  ['ember-taproom', /^(?:酒肆|酒家|酒馆内景|酒馆内堂|酒吧间)$/],
  ['dock-eatery', /^(?:餐馆|餐厅|小吃店|饭店|食肆)$/],
  ['stone-lane', /^(?:城镇|城内|城市|市区)?(?:街道|街景|街区|巷道|街边)$/],
  ['gate-square', /^(?:城门|城门前|城门楼)$/],
  ['wild-trail', /^(?:林间|林野|林区|森林小径|森林小道|林中道路)$/],
  ['river-levee', /^(?:河边|江边|河沿|河堤步道|沿河步道)$/],
  ['camp-watch', /^(?:营帐|露营|营火旁)$/],
];

// 只对已知的城镇和街区细化，避免误把「无尽地城」「都城禁区」当作大范围行政地名。
const area =
  /(?:时钟塔城|艾瑟嘉德|帝都|瓦伦蒂亚城?|白港|金谷城|铁炉堡|渡鸦港|风车镇|红叶镇|银溪镇|迷雾村|风暴堡|银帆城|珍珠湾|风信子城|风切堡|龙吼堡垒?|霜镜港|琥珀加德|林歌城|商业区|旅店区|河港区|港口区|码头区|学院区|[内中外]城区)$/;

// 公会、旅馆和驿站只有建筑名时，允许同一建筑的房间细化画面。已有具体房间就不再改选。
function canRefine(location: string, detail: NovelScenery) {
  const [place = ''] = splitLocationSegments(location);
  if (/(?:旅店|旅馆|客栈|旅舍|旅社|客店|客舍|公寓)(?:[一二三四五六七八九十\d]+楼)?$/.test(place))
    return ['inn-room', 'bunkroom', 'tea-parlor', 'ember-taproom', 'dock-eatery'].includes(detail);
  if (/(?:驿站|车马行)(?:[一二三四五六七八九十\d]+楼)?$/.test(place))
    return ['winter-cubicle', 'bunkroom', 'caravan-yard', 'posting-hall'].includes(detail);
  if (/(?:公会|分驻所)(?:总部|分部)?$/.test(place))
    return ['guild-entrance', 'guild-archive', 'study-office', 'council-chamber'].includes(detail);
  return area.test(place);
}

function backgroundAt(name: string, origin: string) {
  let location = arrivalInContext(name, origin);
  if (name.length >= 2 && origin.endsWith(name)) location = origin;
  else if (
    /^(?:门前|门口|大门|门廊|门外)$/.test(name) &&
    guild.test(building(splitLocationSegments(origin)))
  )
    location = origin + '-' + name;
  // 先消费旧提示里的房间类型和关键词，最后才退回上级地点。
  return { location, scenery: localScene(location, false) };
}

/** 编号与中文标签只查当前包。旧标记仍可用地点、类型和关键词选图。 */
export function sceneForBackground(
  hint: { tag?: string; location?: string; type?: string; tags?: readonly string[] },
  origin: string,
): { location: string; scenery: NovelScenery } | undefined {
  const invalid = /[<:\\]|\/\//;
  const name = hint.location?.trim();
  if (hint.tag) {
    const match = resolveBackgroundTag(hint.tag);
    if (match) {
      const { tag, scenery } = match;
      // 地点栏优先保留具体店名和城区，避免用通用图名覆盖已有地点。
      const location =
        name && !invalid.test(name)
          ? backgroundAt(name, origin).location
          : sceneryForLocation(origin) === scenery
            ? origin
            : backgroundAt(tag, origin).location;
      return { location, scenery };
    }
  }
  if (name && invalid.test(name)) return;
  const site = name ? backgroundAt(name, origin) : undefined;
  const tags = (hint.tags ?? [])
    .map((word) => word.trim())
    .filter((word) => word && !invalid.test(word));
  // 仅有家具、光线或人物名时不猜地点；两种能互相印证的场所特征可以作为最后线索。
  if (tags.includes('吧台') && tags.some((word) => /^(?:麦酒|麦酒桶|酒桶|酒架)$/.test(word)))
    tags.push('酒馆');
  if (tags.includes('任务板') && tags.some((word) => /^(?:接待台|接待柜台|委托单)$/.test(word)))
    tags.push('公会大厅');

  const indoors =
    /^(?:室内|建筑内部|室内场景|内景)$/.test(hint.type?.trim() ?? '') || tags.includes('室内');
  let best = site;
  for (const word of [hint.type?.trim(), ...tags]) {
    if (!word || invalid.test(word)) continue;
    if (best && best.scenery !== 'neutral' && area.test(word)) continue;
    if (indoors && (river.test(word) || pier.test(word) || /^(?:河边|石桥|河畔|海湾)$/.test(word)))
      continue;
    const label = word.replace(/公会(?:接待大厅|主厅|内厅|接待区)$/, '公会大厅');
    const candidate = backgroundAt(label, best?.location || origin);
    if (candidate.scenery === 'neutral')
      candidate.scenery = matchPlace(kindAliases, word, '') ?? 'neutral';
    if (candidate.scenery === 'neutral' || !hasScenery(candidate.scenery)) continue;
    if (!best || best.scenery === 'neutral' || canRefine(best.location, candidate.scenery))
      best = candidate;
  }
  if (site && best?.scenery === 'neutral') best.scenery = sceneryForLocation(site.location);
  if (!best || best.scenery === 'neutral') return;
  return { location: site?.location || best.location, scenery: best.scenery };
}
