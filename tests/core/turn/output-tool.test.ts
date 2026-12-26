import { afterEach, describe, expect, it, vi } from 'vitest';
import { OutputDocument } from '../../../src/core/turn/output-tool';
import {
  createTurnTransport,
  type OutputTool,
  type TurnRequest,
} from '../../../src/core/turn/transport';
import type { ApiEndpoint } from '../../../src/core/types/types';

const endpoint: ApiEndpoint = {
  id: 'local',
  name: '离线样本',
  provider: 'custom',
  defaultModel: 'gemini-3.8-flash',
  models: [],
  baseUrl: 'https://example.test/v1',
  apiKey: 'private-token',
  timeout: 30000,
  bodyOverrides: { temperature: 1.7, max_tokens: 1500 },
  bodyOmitPaths: ['/top_p'],
};

const tool: OutputTool = {
  name: 'return_note',
  description: '返回便笺',
  field: 'note',
  fieldDescription: '便笺正文',
  bodyStarts: ['<main>', '<page>'],
  until: '</end>',
};
const request: TurnRequest = {
  model: endpoint.defaultModel,
  provider: 'openai-chat',
  messages: [{ role: 'user', content: '写一张便笺' }],
  sampling: {
    endpointId: endpoint.id,
    temperature: 0.4,
    topP: 0.88,
    topK: 22,
    reasoningEffort: 'low',
    maxTokens: 128,
  },
  outputTool: tool,
  stream: false,
};

const send = createTurnTransport(endpoint);
const native = createTurnTransport({ ...endpoint, protocol: 'gemini' });
const signal = () => new AbortController().signal;
const frame = (data: unknown) => 'data: ' + JSON.stringify(data) + '\r\n\r\n';
const call = (args: unknown, name?: string, index = 0) => ({
  index,
  type: 'function',
  function: { name, arguments: args },
});
const final = (note: string, finish_reason = 'tool_calls') => ({
  id: 'msg-2',
  model: 'gemini-3.8-flash',
  choices: [
    {
      message: {
        role: 'assistant',
        content: null,
        reasoning_content: '不显示',
        tool_calls: [call(JSON.stringify({ note }), tool.name)],
      },
      finish_reason,
    },
  ],
  usage: { prompt_tokens: 10, completion_tokens: 4, total_tokens: 14 },
});
const sse = (args: unknown, name?: string, finish_reason?: string, index = 0) =>
  frame({ choices: [{ delta: { tool_calls: [call(args, name, index)] }, finish_reason }] });
const gemini = (parts: unknown[], finishReason?: string) => ({
  modelVersion: 'release-v3',
  responseId: 'job-1',
  candidates: [{ content: { role: 'model', parts }, finishReason }],
});
const partial = (stringValue: string, willContinue: boolean, name?: string) => ({
  functionCall: { name, partialArgs: [{ jsonPath: '$.note', stringValue }], willContinue },
});
function reply(...values: unknown[]) {
  const fetch = vi.fn();
  for (const value of values) {
    fetch.mockResolvedValueOnce(
      value instanceof Response
        ? value
        : typeof value === 'string'
          ? new Response(value, { headers: { 'content-type': 'text/event-stream' } })
          : Response.json(value),
    );
  }
  vi.stubGlobal('fetch', fetch);
  return fetch;
}

afterEach(() => vi.unstubAllGlobals());

