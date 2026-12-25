/**
 * floor-characters.test.ts — P2-8 回归测试：
 * 验证 floorCharacters 传入世界书集后能解析 legacyCharacterDefinitions，
 * 并在露骨内容开关关闭时按关联人设条目正确过滤 NSFW 角色定义。
 */
import { afterEach, describe, expect, it } from 'vitest';
import { floorCharacters } from '../../../src/ui/lib/floor-characters';
import { setEngineSettingsProvider } from '../../../src/core/runtime/engine-settings';
import { getContentRegistry, setContentRegistry } from '../../../src/ui/stores/content-store';
import type { Floor } from '../../../src/core/turn/floor-store';
import type { WorldBook } from '../../../src/core/types/types';

const originalRegistry = getContentRegistry();

afterEach(() => {
  setEngineSettingsProvider(undefined);
  setContentRegistry(originalRegistry);
});

function makeFloor(characterUids: string[], npcNames: string[]): Floor {
  const relations: Record<string, unknown> = {};
  for (const name of npcNames) relations[name] = { 在场: true };
  return {
    id: 'f1',
    saveId: 'save-1',
    parentId: null,
    index: 0,
    createdAt: 1,
    data: {
      text: '',
      input: '',
      raw: '',
      contentId: 'c1',
      operations: [],
      stat: {
        世界: { 地点: '城门' },
        主角: { 姓名: '旅人' },
        关系列表: relations,
      },
      runtime: { kind: 'opening', meta: {} },
      creation: {
        name: '旅人',
        openingPrompt: '',
        persona: '',
        characters: characterUids.map((uid) => ({ uid, name: uid, keys: [], order: 0 })),
        disabledCharacters: [],
        extraEntries: [],
      },
    },
  } as unknown as Floor;
}

describe('P2-8: floorCharacters 世界书角色定义与关联 NSFW 过滤', () => {
  it('解析世界书派生的 legacyCharacterDefinitions，并在 NSFW 关闭时过滤关联 NSFW 条目的角色', () => {
    const books: WorldBook[] = [
      {
        id: 'character',
        name: '角色库',
        partition: 'character',
        builtIn: true,
        entries: [
          {
            uid: 'fated:character/safe_legacy',
            name: '白羽',
            content: [
              '<%# char-info-ejs-builder:start:v2 %>',
              '<%_',
              '{',
              '  const profile = { "characterName": "白羽", "avatarUrl": "https://example.invalid/a.png", "gallery": [] };',
              '}',
              '_%>',
              '<%# char-info-ejs-builder:end:v2 %>',
              '年龄：20岁',
              '一位温和的旅伴。',
            ].join('\n'),
            enabled: true,
            key: ['白羽'],
            keysecondary: [],
            selectiveLogic: 0,
            order: 10,
            position: 0,
          },
          {
            uid: 'fated:character/nsfw_linked',
            name: '魅影',
            content: '露骨人设正文',
            enabled: true,
            key: ['魅影'],
            keysecondary: [],
            selectiveLogic: 0,
            order: 20,
            position: 0,
            extra: { lore: { nsfw: true, audiences: ['story'] } },
          },
        ],
      },
    ];

    setContentRegistry({
      ...originalRegistry,
      characters: [
        {
          id: 'char-nsfw',
          name: '魅影',
          profile: { race: '魔族' },
          loreEntry: 'fated:character/nsfw_linked',
          assets: [],
          past: [],
        },
      ],
    });

    const floor = makeFloor(
      ['fated:character/safe_legacy', 'fated:character/nsfw_linked'],
      ['白羽', '魅影'],
    );

    setEngineSettingsProvider(() => ({ nsfwContent: false }));
    const sfwCast = floorCharacters(floor, floor.data.creation, books);
    const baiyu = sfwCast.characters.find((c) => c.name === '白羽');
    const meiyingSfw = sfwCast.characters.find((c) => c.name === '魅影');
    expect(baiyu?.definition?.loreEntry).toBe('fated:character/safe_legacy');
    expect(meiyingSfw?.definition).toBeUndefined();

    setEngineSettingsProvider(() => ({ nsfwContent: true }));
    const nsfwCast = floorCharacters(floor, floor.data.creation, books);
    const meiyingNsfw = nsfwCast.characters.find((c) => c.name === '魅影');
    expect(meiyingNsfw?.definition?.id).toBe('char-nsfw');
  });
});
