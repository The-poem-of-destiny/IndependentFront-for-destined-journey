// @vitest-environment node
// 单档、批量备份与前端插画下载共用两套隔离数据库。
import { installRuntimePack } from '@engine/content/pack-runtime';
import Dexie from 'dexie';
import { unzipSync } from 'fflate';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { exportFloorBackup, importFloorBackup, parseFloorBackup } from '@engine/turn/floor-backup';
import { exportTurnArchive, previewTurnArchive } from '@engine/turn/archive';
import { FloorStore, type FloorData } from '@engine/turn/floor-store';
import {
  getDatabase,
  saveSceneImage,
  saveCharacterAppearance,
  characterAppearanceKey,
  getSceneImageBlob,
  getSceneImageUsage,
  getSceneImages,
  getCharacterAppearances,
} from '@engine/persistence/database';
import type { SceneImageRecord } from '@engine/types/types-image';
import { floorImageZip } from '@ui/lib/floor-image-zip';

const db = getDatabase();
let name: string;
let store: FloorStore;
const rawBytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
const img = new Blob([rawBytes], { type: 'image/png' });
function image(id = '原图', saveId = '旅行'): SceneImageRecord {
  return {
    id,
    saveId,
    messageId: '甲',
    anchorKind: 'marker',
    occurrence: 0,
    take: 0,
    turn: 1,
    status: 'done',
    source: 'manual',
    title: '../旅店/门前',
    description: '雨夜',
    favorite: true,
    pinned: true,
    intent: '下雨',
    scenePrompt: 'rain',
    sceneNegative: '',
    characters: [' 旅人'],
    rating: 'general',
    positive: '雨夜街道',
    negative: '黑幕',
    model: '画笔',
    seed: 123,
    params: { steps: 25, width: 768, height: 768, workflow: 'custom' },
    mime: img.type,
    bytes: img.size,
    createdAt: 1,
  };
}
function data(text: string): FloorData {
  return {
    text,
    raw: text,
    input: '行动',
    stat: {},
    runtime: {},
    operations: [],
    contentId: '测试',
  };
}
function outfit(saveId = '旅行') {
  return {
    key: characterAppearanceKey(saveId, ' 旅人'),
    saveId,
    name: ' 旅人',
    patch: { outfit: '斗篷' },
    updatedAt: 1,
  };
}
beforeEach(async () => {
  name = 'test-floor-media-' + crypto.randomUUID();
  store = new FloorStore(name);
  await store.start('旅行', data('起点'));
  await store.commit('旅行', { headId: '0', revision: 0 }, '0', '甲', data('旅店'));
  await store.commit('旅行', { headId: '甲', revision: 1 }, '0', '乙', data('码头'));
  await store.annotate('旅行', { headId: '乙', revision: 2 }, (notes) => {
    notes.name = '访客';
  });
  await saveSceneImage(image(), img);
  await saveCharacterAppearance(outfit());
  await saveSceneImage(image('别档图', '别档'), img);
  await saveCharacterAppearance(outfit('别档'));
});
it('切换授权包不改变其他本地档的图片描述，原授权档未解锁时仍须脱敏', async () => {
  installRuntimePack(undefined, true);
  try {
    const personal = await exportFloorBackup(store, '旅行');
    expect(JSON.parse(personal).payload.media.sceneImages[0].positive).toBe('雨夜街道');
  } finally {
    installRuntimePack(undefined, false);
  }
  const next = data('保护楼');
  next.runtime.protectedContent = true;
  await store.commit('旅行', { headId: '乙', revision: 2 }, '乙', '丙', next);
  const protectedBackup = await exportFloorBackup(store, '旅行');
  expect(JSON.parse(protectedBackup).payload.media.sceneImages[0].positive).toBe('');
});

afterEach(async () => {
  vi.restoreAllMocks();
  store.close();
  await Dexie.delete(name);
  // 由 tests/setup.ts 注入的内存库，只清理本测试的四张媒体表。
  await db.sceneImages.clear();
  await db.sceneImageBlobs.clear();
  await db.characterAppearances.clear();
  await db.imagePresets.clear();
});

