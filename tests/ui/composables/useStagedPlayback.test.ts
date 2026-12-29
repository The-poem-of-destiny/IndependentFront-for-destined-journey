import { effectScope, shallowRef, watchEffect } from 'vue';
import { expect, it } from 'vitest';
import type { ChatMessage } from '@engine/types/types';
import { useStagedPlayback } from '@ui/composables/useStagedPlayback';

it('发送前一次遍历放完所有在演消息，重复发送不再刷新已经放完的记录', ({ onTestFinished }) => {
  const scope = effectScope();
  onTestFinished(() => scope.stop());
  const list: ChatMessage[] = Array.from({ length: 20 }, (_, i) => ({
    id: String(i),
    role: 'assistant',
    content: '甲\n\n乙',
    timestamp: i,
    storyTurnStatus: 'accepted',
  }));
  const fresh = shallowRef(new Map<string, { streamed: boolean }>());
  let reads = 0;
  const playback = scope.run(() =>
    useStagedPlayback({
      enabled: () => true,
      messages: () => {
        reads++;
        return list;
      },
      isGenerating: () => false,
      streamingText: () => undefined,
      streamingStage: () => undefined,
      fresh: { fresh, isFresh: (id) => fresh.value.has(id), wasStreamed: () => false },
      floorRules: () => undefined,
      messageDepth: () => 0,
    }),
  )!;
  fresh.value = new Map(list.map(({ id }) => [id, { streamed: false }]));
  const snapshots: number[] = [];
  scope.run(() =>
    watchEffect(
      () => {
        snapshots.push(list.filter((msg) => playback.viewFor(msg)?.finished).length);
      },
      { flush: 'sync' },
    ),
  );
  reads = 0;
  playback.skipEverything();
  expect(reads).toBe(1);
  expect(snapshots).toEqual([0, 20]);
  expect(playback.holdOptions.value).toBe(false);
  playback.skipEverything();
  expect(snapshots).toEqual([0, 20]);
});
