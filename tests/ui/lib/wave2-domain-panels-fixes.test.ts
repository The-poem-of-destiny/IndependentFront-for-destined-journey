/** @vitest-environment jsdom */
import { useBeautifierStore } from '../../../src/ui/stores/beautifier-store';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, describe, expect, it } from 'vitest';
import { installRuntimePack } from '../../../src/core/content/pack-runtime';
import { installMapPack } from '../../../src/core/map/map-runtime';
import { EMPTY_MAP_PACK } from '../../../src/core/map/map-pack';
import type { Floor } from '../../../src/core/turn/floor-store';
import type { WorldBook } from '../../../src/core/types/types';
import { buildBeautifierFrameCsp } from '../../../src/ui/lib/beautifier-frame';
import { floorCharacters } from '../../../src/ui/lib/floor-characters';
import { floorEventContext } from '../../../src/ui/lib/floor-events';
import { turnHero } from '../../../src/ui/lib/turn-overview';

afterEach(() => {
  installRuntimePack(undefined, false);
  installMapPack(EMPTY_MAP_PACK);
});

describe('C3-01: 美化帧 CSP 在受保护包与工坊美化规则下禁用全部远程协议', () => {
  it('受保护内容包激活时即使 scripts=allow 也禁止 http/https/ws/wss', () => {
    installRuntimePack(undefined, true);
    const policy = buildBeautifierFrameCsp('allow', 'n1', { hardened: false });
    expect(policy).not.toContain('http:');
    expect(policy).not.toContain('https:');
    expect(policy).not.toContain('ws:');
    expect(policy).not.toContain('wss:');
    expect(policy).toContain('img-src data: blob:');
    expect(policy).toContain('connect-src data: blob:');
  });

  it('启用工坊美化规则时自动收紧为仅允许本地 data/blob（含纯正则 workshop-rule: 前缀）', () => {
    const pinia = createPinia();
    setActivePinia(pinia);
    const store = useBeautifierStore(pinia);
    store.userRules = [{ id: 'workshop-rule:proj-regex-only:r1', enabled: true } as never];
    expect(store.userRules).toHaveLength(1);
    const policy = buildBeautifierFrameCsp('allow', 'n1', { hardened: false });
    expect(policy).not.toContain('http:');
    expect(policy).not.toContain('https:');
    expect(policy).not.toContain('ws:');
    expect(policy).not.toContain('wss:');
  });
});

describe('W2-P1-10 / W2-P2-11 / W2-P3-5: turnHero 与 floorCharacters 兼容性修复', () => {
  it('turnHero 缺 user 时回退读 stat.主角.姓名，且不对素材匹配名做破坏性 trim', () => {
    const floor = {
      contentId: 'c1',
      text: '',
      input: '',
      raw: '',
      operations: [],
      runtime: {},
      stat: { 主角: { 姓名: '  白羽 ' } },
    } as unknown as Floor['data'];

    expect(turnHero(floor, (s) => s ?? '')).toMatchObject({ name: '  白羽 ' });
    expect(turnHero(floor, (s) => s ?? '', '  亚瑟 ')).toMatchObject({ name: '  亚瑟 ' });
  });

  it('floorCharacters 缺数量默认为 1、优先采用 stat.主角.姓名、并解析工坊启用角色定义', () => {
    const books: WorldBook[] = [
      {
        id: 'workshop:proj-1',
        name: '工坊角色包',
        partition: 'creative_workshop',
        builtIn: false,
        entries: [
          {
            uid: 'workshop.proj-1:char/lin',
            name: '林雾',
            content: [
              '<%# char-info-ejs-builder:start:v2 %>',
              '<%_',
              '{',
              '  const profile = { "characterName": "林雾", "avatarUrl": "https://example.invalid/lin.png", "gallery": [] };',
              '}',
              '_%>',
              '<%# char-info-ejs-builder:end:v2 %>',
              '年龄：19岁',
              '来自工坊的旅人。',
            ].join('\n'),
            enabled: true,
            key: ['林雾'],
            keysecondary: [],
            selectiveLogic: 0,
            order: 10,
            position: 0,
          },
        ],
      },
    ];
    const floor = {
      id: 'f1',
      saveId: 's1',
      parentId: null,
      index: 0,
      createdAt: 1,
      data: {
        contentId: 'c1',
        text: '',
        input: '',
        raw: '',
        operations: [],
        runtime: { kind: 'opening', meta: {} },
        stat: {
          世界: { 地点: '城门' },
          主角: {
            姓名: '改名后主角',
            背包: { 干粮: { 描述: '口粮' } },
          },
          关系列表: { 林雾: { 在场: true } },
        },
        creation: {
          name: '旧主角名',
          openingPrompt: '',
          persona: '',
          characters: [],
          disabledCharacters: [],
          extraEntries: [],
        },
      },
    } as unknown as Floor;

    const cast = floorCharacters(floor, floor.data.creation, books, {
      workshopEntries: [{ uid: 'workshop:proj-1', name: '工坊角色包', keys: [], order: 0 }],
    });
    expect(cast.player.name).toBe('改名后主角');
    expect(cast.player.inventory[0].quantity).toBe(1);
    const lin = cast.characters.find((c) => c.name === '林雾');
    expect(lin?.definition?.loreEntry).toBe('workshop.proj-1:char/lin');
    const creation = {
      ...floor.data.creation!,
      extraEntries: [{ uid: 'workshop:proj-1', name: '工坊角色包', keys: [], order: 0 }],
    };
    expect(floorCharacters(floor, creation, books).characters[1].definition?.name).toBe('林雾');
    expect(
      floorCharacters(floor, creation, books, { workshopEntries: [] }).characters[1].definition,
    ).toBeUndefined();
  });
});

describe('W2-P2-9: floorEventContext 接入地图包落位与 meta.pluginVariables', () => {
  it('按活跃地图包解析 placeKey 并合并 pluginVariables', () => {
    installMapPack({
      ...EMPTY_MAP_PACK,
      tiles: [
        {
          id: 1,
          name: '石桥镇',
          region: '北境',
          terrain: 'plains',
          neighbors: [],
          x: 0,
          y: 0,
          aliases: ['旧桥驿'],
        } as never,
      ],
    });
    const floor = {
      id: 'f1',
      saveId: 's1',
      parentId: null,
      index: 0,
      createdAt: 1,
      data: {
        contentId: 'c1',
        text: '',
        input: '',
        raw: '',
        operations: [],
        stat: {
          世界: { 时间: '488年-01月-10日-星期一-12:00', 地点: '北境-石桥镇-城南酒馆' },
          主角: { 等级: 3 },
        },
        runtime: {
          meta: { pluginVariables: { sys: { customFlag: 7 } } },
        },
      },
    } as unknown as Floor;

    const result = floorEventContext(floor);
    expect(result?.ctx.placeKey).toBe('石桥镇');
    expect((result?.ctx.variables as Record<string, any>)?.sys?.customFlag).toBe(7);
  });
});
