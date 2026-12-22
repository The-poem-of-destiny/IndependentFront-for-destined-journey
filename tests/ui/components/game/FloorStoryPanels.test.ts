/** @vitest-environment jsdom */
import { expect, it, vi } from 'vitest';
import { flushPromises, type VueWrapper } from '@vue/test-utils';
import { FloorStore, type JournalEntry } from '@engine/turn/floor-store';
import { floorMemories } from '@engine/turn/floor-context';
import { row } from '@engine/turn/actions/shared';
import MemoryPanel from '@ui/components/game/MemoryPanel.vue';
import SnapshotPanel from '@ui/components/game/SnapshotPanel.vue';
import PlotPanel from '@ui/components/game/PlotPanel.vue';
import TurnBranches from '@ui/components/game/TurnBranches.vue';
import TurnJournal from '@ui/components/game/TurnJournal.vue';
import { floorPage, opening } from './floor-page';

const clock = '测试纪元488年-1月-31日-星期三-09:00';

/** 两层真实剧情与第零楼。操作直接经过游戏页提供的楼层接口，不模拟面板的存档行为。 */
async function story() {
  const host = await floorPage({ creation: opening });
  const { id, store } = host;
  const read = async () => (await store.branch(id))!;
  async function add(key: string, input: string, text: string) {
    const before = await read();
    await store.commit(id, before.head, before.floor.id, key, {
      input,
      text,
      raw: '内部记录',
      contentId: host.rules.contentId,
      operations: [],
      runtime: { kind: 'story', createdAt: 1700000000000 + before.history.length },
      stat: { 主角: { 生命值: { 当前: 8, 上限: { _基础: 12, 额外: 4 } } }, 世界: { 时间: clock } },
    });
  }
  await add('first', '向店主问路', '店主推开窗户。');
  await add('second', '跟上向导', '走向山口。');
  return { ...host, read };
}

function pick(panel: Pick<VueWrapper, 'findAll'>, label: string) {
  const button = panel.findAll('button').find((b) => b.text() === label);
  if (!button) throw new Error('没有找到按钮 ' + label);
  return button.trigger('click');
}

it('快照按上限折叠，标记跨面板保留且不建楼，读取润色首句、玩家资料与时间', async () => {
  const { id, game, store, settings, read, open } = await story();
  settings.memorySnapshotLimit = 1;
  settings.snapshotRetentionMode = 'dense';
  const { head } = await read();
  await store.annotate(id, head, (notes) => {
    notes.rewrites = {
      first: '<think>推演内容</think><maintext>山涧传来钟声。寺院灯火未灭。</maintext>',
    };
  });
  const page = await open();
  game.showModal('snapshots');
  await flushPromises();
  const panel = page.getComponent(SnapshotPanel);
  expect(panel.findAll('.snapshot-card')).toHaveLength(1);
  expect(panel.get('.snapshot-card.current').text()).toContain('走向山口');
  await pick(panel, '全部楼层');
  const cards = panel.findAll('.snapshot-card');
  expect(cards).toHaveLength(3);
  expect(cards[1].get('.snap-player').text()).toContain('小林 · HP 8/16');
  expect(cards[1].get('.snap-game-time').text()).toBe(clock);
  expect(cards[1].text()).toContain('向店主问路');
  expect(cards[1].text()).toContain('山涧传来钟声。');
  expect(cards[1].text()).not.toMatch(/推演内容|内部记录|灯火未灭|推开窗户/);
  await cards[1].get('.snap-actions button').trigger('click');
  await vi.waitFor(() => expect(cards[1].text()).toContain('取消标记'));
  const saved = await read();
  expect(saved.head).toEqual(head);
  expect(saved.notes).toMatchObject({ bookmarks: { first: true } });
  game.closeModal();
  await flushPromises();
  game.showModal('snapshots');
  await flushPromises();
  const reopened = page.getComponent(SnapshotPanel);
  expect(reopened.findAll('.snapshot-card')).toHaveLength(2);
  expect(reopened.text()).toContain('手动');
  await pick(reopened, '取消标记');
  await vi.waitFor(() => expect(reopened.findAll('.snapshot-card')).toHaveLength(1));
  expect((await read()).notes?.bookmarks).toEqual({});
  await pick(reopened, '存档分支');
  expect(page.findComponent(TurnBranches).exists()).toBe(true);
});

it('短暂标记失败后能在同一窗口重试，成功后清除错误', async () => {
  const { game, open, read } = await story();
  const page = await open();
  game.showModal('snapshots');
  await flushPromises();
  const panel = page.getComponent(SnapshotPanel);
  vi.spyOn(FloorStore.prototype, 'annotate').mockRejectedValueOnce(new Error('标记写入失败'));
  const button = panel.findAll('.snapshot-card')[1].get('.snap-actions button');
  await button.trigger('click');
  await vi.waitFor(() => expect(panel.get('.error').text()).toContain('标记写入失败'));
  expect(button.text()).toBe('标记快照');
  await button.trigger('click');
  await vi.waitFor(() => expect(button.text()).toBe('取消标记'));
  expect(panel.find('.error').exists()).toBe(false);
  expect((await read()).notes?.bookmarks).toEqual({ first: true });
});

