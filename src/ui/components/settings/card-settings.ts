import { inject, readonly, ref, type InjectionKey, type Ref } from 'vue';

/** 所有设置入口共享同一份内容源能力判断。 */
export const cardSettingsKey: InjectionKey<Readonly<Ref<boolean>>> = Symbol('card-settings');

export function useCardSettings() {
  return inject(cardSettingsKey, () => readonly(ref(false)), true);
}
