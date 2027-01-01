import { parse, type AnyNode, type CallExpression } from 'acorn';
import { hasWorkshopValue } from '@engine/workshop/workshop-replacement';
import { workshopMarkup } from './workshop-markup';

const LIMIT = 2 * 1024 * 1024;
type Patch = { pattern: RegExp | string; text: string };

function literal(node: AnyNode | null | undefined) {
  return node?.type === 'Literal' && typeof node.value === 'string' ? node.value : undefined;
}

function receiver(node: AnyNode, key: string) {
  if (
    node.type === 'MemberExpression' &&
    !node.computed &&
    !node.optional &&
    node.property.type === 'Identifier' &&
    node.property.name === key &&
    node.object.type === 'Identifier'
  )
    return node.object.name;
}

function simpleFunction(node: AnyNode) {
  if (
    (node.type === 'FunctionExpression' || node.type === 'ArrowFunctionExpression') &&
    !node.async &&
    !node.generator &&
    !node.id &&
    node.params.length === 1 &&
    node.params[0].type === 'Identifier'
  ) {
    const body = node.body;
    if (body.type === 'BlockStatement' && body.body.length !== 1) return;
    return {
      param: node.params[0].name,
      body: body.type === 'BlockStatement' ? body.body[0] : body,
    };
  }
}

// 仅允许字面字符、简单正字符集和由非空白字符分隔的空白量词。
// 不允许可变起点、相邻量词、反向引用或分支，避免在宿主线程上执行任意正则。
function fixedPattern(node: AnyNode) {
  const value = literal(node);
  if (value && value.length <= 512 && !hasWorkshopValue(value)) return value;
  if (node.type !== 'Literal' || !('regex' in node) || !node.regex) return;
  const { pattern, flags } = node.regex;
  if (!pattern || pattern.length > 256 || /[^gi]/.test(flags)) return;
  const token = /\\s[*+]?|\\[\\^$.*+?()[\]{}|/]|\[[^\s\\[\]^-]{1,32}\]|[^\\^$.*+?()[\]{}|]/gy;
  let space = true;
  while (token.lastIndex < pattern.length) {
    const atom = token.exec(pattern)?.[0];
    if (!atom) return;
    const variable = atom.startsWith('\\s');
    if (variable && space) return;
    space = variable || /\s/.test(atom);
  }
  return new RegExp(pattern, flags);
}