it('取消恢复保持原楼，确认后切到目标楼且后续剧情仍在原分支', async () => {
  const { id, game, store, read, open, transport } = await story();
  const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValue(true);
  const page = await open();
  game.showModal('snapshots');
  await flushPromises();
  const panel = page.getComponent(SnapshotPanel);
  const restore = panel.findAll('.snapshot-card').map((c) => c.findAll('.snap-actions button')[1]);
  expect(restore[0].attributes('disabled')).toBeDefined();
  await restore[1].trigger('click');
  await flushPromises();
  expect(confirm).toHaveBeenCalledWith(expect.stringContaining('向店主问路'));
  expect((await read()).floor.id).toBe('second');
  await restore[1].trigger('click');
  await vi.waitFor(() => expect(game.activeModal).toBeNull());
  expect((await read()).history.map((m) => m.id)).toEqual(['0', 'first']);
  expect((await store.floor(id, 'second'))?.data.text).toBe('走向山口。');
  expect(transport).not.toHaveBeenCalled();
});

it('另一标签页抢先换楼时拒绝标记与恢复，不会覆盖新指针或关闭弹窗', async () => {
  const { id, game, store, read, open } = await story();
  vi.spyOn(window, 'confirm').mockReturnValue(true);
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const page = await open();
  game.showModal('snapshots');
  await flushPromises();
  const panel = page.getComponent(SnapshotPanel);
  await store.checkout(id, (await read()).head, '0');
  const [mark, restore] = panel.findAll('.snapshot-card')[1].findAll('.snap-actions button');
  await mark.trigger('click');
  await vi.waitFor(() => expect(panel.find('.error').exists()).toBe(true));
  expect(mark.text()).toBe('标记快照');
  await restore.trigger('click');
  await vi.waitFor(() => expect(panel.get('.error').text()).toContain('恢复失败'));
  expect(restore.attributes('disabled')).toBeUndefined();
  expect(game.activeModal).toBe('snapshots');
  const after = await read();
  expect(after.floor.id).toBe('0');
  expect(after.notes?.bookmarks).toBeUndefined();
});

it('记忆按关键词查找与重要度筛选，新增和删除各自保存一楼，旧分支仍保留正文', async () => {
  const { id, game, store, read, open, transport } = await story();
  const page = await open();
  game.showModal('memory');
  await flushPromises();
  const panel = page.getComponent(MemoryPanel);
  await pick(panel, '添加记忆');
  await panel.get('[aria-label="记忆正文"]').setValue('  去灯塔等待  ');
  await panel.get('[aria-label="关键词"]').setValue('向导，信号、向导, 约定');
  await panel.get('input[type="range"]').setValue('9');
  await panel.get('form').trigger('submit');
  await vi.waitFor(() => expect(panel.get('.memory-card').text()).toContain('去灯塔等待'));
  const added = (await read()).floor;
  expect(added.parentId).toBe('second');
  expect(floorMemories(row(added.data.runtime.meta), id)).toMatchObject([
    {
      content: '去灯塔等待',
      keywords: ['向导', '信号', '约定'],
      importance: 9,
    },
  ]);
  const search = panel.get('.wall-toolbar input');
  const importance = panel.findAll('.wall-toolbar select')[1];
  await search.setValue('不存在');
  expect(panel.text()).toContain('无匹配记忆');
  await search.setValue('约定');
  await importance.setValue('mid');
  expect(panel.find('.memory-card').exists()).toBe(false);
  await importance.setValue('high');
  await panel.get('.memory-card').trigger('click');
  expect(panel.get('.detail-importance').text()).toContain('9/10');
  const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValue(true);
  await pick(panel, '删除这条');
  expect(panel.get('.detail-content').text()).toBe('去灯塔等待');
  await pick(panel, '删除这条');
  await vi.waitFor(() => expect(panel.find('.memory-detail').exists()).toBe(false));
  expect(confirm).toHaveBeenCalledTimes(2);
  const removed = (await read()).floor;
  expect(removed.parentId).toBe(added.id);
  expect(row(removed.data.runtime.meta).memories).toEqual([]);
  expect((await store.floor(id, added.id))?.data.runtime.meta).toEqual(added.data.runtime.meta);
  expect(transport).not.toHaveBeenCalled();
});

