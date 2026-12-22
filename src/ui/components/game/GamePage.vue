<script setup lang="ts">
import { computed, onMounted, onBeforeUnmount, proxyRefs, ref, watch } from 'vue';
import { useTurnControls } from '../../lib/use-turn-controls';
import { useNsfwText } from '../../composables/useNsfwText';
import { row } from '@engine/turn/actions/shared';
import TurnDialogs from './TurnDialogs.vue';
import TurnComposer from './TurnComposer.vue';
import TurnChoices from './TurnChoices.vue';
import {
  useGameStore,
  setRewriteLoadoutImpl,
  setRewriteProseImpl,
  setAutosaveImpl,
} from '../../stores/game-store';
import { useAutosave } from '../../composables/useAutosave';
import { useUIStore } from '../../stores/ui-store';
import { useSettingsStore } from '../../stores/settings-store';
import { useAudioStore } from '../../stores/audio-store';
import { useSceneImageStore } from '../../stores/scene-image-store';
import { useImagePresetStore } from '../../stores/image-preset-store';
import { useStateEditStore } from '../../stores/state-edit-store';
import {
  GamePipeline,
  waitForGameSaveIdle,
  type StreamingStoryStage,
} from '../../lib/game-pipeline';
import { buildSceneImageSeams, resolveSceneWeather } from '../../lib/scene-image-seams';
import { useApiSourceStore } from '../../stores/api-source-store';
import { getContentRegistry } from '../../stores/content-store';
import { useCharacterAppearanceStore } from '../../stores/character-appearance-store';
import {
  appearanceWriteTarget,
  buildEffectivePresets,
  needsBaselineReport,
} from '@engine/character/character-appearance-resolve';
import TopBar from './TopBar.vue';
import SideToolbar from './SideToolbar.vue';
import ChatFlow from './ChatFlow.vue';
import ScenePanel from './ScenePanel.vue';
import StatusHUD from './StatusHUD.vue';
import AppModal from '../shared/AppModal.vue';
import ItemsPanel from './ItemsPanel.vue';
import CharacterListPanel from './CharacterListPanel.vue';
import QuestsPanel from './QuestsPanel.vue';
import PlotPanel from './PlotPanel.vue';
import MemoryPanel from './MemoryPanel.vue';
import SnapshotPanel from './SnapshotPanel.vue';
import CgGalleryPanel from './CgGalleryPanel.vue';
import MapPanel from './MapPanel.vue';
import CalendarPanel from './CalendarPanel.vue';
import StateEditorPanel from './StateEditorPanel.vue';
import DebugPanel from './DebugPanel.vue';
import MiniPlayer from './MiniPlayer.vue';
import PresetDrawer from './PresetDrawer.vue';
import CombatPanel from './combat/CombatPanel.vue';
import GameMenu from './GameMenu.vue';
import FxGameLayer from '../fx/FxGameLayer.vue';
import { useFxEnabled } from '../../lib/fx-gate';
import PluginSurfaceLayer from './PluginSurfaceLayer.vue';
import { usePluginRuntimeStore } from '../../stores/plugin-runtime-store';
import { hasOpenDialog } from '../../lib/modal-focus';
import { getSave } from '@engine/persistence/database';
import { decideStoryContextAdmission } from '@engine/story/story-context-mode';
import { storyContextRejectionMessage } from '../../lib/story-context-admission';
import {
  acquireSaveTabLock,
  SAVE_TAB_LOCKED_MESSAGE,
  type SaveTabLockHandle,
} from '../../lib/save-tab-lock';

const game = useGameStore();
const ui = useUIStore();
const fxEnabled = useFxEnabled();
const settings = useSettingsStore();
const apiSources = useApiSourceStore();
const audio = useAudioStore();
const sceneImages = useSceneImageStore();
const imagePresets = useImagePresetStore();
const stateEdit = useStateEditStore();
/** 插件运行时（§5.5 / §5.7）：进出存档、插件界面、回填输入框都归它 */
const pluginRuntime = usePluginRuntimeStore();
/** 角色外貌的会话副本（D56）—— 基线在 imagePresets，这一份随存档走 */
const charAppearance = useCharacterAppearanceStore();
const s = settings.settings;
const filter = useNsfwText();
const chatFlowRef = ref<InstanceType<typeof ChatFlow> | null>(null);
const mobileTabs = [
  { id: 'chat', label: '故事', icon: 'fa-book-open' },
  { id: 'scene', label: '场景', icon: 'fa-compass' },
  { id: 'status', label: '状态', icon: 'fa-user' },
  { id: 'tools', label: '工具', icon: 'fa-toolbox' },
] as const;
const mobileTab = ref<(typeof mobileTabs)[number]['id']>('chat');
function showStory() {
  mobileTab.value = 'chat';
}

// 路由仅决定由谁读写存档。固定在本次挂载，避免离场过渡时改接另一条生成管线。
const session = ui.currentView === 'turn' ? useTurnControls(chatFlowRef, showStory) : undefined;
const turn = session && proxyRefs(session);
const turnTitle = computed(() => {
  if (!turn) return;
  const location = turn.ready ? row(turn.active?.data.stat.世界).地点 : undefined;
  return {
    title:
      typeof location === 'string' && location
        ? filter(location).split('-').pop() || '冒险之途'
        : '冒险之途',
    index: turn.ready && turn.view ? turn.view.history.length - 1 : 0,
  };
});

