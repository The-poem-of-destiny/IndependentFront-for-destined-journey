<script setup lang="ts">
/**
 * 记忆 & 缓存分区（Q-25 从 SettingsPage.vue 抽出）
 *
 * 表单只用共用外壳（form-grid / form-label / form-input / form-hint），见 settings-chrome.css；
 * 自有 CSS 只有新模式说明卡的间距。
 */
import { onMounted } from 'vue';
import AppCard from '../shared/AppCard.vue';
import { useSettingsStore } from '../../stores/settings-store';
import { useApiSourceStore } from '../../stores/api-source-store';
import { recallLimits, snapshotLimit } from '../../lib/memory-limits';
import { useCardSettings } from './card-settings';
import ApiSection from './ApiSection.vue';

const s = useSettingsStore().settings;
const cardSettings = useCardSettings();
const apiSources = useApiSourceStore();

// 等输入提交再应用限额。逐键截断会把输入 15 时的第一个 1 改成下限。
function commitLimit(
  key: 'memorySnapshotLimit' | 'memoryRecallCount' | 'memoryCandidateCount',
  event: Event,
) {
  const input = event.currentTarget as HTMLInputElement;
  const value = input.valueAsNumber;
  if (key === 'memorySnapshotLimit') {
    s.memorySnapshotLimit = snapshotLimit(value, 'settings');
  } else {
    const { count, candidates } = recallLimits(
      key === 'memoryRecallCount' ? value : s.memoryRecallCount,
      key === 'memoryCandidateCount' ? value : s.memoryCandidateCount,
      'settings',
    );
    if (key === 'memoryRecallCount') s.memoryRecallCount = count;
    s.memoryCandidateCount = candidates;
  }
  // 越界值可能恰好修正为原值，这时不会触发响应式刷新。
  input.value = String(s[key]);
}

onMounted(() => void apiSources.initialize());
</script>

