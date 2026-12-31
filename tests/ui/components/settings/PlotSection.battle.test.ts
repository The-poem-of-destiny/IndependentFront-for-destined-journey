/** @vitest-environment jsdom */
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { enableAutoUnmount, mount } from '@vue/test-utils';
import { createPinia, getActivePinia, setActivePinia } from 'pinia';
import { ref } from 'vue';
import { cardSettingsKey } from '@ui/components/settings/card-settings';
import PlotSection from '@ui/components/settings/PlotSection.vue';
import { useSettingsStore } from '@ui/stores/settings-store';

enableAutoUnmount(afterEach);

function openSettings(card: boolean) {
  return mount(PlotSection, {
    global: { plugins: [getActivePinia()!], provide: { [cardSettingsKey]: ref(card) } },
  });
}

describe('设置中的战斗模式', () => {
  beforeEach(() => {
    localStorage.clear();
    setActivePinia(createPinia());
  });
  afterEach(() => useSettingsStore().$dispose());

  it('默认原卡，独立战斗在刷新后保留，可随时切回且不影响旧设置', async () => {
    const settings = useSettingsStore();
    const wrapper = openSettings(true);
    expect(wrapper.get<HTMLInputElement>('input[value="card"]').element.checked).toBe(true);
    await wrapper.get('input[value="independent"]').setValue(true);
    expect(settings.settings.floorCombatMode).toBe('independent');
    expect(settings.settings.directStructuredCombat).toBe(false);
    settings.$dispose();
    setActivePinia(createPinia());
    const reloaded = openSettings(true);
    expect(reloaded.get<HTMLInputElement>('input[value="independent"]').element.checked).toBe(true);
    await reloaded.get('input[value="card"]').setValue(true);
    expect(useSettingsStore().settings.floorCombatMode).toBe('card');
  });

  it('旧引擎不显示此选项，旧结构化战斗开关与未知值均不能误开独立战斗', () => {
    localStorage.setItem(
      'fated-poem-settings',
      JSON.stringify({ floorCombatMode: 'unknown', directStructuredCombat: true }),
    );
    expect(openSettings(false).text()).not.toContain('独立战斗');
    expect(useSettingsStore().settings.floorCombatMode).toBe('card');
    expect(useSettingsStore().settings.directStructuredCombat).toBe(true);
  });
});
