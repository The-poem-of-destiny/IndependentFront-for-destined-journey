<script setup lang="ts">
import { useNsfwText } from '../../composables/useNsfwText';
import { computed, ref, watch } from 'vue';
import { useGameStore, type DebugAgentEntry } from '../../stores/game-store';
import { useSettingsStore } from '../../stores/settings-store';
import { useUIStore } from '../../stores/ui-store';
import { getEjsBackend } from '@engine/ejs/ejs-backend';
import { getEngineSettings } from '@engine/runtime/engine-settings';
import { getRandomEventPack } from '@engine/random-events/random-event-runtime';
import { buildRandomEventRollContext } from '@engine/random-events/random-event-snapshot';
import { getRandomEventFlags, getPlotThreadFlags } from '@engine/state/save-profile';
import { toEpochMinutes } from '@engine/time/time-system';
import type {
  StoryLoreSelectionDiagnostics,
  StoryRecallReport,
  StoryContextBudgetCategory,
} from '@engine/types/types';
import {
  buildRandomEventDebugRows,
  formatDailyProbability,
  formatEventWeight,
  type RandomEventDebugRow,
} from './random-event-debug';
import {
  buildPlotThreadDebugInfo,
  plotThreadGateReasonLabel,
  type PlotThreadDebugInfo,
} from './plot-thread-debug';
import { buildDirectCacheDebugView, type DirectCacheDebugView } from './direct-cache-debug';
import {
  shouldRedactProtectedDebugExports,
  stripProtectedFixedLore,
} from '@engine/content/pack-policy-runtime';

const nsfw = useNsfwText();

const game = useGameStore();
const settings = useSettingsStore();
const ui = useUIStore();
const selectedTurnId = ref('');

const selectedTurn = computed(() => {
  return (
    game.agentLogHistory.find((turn) => turn.id === selectedTurnId.value) ??
    game.agentLogHistory[game.agentLogHistory.length - 1] ??
    null
  );
});
const displayedAgentLog = computed(() => selectedTurn.value?.entries ?? []);

/**
 * 缓存直出主请求的会话记账（其余请求缺席 → 整块不出）。
 * 模板里借 v-for 绑定局部名：有记账给一项，没有给空数组。
 */
function directCacheViewOf(entry: DebugAgentEntry): DirectCacheDebugView[] {
  const view = buildDirectCacheDebugView(entry.directCacheDiagnostics);
  return view ? [view] : [];
}

/** 所选回合的 Story 新模式诊断（旧模式回合缺席 → 整段不出） */
const storyContextDebug = computed(() => selectedTurn.value?.storyContext ?? null);

function formatZoneChars(zoneChars: Record<1 | 2 | 3 | 4 | 5, number>): string {
  return ([1, 2, 3, 4, 5] as const).map((zone) => `${zone}区 ${zoneChars[zone]}`).join(' · ');
}

const BUDGET_LABELS: Record<StoryContextBudgetCategory, string> = {
  fixed: '固定规则与模板',
  longTerm: '长期总览',
  region: '区域资料',
  summary: '常驻摘要',
  rawHistory: '历史原文（含缺摘要兜底）',
  turnLore: '本轮世界资料',
  recall: '记忆召回',
  currentFactsAndDirections: '当前事实、输入与剧情指引',
  outputReserve: '实际输出预留',
};

function loreDecisionReason(reason: string): string {
  const labels: Record<string, string> = {
    fixed: '固定资料常驻',
    'region-match': '命中当前区域',
    required: '本轮必选资料',
    'limited-supplement': '选择器有限补充',
    'selector-selected': '选择器选中',
    'deterministic-candidate': '选择器回退，保留确定性候选',
    dependency: '选中条目的依赖背景',
    'selector-not-selected': '选择器未选中',
    'activation-miss': '未命中本轮激活条件',
    disabled: '条目已禁用',
    'not-readable': 'Story 无读取权限',
    'hard-exclusion': '命中硬排除条件',
    missing: '条目不存在',
    'duplicate-key': '条目定位键重复',
    cycle: '循环依赖',
    'budget-pruned': 'EJS 前输入预算不足，按可选依赖组移除',
  };
  if (reason.startsWith('dependency-'))
    return `依赖不可用：${labels[reason.slice(11)] ?? '未注明原因'}`;
  return labels[reason] ?? '未注明原因';
}

function loreStatusLabel(lore: StoryLoreSelectionDiagnostics): string {
  if (lore.status === 'ok') return '已筛选';
  if (lore.status === 'skipped') return '无候选，未调用';
  return `已回退：${lore.fallbackReason ?? '未注明原因'}`;
}

function recallStatusLabel(recall: StoryRecallReport): string {
  if (recall.status === 'ok') return '成功';
  if (recall.status === 'empty') return '无候选，未调用';
  return '失败，本回合无召回';
}
watch(
  () => game.agentLogHistory[game.agentLogHistory.length - 1]?.id,
  (id) => {
    if (id && !selectedTurnId.value) selectedTurnId.value = id;
  },
  { immediate: true },
);

// ═══════════════════════════════════════════════════════════
// 随机事件（随机事件 v1 §4）
// ═══════════════════════════════════════════════════════════

/** 一个游戏日的分钟数（口径同 `state-manager` / `game-pipeline`，那份常量未导出） */
const MINUTES_PER_GAME_DAY = 1440;

/**
 * 候选表**用 `ref` 不用 `computed`**。
 *
 * 事件包（`getRandomEventPack()`）与引擎设置（`getEngineSettings()`）都是**模块级非响应式
 * 状态**：computed 会在第一次求值后把结果连同「当时装的是空包」一起缓存住，此后换存档、
 * 装内容包都不会让它重算 —— 症状是面板永远显示「没装事件包」。所以显式取快照：
 * setup 里同步取一次（面板整块由 AppModal 的 `v-if` 托管，每次打开都是新挂载 = 一次刷新），
 * 入池按钮按完再取一次。
 */
