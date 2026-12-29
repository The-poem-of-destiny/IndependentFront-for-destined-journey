import { installDirectCacheStore } from '@engine/prompts/direct-context-session';
import { createDirectCacheStore } from '@engine/prompts/direct-context-store';
import { createApp, watch } from 'vue';
import { createPinia } from 'pinia';
import App from './App.vue';
import { useThemeStore } from './stores/theme-store';
import { useUIStore } from './stores/ui-store';
import { installUnlockListener } from './lib/audio-singleton';
import { installProductionEjsBackend } from '@engine/ejs/ejs-backend';
import { setEngineSettingsProvider } from '@engine/runtime/engine-settings';
import { installPromptSessionStore } from '@engine/prompts/prompt-session-assembler';
import { createDexiePromptSessionStore } from '@engine/prompts/prompt-session-store';
import {
  configureEngineLogger,
  flushEngineLog,
  installEngineLogSink,
  onEngineLogStorageFull,
} from '@engine/runtime/engine-logger';
import { createDexieEngineLogSink } from '@engine/persistence/engine-log-store';
import { useSettingsStore } from './stores/settings-store';
import { useContentStore } from './stores/content-store';
import { useApiSourceStore } from './stores/api-source-store';
import { handleEngineLogStorageFull } from './lib/engine-log-storage-full';
import { snapshotRetentionLimit } from './lib/memory-limits';
import { installDiagHooks } from './lib/diag-log';
import { installPlaytestContext, recordPlaytestError } from './lib/playtest-client';
import { configureBffRuntime, setBffAuthHeaderProvider } from '@engine/api/bff-base';
import { initPackPolicyFromEnv } from './lib/pack-policy';
import { discordSession } from './lib/discord-auth-client';
// 字体与图标 —— **自托管**，零外部请求（2026-08-05，替掉 index.html 里的两个 CDN）。
//
// 🔴 必须排在所有样式表**之前**：`@font-face` 得先登记，否则首屏那一瞬按兜底字体排版，
//    字体到位后再回流一次（CJK 字面宽度差很大，那一跳很显眼）。
//
// 用的是 **variable** 包（`@fontsource-variable/*`）而不是逐字重的静态包：
// 静态包 4 个字重 × 2 个中文族约 34MB，变量包一共 10.6MB 就覆盖 100–900 全区间。
// 两个包都保留了 Google 的 unicode-range 切片（每族 101 个子集），所以浏览器仍然
// 只下载正文真正用到的那几片，不是一次拉整族。
//
// 🔴 字体族名是 `'Noto Sans SC Variable'`（带 Variable 后缀），与静态包不同 ——
//    `themes/variables.css` 与 `stores/theme-store.ts` 的字体栈必须写这个名字，
//    写成 `'Noto Sans SC'` 不会报错，只会安静地退回系统字体。
import '@fontsource-variable/noto-sans-sc';
import '@fontsource-variable/noto-serif-sc';
import '@fontsource-variable/cinzel';
// Font Awesome 只引用到的两套：fa-solid（221 处）+ fa-regular（2 处）。
// **刻意不引 brands.css** —— 全仓零处使用，省掉 fa-brands-400.woff2。
import '@fortawesome/fontawesome-free/css/fontawesome.css';
import '@fortawesome/fontawesome-free/css/solid.css';
import '@fortawesome/fontawesome-free/css/regular.css';

import './styles/base.css';
import './styles/transitions.css';
import './styles/utilities.css';

// 主题系统
import './themes/variables.css';
import './themes/obsidian.css';
import './themes/crimson.css';
import './themes/indigo.css';
import './themes/bronze.css';
import './themes/sakura.css';
import './themes/misty-lilac.css';
import './themes/forest.css';
import './themes/ocean.css';
import './styles/integrated-game-surfaces.css';
// Atlas owns its printed surfaces after the shared integration baseline.
import './themes/parchment.css';
// 🔴 ivory 刻意排在 integrated-game-surfaces.css **之后**。
//    那份表的文件头写明「deliberately load after the individual theme sheets」，
//    它给 ivory 的是一整套材质：全屏丝绸底盘贴图 + 近乎透明的面板（烟罗叠雾）。
//    ivory 的织锦浮雕原型要求一块**不透明连续布面**，两者互斥且特异度相同 ——
//    只靠特异度赢要给每条规则加冗余选择器，所以改用顺序，与本仓既有约定一致。
//    本文件只含 `[data-theme='ivory']` 选择器、且 integrated 不重定义任何
//    `--theme-*`，因此这一行的位置对其他主题零影响。
import './themes/ivory.css';
import './themes/wanxiang.css';
// 界面特效底座：规则全部挂在 `:root[data-fx='on']` 下（闸门见 lib/fx-gate.ts），关着时零命中。
// 排在全部主题之后；覆盖主题的那几条另靠更高特异度取胜，不单靠顺序。
import './styles/fx-core.css';

