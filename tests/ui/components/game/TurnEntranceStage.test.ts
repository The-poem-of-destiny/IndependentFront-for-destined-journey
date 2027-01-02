// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { enableAutoUnmount, mount } from '@vue/test-utils';
import { nextTick } from 'vue';
import { createPinia } from 'pinia';
import TurnEntranceStage from '@ui/components/game/TurnEntranceStage.vue';
import { syncFxGate } from '@ui/lib/fx-gate';
import { hasOpenDialog } from '@ui/lib/modal-focus';
import { parseTurnCharacterCard } from '@ui/lib/turn-character-card';
import { turnEntranceKey } from '@ui/lib/turn-entrance';

const asset = vi.hoisted(() => ({ url: { value: null as string | null } }));
vi.mock('@ui/composables/useAssetImage', () => ({
  useAssetImage: () => ({ ...asset, row: { value: null }, isVideo: { value: false } }),
}));
vi.mock('@ui/stores/asset-store', () => ({ useAssetStore: () => ({ assets: [] }) }));
vi.mock('@ui/stores/game-store', () => ({ useGameStore: () => ({ characters: [] }) }));

enableAutoUnmount(afterEach);
afterEach(() => {
  syncFxGate(false);
  vi.restoreAllMocks();
  vi.useRealTimers();
  asset.url.value = null;
  document.body.replaceChildren();
});

function show(fx = true) {
  vi.useFakeTimers();
  syncFxGate(fx);
  const open = vi.fn();
  const arrive = vi.fn();
  const profileFor = vi.fn(() => ({ tierColor: '#AB12CD' }));
  const card = { ...parseTurnCharacterCard('姓名: 旅人')!, entranceQuote: '旅途愉快。' };
  const wrapper = mount(TurnEntranceStage, {
    props: { card, messageId: 'm1' },
    global: {
      plugins: [createPinia()],
      provide: { [turnEntranceKey]: { open, arrive, profileFor } },
    },
  });
  const stage = document.querySelector<HTMLElement>('.entrance-stage')!;
  const next = stage.querySelector<HTMLButtonElement>('.stage-next')!;
  const landing = stage.querySelector<HTMLElement>('.stage-card')!;
  return { wrapper, stage, landing, next, open, arrive, profileFor };
}

describe('角色初次出场演出', () => {
  it('接管焦点和推进键，先落到静态卡，长按不连跳，继续后归还焦点', async () => {
    const opener = document.body.appendChild(document.createElement('button'));
    opener.focus();
    const { wrapper, next, landing, arrive } = show();
    expect(hasOpenDialog()).toBe(true);
    expect(document.activeElement).toBe(next);
    expect(landing.hasAttribute('inert')).toBe(true);
    expect(arrive).not.toHaveBeenCalled();
    const key = (key: string, repeat = false) =>
      next.dispatchEvent(
        new KeyboardEvent('keydown', { key, repeat, bubbles: true, cancelable: true }),
      );
    expect(key(' ')).toBe(false);
    await nextTick();
    expect(landing.hasAttribute('inert')).toBe(false);
    expect(next.textContent).toBe('继续阅读');
    key(' ', true);
    expect(wrapper.emitted('close')).toBeUndefined();
    key('Enter');
    expect(wrapper.emitted('close')).toHaveLength(1);
    wrapper.unmount();
    expect(hasOpenDialog()).toBe(false);
    expect(document.activeElement).toBe(opener);
  });

  it('沿用同楼资料与查看入口，台词弹层先处理 Esc，均不会推进', async () => {
    const { wrapper, stage, open, profileFor } = show(false);
    stage.querySelector<HTMLElement>('.ill-name')!.click();
    expect(wrapper.emitted('close')).toBeUndefined();
    expect(profileFor).toHaveBeenCalledWith('m1', '旅人');
    stage.querySelector<HTMLButtonElement>('[data-show="skills"]')!.click();
    expect(open).toHaveBeenCalledWith(expect.objectContaining({ tab: 'skills' }));
    stage.querySelector<HTMLButtonElement>('.ill-line')!.click();
    await nextTick();
    expect(stage.querySelector('.ill-full')).toBeTruthy();
    const esc = () => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    esc();
    await nextTick();
    expect(stage.querySelector('.ill-full')).toBeNull();
    expect(wrapper.emitted('close')).toBeUndefined();
    esc();
    expect(wrapper.emitted('close')).toHaveLength(1);
  });

  it('无图短暂淡入，落定前后点击暗幕分别跳过和关闭', async () => {
    const { stage, wrapper, next, landing } = show();
    expect(stage.querySelector('.text-only')).toBeTruthy();
    stage.click();
    await nextTick();
    expect(next.textContent).toBe('继续阅读');
    expect(landing.style.opacity).toBe('');
    stage.click();
    expect(wrapper.emitted('close')).toHaveLength(1);
    wrapper.unmount();
    const fresh = show();
    await vi.advanceTimersByTimeAsync(1700);
    expect(fresh.next.textContent).toBe('继续阅读');
    expect(fresh.wrapper.emitted('close')).toBeUndefined();
  });

  it('复用异步就绪的原图取景，三个镜头随时间推进，自动恢复原卡', async () => {
    asset.url.value = 'blob:portrait';
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function (
      this: HTMLElement,
    ) {
      return this.matches('.entrance-portrait') ? 320 : 720;
    });
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(500);
    vi.spyOn(HTMLElement.prototype, 'offsetTop', 'get').mockReturnValue(800);
    vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(1400);
    vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(900);
    const { stage, landing, next } = show();
    const image = landing.querySelector('img')!;
    await vi.advanceTimersByTimeAsync(400);
    Object.defineProperties(image, {
      complete: { value: true },
      naturalWidth: { value: 700 },
      naturalHeight: { value: 1100 },
    });
    const shots = new Set<string>();
    for (const dt of [500, 520, 500]) {
      await vi.advanceTimersByTimeAsync(dt);
      expect(landing.hasAttribute('data-camera')).toBe(true);
      shots.add(landing.style.getPropertyValue('--camera'));
    }
    expect(shots.size).toBe(3);
    expect([...shots].join('')).not.toMatch(/NaN|Infinity/);
    expect(stage.querySelectorAll('.portrait-media')).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(3500);
    expect(landing.hasAttribute('data-camera')).toBe(false);
    expect(landing.style.getPropertyValue('--camera')).toBe('');
    expect(next.textContent).toBe('继续阅读');
    expect(landing.querySelector('img')).toBe(image);
  });

  it('减动效闸门关闭立即结束，重开不重播', async () => {
    const { landing, next } = show();
    syncFxGate(false);
    await nextTick();
    syncFxGate(true);
    await nextTick();
    expect(landing.hasAttribute('inert')).toBe(false);
    expect(next.textContent).toBe('继续阅读');
  });
});
