import { describe, expect, it } from 'vitest';
import type { ContentPack, NovelBackground } from '../../../src/core/types/types-content';
import { planPackInstall, validatePackOrThrow } from '../../../src/core/content/content-source';
import { isNovelBackgroundCatalog } from '../../../src/core/content/novel-backgrounds';
import {
  getActivePackPayload,
  installRuntimePack,
  subscribePackRuntime,
} from '../../../src/core/content/pack-runtime';

const pack: ContentPack = { formatVersion: 1, packId: 'sample', packVersion: '1.0.0' };
const meta = { id: 'lake-1', tag: '湖畔', group: '风景', portraitX: 50, daylight: true };
// 1 × 1 的无损 WebP，发行包契约另测真实图集。
const webp = 'UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=';
const row: NovelBackground = { ...meta, webp };

function rejectSection(novelBackgrounds: unknown): void {
  expect(validatePackOrThrow({ ...pack, novelBackgrounds })).toContainEqual(
    expect.objectContaining({ level: 'error', code: 'bad-novel-backgrounds-section' }),
  );
}

describe('视觉小说背景内容包', () => {
  it('新版只接受带显式格式、哈希与尺寸的索引，不混入旧包字节', () => {
    const ref = {
      ...meta,
      sha256: 'a'.repeat(64),
      bytes: 38,
      width: 1,
      height: 1,
      locationPaths: ['【神国】静谧之森-中央古树'],
    };
    const validate = (rows: unknown, format = 2) =>
      validatePackOrThrow({ ...pack, novelBackgroundFormat: format, novelBackgrounds: rows });
    expect(validate([ref])).toEqual([]);
    expect(validate([ref], 3)).not.toEqual([]);
    rejectSection([ref]);
    for (const change of [
      { webp },
      { sha256: '../image' },
      { width: 0 },
      { bytes: 33 },
      { bytes: 2097154 },
      { height: 9000 },
      { width: 8192, height: 8192 },
    ]) {
      expect(validate([{ ...ref, ...change }])).toContainEqual(
        expect.objectContaining({ code: 'bad-novel-backgrounds-section' }),
      );
    }
    expect(validate([row])).not.toEqual([]);
  });
  it('开发目录无需图像字节，旧版发行包必须附图，预览计划仅保留数量', () => {
    expect(isNovelBackgroundCatalog([meta])).toBe(true);
    rejectSection([meta]);
    expect(planPackInstall(pack).sections.novelBackgrounds).toBeUndefined();
    for (const rows of [[], [row]]) {
      const plan = planPackInstall({ ...pack, novelBackgrounds: rows });
      expect(plan.validationErrors).toEqual([]);
      expect(plan.sections.novelBackgrounds?.updated).toEqual([{ count: rows.length }]);
    }
  });

  it('拒绝非数组、歧义标签和不安全的路径、标签与裁切参数', () => {
    rejectSection(null);
    rejectSection([row, { ...row, tag: '湖心' }]);
    rejectSection([row, { ...row, id: 'lake-2' }]);
    for (const bad of [
      { id: 'neutral' },
      { id: '../../lake' },
      { id: 'abc--d' },
      { id: 'a'.repeat(65) },
      { tag: '<bg/>' },
      { tag: '湖' },
      { group: '风景\n空白' },
      { daylight: 1 },
      { portraitX: -1 },
      { portraitX: 101 },
      { portraitX: 30.5 },
    ])
      rejectSection([{ ...row, ...bad }]);
  });

  it('背景编号全表唯一且保留三位，允许跳号和乱序，旧目录可整表无编号', () => {
    const second = { ...row, id: 'lake-2', tag: '湖心' };
    const a = { ...row, code: '999' };
    const b = { ...second, code: '001' };
    for (const rows of [
      [row, second],
      [a, b],
    ]) {
      expect(isNovelBackgroundCatalog(rows)).toBe(true);
      expect(validatePackOrThrow({ ...pack, novelBackgrounds: rows })).toEqual([]);
    }
    rejectSection([a, second]);
    rejectSection([row, b]);
    for (const code of ['999', '000', '1', '01', '0001', ' 01', '００１', '1e2', 1, null]) {
      const rows = [a, { ...second, code }];
      expect(isNovelBackgroundCatalog(rows)).toBe(false);
      rejectSection(rows);
    }
  });

  it('拒绝外链、带前缀的图片、损坏的 Base64、伪造的容器或首块长度', () => {
    for (const data of [
      'https://example.org/lake.webp',
      'data:image/webp;base64,' + webp,
      webp.slice(0, -4),
      webp.slice(0, -2) + '!!',
      webp.slice(0, 17) + '%' + webp.slice(18),
      ...[0, 4, 8, 12, 16, 20].map((offset) => {
        const bytes = Buffer.from(webp, 'base64');
        bytes[offset] = 255;
        return bytes.toString('base64');
      }),
    ])
      rejectSection([{ ...meta, webp: data }]);
  });

  it('地点路径按整条绑定，允许同名区和多种完整路径，拒绝冲突及非规范写法', () => {
    const a = { ...row, locationPaths: ['北城-中城区', '北岭省-北城-中城区'] };
    const b = { ...row, id: 'lake-2', tag: '南湖', locationPaths: ['南城-中城区'] };
    expect(isNovelBackgroundCatalog([a, b])).toBe(true);
    expect(validatePackOrThrow({ ...pack, novelBackgrounds: [a, b] })).toEqual([]);
    for (const locationPaths of [
      null,
      '北城',
      [1],
      [''],
      [' 北城'],
      ['北城--中城区'],
      ['北城／中城区'],
      ['南城', '南城'],
      ['北城-中城区'],
      ['https://example.org/北城'],
      ['甲'.repeat(257)],
      Array.from({ length: 65 }, (_, i) => '城市' + i),
    ]) {
      const rows = [a, { ...b, locationPaths }];
      expect(isNovelBackgroundCatalog(rows)).toBe(false);
      rejectSection(rows);
    }
  });

  it('限制图册数量、单图大小和累计大小', () => {
    const rows = Array.from({ length: 1000 }, (_, i) => ({
      ...row,
      id: 'image-' + i,
      tag: '画' + String.fromCodePoint(0x4e00 + i),
    }));
    expect(isNovelBackgroundCatalog(rows.slice(0, 999))).toBe(true);
    rejectSection(rows);
    // 同一个头部夹具复用多次，验证体积限制时无需分配整包大小的内存。
    const image = (size: number) => {
      const bytes = Buffer.alloc(size);
      Buffer.from(webp, 'base64').copy(bytes);
      bytes.writeUInt32LE(size - 8, 4);
      bytes.writeUInt32LE(size - 20, 16);
      return bytes.toString('base64');
    };
    const max = 2 * 1024 * 1024;
    rejectSection([{ ...meta, webp: image(max + 2) }]);
    const data = image(max);
    expect(validatePackOrThrow({ ...pack, novelBackgrounds: [{ ...meta, webp: data }] })).toEqual(
      [],
    );
    rejectSection(rows.slice(0, 27).map((r) => ({ ...r, webp: data })));
  });

  it('明文与受保护包共用当前目录，切换旧包、锁定或卸载后旧图不再可读', () => {
    const current = { ...pack, novelBackgrounds: [row] };
    const seen: Array<string | undefined> = [];
    const stop = subscribePackRuntime(() =>
      seen.push(getActivePackPayload()?.novelBackgrounds?.[0]?.tag),
    );
    try {
      installRuntimePack(current, false);
      installRuntimePack(pack, false);
      installRuntimePack(current, true);
      installRuntimePack(undefined, true);
      installRuntimePack(undefined, false);
      expect(seen).toEqual([row.tag, undefined, row.tag, undefined, undefined]);
    } finally {
      stop();
      installRuntimePack(undefined, false);
    }
  });
});
