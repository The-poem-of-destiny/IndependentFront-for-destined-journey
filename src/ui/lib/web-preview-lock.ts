import { confirmDialog } from './confirm-dialog';

/** 云端未开门预览态的统一提示文案 */
export const WEB_PREVIEW_CLOSED_MESSAGE = '还没开门哦';

/**
 * 是否启用云端未开门预览锁（构建期开关 `VITE_WEB_PREVIEW_LOCK=true`）。
 * 默认关闭，确保本地开发、便携版与既有测试不受影响。
 */
export function isWebPreviewLocked(): boolean {
  return String(import.meta.env.VITE_WEB_PREVIEW_LOCK ?? '').trim() === 'true';
}

/** 弹出单按钮提示框告知当前暂未开放 */
export function notifyWebPreviewClosed(): void {
  void confirmDialog({
    title: '提示',
    message: WEB_PREVIEW_CLOSED_MESSAGE,
    confirmLabel: '知道了',
    hideCancel: true,
  });
}