const eventRows = ref<RandomEventDebugRow[]>([]);
const eventPackEmpty = ref(true);
const eventFrequency = ref(1);
const eventsEnabled = ref(true);
const arming = ref('');

function refreshRandomEvents(): void {
  const engine = getEngineSettings();
  eventsEnabled.value = engine.randomEventsEnabled;
  eventFrequency.value = engine.randomEventsFrequency;

  const pack = getRandomEventPack();
  eventPackEmpty.value = pack.defs.length === 0;

  const profile = game.saveProfile;
  if (!profile) {
    eventRows.value = [];
    return;
  }
  try {
    const player = game.characters.find((c) => c.type === 'player');
    eventRows.value = buildRandomEventDebugRows(
      pack.defs,
      getRandomEventFlags(profile),
      // 上下文快照与入池侧、注入侧**共用同一份实现**（`random-event-snapshot`）——
      // 调试面板照抄一份判据的下场是：它会在真机上说谎，而说谎的正是用来查真相的那块面板
      buildRandomEventRollContext(profile, player),
      engine.randomEventsFrequency,
    );
  } catch (err) {
    console.warn('[DebugPanel] 随机事件候选表构建失败:', err);
    eventRows.value = [];
  }
}

// 挂载即取一次（**setup 里同步调，不用 onMounted**：refs 在 onMounted 里改是下一拍才渲染，
// 首帧会闪一下「未装载事件包」；这一层没有任何异步，没理由让用户先看见一个假答案）
refreshRandomEvents();

/** 当前游戏日（表头显示；与调度器的 gameDay 同口径） */
const currentGameDay = computed(() => {
  const profile = game.saveProfile;
  if (!profile) return null;
  return Math.floor(toEpochMinutes(profile.gameTime) / MINUTES_PER_GAME_DAY);
});

// ═══════════════════════════════════════════════════════════
// 主线细化（事件线）：只读诊断 —— 判据全在生产函数（查看不推进随机状态）
// ═══════════════════════════════════════════════════════════

/**
 * 挂载即取一次（setup 同步，同随机事件区块的理由：面板每次打开都是新挂载）。
 * 🔴 第二行原则：绝不在这里重写概率/冷却/窗口判据 —— gate 是生产函数的直接输出。
 */
const threadInfo = ref<PlotThreadDebugInfo | null>(null);

function refreshPlotThreads(): void {
  const profile = game.saveProfile;
  if (!profile) {
    threadInfo.value = null;
    return;
  }
  try {
    const meta = game.activeSave?.metadata as Record<string, any> | undefined;
    const mode = (meta?.plotSettings?.mode ?? 'off') as 'off' | 'side' | 'main';
    threadInfo.value = buildPlotThreadDebugInfo({
      flags: getPlotThreadFlags(profile),
      mode,
      saveId: game.activeSaveId ?? '',
      totalTurns: (meta?.totalTurns ?? 0) as number,
      currentTime: profile.gameTime,
      combatActive: game.isInCombat,
      outlineTitle: game.plotOutline?.title,
      chapterTitles: (game.plotOutline?.chapters ?? []).map((c) => c.title),
      plotEvents: game.activePlotEvents ?? [],
    });
  } catch (err) {
    console.warn('[DebugPanel] 主线细化诊断构建失败:', err);
    threadInfo.value = null;
  }
}

refreshPlotThreads();

/** 「下回合触发」：按 forced 入池 → 下一轮 `{{RANDOM_EVENTS}}` 里带 `[!]` 出现 */
async function armEvent(name: string): Promise<void> {
  if (arming.value.length > 0) return;
  arming.value = name;
  try {
    const result = await game.devArmRandomEvent(name);
    if (result.ok) {
      ui.toast(`已强制入池：${name}（下回合注入给正文）`, 'success');
    } else {
      ui.toast(result.error ?? '入池失败', 'error');
    }
  } finally {
    arming.value = '';
    refreshRandomEvents();
  }
}

/** 所选回合全部真实 Agent 调用的 token 汇总（含 memory_recall）。 */
const tokenSummary = computed(() => {
  const entries = displayedAgentLog.value;
  const sum = (sel: (e: DebugAgentEntry) => number | undefined) =>
    entries.reduce((s, e) => s + (sel(e) ?? 0), 0);
  return {
    hit: sum((e) => e.cacheHitTokens),
    miss: sum((e) => e.cacheMissTokens),
    completion: sum((e) => e.completionTokens),
    count: entries.length,
  };
});

/**
 * 当前 EJS 求值后端。
 *
 * 为什么值得在调试面板里占一行：`quickjs` 之外的两种都是**降级态**且**静默** ——
 * `fail-closed` 是 wasm 没装上（世界书动态内容整体停用），`legacy` 是没有隔离边界。
 * 出问题时第一个该确认的就是这里，否则会拿着「世界书不生效」去查世界书本身。
 */
const ejsBackend = computed(() => {
  const b = getEjsBackend();
  const isolated = b.name.includes('quickjs');
  return {
    name: b.name,
    interruptible: b.interruptible,
    isolated,
    hint: isolated
      ? '隔离正常'
      : b.name.includes('fail-closed')
        ? '⚠ 隔离未装载 → 世界书 EJS 已整体停用（条目按原文注入）'
        : '⚠ 无隔离边界（仅测试环境应出现）',
  };
});

