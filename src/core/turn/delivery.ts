import { z } from 'zod';
import { deepEqualVars } from '../ejs/ejs-vars-diff';
import { lookup, row, safeKey, type Row } from './actions/shared';
import type { FloorData } from './floor-store';
import type { GiftIntent } from './gift';
import type { InventoryFlow } from './patch';

const name = z.string().refine(safeKey);
const intent = z.strictObject({
  quest: name,
  item: name,
  quantity: z.int().positive(),
  recipient: name.optional(),
});
const questTargetSchema = z.strictObject({
  物品: name,
  数量: z.int().positive(),
  接收方: name.optional(),
});
const questTargetFieldSchema = z.union([questTargetSchema, z.array(questTargetSchema).min(1)]);

const deliveryRequirementSchema = z.strictObject({
  item: name,
  quantity: z.int().positive(),
  recipient: name.optional(),
});
const deliveryProgressEntrySchema = z.strictObject({
  item: name,
  recipient: name.optional(),
  delivered: z.int().positive(),
});
const questDeliveryRecordSchema = z.strictObject({
  requirements: z.array(deliveryRequirementSchema).min(1),
  delivered: z.array(deliveryProgressEntrySchema).min(1),
});
const questDeliveryLedgerSchema = z.record(name, questDeliveryRecordSchema);

export type DeliveryIntent = z.infer<typeof intent>;
type DeliveryRequirement = z.infer<typeof deliveryRequirementSchema>;
type DeliveryProgressEntry = z.infer<typeof deliveryProgressEntrySchema>;
type QuestDeliveryLedger = z.infer<typeof questDeliveryLedgerSchema>;
type QuestTarget = z.infer<typeof questTargetSchema>;
type Stat = FloorData['stat'];

type AmbiguousDelivery = {
  reason: string;
  candidateItems: string[];
  recipient?: string;
};

type QuestDeliveryExtraction =
  | { kind: 'none' }
  | { kind: 'contracts'; contracts: DeliveryIntent[]; ambiguous?: AmbiguousDelivery }
  | ({ kind: 'ambiguous' } & AmbiguousDelivery);

const CN_DIGIT: Record<string, number> = {
  零: 0,
  〇: 0,
  一: 1,
  壹: 1,
  二: 2,
  贰: 2,
  两: 2,
  兩: 2,
  三: 3,
  叁: 3,
  四: 4,
  肆: 4,
  五: 5,
  伍: 5,
  六: 6,
  陆: 6,
  七: 7,
  柒: 7,
  八: 8,
  捌: 8,
  九: 9,
  玖: 9,
};

const CN_UNIT: Record<string, number> = {
  十: 10,
  拾: 10,
  百: 100,
  佰: 100,
  千: 1000,
  仟: 1000,
};

const MEASURE_WORDS =
  '个|件|份|株|枚|瓶|把|块|张|根|颗|袋|箱|包|支|本|卷|套|组|盒|坛|壶|朵|片|粒|捆|束|封|桶|罐|筐|篮|锭|柄|副|双|对|面|盏|册|页|幅|串|条|匹|斤|两|棵|枝|节|滴|碗|杯|碟|盘';

const MEASURE_SINGLE_CHAR =
  '个件份株枚瓶把块张根颗袋箱包支本卷套组盒坛壶朵片粒捆束封桶罐筐篮锭柄副双对面盏册页幅串条匹斤棵枝节滴碗杯碟盘';

// 中文数量词：允许独立「两」及「两百/两千/两万」，但不在「十/百/千」后吞掉量词「两」（如「二十两银子」）。
const NUMERAL_TOKEN =
  '(?:[1-9１-９][0-9０-９]*|[两兩](?:[百佰千仟万萬](?:[零〇一二三四五六七八九壹贰叁肆伍陆柒捌玖十拾百佰千仟]|[两兩](?=[百佰千仟]))*)?|[一二三四五六七八九壹贰叁肆伍陆柒捌玖十拾](?:[零〇一二三四五六七八九壹贰叁肆伍陆柒捌玖十拾百佰千仟万萬]|[两兩](?=[百佰千仟]))*)';

const NUMERAL_LOOKBEHIND =
  '(?<![0-9０-９零〇一二两兩三四五六七八九壹贰叁肆伍陆柒捌玖十拾百佰千仟万萬几数约近逾超])';
const NUMERAL_LOOKAHEAD = `(?![0-9０-９余多来几零〇一二三四五六七八九壹贰叁肆伍陆柒捌玖十拾百佰千仟万萬]|[两兩](?=[${MEASURE_SINGLE_CHAR}]))`;

// 物理物品交付动词族：显式覆盖交/递/上/缴/送/转/移/呈/提/带/拿/捎/归还/奉/献/点交，
// 避免误触交谈/交流/交涉/交手/交锋/交易、护送/传送及交接班/岗位等非交货动作。
const HANDOVER_COMPOUND_VERB =
  '(?:交付|交回|交还|交割|交纳|交接(?!班|岗位|防务|值守|手续)|交出|递交|递上|上交|上缴|缴纳|缴付|缴回|送交|送还|转交|转送|移交|呈交|呈送|呈上|提交|归还|奉上|献上|点交)给?';
const HANDOVER_DIRECT_OBJECT_VERB = '(?:交给|交予|交与|递给|送给|转给|带给|拿给|捎给|献给)';
const HANDOVER_DESTINATION_VERB = '(?:交到|交至|交由)';
const DIRECTIONAL_SEND_VERB = '(?:(?<![护目欢追押发传])送(?:至|往|到|达|去|回)|带(?:回|去))';
const SPLIT_HANDOVER_VERB = `(?:交|(?<![护目欢追押发传])送|递)(?=\\s*(?:「|${NUMERAL_TOKEN}))`;
const STRONG_DELIVERY_VERB = `(?:${HANDOVER_COMPOUND_VERB}|${HANDOVER_DIRECT_OBJECT_VERB}|${HANDOVER_DESTINATION_VERB})`;
const VERB_FIRST_DELIVERY = `(?:${HANDOVER_COMPOUND_VERB}|${HANDOVER_DIRECT_OBJECT_VERB}|${SPLIT_HANDOVER_VERB}|带(?:回|去)(?=\\s*(?:共计?|一共|合计)?\\s*(?:「|${NUMERAL_TOKEN})))`;
const BA_MANNER_ADVERB =
  '(?:亲手|亲自|当面|按时|尽快|尽早|妥善|完好|完整|如数|足额|直接|一并|一同|一起|安全|顺利)';
const ACCEPTANCE_CUE =
  '(?:点数验收|清点验收|核收|查收|签收|验收|(?:由|请|让|给)[^，。；,;！!\\n]{1,10}(?:点数|清点))';

const ANY_DELIVERY_CUE_RE = new RegExp(
  `交付目标|${STRONG_DELIVERY_VERB}|${DIRECTIONAL_SEND_VERB}|${SPLIT_HANDOVER_VERB}|${ACCEPTANCE_CUE}`,
  'u',
);

const CLAUSE_DELIVERY_VERB_RE = new RegExp(
  `${STRONG_DELIVERY_VERB}|${DIRECTIONAL_SEND_VERB}|${SPLIT_HANDOVER_VERB}`,
  'u',
);

const ACQUIRE_VERB_RE = /(?:采集|收集|采摘|寻找|搜集|准备|备齐|获取|收集齐|凑齐)/u;

const REWARD_TAIL_RE = /(?:并|后|以|来)?(?:换取|领取|获得|赢得|可得|奖励|报酬).*$/u;

const APPROX_QUANTIFIER_RE =
  /(?:一批|若干|一些|许多|大量|少量|数[个件份株枚瓶把块张根颗袋箱包支本卷套组盒坛壶朵片粒捆束封桶罐筐篮锭柄副双对面盏册页幅串条匹斤棵枝节滴碗杯碟盘]?|几[十百千个件份株枚瓶把块张根颗袋箱包支本卷套组盒坛壶朵片粒捆束封桶罐筐篮锭柄副双对面盏册页幅串条匹斤棵枝节滴碗杯碟盘]?|全部|所有|所需|剩余|采集(?:到)?的|收集(?:到)?的|备齐的|准备好的|[0-9０-９一二两兩三四五六七八九十百千]+[余多来]|(?:一[二两兩]|两三|二三|三[四五]|四五|五六|六七|七八|八九))/u;

const CURRENCY_EXACT_RE =
  /^(?:金币|银币|铜币|钱|银子|金子|铜钱|白银|银元|铜板|元|币|Z|z|筹码|押金|定金|订金|税|税款|关税|入城税|过路费|赏金|罚金|礼金|贡金|佣金|保证金|违约金|赎金|资金|现金|本金|税金|报酬|酬金|费用|尾款|欠款|借款|货款|赔款|罚款|款项|租金|房租|地租|铺租|旅费|路费|会费|学费|报名费|手续费)$/;
const CURRENCY_SUFFIX_RE =
  /(?:金币|银币|铜币|银子|金子|铜钱|白银|银元|铜板|钱币|货币|硬币|纸币|押金|定金|订金|赏金|罚金|礼金|贡金|佣金|保证金|违约金|赎金|税金|报酬|酬金|税|费|款|租)$/;
const CURRENCY_WITH_QTY_RE = new RegExp(
  `^(?:${NUMERAL_TOKEN}|一批|若干|一些|几|数)?\\s*(?:枚|个|块|贯|文|两|袋|箱)?\\s*(?:金币|银币|铜币|钱|银子|金子|铜钱|白银|银元|铜板|元|币|Z|z)$`,
  'u',
);

const PERSON_EXACT_RE =
  /^(?:人|人员|商队|车队|马车|伤员|病人|俘虏|囚犯|犯人|人质|孩子|小孩|少年|少女|儿童|老人|老者|使者|信使|村民|镇民|居民|平民|难民|贵族|小姐|公子|夫人|大人|首领|头目|同伴|队友|队员|护卫|侍卫|士兵|俘兵|学徒|宾客|客人|旅人|游客|向导)$/;

const ABSTRACT_EXACT_RE =
  /^(?:消息|情报|口信|信讯|讯息|信息|报告|汇报|战报|情况|结果|进展|进度|真相|线索|秘密|秘闻|传闻|申请|事|此事|这件事|那件事|事宜|事务|事情|工作|任务|委托|职责|责任|权力|权利|命令|指令|指示|通知|答复|回复|回话|话|决定|答案|方案|计划|安排|处理|后背|命运|未来|信任|性命|生命|灵魂|机会|时间|精力|力量)$/;
const ABSTRACT_SUFFIX_RE =
  /(?:报告|汇报|申请|消息|情报|口信|情况|结果|真相|线索|事宜|事务|工作|任务|职责|计划|方案|通知|答复|决定|手续)$/;
const RECIPIENT_POSTPOSITION_RE = /^(?:手中|手上|手里|处|那里|那儿|面前)/u;
const ACCEPTANCE_ACTION_ONLY_RE =
  /^(?:手中|手上|手里|处|那里|那儿|面前)?(?:亲手|当面|亲自|妥善)?(?:点数|清点|验收|核收|查收|签收|接收|收下|核验|检验|查验|点数验收|清点验收|处理|处置|保管|负责|办理)*$/u;

function isRecord(value: unknown): value is Row {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function entry(collection: unknown, key: string) {
  const items = row(collection);
  return Object.prototype.hasOwnProperty.call(items, key) ? items[key] : undefined;
}

function signature(item: Row): Row {
  const copy: Row = { ...item, 数量: 0 };
  if (copy._隐藏 === false) delete copy._隐藏;
  return copy;
}

function bagCount(owner: Row, item: string): number {
  const bag = owner.背包;
  if (bag === undefined) return 0;
  if (!isRecord(bag)) throw new Error('无法核对交付背包，请检查角色数据');
  const value = entry(bag, item);
  if (value === undefined) return 0;
  if (!isRecord(value)) throw new Error('交付物品数据结构无效');
  const count = value.数量;
  if (typeof count !== 'number' || !Number.isSafeInteger(count) || count <= 0) {
    throw new Error('交付物品数量无效');
  }
  return count;
}

/** 读取任意有限正数库存数量（供允许小数数量的赠礼隔离与核销使用，避免小数被整数校验吞掉）。 */
function bagAmount(owner: Row, item: string): number {
  const bag = owner.背包;
  if (bag === undefined) return 0;
  if (!isRecord(bag)) throw new Error('无法核对交付背包，请检查角色数据');
  const value = entry(bag, item);
  if (value === undefined) return 0;
  if (!isRecord(value)) throw new Error('交付物品数据结构无效');
  const count = value.数量;
  if (typeof count !== 'number' || !Number.isFinite(count) || count <= 0) {
    throw new Error('交付物品数量无效');
  }
  return count;
}

function bagSnapshot(owner: Row, item: string): Row | undefined {
  const value = entry(owner.背包, item);
  return isRecord(value) ? signature(value) : undefined;
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function parseChineseSection(
  section: string,
  allowLeadingZero: boolean,
  implicitUnitAfterWan = false,
): number | undefined {
  if (!section) return undefined;
  let total = 0;
  let currentDigit: number | null = null;
  let lastUnit = 10000;
  let sawZero = false;
  let hadZeroBeforeDigit = false;
  let hasAny = false;

  for (let i = 0; i < section.length; i++) {
    const ch = section[i];
    if (ch === '零' || ch === '〇') {
      if ((i === 0 && !allowLeadingZero) || sawZero || currentDigit !== null) return undefined;
      sawZero = true;
      continue;
    }
    const digit = CN_DIGIT[ch];
    if (digit !== undefined) {
      if (currentDigit !== null) return undefined;
      if ((ch === '两' || ch === '兩') && (total > 0 || sawZero)) {
        const next = section[i + 1];
        if (!next || !(next === '百' || next === '佰' || next === '千' || next === '仟')) {
          return undefined;
        }
      }
      currentDigit = digit;
      hadZeroBeforeDigit = sawZero;
      sawZero = false;
      hasAny = true;
      continue;
    }
    const unit = CN_UNIT[ch];
    if (unit !== undefined) {
      if (unit >= lastUnit) return undefined;
      if (unit === 10) {
        if (currentDigit === null && (total > 0 || sawZero)) return undefined;
        if (currentDigit !== null && (section[i - 1] === '两' || section[i - 1] === '兩')) {
          return undefined;
        }
      } else if (currentDigit === null) {
        return undefined;
      }
      total += (currentDigit ?? 1) * unit;
      currentDigit = null;
      lastUnit = unit;
      sawZero = false;
      hadZeroBeforeDigit = false;
      hasAny = true;
      continue;
    }
    return undefined;
  }

  if (sawZero || !hasAny) return undefined;
  if (currentDigit !== null) {
    if (lastUnit >= 100 && lastUnit <= 1000 && !hadZeroBeforeDigit) {
      total += currentDigit * (lastUnit / 10);
    } else if (implicitUnitAfterWan && total === 0 && !hadZeroBeforeDigit) {
      total += currentDigit * 1000;
    } else {
      total += currentDigit;
    }
  }
  return total;
}

function parseQuantity(raw: string): number | undefined {
  const normalized = raw
    .trim()
    .replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0));
  if (!normalized) return undefined;
  if (/^[1-9]\d*$/.test(normalized)) {
    const n = Number(normalized);
    return Number.isSafeInteger(n) && n > 0 ? n : undefined;
  }
  const parts = normalized.split(/[万萬]/);
  if (parts.length > 2) return undefined;
  if (parts.length === 1) {
    const val = parseChineseSection(parts[0], false);
    return val !== undefined && Number.isSafeInteger(val) && val > 0 ? val : undefined;
  }
  const high = parseChineseSection(parts[0], false);
  if (high === undefined || high <= 0) return undefined;
  if (!parts[1]) return high * 10000;
  const low = parseChineseSection(parts[1], true, true);
  if (low === undefined) return undefined;
  const result = high * 10000 + low;
  return Number.isSafeInteger(result) && result > 0 ? result : undefined;
}

