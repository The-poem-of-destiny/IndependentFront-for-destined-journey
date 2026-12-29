// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import type { PresetDraft, PresetEntry } from '@engine/turn/presets';
import { installRuntimePack } from '@engine/content/pack-runtime';
import TurnPresetPanel from '@ui/components/settings/TurnPresetPanel.vue';

const io = vi.hoisted(() => ({
  loadPresetEditor: vi.fn(),
  savePreset: vi.fn(),
  stageCreationPreset: vi.fn(),
  previewPreset: vi.fn(),
  validatePresetRequest: vi.fn(),
  resetPreset: vi.fn(),
  followPresetDefault: vi.fn(),
  saveProfile: vi.fn(),
  loadProfile: vi.fn(),
  deleteProfile: vi.fn(),
  importPreset: vi.fn(),
  exportPreset: vi.fn(),
}));
const confirm = vi.hoisted(() => vi.fn());
vi.mock('@ui/lib/turn-presets', () => io);
vi.mock('@ui/lib/turn-route', () => ({ turnCardEnabled: true, TURN_LIST: '@list' }));
vi.mock('@ui/lib/confirm-dialog', () => ({ confirmDialog: confirm }));

function entry(id: string, group: string, enabled: boolean): PresetEntry {
  return {
    id,
    name: id,
    enabled,
    group,
    role: 'system',
    description: '',
    marker: id === 'chatHistory',
    content: id + '原文',
    depth: null,
    locked: group === 'structure' || group === 'models',
  };
}
function sample(id = '甲'): PresetDraft {
  return {
    id,
    name: '样本' + id,
    adapter: 'plugin',
    warnings: [],
    pages: [
      { id: 'daily', label: '日常' },
      { id: 'custom-settings', label: '设定' },
      { id: 'tools', label: '工具' },
    ],
    groups: [
      { id: 'difficulty', label: '难度', page: 'daily', kind: 'single', allowNone: false },
      {
        id: 'extra',
        label: '附加设定',
        page: 'custom-settings',
        kind: 'builtin',
        allowNone: false,
      },
    ],
    entries: [
      entry('chatHistory', 'structure', true),
      entry('普通', 'difficulty', true),
      entry('困难', 'difficulty', false),
      entry('协议', 'structure', true),
      entry('玩家设定', 'extra', true),
      entry('甲末段', 'models', true),
      entry('乙末段', 'models', false),
    ],
    modelRules: [
      {
        id: '组合甲',
        contains: ['flash'],
        entries: [],
        choice: { key: 'ending', ids: { left: '甲末段', right: '乙末段' } },
      },
    ],
    controls: [
      {
        key: 'model',
        type: 'select',
        label: '提示组合',
        section: '模型匹配',
        page: 'tools',
        options: [
          { value: 'auto', label: '自动' },
          { value: '组合甲', label: '组合甲' },
        ],
      },
      {
        key: 'ending',
        type: 'select',
        label: '结尾',
        section: '模型匹配',
        page: 'tools',
        options: [
          { value: 'left', label: '甲尾部' },
          { value: 'right', label: '乙尾部' },
        ],
      },
      {
        key: 'instructions',
        type: 'notes',
        label: '自选设定',
        section: '',
        page: 'custom-settings',
        group: 'extra',
      },
    ],
    values: {
      model: 'auto',
      ending: 'left',
      instructions: [],
      context: 65536,
      topK: 0,
      reasoningEffort: 'auto',
      stop: '',
      maxTokens: 8192,
      temperature: 1,
      topP: 0.95,
    },
  };
}
let view: VueWrapper;
beforeEach(() => {
  vi.resetAllMocks();
  io.loadPresetEditor.mockImplementation(async (_saveId, id) => ({
    draft: sample(id),
    choices: [
      { id: '甲', name: '样本甲' },
      { id: '乙', name: '样本乙' },
    ],
    profiles: [],
    defaultId: '甲',
  }));
  io.previewPreset.mockResolvedValue({
    estimatedTokens: 88,
    note: '仅预览',
    messages: [{ role: 'user', content: '已展开' }],
  });
});
afterEach(() => {
  view?.unmount();
  installRuntimePack(undefined, false);
});
async function display(saveId?: string) {
  view = mount(TurnPresetPanel, {
    props: { saveId, currentModel: 'gemini-3.8-flash' },
    global: {
      stubs: {
        AppModal: { props: ['open'], template: '<div v-if="open"><slot/></div>' },
      },
    },
  });
  await flushPromises();
}
function button(text: string) {
  const found = view.findAll('button').find((b) => b.text() === text);
  if (!found) throw new Error('缺少按钮 ' + text);
  return found;
}
describe('原卡预设助手', () => {
  it('向导沿用所选模式，未改动时保持跟随，编辑后只向建档草稿提交', async () => {
    const panel = mount(TurnPresetPanel, { props: { creation: { mode: 'direct_cached' } } });
    view = panel;
    await flushPromises();
    expect(view.text()).not.toContain('应用为默认');
    expect(await panel.vm.stage()).toBe(true);
    expect(view.emitted('staged')).toBeUndefined();
    await button('工具').trigger('click');
    expect(view.text()).toContain('本档 · 缓存直出');
    expect(view.text()).not.toContain('新档默认模式');
    const temp = view
      .findAll('label')
      .find((e) => e.text() === '温度')!
      .get('input');
    await temp.setValue('3');
    expect(await panel.vm.stage()).toBe(false);
    await temp.setValue('0.4');
    const staged = { name: '样本甲', preset: { scope: '包甲', patch: {} } };
    io.stageCreationPreset.mockResolvedValue(staged);
    expect(await panel.vm.stage()).toBe(true);
    expect(view.emitted('staged')).toEqual([[staged]]);
    expect(io.savePreset).not.toHaveBeenCalled();
  });

  it('向导校验和预览传入当前生成模式，切换后清除旧校验', async () => {
    await display();
    await view.setProps({ creation: { mode: 'direct_cached' } });
    io.validatePresetRequest.mockResolvedValueOnce('缓存模式校验通过');
    await button('验证预设').trigger('click');
    await flushPromises();
    expect(view.text()).toContain('缓存模式校验通过');
    expect(io.validatePresetRequest.mock.lastCall?.[3]).toEqual({ creationMode: 'direct_cached' });
    await view.setProps({ creation: { mode: 'direct' } });
    expect(view.text()).not.toContain('缓存模式校验通过');
    await button('预览请求').trigger('click');
    await flushPromises();
    expect(io.previewPreset.mock.lastCall?.[3]).toEqual({ creationMode: 'direct' });
  });

  it('按包内页面和互斥组显示，预览与应用分开，应用仅写当前档', async () => {
    await display('档甲');
    expect(view.text()).toContain('留在本机浏览器，不随存档备份迁移');
    await view.findAll('input[type=radio]')[1].setValue(true);
    await button('工具').trigger('click');
    expect(view.text()).toContain('gemini-3.8-flash · 组合甲');
    await button('预览请求').trigger('click');
    await flushPromises();
    expect(io.previewPreset).toHaveBeenCalledWith(
      expect.objectContaining({ id: '甲' }),
      '档甲',
      'gemini-3.8-flash',
      undefined,
    );
    expect(view.text()).toContain('已展开');
    expect(io.savePreset).not.toHaveBeenCalled();
    await button('应用到本档').trigger('click');
    await flushPromises();
    const [draft, id] = io.savePreset.mock.calls[0] as [PresetDraft, string];
    expect(id).toBe('档甲');
    expect(
      draft.entries.filter((x) => x.group === 'difficulty' && x.enabled).map((x) => x.id),
    ).toEqual(['困难']);
    expect(view.emitted('saved')).toHaveLength(1);
  });
  it('游戏内预览保留编辑中的行动、当前楼层和重组模式，不应用预设', async () => {
    await display('档乙');
    const turn = {
      action: '推开房门',
      pendingDraft: false,
      mode: 'rebuild' as const,
      expected: { headId: '楼乙', revision: 2 },
      contentId: '卡乙',
      endpointId: '连接乙',
    };
    await view.setProps({ turn: { ...turn, pendingDraft: true } });
    expect(button('预览请求').attributes('disabled')).toBeDefined();
    expect(button('验证预设').attributes('disabled')).toBeDefined();
    expect(view.text()).toContain('请先处理当前草稿');
    expect(button('应用到本档').attributes('disabled')).toBeUndefined();
    await view.setProps({ turn });
    await view.findAll('input[type=radio]')[1].setValue(true);
    await button('预览请求').trigger('click');
    await flushPromises();
    expect(io.previewPreset).toHaveBeenCalledWith(
      expect.objectContaining({ id: '甲' }),
      '档乙',
      'gemini-3.8-flash',
      turn,
    );
    expect(view.text()).toContain('尚未应用的预设修改');
    expect(io.savePreset).not.toHaveBeenCalled();
  });
  it('同名模型切换连接后清除旧校验，应用仍只更新默认预设', async () => {
    await display();
    await view.setProps({ endpointId: '连接甲' });
    io.validatePresetRequest.mockResolvedValueOnce('连接甲校验通过');
    await button('验证预设').trigger('click');
    await flushPromises();
    expect(view.text()).toContain('连接甲校验通过');
    await view.setProps({ endpointId: '连接乙' });
    expect(view.text()).not.toContain('连接甲校验通过');
    await button('应用为默认').trigger('click');
    await flushPromises();
    expect(io.savePreset).toHaveBeenCalledWith(expect.objectContaining({ id: '甲' }), undefined);
  });
  it('模型输出上限无效时阻止应用，失败后保留修改供重试', async () => {
    await display();
    await button('工具').trigger('click');
    const budget = view.get('input[type=number]');
    await budget.setValue('0');
    expect(button('应用为默认').attributes('disabled')).toBeDefined();
    await budget.setValue('4096');
    io.savePreset.mockRejectedValueOnce(new Error('空间不足'));
    await button('应用为默认').trigger('click');
    await flushPromises();
    expect(view.get('[role=alert]').text()).toContain('空间不足');
    expect(view.emitted('saved')).toBeUndefined();
    await button('应用为默认').trigger('click');
    await flushPromises();
    expect(io.savePreset).toHaveBeenLastCalledWith(
      expect.objectContaining({ values: expect.objectContaining({ maxTokens: 4096 }) }),
      undefined,
    );
  });
  it('有未应用的修改时取消切换将保留条目和下拉框选中值', async () => {
    await display();
    await view.findAll('input[type=radio]')[1].setValue(true);
    confirm.mockResolvedValue(false);
    await view.get('select').setValue('乙');
    await flushPromises();
    expect(io.loadPresetEditor).toHaveBeenCalledTimes(1);
    expect(view.get<HTMLSelectElement>('select').element.value).toBe('甲');
    expect(view.findAll<HTMLInputElement>('input[type=radio]')[1].element.checked).toBe(true);
  });
  it('保护包隐藏高级编辑并关闭导出和完整预览', async () => {
    io.loadPresetEditor.mockResolvedValueOnce({
      draft: { ...sample(), protected: true },
      choices: [],
      profiles: [],
      defaultId: '甲',
    });
    await display();
    expect(view.text()).not.toContain('高级编辑');
    expect(button('导出 JSON').attributes('disabled')).toBeDefined();
    expect(button('预览请求').attributes('disabled')).toBeDefined();
    io.validatePresetRequest.mockResolvedValueOnce('本机校验已通过');
    await view.setProps({ endpointId: '创角连接' });
    await button('验证预设').trigger('click');
    await flushPromises();
    expect(io.validatePresetRequest).toHaveBeenCalledWith(
      expect.objectContaining({ protected: true }),
      undefined,
      'gemini-3.8-flash',
      undefined,
      '创角连接',
    );
    expect(view.text()).toContain('本机校验已通过');
    expect(view.text()).not.toContain('协议原文');
    expect(io.previewPreset).not.toHaveBeenCalled();
    expect(io.savePreset).not.toHaveBeenCalled();
    await view.findAll('input[type=radio]')[1].setValue(true);
    expect(view.text()).not.toContain('本机校验已通过');
  });
  it('运行态锁定时清空显示，即使旧预览稍后完成也不显示内容', async () => {
    let finish!: (value: unknown) => void;
    io.previewPreset.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    await display();
    await button('预览请求').trigger('click');
    installRuntimePack(undefined, true);
    finish({ messages: [{ role: 'system', content: '过期原文' }], estimatedTokens: 100, note: '' });
    await flushPromises();
    expect(view.text()).not.toContain('过期原文');
    expect(view.text()).not.toContain('样本甲');
    expect(view.text()).toContain('已锁定');
    expect(io.loadPresetEditor).toHaveBeenCalledTimes(1);
  });
  it('本机校验期间锁包则丢弃迟到结果，并保留锁定提示', async () => {
    let finish!: (result: string) => void;
    io.validatePresetRequest.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    await display();
    await button('验证预设').trigger('click');
    installRuntimePack(undefined, true);
    finish('过期验证');
    await flushPromises();
    expect(view.text()).not.toContain('过期验证');
    expect(view.text()).toContain('已锁定');
  });
  it('模型组合的候选项联动高级编辑，切换后只展示实际选中的尾部', async () => {
    await display();
    await button('工具').trigger('click');
    await view
      .findAll('select')
      .find((el) => el.text().includes('乙尾部'))!
      .setValue('right');
    await button('高级编辑').trigger('click');
    await view.get('.editor .tools input[type=checkbox]').setValue(true);
    const list = view.get('[aria-label="提示词列表"]');
    expect(list.text()).toContain('乙末段');
    expect(list.text()).not.toContain('甲末段');
  });

  it('高级编辑不允许修改协议或跨越锁定条目，搜索命中后改写正文不影响其他条目', async () => {
    await display();
    await button('高级编辑').trigger('click');
    await view.get('input[type=search]').setValue('协议');
    expect(view.get('textarea').attributes('readonly')).toBeDefined();
    await view.get('input[type=search]').setValue('普通原文');
    expect(button('上移').attributes('disabled')).toBeDefined();
    await view.get('textarea').trigger('focus');
    await view.get('textarea').setValue('改写后');
    await button('下移').trigger('click');
    await button('应用为默认').trigger('click');
    await flushPromises();
    const saved = io.savePreset.mock.calls[0][0] as PresetDraft;
    expect(saved.entries[2]).toMatchObject({ id: '普通', content: '改写后' });
    expect(saved.entries[1]).toMatchObject({ id: '困难', content: '困难原文' });
  });
  it('保存跨档方案不套用到当前存档，新增的设定随方案保存', async () => {
    await display('档甲');
    await button('设定').trigger('click');
    await button('添加自选设定').trigger('click');
    await view.get('textarea').setValue('从车站出发');
    await view.get('input[placeholder="输入新名称或同名覆盖"]').setValue('短途');
    await button('保存方案').trigger('click');
    await flushPromises();
    const [name, saved] = io.saveProfile.mock.calls[0] as [string, PresetDraft];
    expect(name).toBe('短途');
    expect(saved.values.instructions).toMatchObject([{ enabled: true, text: '从车站出发' }]);
    expect(io.savePreset).not.toHaveBeenCalled();
  });
});
