import { describe, expect, it } from 'vitest';
import { inheritedLocation, readArrival, readBackground, readingAnchor } from '@ui/lib/novel-route';
import { novelPages } from '@ui/lib/novel-pages';
import { sceneryForLocation } from '@ui/lib/novel-scenery';
import type { TurnChatBinding } from '@ui/lib/turn-chat';

const line = (text: string, speaker = '') => ({
  section: 0,
  portrait: '',
  mood: '',
  speaker,
  text,
});

describe('阅读器的地点快照', () => {
  const history: TurnChatBinding['history'] = ['甲', '乙', '丙'].map((id, i, ids) => ({
    id,
    parentId: ids[i - 1] ?? null,
    kind: i ? 'story' : 'opening',
    saveId: '档',
    data: { input: '', text: '', raw: '', contentId: 'test' },
  }));
  it('按本分支的故事和父楼取值，未读或重抽时不借用最新结算', () => {
    expect(readingAnchor(history, '甲', false)?.id).toBe('甲');
    expect(readingAnchor(history, '乙', false)?.id).toBe('甲');
    expect(readingAnchor(history, '乙', true)?.id).toBe('乙');
    expect(readingAnchor(history, '丙', true)?.id).toBe('丙');
    expect(readingAnchor(history, '丙', true, 1)?.id).toBe('甲');
    expect(readingAnchor(history, '乙', true, 1)?.id).toBe('甲');
    expect(readingAnchor(history, '别的分支', true)).toBeUndefined();
    expect(readingAnchor([history[0], history[2]], '丙', false)).toBeUndefined();
  });

  it('仅继承父楼地点时可保留已读动作，结算明确写入同地点也须尊重', () => {
    const data = {
      ...history[1].data,
      runtime: { changes: [{ path: '/世界/时间' }] },
      stat: {},
      operations: [],
    };
    expect(inheritedLocation(undefined)).toBe(false);
    expect(inheritedLocation(data)).toBe(true);
    const edited = { ...data, runtime: { ...data.runtime, correction: true } };
    expect(inheritedLocation(edited)).toBe(true);
    expect(inheritedLocation({ ...edited, runtime: { correction: true } })).toBe(false);
    expect(
      inheritedLocation({
        ...edited,
        runtime: { correction: true, changes: [{ path: '/世界/地点' }] },
      }),
    ).toBe(false);
    expect(inheritedLocation({ ...edited, operations: [{ op: 'move', to: '世界/地点' }] })).toBe(
      false,
    );
    expect(inheritedLocation({ ...edited, operations: [{ op: 'replace', path: '/世界' }] })).toBe(
      false,
    );
  });
});

