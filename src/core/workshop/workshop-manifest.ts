/**
 * workshop-manifest.ts — 上游 JSON → 内部形状（Phase 1 / P1-1）
 *
 * 为什么存在: 上游是**第三方持续演进的服务**，字段会增会删会改名。把「读上游 JSON」
 * 收在一个纯函数里，等于把整个兼容层的脆弱面压缩成一个可以逐字段断言的文件：
 * 上游加字段 → 我们忽略；上游删字段 → 我们给安全缺省；上游改类型 → 我们守类型。
 * **本模块永不抛异常**（除非调用方传的不是 JSON 可解析值），因为一次上游字段调整
 * 不应该让用户的工坊页整个白屏。
 *
 * 三条解析线各自独立:
 * - `parseProjectMeta()` 吃 `GET /api/projects/{id}` 的 `project` 对象（实测 33 字段）
 * - `parseSocialMeta()` / `parseToggleAck()` 吃**同一个** project 对象的社交字段，
 *   与 toggle 端点的回执（D22/D23）—— 独立成线是因为社交面**绝不落库**，
 *   类型上就不能与落库那半边混在一起
 * - `parsePayload()` 吃 `downloadUrl` 的载荷文件 + 详情响应里的 `regexEntriesPreview`
 *
 * ⚠️ 上游世界书条目有**两种形状**（详见 workshop-types.WorkshopSourceEntry）:
 * 详情预览里 `uid` 是字符串且有 `enabled`；载荷文件里 `uid` 是数字且只有 `disable`。
 * 本模块把两者归一，下游不再需要知道差别。
 *
 * ⚠️ 载荷文件的**外层**也有三种形状（对齐上游 `normalizeWorldbookSourceEntries`）:
 * 裸数组 / `{ entries: [] }` / `{ entries: { <key>: {} } }`。
 *
 * 纯度约束: 无 I/O、无 Dexie、无 Vue、无浏览器全局、无异常。
 *
 * 设计: docs/planning/2026-07-31-creative-workshop-compat-design.md D13 / 附录 A / 附录 C
 */

import type {
  WorkshopListingMeta,
  WorkshopPayload,
  WorkshopProjectMeta,
  WorkshopSocialMeta,
  WorkshopSourceEntry,
  WorkshopSourceRegex,
  WorkshopToggleAck,
} from './workshop-types';

// ═══════════════════════════════════════════════════════════
// 取值原语 —— 每一个都「拿不到就给缺省」，绝不抛
// ═══════════════════════════════════════════════════════════

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function pick(source: unknown, key: string): unknown {
  return isRecord(source) ? source[key] : undefined;
}

/** 取第一个非空字符串；全都拿不到则返回 fallback */
function readString(source: unknown, keys: string[], fallback = ''): string {
  for (const key of keys) {
    const value = pick(source, key);
    if (typeof value === 'string' && value.length > 0) return value;
  }
  return fallback;
}

function readNumber(source: unknown, keys: string[], fallback: number): number {
  for (const key of keys) {
    const value = pick(source, key);
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    // 上游偶有数字串（uid 在预览里就是 "0"）
    if (typeof value === 'string' && value.trim() !== '') {
      const parsed = Number(value);
      if (Number.isFinite(parsed)) return parsed;
    }
  }
  return fallback;
}

/** 取可空数字：拿不到 → null（`minDepth` 实测就是 null，与「没设」同义） */
function readNullableNumber(source: unknown, keys: string[]): number | null {
  for (const key of keys) {
    const value = pick(source, key);
    if (typeof value === 'number' && Number.isFinite(value)) return value;
  }
  return null;
}

function readBoolean(source: unknown, keys: string[], fallback: boolean): boolean {
  for (const key of keys) {
    const value = pick(source, key);
    if (typeof value === 'boolean') return value;
  }
  return fallback;
}

function readStringArray(source: unknown, keys: string[]): string[] {
  for (const key of keys) {
    const value = pick(source, key);
    if (Array.isArray(value)) {
      return value.filter((item): item is string => typeof item === 'string');
    }
  }
  return [];
}

function readNumberArray(source: unknown, keys: string[]): number[] {
  for (const key of keys) {
    const value = pick(source, key);
    if (Array.isArray(value)) {
      return value.filter(
        (item): item is number => typeof item === 'number' && Number.isFinite(item),
      );
    }
  }
  return [];
}

// ═══════════════════════════════════════════════════════════
// 项目元数据（D13）
// ═══════════════════════════════════════════════════════════

