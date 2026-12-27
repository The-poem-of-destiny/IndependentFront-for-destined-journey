import { it, expect, vi } from 'vitest';
import type { WorldBook } from '@engine/types/types';
import { collectDlcGroups, resolveDlc, toggleDlc } from '@ui/lib/create-dlc';
import { confirmDialog } from '@ui/lib/confirm-dialog';
vi.mock('@ui/lib/confirm-dialog', () => ({ confirmDialog: vi.fn() }));

function book(labels: string[]) {
  return {
    partition: 'dlc',
    builtIn: true,
    entries: labels.map((name, i) => ({
      name,
      uid: String(i),
      enabled: i !== 0,
      content: '正文不可展示',
    })),
  } as WorldBook;
}

it('仅收录内置原书的 DLC 标签，跨分区归组，整组全部开启才算默认开启', () => {
  const base = book([
    '[DLC][角色][同伴][<山民]伙伴(记录员-随行的伙伴)',
    '[DLC][扩展][种族-山民]山民',
    '无标签',
  ]);
  const extra = book(['', '[DLC][角色][同伴]图鉴']);
  extra.entries[1].uid = '3';
  const user = book(['[DLC][角色][用户]用户']);
  const groups = collectDlcGroups([
    base,
    { ...extra, partition: 'character' },
    { ...user, builtIn: false },
    { ...user, partition: 'creative_workshop' },
  ]);
  expect(groups).toHaveLength(2);
  expect(groups.find((group) => group.name === '同伴')).toMatchObject({
    type: '角色',
    uids: ['0', '3'],
    titles: ['伙伴', '图鉴'],
    requires: ['种族-山民'],
    author: '记录员',
    description: '随行的伙伴',
    defaultEnabled: false,
  });
  expect(JSON.stringify(groups)).not.toContain('正文不可展示');
});

it('依赖链启用和反向停用均需确认，取消不改变选择，缺件与循环不会卡住', async () => {
  const groups = collectDlcGroups([
    book([
      '[DLC][角色][甲][<乙]',
      '[DLC][事件][乙][<丙]',
      '[DLC][扩展][丙]',
      '[DLC][扩展][丁][<缺件]',
      '[DLC][扩展][戊][<己]',
      '[DLC][扩展][己][<戊]',
    ]),
  ]);
  const item = (name: string) => groups.find((group) => group.name === name)!;
  const selected = new Set<string>();
  vi.mocked(confirmDialog).mockResolvedValueOnce(false).mockResolvedValue(true);
  expect(await toggleDlc(groups, selected, item('甲'))).toBeUndefined();
  expect(selected.size).toBe(0);
  const linked = await toggleDlc(groups, selected, item('甲'));
  expect(linked).toEqual(new Set(['甲', '乙', '丙']));
  expect(await toggleDlc(groups, linked!, item('丙'))).toEqual(selected);
  expect(await toggleDlc(groups, selected, item('丁'))).toBeUndefined();
  expect(resolveDlc(groups, new Set(['戊', '丁', '未知']))).toEqual(new Set(['戊', '己']));
});
