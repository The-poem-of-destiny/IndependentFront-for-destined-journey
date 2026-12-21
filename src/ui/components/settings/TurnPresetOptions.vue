<script setup lang="ts">
import { computed, watchEffect } from 'vue';
import { poolGroups } from '@engine/turn/body-pool';
import {
  resolvedModel,
  type PresetDraft,
  type PresetEntry,
  type TurnGenerationMode,
} from '@engine/turn/presets';
import PresetKnobGroup from '../shared/PresetKnobGroup.vue';
import AppButton from '../shared/AppButton.vue';
import FormSelect from '../shared/form/FormSelect.vue';
import TurnPresetNotes from './TurnPresetNotes.vue';

const props = withDefaults(
  defineProps<{ page: string; currentModel?: string; saveMode?: TurnGenerationMode }>(),
  {
    currentModel: undefined,
    saveMode: undefined,
  },
);
const draft = defineModel<PresetDraft>({ required: true });
const values = computed(() => draft.value.values);
const isPrime = computed(() => draft.value.adapter === 'prime');
const poolGroup = computed(
  () =>
    draft.value.entries.find(
      (e) =>
        e.enabled && e.content.includes('<|女性体型池|>') && e.content.includes('<|男性体型池|>'),
    )?.group,
);
function resetPool() {
  if (!draft.value.defaultBodyPool) return;
  values.value.bodyPool = JSON.parse(JSON.stringify(draft.value.defaultBodyPool));
}
function percentage(weights: Record<string, number>, weight: number) {
  const total = Object.values(weights).reduce((sum, value) => sum + value, 0);
  return total ? Math.round((weight * 100) / total) + '%' : '—';
}
const dialogueEnabled = computed(() =>
  draft.value.entries.some(
    (e) =>
      e.group === 'reply' &&
      e.enabled &&
      e.content.includes('<|对白比例|>') &&
      e.content.includes('<|对白轮次|>'),
  ),
);
const personEnabled = computed(() =>
  draft.value.entries.some((e) => e.group === 'person' && e.enabled),
);
// 切换要求前保留最近的有效值，避免不可见的空输入让整页都无法应用。
const recent = new WeakMap<PresetDraft['values'], Record<string, number>>();
watchEffect(() => {
  const v = values.value;
  const last = recent.get(v) ?? {};
  const keep = (
    key: 'min' | 'max' | 'dialogueRatio' | 'dialogueTurns',
    inactive: boolean,
    lo: number,
    hi: number,
  ) => {
    const n = v[key];
    if (Number.isInteger(n) && n >= lo && n <= hi) last[key] = n;
    else if (inactive && last[key] !== undefined) v[key] = last[key];
  };
  keep('min', v.lengthMode === 'maximum', 1, 100000);
  keep('max', v.lengthMode === 'minimum', 1, 100000);
  keep('dialogueRatio', !dialogueEnabled.value, 0, 100);
  keep('dialogueTurns', !dialogueEnabled.value, 0, 100);
  recent.set(v, last);
});
const adapter = computed(() => resolvedModel(values.value.model, props.currentModel || ''));
const modelOptions = [
  { value: 'auto', label: '自动匹配连接模型' },
  ...['Gemini', 'Claude', 'DeepSeek', 'GLM'].map((value) => ({ value, label: value })),
  { value: 'generic', label: '通用 · 无预填充' },
];
const personOptions = [
  { value: 'first', label: '第一人称' },
  { value: 'second', label: '第二人称' },
  { value: 'third', label: '第三人称' },
];
const lengthOptions = [
  { value: 'minimum', label: '至少' },
  { value: 'range', label: '指定范围' },
  { value: 'maximum', label: '至多' },
];
const groups = computed(() => {
  const entries = draft.value.entries;
  return draft.value.groups
    .filter((g) => g.page === props.page && !['models', 'structure'].includes(g.id))
    .map((g) => {
      const items = entries.filter((e) => e.group === g.id);
      const selected = items.filter((e) => e.enabled);
      const status =
        selected.length > 1
          ? ('conflict' as const)
          : selected.length || g.allowNone
            ? ('ok' as const)
            : ('none' as const);
      return {
        ...g,
        items,
        selected,
        status,
        options: items.map((e) => ({ id: e.id, label: e.name })),
      };
    })
    .filter(
      (g) => g.items.length || (isPrime.value && ['preference', 'user-additional'].includes(g.id)),
    );
});
function choose(items: PresetEntry[], id: string | null) {
  for (const item of items) if (!item.locked) item.enabled = item.id === id;
}
</script>

