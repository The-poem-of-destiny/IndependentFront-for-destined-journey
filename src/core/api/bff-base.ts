/**
 * bff-base.ts — 前后端分离的运行态基址与兜底转发门控注入缝（纯 TS，零 DOM / 零 Vite）。
 *
 * 管三件事：
 * 1. **BFF 基址**：`VITE_BFF_BASE_URL` 注入后把 `/api/...` 拼成跨子域绝对地址；留空时保持同源相对路径。
 * 2. **兜底转发门控**：区分「公网默认纯直连（转发关闭且前端不露出）」与「本地/便携版同源 BFF 或显式开启公网兜底」。
 *    引擎与单测默认维持既有同源 `'proxy'` 行为，避免破坏既有 340+ 套本地契约单测；
 *    `src/ui/main.ts` 在网页部署态通过 `configureBffRuntime()` 切换为默认纯直连。
 * 3. **代理鉴权注入缝**：开启公网兜底转发时附加独立会话头 `X-Poem-Auth: Bearer <dps1>`，
 *    不占用上游 LLM 的 `Authorization` 头，且不让引擎反向依赖前端 auth 模块。
 */
import type { ApiTransportMode } from '../types/types-api';

/** 公网兜底转发使用的独立会话鉴权头（避免与上游 OpenAI 兼容接口的 Authorization 冲突） */
export const POEM_AUTH_HEADER = 'X-Poem-Auth';

export interface BffRuntimeConfig {
  /** BFF 后端 origin（不带尾斜杠；空串 = 同源相对路径） */
  baseUrl: string;
  /** 是否运行在公网网页分离部署态 */
  isWebDeploy: boolean;
  /** 未显式指定 endpoint.transportMode 时的默认传输方式 */
  defaultTransportMode: ApiTransportMode;
  /** 底层是否允许使用 `/api/*` 转发通道；为 false 时强制纯直连、绝不请求代理端点 */
  proxyFallbackEnabled: boolean;
  /** 前端设置页是否显示传输方式切换控件（默认 false，仅显式开启转发开关时露出） */
  showTransportModeUi: boolean;
}

export type BffAuthHeaderProvider = () => string | null | undefined;

const DEFAULT_RUNTIME_CONFIG: Readonly<BffRuntimeConfig> = {
  baseUrl: '',
  isWebDeploy: false,
  defaultTransportMode: 'proxy',
  proxyFallbackEnabled: true,
  showTransportModeUi: false,
};

let runtimeConfig: BffRuntimeConfig = { ...DEFAULT_RUNTIME_CONFIG };
let authHeaderProvider: BffAuthHeaderProvider | null = null;

function normalizeBaseUrl(raw: string): string {
  return raw.trim().replace(/\/+$/u, '');
}

/** 更新运行态配置（`main.ts` 启动期与单测注入用）。 */
export function configureBffRuntime(patch: Partial<BffRuntimeConfig>): void {
  runtimeConfig = {
    ...runtimeConfig,
    ...patch,
    ...(patch.baseUrl !== undefined ? { baseUrl: normalizeBaseUrl(patch.baseUrl) } : {}),
  };
}

/** 读取当前运行态配置快照。 */
export function getBffRuntimeConfig(): Readonly<BffRuntimeConfig> {
  return runtimeConfig;
}

/** 恢复默认运行态（单测 afterEach 清理用）。 */
export function resetBffRuntimeConfig(): void {
  runtimeConfig = { ...DEFAULT_RUNTIME_CONFIG };
  authHeaderProvider = null;
}

/** 将 `/api/...` 路径解析为同源相对路径或配置好的跨子域完整 URL。 */
export function resolveBffUrl(path: string): string {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  return runtimeConfig.baseUrl ? `${runtimeConfig.baseUrl}${normalizedPath}` : normalizedPath;
}

/** 当前是否允许走服务端兜底转发。 */
export function isProxyFallbackEnabled(): boolean {
  return runtimeConfig.proxyFallbackEnabled;
}

/** 前端设置页是否展示传输方式/转发控件（默认 false，公网默认隐藏）。 */
export function isTransportModeUiVisible(): boolean {
  return runtimeConfig.showTransportModeUi && runtimeConfig.proxyFallbackEnabled;
}

/** 注册公网代理鉴权头提供器（返回裸 token 或 `Bearer <token>`）。 */
export function setBffAuthHeaderProvider(provider: BffAuthHeaderProvider | null): void {
  authHeaderProvider = provider;
}

/** 读取当前发往后端代理的 `X-Poem-Auth` 值（未登录或未配置时返回 undefined）。 */
export function getBffAuthHeader(): string | undefined {
  const raw = authHeaderProvider?.()?.trim();
  if (!raw) return undefined;
  return /^Bearer\s+/i.test(raw) ? raw : `Bearer ${raw}`;
}
