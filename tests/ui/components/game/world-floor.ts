import { shallowRef } from 'vue';
import { vi } from 'vitest';
import { applyFloorEdit, applyLocalAction } from '@engine/turn/actions';
import { row } from '@engine/turn/actions/shared';
import type { FloorData, Floor } from '@engine/turn/floor-store';
import type { ReplayRules } from '@engine/turn/replay';
import * as floorUI from '@ui/lib/floor-ui';

/** 只替换持久化和内容包，按钮调用真实的本地操作与楼层编辑逻辑。 */
export function worldFloor(
  data: FloorData,
  geo: Record<string, unknown> = {},
  saveId = 'test-save',
) {
  const rules: ReplayRules = {
    contentId: data.contentId,
    initial: data.stat,
    plan: { version: 'test' },
    opening: '',
    geo,
    normalize: (stat) => stat,
    apply: (stat) => ({ stat, runtime: {}, warnings: [] }),
  };
  const active = shallowRef<Floor>({ id: '0', parentId: null, saveId, data });
  const notes = shallowRef<Record<string, unknown>>({});
  function append(next: FloorData | undefined) {
    if (!next) return;
    active.value = {
      ...active.value,
      parentId: active.value.id,
      id: String(Number(active.value.id) + 1),
      data: next,
    };
  }
  const floor: floorUI.FloorUI = {
    get active() {
      return active.value;
    },
    get stat() {
      return active.value.data.stat;
    },
    get floorId() {
      return active.value.id;
    },
    get meta() {
      return row(active.value.data.runtime.meta);
    },
    get notes() {
      return notes.value;
    },
    saveId: active.value.saveId,
    blocked: false,
    target: '',
    creation: data.creation,
    rules,
    view: undefined,
    gift: vi.fn(),
    open: vi.fn(),
    close: vi.fn(),
    fill: vi.fn(),
    checkout: vi.fn(),
    rollback: vi.fn(),
    locate: vi.fn(),
    readFloor: vi.fn(),
    ask: vi.fn(),
    async edit(label, change) {
      append(applyFloorEdit(rules, active.value.data, label, change, 1));
    },
    async act(action) {
      append(applyLocalAction(rules, active.value.data, action, 1));
    },
    async annotate(change) {
      const draft = structuredClone(notes.value);
      change(draft);
      notes.value = structuredClone(draft);
    },
  };
  vi.spyOn(floorUI, 'useFloorUI').mockReturnValue(floor);
  return floor;
}
