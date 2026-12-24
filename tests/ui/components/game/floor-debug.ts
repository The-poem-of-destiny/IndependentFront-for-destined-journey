import { mount } from '@vue/test-utils';
import { getActivePinia } from 'pinia';
import { defineComponent, h, shallowRef } from 'vue';
import { vi } from 'vitest';
import type { Floor } from '@engine/turn/floor-store';
import { applyFloorEdit } from '@engine/turn/actions';
import { row } from '@engine/turn/actions/shared';
import type { ReplayRules } from '@engine/turn/replay';
import DebugPanel from '@ui/components/game/DebugPanel.vue';
import { provideFloorUI, type FloorUI } from '@ui/lib/floor-ui';
import { useSettingsStore } from '@ui/stores/settings-store';

export function snapshot(id = '0', runtime: Floor['data']['runtime'] = {}): Floor {
  return {
    saveId: '调试专用',
    id,
    parentId: id === '0' ? null : String(Number(id) - 1),
    data: {
      contentId: '测试',
      raw: '',
      text: '正文',
      input: '行动',
      operations: [],
      stat: {
        主角: { 等级: 5 },
        世界: { 地点: 'Harbor', 时间: '测试纪元488年-1月-31日-星期三-09:00' },
      },
      runtime: { kind: id === '0' ? 'opening' : 'story', ...runtime },
    },
  };
}

export function setupDebug(floors: Floor[] = [snapshot()]) {
  useSettingsStore().settings.developerMode = true;
  const current = shallowRef(floors[floors.length - 1]);
  const readFloor = vi.fn(async (id: string) => floors.find((one) => one.id === id));
  const rules: ReplayRules = {
    initial: {},
    plan: { version: '测试' },
    opening: '',
    contentId: '测试',
    normalize: (data) => data,
    apply: (data) => ({ stat: data, runtime: {}, warnings: [] }),
  };
  const edit = vi.fn<FloorUI['edit']>(async (label, change) => {
    const result = applyFloorEdit(rules, current.value.data, label, change, 0);
    if (result) {
      current.value = { ...snapshot(String(floors.length)), data: result };
      floors.push(current.value);
    }
  });
  const floor: FloorUI = {
    saveId: '调试专用',
    rules,
    target: '',
    notes: {},
    blocked: false,
    edit,
    readFloor,
    annotate: vi.fn(),
    open: vi.fn(),
    fill: vi.fn(),
    close: vi.fn(),
    gift: vi.fn(),
    ask: vi.fn(),
    checkout: vi.fn(),
    rollback: vi.fn(),
    locate: vi.fn(),
    act: vi.fn(),
    creation: {
      name: '旅者',
      persona: '',
      openingPrompt: '出发',
      characters: [],
      disabledCharacters: [],
      extraEntries: [],
    },
    get active() {
      return current.value;
    },
    get floorId() {
      return current.value?.id ?? '';
    },
    get stat() {
      return current.value?.data.stat ?? {};
    },
    get meta() {
      return row(current.value?.data.runtime.meta);
    },
    get view() {
      if (!current.value) return;
      const history = floors.map((f) => ({
        ...f,
        kind:
          f.parentId === null
            ? ('opening' as const)
            : f.data.runtime.kind === 'local'
              ? ('local' as const)
              : ('story' as const),
      }));
      return {
        head: { headId: current.value.id, revision: history.length - 1 },
        floor: current.value,
        history,
        floors: history,
      };
    },
  };
  const mountPanel = () =>
    mount(
      defineComponent({
        setup() {
          provideFloorUI(floor);
          return () => h(DebugPanel);
        },
      }),
      { global: { plugins: [getActivePinia()!] } },
    );
  return { floor, edit, readFloor, current, mountPanel };
}
