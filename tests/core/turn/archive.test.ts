import Dexie from 'dexie';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { exportTurnArchive, previewTurnArchive } from '../../../src/core/turn/archive';
import { exportFloorBackup } from '../../../src/core/turn/floor-backup';
import { FloorStore, type FloorData } from '../../../src/core/turn/floor-store';

function sample(text: string): FloorData {
  return {
    text,
    raw: text,
    input: '行动',
    runtime: {},
    stat: {},
    contentId: '样本',
    operations: [],
  };
}
const root = { headId: '0', revision: 0 };

describe('原卡批量备份', () => {
  let source: FloorStore;
  let target: FloorStore;
  let name: string;
  beforeEach(async () => {
    name = 'archive-' + crypto.randomUUID();
    source = new FloorStore(name);
    target = new FloorStore(name + '-target');
    await source.start('card-1', sample('开场'));
    await source.commit('card-1', root, '0', '分支甲', sample('接受'));
    await source.commit('card-1', { headId: '分支甲', revision: 1 }, '0', '分支乙', sample('拒绝'));
    await source.start('card-2', sample('另一段旅途'));
    await source.start('lab-1', sample('试验数据'));
    await source.saveDraft('card-2', {
      id: '临时',
      expected: root,
      parent: '0',
      raw: '未保存的草稿',
      input: '输入',
      stage: 'settle',
    });
    await target.start('card-1', sample('原档进度'));
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    source.close();
    target.close();
    await Dexie.delete(name);
    await Dexie.delete(name + '-target');
  });

  it('预检不写入，确认后保留原档和全部分支，重复恢复不回卷进度', async () => {
    const archive = await exportTurnArchive(source);
    const text = archive.parts.join('');
    expect(text).not.toMatch(/试验数据|未保存的草稿/);
    const preview = await previewTurnArchive(text);
    expect(preview).toMatchObject({ count: 2, floors: 4, duplicates: 0, errors: [] });
    expect(await target.list()).toHaveLength(1);
    expect(await preview.apply(target)).toEqual({ count: 2, errors: [] });
    const list = await target.list();
    expect(list).toHaveLength(3);
    const id = list.find((item) => item.text === '拒绝')!.saveId;
    const restored = (await target.read(id))!;
    expect(restored.floors).toHaveLength(3);
    const alternative = restored.floors.find((f) => f.data.text === '接受')!;
    await target.checkout(id, restored.head, alternative.id);
    await (await previewTurnArchive(text)).apply(target);
    expect(await target.list()).toHaveLength(3);
    expect((await target.read(id))?.floor.data.text).toBe('接受');
    expect((await target.read('card-1'))?.floor.data.text).toBe('原档进度');
  });

  it('逐档识别重复、损坏、试验与旧格式，允许确认恢复其余档案', async () => {
    const file = JSON.parse((await exportTurnArchive(source)).parts.join(''));
    file.backups[0].digest = '损坏';
    file.backups.push(file.backups[1], JSON.parse(await exportFloorBackup(source, 'lab-1')), {
      sessions: [],
    });
    file.count = file.backups.length;
    const preview = await previewTurnArchive(JSON.stringify(file));
    expect(preview.count).toBe(1);
    expect(preview.duplicates).toBe(1);
    expect(preview.errors).toHaveLength(3);
    expect(await target.list()).toHaveLength(1);
    await preview.apply(target);
    expect((await target.list()).map((item) => item.text).sort()).toEqual(
      ['原档进度', '另一段旅途'].sort(),
    );
  });

  it('拒绝把单档、旧备份或数量异常的归档文件当作批量备份', async () => {
    const file = JSON.parse((await exportTurnArchive(source)).parts.join(''));
    await expect(previewTurnArchive(JSON.stringify(file.backups[0]))).rejects.toThrow('格式');
    await expect(previewTurnArchive('{"sessions":[]}')).rejects.toThrow('格式');
    file.count++;
    await expect(previewTurnArchive(JSON.stringify(file))).rejects.toThrow('数量');
  });

  it('设置页允许预检单档，保留全部分支并拒绝损坏文件和试验档', async () => {
    const options = { allowSingle: true };
    const json = await exportFloorBackup(source, 'card-1');
    const preview = await previewTurnArchive(json, options);
    expect(preview).toMatchObject({ count: 1, floors: 3, errors: [] });
    expect(await target.list()).toHaveLength(1);
    await preview.apply(target);
    const id = (await target.list()).find((row) => row.text === '拒绝')!.saveId;
    expect((await target.read(id))?.floors).toHaveLength(3);
    await (
      await previewTurnArchive((await exportTurnArchive(source)).parts.join(''), options)
    ).apply(target);
    expect(await target.list()).toHaveLength(3);
    for (const input of [
      json.replace('接受', '已损坏'),
      await exportFloorBackup(source, 'lab-1'),
    ]) {
      const rejected = await previewTurnArchive(input, options);
      expect(rejected.count).toBe(0);
      expect(rejected.errors).toHaveLength(1);
    }
  });

  it('一个档无法写入时继续恢复后续档，同一预检结果可重试', async () => {
    const preview = await previewTurnArchive((await exportTurnArchive(source)).parts.join(''));
    vi.spyOn(target, 'restore').mockRejectedValueOnce(new Error('空间不足'));
    expect(await preview.apply(target)).toEqual({ count: 1, errors: ['第 1 份存档 · 空间不足'] });
    expect(await target.list()).toHaveLength(2);
    await preview.apply(target);
    expect(await target.list()).toHaveLength(3);
  });

  it('坏档不阻断其他存档的导出，实际归档总数与可用数量一致', async () => {
    vi.spyOn(source, 'read').mockRejectedValueOnce(new Error('楼层损坏'));
    const result = await exportTurnArchive(source);
    expect(result.errors).toHaveLength(1);
    expect(result.count).toBe(1);
    expect((await previewTurnArchive(result.parts.join(''))).count).toBe(1);
  });
});
