// 发行目标为 ES2020，不能依赖 ES2023 的 Array.prototype.findLast / findLastIndex。
export function findLastIndex<T>(list: readonly T[], predicate: (item: T) => boolean): number {
  for (let i = list.length - 1; i >= 0; i--) if (predicate(list[i])) return i;
  return -1;
}

export function findLast<T>(list: readonly T[], predicate: (item: T) => boolean): T | undefined {
  const index = findLastIndex(list, predicate);
  return index < 0 ? undefined : list[index];
}
