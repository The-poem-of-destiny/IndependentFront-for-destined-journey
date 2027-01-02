import { buildNaiRequest } from '@engine/image/providers/novelai';
import type { ImageApiConnection } from '@engine/types/types-api';
import type { TurnClient } from '@engine/turn/session';
import { TransportError, type TurnMessage } from '@engine/turn/transport';
import { estimateTokens } from '@engine/utils/token-estimate';
import type { UiSettings } from '../stores/settings-types';
import { generateNaiImage } from './image-client';
import { sniffPluginIconFormat } from './plugin-icon';

// 只把玩家看得见的角色资料和当前文本发给对话连接，不带原图、开场或世界书。
export async function assistPortrait(
  client: TurnClient,
  profile: string,
  prompt: string,
  target: 'novelai' | 'openai' | 'character' | 'edit',
  signal: AbortSignal,
) {
  const task = {
    novelai: '将角色资料与要求整理成 NovelAI 单人竖版角色立绘的英文标签，用逗号分隔。',
    openai: '根据角色资料与要求撰写单人竖版角色立绘的图像生成提示词。',
    character:
      '将角色资料和玩家要求整理为一段简洁的中文外观描述。忠实保留年龄、种族、体型、发色、眼睛、衣着和标志性物件，用神情表现性格。玩家明确要求优先。构图、背景和画风由立绘预设提供，不重复添加。不要编写故事。',
    edit: '将修改要求整理为图像编辑指令。保留未要求改变的部分，不推测原图内容。',
  }[target];
  const messages: TurnMessage[] = [
    { role: 'system', content: task + '只输出一段精简、可直接使用的提示词，不要解释。' },
    { role: 'user', content: [profile, prompt].filter(Boolean).join('\n') },
  ];
  // 网关可能把模型思考计入输出。按传输层的估算方式为输入留出空间。
  const input = messages.reduce((sum, message) => sum + estimateTokens(message.content) + 4, 0);
  const maxTokens = client.context === undefined ? 8192 : Math.min(8192, client.context - input);
  if (maxTokens <= 0) throw new Error('角色资料和描述超过主 API 上下文窗口，请精简后再试。');
  try {
    const { raw } = await client.transport(
      {
        model: client.model,
        provider: client.provider,
        sampling: { ...client.sampling, maxTokens },
        contextLimit: client.context,
        stream: false,
        messages,
      },
      signal,
      () => {},
    );
    if (!raw.trim()) throw new Error('主 API 没有返回提示词，请重试。');
    return raw.trim();
  } catch (error) {
    const reason = error instanceof TransportError ? error.metrics?.finishReason : undefined;
    if (reason === 'length' || reason === 'max_tokens' || reason === 'MAX_TOKENS') {
      throw new Error(
        `主 API 拟词达到输出上限（本次请求 ${maxTokens} tokens）。请精简角色资料或切换模型，未自动重试。`,
      );
    }
    throw error;
  }
}

export async function generateNaiPortrait(
  settings: Pick<UiSettings, 'imageNovelai' | 'imageSteps' | 'imageScale'>,
  connection: Pick<ImageApiConnection, 'apiKey' | 'name' | 'transportMode'>,
  prompt: string,
  negative: string,
  signal: AbortSignal,
) {
  if (!connection.apiKey.trim()) throw new Error('请先接入 NovelAI。');
  if (!prompt.trim()) throw new Error('请填写提示词。');
  const { model, sampler, noiseSchedule, ucPreset } = settings.imageNovelai;
  const body = buildNaiRequest(
    { base: prompt.trim(), baseNegative: negative.trim(), characters: [], warnings: [] },
    {
      model,
      sampler,
      noiseSchedule,
      ucPreset,
      width: 832,
      height: 1216,
      steps: settings.imageSteps,
      scale: settings.imageScale,
    },
  );
  const result = await generateNaiImage({
    token: connection.apiKey,
    endpointLabel: connection.name,
    transportMode: connection.transportMode,
    body,
    signal,
  });
  if (!result.ok) {
    // 旧客户端的 bad-request 摘要含上游正文，可能回显敏感输入。
    throw new Error(
      result.kind === 'bad-request' ? 'NovelAI 拒绝了请求，请检查参数和提示词。' : result.message,
    );
  }
  return new Blob([new Uint8Array(result.images[0])], { type: 'image/png' });
}

// 提交前先验证能否解码，失败时继续展示原图。
export async function decodePortrait(source: Blob) {
  if (source.size > 16 * 1024 * 1024) throw new Error('请选择不超过 16 MB 的图片。');
  const format = sniffPluginIconFormat(new Uint8Array(await source.slice(0, 12).arrayBuffer()));
  if (!format || format === 'gif') throw new Error('仅支持 PNG、JPEG 或 WebP 图片。');
  const blob = source.slice(0, source.size, 'image/' + format);
  try {
    const bitmap = await createImageBitmap(blob);
    bitmap.close();
  } catch {
    throw new Error('图片无法解码，请换一张图片。');
  }
  return blob;
}
