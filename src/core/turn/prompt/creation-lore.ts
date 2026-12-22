import { isNsfwEntry, nsfwEnabled } from '../../content/nsfw-filter';
import { uidPartition } from '../../content/worldbook-uid';
import type { WorldBookEntry } from '../../types/types';
import { row } from '../actions/shared';
import type { CreatedRole } from '../creation';
import type { LoreEntry } from './types';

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

/** 存档只选 UID。模板、触发词和排序均取自当前受信任的内置目录。 */
export function creationLore(
  base: LoreEntry[],
  role: CreatedRole,
  entries: readonly WorldBookEntry[],
  stat: Record<string, unknown>,
): LoreEntry[] {
  const enabled = new Set(role.characters.map((e) => e.uid));
  const disabled = new Set(role.disabledCharacters.map((e) => e.uid));
  const removed = new Set<number>();
  const added: LoreEntry[] = [];
  const maxId = base.reduce((value, e) => Math.max(value, e.id), 0);
  const explicit = nsfwEnabled();
  for (const [index, e] of entries.entries()) {
    if (e.extra?.workshop) continue;
    const partition = uidPartition(e.uid);
    const core = partition === 'system_core' && role.core?.uid === e.uid;
    const hidden = !explicit && isNsfwEntry(e);
    if (!core) {
      if (partition !== 'character' || !e.key.some((k) => k.trim())) continue;
      // 两套目录没有共用的数字 ID。只在排序和完整有序关键词唯一对应时关掉原卡人物。
      const matches = base.filter(
        (entry) =>
          entry.order === e.order &&
          entry.keys.length === e.key.length &&
          entry.keys.every((key, i) => key === e.key[i]),
      );
      if (matches.length === 1 && (disabled.has(e.uid) || hidden)) removed.add(matches[0].id);
      if (matches.length || !enabled.has(e.uid) || disabled.has(e.uid)) continue;
    }
    if (hidden) continue;

    const source = e.content.replace(/\r\n?/g, '\n');
    const content = core ? coreText(source, row(stat.世界).时间) : source;
    added.push({
      // 按目录位置分配，切换勾选不会使其余条目复用别人的编号。
      id: maxId + index + 1,
      order: e.order,
      constant: core,
      keys: e.key,
      secondary: e.keysecondary,
      all: e.selectiveLogic === 3,
      position: e.position === 0 || e.position === 4 ? e.position : 1,
      depth: 4,
      sticky: 0,
      exclude: true,
      prevent: true,
      // 同位置的条目会合并后再渲染。分别保持块作用域，否则多人同时命中会重复声明局部常量。
      content: content.includes('<%') ? '<% { %>' + content + '<% } %>' : content,
    });
  }
  return base.filter((e) => !removed.has(e.id)).concat(added);
}
