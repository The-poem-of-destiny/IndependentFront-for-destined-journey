/**
 * content-source.ts — 内容-引擎分离（波 1）的纯函数层（ContentProvider 的引擎半边）。
 *
 * 设计全文: `docs/planning/2026-08-05-content-engine-separation-design.md` §5.1。
 *
 * 为什么存在: 内容包（content pack）的校验、分节解析、安装计划**全部是纯同步函数**，
 * 零 I/O 全可单测——这与工坊子系统（`workshop-install-plan.ts`）和素材子系统
 * （`asset-import-plan.ts`）是同一个规矩：把决策从执行里剥出来，store 拿到计划后只做
 * 一件蠢事（照单写行）。
 *
 * 纯度约束: 无 I/O、无 Dexie、无 Vue。**有**一处对浏览器全局的惰性引用——SHA-256
 * 工具经 `media-hash.ts`（仓里唯一一份实现，见该文件头注释）惰性取 `crypto.subtle`；
 * 不安全上下文下返回 `undefined`，调用方回落到同步确定性 hash。planner 的逐书基线
 * 冲突判定**不**用 SHA-256（异步会把 planner 传染成 async），用的是本文件导出的同步
 * `hashContentDeterministic`（照 `workshop-install-plan.ts` 的 `hashWorkshopContent` 先例）。
 *
 * 本波（T1）交付范围:
 * - `validatePackOrThrow` —— 完整实现（格式 / 引擎版本 / 分节形状 / `creative_workshop` 分区拒绝）
 * - `hashContentDeterministic` / `hashWorldBook` / `hashPackSectionSha256` —— 完整实现
 * - `resolveSection` —— 完整实现（三态语义，纯函数）
 * - `planPackInstall` —— **只立骨架 + 类型**（签名 + 返回 `// TODO(T6)` 空计划）；
 *   四态判定逻辑是 T6 的任务
 *
 * 设计: docs/planning/2026-08-05-content-engine-separation-design.md §4 / §5.1 / §5.2 / D8 / D17 / D19 / D20
 */

import { lintNsfwMarkup } from './nsfw-filter';
import { isPresetPlugin } from '../turn/preset-plugin';
import { validateLoreProtocol } from './lore-protocol';
import { isNovelBackgroundSection } from './novel-backgrounds';
import { isWorldBookUid, uidPartition } from './worldbook-uid';
import { isMediaHashAvailable, hashMediaBytes } from '../assets/media-hash';
import type {
  ContentPack,
  EngineVersionGate,
  PackBaseline,
  PackFormatVersion,
  PackInstallPlan,
  PackValidationNote,
  TurnPresetCatalog,
} from '../types/types-content';
import { planPackInstall as planPackInstallImpl } from './content-pack-plan';
import type { CurrentLibrary } from './content-pack-plan';
import type { WorldBook, BeautifierRule } from '../types/types';

// ═══════════════════════════════════════════════════════════
// 常量
// ═══════════════════════════════════════════════════════════

/** 当前合法的内容包格式版本（§4）。未知值一律记 error note */
export const CURRENT_PACK_FORMAT_VERSION: PackFormatVersion = 1;

/** 工坊分区名（D8: pack 校验器拒绝此分区的世界书） */
const CREATIVE_WORKSHOP_PARTITION = 'creative_workshop';

// ═══════════════════════════════════════════════════════════
// 内容态上报钩子（D16 / §5.5 census —— 引擎层 fetch 的 provider 出口）
// ═══════════════════════════════════════════════════════════

/**
 * 一次内容 fetch 的上报载荷（§5.5）。
 *
 * 引擎层（`beautifier.ts` / `builtin-worldbooks.ts`）不能直接 import UI store
 * （依赖边方向：UI → 引擎，不可反转）。所以 provider 暴露一个**注入式上报钩子**，
 * 由 UI 层的 content-store 在 boot 时 `setContentFetchReporter` 注册。
 *
 * 与 `engine-settings.ts` 的 `setEngineSettingsProvider` 同一注入缝先例。
 * 引擎层在 fetch 完成后调 `reportContentFetch(...)`；钩子未注册时静默 no-op
 * （单测环境不强制挂 Pinia）。
 */
export interface ContentFetchReport {
  source: string;
  status?: number;
  ok: boolean;
  error?: string;
}

/** 注入式上报回调（由 content-store boot 时注册；未注册时 no-op） */
let contentFetchReporter: ((report: ContentFetchReport) => void) | null = null;

/**
 * 注册内容态上报回调（UI 层 boot 时调用）。
 *
 * 🔴 引擎层不 import UI store；这条钩子是引擎层 fetch 上报 contentStatus 的唯一出口。
 * 注册幂等：后注册覆盖前一个。
 */