it('单档恢复重映射非活动楼插画、标记与角色名原样的外貌差量，重复导入保留后续修改', async () => {
  const json = await exportFloorBackup(store, '旅行');
  const file = JSON.parse(json);
  expect(file.formatVersion).toBe(4);
  expect(file.payload.media.sceneImages).toEqual([{ ...image(), blobDropped: true }]);
  expect(await db.sceneImages.get('原图')).toEqual(image());
  const restored = await importFloorBackup(store, json);
  const view = await store.read(restored);
  const records = await getSceneImages(restored);
  expect(records).toHaveLength(1);
  const row = records[0];
  expect(row.id).not.toBe('原图');
  expect(row.messageId).not.toBe('甲');
  expect(view?.floor.data.text).toBe('码头');
  expect(view?.notes).toEqual({ name: '访客' });
  expect(view?.floors.find((f) => f.id === row.messageId)?.data.text).toBe('旅店');
  expect(await getCharacterAppearances(restored)).toEqual([outfit(restored)]);
  expect(await getSceneImageUsage(restored)).toMatchObject({ records: 1, storedCount: 0 });
  expect(await getSceneImageBlob(row.id)).toBeUndefined();
  expect(await getSceneImageBlob('原图')).toBeDefined();
  await saveSceneImage({ ...row, title: '重命名' });
  await saveCharacterAppearance({ ...outfit(restored), patch: { outfit: '外衣' } });
  expect(await importFloorBackup(store, json)).toBe(restored);
  expect(await getSceneImages(restored)).toMatchObject([{ title: '重命名' }]);
  expect(await getCharacterAppearances(restored)).toMatchObject([{ patch: { outfit: '外衣' } }]);
});

it('批量备份预检无写入，确认后恢复配方，未完成出图不自动重发', async () => {
  await saveSceneImage({ ...image('未完成'), status: 'generating' });
  await expect(store.prepareRemoval('旅行')).rejects.toThrow('进行中');
  const archive = await exportTurnArchive(store);
  const plan = await previewTurnArchive(archive.parts.join(''));
  expect(plan.count).toBe(1);
  expect(await db.sceneImages.count()).toBe(3);
  expect(await plan.apply(store)).toEqual({ count: 1, errors: [] });
  const restored = (await store.list()).find((item) => item.saveId !== '旅行')!.saveId;
  const pictures = await getSceneImages(restored);
  expect(pictures).toHaveLength(2);
  expect(pictures.find((item) => item.status === 'failed')).toMatchObject({ errorKind: 'aborted' });
  expect(await getCharacterAppearances(restored)).toEqual([outfit(restored)]);
});

it('插画 ZIP 仅含本档仍有字节的图片，文件名不产生子目录，清单包含原题、说明、提示词与种子', async () => {
  await saveSceneImage({ ...image('已清理'), blobDropped: true });
  const blob = await floorImageZip('旅行');
  const files = unzipSync(new Uint8Array(await blob.arrayBuffer()));
  expect(Object.keys(files)).toHaveLength(2);
  const [entry] = JSON.parse(new TextDecoder().decode(files['manifest.json']));
  expect(entry).toMatchObject({
    title: image().title,
    description: '雨夜',
    positive: '雨夜街道',
    seed: 123,
  });
  expect(entry.file).not.toMatch(/[\\/]/);
  expect(files[entry.file]).toEqual(rawBytes);
  await db.sceneImageBlobs.delete('原图');
  await expect(floorImageZip('旅行')).rejects.toThrow('图片文件缺失');
});

it('删除要求预检后图片和外貌没有变化，实际清理只覆盖本档，保留全局基线和别档原图', async () => {
  const baseline = {
    key: 'character: 旅人',
    kind: 'character' as const,
    name: ' 旅人',
    dialects: { danbooru: { positive: '基线', negative: '' } },
    createdAt: 1,
    updatedAt: 1,
  };
  await db.imagePresets.put(baseline);
  const plan = await store.prepareRemoval('旅行');
  expect(plan).toMatchObject({ images: 1, storedImages: 1, appearances: 1 });
  const apply = await plan.verify(plan.backup);
  await saveSceneImage({ ...image(), title: '天气转晴' });
  await expect(apply(store)).rejects.toThrow('插画或外貌');
  await saveSceneImage(image());
  await saveCharacterAppearance({ ...outfit(), patch: { eyes: '银色' } });
  await expect(apply(store)).rejects.toThrow('插画或外貌');
  expect(await store.read('旅行')).toBeDefined();
  expect(await getSceneImageBlob('原图')).toBeDefined();
  const latest = await store.prepareRemoval('旅行');
  await (
    await latest.verify(latest.backup)
  )(store);
  expect(await store.read('旅行')).toBeUndefined();
  expect(await getSceneImages('旅行')).toEqual([]);
  expect(await getSceneImageBlob('原图')).toBeUndefined();
  expect(await getCharacterAppearances('旅行')).toEqual([]);
  expect(await getSceneImageBlob('别档图')).toBeDefined();
  expect(await getSceneImages('别档')).toEqual([image('别档图', '别档')]);
  expect(await getCharacterAppearances('别档')).toEqual([outfit('别档')]);
  expect(await db.imagePresets.get(baseline.key)).toEqual(baseline);
});

