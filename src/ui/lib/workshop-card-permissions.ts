/** 单独保存在本站，内容包、可导入的设置袋和存档都不能写入这组权限。 */
export const WORKSHOP_CARD_ACCESS_PREFIX = 'poem_workshop_card_access_v1:';

// storage 事件只通知其他窗口。同版本重装后规则内容可能完全相同，当前窗口仍须主动撤权。
type Revocation = (projectId: string | null) => void;
const observers = new Set<Revocation>();
export function onWorkshopCardRevocation(observer: Revocation) {
  observers.add(observer);
  return () => observers.delete(observer);
}

/** 仅在安装、卸载或清空已提交后调用。其他页面通过 storage 事件同步撤权。 */
export function forgetWorkshopCardAccess(projectId: string | null) {
  try {
    if (projectId !== null) {
      localStorage.removeItem(WORKSHOP_CARD_ACCESS_PREFIX + projectId);
      return;
    }
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const key = localStorage.key(i);
      if (key?.startsWith(WORKSHOP_CARD_ACCESS_PREFIX)) localStorage.removeItem(key);
    }
  } catch {
    // 存储不可用时恢复流程也会拒绝授权，不能把已提交的安装误报为失败。
  } finally {
    for (const revoke of observers) revoke(projectId);
  }
}
