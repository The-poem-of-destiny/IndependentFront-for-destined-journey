/**
 * fx-item-flight-bus — 跨组件树触发原卡楼层物品飞入动效的轻量事件总线。
 *
 * `FxItemFlight.vue` 挂载在 `App.vue` 顶层 `<FxLayer>`（与 `GamePage` 为兄弟子树），
 * 无法经 Vue `inject()` 读到 `GamePage` 内 `use-floor-surface.ts` 提供的 `floor-ui`。
 * 原卡楼层侧在 `use-floor-surface.ts` 检测新楼层 `item_gen` 通知并通过本总线触发飞行。
 */
const listeners = new Set<() => void>();

export function emitFloorItemFlight(): void {
  for (const listener of listeners) listener();
}

export function onFloorItemFlight(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