const app = createApp(App);
// 诊断钩子：toast / 未捕获错误 / 未处理 rejection / Vue 组件错误记进环形缓冲，
// 事后用 `window.__podDiag.entries()` 读。必须在 app.use(pinia) 与挂载之前装上。
// 🔴 设了 errorHandler 后 Vue 不再自己打 console，由 reportDiag 打。
installDiagHooks(app);
const pinia = createPinia();

app.use(pinia);

// 前后端分离运行态配置：
// - 公网网页构建（VITE_WEB_DEPLOY=true 或配置了 VITE_BFF_BASE_URL / VITE_PACK_SERVER_URL）：
//   默认纯浏览器直连、不开启兜底转发且前端隐藏传输方式选项；仅当显式开启
//   VITE_ENABLE_PROXY_FALLBACK=true 时才启用自动回退转发与设置页控件。
// - 本地开发（npm run dev）与 Windows 便携版（127.0.0.1:15173）：
//   保持同源本地 BFF 行为，零回归。
const configuredBffBaseUrl = String(import.meta.env.VITE_BFF_BASE_URL ?? '').trim();
const configuredPackServerUrl = String(import.meta.env.VITE_PACK_SERVER_URL ?? '').trim();
const isWebDeploy =
  String(import.meta.env.VITE_WEB_DEPLOY ?? '').trim() === 'true' ||
  Boolean(configuredBffBaseUrl) ||
  Boolean(configuredPackServerUrl);
const enableProxyFallback =
  String(import.meta.env.VITE_ENABLE_PROXY_FALLBACK ?? '').trim() === 'true';

configureBffRuntime({
  baseUrl: configuredBffBaseUrl,
  isWebDeploy,
  defaultTransportMode: isWebDeploy ? (enableProxyFallback ? 'auto' : 'direct') : 'proxy',
  proxyFallbackEnabled: isWebDeploy ? enableProxyFallback : true,
  showTransportModeUi: enableProxyFallback,
});
initPackPolicyFromEnv();
setBffAuthHeaderProvider(() => discordSession.value?.token ?? null);

// 初始化主题（在 app 挂载前）
const themeStore = useThemeStore();
themeStore.init();
themeStore.initFontSize();
// 🔴 必须跟着 init() 一起跑：这两格是「设置严格压过主题」的执行点，少了它，
//    字体退回 [data-theme] 说了算，而设置页的下拉框仍显示用户选的值（design.md §7.4）
themeStore.initFonts();

// 引擎读设置的注入缝（Q-06）。
//
// 设置的真源是 settings-store（持久化到 localStorage，按 AGENTS.md 那里只存无密钥
// 元数据）。引擎侧 createSnapshot 此前读的是 Dexie `settings` 表 —— 一份靠
// game-pipeline 每轮抄两个字段维持的影子配置，桥断了用户完全无感。
//
// **必须在挂载前注册**：开场 Prompt 那一轮管线可能在挂载后立刻跑起来，
// 晚注册会让第一张快照按缺省上限裁剪。
setEngineSettingsProvider(() => {
  const s = useSettingsStore().settings;
  return {
    // 设置页上叫「快照上限」，字段名是历史遗留的 memorySnapshotLimit
    maxSnapshotsPerSave: snapshotRetentionLimit(s.memorySnapshotLimit),
    snapshotRetentionMode: s.snapshotRetentionMode,
    // 随机事件两项（随机事件系统 v1 / 裁定 §13-4）。
    // 🔴 必须**每次调用现读**（provider 是个函数，`s` 是 store 的响应式对象）——
    //    引擎在写库路径上同步调 getEngineSettings()，所以设置页拨一下开关下一回合即生效。
    //    把值提到 provider 外面存一份快照，等于把开关永久钉在启动那一刻。
    randomEventsEnabled: s.randomEventsEnabled,
    randomEventsFrequency: s.randomEventsFrequency,
    // 直出结构化战斗（全局，仅直出模式读；设置页暂锁定为关）
    directStructuredCombat: s.directStructuredCombat,
    // 露骨内容开关（同样每次现读，设置页拨动即时生效）
    nsfwContent: s.nsfwContent,
    // 实验性变量协议（开发者设置，仅直出读；引擎每轮只取一次）
    stateProtocol: s.stateProtocol,
  };
});

// Delta 会话持久化（问题 2，2026-09-26）。
//
// 装了它，页面**刷新后**下一轮就能续用上一轮实际发出的 wire transcript，省掉一次
// 冷基线（缓存未命中）；不装则退回纯内存、每次刷新冷建。会话表是 rebuildable 缓存，
// 不进 FullBackup / 单存档导出；回退/切档/删档由 `invalidatePromptSession` 与
// `deleteSaveSlot` 清理（引擎侧 `prompt-session-store.ts` / database v26）。
installPromptSessionStore(createDexiePromptSessionStore());
installDirectCacheStore(createDirectCacheStore());

