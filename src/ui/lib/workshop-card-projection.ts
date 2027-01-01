import { row, safeKey } from '@engine/turn/actions/shared';

type Filter = (text: string) => string;

/** 键名删改会合并同名条目。不能完整展示的键连同其值一起省略。 */
export function workshopKeyVisible(name: string, filter: Filter) {
  return (
    safeKey(name) &&
    !name.startsWith('$') &&
    name.trim() === name &&
    !/[\p{Cc}\p{Cf}\u2028\u2029]/u.test(name) &&
    filter(name) === name
  );
}

// 仅投影游戏状态。作品自己的 message / chat 变量不按主角的字段约定解析。
// 两条读取路径在序列化时统一过滤字符串值，确认写入时仍在原始楼层副本上应用操作。
export function workshopVisibleState(value: unknown, filter: Filter): unknown {
  if (!value || typeof value !== 'object') return value;
  if (row(value)._隐藏) return undefined;
  if (Array.isArray(value))
    return value
      .filter((item) => !row(item)._隐藏)
      .map((item) => workshopVisibleState(item, filter));
  const entries = Object.entries(value).flatMap(([name, item]) => {
    if (!workshopKeyVisible(name, filter)) return [];
    const shown = workshopVisibleState(item, filter);
    return shown === undefined ? [] : [[name, shown]];
  });
  return Object.fromEntries(entries);
}
