<script setup lang="ts">
import { computed } from 'vue';
import { type PresetDraft, type PresetEntry, type TurnGenerationMode } from '@engine/turn/presets';
import PresetKnobGroup from '../shared/PresetKnobGroup.vue';
import TurnPluginControls from './TurnPluginControls.vue';

const props = withDefaults(
  defineProps<{ page: string; currentModel?: string; saveMode?: TurnGenerationMode }>(),
  {
    currentModel: undefined,
    saveMode: undefined,
  },
);
const draft = defineModel<PresetDraft>({ required: true });
const values = computed(() => draft.value.values);
const controls = computed(() => (draft.value.controls ?? []).filter((c) => c.page === props.page));
const pageControls = computed(() => controls.value.filter((c) => !c.group));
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
        controls: controls.value.filter((control) => control.group === g.id),
        items,
        selected,
        status,
        options: items.map((e) => ({ id: e.id, label: e.name })),
      };
    })
    .filter((g) => g.items.length || g.controls.length);
});
function choose(items: PresetEntry[], id: string | null) {
  for (const item of items) if (!item.locked) item.enabled = item.id === id;
}
</script>

<template>
  <div class="groups">
    <TurnPluginControls
      v-if="pageControls.length"
      v-model="draft"
      :controls="pageControls"
      :current-model="currentModel"
    />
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
        <p>模式在建档时固定。关闭流式后等待完整回复。</p>
        <p v-if="!saveMode || saveMode === 'direct_cached'">
          缓存直出复用本分支已确认的历史处理结果，保留预设顺序。渠道命中以实际用量为准，仅在连接支持时选择显式断点。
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
          <label class="form-label">
            上下文预算（tokens）
            <input v-model.number="values.context" type="number" min="1" class="form-input" />
          </label>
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
          <label class="form-label">
            Top K（0 为省略）
            <input v-model.number="values.topK" type="number" min="0" class="form-input" />
          </label>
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
          <label class="form-label">
            思考等级
            <select v-model="values.reasoningEffort" class="form-select">
              <option value="auto">自动</option>
              <option value="minimal">最低</option>
              <option value="low">低</option>
              <option value="medium">中</option>
              <option value="high">高</option>
            </select>
          </label>
        </div>
        <label class="form-label">
          停止序列（每行一条）
          <textarea
            v-model="values.stop"
            class="form-input"
            rows="2"
            maxlength="2048"
            spellcheck="false"
            placeholder="可选，最多 16 条"
          ></textarea>
        </label>
        <p>
          新请求使用当前预设的生成参数（Claude
          连接下思考等级「最低」按「低」发送；存在惩罚与频率惩罚由支持协议生效）。请为正文、变量和摘要留足输出空间。连接地址和密钥在
          API 设置中管理。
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
      <TurnPluginControls
        v-if="group.controls.length"
        v-model="draft"
        :controls="group.controls"
        :group-label="group.label"
        :current-model="currentModel"
      />
    </div>
    <p v-if="!groups.length && !pageControls.length && page !== 'tools'">
      此预设未提供该页的可调条目。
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
