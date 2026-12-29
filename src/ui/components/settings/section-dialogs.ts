import { provide, shallowRef, type InjectionKey } from 'vue';

export interface SectionConfirmOptions {
  title: string;
  message: string;
  /** 确认按钮文字，默认「确认」 */
  confirmLabel?: string;
  /** 危险操作 → 确认按钮走 danger 变体 */
  danger?: boolean;
}

export interface SectionPromptOptions {
  title: string;
  label: string;
  value: string;
}

interface SectionDialogsApi {
  /** 取消 / Esc / 遮罩都兑现为 false，且只兑现一次 */
  askConfirm(opts: SectionConfirmOptions): Promise<boolean>;
  /** 解析为 trim 后的非空字符串；取消返回 null（对齐 window.prompt 的语义） */
  askPrompt(opts: SectionPromptOptions): Promise<string | null>;
}

export const audioDialogsKey: InjectionKey<SectionDialogsApi> = Symbol('audio-dialogs');
export const assetDialogsKey: InjectionKey<SectionDialogsApi> = Symbol('asset-dialogs');

/** 每个分区只连接自己的宿主。异步操作回来时分区可能已卸载，此时按取消处理。 */
export function provideSectionDialogs(key: InjectionKey<SectionDialogsApi>) {
  const host = shallowRef<SectionDialogsApi | null>(null);
  provide(key, {
    askConfirm: (opts) => host.value?.askConfirm(opts) ?? Promise.resolve(false),
    askPrompt: (opts) => host.value?.askPrompt(opts) ?? Promise.resolve(null),
  });
  return host;
}