function editReply() {
  if (!turn?.active || turn.blocked) return;
  turn.clearError();
  turn.savedEdit = turn.active.data.raw;
}

// 🆕 自动存档（2026-10-05）：活表（消息/角色/档案/事件）一有改动，静默数秒后把当前状态
//    覆写进「本轮那张快照」—— 手动润色 / 重铸等不再因回档而丢。卸载即停定时器。
if (!turn) useAutosave();

let pipeline: GamePipeline | null = null;
let disposed = false;
/** 存档单标签页锁（2026-11-20）：进入存档时取得，卸载时释放；见 lib/save-tab-lock.ts */
let saveTabLock: SaveTabLockHandle | null = null;
const requestedSaveId = ui.activeSaveId;
const ownsPage = () =>
  !disposed && ui.currentView === 'game' && ui.activeSaveId === requestedSaveId;
const streamingText = ref('');
/**
 * 流式分节快照（交互式推进）：与 streamingText 同帧提交；只在直出模式有值，
 * 非直出与清预览时为 null（演出层据此退回整段预览）。
 */
const streamingStage = ref<StreamingStoryStage | null>(null);
const loadingSave = ref(true);
/** 二级菜单开合（顶栏统一入口按钮 / Esc 两处都能开）。 */
const menuOpen = ref(false);
let streamingFrame: number | null = null;
let pendingStreamingText = '';
let pendingStreamingStage: StreamingStoryStage | null = null;

function cancelStreamingPreview() {
  if (streamingFrame !== null) cancelAnimationFrame(streamingFrame);
  streamingFrame = null;
  pendingStreamingText = '';
  pendingStreamingStage = null;
  streamingText.value = '';
  streamingStage.value = null;
}

/** 网络 delta 可能远快于绘制；每帧只提交最新可见快照，避免整段正文重复重排。 */
function handleStoryChunk(chunk: string, isComplete: boolean, stage?: StreamingStoryStage) {
  if (isComplete) {
    // 重试前的 onChunk('', true) 也走这里：正文与分节快照一并清空
    cancelStreamingPreview();
    return;
  }
  pendingStreamingText = chunk;
  pendingStreamingStage = stage ?? null;
  if (streamingFrame !== null) return;
  streamingFrame = requestAnimationFrame(() => {
    streamingFrame = null;
    streamingText.value = pendingStreamingText;
    streamingStage.value = pendingStreamingStage;
  });
}

