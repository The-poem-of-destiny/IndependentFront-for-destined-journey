// @vitest-environment jsdom
import { mount } from '@vue/test-utils';
import { defineComponent, nextTick, ref, shallowRef } from 'vue';
import { describe, expect, it, onTestFinished } from 'vitest';
import type { ChatMessage } from '@engine/types/types';
import { useFreshMessages } from '../../../src/ui/composables/useFreshMessages';
import {
  useStagedPlayback,
  type StagedPlayback,
} from '../../../src/ui/composables/useStagedPlayback';

function story(id: string, content: string): ChatMessage {
  return {
    id,
    role: 'assistant',
    storyTurnStatus: 'accepted',
    timestamp: 0,
    content,
    stage: { breaks: [3], enters: [] },
  };
}

function setup() {
  const history = shallowRef<ChatMessage[]>([]);
  const enabled = ref(false);
  const busy = ref(false);
  const preview = ref('');
  let playback!: StagedPlayback;
  const wrapper = mount(
    defineComponent({
      setup() {
        const options = {
          messages: () => history.value,
          isGenerating: () => busy.value,
          streamingText: () => preview.value,
        };
        playback = useStagedPlayback({
          ...options,
          fresh: useFreshMessages({ ...options, floorSaveId: () => '同一存档' }),
          enabled: () => enabled.value,
          streamingStage: () => (preview.value ? { breaks: [3], enters: [], closed: false } : null),
          floorRules: () => undefined,
          messageDepth: () => 0,
        });
        return () => null;
      },
    }),
  );
  onTestFinished(() => wrapper.unmount());

  async function generate(msg: ChatMessage, interactive: boolean, stream = false) {
    enabled.value = interactive;
    busy.value = true;
    await nextTick();
    if (stream) {
      preview.value = msg.content;
      await nextTick();
      preview.value = '';
    }
    // 楼层会话先换历史数组，下一拍才结束生成。
    history.value = [...history.value, msg];
    await nextTick();
    busy.value = false;
    await nextTick();
  }
  return { playback, history, generate };
}

describe('同档切换互动式推进', () => {
  it('开启后只演新楼，读完不再跳回关闭时已全文显示的旧楼', async () => {
    const { playback, generate } = setup();
    const previous = story('旧楼', '甲\n\n乙');
    const current = story('新楼', '丙\n\n丁');
    await generate(previous, false);
    await generate(current, true);
    expect(playback.active.value?.target).toEqual({ kind: 'message', id: current.id });
    expect(playback.holdOptions.value).toBe(true);
    expect(playback.advance()).toBe(true);
    expect(playback.holdOptions.value).toBe(false);
    expect(playback.active.value).toBeNull();
    expect(playback.recordFor(previous)).toBeNull();
  });

  it('旧楼不冒领新楼的流式草稿，同楼刷新保留进度，回退清掉记录', async () => {
    const { playback, history, generate } = setup();
    const previous = story('旧楼', '甲\n\n乙');
    const current = story('新楼', '丙\n\n丁');
    await generate(previous, false, true);
    await generate(current, true, true);
    expect(playback.recordFor(current)?.settledEnd).toBe(3);
    playback.skipAll();
    history.value = [...history.value];
    await nextTick();
    expect(playback.viewFor(current)?.finished).toBe(true);
    expect(playback.active.value).toBeNull();
    history.value = [previous];
    await nextTick();
    expect(playback.recordFor(current)).toBeNull();
  });
});
