// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { enableAutoUnmount, mount } from '@vue/test-utils';
import { createPinia } from 'pinia';
import { nextTick } from 'vue';
import { ASSET_TYPE_AVATAR_CHAIN } from '@engine/assets/asset-resolve';
import NovelCast from '@ui/components/game/NovelCast.vue';
import { syncFxGate } from '@ui/lib/fx-gate';
import { cardCharacter, parseTurnCharacterCard } from '@ui/lib/turn-character-card';
import { turnEntranceKey } from '@ui/lib/turn-entrance';

const media = vi.hoisted(() => ({
  local: vi.fn(),
  url: null as string | null,
  remote: null as string | null,
  retry: vi.fn(),
}));
vi.mock('@ui/composables/useAssetImage', () => ({
  useAssetImage: (name: () => string, chain: readonly string[]) => {
    media.local(name(), chain);
    return {
      row: { value: media.url ? { type: '头像' } : null },
      url: { value: media.url },
      isVideo: { value: false },
    };
  },
}));
vi.mock('@ui/lib/turn-visual-profile', () => ({
  useTurnPortrait: (_profile: unknown, _name: unknown, fallback: () => boolean) => ({
    url: {
      get value() {
        return fallback() ? media.remote : null;
      },
    },
    isVideo: { value: false },
    retry: media.retry,
  }),
}));
vi.mock('@ui/stores/game-store', () => ({ useGameStore: () => ({ characters: [] }) }));
vi.mock('@ui/stores/asset-store', () => ({ useAssetStore: () => ({ assets: [] }) }));

enableAutoUnmount(afterEach);
afterEach(() => {
  syncFxGate(false);
  vi.restoreAllMocks();
  media.local.mockClear();
  media.retry.mockClear();
  media.url = media.remote = null;
});

