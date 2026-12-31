import { createTurnTransport } from '@engine/turn/transport';
import type { TurnClient } from '@engine/turn/session';
import type { ApiEndpoint } from '@engine/types/types';
import {
  getAgentSettings,
  resolveAgentLlmParams,
  type AgentDefaultsLayer,
} from '../stores/agent-settings';
import type { UiSettings } from '../stores/settings-types';
import { buildApiEndpoints, resolveAgentEndpoint } from './endpoint-resolver';

/** 新档只使用对话源。可持久化部分不包含端点对象、URL、密钥、请求头或自定义请求体。 */
export function createTurnClient(
  apiPool: readonly unknown[],
  boundPoolId?: string,
  legacySource = false,
): TurnClient {
  return clientFromEndpoint(turnEndpoint(apiPool, boundPoolId), legacySource);
}

export function turnEndpoint(apiPool: readonly unknown[], boundPoolId?: string) {
  const resolved = resolveAgentEndpoint({ boundPoolId, apiPool: buildApiEndpoints(apiPool) });
  if (resolved.status === 'missing-pool') throw new Error('请先在设置中添加对话 API');
  if (resolved.status === 'stale-binding') throw new Error('原对话 API 已失效，请重新选择连接');
  const endpoint = resolved.endpoint;
  const model = endpoint.defaultModel.trim();
  if (!model || !endpoint.id || !endpoint.baseUrl.trim())
    throw new Error('请补全对话 API 地址和模型');
  if (
    [endpoint.id, model].some(
      (value) =>
        /:\/\/|[?#\r\n]|^Bearer /iu.test(value) || (endpoint.apiKey && value === endpoint.apiKey),
    )
  ) {
    throw new Error('连接标识和模型名不能包含地址或凭据');
  }
  return { ...endpoint, defaultModel: model };
}

function clientFromEndpoint(endpoint: ApiEndpoint, legacySource = false): TurnClient {
  return {
    model: endpoint.defaultModel,
    provider: endpoint.protocol ?? 'openai-chat',
    ...(endpoint.contextWindowTokens ? { context: endpoint.contextWindowTokens } : {}),
    sampling: {
      endpointId: endpoint.id,
      ...(endpoint.revision === undefined ? {} : { endpointRevision: endpoint.revision }),
      // 仅在按原条件重抽旧楼时核对当时的源级参数，绝不继承到新请求。
      ...(legacySource ? endpoint.defaultParameters : {}),
    },
    transport: createTurnTransport(endpoint),
  };
}

export class ImagePromptConnectionError extends Error {}

/** 与提示词设置卡共用连接、采样优先级。显式绑定失效时不得把场景发给剧情模型。 */
export function createImagePromptClient(
  settings: Pick<UiSettings, 'agents' | 'apiPool'>,
  defaults?: AgentDefaultsLayer,
): TurnClient {
  const binding = getAgentSettings(settings, 'image_prompt', defaults).model;
  let endpoint: ApiEndpoint;
  let client: TurnClient;
  try {
    endpoint = turnEndpoint(settings.apiPool, binding);
    client = clientFromEndpoint(endpoint);
  } catch {
    throw new ImagePromptConnectionError('请在图像生成的「提示词生成」中检查模型连接');
  }
  const { freqPen, presPen, ...params } = resolveAgentLlmParams(
    settings,
    'image_prompt',
    defaults,
    endpoint.defaultParameters,
  );
  client.sampling = {
    ...client.sampling,
    ...params,
    frequencyPenalty: freqPen,
    presencePenalty: presPen,
  };
  return client;
}
