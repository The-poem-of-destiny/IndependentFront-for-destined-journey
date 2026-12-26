/**
 * $var — 变量解析 & 命名空间隔离 (Layer 2, AI 可读写)
 *
 * Phase 5 模块。职责:
 * 1. 命名空间隔离: user.* / sys.* / char.* / world.*
 * 2. 嵌套路径解析: "sys.世界.地点.城市"
 * 3. 变量读写 (get/set/del)
 * 4. 变量 diff 追踪
 * 5. 变量导入/导出
 */

// 唯一的 import，且是 `import type` —— 编译后完全消失，
// 不破坏下方「本模块无任何运行时 import，可安全被叶子模块引用」那条性质。
import type { VarPathOps } from '../types/types';

// ========== 命名空间 ==========

/** 变量命名空间 */
export const VAR_NAMESPACES = {
  /** 用户变量 — 玩家可控 */
  USER: 'user',
  /** 系统变量 — 引擎管理，AI 可读，需授权写入 */
  SYS: 'sys',
  /** 角色变量 — 按角色 ID 分组 */
  CHAR: 'char',
  /** 世界变量 — 世界观设定 */
  WORLD: 'world',
  /** 临时变量 — 本轮有效，不被持久化 */
  TEMP: 'temp',
} as const;

export type VarNamespace = (typeof VAR_NAMESPACES)[keyof typeof VAR_NAMESPACES];

// ========== 路径解析 ==========

/**
 * 🔒 危险路径段 —— 原型污染防御 (P1-04)。
 *
 * 被提示注入的模型或恶意 VarsPatch 可能写入 `sys.__proto__.polluted` 之类的路径，
 * 从而篡改 Object.prototype 并影响此后所有对象创建。parseVarPath 在此统一拦截，
 * 使 getVar/setVar/delVar/applyPathOps 等所有读写入口都共享这道守卫。
 *
 * 🔴 **全仓唯一定义**。EJS 侧（`ejs-runtime` / `ejs-capabilities` / `ejs-lodash-shim` /
 * `agent-templates`）一律从这里 import —— 曾经每处各抄一份 `new Set([...])`，
 * 五份靠人眼保持一致，加第四个危险键时必漏。本模块无任何**运行时** import，
 * 可安全被叶子模块引用。
 */
export const DANGEROUS_PATH_SEGMENTS: ReadonlySet<string> = new Set([
  '__proto__',
  'prototype',
  'constructor',
]);

/** 解析变量路径 "sys.世界.地点" → { namespace: 'sys', parts: ['世界', '地点'] } */
export function parseVarPath(path: string): { namespace: string; parts: string[] } | null {
  const trimmed = path.trim();
  if (!trimmed) return null;

  const parts = trimmed.split('.');
  // 🔒 拒绝危险段（原型污染防御，见上方 DANGEROUS_PATH_SEGMENTS）
  if (parts.some((p) => DANGEROUS_PATH_SEGMENTS.has(p))) {
    return null;
  }
  const firstPart = parts[0];

  // 检查是否为已知命名空间
  const knownNamespaces = Object.values(VAR_NAMESPACES);
  if (knownNamespaces.includes(firstPart as VarNamespace)) {
    return { namespace: firstPart, parts: parts.slice(1) };
  }

  // 默认为 sys 命名空间（兼容旧格式：直接写 "世界.地点"）
  return { namespace: VAR_NAMESPACES.SYS, parts };
}

const ARRAY_INDEX_RE = /^(?:0|[1-9]\d*)$/;

function isPlainRecord(value: unknown): value is Record<string, any> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

// ========== 变量读写 ==========

/** 安全获取嵌套值 */
export function getVar(variables: Record<string, any>, path: string): any {
  const parsed = parseVarPath(path);
  if (!parsed) return undefined;

  if (!Object.prototype.hasOwnProperty.call(variables, parsed.namespace)) return undefined;
  const ns = variables[parsed.namespace];
  if (ns === undefined || ns === null) return undefined;

  let value: any = ns;
  for (const part of parsed.parts) {
    if (value === undefined || value === null) return undefined;
    if (typeof value !== 'object') return undefined;
    if (!Object.prototype.hasOwnProperty.call(value, part)) return undefined;
    value = value[part];
  }
  return value;
}

