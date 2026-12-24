/**
 * delivery-settlement.ts — 旧 Agent 路径交付原子结算与摘要/归档约束（CTX-01）
 *
 * 解决旧 Agent 路径中「调度 → 实体生成 → 状态更新 → 任务更新 → 摘要/归档」分阶段提前落库
 * 导致的库存、奖励、回执与任务状态不一致问题：
 * 1. 收集同一笔交付在 dispatcher / entity_gen / vars_update / quests 中的全部补丁，阻止提前落库；
 * 2. 保留同笔交付内的动作顺序（如先 `+8` 入库、再 `-20` 扣货、再发奖/回执/结单），禁止自动补差额；
 * 3. 禁止跨阶段重复入库（entity_gen 与 vars_update 同回合重复 add_item 同一物品）；
 * 4. 锁外用 `PatchRehearsal` 预演角色补丁，再在存档写锁与 Dexie 事务内复核并原子提交；
 * 5. 按 `(saveId, sourceTurnKey, deliveryId)` 落账去重，防重试/刷新/回溯重放重复发奖；
 * 6. 结算失败时生成冲突与待核提示，约束摘要、归档及后续补建，阻止虚假成功结论入库。
 */

import type {
  CharacterState,
  CharUpdateRequestMarker,
  DeliveryConflictRecord,
  DeliveryNetContract,
  DeliverySettlementOutcome,
  EntityGenRequestMarker,
  ItemUpdateRequestMarker,
  QuestUpdateRequestMarker,
  SaveProfile,
  StatePatch,
  TurnDeliverySettlementReport,
} from '../types/types';
import {
  parsePositiveIntQuantity,
  validateItemUpdateRequestMarker,
  type ItemUpdateMarkerValidation,
} from '../story/marker-protocol';
import type {
  ParsedStoryArchiveDecision,
  ParsedStoryTurnSummary,
} from '../memory/story-turn-summary';
import type { VarsUpdateTranslationIssue } from '../variables/vars-update-translator';
import { reduceFatePointPatch, reduceQuestPatch } from './patch-reducer';
import { PatchRehearsal } from './patch-rehearsal';
import { characterKeyOfTarget, resolveCharacterByName, validateStatePatch } from './patch-rules';

// ========== 持久化账本（SaveProfile.worldFlags，零新表，随快照一起回滚） ==========

const DELIVERY_SETTLEMENT_FLAGS_KEY = 'deliverySettlements';
const DELIVERY_CONFLICT_FLAGS_KEY = 'deliveryConflicts';

/** 单笔已结算交付的持久化去重记录 */
export interface DeliverySettlementLedgerEntry {
  /** 去重键：`${saveId}::${sourceTurnKey}::${deliveryId}` */
  key: string;
  saveId: string;
  sourceTurnKey: string;
  deliveryId: string;
  settledAt: number;
  questNames: string[];
  itemNames: string[];
  receiptNames: string[];
}

/** `SaveProfile.worldFlags.deliverySettlements` 的形状 */
interface DeliverySettlementFlags {
  settled: Record<string, DeliverySettlementLedgerEntry>;
}

/** 构造交付去重键 `(saveId, sourceTurnKey, deliveryId)` */
export function makeDeliverySettlementKey(
  saveId: string,
  sourceTurnKey: string,
  deliveryId: string,
): string {
  return `${saveId}::${sourceTurnKey}::${deliveryId}`;
}

/** 读取本存档的已结算交付账本 */
function getDeliverySettlementFlags(profile: SaveProfile): DeliverySettlementFlags {
  const raw = profile.worldFlags?.[DELIVERY_SETTLEMENT_FLAGS_KEY];
  if (!raw || typeof raw !== 'object') return { settled: {} };
  const settled = (raw as { settled?: unknown }).settled;
  if (!settled || typeof settled !== 'object' || Array.isArray(settled)) {
    return { settled: {} };
  }
  return { settled: settled as Record<string, DeliverySettlementLedgerEntry> };
}

/** 检查 `(saveId, sourceTurnKey, deliveryId)` 是否已结算 */
export function isDeliveryAlreadySettled(
  profile: SaveProfile,
  saveId: string,
  sourceTurnKey: string,
  deliveryId: string,
): boolean {
  const key = makeDeliverySettlementKey(saveId, sourceTurnKey, deliveryId);
  return Object.prototype.hasOwnProperty.call(getDeliverySettlementFlags(profile).settled, key);
}

/** 在内存 profile 上写入已结算记录（调用方负责在同一事务内落库） */
export function recordDeliverySettledInPlace(
  profile: SaveProfile,
  entry: DeliverySettlementLedgerEntry,
): void {
  if (!profile.worldFlags || typeof profile.worldFlags !== 'object') {
    profile.worldFlags = {};
  }
  const current = getDeliverySettlementFlags(profile);
  profile.worldFlags[DELIVERY_SETTLEMENT_FLAGS_KEY] = {
    settled: {
      ...current.settled,
      [entry.key]: entry,
    },
  };
}

/** 读取指定回合的未解决交付冲突记录（供后续摘要补建约束） */
export function getDeliveryConflictsForTurn(
  profile: SaveProfile | null | undefined,
  sourceTurnKey: string,
): DeliveryConflictRecord[] {
  const raw = profile?.worldFlags?.[DELIVERY_CONFLICT_FLAGS_KEY];
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return [];
  const list = (raw as Record<string, unknown>)[sourceTurnKey];
  if (!Array.isArray(list)) return [];
  return list as DeliveryConflictRecord[];
}

/** 在内存 profile 上记录某回合的交付冲突（同 deliveryId 覆盖更新） */
export function recordDeliveryConflictInPlace(
  profile: SaveProfile,
  record: DeliveryConflictRecord,
): void {
  if (!profile.worldFlags || typeof profile.worldFlags !== 'object') {
    profile.worldFlags = {};
  }
  const prevMap =
    profile.worldFlags[DELIVERY_CONFLICT_FLAGS_KEY] &&
    typeof profile.worldFlags[DELIVERY_CONFLICT_FLAGS_KEY] === 'object' &&
    !Array.isArray(profile.worldFlags[DELIVERY_CONFLICT_FLAGS_KEY])
      ? {
          ...(profile.worldFlags[DELIVERY_CONFLICT_FLAGS_KEY] as Record<
            string,
            DeliveryConflictRecord[]
          >),
        }
      : {};
  const list = Array.isArray(prevMap[record.sourceTurnKey])
    ? [...prevMap[record.sourceTurnKey]]
    : [];
  const idx = list.findIndex((item) => item.deliveryId === record.deliveryId);
  if (idx >= 0) list[idx] = record;
  else list.push(record);
  prevMap[record.sourceTurnKey] = list;
  profile.worldFlags[DELIVERY_CONFLICT_FLAGS_KEY] = prevMap;
}

/** 某笔交付后续结算成功时，清理该回合对应的冲突记录 */
export function clearDeliveryConflictInPlace(
  profile: SaveProfile,
  sourceTurnKey: string,
  deliveryId: string,
): void {
  const raw = profile.worldFlags?.[DELIVERY_CONFLICT_FLAGS_KEY];
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return;
  const map = { ...(raw as Record<string, DeliveryConflictRecord[]>) };
  const list = map[sourceTurnKey];
  if (!Array.isArray(list)) return;
  const remaining = list.filter((item) => item.deliveryId !== deliveryId);
  if (remaining.length === 0) delete map[sourceTurnKey];
  else map[sourceTurnKey] = remaining;
  profile.worldFlags[DELIVERY_CONFLICT_FLAGS_KEY] = map;
}

// ========== 交付收集器（跨 Stage 2 / entity_gen / Stage 3 收齐同一交付） ==========

export interface DeclaredItemUpdate {
  marker: ItemUpdateRequestMarker;
  validation: ItemUpdateMarkerValidation;
  deliveryId?: string;
}

/** 与 `EntityGenDeps['stateManager']` 形状对齐的暂存写入口（不触库） */
export interface DeliveryStagingStateManager {
  commitDomainCommand: (patches: StatePatch[]) => Promise<void>;
}

const RECEIPT_OR_REWARD_TEXT_RE = /回执|凭证|收据|凭据|交收|销单|奖赏|报酬|酬金|赏金/;
const CHAR_REWARD_HINT_RE =
  /金币|帝冕币|银币|铜币|报酬|酬金|赏金|收款|领款|奖金|佣金|尾款|命运点|\bFP\b/i;
const DELIVERY_SUCCESS_TEXT_RE =
  /已交付|交付完成|交付成功|已交清|已收款|收到.*?(?:金币|帝冕币|报酬|赏金|酬金)|已完成|任务完成|委托完成|结清|验收通过|拿(?:到|回).*?(?:回执|凭证|收据)/;
const IMPLICIT_DELIVERY_ID_PREFIX = 'implicit-delivery';

// ========== 结构化交付义务类型与解析器（CTX-01） ==========

interface DeliveryItemRequirement {
  operation: 'add' | 'consume' | 'transfer';
  owner: string;
  itemName: string;
  quantity: number;
  /** 仅 transfer 且显式声明接收方时有值 */
  recipient?: string;
}

interface DeliveryRewardRequirement {
  kind: 'money' | 'fp';
  /** 收款/扣款角色名（fp 为存档级，可为空串） */
  payee: string;
  /** 期望变化量（正数为收款，负数为付款）；若仅声明领奖未写明数额则为 undefined */
  amount?: number;
  rawText: string;
}

interface DeliveryQuestRequirement {
  operation: 'upsert' | 'remove';
  name?: string;
  expectedStatus?: string;
  rawText: string;
}

interface DeliveryEntityRequirement {
  entityType: EntityGenRequestMarker['attributes']['entityType'];
  owner?: string;
  expectedName?: string;
  /** 'exact': 显式属性或引号标题，须精确相等；'descriptive': 无显式属性的前导描述短语，支持保留右端核心名词的内部修饰精简 */
  nameMatchMode: 'exact' | 'descriptive';
  expectedQuantity: number;
  invalidQuantityError?: string;
  descriptionHint: string;
}

interface DeliveryObligations {
  items: DeliveryItemRequirement[];
  rewards: DeliveryRewardRequirement[];
  quests: DeliveryQuestRequirement[];
  entities: DeliveryEntityRequirement[];
}

const CHINESE_DIGITS: Record<string, number> = {
  零: 0,
  〇: 0,
  一: 1,
  二: 2,
  两: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
  八: 8,
  九: 9,
};

const CHINESE_UNITS: Record<string, number> = {
  十: 10,
  百: 100,
  千: 1000,
  万: 10000,
};

/** 解析阿拉伯数字或常见中文数字（如 `350`、`+350`、`-50`、`三百五十`、`二十`） */
function parseChineseOrArabicNumber(raw: string | undefined): number | null {
  if (!raw) return null;
  const trimmed = raw.trim().replace(/[＋]/g, '+').replace(/[－]/g, '-');
  if (!trimmed) return null;
  if (/^[+-]?\d+(?:\.\d+)?$/.test(trimmed)) {
    const n = Number(trimmed);
    return Number.isFinite(n) ? n : null;
  }
  let sign = 1;
  let body = trimmed;
  if (body.startsWith('+')) body = body.slice(1);
  else if (body.startsWith('-')) {
    sign = -1;
    body = body.slice(1);
  }
  if (!body || !/^[零〇一二两三四五六七八九十百千万]+$/.test(body)) return null;

  let total = 0;
  let section = 0;
  let current = 0;
  let hasDigit = false;
  let lastUnit = 0;
  let sawZero = false;

  for (const ch of body) {
    if (ch in CHINESE_DIGITS) {
      const d = CHINESE_DIGITS[ch];
      if (d === 0) {
        sawZero = true;
        current = 0;
      } else {
        current = d;
        hasDigit = true;
      }
      continue;
    }
    const unit = CHINESE_UNITS[ch];
    if (!unit) return null;
    if (unit === 10000) {
      section = (section + current) * 10000;
      total += section;
      section = 0;
      current = 0;
      lastUnit = unit;
      sawZero = false;
    } else {
      const factor = current === 0 && unit === 10 && !hasDigit ? 1 : current;
      section += factor * unit;
      current = 0;
      hasDigit = true;
      lastUnit = unit;
      sawZero = false;
    }
  }

  // 口语简写如 "三百五" -> 350（无零且末尾为单数字、前一单位 >= 100）
  if (current > 0 && !sawZero && lastUnit >= 100) {
    section += current * (lastUnit / 10);
  } else {
    section += current;
  }
  total += section;
  return Number.isFinite(total) ? sign * total : null;
}

function normalizeQuestStatus(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  const lower = trimmed.toLowerCase();
  if (trimmed === '已完成' || lower === 'completed' || lower === 'complete' || lower === 'done') {
    return '已完成';
  }
  if (trimmed === '已失败' || lower === 'failed' || lower === 'fail') {
    return '已失败';
  }
  if (
    trimmed === '已放弃' ||
    trimmed === '已取消' ||
    lower === 'abandoned' ||
    lower === 'cancelled' ||
    lower === 'canceled'
  ) {
    return '已放弃';
  }
  if (
    trimmed === '进行中' ||
    lower === 'in_progress' ||
    lower === 'active' ||
    lower === 'ongoing'
  ) {
    return '进行中';
  }
  return trimmed;
}

function extractQuestExpectedStatus(marker: QuestUpdateRequestMarker): string | undefined {
  const fromAttr = normalizeQuestStatus(marker.attributes.status);
  if (fromAttr) return fromAttr;
  const body = marker.bodyText?.trim() ?? '';
  if (!body) return undefined;
  if (/已完成|完成委托|委托完成|任务完成|已结单|结单|\bcompleted\b/i.test(body)) {
    return '已完成';
  }
  if (/已失败|任务失败|委托失败|\bfailed\b/i.test(body)) {
    return '已失败';
  }
  if (/已放弃|已取消|\babandoned\b|\bcancell?ed\b/i.test(body)) {
    return '已放弃';
  }
  if (/进行中|\bin_progress\b|\bactive\b/i.test(body)) {
    return '进行中';
  }
  return undefined;
}

function extractTransferRecipient(
  marker: ItemUpdateRequestMarker,
  owner: string,
  characters: readonly CharacterState[],
): string | undefined {
  const rawAttr = marker.attributes.to?.trim() || marker.attributes.recipient?.trim();
  if (rawAttr) {
    return normalizeOwnerName(rawAttr, characters);
  }
  const body = marker.bodyText?.trim() ?? '';
  if (!body) return undefined;
  const match = body.match(/(?:移交给|转交给|交给|交付给|转交|移交|予)\s*([^\s，。,.；;、：:]+)/);
  if (!match?.[1]) return undefined;
  const candidate = match[1].trim();
  try {
    const resolved = resolveCharacterByName(characters, candidate);
    if (resolved.name && resolved.name !== owner) {
      return resolved.name;
    }
  } catch {
    // 非已知角色名（如地名“药铺”）时不强行当作接收方，避免误伤
  }
  return undefined;
}

const MONEY_UNIT_PATTERN = '(?:枚|个|两|块)?\\s*(?:金币|帝冕币|银币|铜币|金|币)';
const NUM_TOKEN_PATTERN = '[+＋\\-－]?\\d+(?:\\.\\d+)?|[零〇一二两三四五六七八九十百千万]+';

const SPEND_MONEY_RE = new RegExp(
  `(?:支付|付出|扣除|扣款|花费|消费|交出|缴纳|赔付|赔偿|扣去|付了)[^0-9零〇一二两三四五六七八九十百千万，。；;\\n]*?(${NUM_TOKEN_PATTERN})\\s*${MONEY_UNIT_PATTERN}`,
  'g',
);
const RECEIVE_MONEY_RE = new RegExp(
  `(?:收到|收款|领到|领取|领款|实收|获得|获赠|拿到|得到|发给|发放|付给|付清|结清|结算|赚得|收入|报酬|酬金|赏金|奖金|佣金|尾款|定金|押金|退还|返还|进账)[^0-9+＋\\-－零〇一二两三四五六七八九十百千万，。；;\\n]*?(${NUM_TOKEN_PATTERN})\\s*${MONEY_UNIT_PATTERN}`,
  'g',
);
const BARE_MONEY_RE = new RegExp(
  `(${NUM_TOKEN_PATTERN})\\s*(?:枚|个|两|块)?\\s*(?:金币|帝冕币|银币|铜币)`,
  'g',
);
const SPEND_FP_RE = new RegExp(
  `(?:扣除|消耗|花费)[^0-9零〇一二两三四五六七八九十百千万，。；;\\n]*?(${NUM_TOKEN_PATTERN})\\s*(?:点)?\\s*(?:命运点|FP)`,
  'gi',
);
const GAIN_FP_RE = new RegExp(
  `(?:获得|奖励|增加|收到|领到|领取)[^0-9+＋\\-－零〇一二两三四五六七八九十百千万，。；;\\n]*?(${NUM_TOKEN_PATTERN})\\s*(?:点)?\\s*(?:命运点|FP)|(?:命运点|FP)\\s*([+＋\\-－]\\s*\\d+)`,
  'gi',
);

function hasCharUpdateRewardHint(marker: CharUpdateRequestMarker): boolean {
  if (
    marker.attributes.money ||
    marker.attributes.moneyDelta ||
    marker.attributes.fp ||
    marker.attributes.fpDelta
  ) {
    return true;
  }
  return CHAR_REWARD_HINT_RE.test(marker.bodyText ?? '');
}

