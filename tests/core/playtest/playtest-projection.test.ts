import { describe, expect, it } from 'vitest';
import type { DebugAgentEntry, DebugTurnRecord } from '../../../src/core/types/types';
import {
  classifyAgentError,
  hashSaveKey,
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
});

describe('hashSaveKey', () => {
  it('稳定的 12 位十六进制，不含原 id', async () => {
    const key = await hashSaveKey('save-abcdef');
    expect(key).toMatch(/^[0-9a-f]{12}$/);
    expect(await hashSaveKey('save-abcdef')).toBe(key);
    expect(await hashSaveKey('save-other')).not.toBe(key);
  });
});
