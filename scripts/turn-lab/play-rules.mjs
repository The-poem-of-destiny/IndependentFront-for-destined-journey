import { referenceRules as card } from './adapter.mjs';
import { pinnedDlcIds } from 'virtual:turn-reference';
import { creationEntries } from '../../src/core/turn/creation.ts';
import { loadPinnedCreationBooks } from '../../src/core/content/builtin-worldbooks.ts';
import {
  getActivePackPayload,
  isProtectedContentInstalled,
} from '../../src/core/content/pack-runtime.ts';
// 带查询串跳过 pinnedCard 对开发入口的替换。装包后连隔离执行器也必须来自该包。
import { loadReferenceRules as loadPackRules } from '../../src/ui/lib/turn-rules.ts?pack';

let local;

export async function loadReferenceRules() {
  const pack = getActivePackPayload();
  if (pack) return loadPackRules();
  if (isProtectedContentInstalled()) throw new Error('请先在设置中解锁当前内容包');
  // 首页不依赖目录下载。读取失败后允许向导就地重试。
  local ??= loadPinnedCreationBooks()
    .then((books) => {
      // 保留本机旧档的核心、人物编号顺序。其他分区只追加 DLC。
      const original = ['system_core', 'character'].map((partition) =>
        books.find((item) => item.partition === partition),
      );
      const catalog = original.concat(books.filter((book) => !original.includes(book)));
      const lore = card.prompt.lore.map((e) =>
        pinnedDlcIds.includes(e.id) ? { ...e, pinnedDlc: true } : e,
      );
      return {
        ...card,
        prompt: { ...card.prompt, lore },
        creationEntries: creationEntries(catalog),
      };
    })
    .catch((error) => {
      local = undefined;
      throw error;
    });
  return local;
}
