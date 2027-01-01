/**
 * MessagesSection.vue — 阅读模式和行动面板样式下拉框接线
 *
 * @vitest-environment jsdom
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { mount } from '@vue/test-utils';
import { nextTick, reactive } from 'vue';
import MessagesSection from '../../../../src/ui/components/settings/MessagesSection.vue';

const mockSettings: Record<string, any> = reactive({});
vi.mock('../../../../src/ui/stores/settings-store', () => ({
  useSettingsStore: () => ({ settings: mockSettings }),
}));

beforeEach(() => {
  for (const k of Object.keys(mockSettings)) delete mockSettings[k];
  Object.assign(mockSettings, {
    readingMode: 'scroll',
    systemEventsVisible: true,
    systemEventFilters: { craft: true },
  });
});

describe('MessagesSection 阅读模式', () => {
  it('在原版和视觉小说之间双向切换，保留其他消息偏好', async () => {
    const wrapper = mount(MessagesSection);
    const select = wrapper.get<HTMLSelectElement>('[data-testid="reading-mode"] select');
    expect(select.element.labels?.[0]?.textContent).toBe('阅读模式');
    expect(select.findAll('option').map((option) => option.text())).toEqual(['原版', '视觉小说']);
    expect(select.element.value).toBe('scroll');

    await select.setValue('novel');
    expect(mockSettings.readingMode).toBe('novel');
    await select.setValue('scroll');
    expect(mockSettings.readingMode).toBe('scroll');
    expect(mockSettings.systemEventsVisible).toBe(true);

    mockSettings.readingMode = 'novel';
    await nextTick();
    expect(select.element.value).toBe('novel');
  });
});

function styleSelect(wrapper: ReturnType<typeof mount>) {
  return wrapper.get('[data-testid="action-panel-style"] select');
}

describe('MessagesSection 行动面板样式', () => {
  it('列出五种样式，缺键时选中对决条', () => {
    const wrapper = mount(MessagesSection);
    expect(wrapper.text()).toContain('行动面板样式');
    expect(wrapper.text()).not.toMatch(/正文演出|逐节演出正文/);
    const select = styleSelect(wrapper);
    expect(select.findAll('option').map((o) => o.text())).toEqual([
      '对决条',
      '血条残影',
      '战报行',
      '跳字舞台',
      '打出的牌',
    ]);
    expect((select.element as HTMLSelectElement).value).toBe('duel');
  });

  it('存了无效值时显示对决条', () => {
    mockSettings.actionPanelStyle = 'neon';
    const wrapper = mount(MessagesSection);
    expect((styleSelect(wrapper).element as HTMLSelectElement).value).toBe('duel');
  });

  it('切换下拉框写入设置袋，说明随之更新', async () => {
    const wrapper = mount(MessagesSection);
    await styleSelect(wrapper).setValue('battlelog');
    expect(mockSettings.actionPanelStyle).toBe('battlelog');
    await nextTick();
    expect(wrapper.get('.action-panel-style-desc').text()).toContain('战报');
  });
});