export function setContentFetchReporter(fn: ((report: ContentFetchReport) => void) | null): void {
  contentFetchReporter = fn;
}

/**
 * 上报一次内容 fetch 的结果（引擎层调用）。
 *
 * 🔴 行为兜底不变：钩子未注册时 no-op，不抛、不阻塞。
 */
export function reportContentFetch(report: ContentFetchReport): void {
  try {
    contentFetchReporter?.(report);
  } catch {
    /* 上报自身永不抛 */
  }
}

// ═══════════════════════════════════════════════════════════
// pack 美化规则注入缝（D20：pack 规则走 provider 内存层，不写用户表）
// ═══════════════════════════════════════════════════════════

/**
 * 读取已解析出的 pack 美化规则集（美化规则 provider 内存层的读取入口）。
 *
 * 🔴 D20：pack 规则走 **provider 内存层**（`presetRules` 语义，`isBuiltin: true`，
 * 参与 `builtinDisabled` 门控），**不写用户表** —— 卸载天然免费。消费方
 * （beautifier-store 的 `refreshPresetRules`，§5.6 恢复默认矩阵）经此取当前生效的
 * pack 规则；装包时由 content-store 的 `setPackRulesProvider` 注册，卸载时注册回
 * 无 pack 版本（返回 undefined → 消费方回落占位文件）。
 *
 * 与 `setContentFetchReporter` 同一个注入缝先例。
 */
export type PackRulesProvider = () => readonly BeautifierRule[] | undefined;

/** 当前生效的 pack 美化规则读取器（content-store 装包/卸载时注册） */
let packRulesProvider: PackRulesProvider | null = null;

/**
 * 注册 pack 美化规则读取器（唯一生产注册点 = content-store 的装包/卸载执行器）。
 * 传 `null` = 无 pack（占位态），消费方回落占位文件。
 */
export function setPackRulesProvider(fn: PackRulesProvider | null): void {
  packRulesProvider = fn;
}

/**
 * 取当前生效的 pack 美化规则；无 pack / 未注册返回 `undefined`（消费方回落占位文件）。
 */
export function getPackRules(): readonly BeautifierRule[] | undefined {
  try {
    return packRulesProvider?.();
  } catch {
    return undefined;
  }
}

// ═══════════════════════════════════════════════════════════
// 确定性 hash 工具（同步，planner 内部用）
// ═══════════════════════════════════════════════════════════

/**
 * 内容正文的确定性 hash（同步，不依赖 `crypto.subtle`）。
 *
 * 🔴 **planner 的逐书基线冲突判定专用**。它刻意**不用** `crypto.subtle`：
 * 1. `crypto.subtle` 是异步的，用它就得把 `planPackInstall` 改成 async，而「纯同步出计划」
 *    是这一层存在的全部理由（照 `workshop-install-plan.ts` 的 `hashWorkshopContent` 先例）。
 * 2. 冲突判定不需要密码学强度——没有对手在构造碰撞，只有用户在编辑条目正文，任何一次
 *    真实编辑都会翻动大量比特。
 *
 * 实现是双种子 FNV-1a 32 位拼成 16 位十六进制（约 64 位空间），与
 * `hashWorkshopContent` **同算法**（刻意复刻而非复用，避免引擎层依赖工坊纯函数模块；
 * T6 planner 落地后如需统一可再收口）。
 *
 * **不变式**: 同输入永远产同 hash；不同输入（不同长度或不同字符）极大概率产不同 hash。
 * 测试钉住这两条。
 */
export function hashContentDeterministic(content: string): string {
  let h1 = 0x811c9dc5; // FNV offset basis
  let h2 = 0x01000193; // 换一个起点，让两条链不同步
  for (let i = 0; i < content.length; i++) {
    const code = content.charCodeAt(i);
    h1 = Math.imul(h1 ^ code, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ ((code << 5) | (code >>> 11)), 0x85ebca6b) >>> 0;
  }
  // 长度进哈希：截断/追加空白这类「同字符集」编辑也能被区分
  h2 = Math.imul(h2 ^ content.length, 0xc2b2ae35) >>> 0;
  return h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0');
}

/**
 * 一本世界书的确定性 hash（按其正文拼成稳定串后过 `hashContentDeterministic`）。
 *
 * 只把**内容语义**字段拼进 hash —— `id` / `name` / `partition` / `builtIn` 不进：
 * 它们是稳定标识，hash 的目的是判「正文被人改过吗」（D20 四态规则的 `updated` vs
 * `conflicted` 判据），改了名字/分区等于换了书，不该被当成「同一本书被编辑过」。
 * 条目的 `uid` 也不进 hash（uid 是引擎内寻址句柄，铁律 1：逻辑键 = 名字）。
 *
 * @param book 一本世界书
 * @returns 16 位十六进制 hash 串
 */
