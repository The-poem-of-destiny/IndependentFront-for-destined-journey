import { deepEqualVars } from '@engine/ejs/ejs-vars-diff';
import type { EditDraft } from '@engine/turn/actions';
import { row, safeKey, type Row } from '@engine/turn/actions/shared';
import { turnAssets, type AssetEditDraft, type SceneAsset } from './turn-overview';

export type AssetChange =
  { kind: 'edit'; draft: AssetEditDraft } | { kind: 'hide' } | { kind: 'delete' };
type Inside = SceneAsset['contents'][number];
type Filter = (text: string) => string;

function conflict(field: string): never {
  throw new Error(`「${field}」包含未显示的内容，不能直接覆盖`);
}

// 不可见标签仍在原位。带显示分支的标签必须保留原文，其他标签仍可增删。
function editedTags(source: unknown = [], tags: string[], filter: Filter) {
  if (!Array.isArray(source)) conflict('标签');
  if (tags.some((tag) => !tag.trim()) || new Set(tags).size !== tags.length)
    throw new Error('标签不能为空或重复');
  const result = [...tags];
  source.forEach((raw, index) => {
    const shown = typeof raw === 'string' ? filter(raw) : '';
    if (!shown) result.splice(index, 0, raw);
    else if (shown !== raw) {
      const at = result.indexOf(shown);
      if (at < 0) conflict('标签');
      result[at] = raw;
    }
  });
  return result;
}

function editedEffects(source: unknown, before: Inside, next: Inside, filter: Filter) {
  const raw = row(source);
  if ((source !== undefined && raw !== source) || raw._隐藏) conflict('效果');
  const result = { ...raw };
  const previous = new Map(before.effects);
  const updated = new Map(next.effects);
  if (updated.size !== next.effects.length) throw new Error('效果名不能重复');
  for (const [key, value] of previous) {
    if (updated.get(key) === value) continue;
    const original = raw[key];
    if (typeof original !== 'string' || filter(original) !== original) conflict('效果');
    delete result[key];
  }
  for (const [key, value] of updated) {
    if (previous.get(key) === value) continue;
    if (!safeKey(key) || !safeKey(key.trim()) || !value.trim())
      throw new Error('请填写有效的效果名与内容');
    if (Object.prototype.hasOwnProperty.call(result, key)) conflict('效果');
    result[key] = value;
  }
  return result;
}

/** 所有写入定位到当前楼层的原始键。只提交改动过的字段，保留未投影的原卡数据。 */
export function changeSceneAsset(
  before: SceneAsset,
  change: AssetChange,
  filter: Filter,
): (draft: EditDraft) => void {
  return ({ stat }) => {
    const current = turnAssets({ stat }, filter).find((asset) => asset.id === before.id);
    if (!current || !deepEqualVars(current, before)) throw new Error('资产已变化，请重新打开');
    const assets = row(row(stat.主角).资产);
    const item = row(assets[current.id]);
    if (change.kind === 'delete') {
      delete assets[current.id];
      return;
    }
    if (change.kind === 'hide') {
      item._隐藏 = !current.hidden;
      return;
    }

    const next = change.draft;
    if (next.hidden !== current.hidden || next.contents.length !== current.contents.length)
      throw new Error('资产结构已变化，请重新打开');
    const patches: [Row, Row][] = [];
    function fields(target: Row, old: SceneAsset | Inside, edit: SceneAsset | Inside) {
      if (old.id !== edit.id || old.name !== edit.name) throw new Error('不能更改资产名称');
      const patch: Row = {};
      patches.push([target, patch]);
      function text(key: string, original: string, value: string) {
        if (value === original) return;
        if (target[key] !== undefined && target[key] !== original) conflict(key);
        patch[key] = value;
      }
      text('品质', old.quality, edit.quality);
      text('描述', old.description, edit.description);
      text('contents' in old ? '总空间' : '总占用空间', old.space, edit.space);
      if (!deepEqualVars(old.tags, edit.tags))
        patch.标签 = editedTags(target.标签, edit.tags, filter);
      return { text, patch };
    }

    const { text } = fields(item, current, next);
    text('类型', current.type, next.type);
    text('位置', current.location, next.location);
    text('结算', current.settlement, next.settlement);
    const inside = row(item.内部资产);
    current.contents.forEach((old, index) => {
      const edit = next.contents[index];
      const target = row(inside[old.id]);
      const { patch } = fields(target, old, edit);
      if (edit.quantity !== old.quantity) {
        if (edit.quantity == null || !Number.isSafeInteger(edit.quantity) || edit.quantity < 0)
          throw new Error('内部资产数量必须是非负整数');
        patch.数量 = edit.quantity;
      }
      if (!deepEqualVars(old.effects, edit.effects))
        patch.效果 = editedEffects(target.效果, old, edit, filter);
    });
    for (const [target, patch] of patches) Object.assign(target, patch);
  };
}
