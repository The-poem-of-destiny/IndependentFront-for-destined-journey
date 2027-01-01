import { describe, expect, it } from 'vitest';
import type { NovelScenery } from '@ui/lib/novel-landscapes';
import { sceneForBackground, sceneryForLocation } from '@ui/lib/novel-scenery';

// 验证旧存档及漏标时可由玩家所在地推断的布景，包内标签本身可独立扩充。
const examples = {
  'stone-lane': ['商业区的石板街', '公会旁旅店区', '街边麦饼铺外石巷', '旧货商波尔顿铺外巷口'],
  'inn-room': [
    '河港区-海锚旅馆二楼东侧单间',
    '北面铁轮旅馆二楼四号单间',
    '河港区-客房',
    '驿站旁的旅馆单间',
    '客栈-房间',
  ],
  'posting-hall': ['灰柳驿站大堂柜台前', '灰柳驿站大堂发车牌旁', '车马行大厅', '驿站-前厅'],
  'canal-sluice': [
    '旧水闸',
    '城南河堤-水文闸口木棚旁',
    '水文闸口外石板路',
    '第三道闸口外干石台',
    '水闸-石阶',
  ],
  'forest-post': [
    '林务站',
    '三号林务哨所院外',
    '林务哨所门廊外',
    '三号林务哨所院坪石坎',
    '三号林务哨所东南转角六号笼外十二步硬地',
  ],
  'freight-pier': [
    '码头',
    '河港区-三号客货运栈桥告示牌前',
    '城外·码头',
    '港口',
    '南码头五号栈桥',
    '外河码头西侧石阶与货场边沿',
  ],
  'guild-entrance': [
    '冒险者公会大门',
    '公会门口',
    '公会门外',
    '公会大厅外',
    '分驻所门前',
    '公会-大门前',
    '冒险者公会的橡木大门外',
  ],
  'awning-market': ['城镇早市', '时钟塔城-街市', '城南鱼市报摊'],
  'caravan-yard': ['驿站外', '灰柳驿站外停车坪', '北面车马行门廊外侧'],
  'gate-square': ['艾瑟嘉德-南城区-南门内侧广场', '城门内广场'],
  'dockside-guild': [
    '时钟塔城-河港区-冒险者公会分驻所大厅',
    '河港区／冒险者公会',
    '分驻所大厅',
    '河港区-冒险者公会-前台',
  ],
  'high-guild': [
    '艾瑟嘉德-商业区-冒险者公会大厅',
    '帝都公会',
    '艾瑟嘉德公会大厅的接待处',
    '艾瑟嘉德-商业区-公会-大厅-柜台前',
  ],
  'guild-archive': [
    '时钟塔城-商业区-冒险者公会公开资料室',
    '艾瑟嘉德-公会-资料室',
    '河港区-公会分驻所-阅览室',
  ],
  'inn-keys': [
    '公会-旅馆-接待处',
    '公会旁旅馆接待处',
    '北面铁轮旅馆一楼大堂',
    '河港区-旅店',
    '客栈-一楼大厅',
    '旅店-一楼-大厅',
    '驿站-旅店-二楼-前台',
  ],
  'ember-taproom': ['码头旁酒馆', '橡木酒馆'],
  'dock-eatery': ['河港区-船工小饭铺'],
  'flatbread-stall': ['公会南侧石拱食巷', '街边麦饼铺', '街边饼摊'],
  'old-goods': ['旧货街七号', '旧货铺口'],
  'forge-front': ['西门大道铁器行门外', '铁匠铺'],
  apothecary: ['草药店'],
  chapel: ['码头旁的神殿', '神殿礼拜堂'],
  bunkroom: ['霜桦驿站一楼大通铺', '阶前驿站一楼通铺区', '驿站一楼东侧大通铺'],
  'winter-cubicle': [
    '灰柳驿站二楼东厢隔板单间',
    '北线驿站隔间',
    '驿站-单间',
    '驿站-二楼-单间',
    '驿站-前台-单间',
  ],
  'study-office': ['公会-会长室'],
  infirmary: ['治疗所'],
  'levee-hut': ['米耶洛溪下段一号石堤标桩工棚', '水务署临时木棚外'],
  'river-levee': [
    '下段三至四号标桩间岸堤',
    '米耶洛溪上段-旧渠背水石湾',
    '米耶洛溪上段-鹅卵弯高岸',
    '城南河堤-防洪堤石板路中北段',
    '防洪堤石板路南端',
    '时钟塔城-学院区-河岸',
  ],
  'hillside-flume': [
    '甘蜜南坡旧引水石渠第一道闸口',
    '甘蜜南坡旧引水石渠第三道闸口外干石台',
    '甘蜜南坡-第二道闸口',
    '引水石渠',
  ],
  'twin-arch': ['老石拱桥西墩', '双孔老石桥', '桥墩'],
  'packet-landing': ['渡口', '石灰岩渡口交接站', '河港区-客运栈桥'],
  'barge-deck': ['雾江主航道-南行客货混装平底魔导驳船甲板', '码头-甲板', '船舱外'],
  'cabin-window': ['客船舱室', '驳船甲板-船舱内'],
  'covered-carriage': ['北门外官道南段-冬季大篷车厢内'],
  'northern-road': ['北线官道界碑停靠处', '石砾大道岔路口'],
  'tea-parlor': ['旅社会客厅'],
  'alchemy-lab': ['学院区-炼金工坊'],
  'academy-stacks': ['时钟塔城-学院区-藏书室', '大书库'],
  'lecture-theatre': ['时钟塔学院-魔法讲堂'],
  'council-chamber': ['议事厅'],
  'palace-audience': ['宫廷谒见厅'],
  'nursery-rows': [
    '三号林务哨所西坡苗垄',
    '三号林务哨所篱笆豁口',
    '林务哨所西坡2号笼硬地旁',
    '林务哨所西坡5号笼外十一步硬地',
  ],
  'forest-overlook': ['三号林务哨所北侧高坡土埂', '林务哨所北侧高坡平台', '林务站北坡'],
  'woodpile-porch': ['三号林务哨所东侧石墙避风处', '三号林务哨所木屋门前', '城南老石棚避风走廊'],
  'wild-trail': ['森林', '稀疏栎树林南侧洼道', '林间小径'],
  'healing-garden': ['艾瑟拉慈护药圃', '药圃与温室'],
  'camp-watch': ['荒野营地'],
  'open-grassland': ['无尽风痕草原'],
  'snow-saddle': ['雪山垭口'],
  'sand-ridges': ['暴风沙漠'],
  'sunshaft-ruins': ['地底遗迹', '地下神殿'],

  'clocktower-west': [
    '辰钟省-时钟塔城',
    '学院区',
    '时钟塔学院西门回廊',
    '学院区—西门回廊',
    '时计塔',
  ],
  aethergard: ['艾瑟嘉德', '云上白金桥'],
  'valentia-canals': ['诺瓦·瓦伦蒂亚城-外城区', '诺瓦·瓦伦蒂亚城-中城区', '诺瓦·瓦伦蒂亚城-内层区'],
  'tide-throne': [
    '潮汐王座-上层区(天穹之冠)',
    '潮汐王座-中层区(琉璃回廊)',
    '潮汐王座-下层区（珊瑚龙庭）',
  ],
  'skycaravan-court': ['无尽风痕草原-巡天王庭'],
  'white-harbor': ['白港-北崖台', '白港-港湾区', '白港-鲸肋镇'],
  'golden-granary': ['金谷城', '金谷城粮仓'],
  'ironforge-wall': ['铁炉堡'],
  'raven-harbor': ['渡鸦港'],
  'windmill-town': ['风车镇'],
  'redleaf-crossroads': ['红叶镇'],
  silvercreek: ['银溪镇', '月泪河畔'],
  'mist-village': ['迷雾村'],
  stormfort: ['风暴堡'],
  silversail: ['银帆城'],
  'pearl-bay': ['珍珠湾', '琉璃栈桥'],
  'skymirror-wetlands': ['天镜湖湿地'],
  'hyacinth-rampart': ['风信子城'],
  'windcut-isthmus': ['风切堡'],
  dragonroar: ['龙吼堡垒'],
  'frostmirror-yards': ['霜镜港'],
  'ambergard-square': ['琥珀加德-金冠高地', '琥珀加德-麦市区'],
  forestsong: ['林歌城-谷心市街', '林歌城-学院林区'],
  'endless-forest': ['无尽树海'],
  'endless-labyrinth': ['无尽深渊地城'],
  'ranger-shelter': ['无尽树海-文明哨站', '树海营地'],
  'fungal-hollow': ['无尽树海-真菌洼地'],
  'reed-shoal': ['诺瓦尔河 · 臭鱼窝'],
  'primeval-basin': ['恐龙生态瓶'],
  'dragonbone-hills': ['龙骨丘陵'],
  thunderwood: ['永寂雷林'],
  'silent-sanctuary': ['埋骨圣所'],
  'wailing-marsh': ['悲鸣沼泽'],
  'bone-resonance': ['伯恩·瑞瑟喃斯'],
  'star-shards': ['碎星群岛'],
  'fallen-star': ['落星之岛'],
  'sky-remnant': ['艾琉德雷姆·尼尔'],
  'frozen-waste': ['永冻冰原'],
  dragonspine: ['龙脊山脉'],
  kemosh: ['克摩什大陆'],
  'border-rain': ['边陲之国', '悲叹之城'],
  'white-parish': ['白教区'],
  'cliff-village': ['悬崖村'],
  'drowned-woods': ['边陲之国-迷雾森林', '沉没图书馆'],
  'parish-catacombs': ['白教区地下墓穴'],
  'twin-citadels': ['双生堡垒'],
  'prison-well': ['都城地牢'],
  'ash-capital': ['王国都城'],
  'sealed-laboratory': ['都城禁区-封印实验室'],
  'white-flower-core': ['污染核心'],

  'guild-hall': [
    '工匠公会',
    '诺瓦·瓦伦蒂亚城-冒险者公会总部大厅',
    '公会大厅',
    '公会柜台前',
    '公会－柜台',
    '冒险者公会大厅的接待处',
    '冒险者公会 > 接待处',
    '公会大厅·柜台',
    '冒险者公会 · 接待处',
    '公会-进门内',
    '冒险者公会大门内',
  ],
  waterside: ['水岸', '河畔', '海湾-石阶', '湖畔', '海滩'],
  neutral: [
    '',
    '途中',
    '云梦幻海-幻海云阁-观星木廊',
    '白港-旅店-北崖台',
    '艾瑟嘉德-神秘屋内',
    '公会-客房-接待处',
    '公会-客房-二楼-柜台',
    '公会-客栈房间-大厅-前台',
    '接待处',
    '码头旁旅馆-石阶',
    '室内码头',
    '城堡-西门回廊',
    '时钟塔城-未知室内',
    'https://example.invalid/旧水闸',
    'https://example.invalid/example.png',
    '<img>公会',
  ],
} satisfies Record<NovelScenery, string[]>;

