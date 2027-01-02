/**
 * 捏人页 Store — 角色创建状态管理
 *
 * 数据来源:
 * - start-catalog-mechanics.ts — 难度档位/性别枚举 + 目录 schema 与纯函数（**引擎**，D24）
 * - 内容注册表 `catalog` 面 — 命定核心/背景/种族费用/身份费用/起始地树（**内容**，D24）
 * - 内容注册表 `bloodlines` 面 — 血脉集（D25②，经 `getBloodlineSet()` 读）
 * - 内容注册表 `branding` 面 — 纪元名（D9，存档创建时盖章）
 * - tier-constants.ts — 7 层级 HP/MP/SP 乘数
 * - custom_start_index.html — BP/AP/消耗计算 原版逻辑
 *
 * 🔴 **内容三面是异步加载的**（D16/D24）：`initContent()` 是本 store 的加载门，
 * 捏人页在挂载时 await 它。加载完成前所有目录派生的 computed 都是空列表 ——
 * 组件必须看 `contentStatus` 决定画加载态/空态，而不是把空列表当成「没有内容」。
 */

import { applyNsfwMode, filterNsfwBooks, nsfwEnabled } from '@engine/content/nsfw-filter';
import { sanitizeCustomCatalogItem } from '@engine/content/start-custom-entries';
import { defineStore } from 'pinia';
import { isDirectMode, type GenerationMode } from '@engine/story/generation-mode';
import { ref, computed, watch, onScopeDispose } from 'vue';
import {
  getActivePackPayload,
  getPackRuntimeRevision,
  isProtectedContentInstalled,
  subscribePackRuntime,
} from '@engine/content/pack-runtime';
import type {
  CharacterState,
  CreatePreset,
  PlotSettings,
  PlotOutline,
  SaveSlot,
  ApiEndpoint,
  AgentConfig,
  ExperienceMode,
} from '@engine/types/types';
import { calcResources } from '@engine/character/tier-constants';
import { characterLoreEntryUid } from '@engine/character/character-definitions';
// 🆕 经验系统改造 v1：创建角色时 totalExp/expToNext 用累计表语义（旧 expCap 已退役）
import { getRequiredXpForLevel, xpToNextNumber } from '@engine/character/exp-table';
// Q-05：从模型输出抢救 JSON 的唯一入口
import { extractJsonPayload } from '@engine/utils/model-json';
import { getBloodlineList, getBloodlineSet, type BloodlineSet } from '@engine/character/bloodlines';
import { AgentClient } from '@engine/agents/agent-client';
import {
  tryParseOutline,
  outlineToEvents,
  createOutlineFromAgent,
  type ParsedOutlineOutput,
} from '@engine/plot/plot-outline';
import type { AgentContext } from '@engine/types/types';
import { playerPortraitKey, type CreationEntry as TurnCreationEntry } from '@engine/turn/creation';
import { newPortraitDraft, portraitLibrary } from '../lib/portrait-draft';
import { GAME_EPOCH_YEAR } from '@engine/time/time-system';
import { buildOpeningPrompt as buildEngineOpeningPrompt } from '@engine/prompts/opening-prompt';
import { buildStartLoadout, type StartLoadoutInput } from '@engine/content/start-loadout';
import { MAX_START_LEVEL } from '@engine/content/start-catalog-mechanics';
import { useSettingsStore } from './settings-store';
import { useUIStore } from './ui-store';
import { turnCardEnabled, turnSource } from '../lib/turn-route';
import { useCreateCustomLibraryStore } from './create-custom-library-store';
import { parseAgeHint } from '@engine/character/character-age';
import { createStoryContextV2Marker } from '@engine/story/story-context-mode';
import {
  type CatalogItem,
  type CatalogData,
  type BackgroundTemplate,
  type DestinyCore,
  type DifficultyPreset,
  type CatalogRarityCode,
  type BackgroundCategory,
  GENDER_OPTIONS,
  ATTRIBUTE_NAMES,
  ATTR_CN_TO_EN,
  parseCatalogData,
  isCatalogPopulated,
  findDifficultyPreset,
  lookupCost,
  costTableOptions,
  flattenLocationTree,
  filterBackgroundsByCategory,
  countBackgroundsByCategory,
} from '@engine/content/start-catalog';
import { ensureContentRegistryLoaded, getContentRegistry } from './content-store';
import { getBranding } from '../branding-defaults';
import {
  loadPinnedCreationBooks,
  loadWorldBooksWithFallback,
} from '@engine/content/builtin-worldbooks';
import {
  isStrictPackVerificationEnabled,
  sanitizeProtectedBackground,
  sanitizeProtectedCatalogItem,
  shouldRedactProtectedDebugExports,
} from '@engine/content/pack-policy-runtime';
import { useApiSourceStore } from './api-source-store';
import { useWorldBookStore } from './worldbook-store';
import { useWorkshopStore } from './workshop-store';
import { getAgentSettings, resolveAgentLlmParams } from './agent-settings';
// 🆕 F10（2026-09-04）：plot_outline 端点解析与 game-pipeline 走同一个 fail-closed 解析器
import { buildApiEndpoints, resolveAgentEndpoint } from '../lib/endpoint-resolver';
import { filterBooksByEnabledEntries } from '@engine/content/worldbook-loader';
import type { WorldBook, WorldBookEntry } from '@engine/types/types';
import {
  applyWorkshopSelection,
  buildWorkshopEnableOptions,
  workshopReference,
  type WorkshopEnableOption,
} from '../lib/workshop-enable';
import { useBeautifierStore } from './beautifier-store';
import {
  ATTRIBUTES_STEP,
  JOURNEY_STEPS,
  LEGACY_STEPS,
  PORTRAIT_STEP,
  confirmStep,
  creationStepDisabled,
  MISSING_FIELDS_PREFIX,
  PRESET_STEP,
} from '../lib/create-options';
import type { CreationPreset } from '../lib/turn-presets';
import { collectDlcGroups, resolveDlc, toggleDlc, type DlcGroup } from '../lib/create-dlc';

// ===== 类型 =====

/**
 * 捏人预设 —— 定义已迁到 `@engine/types/types`（分层收口）。
 *
 * 它是 Dexie `createPresets` 表的落库形状，`database.ts` 要拿它标 `CreatePresetRecord.data`；
 * 留在本 store 里就只能让引擎反向 `import type ... from '../ui/stores/create-store'`。
 * 这里 re-export 同一个名字，`PresetModal.vue` 等既有消费方的 import 路径一字未改。
 */
export type { CreatePreset } from '@engine/types/types';

type CreateTurnSave = (saveId: string, input: TurnCreationData) => Promise<void>;

/** 角色创建结果。只含普通数据，由楼层引擎负责建档。 */
export interface TurnCreationData {
  playerPortraitKey?: string;
  character: CharacterState;
  generationMode: 'direct' | 'direct_cached';
  interactiveProgression?: boolean;
  difficulty: DifficultyPreset;
  experienceMode: ExperienceMode;
  destinyPoints: number;
  remainingPoints: number;
  era: string;
  loadout: StartLoadoutInput;
  openingPrompt: string;
  plotSettings: PlotSettings;
  outline?: PlotOutline;
  outlineChapters: ParsedOutlineOutput['chapters'];
  core?: TurnCreationEntry;
  characters: TurnCreationEntry[];
  disabledCharacters: TurnCreationEntry[];
  extraEntries: TurnCreationEntry[];
  dlcEntryUids?: string[];
}

/** 选择步骤里「玩家自制条目全局库」那一组的分组名；有条目时排在子分类最前 */
export const CUSTOM_LIBRARY_GROUP = '我的自定义';

/** 主角生日不绑定出生年份，原卡可保留闰日。 */
type Birthday = { month: number; day: number };

/** 草稿与预设使用同一套月日规则，不合法的生日按未填写处理。 */
function sanitizeBirthday(raw: unknown): Birthday | null {
  return parseAgeHint({ birthday: raw }, turnCardEnabled).birthday ?? null;
}

// ===== 原版常量 (custom_start_index.html) =====
const MAX_BP = 25;
const BP_PER_ATTR_MAX = 6;

function getTier(level: number): number {
  if (level <= 4) return 1;
  if (level <= 8) return 2;
  if (level <= 12) return 3;
  if (level <= 16) return 4;
  if (level <= 20) return 5;
  if (level <= 24) return 6;
  return 7;
}

const TIER_NAMES = ['普通', '中坚', '精英', '史诗', '传说', '神话', '神祗'];

// ===== 向导草稿（C-12）=====

/** 整份向导草稿的 localStorage 键（带版本；结构不兼容时升版本号，旧键自然作废） */
export const WIZARD_DRAFT_KEY = 'createWizardDraft_v1';
const WIZARD_DRAFT_VERSION = 1;
/** 旧版「只存大纲」的草稿键 —— 不知道属于哪个角色，构造时直接丢弃 */
const LEGACY_OUTLINE_DRAFT_KEY = 'plotOutlineDraft_v1';
const DRAFT_SAVE_DEBOUNCE_MS = 400;

/**
 * 最近一个 store 实例的「取消待写」句柄。新实例构造时先调它 ——
 * 防的是旧实例（测试里的上一个 pinia、HMR 前的旧模块）的去抖计时器晚到，
 * 把别人的草稿写进本实例刚恢复/清空的草稿位。
 */
let pendingWizardDraftSave: (() => void) | null = null;

interface WizardDraft {
  playerPortraitKey?: string;
  portraitPromptId?: string;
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

function newDraftId(): string {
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

function asRecord(v: unknown): Record<string, unknown> {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}

function str(v: unknown, fallback: string): string {
  return typeof v === 'string' ? v : fallback;
}

function int(v: unknown, fallback: number, min: number, max: number): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) return fallback;
  return Math.min(max, Math.max(min, Math.round(v)));
}

function strArray(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
}

/** 五维分配表：缺键补 0，值夹到 [0, max] */
function attrRecord(v: unknown, max: number): Record<string, number> {
  const src = asRecord(v);
  const out: Record<string, number> = {};
  for (const attr of ATTRIBUTE_NAMES) out[attr] = int(src[attr], 0, 0, max);
  return out;
}

/** 草稿里的目录物品：结构不对的条目丢弃 */
function catalogItems(v: unknown, category: CatalogItem['category']): CatalogItem[] {
  if (!Array.isArray(v)) return [];
  return v.filter((raw): raw is CatalogItem => {
    const r = asRecord(raw);
    return (
      typeof r.id === 'string' &&
      typeof r.name === 'string' &&
      r.category === category &&
      typeof r.cost === 'number' &&
      Array.isArray(r.tag) &&
      !!r.effect &&
      typeof r.effect === 'object'
    );
  });
}

function backgroundTemplate(v: unknown): BackgroundTemplate | null {
  const r = asRecord(v);
  return typeof r.id === 'string' && typeof r.name === 'string' && typeof r.fullText === 'string'
    ? (r as unknown as BackgroundTemplate)
    : null;
}

// ===== Store =====

