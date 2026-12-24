// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import type { PlaytestSurvey } from '../../../src/core/types/types-playtest';
import HomePage from '../../../src/ui/components/home/HomePage.vue';
import PlaytestRatingBar from '../../../src/ui/components/home/PlaytestRatingBar.vue';
import GameMenu from '../../../src/ui/components/game/GameMenu.vue';
import { seedPlaceholderRegistry } from '../../../src/ui/stores/content-store';
import { useGameStore } from '../../../src/ui/stores/game-store';
import * as playtestClient from '../../../src/ui/lib/playtest-client';

const SAMPLE_SURVEY: PlaytestSurvey = {
  id: 'survey-2026-12',
  title: '实机测试问卷',
  description: '请如实填写',
  entryLabel: '填写体验问卷',
  questions: [
    { id: 'q1', type: 'rating', title: '总体满意度', required: true, min: 1, max: 5 },
    {
      id: 'q2',
      type: 'single',
      title: '难度如何',
      options: [
        { value: 'easy', label: '简单' },
        { value: 'ok', label: '适中' },
      ],
    },
    { id: 'q3', type: 'text', title: '建议', multiline: false },
  ],
};

const MODAL_STUB = {
  props: ['open', 'title'],
  template: '<div v-if="open" class="modal-stub"><h2>{{ title }}</h2><slot /></div>',
};