/** 组装完整导出数据（公网严格模式 + 受保护内容包态下自动脱敏请求提示词与受保护世界书正文） */
async function buildExportData() {
  // 🆕 导出前先把 Dexie 最新的 characters / save.metadata / saveProfile 回读进内存，
  // 避免导出开局快照（inventory=[] / totalTurns=0 假象）
  await game.refreshFromDb();
  await game.flushAgentLogWrites();
  const sysSettings = settings.settings;
  const redact = shouldRedactProtectedDebugExports();
  const redactedNotice = '[REDACTED: 受保护内容包提示词与上下文在公网严格模式下不随调试文件导出]';
  const serializeAgentEntry = (entry: DebugAgentEntry): DebugAgentEntry => {
    const cloned = JSON.parse(JSON.stringify(entry)) as DebugAgentEntry;
    if (!redact) return cloned;
    cloned.messages = (cloned.messages ?? []).map((msg) => ({
      ...msg,
      content: msg.content === null ? null : redactedNotice,
      ...(msg.reasoning_content !== undefined ? { reasoning_content: redactedNotice } : {}),
    }));
    if (Array.isArray(cloned.providerRounds)) {
      cloned.providerRounds = cloned.providerRounds.map((round) => {
        const nextRound = { ...round } as Record<string, unknown>;
        if (Array.isArray(nextRound.messages)) {
          nextRound.messages = (nextRound.messages as Array<Record<string, unknown>>).map((m) => ({
            ...m,
            content: redactedNotice,
          }));
        }
        return nextRound as unknown as NonNullable<DebugAgentEntry['providerRounds']>[number];
      });
    }
    return cloned;
  };
  const rawMetadata = game.activeSave?.metadata;
  const safeMetadata =
    redact && rawMetadata?.fixedLore
      ? { ...rawMetadata, fixedLore: stripProtectedFixedLore(rawMetadata.fixedLore) }
      : rawMetadata;
  return {
    exportedAt: new Date().toISOString(),
    save: {
      id: game.activeSaveId,
      name: game.activeSave?.name,
      slot: game.activeSave?.slot,
      metadata: safeMetadata,
    },
    characters: game.characters.map((c) => ({
      ...c,
    })),
    messages: game.messages.map((m) => ({
      id: m.id,
      role: m.role,
      content: m.content,
      timestamp: m.timestamp,
    })),
    saveProfile: game.saveProfile,
    // 兼容既有分析脚本：agentLog 仍指最新回合；完整历史在 agentHistory。
    agentLog: game.agentLog.map(serializeAgentEntry),
    agentHistory: game.agentLogHistory.map((turn) => ({
      id: turn.id,
      turn: turn.turn,
      sourceMessageId: turn.sourceMessageId,
      status: turn.status,
      startedAt: turn.startedAt,
      completedAt: turn.completedAt,
      entries: turn.entries.map(serializeAgentEntry),
    })),
    apiPool: (sysSettings.apiPool as any[]).map((ep: any) => ({
      id: ep.id,
      name: ep.name,
      baseUrl: ep.baseUrl,
      model: ep.model,
      models: ep.models,
      defaultModel: ep.defaultModel,
      apiType: ep.apiType,
      provider: ep.provider,
    })),
    // Q-18: per-Agent 设置已合并成一张 `agents` 表；导出整张，调试面要的是全貌
    agents: sysSettings.agents,
    // 工坊 P2 / 能力面：EJS 三类诊断（空 = 本局没发生过）
    ejs: {
      backend: ejsBackend.value,
      // D5: 变量差量被体积护栏整份拒绝
      varsRejections: game.ejsVarsRejections.map((r) => ({
        ...r,
        lastAtISO: new Date(r.lastAt).toISOString(),
      })),
      // D8: 条目求值失败、已回退原文注入
      fallbacks: game.ejsFallbacks.map((r) => ({
        ...r,
        lastAtISO: new Date(r.lastAt).toISOString(),
      })),
      // §3.11: 内容作者自己打的 ui.log
      uiLog: [...game.ejsUiLog],
    },
    // 保留顶层旧字段：调试循环手册里的分析脚本按它取（同一份数据，勿删）
    ejsVarsRejections: game.ejsVarsRejections.map((r) => ({
      ...r,
      lastAtISO: new Date(r.lastAt).toISOString(),
    })),
  };
}

function formatTime(ts: number): string {
  return new Date(ts).toLocaleTimeString();
}