export const useCreateStore = defineStore('create', () => {
  const generationMode = ref<'' | GenerationMode>('');
  const interactiveProgression = ref<boolean>();
  const creationPreset = ref<CreationPreset>();
  // 草稿和角色模板只带本机提示词的引用，正文与临时修改不随角色保存。
  const promptLibrary = computed(() => portraitLibrary(useSettingsStore().settings));
  function freshPortrait(key?: string, promptId?: string) {
    return newPortraitDraft(key, promptLibrary.value, promptId);
  }
  const portrait = ref(freshPortrait());
  const linkedPortraitPrompt = computed(() =>
    promptLibrary.value.items.find((item) => item.id === portrait.value.slot),
  );
  const lastStep = confirmStep(turnCardEnabled);
  // ═══════════════════════════════════════════════════════
  // 步骤控制
  // ═══════════════════════════════════════════════════════
  const stepOrder = (turnCardEnabled ? JOURNEY_STEPS : LEGACY_STEPS)
    .map(({ id }) => id)
    .filter((id) => !creationStepDisabled(id));
  const currentStep = ref(stepOrder[0]);
  const attributeStep = turnCardEnabled ? ATTRIBUTES_STEP : 1;

  /**
   * 各必填步骤仍缺的项（中文短语，供页脚提示与最终提交报错共用）。
   *
   * 角色资料和属性在楼层建档中分两步，旧入口仍在同一步。这里是「缺什么」的唯一真源：
   * `stepValid` 与 `persistJourney` 的最终边界都从它派生，避免两处校验各写一份后漂移。
   */
  const stepMissing = computed<Record<number, string[]>>(() => {
    const basic: string[] = [];
    const conditions = difficulty.value === null ? ['难度'] : [];
    if (!isDirectMode(generationMode.value))
      (turnCardEnabled ? conditions : basic).push('生成模式');
    if (name.value.trim().length === 0) basic.push('角色名');
    if (race.value === '' || (race.value === '自定义' && customRace.value.trim() === '')) {
      basic.push('种族');
    }
    if (startLocation.value.trim() === '' || isCustomStartLocationEmpty()) basic.push('起始地点');
    const attributes = turnCardEnabled ? ([] as string[]) : basic;
    if (remainingBP.value !== 0) attributes.push('基础属性点');
    if (remainingAP.value !== 0) attributes.push('额外属性点');
    return {
      0: conditions,
      1: basic,
      [ATTRIBUTES_STEP]: attributes,
      // 命定核心：内置条目**或**工坊系统项目，二者择一即可放行。
      // 只认前者时，选了工坊核心的用户会卡死在这一步（按钮永远不亮，且没有任何提示）。
      // 🔴 必须按**解析后**的条目判定：只看 id 非空时，预设里残留的、已卸载工坊项目或
      //    已不存在条目的 id 也能放行，建出一个没有核心（或悬空核心）的存档。
      // 内容确实没有任何核心候选（加载成功且名单为空）时豁免 —— 否则建档无路可走。
      2: coreRequired.value && !hasResolvedCore.value ? ['命定核心'] : [],
    };
  });

  /** 自定义起始地点选中但未填写名称 */
  function isCustomStartLocationEmpty(): boolean {
    return startLocation.value === '自定义' && customStartLocation.value.trim() === '';
  }

  /** 转生点数超支额（未超支为 0）。创造模式 100 万点下自然恒为 0 */
  const overspentPoints = computed(() => Math.max(0, totalCost.value - reincarnationPoints.value));

  /**
   * 建档前的**聚合**缺项清单（带所属步骤，供页脚跳转）—— 最后一步与 `persistJourney`
   * 共用的唯一闸门（UIL-11）。
   *
   * 在各必填步骤缺项之外，C-06 追加「转生点数超支 N 点」：等级/金钱/命运点数/种族身份/
   * 换难度/自定义物品都可能把余额推成负数。它**只进聚合闸门、不进单步 stepValid** ——
   * 步进器仍允许暂时超支以便玩家来回调整，只是超着支建不了档。
   * 归到「基础信息」步骤：那里的消耗明细列全了所有开销项，是最直接的调整处。
   */
  const missingItems = computed<Array<{ label: string; step: number }>>(() => {
    const items = stepOrder.flatMap((step) =>
      (stepMissing.value[step] ?? []).map((label) => ({ label, step })),
    );
    if (overspentPoints.value > 0) {
      items.push({ label: `转生点数超支 ${overspentPoints.value} 点`, step: attributeStep });
    }
    // 建档入口 createJourney 拒收超过上限的初始等级（创造模式同样受限），这里提前拦下并说明；
    // 非整数 / 低于 1 的等级（理论上只可能来自外部写入）同样挡在落库之前
    if (level.value > MAX_START_LEVEL) {
      items.push({ label: `初始等级超过上限 ${MAX_START_LEVEL} 级`, step: attributeStep });
    } else if (!Number.isInteger(level.value) || level.value < 1) {
      items.push({ label: `初始等级必须是 1–${MAX_START_LEVEL} 的整数`, step: attributeStep });
    }
    // 玩家把开场提示词清空：首条用户消息不能是空的。默认提示词恒非空，所以只看改写稿
    if (openingPromptDraft.value !== null && openingPromptDraft.value.trim() === '') {
      items.push({ label: '开场提示词', step: lastStep });
    }
    return items;
  });

  /** 第一个仍有缺项的步骤（含超支归属的步骤）；全部齐备时为 null */
  const firstIncompleteStep = computed<number | null>(() => {
    return stepOrder.find((id) => missingItems.value.some((item) => item.step === id)) ?? null;
  });

  const stepValid = computed<Record<number, boolean>>(() => ({
    0: stepMissing.value[0].length === 0,
    1: stepMissing.value[1].length === 0,
    2: stepMissing.value[2].length === 0,
    [ATTRIBUTES_STEP]: stepMissing.value[ATTRIBUTES_STEP].length === 0,
    [PORTRAIT_STEP]: true, // 立绘可跳过，不要求玩家配置出图连接。
    3: true, // 角色启用（可选）
    4: true, // 装备选择
    5: true, // 背景故事
    6: true, // 剧情规划
    [PRESET_STEP]: true, // 原卡的调整预设。旧入口在下方直接进入确认。
    // 确认提交：聚合全部必填步骤 —— 步骤条可自由跳转、预设可在任一步晚加载，
    // 不能假设玩家「曾经通过过」前面的步骤。
    [lastStep]: firstIncompleteStep.value === null,
  }));

  function nextStep() {
    const next = stepOrder[stepOrder.indexOf(currentStep.value) + 1];
    if (next !== undefined && stepValid.value[currentStep.value]) currentStep.value = next;
  }
  function prevStep() {
    const prev = stepOrder[stepOrder.indexOf(currentStep.value) - 1];
    if (prev !== undefined) currentStep.value = prev;
  }

  // ═══════════════════════════════════════════════════════
  // 内容加载门（D16/D24）—— 捏人页整页的前置
  // ═══════════════════════════════════════════════════════

  /**
   * 目录内容态。组件按它画加载态/空态。
   *
   * - `idle` 还没有人 await 过 `initContent()`
   * - `loading` 首轮加载在飞
   * - `ready` 注册表给出了非空目录
   * - `empty` 注册表就绪但目录是空的（内容缺席 / JSON 坏了 / fetch 失败）
   *
   * 🔴 `empty` **不是异常**，是「这台机器上没有内容」。捏人页要画空态而不是崩 ——
   * 注册表的逐面加载器本身永不抛（失败面保持原值），所以「加载失败」在这里
   * 与「内容确实为空」不可区分，也不必区分。
   */
  /**
   * 当前目录内容（注册表 `catalog` 面的收窄结果）。
   *
   * 🔴 **必须是 ref 而不是直接读 `getContentRegistry()`**：注册表是模块级普通变量、
   * 不带响应式，computed 里直接读它会在首次求值后永久缓存住空目录 —— 表现是
   * 内容加载完了但捏人页还是空的。装包重灌注册表时同理，靠 `initContent(true)` 重取。
   *
   * 🔴 构造时**同步**取一次：boot 链（`loadProjectDefaults`）已经灌过注册表，
   * 于是常态下 store 一建好就有内容，加载门只在冷路径（直接进捏人页 URL / 装包后）
   * 才真的等。少了这一步，每次进页面都会先闪一帧空列表。
   */
  const catalog = ref<CatalogData>(parseCatalogData(getContentRegistry().catalog));

  /** 当前血脉集（注册表 `bloodlines` 面，D25②）——同样为了响应式才落 ref */
  const bloodlineSet = ref<BloodlineSet>(getBloodlineSet());

  /**
   * 纪元名（注册表 `branding` 面，D9）。
   *
   * 🔴 引擎里**没有**具体纪元名（`time-system` 的缺省是中性空串）。真值由内容侧供给，
   * 内容缺席时落 `NEUTRAL_BRANDING.era`（中性名，不是 IP 纪元名）。
   * 存档创建时它被盖章进 `SaveProfile.gameTime.era`，此后只读存档（D9）。
   *
   * 🔴 解析走 `branding-defaults` 的 `getBranding()`（品牌面**唯一**解析处，D26），
   * 不在这里另写一个「读 raw.era」—— 两个解析器就是漂移的来路。
   */
  const era = ref(getBranding().era);

  const contentStatus = ref<'idle' | 'loading' | 'ready' | 'empty'>(
    isCatalogPopulated(catalog.value) ? 'ready' : 'idle',
  );

  /** 首轮加载的 memo（幂等闸）；`initContent(true)` 清掉它重取 */
  let contentPromise: Promise<void> | null = null;

  /**
   * 捏人页的内容加载门（幂等、**永不抛**）。
   *
   * 组件在 `onMounted` 里 `await store.initContent()`；重复调用零 I/O。
   * 注册表自身的 fetch 已经逐面兜底并上报 `contentStatus`（content-store），
   * 这里只负责把它的结果搬进响应式 ref 并给出四态。
   *
   * @param force 装包/卸载后重取（跳过 memo）
   */
  function initContent(force = false): Promise<void> {
    if (force) contentPromise = null;
    if (contentPromise) return contentPromise;
    // 已经同步拿到内容就不画加载态（否则每次进页面都闪一下「正在加载」）
    if (contentStatus.value !== 'ready') contentStatus.value = 'loading';
    contentPromise = (async () => {
      try {
        await ensureContentRegistryLoaded();
      } catch {
        /* ensureContentRegistryLoaded 自己就永不抛；这里只兜最外层意外 */
      }
      const reg = getContentRegistry();
      catalog.value = parseCatalogData(reg.catalog);
      bloodlineSet.value = getBloodlineSet();
      era.value = getBranding().era;
      contentStatus.value = isCatalogPopulated(catalog.value) ? 'ready' : 'empty';
      if (startLocation.value.trim() === '') {
        const firstDefault = flatLocationOptions.value.find((opt) => opt.value !== '自定义');
        if (firstDefault) startLocation.value = firstDefault.value;
      }
      pruneRestoredBackground();
      warmSelectionCatalog();
    })();
    return contentPromise;
  }

  // ═══════════════════════════════════════════════════════
  // 难度
  // ═══════════════════════════════════════════════════════
  const difficulty = ref<DifficultyPreset | null>(null);
  const reincarnationPoints = ref(1000);

  function selectDifficulty(id: string) {
    const preset = findDifficultyPreset(id);
    if (preset) {
      difficulty.value = preset;
      reincarnationPoints.value = preset.points;
    }
  }

  // ═══════════════════════════════════════════════════════
  // 角色基本信息 (→ 变量路径)
  // ═══════════════════════════════════════════════════════
  const name = ref('');
  const gender = ref('男');
  const customGender = ref('');
  const age = ref(18);
  /** 主角生日；null = 未填（建档时由 ensureCharacterAge 兜底为 1 月 1 日） */
  const birthday = ref<Birthday | null>(null);
  const race = ref('人类');
  const customRace = ref('');
  const identity = ref('非贵族平民');
  const customIdentity = ref('');
  const initialLocationTree = flattenLocationTree(catalog.value.startLocations);
  const startLocation = ref(initialLocationTree.find((opt) => opt.value !== '自定义')?.value ?? '');
  const customStartLocation = ref('');
  const persona = ref('');

  /** 起始地级联树（内容侧） */
  const startLocationTree = computed(() => catalog.value.startLocations);
  /** 扁平化地点列表（叶子；树 → `{ label: '洲 > 国 > 城', value }`） */
  const flatLocationOptions = computed(() => flattenLocationTree(catalog.value.startLocations));

  // 🔴 血脉走 `bloodlineSet` 这个 ref 而不是无参 `getBloodlineList()`（D25②/T10）：
  //    后者同步读模块级注册表，而注册表不是响应式的 —— computed 会把首次求值时
  //    那份空集永久缓存住，内容加载完了种族下拉仍然只有「自定义」一项。
  const raceOptions = computed(() => {
    const bloodlines = getBloodlineList(bloodlineSet.value);
    return [
      ...bloodlines.map((b) => ({ label: b.name, value: b.name })),
      { label: '自定义', value: '自定义' },
    ];
  });

  const identityOptions = computed(() => costTableOptions(catalog.value.identityCosts));

  // ═══════════════════════════════════════════════════════
  // 等级 & 属性 (→ 变量路径) — 对齐原版 custom_start_index.html
  // ═══════════════════════════════════════════════════════
  const level = ref(1);
  /** 🆕 经验档位（简单/普通模式，2026-08-24）：创建存档时写入 SaveProfile.experienceMode，游戏内可随时切换 */
  const experienceMode = ref<ExperienceMode>('normal');
  const basePoints = ref<Record<string, number>>({ 力量: 0, 敏捷: 0, 体质: 0, 智力: 0, 精神: 0 });
  const attributePoints = ref<Record<string, number>>({
    力量: 0,
    敏捷: 0,
    体质: 0,
    智力: 0,
    精神: 0,
  });

  const tier = computed(() => getTier(level.value));
  const tierName = computed(() => TIER_NAMES[tier.value - 1]);
  const tierBonus = computed(() => tier.value - 1);

  const usedBP = computed(() => Object.values(basePoints.value).reduce((a, b) => a + b, 0));
  const remainingBP = computed(() => MAX_BP - usedBP.value);

  function addBasePoint(attr: string) {
    if (remainingBP.value > 0 && (basePoints.value[attr] || 0) < BP_PER_ATTR_MAX) {
      basePoints.value = { ...basePoints.value, [attr]: (basePoints.value[attr] || 0) + 1 };
    }
  }
  function removeBasePoint(attr: string) {
    if ((basePoints.value[attr] || 0) > 0) {
      basePoints.value = { ...basePoints.value, [attr]: (basePoints.value[attr] || 0) - 1 };
    }
  }
  /**
   * 直接设定某项基础点：取整，钳到 [0, min(单项上限, 当前值 + 剩余点)]，返回实际写入值。
   * NaN 不改动，返回原值（输入框据此把显示值写回）。
   */
  function setBasePoint(attr: string, value: number): number {
    const current = basePoints.value[attr] || 0;
    const n = Math.round(value);
    if (Number.isNaN(n)) return current;
    const cap = Math.min(BP_PER_ATTR_MAX, current + remainingBP.value);
    const next = Math.max(0, Math.min(cap, n));
    if (next !== current) basePoints.value = { ...basePoints.value, [attr]: next };
    return next;
  }
  /** 只分剩余点：按属性固定顺序逐轮给未满项 +1，余数落在靠前属性，保留已有差值 */
  function distributeBasePointsEvenly() {
    const next: Record<string, number> = { ...basePoints.value };
    let left = remainingBP.value;
    while (left > 0) {
      let progressed = false;
      for (const attr of ATTRIBUTE_NAMES) {
        if (left <= 0) break;
        if ((next[attr] || 0) < BP_PER_ATTR_MAX) {
          next[attr] = (next[attr] || 0) + 1;
          left--;
          progressed = true;
        }
      }
      if (!progressed) break;
    }
    basePoints.value = next;
  }
  /** 清零后重掷：重复 MAX_BP 次，每次在未满项里等概率取一项 +1 */
  function randomizeBasePoints(rng: () => number = Math.random) {
    const next: Record<string, number> = {};
    for (const attr of ATTRIBUTE_NAMES) next[attr] = 0;
    for (let i = 0; i < MAX_BP; i++) {
      const open = ATTRIBUTE_NAMES.filter((attr) => next[attr] < BP_PER_ATTR_MAX);
      if (open.length === 0) break;
      const idx = Math.min(open.length - 1, Math.floor(rng() * open.length));
      next[open[idx]]++;
    }
    basePoints.value = next;
  }
  function resetBasePoints() {
    const next: Record<string, number> = {};
    for (const attr of ATTRIBUTE_NAMES) next[attr] = 0;
    basePoints.value = next;
  }

  const maxAP = computed(() => Math.max(0, level.value - 1));
  const usedAP = computed(() => Object.values(attributePoints.value).reduce((a, b) => a + b, 0));
  const remainingAP = computed(() => maxAP.value - usedAP.value);
  const attributesFullyAllocated = computed(
    () => remainingBP.value === 0 && remainingAP.value === 0,
  );

  function addAttributePoint(attr: string) {
    if (remainingAP.value > 0) {
      attributePoints.value = {
        ...attributePoints.value,
        [attr]: (attributePoints.value[attr] || 0) + 1,
      };
    }
  }
  function removeAttributePoint(attr: string) {
    if ((attributePoints.value[attr] || 0) > 0) {
      attributePoints.value = {
        ...attributePoints.value,
        [attr]: (attributePoints.value[attr] || 0) - 1,
      };
    }
  }

  // 原版: 等级变化时重置 AP
  // flush: 'sync' 确保预设加载时 level 赋值后 watch 立即执行完毕，
  // 再由后续 attributePoints = {...} 恢复预设值，不被异步 flush 覆盖。
  watch(
    level,
    () => {
      attributePoints.value = { 力量: 0, 敏捷: 0, 体质: 0, 智力: 0, 精神: 0 };
    },
    { flush: 'sync' },
  );

  const finalAttributes = computed(() => {
    const result: Record<string, number> = {};
    for (const attr of ATTRIBUTE_NAMES) {
      result[attr] =
        (basePoints.value[attr] || 0) + tierBonus.value + (attributePoints.value[attr] || 0);
    }
    return result;
  });

  const resourcesPreview = computed(() => {
    const a = finalAttributes.value;
    return calcResources(tier.value, {
      str: a['力量'] || 5,
      dex: a['敏捷'] || 5,
      con: a['体质'] || 5,
      int: a['智力'] || 5,
      spi: a['精神'] || 5,
    });
  });
  const hpPreview = computed(() => resourcesPreview.value.hp);
  const mpPreview = computed(() => resourcesPreview.value.mp);
  const spPreview = computed(() => resourcesPreview.value.sp);

  // ═══════════════════════════════════════════════════════
  // 经济 — 对齐原版消耗公式
  // ═══════════════════════════════════════════════════════
  const destinyPoints = ref(0);
  const money = ref(0);

  const raceCost = computed(() => lookupCost(catalog.value.raceCosts, race.value));
  const identityCost = computed(() => lookupCost(catalog.value.identityCosts, identity.value));
  const equipmentCost = computed(() =>
    selectedEquipments.value.reduce((s, e) => s + (e.cost || 0), 0),
  );
  const itemCost = computed(() =>
    selectedItems.value.reduce((s, i) => s + (i.cost || 0) * (i.quantity || 1), 0),
  );
  const skillCost = computed(() => selectedSkills.value.reduce((s, sk) => s + (sk.cost || 0), 0));
  const moneyCost = computed(() => Math.ceil(money.value / 100));
  const destinyCost = computed(() => Math.ceil(destinyPoints.value / 2));
  const levelCost = computed(() => Math.max(0, level.value - 1) * 5);

  const totalCost = computed(
    () =>
      raceCost.value +
      identityCost.value +
      levelCost.value +
      usedAP.value +
      equipmentCost.value +
      itemCost.value +
      skillCost.value +
      moneyCost.value +
      destinyCost.value,
  );
  const remainingPoints = computed(() => reincarnationPoints.value - totalCost.value);

  // ═══════════════════════════════════════════════════════
  // 命定核心
  // ═══════════════════════════════════════════════════════
  const destinyCore = ref<DestinyCore | null>(null);
  const destinyCorePool = computed(() => catalog.value.destinyCores);

  function selectDestinyCore(coreId: string) {
    const core = catalog.value.destinyCores.find((c) => c.id === coreId);
    destinyCore.value = core ?? null;
  }

  // ═══════════════════════════════════════════════════════
  // Phase 10h: 世界书驱动的命定核心 + 角色启用
  // ═══════════════════════════════════════════════════════

  /** system_core 世界书条目列表（命定核心候选） */
  const systemCoreEntries = ref<WorldBookEntry[]>([]);

  /** character 世界书条目列表（可启用角色） */
  const characterEntries = ref<WorldBookEntry[]>([]);
  const characterDefinitions = ref<import('@engine/types/types-character').CharacterDefinition[]>(
    [],
  );
  const enabledCharacterDefinitionIds = ref<Set<string>>(new Set());

  /**
   * 命定核心名单（世界书 system_core 条目 + 工坊系统项目）的加载态。
   * `failed` 时命定核心步骤给错误与重试；`loaded` 且名单为空时豁免核心必选。
   */
  const coreCatalogStatus = ref<'idle' | 'loading' | 'loaded' | 'failed'>('idle');

  /** 选中的命定核心 entry uid */
  const selectedSystemCoreEntryUid = ref<string | null>(null);

  /** 选中的命定核心条目 */
  const selectedSystemCoreEntry = computed<WorldBookEntry | null>(() => {
    if (selectedSystemCoreEntryUid.value === null) return null;
    return systemCoreEntries.value.find((e) => e.uid === selectedSystemCoreEntryUid.value) ?? null;
  });

  /** 勾选的 character entry uids */
  const enabledCharacterEntryUids = ref<Set<string>>(new Set());

  // DLC 使用内容源的真实 UID；旧草稿的角色勾选要等角色定义映射完毕才可迁移。
  const dlcGroups = ref<DlcGroup[]>([]);
  const dlcEntryUids = ref<string[]>();
  let migrateDlcCharacters = false;
  const enabledDlc = computed(() => {
    const enabled = new Set(dlcEntryUids.value);
    return dlcGroups.value.filter((group) => group.uids.some((uid) => enabled.has(uid)));
  });
  const dlcChanged = computed(() => {
    if (!dlcEntryUids.value) return false;
    if (coreCatalogStatus.value !== 'loaded') return true;
    const enabled = new Set(enabledDlc.value.map((group) => group.name));
    return dlcGroups.value.some((group) => group.defaultEnabled !== enabled.has(group.name));
  });

  function dlcForCharacter(uid?: string) {
    return uid ? dlcGroups.value.find((group) => group.uids.includes(uid)) : undefined;
  }

  /** 从同一份组选择同步原生角色和未迁移的条目，保留不属于 DLC 的勾选。 */
  function applyDlc(names: ReadonlySet<string>) {
    if (!dlcGroups.value.length) return;
    const selected = resolveDlc(dlcGroups.value, names);
    dlcEntryUids.value = dlcGroups.value
      .filter((group) => selected.has(group.name))
      .flatMap((group) => group.uids);
    function sync(uid: string | undefined, set: Set<string>, id: string) {
      const group = dlcForCharacter(uid);
      if (!group) return;
      if (selected.has(group.name)) set.add(id);
      else set.delete(id);
    }
    for (const d of characterDefinitions.value)
      sync(characterLoreEntryUid(d), enabledCharacterDefinitionIds.value, d.id);
    for (const entry of characterEntries.value)
      sync(entry.uid, enabledCharacterEntryUids.value, entry.uid);
  }

  function reconcileDlc() {
    if (coreCatalogStatus.value !== 'loaded') return;
    if (!dlcGroups.value.length) {
      dlcEntryUids.value = undefined;
      migrateDlcCharacters = false;
      return;
    }
    const selected = new Set(
      (dlcEntryUids.value === undefined
        ? dlcGroups.value.filter((group) => group.defaultEnabled)
        : enabledDlc.value
      ).map((group) => group.name),
    );
    if (migrateDlcCharacters) {
      const legacy = new Map(
        characterEntries.value.map((entry) => [
          entry.uid,
          enabledCharacterEntryUids.value.has(entry.uid),
        ]),
      );
      for (const d of characterDefinitions.value) {
        const uid = characterLoreEntryUid(d);
        if (uid) legacy.set(uid, enabledCharacterDefinitionIds.value.has(d.id));
      }
      for (const group of dlcGroups.value) {
        if (group.uids.some((uid) => legacy.get(uid))) selected.add(group.name);
        else if (group.uids.some((uid) => legacy.has(uid))) selected.delete(group.name);
      }
      migrateDlcCharacters = false;
    }
    applyDlc(selected);
  }

  async function toggleCharacterDlc(group: DlcGroup) {
    const next = await toggleDlc(
      dlcGroups.value,
      new Set(enabledDlc.value.map((item) => item.name)),
      group,
    );
    if (next) applyDlc(next);
  }

  // ── P1-5: 第三条轴 —— 启用的工坊项目（项目级多选，D10/D12）──────────
  //
  // 工坊核心与内置核心互斥，附加项目可多选。楼层存档保留项目引用，
  // 非楼层存档的条目选择仍展开为工坊条目的全局 UID。

  /** 已装工坊项目（含各自条目 uid），由 {@link loadWorldBookEntries} 填充 */
  const workshopOptions = ref<WorkshopEnableOption[]>([]);

  /** 勾选的工坊项目 id（**不含**被选作命定核心的那个，见下） */
  const enabledWorkshopProjectIds = ref<Set<string>>(new Set());
  /** 关联角色的正文不在候选列表里，按本次加载的过滤结果查找。 */
  const creationEntries = new Map<string, WorldBookEntry>();

  /**
   * 上游标了「系统」标签的工坊项目 —— 它们是**命定核心候选**，不是附加内容。
   *
   * ★ 分成两拨的理由: 命定核心是单选且必选（`stepValid[2]`），而附加内容是多选且
   * 可选。此前工坊项目一律进多选那拨，于是「选了一个工坊命定核心」既满足不了
   * 核心的必选闸门（用户卡在这一步过不去），语义上也说不通 —— 两个命定核心同时
   * 生效，世界观直接打架。
   */
  const availableProjects = computed(() =>
    workshopOptions.value.filter((o) => !turnCardEnabled || o.entryUids.length || o.hasRules),
  );
  const workshopSystemOptions = computed(() =>
    availableProjects.value.filter((o) => o.tags.includes('系统')),
  );

  /** 其余工坊项目（角色/事件/扩展…）—— 附加内容，多选 */
  const workshopExtraOptions = computed(() =>
    availableProjects.value.filter((o) => !o.tags.includes('系统')),
  );

  /**
   * 选作命定核心的工坊项目 id。与 {@link selectedSystemCoreEntryUid} **互斥** ——
   * 命定核心只有一个，内置的和工坊的抢同一个位置。
   */
  const selectedWorkshopCoreProjectId = ref<string | null>(null);

  /** 选中的工坊命定核心（展示用） */
  const selectedWorkshopCore = computed<WorkshopEnableOption | null>(
    () =>
      workshopSystemOptions.value.find(
        (o) => o.projectId === selectedWorkshopCoreProjectId.value,
      ) ?? null,
  );

  /** 单选工坊命定核心（传 null 取消）。选中即清掉内置核心 —— 互斥 */
  function selectWorkshopCore(projectId: string | null) {
    selectedWorkshopCoreProjectId.value = projectId;
    if (projectId !== null) selectedSystemCoreEntryUid.value = null;
  }

  /** toggle 勾选工坊项目（项目级，一次连带其全部条目） */
  function toggleWorkshopProject(projectId: string) {
    const next = new Set(enabledWorkshopProjectIds.value);
    if (next.has(projectId)) {
      next.delete(projectId);
    } else {
      next.add(projectId);
    }
    enabledWorkshopProjectIds.value = next;
  }

  /** 只刷新已安装项目，不重新载入创角表单。以工坊事务成功后的本地目录为准。 */
  function refreshWorkshopOptions(books?: WorldBook[]) {
    const ws = useWorkshopStore();
    if (!books && (!ws.ready || coreCatalogStatus.value !== 'loaded')) return;
    workshopOptions.value = buildWorkshopEnableOptions(
      ws.projects,
      books ??
        filterNsfwBooks(
          useWorldBookStore().books.filter((book) => book.partition === 'creative_workshop'),
          nsfwEnabled(),
        ),
      useBeautifierStore().userRules,
    );
    pruneWorkshopExtras();
    pruneUnresolvedCoreSelection();
  }

  function pruneWorkshopExtras() {
    // 更新可能改变「系统」标签。已卸载或转成核心的项目不能继续占用附加项目槽。
    const extras = new Set(workshopExtraOptions.value.map((option) => option.projectId));
    const selected = [...enabledWorkshopProjectIds.value].filter((id) => extras.has(id));
    if (selected.length !== enabledWorkshopProjectIds.value.size) {
      enabledWorkshopProjectIds.value = new Set(selected);
    }
  }

  /** 本机原卡可能与占位版共用浏览器库，同 id 的内置书只在本次读取中替换。 */
  async function loadCreationBooks(): Promise<WorldBook[]> {
    const wb = useWorldBookStore();
    await Promise.all([wb.init(), ensureContentRegistryLoaded()]);
    const pack = getActivePackPayload();
    if (pack) return wb.books.length ? wb.books : [...(pack.worldBooks ?? [])];
    if (isProtectedContentInstalled()) throw new Error('请先解锁内容包');
    if (turnSource !== 'pinned') return loadWorldBooksWithFallback(wb.books);
    const local = await loadPinnedCreationBooks();
    return [
      ...local,
      ...wb.books.filter((book) => !book.builtIn || book.partition === 'creative_workshop'),
    ];
  }

  /** 加载命定核心、可选角色与工坊。 */
  async function loadWorldBookEntries() {
    coreCatalogStatus.value = 'loading';
    try {
      const rawBooks = await loadCreationBooks();
      const { availableCharacterDefinitions } =
        await import('@engine/character/character-definitions');
      // 角色候选要看原书判断「链接到整条露骨人设条目」；列表展示用开关投影后的书
      characterDefinitions.value = availableCharacterDefinitions(rawBooks, turnCardEnabled);
      const books = filterNsfwBooks(rawBooks, nsfwEnabled());
      dlcGroups.value = turnCardEnabled ? collectDlcGroups(books) : [];
      const linked = new Set(characterDefinitions.value.map(characterLoreEntryUid));
      migrateCharacterSelections();
      systemCoreEntries.value = books
        .filter((b) => b.partition === 'system_core')
        .flatMap((b) => b.entries.filter((entry) => !entry.extra?.turn?.withCores));
      characterEntries.value = books
        .filter((b) => b.partition === 'character')
        .flatMap((b) =>
          b.entries.filter(
            (e) =>
              // 原卡有包裹角色分区的成对标签，不是可选角色。
              !(turnCardEnabled && !e.key?.length && /^<\/?[^<>]+>$/.test(e.content.trim())) &&
              // 被某个角色定义链接的人设条目随定义一起选，不再单列一项
              !linked.has(e.uid),
          ),
        );
      // P1-5: 工坊项目走自己的项目级列表（未安装的不出现）
      const ws = useWorkshopStore();
      await ws.init();
      refreshWorkshopOptions(books);
      creationEntries.clear();
      for (const book of books) {
        for (const entry of book.entries) {
          if (linked.has(entry.uid)) creationEntries.set(entry.uid, entry);
        }
      }
      coreCatalogStatus.value = 'loaded';
      // 名单到了才能判断预设/草稿里的核心与角色 id 是否仍有效
      pruneUnresolvedCoreSelection();
      pruneUnresolvedCharacterSelections();
      reconcileDlc();
    } catch (err) {
      // 加载失败要让命定核心步骤显示错误 + 重试，而不是永远停在「正在加载」
      console.warn('[create-store] 世界书条目加载失败:', err);
      creationEntries.clear();
      systemCoreEntries.value = [];
      characterEntries.value = [];
      characterDefinitions.value = [];
      dlcGroups.value = [];
      workshopOptions.value = [];
      coreCatalogStatus.value = 'failed';
    }
  }

  /** 当前选择能解析到真实候选（内置条目或已装工坊系统项目） */
  const hasResolvedCore = computed(
    () => selectedSystemCoreEntry.value !== null || selectedWorkshopCore.value !== null,
  );

  /** 命定核心候选总数（内置 system_core 条目 + 标「系统」的工坊项目） */
  const coreCandidateCount = computed(
    () => systemCoreEntries.value.length + workshopSystemOptions.value.length,
  );

  /**
   * 命定核心是否必选。只有「名单已成功加载且确实为空」才豁免：
   * 加载中 / 失败时名单为空不代表内容没有核心，豁免会放过本该选核心的存档。
   */
  const coreRequired = computed(
    () => !(coreCatalogStatus.value === 'loaded' && coreCandidateCount.value === 0),
  );

  /**
   * 清掉解析不到的核心 id（预设残留、工坊项目已卸载、条目已删除）。
   * 🔴 只在名单**已加载**后做：名单未到时清 id 会把合法的预设选择误删，
   *    所以加载完成时 {@link loadWorldBookEntries} 会再调一次。
   */
  function pruneUnresolvedCoreSelection() {
    if (coreCatalogStatus.value !== 'loaded') return;
    if (selectedSystemCoreEntryUid.value !== null && selectedSystemCoreEntry.value === null) {
      selectedSystemCoreEntryUid.value = null;
    }
    if (selectedWorkshopCoreProjectId.value !== null && selectedWorkshopCore.value === null) {
      selectedWorkshopCoreProjectId.value = null;
    }
  }

  /** 清掉切换内容包或关闭 NSFW 后已不存在的残留角色勾选（仅名单加载完成后执行） */
  function pruneUnresolvedCharacterSelections() {
    if (coreCatalogStatus.value !== 'loaded') return;
    const validEntryUids = new Set(characterEntries.value.map((e) => e.uid));
    const nextEntryUids = new Set(
      [...enabledCharacterEntryUids.value].filter((uid) => validEntryUids.has(uid)),
    );
    if (nextEntryUids.size !== enabledCharacterEntryUids.value.size) {
      enabledCharacterEntryUids.value = nextEntryUids;
    }
    const validDefIds = new Set(characterDefinitions.value.map((d) => d.id));
    const nextDefIds = new Set(
      [...enabledCharacterDefinitionIds.value].filter((id) => validDefIds.has(id)),
    );
    if (nextDefIds.size !== enabledCharacterDefinitionIds.value.size) {
      enabledCharacterDefinitionIds.value = nextDefIds;
    }
  }

  /** 单选命定核心（传 null 取消选择）。选中即清掉工坊核心 —— 互斥 */
  function selectSystemCoreEntry(uid: string | null) {
    selectedSystemCoreEntryUid.value = uid;
    if (uid !== null) selectedWorkshopCoreProjectId.value = null;
  }

  /**
   * 当前命定核心的展示名 —— 确认页与背景限定条件的**唯一**读取口。
   *
   * Phase 10h 起核心住在世界书条目（内置）或工坊系统项目里；旧目录字段 `destinyCore`
   * 只剩旧预设还可能写入，故仅作最后兜底。直接读旧字段的症状是：确认页永远不显示核心、
   * 带 `requiredDestinyCore` 的背景永远解不开。
   */
  /** 当前命定核心的作者（工坊项目作者 / 旧目录字段作者）；内置条目没有作者数据时为空 */
  const destinyCoreAuthor = computed<string>(() => {
    if (selectedSystemCoreEntry.value) return '';
    if (selectedWorkshopCore.value) return selectedWorkshopCore.value.authorName;
    return destinyCore.value?.author ?? '';
  });

  const destinyCoreName = computed<string>(
    () =>
      selectedSystemCoreEntry.value?.name ??
      selectedWorkshopCore.value?.name ??
      destinyCore.value?.name ??
      '',
  );

  /** 起始地点的展示/落库名：选「自定义」时取玩家输入的地点名 */
  const startLocationLabel = computed<string>(() =>
    startLocation.value === '自定义' ? customStartLocation.value.trim() : startLocation.value,
  );

  /** toggle 勾选角色 */
  function migrateCharacterSelections() {
    const legacy = new Set(enabledCharacterEntryUids.value);
    const native = new Set(enabledCharacterDefinitionIds.value);
    for (const definition of characterDefinitions.value) {
      const uid = characterLoreEntryUid(definition);
      if (uid && legacy.delete(uid)) {
        native.add(definition.id);
      }
    }
    enabledCharacterEntryUids.value = legacy;
    enabledCharacterDefinitionIds.value = native;
  }

  function toggleCharacterDefinition(id: string) {
    const definition = characterDefinitions.value.find((item) => item.id === id);
    const group = definition && dlcForCharacter(characterLoreEntryUid(definition));
    if (group) return toggleCharacterDlc(group);
    const next = new Set(enabledCharacterDefinitionIds.value);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    enabledCharacterDefinitionIds.value = next;
  }

  /** toggle 勾选旧资料条目 */
  function toggleCharacterEntry(uid: string) {
    const group = dlcForCharacter(uid);
    if (group) return toggleCharacterDlc(group);
    const next = new Set(enabledCharacterEntryUids.value);
    if (next.has(uid)) {
      next.delete(uid);
    } else {
      next.add(uid);
    }
    enabledCharacterEntryUids.value = next;
  }

  /** 构建存档用的完整命名空间世界书条目 UID 列表。 */
  function buildEnabledWorldBookEntries(): string[] {
    const ids: string[] = [];

    // 命定核心与角色直接存全局 UID
    if (selectedSystemCoreEntryUid.value !== null) {
      ids.push(selectedSystemCoreEntryUid.value);
    }

    for (const uid of enabledCharacterEntryUids.value) {
      ids.push(uid);
    }

    // 选中的角色定义 → 其链接的人设条目（给模型读的那份）一并进白名单
    for (const definition of characterDefinitions.value) {
      if (!enabledCharacterDefinitionIds.value.has(definition.id)) continue;
      const uid = characterLoreEntryUid(definition);
      if (uid && !ids.includes(uid)) ids.push(uid);
    }

    // P1-5: 启用的工坊项目 → 展开成该项目全部条目的完整工坊 UID（D12）。
    // 走同一个纯函数，与建档后的每存档面板共用一套展开语义。
    //
    // 工坊命定核心与附加项目在**存储上没有区别**（都是完整工坊 UID），
    // 区别只在捏人页的选择语义（单选/必选 vs 多选/可选）。所以这里合流即可，
    // 下游 filterBooksByEnabledEntries 不需要知道哪个是核心。
    const projectIds = new Set(enabledWorkshopProjectIds.value);
    if (selectedWorkshopCoreProjectId.value !== null) {
      projectIds.add(selectedWorkshopCoreProjectId.value);
    }
    return applyWorkshopSelection(ids, workshopOptions.value, projectIds);
  }

  // ═══════════════════════════════════════════════════════
  // 装备/道具/技能 选择 (→ 开场提示词路径)
  // ═══════════════════════════════════════════════════════
  const selectedEquipments = ref<CatalogItem[]>([]);
  const selectedItems = ref<CatalogItem[]>([]);
  const selectedSkills = ref<CatalogItem[]>([]);

  const activeCategory = ref<'equipment' | 'item' | 'skill'>('equipment');
  const rarityFilter = ref<CatalogRarityCode | 'all'>('all');
  const typeFilter = ref<string>('all');

  const equipmentGroups = ref<Record<string, CatalogItem[]>>({});
  const itemGroups = ref<Record<string, CatalogItem[]>>({});
  const skillGroups = ref<Record<string, CatalogItem[]>>({});

  /** 内容包使用扁平目录。装备按装备标签细分，物品和技能按类型分组。 */
  function groupSelectionPool(pool: CatalogItem[]) {
    const groups: Record<string, CatalogItem[]> = Object.create(null);
    const used = new Set<string>();
    for (const item of pool) {
      const group =
        item.group || (item.category === 'equipment' && item.tag?.[0]) || item.type || '其他';
      // 不同版本的同名装备可能共用 id，选择、删除和恢复草稿都需要区分它们。
      let id = item.id;
      for (let i = 2; used.has(id); i++) id = `${item.id}#${i}`;
      used.add(id);
      (groups[group] ??= []).push(id === item.id ? item : { ...item, id });
    }
    return groups;
  }

  /** 从当前已加载的内容目录预热装备/道具/技能分组，不回落外部 CDN */
  function warmSelectionCatalog(prune = true) {
    equipmentGroups.value = groupSelectionPool(catalog.value.equipmentPool);
    itemGroups.value = groupSelectionPool(catalog.value.itemPool);
    skillGroups.value = groupSelectionPool(catalog.value.skillPool);
    if (prune) pruneRestoredCatalogSelections();
  }
  warmSelectionCatalog(false);

  /** 当前大分类对应的分组数据 */
  const customLibrary = useCreateCustomLibraryStore();

  const activeGroups = computed<Record<string, CatalogItem[]>>(() => {
    let groups: Record<string, CatalogItem[]>;
    switch (activeCategory.value) {
      case 'equipment':
        groups = equipmentGroups.value;
        break;
      case 'item':
        groups = itemGroups.value;
        break;
      case 'skill':
        groups = skillGroups.value;
        break;
      default:
        return {};
    }
    // 玩家自制条目全局库：当前大分类下有条目时并成一组（选中仍走 selectCatalogItem）
    const custom = customLibrary.byCategory(activeCategory.value);
    if (custom.length === 0) return groups;
    return {
      ...groups,
      [CUSTOM_LIBRARY_GROUP]: [...custom, ...(groups[CUSTOM_LIBRARY_GROUP] ?? [])],
    };
  });

  const filteredPool = computed(() => {
    const groups = activeGroups.value;
    // typeFilter 现存的是「分组 key」（剑类武器/头部防具…），'all' = 跨组全部
    let pool: CatalogItem[];
    if (typeFilter.value !== 'all' && groups[typeFilter.value]) {
      pool = groups[typeFilter.value];
    } else {
      pool = Object.values(groups).flat();
    }
    if (rarityFilter.value !== 'all') {
      pool = pool.filter((i) => i.rarity === rarityFilter.value);
    }
    return pool;
  });

  watch(activeCategory, () => {
    typeFilter.value = 'all';
  });

  /**
   * 子分类 = 当前大分类下仓库的分组 key
   * 装备 → 剑类武器/斧锤类武器/头部防具/戒指… · 技能 → 主动/被动…
   * 完全对齐参考仓库 Selections 的 Object.keys(data) 语义
   */
  const subCategories = computed(() =>
    Object.keys(activeGroups.value).sort((a, b) => {
      // 「我的自定义」恒在最前，其余按中文排序
      if (a === CUSTOM_LIBRARY_GROUP) return -1;
      if (b === CUSTOM_LIBRARY_GROUP) return 1;
      return a.localeCompare(b, 'zh');
    }),
  );

  function isSelected(item: CatalogItem): boolean {
    switch (item.category) {
      case 'equipment':
        return selectedEquipments.value.some((e) => e.id === item.id);
      case 'item':
        return selectedItems.value.some((i) => i.id === item.id);
      case 'skill':
        return selectedSkills.value.some((s) => s.id === item.id);
    }
  }

  /** 选中这一项实际要花的点数（道具按数量计，与 itemCost 同口径） */
  function selectionCost(item: CatalogItem): number {
    const unit = item.cost || 0;
    return item.category === 'item' ? unit * (item.quantity || 1) : unit;
  }

  /**
   * 物品不可选的原因（可见文案）；可选时返回 null。
   *
   * C-05：选择步骤的卡片、按钮与 {@link selectCatalogItem} 共用这一处判定 ——
   * 此前 canSelect 只用于样式，「选择」按钮无条件添加，预算形同虚设。
   */
  function selectBlockReason(item: CatalogItem): string | null {
    if (isSelected(item)) return null; // 已选中 = 可以保留
    const shortfall = selectionCost(item) - remainingPoints.value;
    if (shortfall > 0) return `点数不足，还差 ${shortfall} 点`;
    // 种族限制 (为未来数据扩展预留)
    const requiredRace = (item as any).requiredRace as string | undefined;
    if (requiredRace && requiredRace !== race.value) return `需要种族「${requiredRace}」`;
    // 身份限制 (为未来数据扩展预留)
    const requiredIdentity = (item as any).requiredIdentity as string | undefined;
    if (requiredIdentity && requiredIdentity !== identity.value) {
      return `需要身份「${requiredIdentity}」`;
    }
    return null;
  }

  /** 检查物品是否可以选中: 点数足够 + 未选中 + 种族/身份限制 */
  function canSelect(item: CatalogItem): boolean {
    return selectBlockReason(item) === null;
  }

  /**
   * 从目录选中一项（选择步骤的唯一入口）。不可选（点数不足/限制不符/已选中）时不加，返回 false。
   * 预设加载与自定义物品走 add* 原语，不受此闸约束 —— 它们造成的超支由 stepMissing 的
   * 「转生点数超支」在建档边界拦下（C-06）。
   */
  function selectCatalogItem(item: CatalogItem): boolean {
    if (isSelected(item) || !canSelect(item)) return false;
    if (item.category === 'equipment') addEquipment(item);
    else if (item.category === 'item') addItem(item);
    else addSkill(item);
    return true;
  }

  function addEquipment(item: CatalogItem) {
    if (isSelected(item)) return;
    // 允许同一个 type 选多个装备（不强制替换）
    selectedEquipments.value = [...selectedEquipments.value, item];
  }

  function removeEquipment(itemId: string) {
    selectedEquipments.value = selectedEquipments.value.filter((e) => e.id !== itemId);
  }

  function addItem(item: CatalogItem) {
    const existing = selectedItems.value.find((i) => i.id === item.id);
    if (existing) {
      selectedItems.value = selectedItems.value.map((i) =>
        i.id === item.id ? { ...i, quantity: (i.quantity || 1) + (item.quantity || 1) } : i,
      );
    } else {
      selectedItems.value = [...selectedItems.value, { ...item }];
    }
  }

  function removeItem(itemId: string) {
    selectedItems.value = selectedItems.value.filter((i) => i.id !== itemId);
  }

  function addSkill(item: CatalogItem) {
    if (isSelected(item)) return;
    selectedSkills.value = [...selectedSkills.value, item];
  }

  function removeSkill(skillId: string) {
    selectedSkills.value = selectedSkills.value.filter((s) => s.id !== skillId);
  }

  /** 编辑自定义物品（按 id 原地替换，供 SelectedPanel 编辑入口） */
  function updateEquipment(item: CatalogItem) {
    selectedEquipments.value = selectedEquipments.value.map((e) => (e.id === item.id ? item : e));
  }
  function updateItem(item: CatalogItem) {
    selectedItems.value = selectedItems.value.map((i) => (i.id === item.id ? item : i));
  }
  function updateSkill(item: CatalogItem) {
    selectedSkills.value = selectedSkills.value.map((s) => (s.id === item.id ? item : s));
  }

  function clearAllSelections() {
    selectedEquipments.value = [];
    selectedItems.value = [];
    selectedSkills.value = [];
  }

  // ═══════════════════════════════════════════════════════
  // 背景故事
  // ═══════════════════════════════════════════════════════
  const selectedBackground = ref<BackgroundTemplate | null>(null);
  const customBackgroundText = ref('');

  function selectBackground(bg: BackgroundTemplate | null) {
    selectedBackground.value = bg;
    // 不再清空 customBackgroundText — 用户可能在预设和自定义之间切换，
    // buildOpeningPrompt 优先用预设，所以保留自定义文本不影响正确性。
  }

  // ═══════════════════════════════════════════════════════
  // 背景分类 (4 侧栏: 通用/身份/种族/地区)
  // ═══════════════════════════════════════════════════════

  const activeBackgroundCategory = ref<BackgroundCategory>('universal');

  // 计数与筛选共用 `classifyBackground`（start-catalog-mechanics）：
  // 各写一套判定就会出现「侧栏写 7 条、点进去只有 5 条」那种对不上。
  const backgroundCategories = computed(() => {
    const counts = countBackgroundsByCategory(catalog.value.backgrounds);
    return [
      { key: 'universal' as const, label: '通用开局', count: counts.universal },
      { key: 'identity' as const, label: '身份限定', count: counts.identity },
      { key: 'race' as const, label: '种族限定', count: counts.race },
      { key: 'location' as const, label: '地区限定', count: counts.location },
    ];
  });

  const filteredBackgrounds = computed(() =>
    filterBackgroundsByCategory(catalog.value.backgrounds, activeBackgroundCategory.value),
  );

  /** 检查单个背景是否满足所有限定条件 */
  function checkBackgroundConditions(bg: BackgroundTemplate): {
    valid: boolean;
    missing: string[];
  } {
    const missing: string[] = [];
    if (bg.requiredRace && race.value !== bg.requiredRace) {
      missing.push(`种族需为「${bg.requiredRace}」`);
    }
    if (bg.requiredIdentity && identity.value !== bg.requiredIdentity) {
      missing.push(`身份需为「${bg.requiredIdentity}」`);
    }
    if (bg.requiredLocation) {
      const loc = startLocation.value;
      // 前缀匹配: 如 "诺瓦·瓦伦蒂亚城" 匹配 "大陆中南部区域-瓦伦蒂亚公国-诺瓦·瓦伦蒂亚城-外城区"
      if (loc !== bg.requiredLocation && !loc.includes(bg.requiredLocation)) {
        missing.push(`出生地需在「${bg.requiredLocation}」`);
      }
    }
    if (bg.requiredDestinyCore) {
      const dc = destinyCoreName.value;
      if (!dc || !dc.includes(bg.requiredDestinyCore)) {
        missing.push(`命定核心需为「${bg.requiredDestinyCore}」`);
      }
    }
    return { valid: missing.length === 0, missing };
  }

  // ═══════════════════════════════════════════════════════
  // 剧情规划 — 对齐 PlotSettings 类型 (types.ts)
  // ═══════════════════════════════════════════════════════
  const plotMode = ref<'off' | 'side' | 'main'>('off');
  const plotDurationYears = ref(5);
  const plotAllowNonWorldbookNpc = ref(true);
  const plotDifficultyTier = ref<number | 'adaptive'>('adaptive');
  const plotGenrePreference = ref<
    Array<
      | 'combat'
      | 'mystery'
      | 'social'
      | 'romance'
      | 'exploration'
      | 'politics'
      | 'survival'
      | 'tragedy'
    >
  >(['combat']);
  const plotCustomPreference = ref('');
  const plotFocusRegion = ref('');
  const plotChapterCount = ref(0);
  const plotEventsPerChapter = ref(0);
  const plotTabooContent = ref('');
  const plotOutline = ref<PlotOutline | null>(null);
  /** 结构化章节（含 keyEvents）— startJourney 时经 outlineToEvents 生成事件树 */
  const plotOutlineChapters = ref<ParsedOutlineOutput['chapters']>([]);
  const isPlotGenerating = ref(false);
  /** 大纲预览是否已揭示（防剧透遮罩，捏人页本地状态） */
  const plotOutlineRevealed = ref(false);
  const plotGenerationError = ref<string | null>(null);

  /** 流式生成实时统计（捏人页统计条用；null = 非生成中） */
  const plotStreamStats = ref<{
    phase: 'connecting' | 'thinking' | 'streaming';
    round: number;
    chars: number;
    reasoningChars: number;
    charsPerSec: number;
    estimatedTotal: number;
    estimatedRemainingSec: number | null;
    elapsedSec: number;
  } | null>(null);
  /** 当前生成轮的 AbortController（取消按钮用） */
  let plotAbortController: AbortController | null = null;

  /**
   * 预计大纲总字数 —— 三档：上轮实际（正文 + 思维链）最准 → 历史版 content 膨胀 → 公式兜底。
   * 🔴 分子/分母同口径：实时统计的「已生成字数」= 正文 + 思维链，故这里也必须含思维链，
   *    否则首次/再次生成的「预计剩余」都会偏小（只算正文时思维链被丢）。
   * 公式（首次生成无历史可用）：每子态势按新提示词产出规模估算
   * （desc 200~400 + trigger/complete/fail + XML 标签开销 ≈ 520），再乘思维链系数 ≈ 0.5。
   */
  function estimateOutlineChars(): number {
    const lastMeta = lastPlotGenerationMeta.value;
    if (lastMeta) {
      const total = (lastMeta.rawResponse?.length ?? 0) + (lastMeta.reasoning?.length ?? 0);
      if (total > 0) return total;
    }
    const hist = outlineHistory.value[outlineHistory.value.length - 1];
    if (hist?.content?.length) return Math.round(hist.content.length * 1.6);
    const ps = plotSettings.value;
    const chapters = ps.main?.chapterCount || ps.side?.chapterCount || 3;
    const eventsPerCh = ps.main?.eventsPerChapter || ps.side?.eventsPerChapter || 3;
    const body = chapters * eventsPerCh * 520 + 1800;
    return Math.round(body + body * 0.5);
  }

  /** 取消当前大纲生成（用户主动中止） */
  function abortPlotGeneration(): void {
    const controller = plotAbortController;
    if (!controller) return;
    plotAbortController = null;
    controller.abort();
    isPlotGenerating.value = false;
    plotStreamStats.value = null;
    plotGenerationError.value = '大纲生成已取消';
  }
  onScopeDispose(abortPlotGeneration);
  /** 最近一次大纲生成的完整 AI 数据（供导出） */
  const lastPlotGenerationMeta = ref<{
    messages: Array<{ role: string; content: string }>;
    rawResponse: string;
    reasoning?: string;
    finishReason?: string;
    model: string;
    timestamp: number;
  } | null>(null);
  let outlinePackPayload = getActivePackPayload();
  onScopeDispose(
    subscribePackRuntime(() => {
      const next = getActivePackPayload();
      const locked = isProtectedContentInstalled() && !next;
      if (isProtectedContentInstalled()) lastPlotGenerationMeta.value = null;
      if (next !== outlinePackPayload) {
        outlinePackPayload = next;
        creationEntries.clear();
        abortPlotGeneration();
        lastPlotGenerationMeta.value = null;
        if (locked) {
          // 锁包瞬间清空内存中受保护目录、背景、角色、工坊候选并关闭预设弹窗，防残留泄密与撕裂
          catalog.value = parseCatalogData(undefined);
          bloodlineSet.value = getBloodlineSet();
          equipmentGroups.value = {};
          itemGroups.value = {};
          skillGroups.value = {};
          systemCoreEntries.value = [];
          characterEntries.value = [];
          characterDefinitions.value = [];
          workshopOptions.value = [];
          contentStatus.value = 'idle';
          contentPromise = null;
          showPresetModal.value = false;
          selectedEquipments.value = selectedEquipments.value.map(sanitizeProtectedCatalogItem);
          selectedItems.value = selectedItems.value.map(sanitizeProtectedCatalogItem);
          selectedSkills.value = selectedSkills.value.map(sanitizeProtectedCatalogItem);
          selectedBackground.value = sanitizeProtectedBackground(selectedBackground.value);
          openingPromptDraftBase.value = null;
          restoredCatalogSelectionsPending = true;
          restoredBackgroundPending = selectedBackground.value !== null;
        }
      }
    }),
  );
  /** 会话内大纲历史（最多 5 版，重新生成/修改时旧版入栈，可回退） */
  const outlineHistory = ref<PlotOutline[]>([]);
  const chaptersHistory = ref<ParsedOutlineOutput['chapters'][]>([]);

  const plotSettings = computed<PlotSettings>(() => {
    const ps: PlotSettings = { mode: plotMode.value, tabooContent: plotTabooContent.value.trim() };
    if (plotMode.value === 'main') {
      const tier = plotDifficultyTier.value === 'adaptive' ? undefined : plotDifficultyTier.value;
      ps.main = {
        durationYears: plotDurationYears.value,
        allowNonWorldbookNpc: plotAllowNonWorldbookNpc.value,
        ...(tier !== undefined ? { difficultyTier: tier } : {}),
        genrePreference: plotGenrePreference.value,
        customPreference: plotCustomPreference.value.trim() || '',
      };
      if (plotChapterCount.value > 0) ps.main.chapterCount = plotChapterCount.value;
      if (plotEventsPerChapter.value > 0) ps.main.eventsPerChapter = plotEventsPerChapter.value;
    } else if (plotMode.value === 'side') {
      ps.side = {
        focusRegion: plotFocusRegion.value.trim() || '',
      };
      if (plotChapterCount.value > 0) ps.side.chapterCount = plotChapterCount.value;
      if (plotEventsPerChapter.value > 0) ps.side.eventsPerChapter = plotEventsPerChapter.value;
    }
    return ps;
  });

  // ═══════════════════════════════════════════════════════
  // 剧情设置默认值 — 从设置页（settings-store）读入新档默认值
  // ═══════════════════════════════════════════════════════

  function initPlotDefaultsFromSettings() {
    try {
      const s = useSettingsStore().settings;
      const mode = s.plotMode;
      if (mode === 'off' || mode === 'side' || mode === 'main') plotMode.value = mode;
      const dur = Number(s.plotDurationYears);
      if (Number.isFinite(dur) && dur > 0) plotDurationYears.value = dur;
      const tier = s.plotDifficultyTier;
      plotDifficultyTier.value =
        tier === 'adaptive' || tier === undefined || tier === null || tier === ''
          ? 'adaptive'
          : Number(tier);
      plotAllowNonWorldbookNpc.value = s.plotAllowNonWorldbookNpc !== false;
      if (Array.isArray(s.plotGenrePreference) && s.plotGenrePreference.length > 0) {
        plotGenrePreference.value = [...s.plotGenrePreference] as typeof plotGenrePreference.value;
      }
      plotCustomPreference.value =
        typeof s.plotCustomPreference === 'string' ? s.plotCustomPreference : '';
      plotFocusRegion.value = typeof s.plotFocusRegion === 'string' ? s.plotFocusRegion : '';
      plotTabooContent.value = typeof s.plotTabooContent === 'string' ? s.plotTabooContent : '';
      const cc = Number(s.plotChapterCount);
      plotChapterCount.value = Number.isFinite(cc) && cc > 0 ? cc : 0;
      const ec = Number(s.plotEventsPerChapter);
      plotEventsPerChapter.value = Number.isFinite(ec) && ec > 0 ? ec : 0;
    } catch {
      /* settings 不可用时保持内置默认 */
    }
  }

  initPlotDefaultsFromSettings();

  // ═══════════════════════════════════════════════════════
  // 剧情大纲生成 — 捏人页走模板系统 (buildAgentMessagesAsync)
  // ═══════════════════════════════════════════════════════

  /**
   * 端点解析（对齐 game-pipeline.buildEndpoints + resolveAgentEndpoint）。
   * 🔴 F10：`plot_outline` 的 `model` 键存 **API 池 id**（历史命名不改），显式绑定失效时
   *    绝不回落 `pool[0]`（那会把大纲偷偷送去另一家 provider）——返回带原因的失败，
   *    调用方（runOutlineGeneration）把原因翻译成用户可见文案。
   */
  function resolvePlotOutlineEndpoint():
    | { ok: true; endpoint: ApiEndpoint }
    | { ok: false; reason: 'missing-pool' | 'stale-binding'; requestedPoolId?: string } {
    try {
      const store = useSettingsStore();
      const s = store.settings;
      const pool = buildApiEndpoints(s.apiPool ?? []);
      const poolId = turnCardEnabled
        ? useUIStore().creationEndpointId
        : getAgentSettings(s, 'plot_outline', store.projectAgentDefaults?.agents ?? {}).model;
      const resolution = resolveAgentEndpoint({ boundPoolId: poolId, apiPool: pool });
      if (resolution.status === 'resolved') return { ok: true, endpoint: resolution.endpoint };
      if (resolution.status === 'stale-binding') {
        return { ok: false, reason: 'stale-binding', requestedPoolId: resolution.requestedId };
      }
      return { ok: false, reason: 'missing-pool' };
    } catch {
      return { ok: false, reason: 'missing-pool' };
    }
  }

  /** 角色信息 → 最小 CharacterState（供模板系统 {{CHARACTER_STATE}} 占位符） */
  function buildOutlineCharacterState(): CharacterState {
    return buildCharacterState('create-outline');
  }

  /** 剧情配置文本（含雷点，通过 localParams['PLOT_EVENTS'] 覆盖模板占位符） */
  function buildOutlinePlotSettingsText(): string {
    const ps = plotSettings.value;
    const parts: string[] = [];
    parts.push(''); // 前导空行使合并后分隔清晰
    parts.push('# 剧情配置');
    parts.push(`模式: ${ps.mode}`);
    if (ps.main) {
      parts.push(`持续年份: ${ps.main.durationYears}`);
      parts.push(`难度层级: ${ps.main.difficultyTier ?? '自适应'}`);
      parts.push(`允许世界书外NPC: ${ps.main.allowNonWorldbookNpc ? '是' : '否'}`);
      parts.push(`剧情偏向: ${ps.main.genrePreference.join('、')}`);
      // 🆕 2026-09-26：「主要事件」暂并入自定义偏好（不新增字段）——用户在此写主要事件/主要阴谋，
      //    留空则由大纲 AI 自行构思主轴。
      if (ps.main.customPreference) parts.push(`自定义偏好/主要事件: ${ps.main.customPreference}`);
      if (ps.main.chapterCount) parts.push(`章节数量: ${ps.main.chapterCount} 章`);
      if (ps.main.eventsPerChapter) parts.push(`每章事件: ${ps.main.eventsPerChapter} 个`);
    }
    if (ps.side) {
      if (ps.side.focusRegion) parts.push(`专注区域: ${ps.side.focusRegion}`);
      if (ps.side.chapterCount) parts.push(`章节数量: ${ps.side.chapterCount} 章`);
      if (ps.side.eventsPerChapter) parts.push(`每章事件: ${ps.side.eventsPerChapter} 个`);
    }
    if (ps.tabooContent) {
      parts.push('');
      parts.push('雷点（绝对禁止出现的内容，优先级高于一切偏好）:');
      parts.push(ps.tabooContent);
    }
    return parts.join('\n');
  }

  /**
   * 大纲生成的「开局状态」补充文本。
   *
   * `buildCharacterState().background` 只含「基础信息」步骤的人设，
   * 而「背景故事」步骤选中的开场背景（`selectedBackground`/`customBackgroundText`）与初始
   * 装备/技能/物品只进开场 prompt，大纲生成看不到，导致大纲与开场脱节。
   *
   * 这里把它们拼成一段自然语言，追加进**大纲上下文专用**的角色 background —— 只动局部
   * 副本，不影响 `startJourney` 落库的真实角色档案。
   */
  function buildOutlineOpeningContext(): string {
    const parts: string[] = [];
    const bg = selectedBackground.value?.fullText?.trim() || customBackgroundText.value.trim();
    if (bg) parts.push(`【开场背景】\n${substituteUser(bg)}`);
    if (selectedEquipments.value.length > 0) {
      parts.push(
        `【初始装备】${selectedEquipments.value.map((e) => `${e.name}（${e.type}）`).join('、')}`,
      );
    }
    if (selectedSkills.value.length > 0) {
      parts.push(
        `【初始技能】${selectedSkills.value.map((s) => `${s.name}（${s.type}）`).join('、')}`,
      );
    }
    if (selectedItems.value.length > 0) {
      parts.push(
        `【初始物品】${selectedItems.value.map((i) => `${i.name}×${i.quantity || 1}`).join('、')}`,
      );
    }
    return parts.join('\n\n');
  }

  /** 加载 agent-config.json 中的 Agent 配置 */
  async function loadOutlineAgentConfigs(): Promise<AgentConfig[]> {
    // 内容-引擎分离（波 1 T2 / D16）：经 ContentProvider 收口。
    // provider 内部 await contentReadyPromise + 上报 contentStatus；失败返回空骨架不抛。
    try {
      const { useContentStore } = await import('./content-store');
      const json = (await useContentStore().loadProjectDefaults()) as {
        agents?: Record<string, any>;
      };
      if (!json.agents) return [];
      const result: AgentConfig[] = [];
      for (const [id, cfg] of Object.entries(json.agents) as [string, any][]) {
        result.push({ ...cfg, agentId: id } as AgentConfig);
      }
      return result;
    } catch {
      return [];
    }
  }

  /**
   * 加载剧情大纲 Agent 可用的世界书（统一数据源：store 优先 + 文件兜底；捏人勾选过滤）。
   * 读取范围由条目路由元数据决定（`getEntriesForAgent`），旧包按它自己的默认配置补映射。
   */
  async function loadPlotOutlineWorldBooks(): Promise<WorldBook[]> {
    try {
      const all = await loadCreationBooks();
      // 对齐游戏页面：只注入用户在捏人页勾选的角色 + 命定核心
      const enabledEntries = buildEnabledWorldBookEntries();
      return filterBooksByEnabledEntries(filterNsfwBooks(all, nsfwEnabled()), enabledEntries);
    } catch {
      return [];
    }
  }

  /**
   * AI 未输出 timerange 时的兜底区间（基准 = 纪元年 488；正常路径由 createOutlineFromAgent
   * 用 AI 的 parsed.timeRange）。
   *
   * 🔴 纪元名取自内容侧（D9），**不许写死**。内容缺席时 `era` 是空串，
   * 于是这里退化成「0488年01月01日」—— 一眼看得出「纪元名没接上」，
   * 而一个看着合理的硬编码缺省会把接线漏洞伪装成正常。
   */
  function buildOutlineTimeRange(): { start: string; end: string } {
    const years = plotMode.value === 'main' ? plotDurationYears.value : 1;
    const startYear = String(GAME_EPOCH_YEAR).padStart(4, '0');
    const endYear = String(GAME_EPOCH_YEAR + Math.max(1, years)).padStart(4, '0');
    return { start: `${era.value}${startYear}年01月01日`, end: `${era.value}${endYear}年12月30日` };
  }

  /** 历史入栈（最多 5 版，超出丢最旧） */
  function pushOutlineHistory() {
    if (!plotOutline.value) return;
    outlineHistory.value = [...outlineHistory.value, plotOutline.value].slice(-5);
    chaptersHistory.value = [...chaptersHistory.value, plotOutlineChapters.value].slice(-5);
  }

  /** 从原始输出提取结构化自检（score/weaknesses/suggestions）。
   *  主路径：XML `<self_critique score="N">...<weakness>..</weakness><suggestion>..</suggestion></self_critique>`（v2 prompt 实际输出）
   *  兜底：legacy JSON `{ selfCritique: { score, weaknesses, suggestions } }`（旧格式/测试 fixture） */
  function extractSelfCritique(
    raw: string,
  ): { score: number; weaknesses: string[]; suggestions: string[] } | null {
    // 1. XML 主路径：定位 self_critique 块（自闭合 <self_critique score="N" /> 也走属性匹配）
    const blockMatch = raw.match(/<self_critique\b[^>]*>[\s\S]*?<\/self_critique\s*>/i);
    const block = blockMatch ? blockMatch[0] : '';
    const scoreMatch = (block || raw).match(/<self_critique\b[^>]*\bscore\s*=\s*"?(\d+)/i);
    if (scoreMatch) {
      const score = parseInt(scoreMatch[1], 10);
      const extractTags = (src: string, tag: string): string[] => {
        const re = new RegExp(`<\\s*${tag}\\s*>([\\s\\S]*?)<\\/\\s*${tag}\\s*>`, 'gi');
        const out: string[] = [];
        let m: RegExpExecArray | null;
        while ((m = re.exec(src))) out.push(m[1].trim());
        return out;
      };
      const scope = block || raw;
      return {
        score,
        weaknesses: extractTags(scope, 'weakness'),
        suggestions: extractTags(scope, 'suggestion'),
      };
    }
    // 2. legacy JSON 兜底（Q-05：剥壳走 model-json，多认围栏与 <json> 标签）
    const payload = extractJsonPayload(raw);
    if (!payload) return null;
    try {
      const parsed = JSON.parse(payload);
      const sc = parsed?.selfCritique;
      if (!sc || typeof sc.score !== 'number') return null;
      return {
        score: sc.score,
        weaknesses: Array.isArray(sc.weaknesses) ? sc.weaknesses : [],
        suggestions: Array.isArray(sc.suggestions) ? sc.suggestions : [],
      };
    } catch {
      return null;
    }
  }

  /**
   * 流式调用 chatStream，一边实时更新 plotStreamStats（字数/速率/剩余估算），
   * 一边把流聚合回 Promise 结果。用户取消（abort）与真实错误用 `cancelled` 区分。
   */
  function streamOutlineChat(
    client: AgentClient,
    request: {
      model: string;
      temperature: number;
      maxTokens: number;
      topP: number;
      messages: Array<{ role: string; content: string }>;
    },
    round: number,
    signal: AbortSignal,
  ): Promise<{
    rawResponse: string;
    reasoning?: string;
    finishReason?: string;
    completionTokens?: number;
    error?: string;
    cancelled?: boolean;
  }> {
    return new Promise((resolve, reject) => {
      signal.addEventListener('abort', () => resolve({ rawResponse: '', cancelled: true }), {
        once: true,
      });
      const startedAt = Date.now();
      let fullText = '';
      let reasoningChars = 0;
      plotStreamStats.value = {
        phase: 'connecting',
        round,
        chars: 0,
        reasoningChars: 0,
        charsPerSec: 0,
        estimatedTotal: estimateOutlineChars(),
        estimatedRemainingSec: null,
        elapsedSec: 0,
      };
      // 速率滑动窗口（近 10s 平均；开头数据少不估算）。分子记**正文 + 思维链**总字数：
      // 推理模型先流一大段思维链，只按正文算会让速率与剩余长时间停在 0 / 无。
      const window_: Array<{ ts: number; chars: number }> = [];

      const finishStats = () => {
        if (signal.aborted || !plotStreamStats.value) return;
        plotStreamStats.value.chars = fullText.length;
        plotStreamStats.value.reasoningChars = reasoningChars;
        plotStreamStats.value.elapsedSec = Math.round((Date.now() - startedAt) / 1000);
      };

      // 正文与思维链的每个增量都走这里 —— 任意流数据到达都算「已连上」。
      // 只认正文（旧实现）会让推理模型在整段思考期卡在 connecting（正文 0 字 → 永不翻态）。
      const updateStats = (phase: 'thinking' | 'streaming') => {
        const st = plotStreamStats.value;
        if (signal.aborted || !st) return;
        const now = Date.now();
        const totalChars = fullText.length + reasoningChars;
        window_.push({ ts: now, chars: totalChars });
        const cutoff = now - 10000;
        while (window_.length > 0 && window_[0].ts < cutoff) window_.shift();
        const first = window_[0];
        const last = window_[window_.length - 1];
        const span = last.ts - first.ts;
        const delta = last.chars - first.chars;
        const cps = span > 0 ? (delta * 1000) / span : 0;
        st.phase = phase;
        st.chars = fullText.length;
        st.reasoningChars = reasoningChars;
        st.charsPerSec = Math.round(cps);
        st.elapsedSec = Math.round((now - startedAt) / 1000);
        // 数据足够（≥200 字）才给剩余估算；宁偏大不偏小（×1.15 缓冲）
        if (totalChars >= 200 && cps > 0) {
          const remaining = Math.max(0, st.estimatedTotal - totalChars);
          st.estimatedRemainingSec = Math.round((remaining / cps) * 1.15);
        } else {
          st.estimatedRemainingSec = null;
        }
      };

      void client
        .chatStream(
          request,
          {
            onChunk(text, _isComplete) {
              if (signal.aborted) return;
              fullText += text;
              updateStats('streaming');
            },
            onReasoning(text) {
              reasoningChars += text.length;
              // 正文尚未开始 = 思考阶段；正文已开始（思考与正文交错）保持 streaming
              updateStats(fullText.length > 0 ? 'streaming' : 'thinking');
            },
            onComplete(result) {
              if (signal.aborted) return;
              fullText = result.fullText;
              reasoningChars = result.reasoning?.length ?? reasoningChars;
              finishStats();
              resolve({
                rawResponse: result.fullText,
                reasoning: isProtectedContentInstalled()
                  ? undefined
                  : result.reasoning || undefined,
                completionTokens: result.completionTokens,
              });
            },
            onError(err) {
              finishStats();
              const cancelled = err === 'Request aborted';
              resolve({
                rawResponse: fullText,
                error: cancelled ? undefined : err,
                cancelled,
              });
            },
          },
          signal,
        )
        .catch(reject);
    });
  }

  /** 核心生成循环: 通过模板系统 buildAgentMessagesAsync 构建上下文，selfCritique.score < 6 时重试（最多 2 次调用） */
  async function runOutlineGeneration(initialUserMessage: string): Promise<boolean> {
    // 锁覆盖授权检查、模板准备和网络请求。取消后可立即开始下一次生成。
    const controller = new AbortController();
    plotAbortController = controller;
    const { signal } = controller;
    isPlotGenerating.value = true;
    plotGenerationError.value = null;
    let protectedSource = isProtectedContentInstalled();
    if (protectedSource) lastPlotGenerationMeta.value = null;
    try {
      const { useContentStore } = await import('./content-store');
      const content = useContentStore();
      const active = await content.ensurePackLeaseActive();
      if (signal.aborted) return false;
      protectedSource = isProtectedContentInstalled();
      if (!active) {
        plotGenerationError.value = content.leaseMessage;
        return false;
      }
      const packRevision = getPackRuntimeRevision();
      await Promise.all([useSettingsStore().initApiSecrets(), useApiSourceStore().initialize()]);
      if (signal.aborted) return false;
      // 🔴 F10：端点解析失败时区分「还没配」与「绑定了但已失效」——
      //    前者让人去配置，后者是设置页里那个池被删了，指引到生成配置重选。
      const resolved = resolvePlotOutlineEndpoint();
      if (
        turnCardEnabled &&
        (!resolved.ok ||
          !resolved.endpoint.defaultModel.trim() ||
          !resolved.endpoint.id ||
          !resolved.endpoint.baseUrl.trim())
      ) {
        plotGenerationError.value =
          '当前连接不可用，请在 API 设置中配置模型，并在建档前选择有效连接';
        return false;
      }
      if (!resolved.ok) {
        plotGenerationError.value =
          resolved.reason === 'stale-binding'
            ? `「大纲生成」绑定的 API 池已失效（原 id: ${resolved.requestedPoolId ?? ''}），请在设置 → 生成配置重新选择`
            : '未配置 API 端点或模型，请在设置 → 生成配置中为「大纲生成」选择 API';
        return false;
      }
      const endpoint = resolved.endpoint;
      if (!endpoint.defaultModel) {
        plotGenerationError.value =
          '未配置 API 端点或模型，请在设置 → 生成配置中为「大纲生成」选择 API';
        return false;
      }

      const settingsStore = useSettingsStore();
      const settings = settingsStore.settings;

      // 加载模板系统依赖: Agent 配置 + 世界书
      // 🔴 必须用 **Async** 版（2026-08-01 修 F3）：plot_outline 可见的世界书里有 22 条含 EJS 的条目，
      //    同步的 `buildAgentMessages` 会在宿主 realm 直接 `new Function` 求值它们 ——
      //    绕开 `getEjsBackend()` 的隔离后端（无中断、无预算、构造器可逃逸），
      //    而应用此时对外报告的是「已隔离」。异步版先预渲染再灌 memo，EJS 只在后端里跑。
      const { buildAgentMessagesAsync } = await import('@engine/prompts/agent-templates');
      const agentConfigs = await loadOutlineAgentConfigs();
      const worldBooks = await loadPlotOutlineWorldBooks();
      if (signal.aborted || packRevision !== getPackRuntimeRevision()) return false;

      // 构建 AgentContext
      // 🆕 大纲必须看到主角开局状态：把开场背景 + 初始装备/技能/物品补进角色 background
      //     （只动大纲副本，见 buildOutlineOpeningContext 注释）。
      const outlineCharacter = buildOutlineCharacterState();
      const openingContext = buildOutlineOpeningContext();
      if (openingContext) {
        outlineCharacter.background = [outlineCharacter.background, openingContext]
          .filter(Boolean)
          .join('\n\n');
      }
      const ctx: AgentContext = {
        userInput: initialUserMessage,
        history: [],
        characters: [outlineCharacter],
        memories: [],
        plotEvents: [],
        plotSettings: plotSettings.value,
        variables: {},
        agentOutputs: new Map(),
        worldBooks: [],
      };

      // localParams: 用剧情配置文本覆盖模板中的 {{PLOT_EVENTS}}
      const localParams: Record<string, string> = {
        PLOT_EVENTS: buildOutlinePlotSettingsText(),
      };

      const baseMessages = await buildAgentMessagesAsync(
        'plot_outline',
        ctx,
        agentConfigs,
        worldBooks,
        undefined,
        localParams,
      );
      const messages: Array<{ role: string; content: string }> = baseMessages
        ? [...baseMessages]
        : [{ role: 'system', content: '' }];

      const client = new AgentClient({
        endpoint: turnCardEnabled
          ? { ...endpoint, defaultParameters: undefined, bodyOverrides: {}, bodyOmitPaths: [] }
          : endpoint,
        protectedContent: isProtectedContentInstalled(),
        agentId: 'plot_outline',
        saveId: 'create',
        ...(turnCardEnabled ? { maxRetries: 0 } : {}),
        // 真机修(2026-07-21): plot_outline 一次性重操作 — 大 systemPrompt(世界书注入 ~40 万字符)
        // + 复杂产出(先 if_absent 再切 event + 多事件 desc/trigger/complete/fail) + 自检重试，
        // AI 生成稳定 >120s。提至 300s。配合 agent-client 的 AbortError 友好化。
        // 🔴 2026-08-08 再次拉满: 章节×事件规模 5×5 时输出 ~10k+ 字、慢模型 4-8 分钟，
        //    300s 会掐在生成中途。maxTokens 已拉满(384000)，这里把墙钟也放开到 30 分钟 —
        //    让「能生成完」而不是「在超时边缘赌命」。
        timeout: 1800000,
      });
      // Q-18: 默认值不再在这里重述一遍（此前 0.7 / 16384 / 1.0 三处字面量与
      // 设置页、game-pipeline 的拷贝靠人眼保持一致）
      // D44 修正 1 + 源级默认：合默认层 + API 池 defaultParameters ——
      // 优先级 Agent 覆写 ?? 池默认 ?? 默认层（pack > 占位）?? 硬兜底。
      const plotLlmParams = resolveAgentLlmParams(
        turnCardEnabled ? {} : settings,
        'plot_outline',
        settingsStore.projectAgentDefaults?.agents ?? {},
        turnCardEnabled ? undefined : endpoint.defaultParameters,
      );
      const llmParams = {
        model: endpoint.defaultModel,
        temperature: plotLlmParams.temperature,
        maxTokens: plotLlmParams.maxTokens,
        topP: plotLlmParams.topP,
      };

      let best: { parsed: ParsedOutlineOutput; raw: string } | null = null;
      let userMessage = initialUserMessage;

      for (let attempt = 0; attempt < 2; attempt++) {
        // 替换最后一条 user 消息为当前 userMessage（首次用 initialUserMessage，重试带弱点）
        // 如果 baseMessages 最后一条是 user，替换它；否则追加
        const lastMsg = messages[messages.length - 1];
        if (lastMsg && lastMsg.role === 'user') {
          messages[messages.length - 1] = { role: 'user', content: userMessage };
        } else {
          messages.push({ role: 'user', content: userMessage });
        }

        if (
          signal.aborted ||
          !(await content.ensurePackLeaseActive()) ||
          signal.aborted ||
          packRevision !== getPackRuntimeRevision()
        )
          return false;
        const result = await streamOutlineChat(
          client,
          { ...llmParams, messages },
          attempt + 1,
          signal,
        );
        if (signal.aborted || packRevision !== getPackRuntimeRevision()) return false;
        if (result.cancelled) {
          plotGenerationError.value = '大纲生成已取消';
          plotStreamStats.value = null;
          return false;
        }
        if (result.error || !result.rawResponse) {
          if (best) break;
          plotGenerationError.value = protectedSource
            ? '大纲生成失败，请检查连接后重试'
            : `大纲生成失败: ${result.error ?? 'AI 返回为空'}`;
          plotStreamStats.value = null;
          return false;
        }
        // 受保护的模板、世界书与原始输出不进入调试缓存、导出文件或控制台。
        if (!protectedSource) {
          lastPlotGenerationMeta.value = {
            messages: messages.map((m) => ({ ...m })),
            rawResponse: result.rawResponse,
            reasoning: result.reasoning,
            finishReason: result.finishReason,
            model: llmParams.model,
            timestamp: Date.now(),
          };
        }
        const parsed = tryParseOutline(result.rawResponse);
        if (!parsed) {
          if (best) break;
          // 🔴 2026-08-08 诊断: 解析失败必须留痕 —— 此前只有一句「解析失败」、
          // 零日志、raw 不留档，5×5 失败原因完全不可查。
          const raw = result.rawResponse ?? '';
          const hasClosing = /<\/\s*outline\s*>/i.test(raw);
          // 截断判据：API 明说截断，或「有 <outline 开头但没闭合」——后者是截断的
          // 特征形；纯垃圾输出（连 <outline 都没有）不算截断，是格式损坏。
          const hasOutlineOpen = /<\s*outline\b/i.test(raw);
          const truncated = result.finishReason === 'length' || (hasOutlineOpen && !hasClosing);
          if (!protectedSource)
            console.error('[PlotOutline] 大纲输出解析失败', {
              finishReason: result.finishReason ?? '未知',
              rawLength: raw.length,
              hasClosingOutlineTag: hasClosing,
              completionTokens: result.completionTokens ?? 0,
              head: raw.slice(0, 200),
              tail: raw.slice(-400),
            });
          plotGenerationError.value = truncated
            ? '大纲输出被截断（输出未完整闭合），请减少章节/事件数量后重试，或检查 API 输出上限'
            : protectedSource
              ? '大纲输出解析失败，请重试'
              : '大纲输出解析失败，请重试（失败详情已写入控制台，可导出 AI 调试数据）';
          plotStreamStats.value = null;
          return false;
        }
        best = { parsed, raw: result.rawResponse };
        // 楼层模式下由玩家决定是否重新生成，一次点击只发送一次。
        if (turnCardEnabled) break;
        const critique = extractSelfCritique(result.rawResponse);
        if (!critique || critique.score >= 6) break;
        userMessage = [
          initialUserMessage,
          '',
          `# 上一版大纲（自检评分 ${critique.score}/10，未达标，需重写）`,
          result.rawResponse,
          '# 待改进点',
          ...(critique.weaknesses.length ? critique.weaknesses : ['（未给出）']),
          '# 改进建议',
          ...(critique.suggestions.length ? critique.suggestions : ['（未给出）']),
          '请针对以上不足重写大纲，输出完整大纲 XML（<outline>...</outline>）。',
        ].join('\n');
      }

      if (!best) {
        plotGenerationError.value = '大纲生成失败';
        return false;
      }
      plotStreamStats.value = null;

      const outline = createOutlineFromAgent(
        '',
        plotMode.value,
        best.raw,
        buildOutlineTimeRange(),
        (plotOutline.value?.version ?? 0) + 1,
      );
      if (!outline) {
        plotGenerationError.value = '大纲输出解析失败，请重试';
        return false;
      }
      pushOutlineHistory();
      plotOutline.value = outline;
      plotOutlineChapters.value = best.parsed.chapters;
      autoSaveDraft();
      return true;
    } catch (err) {
      if (signal.aborted) return false;
      plotGenerationError.value =
        protectedSource || isProtectedContentInstalled()
          ? '大纲生成失败，请检查连接后重试'
          : `大纲生成失败: ${err instanceof Error ? err.message : String(err)}`;
      return false;
    } finally {
      if (plotAbortController === controller) {
        plotAbortController = null;
        isPlotGenerating.value = false;
      }
    }
  }

  /** 导出本轮 AI 调试数据（系统提示词 + 思维链 + 正文输出；公网严格模式 + 受保护包态下自动脱敏受保护提示词与世界书注入） */
  function exportAIDebugDump(): boolean {
    if (isProtectedContentInstalled() || !lastPlotGenerationMeta.value) return false;
    const m = lastPlotGenerationMeta.value;
    const redact = shouldRedactProtectedDebugExports();
    const redactedNotice =
      '[REDACTED: 受保护内容包提示词与世界书注入在公网严格模式下不随调试文件导出]';
    const data = {
      exportedAt: new Date().toISOString(),
      model: m.model,
      timestamp: m.timestamp,
      systemPrompt: redact
        ? redactedNotice
        : (m.messages.find((msg) => msg.role === 'system')?.content ?? ''),
      userMessage: redact
        ? redactedNotice
        : (m.messages.find((msg) => msg.role === 'user')?.content ?? ''),
      allMessages: redact
        ? m.messages.map((msg) => ({ ...msg, content: redactedNotice }))
        : m.messages,
      reasoning: m.reasoning,
      finishReason: m.finishReason,
      rawResponse: m.rawResponse,
      parsedOutline: plotOutline.value
        ? {
            title: plotOutline.value.title,
            summary: plotOutline.value.summary,
            content: plotOutline.value.content,
            timeRange: plotOutline.value.timeRange,
          }
        : null,
      plotSettings: plotSettings.value,
    };
    try {
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `AI调试数据-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      return true;
    } catch {
      return false;
    }
  }

  /** 生成剧情大纲（重新生成时旧版入栈 history 可回退） */
  async function generatePlotOutline(): Promise<boolean> {
    if (isPlotGenerating.value) return false;
    // 剧情关闭时大纲不会落库成事件树，发请求只会白花费用 —— 直接不做。
    if (plotMode.value === 'off') return false;
    // 简单的初始 user 消息 — 模板系统的 systemPrompt 已包含完整指令
    const message = '# 剧情大纲生成请求\n\n请根据角色背景和剧情配置，生成完整剧情大纲。';
    return runOutlineGeneration(message);
  }

  /** 大纲重 roll（修改模式）: 带上一版完整 JSON + 用户修改要求让 AI 重写 */
  async function reviseOutline(userRequest: string): Promise<boolean> {
    if (isPlotGenerating.value) return false;
    if (!plotOutline.value) {
      plotGenerationError.value = '尚无大纲可修改，请先生成大纲';
      return false;
    }
    const previousJson = JSON.stringify(
      {
        title: plotOutline.value.title,
        summary: plotOutline.value.summary,
        content: plotOutline.value.content,
        chapters: plotOutlineChapters.value,
      },
      null,
      2,
    );
    const message = [
      '# 修改模式',
      '',
      '## 上一版大纲（完整 JSON）',
      previousJson,
      '',
      '## 用户的修改要求',
      userRequest.trim(),
      '',
      '请根据以上要求重写大纲。修改要求与雷点冲突时雷点优先。输出完整大纲 XML（<outline>...</outline>）。',
    ].join('\n');
    return runOutlineGeneration(message);
  }

  /** 回退到上一版大纲 */
  function rollbackOutline(): boolean {
    if (outlineHistory.value.length === 0) return false;
    abortPlotGeneration();
    const prev = outlineHistory.value[outlineHistory.value.length - 1];
    outlineHistory.value = outlineHistory.value.slice(0, -1);
    const prevChapters = chaptersHistory.value[chaptersHistory.value.length - 1] ?? [];
    chaptersHistory.value = chaptersHistory.value.slice(0, -1);
    plotOutline.value = prev;
    plotOutlineChapters.value = prevChapters;
    autoSaveDraft();
    return true;
  }

  // ═══════════════════════════════════════════════════════
  // 模板替换: <user> → 角色名
  // ═══════════════════════════════════════════════════════

  /** 将文本中的 &lt;user&gt; 替换为当前角色名（未填写时用中性占位名） */
  function substituteUser(text: string): string {
    const userName = name.value.trim() || '未命名者';
    return text.replace(/<user>/g, () => userName);
  }

  // ═══════════════════════════════════════════════════════
  // 提交: 变量路径
  // ═══════════════════════════════════════════════════════

  function selectedLoadout(): StartLoadoutInput {
    return {
      equipments: selectedEquipments.value,
      items: selectedItems.value,
      skills: selectedSkills.value,
    };
  }

  function resolvedIdentity() {
    const value = identity.value === '自定义' ? customIdentity.value : identity.value;
    return value || (turnCardEnabled ? '未设置' : '非贵族平民');
  }

  function buildCharacterState(saveId: string): CharacterState {
    const charId = crypto.randomUUID();
    const englishAttrs: Record<string, number> = {};
    for (const attr of ATTRIBUTE_NAMES) {
      englishAttrs[ATTR_CN_TO_EN[attr]] = finalAttributes.value[attr];
    }

    // ═══ 真机修（2026-07-23）→ 📌 2026-11-20 反转：开局装备/道具/技能重新结构化落库 ═══
    // 2026-07-23 那次改成「选中项写进开场正文 → dispatcher 发 item_gen_request → item_gen 生成
    // stats 落库」，理由是当年直接落库的条目没有战斗数值、且会让 dispatcher 误判「已有物品」。
    // 现在战斗走协议沙盒，每件实体只读 description / protocolText / tags（combat/sandbox/state.ts），
    // `buildStartLoadout` 为每一条合成可读的 protocolText，同槽首件直接穿上（equippedSlot），
    // 不再需要经 item_gen 重掷 —— 那条链还会改名、重掷数值。
    // 新档在 metadata 打 `startLoadoutPersisted: true`（persistJourney 同一次写入），
    // 管线据此不再把开场提示词交给 {{SKILL_STATE}} 重解析；旧档（无此标记）仍走原来的开场提示词路径。
    // HP/MP/SP/五维等基础属性仍在此 Code 计算。
    const loadout = buildStartLoadout(selectedLoadout());

    return {
      id: charId,
      saveId,
      type: 'player',
      name: name.value.trim(),
      race: race.value === '自定义' ? customRace.value || '人类' : race.value,
      identity: [resolvedIdentity()],
      occupation: [],
      tier: tier.value,
      tierName: tierName.value,
      level: level.value,
      // 🆕 累计表语义（2026-08-24）：totalExp = 升到当前等级所需累计门槛（Lv1 → 0），
      //    expToNext = 当前级累计门槛。与旧 expCap 语义解耦，新档即符合累加式。
      //    level-1 ∈ [1,24] 恒为 number（Lv25 的 level-1=24 有值），as number 安全。
      totalExp: level.value <= 1 ? 0 : (getRequiredXpForLevel(level.value - 1) as number),
      expToNext: xpToNextNumber(level.value),
      attributes: englishAttrs as CharacterState['attributes'],
      freeAttrPoints: 0,
      hp: hpPreview.value,
      maxHp: hpPreview.value,
      mp: mpPreview.value,
      maxMp: mpPreview.value,
      sp: spPreview.value,
      maxSp: spPreview.value,
      ascension: {
        enabled: false,
        elements: [],
        authority: [],
        law: [],
        deityPosition: '',
        divineKingdom: { name: '', description: '' },
      },
      skills: loadout.skills,
      inventory: loadout.inventory,
      statusEffects: [],
      money: money.value,
      location: startLocationLabel.value,
      present: true,
      adventurerRank: '未评级',
      currentAction: '',
      bloodlineIds: [],
      // 正式字段（规范 §2.1；M6 T2 双写退役完成，customFields 只留真扩展数据）
      gender: gender.value === '自定义' ? customGender.value : gender.value,
      background: persona.value,
      customFields: {
        age: age.value,
        // 只有玩家填了生日才写：缺席时 ensureCharacterAge 兜底 1 月 1 日，且不算「给定的生日」
        ...(birthday.value ? { birthday: { ...birthday.value } } : {}),
        destinyCoreId: destinyCore.value?.id ?? null,
        destinyPoints: destinyPoints.value,
      },
    };
  }

  // ═══════════════════════════════════════════════════════
  // 提交: 开场提示词 — 首条用户消息（📌 2026-11-20 精简）
  // ═══════════════════════════════════════════════════════
  // 角色、属性、金钱、装备、背包、技能都已结构化落库，经各模式的状态区块注入；
  function openingScenario() {
    const background = selectedBackground.value;
    if (background) return { title: background.name, text: background.fullText };
    const text = customBackgroundText.value;
    if (!text.trim()) return null;
    return turnCardEnabled
      ? { title: '【自定义开局】', text }
      : { title: '自定义开局', text: text.trim() };
  }

  function openingInput() {
    const coreName = selectedSystemCoreEntry.value?.name || selectedWorkshopCore.value?.name || '';
    return {
      name: name.value,
      identity: resolvedIdentity(),
      gender: gender.value === '自定义' ? customGender.value : gender.value,
      age: age.value,
      birthday: birthday.value,
      startLocation: startLocationLabel.value,
      ...(coreName ? { coreName } : {}),
      scenario: openingScenario(),
    };
  }

  /** 原卡 custom_start 1.9.26。向导已将初始物品等直接写进第 0 楼，无需模型重新生成。 */
  function buildTurnOpeningPrompt(): string {
    const input = openingInput();
    const { scenario } = input;
    return [
      '【剧情生成上下文】',
      '角色、属性、金钱、装备、背包、资产、技能、伙伴等结构化数据已写入 <status_current_variables>。',
      '以下只提供需要创作的开局。',
      '',
      `姓名: ${input.name.trim() || '未命名'}`,
      `身份: ${input.identity}`,
      `性别: ${input.gender || '未设置'}`,
      `年龄: ${input.age}岁`,
      `起始地点: ${input.startLocation || '未设置'}`,
      '',
      '【第一轮变量更新要求】',
      '第一轮 AI 回复必须同步更新 <status_current_variables> 中的以下字段：',
      '- 世界.时间',
      '- 世界.地点',
      '- 主角.装备.*.位置',
      '- 资源（HP/MP/SP）额外上限: 上限.额外 记录装备/状态/临时增益',
      ...(scenario
        ? ['', '【初始开局剧情】', scenario.title, `描述: ${substituteUser(scenario.text)}`]
        : []),
      '',
      '---',
      '根据<status_current_variables>和以上内容，生成一个符合描述和情景的初始剧情！',
      '（注意：生成初始剧情时，先检查上述内容是否完整，如不完整，必须参考相关设定进行完善。）',
    ].join('\n');
  }

  /** 未选择时按普通直出预览，建档仍须显式选择。 */
  function buildOpeningPrompt(): string {
    const raw = turnCardEnabled
      ? buildTurnOpeningPrompt()
      : buildEngineOpeningPrompt({
          ...openingInput(),
          generationMode: isDirectMode(generationMode.value) ? generationMode.value : 'direct',
        });
    const allowNsfw = useSettingsStore().settings.nsfwContent === true;
    return applyNsfwMode(raw, allowNsfw);
  }

  /**
   * 玩家改写的开场提示词。null = 跟随默认（建档输入变了，默认提示词跟着变）。
   * `openingPromptDraftBase` 是改写那一刻默认提示词的快照：之后建档输入又变了，
   * 默认提示词与它不再相同，就提示玩家改写稿可能已过期（不自动覆盖玩家的改写）。
   */
  const openingPromptDraft = ref<string | null>(null);
  const openingPromptDraftBase = ref<string | null>(null);
  const defaultOpeningPrompt = computed(() => buildOpeningPrompt());
  /** 建档时真正写进 metadata.openingPrompt 的文本 */
  const openingPromptText = computed(() => openingPromptDraft.value ?? defaultOpeningPrompt.value);
  /** 玩家改过且与当前默认不同 */
  const openingPromptEdited = computed(
    () =>
      openingPromptDraft.value !== null && openingPromptDraft.value !== defaultOpeningPrompt.value,
  );
  /** 改过之后建档输入又变了（当前默认 ≠ 改写时的默认快照） */
  const openingPromptStale = computed(
    () => openingPromptEdited.value && defaultOpeningPrompt.value !== openingPromptDraftBase.value,
  );

  /** 保存玩家改写的开场提示词，并记下此刻的默认提示词作为过期判断基准；与默认相同时回到跟随默认 */
  function setOpeningPromptText(text: string) {
    // 与当前默认一字不差 = 没改：回到跟随默认，之后建档输入变化时文本继续跟着走
    if (text === defaultOpeningPrompt.value) {
      restoreDefaultOpeningPrompt();
      return;
    }
    openingPromptDraft.value = text;
    openingPromptDraftBase.value = defaultOpeningPrompt.value;
  }

  /** 放弃改写，回到跟随默认 */
  function restoreDefaultOpeningPrompt() {
    openingPromptDraft.value = null;
    openingPromptDraftBase.value = null;
  }

  // ═══════════════════════════════════════════════════════
  // 提交: 写入 DB + 跳转
  // ═══════════════════════════════════════════════════════

  const isCreating = ref(false);
  let creationPromise: Promise<string> | null = null;

  async function persistTurnJourney(create?: CreateTurnSave): Promise<string> {
    if (!create) throw new Error('原卡建档入口不可用，请重新进入角色创建页');
    const saveId = `card-${Date.now()}-${crypto.randomUUID()}`;
    await create(saveId, buildTurnCreation(saveId));
    return saveId;
  }

  function startJourney(create?: CreateTurnSave): Promise<string> {
    if (creationPromise) return creationPromise;
    isCreating.value = true;
    const pending = turnCardEnabled ? persistTurnJourney(create) : persistJourney();
    creationPromise = pending
      .then((saveId) => {
        clearDraft();
        return saveId;
      })
      .finally(() => {
        creationPromise = null;
        isCreating.value = false;
      });
    return creationPromise;
  }

  function validateCreation() {
    // 最终持久化边界必须聚合重验全部必填项：步骤条可自由跳转、角色预设可以在任一步加载，
    // 不能只依赖「曾经通过过」前面的步骤。失败时跳回第一个缺项的步骤并说明缺什么。
    // 生成模式也在缺项清单里，所以先跑聚合校验，玩家看到的是完整清单而不是单条模式报错。
    // C-06：转生点数超支也在这份聚合清单里，超支时同样拦下。
    const firstStep = firstIncompleteStep.value;
    if (firstStep !== null) {
      const missing = missingItems.value.map((item) => item.label);
      currentStep.value = firstStep;
      throw new Error(`${MISSING_FIELDS_PREFIX}${missing.join('、')}`);
    }
    // 老档的 Agent 模式仍可读取，但新建入口仅接纳两种直出。
    const mode = generationMode.value;
    if (!isDirectMode(mode)) throw new Error(`${MISSING_FIELDS_PREFIX}生成模式`);
    return mode;
  }

  /** 两条建档路径共用最终校验，楼层模式不写旧存档，也不在成功前丢弃草稿。 */
  function buildTurnCreation(saveId: string): TurnCreationData {
    const mode = validateCreation();
    const pack = getActivePackPayload();
    const packed = new Set(pack?.worldBooks?.flatMap((book) => book.entries.map((e) => e.uid)));
    function reference(entry: WorldBookEntry, enabled = true): TurnCreationEntry {
      return {
        uid: entry.uid,
        name: entry.name,
        keys: entry.key ?? [],
        order: entry.order ?? 0,
        ...(enabled && !packed.has(entry.uid) ? { content: entry.content } : {}),
      };
    }

    const characters: TurnCreationEntry[] = [];
    const disabledCharacters: TurnCreationEntry[] = [];
    for (const d of characterDefinitions.value) {
      const enabled = enabledCharacterDefinitionIds.value.has(d.id);
      const uid = characterLoreEntryUid(d) ?? d.id;
      const linked = creationEntries.get(uid);
      const target = enabled ? characters : disabledCharacters;
      if (linked) {
        target.push({ ...reference(linked, enabled), name: d.name });
      } else {
        const local = enabled && !pack?.characters?.some((item) => item.id === d.id);
        target.push({
          uid,
          name: d.name,
          keys: [d.name],
          order: 0,
          ...(local ? { content: d.lore || JSON.stringify(d.profile) } : {}),
        });
      }
    }
    for (const entry of characterEntries.value) {
      const enabled = enabledCharacterEntryUids.value.has(entry.uid);
      (enabled ? characters : disabledCharacters).push(reference(entry, enabled));
    }

    const extraEntries = workshopExtraOptions.value
      .filter((option) => enabledWorkshopProjectIds.value.has(option.projectId))
      .map(workshopReference);
    const workshopCore = selectedWorkshopCore.value;
    let core: TurnCreationEntry | undefined;
    if (selectedSystemCoreEntry.value) {
      core = reference(selectedSystemCoreEntry.value);
    } else if (workshopCore) {
      core = workshopReference(workshopCore);
    }

    const outline =
      plotMode.value !== 'off' && plotOutline.value
        ? { ...plotOutline.value, saveId, confirmed: true }
        : undefined;
    const result: TurnCreationData = {
      ...(portrait.value.key && { playerPortraitKey: portrait.value.key }),
      character: buildCharacterState(saveId),
      generationMode: mode,
      interactiveProgression: interactiveProgression.value,
      difficulty: difficulty.value!,
      experienceMode: experienceMode.value,
      destinyPoints: destinyPoints.value,
      remainingPoints: remainingPoints.value,
      era: era.value,
      loadout: selectedLoadout(),
      openingPrompt: openingPromptText.value,
      plotSettings: plotSettings.value,
      outline,
      outlineChapters: outline ? plotOutlineChapters.value : [],
      core,
      characters,
      disabledCharacters,
      extraEntries,
      dlcEntryUids: dlcEntryUids.value,
    };
    // 目录、章节和嵌套物品都可能含 Vue Proxy，不能直接交给 structuredClone / IndexedDB。
    return JSON.parse(JSON.stringify(result));
  }

  async function persistJourney(): Promise<string> {
    const mode = validateCreation();

    const saveId = crypto.randomUUID();
    const charState = buildCharacterState(saveId);
    // 玩家改写过就用改写稿（原样落库，不 trim）；空白稿已被上面的缺项闸门拦下
    const openingPrompt = openingPromptText.value;
    console.log('[create-store] startJourney — openingPrompt:', openingPrompt.slice(0, 200));
    console.log('[create-store] startJourney — openingPrompt length:', openingPrompt.length);

    // 存档名：主角名 + 层级 + 日期
    const now = new Date();
    const dateStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    const saveName = `${charState.name} · ${charState.tierName} · ${dateStr}`;

    const save: SaveSlot = {
      id: saveId,
      name: saveName,
      slot: 0, // TODO: 自动分配空闲槽位（多槽位属产品功能非字段规范）
      createdAt: Date.now(),
      updatedAt: Date.now(),
      activeSnapshotId: null,
      metadata: {
        ...(portrait.value.key && { playerPortraitKey: portrait.value.key }),
        generationMode: mode,
        characterName: charState.name,
        userName: '玩家',
        gameStartTime: new Date().toISOString(),
        totalTurns: 0,
        enabledWorldBookEntries: buildEnabledWorldBookEntries(), // 🆕
        characterDefinitions: JSON.parse(
          JSON.stringify(
            characterDefinitions.value.filter((d) => enabledCharacterDefinitionIds.value.has(d.id)),
          ),
        ),
        openingPrompt: openingPrompt, // 🆕
        openingPromptConsumed: false, // 🆕
        // 2026-11-20：开局装备/道具/技能已随 charState 结构化落库（与本 metadata 同一次建档写入）
        startLoadoutPersisted: true,
        plotSettings: JSON.parse(JSON.stringify(plotSettings.value)), // §5.2: 本档剧情配置随档落库（含雷点）
        // Story 上下文新模式：建档即永久打标（计划 §11.3），必须早于任何一次生成或记忆写入。
        // 开关只决定**新建**的档是哪种；之后关开关不会、也不能清掉这个标记。
        ...(useSettingsStore().settings?.storyContextV2Enabled === true
          ? { storyContextV2: createStoryContextV2Marker(Date.now()) }
          : {}),
      } as any,
    };

    // 剧情关闭时（含草稿恢复出的旧大纲）一律不落大纲：玩家在关闭模式下看不到它，
    // 落成一份未确认大纲只会让存档带着一份谁都没确认过的剧情。
    const confirmed =
      (plotMode.value === 'main' || plotMode.value === 'side') && !!plotOutline.value;
    const outline =
      confirmed && plotOutline.value
        ? ({
            ...JSON.parse(JSON.stringify(plotOutline.value)),
            saveId,
            confirmed: true,
          } as PlotOutline)
        : undefined;
    let openingWorldBooks: WorldBook[] = [];
    if (save.metadata.storyContextV2) {
      const wb = useWorldBookStore();
      await wb.init();
      // 开局冻结（fixedLore）存**原文**：露骨内容开关在读取时才过滤（story-context-v2），
      // 否则建档那一刻的开关状态会被永久烧进存档。
      openingWorldBooks = await loadWorldBooksWithFallback(wb.books as WorldBook[]);
    }
    const input = {
      character: charState,
      worldBooks: openingWorldBooks,
      save,
      era: era.value,
      experienceMode: experienceMode.value === 'easy' ? ('easy' as const) : ('normal' as const),
      destinyPoints: destinyPoints.value,
      outline,
      events: confirmed
        ? outlineToEvents(JSON.parse(JSON.stringify(plotOutlineChapters.value)), saveId)
        : [],
    };
    const { createJourney } = await import('@engine/persistence/create-journey');
    return createJourney(input);
  }

  // ═══════════════════════════════════════════════════════
  // localStorage 草稿 — 整份向导草稿自动保存/恢复/清除（C-12）
  // ═══════════════════════════════════════════════════════
  //
  // 🔴 此前只有剧情大纲落 localStorage（`plotOutlineDraft_v1`），角色本身只在内存里：
  //    刷新后姓名/属性/选择全没了，那份大纲却被悄悄挂到之后新建的任何角色上。
  //    现在整份草稿（全部玩家填写项 + 当前步骤 + 大纲）存在同一个带版本的键里，
  //    大纲带着所属草稿的 id 同生同灭；旧键在构造时直接丢弃。

  /** 本草稿的身份。大纲随草稿一起落盘并带同一个 id，恢复时 id 对不上就丢弃大纲 */
  const draftId = ref(newDraftId());

  /**
   * 草稿恢复时被截到开局上限的原等级（未截断为 null）。草稿在 store 构造时就恢复，
   * 调用方拿不到返回值，所以经这个状态交给捏人页提示玩家。
   */
  const draftLevelClampedFrom = ref<number | null>(null);

  /** 草稿里是否有玩家真正填过的内容（预设覆盖确认与草稿落盘共用） */
  const hasDraftContent = computed(
    () =>
      difficulty.value !== null ||
      name.value.trim() !== '' ||
      !!portrait.value.key ||
      persona.value.trim() !== '' ||
      dlcChanged.value ||
      enabledWorkshopProjectIds.value.size > 0 ||
      openingPromptDraft.value !== null ||
      usedBP.value > 0 ||
      selectedSystemCoreEntryUid.value !== null ||
      selectedWorkshopCoreProjectId.value !== null ||
      selectedEquipments.value.length > 0 ||
      selectedItems.value.length > 0 ||
      selectedSkills.value.length > 0 ||
      selectedBackground.value !== null ||
      customBackgroundText.value.trim() !== '' ||
      plotOutline.value !== null,
  );

  function shouldSanitizeProtectedCreatePersistence(): boolean {
    return isProtectedContentInstalled() || isStrictPackVerificationEnabled();
  }

  /** 当前草稿的可序列化快照（savedAt 落盘时再补，便于 watch 判变；受保护态下剥离非自制目录/背景原文与基准快照） */
  const draftSnapshot = computed<WizardDraft>(() => {
    const stripProtected = shouldSanitizeProtectedCreatePersistence();
    const persistedEquipments = stripProtected
      ? selectedEquipments.value.map(sanitizeProtectedCatalogItem)
      : selectedEquipments.value;
    const persistedItems = stripProtected
      ? selectedItems.value.map(sanitizeProtectedCatalogItem)
      : selectedItems.value;
    const persistedSkills = stripProtected
      ? selectedSkills.value.map(sanitizeProtectedCatalogItem)
      : selectedSkills.value;
    const persistedBackground = stripProtected
      ? sanitizeProtectedBackground(selectedBackground.value)
      : selectedBackground.value;
    const persistedOpeningPromptDraft =
      openingPromptDraft.value !== null && openingPromptDraft.value !== defaultOpeningPrompt.value
        ? openingPromptDraft.value
        : null;
    const persistedOpeningPromptDraftBase = stripProtected ? null : openingPromptDraftBase.value;

    return {
      version: WIZARD_DRAFT_VERSION,
      draftId: draftId.value,
      savedAt: 0,
      currentStep: currentStep.value,
      playerPortraitKey: portrait.value.key,
      portraitPromptId: linkedPortraitPrompt.value?.id,
      generationMode: generationMode.value,
      interactiveProgression: interactiveProgression.value,
      creationPreset: creationPreset.value,
      difficultyId: difficulty.value?.id ?? null,
      character: {
        name: name.value,
        gender: gender.value,
        customGender: customGender.value,
        age: age.value,
        birthday: birthday.value ? { ...birthday.value } : null,
        race: race.value,
        customRace: customRace.value,
        identity: identity.value,
        customIdentity: customIdentity.value,
        startLocation: startLocation.value,
        customStartLocation: customStartLocation.value,
        persona: persona.value,
        level: level.value,
        experienceMode: experienceMode.value,
        basePoints: { ...basePoints.value },
        attributePoints: { ...attributePoints.value },
        money: money.value,
        destinyPoints: destinyPoints.value,
      },
      equipments: persistedEquipments,
      items: persistedItems,
      skills: persistedSkills,
      background: persistedBackground,
      customBackgroundText: customBackgroundText.value,
      destinyCoreId: destinyCore.value?.id ?? null,
      systemCoreEntryUid: selectedSystemCoreEntryUid.value,
      workshopCoreProjectId: selectedWorkshopCoreProjectId.value,
      enabledWorkshopProjectIds: [...enabledWorkshopProjectIds.value],
      dlcEntryUids: dlcEntryUids.value,
      enabledCharacterEntryUids: [...enabledCharacterEntryUids.value],
      enabledCharacterDefinitionIds: [...enabledCharacterDefinitionIds.value],
      plot: {
        mode: plotMode.value,
        durationYears: plotDurationYears.value,
        allowNonWorldbookNpc: plotAllowNonWorldbookNpc.value,
        difficultyTier: plotDifficultyTier.value,
        genrePreference: [...plotGenrePreference.value],
        customPreference: plotCustomPreference.value,
        focusRegion: plotFocusRegion.value,
        tabooContent: plotTabooContent.value,
        chapterCount: plotChapterCount.value,
        eventsPerChapter: plotEventsPerChapter.value,
      },
      outline: plotOutline.value
        ? {
            draftId: draftId.value,
            outline: plotOutline.value,
            chapters: plotOutlineChapters.value,
            outlineHistory: outlineHistory.value.slice(-5),
            chaptersHistory: chaptersHistory.value.slice(-5),
          }
        : null,
      openingPromptDraft: persistedOpeningPromptDraft,
      openingPromptDraftBase: persistedOpeningPromptDraftBase,
    };
  });

  /** 草稿落盘的去抖计时器 */
  let draftSaveTimer: ReturnType<typeof setTimeout> | null = null;

  function cancelPendingDraftSave() {
    if (draftSaveTimer !== null) {
      clearTimeout(draftSaveTimer);
      draftSaveTimer = null;
    }
    if (pendingWizardDraftSave === cancelPendingDraftSave) pendingWizardDraftSave = null;
  }

  /**
   * 立即把整份草稿写进 localStorage（大纲生成/修改/回退后也会直接调用）。
   * 没有任何玩家填写内容时删掉键 —— 不留一份空草稿。
   */
  function autoSaveDraft() {
    cancelPendingDraftSave();
    try {
      if (!hasDraftContent.value && generationMode.value === '') {
        localStorage.removeItem(WIZARD_DRAFT_KEY);
        return;
      }
      localStorage.setItem(
        WIZARD_DRAFT_KEY,
        JSON.stringify({ ...draftSnapshot.value, savedAt: Date.now() }),
      );
    } catch {
      /* localStorage 不可用或已满 —— 草稿只是便利，静默跳过 */
    }
  }

  /** 去抖落盘：连续输入只写最后一次 */
  function scheduleDraftSave() {
    cancelPendingDraftSave();
    draftSaveTimer = setTimeout(() => {
      draftSaveTimer = null;
      autoSaveDraft();
    }, DRAFT_SAVE_DEBOUNCE_MS);
    pendingWizardDraftSave = cancelPendingDraftSave;
  }

  /** 只对「从草稿恢复」的目录选择/背景做存在性复核（目录是异步加载的） */
  let restoredCatalogSelectionsPending = false;
  let restoredBackgroundPending = false;

  /**
   * 从 localStorage 恢复整份草稿，成功返回 true。
   *
   * 防御：解析失败 / 版本或结构不对 → 删键、从干净状态开始；单个字段类型不对就用默认值；
   * 已不存在的难度/背景/目录物品丢弃（核心与工坊项目由 pruneUnresolvedCoreSelection 在
   * 名单加载后剔除）。
   */
  function tryRestoreDraft(): boolean {
    let raw: string | null;
    try {
      raw = localStorage.getItem(WIZARD_DRAFT_KEY);
    } catch {
      return false;
    }
    if (!raw) return false;
    let draft: unknown;
    try {
      draft = JSON.parse(raw);
    } catch {
      dropStoredDraft();
      return false;
    }
    if (!isWizardDraft(draft)) {
      dropStoredDraft();
      return false;
    }
    try {
      abortPlotGeneration();
      applyWizardDraft(draft);
      return true;
    } catch (err) {
      console.warn('[create-store] 草稿恢复失败，已丢弃:', err);
      resetAll();
      return false;
    }
  }

  function dropStoredDraft() {
    try {
      localStorage.removeItem(WIZARD_DRAFT_KEY);
    } catch {
      /* silent */
    }
  }

  function applyWizardDraft(d: WizardDraft) {
    portrait.value = freshPortrait(
      playerPortraitKey.safeParse(d.playerPortraitKey).data,
      d.portraitPromptId,
    );
    draftId.value = d.draftId;
    // 旧向导只需重新选择生成模式，角色、开场、大纲和进度仍按原样恢复。
    generationMode.value = isDirectMode(d.generationMode) ? d.generationMode : '';
    interactiveProgression.value =
      typeof d.interactiveProgression === 'boolean' ? d.interactiveProgression : undefined;
    creationPreset.value = turnCardEnabled ? d.creationPreset : undefined;
    difficulty.value = null;
    reincarnationPoints.value = 1000;
    if (typeof d.difficultyId === 'string') selectDifficulty(d.difficultyId);

    const c = asRecord(d.character);
    name.value = str(c.name, '');
    gender.value = str(c.gender, '男');
    customGender.value = str(c.customGender, '');
    age.value = int(c.age, 18, 1, 999);
    // 可选字段（2026-11-20 加入，不升草稿版本）：旧草稿缺席读作未填
    birthday.value = sanitizeBirthday(c.birthday);
    race.value = str(c.race, '人类');
    customRace.value = str(c.customRace, '');
    identity.value = str(c.identity, '非贵族平民');
    customIdentity.value = str(c.customIdentity, '');
    startLocation.value = str(c.startLocation, startLocation.value);
    customStartLocation.value = str(c.customStartLocation, '');
    persona.value = str(c.persona, '');
    // level 的 watch（flush: sync）会清零额外属性点，所以先设 level 再恢复属性点
    const rawLevel = int(c.level, 1, 1, 25);
    level.value = Math.min(rawLevel, MAX_START_LEVEL);
    experienceMode.value = c.experienceMode === 'easy' ? 'easy' : 'normal';
    basePoints.value = attrRecord(c.basePoints, BP_PER_ATTR_MAX);
    // 旧草稿的等级超过开局上限：截到上限，额外属性点清零让玩家重新分配
    attributePoints.value =
      rawLevel > MAX_START_LEVEL ? attrRecord(null, 0) : attrRecord(c.attributePoints, 99);
    draftLevelClampedFrom.value = rawLevel > MAX_START_LEVEL ? rawLevel : null;
    money.value = int(c.money, 0, 0, 99999);
    destinyPoints.value = int(c.destinyPoints, 0, 0, 9999);
    // 被手改过的坏数据：基础点超上限 → 清零重分；额外点超上限 → 清零重分
    if (usedBP.value > MAX_BP) basePoints.value = attrRecord(null, 0);
    if (usedAP.value > maxAP.value) attributePoints.value = attrRecord(null, 0);

    selectedEquipments.value = catalogItems(d.equipments, 'equipment');
    selectedItems.value = catalogItems(d.items, 'item');
    selectedSkills.value = catalogItems(d.skills, 'skill');
    restoredCatalogSelectionsPending = true;
    pruneRestoredCatalogSelections();

    selectedBackground.value = backgroundTemplate(d.background);
    customBackgroundText.value = str(d.customBackgroundText, '');
    restoredBackgroundPending = selectedBackground.value !== null;
    pruneRestoredBackground();

    destinyCore.value = null;
    if (typeof d.destinyCoreId === 'string') selectDestinyCore(d.destinyCoreId);
    selectedSystemCoreEntryUid.value =
      typeof d.systemCoreEntryUid === 'string' ? d.systemCoreEntryUid : null;
    selectedWorkshopCoreProjectId.value =
      selectedSystemCoreEntryUid.value === null && typeof d.workshopCoreProjectId === 'string'
        ? d.workshopCoreProjectId
        : null;
    pruneUnresolvedCoreSelection();
    enabledWorkshopProjectIds.value = new Set(strArray(d.enabledWorkshopProjectIds));
    enabledCharacterEntryUids.value = new Set(strArray(d.enabledCharacterEntryUids));
    enabledCharacterDefinitionIds.value = new Set(strArray(d.enabledCharacterDefinitionIds));
    dlcEntryUids.value =
      turnCardEnabled && Array.isArray(d.dlcEntryUids) ? strArray(d.dlcEntryUids) : undefined;
    migrateDlcCharacters = dlcEntryUids.value === undefined;
    if (coreCatalogStatus.value === 'loaded') {
      migrateCharacterSelections();
      pruneUnresolvedCharacterSelections();
      reconcileDlc();
    }

    const pl = asRecord(d.plot);
    if (pl.mode === 'off' || pl.mode === 'side' || pl.mode === 'main') plotMode.value = pl.mode;
    plotDurationYears.value = int(pl.durationYears, plotDurationYears.value, 1, 1000);
    if (typeof pl.allowNonWorldbookNpc === 'boolean') {
      plotAllowNonWorldbookNpc.value = pl.allowNonWorldbookNpc;
    }
    if (pl.difficultyTier === 'adaptive' || typeof pl.difficultyTier === 'number') {
      plotDifficultyTier.value = pl.difficultyTier;
    }
    const genres = strArray(pl.genrePreference);
    if (genres.length > 0) plotGenrePreference.value = genres as typeof plotGenrePreference.value;
    plotCustomPreference.value = str(pl.customPreference, plotCustomPreference.value);
    plotFocusRegion.value = str(pl.focusRegion, plotFocusRegion.value);
    plotTabooContent.value = str(pl.tabooContent, plotTabooContent.value);
    plotChapterCount.value = int(pl.chapterCount, 0, 0, 100);
    plotEventsPerChapter.value = int(pl.eventsPerChapter, 0, 0, 100);

    // 大纲只认属于本草稿的那份：id 不符 / 结构不对一律丢弃，绝不挂到别的角色上
    const o = d.outline ? asRecord(d.outline) : null;
    const outline = o ? asRecord(o.outline) : null;
    if (
      o &&
      outline &&
      o.draftId === d.draftId &&
      typeof outline.title === 'string' &&
      outline.title !== '' &&
      Array.isArray(o.chapters) &&
      o.chapters.length > 0
    ) {
      plotOutline.value = outline as unknown as PlotOutline;
      plotOutlineChapters.value = o.chapters as ParsedOutlineOutput['chapters'];
      outlineHistory.value = Array.isArray(o.outlineHistory)
        ? (o.outlineHistory as PlotOutline[])
        : [];
      chaptersHistory.value = Array.isArray(o.chaptersHistory)
        ? (o.chaptersHistory as ParsedOutlineOutput['chapters'][])
        : [];
    } else {
      plotOutline.value = null;
      plotOutlineChapters.value = [];
      outlineHistory.value = [];
      chaptersHistory.value = [];
    }

    // 开场提示词改写稿：可选字段，缺席或类型不对一律读作「跟随默认」；基准缺席时用空串，
    // 这样恢复出来的改写稿会被判为过期，提醒玩家核对
    if (typeof d.openingPromptDraft === 'string') {
      openingPromptDraft.value = d.openingPromptDraft;
      openingPromptDraftBase.value = str(d.openingPromptDraftBase, '');
    } else {
      openingPromptDraft.value = null;
      openingPromptDraftBase.value = null;
    }

    const step = stepOrder.includes(d.currentStep)
      ? d.currentStep
      : int(d.currentStep, stepOrder[0], 0, lastStep);
    currentStep.value = creationStepDisabled(step) ? step - 1 : step;
  }

  /**
   * 复核从草稿恢复的目录物品：目录到了以后，不在目录里的（非自定义）物品丢弃。
   * 只针对草稿恢复 —— 预设加载走自己的语义，不在这里被动改写。
   */
  function pruneRestoredCatalogSelections() {
    if (!restoredCatalogSelectionsPending) return;
    const pools: Array<[Record<string, CatalogItem[]>, typeof selectedEquipments]> = [
      [equipmentGroups.value, selectedEquipments],
      [itemGroups.value, selectedItems],
      [skillGroups.value, selectedSkills],
    ];
    // 三类目录都还没到（离线 / 加载中）时不判 —— 空目录不等于「物品已不存在」
    if (pools.every(([groups]) => Object.keys(groups).length === 0)) return;
    restoredCatalogSelectionsPending = false;
    for (const [groups, selected] of pools) {
      if (Object.keys(groups).length === 0) continue;
      const byId = new Map(
        Object.values(groups)
          .flat()
          .map((i) => [i.id, i]),
      );
      const next: CatalogItem[] = [];
      let changed = false;
      for (const item of selected.value) {
        if (item.id.startsWith('custom_')) {
          next.push(item);
          continue;
        }
        const live = byId.get(item.id);
        if (!live) {
          changed = true;
          continue;
        }
        // 受保护态下草稿仅保留引用 ID；目录就绪后用实时目录原文补全（保留道具数量）
        const hydrated =
          item.category === 'item' && item.quantity !== undefined
            ? { ...live, quantity: item.quantity }
            : live;
        if (hydrated !== item) changed = true;
        next.push(hydrated);
      }
      if (changed || next.length !== selected.value.length) selected.value = next;
    }
  }

  /** 复核从草稿恢复的背景：目录已就绪且找不到同 id 的背景时丢弃 */
  function pruneRestoredBackground() {
    if (!restoredBackgroundPending || !isCatalogPopulated(catalog.value)) return;
    restoredBackgroundPending = false;
    const bg = selectedBackground.value;
    if (!bg) return;
    selectedBackground.value = catalog.value.backgrounds.find((b) => b.id === bg.id) ?? null;
  }

  /** 清除草稿（开局成功、重新开始时调用） */
  function clearDraft() {
    cancelPendingDraftSave();
    dropStoredDraft();
  }

  /** 清除当前大纲（回到未生成状态）；不动角色捏人数据 */
  function clearOutline() {
    abortPlotGeneration();
    plotOutline.value = null;
    plotOutlineChapters.value = [];
    outlineHistory.value = [];
    chaptersHistory.value = [];
    plotGenerationError.value = null;
    isPlotGenerating.value = false;
    // 只清大纲，角色草稿保留（落盘交给去抖 watch）
  }

  // ═══════════════════════════════════════════════════════
  // 预设系统
  // ═══════════════════════════════════════════════════════
  const showPresetModal = ref(false);
  const presets = ref<CreatePreset[]>([]);

  function getCurrentPresetData(): Omit<CreatePreset, 'id' | 'name' | 'createdAt' | 'updatedAt'> {
    const stripProtected = shouldSanitizeProtectedCreatePersistence();
    return {
      ...(linkedPortraitPrompt.value && { portraitPromptId: linkedPortraitPrompt.value.id }),
      difficulty: difficulty.value?.id ?? '',
      character: {
        name: name.value,
        gender: gender.value,
        customGender: customGender.value,
        age: age.value,
        birthday: birthday.value ? { ...birthday.value } : null,
        race: race.value,
        customRace: customRace.value,
        identity: identity.value,
        customIdentity: customIdentity.value,
        startLocation: startLocation.value,
        customStartLocation: customStartLocation.value,
        level: level.value,
        basePoints: { ...basePoints.value },
        attributePoints: { ...attributePoints.value },
        money: money.value,
        destinyPoints: destinyPoints.value,
      },
      equipments: stripProtected
        ? selectedEquipments.value.map(sanitizeProtectedCatalogItem)
        : [...selectedEquipments.value],
      items: stripProtected
        ? selectedItems.value.map(sanitizeProtectedCatalogItem)
        : [...selectedItems.value],
      skills: stripProtected
        ? selectedSkills.value.map(sanitizeProtectedCatalogItem)
        : [...selectedSkills.value],
      background: stripProtected
        ? sanitizeProtectedBackground(selectedBackground.value)
        : selectedBackground.value,
      customBackgroundText: customBackgroundText.value,
      destinyCoreId: destinyCore.value?.id ?? null,
      plotSettings: plotSettings.value,
      systemCoreEntryUid: selectedSystemCoreEntryUid.value,
      // 工坊命定核心与扩展勾选：此前漏存，保存预设后再加载就丢了这两项
      workshopCoreProjectId: selectedWorkshopCoreProjectId.value,
      enabledWorkshopProjectIds: [...enabledWorkshopProjectIds.value],
      dlcEntryUids: dlcEntryUids.value?.slice(),
      enabledCharacterEntryUids: [...enabledCharacterEntryUids.value],
      enabledCharacterDefinitionIds: [...enabledCharacterDefinitionIds.value],
      persona: persona.value,
      // 剧情大纲本体（含解析出的章节）——此前只存 plotSettings，读回预设时大纲丢失
      plotOutline: plotOutline.value
        ? (JSON.parse(JSON.stringify(plotOutline.value)) as PlotOutline)
        : null,
      plotOutlineChapters: JSON.parse(JSON.stringify(plotOutlineChapters.value)),
    };
  }

  /**
   * 应用捏人预设。预设里的等级超过开局上限（MAX_START_LEVEL）时截到上限、额外属性点清零重分，
   * 并返回预设里的原等级供捏人页提示；未截断返回 null。
   *
   * `scope = 'persona'` 只套用「这个人」：姓名 / 性别 / 年龄 / 生日 / 种族 / 身份 / 等级 /
   * 基础与额外属性点 / 人设 / 技能道具装备清单。难度、金钱、命运点、
   * 起始地、开局背景、命定核心、扩展与角色勾选、剧情设置与大纲、开场提示词改写一概不动。
   */
  function applyPresetData(data: CreatePreset, scope: 'all' | 'persona' = 'all'): number | null {
    abortPlotGeneration();
    portrait.value = freshPortrait(undefined, data.portraitPromptId);
    const full = scope === 'all';
    if (full) selectDifficulty(data.difficulty);
    name.value = data.character.name;
    gender.value = data.character.gender;
    customGender.value = data.character.customGender || '';
    age.value = data.character.age;
    // 旧预设没有这个字段：读作未填
    birthday.value = sanitizeBirthday(data.character.birthday);
    race.value = data.character.race;
    customRace.value = data.character.customRace || '';
    identity.value = data.character.identity;
    customIdentity.value = data.character.customIdentity || '';
    if (full) {
      startLocation.value = data.character.startLocation;
      customStartLocation.value = data.character.customStartLocation || '';
    }
    // 预设可能来自导入文件：与草稿恢复同口径净化（非数字 / 缺失 → 1，小数取整，低于 1 → 1），
    // 不在这里设上限 —— 超过 MAX_START_LEVEL 的部分走下面的截断并把原等级报给调用方
    const presetLevel = int(data.character.level, 1, 1, Number.MAX_SAFE_INTEGER);
    const levelClamped = presetLevel > MAX_START_LEVEL;
    level.value = levelClamped ? MAX_START_LEVEL : presetLevel;
    basePoints.value = { ...data.character.basePoints };
    attributePoints.value = levelClamped
      ? { 力量: 0, 敏捷: 0, 体质: 0, 智力: 0, 精神: 0 }
      : { ...data.character.attributePoints };
    clearAllSelections();
    const applyCatalogList = (
      rawList: unknown,
      category: 'equipment' | 'item' | 'skill',
      groups: Record<string, CatalogItem[]>,
      adder: (item: CatalogItem) => void,
    ) => {
      const byId = new Map(
        Object.values(groups)
          .flat()
          .map((i) => [i.id, i]),
      );
      for (const candidate of catalogItems(rawList, category)) {
        if (candidate.id.startsWith('custom_')) {
          const clean = sanitizeCustomCatalogItem(candidate);
          if (clean && clean.category === category) adder(clean);
          continue;
        }
        const live = byId.get(candidate.id);
        if (live) {
          adder(
            category === 'item' && candidate.quantity !== undefined
              ? { ...live, quantity: candidate.quantity }
              : live,
          );
        } else {
          adder(candidate);
        }
      }
    };
    applyCatalogList(data.equipments, 'equipment', equipmentGroups.value, addEquipment);
    applyCatalogList(data.items, 'item', itemGroups.value, addItem);
    applyCatalogList(data.skills, 'skill', skillGroups.value, addSkill);
    if (
      Object.keys(equipmentGroups.value).length === 0 &&
      Object.keys(itemGroups.value).length === 0 &&
      Object.keys(skillGroups.value).length === 0
    ) {
      restoredCatalogSelectionsPending = true;
    }
    persona.value = str(data.persona, '');
    if (!full) {
      returnToAttributesIfNeeded();
      return levelClamped ? presetLevel : null;
    }

    money.value = data.character.money;
    destinyPoints.value = data.character.destinyPoints;
    if (data.background && data.background.name !== '【自定义开局】') {
      const liveBg = catalog.value.backgrounds.find((b) => b.id === data.background?.id);
      selectedBackground.value = liveBg ?? data.background;
      if (!liveBg && !isCatalogPopulated(catalog.value)) restoredBackgroundPending = true;
    } else {
      selectedBackground.value = data.background;
    }
    customBackgroundText.value = data.customBackgroundText || '';
    // 预设定义的是另一个完整角色：此前对开场提示词的改写不属于它，回到跟随默认
    restoreDefaultOpeningPrompt();
    // 命定核心先整体清空再应用：预设定义的是一个完整角色，核心为 null / 缺省（含两个字段都没有的
    // 旧预设）一律读作「该角色未选核心」—— 不清的话会把加载前的旧核心悄悄留下，
    // 拼成一个谁都没保存过的组合。最终提交边界会把缺核心拦下来。
    destinyCore.value = null;
    selectedSystemCoreEntryUid.value = null;
    selectedWorkshopCoreProjectId.value = null;
    if (data.destinyCoreId) selectDestinyCore(data.destinyCoreId);
    if (data.systemCoreEntryUid) selectSystemCoreEntry(data.systemCoreEntryUid);
    else if (data.workshopCoreProjectId) selectWorkshopCore(data.workshopCoreProjectId);
    // 名单已加载时立即剔除解析不到的 id；未加载时留着，等加载完成再判
    pruneUnresolvedCoreSelection();
    // 工坊扩展勾选是可选附加内容：旧预设没有这个字段时保留当前勾选（与大纲、角色勾选同口径），
    // 字段存在（哪怕是空数组）才覆盖。
    if (Array.isArray(data.enabledWorkshopProjectIds)) {
      enabledWorkshopProjectIds.value = new Set(
        data.enabledWorkshopProjectIds.filter((id): id is string => typeof id === 'string'),
      );
      if (turnCardEnabled && coreCatalogStatus.value === 'loaded') pruneWorkshopExtras();
    }
    if (Array.isArray(data.enabledCharacterEntryUids)) {
      enabledCharacterEntryUids.value = new Set(
        data.enabledCharacterEntryUids.filter((id): id is string => typeof id === 'string'),
      );
    }
    enabledCharacterDefinitionIds.value = new Set(
      Array.isArray(data.enabledCharacterDefinitionIds)
        ? data.enabledCharacterDefinitionIds.filter((id): id is string => typeof id === 'string')
        : [],
    );
    migrateCharacterSelections();
    pruneUnresolvedCharacterSelections();
    if (turnCardEnabled) {
      migrateDlcCharacters = !Array.isArray(data.dlcEntryUids);
      if (Array.isArray(data.dlcEntryUids)) dlcEntryUids.value = strArray(data.dlcEntryUids);
      reconcileDlc();
    }
    if (data.plotSettings) {
      plotMode.value = data.plotSettings.mode;
      plotTabooContent.value = data.plotSettings.tabooContent ?? '';
      if (data.plotSettings.main) {
        plotDurationYears.value = data.plotSettings.main.durationYears;
        plotAllowNonWorldbookNpc.value = data.plotSettings.main.allowNonWorldbookNpc;
        plotDifficultyTier.value = (data.plotSettings.main.difficultyTier ??
          'adaptive') as typeof plotDifficultyTier.value;
        plotGenrePreference.value = data.plotSettings.main
          .genrePreference as typeof plotGenrePreference.value;
        plotCustomPreference.value = data.plotSettings.main.customPreference;
        // 0 = AI 自行判断，保存时该键被省略 → 缺省必须读回 0，不能留着草稿里的旧数
        plotChapterCount.value = data.plotSettings.main.chapterCount ?? 0;
        plotEventsPerChapter.value = data.plotSettings.main.eventsPerChapter ?? 0;
      }
      if (data.plotSettings.side) {
        plotFocusRegion.value = data.plotSettings.side.focusRegion;
        plotChapterCount.value = data.plotSettings.side.chapterCount ?? 0;
        plotEventsPerChapter.value = data.plotSettings.side.eventsPerChapter ?? 0;
      }
    }

    // 剧情大纲本体：新预设带此字段（可能为 null = 存的时候就没大纲）；旧预设两字段都缺 →
    // 保持当前大纲不动（A 口径，避免「加载旧预设反而清掉刚生成的大纲」）。
    // C-13：被替换的当前大纲压进历史（而不是清空历史），「回退上一版」仍能找回它。
    if (data.plotOutline !== undefined || data.plotOutlineChapters !== undefined) {
      pushOutlineHistory();
      plotOutline.value = data.plotOutline
        ? (JSON.parse(JSON.stringify(data.plotOutline)) as PlotOutline)
        : null;
      plotOutlineChapters.value = data.plotOutlineChapters
        ? (JSON.parse(JSON.stringify(data.plotOutlineChapters)) as typeof plotOutlineChapters.value)
        : [];
      autoSaveDraft();
    }

    // 预设入口在全部步骤都可用；晚加载的旧预设若没有完整分配属性，立即返回基础信息页。
    returnToAttributesIfNeeded();
    return levelClamped ? presetLevel : null;
  }

  function returnToAttributesIfNeeded() {
    if (
      !attributesFullyAllocated.value &&
      stepOrder.indexOf(currentStep.value) > stepOrder.indexOf(attributeStep)
    )
      currentStep.value = attributeStep;
  }

  // ═══════════════════════════════════════════════════════
  // 重置 — 对齐原版 resetCharacter
  // ═══════════════════════════════════════════════════════
  function resetAll() {
    clearDraft();
    portrait.value = freshPortrait();
    draftId.value = newDraftId();
    restoredCatalogSelectionsPending = false;
    restoredBackgroundPending = false;
    currentStep.value = stepOrder[0];
    difficulty.value = null;
    reincarnationPoints.value = 1000;
    name.value = '';
    gender.value = '男';
    customGender.value = '';
    age.value = 18;
    birthday.value = null;
    generationMode.value = '';
    interactiveProgression.value = undefined;
    creationPreset.value = undefined;
    experienceMode.value = 'normal';
    race.value = '人类';
    customRace.value = '';
    identity.value = '非贵族平民';
    customIdentity.value = '';
    startLocation.value =
      flatLocationOptions.value.find((opt) => opt.value !== '自定义')?.value ?? '';
    customStartLocation.value = '';
    // 主角的文字设定同样属于上一位主角：不清的话会漏进下一个新存档与草稿
    persona.value = '';
    level.value = 1;
    basePoints.value = { 力量: 0, 敏捷: 0, 体质: 0, 智力: 0, 精神: 0 };
    attributePoints.value = { 力量: 0, 敏捷: 0, 体质: 0, 智力: 0, 精神: 0 };
    destinyPoints.value = 0;
    money.value = 0;
    activeCategory.value = 'equipment';
    rarityFilter.value = 'all';
    typeFilter.value = 'all';
    clearAllSelections();
    destinyCore.value = null;
    selectedBackground.value = null;
    customBackgroundText.value = '';
    restoreDefaultOpeningPrompt();
    draftLevelClampedFrom.value = null;
    abortPlotGeneration();
    lastPlotGenerationMeta.value = null;
    plotStreamStats.value = null;
    plotOutline.value = null;
    isPlotGenerating.value = false;
    plotOutlineChapters.value = [];
    outlineHistory.value = [];
    chaptersHistory.value = [];
    plotGenerationError.value = null;
    plotMode.value = 'off';
    plotDurationYears.value = 5;
    plotAllowNonWorldbookNpc.value = true;
    plotDifficultyTier.value = 'adaptive';
    plotGenrePreference.value = ['combat'];
    plotCustomPreference.value = '';
    plotFocusRegion.value = '';
    plotTabooContent.value = '';
    plotChapterCount.value = 0;
    plotEventsPerChapter.value = 0;
    initPlotDefaultsFromSettings();
    showPresetModal.value = false;
    selectedSystemCoreEntryUid.value = null;
    selectedWorkshopCoreProjectId.value = null;
    enabledCharacterEntryUids.value = new Set();
    enabledCharacterDefinitionIds.value = new Set();
    dlcGroups.value = [];
    dlcEntryUids.value = undefined;
    migrateDlcCharacters = false;
    enabledWorkshopProjectIds.value = new Set();
    creationEntries.clear();
    systemCoreEntries.value = [];
    characterEntries.value = [];
    characterDefinitions.value = [];
    workshopOptions.value = [];
    coreCatalogStatus.value = 'idle';
  }

  // ── 草稿：构造时恢复（版本化整份草稿），之后去抖自动落盘 ──
  // 旧版只存大纲的键一律丢弃：它不知道自己属于哪个角色，留着就会挂到下一个角色上
  try {
    if (typeof localStorage !== 'undefined') {
      // 上一个 store 实例（测试 / HMR）留下的待写计时器不能写进本实例的草稿位
      pendingWizardDraftSave?.();
      localStorage.removeItem(LEGACY_OUTLINE_DRAFT_KEY);
      tryRestoreDraft();
    }
  } catch {
    /* localStorage 不可用 —— 只是没有草稿 */
  }
  watch(draftSnapshot, scheduleDraftSave);
  onScopeDispose(cancelPendingDraftSave);

  return {
    generationMode,
    portrait,
    linkedPortraitPrompt,
    interactiveProgression,
    creationPreset,
    // 内容加载门（D16/D24）
    contentStatus,
    initContent,
    catalog,
    era,
    // 步骤
    currentStep,
    stepValid,
    stepMissing,
    missingItems,
    overspentPoints,
    firstIncompleteStep,
    nextStep,
    prevStep,
    // 难度
    difficulty,
    selectDifficulty,
    // 角色 (→ 变量)
    name,
    gender,
    customGender,
    age,
    race,
    customRace,
    raceOptions,
    identity,
    customIdentity,
    identityOptions,
    startLocation,
    customStartLocation,
    startLocationLabel,
    // 起始地树：内容侧供给，名字保持 START_LOCATIONS 以免动 8 个模板消费点
    START_LOCATIONS: startLocationTree,
    flatLocationOptions,
    GENDER_OPTIONS,
    // 角色补充信息
    persona,
    birthday,
    // 属性 (→ 变量)
    level,
    experienceMode,
    basePoints,
    attributePoints,
    tier,
    tierName,
    tierBonus,
    finalAttributes,
    MAX_BP,
    BP_PER_ATTR_MAX,
    usedBP,
    remainingBP,
    maxAP,
    usedAP,
    remainingAP,
    attributesFullyAllocated,
    addBasePoint,
    removeBasePoint,
    setBasePoint,
    distributeBasePointsEvenly,
    randomizeBasePoints,
    resetBasePoints,
    addAttributePoint,
    removeAttributePoint,
    hpPreview,
    mpPreview,
    spPreview,
    // 经济
    reincarnationPoints,
    destinyPoints,
    money,
    raceCost,
    identityCost,
    levelCost,
    equipmentCost,
    itemCost,
    skillCost,
    moneyCost,
    destinyCost,
    totalCost,
    remainingPoints,
    // 命定核心
    destinyCore,
    destinyCoreName,
    destinyCoreAuthor,
    coreCatalogStatus,
    coreCandidateCount,
    coreRequired,
    destinyCorePool,
    selectDestinyCore,
    // Phase 10h: 世界书驱动
    systemCoreEntries,
    characterEntries,
    characterDefinitions,
    dlcGroups,
    enabledDlc,
    applyDlc,
    dlcForCharacter,
    enabledCharacterDefinitionIds,
    toggleCharacterDefinition,
    selectedSystemCoreEntryUid,
    selectedWorkshopCoreProjectId,
    selectedWorkshopCore,
    selectWorkshopCore,
    workshopSystemOptions,
    workshopExtraOptions,
    selectedSystemCoreEntry,
    enabledCharacterEntryUids,
    loadWorldBookEntries,
    selectSystemCoreEntry,
    toggleCharacterEntry,
    buildEnabledWorldBookEntries,
    // P1-5: 工坊项目启用轴（项目级多选）
    workshopOptions,
    refreshWorkshopOptions,
    enabledWorkshopProjectIds,
    toggleWorkshopProject,
    // 选择 (→ 开场提示词)
    selectedEquipments,
    selectedItems,
    selectedSkills,
    activeCategory,
    rarityFilter,
    typeFilter,
    subCategories,
    filteredPool,
    isSelected,
    canSelect,
    selectBlockReason,
    selectCatalogItem,
    addEquipment,
    removeEquipment,
    addItem,
    removeItem,
    addSkill,
    removeSkill,
    updateEquipment,
    updateItem,
    updateSkill,
    clearAllSelections,
    // 背景
    selectedBackground,
    customBackgroundText,
    selectBackground,
    activeBackgroundCategory,
    backgroundCategories,
    filteredBackgrounds,
    checkBackgroundConditions,
    // 剧情
    plotMode,
    plotDurationYears,
    plotAllowNonWorldbookNpc,
    plotDifficultyTier,
    plotGenrePreference,
    plotCustomPreference,
    plotFocusRegion,
    plotTabooContent,
    plotChapterCount,
    plotEventsPerChapter,
    plotSettings,
    plotOutline,
    plotOutlineChapters,
    isPlotGenerating,
    plotStreamStats,
    abortPlotGeneration,
    plotOutlineRevealed,
    plotGenerationError,
    outlineHistory,
    exportAIDebugDump,
    lastPlotGenerationMeta,
    generatePlotOutline,
    reviseOutline,
    rollbackOutline,
    initPlotDefaultsFromSettings,
    // 提交
    buildCharacterState,
    buildOpeningPrompt,
    // 开场提示词改写（null = 跟随默认）
    openingPromptDraft,
    openingPromptDraftBase,
    defaultOpeningPrompt,
    openingPromptText,
    openingPromptEdited,
    openingPromptStale,
    setOpeningPromptText,
    restoreDefaultOpeningPrompt,
    buildTurnCreation,
    startJourney,
    isCreating,
    // 模板
    substituteUser,
    // localStorage 草稿
    autoSaveDraft,
    tryRestoreDraft,
    clearDraft,
    draftId,
    draftLevelClampedFrom,
    hasDraftContent,
    clearOutline,
    // 预设
    showPresetModal,
    presets,
    getCurrentPresetData,
    applyPresetData,
    // 重置
    resetAll,
  };
});
