<script setup lang="ts">
/**
 * 变量修改器（状态树协议 T11，设计 docs/planning/2026-11-22-mvu-projection-protocol-design.md §11）
 *
 * 楼层视图按原卡变量建树，试算和提交共用同一套规则与种子。分支变化时清空草稿与试算。
 * 树、表单、预览共用 state-editor 下的组件，仅以文本显示模型给出的字段及取值。
 */
import { computed, nextTick, onMounted, ref, shallowRef, watch } from 'vue';
import { useFloorUI } from '@ui/lib/floor-ui';
import {
  changeFloorVariables,
  editLabel,
  floorEditorTree,
  previewFloorVariables,
} from './state-editor/floor-editor';
import { useGameStore } from '../../stores/game-store';
import { useStateEditStore } from '../../stores/state-edit-store';
import { useUIStore } from '../../stores/ui-store';
import AppButton from '../shared/AppButton.vue';
import { buildStateTree } from '@engine/variables/state-tree-projection';
import { previewPlayerEdit, type PlayerEditOp } from '@engine/variables/state-tree-edit';
import type { TreeTranslateSnapshot } from '@engine/variables/state-tree-translator';
import {
  buildEditorTree,
  collectDraftOps,
  describeOps,
  describePreview,
  findEditorNode,
  indexEditorFields,
  isFieldDirty,
  parentPointer,
  stateEditorLockReason,
  undoAvailability,
  type EditorNode,
  type FieldDraft,
  type PreviewView,
} from './state-editor-view';
import { resolveEditorFocus } from './state-update-view';
import StateEditorTree from './state-editor/StateEditorTree.vue';
import StateEditorFieldForm from './state-editor/StateEditorFieldForm.vue';
import StateEditorPreview from './state-editor/StateEditorPreview.vue';

const emit = defineEmits<{ close: [] }>();

const floor = useFloorUI();
const game = floor ? undefined : useGameStore();
const stateEdit = floor ? undefined : useStateEditStore();
const ui = useUIStore();

// ═══ 数据：每次打开从库里新读（§11.1） ═══
const snapshot = ref<TreeTranslateSnapshot | null>(null);
const loadState = ref<'loading' | 'ready' | 'error'>('loading');

async function reload() {
  try {
    if (floor) {
      loadState.value = floor.active && nodes.value.length > 0 ? 'ready' : 'error';
      return;
    }
    const snap = await stateEdit!.readStateEditorSnapshot();
    snapshot.value = snap;
    loadState.value = snap ? 'ready' : 'error';
  } catch (err) {
    console.error('[StateEditorPanel] 读取存档状态失败:', err);
    loadState.value = 'error';
  }
}
onMounted(async () => {
  await reload();
  applyFocus(floor ? floor.target : stateEdit!.consumeStateEditorFocus());
});

const latestTurn = computed(() => {
  if (!game) return 0;
  for (let i = game.messages.length - 1; i >= 0; i--) {
    const m = game.messages[i];
    if (m.role === 'user') return m.turn ?? 0;
  }
  return 0;
});

const nodes = computed<EditorNode[]>(() => {
  if (floor) {
    if (!floor.active) return [];
    try {
      return floorEditorTree(floor.stat, floor.meta);
    } catch {
      return [];
    }
  }
  const snap = snapshot.value;
  if (!snap) return [];
  const tree = buildStateTree(
    { characters: snap.characters, profile: snap.profile, turn: latestTurn.value },
    { visibility: { mode: 'all' } },
  );
  return buildEditorTree(tree);
});
const fieldIndex = computed(() => indexEditorFields(nodes.value));

// ═══ 锁定（§11.4） ═══
const lockReason = computed(() =>
  floor
    ? floor.blocked
      ? '当前操作或生成草稿尚未处理完毕'
      : ''
    : stateEditorLockReason({
        isGenerating: game!.isGenerating,
        isRewriting: game!.isRewriting,
        isInCombat: game!.isInCombat,
      }),
);
const locked = computed(() => lockReason.value !== '');

// ═══ 左栏：选中与展开（树本身在 StateEditorTree） ═══
const selectedPath = ref('/主角');
const expanded = ref<Set<string>>(new Set(['', '/主角']));
const fieldForm = ref<InstanceType<typeof StateEditorFieldForm> | null>(null);

function toggle(path: string) {
  const next = new Set(expanded.value);
  if (next.has(path)) next.delete(path);
  else next.add(path);
  expanded.value = next;
}

function select(node: EditorNode) {
  selectedPath.value = node.path;
  focusedField.value = null;
  // 选中带下级的节点顺手展开（收起只走左侧小箭头 / ←）
  if (node.children.length > 0 && !expanded.value.has(node.path)) toggle(node.path);
  fieldForm.value?.cancelStructural();
}

