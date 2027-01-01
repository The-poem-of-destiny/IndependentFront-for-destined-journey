import Dexie from 'dexie';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { row } from '@engine/turn/actions/shared';
import { exportFloorBackup } from '@engine/turn/floor-backup';
import { FloorStore } from '@engine/turn/floor-store';
import { openReference, replay, type ReplayRules } from '@engine/turn/replay';
import { TurnSession, type TurnView } from '@engine/turn/session';
import { activeConfirm, registerConfirmHost, settleConfirm } from '@ui/lib/confirm-dialog';
import type { FloorUI } from '@ui/lib/floor-ui';
import { commitWorkshopVariables, workshopVariables } from '@ui/lib/workshop-card-variables';

const filter = (s: string) => s.replace('隐藏片段', '');
const saveId = '测试档';
const rules: ReplayRules = {
  contentId: '测试版本',
  plan: { version: '1' },
  initial: {
    主角: { 姓名: '旅人隐藏片段', 背包: { 灯: 1 } },
    命运点数: 510,
    事件: { 原始: '不公开' },
  },
  opening: '开场<UpdateVariable><JSONPatch>[]</JSONPatch></UpdateVariable>',
  normalize: structuredClone,
  apply: (stat) => ({ stat, runtime: {}, warnings: [] }),
};

