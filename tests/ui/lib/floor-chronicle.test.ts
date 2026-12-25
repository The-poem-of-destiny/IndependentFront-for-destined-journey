import { expect, it, vi } from 'vitest';
import { floorChronicle } from '@ui/lib/floor-chronicle';
import { parseTurnCharacterCard, cardCharacter } from '@ui/lib/turn-character-card';
import type { FloorUI } from '@ui/lib/floor-ui';

it('只记本楼正式区块中的角色经历，空清单不回落到姓名摘录', async () => {
  const metadata = (characters: unknown[]) =>
    '<character_updates>' + JSON.stringify({ characters }) + '</character_updates>';
  const log = metadata([
    {
      name: '甲',
      chronicle: [
        {
          title: '收信',
          summary: '甲收到家书。',
          time: { kind: 'this_turn' },
          importance: 8,
        },
      ],
    },
  ]);
  const history = [log, metadata([])].map((info, index) => ({
    id: String(index),
    kind: 'story',
    data: {
      text: '甲站在桥边。',
      raw:
        '<think>' +
        log +
        '</think><gametxt>甲站在桥边。</gametxt>' +
        info +
        '<event_trigger name="来信"/><UpdateVariable><JSONPatch>[]</JSONPatch></UpdateVariable>',
    },
  }));
  const floor = { view: { history }, readFloor: async () => undefined } as unknown as FloorUI;
  const rows = await floorChronicle(
    floor,
    cardCharacter(parseTurnCharacterCard('姓名: 甲')!),
    (text) => text,
    () => false,
  );
  expect(rows).toMatchObject([
    { title: '收信', summary: '甲收到家书。', importance: 8, excerpt: false },
  ]);
});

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