const selected = computed(() => findEditorNode(nodes.value, selectedPath.value));

/**
 * 从更新块跳过来（「在变量修改器中打开此路径」）：选中持有该路径的节点、展开祖先，
 * 路径恰好是字段时滚到那一格并高亮。落点判定在 state-update-view 的 `resolveEditorFocus`。
 */
const focusedField = ref<string | null>(null);
function applyFocus(path: string | null) {
  if (!path) return;
  const focus = resolveEditorFocus(nodes.value, path);
  if (!focus) return;
  selectedPath.value = focus.nodePath;
  expanded.value = new Set([...expanded.value, ...focus.expand]);
  focusedField.value = focus.fieldPath ?? null;
  if (!focus.fieldPath) return;
  void nextTick(() => {
    const el = Array.from(document.querySelectorAll<HTMLElement>('.se-field[data-path]')).find(
      (e) => e.dataset.path === focus.fieldPath,
    );
    el?.scrollIntoView?.({ block: 'center' });
  });
}

// 提交后选中项可能已经没了（删除 / 改名）：退到最近的祖先
watch(
  nodes,
  (list) => {
    if (list.length === 0 || findEditorNode(list, selectedPath.value)) return;
    let p = selectedPath.value;
    while (p && !findEditorNode(list, p)) p = parentPointer(p);
    selectedPath.value = p || list[0].path;
  },
  { immediate: true },
);

// ═══ 右栏：草稿（跨节点保留；编辑在 StateEditorFieldForm） ═══
const drafts = ref<Record<string, FieldDraft>>({});
const tagInputs = ref<Record<string, string>>({});

const dirtyCount = computed(() => {
  let n = 0;
  for (const [path, d] of Object.entries(drafts.value)) {
    const f = fieldIndex.value.get(path);
    if (f && isFieldDirty(f, d)) n++;
  }
  return n;
});

function discardDrafts() {
  drafts.value = {};
  tagInputs.value = {};
  draftErrors.value = [];
}

// ═══ 试算 → 确认 → 提交（§11.2） ═══
const pending = shallowRef<null | {
  ops: PlayerEditOp[];
  view: PreviewView;
  saveId?: string;
  floorId?: string;
  seed?: number;
}>(null);
const draftErrors = ref<string[]>([]);
const committing = ref(false);
const commitReasons = ref<string[]>([]);

function openPreview(ops: PlayerEditOp[]) {
  if (floor) {
    if (!floor.active || locked.value || pending.value || !ops.length) return;
    const seed = crypto.getRandomValues(new Uint32Array(1))[0];
    commitReasons.value = [];
    pending.value = {
      ops,
      seed,
      saveId: floor.saveId,
      floorId: floor.floorId,
      view: previewFloorVariables(floor.active, floor.rules, ops, seed),
    };
    void nextTick(() =>
      document
        .querySelector('[data-testid="state-editor-preview-panel"]')
        ?.scrollIntoView?.({ block: 'nearest' }),
    );
    return;
  }
  const snap = snapshot.value;
  if (!snap || ops.length === 0) return;
  commitReasons.value = [];
  pending.value = { ops, view: describePreview(previewPlayerEdit(ops, snap)) };
}

function previewStructural(changes: PlayerEditOp[]) {
  if (!floor) return openPreview(changes);
  const { ops, errors } = collectDraftOps(fieldIndex.value, new Map(Object.entries(drafts.value)));
  draftErrors.value = errors;
  if (!errors.length) openPreview([...ops, ...changes]);
}

function previewDrafts() {
  const { ops, errors } = collectDraftOps(fieldIndex.value, new Map(Object.entries(drafts.value)));
  draftErrors.value = errors;
  if (errors.length > 0) return;
  if (ops.length === 0) {
    ui.toast('没有改动', 'info');
    return;
  }
  openPreview(ops);
}

function closePreview() {
  pending.value = null;
  commitReasons.value = [];
}

async function confirmCommit() {
  const p = pending.value;
  if (!p || !p.view.ok || committing.value || locked.value) return;
  committing.value = true;
  try {
    if (floor) {
      if (!p.floorId || floor.floorId !== p.floorId || floor.saveId !== p.saveId)
        throw new Error('楼层已切换，请重新试算');
      await floor.edit(editLabel, changeFloorVariables(p.floorId, p.ops), p.seed);
      if (floor.saveId !== p.saveId || floor.floorId === p.floorId)
        throw new Error('未能保存修改，请重新试算');
      fieldForm.value?.cancelStructural();
      const last = p.ops[p.ops.length - 1];
      if (last && (last.op === 'add' || last.op === 'move')) applyFocus(last.path);
    } else {
      const result = await stateEdit!.commitStateEdit(p.ops, describeOps(p.ops));
      if (!result.ok) {
        commitReasons.value = result.reasons;
        return;
      }
    }
    pending.value = null;
    discardDrafts();
    await reload();
    ui.toast('修改已提交', 'success');
  } catch (error) {
    commitReasons.value = [error instanceof Error ? error.message : '修改失败'];
  } finally {
    committing.value = false;
  }
}