export function hashWorldBook(book: WorldBook): string {
  // 条目按 uid 稳定排序后拼，避免条目重排导致 hash 漂移
  const entries = [...book.entries].sort((a, b) => a.uid.localeCompare(b.uid));
  const payload = entries
    .map(
      (e) =>
        `${e.name} ${e.enabled ? 1 : 0} ${e.content} ${e.key.join(',')} ${e.selectiveLogic} ${e.order}`,
    )
    .join('');
  return hashContentDeterministic(payload);
}

/**
 * 一段任意字节/字符串的 SHA-256 hash（异步，依赖 `crypto.subtle`）。
 *
 * 🔴 这是构建器给 `sectionHashes`（§4）盖章用的——D40 升级 diff 展示与快速比对。
 * **不**用于 planner 的逐书基线冲突判定（那是同步的 `hashContentDeterministic`）。
 * 两者用途不同、不许混用（D18 hash 分工）。
 *
 * @returns SHA-256 小写 hex（带 `sha256:` 前缀，对齐 §4 的 `sectionHashes` 形状）；
 *          `crypto.subtle` 不可用时返回 `undefined`
 */
export async function hashPackSectionSha256(content: string): Promise<string | undefined> {
  if (!isMediaHashAvailable()) return undefined;
  const bytes = new TextEncoder().encode(content);
  const digest = await hashMediaBytes(bytes);
  return digest ? `sha256:${digest}` : undefined;
}

// ═══════════════════════════════════════════════════════════
// 校验（§5.2：validate 先于任何写入）
// ═══════════════════════════════════════════════════════════

/**
 * 校验一个内容包，返回问题记录数组（**不 throw**，§4 规则）。
 *
 * 校验项:
 * 1. `formatVersion` 必须是 `1`（CURRENT_PACK_FORMAT_VERSION）；非数值 / 未知值 → error
 * 2. `packId` / `packVersion` 必须是非空字符串；缺 → error
 * 3. `minEngineVersion` 与 `__ENGINE_VERSION__` semver 比对（D40）—— **本波缺省=跳过**：
 *    `typeof __ENGINE_VERSION__ === 'undefined'` 时不做版本门（见 {@link checkEngineVersion}）
 * 4. 各分节 if-present 形状校验（数组/对象类型；`agentDefaults.version` / `.agents` 等）
 * 5. 🔴 拒 `creative_workshop` 分区的世界书（D8：工坊分区是信任边界，不许 pack 染指）→ error
 *
 * 调用方据 `notes.some(n => n.level === 'error')` 判是否阻止安装。
 *
 * @param pack 待校验的内容包（已是 `JSON.parse` 后的对象）
 * @returns 校验问题记录数组（空 = 通过）
 */
