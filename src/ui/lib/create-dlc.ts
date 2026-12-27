import { isDlcBook, dlcLabel } from '@engine/turn/creation';
import type { WorldBook } from '@engine/types/types';
import { confirmDialog } from './confirm-dialog';

export type DlcCategory = '角色' | '事件' | '扩展';
export interface DlcGroup {
  name: string;
  type: DlcCategory;
  uids: string[];
  titles: string[];
  author: string;
  description: string;
  requires: string[];
  excludes: string[];
  defaultEnabled: boolean;
}

/** 原卡以第三段标签命名一组。展示信息只取自标题，不能把世界书正文当作简介。 */
export function collectDlcGroups(books: readonly WorldBook[]): DlcGroup[] {
  const groups = new Map<string, DlcGroup>();
  for (const book of books) {
    if (!isDlcBook(book)) continue;
    for (const entry of book.entries) {
      const match = dlcLabel(entry);
      if (!match) continue;
      const [, type, name, suffix] = match;
      let group = groups.get(name);
      if (!group) {
        group = {
          name,
          type: type as DlcCategory,
          uids: [],
          titles: [],
          author: '',
          description: '',
          requires: [],
          excludes: [],
          defaultEnabled: true,
        };
        groups.set(name, group);
      }
      group.uids.push(entry.uid);
      group.defaultEnabled &&= entry.enabled;
      for (const [, symbol, dep] of suffix.matchAll(/\[([<!>])([^\]]+)\]/g)) {
        const list = symbol === '<' ? group.requires : group.excludes;
        if (!list.includes(dep)) list.push(dep);
      }
      const label = suffix.replace(/\[[<!>][^\]]+\]/g, '').trim();
      const note = label.match(/[（(]([^()（）]+)[)）]$/);
      const title = label.slice(0, note?.index).trim();
      if (title && !group.titles.includes(title)) group.titles.push(title);
      if (note && !group.description) {
        const text = note[1];
        const split = text.indexOf('-');
        if (split > 0) group.author = text.slice(0, split).trim();
        group.description = text.slice(split + 1).trim();
      }
    }
  }
  const alias = (name: string) =>
    !groups.has(name) && groups.has('种族-' + name) ? '种族-' + name : name;
  for (const group of groups.values()) {
    group.requires = group.requires.map(alias);
    group.excludes = group.excludes.map(alias);
  }
  return [...groups.values()].sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));
}

/** 按当前目录重新求前置闭包，移除失效的引用与残缺的依赖链。 */
export function resolveDlc(
  groups: readonly DlcGroup[],
  selected: ReadonlySet<string>,
): Set<string> {
  const byName = new Map(groups.map((group) => [group.name, group]));
  const next = new Set<string>();
  function add(name: string) {
    const group = byName.get(name);
    if (!group || next.has(name)) return;
    next.add(name);
    group.requires.forEach(add);
  }
  selected.forEach(add);
  dropUnresolved(groups, next);
  return next;
}

function dropUnresolved(groups: readonly DlcGroup[], next: Set<string>) {
  let changed;
  do {
    changed = false;
    for (const group of groups) {
      if (next.has(group.name) && group.requires.some((name) => !next.has(name))) {
        next.delete(group.name);
        changed = true;
      }
    }
  } while (changed);
}

/** 角色快捷勾选与 DLC 面板共用同一份联动确认，取消时不修改原集合。 */
export async function toggleDlc(
  groups: readonly DlcGroup[],
  selected: ReadonlySet<string>,
  group: DlcGroup,
) {
  const next = new Set(selected);
  if (next.has(group.name)) {
    next.delete(group.name);
    dropUnresolved(groups, next);
  } else {
    const required = resolveDlc(groups, new Set([group.name]));
    const conflicts = groups
      .filter((item) => required.has(item.name))
      .flatMap((item) => item.excludes);
    for (const item of groups) {
      if (conflicts.includes(item.name) || item.excludes.some((name) => required.has(name)))
        next.delete(item.name);
    }
    dropUnresolved(groups, next);
    if (!required.has(group.name) || conflicts.some((name) => required.has(name))) {
      await confirmDialog({
        title: '无法启用',
        message: `「${group.name}」的前置内容缺失或相互冲突。`,
        hideCancel: true,
      });
      return;
    }
    required.forEach((name) => next.add(name));
  }
  const added = [...next].filter((name) => name !== group.name && !selected.has(name));
  const removed = [...selected].filter((name) => name !== group.name && !next.has(name));
  if (added.length || removed.length) {
    const ok = await confirmDialog({
      title: `${next.has(group.name) ? '启用' : '停用'}「${group.name}」`,
      message: [
        added.length ? '同时启用 ' + added.join('、') : '',
        removed.length ? '同时停用 ' + removed.join('、') : '',
      ]
        .filter(Boolean)
        .join('\n'),
      confirmLabel: '一并调整',
    });
    if (!ok) return;
  }
  return next;
}
