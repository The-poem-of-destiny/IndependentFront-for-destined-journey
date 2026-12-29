import { expect, it, vi } from 'vitest';
import { useGameActivity } from '@ui/stores/game-activity';

it('未指定回合时用最近的玩家输入创建独立任务，步骤完成后自动收尾', () => {
  const latest = vi.fn(() => '消息');
  const activity = useGameActivity(latest);
  const first = activity.updateAgentStatus('prose_rewrite');
  expect(activity.updateAgentStatus('prose_rewrite')).toBe(first);
  expect(latest).toHaveBeenCalledOnce();
  expect(activity.currentAgentActivityRun.value).toMatchObject({
    sourceMessageId: '消息',
    standalone: true,
    status: 'running',
  });
  activity.clearAgentStatus('prose_rewrite');
  expect(activity.currentAgentActivityRun.value).toBeNull();
  expect(activity.agentActivityRuns.value[0].status).toBe('completed');
});

it('停止中只接收已启动步骤的工具结果，显式来源不访问消息列表', () => {
  const latest = vi.fn();
  const activity = useGameActivity(latest);
  const id = activity.startAgentActivityRun('输入');
  activity.updateAgentStatus('story', id);
  activity.markAgentActivityStopping(id);
  activity.recordAgentToolActivity('story', 'roll', {}, {}, id);
  activity.recordAgentToolActivity('next', 'roll', {}, {}, id);
  expect(activity.updateAgentStatus('story', id)).toBeUndefined();
  const { steps } = activity.currentAgentActivityRun.value!;
  expect(steps).toHaveLength(1);
  expect(steps[0].tools).toHaveLength(1);
  expect(latest).not.toHaveBeenCalled();
});
