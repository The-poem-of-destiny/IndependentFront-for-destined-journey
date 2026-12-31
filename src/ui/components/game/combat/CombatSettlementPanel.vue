<script setup lang="ts">
/**
 * CombatSettlementPanel.vue — 战斗结算态（C6）
 *
 * 旧存档显示已结算奖励。楼层模式只展示战报和双方最终状态，奖励交给主叙事。
 */
import { computed, ref } from 'vue';
import type { CombatOutcome, CombatState, CombatStatusEffect } from '@engine/combat/sandbox/types';
import type { BattleLine } from '@engine/turn/combat/checkpoint';
import type { CombatSettlementPayload } from '../../../stores/game-store';
import { useNsfwText } from '../../../composables/useNsfwText';
import { COMBAT_OUTCOME_LABELS, orderedUnits, statusViewsOf } from './combat-view';
import { qualityVar } from '../../../lib/quality-colors';
import AppButton from '../../shared/AppButton.vue';
import CombatMessageFlow from './CombatMessageFlow.vue';

interface FloorSettlement {
  source: 'floor';
  outcome: CombatOutcome;
  rounds: number;
  summary: string;
  flow: BattleLine[];
}

const props = defineProps<{
  settlement: CombatSettlementPayload | FloorSettlement;
  state: CombatState | null;
  busy?: boolean;
}>();

const emit = defineEmits<{ continue: [text: string]; restart: [] }>();

const draft = ref('');
const historyOpen = ref(false);
const filter = useNsfwText();
const report = computed(() => ('source' in props.settlement ? props.settlement : null));
const rewards = computed(() => ('source' in props.settlement ? null : props.settlement));
const canContinue = computed(() => !props.busy && (!!report.value || !!draft.value.trim()));

const outcomeLabel = computed(
  () => COMBAT_OUTCOME_LABELS[props.settlement.outcome] ?? props.settlement.outcome,
);
const isWin = computed(() => props.settlement.outcome === 'ally_win');

function statusLabel(status: CombatStatusEffect) {
  const name = filter(status.name);
  if (!name) return '';
  const stacks = status.stacks && status.stacks > 1 ? ' ×' + status.stacks : '';
  const duration = status.durationText
    ? filter(status.durationText)
    : status.remainingTime != null
      ? status.remainingTime + (status.timeUnit ?? '回合')
      : '';
  return name + stacks + (duration ? '（' + duration + '）' : '');
}

const participants = computed(() => {
  if (!props.state) return [];
  const units = orderedUnits(props.state, 'ally');
  if (report.value) units.push(...orderedUnits(props.state, 'enemy'));
  return units.map((u) => ({
    ...u,
    label: report.value
      ? (u.side === 'ally' ? '我方 · ' : '敌方 · ') + (filter(u.name) || '未具名')
      : u.name,
    down: !u.alive || (!!report.value && u.hp <= 0),
    statuses: report.value
      ? u.statusEffects
          .filter((effect) => !effect.tempSource)
          .map(statusLabel)
          .filter(Boolean)
      : statusViewsOf(u).map((s) => s.name),
  }));
});

function submit() {
  if (canContinue.value) emit('continue', draft.value.trim());
}
</script>

