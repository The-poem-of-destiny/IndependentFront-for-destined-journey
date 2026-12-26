import { toRaw } from 'vue';
import { deepEqualVars } from '@engine/ejs/ejs-vars-diff';
import { applyFloorEdit, type EditDraft } from '@engine/turn/actions';
import { changesBetween } from '@engine/turn/changes';
import { checkFloorValues } from '@engine/turn/floor-backup';
import type { Floor } from '@engine/turn/floor-store';
import type { ReplayRules } from '@engine/turn/replay';
import { DANGEROUS_PATH_SEGMENTS } from '@engine/variables/var-resolver';
import type { PlayerEditOp } from '@engine/variables/state-tree-edit';
import type { StateTreeValue } from '@engine/variables/state-tree-projection';
import {
  encodePointerSegment,
  parentPointer,
  type EditorField,
  type EditorNode,
  type PreviewView,
} from '../state-editor-view';

export const editLabel = '手动修改变量';
type Bag = Record<string, unknown>;
const own = (value: object, key: string) => Object.prototype.hasOwnProperty.call(value, key);

/** 每个对象、数组都是可展开的节点，不依赖预置字段表，根节点也能新增字段。 */
export function floorEditorTree(stat: Bag, meta?: Bag): EditorNode[] {
  checkFloorValues(stat);
  function node(
    value: object,
    path: string,
    label: string,
    parentArray: boolean,
    readonly = false,
  ): EditorNode {
    const fields: EditorField[] = [];
    const children: EditorNode[] = [];
    const array = Array.isArray(value);
    for (const [key, entry] of Object.entries(value)) {
      const child = path + '/' + encodePointerSegment(key);
      const name = array ? '[' + key + ']' : key || '（空键）';
      if (entry !== null && typeof entry === 'object') {
        children.push(node(entry, child, name, array, readonly));
      } else {
        fields.push({
          path: child,
          label: name,
          leaf: 'variables',
          value: entry as StateTreeValue,
          control:
            entry === null
              ? 'json'
              : typeof entry === 'number'
                ? 'number'
                : typeof entry === 'boolean'
                  ? 'toggle'
                  : String(entry).includes('\n') || String(entry).length > 50
                    ? 'textarea'
                    : 'text',
          readonly,
          removable: !readonly,
        });
      }
    }
    return {
      path,
      label,
      fields,
      children,
      kind: 'group',
      canAdd: !readonly,
      canRename: !readonly && !!path && !parentArray,
      canRemove: !readonly && !!path,
      container: value,
    };
  }
  const roots = [node(stat, '', '全部变量', false)];
  if (meta && typeof meta === 'object') {
    const pluginSummary: Bag = {};
    for (const [key, label] of [
      ['pluginVariables', '插件变量'],
      ['pluginNews', '插件新闻'],
      ['mapFacts', '插件地块事实'],
      ['pluginFields', '插件扩展字段'],
    ] as const) {
      const val = meta[key];
      if (val && typeof val === 'object' && Object.keys(val as object).length > 0) {
        pluginSummary[label] = val;
      }
    }
    if (Object.keys(pluginSummary).length > 0) {
      roots.push(node(pluginSummary, '/__plugin_meta__', '插件状态（只读）', false, true));
    }
  }
  return roots;
}

export function fieldKey(path: string) {
  return path
    .slice(path.lastIndexOf('/') + 1)
    .replace(/~1/g, '/')
    .replace(/~0/g, '~');
}

export function parseEditorJSON(text: string): StateTreeValue {
  let value: StateTreeValue;
  try {
    value = JSON.parse(text);
  } catch {
    throw new Error('请输入有效 JSON，文本需要双引号。');
  }
  checkFloorValues(value);
  return value;
}

