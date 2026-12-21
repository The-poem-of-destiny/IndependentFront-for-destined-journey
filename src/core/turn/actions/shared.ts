import { DANGEROUS_PATH_SEGMENTS } from '../../variables/var-resolver';

export type Row = Record<string, unknown>;
export type Edit =
  { op: 'remove'; path: string } | { op: 'replace' | 'insert'; path: string; value: unknown };

export interface Plan {
  text: string;
  operations: Edit[];
  // 即便未命中或消耗后物品清零，也要保留下一次回复不能重算的目标。
  protectedPaths?: string[];
}

export function row(v: unknown): Row {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Row) : {};
}

export function safeKey(name: string) {
  return (
    !!name.trim() &&
    !name.startsWith('_') &&
    !DANGEROUS_PATH_SEGMENTS.has(name) &&
    !/[<>\r\n]/.test(name)
  );
}

export function visible(value: unknown) {
  return Object.entries(row(value)).flatMap(([name, item]) =>
    safeKey(name) && item && typeof item === 'object' && !Array.isArray(item) && !row(item)._隐藏
      ? [{ name, item: row(item) }]
      : [],
  );
}

export function lookup(value: unknown, name: string) {
  const found = visible(value).find((x) => x.name === name);
  if (!found) throw new Error('所选对象不存在或不可操作');
  return found.item;
}

export function key(name: string) {
  return name.replace(/~/g, '~0').replace(/\//g, '~1');
}

export function integer(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value))
    throw new Error('缺少有效的整数值');
  return value;
}