export function validatePackOrThrow(pack: unknown): PackValidationNote[] {
  const notes: PackValidationNote[] = [];

  // pack 顶层必须是对象
  if (!isPlainObject(pack)) {
    notes.push(makeError('not-object', '内容包根必须是 JSON 对象，实际是 ' + typeof pack));
    return notes; // 不是对象，后续校验无意义
  }

  // formatVersion
  if (pack.formatVersion !== CURRENT_PACK_FORMAT_VERSION) {
    notes.push(
      makeError(
        'bad-format-version',
        `formatVersion 必须是 ${CURRENT_PACK_FORMAT_VERSION}，实际是 ${JSON.stringify(pack.formatVersion)}`,
      ),
    );
  }

  if (pack.loreRoutingVersion !== undefined) {
    if (pack.loreRoutingVersion !== 1)
      notes.push(makeError('bad-lore-routing-version', '不支持的 loreRoutingVersion'));
    else if (pack.worldBooks !== undefined)
      notes.push(
        ...validateLoreProtocol(pack.worldBooks).map((message) =>
          makeError('bad-lore-routing', message),
        ),
      );
  }

  // packId / packVersion
  if (typeof pack.packId !== 'string' || pack.packId.length === 0) {
    notes.push(makeError('missing-pack-id', 'packId 必须是非空字符串'));
  }
  if (typeof pack.packVersion !== 'string' || pack.packVersion.length === 0) {
    notes.push(makeError('missing-pack-version', 'packVersion 必须是非空 semver 字符串'));
  }

  // minEngineVersion（D40）—— 本波缺省=跳过
  const minEngineVersion =
    typeof pack.minEngineVersion === 'string' ? pack.minEngineVersion : undefined;
  const gate = checkEngineVersion(minEngineVersion);
  if (gate.result === 'too-new') {
    notes.push(
      makeError(
        'engine-too-old',
        `pack 要求引擎 ≥ ${gate.packMin}，当前引擎版本 ${gate.engineVersion ?? '(未注入)'} 不满足`,
      ),
    );
  }

  // worldBooks 分节形状 + creative_workshop 分区拒绝（D8）
  if (pack.worldBooks !== undefined) {
    const wbNotes = validateWorldBooksSection(pack.worldBooks);
    notes.push(...wbNotes);
  }

  // agentDefaults 分节形状
  if (pack.agentDefaults !== undefined) {
    notes.push(...validateAgentDefaultsSection(pack.agentDefaults));
  }

  // presets 分节形状
  if (pack.presets !== undefined) {
    if (!Array.isArray(pack.presets)) {
      notes.push(makeError('bad-presets-section', 'presets 分节必须是数组'));
    }
  }

  if (pack.turnPresets !== undefined && !isTurnPresetCatalog(pack.turnPresets)) {
    // 旧版以预设家族为适配器名，没有独立的脚本。仅兼容包的解锁与其他分节，
    // 原卡入口仍通过严格校验，不能用普通 ST 适配器静默执行未知预设。
    if (validCatalog(pack.turnPresets, true))
      notes.push({
        level: 'warning',
        code: 'legacy-turn-presets',
        text: '原卡预设需要新版内容包，其他内容仍可使用',
      });
    else
      notes.push(makeError('bad-turn-presets-section', '原卡预设目录、默认项或 ST 条目顺序无效'));
  }

  // beautifierRules 分节形状
  if (pack.beautifierRules !== undefined) {
    notes.push(...validateBeautifierRulesSection(pack.beautifierRules));
  }

  // 数组型分节的统一形状校验
  const arraySectionNames = ['mapMarkers', 'locations', 'characters'] as const;
  for (const name of arraySectionNames) {
    const v = pack[name];
    if (v !== undefined && !Array.isArray(v)) {
      notes.push(makeError(`bad-${name}-section`, `${name} 分节必须是数组`));
    }
  }

  // remoteAssets 分节形状（第 14 面）
  if (pack.remoteAssets !== undefined) {
    notes.push(...validateRemoteAssetsSection(pack.remoteAssets));
  }

  if (
    (pack.novelBackgrounds !== undefined || pack.novelBackgroundFormat !== undefined) &&
    !isNovelBackgroundSection(pack.novelBackgrounds, pack.novelBackgroundFormat)
  )
    notes.push(
      makeError('bad-novel-backgrounds-section', '视觉小说背景目录、图片索引或内嵌 WebP 无效'),
    );

  // 对象型分节的统一形状校验
  const objectSectionNames = [
    'catalog',
    'bloodlines',
    'namePools',
    'branding',
    'imageDialects',
    // 地图包（第 8 面）：裸数组/裸串在这里就被拒，`coerceMapPack` 那条「整份认不出 → 空包」
    // 的兜底因此只服务运行时，不给装包路径当遮羞布（口径同 imageDialects）
    'mapPack',
    // 随机事件（第 13 面）：同上一条的口径 —— `coerceRandomEventPack` 那句「整份认不出 →
    // 空包」是**运行时**的兜底，不该顺带把「装了一个裸数组当事件包」也悄悄接下来
    'randomEvents',
  ] as const;
  for (const name of objectSectionNames) {
    const v = pack[name];
    if (v !== undefined && !isPlainObject(v)) {
      notes.push(makeError(`bad-${name}-section`, `${name} 分节必须是 JSON 对象`));
    }
  }

  notes.push(...validateNsfwMarkupInPack(pack));
  return notes;
}

/**
 * 露骨内容标记校验（`<nsfw>` / `<sfw>`，设计 2026-11-20）。只出 warning 不拦装包：
 * 内容仓构建时已经按 error 拦过一次；运行期过滤器对写坏的标记本就 fail-closed。
 * 扫描范围 = 会进提示词或界面的文本分节里的全部字符串。
 */
function validateNsfwMarkupInPack(pack: Record<string, unknown>): PackValidationNote[] {
  const notes: PackValidationNote[] = [];
  const walk = (value: unknown, path: string, depth: number) => {
    if (depth > 12 || notes.length >= 50) return;
    if (typeof value === 'string') {
      for (const issue of lintNsfwMarkup(value))
        if (issue.level === 'error')
          notes.push({
            level: 'warning',
            code: 'bad-nsfw-markup',
            text: `${path} @${issue.offset}：${issue.message}（关闭露骨内容时按 fail-closed 处理）`,
          });
      return;
    }
    if (Array.isArray(value)) value.forEach((v, i) => walk(v, `${path}[${i}]`, depth + 1));
    else if (isPlainObject(value)) {
      if ('nsfw' in value && value.nsfw !== undefined && typeof value.nsfw !== 'boolean')
        notes.push({ level: 'warning', code: 'bad-nsfw-flag', text: `${path}.nsfw 必须是布尔值` });
      for (const [k, v] of Object.entries(value)) walk(v, `${path}.${k}`, depth + 1);
    }
  };
  for (const name of ['worldBooks', 'presets', 'agentDefaults', 'characters'] as const)
    walk(pack[name], name, 0);
  return notes;
}