// ═══ 撤销（§11.4） ═══
const undoState = computed(() => {
  if (!floor) return undoAvailability(stateEdit!.stateEditUndoStack);
  const current = floor.active;
  const valid =
    current?.data.runtime.kind === 'local' &&
    current.data.text === editLabel &&
    !!current.parentId &&
    floor.meta.editorUndo === current.parentId;
  const reason = !valid
    ? '当前楼层没有可撤销的变量修改'
    : pending.value || dirtyCount.value
      ? '请先处理未提交的修改'
      : '';
  return { canUndo: !reason, reason };
});
const undoLabel = computed(() => {
  if (floor) return editLabel;
  const stack = stateEdit!.stateEditUndoStack;
  return stack.length > 0 ? stack[stack.length - 1].label : '';
});
const undoing = ref(false);

if (floor) {
  watch(
    () => floor.target,
    (path) => applyFocus(path),
  );
  watch([() => floor.saveId, () => floor.floorId], () => {
    closePreview();
    discardDrafts();
    focusedField.value = null;
    fieldForm.value?.cancelStructural();
    void reload();
  });
}

async function undoLast() {
  if (!undoState.value.canUndo || undoing.value || locked.value) return;
  undoing.value = true;
  try {
    if (floor) {
      const current = floor.active;
      if (!current?.parentId) return;
      const previous = await floor.readFloor(current.parentId);
      if (
        previous?.id !== current.parentId ||
        previous.saveId !== current.saveId ||
        floor.floorId !== current.id ||
        floor.saveId !== current.saveId ||
        !undoState.value.canUndo ||
        floor.blocked
      ) {
        throw new Error('原楼层已不可用，请重新打开变量面板');
      }
      await floor.checkout(previous.id);
      if (floor.floorId !== previous.id) return;
    } else {
      const result = await stateEdit!.undoLastStateEdit();
      if (!result.ok) {
        ui.toast(`撤销失败：${result.reasons.join('；')}`, 'error');
        return;
      }
    }
    discardDrafts();
    pending.value = null;
    await reload();
    ui.toast('已撤销上一次修改', 'success');
  } catch (error) {
    ui.toast(error instanceof Error ? error.message : '撤销失败', 'error');
  } finally {
    undoing.value = false;
  }
}
</script>

<template>
  <div class="se">
    <!-- ═══ 页头 ═══ -->
    <div class="se-head">
      <div class="se-head-text">
        <h2 class="se-title">变量</h2>
        <p v-if="floor" class="se-subtitle">编辑当前楼层的原卡变量，确认后保存到新楼层。</p>
        <p v-else class="se-subtitle">查看并手动纠正存档状态。带锁的键由代码维护，不能在这里改。</p>
      </div>
      <button class="se-close" type="button" aria-label="关闭" @click="emit('close')">×</button>
    </div>

    <div v-if="locked" class="se-lock" role="status" data-testid="state-editor-lock">
      <i class="fa-solid fa-lock" aria-hidden="true" />
      <span>{{ lockReason }}，当前只能查看。</span>
    </div>

    <div v-if="loadState === 'loading'" class="se-empty" role="status">正在读取存档状态…</div>
    <div v-else-if="loadState === 'error'" class="se-empty">
      读取存档状态失败
      <AppButton size="sm" variant="secondary" @click="reload()">重试</AppButton>
    </div>

    <div v-else class="se-body">
      <!-- ═══ 左栏：状态树 ═══ -->
      <StateEditorTree
        :nodes="nodes"
        :selected-path="selectedPath"
        :expanded="expanded"
        @select="select"
        @toggle="toggle"
      />

      <!-- ═══ 右栏：编辑表单 ═══ -->
      <section class="se-detail">
        <StateEditorFieldForm
          v-if="selected"
          ref="fieldForm"
          v-model:drafts="drafts"
          v-model:tag-inputs="tagInputs"
          :node="selected"
          :nodes="nodes"
          :locked="locked || (!!floor && !!pending)"
          :focused-field="focusedField"
          :draft-errors="draftErrors"
          :dirty-count="dirtyCount"
          @preview="previewStructural"
          @preview-drafts="previewDrafts"
          @discard="discardDrafts"
        />
        <div v-else class="empty-tab">在左侧选择一个节点</div>

        <!-- ═══ 将要发生的变更（试算） ═══ -->
        <StateEditorPreview
          v-if="pending"
          :view="pending.view"
          :commit-reasons="commitReasons"
          :locked="locked"
          :committing="committing"
          @close="closePreview"
          @confirm="confirmCommit"
        />
      </section>
    </div>

    <!-- ═══ 页脚：撤销 + 回退说明（§11.4） ═══ -->
    <div class="se-foot">
      <AppButton
        size="sm"
        variant="secondary"
        :disabled="locked || !undoState.canUndo"
        :loading="undoing"
        data-testid="state-editor-undo"
        @click="undoLast()"
        >撤销上一次修改</AppButton
      >
      <span class="se-foot-hint">{{
        undoState.canUndo ? `上一次：${undoLabel}` : undoState.reason
      }}</span>
      <span v-if="floor" class="se-foot-note">撤销将切回修改前的楼层，原分支仍然保留。</span>
      <span v-else class="se-foot-note"
        >撤销只保留到本回合结束。回退本轮会连同本轮之后的手改一起丢。</span
      >
    </div>
  </div>
