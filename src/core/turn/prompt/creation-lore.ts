import { applyNsfwMode, filterNsfwText, isNsfwEntry, nsfwEnabled } from '../../content/nsfw-filter';
import { uidPartition } from '../../content/worldbook-uid';
import type { WorldBookEntry } from '../../types/types';
import { row } from '../actions/shared';
import { isDlcEntry, type CreatedRole } from '../creation';
import type { LoreEntry } from './types';

/** 仅编辑过的目录项。缺省正文时仍由受信目录提供模板，null 表示删除或当前不可见。 */
export type CreationOverrides = Record<
  string,
  {
    order: number;
    keys: string[];
    secondary: string[];
    all: boolean;
    text?: string;
  } | null
>;

function nativeEntry(base: LoreEntry[], entry: WorldBookEntry) {
  // 原卡使用另一套数字 ID。仅以原目录的排序与完整有序关键词匹配，不能用玩家改过的词删除别项。
  const matches = base.filter(
    (candidate) =>
      candidate.order === entry.order &&
      candidate.keys.length === entry.key.length &&
      candidate.keys.every((key, index) => key === entry.key[index]),
  );
  if (entry.key.length && matches.length === 1) return matches[0];
  const exact = matches.filter((candidate) => candidate.content.trim() === entry.content.trim());
  return exact.length === 1 ? exact[0] : entry.key.length && matches.length > 1 ? null : undefined;
}

// 使用父楼的世界时间，重抽时不能读设备时间。只允许日期字符进入后续宏和模板解析。
function coreText(content: string, time: unknown) {
  const clock =
    typeof time === 'string'
      ? /^([\p{L}\d ·]*\d{1,4}年-\d{1,2}月-\d{1,2}日)-((?:星期|周)[一二三四五六日天])-((?:[01]?\d|2[0-3]):[0-5]\d)$/u.exec(
          time,
        )
      : null;
  return content
    .replace(/\{\{date\}\}/g, clock?.[1] ?? '日期未定')
    .replace(/\{\{weekday\}\}/g, clock?.[2] ?? '星期未定')
    .replace(/\{\{time\}\}/g, clock?.[3] ?? '时刻未定')
    .replace(/\{\{roll:(1d\d+)\}\}/g, '{{roll $1}}');
}

/** 存档只选 UID。玩家改写的正文只在模板求值结束后按命中的编号取回。 */
export function creationLore(
  base: LoreEntry[],
  role: CreatedRole,
  entries: readonly WorldBookEntry[],
  stat: Record<string, unknown>,
  overrides?: CreationOverrides,
  plainText?: Map<number, string>,
): LoreEntry[] {
  const enabled = new Set(role.characters.map((e) => e.uid));
  const disabled = new Set(role.disabledCharacters.map((e) => e.uid));
  const dlc = role.dlcEntryUids && new Set(role.dlcEntryUids);
  const pinned = dlc ? base.filter((e) => e.pinnedDlc) : [];
  const removed = new Set(pinned.map((e) => e.id));
  const added: LoreEntry[] = [];
  const maxId = base.reduce((value, e) => Math.max(value, e.id), 0);
  const explicit = nsfwEnabled();
  const byUid = new Map(base.filter((item) => item.uid).map((item) => [item.uid, item]));
  const fromPack = byUid.size > 0;
  for (const [index, e] of entries.entries()) {
    if (e.extra?.workshop) continue;
    const partition = uidPartition(e.uid);
    const core = partition === 'system_core';
    const character = partition === 'character' && e.key.some((k) => k.trim());
    const expansion = !core && dlc && isDlcEntry(e);
    // 旧档仍由原目录决定扩展的启用状态，人物目录的首尾标签不属于创角候选。
    if (!core && !character && !expansion) continue;
    const companions = e.extra?.turn?.withCores;
    const selected = core
      ? role.core?.uid === e.uid || !!companions?.includes(role.core?.uid ?? '')
      : expansion
        ? dlc.has(e.uid) && !(character && disabled.has(e.uid))
        : enabled.has(e.uid) && !disabled.has(e.uid);
    // 包目录中的人物与核心仅在这里按档加入，不能按关键词误删同名的其他条目。
    const native = fromPack
      ? byUid.get(e.uid)
      : nativeEntry(expansion && pinned.length ? pinned : base, e);
    if (native === null) continue;
    const override = overrides?.[e.uid];
    if (!selected || (!explicit && isNsfwEntry(e)) || override === null) {
      if (native) removed.add(native.id);
      continue;
    }
    if (native && !override) {
      removed.delete(native.id);
      continue;
    }
    if (native) removed.add(native.id);
    const id = native?.id ?? maxId + index + 1;
    if (override?.text !== undefined) {
      // 空占位保留原生二级关键词、黏性和递归触发，不把本地文本交给宏或模板。
      if (!override.text || !plainText) continue;
      plainText.set(id, applyNsfwMode(override.text, explicit));
    }

    const source = filterNsfwText(e.content).replace(/\r\n?/g, '\n');
    const depth = expansion ? e.extra?.turn?.depth : undefined;
    const position = e.position === 0 || e.position === 4 ? e.position : 1;
    const content =
      override?.text !== undefined
        ? ''
        : (native?.content ?? (core ? coreText(source, row(stat.世界).时间) : source));
    added.push({
      // 按目录位置分配，切换勾选不会使其余条目复用别人的编号。
      id,
      ...(fromPack ? { uid: e.uid, dependsOn: e.extra?.lore?.dependsOn } : {}),
      ...(expansion && { activation: e.extra?.lore?.activation }),
      order: override?.order ?? e.order,
      constant:
        (core && !companions) ||
        (native?.constant ?? (!!expansion && (e.constant ?? !e.key.length))),
      keys: override?.keys ?? e.key,
      secondary: override?.secondary ?? e.keysecondary,
      all: override?.all ?? e.selectiveLogic === 3,
      position: native?.position ?? (depth !== undefined ? 4 : position),
      depth: native?.depth ?? depth ?? 4,
      sticky: native?.sticky ?? 0,
      exclude: native?.exclude ?? true,
      prevent: native?.prevent ?? true,
      // 同位置的条目会合并后再渲染。分别保持块作用域，否则多人同时命中会重复声明局部常量。
      content: !native && content.includes('<%') ? '<% { %>' + content + '<% } %>' : content,
    });
  }
  return base.filter((e) => !removed.has(e.id)).concat(added);
}
