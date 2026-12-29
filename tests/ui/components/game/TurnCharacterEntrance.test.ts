// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { enableAutoUnmount, mount } from '@vue/test-utils';
import { nextTick } from 'vue';
import TurnCharacterEntrance from '@ui/components/game/TurnCharacterEntrance.vue';
import { syncFxGate } from '@ui/lib/fx-gate';
import { hasOpenDialog } from '@ui/lib/modal-focus';
import { parseTurnCharacterCard } from '@ui/lib/turn-character-card';

enableAutoUnmount(afterEach);
afterEach(() => {
  syncFxGate(false);
  vi.useRealTimers();
  document.body.replaceChildren();
});

const card = {
  ...parseTurnCharacterCard('姓名: 测试旅人')!,
  race: '人类',
  identity: ['旅人'],
  occupation: ['剑士'],
  tier: 4,
  level: 16,
  attributes: { str: 12, dex: 0 },
  hp: 100,
  mp: 0,
  entranceQuote: '原始台词',
};

describe('原卡登场卡', () => {
  it('使用角色配色和台词，属性、资源区分未知与零', () => {
    const wrapper = mount(TurnCharacterEntrance, {
      props: { card, raceColor: '#A9DBC3', tierColor: '#B7D9E8', entranceQuote: '档案台词' },
    });
    expect(wrapper.attributes('style')).toContain('--race: #A9DBC3');
    expect(wrapper.attributes('style')).toContain('--tier: #B7D9E8');
    expect(wrapper.get('.quote').text()).toBe('档案台词');
    expect(wrapper.get('.text-only .level-badge').text()).toContain('16');
    expect(wrapper.get('.ill-level').text()).toContain('第四层级');
    expect(wrapper.findAll('.ill-flags b').map((b) => b.text())).toEqual([
      '12',
      '0',
      '—',
      '—',
      '—',
    ]);
    expect(wrapper.findAll('.ill-pools b').map((b) => b.text())).toEqual(['100', '0', '—']);
  });
  it('缺资料时不虚构属性、等级和台词，拒绝非颜色表达式', () => {
    const wrapper = mount(TurnCharacterEntrance, {
      props: {
        card: parseTurnCharacterCard('姓名: 无名旅人')!,
        raceColor: 'url(unknown)',
        tierColor: 'var(--invalid)',
      },
    });
    expect(wrapper.attributes('style')).not.toMatch(/url|invalid/);
    expect(wrapper.get('.portrait-initials').text()).toBe('无');
    expect(wrapper.find('.ill-stat, .ill-line, .ill-level').exists()).toBe(false);
  });
  it('立绘失效后显示居中等级徽章，新的本地视频到达时可恢复', async () => {
    const wrapper = mount(TurnCharacterEntrance, { props: { card, portraitUrl: 'blob:portrait' } });
    expect(wrapper.get('img').attributes('src')).toBe('blob:portrait');
    await wrapper.get('img').trigger('error');
    expect(wrapper.emitted('portrait-error')).toHaveLength(1);
    expect(wrapper.get('.text-only .level-badge').text()).toContain('16');
    await wrapper.setProps({ portraitUrl: 'blob:video', portraitIsVideo: true });
    expect(wrapper.get('video').attributes('src')).toBe('blob:video');
    expect(wrapper.find('.text-only, .level-badge').exists()).toBe(false);
  });
  it('五个快捷入口与立绘只发查看事件，台词可用 Esc 收起，不向聊天流冒泡推进', async () => {
    const host = document.createElement('div');
    const advance = vi.fn();
    host.addEventListener('click', advance);
    document.body.appendChild(host);
    const wrapper = mount(TurnCharacterEntrance, { props: { card }, attachTo: host });
    for (const b of wrapper.findAll('.ill-nav button')) await b.trigger('click');
    await wrapper.get('.open-profile').trigger('click');
    expect(wrapper.emitted('view')).toEqual([
      ['profile'],
      ['status'],
      ['equipment'],
      ['skills'],
      ['bag'],
      ['profile'],
    ]);
    await wrapper.get('.ill-line').trigger('click');
    expect(wrapper.get('[role=dialog]').text()).toContain('原始台词');
    expect(hasOpenDialog()).toBe(true);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    await nextTick();
    expect(hasOpenDialog()).toBe(false);
    expect(wrapper.find('[role=dialog]').exists()).toBe(false);
    expect(advance).not.toHaveBeenCalled();
  });
  it('快进、静态读档和系统动效闸门都不重播，粒子按时清理', async () => {
    vi.useFakeTimers();
    syncFxGate(true);
    const wrapper = mount(TurnCharacterEntrance, { props: { card, animate: true } });
    expect(wrapper.findAll('.fleck')).toHaveLength(31);
    await wrapper.setProps({ animate: false });
    expect(wrapper.find('.glint').exists()).toBe(false);
    await wrapper.setProps({ animate: true });
    expect(wrapper.classes()).not.toContain('is-drawing');
    const fresh = mount(TurnCharacterEntrance, { props: { card, animate: true } });
    await vi.advanceTimersByTimeAsync(1900);
    expect(fresh.find('.fleck').exists()).toBe(false);
    const interrupted = mount(TurnCharacterEntrance, { props: { card, animate: true } });
    syncFxGate(false);
    await nextTick();
    expect(interrupted.classes()).not.toContain('is-drawing');
    const off = mount(TurnCharacterEntrance, { props: { card, animate: true } });
    expect(off.classes()).not.toContain('is-drawing');
    syncFxGate(true);
    await nextTick();
    expect(off.classes()).not.toContain('is-drawing');
    expect(mount(TurnCharacterEntrance, { props: { card } }).classes()).not.toContain('is-drawing');
  });
});
