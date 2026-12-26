import { isPromptReference, promptReferences } from './rule-prompts';

type Runtime = Record<string, unknown>;
function record(value: unknown): value is Runtime {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

/** 归属由楼层记录决定，不能从导出或恢复时正在使用的包推断。 */
export function isProtectedTurnRuntime(runtime: Runtime): boolean {
  return (
    runtime.protectedContent === true ||
    (record(runtime.presetSnapshot) && runtime.presetSnapshot.protected === true)
  );
}

/** 仅传入已确认受保护的楼层。未改变时返回原对象，供迁移跳过重复写入。 */
export function scrubProtectedRuntime(runtime: Runtime): Runtime {
  let next = runtime;
  if (runtime.protectedContent !== true) next = { ...next, protectedContent: true };
  const { prompts, template } = runtime;
  if (Array.isArray(prompts) && !prompts.every(isPromptReference)) {
    next = { ...next, prompts: promptReferences(prompts) };
  }
  if (record(template)) {
    const { macros, locals } = template;
    const hasMacros = record(macros) && Object.keys(macros).length > 0;
    const hasLocals = record(locals) && Object.keys(locals).some((key) => key !== 'char_info');
    if (hasMacros || hasLocals) {
      next = {
        ...next,
        template: {
          ...template,
          ...(hasMacros ? { macros: {} } : {}),
          ...(hasLocals
            ? {
                locals: Object.prototype.hasOwnProperty.call(locals, 'char_info')
                  ? { char_info: locals.char_info }
                  : {},
              }
            : {}),
        },
      };
    }
  }
  return next;
}
