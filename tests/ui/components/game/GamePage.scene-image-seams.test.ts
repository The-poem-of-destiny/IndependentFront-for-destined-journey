// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_IMAGE_PROMPT_SYSTEM } from '@engine/image/image-defaults';
import type { ImagePromptRequest } from '@engine/types/types-image';
import {
  getContentRegistry,
  setContentRegistry,
  type ContentRegistry,
} from '@ui/stores/content-store';
import { useSceneImageStore } from '@ui/stores/scene-image-store';
import { floorPage } from './floor-page';

const PACK_PROMPT = '内容包写的：把场景写成一句英文散文。<image_prompt></image_prompt>';

function packRegistry(): ContentRegistry {
  return {
    ...getContentRegistry(),
    imageDialects: {
      dialects: [
        {
          id: 'danbooru-anime',
          label: '动漫标签',
          separator: ', ',
          normalize: 'danbooru',
          appearance: 'danbooru',
          world: 'tags',
          rating: 'tag',
          count: 'tag',
          supportsNegative: true,
          qualitySuffix: 'masterpiece',
          baseNegative: '',
          composition: '',
          systemPrompt: PACK_PROMPT,
        },
      ],
    },
  };
}

describe('游戏页配图使用楼层对话连接和内容包方言', () => {
  const original = getContentRegistry();
  afterEach(() => setContentRegistry(original));

  it.each([
    ['内容包指定', PACK_PROMPT],
    ['缺席时回退', DEFAULT_IMAGE_PROMPT_SYSTEM],
  ])('%s的系统提示直达实际配图请求，不混入游戏正文', async (_, prompt) => {
    const { open, transport } = await floorPage();
    setContentRegistry(
      prompt === PACK_PROMPT
        ? packRegistry()
        : { ...getContentRegistry(), imageDialects: undefined },
    );
    const images = useSceneImageStore();
    const spy = vi.spyOn(images, 'setSeams');
    await open();
    await vi.waitFor(() => expect(spy).toHaveBeenCalledOnce());
    const seams = spy.mock.calls[0][0];
    expect(seams.runPromptAgent).toBeTypeOf('function');
    await seams.runPromptAgent?.(
      {
        intent: '苏婉坐在壁炉旁',
        narrative: '壁炉噼啪作响。',
        characters: ['苏婉'],
        rating: 'general',
      } as ImagePromptRequest,
      new AbortController().signal,
    );
    expect(transport).toHaveBeenCalledOnce();
    const [{ messages }] = transport.mock.calls[0];
    expect(messages).toHaveLength(2);
    expect(messages[0].role).toBe('system');
    expect(messages[0].content.startsWith(prompt)).toBe(true);
    expect(messages[1].content).toContain('壁炉');
    expect(messages[1].content).not.toContain('抵达驿站');
  });
});
