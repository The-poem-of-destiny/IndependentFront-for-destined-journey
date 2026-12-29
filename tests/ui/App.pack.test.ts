// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import { mount } from '@vue/test-utils';
import { disposePinia } from 'pinia';
import { getDatabase } from '@engine/persistence/database';
import App from '@ui/App.vue';
import * as playtest from '@ui/lib/playtest-client';
import { turnCardEnabled, turnSource } from '@ui/lib/turn-route';
import { WEB_PREVIEW_CLOSED_MESSAGE } from '@ui/lib/web-preview-lock';
import { useAudioStore } from '@ui/stores/audio-store';
import { useAssetStore } from '@ui/stores/asset-store';
import { useContentStore } from '@ui/stores/content-store';
import { floorPage, mockFloorPrompt } from './components/game/floor-page';

// 与发行入口一样在导入路由前给定来源。保留其他文件对未定义入口的兼容测试。
vi.hoisted(() => vi.stubGlobal('__TURN_SOURCE__', 'pack'));
vi.mock('@ui/lib/content-startup-chain', () => ({ runContentStartupChain: async () => {} }));

it.each([true, false])(
  '发行首页续玩润色存档，预览锁为 %s，解锁后拒绝采集并完成五回合',
  async (locked) => {
    expect(turnSource).toBe('pack');
    expect(turnCardEnabled).toBe(true);
    // 只使用合成资料，所有外部调用留在本地，页面、路由、楼层读写与结算走真实实现。
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(null, { status: 404 })),
    );
    vi.stubEnv('VITE_WEB_PREVIEW_LOCK', String(locked));
    const { pinia, ui, game, store, id, transport, settings } = await floorPage();
    ui.navigate('home');
    settings.visualEffects = false;
    const loadLegacy = vi.spyOn(game, 'loadSaves');
    vi.spyOn(useAudioStore(), 'init').mockResolvedValue();
    vi.spyOn(useAssetStore(), 'init').mockResolvedValue();
    vi.spyOn(useContentStore(), 'hydratePackState').mockResolvedValue();
    vi.spyOn(playtest, 'initPlaytest').mockResolvedValue();
    const originalConfig = playtest.playtestServerConfig.value;
    if (!locked) {
      playtest.playtestServerConfig.value = {
        enabled: true,
        canUpload: true,
        cohort: 'pack-test',
        endsAt: null,
      };
    }
    mockFloorPrompt();
    const previous = (await store.branch(id))!;
    await store.annotate(id, previous.head, (notes) => {
      notes.rewrites = { '0': '雨后抵达驿站' };
    });
    const app = mount(App, {
      attachTo: document.body,
      global: {
        plugins: [pinia],
        stubs: { AstralDriftBackdrop: true, FxGameLayer: true, ApiSection: true },
      },
    });
    try {
      await vi.dynamicImportSettled();
      await vi.waitFor(() => expect(app.get('.btn-new-game').text()).toMatch(/继\s*续/));
      expect(app.findComponent({ name: 'SaveManager' }).exists()).toBe(false);
      if (locked) {
        const before = await store.saveIndex();
        for (const target of ['.btn-new-game', '.btn-load']) {
          await app.get(target).trigger('click');
          expect(document.querySelector('.confirm-message')?.textContent).toBe(
            WEB_PREVIEW_CLOSED_MESSAGE,
          );
          document.querySelector<HTMLButtonElement>('[data-confirm-action="confirm"]')!.click();
          expect(ui.currentView).toBe('home');
        }
        expect(await store.saveIndex()).toEqual(before);
        expect((await store.branch(id))?.history).toHaveLength(1);
        expect(await store.readDraft(id)).toBeFalsy();
        expect(transport).not.toHaveBeenCalled();
        expect(loadLegacy).not.toHaveBeenCalled();
        return;
      }
      await app.get('.consent-actions .btn-ghost').trigger('click');
      expect(playtest.isPlaytestCollecting()).toBe(false);
      await app.get('.btn-settings').trigger('click');
      await vi.dynamicImportSettled();
      await vi.waitFor(() => expect(app.get('.nav-active').text()).toContain('API 配置'));
      expect(app.get('.main-nav').text()).toContain('预设助手');
      expect(app.get('.main-nav').text()).not.toContain('生成配置');
      await app.get('.settings-header button').trigger('click');
      await vi.waitFor(() => expect(app.get('.btn-new-game').text()).toMatch(/继\s*续/));
      await app.get('.btn-new-game').trigger('click');
      await vi.waitFor(() => expect(app.get('.game-body').text()).toContain('雨后抵达驿站'));
      expect(ui.currentView).toBe('turn');
      expect(ui.turnSaveId).toBe(id);
      expect(loadLegacy).not.toHaveBeenCalled();
      for (let i = 1; i <= 5; i++) {
        const answer = '走到第' + i + '个路口';
        transport.mockResolvedValueOnce({
          raw: answer + '。<UpdateVariable><JSONPatch>[]</JSONPatch></UpdateVariable>',
          metrics: {},
        });
        await app.get('.input-field').setValue('向东走' + i);
        await app.get('.send-btn').trigger('click');
        await vi.waitFor(() => expect(app.get('.game-body').text()).toContain(answer));
      }
      expect(transport).toHaveBeenCalledTimes(5);
      const saved = (await store.branch(id))!;
      expect(saved.history).toHaveLength(6);
      expect(saved.floor.data.input).toBe('向东走5');
      expect(saved.notes?.rewrites).toMatchObject({ '0': '雨后抵达驿站' });
      await app.get('[title="游戏菜单（Esc）"]').trigger('click');
      document.querySelector<HTMLButtonElement>('[data-menu="home"]')!.click();
      await vi.waitFor(() => expect(app.findAll('.rating-star')).toHaveLength(5));
      expect(ui.currentView).toBe('home');
      expect(playtest.getPlaytestLastSession()).toEqual({ saveId: id, turn: 5 });
      // 局后评价是主动反馈。未点提交时，即使已达到评价门槛也不产生任何记录。
      expect(await getDatabase().playtestEvents.count()).toBe(0);
      expect(await getDatabase().playtestReports.count()).toBe(0);
    } finally {
      app.unmount();
      disposePinia(pinia);
      playtest.playtestServerConfig.value = originalConfig;
      vi.unstubAllEnvs();
    }
  },
);
