import { expect, it } from 'vitest';
import {
  defaultHistoryLayers,
  defaultHistorySlice,
} from '../../../src/core/prompts/history-defaults';

it.each([
  ['direct_main', 6, 800],
  ['story', 6, 1500],
  ['memory_summary', 4, 1500],
  ['plot_post_check', 4, 1000],
  ['plot_outline', 3, 1000],
  ['memory_recall', 3, 1000],
  ['request_dispatcher', 1, 800],
  ['vars_update', 1, 800],
  ['entity_gen', 1, 800],
  ['craft_gen', 1, 800],
  ['unknown', 2, 800],
] as const)('%s 的默认轮数和兼容截断值', (id, layers, slice) => {
  expect(defaultHistoryLayers(id)).toBe(layers);
  expect(defaultHistorySlice(id)).toBe(slice);
});
