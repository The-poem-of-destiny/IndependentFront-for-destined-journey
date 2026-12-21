/** @vitest-environment jsdom */
import { afterEach, expect, it, vi } from 'vitest';
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import type { JournalEntry } from '@engine/turn/floor-store';
import TurnJournal from '@ui/components/game/TurnJournal.vue';

const confirm = vi.hoisted(() => vi.fn());
vi.mock('@ui/lib/confirm-dialog', () => ({ confirmDialog: confirm }));
enableAutoUnmount(afterEach);
afterEach(() => vi.resetAllMocks());

function record(id: string, createdAt: number, values: Partial<JournalEntry> = {}): JournalEntry {
  return {
    id,
    saveId: '样本',
    floorId: '楼甲',
    createdAt,
    kind: 'discussion',
    text: '答' + id,
    input: '问' + id,
    ...values,
  };
}
function display(entries: JournalEntry[] = [], answer = '') {
  const view = mount(TurnJournal, {
    props: {
      entries,
      busy: false,
      currentModel: 'gemini-3.8-flash',
      answer,
      question: '',
      canCancel: false,
      summaryEnabled: true,
    },
  });
  const button = (text: string) => {
    const item = view.findAll('button').find((el) => el.text().startsWith(text));
    if (!item) throw new Error('按钮不存在 ' + text);
    return item;
  };
  return { view, button };
}

it('讨论按时间倒序独立展示，隐藏条目与临时回答不泄漏，重复回答只显示一次', async () => {
  const recent = record('乙', 3000, {
    text: '<nsfw>隐藏文本</nsfw><sfw>普通文本</sfw>',
    input: '问题<nsfw>隐藏提问</nsfw>',
  });
  const rows = [record('甲', 1000), record('整合', 4000, { kind: 'large' }), recent];
  const { view, button } = display(rows, recent.text);
  const cards = view.findAll('.record');
  expect(cards).toHaveLength(2);
  expect(cards[0].text()).toContain('问题');
  expect(cards[0].get('time').text()).toBeTruthy();
  expect(cards[1].text()).toContain('答甲');
  expect(view.text().match(/普通文本/g)).toHaveLength(1);
  expect(view.text()).not.toMatch(/隐藏文本|隐藏提问|答整合/);
  await button('隐藏').trigger('click');
  expect(view.emitted('toggle')).toEqual([[recent]]);
  expect(rows.map((row) => row.id)).toEqual(['甲', '整合', '乙']);
  const hidden = { ...recent, hidden: true, error: '内部信息' };
  await view.setProps({ entries: [hidden, rows[0]] });
  expect(view.text()).not.toMatch(/普通文本|内部信息|隐藏提问/);
  expect(view.findAll('.record')[0].text()).not.toContain('问题');
  await button('恢复显示').trigger('click');
  expect(view.emitted('toggle')?.[1]).toEqual([hidden]);
  await view.setProps({ answer: '当前结果<nsfw>保密</nsfw>' });
  expect(view.text()).toContain('当前结果');
  expect(view.text()).not.toContain('保密');
});

it('提问要有模型和问题，生成中只在允许时取消且不能改记录', async () => {
  const { view, button } = display([record('一', 1)]);
  expect(view.text()).toContain('额外费用');
  expect(button('发送问题').attributes('disabled')).toBeDefined();
  await view.get('textarea').setValue('还有什么线索？');
  expect(view.emitted('update:question')).toEqual([['还有什么线索？']]);
  await view.setProps({ question: '还有什么线索？' });
  await button('发送问题').trigger('click');
  expect(view.emitted('discuss')).toHaveLength(1);
  await view.setProps({ busy: true, status: '正在保存' });
  expect(view.text()).not.toContain('取消生成');
  expect(view.get('textarea').attributes('disabled')).toBeDefined();
  expect(button('隐藏').attributes('disabled')).toBeDefined();
  expect(button('删除').attributes('disabled')).toBeDefined();
  await view.setProps({ canCancel: true, status: '正在生成' });
  await button('取消生成').trigger('click');
  expect(view.emitted('cancel')).toHaveLength(1);
  await view.setProps({ busy: false, currentModel: undefined, status: '' });
  expect(button('发送问题').attributes('disabled')).toBeDefined();
  expect(view.text()).toContain('请先设置对话连接');
});