async function downloadJson() {
  const data = await buildExportData();
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `fated-poem-debug-${game.activeSaveId?.slice(0, 8)}-${Date.now()}.json`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

async function copyJson() {
  const data = await buildExportData();
  try {
    await navigator.clipboard.writeText(JSON.stringify(data, null, 2));
  } catch {
    // fallback
    const ta = document.createElement('textarea');
    ta.value = JSON.stringify(data, null, 2);
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    document.body.removeChild(ta);
  }
}

function formatJson(value: unknown): string {
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}
</script>

<template>
  <div class="debug-panel">
    <!-- 操作区 -->
    <div class="debug-actions">
      <button class="debug-btn" @click="downloadJson">导出 JSON</button>
      <button class="debug-btn" @click="copyJson">复制到剪贴板</button>
    </div>

    <!-- 存档摘要 -->
    <div class="debug-section">
      <h4>存档</h4>
      <pre
        >{{ game.activeSave?.name ?? '—' }} | slot={{ game.activeSave?.slot }} | id={{
          game.activeSaveId
        }}</pre>
    </div>

    <!-- 世界书 EJS：后端身份 + 三类静默失效 -->
    <div class="debug-section">
      <h4>世界书 EJS</h4>
      <pre :class="{ 'debug-warn': !ejsBackend.isolated }">
求值后端: {{ ejsBackend.name }} | 可中断: {{ ejsBackend.interruptible ? '是' : '否' }}
{{ ejsBackend.hint }}</pre>

      <!-- 条目回退：静默失效之一 —— 条目照常进提示词，只是没被求值 -->
      <template v-if="game.ejsFallbacks.length > 0">
        <h5 class="debug-sub-h">条目求值失败、已回退原文 ({{ game.ejsFallbacks.length }})</h5>
        <pre v-for="f in game.ejsFallbacks" :key="`${f.agentId}#${f.uid}`" class="debug-warn"
          >{{ f.bookName ?? '?' }}#{{ f.uid }} ({{ f.agentId }}) | 累计 {{ f.count }} 次 | 最近 {{
            formatTime(f.lastAt)
          }}
  {{ f.error }}</pre>
      </template>

      <!-- 变量差量被体积护栏整份拒绝 -->
      <template v-if="game.ejsVarsRejections.length > 0">
        <h5 class="debug-sub-h">变量写入被丢弃 ({{ game.ejsVarsRejections.length }})</h5>
        <pre v-for="r in game.ejsVarsRejections" :key="r.agentId" class="debug-warn"
          >{{ r.label }} ({{ r.agentId }}) | 累计 {{ r.count }} 次 | 最近 {{
            formatTime(r.lastAt)
          }} | 体积 {{ r.lastSize }} 字节</pre>
      </template>

      <!-- 内容作者自己打的 ui.log -->
      <details v-if="game.ejsUiLog.length > 0" class="debug-agent-details">
        <summary>内容调试输出 ui.log ({{ game.ejsUiLog.length }})</summary>
        <pre class="debug-uilog">{{ game.ejsUiLog.join('\n') }}</pre>
      </details>

      <div
        v-if="
          game.ejsFallbacks.length === 0 &&
          game.ejsVarsRejections.length === 0 &&
          game.ejsUiLog.length === 0
        "
        class="debug-empty"
      >
        本局未出现回退 / 丢弃，内容也没打过调试输出
      </div>
    </div>

    <!-- 随机事件：当前「调度器会考虑」的定义 + 各自的 MTTH 因子 -->
    <div class="debug-section">
      <h4>
        随机事件 ({{ eventRows.length }})
        <span class="debug-re-meta">
          第 {{ currentGameDay ?? '—' }} 日 · 频率 ×{{ eventFrequency }}
          <template v-if="!eventsEnabled"> · <span class="debug-warn">系统已关闭</span></template>
        </span>
      </h4>
      <div v-if="eventPackEmpty" class="debug-empty">未装载事件包（本子系统整段 no-op）</div>
      <div v-else-if="!game.saveProfile" class="debug-empty">无活跃存档</div>
      <div v-else-if="eventRows.length === 0" class="debug-empty">
        当前上下文下没有事件通过 available 硬门槛（或已被 once 消耗）
      </div>
      <table v-else class="debug-re-table">
        <thead>
          <tr>
            <th>名字</th>
            <th>触发</th>
            <th>权重</th>
            <th>日概率</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="row in eventRows" :key="row.name">
            <td>
              {{ row.name }}
              <span v-if="row.inPool" class="debug-re-pill">在池</span>
              <span v-if="row.priority !== 0" class="debug-re-dim">P{{ row.priority }}</span>
            </td>
            <td>
              <template v-if="row.kind === 'mtth'">{{ row.mtthDays }} 天</template>
              <template v-else>
                首访
                <span class="debug-re-dim">{{
                  (row.places ?? []).join(' / ') || '（无地点）'
                }}</span>
              </template>
            </td>
            <td :class="{ 'debug-warn': row.weight === 0 }">
              ×{{ formatEventWeight(row.weight) }}
            </td>
            <td>{{ formatDailyProbability(row.dailyProbability) }}</td>
            <td>
              <!-- 系统关掉时禁用：引擎那一层同样会拒（零写入），这里只是别让人白按一次 -->
              <button
                class="debug-btn debug-btn-sm"
                :disabled="arming.length > 0 || !eventsEnabled"
                :title="
                  eventsEnabled
                    ? '按 forced 塞进候选池，下回合注入给正文（绕过掷骰/冷却/权重）'
                    : '随机事件系统已关闭：入池了也不会注入给正文'
                "
                @click="armEvent(row.name)"
              >
                下回合触发
              </button>
            </td>
          </tr>
        </tbody>
      </table>
    </div>

    <!-- 主线细化（事件线）：闸门/计数/冷却 —— 判据全部来自生产函数 -->
    <div class="debug-section">
      <h4>主线细化 (plot threads)</h4>
      <div v-if="!threadInfo" class="debug-empty">无活跃存档 / 诊断构建失败</div>
      <template v-else>
        <pre>
节点: {{ threadInfo.nodeCount }}
  活跃 {{ threadInfo.counts.active }} · 沉睡 {{ threadInfo.counts.dormant }} ·
  已回收 {{ threadInfo.counts.resolved }} · 已消散 {{ threadInfo.counts.dissolved }}
  未揭示 {{ threadInfo.hiddenCount }} · 连线 {{ threadInfo.edgeCount }}
上次推进回合: {{ threadInfo.lastAdvancedTurn ?? '—' }} · 上次收口回合: {{ threadInfo.lastCommittedTurn ?? '—' }}
模式: {{ threadInfo.mode }}<span v-if="!threadInfo.enabled">（非主线模式 → 不产生节点；闸门恒关）</span></pre>
        <h5 class="debug-sub-h">下一轮闸门（按当前状态在生产函数上求值；查看不推进随机状态）</h5>
        <pre :class="{ 'debug-warn': !threadInfo.gate.allowed }"
          >{{ threadInfo.gate.allowed ? '✅ 将放行' : '🔒 未放行' }} — {{
            plotThreadGateReasonLabel(threadInfo)
          }}</pre>
      </template>
    </div>

    <!-- Story 上下文新模式（v2）：所选回合的分区 / 召回 / 资料选择 / 补建诊断 -->
    <div v-if="storyContextDebug" class="debug-section">
      <h4>Story 分区（新模式 · 第 {{ selectedTurn?.turn }} 回合）</h4>
      <pre
        v-if="storyContextDebug.assembly"
        :class="{ 'debug-warn': storyContextDebug.assembly.overBudget }"
      >
