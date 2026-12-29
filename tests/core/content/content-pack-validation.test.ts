import { expect, it, vi } from 'vitest';
import type { ContentPack } from '../../../src/core/types/types-content';
import { planPackInstall } from '../../../src/core/content/content-pack-plan';
import { validatePackOrThrow } from '../../../src/core/content/content-pack-validation';

vi.mock('../../../src/core/content/content-source', () => {
  throw new Error('安装计划与包校验应能脱离运行时 provider 使用');
});

it('独立安装计划保留所有校验项，区分工坊分区错误与未闭合标记警告', () => {
  const pack: ContentPack = {
    formatVersion: 1,
    packId: 'test',
    packVersion: '1.0.0',
    worldBooks: [{ id: 'book', name: '<nsfw>样本', partition: 'creative_workshop', entries: [] }],
  };
  const notes = validatePackOrThrow(pack);
  expect(notes).toContainEqual(
    expect.objectContaining({ level: 'error', code: 'workshop-partition-rejected' }),
  );
  expect(notes).toContainEqual(
    expect.objectContaining({ level: 'warning', code: 'bad-nsfw-markup' }),
  );
  expect(planPackInstall(pack).validationErrors).toEqual(notes);
});
