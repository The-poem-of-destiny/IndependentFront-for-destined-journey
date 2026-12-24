// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_IMAGE_PROMPT_SYSTEM } from '@engine/image/image-defaults';
import type { ImagePromptRequest } from '@engine/types/types-image';
import * as transportModule from '@engine/turn/transport';
import { patchAgentSettings } from '@ui/stores/agent-settings';
import {
  getContentRegistry,
  setContentRegistry,
  type ContentRegistry,
} from '@ui/stores/content-store';
import { useSceneImageStore } from '@ui/stores/scene-image-store';
import { useSettingsStore } from '@ui/stores/settings-store';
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

const scene: ImagePromptRequest = {
  intent: '苏婉坐在壁炉旁',
  narrative: '壁炉噼啪作响。',
  characters: ['苏婉'],
  rating: 'general',
};

async function setupPrompt() {
  const page = await floorPage();
  const send = vi.fn<transportModule.TurnTransport>().mockResolvedValue({
    raw: '<image_prompt>fireplace, girl</image_prompt>',
    metrics: {},
  });
  const create = vi.spyOn(transportModule, 'createTurnTransport').mockReturnValue(send);
  const spy = vi.spyOn(useSceneImageStore(), 'setSeams');
  await page.open();
  await vi.waitFor(() => expect(spy).toHaveBeenCalledOnce());
  const run = spy.mock.calls[0][0].runPromptAgent!;
  return { ...page, send, create, run: () => run(scene, new AbortController().signal) };
}

describe('游戏页配图使用提示词生成连接和内容包方言', () => {
  const original = getContentRegistry();
  afterEach(() => setContentRegistry(original));

  it.each([
    ['内容包指定', PACK_PROMPT],
    ['缺席时回退', DEFAULT_IMAGE_PROMPT_SYSTEM],
  ])('%s的系统提示直达实际配图请求，不混入游戏正文', async (_, prompt) => {
    setContentRegistry(
      prompt === PACK_PROMPT
        ? packRegistry()
        : { ...getContentRegistry(), imageDialects: undefined },
    );
    const { send, create, run } = await setupPrompt();
    await run();
    expect(send).toHaveBeenCalledOnce();
    expect(create.mock.calls[0][0].id).toBe('first');
    const [{ messages }] = send.mock.calls[0];
    expect(messages).toHaveLength(2);
    expect(messages[0].role).toBe('system');
    expect(messages[0].content.startsWith(prompt)).toBe(true);
    expect(messages[1].content).toContain('壁炉');
    expect(messages[1].content).not.toContain('抵达驿站');
  });

  it('读取最新的提示词连接，采样按面板覆写、连接默认、项目默认逐项取值', async () => {
    const { settings, rules, transport, create, send, run } = await setupPrompt();
    rules.prompt!.backgroundSampling = { temperature: 0.86, maxTokens: 2048, topK: 81 };
    settings.apiPool.push({
      ...settings.apiPool[0],
      id: 'image',
      model: 'image-model',
      baseUrl: 'https://image.invalid',
      defaultParameters: { temperature: 0.55, topP: 0.7, presencePenalty: 0.4 },
    });
    useSettingsStore().projectAgentDefaults.agents.image_prompt = {
      model: '',
      systemPrompt: '',
      presetId: '',
      preset: null,
      temperature: 0.9,
      topP: 0.9,
      freqPen: 0.1,
      presPen: 0.2,
      maxTokens: 512,
    };
    patchAgentSettings(settings, 'image_prompt', { model: 'image', temperature: 0.15, freqPen: 0 });
    expect(await run()).toMatchObject({ scenePrompt: 'fireplace, girl' });
    expect(transport).not.toHaveBeenCalled();
    expect(create).toHaveBeenCalledOnce();
    expect(create.mock.calls[0][0]).toMatchObject({
      id: 'image',
      baseUrl: 'https://image.invalid',
    });
    expect(send).toHaveBeenCalledOnce();
    const [request] = send.mock.calls[0];
    expect(request.model).toBe('image-model');
    expect(request.sampling).toEqual({
      endpointId: 'image',
      temperature: 0.15,
      maxTokens: 512,
      topP: 0.7,
      frequencyPenalty: 0,
      presencePenalty: 0.4,
    });
  });

  it('显式提示词连接失效时提示玩家检查连接，不向剧情模型或其他连接发送', async () => {
    const { settings, transport, create, send, run } = await setupPrompt();
    patchAgentSettings(settings, 'image_prompt', { model: 'removed' });
    expect(await run()).toMatchObject({
      ok: false,
      kind: 'prompt-agent',
      message: expect.stringContaining('检查模型连接'),
    });
    expect(transport).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });
});