/** 安全设置嵌套值（不可变 — 返回新对象） */
export function setVar(
  variables: Record<string, any>,
  path: string,
  value: any,
): Record<string, any> {
  const parsed = parseVarPath(path);
  if (
    !parsed ||
    DANGEROUS_PATH_SEGMENTS.has(parsed.namespace) ||
    parsed.parts.some((p) => DANGEROUS_PATH_SEGMENTS.has(p))
  ) {
    return variables;
  }

  // 深拷贝
  const result = JSON.parse(JSON.stringify(variables));

  if (parsed.parts.length === 0) {
    // 设置整个命名空间
    result[parsed.namespace] = value;
    return result;
  }

  // 确保命名空间为纯对象（遇到原始值 / null / 数组时安全替换，不抛 TypeError 也不挂命名属性到数组）
  if (
    !Object.prototype.hasOwnProperty.call(result, parsed.namespace) ||
    !isPlainRecord(result[parsed.namespace])
  ) {
    result[parsed.namespace] = {};
  }

  let current: any = result[parsed.namespace];
  for (let i = 0; i < parsed.parts.length - 1; i++) {
    const part = parsed.parts[i];
    const nextPart = parsed.parts[i + 1];
    const existing = Object.prototype.hasOwnProperty.call(current, part)
      ? current[part]
      : undefined;
    const keepArray = Array.isArray(existing) && ARRAY_INDEX_RE.test(nextPart);
    if (!keepArray && !isPlainRecord(existing)) {
      current[part] = {};
    }
    current = current[part];
  }

  current[parsed.parts[parsed.parts.length - 1]] = value;
  return result;
}

/** 删除变量路径 */
export function delVar(variables: Record<string, any>, path: string): Record<string, any> {
  const parsed = parseVarPath(path);
  if (!parsed) return variables;

  const result = JSON.parse(JSON.stringify(variables));

  if (
    !Object.prototype.hasOwnProperty.call(result, parsed.namespace) ||
    !result[parsed.namespace]
  ) {
    return result;
  }

  if (parsed.parts.length === 0) {
    delete result[parsed.namespace];
    return result;
  }

  if (typeof result[parsed.namespace] !== 'object' || result[parsed.namespace] === null) {
    return result;
  }

  let current = result[parsed.namespace];
  for (let i = 0; i < parsed.parts.length - 1; i++) {
    const part = parsed.parts[i];
    if (
      !Object.prototype.hasOwnProperty.call(current, part) ||
      typeof current[part] !== 'object' ||
      current[part] === null
    ) {
      return result;
    }
    current = current[part];
  }

  const leaf = parsed.parts[parsed.parts.length - 1];
  if (Array.isArray(current)) {
    if (ARRAY_INDEX_RE.test(leaf)) {
      const idx = Number(leaf);
      if (idx >= 0 && idx < current.length) {
        current.splice(idx, 1);
      }
    }
    return result;
  }

  if (Object.prototype.hasOwnProperty.call(current, leaf)) {
    delete current[leaf];
  }
  return result;
}

/** 数值增量 */
export function deltaVar(
  variables: Record<string, any>,
  path: string,
  amount: number,
): Record<string, any> {
  const current = getVar(variables, path);
  const newValue = (typeof current === 'number' ? current : 0) + amount;
  return setVar(variables, path, newValue);
}

/** 移动变量 (rename/move path) */
export function moveVar(
  variables: Record<string, any>,
  fromPath: string,
  toPath: string,
): Record<string, any> {
  const fromParsed = parseVarPath(fromPath);
  const toParsed = parseVarPath(toPath);
  if (!fromParsed || !toParsed) return variables;
  const from = [fromParsed.namespace, ...fromParsed.parts];
  const to = [toParsed.namespace, ...toParsed.parts];
  if (from.includes('') || to.includes('')) return variables;
  // 不能把值搬到自身或自己的子路径，也不能把数组的 length 当成可搬走的元素。
  if (from.every((key, index) => key === to[index])) return variables;
  const value = getVar(variables, fromPath);
  if (value === undefined) return variables;
  if (
    from[from.length - 1] === 'length' &&
    Array.isArray(getVar(variables, from.slice(0, -1).join('.')))
  )
    return variables;

  // move 等价于先删除、再插入。目标下标按删除后的数组解释，验证失败时丢弃副本。
  const result = delVar(variables, fromPath);
  let parent = result;
  for (const part of to.slice(0, -1)) {
    if (Array.isArray(parent)) {
      const index = Number(part);
      if (!ARRAY_INDEX_RE.test(part) || index >= parent.length) return variables;
      parent = parent[index];
    } else {
      if (!Object.prototype.hasOwnProperty.call(parent, part)) parent[part] = {};
      parent = parent[part];
    }
    if (!isPlainRecord(parent) && !Array.isArray(parent)) return variables;
  }

  const key = to[to.length - 1];
  if (Array.isArray(parent)) {
    if (key !== '-' && (!ARRAY_INDEX_RE.test(key) || Number(key) > parent.length)) return variables;
    parent.splice(key === '-' ? parent.length : Number(key), 0, value);
  } else {
    parent[key] = value;
  }
  return result;
}

/** 数组插入 */
export function insertVar(
  variables: Record<string, any>,
  path: string,
  value: any,
  index?: number,
): Record<string, any> {
  const arr = getVar(variables, path);
  const currentArr = Array.isArray(arr) ? [...arr] : [];
  if (index !== undefined) {
    currentArr.splice(index, 0, value);
  } else {
    currentArr.push(value);
  }
  return setVar(variables, path, currentArr);
}

