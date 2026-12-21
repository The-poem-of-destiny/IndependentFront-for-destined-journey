// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import HomePage from '../../src/ui/components/home/HomePage.vue';
import SaveManager from '../../src/ui/components/shared/SaveManager.vue';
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
    expect(packSection.text()).not.toContain('本地 JSON 导入仍是离线模式');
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
});
