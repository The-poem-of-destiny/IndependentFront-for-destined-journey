import { parse, type AnyNode, type ObjectExpression } from 'acorn';
import JSON5 from 'json5';
import { isSyncableRemoteUrl } from './remote-asset-sync';
import { workshopMarkup } from './workshop-markup';
import { workshopImport } from './workshop-libraries';

const MAX_URLS = 8;
const MAX_BYTES = 2 * 1024 * 1024;
const TIMEOUT_MS = 15_000;

function allowed(url: string, data = false): boolean {
  if (
    url.length > 2048 ||
    !/^https:\/\/[a-z0-9.-]+\/[\p{L}\p{N}._~@/-]+$/iu.test(url) ||
    !(data ? /\.json$/i : /\.(?:html?|m?js)$/i).test(url) ||
    /\/\.{1,2}\//.test(url) ||
    !isSyncableRemoteUrl(url) ||
    workshopImport(url)
  )
    return false;
  const { hostname, origin } = new URL(url);
  return (
    origin !== globalThis.location?.origin &&
    hostname.split('.').every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label)) &&
    /\.[a-z][a-z\d-]*$/i.test(hostname) &&
    !/\.(?:local|lan|internal|home\.arpa)$/i.test(hostname)
  );
}

type Add = (url: string | undefined, kind: 'html' | 'js') => void;
type Scope = Map<string, string | string[] | undefined>;

function literal(node: AnyNode | null | undefined): string | undefined {
  if (node?.type === 'Literal' && typeof node.value === 'string') return node.value;
  if (node?.type === 'TemplateLiteral' && !node.expressions.length)
    return node.quasis[0].value.cooked ?? undefined;
}

function fixed(node: AnyNode | undefined, scope: Scope) {
  const value = node?.type === 'Identifier' ? scope.get(node.name) : literal(node);
  return typeof value === 'string' && value.length <= 2048 ? value : undefined;
}

function versioned(pattern?: string, version?: string) {
  if (pattern && version && /^[\w.-]{1,64}$/.test(version))
    return pattern.replace('{version}', version);
}

/** 只展开固定字符串的版本占位，不调用模板中的方法。 */
function entry(node: AnyNode | undefined, scope: Scope) {
  if (node?.type !== 'CallExpression') return fixed(node, scope);
  const { callee, arguments: args } = node;
  if (
    callee.type === 'MemberExpression' &&
    !callee.computed &&
    callee.property.type === 'Identifier' &&
    callee.property.name === 'replace' &&
    args.length === 2 &&
    literal(args[0]) === '{version}'
  )
    return versioned(fixed(callee.object, scope), fixed(args[1], scope));
}

/** 只在声明处解析一次镜像根目录。忽略用户变量、偏好镜像及回退版本。 */
function fixedRoots(config: ObjectExpression) {
  let roots, version;
  for (const prop of config.properties) {
    if (prop.type !== 'Property' || prop.computed || prop.kind !== 'init') return;
    const key = prop.key.type === 'Identifier' ? prop.key.name : literal(prop.key);
    if (key === 'roots') roots = prop.value;
    if (key === 'version') version = literal(prop.value);
  }
  if (roots?.type !== 'ArrayExpression' || roots.elements.length > MAX_URLS) return;
  const result: string[] = [];
  for (const item of roots.elements) {
    const root = versioned(literal(item), version);
    if (root && root.length <= 2048) result.push(root.replace(/\/$/, ''));
  }
  return result;
}