正文窗口 N = {{ storyContextDebug.assembly.windowTurns }} · 换窗批 K = {{
          storyContextDebug.assembly.windowBatchTurns ?? '未记录'
        }} · 窗口内回合 {{ storyContextDebug.assembly.windowTurnKeys.length }} · 距下次换窗 {{
          storyContextDebug.assembly.nextSwapInTurns ?? '?'
        }} 回合 · 待生效归档 {{ storyContextDebug.assembly.pendingArchiveIds?.length ?? 0 }} 条
各区字数: {{ formatZoneChars(storyContextDebug.assembly.zoneChars) }}
整轮约 {{ storyContextDebug.assembly.estimatedTokens }} token（粗估）{{
          storyContextDebug.assembly.contextWindowTokens
            ? ` / 窗口 ${storyContextDebug.assembly.contextWindowTokens}`
            : ' / 未配置上下文窗口'
        }}{{ storyContextDebug.assembly.overBudget ? ' ⚠ 超出' : '' }}
长期总览归档 {{ storyContextDebug.assembly.archiveIds.length }} 条 · 常驻摘要片段 {{
          storyContextDebug.assembly.summarySegmentIds.length
        }} 条
缺摘要回合: {{ storyContextDebug.assembly.missingSummaryTurnKeys.join('、') || '无' }}
实际输出预留: {{
          storyContextDebug.assembly.outputReservedTokens ?? '未记录（旧诊断）'
        }} token（请求参数预留，非 provider usage）</pre>
      <template v-if="storyContextDebug.assembly?.budgetCategories">
        <p class="debug-budget-hint">
          输入 token 均为字符数 / 1.5 的粗估，不是 provider
          计数。分类含结构标签与分隔符；输出项为实际请求预留，字符数不适用。
        </p>
        <table class="debug-budget-table" aria-label="Story 完整预算分类">
          <thead>
            <tr>
              <th>分类</th>
              <th>字符数</th>
              <th>粗估 token / 预留</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="(label, category) in BUDGET_LABELS" :key="category">
              <th>{{ label }}（{{ category }}）</th>
              <td>
                {{
                  category === 'outputReserve'
                    ? '—'
                    : storyContextDebug.assembly.budgetCategories[category].chars
                }}
              </td>
              <td>
                {{
                  category === 'outputReserve'
                    ? (storyContextDebug.assembly.outputReservedTokens ?? '未记录')
                    : storyContextDebug.assembly.budgetCategories[category].estimatedTokens
                }}
              </td>
            </tr>
          </tbody>
        </table>
      </template>
      <template v-if="storyContextDebug.assembly?.budgetRemovals?.length">
        <h5 class="debug-sub-h">预算移除（逐项定位）</h5>
        <p class="debug-budget-hint">
          资料在 EJS 前按模板原文估算；不是实际渲染后 token。原文与常驻摘要不裁剪。
        </p>
        <ul class="debug-decision-list" aria-label="预算移除原因">
          <li
            v-for="item in storyContextDebug.assembly.budgetRemovals"
            :key="`${item.category}:${item.key}`"
          >
            {{ item.key }} · {{ BUDGET_LABELS[item.category] }} · {{ item.chars }} 字符 / 约
            {{ item.estimatedTokens }} token：{{ item.reason }}
          </li>
        </ul>
      </template>
      <p v-else-if="storyContextDebug.assembly?.budgetRemovals">预算移除：无</p>
      <template v-if="storyContextDebug.lore">
        <h5 class="debug-sub-h">资料选择（{{ loreStatusLabel(storyContextDebug.lore) }}）</h5>
        <pre>
当前区域: {{ storyContextDebug.lore.regionPath.join(' / ') || '—' }}（快照 {{
            storyContextDebug.lore.regionSnapshotKey || '—'
          }}）
固定 {{ storyContextDebug.lore.fixedKeys.length }} · 区域 {{
            storyContextDebug.lore.regionKeys.length
          }} · 必选 {{ storyContextDebug.lore.requiredKeys.length }} · 候选 {{
            storyContextDebug.lore.candidateKeys.length
          }}
选中: {{ storyContextDebug.lore.selectedKeys.join('、') || '无' }}
补充: {{ storyContextDebug.lore.supplementKeys.join('、') || '无' }}
依赖展开: {{ storyContextDebug.lore.dependencyKeys.join('、') || '无'
          }}{{
            storyContextDebug.lore.blockedDependencyKeys.length
              ? `\n依赖不可读（已拦下）: ${storyContextDebug.lore.blockedDependencyKeys.join('、')}`
              : ''
          }}{{
            storyContextDebug.lore.rejectedRefs.length
              ? `\n越界引用（未生效）: ${storyContextDebug.lore.rejectedRefs.join('、')}`
              : ''
          }}{{
            storyContextDebug.lore.reason ? `\n理由: ${storyContextDebug.lore.reason}` : ''
          }}</pre>
        <ul
          v-if="storyContextDebug.lore.decisions?.length"
          class="debug-decision-list"
          aria-label="资料逐条选择与排除原因"
        >
          <li
            v-for="decision in storyContextDebug.lore.decisions"
            :key="`${decision.key}:${decision.reason}`"
          >
            {{ decision.key }} · {{ decision.outcome === 'selected' ? '选中' : '排除'
            }}{{ decision.zone ? ` · 第 ${decision.zone} 区` : '' }}：{{
              loreDecisionReason(decision.reason)
            }}
          </li>
        </ul>
      </template>
      <template v-if="storyContextDebug.recall">
        <h5 class="debug-sub-h">记忆召回（{{ recallStatusLabel(storyContextDebug.recall) }}）</h5>
        <pre>
