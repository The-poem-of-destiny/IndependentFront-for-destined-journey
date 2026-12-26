import { z } from 'zod';
import { asObject } from '../api/adapter-utils';
import type { JsonObject, LlmProtocol } from '../types/types-api';
import type { ToolDefinition } from '../types/types';

/** 此类工具只返回一个字符串。宿主既不查找也不执行同名函数。 */
const nonempty = z.string().refine((s) => !!s.trim());
const identifier = z
  .string()
  .regex(/^[A-Za-z_][\w-]{0,63}$/u)
  .refine((s) => !['__proto__', 'constructor', 'prototype'].includes(s));
export const outputToolSchema = z
  .object({
    name: identifier,
    description: nonempty,
    field: identifier,
    fieldDescription: nonempty,
    until: nonempty.optional(),
    bodyStarts: z.array(nonempty).max(32).optional(),
  })
  .strict();
export type OutputTool = z.infer<typeof outputToolSchema>;

export class OutputToolError extends Error {}

export function outputDefinition(spec: OutputTool, protocol: LlmProtocol): ToolDefinition {
  if (protocol === 'anthropic-messages' || !outputToolSchema.safeParse(spec).success)
    throw new OutputToolError('正文工具配置无效或当前协议不支持');
  const { name, description, field, fieldDescription } = spec;
  return {
    type: 'function',
    function: {
      name,
      description,
      parameters: {
        type: 'object',
        properties: { [field]: { type: 'string', description: fieldDescription } },
        required: [field],
      },
    },
  };
}

function invalid(): never {
  throw new OutputToolError('模型返回了未知工具或正文工具参数不完整');
}

/** 只增量解出目标字符串，跳过尚未收齐的转义和代理对。最终仍校验整个对象。 */
class ArgumentReader {
  private readonly source: string[] = [];
  private pending = '';
  private opened = false;
  private deferred = false;
  private closed = false;
  private jsonStarted = false;
  private jsonComplete = false;
  private jsonDepth = 0;
  private jsonInString = false;
  private jsonEscaped = false;
  private delivered = '';
  private name = '';
  private readonly head: RegExp;

  constructor(
    private readonly tool: OutputTool,
    private readonly emit: (text: string) => void,
  ) {
    this.head = new RegExp('^\\s*\\{\\s*"' + tool.field + '"\\s*:\\s*"', 'u');
  }

  get complete() {
    return this.jsonComplete;
  }

  private scanJson(chunk: string) {
    for (let i = 0; i < chunk.length; i++) {
      const c = chunk[i];
      if (this.jsonComplete) {
        if (!/\s/u.test(c)) {
          this.jsonComplete = false;
          this.jsonDepth = -1;
          return;
        }
        continue;
      }
      if (this.jsonInString) {
        if (this.jsonEscaped) this.jsonEscaped = false;
        else if (c === '\\') this.jsonEscaped = true;
        else if (c === '"') this.jsonInString = false;
        continue;
      }
      if (c === '"') {
        this.jsonInString = true;
      } else if (c === '{') {
        this.jsonStarted = true;
        this.jsonDepth++;
      } else if (c === '}') {
        this.jsonDepth--;
        if (this.jsonStarted && this.jsonDepth === 0) this.jsonComplete = true;
      }
    }
  }

