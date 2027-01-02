/** @vitest-environment jsdom */
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { flushPromises, mount, enableAutoUnmount } from '@vue/test-utils';
import { reactive } from 'vue';
import CreateStepPortrait from '@ui/components/create/CreateStepPortrait.vue';
import { newPortraitDraft, portraitLibrary } from '@ui/lib/portrait-draft';
import { confirmDialog } from '@ui/lib/confirm-dialog';
import { generateOpenAIPortrait } from '@ui/lib/portrait-openai';
import { assistPortrait, generateNaiPortrait } from '@ui/lib/portrait-generation';

const save = vi.fn();
const saveNow = vi.fn(() => true);
const settings = reactive({
  apiPool: [],
  imageNovelai: { model: 'nai' },
  portraitCustomPrompt: undefined as { prompt: string; negative: string } | undefined,
  portraitPromptLibrary: undefined as ReturnType<typeof portraitLibrary> | undefined,
});
const store = reactive({
  portrait: newPortraitDraft(),
  gender: '女',
  age: 25,
  race: '人类',
  identity: '测绘师',
  persona: '蓝发',
  autoSaveDraft: vi.fn(),
});
vi.mock('@ui/stores/create-store', () => ({ useCreateStore: () => store }));
vi.mock('@ui/lib/confirm-dialog', () => ({ confirmDialog: vi.fn() }));
vi.mock('@ui/stores/settings-store', () => ({
  useSettingsStore: () => ({ settings, saveNow }),
}));
vi.mock('@ui/stores/ui-store', () => ({ useUIStore: () => ({ creationEndpointId: 'main' }) }));
vi.mock('@ui/lib/turn-route', () => ({ turnCardEnabled: true }));
vi.mock('@ui/lib/turn-client', () => ({
  createTurnClient: (_: unknown, id: string) => ({ model: id }),
}));
vi.mock('@ui/stores/api-source-store', () => ({
  useApiSourceStore: () => ({ imageConnections: [] }),
}));
vi.mock('@ui/stores/asset-store', () => ({
  useAssetStore: () => ({ assets: [], importForCharacter: save }),
}));
vi.mock('@ui/lib/portrait-generation', () => ({
  decodePortrait: async (blob: Blob) => blob,
  assistPortrait: vi.fn(),
  generateNaiPortrait: vi.fn(),
}));
vi.mock('@ui/lib/portrait-openai', () => ({ generateOpenAIPortrait: vi.fn() }));

enableAutoUnmount(afterEach);
beforeEach(() => {
  vi.resetAllMocks();
  settings.portraitCustomPrompt = undefined;
  settings.portraitPromptLibrary = undefined;
  store.portrait = newPortraitDraft();
  vi.stubGlobal('URL', {
    createObjectURL: vi.fn(() => 'blob:candidate'),
    revokeObjectURL: vi.fn(),
  });
});
afterEach(() => vi.unstubAllGlobals());

function setup() {
  const view = mount(CreateStepPortrait);
  const click = async (label: string) => {
    const button = view.findAll('button').find((b) => b.text() === label)!;
    expect(button.element.disabled).toBe(false);
    await button.trigger('click');
    await flushPromises();
  };
  return { view, click };
}