// ========== 批量操作 ==========

/**
 * 应用一组路径级变量操作（replace/delta/insert/remove/move）。
 *
 * Q-12 改名：曾叫 `applyVarsPatch`，与 `vars-merger` 的同名导出契约互斥
 * （那份只认 `VarsPatch.merge`，本函数只认路径 ops，两者交集为空），
 * 靠 import 路径区分，是 auto-import 最容易点错的一类。那个宿主已随 Q-12 删除，
 * 这里改名并把入参形状提进 `types.ts`（{@link VarPathOps}），免得再长出第三份。
 */
export function applyPathOps(
  variables: Record<string, any>,
  patch: VarPathOps,
): Record<string, any> {
  let result = variables;

  if (patch.replace) {
    for (const r of patch.replace) {
      result = setVar(result, r.path, r.value);
    }
  }

  if (patch.delta) {
    for (const d of patch.delta) {
      result = deltaVar(result, d.path, d.amount);
    }
  }

  if (patch.insert) {
    for (const ins of patch.insert) {
      result = insertVar(result, ins.path, ins.value, ins.index);
    }
  }

  if (patch.remove) {
    for (const r of patch.remove) {
      result = delVar(result, r.path);
    }
  }

  if (patch.move) {
    for (const m of patch.move) {
      result = moveVar(result, m.from, m.to);
    }
  }

  return result;
}

// ========== 命名空间隔离 ==========

/** 获取用户变量（玩家可控） */
export function getUserVars(variables: Record<string, any>): Record<string, any> {
  return variables[VAR_NAMESPACES.USER] ?? {};
}

/** 获取系统变量（只读） */
export function getSysVars(variables: Record<string, any>): Record<string, any> {
  return variables[VAR_NAMESPACES.SYS] ?? {};
}

/** 获取世界变量 */
export function getWorldVars(variables: Record<string, any>): Record<string, any> {
  return variables[VAR_NAMESPACES.WORLD] ?? {};
}

/** 获取角色变量 */
export function getCharVars(variables: Record<string, any>): Record<string, any> {
  return variables[VAR_NAMESPACES.CHAR] ?? {};
}

/** 获取临时变量 */
export function getTempVars(variables: Record<string, any>): Record<string, any> {
  return variables[VAR_NAMESPACES.TEMP] ?? {};
}

/** 检查路径是否在用户命名空间下 */
export function isUserPath(path: string): boolean {
  const parsed = parseVarPath(path);
  return parsed?.namespace === VAR_NAMESPACES.USER;
}

/** 检查路径是否在系统命名空间下 */
export function isSysPath(path: string): boolean {
  const parsed = parseVarPath(path);
  return parsed?.namespace === VAR_NAMESPACES.SYS;
}

// ========== Diff 追踪 ==========

export interface VarChange {
  path: string;
  oldValue: any;
  newValue: any;
  op: 'replace' | 'delta' | 'insert' | 'delete';
}

/** 计算两个变量快照之间的差异 */
export function diffVariables(
  before: Record<string, any>,
  after: Record<string, any>,
): VarChange[] {
  const changes: VarChange[] = [];
  const allPaths = new Set([...collectPaths(before), ...collectPaths(after)]);

  for (const path of allPaths) {
    const oldVal = getVar(before, path);
    const newVal = getVar(after, path);

    if (oldVal === undefined && newVal !== undefined) {
      changes.push({ path, oldValue: undefined, newValue: newVal, op: 'replace' });
    } else if (oldVal !== undefined && newVal === undefined) {
      changes.push({ path, oldValue: oldVal, newValue: undefined, op: 'delete' });
    } else if (JSON.stringify(oldVal) !== JSON.stringify(newVal)) {
      const op = typeof oldVal === 'number' && typeof newVal === 'number' ? 'delta' : 'replace';
      changes.push({ path, oldValue: oldVal, newValue: newVal, op });
    }
  }

  return changes;
}

/** 收集所有变量的路径 */
function collectPaths(obj: Record<string, any>, prefix: string = ''): string[] {
  const paths: string[] = [];

  for (const [key, value] of Object.entries(obj)) {
    const fullPath = prefix ? `${prefix}.${key}` : key;
    paths.push(fullPath);
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      paths.push(...collectPaths(value, fullPath));
    }
  }

  return paths;
}

// ========== $var Namespace ==========

/** AI 可读写的 $var API */
export const $var = {
  get: getVar,
  set: setVar,
  del: delVar,
  delta: deltaVar,
  insert: insertVar,
  move: moveVar,
  applyPathOps,
  parseVarPath,
  getUserVars,
  getSysVars,
  getWorldVars,
  getCharVars,
  getTempVars,
  isUserPath,
  isSysPath,
  diffVariables,
  VAR_NAMESPACES,
} as const;
