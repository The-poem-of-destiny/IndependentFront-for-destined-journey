import type { Activation, LoreEntry } from './types';

export type Selected = { entry: LoreEntry; content: string; activation: Activation };

// 隔离酒馆实际运行配置为深度 2、子串、不带姓名、不区分大小写、递归。
function matches(text: string, original: string) {
  const key = original.trim().toLowerCase();
  return !!key && text.includes(key);
}

export function selectLore(
  entries: LoreEntry[],
  history: string[],
  previous: Record<string, number>,
  expand: (id: string, text: string) => string,
  scanOnly: string[] = [],
) {
  const size = history.length;
  let scan = [...history.slice(-2), ...scanOnly].join('\n').toLowerCase();
  const selected = new Map<number, Selected>();
  const sticky: Record<string, number> = {};
  const sorted = [...entries].sort(
    (a, b) =>
      Number(previous[b.id] > size) - Number(previous[a.id] > size) ||
      b.order - a.order ||
      a.id - b.id,
  );
  for (let pass = 0; pass <= entries.length; pass++) {
    const batch: string[] = [];
    for (const entry of sorted) {
      const { id } = entry;
      if (selected.has(id) || (pass && entry.exclude)) continue;
      let activation: Activation;
      if (entry.constant) activation = { id, reason: 'constant' };
      else if (previous[id] > size) activation = { id, reason: 'sticky' };
      else {
        const hit = (k: string) => matches(scan, k);
        const key = entry.keys.find(hit);
        if (
          !key ||
          (entry.secondary.length &&
            !(entry.all ? entry.secondary.every(hit) : entry.secondary.some(hit)))
        )
          continue;
        activation = { id, reason: pass ? 'recursive' : 'keyword', key };
      }
      if (entry.sticky) sticky[id] = previous[id] > size ? previous[id] : size + entry.sticky;
      const content = expand('lore.' + id, entry.content);
      selected.set(id, { entry, content, activation });
      if (!entry.prevent && content) batch.push(content);
    }
    if (!batch.length) break;
    scan += '\n' + batch.join('\n').toLowerCase();
  }
  return { selected: [...selected.values()], sticky };
}