<template>
  <div class="groups">
    <template v-if="isPrime && page === 'daily'">
      <div class="group">
        <h4>回复篇幅与视角</h4>
        <div class="grid">
          <label class="form-label"
            >正文语言<input v-model="values.bodyLanguage" class="form-input"
          /></label>
          <FormSelect
            v-model="values.person"
            label="叙事人称"
            :options="personOptions"
            :disabled="!personEnabled"
          />
          <FormSelect v-model="values.lengthMode" label="篇幅要求" :options="lengthOptions" />
          <label v-if="values.lengthMode !== 'maximum'" class="form-label"
            >最少字数<input
              v-model.number="values.min"
              class="form-input"
              type="number"
              min="1"
              max="100000"
          /></label>
          <label v-if="values.lengthMode !== 'minimum'" class="form-label"
            >最多字数<input
              v-model.number="values.max"
              class="form-input"
              type="number"
              min="1"
              max="100000"
          /></label>
          <label class="form-label"
            >每次战斗回合上限<input
              v-model.number="values.rounds"
              class="form-input"
              type="number"
              min="1"
              max="100"
          /></label>
        </div>
        <p>字数约束用于普通叙事和对白。主接口在同一条回复中更新变量。</p>
        <p v-if="!personEnabled">启用下方的叙事人称后，所选视角才会生效。</p>
      </div>
    </template>

    <p v-if="isPrime && page === 'custom-settings'">
      启用分组后，仅勾选的设定会按列表顺序加入提示。移除后可在应用前撤销本次修改。
    </p>
    <p v-if="isPrime && page === 'style'">内容偏好关闭时会跳过 NSFW 条目，预设源文件保持不变。</p>

    <template v-if="page === 'tools'">
      <div class="group">
        <h4>生成方式</h4>
        <div class="grid">
          <label v-if="!saveMode" class="form-label">
            新档默认模式
            <select v-model="values.newGameMode" class="form-select">
              <option value="direct">直出</option>
              <option value="direct_cached">缓存直出</option>
            </select>
          </label>
          <strong v-else>本档 · {{ saveMode === 'direct_cached' ? '缓存直出' : '直出' }}</strong>
          <label v-if="!saveMode || saveMode === 'direct_cached'" class="form-label">
            缓存直出策略
            <select v-model="values.cachePolicy" class="form-select">
              <option value="prefix">通用前缀 · 不加渠道参数</option>
              <option value="anthropic">Claude Messages 缓存断点</option>
              <option value="openai">OpenAI 兼容渠道显式断点</option>
            </select>
          </label>
          <label class="choice"
            ><input v-model="values.stream" type="checkbox" />流式显示回复</label
          >
        </div>
        <p>模式在建档时固定。两种模式均在一次生成中返回正文和变量，关闭流式后等待完整回复。</p>
        <p v-if="!saveMode || saveMode === 'direct_cached'">
          缓存直出复用本分支已确认的历史处理结果，保留预设顺序。渠道命中以实际用量为准，仅在连接支持时选择显式断点。
        </p>
      </div>
      <div v-if="isPrime" class="group">
        <h4>模型适配</h4>
        <div class="grid">
          <FormSelect v-model="values.model" label="提示组合" :options="modelOptions" />
          <label class="form-label"
            >思考语言<input v-model="values.thinkingLanguage" class="form-input"
          /></label>
        </div>
        <p v-if="values.model === 'auto' && !currentModel">
          发送时按游戏中的对话连接选择提示组合。未匹配的模型使用通用组合。
        </p>
        <p v-else>
          {{ currentModel || '当前选择' }} ·
          {{
            adapter === 'generic' ? '通用（预设默认的无预填充组合）' : adapter
          }}。头部、推理提示和尾部一起切换。
        </p>
      </div>
      <div class="group">
        <h4>生成参数</h4>
        <div class="grid">
          <label class="form-label"
            >输出上限（tokens）<input
              v-model.number="values.maxTokens"
              type="number"
              min="1"
              max="2000000"
              class="form-input"
          /></label>
          <label class="form-label"
            >温度<input
              v-model.number="values.temperature"
              type="number"
              min="0"
              max="2"
              step="any"
              class="form-input"
          /></label>
          <label class="form-label"
            >Top P<input
              v-model.number="values.topP"
              type="number"
              min="0"
              max="1"
              step="any"
              class="form-input"
          /></label>
          <label class="form-label"
            >存在惩罚<input
              v-model.number="values.presencePenalty"
              class="form-input"
              type="number"
              min="-2"
              max="2"
              step="any"
          /></label>
          <label class="form-label"
            >频率惩罚<input
              v-model.number="values.frequencyPenalty"
              class="form-input"
              type="number"
              min="-2"
              max="2"
              step="any"
          /></label>
        </div>
        <p>
          连接中单独指定的参数优先。请为正文以外的变量更新和摘要留足输出空间。连接地址和密钥在 API
          设置中管理。
        </p>
      </div>
    </template>

    <div v-for="group of groups" :key="group.id" class="group">
      <PresetKnobGroup
        v-if="group.kind === 'single'"
        :label="group.label"
        :options="group.options"
        :status="group.status"
        :description="group.selected.length === 1 ? group.selected[0].description : undefined"
        :selected="group.selected.length === 1 ? group.selected[0].id : null"
        :disabled="group.items.some((item) => item.locked)"
        :allow-none="group.allowNone"
        @select="choose(group.items, $event)"
      />
      <template v-else>
        <h4>{{ group.label }}</h4>
        <label v-for="item of group.items" :key="item.id" class="choice">
          <input v-model="item.enabled" type="checkbox" :disabled="item.locked" />
          <span
            >{{ item.name }}<small v-if="item.description">{{ item.description }}</small></span
          >
        </label>
      </template>
      <template v-if="isPrime && group.id === 'retelling' && values.latestInputOnly !== undefined">
        <label class="choice">
          <input v-model="values.latestInputOnly" type="checkbox" />
          <span>只保留最新玩家输入<small>组装历史时省略之前的玩家输入，存档原文保留。</small></span>
        </label>
        <p
          v-if="
            values.latestInputOnly &&
            group.selected.some((item) => item.content.includes('mode=&quot;continue&quot;'))
          "
        >
          已禁止转述。建议关闭「只保留最新玩家输入」，让模型能看到先前行动的原话。
        </p>
      </template>
      <template v-if="isPrime && group.id === 'after-body'">
        <label v-if="values.skipRecentSummary !== undefined" class="choice">
          <input v-model="values.skipRecentSummary" type="checkbox" />
          <span>最近 10 条消息省略摘要<small>保留正文，减少重复。</small></span>
        </label>
        <label v-if="values.compressOlder !== undefined" class="choice">
          <input v-model="values.compressOlder" type="checkbox" />
          <span
            >更早的消息仅发送时间地点和摘要<small
              >从历史深度 11 开始生效。缺少时间地点或摘要时保留正文。</small
            ></span
          >
        </label>
      </template>
      <template v-if="isPrime && group.id === 'reply'">
        <p v-if="!dialogueEnabled">启用对话量后可调整对白比例与轮次，关闭时保留设置。</p>
        <div class="grid">
          <label class="form-label"
            >对白比例（%）<input
              v-model.number="values.dialogueRatio"
              :disabled="!dialogueEnabled"
              type="number"
              min="0"
              max="100"
              class="form-input"
          /></label>
          <label class="form-label"
            >对白轮次<input
              v-model.number="values.dialogueTurns"
              :disabled="!dialogueEnabled"
              type="number"
              min="0"
              max="100"
              class="form-input"
          /></label>
        </div>
      </template>
      <details v-if="isPrime && group.id === poolGroup && values.bodyPool" class="body-pool">
        <summary>调整体型比例</summary>
        <p>每组按相对权重抽取三次。权重为零的选项不会出现。同条件重抽沿用原结果。</p>
        <fieldset v-for="g of poolGroups" :key="g.key">
          <legend>{{ g.name }}</legend>
          <label v-for="(weight, label) of values.bodyPool[g.key]" :key="label">
            <span>{{ label }}</span>
            <input
              v-model.number="values.bodyPool[g.key][label]"
              type="range"
              min="0"
              max="10"
              step="1"
              :aria-label="g.name + ' ' + label"
              :aria-valuetext="weight + '，约 ' + percentage(values.bodyPool[g.key], weight)"
            />
            <output>{{ weight }} · {{ percentage(values.bodyPool[g.key], weight) }}</output>
          </label>
        </fieldset>
        <AppButton size="sm" @click="resetPool">恢复默认权重</AppButton>
      </details>
      <TurnPresetNotes
        v-if="isPrime && group.id === 'preference'"
        v-model="values.globalSettings"
        label="全局设定"
      />
      <TurnPresetNotes
        v-else-if="isPrime && group.id === 'user-additional'"
        v-model="values.userSettings"
        label="用户附加设定"
      />
    </div>
    <p v-if="!groups.length && page !== 'tools' && !(isPrime && page === 'daily')">
      此预设未提供该页的可调条目。可在高级编辑中查看提示词原文。
    </p>
  </div>
