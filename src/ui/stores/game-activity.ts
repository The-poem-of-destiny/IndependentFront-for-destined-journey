import { computed, ref } from 'vue';
import type { AgentActivityRun, AgentActivityStep } from '@engine/types/types';
import { findLast } from '@engine/utils/find-last';
import { agentActivityLabel, presentToolActivity } from '../lib/agent-activity';
import { buildTurnFailure, sanitizeFailureDetail } from '../lib/turn-failure';

/** 玩家可见的 Agent 活动只属于本次会话，调试日志与存档写入由 game-store 管理。 */
export function useGameActivity(latestUserId: () => string | undefined) {
  const agentActivityRuns = ref<AgentActivityRun[]>([]);
  let activitySequence = 0;
  const currentAgentActivityRun = computed(
    () =>
      findLast(
        agentActivityRuns.value,
        (run) => run.status === 'running' || run.status === 'stopping',
      ) ?? null,
  );

  function activityRun(runId?: string): AgentActivityRun | undefined {
    return runId
      ? findLast(agentActivityRuns.value, (run) => run.id === runId)
      : (currentAgentActivityRun.value ?? undefined);
  }

  function startAgentActivityRun(sourceMessageId?: string, standalone = false): string {
    const id = `activity-${Date.now()}-${++activitySequence}`;
    agentActivityRuns.value.push({
      id,
      sourceMessageId: sourceMessageId ?? latestUserId() ?? null,
      status: 'running',
      startedAt: Date.now(),
      standalone,
      steps: [],
    });
    return id;
  }

  function runningStep(run: AgentActivityRun, agentId: string) {
    return findLast(run.steps, (step) => step.agentId === agentId && step.status === 'running');
  }

  function ensureStep(
    agentId: string,
    runId: string | undefined,
    source: 'status' | 'tool',
  ): AgentActivityStep | undefined {
    let run = activityRun(runId);
    // 只有未指定回合的独立任务可以自建活动。切档前的回调或已经结束的回合不能再追加。
    if (!run && !runId) {
      startAgentActivityRun(undefined, true);
      run = currentAgentActivityRun.value ?? undefined;
    }
    // 停止过程中仍可收尾已在途的工具，不能新开步骤。
    if (run?.status === 'stopping' && source === 'tool') return runningStep(run, agentId);
    if (run?.status !== 'running') return;
    const existing = runningStep(run, agentId);
    if (existing) return existing;

    let occurrence = 1;
    for (const step of run.steps) if (step.agentId === agentId) occurrence++;
    run.steps.push({
      id: `${run.id}:${agentId}:${occurrence}`,
      agentId,
      label: agentActivityLabel(agentId),
      status: 'running',
      startedAt: Date.now(),
      tools: [],
    });
    return run.steps[run.steps.length - 1];
  }

  function updateAgentStatus(agentId: string, runId?: string): string | undefined {
    return ensureStep(agentId, runId, 'status')?.id;
  }

  function clearAgentStatus(agentId: string, error?: string, runId?: string) {
    const run = activityRun(runId);
    if (!run) return;
    const step = runningStep(run, agentId);
    if (!step) return;
    step.status = error ? 'failed' : 'completed';
    step.completedAt = Date.now();
    // GAME-05：失败原因跟着步骤留下（脱敏截断），回合收尾时据此归类给玩家看
    const detail = error ? sanitizeFailureDetail(error) : undefined;
    if (detail) step.error = detail;

    if (run.standalone && !run.steps.some((entry) => entry.status === 'running')) {
      finishAgentActivityRun(run.id, error ? 'failed' : 'completed');
    }
  }

  function recordAgentToolActivity(
    agentId: string,
    toolName: string,
    args: unknown,
    result: unknown,
    runId?: string,
  ) {
    const step = ensureStep(agentId, runId, 'tool');
    if (!step) return;
    const sequence = step.tools.length + 1;
    step.tools.push(
      presentToolActivity(toolName, args, result, `${step.id}:tool:${sequence}`, Date.now()),
    );
  }

  function markAgentActivityStopping(runId: string) {
    const run = activityRun(runId);
    if (run?.status === 'running') run.status = 'stopping';
  }

  /**
   * @param error 回合级抛出的错误（GAME-05）。失败时据此或据第一个带原因的失败步骤
   *              归类出 `run.failure`；两者都没有时归为「未知」。
   */
  function finishAgentActivityRun(
    runId: string,
    status: 'completed' | 'failed' | 'cancelled',
    message?: string,
    error?: unknown,
  ) {
    const run = activityRun(runId);
    if (!run || ['completed', 'failed', 'cancelled'].includes(run.status)) return;
    const completedAt = Date.now();
    if (status === 'failed') {
      const failedStep = run.steps.find((step) => step.status === 'failed' && step.error);
      // 回合级抛错时，出错的多半是此刻还在跑的那一步
      const runningStep = findLast(run.steps, (step) => step.status === 'running');
      run.failure =
        error !== undefined
          ? buildTurnFailure(error, (failedStep ?? runningStep)?.label)
          : failedStep
            ? buildTurnFailure(failedStep.error, failedStep.label)
            : { category: 'unknown' };
    }
    run.status = status;
    run.completedAt = completedAt;
    run.message = message;
    for (const step of run.steps) {
      if (step.status !== 'running') continue;
      step.status = status;
      step.completedAt = completedAt;
    }
  }

  function clearAllAgentStatus() {
    agentActivityRuns.value = [];
  }

  return {
    agentActivityRuns,
    currentAgentActivityRun,
    startAgentActivityRun,
    finishAgentActivityRun,
    markAgentActivityStopping,
    recordAgentToolActivity,
    updateAgentStatus,
    clearAgentStatus,
    clearAllAgentStatus,
  };
}