it('只显式保存自定义正负提示词，取消默认保留本次输入，不发送请求', async () => {
  const { view, click } = setup();
  const slot = view.findAll('select')[1]!;
  expect(view.text()).not.toContain('保存提示词');
  await slot.setValue('custom');
  await view.get('[aria-label="提示词名称"]').setValue('晨光');
  await view.get('textarea').setValue('蓝发\n手绘');
  await view.get('input:not([type])').setValue('水印');
  expect(settings.portraitCustomPrompt).toBeUndefined();
  await click('保存提示词');
  expect(view.text()).toContain('晨光 · 默认');
  expect(settings.portraitPromptLibrary?.items[0]).toMatchObject({
    name: '晨光',
    prompt: '蓝发\n手绘',
    negative: '水印',
  });
  await view.get('textarea').setValue('临时改写');
  expect(settings.portraitPromptLibrary?.items[0].prompt).toBe('蓝发\n手绘');
  await click('图生图修图');
  expect(view.text()).not.toContain('保存提示词');
  await click('文字生成');
  await click('取消默认');
  expect(settings.portraitPromptLibrary?.defaultId).toBeUndefined();
  expect(settings.portraitPromptLibrary?.items).toHaveLength(1);
  expect(view.get('textarea').element.value).toBe('临时改写');
  expect(saveNow).toHaveBeenCalledTimes(2);
  expect(generateNaiPortrait).not.toHaveBeenCalled();
  expect(generateOpenAIPortrait).not.toHaveBeenCalled();
});

it('本机写入失败时保留原默认值和当前输入，可重试覆盖', async () => {
  settings.portraitCustomPrompt = { prompt: '旧版', negative: '水印' };
  store.portrait = newPortraitDraft(undefined, portraitLibrary(settings));
  const { view, click } = setup();
  await view.get('textarea').setValue('新版');
  saveNow.mockReturnValueOnce(false);
  await click('保存修改');
  expect(view.get('[role="alert"]').text()).toContain('无法更新');
  expect(settings.portraitCustomPrompt.prompt).toBe('旧版');
  await click('保存修改');
  expect(settings.portraitCustomPrompt).toBeUndefined();
  expect(settings.portraitPromptLibrary?.items[0]).toMatchObject({
    name: '我的提示词',
    prompt: '新版',
    negative: '水印',
  });
});

it('多套提示词可命名、另存、切换、改名、设默认及确认删除，重名不覆盖', async () => {
  const { view, click } = setup();
  const slot = view.findAll('select')[1]!;
  await slot.setValue('custom');
  const name = view.get('[aria-label="提示词名称"]');
  const input = view.get('textarea');
  await input.setValue('长发');
  await click('保存提示词');
  expect(view.text()).toContain('请填写提示词名称');
  await name.setValue('长发版');
  await click('保存提示词');
  const first = store.portrait.slot;
  await input.setValue('短发');
  await click('另存为');
  expect(view.text()).toContain('名称已存在');
  await name.setValue('短发版');
  await click('另存为');
  const second = store.portrait.slot;
  expect(second).not.toBe(first);
  await click('设为默认');
  await slot.setValue(first);
  expect(input.element.value).toBe('长发');
  await name.setValue('改名后');
  await input.setValue('卷发');
  await click('保存修改');
  expect(store.portrait.slot).toBe(first);
  expect(settings.portraitPromptLibrary?.items[0]).toMatchObject({
    id: first,
    name: '改名后',
    prompt: '卷发',
  });
  await slot.setValue(second);
  expect(input.element.value).toBe('短发');
  vi.mocked(confirmDialog).mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  await click('删除提示词');
  expect(settings.portraitPromptLibrary?.items).toHaveLength(2);
  await click('删除提示词');
  expect(settings.portraitPromptLibrary?.items.map((item) => item.id)).toEqual([first]);
  expect(settings.portraitPromptLibrary?.defaultId).toBeUndefined();
  expect(store.portrait.prompts[second]).toBeUndefined();
});