模式 {{ storyContextDebug.recall.mode }} · 候选 {{ storyContextDebug.recall.candidateCount
          }}{{
            storyContextDebug.recall.expansion
              ? ` · 选中 ${storyContextDebug.recall.expansion.selectedRefs.join('、') || '无'} · 原文 ${storyContextDebug.recall.expansion.rawMode} ${storyContextDebug.recall.expansion.rawChars} 字 / 召回块 ${storyContextDebug.recall.expansion.chars} 字`
              : ''
          }}{{ storyContextDebug.recall.error ? `\n失败: ${storyContextDebug.recall.error}` : ''
          }}{{
            storyContextDebug.recall.notices.length
              ? `\n降级: ${storyContextDebug.recall.notices.join('；')}`
              : ''
          }}</pre>
      </template>
      <ul
        v-if="storyContextDebug.recall?.expansion?.paragraphRanges?.length"
        class="debug-decision-list"
        aria-label="召回原文段落定位"
      >
        <li
          v-for="(range, index) in storyContextDebug.recall.expansion.paragraphRanges"
          :key="index"
        >
          {{ range.ref }} · {{ range.turnKey }} · 段落 {{ range.start + 1 }}–{{ range.end + 1 }}：{{
            range.omitted ? '预算省略（未展示）' : '已展示原文'
          }}
        </li>
      </ul>
      <pre v-if="storyContextDebug.backfill">
摘要补建: 成功 {{ storyContextDebug.backfill.turnKeys.length }} · 失败 {{
          storyContextDebug.backfill.failedTurnKeys.length
        }}</pre>
      <pre v-if="storyContextDebug.repetition?.length">
延续事件复读率: {{
          storyContextDebug.repetition
            .map((r) => `${r.eventName} ${Math.round(r.ratio * 100)}%`)
            .join(' · ')
        }}</pre>
    </div>

    <!-- Agent 调用日志 -->
    <div class="debug-section">
      <div class="debug-agent-title-row">
        <h4>Agent 调用历史 ({{ game.agentLogHistory.length }}/10 回合)</h4>
        <select
          v-if="game.agentLogHistory.length"
          v-model="selectedTurnId"
          class="debug-turn-select"
          aria-label="选择调试历史回合"
        >
          <option
            v-for="turn in [...game.agentLogHistory].reverse()"
            :key="turn.id"
            :value="turn.id"
          >
            第 {{ turn.turn }} 回合 · {{ turn.status }} · {{ turn.entries.length }} 次调用
          </option>
        </select>
      </div>
      <div v-if="displayedAgentLog.length === 0" class="debug-empty">
        暂无日志（等待下一轮管线触发）
      </div>
      <div v-else class="debug-token-summary">
        所选回合汇总（含记忆召回 · {{ tokenSummary.count }} 次调用）: 命中
        <strong>{{ tokenSummary.hit }}</strong> / 未命中 <strong>{{ tokenSummary.miss }}</strong> /
        输出 <strong>{{ tokenSummary.completion }}</strong>
      </div>
      <div
        v-for="entry in displayedAgentLog"
        :key="entry.invocationId"
        class="debug-agent-entry"
        :class="{ 'has-error': entry.error }"
      >
        <div class="debug-agent-head">
          <span class="debug-agent-label">{{ entry.label }}</span>
          <span class="debug-agent-model">{{ entry.model || '无模型' }}</span>
          <span v-if="entry.error" class="debug-agent-err">{{ entry.error }}</span>
          <span v-else-if="entry.providerUsage" class="debug-agent-ok">
            缓存读取 {{ entry.providerUsage.cacheReadTokens ?? '渠道未提供' }} / 写入
            {{ entry.providerUsage.cacheWriteTokens ?? '渠道未提供' }} / 普通输入
            {{ entry.providerUsage.cacheMissTokens ?? '渠道未提供' }} / 总输入
            {{ entry.providerUsage.inputTokens ?? '渠道未提供' }} / 输出
            {{ entry.providerUsage.outputTokens ?? '渠道未提供' }} · {{ entry.duration }}ms
          </span>
          <span v-else class="debug-agent-ok"
            >命中 {{ entry.cacheHitTokens ?? 0 }} / 未命中 {{ entry.cacheMissTokens ?? 0 }} / 输出
            {{ entry.completionTokens ?? 0 }} · {{ entry.duration }}ms</span
          >
        </div>
        <div v-if="entry.promptSessionRevision" class="debug-agent-meta">
          Delta revision {{ entry.promptSessionRevision }} · 重基线
          {{ entry.promptRebased ? `是（${entry.promptRebaseReason ?? '未注明原因'}）` : '否' }}
        </div>
        <div v-if="entry.finishReason" class="debug-agent-meta">
          结束原因 {{ entry.finishReason }}
        </div>
        <div
          v-if="entry.outputWarnings?.length"
          class="debug-agent-meta"
          data-testid="output-warnings"
        >
          已忽略 {{ entry.outputWarnings.length }} 项
          <ul class="debug-output-warnings">
            <li v-for="(warning, wIndex) in entry.outputWarnings" :key="wIndex">
              {{ warning }}
            </li>
          </ul>
        </div>
        <template
          v-for="(dc, dcIndex) in directCacheViewOf(entry)"
          :key="`${entry.invocationId}:direct-cache:${dcIndex}`"
        >
          <div class="debug-agent-meta" data-testid="direct-cache-summary">
            缓存直出记账 · 本楼{{ dc.rebased ? '重建基线' : '沿用会话' }} · 请求
            {{ dc.requestChars }} 字符（估算约 {{ dc.requestTokens }} token）· 基线
            {{ dc.baselineChars }} 字符 · {{ dc.growthSummary }}
          </div>
          <details class="debug-agent-details">
            <summary>
              本楼分区（{{ dc.rows.length }} 行）· 不留存尾部 {{ dc.tailChars }} 字符
            </summary>
            <p class="debug-budget-hint">
              字符数为引擎估算口径；token 为字符数 / 1.5 向上取整的估算，不是渠道用量。
            </p>
            <div class="debug-dc-scroll">
              <table class="debug-budget-table" aria-label="缓存直出本楼分区">
                <thead>
                  <tr>
                    <th>分区</th>
                    <th>动作</th>
                    <th>字符数</th>
                    <th>估算 token</th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="row in dc.rows" :key="`${row.kind}:${row.key}`">
                    <th>{{ row.key }}</th>
                    <td>{{ row.actionLabel }}</td>
                    <td>{{ row.chars }}</td>
                    <td>{{ row.estimatedTokens }}</td>
                  </tr>
                  <tr v-if="dc.rows.length === 0">
                    <td colspan="4" class="debug-empty-sub">本楼未发送任何分区</td>
                  </tr>
                  <tr>
                    <th>不留存的本轮尾部（召回、骰池、尾部指令、战斗与资源现值、输出格式提醒）</th>
                    <td>—</td>
                    <td>{{ dc.tailChars }}</td>
                    <td>{{ dc.tailTokens }}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </details>
        </template>
        <details class="debug-agent-details">
          <summary>请求 ({{ entry.messages.length }} 条消息) / 响应</summary>
          <div class="debug-section-split">
            <div class="debug-half">
              <h5>请求</h5>
              <div v-for="(m, i) in entry.messages" :key="i" class="debug-msg">
                <span class="debug-role">{{ m.role }}</span>
                <span v-if="m.prefix" class="debug-prefix-badge">prefix 续写</span>
                <pre>{{ nsfw(m.content) }}</pre>
                <template v-if="m.reasoning_content">
                  <h6 class="debug-reasoning-h">思维链前缀注入 (reasoning_content)</h6>
                  <pre class="debug-reasoning-pre">{{ m.reasoning_content }}</pre>
                </template>
              </div>
              <div v-if="entry.messages.length === 0" class="debug-empty-sub">
                消息未捕获（流式模式下请求由编排器内部构造）
              </div>
            </div>
            <div class="debug-half">
              <h5>响应 @ {{ entry.baseUrl || '—' }}</h5>
              <pre>{{ entry.rawResponse || '（空响应）' }}</pre>
              <template v-if="entry.reasoning">
                <h6 class="debug-reasoning-h">思维链</h6>
                <pre class="debug-reasoning-pre">{{ entry.reasoning }}</pre>
              </template>
              <template v-if="entry.toolCalls?.length">
                <h6 class="debug-reasoning-h">工具调用 ({{ entry.toolCalls.length }})</h6>
                <details
                  v-for="(tool, index) in entry.toolCalls"
                  :key="`${tool.name}-${index}`"
                  class="debug-tool-call"
                >
                  <summary>{{ tool.name }}</summary>
                  <pre>参数: {{ formatJson(tool.arguments) }}</pre>
                  <pre>结果: {{ formatJson(tool.result) }}</pre>
                </details>
              </template>
              <template v-if="entry.providerRounds?.length">
                <h6 class="debug-reasoning-h">Provider 往返 ({{ entry.providerRounds.length }})</h6>
                <pre class="debug-provider-rounds">{{ formatJson(entry.providerRounds) }}</pre>
              </template>
            </div>
          </div>
        </details>
      </div>
    </div>
  </div>
