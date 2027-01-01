import {
  parse,
  tokenizer,
  type Identifier,
  type ImportDeclaration,
  type Literal,
  type Pattern,
} from 'acorn';
import { workshopGlobal, workshopImport, type WorkshopLibrary } from './workshop-libraries';

/** 只识别静态脚本地址的语法。能否下载由安装清单决定，执行时还须命中本规则已授权的文件。 */
export function isWorkshopScriptReference(value: string): boolean {
  return value.length <= 2048 && /^https:\/\/[a-z0-9.-]+\/[\p{L}\p{N}._~@/-]+\.m?js$/iu.test(value);
}

const nameOf = (node: Identifier | Literal) =>
  node.type === 'Identifier' ? node.name : String(node.value);

/** 一条静态声明只读一次模块。所有导入会被提升到正文之前。 */
export function workshopStaticImport(
  node: Pick<ImportDeclaration, 'source' | 'specifiers' | 'attributes'>,
  libraries: Set<WorkshopLibrary>,
): string | undefined {
  const url = String(node.source.value);
  const library = workshopImport(url);
  if (library) {
    libraries.add(library);
    return node.specifiers
      .map((spec) => {
        const name = spec.type === 'ImportSpecifier' ? nameOf(spec.imported) : 'default';
        return 'const ' + spec.local.name + '=' + workshopGlobal(library, name) + ';';
      })
      .join('');
  }
  if (!isWorkshopScriptReference(url) || node.attributes.length) return;
  const read = 'await globalThis.__workshopImport(' + JSON.stringify(url) + ')';
  if (!node.specifiers.length) return read + ';';
  const namespace = node.specifiers.find((spec) => spec.type === 'ImportNamespaceSpecifier');
  const fields = node.specifiers.flatMap((spec) => {
    if (spec.type === 'ImportNamespaceSpecifier') return [];
    const name = spec.type === 'ImportSpecifier' ? nameOf(spec.imported) : 'default';
    return ['[' + JSON.stringify(name) + ']:' + spec.local.name];
  });
  const binding = namespace ? 'const ' + namespace.local.name + '=' + read + ';' : '';
  return (
    binding +
    (fields.length
      ? 'const {' + fields.join(',') + '}=' + (namespace?.local.name ?? read) + ';'
      : '')
  );
}

function bindings(pattern: Pattern, add: (name: string) => void): void {
  switch (pattern.type) {
    case 'Identifier':
      return add(pattern.name);
    case 'RestElement':
      return bindings(pattern.argument, add);
    case 'AssignmentPattern':
      return bindings(pattern.left, add);
    case 'ArrayPattern':
      for (const item of pattern.elements) if (item) bindings(item, add);
      return;
    case 'ObjectPattern':
      for (const item of pattern.properties)
        bindings(item.type === 'RestElement' ? item.argument : item.value, add);
  }
}

/**
 * 在隔离页的内联 module 执行结束时交付命名空间。保留声明及其词法作用域，
 * 仅把没有本地名字的默认表达式绑定到唯一常量。文件内容不经过 ST 字符串替换。
 */
export function workshopModuleSource(source: string, url: string): string {
  if (!isWorkshopScriptReference(url)) throw new Error('无效的工坊模块地址');
  const options = { ecmaVersion: 'latest', sourceType: 'module' } as const;
  const exports: string[] = [];
  function add(local: string, name = local) {
    exports.push('get [' + JSON.stringify(name) + '](){return ' + local + '}');
  }
  let result = '',
    at = 0;
  for (const node of parse(source, options).body) {
    if (
      node.type === 'ExportAllDeclaration' ||
      (node.type === 'ExportNamedDeclaration' && node.source)
    )
      throw new Error('工坊依赖不支持再次转发其他模块');
    if (node.type !== 'ExportNamedDeclaration' && node.type !== 'ExportDefaultDeclaration')
      continue;
    result += source.slice(at, node.start);
    if (node.type === 'ExportNamedDeclaration') {
      const declaration = node.declaration;
      if (!declaration) {
        for (const spec of node.specifiers) add(nameOf(spec.local), nameOf(spec.exported));
        result += ';';
        at = node.end;
        continue;
      }
      if (declaration.type === 'VariableDeclaration') {
        for (const item of declaration.declarations) bindings(item.id, add);
      } else if (declaration.id) add(declaration.id.name);
      at = declaration.start;
    } else if (
      (node.declaration.type === 'FunctionDeclaration' ||
        node.declaration.type === 'ClassDeclaration') &&
      node.declaration.id
    ) {
      add(node.declaration.id.name, 'default');
      at = node.declaration.start;
    } else {
      const used = new Set(source.match(/__workshopDefault\d*/g));
      let name = '__workshopDefault';
      for (let i = 0; used.has(name); i++) name = '__workshopDefault' + i;
      // 只跳过 export 和 default 两个词。declaration.start 可能在表达式的左括号之后。
      const tokens = tokenizer(source.slice(node.start, node.end), options);
      tokens.getToken();
      const start = node.start + tokens.getToken().end;
      result += 'const ' + name + '=' + source.slice(start, node.end) + ';';
      at = node.end;
      add(name, 'default');
    }
  }
  const namespace = 'globalThis.Object.freeze({__proto__:null,' + exports.join(',') + '})';
  result +=
    source.slice(at) +
    '\n;globalThis.__workshopResolve(' +
    JSON.stringify(url) +
    ',' +
    namespace +
    ');';
  parse(result, options);
  return result;
}