it.each(['heads', 'characterAppearances'])(
  '删除 %s 失败，两个数据库都保留原内容和字节',
  async (table) => {
    const plan = await store.prepareRemoval('旅行');
    const apply = await plan.verify(plan.backup);
    const original = IDBObjectStore.prototype.delete;
    vi.spyOn(IDBObjectStore.prototype, 'delete').mockImplementation(function (
      this: IDBObjectStore,
      key,
    ) {
      if (this.name === table) throw new DOMException('删除失败', 'AbortError');
      return original.call(this, key);
    });
    await expect(apply(store)).rejects.toThrow();
    expect((await store.read('旅行'))?.floors).toHaveLength(3);
    expect(await getSceneImages('旅行')).toEqual([image()]);
    expect(await (await getSceneImageBlob('原图'))?.arrayBuffer()).toEqual(rawBytes.buffer);
    expect(await getCharacterAppearances('旅行')).toEqual([outfit()]);
  },
);

it('恢复时提交目标指针失败只回退本次新增的媒体，再次导入可成功', async () => {
  const backup = await exportFloorBackup(store, '旅行');
  const { saveId } = await parseFloorBackup(backup);
  const original = IDBObjectStore.prototype.add;
  const hook = vi.spyOn(IDBObjectStore.prototype, 'add').mockImplementation(function (
    this: IDBObjectStore,
    value,
    key,
  ) {
    if (this.name === 'heads') throw new DOMException('指针写入失败', 'AbortError');
    return original.call(this, value, key);
  });
  await expect(importFloorBackup(store, backup)).rejects.toThrow();
  hook.mockRestore();
  expect(await store.read(saveId)).toBeUndefined();
  expect(await getCharacterAppearances(saveId)).toEqual([]);
  expect(await getSceneImages(saveId)).toEqual([]);
  expect(await getSceneImages('旅行')).toEqual([image()]);
  expect(await getSceneImageBlob('原图')).toBeDefined();
  await expect(importFloorBackup(store, backup)).resolves.toBe(saveId);
});

it('模型告知、玩家通知与插画引用同一条新楼层，恢复保留勾选插件列表供重新确认', async () => {
  await store.annotate('旅行', { headId: '乙', revision: 2 }, (notes) => {
    notes.pluginNotes = [{ floorId: '甲', text: '模型告知' }];
    notes.pluginNotices = [{ floorId: '甲', text: '玩家通知' }];
    notes.enabledPluginIds = ['示例'];
  });
  const saveId = await importFloorBackup(store, await exportFloorBackup(store, '旅行'));
  const { messageId } = (await getSceneImages(saveId))[0];
  expect((await store.read(saveId))?.notes).toEqual({
    name: '访客',
    enabledPluginIds: ['示例'],
    pluginNotes: [{ floorId: messageId, text: '模型告知' }],
    pluginNotices: [{ floorId: messageId, text: '玩家通知' }],
  });
});

it('无图预检后新增的图片同样阻止删除', async () => {
  await store.start('空档', data('起点'));
  const plan = await store.prepareRemoval('空档');
  const apply = await plan.verify(plan.backup);
  await saveSceneImage({ ...image('新增图片', '空档'), messageId: '0' }, img);
  await expect(apply(store)).rejects.toThrow('插画或外貌');
  expect(await store.read('空档')).toBeDefined();
  expect(await getSceneImageBlob('新增图片')).toBeDefined();
});

it('目标外貌已有数据时不覆盖，失败也不写入新楼层和插画', async () => {
  const backup = await exportFloorBackup(store, '旅行');
  const { saveId } = await parseFloorBackup(backup);
  await saveCharacterAppearance(outfit(saveId));
  await expect(importFloorBackup(store, backup)).rejects.toThrow('不能覆盖');
  expect(await store.read(saveId)).toBeUndefined();
  expect(await getSceneImages(saveId)).toEqual([]);
  expect(await getCharacterAppearances(saveId)).toEqual([outfit(saveId)]);
});

it('拒绝越档、缺楼、重复图、越界参数、凭据和未清除的受保护正文', async () => {
  const json = await exportFloorBackup(store, '旅行');
  for (const patch of [
    { saveId: '别档' },
    { messageId: '不存在' },
    { blobDropped: false },
    { params: { workflowJson: '工作流' } },
    { params: { apiKey: '测试' } },
  ]) {
    const file = JSON.parse(json);
    Object.assign(file.payload.media.sceneImages[0], patch);
    await expect(parseFloorBackup(JSON.stringify(file))).rejects.toThrow(/插画|凭据/);
  }
  const duplicate = JSON.parse(json);
  duplicate.payload.media.sceneImages.push(duplicate.payload.media.sceneImages[0]);
  await expect(parseFloorBackup(JSON.stringify(duplicate))).rejects.toThrow('插画');
  const leaked = data('提示');
  leaked.runtime = {
    presetSnapshot: { protected: true },
    request: { messages: [{ role: 'system', content: '受保护正文' }] },
  };
  await store.start('测试资料', leaked);
  await expect(exportFloorBackup(store, '测试资料')).rejects.toThrow('受保护');
});
