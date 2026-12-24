import { describe, expect, it } from 'vitest';
import type { DebugAgentEntry, DebugTurnRecord } from '../../../src/core/types/types';
import {
  classifyAgentError,
  formatPlaytestAutoError,
  hashSaveKey,
  projectFloorTurnEnd,
  projectTurnEnd,
  scrubStack,
  scrubText,
} from '../../../src/core/playtest/playtest-projection';

const SENTINEL = 'SENTINEL-PROTECTED-LORE-91c2';

function entry(overrides: Partial<DebugAgentEntry> = {}): DebugAgentEntry {
  return {
    invocationId: 'inv-1',
    turnId: 'turn-1',
    agentId: 'story',
    label: `正文 ${SENTINEL}`,
    endpointId: 'src-1',
    endpointName: `我的私有端点 ${SENTINEL}`,
    baseUrl: `https://${SENTINEL}.internal/v1`,
    model: 'deepseek-chat',
    messages: [{ role: 'system', content: SENTINEL, reasoning_content: SENTINEL }],
    rawResponse: SENTINEL,
    reasoning: SENTINEL,
    tokensUsed: 1234.4,
    cacheHit: false,
    duration: 4567.8,
    startedAt: 1000,
    ...overrides,
  };
}

function turn(
  entries: DebugAgentEntry[],
  overrides: Partial<DebugTurnRecord> = {},
): DebugTurnRecord {
  return {
    id: 'turn-1',
    saveId: 'save-1',
    turn: 7,
    status: 'completed',
    startedAt: 1000,
    completedAt: 43000,
    entries,
    ...overrides,
  };
}

describe('projectTurnEnd', () => {
  it('只挑元数据字段：提示词、响应、端点名与地址一个字节都不出去', () => {
    const projected = projectTurnEnd(
      turn([
        entry(),
        entry({
          invocationId: 'inv-2',
          agentId: 'vars_update',
          error: `HTTP 503 from ${SENTINEL}`,
          providerRounds: [
            { round: 1, tokensUsed: 1, cacheHit: false, duration: 1, error: SENTINEL },
            { round: 2, tokensUsed: 1, cacheHit: false, duration: 1 },
          ],
        }),
      ]),
      () => 'openai-chat',
    );
    expect(JSON.stringify(projected)).not.toContain(SENTINEL);
    expect(projected).toEqual({
      kind: 'turn_end',
      turn: 7,
      status: 'completed',
      durationMs: 42000,
      storyContextV2: false,
      agents: [
        {
          agentId: 'story',
          protocol: 'openai-chat',
          model: 'deepseek-chat',
          durationMs: 4568,
          tokensUsed: 1234,
          rounds: 1,
          ok: true,
        },
        {
          agentId: 'vars_update',
          protocol: 'openai-chat',
          model: 'deepseek-chat',
          durationMs: 4568,
          tokensUsed: 1234,
          rounds: 2,
          ok: false,
          errorCode: 'http_5xx',
        },
      ],
    });
  });

  it('Story v2 回合与仍在运行的回合', () => {
    const v2 = projectTurnEnd(turn([], { storyContext: {} as never }), () => 'unknown');
    expect(v2.storyContextV2).toBe(true);
    const running = projectTurnEnd(
      turn([], { status: 'running', completedAt: undefined }),
      () => 'x',
    );
    expect(running).toMatchObject({ status: 'failed', durationMs: 0 });
  });
});

describe('projectFloorTurnEnd', () => {
  it('提取楼层主生成元数据并屏蔽正文与密钥，优先使用 metrics.model 与 totalTokens', () => {
    const projected = projectFloorTurnEnd({
      turn: 4,
      status: 'completed',
      durationMs: 3210.4,
      protocol: 'openai-chat',
      model: 'gpt-fallback',
      metrics: {
        mainRequests: 2,
        durationMs: 2890.6,
        model: 'gemini-2.5-pro',
        usage: { inputTokens: 1000, outputTokens: 500, totalTokens: 1520 },
        raw: SENTINEL,
      },
    });
    expect(JSON.stringify(projected)).not.toContain(SENTINEL);
    expect(projected).toEqual({
      kind: 'turn_end',
      turn: 4,
      status: 'completed',
      durationMs: 3210,
      storyContextV2: false,
      agents: [
        {
          agentId: 'direct_main',
          protocol: 'openai-chat',
          model: 'gemini-2.5-pro',
          durationMs: 2891,
          tokensUsed: 1520,
          rounds: 2,
          ok: true,
        },
      ],
    });
  });

  it('无 totalTokens 时累加 input/output，失败与取消正确归类并钳制异常数值', () => {
    const failed = projectFloorTurnEnd({
      turn: -3,
      status: 'failed',
      durationMs: -50,
      protocol: '',
      model: 'claude-sonnet-4',
      metrics: {
        usage: { inputTokens: 300, outputTokens: 120 },
        requests: [{}, {}, {}],
      },
      error: `HTTP 502 from https://${SENTINEL}.internal/v1`,
    });
    expect(JSON.stringify(failed)).not.toContain(SENTINEL);
    expect(failed).toEqual({
      kind: 'turn_end',
      turn: 0,
      status: 'failed',
      durationMs: 0,
      storyContextV2: false,
      agents: [
        {
          agentId: 'direct_main',
          protocol: 'unknown',
          model: 'claude-sonnet-4',
          durationMs: 0,
          tokensUsed: 420,
          rounds: 3,
          ok: false,
          errorCode: 'http_5xx',
        },
      ],
    });

    const cancelled = projectFloorTurnEnd({
      turn: 2,
      status: 'cancelled',
      durationMs: 800,
      protocol: 'gemini',
      model: 'gemini-2.5-flash',
    });
    expect(cancelled.agents[0]).toMatchObject({ ok: false, errorCode: 'aborted', rounds: 1 });
  });
});