function collectScript(body: string, module: boolean, add: Add) {
  function visit(node: AnyNode, scope: Scope) {
    if (node.type === 'BlockStatement') scope = new Map(scope);
    if (
      node.type === 'ArrowFunctionExpression' ||
      node.type === 'FunctionDeclaration' ||
      node.type === 'FunctionExpression'
    )
      scope = new Map();
    if (node.type === 'VariableDeclaration') {
      for (const { id, init } of node.declarations) {
        if (id.type === 'Identifier')
          scope.set(
            id.name,
            init?.type === 'ObjectExpression'
              ? fixedRoots(init)
              : node.kind === 'const'
                ? literal(init)
                : undefined,
          );
      }
    } else if (node.type === 'AssignmentExpression' && node.left.type === 'Identifier') {
      scope.delete(node.left.name);
    } else if (
      node.type === 'ImportDeclaration' ||
      node.type === 'ExportAllDeclaration' ||
      node.type === 'ExportNamedDeclaration'
    ) {
      add(literal(node.source), 'js');
    } else if (node.type === 'ImportExpression') {
      add(entry(node.source, scope), 'js');
    } else if (node.type === 'CallExpression') {
      const { callee, arguments: args } = node;
      if (
        callee.type === 'MemberExpression' &&
        !callee.computed &&
        callee.property.type === 'Identifier' &&
        callee.property.name === 'load' &&
        callee.object.type === 'CallExpression' &&
        callee.object.callee.type === 'Identifier' &&
        ['$', 'jQuery'].includes(callee.object.callee.name)
      ) {
        add(entry(args[0], scope), 'html');
      } else if (
        callee.type === 'Identifier' &&
        /^resolve(?:Resource)?(?:Root)?$/i.test(callee.name) &&
        args.length === 2 &&
        args[0].type === 'Identifier'
      ) {
        const roots = scope.get(args[0].name);
        const path = fixed(args[1], scope);
        if (Array.isArray(roots) && path && !path.startsWith('/')) {
          for (const root of roots) add(root + '/' + path, 'html');
        }
      }
    }
    for (const child of Object.values(node)) {
      if (Array.isArray(child)) {
        for (const part of child) if (part && typeof part.type === 'string') visit(part, scope);
      } else if (child && typeof child === 'object' && typeof child.type === 'string')
        visit(child, scope);
    }
  }
  visit(
    parse(body, { ecmaVersion: 'latest', sourceType: module ? 'module' : 'script' }),
    new Map(),
  );
}

