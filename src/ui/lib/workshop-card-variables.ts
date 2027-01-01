import { deepEqualVars } from '@engine/ejs/ejs-vars-diff';
import { checkFloorValues, MAX_FLOOR_DEPTH } from '@engine/turn/floor-backup';
import { workshopBookId } from '@engine/workshop/workshop-types';
import { confirmDialog } from './confirm-dialog';
import type { FloorUI } from './floor-ui';
import { workshopInventory } from './workshop-card-inventory';
import { workshopSection } from './workshop-card-section';

type Fields = Record<string, unknown>;
type Filter = (text: string) => string;
type Variables = { message: Fields & { stat_data: Fields }; chat: Fields };
const limit = 256 * 1024;
const depth = MAX_FLOOR_DEPTH - 32;

function record(value: unknown): value is Fields {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function validate(value: unknown): asserts value is Variables {
  if (
    !record(value) ||
    Object.keys(value).length !== 2 ||
    !record(value.message) ||
    !record(value.message.stat_data) ||
    !record(value.chat)
  )
    throw new Error('工坊变量格式错误');
  // 与存档导入、备份共用凭据和危险键校验，并预留快照外层的嵌套空间。
  checkFloorValues(value, depth);
}

function stored(meta: Fields, key: string): Variables {
  const all = meta.workshopVariables;
  if (all !== undefined && !record(all)) throw new Error('工坊变量存储异常');
  const data = all?.[key];
  if (data === undefined) return { message: { stat_data: {} }, chat: {} };
  validate(data);
  return data;
}

/** 仅读取本作品随分支保存的变量，主角和命运点始终取自游戏。读取失败时不给帧提供可写快照。 */
export function workshopVariables(
  floor: Pick<FloorUI, 'stat' | 'meta'>,
  projectId: string,
  filter: Filter,
): string {
  try {
    const { message, chat } = stored(floor.meta, workshopBookId(projectId));
    const { 主角, 命运点数 } = floor.stat;
    const snapshot = {
      message: { ...message, stat_data: { ...message.stat_data, 主角, 命运点数 } },
      chat,
    };
    validate(snapshot);
    const json = JSON.stringify(snapshot, (_, value) =>
      typeof value === 'string' ? filter(value) : value,
    );
    return json.length <= limit ? json : '';
  } catch {
    return '';
  }
}

function parse(json: string): Variables {
  if (!json || json.length > limit) throw new Error('工坊变量为空或过大');
  let data: unknown;
  try {
    data = JSON.parse(json);
  } catch {
    throw new Error('工坊变量格式错误');
  }
  validate(data);
  return data;
}

function extension({ message, chat }: Variables): Variables {
  const data = { ...message.stat_data };
  delete data.主角;
  delete data.命运点数;
  return { message: { ...message, stat_data: data }, chat };
}

// 旧模板会把同一笔交易同步写到多个作用域。只去掉本次新增、与正式数据相同的副本。
function removeNewMirrors(source: Variables, proposal: Variables) {
  const original = source.chat.stat_data;
  const data = proposal.chat.stat_data;
  if (!record(data)) return;
  const previous = record(original) ? original : {};
  const current = proposal.message.stat_data;
  if (
    !Object.prototype.hasOwnProperty.call(previous, '命运点数') &&
    data.命运点数 === current.命运点数
  )
    delete data.命运点数;
  if (record(data.主角) && record(current.主角)) {
    const prior = record(previous.主角) ? previous.主角 : {};
    for (const name of ['背包', '装备']) {
      if (
        !Object.prototype.hasOwnProperty.call(prior, name) &&
        deepEqualVars(data.主角[name], current.主角[name])
      )
        delete data.主角[name];
    }
    if (!Object.prototype.hasOwnProperty.call(previous, '主角') && !Object.keys(data.主角).length)
      delete data.主角;
  }
  if (!Object.prototype.hasOwnProperty.call(source.chat, 'stat_data') && !Object.keys(data).length)
    delete proposal.chat.stat_data;
  // 有的加载器把所有旧路径也初始化为空容器。只略去两个作用域同步新增的空别名。
  const empty = (v: unknown) => record(v) && !Object.keys(v).length;
  for (const path of ['主角', 'stat_data', '']) {
    const target = (scope: Fields) => (path ? scope[path] : scope);
    const message = target(proposal.message);
    const chat = target(proposal.chat);
    if (!record(message) || !record(chat)) continue;
    const oldMessage = target(source.message),
      oldChat = target(source.chat);
    for (const key of ['背包', '装备']) {
      if ((record(oldMessage) && key in oldMessage) || (record(oldChat) && key in oldChat))
        continue;
      if (empty(message[key]) && empty(chat[key])) {
        delete message[key];
        delete chat[key];
      }
    }
    if (!path) continue;
    if (oldMessage === undefined && empty(message)) delete proposal.message[path];
    if (oldChat === undefined && empty(chat)) delete proposal.chat[path];
  }
}

// 回写的是帧收到的过滤副本。未改的部分保留原始值，不能借替换父对象删掉不可见的文字。
function preserve(raw: unknown, shown: unknown, next: unknown): unknown {
  if (typeof raw === 'string' && raw !== shown) {
    if (next !== shown) throw new Error('不能改写含有隐藏文字的变量');
    return raw;
  }
  if (raw && typeof raw === 'object') {
    const previous = shown as Fields;
    const output = next && typeof next === 'object' ? (next as Fields) : undefined;
    for (const [name, value] of Object.entries(raw)) {
      const result = preserve(value, previous?.[name], output?.[name]);
      if (output && result !== output[name]) output[name] = result;
    }
  }
  return next;
}

function label(text: string) {
  return text
    .replace(/[\s\u202a-\u202e\u2066-\u2069]+/g, ' ')
    .trim()
    .slice(0, 48);
}

function describe(scope: string, a: Fields, b: Fields, filter: Filter): string[] {
  const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])].filter(
    (k) => !deepEqualVars(a[k], b[k]),
  );
  if (!keys.length) return [];
  const names = keys
    .slice(0, 3)
    .map((key) => label(filter(key)))
    .join('、');
  return [scope + ' · ' + names + (keys.length > 3 ? '等 ' + keys.length + ' 项' : '')];
}

