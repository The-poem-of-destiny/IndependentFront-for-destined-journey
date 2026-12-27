/** @vitest-environment jsdom */
import { mount } from '@vue/test-utils';
import { createPinia } from 'pinia';
import { afterEach, describe, expect, it, vi } from 'vitest';
import ThemeSection from '@ui/components/settings/ThemeSection.vue';
import { THEME_LIST, useThemeStore } from '@ui/stores/theme-store';

vi.mock('@ui/stores/settings-store', () => ({
  useSettingsStore: () => ({ settings: {} }),
}));
vi.mock('@ui/stores/ui-store', () => ({
  useUIStore: () => ({ toast: vi.fn() }),
}));

afterEach(() => {
  document.documentElement.removeAttribute('data-theme');
  localStorage.removeItem('fated-poem-theme');
});

describe('外观主题选择', () => {
  it('「动态」排在原有十套主题之后，重新载入时保留选择，也能切回原主题', async () => {
    expect(THEME_LIST.map(({ id }) => id)).toEqual([
      'parchment',
      'obsidian',
      'crimson',
      'indigo',
      'bronze',
      'sakura',
      'ivory',
      'misty-lilac',
      'forest',
      'ocean',
      'wanxiang',
    ]);
    const wrapper = mount(ThemeSection, { global: { plugins: [createPinia()] } });
    const buttons = wrapper.findAll('.theme-option');
    expect(buttons[10].text()).toBe('动态');
    await buttons[10].trigger('click');
    expect(buttons[10].attributes('aria-pressed')).toBe('true');
    expect(wrapper.get('.section-desc').text()).toContain('动态（随游戏内的地点、时间和天气变化）');
    expect(localStorage.getItem('fated-poem-theme')).toBe('wanxiang');
    wrapper.unmount();

    document.documentElement.removeAttribute('data-theme');
    const restored = useThemeStore(createPinia());
    restored.init();
    expect(restored.current).toBe('wanxiang');
    expect(document.documentElement.dataset.theme).toBe('wanxiang');
    restored.apply('ocean');
    expect(document.documentElement.dataset.theme).toBe('ocean');
    expect(localStorage.getItem('fated-poem-theme')).toBe('ocean');
  });

  it('每个主题都显示对应的本地游戏截图，按钮名称只读出主题名', () => {
    const wrapper = mount(ThemeSection, { global: { plugins: [createPinia()] } });
    const buttons = wrapper.findAll('.theme-option');
    expect(buttons).toHaveLength(THEME_LIST.length);
    for (const [i, theme] of THEME_LIST.entries()) {
      const button = buttons[i];
      const image = button.get('img');
      expect(image.attributes('src')).toContain(`/themes/previews/${theme.id}.webp`);
      expect(image.attributes('alt')).toBe('');
      expect(button.text()).toBe(theme.nameZh);
    }
    wrapper.unmount();
  });

  it('点击缩略图后只标记当前主题，并保存选择', async () => {
    const wrapper = mount(ThemeSection, { global: { plugins: [createPinia()] } });
    const selected = () => wrapper.findAll('[aria-pressed="true"]').map((el) => el.text());
    expect(selected()).toEqual(['玄金星盘']);
    await wrapper.get('.theme-option img').trigger('click');
    expect(selected()).toEqual([THEME_LIST[0].nameZh]);
    expect(document.documentElement.dataset.theme).toBe(THEME_LIST[0].id);
    expect(localStorage.getItem('fated-poem-theme')).toBe(THEME_LIST[0].id);
    wrapper.unmount();
  });
});
