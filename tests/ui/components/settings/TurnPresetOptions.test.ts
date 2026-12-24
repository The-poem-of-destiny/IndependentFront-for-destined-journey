// @vitest-environment jsdom
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { nextTick, reactive } from 'vue';
import { afterEach, expect, it, vi } from 'vitest';
import {
  validateDraft,
  type PresetDraft,
  type PresetEntry,
  type SettingLine,
} from '@engine/turn/presets';
import TurnPresetOptions from '@ui/components/settings/TurnPresetOptions.vue';

enableAutoUnmount(afterEach);
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function setup() {
  const entry = (id: string, enabled: boolean): PresetEntry => ({
    id,
    name: id,
    description: '',
    group: 'features',
    enabled,
    locked: false,
    role: 'system',
    depth: null,
    content: '',
    marker: false,
  });
  const draft = reactive<PresetDraft>({
    id: 'fixture',
    name: '样本',
    adapter: 'plugin',
    pages: [
      { id: 'custom', label: '测试配置' },
      { id: 'tools', label: '生成' },
    ],
    warnings: [],
    entries: [
      { ...entry('chatHistory', true), marker: true, group: 'structure', locked: true },
      entry('甲', true),
      entry('乙', false),
    ],
    groups: [
      { id: 'features', label: '功能', page: 'custom', kind: 'toggles', allowNone: true },
      { id: 'extra', label: '独立分组', page: 'custom', kind: 'builtin', allowNone: true },
    ],
    controls: [
      {
        key: 'mode',
        type: 'select',
        label: '配置模式',
        section: '先选模式',
        page: 'custom',
        options: [
          { value: 'all', label: '全部' },
          { value: 'short', label: '精简' },
        ],
      },
      {
        key: 'amount',
        type: 'number',
        label: '条数',
        min: 1,
        max: 100,
        section: '先选模式',
        page: 'custom',
        hideWhen: { key: 'mode', equals: 'short' },
      },
      {
        key: 'title',
        type: 'text',
        label: '别名',
        section: '其他',
        page: 'custom',
        requiresGroup: 'features',
      },
      {
        key: 'amount2',
        type: 'number',
        label: '上限',
        min: 0,
        max: 99,
        section: '',
        page: 'custom',
        group: 'features',
        requiresEntry: '乙',
      },
      {
        key: 'flag',
        type: 'toggle',
        label: '标志',
        section: '',
        page: 'custom',
        group: 'features',
        warning: { entry: '甲', text: '当前组合需留意' },
      },
      {
        key: 'weights',
        type: 'weights',
        label: '随机比例',
        section: '',
        page: 'custom',
        group: 'extra',
        weights: [{ key: 'set', label: '配比' }],
        defaults: { set: { 左: 3, 右: 1 } },
        min: 0,
        max: 10,
      },
    ],
    values: {
      model: 'auto',
      newGameMode: 'direct',
      stream: true,
      context: 65536,
      maxTokens: 4096,
      topP: 1,
      temperature: 1,
      topK: 0,
      reasoningEffort: 'auto',
      stop: '',
      mode: 'all',
      amount: 27,
      amount2: 19,
      title: '名称',
      flag: true,
      weights: { set: { 左: 3, 右: 1 } },
    },
  });
  const page = mount(TurnPresetOptions, { props: { page: 'custom', modelValue: draft } });
  return { page, draft };
}

it('权重修改与还原相互独立，分组没有提示条目时仍显示插件控件', async () => {
  const { page, draft } = setup();
  const range = page.get<HTMLInputElement>('input[aria-label="配比 左"]');
  expect(range.attributes('aria-valuetext')).toContain('75%');
  await range.setValue('1');
  expect(draft.values.weights).toEqual({ set: { 左: 1, 右: 1 } });
  expect(range.attributes('aria-valuetext')).toContain('50%');
  await page.get('.weights button').trigger('click');
  expect(draft.values.weights).toEqual({ set: { 左: 3, 右: 1 } });
  await range.setValue('4');
  expect(draft.controls?.[5]?.defaults).toEqual({ set: { 左: 3, 右: 1 } });
  expect(page.text()).toContain('当前组合需留意');
  await page.get('.plugin-field input[type=checkbox]').setValue(false);
  expect(draft.values.flag).toBe(false);
  expect(draft.entries.find((e) => e.id === '甲')?.enabled).toBe(true);
  expect(page.text()).not.toContain('当前组合需留意');
});

