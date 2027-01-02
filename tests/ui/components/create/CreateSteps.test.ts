/**
 * CreateSteps.vue — 创建步骤指示器测试
 * @vitest-environment jsdom
 */
import { describe, it, expect } from 'vitest';
import { mount } from '@vue/test-utils';
import CreateSteps from '../../../../src/ui/components/create/CreateSteps.vue';

describe('CreateSteps', () => {
  it('十步向导按展示顺序导航，保留存档的原步骤编号', async () => {
    const wrapper = mount(CreateSteps, { props: { current: 7, withPreset: true } });
    const steps = wrapper.findAll('.step-dot');
    expect(steps).toHaveLength(10);
    expect(steps.slice(0, 5).map((step) => step.text())).toEqual([
      '01世界与核心',
      '02开局条件',
      '03角色资料',
      '04主角立绘选填',
      '05属性分配',
    ]);
    expect(wrapper.text()).not.toContain('剧情规划');
    expect(steps[8].attributes('aria-current')).toBe('step');
    expect(steps[8].text()).toContain('调整预设');
    expect(steps[9].text()).toBe('10启程确认');
    expect(wrapper.get('.rail-title small').text()).toBe('09 / 10');
    for (const step of steps) await step.trigger('click');
    expect(wrapper.emitted('select')).toEqual([[2], [0], [1], [10], [9], [3], [4], [5], [7], [8]]);
  });

  it('窄屏按编号跳到立绘页和确认页', async () => {
    const wrapper = mount(CreateSteps, { props: { current: 8, withPreset: true } });
    const select = wrapper.get('select');
    expect(wrapper.get('.rail-title small').text()).toBe('10 / 10');
    expect(select.get('option[value="8"]').text()).toBe('10　启程确认');
    await select.setValue('10');
    await select.setValue('8');
    expect(wrapper.emitted('select')).toEqual([[10], [8]]);
  });

  it('旧入口按显示顺序标记立绘前后的步骤', async () => {
    const wrapper = mount(CreateSteps, {
      props: { current: 10 },
    });
    const dots = wrapper.findAll('.step-dot');
    expect(dots).toHaveLength(9);
    expect(dots[1].classes()).toContain('done');
    expect(dots[2].classes()).toContain('active');
    expect(dots[3].classes()).not.toContain('done');
    await dots[2].trigger('click');
    expect(wrapper.emitted('select')).toEqual([[10]]);
  });

  it('当前步骤有 active class', () => {
    const wrapper = mount(CreateSteps, {
      props: { current: 3 },
    });
    const dots = wrapper.findAll('.step-dot');
    expect(dots[4].classes()).toContain('active');
    expect(dots[0].classes()).not.toContain('active');
  });

  it('已完成步骤有 done class', () => {
    const wrapper = mount(CreateSteps, {
      props: { current: 3 },
    });
    const dots = wrapper.findAll('.step-dot');
    expect(dots[0].classes()).toContain('done');
    expect(dots[1].classes()).toContain('done');
    expect(dots[2].classes()).toContain('done');
    expect(dots[3].classes()).toContain('done');
    expect(dots[4].classes()).not.toContain('done');
  });

  it('步骤标签文本正确', () => {
    const wrapper = mount(CreateSteps, {
      props: { current: 0 },
    });
    const labels = wrapper.findAll('.step-label');
    expect(labels[0].text()).toBe('难度选择');
    expect(labels[2].text()).toBe('主角立绘');
    expect(labels[3].text()).toBe('命定核心');
    expect(labels[4].text()).toBe('角色启用');
    expect(labels[7].text()).toBe('剧情规划');
    expect(labels[8].text()).toBe('确认提交');
  });

  it('剧情规划灰显，直接进入确认步骤后也不打勾', async () => {
    const wrapper = mount(CreateSteps, { props: { current: 7 } });
    const plot = wrapper.findAll('.step-dot')[7];
    expect(plot.attributes('disabled')).toBeDefined();
    expect(plot.classes()).not.toContain('done');
    expect(plot.find('.step-check').exists()).toBe(false);
    await plot.trigger('click');
    expect(wrapper.emitted('select')).toBeUndefined();
  });

  it('点击可用步骤会发出对应的切换事件', async () => {
    const wrapper = mount(CreateSteps, {
      props: { current: 0 },
    });

    await wrapper.findAll('.step-dot')[8].trigger('click');

    expect(wrapper.emitted('select')).toEqual([[7]]);
    expect(wrapper.findAll('.step-dot')[8].attributes('tabindex')).toBeUndefined();
  });

  it('禁用时不可切换步骤', async () => {
    const wrapper = mount(CreateSteps, {
      props: { current: 0, disabled: true },
    });

    await wrapper.findAll('.step-dot')[3].trigger('click');

    expect(wrapper.emitted('select')).toBeUndefined();
  });
});