onMounted(async () => {
  window.addEventListener('keydown', onEscapeCapture, true);
  if (turn) return;
  window.addEventListener('keydown', onKeyDown);
  console.log('[GamePage] onMounted, activeSaveId:', ui.activeSaveId);
  if (requestedSaveId) {
    try {
      console.log('[GamePage] loading save...');
      // 跨标签页护栏：同一存档已在别的标签页打开时不进入（两边的写队列互不可见）。
      // 必须排在任何读写之前 —— loadSave 会做进度归一化写回。
      const lock = await acquireSaveTabLock(requestedSaveId);
      if (disposed) {
        lock?.release();
        return;
      }
      if (!lock) {
        if (ownsPage()) {
          ui.toast(SAVE_TAB_LOCKED_MESSAGE, 'warning', 8000);
          ui.navigate('home');
        }
        return;
      }
      saveTabLock = lock;
      if (!ownsPage()) return;
      await waitForGameSaveIdle(requestedSaveId);
      if (!ownsPage()) return;
      // Story 上下文模式准入（计划 §11.3）：先读存档行判定，再走 loadSave ——
      // loadSave 会做进度归一化写回，被拒的存档不该有任何一次写入。
      // 设置页关掉新模式后返回游戏页也会走到这里：测试档在此被退回首页。
      const admission = decideStoryContextAdmission(
        await getSave(requestedSaveId),
        s.storyContextV2Enabled === true,
      );
      if (!ownsPage()) return;
      if (!admission.ok) {
        ui.toast(storyContextRejectionMessage(admission.reason), 'warning', 6000);
        ui.navigate('home');
        return;
      }
      if (!(await game.loadSave(requestedSaveId)) || !ownsPage()) return;
      // 🧩 插件运行时进档（§5.5 `save.enter`）：活跃存档就绪后才进，锁 / 后台页面 / 提示词缓存
      //    都按这个存档建。失败只记日志 —— 插件起不来不该拦住游戏本身。
      enterPluginRuntime(requestedSaveId);
      // API endpoint construction is synchronous, so hydrate/migrate its secrets before creating it.
      await settings.initApiSecrets();
      if (!ownsPage()) return;
      console.log(
        '[GamePage] save loaded, hasOpeningPromptConsumed:',
        game.hasOpeningPromptConsumed,
        'openingPrompt exists:',
        !!game.openingPrompt,
      );
      // 创建 pipeline 实例
      pipeline = new GamePipeline({
        gameStore: game,
        settingsStore: settings,
        saveId: requestedSaveId,
      });
      // 🖼 情景插画：载入本存档的记录 + **挂上三条注入缝**。
      //
      // 🔴 缝不挂的话，每一次 generate() 都会以 prompt-agent 失败告终 —— 症状是
      //    「按了没反应、记录直接变红」，看起来像 store 坏了。装配逻辑全在
      //    `lib/scene-image-seams.ts`（不碰 Pinia，可单测），这里只负责接线。
      await sceneImages.load(requestedSaveId, ownsPage);
      if (!ownsPage()) return;
      await apiSources.initialize().catch(() => undefined);
      if (!ownsPage()) return;
      void imagePresets.init();
      // 🔴 会话外貌副本**必须按存档载入**（D56）：不载入就会拿上一个存档的外貌去出图，
      //    而同一个角色名在两周目里长得不一样是正常的 —— 那正是会话副本存在的理由。
      await charAppearance.load(requestedSaveId, ownsPage);
      if (!ownsPage()) return;
      sceneImages.setSeams(
        buildSceneImageSeams({
          settings: () => settings.settings,
          imageConnections: () => apiSources.imageConnections,
          // 🔴 交出去的是注册表那一面的**原始值**（图像 v2 / C4）：解析与用户覆盖的叠加
          //    留在 seams 里（纯函数、有测试）。这里现取现给 —— 内容包换了方言表之后
          //    不必重挂缝，与 `settings` 同一条纪律
          rawDialects: () => getContentRegistry().imageDialects,
          // 🔴 交出去的是**基线 + 本档覆盖**合并后的预设（D56）：装配层只认一份外貌，
          //    会话覆盖在这里就地叠好，`composePrompt` 不必知道有两份定义这回事。
          //
          // 🔴 合并归 `buildEffectivePresets`（纯函数、有测试），**不在这个 .vue 里手写** ——
          //    它还要负责 v1.3 那一半：**只有会话副本、没有预设行**的角色（AI 即兴出来的
          //    那些）也必须出现在结果里。漏掉他们，那份即兴外貌永远到不了提示词，表现是
          //    「AI 明明报了外貌，画出来还是每张一个样」。这类漏供值的缺陷 .vue 里的单组件
          //    测试证明不了（blurByDefault 当年就是这么死的），所以逻辑不留在这儿。
          presets: () => buildEffectivePresets(imagePresets.presets, charAppearance.rows),
          world: () => ({
            gameTime: game.saveProfile?.gameTime,
            weather: resolveSceneWeather(game.saveProfile),
            location: game.player?.location || undefined,
          }),
          // D57：引擎知道谁还没有任何可用外貌，直接告诉侧链 —— 模型看不到库，
          // 「第一次出场」这件事它自己永远判断不出来。
          // 🔴 判据含**会话副本**：报过一次之后就该收声，否则每张图都会让模型把九个槽
          //    重新即兴一遍，点名本身反而成了漂移的来源（见 needsBaselineReport）。
          charactersNeedingBaseline: (names) =>
            names.filter((n) =>
              needsBaselineReport(imagePresets.find('character', n), charAppearance.patchOf(n)),
            ),
          /**
           * AI 报了外貌变化（D56/D57，v1.3 修订）。
           *
           * 🔴 **一律写会话副本，AI 永远碰不到基线**。差量基准由 `appearanceWriteTarget`
           *    给：有基线就是基线，没有就是全空（那份即兴外貌）。此前这里的分支会为
           *    「没有基线」的角色调 `imagePresets.upsert` **建一份全局基线** —— 而全局
           *    意味着 A 周目的即兴成了 B 周目的定义，且两个重置口都够不着它，设置页却
           *    正写着「初始设定不受影响」。
           *
           * 🔴 `skip` 那一支是用户**手写的老形态预设**（有 danbooru 串、没有槽）：会话层
           *    只能表达槽，落下去会让合并后的槽盖过那串手写标签，等于 AI 悄悄改写了用户
           *    写的东西。宁可这一档记不住「她换了衣服」。
           */
          applyAppearances: async (list) => {
            for (const item of list) {
              const target = appearanceWriteTarget(imagePresets.find('character', item.name));
              if (target.kind === 'skip') continue;
              await charAppearance.applyPatch(item.name, target.base, item.patch);
            }
          },
          // 🔴 第三参是**方言的 systemPrompt**（C3/C5）：解析在 seams 里发生（全仓一处），
          //    这里只负责原样转达。忘了转达不会报错 —— 只是换了方言之后侧链仍按老吃法
          //    说话，产出一串给错模型的标签
          runPromptAgent: (request, signal, systemPrompt) =>
            pipeline
              ? pipeline.runImagePromptAgent(request, signal, systemPrompt)
              : Promise.resolve({
                  ok: false as const,
                  kind: 'prompt-agent' as const,
                  message: '游戏管线还没就绪，稍后再试',
                  retryable: true,
                }),
        }),
      );
      // 🆕 重铸（2026-08-24）：单条目重铸的注入缝 —— GamePipeline 装配
      //     endpoint / chainData（含 worldBooks） / stateManager；store 与面板不直接碰装配。
      setRewriteLoadoutImpl((characterId, target, userDescription) =>
        pipeline
          ? pipeline.rewriteLoadoutItem(characterId, target, userDescription)
          : Promise.resolve({ ok: false, reason: '游戏管线还没就绪，稍后再试' }),
      );
      // 🖋 正文润色（2026-10-04）：把最新一段正文交给 DeepSeek beta 前缀续写侧链改写。
      //    实现由 GamePipeline 装配 endpoint/chainData；store 与组件不直接碰引擎。
      setRewriteProseImpl((bodyText) =>
        pipeline
          ? pipeline.rewriteProseText(bodyText)
          : Promise.resolve({ ok: false, reason: '游戏管线还没就绪，稍后再试' }),
      );
      // 🆕 自动存档（2026-10-05）：把当前活表状态覆写进「本轮快照」的实现（useAutosave 定时调）。
      setAutosaveImpl(() =>
        pipeline ? pipeline.autosaveCurrentTurn() : Promise.resolve(undefined),
      );
      // 🎵 曲库必须在这里装 —— 此前只有设置页音频分区和迷你播放器会 init()，
      // 没打开过它们的会话曲库是空的，选曲永远命中不了任何东西。
      // 装完按当前地点起一次场景配乐（读档回来的第一眼也该有音乐）。
      void audio
        .init()
        .then(() => (ownsPage() ? pipeline?.primeSceneAudio() : undefined))
        .catch((err) => console.warn('[GamePage] 音频初始化失败（不影响游戏）:', err));
      // 🆕 C4：刷新续战 —— 本存档有未终局的沙盒战斗时恢复面板，跳过开场 Prompt。
      loadingSave.value = false;
      const resumedCombat =
        game.generationMode === 'agent' &&
        (await pipeline.resumeCombatSandbox().catch((err) => {
          console.warn('[GamePage] 战斗续战恢复失败（当作无在办战斗）:', err);
          return false;
        }));
      if (!ownsPage()) return;
      if (!resumedCombat && !game.hasOpeningPromptConsumed && game.openingPrompt) {
        console.log('[GamePage] sending opening prompt...');
        await pipeline.sendOpeningPrompt(handleStoryChunk);
      } else if (resumedCombat) {
        console.log('[GamePage] resumed in-progress combat sandbox');
      } else {
        console.log(
          '[GamePage] NOT sending opening prompt. consumed:',
          game.hasOpeningPromptConsumed,
          'prompt empty:',
          !game.openingPrompt,
        );
      }
    } catch (err) {
      if (ownsPage()) {
        ui.toast(`存档加载失败：${err instanceof Error ? err.message : '请重试'}`, 'error');
        ui.navigate('home');
      }
    }
  } else {
    console.log('[GamePage] no activeSaveId, skipping');
  }
});

