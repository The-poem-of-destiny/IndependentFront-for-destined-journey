import { describe, it, expect, vi, afterEach } from 'vitest';
import { newPortraitDraft } from '@ui/lib/portrait-draft';
import { assistPortrait, decodePortrait, generateNaiPortrait } from '@ui/lib/portrait-generation';
import { generateNaiImage } from '@ui/lib/image-client';
import { useSettingsStore } from '@ui/stores/settings-store';
import { createPinia, setActivePinia } from 'pinia';

vi.mock('@ui/lib/image-client', () => ({ generateNaiImage: vi.fn() }));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('开档主角立绘', () => {
  it('NovelAI 初始标签为空，各档和自定义提示词独立，OpenAI 预设不带示例角色', () => {
    const draft = newPortraitDraft();
    expect(Object.values(draft.prompts).map((p) => p.prompt)).toEqual(['', '', '']);
    draft.prompts.first.prompt = '自填';
    expect(draft.prompts.custom.prompt).toBe('');
    expect(newPortraitDraft().prompts.first.prompt).toBe('');
    expect(draft.openaiLayouts.first.prompt).toContain('单人对话立绘');
    expect(draft.openaiLayouts.second.prompt).toContain('全身立绘');
    expect(JSON.stringify(draft.openaiLayouts)).not.toContain('测绘师');
    draft.openaiLayouts.first.prompt = '本次构图';
    expect(newPortraitDraft().openaiLayouts.first.prompt).not.toBe('本次构图');
  });

  it('NovelAI 复用现有的单张出图协议，竖构图与负面词独立于场景插画', async () => {
    setActivePinia(createPinia());
    const settings = useSettingsStore().settings;
    const signal = new AbortController().signal;
    vi.mocked(generateNaiImage).mockResolvedValue({
      ok: true,
      images: [new Uint8Array([8, 9])],
      contentType: 'application/zip',
    });
    const result = await generateNaiPortrait(
      settings,
      { name: '插画', apiKey: 'token' },
      '主角',
      '文字',
      signal,
    );
    expect(generateNaiImage).toHaveBeenCalledWith(
      expect.objectContaining({
        token: 'token',
        signal,
        body: expect.objectContaining({
          input: '主角',
          parameters: expect.objectContaining({
            width: 832,
            height: 1216,
            negative_prompt: '文字',
            n_samples: 1,
          }),
        }),
      }),
    );
    expect(result.type).toBe('image/png');
    expect(result.size).toBe(2);
    await expect(
      generateNaiPortrait(settings, { name: '', apiKey: '' }, '主角', '', signal),
    ).rejects.toThrow('NovelAI');
    expect(generateNaiImage).toHaveBeenCalledOnce();
  });

  it('主连接只拟词，不发送图片或触发出图', async () => {
    const transport = vi.fn().mockResolvedValue({ raw: ' blue hair ' });
    const result = await assistPortrait(
      { model: 'main', provider: 'openai-chat', sampling: {}, transport },
      '人类',
      '蓝发',
      'novelai',
      new AbortController().signal,
    );
    expect(result).toBe('blue hair');
    expect(transport.mock.calls[0][0]).toMatchObject({
      model: 'main',
      stream: false,
      messages: [
        { role: 'system', content: expect.stringContaining('NovelAI') },
        { role: 'user', content: '人类\n蓝发' },
      ],
    });
    expect(generateNaiImage).not.toHaveBeenCalled();
  });

  it('参考图与返回图校验真实格式及可解码性', async () => {
    const close = vi.fn();
    const decode = vi.fn().mockRejectedValueOnce(new Error()).mockResolvedValue({ close });
    vi.stubGlobal('createImageBitmap', decode);
    await expect(decodePortrait(new Blob(['<svg/>'], { type: 'image/png' }))).rejects.toThrow(
      'PNG',
    );
    const jpeg = new Blob([new Uint8Array([255, 216, 255])]);
    await expect(decodePortrait(jpeg)).rejects.toThrow('解码');
    expect((await decodePortrait(jpeg)).type).toBe('image/jpeg');
    expect(close).toHaveBeenCalledOnce();
  });
});