/** 只接收安装时原始替换串。不能扫描捕获组展开结果、帧消息或下载内容。 */
export function workshopDependencyUrls(template: string): string[] {
  if (template.length > 2_000_000 || !/https:\/\//i.test(template)) return [];
  const urls = new Set<string>();
  const add: Add = (url, kind) => {
    if (
      url &&
      urls.size < MAX_URLS &&
      (kind === 'js' ? /\.m?js$/i : /\.html?$/i).test(url) &&
      allowed(url)
    )
      urls.add(url);
  };
  for (const { src, type: rawType, body } of workshopMarkup(template).scripts) {
    if (urls.size >= MAX_URLS) break;
    const type = rawType?.trim().toLowerCase();
    if (
      type &&
      type !== 'module' &&
      !/^(?:text|application)\/(?:javascript|ecmascript)$/.test(type)
    )
      continue;
    if (src !== undefined) add(src, 'js');
    else if (/https:\/\//i.test(body)) {
      try {
        collectScript(body, type === 'module', add);
      } catch {
        /* 无法静态解析的脚本没有联网权限。 */
      }
    }
  }
  return [...urls];
}

type Loader = Extract<
  AnyNode,
  { type: 'FunctionDeclaration' | 'FunctionExpression' | 'ArrowFunctionExpression' }
>;
const dataManifests = new WeakMap<readonly string[], Set<string>>();

/** 仅识别源码里明确写出的目录常量，兼容默认值和末尾斜线处理，不取用户设置。 */
function fixedDirectory(node: AnyNode) {
  if (
    node.type === 'CallExpression' &&
    node.callee.type === 'MemberExpression' &&
    node.callee.property.type === 'Identifier' &&
    node.callee.property.name === 'replace' &&
    literal(node.arguments[1]) === '' &&
    node.arguments[0]?.type === 'Literal' &&
    'regex' in node.arguments[0] &&
    node.arguments[0].regex?.pattern === '\\/+$'
  )
    node = node.callee.object;
  if (node.type === 'ConditionalExpression') node = node.alternate;
  return literal(node)?.replace(/\/$/, '');
}

function isLoader(node: AnyNode): node is Loader {
  return (
    node.type === 'ArrowFunctionExpression' ||
    node.type === 'FunctionDeclaration' ||
    node.type === 'FunctionExpression'
  );
}

/** 按语法树检查固定文件名能否沿首参传递到 fetch。只追踪顶层函数和立即调用，不做目录、文件名的笛卡尔积。 */
function dataRequests(script: string, module: boolean, page: URL, urls: Set<string>) {
  const program = parse(script, {
    ecmaVersion: 'latest',
    sourceType: module ? 'module' : 'script',
  });
  const directory = new URL('./', page).href;
  const parent = new URL('../', page).href;
  // 旧版构建会把依赖页面和静态数据放在不同目录。只允许退到明确锁定版本的包根，
  // 不能把同源的其他作品或同一包的不同版本纳入清单。
  const release = /^https:\/\/[^/]+\/(?:[^/]+\/)*[\w.-]+@v?\d+(?:\.\d+){1,2}(?:-[\w.-]+)?\//.exec(
    directory,
  )?.[0];
  const boundary = release ?? (parent === page.origin + '/' ? directory : parent);
  const roots = new Map<string, string>();
  const functions = new Map<string, Loader>();
  for (const statement of program.body) {
    if (statement.type === 'FunctionDeclaration' && statement.id)
      functions.set(statement.id.name, statement);
    if (statement.type !== 'VariableDeclaration' || statement.kind !== 'const') continue;
    for (const { id, init } of statement.declarations) {
      if (id.type !== 'Identifier' || !init) continue;
      if (isLoader(init)) functions.set(id.name, init);
      else {
        const root = fixedDirectory(init);
        if (
          root &&
          root !== page.origin &&
          (root + '/' === directory || root + '/' === parent || root + '/' === release)
        )
          roots.set(id.name, root);
      }
    }
  }
  function loader(node: AnyNode) {
    return node.type === 'Identifier'
      ? functions.get(node.name)
      : isLoader(node)
        ? node
        : undefined;
  }
  // 文档总量、脚本数已有上限。单独限制追踪时的重复访问，避免循环调用或宽分支放大开销。
  let budget = 8192;
  function path(
    node: AnyNode,
    parameter: string,
    value: string,
    depth: number,
  ): string | undefined {
    if (--budget < 0 || depth > 8 || value.length > 2048) return;
    if (node.type === 'Identifier' && node.name === parameter) return value;
    if (node.type === 'TemplateLiteral') {
      const { expressions, quasis } = node;
      if (quasis[quasis.length - 1]?.value.cooked !== '') return;
      if (expressions.length === 1) {
        const prefix = quasis[0].value.cooked;
        const tail = path(expressions[0], parameter, value, depth + 1);
        if (
          prefix &&
          prefix.length <= 2048 &&
          tail &&
          (/^(?:[\w-][\w.-]*\/)+$/.test(prefix) ||
            (prefix.startsWith(release ?? directory) && prefix.endsWith('/')))
        )
          return prefix + tail;
      } else if (
        expressions.length === 2 &&
        expressions[0].type === 'Identifier' &&
        quasis[0].value.cooked === '' &&
        quasis[1].value.cooked === '/'
      ) {
        const root = roots.get(expressions[0].name);
        const name = path(expressions[1], parameter, value, depth + 1);
        if (root && name) return root + '/' + name;
      }
    }
    if (node.type !== 'CallExpression' || !node.arguments.length) return;
    const { callee, arguments: args } = node;
    if (
      callee.type === 'MemberExpression' &&
      callee.object.type === 'Identifier' &&
      callee.object.name === parameter &&
      callee.property.type === 'Identifier' &&
      callee.property.name === 'replace' &&
      literal(args[1]) === '' &&
      args[0].type === 'Literal' &&
      'regex' in args[0] &&
      args[0].regex?.pattern === '^\\/+'
    )
      return value;
    const fn = loader(callee);
    if (!fn || fn.params[0]?.type !== 'Identifier' || fn.body.type === 'BlockStatement') return;
    const argument = path(args[0], parameter, value, depth + 1);
    if (argument) return path(fn.body, fn.params[0].name, argument, depth + 1);
  }
  function follow(callee: AnyNode, value: string, depth = 0) {
    if (--budget < 0 || depth > 6 || urls.size >= MAX_URLS || value.length > 2048) return;
    if (callee.type === 'Identifier' && callee.name === 'fetch') {
      const url = value.startsWith('https://') ? value : directory + value;
      if (allowed(url, true) && new URL(url).origin === page.origin && url.startsWith(boundary))
        urls.add(url);
      return;
    }
    const fn = loader(callee);
    if (!fn || fn.params[0]?.type !== 'Identifier') return;
    const parameter = fn.params[0].name;
    visitCalls(
      fn.body,
      (call) => {
        const argument = path(call.arguments[0], parameter, value, 0);
        if (argument) follow(call.callee, argument, depth + 1);
      },
      true,
    );
  }
  function visitCalls(
    root: AnyNode,
    visit: (node: Extract<AnyNode, { type: 'CallExpression' }>) => void,
    local = false,
  ) {
    const stack = [root];
    while (stack.length && budget > 0 && urls.size < MAX_URLS) {
      const node = stack.pop()!;
      if (local && (--budget < 0 || isLoader(node))) continue;
      if (node.type === 'CallExpression' && node.arguments.length) visit(node);
      for (const child of Object.values(node)) {
        if (Array.isArray(child)) {
          for (let i = child.length - 1; i >= 0; i--)
            if (typeof child[i]?.type === 'string') stack.push(child[i]);
        } else if (child && typeof child === 'object' && typeof child.type === 'string')
          stack.push(child);
      }
    }
  }
  visitCalls(program, (call) => {
    const value = literal(call.arguments[0]);
    if (!value || value.length > 2048 || !value.toLowerCase().endsWith('.json')) return;
    if (
      /^(?:[\w-][\w.-]*\/)*[\w-][\w.-]*\.json$/i.test(value) ||
      (value.startsWith(directory) && allowed(value, true))
    )
      follow(call.callee, value);
  });
}

