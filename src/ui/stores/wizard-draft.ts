import { onScopeDispose, type ComputedRef } from 'vue';
import type { CreationPreset } from '../lib/turn-presets';

// ===== 向导草稿（C-12）=====

/** 整份向导草稿的 localStorage 键（带版本；结构不兼容时升版本号，旧键自然作废） */
export const WIZARD_DRAFT_KEY = 'createWizardDraft_v1';
export const WIZARD_DRAFT_VERSION = 1;
/** 旧版「只存大纲」的草稿键 —— 不知道属于哪个角色，构造时直接丢弃 */
const LEGACY_OUTLINE_DRAFT_KEY = 'plotOutlineDraft_v1';
const DRAFT_SAVE_DEBOUNCE_MS = 400;

// 只有一个 localStorage 草稿位。旧实例可能还有没执行的 Vue 侦听器或异步回调，
// 因此换实例时既要取消已有计时器，也要收回旧实例的写入权。
interface DraftWriter {
  timer?: ReturnType<typeof setTimeout>;
}
let currentDraftWriter: DraftWriter | undefined;

export interface WizardDraft {
  version: number;
  draftId: string;
  savedAt: number;
  currentStep: number;
  generationMode: string;
  interactiveProgression?: boolean;
  creationPreset?: CreationPreset;
  difficultyId: string | null;
  character: Record<string, unknown>;
  equipments: unknown;
  items: unknown;
  skills: unknown;
  background: unknown;
  customBackgroundText: unknown;
  destinyCoreId: unknown;
  systemCoreEntryUid: unknown;
  workshopCoreProjectId: unknown;
  enabledWorkshopProjectIds: unknown;
  dlcEntryUids?: unknown;
  enabledCharacterEntryUids: unknown;
  enabledCharacterDefinitionIds: unknown;
  plot: Record<string, unknown>;
  outline: {
    draftId: string;
    outline: unknown;
    chapters: unknown;
    outlineHistory: unknown;
    chaptersHistory: unknown;
  } | null;
  /**
   * 玩家改过的开场提示词（null / 缺席 = 跟随默认）。2026-11-20 加入，可选字段不升版本：
   * 旧草稿没有它就读作「未改过」。
   */
  openingPromptDraft?: unknown;
  /** 玩家改写那一刻的默认提示词快照，用来判断之后建档输入是否又变了（过期提示） */
  openingPromptDraftBase?: unknown;
}

export function newDraftId(): string {
  try {
    return crypto.randomUUID();
  } catch {
    return `draft-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  }
}

function isWizardDraft(v: unknown): v is WizardDraft {
  if (!v || typeof v !== 'object') return false;
  const d = v as Record<string, unknown>;
  return (
    d.version === WIZARD_DRAFT_VERSION &&
    typeof d.draftId === 'string' &&
    d.draftId !== '' &&
    !!d.character &&
    typeof d.character === 'object'
  );
}

function cancelTimer(writer?: DraftWriter) {
  if (writer?.timer === undefined) return;
  clearTimeout(writer.timer);
  writer.timer = undefined;
}

/** 管理草稿位的读写和生命周期。字段投影、内容保护和恢复业务规则留给创建向导。 */
export function useWizardDraft(
  snapshot: ComputedRef<WizardDraft>,
  hasContent: ComputedRef<boolean>,
) {
  cancelTimer(currentDraftWriter);
  const writer: DraftWriter = {};
  currentDraftWriter = writer;

  onScopeDispose(() => {
    cancelTimer(writer);
    if (currentDraftWriter === writer) currentDraftWriter = undefined;
  });

  // 旧版只存大纲，无法判断属于哪个角色，不能恢复到下一位主角身上。
  try {
    localStorage.removeItem(LEGACY_OUTLINE_DRAFT_KEY);
  } catch {
    /* 浏览器可能禁止访问本地存储 */
  }

  function readDraft(): WizardDraft | undefined {
    if (currentDraftWriter !== writer) return;
    try {
      const raw = localStorage.getItem(WIZARD_DRAFT_KEY);
      if (!raw) return;
      try {
        const draft: unknown = JSON.parse(raw);
        if (isWizardDraft(draft)) return draft;
      } catch {
        /* 损坏的 JSON 与不兼容的版本同样丢弃 */
      }
      localStorage.removeItem(WIZARD_DRAFT_KEY);
    } catch {
      /* 存储不可用时从空向导开始 */
    }
  }

  // Vue 可能先收到同步保存或清空，再执行同一轮侦听器。下次编辑前 computed 返回同一快照。
  let handled: WizardDraft | undefined;
  function write(clear: boolean) {
    if (currentDraftWriter !== writer) return;
    cancelTimer(writer);
    try {
      handled = snapshot.value;
      if (clear || (!hasContent.value && !handled.generationMode)) {
        localStorage.removeItem(WIZARD_DRAFT_KEY);
      } else {
        localStorage.setItem(WIZARD_DRAFT_KEY, JSON.stringify({ ...handled, savedAt: Date.now() }));
      }
    } catch {
      /* 存储不可用或已满不应阻碍建档 */
    }
  }

  const autoSaveDraft = () => write(false);
  const clearDraft = () => write(true);
  function scheduleDraftSave(next: WizardDraft) {
    if (currentDraftWriter !== writer || handled === next) return;
    handled = undefined;
    cancelTimer(writer);
    writer.timer = setTimeout(autoSaveDraft, DRAFT_SAVE_DEBOUNCE_MS);
  }

  return { readDraft, autoSaveDraft, clearDraft, scheduleDraftSave };
}
