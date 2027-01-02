<script setup lang="ts">
import { useCreateStore } from '../../stores/create-store';
import { turnCardEnabled } from '../../lib/turn-route';
import { ATTRIBUTES_STEP, CREATION_PLOT_ENABLED } from '../../lib/create-options';
import { useAssetImage } from '../../composables/useAssetImage';
import { ASSET_TYPE_AVATAR_CHAIN } from '@engine/assets/asset-resolve';
import { ATTRIBUTE_NAMES } from '@engine/content/start-catalog';
// Q-11: 两处 `as QualityLevel` 强转是因为 RARITY_TO_QUALITY 的值类型是裸 string；
// 换成归一化入口后返回类型已经是 Rarity，模板里不必再强转，也不必再 `|| '普通'`。
import { qualityLabelFromRarity } from '../../lib/quality-colors';
import AvatarPanel from '../shared/AvatarPanel.vue';
import OpeningPromptEditor from './OpeningPromptEditor.vue';
import QualityBadge from '../shared/QualityBadge.vue';
import { GENERATION_MODE_LABELS } from '@engine/story/generation-mode';

const store = useCreateStore();

// 素材库里若已有同名角色的画像就用它 —— 名字**严格 `===`**（D2），
// 还没起名（空串）时 composable 静默给 null，画像位照旧显示占位首字母。
// 96px 圆 = 脸位，走脸位链 头像 → 立绘 → 立绘bg（只导了立绘的角色也能显示）
const { url: portraitUrl, isVideo: portraitIsVideo } = useAssetImage(
  () => store.portrait?.key ?? store.name,
  ASSET_TYPE_AVATAR_CHAIN,
);
</script>

