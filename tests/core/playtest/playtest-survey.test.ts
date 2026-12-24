import { describe, expect, it } from 'vitest';
import type { PlaytestSurvey } from '../../../src/core/types/types-playtest';
import {
  buildPlaytestSurveyResponse,
  normalizePlaytestSurvey,
} from '../../../src/core/playtest/playtest-survey';

const SAMPLE_SURVEY: PlaytestSurvey = {
  id: 'beta-2026-12',
  title: '实机体验问卷',
  description: '用于收集游玩体验反馈',
  entryLabel: '填写问卷',
  questions: [
    { id: 'q_score', type: 'rating', title: '总体评分', required: true, min: 1, max: 5 },
    {
      id: 'q_pace',
      type: 'single',
      title: '节奏感受',
      required: true,
      options: [
        { value: 'slow', label: '偏慢' },
        { value: 'good', label: '正好' },
      ],
    },
    {
      id: 'q_like',
      type: 'multi',
      title: '喜欢的部分',
      options: [
        { value: 'story', label: '剧情' },
        { value: 'ui', label: '界面' },
      ],
    },
    {
      id: 'q_note',
      type: 'text',
      title: '补充建议',
      multiline: true,
      maxLength: 200,
    },
  ],
};

describe('normalizePlaytestSurvey', () => {
  it('空表单与无有效题目一律归一化为 null', () => {
    expect(normalizePlaytestSurvey(null)).toBeNull();
    expect(normalizePlaytestSurvey(undefined)).toBeNull();
    expect(normalizePlaytestSurvey({})).toBeNull();
    expect(normalizePlaytestSurvey({ id: 'x', title: '空问卷', questions: [] })).toBeNull();
    expect(
      normalizePlaytestSurvey({
        id: 'x',
        title: '无效题',
        questions: [{ id: 'q1', type: 'single', title: '没选项', options: [] }],
      }),
    ).toBeNull();
  });

  it('合法问卷完整保留并去重重复题号与选项', () => {
    const normalized = normalizePlaytestSurvey({
      ...SAMPLE_SURVEY,
      questions: [
        ...SAMPLE_SURVEY.questions,
        { id: 'q_score', type: 'rating', title: '重复题号应丢弃' },
      ],
    });
    expect(normalized).not.toBeNull();
    expect(normalized?.questions).toHaveLength(4);
    expect(normalized?.questions[0]?.title).toBe('总体评分');
  });
});

describe('buildPlaytestSurveyResponse', () => {
  it('拦截缺必答题或全空提交', () => {
    const empty = buildPlaytestSurveyResponse(SAMPLE_SURVEY, {}, 'home');
    expect(empty).toEqual({
      ok: false,
      missingRequiredIds: ['q_score', 'q_pace'],
      empty: true,
    });

    const partial = buildPlaytestSurveyResponse(SAMPLE_SURVEY, { q_score: 5 }, 'menu');
    expect(partial).toEqual({
      ok: false,
      missingRequiredIds: ['q_pace'],
      empty: false,
    });
  });

  it('正常构造结构化问卷提交并脱敏文本题', () => {
    const result = buildPlaytestSurveyResponse(
      SAMPLE_SURVEY,
      {
        q_score: 5,
        q_pace: 'good',
        q_like: ['story', 'ui'],
        q_note: '好玩！不要带 sk-secret1234567890 和 https://private.lan/v1?key=abc',
      },
      'prompt',
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.response).toEqual({
      surveyId: 'beta-2026-12',
      surveyTitle: '实机体验问卷',
      entry: 'prompt',
      answers: [
        { questionId: 'q_score', questionTitle: '总体评分', type: 'rating', value: 5 },
        {
          questionId: 'q_pace',
          questionTitle: '节奏感受',
          type: 'single',
          value: 'good',
          labels: ['正好'],
        },
        {
          questionId: 'q_like',
          questionTitle: '喜欢的部分',
          type: 'multi',
          value: ['story', 'ui'],
          labels: ['剧情', '界面'],
        },
        {
          questionId: 'q_note',
          questionTitle: '补充建议',
          type: 'text',
          value: expect.any(String),
        },
      ],
    });
    const note = result.response.answers[3]?.value as string;
    expect(note).not.toContain('sk-secret1234567890');
    expect(note).not.toContain('private.lan');
    expect(note).not.toContain('key=abc');
  });
});
