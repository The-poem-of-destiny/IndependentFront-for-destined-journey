/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { background, installScenes, pixel } from '../../../helpers/novel-backgrounds';
import { installRuntimePack } from '@engine/content/pack-runtime';
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { defineComponent, h, nextTick } from 'vue';
import { provideFloorUI, type FloorUI } from '../../../../src/ui/lib/floor-ui';
import type { AssetMetaRecord, CharacterState } from '@engine/types/types';
import NovelBackdrop from '../../../../src/ui/components/game/NovelBackdrop.vue';
import NovelCastPortrait from '../../../../src/ui/components/game/NovelCastPortrait.vue';
import DialoguePortrait from '../../../../src/ui/components/game/DialoguePortrait.vue';
import { useAssetStore } from '../../../../src/ui/stores/asset-store';
import { useGameStore } from '../../../../src/ui/stores/game-store';
import { syncFxGate } from '../../../../src/ui/lib/fx-gate';
import { turnEntranceKey } from '../../../../src/ui/lib/turn-entrance';

enableAutoUnmount(afterEach);
beforeEach(() => installScenes());
afterEach(() => {
  installRuntimePack(undefined, false);
  setActivePinia(undefined);
  vi.restoreAllMocks();
});

function asset(
  id: string,
  name: string,
  type: AssetMetaRecord['type'] = '立绘vn',
): AssetMetaRecord {
  return { id, name, type, ext: 'png', mime: 'image/png', bytes: 1, createdAt: 1, updatedAt: 1 };
}

function character(name: string, overrides: Partial<CharacterState> = {}): CharacterState {
  return { id: name, saveId: 'a', type: 'npc', name, ...overrides } as CharacterState;
}

const props = { speaker: '旅人', location: '大厅', showPortrait: true };

function setup() {
  const pinia = createPinia();
  const game = useGameStore(pinia);
  game.activeSaveId = 'a';
  game.characters = [character('旅人', { type: 'player' }), character('向导')];
  const library = useAssetStore(pinia);
  const load = vi.spyOn(library, 'assetUrl').mockImplementation(async (id) => 'blob:' + id);
  const release = vi.spyOn(library, 'releaseAssetUrl').mockImplementation(() => {});
  return { game, library, load, release, global: { plugins: [pinia] } };
}

