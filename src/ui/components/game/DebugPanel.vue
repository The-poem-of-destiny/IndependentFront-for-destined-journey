<script setup lang="ts">
import { computed, onScopeDispose, ref, watch } from 'vue';
import { useNsfwText } from '../../composables/useNsfwText';
import { useSettingsStore } from '../../stores/settings-store';
import { useUIStore } from '../../stores/ui-store';
import { getRandomEventPack } from '@engine/random-events/random-event-runtime';
import { armRandomEventForced } from '@engine/random-events/random-event-scheduler';
import { FloorStore } from '@engine/turn/floor-store';
import { row as fields } from '@engine/turn/actions/shared';
import { useFloorUI, useFloorRecord } from '@ui/lib/floor-ui';
import { useFloorPlot } from '@ui/lib/floor-plot';
import { floorEventContext } from '@ui/lib/floor-events';
import TurnInspector from './TurnInspector.vue';
import {
  buildRandomEventDebugRows,
  formatDailyProbability,
  formatEventWeight,
} from './random-event-debug';
import { buildPlotThreadDebugInfo, plotThreadGateReasonLabel } from './plot-thread-debug';

const nsfw = useNsfwText();
const settings = useSettingsStore();
const ui = useUIStore();
const floor = useFloorUI();
const enabled = computed(() => settings.settings.developerMode);
const history = computed(() => floor?.view?.history ?? []);
const selectedTurnId = ref('');

watch(
  [() => floor?.saveId, () => floor?.floorId, enabled],
  () => {
    selectedTurnId.value = enabled.value ? (floor?.floorId ?? '') : '';
  },
  { immediate: true },
);

const { record: selectedTurn, failed } = useFloorRecord(floor, () =>
  enabled.value ? selectedTurnId.value : '',
);

const trace = computed(() => fields(selectedTurn.value?.data.runtime.sources));
function count(value: unknown) {
  return Array.isArray(value) ? value.length : '—';
}

// 事件候选和剧情预览始终使用当前楼。与下一轮实际注入共用时间、地点、可用性和权重。
const eventFrequency = computed(() => settings.settings.randomEventsFrequency);
const eventsEnabled = computed(() => settings.settings.randomEventsEnabled);
const arming = ref('');
const eventContext = computed(() => floor?.active && floorEventContext(floor.active));
const currentGameDay = computed(() => eventContext.value?.day);
const eventDefs = () => getRandomEventPack().defs;
const eventRows = computed(() => {
  const source = eventContext.value;
  return source
    ? buildRandomEventDebugRows(eventDefs(), source.flags, source.ctx, eventFrequency.value)
    : [];
});

async function armEvent(name: string) {
  if (!enabled.value || !eventsEnabled.value || arming.value || !floor || floor.blocked) return;
  const source = eventContext.value;
  const def = eventDefs().find((d) => d.name === name);
  if (!def || !source || !eventRows.value.some((r) => r.name === name)) {
    ui.toast('当前楼层没有这个候选事件', 'error');
    return;
  }
  arming.value = name;
  try {
    const flags = armRandomEventForced(def, source.flags, source.ctx, {
      currentDay: source.day,
      saveSeed: floor.saveId,
    });
    if (!flags) {
      ui.toast('事件已在强制候选池中', 'info');
      return;
    }
    await floor.edit('强制触发事件 · ' + name, ({ meta }) => {
      meta.randomEvents = flags;
    });
    ui.toast('已强制入池，下回合注入正文 · ' + name, 'success');
  } catch (error) {
    ui.toast(error instanceof Error ? error.message : '入池失败', 'error');
  } finally {
    arming.value = '';
  }
}

const plot = useFloorPlot();
const threadInfo = computed(() => {
  const data = plot.value;
  if (!data?.time) return;
  const actions = floor?.active?.data.runtime.localActions;
  return buildPlotThreadDebugInfo({
    flags: data.flags,
    mode: data.mode === 'main' || data.mode === 'side' ? data.mode : 'off',
    saveId: data.saveId,
    totalTurns: history.value.filter((t) => t.kind === 'story').length,
    currentTime: data.time,
    combatActive: Array.isArray(actions) && actions.some((a) => fields(a).attack === true),
    outlineTitle: data.outline?.title,
    chapterTitles: data.outline?.chapters?.map((c) => c.title),
    plotEvents: data.events,
  });
});

const exporting = ref(false);
const preview = ref('');
watch([() => floor?.saveId, () => floor?.view?.head.revision, enabled], () => {
  preview.value = '';
});
let disposed = false;
onScopeDispose(() => {
  disposed = true;
});

async function copyReport(text: string) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    document.body.appendChild(ta);
    try {
      ta.select();
      if (!document.execCommand('copy')) throw new Error('复制失败');
    } finally {
      ta.remove();
    }
  }
}