it('插件声明分节和可见条件，隐藏或禁用数字项时还原最后的有效值', async () => {
  const { page, draft } = setup();
  expect(page.findAll('h4').map((el) => el.text())).toEqual([
    '先选模式',
    '其他',
    '功能',
    '独立分组',
  ]);
  const [entryA, entryB] = page.findAll('.group > label.choice input');
  const [amount, limit] = page.findAll<HTMLInputElement>('input[type=number]');
  expect(limit.element.disabled).toBe(true);
  await entryB.setValue(true);
  expect(limit.element.disabled).toBe(false);
  await limit.setValue('52');
  await limit.setValue('');
  await entryB.setValue(false);
  expect(limit.element.disabled).toBe(true);
  expect(draft.values.amount2).toBe(52);
  await amount.setValue('37');
  await amount.setValue('101');
  expect(() => validateDraft(draft)).toThrow('条数');
  await page.get('select').setValue('short');
  expect(draft.values.amount).toBe(37);
  expect(page.text()).not.toContain('条数');
  const input = page.get<HTMLInputElement>('.plugin-field input:not([type])');
  await input.setValue('修改后');
  await entryA.setValue(false);
  expect(input.element.disabled).toBe(true);
  expect(draft.values.title).toBe('修改后');
  expect(() => validateDraft(draft)).not.toThrow();
});

it('上下文、思考等级、停止序列和采样由预设控制，本档保留建档时的生成方式', async () => {
  const { page, draft } = setup();
  await page.setProps({ page: 'tools' });
  const label = (name: string) => page.findAll('label').find((el) => el.text().startsWith(name))!;
  expect(page.text()).not.toContain('连接中单独指定的参数优先');
  await label('新档默认模式').get('select').setValue('direct_cached');
  await label('上下文预算').get('input').setValue('8192');
  await label('Top K').get('input').setValue('23');
  await label('思考等级').get('select').setValue('high');
  await label('停止序列').get('textarea').setValue('甲\n乙');
  expect(draft.values).toMatchObject({
    context: 8192,
    topK: 23,
    reasoningEffort: 'high',
    stop: '甲\n乙',
    newGameMode: 'direct_cached',
  });
  await page.setProps({ saveMode: 'direct' });
  expect(page.text()).toContain('本档 · 直出');
  expect(page.text()).not.toContain('缓存直出策略');
});

it('主动选择才联动流式，提示仅在实际开启时出现，手动关闭和切换页面后保留原值', async () => {
  const { page, draft } = setup();
  draft.values.stream = false;
  draft.modelRules = [{ id: '组合甲', contains: ['flash'], entries: [] }];
  const mode = draft.controls![0];
  mode.page = 'tools';
  mode.onSelect = {
    model: '组合甲',
    when: { key: 'mode', equals: 'short' },
    target: 'stream',
    value: true,
    notice: '已开启示例开关',
  };
  await page.setProps({ page: 'tools', currentModel: 'gemini-3.8-flash' });
  const select = () => page.get('.plugin-field select');
  const stream = () => page.get<HTMLInputElement>('.choice input[type=checkbox]');
  expect(stream().element.checked).toBe(false);
  await select().setValue('short');
  expect(stream().element.checked).toBe(true);
  expect(page.get('[role=status]').text()).toBe('已开启示例开关');
  await stream().setValue(false);
  expect(page.find('[role=status]').exists()).toBe(false);
  await page.setProps({ page: 'custom' });
  await page.setProps({ page: 'tools' });
  expect(draft.values.mode).toBe('short');
  expect(stream().element.checked).toBe(false);
  await select().setValue('all');
  expect(stream().element.checked).toBe(false);
  await stream().setValue(true);
  await select().setValue('short');
  expect(page.find('[role=status]').exists()).toBe(false);
});