<template>
  <section class="step-confirm">
    <h2 class="step-title">确认角色</h2>
    <p>
      生成模式：{{
        store.generationMode ? GENERATION_MODE_LABELS[store.generationMode] : '尚未选择'
      }}。创建后不可更改。
    </p>

    <p v-if="store.interactiveProgression !== undefined">
      互动式推进：{{ store.interactiveProgression ? '开启' : '关闭' }}
    </p>
    <div class="confirm-card">
      <!-- 头像 + 基本信息 -->
      <div class="hero-row">
        <AvatarPanel
          :name="store.name || '?'"
          size="lg"
          :src="portraitUrl ?? undefined"
          :video="portraitIsVideo"
        />
        <div class="hero-info">
          <span class="hero-name">{{ store.name || '未命名' }}</span>
          <span class="hero-meta">
            {{ store.race === '自定义' ? store.customRace || '自定义' : store.race }}
            |
            {{ store.identity === '自定义' ? store.customIdentity || '自定义' : store.identity }}
          </span>
          <span class="hero-tier">
            Lv.{{ store.level }} T{{ store.tier }} {{ store.tierName }}
          </span>
          <span class="hero-location">起始: {{ store.startLocationLabel || '自定义' }}</span>
          <span v-if="store.destinyCoreName" class="hero-core">
            命定之灵: {{ store.destinyCoreName
            }}<template v-if="store.destinyCoreAuthor"> ({{ store.destinyCoreAuthor }})</template>
          </span>
        </div>
      </div>

      <!-- HP/MP/SP -->
      <div class="resource-row">
        <div class="resource-item">
          <span class="res-tag" style="color: var(--theme-hp, #e74c3c)">HP</span>
          <div class="res-track">
            <div class="res-fill" style="width: 100%; background: var(--theme-hp, #e74c3c)" />
          </div>
          <span class="res-num">{{ store.hpPreview }}</span>
        </div>
        <div class="resource-item">
          <span class="res-tag" style="color: var(--theme-mp, #3498db)">MP</span>
          <div class="res-track">
            <div class="res-fill" style="width: 100%; background: var(--theme-mp, #3498db)" />
          </div>
          <span class="res-num">{{ store.mpPreview }}</span>
        </div>
        <div class="resource-item">
          <span class="res-tag" style="color: var(--theme-sp, #f1c40f)">SP</span>
          <div class="res-track">
            <div class="res-fill" style="width: 100%; background: var(--theme-sp, #f1c40f)" />
          </div>
          <span class="res-num">{{ store.spPreview }}</span>
        </div>
      </div>

      <!-- 属性 -->
      <div class="attr-row">
        <span v-for="attr in ATTRIBUTE_NAMES" :key="attr">
          {{ attr }}: <strong>{{ store.finalAttributes[attr] }}</strong>
        </span>
      </div>

      <!-- 装备/技能/道具 统计 -->
      <div class="stats-row">
        <span>装备 ×{{ store.selectedEquipments.length }}</span>
        <span>技能 ×{{ store.selectedSkills.length }}</span>
        <span>道具 ×{{ store.selectedItems.length }}</span>
        <span
          >背景:
          {{
            store.selectedBackground?.name || (store.customBackgroundText ? '自定义背景' : '无')
          }}</span
        >
        <span v-if="CREATION_PLOT_ENABLED"
          >大纲: {{ store.plotOutline ? '已生成' : '未生成' }}</span
        >
      </div>

      <!-- 已选物品摘要 -->
      <div v-if="store.selectedEquipments.length" class="items-summary">
        <h4>装备</h4>
        <span v-for="e in store.selectedEquipments" :key="e.id" class="item-chip">
          {{ e.name }}
          <QualityBadge :quality="qualityLabelFromRarity(e.rarity)" size="sm" />
        </span>
      </div>
      <div v-if="store.selectedSkills.length" class="items-summary">
        <h4>技能</h4>
        <span v-for="s in store.selectedSkills" :key="s.id" class="item-chip">
          {{ s.name }}
          <QualityBadge :quality="qualityLabelFromRarity(s.rarity)" size="sm" />
        </span>
      </div>
      <div v-if="store.selectedItems.length" class="items-summary">
        <h4>道具</h4>
        <span v-for="i in store.selectedItems" :key="i.id" class="item-chip">
          {{ i.name }}×{{ i.quantity || 1 }}
        </span>
      </div>
    </div>

    <!-- C-06：超支时明说建档被挡、原因与去处，不再显示「点数将保留在存档中」 -->
    <div v-if="store.overspentPoints > 0" class="points-overspent" role="alert">
      <p>
        转生点数超支 {{ store.overspentPoints }} 点（已花费 {{ store.totalCost }} /
        {{ store.reincarnationPoints }}）。超支未解决前无法创建角色。
      </p>
      <button
        type="button"
        class="points-fix-link"
        @click="store.currentStep = turnCardEnabled ? ATTRIBUTES_STEP : 1"
      >
        前往{{ turnCardEnabled ? '属性分配' : '基础信息' }}调整开销
      </button>
    </div>
    <p v-else class="points-remaining">
      剩余转生点数: {{ store.remainingPoints }} (未使用的点数将保留在存档中)
    </p>

    <!-- 开局提示词：原样作为第一条消息发出，玩家可在提交前预览与修改 -->
    <OpeningPromptEditor />
  </section>
</template>