describe('classifyAgentError', () => {
  it.each([
    ['The operation was aborted', 'aborted'],
    ['用户取消', 'aborted'],
    ['Request timed out after 120s', 'timeout'],
    ['HTTP 429 Too Many Requests', 'http_4xx'],
    ['status: 502 bad gateway', 'http_5xx'],
    ['Unexpected token < in JSON', 'parse'],
    ['something odd', 'other'],
  ])('%s → %s', (message, code) => {
    expect(classifyAgentError(message)).toBe(code);
  });
});

describe('scrubText / scrubStack', () => {
  it('剥密钥形态与 URL 主机，保留路径并截断', () => {
    const scrubbed = scrubText(
      'fetch https://my-private-llm.lan:8443/v1/chat failed, Bearer abc.def and sk-1234567890abcd',
      200,
    );
    expect(scrubbed).not.toContain('my-private-llm.lan');
    expect(scrubbed).not.toContain('abc.def');
    expect(scrubbed).not.toContain('sk-1234567890abcd');
    expect(scrubbed).toContain('/v1/chat');
    expect(scrubText('x'.repeat(50), 10)).toHaveLength(10);
  });
  it('栈只留前 8 帧', () => {
    const stack = [
      'Error: boom',
      ...Array.from(
        { length: 20 },
        (_, i) => `    at f${i} (http://localhost:5173/src/app/a.ts:${i}:1)`,
      ),
    ].join('\n');
    const scrubbed = scrubStack(stack);
    expect(scrubbed.split('\n')).toHaveLength(9);
    expect(scrubbed).not.toContain('localhost:5173');
    expect(scrubbed).toContain('/src/app/a.ts:0:1');
    expect(scrubStack(undefined)).toBe('');
  });

  it('剥离 URL 查询参数与片段，且自动报错不带业务文本或敏感查询值（PT-03）', () => {
    const scrubbed = scrubText(
      'GET https://llm.lan:8443/v1?key=PRIVATE_TEST_VALUE&token=TOK_1#SECRET_FRAG or /v1?key=PRIVATE_TEST_VALUE#FRAG2',
      300,
    );
    expect(scrubbed).not.toContain('PRIVATE_TEST_VALUE');
    expect(scrubbed).not.toContain('TOK_1');
    expect(scrubbed).not.toContain('SECRET_FRAG');
    expect(scrubbed).not.toContain('FRAG2');
    expect(scrubbed).toContain('/v1');

    const err = Object.assign(
      new SyntaxError(
        `解析失败：正文包含 "${SENTINEL}"，请求 https://api.internal/v1/chat?key=PRIVATE_TEST_VALUE#FRAG_9`,
      ),
      { code: 'ERR_PARSE_PAYLOAD', status: 502 },
    );
    const uiFramePath = ['/src', 'ui', 'lib', 'game-pipeline.ts'].join('/');
    err.stack = [
      `SyntaxError: 解析失败：正文包含 "${SENTINEL}"，请求 https://api.internal/v1/chat?key=PRIVATE_TEST_VALUE#FRAG_9`,
      `    at parseStory (https://play.example.com/src/core/story/parser.ts?key=PRIVATE_TEST_VALUE#FRAG_9:88:13)`,
      `    at async GamePipeline.run (http://localhost:5173${uiFramePath}?t=999:120:5)`,
    ].join('\n');

    const auto = formatPlaytestAutoError(err);
    expect(auto.message).toContain('SyntaxError [parse]');
    expect(auto.message).toContain('code=ERR_PARSE_PAYLOAD');
    expect(auto.message).toContain('status=502');
    expect(auto.message).toContain('/src/core/story/parser.ts:88:13');
    expect(auto.stack).toContain('/src/core/story/parser.ts:88:13');
    expect(auto.stack).toContain(`${uiFramePath}:120:5`);
    for (const secret of [SENTINEL, 'PRIVATE_TEST_VALUE', 'FRAG_9', 'api.internal']) {
      expect(auto.message).not.toContain(secret);
      expect(auto.stack).not.toContain(secret);
    }
  });
});

describe('hashSaveKey', () => {
  it('稳定的 12 位十六进制，不含原 id', async () => {
    const key = await hashSaveKey('save-abcdef');
    expect(key).toMatch(/^[0-9a-f]{12}$/);
    expect(await hashSaveKey('save-abcdef')).toBe(key);
    expect(await hashSaveKey('save-other')).not.toBe(key);
  });
});
