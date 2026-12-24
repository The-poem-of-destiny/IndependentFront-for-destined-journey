import type { AgentActivityRun } from '@engine/types/types';

type ArchiveRefinementPhase = 'idle' | 'running' | 'paused' | 'failed';

/** Story v2 后台归档细化状态（独立于前台 isGenerating，不阻塞玩家输入）。 */
export interface StoryArchiveRefinementState {
  saveId: string | null;
  status: ArchiveRefinementPhase;
  /** 本批已完成条数 */
  completed: number;
  /** 本批总条数 Y */
  total: number;
  /** 当前处理序号 X（1-based） */
  current: number;
  /** 当前正在完善的事件名 */
  activeEventName?: string;
  /** 仍待重试的失败任务数 */
  failedCount: number;
  /** 最近一次详情细化失败原因（脱敏） */
  lastError?: string;
  /** 最近一次向量化失败原因（详情已保存且旧向量已清除） */
  embeddingError?: string;
}

export function createIdleArchiveRefinementState(
  saveId: string | null = null,
): StoryArchiveRefinementState {
  return {
    saveId,
    status: 'idle',
    completed: 0,
    total: 0,
    current: 0,
    failedCount: 0,
  };
}

/** 当前前台活动账本是否正处于 `commitStoryTurnMemory` 阶段。 */
export function isForegroundSavingMemory(run: AgentActivityRun | null | undefined): boolean {
  if (!run || (run.status !== 'running' && run.status !== 'stopping')) return false;
  return run.steps.some((step) => step.agentId === 'memory_save' && step.status === 'running');
}

export interface ArchiveRefinementPresentation {
  visible: boolean;
  tone: 'progress' | 'warning';
  text: string;
  detail?: string;
  canRetry: boolean;
  canDismiss: boolean;
}

/** 把后台归档细化状态投影为玩家可见文案（独立于前台输入锁）。 */
export function presentArchiveRefinementState(
  state: StoryArchiveRefinementState | null | undefined,
): ArchiveRefinementPresentation {
  if (!state) {
    return { visible: false, tone: 'progress', text: '', canRetry: false, canDismiss: false };
  }
  if ((state.status === 'running' || state.status === 'paused') && state.total > 0) {
    const x = Math.min(Math.max(1, state.current || state.completed + 1), state.total);
    const suffix = state.status === 'paused' ? '（等待本回合完成）' : '';
    return {
      visible: true,
      tone: 'progress',
      text: `后台完善归档 ${x}/${state.total}${suffix}`,
      ...(state.activeEventName ? { detail: state.activeEventName } : {}),
      canRetry: false,
      canDismiss: false,
    };
  }
  if (state.status === 'failed' && state.failedCount > 0) {
    return {
      visible: true,
      tone: 'warning',
      text: `后台完善归档失败（${state.failedCount} 项待重试）`,
      ...(state.lastError ? { detail: state.lastError } : {}),
      canRetry: true,
      canDismiss: false,
    };
  }
  if (state.embeddingError) {
    return {
      visible: true,
      tone: 'warning',
      text: '归档详情已更新，但向量生成失败（已清除旧向量）',
      detail: state.embeddingError,
      canRetry: false,
      canDismiss: true,
    };
  }
  return { visible: false, tone: 'progress', text: '', canRetry: false, canDismiss: false };
}
