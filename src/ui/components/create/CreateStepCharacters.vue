<script setup lang="ts">
import { computed, ref } from 'vue';
import { characterLoreEntryUid } from '@engine/character/character-definitions';
import { useNsfwText } from '../../composables/useNsfwText';
import { useCreateStore } from '../../stores/create-store';
const nsfw = useNsfwText();

const store = useCreateStore();
const search = ref('');
const characters = computed(() => [
  ...store.characterDefinitions.map((definition) => {
    const group = store.dlcForCharacter(characterLoreEntryUid(definition));
    return {
      key: 'definition:' + definition.id,
      name: definition.name,
      group,
      checked: store.enabledCharacterDefinitionIds.has(definition.id),
      description: summary(
        group?.description || definition.profile.background || (group ? '' : definition.lore) || '',
      ),
      toggle: () => store.toggleCharacterDefinition(definition.id),
    };
  }),
  ...store.characterEntries.map((entry) => {
    const group = store.dlcForCharacter(entry.uid);
    return {
      key: 'entry:' + entry.uid,
      name: group?.name ?? entry.name,
      group,
      checked: store.enabledCharacterEntryUids.has(entry.uid),
      description: summary(group ? group.description : entry.content),
      toggle: () => store.toggleCharacterEntry(entry.uid),
    };
  }),
]);
const visible = computed(() =>
  characters.value.filter((item) =>
    [item.name, item.group?.name, item.description].some((text) =>
      text?.toLowerCase().includes(search.value.trim().toLowerCase()),
    ),
  ),
);

function toggle(event: Event, item: (typeof characters.value)[number]) {
  // 确认联动前保持上一次勾选，取消时也不会留下虚假的选中态。
  (event.target as HTMLInputElement).checked = item.checked;
  void item.toggle();
}

/** 提取条目内容的纯文本摘要 */
function summary(content: string, maxLen = 160): string {
  // 先按露骨内容开关过滤：下面那步剥 HTML 标签会把 <nsfw> 标记剥掉、留下被包裹的内容
  const cleaned = nsfw(content)
    .replace(/<[^>]+>/g, '')
    .replace(/\{\{[^}]+\}\}/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned.length > maxLen ? cleaned.slice(0, maxLen) + '…' : cleaned;
}
</script>

<template>
  <section class="step-characters">
    <h2 class="step-title">启用角色</h2>
    <div v-if="characters.length" class="toolbar">
      <input
        v-model="search"
        type="search"
        placeholder="搜索角色或 DLC"
        aria-label="搜索角色或 DLC"
      />
      <span
        >已启用
        {{ store.enabledCharacterEntryUids.size + store.enabledCharacterDefinitionIds.size }} /
        {{ characters.length }}</span
      >
    </div>

    <div v-if="!visible.length" class="chars-loading">
      {{ characters.length ? '未找到对应的角色' : '尚无可选角色' }}
    </div>

    <div v-else class="chars-grid">
      <label
        v-for="item in visible"
        :key="item.key"
        class="char-card"
        :class="{ checked: item.checked }"
      >
        <input
          type="checkbox"
          class="char-checkbox"
          :checked="item.checked"
          @change="toggle($event, item)"
        />
        <div class="char-info">
          <div class="char-name">
            {{ item.name }}
            <small v-if="item.group"
              >DLC{{ item.group.name === item.name ? '' : ' · ' + item.group.name }}</small
            >
          </div>
          <div v-if="item.description" class="char-summary">{{ item.description }}</div>
          <small v-if="item.group?.requires.length"
            >前置　{{ item.group.requires.join('、') }}</small
          >
        </div>
      </label>
    </div>
  </section>
</template>

<style scoped>
.step-characters {
  height: 100%;
  display: flex;
  flex-direction: column;
}

.step-title {
  font-family: var(--theme-font-title, serif);
  color: var(--theme-text-primary);
  font-size: 1.3rem;
  margin: 0 0 var(--theme-spacing-xs);
}

.toolbar {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 0.5rem;
  font-size: 0.8125rem;
  color: var(--theme-text-secondary);
  margin: 0 0 var(--theme-spacing-md);
}
.toolbar input {
  border: 1px solid var(--theme-card-border);
  background: var(--theme-card-bg);
  color: var(--theme-text-primary);
  border-radius: var(--theme-radius-sm);
  padding: 0.65rem;
  width: min(60%, 22rem);
}
.char-info small {
  color: var(--theme-primary);
  font-size: 0.76rem;
  font-weight: 400;
}

.chars-loading {
  text-align: center;
  padding: var(--theme-spacing-xl);
  color: var(--theme-text-muted);
  font-size: 0.875rem;
}

.chars-grid {
  flex: 1;
  overflow-y: auto;
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 260px), 1fr));
  gap: var(--theme-spacing-sm);
  align-content: start;
}

.char-card {
  display: flex;
  align-items: flex-start;
  gap: var(--theme-spacing-sm);
  padding: var(--theme-spacing-sm) var(--theme-spacing-md);
  border: 1px solid var(--theme-card-border);
  border-radius: var(--theme-radius-sm);
  background: var(--theme-card-bg);
  cursor: pointer;
  transition: border-color var(--theme-transition-fast);
}

.char-card:hover {
  border-color: var(--theme-primary);
}

.char-card.checked {
  border-color: var(--theme-primary);
  background: color-mix(in srgb, var(--theme-primary) 8%, var(--theme-card-bg));
}

.char-checkbox {
  margin-top: var(--theme-spacing-xs);
  flex-shrink: 0;
  accent-color: var(--theme-primary);
}

.char-info {
  min-width: 0;
  overflow-wrap: anywhere;
}

.char-name {
  font-size: 0.875rem;
  font-weight: 600;
  margin-bottom: var(--theme-spacing-xs);
}

.char-summary {
  font-size: 0.75rem;
  color: var(--theme-text-muted);
  line-height: 1.4;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
</style>