function isCompletedStatus(status: unknown): boolean {
  if (typeof status !== 'string') return false;
  const text = status.trim();
  if (!text || /未完成|待完成|进行中|未开始|待交付|可结算|失败|放弃|取消/.test(text)) {
    return false;
  }
  return /(?:已完成|已结算|已交付|已完结|已达成|^完成$)/.test(text);
}

function isTerminalStatus(status: unknown): boolean {
  if (typeof status !== 'string') return false;
  return isCompletedStatus(status) || /失败|放弃|取消/.test(status);
}

function knownBagItems(before: Stat, after: Stat): string[] {
  const names = new Set<string>();
  const collect = (stat: Stat) => {
    const heroBag = row(row(stat.主角).背包);
    for (const key of Object.keys(heroBag)) {
      if (safeKey(key)) names.add(key);
    }
    for (const actor of Object.values(row(stat.关系列表))) {
      const bag = row(row(actor).背包);
      for (const key of Object.keys(bag)) {
        if (safeKey(key)) names.add(key);
      }
    }
  };
  collect(before);
  collect(after);
  return [...names].sort((a, b) => b.length - a.length);
}

function knownRecipients(before: Stat, after: Stat): string[] {
  const names = new Set<string>();
  for (const stat of [before, after]) {
    for (const key of Object.keys(row(stat.关系列表))) {
      if (safeKey(key)) names.add(key);
    }
  }
  return [...names].sort((a, b) => b.length - a.length);
}

function matchKnownRecipient(
  candidate: string | undefined,
  recipients: string[],
): string | undefined {
  if (!candidate) return undefined;
  const trimmed = candidate.trim();
  if (!trimmed) return undefined;
  return recipients.find(
    (actor) => trimmed === actor || trimmed.startsWith(actor) || trimmed.includes(actor),
  );
}

function findRecipientInText(text: string, recipients: string[]): string | undefined {
  if (!text || !recipients.length) return undefined;
  let best: { actor: string; index: number } | undefined;
  for (const actor of recipients) {
    const esc = escapeRegExp(actor);
    const patterns = [
      new RegExp(`(?:向|给|予|由|${STRONG_DELIVERY_VERB}|${DIRECTIONAL_SEND_VERB})\\s*${esc}`, 'u'),
      new RegExp(
        `${esc}(?:手中|手上|手里|处|那里|那儿|面前|[^，。；,;！!\\n]{0,8}(?:点数|清点|验收|核收|查收|签收|接收|收下|核验|检验|查验))`,
        'u',
      ),
    ];
    for (const re of patterns) {
      const m = re.exec(text);
      if (m && (best === undefined || m.index < best.index)) {
        best = { actor, index: m.index };
      }
    }
  }
  return best?.actor;
}

function resolveQuestRecipient(
  questData: Row,
  recipients: string[],
  localCandidate?: string,
  clauseText?: string,
): string | undefined {
  const fromLocal = matchKnownRecipient(localCandidate, recipients);
  if (fromLocal) return fromLocal;
  if (clauseText) {
    const fromClause = findRecipientInText(clauseText, recipients);
    if (fromClause) return fromClause;
  }
  const objective = typeof questData.目标 === 'string' ? questData.目标 : '';
  const fromObjective = findRecipientInText(objective, recipients);
  if (fromObjective) return fromObjective;
  for (const field of ['详情', '进展'] as const) {
    const value = questData[field];
    if (typeof value === 'string') {
      const fromField = findRecipientInText(value, recipients);
      if (fromField) return fromField;
    }
  }
  return undefined;
}

function isNonItemWord(
  candidate: string,
  knownItemsSet: ReadonlySet<string>,
  recipients: string[],
): boolean {
  if (knownItemsSet.has(candidate)) return false;
  if (recipients.includes(candidate)) return true;
  if (
    CURRENCY_EXACT_RE.test(candidate) ||
    CURRENCY_SUFFIX_RE.test(candidate) ||
    CURRENCY_WITH_QTY_RE.test(candidate)
  ) {
    return true;
  }
  if (PERSON_EXACT_RE.test(candidate)) return true;
  if (ABSTRACT_EXACT_RE.test(candidate) || ABSTRACT_SUFFIX_RE.test(candidate)) return true;
  return false;
}

function cleanItemCandidate(raw: string): string {
  return raw
    .trim()
    .replace(/^「/, '')
    .replace(/」$/, '')
    .replace(/^的+/, '')
    .replace(/(?:并|后|以|来|等|而已|即可).*$/, '')
    .trim();
}

type LocatedSegment = { text: string; start: number; end: number };

function splitMultiItemSegmentLocated(segment: LocatedSegment): LocatedSegment[] {
  const separatorRe = new RegExp(
    `\\s*(?:以及|、|\\+|＆|&|(?:和|与|及)(?=\\s*(?:「|${NUMERAL_TOKEN}|一批|若干|一些|几|数|全部|所有)))\\s*`,
    'gu',
  );
  const parts: LocatedSegment[] = [];
  let cursor = 0;
  let m: RegExpExecArray | null;
  while ((m = separatorRe.exec(segment.text))) {
    const raw = segment.text.slice(cursor, m.index);
    const trimmed = raw.trim();
    if (trimmed) {
      const lead = raw.indexOf(trimmed);
      parts.push({
        text: trimmed,
        start: segment.start + cursor + lead,
        end: segment.start + cursor + lead + trimmed.length,
      });
    }
    cursor = m.index + m[0].length;
  }
  const tail = segment.text.slice(cursor);
  const trimmedTail = tail.trim();
  if (trimmedTail) {
    const lead = tail.indexOf(trimmedTail);
    parts.push({
      text: trimmedTail,
      start: segment.start + cursor + lead,
      end: segment.start + cursor + lead + trimmedTail.length,
    });
  }
  return parts;
}

function stripLeadingRecipientLocated(
  segment: LocatedSegment,
  recipients: string[],
): LocatedSegment | undefined {
  const trimmed = segment.text.trim();
  const leadOffset = segment.text.indexOf(trimmed);
  for (const actor of recipients) {
    if (trimmed.startsWith(actor)) {
      const afterActor = trimmed.slice(actor.length).trim();
      const rest = afterActor.replace(RECIPIENT_POSTPOSITION_RE, '').trim();
      if (!rest || ACCEPTANCE_ACTION_ONLY_RE.test(rest)) return undefined;
      const restOffset = trimmed.indexOf(rest, actor.length);
      return {
        text: rest,
        start: segment.start + leadOffset + restOffset,
        end: segment.start + leadOffset + restOffset + rest.length,
      };
    }
  }
  if (!trimmed || ACCEPTANCE_ACTION_ONLY_RE.test(trimmed)) return undefined;
  return {
    text: trimmed,
    start: segment.start + leadOffset,
    end: segment.start + leadOffset + trimmed.length,
  };
}

function extractObjectSegments(clause: string, recipients: string[]): LocatedSegment[] {
  const cleaned = clause.replace(REWARD_TAIL_RE, '').trim();
  if (!cleaned) return [];
  const segments: LocatedSegment[] = [];

  const baRe = new RegExp(
    `(?:将|把)\\s*(.+?)\\s*(?:${BA_MANNER_ADVERB}\\s*)*(?:${STRONG_DELIVERY_VERB}|${DIRECTIONAL_SEND_VERB})`,
    'gu',
  );
  let m: RegExpExecArray | null;
  while ((m = baRe.exec(cleaned))) {
    const seg = m[1].trim();
    if (seg) {
      const start = cleaned.indexOf(seg, m.index);
      segments.push({ text: seg, start, end: start + seg.length });
    }
  }
  if (segments.length > 0) return segments;

  const verbFirstRe = new RegExp(
    `(?:${VERB_FIRST_DELIVERY})\\s*(.+?)(?:\\s*(?:给|予|至|到|往|于|并|后|以|来|换取|领取|结算|完成|核收|验收|点数|清点|查收|签收|处理|处置)|$)`,
    'gu',
  );
  while ((m = verbFirstRe.exec(cleaned))) {
    const raw = m[1];
    const start = cleaned.indexOf(raw, m.index);
    const located = stripLeadingRecipientLocated(
      { text: raw, start, end: start + raw.length },
      recipients,
    );
    if (located?.text) segments.push(located);
  }
  return segments;
}

const STRIP_LEADING_QTY_RE = new RegExp(
  `^(?:共计?|一共|合计|约|大约|近|至少)?\\s*${NUMERAL_TOKEN}\\s*(?:${MEASURE_WORDS})?\\s*`,
  'u',
);

type Span = { start: number; end: number };
function overlapsSpan(spans: Span[], start: number, end: number): boolean {
  return spans.some((s) => start < s.end && end > s.start);
}

function extractItemsFromText(
  text: string,
  quest: string,
  questData: Row,
  items: string[],
  knownItemsSet: ReadonlySet<string>,
  recipients: string[],
  clauseText: string,
): { contracts: DeliveryIntent[]; hasUnparsedItem: boolean; candidateItems: string[] } {
  const cleaned = text.replace(REWARD_TAIL_RE, '').trim();
  const contracts: DeliveryIntent[] = [];
  const usedSpans: Span[] = [];
  const matchedItems = new Set<string>();
  const candidateItems = new Set<string>();
  let hasUnparsedItem = false;

  // 1. 书名号「物品」×数量（支持多物品、阿拉伯或中文数字、逐项接收方）
  const bracketRe = new RegExp(
    `「([^「」\\r\\n]+)」\\s*[×xX*]\\s*${NUMERAL_LOOKBEHIND}(${NUMERAL_TOKEN})${NUMERAL_LOOKAHEAD}(?:\\s*(?:→|->|给|予|至)\\s*([^\\s，。；,;和与及、]+))?`,
    'gu',
  );
  let bm: RegExpExecArray | null;
  while ((bm = bracketRe.exec(cleaned))) {
    const item = bm[1].trim();
    const quantity = parseQuantity(bm[2]);
    if (!safeKey(item) || quantity === undefined) {
      hasUnparsedItem = true;
      continue;
    }
    const recipient = resolveQuestRecipient(questData, recipients, bm[3], clauseText);
    contracts.push({ quest, item, quantity, ...(recipient ? { recipient } : {}) });
    usedSpans.push({ start: bm.index, end: bm.index + bm[0].length });
    matchedItems.add(item);
    candidateItems.add(item);
  }

  // 检查是否含有未配齐有效正整数数量的书名号物品（如「草药」×若干 或 交付「草药」给药商）
  const bareBracketRe = /「([^「」\r\n]+)」/gu;
  let bbm: RegExpExecArray | null;
  while ((bbm = bareBracketRe.exec(cleaned))) {
    if (overlapsSpan(usedSpans, bbm.index, bbm.index + bbm[0].length)) continue;
    const item = bbm[1].trim();
    if (safeKey(item) && !isNonItemWord(item, knownItemsSet, recipients)) {
      hasUnparsedItem = true;
      candidateItems.add(item);
    }
  }

  // 2. 已知背包物品（按长度降序，支持阿拉伯和中文数字及「物品×数量」）
  for (const item of items) {
    const escaped = escapeRegExp(item);
    const beforeRe = new RegExp(
      `${NUMERAL_LOOKBEHIND}(${NUMERAL_TOKEN})${NUMERAL_LOOKAHEAD}\\s*(?:${MEASURE_WORDS})?\\s*${escaped}`,
      'gu',
    );
    let m: RegExpExecArray | null;
    while ((m = beforeRe.exec(cleaned))) {
      if (overlapsSpan(usedSpans, m.index, m.index + m[0].length)) continue;
      const quantity = parseQuantity(m[1]);
      if (quantity === undefined) continue;
      const recipient = resolveQuestRecipient(questData, recipients, undefined, clauseText);
      contracts.push({ quest, item, quantity, ...(recipient ? { recipient } : {}) });
      usedSpans.push({ start: m.index, end: m.index + m[0].length });
      matchedItems.add(item);
      candidateItems.add(item);
    }

    const afterRe = new RegExp(
      `${escaped}\\s*[×xX*]\\s*${NUMERAL_LOOKBEHIND}(${NUMERAL_TOKEN})${NUMERAL_LOOKAHEAD}`,
      'gu',
    );
    while ((m = afterRe.exec(cleaned))) {
      if (overlapsSpan(usedSpans, m.index, m.index + m[0].length)) continue;
      const quantity = parseQuantity(m[1]);
      if (quantity === undefined) continue;
      const recipient = resolveQuestRecipient(questData, recipients, undefined, clauseText);
      contracts.push({ quest, item, quantity, ...(recipient ? { recipient } : {}) });
      usedSpans.push({ start: m.index, end: m.index + m[0].length });
      matchedItems.add(item);
      candidateItems.add(item);
    }

    if (cleaned.includes(item) && !matchedItems.has(item)) {
      candidateItems.add(item);
    }
  }

  // 3. 尚未入包物品（或空包任务）：解析动宾片段内的「数量 + 量词 + 物品名」列表
  const segments = extractObjectSegments(cleaned, recipients);
  const qtyMeasureItemRe = new RegExp(
    `^(?:共计?|一共|合计)?\\s*${NUMERAL_LOOKBEHIND}(${NUMERAL_TOKEN})${NUMERAL_LOOKAHEAD}\\s*(${MEASURE_WORDS})\\s*([^「」\\s，。；,;！!]+)$`,
    'u',
  );
  const plainTimesRe = new RegExp(
    `^([^「」×xX*\\s，。；,;！!]+)\\s*[×xX*]\\s*${NUMERAL_LOOKBEHIND}(${NUMERAL_TOKEN})${NUMERAL_LOOKAHEAD}$`,
    'u',
  );

  for (const seg of segments) {
    for (const part of splitMultiItemSegmentLocated(seg)) {
      // 如果该片段已被步骤 1/2 完整覆盖，跳过避免重复计件
      if (overlapsSpan(usedSpans, part.start, part.end)) continue;

      const qm = qtyMeasureItemRe.exec(part.text);
      if (qm) {
        const quantity = parseQuantity(qm[1]);
        const item = cleanItemCandidate(qm[3]);
        if (quantity !== undefined && safeKey(item)) {
          if (!isNonItemWord(item, knownItemsSet, recipients)) {
            const recipient = resolveQuestRecipient(questData, recipients, undefined, clauseText);
            contracts.push({ quest, item, quantity, ...(recipient ? { recipient } : {}) });
            matchedItems.add(item);
            candidateItems.add(item);
          }
          continue;
        }
      }

      const pt = plainTimesRe.exec(part.text);
      if (pt) {
        const item = cleanItemCandidate(pt[1]);
        const quantity = parseQuantity(pt[2]);
        if (quantity !== undefined && safeKey(item)) {
          if (!isNonItemWord(item, knownItemsSet, recipients)) {
            const recipient = resolveQuestRecipient(questData, recipients, undefined, clauseText);
            contracts.push({ quest, item, quantity, ...(recipient ? { recipient } : {}) });
            matchedItems.add(item);
            candidateItems.add(item);
          }
          continue;
        }
      }

      // 片段包含无法确定精确数量的物品指代（如「一批药瓶」「若干草药」），先排除非物品词
      const stripped = part.text
        .replace(APPROX_QUANTIFIER_RE, '')
        .replace(STRIP_LEADING_QTY_RE, '')
        .replace(new RegExp(`^[${MEASURE_SINGLE_CHAR}]+`), '')
        .trim();
      const candidate = cleanItemCandidate(stripped || part.text);
      if (candidate && safeKey(candidate) && !isNonItemWord(candidate, knownItemsSet, recipients)) {
        hasUnparsedItem = true;
        if (knownItemsSet.has(candidate)) candidateItems.add(candidate);
      }
    }
  }

  return { contracts, hasUnparsedItem, candidateItems: [...candidateItems] };
}

