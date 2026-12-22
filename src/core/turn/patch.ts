import { deepEqualVars } from '../ejs/ejs-vars-diff';
import { changesBetween, type TurnChange } from './changes';
import { DANGEROUS_PATH_SEGMENTS } from '../variables/var-resolver';

type Stat = Record<string, unknown>;
type Path = string[];

const roots = new Set(['主角', '关系列表', '世界', '任务列表', '事件', '命运点数', '新闻']);
const derived = new Set(['生命层级', '等级', '升级所需经验']);

function record(v: unknown): v is Stat {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function own(v: unknown, key: string): boolean {
  return v != null && Object.prototype.hasOwnProperty.call(v, key);
}

function read(stat: Stat, path: Path): unknown {
  let v: unknown = stat;
  for (const key of path) {
    if (!own(v, key)) return undefined;
    v = (v as Stat)[key];
  }
  return v;
}

function assertWritable(path: Path, opening: boolean) {
  if (path.some((k) => !k || DANGEROUS_PATH_SEGMENTS.has(k))) throw new Error('非法路径段');
  if (!roots.has(path[0])) throw new Error('不允许写入宿主或未知分区');
  if (opening) return;
  if (path.some((k) => k.startsWith('_')) || (path[0] === '主角' && derived.has(path[1]))) {
    throw new Error('字段只读');
  }
}

function pointer(value: unknown, opening: boolean): Path {
  if (typeof value !== 'string' || !value.startsWith('/') || /~(?![01])/.test(value)) {
    throw new Error('需要有效的 JSON 指针');
  }
  const path = value
    .slice(1)
    .split('/')
    .map((k) => k.replace(/~1/g, '/').replace(/~0/g, '~'));
  assertWritable(path, opening);
  return path;
}

function checkValue(value: unknown, path: Path, opening: boolean) {
  if (value == null || (typeof value === 'number' && !Number.isFinite(value))) {
    throw new Error('值缺失、为空或非有限数字');
  }
  if (typeof value !== 'object') return;
  for (const [key, child] of Object.entries(value)) {
    const next = [...path, key];
    assertWritable(next, opening);
    checkValue(child, next, opening);
  }
}

function arrayIndex(key: string, length: number, insert: boolean) {
  if (insert && key === '-') return length;
  if (!/^(0|[1-9]\d*)$/.test(key) || Number(key) >= length + Number(insert)) {
    throw new Error('数组下标非法或越界');
  }
  return Number(key);
}

function write(stat: Stat, path: Path, op: string, value?: unknown): Path {
  const parent = read(stat, path.slice(0, -1));
  const key = path[path.length - 1];
  if (Array.isArray(parent)) {
    const index = arrayIndex(key, parent.length, op === 'insert');
    if (op === 'insert') parent.splice(index, 0, value);
    else if (op === 'remove') parent.splice(index, 1);
    else parent[index] = value;
    return [...path.slice(0, -1), String(index)];
  }
  if (!record(parent)) throw new Error('父路径不存在或不是容器');
  if (op === 'insert' && own(parent, key)) throw new Error('目标已存在，不能覆盖');
  if (op !== 'insert' && !own(parent, key)) throw new Error('来源或目标路径不存在');
  if (op === 'remove') delete parent[key];
  else parent[key] = value;
  return path;
}

// 原卡仅在这三类条目和关系人物本身设置 _隐藏，不能按任意同名的路径段判断。
function entityAt(path: Path) {
  const i = path[0] === '主角' ? 1 : path[0] === '关系列表' ? 2 : -1;
  if (i < 0 || path.length < i + 2) return;
  const group = path[i];
  if (group === '背包' || group === '技能' || group === '资产')
    return { group, path: path.slice(0, i + 2) };
}

function bagItem(path: Path): Path | undefined {
  const entity = entityAt(path);
  if (entity?.group === '背包') return entity.path;
}

function checkTarget(stat: Stat, path: Path, op: string, value: unknown, opening: boolean) {
  if (opening) return;
  const [root, field, key] = path;
  if (path.length === 1 && root !== '命运点数') throw new Error('禁止整体改写分区');
  if (root === '关系列表' && read(stat, [root, field, '_隐藏']) === true)
    throw new Error('不能改动隐藏人物及其所属条目');
  if (root === '事件' && field === '信号') {
    if (
      op !== 'insert' ||
      path.length !== 3 ||
      key !== '-' ||
      typeof value !== 'string' ||
      !Array.isArray(read(stat, path.slice(0, 2)))
    ) {
      throw new Error('事件信号只允许向已初始化的数组追加字符串');
    }
  }
  if (root === '关系列表' && path.length === 2) {
    if (op !== 'insert' || !record(value)) throw new Error('禁止整体替换或删除关系人物');
    if (record(value.背包) && Object.keys(value.背包).length) throw new Error('请单独写入背包物品');
  }
  if (
    (root === '主角' && field === '背包' && path.length === 2) ||
    (root === '关系列表' && key === '背包' && path.length === 3)
  )
    throw new Error('禁止整体改写背包');
  const entity = entityAt(path);
  if (entity) {
    const existing = read(stat, entity.path);
    if (record(existing) && existing._隐藏 === true)
      throw new Error('不能改动或转移隐藏的' + entity.group + '条目');
    if (entity.path.length === path.length) {
      if (entity.group === '背包' && op !== 'insert' && op !== 'remove')
        throw new Error('禁止覆盖背包物品');
      // Schema 为可见条目自动补 _隐藏:false。整项删除只忽略此默认标记，
      // 不能借此删除其他只读字段或让模型自己写入控制键。
      if (op === 'remove' && record(existing) && existing._隐藏 === false) {
        const visible = { ...existing };
        delete visible._隐藏;
        checkValue(visible, path, false);
        return;
      }
    }
    if (entity.group === '背包' && path[entity.path.length] === '数量' && op === 'remove')
      throw new Error('不能单独移除数量');
  }
  // 删除/覆盖父节点也会清除未出现在新值中的只读字段。
  const previous = read(stat, path);
  if (op !== 'insert' && previous !== undefined) checkValue(previous, path, false);
}

function startsWith(path: Path, prefix: Path) {
  return prefix.every((key, i) => path[i] === key);
}

// 用残缺的对象覆盖父节点会使 Schema 静默补零或删掉同级条目。删除必须显式指向目标。
function checkReplacement(before: unknown, after: unknown) {
  if (!record(before)) return;
  if (!record(after)) throw new Error('替换对象类型不匹配');
  for (const [key, value] of Object.entries(before)) {
    if (!own(after, key)) throw new Error('不能用残缺对象覆盖父节点，请单独修改字段或显式删除条目');
    checkReplacement(value, after[key]);
  }
}

function move(stat: Stat, row: Stat, target: Path, opening: boolean) {
  const from = pointer(row.from, opening);
  if (own(row, 'to') && own(row, 'path') && row.path !== row.to) throw new Error('move 目标冲突');
  if (startsWith(from, target) || startsWith(target, from))
    throw new Error('不能移动到自身或父子路径');
  const value = read(stat, from);
  if (value === undefined) throw new Error('移动来源不存在');
  const source = entityAt(from);
  const destination = entityAt(target);
  if (source?.group === '背包' || destination?.group === '背包') {
    if (
      source?.group !== '背包' ||
      destination?.group !== '背包' ||
      source.path.length !== from.length ||
      destination.path.length !== target.length ||
      from[from.length - 1] !== target[target.length - 1]
    )
      throw new Error('背包只能整项同名转移');
  } else if (!opening && source?.path.length === from.length) {
    if (destination?.group !== source.group || destination?.path.length !== target.length)
      throw new Error('技能或资产只能整项转移到同类条目');
  }
  checkTarget(stat, from, 'remove', undefined, opening);
  checkTarget(stat, target, 'insert', value, opening);
  write(stat, from, 'remove');
  const path = write(stat, target, 'insert', value);
  return { path, from, previous: undefined };
}

function mutate(stat: Stat, row: Stat, opening: boolean) {
  const op = row.op === 'add' ? 'insert' : row.op;
  const path = pointer(op === 'move' && own(row, 'to') ? row.to : row.path, opening);
  if (op === 'move') return move(stat, row, path, opening);
  if (op !== 'insert' && op !== 'remove' && op !== 'replace' && op !== 'delta') {
    throw new Error('未知操作');
  }
  if (
    opening &&
    op === 'insert' &&
    row.path === '/主角/身份/-' &&
    read(stat, ['主角', '身份']) === undefined
  ) {
    // 1.9.26 已在初始化时筛掉身份。只为原卡这一步恢复临时数组，最终仍由 Schema 决定。
    write(stat, ['主角', '身份'], 'insert', []);
  }
  const old = read(stat, path);
  let value = row.value;
  if (op === 'delta') {
    if (typeof old !== 'number' || typeof value !== 'number')
      throw new Error('delta 需要已有数值和数字增量');
    value += old;
  }
  if (
    op === 'replace' &&
    (typeof value !== typeof old || Array.isArray(value) !== Array.isArray(old))
  ) {
    throw new Error('替换路径不存在或类型不匹配');
  }
  if (op !== 'remove') checkValue(value, path, opening);
  checkTarget(stat, path, op, value, opening);
  if (!opening && op === 'replace') checkReplacement(old, value);
  return {
    path: write(stat, path, op, structuredClone(value)),
    from: undefined,
    previous: op === 'replace' ? old : undefined,
  };
}

// 只检查本次真正提交的对象字段。原有字段原样写回、合法的数值钳制和空对象初始化
// 都允许；不能让自动补齐的默认值掩盖所有新增字段被筛除的情况。
function acceptedField(previous: unknown, proposed: unknown, actual: unknown): boolean {
  if (actual === undefined) return false;
  if (!record(proposed) || !record(actual)) return true;
  const before = record(previous) ? previous : {};
  const keys = Object.keys(proposed).filter((key) => !deepEqualVars(before[key], proposed[key]));
  return (
    !keys.length ||
    keys.some((key) => own(actual, key) && acceptedField(before[key], proposed[key], actual[key]))
  );
}

function quantity(item: unknown): number {
  if (item === undefined) return 0;
  if (
    !record(item) ||
    typeof item.数量 !== 'number' ||
    !Number.isSafeInteger(item.数量) ||
    item.数量 < 0
  ) {
    throw new Error('库存不足或物品数量无效');
  }
  return item.数量;
}

type Touch = {
  path: Path;
  label: string;
  moved: boolean;
  count: number;
  debit: boolean;
  credit: boolean;
  creditAfterDebit: boolean;
  preDebitAcquire: number;
  debited: number;
  credited: number;
  snapshots: Stat[];
};

export type InventoryFlow = {
  path: Path;
  owner: string;
  item: string;
  before: number;
  after: number;
  acquired: number;
  debited: number;
  credited: number;
  snapshots: Stat[];
};

function itemSignature(item: Stat): Stat {
  const copy: Stat = { ...item, 数量: 0 };
  if (copy._隐藏 === false) delete copy._隐藏;
  return copy;
}

// 同一物品的一次整堆转移已包括两端的库存变化，不能再对任一端补扣或补发；
// 仅允许来源端在整项转移之前先执行纯增量采集，转移后两端均不可再改写。
function track(
  touched: Map<string, Touch>,
  openDebits: Map<string, number>,
  initial: Stat,
  path: Path,
  label: string,
  count: number,
  afterItem: unknown,
  moved: boolean,
  moveRole?: 'source' | 'target',
) {
  const key = JSON.stringify(path);
  const name = path[path.length - 1];
  const prior = touched.get(key);
  if (prior) {
    if (prior.moved) throw new Error('整项转移与其他背包写入冲突');
    if (moved && (moveRole !== 'source' || prior.debit || !prior.credit)) {
      throw new Error('整项转移与其他背包写入冲突');
    }
  }
  const previous = prior?.count ?? quantity(read(initial, path));
  const delta = count - previous;
  const snapshots = prior ? prior.snapshots : [];
  if (!prior) {
    const before = read(initial, path);
    if (record(before)) snapshots.push(itemSignature(before));
  }
  if (record(afterItem)) snapshots.push(itemSignature(afterItem));

  let open = openDebits.get(name) ?? 0;
  let preDebitAcquire = prior?.preDebitAcquire ?? 0;
  let creditAfterDebit = prior?.creditAfterDebit ?? false;
  let debited = prior?.debited ?? 0;
  let credited = prior?.credited ?? 0;
  if (delta < 0) {
    const amount = -delta;
    debited += amount;
    open += amount;
  } else if (delta > 0) {
    credited += delta;
    if (prior?.debit) {
      creditAfterDebit = true;
      open = Math.max(0, open - delta);
    } else {
      const matched = Math.min(open, delta);
      open -= matched;
      preDebitAcquire += delta - matched;
    }
  }
  openDebits.set(name, open);

  touched.set(key, {
    path,
    label,
    count,
    moved: moved || prior?.moved === true,
    debit: prior?.debit || delta < 0,
    credit: prior?.credit || delta > 0,
    creditAfterDebit,
    preDebitAcquire,
    debited,
    credited,
    snapshots,
  });
}

// 只核对同名物品发生跨人收支的交易，独立获得或消耗不要求全局守恒。
// 同一持有者先增后扣的明确采集增量与跨人转交分开核算，仍拒绝少扣多给、重复扣除、扣后回补和属性不符。
function verifyTrades(initial: Stat, final: Stat, touched: Map<string, Touch>) {
  const trades = new Map<
    string,
    {
      total: number;
      acquired: number;
      debit: boolean;
      credit: boolean;
      creditAfterDebit: boolean;
      owners: number;
      items: Stat[];
      label: string;
    }
  >();
  for (const entry of touched.values()) {
    const { path, label, debit, credit, creditAfterDebit, preDebitAcquire, snapshots } = entry;
    const before = read(initial, path);
    const after = read(final, path);
    const change = quantity(after) - quantity(before);
    if (!debit && !credit) continue;
    const name = path[path.length - 1];
    const trade = trades.get(name) ?? {
      total: 0,
      acquired: 0,
      debit: false,
      credit: false,
      creditAfterDebit: false,
      owners: 0,
      items: [],
      label,
    };
    trade.total += change;
    if (debit) trade.acquired += preDebitAcquire;
    trade.owners++;
    trade.debit ||= debit;
    trade.credit ||= credit;
    trade.creditAfterDebit ||= creditAfterDebit;
    trade.items.push(...snapshots);
    if (record(after)) trade.items.push(itemSignature(after));
    trades.set(name, trade);
  }
  for (const trade of trades.values()) {
    if (trade.owners < 2 || !trade.debit || !trade.credit) continue;
    if (
      trade.creditAfterDebit ||
      trade.total !== trade.acquired ||
      trade.items.some((item) => !deepEqualVars(item, trade.items[0]))
    ) {
      throw new Error(trade.label + '：物品转移数量或属性不一致');
    }
  }
}

function summarizeInventory(
  initial: Stat,
  final: Stat,
  touched: Map<string, Touch>,
): InventoryFlow[] {
  const flows: InventoryFlow[] = [];
  for (const entry of touched.values()) {
    const { path, debit, preDebitAcquire, debited, credited, snapshots } = entry;
    const owner = path[0] === '主角' ? '主角' : path[1];
    flows.push({
      path: [...path],
      owner,
      item: path[path.length - 1],
      before: quantity(read(initial, path)),
      after: quantity(read(final, path)),
      acquired: debit ? preDebitAcquire : credited,
      debited,
      credited,
      snapshots: structuredClone(snapshots),
    });
  }
  return flows;
}

export function applyPatches(
  initial: Stat,
  operations: unknown[],
  normalize: (v: Stat) => Stat,
  opening: boolean,
) {
  let stat = structuredClone(initial);
  const warnings: string[] = [];
  const conversions: { operation: number; changes: TurnChange[] }[] = [];
  const touched = new Map<string, Touch>();
  const openDebits = new Map<string, number>();
  for (const [index, row] of operations.entries()) {
    const label =
      '操作 ' +
      (index + 1) +
      ' ' +
      (record(row) ? [row.from, row.to ?? row.path].filter(Boolean).join(' → ') : '');
    try {
      if (!record(row)) throw new Error('操作必须是对象');
      const { path, from, previous } = mutate(stat, row, opening);
      const expected = read(stat, path);
      const item = bagItem(path);
      const count = item ? quantity(read(stat, item)) : undefined;
      if (item && count === 0 && item.length === path.length && row.op !== 'remove') {
        throw new Error('新增物品数量必须为正数');
      }
      // 对象删键后 Schema 的 prefault 可能把它补回。数组则会移位，原下标仍有值完全合法。
      const removed = from ?? (row.op === 'remove' ? path : undefined);
      const deletedKey = removed && read(stat, removed) === undefined ? removed : undefined;
      const next = normalize(stat);
      // 后一条命令会继续修改 next，审计只保留当时真正转换的字段副本。
      const changes = changesBetween(stat, next);
      if (changes.length)
        conversions.push({ operation: index + 1, changes: structuredClone(changes) });
      const actual = read(next, path);
      if (!opening) {
        if (deletedKey && read(next, deletedKey) !== undefined)
          throw new Error('已删除的字段被 Schema 恢复，请显式替换字段值');
        if (from || row.op === 'insert' || row.op === 'add') {
          // 去重后原下标可能仍有同值，但新增项没有留下。跨数组移动时尤其不能丢失来源。
          const container = path.slice(0, -1);
          const added = read(stat, container);
          const retained = read(next, container);
          if (Array.isArray(added) && Array.isArray(retained) && retained.length < added.length)
            throw new Error('数组插入被 Schema 筛除');
        }
      }
      if (item && count !== undefined) {
        if (quantity(read(next, item)) !== count || (from && read(next, from) !== undefined)) {
          throw new Error('物品转移或扣除未被完整接纳');
        }
        if (from) {
          track(touched, openDebits, initial, from, label, 0, undefined, true, 'source');
        }
        track(
          touched,
          openDebits,
          initial,
          item,
          label,
          count,
          read(next, item),
          !!from,
          from ? 'target' : undefined,
        );
      }
      if (row.op !== 'remove' && !deepEqualVars(expected, actual)) {
        if (
          count !== 0 &&
          !(opening && row.path === '/主角/身份/-') &&
          (actual === undefined || (!opening && !acceptedField(previous, expected, actual)))
        ) {
          throw new Error('字段被 Schema 筛除');
        }
        warnings.push(
          label + (actual === undefined ? '：字段被 Schema 移除' : '：Schema 已转换该值'),
        );
      }
      stat = next;
    } catch (error) {
      throw new Error(label + '：' + (error instanceof Error ? error.message : String(error)));
    }
  }
  verifyTrades(initial, stat, touched);
  const inventory = summarizeInventory(initial, stat, touched);
  return {
    stat,
    warnings,
    ...(conversions.length ? { conversions } : {}),
    ...(inventory.length ? { inventory } : {}),
  };
}