/**
 * 上游 `project` 对象 → `WorkshopProjectMeta`。
 *
 * 只取 D13 要的那几个字段，其余 17 个身份/审核/社交字段刻意丢弃。
 *
 * @param raw 上游 `project` 对象；也容忍整个详情响应（会自动下钻 `.project`）
 * @returns 解析结果；**`id` 缺失时返回 `null`** —— 没有 id 的项目在本引擎里无法寻址
 *          （世界书 id、规则 id、分配器记录全靠它），落库只会造出一行找不回来的垃圾。
 *          这是本模块唯一的「拒绝」，其余字段一律给安全缺省。
 */
export function parseProjectMeta(raw: unknown): WorkshopProjectMeta | null {
  // 容忍调用方把整个 `{ project, worldbookEntriesPreview, regexEntriesPreview }` 丢进来
  const source = isRecord(raw) && isRecord(raw.project) ? raw.project : raw;

  const id = readString(source, ['id']).trim();
  if (!id) return null;

  const meta: WorkshopProjectMeta = {
    id,
    // 上游 rootProjectId 可选；自己就是根时回退到 id（实测首发项目两者相同）
    rootProjectId: readString(source, ['rootProjectId'], id),
    name: readString(source, ['name'], '未命名项目'),
    description: readString(source, ['description'], ''),
    // 上游 zod 的 default 也是 '1.0.0'；版本只做串比对不解析（D13）
    version: readString(source, ['version'], '1.0.0'),
    // authorGlobalName 优先，回退 authorName（D13）
    authorName: readString(source, ['authorGlobalName', 'authorName'], '未知作者'),
    tags: readStringArray(source, ['tags']),
    downloadUrl: readString(source, ['downloadUrl'], ''),
    fileSize: Math.max(0, Math.trunc(readNumber(source, ['fileSize'], 0))),
  };

  // 上游字段名是 coverImage；同时接受 coverUrl 以防上游改名
  const coverUrl = readString(source, ['coverImage', 'coverUrl']);
  if (coverUrl) meta.coverUrl = coverUrl;

  return meta;
}

// ═══════════════════════════════════════════════════════════
// 社交面（D22）
// ═══════════════════════════════════════════════════════════

/** 计数一律非负整数：上游给了负数/小数/数字串都不该原样渲染到按钮旁边 */
function readCount(source: unknown, keys: string[]): number {
  return Math.max(0, Math.trunc(readNumber(source, keys, 0)));
}

/**
 * 上游 `project` 对象 → {@link WorkshopSocialMeta}（D22）。
 *
 * 与 {@link parseProjectMeta} **吃同一个入参**，这是刻意的：社交字段就长在同一个
 * 响应里，分成两个函数只是为了让「落库的那一半」与「纯内存的那一半」在类型上
 * 无法混淆（D22）。调用方对同一份 raw 调两次，**不产生任何额外请求**。
 *
 * 缺字段一律 0 / false —— 上游未登录时不返回 `userLiked`，异常兜底路径会硬编码
 * `false`，两种情况我们都只当「不知道」，绝不据此判定用户没赞过（§1.3）。
 *
 * @param raw 上游 `project` 对象；也容忍整个详情响应（会自动下钻 `.project`）
 */
export function parseSocialMeta(raw: unknown): WorkshopSocialMeta {
  const source = isRecord(raw) && isRecord(raw.project) ? raw.project : raw;
  return {
    likesCount: readCount(source, ['likesCount']),
    subscribesCount: readCount(source, ['subscribesCount']),
    downloadsCount: readCount(source, ['downloadsCount']),
    userLiked: readBoolean(source, ['userLiked'], false),
    userSubscribed: readBoolean(source, ['userSubscribed'], false),
  };
}

/**
 * 上游 `project` 对象 → {@link WorkshopListingMeta}（Phase 4）。
 *
 * 与 {@link parseProjectMeta} / {@link parseSocialMeta} 同样**吃同一个入参**、同样
 * 零额外请求。三分而不是合一，为的是让「落库的」「随时变的社交值」「随时变的审核
 * 状态」在类型上无法互相污染。
 *
 * 头像的两种上游形态都吃:
 * - 完整 URL（现状：服务端已在 `/api/projects` 与 `/api/my/projects` 拼好）
 * - 裸哈希（上游若哪天回退到直出 DB 列）—— 用 `authorId` 拼出 CDN 地址
 *
 * 拼不出来一律空串，**绝不返回半截 URL** —— `<img src="">` 会让浏览器去请求当前
 * 页面地址，然后画一个碎图标。
 */
