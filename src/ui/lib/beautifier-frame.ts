import { useBeautifierStore } from '../stores/beautifier-store';
import { getActivePinia } from 'pinia';
import { isProtectedContentInstalled } from '@engine/content/pack-runtime';
import { WORKSHOP_BOOK_ID_PREFIX, WORKSHOP_RULE_ID_PREFIX } from '@engine/workshop/workshop-types';
import { buildCageDocument, CAGE_MESSAGE_SOURCE } from './frame-cage';
import { workshopCardBridge, type WorkshopFramePolicy } from './workshop-card-bridge';
import { workshopResourceRuntime } from './workshop-resource-runtime';

export const BEAUTIFIER_FRAME_SANDBOX = 'allow-scripts';

export const BEAUTIFIER_FRAME_MESSAGE_SOURCE = 'fated-poem-beautifier';

export const BEAUTIFIER_STORAGE_QUOTA_BYTES = 5 * 1024 * 1024;
export const BEAUTIFIER_STORAGE_MAX_KEYS = 1024;
export const BEAUTIFIER_STORAGE_MAX_KEY_BYTES = 4096;

export type BeautifierStorageMutation =
  { kind: 'set'; key: string; value: string } | { kind: 'remove'; key: string } | { kind: 'clear' };

export type BeautifierStorageEntry = readonly [key: string, value: string];

/**
 * 帧内脚本策略 —— 按 markup 的**作者**分档，不是按内容长相。
 *
 * - `allow` —— 用户装过的规则（内置预设 / 自建 / 工坊）。保持工坊兼容：脚本、
 *   `eval`、内联事件、远程资源、网络 API 全开，边界是 opaque sandbox 本身。
 * - `block` —— 本轮**模型输出**合成的卡片（`<item_info>` / `<task_info>`）。世界书、
 *   角色卡与工坊文案都能牵着模型正文走，所以这一档不给脚本面：CSP 只放行带 nonce 的
 *   宿主引导脚本，卡片自带的 `<script>` / `onerror=` 一律被**浏览器**拦掉（不是正则
 *   消毒），`connect-src` 收成 `'none'`，共享正则存储也不注入。样式、图片、字体、
 *   媒体限本地。已启用的工坊作品可按全局授权另附固定脚本摘要，仍禁止动态代码和外部网络资源。
 */
export type BeautifierFrameScriptPolicy = 'allow' | 'block';

/**
 * 加固档（插件系统设计 §4.4、§11 前两档）：远程来源只留 `https:` / `wss:`，去掉明文
 * `http:` 与 `ws:` —— 本机与局域网服务几乎都是明文 HTTP，对内网地址发 HTTPS 也拿不出
 * 有效证书。不加固时逐字节保持原策略串。
 *
 * `blockRemote`：禁用全部远程协议来源（仅保留 `data: blob:`），防受保护内容包 / 工坊规则 /
 * `scripts: 'block'` 帧通过 `<img>` / CSS `url()` / `<link>` / `fetch` 静默外联外泄。
 */
export interface BeautifierFrameCspOptions {
  hardened?: boolean;
  blockRemote?: boolean;
  scriptHashes?: readonly string[];
  handlerHashes?: readonly string[];
}

function hasActiveWorkshopBeautifierRule(): boolean {
  try {
    const pinia = getActivePinia();
    if (!pinia) return false;
    const rules = useBeautifierStore(pinia).userRules;
    return rules.some(
      (rule) =>
        rule?.enabled !== false &&
        (rule?.id?.startsWith(WORKSHOP_RULE_ID_PREFIX) ||
          rule?.id?.startsWith(WORKSHOP_BOOK_ID_PREFIX) ||
          rule?.autoEnable?.worldBookIds?.some((id) => id.startsWith(WORKSHOP_BOOK_ID_PREFIX))),
    );
  } catch {
    // 规则不可读时采用受限策略。
    return true;
  }
}

