import {
  filterNsfwBooks,
  filterNsfwText,
  isNsfwEntry,
  nsfwEnabled,
} from '../../content/nsfw-filter';
import { resolveLoreDependenciesForAgent } from '../../content/lore-routing';
import { matchKeyword } from '../../content/worldbook-loader';
import { deepEqualVars } from '../../ejs/ejs-vars-diff';
import type { LoreReadContext, WorldBook, WorldBookEntry } from '../../types/types';
import { extractBuilderProfiles, stripBuilderBlocks } from '../visual-profile';
import { isDlcBook, isDlcEntry } from '../creation';
import type { CardPrompt } from './types';
import type { CreationOverrides } from './creation-lore';

function plainLore(entry: WorldBookEntry, stripBuilder = false) {
  const source = stripBuilder ? stripBuilderBlocks(entry.content) : entry.content;
  const text = filterNsfwText(source);
  return text.trim()
    ? JSON.stringify({ 世界书: filterNsfwText(entry.name), 资料: text }).replace(/</g, '\\u003c')
    : '';
}

/**
 * 主请求已加载内容包目录。只补玩家另外启用的条目，不把编辑器中的内容交给模板执行。
 * 勾选“正文”或“直出”的独立世界书均由现在的主请求读取，工坊由每档自己的勾选控制。
 */
export function userLore(
  books: readonly WorldBook[],
  original: readonly WorldBook[],
  card: CardPrompt,
  ctx: LoreReadContext,
  selected: ReadonlySet<string>,
  workshopBooks: ReadonlySet<string> = new Set(),
  hasDlcSelection = false,
) {
  const excluded = new Set<number>();
  const creationOverrides: CreationOverrides = {};
  const local: WorldBook[] = [];
  const chosen = new Map<string, { entry: WorldBookEntry; workshop?: boolean }>();
  const workshopProfiles: Record<string, Record<string, unknown>> = {};
  const byUid = new Map(card.lore.filter((e) => e.uid).map((e) => [e.uid, e.id]));
  const removeOriginal = (entry: WorldBookEntry) => {
    if (byUid.size) {
      const id = byUid.get(entry.uid);
      if (id !== undefined && id !== card.projection) excluded.add(id);
      return;
    }
    // 仅原卡对照实验没有命名空间 UID。
    const matching = card.lore.filter(
      (e) => e.order === entry.order && deepEqualVars(e.keys, entry.key),
    );
    const sameText = matching.filter((e) => e.content.trim() === entry.content.trim());
    const target =
      sameText.length === 1
        ? sameText[0]
        : entry.key.length && matching.length === 1
          ? matching[0]
          : undefined;
    if (target && target.id !== card.projection) excluded.add(target.id);
  };
  for (const book of books) {
    if (book.partition === 'creative_workshop') {
      if (!workshopBooks.has(book.id)) continue;
      for (const entry of book.entries) {
        if (!entry.enabled || (!nsfwEnabled() && isNsfwEntry(entry))) continue;
        // 静态提取启用工坊角色的视觉档案（配色、台词与立绘），不执行脚本也不污染提示词。
        Object.assign(workshopProfiles, extractBuilderProfiles(entry.content));
        // 旧版安装未保存常驻标记，沿用无关键词时常驻的兼容口径。
        const constant = entry.extra?.workshop?.constant ?? !entry.key.length;
        if (constant || matchKeyword(entry, ctx.recentText))
          chosen.set(entry.uid, { entry, workshop: true });
      }
      continue;
    }
    const base = original.find((b) => b.id === book.id);
    if (base === book || (book.builtIn && !base)) continue;
    const entries = new Map(book.entries.map((e) => [e.uid, e]));
    const catalog = base?.partition === 'system_core' || base?.partition === 'character';
    const scopedDlc = hasDlcSelection && base && isDlcBook(base);
    for (const before of base?.entries ?? []) {
      const after = entries.get(before.uid);
      // 档内选择优先于全局 enabled。DLC 和普通条目可同属一本书，逐条决定覆盖路径。
      if (catalog || (scopedDlc && isDlcEntry(before))) {
        entries.delete(before.uid);
        if (!after || after.extra?.workshop || (!nsfwEnabled() && isNsfwEntry(after))) {
          creationOverrides[before.uid] = null;
          continue;
        }
        const edited = before.content !== after.content;
        if (
          !edited &&
          before.order === after.order &&
          before.selectiveLogic === after.selectiveLogic &&
          deepEqualVars(before.key, after.key) &&
          deepEqualVars(before.keysecondary, after.keysecondary)
        )
          continue;
        creationOverrides[before.uid] = {
          order: after.order,
          keys: [...after.key],
          secondary: [...after.keysecondary],
          all: after.selectiveLogic === 3,
          ...(edited ? { text: plainLore(after) } : {}),
        };
        continue;
      }
      if (byUid.get(before.uid) === card.projection || (after && deepEqualVars(before, after)))
        entries.delete(before.uid);
      else removeOriginal(before);
    }
    if (!catalog && entries.size)
      local.push({
        ...book,
        entries: [...entries.values()].filter((e) => !e.extra?.workshop && !selected.has(e.uid)),
      });
  }

  const allowed = filterNsfwBooks(local, nsfwEnabled());
  for (const route of ['story', 'direct_main']) {
    const { entries, closures } = resolveLoreDependenciesForAgent(
      route,
      allowed,
      ctx.recentText,
      ctx,
    );
    for (const { key, entry } of entries) {
      const activation = entry.extra?.lore?.activation;
      const explicit =
        activation?.locations?.some((k) => ctx.location.includes(k)) ||
        activation?.keywords?.some((k) => ctx.recentText.includes(k)) ||
        activation?.characters?.some((k) => ctx.recentText.includes(k));
      const conditional =
        entry.key.length ||
        activation?.locations?.length ||
        activation?.characters?.length ||
        activation?.keywords?.length;
      if (conditional && !explicit && !matchKeyword(entry, ctx.recentText)) continue;
      for (const dep of closures.get(key) ?? []) chosen.set(dep.key, { entry: dep.entry });
    }
  }
  const lore = [...chosen.values()]
    .sort((a, b) => a.entry.order - b.entry.order)
    .map(({ entry, workshop }) => plainLore(entry, workshop))
    .filter(Boolean);
  return {
    lore,
    excludedLore: [...excluded],
    ...(Object.keys(creationOverrides).length ? { creationOverrides } : {}),
    ...(Object.keys(workshopProfiles).length ? { workshopProfiles } : {}),
  };
}
