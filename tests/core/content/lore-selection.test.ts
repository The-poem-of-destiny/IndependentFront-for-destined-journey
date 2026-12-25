import { describe, it, expect, vi, afterEach } from 'vitest';
import { installMapPack, resetMapRuntime } from '../../../src/core/map/map-runtime';
import { EMPTY_MAP_PACK } from '../../../src/core/map/map-pack';
import type { AgentContext, LoreEntryMeta, WorldBook } from '../../../src/core/types/types';
import { createDefaultCharacterState } from '../../../src/core/types/types';
import { selectStoryLore, type LoreSelector } from '../../../src/core/content/lore-selection';
import { buildStoryContextV2Messages } from '../../../src/core/prompts/story-context-v2';
import { buildAgentMessagesAsync } from '../../../src/core/prompts/agent-templates';
import { getEntriesForAgent } from '../../../src/core/content/worldbook-loader';
import {
  createLoreReadContext,
  loreRecentText,
  summarizeRecallForLoreSelect,
  summarizeRecentMessagesForLoreSelect,
} from '../../../src/core/content/lore-activation';

// 中文显示名使用确定的 ASCII 测试 slug，英文 slug 保持可读。
const uid = (slug: string) =>
  `fixture:world_setting/${/^[a-z0-9_-]+$/.test(slug) ? slug : `u_${Buffer.from(slug).toString('hex')}`}`;
function book(items: Array<[string, LoreEntryMeta, string?]>): WorldBook {
  return {
    id: 'test',
    name: '合成资料',
    partition: 'world_setting',
    entries: items.map(([key, lore, content], i) => ({
      uid: uid(key),
      name: key,
      content: content ?? `正文:${key}`,
      enabled: true,
      order: i,
      position: 0,
      key: [],
      keysecondary: [],
      selectiveLogic: 0,
      extra: { lore: { audiences: ['story', 'lore_select'], ...lore } },
    })),
  };
}
function context(input = '交易'): AgentContext {
  const player = createDefaultCharacterState({ name: '旅人', type: 'player' });
  player.location = '国-城-港';
  return {
    userInput: input,
    characters: [player],
    history: [],
    worldBooks: [],
    variables: {},
    plotEvents: [],
    memories: [],
    agentOutputs: new Map(),
  };
}

