<script setup lang="ts">
/**
 * CombatReadyPanel.vue — 战斗就绪态（C6）
 *
 * combat_trigger 检出后、玩家点「开始战斗」前的面板：类型/环境 chip + 我方/敌方名单 +
 * 起因简报 + [跳过战斗][开始战斗]。旧存档使用触发快照，楼层手动开战时从当前存档选人。
 */
import { computed, ref } from 'vue';
import type { CombatSetup } from '@engine/turn/combat/model';
import { useNsfwText } from '../../../composables/useNsfwText';
import type { FloorBattle } from './floor-battle';
import AppButton from '../../shared/AppButton.vue';

const props = defineProps<{
  ready: {
    combatType?: string;
    environment?: string;
    allies?: string[];
    enemies?: string[];
    bodyText?: string;
    brief?: string;
  };
  battle?: FloorBattle;
}>();

const emit = defineEmits<{ start: [setup?: CombatSetup]; skip: [] }>();
const filter = useNsfwText();

// 手动开战没有剧情触发器提供的名单。只把原有的环境、我方和敌方字段变为可选。
const setup = props.battle?.setup;
const environment = ref(setup?.environment ?? '');
const temporaryEnemy = ref(setup?.temporaryEnemy ?? '');
const allies = ref([...(setup?.allies ?? [])]);
const enemies = ref([...(setup?.enemies ?? [])]);
const player = computed(() => props.battle?.roster.find((entry) => entry.player));
const others = computed(() => props.battle?.roster.filter((entry) => !entry.player) ?? []);
const duplicate = computed(() =>
  props.battle?.roster.some(({ name }) => name === temporaryEnemy.value.trim()),
);
const canStart = computed(
  () =>
    !props.battle ||
    (!props.battle.busy &&
      !!player.value &&
      !player.value.disabled &&
      !duplicate.value &&
      (enemies.value.length > 0 || !!temporaryEnemy.value.trim())),
);
function toggle(event: Event, team: string[]) {
  const select = event.target as HTMLSelectElement;
  const name = select.value;
  select.value = '';
  if (!name) return;
  const index = team.indexOf(name);
  if (index < 0) team.push(name);
  else team.splice(index, 1);
}
function start() {
  if (!canStart.value) return;
  if (!props.battle) return emit('start');
  const enemy = temporaryEnemy.value.trim();
  const scene = environment.value.trim();
  emit('start', {
    allies: [...allies.value],
    enemies: [...enemies.value],
    ...(enemy && { temporaryEnemy: enemy }),
    ...(scene && { environment: scene }),
  });
}
</script>

<template>
  <div class="combat-ready">
    <div class="combat-ready-title">
      <i class="fa-solid fa-hand-fist combat-title-icon" />
      <span>战斗就绪</span>
    </div>

    <div v-if="ready.combatType || ready.environment" class="combat-ready-meta">
      <span v-if="ready.combatType" class="combat-chip"
        >类型 <b>{{ ready.combatType }}</b></span
      >
      <label v-if="battle" class="combat-chip">
        环境
        <input
          v-model="environment"
          placeholder="可选，如雨夜的桥头"
          maxlength="500"
          :disabled="battle.busy"
        />
      </label>
      <span v-else-if="ready.environment" class="combat-chip"
        >环境 <b>{{ ready.environment }}</b></span
      >
    </div>

    <div v-if="battle || ready.allies?.length" class="combat-ready-roster">
      <span class="combat-side-label">【我方】</span>
      <div class="combat-ready-names">
        {{ battle ? [player?.name, ...allies].map(filter).join('、') : ready.allies?.join('、') }}
      </div>
      <select
        v-if="battle && others.length"
        aria-label="选择我方"
        :disabled="battle.busy"
        @change="toggle($event, allies)"
      >
        <option value="">选择同伴</option>
        <option
          v-for="unit in others"
          :key="unit.name"
          :value="unit.name"
          :disabled="!!unit.disabled || enemies.includes(unit.name)"
        >
          {{ allies.includes(unit.name) ? '移除 ' : '' }}{{ filter(unit.name)
          }}{{ unit.disabled ? ' · ' + unit.disabled : '' }}
        </option>
      </select>
    </div>
    <div v-if="battle || ready.enemies?.length" class="combat-ready-roster is-enemy">
      <span class="combat-side-label">【敌方】</span>
      <div class="combat-ready-names">
        {{ battle ? enemies.map(filter).join('、') : ready.enemies?.join('、') }}
      </div>
      <select
        v-if="battle && others.length"
        aria-label="选择敌方"
        :disabled="battle.busy"
        @change="toggle($event, enemies)"
      >
        <option value="">选择对手</option>
        <option
          v-for="unit in others"
          :key="unit.name"
          :value="unit.name"
          :disabled="!!unit.disabled || allies.includes(unit.name)"
        >
          {{ enemies.includes(unit.name) ? '移除 ' : '' }}{{ filter(unit.name)
          }}{{ unit.disabled ? ' · ' + unit.disabled : '' }}
        </option>
      </select>
      <input
        v-if="battle"
        v-model="temporaryEnemy"
        aria-label="临时对手"
        placeholder="可填写一名场外对手"
        maxlength="60"
        :disabled="battle.busy"
      />
    </div>

    <div v-if="battle && (player?.disabled || duplicate)" class="combat-ready-brief" role="alert">
      {{ player?.disabled || '临时对手与在场人物重名' }}
    </div>
    <div v-else-if="ready.bodyText || ready.brief" class="combat-ready-brief">
      {{ ready.bodyText || ready.brief }}
    </div>

    <div class="combat-ready-actions">
      <AppButton variant="primary" size="sm" :disabled="!canStart" @click="start">{{
        battle?.hosting ? '正在开场…' : '开始战斗'
      }}</AppButton>
      <AppButton v-if="battle?.hosting" variant="ghost" size="sm" @click="battle.stop()"
        >停止</AppButton
      >
      <AppButton v-else variant="ghost" size="sm" :disabled="battle?.busy" @click="emit('skip')"
        >跳过战斗</AppButton
      >
    </div>
  </div>