function detectAmbiguousDelivery(
  objective: string,
  questData: Row,
  items: string[],
  knownItemsSet: ReadonlySet<string>,
  recipients: string[],
  existingCandidates: string[],
): AmbiguousDelivery | undefined {
  const clauses = objective
    .split(/[，。；,;！!\n]+/)
    .map((c) => c.trim())
    .filter(Boolean);
  const recipient = resolveQuestRecipient(questData, recipients);
  const mentionedKnownItems = items.filter((item) => objective.includes(item));
  const candidateItems = [...new Set([...existingCandidates, ...mentionedKnownItems])];

  for (const clause of clauses) {
    const cleaned = clause.replace(REWARD_TAIL_RE, '').trim();
    const hasStrongVerb = new RegExp(STRONG_DELIVERY_VERB, 'u').test(cleaned);
    const hasSendVerb = new RegExp(DIRECTIONAL_SEND_VERB, 'u').test(cleaned);
    const hasSplitVerb = new RegExp(SPLIT_HANDOVER_VERB, 'u').test(cleaned);
    const hasAcceptCue = new RegExp(ACCEPTANCE_CUE, 'u').test(cleaned);
    if (!hasStrongVerb && !hasSendVerb && !hasSplitVerb && !hasAcceptCue) continue;

    // 校验动宾片段：若是明确排除的人/护送、货币或抽象词且未提已知背包物品，则不触发误拦
    const segments = extractObjectSegments(cleaned, recipients);
    if (segments.length > 0) {
      const hasPlausibleTarget = segments.some((seg) =>
        splitMultiItemSegmentLocated(seg).some((part) => {
          if (items.some((item) => part.text.includes(item))) return true;
          const rawCandidate = cleanItemCandidate(part.text);
          if (rawCandidate && isNonItemWord(rawCandidate, knownItemsSet, recipients)) return false;
          const stripped = part.text
            .replace(APPROX_QUANTIFIER_RE, '')
            .replace(STRIP_LEADING_QTY_RE, '')
            .replace(/^(?:这|那|该|此|一|几|数|每)+/, '')
            .replace(new RegExp(`^[${MEASURE_SINGLE_CHAR}]+`), '')
            .trim();
          const candidate = cleanItemCandidate(stripped || part.text);
          if (!candidate || !safeKey(candidate)) return false;
          return !isNonItemWord(candidate, knownItemsSet, recipients);
        }),
      );
      if (hasPlausibleTarget) {
        const reason = APPROX_QUANTIFIER_RE.test(cleaned)
          ? '数量表述不明确'
          : '缺少明确交付物品或精确数量';
        return { reason, candidateItems, ...(recipient ? { recipient } : {}) };
      }
      continue;
    }

    // 无明确动宾片段时：若整句含已知背包物品、模糊数量词、书名号物品或强验收提示
    if (mentionedKnownItems.length > 0) {
      return {
        reason: APPROX_QUANTIFIER_RE.test(objective) ? '数量表述不明确' : '缺少明确交付数量',
        candidateItems,
        ...(recipient ? { recipient } : {}),
      };
    }
    if (
      (hasStrongVerb || hasSendVerb || hasSplitVerb || hasAcceptCue) &&
      (APPROX_QUANTIFIER_RE.test(cleaned) || /「[^「」\r\n]+」/.test(cleaned))
    ) {
      return {
        reason: '缺少明确交付物品或精确数量',
        candidateItems,
        ...(recipient ? { recipient } : {}),
      };
    }
  }

  return undefined;
}

function parseQuestTargets(quest: string, structured: unknown): QuestTarget[] {
  const parsed = questTargetFieldSchema.safeParse(structured);
  if (!parsed.success) {
    throw new Error(`任务「${quest}」的交付目标格式无效`);
  }
  return Array.isArray(parsed.data) ? parsed.data : [parsed.data];
}

function extractDeliveryFromObjective(
  quest: string,
  questData: Row,
  items: string[],
  recipients: string[],
): QuestDeliveryExtraction {
  const objective = typeof questData.目标 === 'string' ? questData.目标.trim() : '';
  if (!objective) return { kind: 'none' };
  if (!ANY_DELIVERY_CUE_RE.test(objective)) return { kind: 'none' };

  const knownItemsSet = new Set(items);
  const contracts: DeliveryIntent[] = [];
  const extraCandidates = new Set<string>();
  let sawUnparsedPart = false;

  // 1. 显式「交付目标：...」结构化文本（支持单物品及多物品列表）
  const explicitHeader = /交付目标[:：]\s*([^。；;\n]+)/u.exec(objective);
  if (explicitHeader) {
    const body = explicitHeader[1];
    const trailingRecipientMatch = /(?:→|->|给|予|至)\s*([^\s，。；,;]+)\s*$/u.exec(body);
    const pairRe = new RegExp(
      `「?([^「」×xX*\\s，。；,;和与及、→>-]+)」?\\s*[×xX*]\\s*${NUMERAL_LOOKBEHIND}(${NUMERAL_TOKEN})${NUMERAL_LOOKAHEAD}(?:\\s*(?:→|->|给|予|至)\\s*([^\\s，。；,;和与及、]+))?`,
      'gu',
    );
    let m: RegExpExecArray | null;
    while ((m = pairRe.exec(body))) {
      const item = m[1].trim();
      const quantity = parseQuantity(m[2]);
      if (!safeKey(item) || quantity === undefined) continue;
      const recipient = resolveQuestRecipient(
        questData,
        recipients,
        m[3] ?? trailingRecipientMatch?.[1],
        body,
      );
      contracts.push({ quest, item, quantity, ...(recipient ? { recipient } : {}) });
    }
    if (contracts.length > 0) {
      return { kind: 'contracts', contracts };
    }
  }

  // 2. 分句提取：对所有含交付动词的分句提取单/多物品契约
  const clauses = objective
    .split(/[，。；,;！!\n]+/)
    .map((c) => c.trim())
    .filter(Boolean);
  for (const clause of clauses) {
    if (!CLAUSE_DELIVERY_VERB_RE.test(clause)) continue;
    const extracted = extractItemsFromText(
      clause,
      quest,
      questData,
      items,
      knownItemsSet,
      recipients,
      clause,
    );
    contracts.push(...extracted.contracts);
    if (extracted.hasUnparsedItem) sawUnparsedPart = true;
    for (const c of extracted.candidateItems) extraCandidates.add(c);
  }

  // 3. 跨分句承接（如「采集二十株草药，送交药商」：前句采集、后句 bare 交付）
  if (contracts.length === 0) {
    for (let i = 0; i < clauses.length; i++) {
      if (!ACQUIRE_VERB_RE.test(clauses[i])) continue;
      const hasFollowingDelivery = clauses
        .slice(i + 1)
        .some((c) => CLAUSE_DELIVERY_VERB_RE.test(c) || new RegExp(ACCEPTANCE_CUE, 'u').test(c));
      if (!hasFollowingDelivery) continue;
      const synthetic = `交付${clauses[i].replace(ACQUIRE_VERB_RE, '')}`;
      const extracted = extractItemsFromText(
        synthetic,
        quest,
        questData,
        items,
        knownItemsSet,
        recipients,
        objective,
      );
      contracts.push(...extracted.contracts);
      if (extracted.hasUnparsedItem) sawUnparsedPart = true;
      for (const c of extracted.candidateItems) extraCandidates.add(c);
    }
  }

  if (contracts.length > 0) {
    if (sawUnparsedPart) {
      const recipient = resolveQuestRecipient(questData, recipients);
      const exactItems = new Set(contracts.map((c) => c.item));
      const remainingCandidates = [...extraCandidates].filter((c) => !exactItems.has(c));
      return {
        kind: 'contracts',
        contracts,
        ambiguous: {
          reason: '多物品交付中包含未明确数量的条目',
          candidateItems: remainingCandidates,
          ...(recipient ? { recipient } : {}),
        },
      };
    }
    return { kind: 'contracts', contracts };
  }

  // 4. Fail-closed：明显包含交货要求却无法确定精确物品/数量，返回 ambiguous
  const ambiguous = detectAmbiguousDelivery(
    objective,
    questData,
    items,
    knownItemsSet,
    recipients,
    [...extraCandidates],
  );
  if (ambiguous) {
    return { kind: 'ambiguous', ...ambiguous };
  }
  return { kind: 'none' };
}

/** 从任务条目中提取明确交付契约。无明确交付目标时返回 none，有交货线索但不完整时返回 ambiguous。 */
function extractQuestDelivery(
  quest: string,
  questData: Row,
  items: string[],
  recipients: string[],
): QuestDeliveryExtraction {
  if (!safeKey(quest)) return { kind: 'none' };
  const structured = questData.交付目标;
  if (structured !== undefined) {
    const targets = parseQuestTargets(quest, structured);
    return {
      kind: 'contracts',
      contracts: targets.map((t) => ({
        quest,
        item: t.物品,
        quantity: t.数量,
        ...(t.接收方 ? { recipient: t.接收方 } : {}),
      })),
    };
  }
  return extractDeliveryFromObjective(quest, questData, items, recipients);
}

function hasRewardGain(before: Stat, after: Stat, excludedItems: ReadonlySet<string>): boolean {
  const beforeHero = row(before.主角);
  const afterHero = row(after.主角);
  for (const field of ['金钱', '累计经验值']) {
    const b = beforeHero[field];
    const a = afterHero[field];
    if (typeof b === 'number' && typeof a === 'number' && a > b) return true;
  }
  if (
    typeof before.命运点数 === 'number' &&
    typeof after.命运点数 === 'number' &&
    after.命运点数 > before.命运点数
  ) {
    return true;
  }
  const beforeBag = row(beforeHero.背包);
  const afterBag = row(afterHero.背包);
  for (const key of Object.keys(afterBag)) {
    if (excludedItems.has(key)) continue;
    const beforeCount =
      isRecord(beforeBag[key]) && typeof beforeBag[key].数量 === 'number' ? beforeBag[key].数量 : 0;
    const afterCount =
      isRecord(afterBag[key]) && typeof afterBag[key].数量 === 'number' ? afterBag[key].数量 : 0;
    if (afterCount > beforeCount) return true;
  }
  for (const group of ['装备', '技能', '资产'] as const) {
    const bGroup = row(beforeHero[group]);
    const aGroup = row(afterHero[group]);
    for (const key of Object.keys(aGroup)) {
      if (!Object.prototype.hasOwnProperty.call(bGroup, key)) return true;
    }
  }
  const beforeNpcs = row(before.关系列表);
  const afterNpcs = row(after.关系列表);
  for (const actor of Object.keys(afterNpcs)) {
    const bFav = row(beforeNpcs[actor]).好感度;
    const aFav = row(afterNpcs[actor]).好感度;
    if (typeof bFav === 'number' && typeof aFav === 'number' && aFav > bFav) return true;
  }
  return false;
}

function hasValidAmbiguousDeduction(
  before: Stat,
  after: Stat,
  ambiguous: AmbiguousDelivery,
  excludedItems: ReadonlySet<string>,
  inventory?: InventoryFlow[],
  consumedHeroDebit?: ReadonlyMap<string, number>,
  consumedRecipientCredit?: ReadonlyMap<string, ReadonlyMap<string, number>>,
): boolean {
  const heroDebits = new Map<string, number>();
  if (inventory !== undefined) {
    for (const flow of inventory) {
      if (flow.owner === '主角' && flow.debited > 0 && !excludedItems.has(flow.item)) {
        heroDebits.set(flow.item, (heroDebits.get(flow.item) ?? 0) + flow.debited);
      }
    }
  } else {
    const beforeHero = row(before.主角);
    const afterHero = row(after.主角);
    const beforeBag = row(beforeHero.背包);
    for (const key of Object.keys(beforeBag)) {
      if (excludedItems.has(key)) continue;
      const diff = bagCount(beforeHero, key) - bagCount(afterHero, key);
      if (diff > 0) heroDebits.set(key, diff);
    }
  }

  const recipientCredited = (actor: string, item: string): number => {
    const raw =
      inventory !== undefined
        ? inventory
            .filter((f) => f.owner === actor && f.item === item)
            .reduce((sum, f) => sum + f.credited, 0)
        : (() => {
            const rawBefore = entry(before.关系列表, actor);
            const rawAfter = entry(after.关系列表, actor);
            if (!isRecord(rawAfter)) return 0;
            const beforeQty = isRecord(rawBefore) ? bagCount(rawBefore, item) : 0;
            const afterQty = bagCount(rawAfter, item);
            return Math.max(0, afterQty - beforeQty);
          })();
    const used = consumedRecipientCredit?.get(item)?.get(actor) ?? 0;
    return Math.max(0, raw - used);
  };

  const candidates =
    ambiguous.candidateItems.length > 0
      ? ambiguous.candidateItems.filter((item) => !excludedItems.has(item))
      : [...heroDebits.keys()];

  for (const item of candidates) {
    const rawDebited = heroDebits.get(item) ?? 0;
    const debited = Math.max(0, rawDebited - (consumedHeroDebit?.get(item) ?? 0));
    if (debited <= 0) continue;
    if (ambiguous.recipient && recipientCredited(ambiguous.recipient, item) <= 0) continue;
    return true;
  }
  return false;
}