describe('正文工具返回协议', () => {
  it('旧连接曾覆盖扩展请求字段时，按原摘要校验且不更改五项采样快照', async () => {
    const transport = createTurnTransport({
      ...endpoint,
      bodyOverrides: { reasoning_effort: 'low', top_k: 8 },
      bodyOmitPaths: [],
    });
    const req = {
      ...request,
      legacySource: true,
      outputTool: undefined,
      sampling: { endpointId: endpoint.id, maxTokens: 128 },
    };
    const wire = await transport.plan!(req);
    expect(wire.sampling).toEqual({
      temperature: 0.7,
      topP: 1,
      maxTokens: 128,
      frequencyPenalty: 0,
      presencePenalty: 0,
    });
    const fetch = reply({ choices: [{ message: { content: '旧回复' }, finish_reason: 'stop' }] });
    await transport({ ...req, wire }, signal(), vi.fn());
    expect(JSON.parse(fetch.mock.calls[0][1].body)).toMatchObject({
      top_k: 8,
      reasoning_effort: 'low',
    });
    expect((await transport.plan!({ ...req, legacySource: false })).fingerprint).not.toBe(
      wire.fingerprint,
    );
  });
  it('正文前的提前结束符在任意切分点都不计入正文完整性，完整内容按相同方式交付', () => {
    function read(chunks: string[]) {
      const received: string[] = [];
      const output = new OutputDocument(tool, (chunk) => received.push(chunk));
      chunks.forEach((chunk, index) =>
        output.accept(
          {
            candidates: [
              {
                content: {
                  parts: [
                    {
                      functionCall: {
                        name: tool.name,
                        partialArgs: [{ jsonPath: tool.field, stringValue: chunk }],
                        willContinue: index < chunks.length - 1,
                      },
                    },
                  ],
                },
              },
            ],
          },
          'gemini',
        ),
      );
      output.finish();
      return received.join('');
    }
    for (const preamble of ['计划</end><main>正文', '计划\n</end>\n<page>正文']) {
      expect(() => read([...preamble])).toThrow('完整文档');
      expect(read([...preamble, ...'</end>'])).toBe(preamble.replace(/<\/end>\s*/u, '') + '</end>');
      for (let i = 0; i <= preamble.length; i++) {
        const chunks = [preamble.slice(0, i), preamble.slice(i)];
        expect(() => read(chunks)).toThrow('完整文档');
        expect(read([...chunks, '</end>'])).toBe(preamble.replace(/<\/end>\s*/u, '') + '</end>');
      }
    }
  });

  it('长参数逐字符送达时，在结束帧前增量交付，不重复发出累计前缀', () => {
    const note = '便笺'.repeat(32000) + '<main>最后一行</end>';
    const chunks: string[] = [];
    const output = new OutputDocument(tool, (s) => chunks.push(s));
    const payload = JSON.stringify({ note });
    for (let i = 0; i < payload.length; i++) {
      output.accept(
        {
          choices: [
            {
              delta: {
                tool_calls: [{ function: { name: i ? '' : tool.name, arguments: payload[i] } }],
              },
            },
          ],
        },
        'openai-chat',
      );
    }
    expect(chunks.length).toBeGreaterThan(60000);
    expect(chunks.join('')).toBe(note);
    output.finish();
    expect(output.text).toBe(note);
  });
  it('连接的旧参数只在指定兼容重放时生效，工具参数和采样由预设声明', async () => {
    const fetch = reply(final('<main>便笺</end>'), final('<main>重放</end>'));
    const result = await send(request, signal(), vi.fn());
    const body = JSON.parse(fetch.mock.calls[0][1].body);
    expect(body).toMatchObject({
      model: endpoint.defaultModel,
      temperature: 0.4,
      max_tokens: 128,
      top_p: 0.88,
      top_k: 22,
      reasoning_effort: 'low',
      tool_choice: 'auto',
      tools: [
        {
          type: 'function',
          function: {
            name: tool.name,
            description: tool.description,
            parameters: {
              type: 'object',
              required: ['note'],
              properties: { note: { type: 'string', description: tool.fieldDescription } },
            },
          },
        },
      ],
    });
    expect(result).toMatchObject({
      raw: '<main>便笺</end>',
      metrics: {
        mainRequests: 1,
        toolCalls: 1,
        toolFallback: false,
        finishReason: 'stop',
        model: endpoint.defaultModel,
        responseId: 'msg-2',
        requests: [{ finishReason: 'tool_calls', toolCalls: 1 }],
        sampling: { maxTokens: 128, topK: 22, reasoningEffort: 'low' },
      },
    });
    expect(JSON.stringify(result)).not.toMatch(/不显示|private-token|便笺正文/u);
    await send({ ...request, legacySource: true }, signal(), vi.fn());
    const legacy = JSON.parse(fetch.mock.calls[1][1].body);
    expect(legacy).toMatchObject({ temperature: 1.7, max_tokens: 1500 });
    expect(legacy).not.toHaveProperty('top_p');
  });

  it('一次调用的逐字符流式参数能够还原转义、代理对和拆开的函数名', async () => {
    const arg = '{"note":"<page>甲\\n\\u4e59\\uD83D\\uDE80\\t\\"丙\\"\\\\尾\\n终</end>"}';
    const events =
      sse('', 'return_') +
      sse('', 'note') +
      arg
        .split('')
        .map((ch) => sse(ch))
        .join('') +
      frame({ choices: [{ delta: {}, finish_reason: 'tool_calls' }] }) +
      frame({
        usage: {
          completion_tokens: 88,
          prompt_tokens: 12,
          completion_tokens_details: { reasoning_tokens: 40 },
        },
      }) +
      'data: [DONE]\n\n';
    reply(events);
    const emit = vi.fn();
    const result = await send({ ...request, stream: true }, signal(), emit);
    expect(result.raw).toBe('<page>甲\n乙\uD83D\uDE80\t"丙"\\尾\n终</end>');
    const chunks = emit.mock.calls.map(([s]) => s);
    expect(chunks.join('')).toBe(result.raw);
    expect(chunks).toContain('\uD83D\uDE80');
    expect(result.metrics).toMatchObject({
      toolCalls: 1,
      mainRequests: 1,
      usage: { totalTokens: 100, reasoningTokens: 40 },
    });
  });

  it('原生协议接受增量参数和无名称延续帧，隐藏思考，按原生协议发送参数', async () => {
    const fetch = reply(
      frame({
        ...gemini([{ thought: true, text: '内部' }, partial('<ma', true, tool.name)]),
        usageMetadata: { promptTokenCount: 42 },
      }) +
        frame(gemini([partial('in>第一', true)])) +
        frame({
          ...gemini([partial('行</end>', false)], 'STOP'),
          usageMetadata: { candidatesTokenCount: 9 },
        }) +
        frame({ usageMetadata: { thoughtsTokenCount: 3, totalTokenCount: 54 } }),
    );
    const emit = vi.fn();
    const result = await native({ ...request, provider: 'gemini', stream: true }, signal(), emit);
    expect(JSON.parse(fetch.mock.calls[0][1].body)).toMatchObject({
      tools: [{ functionDeclarations: [{ name: tool.name, parameters: { required: ['note'] } }] }],
      toolConfig: { functionCallingConfig: { mode: 'AUTO' } },
      generationConfig: {
        maxOutputTokens: 128,
        temperature: 0.4,
        topK: 22,
        thinkingConfig: { thinkingLevel: 'LOW' },
      },
    });
    expect(emit.mock.calls).toEqual([['<ma'], ['in>第一'], ['行</end>']]);
    expect(result).toMatchObject({
      raw: '<main>第一行</end>',
      metrics: {
        toolCalls: 1,
        modelVersion: 'release-v3',
        responseId: 'job-1',
        usage: { outputTokens: 9, inputTokens: 42, totalTokens: 54, reasoningTokens: 3 },
      },
    });
  });

  it('请求流式但渠道改回整包 JSON，支持原生整段参数和兼容协议的 data 包装', async () => {
    reply(
      gemini([{ functionCall: { name: tool.name, args: { note: '<page>整段</end>' } } }], 'STOP'),
      { data: final('<main>包装</end>') },
    );
    expect(
      (await native({ ...request, stream: true, provider: 'gemini' }, signal(), vi.fn())).raw,
    ).toBe('<page>整段</end>');
    expect((await send({ ...request, stream: true }, signal(), vi.fn())).raw).toBe(
      '<main>包装</end>',
    );
  });

  it('工具为自动选择时仅收到普通回复也保留正文并标出降级', async () => {
    reply(frame({ choices: [{ delta: { content: '常规文本' }, finish_reason: 'stop' }] }));
    const emit = vi.fn();
    const result = await send({ ...request, stream: true }, signal(), emit);
    expect(result).toMatchObject({
      raw: '常规文本',
      metrics: { toolFallback: true, toolCalls: 0 },
    });
    expect(emit.mock.calls).toEqual([['常规文本']]);
  });

  it('文档提前结束标记跨块暂扣，后面继续时只发送最新完整结果', async () => {
    const body =
      sse('{"note":"计划\\n</e', tool.name) +
      sse('nd>') +
      sse('<page>正文</end>"}', undefined, 'tool_calls');
    const fetch = reply(body);
    const emit = vi.fn();
    const result = await send({ ...request, stream: true }, signal(), emit);
    expect(result.raw).toBe('计划\n<page>正文</end>');
    expect(emit.mock.calls.flat().join('')).toBe(result.raw);
    expect(fetch).toHaveBeenCalledOnce();
  });

  it('拒绝同次答复的第二个调用和不同索引的交错参数', async () => {
    const fetch = reply(
      sse('{"note":"<main>甲</end>"}', tool.name) + sse('{"note":"乙"}', tool.name, 'tool_calls'),
      sse('{"note":"<main>开始', tool.name) + sse('{"note":"乙"}', tool.name, 'tool_calls', 1),
    );
    for (let i = 0; i < 2; i++)
      await expect(send({ ...request, stream: true }, signal(), vi.fn())).rejects.toThrow(
        '多次工具调用',
      );
    expect(fetch).toHaveBeenCalledTimes(2);
  });
  it('原生 JSON 数组允许将结束原因和用量分别放到末尾帧，预填充按模型要求改为用户角色', async () => {
    const fetch = reply([
      gemini([{ functionCall: { name: tool.name, args: { note: '<main>正常</end>' } } }]),
      { candidates: [{ finishReason: 'STOP' }] },
      { usageMetadata: { promptTokenCount: 30, candidatesTokenCount: 7, totalTokenCount: 37 } },
    ]);
    const result = await native(
      {
        ...request,
        provider: 'gemini',
        messages: [...request.messages, { role: 'assistant', content: '预填充' }],
      },
      signal(),
      vi.fn(),
    );
    expect(result).toMatchObject({
      raw: '<main>正常</end>',
      metrics: { toolCalls: 1, usage: { totalTokens: 37 } },
    });
    expect(JSON.parse(fetch.mock.calls[0][1].body).contents.at(-1).role).toBe('user');
  });
});