/**
 * `__ENGINE_VERSION__` 版本门（D40）。**T13 起已通电**。
 *
 * `__ENGINE_VERSION__` 由 `vite.config.ts` 与 `vitest.config.ts` 的 `define` 注入
 * （值 = `package.json` 的 `version`），所以生产构建与测试里它都有值，`'too-new'`
 * 是真的会拒绝安装的。
 *
 * 🔴 `'skipped'` **仍然保留且仍然可达**：裸 `tsc`、`node dist/`、或任何不经打包器的
 * 宿主里它都不存在。那种环境下「因为读不到自己的版本号所以拒绝一切声明了版本要求的包」
 * 是最糟的一种保守——引擎自己没能力回答这个问题，不该由用户来承担答案。
 *
 * semver 比对用朴素的三段数值比较（pack 的 minEngineVersion 约定为 `MAJOR.MINOR.PATCH`）；
 * 解析失败 → 视为「pack 声明了无法解析的版本要求」，记 `'too-new'`（保守拒绝）。
 *
 * @param packMin pack 声明的最低引擎版本（semver 串）；undefined = pack 没声明，放行
 */
export function checkEngineVersion(packMin: string | undefined): EngineVersionGate {
  // pack 未声明 minEngineVersion → 无版本要求，直接放行（不需要引擎版本）
  if (packMin === undefined) {
    return { packMin: undefined, engineVersion: readEngineVersion(), result: 'ok' };
  }
  // 读不到自己的版本号（未经打包的宿主）→ 跳过版本门，不阻止安装
  const engineVersion = readEngineVersion();
  if (engineVersion === undefined) {
    return { packMin, engineVersion: undefined, result: 'skipped' };
  }
  if (semverGte(engineVersion, packMin)) {
    return { packMin, engineVersion, result: 'ok' };
  }
  return { packMin, engineVersion, result: 'too-new' };
}

/**
 * 读 `__ENGINE_VERSION__`；读不到返回 undefined。
 *
 * 🔴 **必须读裸标识符**。`define` 是编译期的**标识符**文本替换：写成
 * `(globalThis as {…}).__ENGINE_VERSION__` 这种成员访问，esbuild 一个字都不会动，
 * 于是注入了也永远读到 `undefined` —— 版本门看着接好了，实际恒 `'skipped'`，
 * 而且没有任何东西会报错。T13 通电前这里就是那个写法。
 *
 * `globalThis` 那一支保留为**覆写**通道：测试要模拟「引擎版本是 0.9.0」时改它，
 * 不必去重新编译一个 define。覆写优先，两者都没有才是 undefined。
 */
function readEngineVersion(): string | undefined {
  const scope = globalThis as { __ENGINE_VERSION__?: unknown };
  const override = scope.__ENGINE_VERSION__;
  if (typeof override === 'string') return override;
  return typeof __ENGINE_VERSION__ === 'string' ? __ENGINE_VERSION__ : undefined;
}

/**
 * 朴素 semver 三段比对: `current >= required` ?
 *
 * 只认 `MAJOR.MINOR.PATCH`（可选 `-prerelease`，prerelease 让版本**更小**）。
 * 解析失败 → `false`（保守拒绝：声明的版本要求看不懂，不让装）。
 *
 * 不引 `semver` 包: 引擎层零新增依赖是本波的口径，且本比对只用于版本门一处。
 */
export function semverGte(current: string, required: string): boolean {
  const c = parseSemver(current);
  const r = parseSemver(required);
  if (!c || !r) return false;
  // 主.次.修 数值比较
  if (c.major !== r.major) return c.major > r.major;
  if (c.minor !== r.minor) return c.minor > r.minor;
  if (c.patch !== r.patch) return c.patch > r.patch;
  // 三段相等时：无 prerelease 的版本 ≥ 带 prerelease 的版本
  // （1.0.0 ≥ 1.0.0-beta，但 1.0.0-beta 不 ≥ 1.0.0）
  if (c.prerelease === undefined && r.prerelease === undefined) return true;
  if (c.prerelease === undefined) return true; // 正式版 ≥ 任何 prerelease
  if (r.prerelease === undefined) return false; // prerelease 不 ≥ 正式版
  return c.prerelease >= r.prerelease; // 同版本 prerelease 字符串比较
}

