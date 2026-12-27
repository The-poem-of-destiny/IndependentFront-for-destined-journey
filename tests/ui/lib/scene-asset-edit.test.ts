import { describe, expect, it } from 'vitest';
import { applyNsfwMode } from '@engine/content/nsfw-filter';
import { changeSceneAsset } from '@ui/lib/scene-asset-edit';
import { turnAssets } from '@ui/lib/turn-overview';

const filter = (text: string) => applyNsfwMode(text, false);
const mixed = '<sfw>公开</sfw><nsfw>另一分支</nsfw>';
const concealed = '<nsfw>未显示</nsfw>';

function fixture() {
  const rack = {
    等级: 3,
    品质: '稀有',
    数量: 2,
    总占用空间: '三格',
    描述: mixed,
    效果: { 容量: ' 一箱 ', 防潮: mixed, 防火: concealed, _记录: '保留' },
  };
  const shop = {
    品质: '优良',
    类型: '店铺',
    结算: '按期分红',
    标签: ['状态:运营中', concealed, mixed],
    位置: '码头',
    备注: { 旧档: true },
    内部资产: { '甲/乙~': rack, 空箱: {}, 隔间: { _隐藏: true, 数量: 5 } },
  };
  const assets = { '本店.分号': shop, 库房: { 标签: ['上级资产:本店.分号'] } };
  const floor = { stat: { 主角: { 资产: assets, 金钱: 42 } }, meta: {} };
  const before = turnAssets(floor, filter).find((x) => x.id === '本店.分号')!;
  const draft = structuredClone(before);
  const save = () => changeSceneAsset(before, { kind: 'edit', draft }, filter)(floor);
  return { rack, shop, assets, floor, before, draft, save };
}

describe('主角资产的原卡字段编辑', () => {
  it('未改动时不补默认字段，修改原始键下的具体字段并保留原文、隐藏项和元数据', () => {
    const { shop, rack, floor, draft, save } = fixture();
    const copy = structuredClone(floor);
    save();
    expect(floor).toEqual(copy);
    Object.assign(draft, {
      type: '仓库',
      location: '北岸',
      settlement: '无固定收支',
      space: '一层',
      quality: '普通',
      description: '临水',
      tags: ['状态:自用', '公开', '新签'],
    });
    Object.assign(draft.contents[0], {
      quantity: 0,
      space: '一格',
      tags: ['可移动'],
      effects: [
        ['防潮', '公开'],
        ['生产', '木料'],
      ],
    });
    save();
    expect(shop).toEqual({
      ...copy.stat.主角.资产['本店.分号'],
      类型: '仓库',
      位置: '北岸',
      结算: '无固定收支',
      总空间: '一层',
      品质: '普通',
      描述: '临水',
      标签: ['状态:自用', concealed, mixed, '新签'],
      内部资产: {
        '甲/乙~': {
          ...copy.stat.主角.资产['本店.分号'].内部资产['甲/乙~'],
          数量: 0,
          总占用空间: '一格',
          标签: ['可移动'],
          效果: { 防潮: mixed, 防火: concealed, _记录: '保留', 生产: '木料' },
        },
        空箱: {},
        隔间: { _隐藏: true, 数量: 5 },
      },
    });
    expect(rack.数量).toBe(0);
    expect(floor.stat.主角.金钱).toBe(42);
  });

  it('隐藏与取消隐藏只切换原卡标志，删除不连带其他独立资产或修改金额', () => {
    const { assets, floor, before } = fixture();
    changeSceneAsset(before, { kind: 'hide' }, filter)(floor);
    expect(assets['本店.分号']).toMatchObject({ _隐藏: true });
    const hidden = turnAssets(floor, filter).find((x) => x.id === before.id)!;
    changeSceneAsset(hidden, { kind: 'hide' }, filter)(floor);
    expect(assets['本店.分号']).toMatchObject({ _隐藏: false });
    changeSceneAsset(before, { kind: 'delete' }, filter)(floor);
    expect(assets).toEqual({ 库房: { 标签: ['上级资产:本店.分号'] } });
    expect(floor.stat.主角.金钱).toBe(42);
    expect(() => changeSceneAsset(before, { kind: 'hide' }, filter)(floor)).toThrow('已变化');
  });

  it('同名资产已更新时拒绝旧表单，内部项不得改名或替换', () => {
    const { shop, draft, save } = fixture();
    shop.位置 = '新址';
    expect(save).toThrow('已变化');
    shop.位置 = '码头';
    draft.contents[0].id = '隔间';
    expect(save).toThrow('名称');
    draft.contents.length = 0;
    expect(save).toThrow('结构');
  });

  it('过滤过的字段与不可见效果受保护，失败不留下其他修改', () => {
    const { floor, draft, save } = fixture();
    const copy = structuredClone(floor);
    draft.type = '修改';
    draft.contents[0].description = '覆盖';
    expect(save).toThrow('描述');
    draft.contents[0].description = '公开';
    draft.tags = [];
    expect(save).toThrow('标签');
    draft.tags = ['公开'];
    draft.contents[0].effects = [];
    expect(save).toThrow('效果');
    draft.contents[0].effects = [
      ['防潮', '公开'],
      ['防火', '替换隐藏项'],
    ];
    expect(save).toThrow('效果');
    expect(floor).toEqual(copy);
  });

  it.each([-1, 0.1, Number.NaN, Infinity, undefined])('拒绝无效的内部资产数量 %s', (quantity) => {
    const { draft, save } = fixture();
    draft.contents[0].quantity = quantity;
    expect(save).toThrow('非负整数');
  });

  it('未记录的数量可以明确填零，修改效果时不能覆盖同名项', () => {
    const { draft, rack, shop, save } = fixture();
    draft.contents[1].quantity = 0;
    draft.contents[0].effects.push(['容量', '两箱']);
    expect(save).toThrow('效果名不能重复');
    draft.contents[0].effects.pop();
    draft.contents[0].effects[0] = ['容量', '两箱'];
    save();
    expect(shop.内部资产.空箱).toEqual({ 数量: 0 });
    expect(rack.效果).toEqual({ 容量: '两箱', 防潮: mixed, 防火: concealed, _记录: '保留' });
  });

  it.each(['__proto__', 'constructor', 'prototype', '_记录', '名称\n', ''])(
    '拒绝危险或保留的效果名 %s',
    (key) => {
      const { draft, save } = fixture();
      draft.contents[0].effects.push([key, '新效果']);
      expect(save).toThrow('效果名');
    },
  );
});