<template>
  <div class="combat-settlement">
    <div class="settle-head">
      <span class="settle-title" :class="{ win: isWin }">
        <i class="fa-solid fa-flag-checkered" /> 战斗结算 — {{ outcomeLabel }}
      </span>
      <span class="settle-chips">
        <span class="combat-chip"
          >回合 <b>{{ settlement.rounds }}</b></span
        >
        <span v-if="rewards" class="combat-chip"
          >经验 <b>+{{ rewards.totalExp }}</b></span
        >
        <span v-else class="combat-chip">待主叙事结算</span>
      </span>
    </div>

    <div class="stat-grid">
      <div class="stat-cell">
        <div class="sc-label">战斗回合</div>
        <div class="sc-value">{{ settlement.rounds }}</div>
      </div>
      <div class="stat-cell">
        <div class="sc-label">获得经验</div>
        <div class="sc-value exp">{{ rewards ? '+' + rewards.totalExp : '待定' }}</div>
      </div>
      <div class="stat-cell">
        <div class="sc-label">命运点数</div>
        <div class="sc-value fp">{{ rewards ? rewards.totalFp : '待定' }}</div>
      </div>
    </div>

    <div v-if="report" class="loot-box">
      <div class="lb-title">战报</div>
      <div class="report-text">{{ filter(report.summary) }}</div>
      <template v-if="report.flow.length">
        <AppButton
          class="battle-history-toggle"
          type="button"
          variant="ghost"
          size="sm"
          :aria-expanded="historyOpen"
          @click="historyOpen = !historyOpen"
        >
          <i
            class="fa-solid"
            :class="historyOpen ? 'fa-chevron-down' : 'fa-chevron-right'"
            aria-hidden="true"
          />
          战斗记录
        </AppButton>
        <Transition name="fade">
          <CombatMessageFlow
            v-if="historyOpen"
            class="battle-history"
            :state="null"
            :flow="report.flow"
            independent
          />
        </Transition>
      </template>
    </div>

    <div class="loot-box">
      <div class="lb-title">战利品</div>
      <div v-if="!rewards" class="loot-empty">待定</div>
      <template v-else-if="rewards.loot.length">
        <div v-for="(item, i) in rewards.loot" :key="i" class="loot-line">
          <span v-if="item.quality" class="q" :style="{ color: qualityVar(item.quality) }"
            >◆{{ item.quality }}</span
          >
          {{ item.name }} ×{{ item.quantity }}
        </div>
      </template>
      <div v-else class="loot-empty">（无记录）</div>
    </div>

    <div v-if="participants.length" class="status-change">
      <div class="sc-title">状态结算</div>
      <div v-for="s in participants" :key="s.name" class="sc-line">
        <span class="sc-name">{{ s.label }}</span>
        <span v-if="report || !s.down" class="sc-body">
          <span v-if="s.down" class="is-down">已倒下 ·</span>
          生命 {{ s.hp }}/{{ s.maxHp }} · 法力 {{ s.mp }}/{{ s.maxMp }} · 体力 {{ s.sp }}/{{
            s.maxSp
          }}
          <template v-if="s.statuses.length"> · {{ s.statuses.join('、') }}</template>
        </span>
        <span v-else class="sc-body is-down">已倒下</span>
      </div>
    </div>

    <div class="next-row">
      <textarea
        v-model="draft"
        class="next-input"
        rows="2"
        aria-label="下一步行动"
        :disabled="busy"
        :placeholder="
          report
            ? '接下来做什么？留空可直接续写。'
            : '战斗结束了。接下来你打算做什么？（例如：搜刮一下尸体，然后继续赶路）'
        "
      />
      <AppButton variant="primary" size="md" :disabled="!canContinue" @click="submit">
        继续
      </AppButton>
    </div>

    <div class="settle-actions">
      <AppButton variant="danger" size="sm" :disabled="busy" @click="emit('restart')"
        >重开战斗</AppButton
      >
    </div>
  </div>
</template>

<style scoped>
.combat-settlement {
  width: min(48rem, 100%);
  min-height: 0;
  overflow-y: auto;
  overflow-wrap: anywhere;
  margin: auto;
  display: flex;
  flex-direction: column;
  gap: var(--theme-spacing-md);
  padding: var(--theme-spacing-2xl);
}
.combat-settlement > * {
  flex-shrink: 0;
}
.settle-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--theme-spacing-md);
  flex-wrap: wrap;
}
.settle-title {
  display: inline-flex;
  align-items: center;
  gap: var(--theme-spacing-sm);
  font-family: var(--theme-font-title);
  font-size: 1.35rem;
  font-weight: 700;
  color: var(--theme-text-primary);
}
.settle-title.win {
  color: var(--theme-success);
}
.settle-chips {
  display: flex;
  gap: var(--theme-spacing-sm);
}
.combat-chip {
  font-size: 0.75rem;
  color: var(--theme-text-secondary);
  padding: var(--theme-spacing-xs) var(--theme-spacing-sm);
  background: var(--theme-surface-muted);
  border: 1px solid var(--theme-card-border);
  border-radius: var(--theme-radius-full);
}
.combat-chip b {
  color: var(--theme-text-primary);
}

