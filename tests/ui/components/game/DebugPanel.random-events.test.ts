// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { flushPromises } from '@vue/test-utils';
import { setActivePinia, createPinia } from 'pinia';
import { useSettingsStore } from '@ui/stores/settings-store';
import { useUIStore } from '@ui/stores/ui-store';
import {
  installRandomEventPack,
  resetRandomEventRuntime,
} from '@engine/random-events/random-event-runtime';
import {
  DEFAULT_RANDOM_EVENT_CONFIG,
  type RandomEventDef,
} from '@engine/types/types-random-events';
import { setupDebug, snapshot } from './floor-debug';

function installPack(defs: RandomEventDef[]): void {
  installRandomEventPack({ config: { ...DEFAULT_RANDOM_EVENT_CONFIG }, defs });
}

beforeEach(() => {
  setActivePinia(createPinia());
  useSettingsStore().settings.randomEventsEnabled = true;
  useSettingsStore().settings.randomEventsFrequency = 1;
  resetRandomEventRuntime();
});

afterEach(() => {
  resetRandomEventRuntime();
  vi.restoreAllMocks();
});

describe('DebugPanel · 随机事件区块', () => {
  it('没装事件包时明说 no-op，不摆一张空表', () => {
    const text = setupDebug().mountPanel().text();
    expect(text).toContain('随机事件');
    expect(text).toContain('未装载事件包');
  });

  it('列出通过 available 的事件：触发列 / 权重 / 日概率四样都在', () => {
    installPack([
      { name: 'Rumor', brief: 'r', trigger: { type: 'mtth', mtthDays: 4 } },
      {
        name: 'Gated',
        brief: 'g',
        trigger: { type: 'mtth', mtthDays: 4 },
        available: { playerLevel: { gte: 99 } },
      },
    ]);
    const { mountPanel } = setupDebug();

    const text = mountPanel().text();
    expect(text).toContain('Rumor');
    // available 不满足的那条根本不进表（调度器也不会考虑它）
    expect(text).not.toContain('Gated');
    expect(text).toContain('4 天');
    expect(text).toContain('25.0%'); // min(1, 1/4)
  });

  it('首访事件也列出来，并报出作者点名的地点', () => {
    installPack([
      {
        name: 'Arrival',
        brief: 'a',
        trigger: { type: 'first_visit', scope: { anyOf: ['Harbor', 'Keep'] } },
      },
    ]);
    const { mountPanel } = setupDebug();

    const text = mountPanel().text();
    expect(text).toContain('Arrival');
    expect(text).toContain('首访');
    expect(text).toContain('Harbor / Keep');
  });

  it('已在池中的条目带「在池」标（否则按完按钮看不出发生了什么）', () => {
    installPack([{ name: 'Rumor', brief: 'r', trigger: { type: 'mtth', mtthDays: 4 } }]);
    const { mountPanel } = setupDebug([
      snapshot('0', {
        meta: {
          randomEvents: {
            pending: [{ name: 'Rumor', armedDay: 0, expiresDay: 5, priority: 0, brief: 'r' }],
          },
        },
      }),
    ]);

    expect(mountPanel().text()).toContain('在池');
  });

  it('频率系数真的乘进日概率（设置读了没往下传是看不出来的）', () => {
    installPack([{ name: 'Rumor', brief: 'r', trigger: { type: 'mtth', mtthDays: 4 } }]);
    useSettingsStore().settings.randomEventsFrequency = 2;
    const { mountPanel } = setupDebug();

    const text = mountPanel().text();
    expect(text).toContain('×2');
    expect(text).toContain('50.0%'); // min(1, 2/4)
  });

  it('🔴 系统关掉时区块照常显示、明说已关闭，且按钮禁用（入池了也不会注入）', () => {
    installPack([{ name: 'Rumor', brief: 'r', trigger: { type: 'mtth', mtthDays: 4 } }]);
    useSettingsStore().settings.randomEventsEnabled = false;
    const { mountPanel } = setupDebug();

    const wrapper = mountPanel();
    expect(wrapper.text()).toContain('Rumor');
    expect(wrapper.text()).toContain('系统已关闭');
    const button = wrapper.find('.debug-re-table button');
    expect(button.attributes('disabled')).toBeDefined();
  });

  it('入池失败按错误播报，绝不报成功（「按了说好了、其实没写」最难查）', async () => {
    installPack([{ name: 'Rumor', brief: 'r', trigger: { type: 'mtth', mtthDays: 4 } }]);
    const { mountPanel, edit } = setupDebug();
    const ui = useUIStore();
    edit.mockRejectedValue(new Error('系统已关闭'));

    await mountPanel().find('.debug-re-table button').trigger('click');
    await Promise.resolve();

    expect(ui.toasts.map((t) => [t.type, t.message])).toEqual([['error', '系统已关闭']]);
  });

  it('🔴「下回合触发」按钮真的调到引擎写入口（按名字，逐字）', async () => {
    installPack([{ name: 'Rumor', brief: 'r', trigger: { type: 'mtth', mtthDays: 4 } }]);
    const { mountPanel, edit, floor } = setupDebug();
    const original = floor.active;

    const wrapper = mountPanel();
    const buttons = wrapper.findAll('.debug-re-table button');
    expect(buttons).toHaveLength(1);
    await buttons[0].trigger('click');

    await flushPromises();
    expect(edit).toHaveBeenCalledOnce();
    expect(floor.meta.randomEvents).toMatchObject({ pending: [{ name: 'Rumor', forced: true }] });
    expect(original?.data.runtime.meta).toBeUndefined();
    expect(wrapper.text()).toContain('在池');
  });

  it('无活跃存档时不炸、也不摆一张假表', () => {
    installPack([{ name: 'Rumor', brief: 'r', trigger: { type: 'mtth', mtthDays: 4 } }]);
    expect(setupDebug([]).mountPanel().text()).toContain('无活跃存档');
  });
});