it('OpenAI 对话与全身切换保留人物描述，构图可单独编辑，不影响自定义与 NovelAI', async () => {
  const draft = store.portrait;
  draft.provider = 'openai';
  draft.openai.apiKey = 'gen';
  const { view, click } = setup();
  const [provider, slot] = view.findAll('select');
  const layout = () => view.get<HTMLTextAreaElement>('[aria-label="构图提示词"]');
  expect(layout().element.value).toContain('单人对话立绘');
  await view.get('textarea').setValue('灰发剑士');
  await layout().setValue('平视对话');
  await slot.setValue('second');
  expect(view.get('textarea').element.value).toBe('灰发剑士');
  expect(layout().element.value).toContain('两只鞋');
  vi.mocked(generateOpenAIPortrait).mockResolvedValue(new Blob(['image']));
  await click('生成立绘');
  expect(generateOpenAIPortrait).toHaveBeenLastCalledWith(
    expect.objectContaining({
      prompt: draft.openaiLayouts.second.prompt + '\n灰发剑士',
      transparent: true,
    }),
  );
  await slot.setValue('first');
  expect(layout().element.value).toBe('平视对话');
  await slot.setValue('custom');
  expect(view.find('.layout-prompt').exists()).toBe(false);
  await view.get('textarea').setValue('自定义原文');
  await click('生成立绘');
  expect(generateOpenAIPortrait).toHaveBeenLastCalledWith(
    expect.objectContaining({ prompt: '自定义原文', transparent: false }),
  );
  await provider.setValue('novelai');
  await slot.setValue('first');
  expect(view.get('textarea').element.value).toBe('');
  expect(view.find('.layout-prompt').exists()).toBe(false);
});

it('采用前可预览和修图，独立连接不沿用出图密钥，存储失败可直接重试', async () => {
  const draft = store.portrait;
  draft.provider = 'openai';
  draft.openai.apiKey = 'gen';
  draft.editor.apiKey = 'edit';
  draft.separateEditor = true;
  const { view, click } = setup();
  const image = new Blob(['image'], { type: 'image/png' });
  const edited = new Blob(['edited'], { type: 'image/png' });
  vi.mocked(generateOpenAIPortrait).mockResolvedValueOnce(image).mockResolvedValueOnce(edited);
  await view.get('textarea').setValue('测试');
  await click('生成立绘');
  expect(save).not.toHaveBeenCalled();
  expect(view.get('img').attributes('src')).toBe('blob:candidate');
  await click('图生图修图');
  await view.get('textarea').setValue('改衣服');
  await click('开始修图');
  expect(generateOpenAIPortrait).toHaveBeenLastCalledWith(
    expect.objectContaining({ apiKey: 'edit', image, prompt: '改衣服' }),
  );
  save
    .mockResolvedValueOnce({ outcome: 'failed' })
    .mockResolvedValueOnce({ outcome: 'ok', id: 'a' });
  await click('采用这张立绘');
  expect(draft.key).toBeUndefined();
  expect(draft.candidate).toBe(edited);
  await click('采用这张立绘');
  expect(draft.key).toMatch(/^主角-/);
  expect(save).toHaveBeenLastCalledWith(expect.any(File), draft.key, '立绘');
  expect(store.autoSaveDraft).toHaveBeenCalledOnce();
  expect(generateOpenAIPortrait).toHaveBeenCalledTimes(2);
});

it('主 API 只在玩家确认后替换当前模板，取消生图时忽略迟到结果', async () => {
  const draft = store.portrait;
  draft.token = 'nai';
  const { view, click } = setup();
  vi.mocked(assistPortrait).mockResolvedValue('blue hair');
  await view.get('textarea').setValue('原文');
  await click('主 API 辅助');
  expect(assistPortrait).toHaveBeenCalledWith(
    { model: 'main' },
    expect.stringContaining('蓝发'),
    '原文',
    'novelai',
    expect.any(AbortSignal),
  );
  expect(draft.prompts.first.prompt).toBe('原文');
  expect(generateNaiPortrait).not.toHaveBeenCalled();
  await click('使用建议');
  expect(draft.prompts.first.prompt).toBe('blue hair');
  let finish!: (blob: Blob) => void;
  vi.mocked(generateNaiPortrait).mockReturnValue(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  await click('生成立绘');
  await click('取消');
  finish(new Blob());
  await flushPromises();
  expect(draft.candidate).toBeUndefined();
  expect(draft.busy).toBe('');
});
