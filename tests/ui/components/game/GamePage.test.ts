// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { nextTick } from 'vue';
import { floorPage } from './floor-page';
import * as locks from '@ui/lib/save-tab-lock';

enableAutoUnmount(afterEach);

async function pressEsc() {
  document.dispatchEvent(
    new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
  );
  await flushPromises();
}

const menu = () => document.querySelector('.menu-list');
const debugShortcut = () => {
  window.dispatchEvent(
    new KeyboardEvent('keydown', { key: 'D', code: 'KeyD', altKey: true, shiftKey: true }),
  );
  return nextTick();
};

describe('游戏页沿用原组件并只读当前档的楼层', () => {
  it('顶部、两侧、聊天、输入区以及插件表面在同一个游戏区域，所有工具均有入口', async () => {
    const { open, game, ui, id } = await floorPage();
    const page = await open();
    expect(ui.turnSaveId).toBe(id);
    expect(page.get('.game-page-layout').text()).toContain('抵达驿站');
    expect(page.find('.game-body .plugin-surface-layer').exists()).toBe(true);
    for (const name of [
      'TopBar',
      'ScenePanel',
      'ChatFlow',
      'StatusHUD',
      'InputBar',
      'SideToolbar',
    ]) {
      expect(page.findComponent({ name }).exists(), name).toBe(true);
    }
    expect(page.findAll('[data-tool]').map((tool) => tool.attributes('data-tool'))).toEqual([
      'items',
      'characters',
      'quests',
      'map',
      'calendar',
      'memory',
      'plot',
      'snapshots',
      'variables',
      'gallery',
      'preset',
      'audio',
      'actions',
      'journal',
      'branches',
      'records',
    ]);
    expect(game.activeModal).toBeFalsy();
  });

  it('点击历史状态更新只读该楼，当前记录仍能编辑，且本地操作后保留行动选项', async () => {
    const { open, store, id, settings } = await floorPage();
    settings.systemEventsVisible = true;
    const base = (await store.branch(id))!;
    const story = {
      ...base.floor.data,
      input: '找店主',
      raw: '送来银币',
      text: '送来银币',
      stat: { 主角: { 金钱: 5 } },
      runtime: {
        kind: 'story',
        createdAt: 1000,
        report: { choices: [{ tag: '询问', text: '小镇在何处' }] },
        changes: [{ path: '/主角/金钱', before: 0, after: 5 }],
      },
    };
    await store.commit(id, base.head, '0', 's1', story);
    await store.commit(id, (await store.branch(id))!.head, 's1', 's2', {
      ...story,
      input: '',
      raw: '',
      text: '调整金币',
      stat: { 主角: { 金钱: 9 } },
      runtime: {
        kind: 'local',
        createdAt: 2000,
        changes: [{ path: '/主角/金钱', before: 5, after: 9 }],
      },
    });
    const page = await open();
    const updates = page
      .findAll('.system-notif')
      .filter((btn) => btn.text().includes('本楼状态更新'));
    expect(updates).toHaveLength(2);
    await updates[0].trigger('click');
    await vi.waitFor(() =>
      expect(document.querySelector('.inspector')?.textContent).toContain('0 → 5'),
    );
    expect(document.querySelector('.inspector .jump')).toBeNull();
    expect((await store.branch(id))!.floor.id).toBe('s2');
    await pressEsc();
    await page.get('[data-tool="records"]').trigger('click');
    expect(document.querySelector('.inspector')?.textContent).toContain('5 → 9');
    expect(document.querySelector('.inspector .jump')).toBeTruthy();
    await pressEsc();
    await page.get('[title="可选行动"]').trigger('click');
    const option = page.get('[aria-label="行动选项"] button');
    expect(option.text()).toContain('小镇在何处');
    await option.trigger('click');
    expect(page.get<HTMLTextAreaElement>('.input-field').element.value).toBe('小镇在何处');
  });

  it('另一标签页正在游玩时不会打开同档，解锁重试后进入，卸载时释放', async () => {
    const { display, id, plugins } = await floorPage();
    const release = vi.fn();
    const acquire = vi
      .spyOn(locks, 'acquireSaveTabLock')
      .mockResolvedValueOnce(null)
      .mockResolvedValue({ release });
    const page = display();
    await vi.waitFor(() => expect(page.text()).toContain(locks.SAVE_TAB_LOCKED_MESSAGE));
    expect(acquire).toHaveBeenCalledWith(id);
    expect(plugins.saveId).toBeNull();
    await page
      .get('.turn-composer')
      .findAll('button')
      .find((b) => b.text() === '重新读取')!
      .trigger('click');
    await vi.waitFor(() => expect(page.find('.game-body').exists()).toBe(true));
    page.unmount();
    expect(release).toHaveBeenCalledOnce();
  });

  it('内容不匹配时不进入游戏，也不创建插件运行时', async () => {
    const { plugins, display } = await floorPage({ contentId: 'other' });
    const enter = vi.spyOn(plugins, 'enterSave');
    const page = display();
    await vi.waitFor(() => expect(page.text()).toContain('此存档需要原来的卡片和规则版本'));
    expect(page.find('.game-body').exists()).toBe(false);
    expect(enter).not.toHaveBeenCalled();
  });

  it('未解锁时不显示存档资料，也不允许发送', async () => {
    const { lease, display, load } = await floorPage();
    lease.mockResolvedValue(false);
    const page = display();
    await vi.waitFor(() => expect(page.text()).toContain('解锁当前内容包'));
    expect(page.text()).not.toContain('抵达驿站');
    expect(page.find('.input-field').exists()).toBe(false);
    expect(load).not.toHaveBeenCalled();
  });

  it('工具栏与快捷键共用调试面板，关闭开发模式会隐藏所有调试入口', async () => {
    const { settings, game, open } = await floorPage();
    const page = await open();
    await debugShortcut();
    expect(game.activeModal).toBeFalsy();
    settings.developerMode = true;
    await nextTick();
    await page.get('[data-tool="debug"]').trigger('click');
    expect(game.activeModal).toBe('debug');
    await vi.waitFor(() => expect(page.findAllComponents({ name: 'DebugPanel' })).toHaveLength(1));
    await debugShortcut();
    expect(game.activeModal).toBeFalsy();
    await debugShortcut();
    expect(game.activeModal).toBe('debug');
    settings.developerMode = false;
    await nextTick();
    expect(game.activeModal).toBeFalsy();
    expect(page.find('[data-tool="debug"]').exists()).toBe(false);
    expect(page.findComponent({ name: 'DebugPanel' }).exists()).toBe(false);
  });

  it('未安装地图图源时也能打开标记管理和势力地图', async () => {
    const { open, game } = await floorPage();
    const page = await open();
    await page.get('[data-tool="map"]').trigger('click');
    expect(game.activeModal).toBe('map');
    const map = await vi.waitFor(() => page.getComponent({ name: 'MapPanel' }));
    expect(map.text()).toContain('标记');
    expect(map.text()).toContain('势力');
  });
});

