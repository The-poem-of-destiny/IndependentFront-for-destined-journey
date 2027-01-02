import { z } from 'zod';
import type { CardPrompt } from './prompt/types';
import type { WorldBook, WorldBookEntry } from '../types/types';
import { filterNsfwText } from '../content/nsfw-filter';
import { LOCAL_COMBAT_ENABLED } from './actions/combat';
import {
  WORKSHOP_BOOK_ID_PREFIX,
  WORKSHOP_PARTITION,
  workshopBookId,
} from '../workshop/workshop-types';
import { uidPartition } from '../content/worldbook-uid';

/** 原卡第一条备选问候。它只标记自建开局，不含剧情或变量操作。 */
export const CUSTOM_START_GREETING = '<customized>\n自定义开局开始\n</customized>';

/** 工坊按项目选择，系统核心单选，两者都不能被 DLC 目录绕过。 */
export function isDlcBook(book: WorldBook) {
  return (
    !!book.builtIn && book.partition !== 'creative_workshop' && book.partition !== 'system_core'
  );
}

export function dlcLabel(entry: WorldBookEntry) {
  return entry.extra?.workshop
    ? null
    : entry.name.match(/^\[DLC\]\[(角色|事件|扩展)\]\[([^\]]+)\](.*)$/s);
}

export function isDlcEntry(entry: WorldBookEntry) {
  return !!dlcLabel(entry);
}

/** 先保留原核心和角色的顺序，防止旧档的激活编号因新增目录而漂移。 */
export function creationEntries(books: readonly WorldBook[] = []) {
  const original = books
    .filter((book) => book.partition === 'system_core' || book.partition === 'character')
    .flatMap((book) => book.entries);
  return original.concat(
    books
      .filter((book) => book.partition !== 'character' && isDlcBook(book))
      .flatMap((book) => book.entries.filter(isDlcEntry)),
  );
}

const entry = z.strictObject({
  uid: z.string().min(1),
  name: z.string(),
  keys: z.array(z.string()),
  order: z.number(),
  // 包内条目和工坊项目仅保存引用。旧档可能仍含工坊正文。
  content: z.string().optional(),
});

export type CreationEntry = z.infer<typeof entry>;

// 游戏使用的结构化资料与玩家手写的人设分开，编辑人设不改动身份、生日或开局设置。
const creationProfile = z.object({
  玩家角色: z.record(z.string(), z.unknown()),
  开局难度: z.string().optional(),
  经验档位: z.string().optional(),
  命定核心: z.string().optional(),
});

/** 仅关联本机素材组，导入存档时不接受任意角色名作为换图目标。 */
export const playerPortraitKey: z.ZodType<string> = z.templateLiteral(['主角-', z.uuid()]);

/** 只有第 0 楼持有创建资料。游戏中的实时数值始终读当前楼的 stat。 */
export const createdRole = z.strictObject({
  name: z.string().trim().min(1),
  playerPortraitKey: playerPortraitKey.optional(),
  remainingPoints: z.number().optional(),
  interactiveProgression: z.boolean().optional(),
  persona: z.string(),
  profile: creationProfile.optional(),
  plot: z.string().optional(),
  openingPrompt: z.string().refine((text) => !!text.trim()),
  core: entry.optional(),
  characters: z.array(entry),
  disabledCharacters: z.array(entry),
  // 旧档按目录原有启用状态运行。显式空数组表示本档不启用任何 DLC。
  dlcEntryUids: z.array(z.string().min(1)).optional(),
  extraEntries: z.array(entry),
});
export type CreatedRole = z.infer<typeof createdRole>;

/** 早期楼层档把工坊命定核心的项目 UUID 和拼接正文直接写在 core 上。 */
export function workshopCoreUid(core: CreationEntry) {
  if (core.uid.startsWith(WORKSHOP_BOOK_ID_PREFIX)) return core.uid;
  if (core.content !== undefined && /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(core.uid))
    return workshopBookId(core.uid);
}

function isWorkshopEntry({ uid }: CreationEntry) {
  return uid.startsWith(WORKSHOP_BOOK_ID_PREFIX) || uidPartition(uid) === WORKSHOP_PARTITION;
}

/** 旧版笔记只覆盖附加项。新版的完整项目选择可以显式停用建档时的工坊核心。 */
export function floorWorkshopSelection(
  creation: CreatedRole | undefined,
  notes?: Record<string, unknown>,
) {
  const override = notes?.workshopEntries;
  const entries = (
    override === undefined
      ? (creation?.extraEntries ?? [])
      : (createdRole.shape.extraEntries.safeParse(override).data ?? [])
  ).filter(isWorkshopEntry);
  const core = creation?.core;
  const uid = core && workshopCoreUid(core);
  if (!core || !uid) return entries;
  if (override !== undefined && (notes?.workshopEntriesVersion === 2 || core.uid === uid))
    return entries;
  return [...entries, { uid, name: core.name, order: 0, keys: [] }];
}