describe('按最具体的地点选择视觉小说布景', () => {
  it.each(Object.entries(examples).flatMap(([scene, names]) => names.map((name) => [name, scene])))(
    '%s → %s',
    (location, scene) => {
      expect(sceneryForLocation(location)).toBe(scene);
    },
  );
});

describe('模型提供的场景与关键词', () => {
  it('不要求模型知道素材名，每个地点样例都能独立选到原有布景', () => {
    for (const [scenery, locations] of Object.entries(examples)) {
      for (const location of locations) {
        const result = sceneForBackground({ location }, '');
        expect(result, location).toEqual(scenery === 'neutral' ? undefined : { location, scenery });
      }
    }
  });

  it.each([
    ['河港区-海锚旅馆二楼', '旅馆客房', ['单间', '木质', '临河', '室内'], 'inn-room'],
    ['河港区-海锚旅馆二楼', '室内', ['木质', '临河', '单间'], 'inn-room'],
    ['河港区-海锚旅馆二楼单间', '河港', ['水岸', '河堤', '码头'], 'inn-room'],
    ['河港区-海锚旅馆大堂', '旅店单间', ['码头', '单间'], 'inn-keys'],
    ['时钟塔城-旧水闸', '石桥', ['河堤'], 'canal-sluice'],
    ['时钟塔城-商业区-石板街', '街道', ['石板路', '面包摊', '薄雾', '室外'], 'stone-lane'],
    ['时钟塔城-商业区-面包摊', '街边摊', ['推车', '屋檐', '麦香', '室外'], 'flatbread-stall'],
    ['时钟塔城 > 河港区 > 旅馆', '旅馆客房', ['临河', '室内'], 'inn-room'],
    ['艾瑟嘉德', '公会大厅', ['室内', '前台'], 'high-guild'],
    ['河港区', '公会大厅', ['木质'], 'dockside-guild'],
    ['河港区', '公会接待大厅', ['木质'], 'dockside-guild'],
    ['河港区', '室内', ['帝都', '公会大厅'], 'dockside-guild'],
    ['河港区', '室内', ['临河', '河岸', '客房'], 'inn-room'],
    ['时钟塔城-河港区', '旅馆客房', ['临河', '石堤'], 'inn-room'],
    ['时钟塔城-商业区', '室内', ['冒险者公会', '任务板'], 'guild-hall'],
    ['河港区-公会', '资料室', ['委托板'], 'guild-archive'],
    ['冒险者公会', '门前', ['黄铜门环', '石阶'], 'guild-entrance'],
    ['北线驿站', '室内', ['单间', '木板'], 'winter-cubicle'],
    ['河港区-海锚旅馆', '室内', ['船舶', '码头'], 'inn-keys'],
    ['白港-鲸肋湾', '港口', ['海湾'], 'white-harbor'],
    ['无尽地城', '地牢', ['洞穴'], 'endless-labyrinth'],
    ['都城禁区', '研究室', ['炼金工坊'], 'sealed-laboratory'],
    ['白教区', '神殿', ['花园'], 'white-parish'],
    ['云海浮槎', '客船舱室', ['木质', '浮空'], 'cabin-window'],
    ['三足乌', '酒肆', ['室内', '旅人'], 'ember-taproom'],
    ['红铜铃', '室内', ['吧台', '麦酒桶', '木桌'], 'ember-taproom'],
    ['银灯小筑', '室内', ['窗户', '图书馆', '书架'], 'academy-stacks'],
    ['回风岭', '山间营地', ['火光', '星空'], 'camp-watch'],
  ] as const)('保留真实地点 %s，结合 %s 和有效关键词选图', (location, type, tags, scenery) => {
    expect(sceneForBackground({ location, type, tags }, '')).toEqual({ location, scenery });
  });

  it('相对地点只沿用已知的建筑或地区，完整路径能切换城区', () => {
    expect(sceneForBackground({ location: '前台' }, '海锚旅馆')).toEqual({
      location: '海锚旅馆-前台',
      scenery: 'inn-keys',
    });
    expect(sceneForBackground({ location: '公会大厅' }, '艾瑟嘉德-公会大厅')?.scenery).toBe(
      'high-guild',
    );
    expect(sceneForBackground({ location: '公会大厅' }, '河港区-栈桥')?.scenery).toBe(
      'dockside-guild',
    );
    expect(sceneForBackground({ location: '艾瑟嘉德-公会大厅' }, '河港区-栈桥')?.scenery).toBe(
      'high-guild',
    );
    expect(sceneForBackground({ location: '前台' }, '公会-客房')).toBeUndefined();
  });

  it('缺少一个字段时仍可用明确的场所类型或关键词', () => {
    expect(sceneForBackground({ type: ' 旅馆客房 ' }, '河港区')).toEqual({
      location: '旅馆客房',
      scenery: 'inn-room',
    });
    expect(sceneForBackground({ tags: ['傍晚', ' 书库 ', '羊皮纸'] }, '')).toEqual({
      location: '书库',
      scenery: 'academy-stacks',
    });
  });

  it.each([
    {},
    { location: '   ', type: ' ', tags: [''] },
    { location: '陌生之地', type: '室内', tags: ['夜晚', '木质', '温暖', '临河'] },
    { type: '旅人', tags: ['向导', '接待员', '冒险者'] },
    { location: 'https://example.invalid/旧水闸', type: '水闸' },
    { type: 'data:image/webp,公会' },
    { tags: ['//example.invalid/公会', 'javascript:旅馆', '<img>河岸'] },
    { tags: ['麦酒桶', '木桌'] },
    { tags: ['厅'] },
  ])('不可用的场景信息交给原有选景逻辑兜底 %o', (hint) => {
    expect(sceneForBackground(hint, '时钟塔城-冒险者公会大厅')).toBeUndefined();
  });
});
