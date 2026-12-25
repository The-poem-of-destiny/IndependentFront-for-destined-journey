import { expect, it } from 'vitest';
import type { WorldBook, WorldBookEntry } from '@engine/types/types';
import { packLore } from '@engine/turn/prompt/pack-lore';
import { userLore } from '@engine/turn/prompt/user-lore';
import { selectLore } from '@engine/turn/prompt/world';
import type { CardPrompt } from '@engine/turn/prompt/types';

function entry(key: string, content = key): WorldBookEntry {
  return {
    uid: 'sample:faction/' + key,
    name: key,
    content,
    enabled: true,
    constant: false,
    key: ['港口'],
    keysecondary: [],
    order: 1,
    selectiveLogic: 0,
    position: 0,
    extra: { lore: { audiences: ['direct_main'] } },
  };
}
const view = { ...entry('view'), constant: true, extra: { turn: { projection: true, depth: 1 } } };
const books = (...entries: WorldBookEntry[]) =>
  [{ id: 'faction', partition: 'faction', entries: [view, ...entries] }] as WorldBook[];
const ctx = { location: '沿海-码头', recentText: '港口' };

it('只按内容包 UID 覆盖同词同序条目，玩家正文始终作为纯文本', () => {
  const base = books(entry('first'), entry('second'));
  const lore = packLore(base, 42);
  const card = { lore, projection: 42 } as CardPrompt;
  const edited = structuredClone(base);
  edited[0].entries[1].content = '<% throw Error() %>改写';
  const changed = userLore(edited, base, card, ctx, new Set());
  expect(changed.excludedLore).toEqual([lore[1].id]);
  expect(changed.lore.join('')).toContain('改写');
  expect(changed.lore.join('')).not.toContain('<%');
  edited[0].entries[1].enabled = false;
  expect(userLore(edited, base, card, ctx, new Set()).lore).toEqual([]);
  expect(packLore(books(entry('second'), entry('first')), 42)[1].id).toBe(lore[2].id);
  expect(() => packLore([], 42)).toThrow('变量展示');
});

it('按当前地点和关键词激活，依赖去重，读取条件和禁用状态均不能绕过', () => {
  const port = entry('port'),
    coast = entry('coast'),
    hidden = entry('hidden');
  port.extra!.lore!.activation = { locations: ['码头'] };
  port.extra!.lore!.dependsOn = [coast.uid, hidden.uid];
  coast.key = ['海岸'];
  coast.extra!.lore!.dependsOn = [port.uid];
  hidden.extra!.lore!.activation = { readWhen: { any: [{ locations: ['他处'] }] } };
  const select = () =>
    selectLore(
      packLore(books(port, coast, hidden), 42),
      ['观察'],
      {},
      (_, text) => text,
      [],
      ctx,
    ).selected.map((s) => s.entry.uid);
  expect(select()).toEqual([view.uid, port.uid, coast.uid]);
  coast.enabled = false;
  expect(select()).toEqual([view.uid, port.uid]);
});
