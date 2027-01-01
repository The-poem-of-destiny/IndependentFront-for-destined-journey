import { afterEach, expect, it } from 'vitest';
import { workshopBookId } from '@engine/workshop/workshop-types';
import {
  clearWorkshopPrompts,
  registerWorkshopPrompt,
  selectedWorkshopPrompts,
} from '@ui/lib/workshop-prompts';

const a = Symbol('帧甲');
const b = Symbol('帧乙');
const entry = {
  owner: a,
  projectId: '项目',
  saveId: '存档',
  messageId: '前楼',
  key: '提示',
  text: '北风',
  depth: 1,
  authorized: () => true,
};
const selected = new Set([workshopBookId('项目')]);
const history = [
  { id: '前楼', kind: 'story' },
  { id: '本地', kind: 'local' },
];
const read = () => selectedWorkshopPrompts('存档', history, selected);
afterEach(() => {
  clearWorkshopPrompts(a);
  clearWorkshopPrompts(b);
});

it('当前分支最后一条非本地消息、作品和存档必须同时匹配', () => {
  registerWorkshopPrompt(entry);
  expect(read()).toEqual([{ projectId: '项目', text: '北风', depth: 1 }]);
  expect(selectedWorkshopPrompts('另存档', history, selected)).toEqual([]);
  expect(selectedWorkshopPrompts('存档', history, new Set())).toEqual([]);
  expect(selectedWorkshopPrompts('存档', [{ id: '本地', kind: 'local' }], selected)).toEqual([]);
  expect(
    selectedWorkshopPrompts('存档', [...history, { id: '新楼', kind: 'story' }], selected),
  ).toEqual([]);
  registerWorkshopPrompt({ ...entry, messageId: '新楼', text: '不同上下文' });
  expect(read()[0].text).toBe('北风');
});

it('只为实际发送的背景复核原授权，不依赖旧卡片，撤权不再允许复用', () => {
  let enabled = true;
  registerWorkshopPrompt({ ...entry, authorized: () => enabled });
  registerWorkshopPrompt({ ...entry, owner: b, authorized: () => false });
  const checks: (() => boolean)[] = [];
  expect(selectedWorkshopPrompts('存档', history, selected, checks)).toEqual(read());
  expect(checks).toHaveLength(1);
  clearWorkshopPrompts(a);
  expect(read()).toEqual([]);
  expect(checks[0]()).toBe(true);
  enabled = false;
  expect(checks[0]()).toBe(false);
});

it('同帧同名更新或删除，换帧清理不会删掉另一个帧的同名补充', () => {
  registerWorkshopPrompt(entry);
  registerWorkshopPrompt({ ...entry, text: '海风' });
  registerWorkshopPrompt({ ...entry, owner: b, text: '不同帧' });
  expect(read().map((p) => p.text)).toEqual(['海风', '不同帧']);
  const current = read();
  current[0].text = '修改副本';
  expect(read()[0].text).toBe('海风');
  clearWorkshopPrompts(b);
  expect(read().map((p) => p.text)).toEqual(['海风']);
  registerWorkshopPrompt({ ...entry, text: '  ' });
  expect(read()).toEqual([]);
});

it('拒绝畸形数据，更新失败保留旧值，所有帧合计不超八项和 8192 字', () => {
  registerWorkshopPrompt(entry);
  for (const fields of [
    { key: ' ' },
    { key: 'x'.repeat(257) },
    { key: 'x\nx' },
    { text: '\0' },
    { text: '长'.repeat(8193) },
    { depth: -1 },
    { depth: 1001 },
    { depth: 1.5 },
    { depth: NaN },
  ])
    registerWorkshopPrompt({ ...entry, text: '新值', ...fields });
  expect(read().map((p) => p.text)).toEqual(['北风']);
  registerWorkshopPrompt({ ...entry, key: '第二项', text: '长'.repeat(8190) });
  registerWorkshopPrompt({ ...entry, text: '多一字' });
  registerWorkshopPrompt({ ...entry, owner: b, key: '第三项' });
  expect(read().map((p) => p.text.length)).toEqual([2, 8190]);
  clearWorkshopPrompts(a);
  for (let i = 0; i < 9; i++) registerWorkshopPrompt({ ...entry, key: String(i) });
  expect(read()).toHaveLength(8);
  clearWorkshopPrompts(b);
  expect(read()).toHaveLength(8);
});
