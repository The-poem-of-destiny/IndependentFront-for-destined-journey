import { describe, expect, it } from 'vitest';
import { applyFloorPluginPatch } from '@engine/plugins/floor-plugin-commands';
import { translatePluginCommands } from '@engine/plugins/plugin-commands';
import type { EditDraft } from '@engine/turn/actions';

function run(draft: EditDraft, command: { type: string; [key: string]: unknown }) {
  const translated = translatePluginCommands({
    commands: [command],
    expect: [],
    declared: [command.type],
    saveId: 's1',
    playerName: '主角',
  });
  if (!translated.ok) throw new Error(translated.message);
  for (const patch of translated.patches) applyFloorPluginPatch(draft, patch, 's1', undefined, 1);
}

function equipped() {
  const draft = {
    stat: {
      主角: {
        姓名: '主角',
        生命值: { 当前: 50, 上限: { _基础: 50, 额外: 0 } },
        背包: {},
        装备: {},
      },
    },
    meta: {},
  };
  run(draft, {
    type: 'item.grant',
    item: { name: '戒指', type: '装备', effects: { 祝福: '生命值上限+20' } },
  });
  run(draft, { type: 'item.equip', name: '戒指', slot: '饰品' });
  return draft;
}

describe('楼层插件命令按原卡规则结算', () => {
  it('穿戴中改写词条按新旧差值调整，移除时完整撤销加成', () => {
    const draft = equipped();
    const hero = draft.stat.主角;
    expect(hero.生命值.上限.额外).toBe(20);
    run(draft, {
      type: 'item.update',
      name: '戒指',
      changes: { effects: { 祝福: '生命值上限+35' } },
    });
    expect(hero.生命值.上限.额外).toBe(35);
    expect(hero.装备).toMatchObject({ 戒指: { 位置: '饰品', 效果: { 祝福: '生命值上限+35' } } });
    run(draft, { type: 'item.remove', name: '戒指', quantity: 1 });
    expect(hero.生命值.上限.额外).toBe(0);
    expect(hero.装备).not.toHaveProperty('戒指');
  });

  it('新词条无法结算时保留旧装备、上限和插件字段', () => {
    const draft = equipped();
    const original = structuredClone(draft);
    expect(() =>
      run(draft, {
        type: 'item.update',
        name: '戒指',
        changes: { effects: { 祝福: '生命值上限翻倍' } },
      }),
    ).toThrow('叙事判定');
    expect(draft).toEqual(original);
  });

  it('移动数组首项至末尾后保留其余元素', () => {
    const draft = { stat: {}, meta: { pluginVariables: { sys: { list: ['A', 'B', 'C', 'D'] } } } };
    run(draft, { type: 'vars.move', path: 'sys.list.0', toPath: 'sys.list.-' });
    expect(draft.meta.pluginVariables.sys.list).toEqual(['B', 'C', 'D', 'A']);
  });
});
