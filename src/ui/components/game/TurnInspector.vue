<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from 'vue';
import { isProtectedContentInstalled, subscribePackRuntime } from '@engine/content/pack-runtime';
import type { FloorData } from '@engine/turn/floor-store';
import { row, visible, type Row } from '@engine/turn/actions/shared';
import { useSettingsStore } from '@ui/stores/settings-store';
import { useNsfwText } from '@ui/composables/useNsfwText';
import { useFloorUI } from '@ui/lib/floor-ui';
import AppButton from '../shared/AppButton.vue';

const props = withDefaults(
  defineProps<{
    floor: FloorData;
    panel: '记录';
    busy?: boolean;
    embedded?: boolean;
    historical?: boolean;
  }>(),
  { busy: false },
);
const emit = defineEmits<{ report: [] }>();
const settings = useSettingsStore();
const live = useFloorUI();
const filter = useNsfwText();
const people = computed(() => visible(props.floor.stat.关系列表));
const runtime = computed(() => props.floor.runtime);
const metric = computed(() => row(runtime.value.metrics));
const usage = computed(() => row(metric.value.usage));
const request = computed(() => row(runtime.value.request));
const trace = computed(() => row(runtime.value.sources));
function list(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}
function show(value: unknown): string {
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  if (typeof value === 'boolean') return value ? '是' : '否';
  if (typeof value === 'string') return filter(value) || '—';
  return '—';
}
function json(value: unknown) {
  return filter(JSON.stringify(value, null, 2)) || '—';
}

const changes = computed(() => list(runtime.value.changes).map(row));
const warnings = computed(() => list(runtime.value.warnings));
const packProtected = ref(isProtectedContentInstalled());
const unsubscribePack = subscribePackRuntime(() => {
  packProtected.value = isProtectedContentInstalled();
});
onUnmounted(() => unsubscribePack());
const protectedPreset = computed(
  () => packProtected.value || row(runtime.value.presetSnapshot).protected === true,
);
const messages = computed(() =>
  protectedPreset.value ? [] : list(request.value.messages).map(row),
);
const selected = ref(0);
const source = computed(() => row(list(trace.value.sources)[selected.value]));

// 玩家只读可见的角色、资源和财物变化。整条记录的加入或移除不会把嵌套对象原样摊开。
function summary(change: Row) {
  const { path, before, after } = change;
  if (typeof path !== 'string' || !path.startsWith('/')) return;
  const parts = path
    .slice(1)
    .split('/')
    .map((k) => k.replace(/~1/g, '/').replace(/~0/g, '~'));
  let owner = row(props.floor.stat.主角);
  const field = parts[0];
  const global =
    (field === '命运点数' && parts.length === 1) ||
    (field === '世界' && parts.length === 2 && ['时间', '地点', '天气'].includes(parts[1]));
  if (field === '关系列表') {
    const person = people.value.find((p) => p.name === parts[1]);
    if (!person) return;
    owner = person.item;
  } else if (field !== '主角' && !global) return;
  const detail = parts.slice(field === '主角' ? 1 : 2);
  const [key, name] = detail;
  const label = filter(parts.join(' · '));
  if (['背包', '装备', '资产', '技能', '状态效果'].includes(key)) {
    if (detail.length !== 2 && !(detail.length === 3 && detail[2] === '数量')) return;
    const present = visible(owner[key]).some((item) => item.name === name);
    const removed =
      detail.length === 2 && after === undefined && visible({ [name]: before }).length === 1;
    if (!present && !removed) return;
    if (row(before)._隐藏 || row(after)._隐藏) return;
    if (detail.length === 2) {
      const describe = (value: unknown) => {
        if (value === undefined) return '无';
        if (key === '背包') return '× ' + show(row(value).数量);
        return '持有';
      };
      return { label, text: describe(before) + ' → ' + describe(after) };
    }
  } else if (
    !global &&
    !(
      detail.length === 1 &&
      ['好感度', '命定契约', '在场', '金钱', '累计经验值', '等级', '属性点'].includes(key)
    ) &&
    !(detail.length === 2 && key === '属性') &&
    !(['生命值', '体力值', '法力值'].includes(key) && name === '当前' && detail.length === 2)
  )
    return;
  return { label, text: show(before) + ' → ' + show(after) };
}
const visibleChanges = computed(() =>
  changes.value.flatMap((change) => {
    const line = summary(change);
    return line ? [{ ...line, path: change.path as string }] : [];
  }),
);

