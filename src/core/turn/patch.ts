import { deepEqualVars } from '../ejs/ejs-vars-diff';
import { DANGEROUS_PATH_SEGMENTS } from '../variables/var-resolver';
import { changesBetween, type TurnChange } from './changes';
import { checkFloorValues, MAX_FLOOR_DEPTH } from './floor-backup';

type Stat = Record<string, unknown>;
type Normalize = (value: Stat) => Stat;
type Path = string[];

// 只有单条命令自身不适用时才继续。内容包失效、运行时异常和宿主安全错误仍交给草稿处理。
class SkippedOperation extends Error {}

function record(value: unknown): value is Stat {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function pointer(value: unknown): Path {
  if (typeof value !== 'string') throw new SkippedOperation('缺少路径');
  if (!value) return [];
  const path = value
    .replace(/^\//, '')
    .split('/')
    .map((key) => key.replace(/~1/g, '/').replace(/~0/g, '~'));
  if (path.length > MAX_FLOOR_DEPTH) throw new Error('楼层数据嵌套过深');
  if (path.some((key) => DANGEROUS_PATH_SEGMENTS.has(key))) throw new Error('非法路径段');
  return path;
}

function writable(path: Path) {
  if (path.some((key) => key.startsWith('_'))) throw new SkippedOperation('字段只读');
}

function read(value: unknown, path: Path): unknown {
  for (const key of path) {
    if (
      value === null ||
      typeof value !== 'object' ||
      !Object.prototype.hasOwnProperty.call(value, key)
    )
      return undefined;
    value = (value as Stat)[key];
  }
  return value;
}

const arrayIndex = /^(0|[1-9]\d*)$/;

function numeric(value: unknown): number {
  try {
    return Number(value);
  } catch {
    return NaN;
  }
}

function assign(parent: unknown, key: string, value: unknown, insert = false) {
  if (Array.isArray(parent)) {
    if (insert) {
      parent.splice(key === '-' ? parent.length : Number(key), 0, value);
    } else if (key === 'length' || arrayIndex.test(key)) {
      const index = key === 'length' ? numeric(value) : Number(key);
      if (!Number.isInteger(index) || index < 0) throw new SkippedOperation('数组长度无效');
      // 稀疏数组序列化时每个空位都变为 null，先阻止超出规则沙箱输入上限的分配。
      if ((index - parent.length) * 5 > 12 * 1024 * 1024) throw new Error('原卡状态过大');
      if (key === 'length') parent.length = index;
      else parent[index] = value;
    } else {
      // 数组的普通属性不会进入 JSON。中间路径或末段写不进去时，整条 move 都要撤销。
      throw new SkippedOperation('数组下标无效');
    }
  } else if (record(parent)) {
    parent[key] = value;
  } else throw new SkippedOperation('写入目标不是容器');
}

// MVU 的 set 会补齐缺失的中间路径。点号是键名的一部分，仅按解码后的指针分段。
function set(stat: Stat, path: Path, value: unknown): Stat {
  if (!path.length) {
    if (!record(value)) throw new SkippedOperation('变量根需要对象');
    return value;
  }
  let parent: unknown = stat;
  for (let i = 0; i < path.length - 1; i++) {
    const key = path[i];
    // length 可以直接赋值，但不能作为容器。将新建的 [] 赋给它会把原数组截为零长。
    if (Array.isArray(parent) && key === 'length') throw new SkippedOperation('数组下标无效');
    let child = read(parent, [key]);
    if (!record(child) && !Array.isArray(child)) {
      child = arrayIndex.test(path[i + 1]) ? [] : {};
      assign(parent, key, child);
    }
    parent = child;
  }
  assign(parent, path[path.length - 1], value);
  return stat;
}

function remove(stat: Stat, path: Path) {
  const parent = read(stat, path.slice(0, -1));
  const key = path[path.length - 1];
  if (Array.isArray(parent)) {
    const index = Number(key);
    if (Number.isInteger(index) && index >= 0) parent.splice(index, 1);
  } else if (path.length && record(parent)) delete parent[key];
}

// 原版 move 会把取到的值再交给 set 解析。只解码 JSON 字面量，绝不执行字符串中的代码。
function movedValue(value: unknown) {
  if (typeof value !== 'string') return value;
  let decoded: unknown;
  try {
    decoded = JSON.parse(value);
  } catch {
    return value;
  }
  checkFloorValues(decoded);
  return decoded;
}

// MVU Zod 对根对象使用 looseObject。已安装的规则只返回声明的根字段，
// 保留同一份 stat_data 上的扩展分区，分区内部仍完全采用原卡的转换结果。
export function normalizeVariables(candidate: Stat, normalize: Normalize): Stat {
  return { ...candidate, ...normalize(candidate) };
}

function applyOne(stat: Stat, row: Stat, normalize: Normalize) {
  const op = row.op === 'add' ? 'insert' : row.op;
  const path = pointer(op === 'move' ? (row.path ?? row.to) : row.path);
  const container = path.slice(0, -1);
  const changes: TurnChange[] = [];
  let converted = false;
  function checked(candidate: Stat, target = path) {
    const next = normalizeVariables(candidate, normalize);
    // move 的第二步会修改第一步得到的对象，转换记录必须在修改前取快照。
    const diff = changesBetween(candidate, next);
    if (diff.length) {
      for (const change of structuredClone(diff)) changes.push(change);
      // 原卡会同时整理未操作的字段。只有本条触及的值发生转换时才提示玩家。
      const field =
        op === 'insert' && Array.isArray(read(candidate, container)) ? container : target;
      converted ||= !deepEqualVars(read(candidate, field), read(next, field));
    }
    return next;
  }

  // insert 对应「容器 + 键」，原卡检查的是容器路径；其他命令检查完整路径。
  writable(op === 'insert' ? container : path);
  let candidate = structuredClone(stat);
  let next: Stat;
  switch (op) {
    case 'insert': {
      if (!path.length) throw new SkippedOperation('缺少插入键');
      const key = path[path.length - 1];
      const existing = read(candidate, container);
      if (existing == null) {
        // 原版先尝试新对象。仅当 Schema 拒绝时，重新用数组尝试同一条命令。
        const insertInto = (target: Stat | unknown[]) => {
          assign(target, key, structuredClone(row.value), true);
          return checked(set(candidate, container, target));
        };
        try {
          next = insertInto({});
        } catch (error) {
          if (!isSchemaError(error)) throw error;
          candidate = structuredClone(stat);
          next = insertInto([]);
        }
      } else {
        assign(existing, key, structuredClone(row.value), true);
        next = checked(candidate);
      }
      break;
    }
    case 'replace':
      next = checked(set(candidate, path, structuredClone(row.value)));
      break;
    case 'delta': {
      const value = read(stat, path);
      if (typeof value !== 'number') throw new SkippedOperation('增量目标不是已有数值');
      const updated = value + numeric(row.value);
      if (!Number.isFinite(updated)) throw new SkippedOperation('增量结果不是有限数值');
      next = checked(set(candidate, path, updated));
      break;
    }
    case 'remove':
      remove(candidate, path);
      next = checked(candidate);
      break;
    case 'move': {
      const from = pointer(row.from);
      writable(from);
      const value = from.length ? read(candidate, from) : undefined;
      if (value === undefined) throw new SkippedOperation('移动来源不存在');
      remove(candidate, from);
      // 与原卡一致，先删除并过 Schema，再将值写入目的地。两步只发布一次。
      const without = checked(candidate, from);
      next = checked(set(without, path, movedValue(value)));
      break;
    }
    default:
      throw new SkippedOperation('未知操作');
  }
  // 整根写入时，MVU 会将新分区并回原数据。move 的副本已经移除来源。
  if (!path.length) next = { ...candidate, ...next };
  return { next, changes, converted };
}

function isSchemaError(error: unknown) {
  return error instanceof Error && error.name === 'ZodError';
}

export function applyPatches(initial: Stat, operations: unknown[], normalize: Normalize) {
  let stat = structuredClone(initial);
  const warnings: string[] = [];
  const conversions: { operation: number; changes: TurnChange[] }[] = [];
  for (const [index, row] of operations.entries()) {
    const operation = index + 1;
    const paths = record(row)
      ? [row.from, row.path ?? row.to].filter((p) => typeof p === 'string')
      : [];
    const label = '操作 ' + operation + (paths.length ? ' ' + paths.join(' → ') : '');
    checkFloorValues(row);
    try {
      if (!record(row)) throw new SkippedOperation('操作必须是对象');
      const { next, changes, converted } = applyOne(stat, row, normalize);
      if (changes.length) conversions.push({ operation, changes });
      if (converted) warnings.push(label + '：原卡已转换变量');
      stat = next;
    } catch (error) {
      if (error instanceof SkippedOperation)
        warnings.push(label + '：' + error.message + '，已跳过');
      else if (isSchemaError(error)) warnings.push(label + '：未通过原卡字段校验，已跳过');
      else throw error;
    }
  }
  return { stat, warnings, ...(conversions.length ? { conversions } : {}) };
}