</template>

<style scoped>
.debug-budget-hint {
  color: var(--theme-text-muted);
  font-size: 0.75rem;
}
.debug-budget-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 0.75rem;
}
.debug-budget-table th,
.debug-budget-table td {
  text-align: left;
  padding: var(--theme-spacing-sm);
  border-bottom: 1px solid var(--theme-card-border);
}
.debug-decision-list {
  padding-left: var(--theme-spacing-lg);
  font-size: 0.75rem;
  overflow-wrap: anywhere;
}
.debug-decision-list li {
  margin-bottom: var(--theme-spacing-xs);
}
.debug-panel {
  display: flex;
  flex-direction: column;
  gap: 16px;
  max-height: 70vh;
  overflow-y: auto;
  min-height: 300px;
}
.debug-actions {
  display: flex;
  gap: 8px;
}
.debug-agent-title-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--theme-spacing-sm, 8px);
  flex-wrap: wrap;
}
.debug-agent-title-row h4 {
  margin: 0;
}
.debug-turn-select {
  min-width: 220px;
  padding: var(--theme-spacing-xs) var(--theme-spacing-sm);
  border: 1px solid var(--theme-card-border);
  border-radius: var(--theme-radius-sm, 4px);
  background: var(--theme-surface-muted);
  color: var(--theme-text-primary);
  font: inherit;
}
.debug-agent-meta {
  margin-top: var(--theme-spacing-xs);
  color: var(--theme-text-secondary);
  font-size: 0.75rem;
}
/* 已忽略项：模型原文路径 + 原因，逐条一行 */
.debug-output-warnings {
  margin: var(--theme-spacing-xs) 0 0;
  padding-left: var(--theme-spacing-md);
  overflow-wrap: anywhere;
}
/* 缓存直出分区表：至多 30+1 行，限高内滚，不把面板撑长 */
.debug-dc-scroll {
  max-height: 240px;
  overflow: auto;
}
.debug-provider-rounds {
  max-height: 60vh;
  overflow: auto;
}
.debug-btn {
  padding: 6px 14px;
  border: 1px solid var(--theme-card-border);
  border-radius: var(--theme-radius-sm, 4px);
  background: var(--theme-surface-muted);
  color: var(--theme-text-primary);
  font-size: 0.8125rem;
  cursor: pointer;
  font-family: inherit;
}
.debug-btn:hover {
  background: var(--theme-card-bg);
}
.debug-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}
.debug-btn-sm {
  padding: 2px 8px;
  font-size: 0.6875rem;
}
.debug-section {
  border-bottom: 1px solid var(--theme-card-border);
  padding-bottom: 12px;
}
/* 随机事件表：一屏能扫完的密度，宽了就自己横滚（不许把面板撑破） */
.debug-re-meta {
  font-weight: 400;
  color: var(--theme-text-muted);
  font-size: 0.6875rem;
  margin-left: 6px;
}
.debug-re-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 0.6875rem;
  color: var(--theme-text-secondary);
}
.debug-re-table th {
  text-align: left;
  font-weight: 600;
  color: var(--theme-text-muted);
  padding: 2px 6px 4px 0;
  border-bottom: 1px solid var(--theme-card-border);
}
.debug-re-table td {
  padding: 3px 6px 3px 0;
  vertical-align: middle;
}
.debug-re-pill {
  display: inline-block;
  margin-left: 4px;
  padding: 0 5px;
  border-radius: 8px;
  font-size: 0.5625rem;
  background: color-mix(in srgb, var(--theme-primary) 18%, transparent);
  color: var(--theme-primary);
}
.debug-re-dim {
  margin-left: 4px;
  color: var(--theme-text-muted);
}
.debug-section h4 {
  font-size: 0.8125rem;
  font-weight: 600;
  margin: 0 0 8px;
  color: var(--theme-text-secondary);
}
.debug-section pre {
  font-size: 0.75rem;
  color: var(--theme-text-muted);
  white-space: pre-wrap;
  margin: 0;
  font-family: 'Consolas', 'Courier New', monospace;
}
.debug-empty {
  font-size: 0.75rem;
  color: var(--theme-text-muted);
  font-style: italic;
}
/* 降级/失效态：跟正常诊断行拉开色差，扫一眼就能看见 */
.debug-warn {
  color: color-mix(in srgb, var(--theme-error) 80%, var(--theme-text-primary)) !important;
}
.debug-sub-h {
  font-size: 0.6875rem;
  font-weight: 600;
  margin: 8px 0 4px;
  color: var(--theme-text-muted);
}
.debug-uilog {
  font-size: 0.625rem;
  max-height: 220px;
  overflow: auto;
  background: var(--theme-card-bg);
  padding: 4px 6px;
  border-radius: 3px;
  margin-top: 4px;
}
.debug-token-summary {
  font-size: 0.72rem;
  color: var(--theme-text-secondary);
  padding: 4px 8px;
  margin-bottom: 6px;
  background: color-mix(in srgb, var(--theme-primary) 6%, var(--theme-surface-muted));
  border-radius: var(--theme-radius-sm, 4px);
}
.debug-token-summary strong {
  color: var(--theme-primary);
  font-weight: 700;
}
.debug-empty-sub {
  font-size: 0.6875rem;
  color: var(--theme-text-muted);
  font-style: italic;
}

