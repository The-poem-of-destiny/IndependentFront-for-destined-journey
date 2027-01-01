<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, shallowRef, toRaw } from 'vue';
import { FloorStore, type Floor, type FloorData, type Head } from '@engine/turn/floor-store';
import { openReference, replay, type ReplayRules } from '@engine/turn/replay';
import { stripStoryBackgrounds } from '@engine/story/story-backgrounds';

const props = defineProps<{ rules: ReplayRules }>();
const db = new FloorStore();
const saveId = 'lab-' + props.rules.contentId;
type View = NonNullable<Awaited<ReturnType<FloorStore['read']>>>;
const view = shallowRef<View>();
const selected = computed(() => view.value?.floor);
const busy = ref(false);
const error = ref('');
const input = ref('');
const raw = ref('');
const draft = shallowRef<{ expected: Head; parent: string; id: string; data: FloorData }>();
const reading = ref('背包');

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}
const hero = computed(() => record(selected.value?.data.stat.主角));
const world = computed(() => record(selected.value?.data.stat.世界));
const people = computed(() => record(selected.value?.data.stat.关系列表));
const bag = computed(() => record(hero.value.背包));
const gift = '银戒指';
const npc = '弗洛洛';
const giftInput = '将银戒指交给' + npc;
const branches = computed(() =>
  [...(view.value?.floors ?? [])].sort(
    (a, b) =>
      Number(a.data.runtime.messageId) - Number(b.data.runtime.messageId) ||
      a.id.localeCompare(b.id),
  ),
);
const giftParent = computed(() =>
  selected.value?.data.runtime.giftExample
    ? branches.value.find((f) => f.id === selected.value?.parentId)
    : selected.value,
);
const canGift = computed(() => !!record(record(giftParent.value?.data.stat.主角).背包)[gift]);
function label(floor: Floor) {
  const n = Number(floor.data.runtime.messageId) / 2;
  return n === 0
    ? '第 0 楼 · 开场'
    : '第 ' +
        n +
        ' 楼 · ' +
        (floor.data.runtime.giftExample
          ? floor.data.operations.length
            ? '收下戒指'
            : '拒绝赠礼'
          : floor.data.input);
}
async function run(action: () => Promise<void>) {
  if (busy.value) return;
  busy.value = true;
  error.value = '';
  try {
    await action();
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e);
  } finally {
    busy.value = false;
  }
}
async function refresh() {
  view.value = await db.read(saveId);
}
async function init() {
  await refresh();
  if (!view.value) {
    await db.start(saveId, openReference(toRaw(props.rules)).data);
    await refresh();
  }
}
async function save() {
  const pending = draft.value;
  if (!pending) return;
  await db.commit(saveId, pending.expected, pending.parent, pending.id, pending.data);
  await refresh();
  draft.value = undefined;
  input.value = '';
  raw.value = '';
}
function apply(
  parent: Floor,
  action: string,
  response: string,
  seed?: number,
  giftExample = false,
) {
  return run(async () => {
    if (!view.value || draft.value) return;
    const data = replay(
      toRaw(props.rules),
      parent.data,
      action,
      response,
      seed ?? crypto.getRandomValues(new Uint32Array(1))[0],
    );
    if (giftExample) data.runtime.giftExample = true;
    draft.value = { parent: parent.id, id: crypto.randomUUID(), expected: view.value.head, data };
    await save();
  });
}
function example(kind: 'prepare' | 'accept' | 'refuse') {
  const parent = kind === 'prepare' ? selected.value : giftParent.value;
  if (!parent) return;
  const action = kind === 'prepare' ? '取得银戒指' : giftInput;
  const ops =
    kind === 'prepare'
      ? [{ op: 'insert', path: '/主角/背包/' + gift, value: { 数量: 1 } }]
      : kind === 'accept'
        ? [{ op: 'move', from: '/主角/背包/' + gift, to: '/关系列表/' + npc + '/背包/' + gift }]
        : [];
  const body =
    kind === 'prepare'
      ? '获得一枚银戒指。'
      : kind === 'accept'
        ? npc + '收下了银戒指。'
        : npc + '拒绝了赠礼，银戒指仍在你的背包中。';
  return apply(
    parent,
    action,
    body + '<UpdateVariable><JSONPatch>' + JSON.stringify(ops) + '</JSONPatch></UpdateVariable>',
    42,
    kind !== 'prepare',
  );
}
function checkout(id: string) {
  return run(async () => {
    if (!view.value) return;
    await db.checkout(saveId, view.value.head, id);
    await refresh();
  });
}
onMounted(() => run(init));
onUnmounted(() => db.close());
</script>
<template>
  <main>
    <header>
      <div>
        <small>命定之诗 · {{ rules.plan.version }}</small>
        <h1>楼层回放</h1>
      </div>
      <span>本地测试档 · 不调用模型</span>
    </header>
    <p v-if="error" role="alert">{{ error }}</p>
    <div v-if="draft && !busy" class="row">
      <button @click="run(save)">重试保存</button>
      <button
        @click="
          draft = undefined;
          run(refresh);
        "
      >
        放弃候选并重新读取
      </button>
    </div>
    <div v-if="selected" class="desk">
      <article>
        <small>{{ world.时间 }}</small>
        <h2>{{ label(selected) }}</h2>
        <p class="place">{{ world.地点 }}</p>
        <div :key="selected.id" class="story">{{ stripStoryBackgrounds(selected.data.text) }}</div>
        <fieldset :disabled="busy || !!draft">
          <legend>赠礼演示</legend>
          <div class="row">
            <button
              :disabled="!!bag[gift] || !!record(record(people[npc]).背包)[gift]"
              @click="example('prepare')"
            >
              取得银戒指
            </button>
            <button :disabled="!canGift" @click="example('accept')">收下戒指</button>
            <button :disabled="!canGift" @click="example('refuse')">拒绝赠礼</button>
          </div>
          <p>收下和拒绝从同一个赠礼前快照结算。可反复切换两种结果。</p>
        </fieldset>
        <details>
          <summary>回放其他回复</summary>
          <fieldset :disabled="busy || !!draft">
            <label>玩家输入<input v-model="input" /></label>
            <label
              >完整回复<textarea
                v-model="raw"
                rows="6"
                placeholder="正文及 UpdateVariable、JSONPatch 更新块"
              />
            </label>
            <button :disabled="!input.trim() || !raw.trim()" @click="apply(selected, input, raw)">
              校验并保存为下一楼
            </button>
          </fieldset>
        </details>
        <details>
          <summary>结算记录 · {{ selected.data.operations.length }} 条操作</summary>
          <p v-for="w in selected.data.runtime.warnings as string[]" :key="w">{{ w }}</p>
          <pre>{{ JSON.stringify(selected.data.operations, null, 2) }}</pre>
        </details>
      </article>
      <aside>
        <div class="row">
          <button
            v-for="key in ['背包', '关系']"
            :key="key"
            :aria-pressed="reading === key"
            @click="reading = key"
          >
            {{ key }}
          </button>
        </div>
        <section v-if="reading === '背包'" aria-label="玩家背包">
          <h3>主角 · {{ hero.金钱 }} 金钱</h3>
          <p v-if="!Object.keys(bag).length">背包为空</p>
          <p v-for="(item, name) in bag" :key="name">{{ name }} × {{ record(item).数量 }}</p>
        </section>
        <section v-else aria-label="人物关系">
          <div v-for="(person, name) in people" :key="name">
            <h3>{{ name }} · 好感度 {{ record(person).好感度 }}</h3>
            <p v-if="!Object.keys(record(record(person).背包)).length">背包为空</p>
            <p v-for="(item, key) in record(record(person).背包)" :key="key">
              {{ key }} × {{ record(item).数量 }}
            </p>
          </div>
        </section>
        <h2>历史分支</h2>
        <div class="row">
          <button
            :disabled="selected.parentId == null || busy || !!draft"
            @click="selected.parentId !== null && checkout(selected.parentId)"
          >
            回退一楼
          </button>
          <button :disabled="busy || !!draft" @click="run(refresh)">重新读取</button>
        </div>
        <nav>
          <button
            v-for="f in branches"
            :key="f.id"
            :aria-current="f.id === selected.id ? 'step' : undefined"
            :disabled="busy || !!draft"
            @click="checkout(f.id)"
          >
            {{ label(f)
            }}<small v-if="f.parentId !== null"
              >{{ f.parentId.slice(0, 6) }} → {{ f.id.slice(0, 6) }}</small
            >
          </button>
        </nav>
      </aside>
    </div>
  </main>