const diagnostics = computed(() => [
  ['生成方式', runtime.value.generationMode === 'direct_cached' ? '缓存直出' : '直出'],
  [
    '回复方式',
    runtime.value.correction
      ? '本地修正'
      : request.value.stream === false
        ? '整段回复'
        : '流式回复',
  ],
  ['本机复用历史楼数', show(trace.value.cachedHistory)],
  ['渠道缓存策略', show(row(request.value.cache).policy)],
  [
    '主请求 / 后台请求',
    show(metric.value.mainRequests) + ' / ' + show(metric.value.backgroundRequests),
  ],
  [
    '首字 / 总时长（毫秒）',
    show(metric.value.firstTokenMs) + ' / ' + show(metric.value.durationMs),
  ],
  ['结束原因', show(metric.value.finishReason)],
  ['响应模型', show(metric.value.modelVersion ?? metric.value.model)],
  ['响应编号', show(metric.value.responseId)],
  ['工具调用次数', show(metric.value.toolCalls)],
  [
    '工具返回文本兜底',
    metric.value.toolFallback === true ? '是' : metric.value.toolFallback === false ? '否' : '—',
  ],
  ['输入 / 输出 token', show(usage.value.inputTokens) + ' / ' + show(usage.value.outputTokens)],
  ['总 token', show(usage.value.totalTokens)],
  ['推理 token', show(usage.value.reasoningTokens)],
  [
    '缓存读取 / 写入',
    show(usage.value.cacheReadTokens) + ' / ' + show(usage.value.cacheWriteTokens),
  ],
  ['预估输入 token', show(trace.value.estimatedTokens)],
  ['已裁剪历史消息', show(trace.value.omittedMessages)],
  ['预设', show(trace.value.preset)],
  ['随机种子', show(trace.value.seed)],
]);
const sections = computed(() =>
  [
    ['生成质量与摘要', runtime.value.kind === 'local' ? undefined : runtime.value.report],
    ['请求用量明细', metric.value.requests],
    ['原始回复', props.floor.raw],
    ['修正前原文', runtime.value.originalRaw],
    ['本轮赠礼', runtime.value.gift],
    ['变量操作', props.floor.operations],
    ['逐项 Schema 转换', runtime.value.conversions],
    ['自动化结果', runtime.value.automation],
    ['完整变化', runtime.value.changes],
    ['结算警告', warnings.value.length ? warnings.value : undefined],
    ['模型输入', messages.value.length ? messages.value : undefined],
    ['工具调用约定', protectedPreset.value ? undefined : request.value.outputTool],
    ['预设版本、开关与偏好', protectedPreset.value ? undefined : runtime.value.presetSnapshot],
    ['历史摘要与输入筛选', trace.value.filters],
    ['请求采样', sampling(request.value.sampling)],
    ['渠道消息分组与请求摘要', request.value.wire],
    ['实际采样', sampling(metric.value.sampling ?? row(request.value.wire).sampling)],
    ['世界书激活', trace.value.active],
    ['持续激活至消息序号', trace.value.sticky],
    ['上下文与裁剪', trace.value.budget],
    ['因预算裁剪的历史消息', trace.value.omittedHistory],
    ['模板读取', trace.value.reads],
    ['模板写入', trace.value.writes],
    ['随机记录', trace.value.random],
  ].filter((pair): pair is [string, unknown] => pair[1] !== undefined),
);
const expanded = ref('');
// 历史采样对象可能还带连接标识和扩展字段，只展示新引擎支持的采样参数。
function sampling(value: unknown) {
  if (!value) return;
  const keys = [
    'temperature',
    'topP',
    'topK',
    'frequencyPenalty',
    'presencePenalty',
    'maxTokens',
    'reasoningEffort',
  ];
  return Object.fromEntries(Object.entries(row(value)).filter(([key]) => keys.includes(key)));
}
watch([() => props.floor, () => props.panel, () => settings.settings.developerMode], () => {
  expanded.value = '';
  selected.value = 0;
});
</script>