describe('Story lore selection', () => {
  afterEach(resetMapRuntime);

  it('current place ancestry supplies region and read gates; same province keeps identical region bytes', async () => {
    installMapPack({
      ...EMPTY_MAP_PACK,
      countries: [
        { id: 'realm', name: 'Realm', color: [0, 0, 0], unclaimed: false, anchorTileId: 1 },
      ],
      midTiers: ['Vale', 'Ridge'].map((name, i) => ({
        id: name,
        name,
        countryId: 'realm',
        climateId: 'mild',
        anchorTileId: i + 1,
      })),
      tiles: ['TownA', 'TownB', 'TownC'].map((name, i) => ({
        id: i + 1,
        name,
        countryId: 'realm',
        midTierId: i === 2 ? 'Ridge' : 'Vale',
        terrain: 'plains',
        water: null,
        impassable: false,
        centroid: [i, 0],
        areaPx: 10,
      })),
    });
    const b = book([
      ['vale', { section: 'region', activation: { locations: ['Vale'] } }],
      ['ridge', { section: 'region', activation: { locations: ['Ridge'] } }],
      [
        'gated',
        {
          section: 'turn',
          required: true,
          activation: { readWhen: { any: [{ locations: ['Vale'] }] } },
        },
      ],
    ]);
    const ctx = context('讨论 Ridge');
    ctx.characters[0].location = 'Realm-TownA-Inn';
    const selector = async () => '{"keep":[],"extra":[]}';
    const first = await selectStoryLore([b], ctx, selector);
    expect(ctx.characters[0].location).toBe('Realm-TownA-Inn');
    expect(first.zones[3].map((r) => r.key)).toEqual([uid('vale')]);
    expect(first.zones[5].map((r) => r.key)).toContain(uid('gated'));
    ctx.characters[0].location = 'Realm-TownB-Gate';
    const same = await selectStoryLore([b], ctx, selector);
    expect(same.diagnostics.regionSnapshotKey).toBe(first.diagnostics.regionSnapshotKey);
    expect(same.zones[3]).toEqual(first.zones[3]);
    ctx.characters[0].location = 'Realm-TownC';
    const moved = await selectStoryLore([b], ctx, selector);
    expect(moved.zones[3].map((r) => r.key)).toEqual([uid('ridge')]);
    expect(moved.zones[5].map((r) => r.key)).not.toContain(uid('gated'));
    expect(moved.diagnostics.regionSnapshotKey).not.toBe(first.diagnostics.regionSnapshotKey);
    installMapPack({ ...EMPTY_MAP_PACK });
    expect((await selectStoryLore([b], ctx, selector)).zones[3]).toEqual([]);
  });
  it.each([
    [undefined, 2, false],
    [12, 10, true],
    [0, 0, false],
  ])(
    'history limit %s drives keyword gates and selector history together',
    async (limit, size, hit) => {
      const ctx = context('current input');
      ctx.loreHistoryMessages = limit;
      ctx.history = Array.from({ length: 10 }, (_, i) => ({
        id: String(i),
        role: i % 2 === 0 ? ('user' as const) : ('assistant' as const),
        content: i === 0 ? 'old harbor' : `message ${i}`,
        timestamp: i,
      }));
      ctx.history.push({ id: 'system', role: 'system', content: 'system secret', timestamp: 10 });
      const b = book([
        ['candidate', { section: 'turn', activation: { keywords: ['old harbor'] } }],
        [
          'gated',
          {
            section: 'turn',
            required: true,
            activation: { readWhen: { any: [{ keywords: ['old harbor'] }] } },
          },
        ],
      ]);
      const selector = vi.fn<LoreSelector>(async (messages) => {
        const parsed = JSON.parse(messages[1].content);
        const ref = parsed.candidateRefs?.[0] ?? 'C1';
        return JSON.stringify({ keep: [ref], extra: [] });
      });
      const result = await selectStoryLore([b], ctx, selector);
      const payload = JSON.parse(selector.mock.calls[0][0][1].content);

      expect(payload.recent).toHaveLength(size);
      expect(payload.recent).not.toContain('system secret');
      expect(result.diagnostics.candidateKeys).toEqual(hit ? [uid('candidate')] : []);
      expect(result.zones[5].map((r) => r.key)).toEqual(hit ? ['candidate', 'gated'].map(uid) : []);
      expect(createLoreReadContext(ctx).recentText.includes('old harbor')).toBe(hit);
      expect(loreRecentText(ctx)).toContain('current input');
    },
  );

  it('zero history still activates lore from the current input', async () => {
    const ctx = context('old harbor');
    ctx.loreHistoryMessages = 0;
    const result = await selectStoryLore(
      [book([['current', { section: 'turn', activation: { keywords: ['old harbor'] } }]])],
      ctx,
    );
    expect(result.diagnostics.candidateKeys).toEqual([uid('current')]);
  });

  it('P1-2: 无 extra.lore.section 的 constant=false 工坊关键词条目按关键词触发进候选，不退化为固定/必选全量注入', async () => {
    const workshopBook: WorldBook = {
      id: 'workshop:p1',
      name: '工坊扩展',
      partition: 'creative_workshop',
      builtIn: false,
      entries: [
        {
          uid: 'workshop.p1:creative_workshop/kw_static',
          name: '关键词静态条目',
          content: '湖畔秘密设定',
          enabled: true,
          order: 10,
          position: 4,
          key: ['/湖畔.*秘密/'],
          keysecondary: ['船'],
          selectiveLogic: 0,
          extra: {
            lore: { audiences: ['story', 'lore_select'] },
            workshop: {
              projectId: 'p1',
              projectName: '工坊扩展',
              sourceUid: 1,
              sourceComment: '关键词静态条目',
              constant: false,
              sourceHash: 'h1',
            },
          },
        },
        {
          uid: 'workshop.p1:creative_workshop/kw_dynamic',
          name: '关键词动态条目',
          content: '<% var x = 1; %>动态湖畔',
          enabled: true,
          order: 20,
          position: 4,
          key: ['湖畔'],
          keysecondary: [],
          selectiveLogic: 0,
          extra: {
            lore: { audiences: ['story', 'lore_select'] },
            workshop: {
              projectId: 'p1',
              projectName: '工坊扩展',
              sourceUid: 2,
              sourceComment: '关键词动态条目',
              constant: false,
              sourceHash: 'h2',
            },
          },
        },
      ],
    };

    const miss = await selectStoryLore([workshopBook], context('在城里散步'), undefined, {
      mode: 'local',
    });
    expect(miss.zones[1]).toEqual([]);
    expect(miss.diagnostics.requiredKeys).toEqual([]);
    expect(miss.diagnostics.candidateKeys).toEqual([]);

    const hit = await selectStoryLore(
      [workshopBook],
      context('前往湖畔的秘密渡口乘船'),
      undefined,
      {
        mode: 'local',
      },
    );
    expect(hit.zones[1]).toEqual([]);
    expect(hit.diagnostics.requiredKeys).toEqual([]);
    expect(hit.diagnostics.candidateKeys).toEqual([
      'workshop.p1:creative_workshop/kw_static',
      'workshop.p1:creative_workshop/kw_dynamic',
    ]);
  });

  it.each([
    ['realm central province-city', 'realm', true],
    ['realm-city-port district', 'port', true],
    ['realm-city', 'city', true],
    ['realm-city', 'remote', false],
    ['realm-city', 'city district', false],
    ['realm-city', 'realm-city', false],
    ['realm-city', '', false],
    ['', 'realm', false],
  ])(
    'location %s contains declaration %s: %s for both region and turn',
    async (location, declared, hits) => {
      const books = [
        book([
          ['region', { section: 'region', activation: { locations: [declared] } }],
          ['turn', { section: 'turn', activation: { locations: [declared] } }],
        ]),
      ];
      const ctx = context('neutral');
      ctx.characters[0].location = location;
      const result = await selectStoryLore(books, ctx);
      expect(result.zones[3].map((r) => r.key)).toEqual(hits ? [uid('region')] : []);
      expect(result.diagnostics.candidateKeys).toEqual(hits ? [uid('turn')] : []);
      expect(result.zones[5].map((r) => r.key)).toEqual(hits ? [uid('turn')] : []);
      const repeated = await selectStoryLore(books, ctx);
      expect(repeated.diagnostics.regionSnapshotKey).toBe(result.diagnostics.regionSnapshotKey);
    },
  );

  it('contained locations cannot bypass audiences, disabled entries, exclusions or dependencies', async () => {
    const activation = { locations: ['realm'] };
    const b = book([
      ['allowed', { section: 'region', activation }],
      ['unreadable', { section: 'region', activation, audiences: ['char_gen'] }],
      ['disabled', { section: 'region', activation }],
      ['excluded', { section: 'region', activation: { ...activation, excludeKeywords: ['stop'] } }],
      ['root', { section: 'turn', activation, dependsOn: [uid('unreadable')] }],
    ]);
    b.entries[2].enabled = false;
    const ctx = context('stop');
    ctx.characters[0].location = 'realm central province-city';
    const result = await selectStoryLore([b], ctx);
    expect(result.zones[3].map((r) => r.key)).toEqual([uid('allowed')]);
    expect(result.zones[5]).toEqual([]);
    expect(result.diagnostics.blockedDependencyKeys).toContain(uid('unreadable'));
  });

  it('budget drops optional dependency groups and recall before EJS but preserves mandatory lore and conversation', async () => {
    const books = [
      book([
        ['required', { section: 'turn', required: true }, 'mandatory'],
        ['dependency', { section: 'turn', activation: { keywords: ['other'] } }, 'd'.repeat(500)],
        [
          'optional',
          { section: 'turn', dependsOn: [uid('dependency')] },
          '<% throw new Error("budget body must never execute"); %>' + 'x'.repeat(1000),
        ],
      ]),
    ];
    const ctx = context();
    ctx.agentOutputs.set('memory_recall', 'r'.repeat(2000));
    ctx.history = [
      { id: 'u', role: 'user', content: 'original user', timestamp: 1 },
      { id: 'a', role: 'assistant', content: 'original story', timestamp: 2 },
    ];
    const result = await buildStoryContextV2Messages({
      ctx,
      configs: [],
      worldBooks: books,
      presets: [],
      windowTurns: 1,
      segments: [],
      archives: [],
      budgetChars: 1000,
    });
    const text = result.messages.map((m) => m.content).join('\n');
    expect(text).toContain('mandatory');
    expect(text).toContain('original user');
    expect(text).toContain('original story');
    expect(text).not.toContain('budget body');
    expect(text).not.toContain('相关回忆');
    expect(result.diagnostics.budgetDroppedLoreKeys).toEqual(['dependency', 'optional'].map(uid));
    expect(result.diagnostics.budgetDroppedRecall).toBe(true);
    expect(ctx.agentOutputs.get('memory_recall')).toHaveLength(2000);
  });
  it('local geography remains stable when distant places are mentioned; moving replaces it', async () => {
    const books = [
      book([
        ['city', { section: 'region', activation: { locations: ['港'] } }],
        ['remote', { section: 'region', activation: { locations: ['远城'], keywords: ['远城'] } }],
      ]),
    ];
    const first = await selectStoryLore(books, context());
    const discussed = await selectStoryLore(books, context('远城'));
    expect(first.zones[3].map((r) => r.key)).toEqual([uid('city')]);
    expect(discussed.diagnostics.regionSnapshotKey).toBe(first.diagnostics.regionSnapshotKey);
    expect(discussed.zones[5].map((r) => r.key)).toContain(uid('remote'));
    const moved = context();
    moved.characters[0].location = '国-远城';
    expect((await selectStoryLore(books, moved)).zones[3].map((r) => r.key)).toEqual([
      uid('remote'),
    ]);
    books[0].entries[0].content = '修订';
    expect((await selectStoryLore(books, context())).diagnostics.regionSnapshotKey).not.toBe(
      first.diagnostics.regionSnapshotKey,
    );
  });
  it('catalogues omit bodies and story-only entries; model cannot discard required dependencies or bypass exclusions', async () => {
    const books = [
      book([
        ['base', { section: 'fixed' }],
        ['must', { section: 'turn', required: true, dependsOn: [uid('base')] }],
        ['candidate', { section: 'turn' }, 'SECRET BODY'],
        ['private', { section: 'turn', audiences: ['story'] }],
        ['blocked', { section: 'turn', activation: { excludeKeywords: ['交易'] } }],
        ['extra', { section: 'turn', activation: { locations: ['远方'], keywords: ['旅行'] } }],
      ]),
    ];
    const selector = vi.fn(async (messages) => {
      const text = JSON.stringify(messages);
      expect(text).not.toContain('SECRET BODY');
      expect(text).not.toContain('private');
      expect(text).not.toContain('blocked');
      return '{"keep":[],"extra":["E1","C1","E99"],"reason":"test"}';
    });
    const result = await selectStoryLore(books, context(), selector);
    expect(result.zones[5].map((r) => r.key)).toEqual(['must', 'private', 'extra'].map(uid));
    expect(result.zones[1].map((r) => r.key)).toEqual([uid('base')]);
    expect(result.diagnostics.rejectedRefs).toEqual(['C1', 'E99']);
    expect(selector).toHaveBeenCalledTimes(1);
  });
  it('unavailable or malformed selector falls back to candidates; disabled dependencies block their roots', async () => {
    const books = [
      book([
        ['candidate', { section: 'turn' }],
        ['root', { section: 'turn', required: true, dependsOn: [uid('disabled')] }],
        ['disabled', { section: 'fixed' }],
      ]),
    ];
    books[0].entries[2].enabled = false;
    for (const selector of [
      undefined,
      async () => '{}',
      async () => {
        throw new Error('network');
      },
    ]) {
      const result = await selectStoryLore(books, context(), selector);
      expect(result.diagnostics.status).toBe('fallback');
      expect(result.zones[5].map((r) => r.key)).toEqual([uid('candidate')]);
      expect(result.diagnostics.blockedDependencyKeys).toEqual([uid('disabled')]);
    }
  });
  it('ranks relevant supplement metadata before the eighty-entry cap without reading bodies', async () => {
    const fillers: Array<[string, LoreEntryMeta, string?]> = Array.from({ length: 85 }, (_, i) => [
      `unrelated-${i}`,
      {
        section: 'turn',
        activation: { locations: [`other-place-${i}`], keywords: [`unused-${i}`] },
      },
      '秘密码头是渔船停靠处，正文中的匹配词不得影响目录排序',
    ]);
    const b = book([
      ...fillers,
      [
        '当前资料',
        {
          section: 'turn',
          summary: '秘密码头的泊位、渔船与船工',
          activation: { locations: ['other-dock'], keywords: ['disabled-trigger'] },
        },
        'BODY_MUST_STAY_PRIVATE',
      ],
      [
        'denied',
        {
          section: 'turn',
          summary: '秘密码头',
          activation: { locations: ['other-dock'], keywords: ['disabled-trigger'] },
          audiences: ['char_gen'],
        },
      ],
      [
        'disabled',
        {
          section: 'turn',
          summary: '秘密码头',
          activation: { locations: ['other-dock'], keywords: ['disabled-trigger'] },
        },
      ],
    ]);
    b.entries[b.entries.length - 1].enabled = false;
    const ctx = context('我去秘密码头寻找船工');
    ctx.characters[0].location = '城-东岸';
    const calls: unknown[] = [];
    const selector: LoreSelector = async (messages) => {
      const payload = JSON.parse(messages[1].content);
      calls.push(payload.catalog);
      expect(payload.catalog).toHaveLength(80);
      expect(payload.catalog[0]).toMatchObject({ ref: 'E1', name: '当前资料' });
      expect(JSON.stringify(messages)).not.toContain('BODY_MUST_STAY_PRIVATE');
      expect(payload.catalog.map((r: { name: string }) => r.name)).not.toContain('denied');
      expect(payload.catalog.map((r: { name: string }) => r.name)).not.toContain('disabled');
      return '{"keep":[],"extra":["E1"]}';
    };
    const result = await selectStoryLore([b], ctx, selector);
    await selectStoryLore([b], ctx, selector);
    expect(calls[1]).toEqual(calls[0]);
    expect(result.diagnostics.supplementKeys).toEqual([uid('当前资料')]);
    expect(result.zones[5].map((r) => r.key)).toEqual([uid('当前资料')]);
  });

  it('uses current input, location and bounded recent messages to rank supplements, preserving tie order', async () => {
    const b = book([
      ['无关一', { section: 'turn', activation: { locations: ['远方'], keywords: ['unused'] } }],
      ['无关二', { section: 'turn', activation: { locations: ['远方'], keywords: ['unused'] } }],
      [
        '旧线索',
        {
          section: 'turn',
          summary: '北岸矿井矿工',
          activation: { locations: ['远方'], keywords: ['unused'] },
        },
      ],
      [
        '当前位置',
        {
          section: 'turn',
          summary: '月湖码头',
          activation: { locations: ['远方'], keywords: ['unused'] },
        },
      ],
      [
        '当前问题',
        {
          section: 'turn',
          summary: '贷款抵押利率',
          activation: { locations: ['远方'], keywords: ['unused'] },
        },
      ],
    ]);
    const ctx = context('贷款抵押利率');
    ctx.characters[0].location = '月湖码头';
    ctx.history = [{ id: 'old', role: 'assistant', content: '北岸矿井矿工', timestamp: 1 }];
    const capture = async () => {
      let names: string[] = [];
      await selectStoryLore([b], ctx, async (messages) => {
        names = JSON.parse(messages[1].content).catalog.map((r: { name: string }) => r.name);
        return '{"keep":[],"extra":[]}';
      });
      return names;
    };
    expect(await capture()).toEqual(['当前问题', '当前位置', '旧线索', '无关一', '无关二']);
    ctx.loreHistoryMessages = 0;
    expect(await capture()).toEqual(['当前问题', '当前位置', '无关一', '无关二', '旧线索']);
    ctx.userInput = '';
    ctx.characters[0].location = '';
    expect(await capture()).toEqual(b.entries.map((r) => r.name));
  });

  it('asks the selector for necessary context rather than filling the supplement quota with nearby cities', async () => {
    let instruction = '';
    await selectStoryLore(
      [book([['candidate', { section: 'turn' }]])],
      context(),
      async (messages) => {
        instruction = messages[0].content;
        return '{"keep":[],"extra":[]}';
      },
    );
    expect(instruction).toContain('上限不是配额');
    expect(instruction).toContain('同国、相邻或可作备选');
    expect(instruction).toContain('明确目的地');
  });
  it('supplements are deduplicated, capped at fifteen; cycles and audiences cannot be bypassed', async () => {
    const keys = Array.from({ length: 16 }, (_, i) => `extra-${i + 1}`);
    const books = [
      book([
        ['a', { section: 'fixed', dependsOn: [uid('b')] }],
        ['b', { section: 'fixed', dependsOn: [uid('a')] }],
        ['unreadable', { section: 'fixed', audiences: ['char_gen'] }],
        ['root', { section: 'fixed', dependsOn: [uid('unreadable')] }],
        ...keys.map(
          (key) =>
            [
              key,
              { section: 'turn', activation: { locations: ['远方'], keywords: ['other'] } },
            ] as [string, LoreEntryMeta],
        ),
      ]),
    ];
    const result = await selectStoryLore(books, context(), async (messages) => {
      expect(messages[0].content).toContain('最多补充 15 个');
      return JSON.stringify({
        keep: [],
        extra: ['E1', 'E1', ...keys.map((_, i) => `E${i + 1}`), 'E99', 'C1'],
      });
    });
    expect(result.zones[1]).toEqual([]);
    expect(result.zones[5].map((r) => r.key)).toEqual(keys.slice(0, 15).map(uid));
    expect(result.diagnostics.supplementKeys).toEqual(keys.slice(0, 15).map(uid));
    expect(result.diagnostics.rejectedRefs).toEqual(['E99', 'C1']);
    expect(result.diagnostics.blockedDependencyKeys).toContain(uid('unreadable'));
  });

  it.each([0, 14, 15, 16])('retains up to fifteen of %i supplement roots', async (count) => {
    const keys = Array.from({ length: 16 }, (_, i) => `extra-${i + 1}`);
    const books = [
      book(
        keys.map((key) => [
          key,
          {
            section: 'turn',
            activation: { locations: ['远方'], keywords: ['other'] },
          },
        ]),
      ),
    ];
    const result = await selectStoryLore(books, context(), async () =>
      JSON.stringify({
        keep: [],
        extra: Array.from({ length: count }, (_, i) => `E${i + 1}`),
      }),
    );
    expect(result.diagnostics.supplementKeys).toEqual(keys.slice(0, Math.min(count, 15)).map(uid));
    expect(result.zones[5].map((r) => r.key)).toEqual(keys.slice(0, Math.min(count, 15)).map(uid));
  });
  it.each(['disabled', 'missing', 'audience', 'exclude', 'cycle'])(
    '实际双模式 EJS get/list/has 不得间接注入被 %s 拒绝的根',
    async (mode) => {
      const b = book([
        [
          'reader',
          { section: 'turn', required: true },
          '<%= lore.get("root") %>|<%= lore.has("root") %>|<%= JSON.stringify(lore.list("合成资料")) %>',
        ],
        ['root', { section: 'turn', dependsOn: [uid('dep')] }, 'ROOT_SHOULD_BE_BLOCKED'],
        ['dep', { section: 'turn' }, 'DEPENDENCY_SHOULD_BE_BLOCKED'],
      ]);
      if (mode === 'disabled') b.entries[2].enabled = false;
      if (mode === 'missing') b.entries.pop();
      if (mode === 'audience') b.entries[2].extra!.lore!.audiences = ['char_gen'];
      if (mode === 'exclude') b.entries[2].extra!.lore!.activation = { excludeKeywords: ['stop'] };
      if (mode === 'cycle') b.entries[2].extra!.lore!.dependsOn = [uid('root')];
      const ctx = context('stop');
      const selector = vi.fn(async (messages) => {
        expect(JSON.stringify(messages)).not.toContain('ROOT_SHOULD_BE_BLOCKED');
        return '{"keep":[],"extra":[]}';
      });
      const selected = await selectStoryLore([b], ctx, selector);
      expect(
        Object.values(selected.zones)
          .flat()
          .map((r) => r.key),
      ).toEqual([uid('reader')]);
      expect(selected.diagnostics.blockedDependencyKeys.length).toBeGreaterThan(0);
      expect(getEntriesForAgent('story', [b], 'stop').map((e) => e.name)).toEqual(['reader']);
      // 无合法候选无需网络；读取有效性并不以 selector 成功为前提。
      expect(selector).not.toHaveBeenCalled();
      const v2 = await buildStoryContextV2Messages({
        ctx: context('stop'),
        configs: [],
        worldBooks: [b],
        presets: [],
        windowTurns: 1,
        segments: [],
        archives: [],
      });
      const old = await buildAgentMessagesAsync(
        'story',
        context('stop'),
        [
          {
            agentId: 'story',
            enabled: true,
            apiEndpointId: '',
            model: '',
            temperature: 0.7,
            maxTokens: 4096,
            topP: 1,
            frequencyPenalty: 0,
            presencePenalty: 0,
            retryOnFail: false,
            timeout: 0,
            userId: '',
            promptTemplate: { fixedSystem: '', fixedExamples: '' },
          },
        ],
        [b],
      );
      for (const messages of [v2.messages, old!]) {
        const text = messages.map((m) => m.content).join('\n');
        expect(text).not.toContain('ROOT_SHOULD_BE_BLOCKED');
        expect(text).not.toContain('DEPENDENCY_SHOULD_BE_BLOCKED');
        expect(text).not.toContain('"root"');
        expect(text).toContain('false');
      }
    },
  );
  it('逐条诊断仅含稳定键与原因，覆盖权限/依赖/硬排除/选择器/有限补充', async () => {
    const result = await selectStoryLore(
      [
        book([
          ['fixed', { section: 'fixed' }],
          ['city', { section: 'region', activation: { locations: ['城'] } }],
          ['denied', { audiences: ['char_gen'] }],
          ['root', { dependsOn: [uid('denied')] }],
          ['excluded', { activation: { excludeKeywords: ['交易'] } }],
          ['candidate', { section: 'turn' }],
          [
            'supplement',
            { section: 'turn', activation: { locations: ['远方'], keywords: ['other'] } },
          ],
        ]),
      ],
      context(),
      async () => '{"keep":[],"extra":["E1"]}',
    );
    expect(result.diagnostics.decisions).toEqual(
      expect.arrayContaining([
        { key: uid('fixed'), reason: 'fixed', outcome: 'selected', zone: 1 },
        { key: uid('city'), reason: 'region-match', outcome: 'selected', zone: 3 },
        { key: uid('denied'), reason: 'not-readable', outcome: 'excluded' },
        { key: uid('root'), reason: 'dependency-not-readable', outcome: 'excluded' },
        { key: uid('excluded'), reason: 'hard-exclusion', outcome: 'excluded' },
        { key: uid('candidate'), reason: 'selector-not-selected', outcome: 'excluded' },
        { key: uid('supplement'), reason: 'limited-supplement', outcome: 'selected', zone: 5 },
      ]),
    );
    expect(JSON.stringify(result.diagnostics.decisions)).not.toContain('正文:');
  });
  it('selected namespaced EJS is evaluated once; omitted EJS never runs', async () => {
    const books = [
      book([
        ['fixed', { section: 'fixed' }],
        ['local', { section: 'region', activation: { locations: ['城'] } }],
        [
          'dynamic',
          { section: 'turn' },
          '<% vars.count = (vars.count || 0) + 1; %>value:<%= vars.count %>',
        ],
        ['omitted', { section: 'turn' }, '<% throw new Error("must not run"); %>'],
      ]),
    ];
    const result = await buildStoryContextV2Messages({
      ctx: context(),
      configs: [],
      worldBooks: books,
      presets: [],
      windowTurns: 1,
      segments: [],
      archives: [],
      selectLore: async () => '{"keep":["C1"],"extra":[]}',
    });
    const text = result.messages.map((m) => m.content).join('\n');
    expect(text).toContain('正文:fixed');
    expect(text).toContain('<区域资料>');
    expect(text).toContain('value:1');
    expect(text).not.toContain('must not run');
    expect(result.diagnostics.loreKeysByZone).toEqual({
      1: [uid('fixed')],
      3: [uid('local')],
      5: [uid('dynamic')],
    });
  });
});

