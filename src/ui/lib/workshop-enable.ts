/**
 * workshop-enable.ts — 工坊项目「启用轴」纯函数（Phase 1 / P1-5）
 *
 * 设计: docs/planning/2026-07-31-creative-workshop-compat-design.md D10/D12
 *
 * 楼层存档使用项目引用，运行时再从本机安装目录读取世界书和美化规则。
 * 旧楼层档按完整条目 UID 集合识别，非楼层存档仍使用 metadata.enabledWorldBookEntries。
 *
 * 纯度约束: 无 I/O、无 Dexie、无 Vue、无浏览器全局。
 */
import type { BeautifierRule, WorkshopProject, WorldBook } from '@engine/types/types';
import type { CreationEntry } from '@engine/turn/creation';
import {
  WORKSHOP_PARTITION,
  workshopBookId,
  workshopRuleId,
} from '@engine/workshop/workshop-types';

import { uidPartition } from '@engine/content/worldbook-uid';

/**
 * 一个可勾选的工坊项目 —— 项目元数据 + 它展开成的那组 uid。
 *
 * `tags` / `description` 必须原样带到 UI: D12 明确不做命定核心冲突拦截，
 * 「显著展示 tags 与简介，由用户判断」是本设计里唯一的冲突提示手段。
 */
export interface WorkshopEnableOption {
  projectId: string;
  name: string;
  description: string;
  authorName: string;
  version: string;
  tags: string[];
  /** 该项目全部条目的 uid（升序、去重）。空数组 = 项目装着但没有世界书条目（可能只带正则） */
  entryUids: string[];
  /** 纯美化项目也可在楼层存档中启用。 */
  hasRules?: boolean;
}

/**
 * 已装项目 + 全量世界书 → 可勾选项列表。
 *
 * 以 `projects`（`workshopProjects` 表）为准而非以书为准: **未安装的项目不出现在列表**，
 * 而残留的书（理论上不该有）也不会凭空造出一个没有元数据的勾选项。
 * 找不到对应书 / 书里没条目的项目仍会出现，只是 `entryUids` 为空 —— 由 UI 标注，
 * 不在这里静默过滤掉（用户装了它，看不到会以为没装上）。
 */
export function buildWorkshopEnableOptions(
  projects: readonly WorkshopProject[],
  books: readonly WorldBook[],
  rules: readonly BeautifierRule[] = [],
): WorkshopEnableOption[] {
  const bookById = new Map<string, WorldBook>();
  for (const book of books) {
    if (book?.partition === WORKSHOP_PARTITION && typeof book.id === 'string') {
      bookById.set(book.id, book);
    }
  }
  const options: WorkshopEnableOption[] = [];
  for (const project of projects) {
    if (!project || typeof project.id !== 'string' || !project.id) continue;
    const book = bookById.get(workshopBookId(project.id));
    const uids = new Set<string>();
    for (const entry of book?.entries ?? []) {
      if (uidPartition(entry.uid) === WORKSHOP_PARTITION) uids.add(entry.uid);
    }
    options.push({
      projectId: project.id,
      name: project.name || project.id,
      description: project.description || '',
      authorName: project.authorName || '',
      version: project.installedVersion || project.version || '',
      tags: Array.isArray(project.tags) ? [...project.tags] : [],
      entryUids: [...uids].sort((a, b) => a.localeCompare(b)),
      hasRules: rules.some((rule) => rule.id.startsWith(workshopRuleId(project.id, ''))),
    });
  }
  return options;
}

/** 楼层档只留项目引用，避免写入过期正文，也能引用只有美化规则的项目。 */
export function workshopReference(option: WorkshopEnableOption): CreationEntry {
  return { uid: workshopBookId(option.projectId), name: option.name, keys: [], order: 0 };
}

/** 新档按书引用读取。旧楼层档仍按完整的条目 UID 集合识别，残缺选择需重新勾选。 */
export function floorWorkshopProjectIds(
  options: readonly WorkshopEnableOption[],
  save: { workshopEntries: readonly Pick<CreationEntry, 'uid'>[] },
): string[] {
  const ids = new Set(save.workshopEntries.map((entry) => entry.uid));
  return options
    .filter(
      (o) =>
        ids.has(workshopBookId(o.projectId)) ||
        (o.entryUids.length > 0 && o.entryUids.every((uid) => ids.has(uid))),
    )
    .map((o) => o.projectId);
}

/** 一个项目展开成的存档 token（D12: 勾一个项目 = 写入其**全部**条目） */
export function workshopTokensFor(option: WorkshopEnableOption): string[] {
  return [...option.entryUids];
}

/**
 * 该项目在这份 token 里算不算「已启用」。
 *
 * 要求**全部**条目在场: 项目是一个作品（D12），少一条就不是用户勾的那个东西，
 * 显示成半启用只会让人以为自己勾过。没有条目的项目恒为 false —— 它没有可启用之物。
 */
export function isWorkshopProjectEnabled(
  option: WorkshopEnableOption,
  tokens: readonly string[],
): boolean {
  if (option.entryUids.length === 0) return false;
  const present = new Set(tokens);
  return option.entryUids.every((uid) => present.has(uid));
}

/** 回读: 这份 token 里哪些项目是勾着的（顺序随 options） */
export function selectedWorkshopProjectIds(
  options: readonly WorkshopEnableOption[],
  tokens: readonly string[],
): string[] {
  return options.filter((o) => isWorkshopProjectEnabled(o, tokens)).map((o) => o.projectId);
}

/**
 * 把一份「勾了哪些项目」写回 token 数组。
 *
 * 先清掉 creative_workshop 分区的 UID，再按勾选重铺。
 * - 取消勾选 → 该项目的串一条不剩（否则半残留会让下次回读显示成还勾着）。
 * - 已卸载项目留下的陈旧串一并清掉 —— 它指向的条目已经不存在，留着只会让
 *   「面板显示没勾任何项目、实际却过滤着整个分区」这种鬼状态永久化。
 *
 * 非工坊分区的 UID 原样按序保留 —— 三条轴互不干扰
 * 是这个函数最重要的性质。
 */
export function applyWorkshopSelection(
  tokens: readonly string[],
  options: readonly WorkshopEnableOption[],
  enabledProjectIds: readonly string[] | ReadonlySet<string>,
): string[] {
  const enabled =
    enabledProjectIds instanceof Set ? enabledProjectIds : new Set(enabledProjectIds as string[]);
  const kept = tokens.filter((t) => uidPartition(t) !== WORKSHOP_PARTITION);
  const added: string[] = [];
  const seen = new Set<string>();
  for (const option of options) {
    if (!enabled.has(option.projectId)) continue;
    for (const token of workshopTokensFor(option)) {
      if (seen.has(token)) continue;
      seen.add(token);
      added.push(token);
    }
  }
  return [...kept, ...added];
}
