// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { nextTick, ref } from 'vue';
import { mount, enableAutoUnmount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import type { MemoryRecord } from '@engine/types/types';
import MemorySection from '@ui/components/settings/MemorySection.vue';
import { cardSettingsKey } from '@ui/components/settings/card-settings';
import { useSettingsStore } from '@ui/stores/settings-store';
import { recallFloorMemories, recallSettings } from '@ui/lib/floor-recall';
import {
  normalizeMemorySettings,
  snapshotLimit,
  snapshotRetentionLimit,
} from '@ui/lib/memory-limits';

vi.mock('@ui/components/settings/ApiSection.vue', () => ({ default: {} }));
vi.mock('@ui/stores/api-source-store', () => ({
  useApiSourceStore: () => ({ initialize: vi.fn(), embeddingSources: [], rerankerSources: [] }),
}));

const key = 'fated-poem-settings';
enableAutoUnmount(afterEach);
beforeEach(() => {
  setActivePinia(createPinia());
});
afterEach(() => {
  useSettingsStore().$dispose();
  localStorage.clear();
});

it('旧设置、自动保存和运行时使用同一上限，持久化不覆盖本次显式缩小的窗口', async () => {
  localStorage.setItem(
    key,
    JSON.stringify({ memoryRecallCount: -1, memoryCandidateCount: '1.5', memorySnapshotLimit: -2 }),
  );
  const { settings } = useSettingsStore();
  expect(settings).toMatchObject({
    memoryRecallCount: 5,
    memoryCandidateCount: 5,
    memorySnapshotLimit: 10,
  });
  settings.memoryRecallCount = 999;
  settings.memoryCandidateCount = Number.MAX_VALUE;
  settings.memorySnapshotLimit = 1;
  await nextTick();
  expect(JSON.parse(localStorage.getItem(key)!)).toMatchObject({
    memoryRecallCount: 50,
    memoryCandidateCount: 100,
    memorySnapshotLimit: 10,
  });
  expect(recallSettings()).toMatchObject({ count: 50, candidates: 100 });
  expect(snapshotLimit(settings.memorySnapshotLimit)).toBe(1);
  expect(snapshotLimit(-1)).toBe(10);
  expect(snapshotLimit(100)).toBe(50);
  expect(
    normalizeMemorySettings({
      memoryRecallCount: '',
      memoryCandidateCount: Infinity,
      memorySnapshotLimit: null,
    }),
  ).toEqual({ memoryRecallCount: 20, memoryCandidateCount: 60, memorySnapshotLimit: 30 });
});

it('旧档较大的快照保留数只在主动改动时下调，楼层列表独立限制展示数', async () => {
  localStorage.setItem(key, JSON.stringify({ memorySnapshotLimit: 200 }));
  const { settings } = useSettingsStore();
  const page = mount(MemorySection);
  await page.get('input[min="5"]').setValue('18');
  expect(settings.memorySnapshotLimit).toBe(200);
  expect(JSON.parse(localStorage.getItem(key)!)).toMatchObject({ memorySnapshotLimit: 200 });
  expect(snapshotRetentionLimit(settings.memorySnapshotLimit)).toBe(200);
  expect(snapshotLimit(settings.memorySnapshotLimit)).toBe(50);
  await page.get('input[min="10"]').setValue('100');
  expect(settings.memorySnapshotLimit).toBe(50);
  settings.memorySnapshotLimit = 1;
  await page.get('input[min="5"]').setValue('19');
  expect(snapshotLimit(settings.memorySnapshotLimit)).toBe(1);
  expect(snapshotRetentionLimit(settings.memorySnapshotLimit)).toBe(10);
});

it('楼层设置显示 50 时保留旧档的 200，主动调整前说明两类存档共用上限', async () => {
  const { settings } = useSettingsStore();
  settings.memorySnapshotLimit = 200;
  const page = mount(MemorySection, { global: { provide: { [cardSettingsKey]: ref(true) } } });
  const input = page.get<HTMLInputElement>('input[min="10"]');
  expect(input.element.value).toBe('50');
  expect(page.text()).toContain('旧版存档共用此上限');
  expect(page.text()).toContain('按原上限 200 保留快照');
  expect(settings.memorySnapshotLimit).toBe(200);
  await input.setValue('40');
  expect(settings.memorySnapshotLimit).toBe(40);
});

it('按 change 提交，不吞首位数字，回写相同值也修正控件，并同步候选数下限', async () => {
  const { settings } = useSettingsStore();
  settings.memoryRecallMode = 'embedding';
  const page = mount(MemorySection);
  const recall = page.get<HTMLInputElement>('input[min="5"]');
  const pool = page.get<HTMLInputElement>('input[max="100"]');
  const snapshots = page.get<HTMLInputElement>('input[min="10"]');
  recall.element.value = '1';
  await recall.trigger('input');
  expect(recall.element.value).toBe('1');
  expect(settings.memoryRecallCount).toBe(20);
  await recall.setValue('15.7');
  expect(settings.memoryRecallCount).toBe(15);
  await pool.setValue('-1');
  expect(settings.memoryCandidateCount).toBe(15);
  await recall.setValue('999');
  expect(settings.memoryCandidateCount).toBe(50);
  await recall.setValue('51');
  expect(recall.element.value).toBe('50');
  await snapshots.setValue('-1');
  expect(settings.memorySnapshotLimit).toBe(10);
  await snapshots.setValue('');
  expect(settings.memorySnapshotLimit).toBe(30);
});

it('65 条记忆中负上限不再返回 64 条，内部仍可只取 1 条', async () => {
  const records = Array.from({ length: 65 }, (_, i): MemoryRecord => ({
    id: String(i),
    saveId: 's',
    content: '记录',
    hiddenLine: '',
    keywords: [],
    timeRange: { start: '', end: '' },
    createdAt: i,
    realTimestamp: i,
    importance: 1,
    relatedCharacterIds: [],
  }));
  const signal = new AbortController().signal;
  const { settings } = useSettingsStore();
  settings.memoryRecallCount = -1;
  expect(await recallFloorMemories(records, '记录', recallSettings(), signal)).toHaveLength(5);
  const select = (count: number) =>
    recallFloorMemories(records, '记录', { count, candidates: 1000 }, signal);
  expect(await select(-1)).toHaveLength(5);
  expect(await select(999)).toHaveLength(50);
  expect(await select(1)).toEqual([records[64]]);
});