// ===== 插件运行时（插件系统设计 §5.5、§5.7） =====

/** 本页进过的存档；离开时只拆自己进的那一个（防御：新页先挂、旧页后卸时不误拆别人的） */
let pluginSaveEntered: string | null = null;

function enterPluginRuntime(saveId: string) {
  pluginSaveEntered = saveId;
  void pluginRuntime.enterSave(saveId).catch((err: unknown) => {
    console.warn('[GamePage] 插件运行时进档失败（不影响游戏）:', err);
  });
}

function leavePluginRuntime() {
  if (pluginSaveEntered !== null && pluginRuntime.saveId === pluginSaveEntered) {
    pluginRuntime.leaveSave();
  }
  pluginSaveEntered = null;
}

// 活跃存档在本页存续期间换掉（或被清空）：插件运行时跟着离开，不再对着旧存档跑
watch(
  () => (turn ? null : game.activeSaveId),
  (id) => {
    if (pluginSaveEntered !== null && id !== pluginSaveEntered) leavePluginRuntime();
  },
);

// 插件经 `ui.fillInput` 请求回填输入框：**只填不发**（§5.7），消费后置回 null
watch(
  () => (turn ? null : pluginRuntime.pendingInputFill),
  (text) => {
    if (text === null) return;
    game.fillInput(text);
    pluginRuntime.pendingInputFill = null;
  },
);

/** 🧪 开发用测试注入 — 仍限定 DEV 构建，且要求用户已开启开发者模式。 */
async function injectChatFlowTest() {
  if (!s.developerMode) return;
  // 确保所有系统事件类型都可见
  s.systemEventsVisible = true;
  s.systemEventFilters = {
    craft: true,
    char_gen: true,
    item_gen: true,
    combat: true,
    character_update: true,
    item_update: true,
    quest_update: true,
    plugin_note: true,
  };
  // 动态 import：test-fixtures 只在调用时加载，不进生产首包
  const { injectTestData, buildScenePreviewMock } = await import('../../lib/test-fixtures');
  // 注入 ScenePanel 中段(在场NPC + thoughts 心里话) 与下段(新闻) 预览数据
  // 经 store.getThoughts(CharacterState.thoughts 正式字段，M6 单源)、saveProfile.news 读取
  const preview = buildScenePreviewMock();
  game.hydratePreview(preview);
  // 先清空再注入 ChatFlow 消息
  injectTestData({
    messages: game.messages,
    isGenerating: game.isGenerating,
  });
}

// 暴露到全局，方便控制台调用: window.__injectChatFlowTest__()
// 🔒 P1-14: 仅 DEV 构建暴露 —— 生产构建不该有可注入测试数据的入口（会污染真实存档）
if (!turn && import.meta.env.DEV && typeof window !== 'undefined') {
  (window as any).__injectChatFlowTest__ = injectChatFlowTest;
}

// Alt+Shift+D 属于用户可控的开发者模式；Ctrl+Shift+T 测试注入仍只在 DEV 构建响应。
/**
 * Esc 的层级（2026-09-13）：游戏菜单是**最底下**的一层触发器。
 *
 * 上层每一样东西都有自己的 Esc 通道 —— AppModal 走 `modal-focus`（document capture，
 * 关掉最上层那个）、迷你播放器与消息右键菜单各自关自己。谁在更上层谁先吃掉 Esc，
 * 菜单只能在这轮事件里让路，否则症状是「刚关掉一个浮层，菜单自己弹了出来」。
 *
 * 🔴 这里挂在 **capture** 上是为了抢在组件级监听（bubble）之前作判断，代价是不能再
 * 指望「别人 stopPropagation 我就收不到」—— 判据必须自己认全。
 */
