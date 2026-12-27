import { expect, it } from 'vitest';
import type { WorldBook, WorldBookEntry } from '@engine/types/types';
import { packLore } from '@engine/turn/prompt/pack-lore';
import { creationEntries, type CreatedRole } from '@engine/turn/creation';
import { creationLore } from '@engine/turn/prompt/creation-lore';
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

const role: CreatedRole = {
  name: '旅人',
  persona: '',
  openingPrompt: '出发',
  characters: [],
  disabledCharacters: [],
  extraEntries: [],
};

it('同一本书按档关闭默认 DLC、启用无旧版受众的扩展，同词同序的普通条目与旧档不受影响', () => {
  const normal = entry('normal');
  const initial = { ...entry('initial'), name: '[DLC][扩展][渡口]沿岸' };
  const added = {
    ...entry('added'),
    name: '[DLC][事件][灯塔]夜雾',
    enabled: false,
    keysecondary: ['夜晚'],
    extra: { lore: { audiences: [] } },
  };
  const always = { ...added, uid: 'sample:faction/light', key: [], constant: true };
  const source = books(normal, initial, added, always);
  source[0].builtIn = true;
  const base = packLore(source, 42);
  const catalog = creationEntries(source);
  expect(catalog).toEqual([initial, added, always]);
  const compiled = (uids: string[]) =>
    creationLore(base, { ...role, dlcEntryUids: uids }, catalog, {});
  expect(compiled([]).map((e) => e.uid)).toEqual([view.uid, normal.uid]);
  expect(compiled([initial.uid, initial.uid])).toEqual(base);
  const expanded = compiled([added.uid, always.uid, 'unknown']);
  const active = (text: string) =>
    selectLore(expanded, [text], {}, (_, value) => value).selected.map((s) => s.entry.uid);
  expect(active('港口')).toContain(always.uid);
  expect(active('港口')).not.toContain(added.uid);
  expect(active('夜晚的港口')).toContain(added.uid);
  expect(active('夜晚的港口')).not.toContain(initial.uid);
  expect(creationLore(base, role, catalog, {})).toEqual(base);
  expect(base.map((e) => e.uid)).toEqual([view.uid, normal.uid, initial.uid]);
});

it('DLC 目录的本地改写仅按本档勾选进入纯文本路径，既不重复注入也不执行模板', () => {
  const dlc = { ...entry('harbor'), name: '[DLC][扩展][渡口]沿岸' };
  const source = books(dlc);
  source[0].builtIn = true;
  const edited = structuredClone(source);
  edited[0].entries[1].content = '<% throw Error() %>港湾改写';
  const lore = packLore(source, 42);
  const extra = userLore(
    edited,
    source,
    { lore, projection: 42 } as CardPrompt,
    ctx,
    new Set(),
    new Set(),
    true,
  );
  expect(extra.lore).toEqual([]);
  const plain = new Map<number, string>();
  const render = (dlcEntryUids: string[]) =>
    creationLore(
      lore,
      { ...role, dlcEntryUids },
      creationEntries(source),
      {},
      extra.creationOverrides,
      plain,
    );
  expect(render([])).toEqual([lore[0]]);
  expect(plain.size).toBe(0);
  expect(render([dlc.uid])[1].content).toBe('');
  expect(plain.get(lore[1].id)).toContain('港湾改写');
  expect(plain.get(lore[1].id)).not.toContain('<%');
});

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