<template>
  <section class="section centered">
    <h3>记忆 & 缓存设置</h3>
    <p v-if="cardSettings" class="section-desc">
      控制记忆召回和快照列表。自动总结请在「预设助手」中设置。
    </p>
    <p v-else class="section-desc">
      控制 Embedding 召回、记忆压缩和缓存策略。Embedding 端点请在「API
      配置」中添加（推荐硅基流动）。
    </p>
    <AppCard v-if="!cardSettings && s.storyContextV2Enabled" padding="md" class="v2-memory-note">
      <p class="form-hint" role="note">
        已开启「Story 上下文与记忆新模式」。测试存档的记忆按回合摘要与事件归档管理：
        召回模式、Embedding / Reranker 源、候选数与召回数照常生效；压缩阈值不适用于测试存档。
        正文窗口沿用正文 Agent 的「历史层数」，召回原文粒度在 设置 → 开发者模式 中切换。
      </p>
    </AppCard>
    <AppCard padding="md"
      ><div class="form-grid">
        <label class="form-label"
          >召回模式
          <p v-if="cardSettings" class="form-hint">
            默认按内容与关键词选择记忆，无需额外模型调用。向量召回会将检索文本发送给选定的服务。
          </p>
          <p v-else class="form-hint">
            LLM 沿用 memory_recall Agent；Embedding 使用下方明确绑定的向量源。
          </p>
          <select v-model="s.memoryRecallMode" class="form-input">
            <option value="llm">
              {{ cardSettings ? '内容与关键词' : 'LLM 召回（兼容模式）' }}
            </option>
            <option value="embedding">Embedding 向量召回</option>
          </select></label
        >
        <label v-if="s.memoryRecallMode === 'embedding'" class="form-label"
          >Embedding 源
          <p class="form-hint">写入与查询共用同一来源；绑定失效时只做本地兜底，不会换到别家。</p>
          <select v-model="s.embeddingSourceId" class="form-input">
            <option value="">（未选择）</option>
            <option
              v-for="source in apiSources.embeddingSources"
              :key="source.id"
              :value="source.id"
            >
              {{ source.name }} · {{ source.defaultModel }}
            </option>
          </select></label
        >
        <label v-if="s.memoryRecallMode === 'embedding'" class="form-label"
          >Reranker 源（可选）
          <p class="form-hint">先取候选池再重排；上游失败时保留原候选顺序。</p>
          <select v-model="s.rerankerSourceId" class="form-input">
            <option value="">关闭重排</option>
            <option
              v-for="source in apiSources.rerankerSources"
              :key="source.id"
              :value="source.id"
            >
              {{ source.name }} · {{ source.defaultModel }}
            </option>
          </select></label
        >
        <label v-if="s.memoryRecallMode === 'embedding'" class="form-label"
          >候选记忆数
          <p class="form-hint">至少等于最终召回数，最多 100 条，默认 60 条。</p>
          <input
            :value="s.memoryCandidateCount"
            type="number"
            :min="s.memoryRecallCount"
            max="100"
            class="form-input"
            @change="commitLimit('memoryCandidateCount', $event)"
        /></label>
        <label class="form-label"
          >每轮最大召回记忆数
          <p class="form-hint">每次对话最多召回 5 到 50 条记忆，默认 20 条。</p>
          <input
            :value="s.memoryRecallCount"
            type="number"
            min="5"
            max="50"
            class="form-input"
            @change="commitLimit('memoryRecallCount', $event)"
        /></label>
        <!--
          UIL-09：生产中没有任何调用方读取这个阈值（压缩流程尚未接入），
          所以禁用并照实标注，保留已存的值，不让用户以为调了它会有效果。
        -->
        <label class="form-label"
          >压缩阈值（轮）
          <p class="form-hint">暂未接入：当前版本不会自动压缩记忆，此项暂不生效</p>
          <input
            v-model.number="s.memoryCompressionThreshold"
            type="number"
            min="50"
            max="500"
            class="form-input"
            disabled
        /></label>
        <label class="form-label"
          >{{ cardSettings ? '快照列表显示上限' : '每存档最大快照数' }}
          <p v-if="cardSettings" class="form-hint">
            楼层存档只限制列表显示，全部楼层与分支都会保留。旧版存档共用此上限，调低后再保存旧档可能清理较早的普通快照。
          </p>
          <p v-else class="form-hint">超过上限时清理较早的普通快照，手动和战前快照会保留。</p>
          <p v-if="s.memorySnapshotLimit > 50" class="form-hint">
            旧存档仍按原上限 {{ s.memorySnapshotLimit }} 保留快照。修改此项将把上限调到 10 至 50。
          </p>
          <input
            :value="cardSettings ? snapshotLimit(s.memorySnapshotLimit) : s.memorySnapshotLimit"
            type="number"
            min="10"
            max="50"
            class="form-input"
            @change="commitLimit('memorySnapshotLimit', $event)"
        /></label>
        <label class="form-label"
          >{{ cardSettings ? '快照展示模式' : '快照保留模式' }}
          <p v-if="cardSettings" class="form-hint">
            阶梯式优先显示近期楼层，较早的楼层间隔展示。密集模式按顺序展示。
          </p>
          <p v-else class="form-hint">
            阶梯式=最近5回合每轮留档 + 更早的按 4/8/10
            回合稀疏保留（推荐）；密集=每轮都留，更早的优先淘汰
          </p>
          <select v-model="s.snapshotRetentionMode" class="form-input">
            <option value="tiered">阶梯式（推荐）</option>
            <option value="dense">密集（每轮都留）</option>
          </select></label
        >
      </div></AppCard
    >
    <ApiSection v-if="cardSettings && s.memoryRecallMode === 'embedding'" retrieval />
  </section>
</template>

<!-- 共用外壳（.section>h3 / .section-desc / .form-* / .toggle-*）：唯一一份在 settings-chrome.css -->
<style scoped src="./settings-chrome.css"></style>

<style scoped>
.v2-memory-note {
  margin-bottom: var(--theme-spacing-md);
}

.v2-memory-note .form-hint {
  margin: 0;
}
</style>
