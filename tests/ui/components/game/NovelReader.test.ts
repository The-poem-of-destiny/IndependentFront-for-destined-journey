/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { createPinia, disposePinia, setActivePinia, type Pinia } from 'pinia';
import { nextTick } from 'vue';
import { getBuiltinRules } from '@engine/story/beautifier';
import { installRuntimePack } from '@engine/content/pack-runtime';
import { background, installScenes } from '../../../helpers/novel-backgrounds';
import type { BeautifierRule } from '@engine/types/types';
import type { TurnChatBinding } from '@ui/lib/turn-chat';
import { syncFxGate } from '@ui/lib/fx-gate';
import { useSettingsStore } from '@ui/stores/settings-store';
import { useBeautifierStore } from '@ui/stores/beautifier-store';
import { useContentStore } from '@ui/stores/content-store';
import ChatFlow from '@ui/components/game/ChatFlow.vue';
import InputBar from '@ui/components/game/InputBar.vue';
import BeautifierFrame from '@ui/components/game/BeautifierFrame.vue';

enableAutoUnmount(afterEach);
let pinia: Pinia;
beforeEach(() => {
  pinia = createPinia();
  setActivePinia(pinia);
  // 后台初始化不能用测试库的空记录覆盖本用例装入的素材和正则。
  vi.spyOn(useContentStore(pinia), 'loadProjectDefaults').mockResolvedValue(null);
  installScenes();
});
afterEach(() => {
  disposePinia(pinia);
  installRuntimePack(undefined, false);
  setActivePinia(undefined);
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function floor(id: string, text: string, parentId: string | null = null) {
  return {
    id,
    parentId,
    saveId: 'book',
    kind: 'story' as const,
    data: { text, input: '', contentId: 'test', raw: '原始内容不能上屏' },
  };
}
function fixture(text: string, progression = true, rules: BeautifierRule[] = getBuiltinRules()) {
  const s = useSettingsStore(pinia).settings;
  s.readingMode = 'novel';
  s.beautifierEnabled = true;
  s.imageGenMode = 'off';
  s.nsfwContent = false;
  useBeautifierStore(pinia).presetRules = rules;
  const turn: TurnChatBinding = {
    history: [floor('first', text)],
    input: '尚未发送',
    blocked: false,
    canSend: true,
    canCancel: false,
    hint: '下一步',
    revising: false,
    interactiveProgression: progression,
  };
  const wrapper = mount(ChatFlow, {
    attachTo: document.body,
    global: { plugins: [pinia] },
    props: { turn },
    slots: {
      'after-messages': '<button>向旅人问路</button>',
      'turn-actions': '<button class="rollback-test">回退</button>',
    },
  });
  const body = () => wrapper.get('.novel-lines').text();
  const forward = () => wrapper.get('.novel-next').trigger('click');
  const advance = () => wrapper.get('.novel-reader').trigger('click');
  const toggle = async () => {
    s.readingMode = s.readingMode === 'scroll' ? 'novel' : 'scroll';
    await nextTick();
  };
  const begin = () => wrapper.setProps({ isGenerating: true, turn: { ...turn, canCancel: true } });
  const publish = (content: string, during = false) =>
    wrapper.setProps({
      isGenerating: during,
      ...(!during ? { streamingText: '' } : {}),
      turn: {
        ...turn,
        canCancel: during,
        history: [...turn.history, floor('second', content, 'first')],
      },
    });
  return { wrapper, s, turn, body, forward, advance, toggle, begin, publish };
}
function key(key: string, target: EventTarget = window, opts: KeyboardEventInit = {}) {
  const event = new KeyboardEvent('keydown', { key, cancelable: true, bubbles: true, ...opts });
  target.dispatchEvent(event);
  return event.defaultPrevented;
}
const pair: BeautifierRule = {
  id: 'paired',
  name: '合并整段',
  scope: 'maintext',
  enabled: true,
  order: 1,
  isBuiltin: false,
  pattern: '<row>(.*?)</row>\\s*<row>(.*?)</row>',
  flags: 'g',
  replacement: '<strong>$1 / $2</strong>',
};

describe('视觉小说角色初见', () => {
  const card = '<char_info>姓名：贝拉\n等级：12</char_info>';
  const stage = () => document.querySelector('.entrance-stage');
  beforeEach(() => {
    syncFxGate(true);
  });
  afterEach(() => {
    syncFxGate(false);
  });

  it.each([true, false])(
    '初见随下一句出现，交接和回翻保留人物栏且不重复演出（推进 %s）',
    async (progression) => {
      const { wrapper, begin, publish, advance, toggle, body } = fixture('序章。', progression);
      const text = '门开了。' + card + '请进。<beat/>壁炉旁。';
      await begin();
      await wrapper.setProps({ streamingText: text });
      expect(body()).toBe('门开了。');
      expect(wrapper.find('.novel-cast').exists()).toBe(false);
      expect(stage()).toBeNull();
      await advance();
      await flushPromises();
      expect(stage()?.textContent).toContain('贝拉');
      await publish(text, true);
      await publish(text);
      expect(stage()?.textContent).toContain('贝拉');
      key('Escape', document);
      await flushPromises();
      expect(stage()).toBeNull();
      expect(body()).toBe('请进。');
      expect(wrapper.find('.novel-rich').exists()).toBe(false);
      expect(wrapper.find('.cast-member[data-name="贝拉"]').exists()).toBe(true);
      await wrapper.get('[aria-label="上一段"]').trigger('click');
      expect(body()).toBe('门开了。');
      expect(wrapper.find('.cast-member[data-name="贝拉"]').exists()).toBe(true);
      await advance();
      expect(body()).toBe('请进。');
      await toggle();
      await toggle();
      await flushPromises();
      expect(stage()).toBeNull();
    },
  );

  it('读档和切支不触发，定稿时同节尚未翻到的角色仍能初见', async () => {
    const { wrapper, turn, begin, publish, advance, body } = fixture(card);
    expect(wrapper.get('.novel-byline').text()).toContain('贝拉');
    expect(stage()).toBeNull();
    await begin();
    const text = '旧识。' + card + card.replace('贝拉', '洛尔') + '<beat/>风起。';
    await wrapper.setProps({ streamingText: text });
    await publish(text);
    await advance();
    await flushPromises();
    expect(stage()?.textContent).toContain('洛尔');
    key('Escape', document);
    await flushPromises();
    expect(body()).toBe('风起。');
    await wrapper.setProps({
      turn: { ...turn, history: [floor('other', card.replace('贝拉', '新分支'))] },
    });
    await flushPromises();
    expect(wrapper.get('.novel-byline').text()).toContain('新分支');
    expect(wrapper.find('.cast-member[data-name="贝拉"]').exists()).toBe(false);
    expect(stage()).toBeNull();
  });

  it('取消新请求不清掉旧楼未读角色，也不重播已读角色', async () => {
    const { wrapper, turn, begin, publish, advance } = fixture('序章。', false);
    const text = card + '笛声响起。\n\n大门打开。' + card.replace('贝拉', '笛手');
    await begin();
    await publish(text);
    await flushPromises();
    expect(stage()?.textContent).toContain('贝拉');
    key('Escape', document);
    await advance();
    const saved = { ...turn, history: [...turn.history, floor('second', text, 'first')] };
    await wrapper.setProps({ isGenerating: true, turn: { ...saved, canCancel: true } });
    await wrapper.setProps({ streamingText: '未采用的草稿。' });
    await wrapper.setProps({ isGenerating: false, turn: saved, streamingText: '' });
    await wrapper.get('[aria-label="上一段"]').trigger('click');
    await flushPromises();
    expect(stage()).toBeNull();
    await advance();
    await advance();
    await flushPromises();
    expect(stage()?.textContent).toContain('笛手');
  });

  it('按住 Ctrl 快进路过角色时不弹窗，松开再读到新人时正常登场', async () => {
    vi.useFakeTimers();
    const { begin, publish, advance, body } = fixture('序章。');
    await begin();
    await publish(
      '门开了。<beat/>' + card + '请进。<beat/>' + card.replace('贝拉', '店主') + '欢迎。',
    );
    key('Control', window, { ctrlKey: true });
    await vi.advanceTimersByTimeAsync(320);
    expect(body()).toBe('请进。');
    expect(stage()).toBeNull();
    window.dispatchEvent(new KeyboardEvent('keyup', { key: 'Control' }));
    await advance();
    await nextTick();
    expect(stage()?.textContent).toContain('店主');
  });

  it('全部显示后回看保留人物栏，不追加角色页', async () => {
    const { wrapper, begin, publish, body, toggle } = fixture('序章。');
    await begin();
    await publish('门开了。<beat/>' + card + '<beat/>风起。');
    key('End');
    await nextTick();
    expect(body()).toBe('风起。');
    await wrapper.get('[aria-label="上一段"]').trigger('click');
    expect(body()).toBe('门开了。');
    expect(wrapper.find('.cast-member[data-name="贝拉"]').exists()).toBe(true);
    await toggle();
    await flushPromises();
    expect(stage()).toBeNull();
  });

  it('同节多人依次初见后才进入下一句，回看不会多出角色页', async () => {
    const { wrapper, begin, publish, advance, body } = fixture('序章。');
    await begin();
    await publish('雨停了。<beat/>' + card + card.replace('贝拉', '笛手') + '<beat/>出发吧。');
    await advance();
    await flushPromises();
    expect(stage()?.textContent).toContain('贝拉');
    key('Escape', document);
    await flushPromises();
    expect(stage()?.textContent).toContain('笛手');
    key('Escape', document);
    await flushPromises();
    expect(body()).toBe('出发吧。');
    expect(wrapper.findAll('.cast-name').map((node) => node.text())).toEqual(['贝拉', '笛手']);
    await wrapper.get('[aria-label="上一段"]').trigger('click');
    expect(body()).toBe('雨停了。');
    await advance();
    expect(body()).toBe('出发吧。');
    expect(stage()).toBeNull();
  });

  it('初见暂停自动阅读，关闭后等玩家翻页', async () => {
    vi.useFakeTimers();
    const { wrapper, begin, publish, body } = fixture('序章。', false);
    await begin();
    await publish('开门。' + card + '你好。\n\n再见。');
    await wrapper.get('[aria-label="自动"]').trigger('click');
    await vi.advanceTimersByTimeAsync(2800);
    expect(stage()?.textContent).toContain('贝拉');
    key('Escape', document);
    await vi.advanceTimersByTimeAsync(5000);
    expect(body()).toBe('你好。');
    expect(wrapper.get('[aria-label="自动"]').attributes('aria-pressed')).toBe('false');
  });

  it('旧角色用唯一简称说话时可点姓名查看或手动重播，两者都不推进', async () => {
    const { wrapper, begin, publish, body } = fixture(card.replace('贝拉', '贝拉・黑森'));
    await begin();
    await publish('[贝拉]("请坐。")\n\n炉火摇曳。');
    await flushPromises();
    expect(stage()).toBeNull();
    expect(wrapper.get('.cast-name').text()).toBe('贝拉・黑森');
    await wrapper.get('.novel-name').trigger('click');
    await flushPromises();
    expect(document.querySelector('.viewer-scroll')).toBeTruthy();
    key('Escape', document);
    await flushPromises();
    await wrapper.get('[aria-label="重播初见"]').trigger('click');
    await flushPromises();
    expect(stage()?.textContent).toContain('贝拉・黑森');
    key('Escape', document);
    await flushPromises();
    expect(body()).toBe('请坐。');
  });

  it('切入视觉小说不自动解锁原版未读节', async () => {
    const { wrapper, begin, publish, toggle } = fixture('序章。');
    await toggle();
    await begin();
    await publish('旅店。<beat/>' + card + '<beat/>下一节。');
    await wrapper.get('.chat-messages').trigger('click');
    await flushPromises();
    expect(stage()?.textContent).toContain('贝拉');
    key('Escape', document);
    await flushPromises();
    await toggle();
    await flushPromises();
    expect(wrapper.text()).not.toContain('下一节。');
    await toggle();
    await flushPromises();
    expect(wrapper.text()).not.toContain('下一节。');
    expect(stage()).toBeNull();
  });
});

describe('视觉小说共用 ChatFlow 会话', () => {
  it('只应用当前读到的编号，错号交还地点路径，回翻和原版不显示计划或数字', async () => {
    installScenes([
      { ...background('harbor', '北城海港', 42), code: '097', locationPaths: ['北城-商区'] },
      { ...background('store', '旧货铺', 77), code: '005' },
    ]);
    const { wrapper, turn, begin, advance, body, toggle } = fixture('序章。');
    const first = { ...turn.history[0], presentation: { location: '08:00 @ 北城-商区-飞羽街' } };
    const text =
      '<bg tag="999"/>\n<!--scene_plan:999,005,097-->\n雨停了。\n<beat/>\n' +
      '<bg tag="005"/>\n[店主]("欢迎光临。")\n<beat/>\n<bg tag="097"/>\n海风吹来。';
    await begin();
    await wrapper.setProps({
      isGenerating: false,
      turn: { ...turn, history: [first, floor('next', text, 'first')] },
    });
    const check = (scene: string, x: number, place: string) => {
      expect(wrapper.get('.novel-landscape').classes()).toContain(scene);
      expect(wrapper.get('.novel-landscape img').attributes('style')).toContain(x + '%');
      expect(wrapper.get('.novel-map').text()).toContain(place);
      expect(wrapper.text()).not.toMatch(/<bg|scene_plan|999|005|097/);
    };
    check('harbor', 42, '飞羽街');
    expect(body()).toBe('雨停了。');
    await advance();
    check('store', 77, '旧货铺');
    expect(body()).toContain('欢迎光临');
    await toggle();
    expect(wrapper.text()).not.toMatch(/<bg|scene_plan|999|005|097|海风吹来/);
    await toggle();
    await advance();
    check('harbor', 42, '北城海港');
    await wrapper.get('[aria-label="上一段"]').trigger('click');
    check('store', 77, '旧货铺');
  });

  it('无效或缺失标签按已揭晓的父级地点配图，回看不提前借用结算地点或改写地名', async () => {
    installScenes([
      { ...background('district', '街心广场'), locationPaths: ['北城-商区'] },
      { ...background('south', '南城码头'), locationPaths: ['南城-商区'] },
      { ...background('unrelated', '商区'), locationPaths: ['商区'] },
      background('ember-taproom', '酒馆'),
    ]);
    const { wrapper, turn, begin, advance } = fixture('序章。');
    const first = { ...turn.history[0], presentation: { location: '08:00 @ 北城-商区-飞羽街' } };
    const text =
      '<bg tag="河港与远行"/>\n风停了。<beat/>你走进了酒馆。<beat/>你走出酒馆。<beat/>天色渐暗。';
    const last = {
      ...floor('next', text, 'first'),
      presentation: { location: '19:00 @ 南城-商区-飞羽街' },
    };
    await begin();
    await wrapper.setProps({ isGenerating: false, turn: { ...turn, history: [first, last] } });
    const scene = () => wrapper.get('.novel-landscape').classes()[1];
    expect(scene()).toBe('district');
    expect(wrapper.text()).toContain('飞羽街');
    expect(wrapper.text()).not.toContain('河港与远行');
    await advance();
    expect(scene()).toBe('ember-taproom');
    await advance();
    expect(scene()).toBe('district');
    expect(wrapper.text()).toContain('途中');
    await advance();
    expect(scene()).toBe('south');
    await wrapper.get('[aria-label="上一段"]').trigger('click');
    expect(scene()).toBe('district');
  });

  it.each([
    ['', '', 'white-harbor'],
    ['', '<bg tag="酒馆"/>\n', 'white-harbor'],
    ['<bg tag="白港鲸肋湾"/>\n', '<bg tag="酒馆"/>\n', 'white-harbor'],
    ['<bg tag="城门广场"/>\n', '<bg tag="酒馆"/>\n', 'gate-square'],
  ])('跨城后离店沿用已读新城，回翻重建最近区域 %s %s', async (cityTag, innTag, arrival) => {
    installScenes([
      { ...background('capital', '帝都全景'), locationPaths: ['艾瑟嘉德'] },
      { ...background('white-harbor', '白港鲸肋湾'), locationPaths: ['白港'] },
      background('gate-square', '城门广场'),
      background('ember-taproom', '酒馆'),
    ]);
    const { wrapper, turn, begin, advance } = fixture('序章。');
    const first = {
      ...turn.history[0],
      presentation: { location: '08:00 @ 艾瑟嘉德-中城区-飞羽街' },
    };
    const text =
      '天亮了。<beat/>' +
      cityTag +
      '你抵达白港。<beat/>' +
      innTag +
      '你走进酒馆。<beat/>你走出酒馆。<beat/>天黑了。';
    await begin();
    await wrapper.setProps({
      isGenerating: false,
      turn: { ...turn, history: [first, floor('second', text, 'first')] },
    });
    const scene = () => wrapper.get('.novel-landscape').classes()[1];
    expect(scene()).toBe('capital');
    for (const expected of [arrival, 'ember-taproom', 'white-harbor']) {
      await advance();
      expect(scene()).toBe(expected);
    }
    for (const expected of ['ember-taproom', arrival, 'capital']) {
      await wrapper.get('[aria-label="上一段"]').trigger('click');
      expect(scene()).toBe(expected);
    }
  });

  it('自定义包的标签精准换景，未知标签交还旁白，切换阅读模式和回看不显示标记', async () => {
    installScenes([background('hidden-harbor', '雾灯渡口'), background('inn-room', '旅馆客房')]);
    const { wrapper, begin, publish, body, advance, toggle } = fixture('序章。');
    await begin();
    await publish(
      '<bg tag="雾灯渡口"/>\n起雾了。<beat/>[向导]("明天去旅馆。")<beat/><bg tag="虚构街巷"/>\n你住进了旅馆单间。',
    );
    const scene = () => wrapper.get('.novel-landscape').classes()[1];
    expect(scene()).toBe('hidden-harbor');
    expect(body()).toBe('起雾了。');
    await advance();
    expect(scene()).toBe('hidden-harbor');
    await toggle();
    expect(wrapper.text()).not.toMatch(/<bg|雾灯渡口|虚构街巷|单间/);
    await toggle();
    await advance();
    expect(scene()).toBe('inn-room');
    await wrapper.get('[aria-label="上一段"]').trigger('click');
    expect(scene()).toBe('hidden-harbor');
    installScenes([background('other-dock', '雾灯渡口')]);
    await nextTick();
    expect(scene()).toBe('other-dock');
    installRuntimePack(undefined, true);
    await nextTick();
    expect(wrapper.find('.novel-landscape img').exists()).toBe(false);
    // 等换包触发的异步默认项刷新完成，再销毁本用例的 Pinia。
    await useSettingsStore(pinia).loadAgentProjectDefaults();
  });

  it('已读提示优先于本楼结算地点；漏标的移动继续由旁白兜底，回看时恢复对应场景', async () => {
    const { wrapper, turn, begin, advance, toggle, body } = fixture('序章。');
    const text =
      '<bg location="时钟塔城-公会大厅" tags="任务板,木桌"/>\n窗户开着。<beat/>[向导]("待会要去旧水闸。")<beat/>你来到河堤。<beat/>你走到旧水闸。';
    const end = { ...floor('next', text, 'first'), presentation: { location: '12:00 @ 旧水闸' } };
    const scene = () => wrapper.get('.novel-landscape').classes()[1];
    await begin();
    await wrapper.setProps({
      isGenerating: false,
      turn: { ...turn, history: [turn.history[0], end] },
    });
    expect(scene()).toBe('guild-hall');
    expect(body()).toBe('窗户开着。');
    await toggle();
    expect(wrapper.text()).not.toMatch(/任务板|<bg|待会要去|你来到/);
    await toggle();
    for (const expected of ['guild-hall', 'river-levee', 'canal-sluice']) {
      await advance();
      expect(scene()).toBe(expected);
    }
    for (const expected of ['river-levee', 'guild-hall', 'guild-hall']) {
      await wrapper.get('[aria-label="上一段"]').trigger('click');
      expect(scene()).toBe(expected);
    }
  });

  it('关闭分节时同一楼仍在对应对白或正则帧前切换，地名和图像选择彼此独立', async () => {
    const text =
      '<bg location="白帆馆二楼" type="旅馆客房" tags="单间,临河"/>\n[向导]("天亮了。")\n<bg location="回声厅" tags="任务板,接待台"/>\n<row>甲</row><row>乙</row>\n<bg location="未知" type="不明"/>\n你走到旧水闸。';
    const { wrapper, body, advance, forward, toggle } = fixture(text, false, [
      ...getBuiltinRules(),
      pair,
    ]);
    const scene = () => wrapper.get('.novel-landscape').classes()[1];
    await nextTick();
    expect(body()).toContain('天亮了');
    expect(scene()).toBe('inn-room');
    expect(wrapper.get('.novel-map').text()).toContain('白帆馆二楼');
    await advance();
    await flushPromises();
    expect(wrapper.getComponent(BeautifierFrame).props('markup')).toBe('<strong>甲 / 乙</strong>');
    expect(scene()).toBe('guild-hall');
    await toggle();
    expect(wrapper.text()).not.toMatch(/<bg|任务板|单间/);
    await toggle();
    expect(scene()).toBe('guild-hall');
    await forward();
    expect(scene()).toBe('canal-sluice');
    expect(wrapper.emitted('send')).toBeUndefined();
  });

  it('流式半截不提前换图，交接到正式楼层时保留提示且只消耗原有推进步数', async () => {
    const { wrapper, begin, publish, advance, body, toggle } = fixture('旧楼。');
    const scene = () => wrapper.get('.novel-landscape').classes()[1];
    const first = '<bg location="公会大厅"/>\n窗外天亮了。<beat/>\n';
    const full = first + '<bg type="旅馆客房" tags="木墙,单间"/>\n推开窗。';
    await begin();
    await wrapper.setProps({ streamingText: first + '柜台。' });
    expect(scene()).toBe('guild-hall');
    await wrapper.setProps({ streamingText: first + '<bg type="旅馆客' });
    expect(wrapper.text()).not.toContain('旅馆客');
    await wrapper.setProps({ streamingText: full });
    expect(body()).toBe('窗外天亮了。');
    expect(scene()).toBe('guild-hall');
    await publish(full);
    expect(scene()).toBe('guild-hall');
    await advance();
    expect(body()).toBe('推开窗。');
    expect(scene()).toBe('inn-room');
    await toggle();
    expect(wrapper.get('.staged-narrative').attributes('data-stage-revealed')).toBe('2');
    expect(wrapper.text()).not.toMatch(/木墙|<bg/);
  });
  it('同楼的帝都公会、资料室和旅店逐节换景，未读结算不参与地区判定', async () => {
    const { wrapper, turn, begin, advance, toggle } = fixture('序章。');
    const first = {
      ...turn.history[0],
      presentation: { location: '08:30 @ 艾瑟嘉德-商业区-公会门口' },
    };
    const text =
      '眼前是一扇门。<beat/>你走进了公会大厅。<beat/>你来到公开资料室。<beat/>你住进了旅馆单间。<beat/>天色渐暗。';
    const last = {
      ...floor('next', text, 'first'),
      presentation: { location: '20:05 @ 河港区-客栈二楼客房' },
    };
    const scene = () => wrapper.get('.novel-landscape').classes()[1];
    await begin();
    await wrapper.setProps({ isGenerating: false, turn: { ...turn, history: [first, last] } });
    expect(scene()).toBe('guild-entrance');
    for (const expected of ['high-guild', 'guild-archive', 'inn-room', 'inn-room']) {
      await advance();
      expect(scene()).toBe(expected);
    }
    await toggle();
    await toggle();
    expect(scene()).toBe('inn-room');
    for (const expected of ['inn-room', 'guild-archive', 'high-guild', 'guild-entrance']) {
      await wrapper.get('[aria-label="上一段"]').trigger('click');
      expect(scene()).toBe(expected);
    }
    expect(wrapper.emitted('send')).toBeUndefined();
  });

  it('已读旁白切景，对话、正则、回看和原版往返都不能提前展示末楼的地点和天色', async () => {
    const { wrapper, turn, begin, toggle, advance, body } = fixture('起点。', true, [
      ...getBuiltinRules(),
      pair,
    ]);
    const start = {
      ...turn.history[0],
      presentation: { location: '08:20 @ 商业区-<think>隐藏</think>公会大厅 | 晴' },
    };
    const text =
      '[向导]("你抵达旧水闸。")<beat/><row>抵达旧水闸。</row><row>交凭证</row><beat/>你抵达旧水闸。<beat/>夜色降临。';
    const end = {
      ...floor('second', text, 'first'),
      presentation: { location: '23:30 @ 河港区-旧水闸 | 暴雨' },
    };
    const landscape = () => wrapper.get('.novel-landscape').classes();
    const place = () => wrapper.get('.novel-map').text();
    await begin();
    await wrapper.setProps({ isGenerating: false, turn: { ...turn, history: [start, end] } });
    expect(body()).toContain('旧水闸');
    expect(place()).toBe('公会大厅商业区 · 08:20');
    expect(landscape()).toContain('guild-hall');
    await advance();
    expect(wrapper.getComponent(BeautifierFrame).props('markup')).toContain('抵达旧水闸');
    expect(landscape()).toContain('guild-hall');
    await advance();
    expect(body()).toBe('你抵达旧水闸。');
    expect(landscape()).toContain('canal-sluice');
    expect(landscape()).not.toContain('night');
    expect(place()).toBe('旧水闸08:20');
    await toggle();
    await toggle();
    expect(landscape()).toContain('canal-sluice');
    await advance();
    expect(place()).toBe('旧水闸河港区 · 23:30');
    expect(landscape()).toEqual(expect.arrayContaining(['night', 'overcast']));
    expect(key('ArrowLeft')).toBe(true);
    await nextTick();
    expect(landscape()).not.toContain('night');
    await wrapper.get('[aria-label="上一段"]').trigger('click');
    expect(landscape()).toContain('guild-hall');
    expect(place()).not.toContain('旧水闸');
    expect(wrapper.emitted('send')).toBeUndefined();
  });

  it('重抽从指定的父楼取景，流式未完和取消都不会把另一条分支的背景留下', async () => {
    const { wrapper, turn, body } = fixture('出发。', false);
    const origin = { ...turn.history[0], presentation: { location: '冒险者公会大厅' } };
    const current = {
      ...floor('second', '今天留在码头。', 'first'),
      presentation: { location: '码头' },
    };
    const history = [origin, current];
    const scenery = () => wrapper.get('.novel-backdrop').classes();
    await wrapper.setProps({ turn: { ...turn, history } });
    expect(scenery()).toContain('freight-pier');
    await wrapper.setProps({
      isGenerating: true,
      turn: { ...turn, history, canCancel: true, draftParentId: 'first' },
      streamingText: '你走进学院区',
    });
    expect(body()).toContain('学院区');
    expect(scenery()).toContain('guild-hall');
    await wrapper.setProps({ streamingText: '你走进学院区。' });
    expect(scenery()).toContain('clocktower-west');
    await wrapper.setProps({ isGenerating: false, turn: { ...turn, history }, streamingText: '' });
    expect(body()).toContain('留在码头');
    expect(scenery()).toContain('freight-pier');
    await wrapper.setProps({
      turn: {
        ...turn,
        history: [origin, { ...current, id: 'another', presentation: { location: '河港区-旅馆' } }],
      },
    });
    expect(scenery()).toContain('inn-keys');
  });

  it('历史楼按对白和旁白点击，切换不重建输入栏，不回到首段或改楼层', async () => {
    const { wrapper, body, advance, toggle, turn } = fixture(
      '[旅人]{轻声}("这边。")\n\n风吹过窗子。<think>秘密</think>',
    );
    const bar = wrapper.getComponent(InputBar).element;
    expect(wrapper.get('.novel-byline strong').text()).toBe('旅人');
    expect(wrapper.get('.novel-mood').text()).toBe('轻声');
    expect(body()).toBe('这边。');
    expect(wrapper.find('.novel-standee img').exists()).toBe(false);
    await advance();
    expect(body()).toBe('风吹过窗子。');
    expect(wrapper.get('.novel-byline strong').text()).toBe('旁白');
    await toggle();
    expect(wrapper.get('.chat-messages').text()).toContain('这边。');
    expect(wrapper.get('.chat-messages').text()).toContain('风吹过窗子。');
    expect(wrapper.find('.novel-reader').exists()).toBe(false);
    expect(wrapper.getComponent(InputBar).element).toBe(bar);
    expect(wrapper.get<HTMLTextAreaElement>('textarea').element.value).toBe('尚未发送');
    await toggle();
    expect(body()).toBe('风吹过窗子。');
    expect(wrapper.getComponent(InputBar).element).toBe(bar);
    expect(wrapper.text()).not.toMatch(/秘密|原始内容/);
    expect(turn.interactiveProgression).toBe(true);
    expect(wrapper.emitted('send')).toBeUndefined();
  });

  it('返回原版后上方卡片陆续变高，保留同一段的位置，玩家滚动后立即让路', async ({
    onTestFinished,
  }) => {
    const { wrapper, toggle } = fixture('开头。\n\n正在看这里。\n\n还有下文。');
    const el = wrapper.get<HTMLElement>('.chat-messages').element;
    Object.defineProperties(el, { scrollHeight: { value: 3200 }, clientHeight: { value: 480 } });
    el.style.paddingTop = '24px';
    let above = 680;
    const bounds = vi
      .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
      .mockImplementation(function (this: HTMLElement) {
        if (this === el) return new DOMRect(0, 0, 600, 480);
        if (this.hasAttribute('data-floor')) return new DOMRect(0, -el.scrollTop, 600, 3000);
        // 上一段底部还在顶栏留白内，不能把它当作读者正在看的段落。
        if (this.tagName === 'P' && this.textContent === '开头。')
          return new DOMRect(0, -el.scrollTop, 600, 714);
        if (this.tagName === 'P' && this.textContent === '正在看这里。')
          return new DOMRect(0, above - el.scrollTop, 600, 240);
        return new DOMRect(0, -el.scrollTop, 600, 20);
      });
    let reflow: (() => void) | undefined;
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(private update: () => void) {}
        observe(target: HTMLElement) {
          if (target.hasAttribute('data-floor')) reflow = this.update;
        }
        disconnect() {
          if (reflow === this.update) reflow = undefined;
        }
      },
    );
    onTestFinished(() => {
      bounds.mockRestore();
      vi.unstubAllGlobals();
    });
    await toggle();
    await nextTick();
    el.scrollTop = 712;
    await wrapper.get('.chat-messages').trigger('scroll');
    await toggle();
    above = 400;
    await toggle();
    await nextTick();
    expect(wrapper.get('[data-floor]').classes()).toContain('bubble-row-settled');
    expect(el.scrollTop).toBe(432);
    above = 850;
    expect(reflow).toBeDefined();
    reflow?.();
    expect(el.scrollTop).toBe(882);
    el.scrollTop = 120;
    await wrapper.get('.chat-messages').trigger('scroll');
    expect(reflow).toBeUndefined();
    expect(el.scrollTop).toBe(120);
  });

  it('多段正则在对话栏只生成一个加固帧，原版与小说互斥，翻页不重跑替换', async () => {
    const { wrapper, advance, body, toggle } = fixture(
      '门口。\n\n<row>甲</row>\n\n<row>乙</row>\n\n屋内。',
      false,
      [pair],
    );
    expect(wrapper.find('iframe').exists()).toBe(false);
    await advance();
    await flushPromises();
    expect(wrapper.findAll('iframe')).toHaveLength(1);
    const frame = wrapper.get('.novel-lines').getComponent(BeautifierFrame);
    expect(frame.props()).toMatchObject({
      markup: '<strong>甲 / 乙</strong>',
      scripts: 'block',
      hardened: true,
      forwardContextMenu: false,
    });
    expect(frame.get('iframe').attributes('sandbox')).toBe('allow-scripts');
    await toggle();
    await flushPromises();
    expect(wrapper.findAll('iframe')).toHaveLength(1);
    expect(wrapper.get('.chat-messages').getComponent(BeautifierFrame).props('markup')).toBe(
      '<strong>甲 / 乙</strong>',
    );
    await toggle();
    await advance();
    expect(body()).toBe('屋内。');
    expect(wrapper.find('iframe').exists()).toBe(false);
  });

  it('工坊连续保存和回退仍停在原正文的卡片，普通本地操作照常显示', async () => {
    const { wrapper, turn, advance, body, toggle } = fixture(
      '门口。\n\n<row>甲</row>\n\n<row>乙</row>',
      false,
      [pair],
    );
    await advance();
    await flushPromises();
    const frame = () => wrapper.get('.novel-lines').getComponent(BeautifierFrame);
    expect(frame().props('messageId')).toBe('first');
    const entry = (id: string, parent: string) => ({
      ...floor(id, '已保存' + id, parent),
      kind: 'local' as const,
    });
    const a = entry('甲', 'first'),
      b = entry('乙', '甲');
    const change = (edits: (typeof a)[], keepReadingStory = !!edits.length) =>
      wrapper.setProps({
        turn: { ...turn, history: [...turn.history, ...edits], keepReadingStory },
      });
    for (const edits of [[a], [a, b], [a], []]) {
      await change(edits);
      expect(frame().props('messageId')).toBe('first');
      expect(frame().props('markup')).toBe('<strong>甲 / 乙</strong>');
      expect(body()).not.toContain('已保存');
      expect(wrapper.find('.novel-action-bar .rollback-test').exists()).toBe(true);
    }
    await change([a], false);
    expect(body()).toContain('已保存甲');
    expect(wrapper.find('iframe').exists()).toBe(false);
    await toggle();
    expect(wrapper.get('.chat-messages').text()).toContain('已保存甲');
  });
  it('开启推进也不会把跨节正则拆开，点击美化内容不推进到下一节', async () => {
    const { wrapper, begin, publish, body, advance, toggle } = fixture('旧楼。', true, [pair]);
    await begin();
    await publish('第一节。<beat/><row>甲</row><beat/><row>乙</row><beat/>末节。');
    expect(body()).toBe('第一节。');
    expect(wrapper.find('iframe').exists()).toBe(false);
    await advance();
    await flushPromises();
    const card = wrapper.get('.novel-lines').getComponent(BeautifierFrame);
    expect(card.props('markup')).toBe('<strong>甲 / 乙</strong>');
    await wrapper.get('.novel-rich').trigger('click');
    expect(wrapper.text()).not.toContain('末节。');
    await toggle();
    expect(wrapper.get('.staged-narrative').attributes('data-stage-revealed')).toBe('2');
    expect(wrapper.getComponent(BeautifierFrame).props('markup')).toBe('<strong>甲 / 乙</strong>');
    await toggle();
    await advance();
    expect(body()).toBe('末节。');
  });

  it('小说和原版交替推进只揭晓一节，回看不会写回进度，放完才显示选项', async () => {
    const { wrapper, body, forward, toggle, begin, publish } = fixture('开场。');
    await begin();
    await publish('第一节。<beat/>第二节。<beat/>第三节。<beat/>第四节。');
    expect(body()).toBe('第一节。');
    expect(wrapper.find('[title="可选行动"]').exists()).toBe(false);
    await forward();
    expect(body()).toBe('第二节。');
    await wrapper.get('[aria-label="上一段"]').trigger('click');
    expect(body()).toBe('第一节。');
    await toggle();
    expect(wrapper.get('.staged-narrative').attributes('data-stage-revealed')).toBe('2');
    expect(wrapper.text()).not.toMatch(/第三节|第四节/);
    await wrapper.get('.chat-messages').trigger('click');
    await toggle();
    expect(body()).toBe('第三节。');
    expect(wrapper.text()).not.toContain('第四节');
    await forward();
    expect(body()).toBe('第四节。');
    expect(wrapper.find('[title="可选行动"]').exists()).toBe(true);
    await forward();
    await nextTick();
    expect(wrapper.get('.options-popup').text()).toContain('向旅人问路');
    expect(wrapper.emitted('send')).toBeUndefined();
  });

  it('流式草稿在正式 history 先更新、忙碌状态后清的两拍中都不提前露出下一节', async () => {
    const { wrapper, body, advance, begin, publish, turn, toggle } = fixture('旧楼。');
    await begin();
    const text = '一'.repeat(132) + '已读第二页。<beat/>尚未读到。';
    await wrapper.setProps({ streamingText: text });
    expect(body()).not.toContain('尚未读到');
    await advance();
    expect(body()).toBe('已读第二页。');
    await publish(text, true);
    expect(body()).toBe('已读第二页。');
    await toggle();
    expect(wrapper.text()).not.toContain('尚未读到');
    expect(wrapper.find('.streaming-content').exists()).toBe(false);
    await toggle();
    await wrapper.setProps({
      isGenerating: false,
      streamingText: '',
      turn: { ...turn, history: [...turn.history, floor('second', text, 'first')] },
    });
    expect(body()).toBe('已读第二页。');
    await advance();
    expect(body()).toBe('尚未读到。');
  });

  it('正文改写、换支和流式重试均不串读，取消则返回之前的正式页', async () => {
    const { wrapper, turn, body, advance, begin } = fixture('旧楼甲。\n\n旧楼乙。');
    await advance();
    expect(body()).toBe('旧楼乙。');
    await begin();
    await wrapper.setProps({ streamingText: '初稿。<beat/>等待。' });
    expect(body()).toBe('初稿。');
    await wrapper.setProps({ streamingText: '重试。<beat/>等待。' });
    expect(body()).toBe('重试。');
    await wrapper.setProps({ turn, isGenerating: false, streamingText: '' });
    expect(body()).toBe('旧楼乙。');
    await wrapper.setProps({ turn: { ...turn, rewrites: { first: '修订。<nsfw>过滤我</nsfw>' } } });
    expect(body()).toBe('修订。');
    await wrapper.setProps({
      turn: { ...turn, history: [floor('sibling', '另一支。\n\n另一个结尾。')] },
    });
    expect(body()).toBe('另一支。');
  });

  it('未启用互动时定稿将多个预览段合成美化卡，不能按旧段号跳过它', async () => {
    const { wrapper, begin, publish, advance, body } = fixture('旧楼。', false, [
      { ...pair, pattern: '(初稿甲)\\s*(初稿乙)' },
    ]);
    const text = '初稿甲\n\n初稿乙\n\n最后一段。';
    await begin();
    await wrapper.setProps({ streamingText: text });
    await advance();
    expect(body()).toBe('初稿乙');
    await publish(text);
    expect(wrapper.getComponent(BeautifierFrame).props('markup')).toBe(
      '<strong>初稿甲 / 初稿乙</strong>',
    );
    await advance();
    expect(body()).toBe('最后一段。');
  });

  it('流式定稿保留相同的任务卡，当前正文不倒回卡片', async () => {
    const { wrapper, begin, publish, advance, body } = fixture('旧楼。', false);
    const text = '<task_info>已显示任务卡</task_info>\n\n读到这里。\n\n后文。';
    await begin();
    await wrapper.setProps({ streamingText: text });
    expect(wrapper.get('.novel-lines').text()).toContain('已显示任务卡');
    await advance();
    expect(body()).toBe('读到这里。');
    await publish(text);
    expect(body()).toBe('读到这里。');
  });

  it('未显示的流式尾段和未完成标签不进入对话栏，按 End 仍只看完整节', async () => {
    const { wrapper, begin, publish, body } = fixture('序章。');
    await begin();
    const text = '先读。<beat/>中段。<beat/>尚未写完';
    await wrapper.setProps({ streamingText: text });
    expect(body()).toBe('先读。');
    expect(key('End')).toBe(true);
    await nextTick();
    expect(body()).toBe('中段。');
    expect(wrapper.text()).not.toContain('尚未写完');
    await publish(text);
    expect(body()).toBe('尚未写完');
  });

  it('键盘与按钮各推进一次，隐藏、输入、自动暂停和长按回车不会误发行动', async () => {
    vi.useFakeTimers();
    const { wrapper, body, advance, toggle } = fixture('甲。\n\n乙。\n\n丙。');
    expect(key('Enter', window, { isComposing: true })).toBe(false);
    expect(key('h')).toBe(true);
    await nextTick();
    expect(wrapper.find('[aria-label="显示界面"]').exists()).toBe(true);
    await advance();
    expect(body()).toBe('甲。');
    await wrapper.get('[aria-label="自动"]').trigger('click');
    await vi.advanceTimersByTimeAsync(2800);
    expect(body()).toBe('乙。');
    await toggle();
    await vi.advanceTimersByTimeAsync(5000);
    await toggle();
    expect(body()).toBe('乙。');
    expect(key(' ')).toBe(true);
    await nextTick();
    expect(body()).toBe('丙。');
    await wrapper.get('.novel-write').trigger('click');
    const input = wrapper.get('textarea');
    expect(key(' ', input.element)).toBe(false);
    await input.trigger('keydown', { key: 'Enter', repeat: true });
    expect(wrapper.emitted('send')).toBeUndefined();
    await input.trigger('keydown', { key: 'Enter' });
    expect(wrapper.emitted('send')).toEqual([['尚未发送']]);
  });

  it('自动读完当前可见内容后仍能手动暂停，后续流入的新节不会被跳过', async () => {
    vi.useFakeTimers();
    const { wrapper, begin, body } = fixture('旧楼。');
    await begin();
    const text = '甲。<beat/>乙。<beat/>丙。';
    await wrapper.setProps({ streamingText: text });
    await wrapper.get('[aria-label="自动"]').trigger('click');
    await vi.advanceTimersByTimeAsync(3000);
    expect(body()).toBe('乙。');
    await wrapper.get('[aria-label="暂停"]').trigger('click');
    await wrapper.setProps({ streamingText: text + '<beat/>丁。' });
    await vi.advanceTimersByTimeAsync(5000);
    expect(body()).toBe('乙。');
    expect(wrapper.get('[aria-label="自动"]').attributes('aria-pressed')).toBe('false');
  });

  it('读到美化段时自动暂停，跳至末段也不触发发送', async () => {
    vi.useFakeTimers();
    const { wrapper, body } = fixture('停下。\n\n<row>前</row>\n\n<row>后</row>\n\n继续。', false, [
      pair,
    ]);
    await wrapper.get('[aria-label="自动"]').trigger('click');
    await vi.advanceTimersByTimeAsync(8000);
    expect(wrapper.findComponent(BeautifierFrame).exists()).toBe(true);
    expect(wrapper.get('[aria-label="自动"]').attributes('aria-pressed')).toBe('false');
    await wrapper.get('[aria-label="跳至末段"]').trigger('click');
    expect(body()).toBe('继续。');
    expect(wrapper.emitted('send')).toBeUndefined();
  });
});