/** 只在依赖页面通过指纹检查后调用一次。清单只供读取数据，绝不递归发现新的脚本或页面。 */
export function workshopDataUrls(url: string, html: string): string[] {
  if (!allowed(url) || !/\.html?$/i.test(url) || html.length > MAX_BYTES || !/\.json\b/i.test(html))
    return [];
  const page = new URL(url);
  if (new URL('./', page).pathname === '/') return [];
  const urls = new Set<string>();
  let count = 0;
  for (const { src, type: rawType, body } of workshopMarkup(html).scripts) {
    const type = rawType?.trim().toLowerCase();
    if (
      src !== undefined ||
      !/\.json\b/i.test(body) ||
      (type && type !== 'module' && !/^(?:text|application)\/(?:javascript|ecmascript)$/.test(type))
    )
      continue;
    if (++count > MAX_URLS || urls.size >= MAX_URLS) break;
    try {
      dataRequests(body, type === 'module', page, urls);
    } catch {
      /* 不向无法静态分析的脚本提供额外数据。 */
    }
  }
  const manifest = [...urls];
  dataManifests.set(manifest, urls);
  return manifest;
}

/** 只接收当前页面生成的清单。外部传入的数组不能追加、伪造许可。 */
export async function downloadWorkshopData(
  url: string,
  manifest: readonly string[],
  signal: AbortSignal,
): Promise<string> {
  if (!dataManifests.get(manifest)?.has(url) || !manifest.includes(url) || !allowed(url, true))
    throw new Error('工坊数据地址不可用');
  const text = await download(url, signal);
  // 原始页面可能使用带注释或尾逗号的 JSON5。只验证语法，数据仍作为文本留给隔离帧。
  JSON5.parse(text);
  return text;
}

export async function downloadWorkshopDependency(
  url: string,
  signal: AbortSignal,
): Promise<string> {
  if (!allowed(url)) throw new Error('工坊依赖地址不可用');
  return download(url, signal);
}

/** 直连，禁止凭证、代理及重定向，读取正文时继续计时和计量。 */
async function download(url: string, signal: AbortSignal): Promise<string> {
  if (signal.aborted) throw new DOMException('工坊依赖下载已取消', 'AbortError');
  const controller = new AbortController();
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  const cancel = () => {
    controller.abort();
    if (reader) void reader.cancel().catch(() => {});
  };
  signal.addEventListener('abort', cancel, { once: true });
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    cancel();
  }, TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      method: 'GET',
      mode: 'cors',
      credentials: 'omit',
      redirect: 'error',
      referrerPolicy: 'no-referrer',
      signal: controller.signal,
    });
    if (controller.signal.aborted) throw new DOMException('工坊依赖下载中止', 'AbortError');
    if (
      !response.ok ||
      response.redirected ||
      !response.body ||
      (response.url && response.url !== new URL(url).href)
    ) {
      throw new Error('工坊依赖下载失败');
    }
    reader = response.body.getReader();
    const tooLarge = new Error('工坊依赖超过大小限制');
    if (Number(response.headers.get('content-length')) > MAX_BYTES) throw tooLarge;
    const decoder = new TextDecoder('utf-8', { fatal: true });
    let bytes = 0,
      text = '';
    for (;;) {
      const { done, value } = await reader.read();
      if (controller.signal.aborted) throw new DOMException('工坊依赖下载中止', 'AbortError');
      if (done) break;
      bytes += value.byteLength;
      if (bytes > MAX_BYTES) throw tooLarge;
      text += decoder.decode(value, { stream: true });
    }
    return text + decoder.decode();
  } catch (error) {
    if (timedOut) throw new DOMException('工坊依赖下载超时', 'TimeoutError');
    if (!controller.signal.aborted) cancel();
    throw error;
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', cancel);
    reader?.releaseLock();
  }
}
