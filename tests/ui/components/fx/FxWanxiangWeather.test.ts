/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mount, type VueWrapper } from '@vue/test-utils';
import { nextTick } from 'vue';
import FxWanxiangWeather from '../../../../src/ui/components/fx/FxWanxiangWeather.vue';
import { syncFxGate } from '../../../../src/ui/lib/fx-gate';
import { applyReducedMotion } from '../../../../src/ui/lib/reduced-motion';

const frames = new Set<FrameRequestCallback>();
const layers: VueWrapper[] = [];
const stops = vi.fn();
const ctx = {
  setTransform: vi.fn(),
  clearRect: vi.fn(),
  arc: vi.fn(),
  stroke: vi.fn(),
  drawImage: vi.fn(),
  putImageData: vi.fn(),
  createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }),
  createRadialGradient: vi.fn(() => ({ addColorStop: vi.fn() })),
  fillRect: vi.fn(),
  lineTo: vi.fn(),
  ellipse: vi.fn(),
  beginPath: vi.fn(),
  moveTo: vi.fn(),
  fill: vi.fn(),
  strokeStyle: '',
};

function frame(time: number) {
  const batch = [...frames];
  frames.clear();
  batch.forEach((cb) => cb(time));
}

async function layer(side: 'left' | 'right' = 'left') {
  const wrapper = mount(FxWanxiangWeather, {
    props: { weather: 'clear', night: 0, sunset: 0, side },
  });
  layers.push(wrapper);
  await nextTick();
  return wrapper;
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
    frames.add(cb);
    return 1;
  });
  vi.stubGlobal('cancelAnimationFrame', () => frames.clear());
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  vi.spyOn(HTMLCanvasElement.prototype, 'clientWidth', 'get').mockReturnValue(400);
  vi.spyOn(HTMLCanvasElement.prototype, 'clientHeight', 'get').mockReturnValue(800);
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
    ctx as unknown as CanvasRenderingContext2D,
  );
  syncFxGate(true);
});

afterEach(() => {
  layers.splice(0).forEach((wrapper) => wrapper.unmount());
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  applyReducedMotion(false);
  syncFxGate(false);
});

describe('「动态」主题侧栏天气', () => {
  it('晴天随地形和时间变化，云雾与降水复用画布和纹理', async () => {
    const wrapper = await layer();
    const canvas = wrapper.get('canvas');
    expect(canvas.attributes('aria-hidden')).toBe('true');
    expect(canvas.classes()).toContain('fx-overlay');
    frame(0);
    expect(ctx.createRadialGradient).toHaveBeenCalledTimes(1);
    await wrapper.setProps({ terrain: '森林', night: 1 });
    frame(60);
    expect(ctx.createRadialGradient.mock.calls.length).toBeGreaterThan(2);
    await wrapper.setProps({ weather: 'cloud' });
    frame(120);
    expect(ctx.putImageData).toHaveBeenCalledTimes(2);
    expect(ctx.drawImage).toHaveBeenCalled();
    expect(ctx.stroke).not.toHaveBeenCalled();
    await wrapper.setProps({ weather: 'rain' });
    frame(180);
    expect(ctx.stroke).toHaveBeenCalled();
    const rainCount = ctx.stroke.mock.calls.length;
    ctx.stroke.mockClear();
    await wrapper.setProps({ weather: 'storm' });
    frame(240);
    expect(ctx.stroke.mock.calls.length).toBeGreaterThan(rainCount);
    expect(ctx.putImageData).toHaveBeenCalledTimes(2);
    await wrapper.setProps({ weather: 'fog' });
    frame(300);
    expect(ctx.putImageData).toHaveBeenCalledTimes(4);
    ctx.arc.mockClear();
    await wrapper.setProps({ weather: 'snow' });
    frame(360);
    expect(ctx.arc).toHaveBeenCalled();
    expect(ctx.putImageData).toHaveBeenCalledTimes(4);
    expect(wrapper.get('canvas').element).toBe(canvas.element);
  });

  it('天气未知、特效关闭或减少动态效果时移除画布并停止排帧', async () => {
    syncFxGate(false);
    const wrapper = await layer();
    expect(wrapper.find('canvas').exists()).toBe(false);
    syncFxGate(true);
    await nextTick();
    expect(frames.size).toBe(1);
    await wrapper.setProps({ weather: 'unknown' });
    expect(wrapper.find('canvas').exists()).toBe(false);
    expect(frames.size).toBe(0);
    await wrapper.setProps({ weather: 'rain' });
    expect(frames.size).toBe(1);
    applyReducedMotion(true);
    syncFxGate(true);
    await nextTick();
    expect(wrapper.find('canvas').exists()).toBe(false);
    expect(frames.size).toBe(0);
  });

  it('两栏共享帧源，高分屏限制像素数，晴天每秒最多重绘 20 次', async () => {
    vi.stubGlobal('devicePixelRatio', 3);
    const left = await layer();
    const right = await layer('right');
    const canvas = left.get('canvas').element;
    expect(canvas.width * canvas.height).toBeLessThanOrEqual(640000);
    expect(right.get('canvas').attributes('data-side')).toBe('right');
    expect(frames.size).toBe(1);
    frame(0);
    frame(16);
    frame(33);
    expect(ctx.clearRect).toHaveBeenCalledTimes(2);
    frame(50);
    expect(ctx.clearRect).toHaveBeenCalledTimes(4);
  });

  it('侧栏离开视口时暂停，卸载后即使收到旧的可见性通知也不重启', async () => {
    let visibility!: (value: boolean) => void;
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        constructor(cb: (entries: { isIntersecting: boolean }[]) => void) {
          visibility = (isIntersecting) => cb([{ isIntersecting }]);
        }
        observe = vi.fn();
        disconnect = stops;
      },
    );
    const wrapper = await layer();
    visibility(true);
    expect(frames.size).toBe(1);
    visibility(false);
    expect(frames.size).toBe(0);
    visibility(true);
    expect(frames.size).toBe(1);
    wrapper.unmount();
    layers.pop();
    expect(stops).toHaveBeenCalledTimes(1);
    visibility(true);
    expect(frames.size).toBe(0);
  });
});
