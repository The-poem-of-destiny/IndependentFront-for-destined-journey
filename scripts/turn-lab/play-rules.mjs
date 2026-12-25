import { referenceRules as card } from './adapter.mjs';
import {
  getActivePackPayload,
  isProtectedContentInstalled,
} from '../../src/core/content/pack-runtime.ts';
// 带查询串跳过 pinnedCard 对开发入口的替换。装包后连隔离执行器也必须来自该包。
import { loadReferenceRules as loadPackRules } from '../../src/ui/lib/turn-rules.ts?pack';

// 与向导共用只读入口。按需取两本原书，不把目录正文拼进虚拟模块。
async function entries(partition) {
  const response = await fetch('/data/worldbooks/' + partition + '.json', { cache: 'no-store' });
  if (!response.ok) throw new Error('无法读取创角世界书：' + partition);
  const book = await response.json();
  if (!book.builtIn || book.partition !== partition || !Array.isArray(book.entries))
    throw new Error('创角世界书格式不符：' + partition);
  return book.entries;
}

let local;

export async function loadReferenceRules() {
  const pack = getActivePackPayload();
  if (pack) return loadPackRules();
  if (isProtectedContentInstalled()) throw new Error('请先在设置中解锁当前内容包');
  // 首页不依赖目录下载。读取失败后允许向导就地重试。
  local ??= Promise.all(['system_core', 'character'].map(entries))
    .then((books) => ({ ...card, creationEntries: books.flat() }))
    .catch((error) => {
      local = undefined;
      throw error;
    });
  return local;
}
