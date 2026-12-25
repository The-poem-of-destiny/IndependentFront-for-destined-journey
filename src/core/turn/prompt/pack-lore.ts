import { isNsfwEntry } from '../../content/nsfw-filter';
import { isLoreEntryVisibleTo } from '../../content/lore-routing';
import type { WorldBook } from '../../types/types';
import type { LoreEntry } from './types';

/** 数字仅用于现有回放记录。稳定映射与书内排序、勾选无关，碰撞时拒绝加载。 */
function traceId(uid: string) {
  let n = 2166136261;
  for (const ch of uid) n = Math.imul(n ^ ch.charCodeAt(0), 16777619);
  return (n >>> 0) + 1000000;
}

/** 只从已安装包的原始目录编译。自建书、工坊及用户改写均走 userLore 的纯文本入口。 */
export function packLore(books: readonly WorldBook[], projection: number): LoreEntry[] {
  const ids = new Set<number>();
  const lore: LoreEntry[] = [];
  for (const book of books) {
    if (book.partition === 'creative_workshop' || book.partition === 'system_core') continue;
    for (const e of book.entries) {
      if (!e.enabled || e.extra?.workshop || (book.partition === 'character' && e.key.length))
        continue;
      const turn = e.extra?.turn;
      // 协议由楼层清单明确选用；空受众的成对分区标签仍需成对保留。
      if (
        !turn &&
        !isLoreEntryVisibleTo('story', book, e) &&
        !isLoreEntryVisibleTo('direct_main', book, e) &&
        !(e.constant && /^<\/?[^<>]+>$/.test(e.content.trim()))
      )
        continue;
      const id = turn?.projection ? projection : traceId(e.uid);
      if (ids.has(id)) throw new Error('内容包楼层条目标识重复：' + e.uid);
      ids.add(id);
      const depth = turn?.depth;
      if (depth !== undefined && (!Number.isSafeInteger(depth) || depth < 0 || depth > 1000))
        throw new Error('内容包楼层插入深度无效：' + e.uid);
      lore.push({
        id,
        uid: e.uid,
        order: e.order,
        nsfw: isNsfwEntry(e),
        dependsOn: e.extra?.lore?.dependsOn,
        activation: e.extra?.lore?.activation,
        constant: e.constant ?? !e.key.length,
        keys: e.key,
        secondary: e.keysecondary,
        all: e.selectiveLogic === 3,
        position: depth !== undefined ? 4 : e.position === 0 ? 0 : 1,
        depth: depth ?? 4,
        sticky: 0,
        exclude: true,
        prevent: true,
        content: e.content.replace(/\r\n?/g, '\n'),
      });
    }
  }
  if (!lore.some((e) => e.id === projection && e.constant && !e.nsfw))
    throw new Error('内容包缺少楼层变量展示条目，请更新内容包');
  return lore;
}
