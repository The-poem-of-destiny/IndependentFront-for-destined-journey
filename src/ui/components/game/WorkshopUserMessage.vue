<script setup lang="ts">
import { computed } from 'vue';
import type { BeautifierRule } from '@engine/types/types';
import { compileBeautifierSegments } from '@engine/story/beautifier';
import { useFloorUI } from '@ui/lib/floor-ui';
import { useWorkshopCards } from '@ui/lib/workshop-cards';
import BeautifierFrame from './BeautifierFrame.vue';

const props = defineProps<{
  text: string;
  messageId: string;
  rules: BeautifierRule[];
  depth: number;
  forwardContextMenu?: boolean;
}>();
const emit = defineEmits<{ resize: [height: number] }>();
const floor = useFloorUI();
const cards = useWorkshopCards();
const floorId = computed(() => {
  if (!props.messageId.startsWith('input:')) return;
  const id = props.messageId.slice('input:'.length);
  return floor?.view?.history.some((entry) => entry.id === id) ? id : undefined;
});
const segments = computed(() => {
  if (!floorId.value) return [props.text];
  const parts = compileBeautifierSegments(props.text, 'maintext', props.rules, {
    userInput: true,
    workshopUser: cards?.workshopUser,
    depth: props.depth,
    escapeCaptures: cards?.interactive.value,
  });
  return parts.map((segment) => {
    if (segment.kind === 'text') return segment.text;
    if (!segment.replacement) return '';
    // 零宽脚本常被作者包在隐藏容器中。保留授权生命周期，不占高度或接收点击。
    const hidden =
      !segment.source &&
      /^\s*<(?:script\b[^>]*>[\s\S]*?<\/script\s*>\s*$|\w+\b[^>]*(?:\shidden\b|style=["'][^"']*display\s*:\s*none\b))/i.test(
        segment.replacement,
      );
    if (hidden && !cards?.interactive.value.has(segment.ruleId)) return '';
    return { segment, hidden, card: cards?.cards.value.get(segment.ruleId) };
  });
});
</script>

<template>
  <span class="bubble-text">
    <template v-for="(part, index) in segments" :key="index">
      <template v-if="typeof part === 'string'">{{ part }}</template>
      <span v-else :hidden="part.hidden" :inert="part.hidden">
        <BeautifierFrame
          :markup="part.segment.replacement"
          :rule-name="part.segment.ruleName"
          :match="part.segment"
          :message-id="floorId"
          :user="true"
          :workshop="part.card"
          :forward-context-menu="forwardContextMenu"
          :loading="part.hidden ? 'eager' : 'lazy'"
          scripts="block"
          hardened
          @resize="emit('resize', $event)"
        />
      </span>
    </template>
  </span>
</template>

<style scoped>
.bubble-text {
  white-space: pre-line;
}
</style>