<template>
  <section class="inspector" aria-label="本楼记录">
    <h3>
      {{
        runtime.kind === 'opening' ? '开场记录' : runtime.kind === 'local' ? '本地操作' : '本楼变化'
      }}
    </h3>
    <p v-if="!visibleChanges.length">
      {{
        Array.isArray(runtime.changes) ? '本楼没有可见的数值或物品变化。' : '本楼未记录变化明细。'
      }}
    </p>
    <dl>
      <div v-for="(line, i) in visibleChanges" :key="i">
        <dt>
          <button
            v-if="live && !historical"
            type="button"
            class="jump"
            @click="live.open('variables', line.path)"
          >
            {{ line.label }}
          </button>
          <template v-else>{{ line.label }}</template>
        </dt>
        <dd>{{ line.text }}</dd>
      </div>
    </dl>
    <p v-if="warnings.length" class="warning">
      本楼有 {{ warnings.length }} 条结算提示，详情可在开发者模式下查阅。
    </p>
    <template v-if="settings.settings.developerMode">
      <h3>开发者记录</h3>
      <AppButton v-if="!embedded" size="sm" :disabled="busy" @click="emit('report')"
        >导出当前分支脱敏统计</AppButton
      >
      <p v-if="!embedded">
        只含已保存楼层的用量、耗时、数量和大小等统计，省略剧情、变量值和连接信息。此文件不能恢复存档。
      </p>
      <template v-if="runtime.request">
        <p v-if="protectedPreset">受保护预设不展示模型输入和预设内容。</p>
        <p>{{ show(request.provider) }} · {{ show(request.model) }}</p>
        <dl>
          <div v-for="[label, value] in diagnostics" :key="label">
            <dt>{{ label }}</dt>
            <dd>{{ value }}</dd>
          </div>
        </dl>
        <p>用量以渠道返回为准。缺失项显示为 —，不估算费用。</p>
      </template>
      <p v-else>本楼没有模型请求记录。</p>
      <div v-for="[name, value] in sections" :key="name" class="section">
        <button
          type="button"
          :aria-expanded="expanded === name"
          @click="expanded = expanded === name ? '' : name"
        >
          {{ name }} <span aria-hidden="true">{{ expanded === name ? '−' : '＋' }}</span>
        </button>
        <template v-if="expanded === name">
          <template v-if="name === '模型输入'">
            <label
              >消息顺序
              <select v-model="selected">
                <option v-for="(message, index) in messages" :key="index" :value="index">
                  {{ index + 1 }} · {{ show(message.role) }}
                </option>
              </select>
            </label>
            <p>来源 · {{ list(source.ids).map(show).join('、') || '—' }}</p>
            <p>预计 {{ show(source.estimatedTokens) }} token</p>
            <pre tabindex="0">{{ show(messages[selected]?.content) }}</pre>
          </template>
          <pre v-else tabindex="0">{{
            typeof value === 'string' ? filter(value) : json(value)
          }}</pre>
        </template>
      </div>
    </template>
  </section>
</template>

<style scoped>
.inspector {
  min-width: 0;
  color: var(--theme-text-primary);
  font-size: 0.8125rem;
  line-height: 1.65;
  overflow-wrap: anywhere;
}
h3 {
  display: flex;
  align-items: center;
  gap: var(--theme-spacing-sm);
  margin: var(--theme-spacing-lg) 0 var(--theme-spacing-sm);
  font-family: var(--theme-font-title);
  color: var(--theme-primary);
  font-size: 0.875rem;
}
h3:first-child {
  margin-top: 0;
}
h3::after {
  content: '';
  flex: 1;
  border-top: 1px solid var(--theme-card-border);
}
dl,
dd {
  margin: 0;
}
dl > div,
button,
label {
  display: flex;
  justify-content: space-between;
  gap: var(--theme-spacing-sm);
  padding-block: var(--theme-spacing-xs);
}
dt,
p {
  color: var(--theme-text-secondary);
}
dd {
  text-align: end;
  font-variant-numeric: tabular-nums;
}
p {
  margin-block: var(--theme-spacing-sm);
}
.warning {
  color: var(--theme-warning);
}
button,
select {
  cursor: pointer;
}
.jump {
  padding: 0;
  text-align: start;
  text-decoration: underline;
  text-underline-offset: 0.2em;
}
.section {
  border-bottom: 1px solid var(--theme-card-border);
}
button,
select {
  font: inherit;
  color: inherit;
  max-width: 100%;
  padding-block: var(--theme-spacing-sm);
}
button {
  background: transparent;
  border: 0;
  width: 100%;
}
select,
pre {
  border: 1px solid var(--theme-card-border);
  background: var(--theme-surface-muted);
  border-radius: var(--theme-radius-sm);
  padding: var(--theme-spacing-sm);
}
label {
  align-items: center;
}
select {
  min-width: 0;
}
button:hover,
button:focus-visible,
button[aria-expanded='true'] {
  color: var(--theme-primary);
}
pre {
  margin: var(--theme-spacing-sm) 0;
  max-height: 48vh;
  overflow: auto;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  font-size: 0.75rem;
}
</style>
