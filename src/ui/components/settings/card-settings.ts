import { inject, readonly, ref, type InjectionKey, type Ref } from 'vue';

/** 由设置页按本次入口判定。安装了原卡内容包的旧存档仍使用原有的设置界面。 */
export const cardSettingsKey: InjectionKey<Readonly<Ref<boolean>>> = Symbol('card-settings');

export function useCardSettings() {
  return inject(cardSettingsKey, () => readonly(ref(false)), true);
}
