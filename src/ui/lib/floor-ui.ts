import { inject, provide, ref, shallowRef, watch, type InjectionKey } from 'vue';
import type { LocalAction } from '@engine/turn/actions';
import type { CreatedRole } from '@engine/turn/creation';
import type { Floor } from '@engine/turn/floor-store';
import type { GiftIntent } from '@engine/turn/gift';
import type { ReplayRules } from '@engine/turn/replay';
import type { TurnView } from '@engine/turn/session';

type Fields = Record<string, unknown>;

/** 面板只读取当前楼层。影响后续回合的编辑随分支回退，标记和阅读状态随整份存档保存。 */
export interface FloorUI {
  readonly saveId: string;
  readonly floorId: string;
  readonly active: Floor | undefined;
  readonly view: TurnView | undefined;
  readonly rules: ReplayRules | undefined;
  readonly creation: CreatedRole | undefined;
  readonly stat: Fields;
  readonly meta: Fields;
  readonly notes: Fields;
  readonly blocked: boolean;
  readonly target: string;
  edit(
    label: string,
    change: (draft: { stat: Fields; meta: Fields }) => void,
    editSeed?: number,
  ): Promise<void>;
  annotate(change: (notes: Fields) => void): Promise<void>;
  act(action: LocalAction): Promise<void>;
  gift(intent: GiftIntent): void;
  open(tool: string, target?: string): void;
  close(): void;
  fill(text: string): void;
  ask(system: string, input: string, signal?: AbortSignal): Promise<string>;
  checkout(id: string): Promise<void>;
  rollback(): Promise<void>;
  locate(id: string): Promise<boolean>;
  readFloor(id: string): Promise<Floor | undefined>;
}

const key: InjectionKey<FloorUI> = Symbol('floor-ui');

export function provideFloorUI(floor: FloorUI) {
  provide(key, floor);
}

export function useFloorUI() {
  return inject(key, undefined);
}

/** 调试和聊天共用查阅逻辑。历史楼不会切换分支，迟到的读取也不能覆盖新的选择。 */
export function useFloorRecord(floor: FloorUI | undefined, selectedId: () => string) {
  const record = shallowRef<Floor>();
  const failed = ref(false);
  watch(
    [selectedId, () => floor?.active],
    async ([id, active], _, cleanup) => {
      failed.value = false;
      record.value = undefined;
      if (!id || !active || !floor) return;
      if (id === active.id) {
        record.value = active;
        return;
      }
      if (!floor.view?.history.some((entry) => entry.id === id)) {
        failed.value = true;
        return;
      }
      let stale = false;
      cleanup(() => {
        stale = true;
      });
      try {
        const result = await floor.readFloor(id);
        if (stale) return;
        if (!result || result.saveId !== active.saveId || result.id !== id) failed.value = true;
        else record.value = result;
      } catch {
        if (!stale) failed.value = true;
      }
    },
    { immediate: true },
  );
  return { record, failed };
}
