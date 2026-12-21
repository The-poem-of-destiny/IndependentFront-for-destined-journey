<script setup lang="ts">
import { computed, nextTick, onUnmounted, ref, shallowRef, watch } from 'vue';
import { FloorStore } from '@engine/turn/floor-store';
import { exportFloorBackup } from '@engine/turn/floor-backup';
import { useNsfwText } from '@ui/composables/useNsfwText';
import { turnNarrativeText } from '@ui/lib/turn-narrative';
import AppButton from '../shared/AppButton.vue';
import AppModal from '../shared/AppModal.vue';
import FormSelect from '../shared/form/FormSelect.vue';
import TurnNarrative from './TurnNarrative.vue';

const props = defineProps<{ saveId: string }>();
const emit = defineEmits<{ close: [] }>();
const filter = useNsfwText();
const view = shallowRef<Awaited<ReturnType<FloorStore['branch']>>>();
const transcript = ref<HTMLElement>();
const busy = ref('');
const error = ref('');
const status = ref('');
let epoch = 0;

const options = computed(() => {
  const current = view.value;
  if (!current) return [];
  const index = new Map(current.floors.map((f, i) => [f.id, i]));
  return current.floors.map((f, i) => {
    const from = f.parentId === null ? '#0 序章' : '#' + i + ' ← #' + index.get(f.parentId);
    const label = f.id === current.head.headId ? '当前进度 · ' : '';
    // 重抽时输入通常相同，优先显示回复片段以区分兄弟分支。
    const summary = (turnNarrativeText(filter(f.data.text)) || filter(f.data.input))
      .replace(/\s+/g, ' ')
      .slice(0, 38);
    return { value: f.id, label: label + from + ' · ' + summary };
  });
});

async function run(label: string, task: (store: FloorStore, ticket: number) => Promise<void>) {
  if (busy.value) return;
  const ticket = ++epoch;
  busy.value = label;
  error.value = '';
  status.value = '';
  const store = new FloorStore();
  try {
    await task(store, ticket);
  } catch (reason) {
    if (epoch === ticket)
      error.value = reason instanceof Error ? reason.message : '无法读取原卡存档';
  } finally {
    store.close();
    if (epoch === ticket) busy.value = '';
  }
}

// 只取指定楼层的父链。查阅兄弟分支不会修改活动指针，也不加载任何卡片或规则。
function read(id?: string) {
  return run('正在读取分支', async (store, ticket) => {
    const result = await store.branch(props.saveId, id);
    if (epoch !== ticket) return;
    if (!result) throw new Error('此原卡存档不存在，请重新读取目录。');
    view.value = result;
    await nextTick();
    const el = transcript.value;
    const target = el?.lastElementChild as HTMLElement | null;
    if (el && target && epoch === ticket) el.scrollTop = target.offsetTop;
  });
}

function backup() {
  return run('正在准备备份', async (store, ticket) => {
    const text = await exportFloorBackup(store, props.saveId);
    if (epoch !== ticket) return;
    const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    try {
      const link = document.createElement('a');
      link.href = url;
      link.download = 'pod-if-card-' + Date.now() + '.json';
      link.click();
      status.value = '已生成含全部分支的备份，保留原存档的当前进度。';
    } finally {
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
  });
}

watch(
  () => props.saveId,
  () => {
    view.value = undefined;
    busy.value = '';
    void read();
  },
  { immediate: true },
);
onUnmounted(() => {
  epoch++;
});
</script>

<template>
  <AppModal open title="查阅原卡存档" size="lg" @close="emit('close')">
    <div class="reader">
      <p>只读模式。查看分支不会改变存档进度。继续游玩需要匹配的原卡和规则。</p>
      <template v-if="view">
        <details>
          <summary>存档与版本信息</summary>
          <p>存档编号 {{ saveId }}</p>
          <p>内容版本 {{ view.floor.data.contentId }}</p>
          <p>备份包含各分支的私人剧情和原始回复，不含未提交的草稿。</p>
        </details>
        <FormSelect
          :model-value="view.floor.id"
          :options="options"
          label="查看至此楼 · 箭头指向父楼"
          :disabled="!!busy"
          @update:model-value="read"
        />
      </template>
      <div class="actions">
        <AppButton size="sm" variant="secondary" :disabled="!!busy" @click="read()">
          {{ view ? '回到存档进度' : '重新读取' }}
        </AppButton>
        <AppButton size="sm" :disabled="!!busy" @click="backup">导出全部分支</AppButton>
      </div>
      <p v-if="busy || status" role="status">{{ busy || status }}</p>
      <p v-if="error" role="alert">{{ filter(error) }}</p>
      <section
        v-if="view"
        ref="transcript"
        class="transcript"
        tabindex="0"
        aria-label="所选分支的已保存正文"
      >
        <article v-for="(floor, index) in view.history" :key="floor.id">
          <header>
            {{ index === 0 ? '序章' : '第 ' + index + ' 楼' }}
            <span v-if="floor.kind === 'local'"> · 本地行动</span>
          </header>
          <p v-if="floor.data.input" class="action">{{ filter(floor.data.input) }}</p>
          <div class="prose"><TurnNarrative :text="filter(floor.data.text)" /></div>
        </article>
      </section>
    </div>
  </AppModal>
</template>

<style scoped>
.reader {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--theme-spacing-md);
  overflow-wrap: anywhere;
}
.reader :deep(select) {
  max-width: 100%;
}
.actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--theme-spacing-sm);
}
p,
details,
header {
  color: var(--theme-text-secondary);
  font-size: 0.875rem;
  line-height: 1.7;
  margin: 0;
}
summary {
  cursor: pointer;
}
[role='alert'] {
  color: var(--theme-error);
}
.transcript {
  position: relative;
  overflow: auto;
  max-height: 47vh;
  padding-inline: var(--theme-spacing-sm);
}
article {
  padding-block: var(--theme-spacing-md);
  border-top: 1px solid var(--theme-card-border);
}
.action,
.prose {
  margin-top: var(--theme-spacing-sm);
  white-space: pre-wrap;
}
.action {
  color: var(--theme-primary);
}
.prose {
  font-family: var(--theme-font-title);
  line-height: 1.7;
}
</style>
