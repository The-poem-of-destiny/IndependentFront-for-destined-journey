/**
 * ui-store —— `previousView`「原路返回」不变式
 *
 * 扩展管理与工坊页的返回键使用历史栈。断言对应几种真会踩到的错法：
 *   1. 不记来路 → 从设置进扩展管理，返回把人扔到标题画面
 *   2. 同视图重复 navigate 也覆盖 → previousView 变成自己，返回键就地失效
 *   3. 只在某几条路径上记 → 侧栏进来的那条忘了记，症状只在一个入口出现
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { setActivePinia, createPinia } from 'pinia';

// game-store 真身会拉起整条引擎链；ui-store 只用到 clearActive 与 saves。
const game = vi.hoisted(() => ({
  clearActive: vi.fn(),
  saves: [] as { id: string; name: string }[],
  activeSaveId: null as string | null,
  activeSave: null as { id: string; name: string } | null,
}));
vi.mock('@ui/stores/game-store', () => ({ useGameStore: () => game }));

import { useUIStore } from '@ui/stores/ui-store';

describe('ui-store previousView', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
  });

  it('初值是 home —— 谁都没导航过时返回键也得有个去处', () => {
    const ui = useUIStore();
    expect(ui.previousView).toBe('home');
  });

  it('记住离开的那个视图（设置 → 扩展管理，返回目标是设置）', () => {
    const ui = useUIStore();
    ui.navigate('settings');
    ui.navigate('extensions');
    expect(ui.previousView).toBe('settings');
  });

  it('游戏页 → 工坊 同样成立（入口不同不该有两种行为）', () => {
    const ui = useUIStore();
    ui.navigate('game', 'save-1');
    ui.navigate('workshop');
    expect(ui.previousView).toBe('game');
    expect(ui.activeSaveId).toBe('save-1');
  });

  it('导航到当前视图不覆盖来路（否则返回键会指向自己）', () => {
    const ui = useUIStore();
    ui.navigate('settings');
    ui.navigate('workshop');
    ui.navigate('workshop');
    expect(ui.previousView).toBe('settings');
  });

  it('设置 → 扩展管理 → 创意工坊可以逐层返回', () => {
    const ui = useUIStore();
    ui.navigate('settings');
    ui.navigate('extensions');
    ui.navigate('workshop');

    ui.back();
    expect(ui.currentView).toBe('extensions');
    expect(ui.previousView).toBe('settings');

    ui.back();
    expect(ui.currentView).toBe('settings');
    expect(ui.previousView).toBe('home');
  });
});

describe('ui-store 设置分区入口', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
  });

  it('原卡开局后进入设置，返回保留楼层存档且不暴露给旧档设置', () => {
    const ui = useUIStore();
    ui.navigate('turn');
    expect(ui.turnSaveId).toBeNull();
    ui.turnSaveId = '新档';
    ui.openSettings('api');
    expect(ui.activeSaveId).toBeNull();
    expect(ui.activeSaveName).toBeNull();
    ui.back();
    expect(ui.currentView).toBe('turn');
    expect(ui.turnSaveId).toBe('新档');
    ui.navigate('home');
    expect(ui.turnSaveId).toBeNull();
  });

  it('从旧游戏打开原卡目录会退出旧档，返回不重开旧游戏', () => {
    const ui = useUIStore();
    game.clearActive.mockClear();
    ui.navigate('game', '旧档');
    ui.navigate('turn', '@list');
    expect(game.clearActive).toHaveBeenCalledOnce();
    expect(ui.turnSaveId).toBe('@list');
    expect(ui.activeSaveId).toBeNull();
    ui.back();
    expect(ui.currentView).toBe('home');
    expect(ui.turnSaveId).toBeNull();
  });

  it('跨页面设置入口导航到设置页，并只交付一次目标分区请求', () => {
    const ui = useUIStore();

    ui.openSettings('data');

    expect(ui.currentView).toBe('settings');
    expect(ui.consumeSettingsSectionRequest()).toBe('data');
    expect(ui.consumeSettingsSectionRequest()).toBeNull();
  });

  it('可带卡片锚点：锚点随请求交付一次即清；不带锚点的请求会覆盖掉旧锚点', () => {
    const ui = useUIStore();

    ui.openSettings('data', 'content-pack');
    expect(ui.consumeSettingsSectionRequest()).toBe('data');
    expect(ui.consumeSettingsAnchorRequest()).toBe('content-pack');
    expect(ui.consumeSettingsAnchorRequest()).toBeNull();

    ui.openSettings('data', 'content-pack');
    ui.openSettings('api');
    expect(ui.consumeSettingsAnchorRequest()).toBeNull();
  });
});

/** 存档管理是应用级窗口，打开和关闭都不能改变当前页面。 */
describe('ui-store 存档管理入口', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
  });

  it('从游戏页打开窗口时保持游戏页与当前存档', () => {
    const ui = useUIStore();
    ui.navigate('game', 'save-1');

    ui.openSaveManager();

    expect(ui.currentView).toBe('game');
    expect(ui.activeSaveId).toBe('save-1');
    expect(ui.saveManagerOpen).toBe(true);
  });

  it('关闭窗口时同样不导航', () => {
    const ui = useUIStore();
    ui.navigate('game', 'save-1');
    ui.openSaveManager();

    ui.closeSaveManager();

    expect(ui.saveManagerOpen).toBe(false);
    expect(ui.currentView).toBe('game');
  });
});

