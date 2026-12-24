/**
 * 角色年龄 —— 真源是「开局时的年龄 + 生日」，当前年龄永远按游戏时间现算。
 *
 * 为什么不存出生年：游戏只有一个纪元，五百岁的角色出生年会落到纪元之前甚至为负，
 * 在没有纪元 / 历法体系的前提下那个数字没有意义。「开局那一刻几岁」对任何寿命都成立。
 *
 * 为什么不存「当前年龄」：存下来的年龄需要有人在每次时间推进时去加一，
 * 漏一条路径（快照恢复 / 回退 / 跳时）就静默走偏。只存锚点则没有这个账要记。
 *
 * 开局时刻 = `GAME_EPOCH_YEAR` 年 1 月 1 日（`createDefaultTime` 的日期）。
 * 楼层档按原卡公历校验生日，旧角色仍沿用每月 30 天。
 */
import type { CharacterState } from '../types/types';
import type { CharacterAgeAnchor, CharacterAgeHint } from '../types/types-character';
import { GAME_EPOCH_YEAR, type GameTime } from '../time/time-system';
import { cardMonthLength } from '../time/card-date';

/** 没有任何年龄线索时的兜底年龄（指角色实例化那一刻） */
export const DEFAULT_CHARACTER_AGE = 18;
/** 没有生日线索时的兜底生日：1 月 1 日 */
const DEFAULT_BIRTHDAY = { month: 1, day: 1 } as const;
const DAYS_PER_MONTH = 30;
/** 年龄锚点对应的时刻：开局当天 */
const GAME_START = { year: GAME_EPOCH_YEAR, month: 1, day: 1 } as const;

type Now = Pick<GameTime, 'year' | 'month' | 'day'>;
type Birthday = { month: number; day: number };

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function toInt(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? Math.floor(value) : null;
  if (typeof value !== 'string') return null;
  const match = value.trim().match(/^\d+/);
  return match ? parseInt(match[0], 10) : null;
}

function datePart(value: unknown): number | null {
  if (typeof value === 'string' && /^\d{1,2}$/.test(value.trim())) return Number(value);
  return typeof value === 'number' && Number.isInteger(value) ? value : null;
}

/** 原卡生日没有出生年份，接受闰日；导入的无效日期不改作另一天。 */
function monthDay(month: unknown, day: unknown, card: boolean): Birthday | null {
  const parsePart = card ? datePart : toInt;
  const m = parsePart(month);
  const d = parsePart(day);
  if (m === null || d === null || m < 1 || m > 12 || d < 1 || d > 31) return null;
  if (card) return d <= cardMonthLength(m) ? { month: m, day: d } : null;
  return { month: m, day: Math.min(d, DAYS_PER_MONTH) };
}

function parseAge(raw: unknown): number | undefined {
  // 只认纯数字或「34岁」；「外貌约16岁」之类带限定语的不猜
  if (typeof raw === 'string' && !/^\s*\d+\s*岁?\s*$/.test(raw)) return undefined;
  const age = toInt(raw);
  return age !== null && age >= 0 ? age : undefined;
}

function parseBirthday(raw: unknown, card: boolean): Birthday | undefined {
  if (isRecord(raw)) return monthDay(raw.month, raw.day, card) ?? undefined;
  if (typeof raw !== 'string') return undefined;
  // "03-15" / "3/15" / "3月15日"；不接受年份 —— 出生年不是本模型的概念
  const match = raw.trim().match(/^(\d{1,2})\s*[-/月]\s*(\d{1,2})\s*日?$/);
  return match ? (monthDay(match[1], match[2], card) ?? undefined) : undefined;
}

/**
 * 宽容解析年龄线索：坏掉的那一半直接丢弃（由兜底接手），不连累另一半，也不抛错。
 * 接受 `{ age, birthday }`，其中 `birthday` 可以是 `{ month, day }` 或日期文本。
 */
export function parseAgeHint(raw: unknown, card = false): CharacterAgeHint {
  if (!isRecord(raw)) return {};
  const age = parseAge(raw.age);
  const birthday = parseBirthday(raw.birthday, card);
  return {
    ...(age !== undefined ? { age } : {}),
    ...(birthday ? { birthday } : {}),
  };
}

function isValidAnchor(value: unknown, card = false): value is CharacterAgeAnchor {
  return (
    isRecord(value) &&
    Number.isInteger(value.startAge) &&
    Number.isInteger(value.month) &&
    Number.isInteger(value.day) &&
    (value.month as number) >= 1 &&
    (value.month as number) <= 12 &&
    (value.day as number) >= 1 &&
    (value.day as number) <= (card ? cardMonthLength(value.month as number) : DAYS_PER_MONTH)
  );
}

/** 这一年的生日是否已经过了（含当天） */
function birthdayReached(birthday: Birthday, now: Now): boolean {
  return now.month > birthday.month || (now.month === birthday.month && now.day >= birthday.day);
}

/** 从开局到 `now` 一共过了几个生日（`now` 早于开局时为负） */
function birthdaysSinceStart(birthday: Birthday, now: Now): number {
  return (
    now.year -
    GAME_START.year -
    (birthdayReached(birthday, now) ? 0 : 1) +
    (birthdayReached(birthday, GAME_START) ? 0 : 1)
  );
}

/** 周岁。开局后才出生的角色（`startAge` 为负）在出生前记 0，不出负数。 */
export function ageAt(anchor: CharacterAgeAnchor, now: Now): number {
  return Math.max(0, anchor.startAge + birthdaysSinceStart(anchor, now));
}