export function buildBeautifierFrameCsp(
  scripts: BeautifierFrameScriptPolicy,
  scriptNonce: string,
  { hardened = false, blockRemote, scriptHashes, handlerHashes }: BeautifierFrameCspOptions = {},
): string {
  const denyRemote =
    scripts === 'block' ||
    (blockRemote ?? (isProtectedContentInstalled() || hasActiveWorkshopBeautifierRule()));
  const remote = denyRemote ? '' : hardened ? 'https:' : 'http: https:';
  const remoteSockets = denyRemote ? '' : hardened ? 'https: wss:' : 'http: https: ws: wss:';
  const list = (...parts: string[]) => parts.filter(Boolean).join(' ');
  const shared = [
    "base-uri 'none'",
    "object-src 'none'",
    "frame-src 'none'",
    "child-src 'none'",
    "form-action 'none'",
    "manifest-src 'none'",
    list('style-src', remote, 'data: blob:', "'unsafe-inline'"),
    list('img-src', remote, 'data: blob:'),
    list('font-src', remote, 'data: blob:'),
    list('media-src', remote, 'data: blob:'),
  ];

  if (scripts === 'block') {
    // 两层使用相同的固定脚本清单。不能从已拼入模型输出的 markup 推导此清单。
    const approved = hardened
      ? (scriptHashes ?? [])
          .filter((hash) => /^[A-Za-z0-9+/]{43}=$/.test(hash))
          .map((hash) => "'sha256-" + hash + "'")
      : [];
    const events = hardened
      ? (handlerHashes ?? [])
          .filter((hash) => /^[A-Za-z0-9+/]{43}=$/.test(hash))
          .map((hash) => "'sha256-" + hash + "'")
      : [];
    return [
      "default-src 'none'",
      ...shared,
      "connect-src 'none'",
      "worker-src 'none'",
      list("script-src 'nonce-" + scriptNonce + "'", ...approved),
      events.length ? list("script-src-attr 'unsafe-hashes'", ...events) : "script-src-attr 'none'",
    ].join('; ');
  }

  return [
    list('default-src', remote, 'data: blob:'),
    ...shared,
    list('connect-src', remoteSockets, 'data: blob:'),
    'worker-src blob:',
    list('script-src', remote, 'data: blob:', "'unsafe-inline' 'unsafe-eval'"),
    "script-src-attr 'unsafe-inline'",
  ].join('; ');
}

/** 规则帧（`scripts: 'allow'`）的策略串。模型帧按 nonce 逐帧生成，见 `buildBeautifierFrameCsp`。 */
export const BEAUTIFIER_FRAME_CSP = buildBeautifierFrameCsp('allow', '');

export interface BeautifierFrameDocumentOptions {
  markup: string;
  /** 仅楼层内已安装的工坊模板可获得，且必须走双层受限帧。 */
  workshop?: WorkshopFramePolicy;
  bridgeId: string;
  forwardContextMenu?: boolean;
  storageEntries?: readonly BeautifierStorageEntry[];
  /** 见 `BeautifierFrameScriptPolicy`。默认 `allow`（规则帧）。 */
  scripts?: BeautifierFrameScriptPolicy;
  /** 仅用于测试注入确定性 nonce；生产走 `createBeautifierBridgeId()`。 */
  scriptNonce?: string;
  /**
   * 加固档（见 `beautifier-hardening.ts`）：CSP 去掉 `http:` / `ws:`，并把整份文档
   * 套进 relay 牢笼帧（`frame-cage.ts`）。返回值是牢笼文档，美化文档作为它的内层帧。
   */
  hardened?: boolean;
  /** 显式覆盖是否禁用全部远程 URL 来源（默认在受保护内容包、工坊规则或 `scripts: 'block'` 下自动开启）。 */
  blockRemote?: boolean;
}

export interface BeautifierFrameMessage {
  source: typeof BEAUTIFIER_FRAME_MESSAGE_SOURCE;
  bridgeId: string;
  type:
    | 'ready'
    | 'height'
    | 'contextmenu'
    | 'storage-mutate'
    | 'configure'
    | 'draft'
    | 'dialog'
    | 'workshop-write'
    | 'workshop-decode'
    | 'write-denied'
    | 'workshop-prompt';
  key?: string;
  imageIndex?: number;
  depth?: number;
  before?: string;
  after?: string;
  reason?: 'permission' | 'invalid';
  text?: string;
  open?: boolean;
  height?: number;
  x?: number;
  y?: number;
  sequence?: number;
  mutations?: BeautifierStorageMutation[];
}

