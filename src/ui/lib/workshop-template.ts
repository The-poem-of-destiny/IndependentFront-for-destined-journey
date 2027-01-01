import { parse, type AnyNode, type TemplateElement } from 'acorn';
import { hasWorkshopValue } from '@engine/workshop/workshop-replacement';
import { workshopMarkup } from './workshop-markup';
import { collectWorkshopEvents } from './workshop-template-events';
import {
  isWorkshopScriptReference,
  workshopModuleSource,
  workshopStaticImport,
} from './workshop-modules';
import {
  detectWorkshopLibraries,
  workshopGlobal,
  workshopImport,
  type WorkshopLibrary,
} from './workshop-libraries';

interface WorkshopTemplate {
  replacement: string;
  classic?: string;
  scripts: string[];
  handlers: string[];
  libraries: WorkshopLibrary[];
}

const cache = new Map<string, WorkshopTemplate>();
let cachedLength = 0;
const token = /\$(\$|&|[0-9]{1,2}|<[^>]+>)|\{\{(match|user)\}\}|<user>/gi;
const dataType = /^(?:text\/(?:plain|json)|application\/(?:[\w.-]+\+)?json)(?:\s*;|$)/i;

/** 只处理语法树中真实的字符串及模板静态片段。未加引号的表达式不能由消息拼装。 */
function stringParts(value: string, mode: 'string' | 'template' | 'data'): string | undefined {
  const parts: string[] = [];
  let start = 0;
  for (const item of value.matchAll(token)) {
    const key = item[1] ?? (item[2]?.toLowerCase() === 'match' ? '0' : 'user');
    if (key === '$') continue;
    // JS 的 .replace(..., '\\$&') 等转义代码需要保留原语义。
    if (mode !== 'data' && key === '&' && value[item.index - 1] === '\\') continue;
    const text = value.slice(start, item.index).replace(/\$\$/g, '$');
    const read = 'globalThis.__workshopCapture(' + JSON.stringify(key) + ')';
    if (mode === 'template') parts.push(text, '$' + '{' + read + '}');
    else parts.push(JSON.stringify(text), read);
    start = item.index + item[0].length;
  }
  if (!parts.length) return undefined;
  const tail = value.slice(start).replace(/\$\$/g, '$');
  if (mode === 'template') return parts.join('') + tail;
  return '(' + parts.concat(JSON.stringify(tail)).join('+') + ')';
}