<style scoped>
.step-confirm {
  max-width: 800px;
  margin: 0 auto;
}
.step-title {
  font-family: var(--theme-font-title, serif);
  color: var(--theme-text-primary);
  font-size: 1.3rem;
  margin-bottom: var(--theme-spacing-md);
}
.confirm-card {
  background: var(--theme-card-bg);
  border: 1px solid var(--theme-card-border);
  border-radius: var(--theme-radius-xl, 16px);
  padding: var(--theme-spacing-lg);
  overflow: hidden;
}
.hero-row {
  display: flex;
  align-items: center;
  gap: var(--theme-spacing-md);
  margin-bottom: var(--theme-spacing-md);
  padding-bottom: var(--theme-spacing-md);
  border-bottom: 1px solid var(--theme-card-border);
}
.hero-info {
  display: flex;
  min-width: 0;
  overflow-wrap: anywhere;
  flex-direction: column;
  gap: 3px;
}
.hero-name {
  font-size: 1.2rem;
  font-weight: 700;
  color: var(--theme-text-primary);
  font-family: var(--theme-font-title, serif);
}
.hero-meta {
  font-size: 0.8rem;
  color: var(--theme-text-secondary);
}
.hero-tier {
  font-size: 0.75rem;
  color: var(--theme-quality-epic);
  font-weight: 600;
}
.hero-location {
  font-size: 0.7rem;
  color: var(--theme-text-muted);
}
.hero-core {
  font-size: 0.7rem;
  color: var(--theme-primary);
  font-weight: 500;
}
.resource-row {
  display: flex;
  flex-direction: column;
  gap: var(--theme-spacing-sm);
  margin-bottom: var(--theme-spacing-md);
  padding-bottom: var(--theme-spacing-md);
  border-bottom: 1px solid var(--theme-card-border);
}
.resource-item {
  display: grid;
  grid-template-columns: 32px 1fr auto;
  gap: var(--theme-spacing-sm);
  align-items: center;
}
.res-tag {
  font-size: 0.8rem;
  font-weight: 700;
  text-align: center;
  letter-spacing: 0.5px;
}
.res-track {
  height: 14px;
  background: var(--theme-surface-muted);
  border-radius: var(--theme-radius-full);
  overflow: hidden;
}
.res-fill {
  height: 100%;
  border-radius: var(--theme-radius-full);
}
.res-num {
  font-size: 0.95rem;
  font-weight: 700;
  color: var(--theme-text-primary);
  min-width: 3.5em;
  text-align: right;
  font-variant-numeric: tabular-nums;
}
.attr-row {
  display: flex;
  gap: var(--theme-spacing-md);
  font-size: 0.8rem;
  color: var(--theme-text-secondary);
  margin-bottom: var(--theme-spacing-sm);
  padding-bottom: var(--theme-spacing-sm);
  border-bottom: 1px solid var(--theme-card-border);
}
.attr-row strong {
  color: var(--theme-primary);
}
.stats-row {
  display: flex;
  flex-wrap: wrap;
  gap: var(--theme-spacing-sm) var(--theme-spacing-lg);
  font-size: 0.75rem;
  color: var(--theme-text-muted);
  margin-bottom: var(--theme-spacing-sm);
}
.items-summary {
  margin-bottom: var(--theme-spacing-sm);
  padding: var(--theme-spacing-xs) var(--theme-spacing-sm);
  background: var(--theme-surface-muted);
  border-radius: var(--theme-radius-md);
}
.items-summary h4 {
  font-size: 0.7rem;
  color: var(--theme-text-muted);
  margin: 4px 0;
  text-transform: uppercase;
  letter-spacing: 0.5px;
}
.item-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  margin: 2px 6px 2px 0;
  padding: 2px 8px;
  background: var(--theme-card-bg);
  border-radius: 4px;
  font-size: 0.72rem;
  color: var(--theme-text-primary);
  border: 1px solid var(--theme-card-border);
}
.points-remaining {
  margin-top: var(--theme-spacing-lg);
  padding: var(--theme-spacing-sm) var(--theme-spacing-md);
  background: color-mix(in srgb, var(--theme-primary) 6%, var(--theme-card-bg));
  border: 1px solid color-mix(in srgb, var(--theme-primary) 15%, transparent);
  border-radius: var(--theme-radius-md);
  text-align: center;
  font-size: 0.85rem;
  color: var(--theme-text-secondary);
}
.points-remaining strong {
  color: var(--theme-primary);
}
.points-overspent {
  margin-top: var(--theme-spacing-md);
  padding: var(--theme-spacing-sm) var(--theme-spacing-md);
  background: color-mix(in srgb, var(--theme-error) 8%, var(--theme-card-bg));
  border: 1px solid var(--theme-error);
  border-radius: var(--theme-radius-md);
  text-align: center;
  font-size: 0.85rem;
  color: var(--theme-error);
}
.points-overspent p {
  margin: 0 0 var(--theme-spacing-xs);
  font-weight: 600;
}
.points-fix-link {
  padding: 0;
  border: none;
  background: none;
  font: inherit;
  color: var(--theme-text-primary);
  text-decoration: underline;
  text-underline-offset: 2px;
  cursor: pointer;
}
</style>
