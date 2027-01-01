import {
  parse,
  type BlockStatement,
  type Expression,
  type Program,
  type TemplateElement,
} from 'acorn';
import { escapeHtml } from '@engine/story/beautifier';
import { hasWorkshopValue } from '@engine/workshop/workshop-replacement';
import { workshopMarkup } from './workshop-markup';

interface Edit {
  start: number;
  end: number;
  code: string;
}

// 仅对应已安装 JS 模板中的插值位置。解析 HTML 和提取事件时从不接触实际运行值。
const slot = /\uE000(\d+)\uE001/g;
const attributeValue = String.raw`(v=>String(v).replace(/[&"<>\r]/g,c=>"&#"+c.charCodeAt(0)+";"))`;

/** 仅接受固定调用中独立的字符串参数。回调只读数据属性，绝不拼接实参作为代码。 */
function bindArguments(name: string, value: string) {
  let program;
  try {
    program = parse(value, { ecmaVersion: 'latest', allowReturnOutsideFunction: true });
  } catch {
    return;
  }
  if (program.body.length !== 1) return;
  const statement = program.body[0];
  const call =
    statement.type === 'ExpressionStatement'
      ? statement.expression
      : statement.type === 'ReturnStatement'
        ? statement.argument
        : null;
  if (call?.type !== 'CallExpression') return;
  let body = '',
    data = '',
    at = 0;
  const indices: number[] = [];
  for (const arg of call.arguments) {
    if (arg.type !== 'Literal' || typeof arg.value !== 'string') continue;
    const index = /^\uE000(\d+)\uE001$/.exec(arg.value)?.[1];
    if (!index) continue;
    indices.push(Number(index));
    body += value.slice(at, arg.start) + 'this.dataset.workshopArg' + index;
    data += ' data-workshop-arg' + index + '="' + arg.value + '"';
    at = arg.end;
  }
  body += value.slice(at);
  if (!indices.length || /[\uE000\uE001]/.test(body)) return;
  return { body, indices, markup: name + '="' + escapeHtml(body) + '"' + data };
}

function rawTemplatePart(text: string) {
  return JSON.stringify(text)
    .slice(1, -1)
    .replace(/`|\$\{/g, (s) => '\\' + s)
    .replace(/<\//g, '<\\/');
}

/**
 * 固定事件只有经作者代码写入 HTML 时才能登记。按同一语句块内的赋值寻找模板，
 * 不扫描示例字符串、注释、动态加载的代码或卡片收到的运行数据。
 */
export function collectWorkshopEvents(
  block: Program | BlockStatement,
  handlers: string[],
  parts: Map<TemplateElement, string>,
  edits: Edit[],
) {
  const bindings = new Map<string, Expression>();
  const seen = new Set<Expression>();
  function render(node: Expression) {
    if (seen.has(node) || handlers.length >= 64) return;
    seen.add(node);
    if (node.type === 'Identifier') {
      const target = bindings.get(node.name);
      if (target) render(target);
    } else if (node.type === 'ConditionalExpression') {
      render(node.consequent);
      render(node.alternate);
    } else if (node.type === 'LogicalExpression') {
      render(node.right);
    } else if (node.type === 'Literal' && typeof node.value === 'string') {
      if (/\bon[a-z]+\s*=/i.test(node.value))
        handlers.push(...workshopMarkup(node.value).handlers.slice(0, 64));
    } else if (node.type === 'TemplateLiteral') {
      let html = '';
      const { quasis, expressions } = node;
      for (const [i, part] of quasis.entries()) {
        const text = part.value.cooked;
        if (text == null || /[\uE000\uE001]|data-workshop-arg/i.test(text)) return;
        html += (i ? '\uE000' + (i - 1) + '\uE001' : '') + text;
      }
      const changes: Edit[] = [];
      const args = new Set<number>();
      const fixed: string[] = [];
      workshopMarkup(html, {
        text(value) {
          for (const marker of value.matchAll(slot)) {
            const child = expressions[Number(marker[1])];
            if (child) render(child);
          }
        },
        handler(name, value, start, end) {
          if (value.length > 2048 || hasWorkshopValue(value) || fixed.length >= 64) return;
          if (!value.includes('\uE000')) {
            fixed.push(value);
            return;
          }
          const event = bindArguments(name, value);
          if (!event) return;
          changes.push({ start, end, code: event.markup });
          for (const index of event.indices) args.add(index);
          fixed.push(event.body);
        },
      });
      if (changes.length) {
        let result = '',
          at = 0;
        for (const edit of changes.sort((a, b) => a.start - b.start)) {
          result += html.slice(at, edit.start) + edit.code;
          at = edit.end;
        }
        result += html.slice(at);
        const markers = [...result.matchAll(slot)];
        if (markers.length !== expressions.length || markers.some((m, i) => m[1] !== String(i)))
          return;
        const chunks = result.split(/\uE000\d+\uE001/);
        for (const [i, part] of quasis.entries()) {
          if (part.value.cooked !== chunks[i]) parts.set(part, rawTemplatePart(chunks[i]));
          if (!args.has(i)) continue;
          // 只改插值两端的分隔符，表达式本身仍由原有 AST 编译器转换并校验。
          const close = quasis[i + 1].start;
          edits.push(
            { start: part.end, end: part.end + 2, code: '$' + '{' + attributeValue + '((' },
            { start: close - 1, end: close, code: '))}' },
          );
        }
      }
      handlers.push(...fixed);
    }
  }
  for (const statement of block.body) {
    if (statement.type === 'VariableDeclaration') {
      for (const decl of statement.declarations) {
        if (decl.id.type === 'Identifier' && decl.init) bindings.set(decl.id.name, decl.init);
      }
    }
    if (statement.type !== 'ExpressionStatement') continue;
    const expr = statement.expression;
    if (expr.type === 'AssignmentExpression') {
      const target = expr.left;
      if (target.type === 'Identifier') bindings.set(target.name, expr.right);
      else if (
        target.type === 'MemberExpression' &&
        !target.computed &&
        target.property.type === 'Identifier' &&
        ['innerHTML', 'outerHTML'].includes(target.property.name)
      )
        render(expr.right);
    } else if (
      expr.type === 'CallExpression' &&
      expr.callee.type === 'MemberExpression' &&
      !expr.callee.computed &&
      expr.callee.property.type === 'Identifier' &&
      expr.callee.property.name === 'insertAdjacentHTML'
    ) {
      const html = expr.arguments[1];
      if (html && html.type !== 'SpreadElement') render(html);
    }
  }
}