// 实机测试数据收集（docs/planning/2026-11-11-playtest-feedback-design.md）。
//
// 采集模块刻意不碰 Pinia（game-store 在回合收尾处直接调它），它要的几样上下文从这里注入。
// 每次调用现读，与 setEngineSettingsProvider 同一条理由。
installPlaytestContext({
  packVersion: () => useContentStore().activePackVersion,
  theme: () => themeStore.current,
  protocolOf: (endpointId) =>
    useApiSourceStore().sources.find((source) => source.id === endpointId)?.protocol ?? 'unknown',
  view: () => useUIStore().currentView,
});
// 串联已有 Vue errorHandler（installDiagHooks 已接管 console 日志与诊断缓冲），不覆盖它。
const prevVueErrorHandler = app.config.errorHandler;
app.config.errorHandler = (error, instance, info) => {
  if (prevVueErrorHandler) prevVueErrorHandler(error, instance, info);
  else console.error(`[Vue] ${info}`, error);
  recordPlaytestError('vue', error);
};
window.addEventListener('error', (event) =>
  recordPlaytestError('window', event.error ?? event.message),
);
window.addEventListener('unhandledrejection', (event) =>
  recordPlaytestError('promise', event.reason),
);

// 完整运行日志（引擎日志器，2026-11-16）。
//
// 落盘 sink 只在这里装（引擎默认不装，单测保持纯内存）。开关与粒度住 settings-store，
// 由下面的 watch 推给日志器 —— 🔴 必须 `immediate`：设置从 localStorage 水合回来不触发
// 变更回调，少了它，开着开关的用户重启后日志器仍是关的。
// 装着受保护内容包时开关打开也照常落盘（设置页说明里写明了这一点）。
installEngineLogSink(createDexieEngineLogSink());
watch(
  () => {
    const s = useSettingsStore().settings;
    return [s.engineLogEnabled === true, s.engineLogLevel] as const;
  },
  ([enabled, level]) => {
    configureEngineLogger({ enabled, level: level ?? 'trace' });
  },
  { immediate: true },
);
// 页面隐藏 / 关闭前把缓冲交付掉（flushEngineLog 永不 reject）
window.addEventListener('pagehide', () => {
  void flushEngineLog();
});
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') void flushEngineLog();
});
// 配额耗尽：日志器已自行停写；这里把设置里的开关也关掉（上面的 watch 随即推
// configureEngineLogger({ enabled: false })），界面不再显示「开着却不记录」。
// 用户导出并清空后重新打开开关即恢复记录。
onEngineLogStorageFull(() => {
  handleEngineLogStorageFull({
    settings: useSettingsStore().settings,
    toast: (message, type, duration) => useUIStore().toast(message, type, duration),
  });
});

// 首次手势解锁监听 —— 必须在**应用启动时**就装，不能等到音频用起来才装。
//
// 浏览器要求 AudioContext 在用户手势的调用栈里 resume()。而"点某个按钮进游戏"
// 这一下手势发生在 GamePage 挂载之前：等挂载后才装监听，那一下就白白错过了，
// 进场配乐只能落进 pending 队列，得等用户**再随便点一下**才出声。
//
// 装监听本身不构造 AudioContext（getAudioManager() 只在手势回调里调），
// 所以从不碰音频的会话也不会平白多出一个 AudioContext。
installUnlockListener();

// 世界书 EJS 隔离后端（能力面 §0.1 / 切片 T8 / §11.2 ①）。
//
// **不 await**：wasm 装载有开销，挡在挂载前会白白拖慢启动；而世界书求值只发生在
// 提示装配期（第一次发消息时），那时早已装完。装载期间后端是 fail-closed，
// 不存在「还没装完先用 new Function 渲染一轮」的窗口。
//
// 🔴 返回值**必须接住**。之前这里写的是 `void installProductionEjsBackend();`，
// 而函数注释写着「调用方据返回值决定要不要提示用户」—— 没有调用方在看，
// 于是「隔离装载失败」变成一条没人读的 console.warn。装不上是安全相关的状态，
// 必须让用户看见，否则他会按「有隔离」来用（比如去开工坊）。
void installProductionEjsBackend().then((isolated) => {
  if (isolated) return;
  useUIStore().toast(
    'EJS 隔离环境未能装载，世界书动态内容已停用（条目按原文注入）。请刷新或更新浏览器。',
    'error',
    // 安全相关，不自动消失
    0,
  );
});

app.mount('#app');