function parseCharUpdateRewards(
  marker: CharUpdateRequestMarker,
  characters: readonly CharacterState[],
): DeliveryRewardRequirement[] {
  const requirements: DeliveryRewardRequirement[] = [];
  const payee = normalizeOwnerName(marker.attributes.target, characters);
  const rawText = marker.bodyText?.trim() ?? '';

  // 1. 优先读取结构化属性
  const moneyAttr = marker.attributes.moneyDelta ?? marker.attributes.money;
  let hasStructuredMoney = false;
  if (moneyAttr !== undefined) {
    const parsed = parseChineseOrArabicNumber(moneyAttr);
    if (parsed !== null && parsed !== 0) {
      requirements.push({ kind: 'money', payee, amount: parsed, rawText });
      hasStructuredMoney = true;
    }
  }

  const fpAttr = marker.attributes.fpDelta ?? marker.attributes.fp;
  let hasStructuredFp = false;
  if (fpAttr !== undefined) {
    const parsed = parseChineseOrArabicNumber(fpAttr);
    if (parsed !== null && parsed !== 0) {
      requirements.push({ kind: 'fp', payee: '', amount: parsed, rawText });
      hasStructuredFp = true;
    }
  }

  if (!rawText) return requirements;

  // 2. 若未提供结构化属性，按分句解析 bodyText 中的金钱/命运点要求
  const clauses = rawText
    .split(/[，,。；;\n]+/)
    .map((c) => c.trim())
    .filter(Boolean);

  if (!hasStructuredMoney) {
    let foundExplicitMoney = false;
    for (const clause of clauses) {
      let matchedInClause = false;

      SPEND_MONEY_RE.lastIndex = 0;
      for (const m of clause.matchAll(SPEND_MONEY_RE)) {
        const val = parseChineseOrArabicNumber(m[1]);
        if (val !== null && val !== 0) {
          requirements.push({ kind: 'money', payee, amount: -Math.abs(val), rawText: clause });
          matchedInClause = true;
          foundExplicitMoney = true;
        }
      }

      if (!matchedInClause) {
        RECEIVE_MONEY_RE.lastIndex = 0;
        for (const m of clause.matchAll(RECEIVE_MONEY_RE)) {
          const val = parseChineseOrArabicNumber(m[1]);
          if (val !== null && val !== 0) {
            requirements.push({ kind: 'money', payee, amount: val, rawText: clause });
            matchedInClause = true;
            foundExplicitMoney = true;
          }
        }
      }

      if (!matchedInClause) {
        BARE_MONEY_RE.lastIndex = 0;
        for (const m of clause.matchAll(BARE_MONEY_RE)) {
          const val = parseChineseOrArabicNumber(m[1]);
          if (val !== null && val !== 0) {
            requirements.push({ kind: 'money', payee, amount: val, rawText: clause });
            foundExplicitMoney = true;
          }
        }
      }
    }

    // 明确声明了报酬/收款但未写明具体数额时，至少要求存在正数金钱报酬补丁
    if (
      !foundExplicitMoney &&
      /金币|帝冕币|银币|铜币|报酬|酬金|赏金|收款|领款|奖金|佣金|尾款/.test(rawText)
    ) {
      requirements.push({ kind: 'money', payee, amount: undefined, rawText });
    }
  }

  if (!hasStructuredFp) {
    for (const clause of clauses) {
      let matchedFp = false;
      SPEND_FP_RE.lastIndex = 0;
      for (const m of clause.matchAll(SPEND_FP_RE)) {
        const val = parseChineseOrArabicNumber(m[1]);
        if (val !== null && val !== 0) {
          requirements.push({ kind: 'fp', payee: '', amount: -Math.abs(val), rawText: clause });
          matchedFp = true;
        }
      }
      if (!matchedFp) {
        GAIN_FP_RE.lastIndex = 0;
        for (const m of clause.matchAll(GAIN_FP_RE)) {
          const token = (m[1] ?? m[2] ?? '').replace(/\s+/g, '');
          const val = parseChineseOrArabicNumber(token);
          if (val !== null && val !== 0) {
            requirements.push({ kind: 'fp', payee: '', amount: val, rawText: clause });
          }
        }
      }
    }
  }

  return requirements;
}