function prepare(stat: Stat, delivery: DeliveryIntent) {
  if (!intent.safeParse(delivery).success) {
    throw new Error('请指定有效的任务、交付物品和正整数数量');
  }
  const quest = lookup(stat.任务列表, delivery.quest);
  if (isCompletedStatus(quest.状态)) {
    throw new Error(`任务「${delivery.quest}」已完成，不能重复交付`);
  }
  if (delivery.recipient) {
    const recipient = lookup(stat.关系列表, delivery.recipient);
    if (recipient.在场 === false) throw new Error('只能向在场人物交付物品');
    if (entry(recipient.装备, delivery.item) !== undefined) {
      throw new Error('接收方已有同名装备，无法核对交付归属');
    }
  }
}

/** 只产生玩家交付行动，不提前扣减库存；允许同回合先采集补齐后再交付。 */
export function deliveryInput(stat: Stat, delivery: DeliveryIntent): string {
  prepare(stat, delivery);
  return delivery.recipient
    ? `我将「${delivery.item}」× ${delivery.quantity} 交付给${delivery.recipient}，结算任务「${delivery.quest}」。`
    : `我交付「${delivery.item}」× ${delivery.quantity}，结算任务「${delivery.quest}」。`;
}

function verifyContract(
  before: Stat,
  after: Stat,
  contract: DeliveryIntent,
  settled: boolean,
  inventory?: InventoryFlow[],
): void {
  const beforeHero = row(before.主角);
  const afterHero = row(after.主角);
  const heroBefore = bagCount(beforeHero, contract.item);
  const heroAfter = bagCount(afterHero, contract.item);
  const heroFlow = inventory?.find((f) => f.owner === '主角' && f.item === contract.item);

  let heroDebited: number;
  if (inventory !== undefined) {
    if (heroFlow?.creditAfterDebit) {
      throw new Error(`任务「${contract.quest}」交付异常：扣减后存在回补，请核对结算结果`);
    }
    const expectedHeroAfter = heroFlow ? heroFlow.after : heroBefore;
    if (heroAfter !== expectedHeroAfter) {
      throw new Error(`任务「${contract.quest}」的交付物品数量被规则间接改写，请核对结算结果`);
    }
    heroDebited = heroFlow?.debited ?? 0;
  } else {
    heroDebited = heroBefore - heroAfter;
  }

  let recipientReceived = 0;
  let recipientFlow: InventoryFlow | undefined;
  let beforeRecipient: Row | undefined;
  let afterRecipient: Row | undefined;
  if (contract.recipient) {
    const rawBefore = entry(before.关系列表, contract.recipient);
    if (isRecord(rawBefore) && rawBefore._隐藏 === true) {
      throw new Error('不能向隐藏人物交付物品');
    }
    beforeRecipient = isRecord(rawBefore) ? rawBefore : undefined;
    afterRecipient = lookup(after.关系列表, contract.recipient);
    const recBefore = beforeRecipient ? bagCount(beforeRecipient, contract.item) : 0;
    const recAfter = bagCount(afterRecipient, contract.item);
    recipientFlow = inventory?.find(
      (f) => f.owner === contract.recipient && f.item === contract.item,
    );
    if (inventory !== undefined) {
      const expectedRecAfter = recipientFlow ? recipientFlow.after : recBefore;
      if (recAfter !== expectedRecAfter || (recipientFlow?.debited ?? 0) > 0) {
        throw new Error(`任务「${contract.quest}」的接收方库存异常，无法完成交付结算`);
      }
      recipientReceived = recipientFlow?.credited ?? 0;
    } else {
      recipientReceived = recAfter - recBefore;
    }
  }

  // 核对交付物品属性与同名装备/第三方隔离
  const snapshots: Row[] = [];
  for (const snap of [
    bagSnapshot(beforeHero, contract.item),
    bagSnapshot(afterHero, contract.item),
    ...(heroFlow?.snapshots ?? []),
    ...(beforeRecipient ? [bagSnapshot(beforeRecipient, contract.item)] : []),
    ...(afterRecipient ? [bagSnapshot(afterRecipient, contract.item)] : []),
    ...(recipientFlow?.snapshots ?? []),
  ]) {
    if (snap) snapshots.push(snap);
  }
  if (snapshots.some((snap) => !deepEqualVars(snap, snapshots[0]))) {
    throw new Error(`任务「${contract.quest}」交付物品「${contract.item}」属性不一致`);
  }

  const unchanged = (a: Row, b: Row, group: '装备' | '背包') =>
    deepEqualVars(entry(a[group], contract.item), entry(b[group], contract.item));
  if (!unchanged(beforeHero, afterHero, '装备')) {
    throw new Error(`任务「${contract.quest}」交付不能同时改变同名装备`);
  }
  if (contract.recipient) {
    const beforeNpcs = row(before.关系列表);
    const afterNpcs = row(after.关系列表);
    for (const actor of new Set([...Object.keys(beforeNpcs), ...Object.keys(afterNpcs)])) {
      const a = row(entry(beforeNpcs, actor));
      const b = row(entry(afterNpcs, actor));
      if (!unchanged(a, b, '装备') || (actor !== contract.recipient && !unchanged(a, b, '背包'))) {
        throw new Error(
          `任务「${contract.quest}」交付不能同时改变同名装备或其他人物持有的同名物品`,
        );
      }
    }
  }

  if (settled) {
    if (heroDebited !== contract.quantity) {
      throw new Error(
        `任务「${contract.quest}」交付未结清。需要从主角背包扣减「${contract.item}」× ${contract.quantity}，实际扣减 ${heroDebited}。`,
      );
    }
    if (contract.recipient && recipientReceived !== contract.quantity) {
      throw new Error(
        `任务「${contract.quest}」交付未结清。「${contract.item}」需转入${contract.recipient}背包 ${contract.quantity} 件，实际收到 ${recipientReceived} 件。`,
      );
    }
  } else if (heroDebited !== 0 || (contract.recipient && recipientReceived !== 0)) {
    throw new Error(`任务「${contract.quest}」尚未完成结算，交付物品数量不应发生变动`);
  }
}

type TurnObligation = {
  quest: string;
  item: string;
  quantity: number;
  recipient?: string;
  exact: boolean;
  totalRequired: number;
  priorDelivered: number;
};

type ActiveQuestCandidate = {
  quest: string;
  requirements: DeliveryRequirement[];
  priorDelivered: Map<string, number>;
  changedThisTurn: boolean;
  beforeQuest?: Row;
  afterQuest: Row;
};

type QuestDeliveryContext = {
  gift?: GiftIntent;
  input?: string;
  text?: string;
};

const PROGRESS_TEXT_FIELDS = [
  '进展',
  '进度',
  '当前进度',
  '交付进度',
  '交付进展',
  '阶段进展',
] as const;
const STRUCTURED_PROGRESS_FIELDS = [
  '已交',
  '已交付',
  '已交数量',
  '已交付数量',
  '交付进度',
] as const;

const PROGRESS_NEGATION_RE = new RegExp(
  `(?:尚未|还未|暂未|并未|没有|仍未|未曾)(?:交货|交付|交出|提交|递交|上缴|送至|送到|交)|(?<![0-9０-９一二两兩三四五六七八九十拾百佰千仟${MEASURE_SINGLE_CHAR}])未(?:交货|交付)|已(?:经|累计|共)?(?:交付?|交货|交出|收[到下]|点收|验收|登记|入库)\\s*[0０零〇](?![0-9０-９])|(?<![0-9０-９])[0０]\\s*\\/\\s*[1-9１-９]|不计(?:入)?(?:委托|任务)|不抵(?:扣|消)?(?:委托|任务)|不算(?:作|入)?(?:委托|任务)|不(?:交|提交|交付)(?:委托|任务)|私人(?:赠礼|谢礼|礼物|馈赠)|私下(?:赠(?:送|予|给)?|送给?)`,
  'u',
);

const POSITIVE_PROGRESS_CUE_RE = new RegExp(
  `已(?:经|累计|共|经累计)?(?:交付|交货|交出|交至|交到|交回|交还|交了|交|递交|上缴|上交|送至|送到|送交|转交|移交|提交|收下|收到|接收|点收|验收|清点|登记|入库)|(?:首批|第[一二三四五六七八九十0-9０-９]+批|分批|先交|先送|先递|部分(?:交付|交货|提交|交出)|本(?:轮|次|批)(?:交付|交货|交出|交了|递交|上缴|送至)|再交|又交)|(?<![准备计划打算待需要求将尚未未不无没勿别])(?:交付|交出|递交|上缴|送交|转交|提交|收下|收到|点收|验收|清点|登记|入库)了|(?<![准备计划打算待需要求将尚未未不无没勿别])交了|(?<![准备计划打算待需要求将尚未未不无没勿别])(?:交付|交货|交出|交至|交到|递交|上缴|送至|送到|收到|收下|验收|清点|登记|入库)\\s*(?:首批|部分|分批|「|${NUMERAL_TOKEN})|(?:还差|尚差|尚欠|尚缺|还欠|还缺)|(?<![0-9０-９])[1-9１-９][0-9０-９]*\\s*\\/\\s*[1-9１-９][0-9０-９]*`,
  'u',
);

const OBJECTIVE_PROGRESS_CUE_RE =
  /已(?:经|累计|共)?(?:交付|交货|交出|交|收[到下]|验收|登记|入库)|首批|分批|(?:还差|尚差|尚欠|尚缺|还欠|还缺)|(?<![0-9０-９])[1-9１-９][0-9０-９]*\s*\/\s*[1-9１-９][0-9０-９]*/u;

const TURN_EXCLUSION_RE =
  /不计(?:入)?(?:委托|任务)|不抵(?:扣|消)?(?:委托|任务)|不算(?:作|入)?(?:委托|任务)|不(?:交|提交|交付|抵)(?:委托|任务)|与(?:委托|任务)无关|(?:委托|任务)(?:尚未|还未|暂未|并未|没有|仍未|未)(?:交货|交付)|私人(?:赠礼|谢礼|礼物|馈赠)|私下(?:赠(?:送|予|给)?|送给?)|仅作(?:私人)?(?:赠礼|谢礼|礼物)/u;

const TURN_QUEST_HANDOVER_RE =
  /(?:(?<![不未非没勿别])(?:交付|交货|交出|交至|交到|递交|上缴|送至|送到|提交|登记|验收)[^，,。；;！!？?\n不未非没无勿别]{0,14}(?:委托|任务)|(?:委托|任务|首批|分批)[^，,。；;！!？?\n不未非没无勿别]{0,14}(?<![尚未还未暂未并未没有仍未不未非没勿别])(?:交付|交货|交出|交了|交至|交到|递交|上缴|送至|送到|提交|登记|验收)|(?<![不未非没勿别])计入(?:委托|任务)|(?<![不未非没勿别])抵(?:扣|消)(?:委托|任务))/u;

function isTurnNonQuestExcluded(input?: string, text?: string): boolean {
  const inputText = input?.trim() ?? '';
  const bodyText = text?.trim() ?? '';
  if (inputText && TURN_EXCLUSION_RE.test(inputText) && !TURN_QUEST_HANDOVER_RE.test(inputText)) {
    return true;
  }
  if (
    bodyText &&
    TURN_EXCLUSION_RE.test(bodyText) &&
    !TURN_QUEST_HANDOVER_RE.test(bodyText) &&
    !TURN_QUEST_HANDOVER_RE.test(inputText)
  ) {
    return true;
  }
  return false;
}