.stat-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: var(--theme-spacing-sm);
}
.stat-cell {
  border: 1px solid var(--theme-card-border);
  border-radius: var(--theme-radius-sm);
  background: var(--theme-card-bg);
  padding: var(--theme-spacing-md);
  box-shadow: var(--paper-stack);
}
.sc-label {
  font-size: 0.6875rem;
  color: var(--theme-text-muted);
}
.sc-value {
  font-family: var(--theme-font-title);
  font-size: 1.25rem;
  font-weight: 700;
  color: var(--theme-text-primary);
  margin-top: 2px;
  font-variant-numeric: tabular-nums;
}
.sc-value.exp {
  color: var(--theme-success);
}
.sc-value.fp {
  color: var(--theme-primary);
}

.loot-box {
  border: 1px solid var(--theme-card-border);
  border-radius: var(--theme-radius-sm);
  background: var(--theme-surface-muted);
  padding: var(--theme-spacing-sm) var(--theme-spacing-md);
}
.lb-title {
  font-size: 0.75rem;
  color: var(--theme-primary);
  margin-bottom: var(--theme-spacing-xs);
}
.loot-line {
  font-size: 0.8125rem;
  color: var(--theme-text-primary);
  padding: 2px 0;
}
.report-text {
  color: var(--theme-text-primary);
  font-family: var(--theme-font-title);
  font-size: 0.875rem;
  white-space: pre-wrap;
  line-height: 1.7;
}
.battle-history-toggle {
  min-height: 36px;
  margin-top: var(--theme-spacing-xs);
}
.battle-history {
  max-height: min(22rem, 42dvh);
}
.loot-line .q {
  font-size: 0.625rem;
  margin-right: var(--theme-spacing-xs);
}
.loot-empty {
  font-size: 0.75rem;
  color: var(--theme-text-muted);
  font-style: italic;
}

.status-change {
  display: flex;
  flex-direction: column;
  gap: var(--theme-spacing-xs);
  font-size: 0.75rem;
  color: var(--theme-text-muted);
}
.sc-title {
  color: var(--theme-text-secondary);
  font-weight: 600;
}
.sc-line {
  display: flex;
  gap: var(--theme-spacing-sm);
}
.sc-name {
  color: var(--theme-text-primary);
  font-weight: 600;
  min-width: 5em;
}
.is-down {
  color: var(--theme-error);
}

.next-row {
  display: flex;
  align-items: stretch;
  gap: var(--theme-spacing-sm);
}
.next-input {
  flex: 1;
  min-width: 0;
  resize: vertical;
  min-height: 48px;
  padding: var(--theme-spacing-sm) var(--theme-spacing-md);
  background: var(--theme-card-bg);
  border: 1px solid var(--theme-card-border);
  border-radius: var(--theme-radius-sm);
  color: var(--theme-text-primary);
  font-family: var(--theme-font-body);
  font-size: 0.875rem;
  line-height: 1.6;
}
.next-input:focus-visible {
  outline: none;
  border-color: var(--theme-primary);
}
.next-input::placeholder {
  color: var(--theme-text-muted);
  opacity: 0.7;
}

.settle-actions {
  display: flex;
  justify-content: flex-end;
}

@media (max-width: 640px) {
  .combat-settlement {
    padding: var(--theme-spacing-xl) var(--theme-spacing-lg);
  }
  .stat-grid {
    grid-template-columns: 1fr;
  }
}
</style>
