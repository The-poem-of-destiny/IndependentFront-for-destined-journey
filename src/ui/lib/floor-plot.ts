import { computed } from 'vue';
import { floorPlot } from '@engine/turn/floor-context';
import { floorThreads } from '@engine/turn/floor-plot-threads';
import { turnScene } from './turn-overview';
import { useFloorUI } from './floor-ui';
import { useNsfwText } from '../composables/useNsfwText';

/** 时间线、章节与事件线共享同一楼层的资料，揭示状态不从其他存档继承。 */
export function useFloorPlot() {
  const floor = useFloorUI();
  const filter = useNsfwText();
  return computed(() => {
    if (!floor?.active) return;
    return {
      ...floorPlot(floor.meta, floor.saveId, floor.creation, floor.stat),
      flags: floorThreads(floor.meta, floor.stat),
      time: turnScene(floor.active.data, filter).time ?? undefined,
      saveId: floor.saveId,
    };
  });
}
