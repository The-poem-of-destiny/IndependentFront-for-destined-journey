/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { h, nextTick } from 'vue';
import type { AssetMetaRecord, CharacterState } from '@engine/types/types';
import NovelBackdrop from '../../../../src/ui/components/game/NovelBackdrop.vue';
import DialoguePortrait from '../../../../src/ui/components/game/DialoguePortrait.vue';
import { useAssetStore } from '../../../../src/ui/stores/asset-store';
import { useGameStore } from '../../../../src/ui/stores/game-store';

enableAutoUnmount(afterEach);
afterEach(() => {
  setActivePinia(undefined);
  vi.restoreAllMocks();
});

function asset(id: string, name: string, type: AssetMetaRecord['type'] = '立绘'): AssetMetaRecord {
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
  it('只按地点选择内置布景，无存档时不借用其他应用的图', () => {
    const { library, load } = setup();
    library.assets = [asset('hero', '旅人')];
    const wrapper = mount(NovelBackdrop, { props: { ...props, location: '城外·码头' } });
    expect(wrapper.classes()).toContain('waterside');
    expect(wrapper.attributes('aria-hidden')).toBe('true');
    expect(wrapper.find('img').exists()).toBe(false);
    expect(load).not.toHaveBeenCalled();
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
            { type: '立绘', assetId: 'pose' },
          ],
        },
      }),
    ];
    library.assets = [
      asset('face', '别名', '头像'),
      asset('frame', '别名', '立绘bg'),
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