describe('按已经读到的旁白确定转场', () => {
  it('未知标签等同漏标，保留前一场景的相对地点，当前行的到达仍可触发换景', () => {
    const bad = { at: 0, tag: '自造场景', tags: [] };
    const pages = novelPages(
      [
        { ...line('门后亮着灯。'), background: { at: 0, location: '旅馆大堂', tags: [] } },
        { ...line('你走到前台。'), background: bad },
        { ...line('你走到旧水闸。'), background: bad },
      ],
      80,
      3,
    );
    const at = (i: number) => readBackground(pages, i, '时钟塔城-学院区', '旅人');
    expect(at(2)?.scenery).toBe('canal-sluice');
    expect(at(1)).toEqual({ location: '旅馆大堂-前台', scenery: 'inn-keys' });
    expect(at(0)?.scenery).toBe('inn-keys');
  });

  it('漏标时跟随主角过桥和进房，同行者、店主介绍、窗外远景都不会代替主角换景', () => {
    const mark = (location: string) => ({ at: 0, location, tags: [] });
    const pages = novelPages(
      [
        { ...line('转盘转了半圈。'), background: mark('旧水闸') },
        line('往东有座石拱桥。', '向导'),
        line('两人顺着堤路往东走。'),
        line('同行者先一步踏上桥面。'),
        line('旅人跟着上了桥。'),
        line('过了桥，对岸桥头是一条窄街。'),
        { ...line('柜台边亮着灯。'), background: mark('河畔旅馆') },
        line('房间不大。一张单人床靠墙。', '店主'),
        line('你询问房间的价格。'),
        line('房间不大。一张单人床靠墙。'),
        line('你走到窗边，望见河面上的石拱桥。'),
      ],
      80,
      3,
    );
    const scene = (i: number) => readBackground(pages, i, '公会大厅', '旅人')?.scenery;
    expect(pages.map((_, i) => scene(i))).toEqual([
      'canal-sluice',
      'canal-sluice',
      'river-levee',
      'river-levee',
      'twin-arch',
      'stone-lane',
      'inn-keys',
      'inn-keys',
      'inn-keys',
      'inn-room',
      'inn-room',
    ]);
    expect(scene(3)).toBe('river-levee');
  });
  it.each([
    ['艾瑟嘉德-商业区-南门内侧广场', '你走进了公会大厅。', 'high-guild'],
    ['时钟塔城', '艾瑟嘉德公会大厅挑高足有七八米。', 'high-guild'],
    ['河港区-船工小饭铺', '你走进了冒险者公会。', 'dockside-guild'],
    ['艾瑟嘉德-公会大厅', '你走进了公会资料室。你回到大厅。', 'high-guild'],
    ['艾瑟嘉德-公会大厅', '你走进了档案室。你回到公会大厅。', 'high-guild'],
    ['河港区-公会分驻所', '你走进了公会资料室。你回到公会大厅。', 'dockside-guild'],
    ['艾瑟嘉德-商业区', '你来到公会门前。你走进公会大厅。', 'high-guild'],
    ['帝都-公会', '你走进了公会资料室。你离开公会。你抵达白港。你走进了公会大厅。', 'guild-hall'],
    ['北线驿站', '你走到前台。你住进单间。', 'winter-cubicle'],
    ['北线驿站', '你走到前台。你走进附近的客栈。你住进旅馆单间。', 'inn-room'],
    ['时钟塔城', '你来到了河港分驻所。大厅面积不大。', 'dockside-guild'],
    ['公会大厅', '你走进公会旁的客栈。你来到前台。', 'inn-keys'],
    ['北线驿站', '你走到发车牌旁。', 'posting-hall'],
    ['时钟塔城', '你来到西门回廊。', 'clocktower-west'],
    ['码头', '你登上了驳船甲板。', 'barge-deck'],
    ['客船甲板', '你走进了船舱。', 'cabin-window'],
    ['公会大厅', '你来到三号客货运栈桥告示牌前。', 'freight-pier'],
    ['时钟塔城', '旅人站在冒险者公会的橡木大门外。', 'guild-entrance'],
    ['无尽树海', '你踏入了真菌洼地。', 'fungal-hollow'],
    [
      '公会大厅',
      '旅人合起笔记，将笔插好，抬头看了看挂钟。时针已过八点，窗外是薄云，冬阳照着门槛。她拢好斗篷，顺势按住剑柄，迈步走出公会大厅，踩上了门外泛着水光的石板路。',
      'stone-lane',
    ],
    ['河岸', '旧水闸比北边那座老旧。厚实的闸墩上留着水渍线。', 'canal-sluice'],
    ['旧水闸', '沿着溪岸铺筑的条石堤道往南走了二十余米。', 'river-levee'],
    ['旧水闸', '走出磨坊外墙遮挡，沿着溪岸铺筑的条石堤道往南走了二十余米。', 'river-levee'],
    ['旧水闸', '旅人沿着堤岸向北行了五十步。', 'river-levee'],
    ['河堤', '旅人顺着石阶走上拱桥北侧的人行石道。', 'twin-arch'],
  ])('从%s读到「%s」时应当切入%s', (origin, text, scene) => {
    const arrival = readArrival(novelPages([line(text)], 80, 3), 0, '旅人', origin);
    expect(sceneryForLocation(arrival ?? '')).toBe(scene);
  });

  it('只在读到当地的分句时换图，回看、对白和美化帧不带来另一个室内位置', () => {
    const pages = novelPages(
      [
        line('旅人走进了北线驿站前厅。'),
        line('我走进了驿站通铺。', '向导'),
        { ...line('你已抵达学院大书库。'), rich: { kind: 'prose' as const, segments: [] } },
        line('你走出驿站。'),
        line('你钻进了大篷车厢。'),
        line('你抵达艾瑟嘉德。'),
        line('你走进了公会大厅。'),
        line('你走到柜台前。'),
      ],
      80,
      3,
    );
    const scene = (i: number) => sceneryForLocation(readArrival(pages, i, '旅人') ?? '');
    expect([0, 1, 2, 3, 4, 5, 6, 7, 4, 0].map(scene)).toEqual([
      'posting-hall',
      'posting-hall',
      'posting-hall',
      'neutral',
      'covered-carriage',
      'aethergard',
      'high-guild',
      'high-guild',
      'covered-carriage',
      'posting-hall',
    ]);
  });

  it.each([
    ['旅人走进了冒险者公会大厅。', '冒险者公会大厅'],
    ['你迈步走出公会大厅，踩上门外的石路。', '途中'],
    [
      '她说：「听说他走进了公会大厅。」我重新走进河港区的公会分驻所大厅。',
      '河港区的公会分驻所大厅',
    ],
    ['两人踏上河岸，沿着石阶走。', '河岸'],
    ['我们没有直接走进公会，随后抵达旧水闸。', '旧水闸'],
    ['穿过街口，你走到公会门口。', '公会门口'],
    ['来到商业区的石板街。', '商业区的石板街'],
    ['旅人推开沉重的橡木门走进冒险者公会大厅。', '冒险者公会大厅'],
    ['左转踏上河岸石板道。', '河岸石板道'],
    ['两人快步走到第一道闸口外侧的干石平台上站稳。', '第一道闸口外侧的干石平台'],
    ['时钟塔城冒险者公会的大厅宽敞高挑。', '冒险者公会大厅'],
    ['米耶洛溪下游的石砌堤岸顺着街角延伸出去。', '堤岸'],
    ['沿河修着一排延伸进水里的木栈桥。', '栈桥'],
    ['刚走出公会门廊，街风迎面吹来。', '途中'],
    ['沿着钟表匠行会街向南走过两条窄巷，风里有水汽。', '途中'],
    ['旅人抬头看了看大厅挂钟。她拢了拢斗篷，顺势按住剑柄，迈步走出温暖的公会大厅。', '途中'],
    ['你离开了港口。', '途中'],
    ['你走出冒险者公会分驻所。', '途中'],
    ['走出公会大厅，抵达码头。', '码头'],
    ['你走出公会大厅，踩上了门外仍泛着水光的青灰色石板路。', '石板路'],
    ['你站在河岸，伙计向你招手，转身走进了公会大厅。', '河岸'],
    ['你走进公会。你走进公会旁的客栈。', '公会旁的客栈'],
    ['我走进了森林。', '森林'],
  ])('只采信已完成的动作 %s', (text, name) => {
    expect(readArrival(novelPages([line(text)], 80, 3), 0, '旅人')).toBe(name);
  });

  it.each([
    '「我已经走进公会大厅。」',
    '指路人说：“抵达水闸后就交给他。”',
    '纸上写着《走进冒险者公会》。',
    '没有直接推门离开公会。',
    '你打算走进冒险者公会。',
    '旅人准备抵达码头。',
    '我看见值守员走进公会大厅。',
    '接待员转身走进公会大厅。',
    '旅人看见等候的接待员。她转身走进公会大厅。',
    '伙计向你招手，转身走进了公会大厅。',
    '你打算先在此等候，随后走进公会大厅。',
    '地图上写着：抵达旧水闸。',
    '你走到通往旧水闸的河堤。',
    '阳光落进公会大厅东侧的高窗。',
    '走到旧水闸之前，先把材料备齐。',
    '地图上写明了前往旧水闸的路线。',
    '你站在门前，能望见远处的码头。',
    '你听说公会大厅里灯火通明。',
    '远处的河岸沿着山脊蜿蜒向北。',
    '推开了公会的橡木门，外面正下着雨。',
    '走进公会旁的旅馆之前。',
    '走进公会',
    '你在地图上指着白港。',
    '你打算抵达灯塔，随后登上客船甲板。',
    '你来到河岸之前最好绕开草药店。',
    '旅人看见同伴走进了海锚旅馆单间。',
    '你站在公会大厅里听接待员介绍旧水闸。',
    '你走进公会大厅询问旧水闸。',
    '你走到窗边望见河岸。',
    '你站在高坡上俯瞰白港。',
    '旅人留在公会大厅。接待员收好材料。她转身走进档案室。',
    '旅人留在公会大厅。接待员起身，她走到码头。',
    '旅人站定。裴安拿起包裹，他走进了酒馆。',
    '接待员起身，走出门廊，沿着堤岸向北行了十步。',
    '旧水闸比新水闸老旧得多。',
    '远处的闸墩上留着一条水渍线。',
    '请沿着堤岸向北走五十步。',
    '旅人打算沿着堤岸向北走二十步。',
    '你沿着堤岸往南走二十步就能到码头。',
    '旅人看见船工顺着石阶走上拱桥北侧的人行石道。',
    '远处有一座双孔老石拱桥横跨在河面上。',
    '路人跟着上了桥。',
    '你打算跟着上了桥再说。',
    '旅人看见两人顺着堤路往东走。',
    '房间不大。一张单人床靠墙。',
    '走进公会之后再去铁匠铺。',
  ])('不因转述、路线、未完动作切景 %s', (text) => {
    expect(readArrival(novelPages([line(text)], 80, 3), 0, '旅人')).toBeUndefined();
  });

  it('公会门口与室内分开判断，不能因推门就把离开当进入', () => {
    const start = line('你推开了冒险者公会的橡木大门。');
    const enter = novelPages([start, line('挑高的大厅呈半圆形展开。')], 60, 3);
    expect(readArrival(enter, 0, '你')).toBeUndefined();
    expect(readArrival(enter, 1, '你')).toBe('公会大厅');
    const leave = novelPages([start, line('你走进了旅馆。大厅里点着蜡烛。')], 60, 3);
    expect(readArrival(leave, 1, '你')).toBe('旅馆');
  });

  it('跨段转述不会被当成玩家动作，闭引号后的旁白仍能换景', () => {
    const pages = novelPages(
      [
        line('我抵达了码头。'),
        line('她开口说：“昨天我出门了。'),
        line('我走进了公会大厅。'),
        line('我遇到了一只猫。”我回到学院区。'),
      ],
      60,
      3,
    );
    expect(readArrival(pages, 2, '旅人')).toBe('码头');
    expect(readArrival(pages, 3, '旅人')).toBe('学院区');
  });

  it('断句、重排与回看不偷看下一页；整张正则和具名对白都不能换景', () => {
    const pages = novelPages(
      [
        line('抵达旧水闸。'),
        line('走进公会旁的旅馆。'),
        line('我走进公会。', '同行者'),
        { ...line('抵达码头。'), rich: { kind: 'prose' as const, segments: [] } },
      ],
      5,
      1,
    );
    expect(pages[1].text).toBe('走进公会旁');
    expect(readArrival(pages, 1, '旅人')).toBe('旧水闸');
    expect(readArrival(pages, pages.length - 1, '旅人')).toBe('公会旁的旅馆');
    expect(readArrival(pages, 0, '旅人')).toBe('旧水闸');
  });
});
