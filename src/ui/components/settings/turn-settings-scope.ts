import { TURN_LIST } from '@ui/lib/turn-route';
import type { useUIStore } from '@ui/stores/ui-store';

/**
 * 从游戏另开创角向导时，导航会暂存旧档和未发送的行动供取消后返回。
 * 只有最近的实际入口是游戏时，设置才可操作该档。扩展管理等中间页不改变来路。
 */
export function turnSettingsScope(ui: ReturnType<typeof useUIStore>) {
  const origin = [...ui.viewHistory, ui.currentView]
    .reverse()
    .find((view) => view === 'create' || view === 'turn' || view === 'game' || view === 'home');
  if (origin === 'create') return { saveId: undefined, endpointId: ui.creationEndpointId };
  if (origin === 'turn' && ui.turnSaveId && ui.turnSaveId !== TURN_LIST)
    return { saveId: ui.turnSaveId, endpointId: ui.turnEndpointId };
  return { saveId: undefined, endpointId: '' };
}