it('分层总结可手动触发，可重试挂起和失败任务，关闭后仍能浏览并操作记录', async () => {
  const normal = record('普通', 3000, { kind: 'normal', status: 'pending', text: '' });
  const large = record('整合', 2000, {
    kind: 'large',
    status: 'failed',
    text: '',
    error: '未完成<nsfw>详情</nsfw>',
  });
  const done = record('完成', 1000, { kind: 'normal', status: 'done', covers: ['甲', '乙'] });
  const { view, button } = display([large, record('场外', 4000), normal, done]);
  await button('总结').trigger('click');
  expect(view.text()).toContain('待完成');
  expect(view.text()).toContain('未完成');
  expect(view.text()).toContain('涵盖 2 楼');
  expect(view.text()).not.toMatch(/详情|答场外|问普通|问完成/);
  await button('普通总结').trigger('click');
  await button('大总结').trigger('click');
  expect(view.emitted('summarize')).toEqual([['normal'], ['large']]);
  const retries = view.findAll('button').filter((el) => el.text() === '重试');
  expect(retries).toHaveLength(2);
  for (const btn of retries) await btn.trigger('click');
  expect(view.emitted('retry')).toEqual([[normal], [large]]);
  await view.setProps({ summaryEnabled: false });
  expect(button('普通总结').attributes('disabled')).toBeDefined();
  expect(button('大总结').attributes('disabled')).toBeDefined();
  expect(button('重试').attributes('disabled')).toBeDefined();
  expect(view.text()).toContain('答完成');
  await button('隐藏').trigger('click');
  expect(view.emitted('toggle')).toEqual([[normal]]);
});

it('删除必须确认，确认时记录已变化则不再删除', async () => {
  const item = record('旧', 1000);
  const { view, button } = display([item]);
  confirm.mockResolvedValueOnce(false);
  await button('删除').trigger('click');
  await flushPromises();
  expect(confirm).toHaveBeenCalledWith(
    expect.objectContaining({ danger: true, confirmLabel: '删除' }),
  );
  expect(view.emitted('remove')).toBeUndefined();
  let approve!: (ok: boolean) => void;
  confirm.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        approve = resolve;
      }),
  );
  await button('删除').trigger('click');
  const replacement = { ...item, text: '新结果' };
  await view.setProps({ entries: [replacement] });
  approve(true);
  await flushPromises();
  expect(view.emitted('remove')).toBeUndefined();
  confirm.mockResolvedValueOnce(true);
  await button('删除').trigger('click');
  await flushPromises();
  expect(view.emitted('remove')).toEqual([[replacement]]);
});

it('搜索只匹配可显示文字，定位到附着楼或筛选出的覆盖楼', async () => {
  const question = record('问题', 10, { input: 'Secret<nsfw>不可搜索</nsfw>', floorId: '序' });
  const hidden = record('二', 20, { text: '不显示的答复', hidden: true });
  const summary = record('三', 30, { kind: 'normal', floorId: '楼乙', covers: ['楼甲', '楼乙'] });
  const { view, button } = display([question, hidden, summary]);
  await view.setProps({ floorIds: ['序', '楼甲', '楼乙'] });
  const search = view.get('input[type=search]');
  for (const term of ['不可搜索', '不显示的答复']) {
    await search.setValue(term);
    expect(view.findAll('.record')).toHaveLength(0);
  }
  await search.setValue('secret');
  expect(view.findAll('.record')).toHaveLength(1);
  await button('序章').trigger('click');
  await button('总结').trigger('click');
  await button('第 2 楼').trigger('click');
  const floor = view.get('input[type=number]');
  await floor.setValue('1');
  await button('第 1 楼').trigger('click');
  expect(view.emitted('locate')).toEqual([['序'], ['楼乙'], ['楼甲']]);
  await floor.setValue('0');
  expect(view.text()).toContain('没有匹配');
});