describe('视觉小说布景', () => {
  it('人物栏优先同名 VN 主图，移除后恢复原卡关联的普通头像', async () => {
    const { library, game, global } = setup();
    const card = character('向导', {
      definition: {
        id: 'guide',
        name: '向导',
        profile: {},
        past: [],
        assets: [{ type: '头像', assetId: 'face' }],
      },
    });
    game.characters = [card];
    library.assets = [
      asset('face', '别名', '头像'),
      asset('pose', '向导'),
      asset('vn', '向导', '头像vn'),
    ];
    const wrapper = mount(NovelCastPortrait, { props: { card }, global });
    await flushPromises();
    expect(wrapper.get('img').attributes('src')).toBe('blob:vn');
    library.assets = library.assets.filter((row) => row.id !== 'vn');
    await flushPromises();
    expect(wrapper.get('img').attributes('src')).toBe('blob:pose');
    library.assets = library.assets.filter((row) => row.id !== 'pose');
    await flushPromises();
    expect(wrapper.get('img').attributes('src')).toBe('blob:face');
  });

  it('只有室外背景受已知时间和天气影响，切换地点不重读同一幅立绘', async () => {
    const { library, global, load, release } = setup();
    library.assets = [asset('hero', '旅人')];
    const wrapper = mount(NovelBackdrop, {
      props: { ...props, location: '公会大厅', hour: 23, weather: '大雨' },
      global,
    });
    await flushPromises();
    const portrait = wrapper.get('.novel-standee').element;
    expect(wrapper.get('.novel-landscape').classes()).toEqual(['novel-landscape', 'guild-hall']);
    await wrapper.setProps({ location: '旧水闸' });
    expect(wrapper.get('.novel-landscape').classes()).toEqual(
      expect.arrayContaining(['canal-sluice', 'night', 'overcast']),
    );
    await wrapper.setProps({ location: '学院区', hour: 18, weather: '小雪' });
    expect(wrapper.get('.novel-landscape').classes()).toEqual(
      expect.arrayContaining(['clocktower-west', 'twilight', 'mist']),
    );
    await wrapper.setProps({ location: '旅店' });
    expect(wrapper.get('.novel-landscape').classes()).toEqual(['novel-landscape', 'inn-keys']);
    await wrapper.setProps({ location: '未知室内' });
    expect(wrapper.get('.novel-landscape').classes()).toEqual(['novel-landscape', 'neutral']);
    expect(wrapper.find('.novel-landscape img').exists()).toBe(false);
    expect(wrapper.get('.novel-standee').element).toBe(portrait);
    expect(load).toHaveBeenCalledTimes(1);
    expect(release).not.toHaveBeenCalled();
  });
  it('只按地点选择当前内容包的布景，无存档时不借用其他应用的图', () => {
    const { library, load } = setup();
    library.assets = [asset('hero', '旅人')];
    const wrapper = mount(NovelBackdrop, { props: { ...props, location: '城外·码头' } });
    expect(wrapper.classes()).toContain('freight-pier');
    expect(wrapper.attributes('aria-hidden')).toBe('true');
    expect(wrapper.get('.novel-landscape img').attributes('src')).toBe(
      'data:image/webp;base64,' + pixel,
    );
    expect(wrapper.find('.novel-standee').exists()).toBe(false);
    expect(load).not.toHaveBeenCalled();
  });

  it('只挂载当前背景并应用竖屏取景，同一布景切换天气不重新读图', async () => {
    const wrapper = mount(NovelBackdrop, {
      props: { ...props, location: '时钟塔城', showPortrait: false },
    });
    const picture = () => wrapper.get<HTMLImageElement>('.novel-landscape img');
    const first = picture().element;
    expect(wrapper.findAll('img')).toHaveLength(1);
    expect(first.getAttribute('src')).toBe('data:image/webp;base64,' + pixel);
    expect(first.style.getPropertyValue('--portrait-x')).toBe('63%');
    await picture().trigger('load');
    await wrapper.setProps({ location: '学院区', weather: '浓雾' });
    expect(picture().element).toBe(first);
    expect(picture().classes()).toContain('ready');
    expect(wrapper.get('.novel-landscape').classes()).toContain('mist');
    await wrapper.setProps({ location: '河港区-分驻所大厅' });
    expect(wrapper.findAll('img')).toHaveLength(1);
    expect(picture().element.style.getPropertyValue('--portrait-x')).toBe('78%');
    expect(picture().element).not.toBe(first);
    expect(wrapper.get('.novel-landscape').classes()).not.toContain('mist');
  });

  it('解码后才显示背景，快速换景忽略旧图的解码结果，当前图解码失败回退到星盘', async () => {
    const wrapper = mount(NovelBackdrop, {
      props: { ...props, location: '公会大厅', showPortrait: false },
    });
    const picture = () => wrapper.get<HTMLImageElement>('.novel-landscape img');
    let finish!: () => void;
    picture().element.decode = () =>
      new Promise<void>((resolve) => {
        finish = resolve;
      });
    await picture().trigger('load');
    expect(picture().classes()).not.toContain('ready');
    await wrapper.setProps({ location: '石板街' });
    finish();
    await flushPromises();
    expect(picture().classes()).not.toContain('ready');
    picture().element.decode = () => Promise.resolve();
    await picture().trigger('load');
    await flushPromises();
    expect(picture().classes()).toContain('ready');
    await wrapper.setProps({ location: '旧水闸' });
    picture().element.decode = () => Promise.reject(new Error('解码失败'));
    await picture().trigger('load');
    await flushPromises();
    expect(wrapper.classes()).toContain('neutral');
    expect(wrapper.find('.novel-landscape img').exists()).toBe(false);
  });

  it('快速回翻时旧节点的事件不生效，加载失败使用星盘，再次到达重试', async () => {
    const wrapper = mount(NovelBackdrop, {
      props: { ...props, location: '旧水闸', showPortrait: false, hour: 23 },
    });
    const picture = () => wrapper.get('.novel-landscape img');
    const stale = picture();
    await wrapper.setProps({ location: '旅店' });
    const slow = picture();
    await wrapper.setProps({ location: '旧水闸' });
    expect(picture().element).not.toBe(stale.element);
    await stale.trigger('error');
    await slow.trigger('load');
    expect(picture().classes()).not.toContain('ready');
    await picture().trigger('load');
    expect(picture().classes()).toContain('ready');
    await wrapper.setProps({ location: '河岸' });
    await picture().trigger('error');
    expect(wrapper.classes()).toContain('neutral');
    expect(wrapper.get('.novel-landscape').classes()).toEqual(['novel-landscape', 'neutral']);
    expect(wrapper.find('.novel-landscape img').exists()).toBe(false);
    await wrapper.setProps({ location: '旧水闸' });
    await wrapper.setProps({ location: '河岸' });
    await picture().trigger('load');
    expect(wrapper.classes()).toContain('river-levee');
    expect(picture().classes()).toContain('ready');
  });

  it('同名换包重试已失败的图片，锁定后不保留过渡中的图片', async () => {
    const wrapper = mount(NovelBackdrop, {
      props: { ...props, location: '公会大厅', showPortrait: false },
      global: { stubs: { transition: false } },
    });
    const picture = () => wrapper.get<HTMLImageElement>('.novel-landscape img');
    const first = picture().element;
    await picture().trigger('error');
    expect(wrapper.find('img').exists()).toBe(false);
    installScenes([background('guild-hall', '新大厅', 38), background('inn-room', '旅馆客房')]);
    await nextTick();
    expect(picture().element).not.toBe(first);
    expect(picture().element.style.getPropertyValue('--portrait-x')).toBe('38%');
    await picture().trigger('load');
    await wrapper.setProps({ location: '旅馆客房' });
    installRuntimePack(undefined, true);
    await nextTick();
    expect(wrapper.findAll('img')).toHaveLength(0);
    expect(wrapper.classes()).toContain('neutral');
  });

  it('楼层主角的对白与舞台使用建档时采用的图，缺图或重名时不借用同名素材', async () => {
    const { game, library, global } = setup();
    const key = '主角-' + crypto.randomUUID();
    library.assets = [asset('other', '旅人'), asset('chosen', key), asset('face', key, '头像')];
    const wrapper = mount(
      defineComponent({
        setup() {
          provideFloorUI({ saveId: 'a', creation: { playerPortraitKey: key } } as FloorUI);
          return () => [h(DialoguePortrait, { name: props.speaker }), h(NovelBackdrop, props)];
        },
      }),
      { global },
    );
    await flushPromises();
    expect(wrapper.get('.dialogue-portrait img').attributes('src')).toBe('blob:face');
    expect(wrapper.get('.novel-standee img').attributes('src')).toBe('blob:chosen');
    expect(wrapper.get('.novel-standee img').attributes('alt')).toBe('旅人');
    library.assets = [asset('other', '旅人')];
    await flushPromises();
    expect(wrapper.find('img').exists()).toBe(false);
    library.assets = [asset('chosen', key)];
    game.characters.push(character('旅人'));
    await flushPromises();
    expect(wrapper.find('img').exists()).toBe(false);
  });

  it('普通对白和舞台共用同一名册，各自优先使用已关联的本地头像或立绘', async () => {
    const { game, library, global } = setup();
    game.characters = [
      character('旅人', {
        definition: {
          id: 'linked',
          name: '旅人',
          profile: {},
          past: [],
          assets: [
            { type: '头像', assetId: 'face' },
            { type: '立绘bg', assetId: 'frame' },
            { type: '立绘', assetId: 'regular' },
            { type: '立绘vn', assetId: 'pose' },
          ],
        },
      }),
    ];
    library.assets = [
      asset('face', '别名', '头像'),
      asset('frame', '别名', '立绘bg'),
      asset('regular', '别名', '立绘'),
      asset('pose', '别名'),
      asset('fallback', '旅人'),
    ];
    const wrapper = mount(
      () => [h(DialoguePortrait, { name: props.speaker }), h(NovelBackdrop, props)],
      { global },
    );
    await flushPromises();
    expect(wrapper.get('.dialogue-portrait img').attributes('src')).toBe('blob:face');
    expect(wrapper.get('.novel-standee img').attributes('src')).toBe('blob:pose');
    library.assets = library.assets.filter((entry) => entry.id !== 'pose');
    await flushPromises();
    expect(wrapper.get('.novel-standee img').attributes('src')).toBe('blob:fallback');
  });

  it('只拿主角本地立绘，关图、空名、重名、名册外以及只有头像或带背景人像时不显示', async () => {
    const { game, library, global, load, release } = setup();
    library.assets = [
      asset('hero', '旅人'),
      asset('face', '向导', '头像'),
      asset('ordinary', '向导', '立绘'),
      asset('vn-face', '向导', '头像vn'),
      asset('vn-frame', '向导', '立绘bgvn'),
      asset('frame', '向导', '立绘bg'),
      asset('other', '路人'),
    ];
    const wrapper = mount(NovelBackdrop, { props, global });
    await flushPromises();
    expect(wrapper.get('img').attributes('src')).toBe('blob:hero');
    await wrapper.setProps({ showPortrait: false });
    expect(release).toHaveBeenCalledWith('hero');
    expect(wrapper.find('img').exists()).toBe(false);
    game.characters.push(character('旅人'));
    for (const speaker of ['', '旅人', '向导', '路人']) {
      await wrapper.setProps({ showPortrait: true, speaker });
      await flushPromises();
      expect(wrapper.find('img, video').exists()).toBe(false);
    }
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('未入册的初见角色只取同名本地立绘，加载后才提供档案入口，隐藏或移除素材后失效', async () => {
    const { game, library, global, load } = setup();
    library.assets = [asset('cover', '来者', '立绘bg'), asset('pose', '来者')];
    const card = { name: '来者', tier: 4 };
    const wrapper = mount(NovelBackdrop, {
      props: { ...props, card, speaker: card.name, interactive: true },
      global,
    });
    await flushPromises();
    expect(load).toHaveBeenCalledExactlyOnceWith('pose');
    expect(wrapper.find('button').exists()).toBe(false);
    const image = wrapper.get('.novel-standee img');
    await image.trigger('load');
    expect(wrapper.attributes('aria-hidden')).toBeUndefined();
    expect(wrapper.get('.novel-standee').attributes('style')).toContain(
      'var(--theme-quality-epic)',
    );
    await wrapper.get('button[aria-label="查看来者的角色档案"]').trigger('click');
    expect(wrapper.emitted('inspect')).toHaveLength(1);
    await wrapper.setProps({ interactive: false });
    expect(wrapper.find('button').exists()).toBe(false);
    expect(wrapper.attributes('aria-hidden')).toBe('true');
    await wrapper.setProps({ interactive: true });
    await image.trigger('error');
    expect(wrapper.find('button').exists()).toBe(false);
    await image.trigger('load');
    library.assets = [asset('cover', '来者', '立绘bg')];
    await flushPromises();
    expect(wrapper.find('img,button').exists()).toBe(false);
    library.assets = [asset('pose', '来者')];
    game.characters.push(character('来者'), character('来者'));
    await flushPromises();
    expect(wrapper.find('.novel-standee').exists()).toBe(false);
  });

  it('按当前取景和透明像素命中立绘，留白继续推进，关特效不影响档案交互', async ({
    onTestFinished,
  }) => {
    const { library, global } = setup();
    library.assets = [asset('guide', '向导')];
    const read = vi.fn((_x: number, _y: number, w: number, h: number) => {
      const data = new Uint8ClampedArray(w * h * 4);
      // 模拟上半身可见、下半幅完全透明。
      data.fill(255, 0, w * h * 2);
      return { data };
    });
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      drawImage: vi.fn(),
      getImageData: read,
    } as unknown as CanvasRenderingContext2D);
    syncFxGate(true);
    onTestFinished(() => {
      syncFxGate(false);
    });
    const profileFor = vi.fn(() => ({ tierColor: '#abc' }));
    const wrapper = mount(NovelBackdrop, {
      props: {
        ...props,
        card: { name: '向导' },
        speaker: '向导',
        interactive: true,
        messageId: 'story',
      },
      global: { ...global, provide: { [turnEntranceKey]: { profileFor, open: vi.fn() } } },
    });
    const advance = vi.fn();
    wrapper.element.addEventListener('click', advance);
    await flushPromises();
    const image = wrapper.get<HTMLImageElement>('.novel-standee img');
    Object.defineProperties(image.element, {
      naturalWidth: { value: 100 },
      naturalHeight: { value: 200 },
    });
    const bounds = vi
      .spyOn(image.element, 'getBoundingClientRect')
      .mockReturnValue(new DOMRect(120, 10, 300, 200));
    await image.trigger('load');
    const standee = wrapper.get('.novel-standee');
    expect(profileFor).toHaveBeenCalledWith('story', '向导');
    expect(standee.attributes('style')).toContain('#abc');
    await standee.trigger('click', { clientX: 150, clientY: 40 });
    await standee.trigger('click', { clientX: 270, clientY: 135 });
    expect(advance).toHaveBeenCalledTimes(2);
    expect(wrapper.emitted('inspect')).toBeUndefined();
    const hit = { clientX: 270, clientY: 50 };
    await standee.trigger('mousemove', hit);
    expect(standee.classes()).toContain('hovered');
    await standee.trigger('click', hit);
    expect(wrapper.emitted('inspect')).toHaveLength(1);
    expect(advance).toHaveBeenCalledTimes(2);
    syncFxGate(false);
    await standee.trigger('mousemove', hit);
    expect(standee.classes()).not.toContain('hovered');
    bounds.mockReturnValue(new DOMRect(0, 0, 100, 500));
    await standee.trigger('click', hit);
    await standee.trigger('click', { clientX: 50, clientY: 330 });
    await standee.trigger('click', { clientX: 50, clientY: 55 });
    expect(advance).toHaveBeenCalledTimes(4);
    expect(wrapper.emitted('inspect')).toHaveLength(2);
    expect(read).toHaveBeenCalledTimes(1);
  });

  it('切换时立即卸下旧图，迟到的结果只归还引用，解码失败后保留布景', async () => {
    const { game, library, global, load, release } = setup();
    library.assets = [asset('hero', '旅人'), asset('guide', '向导')];
    const wrapper = mount(NovelBackdrop, { props, global });
    await flushPromises();
    await wrapper.get('img').trigger('load');
    expect(wrapper.get('.novel-standee').classes()).toContain('loaded');
    let complete!: (url: string) => void;
    load.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          complete = resolve;
        }),
    );
    await wrapper.setProps({ speaker: '向导' });
    expect(wrapper.find('img').exists()).toBe(false);
    expect(release).toHaveBeenCalledWith('hero');
    await wrapper.setProps({ speaker: '旅人' });
    complete('blob:guide');
    await flushPromises();
    expect(release).toHaveBeenCalledWith('guide');
    expect(wrapper.get('img').attributes('src')).toBe('blob:hero');
    await wrapper.get('img').trigger('error');
    expect(wrapper.get('.novel-standee').classes()).not.toContain('loaded');
    game.activeSaveId = 'b';
    await nextTick();
    expect(wrapper.find('img').exists()).toBe(false);
  });

  it('外部链接不作图片地址，缺少本地字节时不联网补图', async () => {
    const { game, library, global, load } = setup();
    const remote = 'https://example.invalid/asset.png';
    const request = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('禁止联网'));
    game.characters = [
      character('旅人', {
        definition: {
          id: 'remote',
          name: '旅人',
          profile: {},
          past: [],
          assets: [{ type: '立绘', url: remote }],
        },
      }),
    ];
    library.assets = [asset('missing', '旅人')];
    load.mockResolvedValue(null);
    const wrapper = mount(NovelBackdrop, { props: { ...props, location: remote }, global });
    await flushPromises();
    expect(load).toHaveBeenCalledWith('missing');
    expect(wrapper.html()).not.toContain(remote);
    expect(wrapper.find('img').exists()).toBe(false);
    expect(request).not.toHaveBeenCalled();
  });
});