describe('实机测试问卷三入口（首页、游戏菜单、退出游戏弹出替换打分）', () => {
  let pinia = createPinia();

  beforeEach(() => {
    pinia = createPinia();
    setActivePinia(pinia);
    seedPlaceholderRegistry();
    localStorage.clear();
    playtestClient.playtestServerConfig.value = null;
    playtestClient.playtestSubmittedSurveys.value = [];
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
    playtestClient.playtestServerConfig.value = null;
    playtestClient.playtestSubmittedSurveys.value = [];
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    document.body.innerHTML = '';
  });

  it('首页显示入口：问卷为空时不显示，问卷非空时显示并可弹出填写提交', async () => {
    const game = useGameStore();
    vi.spyOn(game, 'loadSaves').mockResolvedValue();
    const submitSpy = vi.spyOn(playtestClient, 'submitPlaytestReport').mockResolvedValue(true);

    // 1) 空问卷表单 -> 首页不显示问卷入口
    playtestClient.playtestServerConfig.value = {
      enabled: true,
      canUpload: true,
      cohort: 'beta',
      endsAt: null,
      survey: { id: 'empty', title: '空问卷', questions: [] },
    };
    const emptyHome = mount(HomePage, {
      global: {
        plugins: [pinia],
        stubs: {
          AstralDriftBackdrop: true,
          PlaytestConsentCard: true,
          PlaytestRatingBar: true,
          AppModal: MODAL_STUB,
        },
      },
    });
    await flushPromises();
    expect(emptyHome.find('.btn-survey').exists()).toBe(false);
    emptyHome.unmount();

    // 2) 非空问卷 -> 首页显示入口，点击弹出并完成提交
    playtestClient.playtestServerConfig.value = {
      enabled: true,
      canUpload: true,
      cohort: 'beta',
      endsAt: null,
      survey: SAMPLE_SURVEY,
    };
    const home = mount(HomePage, {
      global: {
        plugins: [pinia],
        stubs: {
          AstralDriftBackdrop: true,
          PlaytestConsentCard: true,
          PlaytestRatingBar: true,
          AppModal: MODAL_STUB,
        },
      },
    });
    await flushPromises();
    const entryBtn = home.find('.btn-survey');
    expect(entryBtn.exists()).toBe(true);
    expect(entryBtn.text()).toContain('填写体验问卷');

    await entryBtn.trigger('click');
    await home.vm.$nextTick();
    expect(home.find('.survey-form').exists()).toBe(true);

    // 选评分 5 + 单选「适中」+ 填一句建议并提交
    const ratingButtons = home.findAll('.survey-rating-btn');
    await ratingButtons[4]!.trigger('click');
    const optionButtons = home.findAll('.survey-option-btn');
    await optionButtons[1]!.trigger('click');
    await home.find('.survey-input').setValue('叙事体验很好');
    await home.find('.survey-form').trigger('submit');
    await flushPromises();

    expect(submitSpy).toHaveBeenCalledTimes(1);
    expect(submitSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        category: 'other',
        severity: 'minor',
        text: '',
        survey: {
          surveyId: 'survey-2026-12',
          surveyTitle: '实机测试问卷',
          entry: 'home',
          answers: [
            { questionId: 'q1', questionTitle: '总体满意度', type: 'rating', value: 5 },
            {
              questionId: 'q2',
              questionTitle: '难度如何',
              type: 'single',
              value: 'ok',
              labels: ['适中'],
            },
            { questionId: 'q3', questionTitle: '建议', type: 'text', value: '叙事体验很好' },
          ],
        },
      }),
    );
    home.unmount();
  });

  it('游戏菜单显示入口：问卷为空时不显示，问卷非空时显示并触发 survey 事件', async () => {
    playtestClient.playtestServerConfig.value = {
      enabled: true,
      canUpload: true,
      cohort: 'beta',
      endsAt: null,
      survey: null,
    };
    const menuEmpty = mount(GameMenu, {
      props: { open: true, turn: true, locked: true },
      global: { plugins: [pinia], stubs: { AppModal: MODAL_STUB } },
    });
    expect(menuEmpty.find('[data-menu="survey"]').exists()).toBe(false);
    menuEmpty.unmount();

    playtestClient.playtestServerConfig.value = {
      enabled: true,
      canUpload: true,
      cohort: 'beta',
      endsAt: null,
      survey: SAMPLE_SURVEY,
    };
    const menuWithSurvey = mount(GameMenu, {
      props: { open: true, turn: true, locked: true },
      global: { plugins: [pinia], stubs: { AppModal: MODAL_STUB } },
    });
    const surveyItem = menuWithSurvey.find('[data-menu="survey"]');
    expect(surveyItem.exists()).toBe(true);
    expect(surveyItem.attributes('disabled')).toBeUndefined();
    expect(surveyItem.text()).toContain('填写体验问卷');

    await surveyItem.trigger('click');
    expect(menuWithSurvey.emitted('survey')).toHaveLength(1);
    menuWithSurvey.unmount();
  });

  it('退出游戏弹出入口：有问卷时弹出问卷替换打分条，问卷为空时显示原 1-5 星打分条', async () => {
    vi.spyOn(playtestClient, 'claimPlaytestRatingPrompt').mockReturnValue(true);

    // 1) 有问卷 -> 弹出问卷，不渲染原打分条
    playtestClient.playtestServerConfig.value = {
      enabled: true,
      canUpload: true,
      cohort: 'beta',
      endsAt: null,
      survey: SAMPLE_SURVEY,
    };
    const withSurvey = mount(PlaytestRatingBar, {
      global: { plugins: [pinia], stubs: { AppModal: MODAL_STUB } },
    });
    await flushPromises();
    expect(withSurvey.find('.survey-form').exists()).toBe(true);
    expect(withSurvey.find('form.rating-bar').exists()).toBe(false);
    withSurvey.unmount();

    // 2) 问卷为空 -> 显示原 1-5 星打分条，不弹出问卷
    playtestClient.playtestServerConfig.value = {
      enabled: true,
      canUpload: true,
      cohort: 'beta',
      endsAt: null,
      survey: { id: 'empty', title: '空', questions: [] },
    };
    const withoutSurvey = mount(PlaytestRatingBar, {
      global: { plugins: [pinia], stubs: { AppModal: MODAL_STUB } },
    });
    await flushPromises();
    expect(withoutSurvey.find('form.rating-bar').exists()).toBe(true);
    expect(withoutSurvey.find('.survey-form').exists()).toBe(false);
    withoutSurvey.unmount();
  });
});