/** 解析 semver 串；解析失败返回 undefined */
function parseSemver(
  v: string,
): { major: number; minor: number; patch: number; prerelease: string | undefined } | undefined {
  const m = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/.exec(v.trim());
  if (!m) return undefined;
  const major = Number(m[1]);
  const minor = Number(m[2]);
  const patch = Number(m[3]);
  if (!Number.isFinite(major) || !Number.isFinite(minor) || !Number.isFinite(patch))
    return undefined;
  return { major, minor, patch, prerelease: m[4] };
}

/**
 * 校验 worldBooks 分节（§4 / D8）。
 *
 * 🔴 **拒 `creative_workshop` 分区的书**: 工坊分区是信任边界，pack 染指它等于
 * 把未经审查的社区内容伪装成官方内容混进信任域（§0.3 / D8）。
 */
function validateWorldBooksSection(section: unknown): PackValidationNote[] {
  const notes: PackValidationNote[] = [];
  if (!Array.isArray(section)) {
    notes.push(makeError('bad-worldbooks-section', 'worldBooks 分节必须是数组'));
    return notes;
  }
  const uids = new Set<string>();
  for (let i = 0; i < section.length; i++) {
    const book = section[i];
    if (!isPlainObject(book)) {
      notes.push(makeError('bad-worldbook-row', `worldBooks[${i}] 必须是 JSON 对象`));
      continue;
    }
    if (typeof book.id !== 'string' || book.id.length === 0) {
      notes.push(makeError('bad-worldbook-row', `worldBooks[${i}] 缺少非空 id`));
    }
    if (typeof book.name !== 'string' || book.name.length === 0) {
      notes.push(makeError('bad-worldbook-row', `worldBooks[${i}] 缺少非空 name`));
    }
    if (book.partition === CREATIVE_WORKSHOP_PARTITION) {
      notes.push(
        makeError(
          'workshop-partition-rejected',
          `worldBooks[${i}]（id=${String(book.id)}）声明了 creative_workshop 分区，pack 不允许染指工坊信任域（D8）`,
        ),
      );
    }
    // 条目结构：必须是数组，每条要有 uid/name/content
    if (!Array.isArray(book.entries)) {
      notes.push(
        makeError(
          'bad-worldbook-row',
          `worldBooks[${i}]（id=${String(book.id)}）的 entries 必须是数组`,
        ),
      );
    } else {
      for (let j = 0; j < book.entries.length; j++) {
        const e = book.entries[j];
        if (
          !isPlainObject(e) ||
          !isWorldBookUid(e.uid) ||
          uidPartition(e.uid) !== book.partition ||
          typeof e.name !== 'string'
        ) {
          notes.push(
            makeError(
              'bad-worldbook-entry',
              `worldBooks[${i}].entries[${j}] 必须含匹配分区的命名空间 uid 与 name(string)`,
            ),
          );
        }
        if (isPlainObject(e) && isWorldBookUid(e.uid)) {
          if (uids.has(e.uid))
            notes.push(makeError('bad-worldbook-entry', `重复世界书 UID：${e.uid}`));
          uids.add(e.uid);
          if (
            isPlainObject(e.extra) &&
            isPlainObject(e.extra.lore) &&
            Object.prototype.hasOwnProperty.call(e.extra.lore, 'key')
          )
            notes.push(
              makeError('bad-worldbook-entry', `${e.uid}: extra.lore.key 已移除，请直接使用 uid`),
            );
        }
      }
    }
    // 占位命名空间仅供内置演示书；真实包使用它时给出警告。
    if (Array.isArray(book.entries)) {
      for (const e of book.entries) {
        if (isPlainObject(e) && typeof e.uid === 'string' && e.uid.startsWith('placeholder:')) {
          notes.push({
            level: 'warning',
            code: 'placeholder-uid-range',
            text: `worldBooks[${i}]（id=${String(book.id)}）含占位 UID=${e.uid}，真实包通常不应使用 placeholder: 命名空间`,
          });
          break; // 每本书最多记一条
        }
      }
    }
  }
  return notes;
}

/** 校验 agentDefaults 分节形状 */
function validateAgentDefaultsSection(section: unknown): PackValidationNote[] {
  const notes: PackValidationNote[] = [];
  if (!isPlainObject(section)) {
    notes.push(makeError('bad-agent-defaults-section', 'agentDefaults 分节必须是 JSON 对象'));
    return notes;
  }
  if (typeof (section as { version?: unknown }).version !== 'number') {
    notes.push(makeError('bad-agent-defaults-section', 'agentDefaults.version 必须是数值'));
  }
  const agents = (section as { agents?: unknown }).agents;
  if (!isPlainObject(agents)) {
    notes.push(makeError('bad-agent-defaults-section', 'agentDefaults.agents 必须是 JSON 对象'));
  }
  return notes;
}