function workshopProjectIdFromUid(uid: string): string | undefined {
  if (uid.startsWith(WORKSHOP_BOOK_ID_PREFIX)) {
    const id = uid.slice(WORKSHOP_BOOK_ID_PREFIX.length);
    return id || undefined;
  }
  if (uid.startsWith('workshop.') && uidPartition(uid) === WORKSHOP_PARTITION) {
    const colon = uid.indexOf(':');
    const id = colon > 'workshop.'.length ? uid.slice('workshop.'.length, colon) : '';
    return id || undefined;
  }
  return undefined;
}

/** 检测当前楼层档启用了哪些本机未安装的创意工坊项目（非破坏性，不擦除存档记录）。 */
export function missingWorkshopEntries(
  creation: CreatedRole | undefined,
  notes: Record<string, unknown> | undefined,
  installedProjectIds: ReadonlySet<string>,
): { missingCore?: CreationEntry; missingEntries: CreationEntry[] } {
  const installed = new Set([...installedProjectIds].map((id) => id.toLowerCase()));
  const selected = floorWorkshopSelection(creation, notes);
  const coreUid = creation?.core && workshopCoreUid(creation.core);
  const missingEntries: CreationEntry[] = [];
  const seen = new Set<string>();
  let missingCore: CreationEntry | undefined;
  for (const item of selected) {
    const projectId = workshopProjectIdFromUid(item.uid);
    if (!projectId) continue;
    const normalized = projectId.toLowerCase();
    if (installed.has(normalized)) continue;
    if (
      coreUid &&
      (item.uid === coreUid || normalized === workshopProjectIdFromUid(coreUid)?.toLowerCase())
    ) {
      missingCore = creation?.core;
    }
    if (!seen.has(normalized)) {
      seen.add(normalized);
      missingEntries.push(item);
    }
  }
  return { ...(missingCore ? { missingCore } : {}), missingEntries };
}

/** 旧楼层档可能带着已卸载的工坊正文。新请求只从当前安装目录读取工坊资料。 */
export function withoutWorkshopSnapshots(role: CreatedRole | undefined, workshopCoreName?: string) {
  if (!role) return;
  const isWorkshopCore = role.core && workshopCoreUid(role.core);
  const profile = role.profile;
  return {
    ...role,
    profile:
      isWorkshopCore && role.core && profile?.命定核心 === role.core.name
        ? { ...profile, 命定核心: workshopCoreName }
        : profile,
    core: isWorkshopCore ? undefined : role.core,
    extraEntries: role.extraEntries.filter((entry) => !isWorkshopEntry(entry)),
  };
}

/** 仅覆盖当前分支确认过的资料，保留第零楼供回退和原条件重抽。 */
export function activeRole(role: CreatedRole | undefined, meta: unknown) {
  if (!role || !meta || typeof meta !== 'object') return role;
  const { persona, profile, plot } = meta as Record<string, unknown>;
  const currentProfile =
    profile === undefined ? undefined : creationProfile.safeParse(profile).data;
  return {
    ...role,
    ...(currentProfile && { profile: currentProfile }),
    ...(typeof persona === 'string' ? { persona } : {}),
    ...(typeof plot === 'string' ? { plot } : {}),
  };
}

/** 在预设编译前绑定角色。宏和模板中的分隔符使用全角形式，资料中保留原名。 */
export function scopedCardPrompt(base: CardPrompt, role?: CreatedRole): CardPrompt {
  if (!role) return base;
  const user = role.name
    .replace(/[<>{}'"\x60\\]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 0xfee0))
    .replace(/[\r\n\u2028\u2029]/g, ' ');
  return {
    ...base,
    user,
    profile: { ...base.profile, persona: filterNsfwText(role.persona) },
  };
}

/** 放在模板执行之后，单独计入预算，避免只靠首轮玩家消息保存角色设定。 */
export function creationContext(
  role: CreatedRole,
  recent: string[],
  builtIn: readonly WorldBookEntry[] = [],
) {
  const trusted = new Set(builtIn.map((entry) => entry.uid));
  const scan = recent.join('\n').toLowerCase();
  const local = [
    ...(role.core ? [role.core] : []),
    ...role.extraEntries,
    ...role.characters.filter((e) =>
      [e.name, ...e.keys].some((key) => key.trim() && scan.includes(key.trim().toLowerCase())),
    ),
  ].filter((e) => e.content && !trusted.has(e.uid));
  return filterNsfwText(
    [
      role.profile &&
        JSON.stringify({
          ...role.profile,
          经验档位: LOCAL_COMBAT_ENABLED ? role.profile.经验档位 : undefined,
        }),
      role.persona,
      role.plot,
      ...local.map((e) => JSON.stringify({ 名称: e.name, 资料: e.content })),
    ]
      .filter(Boolean)
      .join('\n'),
  ).replace(/</g, '\\u003c');
}
