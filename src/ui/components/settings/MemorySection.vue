<script setup lang="ts">
/**
 * 记忆 & 缓存分区 —— 五个直接绑到 settings 的输入框（Q-25 从 SettingsPage.vue 抽出）
 *
 * 表单只用共用外壳（form-grid / form-label / form-input / form-hint），见 settings-chrome.css；
 * 自有 CSS 只有新模式说明卡的间距。
 */
import { onMounted } from 'vue';
import AppCard from '../shared/AppCard.vue';
import { useSettingsStore } from '../../stores/settings-store';
import { useApiSourceStore } from '../../stores/api-source-store';
import { useCardSettings } from './card-settings';
import ApiSection from './ApiSection.vue';

const s = useSettingsStore().settings;
const cardSettings = useCardSettings();
const apiSources = useApiSourceStore();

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
          <p class="form-hint">必须不小于最终召回数；默认取最终数量的三倍。</p>
          <input
            v-model.number="s.memoryCandidateCount"
            type="number"
            :min="s.memoryRecallCount"
            max="100"
            class="form-input"
        /></label>
        <label class="form-label"
          >每轮最大召回记忆数
          <p class="form-hint">每次对话时从记忆库中召回的最多条目数</p>
          <input
            v-model.number="s.memoryRecallCount"
            type="number"
            min="5"
            max="50"
            class="form-input"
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
          <p v-if="cardSettings" class="form-hint">仅影响列表展示，全部楼层与分支都会保留。</p>
          <p v-else class="form-hint">超过上限后最旧的快照会被自动删除</p>
          <input
            v-model.number="s.memorySnapshotLimit"
            type="number"
            min="10"
            max="50"
            class="form-input"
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