/* Agent entry */
.debug-agent-entry {
  background: var(--theme-surface-muted);
  border-radius: var(--theme-radius-sm, 4px);
  padding: 8px 10px;
  margin-bottom: 6px;
}
.debug-agent-entry.has-error {
  border: 1px solid color-mix(in srgb, var(--theme-error) 55%, var(--theme-card-border));
}
.debug-agent-head {
  display: flex;
  align-items: center;
  gap: 10px;
  font-size: 0.75rem;
}
.debug-agent-label {
  font-weight: 600;
  color: var(--theme-text-primary);
}
.debug-agent-model {
  color: var(--theme-text-muted);
  font-family: 'Consolas', monospace;
}
.debug-agent-err {
  color: #e74c3c;
  font-size: 0.6875rem;
}
.debug-agent-ok {
  color: #27ae60;
  font-size: 0.6875rem;
}
.debug-agent-details {
  margin-top: 6px;
}
.debug-agent-details summary {
  cursor: pointer;
  font-size: 0.6875rem;
  color: var(--theme-text-muted);
}
.debug-section-split {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 10px;
  margin-top: 6px;
}
.debug-half h5 {
  font-size: 0.6875rem;
  margin: 0 0 4px;
  color: var(--theme-text-muted);
}
.debug-half pre {
  font-size: 0.625rem;
  max-height: 60vh;
  overflow: auto;
  background: var(--theme-card-bg);
  padding: 4px 6px;
  border-radius: 3px;
}
.debug-msg {
  margin-bottom: 4px;
}
.debug-role {
  display: inline-block;
  font-size: 0.5625rem;
  font-weight: 600;
  text-transform: uppercase;
  color: var(--theme-primary);
  margin-bottom: 2px;
}
.debug-prefix-badge {
  display: inline-block;
  margin-left: 6px;
  padding: 0 4px;
  font-size: 0.5625rem;
  font-weight: 600;
  border-radius: 3px;
  color: #b06ab3;
  border: 1px solid currentColor;
}
.debug-reasoning-h {
  font-size: 0.625rem;
  margin: 6px 0 2px;
  color: #b06ab3;
}
.debug-reasoning-pre {
  font-size: 0.625rem;
  max-height: 60vh;
  overflow: auto;
  background: var(--theme-card-bg);
  padding: 4px 6px;
  border-radius: 3px;
  white-space: pre-wrap;
  color: var(--theme-text-muted);
}
.debug-tool-call {
  margin-top: var(--theme-spacing-xs);
  padding: var(--theme-spacing-xs) calc(var(--theme-spacing-md) / 2);
  border: 1px solid var(--theme-card-border);
  border-radius: 3px;
  background: var(--theme-card-bg);
}
.debug-tool-call summary {
  cursor: pointer;
  color: var(--theme-text-secondary);
  font-size: 0.625rem;
}
.debug-tool-call pre {
  margin: 4px 0 0;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  max-height: 60vh;
  overflow: auto;
}
</style>
