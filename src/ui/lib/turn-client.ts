import { createTurnTransport } from '@engine/turn/transport';
import type { TurnClient } from '@engine/turn/session';
import { buildApiEndpoints, resolveAgentEndpoint } from './endpoint-resolver';

/** 新档只使用对话源。可持久化部分不包含端点对象、URL、密钥、请求头或自定义请求体。 */
export function createTurnClient(
  apiPool: readonly unknown[],
  boundPoolId?: string,
  legacySource = false,
): TurnClient {
  const resolved = resolveAgentEndpoint({ boundPoolId, apiPool: buildApiEndpoints(apiPool) });
  if (resolved.status === 'missing-pool') throw new Error('请先在设置中添加对话 API');
  if (resolved.status === 'stale-binding') throw new Error('原对话 API 已失效，请重新选择连接');
  const { endpoint } = resolved;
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
  return {
    model,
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