/**
 * UIL-20：回到首页即离开存档上下文。
 * 否则「首页 → 设置」里的单存档操作会写到刚离开的那个存档。
 */
describe('ui-store 回到首页清空存档上下文', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    game.clearActive.mockReset();
    game.saves = [{ id: 'save-1', name: '旧档' }];
    game.activeSaveId = null;
    game.activeSave = null;
  });

  it('navigate(home) 清空 activeSaveId 并让 game-store 卸下活跃存档', () => {
    const ui = useUIStore();
    ui.navigate('game', 'save-1');

    ui.navigate('home');

    expect(ui.activeSaveId).toBeNull();
    expect(ui.activeSaveName).toBeNull();
    expect(game.clearActive).toHaveBeenCalledTimes(1);
  });

  it('back() 落到首页时同样清空', () => {
    const ui = useUIStore();
    ui.navigate('game', 'save-1');
    ui.navigate('workshop');

    ui.back();
    expect(ui.currentView).toBe('game');
    expect(ui.activeSaveId).toBe('save-1');
    expect(game.clearActive).not.toHaveBeenCalled();

    ui.back();
    expect(ui.currentView).toBe('home');
    expect(ui.activeSaveId).toBeNull();
    expect(game.clearActive).toHaveBeenCalledTimes(1);
  });

  it('游戏页 → 设置保留存档上下文（档内设置仍作用于当前存档）', () => {
    const ui = useUIStore();
    ui.navigate('game', 'save-1');

    ui.navigate('settings');

    expect(ui.activeSaveId).toBe('save-1');
    expect(ui.activeSaveName).toBe('旧档');
    expect(game.clearActive).not.toHaveBeenCalled();
  });

  it('首页 → 设置时没有存档上下文', () => {
    const ui = useUIStore();
    ui.navigate('game', 'save-1');
    ui.navigate('home');

    ui.navigate('settings');

    expect(ui.activeSaveId).toBeNull();
  });
});

describe('ui-store activeSaveName 回退', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    game.clearActive.mockReset();
  });

  it('存档列表里还没有这一行时，退到 game-store 当前载入的存档名', () => {
    game.saves = [];
    game.activeSaveId = 'save-new';
    game.activeSave = { id: 'save-new', name: '新建档' };
    const ui = useUIStore();

    ui.navigate('game', 'save-new');

    expect(ui.activeSaveName).toBe('新建档');
  });

  it('载入的是别的存档时不借用它的名字', () => {
    game.saves = [];
    game.activeSaveId = 'save-other';
    game.activeSave = { id: 'save-other', name: '别的档' };
    const ui = useUIStore();

    ui.navigate('game', 'save-new');

    expect(ui.activeSaveName).toBeNull();
  });
});