it('direct local selection never calls a selector or inherits another agent permission', async () => {
  const books = [
    book([
      [
        'direct-rule',
        { audiences: ['direct_main'], section: 'turn', activation: { keywords: ['制作'] } },
      ],
      ['combat-only', { audiences: ['combat'], section: 'fixed' }],
      [
        'direct-blocked',
        { audiences: ['direct_main'], section: 'fixed', dependsOn: [uid('combat-only')] },
      ],
    ]),
  ];
  const selector = vi.fn();
  const selected = await selectStoryLore(books, context('制作'), selector, {
    agentId: 'direct_main',
    mode: 'local',
  });
  expect(selector).not.toHaveBeenCalled();
  expect(
    Object.values(selected.zones)
      .flat()
      .map((row) => row.key),
  ).toEqual([uid('direct-rule')]);
  expect(selected.diagnostics.blockedDependencyKeys).toContain(uid('combat-only'));
});

describe('CTX-06 资料选择压缩、稳定前缀与本地对照', () => {
  afterEach(resetMapRuntime);

  it('保留玩家动作条件，压缩冗长助手正文与回忆原文，仅携带事件名/概括/来源定位', async () => {
    const longAssistant =
      '<thinking>内部草稿</thinking><scene_image>插画提示词</scene_image>' +
      '<div>开场场景描写。</div>' +
      '铺垫描写。'.repeat(120) +
      '结尾柜台掌柜递来货单并提醒核对封蜡。';
    const recentCues = summarizeRecentMessagesForLoreSelect([
      { role: 'user', content: '我按约定条件验收十株草药并核对品相与截止时限，绝不提前结款。' },
      { role: 'assistant', content: longAssistant },
    ]);
    expect(recentCues).toHaveLength(2);
    expect(recentCues[0]).toContain('验收十株草药并核对品相与截止时限');
    expect(recentCues[1]).not.toContain('内部草稿');
    expect(recentCues[1]).not.toContain('插画提示词');
    expect(recentCues[1]).not.toContain('<div>');
    expect(recentCues[1]).toContain('开场场景描写');
    expect(recentCues[1]).toContain('核对封蜡');
    expect(recentCues[1].length).toBeLessThanOrEqual(240);

    const verboseRecall = [
      '以下是与本轮相关的过往记忆。摘要与档案是整理稿；涉及原话、约定、数字与期限时，以「原文」为准。',
      '',
      '【事件档案】药铺交割（成功完成）',
      '概括：旅人在南街药铺售出药剂并记下采集条件。',
      '起因：' + '详细起因正文。'.repeat(80),
      '经过：' + '详细经过对话。'.repeat(200),
      '结局：交易结清。',
      '约定：数量十株，带根不搓叶。',
      '影响：准备次日出城采集。',
      '〔第3回合〕来源定位：人物：旅人、掌柜｜地点：南街药铺｜主题：药剂、采集',
      '〔第3回合〕原文：',
      '玩家：按约定成交。',
      '正文：' + '大段历史原文。'.repeat(200),
    ].join('\n');
    const summary = summarizeRecallForLoreSelect(verboseRecall);
    expect(summary).toContain('【事件档案】药铺交割（成功完成）');
    expect(summary).toContain('概括：旅人在南街药铺售出药剂并记下采集条件。');
    expect(summary).toContain('来源定位：人物：旅人、掌柜｜地点：南街药铺｜主题：药剂、采集');
    expect(summary).not.toContain('详细经过对话');
    expect(summary).not.toContain('大段历史原文');
    expect(summary.length).toBeLessThan(300);
  });

  it('固定指令与稳定公共目录置前（system 稳定前缀），跨回合切换候选与地点时前缀逐字节一致且不突破权限或读取门', async () => {
    const b = book([
      [
        'industry-alchemy',
        {
          section: 'turn',
          summary: '药剂、药水与工坊认证规则',
          activation: { keywords: ['药剂', '药铺'] },
        },
      ],
      [
        'industry-gather',
        {
          section: 'turn',
          summary: '草药采集、货单交割与商队流通',
          activation: { keywords: ['采草', '货单', '卸货'] },
        },
      ],
      [
        'story-only-public',
        {
          section: 'turn',
          audiences: ['story'],
          summary: '仅 story 可见，不得泄露到公共目录',
          activation: { keywords: ['药剂'] },
        },
      ],
      [
        'readwhen-gated',
        {
          section: 'turn',
          summary: '受 readWhen 门控，不得进入静态公共目录',
          activation: { readWhen: { any: [{ keywords: ['限定节庆'] }] } },
        },
      ],
      [
        'excluded-public',
        {
          section: 'turn',
          summary: '受排除词门控，不得进入静态公共目录',
          activation: { keywords: ['药剂'], excludeKeywords: ['禁用'] },
        },
      ],
      [
        'city-south',
        {
          section: 'turn',
          summary: '南镇地理与集市',
          activation: { locations: ['南镇'], keywords: ['南镇'] },
        },
      ],
      [
        'city-north',
        {
          section: 'turn',
          summary: '北镇地理与驿站',
          activation: { locations: ['北镇'], keywords: ['北镇'] },
        },
      ],
    ]);

    const captured: Array<Array<{ role: 'system' | 'user'; content: string }>> = [];
    const selector: LoreSelector = async (messages) => {
      captured.push(messages);
      const user = JSON.parse(messages[1].content);
      return JSON.stringify({
        keep:
          user.candidateRefs ??
          user.catalog
            .filter((r: { ref: string }) => r.ref.startsWith('C'))
            .map((r: { ref: string }) => r.ref),
        extra: [],
      });
    };

    const turnA = context('我在药铺出售药剂');
    turnA.characters[0].location = '大陆-王国-南镇-集市';
    const resA = await selectStoryLore([b], turnA, selector);

    const turnB = context('我按货单卸货并准备出城采草');
    turnB.characters[0].location = '大陆-王国-北镇-驿站';
    const resB = await selectStoryLore([b], turnB, selector);

    // 固定指令 + 稳定公共目录位于 messages[0]，两回合之间即使候选翻转、地点变化也逐字节一致
    expect(captured[0][0].role).toBe('system');
    expect(captured[0][0].content).toBe(captured[1][0].content);
    expect(captured[0][0].content).toContain('<public_catalog>');
    expect(captured[0][0].content).toContain(`P:${uid('industry-alchemy')}`);
    expect(captured[0][0].content).toContain(`P:${uid('industry-gather')}`);
    // 顺序按稳定键确定性排列
    expect(captured[0][0].content.indexOf(`P:${uid('industry-alchemy')}`)).toBeLessThan(
      captured[0][0].content.indexOf(`P:${uid('industry-gather')}`),
    );
    // 绝不绕过 lore_select 权限、readWhen 与 excludeKeywords 门控，也不把地点条目塞进静态公共目录
    expect(captured[0][0].content).not.toContain('story-only-public');
    expect(captured[0][0].content).not.toContain('readwhen-gated');
    expect(captured[0][0].content).not.toContain('excluded-public');
    expect(captured[0][0].content).not.toContain('city-south');
    expect(captured[0][0].content).not.toContain('city-north');

    // 第 1 回合选中炼金 + 南镇 + story-only（不被目录隐藏丢失），第 2 回合选中采集 + 北镇
    expect(resA.zones[5].map((r) => r.key)).toEqual(
      expect.arrayContaining([
        uid('industry-alchemy'),
        uid('story-only-public'),
        uid('city-south'),
      ]),
    );
    expect(resB.zones[5].map((r) => r.key)).toEqual(
      expect.arrayContaining([uid('industry-gather'), uid('city-north')]),
    );
    expect(resA.diagnostics.selectorPrefixChars).toBe(captured[0][0].content.length);
    expect(resA.diagnostics.selectorDynamicChars).toBe(captured[0][1].content.length);
    expect(resA.diagnostics.selectorInputChars).toBe(
      captured[0][0].content.length + captured[0][1].content.length,
    );
    expect(resA.diagnostics.publicCatalogCount).toBe(2);
  });

  it('动态补充仅按具体本地地名段与召回摘要排序，不因同国名把无关城市顶进前排并标记跨城市过选', async () => {
    const unrelatedCities: Array<[string, LoreEntryMeta, string?]> = Array.from(
      { length: 20 },
      (_, i) => [
        `empire-town-${i + 1}`,
        {
          section: 'turn',
          summary: `大帝国-旁镇${i + 1}的集市与城防`,
          activation: { locations: [`旁镇${i + 1}`], keywords: [`旁镇${i + 1}`] },
        },
        `旁镇${i + 1}正文`.repeat(40),
      ],
    );
    const b = book([
      ...unrelatedCities,
      [
        'current-town',
        {
          section: 'turn',
          summary: '大帝国-风磨镇的仓房与交接',
          activation: { locations: ['风磨镇'], keywords: ['风磨镇'] },
        },
        '风磨镇正文'.repeat(20),
      ],
      [
        'recall-origin',
        {
          section: 'turn',
          summary: '大帝国-旧都账房与旧记录',
          activation: { locations: ['旧都'], keywords: ['旧都'] },
        },
        '旧都正文'.repeat(20),
      ],
    ]);

    const ctx = context('我抵达风磨镇外核对货箱并复查旧记录');
    ctx.characters[0].location = '大陆-大帝国-官道-风磨镇外';
    ctx.agentOutputs.set(
      'memory_recall',
      '【事件档案】旧都售药（成功完成）\n概括：曾在旧都药铺核账。',
    );

    // 1. 模拟跨城市过选（同时选中回忆提及的旧都 + 2 个未提及的同国旁镇）
    const modelRes = await selectStoryLore([b], ctx, async (messages) => {
      const user = JSON.parse(messages[1].content);
      // 回忆提及的旧都应排在无关旁镇前面
      const eNames = user.catalog
        .filter((r: { ref: string }) => r.ref.startsWith('E'))
        .map((r: { name: string }) => r.name);
      expect(eNames[0]).toBe('recall-origin');
      const eRefs = user.catalog
        .filter((r: { ref: string }) => r.ref.startsWith('E'))
        .slice(0, 3)
        .map((r: { ref: string }) => r.ref);
      return JSON.stringify({ keep: ['C1'], extra: eRefs });
    });

    // 旧都在回忆中出现，不计入跨城市过选；其余 2 个未提及旁镇计入 crossCitySupplementKeys
    expect(modelRes.diagnostics.supplementKeys).toHaveLength(3);
    expect(modelRes.diagnostics.crossCitySupplementKeys).toHaveLength(2);
    expect(modelRes.diagnostics.crossCitySupplementKeys).not.toContain(uid('recall-origin'));
    expect(modelRes.diagnostics.zone5LoreChars).toBeGreaterThan(0);

    // 2. 对照本地选择路径：零选择器输入、零跨城市过选，但也会漏掉仅出现在回忆中的旧都补充
    const localRes = await selectStoryLore([b], ctx, undefined, { mode: 'local' });
    expect(localRes.diagnostics.selectionMode).toBe('local');
    expect(localRes.diagnostics.selectorInputChars).toBe(0);
    expect(localRes.diagnostics.crossCitySupplementKeys).toEqual([]);
    expect(localRes.zones[5].map((r) => r.key)).toEqual([uid('current-town')]);
    expect(localRes.zones[5].map((r) => r.key)).not.toContain(uid('recall-origin'));
    expect(localRes.diagnostics.zone5LoreChars!).toBeLessThan(modelRes.diagnostics.zone5LoreChars!);
  });
});