function onEscapeCapture(e: KeyboardEvent) {
  if (e.key !== 'Escape') return;
  if (menuOpen.value) return; // 菜单开着：交给 AppModal 自己关，Esc 的开关两半走两条路
  if (hasOpenDialog()) return;
  if (turn) {
    if (
      turn.panel ||
      turn.library ||
      turn.editor ||
      turn.confirming ||
      turn.savedEdit !== undefined ||
      showMiniPlayer.value ||
      chatFlowRef.value?.ctxMenuOpen
    )
      return;
    if (mobileTab.value !== 'chat' && window.matchMedia?.('(max-width: 899px)').matches) {
      showStory();
      return;
    }
    menuOpen.value = true;
    return;
  }
  if (game.activeModal !== null) return;
  // 插件界面（§5.7）：有获得过焦点的插件界面时，Esc 关掉它（最近聚焦的那个），不开菜单。
  // 焦点在插件帧**里面**时按键根本到不了宿主 —— 那时 Esc 归插件自己处理。
  const focusedSurface = pluginRuntime.focusedSurfaceId;
  if (focusedSurface !== null) {
    e.preventDefault();
    pluginRuntime.closeSurface(focusedSurface);
    return;
  }
  if (game.isAgentCombat || showMiniPlayer.value || chatFlowRef.value?.ctxMenuOpen) return;
  menuOpen.value = true;
}

function onKeyDown(e: KeyboardEvent) {
  if (!s.developerMode) return;
  if (import.meta.env.DEV && e.ctrlKey && e.shiftKey && e.key === 'T') {
    e.preventDefault();
    void injectChatFlowTest();
  }
  // Alt+Shift+D 切换调试面板
  if (e.altKey && e.shiftKey && e.key === 'D') {
    e.preventDefault();
    showDebug.value = !showDebug.value;
  }
}

// ===== 调试面板 =====
const showDebug = ref(false);

// 关闭开关必须立刻收起所有原始诊断面，不能只把下次入口藏起来。
watch(
  () => s.developerMode,
  (enabled) => {
    if (turn || enabled) return;
    showDebug.value = false;
    if (game.activeModal === 'debug') game.closeModal();
  },
  { immediate: true },
);

onBeforeUnmount(() => {
  disposed = true;
  window.removeEventListener('keydown', onEscapeCapture, true);
  if (turn) return;
  // 等本档在飞的管线收尾再放锁：否则另一个标签页可能赶在本页最后几次写入落库前进档
  const lock = saveTabLock;
  saveTabLock = null;
  if (lock && requestedSaveId) {
    const release = () => lock.release();
    void waitForGameSaveIdle(requestedSaveId).then(release, release);
  }
  game.invalidatePendingLoads();
  // 变量修改器的撤销栈只在内存里，离开游戏页即清空（设计 §11.4）
  stateEdit.clearStateEditUndo();
  window.removeEventListener('keydown', onKeyDown);
  // 🧩 插件运行时离档（§5.5 `save.leave`）：拆帧、放锁、摘提示词 provider
  leavePluginRuntime();
  // 🔴 COR-02（2026-08-09 审查）：**先 abort 再清 isGenerating**。
  // 应用没有 KeepAlive（App.vue 用 `:key="ui.currentView"`），而「菜单 → 返回首页」
  // 是始终可达的入口（2026-09-13 之前是 TopBar 上的「← 首页」按钮）——
  // 生成中途导航就会在这里卸载 GamePage。此前不调 abort，仍在飞的
  // run() 之后会走到 handleAgentResult → game.addMessage(...)，而 game-store 是从
  // **store** 而不是从 pipeline 取存档号的。于是「存档 A 生成中 → 回首页 → 打开存档 B」
  // 会把为 A 生成的正文追加进 B 并以 saveId:B 落库，永久留在 B 的历史里。
  // （漏网写入还有第二道闸：GamePipeline 内的 emitMessage 存档归属检查。）
  pipeline?.dispose();
  // 🆕 T4（设计 §8.1 / §9）：离开游戏页 = 存档切换/销毁的既有清理点。本 pipeline 是
  //    per-save 实例，invalidatePromptSessions 只清自己的 saveId 的全部 prompt session
  //    （切档/删档都发生在离开游戏页之后，而 session 是模块级内存态，不清会一直驻留）。

  cancelStreamingPreview();
  game.isGenerating = false;
  // 🖼 离开游戏页：中止在飞的出图、清掉排队的（§8.2）。排队中的一个字节都没花，
  //    删掉即可；在飞的那条会落 failed/aborted，因为上游照样计费。
  sceneImages.abortAll();
  // ⚔️ 结算面板挂起时离开页面：裁决不可能发生了，exitCombat 收掉挂起的 await
  //    （resolve(null)）并清结算态——否则 pipeline 的 await 永久悬挂。
  //    战斗进行中/就绪态**不清**：切设置页再回来战斗还能接着打
  //    （CombatPanel 重新挂载后 combatState 还在，这是现状下能工作的场景）。
  if (game.combatSettlement) game.exitCombat();
});

