/**
 * CreateStepBasic — 消耗明细列全（C-09）与超支就地提示（C-06）
 *
 * @vitest-environment jsdom
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { shallowMount, mount } from '@vue/test-utils';
import { reactive } from 'vue';
import CreateStepBasic from '../../../../src/ui/components/create/CreateStepBasic.vue';
import * as turnRoute from '@ui/lib/turn-route';

let mockCreate: any;

vi.mock('../../../../src/ui/stores/create-store', () => ({
  useCreateStore: () => mockCreate,
}));

beforeEach(() => {
  mockCreate = reactive({
    GENDER_OPTIONS: ['男', '女'],
    name: '',
    gender: '男',
    customGender: '',
    age: 18,
    persona: '',
    money: 0,
    destinyPoints: 0,
    raceOptions: [],
    identityOptions: [],
    flatLocationOptions: [],
    race: '人类',
    identity: '非贵族平民',
    startLocation: '',
    level: 5,
    tier: 2,
    tierName: '中坚',
    tierBonus: 1,
    basePoints: {},
    attributePoints: {},
    finalAttributes: {},
    BP_PER_ATTR_MAX: 6,
    MAX_BP: 25,
    usedBP: 25,
    remainingBP: 0,
    usedAP: 4,
    maxAP: 4,
    remainingAP: 0,
    hpPreview: 10,
    mpPreview: 10,
    spPreview: 10,
    raceCost: 0,
    identityCost: 10,
    levelCost: 20,
    moneyCost: 3,
    destinyCost: 5,
    equipmentCost: 30,
    itemCost: 0,
    skillCost: 0,
    totalCost: 72,
    reincarnationPoints: 1000,
    overspentPoints: 0,
    birthday: null,
    addBasePoint: vi.fn(),
    removeBasePoint: vi.fn(),
    setBasePoint: vi.fn(),
    distributeBasePointsEvenly: vi.fn(),
    randomizeBasePoints: vi.fn(),
    resetBasePoints: vi.fn(),
  });
});

it('原卡不再提供额外的战斗经验倍率', ({ onTestFinished }) => {
  const route = vi.spyOn(turnRoute, 'turnCardEnabled', 'get').mockReturnValue(true);
  onTestFinished(() => route.mockRestore());
  const wrapper = shallowMount(CreateStepBasic);
  expect(
    wrapper.findAllComponents({ name: 'FormSelect' }).map((field) => field.props('label')),
  ).not.toContain('经验档位');
  expect(wrapper.text()).not.toContain('战斗经验');
  wrapper.unmount();
});

it('人设只有一个可留空的多行输入框，保留自由格式', async () => {
  const wrapper = shallowMount(CreateStepBasic, { global: { stubs: { FormInput: false } } });
  expect(wrapper.findAll('textarea')).toHaveLength(1);
  const field = wrapper.get('textarea');
  await field.setValue('常年漂泊。\n\n  随身带一只旧罗盘。');
  expect(mockCreate.persona).toBe('常年漂泊。\n\n  随身带一只旧罗盘。');
  await field.setValue('');
  expect(mockCreate.persona).toBe('');
  wrapper.unmount();
});

it('选择自定义性别后可以填写建档资料', () => {
  mockCreate.gender = '自定义';
  const wrapper = shallowMount(CreateStepBasic);
  const input = wrapper
    .findAllComponents({ name: 'FormInput' })
    .find((field) => field.props('label') === '自定义性别')!;
  input.vm.$emit('update:modelValue', '测试性别');
  expect(mockCreate.customGender).toBe('测试性别');
  wrapper.unmount();
});

describe('CreateStepBasic — 消耗明细', () => {
  it('★ 列出等级、额外属性点、金钱、命运点数的花费与合计（C-09）', () => {
    const text = shallowMount(CreateStepBasic).find('.cost-summary').text();
    expect(text).toContain('等级 Lv.5 20点');
    expect(text).toContain('额外属性点 4点');
    expect(text).toContain('金钱 3点');
    expect(text).toContain('命运点数 5点');
    expect(text).toContain('合计 72 / 1000 点');
  });

  it('未超支时不显示超支提示', () => {
    const wrapper = shallowMount(CreateStepBasic);
    expect(wrapper.find('.cost-over').exists()).toBe(false);
  });

  it('★ 超支时在明细处写出超支额与调整方向（C-06）', () => {
    mockCreate.overspentPoints = 120;
    const wrapper = shallowMount(CreateStepBasic);
    expect(wrapper.find('.cost-summary').classes()).toContain('over');
    expect(wrapper.find('.cost-over').text()).toContain('转生点数超支 120');
    expect(wrapper.find('.cost-over').text()).toContain('无法创建角色');
  });
});

describe('CreateStepBasic — 基础点快捷分配', () => {
  // 只挂真 AppButton，其余子组件仍 stub（mount 才点得到 <button>）
  const mountQuick = () =>
    mount(CreateStepBasic, {
      global: {
        stubs: {
          FormInput: true,
          FormSelect: true,
          FormStepper: true,
          ResourceBar: true,
          AttributeEditor: true,
        },
      },
    });

  it('渲染平均分配 / 随机分配 / 重置三个按钮', () => {
    const quick = mountQuick().find('[data-test="bp-quick"]');
    expect(quick.text()).toContain('平均分配');
    expect(quick.text()).toContain('随机分配');
    expect(quick.text()).toContain('重置');
  });

  it('剩余为 0 时禁用平均分配；已用为 0 时禁用重置；随机分配始终可用', () => {
    mockCreate.remainingBP = 0;
    mockCreate.usedBP = 25;
    let wrapper = mountQuick();
    expect(wrapper.find('[data-test="bp-even"]').attributes('disabled')).toBeDefined();
    expect(wrapper.find('[data-test="bp-reset"]').attributes('disabled')).toBeUndefined();
    expect(wrapper.find('[data-test="bp-random"]').attributes('disabled')).toBeUndefined();

    mockCreate.remainingBP = 25;
    mockCreate.usedBP = 0;
    wrapper = mountQuick();
    expect(wrapper.find('[data-test="bp-even"]').attributes('disabled')).toBeUndefined();
    expect(wrapper.find('[data-test="bp-reset"]').attributes('disabled')).toBeDefined();
    expect(wrapper.find('[data-test="bp-random"]').attributes('disabled')).toBeUndefined();
  });

  it('点击按钮调用对应 store 动作；随机分配不把点击事件当 rng 传入', async () => {
    mockCreate.remainingBP = 10;
    mockCreate.usedBP = 15;
    const wrapper = mountQuick();
    await wrapper.find('[data-test="bp-even"]').trigger('click');
    await wrapper.find('[data-test="bp-random"]').trigger('click');
    await wrapper.find('[data-test="bp-reset"]').trigger('click');
    expect(mockCreate.distributeBasePointsEvenly).toHaveBeenCalledTimes(1);
    expect(mockCreate.randomizeBasePoints).toHaveBeenCalledTimes(1);
    expect(mockCreate.randomizeBasePoints).toHaveBeenCalledWith();
    expect(mockCreate.resetBasePoints).toHaveBeenCalledTimes(1);
  });

  it('基础列 AttributeEditor 带 editable，额外列不带', () => {
    const wrapper = shallowMount(CreateStepBasic);
    const editors = (sel: string) =>
      wrapper.findAll(sel).map((td) => td.findComponent({ name: 'AttributeEditor' }));
    const bpEditors = editors('.attr-bp');
    const apEditors = editors('.attr-ap');
    expect(bpEditors.length).toBe(5);
    expect(apEditors.length).toBe(5);
    expect(bpEditors.every((w) => w.props('editable') === true)).toBe(true);
    expect(apEditors.every((w) => !w.props('editable'))).toBe(true);
  });
});

describe('CreateStepBasic — 初始等级上限', () => {
  it('★ 等级步进器上限为 Lv.10，并提示「初始等级最高 Lv.10」', () => {
    const wrapper = shallowMount(CreateStepBasic);
    const stepper = wrapper
      .findAllComponents({ name: 'FormStepper' })
      .find((w) => w.props('label') === '等级')!;
    expect(stepper.props('max')).toBe(10);
    expect(wrapper.find('[data-test="level-cap-hint"]').text()).toBe('初始等级最高 Lv.10');
  });
});

describe('CreateStepBasic — 生日（可选）', () => {
  // 挂真 FormSelect 才拿得到 <select>，其余子组件 stub
  const mountBirthday = () =>
    mount(CreateStepBasic, {
      global: {
        stubs: {
          FormInput: true,
          FormStepper: true,
          ResourceBar: true,
          AttributeEditor: true,
          AppButton: true,
        },
      },
    });
  const monthSelect = (w: ReturnType<typeof mountBirthday>) =>
    w.find('[data-test="birthday-month"] select');
  const daySelect = (w: ReturnType<typeof mountBirthday>) =>
    w.find('[data-test="birthday-day"] select');

  it('原卡按月长显示日期，保留大月 31 日，换到短月时收至最后一天', async ({ onTestFinished }) => {
    const route = vi.spyOn(turnRoute, 'turnCardEnabled', 'get').mockReturnValue(true);
    onTestFinished(() => route.mockRestore());
    const wrapper = mountBirthday();
    const month = monthSelect(wrapper);
    const day = daySelect(wrapper);
    expect(wrapper.get('[data-test="birthday-hint"]').text()).toContain('闰年');
    await month.setValue('1');
    await day.setValue('31');
    expect(mockCreate.birthday).toEqual({ month: 1, day: 31 });
    await month.setValue('4');
    expect(day.findAll('option')).toHaveLength(30);
    expect(mockCreate.birthday).toEqual({ month: 4, day: 30 });
    await month.setValue('2');
    expect(day.findAll('option')).toHaveLength(29);
    expect(mockCreate.birthday).toEqual({ month: 2, day: 29 });
    await month.setValue('12');
    expect(day.findAll('option')).toHaveLength(31);
    expect(mockCreate.birthday).toEqual({ month: 12, day: 29 });
  });

  it('未设置时月份显示「不设置」，日下拉禁用且有 30 个选项，并显示说明', () => {
    const wrapper = mountBirthday();
    expect((monthSelect(wrapper).element as HTMLSelectElement).value).toBe('0');
    expect(monthSelect(wrapper).findAll('option').length).toBe(13);
    expect(monthSelect(wrapper).findAll('option')[0]!.text()).toBe('不设置');
    expect(monthSelect(wrapper).findAll('option')[12]!.text()).toBe('12月');
    expect(daySelect(wrapper).findAll('option').length).toBe(30);
    expect(daySelect(wrapper).attributes('disabled')).toBeDefined();
    expect(wrapper.find('[data-test="birthday-hint"]').text()).toBe(
      '每月 30 天；不设置则按 1 月 1 日计龄且不进日历',
    );
  });

  it('★ 从不设置选某月 → 生日为 {month, day: 1}，日下拉启用', async () => {
    const wrapper = mountBirthday();
    await monthSelect(wrapper).setValue('5');
    expect(mockCreate.birthday).toEqual({ month: 5, day: 1 });
    expect(daySelect(wrapper).attributes('disabled')).toBeUndefined();
  });

  it('换月保留已选的日；改日更新 store', async () => {
    mockCreate.birthday = { month: 3, day: 17 };
    const wrapper = mountBirthday();
    expect((daySelect(wrapper).element as HTMLSelectElement).value).toBe('17');
    await monthSelect(wrapper).setValue('8');
    expect(mockCreate.birthday).toEqual({ month: 8, day: 17 });
    await daySelect(wrapper).setValue('30');
    expect(mockCreate.birthday).toEqual({ month: 8, day: 30 });
  });

  it('★ 选回「不设置」→ 生日为 null，日下拉重新禁用', async () => {
    mockCreate.birthday = { month: 6, day: 9 };
    const wrapper = mountBirthday();
    await monthSelect(wrapper).setValue('0');
    expect(mockCreate.birthday).toBeNull();
    expect(daySelect(wrapper).attributes('disabled')).toBeDefined();
  });
});