describe('单次工具的请求与失败边界', () => {
  it('实际请求摘要校验正文标记、工具声明和上下文上限，不持久化明文', async () => {
    const fetch = reply();
    const wire = await send.plan!(request);
    expect(JSON.stringify(wire)).not.toContain(tool.description);
    for (const override of [
      { contextLimit: 3200 },
      { outputTool: { ...tool, bodyStarts: ['<other>'] } },
      { outputTool: { ...tool, description: '更改' } },
    ])
      await expect(send({ ...request, ...override, wire }, signal(), vi.fn())).rejects.toThrow(
        '请求已变化',
      );
    expect(fetch).not.toHaveBeenCalled();
  });
  it('租约过期和超窗均不发送请求', async () => {
    const fetch = reply();
    await expect(
      send(request, signal(), vi.fn(), () => {
        throw Error();
      }),
    ).rejects.toThrow('内容包已变化');
    await expect(send({ ...request, contextLimit: 1 }, signal(), vi.fn())).rejects.toThrow(
      '上下文上限',
    );
    expect(fetch).not.toHaveBeenCalled();
  });
  it('无论是提前截断、没有正文、缺少结束标签或上游失败，都不追加请求', async () => {
    const fetch = reply(
      final('未完成'),
      final('<main>未完成', 'length'),
      final(''),
      new Response('private-token', { status: 524 }),
    );
    for (const [i, reason] of ['完整文档', '截断', '空正文', 'HTTP 524'].entries()) {
      await expect(send(request, signal(), vi.fn())).rejects.toMatchObject({
        message: expect.stringContaining(reason),
        metrics: { mainRequests: 1 },
      });
      expect(fetch).toHaveBeenCalledTimes(i + 1);
    }
  });

  it('无工具授权、未知工具、畸形参数、残缺增量或协议错误，均不提交', async () => {
    const fetch = reply(
      final('<main>意外</end>'),
      sse('{"note":"秘密"}', 'other', 'tool_calls'),
      sse('{"note":"未闭合', tool.name, 'tool_calls'),
      sse('{"wrong":"不是正文"}', tool.name, 'tool_calls'),
      frame(gemini([partial('<page>半截', true, tool.name)], 'STOP')),
    );
    const emit = vi.fn();
    await expect(send({ ...request, outputTool: undefined }, signal(), emit)).rejects.toThrow(
      '未正常返回正文',
    );
    const req = { ...request, stream: true };
    await expect(send(req, signal(), emit)).rejects.toThrow('未知工具');
    expect(emit).not.toHaveBeenCalled();
    await expect(send(req, signal(), emit)).rejects.toThrow('不完整');
    expect(emit.mock.calls).toEqual([['未闭合']]);
    await expect(send(req, signal(), emit)).rejects.toThrow('不完整');
    await expect(native({ ...req, provider: 'gemini' }, signal(), emit)).rejects.toThrow('不完整');
    expect(fetch).toHaveBeenCalledTimes(5);
  });

  it('无效字段、额外请求指令和不支持的协议均在发送前拒绝', async () => {
    const fetch = reply();
    for (const outputTool of [
      { ...tool, field: '__proto__' },
      { ...tool, name: 'bad.name' },
      { ...tool, continuation: { prompt: '追加请求', maxRequests: 2 } },
    ])
      await expect(send({ ...request, outputTool }, signal(), vi.fn())).rejects.toThrow('配置无效');
    const other = createTurnTransport({ ...endpoint, protocol: 'anthropic-messages' });
    await expect(
      other({ ...request, provider: 'anthropic-messages' }, signal(), vi.fn()),
    ).rejects.toThrow('协议不支持');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('收到首个参数片段后取消，连接只调用一次', async () => {
    const fetch = reply(
      sse('{"note":"<main>开头', tool.name) + sse('下一段"}', undefined, 'tool_calls'),
    );
    const abort = new AbortController();
    const emit = vi.fn(() => abort.abort());
    await expect(send({ ...request, stream: true }, abort.signal, emit)).rejects.toMatchObject({
      name: 'AbortError',
    });
    expect(emit.mock.calls).toEqual([['<main>开头']]);
    expect(fetch).toHaveBeenCalledOnce();
  });
});