export function parseListingMeta(raw: unknown): WorkshopListingMeta {
  const source = isRecord(raw) && isRecord(raw.project) ? raw.project : raw;
  const authorId = readString(source, ['authorId']);
  const rawAvatar = readString(source, ['authorAvatar', 'authorAvatarUrl']);

  return {
    authorId,
    authorAvatarUrl: resolveAuthorAvatar(authorId, rawAvatar),
    status: readString(source, ['status']),
    reviewTarget: readString(source, ['reviewTarget']),
    rejectReason: readString(source, ['rejectReason']),
    hasPendingDraft: readBoolean(source, ['hasPendingDraft'], false),
    // 缺省 true：上游列表接口只返回已公开的项目，那里根本不带这个字段
    visibility: readBoolean(source, ['visibility'], true),
    updatedAt: readString(source, ['updatedAt', 'latestApprovedAt']),
  };
}

/** 完整 URL 原样用；裸哈希拼 CDN；两者都不成立回空串 */
function resolveAuthorAvatar(authorId: string, rawAvatar: string): string {
  if (!rawAvatar) return '';
  if (/^https?:\/\//i.test(rawAvatar)) return rawAvatar;
  if (!authorId) return '';
  return `https://cdn.discordapp.com/avatars/${authorId}/${rawAvatar}.webp?size=100`;
}

/**
 * toggle 端点回执 → {@link WorkshopToggleAck}。
 *
 * 上游两个动作的旗标字段名不同（`liked` / `subscribed`），此处按**两个都试**归一，
 * 免得调用方为了两行字段名各写一遍解析 —— 上游哪天统一命名，也只改这一处。
 *
 * ⚠️ 旗标缺失时回 `false`、计数缺失时回 0，但**调用方不该把这当成成功回执**：
 * 只有 HTTP 2xx 才代表翻转真的发生了，本函数只负责读字段（永不抛）。
 */
export function parseToggleAck(raw: unknown): WorkshopToggleAck {
  return {
    active: readBoolean(raw, ['liked', 'subscribed', 'active'], false),
    count: readCount(raw, ['count', 'likesCount', 'subscribesCount']),
  };
}

// ═══════════════════════════════════════════════════════════
// 载荷
// ═══════════════════════════════════════════════════════════

/** 上游三种外层形状 → 条目数组（对齐上游 `normalizeWorldbookSourceEntries`） */
function unwrapEntryList(raw: unknown, keys: string[]): unknown[] {
  if (Array.isArray(raw)) return raw;
  if (!isRecord(raw)) return [];
  for (const key of keys) {
    const value = raw[key];
    if (Array.isArray(value)) return value;
    // `{ entries: { "0": {...} } }` —— ST 导出偶尔是对象映射
    if (isRecord(value)) return Object.values(value);
  }
  return [];
}

function clampSelectiveLogic(value: number): 0 | 1 | 2 | 3 {
  const n = Math.trunc(value);
  return n === 1 || n === 2 || n === 3 ? n : 0;
}

function parseSourceEntry(raw: unknown, index: number): WorkshopSourceEntry {
  const rawUid = pick(raw, 'uid');
  const rawNestedSourceUid = pick(pick(pick(raw, 'extra'), 'workshop'), 'sourceUid');
  // 原样保留（string | number）供溯源；若二次洗白把官方 UID 藏在 extra.workshop.sourceUid，也必须保留供安装闸拦截
  const nestedIsOfficial =
    typeof rawNestedSourceUid === 'string' &&
    (rawNestedSourceUid.startsWith('fated:') || rawNestedSourceUid.startsWith('placeholder:'));
  const sourceUid: string | number = nestedIsOfficial
    ? rawNestedSourceUid
    : typeof rawUid === 'string' || typeof rawUid === 'number'
      ? rawUid
      : index;

  // 名字是 D15 按名匹配的逻辑键，必须非空且在项目内稳定。
  // 上游 comment 为空时只能拿序号兜底 —— 这类条目在上游重排时会错配，
  // 但除此之外没有更好的锚点（内容会变，uid 是我们要抛弃的东西）。
  const name = readString(raw, ['comment', 'name']).trim() || `未命名条目 ${index + 1}`;

  // 预览形状有 `enabled`；载荷形状只有 `disable`。两者都没有 → 默认启用。
  const rawEnabled = pick(raw, 'enabled');
  const constant = pick(raw, 'constant');
  const enabled =
    typeof rawEnabled === 'boolean' ? rawEnabled : !readBoolean(raw, ['disable'], false);

  return {
    sourceUid,
    name,
    content: readString(raw, ['content'], ''),
    enabled,
    ...(typeof constant === 'boolean' ? { constant } : {}),
    key: readStringArray(raw, ['key', 'keys']),
    keysecondary: readStringArray(raw, ['keysecondary']),
    selectiveLogic: clampSelectiveLogic(readNumber(raw, ['selectiveLogic'], 0)),
    order: readNumber(raw, ['order'], 100),
    // ST 默认 position 0（before_char）；实测工坊条目多为 4（at_depth），原样保留
    position: readNumber(raw, ['position'], 0),
  };
}

function parseSourceRegex(raw: unknown, index: number): WorkshopSourceRegex {
  return {
    // 上游 uuid；缺失时用序号兜底，保证规则 id 在项目内唯一
    id: readString(raw, ['id'], `#${index}`),
    scriptName: readString(raw, ['scriptName', 'script_name'], ''),
    findRegex: readString(raw, ['findRegex', 'find_regex'], ''),
    replaceString: readString(raw, ['replaceString', 'replace_string'], ''),
    disabled: readBoolean(raw, ['disabled'], false),
    markdownOnly: readBoolean(raw, ['markdownOnly'], false),
    promptOnly: readBoolean(raw, ['promptOnly'], false),
    runOnEdit: readBoolean(raw, ['runOnEdit'], false),
    trimStrings: readStringArray(raw, ['trimStrings']),
    // ⚠️ 枚举非布尔（实测 0 / 2）。若上游哪天真给了布尔，true→1 / false→0，
    // 不让类型谎报；mapper 只在 findRegex 真含宏、该模式可达时报告缺口。
    substituteRegex: (() => {
      const value = pick(raw, 'substituteRegex');
      if (typeof value === 'boolean') return value ? 1 : 0;
      return readNumber(raw, ['substituteRegex'], 0);
    })(),
    minDepth: readNullableNumber(raw, ['minDepth']),
    maxDepth: readNullableNumber(raw, ['maxDepth']),
    placement: readNumberArray(raw, ['placement']),
  };
}

/**
 * 上游载荷 → 规范化的两条内容轴。
 *
 * 世界书条目与正则条目在上游**来自不同的响应**（条目在 `downloadUrl` 文件里，
 * 正则在详情响应的 `regexEntriesPreview` 里 —— 实测正则预览带完整
 * `replaceString`，最长 340 KB，不是截断预览）。调用方可以分别传、也可以合成
 * 一个对象传，本函数两种都吃:
 *
 * ```ts
 * parsePayload(downloadedArray)                              // 只有条目
 * parsePayload({ entries: [...] })                           // ST 导出形状
 * parsePayload({ worldbookEntries: [...], regexEntries: [] }) // 合成形状
 * parsePayload({ ...detail, entries: downloadedArray })       // 详情 + 载荷
 * ```
 *
 * 永不抛：拿不到就是空数组。
 */
export function parsePayload(raw: unknown): WorkshopPayload {
  const worldbookRaw = unwrapEntryList(raw, [
    'entries',
    'worldbookEntries',
    'worldbook_entries',
    'worldbookEntriesPreview',
  ]);
  // 裸数组已被 worldbook 侧吃掉，正则只可能在对象形状里
  const regexRaw = Array.isArray(raw)
    ? []
    : unwrapEntryList(raw, ['regexEntries', 'regexEntriesPreview', 'regexes', 'regex_entries']);

  return {
    worldbookEntries: worldbookRaw.filter(isRecord).map(parseSourceEntry),
    regexEntries: dedupeRegexIds(regexRaw.filter(isRecord).map(parseSourceRegex)),
  };
}

/**
 * 正则 id 在**项目内**唯一化。
 *
 * 上游 JSON 是不可信输入，两条正则完全可能共用一个 uuid。缺 id 的那条
 * `parseSourceRegex` 已用 `#<序号>` 兜底，但**非空的重复 id 从来没人管**，后果有两处:
 *
 * - 装前检视里两行拿到同一个 `:key`，展开一条会连带展开另一条（Vue 复用同 key 的节点）
 * - ★ 更严重: 安装时 `workshopRuleId(projectId, id)` 撞号，后一条规则**静默覆盖**
 *   前一条 —— 用户看到「装了 5 条正则」，实际库里只有 4 条
 *
 * 保留**首次出现者的原 id**（与 `worldbook-migration.dedupeIds` 同一取舍：先到者
 * 不改号，免得动到已经被引用的那个），其后重复者追加 `#<序号>`。
 */
function dedupeRegexIds(entries: WorkshopSourceRegex[]): WorkshopSourceRegex[] {
  const seen = new Set<string>();
  return entries.map((entry, index) => {
    if (!seen.has(entry.id)) {
      seen.add(entry.id);
      return entry;
    }
    // 兜底串本身也可能再撞（极端构造），所以循环到真正没占用为止
    let candidate = `${entry.id}#${index}`;
    let salt = index;
    while (seen.has(candidate)) candidate = `${entry.id}#${++salt}`;
    seen.add(candidate);
    return { ...entry, id: candidate };
  });
}