describe('游戏菜单只处理尚未被其他界面接管的 Esc', () => {
  it('按 Esc 或点顶栏按钮都打开同一个菜单，第二次 Esc 关闭', async () => {
    const page = await (await floorPage()).open();
    await pressEsc();
    expect(menu()).toBeTruthy();
    await pressEsc();
    expect(menu()).toBeNull();
    await page.get('button.menu-btn').trigger('click');
    expect(menu()).toBeTruthy();
  });

  it.each(['items', 'preset', 'audio'])('打开 %s 时，Esc 不会再弹出游戏菜单', async (id) => {
    const { open } = await floorPage();
    const page = await open();
    await page.get('[data-tool="' + id + '"]').trigger('click');
    await flushPromises();
    expect(document.querySelector('[role="dialog"]')).toBeTruthy();
    await pressEsc();
    expect(menu()).toBeNull();
  });

  it('右键菜单已显示时，Esc 先关闭消息菜单', async () => {
    const page = await (await floorPage()).open();
    await page.get('[data-floor="0"]').trigger('contextmenu');
    expect(document.querySelector('.ctx-menu')).toBeTruthy();
    await pressEsc();
    expect(menu()).toBeNull();
    expect(document.querySelector('.ctx-menu')).toBeNull();
  });

  it('行动按钮灰显，工具事件不能绕过禁用状态打开行动或战斗', async () => {
    const { open, game } = await floorPage();
    const page = await open();
    const button = page.get<HTMLButtonElement>('[data-tool="actions"]');
    expect(button.element.disabled).toBe(true);
    await button.trigger('click');
    for (const id of ['actions', 'combat']) {
      page.getComponent({ name: 'SideToolbar' }).vm.$emit('toolClick', id);
      await nextTick();
      expect(game.activeModal).toBeFalsy();
      expect(document.querySelector('[role="dialog"]')).toBeNull();
    }
    game.showModal('combat');
    await nextTick();
    expect(page.findComponent({ name: 'CombatPanel' }).exists()).toBe(false);
  });

  it('弹窗先于插件处理 Esc，插件先于游戏菜单处理', async () => {
    const { open, plugins } = await floorPage();
    const page = await open();
    const close = vi.spyOn(plugins, 'closeSurface').mockImplementation(() => {
      plugins.focusedSurfaceId = null;
    });
    plugins.focusedSurfaceId = 'book';
    await page.get('[data-tool="items"]').trigger('click');
    await pressEsc();
    expect(close).not.toHaveBeenCalled();
    expect(menu()).toBeNull();
    await pressEsc();
    expect(close).toHaveBeenCalledWith('book');
    expect(menu()).toBeNull();
    await pressEsc();
    expect(menu()).toBeTruthy();
  });
});