const ENTITY_QUOTE_RE = /[「『“"《]([^」』”"》\n]+?)[」』”"》]/;
const ENTITY_LEADING_QUOTE_RE = /^[「『“"《]([^」』”"》\n]+?)[」』”"》](.*)$/;
const ENTITY_LABEL_PREFIX_RE =
  /^(?:名称|物品名|道具名|装备名|技能名|状态名|角色名|实体名)\s*[：:]\s*/;
const ENTITY_NAMED_CLAUSE_RE =
  /(?:名为|名称为|题为|称作|叫做)\s*[「『“"《]([^」』”"》\n]+?)[」』”"》]/;
const ENTITY_EXPLICIT_QTY_RE = /(?:^|[（(，,；;\s])数量\s*[：:]\s*([1-9]\d*)(?=$|[\s）)，,。；;])/;
const ENTITY_MULTIPLIER_HEAD_RE =
  /^\s*[×xX*]\s*([1-9]\d*)(?:\s*(?:个|份|张|枚|块|把|件|本|瓶|颗|株|道|封))?(?=$|[\s，,。；;：:（(—–-])/;
const ENTITY_MULTIPLIER_TAIL_RE =
  /^(.+?)\s*[×xX*]\s*([1-9]\d*)(?:\s*(?:个|份|张|枚|块|把|件|本|瓶|颗|株|道|封))?$/;
const ENTITY_COUNT_UNIT_TAIL_RE =
  /^(.+?)\s+([1-9]\d*)\s*(?:个|份|张|枚|块|把|件|本|瓶|颗|株|道|封)$/;
const ENTITY_LEAD_DELIM_RE = /(?:[：:（(，,。；;\n]|—|–|\s+-\s+)/;
const ENTITY_INTRO_LEAD_RE =
  /^(?:(?:为|给)[^\s，。]{1,12})?(?:生成|发放|颁发|开具|奖励|回执|道具|物品|装备|技能|状态|凭证|收据)$/;

const TRAILING_CJK_HEAD_NOUN_RE = /[\u4e00-\u9fff]{2}$/;

function isOuterQuoted(raw: string): boolean {
  return /^[「『“"《]([^」』”"》\n]+?)[」』”"》]$/.test(raw.trim());
}

function stripOuterQuotes(raw: string): string {
  const trimmed = raw.trim();
  const m = trimmed.match(/^[「『“"《]([^」』”"》\n]+?)[」』”"》]$/);
  return m ? m[1].trim() : trimmed;
}

/**
 * 描述性标题（无显式 name 属性）与实际生成名的原则性匹配：
 * - 完全相等直接通过（如 `药铺掌柜签发的交收回执` === `药铺掌柜签发的交收回执`）；
 * - 否则仅接受纯内部修饰语精简：长度 >= 2、保留前导标题右端至少 2 个汉字的核心名词（如 `回执`），
 *   且实际名称的每个字符均严格按从左到右顺序出现在前导标题中（如 `药铺[掌柜签发的]交收回执 -> 药铺交收回执`），
 *   确定性拒绝无关物品（如 `破旧木碗`）与跨机构同名后缀（如 `公会回执`）。
 */
function matchesDescriptiveEntityName(actualName: string, leadTitle: string): boolean {
  if (actualName === leadTitle) return true;
  const actualChars = Array.from(actualName);
  if (actualChars.length < 2) return false;
  const headMatch = leadTitle.match(TRAILING_CJK_HEAD_NOUN_RE);
  if (!headMatch) return false;
  if (!actualName.endsWith(headMatch[0])) return false;
  const leadChars = Array.from(leadTitle);
  let cursor = 0;
  for (const ch of actualChars) {
    const idx = leadChars.indexOf(ch, cursor);
    if (idx < 0) return false;
    cursor = idx + 1;
  }
  return true;
}

function matchesEntityName(actualName: string, req: DeliveryEntityRequirement): boolean {
  if (req.expectedName === undefined) return true;
  if (req.nameMatchMode === 'exact') {
    return actualName === req.expectedName;
  }
  return matchesDescriptiveEntityName(actualName, req.expectedName);
}

/**
 * 从 `<entity_gen_request>` 属性与正文中解析期望的实体身份（名称）与正整数数量：
 * - 显式属性 `name` / `target` / `characterName`（character 类型）要求精确匹配（`exact`）；
 * - 省略显式名称属性时，优先引号标题（`exact`），其次提取前导描述标题（`descriptive`）；
 * - 省略 `quantity` 属性且正文未显式声明数量时，默认期望数量为 `1`（避免误把描述句中的其他数字如“20 株银叶草”当回执数量）。
 */
function parseEntityGenExpectation(marker: EntityGenRequestMarker): {
  expectedName?: string;
  nameMatchMode: 'exact' | 'descriptive';
  expectedQuantity: number;
  invalidQuantityError?: string;
} {
  let expectedQuantity: number | undefined;
  let invalidQuantityError: string | undefined;

  const rawQtyAttr = marker.attributes.quantity;
  if (rawQtyAttr !== undefined && rawQtyAttr.trim() !== '') {
    const parsed = parsePositiveIntQuantity(rawQtyAttr);
    if (parsed === null) {
      invalidQuantityError = `entity_gen_request 的 quantity 必须为正整数，实际为 ${JSON.stringify(rawQtyAttr)}`;
    } else {
      expectedQuantity = parsed;
    }
  }

  const rawAttrName =
    marker.attributes.name?.trim() ||
    marker.attributes.target?.trim() ||
    (marker.attributes.entityType === 'character'
      ? marker.attributes.characterName?.trim()
      : undefined);

  let expectedName = rawAttrName ? stripOuterQuotes(rawAttrName) : undefined;
  let nameMatchMode: 'exact' | 'descriptive' = rawAttrName ? 'exact' : 'descriptive';
  const rawBody = marker.bodyText?.trim() ?? '';

  if (rawBody) {
    const cleaned = rawBody.replace(ENTITY_LABEL_PREFIX_RE, '').trim();

    if (!expectedName && cleaned) {
      const leadingQuote = cleaned.match(ENTITY_LEADING_QUOTE_RE);
      if (leadingQuote) {
        expectedName = leadingQuote[1].trim();
        nameMatchMode = 'exact';
        if (expectedQuantity === undefined) {
          const mul = leadingQuote[2].match(ENTITY_MULTIPLIER_HEAD_RE);
          if (mul) expectedQuantity = Number(mul[1]);
        }
      } else {
        const namedClause = cleaned.match(ENTITY_NAMED_CLAUSE_RE);
        if (namedClause) {
          expectedName = namedClause[1].trim();
          nameMatchMode = 'exact';
        } else {
          const delimMatch = cleaned.match(ENTITY_LEAD_DELIM_RE);
          const lead = (delimMatch ? cleaned.slice(0, delimMatch.index) : cleaned).trim();
          const rest = delimMatch
            ? cleaned.slice((delimMatch.index ?? 0) + delimMatch[0].length).trim()
            : '';

          const leadQuote = lead.match(ENTITY_QUOTE_RE);
          if (leadQuote) {
            expectedName = leadQuote[1].trim();
            nameMatchMode = 'exact';
            if (expectedQuantity === undefined && leadQuote.index !== undefined) {
              const afterQuote = lead.slice(leadQuote.index + leadQuote[0].length);
              const mul = afterQuote.match(ENTITY_MULTIPLIER_HEAD_RE);
              if (mul) expectedQuantity = Number(mul[1]);
            }
          } else if (
            rest &&
            ENTITY_INTRO_LEAD_RE.test(lead) &&
            ENTITY_LEADING_QUOTE_RE.test(rest)
          ) {
            const restQuote = rest.match(ENTITY_LEADING_QUOTE_RE);
            if (restQuote) {
              expectedName = restQuote[1].trim();
              nameMatchMode = 'exact';
              if (expectedQuantity === undefined) {
                const mul = restQuote[2].match(ENTITY_MULTIPLIER_HEAD_RE);
                if (mul) expectedQuantity = Number(mul[1]);
              }
            }
          } else if (lead) {
            const mulTail = lead.match(ENTITY_MULTIPLIER_TAIL_RE);
            if (mulTail) {
              expectedName = stripOuterQuotes(mulTail[1]);
              nameMatchMode = isOuterQuoted(mulTail[1]) ? 'exact' : 'descriptive';
              if (expectedQuantity === undefined) expectedQuantity = Number(mulTail[2]);
            } else {
              const unitTail = lead.match(ENTITY_COUNT_UNIT_TAIL_RE);
              if (unitTail) {
                expectedName = stripOuterQuotes(unitTail[1]);
                nameMatchMode = isOuterQuoted(unitTail[1]) ? 'exact' : 'descriptive';
                if (expectedQuantity === undefined) expectedQuantity = Number(unitTail[2]);
              } else {
                expectedName = stripOuterQuotes(lead);
                nameMatchMode = isOuterQuoted(lead) ? 'exact' : 'descriptive';
              }
            }
          }
        }
      }
    }

    if (expectedQuantity === undefined) {
      const explicitQty = rawBody.match(ENTITY_EXPLICIT_QTY_RE);
      if (explicitQty) {
        expectedQuantity = Number(explicitQty[1]);
      }
    }
  }

  return {
    ...(expectedName ? { expectedName } : {}),
    nameMatchMode,
    expectedQuantity: expectedQuantity ?? 1,
    ...(invalidQuantityError ? { invalidQuantityError } : {}),
  };
}

function classifyEntityPatchType(
  patch: StatePatch,
): EntityGenRequestMarker['attributes']['entityType'] | null {
  if (patch.op === 'add_skill') return 'skill';
  if (patch.op === 'add_status_effect') return 'status';
  if (patch.op === 'add_character') return 'character';
  if (patch.op === 'update_character') {
    const val = patch.value as { ascension?: unknown } | undefined;
    if (patch.metadata?.kind === 'ascension' || val?.ascension !== undefined) {
      return 'ascension';
    }
    return null;
  }
  if (patch.op === 'add_item') {
    if (patch.metadata?.kind === 'equipment') return 'equipment';
    if (patch.metadata?.kind === 'inventory') return 'item';
    const val = patch.value as { equippedSlot?: unknown; type?: unknown } | undefined;
    const hasSlot = typeof val?.equippedSlot === 'string' && val.equippedSlot.trim().length > 0;
    const isEquipType = typeof val?.type === 'string' && val.type.trim() === '装备';
    if (hasSlot || isEquipType) return 'equipment';
    return 'item';
  }
  return null;
}

function extractEntityPatchInfo(
  patch: StatePatch,
  characters: readonly CharacterState[],
): {
  entityType: EntityGenRequestMarker['attributes']['entityType'] | null;
  owner: string;
  name: string;
  quantity: number | null;
} {
  const entityType = classifyEntityPatchType(patch);
  const val = patch.value as Record<string, unknown> | undefined;

  if (entityType === 'item' || entityType === 'equipment') {
    const rawQty = val?.quantity;
    const quantity = rawQty === undefined ? 1 : parsePositiveIntQuantity(rawQty);
    return {
      entityType,
      owner: patchOwnerName(patch, characters),
      name: patchItemName(patch),
      quantity,
    };
  }
  if (entityType === 'skill') {
    return {
      entityType,
      owner: patchOwnerName(patch, characters),
      name: typeof val?.name === 'string' ? val.name.trim() : '',
      quantity: 1,
    };
  }
  if (entityType === 'status') {
    const ownerFromTarget = patchOwnerName(patch, characters);
    const ownerFromVal =
      typeof val?.owner === 'string' && val.owner.trim()
        ? normalizeOwnerName(val.owner, characters)
        : '';
    return {
      entityType,
      owner: ownerFromTarget || ownerFromVal,
      name: typeof val?.name === 'string' ? val.name.trim() : '',
      quantity: 1,
    };
  }
  if (entityType === 'character') {
    const nameFromVal = typeof val?.name === 'string' ? val.name.trim() : '';
    const nameFromTarget = characterKeyOfTarget(patch.target)?.trim() ?? '';
    return {
      entityType,
      owner: '',
      name: nameFromVal || nameFromTarget,
      quantity: 1,
    };
  }
  if (entityType === 'ascension') {
    const asc = val?.ascension as { deityPosition?: unknown } | undefined;
    return {
      entityType,
      owner: patchOwnerName(patch, characters),
      name: typeof asc?.deityPosition === 'string' ? asc.deityPosition.trim() : '',
      quantity: 1,
    };
  }
  return { entityType: null, owner: '', name: '', quantity: null };
}

/** 将某笔交付的全部调度器声明转为结构化核验要求 */
function extractDeliveryObligations(
  collector: DeliverySettlementCollector,
  deliveryId: string,
  characters: readonly CharacterState[],
): DeliveryObligations {
  const items: DeliveryItemRequirement[] = [];
  for (const d of collector.declaredItemUpdates) {
    if (d.deliveryId !== deliveryId || !d.validation.valid) continue;
    const op = d.validation.operation;
    if (op !== 'add' && op !== 'consume' && op !== 'transfer') continue;
    const owner = normalizeOwnerName(d.marker.attributes.owner, characters);
    const itemName = d.marker.attributes.target.trim();
    const quantity = d.validation.quantity ?? 1;
    const recipient =
      op === 'transfer' ? extractTransferRecipient(d.marker, owner, characters) : undefined;
    items.push({ operation: op, owner, itemName, quantity, ...(recipient ? { recipient } : {}) });
  }

  const rewards: DeliveryRewardRequirement[] = [];
  for (const d of collector.declaredCharUpdates) {
    if (d.deliveryId !== deliveryId) continue;
    rewards.push(...parseCharUpdateRewards(d.marker, characters));
  }

  const quests: DeliveryQuestRequirement[] = [];
  for (const d of collector.declaredQuestUpdates) {
    if (d.deliveryId !== deliveryId) continue;
    const opRaw = d.marker.attributes.operation?.trim().toLowerCase();
    const operation: 'upsert' | 'remove' = opRaw === 'remove' ? 'remove' : 'upsert';
    const name = d.marker.attributes.name?.trim() || undefined;
    const expectedStatus =
      operation === 'upsert' ? extractQuestExpectedStatus(d.marker) : undefined;
    quests.push({
      operation,
      ...(name ? { name } : {}),
      ...(expectedStatus ? { expectedStatus } : {}),
      rawText: d.marker.bodyText?.trim() ?? '',
    });
  }

  const entities: DeliveryEntityRequirement[] = [];
  for (const d of collector.declaredEntityGens) {
    if (d.deliveryId !== deliveryId) continue;
    const owner = d.marker.attributes.owner?.trim()
      ? normalizeOwnerName(d.marker.attributes.owner, characters)
      : undefined;
    const expectation = parseEntityGenExpectation(d.marker);
    entities.push({
      entityType: d.marker.attributes.entityType,
      ...(owner ? { owner } : {}),
      ...(expectation.expectedName ? { expectedName: expectation.expectedName } : {}),
      nameMatchMode: expectation.nameMatchMode,
      expectedQuantity: expectation.expectedQuantity,
      ...(expectation.invalidQuantityError
        ? { invalidQuantityError: expectation.invalidQuantityError }
        : {}),
      descriptionHint: d.marker.bodyText?.trim() ?? '',
    });
  }

  return { items, rewards, quests, entities };
}

function normalizeOwnerName(
  rawOwner: string | undefined,
  characters: readonly CharacterState[],
): string {
  const trimmed = rawOwner?.trim() ?? '';
  if (!trimmed) {
    return characters.find((c) => c.type === 'player')?.name ?? '';
  }
  try {
    return resolveCharacterByName(characters, trimmed).name;
  } catch {
    return trimmed;
  }
}

function patchOwnerName(patch: StatePatch, characters: readonly CharacterState[]): string {
  const key = characterKeyOfTarget(patch.target);
  if (!key) return '';
  return normalizeOwnerName(key, characters);
}

function patchItemName(patch: StatePatch): string {
  const val = patch.value as { name?: unknown } | undefined;
  return typeof val?.name === 'string' ? val.name.trim() : '';
}

function patchDeliveryId(patch: StatePatch): string | undefined {
  const raw = patch.metadata?.deliveryId;
  return typeof raw === 'string' && raw.trim().length > 0 ? raw.trim() : undefined;
}

function isMoneyReplacePatch(patch: StatePatch): boolean {
  if (patch.op !== 'update_character' || patch.metadata?.delta === true) return false;
  const val = patch.value as Record<string, unknown> | undefined;
  return (
    val !== null &&
    val !== undefined &&
    typeof val === 'object' &&
    Object.prototype.hasOwnProperty.call(val, 'money') &&
    val.money !== undefined
  );
}

function isMoneyDeltaPatch(patch: StatePatch): boolean {
  if (patch.op !== 'update_character' || patch.metadata?.delta !== true) return false;
  const val = patch.value as Record<string, unknown> | undefined;
  return typeof val?.money === 'number' && Number.isFinite(val.money) && val.money !== 0;
}

function patchMoneyDeltaAmount(patch: StatePatch): number | null {
  if (!isMoneyDeltaPatch(patch)) return null;
  return (patch.value as { money: number }).money;
}

function isPositiveMoneyDeltaPatch(patch: StatePatch): boolean {
  const amt = patchMoneyDeltaAmount(patch);
  return amt !== null && amt > 0;
}

function isFpReplacePatch(patch: StatePatch): boolean {
  return patch.op === 'set_variable' && patch.target === 'profile.fp';
}

function isFpDeltaPatch(patch: StatePatch): boolean {
  return (
    patch.op === 'delta_variable' &&
    patch.target === 'profile.fp' &&
    typeof patch.amount === 'number' &&
    Number.isFinite(patch.amount) &&
    patch.amount !== 0
  );
}

function isPositiveFpDeltaPatch(patch: StatePatch): boolean {
  return isFpDeltaPatch(patch) && (patch.amount as number) > 0;
}

function patchTransferRecipient(patch: StatePatch, characters: readonly CharacterState[]): string {
  if (patch.op !== 'transfer_item') return '';
  const rawTo = (patch.value as { to?: unknown } | undefined)?.to;
  if (typeof rawTo !== 'string' || !rawTo.trim()) return '';
  return normalizeOwnerName(rawTo, characters);
}

function patchItemQuantity(patch: StatePatch): number {
  const rawQty = (patch.value as { quantity?: unknown } | undefined)?.quantity;
  const parsed = parsePositiveIntQuantity(rawQty);
  return parsed ?? 1;
}

function isQuestCompletedPatch(patch: StatePatch): boolean {
  if (patch.op !== 'update_quest') return false;
  const status = String((patch.value as { status?: unknown } | undefined)?.status ?? '').trim();
  return status === '已完成' || status.toLowerCase() === 'completed';
}

function patchQuestName(patch: StatePatch): string {
  const fromValue = (patch.value as { name?: unknown } | undefined)?.name;
  if (typeof fromValue === 'string' && fromValue.trim()) return fromValue.trim();
  if (patch.target.startsWith('quests.')) return patch.target.slice('quests.'.length).trim();
  return '';
}

function isImplicitReceiptMarker(marker: EntityGenRequestMarker): boolean {
  if (marker.attributes.entityType !== 'item') return false;
  const source = (marker.attributes.source ?? '').trim().toLowerCase();
  if (source === 'reward' || source === 'receipt' || source === 'quest') return true;
  const hay = [marker.attributes.name, marker.attributes.target, marker.bodyText]
    .filter(Boolean)
    .join(' ');
  return RECEIPT_OR_REWARD_TEXT_RE.test(hay);
}

/**
 * 单回合交付收集器：由 `AgentOrchestrator.run()` 创建并挂在 `context.deliverySettlementCollector`。
 * - Stage 2 调度器记录标记声明并拦截带 `deliveryId` 的 `<json>` 补丁；
 * - `entity_gen` 侧链通过 `createStagingStateManager(deliveryId)` 把交付回执/奖励暂存进来而不提前写库；
 * - Stage 3 `vars_update` 收齐所有关联补丁后统一预演并原子提交。
 */
export class DeliverySettlementCollector {
  readonly saveId: string;
  readonly sourceTurnKey: string;

  readonly declaredItemUpdates: DeclaredItemUpdate[] = [];
  readonly declaredEntityGens: Array<{ marker: EntityGenRequestMarker; deliveryId: string }> = [];
  readonly declaredCharUpdates: Array<{ marker: CharUpdateRequestMarker; deliveryId: string }> = [];
  readonly declaredQuestUpdates: Array<{ marker: QuestUpdateRequestMarker; deliveryId: string }> =
    [];
  readonly heldDispatcherPatches = new Map<string, StatePatch[]>();
  readonly stagedEntityPatches = new Map<string, StatePatch[]>();
  readonly stageFailures = new Map<string, string[]>();
  readonly completedEntityDeliveries = new Set<string>();
  /** 非交付的 item_update_request 协议校验错误（单独上浮，不静默吞掉） */
  readonly standaloneValidationErrors: string[] = [];

  private implicitDeliveryId: string | null = null;
  private entityDeliveryMap = new WeakMap<EntityGenRequestMarker, string>();
  private dispatcherRecorded = false;

  constructor(saveId: string, sourceTurnKey: string) {
    this.saveId = saveId;
    this.sourceTurnKey = sourceTurnKey;
  }

  /**
   * Stage 2 记录调度器声明：
   * - 校验全部 `item_update_request`（尤其 `operation="add"` 正整数增量与 `modify` 禁带数量）；
   * - 识别显式 `deliveryId` 与隐式单交付回执；
   * - 返回无需暂存的独立 dispatcher `<json>` 补丁，带 `deliveryId` 的留待 Stage 3 原子结算。
   */
  recordDispatcherDeclarations(input: {
    dispatcherPatches?: StatePatch[];
    itemUpdateMarkers?: ItemUpdateRequestMarker[];
    charUpdateMarkers?: CharUpdateRequestMarker[];
    entityGenMarkers?: EntityGenRequestMarker[];
    questUpdateMarkers?: QuestUpdateRequestMarker[];
  }): { independentDispatcherPatches: StatePatch[] } {
    this.dispatcherRecorded = true;
    const itemMarkers = input.itemUpdateMarkers ?? [];
    const charMarkers = input.charUpdateMarkers ?? [];
    const entityMarkers = input.entityGenMarkers ?? [];
    const questMarkers = input.questUpdateMarkers ?? [];

    // 判断是否只有一个显式 deliveryId，便于给同轮未标注 deliveryId 的回执做关联
    const explicitIds = new Set<string>();
    for (const m of itemMarkers)
      if (m.attributes.deliveryId) explicitIds.add(m.attributes.deliveryId);
    for (const m of charMarkers)
      if (m.attributes.deliveryId) explicitIds.add(m.attributes.deliveryId);
    for (const m of entityMarkers)
      if (m.attributes.deliveryId) explicitIds.add(m.attributes.deliveryId);
    for (const m of questMarkers)
      if (m.attributes.deliveryId) explicitIds.add(m.attributes.deliveryId);
    for (const p of input.dispatcherPatches ?? []) {
      const id = patchDeliveryId(p);
      if (id) explicitIds.add(id);
    }

    const singleExplicitId = explicitIds.size === 1 ? [...explicitIds][0] : undefined;
    const hasConsumeOrTransfer = itemMarkers.some((m) => {
      const op = m.attributes.operation.trim();
      return op === 'consume' || op === 'transfer';
    });
    const hasQuestOrRewardHint =
      questMarkers.length > 0 ||
      charMarkers.some((m) => /金币|报酬|酬金|赏金|收款|交付|回执/.test(m.bodyText ?? ''));

    if (explicitIds.size === 0 && hasConsumeOrTransfer && hasQuestOrRewardHint) {
      const questPart = questMarkers
        .map((m) => m.attributes.name?.trim())
        .filter((n): n is string => !!n)
        .sort()
        .join('+');
      const itemPart = itemMarkers
        .filter(
          (m) => m.attributes.operation === 'consume' || m.attributes.operation === 'transfer',
        )
        .map((m) => m.attributes.target.trim())
        .filter(Boolean)
        .sort()
        .join('+');
      this.implicitDeliveryId = `${IMPLICIT_DELIVERY_ID_PREFIX}:${questPart || itemPart || 'turn'}`;
    }

    const fallbackDeliveryId = singleExplicitId ?? this.implicitDeliveryId ?? undefined;

    for (const marker of itemMarkers) {
      const validation = validateItemUpdateRequestMarker(marker);
      const op = marker.attributes.operation.trim();
      const deliveryId =
        marker.attributes.deliveryId ||
        (fallbackDeliveryId && (op === 'add' || op === 'consume' || op === 'transfer')
          ? fallbackDeliveryId
          : undefined);
      this.declaredItemUpdates.push({ marker, validation, deliveryId });
      if (!validation.valid && validation.error) {
        if (deliveryId) {
          this.recordStageFailure(deliveryId, 'request_dispatcher', validation.error);
        } else {
          this.standaloneValidationErrors.push(validation.error);
        }
      }
    }

    for (const marker of charMarkers) {
      const deliveryId =
        marker.attributes.deliveryId ||
        (this.implicitDeliveryId && hasCharUpdateRewardHint(marker)
          ? this.implicitDeliveryId
          : undefined);
      if (deliveryId) {
        this.declaredCharUpdates.push({ marker, deliveryId });
      }
    }

    for (const marker of questMarkers) {
      const deliveryId = marker.attributes.deliveryId || fallbackDeliveryId;
      if (deliveryId) {
        this.declaredQuestUpdates.push({ marker, deliveryId });
      }
    }

    for (const marker of entityMarkers) {
      const linkedDeliveryId =
        marker.attributes.deliveryId ||
        (isImplicitReceiptMarker(marker) ? fallbackDeliveryId : undefined);
      if (linkedDeliveryId) {
        this.declaredEntityGens.push({ marker, deliveryId: linkedDeliveryId });
        this.entityDeliveryMap.set(marker, linkedDeliveryId);
      }
    }

    const independentDispatcherPatches: StatePatch[] = [];
    for (const patch of input.dispatcherPatches ?? []) {
      const dId = patchDeliveryId(patch);
      if (dId) {
        const list = this.heldDispatcherPatches.get(dId) ?? [];
        list.push(patch);
        this.heldDispatcherPatches.set(dId, list);
      } else {
        independentDispatcherPatches.push(patch);
      }
    }

    return { independentDispatcherPatches };
  }

  /** 判断某个 entity_gen_request 是否归属某笔交付 */
  resolveEntityGenDeliveryId(marker: EntityGenRequestMarker): string | undefined {
    return marker.attributes.deliveryId || this.entityDeliveryMap.get(marker);
  }

  /**
   * 拆分 `entityGenMarkers`：
   * - `independent`：走原有 entity_gen 即时提交路径；
   * - `byDelivery`：按 `deliveryId` 分组，由调用方传入 `createStagingStateManager(deliveryId)` 暂存。
   */
  splitEntityGenMarkersForDelivery(markers: readonly EntityGenRequestMarker[]): {
    independent: EntityGenRequestMarker[];
    byDelivery: Map<string, EntityGenRequestMarker[]>;
  } {
    const independent: EntityGenRequestMarker[] = [];
    const byDelivery = new Map<string, EntityGenRequestMarker[]>();
    for (const marker of markers) {
      const deliveryId = this.resolveEntityGenDeliveryId(marker);
      if (!deliveryId) {
        independent.push(marker);
        continue;
      }
      const list = byDelivery.get(deliveryId) ?? [];
      list.push(marker);
      byDelivery.set(deliveryId, list);
    }
    return { independent, byDelivery };
  }

  /**
   * 为 `runEntityGenChain` 构造暂存 `stateManager` 适配器（不直接写库，而是把补丁收进交付袋）。
   */
  createStagingStateManager(deliveryId: string): DeliveryStagingStateManager {
    return {
      commitDomainCommand: async (patches: StatePatch[]) => {
        this.stageEntityPatches(deliveryId, patches);
      },
    };
  }

  /** 暂存来自 entity_gen 侧链的交付补丁（统一附带 deliveryId 与 source='entity_gen'） */
  stageEntityPatches(deliveryId: string, patches: readonly StatePatch[]): void {
    const list = this.stagedEntityPatches.get(deliveryId) ?? [];
    for (const patch of patches) {
      list.push({
        ...patch,
        metadata: {
          ...(patch.metadata ?? {}),
          source: patch.metadata?.source ?? 'entity_gen',
          deliveryId,
        },
      });
    }
    this.stagedEntityPatches.set(deliveryId, list);
  }

  /** 标记某笔交付的 entity_gen 阶段已完成 */
  markEntityGenCompleted(deliveryId: string): void {
    this.completedEntityDeliveries.add(deliveryId);
  }

  /** 记录某笔交付在调度/实体生成/状态更新任一阶段的失败原因 */
  recordStageFailure(
    deliveryId: string,
    stage: 'request_dispatcher' | 'entity_gen' | 'vars_update',
    error: string,
  ): void {
    const list = this.stageFailures.get(deliveryId) ?? [];
    list.push(`[${stage}] ${error}`);
    this.stageFailures.set(deliveryId, list);
  }

  /** 读取本轮通过隐式交付识别出的默认 deliveryId（若无则为 null） */
  getImplicitDeliveryId(): string | null {
    return this.implicitDeliveryId;
  }

  /** 本回合是否已经过 Stage 2 调度器声明记录 */
  hasDispatcherDeclarations(): boolean {
    return this.dispatcherRecorded;
  }

  /**
   * 获取调度器权威声明的全部 deliveryId 集合。
   * 当未经 Stage 2 直接由单测构造 collector 暂存补丁时，允许已暂存/失败的 ID 作为基线。
   */
  getDeclaredDeliveryIds(): Set<string> {
    const ids = new Set<string>();
    for (const d of this.declaredItemUpdates) if (d.deliveryId) ids.add(d.deliveryId);
    for (const d of this.declaredCharUpdates) ids.add(d.deliveryId);
    for (const d of this.declaredEntityGens) ids.add(d.deliveryId);
    for (const d of this.declaredQuestUpdates) ids.add(d.deliveryId);
    for (const id of this.heldDispatcherPatches.keys()) ids.add(id);
    if (!this.dispatcherRecorded) {
      for (const id of this.stagedEntityPatches.keys()) ids.add(id);
      for (const id of this.stageFailures.keys()) ids.add(id);
    }
    return ids;
  }
}

// ========== 交付计划构建（关联、排序、去重防双入库、完整性检查） ==========

export interface DeliveryBundlePlan {
  deliveryId: string;
  patches: StatePatch[];
  questNames: string[];
  itemNames: string[];
  receiptNames: string[];
  /** 在提交前即已判定的阻断错误（如回执生成失败、缺少必需扣货、非法数量、未声明交付 ID） */
  preflightErrors: string[];
  /** 传入锁内提交事务的结构化预期净变更契约（按本笔开始时的实际状态复核） */
  netContract?: DeliveryNetContract;
}

export interface DeliverySettlementPlan {
  bundles: DeliveryBundlePlan[];
  independentPatches: StatePatch[];
  /** 跨阶段重复入库或非交付校验问题的告警 */
  warnings: string[];
}

interface IndexedPatch {
  patch: StatePatch;
  index: number;
  origin: 'dispatcher' | 'vars' | 'status' | 'quest' | 'entity_gen';
}

function canonicalPhaseOrder(entry: IndexedPatch): number {
  const { patch, origin } = entry;
  // 0. 同回合显式采集/入库增量（vars_update characters.add.inventory -> add_item）
  if (patch.op === 'add_item' && origin === 'vars') return 0;
  // 1. 扣货 / 转移（remove_item / transfer_item）
  if (patch.op === 'remove_item' || patch.op === 'transfer_item') return 1;
  // 2. 金钱 / 命运点 / 好感等结算变动（全部 delta 排在无 order 的绝对 replace 之前）
  if (
    isMoneyDeltaPatch(patch) ||
    isFpDeltaPatch(patch) ||
    patch.op === 'set_affection' ||
    patch.op === 'delta_affection'
  ) {
    return 2;
  }
  // 3. entity_gen 产出的回执 / 奖励实体
  if (origin === 'entity_gen') return 3;
  // 4. 任务状态推进/完成
  if (patch.op === 'update_quest' || patch.op === 'remove_quest') return 4;
  // 5. 其余交付关联补丁（如 modify 描述、交付变量等）
  return 5;
}

function sortDeliveryEntries(entries: IndexedPatch[]): IndexedPatch[] {
  return [...entries].sort((a, b) => {
    const ordA =
      typeof a.patch.metadata?.order === 'number' && Number.isFinite(a.patch.metadata.order)
        ? a.patch.metadata.order
        : undefined;
    const ordB =
      typeof b.patch.metadata?.order === 'number' && Number.isFinite(b.patch.metadata.order)
        ? b.patch.metadata.order
        : undefined;
    if (ordA !== undefined && ordB !== undefined && ordA !== ordB) return ordA - ordB;
    if (ordA !== undefined && ordB === undefined) return -1;
    if (ordA === undefined && ordB !== undefined) return 1;
    const phaseDiff = canonicalPhaseOrder(a) - canonicalPhaseOrder(b);
    if (phaseDiff !== 0) return phaseDiff;
    return a.index - b.index;
  });
}

interface QuestWriteSummary {
  name: string;
  operations: Set<'upsert' | 'remove'>;
  explicitStatuses: string[];
  finalOp: 'upsert' | 'remove';
  finalStatus?: string;
}

/** 按实际执行顺序聚合同一交付组内的全部任务写入，推导终态并收集冲突信息 */
function analyzeQuestWrites(patches: readonly StatePatch[]): Map<string, QuestWriteSummary> {
  const byName = new Map<string, QuestWriteSummary>();
  for (const patch of patches) {
    if (patch.op !== 'update_quest' && patch.op !== 'remove_quest') continue;
    const operation: 'upsert' | 'remove' = patch.op === 'remove_quest' ? 'remove' : 'upsert';
    const name = patchQuestName(patch);
    const status =
      operation === 'upsert'
        ? normalizeQuestStatus((patch.value as { status?: unknown } | undefined)?.status)
        : undefined;

    let summary = byName.get(name);
    if (!summary) {
      summary = {
        name,
        operations: new Set([operation]),
        explicitStatuses: [],
        finalOp: operation,
        finalStatus: status,
      };
      byName.set(name, summary);
    } else {
      summary.operations.add(operation);
      summary.finalOp = operation;
      if (operation === 'remove') {
        summary.finalStatus = undefined;
      } else if (status !== undefined) {
        summary.finalStatus = status;
      }
    }

    if (
      operation === 'upsert' &&
      status !== undefined &&
      !summary.explicitStatuses.includes(status)
    ) {
      summary.explicitStatuses.push(status);
    }
  }
  return byName;
}

/** 检出同一任务在单笔交付内的相互矛盾写入（upsert/remove 冲突或多重矛盾状态） */
function verifyQuestWriteContradictions(
  deliveryId: string,
  patches: readonly StatePatch[],
  precomputed?: Map<string, QuestWriteSummary>,
): string[] {
  const errors: string[] = [];
  const byName = precomputed ?? analyzeQuestWrites(patches);
  for (const [name, summary] of byName) {
    const label = name ? `「${name}」` : '（未命名）';
    if (summary.operations.has('upsert') && summary.operations.has('remove')) {
      errors.push(
        `交付「${deliveryId}」任务${label}存在相互矛盾的操作写入（同时包含 upsert 与 remove）`,
      );
    }
    if (summary.explicitStatuses.length > 1) {
      errors.push(
        `交付「${deliveryId}」任务${label}存在相互矛盾的状态写入（${summary.explicitStatuses.join(' → ')}）`,
      );
    }
  }
  return errors;
}

type DeliveryProfileSnapshot = Pick<SaveProfile, 'fp' | 'quests'> & {
  fpHistory?: SaveProfile['fpHistory'];
};

function cloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function tryResolveCharacter(
  characters: readonly CharacterState[],
  key: string,
): CharacterState | undefined {
  try {
    return resolveCharacterByName(characters, key);
  } catch {
    return undefined;
  }
}

function inventoryItemQty(char: CharacterState, itemName: string): number {
  let total = 0;
  for (const item of char.inventory ?? []) {
    if (item.name === itemName) total += item.quantity;
  }
  return total;
}

/**
 * 核对单笔交付执行前后 `(beforeCharacters, beforeProfile) -> (afterCharacters, afterProfile)`
 * 是否严格满足结构化预期净变更契约（用于规划预演、锁内提交前预演与锁内提交后权威复核）。
 */
export function verifyDeliveryNetContract(input: {
  deliveryId: string;
  contract: DeliveryNetContract;
  patches: readonly StatePatch[];
  beforeCharacters: readonly CharacterState[];
  afterCharacters: readonly CharacterState[];
  beforeProfile: DeliveryProfileSnapshot;
  afterProfile: DeliveryProfileSnapshot;
  skipQuestChecks?: boolean;
}): string[] {
  const {
    deliveryId,
    contract,
    patches,
    beforeCharacters,
    afterCharacters,
    beforeProfile,
    afterProfile,
  } = input;
  const errors: string[] = [];

  // 0) 任务矛盾写入检查
  const questWritesByName = analyzeQuestWrites(patches);
  if (!input.skipQuestChecks && contract.forbidQuestContradictions) {
    errors.push(...verifyQuestWriteContradictions(deliveryId, patches, questWritesByName));
  }

  // 统计补丁触及的金钱收款方与 FP 补丁（用于区分「缺少必需补丁」与「金额不符」）
  const touchedMoneyPayees = new Set<string>();
  const touchedItemKeys = new Map<string, { owner: string; itemName: string }>();
  let hasFpPatch = false;
  for (const patch of patches) {
    if (isMoneyDeltaPatch(patch) || isMoneyReplacePatch(patch)) {
      const payee = patchOwnerName(patch, beforeCharacters);
      if (payee) touchedMoneyPayees.add(payee);
    }
    if (isFpDeltaPatch(patch) || isFpReplacePatch(patch)) {
      hasFpPatch = true;
    }
    if (patch.op === 'add_item' || patch.op === 'remove_item' || patch.op === 'transfer_item') {
      const owner = patchOwnerName(patch, beforeCharacters);
      const itemName = patchItemName(patch);
      if (owner && itemName) {
        touchedItemKeys.set(`${owner}::${itemName}`, { owner, itemName });
      }
      if (patch.op === 'transfer_item') {
        const recipient = patchTransferRecipient(patch, beforeCharacters);
        if (recipient && itemName) {
          touchedItemKeys.set(`${recipient}::${itemName}`, { owner: recipient, itemName });
        }
      }
    }
  }

  // 1) 金钱终态净守恒
  const moneyReqByPayee = new Map<
    string,
    { explicitSum: number; hasExplicit: boolean; hasWildcard: boolean }
  >();
  for (const req of contract.moneyDeltas) {
    const cur = moneyReqByPayee.get(req.payee) ?? {
      explicitSum: 0,
      hasExplicit: false,
      hasWildcard: false,
    };
    if (req.expectedDelta !== undefined) {
      cur.explicitSum += req.expectedDelta;
      cur.hasExplicit = true;
    } else if (req.requirePositive) {
      cur.hasWildcard = true;
    }
    moneyReqByPayee.set(req.payee, cur);
  }

  const allMoneyPayees = new Set<string>([...moneyReqByPayee.keys(), ...touchedMoneyPayees]);
  if (contract.strict) {
    for (const ch of beforeCharacters) {
      if (ch.name) allMoneyPayees.add(ch.name);
    }
  }

  for (const payee of allMoneyPayees) {
    const req = moneyReqByPayee.get(payee);
    const hasMoneyPatch = touchedMoneyPayees.has(payee);
    const beforeChar = tryResolveCharacter(beforeCharacters, payee);
    const afterChar = tryResolveCharacter(afterCharacters, payee);
    const moneyChanged =
      beforeChar !== undefined && afterChar !== undefined && afterChar.money !== beforeChar.money;

    if (req?.hasExplicit && !hasMoneyPatch && !moneyChanged && req.explicitSum !== 0) {
      const sign = req.explicitSum > 0 ? '+' : '';
      errors.push(
        `交付「${deliveryId}」缺少必需的报酬变更：${payee} 声明 ${sign}${req.explicitSum} 金币`,
      );
      continue;
    }
    if (req?.hasWildcard && !req.hasExplicit && !hasMoneyPatch && !moneyChanged) {
      errors.push(`交付「${deliveryId}」缺少必需的报酬变更：${payee}`);
      continue;
    }
    if (!beforeChar || !afterChar) {
      if (req) {
        errors.push(`交付「${deliveryId}」收款角色「${payee}」不存在`);
      }
      continue;
    }
    const actualNetDelta = afterChar.money - beforeChar.money;
    if (req?.hasExplicit) {
      if (actualNetDelta !== req.explicitSum) {
        const expSign = req.explicitSum > 0 ? '+' : '';
        const actSign = actualNetDelta > 0 ? '+' : '';
        errors.push(
          `交付「${deliveryId}」报酬金额不符：${payee} 声明净变动 ${expSign}${req.explicitSum} 金币，实际终态净变动 ${actSign}${actualNetDelta} 金币（执行前 ${beforeChar.money} → 终态 ${afterChar.money}）`,
        );
      }
    } else if (req?.hasWildcard) {
      if (actualNetDelta <= 0) {
        errors.push(
          `交付「${deliveryId}」缺少必需的报酬变更：${payee} 终态净变动为 ${actualNetDelta} 金币`,
        );
      }
    } else if (contract.strict && actualNetDelta !== 0) {
      const actSign = actualNetDelta > 0 ? '+' : '';
      errors.push(
        `交付「${deliveryId}」报酬金额不符（包含未声明金钱终态变动）：${payee} 预期净变动 0 金币，实际终态净变动 ${actSign}${actualNetDelta} 金币（执行前 ${beforeChar.money} → 终态 ${afterChar.money}）`,
      );
    }
  }

  // 2) 命运点（FP）终态净守恒
  const beforeFp = Number.isFinite(beforeProfile.fp) ? beforeProfile.fp : 0;
  const afterFp = Number.isFinite(afterProfile.fp) ? afterProfile.fp : 0;
  const actualFpDelta = afterFp - beforeFp;
  if (contract.fpDelta?.expectedDelta !== undefined) {
    if (!hasFpPatch && actualFpDelta === 0 && contract.fpDelta.expectedDelta !== 0) {
      const sign = contract.fpDelta.expectedDelta > 0 ? '+' : '';
      errors.push(
        `交付「${deliveryId}」缺少必需的命运点变更：声明 ${sign}${contract.fpDelta.expectedDelta}`,
      );
    } else if (actualFpDelta !== contract.fpDelta.expectedDelta) {
      errors.push(
        `交付「${deliveryId}」命运点变动不符：声明净变动 ${contract.fpDelta.expectedDelta}，实际终态净变动 ${actualFpDelta}（执行前 ${beforeFp} → 终态 ${afterFp}）`,
      );
    }
  } else if (contract.fpDelta?.requirePositive) {
    if ((!hasFpPatch && actualFpDelta === 0) || actualFpDelta <= 0) {
      errors.push(`交付「${deliveryId}」缺少必需的命运点奖励变更`);
    }
  } else if (contract.strict && actualFpDelta !== 0) {
    errors.push(`交付「${deliveryId}」包含未声明的命运点终态变动：实际净变动 ${actualFpDelta}`);
  }

  // 3) 物品与回执/装备精确净终态守恒（afterQty - beforeQty === expectedDelta）
  const expectedItemNetByKey = new Map<
    string,
    { owner: string; itemName: string; expectedDelta: number; isReceiptOrReward: boolean }
  >();
  for (const item of contract.itemDeltas) {
    const key = `${item.owner}::${item.itemName}`;
    const cur = expectedItemNetByKey.get(key) ?? {
      owner: item.owner,
      itemName: item.itemName,
      expectedDelta: 0,
      isReceiptOrReward: false,
    };
    cur.expectedDelta += item.expectedDelta;
    if (item.isReceiptOrReward) cur.isReceiptOrReward = true;
    expectedItemNetByKey.set(key, cur);
  }

  const allItemKeys = new Map<string, { owner: string; itemName: string }>();
  for (const [k, v] of expectedItemNetByKey) {
    allItemKeys.set(k, { owner: v.owner, itemName: v.itemName });
  }
  for (const [k, v] of touchedItemKeys) {
    if (!allItemKeys.has(k)) allItemKeys.set(k, v);
  }
  if (contract.strict) {
    for (const beforeChar of beforeCharacters) {
      const afterChar = tryResolveCharacter(afterCharacters, beforeChar.name);
      if (!afterChar) continue;
      for (const item of beforeChar.inventory ?? []) {
        const k = `${beforeChar.name}::${item.name}`;
        if (!allItemKeys.has(k))
          allItemKeys.set(k, { owner: beforeChar.name, itemName: item.name });
      }
      for (const item of afterChar.inventory ?? []) {
        const k = `${beforeChar.name}::${item.name}`;
        if (!allItemKeys.has(k))
          allItemKeys.set(k, { owner: beforeChar.name, itemName: item.name });
      }
    }
  }

  for (const [key, meta] of allItemKeys) {
    const expectedEntry = expectedItemNetByKey.get(key);
    const expectedNet = expectedEntry?.expectedDelta ?? 0;
    const beforeChar = tryResolveCharacter(beforeCharacters, meta.owner);
    const afterChar = tryResolveCharacter(afterCharacters, meta.owner);
    if (!beforeChar && !afterChar) continue;
    const beforeQty = beforeChar ? inventoryItemQty(beforeChar, meta.itemName) : 0;
    const afterQty = afterChar ? inventoryItemQty(afterChar, meta.itemName) : 0;
    const actualDelta = afterQty - beforeQty;
    if (actualDelta !== expectedNet) {
      if (expectedEntry?.isReceiptOrReward) {
        errors.push(
          `交付「${deliveryId}」关联的回执/奖励实体「${meta.itemName}」（${meta.owner}）终态净变动不符：预期净变动 ${expectedNet}，实际终态净变动 ${actualDelta}`,
        );
      } else if (contract.strict || expectedEntry) {
        errors.push(
          `交付「${deliveryId}」物品「${meta.itemName}」（${meta.owner}）终态净变动不符：声明净变动 ${expectedNet}，实际终态净变动 ${actualDelta}`,
        );
      }
    }
  }

  // 4) 非物品类生成实体终态存在性核验
  for (const entity of contract.expectedEntities) {
    if (entity.entityType === 'skill' && entity.owner) {
      const afterChar = tryResolveCharacter(afterCharacters, entity.owner);
      if (afterChar && !afterChar.skills.some((s) => s.name === entity.name)) {
        errors.push(
          `交付「${deliveryId}」关联的回执/奖励技能「${entity.name}」在终态中被撤回或缺失`,
        );
      }
    } else if (entity.entityType === 'status' && entity.owner) {
      const afterChar = tryResolveCharacter(afterCharacters, entity.owner);
      if (afterChar && !afterChar.statusEffects.some((s) => s.name === entity.name)) {
        errors.push(
          `交付「${deliveryId}」关联的回执/奖励状态「${entity.name}」在终态中被撤回或缺失`,
        );
      }
    } else if (entity.entityType === 'character') {
      const existsAfter = afterCharacters.some((c) => c.name === entity.name);
      if (!existsAfter) {
        errors.push(`交付「${deliveryId}」关联的回执/奖励角色「${entity.name}」在终态中被移除`);
      }
    } else if (entity.entityType === 'ascension' && entity.owner) {
      const afterChar = tryResolveCharacter(afterCharacters, entity.owner);
      if (afterChar) {
        const actualPos = afterChar.ascension?.deityPosition?.trim() ?? '';
        if (!afterChar.ascension || (entity.name && actualPos !== entity.name)) {
          errors.push(
            `交付「${deliveryId}」关联的登神实体「${entity.name || '未命名'}」在终态中缺失或被覆盖`,
          );
        }
      }
    }
  }

  // 5) 任务终态与未声明任务变更核验
  if (!input.skipQuestChecks) {
    const claimedQuestNames = new Set<string>(contract.allowedQuestNames);
    const beforeQuests = beforeProfile.quests ?? {};
    const afterQuests = afterProfile.quests ?? {};

    for (const req of contract.questExpectations) {
      let targetName = req.name;
      if (!targetName) {
        for (const candidate of questWritesByName.values()) {
          if (candidate.finalOp === req.operation && !claimedQuestNames.has(candidate.name)) {
            targetName = candidate.name;
            break;
          }
        }
      }
      if (!targetName) {
        const statusLabel = req.expectedStatus ? ` → ${req.expectedStatus}` : '';
        errors.push(`交付「${deliveryId}」缺少必需的任务更新：(${req.operation}${statusLabel})`);
        continue;
      }
      claimedQuestNames.add(targetName);
      const summary = questWritesByName.get(targetName);
      if (!summary) {
        const statusLabel = req.expectedStatus ? ` → ${req.expectedStatus}` : '';
        errors.push(
          `交付「${deliveryId}」缺少必需的任务更新：「${targetName}」(${req.operation}${statusLabel})`,
        );
        continue;
      }
      const afterQuest = afterQuests[targetName];
      if (req.operation === 'remove') {
        if (summary.finalOp !== 'remove' || afterQuest !== undefined) {
          errors.push(
            `交付「${deliveryId}」任务「${targetName}」最终操作不符：声明删除(remove)，实际终态仍存在或为 ${summary.finalOp}`,
          );
        }
      } else {
        if (summary.finalOp !== 'upsert' || !afterQuest) {
          errors.push(
            `交付「${deliveryId}」任务「${targetName}」最终状态不符：声明更新(upsert)，实际终态被删除或缺失`,
          );
        } else if (req.expectedStatus) {
          const actualStatus = normalizeQuestStatus(afterQuest.status);
          if (actualStatus !== req.expectedStatus) {
            errors.push(
              `交付「${deliveryId}」任务「${targetName}」最终目标状态不符：声明「${req.expectedStatus}」，实际最终为「${actualStatus ?? '未指定'}」`,
            );
          }
        }
      }
    }

    if (contract.strict) {
      const checkedNames = new Set<string>([
        ...questWritesByName.keys(),
        ...Object.keys(beforeQuests),
        ...Object.keys(afterQuests),
      ]);
      for (const qName of checkedNames) {
        if (claimedQuestNames.has(qName)) continue;
        const touchedByPatch = questWritesByName.has(qName);
        const stateChanged =
          JSON.stringify(beforeQuests[qName] ?? null) !==
          JSON.stringify(afterQuests[qName] ?? null);
        if (touchedByPatch || stateChanged) {
          errors.push(`交付「${deliveryId}」包含未声明的任务变更：任务「${qName || '未命名'}」`);
        }
      }
    }
  }

  return errors;
}

interface DeliveryRehearsalWithProfileResult {
  ok: boolean;
  rehearsalOk: boolean;
  errors: string[];
  afterCharacters?: CharacterState[];
  afterProfile?: DeliveryProfileSnapshot;
}

/**
 * 纯内存顺序预演一笔交付（角色补丁 + FP + 任务），并在提供 `contract` 时核验终态净变更契约。
 * 供锁内提交前复核与规划阶段顺序演进共用，绝不修改入参快照。
 */
export function rehearseAndVerifyDeliveryBundle(input: {
  deliveryId: string;
  patches: readonly StatePatch[];
  beforeCharacters: readonly CharacterState[];
  beforeProfile: DeliveryProfileSnapshot;
  contract?: DeliveryNetContract;
  skipQuestChecks?: boolean;
}): DeliveryRehearsalWithProfileResult {
  const { deliveryId, patches, beforeCharacters, beforeProfile, contract, skipQuestChecks } = input;
  const rehearsal = new PatchRehearsal(beforeCharacters);
  const simulatedProfile: DeliveryProfileSnapshot = {
    fp: Number.isFinite(beforeProfile.fp) ? beforeProfile.fp : 0,
    quests: cloneJson(beforeProfile.quests ?? {}),
    fpHistory: [],
  };
  const addedCharacters: CharacterState[] = [];
  const removedCharacterNames = new Set<string>();

  for (const patch of patches) {
    try {
      validateStatePatch(patch);
      if (patch.op === 'add_item' || patch.op === 'remove_item' || patch.op === 'transfer_item') {
        const rawQty = (patch.value as { quantity?: unknown } | undefined)?.quantity;
        if (rawQty !== undefined && parsePositiveIntQuantity(rawQty) === null) {
          throw new Error(`${patch.op} 的 quantity 必须为正整数，实际为 ${JSON.stringify(rawQty)}`);
        }
      }
      if (patch.op === 'delta_variable' && patch.target === 'profile.fp') {
        reduceFatePointPatch(simulatedProfile, patch, { clampSpend: false });
      } else if (patch.op === 'set_variable' && patch.target === 'profile.fp') {
        if (typeof patch.value !== 'number' || !Number.isFinite(patch.value)) {
          throw new Error(`profile.fp 的值必须是有限数字，实际为 ${JSON.stringify(patch.value)}`);
        }
        simulatedProfile.fp = patch.value;
      } else if (patch.op === 'update_quest' || patch.op === 'remove_quest') {
        reduceQuestPatch(simulatedProfile, patch);
      } else if (patch.op === 'add_character') {
        const val = patch.value as Partial<CharacterState> | undefined;
        const name =
          (typeof val?.name === 'string' && val.name.trim()) ||
          characterKeyOfTarget(patch.target)?.trim() ||
          '';
        if (name) {
          removedCharacterNames.delete(name);
          addedCharacters.push(cloneJson({ ...(val as CharacterState), name }));
        }
      } else if (patch.op === 'remove_character') {
        const name = characterKeyOfTarget(patch.target)?.trim() ?? '';
        if (name) removedCharacterNames.add(name);
      } else {
        const apply = rehearsal.vet(patch);
        apply();
      }
    } catch (err) {
      return {
        ok: false,
        rehearsalOk: false,
        errors: [err instanceof Error ? err.message : String(err)],
      };
    }
  }

  const afterCharacters: CharacterState[] = [];
  for (const ch of beforeCharacters) {
    if (removedCharacterNames.has(ch.name)) continue;
    afterCharacters.push(cloneJson(rehearsal.inspectCharacter(ch.name)));
  }
  for (const added of addedCharacters) {
    if (
      !removedCharacterNames.has(added.name) &&
      !afterCharacters.some((c) => c.name === added.name)
    ) {
      afterCharacters.push(added);
    }
  }

  if (contract) {
    const contractErrors = verifyDeliveryNetContract({
      deliveryId,
      contract,
      patches,
      beforeCharacters,
      afterCharacters,
      beforeProfile,
      afterProfile: simulatedProfile,
      skipQuestChecks,
    });
    if (contractErrors.length > 0) {
      return {
        ok: false,
        rehearsalOk: true,
        errors: contractErrors,
        afterCharacters,
        afterProfile: simulatedProfile,
      };
    }
  }

  return {
    ok: true,
    rehearsalOk: true,
    errors: [],
    afterCharacters,
    afterProfile: simulatedProfile,
  };
}

interface EvaluatedDeliveryObligations {
  errors: string[];
  netContract: DeliveryNetContract;
  rehearsalOk: boolean;
  nextCharacters?: CharacterState[];
  nextProfile?: DeliveryProfileSnapshot;
}

/** 核验单笔交付的实际补丁是否完整、精确满足调度器声明的全部结构化义务，产出结构化净额契约并在当前工作态上预演 */
function evaluateDeliveryObligations(
  deliveryId: string,
  obligations: DeliveryObligations,
  orderedEntries: readonly IndexedPatch[],
  currentCharacters: readonly CharacterState[],
  currentProfile: DeliveryProfileSnapshot,
  skipRehearsal = false,
): EvaluatedDeliveryObligations {
  const errors: string[] = [];
  const orderedPatches = orderedEntries.map((e) => e.patch);

  // 1) 物品义务（add / consume / transfer）：严格按 (operation, owner, itemName, recipient) 与总量匹配，禁止互代、重复抵扣与未声明多余变更
  interface ItemPatchSlot {
    operation: 'add' | 'consume' | 'transfer';
    owner: string;
    itemName: string;
    recipient: string;
    origin: IndexedPatch['origin'];
    entryOrderIndex: number;
    totalQty: number;
    remainingQty: number;
  }
  const itemPool: ItemPatchSlot[] = [];
  for (let entryOrderIndex = 0; entryOrderIndex < orderedEntries.length; entryOrderIndex++) {
    const entry = orderedEntries[entryOrderIndex];
    let operation: 'add' | 'consume' | 'transfer' | null = null;
    if (entry.patch.op === 'add_item') operation = 'add';
    else if (entry.patch.op === 'remove_item') operation = 'consume';
    else if (entry.patch.op === 'transfer_item') operation = 'transfer';
    if (!operation) continue;
    const qty = patchItemQuantity(entry.patch);
    itemPool.push({
      operation,
      owner: patchOwnerName(entry.patch, currentCharacters),
      itemName: patchItemName(entry.patch),
      recipient:
        operation === 'transfer' ? patchTransferRecipient(entry.patch, currentCharacters) : '',
      origin: entry.origin,
      entryOrderIndex,
      totalQty: qty,
      remainingQty: qty,
    });
  }

  const consumedEntityEntryIndices = new Set<number>();
  const implicitTransferRecipientNet = new Map<
    string,
    { owner: string; itemName: string; net: number }
  >();

  // 先匹配带明确 recipient 的转移要求，避免被未指定 recipient 的通配要求抢占
  const sortedItemReqs = [...obligations.items].sort((a, b) => {
    const aSpec = a.recipient ? 0 : 1;
    const bSpec = b.recipient ? 0 : 1;
    return aSpec - bSpec;
  });

  for (const req of sortedItemReqs) {
    let remaining = req.quantity;
    // add 义务优先消费 vars_update 补丁，避免误把 entity_gen 回执算成已有物品增量
    const candidates = itemPool.filter(
      (slot) =>
        slot.remainingQty > 0 &&
        slot.operation === req.operation &&
        slot.owner === req.owner &&
        slot.itemName === req.itemName &&
        (req.recipient === undefined || slot.recipient === req.recipient) &&
        (req.operation !== 'add' || slot.origin !== 'entity_gen'),
    );
    // 若跨阶段去重把新物品 add 保留在 entity_gen，允许同名兜底一次
    if (req.operation === 'add' && candidates.length === 0) {
      candidates.push(
        ...itemPool.filter(
          (slot) =>
            slot.remainingQty > 0 &&
            slot.operation === 'add' &&
            slot.owner === req.owner &&
            slot.itemName === req.itemName,
        ),
      );
    }

    let matchedQty = 0;
    for (const slot of candidates) {
      if (remaining <= 0) break;
      const take = Math.min(slot.remainingQty, remaining);
      slot.remainingQty -= take;
      remaining -= take;
      matchedQty += take;
      if (slot.origin === 'entity_gen' && take > 0) {
        consumedEntityEntryIndices.add(slot.entryOrderIndex);
      }
      if (req.operation === 'transfer' && req.recipient === undefined && slot.recipient) {
        const key = `${slot.recipient}::${req.itemName}`;
        const cur = implicitTransferRecipientNet.get(key) ?? {
          owner: slot.recipient,
          itemName: req.itemName,
          net: 0,
        };
        cur.net += take;
        implicitTransferRecipientNet.set(key, cur);
      }
    }

    if (matchedQty < req.quantity) {
      const recipientSuffix = req.recipient ? ` → ${req.recipient}` : '';
      if (req.operation === 'consume' || req.operation === 'transfer') {
        if (matchedQty === 0) {
          errors.push(
            `交付「${deliveryId}」缺少必需的扣货操作（${req.operation}）：${req.owner} 的「${req.itemName}」×${req.quantity}${recipientSuffix}`,
          );
        } else {
          errors.push(
            `交付「${deliveryId}」扣货数量不足（${req.operation}）：${req.owner} 的「${req.itemName}」要求 ${req.quantity}，实际仅匹配 ${matchedQty}${recipientSuffix}`,
          );
        }
      } else {
        errors.push(
          `交付「${deliveryId}」缺少必需的入库增量或数量不足：${req.owner} 的「${req.itemName}」要求 +${req.quantity}，实际仅匹配 +${matchedQty}`,
        );
      }
    }
  }

  // 检查是否存在超出声明数量或未声明的多余物品补丁（非 entity_gen）
  for (const slot of itemPool) {
    if (slot.remainingQty <= 0) continue;
    if (slot.operation === 'add' && slot.origin === 'entity_gen') continue;
    const hasDeclaredKey = obligations.items.some(
      (req) =>
        req.operation === slot.operation &&
        req.owner === slot.owner &&
        req.itemName === slot.itemName &&
        (req.recipient === undefined || req.recipient === slot.recipient),
    );
    const opLabel =
      slot.operation === 'add' ? '入库增量' : slot.operation === 'transfer' ? '转移' : '扣货';
    if (hasDeclaredKey) {
      errors.push(
        `交付「${deliveryId}」${opLabel}数量超出声明：${slot.owner} 的「${slot.itemName}」多出 ${slot.remainingQty}`,
      );
    } else {
      errors.push(
        `交付「${deliveryId}」包含未声明的多余${opLabel}补丁：${slot.owner} 的「${slot.itemName}」×${slot.remainingQty}`,
      );
    }
  }

  // 2) 回执 / 奖励实体义务（按 entityType、实体身份/名称、owner 与正整数数量 1 对 1 严格绑定，零多余实体）
  interface MatchedEntityBinding {
    req: DeliveryEntityRequirement;
    entityType: EntityGenRequestMarker['attributes']['entityType'];
    owner: string;
    name: string;
    quantity: number;
    entryOrderIndex: number;
  }
  const matchedEntities: MatchedEntityBinding[] = [];

  const entityPool = orderedEntries
    .map((e, entryOrderIndex) => ({ e, entryOrderIndex }))
    .filter(
      ({ e, entryOrderIndex }) =>
        e.origin === 'entity_gen' && !consumedEntityEntryIndices.has(entryOrderIndex),
    )
    .map(({ e, entryOrderIndex }) => {
      const info = extractEntityPatchInfo(e.patch, currentCharacters);
      return {
        ...info,
        entryOrderIndex,
        used: false,
      };
    });

  if (obligations.entities.length > 0) {
    const sortedEntityReqs = [...obligations.entities].sort((a, b) => {
      const aScore =
        (a.expectedName ? (a.nameMatchMode === 'exact' ? 8 : 4) : 0) + (a.owner ? 2 : 0) + 1;
      const bScore =
        (b.expectedName ? (b.nameMatchMode === 'exact' ? 8 : 4) : 0) + (b.owner ? 2 : 0) + 1;
      return bScore - aScore;
    });

    for (const req of sortedEntityReqs) {
      if (req.invalidQuantityError) {
        errors.push(
          `交付「${deliveryId}」关联的回执/奖励实体数量声明非法：${req.invalidQuantityError}`,
        );
        continue;
      }

      const match = entityPool.find(
        (slot) =>
          !slot.used &&
          slot.entityType === req.entityType &&
          (req.owner === undefined || req.entityType === 'character' || slot.owner === req.owner) &&
          slot.quantity !== null &&
          slot.quantity >= 1 &&
          slot.quantity === req.expectedQuantity &&
          (req.entityType === 'ascension'
            ? matchesEntityName(slot.name, req)
            : slot.name.length > 0 && matchesEntityName(slot.name, req)),
      );

      if (!match || !match.entityType || match.quantity === null) {
        const parts: string[] = [`type=${req.entityType}`];
        if (req.expectedName) parts.push(`名称「${req.expectedName}」`);
        else if (req.descriptionHint) parts.push(req.descriptionHint);
        if (req.owner) parts.push(`归属=${req.owner}`);
        parts.push(`数量=${req.expectedQuantity}`);

        const unusedDesc = entityPool
          .filter((s) => !s.used)
          .map(
            (s) =>
              `${s.entityType ?? 'unknown'}:${s.name || '<空>'}(归属=${s.owner || '<无>'},数量=${s.quantity ?? '非法'})`,
          );
        const actualSuffix =
          unusedDesc.length > 0 ? `；实际生成候选：[${unusedDesc.join('，')}]` : '';
        errors.push(
          `交付「${deliveryId}」关联的回执/奖励实体校验失败或缺失：要求 ${parts.join(' / ')}${actualSuffix}`,
        );
      } else {
        match.used = true;
        matchedEntities.push({
          req,
          entityType: match.entityType,
          owner: match.owner,
          name: match.name,
          quantity: req.expectedQuantity,
          entryOrderIndex: match.entryOrderIndex,
        });
      }
    }
  }

  // 零多余生成实体：同笔交付内每一条 entity_gen 补丁都必须 1 对 1 绑定到声明义务
  for (const slot of entityPool) {
    if (slot.used) continue;
    errors.push(
      `交付「${deliveryId}」包含多余或未声明的回执/奖励实体：${slot.entityType ?? 'unknown'}:「${slot.name || '<空>'}」（归属=${slot.owner || '<无>'}，数量=${slot.quantity ?? '非法'}）`,
    );
  }

  // 3) 任务更新义务（按实际执行顺序核验终态，拦截矛盾写入与未声明任务变更）
  const questWritesByName = analyzeQuestWrites(orderedPatches);
  errors.push(...verifyQuestWriteContradictions(deliveryId, orderedPatches, questWritesByName));

  const claimedQuestNames = new Set<string>();
  const resolvedQuestExpectations: DeliveryNetContract['questExpectations'] = [];
  if (obligations.quests.length > 0) {
    const sortedQuestReqs = [...obligations.quests].sort((a, b) => {
      const aSpec = a.name ? 0 : 1;
      const bSpec = b.name ? 0 : 1;
      return aSpec - bSpec;
    });

    for (const req of sortedQuestReqs) {
      let summary: QuestWriteSummary | undefined;
      if (req.name !== undefined) {
        summary = questWritesByName.get(req.name);
        if (summary) claimedQuestNames.add(summary.name);
        claimedQuestNames.add(req.name);
      } else {
        for (const candidate of questWritesByName.values()) {
          if (claimedQuestNames.has(candidate.name)) continue;
          if (candidate.finalOp === req.operation) {
            summary = candidate;
            claimedQuestNames.add(candidate.name);
            break;
          }
        }
      }

      const resolvedName = req.name ?? summary?.name;
      resolvedQuestExpectations.push({
        operation: req.operation,
        ...(resolvedName ? { name: resolvedName } : {}),
        ...(req.expectedStatus ? { expectedStatus: req.expectedStatus } : {}),
      });

      if (!summary) {
        const nameLabel = req.name ? `「${req.name}」` : '';
        const statusLabel = req.expectedStatus ? ` → ${req.expectedStatus}` : '';
        errors.push(
          `交付「${deliveryId}」缺少必需的任务更新：${nameLabel}(${req.operation}${statusLabel})`,
        );
        continue;
      }

      const nameLabel = req.name ?? (summary.name || '未知任务');
      if (req.operation === 'remove') {
        if (summary.finalOp !== 'remove') {
          errors.push(
            `交付「${deliveryId}」任务「${nameLabel}」最终操作不符：声明删除(remove)，实际最终为 ${summary.finalOp}`,
          );
        }
      } else {
        if (summary.finalOp !== 'upsert') {
          errors.push(
            `交付「${deliveryId}」任务「${nameLabel}」最终状态不符：声明更新(upsert)，实际最终被删除(remove)`,
          );
        } else if (req.expectedStatus && summary.finalStatus !== req.expectedStatus) {
          errors.push(
            `交付「${deliveryId}」任务「${nameLabel}」最终目标状态不符：声明「${req.expectedStatus}」，实际最终为「${summary.finalStatus ?? '未指定'}」`,
          );
        }
      }
    }
  }

  for (const name of questWritesByName.keys()) {
    if (!claimedQuestNames.has(name)) {
      errors.push(`交付「${deliveryId}」包含未声明的任务变更：任务「${name || '未命名'}」`);
    }
  }

  // 4) 汇总结构化预期净变更契约（供本笔规划预演及锁内提交前后权威复核）
  const moneyReqByPayee = new Map<
    string,
    { explicitSum: number; hasExplicit: boolean; hasWildcard: boolean }
  >();
  let fpExplicitSum = 0;
  let fpHasExplicit = false;
  let fpHasWildcard = false;

  for (const req of obligations.rewards) {
    if (req.kind === 'money') {
      const cur = moneyReqByPayee.get(req.payee) ?? {
        explicitSum: 0,
        hasExplicit: false,
        hasWildcard: false,
      };
      if (req.amount !== undefined) {
        cur.explicitSum += req.amount;
        cur.hasExplicit = true;
      } else {
        cur.hasWildcard = true;
      }
      moneyReqByPayee.set(req.payee, cur);
    } else {
      if (req.amount !== undefined) {
        fpExplicitSum += req.amount;
        fpHasExplicit = true;
      } else {
        fpHasWildcard = true;
      }
    }
  }

  const expectedItemNetByKey = new Map<
    string,
    { owner: string; itemName: string; expectedDelta: number; isReceiptOrReward: boolean }
  >();
  const addExpectedItemNet = (
    owner: string,
    itemName: string,
    delta: number,
    isReceiptOrReward = false,
  ): void => {
    if (!owner || !itemName) return;
    const key = `${owner}::${itemName}`;
    const cur = expectedItemNetByKey.get(key) ?? {
      owner,
      itemName,
      expectedDelta: 0,
      isReceiptOrReward: false,
    };
    cur.expectedDelta += delta;
    if (isReceiptOrReward) cur.isReceiptOrReward = true;
    expectedItemNetByKey.set(key, cur);
  };

  for (const req of obligations.items) {
    if (req.operation === 'add') {
      addExpectedItemNet(req.owner, req.itemName, req.quantity);
    } else if (req.operation === 'consume') {
      addExpectedItemNet(req.owner, req.itemName, -req.quantity);
    } else if (req.operation === 'transfer') {
      addExpectedItemNet(req.owner, req.itemName, -req.quantity);
      if (req.recipient) {
        addExpectedItemNet(req.recipient, req.itemName, req.quantity);
      }
    }
  }
  for (const entry of implicitTransferRecipientNet.values()) {
    addExpectedItemNet(entry.owner, entry.itemName, entry.net);
  }

  const expectedEntities: DeliveryNetContract['expectedEntities'] = [];
  for (const bound of matchedEntities) {
    if (bound.entityType === 'item' || bound.entityType === 'equipment') {
      if (bound.owner && bound.name) {
        addExpectedItemNet(bound.owner, bound.name, bound.quantity, true);
      }
    } else {
      expectedEntities.push({
        entityType: bound.entityType,
        ...(bound.owner ? { owner: bound.owner } : {}),
        name: bound.name,
      });
    }
  }

  const moneyDeltas: DeliveryNetContract['moneyDeltas'] = [];
  for (const [payee, req] of moneyReqByPayee) {
    if (req.hasExplicit) {
      moneyDeltas.push({ payee, expectedDelta: req.explicitSum });
    } else if (req.hasWildcard) {
      moneyDeltas.push({ payee, requirePositive: true });
    }
  }

  const fpDelta: DeliveryNetContract['fpDelta'] = fpHasExplicit
    ? { expectedDelta: fpExplicitSum }
    : fpHasWildcard
      ? { requirePositive: true }
      : undefined;

  const netContract: DeliveryNetContract = {
    strict: true,
    moneyDeltas,
    ...(fpDelta ? { fpDelta } : {}),
    itemDeltas: [...expectedItemNetByKey.values()].map((entry) => ({
      owner: entry.owner,
      itemName: entry.itemName,
      expectedDelta: entry.expectedDelta,
      ...(entry.isReceiptOrReward ? { isReceiptOrReward: true } : {}),
    })),
    expectedEntities,
    questExpectations: resolvedQuestExpectations,
    allowedQuestNames: [...claimedQuestNames],
    forbidQuestContradictions: true,
  };

  if (skipRehearsal) {
    return { errors, netContract, rehearsalOk: false };
  }

  // 5) 在本笔开始时的工作状态上顺序预演并核验整笔净守恒
  const rehearsalResult = rehearseAndVerifyDeliveryBundle({
    deliveryId,
    patches: orderedPatches,
    beforeCharacters: currentCharacters,
    beforeProfile: currentProfile,
    contract: netContract,
    skipQuestChecks: true,
  });

  if (rehearsalResult.rehearsalOk) {
    for (const msg of rehearsalResult.errors) {
      if (!errors.includes(msg)) errors.push(msg);
    }
    return {
      errors,
      netContract,
      rehearsalOk: true,
      nextCharacters: rehearsalResult.afterCharacters,
      nextProfile: rehearsalResult.afterProfile,
    };
  }

  // 若角色补丁预演中途因库存不足等异常中断，由 rehearseDeliveryBundle / 锁内复核上浮原报错；此处仅兜底检查缺失的必选报酬
  if (obligations.rewards.length > 0) {
    const touchedMoneyPayees = new Set<string>();
    let hasFpPatch = false;
    for (const entry of orderedEntries) {
      if (isMoneyDeltaPatch(entry.patch) || isMoneyReplacePatch(entry.patch)) {
        const payee = patchOwnerName(entry.patch, currentCharacters);
        if (payee) touchedMoneyPayees.add(payee);
      }
      if (isFpDeltaPatch(entry.patch) || isFpReplacePatch(entry.patch)) {
        hasFpPatch = true;
      }
    }
    for (const [payee, req] of moneyReqByPayee) {
      if (!touchedMoneyPayees.has(payee)) {
        if (req.hasExplicit && req.explicitSum !== 0) {
          const sign = req.explicitSum > 0 ? '+' : '';
          errors.push(
            `交付「${deliveryId}」缺少必需的报酬变更：${payee} 声明 ${sign}${req.explicitSum} 金币`,
          );
        } else if (req.hasWildcard) {
          errors.push(`交付「${deliveryId}」缺少必需的报酬变更：${payee}`);
        }
      }
    }
    if (!hasFpPatch) {
      if (fpHasExplicit && fpExplicitSum !== 0) {
        const sign = fpExplicitSum > 0 ? '+' : '';
        errors.push(`交付「${deliveryId}」缺少必需的命运点变更：声明 ${sign}${fpExplicitSum}`);
      } else if (fpHasWildcard) {
        errors.push(`交付「${deliveryId}」缺少必需的命运点奖励变更`);
      }
    }
  }

  return { errors, netContract, rehearsalOk: false };
}

/**
 * 将同回合全部补丁拆分为「按 deliveryId 绑定的交付事务组」与「保持现有提交方式的独立补丁」。
 *
 * - 关联顺序：显式 `deliveryId` → 调度器声明传播 → 隐式交付自动收束（同回合扣货 + 奖励/结单/回执）；
 * - 防双入库：禁止 `entity_gen` 与 `vars_update` 在同一回合对同一 `(owner, itemName)` 双重 `add_item`；
 * - 保留动作顺序：同一笔交付内按显式 `order` 或标准阶段顺序（增量入库 → 扣货/转移 → 奖励 → 回执 → 任务）；
 * - 绝不自动补差额：缺少源头增量时保留原始扣货补丁，由预演与锁内校验直接报冲突。
 */
export function buildDeliverySettlementPlan(input: {
  collector: DeliverySettlementCollector;
  varsPatches: readonly StatePatch[];
  statusEffectPatches?: readonly StatePatch[];
  questPatches?: readonly StatePatch[];
  translationIssues?: readonly VarsUpdateTranslationIssue[];
  currentCharacters: readonly CharacterState[];
  currentFp?: number;
  currentProfile?: SaveProfile | null;
}): DeliverySettlementPlan {
  const { collector, currentCharacters } = input;
  const warnings: string[] = [...collector.standaloneValidationErrors];

  const allEntries: IndexedPatch[] = [];
  let seq = 0;

  for (const [, list] of collector.heldDispatcherPatches) {
    for (const patch of list) allEntries.push({ patch, index: seq++, origin: 'dispatcher' });
  }
  for (const patch of input.varsPatches) {
    allEntries.push({ patch, index: seq++, origin: 'vars' });
  }
  for (const patch of input.statusEffectPatches ?? []) {
    allEntries.push({ patch, index: seq++, origin: 'status' });
  }
  for (const patch of input.questPatches ?? []) {
    allEntries.push({ patch, index: seq++, origin: 'quest' });
  }
  for (const [, list] of collector.stagedEntityPatches) {
    for (const patch of list) allEntries.push({ patch, index: seq++, origin: 'entity_gen' });
  }

  // ---- 跨阶段防双入库（Requirement 1） ----
  // 已有物品：唯一入口为 vars_update (characters.add.inventory -> add_item)，屏蔽同回合 entity_gen 重复 add_item；
  // 首次生成新物品：唯一入口为 entity_gen，屏蔽同回合 vars_update 对同一新物品的重复 add_item。
  const existingItemKeys = new Set<string>();
  for (const ch of currentCharacters) {
    for (const item of ch.inventory ?? []) {
      existingItemKeys.add(`${ch.name}::${item.name}`);
    }
  }
  const varsAddedKeys = new Set<string>();
  const entityAddedKeys = new Set<string>();
  for (const entry of allEntries) {
    if (entry.patch.op !== 'add_item') continue;
    const owner = patchOwnerName(entry.patch, currentCharacters);
    const name = patchItemName(entry.patch);
    if (!owner || !name) continue;
    const key = `${owner}::${name}`;
    if (entry.origin === 'vars') varsAddedKeys.add(key);
    else if (entry.origin === 'entity_gen') entityAddedKeys.add(key);
  }
  const dedupedEntries: IndexedPatch[] = [];
  for (const entry of allEntries) {
    if (entry.patch.op === 'add_item') {
      const owner = patchOwnerName(entry.patch, currentCharacters);
      const name = patchItemName(entry.patch);
      const key = `${owner}::${name}`;
      if (varsAddedKeys.has(key) && entityAddedKeys.has(key)) {
        const isExisting = existingItemKeys.has(key);
        if (isExisting && entry.origin === 'entity_gen') {
          warnings.push(`已有物品「${name}」已由 vars_update 累加，忽略 entity_gen 重复入库`);
          continue;
        }
        if (!isExisting && entry.origin === 'vars') {
          warnings.push(`新物品「${name}」已由 entity_gen 生成，忽略 vars_update 重复入库`);
          continue;
        }
      }
    }
    dedupedEntries.push(entry);
  }

  // ---- 收集调度器权威声明的 deliveryId 与结构化义务 ----
  const declaredDeliveryIds = collector.getDeclaredDeliveryIds();
  const obligationsByDelivery = new Map<string, DeliveryObligations>();
  for (const id of declaredDeliveryIds) {
    obligationsByDelivery.set(id, extractDeliveryObligations(collector, id, currentCharacters));
  }

  const assignMap = new Map<IndexedPatch, string>();
  const undeclaredDeliveryIds = new Set<string>();
  const bindingErrorsByDelivery = new Map<string, string[]>();
  const addBindingError = (deliveryId: string, message: string): void => {
    const list = bindingErrorsByDelivery.get(deliveryId) ?? [];
    if (!list.includes(message)) list.push(message);
    bindingErrorsByDelivery.set(deliveryId, list);
  };

  // ---- 校验所有显式携带 deliveryId 的补丁（拦截未声明或跨交付冲突的 deliveryId） ----
  const hasDeclarations = collector.hasDispatcherDeclarations();
  for (const entry of dedupedEntries) {
    const explicitId = patchDeliveryId(entry.patch);
    if (!explicitId) continue;

    if (!declaredDeliveryIds.has(explicitId)) {
      undeclaredDeliveryIds.add(explicitId);
      assignMap.set(entry, explicitId);
      addBindingError(explicitId, `交付 ID「${explicitId}」未在调度器中声明，拒绝提交该关联补丁`);
      continue;
    }

    assignMap.set(entry, explicitId);

    if (hasDeclarations) {
      const ownObl = obligationsByDelivery.get(explicitId)!;
      if (entry.patch.op === 'update_quest' || entry.patch.op === 'remove_quest') {
        const qName = patchQuestName(entry.patch);
        const ownHasQuest = ownObl.quests.some((q) => !q.name || q.name === qName);
        if (!ownHasQuest) {
          const otherDeclared = [...obligationsByDelivery.entries()].some(
            ([id, obl]) => id !== explicitId && obl.quests.some((q) => q.name === qName),
          );
          if (otherDeclared) {
            addBindingError(
              explicitId,
              `交付 ID「${explicitId}」与调度声明冲突：任务「${qName}」声明归属其他交付`,
            );
          }
        }
      } else if (entry.origin === 'entity_gen') {
        if (ownObl.entities.length === 0) {
          addBindingError(
            explicitId,
            `交付 ID「${explicitId}」与调度声明冲突：调度器未声明该交付的实体生成请求`,
          );
        }
      } else if (
        entry.origin === 'vars' &&
        (entry.patch.op === 'add_item' ||
          entry.patch.op === 'remove_item' ||
          entry.patch.op === 'transfer_item')
      ) {
        const op =
          entry.patch.op === 'add_item'
            ? 'add'
            : entry.patch.op === 'remove_item'
              ? 'consume'
              : 'transfer';
        const owner = patchOwnerName(entry.patch, currentCharacters);
        const itemName = patchItemName(entry.patch);
        const ownHasItem = ownObl.items.some(
          (i) => i.operation === op && i.owner === owner && i.itemName === itemName,
        );
        if (!ownHasItem) {
          const otherDeclared = [...obligationsByDelivery.entries()].some(
            ([id, obl]) =>
              id !== explicitId &&
              obl.items.some(
                (i) => i.operation === op && i.owner === owner && i.itemName === itemName,
              ),
          );
          if (otherDeclared) {
            addBindingError(
              explicitId,
              `交付 ID「${explicitId}」与调度声明冲突：物品「${itemName}」(${op}) 声明归属其他交付`,
            );
          }
        }
      } else if (isMoneyDeltaPatch(entry.patch) || isMoneyReplacePatch(entry.patch)) {
        const payee = patchOwnerName(entry.patch, currentCharacters);
        const ownHasMoney = ownObl.rewards.some((r) => r.kind === 'money' && r.payee === payee);
        if (!ownHasMoney) {
          const otherDeclared = [...obligationsByDelivery.entries()].some(
            ([id, obl]) =>
              id !== explicitId && obl.rewards.some((r) => r.kind === 'money' && r.payee === payee),
          );
          if (otherDeclared) {
            addBindingError(
              explicitId,
              `交付 ID「${explicitId}」与调度声明冲突：${payee} 的报酬变更声明归属其他交付`,
            );
          }
        }
      } else if (isFpDeltaPatch(entry.patch) || isFpReplacePatch(entry.patch)) {
        const ownHasFp = ownObl.rewards.some((r) => r.kind === 'fp');
        if (!ownHasFp) {
          const otherDeclared = [...obligationsByDelivery.entries()].some(
            ([id, obl]) => id !== explicitId && obl.rewards.some((r) => r.kind === 'fp'),
          );
          if (otherDeclared) {
            addBindingError(
              explicitId,
              `交付 ID「${explicitId}」与调度声明冲突：命运点变更声明归属其他交付`,
            );
          }
        }
      }
    }
  }

  for (const issue of input.translationIssues ?? []) {
    if (issue.deliveryId && !declaredDeliveryIds.has(issue.deliveryId)) {
      undeclaredDeliveryIds.add(issue.deliveryId);
      addBindingError(
        issue.deliveryId,
        `交付 ID「${issue.deliveryId}」未在调度器中声明，拒绝提交该关联补丁`,
      );
    }
  }

  // ---- 从调度器声明向未显式标注 deliveryId 的补丁精确传播（仅限尚未满足的义务，不误吞独立变更/独立收入） ----
  const allBundleIds = new Set<string>([...declaredDeliveryIds, ...undeclaredDeliveryIds]);
  for (const id of collector.stageFailures.keys()) {
    if (declaredDeliveryIds.has(id) || !hasDeclarations) allBundleIds.add(id);
  }

  // 按调度器声明先后位置确定性排序（无位置时保留插入顺序），保证同回合多笔交付逐笔顺序演进与提交顺序一致
  const earliestDeclarationPos = new Map<string, number>();
  const recordDeclPos = (deliveryId: string | undefined, pos: number): void => {
    if (!deliveryId || !Number.isFinite(pos)) return;
    const prev = earliestDeclarationPos.get(deliveryId);
    if (prev === undefined || pos < prev) earliestDeclarationPos.set(deliveryId, pos);
  };
  for (const d of collector.declaredItemUpdates) recordDeclPos(d.deliveryId, d.marker.position);
  for (const d of collector.declaredCharUpdates) recordDeclPos(d.deliveryId, d.marker.position);
  for (const d of collector.declaredEntityGens) recordDeclPos(d.deliveryId, d.marker.position);
  for (const d of collector.declaredQuestUpdates) recordDeclPos(d.deliveryId, d.marker.position);
  const rawBundleIdList = [...allBundleIds];
  const rawBundleIndex = new Map<string, number>(rawBundleIdList.map((id, idx) => [id, idx]));
  const orderedBundleIds = [...rawBundleIdList].sort((a, b) => {
    const posA = earliestDeclarationPos.get(a) ?? Number.POSITIVE_INFINITY;
    const posB = earliestDeclarationPos.get(b) ?? Number.POSITIVE_INFINITY;
    if (posA !== posB) return posA - posB;
    return (rawBundleIndex.get(a) ?? 0) - (rawBundleIndex.get(b) ?? 0);
  });

  if (declaredDeliveryIds.size > 0) {
    // 计算每笔已声明交付在显式绑定补丁之后仍未满足的义务余量
    interface RemainingItemDemand {
      deliveryId: string;
      operation: 'add' | 'consume' | 'transfer';
      owner: string;
      itemName: string;
      recipient?: string;
      remaining: number;
    }
    interface RemainingQuestDemand {
      deliveryId: string;
      operation: 'upsert' | 'remove';
      name?: string;
      satisfied: boolean;
    }
    interface RemainingRewardDemand {
      deliveryId: string;
      kind: 'money' | 'fp';
      payee: string;
      amount?: number;
      satisfied: boolean;
    }

    const itemDemands: RemainingItemDemand[] = [];
    const questDemands: RemainingQuestDemand[] = [];
    const rewardDemands: RemainingRewardDemand[] = [];

    for (const [dId, obl] of obligationsByDelivery) {
      for (const item of obl.items) {
        itemDemands.push({ deliveryId: dId, ...item, remaining: item.quantity });
      }
      for (const q of obl.quests) {
        questDemands.push({
          deliveryId: dId,
          operation: q.operation,
          name: q.name,
          satisfied: false,
        });
      }
      for (const r of obl.rewards) {
        rewardDemands.push({
          deliveryId: dId,
          kind: r.kind,
          payee: r.payee,
          amount: r.amount,
          satisfied: false,
        });
      }
    }

    // 先用已经显式绑定的补丁扣减余量
    const explicitMoneyBoundByDeliveryPayee = new Set<string>();
    const explicitFpBoundByDelivery = new Set<string>();

    for (const [entry, dId] of assignMap) {
      if (!declaredDeliveryIds.has(dId)) continue;
      if (
        entry.patch.op === 'add_item' ||
        entry.patch.op === 'remove_item' ||
        entry.patch.op === 'transfer_item'
      ) {
        const op =
          entry.patch.op === 'add_item'
            ? 'add'
            : entry.patch.op === 'remove_item'
              ? 'consume'
              : 'transfer';
        const owner = patchOwnerName(entry.patch, currentCharacters);
        const itemName = patchItemName(entry.patch);
        const recipient =
          op === 'transfer' ? patchTransferRecipient(entry.patch, currentCharacters) : '';
        let qty = patchItemQuantity(entry.patch);
        for (const demand of itemDemands) {
          if (qty <= 0) break;
          if (
            demand.deliveryId === dId &&
            demand.remaining > 0 &&
            demand.operation === op &&
            demand.owner === owner &&
            demand.itemName === itemName &&
            (demand.recipient === undefined || demand.recipient === recipient)
          ) {
            const take = Math.min(demand.remaining, qty);
            demand.remaining -= take;
            qty -= take;
          }
        }
      } else if (entry.patch.op === 'update_quest' || entry.patch.op === 'remove_quest') {
        const op = entry.patch.op === 'remove_quest' ? 'remove' : 'upsert';
        const qName = patchQuestName(entry.patch);
        const matched = questDemands.find(
          (d) =>
            !d.satisfied &&
            d.deliveryId === dId &&
            d.operation === op &&
            (d.name === undefined || d.name === qName),
        );
        if (matched) matched.satisfied = true;
      } else if (isMoneyDeltaPatch(entry.patch)) {
        const payee = patchOwnerName(entry.patch, currentCharacters);
        explicitMoneyBoundByDeliveryPayee.add(`${dId}::${payee}`);
        const amt = patchMoneyDeltaAmount(entry.patch)!;
        const exact = rewardDemands.find(
          (d) =>
            !d.satisfied &&
            d.deliveryId === dId &&
            d.kind === 'money' &&
            d.payee === payee &&
            d.amount === amt,
        );
        if (exact) {
          exact.satisfied = true;
        } else {
          const wild = rewardDemands.find(
            (d) =>
              !d.satisfied &&
              d.deliveryId === dId &&
              d.kind === 'money' &&
              d.payee === payee &&
              d.amount === undefined &&
              amt > 0,
          );
          if (wild) wild.satisfied = true;
        }
      } else if (isFpDeltaPatch(entry.patch)) {
        explicitFpBoundByDelivery.add(dId);
        const amt = entry.patch.amount as number;
        const exact = rewardDemands.find(
          (d) => !d.satisfied && d.deliveryId === dId && d.kind === 'fp' && d.amount === amt,
        );
        if (exact) {
          exact.satisfied = true;
        } else {
          const wild = rewardDemands.find(
            (d) =>
              !d.satisfied &&
              d.deliveryId === dId &&
              d.kind === 'fp' &&
              d.amount === undefined &&
              amt > 0,
          );
          if (wild) wild.satisfied = true;
        }
      }
    }

    // 再把未标注 deliveryId 的补丁精确匹配到仍未满足的义务上
    for (const entry of dedupedEntries) {
      if (assignMap.has(entry)) continue;
      const owner = patchOwnerName(entry.patch, currentCharacters);
      const itemName = patchItemName(entry.patch);

      if (
        (entry.patch.op === 'add_item' ||
          entry.patch.op === 'remove_item' ||
          entry.patch.op === 'transfer_item') &&
        itemName
      ) {
        const op =
          entry.patch.op === 'add_item'
            ? 'add'
            : entry.patch.op === 'remove_item'
              ? 'consume'
              : 'transfer';
        const recipient =
          op === 'transfer' ? patchTransferRecipient(entry.patch, currentCharacters) : '';
        const demand = itemDemands.find(
          (d) =>
            d.remaining > 0 &&
            d.operation === op &&
            d.owner === owner &&
            d.itemName === itemName &&
            (d.recipient === undefined || d.recipient === recipient),
        );
        if (demand) {
          assignMap.set(entry, demand.deliveryId);
          demand.remaining = Math.max(0, demand.remaining - patchItemQuantity(entry.patch));
          continue;
        }
      }

      if (entry.patch.op === 'update_quest' || entry.patch.op === 'remove_quest') {
        const op = entry.patch.op === 'remove_quest' ? 'remove' : 'upsert';
        const qName = patchQuestName(entry.patch);
        const demand = questDemands.find(
          (d) => !d.satisfied && d.operation === op && (d.name === undefined || d.name === qName),
        );
        if (demand) {
          assignMap.set(entry, demand.deliveryId);
          demand.satisfied = true;
          continue;
        }
      }

      if (isMoneyDeltaPatch(entry.patch)) {
        const amt = patchMoneyDeltaAmount(entry.patch)!;
        // 仅在某笔交付尚未显式绑定金钱且未满足同金额（或无明确金额的正数）报酬义务时传播；
        // 明确数额不匹配或义务已满足时保留为独立收入，绝不误吞。
        const exactDemand = rewardDemands.find(
          (d) =>
            !d.satisfied &&
            d.kind === 'money' &&
            d.payee === owner &&
            d.amount !== undefined &&
            d.amount === amt &&
            !explicitMoneyBoundByDeliveryPayee.has(`${d.deliveryId}::${owner}`),
        );
        if (exactDemand) {
          assignMap.set(entry, exactDemand.deliveryId);
          exactDemand.satisfied = true;
          continue;
        }
        if (amt > 0) {
          const wildDemand = rewardDemands.find(
            (d) =>
              !d.satisfied &&
              d.kind === 'money' &&
              d.payee === owner &&
              d.amount === undefined &&
              !explicitMoneyBoundByDeliveryPayee.has(`${d.deliveryId}::${owner}`),
          );
          if (wildDemand) {
            assignMap.set(entry, wildDemand.deliveryId);
            wildDemand.satisfied = true;
            continue;
          }
        }
      }

      if (isFpDeltaPatch(entry.patch)) {
        const amt = entry.patch.amount as number;
        const exactDemand = rewardDemands.find(
          (d) =>
            !d.satisfied &&
            d.kind === 'fp' &&
            d.amount !== undefined &&
            d.amount === amt &&
            !explicitFpBoundByDelivery.has(d.deliveryId),
        );
        if (exactDemand) {
          assignMap.set(entry, exactDemand.deliveryId);
          exactDemand.satisfied = true;
          continue;
        }
        if (amt > 0) {
          const wildDemand = rewardDemands.find(
            (d) =>
              !d.satisfied &&
              d.kind === 'fp' &&
              d.amount === undefined &&
              !explicitFpBoundByDelivery.has(d.deliveryId),
          );
          if (wildDemand) {
            assignMap.set(entry, wildDemand.deliveryId);
            wildDemand.satisfied = true;
            continue;
          }
        }
      }
    }

    // 同回合针对交付收款方（或交付命运点）的未标记绝对 replace 必须归入该收款方在执行顺序上最后一笔交付组参与整笔终态守恒核验，
    // 防止其在 independentPatches 中静默清零或覆写先前已提交交付的余额；独立增量 delta、HP、天气等不受影响
    const moneyPayeeDeliveryByName = new Map<string, string>();
    let fpDeliveryId: string | undefined;
    for (const dId of orderedBundleIds) {
      if (!declaredDeliveryIds.has(dId)) continue;
      const obl = obligationsByDelivery.get(dId);
      if (obl) {
        for (const r of obl.rewards) {
          if (r.kind === 'money' && r.payee) {
            moneyPayeeDeliveryByName.set(r.payee, dId);
          } else if (r.kind === 'fp') {
            fpDeliveryId = dId;
          }
        }
      }
      for (const [entry, assignedId] of assignMap) {
        if (assignedId !== dId) continue;
        if (isMoneyDeltaPatch(entry.patch) || isMoneyReplacePatch(entry.patch)) {
          const payee = patchOwnerName(entry.patch, currentCharacters);
          if (payee) moneyPayeeDeliveryByName.set(payee, dId);
        } else if (isFpDeltaPatch(entry.patch) || isFpReplacePatch(entry.patch)) {
          fpDeliveryId = dId;
        }
      }
    }
    if (moneyPayeeDeliveryByName.size > 0 || fpDeliveryId) {
      for (const entry of dedupedEntries) {
        if (assignMap.has(entry)) continue;
        if (isMoneyReplacePatch(entry.patch)) {
          const payee = patchOwnerName(entry.patch, currentCharacters);
          const targetDeliveryId = payee ? moneyPayeeDeliveryByName.get(payee) : undefined;
          if (targetDeliveryId) {
            assignMap.set(entry, targetDeliveryId);
          }
        } else if (isFpReplacePatch(entry.patch) && fpDeliveryId) {
          assignMap.set(entry, fpDeliveryId);
        }
      }
    }

    // 同回合针对已声明/已绑定交付任务的额外未标记 upsert/remove（含省略 name 的 quest_update_request）
    // 必须全部归入对应交付组按执行顺序核验与同生共死回滚，防止落入 independentPatches 覆写终态
    const questDeliveryByName = new Map<string, string>();
    for (const d of questDemands) {
      if (d.name && !questDeliveryByName.has(d.name)) {
        questDeliveryByName.set(d.name, d.deliveryId);
      }
    }
    for (const [entry, dId] of assignMap) {
      if (!declaredDeliveryIds.has(dId)) continue;
      if (entry.patch.op !== 'update_quest' && entry.patch.op !== 'remove_quest') continue;
      const qName = patchQuestName(entry.patch);
      if (qName && !questDeliveryByName.has(qName)) {
        questDeliveryByName.set(qName, dId);
      }
    }
    if (questDeliveryByName.size > 0) {
      for (const entry of dedupedEntries) {
        if (assignMap.has(entry)) continue;
        if (entry.patch.op !== 'update_quest' && entry.patch.op !== 'remove_quest') continue;
        const qName = patchQuestName(entry.patch);
        const targetDeliveryId = qName ? questDeliveryByName.get(qName) : undefined;
        if (targetDeliveryId) {
          assignMap.set(entry, targetDeliveryId);
        }
      }
    }

    // 同回合未标记 deliveryId 的移除/转移补丁若针对某笔交付必需的回执/奖励实体，归入该交付组以便终态拦截与整体回滚
    const entityTargetsByDelivery = new Map<
      string,
      Array<{
        entityType: EntityGenRequestMarker['attributes']['entityType'];
        owner?: string;
        name: string;
      }>
    >();
    const addEntityTarget = (
      deliveryId: string,
      entityType: EntityGenRequestMarker['attributes']['entityType'],
      owner: string | undefined,
      name: string | undefined,
    ): void => {
      if (!name) return;
      const list = entityTargetsByDelivery.get(deliveryId) ?? [];
      if (!list.some((t) => t.entityType === entityType && t.owner === owner && t.name === name)) {
        list.push({ entityType, owner, name });
      }
      entityTargetsByDelivery.set(deliveryId, list);
    };
    for (const [dId, obl] of obligationsByDelivery) {
      for (const req of obl.entities) {
        addEntityTarget(dId, req.entityType, req.owner, req.expectedName);
      }
    }
    for (const [entry, dId] of assignMap) {
      if (!declaredDeliveryIds.has(dId) || entry.origin !== 'entity_gen') continue;
      const info = extractEntityPatchInfo(entry.patch, currentCharacters);
      if (info.entityType && info.name) {
        addEntityTarget(dId, info.entityType, info.owner || undefined, info.name);
      }
    }

    for (const entry of dedupedEntries) {
      if (assignMap.has(entry)) continue;
      let matchDeliveryId: string | undefined;
      if (entry.patch.op === 'remove_item' || entry.patch.op === 'transfer_item') {
        const owner = patchOwnerName(entry.patch, currentCharacters);
        const itemName = patchItemName(entry.patch);
        if (itemName) {
          for (const [dId, targets] of entityTargetsByDelivery) {
            if (
              targets.some(
                (t) =>
                  (t.entityType === 'item' || t.entityType === 'equipment') &&
                  t.name === itemName &&
                  (!t.owner || t.owner === owner),
              )
            ) {
              matchDeliveryId = dId;
              break;
            }
          }
        }
      } else if (entry.patch.op === 'remove_skill') {
        const owner = patchOwnerName(entry.patch, currentCharacters);
        const skillName =
          typeof (entry.patch.value as { name?: unknown } | undefined)?.name === 'string'
            ? (entry.patch.value as { name: string }).name.trim()
            : '';
        if (skillName) {
          for (const [dId, targets] of entityTargetsByDelivery) {
            if (
              targets.some(
                (t) =>
                  t.entityType === 'skill' &&
                  t.name === skillName &&
                  (!t.owner || t.owner === owner),
              )
            ) {
              matchDeliveryId = dId;
              break;
            }
          }
        }
      } else if (entry.patch.op === 'remove_status_effect') {
        const owner = patchOwnerName(entry.patch, currentCharacters);
        const statusName =
          typeof (entry.patch.value as { name?: unknown } | undefined)?.name === 'string'
            ? (entry.patch.value as { name: string }).name.trim()
            : '';
        if (statusName) {
          for (const [dId, targets] of entityTargetsByDelivery) {
            if (
              targets.some(
                (t) =>
                  t.entityType === 'status' &&
                  t.name === statusName &&
                  (!t.owner || t.owner === owner),
              )
            ) {
              matchDeliveryId = dId;
              break;
            }
          }
        }
      } else if (entry.patch.op === 'remove_character') {
        const charName = characterKeyOfTarget(entry.patch.target)?.trim() ?? '';
        if (charName) {
          for (const [dId, targets] of entityTargetsByDelivery) {
            if (targets.some((t) => t.entityType === 'character' && t.name === charName)) {
              matchDeliveryId = dId;
              break;
            }
          }
        }
      }
      if (matchDeliveryId) {
        assignMap.set(entry, matchDeliveryId);
      }
    }
  } else if (undeclaredDeliveryIds.size === 0) {
    // ---- 无显式/声明 deliveryId 时：识别隐式单笔交付（扣货 + 奖励/结单/回执） ----
    const deductionEntries = dedupedEntries.filter(
      (e) => e.patch.op === 'remove_item' || e.patch.op === 'transfer_item',
    );
    const hasRewardOrCompletion =
      dedupedEntries.some(
        (e) =>
          isPositiveMoneyDeltaPatch(e.patch) ||
          isPositiveFpDeltaPatch(e.patch) ||
          isQuestCompletedPatch(e.patch) ||
          e.origin === 'entity_gen',
      ) || collector.declaredEntityGens.length > 0;

    if (deductionEntries.length > 0 && hasRewardOrCompletion) {
      const owners = new Set(
        deductionEntries.map((e) => patchOwnerName(e.patch, currentCharacters)).filter(Boolean),
      );
      const deductedItemNames = new Set(
        deductionEntries.map((e) => patchItemName(e.patch)).filter(Boolean),
      );
      const completedQuestNames = dedupedEntries
        .filter((e) => isQuestCompletedPatch(e.patch))
        .map((e) => patchQuestName(e.patch))
        .filter(Boolean)
        .sort();
      const implicitId =
        collector.getImplicitDeliveryId() ??
        `${IMPLICIT_DELIVERY_ID_PREFIX}:${completedQuestNames.join('+') || [...deductedItemNames].sort().join('+')}`;

      const completedQuestNameSet = new Set(completedQuestNames);
      allBundleIds.add(implicitId);
      for (const entry of dedupedEntries) {
        const owner = patchOwnerName(entry.patch, currentCharacters);
        const itemName = patchItemName(entry.patch);
        if (entry.patch.op === 'remove_item' || entry.patch.op === 'transfer_item') {
          assignMap.set(entry, implicitId);
        } else if (
          entry.patch.op === 'add_item' &&
          entry.origin === 'vars' &&
          owners.has(owner) &&
          deductedItemNames.has(itemName)
        ) {
          assignMap.set(entry, implicitId);
        } else if (
          (isPositiveMoneyDeltaPatch(entry.patch) || isMoneyReplacePatch(entry.patch)) &&
          owners.has(owner)
        ) {
          assignMap.set(entry, implicitId);
        } else if (isPositiveFpDeltaPatch(entry.patch) || isFpReplacePatch(entry.patch)) {
          assignMap.set(entry, implicitId);
        } else if (
          isQuestCompletedPatch(entry.patch) ||
          ((entry.patch.op === 'update_quest' || entry.patch.op === 'remove_quest') &&
            completedQuestNameSet.has(patchQuestName(entry.patch)))
        ) {
          assignMap.set(entry, implicitId);
        } else if (entry.origin === 'entity_gen') {
          assignMap.set(entry, implicitId);
        }
      }
    }
  }

  // ---- 分组输出（保持确定性交付执行顺序） ----
  const finalOrderedBundleIds = [...orderedBundleIds];
  for (const id of allBundleIds) {
    if (!finalOrderedBundleIds.includes(id)) finalOrderedBundleIds.push(id);
  }
  const grouped = new Map<string, IndexedPatch[]>();
  for (const id of finalOrderedBundleIds) grouped.set(id, []);
  const independentPatches: StatePatch[] = [];

  for (const entry of dedupedEntries) {
    const dId = assignMap.get(entry);
    if (!dId) {
      independentPatches.push(entry.patch);
      continue;
    }
    // 如果一条未标 deliveryId 的 update_character（delta 或 replace）同时含 money 和非 money 键，拆出 money 进交付、其余留独立
    if (
      entry.patch.op === 'update_character' &&
      entry.patch.value &&
      typeof entry.patch.value === 'object'
    ) {
      const val = entry.patch.value as Record<string, unknown>;
      const keys = Object.keys(val);
      if (keys.includes('money') && keys.length > 1 && !patchDeliveryId(entry.patch)) {
        const { money, ...rest } = val;
        independentPatches.push({ ...entry.patch, value: rest });
        const list = grouped.get(dId) ?? [];
        list.push({ ...entry, patch: { ...entry.patch, value: { money } } });
        grouped.set(dId, list);
        continue;
      }
    }
    const list = grouped.get(dId) ?? [];
    list.push(entry);
    grouped.set(dId, list);
  }

  // ---- 为每个交付组做排序、顺序工作态演进与完备性检查 ----
  // 关键不变量：仅当前一笔交付通过全部前置校验与预演时，才推进 (workingChars, workingProfile)；
  // 若某笔交付已结算（重试 duplicate）或前置校验/预演失败，则绝不推进工作态，确保后续独立合法交付仍按真实前置余额与库存核验。
  let workingCharacters: CharacterState[] = cloneJson([...currentCharacters]);
  let workingProfile: DeliveryProfileSnapshot = {
    fp: input.currentFp ?? input.currentProfile?.fp ?? 0,
    quests: cloneJson(input.currentProfile?.quests ?? {}),
    fpHistory: [],
  };

  const bundles: DeliveryBundlePlan[] = [];
  for (const [deliveryId, entries] of grouped) {
    const orderedEntries = sortDeliveryEntries(entries);
    const orderedPatches = orderedEntries.map((e) => e.patch);
    const alreadySettled = Boolean(
      input.currentProfile &&
      isDeliveryAlreadySettled(
        input.currentProfile,
        collector.saveId,
        collector.sourceTurnKey,
        deliveryId,
      ),
    );
    const preflightErrors: string[] = [
      ...(collector.stageFailures.get(deliveryId) ?? []),
      ...(bindingErrorsByDelivery.get(deliveryId) ?? []),
    ];

    // 关联的翻译校验错误（如非法数量、误用 items.add）
    for (const issue of input.translationIssues ?? []) {
      if (issue.deliveryId === deliveryId) {
        preflightErrors.push(issue.message);
      } else if (!issue.deliveryId && grouped.size === 1) {
        // 单笔交付时，针对同一物品/归属的非法增量/扣减同样阻断，不静默放行
        const matchesItem =
          issue.itemName && entries.some((e) => patchItemName(e.patch) === issue.itemName);
        if (matchesItem && issue.code !== 'forbidden_modify_quantity') {
          preflightErrors.push(issue.message);
        }
      }
    }

    // 逐项核验调度器声明的结构化交付义务与整笔事务终态净守恒（基于当前工作态 workingCharacters / workingProfile）
    const obligations = obligationsByDelivery.get(deliveryId);
    let netContract: DeliveryNetContract;
    let rehearsalOk = false;
    let nextCharacters: CharacterState[] | undefined;
    let nextProfile: DeliveryProfileSnapshot | undefined;

    if (hasDeclarations && obligations) {
      const evaluated = evaluateDeliveryObligations(
        deliveryId,
        obligations,
        orderedEntries,
        workingCharacters,
        workingProfile,
        alreadySettled,
      );
      netContract = evaluated.netContract;
      rehearsalOk = evaluated.rehearsalOk;
      nextCharacters = evaluated.nextCharacters;
      nextProfile = evaluated.nextProfile;
      if (!alreadySettled) {
        for (const err of evaluated.errors) {
          if (!preflightErrors.includes(err)) preflightErrors.push(err);
        }
      }
    } else {
      netContract = {
        strict: false,
        moneyDeltas: [],
        itemDeltas: [],
        expectedEntities: [],
        questExpectations: [],
        allowedQuestNames: [],
        forbidQuestContradictions: true,
      };
      if (!alreadySettled) {
        preflightErrors.push(...verifyQuestWriteContradictions(deliveryId, orderedPatches));
        if (preflightErrors.length === 0 && orderedPatches.length > 0) {
          const rehearsal = rehearseAndVerifyDeliveryBundle({
            deliveryId,
            patches: orderedPatches,
            beforeCharacters: workingCharacters,
            beforeProfile: workingProfile,
          });
          rehearsalOk = rehearsal.rehearsalOk;
          nextCharacters = rehearsal.afterCharacters;
          nextProfile = rehearsal.afterProfile;
        }
      }
    }

    // 仅当本笔未曾结算且通过全部前置检查与预演时，才把本笔结果推进到下一笔交付的工作态
    if (
      !alreadySettled &&
      preflightErrors.length === 0 &&
      rehearsalOk &&
      nextCharacters &&
      nextProfile
    ) {
      workingCharacters = nextCharacters;
      workingProfile = nextProfile;
    }

    // 收集元信息（用于结算账本与摘要/归档约束）
    const questNameSet = new Set<string>();
    const itemNameSet = new Set<string>();
    const receiptNameSet = new Set<string>();

    for (const q of collector.declaredQuestUpdates) {
      if (q.deliveryId === deliveryId && q.marker.attributes.name) {
        questNameSet.add(q.marker.attributes.name);
      }
    }
    for (const d of collector.declaredItemUpdates) {
      if (d.deliveryId === deliveryId && d.marker.attributes.target.trim()) {
        itemNameSet.add(d.marker.attributes.target.trim());
      }
    }
    for (const entry of entries) {
      if (entry.patch.op === 'update_quest' || entry.patch.op === 'remove_quest') {
        const qn = patchQuestName(entry.patch);
        if (qn) questNameSet.add(qn);
      } else if (
        entry.patch.op === 'remove_item' ||
        entry.patch.op === 'transfer_item' ||
        (entry.patch.op === 'add_item' && entry.origin === 'vars')
      ) {
        const name = patchItemName(entry.patch);
        if (name) itemNameSet.add(name);
      } else if (entry.patch.op === 'add_item' && entry.origin === 'entity_gen') {
        const name = patchItemName(entry.patch);
        if (name) receiptNameSet.add(name);
      }
    }

    if (orderedPatches.length === 0 && preflightErrors.length === 0) continue;

    bundles.push({
      deliveryId,
      patches: orderedPatches,
      questNames: [...questNameSet],
      itemNames: [...itemNameSet],
      receiptNames: [...receiptNameSet],
      preflightErrors,
      netContract,
    });
  }

  return { bundles, independentPatches, warnings };
}

// ========== 预演校验（PatchRehearsal + 严格正整数数量 + 静态形状校验） ==========

export interface DeliveryRehearsalResult {
  ok: boolean;
  errors: string[];
}

/**
 * 按顺序预演一笔交付的全部补丁（纯内存，不改入参快照）：
 * - 对每条补丁跑 `validateStatePatch`；
 * - 对 `add_item`/`remove_item`/`transfer_item` 的显式 `quantity` 强制校验正整数；
 * - 角色补丁全部经 `PatchRehearsal` 顺次演进（不覆盖任务等档案字段，档案字段在锁内事务复核）。
 */
export function rehearseDeliveryBundle(
  patches: readonly StatePatch[],
  characters: readonly CharacterState[],
): DeliveryRehearsalResult {
  const rehearsal = new PatchRehearsal(characters);
  const errors: string[] = [];

  for (const patch of patches) {
    try {
      validateStatePatch(patch);
      if (patch.op === 'add_item' || patch.op === 'remove_item' || patch.op === 'transfer_item') {
        const rawQty = (patch.value as { quantity?: unknown } | undefined)?.quantity;
        if (rawQty !== undefined && parsePositiveIntQuantity(rawQty) === null) {
          throw new Error(`${patch.op} 的 quantity 必须为正整数，实际为 ${JSON.stringify(rawQty)}`);
        }
      }
      const apply = rehearsal.vet(patch);
      apply();
    } catch (err) {
      errors.push(err instanceof Error ? err.message : String(err));
      break;
    }
  }

  return { ok: errors.length === 0, errors };
}

// ========== Step 4：冲突提示与摘要/归档/补建约束 ==========

export const DELIVERY_PENDING_HINT_MARKER = '【交付结算冲突·待核】';

/** 生成单笔失败交付的可读冲突说明 */
export function formatDeliveryConflictNotice(
  outcome: Pick<DeliverySettlementOutcome, 'deliveryId' | 'questNames' | 'itemNames' | 'errors'>,
): string {
  const scopeParts: string[] = [];
  if (outcome.questNames.length > 0) scopeParts.push(`任务「${outcome.questNames.join('、')}」`);
  if (outcome.itemNames.length > 0) scopeParts.push(`物品「${outcome.itemNames.join('、')}」`);
  const scope = scopeParts.length > 0 ? scopeParts.join(' / ') : `交付(${outcome.deliveryId})`;
  const reason = outcome.errors.join('；') || '结算校验未通过';
  return `${DELIVERY_PENDING_HINT_MARKER} ${scope}未能完成原子结算（${reason}）。相关扣货、奖励、回执与任务变更已整笔回滚，叙事中的交付结果尚待核实。`;
}

/** 汇总一回合全部失败交付的冲突提示横幅 */
function formatDeliveryConflictBanner(
  failedDeliveries: readonly Pick<
    DeliverySettlementOutcome,
    'deliveryId' | 'questNames' | 'itemNames' | 'errors' | 'conflictNotice'
  >[],
): string {
  if (failedDeliveries.length === 0) return '';
  return failedDeliveries
    .map((d) => d.conflictNotice || formatDeliveryConflictNotice(d))
    .join('\n');
}

/** 构建整回合的交付结算报告 */
export function buildTurnDeliverySettlementReport(
  saveId: string,
  sourceTurnKey: string,
  outcomes: readonly DeliverySettlementOutcome[],
): TurnDeliverySettlementReport {
  const failedDeliveries = outcomes.filter((o) => o.status === 'failed');
  const conflictBanner =
    failedDeliveries.length > 0 ? formatDeliveryConflictBanner(failedDeliveries) : undefined;
  return {
    saveId,
    sourceTurnKey,
    outcomes: [...outcomes],
    hasFailures: failedDeliveries.length > 0,
    failedDeliveries,
    ...(conflictBanner ? { conflictBanner } : {}),
  };
}

/** 抽取用于摘要/归档约束的失败目标关键词 */
interface ConflictMatchTargets {
  questNames: string[];
  itemNames: string[];
  receiptNames: string[];
  conflictNotice: string;
}

function extractConflictTargets(
  source: TurnDeliverySettlementReport | readonly DeliveryConflictRecord[] | null | undefined,
): ConflictMatchTargets | null {
  if (!source) return null;
  if (Array.isArray(source)) {
    if (source.length === 0) return null;
    const questNames = [...new Set(source.flatMap((c) => c.questNames))];
    const itemNames = [...new Set(source.flatMap((c) => c.itemNames))];
    const receiptNames = [...new Set(source.flatMap((c) => c.receiptNames))];
    const conflictNotice = source.map((c) => c.conflictNotice).join('\n');
    return { questNames, itemNames, receiptNames, conflictNotice };
  }
  const report = source as TurnDeliverySettlementReport;
  if (!report.hasFailures || report.failedDeliveries.length === 0) return null;
  return {
    questNames: [...new Set(report.failedDeliveries.flatMap((d) => d.questNames))],
    itemNames: [...new Set(report.failedDeliveries.flatMap((d) => d.itemNames))],
    receiptNames: [...new Set(report.failedDeliveries.flatMap((d) => d.receiptNames))],
    conflictNotice: report.conflictBanner || formatDeliveryConflictBanner(report.failedDeliveries),
  };
}

function textMatchesAny(text: string, terms: readonly string[]): boolean {
  if (!text) return false;
  return terms.some((term) => term.length > 0 && text.includes(term));
}

function archiveMatchesConflict(
  decision: ParsedStoryArchiveDecision,
  targets: ConflictMatchTargets,
): boolean {
  if (decision.outcome !== 'completed') return false;
  const hay = [
    decision.eventName,
    decision.overview,
    decision.evidence,
    decision.detail.ending,
    decision.detail.process,
  ].join('\n');
  if (textMatchesAny(hay, targets.questNames)) return true;
  if (textMatchesAny(hay, targets.itemNames)) return true;
  if (textMatchesAny(hay, targets.receiptNames)) return true;
  // 若失败交付未提供显式任务名，则拦截包含交付成功语气的 completed 归档
  if (targets.questNames.length === 0 && DELIVERY_SUCCESS_TEXT_RE.test(hay)) return true;
  return false;
}

function segmentMatchesConflict(
  segment: ParsedStoryTurnSummary['segments'][number],
  targets: ConflictMatchTargets,
): boolean {
  const hay = [segment.eventName ?? '', segment.content, ...(segment.topics ?? [])].join('\n');
  const hitsQuest = textMatchesAny(hay, targets.questNames);
  const hitsItem =
    textMatchesAny(hay, targets.itemNames) || textMatchesAny(hay, targets.receiptNames);
  if (hitsQuest) return true;
  if (hitsItem && DELIVERY_SUCCESS_TEXT_RE.test(segment.content)) return true;
  if (targets.questNames.length === 0 && DELIVERY_SUCCESS_TEXT_RE.test(segment.content))
    return true;
  return false;
}

export interface ConstrainedSummaryResult {
  summary: ParsedStoryTurnSummary;
  blockedArchives: Array<{ eventName: string; reason: 'delivery-settlement-failed' }>;
  constrainedSegmentCount: number;
  conflictNotice?: string;
}

/**
 * Step 4 核心约束函数：用交付结算结果约束 Story v2 摘要与归档草稿（同样适用于后续补建）。
 * - 结算成功或无冲突 → 原样返回；
 * - 结算失败 → 拦截对应 `outcome === 'completed'` 的归档，并将涉及失败交付的摘要片段改写为
 *   带 `【交付结算冲突·待核】` 标记的未确认状态，避免虚假完成结论进入记忆与归档；
 * - 无关事件的摘要与归档保持原样不受影响。
 */
export function constrainSummaryByDeliverySettlement(
  draft: ParsedStoryTurnSummary,
  conflictSource:
    TurnDeliverySettlementReport | readonly DeliveryConflictRecord[] | null | undefined,
): ConstrainedSummaryResult {
  const targets = extractConflictTargets(conflictSource);
  if (!targets) {
    return { summary: draft, blockedArchives: [], constrainedSegmentCount: 0 };
  }

  const blockedArchives: Array<{ eventName: string; reason: 'delivery-settlement-failed' }> = [];
  const keptArchives: ParsedStoryArchiveDecision[] = [];

  for (const decision of draft.archives) {
    if (archiveMatchesConflict(decision, targets)) {
      blockedArchives.push({ eventName: decision.eventName, reason: 'delivery-settlement-failed' });
    } else {
      keptArchives.push(decision);
    }
  }

  let constrainedSegmentCount = 0;
  const nextSegments = draft.segments.map((segment) => {
    if (!segmentMatchesConflict(segment, targets)) return segment;
    constrainedSegmentCount += 1;
    if (segment.content.includes(DELIVERY_PENDING_HINT_MARKER)) return segment;
    const scope =
      targets.questNames.length > 0
        ? `（关联任务：${targets.questNames.join('、')}）`
        : targets.itemNames.length > 0
          ? `（关联物品：${targets.itemNames.join('、')}）`
          : '';
    return {
      ...segment,
      content: `${DELIVERY_PENDING_HINT_MARKER}${scope}本回合交付结算失败，状态未提交，不得视为已完成交付或已领奖；原文提及进展待核实。`,
    };
  });

  return {
    summary: { archives: keptArchives, segments: nextSegments },
    blockedArchives,
    constrainedSegmentCount,
    conflictNotice: targets.conflictNotice,
  };
}

/**
 * 约束旧模式（non-v2）记忆摘要正文：若本回合存在交付失败，附加冲突待核约束，防止记成已交付事实。
 */
export function constrainLegacyMemoryByDeliverySettlement(
  content: string,
  conflictSource:
    TurnDeliverySettlementReport | readonly DeliveryConflictRecord[] | null | undefined,
): string {
  const targets = extractConflictTargets(conflictSource);
  if (!targets) return content;
  if (content.includes(DELIVERY_PENDING_HINT_MARKER)) return content;
  return `${targets.conflictNotice}\n（以下叙事摘要中的交付/领奖/结单结论均未通过状态结算，待核实）\n${content}`;
}

/**
 * 在已展示的叙事正文末尾幂等追加待核提示（Step 4：「已展示的叙事保留待核提示」）。
 */
export function appendDeliveryPendingVerificationHint(
  storyContent: string,
  report: TurnDeliverySettlementReport | null | undefined,
): string {
  if (!report?.hasFailures || !report.conflictBanner) return storyContent;
  if (storyContent.includes(DELIVERY_PENDING_HINT_MARKER)) return storyContent;
  const trimmed = storyContent.trimEnd();
  return `${trimmed}\n\n> ${report.conflictBanner.replace(/\n/g, '\n> ')}`;
}

/**
 * 为摘要补建（`backfillMissingStorySummaries`）构造冲突约束提示段：
 * 传入某回合在 `SaveProfile.worldFlags.deliveryConflicts` 中的记录，提醒模型不得把失败交付写成成功完成。
 */
export function buildDeliveryBackfillConstraintPrompt(
  conflicts: readonly DeliveryConflictRecord[],
): string {
  if (conflicts.length === 0) return '';
  const lines = conflicts.map((c) => `- ${c.conflictNotice}`);
  return [
    '<本回合结算冲突约束>',
    '以下交付在该回合状态结算失败并已整笔回滚。补建摘要时严禁将对应交付、扣货、领奖、回执或任务写为「已完成/已交付」，必须明确标注为未结算待核实：',
    ...lines,
    '</本回合结算冲突约束>',
  ].join('\n');
}