describe('工坊变量的楼层授权与写入', () => {
  let store: FloorStore;
  let databaseName: string;
  let view: TurnView;
  let floor: FloorUI;
  let unregister: () => void;
  let allowed: boolean;
  let busy: boolean;
  async function refresh() {
    const branch = await store.branch(saveId);
    if (!branch) throw Error('缺少测试存档');
    view = branch;
  }
  beforeEach(async () => {
    unregister = registerConfirmHost();
    allowed = true;
    busy = false;
    databaseName = 'workshop-variables-' + crypto.randomUUID();
    store = new FloorStore(databaseName);
    const data = openReference(rules).data;
    data.runtime.meta = { persona: '保留' };
    await store.start(saveId, data);
    await refresh();
    const session = new TurnSession(store, rules);
    floor = {
      saveId,
      rules,
      get floorId() {
        return view.floor.id;
      },
      get active() {
        return view.floor;
      },
      get view() {
        return view;
      },
      get stat() {
        return view.floor.data.stat;
      },
      get meta() {
        return row(view.floor.data.runtime.meta);
      },
      get blocked() {
        return busy;
      },
      async edit(label, change, seed) {
        busy = true;
        try {
          if (await session.edit(saveId, view.head, label, change, seed)) await refresh();
        } finally {
          busy = false;
        }
      },
    } as FloorUI;
  });
  afterEach(async () => {
    unregister();
    vi.restoreAllMocks();
    store.close();
    await Dexie.delete(databaseName);
  });
  const snapshot = (id = '甲', fn = filter) => workshopVariables(floor, id, fn);
  const request = (projectId = '甲', fn = filter) => {
    const before = snapshot(projectId, fn);
    return {
      floor,
      projectId,
      projectName: '测试作品',
      messageId: '0',
      before,
      after: before,
      authorized: () => allowed,
      filter: fn,
    };
  };
  function edit(vars: unknown, projectId = '甲', fn = filter) {
    return commitWorkshopVariables({ ...request(projectId, fn), after: JSON.stringify(vars) });
  }
  function next() {
    const vars = JSON.parse(snapshot());
    vars.message.stat_data.命运点数 -= 100;
    vars.chat.style = { mode: '自定', text: '在桥边轻声讲述' };
    return vars;
  }
  async function stock() {
    await floor.edit('加入测试道具', (draft) => {
      row(draft.stat.主角).背包 = {
        木片: { 类型: '材料', 品质: '普通', 数量: 2, 描述: '可见隐藏片段' },
      };
      row(draft.stat.主角).装备 = {};
    });
  }
  function exchange() {
    const vars = JSON.parse(snapshot());
    const data = vars.message.stat_data;
    data.主角.背包.木片.数量 = 1;
    data.命运点数 += 60;
    data.历史 = ['兑换木片'];
    vars.chat.stat_data = {
      主角: { 背包: data.主角.背包, 装备: {} },
      命运点数: data.命运点数,
      自定义: '保留',
    };
    return vars;
  }
  function inventoryRequest(vars: unknown) {
    return commitWorkshopVariables({ ...request(), inventory: true, after: JSON.stringify(vars) });
  }
  async function prepareSection() {
    await floor.edit('初始化对象', ({ stat }) => {
      row(stat.主角).档案 = {
        启用: false,
        词条: {},
        标记: {},
        记录: {},
        头衔: '',
        介绍: { 名称: '', 描述: '' },
      };
      row(stat.主角).其他 = { 值: '原值' };
      row(stat.主角).装备 = {};
    });
    const data = JSON.parse(snapshot());
    const section = data.message.stat_data.主角.档案;
    section.启用 = true;
    section.介绍.描述 = '在山下';
    section.词条.清晨 = { 效果: '亮' };
    return data;
  }
  function editSection(data: unknown, inventory = false) {
    return commitWorkshopVariables({
      ...request(),
      section: true,
      inventory,
      after: JSON.stringify(data),
    });
  }
  it('旧授权不能编辑对象，单独授权后预览每处变化，按同一种子提交一次并可回退', async () => {
    const data = await prepareSection();
    const previous = floor.floorId;
    await expect(edit(data)).rejects.toThrow('主角');
    await expect(inventoryRequest(data)).rejects.toThrow('主角字段');
    const apply = vi.spyOn(rules, 'apply');
    const done = editSection(data);
    expect(activeConfirm.value?.options.details).toEqual([
      '/主角/档案/启用  false → true',
      '/主角/档案/词条/清晨  （无） → {"效果":"亮"}',
      '/主角/档案/介绍/描述  "" → "在山下"',
    ]);
    expect(activeConfirm.value?.options.danger).toBe(true);
    expect(floor.floorId).toBe(previous);
    settleConfirm(true);
    await done;
    expect(apply).toHaveBeenCalledTimes(2);
    expect(apply.mock.calls[0][3]).toBe(apply.mock.calls[1][3]);
    expect(view.history).toHaveLength(3);
    expect(floor.stat.主角).toEqual({
      ...data.message.stat_data.主角,
      姓名: '旅人隐藏片段',
    });
    expect(floor.meta.workshopVariables).toBeUndefined();
    await store.checkout(saveId, view.head, previous);
    await refresh();
    expect(row(row(floor.stat.主角).档案).启用).toBe(false);
  });
  it('取消、撤权或原文变化时不能保存局部编辑', async () => {
    const data = await prepareSection();
    const cancelled = editSection(data);
    settleConfirm(false);
    await expect(cancelled).rejects.toThrow('取消');
    const revoked = editSection(data);
    allowed = false;
    settleConfirm(true);
    await expect(revoked).rejects.toThrow('权限');
    allowed = true;
    const original = floor.edit;
    floor.edit = (label, change, seed) =>
      original(
        label,
        (draft) => {
          row(row(draft.stat.主角).档案).头衔 = '隐藏片段';
          change(draft);
        },
        seed,
      );
    const stale = editSection(data);
    settleConfirm(true);
    await expect(stale).rejects.toThrow('已变化');
    await refresh();
    expect(view.history).toHaveLength(2);
  });
  it('局部权限不能新建或删除顶层字段、修改标量或数组、改物品，也不能搭带其他变更', async () => {
    const original = await prepareSection();
    const data = original.message.stat_data;
    const hero = data.主角;
    for (const candidate of [
      { ...hero, 其他: { 值: '改动' } },
      { ...hero, 装备: { 甲: {} } },
      { ...hero, 背包: {} },
      { ...hero, 档案: undefined },
      { ...hero, 档案: [] },
      { ...hero, 档案: 1 },
      { 档案: hero.档案 },
      { ...JSON.parse(snapshot()).message.stat_data.主角, 新项: {} },
      { ...JSON.parse(snapshot()).message.stat_data.主角, 姓名: '改名' },
    ])
      await expect(
        editSection({ ...original, message: { stat_data: { ...data, 主角: candidate } } }, true),
      ).rejects.toThrow();
    for (const candidate of [
      { ...original, chat: { 备注: 1 } },
      { ...original, message: { stat_data: { ...data, 命运点数: 500 } } },
      { ...original, message: { stat_data: { ...data, 其他: 1 } } },
    ])
      await expect(editSection(candidate, true)).rejects.toThrow();
    const inventoryOnly = JSON.parse(snapshot());
    inventoryOnly.message.stat_data.主角.背包 = {};
    await expect(editSection(inventoryOnly)).rejects.toThrow('授权物品');
    expect(activeConfirm.value).toBeNull();
    expect(view.history).toHaveLength(2);
  });
  it('同时授权两项时纯物品交易仍由物品校验处理', async () => {
    await stock();
    const done = editSection(exchange(), true);
    expect(activeConfirm.value?.options.details?.[0]).toContain('消耗「木片」');
    settleConfirm(true);
    await done;
    expect(floor.stat.命运点数).toBe(570);
    expect(view.history).toHaveLength(3);
  });
  it('不展示隐藏原文，不接收危险、私有、过滤或无法完整确认的对象内容', async () => {
    const data = await prepareSection();
    for (const entry of [
      { _隐藏: true },
      { $internal: {} },
      { constructor: {} },
      { 名称: '隐藏片段' },
      { '混\u202e淆': 1 },
      { 描述: '很长'.repeat(4096) },
      Object.fromEntries(Array.from({ length: 100 }, (_, i) => ['字段' + i, i])),
    ]) {
      data.message.stat_data.主角.档案.记录 = entry;
      await expect(editSection(data)).rejects.toThrow();
    }
    await floor.edit('隐藏原文', ({ stat }) => {
      row(row(stat.主角).档案).头衔 = '原值隐藏片段';
    });
    const masked = JSON.parse(snapshot());
    masked.message.stat_data.主角.档案.头衔 = '改动';
    await expect(editSection(masked)).rejects.toThrow('隐藏');
    expect(activeConfirm.value).toBeNull();
  });
  it('原卡格式转换丢失字段或自动化连带变动物品和点数时不提交', async () => {
    const data = await prepareSection();
    vi.spyOn(rules, 'normalize').mockImplementationOnce((stat) => {
      delete row(row(stat.主角).档案).介绍;
      return stat;
    });
    await expect(editSection(data)).rejects.toThrow('原卡');
    vi.spyOn(rules, 'apply').mockImplementationOnce((stat) => {
      stat.命运点数 = 0;
      row(stat.主角).背包 = {};
      return { stat, runtime: {}, warnings: [] };
    });
    await expect(editSection(data, true)).rejects.toThrow('原卡');
    expect(activeConfirm.value).toBeNull();
    expect(view.history).toHaveLength(2);
  });
  it('兑换、作品历史和点数一次确认只落一楼，镜像不重复入账，回退后全部恢复', async () => {
    await stock();
    const at = floor.floorId;
    const earlier = snapshot();
    const done = inventoryRequest(exchange());
    const details = activeConfirm.value?.options.details;
    expect(details).toEqual([
      '消耗「木片」× 1（2 → 1）',
      '获得 60 命运点（510 → 570）',
      '作品扩展 · 新增 /历史（1 项）  ["兑换木片"]',
      '聊天变量 · 新增 /stat_data  {"自定义":"保留"}',
    ]);
    expect(snapshot()).toBe(earlier);
    settleConfirm(true);
    await done;
    await refresh();
    expect(view.history).toHaveLength(3);
    expect(floor.stat.主角).toMatchObject({
      姓名: '旅人隐藏片段',
      背包: { 木片: { 数量: 1, 描述: '可见隐藏片段' } },
    });
    expect(floor.stat.命运点数).toBe(570);
    expect(JSON.parse(snapshot()).message.stat_data.历史).toEqual(['兑换木片']);
    expect(JSON.parse(snapshot()).chat.stat_data).toEqual({ 自定义: '保留' });
    expect(JSON.parse(snapshot('乙')).message.stat_data.历史).toBeUndefined();
    expect(JSON.parse(snapshot('乙')).message.stat_data.命运点数).toBe(570);
    await store.checkout(saveId, view.head, at);
    await refresh();
    expect(snapshot()).toBe(earlier);
  });
  it('交互变量只投影可见物品，不能同名覆盖隐藏条目，正常扣物保留原始私有数据', async () => {
    await stock();
    const hidden = { _隐藏: true, 描述: '尚未揭晓', 数量: 2 };
    await floor.edit('隐藏背包条目', ({ stat }) => {
      const bag = row(row(stat.主角).背包);
      bag.暗格 = hidden;
      bag.隐藏片段钥匙 = { 数量: 1 };
      row(bag.木片)._内部 = ['未解锁'];
    });
    const vars = exchange();
    expect(vars.message.stat_data.主角.背包).toEqual({
      木片: { 类型: '材料', 品质: '普通', 数量: 1, 描述: '可见' },
    });
    const invalid = structuredClone(vars);
    invalid.message.stat_data.主角.背包.暗格 = { 类型: '材料', 品质: '普通', 数量: 1 };
    await expect(inventoryRequest(invalid)).rejects.toThrow('新增背包物品');
    expect(activeConfirm.value).toBeNull();
    const done = inventoryRequest(vars);
    expect(JSON.stringify(activeConfirm.value?.options)).not.toMatch(
      /暗格|尚未揭晓|未解锁|隐藏片段/,
    );
    settleConfirm(true);
    await done;
    expect(row(floor.stat.主角).背包).toEqual({
      木片: { 类型: '材料', 品质: '普通', 数量: 1, 描述: '可见隐藏片段', _内部: ['未解锁'] },
      暗格: hidden,
      隐藏片段钥匙: { 数量: 1 },
    });
  });
  it('物品兑换需额外授权，单独加点或混入新增道具和角色字段都会整批拒绝', async () => {
    await stock();
    const earlier = snapshot();
    await expect(edit(exchange())).rejects.toThrow('授权物品');
    const noDebit = exchange();
    noDebit.message.stat_data.主角.背包.木片.数量 = 2;
    await expect(inventoryRequest(noDebit)).rejects.toThrow('余额');
    const extra = exchange();
    extra.message.stat_data.主角.背包.物品 = { 类型: '材料', 品质: '普通' };
    await expect(inventoryRequest(extra)).rejects.toThrow('余额');
    const altered = exchange();
    altered.message.stat_data.主角.姓名 = '被替换';
    await expect(inventoryRequest(altered)).rejects.toThrow('主角字段');
    expect(activeConfirm.value).toBeNull();
    await refresh();
    expect(snapshot()).toEqual(earlier);
  });
  it('两个作用域同时写入兼容路径时只移除新增的空别名和精确镜像，不吞作品历史与既有变量', async () => {
    await stock();
    const prior = JSON.parse(snapshot());
    prior.chat.装备 = {};
    const init = edit(prior);
    settleConfirm(true);
    await init;
    const vars = exchange();
    for (const scope of [vars.message, vars.chat]) {
      scope.主角 = { 背包: {}, 装备: {} };
      scope.背包 = {};
      scope.装备 = {};
      scope.stat_data.背包 = {};
      scope.stat_data.装备 = {};
      scope.stat_data.历史 = ['兑换木片'];
    }
    const write = inventoryRequest(vars);
    settleConfirm(true);
    await write;
    await refresh();
    const saved = JSON.parse(snapshot());
    expect(saved.message).toEqual({
      stat_data: { 主角: vars.message.stat_data.主角, 历史: ['兑换木片'], 命运点数: 570 },
      装备: {},
    });
    expect(saved.chat).toEqual({ stat_data: { 自定义: '保留', 历史: ['兑换木片'] }, 装备: {} });
    expect(view.history).toHaveLength(4);
  });
  it('取消、撤权或事务内物品原文变更时没有扣物、加点或历史残留', async () => {
    await stock();
    const earlier = snapshot();
    const cancelled = inventoryRequest(exchange());
    settleConfirm(false);
    await expect(cancelled).rejects.toThrow('取消');
    const revoked = inventoryRequest(exchange());
    allowed = false;
    settleConfirm(true);
    await expect(revoked).rejects.toThrow('权限');
    allowed = true;
    const original = floor.edit;
    floor.edit = async (label, change) =>
      original(label, (draft) => {
        row(row(row(draft.stat.主角).背包).木片).描述 = '隐藏片段可见';
        change(draft);
      });
    const replaced = inventoryRequest(exchange());
    settleConfirm(true);
    await expect(replaced).rejects.toThrow('物品已变化');
    await refresh();
    expect(view.history).toHaveLength(2);
    expect(snapshot()).toEqual(earlier);
  });
  it('纯新增、纯扣减物品不能跳过确认，单件道具不要求模板手写数量', async () => {
    await stock();
    const vars = JSON.parse(snapshot());
    vars.message.stat_data.主角.背包.通行证 = {
      类型: '消耗品',
      品质: '唯一',
      描述: '一张凭证',
      标签: ['旅行'],
      效果: { 出示: '通行' },
    };
    const add = inventoryRequest(vars);
    expect(activeConfirm.value?.options.details).toEqual([
      '新增「通行证」× 1（唯一 · 消耗品）',
      '「通行证」标签  ["旅行"]',
      '「通行证」效果  {"出示":"通行"}',
      '「通行证」描述  "一张凭证"',
    ]);
    settleConfirm(true);
    await add;
    const after = JSON.parse(snapshot());
    expect(after.message.stat_data.主角.背包.通行证).toEqual({
      ...vars.message.stat_data.主角.背包.通行证,
      数量: 1,
    });
    delete after.message.stat_data.主角.背包.通行证;
    const remove = inventoryRequest(after);
    expect(activeConfirm.value?.options.details).toEqual(['消耗「通行证」× 1（1 → 0）']);
    settleConfirm(true);
    await remove;
    await refresh();
    expect(view.history).toHaveLength(4);
    expect(snapshot()).toEqual(JSON.stringify(after));
  });
  it('新增物品的标签、说明和效果必须可完整确认，取消后不保留任何物品', async () => {
    await stock();
    const previous = snapshot();
    const vars = JSON.parse(previous);
    const bag = vars.message.stat_data.主角.背包;
    const item = { 类型: '材料', 品质: '普通' };
    for (const extra of [
      { 标签: ['矿石隐藏片段'] },
      { 描述: '隐藏片段' },
      { 效果: { 隐藏片段: '未公开' } },
      { 效果: { _隐藏: '未公开' } },
      { 效果: { 装备: '隐藏片段' } },
    ]) {
      bag.辉石 = { ...item, ...extra };
      await expect(inventoryRequest(vars)).rejects.toThrow('新增物品');
      expect(activeConfirm.value).toBeNull();
    }
    bag.辉石 = { ...item, 效果: { 装备: '体力 -5' } };
    const done = inventoryRequest(vars);
    expect(activeConfirm.value?.options.details).toContain('「辉石」效果  {"装备":"体力 -5"}');
    settleConfirm(false);
    await expect(done).rejects.toThrow('取消');
    await refresh();
    expect(snapshot()).toBe(previous);
  });
  it('同一份地图追加、清空和改名的预览可区分，取消不写，确认只改指定位置', async () => {
    const vars = JSON.parse(snapshot());
    vars.chat.map_markers = [{ name: '木桥' }, { name: '驿站' }];
    vars.chat.设置 = { 图标: '圆形', 路线: null };
    const init = edit(vars);
    settleConfirm(true);
    await init;
    const previous = snapshot();
    const write = vi.spyOn(floor, 'edit');
    const append = JSON.parse(previous);
    append.chat.map_markers.push({ name: '港口' });
    const pending = edit(append);
    expect(activeConfirm.value?.options.details).toEqual([
      '聊天变量 · 追加 /map_markers（2 → 3 项，从第 3 项起）  [] → [{"name":"港口"}]',
    ]);
    settleConfirm(false);
    await expect(pending).rejects.toThrow('取消');
    const clear = JSON.parse(previous);
    clear.chat.map_markers = [];
    const reset = edit(clear);
    expect(activeConfirm.value?.options.details).toEqual([
      '聊天变量 · 清空 /map_markers（2 → 0 项，从第 1 项起）  [{"name":"木桥"},{"name":"驿站"}] → []',
    ]);
    settleConfirm(false);
    await expect(reset).rejects.toThrow('取消');
    expect(write).not.toHaveBeenCalled();
    await refresh();
    expect(snapshot()).toBe(previous);
    vars.chat.map_markers[0].name = '石桥';
    vars.chat.设置.图标 = '方形';
    delete vars.chat.设置.路线;
    vars.chat.设置['路/线~'] = false;
    const update = edit(vars);
    expect(activeConfirm.value?.options.details).toEqual([
      '聊天变量 · 修改 /map_markers（2 → 2 项，从第 1 项起）  [{"name":"木桥"}] → [{"name":"石桥"}]',
      '聊天变量 · 修改 /设置/图标  "圆形" → "方形"',
      '聊天变量 · 删除 /设置/路线  null',
      '聊天变量 · 新增 /设置/路~1线~0  false',
    ]);
    settleConfirm(true);
    await update;
    expect(write).toHaveBeenCalledWith(
      '工坊操作 · 测试作品',
      expect.any(Function),
      undefined,
      'workshop',
    );
    await refresh();
    expect(JSON.parse(snapshot())).toEqual(vars);
    expect(view.history).toHaveLength(3);
  });
  it('先过滤键名、嵌套值和控制符再摘录，保存作品变量仍保留原文', async () => {
    const vars = JSON.parse(snapshot());
    vars.chat['路/隐藏片段'] = '不应显示';
    vars.chat.日志 = [{ 隐藏片段: '不应显示', 事件: '见到隐藏片段旅人\u202e' }];
    const done = edit(vars);
    const details = activeConfirm.value?.options.details;
    expect(details).toEqual([
      '聊天变量 · 新增（字段名含隐藏文字，已隐藏该项）',
      '聊天变量 · 新增 /日志（1 项）  [{"事件":"见到旅人\\u{202e}"}]（含已过滤内容）',
    ]);
    settleConfirm(true);
    await done;
    expect(JSON.parse(snapshot('甲', (s) => s)).chat).toEqual(vars.chat);
  });
  it('大历史只预览变动区间，长文本突出差异，批量操作明确统计省略项并完整保存', async () => {
    const vars = JSON.parse(snapshot());
    vars.chat.历史 = Array.from({ length: 1000 }, (_, i) => '旧记录' + i + '甲'.repeat(100));
    vars.chat.长文 = '前'.repeat(1000) + '原值' + '后'.repeat(1000);
    const init = edit(vars);
    expect(activeConfirm.value?.options.details?.[0]).toContain('后略');
    settleConfirm(true);
    await init;
    vars.chat.历史.unshift('新记录');
    vars.chat.长文 = vars.chat.长文.replace('原值', '现值');
    for (let i = 1; i <= 50; i++) vars.chat['设置' + i] = i;
    const done = edit(vars);
    const details = activeConfirm.value?.options.details;
    expect(details?.[0]).toBe(
      '聊天变量 · 插入 /历史（1000 → 1001 项，从第 1 项起）  [] → ["新记录"]',
    );
    expect(details?.[1]).toMatch(/前略.*原值.*→.*现值.*后略/);
    expect(details).toContain('聊天变量 · 中间省略了新增 4 项');
    expect(details?.[details.length - 1]).toBe('聊天变量 · 新增 /设置50  50');
    settleConfirm(true);
    await done;
    await refresh();
    expect(JSON.parse(snapshot())).toEqual(vars);
  });
  it('一批扣点与变量只编辑一次，同一正文可连续操作，重新读档、下一回合与回退均使用正确快照', async () => {
    expect(JSON.parse(snapshot())).toEqual({
      message: { stat_data: { 主角: { 姓名: '旅人', 背包: { 灯: 1 } }, 命运点数: 510 } },
      chat: {},
    });
    const first = edit(next());
    expect(activeConfirm.value?.options.details).toEqual([
      '扣除 100 命运点（510 → 410）',
      '聊天变量 · 新增 /style  {"mode":"自定","text":"在桥边轻声讲述"}',
    ]);
    expect(view.history).toHaveLength(1);
    settleConfirm(true);
    await first;
    expect(view.history.map((h) => h.kind)).toEqual(['opening', 'local']);
    expect(view.floor.data.stat).toEqual({ ...rules.initial, 命运点数: 410 });
    expect(floor.meta.persona).toBe('保留');
    const firstFloor = view.floor.id;
    const vars = JSON.parse(snapshot());
    vars.message.stat_data.事件 = { 记录: { 问题: '前往哪座桥' } };
    vars.message.备注 = '可读';
    const second = edit(vars);
    expect(activeConfirm.value?.options.details).toEqual([
      '作品扩展 · 新增 /事件  {"记录":{"问题":"前往哪座桥"}}',
      '消息变量 · 新增 /备注  "可读"',
    ]);
    settleConfirm(true);
    await second;
    await refresh();
    expect(view.history).toHaveLength(3);
    expect(JSON.parse(snapshot())).toEqual(vars);
    expect(floor.stat.事件).toEqual({ 原始: '不公开' });
    const other = JSON.parse(snapshot('乙'));
    expect(other).toEqual({
      message: { stat_data: { 主角: { 姓名: '旅人', 背包: { 灯: 1 } }, 命运点数: 410 } },
      chat: {},
    });
    other.chat.record = '独立';
    const third = edit(other, '乙');
    settleConfirm(true);
    await third;
    expect(JSON.parse(snapshot())).toEqual(vars);
    expect(JSON.parse(snapshot('乙'))).toEqual(other);
    const story = replay(rules, view.floor.data, '出发', rules.opening, 2);
    await store.commit(saveId, view.head, view.floor.id, '下一楼', story, null);
    await refresh();
    expect(JSON.parse(snapshot())).toEqual(vars);
    await expect(edit(next())).rejects.toThrow('当前正文');
    expect(activeConfirm.value).toBeNull();
    await expect(exportFloorBackup(store, saveId)).resolves.toContain('前往哪座桥');
    await store.checkout(saveId, view.head, firstFloor);
    await refresh();
    expect(floor.stat.命运点数).toBe(410);
    expect(JSON.parse(snapshot()).message.stat_data.事件).toBeUndefined();
    expect(JSON.parse(snapshot()).chat.style.mode).toBe('自定');
    expect(JSON.parse(snapshot('乙')).chat).toEqual({});
    await store.checkout(saveId, view.head, '0');
    await refresh();
    expect(floor.stat.命运点数).toBe(510);
    expect(floor.meta).toEqual({ persona: '保留' });
  });

  it('事务读到的原文有变化时，即使帧里显示相同也不能覆盖', async () => {
    const all = (s: string) => s;
    const vars = JSON.parse(snapshot('甲', all));
    vars.chat.name = '旧驿站隐藏片段';
    const first = edit(vars, '甲', all);
    settleConfirm(true);
    await first;
    const original = floor.edit;
    floor.edit = async (label, change) =>
      original(label, (draft) => {
        const stored = row(Object.values(row(draft.meta.workshopVariables))[0]);
        row(stored.chat).name = '隐藏片段旧驿站';
        change(draft);
      });
    const second = edit(next());
    settleConfirm(true);
    await expect(second).rejects.toThrow('存档变量已变化');
    await refresh();
    expect(view.history).toHaveLength(2);
    expect(floor.stat.命运点数).toBe(510);
  });
  it('同值写入和键顺序变化都不询问，不造楼', async () => {
    const same = JSON.parse(snapshot());
    await edit({ chat: same.chat, message: same.message });
    expect(activeConfirm.value).toBeNull();
    expect(view.history).toHaveLength(1);
  });
  it('取消时没有局部扣点或变量残留', async () => {
    const done = edit(next());
    settleConfirm(false);
    await expect(done).rejects.toThrow('取消');
    await refresh();
    expect(view.history).toHaveLength(1);
    expect(floor.stat.命运点数).toBe(510);
    expect(floor.meta.workshopVariables).toBeUndefined();
  });
  it('读取过滤不应反向覆盖未显示的原文，删除含隐藏内容的父对象也会拒绝', async () => {
    const all = (s: string) => s;
    const vars = JSON.parse(snapshot('甲', all));
    vars.chat.places = [{ name: '旧驿站隐藏片段' }];
    const first = edit(vars, '甲', all);
    settleConfirm(true);
    await first;
    const masked = JSON.parse(snapshot());
    expect(masked.chat.places[0].name).toBe('旧驿站');
    masked.chat.places[0].count = 2;
    const second = edit(masked);
    settleConfirm(true);
    await second;
    expect(JSON.parse(snapshot('甲', all)).chat.places[0]).toEqual({
      name: '旧驿站隐藏片段',
      count: 2,
    });
    delete masked.chat.places;
    await expect(edit(masked)).rejects.toThrow('隐藏文字');
    expect(activeConfirm.value).toBeNull();
  });
  it.each([-1, 1.5, 511, Number.MAX_SAFE_INTEGER + 1, '410', null, undefined])(
    '拒绝不合法的命运点余额 %j',
    async (value) => {
      const vars = next();
      vars.message.stat_data.命运点数 = value;
      await expect(edit(vars)).rejects.toThrow('余额');
      expect(activeConfirm.value).toBeNull();
    },
  );
  it('不能写回主角或通过畸形外层新增宿主字段', async () => {
    const vars = next();
    vars.message.stat_data.主角.背包.灯 = 10000;
    await expect(edit(vars)).rejects.toThrow('主角');
    await expect(edit({ ...next(), stat: {} })).rejects.toThrow('格式');
    await expect(edit({ message: { stat_data: [] }, chat: {} })).rejects.toThrow('格式');
    expect(activeConfirm.value).toBeNull();
  });
  it.each([
    '__proto__',
    'constructor',
    'prototype',
    'apiKey',
    'authorization',
    'password',
    'token',
  ])('拒绝嵌套危险键和凭据 %s', async (key) => {
    const vars = next();
    vars.chat.list = [{ [key]: '内容' }];
    await expect(edit(vars)).rejects.toThrow();
    expect(activeConfirm.value).toBeNull();
  });
  it('限制容量和嵌套深度，拒绝非有限数和不完整 JSON，超限读取不交付部分状态', async () => {
    const vars = next();
    vars.chat.data = '文'.repeat(256 * 1024);
    await expect(edit(vars)).rejects.toThrow('过大');
    vars.chat.data = Array.from({ length: 33 }).reduce<unknown>((v) => [v], 1);
    await expect(edit(vars)).rejects.toThrow('嵌套');
    const req = request();
    await expect(
      commitWorkshopVariables({ ...req, after: req.before.replace('510', '1e999') }),
    ).rejects.toThrow('非有限');
    await expect(commitWorkshopVariables({ ...req, after: '{' })).rejects.toThrow('格式');
    floor.stat.主角 = '文'.repeat(256 * 1024);
    expect(snapshot()).toBe('');
    floor.stat.主角 = { secret: '不可公开' };
    expect(snapshot()).toBe('');
    expect(activeConfirm.value).toBeNull();
  });
  it.each(['切档', '撤权', '修订变化', '余额变化', '有新草稿'])(
    '确认过程中遇到%s必须拒绝',
    async (reason) => {
      const done = edit(next());
      if (reason === '切档') view.floor.saveId = '另一个存档';
      if (reason === '撤权') allowed = false;
      if (reason === '修订变化') view.head.revision++;
      if (reason === '余额变化') floor.stat.命运点数 = 100;
      if (reason === '有新草稿') busy = true;
      settleConfirm(true);
      await expect(done).rejects.toThrow();
      await refresh();
      expect(view.history).toHaveLength(1);
      expect(floor.stat.命运点数).toBe(510);
    },
  );
  it('没有权限、已过期的副本和忙碌状态在弹窗前拒绝', async () => {
    const req = request();
    allowed = false;
    await expect(edit(next())).rejects.toThrow('权限');
    allowed = true;
    busy = true;
    await expect(edit(next())).rejects.toThrow('操作');
    busy = false;
    await expect(commitWorkshopVariables({ ...req, before: '{}' })).rejects.toThrow('已变化');
    expect(activeConfirm.value).toBeNull();
  });
  it('编辑事务中再次验证权限和数据库中的实际余额', async () => {
    const original = floor.edit;
    floor.edit = async (label, change) =>
      original(label, (draft) => {
        allowed = false;
        change(draft);
      });
    const revoked = edit(next());
    settleConfirm(true);
    await expect(revoked).rejects.toThrow('权限');
    allowed = true;
    floor.edit = async (label, change) =>
      original(label, (draft) => {
        draft.stat.命运点数 = 0;
        change(draft);
      });
    const stale = edit(next());
    settleConfirm(true);
    await expect(stale).rejects.toThrow('已变化');
    await refresh();
    expect(floor.stat.命运点数).toBe(510);
    expect(view.history).toHaveLength(1);
  });
});
