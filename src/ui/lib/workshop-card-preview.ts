import { deepEqualVars } from '@engine/ejs/ejs-vars-diff';
import { changesBetween, type TurnChange } from '@engine/turn/changes';

type Filter = (text: string) => string;

// 确认框按普通文本展示。换行和引号交给 JSON 转义，另显式标出双向控制符等不可见字符。
function printable(text: string) {
  return text.replace(
    /[\p{Cc}\p{Cf}\u2028\u2029]| (?= )/gu,
    (c) => '\\u{' + c.codePointAt(0)!.toString(16) + '}',
  );
}

export function workshopPreviewValue(value: unknown, filter: Filter) {
  let masked = false;
  const text = JSON.stringify(value, (key, child) => {
    // 过滤后的键可能撞名，不把它的值冒充成另一个字段。
    if (filter(key) !== key) {
      masked = true;
      return undefined;
    }
    if (typeof child !== 'string') return child;
    const shown = filter(child);
    if (shown !== child) masked = true;
    return shown;
  });
  return { text: printable(text), masked };
}

// 超长文本从第一处差异附近摘录，避免只展示相同的开头。省略只作用于预览。
function excerpt(text: string, first = 0) {
  if (text.length <= 384) return text;
  const start = Math.max(0, Math.min(first - 64, text.length - 384));
  const end = start + 384;
  return (
    (start ? `…（前略 ${start} 字）` : '') +
    text.slice(start, end) +
    (end < text.length ? `…（后略 ${text.length - end} 字）` : '')
  );
}

function operation({ before, after }: TurnChange) {
  if (before === undefined) return '新增';
  if (after === undefined) return '删除';
  if (Array.isArray(before) && Array.isArray(after) && !after.length) return '清空';
  return '修改';
}

function detail(change: TurnChange, filter: Filter) {
  const { path } = change;
  let { before, after } = change;
  let action: string = operation(change);
  const keys = path
    .slice(1)
    .split('/')
    .map((key) => key.replace(/~1/g, '/').replace(/~0/g, '~'));
  if (keys.some((key) => filter(key) !== key)) return action + '（字段名含隐藏文字，已隐藏该项）';
  let where = excerpt(printable(path), path.length);
  // 地图、交易记录等通常只增删一小段。比较原数组，定位后才过滤、摘录变动区间。
  if (Array.isArray(before) && Array.isArray(after)) {
    let start = 0;
    let left = before.length;
    let right = after.length;
    while (start < Math.min(left, right) && deepEqualVars(before[start], after[start])) start++;
    while (left > start && right > start && deepEqualVars(before[left - 1], after[right - 1])) {
      left--;
      right--;
    }
    if (left === start) action = start === before.length ? '追加' : '插入';
    else if (right === start && after.length) action = '移除';
    where += `（${before.length} → ${after.length} 项，从第 ${start + 1} 项起）`;
    before = before.slice(start, left);
    after = after.slice(start, right);
  } else if (Array.isArray(before) && after === undefined) {
    where += `（${before.length} 项）`;
  } else if (Array.isArray(after) && before === undefined) {
    where += `（${after.length} 项）`;
  }
  const a = before === undefined ? undefined : workshopPreviewValue(before, filter);
  const b = after === undefined ? undefined : workshopPreviewValue(after, filter);
  let first = 0;
  if (a && b) while (first < a.text.length && a.text[first] === b.text[first]) first++;
  const values = [a, b].flatMap((v) => (v ? [excerpt(v.text, first)] : [])).join(' → ');
  return `${action} ${where}  ${values}` + (a?.masked || b?.masked ? '（含已过滤内容）' : '');
}

export function workshopVariableDetails(
  scope: string,
  before: Record<string, unknown>,
  after: Record<string, unknown>,
  filter: Filter,
) {
  const changes = changesBetween(before, after);
  const line = (change: TurnChange) => scope + ' · ' + detail(change, filter);
  if (changes.length <= 48) return changes.map(line);
  // 不让超大作品变量生成上万个弹窗节点，同时明确未展示部分包含哪些操作。
  const counts = { 新增: 0, 修改: 0, 删除: 0, 清空: 0 };
  for (const change of changes.slice(32, -16)) counts[operation(change)]++;
  const omitted = Object.entries(counts)
    .filter(([, n]) => n)
    .map(([op, n]) => op + ' ' + n + ' 项');
  return [
    ...changes.slice(0, 32).map(line),
    scope + ' · 中间省略了' + omitted.join('、'),
    ...changes.slice(-16).map(line),
  ];
}