</template>

<style scoped>
.combat-ready {
  width: min(48rem, 100%);
  min-height: 0;
  overflow: auto;
  margin: auto;
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--theme-spacing-md);
  padding: var(--theme-spacing-2xl);
}
.combat-ready input,
.combat-ready select {
  min-width: 0;
  max-width: 100%;
  font: inherit;
  font-size: 0.8125rem;
  color: var(--theme-text-primary);
  background: var(--theme-content-bg);
  border: 1px solid var(--theme-card-border);
  border-radius: var(--theme-radius-sm);
  padding: var(--theme-spacing-xs) var(--theme-spacing-sm);
}
.combat-chip input {
  background: transparent;
  border: 0;
  padding: 0;
}
.combat-ready-title {
  grid-column: 1 / -1;
  display: flex;
  align-items: center;
  gap: var(--theme-spacing-sm);
  font-family: var(--theme-font-title);
  font-size: 1.35rem;
  font-weight: 700;
  color: var(--theme-text-primary);
  padding-bottom: var(--theme-spacing-md);
  border-bottom: 1px solid var(--theme-card-border);
}
.combat-title-icon {
  color: var(--theme-primary);
  font-size: 1rem;
}
.combat-ready-meta {
  grid-column: 1 / -1;
  display: flex;
  flex-wrap: wrap;
  gap: var(--theme-spacing-sm);
}
.combat-chip {
  font-size: 0.8125rem;
  color: var(--theme-text-secondary);
  padding: var(--theme-spacing-xs) var(--theme-spacing-sm);
  background: var(--theme-surface-muted);
  border: 1px solid var(--theme-card-border);
  border-radius: var(--theme-radius-full);
}
.combat-chip b {
  color: var(--theme-text-primary);
}
.combat-ready-roster {
  display: flex;
  min-width: 0;
  overflow-wrap: anywhere;
  flex-direction: column;
  gap: var(--theme-spacing-xs);
  padding: var(--theme-spacing-md);
  border: 1px solid var(--theme-card-border);
  border-radius: var(--theme-radius-md);
  background: var(--theme-card-bg);
  box-shadow: var(--paper-stack);
}
.combat-ready-roster.is-enemy {
  border-color: color-mix(in srgb, var(--theme-error) 35%, var(--theme-card-border));
}
.combat-side-label {
  font-size: 0.75rem;
  color: var(--theme-text-muted);
  font-weight: 600;
}
.combat-ready-names {
  font-size: 0.8125rem;
  color: var(--theme-text-primary);
  line-height: 1.6;
}
.combat-ready-brief {
  grid-column: 1 / -1;
  font-size: 0.8125rem;
  color: var(--theme-text-secondary);
  line-height: 1.7;
  border: 1px solid var(--theme-card-border);
  border-radius: var(--theme-radius-md);
  padding: var(--theme-spacing-md);
  background: color-mix(in srgb, var(--theme-primary) 4%, var(--theme-card-bg));
}
.combat-ready-actions {
  grid-column: 1 / -1;
  display: flex;
  justify-content: flex-end;
  gap: var(--theme-spacing-sm);
}

@media (max-width: 640px) {
  .combat-ready {
    grid-template-columns: 1fr;
    padding: var(--theme-spacing-xl) var(--theme-spacing-lg);
  }
  .combat-ready-title,
  .combat-ready-meta,
  .combat-ready-brief {
    grid-column: 1;
  }
}
</style>