/**
 * 校验 remoteAssets 分节形状（远程素材 v1 / 第 14 面）。
 *
 * 🔴 **只有「整节不是数组」是 error**（那是作者搞错了分节形状，整节没法用）；
 * 逐行的问题一律记 `warning`。理由是这一节的运行时消费方
 * （`normalizePackRemoteAssets`）本来就是**逐行跳过**的容错解析器 —— 为一行写坏的
 * URL 就阻止整个内容包安装，代价与收益完全不成比例。但也不能一声不吭：静默少几张
 * 立绘正是那种「没报错所以没人查」的症状，所以点名说出是第几行、缺什么。
 */
function validateRemoteAssetsSection(section: unknown): PackValidationNote[] {
  const notes: PackValidationNote[] = [];
  if (!Array.isArray(section)) {
    notes.push(makeError('bad-remote-assets-section', 'remoteAssets 分节必须是数组'));
    return notes;
  }
  for (let i = 0; i < section.length; i++) {
    const row: unknown = section[i];
    if (!isPlainObject(row)) {
      notes.push({
        level: 'warning',
        code: 'bad-remote-asset-row',
        text: `remoteAssets[${i}] 不是 JSON 对象，安装时会被跳过`,
      });
      continue;
    }
    if (typeof row.name !== 'string' || row.name.length === 0) {
      notes.push({
        level: 'warning',
        code: 'bad-remote-asset-row',
        text: `remoteAssets[${i}] 缺少非空 name，安装时会被跳过`,
      });
    }
    if (typeof row.url !== 'string' || row.url.length === 0) {
      notes.push({
        level: 'warning',
        code: 'bad-remote-asset-row',
        text: `remoteAssets[${i}]（name=${String(row.name)}）缺少非空 url，安装时会被跳过`,
      });
    }
  }
  return notes;
}

/** 校验 beautifierRules 分节形状 */
function validateBeautifierRulesSection(section: unknown): PackValidationNote[] {
  const notes: PackValidationNote[] = [];
  if (!isPlainObject(section)) {
    notes.push(makeError('bad-beautifier-section', 'beautifierRules 分节必须是 JSON 对象'));
    return notes;
  }
  if (typeof (section as { version?: unknown }).version !== 'number') {
    notes.push(makeError('bad-beautifier-section', 'beautifierRules.version 必须是数值'));
  }
  if (!Array.isArray((section as { rules?: unknown }).rules)) {
    notes.push(makeError('bad-beautifier-section', 'beautifierRules.rules 必须是数组'));
  } else {
    for (const rule of section.rules as unknown[]) {
      if (!isPlainObject(rule) || !isPlainObject(rule.autoEnable)) continue;
      const uids = rule.autoEnable.worldBookEntryUids;
      if (uids !== undefined && (!Array.isArray(uids) || !uids.every(isWorldBookUid)))
        notes.push(
          makeError(
            'bad-beautifier-section',
            `美化规则 ${String(rule.id)} 的 worldBookEntryUids 必须是命名空间 UID 数组`,
          ),
        );
    }
  }
  return notes;
}

// ═══════════════════════════════════════════════════════════
// 分节解析（D20 三态语义）
// ═══════════════════════════════════════════════════════════

/**
 * 解析一个分节，返回 pack payload 优先于占位的最终值（D20，纯函数）。
 *
 * 🔴 **三态语义**（§4）:
 * - pack 分节 `undefined`（absent）= 本包对该域无话可说 → 用 `placeholder`（占位）
 * - pack 分节 `[]`（空数组）= 刻意清空 → 返回 `[]`（**不**回落占位）
 * - pack 分节 `rows`（非空数组/对象）= 替换 → 返回 pack payload
 *
 * 本函数**不 fetch 任何东西**：`packSection` 与 `placeholderSection` 都由调用方传入
 * （planner 是纯函数，基线/占位来源由调用方作参数传入，D19/D20 裁定）。
 *
 * @param packSection pack 里该分节的值（可能 undefined）
 * @param placeholderSection 内置占位内容里该分节的值（可能 undefined）
 * @returns 该分节的最终值（可能 undefined = 两边都没声明）
 */
export function resolveSection<T>(
  packSection: T | undefined,
  placeholderSection: T | undefined,
): T | undefined {
  if (packSection !== undefined) return packSection;
  return placeholderSection;
}

// ═══════════════════════════════════════════════════════════
// planner 入口（D19 / D20）—— 实现住在 content-pack-plan.ts
// ═══════════════════════════════════════════════════════════