it('分页仅修改当前筛选页的已完成条目，筛选或删除后页码有效', async () => {
  const rows = Array.from({ length: 8 }, (_, i) => record(String(i), i, { hidden: i === 6 }));
  rows[5].status = 'pending';
  const { view, button } = display(rows);
  expect(view.findAll('.record')).toHaveLength(5);
  confirm.mockResolvedValue(true);
  await button('本页隐藏').trigger('click');
  await flushPromises();
  await button('本页恢复').trigger('click');
  await flushPromises();
  await button('下一页').trigger('click');
  expect(view.findAll('.record')).toHaveLength(3);
  expect(view.text()).toContain('第 2 / 2 页');
  await button('本页隐藏').trigger('click');
  await flushPromises();
  expect(view.emitted('visibility')).toEqual([
    [[rows[7], rows[4], rows[3]], true],
    [[rows[6]], false],
    [[rows[2], rows[1], rows[0]], true],
  ]);
  await view.get('select').setValue('hidden');
  expect(view.findAll('.record')).toHaveLength(1);
  expect(button('本页隐藏').attributes('disabled')).toBeDefined();
  await view.get('select').setValue('all');
  await button('下一页').trigger('click');
  await view.setProps({ entries: rows.slice(0, 2) });
  expect(view.findAll('.record')).toHaveLength(2);
  expect(view.text()).not.toContain('下一页');
});

it('批量确认后重查页面，不能批改已被替换的记录', async () => {
  const rows = [record('旧', 10)];
  const { view, button } = display(rows);
  confirm.mockResolvedValueOnce(false);
  await button('本页隐藏').trigger('click');
  await flushPromises();
  let approve!: (ok: boolean) => void;
  confirm.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        approve = resolve;
      }),
  );
  await button('本页隐藏').trigger('click');
  await view.setProps({ entries: [record('新', 20)] });
  approve(true);
  await flushPromises();
  expect(view.emitted('visibility')).toBeUndefined();
});

it('只允许编辑可见完整总结，关联大总结锁定来源，保存后由父级刷新', async () => {
  const normal = record('短', 1, { kind: 'normal' });
  const large = record('长', 2, { kind: 'large', hidden: true, sourceIds: [normal.id] });
  const { view, button } = display([normal, large]);
  await button('总结').trigger('click');
  expect(button('编辑总结').attributes('disabled')).toBeDefined();
  expect(view.text()).toContain('请先删除关联的大总结');
  await view.setProps({ entries: [{ ...normal, text: '简述<nsfw>隐藏内容</nsfw>' }] });
  expect(button('编辑总结').attributes('disabled')).toBeDefined();
  expect(view.text()).not.toContain('隐藏内容');
  await view.setProps({ entries: [normal] });
  await button('编辑总结').trigger('click');
  expect(button('保存总结').attributes('disabled')).toBeDefined();
  const editor = view.get('textarea');
  await editor.setValue('   ');
  expect(button('保存总结').attributes('disabled')).toBeDefined();
  await editor.setValue('  新总结  ');
  await button('保存总结').trigger('click');
  expect(view.emitted('edit')).toEqual([[normal, '新总结']]);
  expect(normal.text).toBe('答短');
  await view.setProps({ entries: [{ ...normal, text: '新总结' }] });
  expect(view.find('textarea').exists()).toBe(false);
  await view.setProps({ entries: [{ ...large, hidden: false }] });
  await button('编辑总结').trigger('click');
  await button('取消编辑').trigger('click');
  expect(view.emitted('edit')).toHaveLength(1);
});
