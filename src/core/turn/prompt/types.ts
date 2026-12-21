import type { TurnMessage } from '../transport';

export interface LoreEntry {
  id: number;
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

export interface PrimeOptions {
  slots: Record<string, string>;
  /** 来自原始预设的最终模板条目，不能由历史或其它提示中的同名标签替代。 */
  outputTemplateId?: string;
  /** 仅对提供外貌档位、而原卡未读取该宏的组合启用。 */
  appearance?: { explicit: boolean };
  summary: boolean;
  skipRecentSummary?: boolean;
  retell: boolean;
  discussion: boolean;
  stop?: string[];
  bodyPool?: import('../body-pool').BodyPool;
  omitWords?: string[];
}

export interface CardPrompt {
  stream?: boolean;
  cachePolicy?: import('../../types/types-api').DirectCachePolicy;
  user: string;
  character: string;
  preset: string;
  context: number;
  sampling: Record<string, number>;
  blocks: Array<TurnMessage & { id: string; marker: boolean; depth: number | null }>;
  lore: LoreEntry[];
  regex: string[];
  projection: number;
  /** 从内容包或用户配置导入的预设不作为可执行模板。 */
  dataOnly?: boolean;
  /** 个人预设未声明 Prime 外貌档位时，也遵守玩家的内容偏好。 */
  plainAppearance?: boolean;
  prime?: PrimeOptions;
}

export interface PromptHistory {
  id?: string;
  kind: 'opening' | 'story' | 'local';
  data: { input: string; raw: string };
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
  /** 与 sources、prime 使用相同的历史消息序号，只记录预算裁剪。 */
  omittedHistory?: string[];
  prime?: { summaries: string[]; filteredInputs: string[] };
  budget?: { context: number; output: number; omittedTokens: number };
  sticky?: Record<string, number>;
  seed: number;
  reads: string[];
  writes: string[];
  random: number[];
}
