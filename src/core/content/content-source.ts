/**
 * ContentProvider 对外入口。管理内容上报与美化规则注入，提供分节解析和异步摘要。
 * 同步校验与安装计划独立于这里的运行时状态，可在不初始化 provider 的情况下调用。
 * 设计见 docs/planning/2026-08-05-content-engine-separation-design.md §5.1。
 */
import { isMediaHashAvailable, hashMediaBytes } from '../assets/media-hash';
import type { BeautifierRule } from '../types/types';

export {
  CURRENT_PACK_FORMAT_VERSION,
  checkEngineVersion,
  isTurnPresetCatalog,
  semverGte,
  validatePackOrThrow,
} from './content-pack-validation';
export { hashContentDeterministic, hashWorldBook, planPackInstall } from './content-pack-plan';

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
