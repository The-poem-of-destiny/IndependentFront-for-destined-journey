import { z } from 'zod';
import type { CardPrompt } from './prompt/types';
import type { WorldBook, WorldBookEntry } from '../types/types';
import { filterNsfwText } from '../content/nsfw-filter';
import { LOCAL_COMBAT_ENABLED } from './actions/combat';

/** 只有当前内容源的核心和角色分区可以解析创建时保存的原书引用。 */
export function creationEntries(books: readonly WorldBook[] = []) {
  return books
    .filter((book) => book.partition === 'system_core' || book.partition === 'character')
    .flatMap((book) => book.entries);
}

const entry = z.strictObject({
  uid: z.string().min(1),
  name: z.string(),
  keys: z.array(z.string()),
  order: z.number(),
  // 包内条目仅保存引用。工坊或玩家提供的文本始终按资料读取。
  content: z.string().optional(),
});

export type CreationEntry = z.infer<typeof entry>;

/** 只有第 0 楼持有创建资料。游戏中的实时数值始终读当前楼的 stat。 */
export const createdRole = z.strictObject({
  name: z.string().trim().min(1),
  remainingPoints: z.number().optional(),
  persona: z.string(),
  plot: z.string().optional(),
  openingPrompt: z.string().refine((text) => !!text.trim()),
  core: entry.optional(),
  characters: z.array(entry),
  disabledCharacters: z.array(entry),
  extraEntries: z.array(entry),
});
export type CreatedRole = z.infer<typeof createdRole>;

/** 仅覆盖当前分支确认过的资料，保留第零楼供回退和原条件重抽。 */
export function activeRole(role: CreatedRole | undefined, meta: unknown) {
  if (!role || !meta || typeof meta !== 'object') return role;
  const { persona, plot } = meta as Record<string, unknown>;
  return {
    ...role,
    ...(typeof persona === 'string' ? { persona } : {}),
    ...(typeof plot === 'string' ? { plot } : {}),
  };
}

/** 旧档仍保留前端经验偏好，组装原卡请求时不附加战斗经验倍率。 */
function promptPersona(persona: string) {
  if (LOCAL_COMBAT_ENABLED || !persona.includes('经验档位')) return persona;
  try {
    const profile = JSON.parse(persona);
    if (profile?.玩家角色 && typeof profile.经验档位 === 'string') {
      delete profile.经验档位;
      return JSON.stringify(profile);
    }
  } catch {
    // 玩家可直接填写纯文本人设。
  }
  return persona;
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
    profile: { ...base.profile, persona: filterNsfwText(promptPersona(role.persona)) },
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
      promptPersona(role.persona),
      role.plot,
      ...local.map((e) => JSON.stringify({ 名称: e.name, 资料: e.content })),
    ]
      .filter(Boolean)
      .join('\n'),
  ).replace(/</g, '\\u003c');
}
