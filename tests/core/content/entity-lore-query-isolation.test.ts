/**
 * entity-lore-query-isolation.test.ts — P0-3 回归测试：
 * entity_gen 的 query_lore 工具按来源书归属执行自定义世界书信任隔离。
 */

import { afterEach, describe, expect, it } from 'vitest';
import type {
  AgentConfig,
  AgentContext,
  ApiEndpoint,
  EntityGenRequestMarker,
  WorldBook,
} from '../../../src/core/types/types';
import {
  ENTITY_LORE_QUERY_TOOL_NAME,
  executeEntityLoreQueryTool,
  filterEntityLoreForRequest,
} from '../../../src/core/content/entity-lore-filter';
import { installRuntimePack } from '../../../src/core/content/pack-runtime';
import { buildReadOnlyEjsContext } from '../../../src/core/prompts/agent-templates';
import { runEntityGenChain, type EntityGenDeps } from '../../../src/core/agents/entity-gen-agent';

afterEach(() => {
  installRuntimePack(undefined, false);
});

function makeContext(): AgentContext {
  return {
    characters: [
      {
        id: 'c-player',
        name: '林恩',
        type: 'player',
        location: '测试国-测试城',
        skills: [],
        inventory: [],
      } as never,
    ],
    worldBooks: [],
    plotEvents: [],
    memories: [],
    variables: { sys: {} },
    history: [],
    agentOutputs: new Map(),
    userInput: '锻造一把长剑',
    ejsSeed: 'secret-pass-seed-42',
  };
}

function makeEndpoint(): ApiEndpoint {
  return {
    id: 'ep-test',
    name: 'Test Endpoint',
    provider: 'openai',
    baseUrl: 'https://api.example.com/v1',
    apiKey: 'sk-test',
    defaultModel: 'test-model',
    models: ['test-model'],
    timeout: 30000,
  };
}

function makeEntityConfig(): AgentConfig {
  return {
    agentId: 'entity_gen',
    enabled: true,
    apiEndpointId: 'ep-test',
    model: 'test-model',
    temperature: 0.7,
    maxTokens: 2048,
    topP: 1,
    frequencyPenalty: 0,
    presencePenalty: 0,
    retryOnFail: false,
    timeout: 30000,
    userId: 'u-test',
    promptTemplate: { fixedSystem: '', fixedExamples: '' },
    systemPrompt: '你是实体生成代理。',
    toolsEnabled: true,
  };
}

function makeWorldBooks(): WorldBook[] {
  const officialBook: WorldBook = {
    id: 'official_faction_book',
    name: '官方受保护设定书',
    partition: 'faction',
    builtIn: true,
    entries: [
      {
        uid: 'fated:faction/secret_vault',
        name: '官方机密设定',
        content: '{{setvar::官方密匙::OFFICIAL_VAR_LEAK}}官方绝密正文_OFFICIAL_SECRET',
        enabled: true,
        key: ['官方机密'],
        keysecondary: [],
        selectiveLogic: 0,
        order: 10,
        position: 0,
        extra: { lore: { audiences: ['entity_gen'], section: 'turn' } },
      },
      {
        uid: 'fated:faction/official_probe',
        name: '官方只读探针',
        content:
          '官方读官方=<%- lore.get("官方机密设定") || "NONE" %>|官方读地理=<%- getLocalVar("runtime_geo_compact_data") ? "GEO_OK" : "NO_GEO" %>',
        enabled: true,
        key: ['官方只读探针'],
        keysecondary: [],
        selectiveLogic: 0,
        order: 11,
        position: 0,
        extra: { lore: { audiences: ['entity_gen'], section: 'turn' } },
      },
    ],
  };

  const workshopBook: WorldBook = {
    id: 'workshop:pack_1',
    name: '工坊扩展书',
    partition: 'creative_workshop',
    entries: [
      {
        uid: 'workshop.pack_1:creative_workshop/ws_secret',
        name: '工坊机密设定',
        content: '工坊绝密正文_WORKSHOP_SECRET',
        enabled: true,
        key: ['工坊机密'],
        keysecondary: [],
        selectiveLogic: 0,
        order: 20,
        position: 0,
        extra: {
          lore: { audiences: ['entity_gen'], section: 'turn' },
          workshop: {
            projectId: 'pack_1',
            projectName: '工坊包1',
            sourceUid: 101,
            sourceComment: '工坊机密设定',
            sourceHash: 'h-ws-1',
          },
        },
      },
    ],
  };

  const customBook: WorldBook = {
    id: 'user_custom_book',
    name: '玩家自定义书',
    partition: 'faction',
    entries: [
      {
        uid: 'user:faction/custom_friend',
        name: '自定义友邻设定',
        content: '自定义友邻正文_CUSTOM_OK',
        enabled: true,
        key: ['自定义友邻'],
        keysecondary: [],
        selectiveLogic: 0,
        order: 30,
        position: 0,
        extra: { lore: { audiences: ['entity_gen'], section: 'turn' } },
      },
      {
        uid: 'user:faction/custom_probe',
        name: '自定义越权探针',
        content:
          'LORE_OFF=<%- lore.get("官方机密设定") || "BLOCKED" %>|' +
          'LORE_WS=<%- lore.get("工坊机密设定") || "BLOCKED" %>|' +
          'LIST_OFF=<%- lore.list("官方受保护设定书").join(",") || "EMPTY" %>|' +
          'LIST_WS=<%- lore.list("工坊扩展书").join(",") || "EMPTY" %>|' +
          'GETWI_OFF=<%- (await getwi("官方受保护设定书", "官方机密设定")) || "BLOCKED" %>|' +
          'GETWI_WS=<%- (await getwi("工坊扩展书", "工坊机密设定")) || "BLOCKED" %>|' +
          'GEO=<%- getLocalVar("runtime_geo_compact_data") ? "LEAKED_GEO" : "NO_GEO" %>|' +
          'VAR={{getvar::官方密匙}}|' +
          'FRIEND=<%- lore.get("自定义友邻设定") || "NO_FRIEND" %>',
        enabled: true,
        key: ['自定义越权探针'],
        keysecondary: [],
        selectiveLogic: 0,
        order: 31,
        position: 0,
        extra: { lore: { audiences: ['entity_gen'], section: 'turn' } },
      },
    ],
  };

  return [officialBook, workshopBook, customBook];
}