function extractChangedText(beforeText: string | undefined, afterText: string): string {
  const afterTrimmed = afterText.trim();
  if (!afterTrimmed) return '';
  const beforeTrimmed = beforeText?.trim() ?? '';
  if (!beforeTrimmed) return afterTrimmed;
  if (beforeTrimmed === afterTrimmed) return '';
  if (afterTrimmed.startsWith(beforeTrimmed)) {
    const rest = afterTrimmed.slice(beforeTrimmed.length);
    if (/^[\s，,。；;！!？?（(【\[:：—\-·]/.test(rest)) {
      return rest.trim();
    }
  }
  const splitClauses = (s: string) =>
    s
      .split(/[，,。；;！!？?\n]+/)
      .map((part) => part.trim())
      .filter(Boolean);
  const beforeSet = new Set(splitClauses(beforeTrimmed));
  const added = splitClauses(afterTrimmed).filter((clause) => !beforeSet.has(clause));
  return added.join('，');
}

function nonNegativeInt(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : undefined;
}

// 同一句的并列物品可以共用「已交付」等前缀，但不能共用数量或跨动作借用前缀。
function progressByItem(text: string, requirements: DeliveryRequirement[]): Map<string, string> {
  if (!text) return new Map();
  if (requirements.length === 1) return new Map([[requirements[0].item, text]]);
  const names = requirements
    .map((r) => r.item)
    .sort((a, b) => b.length - a.length)
    .map(escapeRegExp)
    .join('|');
  const itemRe = new RegExp(
    `(?:${NUMERAL_TOKEN}\\s*(?:${MEASURE_WORDS})?\\s*)?「?(${names})」?(?:\\s*[×xX*]\\s*${NUMERAL_TOKEN})?`,
    'gu',
  );
  const result = new Map<string, string>();
  for (const clause of text.split(/[，,。；;！!？?\n]+/)) {
    const matches = [...clause.matchAll(itemRe)];
    let cursor = 0;
    let prefix = '';
    for (const m of matches) {
      const between = clause.slice(cursor, m.index).trim();
      if (!cursor || !/^(?:和|与|及|以及|、|\+|＆|&)$/u.test(between)) prefix = between;
      const fragment = matches.length === 1 ? clause : prefix + m[0];
      const item = m[1];
      const previous = result.get(item);
      result.set(item, previous ? previous + '，' + fragment : fragment);
      cursor = m.index + m[0].length;
    }
  }
  return result;
}

function extractStatedBatchCap(
  scope: string,
  req: DeliveryRequirement,
  priorForSlot: number,
): number | undefined {
  if (!scope) return undefined;

  let cap: number | undefined;
  const tighten = (candidate: number) => {
    const clamped = Math.max(0, candidate);
    cap = cap === undefined ? clamped : Math.min(cap, clamped);
  };

  // 1. 显式比例 N/M（当分母等于该项总目标数量时表示累计进度）
  const ratioRe = /(?<![0-9０-９])([0-9０-９]+)\s*\/\s*([1-9１-９][0-9０-９]*)/gu;
  for (const m of scope.matchAll(ratioRe)) {
    const numRaw = m[1].replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0));
    const denRaw = m[2].replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0));
    const num = Number(numRaw);
    const den = Number(denRaw);
    if (Number.isSafeInteger(num) && Number.isSafeInteger(den) && den === req.quantity) {
      tighten(num - priorForSlot);
    }
  }

  // 2. 显式累计交货（如「已累计交付 15 株」）
  const cumulativeRe = new RegExp(
    `已(?:累计|总共|共计|共)\\s*(?:交付?|交货|交出|交回|交还|递交|上缴|送至|送到|收[到下]|验收|清点|登记|入库)?\\s*(?:(?:委托|任务|「[^」]+」)\\s*[×xX*]?\\s*)?(${NUMERAL_TOKEN})`,
    'gu',
  );
  for (const m of scope.matchAll(cumulativeRe)) {
    const n = parseQuantity(m[1]);
    if (n !== undefined) tighten(n - priorForSlot);
  }

  // 3. 显式剩余缺口（如「还差 10 株」「尚欠 5 株」）
  const deficitRe = new RegExp(
    `(?:还差|尚差|尚欠|尚缺|还欠|还缺|仍需(?:交付|交)?|尚需(?:交付|交)?)\\s*(?:(?:委托|任务|「[^」]+」)\\s*[×xX*]?\\s*)?(${NUMERAL_TOKEN})`,
    'gu',
  );
  for (const m of scope.matchAll(deficitRe)) {
    const n = parseQuantity(m[1]);
    if (n !== undefined) tighten(req.quantity - n - priorForSlot);
  }

  // 4. 显式单批数量（如「本次交付 10 株」「首批交了 5 株」「再交 5 株」）
  const batchRe = new RegExp(
    `(?:本(?:轮|次|批)|首批|第[一二三四五六七八九十0-9０-９]+批|再|又|新)\\s*(?:交付?|交货|交出|交了|递交|上缴|送至|送到|收[到下]|验收|清点|登记|入库)?\\s*(?:(?:委托|任务|「[^」]+」)\\s*[×xX*]?\\s*)?(${NUMERAL_TOKEN})`,
    'gu',
  );
  for (const m of scope.matchAll(batchRe)) {
    const n = parseQuantity(m[1]);
    if (n !== undefined) tighten(n);
  }

  // 5. 一般已交/收到数量（如「任务已交 10 株」「药商已收到 10 株草药」）
  const deliveredRe = new RegExp(
    `(?:已(?:经)?(?:交付?|交货|交出|交至|交到|交回|交还|递交|上缴|送至|送到|转交|提交|收[到下]|验收|清点|登记|入库)|(?:交付|交出|递交|上缴|转交|收下|收到|验收|清点|登记|入库)了|交了)\\s*(?:(?:委托|任务|「[^」]+」)\\s*[×xX*]?\\s*)?(${NUMERAL_TOKEN})`,
    'gu',
  );
  for (const m of scope.matchAll(deliveredRe)) {
    const n = parseQuantity(m[1]);
    if (n !== undefined) {
      if (priorForSlot === 0) {
        tighten(n);
      } else if (n > priorForSlot) {
        tighten(n - priorForSlot);
      } else {
        tighten(n);
      }
    }
  }

  return cap;
}

type PartialAssociation = {
  associated: boolean;
  textByItem: Map<string, string>;
  structuredCapByItem: Map<string, number>;
  structuredCapAll?: number;
};

function assessQuestPartialAssociation(aq: ActiveQuestCandidate): PartialAssociation {
  const empty: PartialAssociation = {
    associated: false,
    textByItem: new Map(),
    structuredCapByItem: new Map(),
  };
  if (!aq.changedThisTurn) return empty;

  let associated = false;
  let structuredCapAll: number | undefined;
  const structuredCapByItem = new Map<string, number>();

  for (const field of STRUCTURED_PROGRESS_FIELDS) {
    const afterVal = aq.afterQuest[field];
    const beforeVal = aq.beforeQuest?.[field];
    const afterNum = nonNegativeInt(afterVal);
    if (afterNum !== undefined) {
      const beforeNum = nonNegativeInt(beforeVal) ?? 0;
      if (afterNum > beforeNum) {
        associated = true;
        const delta = afterNum - beforeNum;
        structuredCapAll =
          structuredCapAll === undefined ? delta : Math.min(structuredCapAll, delta);
      }
      continue;
    }
    if (field === '交付进度' && isRecord(afterVal)) {
      const beforeObj = isRecord(beforeVal) ? beforeVal : {};
      for (const [itemName, rawCount] of Object.entries(afterVal)) {
        const afterItemNum = nonNegativeInt(rawCount);
        if (afterItemNum === undefined) continue;
        const beforeItemNum = nonNegativeInt(beforeObj[itemName]) ?? 0;
        // 保留零增量，避免其他物品的进展把本项的自用扣减计成交货。
        const delta = Math.max(0, afterItemNum - beforeItemNum);
        if (delta > 0 || aq.requirements.length > 1) structuredCapByItem.set(itemName, delta);
        if (delta > 0) associated = true;
      }
    }
  }

  const deltaParts: string[] = [];
  for (const field of PROGRESS_TEXT_FIELDS) {
    const afterVal = aq.afterQuest[field];
    if (typeof afterVal !== 'string') continue;
    const beforeVal = aq.beforeQuest?.[field];
    const beforeStr = typeof beforeVal === 'string' ? beforeVal : undefined;
    const delta = extractChangedText(beforeStr, afterVal);
    if (!delta) continue;
    if (PROGRESS_NEGATION_RE.test(delta)) {
      return empty;
    }
    if (POSITIVE_PROGRESS_CUE_RE.test(delta)) {
      associated = true;
      deltaParts.push(delta);
    }
  }

  // 仅对已存在任务在「目标」字段中写入明确阶段进展（如「已交 10 株，还差 10 株」）时视为关联，
  // 绝不把新接任务的静态「目标：交付 20 株」误判为本回合已交货。
  if (aq.beforeQuest !== undefined && typeof aq.afterQuest.目标 === 'string') {
    const beforeObjStr = typeof aq.beforeQuest.目标 === 'string' ? aq.beforeQuest.目标 : undefined;
    const objDelta = extractChangedText(beforeObjStr, aq.afterQuest.目标);
    if (objDelta) {
      if (PROGRESS_NEGATION_RE.test(objDelta)) {
        return empty;
      }
      if (OBJECTIVE_PROGRESS_CUE_RE.test(objDelta)) {
        associated = true;
        deltaParts.push(objDelta);
      }
    }
  }

  if (!associated) return empty;
  return {
    associated: true,
    textByItem: progressByItem(deltaParts.join('，'), aq.requirements),
    structuredCapByItem,
    ...(structuredCapAll !== undefined ? { structuredCapAll } : {}),
  };
}

function computeGiftExcludedSupply(
  before: Stat,
  after: Stat,
  gift: GiftIntent,
  inventory?: InventoryFlow[],
): number {
  const beforeHero = row(before.主角);
  const afterHero = row(after.主角);
  let heroBefore: number;
  let heroAfter: number;
  let recBefore: number;
  let recAfter: number;
  try {
    heroBefore = bagAmount(beforeHero, gift.item);
    heroAfter = bagAmount(afterHero, gift.item);
    const rawBeforeRec = entry(before.关系列表, gift.recipient);
    const rawAfterRec = entry(after.关系列表, gift.recipient);
    recBefore = isRecord(rawBeforeRec) ? bagAmount(rawBeforeRec, gift.item) : 0;
    recAfter = isRecord(rawAfterRec) ? bagAmount(rawAfterRec, gift.item) : 0;
  } catch {
    return 0;
  }
  const netHeroSpent = Math.max(0, heroBefore - heroAfter);
  const netRecReceived = Math.max(0, recAfter - recBefore);
  if (netHeroSpent === gift.quantity && netRecReceived === gift.quantity) {
    return gift.quantity;
  }
  const heroFlow = inventory?.find((f) => f.owner === '主角' && f.item === gift.item);
  const recFlow = inventory?.find((f) => f.owner === gift.recipient && f.item === gift.item);
  const flowHeroDebited = inventory !== undefined ? (heroFlow?.debited ?? 0) : netHeroSpent;
  const flowRecCredited = inventory !== undefined ? (recFlow?.credited ?? 0) : netRecReceived;
  return Math.max(0, Math.min(gift.quantity, flowHeroDebited, flowRecCredited));
}

function slotKey(item: string, recipient?: string): string {
  return JSON.stringify([item, recipient ?? null]);
}

function canonicalizeRequirements(contracts: DeliveryIntent[]): DeliveryRequirement[] {
  const merged = new Map<string, DeliveryRequirement>();
  for (const c of contracts) {
    const key = slotKey(c.item, c.recipient);
    const existing = merged.get(key);
    if (existing) {
      existing.quantity += c.quantity;
    } else {
      merged.set(key, {
        item: c.item,
        quantity: c.quantity,
        ...(c.recipient ? { recipient: c.recipient } : {}),
      });
    }
  }
  return [...merged.values()].sort((a, b) => {
    const itemCmp = a.item.localeCompare(b.item);
    if (itemCmp !== 0) return itemCmp;
    return (a.recipient ?? '').localeCompare(b.recipient ?? '');
  });
}

/** 校验并读取楼层 runtime.questDeliveries 跨回合已验证交付账本。 */
export function parseQuestDeliveryLedger(raw: unknown): QuestDeliveryLedger {
  if (raw === undefined) return {};
  const parsed = questDeliveryLedgerSchema.safeParse(raw);
  if (!parsed.success) {
    throw new Error('任务交付进度记录损坏');
  }
  const ledger: QuestDeliveryLedger = {};
  for (const [quest, record] of Object.entries(parsed.data)) {
    const reqKeys = new Set<string>();
    for (const req of record.requirements) {
      const k = slotKey(req.item, req.recipient);
      if (reqKeys.has(k)) throw new Error('任务交付进度记录损坏');
      reqKeys.add(k);
    }
    const delKeys = new Set<string>();
    for (const del of record.delivered) {
      const k = slotKey(del.item, del.recipient);
      if (!reqKeys.has(k) || delKeys.has(k)) throw new Error('任务交付进度记录损坏');
      delKeys.add(k);
    }
    ledger[quest] = structuredClone(record);
  }
  return ledger;
}

function getPriorDeliveredMap(
  ledger: QuestDeliveryLedger,
  quest: string,
  requirements: DeliveryRequirement[],
): Map<string, number> {
  const result = new Map<string, number>();
  const prior = Object.prototype.hasOwnProperty.call(ledger, quest) ? ledger[quest] : undefined;
  if (!prior || !deepEqualVars(prior.requirements, requirements)) {
    return result;
  }
  const reqQtyByKey = new Map(requirements.map((r) => [slotKey(r.item, r.recipient), r.quantity]));
  for (const item of prior.delivered) {
    const k = slotKey(item.item, item.recipient);
    const maxQty = reqQtyByKey.get(k);
    if (maxQty !== undefined) {
      result.set(k, Math.min(item.delivered, maxQty));
    }
  }
  return result;
}

function buildDeliveredEntries(
  requirements: DeliveryRequirement[],
  deliveredMap: ReadonlyMap<string, number>,
): DeliveryProgressEntry[] {
  const entries: DeliveryProgressEntry[] = [];
  for (const req of requirements) {
    const k = slotKey(req.item, req.recipient);
    const amount = deliveredMap.get(k) ?? 0;
    if (amount > 0) {
      entries.push({
        item: req.item,
        ...(req.recipient ? { recipient: req.recipient } : {}),
        delivered: Math.min(amount, req.quantity),
      });
    }
  }
  return entries;
}