const first = parseTurnCharacterCard('姓名: 旅人\n生命层级: 第四层级\n等级: 12')!;
const second = {
  ...cardCharacter(parseTurnCharacterCard('姓名: 信使')!),
  tier: 5,
  tierName: '普通',
};
function render(collapsed = false) {
  const profileFor = vi.fn(() => ({ tierColor: '#aabbcc' }));
  const wrapper = mount(NovelCast, {
    attachTo: document.body,
    props: { cards: [first, second], active: first.name, collapsed, messageId: 'm1' },
    global: {
      plugins: [createPinia()],
      provide: { [turnEntranceKey]: { profileFor, open: vi.fn() } },
    },
  });
  return { wrapper, profileFor };
}
describe('视觉小说人物栏', () => {
  it('激活当前角色，无图仍能从首字查看当时的资料，名册人物不读取初见快照', async () => {
    const { wrapper, profileFor } = render();
    expect(wrapper.get('.active').attributes('data-name')).toBe(first.name);
    expect(wrapper.get('.active .cast-name').text()).toBe(first.name);
    expect(wrapper.get('.active .cast-portrait').text()).toBe('旅');
    expect(wrapper.get('.active .cast-label').text()).toContain('史诗 · Lv. 12');
    expect(profileFor).toHaveBeenCalledWith('m1', first.name);
    expect(profileFor).not.toHaveBeenCalledWith('m1', second.name);
    expect(wrapper.get('.active .cast-portrait').attributes('style')).toContain('#aabbcc');
    await wrapper.setProps({ origins: new Map([[first.name, 'earlier']]) });
    expect(profileFor).toHaveBeenCalledWith('earlier', first.name);
    await wrapper.get('.active').trigger('click');
    await wrapper.setProps({ active: second.name });
    expect(wrapper.get('.active .cast-label').text()).toContain('传说');
    await wrapper.get('.active').trigger('click');
    expect(wrapper.emitted('open')).toEqual([[first], [second]]);
    await wrapper.get('.cast-toggle').trigger('click');
    expect(wrapper.emitted('update:collapsed')).toEqual([[true]]);
    await wrapper.setProps({ collapsed: true });
    expect(wrapper.get('.cast-list').attributes()).toHaveProperty('inert');
    await wrapper.setProps({ cards: [] });
    expect(wrapper.find('.novel-cast').exists()).toBe(false);
  });
  it('可从空的在场名单切到不在场名单，常显姓名，打开完整资料后仍可切回', async () => {
    const { wrapper } = render();
    const absent = { ...second, name: '阿德里安娜·德·维尔纳' };
    await wrapper.setProps({ cards: [], absent: [absent] });
    expect(wrapper.get('.cast-switch').text()).toBe('在场');
    expect(wrapper.get('.cast-empty').text()).toBe('暂无人物');
    await wrapper.get('.cast-switch').trigger('click');
    expect(wrapper.emitted('switch')).toHaveLength(1);
    expect(wrapper.get('.cast-switch').text()).toBe('不在场');
    expect(wrapper.get('.cast-name').text()).toBe(absent.name);
    expect(wrapper.get('.cast-label').text()).toContain(absent.name);
    expect(wrapper.get('.cast-label').text()).toContain('传说');
    await wrapper.get('.cast-member').trigger('click');
    expect(wrapper.emitted('open')).toEqual([[absent]]);
    await wrapper.setProps({ cards: [first], absent: [] });
    expect(wrapper.find('.cast-empty').exists()).toBe(true);
    await wrapper.get('.cast-switch').trigger('click');
    expect(wrapper.get('.cast-name').text()).toBe(first.name);
    await wrapper.setProps({ collapsed: true });
    expect(wrapper.find('.cast-switch').exists()).toBe(false);
    expect(wrapper.get('.cast-toggle').attributes('aria-expanded')).toBe('false');
  });
  it('初见收拢先切回在场名单，关闭特效时也能看到人物姓名', async () => {
    syncFxGate(false);
    const { wrapper } = render();
    await wrapper.setProps({ cards: [first], absent: [second] });
    await wrapper.get('.cast-switch').trigger('click');
    expect(wrapper.get('.cast-name').text()).toBe(second.name);
    await wrapper.vm.land(first.name, new DOMRect(200, 190, 360, 540));
    expect(wrapper.emitted('switch')).toHaveLength(1);
    expect(wrapper.get('.cast-switch').text()).toBe('在场');
    expect(wrapper.get('.active .cast-name').text()).toBe(first.name);
    await wrapper.vm.land(second.name, new DOMRect(200, 190, 360, 540));
    expect(wrapper.get('.cast-switch').text()).toBe('不在场');
    expect(wrapper.get('.cast-name').text()).toBe(second.name);
    expect(document.querySelector('.cast-flyer')).toBeNull();
  });
  it('使用本地头像链，解码失败才向原卡取图，远端失败按已有机制重试', async () => {
    media.url = 'blob:local';
    media.remote = 'blob:remote';
    const { wrapper } = render();
    expect(media.local).toHaveBeenCalledWith(first.name, ASSET_TYPE_AVATAR_CHAIN);
    const img = wrapper.get('.active img');
    expect(img.attributes('src')).toBe('blob:local');
    await img.trigger('error');
    expect(img.attributes('src')).toBe('blob:remote');
    await img.trigger('error');
    expect(media.retry).toHaveBeenCalledTimes(1);
  });
  it('落点使用原头像，折叠时先展开，切页、特效关闭及卸载均清理飞行节点', async () => {
    syncFxGate(true);
    const { wrapper } = render(true);
    const slot = wrapper.get('.active');
    const token = slot.get('.cast-portrait').element;
    vi.spyOn(slot.get('.cast-badge').element, 'getBoundingClientRect').mockReturnValue(
      new DOMRect(760, 320, 64, 64),
    );
    async function land() {
      const landing = wrapper.vm.land(first.name, new DOMRect(200, 190, 360, 540));
      if (wrapper.props('collapsed')) await wrapper.setProps({ collapsed: false });
      await landing;
      await nextTick();
    }
    const flyer = () => document.querySelector('.cast-flyer');
    await land();
    expect(wrapper.emitted('update:collapsed')).toEqual([[false]]);
    expect(flyer()).toBe(token);
    flyer()!.dispatchEvent(new Event('animationend'));
    await nextTick();
    expect(flyer()).toBeNull();
    expect(slot.get('.cast-portrait').element).toBe(token);
    await land();
    await wrapper.setProps({ messageId: 'm2' });
    expect(flyer()).toBeNull();
    await land();
    syncFxGate(false);
    await nextTick();
    expect(flyer()).toBeNull();
    await land();
    expect(flyer()).toBeNull();
    syncFxGate(true);
    await land();
    expect(flyer()).toBe(token);
    wrapper.unmount();
    expect(flyer()).toBeNull();
  });
});
