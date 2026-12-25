import { afterEach, describe, expect, it, vi } from 'vitest';
import { translatePluginCommands } from '@engine/plugins/plugin-commands';
import { applyFloorPluginPatch } from '@engine/plugins/floor-plugin-commands';
import type { CreatedRole } from '@engine/turn/creation';
import { row } from '@engine/turn/actions/shared';
import { floorCharacters } from '@ui/lib/floor-characters';
import { floorPluginProjection } from '@ui/lib/plugin-floor-projection';
import { floorPluginStorage } from '@ui/lib/plugin-floor-storage';
import { turnChatMessages } from '@ui/lib/turn-chat';
import { turnScene } from '@ui/lib/turn-overview';
import { worldFloor } from '../components/game/world-floor';

afterEach(() => vi.restoreAllMocks());

describe('普通插件语义命令与楼层投影', () => {
  function setup(creation?: CreatedRole) {
    const floor = worldFloor({
      contentId: 'demo',
      creation,
      raw: '',
      input: '',
      text: '',
      runtime: {},
      operations: [],
      stat: { 主角: { 金钱: 10 }, 命运点数: 5, 关系列表: {} },
    });
    async function submit(commands: { type: string; [key: string]: unknown }[]) {
      const actions = translatePluginCommands({
        commands,
        expect: [],
        saveId: floor.saveId,
        playerName: '主角',
        declared: commands.map((c) => c.type),
      });
      if (!actions.ok) throw Error(actions.message);
      await floor.edit('插件', (draft) => {
        for (const patch of actions.patches)
          applyFloorPluginPatch(draft, patch, floor.saveId, creation, 0);
        // 原卡不收录 NPC 地点、金钱或任意新闻栏目。
        for (const npc of Object.values(row(draft.stat.关系列表))) {
          delete row(npc).地点;
          delete row(npc).金钱;
        }
        delete draft.stat.新闻;
      });
    }
    return { floor, submit };
  }
  it('插件更新身份时保留自由人设，更新主角背景后可继续在游戏内编辑', async () => {
    const { floor, submit } = setup({
      name: '主角',
      persona: '手记\n\n  随身带笔。',
      profile: { 玩家角色: { 身份: ['旅人'], 初始年龄: 23 } },
      openingPrompt: '出发',
      characters: [],
      disabledCharacters: [],
      extraEntries: [],
    });
    const player = () => floorCharacters(floor.active!, floor.creation).player;
    await submit([{ type: 'character.update', changes: { identity: ['画师'] } }]);
    expect(player()).toMatchObject({ identity: ['画师'], background: '手记\n\n  随身带笔。' });
    await submit([{ type: 'character.update', changes: { background: '在海边长大' } }]);
    expect(player().background).toBe('在海边长大');
    await floor.edit('编辑人设', ({ meta }) => {
      meta.persona = '';
    });
    expect(player()).toMatchObject({ identity: ['画师'], background: '' });
    expect(floor.creation?.profile?.玩家角色).toEqual({ 身份: ['旅人'], 初始年龄: 23 });
  });

  it('只有明确展示的插件告知附着于原楼，消费告知或刷新不重复展示', async () => {
    const { floor } = setup();
    const storage = floorPluginStorage(floor, () => true);
    await storage.enqueueNote(floor.saveId, '店', '杂货店', '仅模型可见', { turn: 0 }, () => 'ok');
    await storage.enqueueNote(
      floor.saveId,
      '店',
      '杂货店',
      '<img> 购入干粮',
      { turn: 0, visible: true },
      () => 'ok',
    );
    await floor.annotate((notes) => {
      notes.pluginNotes = [];
    });
    const history = [{ ...floor.active!, kind: 'opening' as const }];
    const read = () =>
      turnChatMessages(history, (text) => text ?? '', undefined, floor.notes.pluginNotices)[0].floor
        ?.notices;
    expect(read()).toMatchObject([
      { type: 'plugin_note', name: '杂货店', details: ['<img> 购入干粮'] },
    ]);
    expect(read()).toHaveLength(1);
    history[0].id = '其他楼层';
    expect(read()).toEqual([]);
  });

  it('剧情视图含正在进行和已完成的原卡事件，大纲命令不得覆盖它们', async () => {
    const { floor, submit } = setup();
    await floor.edit('事件', ({ stat }) => {
      stat.事件 = { 标题: '寻访', 开启: true, 阶段: '登山', 已完成事件: ['启程'] };
    });
    const events = floorPluginProjection(floor, []).plotEvents;
    expect(events).toMatchObject([
      { title: '启程', status: 'completed' },
      { title: '寻访', status: 'active', description: '登山' },
    ]);
    await expect(
      submit([
        { type: 'plot.updateEvent', eventId: events[1].id, changes: { status: 'completed' } },
      ]),
    ).rejects.toThrow('原卡事件');
    expect(floor.meta.plotEvents).toBeUndefined();
  });

  it('角色改名及转交保留原卡之外的插件字段，回看旧楼不串数据', async () => {
    const { floor, submit } = setup();
    await submit([
      { type: 'character.add', character: { name: '小白', type: 'summon', gender: '女' } },
      { type: 'location.set', target: '小白', location: '山谷' },
      { type: 'money.add', target: '小白', amount: 28 },
      { type: 'item.grant', item: { name: '银环', durability: 6, stats: { str: 2 } } },
      { type: 'item.transfer', name: '银环', to: '小白' },
      {
        type: 'skill.add',
        target: '小白',
        skill: { name: '火焰', level: 2, cost: { type: 'MP', amount: 3 } },
      },
      {
        type: 'status.add',
        target: '小白',
        status: { name: '祝福', stacks: 2, maxStacks: 5, category: '增益' },
      },
    ]);
    const initial = floor.active!;
    await submit([
      { type: 'character.rename', target: '小白', name: '白雪' },
      { type: 'location.set', target: '白雪', location: '港口' },
      { type: 'item.update', target: '白雪', name: '银环', changes: { durability: 3 } },
    ]);
    expect(floorCharacters(floor.active!).characters[1]).toMatchObject({
      name: '白雪',
      type: 'summon',
      gender: '女',
      money: 28,
      location: '港口',
      inventory: [{ name: '银环', durability: 3, quantity: 1, stats: { str: 2 } }],
      skills: [{ name: '火焰', level: 2, cost: { type: 'MP', amount: 3 } }],
      statusEffects: [{ name: '祝福', stacks: 2, maxStacks: 5 }],
    });
    expect(floorCharacters(initial).characters[1]).toMatchObject({
      name: '小白',
      location: '山谷',
      inventory: [{ name: '银环', durability: 6 }],
    });
    await submit([{ type: 'character.remove', target: '白雪' }]);
    expect(floorCharacters(floor.active!).characters).toHaveLength(1);
    expect(row(floor.meta.pluginFields)['npc:白雪']).toBeUndefined();
  });
  it('任务、新闻、记忆及变量分区分别落地，补充字段无权替换角色主数据', async () => {
    const { floor, submit } = setup();
    await submit([
      { type: 'vars.set', path: '主角.金钱', value: 45 },
      { type: 'fp.spend', amount: 2 },
      { type: 'quest.upsert', quest: { name: '采购', detail: '购买干粮', priority: '高' } },
      { type: 'news.add', title: '出航', content: '船队即将启程' },
      { type: 'memory.add', content: '港口见闻', keywords: ['船队'], importance: 4 },
    ]);
    expect(floor.stat).toMatchObject({ 命运点数: 3, 主角: { 金钱: 10 } });
    expect(floor.meta).toMatchObject({
      pluginVariables: { sys: { 主角: { 金钱: 45 } } },
      memories: [{ content: '港口见闻' }],
    });
    const scene = turnScene(floor.active!.data, (x) => x);
    expect(scene.news).toMatchObject([{ title: '出航', content: '船队即将启程' }]);
    expect(scene.quests).toMatchObject({ 采购: { detail: '购买干粮', priority: '高' } });
    await floor.edit('备份', ({ meta }) => {
      meta.pluginFields = {
        player: { money: 9999, name: '替代', inventory: { 宝剑: { quantity: 1 } } },
      };
    });
    expect(floorCharacters(floor.active!).player).toMatchObject({
      money: 10,
      name: '主角',
      inventory: [],
    });
  });
});