function verifyItemObligations(
  before: Stat,
  after: Stat,
  item: string,
  group: TurnObligation[],
  allowedExtraRecipients: ReadonlySet<string>,
  inventory?: InventoryFlow[],
  excludedSupply?: { heroDebit: number; byRecipient: ReadonlyMap<string, number> },
): { consumedHeroDebit: number; consumedByRecipient: Map<string, number> } {
  const names = [...new Set(group.map((c) => `「${c.quest}」`))].join('、');
  const beforeHero = row(before.主角);
  const afterHero = row(after.主角);
  const heroBefore = bagCount(beforeHero, item);
  const heroAfter = bagCount(afterHero, item);
  const heroFlow = inventory?.find((f) => f.owner === '主角' && f.item === item);
  const heroDebited =
    inventory !== undefined
      ? (() => {
          if (heroFlow?.creditAfterDebit) {
            throw new Error(`任务${names}交付异常：扣减后存在回补，请核对结算结果`);
          }
          const expectedHeroAfter = heroFlow ? heroFlow.after : heroBefore;
          if (heroAfter !== expectedHeroAfter) {
            throw new Error(`任务${names}的交付物品数量被规则间接改写，请核对结算结果`);
          }
          return heroFlow?.debited ?? 0;
        })()
      : heroBefore - heroAfter;
  const availableHeroDebited = Math.max(0, heroDebited - (excludedSupply?.heroDebit ?? 0));

  const unchanged = (a: Row, b: Row, kind: '装备' | '背包') =>
    deepEqualVars(entry(a[kind], item), entry(b[kind], item));
  if (!unchanged(beforeHero, afterHero, '装备')) {
    throw new Error(`任务${names}交付不能同时改变同名装备`);
  }

  const snapshots: Row[] = [];
  for (const snap of [
    bagSnapshot(beforeHero, item),
    bagSnapshot(afterHero, item),
    ...(heroFlow?.snapshots ?? []),
  ]) {
    if (snap) snapshots.push(snap);
  }

  const byRecipient = new Map<string, { required: number; exact: boolean }>();
  let allHaveRecipient = true;
  for (const c of group) {
    if (!c.recipient) {
      allHaveRecipient = false;
      continue;
    }
    const existing = byRecipient.get(c.recipient) ?? { required: 0, exact: true };
    existing.required += c.quantity;
    existing.exact &&= c.exact;
    byRecipient.set(c.recipient, existing);
  }

  const recipientReceivedMap = new Map<string, number>();
  for (const [recipient] of byRecipient.entries()) {
    const rawBefore = entry(before.关系列表, recipient);
    if (isRecord(rawBefore) && rawBefore._隐藏 === true) {
      throw new Error('不能向隐藏人物交付物品');
    }
    const beforeRec = isRecord(rawBefore) ? rawBefore : undefined;
    const afterRec = lookup(after.关系列表, recipient);
    const recBefore = beforeRec ? bagCount(beforeRec, item) : 0;
    const recAfter = bagCount(afterRec, item);
    const recFlow = inventory?.find((f) => f.owner === recipient && f.item === item);
    const received =
      inventory !== undefined
        ? (() => {
            const expectedRecAfter = recFlow ? recFlow.after : recBefore;
            if (recAfter !== expectedRecAfter || (recFlow?.debited ?? 0) > 0) {
              throw new Error(`任务${names}的接收方库存异常，无法完成交付结算`);
            }
            return recFlow?.credited ?? 0;
          })()
        : recAfter - recBefore;
    recipientReceivedMap.set(recipient, received);
    for (const snap of [
      ...(beforeRec ? [bagSnapshot(beforeRec, item)] : []),
      bagSnapshot(afterRec, item),
      ...(recFlow?.snapshots ?? []),
    ]) {
      if (snap) snapshots.push(snap);
    }
  }

  if (snapshots.some((snap) => !deepEqualVars(snap, snapshots[0]))) {
    throw new Error(`任务${names}交付物品「${item}」属性不一致`);
  }

  const totalRequired = group.reduce((sum, c) => sum + c.quantity, 0);
  const allExact = group.every((c) => c.exact);

  if (allHaveRecipient && byRecipient.size > 0) {
    const beforeNpcs = row(before.关系列表);
    const afterNpcs = row(after.关系列表);
    for (const actor of new Set([...Object.keys(beforeNpcs), ...Object.keys(afterNpcs)])) {
      const a = row(entry(beforeNpcs, actor));
      const b = row(entry(afterNpcs, actor));
      if (!unchanged(a, b, '装备')) {
        throw new Error(`任务${names}交付不能同时改变同名装备或其他人物持有的同名物品`);
      }
      if (!byRecipient.has(actor) && !unchanged(a, b, '背包')) {
        const excludedForActor = excludedSupply?.byRecipient.get(actor) ?? 0;
        const allowExcluded =
          excludedForActor > 0 &&
          (() => {
            try {
              const recBefore = bagAmount(a, item);
              const recAfter = bagAmount(b, item);
              if (inventory !== undefined) {
                const recFlow = inventory.find((f) => f.owner === actor && f.item === item);
                const expectedRecAfter = recFlow ? recFlow.after : recBefore;
                return (
                  Math.abs(recAfter - expectedRecAfter) <= 1e-9 &&
                  (recFlow?.debited ?? 0) === 0 &&
                  Math.abs((recFlow?.credited ?? 0) - excludedForActor) <= 1e-9
                );
              }
              return Math.abs(recAfter - recBefore - excludedForActor) <= 1e-9;
            } catch {
              return false;
            }
          })();
        const allowExtra =
          allowExcluded ||
          (allowedExtraRecipients.has(actor) && !allExact && availableHeroDebited > totalRequired);
        if (!allowExtra) {
          throw new Error(`任务${names}交付不能同时改变同名装备或其他人物持有的同名物品`);
        }
      }
    }
  }

  if (allExact ? availableHeroDebited !== totalRequired : availableHeroDebited < totalRequired) {
    if (group.length === 1 && group[0].priorDelivered > 0) {
      throw new Error(
        `任务「${group[0].quest}」交付未结清。还需从主角背包扣减「${item}」× ${totalRequired}（任务总目标 ${group[0].totalRequired}，此前已交付 ${group[0].priorDelivered}），实际扣减 ${availableHeroDebited}。`,
      );
    }
    throw new Error(
      `任务${names}交付未结清。需要从主角背包扣减「${item}」× ${totalRequired}，实际扣减 ${availableHeroDebited}。`,
    );
  }

  const consumedByRecipient = new Map<string, number>();
  for (const [recipient, info] of byRecipient.entries()) {
    const rawReceived = recipientReceivedMap.get(recipient) ?? 0;
    const received = Math.max(0, rawReceived - (excludedSupply?.byRecipient.get(recipient) ?? 0));
    if (info.exact ? received !== info.required : received < info.required) {
      throw new Error(
        `任务${names}交付未结清。「${item}」需转入${recipient}背包 ${info.required} 件，实际收到 ${received} 件。`,
      );
    }
    consumedByRecipient.set(recipient, info.required);
  }

  return { consumedHeroDebit: totalRequired, consumedByRecipient };
}

function matchPartialExplicitDelivery(
  beforeQuest: Row,
  delivery: DeliveryIntent,
  items: string[],
  recipients: string[],
  priorLedger: QuestDeliveryLedger,
): {
  requirements: DeliveryRequirement[];
  priorDelivered: Map<string, number>;
  matchedSlotKey: string;
  matchedReq: DeliveryRequirement;
} | null {
  const extraction = extractQuestDelivery(delivery.quest, beforeQuest, items, recipients);
  if (extraction.kind !== 'contracts') return null;
  const requirements = canonicalizeRequirements(extraction.contracts);
  const priorDelivered = getPriorDeliveredMap(priorLedger, delivery.quest, requirements);

  const matching = requirements.filter((r) => r.item === delivery.item);
  if (matching.length === 0) return null;

  let matchedReq: DeliveryRequirement | undefined;
  if (matching.length === 1) {
    const only = matching[0];
    if (only.recipient && delivery.recipient !== only.recipient) return null;
    matchedReq = only;
  } else {
    matchedReq = matching.find((r) => r.recipient === delivery.recipient);
    if (!matchedReq) return null;
  }

  const matchedKey = slotKey(matchedReq.item, matchedReq.recipient);
  const priorForSlot = priorDelivered.get(matchedKey) ?? 0;
  const remainingForSlot = Math.max(0, matchedReq.quantity - priorForSlot);
  if (remainingForSlot <= 0 || delivery.quantity > remainingForSlot) return null;

  const remainingAfterSlot = remainingForSlot - delivery.quantity;
  let otherRemaining = 0;
  for (const req of requirements) {
    const k = slotKey(req.item, req.recipient);
    if (k === matchedKey) continue;
    otherRemaining += Math.max(0, req.quantity - (priorDelivered.get(k) ?? 0));
  }

  // 只有在本次转交后任务整体仍有未结清项（或仍含模糊条目）时，才允许任务保持进行中。
  if (remainingAfterSlot <= 0 && otherRemaining <= 0 && !extraction.ambiguous) {
    return null;
  }

  return { requirements, priorDelivered, matchedSlotKey: matchedKey, matchedReq };
}

function hasExplicitTransferActivity(
  before: Stat,
  after: Stat,
  delivery: DeliveryIntent,
  inventory?: InventoryFlow[],
): boolean {
  const beforeHero = row(before.主角);
  const afterHero = row(after.主角);
  const heroFlow = inventory?.find((f) => f.owner === '主角' && f.item === delivery.item);
  const heroDebited =
    inventory !== undefined
      ? (heroFlow?.debited ?? 0)
      : bagCount(beforeHero, delivery.item) - bagCount(afterHero, delivery.item);
  if (heroDebited !== 0) return true;
  if (!delivery.recipient) return false;
  const recFlow = inventory?.find(
    (f) => f.owner === delivery.recipient && f.item === delivery.item,
  );
  if (inventory !== undefined) {
    return (recFlow?.credited ?? 0) !== 0 || (recFlow?.debited ?? 0) !== 0;
  }
  const rawBefore = entry(before.关系列表, delivery.recipient);
  const rawAfter = entry(after.关系列表, delivery.recipient);
  const recBefore = isRecord(rawBefore) ? bagCount(rawBefore, delivery.item) : 0;
  const recAfter = isRecord(rawAfter) ? bagCount(rawAfter, delivery.item) : 0;
  return recAfter !== recBefore;
}

function resolveSettledExplicitDelivery(
  beforeQuest: Row,
  afterQuest: unknown,
  explicitDelivery: DeliveryIntent,
  items: string[],
  recipients: string[],
  priorLedger: QuestDeliveryLedger,
): { obligations: TurnObligation[]; ambiguous?: AmbiguousDelivery } {
  const quest = explicitDelivery.quest;
  let extraction = extractQuestDelivery(quest, beforeQuest, items, recipients);

  if (
    extraction.kind === 'ambiguous' &&
    isRecord(afterQuest) &&
    afterQuest.交付目标 !== undefined
  ) {
    const targets = parseQuestTargets(quest, afterQuest.交付目标);
    extraction = {
      kind: 'contracts',
      contracts: targets.map((t) => ({
        quest,
        item: t.物品,
        quantity: t.数量,
        ...(t.接收方 ? { recipient: t.接收方 } : {}),
      })),
    };
  }

  if (extraction.kind === 'none') {
    return {
      obligations: [
        {
          quest,
          item: explicitDelivery.item,
          quantity: explicitDelivery.quantity,
          ...(explicitDelivery.recipient ? { recipient: explicitDelivery.recipient } : {}),
          exact: true,
          totalRequired: explicitDelivery.quantity,
          priorDelivered: 0,
        },
      ],
    };
  }

  if (extraction.kind === 'ambiguous') {
    if (
      extraction.recipient &&
      explicitDelivery.recipient &&
      explicitDelivery.recipient !== extraction.recipient
    ) {
      throw new Error(
        `任务「${quest}」要求向${extraction.recipient}交付，不能改为向${explicitDelivery.recipient}交付`,
      );
    }
    const effectiveRecipient = explicitDelivery.recipient ?? extraction.recipient;
    const effectiveObligation: TurnObligation = {
      quest,
      item: explicitDelivery.item,
      quantity: explicitDelivery.quantity,
      ...(effectiveRecipient ? { recipient: effectiveRecipient } : {}),
      exact: true,
      totalRequired: explicitDelivery.quantity,
      priorDelivered: 0,
    };
    const remainingCandidates = extraction.candidateItems.filter(
      (item) => item !== explicitDelivery.item,
    );
    if (remainingCandidates.length > 0) {
      return {
        obligations: [effectiveObligation],
        ambiguous: { ...extraction, candidateItems: remainingCandidates },
      };
    }
    return { obligations: [effectiveObligation] };
  }

  const requirements = canonicalizeRequirements(extraction.contracts);
  const priorDelivered = getPriorDeliveredMap(priorLedger, quest, requirements);
  const remainingOf = (req: DeliveryRequirement) => {
    const prior = priorDelivered.get(slotKey(req.item, req.recipient)) ?? 0;
    return { prior, remaining: Math.max(0, req.quantity - prior) };
  };

  const matching = requirements.filter((r) => r.item === explicitDelivery.item);
  const others = requirements.filter((r) => r.item !== explicitDelivery.item);
  const otherObligations: TurnObligation[] = [];
  for (const req of others) {
    const { prior, remaining } = remainingOf(req);
    if (remaining > 0) {
      otherObligations.push({
        quest,
        item: req.item,
        quantity: remaining,
        ...(req.recipient ? { recipient: req.recipient } : {}),
        exact: false,
        totalRequired: req.quantity,
        priorDelivered: prior,
      });
    }
  }

  if (matching.length === 0) {
    return {
      obligations: [
        {
          quest,
          item: explicitDelivery.item,
          quantity: explicitDelivery.quantity,
          ...(explicitDelivery.recipient ? { recipient: explicitDelivery.recipient } : {}),
          exact: true,
          totalRequired: explicitDelivery.quantity,
          priorDelivered: 0,
        },
        ...otherObligations,
      ],
      ...(extraction.ambiguous ? { ambiguous: extraction.ambiguous } : {}),
    };
  }

  if (matching.length === 1) {
    const required = matching[0];
    if (
      required.recipient &&
      explicitDelivery.recipient &&
      explicitDelivery.recipient !== required.recipient
    ) {
      throw new Error(
        `任务「${quest}」要求向${required.recipient}交付「${required.item}」，不能改为向${explicitDelivery.recipient}交付。`,
      );
    }
    const { prior, remaining } = remainingOf(required);
    if (explicitDelivery.quantity < remaining) {
      const detail =
        prior > 0
          ? `任务要求交付「${required.item}」× ${required.quantity}（此前已交付 ${prior}，还需 ${remaining}）`
          : `任务要求交付「${required.item}」× ${required.quantity}`;
      throw new Error(
        `任务「${quest}」交付未结清。${detail}，不能以显式交付数量 ${explicitDelivery.quantity} 降低要求并结单。`,
      );
    }
    const effectiveRecipient = explicitDelivery.recipient ?? required.recipient;
    const merged: TurnObligation = {
      quest,
      item: required.item,
      quantity: explicitDelivery.quantity,
      ...(effectiveRecipient ? { recipient: effectiveRecipient } : {}),
      exact: true,
      totalRequired: required.quantity,
      priorDelivered: prior,
    };
    return {
      obligations: [merged, ...otherObligations],
      ...(extraction.ambiguous ? { ambiguous: extraction.ambiguous } : {}),
    };
  }

  // 同一任务中同名物品存在多个接收方槽位
  if (explicitDelivery.recipient) {
    const targetSlot = matching.find((r) => r.recipient === explicitDelivery.recipient);
    if (!targetSlot) {
      const requiredRecipients = [
        ...new Set(matching.map((r) => r.recipient).filter((r): r is string => Boolean(r))),
      ];
      throw new Error(
        `任务「${quest}」要求向${requiredRecipients.join('、')}交付「${explicitDelivery.item}」，不能改为向${explicitDelivery.recipient}交付。`,
      );
    }
    const { prior, remaining } = remainingOf(targetSlot);
    if (explicitDelivery.quantity < remaining) {
      const detail =
        prior > 0
          ? `任务要求向${targetSlot.recipient}交付「${targetSlot.item}」× ${targetSlot.quantity}（此前已交付 ${prior}，还需 ${remaining}）`
          : `任务要求向${targetSlot.recipient}交付「${targetSlot.item}」× ${targetSlot.quantity}`;
      throw new Error(
        `任务「${quest}」交付未结清。${detail}，不能以显式交付数量 ${explicitDelivery.quantity} 降低要求并结单。`,
      );
    }
    const obligations: TurnObligation[] = [
      {
        quest,
        item: targetSlot.item,
        quantity: explicitDelivery.quantity,
        recipient: targetSlot.recipient,
        exact: true,
        totalRequired: targetSlot.quantity,
        priorDelivered: prior,
      },
    ];
    for (const slot of matching) {
      if (slot === targetSlot) continue;
      const slotInfo = remainingOf(slot);
      if (slotInfo.remaining > 0) {
        obligations.push({
          quest,
          item: slot.item,
          quantity: slotInfo.remaining,
          ...(slot.recipient ? { recipient: slot.recipient } : {}),
          exact: false,
          totalRequired: slot.quantity,
          priorDelivered: slotInfo.prior,
        });
      }
    }
    return {
      obligations: [...obligations, ...otherObligations],
      ...(extraction.ambiguous ? { ambiguous: extraction.ambiguous } : {}),
    };
  }

  const remainingSlots = matching
    .map((slot) => ({ slot, ...remainingOf(slot) }))
    .filter((entry) => entry.remaining > 0);
  const totalRemaining = remainingSlots.reduce((sum, entry) => sum + entry.remaining, 0);
  if (explicitDelivery.quantity !== totalRemaining) {
    throw new Error(
      `任务「${quest}」交付未结清。任务还需交付「${explicitDelivery.item}」× ${totalRemaining}，与显式交付数量 ${explicitDelivery.quantity} 不一致。`,
    );
  }
  return {
    obligations: [
      ...remainingSlots.map(({ slot, prior, remaining }) => ({
        quest,
        item: slot.item,
        quantity: remaining,
        ...(slot.recipient ? { recipient: slot.recipient } : {}),
        exact: true,
        totalRequired: slot.quantity,
        priorDelivered: prior,
      })),
      ...otherObligations,
    ],
    ...(extraction.ambiguous ? { ambiguous: extraction.ambiguous } : {}),
  };
}

