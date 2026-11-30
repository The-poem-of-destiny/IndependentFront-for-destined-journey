/**
 * save-profile.ts — `persistMapMarkers`（地图标记命名写入口，P1-09 受控例外）
 *
 * 用**真库**（fake-indexeddb + Dexie，tests/setup.ts 注入）而不是 Map 假库：
 * 被钉的那条 bug 就出在 Dexie 的 structured clone 上 —— 旧写法把整份 Vue 响应式
 * profile 交给 `updateProfile`，IndexedDB 抛 `DataCloneError`，调用方 catch 吞掉，
 * 标记永不落库（内存已改，所以当场看着像存上了）。假库照抄对象，这条永远测不出来。
 *
 * 三条契约：
 *   ① 含嵌套 `new Proxy` 的入参能落库（入口自己切断代理）；
 *   （tests/core 受分层闸门约束不许 import vue，这里用裸 Proxy 模拟响应式代理；
 *   真 reactive profile 的场景由 tests/ui/components/game/MapPanel.test.ts 覆盖）
 *   ② 锁内重读窄改：UI 写之前库里被引擎改过的别的字段（如 `fp`）不被抹回；
 *   ③ 与 `withSaveWriteLock` 串行（排在已在锁里的提交之后执行）。
 */
import { describe, it, expect, beforeEach } from 'vitest';
import {
  clearAllData,
  createDefaultSaveProfile,
  getSaveProfile,
  initializeDatabase,
  saveSaveProfile,
} from '../../../src/core/persistence/database';
import { persistMapMarkers } from '../../../src/core/state/save-profile';
import { withSaveWriteLock } from '../../../src/core/state/state-write-queue';
import type { MapMarker } from '../../../src/core/types/types';

const SAVE_ID = 'map-markers-save';

const MARKERS: MapMarker[] = [
  { id: 'm-1', name: '测试营地', group: '据点', position: { nx: 0.25, ny: 0.4 } },
  { id: 'm-2', name: '测试港口', group: '据点', position: { nx: 0.6, ny: 0.7 } },
];

describe('persistMapMarkers（真库）', () => {
  beforeEach(async () => {
    try {
      await clearAllData();
    } catch {
      /* 库可能还不存在 */
    }
    await initializeDatabase();
    await saveSaveProfile(createDefaultSaveProfile(SAVE_ID));
  });

  it('入参含嵌套 Proxy → 照样落库（不抛 DataCloneError）', async () => {
    // 外层数组、每条标记与其 position 都套 Proxy，形状同 Vue reactive 展开后的嵌套代理
    const wrapped = new Proxy(
      MARKERS.map((m) => new Proxy({ ...m, position: new Proxy({ ...m.position }, {}) }, {})),
      {},
    );

    await persistMapMarkers(SAVE_ID, wrapped);

    const row = await getSaveProfile(SAVE_ID);
    expect(row?.worldFlags.mapMarkers).toEqual(MARKERS);
  });

  it('只整格覆盖 mapMarkers —— 库里被引擎改过的 fp 等字段不被抹回', async () => {
    // UI 手里那份是旧的（fp=0）；引擎随后把库里 fp 改成 42 并加了一个变量
    const stale = (await getSaveProfile(SAVE_ID))!;
    const engineSide = (await getSaveProfile(SAVE_ID))!;
    engineSide.fp = 42;
    engineSide.variables = { ...engineSide.variables, 天气: '暴雨' };
    await saveSaveProfile(engineSide);

    // UI 只交标记数组；库里那份新鲜档案才是写回的底板
    expect(stale.fp).toBe(0);
    await persistMapMarkers(SAVE_ID, [MARKERS[0]]);

    const row = await getSaveProfile(SAVE_ID);
    expect(row?.fp).toBe(42);
    expect(row?.variables['天气']).toBe('暴雨');
    expect(row?.worldFlags.mapMarkers).toEqual([MARKERS[0]]);
  });

  it('不碰 worldFlags 里的其它键（如地图派生态 map）', async () => {
    const seeded = (await getSaveProfile(SAVE_ID))!;
    seeded.worldFlags = { ...seeded.worldFlags, map: { lastTileId: 7 } };
    await saveSaveProfile(seeded);

    await persistMapMarkers(SAVE_ID, MARKERS);

    const row = await getSaveProfile(SAVE_ID);
    expect(row?.worldFlags.map).toEqual({ lastTileId: 7 });
    expect(row?.worldFlags.mapMarkers).toEqual(MARKERS);
  });

  it('与 withSaveWriteLock 串行：排在锁里那次提交之后，且不抹掉提交结果', async () => {
    const order: string[] = [];
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));

    // 模拟一次正在进行的提交：进锁、读、等一拍、整档写回 fp=99
    const commit = withSaveWriteLock(SAVE_ID, async () => {
      order.push('commit:start');
      const p = (await getSaveProfile(SAVE_ID))!;
      await gate;
      p.fp = 99;
      await saveSaveProfile(p);
      order.push('commit:end');
    });

    const ui = persistMapMarkers(SAVE_ID, MARKERS).then(() => order.push('ui:done'));
    // 让 UI 写有机会「插队」—— 若没进队列，它会在 commit:end 之前完成
    await new Promise((r) => setTimeout(r, 20));
    release();
    await Promise.all([commit, ui]);

    expect(order).toEqual(['commit:start', 'commit:end', 'ui:done']);
    const row = await getSaveProfile(SAVE_ID);
    expect(row?.fp).toBe(99);
    expect(row?.worldFlags.mapMarkers).toEqual(MARKERS);
  });
});
