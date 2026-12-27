<script setup lang="ts">
import { computed } from 'vue';
import { plainDialogue } from '@engine/story/beautifier';
import { splitTurnNarrative, type TurnSegment } from '@ui/lib/turn-narrative';
import ActionPanel from './ActionPanel.vue';

const props = defineProps<{
  text?: string;
  streaming?: boolean;
  card?: Extract<TurnSegment, { kind: 'card' }>;
}>();
const parts = computed(() =>
  props.card ? [props.card] : splitTurnNarrative(props.text ?? '', props.streaming),
);
</script>

<template>
  <div class="turn-narrative">
    <template v-for="(part, index) in parts" :key="index">
      <ActionPanel v-if="part.kind === 'action'" :raw="part.text" />
      <details v-else-if="part.kind === 'card' && part.character" class="sheet">
        <summary>{{ part.title }}</summary>
        <div class="card-text">{{ part.text }}</div>
      </details>
      <section v-else-if="part.kind === 'card'" class="sheet">
        <strong>{{ part.title }}</strong>
        <div class="card-text">{{ part.text }}</div>
      </section>
      <div v-else class="story-text">{{ plainDialogue(part.text, streaming) }}</div>
    </template>
  </div>
</template>

<style scoped>
.turn-narrative {
  min-width: 0;
  white-space: normal;
  overflow-wrap: anywhere;
}
.story-text,
.card-text {
  white-space: pre-wrap;
}
.sheet {
  margin-block: var(--theme-spacing-md);
  padding: var(--theme-spacing-md);
  border: 1px solid var(--theme-card-border);
  border-radius: var(--theme-radius-md);
  box-shadow: var(--paper-stack);
  background: var(--theme-card-bg);
  font-size: 0.875rem;
  line-height: 1.7;
  color: var(--theme-text-primary);
}
.sheet strong,
.sheet summary {
  font-family: var(--theme-font-title);
  color: var(--theme-primary);
  font-weight: 600;
}
.sheet summary {
  cursor: pointer;
}
.card-text {
  margin-top: var(--theme-spacing-xs);
  font-family: var(--theme-font-body);
}
</style>
