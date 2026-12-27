/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { defineComponent, h, nextTick, ref } from 'vue';
import * as definitions from '@engine/character/character-definitions';
import type { AssetMetaRecord, CharacterState } from '@engine/types/types';
import DialoguePortrait from '../../../../src/ui/components/game/DialoguePortrait.vue';
import { provideFloorUI, type FloorUI } from '../../../../src/ui/lib/floor-ui';
import { useAssetStore } from '../../../../src/ui/stores/asset-store';
import { useGameStore } from '../../../../src/ui/stores/game-store';

enableAutoUnmount(afterEach);
afterEach(() => {
  setActivePinia(undefined);
  vi.restoreAllMocks();
});

function asset(id: string, name: string, type: AssetMetaRecord['type'] = '头像'): AssetMetaRecord {
  return { id, name, type, ext: 'png', mime: 'image/png', bytes: 1, createdAt: 1, updatedAt: 1 };
}

function character(name: string, overrides: Partial<CharacterState> = {}): CharacterState {
  return { id: name, saveId: 'a', type: 'npc', name, ...overrides } as CharacterState;
}

function linked(id: string, saveId = 'a') {
  return character('小雪', {
    saveId,
    definition: {
      id,
      name: '小雪',
      profile: {},
      assets: [{ type: '头像', assetId: id }],
      past: [],
    },
  });
}

function setup() {
  const pinia = createPinia();
  const game = useGameStore(pinia);
  game.activeSaveId = 'a';
  const library = useAssetStore(pinia);
  const load = vi.spyOn(library, 'assetUrl').mockImplementation(async (id) => 'blob:' + id);
  const release = vi.spyOn(library, 'releaseAssetUrl').mockImplementation(() => {});
  const global = { plugins: [pinia] };
  return { game, library, load, release, global };
}

describe('DialoguePortrait', () => {
  it('无注入时独立显示首字，不借用其他应用的存档', () => {
    const { game, library, load } = setup();
    game.characters = [character('𠮷川')];
    library.assets = [asset('other', '𠮷川')];
    const wrapper = mount(DialoguePortrait, { props: { name: '𠮷川' } });
    expect(wrapper.text()).toBe('𠮷');
    expect(load).not.toHaveBeenCalled();
  });

  it('主角与 NPC 都优先显示头像，缺图时按立绘、立绘背景、首字降级', async () => {
    const { game, library, global } = setup();
    game.characters = [character('长歌', { type: 'player' }), character('小雪')];
    library.assets = [
      asset('hero', '长歌'),
      asset('bg', '小雪', '立绘bg'),
      asset('pose', '小雪', '立绘'),
    ];
    const wrapper = mount(DialoguePortrait, { props: { name: '长歌' }, global });
    await flushPromises();
    expect(wrapper.get('img').attributes('src')).toBe('blob:hero');
    await wrapper.setProps({ name: '小雪' });
    await flushPromises();
    expect(wrapper.get('img').attributes('src')).toBe('blob:pose');
    library.assets = [asset('bg', '小雪', '立绘bg'), asset('face', '小雪')];
    await flushPromises();
    expect(wrapper.get('img').attributes('src')).toBe('blob:face');
    library.assets = [asset('bg', '小雪', '立绘bg')];
    await flushPromises();
    expect(wrapper.get('img').attributes('src')).toBe('blob:bg');
    library.assets = [];
    await flushPromises();
    expect(wrapper.text()).toBe('小');
  });

  it('姓名相撞、身份未知或不完全匹配时，禁止按素材库人名猜测', async () => {
    const { game, library, global, load } = setup();
    game.characters = [character('小雪', { type: 'player' }), linked('npc'), character('客人 ')];
    library.assets = [
      asset('hero', '小雪'),
      asset('npc', '雪'),
      asset('guest', '客人'),
      asset('hidden', '陌生人'),
    ];
    const wrapper = mount(DialoguePortrait, { props: { name: '小雪' }, global });
    expect(wrapper.text()).toBe('小');
    await wrapper.setProps({ name: '陌生人' });
    expect(wrapper.text()).toBe('陌');
    await wrapper.setProps({ name: '客人' });
    expect(wrapper.text()).toBe('客');
    expect(load).not.toHaveBeenCalled();
  });

  it('多条台词只解析一次显式关联，第一条卸载后仍响应改绑', async () => {
    const { game, library, global } = setup();
    const resolve = vi.spyOn(definitions, 'characterAssetRows');
    library.assets = [asset('one', '别名一'), asset('two', '别名二')];
    game.characters = [linked('one')];
    const showFirst = ref(true);
    const wrapper = mount(
      () => [
        showFirst.value && h(DialoguePortrait, { name: '小雪', key: 'first' }),
        h(DialoguePortrait, { name: '小雪', key: 'second' }),
      ],
      { global },
    );
    await flushPromises();
    expect(wrapper.findAll('img')).toHaveLength(2);
    expect(resolve).toHaveBeenCalledTimes(1);
    showFirst.value = false;
    await nextTick();
    game.characters = [linked('two')];
    await flushPromises();
    expect(wrapper.get('img').attributes('src')).toBe('blob:two');
  });

  it('楼层以当前分支关联优先，切档期间和迟到的读取都不显示旧图', async () => {
    const { game, library, global, load, release } = setup();
    library.assets = [asset('wrong', '小雪'), asset('old', '旧关联'), asset('new', '新关联')];
    game.characters = [linked('old')];
    let complete!: (url: string) => void;
    load.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          complete = resolve;
        }),
    );
    const saveId = ref('a');
    const wrapper = mount(
      defineComponent({
        setup() {
          provideFloorUI({
            get saveId() {
              return saveId.value;
            },
          } as FloorUI);
          return () => h(DialoguePortrait, { name: '小雪' });
        },
      }),
      { global },
    );
    expect(load).toHaveBeenCalledWith('old');
    game.characters = [linked('new')];
    await flushPromises();
    expect(wrapper.get('img').attributes('src')).toBe('blob:new');
    complete('blob:old');
    await flushPromises();
    expect(wrapper.get('img').attributes('src')).toBe('blob:new');
    expect(release).toHaveBeenCalledWith('old');
    saveId.value = 'b';
    await nextTick();
    expect(wrapper.text()).toBe('小');
    expect(release).toHaveBeenCalledWith('new');
    game.characters = [linked('old', 'b')];
    await flushPromises();
    expect(wrapper.get('img').attributes('src')).toBe('blob:old');
  });
});
