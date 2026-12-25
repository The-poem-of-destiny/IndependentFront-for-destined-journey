import { FloorStore, type FloorNotes } from '@engine/turn/floor-store';
import { isSaveLockedElsewhere, SAVE_TAB_LOCKED_MESSAGE } from './save-tab-lock';

/** 本机确认从不随存档导出。删档后清理本机标记，避免重新导入同一备份时复用。 */
export async function forgetFloorPlugins(saveId: string) {
  const { usePluginStore } = await import('../stores/plugin-store');
  await usePluginStore().forgetSave(saveId);
}

/** 管理页与游戏页共用笔记写入契约。列表不保留剧情正文或请求记录。 */
export async function listPluginSaves() {
  const store = new FloorStore();
  try {
    return (await store.list()).map(
      ({ saveId, name, enabledPluginIds, pluginHardened, workshopEntries }) => ({
        saveId,
        name,
        enabledPluginIds: enabledPluginIds ?? [],
        pluginHardened: !!pluginHardened,
        workshopEntries: (workshopEntries ?? []).map(({ uid }) => ({ uid })),
      }),
    );
  } finally {
    store.close();
  }
}

export async function annotatePluginSave(saveId: string, change: (notes: FloorNotes) => void) {
  if (await isSaveLockedElsewhere(saveId)) throw new Error(SAVE_TAB_LOCKED_MESSAGE);
  const store = new FloorStore();
  try {
    const target = (await store.list()).find((item) => item.saveId === saveId);
    if (!target) throw new Error('存档已删除');
    await store.annotate(saveId, target.head, change);
  } finally {
    store.close();
  }
}