</template>

<style scoped src="./state-editor/state-editor-shared.css"></style>
<style scoped>
.se {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  color: var(--theme-text-primary);
}

/* ═══ 页头 ═══ */
.se-head {
  display: flex;
  align-items: flex-start;
  gap: var(--theme-spacing-md);
  padding: var(--theme-spacing-lg) var(--theme-spacing-xl) var(--theme-spacing-md);
  border-bottom: 1px solid var(--theme-card-border);
}
.se-head-text {
  flex: 1;
  min-width: 0;
}
.se-title {
  margin: 0;
  font-family: var(--theme-font-title);
  font-size: 1.125rem;
  font-weight: 700;
}
.se-subtitle {
  margin: var(--theme-spacing-xs) 0 0;
  font-size: 0.75rem;
  color: var(--theme-text-muted);
}
.se-close {
  width: 36px;
  height: 36px;
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 1.35rem;
  line-height: 1;
  color: var(--theme-text-muted);
  background: none;
  border: none;
  border-radius: var(--theme-radius-sm);
  cursor: pointer;
  transition:
    color var(--theme-transition-fast),
    background var(--theme-transition-fast);
}
.se-close:hover {
  color: var(--theme-text-primary);
  background: var(--theme-tab-hover-bg);
}

.se-lock {
  display: flex;
  align-items: center;
  gap: var(--theme-spacing-sm);
  margin: var(--theme-spacing-md) var(--theme-spacing-xl) 0;
  padding: var(--theme-spacing-sm) var(--theme-spacing-md);
  font-size: 0.8125rem;
  color: var(--theme-warning);
  background: color-mix(in srgb, var(--theme-warning) 10%, transparent);
  border: 1px solid color-mix(in srgb, var(--theme-warning) 30%, transparent);
  border-radius: var(--theme-radius-md);
}

/* ═══ 两栏（左栏外壳样式在 StateEditorTree） ═══ */
.se-body {
  flex: 1;
  min-height: 0;
  display: flex;
  gap: var(--theme-spacing-lg);
  padding: var(--theme-spacing-lg) var(--theme-spacing-xl);
}

.se-detail {
  overflow-y: auto;
  flex: 1;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: var(--theme-spacing-md);
  padding: var(--theme-spacing-lg);
  background: var(--theme-card-bg);
  border: 1px solid var(--theme-card-border);
  border-radius: var(--theme-radius-md);
  box-shadow: var(--paper-stack);
}

/* ═══ 页脚 ═══ */
.se-foot {
  display: flex;
  align-items: center;
  gap: var(--theme-spacing-md);
  flex-wrap: wrap;
  padding: var(--theme-spacing-md) var(--theme-spacing-xl);
  border-top: 1px solid var(--theme-card-border);
  font-size: 0.75rem;
}
.se-foot-hint {
  color: var(--theme-text-secondary);
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  max-width: 24rem;
}
.se-foot-note {
  margin-left: auto;
  color: var(--theme-text-muted);
}

.se-empty {
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: var(--theme-spacing-md);
  color: var(--theme-text-muted);
  font-size: 0.8125rem;
}

@media (prefers-reduced-motion: reduce) {
  .se-close {
    transition: none;
  }
}

/* 窄屏：两栏叠成一栏（左栏宽度在 StateEditorTree） */
@media (max-width: 900px) {
  .se-body {
    flex-direction: column;
    padding: var(--theme-spacing-md);
    overflow-y: auto;
  }
  .se-head,
  .se-foot {
    padding-left: var(--theme-spacing-lg);
    padding-right: var(--theme-spacing-lg);
  }
  .se-detail {
    flex: none;
    overflow: visible;
    padding: var(--theme-spacing-md);
  }
}
</style>