function target(stat: Bag, path: string) {
  if (!path.startsWith('/')) throw new Error('变量路径无效');
  const segments = path.slice(1).split('/').map(fieldKey);
  const key = segments.pop()!;
  let parent = stat;
  for (const segment of segments) {
    if (DANGEROUS_PATH_SEGMENTS.has(segment) || !own(parent, segment))
      throw new Error('变量路径无效');
    const child = parent[segment];
    if (!child || typeof child !== 'object') throw new Error('上级变量已不是对象或数组');
    parent = child as Bag;
  }
  if (DANGEROUS_PATH_SEGMENTS.has(key)) throw new Error('楼层字段名非法');
  return { parent, key };
}

/** 只操作编辑副本。数组插入与删除使用 splice，不能留下空洞或误删同名对象字段。 */
export function changeFloorVariables(parentId: string, ops: readonly PlayerEditOp[]) {
  return (draft: EditDraft) => {
    const before = structuredClone(draft.stat);
    for (const op of ops) {
      if (op.path === '' && op.op === 'replace') {
        if (!op.value || Array.isArray(op.value) || typeof op.value !== 'object')
          throw new Error('变量根节点需要 JSON 对象');
        draft.stat = structuredClone(toRaw(op.value)) as Bag;
        continue;
      }
      const { parent, key } = target(draft.stat, op.path);
      if (Array.isArray(parent) && (!/^(0|[1-9]\d*)$/.test(key) || Number(key) > parent.length))
        throw new Error('数组索引超出范围');
      if (op.op === 'move') {
        if (!op.from || parentPointer(op.from) !== parentPointer(op.path) || Array.isArray(parent))
          throw new Error('改名只能在同一个对象内进行');
        const from = fieldKey(op.from);
        if (DANGEROUS_PATH_SEGMENTS.has(from) || !own(parent, from))
          throw new Error('原字段已不存在');
        if (own(parent, key)) throw new Error('已有同名字段');
        parent[key] = parent[from];
        delete parent[from];
      } else if (op.op === 'add') {
        const value = structuredClone(toRaw(op.value));
        if (Array.isArray(parent)) parent.splice(Number(key), 0, value);
        else {
          if (own(parent, key)) throw new Error('已有同名字段');
          parent[key] = value;
        }
      } else {
        if (!own(parent, key)) throw new Error('原字段已不存在');
        if (op.op === 'replace') parent[key] = structuredClone(toRaw(op.value));
        else if (op.op === 'remove') {
          if (Array.isArray(parent)) parent.splice(Number(key), 1);
          else delete parent[key];
        } else throw new Error('不支持的编辑操作');
      }
    }
    if (!deepEqualVars(before, draft.stat)) draft.meta.editorUndo = parentId;
  };
}

/** 与提交走同一规则、同一随机种子；预览列的是原卡转换和本地自动化之后的真实变化。 */
export function previewFloorVariables(
  active: Floor,
  rules: ReplayRules | undefined,
  ops: readonly PlayerEditOp[],
  seed: number,
): PreviewView {
  try {
    if (!rules) throw new Error('尚未载入此存档的原卡规则');
    const base = toRaw(active.data);
    if (rules.contentId !== base.contentId && !rules.compatibleIds?.includes(base.contentId))
      throw new Error('内容版本已变化');
    const change = changeFloorVariables(active.id, ops);
    const candidate = applyFloorEdit(
      { ...rules, contentId: base.contentId },
      base,
      editLabel,
      change,
      seed,
    );
    const changes = candidate ? changesBetween(base.stat, candidate.stat) : [];
    if (!changes.length) throw new Error('按原卡规则转换后没有变量变化');
    return {
      ok: true,
      reasons: [],
      rows: changes.map(({ path, before, after }) => ({
        path,
        op: before === undefined ? '新增' : after === undefined ? '删除' : '修改',
        before: before === undefined ? '（无）' : JSON.stringify(before),
        after: after === undefined ? '（删除）' : JSON.stringify(after),
        status: '已应用',
      })),
    };
  } catch (error) {
    return { ok: false, rows: [], reasons: [error instanceof Error ? error.message : '试算失败'] };
  }
}