function patches(node: AnyNode): Patch[] | undefined {
  const filter = simpleFunction(node);
  if (!filter) return;
  let expr: AnyNode | null | undefined =
    filter.body.type === 'ReturnStatement' ? filter.body.argument : filter.body;
  const result: Patch[] = [];
  while (expr?.type === 'CallExpression') {
    const { callee, arguments: args }: CallExpression = expr;
    if (
      expr.optional ||
      callee.type !== 'MemberExpression' ||
      callee.optional ||
      callee.computed ||
      callee.property.type !== 'Identifier' ||
      callee.property.name !== 'replace' ||
      args.length !== 2 ||
      result.length >= 8
    )
      return;
    const pattern = fixedPattern(args[0]);
    const text = literal(args[1]);
    if (
      !pattern ||
      text === undefined ||
      text.length > 8192 ||
      hasWorkshopValue(text) ||
      /\$[$'\x60]/.test(text)
    )
      return;
    result.unshift({ pattern, text });
    expr = callee.object;
  }
  if (expr?.type === 'Identifier' && expr.name === filter.param) return result;
}

function readFilter(node: AnyNode, constants: Map<string, string>, url: string) {
  const callback = simpleFunction(node);
  if (!callback || callback.body.type !== 'IfStatement' || callback.body.alternate) return;
  const { test, consequent } = callback.body;
  if (
    test.type !== 'BinaryExpression' ||
    test.operator !== '===' ||
    receiver(test.left, 'url') !== callback.param
  )
    return;
  const target =
    test.right.type === 'Identifier' && test.right.name !== callback.param
      ? constants.get(test.right.name)
      : literal(test.right);
  if (target !== url) return;
  const statement =
    consequent.type === 'BlockStatement' && consequent.body.length === 1
      ? consequent.body[0]
      : consequent;
  if (statement.type !== 'ExpressionStatement') return;
  const assignment = statement.expression;
  if (
    assignment.type === 'AssignmentExpression' &&
    assignment.operator === '=' &&
    receiver(assignment.left, 'dataFilter') === callback.param
  )
    return patches(assignment.right);
}

function findFilter(
  statements: readonly AnyNode[],
  url: string,
  nested = false,
): Patch[] | undefined {
  const constants = new Map<string, string>();
  for (const statement of statements) {
    if (statement.type === 'ReturnStatement' || statement.type === 'ThrowStatement') return;
    if (statement.type === 'VariableDeclaration') {
      for (const { id, init } of statement.declarations) {
        if (id.type !== 'Identifier' || id.name === '$' || id.name === 'jQuery') return;
        const value = literal(init);
        if (statement.kind === 'const' && value) constants.set(id.name, value);
      }
    }
    if (statement.type !== 'ExpressionStatement' || statement.expression.type !== 'CallExpression')
      continue;
    const { callee, arguments: args, optional } = statement.expression;
    if (optional) continue;
    if (
      !nested &&
      !args.length &&
      (callee.type === 'FunctionExpression' || callee.type === 'ArrowFunctionExpression') &&
      !callee.params.length &&
      !callee.async &&
      !callee.generator &&
      callee.body.type === 'BlockStatement'
    ) {
      const found = findFilter(callee.body.body, url, true);
      if (found) return found;
    }
    const name = receiver(callee, 'ajaxPrefilter');
    if ((name === '$' || name === 'jQuery') && args.length === 1)
      return readFilter(args[0], constants, url);
  }
}

function applyPatch(html: string, { pattern, text }: Patch) {
  if (typeof pattern === 'string' || !pattern.global) return html.replace(pattern, text);
  let result = '',
    cursor = 0,
    count = 0;
  for (const match of html.matchAll(pattern)) {
    if (++count > 1024 || match.index === undefined) return;
    result += html.slice(cursor, match.index) + text;
    if (result.length > LIMIT) return;
    cursor = match.index + match[0].length;
  }
  return result + html.slice(cursor);
}

/** 只在原始模板和已校验的入口副本上重放静态替换，不执行加载器，不修改缓存。 */
export function workshopPageFilter(template: string, url: string, html: string): string {
  if (
    template.length > 2_000_000 ||
    html.length > LIMIT ||
    !template.includes('ajaxPrefilter') ||
    template.indexOf('ajaxPrefilter') !== template.lastIndexOf('ajaxPrefilter') ||
    !/^https:\/\/[^\s?#]+\.html?$/i.test(url) ||
    hasWorkshopValue(url)
  )
    return html;
  try {
    for (const { src, type: rawType, body } of workshopMarkup(template).scripts) {
      const type = rawType?.trim().toLowerCase();
      if (
        src !== undefined ||
        !body.includes('ajaxPrefilter') ||
        (type &&
          type !== 'module' &&
          !/^(?:text|application)\/(?:javascript|ecmascript)$/.test(type))
      )
        continue;
      if (body.length > 128 * 1024 || hasWorkshopValue(body)) return html;
      const program = parse(body, {
        ecmaVersion: 'latest',
        sourceType: type === 'module' ? 'module' : 'script',
      });
      const chain = findFilter(program.body, url);
      if (!chain) return html;
      let result = html;
      for (const patch of chain) {
        const value = applyPatch(result, patch);
        if (value === undefined || value.length > LIMIT) return html;
        result = value;
      }
      return result;
    }
  } catch {
    // 不完整的模板不参与替换。
  }
  return html;
}