/**
 * 角色在某一年的生日当天满几岁。**不钳制**：结果 ≤ 0 表示那一年角色尚未出生（0 = 出生当天）。
 * 日历用它决定某年的生日要不要显示、显示几岁。
 */
export function ageTurningInYear(anchor: CharacterAgeAnchor, year: number): number {
  return (
    anchor.startAge + birthdaysSinceStart(anchor, { year, month: anchor.month, day: anchor.day })
  );
}

/**
 * 生日是给定的还是兜底的。锚点本身不记这件事，但线索原件仍留在角色记录上：
 * 作者定义或实例自带线索里任一能解析出生日，即为给定；否则生日是兜底的 1 月 1 日。
 */
export function hasGivenBirthday(
  character: Pick<CharacterState, 'definition' | 'customFields'>,
): boolean {
  return (
    parseAgeHint(character.definition).birthday !== undefined ||
    parseAgeHint(character.customFields).birthday !== undefined
  );
}

/** 已知角色在 `now` 这一刻的年龄，反推开局时的年龄。 */
function startAgeFrom(ageNow: number, birthday: Birthday, now: Now): number {
  return ageNow - birthdaysSinceStart(birthday, now);
}

/**
 * 实例化闸门：角色没有合法年龄锚点时补上，已有则原样保留（幂等）。
 *
 * - 作者定义的 `age` 是**开局时**的年龄，原样采用 —— 与角色第几年才登场无关。
 * - 实例自带的 `customFields.age`（主角建号年龄、entity_gen 输出）是**此刻**的年龄，按 `now` 折算回开局。
 * - 两者都没有或无效：此刻 18 岁。生日缺失或无效：1 月 1 日。年龄与生日各自独立取用，作者优先。
 *
 * @returns 是否写入了新的锚点（调用方据此决定要不要落库）
 */
export function ensureCharacterAge(character: CharacterState, now: Now): boolean {
  if (isValidAnchor(character.ageAnchor)) return false;
  const authored = parseAgeHint(character.definition);
  const own = parseAgeHint(character.customFields);
  const birthday = authored.birthday ?? own.birthday ?? DEFAULT_BIRTHDAY;
  character.ageAnchor = {
    startAge: authored.age ?? startAgeFrom(own.age ?? DEFAULT_CHARACTER_AGE, birthday, now),
    month: birthday.month,
    day: birthday.day,
  };
  return true;
}

/** 角色当前年龄；尚未补锚点（旧存档未回填）或缺游戏时间时返回 null。 */
export function characterAge(
  character: Pick<CharacterState, 'ageAnchor'>,
  now: Now | null | undefined,
  card = false,
): number | null {
  return now && isValidAnchor(character.ageAnchor, card) ? ageAt(character.ageAnchor, now) : null;
}

/** 原卡只显示明确给出的生日，年龄计算用的 1 月 1 日锚点不代表已知生日。 */
type BirthdaySource = Partial<Pick<CharacterState, 'definition' | 'customFields'>>;
export function cardBirthday(character: BirthdaySource): Birthday | undefined {
  return (
    parseAgeHint(character.customFields, true).birthday ??
    parseAgeHint(character.definition, true).birthday
  );
}

/** 「24岁（生日3月15日）」；原卡支持仅知道年龄或仅知道生日。 */
export function formatCharacterAge(
  character: Pick<CharacterState, 'ageAnchor'> & BirthdaySource,
  now: Now | null | undefined,
  card = false,
): string {
  const age = characterAge(character, now, card);
  const date = card ? cardBirthday(character) : age !== null ? character.ageAnchor : undefined;
  const birthday = date ? `生日${date.month}月${date.day}日` : '';
  if (age === null) return birthday;
  return birthday ? `${age}岁（${birthday}）` : `${age}岁`;
}

/**
 * 直出投影用：把冻结的开局年龄换成按 `now` 现算的年龄。
 * 去掉原始 `ageAnchor` 与 `customFields.age` / `customFields.birthday`，补上 `age`；
 * 生日是给定的（`hasGivenBirthday`）才补 `birthday: 'M月D日'`，兜底的 1 月 1 日不展示。
 * 尚无合法锚点或缺游戏时间时原样返回（与旧行为一致）。纯函数，不改入参。
 */
export function projectCharacterAge<
  T extends Pick<CharacterState, 'ageAnchor' | 'definition' | 'customFields'>,
>(character: T, now: Now | null | undefined): T & { age?: number; birthday?: string } {
  const age = characterAge(character, now);
  if (age === null || !character.ageAnchor) return character;
  const { ageAnchor, customFields, ...rest } = character;
  const { age: _age, birthday: _birthday, ...fields } = customFields ?? {};
  return {
    ...rest,
    customFields: fields,
    age,
    ...(hasGivenBirthday(character) ? { birthday: `${ageAnchor.month}月${ageAnchor.day}日` } : {}),
  } as unknown as T & { age: number; birthday?: string };
}

/**
 * 从旧世界书人物资料里取年龄：只认整行就是「年龄: 20」/「年龄：约400岁」的写法。
 * 「外貌约16岁 (实际百年以上)」这类带限定语的一律不猜，交给兜底。
 */
export function extractLoreAge(lore: string): number | undefined {
  const match = lore.match(/^[\s\-*·]*年龄\s*[:：]\s*约?\s*(\d{1,5})\s*岁?\s*$/m);
  return match ? parseInt(match[1], 10) : undefined;
}