it('联动只作用于匹配的模型组合，不能改动任意字段', async () => {
  const { page, draft } = setup();
  draft.values.stream = false;
  draft.values.model = '组合乙';
  const mode = draft.controls![0];
  mode.onSelect = {
    model: '组合甲',
    when: { key: 'mode', equals: 'short' },
    target: 'stream',
    value: true,
    notice: '已开启示例开关',
  };
  draft.controls!.push({
    type: 'select',
    key: 'model',
    page: 'custom',
    label: '组合',
    section: '其他',
    options: [
      { value: '组合甲', label: '组合甲' },
      { value: '组合乙', label: '组合乙' },
    ],
    onSelect: mode.onSelect,
  });
  await page.get('select').setValue('short');
  expect(draft.values.stream).toBe(false);
  await page.findAll('select')[1].setValue('组合甲');
  expect(draft.values.stream).toBe(true);
  expect(page.get('[role=status]').text()).toBe('已开启示例开关');
  draft.values.stream = false;
  Object.assign(mode.onSelect, { target: 'amount' });
  await page.get('select').setValue('all');
  await page.get('select').setValue('short');
  expect(draft.values.stream).toBe(false);
  expect(draft.values.amount).toBe(27);
});

it('快捷输入保留自定义值，受条件和范围约束，随机值仅在主动点击后写入', async () => {
  const { page, draft } = setup();
  const [, amount, title] = draft.controls!;
  amount.shortcuts = [
    { value: 15, label: '十五' },
    { value: 101, label: '越界' },
  ];
  title.shortcuts = [{ value: 'custom', label: '样例' }];
  title.randomHex = { bytes: 8, label: '重新生成', when: { key: 'mode', equals: 'all' } };
  const random = vi.spyOn(crypto, 'getRandomValues');
  const button = (text: string) => page.findAll('button').find((b) => b.text() === text)!;
  await nextTick();
  expect(draft.values.amount).toBe(27);
  expect(draft.values.title).toBe('名称');
  expect(random).not.toHaveBeenCalled();
  expect(page.text()).not.toContain('越界');
  await button('十五').trigger('click');
  expect(draft.values.amount).toBe(15);
  await button('样例').trigger('click');
  expect(draft.values.title).toBe('custom');
  expect(button('样例').attributes('aria-pressed')).toBe('true');
  await page.get('.plugin-field input:not([type])').setValue('手动');
  expect(draft.values.title).toBe('手动');
  await page.get('select').setValue('short');
  expect(page.text()).not.toContain('重新生成');
  await page.get('select').setValue('all');
  await button('重新生成').trigger('click');
  expect(random).toHaveBeenCalledTimes(1);
  expect(draft.values.title).toMatch(/^[a-f0-9]{16}$/);
  draft.entries[1].enabled = false;
  await nextTick();
  expect(button('重新生成').attributes('disabled')).toBeDefined();
});

async function setupLists() {
  const { page, draft } = setup();
  for (const [key, label] of [
    ['a', '记录甲'],
    ['b', '记录乙'],
  ]) {
    draft.controls!.push({
      key,
      label,
      page: 'custom',
      section: '列表',
      type: 'notes',
      noteDefaults: [{ id: 'original', text: '初值', enabled: true }],
      noteBackup: {
        format: 'notes',
        version: 1,
        field: 'field_' + key,
        legacyPath: ['items', 'values'],
      },
    });
    draft.values[key] = [{ id: key, enabled: false, text: '已存 ' + key }];
  }
  await nextTick();
  const button = (text: string) => page.findAll('button').find((b) => b.text() === text)!;
  const rows = (key: string) => draft.values[key] as SettingLine[];
  const input = page.get('input[type=file]');
  async function upload(data: unknown) {
    Object.defineProperty(input.element, 'files', {
      configurable: true,
      value: [{ text: async () => JSON.stringify(data) }],
    });
    await input.trigger('change');
    await flushPromises();
  }
  return { page, draft, button, rows, upload };
}

