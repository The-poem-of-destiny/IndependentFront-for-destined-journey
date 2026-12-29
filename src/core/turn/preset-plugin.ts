import type { TurnPresetPlugin } from '../types/types-content';
import { outputToolSchema } from './output-tool';
import type { MessagePiece, PromptPlugin, PromptTrace } from './prompt/types';

const object = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);

export function isPresetPlugin(value: unknown): value is TurnPresetPlugin {
  return (
    object(value) &&
    value.apiVersion === 1 &&
    typeof value.id === 'string' &&
    /^[a-z0-9][a-z0-9_.-]{0,79}$/.test(value.id) &&
    typeof value.version === 'string' &&
    !!value.version.trim() &&
    value.version.length <= 80 &&
    Array.isArray(value.modules) &&
    value.modules.length > 0 &&
    value.modules.length <= 8 &&
    value.modules.every((s) => typeof s === 'string' && !!s.trim()) &&
    value.modules.reduce((n, s) => n + s.length + 1, 0) <= 524288 &&
    (value.defaults === undefined || object(value.defaults))
  );
}

export type PresetHook =
  | 'accepts'
  | 'editor'
  | 'validate'
  | 'export'
  | 'compile'
  | 'assemble'
  | 'response'
  | 'summary'
  | 'summaryResult'
  | 'summaryHistory';

/**
 * 每次调用独立的 QuickJS 运行时。仅以 JSON 交换数据，没有宿主回调、模块加载器、网络、
 * DOM、存档或连接对象。受保护内容包卸载时无长期上下文、脚本缓存或独立安装副本。
 */
export async function runPresetPlugin(
  plugin: TurnPresetPlugin,
  hook: PresetHook,
  input: unknown,
): Promise<unknown> {
  if (!isPresetPlugin(plugin)) throw new Error('不支持的预设插件版本或模块格式');
  const payload = JSON.stringify({ hook, input, defaults: plugin.defaults ?? {} });
  if (payload.length > 12 * 1024 * 1024) throw new Error('预设插件输入过大，请缩短历史');
  const { getQuickJS } = await import('quickjs-emscripten');
  const runtime = (await getQuickJS()).newRuntime();
  runtime.setMemoryLimit(96 * 1024 * 1024);
  runtime.setMaxStackSize(1024 * 1024);
  const deadline = performance.now() + 1200;
  runtime.setInterruptHandler(() => performance.now() > deadline);
  try {
    const vm = runtime.newContext();
    try {
      const arg = vm.newString(payload);
      vm.setProp(vm.global, '__input', arg);
      arg.dispose();
      // 只对包清单中的模块求值。提示条目、扩展脚本和玩家输入始终是 JSON 字符串。
      const code =
        '"use strict";\n' +
        plugin.modules.join('\n;\n') +
        '\n;(() => { try { const value = presetMain(JSON.parse(__input));' +
        ' return JSON.stringify({value}); } catch(e) { return JSON.stringify({error:String(e.message).slice(0,180)}); } })()';
      const result = vm.evalCode(code, 'preset.js', { type: 'global' });
      if (result.error) {
        result.error.dispose();
        throw new Error('预设插件运行失败，请检查版本、时间或内存限制');
      }
      try {
        if (vm.typeof(result.value) !== 'string') throw new Error('插件未返回 JSON');
        const encoded = vm.getString(result.value);
        if (encoded.length > 12 * 1024 * 1024) throw new Error('预设插件返回内容过大');
        const resultData: unknown = JSON.parse(encoded);
        if (!object(resultData) || !Object.prototype.hasOwnProperty.call(resultData, 'value')) {
          const detail =
            object(resultData) && typeof resultData.error === 'string' ? resultData.error : '';
          throw new Error(
            '预设插件无法处理此次操作' + (detail ? ' · ' + detail.slice(0, 180) : ''),
          );
        }
        return resultData.value;
      } finally {
        result.value.dispose();
      }
    } finally {
      vm.dispose();
    }
  } finally {
    runtime.dispose();
  }
}

/** 只传回经过校验的消息与统计。工具计划在协议层再按能力白名单构造。 */
export async function assemblePluginMessages(
  plugin: PromptPlugin,
  pieces: MessagePiece[],
  trace: PromptTrace,
  user: string,
  limit: number,
  variables: Record<string, string>,
  fieldVariables: Record<string, Record<string, string>>,
  cached = false,
) {
  const result = await runPresetPlugin(plugin.definition, 'assemble', {
    pieces,
    options: plugin.options,
    seed: trace.seed,
    user,
    limit,
    variables,
    fieldVariables,
    ...(cached ? { generationMode: 'direct_cached' } : {}),
  });
  const allowed = new Set(pieces.flatMap((p) => p.ids));
  if (
    !object(result) ||
    !Array.isArray(result.pieces) ||
    !result.pieces.length ||
    !object(result.trace) ||
    typeof result.originalTokens !== 'number' ||
    !Number.isSafeInteger(result.originalTokens) ||
    result.originalTokens < 0
  )
    throw new Error('插件组装结果缺少消息或预算');
  const mapped = result.pieces.map((value: unknown) => {
    if (
      !object(value) ||
      !Array.isArray(value.ids) ||
      !value.ids.length ||
      !value.ids.every((id) => allowed.has(id)) ||
      typeof value.content !== 'string' ||
      (value.role !== 'user' && value.role !== 'assistant' && value.role !== 'system')
    )
      throw new Error('插件消息格式或来源无效');
    return {
      role: value.role,
      ids: value.ids as string[],
      content: value.content,
    } satisfies MessagePiece;
  });
  const strings = (v: unknown): string[] => {
    if (v === undefined) return [];
    if (
      !Array.isArray(v) ||
      v.length > 10000 ||
      !v.every((x) => typeof x === 'string' && x.length <= 512)
    )
      throw new Error('插件追踪信息无效');
    return v;
  };
  const t = result.trace;
  trace.reads.push(...strings(t.reads));
  if (t.random !== undefined) {
    if (
      !Array.isArray(t.random) ||
      !t.random.every(Number.isSafeInteger) ||
      t.random.length > 10000
    )
      throw new Error('插件随机记录无效');
    trace.random.push(...t.random);
  }
  if (object(t.filters))
    trace.filters = {
      summaries: strings(t.filters.summaries),
      filteredInputs: strings(t.filters.filteredInputs),
    };
  trace.omittedHistory = strings(t.omittedHistory);
  trace.omittedMessages = trace.omittedHistory.length;
  const tool = outputToolSchema.optional().safeParse(result.outputTool);
  if (!tool.success) throw new Error('预设声明了无效的正文工具');
  return {
    pieces: mapped,
    originalTokens: result.originalTokens,
    ...(tool.data ? { outputTool: tool.data } : {}),
  };
}