  push(fn: JsonObject) {
    if (typeof fn.name === 'string' && !(this.name === this.tool.name && fn.name === this.name))
      this.name += fn.name;
    if (!this.tool.name.startsWith(this.name)) invalid();
    const args = fn.arguments;
    const chunk = args == null ? '' : typeof args === 'string' ? args : JSON.stringify(args);
    if (chunk) {
      this.source.push(chunk);
      this.scanJson(chunk);
    }
    if (this.closed || this.deferred) return;
    // 原始分片只在最终验证时合并。解码窗口仅保留未齐的字段头、转义或代理对。
    let input = this.pending + chunk;
    if (this.name !== this.tool.name) {
      if (input.length > 512) this.deferred = true;
      else this.pending = input;
      return;
    }
    if (!this.opened) {
      const match = this.head.exec(input);
      if (!match) {
        // 允许渠道添加其他字段；无法按预期顺序流式解码时，等对象完整再交付。
        if (input.length > 512) this.deferred = true;
        else this.pending = input;
        if (this.jsonComplete) {
          let value: unknown;
          try {
            value = JSON.parse(input)?.[this.tool.field];
          } catch {
            return;
          }
          if (typeof value !== 'string') invalid();
          this.closed = true;
          this.delivered = value;
          if (value) this.emit(value);
        }
        return;
      }
      this.opened = true;
      input = input.slice(match[0].length);
    }

    let end = 0;
    while (end < input.length) {
      const c = input[end];
      if (c === '"') {
        this.closed = true;
        break;
      }
      const width = c === '\\' ? (input[end + 1] === 'u' ? 6 : 2) : 1;
      if (end + width > input.length) break;
      end += width;
    }
    this.pending = this.closed ? '' : input.slice(end);
    if (!end) return;
    const encoded = input.slice(0, end);
    let decoded: string;
    try {
      decoded = JSON.parse('"' + encoded + '"');
    } catch {
      invalid();
    }
    const last = decoded.charCodeAt(decoded.length - 1);
    if (!this.closed && last >= 0xd800 && last <= 0xdbff) {
      decoded = decoded.slice(0, -1);
      this.pending = encoded.slice(/\\u[\da-f]{4}$/iu.test(encoded) ? -6 : -1) + this.pending;
    }
    this.delivered += decoded;
    if (decoded) this.emit(decoded);
  }

  finish() {
    let value: unknown;
    try {
      value = JSON.parse(this.source.join(''))?.[this.tool.field];
    } catch {
      invalid();
    }
    if (
      this.name !== this.tool.name ||
      typeof value !== 'string' ||
      !value.startsWith(this.delivered)
    )
      invalid();
    if (value.length > this.delivered.length) this.emit(value.slice(this.delivered.length));
  }
}

/** 一次请求只收一份工具文档。允许同一参数由多个网络帧组成。 */
export class OutputDocument {
  text = '';
  calls = 0;
  private held = '';
  private started = false;
  private suffix = '';
  private readonly suffixLength: number;
  private openai?: ArgumentReader;
  private index?: number;
  private partial?: (delta: string) => void;
  private until?: string;

  constructor(
    private readonly spec: OutputTool,
    private readonly emit: (text: string) => void,
  ) {
    this.until = spec.until;
    this.suffixLength = spec.bodyStarts?.reduce((n, mark) => Math.max(n, mark.length), 1) ?? 1;
  }

  private append(text: string, first = false) {
    if (!text) return;
    const prefix = this.held || this.suffix;
    if (first && prefix && !prefix.endsWith('\n') && !text.startsWith('\n')) text = '\n' + text;
    let chunk = this.held + text;
    this.held = '';
    if (!this.started && this.spec.bodyStarts?.length) {
      const window = this.suffix + chunk;
      let startIndex = -1;
      for (const mark of this.spec.bodyStarts) {
        const idx = window.indexOf(mark);
        if (idx >= 0 && (startIndex < 0 || idx < startIndex)) startIndex = idx;
      }
      if (startIndex >= 0) {
        this.started = true;
        // 非流式或整段分片中，正文起始标记前紧邻的提前结束标签同步剥离。
        if (this.until) {
          const offsetInChunk = startIndex - this.suffix.length;
          if (offsetInChunk > 0) {
            const before = chunk.slice(0, offsetInChunk);
            const trimmedBefore = before.trimEnd();
            if (trimmedBefore.endsWith(this.until)) {
              const stripped = trimmedBefore.slice(0, -this.until.length);
              chunk = stripped + chunk.slice(offsetInChunk);
            }
          }
        }
      } else if (this.until) {
        // 提前结束符和正文开标签可以同时跨帧。两者尚能配对时一起暂扣。
        const complete = chunk.lastIndexOf(this.until);
        const tail = chunk.slice(complete + this.until.length).trimStart();
        let pos =
          complete >= 0 && this.spec.bodyStarts.some((mark) => mark.startsWith(tail))
            ? complete
            : chunk.lastIndexOf(this.until[0]);
        if (pos >= 0 && (pos === complete || this.until.startsWith(chunk.slice(pos)))) {
          while (pos && /\s/u.test(chunk[pos - 1])) pos--;
          this.held = chunk.slice(pos);
          chunk = chunk.slice(0, pos);
        }
      }
    }
    if (chunk) {
      this.suffix = (this.suffix + chunk).slice(-this.suffixLength);
      this.text += chunk;
      this.emit(chunk);
    }
  }