it('列表支持撤销最近删除，恢复默认需确认，跨草稿清除撤销记录', async () => {
  const { page, draft, button, rows } = await setupLists();
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
  await button('添加记录甲').trigger('click');
  await button('移除').trigger('click');
  expect(rows('a')).toHaveLength(1);
  await button('撤销删除').trigger('click');
  expect(rows('a')[0]).toEqual({ id: 'a', enabled: false, text: '已存 a' });
  await button('恢复默认').trigger('click');
  expect(rows('a')).toHaveLength(2);
  confirm.mockReturnValue(true);
  await button('恢复默认').trigger('click');
  expect(rows('a')).toEqual([{ id: 'original', enabled: true, text: '初值' }]);
  rows('a')[0].text = '手动';
  expect(draft.controls!.find((c) => c.key === 'a')!.noteDefaults![0].text).toBe('初值');
  await button('移除').trigger('click');
  await page.setProps({ modelValue: { ...draft, id: 'other' } });
  expect(page.text()).not.toContain('撤销删除');
});

it('多列表备份在导入前完整检查，追加合并跳过空行和重复项，旧文件仅覆盖声明字段', async () => {
  const { page, button, rows, upload } = await setupLists();
  const data = {
    format: 'notes',
    version: 1,
    field_a: [
      { text: ' 已存 a ' },
      { text: '新项', enabled: false },
      { text: '新项' },
      { text: ' ' },
    ],
    field_b: [{ text: '乙' }],
  };
  await upload({ ...data, field_b: [{ text: '坏项', enabled: 0 }] });
  expect(page.text()).toContain('无法识别');
  expect(rows('a')).toHaveLength(1);
  await upload({ ...data, version: 2 });
  expect(page.text()).not.toContain('追加合并');
  for (let i = 0; i < 2; i++) {
    await upload(data);
    await button('追加合并').trigger('click');
    expect(rows('a')).toHaveLength(2);
    expect(rows('b')).toHaveLength(2);
  }
  expect(rows('a')[1]).toMatchObject({ text: '新项', enabled: false });
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
  await upload({ items: [{}, { values: { field_b: [{ text: '旧档', id: 'external' }] } }] });
  await button('覆盖当前').trigger('click');
  expect(rows('b')).toHaveLength(2);
  confirm.mockReturnValue(true);
  await button('覆盖当前').trigger('click');
  expect(rows('a')).toHaveLength(2);
  expect(rows('b')).toMatchObject([{ text: '旧档', enabled: true }]);
  expect(rows('b')[0].id).not.toBe('external');
});

it('只导出可编辑列表的正文和开关，受保护草稿禁用导出并允许本地导入', async () => {
  const { page, draft, button, upload, rows } = await setupLists();
  const create = vi.fn((_blob: Blob) => 'blob:local');
  const revoke = vi.fn();
  vi.stubGlobal(
    'URL',
    class extends URL {
      static override createObjectURL = create;
      static override revokeObjectURL = revoke;
    },
  );
  const clicked = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  await button('导出设定').trigger('click');
  expect(clicked).toHaveBeenCalledTimes(1);
  const file = create.mock.calls[0][0];
  const text = await new Promise<string>((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.readAsText(file);
  });
  expect(JSON.parse(text)).toEqual({
    format: 'notes',
    version: 1,
    exportedAt: expect.any(String),
    field_a: [{ text: '已存 a', enabled: false }],
    field_b: [{ text: '已存 b', enabled: false }],
  });
  draft.protected = true;
  await nextTick();
  expect(page.text()).not.toContain('导出设定');
  await upload({ format: 'notes', version: 1, field_a: [{ text: '手动设定' }] });
  await button('追加合并').trigger('click');
  expect(rows('a')).toHaveLength(2);
  expect(create).toHaveBeenCalledTimes(1);
});
