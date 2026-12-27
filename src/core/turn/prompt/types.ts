import type { TurnMessage } from '../transport';

export interface LoreEntry {
  id: number;
  /** 正式包以条目 UID 为准确身份。数字仅用于激活记录和黏性索引。 */
  uid?: string;
  /** 本机原卡的初始 DLC 可能已在当前目录改名或删除。 */
  pinnedDlc?: boolean;
  nsfw?: boolean;
  dependsOn?: string[];
  activation?: import('../../types/types').LoreActivation;
  order: number;
  constant: boolean;
  keys: string[];
  secondary: string[];
  all: boolean;
  position: 0 | 1 | 4;
  depth: number;
  sticky: number;
  exclude: boolean;
  prevent: boolean;
  content: string;
}

export type MessagePiece = TurnMessage & { ids: string[] };

export interface PromptPlugin {
  definition: import('../../types/types-content').TurnPresetPlugin;
  options: Record<string, unknown>;
  macros?: Record<string, string>;
  variables?: Record<string, string>;
  requireBody?: boolean;
  background?: boolean;
}

export interface CardPrompt {
  stream?: boolean;
  cachePolicy?: import('../../types/types-api').DirectCachePolicy;
  user: string;
  character: string;
  /** 卡片提供的可选资料，仅用于需要人物背景的离线编排。 */
  profile?: { persona?: string; description?: string; personality?: string; scenario?: string };
  preset: string;
  context: number;
  sampling: Record<string, number | string>;
  /** 后台任务沿用预设基础参数，不继承仅针对当轮回复的推理偏好。 */
  backgroundSampling?: Record<string, number | string>;
  blocks: Array<TurnMessage & { id: string; marker: boolean; depth: number | null }>;
  lore: LoreEntry[];
  regex: string[];
  projection: number;
  /** 从内容包或用户配置导入的预设不作为可执行模板。 */
  dataOnly?: boolean;
  stop?: string[];
  discussion?: boolean;
  plugin?: PromptPlugin;
}

export interface PromptHistory {
  id?: string;
  kind: 'opening' | 'story' | 'local';
  data: { input: string; raw: string; creation?: import('../creation').CreatedRole };
}

export type TemplateState = {
  macros: Record<string, string>;
  locals: Record<string, unknown>;
  sticky: Record<string, number>;
};

export type Activation = {
  id: number;
  reason: 'constant' | 'keyword' | 'sticky' | 'recursive';
  key?: string;
};

export interface PromptTrace {
  cachedHistory?: number;
  preset: string;
  active: Activation[];
  sources: Array<{ ids: string[]; estimatedTokens: number }>;
  estimatedTokens: number;
  omittedMessages: number;
  /** 与 sources、filters 使用相同的历史消息序号，只记录预算裁剪。 */
  omittedHistory?: string[];
  filters?: { summaries: string[]; filteredInputs: string[] };
  budget?: { context: number; output: number; omittedTokens: number };
  sticky?: Record<string, number>;
  seed: number;
  reads: string[];
  writes: string[];
  random: number[];
}