</template>

<style scoped src="./settings-chrome.css"></style>
<style scoped>
.groups,
.group {
  display: grid;
  min-width: 0;
  gap: var(--theme-spacing-sm);
}
.group {
  border-top: 1px solid var(--theme-card-border);
  padding-block: var(--theme-spacing-sm);
}
.group:first-child {
  border-top: 0;
}
.body-pool summary {
  cursor: pointer;
  color: var(--theme-primary);
}
.body-pool fieldset {
  border: 1px solid var(--theme-card-border);
  border-radius: var(--theme-radius-md);
  min-width: 0;
  margin: var(--theme-spacing-sm) 0;
  padding: var(--theme-spacing-sm);
}
.body-pool label {
  display: grid;
  grid-template-columns: minmax(3em, auto) minmax(0, 1fr) 5.5em;
  gap: var(--theme-spacing-sm);
  align-items: center;
  min-height: 2rem;
}
.body-pool input {
  width: 100%;
  accent-color: var(--theme-primary);
}
.body-pool output {
  text-align: right;
  font-variant-numeric: tabular-nums;
}
.group h4 {
  font: inherit;
  font-weight: 600;
  margin: 0;
}
.grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 10rem), 1fr));
  gap: var(--theme-spacing-sm);
}
.grid > *,
.grid :deep(select),
.grid input {
  min-width: 0;
  max-width: 100%;
}
.choice {
  display: flex;
  align-items: baseline;
  gap: var(--theme-spacing-sm);
  cursor: pointer;
  line-height: 1.55;
  padding-block: var(--theme-spacing-xs);
}
input[type='checkbox'] {
  flex: none;
}
p,
small {
  display: block;
  line-height: 1.55;
  color: var(--theme-text-muted);
  font-size: 0.8125rem;
  margin: 0;
}
</style>