async function handleSend(content: string) {
  if (turn) {
    turn.send();
    return;
  }
  // 润色进行中不开新回合（GAME-07）：输入框已锁，这里是第二道闸
  if (game.isGenerating || game.isRewriting || !pipeline) return;
  cancelStreamingPreview();
  await pipeline.run(content, handleStoryChunk);
}

async function handleRetry(messageId: string) {
  if (game.isGenerating || game.isRewriting || !pipeline) return;
  const message = game.messages.find((entry) => entry.id === messageId && entry.role === 'user');
  if (!message) return;
  cancelStreamingPreview();
  await pipeline.run(message.content, handleStoryChunk, false, message.id);
}

function handleStop() {
  if (turn) return turn.cancel();
  if (pipeline?.abort()) cancelStreamingPreview();
}

// ⚔️ C6 结算「继续」：pipeline 终局落定后把玩家输入推进 store，这里消费它并作为
//    下一回合的玩家输入续写正文（走与输入框同一条 handleSend 缝，不开第二条写路径）。
watch(
  () => (turn ? null : game.combatContinue),
  (text) => {
    if (!text) return;
    game.clearCombatContinue();
    void handleSend(text);
  },
);

function handleToolClick(id: string) {
  // 迷你播放器是浮动卡片，不走 activeModal（§6.2），必须先于 showModal 拦下
  if (id === 'audio') {
    showMiniPlayer.value = !showMiniPlayer.value;
    return;
  }
  if (turn) return turn.openTool(id);
  if (id === 'debug' && !s.developerMode) return;
  game.showModal(id);
}

/** 迷你播放器开合（浮动卡片，非 Modal） */
const showMiniPlayer = ref(false);

function handleSelectOption(text: string) {
  if (turn) return void turn.pickChoice(text, false);
  game.fillInput(text);
}

function onModalOpenChange(v: boolean) {
  if (!v) game.closeModal();
}
</script>