  private beginCall() {
    if (this.calls) throw new OutputToolError('收到多次工具调用，已保留草稿');
    this.calls++;
    let first = true;
    return (text: string) => {
      if (!text) return;
      this.append(text, first);
      first = false;
    };
  }

  private openAiMessage(message: JsonObject, stream: boolean) {
    if (typeof message.content === 'string') this.append(message.content);
    if (!Array.isArray(message.tool_calls)) return;
    for (const [position, value] of message.tool_calls.entries()) {
      const call = asObject(value, 'tool');
      const fn = asObject(call.function, 'function');
      const index = call.index ?? (stream ? 0 : position);
      if (typeof index !== 'number' || !Number.isSafeInteger(index) || index < 0) invalid();
      const rawArgs = fn.arguments;
      const hasArgs =
        rawArgs != null && (typeof rawArgs === 'string' ? rawArgs.trim().length > 0 : true);
      const hasDifferentName =
        typeof fn.name === 'string' && !!fn.name && fn.name !== this.spec.name;
      if (
        this.openai &&
        (index !== this.index || (this.openai.complete && (hasArgs || hasDifferentName)))
      )
        throw new OutputToolError('收到多次工具调用，已保留草稿');
      this.index = index;
      this.openai ??= new ArgumentReader(this.spec, this.beginCall());
      this.openai.push(fn);
    }
  }

  private geminiPart(part: JsonObject) {
    if (part.thought === true) return;
    if (!part.functionCall) {
      if (typeof part.text === 'string') this.append(part.text);
      return;
    }
    const call = asObject(part.functionCall, 'functionCall');
    if (call.name !== this.spec.name && !(this.partial && !call.name)) invalid();
    const write = this.partial ?? this.beginCall();
    if (Array.isArray(call.partialArgs)) {
      for (const arg of call.partialArgs) {
        const { jsonPath, stringValue } = asObject(arg, 'partialArgs');
        const field = this.spec.field;
        if (
          typeof stringValue !== 'string' ||
          ![field, '.' + field, '$.' + field, '/' + field, '$["' + field + '"]'].includes(
            String(jsonPath),
          )
        )
          invalid();
        write(stringValue);
      }
      this.partial = call.willContinue === true ? write : undefined;
    } else if (this.partial && call.args === undefined && call.willContinue === false) {
      this.partial = undefined;
    } else {
      const value = asObject(call.args, 'args')[this.spec.field];
      if (this.partial || typeof value !== 'string') invalid();
      write(value);
    }
  }

  accept(value: JsonObject, protocol: LlmProtocol) {
    if (protocol === 'gemini') {
      const candidate = Array.isArray(value.candidates) ? value.candidates[0] : undefined;
      if (!candidate) return;
      const content = asObject(candidate, 'candidate').content;
      if (!content) return;
      const parts = asObject(content, 'content').parts;
      if (Array.isArray(parts)) for (const p of parts) this.geminiPart(asObject(p, 'part'));
    } else {
      const first = Array.isArray(value.choices) ? value.choices[0] : undefined;
      if (!first) return;
      const choice = asObject(first, 'choice');
      const message = choice.delta ?? choice.message;
      if (message) this.openAiMessage(asObject(message, 'message'), !!choice.delta);
    }
  }

  finish() {
    this.openai?.finish();
    if (this.partial) invalid();
    if (this.held) {
      this.text += this.held;
      this.emit(this.held);
      this.held = '';
    }
    if (this.text.trim() && this.calls && this.until) {
      const start = this.spec.bodyStarts?.reduce((first, mark) => {
        const index = this.text.indexOf(mark);
        return index < 0 ? first : Math.min(first, index);
      }, Infinity);
      if (!this.text.includes(this.until, start === Infinity ? 0 : start))
        throw new OutputToolError('正文工具未返回完整文档');
    }
  }
}