function verifiedTurnHeroDebit(
  before: Stat,
  after: Stat,
  item: string,
  inventory?: InventoryFlow[],
): { debited: number; snapshots: Row[] } | null {
  const beforeHero = row(before.主角);
  const afterHero = row(after.主角);
  if (!deepEqualVars(entry(beforeHero.装备, item), entry(afterHero.装备, item))) {
    return null;
  }
  let heroBefore: number;
  let heroAfter: number;
  try {
    heroBefore = bagCount(beforeHero, item);
    heroAfter = bagCount(afterHero, item);
  } catch {
    return null;
  }
  const heroFlow = inventory?.find((f) => f.owner === '主角' && f.item === item);
  let debited: number;
  if (inventory !== undefined) {
    if (heroFlow?.creditAfterDebit) return null;
    const expectedHeroAfter = heroFlow ? heroFlow.after : heroBefore;
    if (heroAfter !== expectedHeroAfter) return null;
    debited = heroFlow?.debited ?? 0;
  } else {
    debited = Math.max(0, heroBefore - heroAfter);
  }
  if (debited <= 0) return null;
  const snapshots: Row[] = [];
  for (const snap of [
    bagSnapshot(beforeHero, item),
    bagSnapshot(afterHero, item),
    ...(heroFlow?.snapshots ?? []),
  ]) {
    if (snap) snapshots.push(snap);
  }
  if (snapshots.some((snap) => !deepEqualVars(snap, snapshots[0]))) return null;
  return { debited, snapshots };
}

function verifiedTurnRecipientCredit(
  before: Stat,
  after: Stat,
  item: string,
  recipient: string,
  heroSnapshots: Row[],
  inventory?: InventoryFlow[],
): number {
  const rawBefore = entry(before.关系列表, recipient);
  if (isRecord(rawBefore) && rawBefore._隐藏 === true) return 0;
  const rawAfter = entry(after.关系列表, recipient);
  if (!isRecord(rawAfter) || rawAfter._隐藏 === true) return 0;
  const beforeRec = isRecord(rawBefore) ? rawBefore : undefined;
  if (beforeRec && !deepEqualVars(entry(beforeRec.装备, item), entry(rawAfter.装备, item))) {
    return 0;
  }
  let recBefore: number;
  let recAfter: number;
  try {
    recBefore = beforeRec ? bagCount(beforeRec, item) : 0;
    recAfter = bagCount(rawAfter, item);
  } catch {
    return 0;
  }
  const recFlow = inventory?.find((f) => f.owner === recipient && f.item === item);
  let received: number;
  if (inventory !== undefined) {
    const expectedRecAfter = recFlow ? recFlow.after : recBefore;
    if (recAfter !== expectedRecAfter || (recFlow?.debited ?? 0) > 0) return 0;
    received = recFlow?.credited ?? 0;
  } else {
    received = Math.max(0, recAfter - recBefore);
  }
  if (received <= 0) return 0;
  const snapshots: Row[] = [...heroSnapshots];
  for (const snap of [
    ...(beforeRec ? [bagSnapshot(beforeRec, item)] : []),
    bagSnapshot(rawAfter, item),
    ...(recFlow?.snapshots ?? []),
  ]) {
    if (snap) snapshots.push(snap);
  }
  if (snapshots.some((snap) => !deepEqualVars(snap, snapshots[0]))) return 0;
  return received;
}

/** 校验玩家明确指定的交付行动结果（允许同回合先采集补齐后交付、进行中任务分批部分交付，或未结算时双方不变；不得降低任务要求结单）。 */
export function assertDeliveryOutcome(
  before: Stat,
  after: Stat,
  delivery: DeliveryIntent,
  inventory?: InventoryFlow[],
  priorLedgerRaw?: unknown,
): QuestDeliveryLedger | undefined {
  const priorLedger = parseQuestDeliveryLedger(priorLedgerRaw);
  prepare(before, delivery);
  const beforeQuest = lookup(before.任务列表, delivery.quest);
  const afterQuest = entry(after.任务列表, delivery.quest);
  const settled =
    afterQuest === undefined || (isRecord(afterQuest) && isCompletedStatus(afterQuest.状态));
  const items = knownBagItems(before, after);
  const recipients = knownRecipients(before, after);
  const nextLedger: QuestDeliveryLedger = {};
  for (const [q, rec] of Object.entries(priorLedger)) {
    if (q !== delivery.quest) nextLedger[q] = structuredClone(rec);
  }

  if (!settled) {
    const partialMatch =
      isRecord(afterQuest) && !isTerminalStatus(afterQuest.状态)
        ? matchPartialExplicitDelivery(beforeQuest, delivery, items, recipients, priorLedger)
        : null;
    if (partialMatch && hasExplicitTransferActivity(before, after, delivery, inventory)) {
      verifyContract(before, after, delivery, true, inventory);
      const updatedMap = new Map(partialMatch.priorDelivered);
      updatedMap.set(
        partialMatch.matchedSlotKey,
        (updatedMap.get(partialMatch.matchedSlotKey) ?? 0) + delivery.quantity,
      );
      const entries = buildDeliveredEntries(partialMatch.requirements, updatedMap);
      if (entries.length > 0) {
        nextLedger[delivery.quest] = {
          requirements: partialMatch.requirements,
          delivered: entries,
        };
      }
      return Object.keys(nextLedger).length > 0 ? nextLedger : undefined;
    }
    verifyContract(before, after, delivery, false, inventory);
    if (
      isRecord(afterQuest) &&
      !isTerminalStatus(afterQuest.状态) &&
      Object.prototype.hasOwnProperty.call(priorLedger, delivery.quest)
    ) {
      nextLedger[delivery.quest] = structuredClone(priorLedger[delivery.quest]);
    }
    return Object.keys(nextLedger).length > 0 ? nextLedger : undefined;
  }

  const resolved = resolveSettledExplicitDelivery(
    beforeQuest,
    afterQuest,
    delivery,
    items,
    recipients,
    priorLedger,
  );
  const byItem = new Map<string, TurnObligation[]>();
  for (const obligation of resolved.obligations) {
    const group = byItem.get(obligation.item) ?? [];
    group.push(obligation);
    byItem.set(obligation.item, group);
  }
  const emptySet = new Set<string>();
  for (const [item, group] of byItem.entries()) {
    verifyItemObligations(before, after, item, group, emptySet, inventory);
  }
  if (resolved.ambiguous) {
    const exactItems = new Set(byItem.keys());
    if (!hasValidAmbiguousDeduction(before, after, resolved.ambiguous, exactItems, inventory)) {
      throw new Error(
        `任务「${delivery.quest}」包含物品交付要求，但无法确定明确的交付物品、数量或接收方（${resolved.ambiguous.reason}），且未检测到有效扣货。请补全物品扣减，或为该任务补充结构化「交付目标」（如 { 物品, 数量, 接收方 }）后再结算。`,
      );
    }
  }
  return Object.keys(nextLedger).length > 0 ? nextLedger : undefined;
}

/**
 * 校验并规范化本回合新写入任务的结构化「交付目标」。
 * 仅在当前原卡 Schema 保留该字段时自动补全，不破坏严格筛除未知字段的既有原卡规则。
 */
export function normalizeQuestDeliveries(
  before: Stat,
  after: Stat,
  normalize: (state: Stat) => Stat,
): void {
  const beforeQuests = row(before.任务列表);
  const afterQuests = row(after.任务列表);
  const items = knownBagItems(before, after);
  const recipients = knownRecipients(before, after);

  for (const [quest, afterValue] of Object.entries(afterQuests)) {
    if (!safeKey(quest) || !isRecord(afterValue) || afterValue._隐藏 === true) continue;
    if (isTerminalStatus(afterValue.状态)) continue;
    if (afterValue.交付目标 !== undefined) {
      parseQuestTargets(quest, afterValue.交付目标);
      continue;
    }
    // 仅对本回合新插入的任务自动补全结构化交付目标，不改动无关旧任务。
    if (entry(beforeQuests, quest) !== undefined) continue;
    const extracted = extractDeliveryFromObjective(quest, afterValue, items, recipients);
    if (extracted.kind !== 'contracts' || extracted.ambiguous || extracted.contracts.length === 0) {
      continue;
    }
    const targets: QuestTarget[] = extracted.contracts.map((c) => ({
      物品: c.item,
      数量: c.quantity,
      ...(c.recipient ? { 接收方: c.recipient } : {}),
    }));
    const targetField = targets.length === 1 ? targets[0] : targets;

    const candidate = structuredClone(after);
    const candidateQuest = entry(candidate.任务列表, quest);
    if (!isRecord(candidateQuest)) continue;
    candidateQuest.交付目标 = structuredClone(targetField);
    let normalized: Stat;
    try {
      normalized = normalize(candidate);
    } catch {
      continue;
    }
    const retained = entry(normalized.任务列表, quest);
    if (isRecord(retained) && deepEqualVars(retained.交付目标, targetField)) {
      afterValue.交付目标 = targetField;
    }
  }
}

/**
 * 在楼层提交前按明确交付意图、分支累计交付账本及任务列表中的交付契约校验结算结果。
 * 缺少必要扣货或旧档交货要求不完整且未扣货时抛出错误，由 TurnSession 保留可修正草稿并阻止奖励与任务完成落盘；
 * 独立收入及无需交货的任务不受影响。返回本楼更新后的已验证累计交付账本（空时返回 undefined）。
 */
