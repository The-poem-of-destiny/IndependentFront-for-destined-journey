// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import HomePage from '../../src/ui/components/home/HomePage.vue';
import SaveManager from '../../src/ui/components/shared/SaveManager.vue';
import TurnComposer from '../../src/ui/components/game/TurnComposer.vue';
import ContentStatusBanner from '../../src/ui/components/shared/ContentStatusBanner.vue';
import ContentPackSection from '../../src/ui/components/settings/ContentPackSection.vue';
import ConfirmDialogHost from '../../src/ui/components/shared/ConfirmDialogHost.vue';
import { getBranding } from '../../src/ui/branding-defaults';
import { seedPlaceholderRegistry } from '../../src/ui/stores/content-store';
import { useUIStore } from '../../src/ui/stores/ui-store';
import { useGameStore } from '../../src/ui/stores/game-store';
import { __resetConfirmDialogForTests, activeConfirm } from '../../src/ui/lib/confirm-dialog';
import { WEB_PREVIEW_CLOSED_MESSAGE } from '../../src/ui/lib/web-preview-lock';
import { deriveOnboardingSteps, onboardingEntryLabel } from '../../src/ui/lib/onboarding';

describe('云端预览锁（VITE_WEB_PREVIEW_LOCK）与首字节品牌引导', () => {
  let pinia = createPinia();

  beforeEach(() => {
    pinia = createPinia();
    setActivePinia(pinia);
    __resetConfirmDialogForTests();
    seedPlaceholderRegistry();
    document.head.querySelector('#poem-initial-branding')?.remove();
    Object.defineProperty(window, 'matchMedia', {
      writable: true,
      configurable: true,
      value: vi.fn().mockReturnValue({
        matches: true,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      }),
    });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{}', { status: 404 })));
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    __resetConfirmDialogForTests();
    document.head.querySelector('#poem-initial-branding')?.remove();
    document.body.innerHTML = '';
  });

  it('首字节内联品牌 JSON 在注册表尚未拉取前即生效，不闪现中性占位名', () => {
    const script = document.createElement('script');
    script.id = 'poem-initial-branding';
    script.type = 'application/json';
    script.textContent = JSON.stringify({
      appTitle: '演示测试标题',
      shortName: '演示短名',
      titleLines: ['第一行标题', '第二行标题'],
      tagline: 'Demo Tagline',
    });
    document.head.appendChild(script);

    const branding = getBranding();
    expect(branding.appTitle).toBe('演示测试标题');
    expect(branding.titleLines).toEqual(['第一行标题', '第二行标题']);
    expect(branding.tagline).toBe('Demo Tagline');
  });

  it('开启 VITE_WEB_PREVIEW_LOCK 后，首页新建存档弹出「还没开门哦」，隐藏内容横幅与引导里的导入内容包入口', async () => {
    vi.stubEnv('VITE_WEB_PREVIEW_LOCK', 'true');
    const host = mount(ConfirmDialogHost, {
      attachTo: document.body,
      global: { plugins: [pinia] },
    });
    const ui = useUIStore();
    const navSpy = vi.spyOn(ui, 'navigate');
    const game = useGameStore();
    vi.spyOn(game, 'loadSaves').mockResolvedValue();

    const home = mount(HomePage, {
      global: {
        plugins: [pinia],
        stubs: {
          AstralDriftBackdrop: true,
          PlaytestConsentCard: true,
          PlaytestRatingBar: true,
        },
      },
    });
    await flushPromises();
    await home.vm.$nextTick();

    // 主页横幅与导入内容包按钮隐藏
    expect(home.text()).not.toContain('导入内容包');
    expect(home.text()).not.toContain('演示级占位内容');

    // 点击「新建存档」弹出单按钮「还没开门哦」且不导航到 create
    await home.find('.btn-new-game').trigger('click');
    await flushPromises();
    await host.vm.$nextTick();

    expect(navSpy).not.toHaveBeenCalledWith('create');
    expect(activeConfirm.value?.options.message).toBe(WEB_PREVIEW_CLOSED_MESSAGE);
    expect(activeConfirm.value?.options.hideCancel).toBe(true);
    expect(document.body.textContent).toContain(WEB_PREVIEW_CLOSED_MESSAGE);
    expect(document.querySelector('[data-confirm-action="confirm"]')).not.toBeNull();
    expect(document.querySelector('[data-confirm-action="cancel"]')).toBeNull();

    home.unmount();
    host.unmount();
  });

  it('开启 VITE_WEB_PREVIEW_LOCK 后，存档管理的两处新建与导入均弹出「还没开门哦」', async () => {
    vi.stubEnv('VITE_WEB_PREVIEW_LOCK', 'true');
    const host = mount(ConfirmDialogHost, { global: { plugins: [pinia] } });
    const ui = useUIStore();
    const navSpy = vi.spyOn(ui, 'navigate');
    const game = useGameStore();
    vi.spyOn(game, 'loadSaves').mockResolvedValue();
    ui.openSaveManager();

    const manager = mount(SaveManager, {
      global: {
        plugins: [pinia],
        stubs: {
          AppModal: {
            props: ['open'],
            template: '<div v-if="open"><slot /><slot name="footer" /></div>',
          },
        },
      },
    });
    await Promise.resolve();
    await manager.vm.$nextTick();

    const buttons = manager.findAll('button');
    const headerNew = buttons.find((b) => b.text().trim() === '新建存档');
    const headerImport = buttons.find((b) => b.text().trim() === '导入存档');
    const emptyNew = buttons.find((b) => b.text().trim() === '创建第一个存档');
    expect(headerNew).toBeTruthy();
    expect(headerImport).toBeTruthy();
    expect(emptyNew).toBeTruthy();

    for (const btn of [headerNew!, emptyNew!, headerImport!]) {
      activeConfirm.value = null;
      await btn.trigger('click');
      await Promise.resolve();
      expect(navSpy).not.toHaveBeenCalledWith('create');
      const currentConfirm = activeConfirm.value as { options: { message: string } } | null;
      expect(currentConfirm?.options.message).toBe(WEB_PREVIEW_CLOSED_MESSAGE);
    }

    manager.unmount();
    host.unmount();
  });

  it('开启 VITE_WEB_PREVIEW_LOCK 后，内容横幅与内容包页均移除导入内容包入口，引导隐藏内容包步', () => {
    vi.stubEnv('VITE_WEB_PREVIEW_LOCK', 'true');

    const banner = mount(ContentStatusBanner, { global: { plugins: [pinia] } });
    expect(banner.text()).not.toContain('导入内容包');
    expect(banner.find('.content-banner').exists()).toBe(false);
    banner.unmount();

    const packSection = mount(ContentPackSection, {
      global: {
        plugins: [pinia],
        stubs: {
          PackInstallConfirmModal: true,
        },
      },
    });
    expect(packSection.text()).not.toContain('导入 / 升级内容包');
    expect(packSection.text()).not.toContain('演示级占位内容');
    expect(packSection.text()).toContain('暂未开放本地内容包导入');
    expect(packSection.text()).not.toMatch(/可离线导入|导入加密包|导入 JSON/);
    packSection.unmount();

    const model = deriveOnboardingSteps({
      contentLoaded: true,
      contentStatus: 'placeholder',
      activePackId: null,
      apiLoaded: true,
      apiPool: [],
      savesLoaded: true,
      saveCount: 0,
      hideContentStep: true,
    });
    expect(model.steps.map((s) => s.id)).toEqual(['api', 'save']);
    expect(model.steps.map((s) => s.index)).toEqual([1, 2]);
    expect(onboardingEntryLabel(model)).toBe('开始前的准备 · 0/2');
  });

  it('开启 VITE_WEB_PREVIEW_LOCK 后，楼层版存档管理的新建、导入备份与继续均弹「还没开门哦」且隐藏管理内容包', async () => {
    vi.stubEnv('VITE_WEB_PREVIEW_LOCK', 'true');
    const host = mount(ConfirmDialogHost, { global: { plugins: [pinia] } });
    const newGameSpy = vi.fn();
    const restoreSpy = vi.fn();
    const resumeSpy = vi.fn();
    const settingsSpy = vi.fn();
    const makeTurn = (hasRules: boolean, overrides: Record<string, unknown> = {}) =>
      ({
        rules: hasRules ? { contentId: 'c1' } : undefined,
        canLeave: true,
        busy: false,
        error: '',
        active: undefined,
        directory: [
          {
            saveId: 'floor-save-1',
            name: '旧楼层存档',
            characterName: '旅人',
            updatedAt: 1700000000000,
            contentId: 'c1',
            text: '一段旧剧情',
            floorCount: 3,
          },
        ],
        compatible: () => true,
        newGame: newGameSpy,
        restore: restoreSpy,
        resume: resumeSpy,
        settings: settingsSpy,
        backup: vi.fn(),
        refreshDirectory: vi.fn(),
        confirmReplace: vi.fn().mockResolvedValue(true),
        input: '',
        view: undefined,
        ready: false,
        library: true,
        notice: '',
        refresh: vi.fn(),
        endpoints: [],
        endpointMissing: false,
        blocked: false,
        draft: undefined,
        stale: false,
        recover: vi.fn(),
        partialDraft: false,
        editableDraft: false,
        editor: false,
        generate: vi.fn(),
        confirming: false,
        revise: false,
        gift: undefined,
        openTool: vi.fn(),
        unsaved: false,
        openLibrary: vi.fn(),
        ...overrides,
      }) as never;

    const stubs = {
      AppModal: {
        props: ['open'],
        template: '<div v-if="open"><slot /><slot name="footer" /></div>',
      },
      FloorImageExport: true,
      TurnSaveRemoval: true,
      TurnArchiveReader: true,
    };

    // 1) 无规则时隐藏「管理内容包」，且「导入备份」弹「还没开门哦」不打开文件选择
    const noRulesManager = mount(SaveManager, {
      props: { turn: makeTurn(false) },
      global: { plugins: [pinia], stubs },
    });
    await flushPromises();
    expect(noRulesManager.text()).not.toContain('管理内容包');
    const importBtn = noRulesManager.findAll('button').find((b) => b.text().trim() === '导入备份');
    expect(importBtn).toBeTruthy();
    const fileInput = noRulesManager.find('input[type="file"]').element as HTMLInputElement;
    const pickerClick = vi.spyOn(fileInput, 'click');
    await importBtn!.trigger('click');
    expect(pickerClick).not.toHaveBeenCalled();
    expect(restoreSpy).not.toHaveBeenCalled();
    expect(activeConfirm.value?.options.message).toBe(WEB_PREVIEW_CLOSED_MESSAGE);
    noRulesManager.unmount();

    const currentConfirmMessage = () =>
      (activeConfirm.value as { options: { message: string } } | null)?.options.message;

    // 2) 有规则时「新建存档」与「继续」均弹「还没开门哦」
    activeConfirm.value = null;
    const withRulesManager = mount(SaveManager, {
      props: { turn: makeTurn(true) },
      global: { plugins: [pinia], stubs },
    });
    await flushPromises();
    const newBtn = withRulesManager.findAll('button').find((b) => b.text().trim() === '新建存档');
    expect(newBtn).toBeTruthy();
    await newBtn!.trigger('click');
    expect(newGameSpy).not.toHaveBeenCalled();
    expect(currentConfirmMessage()).toBe(WEB_PREVIEW_CLOSED_MESSAGE);

    activeConfirm.value = null;
    const resumeBtn = withRulesManager.findAll('button').find((b) => b.text().trim() === '继续');
    expect(resumeBtn).toBeTruthy();
    await resumeBtn!.trigger('click');
    expect(resumeSpy).not.toHaveBeenCalled();
    expect(currentConfirmMessage()).toBe(WEB_PREVIEW_CLOSED_MESSAGE);
    withRulesManager.unmount();

    // 3) TurnComposer 未就绪时同样隐藏「管理内容包」按钮
    const composer = mount(TurnComposer, {
      props: {
        session: makeTurn(false, { library: false, error: '需要原卡资料' }),
      },
      global: { plugins: [pinia] },
    });
    expect(composer.text()).not.toContain('管理内容包');
    composer.unmount();
    host.unmount();
  });

  it('开启 VITE_WEB_PREVIEW_LOCK 后，首页存在已有存档时点主按钮同样弹出「还没开门哦」而不进入游戏', async () => {
    vi.stubEnv('VITE_WEB_PREVIEW_LOCK', 'true');
    const host = mount(ConfirmDialogHost, { global: { plugins: [pinia] } });
    const ui = useUIStore();
    const navSpy = vi.spyOn(ui, 'navigate');
    const game = useGameStore();
    game.saves = [
      {
        id: 'existing-save-1',
        name: '已有旧档',
        createdAt: 1000,
        updatedAt: 2000,
      } as never,
    ];
    vi.spyOn(game, 'loadSaves').mockResolvedValue();

    const home = mount(HomePage, {
      global: {
        plugins: [pinia],
        stubs: {
          AstralDriftBackdrop: true,
          PlaytestConsentCard: true,
          PlaytestRatingBar: true,
        },
      },
    });
    await flushPromises();
    await home.find('.btn-new-game').trigger('click');
    await flushPromises();

    expect(navSpy).not.toHaveBeenCalled();
    expect(activeConfirm.value?.options.message).toBe(WEB_PREVIEW_CLOSED_MESSAGE);
    home.unmount();
    host.unmount();
  });
});