interface RichDocumentParts {
  head: string;
  body: string;
  htmlAttributes: string;
  bodyAttributes: string;
}

function inlineScriptLiteral(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

/**
 * Several installed rules wrap a complete HTML document in a Markdown fence.
 * A beautifier iframe already owns the document shell, so retain the supplied
 * head/body contents while removing only those transport wrappers.
 */
export function splitRichDocument(markup: string): RichDocumentParts {
  let source = markup.trim();
  const outerFence = source.match(/^```(?:html)?\s*([\s\S]*?)\s*```$/i);
  if (outerFence) source = outerFence[1].trim();
  else source = source.replace(/```(?:html)?\s*([\s\S]*?)\s*```/i, '$1');

  source = source.replace(/<!doctype[^>]*>/i, '');
  const htmlMatch = /<html(\s[^>]*)?>([\s\S]*?)<\/html\s*>/i.exec(source);
  const htmlAttributes = htmlMatch?.[1]?.trim() ?? '';
  const beforeHtml = htmlMatch ? source.slice(0, htmlMatch.index) : '';
  const afterHtml = htmlMatch ? source.slice(htmlMatch.index + htmlMatch[0].length) : '';
  const documentContent = htmlMatch?.[2] ?? source;
  const headMatch = /<head(?:\s[^>]*)?>([\s\S]*?)<\/head\s*>/i.exec(documentContent);
  const bodyMatch = /<body(\s[^>]*)?>([\s\S]*?)<\/body\s*>/i.exec(documentContent);
  const head = headMatch?.[1] ?? '';
  const bodyAttributes = bodyMatch?.[1]?.trim() ?? '';

  if (bodyMatch) {
    const beforeBody = documentContent.slice(0, bodyMatch.index).replace(headMatch?.[0] ?? '', '');
    const afterBody = documentContent.slice(bodyMatch.index + bodyMatch[0].length);
    return {
      head,
      body: `${beforeHtml}${beforeBody}${bodyMatch[2]}${afterBody}${afterHtml}`,
      htmlAttributes,
      bodyAttributes,
    };
  }

  if (htmlMatch) {
    return {
      head,
      body: `${beforeHtml}${documentContent.replace(headMatch?.[0] ?? '', '')}${afterHtml}`,
      htmlAttributes,
      bodyAttributes: '',
    };
  }

  return { head: '', body: source, htmlAttributes: '', bodyAttributes: '' };
}

export function recommendedFrameMinHeight(markup: string): number {
  return /<!doctype|<html[\s>]|<body[\s>]|position\s*:\s*fixed|<canvas[\s>]/i.test(markup)
    ? 240
    : 1;
}

/**
 * Build an opaque iframe document for one rich beautifier match.
 *
 * This is intentionally not an HTML sanitizer: the markup, styles, inline
 * handlers, and scripts are retained verbatim. The security boundary is the
 * opaque iframe sandbox plus CSP.
 *
 * With `scripts: 'allow'` (rule-authored markup) remote resources and network
 * APIs stay available for workshop compatibility. With `scripts: 'block'`
 * (model-authored cards) the embedded markup gets no script execution, no
 * network API, and no shared regex storage — enforced by CSP, not by filtering
 * the markup. Either way parent/storage access, nested frames, forms, popups,
 * downloads, external anchor navigation, and top-level navigation are blocked.
 */
export function buildBeautifierFrameDocument(options: BeautifierFrameDocumentOptions): string {
  if (options.workshop && (!options.hardened || options.scripts !== 'block')) {
    throw new Error('工坊交互需要受限的双层隔离框');
  }
  if (!options.hardened) return buildInnerFrameDocument(options, false);
  // 牢笼与内层共用同一份 CSP 与同一个 nonce：srcdoc 内层继承牢笼的策略，两份策略取交集，
  // 模型帧（nonce-only）的宿主引导脚本因此仍然放行。规则帧靠 'unsafe-inline'，nonce 无害。
  const scripts = options.scripts ?? 'allow';
  const nonce = options.scriptNonce ?? createBeautifierBridgeId();
  return buildCageDocument({
    csp: buildBeautifierFrameCsp(scripts, nonce, {
      hardened: true,
      blockRemote: options.blockRemote,
      scriptHashes: options.workshop?.hashes,
      handlerHashes: options.workshop?.handlers,
    }),
    inner: buildInnerFrameDocument({ ...options, scripts, scriptNonce: nonce }, true),
    innerMode: 'srcdoc',
    link: 'relay',
    channel: options.bridgeId,
    scriptNonce: nonce,
  });
}

function buildInnerFrameDocument(
  {
    markup,
    bridgeId,
    forwardContextMenu = false,
    storageEntries = [],
    scripts = 'allow',
    scriptNonce,
    blockRemote,
    workshop,
  }: BeautifierFrameDocumentOptions,
  hardened: boolean,
): string {
  const parts = splitRichDocument(markup);
  // 静态美化帧跟随正文宽度重排。根 scrollHeight 至少是当前视口高度，
  // 原样回写只增不减，嵌套帧缩放时甚至会逐帧长到上限。仅把真实溢出计入高度。
  const fitWidth =
    scripts === 'block' ? 'html { max-width: var(--theme-beautifier-inline-size, none); }\n' : '';
  const overflowHeight =
    scripts === 'block'
      ? 'root.scrollHeight > root.clientHeight + 1 ? root.scrollHeight : 0'
      : 'root.scrollHeight';
  const bridgeLiteral = JSON.stringify(bridgeId);
  const sourceLiteral = JSON.stringify(BEAUTIFIER_FRAME_MESSAGE_SOURCE);
  const contextMenuLiteral = forwardContextMenu ? 'true' : 'false';
  const mayUseFixedLayoutLiteral = /position\s*:\s*fixed/i.test(markup) ? 'true' : 'false';
  // 模型帧不注入共享正则命名空间：那份快照会整份内嵌进 srcdoc 源码里。
  const storageEntriesLiteral = inlineScriptLiteral(scripts === 'block' ? [] : storageEntries);
  const persistStorageLiteral = scripts === 'block' ? 'false' : 'true';
  const nonce = scriptNonce ?? createBeautifierBridgeId();
  const nonceAttribute = scripts === 'block' ? ` nonce="${nonce}"` : '';
  const interactive = !!(workshop?.hashes.length || workshop?.handlers?.length);
  const libraries = interactive
    ? (workshop?.libraries ?? [])
        .map(
          (code) =>
            '<script' +
            nonceAttribute +
            '>' +
            code.replace(/<\/script/gi, '<\\/script') +
            '\n</script>',
        )
        .join('\n')
    : '';
  const htmlAttributes = /(?:^|\s)lang\s*=/i.test(parts.htmlAttributes)
    ? parts.htmlAttributes
    : `lang="zh-CN" ${parts.htmlAttributes}`.trim();

  return `<!doctype html>
<html ${htmlAttributes}>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="${buildBeautifierFrameCsp(scripts, nonce, { hardened, blockRemote, scriptHashes: workshop?.hashes, handlerHashes: workshop?.handlers })}">
<style>
*, *::before, *::after { box-sizing: border-box; }
html, body { margin: 0; width: 100%; min-width: 0; background: transparent; }
${fitWidth}body {
  color: var(--theme-text-primary, inherit);
  font-family: var(--theme-font-title, "Noto Serif SC", serif);
  line-height: 1.8;
  overflow-wrap: anywhere;
}
img, svg, video, canvas { max-width: 100%; }
@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after {
    scroll-behavior: auto !important;
    animation-duration: 0.001ms !important;
    animation-iteration-count: 1 !important;
    transition-duration: 0.001ms !important;
  }
}
</style>
<script${nonceAttribute}>
// window.localStorage throws for an opaque origin before user code can fall
// back. A global lexical binding shadows that accessor for ordinary legacy
// references. Its data is a host-owned, regex-only namespace; no application
// storage object or namespace selector crosses the iframe seam.
const __beautifierUtf8Bytes = (value) => new TextEncoder().encode(String(value)).byteLength;
const __beautifierStorageBatchSize = ${BEAUTIFIER_STORAGE_MAX_KEYS};
const __beautifierMakeStorage = (initialEntries = [], onMutation = null) => {
  const values = new Map();
  for (const entry of initialEntries) {
    if (!Array.isArray(entry) || entry.length !== 2) continue;
    if (typeof entry[0] !== 'string' || typeof entry[1] !== 'string') continue;
    values.set(entry[0], entry[1]);
  }
  const quotaBytes = ${BEAUTIFIER_STORAGE_QUOTA_BYTES};
  const maxKeys = ${BEAUTIFIER_STORAGE_MAX_KEYS};
  const maxKeyBytes = ${BEAUTIFIER_STORAGE_MAX_KEY_BYTES};
  const byteSize = () => {
    let total = 0;
    for (const [key, value] of values) total += __beautifierUtf8Bytes(key) + __beautifierUtf8Bytes(value);
    return total;
  };
  const quotaError = () => new DOMException('Regex storage quota exceeded', 'QuotaExceededError');
  const assertSetAllowed = (key, value) => {
    if (__beautifierUtf8Bytes(key) > maxKeyBytes) throw quotaError();
    const isNew = !values.has(key);
    if (isNew && values.size >= maxKeys) throw quotaError();
    const previous = values.get(key);
    values.set(key, value);
    const overQuota = byteSize() > quotaBytes;
    if (previous === undefined) values.delete(key);
    else values.set(key, previous);
    if (overQuota) throw quotaError();
  };
  const apply = (mutation, emit = false) => {
    if (!mutation || typeof mutation !== 'object') return;
    if (mutation.kind === 'set' && typeof mutation.key === 'string' && typeof mutation.value === 'string') {
      assertSetAllowed(mutation.key, mutation.value);
      const previous = values.get(mutation.key) ?? null;
      if (previous === mutation.value) return;
      values.set(mutation.key, mutation.value);
      if (emit && onMutation) onMutation(mutation);
      return { key: mutation.key, oldValue: previous, newValue: mutation.value };
    }
    if (mutation.kind === 'remove' && typeof mutation.key === 'string') {
      const previous = values.get(mutation.key);
      if (previous === undefined) return;
      values.delete(mutation.key);
      if (emit && onMutation) onMutation(mutation);
      return { key: mutation.key, oldValue: previous, newValue: null };
    }
    if (mutation.kind === 'clear') {
      if (values.size === 0) return;
      values.clear();
      if (emit && onMutation) onMutation(mutation);
      return { key: null, oldValue: null, newValue: null };
    }
  };
  const storage = {
    get length() { return values.size; },
    clear() { apply({ kind: 'clear' }, true); },
    getItem(key) { key = String(key); return values.has(key) ? values.get(key) : null; },
    key(index) { return [...values.keys()][Number(index)] ?? null; },
    removeItem(key) { apply({ kind: 'remove', key: String(key) }, true); },
    setItem(key, value) { apply({ kind: 'set', key: String(key), value: String(value) }, true); },
  };
  const proxy = new Proxy(storage, {
    get(target, key, receiver) {
      if (typeof key !== 'string' || key in target) return Reflect.get(target, key, receiver);
      return target.getItem(key);
    },
    set(target, key, value, receiver) {
      if (typeof key !== 'string' || key in target) return Reflect.set(target, key, value, receiver);
      target.setItem(key, value);
      return true;
    },
  });
  return { storage: proxy, apply, entries: () => [...values.entries()] };
};
let __beautifierQueueStorageMutation = () => {};
const __beautifierSharedStorage = ${persistStorageLiteral};
const __beautifierPersistentStorage = __beautifierMakeStorage(
  ${storageEntriesLiteral},
  __beautifierSharedStorage ? (mutation) => __beautifierQueueStorageMutation(mutation) : null,
);
const localStorage = __beautifierPersistentStorage.storage;
const sessionStorage = __beautifierMakeStorage().storage;

(() => {
  'use strict';
  const bridgeId = ${bridgeLiteral};
  const source = ${sourceLiteral};
  const forwardContextMenu = ${contextMenuLiteral};
  const mayUseFixedLayout = ${mayUseFixedLayoutLiteral};
  let lastHeight = -1;
  let scheduled = false;
  let storageSequence = 0;
  let pendingStorageMutations = [];
  let storageFlushScheduled = false;

  // Opaque sandbox origins do not expose browser storage. localStorage is a
  // synchronous mirror of the dedicated persistent regex namespace;
  // sessionStorage remains private to this frame lifetime.
  for (const name of ['localStorage', 'sessionStorage']) {
    try { Object.defineProperty(window, name, { configurable: true, value: name === 'localStorage' ? localStorage : sessionStorage }); } catch (_) {}
  }
  // regexStorage 是「共享且持久」的承诺；模型帧那份只是本帧内存，别用同一个名字骗人。
  if (__beautifierSharedStorage) {
    try { Object.defineProperty(window, 'regexStorage', { configurable: true, value: localStorage }); } catch (_) {}
  }

  // Common SillyTavern globals are represented by local, empty compatibility
  // surfaces. They let visual rules initialize, but deliberately expose no save,
  // message, credential, parent-DOM, or model-generation capability.
  const variables = Object.create(null);
  const assignVariables = (value) => {
    if (value && typeof value === 'object') Object.assign(variables, value);
    return true;
  };
  const helper = window.TavernHelper || {
    getVariables: () => variables,
    replaceVariables: assignVariables,
    insertOrAssignVariables: assignVariables,
    getCurrentMessageId: () => -1,
    generateRaw: async () => '',
  };
  try { window.TavernHelper = helper; } catch (_) {}
  if (typeof window.getVariables !== 'function') window.getVariables = helper.getVariables;
  if (typeof window.setVariables !== 'function') window.setVariables = assignVariables;
  if (typeof window.replaceVariables !== 'function') window.replaceVariables = assignVariables;
  if (!window.SillyTavern) {
    window.SillyTavern = {
      getContext: () => ({
        chat: [],
        chatMetadata: { variables },
        saveMetadata() {},
        saveChat() {},
        executeSlashCommandsWithOptions: async () => ({ pipe: '' }),
      }),
    };
  }
  if (!window.Mvu) {
    window.Mvu = {
      getMvuData: () => null,
      replaceMvuData: async () => false,
    };
  }
  if (!window._) {
    window._ = {
      get(object, path, fallback) {
        const value = String(path).split('.').reduce((current, key) => current == null ? undefined : current[key], object);
        return value === undefined ? fallback : value;
      },
      set(object, path, value) {
        const keys = String(path).split('.');
        let current = object;
        while (keys.length > 1) {
          const key = keys.shift();
          if (!current[key] || typeof current[key] !== 'object') current[key] = {};
          current = current[key];
        }
        current[keys[0]] = value;
        return object;
      },
    };
  }

  // Navigation remains outside the compatibility surface. The sandbox omits
  // allow-popups/allow-forms/allow-downloads/top-navigation as the hard guard.
  try { window.open = () => null; } catch (_) {}

  const post = (type, detail = {}) => {
    parent.postMessage({ source, bridgeId, type, ...detail }, '*');
  };${workshop ? workshopCardBridge(workshop, inlineScriptLiteral) : ''}
  __beautifierQueueStorageMutation = (mutation) => {
    pendingStorageMutations.push(mutation);
    if (storageFlushScheduled) return;
    storageFlushScheduled = true;
    queueMicrotask(() => {
      storageFlushScheduled = false;
      const mutations = pendingStorageMutations;
      pendingStorageMutations = [];
      for (let offset = 0; offset < mutations.length; offset += __beautifierStorageBatchSize) {
        post('storage-mutate', {
          sequence: ++storageSequence,
          mutations: mutations.slice(offset, offset + __beautifierStorageBatchSize),
        });
      }
    });
  };
  const measure = () => {
    scheduled = false;
    const root = document.documentElement;
    const body = document.body;
    let fixedOverlayHeight = 0;
    if (mayUseFixedLayout && body) {
      // ⚠️ Q-27 已知开销：这里对整棵子树逐元素取计算样式（getComputedStyle 会强制
      // 样式重算），每次 ResizeObserver/MutationObserver 触发都跑一遍。
      // 收窄成 [style*=fixed], [class] 能把它降到 O(候选)，但会漏掉「靠标签选择器
      // 拿到 position:fixed」的元素 —— 那是只有真机才看得见的内容裁切。
      // （注：本段在 TS 模板字面量里，注释中不能出现反引号。）
      // 本文件是 SEC-01 隔离契约的执行体，按审查要求要配真机走查，故不盲改。
      for (const element of body.querySelectorAll('*')) {
        const style = getComputedStyle(element);
        if (style.position !== 'fixed' || style.display === 'none' || style.visibility === 'hidden') {
          continue;
        }
        const rect = element.getBoundingClientRect();
        if (rect.width >= root.clientWidth * 0.5 || rect.height >= 200) {
          fixedOverlayHeight = Math.min(900, Math.max(480, Math.floor((screen.availHeight || 720) * 0.75)));
          break;
        }
      }
    }
    const height = Math.ceil(Math.max(
      ${overflowHeight},
      root.offsetHeight,
      body ? body.scrollHeight : 0,
      body ? body.offsetHeight : 0,
      fixedOverlayHeight,
    ));
    if (height !== lastHeight) {
      lastHeight = height;
      post('height', { height });
    }
  };
  const scheduleMeasure = () => {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(measure);
  };

  addEventListener('message', (event) => {
    const data = event.data;
    if (event.source !== parent || !data || data.source !== source || data.bridgeId !== bridgeId) {
      return;
    }
    if (data.type === 'theme' && data.values && typeof data.values === 'object') {
      for (const [name, value] of Object.entries(data.values)) {
        if (name.startsWith('--theme-') && typeof value === 'string') {
          document.documentElement.style.setProperty(name, value);
        }
      }
      scheduleMeasure();
    }
    if (data.type === 'storage-sync' && Array.isArray(data.mutations)) {
      for (const mutation of data.mutations) {
        try {
          const detail = __beautifierPersistentStorage.apply(mutation, false);
          if (detail) dispatchEvent(new StorageEvent('storage', { ...detail, storageArea: null, url: location.href }));
        } catch (_) {}
      }
    }
    if (data.type === 'storage-reset' && Array.isArray(data.entries)) {
      try {
        __beautifierPersistentStorage.apply({ kind: 'clear' }, false);
        for (const entry of data.entries) {
          if (Array.isArray(entry) && entry.length === 2) {
            __beautifierPersistentStorage.apply({ kind: 'set', key: String(entry[0]), value: String(entry[1]) }, false);
          }
        }
      } catch (_) {}
    }
  });

  if (forwardContextMenu) {
    addEventListener('contextmenu', (event) => {
      event.preventDefault();
      post('contextmenu', { x: event.clientX, y: event.clientY });
    });
  }

  addEventListener('click', (event) => {
    const anchor = event.target instanceof Element ? event.target.closest('a[href]') : null;
    if (!anchor) return;
    const href = anchor.getAttribute('href') || '';
    if (href && !/^\\s*(?:#|data:|blob:|javascript:)/i.test(href)) event.preventDefault();
  }, true);
  addEventListener('submit', (event) => event.preventDefault(), true);

  addEventListener('load', scheduleMeasure);
  addEventListener('resize', scheduleMeasure);
  new ResizeObserver(scheduleMeasure).observe(document.documentElement);
  addEventListener('DOMContentLoaded', () => {
    if (!document.body) return;
    new MutationObserver(scheduleMeasure).observe(document.body, {
      attributes: true,
      childList: true,
      subtree: true,
    });
    scheduleMeasure();
  });
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(scheduleMeasure);
  post('ready');
  scheduleMeasure();
})();
</script>
${libraries}${interactive && workshop ? '<script' + nonceAttribute + '>' + workshopResourceRuntime(workshop, inlineScriptLiteral) + '</script>' : ''}${parts.head}
</head>
<body ${parts.bodyAttributes}>${interactive ? '<textarea id="send_textarea" hidden aria-hidden="true" tabindex="-1"></textarea>' : ''}${parts.body}</body>
</html>`;
}

export function isBeautifierFrameMessage(
  value: unknown,
  bridgeId: string,
): value is BeautifierFrameMessage {
  if (!value || typeof value !== 'object') return false;
  const data = value as Partial<BeautifierFrameMessage>;
  if (data.source !== BEAUTIFIER_FRAME_MESSAGE_SOURCE || data.bridgeId !== bridgeId) return false;
  if (data.type === 'ready' || data.type === 'height' || data.type === 'contextmenu') return true;
  if (data.type === 'configure') return true;
  if (data.type === 'workshop-decode')
    return (
      typeof data.imageIndex === 'number' &&
      Number.isSafeInteger(data.imageIndex) &&
      data.imageIndex >= 0
    );
  if (data.type === 'workshop-prompt')
    return (
      typeof data.key === 'string' &&
      !!data.key.trim() &&
      data.key.length <= 256 &&
      typeof data.text === 'string' &&
      data.text.length <= 8192 &&
      typeof data.depth === 'number' &&
      Number.isInteger(data.depth) &&
      data.depth >= 0 &&
      data.depth <= 1000
    );
  if (data.type === 'write-denied')
    return data.reason === 'permission' || data.reason === 'invalid';
  if (data.type === 'workshop-write')
    return (
      typeof data.before === 'string' &&
      !!data.before &&
      data.before.length <= 262144 &&
      typeof data.after === 'string' &&
      !!data.after &&
      data.after.length <= 262144 &&
      (data.text === undefined || (typeof data.text === 'string' && data.text.length <= 4096))
    );
  if (data.type === 'dialog') return typeof data.open === 'boolean';
  if (data.type === 'draft')
    return typeof data.text === 'string' && data.text.length <= 4096 && !!data.text.trim();
  // Q-27: 此前是 `data.sequence! < 1` —— 非空断言与上一行的 Number.isSafeInteger
  // 守卫语义重复，但编译器看不出关联。取到局部变量后收窄是真的收窄。
  const sequence = data.sequence;
  if (
    data.type !== 'storage-mutate' ||
    typeof sequence !== 'number' ||
    !Number.isSafeInteger(sequence) ||
    sequence < 1
  ) {
    return false;
  }
  if (
    !Array.isArray(data.mutations) ||
    data.mutations.length === 0 ||
    data.mutations.length > BEAUTIFIER_STORAGE_MAX_KEYS
  ) {
    return false;
  }
  return data.mutations.every((mutation) => {
    if (!mutation || typeof mutation !== 'object') return false;
    if (mutation.kind === 'clear') return true;
    if (mutation.kind === 'remove') return typeof mutation.key === 'string';
    return (
      mutation.kind === 'set' &&
      typeof mutation.key === 'string' &&
      typeof mutation.value === 'string'
    );
  });
}

/**
 * 加固档下牢笼帧报告「内层帧已加载」：relay 模式在内层加载前收到的宿主消息会丢，
 * 宿主把它与美化帧自己的 `ready` 一样当作可以开始发主题 / 存储消息的信号。
 */
export function isBeautifierCageInnerReady(value: unknown, bridgeId: string): boolean {
  if (!value || typeof value !== 'object') return false;
  const data = value as { source?: unknown; channel?: unknown; type?: unknown };
  return (
    data.source === CAGE_MESSAGE_SOURCE && data.channel === bridgeId && data.type === 'inner-ready'
  );
}

export function collectThemeValues(style: CSSStyleDeclaration): Record<string, string> {
  const values: Record<string, string> = {};
  for (let index = 0; index < style.length; index += 1) {
    const name = style.item(index);
    if (!name.startsWith('--theme-')) continue;
    const value = style.getPropertyValue(name).trim();
    if (value) values[name] = value;
  }
  return values;
}

export function createBeautifierBridgeId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `beautifier-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}