export function assertQuestDeliveries(
  before: Stat,
  after: Stat,
  inventory?: InventoryFlow[],
  explicitDelivery?: DeliveryIntent,
  priorLedgerRaw?: unknown,
  context?: QuestDeliveryContext,
): QuestDeliveryLedger | undefined {
  if (explicitDelivery && context?.gift) {
    throw new Error('不能同时指定赠礼和交付目标');
  }
  const priorLedger = parseQuestDeliveryLedger(priorLedgerRaw);
  const obligations: TurnObligation[] = [];
  const ambiguousChecks: Array<{ quest: string; ambiguous: AmbiguousDelivery }> = [];
  const activeQuests: ActiveQuestCandidate[] = [];
  let explicitPartialUpdate: {
    quest: string;
    requirements: DeliveryRequirement[];
    deliveredMap: Map<string, number>;
  } | null = null;

  const beforeQuests = row(before.任务列表);
  const afterQuests = row(after.任务列表);
  const items = knownBagItems(before, after);
  const recipients = knownRecipients(before, after);

  if (explicitDelivery) {
    prepare(before, explicitDelivery);
    const beforeQuest = lookup(before.任务列表, explicitDelivery.quest);
    const afterQuest = entry(after.任务列表, explicitDelivery.quest);
    const settled =
      afterQuest === undefined || (isRecord(afterQuest) && isCompletedStatus(afterQuest.状态));
    if (settled) {
      const resolved = resolveSettledExplicitDelivery(
        beforeQuest,
        afterQuest,
        explicitDelivery,
        items,
        recipients,
        priorLedger,
      );
      obligations.push(...resolved.obligations);
      if (resolved.ambiguous) {
        ambiguousChecks.push({ quest: explicitDelivery.quest, ambiguous: resolved.ambiguous });
      }
    } else {
      const partialMatch =
        isRecord(afterQuest) && !isTerminalStatus(afterQuest.状态)
          ? matchPartialExplicitDelivery(
              beforeQuest,
              explicitDelivery,
              items,
              recipients,
              priorLedger,
            )
          : null;
      if (partialMatch && hasExplicitTransferActivity(before, after, explicitDelivery, inventory)) {
        const priorForSlot = partialMatch.priorDelivered.get(partialMatch.matchedSlotKey) ?? 0;
        obligations.push({
          quest: explicitDelivery.quest,
          item: explicitDelivery.item,
          quantity: explicitDelivery.quantity,
          ...(explicitDelivery.recipient ? { recipient: explicitDelivery.recipient } : {}),
          exact: true,
          totalRequired: partialMatch.matchedReq.quantity,
          priorDelivered: priorForSlot,
        });
        const nextMap = new Map(partialMatch.priorDelivered);
        nextMap.set(partialMatch.matchedSlotKey, priorForSlot + explicitDelivery.quantity);
        explicitPartialUpdate = {
          quest: explicitDelivery.quest,
          requirements: partialMatch.requirements,
          deliveredMap: nextMap,
        };
      } else {
        verifyContract(before, after, explicitDelivery, false, inventory);
        if (isRecord(afterQuest) && !isTerminalStatus(afterQuest.状态)) {
          const extraction = extractQuestDelivery(
            explicitDelivery.quest,
            beforeQuest,
            items,
            recipients,
          );
          if (extraction.kind === 'contracts') {
            const requirements = canonicalizeRequirements(extraction.contracts);
            const priorDelivered = getPriorDeliveredMap(
              priorLedger,
              explicitDelivery.quest,
              requirements,
            );
            if (priorDelivered.size > 0) {
              explicitPartialUpdate = {
                quest: explicitDelivery.quest,
                requirements,
                deliveredMap: priorDelivered,
              };
            }
          }
        }
      }
    }
  }

  for (const [quest, value] of Object.entries(beforeQuests)) {
    if (explicitDelivery && explicitDelivery.quest === quest) continue;
    if (!isRecord(value) || value._隐藏 === true) continue;
    if (isTerminalStatus(value.状态)) continue;
    const afterValue = entry(afterQuests, quest);
    const completedByStatus = isRecord(afterValue) && isCompletedStatus(afterValue.状态);
    const removed = afterValue === undefined;

    const extraction = extractQuestDelivery(quest, value, items, recipients);
    if (extraction.kind === 'none') continue;

    if (!completedByStatus && !removed) {
      if (
        extraction.kind === 'contracts' &&
        isRecord(afterValue) &&
        !isTerminalStatus(afterValue.状态)
      ) {
        const requirements = canonicalizeRequirements(extraction.contracts);
        const priorDelivered = getPriorDeliveredMap(priorLedger, quest, requirements);
        activeQuests.push({
          quest,
          requirements,
          priorDelivered,
          changedThisTurn: !deepEqualVars(value, afterValue),
          beforeQuest: value,
          afterQuest: afterValue,
        });
      }
      continue;
    }

    if (extraction.kind === 'contracts') {
      const excluded = new Set(extraction.contracts.map((c) => c.item));
      // 任务被直接删除时，仅在伴随奖励收益（或有显式交付意图，已在上方校验）时按完成结算拦截，
      // 避免误拦纯放弃/取消任务。
      if (removed && !hasRewardGain(before, after, excluded)) continue;
      const requirements = canonicalizeRequirements(extraction.contracts);
      const priorDelivered = getPriorDeliveredMap(priorLedger, quest, requirements);
      for (const req of requirements) {
        const prior = priorDelivered.get(slotKey(req.item, req.recipient)) ?? 0;
        const remaining = Math.max(0, req.quantity - prior);
        if (remaining > 0) {
          obligations.push({
            quest,
            item: req.item,
            quantity: remaining,
            ...(req.recipient ? { recipient: req.recipient } : {}),
            exact: false,
            totalRequired: req.quantity,
            priorDelivered: prior,
          });
        }
      }
      if (extraction.ambiguous) {
        ambiguousChecks.push({ quest, ambiguous: extraction.ambiguous });
      }
      continue;
    }

    // extraction.kind === 'ambiguous'
    const excluded = new Set(extraction.candidateItems);
    if (removed && !hasRewardGain(before, after, excluded)) continue;

    // 允许玩家/模型在修正草稿时为旧档任务补全结构化「交付目标」，并按补全后的精确契约严格校验。
    if (isRecord(afterValue) && afterValue.交付目标 !== undefined) {
      const targets = parseQuestTargets(quest, afterValue.交付目标);
      const requirements = canonicalizeRequirements(
        targets.map((t) => ({
          quest,
          item: t.物品,
          quantity: t.数量,
          ...(t.接收方 ? { recipient: t.接收方 } : {}),
        })),
      );
      for (const req of requirements) {
        obligations.push({
          quest,
          item: req.item,
          quantity: req.quantity,
          ...(req.recipient ? { recipient: req.recipient } : {}),
          exact: false,
          totalRequired: req.quantity,
          priorDelivered: 0,
        });
      }
      continue;
    }

    ambiguousChecks.push({ quest, ambiguous: extraction });
  }

  // 本回合直接以「已完成」新插入且伴随奖励或显式交付目标的任务也纳入核对，防止同回合建单即结绕过扣货；
  // 同回合新插入且保持进行中的交付任务也允许记录本回合已验证的部分交付。
  for (const [quest, afterValue] of Object.entries(afterQuests)) {
    if (explicitDelivery && explicitDelivery.quest === quest) continue;
    if (entry(beforeQuests, quest) !== undefined) continue;
    if (!isRecord(afterValue) || afterValue._隐藏 === true) continue;
    const extraction = extractQuestDelivery(quest, afterValue, items, recipients);
    if (extraction.kind === 'none') continue;
    if (!isCompletedStatus(afterValue.状态)) {
      if (extraction.kind === 'contracts' && !isTerminalStatus(afterValue.状态)) {
        const requirements = canonicalizeRequirements(extraction.contracts);
        activeQuests.push({
          quest,
          requirements,
          priorDelivered: new Map(),
          changedThisTurn: true,
          beforeQuest: undefined,
          afterQuest: afterValue,
        });
      }
      continue;
    }
    if (extraction.kind === 'contracts') {
      const excluded = new Set(extraction.contracts.map((c) => c.item));
      if (afterValue.交付目标 === undefined && !hasRewardGain(before, after, excluded)) continue;
      const requirements = canonicalizeRequirements(extraction.contracts);
      for (const req of requirements) {
        obligations.push({
          quest,
          item: req.item,
          quantity: req.quantity,
          ...(req.recipient ? { recipient: req.recipient } : {}),
          exact: false,
          totalRequired: req.quantity,
          priorDelivered: 0,
        });
      }
      if (extraction.ambiguous) {
        ambiguousChecks.push({ quest, ambiguous: extraction.ambiguous });
      }
    } else {
      const excluded = new Set(extraction.candidateItems);
      if (!hasRewardGain(before, after, excluded)) continue;
      ambiguousChecks.push({ quest, ambiguous: extraction });
    }
  }

  const turnNonQuestExcluded =
    explicitDelivery === undefined &&
    context?.gift === undefined &&
    isTurnNonQuestExcluded(context?.input, context?.text);

  if (turnNonQuestExcluded && (obligations.length > 0 || ambiguousChecks.length > 0)) {
    const questNames = [
      ...new Set([...obligations.map((o) => o.quest), ...ambiguousChecks.map((a) => a.quest)]),
    ]
      .map((q) => `「${q}」`)
      .join('、');
    throw new Error(
      `任务${questNames}交付未结清。本轮输入或正文已明确排除委托交付，不能将非交付物品变动用于结单。`,
    );
  }

  // 预先评估进行中任务是否在本回合具备正向任务关联；只有关联任务才能在自由输入下计入本回合部分交付。
  const partialAssociations = new Map<string, PartialAssociation>();
  const allowFreePartialAllocation =
    explicitDelivery === undefined && context?.gift === undefined && !turnNonQuestExcluded;
  if (allowFreePartialAllocation) {
    for (const aq of activeQuests) {
      partialAssociations.set(aq.quest, assessQuestPartialAssociation(aq));
    }
  }

  // 收集本回合存在正向关联的活跃进行中任务涉及的合法接收方，便于同回合结单并分批向另一任务转交时不误报第三方改动。
  const activeRecipientsByItem = new Map<string, Set<string>>();
  for (const aq of activeQuests) {
    if (!partialAssociations.get(aq.quest)?.associated) continue;
    for (const req of aq.requirements) {
      if (!req.recipient) continue;
      const set = activeRecipientsByItem.get(req.item) ?? new Set<string>();
      set.add(req.recipient);
      activeRecipientsByItem.set(req.item, set);
    }
  }

  // 显式赠礼所消耗的实物先从委托交付可用供应池中扣除，绝不抵消同物品同接收方的委托或用于同回合结单。
  const consumedHeroDebit = new Map<string, number>();
  const consumedRecipientCredit = new Map<string, Map<string, number>>();
  if (context?.gift) {
    const giftQty = computeGiftExcludedSupply(before, after, context.gift, inventory);
    if (giftQty > 0) {
      consumedHeroDebit.set(
        context.gift.item,
        (consumedHeroDebit.get(context.gift.item) ?? 0) + giftQty,
      );
      const recMap = consumedRecipientCredit.get(context.gift.item) ?? new Map<string, number>();
      recMap.set(context.gift.recipient, (recMap.get(context.gift.recipient) ?? 0) + giftQty);
      consumedRecipientCredit.set(context.gift.item, recMap);
    }
  }

  const byItem = new Map<string, TurnObligation[]>();
  for (const obligation of obligations) {
    const group = byItem.get(obligation.item) ?? [];
    group.push(obligation);
    byItem.set(obligation.item, group);
  }
  const emptySet = new Set<string>();
  const emptyRecMap = new Map<string, number>();
  for (const [item, group] of byItem.entries()) {
    const excludedForItem = {
      heroDebit: consumedHeroDebit.get(item) ?? 0,
      byRecipient: consumedRecipientCredit.get(item) ?? emptyRecMap,
    };
    const consumed = verifyItemObligations(
      before,
      after,
      item,
      group,
      activeRecipientsByItem.get(item) ?? emptySet,
      inventory,
      excludedForItem,
    );
    consumedHeroDebit.set(item, (consumedHeroDebit.get(item) ?? 0) + consumed.consumedHeroDebit);
    if (consumed.consumedByRecipient.size > 0) {
      const recMap = consumedRecipientCredit.get(item) ?? new Map<string, number>();
      for (const [rec, qty] of consumed.consumedByRecipient.entries()) {
        recMap.set(rec, (recMap.get(rec) ?? 0) + qty);
      }
      consumedRecipientCredit.set(item, recMap);
    }
  }

  const exactItems = new Set(byItem.keys());
  for (const { quest, ambiguous } of ambiguousChecks) {
    if (
      !hasValidAmbiguousDeduction(
        before,
        after,
        ambiguous,
        exactItems,
        inventory,
        consumedHeroDebit,
        consumedRecipientCredit,
      )
    ) {
      throw new Error(
        `任务「${quest}」包含物品交付要求，但无法确定明确的交付物品、数量或接收方（${ambiguous.reason}），且未检测到有效扣货。请补全物品扣减，或为该任务补充结构化「交付目标」（如 { 物品, 数量, 接收方 }）后再结算。`,
      );
    }
  }

  // 将本回合结单后剩余的已验证物理交付，按“必须具备正向任务关联、指定接收方优先、不重复计件”原则分配给进行中任务。
  const nextLedger: QuestDeliveryLedger = {};
  if (explicitPartialUpdate) {
    const entries = buildDeliveredEntries(
      explicitPartialUpdate.requirements,
      explicitPartialUpdate.deliveredMap,
    );
    if (entries.length > 0) {
      nextLedger[explicitPartialUpdate.quest] = {
        requirements: explicitPartialUpdate.requirements,
        delivered: entries,
      };
    }
  }

  if (activeQuests.length > 0) {
    const updatedMaps = new Map<string, Map<string, number>>(
      activeQuests.map((q) => [q.quest, new Map(q.priorDelivered)]),
    );

    if (allowFreePartialAllocation) {
      const associatedQuests = activeQuests.filter(
        (q) => partialAssociations.get(q.quest)?.associated === true,
      );
      if (associatedQuests.length > 0) {
        const heroDebitCache = new Map<string, { debited: number; snapshots: Row[] } | null>();
        const getHeroDebit = (item: string) => {
          if (!heroDebitCache.has(item)) {
            heroDebitCache.set(item, verifiedTurnHeroDebit(before, after, item, inventory));
          }
          return heroDebitCache.get(item)!;
        };

        const computeCap = (
          aq: ActiveQuestCandidate,
          req: DeliveryRequirement,
          priorForSlot: number,
        ): number | undefined => {
          const assoc = partialAssociations.get(aq.quest);
          if (!assoc) return 0;
          const isSingleReq = aq.requirements.length === 1;
          let cap: number | undefined;
          const tighten = (val: number | undefined) => {
            if (val === undefined) return;
            const clamped = Math.max(0, val);
            cap = cap === undefined ? clamped : Math.min(cap, clamped);
          };
          tighten(assoc.structuredCapByItem.get(req.item));
          if (isSingleReq) tighten(assoc.structuredCapAll);
          const scope = assoc.textByItem.get(req.item) ?? '';
          tighten(extractStatedBatchCap(scope, req, priorForSlot));
          // 复合委托须逐项确认交付数量，只有单项委托可以用实际扣减推断数量。
          return cap ?? (isSingleReq ? undefined : 0);
        };

        // 第一轮：先分配有明确接收方的双边转交，避免单边任务吞掉指定接收方的实物。
        for (const aq of associatedQuests) {
          const deliveredMap = updatedMaps.get(aq.quest)!;
          for (const req of aq.requirements) {
            if (!req.recipient) continue;
            const k = slotKey(req.item, req.recipient);
            const current = deliveredMap.get(k) ?? 0;
            const remaining = Math.max(0, req.quantity - current);
            if (remaining <= 0) continue;
            const heroInfo = getHeroDebit(req.item);
            if (!heroInfo) continue;
            const availHero = Math.max(
              0,
              heroInfo.debited - (consumedHeroDebit.get(req.item) ?? 0),
            );
            if (availHero <= 0) continue;
            const totalRec = verifiedTurnRecipientCredit(
              before,
              after,
              req.item,
              req.recipient,
              heroInfo.snapshots,
              inventory,
            );
            const recConsumedMap =
              consumedRecipientCredit.get(req.item) ?? new Map<string, number>();
            const availRec = Math.max(0, totalRec - (recConsumedMap.get(req.recipient) ?? 0));
            const cap = computeCap(aq, req, current);
            const allocated =
              cap !== undefined
                ? Math.min(remaining, availHero, availRec, cap)
                : Math.min(remaining, availHero, availRec);
            if (allocated > 0) {
              deliveredMap.set(k, current + allocated);
              consumedHeroDebit.set(req.item, (consumedHeroDebit.get(req.item) ?? 0) + allocated);
              recConsumedMap.set(
                req.recipient,
                (recConsumedMap.get(req.recipient) ?? 0) + allocated,
              );
              consumedRecipientCredit.set(req.item, recConsumedMap);
            }
          }
        }

        // 第二轮：再分配未指定接收方的单边扣减。
        for (const aq of associatedQuests) {
          const deliveredMap = updatedMaps.get(aq.quest)!;
          for (const req of aq.requirements) {
            if (req.recipient) continue;
            const k = slotKey(req.item, undefined);
            const current = deliveredMap.get(k) ?? 0;
            const remaining = Math.max(0, req.quantity - current);
            if (remaining <= 0) continue;
            const heroInfo = getHeroDebit(req.item);
            if (!heroInfo) continue;
            const availHero = Math.max(
              0,
              heroInfo.debited - (consumedHeroDebit.get(req.item) ?? 0),
            );
            const cap = computeCap(aq, req, current);
            const allocated =
              cap !== undefined
                ? Math.min(remaining, availHero, cap)
                : Math.min(remaining, availHero);
            if (allocated > 0) {
              deliveredMap.set(k, current + allocated);
              consumedHeroDebit.set(req.item, (consumedHeroDebit.get(req.item) ?? 0) + allocated);
            }
          }
        }
      }
    }

    for (const aq of activeQuests) {
      const entries = buildDeliveredEntries(aq.requirements, updatedMaps.get(aq.quest)!);
      if (entries.length > 0) {
        nextLedger[aq.quest] = {
          requirements: aq.requirements,
          delivered: entries,
        };
      }
    }
  }

  return Object.keys(nextLedger).length > 0 ? nextLedger : undefined;
}
