<script setup lang="ts">
import type { ChatLine } from '@ui/lib/turn-chat';

// 把整段历史的渲染依赖与逐字变化的输入、流式预览隔开，不添加影响滚动和定位的 DOM。
defineProps<{ messages: ChatLine[]; floor: boolean }>();
defineSlots<{ default(props: { msg: ChatLine }): unknown }>();
</script>

<template>
  <template v-for="msg in messages" :key="floor ? msg.role + ':' + msg.id : msg.id">
    <slot :msg="msg" />
  </template>
</template>