describe('游戏页挂载本档插件', () => {
  it('读档成功才交付楼层接口，卸载时释放', async () => {
    const { open, plugins, id } = await floorPage();
    const enter = vi.spyOn(plugins, 'enterSave');
    const leave = vi.spyOn(plugins, 'leaveSave');
    const page = await open();
    expect(enter).toHaveBeenCalledTimes(1);
    expect(enter.mock.calls[0][0]).toBe(id);
    expect(enter.mock.calls[0][1]?.stat.世界).toEqual({ 地点: '村落-驿站' });
    page.unmount();
    expect(leave).toHaveBeenCalledOnce();
    expect(plugins.saveId).toBeNull();
  });

  it('插件回填保留已有草稿，不能自动发送，且切档后的旧请求无效', async () => {
    const { open, plugins, transport } = await floorPage();
    const page = await open();
    const field = page.get<HTMLTextAreaElement>('textarea[aria-label="玩家行动"]');
    await field.setValue('看地图');
    plugins.pendingInputFill = '询问店主';
    await nextTick();
    expect(field.element.value).toBe('看地图\n询问店主');
    expect(plugins.pendingInputFill).toBeNull();
    plugins.leaveSave();
    plugins.pendingInputFill = '另一档';
    await nextTick();
    expect(field.element.value).toBe('看地图\n询问店主');
    expect(transport).not.toHaveBeenCalled();
  });
});

/* ===== ChatFlow 三源消息渲染测试 ===== */
describe('ChatFlow — 三源消息渲染', () => {
  // 🔴 自己建一个 pinia，别靠上一个 describe 漏出来的那个全局实例。
  //    今天 ChatFlow 恰好一个 store 都不用，所以不写也能跑 —— 但只要往
  //    ChatFlow/GamePage 里加一个 store，这一组就会以「没有 active pinia」整片红，
  //    而且看起来像是新 store 的错。
  beforeEach(() => {
    setActivePinia(createPinia());
  });

  it('应渲染用户消息（右对齐）', async () => {
    const ChatFlow = (await import('@ui/components/game/ChatFlow.vue')).default;
    const msgs: import('@engine/types/types').ChatMessage[] = [
      { id: '1', role: 'user', content: '你好', timestamp: 0 },
    ];
    const wrapper = mount(ChatFlow, { props: { messages: msgs } });
    expect(wrapper.find('.bubble-player').exists()).toBe(true);
    expect(wrapper.find('.bubble-player .bubble-text').text()).toBe('你好');
  });

  it('应渲染 AI 叙事消息（左对齐）', async () => {
    const ChatFlow = (await import('@ui/components/game/ChatFlow.vue')).default;
    const msgs: import('@engine/types/types').ChatMessage[] = [
      { id: '1', role: 'assistant', content: '冒险开始了', timestamp: 0 },
    ];
    const wrapper = mount(ChatFlow, { props: { messages: msgs } });
    expect(wrapper.find('.bubble-narrative-full').exists()).toBe(true);
  });

  it('应渲染系统消息为折叠通知条', async () => {
    const ChatFlow = (await import('@ui/components/game/ChatFlow.vue')).default;
    const msgs = [
      {
        id: '1',
        role: 'system' as const,
        content: '[制作] 成功 — 传说级 霜月之刃',
        timestamp: 0,
        systemEvent: {
          type: 'craft' as const,
          narrative: '成功打造传说级武器',
          productName: '霜月之刃',
          quality: '传说' as const,
          rating: '成功' as const,
          details: {} as any,
        },
      },
    ];
    const wrapper = mount(ChatFlow, {
      props: { messages: msgs, systemEventsVisible: true, systemEventFilters: {} },
    });
    // system 消息在 systemEventsVisible=true 且有 systemEvent 时渲染为折叠通知条
    expect(wrapper.find('.chat-messages').exists()).toBe(true);
    expect(wrapper.find('.system-notif').exists()).toBe(true);
  });

  it('空消息列表应显示占位文案', async () => {
    const ChatFlow = (await import('@ui/components/game/ChatFlow.vue')).default;
    const wrapper = mount(ChatFlow, { props: { messages: [] } });
    expect(wrapper.find('.chat-empty').exists()).toBe(true);
    expect(wrapper.text()).toContain('等待冒险开始');
  });
});