async function exportReport(action: 'copy' | 'download' | 'preview') {
  if (!enabled.value || exporting.value || !floor?.view || floor.blocked) return;
  const { saveId, view } = floor;
  exporting.value = true;
  const store = new FloorStore();
  try {
    // 与回合记录使用相同的白名单。模型输入、私有包、连接参数和剧情都不进入剪贴板和下载。
    const report = await store.diagnostics(saveId, view.head);
    if (
      disposed ||
      !enabled.value ||
      floor.saveId !== saveId ||
      floor.floorId !== view.head.headId ||
      floor.view?.head.revision !== view.head.revision
    )
      return;
    const text = JSON.stringify(report, null, 2);
    if (action === 'preview') {
      preview.value = text;
      return;
    }
    if (action === 'copy') {
      await copyReport(text);
      ui.toast('已复制脱敏统计', 'success');
      return;
    }
    const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    const a = document.createElement('a');
    try {
      a.href = url;
      a.download = 'pod-if-diagnostics-' + Date.now() + '.json';
      document.body.appendChild(a);
      a.click();
    } finally {
      a.remove();
      URL.revokeObjectURL(url);
    }
  } catch {
    if (!disposed) ui.toast('未能导出脱敏统计，请检查存档状态和浏览器权限。', 'error');
  } finally {
    store.close();
    exporting.value = false;
  }
}
</script>

<template>
  <div v-if="enabled" class="debug-panel">
    <div class="debug-actions">
      <button
        class="debug-btn"
        :disabled="exporting || !floor?.view || floor.blocked"
        :aria-expanded="!!preview"
        @click="preview ? (preview = '') : exportReport('preview')"
      >
        {{ preview ? '收起预览' : '预览 JSON' }}
      </button>
      <button
        class="debug-btn"
        :disabled="exporting || !floor?.view || floor.blocked"
        @click="exportReport('download')"
      >
        导出 JSON
      </button>
      <button
        class="debug-btn"
        :disabled="exporting || !floor?.view || floor.blocked"
        @click="exportReport('copy')"
      >
        复制到剪贴板
      </button>
    </div>
    <div class="debug-empty">
      仅导出当前分支的用量、耗时、数量和大小等脱敏统计，不含剧情、变量值、提示词或连接信息。
    </div>
    <pre v-if="preview" class="debug-report" tabindex="0">{{ preview }}</pre>
    <div class="debug-section">
      <h4>当前存档</h4>
      <pre v-if="floor?.active"
        >{{ nsfw(String(floor.notes.name || floor.creation?.name || '未命名')) }} · 第 {{
          history.length - 1
        }} 楼 · {{ floor.saveId }}</pre>
      <div v-else class="debug-empty">无活跃存档</div>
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
      <div v-if="!eventDefs().length" class="debug-empty">未装载事件包</div>
      <div v-else-if="!eventContext" class="debug-empty">当前楼没有可用的游戏时间</div>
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
                :disabled="arming.length > 0 || !eventsEnabled || floor?.blocked"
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
      <div v-if="!threadInfo" class="debug-empty">当前楼没有可用的游戏时间</div>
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
          >{{ threadInfo.gate.allowed ? '将放行' : '未放行' }} — {{
            plotThreadGateReasonLabel(threadInfo)
          }}</pre>
      </template>
    </div>

    <div class="debug-section">
      <div class="debug-agent-title-row">
        <h4>回合记录（{{ history.length }} 楼）</h4>
        <select
          v-if="history.length"
          v-model="selectedTurnId"
          class="debug-turn-select"
          aria-label="选择调试历史回合"
        >
          <option v-for="(turn, i) in [...history].reverse()" :key="turn.id" :value="turn.id">
            第 {{ history.length - i - 1 }} 楼 ·
            {{ turn.kind === 'opening' ? '开场' : turn.kind === 'local' ? '本地操作' : '剧情' }}
          </option>
        </select>
      </div>
      <template v-if="selectedTurn">
        <h5 class="debug-sub-h">世界书 EJS</h5>
        <pre v-if="selectedTurn.data.runtime.sources">
QuickJS 隔离求值 · 激活 {{ count(trace.active) }} · 读取 {{ count(trace.reads) }} · 写入 {{
            count(trace.writes)
          }} · 随机 {{ count(trace.random) }}</pre>
        <p v-else class="debug-empty">本楼未记录模板求值。</p>
        <TurnInspector
          :floor="selectedTurn.data"
          panel="记录"
          embedded
          :historical="selectedTurn.id !== floor?.floorId"
        />
      </template>
      <div v-else-if="failed" class="debug-warn" role="alert">未能读取所选楼层</div>
      <div v-else-if="history.length" class="debug-empty">正在读取所选楼层…</div>
    </div>
  </div>
</template>

<style scoped>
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
  flex-wrap: wrap;
  gap: 8px;
}
.debug-report {
  max-height: 38vh;
  flex: none;
  overflow: auto;
  font-size: 0.75rem;
  color: var(--theme-text-secondary);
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
  flex: none;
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
  overflow-wrap: anywhere;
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
</style>