/**
 * 产出一个内容包的安装计划（§5.1 / D19 / D20 / D43）。
 *
 * 🔴 **实现住在 `content-pack-plan.ts`**（四态判定 + 存档 uid 迁移 + 卸载 + diff 都在那）。
 * 本文件只做**委托转发**——保持 content-source.ts 作为「内容包纯函数层」的对外入口
 * （校验 + hash + planner 同一处暴露），调用方无需感知 planner 拆成了独立模块。
 *
 * 🔴 这条转发让两个模块**互相 import**（planner 反过来取本文件的 hash / 校验工具），
 * 是一条真实的运行时环。无害只因两侧使用点都在函数体内：**不许在本模块顶层使用
 * `planPackInstallImpl`**（ESM 环下模块初始化期取到 undefined，且静默）。详见
 * `content-pack-plan.ts` 的文件头。
 *
 * 详细的四态规则、双基线 hash、按名配对迁移语义见 `content-pack-plan.ts` 的 JSDoc。
 *
 * @param pack 待安装的内容包
 * @param current 当前库里各分节的状态 + 存档级 uid 允许清单（D43）
 * @param packBaseline 上次装包的逐项基线 hash（D20 四态规则操作数之一）
 * @param placeholderBaseline 占位内容的逐项基线 hash（D20 四态规则操作数之二）
 */
export function planPackInstall(
  pack: ContentPack,
  current: CurrentLibrary = {},
  packBaseline: PackBaseline = {},
  placeholderBaseline: PackBaseline = {},
): PackInstallPlan {
  return planPackInstallImpl(pack, current, packBaseline, placeholderBaseline);
}

// ═══════════════════════════════════════════════════════════
// 小工具
// ═══════════════════════════════════════════════════════════

/** ST 原始扩展保留未知字段。只校验选取和排序所依赖的结构，禁止缺失或歧义引用。 */
export function isTurnPresetCatalog(value: unknown): value is TurnPresetCatalog {
  return validCatalog(value, false);
}
function validCatalog(value: unknown, legacy: boolean) {
  if (!isPlainObject(value) || !Array.isArray(value.items) || !value.items.length) return false;
  const runtime = value.runtime;
  if (
    runtime !== undefined &&
    (!isPlainObject(runtime) ||
      runtime.apiVersion !== 1 ||
      typeof runtime.sample !== 'string' ||
      !runtime.sample ||
      runtime.sample.length > 4194304 ||
      typeof runtime.module !== 'string' ||
      !runtime.module ||
      runtime.module.length > 2097152)
  )
    return false;
  const ids = new Set<string>();
  for (const item of value.items) {
    if (
      !isPlainObject(item) ||
      typeof item.id !== 'string' ||
      !/^[a-z0-9][a-z0-9_.-]*$/.test(item.id) ||
      ids.has(item.id) ||
      typeof item.name !== 'string' ||
      !item.name.trim() ||
      (item.adapter !== 'plugin' &&
        item.adapter !== 'st' &&
        !(
          legacy &&
          !runtime &&
          typeof item.adapter === 'string' &&
          /^[a-z0-9][a-z0-9_.-]*$/.test(item.adapter) &&
          item.id.startsWith(item.adapter + '-') &&
          /^\d+\.\d+\.\d+$/.test(item.id.slice(item.adapter.length + 1))
        ))
    )
      return false;
    if (item.adapter === 'plugin' ? !isPresetPlugin(item.plugin) : item.plugin !== undefined)
      return false;
    ids.add(item.id);
    const p = item.preset;
    if (
      !isPlainObject(p) ||
      !Array.isArray(p.prompts) ||
      !p.prompts.length ||
      !Array.isArray(p.prompt_order) ||
      !p.prompt_order.length
    )
      return false;
    const prompts = new Set<string>();
    for (const row of p.prompts) {
      if (
        !isPlainObject(row) ||
        typeof row.identifier !== 'string' ||
        !row.identifier.trim() ||
        prompts.has(row.identifier) ||
        (row.role !== 'system' && row.role !== 'user' && row.role !== 'assistant') ||
        (row.marker !== true && typeof row.content !== 'string')
      )
        return false;
      prompts.add(row.identifier);
    }
    for (const group of p.prompt_order) {
      if (!isPlainObject(group) || !Array.isArray(group.order)) return false;
      const seen = new Set<string>();
      for (const row of group.order) {
        if (
          !isPlainObject(row) ||
          typeof row.identifier !== 'string' ||
          !prompts.has(row.identifier) ||
          seen.has(row.identifier) ||
          typeof row.enabled !== 'boolean'
        )
          return false;
        seen.add(row.identifier);
      }
    }
  }
  return typeof value.defaultId === 'string' && ids.has(value.defaultId);
}

/** 造一条 error 级校验 note */
function makeError(code: string, text: string): PackValidationNote {
  return { level: 'error', code, text };
}

/** 窄化: 值是不是普通对象（非 null / 非数组） */
function isPlainObject(v: unknown): v is Record<string, unknown> {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
}
