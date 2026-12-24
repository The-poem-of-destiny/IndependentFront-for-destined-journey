import { expect, it, vi } from 'vitest';
import { floorChronicle } from '@ui/lib/floor-chronicle';
import { parseTurnCharacterCard, cardCharacter } from '@ui/lib/turn-character-card';
import type { FloorUI } from '@ui/lib/floor-ui';

it('编年史不读取未完成楼层或把隐藏备注和角色面板作为经历原文', async () => {
  const readFloor = vi.fn(async () => undefined);
  const history = ['<!--隐文--><char_info>姓名: 甲</char_info>甲来到这里。', '甲透露了秘密。'].map(
    (text, i) => ({ id: String(i), kind: 'turn', data: { text, raw: text } }),
  );
  const floor = { view: { history }, readFloor } as unknown as FloorUI;
  const rows = await floorChronicle(
    floor,
    cardCharacter(parseTurnCharacterCard('姓名: 甲')!),
    (text) => text,
    () => false,
    1,
  );
  expect(readFloor).toHaveBeenCalledTimes(1);
  expect(rows).toMatchObject([{ summary: '甲来到这里。', sourceText: '甲来到这里。' }]);
});