<template>
  <div class="game-page-layout">
    <!-- 界面特效（闸门关时整段不渲染，布局与今天一致）；fixed 覆盖层，不是 flex 项 -->
    <FxGameLayer v-if="fxEnabled" />
    <TopBar :turn="turnTitle" @open-menu="menuOpen = true" />
    <div v-if="session && !turn?.ready" class="save-loading turn-loading" role="status">
      <TurnComposer :session="session" />
    </div>
    <template v-else>
      <nav class="game-tabs" aria-label="游戏面板">
        <button
          v-for="tab in mobileTabs"
          :key="tab.id"
          type="button"
          :aria-pressed="mobileTab === tab.id"
          @click="mobileTab = tab.id"
        >
          <i class="fa-solid" :class="tab.icon" aria-hidden="true"></i>{{ tab.label }}
        </button>
      </nav>
      <div
        class="game-body"
        :class="{ 'rail-collapsed': game.sidebarCollapsed }"
        :data-pane="mobileTab"
      >
        <SideToolbar
          :turn="!!turn"
          :busy="turn && !turn.canLeave"
          :blocked="turn?.blocked"
          @tool-click="handleToolClick"
        />
        <ScenePanel
          :turn-floor="turn?.active?.data"
          :turn-busy="turn?.busy"
          @tool-click="handleToolClick"
        />
        <div v-if="!turn && loadingSave" class="save-loading" role="status">
          正在加载存档，等待上一回合收尾…
        </div>
        <ChatFlow
          v-else
          ref="chatFlowRef"
          :turn="turn?.chat"
          :messages="turn ? undefined : game.messages"
          :is-generating="turn ? turn.busy : game.isGenerating"
          :system-events-visible="s.systemEventsVisible"
          :system-event-filters="s.systemEventFilters"
          :streaming-text="turn ? turn.preview : streamingText"
          :streaming-stage="streamingStage"
          @update:input="
            (value) => {
              if (turn) turn.input = value;
            }
          "
          @send="handleSend"
          @select-option="handleSelectOption"
          @stop="handleStop"
          @retry-turn="handleRetry"
        >
          <template v-if="turn?.active" #turn-actions>
            <button
              v-if="turn.active.parentId"
              class="turn-action"
              type="button"
              :disabled="turn.blocked"
              @click="turn.switchFloor(turn.active.parentId)"
            >
              <i class="fa-solid fa-rotate-left" aria-hidden="true"></i>回退
            </button>
            <template v-if="turn.active.data.runtime.kind === 'story' && !turn.revise">
              <button
                type="button"
                class="turn-action"
                :disabled="turn.blocked"
                @click="turn.resample"
              >
                <i class="fa-solid fa-rotate" aria-hidden="true"></i>同条件重抽
              </button>
              <button
                type="button"
                class="turn-action"
                :disabled="turn.blocked"
                @click="turn.beginRebuild"
              >
                <i class="fa-solid fa-code-branch" aria-hidden="true"></i>重新组装
              </button>
              <button type="button" class="turn-action" :disabled="turn.blocked" @click="editReply">
                <i class="fa-solid fa-pen" aria-hidden="true"></i>修正回复
              </button>
            </template>
            <button type="button" class="turn-action" @click="handleToolClick('records')">
              <i class="fa-solid fa-book-open" aria-hidden="true"></i>回合记录
            </button>
          </template>
          <template
            v-if="turn && turn.options.length && !turn.blocked && !turn.revise"
            #after-messages
          >
            <TurnChoices
              :items="turn.options"
              :input="turn.input"
              :disabled="turn.busy"
              :can-request="!turn.endpointMissing && !!turn.endpoints.length"
              @pick="turn.pickChoice"
            />
          </template>
          <template v-if="session" #before-input><TurnComposer :session="session" /></template>
        </ChatFlow>
        <StatusHUD
          :turn-floor="turn?.active?.data"
          :turn-user="turn?.view?.history[0]?.data.creation?.name ?? turn?.rules?.prompt?.user"
          :turn-busy="turn?.busy"
          @tool-click="handleToolClick"
        />
        <PluginSurfaceLayer v-if="!turn" />
      </div>
    </template>

    <MiniPlayer :open="showMiniPlayer" @close="showMiniPlayer = false" />
    <GameMenu
      :open="menuOpen"
      :turn="!!turn"
      :locked="turn && !turn.canLeave"
      @close="menuOpen = false"
      @navigate="turn?.navigate($event)"
    />
    <TurnDialogs v-if="session" :session="session" />
    <template v-else>
      <!-- 「预设」抽屉：占 activeModal 单选位（取值 preset），焦点 / Esc 走 ownModalFocus -->
      <PresetDrawer :open="game.activeModal === 'preset'" @close="game.closeModal()" />

      <!-- M5 战斗面板（isInCombat 驱动，覆盖层） -->
      <CombatPanel />

      <AppModal
        title="背包 / 装备 / 技能"
        :open="game.activeModal === 'items'"
        size="xxl"
        closable
        @close="game.closeModal()"
        @update:open="onModalOpenChange"
      >
        <ItemsPanel />
      </AppModal>
      <AppModal
        title="角色列表"
        :open="game.activeModal === 'characters'"
        size="xxl"
        closable
        @close="game.closeModal()"
        @update:open="onModalOpenChange"
      >
        <CharacterListPanel />
      </AppModal>
      <AppModal
        title="任务"
        :open="game.activeModal === 'quests'"
        size="xxl"
        closable
        @close="game.closeModal()"
        @update:open="onModalOpenChange"
      >
        <QuestsPanel />
      </AppModal>
      <AppModal
        title="剧情规划"
        :open="game.activeModal === 'plot'"
        size="xxl"
        closable
        @close="game.closeModal()"
        @update:open="onModalOpenChange"
      >
        <PlotPanel />
      </AppModal>
      <AppModal
        title="记忆"
        :open="game.activeModal === 'memory'"
        size="xxl"
        closable
        @close="game.closeModal()"
        @update:open="onModalOpenChange"
      >
        <MemoryPanel />
      </AppModal>
      <AppModal
        title="快照"
        :open="game.activeModal === 'snapshots'"
        size="md"
        closable
        @close="game.closeModal()"
        @update:open="onModalOpenChange"
      >
        <SnapshotPanel />
      </AppModal>
      <AppModal
        title="CG 图鉴"
        :open="game.activeModal === 'gallery'"
        size="xxl"
        closable
        @close="game.closeModal()"
        @update:open="onModalOpenChange"
      >
        <CgGalleryPanel />
      </AppModal>
      <AppModal
        title="地图"
        :open="game.activeModal === 'map'"
        size="xxl"
        closable
        @close="game.closeModal()"
        @update:open="onModalOpenChange"
      >
        <MapPanel />
      </AppModal>
      <AppModal
        title="日历"
        :open="game.activeModal === 'calendar'"
        size="xxl"
        closable
        @close="game.closeModal()"
        @update:open="onModalOpenChange"
      >
        <CalendarPanel />
      </AppModal>
      <!-- 变量修改器（状态树协议 T11）：通栏版式，页头与关闭按钮由面板自己画；Esc / 点遮罩照常关 -->
      <AppModal
        title="变量"
        :open="game.activeModal === 'variables'"
        size="full"
        bare
        @close="game.closeModal()"
        @update:open="onModalOpenChange"
      >
        <StateEditorPanel @close="game.closeModal()" />
      </AppModal>
      <AppModal
        title="调试 & 导出"
        :open="s.developerMode && game.activeModal === 'debug'"
        size="xxl"
        closable
        @close="game.closeModal()"
        @update:open="onModalOpenChange"
      >
        <DebugPanel />
      </AppModal>

      <!-- 调试面板 (Alt+Shift+D) -->
      <Teleport to="body">
        <div v-if="s.developerMode && showDebug" class="debug-drawer">
          <div class="debug-header">
            <span>Debug Panel</span>
            <button @click="showDebug = false">✕</button>
          </div>
          <div class="debug-section">
            <h4>Messages ({{ game.messages.length }})</h4>
            <pre>{{ JSON.stringify(game.messages.slice(-5), null, 2) }}</pre>
          </div>
          <div class="debug-section">
            <h4>Save Profile</h4>
            <pre>{{ JSON.stringify(game.saveProfile, null, 2) }}</pre>
          </div>
          <div class="debug-section">
            <h4>Characters ({{ game.characters.length }})</h4>
            <pre>{{
              JSON.stringify(
                game.characters.map((c) => ({ id: c.id, name: c.name, type: c.type })),
                null,
                2,
              )
            }}</pre>
          </div>
          <div class="debug-section">
            <h4>Pending Options</h4>
            <pre>{{ JSON.stringify(game.pendingOptions, null, 2) }}</pre>
          </div>
        </div>
      </Teleport>
    </template>
  </div>