/** 数据槽保持原生 script 节点。后续脚本同步读取前，只用固定代码向惰性类型写文本。 */
function dataInitializer(body: string) {
  const value = stringParts(body, 'data');
  if (!value) return;
  // 这里的表达式只含字符串拼接和槽位读取。静态字面量里的 HTML 也不能提前结束脚本。
  const expression = value.replace(/</g, '\\x3c').replace(/\{\{/g, '\\x7b{');
  return (
    '(()=>{const s=document.currentScript,d=s.previousElementSibling;' +
    'if(d instanceof HTMLScriptElement&&!d.hasAttribute("src")&&' +
    dataType +
    '.test(d.type.trim()))d.textContent=' +
    expression +
    ';s.remove()})();'
  );
}

function parseScript(source: string, module: boolean) {
  return parse(source, { ecmaVersion: 'latest', sourceType: module ? 'module' : 'script' });
}

function compileScript(
  body: string,
  module: boolean,
  libraries: Set<WorkshopLibrary>,
  captures = true,
  handlers?: string[],
) {
  // 外部文件未经过 ST 替换，打包代码里的 $1、$$ 与 JS .replace 占位符必须原样保留。
  const constant = (value: string) => (captures ? value.replace(/\$\$/g, '$') : value);
  const frameApi = /\biframe_events\b/.test(body);
  // 让 JS 按原作用域解析变量，再检查对象身份。局部的 top、parent 经常是作者自己的 DOM 节点。
  const parentView = (expression: string) =>
    'globalThis.__workshopParent(' + expression + (frameApi ? ',true)' : ')');
  let source = body.replace(/\r\n?/g, '\n');
  const edits: { start: number; end: number; code: string }[] = [];
  const parts = new Map<TemplateElement, string>();
  const hasHtmlEvents = captures && /\bon[a-z]+\s*=/i.test(body);
  const imports: string[] = [];
  let program;
  try {
    program = parseScript(source, module);
  } catch {
    // 旧导出器可能二次转义逻辑运算符。只在原稿不能解析、修正后可完整解析时采用。
    const repaired = source.replace(/&amp;&amp;/g, '&&');
    if (repaired === source) return;
    source = repaired;
    try {
      program = parseScript(source, module);
    } catch {
      return;
    }
  }
  let unsupported = false;
  function visit(node: AnyNode, constructorPath = false) {
    let code: string | undefined;
    if (hasHtmlEvents && handlers && (node.type === 'Program' || node.type === 'BlockStatement'))
      collectWorkshopEvents(node, handlers, parts, edits);
    if (
      node.type === 'ImportDeclaration' ||
      node.type === 'ExportAllDeclaration' ||
      (node.type === 'ExportNamedDeclaration' && node.source)
    ) {
      // 不沿外部模块的转发声明寻找新文件。顶层页面的转发只需要原声明的副作用。
      if (!node.source || (!captures && node.type !== 'ImportDeclaration')) {
        unsupported = true;
        return;
      }
      const binding = workshopStaticImport(
        node.type === 'ImportDeclaration'
          ? node
          : { source: node.source, attributes: node.attributes, specifiers: [] },
        libraries,
      );
      if (binding === undefined) {
        unsupported = true;
        return;
      }
      imports.push(binding);
      code = ';';
    } else if (node.type === 'ImportExpression') {
      const value =
        node.source.type === 'Literal'
          ? node.source.value
          : node.source.type === 'TemplateLiteral' && !node.source.expressions.length
            ? node.source.quasis[0].value.cooked
            : null;
      const lib = typeof value === 'string' && workshopImport(value);
      if (lib && !node.options) {
        libraries.add(lib);
        const base = workshopGlobal(lib);
        code = 'globalThis.Promise.resolve({...' + base + ',default:' + base + '})';
      } else
        edits.push({ start: node.start, end: node.start + 6, code: 'globalThis.__workshopImport' });
    } else if (captures && node.type === 'Literal' && typeof node.value === 'string') {
      code = stringParts(node.value, 'string');
    } else if (captures && node.type === 'TemplateElement') {
      const updated = parts.get(node);
      code = stringParts(updated ?? node.value.raw, 'template') ?? (updated && constant(updated));
    } else if (captures && node.type === 'Identifier' && hasWorkshopValue(node.name)) {
      unsupported = true;
    } else if (node.type === 'MemberExpression' && node.object.type === 'Identifier') {
      // 只把常见的父页 API 引用重定向到隔离帧自己的 DOM 和兼容接口。
      // new 必须作用于原成员（如 Event），不能把代理调用当作构造器。
      // 仅在构造器路径加括号，避免行首表达式被上一条省略分号的语句吞掉。
      const group = (value: string) => (constructorPath ? '(' + value + ')' : value);
      const name =
        !node.computed && node.property.type === 'Identifier'
          ? node.property.name
          : node.computed && node.property.type === 'Literal'
            ? node.property.value
            : undefined;
      if (
        ['window', 'globalThis', 'self'].includes(node.object.name) &&
        (name === 'parent' || name === 'top')
      )
        code = group(parentView(source.slice(node.start, node.end)));
      else if (frameApi && name === 'defaultView')
        code = group('globalThis.__workshopView(' + source.slice(node.start, node.end) + ')');
      else if (frameApi && node.object.name === 'window' && name === 'frameElement')
        code = 'globalThis.__workshopFrame';
      else if (['parent', 'top'].includes(node.object.name)) {
        edits.push({
          start: node.object.start,
          end: node.object.end,
          code: group(parentView(node.object.name)),
        });
      }
    }
    if (code !== undefined) {
      edits.push({ start: node.start, end: node.end, code });
      return;
    }
    for (const child of Object.values(node)) {
      if (Array.isArray(child)) {
        for (const part of child) if (part && typeof part.type === 'string') visit(part);
      } else if (child && typeof child === 'object' && typeof child.type === 'string')
        visit(
          child,
          (node.type === 'NewExpression' && node.callee === child) ||
            (constructorPath && node.type === 'MemberExpression' && node.object === child),
        );
    }
  }
  try {
    visit(program);
  } catch {
    return;
  }
  if (unsupported) return;
  edits.sort((a, b) => a.start - b.start);
  let result = '',
    at = 0;
  for (const edit of edits) {
    if (edit.start < at) continue;
    result += constant(source.slice(at, edit.start)) + edit.code;
    at = edit.end;
  }
  result += constant(source.slice(at));
  if (imports.length) result = imports.join('') + '\n' + result;
  // 残留在正则字面量、注释里的宏保持字面含义，避免正文展开改变已登记的脚本。
  if (captures)
    result = result.replace(
      /\{\{(?:match|user)\}\}|<user>/gi,
      (word) => (word[0] === '<' ? '\\x3c' : '\\x7b') + word.slice(1),
    );
  if (/<\/script\b/i.test(result)) return;
  if (edits.length || result !== source)
    try {
      parseScript(result, module);
    } catch {
      return;
    }
  detectWorkshopLibraries(result, libraries);
  return result;
}

/** 已安装模板中的内嵌静态 HTML 文档。只提取其固定脚本摘要，不在宿主解析或执行 HTML。 */
function embeddedDocuments(data: string) {
  const docs: string[] = [];
  if (data.length > 2_000_000) return docs;
  for (const chunk of data.match(/[A-Za-z0-9+/]{256,}={0,2}/g) ?? []) {
    if (docs.length >= 4) break;
    try {
      if (!/^\s*<(?:!doctype html|html\b)/i.test(atob(chunk.slice(0, 96)))) continue;
      docs.push(new TextDecoder().decode(Uint8Array.from(atob(chunk), (c) => c.charCodeAt(0))));
    } catch {
      /* 非 HTML 资源不作处理。 */
    }
  }
  return docs;
}

function initialLibraries(source: string) {
  const libraries = new Set<WorkshopLibrary>();
  if (/\bfa-(?:solid|regular)\b|\bfa[sr]\s+fa-[\w-]+/.test(source)) libraries.add('fontawesome');
  return libraries;
}

/** 转换只依赖已安装的原始替换串。授权、脚本摘要和运行时展开共用同一个结果。 */
function prepareTemplate(template: string, captures: boolean): WorkshopTemplate {
  const scripts = new Set<string>(),
    handlers = new Set<string>(),
    libraries = initialLibraries(template);
  const document = workshopMarkup(template);
  const collectHandlers = (items: string[]) => {
    for (const body of items) {
      if (
        handlers.size < 64 &&
        body.trim() &&
        (!captures || !hasWorkshopValue(body)) &&
        body.length <= 2048
      )
        handlers.add(body);
    }
  };
  function compileTag(node: (typeof document.scripts)[number]) {
    const { attrs, body, src } = node;
    const tag = template.slice(node.start, node.end);
    const type = node.type?.toLowerCase().trim();
    if (
      type &&
      type !== 'module' &&
      !/^(?:text|application)\/(?:javascript|ecmascript)$/.test(type)
    ) {
      if (src !== undefined) return tag;
      const dynamic = hasWorkshopValue(body);
      if (captures && dynamic && dataType.test(type)) return undefined;
      // 外部模板常用固定的 text/plain 携带独立 HTML 文档。JSON 只用于数据。
      if ((!dataType.test(type) || type.startsWith('text/plain')) && !dynamic)
        for (const doc of embeddedDocuments(body)) {
          const inner = workshopMarkup(doc);
          for (const m of inner.scripts) {
            if (
              m.src === undefined &&
              m.body.trim() &&
              scripts.size < 32 &&
              (!m.type ||
                m.type === 'module' ||
                /^(?:text|application)\/(?:javascript|ecmascript)$/i.test(m.type))
            ) {
              scripts.add(m.body.replace(/\r\n?/g, '\n'));
              detectWorkshopLibraries(m.body, libraries);
            }
          }
          collectHandlers(inner.handlers);
        }
      return tag;
    }
    if (src !== undefined) {
      const lib = workshopImport(src);
      if (lib) {
        libraries.add(lib);
        return '';
      }
      if (!captures || scripts.size >= 32 || !isWorkshopScriptReference(src)) return tag;
      const module = type === 'module';
      const code =
        (module ? 'await globalThis.__workshopImport(' : 'globalThis.__workshopScript?.(') +
        JSON.stringify(src) +
        ');';
      scripts.add(code);
      return (module ? '<script type="module">' : '<script>') + code + '</script>';
    }
    if (!body.trim() || scripts.size >= 32) return tag;
    const generated: string[] = [];
    const code = compileScript(body, type === 'module', libraries, captures, generated);
    if (!code) return tag;
    collectHandlers(generated);
    scripts.add(code);
    // 交给通用 JS replacement 展开时脚本仍是常量。只有 HTML 中的捕获槽位需要展开。
    return (
      '<script' + attrs + '>' + (captures ? code.replace(/\$/g, () => '$$') : code) + '</script>'
    );
  }
  let replacement = '',
    at = 0;
  collectHandlers(document.handlers);
  // 先登记作品本来的脚本和事件。纯数据文档不因此变成交互卡，也不挤占作者的脚本额度。
  const tags = document.scripts.map(compileTag);
  for (const [i, node] of document.scripts.entries()) {
    let tag = tags[i];
    if (tag === undefined) {
      tag = template.slice(node.start, node.end);
      const code = (scripts.size || handlers.size) && dataInitializer(node.body);
      if (code && (scripts.has(code) || scripts.size < 32)) {
        scripts.add(code);
        tag =
          '<script' +
          node.attrs +
          '></script><script>' +
          code.replace(/\$/g, () => '$$') +
          '</script>';
      }
    }
    replacement += template.slice(at, node.start) + tag;
    at = node.end;
  }
  replacement += template.slice(at);
  return { replacement, scripts: [...scripts], handlers: [...handlers], libraries: [...libraries] };
}

/** 外部文件是已固定指纹的独立文档。保留原生正则替换语义，禁止递归加载其他文件。 */
export function workshopDependencyTemplate(
  source: string,
  html: boolean,
  url?: string,
): WorkshopTemplate {
  if (html) return prepareTemplate(source, false);
  const libraries = initialLibraries(source);
  const code = compileScript(source, true, libraries, false);
  if (!url) {
    if (!code) throw new Error('工坊模块无法解析');
    return { replacement: code, scripts: [code], handlers: [], libraries: [...libraries] };
  }
  const classic = compileScript(source, false, libraries, false);
  if (!code && !classic) throw new Error('工坊模块无法解析或引用了未支持的依赖');
  const replacement = workshopModuleSource(
    code ?? 'globalThis.__workshopScript(' + JSON.stringify(url) + ');',
    url,
  );
  return {
    replacement,
    classic,
    scripts: classic ? [replacement, classic] : [replacement],
    handlers: [],
    libraries: [...libraries],
  };
}

export function workshopTemplate(template: string): WorkshopTemplate {
  const found = cache.get(template);
  if (found) return found;
  const plan = prepareTemplate(template, true);
  if (template.length <= 2_000_000) {
    while (cache.size >= 96 || cachedLength + template.length > 6_000_000) {
      const oldest = cache.keys().next().value;
      if (oldest === undefined) break;
      cache.delete(oldest);
      cachedLength -= oldest.length;
    }
    cache.set(template, plan);
    cachedLength += template.length;
  }
  return plan;
}