it('记忆墙仅展示分支上可见且成功的总结，删除总结不建楼，讨论入口仍能打开原记录', async () => {
  const { id, game, store, read, open, transport } = await story();
  const { head } = await read();
  const entries: JournalEntry[] = [
    { kind: 'normal', text: '已经见到向导' },
    { kind: 'large', text: '山道上的经历' },
    { kind: 'normal', text: '不展示的总结', hidden: true },
    { kind: 'normal', text: '失败记录', status: 'failed' as const },
    { kind: 'discussion', text: '关于山道的讨论' },
  ].map((entry, index) => ({
    ...entry,
    kind: entry.kind as JournalEntry['kind'],
    saveId: id,
    floorId: 'second',
    id: crypto.randomUUID(),
    createdAt: index + 1,
  }));
  for (const entry of entries) await store.putJournal(entry, head);
  const page = await open();
  game.showModal('memory');
  await flushPromises();
  const panel = page.getComponent(MemoryPanel);
  await vi.waitFor(() => expect(panel.findAll('.memory-card')).toHaveLength(2));
  expect(panel.text()).not.toMatch(/不展示的总结|失败记录|关于山道的讨论/);
  await panel.get('.wall-toolbar input').setValue('大总结');
  expect(panel.findAll('.memory-card')).toHaveLength(1);
  await panel.get('.memory-card').trigger('click');
  expect(panel.get('.detail-content').text()).toBe('山道上的经历');
  expect(panel.text()).toContain('分支总结');
  vi.spyOn(window, 'confirm').mockReturnValue(true);
  await pick(panel, '删除这条');
  await vi.waitFor(() => expect(panel.find('.memory-detail').exists()).toBe(false));
  expect((await read()).head).toEqual(head);
  expect((await store.journal(id, ['second'])).map((e) => e.id)).toEqual(
    entries.filter((e) => e.kind !== 'large').map((e) => e.id),
  );
  await pick(panel, '讨论与总结');
  await vi.waitFor(() => expect(page.getComponent(TurnJournal).text()).toContain('关于山道的讨论'));
  expect(transport).not.toHaveBeenCalled();
});

it('剧情窗口联动建档大纲与原卡事件，显示完成进度，临时揭示不改写大纲', async () => {
  const plot = JSON.stringify({
    剧情设置: { mode: 'main' },
    已确认大纲: {
      标题: '沿江而行',
      摘要: '寻找失去的船票',
      章节: [
        { title: '起航', summary: '离开故乡', keyEvents: [] },
        {
          title: '渡江',
          summary: '河流湍急',
          keyEvents: [{ title: '密信', description: '藏在信箱' }],
        },
        { title: '古寺', summary: '真相揭晓', keyEvents: [] },
      ],
    },
  });
  const { game, open, id, store } = await floorPage({
    creation: { ...opening, plot },
    stat: {
      事件: { 标题: '渡江', 阶段: '准备上船', 开启: true, 已完成事件: ['起航', '找回旧物'] },
    },
  });
  const page = await open();
  game.showModal('plot');
  await flushPromises();
  const panel = page.getComponent(PlotPanel);
  // 时间线只给含关键事件的章节画条，独立原卡事件作为节点显示。
  expect(panel.get('.tl-counts').text()).toContain('大纲 2');
  expect(panel.get('.tl-chapter').text()).toContain('渡江');
  expect(panel.text()).toContain('找回旧物');
  expect(panel.text()).not.toMatch(/密信|藏在信箱|古寺|真相揭晓/);
  await panel.get('.tl-range').setValue('65');
  expect(panel.get('.tl-zoom-val').text()).toContain('65px');
  await pick(panel, '列表');
  expect(panel.get('.outline-header').text()).toContain('沿江而行');
  expect(panel.get('.oh-badge.progress').text()).toContain('1/3');
  expect(panel.get('.ch-active').text()).toContain('准备上船');
  expect(panel.get('.ch-completed').text()).toContain('起航');
  expect(panel.findAll('.st-completed')).toHaveLength(2);
  expect(panel.text()).toContain('找回旧物');
  expect(panel.text()).not.toMatch(/密信|藏在信箱|古寺|真相揭晓/);
  await panel.get('.spoiler-toggle').trigger('click');
  await panel.get('.ch-masked .chap-header').trigger('click');
  await panel.get('.chap-masked').trigger('click');
  expect(panel.text()).toContain('真相揭晓');
  await panel.get('.ch-active .event-card.masked').trigger('click');
  expect(panel.text()).toContain('藏在信箱');
  await panel.get('.spoiler-toggle').trigger('click');
  expect(panel.text()).not.toMatch(/密信|藏在信箱|古寺|真相揭晓/);
  const branch = await store.branch(id);
  expect(branch?.floor.data.creation?.plot).toBe(plot);
  expect(branch?.history).toHaveLength(1);
});

it('无建档大纲时，独立原卡事件也应出现在默认时间线并可在列表查看阶段', async () => {
  const { game, open } = await floorPage({
    stat: { 事件: { 标题: '码头失物', 阶段: '询问摊主', 开启: true, 已完成事件: ['城门问路'] } },
  });
  const page = await open();
  game.showModal('plot');
  await flushPromises();
  const panel = page.getComponent(PlotPanel);
  const nodes = panel.findAll('.tl-node').map((n) => n.text());
  expect(nodes).toHaveLength(2);
  expect(nodes.some((n) => n.includes('码头失物') && n.includes('活跃'))).toBe(true);
  expect(nodes.some((n) => n.includes('城门问路') && n.includes('已完成'))).toBe(true);
  await pick(panel, '列表');
  await panel.get('.chap-header').trigger('click');
  expect(panel.get('.chap-body.open').text()).toContain('询问摊主');
});