</template>

<style scoped>
.save-loading {
  flex: 1;
  align-self: center;
  padding: var(--theme-spacing-lg);
  color: var(--theme-text-secondary);
  text-align: center;
}

.turn-loading {
  width: min(100%, 32rem);
  min-height: 0;
  display: flex;
  align-items: center;
  justify-content: center;
}

.game-page-layout {
  display: flex;
  flex-direction: column;
  height: 100vh;
  height: 100dvh;
  width: 100%;
  min-width: 0;
  background: var(--theme-window-bg);
  color: var(--theme-text-primary);
  overflow: hidden;
}
/* 三分屏比例（PC 16:9）: 左 25% (工具栏 + 场景栏) | 正文 50% | 状态栏 25%
   --rail-w 是工具栏实宽，ScenePanel 用 calc(25% - var(--rail-w)) 补足左侧那 25%，
   所以侧栏折叠时场景栏自动吃掉让出的宽度，左块恒为 25%。 */
.game-body {
  --rail-w: 4.2rem;
  /* 插件 overlay（position:absolute; inset:0）的定位参照 */
  position: relative;
  display: flex;
  flex: 1;
  overflow: hidden;
}
.game-body.rail-collapsed {
  --rail-w: 1.925rem;
}
.game-tabs {
  display: none;
}
/* 同一组面板按可用宽度折叠，切换时保留各自的滚动位置与输入。 */
@media (max-width: 899px) {
  .game-tabs {
    display: flex;
    flex: none;
    border-bottom: 1px solid var(--theme-card-border);
    background: var(--theme-tab-bar-bg);
  }
  .game-tabs button {
    display: inline-flex;
    justify-content: center;
    align-items: center;
    flex: 1;
    gap: var(--theme-spacing-sm);
    min-height: 2.75rem;
    padding: var(--theme-spacing-xs);
    color: var(--theme-text-secondary);
    font-family: var(--theme-font-title);
    font-size: 0.875rem;
    border: 0;
    border-bottom: 2px solid transparent;
    cursor: pointer;
    background: transparent;
    transition: color var(--theme-transition-fast);
  }
  .game-tabs button[aria-pressed='true'] {
    color: var(--theme-primary);
    border-bottom-color: var(--theme-primary);
  }
  .game-body:not([data-pane='tools']) > :deep(.side-toolbar),
  .game-body:not([data-pane='scene']) > :deep(.scene-panel),
  .game-body:not([data-pane='chat']) > :deep(.chat-flow),
  .game-body:not([data-pane='status']) > :deep(.status-hud) {
    display: none;
  }
  .game-body > :deep(.scene-panel),
  .game-body > :deep(.status-hud) {
    width: 100%;
    min-width: 0;
    zoom: 1;
    border: 0;
  }
  .game-body > :deep(.side-toolbar) {
    width: 100%;
    display: grid;
    align-content: start;
    grid-template-columns: repeat(auto-fit, minmax(5.75rem, 1fr));
    gap: var(--theme-spacing-md);
    padding: var(--theme-spacing-lg);
    border: 0;
  }
  .game-body :deep(.side-toolbar .tool-btn) {
    min-height: 4.5rem;
    justify-content: center;
    margin: 0;
    gap: var(--theme-spacing-sm);
  }
  .game-body :deep(.side-toolbar .tool-label) {
    display: block !important;
  }
  .game-body :deep(.side-toolbar .collapse-toggle) {
    display: none;
  }
  .game-body :deep(.chat-messages) {
    padding: var(--theme-spacing-lg) var(--theme-spacing-md);
  }
}
.placeholder-panel {
  padding: 2.5rem;
  text-align: center;
  color: var(--theme-text-muted);
  font-size: 0.875rem;
  min-height: 12.5rem;
  display: flex;
  align-items: center;
  justify-content: center;
}
/* Panel content inside modals needs explicit height to scroll */
:deep(.modal-body) > :first-child {
  max-height: 55vh;
  overflow-y: auto;
}

/* ===== 调试面板 ===== */
.debug-drawer {
  position: fixed;
  top: 0;
  right: 0;
  width: 420px;
  max-width: 90vw;
  height: 100vh;
  background: var(--theme-content-bg);
  color: var(--theme-text-primary);
  border-left: 1px solid var(--theme-card-border);
  z-index: var(--z-tooltip, 500);
  overflow-y: auto;
  padding: 16px;
  font-family: 'Consolas', 'Courier New', monospace;
  font-size: 0.75rem;
}
.debug-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 12px;
  padding-bottom: 8px;
  border-bottom: 1px solid var(--theme-card-border);
}
.debug-header span {
  font-size: 0.875rem;
  font-weight: 600;
  color: var(--theme-primary);
}
.debug-header button {
  background: none;
  border: 1px solid var(--theme-card-border);
  color: var(--theme-text-muted);
  padding: 2px 8px;
  border-radius: 4px;
  cursor: pointer;
}
.debug-section {
  margin-bottom: 16px;
}
.debug-section h4 {
  font-size: 0.75rem;
  color: var(--theme-text-secondary);
  margin: 0 0 4px;
}
.debug-section pre {
  background: var(--theme-window-bg);
  padding: 8px;
  border-radius: 4px;
  max-height: 240px;
  overflow: auto;
  white-space: pre-wrap;
  word-break: break-all;
}
</style>