describe('P0-3: entity_gen query_lore 自定义书 EJS 信任隔离', () => {
  it('runEntityGenChain 经 query_lore 查询自定义书条目时，隔离官方/工坊条目与地理种子，同时保留官方条目与自定义书间只读能力', async () => {
    const books = makeWorldBooks();
    installRuntimePack(
      {
        formatVersion: 1,
        packId: 'official-test',
        packVersion: '1.0.0',
        worldBooks: [books[0]],
      },
      true,
    );

    let customProbeResult: Record<string, any> | undefined;
    let officialProbeResult: Record<string, any> | undefined;

    const deps: EntityGenDeps = {
      clientFactory: () => ({
        chatWithTools: async (_req, executor) => {
          customProbeResult = await executor(ENTITY_LORE_QUERY_TOOL_NAME, {
            query: '自定义越权探针',
          });
          officialProbeResult = await executor(ENTITY_LORE_QUERY_TOOL_NAME, {
            query: '官方只读探针',
          });
          return {
            output:
              '<entity_result><equipment><equip slot="武器" name="铁剑">普通铁剑</equip></equipment></entity_result>',
            rawResponse: '',
            tokensUsed: 100,
            cacheHit: false,
            duration: 10,
          };
        },
      }),
    };

    const marker: EntityGenRequestMarker = {
      type: 'entity_gen_request',
      rawContent: '一把普通铁剑',
      bodyText: '一把普通铁剑',
      position: 0,
      attributes: { entityType: 'equipment', owner: '林恩' },
    };

    await runEntityGenChain(
      {
        saveId: 'save-p03',
        markers: [marker],
        context: makeContext(),
        endpoint: makeEndpoint(),
        configs: [makeEntityConfig()],
        worldBooks: books,
        presets: [],
      },
      deps,
    );

    expect(customProbeResult?.found).toBe(true);
    const customContent: string = customProbeResult!.matches[0].content;
    expect(customContent).toContain('LORE_OFF=BLOCKED');
    expect(customContent).toContain('LORE_WS=BLOCKED');
    expect(customContent).toContain('LIST_OFF=EMPTY');
    expect(customContent).toContain('LIST_WS=EMPTY');
    expect(customContent).toContain('GETWI_OFF=BLOCKED');
    expect(customContent).toContain('GETWI_WS=BLOCKED');
    expect(customContent).toContain('GEO=NO_GEO');
    expect(customContent).not.toContain('OFFICIAL_SECRET');
    expect(customContent).not.toContain('WORKSHOP_SECRET');
    expect(customContent).not.toContain('OFFICIAL_VAR_LEAK');
    // 自定义书内部合法互查保持可用
    expect(customContent).toContain('FRIEND=自定义友邻正文_CUSTOM_OK');

    // 官方书条目保持既有只读能力（含跨官方条目读取与地理种子）
    expect(officialProbeResult?.found).toBe(true);
    const officialContent: string = officialProbeResult!.matches[0].content;
    expect(officialContent).toContain('官方绝密正文_OFFICIAL_SECRET');
    expect(officialContent).toContain('官方读地理=GEO_OK');
  });

  it('直接调用 executeEntityLoreQueryTool 且未提供 customEjsContext 时，对自定义书条目按最小权限 fail-closed 隔离', async () => {
    const books = makeWorldBooks();
    installRuntimePack(
      {
        formatVersion: 1,
        packId: 'official-test',
        packVersion: '1.0.0',
        worldBooks: [books[0]],
      },
      true,
    );

    const filterRes = filterEntityLoreForRequest(books, {
      items: [{ entityType: 'equipment', owner: '林恩', bodyText: '普通铁剑' }],
    });
    const unisolatedEjs = buildReadOnlyEjsContext(
      'entity_gen',
      makeContext(),
      makeEntityConfig(),
      [makeEntityConfig()],
      books,
      books,
    );

    const res = await executeEntityLoreQueryTool(
      { query: '自定义越权探针' },
      filterRes.validEntries,
      { ejsContext: unisolatedEjs },
    );
    expect(res.found).toBe(true);
    const content = (res.matches as Array<{ content: string }>)[0].content;
    expect(content).toContain('LORE_OFF=BLOCKED');
    expect(content).toContain('LORE_WS=BLOCKED');
    expect(content).toContain('LIST_OFF=EMPTY');
    expect(content).toContain('GETWI_OFF=BLOCKED');
    expect(content).toContain('GEO=NO_GEO');
    expect(content).not.toContain('OFFICIAL_SECRET');
    expect(content).not.toContain('WORKSHOP_SECRET');
    expect(content).not.toContain('OFFICIAL_VAR_LEAK');
  });
});
