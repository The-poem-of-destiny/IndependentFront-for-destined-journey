/**
 * 实机测试结构化问卷的纯函数层：定义归一化、填写校验与提交体构造。
 * 无 I/O、无 Vue/Pinia 依赖，与中心服 `playtest-survey.ts` / `playtest-schema.ts` 逐字段对齐。
 */
import type {
  PlaytestSurvey,
  PlaytestSurveyAnswer,
  PlaytestSurveyEntry,
  PlaytestSurveyOption,
  PlaytestSurveyQuestion,
  PlaytestSurveyQuestionType,
  PlaytestSurveyResponse,
} from '../types/types-playtest';
import { scrubText } from './playtest-projection';

const QUESTION_TYPES = new Set<PlaytestSurveyQuestionType>(['rating', 'single', 'multi', 'text']);
const MAX_QUESTIONS = 50;
const MAX_OPTIONS = 20;
const DEFAULT_TEXT_MAX_LENGTH = 500;
const HARD_TEXT_MAX_LENGTH = 2000;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function cleanStr(value: unknown, max: number): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

function clampInt(value: unknown, fallback: number, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value)) return fallback;
  return Math.min(max, Math.max(min, value));
}

function normalizeOptions(raw: unknown): PlaytestSurveyOption[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: PlaytestSurveyOption[] = [];
  for (const item of raw) {
    if (!isPlainObject(item)) continue;
    const value = cleanStr(item.value, 64);
    const label = cleanStr(item.label, 120);
    if (!value || !label || seen.has(value)) continue;
    seen.add(value);
    out.push({ value, label });
    if (out.length >= MAX_OPTIONS) break;
  }
  return out;
}

function normalizeQuestion(raw: unknown): PlaytestSurveyQuestion | null {
  if (!isPlainObject(raw)) return null;
  const id = cleanStr(raw.id, 64);
  const title = cleanStr(raw.title, 200);
  const type = raw.type as PlaytestSurveyQuestionType;
  if (!id || !title || !QUESTION_TYPES.has(type)) return null;

  const description = cleanStr(raw.description, 400);
  const base: PlaytestSurveyQuestion = {
    id,
    type,
    title,
    ...(description ? { description } : {}),
    ...(raw.required === true ? { required: true } : {}),
  };

  if (type === 'single' || type === 'multi') {
    const options = normalizeOptions(raw.options);
    if (options.length === 0) return null;
    base.options = options;
    return base;
  }

  if (type === 'rating') {
    const min = clampInt(raw.min, 1, 1, 9);
    const max = clampInt(raw.max, 5, min + 1, 10);
    base.min = min;
    base.max = max;
    return base;
  }

  const placeholder = cleanStr(raw.placeholder, 120);
  const maxLength = clampInt(raw.maxLength, DEFAULT_TEXT_MAX_LENGTH, 1, HARD_TEXT_MAX_LENGTH);
  if (raw.multiline === true) base.multiline = true;
  if (placeholder) base.placeholder = placeholder;
  base.maxLength = maxLength;
  return base;
}

/**
 * 将服务端下发的未知问卷载荷收窄为合法的 {@link PlaytestSurvey}。
 * 允许表单为空（`null`、`undefined`、`{}`、`questions: []`），空表单一律返回 `null`（前端隐藏问卷入口）。
 */
export function normalizePlaytestSurvey(raw: unknown): PlaytestSurvey | null {
  if (!isPlainObject(raw)) return null;
  const id = cleanStr(raw.id, 64);
  const title = cleanStr(raw.title, 120);
  if (!id || !title || !Array.isArray(raw.questions) || raw.questions.length === 0) return null;

  const seen = new Set<string>();
  const questions: PlaytestSurveyQuestion[] = [];
  for (const item of raw.questions) {
    const q = normalizeQuestion(item);
    if (!q || seen.has(q.id)) continue;
    seen.add(q.id);
    questions.push(q);
    if (questions.length >= MAX_QUESTIONS) break;
  }
  if (questions.length === 0) return null;

  const description = cleanStr(raw.description, 500);
  const entryLabel = cleanStr(raw.entryLabel, 40);
  return {
    id,
    title,
    ...(description ? { description } : {}),
    ...(entryLabel ? { entryLabel } : {}),
    questions,
  };
}

export type PlaytestSurveyDraft = Record<string, number | string | string[] | undefined>;

export type BuildSurveyResponseResult =
  | { ok: true; response: PlaytestSurveyResponse }
  | { ok: false; missingRequiredIds: string[]; empty: boolean };

/**
 * 校验草稿并构造与中心服 `parsePlaytestReport` 严格对齐的结构化问卷回答。
 * 必填题缺失或全部未作答时返回 `ok: false`；自由文本自动脱敏并按题上限裁剪。
 */
export function buildPlaytestSurveyResponse(
  survey: PlaytestSurvey,
  draft: PlaytestSurveyDraft,
  entry: PlaytestSurveyEntry,
): BuildSurveyResponseResult {
  const missingRequiredIds: string[] = [];
  const answers: PlaytestSurveyAnswer[] = [];

  for (const q of survey.questions) {
    const raw = draft[q.id];
    if (q.type === 'rating') {
      const min = q.min ?? 1;
      const max = q.max ?? 5;
      if (typeof raw === 'number' && Number.isSafeInteger(raw) && raw >= min && raw <= max) {
        answers.push({
          questionId: q.id,
          questionTitle: scrubText(q.title, 200),
          type: 'rating',
          value: raw,
        });
      } else if (q.required) {
        missingRequiredIds.push(q.id);
      }
      continue;
    }

    if (q.type === 'single') {
      const options = q.options ?? [];
      const matched =
        typeof raw === 'string' ? options.find((opt) => opt.value === raw) : undefined;
      if (matched) {
        answers.push({
          questionId: q.id,
          questionTitle: scrubText(q.title, 200),
          type: 'single',
          value: matched.value,
          labels: [scrubText(matched.label, 120)],
        });
      } else if (q.required) {
        missingRequiredIds.push(q.id);
      }
      continue;
    }

    if (q.type === 'multi') {
      const options = q.options ?? [];
      const selectedSet = new Set(Array.isArray(raw) ? raw : []);
      const matched = options.filter((opt) => selectedSet.has(opt.value));
      if (matched.length > 0) {
        answers.push({
          questionId: q.id,
          questionTitle: scrubText(q.title, 200),
          type: 'multi',
          value: matched.map((opt) => opt.value),
          labels: matched.map((opt) => scrubText(opt.label, 120)),
        });
      } else if (q.required) {
        missingRequiredIds.push(q.id);
      }
      continue;
    }

    const limit = clampInt(q.maxLength, DEFAULT_TEXT_MAX_LENGTH, 1, HARD_TEXT_MAX_LENGTH);
    const trimmed = typeof raw === 'string' ? raw.trim() : '';
    if (trimmed.length > 0) {
      answers.push({
        questionId: q.id,
        questionTitle: scrubText(q.title, 200),
        type: 'text',
        value: scrubText(trimmed, limit),
      });
    } else if (q.required) {
      missingRequiredIds.push(q.id);
    }
  }

  if (missingRequiredIds.length > 0 || answers.length === 0) {
    return {
      ok: false,
      missingRequiredIds,
      empty: answers.length === 0,
    };
  }

  return {
    ok: true,
    response: {
      surveyId: survey.id,
      surveyTitle: scrubText(survey.title, 120),
      entry,
      answers,
    },
  };
}