</template>
<style scoped>
:global(body) {
  margin: 0;
  background: var(--theme-window-bg);
  color: var(--theme-text-primary);
  font: 16px/1.7 var(--theme-font-body);
}
main {
  max-width: 1120px;
  margin: auto;
  padding: clamp(14px, 4vw, 54px);
  overflow-wrap: anywhere;
}
header,
.row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px;
}
header {
  justify-content: space-between;
  margin-bottom: 24px;
}
h1,
h2,
h3 {
  font-family: var(--theme-font-title);
  margin: 0.3em 0;
}
h2 {
  font-size: 1.3rem;
}
small,
summary,
h3 {
  color: var(--theme-primary);
}
header span,
p,
nav small {
  font-size: 0.9rem;
  color: var(--theme-text-secondary);
}
.desk {
  display: grid;
  grid-template-columns: minmax(0, 1.9fr) minmax(280px, 1fr);
  gap: 18px;
  align-items: start;
}
article,
aside {
  background: var(--theme-card-bg);
  border: 1px solid var(--theme-card-border);
  padding: clamp(16px, 2.5vw, 32px);
  border-radius: 14px;
  min-width: 0;
}
.story,
pre,
nav,
section {
  white-space: pre-wrap;
  overflow: auto;
  max-height: 36vh;
}
.story {
  font-family: var(--theme-font-title);
  line-height: 2.1;
  padding: 18px 0;
  border-block: 1px solid var(--theme-card-border);
}
fieldset {
  border: 0;
  padding: 0;
  margin: 20px 0;
  min-width: 0;
}
legend {
  margin-bottom: 10px;
}
button,
input,
textarea {
  border: 1px solid var(--theme-card-border);
  border-radius: 8px;
  background: var(--theme-surface-muted);
  color: inherit;
  cursor: pointer;
  padding: 8px 14px;
  font: inherit;
  font-size: 0.9rem;
  overflow-wrap: anywhere;
}
input,
textarea,
nav button {
  width: 100%;
  display: block;
  box-sizing: border-box;
  text-align: left;
  margin: 8px 0;
}
nav small {
  display: block;
}
button:enabled:hover,
[aria-pressed='true'],
[aria-current='step'] {
  background: var(--theme-primary-bg);
  border-color: var(--theme-primary);
  color: var(--theme-primary);
}
button:disabled {
  opacity: 0.5;
  cursor: default;
}
[role='alert'] {
  color: var(--theme-error);
  white-space: pre-wrap;
}
summary {
  cursor: pointer;
  padding: 8px 0;
}
section {
  margin: 14px 0 24px;
}
@media (max-width: 760px) {
  .desk {
    grid-template-columns: 1fr;
  }
}
</style>