interface WriteRequest {
  floor: FloorUI;
  projectId: string;
  projectName: string;
  messageId: string;
  before: string;
  after: string;
  authorized: () => boolean;
  filter: Filter;
  inventory?: boolean;
  section?: boolean;
}

/** 同一手势中的消息变量、聊天变量、物品和点数合并为一个可回退的本地楼层。 */
export async function commitWorkshopVariables({
  floor,
  projectId,
  projectName,
  messageId,
  before,
  after,
  authorized,
  filter,
  inventory = false,
  section = false,
}: WriteRequest): Promise<void> {
  const { saveId, floorId } = floor;
  const revision = floor.view?.head.revision;
  function check() {
    if (!authorized()) throw new Error('工坊写入权限已失效');
    const view = floor.view;
    if (
      !view ||
      !saveId ||
      !floorId ||
      !messageId ||
      !projectId ||
      saveId !== floor.saveId ||
      floorId !== floor.floorId ||
      saveId !== floor.active?.saveId ||
      floorId !== floor.active.id ||
      !Number.isSafeInteger(revision) ||
      view.head.revision !== revision ||
      view.head.headId !== floorId ||
      !before ||
      before !== workshopVariables(floor, projectId, filter)
    )
      throw new Error('存档或变量已变化，请重新操作');
    let index = view.history.length - 1;
    while (index >= 0 && view.history[index].kind === 'local') index--;
    if (view.history[index]?.id !== messageId)
      throw new Error('只有当前正文的工坊卡片可以修改存档');
  }
  if (floor.blocked) throw new Error('请先结束当前操作');
  check();
  const source = parse(before);
  const proposal = parse(after);
  const a = source.message.stat_data;
  const b = proposal.message.stat_data;
  const heroChanged = !deepEqualVars(a.主角, b.主角);
  const edit =
    heroChanged && section === true ? workshopSection(floor, a.主角, b.主角, filter) : undefined;
  if (heroChanged && !edit && !inventory)
    throw new Error('请先授权物品变更。独立页面编辑主角数据需单独授权。');
  const items =
    heroChanged && !edit ? workshopInventory(floor.stat.主角, a.主角, b.主角, filter) : undefined;
  if (items) removeNewMirrors(source, proposal);
  const from = a.命运点数;
  const to = b.命运点数;
  const prior = extension(source);
  const data = extension(proposal);
  const changed = !deepEqualVars(prior, data);
  if (edit && (from !== to || changed)) throw new Error('主角编辑不能同时改动命运点或其他变量');
  const details: string[] = edit?.details ?? items?.details ?? [];
  if (from !== to) {
    if (
      typeof from !== 'number' ||
      typeof to !== 'number' ||
      !Number.isSafeInteger(from) ||
      !Number.isSafeInteger(to) ||
      to < 0 ||
      from < 0 ||
      (to > from && !items?.canExchange)
    )
      throw new Error('命运点余额须为非负整数，只有实际消耗物品才能兑换点数');
    const action = to > from ? '获得' : '扣除';
    details.push(`${action} ${Math.abs(from - to)} 命运点（${from} → ${to}）`);
  }
  const key = workshopBookId(projectId);
  // 确认期间原文也可能被替换成另一份过滤后相同的内容。
  const original = stored(floor.meta, key);
  const originalJson = JSON.stringify(original);
  if (changed) {
    const { stat_data: oldExtensions, ...oldFields } = prior.message;
    const { stat_data: newExtensions, ...newFields } = data.message;
    details.push(
      ...describe('作品扩展', oldExtensions, newExtensions, filter),
      ...describe('消息变量', oldFields, newFields, filter),
      ...describe('聊天变量', prior.chat, data.chat, filter),
    );
    preserve(original, prior, data);
    if (JSON.stringify(data).length > limit) throw new Error('工坊变量过大');
  }
  if (!edit && !items && !changed && from === to) return;
  const name = label(filter(projectName)) || '工坊作品';
  if (
    !(await confirmDialog({
      title: '确认工坊写入',
      message: '允许《' + name + '》修改当前存档？',
      details,
      confirmLabel: '确认修改',
      danger: !!edit || !!items || from !== to,
    }))
  )
    throw new Error('已取消工坊写入');
  if (floor.blocked) throw new Error('请先结束当前操作');
  check();
  await floor.edit(
    '工坊操作 · ' + name,
    (draft) => {
      // 编辑事务本身会占用界面，不能在此依据 blocked 拒绝。
      check();
      if (
        before !== workshopVariables(draft, projectId, filter) ||
        (changed && originalJson !== JSON.stringify(stored(draft.meta, key)))
      )
        throw new Error('存档变量已变化');
      items?.apply(draft.stat);
      edit?.apply(draft.stat);
      if (from !== to) draft.stat.命运点数 = to;
      if (changed) {
        const all = draft.meta.workshopVariables;
        draft.meta.workshopVariables = { ...(record(all) ? all : {}), [key]: data };
      }
      if (!workshopVariables(draft, projectId, filter)) throw new Error('工坊变量保存后将超出限制');
    },
    edit?.seed,
  );
}
